// @ts-check

import { openOwnedDialog } from "../../core/dialog-shell.js";
import { isAbortError } from "../../core/jhs-error.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { offlineErrorLabel } from "../../core/offline-error-label.js";
import { parseManualOfflineBatch } from "../../core/one-one-five-manual-offline.js";

export const ONE115_MANUAL_OFFLINE_DIALOG_STYLE_ID = "jhs-115-manual-offline-dialog-style";

const CLIPBOARD_FALLBACK_TEXT = "无法读取剪贴板，请直接 Ctrl+V 粘贴到文本框";
const DEFAULT_TARGET_LABEL = "默认目录";
const KNOWN_OFFLINE_CODES = new Set([
    "AUTH_REQUIRED",
    "TOKEN_EXPIRED",
    "TOKEN_MISSING",
    "TIMEOUT",
    "NETWORK_ERROR",
    "CIRCUIT_OPEN",
]);
const STOP_BATCH_CODES = new Set(["AUTH_REQUIRED", "LOGIN_REQUIRED", "RATE_LIMITED"]);
const KNOWN_FAILURE_CODES = new Set([
    ...KNOWN_OFFLINE_CODES,
    "LOGIN_REQUIRED",
    "RATE_LIMITED",
    "ABORTED",
]);
const SAFE_RESULT_CODES = new Set([
    ...KNOWN_FAILURE_CODES,
    "TASK_EXISTS",
]);

let instanceSeq = 0;

export const ONE115_MANUAL_OFFLINE_DIALOG_STYLES = `
.jhs-dialog.jhs-115-manual-offline-dialog {
    display: flex;
    flex-direction: column;
    max-height: min(700px, calc(100dvh - 48px)) !important;
}
.jhs-dialog.jhs-115-manual-offline-dialog .layui-layer-title {
    flex: 0 0 auto;
}
.jhs-dialog.jhs-115-manual-offline-dialog > .layui-layer-content {
    flex: 1 1 auto;
    height: auto !important;
    max-height: 100%;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
}
.jhs-115-manual-offline {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    height: auto;
    min-height: 0;
    max-height: 100%;
    min-width: 0;
    overflow-x: hidden;
    background: var(--jhs-surface);
    color: var(--jhs-text);
    font-family: var(--jhs-font);
    box-sizing: border-box;
}
.jhs-115-mo__target-bar {
    flex: 0 0 auto;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-3) var(--jhs-space-4);
    border-bottom: 1px solid var(--jhs-border);
    background: var(--jhs-surface-2);
    min-width: 0;
}
.jhs-115-mo__target-info {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-1);
    flex: 1 1 200px;
    min-width: 0;
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-mo__target-label {
    color: var(--jhs-text-muted);
    white-space: nowrap;
}
.jhs-115-mo__target-value {
    color: var(--jhs-text);
    font-weight: var(--jhs-font-weight-semibold);
    overflow-wrap: anywhere;
}
.jhs-115-mo__target-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-1);
}
.jhs-115-mo__body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    padding: var(--jhs-space-3) var(--jhs-space-4);
    display: grid;
    align-content: start;
    gap: var(--jhs-space-3);
}
.jhs-115-mo__editor {
    display: grid;
    gap: var(--jhs-space-2);
    min-width: 0;
}
.jhs-115-mo__field-label {
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-xs);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
}
.jhs-115-mo__textarea {
    width: 100%;
    min-width: 0;
    min-height: 96px;
    resize: vertical;
    box-sizing: border-box;
    font-family: var(--jhs-font-mono);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-mo__tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-2);
}
.jhs-115-mo__code-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-2);
    margin-left: auto;
    min-width: 0;
}
.jhs-115-mo__code-input {
    width: 156px;
    min-width: 0;
    max-width: 100%;
    min-height: var(--jhs-control-height-sm);
    box-sizing: border-box;
}
.jhs-115-mo__status {
    margin: 0;
    padding: var(--jhs-space-2) var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface-2);
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
    overflow-wrap: anywhere;
}
.jhs-115-mo__status.is-warning {
    border-color: var(--jhs-warning);
    background: var(--jhs-warning-tint);
    color: var(--jhs-warning-text);
}
.jhs-115-mo__status.is-error {
    border-color: var(--jhs-danger);
    background: var(--jhs-danger-tint);
    color: var(--jhs-danger-text);
}
.jhs-115-mo__status.is-success {
    border-color: var(--jhs-success-text);
    background: var(--jhs-success-tint);
    color: var(--jhs-success-text);
}
.jhs-115-mo__counts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-2);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-tight);
}
.jhs-115-mo__count-pill {
    display: inline-flex;
    align-items: center;
    padding: var(--jhs-space-half) var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-pill);
    background: var(--jhs-surface-2);
    color: var(--jhs-text-muted);
    white-space: nowrap;
}
.jhs-115-mo__count-pill.is-valid {
    border-color: var(--jhs-success-text);
    background: var(--jhs-success-tint);
    color: var(--jhs-success-text);
}
.jhs-115-mo__count-pill.is-invalid {
    border-color: var(--jhs-danger);
    background: var(--jhs-danger-tint);
    color: var(--jhs-danger-text);
}
.jhs-115-mo__count-pill.is-dup {
    border-color: var(--jhs-warning);
    background: var(--jhs-warning-tint);
    color: var(--jhs-warning-text);
}
.jhs-115-mo__preview {
    display: grid;
    gap: var(--jhs-space-1);
    min-width: 0;
}
.jhs-115-mo__preview[hidden] {
    display: none;
}
.jhs-115-mo__row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: start;
    gap: var(--jhs-space-1) var(--jhs-space-2);
    padding: var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
    min-width: 0;
}
.jhs-115-mo__row.is-invalid {
    border-color: var(--jhs-danger);
    background: var(--jhs-danger-tint);
}
.jhs-115-mo__row.is-dup {
    background: var(--jhs-surface-2);
    color: var(--jhs-text-muted);
}
.jhs-115-mo__line-no {
    color: var(--jhs-text-muted);
    font-family: var(--jhs-font-mono);
    white-space: nowrap;
}
.jhs-115-mo__row-main {
    display: grid;
    gap: var(--jhs-space-half);
    min-width: 0;
}
.jhs-115-mo__row-text {
    color: var(--jhs-text);
    overflow-wrap: anywhere;
    word-break: break-word;
}
.jhs-115-mo__row-reason {
    color: var(--jhs-danger-text);
    overflow-wrap: anywhere;
}
.jhs-115-mo__row-reason.is-muted {
    color: var(--jhs-text-muted);
}
.jhs-115-mo__badge {
    display: inline-flex;
    align-items: center;
    padding: var(--jhs-space-half) var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-pill);
    background: var(--jhs-surface-2);
    color: var(--jhs-text-muted);
    font-weight: var(--jhs-font-weight-semibold);
    white-space: nowrap;
}
.jhs-115-mo__badge.is-valid,
.jhs-115-mo__badge.is-succeeded {
    border-color: var(--jhs-success-text);
    background: var(--jhs-success-tint);
    color: var(--jhs-success-text);
}
.jhs-115-mo__badge.is-running {
    border-color: var(--jhs-accent);
    background: var(--jhs-accent-tint);
    color: var(--jhs-accent-text);
}
.jhs-115-mo__badge.is-dup,
.jhs-115-mo__badge.is-skipped,
.jhs-115-mo__badge.is-aborted {
    border-color: var(--jhs-warning);
    background: var(--jhs-warning-tint);
    color: var(--jhs-warning-text);
}
.jhs-115-mo__badge.is-invalid,
.jhs-115-mo__badge.is-failed {
    border-color: var(--jhs-danger);
    background: var(--jhs-danger-tint);
    color: var(--jhs-danger-text);
}
.jhs-115-mo__footer {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-3) var(--jhs-space-4);
    border-top: 1px solid var(--jhs-border);
    background: var(--jhs-surface-2);
}
@media (max-width: 767px), (pointer: coarse) {
    .jhs-dialog.jhs-115-manual-offline-dialog {
        top: auto !important;
        bottom: 0 !important;
        left: 0 !important;
        right: 0 !important;
        width: 100% !important;
        max-width: 100% !important;
        max-height: 90dvh !important;
        border-radius: var(--jhs-radius-lg) var(--jhs-radius-lg) 0 0;
    }
    .jhs-115-mo__target-bar,
    .jhs-115-mo__body,
    .jhs-115-mo__footer {
        padding-inline: var(--jhs-space-3);
    }
    .jhs-115-mo__code-group {
        width: 100%;
        margin-left: 0;
    }
    .jhs-115-mo__code-input {
        flex: 1 1 140px;
        width: auto;
        min-height: var(--jhs-touch-target);
    }
    .jhs-115-mo__target-actions .jhs-btn,
    .jhs-115-mo__tools .jhs-btn,
    .jhs-115-mo__footer .jhs-btn {
        min-height: var(--jhs-touch-target);
    }
    .jhs-115-mo__row {
        grid-template-columns: auto minmax(0, 1fr);
    }
    .jhs-115-mo__badge {
        grid-column: 1 / -1;
        justify-self: start;
    }
    .jhs-115-mo__footer {
        flex-wrap: wrap;
    }
    .jhs-115-mo__footer .jhs-btn {
        flex: 1 1 0;
    }
}
`;

/** @typedef {{ folderId: string, name: string, path: string }} ManualOfflineTarget */
/** @typedef {import("../../core/one-one-five-manual-offline.js").ManualOfflineBatchItem} ManualOfflineBatchItem */
/** @typedef {"pending" | "running" | "succeeded" | "skipped" | "failed" | "aborted"} ItemRunState */
/** @typedef {{ item: ManualOfflineBatchItem, state: ItemRunState, message: string, code: string }} ManualOfflineItemOutcome */
/**
 * @typedef {{
 *   submitted: number,
 *   succeeded: number,
 *   skipped: number,
 *   failed: number,
 *   aborted: number,
 *   results: ManualOfflineItemOutcome[],
 *   target: ManualOfflineTarget | null,
 * }} ManualOfflineDialogResult
 */
/**
 * @typedef {{
 *   document: Document,
 *   dialog: Pick<import("../../contracts/ports.js").DialogPort, "open" | "close">,
 *   ui?: {
 *     getDialogArea?: (size: string) => string[],
 *     setupEscClose?: (index: number, options?: { requestClose?: (() => unknown) | null }) => void,
 *     releaseEscClose?: (index: number) => void,
 *   },
 *   styles?: { register?: (id: string, css: string) => (() => void) | void },
 *   jquery?: (el: Element) => any,
 *   title?: string,
 *   initialText?: string,
 *   initialTarget?: Partial<ManualOfflineTarget> | null,
 *   actorRecommendation?: Partial<ManualOfflineTarget> | null,
 *   movieContext?: { carNum?: string, title?: string } | null,
 *   pickFolder?: (context: { initialCid: string, title: string, scope: LifecycleScope, trigger: HTMLButtonElement }) => Promise<{ folderId?: string | number, name?: string, path?: string, trail?: readonly any[] } | null | undefined>,
 *   readClipboard?: () => Promise<string>,
 *   submitItem?: (item: ManualOfflineBatchItem, context: { target: ManualOfflineTarget | null, codeOverride: string, allowMissingCode: true, index: number, total: number, scope: LifecycleScope }) => Promise<any>,
 *   scope?: LifecycleScope,
 *   trigger?: HTMLElement | null,
 * }} Open115ManualOfflineDialogOptions
 */

/** @param {unknown} value @returns {string} */
function toSafeString(value) {
    return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

/** @param {Partial<ManualOfflineTarget> | null | undefined} input @returns {ManualOfflineTarget | null} */
function normalizeTarget(input) {
    if (!input || typeof input !== "object") return null;
    const folderId = toSafeString(input.folderId);
    if (!folderId) return null;
    const name = toSafeString(input.name) || folderId;
    const path = toSafeString(input.path) || name;
    return { folderId, name, path };
}

/** @param {ManualOfflineTarget | null} target @returns {string} */
function formatTargetLabel(target) {
    if (!target) return DEFAULT_TARGET_LABEL;
    return target.path || target.name || target.folderId || DEFAULT_TARGET_LABEL;
}

/** @param {unknown} errorOrCode @returns {string} */
function extractErrorCode(errorOrCode) {
    if (typeof errorOrCode === "string") return errorOrCode.trim();
    if (!errorOrCode || typeof errorOrCode !== "object") return "";
    const record = /** @type {Record<string, any>} */ (errorOrCode);
    return toSafeString(record.code ?? record.errorCode);
}

/** @param {unknown} code @returns {string} */
function toSafeResultCode(code) {
    const normalized = typeof code === "string" ? code.trim() : "";
    return SAFE_RESULT_CODES.has(normalized) ? normalized : "";
}

/** @param {unknown} code @param {string} fallback @returns {string} */
function formatSafeErrorByCode(code, fallback) {
    const normalized = typeof code === "string" ? code.trim() : "";
    if (normalized === "LOGIN_REQUIRED") return "云盘授权已失效，请重新登录";
    if (normalized === "RATE_LIMITED") return "请求过于频繁，请稍后重试";
    if (normalized === "TASK_EXISTS") return "任务已存在（跳过）";
    if (normalized === "ABORTED") return "操作已取消";
    if (KNOWN_OFFLINE_CODES.has(normalized)) return offlineErrorLabel(normalized);
    return fallback;
}

/** @param {ItemRunState} state @returns {string} */
function runStateLabel(state) {
    if (state === "pending") return "等待中";
    if (state === "running") return "推送中";
    if (state === "succeeded") return "成功";
    if (state === "skipped") return "已存在(跳过)";
    if (state === "failed") return "失败";
    return "已中止";
}

/**
 * Race an async submission against an AbortSignal so clicking Stop or closing
 * settles immediately even when an injected adapter ignores signal cancellation.
 * @template T
 * @param {Promise<T>} promise
 * @param {AbortSignal} signal
 * @returns {Promise<{ aborted: true } | { aborted: false, value: T }>}
 */
function raceWithAbort(promise, signal) {
    if (signal.aborted) {
        /** @type {unknown} */
        let ignoredLateError = null;
        promise.catch((err) => {
            ignoredLateError = err;
            return ignoredLateError;
        });
        return Promise.resolve({ aborted: true });
    }
    return new Promise((resolveRace, rejectRace) => {
        let settled = false;
        const onAbort = () => {
            if (settled) return;
            settled = true;
            resolveRace({ aborted: true });
        };
        signal.addEventListener("abort", onAbort, { once: true });
        promise.then(
            (value) => {
                signal.removeEventListener("abort", onAbort);
                if (settled) return;
                settled = true;
                resolveRace({ aborted: false, value });
            },
            (error) => {
                signal.removeEventListener("abort", onAbort);
                if (settled) return;
                settled = true;
                rejectRace(error);
            },
        );
    });
}

/**
 * Inject manual offline dialog styles once per document.
 * @param {Document | null | undefined} doc
 * @param {{ register?: (id: string, css: string) => (() => void) | void } | null | undefined} [styles]
 */
function ensure115ManualOfflineDialogStyles(doc, styles = null) {
    if (!doc || doc.getElementById(ONE115_MANUAL_OFFLINE_DIALOG_STYLE_ID)) return;
    if (typeof styles?.register === "function") {
        styles.register(ONE115_MANUAL_OFFLINE_DIALOG_STYLE_ID, ONE115_MANUAL_OFFLINE_DIALOG_STYLES);
        return;
    }
    const target = doc.head ?? doc.documentElement;
    if (!target) return;
    const style = doc.createElement("style");
    style.id = ONE115_MANUAL_OFFLINE_DIALOG_STYLE_ID;
    style.textContent = ONE115_MANUAL_OFFLINE_DIALOG_STYLES;
    target.appendChild(style);
}

/**
 * Open the unified single/batch 115 manual offline dialog (UI-09 second half).
 * @param {Open115ManualOfflineDialogOptions} options
 * @returns {Promise<ManualOfflineDialogResult | null>}
 */
export function open115ManualOfflineDialog({
    document,
    dialog,
    ui,
    styles,
    jquery,
    title = "115 手动离线",
    initialText = "",
    initialTarget = null,
    actorRecommendation = null,
    movieContext = null,
    pickFolder,
    readClipboard,
    submitItem,
    scope: parentScope,
    trigger = null,
}) {
    ensure115ManualOfflineDialogStyles(document, styles);
    const dialogSeq = ++instanceSeq;
    const textareaId = `jhs-115-manual-input-${dialogSeq}`;
    const codeInputId = `jhs-115-manual-code-${dialogSeq}`;
    const dialogScope = new LifecycleScope("one115-manual-offline-dialog");
    const recommendedTarget = normalizeTarget(actorRecommendation);

    /** @type {ManualOfflineTarget | null} */
    let currentTarget = normalizeTarget(initialTarget);
    let pickingFolder = false;
    let submitting = false;
    let finished = false;
    let startedSubmitting = false;
    let closing = false;
    /** @type {number | undefined} */
    let dialogId;
    /** @type {(() => void) | null} */
    let releaseParentCleanup = null;
    /** @type {LifecycleScope | null} */
    let submitScope = null;
    /** @type {import("../../core/one-one-five-manual-offline.js").ManualOfflineBatchResult} */
    let currentBatch = parseManualOfflineBatch(initialText);
    /** @type {ManualOfflineItemOutcome[]} */
    let runOutcomes = [];
    /** @type {ManualOfflineTarget | null} */
    let submittedTargetSnapshot = null;

    const shell = document.createElement("div");
    shell.className = "jhs-115-manual-offline jhs-ui";
    shell.hidden = true;

    // 顶栏目标目录选择栏
    const targetBar = document.createElement("div");
    targetBar.className = "jhs-115-mo__target-bar";
    const targetInfo = document.createElement("div");
    targetInfo.className = "jhs-115-mo__target-info";
    const targetLabel = document.createElement("span");
    targetLabel.className = "jhs-115-mo__target-label";
    targetLabel.textContent = "目标目录：";
    const targetValue = document.createElement("span");
    targetValue.className = "jhs-115-mo__target-value";
    targetInfo.append(targetLabel, targetValue);

    const targetActions = document.createElement("div");
    targetActions.className = "jhs-115-mo__target-actions";
    /** @type {HTMLButtonElement | null} */
    let adoptRecBtn = null;
    if (recommendedTarget) {
        adoptRecBtn = document.createElement("button");
        adoptRecBtn.type = "button";
        adoptRecBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm jhs-115-mo__adopt-rec";
        adoptRecBtn.textContent = `采纳推荐：${recommendedTarget.name}`;
        adoptRecBtn.title = recommendedTarget.path;
        targetActions.append(adoptRecBtn);
    }
    const pickFolderBtn = document.createElement("button");
    pickFolderBtn.type = "button";
    pickFolderBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm jhs-115-mo__pick-folder";
    pickFolderBtn.textContent = "选择目录…";
    const canPickFolder = typeof pickFolder === "function";
    pickFolderBtn.disabled = !canPickFolder;
    const clearTargetBtn = document.createElement("button");
    clearTargetBtn.type = "button";
    clearTargetBtn.className = "jhs-btn jhs-btn--ghost jhs-btn--sm jhs-115-mo__clear-target";
    clearTargetBtn.textContent = "清除回到默认";
    targetActions.append(pickFolderBtn, clearTargetBtn);
    targetBar.append(targetInfo, targetActions);

    // 主体
    const body = document.createElement("div");
    body.className = "jhs-115-mo__body jhs-scrollbar";

    const editor = document.createElement("div");
    editor.className = "jhs-115-mo__editor";
    const textareaLabel = document.createElement("label");
    textareaLabel.className = "jhs-115-mo__field-label";
    textareaLabel.htmlFor = textareaId;
    textareaLabel.textContent = "离线链接（每行一条，支持 magnet、ed2k://|file|…、裸 40 位 hex 或 32 位 base32）";

    const textarea = document.createElement("textarea");
    textarea.id = textareaId;
    textarea.rows = 4;
    textarea.className = "jhs-field jhs-textarea jhs-115-mo__textarea";
    textarea.placeholder = "粘贴磁力链接、ed2k 文件链接或 InfoHash，支持 # 注释行";
    textarea.value = typeof initialText === "string" ? initialText : "";

    const tools = document.createElement("div");
    tools.className = "jhs-115-mo__tools";
    const pasteBtn = document.createElement("button");
    pasteBtn.type = "button";
    pasteBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm jhs-115-mo__paste";
    pasteBtn.textContent = "粘贴剪贴板";
    const detectBtn = document.createElement("button");
    detectBtn.type = "button";
    detectBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm jhs-115-mo__detect-code";
    detectBtn.textContent = "识别番号";

    const codeGroup = document.createElement("div");
    codeGroup.className = "jhs-115-mo__code-group";
    const codeLabel = document.createElement("label");
    codeLabel.className = "jhs-115-mo__field-label";
    codeLabel.htmlFor = codeInputId;
    codeLabel.textContent = "番号覆写（可选）";
    const codeInput = document.createElement("input");
    codeInput.id = codeInputId;
    codeInput.type = "text";
    codeInput.className = "jhs-field jhs-115-mo__code-input";
    codeInput.placeholder = "留空则自动推断";
    codeGroup.append(codeLabel, codeInput);
    tools.append(pasteBtn, detectBtn, codeGroup);
    editor.append(textareaLabel, textarea, tools);

    const statusEl = document.createElement("p");
    statusEl.className = "jhs-115-mo__status";
    statusEl.setAttribute("role", "status");
    statusEl.setAttribute("aria-live", "polite");
    statusEl.hidden = true;

    const countsEl = document.createElement("div");
    countsEl.className = "jhs-115-mo__counts";

    const previewEl = document.createElement("div");
    previewEl.className = "jhs-115-mo__preview";

    body.append(editor, statusEl, countsEl, previewEl);

    // 页脚
    const footer = document.createElement("div");
    footer.className = "jhs-115-mo__footer";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "jhs-btn jhs-btn--secondary jhs-115-mo__cancel";
    cancelBtn.textContent = "取消";
    const submitBtn = document.createElement("button");
    submitBtn.type = "button";
    submitBtn.className = "jhs-btn jhs-btn--primary jhs-115-mo__submit";
    footer.append(cancelBtn, submitBtn);

    shell.append(targetBar, body, footer);

    /** @param {string} text @param {"neutral" | "warning" | "error" | "success"} [tone] */
    const setStatus = (text, tone = "neutral") => {
        statusEl.textContent = text;
        statusEl.hidden = !text;
        statusEl.classList.toggle("is-warning", tone === "warning");
        statusEl.classList.toggle("is-error", tone === "error");
        statusEl.classList.toggle("is-success", tone === "success");
    };

    const buildSummary = () => {
        let succeeded = 0;
        let skipped = 0;
        let failed = 0;
        let aborted = 0;
        for (const outcome of runOutcomes) {
            if (outcome.state === "succeeded") succeeded += 1;
            else if (outcome.state === "skipped") skipped += 1;
            else if (outcome.state === "failed") failed += 1;
            else if (outcome.state === "aborted") aborted += 1;
        }
        return /** @type {ManualOfflineDialogResult} */ ({
            submitted: runOutcomes.length,
            succeeded,
            skipped,
            failed,
            aborted,
            results: runOutcomes.map((entry) => ({ ...entry })),
            target: submittedTargetSnapshot ? { ...submittedTargetSnapshot } : null,
        });
    };

    const syncTargetBar = () => {
        targetValue.textContent = formatTargetLabel(currentTarget);
        const locked = submitting || finished || pickingFolder;
        pickFolderBtn.disabled = !canPickFolder || locked;
        clearTargetBtn.hidden = currentTarget === null;
        clearTargetBtn.disabled = locked;
        if (adoptRecBtn && recommendedTarget) {
            adoptRecBtn.hidden = currentTarget?.folderId === recommendedTarget.folderId;
            adoptRecBtn.disabled = locked;
        }
    };

    const syncControls = () => {
        const locked = submitting || finished || pickingFolder;
        textarea.disabled = locked;
        codeInput.disabled = locked;
        pasteBtn.disabled = locked;
        detectBtn.disabled = locked;
        syncTargetBar();
        if (finished) {
            cancelBtn.hidden = true;
            submitBtn.disabled = false;
            submitBtn.textContent = "完成";
            return;
        }
        if (submitting) {
            cancelBtn.hidden = false;
            cancelBtn.textContent = "停止推送";
            submitBtn.disabled = true;
            submitBtn.textContent = "推送中…";
            return;
        }
        cancelBtn.hidden = false;
        cancelBtn.textContent = "取消";
        submitBtn.disabled = currentBatch.validCount === 0 || pickingFolder;
        submitBtn.textContent = `推送离线 (${currentBatch.validCount})`;
    };

    const renderCounts = () => {
        countsEl.replaceChildren();
        const validPill = document.createElement("span");
        validPill.className = "jhs-115-mo__count-pill is-valid";
        validPill.textContent = `有效 ${currentBatch.validCount}`;
        const dupPill = document.createElement("span");
        dupPill.className = "jhs-115-mo__count-pill is-dup";
        dupPill.textContent = `重复 ${currentBatch.duplicateCount}`;
        const invalidPill = document.createElement("span");
        invalidPill.className = "jhs-115-mo__count-pill is-invalid";
        invalidPill.textContent = `非法 ${currentBatch.invalidCount}`;
        countsEl.append(validPill, dupPill, invalidPill);
        if (!startedSubmitting && currentBatch.validCount > 0 && currentBatch.invalidCount > 0) {
            const note = document.createElement("span");
            note.className = "jhs-115-mo__count-pill is-dup";
            note.textContent = "仅推送有效项，非法行将被跳过";
            countsEl.append(note);
        }
    };

    const renderPreview = () => {
        previewEl.replaceChildren();
        previewEl.hidden = true;
        if (startedSubmitting && runOutcomes.length > 0) {
            for (const outcome of runOutcomes) {
                const { item, state, message } = outcome;
                const row = document.createElement("div");
                row.className = "jhs-115-mo__row";
                if (state === "failed") row.classList.add("is-invalid");
                if (state === "skipped" || state === "aborted") row.classList.add("is-dup");

                const lineNo = document.createElement("span");
                lineNo.className = "jhs-115-mo__line-no";
                lineNo.textContent = `#${item.lineNumber}`;

                const main = document.createElement("div");
                main.className = "jhs-115-mo__row-main";
                const text = document.createElement("span");
                text.className = "jhs-115-mo__row-text";
                text.textContent = item.displayName || item.raw;
                main.append(text);
                if (message) {
                    const reason = document.createElement("span");
                    reason.className = `jhs-115-mo__row-reason${state === "failed" ? "" : " is-muted"}`;
                    reason.textContent = message;
                    main.append(reason);
                }

                const badge = document.createElement("span");
                badge.className = `jhs-115-mo__badge is-${state}`;
                badge.textContent = runStateLabel(state);

                row.append(lineNo, main, badge);
                previewEl.append(row);
            }
            previewEl.hidden = previewEl.childElementCount === 0;
            return;
        }

        for (const item of currentBatch.items) {
            const row = document.createElement("div");
            row.className = "jhs-115-mo__row";
            if (!item.valid) row.classList.add("is-invalid");
            else if (item.duplicate) row.classList.add("is-dup");

            const lineNo = document.createElement("span");
            lineNo.className = "jhs-115-mo__line-no";
            lineNo.textContent = `#${item.lineNumber}`;

            const main = document.createElement("div");
            main.className = "jhs-115-mo__row-main";
            const text = document.createElement("span");
            text.className = "jhs-115-mo__row-text";
            text.textContent = item.displayName || item.raw;
            main.append(text);
            if (!item.valid && item.error) {
                const reason = document.createElement("span");
                reason.className = "jhs-115-mo__row-reason";
                reason.textContent = item.error;
                main.append(reason);
            }

            const badge = document.createElement("span");
            if (!item.valid) {
                badge.className = "jhs-115-mo__badge is-invalid";
                badge.textContent = "非法";
            } else if (item.duplicate) {
                badge.className = "jhs-115-mo__badge is-dup";
                badge.textContent = "重复跳过";
            } else {
                badge.className = "jhs-115-mo__badge is-valid";
                badge.textContent = item.protocol === "ed2k" ? "有效 · ED2K" : "有效 · 磁力";
            }

            row.append(lineNo, main, badge);
            previewEl.append(row);
        }
        previewEl.hidden = previewEl.childElementCount === 0;
    };

    const refreshParse = () => {
        if (submitting || finished) return;
        currentBatch = parseManualOfflineBatch(textarea.value, { codeOverride: codeInput.value });
        renderCounts();
        renderPreview();
        syncControls();
    };

    const restoreTriggerFocus = () => {
        if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };

    return new Promise((resolvePromise, rejectPromise) => {
        let settled = false;
        /** @param {ManualOfflineDialogResult | null} value */
        const settle = (value) => {
            if (settled) return;
            settled = true;
            resolvePromise(value);
        };

        /** @param {number} fromIndex @param {string} reason */
        const markRemainingAborted = (fromIndex, reason) => {
            for (let j = fromIndex; j < runOutcomes.length; j += 1) {
                if (runOutcomes[j].state === "pending" || runOutcomes[j].state === "running") {
                    runOutcomes[j].state = "aborted";
                    runOutcomes[j].message = reason;
                }
            }
        };

        const resolveCloseResult = () => {
            if (!startedSubmitting) return null;
            markRemainingAborted(0, "已中止（用户取消）");
            return buildSummary();
        };

        /** @param {ManualOfflineDialogResult | null} [result] */
        const closeDialog = (result = null) => {
            void result;
            if (closing) return;
            closing = true;
            submitScope?.dispose();
            releaseParentCleanup?.();
            releaseParentCleanup = null;
            if (dialogId !== undefined) {
                const id = dialogId;
                dialogId = undefined;
                ui?.releaseEscClose?.(id);
                try {
                    dialog.close(id);
                } catch {
                    /* Layer might already be detached during parent teardown. */
                }
            }
            dialogScope.dispose();
            settle(resolveCloseResult());
            restoreTriggerFocus();
        };

        const requestCancelClose = () => {
            if (dialogScope.disposed) return false;
            closeDialog(null);
            return false;
        };

        const runBatchSubmit = async () => {
            if (submitting || finished || closing) return;
            if (currentBatch.validCount === 0) return;
            if (typeof submitItem !== "function") {
                setStatus("当前环境未接入离线提交服务，无法推送。", "error");
                return;
            }

            const validSnapshot = [...currentBatch.validItems];
            const codeOverride = codeInput.value.trim();
            submittedTargetSnapshot = currentTarget ? { ...currentTarget } : null;
            runOutcomes = validSnapshot.map((item) => ({
                item,
                state: "pending",
                message: "",
                code: "",
            }));
            startedSubmitting = true;
            submitting = true;
            const activeSubmitScope = new LifecycleScope("one115-manual-offline-submit");
            submitScope = activeSubmitScope;
            const releaseSubmitCleanup = dialogScope.addCleanup(() => {
                activeSubmitScope.dispose();
            });

            setStatus(`正在串行推送 ${validSnapshot.length} 条离线任务…`, "neutral");
            syncControls();
            renderCounts();
            renderPreview();

            /** @type {string} */
            let stopBanner = "";
            /** @type {"warning" | "error" | "success" | "neutral"} */
            let stopTone = "success";

            try {
                for (let index = 0; index < validSnapshot.length; index += 1) {
                    if (activeSubmitScope.disposed || closing) {
                        markRemainingAborted(index, "已中止（用户取消）");
                        stopBanner = "已停止推送，剩余任务未提交。";
                        stopTone = "warning";
                        break;
                    }
                    runOutcomes[index].state = "running";
                    renderPreview();

                    try {
                        let rawCall;
                        try {
                            rawCall = submitItem(validSnapshot[index], {
                                target: submittedTargetSnapshot ? { ...submittedTargetSnapshot } : null,
                                codeOverride,
                                allowMissingCode: true,
                                index,
                                total: validSnapshot.length,
                                scope: activeSubmitScope,
                            });
                        } catch (syncError) {
                            rawCall = Promise.reject(syncError);
                        }
                        const callPromise = Promise.resolve(rawCall);
                        const raced = await raceWithAbort(callPromise, activeSubmitScope.signal);
                        if (raced.aborted || activeSubmitScope.disposed || closing) {
                            markRemainingAborted(index, "已中止（用户取消）");
                            stopBanner = "已停止推送，剩余任务未提交。";
                            stopTone = "warning";
                            break;
                        }
                        const res = raced.value;
                        const resRecord = res && typeof res === "object" ? /** @type {Record<string, any>} */ (res) : null;
                        const resCode = extractErrorCode(resRecord);
                        const isSkipped = Boolean(
                            resRecord
                            && (
                                resRecord.skipped === true
                                || resRecord.duplicate === true
                                || resRecord.status === "skipped"
                                || resRecord.status === "exists"
                                || resCode === "TASK_EXISTS"
                            ),
                        );
                        const explicitSuccess = Boolean(
                            resRecord && (resRecord.ok === true || resRecord.success === true),
                        );
                        const isFailed = Boolean(
                            resRecord
                            && !isSkipped
                            && (
                                resRecord.success === false
                                || resRecord.ok === false
                                || resRecord.status === "error"
                                || resRecord.status === "failed"
                                || (!explicitSuccess && KNOWN_FAILURE_CODES.has(resCode))
                            ),
                        );

                        if (isSkipped) {
                            runOutcomes[index].state = "skipped";
                            runOutcomes[index].code = toSafeResultCode(resCode) || "TASK_EXISTS";
                            runOutcomes[index].message = "任务已存在，已跳过";
                        } else if (isFailed) {
                            const safeCode = toSafeResultCode(resCode);
                            runOutcomes[index].state = "failed";
                            runOutcomes[index].code = safeCode;
                            runOutcomes[index].message = formatSafeErrorByCode(safeCode, "离线提交失败，请检查授权后重试");
                            if (STOP_BATCH_CODES.has(resCode)) {
                                markRemainingAborted(index + 1, "已中止（授权失效/请求频控）");
                                stopBanner = resCode === "RATE_LIMITED"
                                    ? "触发请求频控，已中止剩余条目。"
                                    : "云盘授权已失效，已中止剩余条目，请重新登录后重试。";
                                stopTone = "error";
                                renderPreview();
                                break;
                            }
                        } else {
                            runOutcomes[index].state = "succeeded";
                            runOutcomes[index].message = "";
                        }
                    } catch (error) {
                        if (activeSubmitScope.disposed || closing || isAbortError(error)) {
                            markRemainingAborted(index, "已中止（用户取消）");
                            stopBanner = "已停止推送，剩余任务未提交。";
                            stopTone = "warning";
                            renderPreview();
                            break;
                        }
                        const errCode = extractErrorCode(error);
                        const safeErrCode = toSafeResultCode(errCode);
                        runOutcomes[index].state = "failed";
                        runOutcomes[index].code = safeErrCode;
                        runOutcomes[index].message = formatSafeErrorByCode(safeErrCode, "离线提交失败，请检查授权后重试");
                        if (STOP_BATCH_CODES.has(errCode)) {
                            markRemainingAborted(index + 1, "已中止（授权失效/请求频控）");
                            stopBanner = errCode === "RATE_LIMITED"
                                ? "触发请求频控，已中止剩余条目。"
                                : "云盘授权已失效，已中止剩余条目，请重新登录后重试。";
                            stopTone = "error";
                            renderPreview();
                            break;
                        }
                    }
                    renderPreview();
                }
            } finally {
                releaseSubmitCleanup();
                activeSubmitScope.dispose();
                if (submitScope === activeSubmitScope) submitScope = null;
                submitting = false;
                finished = true;
                if (!closing && !dialogScope.disposed) {
                    const summary = buildSummary();
                    const summaryText = `推送结束：成功 ${summary.succeeded}，跳过 ${summary.skipped}，失败 ${summary.failed}，中止 ${summary.aborted}。`;
                    setStatus(stopBanner ? `${stopBanner}${summaryText}` : summaryText, stopBanner ? stopTone : (summary.failed > 0 ? "warning" : "success"));
                    renderPreview();
                    syncControls();
                }
            }
        };

        if (adoptRecBtn && recommendedTarget) {
            dialogScope.listen(adoptRecBtn, "click", () => {
                if (submitting || finished || pickingFolder) return;
                currentTarget = { ...recommendedTarget };
                syncTargetBar();
                setStatus(`已切换目标目录：${formatTargetLabel(currentTarget)}`, "neutral");
            });
        }

        dialogScope.listen(clearTargetBtn, "click", () => {
            if (submitting || finished || pickingFolder) return;
            currentTarget = null;
            syncTargetBar();
        });

        if (canPickFolder) {
            dialogScope.listen(pickFolderBtn, "click", () => {
                if (submitting || finished || pickingFolder || dialogScope.disposed) return;
                pickingFolder = true;
                pickFolderBtn.setAttribute("aria-busy", "true");
                syncControls();
                void (async () => {
                    try {
                        const selected = await pickFolder({
                            initialCid: currentTarget?.folderId || recommendedTarget?.folderId || "0",
                            title: "选择离线目标目录",
                            scope: dialogScope,
                            trigger: pickFolderBtn,
                        });
                        if (dialogScope.disposed || closing) return;
                        const normalized = normalizeTarget(/** @type {Partial<ManualOfflineTarget> | null | undefined} */ (selected));
                        if (normalized) {
                            currentTarget = normalized;
                            setStatus(`已选择目标目录：${formatTargetLabel(currentTarget)}`, "neutral");
                        }
                    } catch (error) {
                        if (!dialogScope.disposed && !closing) {
                            setStatus(formatSafeErrorByCode(extractErrorCode(error), "打开目录选择器失败，请稍后重试。"), "error");
                        }
                    } finally {
                        pickingFolder = false;
                        if (!dialogScope.disposed && !closing) {
                            pickFolderBtn.removeAttribute("aria-busy");
                            syncControls();
                        }
                    }
                })();
            });
        }

        dialogScope.listen(textarea, "input", refreshParse);
        dialogScope.listen(codeInput, "input", refreshParse);

        dialogScope.listen(pasteBtn, "click", () => {
            if (submitting || finished || dialogScope.disposed) return;
            void (async () => {
                try {
                    const reader = typeof readClipboard === "function"
                        ? readClipboard
                        : () => {
                            const clipboard = document.defaultView?.navigator?.clipboard ?? globalThis.navigator?.clipboard;
                            if (typeof clipboard?.readText !== "function") {
                                return Promise.reject(new Error("clipboard unavailable"));
                            }
                            return clipboard.readText();
                        };
                    const pasted = await reader();
                    if (dialogScope.disposed || closing || submitting || finished) return;
                    const text = typeof pasted === "string" ? pasted.trim() : "";
                    if (!text) {
                        setStatus("剪贴板为空，请直接 Ctrl+V 粘贴到文本框", "warning");
                        textarea.focus({ preventScroll: true });
                        return;
                    }
                    const existing = textarea.value.trim();
                    textarea.value = existing ? `${existing}\n${text}` : text;
                    refreshParse();
                    setStatus("已从剪贴板粘贴内容。", "neutral");
                } catch (error) {
                    if (!dialogScope.disposed && !closing) {
                        void error;
                        setStatus(CLIPBOARD_FALLBACK_TEXT, "warning");
                        textarea.focus({ preventScroll: true });
                    }
                }
            })();
        });

        dialogScope.listen(detectBtn, "click", () => {
            if (submitting || finished) return;
            const parsedWithoutOverride = parseManualOfflineBatch(textarea.value);
            const detected = parsedWithoutOverride.inferredCode || toSafeString(movieContext?.carNum);
            if (!detected) {
                setStatus("未识别到番号，无番号链接仍可直接推送。", "neutral");
                return;
            }
            codeInput.value = detected;
            refreshParse();
            setStatus(`已识别番号：${detected}`, "success");
        });

        dialogScope.listen(cancelBtn, "click", () => {
            if (submitting) {
                submitScope?.dispose();
                return;
            }
            closeDialog(null);
        });

        dialogScope.listen(submitBtn, "click", () => {
            if (finished) {
                closeDialog(null);
                return;
            }
            void runBatchSubmit();
        });

        dialogScope.listen(shell, "keydown", (rawEvent) => {
            const event = /** @type {KeyboardEvent} */ (rawEvent);
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.preventDefault();
            event.stopPropagation();
            requestCancelClose();
        });

        if (parentScope && !parentScope.disposed) {
            releaseParentCleanup = parentScope.addCleanup(() => {
                closeDialog(null);
            });
        }

        refreshParse();
        document.body.append(shell);
        try {
            dialogId = openOwnedDialog(dialog, dialogScope, {
                root: shell,
                type: 1,
                title,
                content: jquery ? jquery(shell) : shell,
                scrollbar: false,
                area: ui?.getDialogArea?.("form"),
                ui: { size: "form", body: "scroll" },
                cancel: requestCancelClose,
                success: (/** @type {any} */ element, /** @type {number} */ layerId) => {
                    dialogId = layerId;
                    shell.hidden = false;
                    const layerEl = element?.nodeType === 1 ? element : element?.[0] ?? null;
                    layerEl?.classList?.add("jhs-115-manual-offline-dialog");
                    layerEl?.querySelector?.(".layui-layer-content")?.style?.removeProperty?.("height");
                    ui?.setupEscClose?.(layerId, { requestClose: requestCancelClose });
                },
                end: () => {
                    const id = dialogId;
                    dialogId = undefined;
                    if (id !== undefined) ui?.releaseEscClose?.(id);
                    submitScope?.dispose();
                    releaseParentCleanup?.();
                    releaseParentCleanup = null;
                    if (!closing) {
                        closing = true;
                        settle(resolveCloseResult());
                        queueMicrotask(restoreTriggerFocus);
                    }
                },
            });
        } catch (error) {
            releaseParentCleanup?.();
            releaseParentCleanup = null;
            dialogScope.dispose();
            restoreTriggerFocus();
            rejectPromise(error);
        }
    });
}
