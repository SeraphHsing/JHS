// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { One115HostAdapter } from "../src/platform/hosts/one115-host-adapter.js";
import { createObjectUrlPool } from "../src/core/object-url-pool.js";
import {
    ONE115_WEB_STYLES,
    ONE115_WEB_STYLE_ID,
    ensureOne115WebStyles,
} from "../src/features/one115-web/styles.js";
import {
    MAX_ONE115_PUBLIC_META_ENTRIES,
    ONE115_PUBLIC_META_CACHE_KEY,
    ONE115_PUBLIC_META_HIT_TTL_MS,
    ONE115_PUBLIC_META_MISS_TTL_MS,
    createOne115PublicMetaLoader,
    detectPublicImageFormat,
    normalizePublicImageHttpsUrl,
} from "../src/features/one115-web/public-meta-loader.js";
import {
    createOne115InfoCardController,
    createRateLimitNotifier,
    formatRateLimitNotice,
} from "../src/features/one115-web/info-card-controller.js";
import {
    AVATAR_BATCH_DELAY_MS,
    PREVIEW_HOVER_DELAY_MS,
    createOne115AvatarAndPreviewController,
    isPureActorFolderName,
    splitActorFolderNames,
} from "../src/features/one115-web/avatar-and-preview-controller.js";
import {
    createOne115InlinePotPlayerController,
} from "../src/features/one115-web/inline-potplayer-controller.js";

const cleanups = [];
afterEach(() => {
    while (cleanups.length) cleanups.pop()();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.head.innerHTML = "";
    document.body.innerHTML = "";
});

function createMemoryStorage(initial = {}) {
    const store = new Map(Object.entries(initial));
    return {
        store,
        getValue: vi.fn((key, fallback = null) => (store.has(key) ? store.get(key) : fallback)),
        setValue: vi.fn((key, value) => { store.set(key, value); }),
        removeValue: vi.fn((key) => { store.delete(key); }),
    };
}

function makeBytes(prefix) {
    const buf = new Uint8Array(Math.max(16, prefix.length));
    buf.set(prefix);
    return buf.buffer;
}

const JPEG_BYTES = makeBytes([0xff, 0xd8, 0xff, 0xe0]);
const PNG_BYTES = makeBytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP_BYTES = makeBytes([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
const GIF89_BYTES = makeBytes([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);

function buildModernDom(rows, { view = "list" } = {}) {
    const listActive = view === "list" ? " blue" : "";
    const gridActive = view === "grid" ? " blue" : "";
    const rowsHtml = rows.map((row, idx) => {
        const folderAttr = row.isFolder ? ` data-netdisk-folder-cid="${row.folderCid || row.fileId}"` : "";
        const iconSrc = row.isFolder ? "/icons/types/folder.svg" : "/icons/types/video.svg";
        return `
            <div class="file-list-item" data-file-id="${row.fileId}" data-index="${idx}">
                <div class="group relative cursor-pointer transition-colors file-list-item"${folderAttr}>
                    <div data-netdisk-list-row="true" class="flex items-center">
                        <label class="checkbox-area sel-label"><input type="checkbox"></label>
                        <div class="flex-shrink-0 w-10"><img class="w-8 h-8 object-contain" src="${iconSrc}" alt=""></div>
                        <div class="flex-1 min-w-0 px-4 pl-2">
                            <div class="flex flex-col justify-center">
                                <div data-netdisk-name-line="true">
                                    <div class="file-name-responsive" title="${row.name}"><span>${row.name}</span></div>
                                </div>
                            </div>
                        </div>
                    </div>
                    <div class="hidden group-hover:flex absolute left-0 right-0">
                        <div class="flex items-center bg-white">
                            <div data-menu-action="download"><button type="button">下载</button></div>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }).join("");

    const listWrap = view === "list"
        ? `<div class="file-list-wrap" data-netdisk-keyboard="true" data-netdisk-list-selectable="true">${rowsHtml}</div>`
        : `<div class="file-grid-item" data-file-id="grid-1" data-index="0"></div>`;

    document.body.innerHTML = `
        <div data-netdisk-toolbar="true">
            <button data-netdisk-view="list" type="button"><i class="icon-file-model ifm-list${listActive}"></i></button>
            <button data-netdisk-view="grid" type="button"><i class="icon-file-model ifm-thumb${gridActive}"></i></button>
        </div>
        ${listWrap}
    `;
}

function createWindowStub({ url = "https://115.com/storage/allfiles?cid=100&mode=wangpan", innerWidth = 1440, coarse = false } = {}) {
    const target = new EventTarget();
    return Object.assign(target, {
        location: new URL(url),
        innerWidth,
        innerHeight: 900,
        matchMedia: (query) => ({
            matches: query.includes("pointer: coarse") ? coarse : false,
            media: query,
            addEventListener() {},
            removeEventListener() {},
        }),
        getComputedStyle: (el) => window.getComputedStyle(el),
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
}

function createMockIntersectionObserver() {
    const instances = [];
    class MockIO {
        constructor(callback, options) {
            this.callback = callback;
            this.options = options;
            this.observed = new Set();
            this.disconnected = false;
            instances.push(this);
        }
        observe(el) { this.observed.add(el); }
        unobserve(el) { this.observed.delete(el); }
        disconnect() { this.disconnected = true; this.observed.clear(); }
        trigger(elements, isIntersecting = true) {
            this.callback(elements.map((target) => ({ target, isIntersecting })), this);
        }
        triggerAll(isIntersecting = true) {
            this.trigger([...this.observed], isIntersecting);
        }
    }
    return { MockIO, instances };
}

async function flushMicrotasks(times = 6) {
    for (let i = 0; i < times; i += 1) {
        await Promise.resolve();
    }
}

describe("one115-web styles", () => {
    it("exports idempotent stylesheet without numeric z-index or static inline style", () => {
        expect(ONE115_WEB_STYLE_ID).toBe("jhs-115-web-style");
        expect(ONE115_WEB_STYLES).toMatch(/\.jhs-115-info-card/);
        expect(ONE115_WEB_STYLES).not.toMatch(/\bz-index\s*:\s*[-+]?(?:\d|\.\d)/i);
        expect(ONE115_WEB_STYLES).not.toMatch(/\sstyle\s*=\s*["'`]/);

        const cleanup1 = ensureOne115WebStyles(document);
        const cleanup2 = ensureOne115WebStyles(document);
        expect(document.querySelectorAll(`#${ONE115_WEB_STYLE_ID}`)).toHaveLength(1);
        cleanup2();
        expect(document.querySelectorAll(`#${ONE115_WEB_STYLE_ID}`)).toHaveLength(1);
        cleanup1();
        expect(document.querySelectorAll(`#${ONE115_WEB_STYLE_ID}`)).toHaveLength(0);
    });
});

describe("one115-web public-meta-loader", () => {
    it("validates public HTTPS image URLs and JPEG/PNG/WEBP/GIF magic bytes", () => {
        expect(normalizePublicImageHttpsUrl("http://img.example.test/a.jpg")).toBe("https://img.example.test/a.jpg");
        expect(normalizePublicImageHttpsUrl("https://127.0.0.1/a.jpg")).toBe("");
        expect(normalizePublicImageHttpsUrl("https://192.168.1.5/a.jpg")).toBe("");
        expect(normalizePublicImageHttpsUrl("https://user:pass@img.example.test/a.jpg")).toBe("");
        expect(normalizePublicImageHttpsUrl("javascript:alert(1)")).toBe("");
        expect(normalizePublicImageHttpsUrl("data:image/png;base64,AAAA")).toBe("");

        expect(detectPublicImageFormat(JPEG_BYTES)?.mimeType).toBe("image/jpeg");
        expect(detectPublicImageFormat(PNG_BYTES)?.mimeType).toBe("image/png");
        expect(detectPublicImageFormat(WEBP_BYTES)?.mimeType).toBe("image/webp");
        expect(detectPublicImageFormat(GIF89_BYTES)?.mimeType).toBe("image/gif");
        expect(detectPublicImageFormat(makeBytes([0x3c, 0x68, 0x74, 0x6d]))).toBeNull();
    });

    it("prefers summaryService, falls back to 30d/5m public cache, then javbus/javdb/fc2", async () => {
        let nowMs = 1_000_000;
        const storage = createMemoryStorage();
        const summaryService = {
            getMovie: vi.fn((code) => (code === "SUM-001" ? { code: "SUM-001", title: "摘要标题", coverUrl: "https://cdn.example.test/sum.jpg" } : null)),
        };
        const sources = {
            javbus: vi.fn(async (code) => (code === "ABC-123" ? { source: "javbus", code, title: "公共标题", coverUrl: "https://cdn.example.test/abc.jpg" } : null)),
            javdb: vi.fn(async () => null),
            fc2: vi.fn(async () => null),
        };
        const loader = createOne115PublicMetaLoader({ storage, summaryService, sources, now: () => nowMs });

        const sumRes = await loader.loadMetadata("SUM-001");
        expect(sumRes.source).toBe("summary");
        expect(sources.javbus).not.toHaveBeenCalled();

        // Hit public source -> cached for 30d
        const firstHit = await loader.loadMetadata("ABC-123");
        expect(firstHit.source).toBe("javbus");
        expect(firstHit.meta?.title).toBe("公共标题");
        expect(sources.javbus).toHaveBeenCalledTimes(1);

        nowMs += ONE115_PUBLIC_META_HIT_TTL_MS - 1000;
        const cachedHit = await loader.loadMetadata("ABC-123");
        expect(cachedHit.source).toBe("cache");
        expect(sources.javbus).toHaveBeenCalledTimes(1);

        nowMs += 2000;
        await loader.loadMetadata("ABC-123");
        expect(sources.javbus).toHaveBeenCalledTimes(2);

        // Negative cache -> 5m TTL
        const miss1 = await loader.loadMetadata("MISS-999");
        expect(miss1.meta).toBeNull();
        expect(sources.javbus).toHaveBeenCalledTimes(3);
        nowMs += ONE115_PUBLIC_META_MISS_TTL_MS - 1000;
        await loader.loadMetadata("MISS-999");
        expect(sources.javbus).toHaveBeenCalledTimes(3);
        nowMs += 2000;
        await loader.loadMetadata("MISS-999");
        expect(sources.javbus).toHaveBeenCalledTimes(4);
    });

    it("fails closed on version > 1, missing version, or corrupt cache payloads without overwriting", async () => {
        for (const badPayload of [
            { version: 2, entries: {} },
            { entries: {} },
            "not-json{{{",
            ["invalid"],
        ]) {
            const storage = createMemoryStorage({ [ONE115_PUBLIC_META_CACHE_KEY]: badPayload });
            const sources = {
                javbus: vi.fn(async (code) => ({ source: "javbus", code, title: "ok" })),
            };
            const loader = createOne115PublicMetaLoader({ storage, sources });
            const result = await loader.loadMetadata("ABC-001");
            expect(loader.isCacheReadonlyLocked()).toBe(true);
            expect(result.meta?.title).toBe("ok");
            expect(storage.setValue).not.toHaveBeenCalled();
            expect(loader.writePublicCache("ABC-001", { source: "javbus", meta: { title: "ok" } })).toEqual({
                ok: false,
                reason: "readonly-locked",
            });
        }
    });

    it("reads and writes cross-realm cache and source meta objects without locking", async () => {
        const serialized = new Map();
        const storage = {
            getValue: vi.fn((key, fallback) => {
                if (!serialized.has(key)) return fallback;
                return vm.runInNewContext(`(${serialized.get(key)})`);
            }),
            setValue: vi.fn((key, value) => {
                serialized.set(key, JSON.stringify(value));
            }),
        };
        const sources = {
            javbus: vi.fn(async () => vm.runInNewContext('({ source: "javbus", code: "ABC-002", title: "Foreign Title" })')),
        };
        const loader = createOne115PublicMetaLoader({ storage, sources, now: () => 5000 });
        const foreignMeta = vm.runInNewContext('({ code: "ABC-001", title: "Cached Title" })');
        expect(loader.writePublicCache("ABC-001", { source: "javbus", meta: foreignMeta }).ok).toBe(true);
        expect(loader.isCacheReadonlyLocked()).toBe(false);

        const cached = await loader.loadMetadata("ABC-001");
        expect(loader.isCacheReadonlyLocked()).toBe(false);
        expect(cached.meta?.title).toBe("Cached Title");

        const fetched = await loader.loadMetadata("ABC-002");
        expect(loader.isCacheReadonlyLocked()).toBe(false);
        expect(fetched.meta?.title).toBe("Foreign Title");
    });

    it("blocks writing 115 logged-in fields or non-allowlisted sources into public meta cache", () => {
        const storage = createMemoryStorage();
        const loader = createOne115PublicMetaLoader({ storage });

        expect(loader.writePublicCache("ABC-1", { source: "one115", meta: { title: "x" } }).ok).toBe(false);
        expect(loader.writePublicCache("ABC-1", { source: "javxy", meta: { title: "x" } }).ok).toBe(false);
        for (const forbidden of [
            { fileId: "123" },
            { videoId: "456" },
            { pickCode: "pc1" },
            { folderId: "99" },
            { path: "/云下载/a.mp4" },
            { directUrl: "https://cdn.115.com/direct" },
            { cookie: "UID=1" },
            { nested: { pick_code: "pc2" } },
        ]) {
            const res = loader.writePublicCache("ABC-1", { source: "javbus", meta: { title: "x", ...forbidden } });
            expect(res.ok).toBe(false);
            expect(res.reason).toBe("forbidden-field");
        }
        expect(storage.setValue).not.toHaveBeenCalled();

        // LRU cap <= 1500
        let tick = 100;
        const capStorage = createMemoryStorage();
        const capLoader = createOne115PublicMetaLoader({ storage: capStorage, now: () => (tick += 1) });
        for (let i = 0; i < MAX_ONE115_PUBLIC_META_ENTRIES + 25; i += 1) {
            expect(capLoader.writePublicCache(`CODE-${i}`, { source: "javdb", meta: { title: `T${i}` } }).ok).toBe(true);
        }
        const stored = capStorage.store.get(ONE115_PUBLIC_META_CACHE_KEY);
        expect(Object.keys(stored.entries)).toHaveLength(MAX_ONE115_PUBLIC_META_ENTRIES);
        expect(stored.entries["CODE-0"]).toBeUndefined();
        expect(stored.entries[`CODE-${MAX_ONE115_PUBLIC_META_ENTRIES + 24}`]).toBeDefined();
    });

    it("fetches anti-hotlink images anonymously via HttpService with magic-byte validation and non-throwing pool onError", async () => {
        const http = {
            request: vi.fn(async (opts) => {
                expect(opts.responseType).toBe("arraybuffer");
                expect(opts.cacheScope).toBe("none");
                expect(opts.maxResponseBytes).toBe(5 * 1024 * 1024);
                expect(opts.requestOptions).toEqual({ anonymous: true });
                expect(opts.urlPolicy).toEqual({ trustClass: "custom-public" });
                if (opts.url.includes("gif")) return { status: 200, finalUrl: opts.url, responseHeaders: "Content-Type: image/gif", data: GIF89_BYTES };
                if (opts.url.includes("html")) return { status: 200, finalUrl: opts.url, responseHeaders: "Content-Type: text/html", data: makeBytes([0x3c, 0x68, 0x74, 0x6d]) };
                return { status: 200, finalUrl: opts.url, responseHeaders: "Content-Type: image/png", data: PNG_BYTES };
            }),
        };
        let seq = 0;
        const pool = createObjectUrlPool({
            createObjectURL: () => `blob:https://115.com/img-${++seq}`,
            revokeObjectURL: () => { throw new Error("revoke boom"); },
            onError: () => { /* must never throw */ },
        });
        const loader = createOne115PublicMetaLoader({ storage: createMemoryStorage(), http, urlPool: pool });

        const okUrl = await loader.resolveImageUrl("https://cdn.example.test/cover.png", { key: "cover:1" });
        expect(okUrl).toBe("blob:https://115.com/img-1");

        const busUrl = await loader.resolveImageUrl("https://www.javbus.com/pics/cover/abc.jpg", { key: "cover:bus" });
        expect(busUrl).toBe("blob:https://115.com/img-2");
        const busCall = http.request.mock.calls.find(([opts]) => opts.url.includes("www.javbus.com"))?.[0];
        expect(busCall?.headers?.Referer).toBe("https://www.javbus.com/");
        expect(busCall?.requestOptions).toEqual({ anonymous: true });

        const gifUrl = await loader.resolveImageUrl("https://cdn.example.test/anim.gif", { key: "gif:1" });
        expect(gifUrl).toBe("blob:https://115.com/img-3");

        expect(await loader.resolveImageUrl("https://cdn.example.test/fake.html", { key: "bad:1" })).toBe("");
        expect(await loader.resolveImageUrl("https://10.0.0.1/private.png", { key: "priv:1" })).toBe("");
        expect(() => pool.releaseAll()).not.toThrow();
    });
});

describe("one115-web info-card-controller", () => {
    it("supports 4 modes x 3 targets x dual width sliders, >=300px single-column, code copy, <=50 stills with >=160px upsampling, and safe local lightbox refcount", async () => {
        const { MockIO, instances: ioInstances } = createMockIntersectionObserver();
        vi.stubGlobal("IntersectionObserver", MockIO);

        const rows = [
            { fileId: "101", isFolder: false, name: "ABC-123.mp4" },
            { fileId: "102", isFolder: true, folderCid: "102", name: "DEF-456" },
        ];
        buildModernDom(rows);
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);

        let urlSeq = 0;
        const revoked = [];
        const pool = createObjectUrlPool({
            createObjectURL: () => `blob:https://115.com/card-${++urlSeq}`,
            revokeObjectURL: (url) => revoked.push(url),
        });

        const stills = Array.from({ length: 65 }, (_, i) => ({
            url: `https://cdn.example.test/high-${i}.jpg`,
            thumbnail: `https://cdn.example.test/thumb-${i}.jpg`,
        }));
        const metaLoader = {
            loadMetadata: vi.fn(async (code) => ({
                source: "javbus",
                meta: {
                    code,
                    title: "<img src=x onerror=alert(1)>标题",
                    actors: ["三上悠亚"],
                    date: "2026-01-01",
                    duration: "120分钟",
                    maker: "S1",
                    tags: ["单体作品"],
                    coverUrl: `https://cdn.example.test/cover-${code}.jpg`,
                    sampleImages: stills,
                },
            })),
            resolveImageUrl: vi.fn(async (url, opts) => {
                if (url.includes("cover")) return pool.register(new Blob(["c"], { type: "image/jpeg" }), opts?.key || url);
                return url;
            }),
        };

        let lastViewerArgs = null;
        let lastSession = null;
        const openImageViewer = vi.fn((source, options) => {
            lastViewerArgs = { source, options };
            lastSession = { close: vi.fn() };
            return lastSession;
        });
        const copyText = vi.fn(async () => true);

        let settings = {
            oneOneFiveWebInfoMode: "full",
            oneOneFiveWebInfoTarget: "all",
            oneOneFiveWebCoverWidth: 320,
            oneOneFiveWebStillsWidth: 180,
        };
        const controller = createOne115InfoCardController({
            hostAdapter: adapter,
            metaLoader,
            urlPool: pool,
            openImageViewer,
            getSettings: () => settings,
            copyText,
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();

        expect(ioInstances).toHaveLength(1);
        expect(ioInstances[0].options).toEqual({ rootMargin: "200px 0px" });
        ioInstances[0].triggerAll(true);
        await flushMicrotasks(12);

        const cards = [...document.querySelectorAll(".jhs-115-info-card")];
        expect(cards).toHaveLength(2);
        // XSS safety: literal textContent, zero injected img tags from title
        expect(cards[0].querySelector("img[onerror]")).toBeNull();
        expect(cards[0].textContent).toContain("<img src=x onerror=alert(1)>标题");
        // Cover >= 300px switches to single-column metadata layout
        expect(cards[0].getAttribute("data-single-column")).toBe("true");
        // No title attributes left inside card
        expect(cards[0].querySelectorAll("[title]")).toHaveLength(0);
        // Stills capped at <= 50 and >=160px uses high-res URL
        const stillImgs = [...cards[0].querySelectorAll(".jhs-115-info-card__stills img")];
        expect(stillImgs).toHaveLength(50);
        expect(stillImgs[0].getAttribute("src")).toBe("https://cdn.example.test/high-0.jpg");

        // Code copy via click and keyboard Enter/Space
        const codeBtn = cards[0].querySelector(".jhs-115-info-card__code");
        codeBtn.click();
        await flushMicrotasks();
        expect(copyText).toHaveBeenCalledWith("ABC-123");
        codeBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        codeBtn.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
        await flushMicrotasks();
        expect(copyText).toHaveBeenCalledTimes(3);

        // Local lightbox: preferLocalDocument: true, NO options.scope, retain/release around card unmount
        const coverImg = cards[0].querySelector(".jhs-115-info-card__cover img");
        const coverBlobUrl = coverImg.getAttribute("src");
        expect(coverBlobUrl.startsWith("blob:")).toBe(true);
        expect(pool.getRefCount(coverBlobUrl)).toBe(1);
        coverImg.click();
        expect(openImageViewer).toHaveBeenCalledOnce();
        expect(lastViewerArgs.options.preferLocalDocument).toBe(true);
        expect(lastViewerArgs.options.scope).toBeUndefined();
        expect(pool.getRefCount(coverBlobUrl)).toBe(2);

        // Switch target to "folder" -> unmounts video card, MUST NOT revoke open viewer's blob URL
        settings = { ...settings, oneOneFiveWebInfoTarget: "folder" };
        controller.applySettings(settings);
        ioInstances[0].triggerAll(true);
        await flushMicrotasks(10);
        expect(document.querySelectorAll(".jhs-115-info-card")).toHaveLength(1);
        expect(pool.getRefCount(coverBlobUrl)).toBe(1);
        expect(revoked).not.toContain(coverBlobUrl);

        // Closing lightbox releases final ref
        lastSession.close();
        expect(pool.getRefCount(coverBlobUrl)).toBe(0);
        expect(revoked).toContain(coverBlobUrl);

        // Stills < 160px uses thumbnail URL & cover < 300px is two-column
        settings = {
            oneOneFiveWebInfoMode: "full",
            oneOneFiveWebInfoTarget: "video",
            oneOneFiveWebCoverWidth: 200,
            oneOneFiveWebStillsWidth: 120,
        };
        controller.applySettings(settings);
        ioInstances[0].triggerAll(true);
        await flushMicrotasks(10);
        const videoCard = document.querySelector(".jhs-115-info-card");
        expect(videoCard.getAttribute("data-single-column")).toBe("false");
        expect(videoCard.querySelector(".jhs-115-info-card__stills img").getAttribute("src")).toBe("https://cdn.example.test/thumb-0.jpg");

        // Error during openImageViewer immediately releases retained ref without crashing host
        const videoCoverUrl = videoCard.querySelector(".jhs-115-info-card__cover img").getAttribute("src");
        openImageViewer.mockImplementationOnce(() => { throw new Error("viewer failed"); });
        videoCard.querySelector(".jhs-115-info-card__cover img").click();
        expect(pool.getRefCount(videoCoverUrl)).toBe(1);

        // Switch mode to off -> clears cards
        settings = { ...settings, oneOneFiveWebInfoMode: "off" };
        controller.applySettings(settings);
        expect(document.querySelectorAll(".jhs-115-info-card")).toHaveLength(0);
    });

    it("unmounts cards on grid view and remounts automatically when returning to list view", async () => {
        const { MockIO, instances: ioInstances } = createMockIntersectionObserver();
        vi.stubGlobal("IntersectionObserver", MockIO);
        buildModernDom([{ fileId: "201", isFolder: false, name: "XYZ-789.mp4" }], { view: "list" });
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);
        const pool = createObjectUrlPool({ createObjectURL: () => "blob:https://115.com/g1", revokeObjectURL: vi.fn() });
        const metaLoader = {
            loadMetadata: vi.fn(async (code) => ({ source: "javbus", meta: { code, title: "标题" } })),
            resolveImageUrl: vi.fn(async () => ""),
        };
        const controller = createOne115InfoCardController({
            hostAdapter: adapter,
            metaLoader,
            urlPool: pool,
            openImageViewer: vi.fn(),
            getSettings: () => ({ oneOneFiveWebInfoMode: "compact", oneOneFiveWebInfoTarget: "all", oneOneFiveWebCoverWidth: 180, oneOneFiveWebStillsWidth: 160 }),
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();
        ioInstances[0].triggerAll(true);
        await flushMicrotasks(8);
        expect(document.querySelectorAll(".jhs-115-info-card")).toHaveLength(1);

        // Switch to grid
        buildModernDom([], { view: "grid" });
        await flushMicrotasks(8);
        expect(document.querySelectorAll(".jhs-115-info-card")).toHaveLength(0);

        // Switch back to list
        buildModernDom([{ fileId: "201", isFolder: false, name: "XYZ-789.mp4" }], { view: "list" });
        await flushMicrotasks(8);
        ioInstances[0].triggerAll(true);
        await flushMicrotasks(8);
        expect(document.querySelectorAll(".jhs-115-info-card")).toHaveLength(1);
    });
});

describe("one115-web avatar-and-preview-controller", () => {
    it("filters non-actor folder names and splits up to 4 actors after stripping modifiers", () => {
        expect(isPureActorFolderName("波多野结衣")).toBe(true);
        expect(isPureActorFolderName("ABC-123")).toBe(false);
        expect(isPureActorFolderName("云下载")).toBe(false);
        expect(isPureActorFolderName("新建文件夹")).toBe(false);
        expect(isPureActorFolderName("回收站")).toBe(false);
        expect(isPureActorFolderName("https://example.com")).toBe(false);
        expect(isPureActorFolderName("movie.mp4")).toBe(false);
        expect(isPureActorFolderName("最新地址福利")).toBe(false);
        expect(splitActorFolderNames("（无码）演员一、演员二/演员三,演员四&演员五")).toEqual([
            "演员一", "演员二", "演员三", "演员四",
        ]);
    });

    it("batches actor avatar lookup in 80ms window (summary -> gfriends -> SVG fallback) and handles 350ms hover preview", async () => {
        vi.useFakeTimers();
        buildModernDom([
            { fileId: "301", isFolder: true, folderCid: "301", name: "波多野结衣" },
            { fileId: "302", isFolder: true, folderCid: "302", name: "三上悠亚" },
            { fileId: "303", isFolder: true, folderCid: "303", name: "未知演员" },
            { fileId: "304", isFolder: true, folderCid: "304", name: "云下载" },
            { fileId: "305", isFolder: false, name: "ABC-123.mp4" },
        ]);
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);
        const summaryService = {
            getAvatar: vi.fn((name) => (name === "波多野结衣" ? { url: "https://cdn.example.test/hatano.jpg" } : null)),
        };
        const avatarAdapter = {
            searchAvatars: vi.fn(async (names) => {
                expect(names).toEqual(["三上悠亚", "未知演员"]);
                return ["https://cdn.jsdelivr.net/gh/gfriends/gfriends/Content/yua/三上悠亚.jpg"];
            }),
        };

        const card = document.createElement("div");
        card.className = "jhs-115-info-card";
        const previewTarget = document.createElement("img");
        previewTarget.setAttribute("data-jhs-preview-url", "https://cdn.example.test/full.jpg");
        previewTarget.setAttribute("title", "should be removed");
        card.append(previewTarget);
        document.body.append(card);

        const controller = createOne115AvatarAndPreviewController({
            hostAdapter: adapter,
            summaryService,
            avatarAdapter,
            getSettings: () => ({ enable115WebActressAvatar: true, enable115WebCoverHover: true }),
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();

        // Not called synchronously before 80ms batch window
        expect(avatarAdapter.searchAvatars).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(AVATAR_BATCH_DELAY_MS);
        expect(avatarAdapter.searchAvatars).toHaveBeenCalledOnce();

        const avatars = [...document.querySelectorAll("[data-jhs-115-avatar]")];
        expect(avatars).toHaveLength(3);
        expect(avatars[0].querySelector("img")?.getAttribute("src")).toBe("https://cdn.example.test/hatano.jpg");
        expect(avatars[1].querySelector("img")?.getAttribute("src")).toContain("gfriends");
        expect(avatars[2].querySelector("svg")).not.toBeNull();

        // Native title cleared inside .jhs-115-info-card
        expect(previewTarget.hasAttribute("title")).toBe(false);

        // Hover preview delayed 350ms
        previewTarget.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, clientX: 100, clientY: 100 }));
        await vi.advanceTimersByTimeAsync(PREVIEW_HOVER_DELAY_MS - 10);
        expect(document.querySelector(".jhs-115-hover-preview")?.classList.contains("is-visible") ?? false).toBe(false);
        await vi.advanceTimersByTimeAsync(20);
        const previewEl = document.querySelector(".jhs-115-hover-preview");
        expect(previewEl?.classList.contains("is-visible")).toBe(true);

        // Immediate hide on wheel / pointerdown / pointerout
        win.dispatchEvent(new Event("wheel"));
        expect(previewEl?.classList.contains("is-visible")).toBe(false);
    });
});

describe("one115-web inline-potplayer-controller", () => {
    it("renders buttons only for video files, makes zero API calls on load, prevents double-click via aria-busy, and falls back to 115vod", async () => {
        buildModernDom([
            { fileId: "401", isFolder: false, name: "ABC-123.mp4" },
            { fileId: "402", isFolder: false, name: "notes.txt" },
            { fileId: "403", isFolder: true, folderCid: "403", name: "波多野结衣" },
        ]);
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);

        let resolveDir;
        const offline = {
            listDirectory: vi.fn(() => new Promise((resolve) => { resolveDir = resolve; })),
        };
        const matchService = {
            resolvePlayAction: vi.fn(async () => ({ ok: true, kind: "clipboard", mode: "potplayer", launchHref: "potplayer://", fallbackHref: "https://115vod.com/?pickcode=pc401" })),
        };
        const onNotify = vi.fn();
        const openFallbackUrl = vi.fn();
        const controller = createOne115InlinePotPlayerController({
            hostAdapter: adapter,
            offline,
            matchService,
            getSettings: () => ({ oneOneFivePlayerMode: "potplayer" }),
            clipboard: { writeRaw: vi.fn(async () => true) },
            openFallbackUrl,
            onNotify,
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();

        const buttons = [...document.querySelectorAll("[data-jhs-115-potplayer]")];
        expect(buttons).toHaveLength(1);
        expect(offline.listDirectory).not.toHaveBeenCalled();

        // Click + immediate double-click blocked by aria-busy
        buttons[0].click();
        expect(buttons[0].getAttribute("aria-busy")).toBe("true");
        buttons[0].click();
        expect(offline.listDirectory).toHaveBeenCalledTimes(1);

        resolveDir({
            items: [{ fileId: "401", pickCode: "pc401", name: "ABC-123.mp4" }],
            nextOffset: 1,
            hasMore: false,
        });
        await flushMicrotasks(8);
        expect(matchService.resolvePlayAction).toHaveBeenCalledOnce();
        expect(buttons[0].hasAttribute("aria-busy")).toBe(false);

        // Scan-limit fallback notifies and triggers 115vod fallback action
        onNotify.mockClear();
        const limitBtn = buttons[0];
        vi.spyOn(adapter, "resolveRowPickCode").mockResolvedValueOnce({
            ok: false,
            reason: "scan-limit-exceeded",
            message: "当前目录条目较多，未在前 10 页定位到该文件，已回退官方网页播放",
        });
        limitBtn.click();
        await flushMicrotasks(8);
        expect(onNotify).toHaveBeenCalledWith(expect.stringContaining("10 页"), expect.objectContaining({ fallbackAction: expect.any(Function) }));
        const fallbackAction = onNotify.mock.calls[0][1].fallbackAction;
        fallbackAction();
        expect(openFallbackUrl).toHaveBeenCalledWith(expect.stringContaining("115vod"));
        expect(limitBtn.hasAttribute("aria-busy")).toBe(false);
    });
});

describe("115 web info card async and style edge-case regressions", () => {
    it("skips insertRowAvatar if view switched to grid, setting disabled, or row detached during async searchAvatars", async () => {
        vi.useFakeTimers();
        buildModernDom([
            { fileId: "601", isFolder: true, folderCid: "601", name: "波多野结衣" },
        ]);
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);
        const insertSpy = vi.spyOn(adapter, "insertRowAvatar");
        let resolveAvatars;
        const avatarAdapter = {
            searchAvatars: vi.fn(() => new Promise((resolve) => { resolveAvatars = resolve; })),
        };
        const settings = { enable115WebActressAvatar: true, enable115WebCoverHover: false };
        const controller = createOne115AvatarAndPreviewController({
            hostAdapter: adapter,
            avatarAdapter,
            getSettings: () => settings,
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();

        const flushPromise = controller.flushPendingAvatars();
        // Switch to grid before searchAvatars resolves
        buildModernDom([], { view: "grid" });
        resolveAvatars(["https://cdn.jsdelivr.net/gh/gfriends/gfriends/Content/a/波多野结衣.jpg"]);
        await flushPromise;

        expect(insertSpy).not.toHaveBeenCalled();
        expect(document.querySelectorAll("[data-jhs-115-avatar]")).toHaveLength(0);

        // Also guard against setting turned off while in-flight
        buildModernDom([{ fileId: "602", isFolder: true, folderCid: "602", name: "三上悠亚" }]);
        controller.refresh();
        let resolveSecond;
        avatarAdapter.searchAvatars.mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));
        const flushSecond = controller.flushPendingAvatars();
        settings.enable115WebActressAvatar = false;
        controller.applySettings(settings);
        resolveSecond(["https://cdn.jsdelivr.net/gh/gfriends/gfriends/Content/a/三上悠亚.jpg"]);
        await flushSecond;
        expect(insertSpy).not.toHaveBeenCalled();
    });

    it("releases in-flight cover blob URL and skips mounting when a single row disappears before resolveImageUrl completes", async () => {
        const { MockIO, instances: ioInstances } = createMockIntersectionObserver();
        vi.stubGlobal("IntersectionObserver", MockIO);
        buildModernDom([
            { fileId: "701", isFolder: false, name: "AAA-111.mp4" },
            { fileId: "702", isFolder: false, name: "BBB-222.mp4" },
        ]);
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);
        const revoked = [];
        const pool = createObjectUrlPool({
            createObjectURL: () => "blob:https://115.com/stale-701",
            revokeObjectURL: (url) => revoked.push(url),
        });
        let resolveCover;
        const metaLoader = {
            loadMetadata: vi.fn(async (code) => ({
                source: "javbus",
                meta: { code, title: "标题", coverUrl: `https://cdn.example.test/${code}.jpg` },
            })),
            resolveImageUrl: vi.fn((url, opts) => new Promise((resolve) => {
                resolveCover = () => resolve(pool.register(new Blob(["img"], { type: "image/jpeg" }), opts?.key || url));
            })),
        };
        const staleRowEl = document.querySelector('.file-list-item[data-file-id="701"]');
        const controller = createOne115InfoCardController({
            hostAdapter: adapter,
            metaLoader,
            urlPool: pool,
            openImageViewer: vi.fn(),
            getSettings: () => ({ oneOneFiveWebInfoMode: "compact", oneOneFiveWebInfoTarget: "video", oneOneFiveWebCoverWidth: 180, oneOneFiveWebStillsWidth: 160 }),
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();

        // Trigger only row 701
        ioInstances[0].trigger([staleRowEl], true);
        await flushMicrotasks(6);
        expect(resolveCover).toBeTypeOf("function");

        // Remove row 701 from DOM while resolveImageUrl is in flight
        staleRowEl.remove();
        await flushMicrotasks(4);

        resolveCover();
        await flushMicrotasks(8);

        expect(staleRowEl.querySelector(".jhs-115-info-card")).toBeNull();
        expect(pool.getRefCount("blob:https://115.com/stale-701")).toBe(0);
        expect(revoked).toContain("blob:https://115.com/stale-701");
    });

    it("re-injects inline PotPlayer button when host replaces row DOM node with the same key", async () => {
        buildModernDom([{ fileId: "801", isFolder: false, name: "REP-801.mp4" }]);
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);
        const controller = createOne115InlinePotPlayerController({
            hostAdapter: adapter,
            offline: { listDirectory: vi.fn() },
            matchService: { resolvePlayAction: vi.fn() },
            getSettings: () => ({ oneOneFivePlayerMode: "potplayer" }),
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();
        expect(document.querySelectorAll("[data-jhs-115-potplayer]")).toHaveLength(1);

        // Replace row DOM with a brand-new element carrying the exact same data-file-id
        buildModernDom([{ fileId: "801", isFolder: false, name: "REP-801.mp4" }]);
        await flushMicrotasks(6);

        expect(document.querySelectorAll("[data-jhs-115-potplayer]")).toHaveLength(1);
    });

    it("matches gfriends avatar filenames exactly (no substring collision, strips AI-Fix- and suffix)", async () => {
        vi.useFakeTimers();
        buildModernDom([
            { fileId: "901", isFolder: true, folderCid: "901", name: "悠亚" },
            { fileId: "902", isFolder: true, folderCid: "902", name: "三上悠亚" },
        ]);
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);
        const avatarAdapter = {
            searchAvatars: vi.fn(async () => [
                "https://cdn.jsdelivr.net/gh/gfriends/gfriends/Content/s1/AI-Fix-%E4%B8%89%E4%B8%8A%E6%82%A0%E4%BA%9A-12345.jpg?t=1",
            ]),
        };
        const controller = createOne115AvatarAndPreviewController({
            hostAdapter: adapter,
            avatarAdapter,
            getSettings: () => ({ enable115WebActressAvatar: true, enable115WebCoverHover: false }),
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();
        await vi.advanceTimersByTimeAsync(AVATAR_BATCH_DELAY_MS);

        const rowShort = document.querySelector('.file-list-item[data-file-id="901"]');
        const rowFull = document.querySelector('.file-list-item[data-file-id="902"]');
        expect(rowShort.querySelector("[data-jhs-115-avatar] img")).toBeNull();
        expect(rowShort.querySelector("[data-jhs-115-avatar] svg")).not.toBeNull();
        expect(rowFull.querySelector("[data-jhs-115-avatar] img")?.getAttribute("src")).toContain("AI-Fix-");
    });

    it("rejects deeply nested (>6 levels) forbidden fields and handles circular references safely", () => {
        const storage = createMemoryStorage();
        const loader = createOne115PublicMetaLoader({ storage });

        let deep = { pickCode: "secret-deep" };
        for (let i = 0; i < 10; i += 1) deep = { nested: deep };
        const res = loader.writePublicCache("DEEP-1", { source: "javbus", meta: { title: "ok", deep } });
        expect(res).toEqual({ ok: false, reason: "forbidden-field" });

        const circular = { title: "ok" };
        circular.self = circular;
        expect(loader.writePublicCache("CIRC-1", { source: "javbus", meta: circular }).ok).toBe(true);
    });

    it("idempotently injects and cleans up one115-web styles from inline-potplayer-controller standalone", () => {
        buildModernDom([{ fileId: "951", isFolder: false, name: "STY-951.mp4" }]);
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);
        const controller = createOne115InlinePotPlayerController({
            hostAdapter: adapter,
            offline: { listDirectory: vi.fn() },
            matchService: { resolvePlayAction: vi.fn() },
            getSettings: () => ({ oneOneFivePlayerMode: "potplayer" }),
            doc: document,
            win,
        });
        expect(document.getElementById(ONE115_WEB_STYLE_ID)).toBeNull();
        controller.start();
        expect(document.querySelectorAll(`#${ONE115_WEB_STYLE_ID}`)).toHaveLength(1);
        controller.destroy();
        expect(document.querySelectorAll(`#${ONE115_WEB_STYLE_ID}`)).toHaveLength(0);
    });

    it("expires negative avatar cache misses after 5-minute TTL so transient failures recover", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-27T00:00:00Z"));
        buildModernDom([{ fileId: "961", isFolder: true, folderCid: "961", name: "波多野结衣" }]);
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);
        const avatarAdapter = {
            searchAvatars: vi.fn()
                .mockResolvedValueOnce([])
                .mockResolvedValueOnce(["https://cdn.jsdelivr.net/gh/gfriends/gfriends/Content/a/%E6%B3%A2%E5%A4%9A%E9%87%8E%E7%BB%93%E8%A1%A3.jpg"]),
        };
        const controller = createOne115AvatarAndPreviewController({
            hostAdapter: adapter,
            avatarAdapter,
            getSettings: () => ({ enable115WebActressAvatar: true, enable115WebCoverHover: false }),
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();
        await vi.advanceTimersByTimeAsync(AVATAR_BATCH_DELAY_MS);
        expect(avatarAdapter.searchAvatars).toHaveBeenCalledTimes(1);
        expect(document.querySelector("[data-jhs-115-avatar] img")).toBeNull();

        // Advance past 5m negative cache TTL and replace row to re-trigger lookup
        await vi.advanceTimersByTimeAsync(5 * 60 * 1000 + 1000);
        buildModernDom([{ fileId: "962", isFolder: true, folderCid: "962", name: "波多野结衣" }]);
        await flushMicrotasks(4);
        await vi.advanceTimersByTimeAsync(AVATAR_BATCH_DELAY_MS);

        expect(avatarAdapter.searchAvatars).toHaveBeenCalledTimes(2);
        expect(document.querySelector("[data-jhs-115-avatar] img")?.getAttribute("src")).toContain("gfriends");
    });
});

describe("115 web info card lightbox and hover image edge cases", () => {
    it("keeps open local lightbox blob URL alive across controller.destroy() and revokes only on session.close()", async () => {
        const { MockIO, instances: ioInstances } = createMockIntersectionObserver();
        vi.stubGlobal("IntersectionObserver", MockIO);
        buildModernDom([{ fileId: "1001", isFolder: false, name: "DST-001.mp4" }]);
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);
        const revoked = [];
        const pool = createObjectUrlPool({
            createObjectURL: () => "blob:https://115.com/keep-open-1001",
            revokeObjectURL: (url) => revoked.push(url),
        });
        const metaLoader = {
            loadMetadata: vi.fn(async (code) => ({
                source: "javbus",
                meta: { code, title: "灯箱存活测试", coverUrl: "https://cdn.example.test/keep-open.jpg" },
            })),
            resolveImageUrl: vi.fn(async (_url, opts) => pool.register(new Blob(["img"], { type: "image/jpeg" }), opts?.key || "k")),
        };
        let activeSession = null;
        const openImageViewer = vi.fn(() => {
            activeSession = { close: vi.fn() };
            return activeSession;
        });
        const controller = createOne115InfoCardController({
            hostAdapter: adapter,
            metaLoader,
            urlPool: pool,
            openImageViewer,
            getSettings: () => ({ oneOneFiveWebInfoMode: "compact", oneOneFiveWebInfoTarget: "all", oneOneFiveWebCoverWidth: 180, oneOneFiveWebStillsWidth: 160 }),
            doc: document,
            win,
        });
        controller.start();
        ioInstances[0].triggerAll(true);
        await flushMicrotasks(10);

        const coverImg = document.querySelector(".jhs-115-info-card__cover img");
        const blobUrl = coverImg.getAttribute("src");
        expect(blobUrl).toBe("blob:https://115.com/keep-open-1001");
        coverImg.click();
        expect(pool.getRefCount(blobUrl)).toBe(2);

        // Destroy controller while lightbox is still open
        controller.destroy();
        expect(pool.getRefCount(blobUrl)).toBe(1);
        expect(revoked).toEqual([]);

        // Closing lightbox releases the final ref exactly once
        activeSession.close();
        expect(pool.getRefCount(blobUrl)).toBe(0);
        expect(revoked).toEqual([blobUrl]);
    });

    it("avoids viewport overflow on initial undecoded hover box, repositions on load, and hides on error", async () => {
        vi.useFakeTimers();
        buildModernDom([{ fileId: "1002", isFolder: false, name: "HOV-002.mp4" }]);
        const win = createWindowStub();
        win.innerWidth = 480;
        win.innerHeight = 360;
        const adapter = new One115HostAdapter(document, win);

        const card = document.createElement("div");
        card.className = "jhs-115-info-card";
        const previewTarget = document.createElement("img");
        previewTarget.setAttribute("data-jhs-preview-url", "https://cdn.example.test/large-preview.jpg");
        card.append(previewTarget);
        document.body.append(card);

        const controller = createOne115AvatarAndPreviewController({
            hostAdapter: adapter,
            getSettings: () => ({ enable115WebActressAvatar: false, enable115WebCoverHover: true }),
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();

        // Intercept created overlay rect to simulate undecoded empty box (16x16) before load
        let rectWidth = 16;
        let rectHeight = 16;
        const origCreateElement = document.createElement.bind(document);
        let overlayImg = null;
        vi.spyOn(document, "createElement").mockImplementation((tag, options) => {
            const el = origCreateElement(tag, options);
            if (tag === "div") {
                el.getBoundingClientRect = () => ({ width: rectWidth, height: rectHeight, top: 0, left: 0, right: rectWidth, bottom: rectHeight });
            } else if (tag === "img") {
                Object.defineProperty(el, "complete", { configurable: true, get: () => rectWidth > 100 });
                Object.defineProperty(el, "naturalWidth", { configurable: true, get: () => (rectWidth > 100 ? rectWidth : 0) });
                overlayImg = el;
            }
            return el;
        });

        const parseTranslate = (el) => {
            const match = el.style.transform.match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px/);
            return match ? { x: Number(match[1]), y: Number(match[2]) } : { x: NaN, y: NaN };
        };

        previewTarget.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, clientX: 470, clientY: 350 }));
        await vi.advanceTimersByTimeAsync(PREVIEW_HOVER_DELAY_MS);
        const overlay = document.querySelector(".jhs-115-hover-preview");
        expect(overlay?.classList.contains("is-visible")).toBe(true);

        // First placement must use max-dimension fallback rather than 16x16 empty box
        const initialPos = parseTranslate(overlay);
        expect(initialPos.x).toBeLessThanOrEqual(480 - 420 - 8);
        expect(initialPos.y).toBeLessThanOrEqual(360 - 300);

        // Image finishes decoding at 400x300 while pointer stays still
        rectWidth = 400;
        rectHeight = 300;
        overlayImg.dispatchEvent(new Event("load"));
        const loadedPos = parseTranslate(overlay);
        expect(loadedPos.x).toBeGreaterThanOrEqual(8);
        expect(loadedPos.x + 400).toBeLessThanOrEqual(480 - 8);
        expect(loadedPos.y).toBeGreaterThanOrEqual(8);
        expect(loadedPos.y + 300).toBeLessThanOrEqual(360 - 8);

        // Error hides the preview overlay to avoid broken image frame
        overlayImg.dispatchEvent(new Event("error"));
        expect(overlay.classList.contains("is-visible")).toBe(false);
    });

    it("removes failed full-mode stills, hides empty stills grid, and collapses failed cover", async () => {
        const { MockIO, instances: ioInstances } = createMockIntersectionObserver();
        vi.stubGlobal("IntersectionObserver", MockIO);
        buildModernDom([{ fileId: "1003", isFolder: false, name: "ERR-003.mp4" }]);
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);
        const pool = createObjectUrlPool({ createObjectURL: () => "blob:https://115.com/err-cover", revokeObjectURL: vi.fn() });
        const metaLoader = {
            loadMetadata: vi.fn(async (code) => ({
                source: "javbus",
                meta: {
                    code,
                    title: "裂图降级测试",
                    coverUrl: "https://cdn.example.test/err-cover.jpg",
                    sampleImages: [
                        { url: "https://cdn.example.test/s1.jpg", thumbnail: "https://cdn.example.test/s1-t.jpg" },
                        { url: "https://cdn.example.test/s2.jpg", thumbnail: "https://cdn.example.test/s2-t.jpg" },
                    ],
                },
            })),
            resolveImageUrl: vi.fn(async (_url, opts) => pool.register(new Blob(["c"], { type: "image/jpeg" }), opts?.key || "c")),
        };
        const controller = createOne115InfoCardController({
            hostAdapter: adapter,
            metaLoader,
            urlPool: pool,
            openImageViewer: vi.fn(),
            getSettings: () => ({ oneOneFiveWebInfoMode: "full", oneOneFiveWebInfoTarget: "all", oneOneFiveWebCoverWidth: 180, oneOneFiveWebStillsWidth: 160 }),
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();
        ioInstances[0].triggerAll(true);
        await flushMicrotasks(10);

        const card = document.querySelector(".jhs-115-info-card");
        const stillImgs = [...card.querySelectorAll(".jhs-115-info-card__stills img")];
        expect(stillImgs).toHaveLength(2);

        // First still fails -> removed, grid stays with 1 remaining still
        stillImgs[0].dispatchEvent(new Event("error"));
        expect(card.querySelectorAll(".jhs-115-info-card__still")).toHaveLength(1);
        expect(card.querySelector(".jhs-115-info-card__stills")).not.toBeNull();

        // Last still fails -> grid removed cleanly
        stillImgs[1].dispatchEvent(new Event("error"));
        expect(card.querySelector(".jhs-115-info-card__stills")).toBeNull();

        // Cover fails -> cover section collapsed
        const coverImg = card.querySelector(".jhs-115-info-card__cover img");
        coverImg.dispatchEvent(new Event("error"));
        expect(card.querySelector(".jhs-115-info-card__cover")).toBeNull();
        expect(card.getAttribute("data-has-cover")).toBe("false");
    });
});

describe("115 web info card overlay listener cleanup", () => {
    it("detaches stale overlay img listeners on teardown so late load/error cannot affect next hover", async () => {
        vi.useFakeTimers();
        const mountTarget = (url) => {
            const card = document.createElement("div");
            card.className = "jhs-115-info-card";
            const target = document.createElement("img");
            target.setAttribute("data-jhs-preview-url", url);
            card.append(target);
            document.body.append(card);
            return target;
        };

        buildModernDom([{ fileId: "1101", isFolder: false, name: "OVL-1101.mp4" }]);
        const win = createWindowStub();
        win.innerWidth = 800;
        win.innerHeight = 600;
        const adapter = new One115HostAdapter(document, win);
        const targetA = mountTarget("https://cdn.example.test/a.jpg");

        const controller = createOne115AvatarAndPreviewController({
            hostAdapter: adapter,
            getSettings: () => ({ enable115WebActressAvatar: false, enable115WebCoverHover: true }),
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();

        // 1. Hover target A for 350ms and capture stale imgA reference
        targetA.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, clientX: 100, clientY: 100 }));
        await vi.advanceTimersByTimeAsync(PREVIEW_HOVER_DELAY_MS);
        const overlayA = document.querySelector(".jhs-115-hover-preview");
        const imgA = overlayA?.querySelector("img");
        expect(overlayA?.classList.contains("is-visible")).toBe(true);
        expect(imgA).not.toBeNull();

        // 2. Switch to grid (triggers removePreviewOverlay), then switch back to list
        buildModernDom([], { view: "grid" });
        await flushMicrotasks(4);
        expect(document.querySelector(".jhs-115-hover-preview")).toBeNull();

        buildModernDom([{ fileId: "1102", isFolder: false, name: "OVL-1102.mp4" }]);
        const targetB = mountTarget("https://cdn.example.test/b.jpg");
        await flushMicrotasks(4);

        // 3. Hover target B (timer pending < 350ms); stale imgA error/load must not cancel B's timer
        targetB.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, clientX: 150, clientY: 160 }));
        await vi.advanceTimersByTimeAsync(PREVIEW_HOVER_DELAY_MS - 50);
        imgA.dispatchEvent(new Event("error"));
        imgA.dispatchEvent(new Event("load"));
        await vi.advanceTimersByTimeAsync(60);

        const overlayB = document.querySelector(".jhs-115-hover-preview");
        const imgB = overlayB?.querySelector("img");
        expect(overlayB?.classList.contains("is-visible")).toBe(true);
        expect(imgB).not.toBe(imgA);
        expect(imgB?.getAttribute("src")).toBe("https://cdn.example.test/b.jpg");

        // 4. While B is visible, stale imgA error/load must neither hide B nor reposition B
        const transformBefore = overlayB.style.transform;
        const rectSpy = vi.spyOn(overlayB, "getBoundingClientRect");
        imgA.dispatchEvent(new Event("error"));
        imgA.dispatchEvent(new Event("load"));
        expect(overlayB.classList.contains("is-visible")).toBe(true);
        expect(overlayB.style.transform).toBe(transformBefore);
        expect(rectSpy).not.toHaveBeenCalled();
    });
});

describe("one115-web auto-lookup extraction, layout, cover fallback, rate limit notice, and title translation", () => {
    it("skips non-target movie/software filenames, non-video files, and extensionless files while loading folders", async () => {
        const { MockIO, instances: ioInstances } = createMockIntersectionObserver();
        vi.stubGlobal("IntersectionObserver", MockIO);
        const fixture = JSON.parse(readFileSync(path.resolve("tests/fixtures/one115-auto-lookup-samples.json"), "utf8"));
        const nonTargetNames = fixture.samples
            .filter((item) => item.category === "reported_non_targets")
            .map((item) => item.input);
        expect(nonTargetNames).toHaveLength(8);

        const rows = [
            ...nonTargetNames.map((name, idx) => ({ fileId: `neg-${idx}`, isFolder: false, name })),
            { fileId: "non-vid-1", isFolder: false, name: "SSIS-001.txt" },
            { fileId: "non-vid-2", isFolder: false, name: "SSIS-002.zip" },
            { fileId: "no-ext-file", isFolder: false, name: "SSIS-003" },
            { fileId: "folder-ok", isFolder: true, folderCid: "folder-ok", name: "SSIS-004" },
        ];
        buildModernDom(rows);
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);
        const pool = createObjectUrlPool({ createObjectURL: () => "blob:https://115.com/f1", revokeObjectURL: vi.fn() });
        const metaLoader = {
            loadMetadata: vi.fn(async (code) => ({ source: "javbus", meta: { code, title: "有效目录作品" } })),
            resolveImageUrl: vi.fn(async () => ""),
        };
        const controller = createOne115InfoCardController({
            hostAdapter: adapter,
            metaLoader,
            urlPool: pool,
            openImageViewer: vi.fn(),
            getSettings: () => ({ oneOneFiveWebInfoMode: "compact", oneOneFiveWebInfoTarget: "all", oneOneFiveWebCoverWidth: 180, oneOneFiveWebStillsWidth: 160 }),
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();
        ioInstances[0].triggerAll(true);
        await flushMicrotasks(10);

        expect(metaLoader.loadMetadata).toHaveBeenCalledTimes(1);
        expect(metaLoader.loadMetadata).toHaveBeenCalledWith("SSIS-004", expect.anything());
        const cards = [...document.querySelectorAll(".jhs-115-info-card")];
        expect(cards).toHaveLength(1);
        expect(cards[0].getAttribute("data-has-cover")).toBe("false");
    });

    it("renders full-mode stills as a direct child of cardEl and defines single-column and align-self CSS rules", async () => {
        const { MockIO, instances: ioInstances } = createMockIntersectionObserver();
        vi.stubGlobal("IntersectionObserver", MockIO);
        buildModernDom([{ fileId: "stills-1", isFolder: false, name: "STL-001.mp4" }]);
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);
        const pool = createObjectUrlPool({ createObjectURL: () => "blob:https://115.com/s-cover", revokeObjectURL: vi.fn() });
        const metaLoader = {
            loadMetadata: vi.fn(async (code) => ({
                source: "javbus",
                meta: {
                    code,
                    title: "剧照排版测试",
                    coverUrl: "https://cdn.example.test/cover.jpg",
                    sampleImages: ["https://cdn.example.test/still-1.jpg"],
                },
            })),
            resolveImageUrl: vi.fn(async (_url, opts) => pool.register(new Blob(["c"], { type: "image/jpeg" }), opts?.key || "c")),
        };
        const controller = createOne115InfoCardController({
            hostAdapter: adapter,
            metaLoader,
            urlPool: pool,
            openImageViewer: vi.fn(),
            getSettings: () => ({ oneOneFiveWebInfoMode: "full", oneOneFiveWebInfoTarget: "all", oneOneFiveWebCoverWidth: 180, oneOneFiveWebStillsWidth: 160 }),
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();
        ioInstances[0].triggerAll(true);
        await flushMicrotasks(10);

        const card = document.querySelector(".jhs-115-info-card");
        const stills = card.querySelector(".jhs-115-info-card__stills");
        const body = card.querySelector(".jhs-115-info-card__body");
        expect(card.getAttribute("data-has-cover")).toBe("true");
        expect(stills?.parentElement).toBe(card);
        expect(body?.querySelector(".jhs-115-info-card__stills")).toBeNull();
        expect(ONE115_WEB_STYLES).toMatch(/\.jhs-115-info-card\[data-has-cover="false"\]/);
        expect(ONE115_WEB_STYLES).toMatch(/\.jhs-115-info-card__cover\s*\{[^}]*align-self:\s*start/);
        expect(ONE115_WEB_STYLES).toMatch(/\.jhs-115-info-card__stills\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/);
    });

    it("re-fetches cover fallback via resolveImageUrl, collapses on failed second fetch, and skips fallback for javdb primary source", async () => {
        const { MockIO, instances: ioInstances } = createMockIntersectionObserver();
        vi.stubGlobal("IntersectionObserver", MockIO);
        buildModernDom([
            { fileId: "fb-ok", isFolder: false, name: "FBK-001.mp4" },
            { fileId: "fb-fail", isFolder: false, name: "FBK-002.mp4" },
            { fileId: "fb-db", isFolder: false, name: "FBK-003.mp4" },
        ]);
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);
        let seq = 0;
        const pool = createObjectUrlPool({ createObjectURL: () => `blob:https://115.com/fb-${++seq}`, revokeObjectURL: vi.fn() });
        const logger = { debug: vi.fn(), warn: vi.fn() };
        const fallbackSecretUrl = "https://cdn.example.test/fb-fail.jpg?token=secret-query";
        const metaLoader = {
            loadMetadata: vi.fn(async (code) => ({
                source: code === "FBK-003" ? "javdb" : "javbus",
                meta: {
                    code,
                    title: `封面回退 ${code}`,
                    coverUrl: `https://cdn.example.test/primary-${code}.jpg`,
                },
            })),
            resolveCoverFallback: vi.fn(async (code) => {
                if (code === "FBK-001") return { ok: true, coverUrl: "https://cdn.example.test/fb-ok.jpg" };
                if (code === "FBK-002") return { ok: true, coverUrl: fallbackSecretUrl };
                return { ok: false, reason: "skipped" };
            }),
            resolveImageUrl: vi.fn(async (url, opts) => {
                if (url.includes("fb-ok.jpg")) {
                    return pool.register(new Blob(["ok"], { type: "image/jpeg" }), opts?.key || url);
                }
                return "";
            }),
        };
        const controller = createOne115InfoCardController({
            hostAdapter: adapter,
            metaLoader,
            urlPool: pool,
            openImageViewer: vi.fn(),
            getSettings: () => ({ oneOneFiveWebInfoMode: "standard", oneOneFiveWebInfoTarget: "all", oneOneFiveWebCoverWidth: 180, oneOneFiveWebStillsWidth: 160 }),
            logger,
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();
        ioInstances[0].triggerAll(true);
        await flushMicrotasks(16);

        expect(metaLoader.resolveCoverFallback).toHaveBeenCalledTimes(2);
        expect(metaLoader.resolveCoverFallback).toHaveBeenCalledWith("FBK-001", expect.objectContaining({ currentSource: "javbus" }));
        expect(metaLoader.resolveCoverFallback).toHaveBeenCalledWith("FBK-002", expect.objectContaining({ currentSource: "javbus" }));
        expect(metaLoader.resolveImageUrl).toHaveBeenCalledWith("https://cdn.example.test/fb-ok.jpg", expect.objectContaining({ key: "cover-fallback:FBK-001" }));
        expect(metaLoader.resolveImageUrl).toHaveBeenCalledWith(fallbackSecretUrl, expect.objectContaining({ key: "cover-fallback:FBK-002" }));

        const cards = [...document.querySelectorAll(".jhs-115-info-card")];
        expect(cards).toHaveLength(3);
        const byCode = new Map(cards.map((card) => [card.querySelector(".jhs-115-info-card__code")?.textContent, card]));
        expect(byCode.get("FBK-001")?.getAttribute("data-has-cover")).toBe("true");
        expect(byCode.get("FBK-001")?.querySelector(".jhs-115-info-card__cover img")?.getAttribute("src")).toMatch(/^blob:/);
        expect(byCode.get("FBK-002")?.getAttribute("data-has-cover")).toBe("false");
        expect(byCode.get("FBK-002")?.querySelector(".jhs-115-info-card__cover")).toBeNull();
        expect(byCode.get("FBK-003")?.getAttribute("data-has-cover")).toBe("false");

        const loggedText = JSON.stringify(logger.debug.mock.calls);
        expect(loggedText).not.toContain("secret-query");
        expect(loggedText).not.toContain(fallbackSecretUrl);
    });

    it("formats distinct rate-limit notices and deduplicates notifications per domain window", () => {
        const cooldownMsg = formatRateLimitNotice({ domain: "javdb.com", remainingSeconds: 15 });
        expect(cooldownMsg).toContain("已自动暂停并冷却约 15 秒");
        expect(cooldownMsg).not.toContain("已跳过当前条目");

        const skipMsg = formatRateLimitNotice({ domain: "javbus.com", remainingSeconds: 0 });
        expect(skipMsg).toContain("已跳过当前条目的该源请求");
        expect(skipMsg).not.toContain("冷却约");
        expect(skipMsg).not.toContain("0 秒");

        let clock = 1_000;
        const onNotify = vi.fn();
        const notifier = createRateLimitNotifier({ onNotify, now: () => clock });
        expect(notifier.notify({ domain: "javdb.com", remainingSeconds: 15 })).toBe(true);
        expect(notifier.notify({ domain: "javdb.com", remainingSeconds: 15 })).toBe(false);
        expect(onNotify).toHaveBeenCalledTimes(1);
        clock += 16_000;
        expect(notifier.notify({ domain: "javdb.com", remainingSeconds: 0 })).toBe(true);
        expect(onNotify).toHaveBeenCalledTimes(2);
        expect(onNotify.mock.calls[1][0]).toContain("已跳过当前条目的该源请求");
        expect(onNotify.mock.calls[1][0]).not.toContain("0 秒");

        // Throwing consumer callback must not propagate.
        const safeNotifier = createRateLimitNotifier({
            onNotify: () => { throw new Error("sink error"); },
            now: () => clock,
        });
        expect(() => safeNotifier.notify({ domain: "example.com", remainingSeconds: 10 })).not.toThrow();
    });

    it("translates titles across compact/standard/full, honors titleZh/Chinese/peekCached, deduplicates errors, and cancels on abort", async () => {
        const { MockIO, instances: ioInstances } = createMockIntersectionObserver();
        vi.stubGlobal("IntersectionObserver", MockIO);

        const rows = [
            { fileId: "tr-1", isFolder: false, name: "TRN-001.mp4" },
            { fileId: "tr-2", isFolder: false, name: "TRN-002.mp4" },
            { fileId: "tr-3", isFolder: false, name: "TRN-003.mp4" },
            { fileId: "tr-4", isFolder: false, name: "TRN-004.mp4" },
        ];
        buildModernDom(rows);
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);
        const pool = createObjectUrlPool({ createObjectURL: () => "blob:https://115.com/tr", revokeObjectURL: vi.fn() });
        const metaByCode = {
            "TRN-001": { code: "TRN-001", title: "日本語タイトル一" },
            "TRN-002": { code: "TRN-002", title: "原題", titleZh: "已有中文标题" },
            "TRN-003": { code: "TRN-003", title: "纯粹中文标题" },
            "TRN-004": { code: "TRN-004", title: "キャッシュ済みタイトル" },
        };
        const metaLoader = {
            loadMetadata: vi.fn(async (code) => ({ source: "javbus", meta: metaByCode[code] })),
            resolveImageUrl: vi.fn(async () => ""),
        };
        const translation = {
            peekCached: vi.fn(async (text) => (text === "キャッシュ済みタイトル" ? "已缓存中文标题" : null)),
            translate: vi.fn(async (text) => {
                if (text === "日本語タイトル一") return "中文译文一";
                return "";
            }),
        };
        const onFeedback = vi.fn();
        let settings = {
            oneOneFiveWebInfoMode: "compact",
            oneOneFiveWebInfoTarget: "all",
            oneOneFiveWebCoverWidth: 180,
            oneOneFiveWebStillsWidth: 160,
            translateTitle: true,
        };
        const controller = createOne115InfoCardController({
            hostAdapter: adapter,
            metaLoader,
            urlPool: pool,
            openImageViewer: vi.fn(),
            getSettings: () => settings,
            translation,
            onFeedback,
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();

        for (const mode of ["compact", "standard", "full"]) {
            settings = { ...settings, oneOneFiveWebInfoMode: mode };
            controller.applySettings(settings);
            ioInstances[0].triggerAll(true);
            await flushMicrotasks(16);

            const byCode = new Map([...document.querySelectorAll(".jhs-115-info-card")]
                .map((card) => [card.querySelector(".jhs-115-info-card__code")?.textContent, card]));
            const t1 = byCode.get("TRN-001")?.querySelector(".jhs-115-info-card__title");
            expect(t1?.textContent).toBe("中文译文一");
            expect(t1?.getAttribute("title")).toBe("日本語タイトル一");

            const t2 = byCode.get("TRN-002")?.querySelector(".jhs-115-info-card__title");
            expect(t2?.textContent).toBe("已有中文标题");
            expect(t2?.getAttribute("title")).toBe("原題");

            const t3 = byCode.get("TRN-003")?.querySelector(".jhs-115-info-card__title");
            expect(t3?.textContent).toBe("纯粹中文标题");
            expect(t3?.hasAttribute("title")).toBe(false);

            const t4 = byCode.get("TRN-004")?.querySelector(".jhs-115-info-card__title");
            expect(t4?.textContent).toBe("已缓存中文标题");
            expect(t4?.getAttribute("title")).toBe("キャッシュ済みタイトル");
        }
        // Only TRN-001 called translate (titleZh, already-Chinese, and peekCached skipped network calls).
        expect(translation.translate.mock.calls.every(([text]) => text === "日本語タイトル一")).toBe(true);
        expect(translation.peekCached.mock.calls.some(([text]) => text === "纯粹中文标题")).toBe(false);
        expect(translation.peekCached.mock.calls.some(([text]) => text === "原題")).toBe(false);

        // Mode off disables translation.
        translation.translate.mockClear();
        settings = { ...settings, oneOneFiveWebInfoMode: "off" };
        controller.applySettings(settings);
        expect(translation.translate).not.toHaveBeenCalled();

        // Failure keeps original text, renders mild inline notice, and deduplicates page feedback by error type.
        translation.peekCached.mockResolvedValue(null);
        translation.translate.mockImplementation(async (text) => {
            if (text === "キャッシュ済みタイトル") {
                throw Object.assign(new Error("limited"), { code: "RATE_LIMITED" });
            }
            throw new Error("boom");
        });
        settings = { ...settings, oneOneFiveWebInfoMode: "compact" };
        controller.applySettings(settings);
        ioInstances[0].triggerAll(true);
        await flushMicrotasks(16);

        const failByCode = new Map([...document.querySelectorAll(".jhs-115-info-card")]
            .map((card) => [card.querySelector(".jhs-115-info-card__code")?.textContent, card]));
        expect(failByCode.get("TRN-001")?.querySelector(".jhs-115-info-card__title")?.textContent).toBe("日本語タイトル一");
        expect(failByCode.get("TRN-001")?.querySelector("[data-jhs-translate-notice]")?.textContent).toBe("标题翻译暂不可用，已保留原文");
        expect(failByCode.get("TRN-004")?.querySelector("[data-jhs-translate-notice]")?.textContent).toBe("翻译触发限流，已保留原文");
        expect(onFeedback).toHaveBeenCalledTimes(2);

        // Abort on unmount / setting change must not throw, notify, or mutate detached title.
        onFeedback.mockClear();
        let resolveLate;
        translation.translate.mockImplementationOnce((_text, opts) => new Promise((resolve, reject) => {
            opts?.scope?.signal?.addEventListener("abort", () => {
                reject(new DOMException("aborted", "AbortError"));
            });
            resolveLate = resolve;
        }));
        settings = { ...settings, oneOneFiveWebInfoMode: "standard" };
        controller.applySettings(settings);
        ioInstances[0].triggerAll(true);
        await flushMicrotasks(8);
        const detachedTitle = document.querySelector(".jhs-115-info-card__title");
        controller.applySettings({ ...settings, translateTitle: false });
        resolveLate?.("迟到的译文");
        await flushMicrotasks(8);
        expect(detachedTitle?.textContent).not.toBe("迟到的译文");
        expect(onFeedback).not.toHaveBeenCalled();
    });

    it("renders play SVG icon inside inline PotPlayer button while preserving textContent", () => {
        buildModernDom([{ fileId: "ico-1", isFolder: false, name: "ICO-001.mp4" }]);
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);
        const controller = createOne115InlinePotPlayerController({
            hostAdapter: adapter,
            offline: { listDirectory: vi.fn() },
            matchService: { resolvePlayAction: vi.fn() },
            getSettings: () => ({ oneOneFivePlayerMode: "potplayer" }),
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();
        const btn = document.querySelector("[data-jhs-115-potplayer]");
        expect(btn?.querySelector('svg[data-jhs-icon="play"]')).not.toBeNull();
        expect(btn?.textContent).toBe("PotPlayer");
    });

    it("triggers resolveCoverFallback and re-fetches via resolveImageUrl when primary javbus source returns empty coverUrl", async () => {
        const { MockIO, instances: ioInstances } = createMockIntersectionObserver();
        vi.stubGlobal("IntersectionObserver", MockIO);
        buildModernDom([
            { fileId: "empty-ok", isFolder: false, name: "EMP-001.mp4" },
            { fileId: "empty-db", isFolder: false, name: "EMP-002.mp4" },
        ]);
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);
        let seq = 0;
        const pool = createObjectUrlPool({ createObjectURL: () => `blob:https://115.com/emp-${++seq}`, revokeObjectURL: vi.fn() });
        const metaLoader = {
            loadMetadata: vi.fn(async (code) => ({
                source: code === "EMP-002" ? "javdb" : "javbus",
                meta: {
                    code,
                    title: `空封面回退 ${code}`,
                    coverUrl: "",
                },
            })),
            resolveCoverFallback: vi.fn(async (code) => (
                code === "EMP-001"
                    ? { ok: true, coverUrl: "https://cdn.example.test/emp-fallback.jpg" }
                    : { ok: false, reason: "skipped" }
            )),
            resolveImageUrl: vi.fn(async (url, opts) => (
                url === "https://cdn.example.test/emp-fallback.jpg"
                    ? pool.register(new Blob(["ok"], { type: "image/jpeg" }), opts?.key || url)
                    : ""
            )),
        };
        const controller = createOne115InfoCardController({
            hostAdapter: adapter,
            metaLoader,
            urlPool: pool,
            openImageViewer: vi.fn(),
            getSettings: () => ({ oneOneFiveWebInfoMode: "standard", oneOneFiveWebInfoTarget: "all", oneOneFiveWebCoverWidth: 180, oneOneFiveWebStillsWidth: 160 }),
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();
        ioInstances[0].triggerAll(true);
        await flushMicrotasks(16);

        expect(metaLoader.resolveCoverFallback).toHaveBeenCalledTimes(1);
        expect(metaLoader.resolveCoverFallback).toHaveBeenCalledWith("EMP-001", expect.objectContaining({ currentSource: "javbus" }));
        expect(metaLoader.resolveImageUrl).toHaveBeenCalledWith("https://cdn.example.test/emp-fallback.jpg", expect.objectContaining({ key: "cover-fallback:EMP-001" }));
        const byCode = new Map([...document.querySelectorAll(".jhs-115-info-card")]
            .map((card) => [card.querySelector(".jhs-115-info-card__code")?.textContent, card]));
        expect(byCode.get("EMP-001")?.getAttribute("data-has-cover")).toBe("true");
        expect(byCode.get("EMP-001")?.querySelector(".jhs-115-info-card__cover img")?.getAttribute("src")).toMatch(/^blob:/);
        expect(byCode.get("EMP-002")?.getAttribute("data-has-cover")).toBe("false");
    });

    it("restores origin source from public cache snapshot on cache hits and skips fallback for cached javdb entries", async () => {
        const { MockIO, instances: ioInstances } = createMockIntersectionObserver();
        vi.stubGlobal("IntersectionObserver", MockIO);
        buildModernDom([
            { fileId: "c-db-empty", isFolder: false, name: "CDB-001.mp4" },
            { fileId: "c-db-fail", isFolder: false, name: "CDB-002.mp4" },
            { fileId: "c-bus-empty", isFolder: false, name: "CBS-001.mp4" },
            { fileId: "c-bus-fail", isFolder: false, name: "CBS-002.mp4" },
        ]);
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);
        let seq = 0;
        const pool = createObjectUrlPool({ createObjectURL: () => `blob:https://115.com/cache-${++seq}`, revokeObjectURL: vi.fn() });
        const metaLoader = {
            loadMetadata: vi.fn(async (code) => {
                if (code === "CDB-001") return { source: "cache", meta: { code: " cdb-001 ", title: "缓存 JavDB 空封面", coverUrl: "" } };
                if (code === "CDB-002") return { source: "cache", meta: { code: " cdb-002 ", title: "缓存 JavDB 失败封面", coverUrl: "https://cdn.example.test/fail-db.jpg" } };
                if (code === "CBS-001") return { source: "cache", meta: { code: " cbs-001 ", title: "缓存 JavBus 空封面", coverUrl: "" } };
                return { source: "cache", meta: { code: "CBS-002", title: "缓存 JavBus 失败封面", coverUrl: "https://cdn.example.test/fail-bus.jpg" } };
            }),
            readPublicCacheSnapshot: vi.fn(() => ({
                readonlyLocked: false,
                entries: {
                    "CDB-001": { miss: false, source: "javdb" },
                    "CDB-002": { miss: false, source: "javdb" },
                    "CBS-001": { miss: false, source: "javbus" },
                    "CBS-002": { miss: false, source: "javbus" },
                },
            })),
            resolveCoverFallback: vi.fn(async (code) => ({ ok: true, coverUrl: `https://cdn.example.test/fb-${code}.jpg` })),
            resolveImageUrl: vi.fn(async (url, opts) => (
                url.includes("/fb-")
                    ? pool.register(new Blob(["fb"], { type: "image/jpeg" }), opts?.key || url)
                    : ""
            )),
        };
        const controller = createOne115InfoCardController({
            hostAdapter: adapter,
            metaLoader,
            urlPool: pool,
            openImageViewer: vi.fn(),
            getSettings: () => ({ oneOneFiveWebInfoMode: "standard", oneOneFiveWebInfoTarget: "all", oneOneFiveWebCoverWidth: 180, oneOneFiveWebStillsWidth: 160 }),
            doc: document,
            win,
        });
        cleanups.push(() => controller.destroy());
        controller.start();
        ioInstances[0].triggerAll(true);
        await flushMicrotasks(20);

        expect(metaLoader.resolveCoverFallback).toHaveBeenCalledTimes(2);
        expect(metaLoader.resolveCoverFallback).toHaveBeenCalledWith("cbs-001", expect.objectContaining({ currentSource: "javbus" }));
        expect(metaLoader.resolveCoverFallback).toHaveBeenCalledWith("CBS-002", expect.objectContaining({ currentSource: "javbus" }));
        expect(metaLoader.resolveCoverFallback).not.toHaveBeenCalledWith(expect.stringMatching(/CDB-/i), expect.anything());
        expect(metaLoader.resolveImageUrl).toHaveBeenCalledWith("https://cdn.example.test/fb-cbs-001.jpg", expect.objectContaining({ key: "cover-fallback:cbs-001" }));
        expect(metaLoader.resolveImageUrl).toHaveBeenCalledWith("https://cdn.example.test/fb-CBS-002.jpg", expect.objectContaining({ key: "cover-fallback:CBS-002" }));

        const byCode = new Map([...document.querySelectorAll(".jhs-115-info-card")]
            .map((card) => [card.querySelector(".jhs-115-info-card__code")?.textContent?.trim().toUpperCase(), card]));
        expect(byCode.get("CDB-001")?.getAttribute("data-has-cover")).toBe("false");
        expect(byCode.get("CDB-002")?.getAttribute("data-has-cover")).toBe("false");
        expect(byCode.get("CBS-001")?.getAttribute("data-has-cover")).toBe("true");
        expect(byCode.get("CBS-002")?.getAttribute("data-has-cover")).toBe("true");
    });

    it("degrades safely when public cache snapshot throws, returns null/locked/miss, or is absent, and notices empty translations", async () => {
        const scenarios = [
            { name: "throws", snapshotFn: () => { throw new TypeError("secret=should-not-log"); }, expectLog: true },
            { name: "null", snapshotFn: () => null, expectLog: false },
            { name: "locked", snapshotFn: () => ({ readonlyLocked: true, entries: { "DEG-001": { miss: false, source: "javdb" } } }), expectLog: false },
            { name: "miss", snapshotFn: () => ({ readonlyLocked: false, entries: { "DEG-001": { miss: true, source: "javdb" } } }), expectLog: false },
            { name: "absent", snapshotFn: undefined, expectLog: false },
        ];
        for (const scenario of scenarios) {
            document.body.innerHTML = "";
            const { MockIO, instances: ioInstances } = createMockIntersectionObserver();
            vi.stubGlobal("IntersectionObserver", MockIO);
            buildModernDom([{ fileId: `deg-${scenario.name}`, isFolder: false, name: "DEG-001.mp4" }]);
            const win = createWindowStub();
            const adapter = new One115HostAdapter(document, win);
            const pool = createObjectUrlPool({ createObjectURL: () => `blob:https://115.com/${scenario.name}`, revokeObjectURL: vi.fn() });
            const logger = { debug: vi.fn(), warn: vi.fn() };
            const metaLoader = {
                loadMetadata: vi.fn(async (code) => ({ source: "cache", meta: { code, title: "日本語タイトル", coverUrl: "" } })),
                resolveCoverFallback: vi.fn(async () => ({ ok: false, reason: "not-found" })),
                resolveImageUrl: vi.fn(async () => ""),
                ...(scenario.snapshotFn ? { readPublicCacheSnapshot: vi.fn(scenario.snapshotFn) } : {}),
            };
            const translation = scenario.name === "absent"
                ? { peekCached: vi.fn(async () => null), translate: vi.fn(async () => "") }
                : null;
            const controller = createOne115InfoCardController({
                hostAdapter: adapter,
                metaLoader,
                urlPool: pool,
                openImageViewer: vi.fn(),
                getSettings: () => ({
                    oneOneFiveWebInfoMode: "compact",
                    oneOneFiveWebInfoTarget: "all",
                    oneOneFiveWebCoverWidth: 180,
                    oneOneFiveWebStillsWidth: 160,
                    translateTitle: scenario.name === "absent",
                }),
                translation,
                logger,
                doc: document,
                win,
            });
            controller.start();
            ioInstances[0].triggerAll(true);
            await flushMicrotasks(16);

            const card = document.querySelector(".jhs-115-info-card");
            expect(card).not.toBeNull();
            expect(card?.getAttribute("data-has-cover")).toBe("false");
            expect(metaLoader.resolveCoverFallback).toHaveBeenCalledWith("DEG-001", expect.objectContaining({ currentSource: "cache" }));
            if (scenario.expectLog) {
                expect(logger.debug).toHaveBeenCalledWith("[one115-web] public cache snapshot read failed", { name: "TypeError" });
                expect(JSON.stringify(logger.debug.mock.calls)).not.toContain("should-not-log");
            }
            if (scenario.name === "absent") {
                expect(card?.querySelector(".jhs-115-info-card__title")?.textContent).toBe("日本語タイトル");
                expect(card?.querySelector("[data-jhs-translate-notice]")?.textContent).toBe("标题翻译暂不可用，已保留原文");
            }
            controller.destroy();
        }
    });
});
