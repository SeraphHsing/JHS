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
});
