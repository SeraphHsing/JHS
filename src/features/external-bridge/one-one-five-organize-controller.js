// @ts-check

import { openOwnedDialog } from "../../core/dialog-shell.js";
import { parseBooleanSetting } from "../../core/feature-helpers.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import {
    ONE115_ORGANIZE_PANEL_STYLES,
    ONE115_ORGANIZE_PANEL_STYLE_ID,
    OneOneFiveOrganizePanel,
    sanitize115FolderUrl,
} from "../../ui/detail/one115-organize-panel.js";

const TERMINAL_STATUSES = new Set(["Done", "TimedOut", "Blocked", "Failed"]);

/** @param {unknown} error */
function toErrorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}

export class OneOneFiveOrganizeController {
    /**
     * @param {{
     *   document?: Document,
     *   window?: Window & typeof globalThis,
     *   organize: any,
     *   settings?: any,
     *   dialog?: any,
     *   ui?: any,
     *   notifications?: any,
     *   styles?: any,
     *   diagnostics?: any,
     *   scope?: LifecycleScope,
     *   autoCollapseMs?: number,
     *   timers?: { setTimeout: Function, clearTimeout: Function },
     * }} options
     */
    constructor(options) {
        if (!options?.organize) throw new TypeError("OneOneFiveOrganizeController requires organize service");
        this.document = options.document ?? globalThis.document;
        this.window = options.window ?? this.document?.defaultView ?? globalThis.window;
        this.organize = options.organize;
        this.settings = options.settings ?? null;
        this.dialog = options.dialog ?? null;
        this.ui = options.ui ?? null;
        this.notifications = options.notifications ?? null;
        this.styles = options.styles ?? null;
        this.diagnostics = options.diagnostics ?? null;
        this.scope = options.scope ?? null;
        this.autoCollapseMs = options.autoCollapseMs;
        this.timers = options.timers;

        this.started = false;
        this.disposed = false;
        this.closedByUser = false;
        this.organizeStarted = false;
        this.lastEnabled = false;
        /** @type {Set<string>} */
        this.knownActiveJobIds = new Set();
        /** @type {OneOneFiveOrganizePanel | null} */
        this.panel = null;
        /** @type {(() => void) | null} */
        this.releaseStyle = null;
        /** @type {(() => void) | null} */
        this.unsubscribeOrganize = null;
        /** @type {(() => void) | null} */
        this.unlistenSettings = null;
        /** @type {LifecycleScope | null} */
        this.drawerScope = null;
    }

    start() {
        if (this.disposed || this.started) return true;
        this.started = true;
        this.scope?.addCleanup?.(() => this.dispose());

        this.lastEnabled = this.isFeatureEnabled();
        if (typeof this.organize.subscribe === "function") {
            this.unsubscribeOrganize = this.organize.subscribe(() => this.sync());
        }
        if (typeof this.settings?.addEventListener === "function") {
            const onSettingsChanged = (/** @type {any} */ event) => {
                const names = event?.detail?.names;
                if (Array.isArray(names) && !names.includes("enable115OfflineOrganize")) return;
                this.sync();
            };
            this.settings.addEventListener("settings.changed", onSettingsChanged);
            this.unlistenSettings = () => this.settings.removeEventListener("settings.changed", onSettingsChanged);
        }

        this.sync();
        return true;
    }

    /** @returns {boolean} */
    isFeatureEnabled() {
        return parseBooleanSetting(this.settings?.snapshot?.()?.enable115OfflineOrganize, false);
    }

    show() {
        if (this.disposed) return;
        this.closedByUser = false;
        this.sync();
    }

    hide() {
        if (this.disposed) return;
        this.closedByUser = true;
        this.unmountPanel();
    }

    sync() {
        if (this.disposed) return;
        const enabled = this.isFeatureEnabled();
        const jobs = this.organize.getJobs?.() ?? [];
        const activeIds = new Set(
            jobs.filter((/** @type {any} */ job) => !TERMINAL_STATUSES.has(job.status)).map((/** @type {any} */ job) => String(job.id)),
        );

        const hasNewActiveJob = [...activeIds].some((id) => !this.knownActiveJobIds.has(id));
        const turnedOn = enabled && !this.lastEnabled;
        if (hasNewActiveJob || turnedOn) {
            this.closedByUser = false;
        }
        this.knownActiveJobIds = activeIds;
        this.lastEnabled = enabled;

        if ((enabled || activeIds.size > 0) && !this.organizeStarted) {
            this.organizeStarted = true;
            this.organize.start?.();
        }

        if (this.closedByUser || (!enabled && jobs.length === 0)) {
            this.unmountPanel();
            return;
        }

        this.ensureMounted();
        this.panel?.setJobs(jobs);
    }

    ensureMounted() {
        if (this.disposed || this.panel) return;
        if (!this.releaseStyle && typeof this.styles?.register === "function") {
            this.releaseStyle = this.styles.register(ONE115_ORGANIZE_PANEL_STYLE_ID, ONE115_ORGANIZE_PANEL_STYLES);
        }
        this.panel = new OneOneFiveOrganizePanel({
            document: this.document,
            window: this.window,
            autoCollapseMs: this.autoCollapseMs,
            timers: this.timers,
            getFolderUrl: (job) => this.resolveFolderUrl(job),
            onCleanup: (jobId) => this.runSafeAction("cleanup", "已完成垃圾清理", () => this.organize.runCleanup(jobId)),
            onRename: (jobId) => this.runSafeAction("rename", "已完成重命名整理", () => this.organize.runRename(jobId)),
            onSingleRename: (jobId, fileId, newName) => this.runSafeAction(
                "single-rename",
                "已重命名",
                () => this.organize.runSingleRename(jobId, fileId, newName),
                { rethrow: true },
            ),
            onRetry: (jobId) => this.runSafeAction("retry", "已重新排队整理", () => this.organize.retryJob(jobId)),
            onScrape: (jobId) => this.handleScrape(jobId),
            onDismiss: (jobId) => this.runSafeAction("dismiss", "", () => this.organize.dismissJob(jobId)),
            onLoadManualCandidates: (jobId) => this.organize.listManualTargetCandidates(jobId),
            onPickManualTarget: (jobId, selection) => this.runSafeAction(
                "pick-target",
                "已选定整理目标",
                () => this.organize.selectManualTarget(jobId, selection),
                { rethrow: true },
            ),
            onClose: () => this.hide(),
            openDrawer: (opts) => this.openMobileDrawer(opts),
        });
    }

    unmountPanel() {
        this.closeDrawerScope();
        if (this.panel) {
            this.panel.dispose();
            this.panel = null;
        }
        if (this.releaseStyle) {
            const release = this.releaseStyle;
            this.releaseStyle = null;
            release();
        }
    }

    /** @param {Record<string, any>} job */
    resolveFolderUrl(job) {
        const folderId = String(job?.resultFolderId || job?.targetFolderId || "").trim();
        if (!folderId || typeof this.organize?.getFolderUrl !== "function") return null;
        return sanitize115FolderUrl(this.organize.getFolderUrl(folderId));
    }

    /** @param {string} jobId */
    async handleScrape(jobId) {
        try {
            const result = await this.organize.runScrape(jobId);
            const status = String(result?.scrape?.status ?? "done");
            if (status === "failed") {
                this.notifications?.error?.("重新补刮失败，请查看卡片警告");
            } else if (status === "skipped") {
                this.notifications?.info?.("已跳过重新补刮，请查看卡片原因");
            } else if (status === "partial") {
                this.notifications?.info?.("重新补刮部分完成，请查看卡片警告");
            } else {
                this.notifications?.ok?.("已完成重新补刮");
            }
        } catch (error) {
            const message = toErrorMessage(error);
            this.notifications?.error?.(message);
            this.diagnostics?.recordError?.({
                source: "115-organize-controller",
                featureId: "external-bridge",
                action: "scrape",
                message,
            });
        }
    }

    /**
     * @param {string} action
     * @param {string} successMessage
     * @param {() => Promise<unknown>} task
     * @param {{ rethrow?: boolean }} [options]
     */
    async runSafeAction(action, successMessage, task, options = {}) {
        try {
            await task();
            if (successMessage) this.notifications?.ok?.(successMessage);
        } catch (error) {
            const message = toErrorMessage(error);
            this.notifications?.error?.(message);
            this.diagnostics?.recordError?.({
                source: "115-organize-controller",
                featureId: "external-bridge",
                action,
                message,
            });
            if (options.rethrow) throw error;
        }
    }

    /** @param {{ title: string, content: HTMLElement, onClose: () => void }} options */
    openMobileDrawer({ title, content, onClose }) {
        if (this.disposed || !this.dialog || typeof this.dialog.open !== "function") return undefined;
        this.closeDrawerScope();
        const drawerScope = new LifecycleScope("115-organize-drawer");
        this.drawerScope = drawerScope;
        let closed = false;
        const finishClose = () => {
            if (closed) return;
            closed = true;
            if (this.drawerScope === drawerScope) this.drawerScope = null;
            onClose?.();
        };
        content.classList.add("jhs-is-hidden");
        this.document.body?.append(content);
        try {
            openOwnedDialog(this.dialog, drawerScope, {
                root: content,
                type: 1,
                title,
                content: this.ui?.jquery ? this.ui.jquery(content) : content,
                area: this.ui?.getResponsiveArea?.(["100%", "82%"]) ?? ["100%", "82%"],
                scrollbar: false,
                anim: -1,
                ui: { body: "scroll" },
                success: (/** @type {any} */ layer) => {
                    content.classList.remove("jhs-is-hidden");
                    const rootEl = layer?.nodeType === 1 ? layer : layer?.[0];
                    rootEl?.classList?.add?.("jhs-115-org-drawer-dialog");
                },
                end: finishClose,
            });
            return {
                close: () => {
                    drawerScope.dispose();
                    finishClose();
                },
            };
        } catch (error) {
            drawerScope.dispose();
            this.diagnostics?.recordError?.({
                source: "115-organize-controller",
                featureId: "external-bridge",
                action: "open-drawer",
                message: toErrorMessage(error),
            });
            finishClose();
            return undefined;
        }
    }

    closeDrawerScope() {
        const current = this.drawerScope;
        this.drawerScope = null;
        current?.dispose();
    }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        this.unsubscribeOrganize?.();
        this.unsubscribeOrganize = null;
        this.unlistenSettings?.();
        this.unlistenSettings = null;
        this.unmountPanel();
    }
}
