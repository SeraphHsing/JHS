// @ts-check
// @vitest-environment jsdom

import jqueryFactory from "jquery";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandRegistry } from "../src/app/command-registry.js";
import { DependencyContainer } from "../src/app/dependency-container.js";
import { FeatureRuntime } from "../src/app/feature-runtime.js";
import { PORT, SERVICE } from "../src/contracts/tokens.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { JavDbHostAdapter } from "../src/platform/hosts/javdb-host-adapter.js";
import { DiagnosticsService } from "../src/services/diagnostics-service.js";
import { MagnetService } from "../src/services/magnet-service.js";
import detailManifest from "../src/features/detail/manifest.js";
import { DetailWorkspaceController } from "../src/features/detail/detail-workspace-controller.js";
import { NativeMagnetWorkspaceController } from "../src/features/detail/native-magnet-workspace-controller.js";
import { WHATSLINK_PREVIEW_STYLE_ID, acquireWhatsLinkPreviewStyles } from "../src/ui/detail/whatslink-preview-dialog.js";

const $ = jqueryFactory;
/** @type {LifecycleScope[]} */
const scopes = [];

afterEach(() => {
    scopes.splice(0).forEach((s) => s.dispose());
    document.body.innerHTML = "";
    localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

/** @param {Record<string, any>} [initial] */
function makeSettings(initial = {}) {
    /** @type {Record<string, any>} */
    let snapshot = {
        enableMagnetsFilter: "no",
        magnetDisplayMode: "native-replace",
        nativeMagnetDefaultTab: "native",
        magnetSortMode: "quality",
        enable123Offline: true,
        enable115Offline: false,
        enableWhatsLinkCheck: false,
        ...initial,
    };
    const target = new EventTarget();
    return {
        snapshot: () => ({ ...snapshot }),
        set: vi.fn(async (/** @type {string} */ key, /** @type {any} */ value) => {
            snapshot = { ...snapshot, [key]: value };
            target.dispatchEvent(new CustomEvent("settings.changed", { detail: { names: [key], snapshot: { ...snapshot } } }));
            return { ...snapshot };
        }),
        update: vi.fn(async (/** @type {(draft: Record<string, any>) => void} */ mutator) => {
            const draft = { ...snapshot };
            mutator(draft);
            const names = Object.keys(draft).filter((k) => draft[k] !== snapshot[k]);
            snapshot = draft;
            if (names.length) target.dispatchEvent(new CustomEvent("settings.changed", { detail: { names, snapshot: { ...snapshot } } }));
            return { ...snapshot };
        }),
        addEventListener: target.addEventListener.bind(target),
        removeEventListener: target.removeEventListener.bind(target),
    };
}

function makeEvents() {
    /** @type {Map<string, Set<Function>>} */
    const listeners = new Map();
    return {
        on: vi.fn((/** @type {string} */ name, /** @type {Function} */ handler) => {
            if (!listeners.has(name)) listeners.set(name, new Set());
            listeners.get(name)?.add(handler);
            return () => listeners.get(name)?.delete(handler);
        }),
        emit: async (/** @type {string} */ name, /** @type {any} */ payload) => {
            for (const handler of [...(listeners.get(name) ?? [])]) await handler(payload);
        },
    };
}

/** @param {Record<string, any>} [handlers] */
function makeMagnetService(handlers = {}) {
    const sources = [
        { id: "javdb", name: "JavDB", enabled: true, priority: 15, baseUrl: "https://javdb.com" },
        { id: "u9a9", name: "U9A9", enabled: true, priority: 20, baseUrl: "https://u9a9.com" },
    ];
    const torrentAdapter = {
        getSources: () => sources.filter((s) => s.id !== "javdb"),
        targetUrl: (/** @type {string} */ id, /** @type {string} */ kw) => `https://${id}.example/search?q=${encodeURIComponent(kw)}`,
        search: vi.fn(async (/** @type {string} */ id, /** @type {string} */ kw, /** @type {any} */ opts) => (handlers.search ? handlers.search(id, kw, opts) : [])),
    };
    const javdbAdapter = {
        searchMagnets: vi.fn(async () => []),
    };
    const integrations = {
        list: (/** @type {string} */ cap) => (cap === "magnet.search" ? [{ id: "torrent-sources" }] : cap === "movie.magnets" ? [{ id: "javdb" }] : []),
        getAdapter: (/** @type {string} */ id) => (id === "torrent-sources" ? torrentAdapter : id === "javdb" ? javdbAdapter : null),
    };
    return {
        magnetService: new MagnetService(/** @type {any} */ (integrations), { settings: handlers.settings }),
        torrentAdapter,
    };
}

function makeFakeDialog() {
    let nextId = 1;
    /** @type {Map<number, { options: any, closed: boolean }>} */
    const opened = new Map();
    const open = vi.fn((/** @type {any} */ options) => {
        const id = nextId++;
        opened.set(id, { options, closed: false });
        options.success?.(options.content, id);
        return id;
    });
    const close = vi.fn((/** @type {number} */ id) => {
        const entry = opened.get(id);
        if (!entry || entry.closed) return;
        entry.closed = true;
        entry.options.end?.();
    });
    return { open, close, opened };
}

function makeStrictStyles() {
    /** @type {Map<string, string>} */
    const registered = new Map();
    const register = vi.fn((/** @type {string} */ id, /** @type {string} */ css) => {
        if (registered.has(id)) throw new Error(`Duplicate style: ${id}`);
        registered.set(id, css);
        return () => {
            registered.delete(id);
        };
    });
    return { register, registered };
}

function renderJavDbDetailDom() {
    const hashValid = "a".repeat(40);
    const ed2kHash = "0123456789abcdef0123456789abcdef";
    const validEd2k = `ed2k://|file|ABC-123.mp4|2147483648|${ed2kHash}|/`;
    const invalidMagnet = "magnet:?xt=urn:btih:not-a-valid-hash";
    const httpLink = "https://example.com/not-supported";
    const aggHash = "b".repeat(40);

    document.body.innerHTML = `
        <main class="container">
            <div class="video-detail">
                <section class="movie-panel-info"><div class="panel-block first-block"><strong>番號:</strong><span class="value">ABC-123</span></div></section>
                <div class="video-meta-panel"><h2><a title="複製番號" data-clipboard-text="ABC-123">ABC-123</a> <strong>ABC-123 Test</strong></h2></div>
                <section class="video-panel">
                    <div class="magnet-links" data-controller="magnet-sort">
                        <div id="magnets-content">
                            <div class="item" id="row-magnet">
                                <div class="magnet-name">
                                    <a href="magnet:?xt=urn:btih:${hashValid}"><span class="name">ABC-123 4K</span></a>
                                    <div class="meta">6.40 GB</div>
                                </div>
                                <div class="date">2026-12-01</div>
                                <div class="buttons"><button class="copy-to-clipboard" data-clipboard-text="magnet:?xt=urn:btih:${hashValid}">复制</button></div>
                            </div>
                            <div class="item" id="row-ed2k">
                                <div class="magnet-name">
                                    <a href="${validEd2k}"><span class="name">ABC-123.mp4</span></a>
                                    <div class="meta">2.00 GB</div>
                                </div>
                                <div class="date">2026-12-01</div>
                                <div class="buttons"><button class="copy-to-clipboard" data-clipboard-text="${validEd2k}">复制</button></div>
                            </div>
                            <div class="item" id="row-invalid">
                                <div class="magnet-name">
                                    <a href="${invalidMagnet}"><span class="name">ABC-123 BAD</span></a>
                                    <div class="meta">1.00 GB</div>
                                </div>
                                <div class="date">2026-12-01</div>
                                <div class="buttons"><button class="copy-to-clipboard" data-clipboard-text="${invalidMagnet}">复制</button></div>
                            </div>
                            <div class="item" id="row-http">
                                <div class="magnet-name">
                                    <a href="${httpLink}"><span class="name">ABC-123 HTTP</span></a>
                                    <div class="meta">1.00 GB</div>
                                </div>
                                <div class="date">2026-12-01</div>
                                <div class="buttons"><button class="copy-to-clipboard" data-clipboard-text="${httpLink}">复制</button></div>
                            </div>
                        </div>
                    </div>
                </section>
            </div>
        </main>
    `;
    return {
        validMagnet: `magnet:?xt=urn:btih:${hashValid}`,
        validEd2k,
        aggMagnet: `magnet:?xt=urn:btih:${aggHash}`,
        invalidMagnet,
        httpLink,
    };
}

describe("detail workspace WhatsLink integration", () => {
    it("renders zero .jhs-whatslink-btn across native and aggregate tabs when enableWhatsLinkCheck is false", async () => {
        const { aggMagnet } = renderJavDbDetailDom();
        const settings = makeSettings({ enableWhatsLinkCheck: false });
        const events = makeEvents();
        const { magnetService, torrentAdapter } = makeMagnetService({
            settings,
            search: async (id) => (id === "u9a9" ? [{ title: "ABC-123 AGG", magnet: aggMagnet, size: "5.0 GB", seeders: 12 }] : []),
        });
        const scope = new LifecycleScope("test:wl-detail-off");
        scopes.push(scope);
        const hostAdapter = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc"));
        const controller = new NativeMagnetWorkspaceController({
            document, window, hostAdapter, route: "detail", settings, events, magnetService,
            clipboard: { copyText: vi.fn(async () => true) },
            ui: { jquery: $ },
            dialog: makeFakeDialog(),
            whatslink: { preview: vi.fn() },
            diagnostics: { recordError: vi.fn() },
            scope,
        });

        expect(controller.start()).toBe(true);
        expect(document.querySelectorAll(".jhs-magnet-ws__native-pane .jhs-whatslink-btn")).toHaveLength(0);

        // Switch to aggregate tab and verify zero buttons there too (native rows are seeded into aggregate)
        const aggTab = /** @type {HTMLButtonElement} */ (document.querySelector('[data-tab="aggregate"]'));
        aggTab.click();
        await vi.waitFor(() => expect(torrentAdapter.search).toHaveBeenCalledOnce());
        await vi.waitFor(() => expect(document.querySelectorAll(".jhs-magnet-ws__agg-pane .magnet-result").length).toBeGreaterThanOrEqual(1));
        expect(document.querySelectorAll(".jhs-magnet-ws__agg-pane .magnet-result")).toHaveLength(4);
        expect(document.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);
    });

    it("shows action buttons only for valid magnet/ED2K links when enabled and opens preview with the clicked link and trigger", async () => {
        const { validMagnet, validEd2k, aggMagnet } = renderJavDbDetailDom();
        const settings = makeSettings({ enableWhatsLinkCheck: true });
        const events = makeEvents();
        const { magnetService } = makeMagnetService({
            settings,
            search: async (id) => (id === "u9a9" ? [
                { title: "ABC-123 AGG VALID", magnet: aggMagnet, size: "5.0 GB", seeders: 12 },
            ] : []),
        });
        const preview = vi.fn(async (rawLink) => ({
            result: {
                status: "screenshots",
                indexed: true,
                protocol: rawLink.startsWith("ed2k:") ? "ed2k" : "magnet",
                cacheKey: "k",
                shortHash: "12345678",
                type: "VIDEO",
                fileType: "video",
                fileTypeLabel: "视频",
                name: "Sample Preview",
                size: 1024,
                count: 1,
                screenshots: [{ url: "https://img.example.com/1.jpg", time: 10 }],
            },
        }));
        const openImageViewer = vi.fn(async () => undefined);
        const dialog = makeFakeDialog();
        const scope = new LifecycleScope("test:wl-detail-on");
        scopes.push(scope);
        const hostAdapter = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc"));
        const controller = new NativeMagnetWorkspaceController({
            document, window, hostAdapter, route: "detail", settings, events, magnetService,
            clipboard: { copyText: vi.fn(async () => true) },
            ui: { jquery: $ },
            dialog,
            whatslink: { preview },
            openImageViewer,
            diagnostics: { recordError: vi.fn() },
            scope,
        });

        expect(controller.start()).toBe(true);
        const nativeBtns = [...document.querySelectorAll(".jhs-magnet-ws__native-pane .jhs-whatslink-btn")];
        expect(nativeBtns).toHaveLength(2);

        const magnetBtn = /** @type {HTMLButtonElement} */ (nativeBtns[0]);
        magnetBtn.click();
        await vi.waitFor(() => expect(openImageViewer).toHaveBeenCalledOnce());
        expect(preview).toHaveBeenCalledWith(validMagnet, expect.objectContaining({ signal: expect.any(AbortSignal) }));
        expect(openImageViewer).toHaveBeenCalledWith(
            ["https://img.example.com/1.jpg"],
            "Sample Preview",
            expect.objectContaining({ referrerPolicy: "no-referrer", trigger: magnetBtn }),
        );

        const ed2kBtn = /** @type {HTMLButtonElement} */ (nativeBtns[1]);
        ed2kBtn.click();
        await vi.waitFor(() => expect(preview).toHaveBeenCalledTimes(2));
        expect(preview).toHaveBeenLastCalledWith(validEd2k, expect.objectContaining({ signal: expect.any(AbortSignal) }));

        const aggTab = /** @type {HTMLButtonElement} */ (document.querySelector('[data-tab="aggregate"]'));
        aggTab.click();
        await vi.waitFor(() => expect(document.querySelectorAll(".jhs-magnet-ws__agg-pane .jhs-whatslink-btn")).toHaveLength(3));
    });

    it("hot-toggles buttons across both tabs without refetching sources and aborts active preview on disable", async () => {
        const { aggMagnet } = renderJavDbDetailDom();
        const settings = makeSettings({ enableWhatsLinkCheck: false });
        const events = makeEvents();
        const { magnetService, torrentAdapter } = makeMagnetService({
            settings,
            search: async (id) => (id === "u9a9" ? [{ title: "ABC-123 AGG", magnet: aggMagnet, size: "5.0 GB", seeders: 12 }] : []),
        });
        /** @type {AbortSignal | null} */
        let capturedSignal = null;
        const preview = vi.fn((_rawLink, opts) => {
            capturedSignal = opts?.signal ?? null;
            return new Promise(() => {});
        });
        const dialog = makeFakeDialog();
        const scope = new LifecycleScope("test:wl-detail-toggle");
        scopes.push(scope);
        const hostAdapter = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc"));
        const controller = new NativeMagnetWorkspaceController({
            document, window, hostAdapter, route: "detail", settings, events, magnetService,
            clipboard: { copyText: vi.fn(async () => true) },
            ui: { jquery: $ },
            dialog,
            whatslink: { preview },
            diagnostics: { recordError: vi.fn() },
            scope,
        });

        expect(controller.start()).toBe(true);
        const aggTab = /** @type {HTMLButtonElement} */ (document.querySelector('[data-tab="aggregate"]'));
        aggTab.click();
        await vi.waitFor(() => expect(torrentAdapter.search).toHaveBeenCalledOnce());
        await vi.waitFor(() => expect(document.querySelectorAll(".jhs-magnet-ws__agg-pane .magnet-result")).toHaveLength(4));
        expect(document.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);

        const searchCallsBeforeToggle = torrentAdapter.search.mock.calls.length;
        const nativeRowBefore = document.querySelector(".jhs-magnet-ws__native-pane .magnet-result");
        const aggRowBefore = document.querySelector(".jhs-magnet-ws__agg-pane .magnet-result");

        // false -> true
        await settings.set("enableWhatsLinkCheck", true);
        expect(document.querySelectorAll(".jhs-magnet-ws__native-pane .jhs-whatslink-btn")).toHaveLength(2);
        expect(document.querySelectorAll(".jhs-magnet-ws__agg-pane .jhs-whatslink-btn")).toHaveLength(3);
        expect(document.querySelector(".jhs-magnet-ws__native-pane .magnet-result")).toBe(nativeRowBefore);
        expect(document.querySelector(".jhs-magnet-ws__agg-pane .magnet-result")).toBe(aggRowBefore);
        expect(torrentAdapter.search).toHaveBeenCalledTimes(searchCallsBeforeToggle);

        // Start an in-flight preview request
        const btn = /** @type {HTMLButtonElement} */ (document.querySelector(".jhs-magnet-ws__agg-pane .jhs-whatslink-btn"));
        btn.click();
        await vi.waitFor(() => expect(preview).toHaveBeenCalledOnce());
        expect(capturedSignal?.aborted).toBe(false);
        expect(dialog.open).toHaveBeenCalledOnce();

        // true -> false aborts in-flight preview, closes loading dialog, and clears slots without refetch
        await settings.set("enableWhatsLinkCheck", false);
        expect(capturedSignal?.aborted).toBe(true);
        expect(dialog.close).toHaveBeenCalledOnce();
        expect(document.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);
        expect(torrentAdapter.search).toHaveBeenCalledTimes(searchCallsBeforeToggle);
    });

    it("registers WhatsLink styles via acquireWhatsLinkPreviewStyles, disposes cleanly, and allows re-entry without Duplicate style", async () => {
        vi.stubGlobal("$", $);
        renderJavDbDetailDom();
        const styles = makeStrictStyles();
        const settings = makeSettings({ enableWhatsLinkCheck: true });
        const { magnetService } = makeMagnetService({ settings });

        const buildRuntime = () => {
            const container = new DependencyContainer()
                .register(PORT.host, new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc")))
                .register(PORT.style, styles)
                .register(SERVICE.movie, { resolve: vi.fn() })
                .register(SERVICE.detailContent, { review: {}, related: {} })
                .register(SERVICE.keywordRules, { getReviewKeywords: vi.fn(async () => []) })
                .register(SERVICE.magnet, magnetService)
                .register(SERVICE.screenshot, {})
                .register(SERVICE.state, { getState: vi.fn(async () => null) })
                .register(SERVICE.events, makeEvents())
                .register(SERVICE.domUi, { jquery: $, confirm: vi.fn(), loading: vi.fn(), closePage: vi.fn(), enhanceSelect: vi.fn(), refreshSelect: vi.fn() })
                .register(SERVICE.settings, settings)
                .register(SERVICE.notifications, { error: vi.fn(), info: vi.fn(), ok: vi.fn() })
                .register(SERVICE.storage, { getLocal: vi.fn(), setLocal: vi.fn() })
                .register(SERVICE.clipboard, { copyText: vi.fn(async () => true) })
                .register(SERVICE.dialog, makeFakeDialog())
                .register(SERVICE.subtitle, { search: vi.fn(async () => []), download: vi.fn() })
                .register(SERVICE.clog, { log: vi.fn(), warn: vi.fn(), error: vi.fn() })
                .register(SERVICE.whatslink, { preview: vi.fn() });
            const runtime = new FeatureRuntime({
                container,
                commands: new CommandRegistry(),
                diagnostics: { recordError: vi.fn(), setFeature: vi.fn(), setContribution: vi.fn(), recordStartup: vi.fn(), updateScope: vi.fn() },
                site: "javdb",
                route: "detail",
            });
            runtime.register(detailManifest);
            return runtime;
        };

        expect(detailManifest.requires).toContain(SERVICE.whatslink);
        expect(detailManifest.optionalRequires).not.toContain(SERVICE.whatslink);

        const rt1 = buildRuntime();
        const act1 = await rt1.activate("detail");
        expect(styles.registered.has(WHATSLINK_PREVIEW_STYLE_ID)).toBe(true);
        expect(styles.register.mock.calls.filter(([id]) => id === WHATSLINK_PREVIEW_STYLE_ID)).toHaveLength(1);

        // Concurrent co-holder on the same document must not throw Duplicate style or re-register
        const releaseCoHolder = acquireWhatsLinkPreviewStyles(styles, document);
        expect(styles.register.mock.calls.filter(([id]) => id === WHATSLINK_PREVIEW_STYLE_ID)).toHaveLength(1);

        // First dispose keeps style alive while second holder is active
        act1.dispose();
        expect(styles.registered.has(WHATSLINK_PREVIEW_STYLE_ID)).toBe(true);

        // Second release unregisters style cleanly
        releaseCoHolder();
        expect(styles.registered.has(WHATSLINK_PREVIEW_STYLE_ID)).toBe(false);

        // Full re-entry of detail feature succeeds with zero Duplicate style and cleans up on dispose
        const rt2 = buildRuntime();
        const act2 = await rt2.activate("detail");
        expect(styles.registered.has(WHATSLINK_PREVIEW_STYLE_ID)).toBe(true);
        act2.dispose();
        expect(styles.registered.has(WHATSLINK_PREVIEW_STYLE_ID)).toBe(false);
    });

    it("treats .jhs-whatslink-btn mutations as JHS-only in DetailWorkspaceController.isJhsOnlyMutation", () => {
        renderJavDbDetailDom();
        const scope = new LifecycleScope("test:wl-mutation");
        scopes.push(scope);
        const hostAdapter = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc"));
        const workspace = new DetailWorkspaceController({
            hostAdapter,
            scope,
            styles: { register: vi.fn(() => () => {}) },
            eventBus: makeEvents(),
            ui: { jquery: $, enhanceSelect: vi.fn(), refreshSelect: vi.fn(), openImageViewer: vi.fn() },
        });

        const rowButtons = /** @type {HTMLElement} */ (document.querySelector("#row-magnet .buttons"));
        const btn = document.createElement("button");
        btn.className = "jhs-btn jhs-btn--ghost jhs-btn--sm jhs-whatslink-btn";
        btn.textContent = "验车";
        const span = document.createElement("span");
        btn.append(span);

        expect(workspace.isJhsOnlyMutation(/** @type {any} */ ({
            target: rowButtons,
            addedNodes: [btn],
            removedNodes: [],
        }))).toBe(true);

        expect(workspace.isJhsOnlyMutation(/** @type {any} */ ({
            target: rowButtons,
            addedNodes: [],
            removedNodes: [btn],
        }))).toBe(true);

        expect(workspace.isJhsOnlyMutation(/** @type {any} */ ({
            target: btn,
            addedNodes: [span],
            removedNodes: [],
        }))).toBe(true);

        const hostNode = document.createElement("div");
        expect(workspace.isJhsOnlyMutation(/** @type {any} */ ({
            target: rowButtons,
            addedNodes: [hostNode],
            removedNodes: [],
        }))).toBe(false);
    });

    it("redacts sensitive magnet/ed2k/filename details when dialog.open or openImageViewer throws Error or string", async () => {
        const unhandled = /** @type {unknown[]} */ ([]);
        const onUnhandled = (/** @type {unknown} */ reason) => unhandled.push(reason);
        process.on("unhandledRejection", onUnhandled);
        try {
            renderJavDbDetailDom();
            const secretUrl = "magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&dn=SECRET&tr=http://secret.tracker.local/announce&passkey=123";
            const secretFilename = "SECRET_VIDEO.mp4";
            const settings = makeSettings({ enableWhatsLinkCheck: true });
            const { magnetService } = makeMagnetService({ settings });
            const diagnostics = new DiagnosticsService();
            const notifications = { error: vi.fn(), info: vi.fn(), ok: vi.fn() };
            const dialogErrors = [
                Object.assign(new Error(`dialog failed for ${secretUrl}`), { name: "DialogOpenError" }),
                `raw throw ${secretUrl}`,
            ];
            let dialogIdx = 0;
            const dialog = {
                open: vi.fn(() => {
                    if (dialogIdx < dialogErrors.length) throw dialogErrors[dialogIdx++];
                    return 99;
                }),
                close: vi.fn(),
            };
            const viewerErrors = [
                new TypeError(`viewer crashed on ${secretFilename}`),
                `viewer string error ${secretFilename}`,
            ];
            let viewerIdx = 0;
            const openImageViewer = vi.fn(async () => {
                if (viewerIdx < viewerErrors.length) throw viewerErrors[viewerIdx++];
            });
            const preview = vi.fn(async () => ({
                result: {
                    status: "screenshots",
                    indexed: true,
                    protocol: "magnet",
                    cacheKey: "btih:aaaa",
                    shortHash: "aaaaaaaa",
                    type: "VIDEO",
                    fileType: "video",
                    fileTypeLabel: "视频",
                    name: "Safe Title",
                    size: 1024,
                    count: 1,
                    screenshots: [{ url: "https://img.example.com/1.jpg", time: 1 }],
                },
            }));
            const scope = new LifecycleScope("test:wl-redaction");
            scopes.push(scope);
            const hostAdapter = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc"));
            const controller = new NativeMagnetWorkspaceController({
                document, window, hostAdapter, route: "detail", settings, events: makeEvents(), magnetService,
                clipboard: { copyText: vi.fn(async () => true) },
                ui: { jquery: $ },
                dialog,
                whatslink: { preview },
                openImageViewer,
                notifications,
                diagnostics,
                scope,
            });
            expect(controller.start()).toBe(true);
            const btn = /** @type {HTMLButtonElement} */ (document.querySelector(".jhs-magnet-ws__native-pane .jhs-whatslink-btn"));
            for (let i = 1; i <= 4; i++) {
                btn.click();
                await vi.waitFor(() => expect(diagnostics.exportSnapshot().errors).toHaveLength(i));
            }
            await new Promise((resolve) => setTimeout(resolve, 20));

            const errors = diagnostics.exportSnapshot().errors;
            const serialized = JSON.stringify(errors);
            expect(serialized).not.toContain("magnet:");
            expect(serialized).not.toContain("SECRET");
            expect(serialized).not.toContain("secret.tracker.local");
            expect(serialized).not.toContain("passkey=123");
            expect(serialized).not.toContain(secretFilename);
            expect(errors.map((e) => ({ source: e.source, code: e.code }))).toEqual([
                { source: "detail-whatslink-entry", code: "DialogOpenError" },
                { source: "detail-whatslink-entry", code: "OPEN_FAILED" },
                { source: "detail-whatslink-entry", code: "TypeError" },
                { source: "detail-whatslink-entry", code: "OPEN_FAILED" },
            ]);
            expect(notifications.error).toHaveBeenCalledTimes(4);
            expect(notifications.error).toHaveBeenCalledWith("验车预览打开失败，请重试");
            expect(unhandled).toHaveLength(0);
        } finally {
            process.off("unhandledRejection", onUnhandled);
        }
    });

    it("handles multi-key settings.changed (name: null, names: [magnetSortMode, enableWhatsLinkCheck]) in place", async () => {
        const { aggMagnet } = renderJavDbDetailDom();
        const target = new EventTarget();
        /** @type {Record<string, any>} */
        let current = {
            enableMagnetsFilter: "no",
            magnetDisplayMode: "native-replace",
            nativeMagnetDefaultTab: "native",
            magnetSortMode: "quality",
            enable123Offline: true,
            enable115Offline: false,
            enableWhatsLinkCheck: true,
        };
        const settings = {
            snapshot: () => ({ ...current }),
            addEventListener: target.addEventListener.bind(target),
            removeEventListener: target.removeEventListener.bind(target),
        };
        const { magnetService, torrentAdapter } = makeMagnetService({
            settings,
            search: async (id) => (id === "u9a9" ? [{ title: "ABC-123 AGG", magnet: aggMagnet, size: "5.0 GB", seeders: 12 }] : []),
        });
        /** @type {AbortSignal | null} */
        let capturedSignal = null;
        const preview = vi.fn((_rawLink, opts) => {
            capturedSignal = opts?.signal ?? null;
            return new Promise(() => {});
        });
        const dialog = makeFakeDialog();
        const scope = new LifecycleScope("test:wl-multikey");
        scopes.push(scope);
        const hostAdapter = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc"));
        const controller = new NativeMagnetWorkspaceController({
            document, window, hostAdapter, route: "detail", settings, events: makeEvents(), magnetService,
            clipboard: { copyText: vi.fn(async () => true) },
            ui: { jquery: $ },
            dialog,
            whatslink: { preview },
            diagnostics: { recordError: vi.fn() },
            scope,
        });
        expect(controller.start()).toBe(true);
        const aggTab = /** @type {HTMLButtonElement} */ (document.querySelector('[data-tab="aggregate"]'));
        aggTab.click();
        await vi.waitFor(() => expect(torrentAdapter.search).toHaveBeenCalledOnce());
        await vi.waitFor(() => expect(document.querySelectorAll(".jhs-magnet-ws__agg-pane .jhs-whatslink-btn")).toHaveLength(3));

        const activeBtn = /** @type {HTMLButtonElement} */ (document.querySelector(".jhs-magnet-ws__agg-pane .jhs-whatslink-btn"));
        activeBtn.click();
        await vi.waitFor(() => expect(preview).toHaveBeenCalledOnce());
        expect(capturedSignal?.aborted).toBe(false);

        current = { ...current, magnetSortMode: "size-desc", enableWhatsLinkCheck: false };
        target.dispatchEvent(new CustomEvent("settings.changed", {
            detail: { name: null, names: ["magnetSortMode", "enableWhatsLinkCheck"] },
        }));

        expect(capturedSignal?.aborted).toBe(true);
        expect(dialog.close).toHaveBeenCalledOnce();
        expect(document.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);
        expect(document.querySelector('button[data-sort-group="size"]')?.getAttribute("aria-pressed")).toBe("true");
        expect(torrentAdapter.search).toHaveBeenCalledOnce();
    });
});
