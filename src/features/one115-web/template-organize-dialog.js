// @ts-check

import { openOwnedDialog } from "../../core/dialog-shell.js";
import { isAbortError } from "../../core/jhs-error.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { ACTOR_STRONG_MATCH_SCORE } from "../../core/one-one-five-actor-match.js";
import { redactSensitiveXmlTags } from "../../core/one-one-five-diagnostic-redact.js";
import {
    normalizeCodeValue,
    templateUses115Variable,
} from "../../core/one-one-five-file-identity.js";
import {
    ONE115_ORGANIZE_MAX_DEPTH,
    ONE115_ORGANIZE_MAX_FOLDERS,
    ONE115_VIDEO_EXTENSIONS,
    build115TemplateFields,
    extractLocal115Code,
    plan115OrganizeTree,
    render115DirPath,
    sanitize115Segment,
} from "../../core/one-one-five-organize-rules.js";
import { open115FolderPicker } from "../../ui/detail/one115-folder-picker.js";
import { validateMoveTarget } from "./move-workflow.js";

export const ONE115_ORG_MODES = Object.freeze(/** @type {const} */ ([
    "original",
    "code",
    "strip",
    "actor",
    "custom",
]));

/** @type {Readonly<Record<string, string>>} */
export const ONE115_ORG_MODE_LABELS = Object.freeze({
    original: "原位置",
    code: "按番号建夹",
    strip: "去外壳删空夹",
    actor: "按演员归类",
    custom: "自定义目录",
});

export const ONE115_WEB_TEMPLATE_ORG_STYLE_ID = "jhs-115-web-template-org-style";
export const DEFAULT_VERIFY_DELAYS_MS = Object.freeze([0, 800, 1600, 3200]);

const DEFAULT_RENAME_TEMPLATE = "${code}${suffix}";
const ORGANIZE_METADATA_TEMPLATE_VARS = Object.freeze([
    "title", "titlezh", "actor", "actors", "maker", "series", "date", "year",
]);
const STRIP_TREE_MAX_DEPTH = ONE115_ORGANIZE_MAX_DEPTH;
const STRIP_TREE_MAX_FOLDERS = ONE115_ORGANIZE_MAX_FOLDERS;
const STRIP_TREE_MAX_PAGES_PER_DIR = 5;
const STRIP_TREE_PAGE_LIMIT = 100;
const STRIP_TREE_MAX_TOTAL_ENTRIES = 1500;
const STRIP_TREE_LOAD_CONCURRENCY = 2;
const MAX_VERIFY_SCAN_PAGES = 10;
const MAX_CODE_LOOKUP_PAGES = 2;
const CODE_LOOKUP_PAGE_LIMIT = 100;
const CODE_FOLDER_TRUNCATED_CONFLICT_MSG = "目录项数较多，无法确认是否已有同名目录，请前往目标目录核对";
const CODE_FOLDER_AMBIGUOUS_CONFLICT_MSG = "目标目录存在多个同名目录，无法确认复用目标，请前往目标目录核对";
const CUSTOM_DIR_MISSING_HINT = "已启用「自定义目录」，请先点击选择目标目录，否则将自动回退";
const RETRY_GUIDANCE_SUFFIX = "请点击「重试失败项」或重新选择目标目录";
const TRANSIENT_MOVE_ERROR_CODES = new Set(["RATE_LIMITED", "TIMEOUT", "NETWORK_ERROR"]);
const ACCOUNT_CHANGE_ERROR_CODES = new Set([
    "SUBMISSION_ACCOUNT_CHANGED",
    "PAN115_ACCOUNT_MISMATCH",
    "ACCOUNT_MISMATCH",
]);

export const ONE115_WEB_TEMPLATE_ORG_STYLES = `
.jhs-115-torg {
    display: flex;
    flex-direction: column;
    gap: var(--jhs-space-3);
    height: 100%;
    min-height: 0;
    overflow: hidden;
    padding: var(--jhs-space-3) var(--jhs-space-4);
    background: var(--jhs-surface);
    color: var(--jhs-text);
    font-family: var(--jhs-font);
    font-size: var(--jhs-font-size-sm);
    line-height: var(--jhs-line-height-ui);
    box-sizing: border-box;
    min-width: 0;
}
.jhs-115-torg__header {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: space-between;
    gap: var(--jhs-space-2);
}
.jhs-115-torg__body {
    display: flex;
    flex-direction: column;
    gap: var(--jhs-space-3);
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
}
.jhs-115-torg__title {
    margin: 0;
    font-size: var(--jhs-font-size-md);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
}
.jhs-115-torg__section {
    display: grid;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface-2);
}
.jhs-115-torg__order-details {
    display: block;
}
.jhs-115-torg__order-details > .jhs-115-torg__section-title {
    cursor: pointer;
}
.jhs-115-torg__order-details[open] > .jhs-115-torg__order-list {
    margin-top: var(--jhs-space-2);
}
.jhs-115-torg__section-title {
    margin: 0;
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
    color: var(--jhs-text);
}
.jhs-115-torg__order-list {
    display: grid;
    gap: var(--jhs-space-1);
    margin: 0;
    padding: 0;
    list-style: none;
}
.jhs-115-torg__order-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--jhs-space-2);
    min-height: var(--jhs-control-height-sm);
    padding: 0 var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
}
.jhs-115-torg__order-actions {
    display: inline-flex;
    align-items: center;
    gap: var(--jhs-space-1);
}
.jhs-115-torg__controls {
    display: grid;
    gap: var(--jhs-space-2);
}
.jhs-115-torg__dir-row {
    display: flex;
    align-items: center;
    gap: var(--jhs-space-2);
    flex-wrap: wrap;
}
.jhs-115-torg__dir-value {
    flex: 1 1 180px;
    min-width: 0;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.jhs-115-torg__hint {
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-torg__hint--error {
    flex: 1 0 100%;
    color: var(--jhs-danger-text);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-torg__fallback-hint {
    margin-top: 2px;
    color: var(--jhs-warning-text);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-torg__switches {
    display: flex;
    flex-wrap: wrap;
    gap: var(--jhs-space-3);
}
.jhs-115-torg__switch {
    display: inline-flex;
    align-items: center;
    gap: var(--jhs-space-1);
    min-height: var(--jhs-control-height-sm);
    cursor: pointer;
}
.jhs-115-torg__table-wrap {
    flex: 1 1 auto;
    min-height: 140px;
    overflow: auto;
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
}
.jhs-115-torg__table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-torg__table th,
.jhs-115-torg__table td {
    padding: var(--jhs-space-2);
    border-bottom: 1px solid var(--jhs-border);
    text-align: left;
    vertical-align: top;
}
.jhs-115-torg__table th {
    background: var(--jhs-surface-2);
    font-weight: var(--jhs-font-weight-semibold);
    color: var(--jhs-text-muted);
    white-space: nowrap;
}
.jhs-115-torg__badge {
    display: inline-flex;
    align-items: center;
    padding: var(--jhs-space-half) var(--jhs-space-2);
    border-radius: var(--jhs-radius-pill);
    font-size: var(--jhs-font-size-xs);
    background: var(--jhs-accent-tint);
    color: var(--jhs-accent);
    white-space: nowrap;
}
.jhs-115-torg__badge--fallback {
    background: var(--jhs-warning-tint);
    color: var(--jhs-warning-text);
}
.jhs-115-torg__status {
    flex: 0 0 auto;
    min-height: 1.4em;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    overflow-wrap: anywhere;
}
.jhs-115-torg__status--error {
    color: var(--jhs-danger-text);
}
.jhs-115-torg__footer {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: var(--jhs-space-2);
}
@media (max-width: 767px) {
    .jhs-115-torg__order-item,
    .jhs-115-torg__switch {
        min-height: var(--jhs-touch-target);
    }
}
`;

/** @typedef {"original" | "code" | "strip" | "actor" | "custom"} OrgMode */
/** @typedef {{ itemId: string, name?: string, isFolder: boolean, sourceFolderId: string, targetFolderId: string, targetAncestorIds?: readonly string[], requireTargetAncestors?: boolean, conflictPolicy?: string | Record<string, string> }} MoveTask */
/** @typedef {{ succeeded: Array<MoveTask & { verifiedLanded?: boolean, retried?: boolean }>, failed: Array<MoveTask & { error: string, code: string }>, stoppedReason: "" | "aborted" | "account-changed" | "auth-required", stopMessage: string }} MoveExecutionResult */

/** @param {number} ms @param {AbortSignal | null | undefined} [signal] @returns {Promise<void>} */
function defaultSleep(ms, signal) {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
        const timer = setTimeout(() => {
            signal?.removeEventListener?.("abort", onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            resolve();
        };
        if (signal) {
            if (signal.aborted) {
                clearTimeout(timer);
                resolve();
            } else {
                signal.addEventListener("abort", onAbort, { once: true });
            }
        }
    });
}

/** @param {unknown} raw @returns {string} */
function canonicalizeNumericId(raw) {
    const text = String(raw ?? "").trim();
    return /^\d+$/.test(text) ? (text.replace(/^0+/, "") || "0") : text;
}

/** @param {unknown} error @returns {string} */
function readErrorCode(error) {
    if (!error || typeof error !== "object") return "";
    return String(/** @type {any} */ (error).code ?? "").trim().toUpperCase();
}

const VIDEO_EXT_SET = new Set(ONE115_VIDEO_EXTENSIONS.map((ext) => String(ext).toLowerCase()));
/** @type {WeakMap<Document, Map<string, number>>} */
const fallbackStyleRefCounts = new WeakMap();

/**
 * Inject a style tag with `styles.register` when available, otherwise ref-count fallback per document.
 * @param {Document | null | undefined} doc
 * @param {string} styleId
 * @param {string} cssText
 * @param {any} [stylesOrScope]
 * @param {LifecycleScope | null} [maybeScope]
 * @returns {() => void}
 */
export function ensureScopedStyle(doc, styleId, cssText, stylesOrScope = null, maybeScope = null) {
    const hasRegistrar = Boolean(stylesOrScope && typeof stylesOrScope.register === "function");
    const isScopeArg = Boolean(stylesOrScope && typeof stylesOrScope.addCleanup === "function");
    const styles = hasRegistrar ? stylesOrScope : null;
    const scope = hasRegistrar ? maybeScope : (maybeScope || (isScopeArg ? stylesOrScope : null));
    if (!doc) return () => {};
    if (styles) {
        const unregister = styles.register(styleId, cssText);
        const cleanup = typeof unregister === "function" ? unregister : () => {};
        scope?.addCleanup?.(cleanup);
        return cleanup;
    }
    const target = doc.head ?? doc.documentElement;
    if (!target) return () => {};
    let counts = fallbackStyleRefCounts.get(doc);
    if (!counts) {
        counts = new Map();
        fallbackStyleRefCounts.set(doc, counts);
    }
    const existing = doc.getElementById(styleId);
    if (!existing) {
        const style = doc.createElement("style");
        style.id = styleId;
        style.textContent = cssText;
        target.append(style);
        counts.set(styleId, 1);
    } else {
        counts.set(styleId, (counts.get(styleId) || 0) + 1);
    }
    let released = false;
    const cleanup = () => {
        if (released) return;
        released = true;
        const map = fallbackStyleRefCounts.get(doc);
        const next = Math.max(0, (map?.get(styleId) || 0) - 1);
        if (next === 0) {
            map?.delete(styleId);
            doc.getElementById(styleId)?.remove();
        } else {
            map?.set(styleId, next);
        }
    };
    scope?.addCleanup?.(cleanup);
    return cleanup;
}

/**
 * Resolve item parent folder ID safely (never confuse a folder's own `folderId` with its parent).
 * @param {any} item
 * @param {string} [currentFolderId]
 * @returns {string}
 */
export function resolveSourceFolderId(item, currentFolderId = "0") {
    const explicitParent = String(item?.parentFolderId ?? "").trim();
    if (explicitParent) return explicitParent;
    const fallbackCurrent = String(currentFolderId ?? "").trim();
    if (item?.isFolder) return fallbackCurrent || "0";
    return String(item?.folderId ?? "").trim() || fallbackCurrent || "0";
}

/** @param {unknown} error @returns {"" | "account-changed" | "auth-required"} */
export function isAccountOrAuthError(error) {
    const code = readErrorCode(error);
    if (ACCOUNT_CHANGE_ERROR_CODES.has(code)) return "account-changed";
    if (code === "AUTH_REQUIRED" || code === "LOGIN_REQUIRED") return "auth-required";
    return "";
}

/** @param {unknown} error @returns {boolean} */
export function isTransientMoveError(error) {
    return TRANSIENT_MOVE_ERROR_CODES.has(readErrorCode(error));
}

/** @param {unknown} error @param {string} [fallback] @returns {string} */
export function formatSafeError(error, fallback = "操作失败") {
    const raw = error instanceof Error
        ? error.message
        : (typeof error === "string" ? error : fallback);
    const cleaned = redactSensitiveXmlTags(String(raw || fallback)).trim();
    return cleaned || fallback;
}

/** @param {unknown} error @returns {boolean} */
function isFolderExistsConflictError(error) {
    if (readErrorCode(error) === "TASK_EXISTS") return true;
    const text = formatSafeError(error, "");
    return /该目录名称已存在|目录已存在|名称已存在|文件夹已存在/.test(text);
}

/** @param {any} rawRenames @returns {any[]} */
function filterPendingRenameTargets(rawRenames) {
    if (!Array.isArray(rawRenames)) return [];
    return rawRenames.filter((/** @type {any} */ r) => {
        if (!r || r.isFolder || r.rename !== true || r.skipped) return false;
        const next = String(r.targetName ?? "").trim();
        const prev = String(r.originalName ?? "").trim();
        return Boolean(next && next !== prev);
    });
}

/** @param {any} rawRenames @returns {number} */
function countEmptyTargetRenames(rawRenames) {
    if (!Array.isArray(rawRenames)) return 0;
    return rawRenames.filter((/** @type {any} */ r) => (
        Boolean(r && !r.isFolder && r.skipped && r.reason === "empty-target")
    )).length;
}

/**
 * Normalize empty `titleZh` to lowercase `titlezh` so rename rendering and missing-field detection
 * share the exact same metadata shape as `rename-compare-dialog.js`.
 * @param {any} rawMeta
 * @returns {Record<string, any>}
 */
function normalizeStripItemMeta(rawMeta) {
    if (!rawMeta || typeof rawMeta !== "object") return {};
    if (String(rawMeta.titleZh ?? "").trim()) return rawMeta;
    const lowerZh = String(rawMeta.titlezh ?? "").trim();
    return lowerZh ? { ...rawMeta, titleZh: lowerZh } : rawMeta;
}

/**
 * Detect template metadata variables that resolve to empty strings using the same
 * `normalizeStripItemMeta` + `normalizeCodeValue` + `build115TemplateFields` + `sanitize115Segment`
 * pipeline as `plan115OrganizeTree` / `buildOrganizeRenamePreviews`.
 * @param {any} entry
 * @param {readonly string[]} usedMetaVars
 * @returns {string[]}
 */
function collectStripMissingMetaVars(entry, usedMetaVars) {
    if (!usedMetaVars.length) return [];
    const item = entry?.item;
    const baseMeta = normalizeStripItemMeta(item?.meta);
    const normalizedMetaCode = normalizeCodeValue(String(baseMeta.code ?? baseMeta.carNum ?? ""));
    /** @type {Set<string>} */
    const missing = new Set();

    const inspectTarget = (/** @type {string} */ fileName, /** @type {string} */ rawCode, /** @type {boolean} */ allowCrossCodeDrop) => {
        const normalizedItemCode = normalizeCodeValue(rawCode || extractLocal115Code(fileName) || "");
        if (!normalizedItemCode) {
            for (const v of usedMetaVars) missing.add(v);
            return;
        }
        const effectiveMeta = allowCrossCodeDrop && normalizedMetaCode && normalizedItemCode !== normalizedMetaCode
            ? { code: normalizedItemCode }
            : { ...baseMeta, code: normalizedItemCode };
        const fields = /** @type {Record<string, any>} */ (build115TemplateFields(fileName, effectiveMeta));
        for (const varName of usedMetaVars) {
            if (!sanitize115Segment(fields[varName] ?? "")) missing.add(varName);
        }
    };

    if (entry?.planTree) {
        const fileRenames = Array.isArray(entry.planTree.renames)
            ? entry.planTree.renames.filter((/** @type {any} */ r) => (
                Boolean(r && !r.isFolder && r.reason !== "unknown" && r.reason !== "unverified")
            ))
            : [];
        if (fileRenames.length === 0) return [];
        for (const r of fileRenames) {
            inspectTarget(String(r.originalName ?? r.name ?? ""), String(r.code || entry?.code || ""), true);
        }
        return [...missing];
    }

    inspectTarget(String(item?.name ?? ""), String(entry?.code ?? ""), false);
    return [...missing];
}

/**
 * @typedef {(
 *   | { status: "loading" }
 *   | { status: "ok", tree: Record<string, any> }
 *   | { status: "truncated", reason: string }
 *   | { status: "unavailable", reason: string }
 *   | { status: "rate-limited", error: string }
 *   | { status: "stopped", stopKind: "account-changed" | "auth-required", error: string }
 *   | { status: "failed", error: string }
 *   | { status: "aborted" }
 * )} FolderTreeLoadState
 */

/** @param {string} reason @returns {string} */
function formatTreeTruncatedReason(reason) {
    if (reason === "max-depth") return `超过最大递归深度 ${STRIP_TREE_MAX_DEPTH} 层`;
    if (reason === "max-folders") return `超过最大子目录扫描数 ${STRIP_TREE_MAX_FOLDERS} 个`;
    if (reason === "max-pages") return `单目录超过 ${STRIP_TREE_MAX_PAGES_PER_DIR * STRIP_TREE_PAGE_LIMIT} 项或分页异常`;
    if (reason === "max-entries") return `单文件夹累计超过 ${STRIP_TREE_MAX_TOTAL_ENTRIES} 项`;
    if (reason === "cycle-detected") return "检测到重复子目录引用";
    return "超出安全扫描限制";
}

/**
 * Read one folder recursively using `offline.listDirectory` with strict bounds and fail-closed truncation.
 * Never returns a partial tree when any cap, cycle, or paging anomaly is hit.
 * @param {any} offline
 * @param {any} rootItem
 * @param {{ scope?: any, signal?: AbortSignal }} options
 * @returns {Promise<FolderTreeLoadState>}
 */
async function loadBoundedFolderTree(offline, rootItem, options = {}) {
    if (typeof offline?.listDirectory !== "function") {
        return { status: "unavailable", reason: "当前环境缺少目录读取接口" };
    }
    const rootId = String(rootItem?.folderId || rootItem?.id || "").trim();
    if (!rootId) return { status: "failed", error: "缺少文件夹 ID" };

    const visitedFolderIds = new Set([rootId]);
    let scannedFolders = 0;
    let totalEntries = 0;

    /** @param {string} dirId @param {number} depth @returns {Promise<{ ok: true, entries: Record<string, any>[] } | FolderTreeLoadState>} */
    const readDirRecursive = async (dirId, depth) => {
        /** @type {any[]} */
        const rawItems = [];
        /** @type {Set<string>} */
        const seenFingerprints = new Set();
        let offset = 0;
        let completed = false;

        for (let page = 0; page < STRIP_TREE_MAX_PAGES_PER_DIR; page += 1) {
            if (options.signal?.aborted) return { status: "aborted" };
            let res;
            try {
                res = await offline.listDirectory("one115", dirId, {
                    offset,
                    limit: STRIP_TREE_PAGE_LIMIT,
                    scope: options.scope,
                });
            } catch (error) {
                if (isAbortError(error) || options.signal?.aborted) return { status: "aborted" };
                const stopKind = isAccountOrAuthError(error);
                if (stopKind) {
                    return {
                        status: "stopped",
                        stopKind,
                        error: stopKind === "account-changed"
                            ? "115 账号已切换，已立即停止读取目录"
                            : "115 登录态已失效，已立即停止读取目录",
                    };
                }
                const errCode = readErrorCode(error);
                if (errCode === "RATE_LIMITED" || errCode === "CIRCUIT_OPEN") {
                    return { status: "rate-limited", error: formatSafeError(error, "读取目录触发限流") };
                }
                return { status: "failed", error: formatSafeError(error, "读取目录内容失败") };
            }
            if (options.signal?.aborted) return { status: "aborted" };

            const pageItems = Array.isArray(res?.items) ? res.items : [];
            let newCount = 0;
            for (const entry of pageItems) {
                if (!entry || typeof entry !== "object") continue;
                const entryFileId = String((entry.isFolder ? "" : (entry.fileId || entry.fid || entry.id)) || "").trim();
                const entryFolderId = String((entry.isFolder ? (entry.folderId || entry.cid || entry.id) : (entry.folderId || entry.cid)) || dirId).trim();
                const fp = JSON.stringify([entryFileId, entryFolderId, String(entry.name ?? "")]);
                if (seenFingerprints.has(fp)) continue;
                seenFingerprints.add(fp);
                rawItems.push(entry);
                newCount += 1;
            }
            totalEntries += newCount;
            if (totalEntries > STRIP_TREE_MAX_TOTAL_ENTRIES) {
                return { status: "truncated", reason: "max-entries" };
            }
            if (!res?.hasMore) {
                completed = true;
                break;
            }
            if (!pageItems.length || newCount === 0) {
                return { status: "truncated", reason: "max-pages" };
            }
            const nextOffset = Number(res.nextOffset);
            offset = Number.isFinite(nextOffset) && nextOffset > offset ? nextOffset : offset + pageItems.length;
        }
        if (!completed) return { status: "truncated", reason: "max-pages" };

        /** @type {Record<string, any>[]} */
        const normalizedEntries = [];
        for (const entry of rawItems) {
            if (options.signal?.aborted) return { status: "aborted" };
            const isFolder = Boolean(entry.isFolder);
            const name = String(entry.name ?? "");
            if (isFolder) {
                const subFolderId = String(entry.folderId || entry.cid || entry.id || "").trim();
                if (!subFolderId) return { status: "failed", error: "子目录缺少文件夹 ID" };
                if (depth >= STRIP_TREE_MAX_DEPTH) return { status: "truncated", reason: "max-depth" };
                if (scannedFolders >= STRIP_TREE_MAX_FOLDERS) return { status: "truncated", reason: "max-folders" };
                if (visitedFolderIds.has(subFolderId)) return { status: "truncated", reason: "cycle-detected" };
                visitedFolderIds.add(subFolderId);
                scannedFolders += 1;
                const subRes = await readDirRecursive(subFolderId, depth + 1);
                if (!("ok" in subRes)) return subRes;
                normalizedEntries.push({
                    id: subFolderId,
                    fileId: "",
                    folderId: subFolderId,
                    name,
                    isFolder: true,
                    entries: subRes.entries,
                });
            } else {
                const fileId = String(entry.fileId || entry.fid || entry.id || "").trim();
                normalizedEntries.push({
                    id: fileId,
                    fileId,
                    folderId: dirId,
                    name,
                    size: Number(entry.size ?? 0),
                    isFolder: false,
                });
            }
        }
        return { ok: true, entries: normalizedEntries };
    };

    const rootRes = await readDirRecursive(rootId, 0);
    if (!("ok" in rootRes)) return rootRes;
    return {
        status: "ok",
        tree: {
            id: rootId,
            fileId: "",
            folderId: rootId,
            name: String(rootItem?.name ?? ""),
            isFolder: true,
            entries: rootRes.entries,
        },
    };
}

/** @param {any} entry @returns {string} */
function formatFallbackHint(entry) {
    if (!entry?.fallbackFrom) return "";
    if (entry.fallbackFrom === "strip") {
        if (entry.fallbackReason === "single-file") return "仅文件夹支持去外壳删空夹，已回退";
        if (entry.fallbackReason === "loading-folder-tree") return "正在读取目录内容，稍后自动刷新";
        if (entry.fallbackReason === "missing-folder-tree") return "未加载目录内容，已回退";
        if (entry.fallbackReason === "folder-tree-aborted") return "已中止读取目录，已回退；可点击「重试加载目录」";
        if (entry.fallbackReason === "folder-tree-truncated") {
            return `目录超过安全扫描上限（${entry.fallbackDetail}），无法安全去外壳，已回退`;
        }
        if (entry.fallbackReason === "folder-tree-failed") {
            return `读取目录内容失败（${entry.fallbackDetail}），已回退；可点击「重试加载目录」`;
        }
        if (entry.fallbackReason === "folder-tree-rate-limited") {
            return "读取目录触发限流，已回退；请稍后点击「重试加载目录」";
        }
        if (entry.fallbackReason === "folder-tree-unavailable") {
            return "当前环境缺少目录读取接口，无法去外壳，已回退";
        }
        if (entry.fallbackReason === "folder-tree-stopped") {
            return `已停止读取目录（${entry.fallbackDetail}），已回退`;
        }
        if (entry.fallbackReason === "truncated-tree") return "目录层级或数量超限，无法安全去外壳，已回退";
        if (entry.fallbackReason === "cleanup-blocked") return "目录内均为待清理文件，已安全拦截去外壳，已回退";
        if (entry.fallbackReason === "fc2-cd-folder") return "FC2 多碟目录受保护，已跳过外壳拆除，已回退";
        return "当前目录不满足去外壳条件，已回退";
    }
    if (entry.fallbackFrom === "code" && entry.fallbackReason === "missing-code") {
        return entry.mode === "original"
            ? "未识别到番号，已回退原位置"
            : "未识别到番号，已回退";
    }
    if (entry.fallbackFrom === "actor" && entry.fallbackReason === "actor-detect-disabled") {
        return "未开启「启用演员文件夹识别」，已回退";
    }
    if (entry.fallbackFrom === "actor" && entry.fallbackReason === "no-strong-actor-match") {
        return "未匹配演员目录，已回退";
    }
    if (entry.fallbackFrom === "custom" && entry.fallbackReason === "missing-custom-dir") {
        return "未选择自定义目录，已回退";
    }
    return "";
}

/**
 * Read-only lookup for an existing folder with matching name under `sourceFolderId`.
 * Prefers `offline.searchFolders` (verifies `parentFolderId`); falls back to
 * `offline.listDirectory` (verifies `isFolder === true`, since listDirectory omits `parentFolderId`).
 * @param {any} offline
 * @param {string} sourceFolderId
 * @param {string} folderName
 * @param {{ scope?: any, maxPages?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<{ folderId: string, truncated: boolean, ambiguous?: boolean, unavailable?: boolean, aborted?: boolean }>}
 */
async function lookupExistingCodeFolder(offline, sourceFolderId, folderName, options = {}) {
    const normalizedSourceId = String(sourceFolderId ?? "0").trim() || "0";
    const targetName = String(folderName ?? "").trim();
    const targetLower = targetName.toLowerCase();
    const maxPages = Math.max(1, Math.trunc(Number(options.maxPages) || MAX_CODE_LOOKUP_PAGES));
    if (!targetLower) return { folderId: "", truncated: false };
    if (options.signal?.aborted) return { folderId: "", truncated: false, aborted: true };

    const useSearch = typeof offline?.searchFolders === "function";
    const useList = !useSearch && typeof offline?.listDirectory === "function";
    if (!useSearch && !useList) return { folderId: "", truncated: false, unavailable: true };

    /** @type {Set<string>} */
    const matchedIds = new Set();
    let offset = 0;

    for (let page = 0; page < maxPages; page += 1) {
        if (options.signal?.aborted) return { folderId: "", truncated: false, aborted: true };
        const res = useSearch
            ? await offline.searchFolders("one115", targetName, {
                cid: normalizedSourceId,
                offset,
                limit: CODE_LOOKUP_PAGE_LIMIT,
                scope: options.scope,
                ...(options.signal ? { signal: options.signal } : {}),
            })
            : await offline.listDirectory("one115", normalizedSourceId, {
                offset,
                limit: CODE_LOOKUP_PAGE_LIMIT,
                scope: options.scope,
                ...(options.signal ? { signal: options.signal } : {}),
            });
        if (options.signal?.aborted) return { folderId: "", truncated: false, aborted: true };
        const items = Array.isArray(res?.items) ? res.items : [];
        for (const item of items) {
            if (!item || typeof item !== "object") continue;
            const nameLower = String(item.name ?? "").trim().toLowerCase();
            if (nameLower !== targetLower) continue;
            if (useSearch) {
                if (String(item.parentFolderId ?? "").trim() !== normalizedSourceId) continue;
            } else if (item.isFolder !== true) {
                continue;
            }
            const candidateId = String(item.folderId ?? item.cid ?? "").trim();
            if (candidateId) matchedIds.add(candidateId);
        }
        if (matchedIds.size > 1) {
            return { folderId: "", truncated: false, ambiguous: true };
        }
        if (!res?.hasMore) {
            return { folderId: matchedIds.size === 1 ? [...matchedIds][0] : "", truncated: false };
        }
        if (!items.length) {
            return { folderId: matchedIds.size === 1 ? [...matchedIds][0] : "", truncated: true };
        }
        const nextOffset = Number(res.nextOffset);
        offset = Number.isFinite(nextOffset) && nextOffset > offset ? nextOffset : offset + items.length;
    }

    return { folderId: matchedIds.size === 1 ? [...matchedIds][0] : "", truncated: true };
}

/**
 * Reuse an existing code folder (batch cache first, then bounded read-only lookup) or create it once.
 * Never passes `retryCount` to `createFolder` (remains locked to 0 in adapter).
 * @param {any} offline
 * @param {string} sourceFolderId
 * @param {string} folderName
 * @param {{ cache: Map<string, string>, expectedAccountId?: string, scope?: any, signal?: AbortSignal }} options
 * @returns {Promise<{ folderId: string, error?: string, truncatedConflict?: boolean, ambiguousConflict?: boolean, aborted?: boolean }>}
 */
async function resolveOrCreateCodeFolder(offline, sourceFolderId, folderName, options) {
    const normalizedSourceId = String(sourceFolderId ?? "0").trim() || "0";
    const normalizedName = String(folderName ?? "").trim();
    const cacheKey = `${normalizedSourceId}\0${normalizedName.toLowerCase()}`;
    const cachedId = options.cache.get(cacheKey);
    if (cachedId) return { folderId: cachedId };
    if (options.signal?.aborted) return { folderId: "", aborted: true };

    /** @type {{ folderId: string, truncated: boolean, ambiguous?: boolean, unavailable?: boolean, aborted?: boolean }} */
    let lookup;
    try {
        lookup = await lookupExistingCodeFolder(offline, normalizedSourceId, normalizedName, {
            scope: options.scope,
            maxPages: MAX_CODE_LOOKUP_PAGES,
            signal: options.signal,
        });
    } catch (lookupError) {
        if (isAccountOrAuthError(lookupError)) throw lookupError;
        if (options.signal?.aborted) return { folderId: "", aborted: true };
        throw lookupError;
    }
    if (lookup.aborted || options.signal?.aborted) {
        return { folderId: "", aborted: true };
    }
    if (lookup.ambiguous) {
        return {
            folderId: "",
            error: CODE_FOLDER_AMBIGUOUS_CONFLICT_MSG,
            ambiguousConflict: true,
        };
    }
    if (lookup.folderId) {
        options.cache.set(cacheKey, lookup.folderId);
        return { folderId: lookup.folderId };
    }
    if (options.signal?.aborted) return { folderId: "", aborted: true };

    const createCtx = {
        ...(options.expectedAccountId ? { expectedAccountId: options.expectedAccountId } : {}),
        scope: options.scope,
    };
    try {
        const created = await offline.createFolder("one115", normalizedName, normalizedSourceId, createCtx);
        const createdId = String(created?.folderId ?? "").trim();
        if (createdId) {
            options.cache.set(cacheKey, createdId);
        }
        return { folderId: createdId };
    } catch (error) {
        if (isAccountOrAuthError(error)) throw error;
        if (options.signal?.aborted) return { folderId: "", aborted: true };
        if (!isFolderExistsConflictError(error)) {
            throw error;
        }
        const rawMsg = formatSafeError(error, "创建同名目录冲突");
        /** @type {{ folderId: string, truncated: boolean, ambiguous?: boolean, unavailable?: boolean, aborted?: boolean }} */
        let recheck;
        try {
            recheck = await lookupExistingCodeFolder(offline, normalizedSourceId, normalizedName, {
                scope: options.scope,
                maxPages: 1,
                signal: options.signal,
            });
        } catch (recheckError) {
            if (isAccountOrAuthError(recheckError)) throw recheckError;
            if (options.signal?.aborted) return { folderId: "", aborted: true };
            const recheckMsg = formatSafeError(recheckError, "回查同名目录失败");
            return {
                folderId: "",
                error: `${rawMsg}（回查失败：${recheckMsg}）`,
            };
        }
        if (recheck.aborted || options.signal?.aborted) {
            return { folderId: "", aborted: true };
        }
        if (recheck.folderId) {
            options.cache.set(cacheKey, recheck.folderId);
            return { folderId: recheck.folderId };
        }
        if (recheck.ambiguous) {
            return {
                folderId: "",
                error: `${rawMsg}；${CODE_FOLDER_AMBIGUOUS_CONFLICT_MSG}`,
                ambiguousConflict: true,
            };
        }
        if (lookup.truncated || recheck.truncated) {
            return {
                folderId: "",
                error: `${rawMsg}；${CODE_FOLDER_TRUNCATED_CONFLICT_MSG}`,
                truncatedConflict: true,
            };
        }
        return {
            folderId: "",
            error: `${rawMsg}（未查到唯一同名目录，请前往目标目录核对或重试）`,
        };
    }
}

/** @param {unknown} item @returns {string} */
function readEntryIdentity(item) {
    if (!item || typeof item !== "object") return "";
    const record = /** @type {any} */ (item);
    return record.isFolder
        ? String(record.folderId ?? record.cid ?? record.id ?? "").trim()
        : String(record.fileId ?? record.fid ?? record.id ?? "").trim();
}

/**
 * Read item IDs in a directory via `offline.listDirectory` with bounded pagination.
 * Fails closed (`ok: false, truncated: true`) when hitting page limit with `hasMore` still true.
 * @param {any} offline
 * @param {string} folderId
 * @param {{ scope?: any, signal?: AbortSignal }} options
 * @returns {Promise<{ ok: boolean, ids: Set<string>, truncated?: boolean, error?: unknown }>}
 */
async function readDirectoryIds(offline, folderId, options = {}) {
    /** @type {Set<string>} */
    const ids = new Set();
    let offset = 0;
    for (let page = 0; page < MAX_VERIFY_SCAN_PAGES; page += 1) {
        if (options.signal?.aborted) return { ok: false, ids, error: new Error("已中止") };
        try {
            const res = await offline.listDirectory("one115", String(folderId), {
                offset,
                limit: 100,
                scope: options.scope,
            });
            const items = Array.isArray(res?.items) ? res.items : [];
            for (const entry of items) {
                const entryId = readEntryIdentity(entry);
                if (entryId) ids.add(entryId);
            }
            if (!res?.hasMore) return { ok: true, ids };
            if (!items.length) return { ok: false, ids, truncated: true };
            const nextOffset = Number(res.nextOffset);
            offset = Number.isFinite(nextOffset) && nextOffset > offset ? nextOffset : offset + items.length;
        } catch (error) {
            return { ok: false, ids, error };
        }
    }
    return { ok: false, ids, truncated: true };
}

/**
 * Execute 115 moves strictly respecting owner decision #1:
 * - Underlying `moveItems` never receives `retryCount` (stays locked to `retryCount: 0` in adapter).
 * - On failure/timeout, read-only verify BOTH source and target directories across `[0, 800, 1600, 3200]ms`.
 * - If landed in target, mark succeeded without re-sending.
 * - Only when confirmed unlanded and error is transient (`RATE_LIMITED`/`TIMEOUT`/`NETWORK_ERROR`), auto-retry once.
 * @param {readonly MoveTask[]} tasks
 * @param {{
 *   offline: any,
 *   accountId?: string,
 *   scope?: any,
 *   signal?: AbortSignal,
 *   sleep?: (ms: number, signal?: AbortSignal | null) => Promise<void>,
 *   verifyDelaysMs?: readonly number[],
 *   onProgress?: (info: { index: number, total: number, task: MoveTask, status: string }) => void,
 * }} options
 * @returns {Promise<MoveExecutionResult>}
 */
export async function executeMoveWithVerify(tasks, options) {
    const {
        offline,
        accountId = "",
        scope,
        signal,
        sleep = defaultSleep,
        verifyDelaysMs = DEFAULT_VERIFY_DELAYS_MS,
        onProgress,
    } = options;
    /** @type {MoveExecutionResult["succeeded"]} */
    const succeeded = [];
    /** @type {MoveExecutionResult["failed"]} */
    const failed = [];
    /** @type {MoveExecutionResult["stoppedReason"]} */
    let stoppedReason = "";
    let stopMessage = "";

    const expectedAccountId = String(accountId || "").trim();
    if (!expectedAccountId) {
        const authMessage = "未能确认 115 账号，请登录或刷新后重试";
        return {
            succeeded: [],
            failed: tasks.map((task) => ({
                ...task,
                code: "AUTH_REQUIRED",
                error: authMessage,
            })),
            stoppedReason: "auth-required",
            stopMessage: authMessage,
        };
    }

    const total = tasks.length;
    for (let i = 0; i < total; i += 1) {
        const task = tasks[i];
        if (signal?.aborted) {
            stoppedReason = "aborted";
            stopMessage = "操作已中止";
            break;
        }

        if (task.isFolder && task.requireTargetAncestors === true && !Array.isArray(task.targetAncestorIds)) {
            failed.push({
                ...task,
                code: "ANCESTOR_UNVERIFIED",
                error: "目标目录祖先链未核验，已阻止移动文件夹",
            });
            onProgress?.({ index: i, total, task, status: "failed" });
            continue;
        }
        const canonicalItemId = canonicalizeNumericId(task.itemId);
        const canonicalSourceId = canonicalizeNumericId(task.sourceFolderId);
        const canonicalTargetId = canonicalizeNumericId(task.targetFolderId);
        const canonicalAncestorIds = Array.isArray(task.targetAncestorIds)
            ? task.targetAncestorIds.map((id) => canonicalizeNumericId(id))
            : [];
        const validation = validateMoveTarget({
            items: [{
                isFolder: Boolean(task.isFolder),
                fileId: canonicalItemId,
                folderId: canonicalItemId,
                parentFolderId: canonicalSourceId,
            }],
            targetFolderId: canonicalTargetId,
            sourceFolderId: canonicalSourceId,
            targetAncestorIds: canonicalAncestorIds,
        });
        if (!validation.ok) {
            failed.push({
                ...task,
                code: validation.reason,
                error: validation.message,
            });
            onProgress?.({ index: i, total, task, status: "failed" });
            continue;
        }

        const moveOptions = {
            expectedAccountId,
            ...(task.isFolder === true ? { folderIds: [task.itemId] } : {}),
            ...(scope ? { scope } : {}),
            ...(task.conflictPolicy ? { conflictPolicy: task.conflictPolicy } : {}),
        };

        let done = false;
        let autoRetried = false;
        /** @type {unknown} */
        let lastError = null;

        for (let attempt = 0; attempt < 2 && !done; attempt += 1) {
            if (signal?.aborted) {
                stoppedReason = "aborted";
                stopMessage = "操作已中止";
                break;
            }
            try {
                await offline.moveItems("one115", [task.itemId], task.targetFolderId, moveOptions);
                succeeded.push({ ...task, retried: attempt > 0 });
                onProgress?.({ index: i, total, task, status: "succeeded" });
                done = true;
                break;
            } catch (error) {
                lastError = error;
                const stopKind = isAccountOrAuthError(error);
                if (stopKind) {
                    stoppedReason = stopKind;
                    stopMessage = stopKind === "account-changed"
                        ? "115 账号已切换，已立即停止后续移动"
                        : "115 登录态已失效，已立即停止后续移动";
                    break;
                }

                // Dual-directory read-only verification (source + target); only the final complete round decides retry.
                let landedInTarget = false;
                let lastRoundConfirmedUnlanded = false;
                for (let d = 0; d < verifyDelaysMs.length; d += 1) {
                    if (signal?.aborted) break;
                    const delay = verifyDelaysMs[d];
                    if (delay > 0) await sleep(delay, signal);
                    if (signal?.aborted) break;
                    const [srcRes, dstRes] = await Promise.all([
                        readDirectoryIds(offline, task.sourceFolderId, { scope, signal }),
                        readDirectoryIds(offline, task.targetFolderId, { scope, signal }),
                    ]);
                    const srcStop = srcRes.error ? isAccountOrAuthError(srcRes.error) : "";
                    const dstStop = dstRes.error ? isAccountOrAuthError(dstRes.error) : "";
                    const verifyStop = srcStop || dstStop;
                    if (verifyStop) {
                        stoppedReason = /** @type {any} */ (verifyStop);
                        stopMessage = verifyStop === "account-changed"
                            ? "115 账号已切换，已立即停止后续移动"
                            : "115 登录态已失效，已立即停止后续移动";
                        break;
                    }
                    if (dstRes.ids.has(task.itemId)) {
                        landedInTarget = true;
                        break;
                    }
                    lastRoundConfirmedUnlanded = Boolean(
                        srcRes.ok
                        && dstRes.ok
                        && !srcRes.truncated
                        && !dstRes.truncated
                        && srcRes.ids.has(task.itemId)
                        && !dstRes.ids.has(task.itemId),
                    );
                }

                if (stoppedReason) break;
                if (landedInTarget) {
                    succeeded.push({ ...task, verifiedLanded: true, retried: attempt > 0 });
                    onProgress?.({ index: i, total, task, status: "succeeded" });
                    done = true;
                    break;
                }
                if (attempt === 0 && lastRoundConfirmedUnlanded && isTransientMoveError(error) && !signal?.aborted) {
                    autoRetried = true;
                    await sleep(verifyDelaysMs[1] ?? 800, signal);
                    continue;
                }
                break;
            }
        }

        if (stoppedReason) {
            if (!done && stoppedReason !== "aborted") {
                failed.push({
                    ...task,
                    code: readErrorCode(lastError) || stoppedReason.toUpperCase(),
                    error: formatSafeError(lastError, stopMessage),
                });
            }
            break;
        }
        if (!done) {
            failed.push({
                ...task,
                code: readErrorCode(lastError) || (autoRetried ? "RETRY_EXHAUSTED" : "MOVE_FAILED"),
                error: formatSafeError(lastError, "移动未完成，可手动重试"),
            });
            onProgress?.({ index: i, total, task, status: "failed" });
        }
    }

    return { succeeded, failed, stoppedReason, stopMessage };
}

/**
 * Normalize `oneOneFiveOrgOrder` into a complete unique 5-mode priority list.
 * Empty `[]`, missing modes, duplicates, and invalid entries are safely repaired.
 * @param {unknown} rawOrder
 * @returns {OrgMode[]}
 */
export function normalizeOrgOrder(rawOrder) {
    /** @type {OrgMode[]} */
    const result = [];
    const seen = new Set();
    if (Array.isArray(rawOrder)) {
        for (const item of rawOrder) {
            const mode = /** @type {OrgMode} */ (String(item ?? "").trim());
            if (ONE115_ORG_MODES.includes(mode) && !seen.has(mode)) {
                seen.add(mode);
                result.push(mode);
            }
        }
    }
    for (const mode of ONE115_ORG_MODES) {
        if (!seen.has(mode)) {
            seen.add(mode);
            result.push(mode);
        }
    }
    return result;
}

/**
 * Inject template organize dialog styles idempotently (supports `styles.register` or ref-counted fallback).
 * @param {Document | null | undefined} doc
 * @param {any} [stylesOrScope]
 * @param {LifecycleScope | null} [maybeScope]
 */
export function ensureOne115TemplateOrgStyles(doc, stylesOrScope = null, maybeScope = null) {
    return ensureScopedStyle(doc, ONE115_WEB_TEMPLATE_ORG_STYLE_ID, ONE115_WEB_TEMPLATE_ORG_STYLES, stylesOrScope, maybeScope);
}

/** @param {any} item @returns {string} */
function getItemId(item) {
    if (!item || typeof item !== "object") return "";
    return String(item.id ?? (item.isFolder ? item.folderId : item.fileId) ?? item.folderId ?? item.fileId ?? "").trim();
}

/** @param {any} matchResult */
function pickStrongActorCandidate(matchResult) {
    if (!matchResult || typeof matchResult !== "object") return null;
    const candidates = Array.isArray(matchResult.candidates) ? matchResult.candidates : [];
    const top = candidates[0];
    if (!top) return null;
    const score = Number(top.score ?? 0);
    if (matchResult.strong === true || score >= ACTOR_STRONG_MATCH_SCORE) {
        const folderId = String(top.folderId ?? top.cid ?? "").trim();
        if (folderId) return { folderId, name: String(top.name ?? ""), path: String(top.path ?? top.name ?? "") };
    }
    return null;
}

/**
 * Plan target mode for each item following `order` priority with proper `strip` fallback repair.
 * @param {readonly any[]} items
 * @param {{
 *   order?: unknown,
 *   targetDir?: string,
 *   targetFolderId?: string,
 *   actorDetect?: boolean,
 *   keepCode?: boolean,
 *   actorMatchesByItemId?: Record<string, any>,
 *   minSizeMb?: number,
 *   renameTemplate?: string,
 *   folderTemplate?: string,
 *   verified?: boolean,
 *   currentFolderId?: string,
 *   treeStatesByItemId?: Map<string, FolderTreeLoadState>,
 * }} [options]
 */
export function planTemplateOrganize(items, options = {}) {
    const order = normalizeOrgOrder(options.order);
    const requestedMode = order[0];
    const targetDir = String(options.targetDir ?? "").trim();
    const targetFolderId = String(options.targetFolderId ?? "").trim();
    const actorDetect = options.actorDetect !== false;
    const keepCode = options.keepCode !== false;
    const actorMap = options.actorMatchesByItemId && typeof options.actorMatchesByItemId === "object"
        ? options.actorMatchesByItemId
        : {};
    const minSizeMb = Number(options.minSizeMb ?? 0);
    const verified = options.verified !== false;
    const currentFolderId = String(options.currentFolderId ?? "0").trim() || "0";
    const treeStatesByItemId = options.treeStatesByItemId;

    return items.map((item) => {
        const itemId = getItemId(item);
        const name = String(item?.name ?? "");
        const parentFolderId = resolveSourceFolderId(item, currentFolderId);
        const code = String(item?.code || extractLocal115Code(name) || "").trim();
        /** @type {OrgMode | ""} */
        let fallbackFrom = "";
        let fallbackReason = "";
        let fallbackDetail = "";

        for (const mode of order) {
            if (mode === "strip") {
                if (item?.isFolder && item?.tree && parentFolderId !== String(item.folderId ?? itemId)) {
                    const planTree = plan115OrganizeTree(item.tree, {
                        minSizeMb,
                        flatten: true,
                        verified,
                        expectedCode: code,
                        renameTemplate: options.renameTemplate,
                        folderTemplate: options.folderTemplate,
                        meta: normalizeStripItemMeta(item?.meta),
                    });
                    const isTruncated = Boolean(planTree.stats?.truncated);
                    const isCleanupBlocked = Boolean(planTree.cleanupBlocked);
                    if (!isTruncated && !isCleanupBlocked && planTree.flattenPlan?.enabled === true && planTree.flattenPlan.removeSourceFolder === true) {
                        return {
                            item,
                            itemId,
                            name,
                            code,
                            requestedMode,
                            mode: /** @type {OrgMode} */ ("strip"),
                            fallbackFrom,
                            fallbackReason,
                            fallbackDetail,
                            sourceLabel: fallbackFrom ? `回退到 ${ONE115_ORG_MODE_LABELS.strip}` : ONE115_ORG_MODE_LABELS.strip,
                            targetFolderId: parentFolderId,
                            targetPath: "上提至父目录并删空外壳夹",
                            targetName: "",
                            planTree,
                            warning: "",
                        };
                    }
                    if (!fallbackFrom) {
                        fallbackFrom = "strip";
                        fallbackReason = isTruncated
                            ? "truncated-tree"
                            : (isCleanupBlocked ? "cleanup-blocked" : (planTree.flattenPlan?.reason || "not-strippable"));
                    }
                } else if (!fallbackFrom) {
                    fallbackFrom = "strip";
                    if (!item?.isFolder) {
                        fallbackReason = "single-file";
                    } else if (!item?.tree && treeStatesByItemId?.has(itemId)) {
                        const treeState = treeStatesByItemId.get(itemId);
                        if (treeState?.status === "loading") {
                            fallbackReason = "loading-folder-tree";
                        } else if (treeState?.status === "truncated") {
                            fallbackReason = "folder-tree-truncated";
                            fallbackDetail = formatTreeTruncatedReason(treeState.reason);
                        } else if (treeState?.status === "failed") {
                            fallbackReason = "folder-tree-failed";
                            fallbackDetail = treeState.error;
                        } else if (treeState?.status === "rate-limited") {
                            fallbackReason = "folder-tree-rate-limited";
                            fallbackDetail = treeState.error;
                        } else if (treeState?.status === "unavailable") {
                            fallbackReason = "folder-tree-unavailable";
                            fallbackDetail = treeState.reason;
                        } else if (treeState?.status === "stopped") {
                            fallbackReason = "folder-tree-stopped";
                            fallbackDetail = treeState.error;
                        } else if (treeState?.status === "aborted") {
                            fallbackReason = "folder-tree-aborted";
                        } else {
                            fallbackReason = "missing-folder-tree";
                        }
                    } else {
                        fallbackReason = "missing-folder-tree";
                    }
                }
                continue;
            }

            if (mode === "actor") {
                if (actorDetect) {
                    const candidate = pickStrongActorCandidate(actorMap[itemId]);
                    if (candidate) {
                        return {
                            item,
                            itemId,
                            name,
                            code,
                            requestedMode,
                            mode: /** @type {OrgMode} */ ("actor"),
                            fallbackFrom,
                            fallbackReason,
                            fallbackDetail,
                            sourceLabel: fallbackFrom ? `回退到 ${ONE115_ORG_MODE_LABELS.actor}` : ONE115_ORG_MODE_LABELS.actor,
                            targetFolderId: candidate.folderId,
                            targetPath: candidate.path || candidate.name,
                            targetName: candidate.name,
                            planTree: null,
                            warning: "",
                        };
                    }
                }
                if (!fallbackFrom) {
                    fallbackFrom = "actor";
                    fallbackReason = actorDetect ? "no-strong-actor-match" : "actor-detect-disabled";
                }
                continue;
            }

            if (mode === "code") {
                if (code) {
                    const renderedFolder = options.folderTemplate
                        ? render115DirPath(options.folderTemplate, { ...(item?.meta || {}), code }, { verified, fallbackDir: code })
                        : sanitize115Segment(keepCode ? code : (item?.meta?.title || code));
                    if (renderedFolder) {
                        return {
                            item,
                            itemId,
                            name,
                            code,
                            requestedMode,
                            mode: /** @type {OrgMode} */ ("code"),
                            fallbackFrom,
                            fallbackReason,
                            fallbackDetail,
                            sourceLabel: fallbackFrom ? `回退到 ${ONE115_ORG_MODE_LABELS.code}` : ONE115_ORG_MODE_LABELS.code,
                            targetFolderId: "",
                            targetPath: renderedFolder,
                            targetName: renderedFolder,
                            planTree: null,
                            warning: "",
                        };
                    }
                }
                if (!fallbackFrom) {
                    fallbackFrom = "code";
                    fallbackReason = "missing-code";
                }
                continue;
            }

            if (mode === "custom") {
                if (targetFolderId || targetDir) {
                    return {
                        item,
                        itemId,
                        name,
                        code,
                        requestedMode,
                        mode: /** @type {OrgMode} */ ("custom"),
                        fallbackFrom,
                        fallbackReason,
                        fallbackDetail,
                        sourceLabel: fallbackFrom ? `回退到 ${ONE115_ORG_MODE_LABELS.custom}` : ONE115_ORG_MODE_LABELS.custom,
                        targetFolderId,
                        targetPath: targetDir || targetFolderId,
                        targetName: targetDir,
                        planTree: null,
                        warning: "",
                    };
                }
                if (!fallbackFrom) {
                    fallbackFrom = "custom";
                    fallbackReason = "missing-custom-dir";
                }
                continue;
            }

            return {
                item,
                itemId,
                name,
                code,
                requestedMode,
                mode: /** @type {OrgMode} */ ("original"),
                fallbackFrom,
                fallbackReason,
                fallbackDetail,
                sourceLabel: fallbackFrom ? `回退到 ${ONE115_ORG_MODE_LABELS.original}` : ONE115_ORG_MODE_LABELS.original,
                targetFolderId: parentFolderId,
                targetPath: "保持原位置",
                targetName: "",
                planTree: null,
                warning: "",
            };
        }

        return {
            item,
            itemId,
            name,
            code,
            requestedMode,
            mode: /** @type {OrgMode} */ ("original"),
            fallbackFrom,
            fallbackReason,
            fallbackDetail,
            sourceLabel: fallbackFrom ? `回退到 ${ONE115_ORG_MODE_LABELS.original}` : ONE115_ORG_MODE_LABELS.original,
            targetFolderId: parentFolderId,
            targetPath: "保持原位置",
            targetName: "",
            planTree: null,
            warning: "",
        };
    });
}

/** @param {any} settingsBridge */
function readBridgeOrgDefaults(settingsBridge) {
    const merged = typeof settingsBridge?.getMergedSnapshot === "function"
        ? settingsBridge.getMergedSnapshot()
        : (typeof settingsBridge?.read === "function" ? settingsBridge.read()?.writable || {} : {});
    return {
        order: normalizeOrgOrder(merged?.oneOneFiveOrgOrder),
        targetDir: String(merged?.oneOneFiveOrgTargetDir ?? "").trim(),
        actorDetect: Boolean(merged?.enable115OrgActorDetect),
        keepCode: merged?.enable115OrgKeepCode !== false,
        minSizeMb: Number(merged?.oneOneFiveOfflineMinSizeMb ?? 0),
        renameTemplate: String(merged?.oneOneFiveRenameTemplate ?? "").trim() || DEFAULT_RENAME_TEMPLATE,
    };
}

/**
 * Open the 5-mode template organize dialog for 115.com.
 * @param {{
 *   document: Document,
 *   offline: any,
 *   settingsBridge?: any,
 *   scrape?: any,
 *   folderPins?: any,
 *   actorMatchesByItemId?: Record<string, any>,
 *   openFolderPicker?: typeof open115FolderPicker,
 *   items?: readonly any[],
 *   accountId?: string,
 *   currentFolderId?: string,
 *   dialog?: any,
 *   ui?: any,
 *   styles?: any,
 *   jquery?: any,
 *   sleep?: (ms: number, signal?: AbortSignal | null) => Promise<void>,
 *   scope?: LifecycleScope | null,
 *   trigger?: HTMLElement | null,
 *   onComplete?: (result: any) => void,
 * }} options
 */
export function open115TemplateOrganizeDialog(options) {
    const {
        document,
        offline,
        settingsBridge = null,
        scrape = null,
        folderPins = null,
        actorMatchesByItemId = {},
        openFolderPicker = open115FolderPicker,
        items = [],
        accountId = "",
        currentFolderId = "0",
        dialog = null,
        ui = null,
        styles = null,
        jquery = null,
        sleep = defaultSleep,
        scope: parentScope = null,
        trigger = null,
        onComplete = null,
    } = options;

    const dialogScope = new LifecycleScope("one115-template-organize-dialog");
    ensureOne115TemplateOrgStyles(document, styles, dialogScope);

    const initial = readBridgeOrgDefaults(settingsBridge);
    /** @type {OrgMode[]} */
    let order = [...initial.order];
    let targetDir = initial.targetDir;
    let targetFolderId = "";
    let actorDetect = initial.actorDetect;
    let keepCode = initial.keepCode;
    let enableScrape = false;
    let running = false;
    /** @type {AbortController | null} */
    let activeAbort = null;
    /** @type {any[]} */
    let currentPlan = [];
    /** @type {any[]} */
    let lastFailedItems = [];
    /** @type {Set<string>} */
    const completedItemIds = new Set();
    /** @type {Map<string, any[]>} */
    const pendingRenamesByItemId = new Map();
    /** @type {Map<string, any>} */
    const pendingEntryByItemId = new Map();
    /** @type {Map<string, number>} */
    const renamedCountByItemId = new Map();
    /** @type {Map<string, FolderTreeLoadState>} */
    const treeStateByItemId = new Map();
    let loadingTreeCount = 0;
    let treeLoadSuppressed = false;
    /** @type {"" | "loading" | "reloadable" | "stopped"} */
    let treeBannerKind = "";
    /** @type {AbortController | null} */
    let treeLoadAbort = null;
    /** @type {Promise<void> | null} */
    let activeTreeLoadPromise = null;
    const usedMetaVars = ORGANIZE_METADATA_TEMPLATE_VARS.filter((v) => templateUses115Variable(initial.renameTemplate, v));
    /** @type {Map<string, string>} */
    const rowStatuses = new Map();
    /** @type {number | undefined} */
    let layerId;
    let closed = false;

    const root = document.createElement("div");
    root.className = "jhs-115-torg jhs-ui";
    root.style.height = "100%";
    root.style.minHeight = "0";
    root.style.overflow = "hidden";

    const header = document.createElement("div");
    header.className = "jhs-115-torg__header";
    const title = document.createElement("h3");
    title.className = "jhs-115-torg__title";
    title.textContent = "按模板整理（5 模式）";
    header.append(title);

    const bodyEl = document.createElement("div");
    bodyEl.className = "jhs-115-torg__body";
    bodyEl.style.flex = "1 1 auto";
    bodyEl.style.minHeight = "0";
    bodyEl.style.overflowY = "auto";

    const orderSection = document.createElement("details");
    orderSection.className = "jhs-115-torg__section jhs-115-torg__order-details";
    const orderTitle = document.createElement("summary");
    orderTitle.className = "jhs-115-torg__section-title";
    orderTitle.textContent = "模式优先级（点击展开调整，无法执行时自动回退）";
    const orderList = document.createElement("ol");
    orderList.className = "jhs-115-torg__order-list";
    orderSection.append(orderTitle, orderList);

    const configSection = document.createElement("section");
    configSection.className = "jhs-115-torg__section jhs-115-torg__controls";
    const dirRow = document.createElement("div");
    dirRow.className = "jhs-115-torg__dir-row";
    const dirLabel = document.createElement("span");
    dirLabel.textContent = "自定义目录：";
    const dirValue = document.createElement("span");
    dirValue.className = "jhs-115-torg__dir-value";
    dirValue.textContent = targetDir || "未选择";
    const pickDirBtn = document.createElement("button");
    pickDirBtn.type = "button";
    pickDirBtn.className = "jhs-btn";
    pickDirBtn.setAttribute("data-jhs-org-pick-dir", "true");
    pickDirBtn.textContent = "选择…";
    const customDirHint = document.createElement("div");
    customDirHint.className = "jhs-115-torg__hint--error";
    customDirHint.setAttribute("data-jhs-org-custom-dir-hint", "true");
    customDirHint.textContent = CUSTOM_DIR_MISSING_HINT;
    customDirHint.hidden = true;
    dirRow.append(dirLabel, dirValue, pickDirBtn, customDirHint);

    const switchRow = document.createElement("div");
    switchRow.className = "jhs-115-torg__switches";

    /** @param {string} attr @param {string} labelText @param {boolean} checked */
    const buildSwitch = (attr, labelText, checked) => {
        const label = document.createElement("label");
        label.className = "jhs-115-torg__switch";
        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = checked;
        input.setAttribute(attr, "true");
        const span = document.createElement("span");
        span.textContent = labelText;
        label.append(input, span);
        return { label, input };
    };

    const actorSwitch = buildSwitch("data-jhs-org-actor-detect", "启用演员文件夹识别", actorDetect);
    const keepCodeSwitch = buildSwitch("data-jhs-org-keep-code", "番号建夹保留番号", keepCode);
    const scrapeSwitch = buildSwitch("data-jhs-org-enable-scrape", "整理后补刮元数据", enableScrape);
    switchRow.append(actorSwitch.label, keepCodeSwitch.label, scrapeSwitch.label);
    const renameScopeHint = document.createElement("div");
    renameScopeHint.className = "jhs-115-torg__hint";
    renameScopeHint.setAttribute("data-jhs-org-rename-hint", "true");
    renameScopeHint.textContent = "文件改名仅作用于『去外壳删空夹』模式并读取主站『重命名模板』；其他模式如需改名请使用右键『规范改名对比』。";
    const metaTemplateWarning = document.createElement("div");
    metaTemplateWarning.className = "jhs-115-torg__hint--error";
    metaTemplateWarning.setAttribute("data-jhs-org-meta-warning", "true");
    metaTemplateWarning.hidden = true;
    const pendingRenameLockHint = document.createElement("div");
    pendingRenameLockHint.className = "jhs-115-torg__hint";
    pendingRenameLockHint.setAttribute("data-jhs-org-pending-lock-hint", "true");
    pendingRenameLockHint.hidden = true;
    configSection.append(dirRow, switchRow, renameScopeHint, metaTemplateWarning, pendingRenameLockHint);

    const tableWrap = document.createElement("div");
    tableWrap.className = "jhs-115-torg__table-wrap";
    const table = document.createElement("table");
    table.className = "jhs-115-torg__table";
    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    for (const text of ["条目名称", "番号", "命中模式", "来源 / 回退", "目标位置", "状态"]) {
        const th = document.createElement("th");
        th.textContent = text;
        headRow.append(th);
    }
    thead.append(headRow);
    const tbody = document.createElement("tbody");
    table.append(thead, tbody);
    tableWrap.append(table);

    const statusEl = document.createElement("div");
    statusEl.className = "jhs-115-torg__status";
    statusEl.style.flex = "0 0 auto";

    const footer = document.createElement("div");
    footer.className = "jhs-115-torg__footer";
    footer.style.flex = "0 0 auto";
    const abortBtn = document.createElement("button");
    abortBtn.type = "button";
    abortBtn.className = "jhs-btn";
    abortBtn.textContent = "中止";
    abortBtn.hidden = true;
    const reloadTreesBtn = document.createElement("button");
    reloadTreesBtn.type = "button";
    reloadTreesBtn.className = "jhs-btn";
    reloadTreesBtn.setAttribute("data-jhs-org-reload-trees", "true");
    reloadTreesBtn.textContent = "重试加载目录";
    reloadTreesBtn.hidden = true;
    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "jhs-btn";
    retryBtn.setAttribute("data-jhs-org-retry", "true");
    retryBtn.textContent = "重试失败项";
    retryBtn.hidden = true;
    const runBtn = document.createElement("button");
    runBtn.type = "button";
    runBtn.className = "jhs-btn jhs-btn--primary";
    runBtn.setAttribute("data-jhs-org-run", "true");
    runBtn.textContent = "开始整理";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "jhs-btn";
    closeBtn.textContent = "关闭";
    footer.append(abortBtn, reloadTreesBtn, retryBtn, runBtn, closeBtn);

    bodyEl.append(orderSection, configSection, tableWrap);
    root.append(header, bodyEl, statusEl, footer);

    /** @param {string} message @param {boolean} [isError] */
    const setStatus = (message, isError = false) => {
        statusEl.textContent = redactSensitiveXmlTags(message);
        statusEl.classList.toggle("jhs-115-torg__status--error", isError);
    };

    /** @param {Record<string, any>} partial */
    const persistOrgSettings = (partial) => {
        if (!settingsBridge || typeof settingsBridge.patchWritable !== "function") return;
        try {
            const result = settingsBridge.patchWritable(partial);
            if (result && result.ok === false && result.reason === "readonly-locked") {
                setStatus("设置镜像已锁定，本次变更仅在当前会话生效", true);
            }
        } catch (error) {
            setStatus(formatSafeError(error, "保存整理偏好失败"), true);
        }
    };

    const updateCustomDirHint = () => {
        customDirHint.hidden = !(order.includes("custom") && !targetDir && !targetFolderId);
    };

    /** @param {FolderTreeLoadState | undefined} state @returns {boolean} */
    const isReloadableTreeState = (state) => Boolean(
        state && (state.status === "failed" || state.status === "rate-limited" || state.status === "stopped" || state.status === "aborted"),
    );

    const syncControlsState = () => {
        const hasPendingLock = pendingRenamesByItemId.size > 0;
        const isTreeLoading = loadingTreeCount > 0;
        const hasReloadableTrees = currentPlan.some(
            (entry) => entry.fallbackFrom === "strip"
                && !completedItemIds.has(entry.itemId)
                && isReloadableTreeState(treeStateByItemId.get(entry.itemId)),
        );
        const hasActiveTreeNoticeTarget = hasReloadableTrees || currentPlan.some(
            (entry) => entry.fallbackFrom === "strip"
                && !completedItemIds.has(entry.itemId)
                && treeStateByItemId.get(entry.itemId)?.status === "truncated",
        );
        const lockMutations = running || isTreeLoading || hasPendingLock;
        runBtn.disabled = lockMutations;
        pickDirBtn.disabled = lockMutations;
        actorSwitch.input.disabled = lockMutations;
        keepCodeSwitch.input.disabled = lockMutations;
        const orderItems = orderList.querySelectorAll("li.jhs-115-torg__order-item");
        orderItems.forEach((li, index) => {
            const up = /** @type {HTMLButtonElement | null} */ (li.querySelector("[data-jhs-org-move-up]"));
            const down = /** @type {HTMLButtonElement | null} */ (li.querySelector("[data-jhs-org-move-down]"));
            if (up) up.disabled = lockMutations || index === 0;
            if (down) down.disabled = lockMutations || index === orderItems.length - 1;
        });
        abortBtn.hidden = !(running || isTreeLoading);
        retryBtn.hidden = running || (lastFailedItems.length === 0 && !hasPendingLock);
        reloadTreesBtn.hidden = running || isTreeLoading || hasPendingLock || !hasReloadableTrees;
        pendingRenameLockHint.hidden = !hasPendingLock;
        pendingRenameLockHint.textContent = hasPendingLock
            ? `有 ${pendingRenamesByItemId.size} 项已完成去外壳移动但尚余文件待补改名，已锁定模式排序与「开始整理」；请先点击「重试失败项」补齐改名。`
            : "";
        if ((treeBannerKind === "loading" || treeBannerKind === "reloadable") && !running && !isTreeLoading && !hasActiveTreeNoticeTarget) {
            treeBannerKind = "";
            setStatus("");
        }
    };

    const scheduleMissingFolderTreeLoads = () => {
        if (closed || dialogScope.signal.aborted || running || loadingTreeCount > 0 || treeLoadSuppressed) return;
        const targets = currentPlan.filter((entry) => (
            entry.fallbackFrom === "strip"
            && entry.fallbackReason === "missing-folder-tree"
            && entry.item?.isFolder
            && !entry.item?.tree
            && !treeStateByItemId.has(entry.itemId)
        ));
        if (!targets.length) return;

        const controller = new AbortController();
        treeLoadAbort = controller;
        loadingTreeCount = targets.length;
        for (const entry of targets) {
            treeStateByItemId.set(entry.itemId, { status: "loading" });
        }
        renderPlan();
        treeBannerKind = "loading";
        setStatus(`正在读取待整理文件夹内容（0/${targets.length}）…`);

        let nextIndex = 0;
        let doneCount = 0;
        let failedCount = 0;
        let truncatedCount = 0;
        /** @type {Extract<FolderTreeLoadState, { status: "stopped" | "rate-limited" }> | null} */
        let globalStopState = null;

        const worker = async () => {
            while (!globalStopState && !closed && !controller.signal.aborted && !dialogScope.signal.aborted) {
                const currentIdx = nextIndex;
                if (currentIdx >= targets.length) return;
                nextIndex += 1;
                const target = targets[currentIdx];
                const res = await loadBoundedFolderTree(offline, target.item, {
                    scope: dialogScope,
                    signal: controller.signal,
                });
                if (res.status === "aborted") {
                    controller.abort();
                    if (!closed && !dialogScope.signal.aborted) {
                        treeLoadSuppressed = true;
                        treeStateByItemId.set(target.itemId, { status: "aborted" });
                    }
                    return;
                }
                treeStateByItemId.set(target.itemId, res);
                if (res.status === "stopped" || res.status === "rate-limited") {
                    globalStopState = res;
                } else if (res.status === "truncated") {
                    truncatedCount += 1;
                } else if (res.status === "failed" || res.status === "unavailable") {
                    failedCount += 1;
                }
                doneCount += 1;
                if (!closed && !controller.signal.aborted && !dialogScope.signal.aborted) {
                    treeBannerKind = "loading";
                    setStatus(`正在读取待整理文件夹内容（${doneCount}/${targets.length}）…`);
                }
            }
        };

        const workerCount = Math.min(STRIP_TREE_LOAD_CONCURRENCY, targets.length);
        activeTreeLoadPromise = Promise.all(Array.from({ length: workerCount }, worker))
            .then(() => {
                const activeStop = /** @type {Extract<FolderTreeLoadState, { status: "stopped" | "rate-limited" }> | null} */ (globalStopState);
                if (activeStop) {
                    for (const entry of targets) {
                        if (treeStateByItemId.get(entry.itemId)?.status === "loading") {
                            treeStateByItemId.set(entry.itemId, activeStop);
                        }
                    }
                } else if (controller.signal.aborted && !closed && !dialogScope.signal.aborted) {
                    treeLoadSuppressed = true;
                    for (const entry of targets) {
                        if (treeStateByItemId.get(entry.itemId)?.status === "loading") {
                            treeStateByItemId.set(entry.itemId, { status: "aborted" });
                        }
                    }
                }
            })
            .finally(() => {
                loadingTreeCount = 0;
                treeLoadAbort = null;
                activeTreeLoadPromise = null;
                if (closed || dialogScope.signal.aborted) return;
                renderPlan();
                const activeStop = /** @type {Extract<FolderTreeLoadState, { status: "stopped" | "rate-limited" }> | null} */ (globalStopState);
                if (activeStop) {
                    treeBannerKind = activeStop.status === "stopped" ? "stopped" : "reloadable";
                    setStatus(activeStop.error || "读取目录已暂停，请稍后重试", true);
                } else if (controller.signal.aborted) {
                    treeBannerKind = "reloadable";
                    setStatus("已中止读取目录内容，可点击「重试加载目录」继续", true);
                } else if (failedCount > 0 || truncatedCount > 0) {
                    treeBannerKind = "reloadable";
                    setStatus(
                        `目录读取完成：${truncatedCount} 项超出安全扫描上限，${failedCount} 项读取失败/不可用；请查看表格提示或点击「重试加载目录」`,
                        true,
                    );
                } else {
                    treeBannerKind = "";
                    setStatus(`已加载 ${doneCount} 项文件夹内容，可核对后开始整理`);
                }
            });
    };

    const renderPlan = () => {
        updateCustomDirHint();
        const resolvedItems = items.map((it) => {
            if (it?.tree) return it;
            const st = treeStateByItemId.get(getItemId(it));
            return st?.status === "ok" ? { ...it, tree: st.tree } : it;
        });
        const rawPlan = planTemplateOrganize(resolvedItems, {
            order,
            targetDir,
            targetFolderId,
            actorDetect,
            keepCode,
            actorMatchesByItemId,
            minSizeMb: initial.minSizeMb,
            renameTemplate: initial.renameTemplate,
            verified: true,
            currentFolderId,
            treeStatesByItemId: treeStateByItemId,
        });
        currentPlan = rawPlan.map((entry) => pendingEntryByItemId.get(entry.itemId) || entry);

        /** @type {Set<string>} */
        const missingMetaVarSet = new Set();
        for (const entry of currentPlan) {
            const touchesStrip = entry.mode === "strip"
                || (entry.fallbackFrom === "strip" && (
                    entry.fallbackReason === "missing-folder-tree"
                    || entry.fallbackReason === "loading-folder-tree"
                    || entry.fallbackReason === "folder-tree-aborted"
                ));
            if (!touchesStrip || !entry.item?.isFolder) continue;
            for (const v of collectStripMissingMetaVars(entry, usedMetaVars)) missingMetaVarSet.add(v);
        }
        const missingBannerVars = [...missingMetaVarSet];
        metaTemplateWarning.hidden = missingBannerVars.length === 0;
        metaTemplateWarning.textContent = missingBannerVars.length > 0
            ? `当前主站「重命名模板」含影片信息变量（${missingBannerVars.join("、")}），本弹窗不拉取影片元数据：缺失字段将在改名时留空（如演员/标题被省略），渲染结果为空的文件将跳过改名。如需完整元数据改名，请改用右键「规范改名对比」。`
            : "";

        tbody.textContent = "";
        for (const entry of currentPlan) {
            const tr = document.createElement("tr");
            tr.setAttribute("data-jhs-org-row", entry.itemId);

            const tdName = document.createElement("td");
            tdName.textContent = entry.name;

            const tdCode = document.createElement("td");
            tdCode.textContent = entry.code || "—";

            const tdMode = document.createElement("td");
            tdMode.textContent = ONE115_ORG_MODE_LABELS[entry.mode] || entry.mode;

            const tdSource = document.createElement("td");
            const badge = document.createElement("span");
            badge.className = entry.fallbackFrom
                ? "jhs-115-torg__badge jhs-115-torg__badge--fallback"
                : "jhs-115-torg__badge";
            badge.textContent = entry.sourceLabel;
            tdSource.append(badge);
            const fallbackHint = formatFallbackHint(entry);
            if (fallbackHint) {
                const hintEl = document.createElement("div");
                hintEl.className = "jhs-115-torg__fallback-hint";
                hintEl.textContent = fallbackHint;
                tdSource.append(hintEl);
            }

            const tdTarget = document.createElement("td");
            tdTarget.textContent = entry.targetPath;

            const tdStatus = document.createElement("td");
            const baseStatus = rowStatuses.get(entry.itemId) || "待执行";
            if (!rowStatuses.has(entry.itemId) && entry.mode === "strip" && entry.planTree) {
                const pendingRenameCount = filterPendingRenameTargets(entry.planTree.renames).length;
                const emptyTargetRenameCount = countEmptyTargetRenames(entry.planTree.renames);
                const missingMetaVars = collectStripMissingMetaVars(entry, usedMetaVars);
                const hasMissingMeta = missingMetaVars.length > 0;
                if (pendingRenameCount > 0 && emptyTargetRenameCount > 0) {
                    tdStatus.textContent = `待执行（含待改名 ${pendingRenameCount} 项${hasMissingMeta ? `，缺 ${missingMetaVars.join("、")} 将留空` : ""}；另有 ${emptyTargetRenameCount} 项渲染为空将跳过）`;
                } else if (pendingRenameCount > 0) {
                    tdStatus.textContent = `待执行（含待改名 ${pendingRenameCount} 项${hasMissingMeta ? `，缺 ${missingMetaVars.join("、")} 将留空` : ""}）`;
                } else if (emptyTargetRenameCount > 0) {
                    tdStatus.textContent = `待执行（${emptyTargetRenameCount} 项缺元数据渲染为空将跳过，完整命名请用右键「规范改名对比」）`;
                } else {
                    tdStatus.textContent = baseStatus;
                }
            } else {
                tdStatus.textContent = baseStatus;
            }

            tr.append(tdName, tdCode, tdMode, tdSource, tdTarget, tdStatus);
            tbody.append(tr);
        }
        syncControlsState();
        scheduleMissingFolderTreeLoads();
    };

    const renderOrderList = () => {
        orderList.textContent = "";
        order.forEach((mode, index) => {
            const li = document.createElement("li");
            li.className = "jhs-115-torg__order-item";
            const label = document.createElement("span");
            label.textContent = `${index + 1}. ${ONE115_ORG_MODE_LABELS[mode] || mode}`;

            const actions = document.createElement("div");
            actions.className = "jhs-115-torg__order-actions";
            const upBtn = document.createElement("button");
            upBtn.type = "button";
            upBtn.className = "jhs-btn";
            upBtn.textContent = "▲";
            upBtn.disabled = index === 0;
            upBtn.setAttribute("aria-label", `${ONE115_ORG_MODE_LABELS[mode]} 上移`);
            upBtn.setAttribute("data-jhs-org-move-up", mode);
            upBtn.addEventListener("click", () => {
                if (pendingRenamesByItemId.size > 0 || loadingTreeCount > 0 || running) return;
                if (index <= 0) return;
                const next = [...order];
                [next[index - 1], next[index]] = [next[index], next[index - 1]];
                order = next;
                persistOrgSettings({ oneOneFiveOrgOrder: order });
                renderOrderList();
                renderPlan();
            });

            const downBtn = document.createElement("button");
            downBtn.type = "button";
            downBtn.className = "jhs-btn";
            downBtn.textContent = "▼";
            downBtn.disabled = index === order.length - 1;
            downBtn.setAttribute("aria-label", `${ONE115_ORG_MODE_LABELS[mode]} 下移`);
            downBtn.setAttribute("data-jhs-org-move-down", mode);
            downBtn.addEventListener("click", () => {
                if (pendingRenamesByItemId.size > 0 || loadingTreeCount > 0 || running) return;
                if (index >= order.length - 1) return;
                const next = [...order];
                [next[index], next[index + 1]] = [next[index + 1], next[index]];
                order = next;
                persistOrgSettings({ oneOneFiveOrgOrder: order });
                renderOrderList();
                renderPlan();
            });

            actions.append(upBtn, downBtn);
            li.append(label, actions);
            orderList.append(li);
        });
        syncControlsState();
    };

    pickDirBtn.addEventListener("click", async () => {
        if (pendingRenamesByItemId.size > 0 || loadingTreeCount > 0 || running) return;
        try {
            const picked = await openFolderPicker({
                document,
                dialog,
                ui,
                styles,
                jquery,
                offline,
                folderPins,
                accountId,
                title: "选择按模板整理自定义目录",
                scope: dialogScope,
                trigger: pickDirBtn,
            });
            if (!picked) return;
            targetFolderId = String(picked.folderId || "");
            targetDir = String(picked.path || picked.name || "");
            dirValue.textContent = targetDir || targetFolderId || "未选择";
            persistOrgSettings({ oneOneFiveOrgTargetDir: targetDir });
            renderPlan();
        } catch (error) {
            setStatus(formatSafeError(error, "选择目标目录失败"), true);
        }
    });

    actorSwitch.input.addEventListener("change", () => {
        if (pendingRenamesByItemId.size > 0 || loadingTreeCount > 0 || running) return;
        actorDetect = actorSwitch.input.checked;
        persistOrgSettings({ enable115OrgActorDetect: actorDetect });
        renderPlan();
    });
    keepCodeSwitch.input.addEventListener("change", () => {
        if (pendingRenamesByItemId.size > 0 || loadingTreeCount > 0 || running) return;
        keepCode = keepCodeSwitch.input.checked;
        persistOrgSettings({ enable115OrgKeepCode: keepCode });
        renderPlan();
    });
    scrapeSwitch.input.addEventListener("change", () => {
        enableScrape = scrapeSwitch.input.checked;
    });

    /** @param {readonly any[]} entries */
    const executeEntries = async (entries) => {
        if (running) return { succeeded: [], failed: [], stoppedReason: /** @type {const} */ (""), stopMessage: "" };
        running = true;
        if (treeBannerKind !== "stopped") treeBannerKind = "";
        activeAbort = new AbortController();
        syncControlsState();

        /** @type {any[]} */
        const succeeded = [];
        /** @type {any[]} */
        const failed = [];
        /** @type {Map<string, string>} */
        const codeFolderCache = new Map();
        /** @type {"" | "aborted" | "account-changed" | "auth-required"} */
        let stoppedReason = "";
        let stopMessage = "";
        const expectedAccountId = String(options.accountId || "").trim();
        const signal = activeAbort.signal;

        try {
            if (!expectedAccountId) {
                stoppedReason = "auth-required";
                stopMessage = "未能确认 115 账号，请登录或刷新后重试";
                for (const entry of entries) {
                    if (completedItemIds.has(entry.itemId)) continue;
                    const activeEntry = pendingEntryByItemId.get(entry.itemId) || entry;
                    failed.push({ ...activeEntry, error: stopMessage });
                    rowStatuses.set(activeEntry.itemId, stopMessage);
                }
                return { succeeded, failed, stoppedReason, stopMessage };
            }
            for (let entryIdx = 0; entryIdx < entries.length; entryIdx += 1) {
                const entry = entries[entryIdx];
                if (signal.aborted) {
                    stoppedReason = "aborted";
                    stopMessage = "已中止剩余整理任务";
                    break;
                }
                if (completedItemIds.has(entry.itemId)) {
                    continue;
                }
                const activeEntry = pendingEntryByItemId.get(entry.itemId) || entry;
                const sourceFolderId = resolveSourceFolderId(activeEntry.item, currentFolderId);

                try {
                    if (activeEntry.mode === "original") {
                        rowStatuses.set(activeEntry.itemId, "保持原位置");
                        completedItemIds.add(activeEntry.itemId);
                        succeeded.push(activeEntry);
                        continue;
                    }

                    if (activeEntry.mode === "strip" && activeEntry.planTree) {
                        const hasPendingRenames = pendingRenamesByItemId.has(activeEntry.itemId);
                        if (!hasPendingRenames) {
                            const shellFolderId = String(activeEntry.item.folderId || activeEntry.itemId);
                            const junkIds = (activeEntry.planTree.junk || []).map((/** @type {any} */ j) => readEntryIdentity(j)).filter(Boolean);
                            if (junkIds.length > 0 && typeof offline.deleteFiles === "function") {
                                await offline.deleteFiles("one115", junkIds, {
                                    ...(expectedAccountId ? { expectedAccountId } : {}),
                                    scope: dialogScope,
                                });
                            }
                            const moveTasks = (activeEntry.planTree.flattenPlan?.moves || [])
                                .map((/** @type {any} */ m) => ({
                                    itemId: readEntryIdentity(m),
                                    name: String(m.name ?? ""),
                                    isFolder: Boolean(m.isFolder),
                                    sourceFolderId: shellFolderId,
                                    targetFolderId: sourceFolderId,
                                    conflictPolicy: m.conflictPolicy,
                                }))
                                .filter((/** @type {MoveTask} */ t) => Boolean(t.itemId));
                            const moveRes = await executeMoveWithVerify(moveTasks, {
                                offline,
                                accountId: expectedAccountId,
                                scope: dialogScope,
                                signal,
                                sleep,
                            });
                            if (moveRes.stoppedReason) {
                                stoppedReason = moveRes.stoppedReason;
                                stopMessage = moveRes.stopMessage;
                                failed.push({ ...activeEntry, error: stopMessage });
                                rowStatuses.set(activeEntry.itemId, stopMessage);
                                break;
                            }
                            if (moveRes.failed.length > 0) {
                                const errMsg = moveRes.failed[0].error || "外壳内条目未全部上提，保留源目录";
                                failed.push({ ...activeEntry, error: errMsg });
                                rowStatuses.set(activeEntry.itemId, errMsg);
                                continue;
                            }
                            if (typeof offline.deleteFiles === "function") {
                                if (typeof offline.listDirectory !== "function") {
                                    const msg = "无法回查外壳夹是否为空，已保留源目录";
                                    failed.push({ ...activeEntry, error: msg });
                                    rowStatuses.set(activeEntry.itemId, msg);
                                    continue;
                                }
                                const verifyShell = await offline.listDirectory("one115", shellFolderId, {
                                    offset: 0,
                                    limit: 100,
                                    scope: dialogScope,
                                });
                                const remaining = Array.isArray(verifyShell?.items) ? verifyShell.items : [];
                                if (verifyShell?.hasMore || remaining.length > 0) {
                                    const msg = "外壳夹仍有残留文件，已保留源目录";
                                    failed.push({ ...activeEntry, error: msg });
                                    rowStatuses.set(activeEntry.itemId, msg);
                                    continue;
                                }
                                await offline.deleteFiles("one115", [shellFolderId], {
                                    ...(expectedAccountId ? { expectedAccountId } : {}),
                                    scope: dialogScope,
                                });
                            }
                        }

                        const rawRenameTargets = hasPendingRenames
                            ? (pendingRenamesByItemId.get(activeEntry.itemId) || [])
                            : activeEntry.planTree?.renames;
                        const renameTargets = filterPendingRenameTargets(rawRenameTargets);

                        if (renameTargets.length > 0 && typeof offline.renameFile !== "function") {
                            const msg = "当前环境不支持文件改名接口，已完成去外壳移动但未执行改名";
                            pendingRenamesByItemId.set(activeEntry.itemId, renameTargets);
                            pendingEntryByItemId.set(activeEntry.itemId, activeEntry);
                            failed.push({ ...activeEntry, error: msg });
                            rowStatuses.set(activeEntry.itemId, msg);
                            continue;
                        }

                        /**
                         * @param {"aborted" | "account-changed" | "auth-required"} reason
                         * @param {string} message
                         * @param {any[]} remainingTargets
                         * @param {string} currentRowStatus
                         * @param {string} pendingError
                         * @param {string} pendingRowStatus
                         */
                        const recordRenameStop = (reason, message, remainingTargets, currentRowStatus, pendingError, pendingRowStatus) => {
                            stoppedReason = reason;
                            stopMessage = message;
                            pendingRenamesByItemId.set(activeEntry.itemId, remainingTargets);
                            pendingEntryByItemId.set(activeEntry.itemId, activeEntry);
                            failed.push({ ...activeEntry, error: message });
                            rowStatuses.set(activeEntry.itemId, currentRowStatus);
                            for (const rest of entries.slice(entryIdx + 1)) {
                                if (!completedItemIds.has(rest.itemId)) {
                                    const restActive = pendingEntryByItemId.get(rest.itemId) || rest;
                                    failed.push({ ...restActive, error: pendingError });
                                    rowStatuses.set(restActive.itemId, pendingRowStatus);
                                }
                            }
                        };

                        /** @type {any[]} */
                        const renameFailures = [];
                        for (let rIdx = 0; rIdx < renameTargets.length; rIdx += 1) {
                            const r = renameTargets[rIdx];
                            const remaining = [...renameFailures, ...renameTargets.slice(rIdx)];
                            if (signal.aborted) {
                                recordRenameStop(
                                    "aborted",
                                    "已中止剩余整理任务",
                                    remaining,
                                    `已去外壳删空夹，改名已中止（剩余 ${remaining.length} 项可重试）`,
                                    "未开始（已中止）",
                                    "未开始（已中止），点击重试继续",
                                );
                                break;
                            }
                            const fid = readEntryIdentity(r);
                            const nextName = String(r.targetName ?? "").trim();
                            if (!fid) {
                                renameFailures.push({ ...r, error: "缺少文件 ID，无法执行改名" });
                                continue;
                            }
                            try {
                                await offline.renameFile("one115", fid, nextName, {
                                    ...(expectedAccountId ? { expectedAccountId } : {}),
                                    scope: dialogScope,
                                });
                                renamedCountByItemId.set(activeEntry.itemId, (renamedCountByItemId.get(activeEntry.itemId) || 0) + 1);
                            } catch (error) {
                                if (isAbortError(error) || signal.aborted) {
                                    recordRenameStop(
                                        "aborted",
                                        "已中止剩余整理任务",
                                        remaining,
                                        `已去外壳删空夹，改名已中止（剩余 ${remaining.length} 项可重试）`,
                                        "未开始（已中止）",
                                        "未开始（已中止），点击重试继续",
                                    );
                                    break;
                                }
                                const stopKind = isAccountOrAuthError(error);
                                if (stopKind) {
                                    const reasonMsg = stopKind === "account-changed"
                                        ? "115 账号已切换，已立即停止后续整理"
                                        : "115 登录态已失效，已立即停止后续整理";
                                    recordRenameStop(
                                        stopKind,
                                        reasonMsg,
                                        remaining,
                                        `已去外壳删空夹，改名已暂停（${reasonMsg}）`,
                                        "未开始（已停止）",
                                        "未开始（已停止），点击重试继续",
                                    );
                                    break;
                                }
                                renameFailures.push({ ...r, error: formatSafeError(error, "文件改名失败") });
                            }
                        }
                        if (stoppedReason) break;
                        if (renameFailures.length > 0) {
                            pendingRenamesByItemId.set(activeEntry.itemId, renameFailures);
                            pendingEntryByItemId.set(activeEntry.itemId, activeEntry);
                            const errMsg = `已去外壳删空夹，${renameFailures.length} 项文件改名失败（点击重试仅补改名）`;
                            failed.push({ ...activeEntry, error: errMsg });
                            rowStatuses.set(activeEntry.itemId, errMsg);
                            continue;
                        }
                        const totalRenamedCount = renamedCountByItemId.get(activeEntry.itemId) || 0;
                        const emptyTargetSkippedCount = countEmptyTargetRenames(activeEntry.planTree?.renames);
                        const missingMetaVars = collectStripMissingMetaVars(activeEntry, usedMetaVars);
                        const hasMissingMeta = missingMetaVars.length > 0;
                        pendingRenamesByItemId.delete(activeEntry.itemId);
                        pendingEntryByItemId.delete(activeEntry.itemId);
                        renamedCountByItemId.delete(activeEntry.itemId);
                        let finalStatus = "已去外壳并删空夹";
                        if (totalRenamedCount > 0) {
                            finalStatus = `已去外壳删空夹并改名 ${totalRenamedCount} 项${hasMissingMeta ? `（缺 ${missingMetaVars.join("、")} 已留空，完整命名请用右键「规范改名对比」）` : ""}${emptyTargetSkippedCount > 0 ? `，另有 ${emptyTargetSkippedCount} 项渲染为空已跳过` : ""}`;
                        } else if (emptyTargetSkippedCount > 0) {
                            finalStatus = `已去外壳删空夹（${emptyTargetSkippedCount} 项缺元数据渲染为空未改名，请用右键「规范改名对比」补全）`;
                        }
                        rowStatuses.set(activeEntry.itemId, finalStatus);
                        completedItemIds.add(activeEntry.itemId);
                        succeeded.push(activeEntry);
                        continue;
                    }

                    let destFolderId = activeEntry.targetFolderId;
                    if (activeEntry.mode === "code" && !destFolderId) {
                        const folderResult = await resolveOrCreateCodeFolder(
                            offline,
                            sourceFolderId,
                            activeEntry.targetName || activeEntry.code,
                            { cache: codeFolderCache, expectedAccountId, scope: dialogScope, signal },
                        );
                        if (folderResult.aborted || signal.aborted) {
                            stoppedReason = "aborted";
                            stopMessage = "已中止剩余整理任务";
                            failed.push({ ...activeEntry, error: stopMessage });
                            rowStatuses.set(activeEntry.itemId, stopMessage);
                            break;
                        }
                        if (folderResult.error) {
                            failed.push({
                                ...activeEntry,
                                error: folderResult.error,
                                ...(folderResult.truncatedConflict ? { truncatedConflict: true } : {}),
                                ...(folderResult.ambiguousConflict ? { ambiguousConflict: true } : {}),
                            });
                            rowStatuses.set(activeEntry.itemId, folderResult.error);
                            continue;
                        }
                        destFolderId = folderResult.folderId;
                    } else if (activeEntry.mode === "custom" && !destFolderId && activeEntry.targetName) {
                        if (typeof offline.ensureFolderPath === "function") {
                            const resolved = await offline.ensureFolderPath("one115", activeEntry.targetName, {
                                create: false,
                                ...(expectedAccountId ? { expectedAccountId } : {}),
                                scope: dialogScope,
                            });
                            if (resolved?.exists && resolved?.folderId) {
                                destFolderId = String(resolved.folderId).trim();
                                targetFolderId = destFolderId;
                            }
                        }
                        if (!destFolderId) {
                            const msg = "未找到已配置的自定义目录，请点击选择重新确认";
                            failed.push({ ...activeEntry, error: msg });
                            rowStatuses.set(activeEntry.itemId, msg);
                            continue;
                        }
                    }
                    if (!destFolderId) {
                        const msg = "缺少有效目标目录 ID";
                        failed.push({ ...activeEntry, error: msg });
                        rowStatuses.set(activeEntry.itemId, msg);
                        continue;
                    }

                    const moveRes = await executeMoveWithVerify(
                        [{
                            itemId: activeEntry.itemId,
                            name: activeEntry.name,
                            isFolder: Boolean(activeEntry.item?.isFolder),
                            sourceFolderId,
                            targetFolderId: destFolderId,
                        }],
                        {
                            offline,
                            accountId: expectedAccountId,
                            scope: dialogScope,
                            signal,
                            sleep,
                        },
                    );
                    if (moveRes.stoppedReason) {
                        stoppedReason = moveRes.stoppedReason;
                        stopMessage = moveRes.stopMessage;
                        failed.push({ ...activeEntry, error: stopMessage });
                        rowStatuses.set(activeEntry.itemId, stopMessage);
                        break;
                    }
                    if (moveRes.failed.length > 0) {
                        const errMsg = moveRes.failed[0].error;
                        failed.push({ ...activeEntry, error: errMsg });
                        rowStatuses.set(activeEntry.itemId, errMsg);
                        continue;
                    }

                    if (enableScrape && scrape && typeof scrape.scrapeTarget === "function" && activeEntry.code) {
                        try {
                            /** @type {string[]} */
                            let videoNames = [];
                            if (!activeEntry.item?.isFolder) {
                                videoNames = [activeEntry.name];
                            } else if (Array.isArray(activeEntry.planTree?.keeps)) {
                                videoNames = activeEntry.planTree.keeps
                                    .filter((/** @type {any} */ k) => !k.isFolder && k.category === "video" && k.name)
                                    .map((/** @type {any} */ k) => String(k.name));
                            }
                            if (activeEntry.item?.isFolder && !videoNames.length && typeof offline.listDirectory === "function") {
                                const folderListing = await offline.listDirectory("one115", String(activeEntry.item.folderId || activeEntry.itemId), {
                                    offset: 0,
                                    limit: 100,
                                    scope: dialogScope,
                                });
                                const entriesList = Array.isArray(folderListing?.items) ? folderListing.items : [];
                                videoNames = entriesList
                                    .filter((/** @type {any} */ f) => {
                                        if (f?.isFolder) return false;
                                        const fileName = String(f?.name ?? "");
                                        const dot = fileName.lastIndexOf(".");
                                        if (dot <= 0) return false;
                                        return VIDEO_EXT_SET.has(fileName.slice(dot + 1).toLowerCase());
                                    })
                                    .map((/** @type {any} */ f) => String(f.name));
                            }
                            if (videoNames.length > 0) {
                                const isSharedDir = activeEntry.mode === "actor" || activeEntry.mode === "custom";
                                await scrape.scrapeTarget({
                                    accountId: expectedAccountId,
                                    targetFolderId: destFolderId,
                                    videoNames,
                                    movieRef: {
                                        carNum: activeEntry.code,
                                        movieId: String(activeEntry.item?.meta?.movieId ?? ""),
                                        url: String(activeEntry.item?.meta?.url ?? ""),
                                    },
                                    ...(isSharedDir ? { isSharedDir: true } : {}),
                                    meta: activeEntry.item?.meta || { code: activeEntry.code },
                                    verified: true,
                                    scope: dialogScope,
                                });
                            } else {
                                rowStatuses.set(activeEntry.itemId, "已移动（未发现真实视频文件，跳过补刮）");
                                completedItemIds.add(activeEntry.itemId);
                                succeeded.push(activeEntry);
                                continue;
                            }
                        } catch (scrapeError) {
                            rowStatuses.set(activeEntry.itemId, `已移动（补刮警告：${formatSafeError(scrapeError, "补刮失败")}）`);
                            completedItemIds.add(activeEntry.itemId);
                            succeeded.push(activeEntry);
                            continue;
                        }
                    }

                    rowStatuses.set(activeEntry.itemId, "已完成");
                    completedItemIds.add(activeEntry.itemId);
                    succeeded.push(activeEntry);
                } catch (error) {
                    const stopKind = isAccountOrAuthError(error);
                    if (stopKind) {
                        const safeMsg = formatSafeError(error, "整理失败");
                        failed.push({ ...activeEntry, error: safeMsg });
                        rowStatuses.set(activeEntry.itemId, safeMsg);
                        stoppedReason = /** @type {any} */ (stopKind);
                        stopMessage = stopKind === "account-changed"
                            ? "115 账号已切换，已立即停止后续整理"
                            : "115 登录态已失效，已立即停止后续整理";
                        break;
                    }
                    if (signal.aborted) {
                        stoppedReason = "aborted";
                        stopMessage = "已中止剩余整理任务";
                        failed.push({ ...activeEntry, error: stopMessage });
                        rowStatuses.set(activeEntry.itemId, stopMessage);
                        break;
                    }
                    const safeMsg = formatSafeError(error, "整理失败");
                    failed.push({ ...activeEntry, error: safeMsg });
                    rowStatuses.set(activeEntry.itemId, safeMsg);
                }
            }
        } finally {
            running = false;
            activeAbort = null;
            lastFailedItems = failed;
            renderPlan();
            syncControlsState();
            if (stopMessage) {
                setStatus(stopMessage, true);
            } else if (failed.length > 0) {
                const hasTruncatedConflict = failed.some((item) => item?.truncatedConflict);
                const hasAmbiguousConflict = failed.some((item) => item?.ambiguousConflict);
                const otherFailures = failed.filter((item) => !item?.truncatedConflict && !item?.ambiguousConflict);
                /** @type {string[]} */
                const summaryParts = [];
                if (hasTruncatedConflict) summaryParts.push(CODE_FOLDER_TRUNCATED_CONFLICT_MSG);
                if (hasAmbiguousConflict) summaryParts.push(CODE_FOLDER_AMBIGUOUS_CONFLICT_MSG);
                if (otherFailures.length > 0) {
                    if (summaryParts.length > 0) {
                        summaryParts.push(`其余失败项${RETRY_GUIDANCE_SUFFIX}`);
                    } else {
                        const firstReason = formatSafeError(otherFailures[0]?.error, "操作失败");
                        summaryParts.push(`${firstReason}。${RETRY_GUIDANCE_SUFFIX}`);
                    }
                }
                setStatus(`完成 ${succeeded.length} 项，未完成 ${failed.length} 项：${summaryParts.join("；")}`, true);
            } else {
                setStatus(`整理完成，共 ${succeeded.length} 项`);
            }
            onComplete?.({ succeeded, failed, stoppedReason, stopMessage });
        }

        return { succeeded, failed, stoppedReason, stopMessage };
    };

    const close = () => {
        if (closed) return;
        closed = true;
        treeLoadSuppressed = true;
        treeLoadAbort?.abort();
        activeAbort?.abort();
        if (layerId != null) {
            dialogScope.dispose();
        } else {
            root.remove();
            dialogScope.dispose();
        }
    };

    abortBtn.addEventListener("click", () => {
        activeAbort?.abort();
        if (loadingTreeCount > 0 || treeLoadAbort) {
            treeLoadSuppressed = true;
            treeLoadAbort?.abort();
        }
    });
    reloadTreesBtn.addEventListener("click", () => {
        if (pendingRenamesByItemId.size > 0 || loadingTreeCount > 0 || running) return;
        const hasReloadableOrMissing = currentPlan.some((entry) => (
            entry.fallbackFrom === "strip"
            && !completedItemIds.has(entry.itemId)
            && entry.item?.isFolder
            && !entry.item?.tree
            && (
                entry.fallbackReason === "missing-folder-tree"
                || isReloadableTreeState(treeStateByItemId.get(entry.itemId))
            )
        ));
        if (!hasReloadableOrMissing) {
            treeBannerKind = "";
            setStatus("当前模式无需读取目录内容");
            syncControlsState();
            return;
        }
        treeLoadSuppressed = false;
        for (const entry of currentPlan) {
            if (entry.fallbackFrom !== "strip" || completedItemIds.has(entry.itemId)) continue;
            const st = treeStateByItemId.get(entry.itemId);
            if (isReloadableTreeState(st)) treeStateByItemId.delete(entry.itemId);
        }
        renderPlan();
        if (loadingTreeCount === 0) {
            treeBannerKind = "";
            setStatus("当前模式无需读取目录内容");
            syncControlsState();
        }
    });
    runBtn.addEventListener("click", () => {
        if (pendingRenamesByItemId.size > 0 || loadingTreeCount > 0 || running) return;
        void executeEntries(currentPlan);
    });
    retryBtn.addEventListener("click", () => {
        void executeEntries(lastFailedItems.length > 0 ? lastFailedItems : [...pendingEntryByItemId.values()]);
    });
    closeBtn.addEventListener("click", close);

    renderOrderList();
    renderPlan();

    if (dialog && typeof dialog.open === "function" && jquery) {
        if (document.body) {
            root.style.display = "none";
            document.body.append(root);
        }
        const safeDialog = {
            open: (/** @type {any} */ opts) => dialog.open(opts),
            close: (/** @type {any} */ id) => { if (id != null) return dialog.close(id); },
        };
        layerId = openOwnedDialog(safeDialog, dialogScope, {
            title: "按模板整理",
            type: 1,
            content: jquery(root),
            root,
            area: ui?.getDialogArea ? ui.getDialogArea("lg") : ["760px", "640px"],
            ui: { body: "table" },
            success: () => {
                root.style.display = "";
            },
            end: () => {
                root.remove();
                if (!closed) {
                    closed = true;
                    treeLoadSuppressed = true;
                    treeLoadAbort?.abort();
                    activeAbort?.abort();
                    dialogScope.dispose();
                }
            },
        });
        if (layerId == null) {
            closed = true;
            dialogScope.dispose();
            root.remove();
        }
    } else if (document.body) {
        document.body.append(root);
    }

    parentScope?.addCleanup?.(close);

    return {
        root,
        close,
        getOrder: () => [...order],
        getPlan: () => [...currentPlan],
        runExecution: () => executeEntries(currentPlan),
        retryFailed: () => executeEntries(lastFailedItems.length > 0 ? lastFailedItems : [...pendingEntryByItemId.values()]),
        waitForTreeLoads: () => activeTreeLoadPromise || Promise.resolve(),
        abort: () => {
            activeAbort?.abort();
            if (loadingTreeCount > 0 || treeLoadAbort) {
                treeLoadSuppressed = true;
                treeLoadAbort?.abort();
            }
        },
    };
}
