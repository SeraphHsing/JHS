// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";

function createTestDom(url = "https://javdb.com/v/abc") {
    return new JSDOM("<!doctype html><html><head></head><body></body></html>", { url });
}

function makeJob(overrides = {}) {
    return {
        id: "job-1",
        accountId: "acc-1",
        carNum: "SSIS-001",
        status: "PlanReady",
        blockReason: "",
        errorMessage: "",
        kind: "folder",
        resultFolderId: "9001",
        resultFolderName: "SSIS-001",
        targetFolderId: "5000",
        folderTargetName: "",
        meta: { metaSource: "javdb" },
        warnings: [],
        plan: {
            kind: "folder",
            cleanupBlocked: false,
            cleanupBlockReason: "",
            keeps: [{ fileId: "f-main", name: "ssis-001.mp4", isFolder: false }],
            junk: [
                { fileId: "f-ad", name: "promo.mp4", path: "promo.mp4", reason: "too-small", isFolder: false },
                { fileId: "f-txt", name: "最新地址.txt", path: "最新地址.txt", reason: "ad-keyword", isFolder: false },
                { fileId: "f-img", name: "1024.jpg", path: "1024.jpg", reason: "ad-image", isFolder: false },
                { fileId: "d-junk", name: "#論壇文宣", path: "#論壇文宣", reason: "junk-folder", isFolder: true },
            ],
            renames: [
                {
                    fileId: "f-main",
                    originalName: "ssis-001.mp4",
                    targetName: "SSIS-001-C.mp4",
                    rename: true,
                    skipped: false,
                    reason: "keep",
                },
            ],
        },
        ...overrides,
    };
}

describe("115 organize floating panel & controller", () => {
    const cleanups = [];
    afterEach(() => {
        while (cleanups.length) {
            cleanups.pop()();
        }
    });

    it("maintains import-time purity without DOM or storage side effects", async () => {
        const beforeHead = document.head.innerHTML;
        const beforeBody = document.body.innerHTML;
        const panelMod = await import("../src/ui/detail/one115-organize-panel.js");
        const controllerMod = await import("../src/features/external-bridge/one-one-five-organize-controller.js");
        expect(typeof panelMod.OneOneFiveOrganizePanel).toBe("function");
        expect(typeof panelMod.ONE115_ORGANIZE_PANEL_STYLES).toBe("string");
        expect(typeof controllerMod.OneOneFiveOrganizeController).toBe("function");
        expect(document.head.innerHTML).toBe(beforeHead);
        expect(document.body.innerHTML).toBe(beforeBody);
    });

    it("renders task card, reason labels, rename diff, XSS-safe text, and enforces cleanupBlocked lock", async () => {
        const { OneOneFiveOrganizePanel } = await import("../src/ui/detail/one115-organize-panel.js");
        const dom = createTestDom();
        const xssName = '<img src=x onerror="window.__xss=1">bad.mp4';
        const onCleanup = vi.fn(async () => {});
        const onRename = vi.fn(async () => {});
        const panel = new OneOneFiveOrganizePanel({
            document: dom.window.document,
            window: dom.window,
            getFolderUrl: (job) => `https://115.com/?cid=${job.resultFolderId}`,
            onCleanup,
            onRename,
        });
        cleanups.push(() => panel.dispose());

        const blockedJob = makeJob({
            id: "job-locked",
            carNum: '<script>alert(1)</script>SSIS-002',
            warnings: ["<svg onload=alert(1)>警告"],
            errorMessage: '<img src=x onerror=alert(1)>错误',
            plan: {
                cleanupBlocked: true,
                cleanupBlockReason: "cleanup-would-empty-target",
                keeps: [],
                junk: [{ fileId: "j1", name: xssName, path: xssName, reason: "too-small" }],
                renames: [{ fileId: "r1", originalName: xssName, targetName: "SSIS-002.mp4", rename: true, skipped: false }],
            },
        });
        const readyJob = makeJob();

        panel.setJobs([blockedJob, readyJob]);

        const root = dom.window.document.querySelector('[data-jhs-115-org-panel]');
        expect(root).not.toBeNull();
        expect(root.querySelector('[data-jhs-115-org-title]').textContent).toContain("115 离线整理 (进行中 2 / 完成 0)");

        // XSS protection: no injected img/script/svg inside card content
        expect(root.querySelectorAll("img, script, svg")).toHaveLength(0);

        const lockedCard = root.querySelector('[data-jhs-115-org-job="job-locked"]');
        expect(lockedCard.querySelector('[data-jhs-115-org-lock]').textContent).toContain("清理安全锁");
        const lockedCleanBtn = lockedCard.querySelector('[data-jhs-115-org-action="cleanup"]');
        expect(lockedCleanBtn.disabled).toBe(true);
        lockedCleanBtn.click();
        expect(onCleanup).not.toHaveBeenCalled();

        const readyCard = root.querySelector('[data-jhs-115-org-job="job-1"]');
        const junkText = readyCard.querySelector('[data-jhs-115-org-junk]').textContent;
        expect(junkText).toContain("小于体积阈值");
        expect(junkText).toContain("广告关键词");
        expect(junkText).toContain("广告图片");
        expect(junkText).toContain("垃圾广告目录");

        const renamesEl = readyCard.querySelector('[data-jhs-115-org-renames]');
        expect(renamesEl.querySelector("del").textContent).toBe("ssis-001.mp4");
        expect(renamesEl.querySelector("ins").textContent).toBe("SSIS-001-C.mp4");

        const folderLink = readyCard.querySelector('[data-jhs-115-org-action="open-folder"]');
        expect(folderLink.getAttribute("href")).toBe("https://115.com/?cid=9001");
        expect(folderLink.getAttribute("target")).toBe("_blank");
        expect(folderLink.getAttribute("rel")).toBe("noopener noreferrer");

        readyCard.querySelector('[data-jhs-115-org-action="cleanup"]').click();
        await Promise.resolve();
        expect(onCleanup).toHaveBeenCalledWith("job-1");
    });

    it("rejects non-https://115.com/ folder URLs", async () => {
        const { OneOneFiveOrganizePanel } = await import("../src/ui/detail/one115-organize-panel.js");
        const dom = createTestDom();
        const panel = new OneOneFiveOrganizePanel({
            document: dom.window.document,
            window: dom.window,
            getFolderUrl: (job) => (job.id === "bad-js" ? "javascript:alert(1)" : "https://evil.example/cid=1"),
        });
        cleanups.push(() => panel.dispose());

        panel.setJobs([makeJob({ id: "bad-js" }), makeJob({ id: "bad-host" })]);
        expect(dom.window.document.querySelectorAll('[data-jhs-115-org-action="open-folder"]')).toHaveLength(0);
    });

    it("validates inline single-rename input and submits valid filename", async () => {
        const { OneOneFiveOrganizePanel } = await import("../src/ui/detail/one115-organize-panel.js");
        const dom = createTestDom();
        const onSingleRename = vi.fn(async () => {});
        const panel = new OneOneFiveOrganizePanel({
            document: dom.window.document,
            window: dom.window,
            onSingleRename,
        });
        cleanups.push(() => panel.dispose());

        panel.setJobs([makeJob()]);
        const getCard = () => dom.window.document.querySelector('[data-jhs-115-org-job="job-1"]');
        getCard().querySelector('[data-jhs-115-org-single-rename="f-main"]').click();

        const input = () => getCard().querySelector('[data-jhs-115-org-rename-input]');
        const confirmBtn = () => getCard().querySelector('[data-jhs-115-org-rename-confirm]');
        expect(input().value).toBe("SSIS-001-C.mp4");

        input().value = "   ";
        confirmBtn().click();
        expect(onSingleRename).not.toHaveBeenCalled();
        expect(getCard().querySelector('[data-jhs-115-org-rename-error]').textContent).toContain("不能为空");

        input().value = "bad/name.mp4";
        confirmBtn().click();
        expect(onSingleRename).not.toHaveBeenCalled();
        expect(getCard().querySelector('[data-jhs-115-org-rename-error]').textContent).toContain("不能包含");

        input().value = "SSIS-001-4K.mp4";
        confirmBtn().click();
        await Promise.resolve();
        expect(onSingleRename).toHaveBeenCalledWith("job-1", "f-main", "SSIS-001-4K.mp4");
    });

    it("supports desktop expand/collapse, hover pause, and 2s auto-collapse on terminal jobs (paused while editing)", async () => {
        vi.useFakeTimers();
        cleanups.push(() => vi.useRealTimers());
        const { OneOneFiveOrganizePanel } = await import("../src/ui/detail/one115-organize-panel.js");
        const dom = createTestDom();
        const panel = new OneOneFiveOrganizePanel({
            document: dom.window.document,
            window: dom.window,
            autoCollapseMs: 2000,
        });
        cleanups.push(() => panel.dispose());

        const doneJob = makeJob({ status: "Done" });
        panel.setJobs([doneJob]);
        const root = dom.window.document.querySelector('[data-jhs-115-org-panel]');
        expect(panel.isCollapsed()).toBe(false);

        // Hover pauses timer
        root.dispatchEvent(new dom.window.Event("mouseenter"));
        vi.advanceTimersByTime(2500);
        expect(panel.isCollapsed()).toBe(false);

        // Editing inline rename also pauses timer after mouseleave
        root.querySelector('[data-jhs-115-org-single-rename="f-main"]').click();
        root.dispatchEvent(new dom.window.Event("mouseleave"));
        vi.advanceTimersByTime(2500);
        expect(panel.isCollapsed()).toBe(false);

        // Cancel editing -> timer starts and collapses after 2000ms
        root.querySelector('[data-jhs-115-org-rename-cancel]').click();
        vi.advanceTimersByTime(1999);
        expect(panel.isCollapsed()).toBe(false);
        vi.advanceTimersByTime(1);
        expect(panel.isCollapsed()).toBe(true);
        expect(root.classList.contains("is-collapsed")).toBe(true);

        // Click pill expands back
        root.querySelector('[data-jhs-115-org-pill="desktop"]').click();
        expect(panel.isCollapsed()).toBe(false);
    });

    it("opens mobile drawer via openOwnedDialog and syncs updates while open", async () => {
        const { OneOneFiveOrganizeController } = await import("../src/features/external-bridge/one-one-five-organize-controller.js");
        const dom = createTestDom();
        let currentJobs = [makeJob({ status: "Polling" })];
        const listeners = new Set();
        const organize = {
            getJobs: vi.fn(() => currentJobs),
            subscribe: vi.fn((fn) => { listeners.add(fn); return () => listeners.delete(fn); }),
            start: vi.fn(),
            getFolderUrl: vi.fn((id) => `https://115.com/?cid=${id}`),
        };
        const settings = Object.assign(new dom.window.EventTarget(), {
            snapshot: () => ({ enable115OfflineOrganize: true }),
        });
        let openedOptions = null;
        const dialog = {
            open: vi.fn((opts) => {
                openedOptions = opts;
                const layer = dom.window.document.createElement("div");
                layer.id = "layui-layer1";
                const contentWrap = dom.window.document.createElement("div");
                contentWrap.className = "layui-layer-content";
                contentWrap.append(opts.content);
                layer.append(contentWrap);
                dom.window.document.body.append(layer);
                opts.success?.(layer, 1);
                return 1;
            }),
            close: vi.fn(),
        };
        const styles = { register: vi.fn(() => () => {}) };
        const scope = new LifecycleScope("test:drawer");
        const controller = new OneOneFiveOrganizeController({
            document: dom.window.document,
            window: dom.window,
            organize,
            settings,
            dialog,
            notifications: { ok: vi.fn(), error: vi.fn(), info: vi.fn() },
            styles,
            diagnostics: { recordError: vi.fn() },
            scope,
        });
        cleanups.push(() => scope.dispose());
        controller.start();

        const mobilePill = dom.window.document.querySelector('[data-jhs-115-org-pill="mobile"]');
        expect(mobilePill).not.toBeNull();
        mobilePill.click();

        expect(dialog.open).toHaveBeenCalledTimes(1);
        expect(openedOptions.content.textContent).toContain("轮询下载");

        currentJobs = [makeJob({ status: "Done" })];
        for (const fn of listeners) fn();
        expect(openedOptions.content.textContent).toContain("已完成");
    });

    it("lazily mounts only when enabled or jobs exist, wakes on new active job after close, and cleans up on dispose", async () => {
        const { OneOneFiveOrganizeController } = await import("../src/features/external-bridge/one-one-five-organize-controller.js");
        const dom = createTestDom();
        let enabled = false;
        let currentJobs = [];
        const listeners = new Set();
        const organize = {
            getJobs: vi.fn(() => currentJobs),
            subscribe: vi.fn((fn) => { listeners.add(fn); return () => listeners.delete(fn); }),
            start: vi.fn(),
            runCleanup: vi.fn(async () => ({})),
            runRename: vi.fn(async () => ({})),
            runSingleRename: vi.fn(async () => ({})),
            retryJob: vi.fn(async () => ({})),
            dismissJob: vi.fn(async () => true),
            getFolderUrl: vi.fn((id) => `https://115.com/?cid=${id}`),
        };
        const settings = Object.assign(new dom.window.EventTarget(), {
            snapshot: () => ({ enable115OfflineOrganize: enabled }),
        });
        const releaseStyle = vi.fn();
        const styles = { register: vi.fn(() => releaseStyle) };
        const scope = new LifecycleScope("test:lazy");
        const controller = new OneOneFiveOrganizeController({
            document: dom.window.document,
            window: dom.window,
            organize,
            settings,
            dialog: { open: vi.fn(), close: vi.fn() },
            notifications: { ok: vi.fn(), error: vi.fn(), info: vi.fn() },
            styles,
            diagnostics: { recordError: vi.fn() },
            scope,
        });
        controller.start();

        // Zero residual DOM or style when disabled & no jobs
        expect(dom.window.document.querySelector('[data-jhs-115-org-panel]')).toBeNull();
        expect(styles.register).not.toHaveBeenCalled();

        // Enqueue a job -> auto mounts and starts organize service
        currentJobs = [makeJob({ id: "j1", status: "Queued" })];
        for (const fn of listeners) fn();
        expect(styles.register).toHaveBeenCalledTimes(1);
        expect(organize.start).toHaveBeenCalledTimes(1);
        expect(dom.window.document.querySelector('[data-jhs-115-org-panel]')).not.toBeNull();

        // User closes panel
        dom.window.document.querySelector('[data-jhs-115-org-close]').click();
        expect(dom.window.document.querySelector('[data-jhs-115-org-panel]')).toBeNull();

        // Same job updating doesn't force reopen
        currentJobs = [makeJob({ id: "j1", status: "Polling" })];
        for (const fn of listeners) fn();
        expect(dom.window.document.querySelector('[data-jhs-115-org-panel]')).toBeNull();

        // New active job arrives -> wakes up panel
        currentJobs = [makeJob({ id: "j2", status: "Queued" }), makeJob({ id: "j1", status: "Polling" })];
        for (const fn of listeners) fn();
        expect(dom.window.document.querySelector('[data-jhs-115-org-panel]')).not.toBeNull();

        // Dispose removes DOM, style, and listeners
        controller.dispose();
        expect(dom.window.document.querySelector('[data-jhs-115-org-panel]')).toBeNull();
        expect(styles.register).toHaveBeenCalledTimes(2);
        expect(releaseStyle).toHaveBeenCalledTimes(2);
        expect(listeners.size).toBe(0);
    });

    it("wires controller actions (rename, retry, dismiss, settings toggle) and reports unexpected errors", async () => {
        const { OneOneFiveOrganizeController } = await import("../src/features/external-bridge/one-one-five-organize-controller.js");
        const dom = createTestDom();
        let enabled = false;
        let currentJobs = [
            makeJob({ id: "j-ready", status: "PlanReady" }),
            makeJob({ id: "j-failed", status: "Failed", errorMessage: "轮询超时" }),
        ];
        const listeners = new Set();
        const organize = {
            getJobs: vi.fn(() => currentJobs),
            subscribe: vi.fn((fn) => { listeners.add(fn); return () => listeners.delete(fn); }),
            start: vi.fn(),
            runCleanup: vi.fn(async () => { throw new Error("清理失败测试"); }),
            runRename: vi.fn(async () => ({})),
            runSingleRename: vi.fn(async () => ({})),
            retryJob: vi.fn(async () => ({})),
            dismissJob: vi.fn(async () => true),
            getFolderUrl: vi.fn((id) => `https://115.com/?cid=${id}`),
        };
        const settingsTarget = new dom.window.EventTarget();
        const settings = Object.assign(settingsTarget, {
            snapshot: () => ({ enable115OfflineOrganize: enabled }),
        });
        const notifications = { ok: vi.fn(), error: vi.fn(), info: vi.fn() };
        const diagnostics = { recordError: vi.fn() };
        const styles = { register: vi.fn(() => () => {}) };
        const scope = new LifecycleScope("test:actions");
        const controller = new OneOneFiveOrganizeController({
            document: dom.window.document,
            window: dom.window,
            organize,
            settings,
            dialog: { open: vi.fn(), close: vi.fn() },
            notifications,
            styles,
            diagnostics,
            scope,
        });
        cleanups.push(() => scope.dispose());
        controller.start();

        // Trigger rename on PlanReady card
        const readyCard = dom.window.document.querySelector('[data-jhs-115-org-job="j-ready"]');
        readyCard.querySelector('[data-jhs-115-org-action="rename"]').click();
        await Promise.resolve();
        expect(organize.runRename).toHaveBeenCalledWith("j-ready");
        expect(notifications.ok).toHaveBeenCalledWith("已完成重命名整理");

        // Trigger failing cleanup -> records error + shows error toast
        readyCard.querySelector('[data-jhs-115-org-action="cleanup"]').click();
        await Promise.resolve();
        expect(notifications.error).toHaveBeenCalledWith("清理失败测试");
        expect(diagnostics.recordError).toHaveBeenCalledWith(expect.objectContaining({
            action: "cleanup",
            message: "清理失败测试",
        }));

        // Trigger retry and dismiss on Failed card
        const failedCard = dom.window.document.querySelector('[data-jhs-115-org-job="j-failed"]');
        failedCard.querySelector('[data-jhs-115-org-action="retry"]').click();
        await Promise.resolve();
        expect(organize.retryJob).toHaveBeenCalledWith("j-failed");

        failedCard.querySelector('[data-jhs-115-org-action="dismiss"]').click();
        await Promise.resolve();
        expect(organize.dismissJob).toHaveBeenCalledWith("j-failed");

        // Close and re-enable via settings.changed
        dom.window.document.querySelector('[data-jhs-115-org-close]').click();
        expect(dom.window.document.querySelector('[data-jhs-115-org-panel]')).toBeNull();
        currentJobs = [];
        enabled = true;
        settingsTarget.dispatchEvent(new dom.window.CustomEvent("settings.changed", {
            detail: { names: ["enable115OfflineOrganize"] },
        }));
        expect(dom.window.document.querySelector('[data-jhs-115-org-panel]')).not.toBeNull();
        expect(dom.window.document.querySelector('.jhs-115-org-empty').textContent).toContain("暂无离线整理任务");
    });

    it("keeps action buttons disabled/aria-busy and prevents re-entry across setJobs redraws in desktop and drawer", async () => {
        const { OneOneFiveOrganizePanel } = await import("../src/ui/detail/one115-organize-panel.js");
        const dom = createTestDom();
        const doc = dom.window.document;
        const createDeferred = () => {
            let resolve;
            const promise = new Promise((res) => { resolve = res; });
            return { promise, resolve };
        };

        let cleanupDef = createDeferred();
        let renameDef = createDeferred();
        let singleRenameDef = createDeferred();
        const onCleanup = vi.fn(() => cleanupDef.promise);
        const onRename = vi.fn(() => renameDef.promise);
        const onSingleRename = vi.fn(() => singleRenameDef.promise);

        let drawerHost = null;
        const panel = new OneOneFiveOrganizePanel({
            document: doc,
            window: dom.window,
            onCleanup,
            onRename,
            onSingleRename,
            openDrawer: ({ content, onClose }) => {
                drawerHost = doc.createElement("div");
                drawerHost.append(content);
                doc.body.append(drawerHost);
                return {
                    close: () => {
                        drawerHost?.remove();
                        drawerHost = null;
                        onClose?.();
                    },
                };
            },
        });
        cleanups.push(() => panel.dispose());

        const flushAsync = async () => {
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
        };

        panel.setJobs([makeJob({ id: "job-1", status: "PlanReady" })]);
        panel.openMobileDrawer();

        const desktopBtn = (action) => doc.querySelector(`[data-jhs-115-org-panel] [data-jhs-115-org-job="job-1"] [data-jhs-115-org-action="${action}"]`);
        const drawerBtn = (action) => doc.querySelector(`[data-jhs-115-org-drawer] [data-jhs-115-org-job="job-1"] [data-jhs-115-org-action="${action}"]`);

        // 1. onCleanup in flight + setJobs redraw
        desktopBtn("cleanup").click();
        expect(onCleanup).toHaveBeenCalledTimes(1);
        expect(desktopBtn("cleanup").disabled).toBe(true);
        expect(desktopBtn("cleanup").getAttribute("aria-busy")).toBe("true");
        expect(drawerBtn("cleanup").disabled).toBe(true);
        expect(drawerBtn("cleanup").getAttribute("aria-busy")).toBe("true");

        panel.setJobs([makeJob({ id: "job-1", status: "PlanReady", warnings: ["同步刷新"] })]);
        expect(desktopBtn("cleanup").disabled).toBe(true);
        expect(desktopBtn("cleanup").getAttribute("aria-busy")).toBe("true");
        expect(drawerBtn("cleanup").disabled).toBe(true);
        expect(drawerBtn("cleanup").getAttribute("aria-busy")).toBe("true");
        desktopBtn("cleanup").click();
        drawerBtn("cleanup").click();
        expect(onCleanup).toHaveBeenCalledTimes(1);

        cleanupDef.resolve();
        await flushAsync();
        expect(desktopBtn("cleanup").disabled).toBe(false);
        expect(desktopBtn("cleanup").hasAttribute("aria-busy")).toBe(false);
        expect(drawerBtn("cleanup").disabled).toBe(false);
        expect(drawerBtn("cleanup").hasAttribute("aria-busy")).toBe(false);

        // 2. onRename in flight + setJobs redraw
        desktopBtn("rename").click();
        expect(onRename).toHaveBeenCalledTimes(1);
        panel.setJobs([makeJob({ id: "job-1", status: "PlanReady", warnings: ["二次刷新"] })]);
        expect(desktopBtn("rename").disabled).toBe(true);
        expect(desktopBtn("rename").getAttribute("aria-busy")).toBe("true");
        expect(drawerBtn("rename").disabled).toBe(true);
        expect(drawerBtn("rename").getAttribute("aria-busy")).toBe("true");
        desktopBtn("rename").click();
        drawerBtn("rename").click();
        expect(onRename).toHaveBeenCalledTimes(1);

        renameDef.resolve();
        await flushAsync();
        expect(desktopBtn("rename").disabled).toBe(false);
        expect(desktopBtn("rename").hasAttribute("aria-busy")).toBe(false);

        // 3. onSingleRename in flight + setJobs redraw
        doc.querySelector('[data-jhs-115-org-panel] [data-jhs-115-org-single-rename="f-main"]').click();
        const input = doc.querySelector('[data-jhs-115-org-panel] [data-jhs-115-org-rename-input]');
        input.value = "SSIS-001-FIXED.mp4";
        input.dispatchEvent(new dom.window.Event("input"));
        const desktopConfirm = () => doc.querySelector('[data-jhs-115-org-panel] [data-jhs-115-org-rename-confirm]');
        const drawerConfirm = () => doc.querySelector('[data-jhs-115-org-drawer] [data-jhs-115-org-rename-confirm]');

        desktopConfirm().click();
        expect(onSingleRename).toHaveBeenCalledTimes(1);
        panel.setJobs([makeJob({ id: "job-1", status: "PlanReady", warnings: ["改名期间刷新"] })]);
        expect(desktopConfirm().disabled).toBe(true);
        expect(desktopConfirm().getAttribute("aria-busy")).toBe("true");
        expect(drawerConfirm().disabled).toBe(true);
        expect(drawerConfirm().getAttribute("aria-busy")).toBe("true");
        desktopConfirm().click();
        drawerConfirm().click();
        doc.querySelector('[data-jhs-115-org-panel] [data-jhs-115-org-rename-input]')
            .dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        expect(onSingleRename).toHaveBeenCalledTimes(1);

        singleRenameDef.resolve();
        await flushAsync();
        expect(doc.querySelector('[data-jhs-115-org-rename-input]')).toBeNull();
    });

    it("preserves inline rename draft, focus, and cursor selection across setJobs updates and exits editing on busy stage", async () => {
        const { OneOneFiveOrganizePanel } = await import("../src/ui/detail/one115-organize-panel.js");
        const dom = createTestDom();
        const doc = dom.window.document;
        let drawerHost = null;
        const panel = new OneOneFiveOrganizePanel({
            document: doc,
            window: dom.window,
            openDrawer: ({ content, onClose }) => {
                drawerHost = doc.createElement("div");
                drawerHost.append(content);
                doc.body.append(drawerHost);
                return {
                    close: () => {
                        drawerHost?.remove();
                        drawerHost = null;
                        onClose?.();
                    },
                };
            },
        });
        cleanups.push(() => panel.dispose());

        panel.setJobs([
            makeJob({ id: "job-edit", status: "PlanReady" }),
            makeJob({ id: "job-other", status: "Polling" }),
        ]);

        // Focus inline editor in desktop panel
        doc.querySelector('[data-jhs-115-org-panel] [data-jhs-115-org-job="job-edit"] [data-jhs-115-org-single-rename="f-main"]').click();
        const firstInput = doc.querySelector('[data-jhs-115-org-panel] [data-jhs-115-org-rename-input]');
        firstInput.focus();
        firstInput.value = "SSIS-001-DRAFT.mp4";
        firstInput.dispatchEvent(new dom.window.Event("input"));
        firstInput.setSelectionRange(4, 10);
        expect(doc.activeElement).toBe(firstInput);

        // Other job updates -> DOM rebuilds, draft + focus + selection preserved in desktop input
        panel.setJobs([
            makeJob({ id: "job-edit", status: "PlanReady" }),
            makeJob({ id: "job-other", status: "Done" }),
        ]);
        const nextDesktopInput = doc.querySelector('[data-jhs-115-org-panel] [data-jhs-115-org-rename-input]');
        expect(nextDesktopInput).not.toBeNull();
        expect(nextDesktopInput).not.toBe(firstInput);
        expect(nextDesktopInput.value).toBe("SSIS-001-DRAFT.mp4");
        expect(doc.activeElement).toBe(nextDesktopInput);
        expect(nextDesktopInput.selectionStart).toBe(4);
        expect(nextDesktopInput.selectionEnd).toBe(10);

        // Focus inline editor inside mobile drawer -> survives setJobs without stealing focus back to desktop
        panel.openMobileDrawer();
        const drawerInput = doc.querySelector('[data-jhs-115-org-drawer] [data-jhs-115-org-rename-input]');
        drawerInput.focus();
        drawerInput.value = "SSIS-001-DRAWER.mp4";
        drawerInput.setSelectionRange(2, 7);
        expect(doc.activeElement).toBe(drawerInput);

        panel.setJobs([
            makeJob({ id: "job-edit", status: "PlanReady" }),
            makeJob({ id: "job-other", status: "Failed" }),
        ]);
        const nextDrawerInput = doc.querySelector('[data-jhs-115-org-drawer] [data-jhs-115-org-rename-input]');
        expect(nextDrawerInput).not.toBeNull();
        expect(nextDrawerInput.value).toBe("SSIS-001-DRAWER.mp4");
        expect(doc.activeElement).toBe(nextDrawerInput);
        expect(nextDrawerInput.selectionStart).toBe(2);
        expect(nextDrawerInput.selectionEnd).toBe(7);

        // Target job transitions to Executing -> exits editing automatically and removes inputs
        panel.setJobs([
            makeJob({ id: "job-edit", status: "Executing" }),
            makeJob({ id: "job-other", status: "Failed" }),
        ]);
        expect(doc.querySelectorAll('[data-jhs-115-org-rename-input]')).toHaveLength(0);

        // Subsequent return to PlanReady must not resurrect stale editing state
        panel.setJobs([
            makeJob({ id: "job-edit", status: "PlanReady" }),
            makeJob({ id: "job-other", status: "Failed" }),
        ]);
        expect(doc.querySelectorAll('[data-jhs-115-org-rename-input]')).toHaveLength(0);
    });

    it("opens mobile drawer with anim: -1 and cleans up cleanly across close and reopen", async () => {
        const { OneOneFiveOrganizeController } = await import("../src/features/external-bridge/one-one-five-organize-controller.js");
        const dom = createTestDom();
        const doc = dom.window.document;
        let currentJobs = [makeJob({ status: "PlanReady" })];
        const listeners = new Set();
        const organize = {
            getJobs: vi.fn(() => currentJobs),
            subscribe: vi.fn((fn) => { listeners.add(fn); return () => listeners.delete(fn); }),
            start: vi.fn(),
            getFolderUrl: vi.fn((id) => `https://115.com/?cid=${id}`),
        };
        const settings = Object.assign(new dom.window.EventTarget(), {
            snapshot: () => ({ enable115OfflineOrganize: true }),
        });

        const openedHistory = [];
        let activeLayers = new Map();
        let nextId = 1;
        const dialog = {
            open: vi.fn((opts) => {
                const id = nextId++;
                openedHistory.push(opts);
                const layer = doc.createElement("div");
                layer.id = `layui-layer${id}`;
                const contentWrap = doc.createElement("div");
                contentWrap.className = "layui-layer-content";
                contentWrap.append(opts.content);
                layer.append(contentWrap);
                doc.body.append(layer);
                activeLayers.set(id, { layer, opts });
                opts.success?.(layer, id);
                return id;
            }),
            close: vi.fn((id) => {
                const entry = activeLayers.get(id);
                if (!entry) return;
                activeLayers.delete(id);
                entry.layer.remove();
                entry.opts.end?.();
            }),
        };
        const scope = new LifecycleScope("test:drawer-reopen");
        const controller = new OneOneFiveOrganizeController({
            document: doc,
            window: dom.window,
            organize,
            settings,
            dialog,
            notifications: { ok: vi.fn(), error: vi.fn(), info: vi.fn() },
            styles: { register: vi.fn(() => () => {}) },
            diagnostics: { recordError: vi.fn() },
            scope,
        });
        cleanups.push(() => scope.dispose());
        controller.start();

        const mobilePill = doc.querySelector('[data-jhs-115-org-pill="mobile"]');
        mobilePill.click();
        expect(dialog.open).toHaveBeenCalledTimes(1);
        expect(openedHistory[0].anim).toBe(-1);
        expect(doc.querySelectorAll('[data-jhs-115-org-drawer]')).toHaveLength(1);

        // Close drawer via dialog.close (simulates user closing Layer)
        dialog.close(1);
        expect(doc.querySelectorAll('[data-jhs-115-org-drawer]')).toHaveLength(0);

        // Reopen drawer after close -> clean state, new drawer, anim: -1, no orphan DOM
        mobilePill.click();
        expect(dialog.open).toHaveBeenCalledTimes(2);
        expect(openedHistory[1].anim).toBe(-1);
        expect(doc.querySelectorAll('[data-jhs-115-org-drawer]')).toHaveLength(1);
        expect(doc.querySelector('[data-jhs-115-org-drawer]').textContent).toContain("SSIS-001");
    });

    it("conditionally renders manual picker button and loads candidates for legacy blocked jobs", async () => {
        const { OneOneFiveOrganizePanel } = await import("../src/ui/detail/one115-organize-panel.js");
        const dom = createTestDom();
        const doc = dom.window.document;
        const loadedCandidates = [
            { id: "d1", name: "<img src=x>SSIS-001-C", isFolder: true, size: 0, isNew: true, hint: "match-folder" },
            { id: "f1", name: "ssis-001.mp4", isFolder: false, size: 2_147_483_648, isNew: true, hint: "match-file" },
            { id: "f2", name: "ssis-001.srt", isFolder: false, size: 1536, isNew: true, hint: "misc" },
            { id: "f3", name: "readme.txt", isFolder: false, size: 512, isNew: false, hint: "misc" },
        ];
        const onLoadManualCandidates = vi.fn(async () => loadedCandidates);
        const panel = new OneOneFiveOrganizePanel({
            document: doc,
            window: dom.window,
            onLoadManualCandidates,
        });
        cleanups.push(() => panel.dispose());

        panel.setJobs([
            makeJob({
                id: "job-locks",
                status: "Blocked",
                blockReason: "web-locks-unavailable",
                ambiguousCandidates: [],
                plan: null,
            }),
            makeJob({
                id: "job-legacy-missing",
                status: "Blocked",
                blockReason: "result-not-found",
                ambiguousCandidates: [],
                plan: null,
            }),
            makeJob({
                id: "job-snapshot-incomplete",
                status: "Blocked",
                blockReason: "before-snapshot-incomplete",
                ambiguousCandidates: [],
                plan: null,
            }),
        ]);

        const locksCard = doc.querySelector('[data-jhs-115-org-job="job-locks"]');
        expect(locksCard.querySelector('[data-jhs-115-org-action="pick-target"]')).toBeNull();

        const legacyCard = doc.querySelector('[data-jhs-115-org-job="job-legacy-missing"]');
        const pickBtn = legacyCard.querySelector('[data-jhs-115-org-action="pick-target"]');
        expect(pickBtn).not.toBeNull();
        expect(pickBtn.textContent).toBe("手动选定目录/文件");
        expect(
            doc.querySelector('[data-jhs-115-org-job="job-snapshot-incomplete"] [data-jhs-115-org-action="pick-target"]'),
        ).not.toBeNull();

        pickBtn.click();
        expect(onLoadManualCandidates).toHaveBeenCalledWith("job-legacy-missing");
        await Promise.resolve();
        await Promise.resolve();

        const picker = doc.querySelector('[data-jhs-115-org-job="job-legacy-missing"] .jhs-115-org-picker');
        expect(picker).not.toBeNull();
        expect(picker.querySelectorAll("img, script, svg")).toHaveLength(0);
        const rows = [...picker.querySelectorAll("[data-jhs-115-org-picker-item]")];
        expect(rows).toHaveLength(4);
        expect(rows[0].textContent).toContain("目录");
        expect(rows[0].textContent).toContain("新增");
        expect(rows[0].textContent).toContain("推荐");
        expect(rows[0].textContent).toContain("<img src=x>SSIS-001-C");
        expect(rows[1].textContent).toContain("文件");
        expect(rows[1].textContent).toContain("2.00 GB");
        expect(rows[2].textContent).toContain("1.5 KB");
        expect(rows[3].textContent).toContain("512 B");
        expect(rows[3].textContent).not.toContain("新增");
    });

    it("enforces mutual exclusion between single folder and multi-file selection, presets, refresh, Esc focus return, redraw retention, and submit guard", async () => {
        vi.useFakeTimers();
        cleanups.push(() => vi.useRealTimers());
        const { OneOneFiveOrganizePanel } = await import("../src/ui/detail/one115-organize-panel.js");
        const dom = createTestDom();
        const doc = dom.window.document;
        let pickResolve;
        let pickReject;
        const onLoadManualCandidates = vi.fn(async () => [
            { id: "d1", name: "SSIS-001-C", isFolder: true, size: 0, isNew: true, hint: "match-folder" },
            { id: "f1", name: "ssis-001.mp4", isFolder: false, size: 10 * 1024 * 1024, isNew: true, hint: "match-file" },
            { id: "f2", name: "ssis-001.ass", isFolder: false, size: 2048, isNew: true, hint: "misc" },
        ]);
        const onPickManualTarget = vi.fn(
            () => new Promise((res, rej) => {
                pickResolve = res;
                pickReject = rej;
            }),
        );

        const panel = new OneOneFiveOrganizePanel({
            document: doc,
            window: dom.window,
            autoCollapseMs: 2000,
            onLoadManualCandidates,
            onPickManualTarget,
        });
        cleanups.push(() => panel.dispose());

        const candidates = [
            { id: "d1", name: "SSIS-001-C", isFolder: true, size: 0, isNew: true, hint: "match-folder" },
            { id: "d2", name: "ABP-100", isFolder: true, size: 0, isNew: true, hint: "other-code" },
            { id: "f1", name: "ssis-001.mp4", isFolder: false, size: 10 * 1024 * 1024, isNew: true, hint: "match-file" },
            { id: "f2", name: "ssis-001.ass", isFolder: false, size: 2048, isNew: true, hint: "misc" },
            { id: "f3", name: "abp-100.mp4", isFolder: false, size: 5 * 1024 * 1024, isNew: true, hint: "other-code" },
            { id: "f-old", name: "old-note.txt", isFolder: false, size: 100, isNew: false, hint: "misc" },
        ];
        const blockedJob = (extra = {}) => makeJob({
            id: "job-ambig",
            status: "Blocked",
            blockReason: "ambiguous",
            errorMessage: "目标目录出现多项新增结果，已安全跳过整理",
            ambiguousCandidates: candidates,
            plan: null,
            ...extra,
        });

        panel.setJobs([blockedJob(), makeJob({ id: "job-done", status: "Done" })]);
        const card = () => doc.querySelector('[data-jhs-115-org-job="job-ambig"]');
        const pickBtn = () => card().querySelector('[data-jhs-115-org-action="pick-target"]');
        pickBtn().click();

        const picker = () => card().querySelector(".jhs-115-org-picker");
        const checkbox = (id) => picker().querySelector(`[data-jhs-115-org-picker-item="${id}"] input[type="checkbox"]`);
        const confirmBtn = () => picker().querySelector("[data-jhs-115-org-picker-confirm]");
        expect(picker()).not.toBeNull();
        expect(confirmBtn().disabled).toBe(true);

        // Auto-collapse paused while pickingState is active
        vi.advanceTimersByTime(3000);
        expect(panel.isCollapsed()).toBe(false);

        // Folder mutual exclusion
        checkbox("d1").click();
        expect(checkbox("d1").checked).toBe(true);
        expect(confirmBtn().disabled).toBe(false);
        checkbox("d2").click();
        expect(checkbox("d1").checked).toBe(false);
        expect(checkbox("d2").checked).toBe(true);

        // Switching to files clears selected folder and allows multi-select
        checkbox("f1").click();
        expect(checkbox("d2").checked).toBe(false);
        expect(checkbox("f1").checked).toBe(true);
        checkbox("f2").click();
        expect(checkbox("f1").checked).toBe(true);
        expect(checkbox("f2").checked).toBe(true);

        // Selecting a folder clears selected files
        checkbox("d1").click();
        expect(checkbox("d1").checked).toBe(true);
        expect(checkbox("f1").checked).toBe(false);
        expect(checkbox("f2").checked).toBe(false);

        // Preset: match + misc (includes match-file & misc, excludes other-code & old non-new)
        picker().querySelector('[data-jhs-115-org-picker-preset="match-misc"]').click();
        expect(checkbox("d1").checked).toBe(false);
        expect(checkbox("f1").checked).toBe(true);
        expect(checkbox("f2").checked).toBe(true);
        expect(checkbox("f3").checked).toBe(false);
        expect(checkbox("f-old").checked).toBe(false);

        // Preset: all new files
        picker().querySelector('[data-jhs-115-org-picker-preset="new"]').click();
        expect(checkbox("f1").checked).toBe(true);
        expect(checkbox("f2").checked).toBe(true);
        expect(checkbox("f3").checked).toBe(true);
        expect(checkbox("f-old").checked).toBe(false);

        // Preserves pickingState and selection across setJobs redraw while still Blocked
        panel.setJobs([blockedJob({ warnings: ["同步更新"] }), makeJob({ id: "job-done", status: "Done" })]);
        expect(picker()).not.toBeNull();
        expect(checkbox("f1").checked).toBe(true);
        expect(checkbox("f2").checked).toBe(true);
        expect(checkbox("f3").checked).toBe(true);

        // Refresh prunes disappeared selection (f3 is absent from refreshed result)
        picker().querySelector("[data-jhs-115-org-picker-refresh]").click();
        await Promise.resolve();
        await Promise.resolve();
        expect(onLoadManualCandidates).toHaveBeenCalledWith("job-ambig");
        expect(checkbox("f1").checked).toBe(true);
        expect(checkbox("f2").checked).toBe(true);
        expect(picker().querySelector('[data-jhs-115-org-picker-item="f3"]')).toBeNull();

        // Esc closes picker and returns focus to trigger button
        const inputInPicker = checkbox("f1");
        inputInPicker.focus();
        inputInPicker.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        expect(picker()).toBeNull();
        expect(doc.activeElement).toBe(pickBtn());

        // Reopen, select, test submit busy guard, error retention, and success cleanup
        pickBtn().click();
        picker().querySelector('[data-jhs-115-org-picker-preset="match-misc"]').click();
        confirmBtn().click();
        expect(onPickManualTarget).toHaveBeenCalledTimes(1);
        expect(onPickManualTarget).toHaveBeenCalledWith("job-ambig", { itemIds: ["f1", "f2"] });
        expect(confirmBtn().disabled).toBe(true);
        expect(confirmBtn().getAttribute("aria-busy")).toBe("true");
        confirmBtn().click();
        expect(onPickManualTarget).toHaveBeenCalledTimes(1);

        pickReject(new Error("目标条目已失效"));
        await Promise.resolve();
        await Promise.resolve();
        expect(picker()).not.toBeNull();
        expect(picker().querySelector("[data-jhs-115-org-picker-error]").textContent).toContain("目标条目已失效");
        expect(confirmBtn().disabled).toBe(false);

        confirmBtn().click();
        expect(onPickManualTarget).toHaveBeenCalledTimes(2);
        pickResolve({});
        await Promise.resolve();
        await Promise.resolve();
        expect(picker()).toBeNull();

        // Also test leaving Blocked automatically clears pickingState across setJobs
        pickBtn().click();
        expect(picker()).not.toBeNull();
        panel.setJobs([makeJob({ id: "job-ambig", status: "Settling" })]);
        expect(card().querySelector(".jhs-115-org-picker")).toBeNull();
    });

    it("wires controller onLoadManualCandidates and onPickManualTarget to organize service", async () => {
        const { OneOneFiveOrganizeController } = await import("../src/features/external-bridge/one-one-five-organize-controller.js");
        const dom = createTestDom();
        const doc = dom.window.document;
        let currentJobs = [
            makeJob({
                id: "job-ctrl",
                status: "Blocked",
                blockReason: "ambiguous",
                ambiguousCandidates: [
                    { id: "d1", name: "SSIS-001", isFolder: true, size: 0, isNew: true, hint: "match-folder" },
                ],
                plan: null,
            }),
        ];
        const listeners = new Set();
        const organize = {
            getJobs: vi.fn(() => currentJobs),
            subscribe: vi.fn((fn) => { listeners.add(fn); return () => listeners.delete(fn); }),
            start: vi.fn(),
            getFolderUrl: vi.fn((id) => `https://115.com/?cid=${id}`),
            listManualTargetCandidates: vi.fn(async () => [
                { id: "d1", name: "SSIS-001", isFolder: true, size: 0, isNew: true, hint: "match-folder" },
                { id: "f1", name: "ssis-001.mp4", isFolder: false, size: 1024, isNew: true, hint: "match-file" },
            ]),
            selectManualTarget: vi.fn(async () => ({ id: "job-ctrl", status: "Settling" })),
        };
        const settings = Object.assign(new dom.window.EventTarget(), {
            snapshot: () => ({ enable115OfflineOrganize: true }),
        });
        const notifications = { ok: vi.fn(), error: vi.fn(), info: vi.fn() };
        const diagnostics = { recordError: vi.fn() };
        const scope = new LifecycleScope("test:manual-pick");
        const controller = new OneOneFiveOrganizeController({
            document: doc,
            window: dom.window,
            organize,
            settings,
            dialog: { open: vi.fn(), close: vi.fn() },
            notifications,
            styles: { register: vi.fn(() => () => {}) },
            diagnostics,
            scope,
        });
        cleanups.push(() => scope.dispose());
        controller.start();

        doc.querySelector('[data-jhs-115-org-job="job-ctrl"] [data-jhs-115-org-action="pick-target"]').click();
        doc.querySelector("[data-jhs-115-org-picker-refresh]").click();
        await Promise.resolve();
        await Promise.resolve();
        expect(organize.listManualTargetCandidates).toHaveBeenCalledWith("job-ctrl");

        doc.querySelector('[data-jhs-115-org-picker-item="f1"] input[type="checkbox"]').click();
        doc.querySelector("[data-jhs-115-org-picker-confirm]").click();
        await Promise.resolve();
        await Promise.resolve();
        expect(organize.selectManualTarget).toHaveBeenCalledWith("job-ctrl", { itemIds: ["f1"] });
        expect(notifications.ok).toHaveBeenCalledWith("已选定整理目标");
    });

    it("handles candidate loading failures, cancel button auto-collapse recovery, loading re-entry guard, preset folder fallbacks, and mobile drawer Esc focus return", async () => {
        vi.useFakeTimers();
        cleanups.push(() => vi.useRealTimers());
        const { OneOneFiveOrganizePanel } = await import("../src/ui/detail/one115-organize-panel.js");
        const dom = createTestDom();
        const doc = dom.window.document;

        let rejectLoad;
        let resolveRefresh;
        let loadCallCount = 0;
        const onLoadManualCandidates = vi.fn(() => {
            loadCallCount += 1;
            if (loadCallCount === 1) {
                return new Promise((_res, rej) => { rejectLoad = rej; });
            }
            if (loadCallCount === 2) {
                return new Promise((res) => { resolveRefresh = res; });
            }
            return Promise.resolve([]);
        });

        const panel = new OneOneFiveOrganizePanel({
            document: doc,
            window: dom.window,
            autoCollapseMs: 2000,
            onLoadManualCandidates,
            openDrawer: ({ content, onClose }) => {
                const shell = doc.createElement("div");
                shell.append(content);
                doc.body.append(shell);
                return { close: () => { shell.remove(); onClose(); } };
            },
        });
        cleanups.push(() => panel.dispose());

        panel.setJobs([
            makeJob({
                id: "job-load-err",
                status: "Blocked",
                blockReason: "result-not-found",
                ambiguousCandidates: [],
                plan: null,
            }),
            makeJob({
                id: "job-folder-preset",
                status: "Blocked",
                blockReason: "ambiguous",
                ambiguousCandidates: [
                    { id: "dir-only-match", name: "SSIS-001", isFolder: true, size: 0, isNew: true, hint: "match-folder" },
                    { id: "dir-other", name: "ABP-100", isFolder: true, size: 0, isNew: true, hint: "other-code" },
                ],
                plan: null,
            }),
            makeJob({
                id: "job-legacy-non-new",
                status: "Blocked",
                blockReason: "ambiguous",
                ambiguousCandidates: [
                    { id: "f-match-old", name: "ssis-002.mp4", isFolder: false, size: 1024, isNew: false, hint: "match-file" },
                    { id: "f-misc-old", name: "ssis-002.srt", isFolder: false, size: 256, isNew: false, hint: "misc" },
                    { id: "f-other-old", name: "abp-200.mp4", isFolder: false, size: 1024, isNew: false, hint: "other-code" },
                ],
                plan: null,
            }),
        ]);

        // 1. Candidate loading failure shows error inside picker and supports retry refresh with loading re-entry guard
        const errCard = () => doc.querySelector('[data-jhs-115-org-job="job-load-err"]');
        errCard().querySelector('[data-jhs-115-org-action="pick-target"]').click();
        expect(errCard().querySelector(".jhs-115-org-picker__status").textContent).toContain("正在读取网盘目录候选");
        expect(errCard().querySelector("[data-jhs-115-org-picker-refresh]").getAttribute("aria-busy")).toBe("true");

        rejectLoad(new Error("目录接口超时"));
        await Promise.resolve();
        await Promise.resolve();
        expect(errCard().querySelector("[data-jhs-115-org-picker-error]").textContent).toContain("目录接口超时");
        expect(errCard().querySelector("[data-jhs-115-org-picker-refresh]").disabled).toBe(false);

        // Refresh starts loading and ignores duplicate refresh clicks while loading
        errCard().querySelector("[data-jhs-115-org-picker-refresh]").click();
        errCard().querySelector("[data-jhs-115-org-picker-refresh]").click();
        expect(onLoadManualCandidates).toHaveBeenCalledTimes(2);
        resolveRefresh([
            { id: "dir-loaded", name: "SSIS-001-Loaded", isFolder: true, size: 0, isNew: true, hint: "match-folder" },
        ]);
        await Promise.resolve();
        await Promise.resolve();
        expect(errCard().querySelector('[data-jhs-115-org-picker-item="dir-loaded"]')).not.toBeNull();

        // 2. Cancel button closes picker and resumes auto-collapse timer
        errCard().querySelector("[data-jhs-115-org-picker-cancel]").click();
        expect(errCard().querySelector(".jhs-115-org-picker")).toBeNull();
        vi.advanceTimersByTime(2100);
        expect(panel.isCollapsed()).toBe(true);
        panel.expand();

        // 3. Preset fallbacks when only folders exist ("new" & "match-misc") and when no items have isNew=true
        const folderCard = () => doc.querySelector('[data-jhs-115-org-job="job-folder-preset"]');
        folderCard().querySelector('[data-jhs-115-org-action="pick-target"]').click();
        folderCard().querySelector('[data-jhs-115-org-picker-preset="new"]').click();
        expect(folderCard().querySelector('[data-jhs-115-org-picker-item="dir-only-match"] input').checked).toBe(true);
        expect(folderCard().querySelector('[data-jhs-115-org-picker-item="dir-other"] input').checked).toBe(false);

        folderCard().querySelector('[data-jhs-115-org-picker-item="dir-other"] input').click();
        folderCard().querySelector('[data-jhs-115-org-picker-preset="match-misc"]').click();
        expect(folderCard().querySelector('[data-jhs-115-org-picker-item="dir-only-match"] input').checked).toBe(true);

        const nonNewCard = () => doc.querySelector('[data-jhs-115-org-job="job-legacy-non-new"]');
        nonNewCard().querySelector('[data-jhs-115-org-action="pick-target"]').click();
        nonNewCard().querySelector('[data-jhs-115-org-picker-preset="match-misc"]').click();
        expect(nonNewCard().querySelector('[data-jhs-115-org-picker-item="f-match-old"] input').checked).toBe(true);
        expect(nonNewCard().querySelector('[data-jhs-115-org-picker-item="f-misc-old"] input').checked).toBe(true);
        expect(nonNewCard().querySelector('[data-jhs-115-org-picker-item="f-other-old"] input').checked).toBe(false);

        // 4. Mobile drawer Esc closes picker and returns focus to drawer's trigger button
        panel.openMobileDrawer();
        const drawer = doc.querySelector("[data-jhs-115-org-drawer]");
        const drawerPickBtn = () => drawer.querySelector('[data-jhs-115-org-job="job-folder-preset"] [data-jhs-115-org-action="pick-target"]');
        drawerPickBtn().click();
        const drawerCheckbox = drawer.querySelector('[data-jhs-115-org-job="job-folder-preset"] [data-jhs-115-org-picker-item="dir-only-match"] input');
        expect(drawerCheckbox).not.toBeNull();
        drawerCheckbox.focus();
        drawerCheckbox.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        expect(drawer.querySelector(".jhs-115-org-picker")).toBeNull();
        expect(doc.activeElement).toBe(drawerPickBtn());
    });

    it("renders scrape summary and re-scrape button on Done jobs with valid target, enforces busy guard, and wires controller onScrape", async () => {
        const { OneOneFiveOrganizePanel } = await import("../src/ui/detail/one115-organize-panel.js");
        const { OneOneFiveOrganizeController } = await import("../src/features/external-bridge/one-one-five-organize-controller.js");
        const dom = createTestDom();
        const doc = dom.window.document;

        let resolveScrape = () => {};
        const onScrape = vi.fn(() => new Promise((resolve) => { resolveScrape = resolve; }));
        const panel = new OneOneFiveOrganizePanel({
            document: doc,
            window: dom.window,
            onScrape,
        });
        cleanups.push(() => panel.dispose());

        const doneWithScrape = makeJob({
            id: "job-done-ok",
            status: "Done",
            resultFolderId: "9001",
            scrape: {
                status: "partial",
                uploadedCount: 3,
                skippedCount: 1,
                warnings: ['<img src=x onerror="window.__xss=1">缺剧照'],
                updatedAt: 1000,
            },
        });
        const doneNoTarget = makeJob({
            id: "job-done-empty",
            status: "Done",
            kind: "folder",
            resultFolderId: "",
            resultItemId: "",
            bundleItemIds: [],
            targetFolderId: "",
            plan: null,
        });
        const runningJob = makeJob({
            id: "job-running",
            status: "Executing",
            resultFolderId: "9002",
        });
        panel.setJobs([doneWithScrape, doneNoTarget, runningJob]);

        const okCard = () => doc.querySelector('[data-jhs-115-org-job="job-done-ok"]');
        const emptyCard = doc.querySelector('[data-jhs-115-org-job="job-done-empty"]');
        const runningCard = doc.querySelector('[data-jhs-115-org-job="job-running"]');

        const scrapeSummary = okCard().querySelector(".jhs-115-org-scrape");
        expect(scrapeSummary).not.toBeNull();
        expect(scrapeSummary.textContent).toContain("3");
        expect(scrapeSummary.textContent).toContain("缺剧照");
        expect(scrapeSummary.querySelector("img")).toBeNull();
        expect(scrapeSummary.querySelector("[style]")).toBeNull();

        const scrapeBtn = () => okCard().querySelector('[data-jhs-115-org-action="scrape"]');
        expect(scrapeBtn()).not.toBeNull();
        expect(scrapeBtn().textContent).toBe("重新补刮");
        expect(scrapeBtn().getAttribute("style")).toBeNull();

        expect(emptyCard.querySelector('[data-jhs-115-org-action="scrape"]')).toBeNull();
        expect(runningCard.querySelector('[data-jhs-115-org-action="scrape"]')).toBeNull();

        // Busy guard across redraws
        scrapeBtn().click();
        expect(onScrape).toHaveBeenCalledTimes(1);
        expect(onScrape).toHaveBeenCalledWith("job-done-ok");
        expect(scrapeBtn().disabled).toBe(true);
        expect(scrapeBtn().getAttribute("aria-busy")).toBe("true");

        panel.setJobs([doneWithScrape, doneNoTarget, runningJob]);
        expect(scrapeBtn().disabled).toBe(true);
        expect(scrapeBtn().getAttribute("aria-busy")).toBe("true");
        scrapeBtn().click();
        expect(onScrape).toHaveBeenCalledTimes(1);

        resolveScrape();
        await Promise.resolve();
        await Promise.resolve();
        expect(scrapeBtn().disabled).toBe(false);

        // Controller wiring
        const dom2 = createTestDom();
        const runScrape = vi.fn(async () => {});
        const notifications = { ok: vi.fn(), error: vi.fn() };
        const controller = new OneOneFiveOrganizeController({
            document: dom2.window.document,
            window: dom2.window,
            organize: {
                getJobs: () => [doneWithScrape],
                getFolderUrl: (id) => `https://115.com/?cid=${id}`,
                subscribe: () => () => {},
                start: () => {},
                runScrape,
            },
            settings: { snapshot: () => ({ enable115OfflineOrganize: true }) },
            notifications,
        });
        cleanups.push(() => controller.dispose());
        controller.start();

        const ctrlBtn = dom2.window.document.querySelector('[data-jhs-115-org-job="job-done-ok"] [data-jhs-115-org-action="scrape"]');
        expect(ctrlBtn).not.toBeNull();
        ctrlBtn.click();
        await Promise.resolve();
        await Promise.resolve();
        expect(runScrape).toHaveBeenCalledWith("job-done-ok");
        expect(notifications.ok).toHaveBeenCalled();
    });

    it("renders all 4 scrape statuses, clamps Infinity counts, aligns hasJobScrapeTarget with job.kind, and uses token gap", async () => {
        const { OneOneFiveOrganizePanel, ONE115_ORGANIZE_PANEL_STYLES } = await import("../src/ui/detail/one115-organize-panel.js");
        expect(ONE115_ORGANIZE_PANEL_STYLES).toMatch(/\.jhs-115-org-scrape__warnings\s*\{[^}]*gap:\s*var\(--jhs-space-1\)/);
        expect(ONE115_ORGANIZE_PANEL_STYLES).not.toMatch(/\.jhs-115-org-scrape__warnings\s*\{[^}]*gap:\s*2px/);

        const dom = createTestDom();
        const doc = dom.window.document;
        const panel = new OneOneFiveOrganizePanel({ document: doc, window: dom.window });
        cleanups.push(() => panel.dispose());

        const jobs = [
            makeJob({ id: "s-done", status: "Done", kind: "folder", resultFolderId: "9001", scrape: { status: "done", uploadedCount: 4, skippedCount: 0, warnings: [], updatedAt: 1 } }),
            makeJob({ id: "s-partial", status: "Done", kind: "folder", resultFolderId: "9002", scrape: { status: "partial", uploadedCount: Infinity, skippedCount: -Infinity, warnings: ["部分失败"], updatedAt: 2 } }),
            makeJob({ id: "s-skipped", status: "Done", kind: "folder", resultFolderId: "9003", scrape: { status: "skipped", uploadedCount: 0, skippedCount: 0, warnings: [], updatedAt: 3 } }),
            makeJob({ id: "s-failed", status: "Done", kind: "folder", resultFolderId: "9004", scrape: { status: "failed", uploadedCount: 0, skippedCount: 0, warnings: ["网络异常"], updatedAt: 4 } }),
            // Mismatched kind/id pairs that must NOT show re-scrape
            makeJob({ id: "k-flat-bad", status: "Done", kind: "flat", targetFolderId: "100", resultFolderId: "9005", resultItemId: "", plan: null }),
            makeJob({ id: "k-bundle-bad", status: "Done", kind: "flat-bundle", targetFolderId: "100", resultFolderId: "9006", bundleItemIds: [], plan: null }),
            makeJob({ id: "k-folder-bad", status: "Done", kind: "folder", targetFolderId: "100", resultFolderId: "", resultItemId: "item-1", plan: null }),
            makeJob({ id: "k-unknown-bad", status: "Done", kind: "unknown-kind", targetFolderId: "100", resultFolderId: "9007", plan: null }),
            // Valid kind/id pairs that MUST show re-scrape
            makeJob({ id: "k-flat-ok", status: "Done", kind: "flat", targetFolderId: "100", resultFolderId: "", resultItemId: "item-ok", plan: null }),
            makeJob({ id: "k-bundle-ok", status: "Done", kind: "flat-bundle", targetFolderId: "100", resultFolderId: "", bundleItemIds: ["b1"], plan: null }),
            makeJob({ id: "k-flatten-ok", status: "Done", kind: "folder", targetFolderId: "100", resultFolderId: "", plan: { flattenPlan: { enabled: true } } }),
        ];
        panel.setJobs(jobs);

        expect(doc.querySelector('[data-jhs-115-org-job="s-done"] [data-jhs-115-org-scrape="done"]')?.textContent).toContain("刮削完成 4 项");
        const partialText = doc.querySelector('[data-jhs-115-org-job="s-partial"] [data-jhs-115-org-scrape="partial"]')?.textContent ?? "";
        expect(partialText).toContain("刮削部分完成");
        expect(partialText).not.toContain("Infinity");
        expect(doc.querySelector('[data-jhs-115-org-job="s-skipped"] [data-jhs-115-org-scrape="skipped"]')?.textContent).toContain("刮削已跳过");
        expect(doc.querySelector('[data-jhs-115-org-job="s-failed"] [data-jhs-115-org-scrape="failed"]')?.textContent).toContain("刮削失败");

        for (const id of ["k-flat-bad", "k-bundle-bad", "k-folder-bad", "k-unknown-bad"]) {
            expect(doc.querySelector(`[data-jhs-115-org-job="${id}"] [data-jhs-115-org-action="scrape"]`)).toBeNull();
        }
        for (const id of ["k-flat-ok", "k-bundle-ok", "k-flatten-ok"]) {
            expect(doc.querySelector(`[data-jhs-115-org-job="${id}"] [data-jhs-115-org-action="scrape"]`)).not.toBeNull();
        }
    });

    it("unlocks re-scrape button and reports error when controller runScrape rejects", async () => {
        const { OneOneFiveOrganizeController } = await import("../src/features/external-bridge/one-one-five-organize-controller.js");
        const dom = createTestDom();
        const doc = dom.window.document;
        const job = makeJob({ id: "job-reject-scrape", status: "Done", kind: "folder", resultFolderId: "9010" });
        let rejectScrape = () => {};
        const runScrape = vi.fn(() => new Promise((_resolve, reject) => { rejectScrape = reject; }));
        const notifications = { ok: vi.fn(), error: vi.fn() };
        const controller = new OneOneFiveOrganizeController({
            document: doc,
            window: dom.window,
            organize: {
                getJobs: () => [job],
                getFolderUrl: (id) => `https://115.com/?cid=${id}`,
                subscribe: () => () => {},
                start: () => {},
                runScrape,
            },
            settings: { snapshot: () => ({ enable115OfflineOrganize: true }) },
            notifications,
        });
        cleanups.push(() => controller.dispose());
        controller.start();

        const btn = () => doc.querySelector('[data-jhs-115-org-job="job-reject-scrape"] [data-jhs-115-org-action="scrape"]');
        btn().click();
        expect(btn().disabled).toBe(true);
        expect(btn().getAttribute("aria-busy")).toBe("true");

        rejectScrape(new Error("115 账号已切换"));
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(notifications.error).toHaveBeenCalledWith("115 账号已切换");
        expect(btn().disabled).toBe(false);
        expect(btn().getAttribute("aria-busy")).toBeNull();
    });

    it("reports controller notifications matching returned job.scrape.status for soft results", async () => {
        const { OneOneFiveOrganizeController } = await import("../src/features/external-bridge/one-one-five-organize-controller.js");
        const cases = [
            { status: "done", expectChannel: "ok", expectText: "已完成重新补刮" },
            { status: "partial", expectChannel: "info", expectText: "部分完成" },
            { status: "skipped", expectChannel: "info", expectText: "跳过" },
            { status: "failed", expectChannel: "error", expectText: "失败" },
        ];
        for (const c of cases) {
            const dom = createTestDom();
            const doc = dom.window.document;
            const job = makeJob({ id: `job-status-${c.status}`, status: "Done", kind: "folder", resultFolderId: "9020" });
            const notifications = { ok: vi.fn(), info: vi.fn(), error: vi.fn() };
            const controller = new OneOneFiveOrganizeController({
                document: doc,
                window: dom.window,
                organize: {
                    getJobs: () => [job],
                    getFolderUrl: (id) => `https://115.com/?cid=${id}`,
                    subscribe: () => () => {},
                    start: () => {},
                    runScrape: vi.fn(async () => ({ ...job, scrape: { status: c.status, uploadedCount: 0, skippedCount: 0, warnings: [], updatedAt: 1 } })),
                },
                settings: { snapshot: () => ({ enable115OfflineOrganize: true }) },
                notifications,
            });
            cleanups.push(() => controller.dispose());
            controller.start();

            doc.querySelector(`[data-jhs-115-org-job="${job.id}"] [data-jhs-115-org-action="scrape"]`).click();
            await new Promise((resolve) => setTimeout(resolve, 0));
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(notifications[c.expectChannel]).toHaveBeenCalledTimes(1);
            expect(notifications[c.expectChannel].mock.calls[0][0]).toContain(c.expectText);
            for (const ch of ["ok", "info", "error"]) {
                if (ch !== c.expectChannel) expect(notifications[ch]).not.toHaveBeenCalled();
            }
        }
    });

    it("excludes picker items from global label rules and locks grid auto rows and checkbox shrink", async () => {
        const { buildUiPrimitivesCss } = await import("../src/core/ui-primitives-styles.js");
        const { ONE115_ORGANIZE_PANEL_STYLES } = await import("../src/ui/detail/one115-organize-panel.js");

        const primitivesCss = buildUiPrimitivesCss();
        const matches = primitivesCss.match(
            /label:not\(\.jhs-setting-row,\.jhs-115-org-picker__item\):has\(/g,
        ) || [];
        expect(matches).toHaveLength(2);
        expect(primitivesCss).not.toMatch(/label:not\(\.jhs-setting-row\):has\(/);

        expect(ONE115_ORGANIZE_PANEL_STYLES).toMatch(/\.jhs-115-org-picker__list\s*\{[^}]*grid-auto-rows:\s*max-content;/s);
        expect(ONE115_ORGANIZE_PANEL_STYLES).toMatch(/\.jhs-115-org-picker__list\s*\{[^}]*align-content:\s*start;/s);
        expect(ONE115_ORGANIZE_PANEL_STYLES).toMatch(/\.jhs-115-org-picker__item\s*\{[^}]*margin:\s*0;/s);
        expect(ONE115_ORGANIZE_PANEL_STYLES).toMatch(/\.jhs-115-org-picker__check\s*\{[^}]*flex-shrink:\s*0;/s);
        expect(ONE115_ORGANIZE_PANEL_STYLES).toMatch(
            /\.jhs-115-org-drawer\s+\.jhs-115-org-picker__item\s*\{[^}]*min-height:\s*var\(--jhs-touch-target\);/s,
        );
    });

    it("enables manual picker for truncated/failed snapshot reasons and disambiguates multi-magnet cards", async () => {
        const { OneOneFiveOrganizePanel } = await import("../src/ui/detail/one115-organize-panel.js");
        const dom = createTestDom();
        const doc = dom.window.document;
        const panel = new OneOneFiveOrganizePanel({ document: doc, window: dom.window });
        cleanups.push(() => panel.dispose());

        const longTaskName = "第一會所新片@SIS001@(SOD)(AVSA-472)超长标题用于测试截断摘要刚好超过四十八个字符边界123456";
        panel.setJobs([
            makeJob({
                id: "job-mag-1",
                carNum: "AVSA-472",
                status: "Blocked",
                blockReason: "before-snapshot-truncated",
                beforeSnapshotTruncated: true,
                taskName: longTaskName,
                infoHash: "a1b2c3d4e5f69f0e",
                taskId: "task-999999",
                ambiguousCandidates: [],
                plan: null,
            }),
            makeJob({
                id: "job-mag-2",
                carNum: "AVSA-472",
                status: "Blocked",
                blockReason: "before-snapshot-failed",
                beforeSnapshotFailed: true,
                taskName: '<img src=x onerror="window.__xss=1">AVSA-472.2160p',
                infoHash: "",
                taskId: "9988123456",
                ambiguousCandidates: [],
                plan: null,
            }),
            makeJob({
                id: "job-no-meta",
                carNum: "SSIS-009",
                status: "Done",
                taskName: "",
                infoHash: "",
                taskId: "",
            }),
        ]);

        const card1 = doc.querySelector('[data-jhs-115-org-job="job-mag-1"]');
        const card2 = doc.querySelector('[data-jhs-115-org-job="job-mag-2"]');
        const card3 = doc.querySelector('[data-jhs-115-org-job="job-no-meta"]');

        expect(card1.querySelector('[data-jhs-115-org-action="pick-target"]')).not.toBeNull();
        expect(card2.querySelector('[data-jhs-115-org-action="pick-target"]')).not.toBeNull();

        const meta1 = card1.querySelector(".jhs-115-org-card__meta");
        const meta2 = card2.querySelector(".jhs-115-org-card__meta");
        expect(meta1).not.toBeNull();
        expect(meta2).not.toBeNull();
        expect(meta1.textContent).toContain("hash a1b2…9f0e");
        const [summary1] = meta1.textContent.split(" · ");
        expect(Array.from(summary1).length).toBeLessThanOrEqual(48);
        expect(summary1.endsWith("…")).toBe(true);

        expect(meta2.textContent).toContain("id …123456");
        expect(meta2.textContent).toContain('<img src=x onerror="window.__xss=1">AVSA-472.21…');
        expect(card2.querySelectorAll("img, script, svg")).toHaveLength(0);
        expect(meta1.textContent).not.toBe(meta2.textContent);

        expect(card3.querySelector(".jhs-115-org-card__meta")).toBeNull();
    });

    it("disables new-only preset and narrows match-misc preset when snapshot is truncated or failed", async () => {
        const { OneOneFiveOrganizePanel } = await import("../src/ui/detail/one115-organize-panel.js");
        const dom = createTestDom();
        const doc = dom.window.document;
        const panel = new OneOneFiveOrganizePanel({ document: doc, window: dom.window });
        cleanups.push(() => panel.dispose());

        panel.setJobs([
            makeJob({
                id: "job-trunc-files",
                status: "Blocked",
                blockReason: "before-snapshot-truncated",
                beforeSnapshotTruncated: true,
                plan: null,
                ambiguousCandidates: [
                    { id: "d-match", name: "AVSA-472", isFolder: true, size: 0, isNew: false, hint: "match-folder" },
                    { id: "f-match-old", name: "AVSA-472.mp4", isFolder: false, size: 2_000_000, isNew: false, hint: "match-file" },
                    { id: "f-misc-new", name: "promo.srt", isFolder: false, size: 1024, isNew: true, hint: "misc" },
                    { id: "f-other-new", name: "OTHER-1.mp4", isFolder: false, size: 1_000_000, isNew: true, hint: "other-code" },
                ],
            }),
            makeJob({
                id: "job-fail-folder",
                status: "Blocked",
                blockReason: "before-snapshot-failed",
                beforeSnapshotFailed: true,
                plan: null,
                ambiguousCandidates: [
                    { id: "d-match-only", name: "AVSA-472", isFolder: true, size: 0, isNew: false, hint: "match-folder" },
                    { id: "f-misc-only", name: "readme.txt", isFolder: false, size: 512, isNew: true, hint: "misc" },
                ],
            }),
        ]);

        const cardFiles = () => doc.querySelector('[data-jhs-115-org-job="job-trunc-files"]');
        cardFiles().querySelector('[data-jhs-115-org-action="pick-target"]').click();
        const pickerFiles = () => cardFiles().querySelector(".jhs-115-org-picker");
        const newBtnFiles = pickerFiles().querySelector('[data-jhs-115-org-picker-preset="new"]');
        expect(newBtnFiles.disabled).toBe(true);
        expect(newBtnFiles.getAttribute("title")).toBe("快照不完整，已禁用按新增盲选");
        expect(pickerFiles().textContent).toContain("快照不完整，已禁用按新增盲选");

        panel.applyPickerPreset("new");
        expect(pickerFiles().querySelectorAll('input[type="checkbox"]:checked')).toHaveLength(0);

        pickerFiles().querySelector('[data-jhs-115-org-picker-preset="match-misc"]').click();
        expect(pickerFiles().querySelector('[data-jhs-115-org-picker-item="f-match-old"] input').checked).toBe(true);
        expect(pickerFiles().querySelector('[data-jhs-115-org-picker-item="f-misc-new"] input').checked).toBe(false);
        expect(pickerFiles().querySelector('[data-jhs-115-org-picker-item="d-match"] input').checked).toBe(false);
        expect(pickerFiles().querySelector('[data-jhs-115-org-picker-item="f-other-new"] input').checked).toBe(false);

        const cardFolder = () => doc.querySelector('[data-jhs-115-org-job="job-fail-folder"]');
        cardFolder().querySelector('[data-jhs-115-org-action="pick-target"]').click();
        const pickerFolder = () => cardFolder().querySelector(".jhs-115-org-picker");
        expect(pickerFolder().querySelector('[data-jhs-115-org-picker-preset="new"]').disabled).toBe(true);
        pickerFolder().querySelector('[data-jhs-115-org-picker-preset="match-misc"]').click();
        expect(pickerFolder().querySelector('[data-jhs-115-org-picker-item="d-match-only"] input').checked).toBe(true);
        expect(pickerFolder().querySelector('[data-jhs-115-org-picker-item="f-misc-only"] input').checked).toBe(false);
    });
});
