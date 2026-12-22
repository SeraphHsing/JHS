// @vitest-environment jsdom
import jquery from "jquery";
import { describe, expect, it, vi } from "vitest";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { initializeTooltips } from "../src/core/tooltip-controller.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { normalize115SearchResults } from "../src/integrations/one115/manifest.js";
import { OneOneFiveMatchController } from "../src/features/external-bridge/one-one-five-match-controller.js";
import { OneOneFiveMatchService } from "../src/services/one-one-five-match-service.js";
import oneOneFiveFeature from "../src/features/external-bridge/one-one-five-manifest.js";
import { PORT, SERVICE } from "../src/contracts/tokens.js";
import { ONE115_CHOOSER_STYLES, create115Chooser, create115SingleRenameView } from "../src/ui/detail/one115-chooser.js";
import { create115RenamePreview } from "../src/ui/detail/one115-rename-preview.js";
import { format115Size, matches115FileName, normalize115Keyword, preview115Rename } from "../src/features/external-bridge/one-one-five-utils.js";

const mixedMatches = normalize115SearchResults(JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/integrations/one115/mixed-matches.json"), "utf8")));

function createController({ enabled = false, route = "detail", carNum = "ABC-123", playerMode = "official", mobileMode = "auto", searchFiles = vi.fn(async () => []), translation = null, scrape = null } = {}) {
    if (!window.IntersectionObserver) {
        window.IntersectionObserver = class {
            constructor(callback) { this.callback = callback; }
            observe() {}
            unobserve() {}
            disconnect() {}
        };
    }
    const settings = new EventTarget();
    let value = enabled;
    let currentPlayerMode = playerMode;
    let currentMobileMode = mobileMode;
    settings.snapshot = () => ({
        enable115Match: value,
        oneOneFiveConcurrency: 4,
        oneOneFiveCacheMinutes: 60,
        oneOneFivePlayerMode: currentPlayerMode,
        mobileMode: currentMobileMode,
    });
    settings.setEnabled = (next) => {
        value = next;
        settings.dispatchEvent(new CustomEvent("settings.changed", { detail: { names: ["enable115Match"] } }));
    };
    settings.setPlayerMode = (next) => {
        currentPlayerMode = next;
        settings.dispatchEvent(new CustomEvent("settings.changed", { detail: { names: ["oneOneFivePlayerMode"] } }));
    };
    const eventListeners = new Map();
    const events = {
        on: (name, listener) => {
            const listeners = eventListeners.get(name) ?? new Set();
            listeners.add(listener);
            eventListeners.set(name, listeners);
            return () => listeners.delete(listener);
        },
        emit: (name, payload) => eventListeners.get(name)?.forEach((listener) => listener(payload)),
    };
    const summary = document.createElement("section");
    document.body.replaceChildren(summary);
    const root = document.createElement("div");
    root.className = "movie-list";
    document.body.append(root);
    const host = {
        readMovieRef: () => ({ carNum, url: location.href }),
        locateDetailSlots: () => ({ summary }),
        locateListRoot: () => root,
    };
    const scope = new LifecycleScope("test-one-one-five");
    let layerSeq = 100;
    const activeLayers = new Map();
    const dialog = {
        open: vi.fn((opts) => {
            const id = ++layerSeq;
            const layer = document.createElement("div");
            layer.id = `layui-layer${id}`;
            layer.className = "layui-layer";
            const title = document.createElement("div");
            title.className = "layui-layer-title";
            title.textContent = opts.title || "";
            const content = document.createElement("div");
            content.className = "layui-layer-content";
            if (typeof opts.content === "string") content.innerHTML = opts.content;
            else if (opts.content?.[0]) {
                opts.content[0].style.display = "";
                content.append(opts.content[0]);
            }
            layer.append(title, content);
            document.body.append(layer);
            activeLayers.set(id, { layer, opts });
            opts.success?.(jquery(layer), id);
            return id;
        }),
        close: vi.fn((id) => {
            const entry = activeLayers.get(id);
            if (!entry) return;
            activeLayers.delete(id);
            entry.layer.remove();
            entry.opts.end?.();
        }),
        confirm: vi.fn((_message, _options, accept) => { queueMicrotask(() => accept(20)); return 20; }),
    };
    const ui = { jquery, getResponsiveArea: area => area };
    const notifications = { error: vi.fn(), info: vi.fn(), ok: vi.fn(), debug: vi.fn() };
    const clipboard = { writeRaw: vi.fn(async () => true), copyText: vi.fn(async () => true) };
    const openSubtitle = vi.fn(async () => {});
    const offline = {
        searchFiles,
        getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
        getPlayUrl: (_provider, match, mode = "official") => mode === "115master"
            ? `https://115.com/web/lixian/master/video/?pick_code=${match.videoId || match.fileId}`
            : `https://115vod.com/?pickcode=${match.videoId || match.fileId}&share_id=0`,
        getFolderUrl: (_provider, folderId) => `https://115.com/?cid=${folderId}&offset=0&mode=wangpan`,
        getDirectUrl: vi.fn(async () => "https://cdn.115.com/stream.mp4"),
        getIntegrationHomeUrl: () => "https://115.com/",
        listDirectory: vi.fn(async (_provider, folderId) => ({ items: [], hasMore: false, path: `/媒体库/${folderId}` })),
        renameFile: vi.fn(async () => ({ success: true })),
        deleteFiles: vi.fn(async () => ({ success: true, deleted: 1, batches: 1 })),
    };
    const controller = new OneOneFiveMatchController({
        document, window, route, host, offline, settings, events, dialog, ui, notifications, clipboard, openSubtitle, translation, scrape, scope,
        diagnostics: { recordError: vi.fn() },
    });
    return { controller, scope, settings, events, root, summary, host, offline, dialog, ui, notifications, clipboard, openSubtitle, activeLayers };
}

describe("115 domain", () => {
    it("applies list concurrency and cache settings to newly added visible cards", async () => {
        const releases = [];
        const searchFiles = vi.fn(() => new Promise(resolve => releases.push(() => resolve([]))));
        const { controller, scope, settings, root, events } = createController({ route: "list", searchFiles });
        settings.snapshot = () => ({ enable115Match: true, oneOneFiveConcurrency: 2, oneOneFiveCacheMinutes: 7 });
        try {
            controller.start();
            await vi.waitFor(() => expect(controller.observer).not.toBeNull());
            root.innerHTML = [101, 102, 103].map(code =>
                '<div class="item"><div class="video-title"><strong>ABC-' + code + '</strong></div></div>').join("");
            const items = [...root.children];
            events.emit("list-items-added", { items });
            expect(items.every(item => item.dataset.jhs115Observed === "true")).toBe(true);
            controller.observer.callback(items.map(target => ({ target, isIntersecting: true })));
            await vi.waitFor(() => expect(searchFiles).toHaveBeenCalledTimes(2));
            expect(searchFiles).toHaveBeenNthCalledWith(1, "one115", "ABC-101", expect.objectContaining({ ttlMs: 420000 }));
            for (const release of releases.splice(0)) release();
            await vi.waitFor(() => expect(searchFiles).toHaveBeenCalledTimes(3));
            for (const release of releases.splice(0)) release();
            await vi.waitFor(() => expect(root.querySelectorAll('.item[data-jhs115-state="matched"]')).toHaveLength(3));
            expect(root.querySelectorAll(".jhs-card-match-slot")).toHaveLength(3);
            expect(root.querySelectorAll(".jhs-card-match-slot .jhs-115-badge")).toHaveLength(0);
        } finally { scope.dispose(); }
    });

    it("restores focus after continuation without stealing focus moved during the request", async () => {
        const h = createController(), matching = new LifecycleScope("matching");
        h.controller.lifecycleScope = matching;
        const first = { name: "ABC-123.mp4", fileId: "one", accountId: "1" };
        let resolve;
        h.controller.match = { matchMovie: vi.fn().mockResolvedValueOnce({ matches: [first], complete: false, continuation: { offset: 1000 } }).mockImplementation(() => new Promise(done => { resolve = done; })) };
        await h.controller.mountDetailMatching(matching);
        const more = [...h.summary.querySelectorAll("button")].find(button => button.textContent.includes("继续加载"));
        more.focus();
        const loading = h.controller.mountDetailMatching(matching, { offset: 1000 });
        resolve({ matches: [first], complete: true, continuation: null });
        await loading;
        expect(document.activeElement.textContent).toBe("播放");
        const next = h.controller.mountDetailMatching(matching, { offset: 1000 });
        const elsewhere = document.createElement("button");
        document.body.append(elsewhere); elsewhere.focus();
        resolve({ matches: [first], complete: true, continuation: null });
        await next;
        expect(document.activeElement).toBe(elsewhere);
        matching.dispose(); h.scope.dispose();
    });
    it("normalizes FC2 keywords and sizes", () => {
        expect(normalize115Keyword("FC2-123456")).toBe("123456");
        expect(normalize115Keyword("FC2-PPV-123456")).toBe("123456");
        expect(normalize115Keyword("fc2ppv123456")).toBe("123456");
        expect(format115Size(1024 ** 3)).toBe("1.00 GB");
    });

    it("preserves rename suffixes", () => {
        expect(preview115Rename("old-4K-U.mkv", "abc-1")).toBe("ABC-1-4K-U.mkv");
    });

    it.each([false, "false", "no", 0, "0", null, "invalid"])("disabled 115 value %j owns no matching requests", async value => {
        const { controller, scope, settings, summary } = createController({ enabled: value });
        settings.snapshot = () => ({ enable115Match: value });
        controller.start();
        await vi.waitFor(() => expect(controller.lifecycleScope).toBeNull());
        expect(controller.getRuntimeService("offline").searchFiles).not.toHaveBeenCalled();
        expect(summary.querySelector(".jhs-115-match")).toBeNull();
        scope.dispose();
    });

    it("cancels late detail results on OFF and starts one fresh request on ON", async () => {
        const requests = [];
        const searchFiles = vi.fn((_provider, _keyword, { scope: requestScope }) => new Promise((resolve) => requests.push({ requestScope, resolve })));
        const { controller, scope, settings, summary } = createController({ searchFiles });
        controller.start();
        await vi.waitFor(() => expect(controller.lifecycleScope).toBeNull());
        settings.setEnabled(true);
        await vi.waitFor(() => expect(requests).toHaveLength(1));
        settings.setEnabled(false);
        expect(requests[0].requestScope.signal.aborted).toBe(true);
        requests[0].resolve([{ name: "ABC-123.mp4", fileId: "1" }]);
        await Promise.resolve();
        expect(summary.querySelector(".jhs-115-match")).toBeNull();
        settings.setEnabled(true);
        await vi.waitFor(() => expect(requests).toHaveLength(2));
        requests[1].resolve([]);
        await vi.waitFor(() => expect(summary.querySelector(".jhs-115-match")?.textContent).toBe("115 匹配：未匹配 重试"));
        scope.dispose();
    });

    it("renders multi-match chooser filenames inertly and opens UI-03 chooser on click", async () => {
        const searchFiles = vi.fn(async () => [{ name: "ABC-123 <img src=x onerror=alert(1)>.mp4", fileId: "1" }, { name: "ABC-123-CD2.mp4", fileId: "2" }]);
        const { controller, scope, settings, root, dialog } = createController({ route: "list", enabled: true, searchFiles });
        const item = document.createElement("div");
        item.className = "item";
        item.innerHTML = '<div class="video-title"><strong>ABC-123</strong></div>';
        root.append(item);
        controller.start();
        await vi.waitFor(() => expect(controller.observer).not.toBeNull());
        const observer = controller.observer;
        observer.callback([{ target: item, isIntersecting: true }]);
        await new Promise((resolve) => setTimeout(resolve, 70));
        await vi.waitFor(() => expect(item.querySelector(".jhs-card-match-slot .jhs-115-badge")).not.toBeNull());
        expect(item.querySelector(".jhs-card-match-slot .jhs-115-badge__label").textContent).toBe("115 ×2");
        item.querySelector(".jhs-card-match-slot .jhs-115-badge").click();
        expect(dialog.open).toHaveBeenCalledOnce();
        const chooser = document.querySelector(".jhs-115-chooser");
        expect(chooser).not.toBeNull();
        expect(chooser.querySelectorAll("img")).toHaveLength(0);
        expect([...chooser.querySelectorAll(".jhs-115-match-filename")].map(n => n.textContent)).toContain("ABC-123 <img src=x onerror=alert(1)>.mp4");
        settings.setEnabled(false);
        expect(root.querySelectorAll(".jhs-card-match-slot")).toHaveLength(0);
        scope.dispose();
    });
});

describe("115 complete movie identity matching", () => {
    it.each(["START-657.mp4", "start_657.mkv", "START657.mp4", "ＳＴＡＲＴ－６５７.mp4", "标题 START 657-C.mp4", "START-657-4K-H265.mp4", "START-657-CD1.mp4", "START-657-CD12.mp4", "START-657 普通标题.mp4", "4k688.com@START-657.mp4", "4k2.me_START-657.mp4", "www.4k.cc-START-657.mp4", "第一會所新片@SIS001@START-657.mp4", "0628start657FHD.mp4", "START657c.mp4"])("accepts equivalent complete filenames: %s", name => {
        expect(matches115FileName(name, "START-657")).toBe(true);
    });
    it.each(["START-651.mp4", "START-6570.mp4", "START-0657.mp4", "XSTART-657.mp4", "START-657X.mp4", "START-657C4.mp4", "12345START657.mp4", "START-657_START-651.mp4", "START-657 ABC123.mp4", "ABC-123@START-657.mp4", "ABC123@START-657.mp4", "unknown.mp4", "657.mp4", ""])("rejects unrelated or conflicting filenames: %s", name => {
        expect(matches115FileName(name, "START-657")).toBe(false);
    });
    it.each(["FC2-1234567.mp4", "FC2-PPV-1234567.mp4", "fc2ppv1234567.mp4", "FC2_PPV_1234567-CD1.mp4", "1234567.mp4", "1234567-C.mp4"])("accepts FC2 aliases and standalone numbers: %s", name => {
        for (const target of ["FC2-1234567", "FC2-PPV-1234567"]) expect(matches115FileName(name, target)).toBe(true);
    });
    it.each(["12345670.mp4", "91234567.mp4", "ABC-1234567.mp4", "ABC1234567.mp4", "010123-1234567.mp4", "FC2-1234568.mp4", "FC2-1234567_FC2-7654321.mp4", "1234567_7654321.mp4"])("rejects ambiguous FC2 numeric evidence: %s", name => {
        expect(matches115FileName(name, "FC2-1234567")).toBe(false);
    });
    it.each([null, undefined, "", "START", "FC2", "FC2-PPV", "unknown", "ABC.*123"])("rejects incomplete target %s", target => {
        expect(matches115FileName("START-657.mp4", target)).toBe(false);
    });
    it("handles invalid names and preserves complex numeric identities", () => {
        expect(matches115FileName(null, "START-657")).toBe(false);
        expect(matches115FileName("010123_001.mp4", "010123-001")).toBe(true);
        expect(matches115FileName("1PONDO-010123_001.mp4", "1PONDO-010123-001")).toBe(true);
        expect(matches115FileName("T28-123.mp4", "T28-123")).toBe(true);
        expect(matches115FileName("T28-123_T28-124.mp4", "T28-123")).toBe(false);
    });
    it.each(["detail", "list"])("only exposes filtered candidates on %s", async route => {
        const searchFiles = vi.fn(async () => mixedMatches);
        const { controller, scope, root, summary, dialog, offline } = createController({ route, enabled: true, carNum: "START-657", searchFiles });
        const item = document.createElement("div");
        item.className = "item";
        item.innerHTML = '<div class="video-title"><strong>START-657</strong></div>';
        root.append(item);
        try {
            controller.start();
            if (route === "list") {
                await vi.waitFor(() => expect(controller.observer).not.toBeNull());
                await controller.matchCard(item, controller.lifecycleScope);
                const badge = item.querySelector(".jhs-card-match-slot .jhs-115-badge");
                expect(badge.querySelector(".jhs-115-badge__label").textContent).toBe("115 ×2");
                expect(badge.querySelector(".jhs-115-badge__tag").textContent).toBe("C");
                expect(badge.querySelector(".jhs-115-badge__sub").textContent).toBe("字幕");
                badge.click();
                await vi.waitFor(() => expect(document.querySelectorAll(".jhs-115-chooser__row")).toHaveLength(2));
                expect([...document.querySelectorAll(".jhs-115-chooser__row .jhs-115-match-filename")].map(el => el.textContent)).toEqual(["start_657-C.mp4", "START657-CD2.mkv"]);
                expect(document.querySelector(".jhs-115-chooser").textContent).not.toContain("START-651");
            } else {
                await vi.waitFor(() => expect(summary.querySelector(".jhs-115-detail-bar")).not.toBeNull());
                expect(summary.querySelector(".jhs-115-detail-badge").textContent).toBe("115 ×2");
                expect(summary.querySelector(".jhs-115-manage-all").textContent).toBe("管理全部 (2)");
                expect(summary.innerHTML).not.toContain("wrong-");
                summary.querySelector(".jhs-115-manage-all").click();
                await vi.waitFor(() => expect(document.querySelectorAll(".jhs-115-chooser__row")).toHaveLength(2));
                expect([...document.querySelectorAll(".jhs-115-chooser__row .jhs-115-match-filename")].map(el => el.textContent)).toEqual(["start_657-C.mp4", "START657-CD2.mkv"]);
                expect(document.querySelector(".jhs-115-chooser__row .jhs-115-chooser__folder").tagName).toBe("BUTTON");
            }
            expect(searchFiles).toHaveBeenCalledWith("one115", "START-657", expect.any(Object));
            expect(mixedMatches).toHaveLength(8);
        } finally { scope.dispose(); }
    });
    it("opens the list match panel for one non-playable file", async () => {
        const match = { ...mixedMatches.find(file => file.fileId === "correct-c"), name: "START-657.nfo" };
        const { controller, scope, root, dialog, offline } = createController({ route: "list", enabled: true, carNum: "START-657", searchFiles: async () => [match] });
        root.innerHTML = '<div class="item"><div class="video-title"><strong>START-657</strong></div></div>';
        offline.getPlayUrl = () => null;
        try {
            controller.start();
            await vi.waitFor(() => expect(controller.observer).not.toBeNull());
            await controller.matchCard(root.firstElementChild, controller.lifecycleScope);
            root.querySelector(".jhs-card-match-slot .jhs-115-badge").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());
            expect(document.querySelector(".jhs-115-chooser .jhs-115-match-filename").textContent).toBe("START-657.nfo");
        } finally { scope.dispose(); }
    });

    it("serializes rename for the same file and updates non-playable text", async () => {
        const { controller, scope, offline, dialog } = createController();
        const match = { name: "start_657.nfo", fileId: "metadata", accountId: "1", size: 0 };
        const first = controller.createRenameButton(match, "START-657", scope);
        const second = controller.createRenameButton({ ...match }, "START-657", scope);
        const row = document.createElement("div");
        row.dataset.jhs115FileId = match.fileId;
        row.innerHTML = '<span class="jhs-115-match-filename">start_657.nfo</span>';
        row.append(first, second); document.body.append(row);
        let finish;
        offline.renameFile.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
        try {
            first.click(); second.click();
            expect(dialog.confirm).toHaveBeenCalledOnce();
            await vi.waitFor(() => expect(offline.renameFile).toHaveBeenCalledOnce());
            expect(first.getAttribute("aria-busy")).toBe("true");
            finish();
            await vi.waitFor(() => expect(row.querySelector("span").textContent).toBe("START-657.nfo（0 B） · 不可播放"));
            expect(first.disabled).toBe(false);
        } finally { scope.dispose(); }
    });

    it.each(["AUTH_REQUIRED", "LOGIN_REQUIRED"])("stops a single batch rename at %s", async code => {
        const { controller, scope, offline, dialog, summary } = createController({ enabled: true });
        const trigger = document.createElement("button");
        summary.append(trigger);
        const matches = ["first", "second"].map((fileId, i) => ({ fileId, accountId: "1", name: `start_657-${i + 1}.mp4`, size: 0 }));
        offline.renameFile.mockRejectedValueOnce(Object.assign(new Error("expired"), { code }));
        try {
            controller.start();
            controller.openRenamePreview(matches, "START-657", trigger, controller.lifecycleScope);
            controller.openRenamePreview(matches, "START-657", trigger, controller.lifecycleScope);
            expect(dialog.open).toHaveBeenCalledOnce();
            const root = document.querySelector(".jhs-115-rename-preview");
            const submit = [...root.querySelectorAll("button")].find(button => button.textContent === "确认重命名所选文件");
            expect(submit.disabled).toBe(false);
            submit.click(); submit.click();
            await vi.waitFor(() => expect(root.textContent).toContain("成功 0 · 失败 1 · 未开始 1"));
            expect(offline.renameFile).toHaveBeenCalledTimes(1);
            expect(root.textContent).toContain("登录失效，请登录 115");
        } finally { scope.dispose(); }
    });

    it.each(["detail", "list"])("keeps list unmatched slot cleanly blank and detail retry on %s after excluding every candidate", async route => {
        const searchFiles = vi.fn(async () => mixedMatches.slice(0, 5));
        const { controller, scope, summary, root } = createController({ route, enabled: true, carNum: "START-657", searchFiles });
        const item = document.createElement("div");
        item.innerHTML = '<div class="video-title"><strong>START-657</strong></div>';
        root.append(item);
        try {
            controller.start();
            if (route === "list") {
                await vi.waitFor(() => expect(controller.observer).not.toBeNull());
                await controller.matchCard(item, controller.lifecycleScope);
                expect(item.querySelector(".jhs-card-match-slot")).not.toBeNull();
                expect(item.querySelector(".jhs-card-match-slot .jhs-115-badge")).toBeNull();
                expect(item.getAttribute("data-jhs115-state")).toBe("matched");
            } else {
                await vi.waitFor(() => expect(summary.textContent).toContain("未匹配 重试"));
                expect(summary.querySelector("button")).not.toBeNull();
                expect(summary.querySelectorAll("a,.jhs-115-rename")).toHaveLength(0);
            }
        } finally { scope.dispose(); }
    });
});

it("focuses the replacement card badge when disabling the focused retry blurs it", async () => {
    const { controller, scope, root } = createController({ route: "list", enabled: true, searchFiles: vi.fn(async () => [{ name: "ABC-123.mp4", fileId: "f1", videoId: "pc1" }]) });
    controller.start();
    await vi.waitFor(() => expect(controller.lifecycleScope).not.toBeNull());
    root.innerHTML = '<div class="item"><div class="jhs-card-match-slot"><button class="jhs-115-badge" data-jhs-115-slot-item="true">失败·重试</button></div><div class="video-title"><strong>ABC-123</strong></div></div>';
    const item = root.firstElementChild, trigger = item.querySelector("button"), setAttribute = trigger.setAttribute.bind(trigger);
    trigger.setAttribute = (name, value) => {
        setAttribute(name, value);
        if (name === "disabled") trigger.blur();
    };
    trigger.focus();
    await controller.matchCard(item, controller.lifecycleScope, true, null, trigger);
    expect(trigger.isConnected).toBe(false);
    expect(document.activeElement).toBe(item.querySelector(".jhs-card-match-slot .jhs-115-badge"));
    expect(document.activeElement.textContent).toBe("115");
    scope.dispose();
});

it("unlocks a single rename if opening its confirmation throws", async () => {
    const { controller, scope, summary, offline, dialog, notifications } = createController();
    const trigger = document.createElement("button"), match = { fileId: "1", name: "old.mp4" };
    summary.append(trigger);
    dialog.confirm.mockImplementationOnce(() => { throw new Error("layer unavailable"); });
    controller.renameWithPreview(trigger, match, "ABC-123", scope);
    expect(trigger.disabled).toBe(false);
    expect(notifications.error).toHaveBeenCalledWith("无法打开重命名确认，请重试");
    controller.renameWithPreview(trigger, match, "ABC-123", scope);
    await vi.waitFor(() => expect(offline.renameFile).toHaveBeenCalledOnce());
    expect(trigger.disabled).toBe(false);
    scope.dispose();
});

describe("115 Q20 A detail bar, 3 play modes, and UI-03 chooser", () => {
    it("supports split play modes, desktop PotPlayer clipboard launch with fallback toast, and mobile downgrade", async () => {
        const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
        const searchFiles = vi.fn(async () => [{ name: "ABC-123.mp4", fileId: "f1", videoId: "pc1", folderId: "10", accountId: "1", size: 2 * 1024 ** 3 }]);
        const h = createController({ enabled: true, route: "detail", carNum: "ABC-123", playerMode: "potplayer", mobileMode: "off", searchFiles });
        const toastBtnSpy = [];
        h.notifications.error.mockImplementation(() => {
            const toastElement = document.createElement("div");
            toastElement.innerHTML = '<span class="jhs-toast__content"><span class="jhs-toast__message"></span></span>';
            document.body.append(toastElement);
            const handle = { toastElement, closeShow: () => toastElement.remove() };
            toastBtnSpy.push(handle);
            return handle;
        });

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.summary.querySelector(".jhs-115-detail-play")).not.toBeNull());
            expect(h.summary.querySelector(".jhs-115-detail-badge").textContent).toBe("115");

            // Desktop PotPlayer: writes clipboard and clicks potplayer:///clipboard
            const anchors = [];
            const origClick = HTMLAnchorElement.prototype.click;
            HTMLAnchorElement.prototype.click = function () { anchors.push(this.getAttribute("href")); };
            try {
                h.summary.querySelector(".jhs-115-detail-play").click();
                await vi.waitFor(() => expect(h.clipboard.writeRaw).toHaveBeenCalledOnce());
            } finally {
                HTMLAnchorElement.prototype.click = origClick;
            }
            expect(anchors).toEqual(["potplayer:///clipboard"]);

            // PotPlayer failure (directUrl or clipboard=false): error toast provides 1-click official fallback
            h.offline.getDirectUrl.mockRejectedValueOnce(new Error("downurl failed"));
            h.summary.querySelector(".jhs-115-detail-play").click();
            await vi.waitFor(() => expect(toastBtnSpy).toHaveLength(1));
            const fallbackBtn = [...toastBtnSpy[0].toastElement.querySelectorAll("button")].find(b => b.textContent.includes("改用 115 官方网页播放"));
            expect(fallbackBtn).toBeDefined();
            fallbackBtn.click();
            expect(openSpy).toHaveBeenCalledWith("https://115vod.com/?pickcode=pc1&share_id=0", "_blank", "noopener,noreferrer");

            h.clipboard.writeRaw.mockResolvedValueOnce(false);
            h.summary.querySelector(".jhs-115-detail-play").click();
            await vi.waitFor(() => expect(toastBtnSpy).toHaveLength(2));
            expect(toastBtnSpy[1].toastElement.querySelector("button")?.textContent).toContain("改用 115 官方网页播放");

            // Split dropdown switches to 115master temporarily and marks default
            const caret = h.summary.querySelector(".jhs-115-split-caret");
            caret.click();
            const items = [...document.querySelectorAll('.jhs-owned-popover [role="menuitem"]')];
            expect(items).toHaveLength(3);
            expect(items.find(i => i.textContent.includes("PotPlayer"))?.textContent).toContain("默认");
            items.find(i => i.textContent.includes("115 Master")).click();
            expect(openSpy).toHaveBeenCalledWith("https://115.com/web/lixian/master/video/?pick_code=pc1", "_blank", "noopener,noreferrer");

            // Mobile mode downgrades potplayer to official synchronously
            h.settings.snapshot = () => ({ enable115Match: true, oneOneFivePlayerMode: "potplayer", mobileMode: "on" });
            h.summary.querySelector(".jhs-115-detail-play").click();
            expect(openSpy).toHaveBeenLastCalledWith("https://115vod.com/?pickcode=pc1&share_id=0", "_blank", "noopener,noreferrer");
        } finally {
            openSpy.mockRestore();
            h.scope.dispose();
        }
    });

    it("supports UI-03 chooser path expansion, subtitle lock, sibling rename, single-dialog sibling delete, and Esc stack", async () => {
        const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
        const files = [
            { name: "ABC-123 <img src=x onerror=alert(1)>.mp4", fileId: "v1", videoId: "pc1", folderId: "10", accountId: "1", size: 3 * 1024 ** 3 },
            { name: "ABC-123-trailer.mp4", fileId: "v2", videoId: "pc2", folderId: "20", accountId: "1", size: 500 * 1024 ** 2 },
        ];
        const h = createController({ enabled: true, route: "detail", carNum: "ABC-123", searchFiles: vi.fn(async () => files) });
        const dirFiles10 = new Map([
            ["v1", { fileId: "v1", name: "ABC-123 <img src=x onerror=alert(1)>.mp4", isFolder: false }],
            ["s1", { fileId: "s1", name: "ABC-123 <img src=x onerror=alert(1)>.srt", isFolder: false }],
            ["c1", { fileId: "c1", name: "ABC-123 <img src=x onerror=alert(1)>.jpg", isFolder: false }],
        ]);
        h.offline.listDirectory.mockImplementation(async (_id, cid) => cid === "10" ? ({
            items: [...dirFiles10.values()].map(item => ({ ...item })),
            hasMore: false,
            path: "/电影/精品",
        }) : ({ items: [], hasMore: false, path: "/预告" }));
        h.offline.renameFile.mockImplementation(async (_provider, fileId, nextName) => {
            const entry = dirFiles10.get(fileId);
            if (entry) entry.name = nextName;
            return { success: true };
        });

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.summary.querySelector(".jhs-115-detail-bar")).not.toBeNull());
            // Right-click on detail bar opens UI-03 chooser
            h.summary.querySelector(".jhs-115-detail-bar").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());

            const chooser = document.querySelector(".jhs-115-chooser");
            expect(chooser.querySelector(".jhs-115-chooser__title").textContent).toBe("ABC-123 的 115 匹配 (2)");
            expect(chooser.querySelectorAll("img")).toHaveLength(0);
            const rows = [...chooser.querySelectorAll(".jhs-115-chooser__row")];
            expect(rows[1].classList.contains("is-low-priority")).toBe(true);
            expect(rows[1].textContent).toContain("疑似预告");

            // [显示路径] expands folder paths
            const pathBtn = [...chooser.querySelectorAll("button")].find(b => b.textContent === "显示路径");
            pathBtn.click();
            await vi.waitFor(() => expect(rows[0].querySelector(".jhs-115-chooser__path").textContent).toBe("/电影/精品"));

            // [目录] is a <button type="button">, not <a>
            const folderBtn = rows[0].querySelector(".jhs-115-chooser__folder");
            expect(folderBtn.tagName).toBe("BUTTON");
            folderBtn.click();
            expect(openSpy).toHaveBeenCalledWith("https://115.com/?cid=10&offset=0&mode=wangpan", "_blank", "noopener,noreferrer");

            // [字幕] passes lockedMatch
            rows[0].querySelector(".jhs-115-chooser__subtitle").click();
            expect(h.openSubtitle).toHaveBeenCalledWith(expect.objectContaining({ carNum: "ABC-123", lockedMatch: expect.objectContaining({ fileId: "v1" }) }));

            // [改名] syncs siblings and sets aria-busy="true" while pending
            let releaseRename;
            h.offline.renameFile.mockImplementationOnce(() => new Promise(done => { releaseRename = done; }));
            rows[0].querySelector(".jhs-115-chooser__rename").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser-rename")).not.toBeNull());
            const renameForm = document.querySelector(".jhs-115-chooser-rename");
            expect(renameForm.textContent).toContain("2 个同名字幕/封面");
            renameForm.querySelector("input").value = "ABC-123-RENAMED.mp4";
            renameForm.querySelector(".jhs-btn--primary").click();
            await vi.waitFor(() => expect(h.offline.renameFile).toHaveBeenCalledTimes(1));
            expect(rows[0].getAttribute("aria-busy")).toBe("true");
            releaseRename({ success: true });
            await vi.waitFor(() => expect(h.offline.renameFile).toHaveBeenCalledTimes(3));
            expect(h.offline.renameFile).toHaveBeenNthCalledWith(2, "one115", "s1", "ABC-123-RENAMED.srt", expect.objectContaining({ expectedAccountId: "1" }));
            expect(h.offline.renameFile).toHaveBeenNthCalledWith(3, "one115", "c1", "ABC-123-RENAMED.jpg", expect.objectContaining({ expectedAccountId: "1" }));
            await vi.waitFor(() => expect(chooser.querySelector(".jhs-115-match-filename").textContent).toBe("ABC-123-RENAMED.mp4"));

            // Esc closes play dropdown popover without closing chooser
            const currentRows = [...chooser.querySelectorAll(".jhs-115-chooser__row")];
            currentRows[0].querySelector(".jhs-115-split-caret").click();
            expect(document.querySelector(".jhs-owned-popover")).not.toBeNull();
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
            expect(document.querySelector(".jhs-owned-popover")).toBeNull();
            expect(document.querySelector(".jhs-115-chooser")).not.toBeNull();

            // [删除] opens single confirmation with default-checked sibling checkbox, Cancel on left, Danger on right
            currentRows[0].querySelector(".jhs-115-chooser__delete").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser-confirm")).not.toBeNull());
            const confirmBox = document.querySelector(".jhs-115-chooser-confirm");
            const checkbox = confirmBox.querySelector('input[type="checkbox"]');
            expect(checkbox.checked).toBe(true);
            expect(confirmBox.textContent).toContain("同时移入回收站：2 个同名字幕/封面");
            const confirmBtns = [...confirmBox.querySelectorAll(".jhs-115-chooser-confirm__footer button")];
            expect(confirmBtns.map(b => b.textContent)).toEqual(["取消", "移入回收站"]);
            expect(confirmBtns[1].classList.contains("jhs-btn--danger")).toBe(true);

            // Esc priority: close confirm dialog without closing chooser
            const chooserLayer = chooser.closest(".layui-layer");
            const confirmLayer = confirmBox.closest(".layui-layer");
            expect(chooserLayer).not.toBeNull();
            expect(confirmLayer).not.toBeNull();
            // Simulate top confirm close via close button / Escape
            confirmBtns[0].click();
            expect(document.querySelector(".jhs-115-chooser-confirm")).toBeNull();
            expect(document.querySelector(".jhs-115-chooser")).not.toBeNull();

            // Re-open delete and confirm deletion; deleting last match closes chooser and restores empty retry bar
            currentRows[0].querySelector(".jhs-115-chooser__delete").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser-confirm")).not.toBeNull());
            expect(document.querySelectorAll(".jhs-115-chooser-confirm img")).toHaveLength(0);
            document.querySelector(".jhs-115-chooser-confirm .jhs-btn--danger").click();
            await vi.waitFor(() => expect(h.offline.deleteFiles).toHaveBeenCalledWith("one115", ["v1", "s1", "c1"], expect.objectContaining({ expectedAccountId: "1" })));
            await vi.waitFor(() => expect(chooser.querySelectorAll(".jhs-115-chooser__row")).toHaveLength(1));
            expect(h.summary.querySelector(".jhs-115-manage-all").textContent).toBe("管理全部 (1)");
            expect(h.summary.querySelector(".jhs-115-detail-bar__left").textContent).toContain("疑似预告");

            // Cancel single rename leaves chooser open and makes zero renameFile calls
            chooser.querySelector(".jhs-115-chooser__rename").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser-rename")).not.toBeNull());
            expect(document.querySelectorAll(".jhs-115-chooser-rename img")).toHaveLength(0);
            document.querySelector(".jhs-115-chooser-rename .jhs-btn--secondary").click();
            expect(document.querySelector(".jhs-115-chooser-rename")).toBeNull();
            expect(h.offline.renameFile).toHaveBeenCalledTimes(3);

            // Deleting the last item closes the chooser and restores empty retry state
            chooser.querySelector(".jhs-115-chooser__delete").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser-confirm")).not.toBeNull());
            document.querySelector(".jhs-115-chooser-confirm .jhs-btn--danger").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).toBeNull());
            expect(h.summary.querySelector(".jhs-115-match")?.textContent).toBe("115 匹配：未匹配 重试");
        } finally {
            openSpy.mockRestore();
            h.scope.dispose();
        }
    });
});

describe("115 C1.3 list slot, right-click chooser, state reuse, and 4-state filter", () => {
    it("mounts .jhs-card-match-slot above .video-title, survives title translation, and opens UI-03 chooser on right-click without bubbling", async () => {
        const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
        const searchFiles = vi.fn(async (_p, kw) => kw === "ABC-123"
            ? [{ name: "ABC-123-4K-C.mp4", fileId: "v1", videoId: "pc1", folderId: "10", accountId: "1", size: 3 * 1024 ** 3 }]
            : []);
        const { controller, scope, root, notifications } = createController({ route: "list", enabled: true, searchFiles });
        const item = document.createElement("div");
        item.className = "item";
        item.innerHTML = '<div class="video-title"><strong>ABC-123</strong> Original</div>';
        const coverCtxSpy = vi.fn();
        item.addEventListener("contextmenu", coverCtxSpy);
        root.append(item);

        try {
            controller.start();
            await vi.waitFor(() => expect(controller.observer).not.toBeNull());
            await controller.matchCard(item, controller.lifecycleScope);

            const slot = item.querySelector(".jhs-card-match-slot");
            expect(slot).not.toBeNull();
            expect(slot.nextElementSibling?.classList.contains("video-title")).toBe(true);
            // Simulate JavBus translation overwriting .video-title textContent
            item.querySelector(".video-title").textContent = "已翻译标题";
            expect(item.querySelector(".jhs-card-match-slot .jhs-115-badge")).not.toBeNull();

            const badge = item.querySelector(".jhs-card-match-slot .jhs-115-badge");
            expect(badge.querySelector(".jhs-115-badge__label").textContent).toBe("115");
            expect([...badge.querySelectorAll(".jhs-115-badge__tag")].map(n => n.textContent)).toEqual(["C", "4K"]);
            expect(badge.querySelector(".jhs-115-badge__sub").textContent).toBe("字幕");

            // Left-click on single match plays directly
            badge.click();
            expect(openSpy).toHaveBeenCalledWith("https://115vod.com/?pickcode=pc1&share_id=0", "_blank", "noopener,noreferrer");

            // Right-click on single match forces UI-03 chooser and stops propagation
            const ctxEvent = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
            badge.dispatchEvent(ctxEvent);
            expect(ctxEvent.defaultPrevented).toBe(true);
            expect(coverCtxSpy).not.toHaveBeenCalled();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());
            expect(notifications.error).not.toHaveBeenCalled();
        } finally {
            openSpy.mockRestore();
            scope.dispose();
        }
    });

    it("reuses down priority, active offline tasks, uploaded subtitles on detail buttons, and offline-history-changed cache invalidation", async () => {
        const h = createController({ route: "list", enabled: true });
        const offlineTasks = {
            read: vi.fn(async () => ({
                one115: { enabled: true, items: [{ id: "t1", name: "OFF-111.mp4", status: 1 }] },
            })),
        };
        const state = {
            getCarMap: vi.fn(async () => new Map([["DOWN-222", { carNum: "DOWN-222", stateFlags: { downloaded: true } }]])),
            getOfflineHistory: vi.fn(async () => [{ id: "h1", providerId: "one115", carNum: "OFF-111", status: "submitted" }]),
        };
        const subtitleUpload = {
            records: vi.fn(async () => [{ accountId: "1", carNum: "SUB-333", state: "success" }]),
        };
        h.controller.offlineTasks = offlineTasks;
        h.controller.state = state;
        h.controller.subtitleUpload = subtitleUpload;

        const searchOrder = [];
        h.offline.searchFilePage = vi.fn(async (_p, kw) => {
            searchOrder.push(kw);
            if (kw === "SUB-333") return { items: [{ name: "SUB-333.mp4", fileId: "s3", videoId: "ps3", folderId: "1", size: 2 * 1024 ** 3 }], hasMore: false };
            return { items: [], hasMore: false };
        });

        h.root.innerHTML = [
            '<div class="item"><div class="video-title"><strong>OFF-111</strong></div></div>',
            '<div class="item"><div class="video-title"><strong>DOWN-222</strong></div></div>',
            '<div class="item"><div class="video-title"><strong>SUB-333</strong></div></div>',
        ].join("");
        const cards = [...h.root.children];

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.controller.observer).not.toBeNull());
            h.controller.registerCards(cards);
            h.controller.observer.callback(cards.map(target => ({ target, isIntersecting: true })));

            await vi.waitFor(() => expect(cards.every(c => c.getAttribute("data-jhs115-state") === "matched")).toBe(true));
            // DOWN-222 prioritized first ahead of OFF-111 and SUB-333
            expect(searchOrder[0]).toBe("DOWN-222");
            expect(searchOrder.indexOf("DOWN-222")).toBeLessThan(searchOrder.indexOf("OFF-111"));

            // OFF-111 has active offline task and 0 matches -> shows "115 离线中"
            await vi.waitFor(() => expect(cards[0].querySelector(".jhs-115-badge--offline")?.textContent).toBe("115 离线中"));
            // DOWN-222 is unmatched with no offline task -> cleanly blank
            expect(cards[1].querySelector(".jhs-115-badge")).toBeNull();
            // SUB-333 has uploaded subtitle record -> shows "字幕" micro-badge
            expect(cards[2].querySelector(".jhs-115-badge__sub")?.textContent).toBe("字幕");

            // Detail subtitle button receives low-saturation 字幕 badge and removes on disable
            const subBtn = document.createElement("button");
            subBtn.id = "xunLeiSubtitleBtn";
            subBtn.innerHTML = "<span>字幕</span>";
            document.body.append(subBtn);
            h.controller.syncDetailSubtitleButtons(true);
            expect(subBtn.querySelector("[data-jhs-115-sub-badge]")?.textContent).toBe("字幕");

            // offline-history-changed invalidates OFF-111 cache and refreshes card
            h.offline.searchFilePage.mockImplementation(async (_p, kw) => kw === "OFF-111"
                ? { items: [{ name: "OFF-111.mp4", fileId: "o1", videoId: "po1", folderId: "1", size: 2 * 1024 ** 3 }], hasMore: false }
                : { items: [], hasMore: false });
            h.events.emit("offline-history-changed", { ids: ["h1"] });
            await vi.waitFor(() => expect(cards[0].querySelector(".jhs-115-badge__label")?.textContent).toBe("115"));

            h.settings.setEnabled(false);
            expect(subBtn.querySelector("[data-jhs-115-sub-badge]")).toBeNull();
        } finally {
            h.scope.dispose();
        }
    });

    it("mounts 4-state list filter in quick-filter menu, toggles [data-jhs-115-filtered], and pauses batching with single auth toast", async () => {
        const h = createController({ route: "list", enabled: true });
        const quickMenu = document.createElement("div");
        quickMenu.className = "jhs-quick-filter__menu";
        document.body.append(quickMenu);
        const visibilityEvents = [];
        document.addEventListener("jhs-card-visibility-changed", () => visibilityEvents.push(1));
        h.offline.searchFilePage = vi.fn(async (_p, kw) => kw === "HIT-1"
            ? { items: [{ name: "HIT-1.mp4", fileId: "1", videoId: "p1", size: 2 * 1024 ** 3 }], hasMore: false }
            : { items: [], hasMore: false });
        h.root.innerHTML = [
            '<div class="item"><div class="video-title"><strong>HIT-1</strong></div></div>',
            '<div class="item"><div class="video-title"><strong>MISS-2</strong></div></div>',
            '<div class="item"><div class="video-title"><strong>PEND-3</strong></div></div>',
        ].join("");
        const cards = [...h.root.children];

        try {
            h.controller.start();
            await vi.waitFor(() => expect(quickMenu.querySelector(".jhs-115-filter")).not.toBeNull());
            const filterRoot = quickMenu.querySelector(".jhs-115-filter");
            expect(filterRoot.getAttribute("aria-label")).toBe("115 匹配筛选");
            const btns = [...filterRoot.querySelectorAll("button")];
            expect(btns.map(b => b.textContent)).toEqual(["全部", "115 已有", "115 未匹配", "待查/失败"]);

            await h.controller.matchCard(cards[0], h.controller.lifecycleScope);
            await h.controller.matchCard(cards[1], h.controller.lifecycleScope);
            // Switch to "待查/失败": only PEND-3 remains visible
            btns[3].click();
            expect(cards[0].hasAttribute("data-jhs-115-filtered")).toBe(true);
            expect(cards[1].hasAttribute("data-jhs-115-filtered")).toBe(true);
            expect(cards[2].hasAttribute("data-jhs-115-filtered")).toBe(false);
            expect(visibilityEvents.length).toBeGreaterThan(0);

            // Switch to "115 已有": triggers batch query for PEND-3 and keeps only HIT-1 visible
            btns[1].click();
            await vi.waitFor(() => expect(cards[2].getAttribute("data-jhs115-state")).toBe("matched"));
            expect(cards[0].hasAttribute("data-jhs-115-filtered")).toBe(false);
            expect(cards[1].hasAttribute("data-jhs-115-filtered")).toBe(true);
            expect(cards[2].hasAttribute("data-jhs-115-filtered")).toBe(true);

            // Auth failure trips 10m circuit breaker and emits single dismissible toast
            h.offline.getAccountIdentity.mockRejectedValue(Object.assign(new Error("need login"), { code: "AUTH_REQUIRED" }));
            h.match = undefined; // controller already holds service instance
            const d1 = document.createElement("div");
            d1.className = "item";
            d1.innerHTML = '<div class="video-title"><strong>AUTH-4</strong></div>';
            const d2 = document.createElement("div");
            d2.className = "item";
            d2.innerHTML = '<div class="video-title"><strong>AUTH-5</strong></div>';
            h.root.append(d1, d2);
            await h.controller.matchCard(d1, h.controller.lifecycleScope, true);
            await h.controller.matchCard(d2, h.controller.lifecycleScope);
            expect(h.notifications.error).toHaveBeenCalledTimes(1);

            h.settings.setEnabled(false);
            expect(quickMenu.querySelector(".jhs-115-filter")).toBeNull();
            expect(h.root.querySelectorAll("[data-jhs-115-filtered]")).toHaveLength(0);
        } finally {
            h.scope.dispose();
            quickMenu.remove();
        }
    });

    it("caps visible badge tags at 3, preserves full tag list in tooltip, and keeps non-empty shared slot on disable", async () => {
        const searchFiles = vi.fn(async () => [
            { name: "ABC-123-LTX-4K.mkv", fileId: "v1", videoId: "pc1", folderId: "10", accountId: "1", size: 3 * 1024 ** 3 },
            { name: "ABC-123-UC.mp4", fileId: "v2", videoId: "pc2", folderId: "10", accountId: "1", size: 2 * 1024 ** 3 },
        ]);
        const { controller, scope, settings, root } = createController({ route: "list", enabled: true, searchFiles });
        const item = document.createElement("div");
        item.className = "item";
        item.innerHTML = '<div class="video-title"><strong>ABC-123</strong></div>';
        root.append(item);

        try {
            controller.start();
            await vi.waitFor(() => expect(controller.observer).not.toBeNull());
            await controller.matchCard(item, controller.lifecycleScope);

            const badge = item.querySelector(".jhs-card-match-slot .jhs-115-badge");
            expect([...badge.querySelectorAll(".jhs-115-badge__tag")].map(n => n.textContent)).toEqual(["C", "破解", "4K"]);
            expect(badge.querySelectorAll(".jhs-115-badge__tag--secondary")).toHaveLength(2);
            expect(badge.title).toContain("标签：C / 破解 / 4K / LTX");
            expect(badge.title).toContain("右键打开 115 匹配管理窗");

            // Simulate another feature (e.g. media library) sharing the same slot
            const libraryPill = document.createElement("span");
            libraryPill.setAttribute("data-jhs-library-badge", "true");
            libraryPill.textContent = "Emby";
            item.querySelector(".jhs-card-match-slot").append(libraryPill);

            settings.setEnabled(false);
            expect(item.querySelector("[data-jhs-115-slot-item]")).toBeNull();
            expect(item.querySelector(".jhs-card-match-slot [data-jhs-library-badge]")).not.toBeNull();
        } finally {
            scope.dispose();
        }
    });

    it("opens UI-03 chooser from detail bar contextmenu without bubbling and idempotently syncs [data-jhs-action='subtitles'] badge", async () => {
        const searchFiles = vi.fn(async () => [{ name: "ABC-123-C.mp4", fileId: "v1", videoId: "pc1", folderId: "10", accountId: "1", size: 2 * 1024 ** 3 }]);
        const h = createController({ route: "detail", enabled: true, searchFiles });
        const subBtn = document.createElement("button");
        subBtn.setAttribute("data-jhs-action", "subtitles");
        subBtn.textContent = "字幕";
        h.summary.append(subBtn);
        const parentCtxSpy = vi.fn();
        h.summary.addEventListener("contextmenu", parentCtxSpy);

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.summary.querySelector(".jhs-115-detail-bar")).not.toBeNull());

            // Idempotent sync never duplicates badge
            h.controller.syncDetailSubtitleButtons(true);
            h.controller.syncDetailSubtitleButtons(true);
            expect(subBtn.querySelectorAll("[data-jhs-115-sub-badge]")).toHaveLength(1);

            const ctxEvent = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
            h.summary.querySelector(".jhs-115-detail-bar").dispatchEvent(ctxEvent);
            expect(ctxEvent.defaultPrevented).toBe(true);
            expect(parentCtxSpy).not.toHaveBeenCalled();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());

            h.settings.setEnabled(false);
            expect(subBtn.querySelectorAll("[data-jhs-115-sub-badge]")).toHaveLength(0);
        } finally {
            h.scope.dispose();
        }
    });

    it("batches filter queries in 24-card slices and lifts auth circuit breaker upon manual card retry", async () => {
        const h = createController({ route: "list", enabled: true });
        const quickMenu = document.createElement("div");
        quickMenu.className = "jhs-quick-filter__menu";
        document.body.append(quickMenu);
        const queried = [];
        h.offline.searchFilePage = vi.fn(async (_p, kw) => {
            queried.push(kw);
            return { items: [], hasMore: false };
        });
        h.root.innerHTML = Array.from({ length: 26 }, (_, i) => `<div class="item"><div class="video-title"><strong>BATCH-${String(i + 1).padStart(2, "0")}</strong></div></div>`).join("");
        const cards = [...h.root.children];

        try {
            h.controller.start();
            await vi.waitFor(() => expect(quickMenu.querySelector(".jhs-115-filter")).not.toBeNull());
            const unmatchedBtn = quickMenu.querySelector('[data-115-filter="unmatched"]');
            unmatchedBtn.click();

            await vi.waitFor(() => expect(cards.every(c => c.getAttribute("data-jhs115-state") === "matched")).toBe(true));
            expect(queried.length).toBeGreaterThanOrEqual(26);

            // Trip auth circuit breaker, verify cards stay blank with auth_paused + filter status recheck, then lift via recheck button
            const toastClose = vi.fn();
            const toastContent = document.createElement("span");
            toastContent.className = "jhs-toast__content";
            const toastElement = document.createElement("div");
            toastElement.append(toastContent);
            h.notifications.error.mockImplementation(() => ({ toastElement, closeShow: toastClose }));
            h.offline.getAccountIdentity
                .mockRejectedValueOnce(Object.assign(new Error("expired"), { code: "AUTH_REQUIRED" }))
                .mockResolvedValue({ accountId: "1" });
            const errCard = document.createElement("div");
            errCard.className = "item";
            errCard.innerHTML = '<div class="video-title"><strong>FAIL-99</strong></div>';
            const skippedCard = document.createElement("div");
            skippedCard.className = "item";
            skippedCard.innerHTML = '<div class="video-title"><strong>SKIP-100</strong></div>';
            h.root.append(errCard, skippedCard);
            h.controller.registerCards([errCard, skippedCard]);

            await h.controller.matchCard(errCard, h.controller.lifecycleScope, true);
            await h.controller.matchCard(skippedCard, h.controller.lifecycleScope);
            expect(h.controller.match.isAuthPaused()).toBe(true);
            expect(errCard.getAttribute("data-jhs115-state")).toBe("auth-paused");
            expect(skippedCard.getAttribute("data-jhs115-state")).toBe("auth-paused");
            expect(errCard.querySelector(".jhs-115-badge--error")).toBeNull();
            expect(skippedCard.querySelector(".jhs-115-badge--error")).toBeNull();
            expect(h.notifications.error).toHaveBeenCalledTimes(1);

            const loginLink = toastContent.querySelector("a");
            expect(loginLink?.getAttribute("href")).toBe("https://115.com/");
            expect(toastContent.querySelector("button")?.textContent).toBe("重新检测");

            const filterStatus = quickMenu.querySelector(".jhs-115-filter__status");
            expect(filterStatus?.textContent).toContain("115 未登录已暂停");
            const recheckBtn = filterStatus?.querySelector("button");
            expect(recheckBtn?.textContent).toBe("重新检测");
            recheckBtn.click();
            await vi.waitFor(() => expect(errCard.getAttribute("data-jhs115-state")).toBe("matched"));
            await vi.waitFor(() => expect(skippedCard.getAttribute("data-jhs115-state")).toBe("matched"));
            expect(h.controller.match.isAuthPaused()).toBe(false);
            expect(filterStatus?.textContent).toBe("");

            // Single-card ordinary NETWORK_ERROR keeps rendering .jhs-115-badge--error ("失败·重试")
            h.offline.searchFilePage.mockRejectedValueOnce(Object.assign(new Error("timeout"), { code: "NETWORK_ERROR" }));
            const netCard = document.createElement("div");
            netCard.className = "item";
            netCard.innerHTML = '<div class="video-title"><strong>NET-101</strong></div>';
            h.root.append(netCard);
            await h.controller.matchCard(netCard, h.controller.lifecycleScope, true);
            expect(h.controller.match.isAuthPaused()).toBe(false);
            expect(netCard.getAttribute("data-jhs115-state")).toBe("failed");
            const retryBtn = netCard.querySelector(".jhs-115-badge--error");
            expect(retryBtn?.textContent).toBe("失败·重试");
            retryBtn.click();
            await vi.waitFor(() => expect(netCard.getAttribute("data-jhs115-state")).toBe("matched"));
        } finally {
            h.scope.dispose();
            quickMenu.remove();
        }
    });

    it("deduplicates concurrent list flush AUTH_REQUIRED across 4 cards and lifts circuit via toast recheck button", async () => {
        const observers = [];
        const prevObserver = window.IntersectionObserver;
        window.IntersectionObserver = class {
            constructor(callback) {
                this.callback = callback;
                observers.push(this);
            }
            observe() {}
            unobserve() {}
            disconnect() {}
        };
        const h = createController({ route: "list", enabled: true });
        const toastClose = vi.fn();
        const toastContent = document.createElement("span");
        toastContent.className = "jhs-toast__content";
        const toastElement = document.createElement("div");
        toastElement.append(toastContent);
        h.notifications.error.mockImplementation(() => ({ toastElement, closeShow: toastClose }));

        let authOk = false;
        h.offline.getAccountIdentity = vi.fn(async () => {
            if (!authOk) throw Object.assign(new Error("expired"), { code: "AUTH_REQUIRED" });
            return { accountId: "1" };
        });
        h.offline.searchFilePage = vi.fn(async (_p, kw) => ({
            items: [{ name: `${kw}.mp4`, fileId: `fid-${kw}`, videoId: `pc-${kw}`, folderId: "10" }],
            hasMore: false,
            nextOffset: 1,
        }));
        h.root.innerHTML = ["CONC-101", "CONC-102", "CONC-103", "CONC-104"]
            .map(code => `<div class="item"><div class="video-title"><strong>${code}</strong></div></div>`)
            .join("");
        const cards = [...h.root.children];

        try {
            h.controller.start();
            await vi.waitFor(() => expect(observers.length).toBeGreaterThan(0));
            const observer = observers[observers.length - 1];
            observer.callback(cards.map(target => ({ isIntersecting: true, target })));

            await vi.waitFor(() => expect(cards.every(c => c.getAttribute("data-jhs115-state") === "auth-paused")).toBe(true));
            expect(h.offline.getAccountIdentity).toHaveBeenCalledTimes(1);
            expect(h.notifications.error).toHaveBeenCalledTimes(1);
            expect(h.root.querySelectorAll(".jhs-115-badge--error")).toHaveLength(0);

            authOk = true;
            const toastRecheckBtn = toastContent.querySelector("button");
            expect(toastRecheckBtn?.textContent).toBe("重新检测");
            toastRecheckBtn.click();

            await vi.waitFor(() => expect(cards.every(c => c.getAttribute("data-jhs115-state") === "matched")).toBe(true));
            expect(toastClose).toHaveBeenCalledTimes(1);
            expect(h.controller.match.isAuthPaused()).toBe(false);
            expect(h.root.querySelectorAll(".jhs-card-match-slot .jhs-115-badge")).toHaveLength(4);
        } finally {
            h.scope.dispose();
            window.IntersectionObserver = prevObserver;
        }
    });
});

describe("115 C1.16 badges, live subtitle/auth events, tooltip cleanup, and dialog tiers", () => {
    it("renders data-jhs-115-tag and shows subtitle badge on initial search when session external .srt exists", async () => {
        const searchFilePage = vi.fn(async (_p, kw) => ({
            items: [{ name: `${kw}-4K.mp4`, fileId: `v-${kw}`, videoId: `pc-${kw}`, folderId: "10", accountId: "1", size: 3 * 1024 ** 3 }],
            subtitles: [{ name: `${kw}.srt`, fileId: `s-${kw}`, folderId: "20" }],
            hasMore: false,
            nextOffset: 1,
        }));
        const list = createController({ route: "list", enabled: true });
        const baseListSnapshot = list.settings.snapshot;
        list.settings.snapshot = () => ({ ...baseListSnapshot(), oneOneFiveSearchScope: "all" });
        list.offline.searchFilePage = searchFilePage;
        list.root.innerHTML = '<div class="item"><div class="video-title"><strong>ABC-123</strong></div></div>';
        const card = list.root.firstElementChild;

        try {
            list.controller.start();
            await vi.waitFor(() => expect(list.controller.observer).not.toBeNull());
            await list.controller.matchCard(card, list.controller.lifecycleScope);
            const listBadge = card.querySelector(".jhs-card-match-slot .jhs-115-badge");
            expect(listBadge.querySelector('[data-jhs-115-tag="4K"]')?.textContent).toBe("4K");
            expect(listBadge.querySelector(".jhs-115-badge__sub")?.textContent).toBe("字幕");
        } finally {
            list.scope.dispose();
        }

        const detail = createController({ route: "detail", enabled: true, carNum: "ABC-123" });
        detail.offline.searchFilePage = searchFilePage;
        try {
            detail.controller.start();
            await vi.waitFor(() => expect(detail.summary.querySelector(".jhs-115-detail-bar")).not.toBeNull());
            expect(detail.summary.querySelector('.jhs-115-detail-bar [data-jhs-115-tag="4K"]')?.textContent).toBe("4K");
            expect(detail.summary.querySelector(".jhs-115-detail-bar .jhs-115-badge__sub")?.textContent).toBe("字幕");
        } finally {
            detail.scope.dispose();
        }
    });

    it("re-renders matched list cards and detail surfaces in place on one115.subtitles.updated without re-fetching", async () => {
        const list = createController({ route: "list", enabled: true });
        list.offline.searchFilePage = vi.fn(async (_p, kw) => ({
            items: [{ name: `${kw}-4K.mp4`, fileId: `f-${kw}`, videoId: `pc-${kw}`, folderId: kw === "ABC-123" ? "10" : "99", size: 2 * 1024 ** 3 }],
            subtitles: [],
            hasMore: false,
            nextOffset: 1,
        }));
        list.root.innerHTML = [
            '<div class="item"><div class="video-title"><strong>ABC-123</strong></div></div>',
            '<div class="item"><div class="video-title"><strong>XYZ-789</strong></div></div>',
        ].join("");
        const [hitCard, missCard] = [...list.root.children];

        try {
            list.controller.start();
            await vi.waitFor(() => expect(list.controller.observer).not.toBeNull());
            await list.controller.matchCard(hitCard, list.controller.lifecycleScope);
            await list.controller.matchCard(missCard, list.controller.lifecycleScope);
            expect(hitCard.querySelector(".jhs-115-badge__sub")).toBeNull();
            expect(missCard.querySelector(".jhs-115-badge__sub")).toBeNull();

            const listCallsBefore = list.offline.searchFilePage.mock.calls.length;
            const clearSpy = vi.spyOn(list.controller.match, "clear");
            list.controller.match.recordCarSubtitleState("1", "ABC-123", true);
            list.events.emit("one115.subtitles.updated", { accountId: "1", folderIds: [], carNums: ["abc123"] });

            expect(clearSpy).not.toHaveBeenCalled();
            expect(list.offline.searchFilePage).toHaveBeenCalledTimes(listCallsBefore);
            expect(hitCard.querySelector(".jhs-115-badge__sub")?.textContent).toBe("字幕");
            expect(missCard.querySelector(".jhs-115-badge__sub")).toBeNull();
        } finally {
            list.scope.dispose();
        }

        const detail = createController({ route: "detail", enabled: true, carNum: "ABC-123" });
        detail.summary.className = "jhs-ui";
        detail.offline.searchFilePage = vi.fn(async () => ({
            items: [{ name: "ABC-123-4K.mp4", fileId: "f-d", videoId: "pc-d", folderId: "10", size: 2 * 1024 ** 3 }],
            subtitles: [],
            hasMore: false,
            nextOffset: 1,
        }));
        const detailSubBtn = document.createElement("button");
        detailSubBtn.setAttribute("data-jhs-action", "subtitles");

        try {
            detail.summary.append(detailSubBtn);
            detail.controller.start();
            await vi.waitFor(() => expect(detail.summary.querySelector(".jhs-115-detail-bar")).not.toBeNull());
            expect(detail.summary.querySelector(".jhs-115-detail-bar .jhs-115-badge__sub")).toBeNull();

            const detailCallsBefore = detail.offline.searchFilePage.mock.calls.length;
            detail.controller.match.recordFolderSubtitleState("1", "10", true);
            detail.events.emit("one115.subtitles.updated", { accountId: "1", folderIds: ["10"], carNums: [] });

            expect(detail.offline.searchFilePage).toHaveBeenCalledTimes(detailCallsBefore);
            expect(detail.summary.querySelector(".jhs-115-detail-bar .jhs-115-badge__sub")?.textContent).toBe("字幕");
            expect(detailSubBtn.querySelector("[data-jhs-115-sub-badge]")?.textContent).toBe("字幕");
        } finally {
            detail.scope.dispose();
        }
    });

    it("refreshes subtitle micro-badges in place when chooser findMatchSiblings discovers external subtitles", async () => {
        const h = createController({ route: "list", enabled: true });
        h.offline.searchFilePage = vi.fn(async () => ({
            items: [{ name: "ABC-123.mp4", fileId: "v1", videoId: "pc1", folderId: "10", accountId: "1", size: 2 * 1024 ** 3 }],
            subtitles: [],
            hasMore: false,
            nextOffset: 1,
        }));
        h.offline.listDirectory.mockResolvedValue({
            items: [
                { fileId: "v1", name: "ABC-123.mp4", isFolder: false },
                { fileId: "s1", name: "ABC-123.srt", isFolder: false },
            ],
            hasMore: false,
            path: "/媒体库/10",
        });
        h.root.innerHTML = '<div class="item"><div class="video-title"><strong>ABC-123</strong></div></div>';
        const card = h.root.firstElementChild;

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.controller.observer).not.toBeNull());
            await h.controller.matchCard(card, h.controller.lifecycleScope);
            expect(card.querySelector(".jhs-115-badge__sub")).toBeNull();

            card.querySelector(".jhs-card-match-slot .jhs-115-badge").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());
            document.querySelector(".jhs-115-chooser__rename").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser-rename")).not.toBeNull());
            document.querySelector(".jhs-115-chooser-rename .jhs-btn--secondary").click();

            expect(card.querySelector(".jhs-115-badge__sub")?.textContent).toBe("字幕");
        } finally {
            h.scope.dispose();
        }
    });

    it("refreshes subtitle micro-badges in place when chooser delete findMatchSiblings discovers external subtitles", async () => {
        const h = createController({ route: "list", enabled: true });
        h.offline.searchFilePage = vi.fn(async () => ({
            items: [{ name: "ABC-456.mp4", fileId: "v2", videoId: "pc2", folderId: "12", accountId: "1", size: 2 * 1024 ** 3 }],
            subtitles: [],
            hasMore: false,
            nextOffset: 1,
        }));
        h.offline.listDirectory.mockResolvedValue({
            items: [
                { fileId: "v2", name: "ABC-456.mp4", isFolder: false },
                { fileId: "s2", name: "ABC-456.ass", isFolder: false },
            ],
            hasMore: false,
            path: "/媒体库/12",
        });
        h.root.innerHTML = '<div class="item"><div class="video-title"><strong>ABC-456</strong></div></div>';
        const card = h.root.firstElementChild;

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.controller.observer).not.toBeNull());
            await h.controller.matchCard(card, h.controller.lifecycleScope);
            expect(card.querySelector(".jhs-115-badge__sub")).toBeNull();

            card.querySelector(".jhs-card-match-slot .jhs-115-badge").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());
            document.querySelector(".jhs-115-chooser__delete").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser-confirm")).not.toBeNull());
            document.querySelector(".jhs-115-chooser-confirm .jhs-btn--secondary").click();

            expect(card.querySelector(".jhs-115-badge__sub")?.textContent).toBe("字幕");
        } finally {
            h.scope.dispose();
        }
    });

    it("syncs filter auth banner immediately upon one115.auth.updated", async () => {
        const h = createController({ route: "list", enabled: true });
        const quickMenu = document.createElement("div");
        quickMenu.className = "jhs-quick-filter__menu";
        document.body.append(quickMenu);
        h.offline.getAccountIdentity.mockRejectedValue(Object.assign(new Error("expired"), { code: "AUTH_REQUIRED" }));
        h.offline.searchFilePage = vi.fn(async () => ({ items: [], hasMore: false, nextOffset: 0 }));
        h.root.innerHTML = '<div class="item"><div class="video-title"><strong>AUTH-1</strong></div></div>';

        try {
            h.controller.start();
            await vi.waitFor(() => expect(quickMenu.querySelector(".jhs-115-filter")).not.toBeNull());
            await h.controller.matchCard(h.root.firstElementChild, h.controller.lifecycleScope, true);
            const filterStatus = quickMenu.querySelector(".jhs-115-filter__status");
            expect(filterStatus?.textContent).toContain("115 未登录已暂停");

            h.events.emit("one115.auth.updated", { authenticated: false });
            expect(h.controller.match.isAuthPaused()).toBe(true);
            expect(filterStatus?.textContent).toContain("115 未登录已暂停");

            h.events.emit("one115.auth.updated", { authenticated: true, accountId: "1" });
            expect(h.controller.match.isAuthPaused()).toBe(false);
            expect(filterStatus?.textContent).toBe("");
        } finally {
            h.scope.dispose();
            quickMenu.remove();
        }
    });

    it("dismisses active tooltip before slot or detail re-render and when stopping matching", async () => {
        const h = createController({ route: "list", enabled: true });
        h.offline.searchFilePage = vi.fn(async () => ({
            items: [{ name: "ABC-123.mp4", fileId: "v1", videoId: "pc1", folderId: "10", size: 2 * 1024 ** 3 }],
            subtitles: [],
            hasMore: false,
            nextOffset: 1,
        }));
        h.root.innerHTML = '<div class="item"><div class="video-title"><strong>ABC-123</strong></div></div>';
        const card = h.root.firstElementChild;
        const tooltipScope = new LifecycleScope("tooltip-test");
        initializeTooltips(tooltipScope, document);

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.controller.observer).not.toBeNull());
            await h.controller.matchCard(card, h.controller.lifecycleScope);

            const badge = card.querySelector(".jhs-card-match-slot .jhs-115-badge");
            badge.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
            await vi.waitFor(() => expect(document.querySelector(".js-tooltip.is-active")).not.toBeNull());

            h.controller.match.recordCarSubtitleState("1", "ABC-123", true);
            h.events.emit("one115.subtitles.updated", { accountId: "1", folderIds: [], carNums: ["ABC-123"] });
            expect(document.querySelector(".js-tooltip.is-active")).toBeNull();

            const updatedBadge = card.querySelector(".jhs-card-match-slot .jhs-115-badge");
            updatedBadge.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
            await vi.waitFor(() => expect(document.querySelector(".js-tooltip.is-active")).not.toBeNull());

            h.settings.setEnabled(false);
            expect(document.querySelector(".js-tooltip.is-active")).toBeNull();
        } finally {
            tooltipScope.dispose();
            h.scope.dispose();
        }

        const detail = createController({ route: "detail", enabled: true, carNum: "ABC-123" });
        detail.summary.className = "jhs-ui";
        detail.offline.searchFilePage = vi.fn(async () => ({
            items: [{ name: "ABC-123.mp4", fileId: "vd1", videoId: "pcd1", folderId: "10", accountId: "1", size: 2 * 1024 ** 3 }],
            subtitles: [],
            hasMore: false,
            nextOffset: 1,
        }));
        const detailTooltipScope = new LifecycleScope("detail-tooltip-test");
        initializeTooltips(detailTooltipScope, document);

        try {
            detail.controller.start();
            await vi.waitFor(() => expect(detail.summary.querySelector(".jhs-115-detail-badge")).not.toBeNull());
            const detailBadge = detail.summary.querySelector(".jhs-115-detail-badge");
            detailBadge.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
            await vi.waitFor(() => expect(document.querySelector(".js-tooltip.is-active")).not.toBeNull());

            detail.controller.match.recordCarSubtitleState("1", "ABC-123", true);
            detail.events.emit("one115.subtitles.updated", { accountId: "1", folderIds: [], carNums: ["ABC-123"] });
            expect(document.querySelector(".js-tooltip.is-active")).toBeNull();
        } finally {
            detailTooltipScope.dispose();
            detail.scope.dispose();
        }
    });

    it("applies 3-tier shade-close and cancel guards across chooser, rename, batch rename, and delete dialogs", async () => {
        const h = createController({ route: "detail", enabled: true, carNum: "ABC-123" });
        let releaseRename;
        h.offline.searchFilePage = vi.fn(async () => ({
            items: [{ name: "ABC-123_old.mp4", fileId: "v1", videoId: "pc1", folderId: "10", accountId: "1", size: 2 * 1024 ** 3 }],
            subtitles: [],
            hasMore: false,
            nextOffset: 1,
        }));
        h.offline.renameFile = vi.fn(() => new Promise((resolve) => { releaseRename = resolve; }));

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.summary.querySelector(".jhs-115-manage-all")).not.toBeNull());
            h.summary.querySelector(".jhs-115-manage-all").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());

            const chooserOpts = h.dialog.open.mock.calls[0][0];
            expect(chooserOpts.ui.canShadeClose()).toBe(true);

            // Single rename uses cancel guard and pauses chooser shadeClose while rename is in flight
            document.querySelector(".jhs-115-chooser__rename").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser-rename")).not.toBeNull());
            const singleRenameOpts = h.dialog.open.mock.calls[1][0];
            expect(typeof singleRenameOpts.cancel).toBe("function");
            expect(singleRenameOpts.cancel()).toBe(false);
            expect(document.querySelector(".jhs-115-chooser-rename")).toBeNull();
            expect(document.querySelector(".jhs-115-chooser")).not.toBeNull();

            document.querySelector(".jhs-115-chooser__rename").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser-rename")).not.toBeNull());
            document.querySelector(".jhs-115-chooser-rename input").value = "ABC-123-NEW.mp4";
            document.querySelector(".jhs-115-chooser-rename .jhs-btn--primary").click();
            await vi.waitFor(() => expect(h.offline.renameFile).toHaveBeenCalledTimes(1));
            expect(chooserOpts.ui.canShadeClose()).toBe(false);
            releaseRename({ success: true });
            await vi.waitFor(() => expect(chooserOpts.ui.canShadeClose()).toBe(true));

            // Delete confirm enforces shadeClose: false
            document.querySelector(".jhs-115-chooser__delete").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser-confirm")).not.toBeNull());
            const deleteOpts = h.dialog.open.mock.calls[3][0];
            expect(deleteOpts.shadeClose).toBe(false);
            document.querySelector(".jhs-115-chooser-confirm .jhs-btn--secondary").click();

            // Batch rename preview disables shadeClose while running
            document.querySelector(".jhs-115-chooser__toolbar button:nth-child(3)").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-rename-preview")).not.toBeNull());
            const batchOpts = h.dialog.open.mock.calls[4][0];
            expect(batchOpts.ui.canShadeClose()).toBe(true);
            document.querySelector(".jhs-115-rename-preview .jhs-btn--primary").click();
            await vi.waitFor(() => expect(h.offline.renameFile).toHaveBeenCalledTimes(2));
            expect(batchOpts.ui.canShadeClose()).toBe(false);
            releaseRename({ success: true });
            await vi.waitFor(() => expect(batchOpts.ui.canShadeClose()).toBe(true));
        } finally {
            h.scope.dispose();
        }
    });

    it("reloads uploaded subtitle records and refreshes matched views in place on subtitle.uploaded without clearing caches or re-fetching", async () => {
        const list = createController({ route: "list", enabled: true });
        let uploadedRecords = [];
        list.controller.subtitleUpload = {
            records: vi.fn(async () => uploadedRecords),
        };
        list.offline.searchFilePage = vi.fn(async (_p, kw) => ({
            items: [{ name: `${kw}-4K.mp4`, fileId: `f-${kw}`, videoId: `pc-${kw}`, folderId: kw === "ABC-123" ? "10" : "99", accountId: "1", size: 2 * 1024 ** 3 }],
            subtitles: [],
            hasMore: false,
            nextOffset: 1,
        }));
        list.root.innerHTML = [
            '<div class="item"><div class="video-title"><strong>ABC-123</strong></div></div>',
            '<div class="item"><div class="video-title"><strong>XYZ-789</strong></div></div>',
        ].join("");
        const [hitCard, otherCard] = [...list.root.children];

        try {
            list.controller.start();
            await vi.waitFor(() => expect(list.controller.observer).not.toBeNull());
            await list.controller.matchCard(hitCard, list.controller.lifecycleScope);
            await list.controller.matchCard(otherCard, list.controller.lifecycleScope);
            expect(hitCard.querySelector(".jhs-115-badge__sub")).toBeNull();
            expect(otherCard.querySelector(".jhs-115-badge__sub")).toBeNull();

            list.controller.match.folderPathCache.set("1:10", "/媒体库/10");
            list.controller.match.recordFolderSubtitleState("1", "888", true);
            list.controller.match.recordCarSubtitleState("1", "OTHER-999", true);
            const cacheSizeBefore = list.controller.match.cache.size;
            const listCallsBefore = list.offline.searchFilePage.mock.calls.length;
            const matchMovieSpy = vi.spyOn(list.controller.match, "matchMovie");
            const clearSpy = vi.spyOn(list.controller.match, "clear");
            const configureSpy = vi.spyOn(list.controller, "configureMatching");

            uploadedRecords = [{ accountId: "1", carNum: "ABC-123", state: "success" }];
            list.events.emit("subtitle.uploaded", { accountId: "1", folderId: "10", carNum: "ABC-123" });

            await vi.waitFor(() => expect(hitCard.querySelector(".jhs-115-badge__sub")?.textContent).toBe("字幕"));
            expect(clearSpy).not.toHaveBeenCalled();
            expect(configureSpy).not.toHaveBeenCalled();
            expect(matchMovieSpy).not.toHaveBeenCalled();
            expect(list.offline.searchFilePage).toHaveBeenCalledTimes(listCallsBefore);
            expect(list.controller.match.cache.size).toBe(cacheSizeBefore);
            expect(list.controller.match.folderPathCache.get("1:10")).toBe("/媒体库/10");
            expect(list.controller.match.folderSubtitleCache.get("1:888")).toBe(true);
            expect(list.controller.match.movieSubtitleCache.get("1:OTHER-999")).toBe(true);
            expect(otherCard.querySelector(".jhs-115-badge__sub")).toBeNull();
        } finally {
            list.scope.dispose();
        }

        const disposed = createController({ route: "list", enabled: true });
        let releaseRecords;
        disposed.controller.subtitleUpload = {
            records: vi.fn(async () => []),
        };
        disposed.offline.searchFilePage = vi.fn(async () => ({
            items: [{ name: "ABC-123.mp4", fileId: "f-disposed", videoId: "pc-disposed", folderId: "10", accountId: "1", size: 2 * 1024 ** 3 }],
            subtitles: [],
            hasMore: false,
            nextOffset: 1,
        }));
        disposed.root.innerHTML = '<div class="item"><div class="video-title"><strong>ABC-123</strong></div></div>';
        const disposedCard = disposed.root.firstElementChild;
        try {
            disposed.controller.start();
            await vi.waitFor(() => expect(disposed.controller.observer).not.toBeNull());
            await disposed.controller.matchCard(disposedCard, disposed.controller.lifecycleScope);
            disposed.controller.subtitleUpload.records = vi.fn(() => new Promise(resolve => { releaseRecords = resolve; }));
            const refreshPromise = disposed.controller.handleSubtitleUploaded({ accountId: "1", folderId: "10", carNum: "ABC-123" });
            await vi.waitFor(() => expect(typeof releaseRecords).toBe("function"));
            disposed.scope.dispose();
            releaseRecords([{ accountId: "1", carNum: "ABC-123", state: "success" }]);
            await refreshPromise;
            expect(disposedCard.querySelector(".jhs-115-badge__sub")).toBeNull();
        } finally {
            disposed.scope.dispose();
        }

        const detail = createController({ route: "detail", enabled: true, carNum: "DEF-456" });
        let detailUploadedRecords = [];
        detail.controller.subtitleUpload = {
            records: vi.fn(async () => detailUploadedRecords),
        };
        detail.offline.searchFilePage = vi.fn(async () => ({
            items: [{ name: "DEF-456-4K.mp4", fileId: "f-d", videoId: "pc-d", folderId: "20", accountId: "1", size: 2 * 1024 ** 3 }],
            subtitles: [],
            hasMore: false,
            nextOffset: 1,
        }));
        const detailSubBtn = document.createElement("button");
        detailSubBtn.setAttribute("data-jhs-action", "subtitles");

        try {
            detail.summary.append(detailSubBtn);
            detail.controller.start();
            await vi.waitFor(() => expect(detail.summary.querySelector(".jhs-115-detail-bar")).not.toBeNull());
            expect(detail.summary.querySelector(".jhs-115-detail-bar .jhs-115-badge__sub")).toBeNull();

            detail.controller.match.recordFolderSubtitleState("1", "777", true);
            detail.controller.match.recordCarSubtitleState("1", "KEEP-111", true);
            const detailCallsBefore = detail.offline.searchFilePage.mock.calls.length;
            const detailMatchSpy = vi.spyOn(detail.controller.match, "matchMovie");
            const detailClearSpy = vi.spyOn(detail.controller.match, "clear");
            const detailConfigureSpy = vi.spyOn(detail.controller, "configureMatching");

            detailUploadedRecords = [{ accountId: "1", carNum: "DEF-456", state: "success" }];
            // Empty payload without specific carNum/folderId still safely redraws matched surfaces
            detail.events.emit("subtitle.uploaded");

            await vi.waitFor(() => expect(detail.summary.querySelector(".jhs-115-detail-bar .jhs-115-badge__sub")?.textContent).toBe("字幕"));
            expect(detailSubBtn.querySelector("[data-jhs-115-sub-badge]")?.textContent).toBe("字幕");
            expect(detailClearSpy).not.toHaveBeenCalled();
            expect(detailConfigureSpy).not.toHaveBeenCalled();
            expect(detailMatchSpy).not.toHaveBeenCalled();
            expect(detail.offline.searchFilePage).toHaveBeenCalledTimes(detailCallsBefore);
            expect(detail.controller.match.folderSubtitleCache.get("1:777")).toBe(true);
            expect(detail.controller.match.movieSubtitleCache.get("1:KEEP-111")).toBe(true);
        } finally {
            detail.scope.dispose();
        }
    });
});

describe("115 C1.25 viewport pool, session summary restore, transient brake, and rename pipeline", () => {
    it("defaults concurrency to 6, passes videoOnly according to oneOneFiveSearchScope, and hot-upgrades unmatched video cards on scope change", async () => {
        const list = createController({ route: "list", enabled: true });
        let searchScope = "list-video-detail-all";
        list.settings.snapshot = () => ({
            enable115Match: true,
            oneOneFiveCacheMinutes: 60,
            oneOneFivePlayerMode: "official",
            mobileMode: "off",
            oneOneFiveSearchScope: searchScope,
        });
        list.offline.searchFilePage = vi.fn(async (_p, kw, opts) => {
            if (opts?.mediaType !== "video" && kw === "MISS-102") {
                return { items: [{ name: "MISS-102.mp4", fileId: "f-m102", videoId: "pc-m102", folderId: "10", accountId: "1" }], subtitles: [{ name: "MISS-102.srt", fileId: "s-102", folderId: "10" }], hasMore: false, nextOffset: 1 };
            }
            if (kw === "HIT-101") {
                return { items: [{ name: "HIT-101.mp4", fileId: "f-h101", videoId: "pc-h101", folderId: "10", accountId: "1" }], subtitles: [], hasMore: false, nextOffset: 1 };
            }
            return { items: [], subtitles: [], hasMore: false, nextOffset: 0 };
        });
        list.root.innerHTML = [
            '<div class="item"><div class="video-title"><strong>HIT-101</strong></div></div>',
            '<div class="item"><div class="video-title"><strong>MISS-102</strong></div></div>',
        ].join("");
        const [hitCard, missCard] = [...list.root.children];

        try {
            expect(list.controller.concurrency).toBe(6);
            expect(list.controller.readConcurrency()).toBe(6);
            list.controller.start();
            await vi.waitFor(() => expect(list.controller.observer).not.toBeNull());
            const matchMovieSpy = vi.spyOn(list.controller.match, "matchMovie");
            await list.controller.matchCard(hitCard, list.controller.lifecycleScope);
            await list.controller.matchCard(missCard, list.controller.lifecycleScope);

            expect(matchMovieSpy).toHaveBeenNthCalledWith(1, { carNum: "HIT-101" }, expect.objectContaining({ videoOnly: true }));
            expect(matchMovieSpy).toHaveBeenNthCalledWith(2, { carNum: "MISS-102" }, expect.objectContaining({ videoOnly: true }));
            expect(missCard.querySelector(".jhs-115-badge")).toBeNull();

            const callsBeforeSwitch = list.offline.searchFilePage.mock.calls.length;
            searchScope = "all";
            list.settings.dispatchEvent(new CustomEvent("settings.changed", { detail: { names: ["oneOneFiveSearchScope"] } }));
            await vi.waitFor(() => expect(missCard.querySelector(".jhs-115-badge")).not.toBeNull());
            expect(missCard.querySelector(".jhs-115-badge__sub")?.textContent).toBe("字幕");
            // HIT-101 was already matched so it is not re-queried
            expect(list.offline.searchFilePage.mock.calls.slice(callsBeforeSwitch).every(([, kw]) => kw === "MISS-102")).toBe(true);
            // Switching again does not trigger infinite re-query
            list.settings.dispatchEvent(new CustomEvent("settings.changed", { detail: { names: ["oneOneFiveSearchScope"] } }));
            await new Promise((r) => setTimeout(r, 20));
            expect(list.offline.searchFilePage).toHaveBeenCalledTimes(callsBeforeSwitch + 1);
        } finally {
            list.scope.dispose();
        }

        // Detail page always uses videoOnly: false even under list-video-detail-all
        const detail = createController({ route: "detail", enabled: true, carNum: "DET-100" });
        detail.settings.snapshot = () => ({ enable115Match: true, oneOneFiveSearchScope: "list-video-detail-all", oneOneFiveCacheMinutes: 60 });
        detail.offline.searchFilePage = vi.fn(async () => ({ items: [{ name: "DET-100.mp4", fileId: "d1", videoId: "pd1", folderId: "10" }], hasMore: false, nextOffset: 1 }));
        try {
            const detailSpy = vi.spyOn(detail.controller.match, "matchMovie");
            detail.controller.start();
            await vi.waitFor(() => expect(detail.summary.querySelector(".jhs-115-detail-bar")).not.toBeNull());
            expect(detailSpy).toHaveBeenCalledWith(expect.objectContaining({ carNum: "DET-100" }), expect.objectContaining({ videoOnly: false }));
        } finally {
            detail.scope.dispose();
        }
    });

    it("restores first-frame badges from sessionStorage summary with zero search requests and hydrates on click", async () => {
        let storeRaw = "";
        const sessionStore = {
            origin: "https://javdb.com",
            read: () => storeRaw,
            write: (next) => { storeRaw = next; },
            remove: () => { storeRaw = ""; },
        };
        const h1 = createController({ route: "list", enabled: true });
        h1.controller.match = new OneOneFiveMatchService(h1.offline, { sessionStore });
        h1.offline.searchFilePage = vi.fn(async (_p, kw) => kw === "SES-001"
            ? { items: [{ name: "SES-001-4K-C.mp4", fileId: "f-ses1", videoId: "pc-ses1", folderId: "10", size: 2 * 1024 ** 3 }], subtitles: [{ name: "SES-001.srt", fileId: "s1", folderId: "10" }], hasMore: false, nextOffset: 1 }
            : { items: [], subtitles: [], hasMore: false, nextOffset: 0 });
        await h1.controller.match.matchMovie({ carNum: "SES-001" }, { scope: h1.scope, videoOnly: false });
        await h1.controller.match.matchMovie({ carNum: "SES-002" }, { scope: h1.scope, videoOnly: true });
        h1.scope.dispose();
        expect(storeRaw).toContain("SES-001");

        // Simulate F5 reload with a fresh controller sharing the same sessionStore
        const h2 = createController({ route: "list", enabled: true });
        h2.controller.match = new OneOneFiveMatchService(h2.offline, { sessionStore });
        h2.offline.searchFilePage = vi.fn(async (_p, kw) => ({
            items: [{ name: `${kw}-4K-C.mp4`, fileId: `fresh-${kw}`, videoId: `pc-${kw}`, folderId: "10", size: 2 * 1024 ** 3 }],
            hasMore: false,
            nextOffset: 1,
        }));
        h2.root.innerHTML = [
            '<div class="item"><div class="video-title"><strong>SES-001</strong></div></div>',
            '<div class="item"><div class="video-title"><strong>SES-002</strong></div></div>',
        ].join("");
        const [card1, card2] = [...h2.root.children];

        try {
            h2.controller.start();
            await vi.waitFor(() => expect(card1.querySelector(".jhs-card-match-slot .jhs-115-badge")).not.toBeNull());
            expect(h2.offline.searchFilePage).not.toHaveBeenCalled();
            expect(card1.querySelector(".jhs-115-badge__tag")?.textContent).toBe("C");
            expect(card1.querySelector(".jhs-115-badge__sub")?.textContent).toBe("字幕");
            expect(card2.querySelector(".jhs-115-badge")).toBeNull();

            // Right-click hydrates full matches with videoOnly: false and opens chooser seamlessly
            card1.querySelector(".jhs-115-badge").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());
            expect(h2.offline.searchFilePage).toHaveBeenCalledTimes(1);
            expect(document.querySelector(".jhs-115-chooser .jhs-115-match-filename")?.textContent).toBe("SES-001-4K-C.mp4");
        } finally {
            h2.scope.dispose();
        }
    });

    it("schedules viewport cards ahead of offscreen downloaded cards, bounds total concurrency, deduplicates uploaded subtitles, and batches DOM in rAF", async () => {
        const h = createController({ route: "list", enabled: true });
        h.settings.snapshot = () => ({ enable115Match: true, oneOneFiveConcurrency: 2, oneOneFiveCacheMinutes: 60 });
        const quickMenu = document.createElement("div");
        quickMenu.className = "jhs-quick-filter__menu";
        document.body.append(quickMenu);
        const bodyObsSpy = vi.spyOn(window.MutationObserver.prototype, "observe");
        h.controller.state = {
            getCarMap: vi.fn(async () => new Map([
                ["OFF-101", { carNum: "OFF-101", stateFlags: { downloaded: true } }],
                ["VIS-102", { carNum: "VIS-102", stateFlags: { downloaded: true } }],
            ])),
        };
        const subRecords = vi.fn(async () => [{ accountId: "1", carNum: "VIS-103", state: "success" }]);
        h.controller.subtitleUpload = { records: subRecords };

        let activeCalls = 0;
        let maxActiveCalls = 0;
        const callOrder = [];
        const resolvers = new Map();
        h.offline.searchFilePage = vi.fn((_p, kw) => {
            callOrder.push(kw);
            activeCalls += 1;
            maxActiveCalls = Math.max(maxActiveCalls, activeCalls);
            return new Promise((resolve) => {
                resolvers.set(kw, () => {
                    activeCalls -= 1;
                    resolve({ items: [{ name: `${kw}.mp4`, fileId: `f-${kw}`, videoId: `pc-${kw}`, folderId: "10" }], hasMore: false, nextOffset: 1 });
                });
            });
        });

        h.root.innerHTML = [
            '<div class="item"><div class="video-title"><strong>OFF-101</strong></div></div>',
            '<div class="item"><div class="video-title"><strong>VIS-103</strong></div></div>',
            '<div class="item"><div class="video-title"><strong>VIS-102</strong></div></div>',
            '<div class="item"><div class="video-title"><strong>OFF-104</strong></div></div>',
        ].join("");
        const [offDown, visNormal, visDown, offNormal] = [...h.root.children];
        offDown.getBoundingClientRect = () => ({ top: 2000, bottom: 2200, left: 0, right: 200, width: 200, height: 200 });
        offNormal.getBoundingClientRect = () => ({ top: 2400, bottom: 2600, left: 0, right: 200, width: 200, height: 200 });
        visNormal.getBoundingClientRect = () => ({ top: 100, bottom: 300, left: 0, right: 200, width: 200, height: 200 });
        visDown.getBoundingClientRect = () => ({ top: 120, bottom: 320, left: 220, right: 420, width: 200, height: 200 });

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.controller.observer).not.toBeNull());
            // Narrowed MO: quick-filter menu itself is observed directly instead of re-observing document.body
            expect(bodyObsSpy).toHaveBeenCalledWith(quickMenu, expect.any(Object));
            expect(bodyObsSpy.mock.calls.filter(([target]) => target === document.body)).toHaveLength(1);

            h.controller.observer.callback([offDown, visNormal, visDown, offNormal].map(target => ({ target, isIntersecting: true })));
            await vi.waitFor(() => expect(callOrder).toHaveLength(2));
            // True viewport cards come before offscreen downloaded; within viewport, downloaded comes before normal
            expect(callOrder).toEqual(["VIS-102", "VIS-103"]);
            expect(maxActiveCalls).toBeLessThanOrEqual(2);

            resolvers.get("VIS-102")();
            resolvers.get("VIS-103")();
            await vi.waitFor(() => expect(callOrder).toHaveLength(4));
            expect(callOrder.slice(2)).toEqual(["OFF-101", "OFF-104"]);
            resolvers.get("OFF-101")();
            resolvers.get("OFF-104")();

            await vi.waitFor(() => expect(offNormal.querySelector(".jhs-115-badge")).not.toBeNull());
            // Singleflight deduplication for uploaded subtitles
            expect(subRecords).toHaveBeenCalledTimes(1);
            expect(visNormal.querySelector(".jhs-115-badge__sub")?.textContent).toBe("字幕");
        } finally {
            bodyObsSpy.mockRestore();
            h.scope.dispose();
            quickMenu.remove();
        }
    });

    it("brakes remaining queued cards without avalanche error badges on transient errors and resumes via toast action", async () => {
        const h = createController({ route: "list", enabled: true });
        h.settings.snapshot = () => ({ enable115Match: true, oneOneFiveConcurrency: 1, oneOneFiveCacheMinutes: 60 });
        const toastContent = document.createElement("span");
        toastContent.className = "jhs-toast__content";
        const toastElement = document.createElement("div");
        toastElement.append(toastContent);
        const toastClose = vi.fn();
        h.notifications.info.mockImplementation(() => ({ toastElement, closeShow: toastClose }));

        let trip = true;
        h.offline.searchFilePage = vi.fn(async (_p, kw) => {
            if (trip) throw Object.assign(new Error("429 too fast"), { code: "RATE_LIMITED" });
            return { items: [{ name: `${kw}.mp4`, fileId: `f-${kw}`, videoId: `pc-${kw}`, folderId: "10" }], hasMore: false, nextOffset: 1 };
        });

        h.root.innerHTML = [
            '<div class="item"><div class="video-title"><strong>BRK-1</strong></div></div>',
            '<div class="item"><div class="video-title"><strong>BRK-2</strong></div></div>',
            '<div class="item"><div class="video-title"><strong>BRK-3</strong></div></div>',
        ].join("");
        const cards = [...h.root.children];

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.controller.observer).not.toBeNull());
            h.controller.observer.callback(cards.map(target => ({ target, isIntersecting: true })));

            await vi.waitFor(() => expect(h.controller.match.isTransientPaused()).toBe(true));
            await vi.waitFor(() => expect(cards[0].getAttribute("data-jhs115-state")).toBe("failed"));
            // Only the failed card gets error retry; queued cards stay clean without error badges or auth prompts
            expect(h.offline.searchFilePage).toHaveBeenCalledTimes(1);
            expect(cards[1].querySelector(".jhs-115-badge--error")).toBeNull();
            expect(cards[2].querySelector(".jhs-115-badge--error")).toBeNull();
            expect(h.notifications.error).not.toHaveBeenCalled();
            expect(h.notifications.info).toHaveBeenCalledTimes(1);

            const resumeBtn = toastContent.querySelector("button");
            expect(resumeBtn?.textContent).toBe("恢复检查");
            trip = false;
            resumeBtn.click();

            await vi.waitFor(() => expect(cards.every(c => c.getAttribute("data-jhs115-state") === "matched")).toBe(true));
            expect(toastClose).toHaveBeenCalledTimes(1);
            expect(h.controller.match.isTransientPaused()).toBe(false);
        } finally {
            h.scope.dispose();
        }
    });

    it("fixes full rename pipeline: filters placeholder title, carries list/FC2 context, avoids duplicate listDirectory, guards running batch dialog, checks conflicts and single-rename validation", async () => {
        // 1. Single rename view Enter key, empty/illegal char validation, and missing accountId check
        const singleConfirm = vi.fn();
        const singleCancel = vi.fn();
        const noAccountView = create115SingleRenameView({
            document,
            match: { name: "ABC-123.mp4", fileId: "f1" },
            suggestedName: "ABC-123.mp4",
            siblings: { all: [] },
            onCancel: singleCancel,
            onConfirm: singleConfirm,
        });
        document.body.append(noAccountView.root);
        noAccountView.confirmBtn.click();
        expect(noAccountView.errorEl.textContent).toBe("请重新匹配以确认账号");
        expect(singleConfirm).not.toHaveBeenCalled();
        noAccountView.root.remove();

        const validView = create115SingleRenameView({
            document,
            match: { name: "ABC-123.mp4", fileId: "f1", accountId: "1" },
            suggestedName: "ABC-123.mp4",
            siblings: { all: [] },
            onCancel: singleCancel,
            onConfirm: singleConfirm,
        });
        document.body.append(validView.root);
        const parentKeySpy = vi.fn();
        document.body.addEventListener("keydown", parentKeySpy);
        validView.input.value = "bad/name.mp4";
        validView.input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        expect(parentKeySpy).not.toHaveBeenCalled();
        expect(validView.errorEl.hidden).toBe(false);
        expect(document.activeElement).toBe(validView.input);
        expect(singleConfirm).not.toHaveBeenCalled();
        validView.input.value = "   ";
        validView.confirmBtn.click();
        expect(validView.errorEl.textContent).toBe("文件名不能为空");
        validView.input.value = "ABC-123-GOOD.mp4";
        validView.input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        expect(singleConfirm).toHaveBeenCalledWith("ABC-123-GOOD.mp4");
        document.body.removeEventListener("keydown", parentKeySpy);
        validView.root.remove();

        // 2. Rename preview conflict detection
        const preview = create115RenamePreview({
            document,
            records: [
                { fileId: "1", accountId: "1", name: "a.mp4", nextName: "ABC-123.mp4" },
                { fileId: "2", accountId: "1", name: "b.mp4", nextName: "ABC-123.mp4" },
            ],
        });
        expect(preview.submit.disabled).toBe(true);
        expect(preview.progress.textContent).toContain("存在重名冲突");
        preview.entries[1].checkbox.checked = false;
        preview.entries[1].checkbox.dispatchEvent(new Event("change", { bubbles: true }));
        expect(preview.submit.disabled).toBe(false);

        // 3. FC2 placeholder "无标题" filtering and list card movieMeta retention + zero duplicate listDirectory + failedSiblings warning
        const list = createController({ route: "list", enabled: true });
        list.settings.snapshot = () => ({
            enable115Match: true,
            oneOneFiveRenameTemplate: "${code} ${title} ${actors}${suffix}",
            oneOneFiveCacheMinutes: 60,
        });
        list.offline.searchFilePage = vi.fn(async () => ({
            items: [
                { name: "ABC-123 raw.mp4", fileId: "v1", videoId: "pc1", folderId: "10", accountId: "1", size: 2 * 1024 ** 3 },
                { name: "ABC-123 raw-CD2.mp4", fileId: "v2", videoId: "pc2", folderId: "10", accountId: "1", size: 1024 ** 3 },
            ],
            hasMore: false,
            nextOffset: 2,
        }));
        list.offline.listDirectory = vi.fn(async () => ({
            items: [
                { fileId: "v1", name: "ABC-123 raw.mp4", isFolder: false },
                { fileId: "s1", name: "ABC-123 raw.srt", isFolder: false },
            ],
            hasMore: false,
        }));
        list.offline.renameFile = vi.fn(async (_p, fileId) => {
            if (fileId === "s1") throw new Error("sibling busy");
            return { success: true };
        });

        list.root.innerHTML = [
            '<div class="item"><a title="List Title" href="/v/abc123"><div class="video-title"><strong>ABC-123</strong> List Title</div></a><div class="tags"><a href="/actors/a1">ActorOne</a></div></div>',
            '<div class="item"><a title="List Title" href="/v/abc123-2"><div class="video-title"><strong>ABC-123</strong> List Title</div></a></div>',
        ].join("");
        const [card1, card2] = [...list.root.children];

        try {
            list.controller.start();
            await vi.waitFor(() => expect(list.controller.observer).not.toBeNull());
            await list.controller.matchCard(card1, list.controller.lifecycleScope);
            await list.controller.matchCard(card2, list.controller.lifecycleScope);

            // Verify FC2 workspace "无标题" filtering
            const fc2 = document.createElement("div");
            fc2.className = "jhs-fc2-workspace";
            fc2.innerHTML = '<div class="jhs-fc2-title"><strong class="current-title">无标题</strong></div><span class="jhs-fc2-actor">Fc2Actor</span><button class="btn"></button>';
            expect(list.controller.getRenameOptions(fc2.querySelector(".btn"))).toEqual({
                template: "${code} ${title} ${actors}${suffix}",
                title: "",
                actors: "Fc2Actor",
            });

            // Open chooser from card1 badge -> retains card1 title & actors, single rename skips 2nd listDirectory & alerts failedSiblings
            card1.querySelector(".jhs-115-badge").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());
            document.querySelector(".jhs-115-chooser__rename").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser-rename")).not.toBeNull());
            const input = document.querySelector(".jhs-115-chooser-rename input");
            expect(input.value).toBe("ABC-123 List Title ActorOne.mp4");
            document.querySelector(".jhs-115-chooser-rename .jhs-btn--primary").click();

            await vi.waitFor(() => expect(list.notifications.error).toHaveBeenCalledWith(expect.stringContaining("同名字幕/封面改名失败")));
            // listDirectory was only called once before the single rename dialog opened
            expect(list.offline.listDirectory).toHaveBeenCalledTimes(1);
            // Cross-view sync: card2 badge tooltip reflects updated filename
            expect(card2.querySelector(".jhs-115-badge")?.title).toContain("ABC-123 List Title ActorOne.mp4");

            // Batch rename preview blocks cancel() while running and uses localized cache update in renameWithPreview
            let releaseBatch;
            list.offline.renameFile.mockImplementationOnce(() => new Promise((r) => { releaseBatch = r; }));
            document.querySelector(".jhs-115-chooser__toolbar button:nth-child(3)").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-rename-preview")).not.toBeNull());
            const batchOpts = list.dialog.open.mock.calls.at(-1)[0];
            expect(batchOpts.cancel()).toBeUndefined();
            document.querySelector(".jhs-115-rename-preview .jhs-btn--primary").click();
            await vi.waitFor(() => expect(typeof releaseBatch).toBe("function"));
            expect(batchOpts.cancel()).toBe(false);
            releaseBatch({ success: true });
            await vi.waitFor(() => expect(batchOpts.cancel()).toBeUndefined());

            // renameWithPreview does not call match.clear()
            const clearSpy = vi.spyOn(list.controller.match, "clear");
            const btn = document.createElement("button");
            const row = document.createElement("div");
            row.append(btn);
            document.body.append(row);
            list.offline.renameFile.mockResolvedValue({ success: true });
            list.controller.renameWithPreview(btn, { fileId: "v2", accountId: "1", name: "ABC-123 raw.mp4" }, "ABC-123", list.controller.lifecycleScope);
            await vi.waitFor(() => expect(list.notifications.ok).toHaveBeenCalledWith("已重命名"));
            expect(clearSpy).not.toHaveBeenCalled();
        } finally {
            list.scope.dispose();
        }
    });

    it("clamps concurrency 1-10, keeps enable115Match:false zero-request with session summary, deduplicates summary playback, and continues incomplete list cards with videoOnly:false", async () => {
        let storeRaw = "";
        const sessionStore = {
            origin: "https://javdb.com",
            read: () => storeRaw,
            write: (next) => { storeRaw = next; },
            remove: () => { storeRaw = ""; },
        };
        const h1 = createController({ route: "list", enabled: true });
        h1.controller.match = new OneOneFiveMatchService(h1.offline, { sessionStore });
        h1.offline.searchFilePage = vi.fn(async () => ({
            items: [{ name: "SES-009.mp4", fileId: "f-s9", videoId: "pc-s9", folderId: "10", size: 1024 ** 3 }],
            hasMore: false,
            nextOffset: 1,
        }));
        await h1.controller.match.matchMovie({ carNum: "SES-009" }, { scope: h1.scope, videoOnly: true });
        h1.scope.dispose();

        // Disabled mode keeps zero requests, zero account resolution, and zero slots even when sessionStorage holds summaries
        const hOff = createController({ route: "list", enabled: false });
        hOff.controller.match = new OneOneFiveMatchService(hOff.offline, { sessionStore });
        hOff.settings.snapshot = () => ({ enable115Match: false, oneOneFiveConcurrency: 0 });
        expect(hOff.controller.readConcurrency()).toBe(6);
        hOff.settings.snapshot = () => ({ enable115Match: false, oneOneFiveConcurrency: 99 });
        expect(hOff.controller.readConcurrency()).toBe(10);
        hOff.root.innerHTML = '<div class="item"><div class="video-title"><strong>SES-009</strong></div></div>';
        try {
            hOff.controller.start();
            await new Promise((r) => setTimeout(r, 20));
            expect(hOff.offline.getAccountIdentity).not.toHaveBeenCalled();
            expect(hOff.offline.searchFiles).not.toHaveBeenCalled();
            expect(hOff.root.querySelector(".jhs-card-match-slot")).toBeNull();
        } finally {
            hOff.scope.dispose();
        }

        // Enabled summary card: rapid double click triggers only one videoOnly:false hydration and opens playback once
        const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
        const h2 = createController({ route: "list", enabled: true });
        h2.controller.match = new OneOneFiveMatchService(h2.offline, { sessionStore });
        let releaseHydrate;
        h2.offline.searchFilePage = vi.fn((_p, kw, opts) => new Promise((resolve) => {
            releaseHydrate = () => resolve({
                items: [{ name: `${kw}.mp4`, fileId: "f-s9", videoId: "pc-s9", folderId: "10", size: 1024 ** 3 }],
                hasMore: false,
                nextOffset: 1,
                mediaTypeSeen: opts?.mediaType || "all",
            });
        }));
        h2.root.innerHTML = '<div class="item"><div class="video-title"><strong>SES-009</strong></div></div>';
        try {
            h2.controller.start();
            const badge = await vi.waitFor(() => {
                const el = h2.root.querySelector(".jhs-card-match-slot .jhs-115-badge");
                expect(el).not.toBeNull();
                return el;
            });
            badge.click();
            badge.click();
            await vi.waitFor(() => expect(typeof releaseHydrate).toBe("function"));
            expect(h2.offline.searchFilePage).toHaveBeenCalledTimes(1);
            expect(h2.offline.searchFilePage.mock.calls[0][2]?.mediaType).toBeUndefined();
            releaseHydrate();
            await vi.waitFor(() => expect(openSpy).toHaveBeenCalledTimes(1));
        } finally {
            openSpy.mockRestore();
            h2.scope.dispose();
        }

        // List card incomplete continuation drops video cursor and continues with videoOnly:false
        const hCont = createController({ route: "list", enabled: true });
        hCont.settings.snapshot = () => ({ enable115Match: true, oneOneFiveSearchScope: "list-video-detail-all", oneOneFiveCacheMinutes: 60 });
        hCont.controller.match = {
            matchMovie: vi.fn()
                .mockResolvedValueOnce({ matches: [], complete: false, continuation: { mode: "video", offset: 100 } })
                .mockResolvedValueOnce({ matches: [{ name: "CONT-1.mp4", fileId: "fc1", videoId: "pc1", folderId: "10" }], complete: true, continuation: null }),
            hasActiveOfflineTask: () => false,
            hasSessionExternalSubtitle: () => false,
            isAuthPaused: () => false,
            isTransientPaused: () => false,
        };
        hCont.root.innerHTML = '<div class="item"><div class="video-title"><strong>CONT-1</strong></div></div>';
        try {
            hCont.controller.start();
            await vi.waitFor(() => expect(hCont.controller.observer).not.toBeNull());
            await hCont.controller.matchCard(hCont.root.firstElementChild, hCont.controller.lifecycleScope);
            const moreBtn = hCont.root.querySelector('[data-jhs-115-status="incomplete"]');
            expect(moreBtn).not.toBeNull();
            moreBtn.click();
            await vi.waitFor(() => expect(hCont.root.querySelector('[data-jhs-115-status="matched"]')).not.toBeNull());
            expect(hCont.controller.match.matchMovie).toHaveBeenNthCalledWith(2, { carNum: "CONT-1" }, expect.objectContaining({ videoOnly: false, continuation: null }));
        } finally {
            hCont.scope.dispose();
        }
    });

    it("batches rAF slot updates into one visibility event, cancels pending rAF on stopMatching, narrows body MO once host mounts, and keeps subtitle refresh singleflight safe", async () => {
        const h = createController({ route: "list", enabled: true });
        h.settings.snapshot = () => ({ enable115Match: true, oneOneFiveConcurrency: 4, oneOneFiveCacheMinutes: 60 });
        let releaseSubs;
        h.controller.subtitleUpload = {
            records: vi.fn(() => new Promise((resolve) => {
                releaseSubs = () => resolve([{ accountId: "1", carNum: "RAF-1", state: "success" }]);
            })),
        };
        const rafQueue = [];
        const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
            rafQueue.push(cb);
            return rafQueue.length;
        });
        const cancelRafSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
        const obsSpy = vi.spyOn(window.MutationObserver.prototype, "observe");
        const discSpy = vi.spyOn(window.MutationObserver.prototype, "disconnect");
        const visEvents = [];
        const onVis = () => visEvents.push(1);
        document.addEventListener("jhs-card-visibility-changed", onVis);

        h.root.innerHTML = [
            '<div class="item"><div class="video-title"><strong>RAF-1</strong></div></div>',
            '<div class="item"><div class="video-title"><strong>RAF-2</strong></div></div>',
        ].join("");
        const cards = [...h.root.children];
        const searchResolvers = [];
        h.offline.searchFilePage = vi.fn((_p, kw) => new Promise((resolve) => {
            searchResolvers.push(() => resolve({
                items: [{ name: `${kw}.mp4`, fileId: `f-${kw}`, videoId: `p-${kw}`, folderId: "10" }],
                hasMore: false,
                nextOffset: 1,
            }));
        }));

        let quickMenu = null;
        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.controller.observer).not.toBeNull());
            // Initially filter host does not exist -> body observer attached
            expect(obsSpy).toHaveBeenCalledWith(document.body, expect.any(Object));
            // Insert quick-filter menu -> body observer disconnects and re-attaches narrowed to quickMenu
            quickMenu = document.createElement("div");
            quickMenu.className = "jhs-quick-filter__menu";
            document.body.append(quickMenu);
            await vi.waitFor(() => expect(obsSpy).toHaveBeenCalledWith(quickMenu, expect.any(Object)));
            expect(discSpy).toHaveBeenCalled();

            // Singleflight uploaded subtitle refresh survives small caller scope disposal
            const smallScope = new LifecycleScope("small");
            const sharedScope = new LifecycleScope("shared");
            const p1 = h.controller.refreshUploadedSubtitles(smallScope, "1");
            const p2 = h.controller.refreshUploadedSubtitles(sharedScope, "1");
            smallScope.dispose();
            await vi.waitFor(() => expect(typeof releaseSubs).toBe("function"));
            releaseSubs();
            await Promise.all([p1, p2]);
            expect(h.controller.subtitleUpload.records).toHaveBeenCalledTimes(1);
            expect(h.controller.uploadedSubtitleCarNums.has("RAF-1")).toBe(true);
            sharedScope.dispose();

            // Switch to "matched" filter so both finishing cards change visibility, then flush one rAF
            document.querySelector('[data-115-filter="matched"]').click();
            expect(h.controller.filter).toBe("matched");
            expect(cards.map((c) => c.hasAttribute("data-jhs-115-filtered"))).toEqual([true, true]);
            await vi.waitFor(() => expect(searchResolvers).toHaveLength(2));
            visEvents.length = 0;
            rafQueue.length = 0;
            for (const done of searchResolvers.splice(0)) done();
            await vi.waitFor(() => expect(h.controller.pendingSlotUpdates.size).toBe(2));
            expect(rafQueue).toHaveLength(1);
            rafQueue.shift()(16);
            expect(visEvents).toHaveLength(1);
            expect(cards.every((c) => !c.hasAttribute("data-jhs-115-filtered"))).toBe(true);

            // Pending rAF handle is cancelled immediately by stopMatching
            h.controller.queueSlotUpdate(cards[0], h.controller.lifecycleScope, true);
            expect(h.controller.domFlushHandle).not.toBeNull();
            h.controller.stopMatching();
            expect(cancelRafSpy).toHaveBeenCalled();
            expect(h.controller.domFlushHandle).toBeNull();
        } finally {
            document.removeEventListener("jhs-card-visibility-changed", onVis);
            rafSpy.mockRestore();
            cancelRafSpy.mockRestore();
            obsSpy.mockRestore();
            discSpy.mockRestore();
            quickMenu?.remove();
            h.scope.dispose();
        }
    });

    it("trips transient pause on 2 consecutive PARSE_ERRORs without auth warning, keeps NETWORK_ERROR red retry, and resumes via filter status button when toastElement is missing", async () => {
        const h = createController({ route: "list", enabled: true });
        h.settings.snapshot = () => ({ enable115Match: true, oneOneFiveConcurrency: 1, oneOneFiveCacheMinutes: 60 });
        // Simulate upstream notifications.info returning undefined (missing toastElement)
        h.notifications.info.mockReturnValue(undefined);

        let mode = "parse";
        h.offline.searchFilePage = vi.fn(async (_p, kw) => {
            if (mode === "parse") throw Object.assign(new Error("invalid json"), { code: "PARSE_ERROR" });
            if (mode === "net") throw Object.assign(new Error("timeout"), { code: "NETWORK_ERROR" });
            return { items: [{ name: `${kw}.mp4`, fileId: `f-${kw}`, videoId: `p-${kw}`, folderId: "10" }], hasMore: false, nextOffset: 1 };
        });

        h.root.innerHTML = [
            '<div class="item"><div class="video-title"><strong>PRS-1</strong></div></div>',
            '<div class="item"><div class="video-title"><strong>PRS-2</strong></div></div>',
            '<div class="item"><div class="video-title"><strong>PRS-3</strong></div></div>',
        ].join("");
        const cards = [...h.root.children];

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.controller.observer).not.toBeNull());
            h.controller.observer.callback(cards.map((target) => ({ target, isIntersecting: true })));

            await vi.waitFor(() => expect(h.controller.match.isTransientPaused()).toBe(true));
            expect(h.offline.searchFilePage).toHaveBeenCalledTimes(2);
            expect(cards[0].getAttribute("data-jhs115-state")).toBe("failed");
            expect(cards[1].getAttribute("data-jhs115-state")).toBe("failed");
            expect(cards[2].querySelector(".jhs-115-badge--error")).toBeNull();
            expect(h.notifications.error).not.toHaveBeenCalled();

            const statusBtn = document.querySelector(".jhs-115-filter__status button");
            expect(statusBtn?.textContent).toBe("恢复检查");
            mode = "ok";
            statusBtn.click();
            await vi.waitFor(() => expect(cards.every((c) => c.getAttribute("data-jhs115-state") === "matched")).toBe(true));
            expect(h.controller.match.isTransientPaused()).toBe(false);

            // Ordinary NETWORK_ERROR still shows red retry badge without tripping transient pause
            const netCard = document.createElement("div");
            netCard.className = "item";
            netCard.innerHTML = '<div class="video-title"><strong>NET-1</strong></div>';
            h.root.append(netCard);
            mode = "net";
            await h.controller.matchCard(netCard, h.controller.lifecycleScope);
            expect(netCard.querySelector(".jhs-115-badge--error")?.textContent).toBe("失败·重试");
            expect(h.controller.match.isTransientPaused()).toBe(false);
        } finally {
            h.scope.dispose();
        }
    });

    it("syncs batch rename partial failure, canShadeClose guard, currentMatches, twin card slots, and sessionStorage summary", async () => {
        let storeRaw = "";
        const sessionStore = {
            origin: "https://javdb.com",
            read: () => storeRaw,
            write: (next) => { storeRaw = next; },
            remove: () => { storeRaw = ""; },
        };
        const h = createController({ route: "list", enabled: true });
        h.controller.match = new OneOneFiveMatchService(h.offline, { sessionStore });
        h.settings.snapshot = () => ({
            enable115Match: true,
            oneOneFiveRenameTemplate: "${code} ${title}${suffix}",
            oneOneFiveCacheMinutes: 60,
        });
        h.offline.searchFilePage = vi.fn(async () => ({
            items: [
                { name: "BAT-100 raw.mp4", fileId: "b1", videoId: "pb1", folderId: "10", accountId: "1", size: 2 * 1024 ** 3 },
                { name: "BAT-100 alt-CD2.mp4", fileId: "b2", videoId: "pb2", folderId: "10", accountId: "1", size: 1024 ** 3 },
            ],
            hasMore: false,
            nextOffset: 2,
        }));
        h.offline.listDirectory = vi.fn(async () => ({
            items: [
                { fileId: "b1", name: "BAT-100 raw.mp4", isFolder: false },
                { fileId: "bs1", name: "BAT-100 raw.srt", isFolder: false },
            ],
            hasMore: false,
        }));
        let releaseRename;
        h.offline.renameFile = vi.fn((_p, fileId) => {
            if (fileId === "b1") return new Promise((r) => { releaseRename = () => r({ success: true }); });
            if (fileId === "bs1") return Promise.reject(new Error("sub locked"));
            return Promise.resolve({ success: true });
        });
        h.root.innerHTML = [
            '<div class="item"><a title="New Title" href="/v/bat1"><div class="video-title"><strong>BAT-100</strong> New Title</div></a></div>',
            '<div class="item"><a title="New Title" href="/v/bat2"><div class="video-title"><strong>BAT-100</strong> New Title</div></a></div>',
        ].join("");
        const [card1, card2] = [...h.root.children];

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.controller.observer).not.toBeNull());
            await h.controller.matchCard(card1, h.controller.lifecycleScope);
            await h.controller.matchCard(card2, h.controller.lifecycleScope);

            card1.querySelector(".jhs-115-badge").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());
            document.querySelector(".jhs-115-chooser__toolbar button:nth-child(3)").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-rename-preview")).not.toBeNull());
            const batchOpts = h.dialog.open.mock.calls.at(-1)[0];
            expect(batchOpts.ui.canShadeClose()).toBe(true);

            document.querySelector(".jhs-115-rename-preview .jhs-btn--primary").click();
            await vi.waitFor(() => expect(typeof releaseRename).toBe("function"));
            expect(batchOpts.ui.canShadeClose()).toBe(false);
            releaseRename();

            const previewRoot = document.querySelector(".jhs-115-rename-preview");
            await vi.waitFor(() => expect(previewRoot.textContent).toContain("关联字幕/封面失败"));
            expect(batchOpts.ui.canShadeClose()).toBe(true);
            expect(previewRoot.querySelector(".jhs-115-rename-preview__row.is-partial-error")).not.toBeNull();
            expect([...document.querySelectorAll(".jhs-115-chooser .jhs-115-match-filename")].map((n) => n.textContent)).toEqual([
                "BAT-100 New Title.mp4",
                "BAT-100 New Title-CD2.mp4",
            ]);
            expect(card1.querySelector(".jhs-115-badge")?.title).toContain("BAT-100 New Title.mp4");
            expect(card2.querySelector(".jhs-115-badge")?.title).toContain("BAT-100 New Title.mp4");
            expect(h.controller.match.readSessionBadgeSummary("BAT-100", { accountId: "1" })?.status).toBe("matched");
        } finally {
            h.scope.dispose();
        }
    });
});

describe("115 ${titlezh} three-tier resolution and 3 rename entrypoints", () => {
    it("reads rendered .translated-title while ignoring loading/error placeholders, hits peekCached, and falls back to on-demand translate", async () => {
        const translation = {
            peekCached: vi.fn(async () => null),
            translate: vi.fn(async () => "ABC-123 中文实况译文"),
        };
        const h = createController({ enabled: true, route: "detail", carNum: "ABC-123", translation });
        h.settings.snapshot = () => ({
            enable115Match: true,
            oneOneFiveRenameTemplate: "${code} ${titlezh}${suffix}",
        });
        h.host.readMovieInfo = () => ({ title: "ABC-123 日本語のタイトル", actress: "Actor" });
        const trigger = document.createElement("button");
        h.summary.append(trigger);

        try {
            // 1) Valid .translated-title in detail DOM skips peekCached and translate
            const titleEl = document.createElement("h2");
            titleEl.textContent = "ABC-123 日本語のタイトル";
            const translatedEl = document.createElement("div");
            translatedEl.className = "translated-title";
            translatedEl.textContent = "页面已渲染中文标题";
            h.summary.append(titleEl, translatedEl);

            const fromPage = await h.controller.resolveRenameOptions(trigger, { carNum: "ABC-123", scope: h.scope });
            expect(fromPage).toEqual({ template: "${code} ${titlezh}${suffix}", title: "ABC-123 日本語のタイトル", actors: "Actor", titleZh: "页面已渲染中文标题" });
            expect(preview115Rename("abc-123-C.mp4", "ABC-123", fromPage)).toBe("ABC-123 页面已渲染中文标题-C.mp4");
            expect(translation.peekCached).not.toHaveBeenCalled();
            expect(translation.translate).not.toHaveBeenCalled();

            // 2) Ignores "翻译中…" and .is-error -> hits peekCached
            translatedEl.textContent = "翻译中…";
            translation.peekCached.mockResolvedValueOnce("缓存命中译文");
            const fromCache = await h.controller.resolveRenameOptions(trigger, { carNum: "ABC-123", scope: h.scope });
            expect(fromCache.titleZh).toBe("缓存命中译文");
            expect(translation.peekCached).toHaveBeenCalledWith("ABC-123 日本語のタイトル", expect.objectContaining({
                sourceLanguage: "ja",
                targetLanguage: "zh-CN",
                cacheAlias: "ABC-123",
            }));
            expect(translation.translate).not.toHaveBeenCalled();

            // 3) .is-error and cache miss -> triggers on-demand translate with child scope
            translatedEl.className = "translated-title is-error";
            translatedEl.textContent = "翻译失败，请重试";
            translation.peekCached.mockResolvedValueOnce(null);
            const fromTranslate = await h.controller.resolveRenameOptions(trigger, { carNum: "ABC-123", scope: h.scope });
            expect(fromTranslate.titleZh).toBe("ABC-123 中文实况译文");
            expect(translation.translate).toHaveBeenCalledWith("ABC-123 日本語のタイトル", expect.objectContaining({
                sourceLanguage: "ja",
                targetLanguage: "zh-CN",
                cacheAlias: "ABC-123",
            }));
            expect(preview115Rename("abc-123-C.mp4", "ABC-123", fromTranslate)).toBe("ABC-123 中文实况译文-C.mp4");
        } finally {
            h.scope.dispose();
        }
    });

    it("skips translation for pure Chinese titles, still translates mixed kana titles, and falls back to ${title} on 5s timeout with late rejection", async () => {
        vi.useFakeTimers();
        let rejectLate;
        const translation = {
            peekCached: vi.fn(async () => null),
            translate: vi.fn(() => new Promise((_, reject) => { rejectLate = reject; })),
        };
        const h = createController({ enabled: true, route: "detail", carNum: "CHN-001", translation });
        h.settings.snapshot = () => ({
            enable115Match: true,
            oneOneFiveRenameTemplate: "${code} ${titlezh}",
        });
        const trigger = document.createElement("button");
        h.summary.append(trigger);

        try {
            // Pure Chinese title skips peekCached and translate
            h.host.readMovieInfo = () => ({ title: "CHN-001 纯中文标题无需翻译", actress: "" });
            const pureZh = await h.controller.resolveRenameOptions(trigger, { carNum: "CHN-001", scope: h.scope });
            expect(pureZh.titleZh).toBe("CHN-001 纯中文标题无需翻译");
            expect(translation.peekCached).not.toHaveBeenCalled();
            expect(translation.translate).not.toHaveBeenCalled();
            expect(preview115Rename("chn-001.mp4", "CHN-001", pureZh)).toBe("CHN-001 纯中文标题无需翻译.mp4");

            // Mixed kana + kanji title triggers translate and falls back to ${title} on 5s timeout
            h.host.readMovieInfo = () => ({ title: "CHN-001 漢字とひらがな", actress: "" });
            const pending = h.controller.resolveRenameOptions(trigger, { carNum: "CHN-001", scope: h.scope });
            await vi.advanceTimersByTimeAsync(5000);
            const timedOut = await pending;
            expect(translation.translate).toHaveBeenCalledTimes(1);
            expect(timedOut.titleZh).toBeUndefined();
            expect(preview115Rename("chn-001.mp4", "CHN-001", timedOut)).toBe("CHN-001 漢字とひらがな.mp4");

            // Late rejection after timeout must be safely swallowed without UnhandledRejection
            rejectLate(new Error("late network failure"));
            await Promise.resolve();
        } finally {
            vi.useRealTimers();
            h.scope.dispose();
        }
    });

    it("preserves original ${title} via data-jhs-original-title and only trusts list-card translation when data-jhs-translation-key is set", async () => {
        const translation = { peekCached: vi.fn(async () => null), translate: vi.fn(async () => "兜底译文") };
        const h = createController({ enabled: true, route: "list", translation });
        h.settings.snapshot = () => ({
            enable115Match: true,
            oneOneFiveRenameTemplate: "${code} ${title} | ${titlezh}",
        });

        h.root.innerHTML = [
            '<div class="item" data-jhs-original-title="元のタイトルA" data-jhs-translation-key="LST-001"><a title="中文标题A" href="/v/lst1"><div class="video-title" title="中文标题A"><strong>LST-001</strong> 中文标题A</div></a></div>',
            '<div class="item" data-jhs-original-title="元のタイトルB"><a title="未经译键文本" href="/v/lst2"><div class="video-title"><strong>LST-002</strong> 未经译键文本</div></a></div>',
            '<div class="item" data-jhs-original-title="元のタイトルC" data-jhs-translation-key="LST-003"><a href="/v/lst3"><div class="video-title">JavBus译文C</div></a></div>',
        ].join("");
        const [card1, card2, card3] = [...h.root.children];

        try {
            const meta1 = h.controller.collectMovieMeta(card1);
            expect(meta1.title).toBe("元のタイトルA");
            const opt1 = await h.controller.resolveRenameOptions(card1, { carNum: "LST-001", movieMeta: meta1, scope: h.scope });
            expect(opt1.title).toBe("元のタイトルA");
            expect(opt1.titleZh).toBe("中文标题A");
            expect(translation.translate).not.toHaveBeenCalled();

            // Card without data-jhs-translation-key must NOT treat .video-title as translated titleZh
            const meta2 = h.controller.collectMovieMeta(card2);
            expect(meta2.title).toBe("元のタイトルB");
            const opt2 = await h.controller.resolveRenameOptions(card2, { carNum: "LST-002", movieMeta: meta2, scope: h.scope });
            expect(opt2.titleZh).toBe("兜底译文");
            expect(translation.translate).toHaveBeenCalledTimes(1);

            // JavBus list card (no <strong>, no title attr on .video-title) reads textContent
            const meta3 = h.controller.collectMovieMeta(card3);
            expect(meta3.title).toBe("元のタイトルC");
            const opt3 = await h.controller.resolveRenameOptions(card3, { carNum: "LST-003", movieMeta: meta3, scope: h.scope });
            expect(opt3.titleZh).toBe("JavBus译文C");
        } finally {
            h.scope.dispose();
        }
    });

    it("guards renameWithPreview with busy state against concurrent clicks and aborts cleanly when scope disposes, while supporting chooser & batch rename with ${titlezh}", async () => {
        let resolveTranslate;
        const translation = {
            peekCached: vi.fn(async () => null),
            translate: vi.fn(() => new Promise((resolve) => { resolveTranslate = resolve; })),
        };
        const h = createController({ enabled: true, route: "detail", carNum: "MOD-100", translation });
        h.settings.snapshot = () => ({
            enable115Match: true,
            oneOneFiveRenameTemplate: "${code} ${titlezh}${suffix}",
            oneOneFiveCacheMinutes: 60,
        });
        h.host.readMovieInfo = () => ({ title: "MOD-100 原題テスト", actress: "Actress" });
        const trigger = document.createElement("button");
        h.summary.append(trigger);
        const match = { fileId: "m1", accountId: "1", name: "mod-100-C.mp4", folderId: "10", size: 1024 };

        try {
            // 1) Busy guard prevents concurrent re-entry and restores button after confirmation
            h.controller.renameWithPreview(trigger, match, "MOD-100", h.scope);
            expect(trigger.disabled).toBe(true);
            expect(trigger.getAttribute("aria-busy")).toBe("true");
            h.controller.renameWithPreview(trigger, match, "MOD-100", h.scope);
            await vi.waitFor(() => expect(translation.translate).toHaveBeenCalledTimes(1));
            h.controller.renameWithPreview(trigger, match, "MOD-100", h.scope);
            expect(translation.peekCached).toHaveBeenCalledTimes(1);
            expect(translation.translate).toHaveBeenCalledTimes(1);

            resolveTranslate("中文模式测试");
            await vi.waitFor(() => expect(h.offline.renameFile).toHaveBeenCalledWith("one115", "m1", "MOD-100 中文模式测试-C.mp4", expect.any(Object)));
            expect(trigger.disabled).toBe(false);
            expect(trigger.hasAttribute("aria-busy")).toBe(false);

            // 2) Scope disposal during translation aborts without opening dialog.confirm
            const h2 = createController({
                enabled: true,
                route: "detail",
                carNum: "MOD-200",
                translation: {
                    peekCached: vi.fn(async () => null),
                    translate: vi.fn(() => new Promise(() => {})),
                },
            });
            h2.settings.snapshot = () => ({ enable115Match: true, oneOneFiveRenameTemplate: "${code} ${titlezh}" });
            h2.host.readMovieInfo = () => ({ title: "MOD-200 原題" });
            const btn2 = document.createElement("button");
            h2.summary.append(btn2);
            h2.controller.renameWithPreview(btn2, { fileId: "m2", accountId: "1", name: "mod-200.mp4" }, "MOD-200", h2.scope);
            expect(btn2.disabled).toBe(true);
            h2.scope.dispose();
            await vi.waitFor(() => expect(btn2.disabled).toBe(false));
            expect(h2.dialog.confirm).not.toHaveBeenCalled();

            // 3) runChooserSingleRename & openRenamePreview apply ${titlezh} and prevent renameScope race
            const h3 = createController({
                enabled: true,
                route: "detail",
                carNum: "MOD-300",
                searchFiles: vi.fn(async () => [{ name: "mod-300-C.mp4", fileId: "m3", videoId: "pc3", folderId: "10", accountId: "1", size: 2 * 1024 ** 3 }]),
                translation: {
                    peekCached: vi.fn(async () => "弹窗复用译文"),
                    translate: vi.fn(async () => "不应触发"),
                },
            });
            h3.settings.snapshot = () => ({ enable115Match: true, oneOneFiveRenameTemplate: "${code} ${titlezh}${suffix}", oneOneFiveCacheMinutes: 60 });
            h3.host.readMovieInfo = () => ({ title: "MOD-300 テスト" });
            try {
                h3.controller.start();
                await vi.waitFor(() => expect(h3.summary.querySelector(".jhs-115-manage-all")).not.toBeNull());
                h3.summary.querySelector(".jhs-115-manage-all").click();
                await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());

                document.querySelector(".jhs-115-chooser__rename").click();
                await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser-rename")).not.toBeNull());
                expect(document.querySelector(".jhs-115-chooser-rename input").value).toBe("MOD-300 弹窗复用译文-C.mp4");
                document.querySelector(".jhs-115-chooser-rename button:not(.jhs-btn--primary)").click();

                const batchBtn = document.querySelector(".jhs-115-chooser__toolbar button:nth-child(3)");
                batchBtn.click();
                batchBtn.click();
                await vi.waitFor(() => expect(document.querySelector(".jhs-115-rename-preview")).not.toBeNull());
                expect(document.querySelector(".jhs-115-rename-preview").textContent).toContain("MOD-300 弹窗复用译文-C.mp4");
            } finally {
                h3.scope.dispose();
            }
        } finally {
            h.scope.dispose();
        }
    });
});

describe("115 C3.3b companion cover (single & batch)", () => {
    it("injects offline.scrape into OneOneFiveMatchController from feature manifest", async () => {
        const scrape = {
            fetchPublicCoverBytes: vi.fn(),
            uploadCompanionCover: vi.fn(),
        };
        const scope = new LifecycleScope("test-manifest-scrape");
        let registeredBean = null;
        const runtime = {
            route: "detail",
            enabledContributions: ["external-bridge.115-match"],
            scope,
            diagnostics: { recordError: vi.fn() },
            isCommandAvailable: () => false,
            executeCommand: vi.fn(),
            registerCompatibilityBean: (_name, bean) => {
                registeredBean = bean;
                return () => {};
            },
        };
        const deps = {
            [PORT.host]: { readMovieRef: () => null, locateDetailSlots: () => null, locateListRoot: () => null },
            [PORT.style]: { register: () => () => {} },
            [SERVICE.dialog]: {},
            [SERVICE.settings]: { snapshot: () => ({ enable115Match: false }), addEventListener: () => {}, removeEventListener: () => {} },
            [SERVICE.events]: { on: () => () => {} },
            [SERVICE.offline]: { api: {}, match: { clear() {} }, tasks: null, scrape },
            [SERVICE.state]: {},
            [SERVICE.subtitle]: {},
            [SERVICE.notifications]: { debug: vi.fn(), info: vi.fn(), ok: vi.fn(), error: vi.fn() },
            [SERVICE.domUi]: { jquery },
            [SERVICE.clipboard]: {},
            [SERVICE.translation]: null,
        };
        try {
            const result = await oneOneFiveFeature.activate(deps, runtime);
            expect(result.activeContributions).toEqual(["external-bridge.115-match"]);
            expect(registeredBean?.scrape).toBe(scrape);
        } finally {
            scope.dispose();
        }
    });

    it("extracts coverUrl and movieId in collectMovieMeta across FC2, list card, and detail page", () => {
        const h = createController({ route: "detail" });
        h.host.readMovieInfo = () => ({
            title: "Detail Title",
            actress: "Actor A",
            actors: "",
            coverUrl: "https://c0.jdbstatic.com/covers/ab/abc123.jpg",
            movieId: "m-detail-1",
        });

        const fc2 = document.createElement("div");
        fc2.className = "jhs-fc2-workspace";
        fc2.dataset.movieId = "fc2-id-99";
        fc2.innerHTML = [
            '<div class="jhs-fc2-title"><strong>FC2 Title</strong></div>',
            '<span class="jhs-fc2-actor">Seller X</span>',
            '<div data-jhs-role="main-preview"><img src="https://cdn.example.test/fc2/cover.jpg" /></div>',
        ].join("");
        document.body.append(fc2);

        const card = document.createElement("div");
        card.className = "item";
        card.dataset.movieId = "list-id-7";
        card.innerHTML = '<div class="cover"><img src="https://c0.jdbstatic.com/thumbs/xy/xyz007.jpg" /></div><div class="video-title"><strong>XYZ-007</strong> List Title</div>';
        h.root.append(card);

        try {
            const fc2Meta = h.controller.collectMovieMeta(fc2);
            expect(fc2Meta.title).toBe("FC2 Title");
            expect(fc2Meta.actors).toBe("Seller X");
            expect(fc2Meta.coverUrl).toBe("https://cdn.example.test/fc2/cover.jpg");
            expect(fc2Meta.movieId).toBe("fc2-id-99");

            const listMeta = h.controller.collectMovieMeta(card);
            expect(listMeta.coverUrl).toBe("https://c0.jdbstatic.com/covers/xy/xyz007.jpg");
            expect(listMeta.movieId).toBe("list-id-7");

            const detailMeta = h.controller.collectMovieMeta(h.summary);
            expect(detailMeta.title).toBe("Detail Title");
            expect(detailMeta.coverUrl).toBe("https://c0.jdbstatic.com/covers/ab/abc123.jpg");
            expect(detailMeta.movieId).toBe("m-detail-1");
        } finally {
            fc2.remove();
            h.scope.dispose();
        }
    });

    it("renders chooser cover buttons with proper mobile styles and disables/hides when unavailable", () => {
        expect(ONE115_CHOOSER_STYLES).toMatch(/\.jhs-115-chooser__toolbar\s+\.jhs-btn[\s\S]*?min-height:\s*var\(--jhs-touch-target\)/);
        expect(ONE115_CHOOSER_STYLES).toMatch(/\.jhs-115-chooser__actions\s+\.jhs-btn[\s\S]*?min-height:\s*var\(--jhs-touch-target\)/);
        expect(ONE115_CHOOSER_STYLES).toMatch(/\.jhs-115-chooser__toolbar[\s\S]*?flex-wrap:\s*wrap/);
        expect(ONE115_CHOOSER_STYLES).toMatch(/\.jhs-115-chooser__actions[\s\S]*?flex-wrap:\s*wrap/);

        const scope = new LifecycleScope("test-chooser-cover-ui");
        try {
            const viewWithoutScrape = create115Chooser({
                document,
                scope,
                carNum: "COV-001",
                matches: [{ fileId: "f1", folderId: "10", name: "COV-001.mp4", size: 1024 }],
                getDefaultMode: () => "official",
                isMobile: () => false,
                onPlay: () => {},
                onOpenFolder: () => {},
                onOpenSubtitle: () => {},
                onRename: async () => {},
                onDelete: async () => {},
                onRematch: async () => {},
                onLoadPaths: async () => ({}),
                onBatchRename: () => {},
            });
            expect(viewWithoutScrape.root.querySelector(".jhs-115-chooser__batch-cover")?.hidden).toBe(true);
            expect(viewWithoutScrape.root.querySelector(".jhs-115-chooser__cover")?.hidden).toBe(true);

            const viewWithInvalidFolder = create115Chooser({
                document,
                scope,
                carNum: "COV-002",
                matches: [{ fileId: "f2", folderId: "", name: "COV-002.mp4", size: 1024 }],
                getDefaultMode: () => "official",
                isMobile: () => false,
                onPlay: () => {},
                onOpenFolder: () => {},
                onOpenSubtitle: () => {},
                onRename: async () => {},
                onDelete: async () => {},
                onRematch: async () => {},
                onLoadPaths: async () => ({}),
                onBatchRename: () => {},
                onUploadCover: async () => {},
                onBatchUploadCover: async () => {},
            });
            const batchBtn = /** @type {HTMLButtonElement} */ (viewWithInvalidFolder.root.querySelector(".jhs-115-chooser__batch-cover"));
            const coverBtn = /** @type {HTMLButtonElement} */ (viewWithInvalidFolder.root.querySelector(".jhs-115-chooser__cover"));
            expect(batchBtn.hidden).toBe(false);
            expect(batchBtn.textContent).toBe("批量封面");
            expect(batchBtn.disabled).toBe(true);
            expect(coverBtn.hidden).toBe(false);
            expect(coverBtn.textContent).toBe("封面");
            expect(coverBtn.disabled).toBe(true);
        } finally {
            scope.dispose();
        }
    });

    it("uploads single companion cover with row mutual exclusion, refreshes siblings cache, and reports missing cover or critical error", async () => {
        const files = [
            { name: "COV-100.mp4", fileId: "v1", videoId: "pc1", folderId: "10", accountId: "1", size: 2 * 1024 ** 3 },
        ];
        let releaseUpload;
        const uploadCompanionCover = vi.fn(() => new Promise(resolve => { releaseUpload = resolve; }));
        const scrape = {
            fetchPublicCoverBytes: vi.fn(),
            uploadCompanionCover,
        };
        const h = createController({ enabled: true, route: "detail", carNum: "COV-100", searchFiles: vi.fn(async () => files), scrape });
        h.host.readMovieInfo = () => ({ title: "Cover Movie", actress: "", actors: "", coverUrl: "https://cdn.example.test/c100.jpg", movieId: "id100" });
        h.offline.listDirectory.mockResolvedValue({
            items: [
                { fileId: "v1", name: "COV-100.mp4", isFolder: false },
                { fileId: "c1", name: "COV-100.jpg", isFolder: false },
            ],
            hasMore: false,
            path: "/电影",
        });

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.summary.querySelector(".jhs-115-manage-all")).not.toBeNull());
            h.summary.querySelector(".jhs-115-manage-all").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());

            const chooser = document.querySelector(".jhs-115-chooser");
            const row = chooser.querySelector(".jhs-115-chooser__row");
            const coverBtn = /** @type {HTMLButtonElement} */ (row.querySelector(".jhs-115-chooser__cover"));
            const renameBtn = /** @type {HTMLButtonElement} */ (row.querySelector(".jhs-115-chooser__rename"));
            const deleteBtn = /** @type {HTMLButtonElement} */ (row.querySelector(".jhs-115-chooser__delete"));
            const statusEl = chooser.querySelector(".jhs-115-chooser__status");

            // Trigger single cover upload
            coverBtn.click();
            await vi.waitFor(() => expect(uploadCompanionCover).toHaveBeenCalledTimes(1));
            expect(uploadCompanionCover).toHaveBeenCalledWith(
                expect.objectContaining({ fileId: "v1", folderId: "10", name: "COV-100.mp4" }),
                expect.objectContaining({
                    carNum: "COV-100",
                    accountId: "1",
                    portrait: false,
                    conflictMode: "overwrite",
                    meta: expect.objectContaining({ coverUrl: "https://cdn.example.test/c100.jpg", movieId: "id100" }),
                    movieRef: { carNum: "COV-100", movieId: "id100" },
                    scope: h.controller.chooserScope,
                }),
            );
            // Row lock prevents concurrent rename/delete/cover while uploading
            expect(row.getAttribute("aria-busy")).toBe("true");
            expect(renameBtn.disabled).toBe(true);
            expect(deleteBtn.disabled).toBe(true);
            coverBtn.click();
            renameBtn.click();
            expect(uploadCompanionCover).toHaveBeenCalledTimes(1);
            expect(document.querySelector(".jhs-115-chooser-rename")).toBeNull();
            // Shade-close blocked while cover upload is running
            const openOpts = h.dialog.open.mock.calls.at(-1)[0];
            expect(openOpts.ui.canShadeClose()).toBe(false);

            releaseUpload({ status: "uploaded", fileId: "c1", filename: "COV-100.jpg", warnings: [] });
            await vi.waitFor(() => expect(row.getAttribute("aria-busy")).toBeNull());
            expect(statusEl.textContent).toContain("COV-100.jpg");
            expect(h.offline.listDirectory).toHaveBeenCalledWith("one115", "10", expect.anything());
            expect(openOpts.ui.canShadeClose()).toBe(true);

            // Missing public cover gives clear status feedback
            uploadCompanionCover.mockResolvedValueOnce({
                status: "skipped",
                fileId: "",
                filename: "COV-100.jpg",
                warnings: ["未找到可用的公共封面地址 https://secret.example.test/a?token=abc"],
            });
            coverBtn.click();
            await vi.waitFor(() => expect(uploadCompanionCover).toHaveBeenCalledTimes(2));
            await vi.waitFor(() => expect(statusEl.textContent).toContain("未找到可用的公共封面地址"));
            expect(statusEl.textContent).not.toContain("secret.example.test");
            expect(statusEl.textContent).not.toContain("token=abc");

            // Account switch / critical error shows clear prompt
            uploadCompanionCover.mockRejectedValueOnce(Object.assign(new Error("account changed"), { code: "SUBMISSION_ACCOUNT_CHANGED" }));
            coverBtn.click();
            await vi.waitFor(() => expect(uploadCompanionCover).toHaveBeenCalledTimes(3));
            await vi.waitFor(() => expect(statusEl.textContent).toContain("账号"));
            expect(row.getAttribute("aria-busy")).toBeNull();
        } finally {
            h.scope.dispose();
        }
    });

    it("fetches public cover once during batch cover upload, reuses preloadedCover, skips invalid rows, handles partial errors, and aborts on critical error", async () => {
        const files = [
            { name: "COV-200-A.mp4", fileId: "v1", videoId: "pc1", folderId: "10", accountId: "1", size: 2 * 1024 ** 3 },
            { name: "COV-200-B.mp4", fileId: "v2", videoId: "pc2", folderId: "20", accountId: "1", size: 2 * 1024 ** 3 },
            { name: "COV-200-NO-FOLDER.mp4", fileId: "v3", videoId: "pc3", folderId: "", accountId: "1", size: 1 * 1024 ** 3 },
        ];
        const coverBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer;
        const enrichedMeta = { title: "Enriched Title", coverUrl: "https://cdn.example.test/c200.jpg", movieId: "m200" };
        const fetchPublicCoverBytes = vi.fn(async () => ({
            bytes: coverBytes,
            mimeType: "image/jpeg",
            ext: "jpg",
            sourceUrl: "https://cdn.example.test/c200.jpg",
            code: "COV-200",
            meta: enrichedMeta,
            warnings: [],
        }));
        let releaseFirst;
        const uploadCompanionCover = vi.fn()
            .mockImplementationOnce(() => new Promise(resolve => { releaseFirst = resolve; }))
            .mockResolvedValueOnce({ status: "uploaded", fileId: "c2", filename: "COV-200-B.jpg", warnings: [] });
        const scrape = { fetchPublicCoverBytes, uploadCompanionCover };
        const h = createController({ enabled: true, route: "detail", carNum: "COV-200", searchFiles: vi.fn(async () => files), scrape });

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.summary.querySelector(".jhs-115-manage-all")).not.toBeNull());
            h.summary.querySelector(".jhs-115-manage-all").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());

            const chooser = document.querySelector(".jhs-115-chooser");
            const batchCoverBtn = /** @type {HTMLButtonElement} */ (chooser.querySelector(".jhs-115-chooser__batch-cover"));
            const statusEl = chooser.querySelector(".jhs-115-chooser__status");
            const openOpts = h.dialog.open.mock.calls.at(-1)[0];

            // Batch upload reuses single fetched cover bytes
            batchCoverBtn.click();
            await vi.waitFor(() => expect(uploadCompanionCover).toHaveBeenCalledTimes(1));
            expect(fetchPublicCoverBytes).toHaveBeenCalledTimes(1);
            expect(batchCoverBtn.disabled).toBe(true);
            expect(chooser.querySelector(".jhs-115-chooser__cover").disabled).toBe(true);
            expect(chooser.querySelector(".jhs-115-chooser__rename").disabled).toBe(true);
            expect(openOpts.ui.canShadeClose()).toBe(false);
            // Re-entry blocked
            batchCoverBtn.click();
            expect(fetchPublicCoverBytes).toHaveBeenCalledTimes(1);

            releaseFirst({ status: "uploaded", fileId: "c1", filename: "COV-200-A.jpg", warnings: [] });
            await vi.waitFor(() => expect(uploadCompanionCover).toHaveBeenCalledTimes(2));
            await vi.waitFor(() => expect(batchCoverBtn.disabled).toBe(false));
            expect(openOpts.ui.canShadeClose()).toBe(true);

            // Second item received same preloadedCover bytes & enriched meta
            expect(uploadCompanionCover).toHaveBeenNthCalledWith(1,
                expect.objectContaining({ fileId: "v1" }),
                expect.objectContaining({
                    portrait: false,
                    conflictMode: "overwrite",
                    meta: enrichedMeta,
                    preloadedCover: { bytes: coverBytes, mimeType: "image/jpeg", code: "COV-200" },
                }),
            );
            expect(uploadCompanionCover).toHaveBeenNthCalledWith(2,
                expect.objectContaining({ fileId: "v2" }),
                expect.objectContaining({
                    portrait: false,
                    conflictMode: "overwrite",
                    meta: enrichedMeta,
                    preloadedCover: { bytes: coverBytes, mimeType: "image/jpeg", code: "COV-200" },
                }),
            );
            expect(statusEl.textContent).toContain("上传 2");

            // Missing cover bytes stops immediately without calling uploadCompanionCover
            fetchPublicCoverBytes.mockResolvedValueOnce({
                bytes: null,
                mimeType: null,
                ext: null,
                sourceUrl: "",
                code: "COV-200",
                meta: enrichedMeta,
                warnings: ["拉取失败 https://private.example.test/img?sig=xyz"],
            });
            batchCoverBtn.click();
            await vi.waitFor(() => expect(fetchPublicCoverBytes).toHaveBeenCalledTimes(2));
            await vi.waitFor(() => expect(batchCoverBtn.disabled).toBe(false));
            expect(uploadCompanionCover).toHaveBeenCalledTimes(2);
            expect(statusEl.textContent).toContain("未获取");
            expect(statusEl.textContent).not.toContain("private.example.test");
            expect(statusEl.textContent).not.toContain("sig=xyz");

            // Non-critical failure counted, sanitized; critical rate-limit error aborts remaining
            uploadCompanionCover.mockRejectedValueOnce(new Error("upload boom https://bad.example.test/x?token=secret"));
            uploadCompanionCover.mockResolvedValueOnce({ status: "skipped-identical", fileId: "c2", filename: "COV-200-B.jpg", warnings: [] });
            batchCoverBtn.click();
            await vi.waitFor(() => expect(uploadCompanionCover).toHaveBeenCalledTimes(4));
            await vi.waitFor(() => expect(statusEl.textContent).toContain("失败 1"));
            expect(statusEl.textContent).toContain("跳过 1");
            expect(statusEl.textContent).not.toContain("bad.example.test");
            expect(statusEl.textContent).not.toContain("token=secret");

            uploadCompanionCover.mockRejectedValueOnce(Object.assign(new Error("rate limited"), { code: "RATE_LIMITED" }));
            batchCoverBtn.click();
            await vi.waitFor(() => expect(uploadCompanionCover).toHaveBeenCalledTimes(5));
            await vi.waitFor(() => expect(statusEl.textContent).toContain("限流"));
            expect(uploadCompanionCover).toHaveBeenCalledTimes(5);
        } finally {
            h.scope.dispose();
        }
    });

    it("prioritizes lazy-load data-original/data-src on list cards and rejects unsafe or malformed coverUrl protocols", () => {
        const h = createController({ route: "list" });

        const makeCard = (imgAttrs, id) => {
            const card = document.createElement("div");
            card.className = "item";
            card.dataset.movieId = id;
            const img = document.createElement("img");
            for (const [k, v] of Object.entries(imgAttrs)) img.setAttribute(k, v);
            const cover = document.createElement("div");
            cover.className = "cover";
            cover.append(img);
            card.append(cover);
            h.root.append(card);
            return card;
        };

        try {
            const dataOrigCard = makeCard({
                "data-original": "https://c0.jdbstatic.com/thumbs/aa/a1.jpg",
                "data-src": "https://c0.jdbstatic.com/thumbs/bb/b1.jpg",
                src: "https://c0.jdbstatic.com/thumbs/cc/placeholder.jpg",
            }, "id-orig");
            expect(h.controller.collectMovieMeta(dataOrigCard).coverUrl).toBe("https://c0.jdbstatic.com/covers/aa/a1.jpg");

            const dataSrcCard = makeCard({
                "data-src": "https://c0.jdbstatic.com/thumbs/dd/d2.jpg",
                src: "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
            }, "id-src");
            expect(h.controller.collectMovieMeta(dataSrcCard).coverUrl).toBe("https://c0.jdbstatic.com/covers/dd/d2.jpg");

            for (const badUrl of [
                "data:image/png;base64,AAAA",
                "blob:https://example.test/1234",
                "javascript:alert(1)",
                "file:///etc/passwd",
                "http://[invalid",
                "#anchor-only",
            ]) {
                const badCard = makeCard({ "data-original": badUrl }, "id-bad");
                expect(h.controller.collectMovieMeta(badCard).coverUrl).toBe("");
            }

            // FC2 falls back to data-src when src is absent
            const fc2 = document.createElement("div");
            fc2.className = "jhs-fc2-workspace";
            fc2.innerHTML = '<div data-jhs-role="main-preview"><img data-src="https://cdn.example.test/fc2/lazy.jpg" /></div>';
            document.body.append(fc2);
            try {
                expect(h.controller.collectMovieMeta(fc2).coverUrl).toBe("https://cdn.example.test/fc2/lazy.jpg");
            } finally {
                fc2.remove();
            }
        } finally {
            h.scope.dispose();
        }
    });

    it("preserves row aria-busy and missing-id disables across setBatchCoverBusy, keeps nth-child(3) as batch rename, and avoids inline styles", () => {
        const mediaBlock = ONE115_CHOOSER_STYLES.split("@media (max-width: 767px), (pointer: coarse)")[1] || "";
        expect(mediaBlock).toContain(".jhs-115-chooser__toolbar");
        expect(mediaBlock).toContain("min-height: var(--jhs-touch-target)");
        expect(mediaBlock).toContain(".jhs-115-chooser__actions .jhs-btn");

        const scope = new LifecycleScope("test-chooser-busy-interaction");
        try {
            const view = create115Chooser({
                document,
                scope,
                carNum: "COV-300",
                matches: [
                    { fileId: "f1", folderId: "10", name: "COV-300-A.mp4", size: 2048 },
                    { fileId: "f2", folderId: "", name: "COV-300-NO-FOLDER.mp4", size: 1024 },
                ],
                getDefaultMode: () => "official",
                isMobile: () => true,
                onPlay: () => {},
                onOpenFolder: () => {},
                onOpenSubtitle: () => {},
                onRename: async () => {},
                onDelete: async () => {},
                onRematch: async () => {},
                onLoadPaths: async () => ({}),
                onBatchRename: () => {},
                onUploadCover: async () => {},
                onBatchUploadCover: async () => {},
            });

            expect(view.root.querySelector("[style]")).toBeNull();
            expect(view.root.querySelector(".jhs-115-chooser__toolbar button:nth-child(3)")?.textContent).toBe("批量重命名");

            const rows = [...view.root.querySelectorAll(".jhs-115-chooser__row")];
            const rowWithFolder = rows.find(r => r.getAttribute("data-jhs115-file-id") === "f1");
            const rowNoFolder = rows.find(r => r.getAttribute("data-jhs115-file-id") === "f2");
            const rematchBtn = /** @type {HTMLButtonElement} */ (view.root.querySelector(".jhs-115-chooser__toolbar button:nth-child(1)"));
            const batchRenameBtn = /** @type {HTMLButtonElement} */ (view.root.querySelector(".jhs-115-chooser__toolbar button:nth-child(3)"));

            // Row 1 is already locked with aria-busy="true" before batch cover toggles
            rowWithFolder.setAttribute("aria-busy", "true");
            view.setBatchCoverBusy(true);
            expect(view.batchCoverBtn.getAttribute("aria-busy")).toBe("true");
            expect(view.batchCoverBtn.disabled).toBe(true);
            expect(rematchBtn.disabled).toBe(true);
            expect(batchRenameBtn.disabled).toBe(true);
            expect(rowWithFolder.querySelector(".jhs-115-chooser__cover").disabled).toBe(true);
            expect(rowNoFolder.querySelector(".jhs-115-chooser__cover").disabled).toBe(true);
            expect(rowNoFolder.querySelector(".jhs-115-chooser__delete").disabled).toBe(true);

            // Releasing batch busy must NOT unlock aria-busy row or missing-folder cover button
            view.setBatchCoverBusy(false);
            expect(view.batchCoverBtn.getAttribute("aria-busy")).toBeNull();
            expect(view.batchCoverBtn.disabled).toBe(false);
            expect(rematchBtn.disabled).toBe(false);
            expect(batchRenameBtn.disabled).toBe(false);
            expect(rowWithFolder.querySelector(".jhs-115-chooser__cover").disabled).toBe(true);
            expect(rowWithFolder.querySelector(".jhs-115-chooser__rename").disabled).toBe(true);
            expect(rowWithFolder.querySelector(".jhs-115-chooser__delete").disabled).toBe(true);
            expect(rowNoFolder.querySelector(".jhs-115-chooser__cover").disabled).toBe(true);
            expect(rowNoFolder.querySelector(".jhs-115-chooser__rename").disabled).toBe(false);
            expect(rowNoFolder.querySelector(".jhs-115-chooser__delete").disabled).toBe(false);
        } finally {
            scope.dispose();
        }
    });

    it("handles skipped-identical sibling refresh failures gracefully and sanitizes Bearer/file/query secrets without stalling", async () => {
        const files = [
            { name: "COV-400.mp4", fileId: "v4", videoId: "pc4", folderId: "40", accountId: "1", size: 2 * 1024 ** 3 },
        ];
        const uploadCompanionCover = vi.fn()
            .mockResolvedValueOnce({ status: "skipped-identical", fileId: "c4", filename: "COV-400.jpg", warnings: [] })
            .mockRejectedValueOnce(new Error(
                `Bearer eyJhbGciOi.${"a".repeat(2000)} file:///secret/path.jpg https://evil.test/x /api?access_token=topsecret&sig=1234&pick_code=pk9 中文提示保留`,
            ));
        const h = createController({
            enabled: true,
            route: "detail",
            carNum: "COV-400",
            searchFiles: vi.fn(async () => files),
            scrape: { fetchPublicCoverBytes: vi.fn(), uploadCompanionCover },
        });
        h.offline.listDirectory.mockRejectedValue(new Error("refresh boom"));

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.summary.querySelector(".jhs-115-manage-all")).not.toBeNull());
            h.summary.querySelector(".jhs-115-manage-all").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());

            const chooser = document.querySelector(".jhs-115-chooser");
            const row = chooser.querySelector(".jhs-115-chooser__row");
            const coverBtn = /** @type {HTMLButtonElement} */ (row.querySelector(".jhs-115-chooser__cover"));
            const statusEl = chooser.querySelector(".jhs-115-chooser__status");

            coverBtn.click();
            await vi.waitFor(() => expect(statusEl.textContent).toContain("已是最新"));
            expect(h.offline.listDirectory).toHaveBeenCalledTimes(1);
            expect(row.getAttribute("aria-busy")).toBeNull();

            const start = Date.now();
            coverBtn.click();
            await vi.waitFor(() => expect(uploadCompanionCover).toHaveBeenCalledTimes(2));
            await vi.waitFor(() => expect(statusEl.textContent).toContain("封面上传失败"));
            expect(Date.now() - start).toBeLessThan(1000);
            expect(statusEl.textContent).toContain("Bearer [REDACTED]");
            expect(statusEl.textContent).toContain("[URL]");
            expect(statusEl.textContent).toContain("access_token=[REDACTED]");
            expect(statusEl.textContent).toContain("sig=[REDACTED]");
            expect(statusEl.textContent).toContain("pick_code=[REDACTED]");
            expect(statusEl.textContent).toContain("中文提示保留");
            expect(statusEl.textContent).not.toContain("eyJhbGciOi");
            expect(statusEl.textContent).not.toContain("/secret/path.jpg");
            expect(statusEl.textContent).not.toContain("topsecret");
            expect(statusEl.textContent).not.toContain("pk9");
            expect(row.getAttribute("aria-busy")).toBeNull();
        } finally {
            h.scope.dispose();
        }
    });

    it("blocks cancel/delete/rematch/batchRename during batch cover, deduplicates folder refreshes, and restores lock on fetch errors", async () => {
        const files = [
            { name: "COV-500-A.mp4", fileId: "v1", videoId: "pc1", folderId: "50", accountId: "1", size: 2 * 1024 ** 3 },
            { name: "COV-500-B.mp4", fileId: "v2", videoId: "pc2", folderId: "50", accountId: "1", size: 2 * 1024 ** 3 },
        ];
        const coverBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer;
        let releaseFetch;
        const fetchPublicCoverBytes = vi.fn(() => new Promise(resolve => { releaseFetch = resolve; }));
        const uploadCompanionCover = vi.fn()
            .mockResolvedValueOnce({ status: "uploaded", fileId: "c1", filename: "COV-500-A.jpg", warnings: [] })
            .mockResolvedValueOnce({ status: "uploaded", fileId: "c2", filename: "COV-500-B.jpg", warnings: [] });
        const h = createController({
            enabled: true,
            route: "detail",
            carNum: "COV-500",
            searchFiles: vi.fn(async () => files),
            scrape: { fetchPublicCoverBytes, uploadCompanionCover },
        });
        h.offline.listDirectory.mockResolvedValue({ items: [], hasMore: false, path: "/电影" });

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.summary.querySelector(".jhs-115-manage-all")).not.toBeNull());
            h.summary.querySelector(".jhs-115-manage-all").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());

            const chooser = document.querySelector(".jhs-115-chooser");
            const batchCoverBtn = /** @type {HTMLButtonElement} */ (chooser.querySelector(".jhs-115-chooser__batch-cover"));
            const rematchBtn = /** @type {HTMLButtonElement} */ (chooser.querySelector(".jhs-115-chooser__toolbar button:nth-child(1)"));
            const batchRenameBtn = /** @type {HTMLButtonElement} */ (chooser.querySelector(".jhs-115-chooser__toolbar button:nth-child(3)"));
            const deleteBtn = /** @type {HTMLButtonElement} */ (chooser.querySelector(".jhs-115-chooser__delete"));
            const statusEl = chooser.querySelector(".jhs-115-chooser__status");
            const openOpts = h.dialog.open.mock.calls.at(-1)[0];

            batchCoverBtn.click();
            await vi.waitFor(() => expect(fetchPublicCoverBytes).toHaveBeenCalledTimes(1));
            expect(openOpts.cancel()).toBe(false);
            expect(openOpts.ui.canShadeClose()).toBe(false);
            expect(deleteBtn.disabled).toBe(true);
            expect(rematchBtn.disabled).toBe(true);
            expect(batchRenameBtn.disabled).toBe(true);
            deleteBtn.click();
            rematchBtn.click();
            batchRenameBtn.click();
            expect(document.querySelector(".jhs-115-chooser-confirm")).toBeNull();
            expect(document.querySelector(".jhs-115-rename-preview")).toBeNull();

            releaseFetch({ bytes: coverBytes, mimeType: "image/jpeg", ext: "jpg", code: "COV-500", warnings: [] });
            await vi.waitFor(() => expect(batchCoverBtn.disabled).toBe(false));
            expect(openOpts.cancel()).toBeUndefined();
            expect(openOpts.ui.canShadeClose()).toBe(true);
            // Both items share folderId "50", so sibling refresh runs only once
            expect(h.offline.listDirectory).toHaveBeenCalledTimes(1);

            // fetchPublicCoverBytes throwing AUTH_REQUIRED releases lock and surfaces clear error
            fetchPublicCoverBytes.mockRejectedValueOnce(Object.assign(new Error("login expired"), { code: "AUTH_REQUIRED" }));
            batchCoverBtn.click();
            await vi.waitFor(() => expect(fetchPublicCoverBytes).toHaveBeenCalledTimes(2));
            await vi.waitFor(() => expect(batchCoverBtn.disabled).toBe(false));
            expect(statusEl.textContent).toContain("登录状态已失效");
            expect(h.controller.batchCoverRunning).toBe(false);
        } finally {
            h.scope.dispose();
        }
    });

    it("P2-1: locks fileId during rename/delete sibling prep and open dialog, blocks batch cover, releases lock on cancel, and retries siblings on confirm only when initial list failed", async () => {
        const files = [
            { name: "COV-600.mp4", fileId: "v6", videoId: "pc6", folderId: "60", accountId: "1", size: 2 * 1024 ** 3 },
        ];
        const fetchPublicCoverBytes = vi.fn(async () => ({
            bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer,
            mimeType: "image/jpeg",
            ext: "jpg",
            code: "COV-600",
            warnings: [],
        }));
        const uploadCompanionCover = vi.fn(async () => ({ status: "uploaded", fileId: "c6", filename: "COV-600.jpg", warnings: [] }));
        const h = createController({
            enabled: true,
            route: "detail",
            carNum: "COV-600",
            searchFiles: vi.fn(async () => files),
            scrape: { fetchPublicCoverBytes, uploadCompanionCover },
        });
        let releaseFirstList;
        let currentItems = [{ fileId: "v6", name: "COV-600.mp4", isFolder: false }];
        h.offline.listDirectory
            .mockImplementationOnce(() => new Promise(resolve => { releaseFirstList = resolve; }))
            .mockImplementation(async () => ({ items: currentItems.map(item => ({ ...item })), hasMore: false, path: "/电影" }));

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.summary.querySelector(".jhs-115-manage-all")).not.toBeNull());
            h.summary.querySelector(".jhs-115-manage-all").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());

            const chooser = document.querySelector(".jhs-115-chooser");
            const row = chooser.querySelector(".jhs-115-chooser__row");
            const renameBtn = /** @type {HTMLButtonElement} */ (row.querySelector(".jhs-115-chooser__rename"));
            const deleteBtn = /** @type {HTMLButtonElement} */ (row.querySelector(".jhs-115-chooser__delete"));
            const batchCoverBtn = /** @type {HTMLButtonElement} */ (chooser.querySelector(".jhs-115-chooser__batch-cover"));
            const statusEl = chooser.querySelector(".jhs-115-chooser__status");

            // 1) Clicking rename immediately reserves fileId so batch cover cannot start while listing siblings
            renameBtn.click();
            await vi.waitFor(() => expect(h.offline.listDirectory).toHaveBeenCalledTimes(1));
            expect(h.controller.activeFileRenames.has("v6")).toBe(true);
            batchCoverBtn.click();
            await vi.waitFor(() => expect(statusEl.textContent).toContain("文件操作进行中"));
            expect(fetchPublicCoverBytes).not.toHaveBeenCalled();

            // Resolve initial listing; while dialog stays open lock remains held
            releaseFirstList({ items: currentItems.map(item => ({ ...item })), hasMore: false, path: "/电影" });
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser-rename")).not.toBeNull());
            expect(h.controller.activeFileRenames.has("v6")).toBe(true);

            // 2) Cancel releases lock and restores row buttons
            document.querySelector(".jhs-115-chooser-rename .jhs-btn--secondary").click();
            expect(document.querySelector(".jhs-115-chooser-rename")).toBeNull();
            expect(h.controller.activeFileRenames.has("v6")).toBe(false);
            expect(row.getAttribute("aria-busy")).toBeNull();
            expect(renameBtn.disabled).toBe(false);
            expect(deleteBtn.disabled).toBe(false);

            // 3) When initial sibling listing failed (!siblingsLoaded), confirm re-fetches siblings and renames newly found cover
            h.offline.listDirectory.mockRejectedValueOnce(new Error("transient list error"));
            currentItems = [
                { fileId: "v6", name: "COV-600.mp4", isFolder: false },
                { fileId: "c6-new", name: "COV-600.jpg", isFolder: false },
            ];
            renameBtn.click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser-rename")).not.toBeNull());
            const renameForm = document.querySelector(".jhs-115-chooser-rename");
            renameForm.querySelector("input").value = "COV-600-NEW.mp4";
            renameForm.querySelector(".jhs-btn--primary").click();
            await vi.waitFor(() => expect(h.offline.renameFile).toHaveBeenCalledWith("one115", "c6-new", "COV-600-NEW.jpg", expect.anything()));
            await vi.waitFor(() => expect(row.getAttribute("aria-busy")).toBeNull());
            expect(h.controller.activeFileRenames.has("v6")).toBe(false);

            // 4) Delete keeps dialog open when batchCoverRunning turns true before confirm, and releases lock on cancel
            currentItems = [{ fileId: "v6", name: "COV-600-NEW.mp4", isFolder: false }];
            deleteBtn.click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser-confirm")).not.toBeNull());
            expect(h.controller.activeFileRenames.has("v6")).toBe(true);
            h.controller.batchCoverRunning = true;
            document.querySelector(".jhs-115-chooser-confirm .jhs-btn--danger").click();
            expect(document.querySelector(".jhs-115-chooser-confirm")).not.toBeNull();
            expect(h.offline.deleteFiles).not.toHaveBeenCalled();
            h.controller.batchCoverRunning = false;

            document.querySelector(".jhs-115-chooser-confirm .jhs-btn--secondary").click();
            expect(h.controller.activeFileRenames.has("v6")).toBe(false);
            expect(row.getAttribute("aria-busy")).toBeNull();

            // 5) Delete with loaded siblings reuses snapshot without duplicate listDirectory
            currentItems = [
                { fileId: "v6", name: "COV-600-NEW.mp4", isFolder: false },
                { fileId: "c6-old", name: "COV-600-NEW.jpg", isFolder: false },
            ];
            const listCallsBeforeDelete = h.offline.listDirectory.mock.calls.length;
            deleteBtn.click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser-confirm")).not.toBeNull());
            document.querySelector(".jhs-115-chooser-confirm .jhs-btn--danger").click();
            await vi.waitFor(() => expect(h.offline.deleteFiles).toHaveBeenCalledWith(
                "one115",
                ["v6", "c6-old"],
                expect.objectContaining({ expectedAccountId: "1" }),
            ));
            expect(h.offline.listDirectory).toHaveBeenCalledTimes(listCallsBeforeDelete + 1);
        } finally {
            h.scope.dispose();
        }
    });

    it("P2-2: refreshes subtitle badges after batch cover for uploaded, skipped-identical, and folders completed before critical abort", async () => {
        const files = [
            { name: "COV-700-A.mp4", fileId: "v1", videoId: "pc1", folderId: "71", accountId: "1", size: 2 * 1024 ** 3 },
            { name: "COV-700-B.mp4", fileId: "v2", videoId: "pc2", folderId: "72", accountId: "1", size: 2 * 1024 ** 3 },
        ];
        const coverBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer;
        const fetchPublicCoverBytes = vi.fn(async () => ({
            bytes: coverBytes,
            mimeType: "image/jpeg",
            ext: "jpg",
            code: "COV-700",
            warnings: [],
        }));
        const uploadCompanionCover = vi.fn()
            .mockResolvedValueOnce({ status: "skipped-identical", fileId: "c1", filename: "COV-700-A.jpg", warnings: [] })
            .mockRejectedValueOnce(Object.assign(new Error("rate limited"), { code: "RATE_LIMITED" }));
        const h = createController({
            enabled: true,
            route: "detail",
            carNum: "COV-700",
            searchFiles: vi.fn(async () => files),
            scrape: { fetchPublicCoverBytes, uploadCompanionCover },
        });
        h.offline.listDirectory.mockImplementation(async (_id, cid) => cid === "71" ? ({
            items: [
                { fileId: "v1", name: "COV-700-A.mp4", isFolder: false },
                { fileId: "s1", name: "COV-700-A.srt", isFolder: false },
            ],
            hasMore: false,
            path: "/电影/71",
        }) : ({ items: [], hasMore: false, path: "/电影/72" }));

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.summary.querySelector(".jhs-115-manage-all")).not.toBeNull());
            const refreshSpy = vi.spyOn(h.controller, "refreshMatchedSubtitleViews");
            h.summary.querySelector(".jhs-115-manage-all").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());

            const chooser = document.querySelector(".jhs-115-chooser");
            const batchCoverBtn = /** @type {HTMLButtonElement} */ (chooser.querySelector(".jhs-115-chooser__batch-cover"));
            const statusEl = chooser.querySelector(".jhs-115-chooser__status");

            batchCoverBtn.click();
            await vi.waitFor(() => expect(statusEl.textContent).toContain("限流"));
            await vi.waitFor(() => expect(refreshSpy).toHaveBeenCalledWith(expect.objectContaining({
                folderIds: ["71"],
                carNums: ["COV-700"],
            })));
            expect(h.summary.textContent).toContain("字幕");
        } finally {
            h.scope.dispose();
        }
    });

    it("P3-1 & P3-2: redacts schemeless data:/blob: and Basic credentials, and rejects zero-byte ArrayBuffer before uploading", async () => {
        const files = [
            { name: "COV-800.mp4", fileId: "v8", videoId: "pc8", folderId: "80", accountId: "1", size: 2 * 1024 ** 3 },
        ];
        const fetchPublicCoverBytes = vi.fn(async () => ({
            bytes: new ArrayBuffer(0),
            mimeType: "image/jpeg",
            ext: "jpg",
            code: "COV-800",
            warnings: [],
        }));
        const uploadCompanionCover = vi.fn()
            .mockRejectedValueOnce(new Error("data:text/plain,secret-inline blob:https://evil.test/id Basic dXNlcjpwYXNz 正常中文提示"));
        const h = createController({
            enabled: true,
            route: "detail",
            carNum: "COV-800",
            searchFiles: vi.fn(async () => files),
            scrape: { fetchPublicCoverBytes, uploadCompanionCover },
        });

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.summary.querySelector(".jhs-115-manage-all")).not.toBeNull());
            h.summary.querySelector(".jhs-115-manage-all").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());

            const chooser = document.querySelector(".jhs-115-chooser");
            const batchCoverBtn = /** @type {HTMLButtonElement} */ (chooser.querySelector(".jhs-115-chooser__batch-cover"));
            const coverBtn = /** @type {HTMLButtonElement} */ (chooser.querySelector(".jhs-115-chooser__cover"));
            const statusEl = chooser.querySelector(".jhs-115-chooser__status");

            // Zero-byte ArrayBuffer stops batch cover immediately with 0 uploads
            batchCoverBtn.click();
            await vi.waitFor(() => expect(fetchPublicCoverBytes).toHaveBeenCalledTimes(1));
            await vi.waitFor(() => expect(statusEl.textContent).toContain("未获取到可用公共封面"));
            expect(uploadCompanionCover).not.toHaveBeenCalled();

            // Schemeless data:/blob: and Basic credentials are redacted while keeping Chinese copy intact
            coverBtn.click();
            await vi.waitFor(() => expect(uploadCompanionCover).toHaveBeenCalledTimes(1));
            await vi.waitFor(() => expect(statusEl.textContent).toContain("封面上传失败"));
            expect(statusEl.textContent).toContain("Basic [REDACTED]");
            expect(statusEl.textContent).toContain("正常中文提示");
            expect(statusEl.textContent).not.toContain("secret-inline");
            expect(statusEl.textContent).not.toContain("evil.test");
            expect(statusEl.textContent).not.toContain("dXNlcjpwYXNz");
        } finally {
            h.scope.dispose();
        }
    });

    it("registers setupEscClose requestClose guard blocking Escape while batchCoverRunning or activeFileRenames is busy", async () => {
        const files = [
            { name: "ESC-100.mp4", fileId: "v9", videoId: "pc9", folderId: "90", accountId: "1", size: 2 * 1024 ** 3 },
        ];
        const h = createController({
            enabled: true,
            route: "detail",
            carNum: "ESC-100",
            searchFiles: vi.fn(async () => files),
        });
        const setupEscClose = vi.fn();
        h.controller.ui.setupEscClose = setupEscClose;

        try {
            h.controller.start();
            await vi.waitFor(() => expect(h.summary.querySelector(".jhs-115-manage-all")).not.toBeNull());
            h.summary.querySelector(".jhs-115-manage-all").click();
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-chooser")).not.toBeNull());

            const dialogId = h.dialog.open.mock.results.at(-1).value;
            expect(setupEscClose).toHaveBeenCalledTimes(1);
            expect(setupEscClose).toHaveBeenCalledWith(dialogId, { requestClose: expect.any(Function) });

            const requestClose = setupEscClose.mock.calls[0][1].requestClose;

            h.controller.batchCoverRunning = true;
            expect(requestClose()).toBe(false);
            expect(h.dialog.close).not.toHaveBeenCalled();

            h.controller.batchCoverRunning = false;
            h.controller.activeFileRenames.add("v9");
            expect(requestClose()).toBe(false);
            expect(h.dialog.close).not.toHaveBeenCalled();

            h.controller.activeFileRenames.delete("v9");
            expect(requestClose()).toBe(true);
            expect(h.dialog.close).toHaveBeenCalledWith(dialogId);
            expect(document.querySelector(".jhs-115-chooser")).toBeNull();
        } finally {
            h.scope.dispose();
        }
    });
});
