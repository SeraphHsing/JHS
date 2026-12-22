// @ts-check

import { acquireButtonBusy } from "../../core/button-busy.js";
import { get115OrganizeReasonLabel } from "../../core/one-one-five-organize-rules.js";

export const ONE115_ORGANIZE_PANEL_STYLE_ID = "jhs-115-organize-panel-style";

const DEFAULT_AUTO_COLLAPSE_MS = 2000;
const MAX_FILENAME_LENGTH = 255;
const MAX_TASK_NAME_META_LENGTH = 48;
const SNAPSHOT_INCOMPLETE_NEW_DISABLED_HINT = "快照不完整，已禁用按新增盲选";
const INVALID_CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const INVALID_FILENAME_CHARS = /[\\/:*?"<>|]/;

const TERMINAL_STATUSES = new Set(["Done", "TimedOut", "Blocked", "Failed"]);
const IN_PROGRESS_STATUSES = new Set(["Queued", "Polling", "Settling", "Executing"]);
const RETRYABLE_STATUSES = new Set(["Failed", "TimedOut", "Blocked"]);
const MANUAL_PICKABLE_REASONS = new Set([
    "ambiguous",
    "result-not-found",
    "before-snapshot-incomplete",
    "before-snapshot-truncated",
    "before-snapshot-failed",
]);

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
.jhs-115-org-card__meta {
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
    min-width: 0;
    overflow-wrap: anywhere;
    word-break: break-word;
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
.jhs-115-org-scrape {
    display: grid;
    gap: var(--jhs-space-1);
    padding: var(--jhs-space-1) var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
    min-width: 0;
    overflow-wrap: anywhere;
}
.jhs-115-org-scrape__summary {
    color: var(--jhs-text);
    font-weight: var(--jhs-font-weight-semibold);
}
.jhs-115-org-scrape--done .jhs-115-org-scrape__summary {
    color: var(--jhs-success-text);
}
.jhs-115-org-scrape--partial .jhs-115-org-scrape__summary {
    color: var(--jhs-warning-text);
}
.jhs-115-org-scrape--failed .jhs-115-org-scrape__summary {
    color: var(--jhs-danger-text);
}
.jhs-115-org-scrape__warnings {
    margin: 0;
    padding-left: var(--jhs-space-4);
    display: grid;
    gap: var(--jhs-space-1);
    color: var(--jhs-warning-text);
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
.jhs-115-org-picker {
    display: grid;
    gap: var(--jhs-space-2);
    min-width: 0;
    padding: var(--jhs-space-2);
    border: 1px solid var(--jhs-border-strong);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
}
.jhs-115-org-picker__presets,
.jhs-115-org-picker__footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-1);
    min-width: 0;
}
.jhs-115-org-picker__status {
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-org-picker__list {
    display: grid;
    grid-auto-rows: max-content;
    align-content: start;
    gap: var(--jhs-space-1);
    max-height: 220px;
    overflow-y: auto;
    overflow-x: hidden;
    overscroll-behavior: contain;
    min-width: 0;
}
.jhs-115-org-picker__item {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: start;
    gap: var(--jhs-space-2);
    margin: 0;
    padding: var(--jhs-space-1) var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface-2);
    cursor: pointer;
    min-width: 0;
    box-sizing: border-box;
}
.jhs-115-org-picker__item:hover {
    background: var(--jhs-surface-hover);
}
.jhs-115-org-picker__item.is-selected {
    border-color: var(--jhs-accent);
    background: var(--jhs-accent-tint);
}
.jhs-115-org-picker__check {
    margin: 2px 0 0;
    flex-shrink: 0;
    accent-color: var(--jhs-accent);
}
.jhs-115-org-picker__body {
    display: grid;
    gap: 2px;
    min-width: 0;
}
.jhs-115-org-picker__meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-1);
    min-width: 0;
}
.jhs-115-org-picker__name {
    min-width: 0;
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-xs);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
    overflow-wrap: anywhere;
    word-break: break-word;
}
.jhs-115-org-picker__size {
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    white-space: nowrap;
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
    .jhs-115-org-drawer .jhs-field,
    .jhs-115-org-drawer .jhs-115-org-picker__item {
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

/** @param {Record<string, any> | null | undefined} job */
function isJobManualPickable(job) {
    if (!job || job.status !== "Blocked") return false;
    return (Array.isArray(job.ambiguousCandidates) && job.ambiguousCandidates.length > 0)
        || MANUAL_PICKABLE_REASONS.has(job.blockReason);
}

/** @param {Record<string, any> | null | undefined} job */
function isJobSnapshotIncomplete(job) {
    return Boolean(job?.beforeSnapshotTruncated || job?.beforeSnapshotFailed);
}

/** @param {Record<string, any> | null | undefined} job @returns {string} */
function formatJobCardMeta(job) {
    if (!job || typeof job !== "object") return "";
    const parts = [];
    const taskName = String(job.taskName ?? "").trim();
    if (taskName) {
        const chars = Array.from(taskName);
        parts.push(
            chars.length > MAX_TASK_NAME_META_LENGTH
                ? `${chars.slice(0, MAX_TASK_NAME_META_LENGTH - 1).join("")}…`
                : taskName,
        );
    }
    const infoHash = String(job.infoHash ?? "").trim();
    const taskId = String(job.taskId ?? "").trim();
    if (infoHash) {
        const fp = infoHash.length > 8 ? `${infoHash.slice(0, 4)}…${infoHash.slice(-4)}` : infoHash;
        parts.push(`hash ${fp}`);
    } else if (taskId) {
        const fp = taskId.length > 6 ? `…${taskId.slice(-6)}` : taskId;
        parts.push(`id ${fp}`);
    }
    return parts.join(" · ");
}

/** @param {Record<string, any>} job @returns {boolean} */
function hasJobScrapeTarget(job) {
    if (!job || typeof job !== "object") return false;
    const targetFolderId = String(job.targetFolderId ?? "").trim();
    if (job.plan?.flattenPlan?.enabled && targetFolderId) return true;
    if (job.kind === "flat") return Boolean(targetFolderId && String(job.resultItemId ?? "").trim());
    if (job.kind === "flat-bundle") return Boolean(targetFolderId && Array.isArray(job.bundleItemIds) && job.bundleItemIds.length > 0);
    if (job.kind === "folder" || job.kind === "fc2-cd" || job.kind === "merged" || !job.kind) {
        return Boolean(String(job.resultFolderId ?? "").trim());
    }
    return false;
}

/** @param {Record<string, any>} scrape @returns {string} */
function formatScrapeSummaryText(scrape) {
    const status = String(scrape?.status ?? "");
    const uploadedRaw = Number(scrape?.uploadedCount);
    const skippedRaw = Number(scrape?.skippedCount);
    const uploaded = Number.isFinite(uploadedRaw) ? Math.max(0, Math.trunc(uploadedRaw)) : 0;
    const skipped = Number.isFinite(skippedRaw) ? Math.max(0, Math.trunc(skippedRaw)) : 0;
    if (status === "done") {
        if (uploaded > 0) return `刮削完成 ${uploaded} 项`;
        if (skipped > 0) return `刮削已存在 ${skipped} 项`;
        return "刮削完成";
    }
    if (status === "partial") {
        if (uploaded > 0 || skipped > 0) return `刮削部分完成 ${uploaded} 项（跳过 ${skipped}）`;
        return "刮削部分完成";
    }
    if (status === "skipped") return "刮削已跳过";
    if (status === "failed") return "刮削失败";
    return "刮削状态未知";
}

/** @param {unknown} rawBytes @param {boolean} isFolder */
function formatCandidateSize(rawBytes, isFolder) {
    const bytes = Number(rawBytes);
    if (!Number.isFinite(bytes) || bytes < 0) return "";
    if (isFolder && bytes === 0) return "";
    if (bytes < 1024) return `${Math.round(bytes)} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** @param {Record<string, any>} candidate */
function readCandidateId(candidate) {
    return String(candidate?.id ?? candidate?.folderId ?? candidate?.fileId ?? candidate?.cid ?? candidate?.fid ?? "").trim();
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
     *   onScrape?: (jobId: string) => Promise<unknown> | unknown,
     *   onDismiss?: (jobId: string) => Promise<unknown> | unknown,
     *   onLoadManualCandidates?: (jobId: string) => Promise<readonly Record<string, any>[]> | readonly Record<string, any>[],
     *   onPickManualTarget?: (jobId: string, selection: { itemIds: string[] }) => Promise<unknown> | unknown,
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
        this.onScrape = options.onScrape ?? null;
        this.onDismiss = options.onDismiss ?? null;
        this.onLoadManualCandidates = options.onLoadManualCandidates ?? null;
        this.onPickManualTarget = options.onPickManualTarget ?? null;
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
        /** @type {{ jobId: string, candidates: Record<string, any>[], selectedIds: Set<string>, loading: boolean, submitting: boolean, error: string } | null} */
        this.pickingState = null;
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
        this._onContainerKeyDown = (/** @type {KeyboardEvent} */ event) => {
            if (event.key !== "Escape" || !this.pickingState) return;
            const target = /** @type {Element | null} */ (event.target);
            if (isInlineRenameInput(target)) return;
            event.preventDefault();
            event.stopPropagation();
            const fromDrawer = Boolean(this.drawerContent && target && this.drawerContent.contains(target));
            const pickedJobId = this.pickingState.jobId;
            this.pickingState = null;
            this.render();
            this.scheduleAutoCollapseIfNeeded();
            const hostContainer = fromDrawer ? this.drawerContent : this.bodyEl;
            const trigger = this.findJobActionButton(hostContainer, pickedJobId, "pick-target");
            trigger?.focus({ preventScroll: true });
        };

        this.root.addEventListener("mouseenter", this._onMouseEnter);
        this.root.addEventListener("mouseleave", this._onMouseLeave);
        this.root.addEventListener("keydown", this._onContainerKeyDown);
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
        if (this.disposed || this.collapsed || this.hovered || this.editingState || this.pickingState) return;
        if (!this.jobs.length) return;
        const allTerminal = this.jobs.every((job) => TERMINAL_STATUSES.has(job.status));
        if (!allTerminal) return;
        this.autoCollapseTimer = this.timers.setTimeout(() => {
            this.autoCollapseTimer = null;
            if (!this.disposed && !this.hovered && !this.editingState && !this.pickingState) {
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
        if (this.pickingState) {
            const pickJob = this.jobs.find((job) => String(job?.id ?? "") === this.pickingState?.jobId);
            if (!isJobManualPickable(pickJob)) {
                this.pickingState = null;
            } else if (Array.isArray(pickJob?.ambiguousCandidates) && pickJob.ambiguousCandidates.length > 0 && !this.pickingState.loading) {
                this.pickingState.candidates = [...pickJob.ambiguousCandidates];
                this.prunePickedIds();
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
            this.drawerContent.addEventListener("keydown", this._onContainerKeyDown);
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
        const content = this.drawerContent;
        this.drawerHandle = null;
        this.drawerContent = null;
        content?.removeEventListener("keydown", this._onContainerKeyDown);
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

        const cardMetaText = formatJobCardMeta(job);
        if (cardMetaText) {
            const cardMetaEl = doc.createElement("div");
            cardMetaEl.className = "jhs-115-org-card__meta";
            cardMetaEl.textContent = cardMetaText;
            card.append(cardMetaEl);
        }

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

        const hasScrapeTarget = job.status === "Done" && hasJobScrapeTarget(job);
        const scrapeInfo = hasScrapeTarget && job.scrape && typeof job.scrape === "object" ? job.scrape : null;
        if (scrapeInfo) {
            const scrapeStatus = String(scrapeInfo.status ?? "");
            const scrapeBox = doc.createElement("div");
            scrapeBox.className = `jhs-115-org-scrape jhs-115-org-scrape--${scrapeStatus || "skipped"}`;
            scrapeBox.setAttribute("data-jhs-115-org-scrape", scrapeStatus);
            const summaryLine = doc.createElement("div");
            summaryLine.className = "jhs-115-org-scrape__summary";
            summaryLine.textContent = formatScrapeSummaryText(scrapeInfo);
            scrapeBox.append(summaryLine);
            const scrapeWarnings = Array.isArray(scrapeInfo.warnings)
                ? scrapeInfo.warnings.map((/** @type {unknown} */ w) => String(w ?? "").trim()).filter(Boolean)
                : [];
            if (scrapeWarnings.length) {
                const warnList = doc.createElement("ul");
                warnList.className = "jhs-115-org-scrape__warnings";
                for (const warningText of scrapeWarnings) {
                    const warnItem = doc.createElement("li");
                    warnItem.textContent = warningText;
                    warnList.append(warnItem);
                }
                scrapeBox.append(warnList);
            }
            card.append(scrapeBox);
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

        if (hasScrapeTarget && !isBusyStage) {
            const scrapeBtn = doc.createElement("button");
            scrapeBtn.type = "button";
            scrapeBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
            scrapeBtn.setAttribute("data-jhs-115-org-action", "scrape");
            scrapeBtn.textContent = "重新补刮";
            if (this.isActionInFlight(jobId, "scrape")) {
                applyButtonBusyState(scrapeBtn, true);
            }
            scrapeBtn.addEventListener("click", () => {
                void this.runJobAction(
                    jobId,
                    "scrape",
                    '[data-jhs-115-org-action="scrape"]',
                    scrapeBtn,
                    () => this.onScrape?.(job.id),
                );
            });
            actions.append(scrapeBtn);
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

        if (isJobManualPickable(job)) {
            const isPickingThisJob = Boolean(this.pickingState && this.pickingState.jobId === jobId);
            const pickBtn = doc.createElement("button");
            pickBtn.type = "button";
            pickBtn.className = "jhs-btn jhs-btn--primary jhs-btn--sm";
            pickBtn.setAttribute("data-jhs-115-org-action", "pick-target");
            pickBtn.setAttribute("aria-expanded", String(isPickingThisJob));
            pickBtn.textContent = "手动选定目录/文件";
            pickBtn.addEventListener("click", () => {
                void this.toggleManualPicker(job);
            });
            actions.append(pickBtn);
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

        if (this.pickingState && this.pickingState.jobId === jobId) {
            card.append(this.buildManualPicker(job));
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
     * @param {HTMLElement | null} container
     * @param {string} jobId
     * @param {string} action
     * @returns {HTMLButtonElement | null}
     */
    findJobActionButton(container, jobId, action) {
        if (!container) return null;
        for (const card of container.querySelectorAll("[data-jhs-115-org-job]")) {
            if (card.getAttribute("data-jhs-115-org-job") !== jobId) continue;
            return /** @type {HTMLButtonElement | null} */ (card.querySelector(`[data-jhs-115-org-action="${action}"]`));
        }
        return null;
    }

    prunePickedIds() {
        if (!this.pickingState) return;
        const validIds = new Set(this.pickingState.candidates.map(readCandidateId).filter(Boolean));
        for (const id of [...this.pickingState.selectedIds]) {
            if (!validIds.has(id)) this.pickingState.selectedIds.delete(id);
        }
    }

    /** @param {Record<string, any>} job */
    async toggleManualPicker(job) {
        if (this.disposed) return;
        const jobId = String(job?.id ?? "");
        if (!jobId) return;
        if (this.pickingState && this.pickingState.jobId === jobId) {
            this.pickingState = null;
            this.render();
            this.scheduleAutoCollapseIfNeeded();
            return;
        }
        const initialCandidates = Array.isArray(job.ambiguousCandidates) ? [...job.ambiguousCandidates] : [];
        this.pickingState = {
            jobId,
            candidates: initialCandidates,
            selectedIds: new Set(),
            loading: false,
            submitting: false,
            error: "",
        };
        this.clearAutoCollapseTimer();
        if (initialCandidates.length === 0 && typeof this.onLoadManualCandidates === "function") {
            await this.loadManualCandidates(jobId);
            return;
        }
        this.render();
    }

    /** @param {string} jobId */
    async loadManualCandidates(jobId) {
        if (this.disposed || !this.pickingState || this.pickingState.jobId !== jobId) return;
        if (this.pickingState.loading || this.pickingState.submitting) return;
        this.pickingState.loading = true;
        this.pickingState.error = "";
        this.clearAutoCollapseTimer();
        this.render();
        try {
            const loaded = await this.onLoadManualCandidates?.(jobId);
            if (this.disposed || !this.pickingState || this.pickingState.jobId !== jobId) return;
            this.pickingState.candidates = Array.isArray(loaded) ? [...loaded] : [];
            this.prunePickedIds();
        } catch (error) {
            if (this.disposed || !this.pickingState || this.pickingState.jobId !== jobId) return;
            this.pickingState.error = error instanceof Error ? error.message : String(error);
        } finally {
            if (!this.disposed && this.pickingState && this.pickingState.jobId === jobId) {
                this.pickingState.loading = false;
                this.render();
                this.scheduleAutoCollapseIfNeeded();
            }
        }
    }

    /** @param {Record<string, any>} candidate @param {boolean} checked */
    toggleCandidateSelection(candidate, checked) {
        if (!this.pickingState || this.pickingState.submitting) return;
        const id = readCandidateId(candidate);
        if (!id) return;
        const isFolder = Boolean(candidate.isFolder);
        const { selectedIds, candidates } = this.pickingState;
        if (isFolder) {
            selectedIds.clear();
            if (checked) selectedIds.add(id);
        } else {
            for (const entry of candidates) {
                if (entry?.isFolder) selectedIds.delete(readCandidateId(entry));
            }
            if (checked) selectedIds.add(id);
            else selectedIds.delete(id);
        }
        this.pickingState.error = "";
        this.render();
    }

    /** @param {"new" | "match-misc"} preset */
    applyPickerPreset(preset) {
        if (!this.pickingState || this.pickingState.submitting || this.pickingState.loading) return;
        const job = this.jobs.find((entry) => String(entry?.id ?? "") === this.pickingState?.jobId);
        const snapshotIncomplete = isJobSnapshotIncomplete(job);
        const { candidates, selectedIds } = this.pickingState;
        if (preset === "new") {
            if (snapshotIncomplete) return;
            selectedIds.clear();
            const newFiles = candidates.filter((c) => Boolean(c?.isNew) && !c?.isFolder);
            if (newFiles.length) {
                for (const file of newFiles) {
                    const id = readCandidateId(file);
                    if (id) selectedIds.add(id);
                }
            } else {
                const newFolder = candidates.find((c) => Boolean(c?.isNew) && c?.isFolder && c?.hint === "match-folder")
                    || candidates.find((c) => Boolean(c?.isNew) && c?.isFolder);
                const id = readCandidateId(newFolder || {});
                if (id) selectedIds.add(id);
            }
        } else if (preset === "match-misc") {
            selectedIds.clear();
            if (snapshotIncomplete) {
                // 快照残缺时忽略 isNew 过滤，仅勾选明确匹配文件/目录，避免盲勾 misc 杂项。
                const matchFiles = candidates.filter((c) => Boolean(c) && !c.isFolder && c.hint === "match-file");
                if (matchFiles.length) {
                    for (const file of matchFiles) {
                        const id = readCandidateId(file);
                        if (id) selectedIds.add(id);
                    }
                } else {
                    const matchFolder = candidates.find((c) => Boolean(c?.isFolder) && c?.hint === "match-folder");
                    const id = readCandidateId(matchFolder || {});
                    if (id) selectedIds.add(id);
                }
            } else {
                const hasNewItems = candidates.some((c) => Boolean(c?.isNew));
                const matchingFiles = candidates.filter((c) => {
                    if (!c || c.isFolder) return false;
                    if (hasNewItems && !c.isNew) return false;
                    return c.hint === "match-file" || c.hint === "misc";
                });
                if (matchingFiles.length) {
                    for (const file of matchingFiles) {
                        const id = readCandidateId(file);
                        if (id) selectedIds.add(id);
                    }
                } else {
                    const matchFolder = candidates.find((c) => Boolean(c?.isFolder) && c?.hint === "match-folder");
                    const id = readCandidateId(matchFolder || {});
                    if (id) selectedIds.add(id);
                }
            }
        }
        this.pickingState.error = "";
        this.render();
    }

    /** @param {string} jobId */
    async submitManualPicker(jobId) {
        const state = this.pickingState;
        if (this.disposed || !state || state.jobId !== jobId) return;
        if (state.loading || state.submitting || state.selectedIds.size === 0) return;
        const itemIds = [...state.selectedIds];
        state.submitting = true;
        state.error = "";
        this.clearAutoCollapseTimer();
        this.render();
        try {
            await this.onPickManualTarget?.(jobId, { itemIds });
            if (!this.disposed && this.pickingState && this.pickingState.jobId === jobId) {
                this.pickingState = null;
            }
        } catch (error) {
            if (!this.disposed && this.pickingState && this.pickingState.jobId === jobId) {
                this.pickingState.error = error instanceof Error ? error.message : String(error);
            }
        } finally {
            if (!this.disposed && this.pickingState && this.pickingState.jobId === jobId) {
                this.pickingState.submitting = false;
            }
            if (!this.disposed) {
                this.render();
                this.scheduleAutoCollapseIfNeeded();
            }
        }
    }

    /** @param {Record<string, any>} job */
    buildManualPicker(job) {
        const doc = this.document;
        const state = this.pickingState;
        const jobId = String(job.id ?? "");
        const picker = doc.createElement("div");
        picker.className = "jhs-115-org-picker";
        picker.setAttribute("data-jhs-115-org-picker", jobId);

        const snapshotIncomplete = isJobSnapshotIncomplete(job);
        const presets = doc.createElement("div");
        presets.className = "jhs-115-org-picker__presets";

        const selectNewBtn = doc.createElement("button");
        selectNewBtn.type = "button";
        selectNewBtn.className = "jhs-btn jhs-btn--ghost jhs-btn--sm";
        selectNewBtn.setAttribute("data-jhs-115-org-picker-preset", "new");
        selectNewBtn.textContent = "全选新增";
        selectNewBtn.disabled = Boolean(
            snapshotIncomplete || state?.loading || state?.submitting || !state?.candidates.length,
        );
        if (snapshotIncomplete) {
            selectNewBtn.setAttribute("aria-disabled", "true");
            selectNewBtn.title = SNAPSHOT_INCOMPLETE_NEW_DISABLED_HINT;
        }
        selectNewBtn.addEventListener("click", () => this.applyPickerPreset("new"));

        const selectMatchMiscBtn = doc.createElement("button");
        selectMatchMiscBtn.type = "button";
        selectMatchMiscBtn.className = "jhs-btn jhs-btn--ghost jhs-btn--sm";
        selectMatchMiscBtn.setAttribute("data-jhs-115-org-picker-preset", "match-misc");
        selectMatchMiscBtn.textContent = "勾选匹配+同批杂项";
        selectMatchMiscBtn.disabled = Boolean(state?.loading || state?.submitting || !state?.candidates.length);
        selectMatchMiscBtn.addEventListener("click", () => this.applyPickerPreset("match-misc"));

        presets.append(selectNewBtn, selectMatchMiscBtn);
        picker.append(presets);

        if (snapshotIncomplete) {
            const hintEl = doc.createElement("div");
            hintEl.className = "jhs-115-org-picker__status";
            hintEl.textContent = SNAPSHOT_INCOMPLETE_NEW_DISABLED_HINT;
            picker.append(hintEl);
        }

        if (state?.loading) {
            const loadingEl = doc.createElement("div");
            loadingEl.className = "jhs-115-org-picker__status";
            loadingEl.textContent = "正在读取网盘目录候选...";
            picker.append(loadingEl);
        } else if (!state?.candidates.length) {
            const emptyEl = doc.createElement("div");
            emptyEl.className = "jhs-115-org-picker__status";
            emptyEl.textContent = "当前目录暂无可选条目，请点击刷新目录重试";
            picker.append(emptyEl);
        } else {
            const list = doc.createElement("div");
            list.className = "jhs-115-org-picker__list";
            for (const candidate of state.candidates) {
                const candidateId = readCandidateId(candidate);
                if (!candidateId) continue;
                const isFolder = Boolean(candidate.isFolder);
                const selected = state.selectedIds.has(candidateId);

                const row = doc.createElement("label");
                row.className = selected ? "jhs-115-org-picker__item is-selected" : "jhs-115-org-picker__item";
                row.setAttribute("data-jhs-115-org-picker-item", candidateId);

                const checkbox = doc.createElement("input");
                checkbox.type = "checkbox";
                checkbox.className = "jhs-115-org-picker__check";
                checkbox.checked = selected;
                checkbox.disabled = Boolean(state.submitting);
                checkbox.addEventListener("change", () => this.toggleCandidateSelection(candidate, checkbox.checked));

                const body = doc.createElement("div");
                body.className = "jhs-115-org-picker__body";

                const nameEl = doc.createElement("span");
                nameEl.className = "jhs-115-org-picker__name";
                nameEl.textContent = String(candidate.name || candidateId);

                const metaRow = doc.createElement("div");
                metaRow.className = "jhs-115-org-picker__meta";

                const typeBadge = doc.createElement("span");
                typeBadge.className = "jhs-115-org-badge";
                typeBadge.textContent = isFolder ? "目录" : "文件";
                metaRow.append(typeBadge);

                if (candidate.isNew) {
                    const newBadge = doc.createElement("span");
                    newBadge.className = "jhs-115-org-badge jhs-115-org-badge--accent";
                    newBadge.textContent = "新增";
                    metaRow.append(newBadge);
                }

                if (candidate.hint === "match-folder" || candidate.hint === "match-file") {
                    const recBadge = doc.createElement("span");
                    recBadge.className = "jhs-115-org-badge jhs-115-org-badge--success";
                    recBadge.textContent = "推荐";
                    metaRow.append(recBadge);
                }

                const sizeText = formatCandidateSize(candidate.size, isFolder);
                if (sizeText) {
                    const sizeEl = doc.createElement("span");
                    sizeEl.className = "jhs-115-org-picker__size";
                    sizeEl.textContent = sizeText;
                    metaRow.append(sizeEl);
                }

                body.append(nameEl, metaRow);
                row.append(checkbox, body);
                list.append(row);
            }
            picker.append(list);
        }

        if (state?.error) {
            const errEl = doc.createElement("div");
            errEl.className = "jhs-115-org-error";
            errEl.setAttribute("role", "alert");
            errEl.setAttribute("data-jhs-115-org-picker-error", "");
            errEl.textContent = state.error;
            picker.append(errEl);
        }

        const footer = doc.createElement("div");
        footer.className = "jhs-115-org-picker__footer";

        const confirmBtn = doc.createElement("button");
        confirmBtn.type = "button";
        confirmBtn.className = "jhs-btn jhs-btn--primary jhs-btn--sm";
        confirmBtn.setAttribute("data-jhs-115-org-picker-confirm", "");
        confirmBtn.textContent = "确认选定";
        if (state?.submitting) {
            applyButtonBusyState(confirmBtn, true);
        } else if (!state || state.loading || state.selectedIds.size === 0) {
            confirmBtn.disabled = true;
            confirmBtn.setAttribute("aria-disabled", "true");
        }
        confirmBtn.addEventListener("click", () => {
            void this.submitManualPicker(jobId);
        });

        const refreshBtn = doc.createElement("button");
        refreshBtn.type = "button";
        refreshBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
        refreshBtn.setAttribute("data-jhs-115-org-picker-refresh", "");
        refreshBtn.textContent = "刷新目录";
        if (state?.loading) {
            applyButtonBusyState(refreshBtn, true);
        } else if (state?.submitting) {
            refreshBtn.disabled = true;
            refreshBtn.setAttribute("aria-disabled", "true");
        }
        refreshBtn.addEventListener("click", () => {
            void this.loadManualCandidates(jobId);
        });

        const cancelBtn = doc.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "jhs-btn jhs-btn--ghost jhs-btn--sm";
        cancelBtn.setAttribute("data-jhs-115-org-picker-cancel", "");
        cancelBtn.textContent = "取消";
        cancelBtn.disabled = Boolean(state?.submitting);
        cancelBtn.addEventListener("click", () => {
            this.pickingState = null;
            this.render();
            this.scheduleAutoCollapseIfNeeded();
        });

        footer.append(confirmBtn, refreshBtn, cancelBtn);
        picker.append(footer);
        return picker;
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
        this.root.removeEventListener("keydown", this._onContainerKeyDown);
        this.collapseBtn.removeEventListener("click", this._onCollapseClick);
        this.closeBtn.removeEventListener("click", this._onCloseClick);
        this.desktopPillBtn.removeEventListener("click", this._onDesktopPillClick);
        this.mobilePillBtn.removeEventListener("click", this._onMobilePillClick);
        this.root.remove();
        this.drawerContent?.remove();
        this.drawerContent = null;
        this.editingState = null;
        this.pickingState = null;
        this.inFlightActions.clear();
        this.expandedDetailsKeys.clear();
    }
}
