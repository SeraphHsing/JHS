// @ts-check

import { openOwnedDialog } from "../../core/dialog-shell.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { offlineErrorLabel } from "../../core/offline-error-label.js";
import { HOST_BUTTON_RESET_GUARD } from "../../core/theme.js";

export const ONE115_FOLDER_PICKER_STYLE_ID = "jhs-115-folder-picker-style";

const ROOT_CID = "0";
const ROOT_LABEL = "115 根目录";
const PAGE_LIMIT = 100;
const MAX_PINS_DISPLAY = 10;
const MAX_FOLDER_NAME_LENGTH = 180;
const POSITIVE_CID_PATTERN = /^[1-9]\d*$/;
const INVALID_FOLDER_NAME_CHARS = /[/\\:*?"<>|\u0000-\u001f\u007f]/;
const KNOWN_OFFLINE_CODES = new Set([
    "AUTH_REQUIRED",
    "TOKEN_EXPIRED",
    "TOKEN_MISSING",
    "TIMEOUT",
    "NETWORK_ERROR",
    "CIRCUIT_OPEN",
]);

export const ONE115_FOLDER_PICKER_STYLES = `
.jhs-115-folder-picker {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    min-width: 0;
    overflow-x: hidden;
    background: var(--jhs-surface);
    color: var(--jhs-text);
    font-family: var(--jhs-font);
    box-sizing: border-box;
}
.jhs-115-fp__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-3) var(--jhs-space-4);
    border-bottom: 1px solid var(--jhs-border);
    background: var(--jhs-surface-2);
    min-width: 0;
}
.jhs-115-fp__breadcrumbs {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--jhs-space-1);
    flex: 1 1 auto;
    min-width: 0;
}
.jhs-115-fp__crumb-sep {
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    user-select: none;
}
:where(.jhs-115-folder-picker) .jhs-115-fp__crumb${HOST_BUTTON_RESET_GUARD} {
    display: inline-flex;
    align-items: center;
    min-height: var(--jhs-control-height-sm);
    max-width: 100%;
    padding: 0 var(--jhs-space-2);
    border: 1px solid transparent;
    border-radius: var(--jhs-radius-xs);
    background: transparent;
    color: var(--jhs-accent);
    font-size: var(--jhs-font-size-sm);
    line-height: var(--jhs-line-height-tight);
    cursor: pointer;
    overflow-wrap: anywhere;
}
:where(.jhs-115-folder-picker) .jhs-115-fp__crumb:hover${HOST_BUTTON_RESET_GUARD} {
    background: var(--jhs-surface-hover);
    border-color: var(--jhs-border);
}
:where(.jhs-115-folder-picker) .jhs-115-fp__crumb[aria-current="page"]${HOST_BUTTON_RESET_GUARD} {
    color: var(--jhs-text);
    font-weight: var(--jhs-font-weight-semibold);
}
.jhs-115-fp__pin-toggle {
    flex: none;
    white-space: nowrap;
}
.jhs-115-fp__pins {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-1);
    padding: var(--jhs-space-2) var(--jhs-space-4);
    border-bottom: 1px solid var(--jhs-border);
    background: var(--jhs-surface);
    min-width: 0;
}
.jhs-115-fp__pins-label {
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    margin-right: var(--jhs-space-1);
}
.jhs-115-fp__pins-empty {
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-fp__pin-chip {
    display: inline-flex;
    align-items: center;
    max-width: 100%;
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-pill);
    background: var(--jhs-surface-2);
    overflow: hidden;
}
:where(.jhs-115-folder-picker) .jhs-115-fp__pin-jump${HOST_BUTTON_RESET_GUARD} {
    display: inline-flex;
    align-items: center;
    min-height: var(--jhs-control-height-sm);
    max-width: 220px;
    padding: 0 var(--jhs-space-2);
    border: 0;
    background: transparent;
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-tight);
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
:where(.jhs-115-folder-picker) .jhs-115-fp__pin-jump:hover${HOST_BUTTON_RESET_GUARD} {
    background: var(--jhs-surface-hover);
    color: var(--jhs-accent);
}
:where(.jhs-115-folder-picker) .jhs-115-fp__pin-remove${HOST_BUTTON_RESET_GUARD} {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: var(--jhs-control-height-sm);
    min-height: var(--jhs-control-height-sm);
    padding: 0 var(--jhs-space-1);
    border: 0;
    border-left: 1px solid var(--jhs-border);
    background: transparent;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-sm);
    line-height: 1;
    cursor: pointer;
}
:where(.jhs-115-folder-picker) .jhs-115-fp__pin-remove:hover${HOST_BUTTON_RESET_GUARD} {
    background: var(--jhs-danger-tint);
    color: var(--jhs-danger-text);
}
.jhs-115-fp__toolbar {
    display: flex;
    align-items: center;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-2) var(--jhs-space-4);
    border-bottom: 1px solid var(--jhs-border);
    background: var(--jhs-surface);
}
.jhs-115-fp__search {
    width: 100%;
    min-width: 0;
    min-height: var(--jhs-control-height-sm);
}
.jhs-115-fp__status {
    margin: 0;
    padding: var(--jhs-space-2) var(--jhs-space-4);
    border-bottom: 1px solid var(--jhs-border);
    background: var(--jhs-surface-2);
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
    overflow-wrap: anywhere;
}
.jhs-115-fp__status.is-error {
    background: var(--jhs-danger-tint);
    color: var(--jhs-danger-text);
}
.jhs-115-fp__status.is-success {
    background: var(--jhs-accent-tint);
    color: var(--jhs-success-text);
}
.jhs-115-fp__body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    padding: var(--jhs-space-2) var(--jhs-space-4);
    display: grid;
    align-content: start;
    gap: var(--jhs-space-1);
}
.jhs-115-fp__list {
    display: grid;
    gap: var(--jhs-space-1);
    min-width: 0;
}
.jhs-115-fp__empty {
    margin: var(--jhs-space-4) 0;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-sm);
    text-align: center;
}
.jhs-115-fp__row {
    display: flex;
    align-items: center;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-1) var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface);
    min-width: 0;
    transition: background-color var(--jhs-motion-fast) var(--jhs-ease),
        border-color var(--jhs-motion-fast) var(--jhs-ease);
}
.jhs-115-fp__row:hover {
    border-color: var(--jhs-border-strong);
    background: var(--jhs-surface-2);
}
:where(.jhs-115-folder-picker) .jhs-115-fp__row-enter${HOST_BUTTON_RESET_GUARD} {
    flex: 1 1 auto;
    min-width: 0;
    min-height: var(--jhs-control-height);
    padding: var(--jhs-space-1) var(--jhs-space-2);
    border: 0;
    border-radius: var(--jhs-radius-xs);
    background: transparent;
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
    text-align: left;
    cursor: pointer;
    overflow-wrap: anywhere;
}
:where(.jhs-115-folder-picker) .jhs-115-fp__row-enter:hover${HOST_BUTTON_RESET_GUARD} {
    color: var(--jhs-accent);
}
.jhs-115-fp__row-rename {
    flex: none;
    min-width: var(--jhs-control-height-sm);
    min-height: var(--jhs-control-height-sm);
}
.jhs-115-fp__inline-form,
.jhs-115-fp__create-form {
    display: flex;
    align-items: center;
    gap: var(--jhs-space-2);
    flex: 1 1 auto;
    min-width: 0;
}
.jhs-115-fp__inline-input,
.jhs-115-fp__create-input {
    flex: 1 1 auto;
    min-width: 0;
    min-height: var(--jhs-control-height-sm);
}
.jhs-115-fp__load-more-wrap {
    display: flex;
    justify-content: center;
    padding: var(--jhs-space-2) 0;
}
.jhs-115-fp__create-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-2) var(--jhs-space-4);
    border-top: 1px solid var(--jhs-border);
    background: var(--jhs-surface);
}
.jhs-115-fp__footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-3) var(--jhs-space-4);
    border-top: 1px solid var(--jhs-border);
    background: var(--jhs-surface-2);
}
.jhs-115-fp__disabled-reason {
    margin: 0;
    flex: 1 1 200px;
    min-width: 0;
    color: var(--jhs-warning-text);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
    overflow-wrap: anywhere;
}
.jhs-115-fp__footer-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--jhs-space-2);
    margin-left: auto;
}
@media (max-width: 767px), (pointer: coarse) {
    .jhs-dialog.jhs-115-folder-picker-dialog {
        top: auto !important;
        bottom: 0 !important;
        left: 0 !important;
        right: 0 !important;
        width: 100% !important;
        max-width: 100% !important;
        max-height: 85dvh !important;
        border-radius: var(--jhs-radius-lg) var(--jhs-radius-lg) 0 0;
    }
    .jhs-115-fp__header {
        flex-wrap: wrap;
        padding: var(--jhs-space-2) var(--jhs-space-3);
    }
    .jhs-115-fp__pins,
    .jhs-115-fp__toolbar,
    .jhs-115-fp__status,
    .jhs-115-fp__body,
    .jhs-115-fp__create-bar,
    .jhs-115-fp__footer {
        padding-inline: var(--jhs-space-3);
    }
    .jhs-115-fp__crumb,
    .jhs-115-fp__pin-toggle,
    .jhs-115-fp__pin-jump,
    .jhs-115-fp__pin-remove,
    .jhs-115-fp__row-enter,
    .jhs-115-fp__row-rename,
    .jhs-115-fp__load-more,
    .jhs-115-fp__new-folder,
    .jhs-115-fp__inline-form .jhs-btn,
    .jhs-115-fp__create-form .jhs-btn,
    .jhs-115-fp__footer-actions .jhs-btn {
        min-height: var(--jhs-touch-target);
    }
    .jhs-115-fp__pin-remove,
    .jhs-115-fp__row-rename {
        min-width: var(--jhs-touch-target);
    }
    .jhs-115-fp__inline-form,
    .jhs-115-fp__create-form {
        flex-wrap: wrap;
    }
    .jhs-115-fp__inline-input,
    .jhs-115-fp__create-input {
        flex-basis: 100%;
    }
    .jhs-115-fp__footer-actions {
        width: 100%;
        margin-left: 0;
    }
    .jhs-115-fp__footer-actions .jhs-btn {
        flex: 1 1 0;
    }
}
`;

/** @typedef {{ cid: string, name: string }} FolderTrailItem */
/** @typedef {{ folderId: string, name: string, path: string, trail: FolderTrailItem[] }} FolderPickerResult */
/** @typedef {{ folderId: string, name: string }} FolderEntry */
/**
 * @typedef {{
 *     document: Document,
 *     dialog: Pick<import("../../contracts/ports.js").DialogPort, "open" | "close">,
 *     ui?: {
 *         getDialogArea?: (size: string) => string[],
 *         setupEscClose?: (index: number, options?: { requestClose?: (() => unknown) | null }) => void,
 *         releaseEscClose?: (index: number) => void,
 *     },
 *     styles?: { register?: (id: string, css: string) => (() => void) | void },
 *     jquery?: (el: Element) => any,
 *     offline: {
 *         listDirectory: (integrationId: string, folderId: string, context?: Record<string, any>) => Promise<any>,
 *         createFolder: (integrationId: string, name: string, parentFolderId?: string, context?: Record<string, any>) => Promise<any>,
 *         renameFile: (integrationId: string, fileId: string, newName: string, context?: Record<string, any>) => Promise<any>,
 *     },
 *     folderPins?: {
 *         list: (accountId: unknown) => Promise<Array<{ cid: string, name: string, path: string, trail: FolderTrailItem[] }>>,
 *         pin: (accountId: unknown, entry: { cid: string, name: string, path: string, trail: FolderTrailItem[] }) => Promise<any>,
 *         unpin: (accountId: unknown, cid: string) => Promise<any>,
 *     },
 *     accountId?: string,
 *     title?: string,
 *     initialCid?: string | number,
 *     initialTrail?: Array<{ cid?: string | number, folderId?: string | number, name?: string }>,
 *     disallowIds?: Iterable<string | number>,
 *     allowPin?: boolean,
 *     scope?: LifecycleScope,
 *     trigger?: HTMLElement | null,
 * }} Open115FolderPickerOptions
 */

/** @param {unknown} value @returns {string} */
function normalizeCid(value) {
    const raw = typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
    if (raw === ROOT_CID) return ROOT_CID;
    return POSITIVE_CID_PATTERN.test(raw) ? raw : "";
}

/** @param {unknown} rawTrail @returns {FolderTrailItem[]} */
function normalizeTrail(rawTrail) {
    if (!Array.isArray(rawTrail)) return [];
    /** @type {FolderTrailItem[]} */
    const result = [];
    for (const item of rawTrail) {
        if (!item || typeof item !== "object") continue;
        const record = /** @type {Record<string, any>} */ (item);
        const cid = normalizeCid(record.cid ?? record.folderId);
        const name = typeof record.name === "string" ? record.name.trim() : "";
        if (!cid || cid === ROOT_CID || !name) continue;
        result.push({ cid, name });
    }
    return result;
}

/** @param {FolderTrailItem[]} trail @returns {string} */
function buildPathFromTrail(trail) {
    if (!trail.length) return "/";
    return `/${trail.map((item) => item.name).join("/")}`;
}

/** @param {unknown} raw @returns {string | null} */
function validateFolderName(raw) {
    const name = typeof raw === "string" ? raw.trim() : "";
    if (!name) return "文件夹名称不能为空";
    if (name === "." || name === "..") return "文件夹名称不能为 . 或 ..";
    if (name.length > MAX_FOLDER_NAME_LENGTH) return `文件夹名称不能超过 ${MAX_FOLDER_NAME_LENGTH} 个字符`;
    if (INVALID_FOLDER_NAME_CHARS.test(name)) return '文件夹名称不能包含 / \\ : * ? " < > | 等非法字符';
    return null;
}

/** @param {unknown} error @param {string} fallback @returns {string} */
function formatPickerError(error, fallback) {
    const code = error && typeof error === "object" && "code" in error
        ? String(/** @type {Record<string, any>} */ (error).code || "")
        : "";
    if (code === "RATE_LIMITED") return "请求过于频繁，请稍后重试";
    if (code === "ABORTED") return "操作已取消";
    if (KNOWN_OFFLINE_CODES.has(code)) return offlineErrorLabel(code);
    return fallback;
}

/** @param {unknown} reason @returns {string} */
function pinFailureMessage(reason) {
    if (reason === "limit-reached") return `常用目录已达上限（最多 ${MAX_PINS_DISPLAY} 个），请先移除后再钉选`;
    if (reason === "unsupported-version") return "常用目录数据版本不受支持，已拒绝覆盖";
    if (reason === "invalid-account") return "未确认 115 账号，暂无法钉选目录";
    if (reason === "invalid-entry") return "当前目录信息无效，暂无法钉选";
    return "钉选操作失败，请稍后重试";
}

/** @param {unknown} rawItems @param {string} currentCid @returns {FolderEntry[]} */
function extractFolders(rawItems, currentCid) {
    if (!Array.isArray(rawItems)) return [];
    /** @type {FolderEntry[]} */
    const folders = [];
    for (const item of rawItems) {
        if (!item || typeof item !== "object" || item.isFolder !== true) continue;
        const folderId = normalizeCid(item.folderId ?? item.cid);
        const name = typeof item.name === "string" ? item.name.trim() : "";
        if (!folderId || folderId === ROOT_CID || folderId === currentCid || !name) continue;
        folders.push({ folderId, name });
    }
    return folders;
}

/**
 * Inject folder picker styles once per document.
 * @param {Document | null | undefined} doc
 * @param {{ register?: (id: string, css: string) => (() => void) | void } | null | undefined} [styles]
 */
function ensure115FolderPickerStyles(doc, styles = null) {
    if (!doc || doc.getElementById(ONE115_FOLDER_PICKER_STYLE_ID)) return;
    if (typeof styles?.register === "function") {
        styles.register(ONE115_FOLDER_PICKER_STYLE_ID, ONE115_FOLDER_PICKER_STYLES);
        return;
    }
    const target = doc.head ?? doc.documentElement;
    if (!target) return;
    const style = doc.createElement("style");
    style.id = ONE115_FOLDER_PICKER_STYLE_ID;
    style.textContent = ONE115_FOLDER_PICKER_STYLES;
    target.appendChild(style);
}

/**
 * Open the shared 115 folder picker dialog.
 * Returns the selected folder metadata, or null when cancelled / closed via Escape.
 * @param {Open115FolderPickerOptions} options
 * @returns {Promise<FolderPickerResult | null>}
 */
export function open115FolderPicker({
    document,
    dialog,
    ui,
    styles,
    jquery,
    offline,
    folderPins,
    accountId = "",
    title = "选择 115 目录",
    initialCid = ROOT_CID,
    initialTrail = [],
    disallowIds,
    allowPin = true,
    scope: parentScope,
    trigger = null,
}) {
    ensure115FolderPickerStyles(document, styles);
    const normalizedAccountId = typeof accountId === "string" ? accountId.trim() : "";
    const pinsEnabled = allowPin !== false && Boolean(folderPins);
    const disallowSet = new Set(
        disallowIds
            ? [...disallowIds].map((id) => normalizeCid(id)).filter(Boolean)
            : [],
    );
    const pickerScope = new LifecycleScope("one115-folder-picker");

    let currentCid = normalizeCid(initialCid) || ROOT_CID;
    /** @type {FolderTrailItem[]} */
    let currentTrail = currentCid === ROOT_CID ? [] : normalizeTrail(initialTrail);
    /** @type {FolderEntry[]} */
    let loadedFolders = [];
    /** @type {FolderEntry[]} */
    let createdInToken = [];
    /** @type {Array<{ cid: string, name: string, path: string, trail: FolderTrailItem[] }>} */
    let pins = [];
    let searchKeyword = "";
    let nextOffset = 0;
    let hasMore = false;
    let loading = false;
    let loadingMore = false;
    let requestToken = 0;
    let mutationSeq = 0;
    let mutating = false;
    let renamingFolderId = "";
    let creatingFolder = false;
    /** @type {number | undefined} */
    let dialogId;
    let closing = false;
    /** @type {(() => void) | null} */
    let releaseParentCleanup = null;

    const shell = document.createElement("div");
    shell.className = "jhs-115-folder-picker jhs-ui";
    shell.hidden = true;

    const header = document.createElement("div");
    header.className = "jhs-115-fp__header";
    const breadcrumbsEl = document.createElement("nav");
    breadcrumbsEl.className = "jhs-115-fp__breadcrumbs";
    breadcrumbsEl.setAttribute("aria-label", "目录路径");
    header.append(breadcrumbsEl);

    /** @type {HTMLButtonElement | null} */
    let pinToggleBtn = null;
    /** @type {HTMLDivElement | null} */
    let pinsBarEl = null;
    if (pinsEnabled) {
        pinToggleBtn = document.createElement("button");
        pinToggleBtn.type = "button";
        pinToggleBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm jhs-115-fp__pin-toggle";
        header.append(pinToggleBtn);

        pinsBarEl = document.createElement("div");
        pinsBarEl.className = "jhs-115-fp__pins";
    }

    const toolbar = document.createElement("div");
    toolbar.className = "jhs-115-fp__toolbar";
    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.className = "jhs-field jhs-115-fp__search";
    searchInput.placeholder = "筛选当前已加载文件夹…";
    searchInput.setAttribute("aria-label", "筛选当前已加载文件夹");
    toolbar.append(searchInput);

    const statusEl = document.createElement("p");
    statusEl.className = "jhs-115-fp__status";
    statusEl.setAttribute("role", "status");
    statusEl.setAttribute("aria-live", "polite");
    statusEl.hidden = true;

    const body = document.createElement("div");
    body.className = "jhs-115-fp__body jhs-scrollbar";
    const listEl = document.createElement("div");
    listEl.className = "jhs-115-fp__list";
    const emptyEl = document.createElement("p");
    emptyEl.className = "jhs-115-fp__empty";
    emptyEl.hidden = true;
    const loadMoreWrap = document.createElement("div");
    loadMoreWrap.className = "jhs-115-fp__load-more-wrap";
    const loadMoreBtn = document.createElement("button");
    loadMoreBtn.type = "button";
    loadMoreBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm jhs-115-fp__load-more";
    loadMoreBtn.textContent = "加载更多";
    loadMoreBtn.hidden = true;
    loadMoreWrap.append(loadMoreBtn);
    body.append(listEl, emptyEl, loadMoreWrap);

    const createBar = document.createElement("div");
    createBar.className = "jhs-115-fp__create-bar";
    const newFolderBtn = document.createElement("button");
    newFolderBtn.type = "button";
    newFolderBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm jhs-115-fp__new-folder";
    newFolderBtn.textContent = "＋ 新建文件夹";

    const createForm = document.createElement("form");
    createForm.className = "jhs-115-fp__create-form";
    createForm.hidden = true;
    const createInput = document.createElement("input");
    createInput.type = "text";
    createInput.className = "jhs-field jhs-115-fp__create-input";
    createInput.placeholder = "输入新文件夹名称";
    createInput.setAttribute("aria-label", "新文件夹名称");
    const createConfirmBtn = document.createElement("button");
    createConfirmBtn.type = "submit";
    createConfirmBtn.className = "jhs-btn jhs-btn--primary jhs-btn--sm jhs-115-fp__create-confirm";
    createConfirmBtn.textContent = "创建";
    const createCancelBtn = document.createElement("button");
    createCancelBtn.type = "button";
    createCancelBtn.className = "jhs-btn jhs-btn--ghost jhs-btn--sm jhs-115-fp__create-cancel";
    createCancelBtn.textContent = "取消";
    createForm.append(createInput, createConfirmBtn, createCancelBtn);
    createBar.append(newFolderBtn, createForm);

    const footer = document.createElement("div");
    footer.className = "jhs-115-fp__footer";
    const disabledReasonEl = document.createElement("p");
    disabledReasonEl.className = "jhs-115-fp__disabled-reason";
    disabledReasonEl.hidden = true;
    const footerActions = document.createElement("div");
    footerActions.className = "jhs-115-fp__footer-actions";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "jhs-btn jhs-btn--secondary jhs-115-fp__cancel";
    cancelBtn.textContent = "取消";
    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "jhs-btn jhs-btn--primary jhs-115-fp__confirm";
    confirmBtn.textContent = "选择当前目录";
    footerActions.append(cancelBtn, confirmBtn);
    footer.append(disabledReasonEl, footerActions);

    shell.append(header);
    if (pinsBarEl) shell.append(pinsBarEl);
    shell.append(toolbar, statusEl, body, createBar, footer);

    /** @param {string} text @param {"neutral" | "error" | "success"} [tone] */
    const setStatus = (text, tone = "neutral") => {
        statusEl.textContent = text;
        statusEl.hidden = !text;
        statusEl.classList.toggle("is-error", tone === "error");
        statusEl.classList.toggle("is-success", tone === "success");
    };

    const getCurrentName = () => (currentCid === ROOT_CID ? ROOT_LABEL : currentTrail[currentTrail.length - 1]?.name || currentCid);

    const getDisabledReason = () => {
        if (currentCid === ROOT_CID) return "不能选择根目录，请进入具体文件夹";
        if (disallowSet.has(currentCid)) return "不能选择此目录（已禁止）";
        if (currentTrail.some((item) => disallowSet.has(item.cid))) return "不能选择被禁选目录的子目录";
        return "";
    };

    const syncFooter = () => {
        const reason = getDisabledReason();
        confirmBtn.disabled = Boolean(reason) || mutating;
        disabledReasonEl.textContent = reason;
        disabledReasonEl.hidden = !reason;
    };

    const renderBreadcrumbs = () => {
        breadcrumbsEl.replaceChildren();
        /** @type {FolderTrailItem[]} */
        const nodes = [{ cid: ROOT_CID, name: ROOT_LABEL }, ...currentTrail];
        nodes.forEach((node, index) => {
            if (index > 0) {
                const sep = document.createElement("span");
                sep.className = "jhs-115-fp__crumb-sep";
                sep.textContent = "/";
                sep.setAttribute("aria-hidden", "true");
                breadcrumbsEl.append(sep);
            }
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "jhs-115-fp__crumb";
            btn.textContent = node.name;
            if (index === nodes.length - 1) btn.setAttribute("aria-current", "page");
            btn.addEventListener("click", () => {
                if (index === nodes.length - 1) return;
                const nextTrail = index === 0 ? [] : currentTrail.slice(0, index);
                void loadDirectory(node.cid, nextTrail);
            });
            breadcrumbsEl.append(btn);
        });
    };

    const syncPinToggle = () => {
        if (!pinToggleBtn) return;
        const isCurrentPinned = currentCid !== ROOT_CID && pins.some((item) => item.cid === currentCid);
        pinToggleBtn.textContent = isCurrentPinned ? "★ 已钉选" : "☆ 钉选当前";
        pinToggleBtn.setAttribute("aria-pressed", String(isCurrentPinned));
        pinToggleBtn.disabled = currentCid === ROOT_CID || !normalizedAccountId || mutating;
    };

    const renderPins = () => {
        if (!pinsBarEl) return;
        pinsBarEl.replaceChildren();
        const label = document.createElement("span");
        label.className = "jhs-115-fp__pins-label";
        label.textContent = "常用：";
        pinsBarEl.append(label);
        const visiblePins = pins.slice(0, MAX_PINS_DISPLAY);
        if (!visiblePins.length) {
            const emptyHint = document.createElement("span");
            emptyHint.className = "jhs-115-fp__pins-empty";
            emptyHint.textContent = normalizedAccountId ? "暂无钉选目录" : "未确认账号";
            pinsBarEl.append(emptyHint);
            syncPinToggle();
            return;
        }
        for (const item of visiblePins) {
            const chip = document.createElement("span");
            chip.className = "jhs-115-fp__pin-chip";
            const jumpBtn = document.createElement("button");
            jumpBtn.type = "button";
            jumpBtn.className = "jhs-115-fp__pin-jump";
            jumpBtn.textContent = item.name;
            jumpBtn.title = item.path || item.name;
            jumpBtn.addEventListener("click", () => {
                const trailFromPin = normalizeTrail(item.trail);
                const nextTrail = trailFromPin.length ? trailFromPin : [{ cid: item.cid, name: item.name }];
                void loadDirectory(item.cid, nextTrail);
            });
            const removeBtn = document.createElement("button");
            removeBtn.type = "button";
            removeBtn.className = "jhs-115-fp__pin-remove";
            removeBtn.textContent = "×";
            removeBtn.disabled = mutating;
            removeBtn.setAttribute("aria-label", `移除钉选 ${item.name}`);
            removeBtn.addEventListener("click", (event) => {
                event.preventDefault();
                event.stopPropagation();
                void handleUnpin(item.cid, item.name);
            });
            chip.append(jumpBtn, removeBtn);
            pinsBarEl.append(chip);
        }
        syncPinToggle();
    };

    const syncCreateForm = () => {
        createForm.hidden = !creatingFolder;
        newFolderBtn.hidden = creatingFolder;
        newFolderBtn.disabled = mutating;
        createConfirmBtn.disabled = mutating;
        createCancelBtn.disabled = mutating;
    };

    const syncBusyState = () => {
        syncPinToggle();
        syncCreateForm();
        syncFooter();
        loadMoreBtn.disabled = loading || loadingMore || mutating;
        for (const btn of listEl.querySelectorAll(".jhs-115-fp__row-rename, .jhs-115-fp__inline-confirm, .jhs-115-fp__inline-cancel")) {
            /** @type {HTMLButtonElement} */ (btn).disabled = mutating;
        }
        for (const btn of pinsBarEl?.querySelectorAll(".jhs-115-fp__pin-remove") ?? []) {
            /** @type {HTMLButtonElement} */ (btn).disabled = mutating;
        }
    };

    /** @param {boolean} restoreFocus */
    const closeInlineForms = (restoreFocus) => {
        const wasCreating = creatingFolder;
        const previousRenameId = renamingFolderId;
        creatingFolder = false;
        renamingFolderId = "";
        createInput.value = "";
        syncCreateForm();
        renderList();
        if (!restoreFocus) return;
        if (wasCreating) {
            newFolderBtn.focus({ preventScroll: true });
            return;
        }
        if (previousRenameId) {
            const targetRow = [...listEl.querySelectorAll(".jhs-115-fp__row")]
                .find((el) => el.getAttribute("data-folder-id") === previousRenameId);
            const btn = /** @type {HTMLButtonElement | null} */ (targetRow?.querySelector(".jhs-115-fp__row-rename") ?? null);
            btn?.focus({ preventScroll: true });
        }
    };

    const renderList = () => {
        listEl.replaceChildren();
        const keyword = searchKeyword.trim().toLowerCase();
        const filtered = keyword
            ? loadedFolders.filter((entry) => entry.name.toLowerCase().includes(keyword))
            : loadedFolders;

        for (const entry of filtered) {
            const row = document.createElement("div");
            row.className = "jhs-115-fp__row";
            row.dataset.folderId = entry.folderId;

            if (renamingFolderId === entry.folderId) {
                const form = document.createElement("form");
                form.className = "jhs-115-fp__inline-form";
                const input = document.createElement("input");
                input.type = "text";
                input.className = "jhs-field jhs-115-fp__inline-input";
                input.value = entry.name;
                input.setAttribute("aria-label", `新文件夹名称（原名 ${entry.name}）`);
                const confirmRenameBtn = document.createElement("button");
                confirmRenameBtn.type = "submit";
                confirmRenameBtn.className = "jhs-btn jhs-btn--primary jhs-btn--sm jhs-115-fp__inline-confirm";
                confirmRenameBtn.textContent = "确定";
                confirmRenameBtn.disabled = mutating;
                const cancelRenameBtn = document.createElement("button");
                cancelRenameBtn.type = "button";
                cancelRenameBtn.className = "jhs-btn jhs-btn--ghost jhs-btn--sm jhs-115-fp__inline-cancel";
                cancelRenameBtn.textContent = "取消";
                cancelRenameBtn.disabled = mutating;

                form.addEventListener("submit", (event) => {
                    event.preventDefault();
                    void submitRename(entry, input.value);
                });
                cancelRenameBtn.addEventListener("click", () => {
                    if (!mutating) closeInlineForms(true);
                });
                form.append(input, confirmRenameBtn, cancelRenameBtn);
                row.append(form);
                listEl.append(row);
                queueMicrotask(() => {
                    if (input.isConnected) {
                        input.focus({ preventScroll: true });
                        input.select?.();
                    }
                });
                continue;
            }

            const enterBtn = document.createElement("button");
            enterBtn.type = "button";
            enterBtn.className = "jhs-115-fp__row-enter";
            enterBtn.textContent = entry.name;
            enterBtn.addEventListener("click", () => {
                if (mutating) return;
                void loadDirectory(entry.folderId, [...currentTrail, { cid: entry.folderId, name: entry.name }]);
            });

            const renameBtn = document.createElement("button");
            renameBtn.type = "button";
            renameBtn.className = "jhs-btn jhs-btn--ghost jhs-btn--sm jhs-115-fp__row-rename";
            renameBtn.textContent = "✎";
            renameBtn.setAttribute("aria-label", `重命名 ${entry.name}`);
            renameBtn.disabled = mutating;
            renameBtn.addEventListener("click", (event) => {
                event.stopPropagation();
                if (mutating) return;
                creatingFolder = false;
                createInput.value = "";
                syncCreateForm();
                renamingFolderId = entry.folderId;
                setStatus("");
                renderList();
            });

            row.append(enterBtn, renameBtn);
            listEl.append(row);
        }

        if (loading) {
            emptyEl.textContent = "正在读取目录…";
            emptyEl.hidden = false;
        } else if (!filtered.length) {
            if (keyword) emptyEl.textContent = "当前已加载目录中无匹配结果";
            else if (hasMore) emptyEl.textContent = "当前已加载页暂无子文件夹，可点击「加载更多」";
            else emptyEl.textContent = "此目录下暂无子文件夹";
            emptyEl.hidden = false;
        } else {
            emptyEl.hidden = true;
        }

        loadMoreBtn.hidden = !hasMore;
        loadMoreBtn.disabled = loading || loadingMore || mutating;
        loadMoreBtn.textContent = loadingMore ? "加载中…" : "加载更多";
    };

    const loadPins = async () => {
        if (!pinsEnabled || !folderPins || !normalizedAccountId) {
            renderPins();
            return;
        }
        try {
            const list = await folderPins.list(normalizedAccountId);
            if (pickerScope.disposed) return;
            pins = Array.isArray(list) ? list.slice(0, MAX_PINS_DISPLAY) : [];
        } catch {
            if (pickerScope.disposed) return;
            pins = [];
        }
        renderPins();
    };

    /** @param {string} targetCid @param {FolderTrailItem[]} targetTrail */
    const loadDirectory = async (targetCid, targetTrail) => {
        const token = ++requestToken;
        ++mutationSeq;
        mutating = false;
        currentCid = normalizeCid(targetCid) || ROOT_CID;
        currentTrail = currentCid === ROOT_CID ? [] : targetTrail.map((item) => ({ cid: item.cid, name: item.name }));
        loadedFolders = [];
        createdInToken = [];
        nextOffset = 0;
        hasMore = false;
        loading = true;
        loadingMore = false;
        searchKeyword = "";
        searchInput.value = "";
        creatingFolder = false;
        renamingFolderId = "";
        createInput.value = "";
        setStatus("");
        renderBreadcrumbs();
        syncBusyState();
        renderList();

        try {
            const response = await offline.listDirectory("one115", currentCid, {
                offset: 0,
                limit: PAGE_LIMIT,
                scope: pickerScope,
            });
            if (pickerScope.disposed || token !== requestToken) return;
            const rawItems = Array.isArray(response?.items) ? response.items : [];
            const seen = new Set();
            const serverFolders = extractFolders(rawItems, currentCid).filter((entry) => {
                if (seen.has(entry.folderId)) return false;
                seen.add(entry.folderId);
                return true;
            });
            // Preserve folders created locally within this same directory generation before the slow list returned.
            const pendingCreated = createdInToken.filter((entry) => !seen.has(entry.folderId));
            loadedFolders = pendingCreated.length ? [...pendingCreated, ...serverFolders] : serverFolders;
            const serverBreadcrumbs = currentCid === ROOT_CID ? [] : normalizeTrail(response?.breadcrumbs);
            if (serverBreadcrumbs.length) {
                currentTrail = serverBreadcrumbs;
                renderBreadcrumbs();
                syncPinToggle();
                syncFooter();
            }
            const candidateOffset = Number(response?.nextOffset);
            nextOffset = Number.isSafeInteger(candidateOffset) && candidateOffset >= rawItems.length
                ? candidateOffset
                : rawItems.length;
            hasMore = response?.hasMore === true;
        } catch (error) {
            if (pickerScope.disposed || token !== requestToken) return;
            setStatus(formatPickerError(error, "目录读取失败，请稍后重试"), "error");
        } finally {
            if (!pickerScope.disposed && token === requestToken) {
                loading = false;
                renderList();
            }
        }
    };

    const loadMore = async () => {
        if (loading || loadingMore || !hasMore || mutating) return;
        const token = requestToken;
        loadingMore = true;
        renderList();
        try {
            const response = await offline.listDirectory("one115", currentCid, {
                offset: nextOffset,
                limit: PAGE_LIMIT,
                scope: pickerScope,
            });
            if (pickerScope.disposed || token !== requestToken) return;
            const rawItems = Array.isArray(response?.items) ? response.items : [];
            const existingIds = new Set(loadedFolders.map((entry) => entry.folderId));
            for (const entry of extractFolders(rawItems, currentCid)) {
                if (existingIds.has(entry.folderId)) continue;
                existingIds.add(entry.folderId);
                loadedFolders.push(entry);
            }
            const candidateOffset = Number(response?.nextOffset);
            nextOffset = Number.isSafeInteger(candidateOffset) && candidateOffset > nextOffset
                ? candidateOffset
                : nextOffset + rawItems.length;
            hasMore = response?.hasMore === true;
        } catch (error) {
            if (pickerScope.disposed || token !== requestToken) return;
            setStatus(formatPickerError(error, "加载更多目录失败，请稍后重试"), "error");
        } finally {
            if (!pickerScope.disposed && token === requestToken) {
                loadingMore = false;
                renderList();
            }
        }
    };

    const handleTogglePin = async () => {
        if (!pinsEnabled || !folderPins || currentCid === ROOT_CID || !normalizedAccountId || mutating) return;
        const token = requestToken;
        const targetCid = currentCid;
        const myMutation = ++mutationSeq;
        const isCurrentPinned = pins.some((item) => item.cid === targetCid);
        mutating = true;
        syncBusyState();
        try {
            if (isCurrentPinned) {
                const res = await folderPins.unpin(normalizedAccountId, targetCid);
                if (pickerScope.disposed) return;
                if (!res?.ok) {
                    if (token === requestToken && currentCid === targetCid) {
                        setStatus(pinFailureMessage(res?.reason), "error");
                    }
                    return;
                }
                pins = Array.isArray(res.items) ? res.items.slice(0, MAX_PINS_DISPLAY) : [];
                renderPins();
                if (token === requestToken && currentCid === targetCid) {
                    setStatus("已移除常用目录钉选", "success");
                }
                return;
            }
            const trailSnapshot = currentTrail.length
                ? currentTrail.map((item) => ({ cid: item.cid, name: item.name }))
                : [{ cid: targetCid, name: getCurrentName() }];
            const res = await folderPins.pin(normalizedAccountId, {
                cid: targetCid,
                name: getCurrentName(),
                path: buildPathFromTrail(trailSnapshot),
                trail: trailSnapshot,
            });
            if (pickerScope.disposed) return;
            if (!res?.ok) {
                if (token === requestToken && currentCid === targetCid) {
                    setStatus(pinFailureMessage(res?.reason), "error");
                }
                return;
            }
            pins = Array.isArray(res.items) ? res.items.slice(0, MAX_PINS_DISPLAY) : [];
            renderPins();
            if (token === requestToken && currentCid === targetCid) {
                setStatus("已钉选当前目录", "success");
            }
        } catch (error) {
            if (!pickerScope.disposed && token === requestToken && currentCid === targetCid) {
                setStatus(formatPickerError(error, "钉选操作失败，请稍后重试"), "error");
            }
        } finally {
            if (myMutation === mutationSeq && mutating) {
                mutating = false;
                if (!pickerScope.disposed) syncBusyState();
            }
        }
    };

    /** @param {string} cid @param {string} name */
    const handleUnpin = async (cid, name) => {
        if (!pinsEnabled || !folderPins || !normalizedAccountId || mutating) return;
        const token = requestToken;
        const targetCid = currentCid;
        const myMutation = ++mutationSeq;
        mutating = true;
        syncBusyState();
        try {
            const res = await folderPins.unpin(normalizedAccountId, cid);
            if (pickerScope.disposed) return;
            if (!res?.ok) {
                if (token === requestToken && currentCid === targetCid) {
                    setStatus(pinFailureMessage(res?.reason), "error");
                }
                return;
            }
            pins = Array.isArray(res.items) ? res.items.slice(0, MAX_PINS_DISPLAY) : [];
            renderPins();
            if (token === requestToken && currentCid === targetCid) {
                setStatus(`已移除「${name}」`, "success");
            }
        } catch (error) {
            if (!pickerScope.disposed && token === requestToken && currentCid === targetCid) {
                setStatus(formatPickerError(error, "移除钉选失败，请稍后重试"), "error");
            }
        } finally {
            if (myMutation === mutationSeq && mutating) {
                mutating = false;
                if (!pickerScope.disposed) syncBusyState();
            }
        }
    };

    /** Sync in-memory pinned chip label/path suffix after an in-place rename without reordering.
     * @param {string} folderId @param {string} nextName */
    const syncRenamedPinInMemory = (folderId, nextName) => {
        let changed = false;
        pins = pins.map((item) => {
            if (item.cid !== folderId) return item;
            changed = true;
            const nextTrail = item.trail.map((node) => (node.cid === folderId ? { ...node, name: nextName } : node));
            const pathParts = (item.path || "").split("/").filter(Boolean);
            const nextPath = pathParts.length
                ? `/${[...pathParts.slice(0, -1), nextName].join("/")}`
                : buildPathFromTrail(nextTrail);
            return { ...item, name: nextName, path: nextPath, trail: nextTrail };
        });
        if (changed) renderPins();
    };

    /** @param {FolderEntry} entry @param {string} rawNextName */
    const submitRename = async (entry, rawNextName) => {
        if (mutating) return;
        const validationError = validateFolderName(rawNextName);
        if (validationError) {
            setStatus(validationError, "error");
            return;
        }
        const nextName = rawNextName.trim();
        if (nextName === entry.name) {
            closeInlineForms(true);
            return;
        }
        const token = requestToken;
        const parentCid = currentCid;
        const myMutation = ++mutationSeq;
        mutating = true;
        syncBusyState();
        try {
            const res = await offline.renameFile("one115", entry.folderId, nextName, {
                scope: pickerScope,
                expectedAccountId: normalizedAccountId,
            });
            if (pickerScope.disposed) return;
            if (res?.success !== true) {
                if (token === requestToken && currentCid === parentCid) {
                    setStatus("重命名失败，请稍后重试", "error");
                }
                return;
            }
            syncRenamedPinInMemory(entry.folderId, nextName);
            if (token !== requestToken || currentCid !== parentCid) return;
            entry.name = nextName;
            const createdEntry = createdInToken.find((item) => item.folderId === entry.folderId);
            if (createdEntry) createdEntry.name = nextName;
            renamingFolderId = "";
            setStatus(`已重命名为「${nextName}」`, "success");
            mutating = false;
            syncBusyState();
            renderList();
            return;
        } catch (error) {
            if (!pickerScope.disposed && token === requestToken && currentCid === parentCid) {
                setStatus(formatPickerError(error, "重命名失败，请稍后重试"), "error");
            }
        } finally {
            if (myMutation === mutationSeq && mutating) {
                mutating = false;
                if (!pickerScope.disposed) syncBusyState();
            }
        }
    };

    /** @param {string} rawName */
    const submitCreate = async (rawName) => {
        if (mutating) return;
        const validationError = validateFolderName(rawName);
        if (validationError) {
            setStatus(validationError, "error");
            return;
        }
        const name = rawName.trim();
        const token = requestToken;
        const parentCid = currentCid;
        const myMutation = ++mutationSeq;
        mutating = true;
        syncBusyState();
        try {
            const res = await offline.createFolder("one115", name, parentCid, {
                scope: pickerScope,
                expectedAccountId: normalizedAccountId,
            });
            if (pickerScope.disposed || token !== requestToken || currentCid !== parentCid) return;
            const createdId = normalizeCid(res?.folderId);
            if (res?.success !== true || !createdId || createdId === ROOT_CID) {
                setStatus("新建文件夹失败，请稍后重试", "error");
                return;
            }
            const createdName = typeof res?.name === "string" && res.name.trim() ? res.name.trim() : name;
            const existingCreatedIndex = createdInToken.findIndex((item) => item.folderId === createdId);
            if (existingCreatedIndex >= 0) createdInToken[existingCreatedIndex].name = createdName;
            else createdInToken.unshift({ folderId: createdId, name: createdName });
            const existingIndex = loadedFolders.findIndex((item) => item.folderId === createdId);
            if (existingIndex >= 0) loadedFolders[existingIndex].name = createdName;
            else loadedFolders.unshift({ folderId: createdId, name: createdName });
            creatingFolder = false;
            createInput.value = "";
            setStatus(`已创建文件夹「${createdName}」`, "success");
            mutating = false;
            syncBusyState();
            renderList();
            return;
        } catch (error) {
            if (!pickerScope.disposed && token === requestToken && currentCid === parentCid) {
                setStatus(formatPickerError(error, "新建文件夹失败，请稍后重试"), "error");
            }
        } finally {
            if (myMutation === mutationSeq && mutating) {
                mutating = false;
                if (!pickerScope.disposed) syncBusyState();
            }
        }
    };

    const restoreTriggerFocus = () => {
        if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };

    return new Promise((resolvePromise, rejectPromise) => {
        let settled = false;
        /** @param {FolderPickerResult | null} value */
        const settle = (value) => {
            if (settled) return;
            settled = true;
            resolvePromise(value);
        };

        /** @param {FolderPickerResult | null} result */
        const closePicker = (result) => {
            if (closing) return;
            closing = true;
            releaseParentCleanup?.();
            releaseParentCleanup = null;
            if (dialogId !== undefined) {
                const id = dialogId;
                dialogId = undefined;
                ui?.releaseEscClose?.(id);
                try {
                    dialog.close(id);
                } catch {
                    /* Layer might already be removed during parent teardown. */
                }
            }
            pickerScope.dispose();
            settle(result);
            restoreTriggerFocus();
        };

        const requestCancelClose = () => {
            if (pickerScope.disposed) return false;
            if (creatingFolder || renamingFolderId) {
                closeInlineForms(true);
                return false;
            }
            closePicker(null);
            return false;
        };

        pickerScope.listen(searchInput, "input", () => {
            searchKeyword = searchInput.value;
            renderList();
        });
        pickerScope.listen(loadMoreBtn, "click", () => { void loadMore(); });
        if (pinToggleBtn) pickerScope.listen(pinToggleBtn, "click", () => { void handleTogglePin(); });
        pickerScope.listen(newFolderBtn, "click", () => {
            if (mutating) return;
            renamingFolderId = "";
            creatingFolder = true;
            createInput.value = "";
            setStatus("");
            renderList();
            syncCreateForm();
            queueMicrotask(() => {
                if (createInput.isConnected) createInput.focus({ preventScroll: true });
            });
        });
        pickerScope.listen(createCancelBtn, "click", () => {
            if (!mutating) closeInlineForms(true);
        });
        pickerScope.listen(createForm, "submit", (event) => {
            event.preventDefault();
            void submitCreate(createInput.value);
        });
        pickerScope.listen(cancelBtn, "click", () => { closePicker(null); });
        pickerScope.listen(confirmBtn, "click", () => {
            if (getDisabledReason() || mutating) return;
            const trailSnapshot = currentTrail.map((item) => ({ cid: item.cid, name: item.name }));
            closePicker({
                folderId: currentCid,
                name: getCurrentName(),
                path: buildPathFromTrail(trailSnapshot),
                trail: trailSnapshot,
            });
        });
        pickerScope.listen(shell, "keydown", (rawEvent) => {
            const event = /** @type {KeyboardEvent} */ (rawEvent);
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.preventDefault();
            event.stopPropagation();
            requestCancelClose();
        });

        if (parentScope && !parentScope.disposed) {
            releaseParentCleanup = parentScope.addCleanup(() => { closePicker(null); });
        }

        document.body.append(shell);
        try {
            dialogId = openOwnedDialog(dialog, pickerScope, {
                root: shell,
                type: 1,
                title,
                content: jquery ? jquery(shell) : shell,
                scrollbar: false,
                area: ui?.getDialogArea?.("md"),
                ui: { size: "md", body: "scroll" },
                cancel: requestCancelClose,
                success: (/** @type {any} */ element, /** @type {number} */ layerId) => {
                    dialogId = layerId;
                    shell.hidden = false;
                    const layerEl = element?.nodeType === 1 ? element : element?.[0] ?? null;
                    layerEl?.classList?.add("jhs-115-folder-picker-dialog");
                    ui?.setupEscClose?.(layerId, { requestClose: requestCancelClose });
                },
                end: () => {
                    const id = dialogId;
                    dialogId = undefined;
                    if (id !== undefined) ui?.releaseEscClose?.(id);
                    releaseParentCleanup?.();
                    releaseParentCleanup = null;
                    if (!closing) {
                        closing = true;
                        settle(null);
                        queueMicrotask(restoreTriggerFocus);
                    }
                },
            });
            void loadPins();
            void loadDirectory(currentCid, currentTrail);
        } catch (error) {
            releaseParentCleanup?.();
            releaseParentCleanup = null;
            pickerScope.dispose();
            restoreTriggerFocus();
            rejectPromise(error);
        }
    });
}
