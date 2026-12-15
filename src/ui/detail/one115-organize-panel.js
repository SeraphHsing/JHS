// @ts-check

import { acquireButtonBusy } from "../../core/button-busy.js";
import { get115OrganizeReasonLabel } from "../../core/one-one-five-organize-rules.js";

export const ONE115_ORGANIZE_PANEL_STYLE_ID = "jhs-115-organize-panel-style";

const DEFAULT_AUTO_COLLAPSE_MS = 2000;
const MAX_FILENAME_LENGTH = 255;
const INVALID_CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const INVALID_FILENAME_CHARS = /[\\/:*?"<>|]/;

const TERMINAL_STATUSES = new Set(["Done", "TimedOut", "Blocked", "Failed"]);
const IN_PROGRESS_STATUSES = new Set(["Queued", "Polling", "Settling", "Executing"]);
const RETRYABLE_STATUSES = new Set(["Failed", "TimedOut", "Blocked"]);

const STATUS_META = Object.freeze({
    Queued: Object.freeze({ label: "排队中", tone: "neutral" }),
    Polling: Object.freeze({ label: "轮询下载", tone: "accent" }),
    Settling: Object.freeze({ label: "等待稳定", tone: "accent" }),
    PlanReady: Object.freeze({ label: "待确认", tone: "warning" }),
    Executing: Object.freeze({ label: "执行中", tone: "accent" }),
    Done: Object.freeze({ label: "已完成", tone: "success" }),
    TimedOut: Object.freeze({ label: "已超时", tone: "warning" }),
    Blocked: Object.freeze({ label: "已暂停", tone: "danger" }),
    Failed: Object.freeze({ label: "失败", tone: "danger" }),
});

export const ONE115_ORGANIZE_PANEL_STYLES = `
.jhs-115-org-panel {
    position: fixed;
    left: var(--jhs-space-4);
    bottom: var(--jhs-space-4);
    z-index: var(--jhs-z-floating-panel);
    box-sizing: border-box;
    color: var(--jhs-text);
    font-family: var(--jhs-font);
}
.jhs-115-org-panel__desktop {
    display: flex;
    flex-direction: column;
    width: 340px;
    max-width: calc(100vw - 32px);
    max-height: 68vh;
    box-sizing: border-box;
    border: 1px solid var(--jhs-border-strong);
    border-radius: var(--jhs-radius-md);
    background: var(--jhs-surface);
    box-shadow: var(--jhs-shadow-lg);
    overflow: hidden;
}
.jhs-115-org-panel.is-collapsed .jhs-115-org-panel__desktop {
    display: none;
}
.jhs-115-org-panel__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-2) var(--jhs-space-3);
    border-bottom: 1px solid var(--jhs-border);
    background: var(--jhs-surface-2);
}
.jhs-115-org-panel__title {
    margin: 0;
    min-width: 0;
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.jhs-115-org-panel__header-actions {
    display: inline-flex;
    align-items: center;
    gap: var(--jhs-space-1);
    flex-shrink: 0;
}
.jhs-115-org-panel__header-btn {
    min-height: 28px;
    padding: 0 var(--jhs-space-2);
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-org-panel__body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    overscroll-behavior: contain;
    padding: var(--jhs-space-3);
    display: grid;
    gap: var(--jhs-space-2);
    align-content: start;
}
.jhs-115-org-panel__desktop-pill {
    display: none;
}
.jhs-115-org-panel.is-collapsed .jhs-115-org-panel__desktop-pill {
    display: inline-flex;
    align-items: center;
    gap: var(--jhs-space-2);
    max-width: calc(100vw - 32px);
    padding: 0 var(--jhs-space-3);
    border: 1px solid var(--jhs-border-strong);
    border-radius: var(--jhs-radius-pill);
    background: var(--jhs-surface);
    color: var(--jhs-text);
    box-shadow: var(--jhs-shadow-md);
}
.jhs-115-org-panel__mobile-pill {
    display: none;
}
@media (max-width: 767px) {
    .jhs-115-org-panel {
        left: var(--jhs-space-3);
        bottom: calc(var(--jhs-fab-offset) + env(safe-area-inset-bottom, 0px));
        max-width: calc(100vw - var(--jhs-fab-size) - var(--jhs-space-5) - var(--jhs-space-4) - var(--jhs-space-3));
    }
    .jhs-115-org-panel__desktop,
    .jhs-115-org-panel.is-collapsed .jhs-115-org-panel__desktop-pill {
        display: none;
    }
    .jhs-115-org-panel__mobile-pill {
        display: inline-flex;
        align-items: center;
        gap: var(--jhs-space-2);
        max-width: 100%;
        min-height: var(--jhs-touch-target);
        padding: 0 var(--jhs-space-3);
        border: 1px solid var(--jhs-border-strong);
        border-radius: var(--jhs-radius-pill);
        background: var(--jhs-surface);
        color: var(--jhs-text);
        box-shadow: var(--jhs-shadow-md);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
}
.jhs-115-org-empty {
    padding: var(--jhs-space-3);
    border: 1px dashed var(--jhs-border);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface-2);
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    text-align: center;
}
.jhs-115-org-list {
    display: grid;
    gap: var(--jhs-space-2);
    min-width: 0;
}
.jhs-115-org-card {
    display: grid;
    gap: var(--jhs-space-2);
    min-width: 0;
    padding: var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface-2);
    overflow-wrap: anywhere;
}
.jhs-115-org-card__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--jhs-space-2);
    min-width: 0;
}
.jhs-115-org-card__title-group {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--jhs-space-1);
    min-width: 0;
}
.jhs-115-org-card__code {
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
}
.jhs-115-org-badge {
    display: inline-flex;
    align-items: center;
    padding: 2px var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-pill);
    background: var(--jhs-surface);
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
    white-space: nowrap;
}
.jhs-115-org-badge--accent {
    border-color: var(--jhs-accent);
    background: var(--jhs-accent-tint);
    color: var(--jhs-accent-text);
}
.jhs-115-org-badge--success {
    border-color: var(--jhs-success);
    background: var(--jhs-success-tint);
    color: var(--jhs-success-text);
}
.jhs-115-org-badge--warning {
    border-color: var(--jhs-warning);
    background: var(--jhs-warning-tint);
    color: var(--jhs-warning-text);
}
.jhs-115-org-badge--danger {
    border-color: var(--jhs-danger);
    background: var(--jhs-danger-tint);
    color: var(--jhs-danger-text);
}
.jhs-115-org-lock {
    padding: var(--jhs-space-2);
    border: 1px solid var(--jhs-danger);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-danger-tint);
    color: var(--jhs-danger-text);
    font-size: var(--jhs-font-size-xs);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-org-details {
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
    padding: var(--jhs-space-1) var(--jhs-space-2);
    min-width: 0;
}
.jhs-115-org-details__summary {
    cursor: pointer;
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-xs);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-ui);
    user-select: none;
}
.jhs-115-org-items {
    margin: var(--jhs-space-1) 0 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: var(--jhs-space-1);
}
.jhs-115-org-item {
    display: grid;
    gap: var(--jhs-space-1);
    padding-top: var(--jhs-space-1);
    border-top: 1px solid var(--jhs-border);
    font-size: var(--jhs-font-size-xs);
    min-width: 0;
}
.jhs-115-org-item__row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--jhs-space-2);
    min-width: 0;
}
.jhs-115-org-item__name {
    min-width: 0;
    color: var(--jhs-text);
    overflow-wrap: anywhere;
}
.jhs-115-org-item__reason {
    flex-shrink: 0;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-org-diff {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-1);
    min-width: 0;
    overflow-wrap: anywhere;
}
.jhs-115-org-diff del {
    color: var(--jhs-text-muted);
    text-decoration: line-through;
}
.jhs-115-org-diff ins {
    color: var(--jhs-accent-text);
    text-decoration: none;
    font-weight: var(--jhs-font-weight-semibold);
}
.jhs-115-org-rename-editor {
    display: grid;
    gap: var(--jhs-space-1);
    min-width: 0;
}
.jhs-115-org-rename-editor__row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-1);
    min-width: 0;
}
.jhs-115-org-rename-editor__row .jhs-field {
    flex: 1 1 140px;
    min-width: 0;
}
.jhs-115-org-rename-error {
    color: var(--jhs-danger-text);
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-org-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-1);
}
.jhs-115-org-alerts {
    display: grid;
    gap: var(--jhs-space-1);
}
.jhs-115-org-error {
    padding: var(--jhs-space-1) var(--jhs-space-2);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-danger-tint);
    color: var(--jhs-danger-text);
    font-size: var(--jhs-font-size-xs);
    overflow-wrap: anywhere;
    word-break: break-word;
}
.jhs-115-org-warning {
    padding: var(--jhs-space-1) var(--jhs-space-2);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-warning-tint);
    color: var(--jhs-warning-text);
    font-size: var(--jhs-font-size-xs);
    overflow-wrap: anywhere;
    word-break: break-word;
}
.jhs-115-org-drawer {
    display: grid;
    gap: var(--jhs-space-3);
    padding: var(--jhs-space-3);
    min-width: 0;
    box-sizing: border-box;
    overflow-x: hidden;
}
@media (max-width: 767px) {
    .jhs-dialog.jhs-115-org-drawer-dialog.layui-layer {
        left: 0 !important;
        right: 0 !important;
        top: auto !important;
        bottom: 0 !important;
        width: 100% !important;
        max-width: 100% !important;
        max-height: 82vh !important;
        border-radius: var(--jhs-radius-lg) var(--jhs-radius-lg) 0 0;
        border-bottom: 0;
    }
    .jhs-115-org-drawer .jhs-btn,
    .jhs-115-org-drawer .jhs-field {
        min-height: var(--jhs-touch-target);
    }
}
`;

/** Validate a single-file inline rename target.
 * @param {unknown} rawValue
 * @returns {{ valid: true, value: string } | { valid: false, message: string }}
 */
export function validate115SingleRenameInput(rawValue) {
    const trimmed = String(rawValue ?? "").trim();
    if (!trimmed) return { valid: false, message: "文件名不能为空" };
    if (trimmed === "." || trimmed === "..") return { valid: false, message: "文件名不能为 . 或 .." };
    if (INVALID_CONTROL_CHARS.test(trimmed) || INVALID_FILENAME_CHARS.test(trimmed)) {
        return { valid: false, message: '文件名不能包含 \\ / : * ? " < > | 或控制字符' };
    }
    if (trimmed.length > MAX_FILENAME_LENGTH) {
        return { valid: false, message: `文件名长度不能超过 ${MAX_FILENAME_LENGTH} 个字符` };
    }
    return { valid: true, value: trimmed };
}

/** Check that a 115 folder link uses a safe https://115.com/ URL.
 * @param {unknown} rawUrl
 * @returns {string | null}
 */
export function sanitize115FolderUrl(rawUrl) {
    if (typeof rawUrl !== "string") return null;
    const trimmed = rawUrl.trim();
    if (!trimmed.startsWith("https://115.com/")) return null;
    try {
        const parsed = new URL(trimmed);
        return parsed.protocol === "https:" && parsed.hostname === "115.com" ? trimmed : null;
    } catch {
        return null;
    }
}

/** @param {string} status */
function resolveStatusMeta(status) {
    return STATUS_META[/** @type {keyof typeof STATUS_META} */ (status)] ?? { label: status || "未知", tone: "neutral" };
}

/** @param {readonly Record<string, any>[]} jobs */
function computeCounts(jobs) {
    let active = 0;
    let done = 0;
    for (const job of jobs) {
        if (!TERMINAL_STATUSES.has(job.status)) active += 1;
        else if (job.status === "Done") done += 1;
    }
    return { active, done };
}

/** @param {Record<string, any>} item */
function readRenameFileId(item) {
    return String(item?.fileId ?? item?.id ?? item?.fid ?? "").trim();
}

/** @param {HTMLButtonElement} button @param {boolean} busy */
function applyButtonBusyState(button, busy) {
    if (busy) {
        button.disabled = true;
        button.setAttribute("aria-disabled", "true");
        button.setAttribute("aria-busy", "true");
    } else {
        button.disabled = false;
        button.removeAttribute("aria-disabled");
        button.removeAttribute("aria-busy");
    }
}

/** @param {Element | null} element */
function isInlineRenameInput(element) {
    return Boolean(
        element
        && element.nodeType === 1
        && typeof element.matches === "function"
        && element.matches("[data-jhs-115-org-rename-input]")
    );
}

export class OneOneFiveOrganizePanel {
    /**
     * @param {{
     *   document: Document,
     *   window?: Window & typeof globalThis,
     *   container?: HTMLElement | null,
     *   autoCollapseMs?: number,
     *   timers?: { setTimeout: Function, clearTimeout: Function },
     *   getFolderUrl?: (job: Record<string, any>) => string | null,
     *   onCleanup?: (jobId: string) => Promise<unknown> | unknown,
     *   onRename?: (jobId: string) => Promise<unknown> | unknown,
     *   onSingleRename?: (jobId: string, fileId: string, newName: string) => Promise<unknown> | unknown,
     *   onRetry?: (jobId: string) => Promise<unknown> | unknown,
     *   onDismiss?: (jobId: string) => Promise<unknown> | unknown,
     *   onClose?: () => void,
     *   openDrawer?: (options: { title: string, content: HTMLElement, onClose: () => void }) => ({ close?: () => void } | void),
     * }} options
     */
    constructor(options) {
        if (!options?.document) throw new TypeError("OneOneFiveOrganizePanel requires document");
        this.document = options.document;
        this.window = options.window ?? this.document.defaultView ?? globalThis.window;
        this.container = options.container ?? this.document.body;
        const rawAutoCollapse = options.autoCollapseMs;
        this.autoCollapseMs = typeof rawAutoCollapse === "number" && Number.isFinite(rawAutoCollapse) && rawAutoCollapse >= 0
            ? rawAutoCollapse
            : DEFAULT_AUTO_COLLAPSE_MS;
        this.timers = options.timers ?? {
            setTimeout: (/** @type {Function} */ fn, /** @type {number} */ ms) => (this.window?.setTimeout ?? globalThis.setTimeout)(fn, ms),
            clearTimeout: (/** @type {any} */ id) => (this.window?.clearTimeout ?? globalThis.clearTimeout)(id),
        };
        this.getFolderUrl = typeof options.getFolderUrl === "function" ? options.getFolderUrl : () => null;
        this.onCleanup = options.onCleanup ?? null;
        this.onRename = options.onRename ?? null;
        this.onSingleRename = options.onSingleRename ?? null;
        this.onRetry = options.onRetry ?? null;
        this.onDismiss = options.onDismiss ?? null;
        this.onClose = options.onClose ?? null;
        this.openDrawer = options.openDrawer ?? null;

        this.disposed = false;
        this.collapsed = false;
        this.hovered = false;
        /** @type {readonly Record<string, any>[]} */
        this.jobs = [];
        /** @type {Set<string>} */
        this.expandedDetailsKeys = new Set();
        /** @type {{ jobId: string, fileId: string, draftValue: string, error: string } | null} */
        this.editingState = null;
        /** @type {Map<string, Set<string>>} */
        this.inFlightActions = new Map();
        /** @type {any} */
        this.autoCollapseTimer = null;
        /** @type {{ close?: () => void } | null} */
        this.drawerHandle = null;
        /** @type {HTMLElement | null} */
        this.drawerContent = null;

        this.root = this.document.createElement("aside");
        this.root.className = "jhs-115-org-panel jhs-ui";
        this.root.setAttribute("data-jhs-115-org-panel", "");
        this.root.setAttribute("aria-label", "115 离线整理进度面板");

        this.desktopBox = this.document.createElement("section");
        this.desktopBox.className = "jhs-115-org-panel__desktop";

        this.headerEl = this.document.createElement("header");
        this.headerEl.className = "jhs-115-org-panel__header";
        this.titleEl = this.document.createElement("h3");
        this.titleEl.className = "jhs-115-org-panel__title";
        this.titleEl.setAttribute("data-jhs-115-org-title", "");

        const headerActions = this.document.createElement("div");
        headerActions.className = "jhs-115-org-panel__header-actions";
        this.collapseBtn = this.document.createElement("button");
        this.collapseBtn.type = "button";
        this.collapseBtn.className = "jhs-btn jhs-btn--ghost jhs-115-org-panel__header-btn";
        this.collapseBtn.setAttribute("data-jhs-115-org-collapse", "");
        this.collapseBtn.setAttribute("aria-label", "折叠面板");
        this.collapseBtn.textContent = "折叠";

        this.closeBtn = this.document.createElement("button");
        this.closeBtn.type = "button";
        this.closeBtn.className = "jhs-btn jhs-btn--ghost jhs-115-org-panel__header-btn";
        this.closeBtn.setAttribute("data-jhs-115-org-close", "");
        this.closeBtn.setAttribute("aria-label", "关闭面板");
        this.closeBtn.textContent = "关闭";

        headerActions.append(this.collapseBtn, this.closeBtn);
        this.headerEl.append(this.titleEl, headerActions);

        this.bodyEl = this.document.createElement("div");
        this.bodyEl.className = "jhs-115-org-panel__body";
        this.desktopBox.append(this.headerEl, this.bodyEl);

        this.desktopPillBtn = this.document.createElement("button");
        this.desktopPillBtn.type = "button";
        this.desktopPillBtn.className = "jhs-btn jhs-115-org-panel__desktop-pill";
        this.desktopPillBtn.setAttribute("data-jhs-115-org-pill", "desktop");

        this.mobilePillBtn = this.document.createElement("button");
        this.mobilePillBtn.type = "button";
        this.mobilePillBtn.className = "jhs-btn jhs-115-org-panel__mobile-pill";
        this.mobilePillBtn.setAttribute("data-jhs-115-org-pill", "mobile");

        this.root.append(this.desktopBox, this.desktopPillBtn, this.mobilePillBtn);

        this._onMouseEnter = () => {
            this.hovered = true;
            this.clearAutoCollapseTimer();
        };
        this._onMouseLeave = () => {
            this.hovered = false;
            this.scheduleAutoCollapseIfNeeded();
        };
        this._onCollapseClick = () => this.collapse();
        this._onCloseClick = () => this.onClose?.();
        this._onDesktopPillClick = () => this.expand();
        this._onMobilePillClick = () => this.openMobileDrawer();

        this.root.addEventListener("mouseenter", this._onMouseEnter);
        this.root.addEventListener("mouseleave", this._onMouseLeave);
        this.collapseBtn.addEventListener("click", this._onCollapseClick);
        this.closeBtn.addEventListener("click", this._onCloseClick);
        this.desktopPillBtn.addEventListener("click", this._onDesktopPillClick);
        this.mobilePillBtn.addEventListener("click", this._onMobilePillClick);

        if (this.container) {
            this.container.append(this.root);
        }
        this.render();
    }

    /** @returns {boolean} */
    isCollapsed() {
        return this.collapsed;
    }

    expand() {
        if (this.disposed) return;
        this.collapsed = false;
        this.root.classList.remove("is-collapsed");
        this.clearAutoCollapseTimer();
        this.scheduleAutoCollapseIfNeeded();
    }

    collapse() {
        if (this.disposed) return;
        this.collapsed = true;
        this.root.classList.add("is-collapsed");
        this.clearAutoCollapseTimer();
    }

    clearAutoCollapseTimer() {
        if (this.autoCollapseTimer !== null) {
            this.timers.clearTimeout(this.autoCollapseTimer);
            this.autoCollapseTimer = null;
        }
    }

    scheduleAutoCollapseIfNeeded() {
        this.clearAutoCollapseTimer();
        if (this.disposed || this.collapsed || this.hovered || this.editingState) return;
        if (!this.jobs.length) return;
        const allTerminal = this.jobs.every((job) => TERMINAL_STATUSES.has(job.status));
        if (!allTerminal) return;
        this.autoCollapseTimer = this.timers.setTimeout(() => {
            this.autoCollapseTimer = null;
            if (!this.disposed && !this.hovered && !this.editingState) {
                this.collapse();
            }
        }, this.autoCollapseMs);
    }

    /** @param {string} jobId @param {string} actionKey */
    isActionInFlight(jobId, actionKey) {
        const key = String(jobId ?? "");
        return Boolean(key && this.inFlightActions.get(key)?.has(actionKey));
    }

    /** @param {string} jobId @param {string} actionKey @param {boolean} active */
    setActionInFlight(jobId, actionKey, active) {
        const key = String(jobId ?? "");
        if (!key) return;
        if (active) {
            let set = this.inFlightActions.get(key);
            if (!set) {
                set = new Set();
                this.inFlightActions.set(key, set);
            }
            set.add(actionKey);
            return;
        }
        const set = this.inFlightActions.get(key);
        if (!set) return;
        set.delete(actionKey);
        if (set.size === 0) this.inFlightActions.delete(key);
    }

    /** @param {string} jobId @param {string} selector @param {boolean} busy */
    syncMatchingButtons(jobId, selector, busy) {
        for (const container of [this.bodyEl, this.drawerContent]) {
            if (!container) continue;
            for (const card of container.querySelectorAll("[data-jhs-115-org-job]")) {
                if (card.getAttribute("data-jhs-115-org-job") !== jobId) continue;
                const target = /** @type {HTMLButtonElement | null} */ (card.querySelector(selector));
                if (target) applyButtonBusyState(target, busy);
            }
        }
    }

    syncFocusedDraftValue() {
        if (!this.editingState) return;
        const activeEl = /** @type {HTMLInputElement | null} */ (this.document.activeElement);
        if (!isInlineRenameInput(activeEl) || !activeEl) return;
        if (this.bodyEl.contains(activeEl) || Boolean(this.drawerContent?.contains(activeEl))) {
            this.editingState.draftValue = activeEl.value;
        }
    }

    /** @param {readonly Record<string, any>[]} jobs */
    setJobs(jobs) {
        if (this.disposed) return;
        this.jobs = Array.isArray(jobs) ? jobs : [];
        if (this.editingState) {
            const { jobId: editJobId, fileId: editFileId } = this.editingState;
            const targetJob = this.jobs.find((job) => String(job?.id ?? "") === editJobId);
            const stillValid = Boolean(
                targetJob
                && !IN_PROGRESS_STATUSES.has(targetJob.status)
                && Array.isArray(targetJob.plan?.renames)
                && targetJob.plan.renames.some((/** @type {any} */ entry) => readRenameFileId(entry) === editFileId)
            );
            if (!stillValid) {
                this.editingState = null;
            }
        }
        this.render();
        this.scheduleAutoCollapseIfNeeded();
    }

    openMobileDrawer() {
        if (this.disposed || typeof this.openDrawer !== "function") return;
        if (!this.drawerContent) {
            this.drawerContent = this.document.createElement("div");
            this.drawerContent.className = "jhs-115-org-drawer jhs-ui";
            this.drawerContent.setAttribute("data-jhs-115-org-drawer", "");
        }
        this.renderJobListInto(this.drawerContent);
        if (this.drawerHandle) return;
        const { active, done } = computeCounts(this.jobs);
        const handle = this.openDrawer({
            title: `115 离线整理 (进行中 ${active} / 完成 ${done})`,
            content: this.drawerContent,
            onClose: () => {
                this.drawerHandle = null;
                this.drawerContent = null;
            },
        });
        if (handle) this.drawerHandle = handle;
        else this.drawerContent = null;
    }

    closeMobileDrawer() {
        const handle = this.drawerHandle;
        this.drawerHandle = null;
        this.drawerContent = null;
        handle?.close?.();
    }

    render() {
        if (this.disposed) return;
        this.syncFocusedDraftValue();
        const { active, done } = computeCounts(this.jobs);
        const headerText = `115 离线整理 (进行中 ${active} / 完成 ${done})`;
        const pillText = `115 整理 (${active}/${done})`;
        this.titleEl.textContent = headerText;
        this.desktopPillBtn.textContent = pillText;
        this.mobilePillBtn.textContent = pillText;
        this.mobilePillBtn.setAttribute("aria-label", headerText);
        this.desktopPillBtn.setAttribute("aria-label", headerText);

        this.renderJobListInto(this.bodyEl);
        if (this.drawerHandle && this.drawerContent) {
            this.renderJobListInto(this.drawerContent);
        }
    }

    /** @param {HTMLElement} container */
    renderJobListInto(container) {
        const activeEl = /** @type {HTMLInputElement | null} */ (this.document.activeElement);
        let selectionSnapshot = null;
        if (this.editingState && isInlineRenameInput(activeEl) && activeEl && container.contains(activeEl)) {
            this.editingState.draftValue = activeEl.value;
            selectionSnapshot = {
                start: activeEl.selectionStart,
                end: activeEl.selectionEnd,
                direction: activeEl.selectionDirection ?? undefined,
            };
        }

        if (!this.jobs.length) {
            const empty = this.document.createElement("div");
            empty.className = "jhs-115-org-empty";
            empty.textContent = "暂无离线整理任务";
            container.replaceChildren(empty);
            return;
        }
        const list = this.document.createElement("div");
        list.className = "jhs-115-org-list";
        for (const job of this.jobs) {
            list.append(this.buildJobCard(job));
        }
        container.replaceChildren(list);

        if (selectionSnapshot && this.editingState) {
            const nextInput = /** @type {HTMLInputElement | null} */ (
                container.querySelector("[data-jhs-115-org-rename-input]")
            );
            if (nextInput) {
                nextInput.focus({ preventScroll: true });
                if (typeof selectionSnapshot.start === "number" && typeof selectionSnapshot.end === "number") {
                    try {
                        nextInput.setSelectionRange(
                            selectionSnapshot.start,
                            selectionSnapshot.end,
                            selectionSnapshot.direction || "none",
                        );
                    } catch {
                        // Ignore selection restoration failure on detached/unsupported input types.
                    }
                }
            }
        }
    }

    /** @param {Record<string, any>} job */
    buildJobCard(job) {
        const doc = this.document;
        const card = doc.createElement("article");
        card.className = "jhs-115-org-card";
        card.setAttribute("data-jhs-115-org-job", String(job.id ?? ""));

        const head = doc.createElement("div");
        head.className = "jhs-115-org-card__head";
        const titleGroup = doc.createElement("div");
        titleGroup.className = "jhs-115-org-card__title-group";
        const codeEl = doc.createElement("strong");
        codeEl.className = "jhs-115-org-card__code";
        codeEl.textContent = String(job.carNum || job.resultFolderName || job.id || "未知任务");
        titleGroup.append(codeEl);

        const metaSource = String(job.meta?.metaSource ?? "").trim();
        if (metaSource) {
            const sourceBadge = doc.createElement("span");
            sourceBadge.className = "jhs-115-org-badge";
            sourceBadge.textContent = metaSource;
            titleGroup.append(sourceBadge);
        }

        const statusMeta = resolveStatusMeta(String(job.status ?? ""));
        const statusBadge = doc.createElement("span");
        statusBadge.className = `jhs-115-org-badge jhs-115-org-badge--${statusMeta.tone}`;
        statusBadge.setAttribute("data-jhs-115-org-status", String(job.status ?? ""));
        statusBadge.textContent = statusMeta.label;
        head.append(titleGroup, statusBadge);
        card.append(head);

        const plan = job.plan && typeof job.plan === "object" ? job.plan : null;
        const cleanupBlocked = Boolean(plan?.cleanupBlocked);
        if (cleanupBlocked) {
            const lockBanner = doc.createElement("div");
            lockBanner.className = "jhs-115-org-lock";
            lockBanner.setAttribute("role", "alert");
            lockBanner.setAttribute("data-jhs-115-org-lock", "");
            lockBanner.textContent = plan.cleanupBlockReason === "cleanup-would-empty-target"
                ? "清理安全锁已触发：清理将清空全部保留文件，已禁用一键清理"
                : `清理安全锁已触发：${String(plan.cleanupBlockReason || "已禁用一键清理")}`;
            card.append(lockBanner);
        }

        const junkItems = Array.isArray(plan?.junk) ? plan.junk : [];
        if (junkItems.length) {
            const junkKey = `${job.id}::junk`;
            const details = doc.createElement("details");
            details.className = "jhs-115-org-details";
            details.setAttribute("data-jhs-115-org-junk", "");
            if (this.expandedDetailsKeys.has(junkKey)) details.open = true;
            details.addEventListener("toggle", () => {
                if (details.open) this.expandedDetailsKeys.add(junkKey);
                else this.expandedDetailsKeys.delete(junkKey);
            });
            const summary = doc.createElement("summary");
            summary.className = "jhs-115-org-details__summary";
            summary.textContent = `待清理垃圾 (${junkItems.length})`;
            const ul = doc.createElement("ul");
            ul.className = "jhs-115-org-items";
            for (const item of junkItems) {
                const li = doc.createElement("li");
                li.className = "jhs-115-org-item";
                const row = doc.createElement("div");
                row.className = "jhs-115-org-item__row";
                const nameEl = doc.createElement("span");
                nameEl.className = "jhs-115-org-item__name";
                nameEl.textContent = String(item.path || item.name || "");
                const reasonEl = doc.createElement("span");
                reasonEl.className = "jhs-115-org-item__reason";
                reasonEl.textContent = get115OrganizeReasonLabel(item.reason);
                row.append(nameEl, reasonEl);
                li.append(row);
                ul.append(li);
            }
            details.append(summary, ul);
            card.append(details);
        }

        const jobId = String(job.id ?? "");
        const renameItems = Array.isArray(plan?.renames) ? plan.renames : [];
        const isBusyStage = IN_PROGRESS_STATUSES.has(job.status);
        if (renameItems.length) {
            const renameKey = `${jobId}::renames`;
            const details = doc.createElement("details");
            details.className = "jhs-115-org-details";
            details.setAttribute("data-jhs-115-org-renames", "");
            const hasEditingInJob = Boolean(this.editingState && this.editingState.jobId === jobId);
            if (this.expandedDetailsKeys.has(renameKey) || hasEditingInJob) details.open = true;
            details.addEventListener("toggle", () => {
                if (details.open) this.expandedDetailsKeys.add(renameKey);
                else this.expandedDetailsKeys.delete(renameKey);
            });
            const summary = doc.createElement("summary");
            summary.className = "jhs-115-org-details__summary";
            summary.textContent = `改名对比 (${renameItems.length})`;
            const ul = doc.createElement("ul");
            ul.className = "jhs-115-org-items";
            for (const entry of renameItems) {
                const li = doc.createElement("li");
                li.className = "jhs-115-org-item";
                const fileId = readRenameFileId(entry);
                const originalName = String(entry.originalName || entry.name || "");
                const targetName = String(entry.targetName || originalName);
                const isEditingRow = Boolean(
                    fileId
                    && this.editingState
                    && this.editingState.jobId === jobId
                    && this.editingState.fileId === fileId
                );

                if (isEditingRow && this.editingState) {
                    const singleActionKey = `single-rename::${fileId}`;
                    const editor = doc.createElement("div");
                    editor.className = "jhs-115-org-rename-editor";
                    const editRow = doc.createElement("div");
                    editRow.className = "jhs-115-org-rename-editor__row";
                    const input = doc.createElement("input");
                    input.type = "text";
                    input.className = "jhs-field";
                    input.setAttribute("data-jhs-115-org-rename-input", "");
                    input.setAttribute("aria-label", "新文件名");
                    input.value = this.editingState.draftValue;
                    const errEl = doc.createElement("div");
                    errEl.className = "jhs-115-org-rename-error";
                    errEl.setAttribute("role", "alert");
                    errEl.setAttribute("data-jhs-115-org-rename-error", "");
                    errEl.textContent = this.editingState.error;
                    errEl.hidden = !this.editingState.error;

                    const confirmBtn = doc.createElement("button");
                    confirmBtn.type = "button";
                    confirmBtn.className = "jhs-btn jhs-btn--primary jhs-btn--sm";
                    confirmBtn.setAttribute("data-jhs-115-org-rename-confirm", "");
                    confirmBtn.textContent = "确认";
                    if (this.isActionInFlight(jobId, singleActionKey)) {
                        applyButtonBusyState(confirmBtn, true);
                    }

                    const cancelBtn = doc.createElement("button");
                    cancelBtn.type = "button";
                    cancelBtn.className = "jhs-btn jhs-btn--ghost jhs-btn--sm";
                    cancelBtn.setAttribute("data-jhs-115-org-rename-cancel", "");
                    cancelBtn.textContent = "取消";

                    const submitEdit = async () => {
                        if (this.isActionInFlight(jobId, singleActionKey)) return;
                        const check = validate115SingleRenameInput(input.value);
                        if (!check.valid) {
                            if (this.editingState) this.editingState.error = check.message;
                            errEl.textContent = check.message;
                            errEl.hidden = false;
                            input.setAttribute("aria-invalid", "true");
                            return;
                        }
                        input.removeAttribute("aria-invalid");
                        if (this.editingState) this.editingState.error = "";
                        errEl.textContent = "";
                        errEl.hidden = true;
                        await this.runJobAction(
                            jobId,
                            singleActionKey,
                            "[data-jhs-115-org-rename-confirm]",
                            confirmBtn,
                            async () => {
                                try {
                                    await this.onSingleRename?.(job.id, fileId, check.value);
                                    this.editingState = null;
                                } catch (error) {
                                    const message = error instanceof Error ? error.message : String(error);
                                    if (this.editingState) this.editingState.error = message;
                                    errEl.textContent = message;
                                    errEl.hidden = false;
                                }
                            },
                        );
                    };

                    input.addEventListener("input", () => {
                        if (this.editingState) this.editingState.draftValue = input.value;
                    });
                    input.addEventListener("keydown", (event) => {
                        if (event.key === "Enter") {
                            event.preventDefault();
                            void submitEdit();
                        } else if (event.key === "Escape") {
                            event.preventDefault();
                            event.stopPropagation();
                            cancelBtn.click();
                        }
                    });
                    confirmBtn.addEventListener("click", () => {
                        void submitEdit();
                    });
                    cancelBtn.addEventListener("click", () => {
                        this.editingState = null;
                        this.render();
                        this.scheduleAutoCollapseIfNeeded();
                    });

                    editRow.append(input, confirmBtn, cancelBtn);
                    editor.append(editRow, errEl);
                    li.append(editor);
                } else {
                    const row = doc.createElement("div");
                    row.className = "jhs-115-org-item__row";
                    const diffEl = doc.createElement("span");
                    diffEl.className = "jhs-115-org-diff";
                    const delEl = doc.createElement("del");
                    delEl.textContent = originalName;
                    const arrow = doc.createTextNode(" → ");
                    const insEl = doc.createElement("ins");
                    insEl.textContent = targetName;
                    diffEl.append(delEl, arrow, insEl);
                    row.append(diffEl);

                    if (fileId && !isBusyStage) {
                        const editBtn = doc.createElement("button");
                        editBtn.type = "button";
                        editBtn.className = "jhs-btn jhs-btn--ghost jhs-btn--sm";
                        editBtn.setAttribute("data-jhs-115-org-single-rename", fileId);
                        editBtn.textContent = "改名";
                        editBtn.addEventListener("click", () => {
                            this.expandedDetailsKeys.add(renameKey);
                            this.editingState = {
                                jobId,
                                fileId,
                                draftValue: targetName,
                                error: "",
                            };
                            this.clearAutoCollapseTimer();
                            this.render();
                        });
                        row.append(editBtn);
                    }
                    li.append(row);
                }
                ul.append(li);
            }
            details.append(summary, ul);
            card.append(details);
        }

        const actions = doc.createElement("div");
        actions.className = "jhs-115-org-actions";

        if (plan && !isBusyStage && (junkItems.length > 0 || cleanupBlocked)) {
            const cleanupBtn = doc.createElement("button");
            cleanupBtn.type = "button";
            cleanupBtn.className = cleanupBlocked ? "jhs-btn jhs-btn--danger-soft jhs-btn--sm" : "jhs-btn jhs-btn--secondary jhs-btn--sm";
            cleanupBtn.setAttribute("data-jhs-115-org-action", "cleanup");
            cleanupBtn.textContent = "一键清理";
            if (cleanupBlocked) {
                cleanupBtn.disabled = true;
                cleanupBtn.setAttribute("aria-disabled", "true");
            } else {
                if (this.isActionInFlight(jobId, "cleanup")) {
                    applyButtonBusyState(cleanupBtn, true);
                }
                cleanupBtn.addEventListener("click", () => {
                    void this.runJobAction(
                        jobId,
                        "cleanup",
                        '[data-jhs-115-org-action="cleanup"]',
                        cleanupBtn,
                        () => this.onCleanup?.(job.id),
                    );
                });
            }
            actions.append(cleanupBtn);
        }

        const hasPendingRenames = renameItems.some((/** @type {any} */ entry) => entry.rename === true && !entry.skipped)
            || Boolean(job.folderTargetName);
        if (plan && !isBusyStage && hasPendingRenames) {
            const renameBtn = doc.createElement("button");
            renameBtn.type = "button";
            renameBtn.className = "jhs-btn jhs-btn--primary jhs-btn--sm";
            renameBtn.setAttribute("data-jhs-115-org-action", "rename");
            renameBtn.textContent = "一键改名";
            if (this.isActionInFlight(jobId, "rename")) {
                applyButtonBusyState(renameBtn, true);
            }
            renameBtn.addEventListener("click", () => {
                void this.runJobAction(
                    jobId,
                    "rename",
                    '[data-jhs-115-org-action="rename"]',
                    renameBtn,
                    () => this.onRename?.(job.id),
                );
            });
            actions.append(renameBtn);
        }

        const folderUrl = sanitize115FolderUrl(this.getFolderUrl(job));
        if (folderUrl) {
            const folderLink = doc.createElement("a");
            folderLink.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
            folderLink.setAttribute("data-jhs-115-org-action", "open-folder");
            folderLink.href = folderUrl;
            folderLink.target = "_blank";
            folderLink.rel = "noopener noreferrer";
            folderLink.textContent = "打开目录";
            actions.append(folderLink);
        }

        if (RETRYABLE_STATUSES.has(job.status)) {
            const retryBtn = doc.createElement("button");
            retryBtn.type = "button";
            retryBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
            retryBtn.setAttribute("data-jhs-115-org-action", "retry");
            retryBtn.textContent = "重试";
            if (this.isActionInFlight(jobId, "retry")) {
                applyButtonBusyState(retryBtn, true);
            }
            retryBtn.addEventListener("click", () => {
                void this.runJobAction(
                    jobId,
                    "retry",
                    '[data-jhs-115-org-action="retry"]',
                    retryBtn,
                    () => this.onRetry?.(job.id),
                );
            });
            actions.append(retryBtn);
        }

        if (job.status !== "Executing") {
            const dismissBtn = doc.createElement("button");
            dismissBtn.type = "button";
            dismissBtn.className = "jhs-btn jhs-btn--ghost jhs-btn--sm";
            dismissBtn.setAttribute("data-jhs-115-org-action", "dismiss");
            dismissBtn.textContent = "清除";
            if (this.isActionInFlight(jobId, "dismiss")) {
                applyButtonBusyState(dismissBtn, true);
            }
            dismissBtn.addEventListener("click", () => {
                void this.runJobAction(
                    jobId,
                    "dismiss",
                    '[data-jhs-115-org-action="dismiss"]',
                    dismissBtn,
                    () => this.onDismiss?.(job.id),
                );
            });
            actions.append(dismissBtn);
        }

        if (actions.childNodes.length) {
            card.append(actions);
        }

        const errorText = String(job.errorMessage ?? "").trim();
        const warnings = Array.isArray(job.warnings) ? job.warnings.filter((/** @type {unknown} */ w) => String(w ?? "").trim()) : [];
        if (errorText || warnings.length) {
            const alerts = doc.createElement("div");
            alerts.className = "jhs-115-org-alerts";
            if (errorText) {
                const errBox = doc.createElement("div");
                errBox.className = "jhs-115-org-error";
                errBox.setAttribute("role", "alert");
                errBox.textContent = errorText;
                alerts.append(errBox);
            }
            for (const warning of warnings) {
                const warnBox = doc.createElement("div");
                warnBox.className = "jhs-115-org-warning";
                warnBox.textContent = String(warning);
                alerts.append(warnBox);
            }
            card.append(alerts);
        }

        return card;
    }

    /**
     * @param {string} jobId
     * @param {string} actionKey
     * @param {string} buttonSelector
     * @param {HTMLButtonElement} button
     * @param {() => Promise<unknown> | unknown} task
     */
    async runJobAction(jobId, actionKey, buttonSelector, button, task) {
        const key = String(jobId ?? "");
        if (!key || this.isActionInFlight(key, actionKey)) return false;
        const release = acquireButtonBusy(button);
        if (!release) return false;
        this.setActionInFlight(key, actionKey, true);
        this.syncMatchingButtons(key, buttonSelector, true);
        try {
            await task();
            return true;
        } finally {
            this.setActionInFlight(key, actionKey, false);
            release();
            this.syncMatchingButtons(key, buttonSelector, false);
            if (!this.disposed) {
                this.render();
                this.scheduleAutoCollapseIfNeeded();
            }
        }
    }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        this.clearAutoCollapseTimer();
        this.closeMobileDrawer();
        this.root.removeEventListener("mouseenter", this._onMouseEnter);
        this.root.removeEventListener("mouseleave", this._onMouseLeave);
        this.collapseBtn.removeEventListener("click", this._onCollapseClick);
        this.closeBtn.removeEventListener("click", this._onCloseClick);
        this.desktopPillBtn.removeEventListener("click", this._onDesktopPillClick);
        this.mobilePillBtn.removeEventListener("click", this._onMobilePillClick);
        this.root.remove();
        this.drawerContent?.remove();
        this.drawerContent = null;
        this.editingState = null;
        this.inFlightActions.clear();
        this.expandedDetailsKeys.clear();
    }
}
