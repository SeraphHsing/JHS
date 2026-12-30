// @ts-check

import { openOwnedDialog } from "../../core/dialog-shell.js";
import { isAbortError } from "../../core/jhs-error.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import {
    ACTOR_STRONG_MATCH_SCORE,
    isPathUnderPrefix,
    isUnderDefaultDownloadPath,
} from "../../core/one-one-five-actor-match.js";
import { redactSensitiveXmlTags } from "../../core/one-one-five-diagnostic-redact.js";
import { extractLocal115Code } from "../../core/one-one-five-organize-rules.js";
import { isPlainObject } from "../../core/serialized-data.js";
import { HOST_BUTTON_RESET_GUARD } from "../../core/theme.js";
import { open115FolderPicker } from "../../ui/detail/one115-folder-picker.js";
import {
    DEFAULT_MAIN_SETTINGS_URL,
    resolveMainSiteSettingsUrl,
} from "./quick-settings-popover.js";
import {
    extractStrictAncestorsFromTrail,
    promptCreateActorFolders,
    resolveStrictAncestorsForTarget,
} from "./smart-actor-create-dialog.js";
import {
    ensureScopedStyle,
    executeMoveWithVerify,
    formatSafeError,
    isAccountOrAuthError,
    resolveSourceFolderId,
} from "./template-organize-dialog.js";

export const ONE115_SMART_ACTOR_PREFS_KEY = "jhs_one115_smart_actor_prefs_v1";
export const ONE115_SMART_ACTOR_PREFS_VERSION = 1;
export const ACTOR_WEAK_MATCH_SCORE = 70;
export const ONE115_WEB_SMART_ARCHIVE_STYLE_ID = "jhs-115-web-smart-archive-style";

const MULTI_ACTOR_POLICIES = Object.freeze(["first", "skip", "manual"]);
const UNMATCHED_POLICIES = Object.freeze(["pending", "skip"]);

const DEFAULT_PREFS = Object.freeze({
    version: ONE115_SMART_ACTOR_PREFS_VERSION,
    multiActorPolicy: "first",
    unmatchedPolicy: "pending",
    targetDirPath: "",
    targetFolderId: "",
});

export const ONE115_WEB_SMART_ARCHIVE_STYLES = `
.jhs-115-sarch {
    display: flex;
    flex-direction: column;
    gap: var(--jhs-space-3);
    padding: var(--jhs-space-3) var(--jhs-space-4);
    background: var(--jhs-surface);
    color: var(--jhs-text);
    font-family: var(--jhs-font);
    font-size: var(--jhs-font-size-sm);
    line-height: var(--jhs-line-height-ui);
    box-sizing: border-box;
    min-width: 0;
}
.jhs-115-sarch__banners {
    display: flex;
    flex-direction: column;
    gap: var(--jhs-space-2);
}
.jhs-115-sarch__banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-2) var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface-2);
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-sarch__banner--warning {
    background: var(--jhs-warning-tint);
    border-color: var(--jhs-warning);
    color: var(--jhs-warning-text);
}
.jhs-115-sarch__banner--error {
    background: var(--jhs-danger-tint);
    border-color: var(--jhs-danger);
    color: var(--jhs-danger-text);
}
.jhs-115-sarch__banner--info {
    background: var(--jhs-accent-tint);
    border-color: var(--jhs-accent);
    color: var(--jhs-accent-text);
}
.jhs-115-sarch__banner-text {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
}
.jhs-115-sarch__prefs {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-2) var(--jhs-space-3);
    padding: var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface-2);
}
.jhs-115-sarch__field {
    display: inline-flex;
    align-items: center;
    gap: var(--jhs-space-1);
    min-height: var(--jhs-control-height-sm);
}
.jhs-115-sarch select {
    box-sizing: border-box;
    min-width: 112px;
    min-height: var(--jhs-control-height-sm);
    padding: 0 28px 0 var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
    color: var(--jhs-text);
    font-family: var(--jhs-font);
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-sarch__dir-value {
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    max-width: 240px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.jhs-115-sarch__table-wrap {
    overflow: auto;
    max-height: 360px;
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
}
.jhs-115-sarch__table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-sarch__table th,
.jhs-115-sarch__table td {
    padding: var(--jhs-space-2);
    border-bottom: 1px solid var(--jhs-border);
    text-align: left;
    vertical-align: top;
}
.jhs-115-sarch__table th {
    background: var(--jhs-surface-2);
    color: var(--jhs-text-muted);
    font-weight: var(--jhs-font-weight-semibold);
    white-space: nowrap;
}
.jhs-115-sarch__code {
    white-space: nowrap;
}
.jhs-115-sarch__target-cell {
    min-width: 180px;
}
.jhs-115-sarch__target-text {
    display: block;
    overflow-wrap: anywhere;
}
.jhs-115-sarch__target-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-1) var(--jhs-space-2);
    margin-top: var(--jhs-space-1);
}
.jhs-115-sarch__tier {
    display: inline-flex;
    align-items: center;
    padding: var(--jhs-space-half) var(--jhs-space-2);
    border-radius: var(--jhs-radius-pill);
    font-size: var(--jhs-font-size-xs);
    white-space: nowrap;
}
.jhs-115-sarch__tier--strong {
    background: var(--jhs-success-tint);
    color: var(--jhs-success-text);
}
.jhs-115-sarch__tier--weak {
    background: var(--jhs-warning-tint);
    color: var(--jhs-warning-text);
}
.jhs-115-sarch__tier--unmatched {
    background: var(--jhs-surface-2);
    color: var(--jhs-text-muted);
}
.jhs-115-sarch__status {
    min-height: 1.4em;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    overflow-wrap: anywhere;
}
.jhs-115-sarch__status--error {
    color: var(--jhs-danger-text);
}
.jhs-115-sarch__footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: var(--jhs-space-2);
}
:where(.jhs-115-sarch) .jhs-btn${HOST_BUTTON_RESET_GUARD} {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: var(--jhs-control-height-sm);
    padding: 0 var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
    color: var(--jhs-text);
    font-family: var(--jhs-font);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-tight);
    cursor: pointer;
    white-space: nowrap;
}
:where(.jhs-115-sarch) .jhs-btn:hover${HOST_BUTTON_RESET_GUARD} {
    border-color: var(--jhs-accent);
    background: var(--jhs-surface-2);
    color: var(--jhs-accent);
}
:where(.jhs-115-sarch) .jhs-btn--primary${HOST_BUTTON_RESET_GUARD} {
    border-color: var(--jhs-accent);
    background: var(--jhs-accent);
    color: var(--jhs-accent-text-on);
}
:where(.jhs-115-sarch) .jhs-btn--primary:hover${HOST_BUTTON_RESET_GUARD} {
    border-color: var(--jhs-accent-hover);
    background: var(--jhs-accent-hover);
    color: var(--jhs-accent-text-on);
}
:where(.jhs-115-sarch) .jhs-btn--sm${HOST_BUTTON_RESET_GUARD} {
    padding: 0 var(--jhs-space-2);
}
:where(.jhs-115-sarch) .jhs-btn:is(:disabled,[aria-disabled="true"])${HOST_BUTTON_RESET_GUARD} {
    border-color: var(--jhs-border);
    background-color: var(--jhs-disabled-bg);
    color: var(--jhs-disabled-text);
    cursor: not-allowed;
    opacity: 1;
    box-shadow: none;
    filter: none;
    transform: none;
}
@media (max-width: 767px) {
    :where(.jhs-115-sarch) .jhs-btn${HOST_BUTTON_RESET_GUARD},
    .jhs-115-sarch select,
    .jhs-115-sarch__field {
        min-height: var(--jhs-touch-target);
    }
}
`;

/** @typedef {"strong" | "weak" | "unmatched"} ActorMatchTier */

/**
 * Normalize legacy `"custom"` unmatched policy seamlessly into `"pending"`.
 * @param {unknown} raw
 * @param {string} [fallback]
 * @returns {string}
 */
function normalizeUnmatchedPolicy(raw, fallback = DEFAULT_PREFS.unmatchedPolicy) {
    const val = String(raw ?? "");
    if (val === "custom") return "pending";
    return UNMATCHED_POLICIES.includes(val) ? val : fallback;
}

/** @param {unknown} value @returns {string} */
function canonicalizeDigitId(value) {
    if (typeof value === "number") {
        if (!Number.isSafeInteger(value) || value < 0) return "";
        return String(value);
    }
    if (typeof value !== "string") return "";
    const raw = value.trim();
    if (!/^\d+$/.test(raw)) return "";
    return raw.replace(/^0+/, "") || "0";
}

/** @param {unknown} value @returns {string} */
function canonicalizePositiveId(value) {
    const id = canonicalizeDigitId(value);
    return id && id !== "0" ? id : "";
}

/** @param {{ path?: string } | null | undefined} meta @returns {boolean} */
function isMetaPathValid(meta) {
    return typeof meta?.path === "string" && meta.path.trim().startsWith("/");
}

/**
 * Normalize `offline.listDirectory` response (`{ path, breadcrumbs }`) into the same shape as `resolveFolderMeta`.
 * @param {any} dir
 * @param {string | number} folderId
 * @returns {{ path: string, ancestorIds: string[], hasValidBreadcrumbs: boolean }}
 */
function normalizeDirectoryMeta(dir, folderId) {
    const path = typeof dir?.path === "string" ? dir.path.trim() : "";
    const ancestors = extractStrictAncestorsFromTrail(dir?.breadcrumbs, folderId);
    return {
        path,
        ancestorIds: ancestors ?? [],
        hasValidBreadcrumbs: ancestors !== null,
    };
}

/** @param {any} row @returns {boolean} */
function isMultiActorRow(row) {
    return Array.isArray(row?.actors) && row.actors.length > 1;
}

/**
 * Whether an unmatched row qualifies for batch actor folder creation confirmation.
 * @param {any} row
 * @param {{ multiActorPolicy: string, unmatchedPolicy: string, targetDirPath: string, targetFolderId: string }} prefs
 * @returns {boolean}
 */
function isCreatableUnmatchedRow(row, prefs) {
    return row.tier === "unmatched"
        && Array.isArray(row.actors)
        && row.actors.length > 0
        && !row.manualOverride
        && !(row.actors.length > 1 && prefs.multiActorPolicy === "skip");
}

/**
 * @param {any} row
 * @param {{ multiActorPolicy: string, unmatchedPolicy: string, targetDirPath: string, targetFolderId: string }} prefs
 * @returns {boolean}
 */
function isStrongDefaultChecked(row, prefs) {
    return row.tier === "strong"
        && Boolean(row.targetFolderId)
        && !(isMultiActorRow(row) && (prefs.multiActorPolicy === "skip" || prefs.multiActorPolicy === "manual"));
}

/**
 * @param {any} row
 * @param {{ multiActorPolicy: string, unmatchedPolicy: string, targetDirPath: string, targetFolderId: string }} prefs
 * @returns {boolean}
 */
function isDefaultCheckedRow(row, prefs) {
    return isStrongDefaultChecked(row, prefs) || isCreatableUnmatchedRow(row, prefs);
}

/**
 * Compute status label using the exact 7-branch precedence table.
 * @param {any} row
 * @param {{ multiActorPolicy: string, unmatchedPolicy: string, targetDirPath: string, targetFolderId: string }} prefs
 * @returns {string}
 */
function computeRowStatusText(row, prefs) {
    if (row.tier === "strong") {
        if (isMultiActorRow(row) && prefs.multiActorPolicy === "skip") {
            return row.targetFolderId ? "多演员默认跳过，可勾选归档" : "多演员默认跳过";
        }
        if (isMultiActorRow(row) && prefs.multiActorPolicy === "manual") {
            return "多演员待人工勾选";
        }
        return row.targetFolderId ? "待归档" : "跳过（无目标目录）";
    }
    if (row.tier === "weak") {
        return "弱匹配，建议人工核对";
    }
    if (row.tier === "unmatched" && row.manualOverride && row.targetFolderId) {
        return "已手选目标目录，可勾选归档";
    }
    if (row.tier === "unmatched" && isCreatableUnmatchedRow(row, prefs)) {
        if (row.checked) {
            if (prefs.unmatchedPolicy === "skip") {
                return "未匹配（默认勾选），开始归档时询问新建或跳过";
            }
            if (row.targetFolderId) {
                return "未匹配（默认勾选），开始归档时询问新建或改走未匹配";
            }
            return "未匹配（默认勾选），开始归档时询问新建演员目录";
        }
        if (prefs.unmatchedPolicy === "skip") {
            return "未匹配（未勾选），勾选后开始归档时询问新建或跳过";
        }
        if (row.targetFolderId) {
            return "未匹配（未勾选），勾选后开始归档时询问新建或改走未匹配";
        }
        return "未匹配（未勾选），勾选后开始归档时询问新建演员目录";
    }
    if (row.tier === "unmatched" && Array.isArray(row.actors) && row.actors.length > 1 && prefs.multiActorPolicy === "skip") {
        return row.targetFolderId ? "多演员默认跳过，可勾选移至指定目录" : "多演员默认跳过";
    }
    if (row.tier === "unmatched" && prefs.unmatchedPolicy === "skip") {
        return "按策略跳过（无演员）";
    }
    return row.targetFolderId ? "未匹配，可勾选移至指定目录" : "未匹配（无演员且未指定目录）";
}

/**
 * Parse and validate `jhs_one115_smart_actor_prefs_v1` fail-closed.
 * @param {unknown} raw
 */
function parsePrefsRecord(raw) {
    if (raw == null) {
        return { status: /** @type {const} */ ("empty"), readonlyLocked: false, prefs: { ...DEFAULT_PREFS } };
    }
    let parsed = raw;
    if (typeof raw === "string") {
        try {
            parsed = JSON.parse(raw);
        } catch {
            return { status: /** @type {const} */ ("locked"), readonlyLocked: true, prefs: { ...DEFAULT_PREFS } };
        }
    }
    if (!isPlainObject(parsed)) {
        return { status: /** @type {const} */ ("locked"), readonlyLocked: true, prefs: { ...DEFAULT_PREFS } };
    }
    if (!Number.isSafeInteger(parsed.version) || parsed.version !== ONE115_SMART_ACTOR_PREFS_VERSION) {
        return { status: /** @type {const} */ ("locked"), readonlyLocked: true, prefs: { ...DEFAULT_PREFS } };
    }
    const multiActorPolicy = MULTI_ACTOR_POLICIES.includes(String(parsed.multiActorPolicy))
        ? String(parsed.multiActorPolicy)
        : DEFAULT_PREFS.multiActorPolicy;
    const unmatchedPolicy = normalizeUnmatchedPolicy(parsed.unmatchedPolicy, DEFAULT_PREFS.unmatchedPolicy);
    const targetDirPath = typeof parsed.targetDirPath === "string" ? parsed.targetDirPath.trim() : "";
    const targetFolderId = /^\d+$/.test(String(parsed.targetFolderId ?? "").trim())
        ? String(parsed.targetFolderId).trim()
        : "";
    return {
        status: /** @type {const} */ ("ok"),
        readonlyLocked: false,
        prefs: {
            version: ONE115_SMART_ACTOR_PREFS_VERSION,
            multiActorPolicy,
            unmatchedPolicy,
            targetDirPath,
            targetFolderId,
        },
    };
}

/**
 * Read smart actor archive preferences with fail-closed lock on future/corrupt schema.
 * @param {any} storage
 */
export function readSmartActorPrefs(storage) {
    if (!storage || typeof storage.getValue !== "function") {
        return { prefs: { ...DEFAULT_PREFS }, readonlyLocked: false };
    }
    const raw = storage.getValue(ONE115_SMART_ACTOR_PREFS_KEY, null);
    const state = parsePrefsRecord(raw);
    return { prefs: state.prefs, readonlyLocked: state.readonlyLocked };
}

/**
 * Persist whitelisted smart actor archive preferences only; refuses to overwrite locked/corrupt records.
 * Explicitly strips any forbidden fields (`fileId`, `videoId`, `pickCode`, filenames, URLs, cookies).
 * @param {any} storage
 * @param {Record<string, any>} partial
 */
export function writeSmartActorPrefs(storage, partial) {
    if (!storage || typeof storage.getValue !== "function" || typeof storage.setValue !== "function") {
        return { ok: false, reason: /** @type {const} */ ("missing-storage") };
    }
    const current = parsePrefsRecord(storage.getValue(ONE115_SMART_ACTOR_PREFS_KEY, null));
    if (current.readonlyLocked) {
        return { ok: false, reason: /** @type {const} */ ("readonly-locked") };
    }
    const input = isPlainObject(partial) ? partial : {};
    const rawTargetId = input.targetFolderId;
    const targetFolderId = rawTargetId === undefined || rawTargetId === null
        ? current.prefs.targetFolderId
        : (typeof rawTargetId === "string" || typeof rawTargetId === "number"
            ? (String(rawTargetId).trim() === ""
                ? ""
                : (/^\d+$/.test(String(rawTargetId).trim()) ? String(rawTargetId).trim() : current.prefs.targetFolderId))
            : current.prefs.targetFolderId);
    const next = {
        version: ONE115_SMART_ACTOR_PREFS_VERSION,
        multiActorPolicy: MULTI_ACTOR_POLICIES.includes(String(input.multiActorPolicy))
            ? String(input.multiActorPolicy)
            : current.prefs.multiActorPolicy,
        unmatchedPolicy: normalizeUnmatchedPolicy(input.unmatchedPolicy, current.prefs.unmatchedPolicy),
        targetDirPath: typeof input.targetDirPath === "string"
            ? input.targetDirPath.trim()
            : current.prefs.targetDirPath,
        targetFolderId,
    };
    storage.setValue(ONE115_SMART_ACTOR_PREFS_KEY, next);
    return { ok: true, prefs: next };
}

/**
 * Classify actor folder match result into strong (>=88), weak (>=70 && <88), or unmatched (<70).
 * @param {any} matchResult
 * @returns {ActorMatchTier}
 */
export function classifyActorMatchTier(matchResult) {
    const candidates = Array.isArray(matchResult?.candidates) ? matchResult.candidates : [];
    const topScore = Number(candidates[0]?.score ?? 0);
    if (topScore >= ACTOR_STRONG_MATCH_SCORE) return "strong";
    if (topScore >= ACTOR_WEAK_MATCH_SCORE) return "weak";
    return "unmatched";
}

/**
 * Inject smart actor archive dialog styles idempotently (supports `styles.register` or ref-counted fallback).
 * @param {Document | null | undefined} doc
 * @param {any} [stylesOrScope]
 * @param {LifecycleScope | null} [maybeScope]
 */
export function ensureOne115SmartArchiveStyles(doc, stylesOrScope = null, maybeScope = null) {
    return ensureScopedStyle(doc, ONE115_WEB_SMART_ARCHIVE_STYLE_ID, ONE115_WEB_SMART_ARCHIVE_STYLES, stylesOrScope, maybeScope);
}

/**
 * Recompute derived target folder, ancestor chain, checkbox default, and status label from current prefs.
 * @param {any[]} rows
 * @param {{ multiActorPolicy: string, unmatchedPolicy: string, targetDirPath: string, targetFolderId: string }} prefs
 * @param {{ resetChecked?: boolean, targetDirAncestorIds?: string[] | null }} [options]
 */
export function applyPrefsToRows(rows, prefs, options = {}) {
    const resetChecked = options.resetChecked !== false;
    const hasOverrideAncestors = Object.prototype.hasOwnProperty.call(options, "targetDirAncestorIds");
    const nextAncestors = hasOverrideAncestors
        ? (Array.isArray(options.targetDirAncestorIds) ? options.targetDirAncestorIds : null)
        : null;
    for (const row of rows) {
        if (row.manualOverride === true) {
            if (resetChecked) row.checked = Boolean(row.checked && row.targetFolderId);
            continue;
        }
        if (row.tier === "unmatched") {
            const useCustom = (prefs.unmatchedPolicy === "pending" || prefs.unmatchedPolicy === "custom")
                && Boolean(prefs.targetFolderId);
            row.targetFolderId = useCustom ? prefs.targetFolderId : "";
            row.targetPath = useCustom ? (prefs.targetDirPath || prefs.targetFolderId) : "未指定";
            if (!useCustom) {
                row.targetAncestorIds = [];
            } else if (hasOverrideAncestors) {
                row.targetAncestorIds = Array.isArray(nextAncestors) ? [...nextAncestors] : null;
            } else if (!Array.isArray(row.targetAncestorIds)) {
                row.targetAncestorIds = null;
            }
        }
        if (resetChecked) {
            row.checked = isDefaultCheckedRow(row, prefs);
        } else if (!row.targetFolderId && !isCreatableUnmatchedRow(row, prefs)) {
            row.checked = false;
        }
        row.statusText = computeRowStatusText(row, prefs);
    }
    return rows;
}

/** @param {ActorMatchTier} tier @returns {string} */
function tierLabel(tier) {
    if (tier === "strong") return "强匹配";
    if (tier === "weak") return "弱匹配（待核对）";
    return "未匹配";
}

/**
 * Open the smart actor archive dialog with per-row controls, root verification, batch folder creation, and abort guard.
 * @param {{
 *   document: Document,
 *   offline: any,
 *   actorFolders: any,
 *   storage?: any,
 *   metaResolver?: ((code: string, item: any) => Promise<{ actors?: string[] } | null>) | null,
 *   folderPins?: any,
 *   openFolderPicker?: typeof open115FolderPicker,
 *   items?: readonly any[],
 *   accountId?: string,
 *   currentFolderId?: string,
 *   actorMatchEnabled?: boolean,
 *   defaultDownloadFolderId?: string,
 *   rootPath?: string,
 *   aliasesText?: string,
 *   openInTab?: ((url: string, opts?: any) => any) | null,
 *   mainSiteUrl?: string,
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
export async function open115SmartActorArchiveDialog(options) {
    const {
        document,
        offline,
        actorFolders,
        storage = null,
        metaResolver = null,
        folderPins = null,
        openFolderPicker = open115FolderPicker,
        items = [],
        accountId = "",
        currentFolderId = "0",
        actorMatchEnabled = true,
        defaultDownloadFolderId = "",
        rootPath = "",
        aliasesText = "",
        openInTab = null,
        mainSiteUrl = DEFAULT_MAIN_SETTINGS_URL,
        dialog = null,
        ui = null,
        styles = null,
        jquery = null,
        sleep,
        scope: parentScope = null,
        trigger = null,
        onComplete = null,
    } = options;

    const dialogScope = new LifecycleScope("one115-smart-actor-archive-dialog");
    ensureOne115SmartArchiveStyles(document, styles, dialogScope);

    const prefState = readSmartActorPrefs(storage);
    let prefs = { ...prefState.prefs };
    const prefsLocked = prefState.readonlyLocked;
    const normalizedDownloadFolderId = String(defaultDownloadFolderId ?? "").trim();
    const trimmedRootPath = String(rootPath ?? "").trim();
    /** @type {string[] | null} */
    let targetDirAncestorIds = null;
    let running = false;
    let matchFatalError = false;
    let rootMissing = false;
    let rootInvalid = false;
    let rootUnverified = false;
    let hasTruncatedMatch = false;
    let hasPathUnverified = false;
    let filteredOutTotal = 0;
    /** @type {{ path: string, ancestorIds: string[], hasValidBreadcrumbs: boolean } | null} */
    let dlMeta = null;
    /** @type {{ folderId: string, path: string, strictAncestorIds: string[] } | null} */
    let defaultParent = null;
    /** @type {string[]} */
    const matchWarnings = [];
    /** @type {AbortController | null} */
    let activeAbort = null;
    /** @type {any[]} */
    let planRows = [];
    /** @type {any[]} */
    let lastFailedRows = [];
    /** @type {number | undefined} */
    let layerId;
    let closed = false;

    /** @param {unknown} error @returns {boolean} */
    const isStopError = (error) => (
        Boolean(isAccountOrAuthError(error))
        || isAbortError(error)
        || dialogScope.signal.aborted
        || dialogScope.disposed
    );

    /**
     * Read folder metadata preferring `actorFolders.resolveFolderMeta`, falling back to `offline.listDirectory`.
     * @param {string} folderId
     * @returns {Promise<{ path: string, ancestorIds: string[], hasValidBreadcrumbs: boolean } | null>}
     */
    const readFolderMeta = async (folderId) => {
        try {
            if (actorFolders && typeof actorFolders.resolveFolderMeta === "function") {
                const meta = await actorFolders.resolveFolderMeta(folderId, {
                    accountId,
                    scope: dialogScope,
                });
                if (!meta || typeof meta !== "object") return null;
                return {
                    path: typeof meta.path === "string" ? meta.path.trim() : "",
                    ancestorIds: Array.isArray(meta.ancestorIds) ? [...meta.ancestorIds] : [],
                    hasValidBreadcrumbs: meta.hasValidBreadcrumbs === true,
                };
            }
            if (offline && typeof offline.listDirectory === "function") {
                const dir = await offline.listDirectory("one115", folderId, {
                    offset: 0,
                    limit: 1,
                    scope: dialogScope,
                });
                return normalizeDirectoryMeta(dir, folderId);
            }
            return null;
        } catch (error) {
            if (isStopError(error)) throw error;
            return null;
        }
    };

    const evaluateRootFolder = async () => {
        const nextDlMeta = normalizedDownloadFolderId !== ""
            ? await readFolderMeta(normalizedDownloadFolderId)
            : null;
        if (!trimmedRootPath) {
            return {
                dlMeta: nextDlMeta,
                rootMissing: false,
                rootInvalid: false,
                rootUnverified: false,
                defaultParent: null,
            };
        }
        if (typeof offline?.ensureFolderPath !== "function") {
            return {
                dlMeta: nextDlMeta,
                rootMissing: false,
                rootInvalid: false,
                rootUnverified: true,
                defaultParent: null,
            };
        }
        let ensureRes = null;
        try {
            ensureRes = await offline.ensureFolderPath("one115", trimmedRootPath, {
                create: false,
                expectedAccountId: accountId,
                scope: dialogScope,
            });
        } catch (error) {
            if (isStopError(error)) throw error;
            return {
                dlMeta: nextDlMeta,
                rootMissing: false,
                rootInvalid: false,
                rootUnverified: true,
                defaultParent: null,
            };
        }
        const rootFolderId = String(ensureRes?.folderId ?? "").trim();
        const resolvedRootPath = String(ensureRes?.path ?? "").trim();
        const isMissing = !ensureRes?.exists || !rootFolderId;
        if (isMissing) {
            return {
                dlMeta: nextDlMeta,
                rootMissing: true,
                rootInvalid: false,
                rootUnverified: false,
                defaultParent: null,
            };
        }
        const rootMeta = await readFolderMeta(rootFolderId);
        const effectiveRootPath = isMetaPathValid(rootMeta) ? String(rootMeta?.path ?? "").trim() : resolvedRootPath;
        const rootCanonicalId = canonicalizePositiveId(rootFolderId);
        const dlCanonicalId = canonicalizePositiveId(normalizedDownloadFolderId);
        const rootAncestors = Array.isArray(rootMeta?.ancestorIds)
            ? rootMeta.ancestorIds.map((id) => canonicalizeDigitId(id)).filter(Boolean)
            : [];
        const effectivePathValid = isMetaPathValid({ path: effectiveRootPath });
        const resolvedPathValid = isMetaPathValid({ path: resolvedRootPath });
        const isInvalid = (effectivePathValid && isUnderDefaultDownloadPath(effectiveRootPath))
            || (resolvedPathValid && isUnderDefaultDownloadPath(resolvedRootPath))
            || (dlCanonicalId !== "" && rootCanonicalId !== "" && rootCanonicalId === dlCanonicalId)
            || (dlCanonicalId !== "" && rootAncestors.includes(dlCanonicalId))
            || (effectivePathValid && isMetaPathValid(nextDlMeta) && isPathUnderPrefix(effectiveRootPath, nextDlMeta?.path ?? ""));
        const isUnverified = !isInvalid && (
            !isMetaPathValid(rootMeta)
            || !rootMeta?.hasValidBreadcrumbs
            || (normalizedDownloadFolderId !== "" && !isMetaPathValid(nextDlMeta))
        );
        const nextDefaultParent = !isInvalid && !isUnverified && rootMeta
            ? {
                folderId: rootFolderId,
                path: effectiveRootPath,
                strictAncestorIds: [...rootMeta.ancestorIds],
            }
            : null;
        return {
            dlMeta: nextDlMeta,
            rootMissing: false,
            rootInvalid: isInvalid,
            rootUnverified: isUnverified,
            defaultParent: nextDefaultParent,
        };
    };

    const buildRows = async () => {
        const rootState = await evaluateRootFolder();
        dlMeta = rootState.dlMeta;
        rootMissing = rootState.rootMissing;
        rootInvalid = rootState.rootInvalid;
        rootUnverified = rootState.rootUnverified;
        defaultParent = rootState.defaultParent;

        /** @type {any[]} */
        const built = [];
        for (const item of items) {
            const itemId = String(item?.id ?? (item?.isFolder ? item.folderId : item?.fileId) ?? "").trim();
            const name = String(item?.name ?? "");
            const sourceFolderId = resolveSourceFolderId(item, currentFolderId);
            const code = String(item?.code || extractLocal115Code(name) || "").trim();
            /** @type {string[]} */
            let actors = Array.isArray(item?.actors)
                ? item.actors.filter(Boolean).map(String)
                : (Array.isArray(item?.meta?.actors) ? item.meta.actors.filter(Boolean).map(String) : []);
            if (!actors.length && code && typeof metaResolver === "function") {
                try {
                    const meta = await metaResolver(code, item);
                    if (Array.isArray(meta?.actors)) {
                        actors = meta.actors.filter(Boolean).map(String);
                    }
                } catch (error) {
                    const stopKind = isAccountOrAuthError(error);
                    if (stopKind) throw error;
                }
            }
            let matchResult = null;
            if (actors.length > 0 && actorFolders && typeof actorFolders.matchActors === "function") {
                matchResult = await actorFolders.matchActors(actors, {
                    accountId,
                    scope: dialogScope,
                    ...(trimmedRootPath ? { rootPath: trimmedRootPath } : {}),
                    ...(aliasesText ? { aliasesText } : {}),
                    defaultDownloadFolderId: normalizedDownloadFolderId,
                    excludeFolderIds: [...(item?.isFolder && itemId ? [itemId] : []), sourceFolderId].filter(Boolean),
                    excludeSubtreeRootIds: item?.isFolder && itemId ? [itemId] : [],
                    excludeCodeFolders: true,
                    strictExclude: true,
                    useWikiAliases: true,
                });
                if (matchResult?.status === "root-missing") {
                    rootMissing = true;
                    defaultParent = null;
                } else if (matchResult?.status === "root-invalid") {
                    rootInvalid = true;
                    defaultParent = null;
                } else if (matchResult?.status === "error" || matchResult?.status === "circuit-open") {
                    const errText = formatSafeError(matchResult.error, "演员目录匹配失败");
                    matchWarnings.push(errText);
                    if (/账号|切换|登录|AUTH|LOGIN/i.test(errText)) {
                        matchFatalError = true;
                    }
                }
                if (matchResult?.status === "truncated" || matchResult?.truncated === true) {
                    hasTruncatedMatch = true;
                }
                if (matchResult?.pathUnverified === true) {
                    hasPathUnverified = true;
                }
                const rawTotal = matchResult?.filteredOut?.total;
                if (typeof rawTotal === "number" && Number.isSafeInteger(rawTotal) && rawTotal > 0) {
                    filteredOutTotal += rawTotal;
                }
            }
            const candidates = Array.isArray(matchResult?.candidates) ? matchResult.candidates : [];
            const tier = classifyActorMatchTier(matchResult);
            const topCandidate = candidates[0] ?? null;
            const isMultiActor = actors.length > 1;
            const targetFolderId = tier !== "unmatched" && topCandidate
                ? String(topCandidate.folderId ?? topCandidate.cid ?? "").trim()
                : "";
            const targetPath = tier !== "unmatched" && topCandidate
                ? String(topCandidate.path ?? topCandidate.name ?? targetFolderId)
                : "未指定";
            const targetAncestorIds = tier !== "unmatched" && topCandidate
                ? (Array.isArray(topCandidate.ancestorIds) ? [...topCandidate.ancestorIds] : null)
                : [];

            built.push({
                item,
                itemId,
                name,
                code,
                actors,
                isMultiActor,
                sourceFolderId,
                tier,
                score: Number(topCandidate?.score ?? 0),
                matchedActor: tier !== "unmatched" ? String(matchResult?.matchedActor ?? topCandidate?.name ?? "") : "",
                candidates,
                targetFolderId,
                targetPath,
                targetAncestorIds,
                manualOverride: false,
                checked: false,
                statusText: "",
            });
        }
        return applyPrefsToRows(built, prefs, { resetChecked: true, targetDirAncestorIds });
    };

    const getFolderItemIds = () => planRows
        .filter((row) => Boolean(row.item?.isFolder) && row.itemId)
        .map((row) => row.itemId);

    const root = document.createElement("div");
    root.className = "jhs-115-sarch jhs-ui";

    const bannersEl = document.createElement("div");
    bannersEl.className = "jhs-115-sarch__banners";
    bannersEl.hidden = true;

    const prefsBar = document.createElement("div");
    prefsBar.className = "jhs-115-sarch__prefs";

    const multiField = document.createElement("label");
    multiField.className = "jhs-115-sarch__field";
    const multiText = document.createElement("span");
    multiText.textContent = "多演员：";
    const multiSelect = document.createElement("select");
    multiSelect.setAttribute("data-jhs-archive-multi-policy", "true");
    multiSelect.disabled = prefsLocked;
    for (const [value, text] of [["first", "取主演员"], ["manual", "人工勾选"], ["skip", "默认跳过"]]) {
        const opt = document.createElement("option");
        opt.value = value;
        opt.textContent = text;
        if (prefs.multiActorPolicy === value) opt.selected = true;
        multiSelect.append(opt);
    }
    multiField.append(multiText, multiSelect);

    const unmatchedField = document.createElement("label");
    unmatchedField.className = "jhs-115-sarch__field";
    const unmatchedText = document.createElement("span");
    unmatchedText.textContent = "未匹配：";
    const unmatchedSelect = document.createElement("select");
    unmatchedSelect.setAttribute("data-jhs-archive-unmatched-policy", "true");
    unmatchedSelect.disabled = prefsLocked;
    for (const [value, text] of [["pending", "移至指定目录"], ["skip", "跳过"]]) {
        const opt = document.createElement("option");
        opt.value = value;
        opt.textContent = text;
        if (prefs.unmatchedPolicy === value) opt.selected = true;
        unmatchedSelect.append(opt);
    }
    unmatchedField.append(unmatchedText, unmatchedSelect);

    const dirField = document.createElement("div");
    dirField.className = "jhs-115-sarch__field";
    const dirValue = document.createElement("span");
    dirValue.className = "jhs-115-sarch__dir-value";
    dirValue.textContent = prefs.targetDirPath || (prefs.targetFolderId ? `目录 ${prefs.targetFolderId}` : "未选择目录");
    const pickDirBtn = document.createElement("button");
    pickDirBtn.type = "button";
    pickDirBtn.className = "jhs-btn";
    pickDirBtn.setAttribute("data-jhs-archive-pick-dir", "true");
    pickDirBtn.textContent = "选择…";
    dirField.append(dirValue, pickDirBtn);

    prefsBar.append(multiField, unmatchedField, dirField);

    const tableWrap = document.createElement("div");
    tableWrap.className = "jhs-115-sarch__table-wrap";
    const table = document.createElement("table");
    table.className = "jhs-115-sarch__table";
    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    for (const text of ["执行", "条目名称", "番号", "匹配分级", "演员 / 目标", "状态"]) {
        const th = document.createElement("th");
        th.textContent = text;
        headRow.append(th);
    }
    thead.append(headRow);
    const tbody = document.createElement("tbody");
    table.append(thead, tbody);
    tableWrap.append(table);

    const statusEl = document.createElement("div");
    statusEl.className = "jhs-115-sarch__status";
    if (prefsLocked) {
        statusEl.textContent = "检测到更高版本或损坏的归档偏好记录，已锁定为只读且不覆写原数据";
        statusEl.classList.add("jhs-115-sarch__status--error");
    }

    const footer = document.createElement("div");
    footer.className = "jhs-115-sarch__footer";
    const abortBtn = document.createElement("button");
    abortBtn.type = "button";
    abortBtn.className = "jhs-btn";
    abortBtn.textContent = "中止";
    abortBtn.hidden = true;
    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "jhs-btn";
    retryBtn.setAttribute("data-jhs-archive-retry", "true");
    retryBtn.textContent = "重试未完成项";
    retryBtn.hidden = true;
    const runBtn = document.createElement("button");
    runBtn.type = "button";
    runBtn.className = "jhs-btn jhs-btn--primary";
    runBtn.setAttribute("data-jhs-archive-run", "true");
    runBtn.textContent = "开始归档";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "jhs-btn";
    closeBtn.textContent = "关闭";
    footer.append(abortBtn, retryBtn, runBtn, closeBtn);

    root.append(bannersEl, prefsBar, tableWrap, statusEl, footer);

    /** @param {string} message @param {boolean} [isError] */
    const setStatus = (message, isError = false) => {
        statusEl.textContent = redactSensitiveXmlTags(message);
        statusEl.classList.toggle("jhs-115-sarch__status--error", isError);
    };

    const openMainSiteSettings = () => {
        const safeUrl = resolveMainSiteSettingsUrl(mainSiteUrl);
        if (typeof openInTab === "function") {
            openInTab(safeUrl, { active: true, insert: true });
            return;
        }
        const win = document.defaultView;
        if (win && typeof win.open === "function") {
            win.open(safeUrl, "_blank", "noopener,noreferrer");
        }
    };

    /**
     * @param {"warning" | "error" | "info"} tone
     * @param {string} message
     * @param {{ label: string, attr: string, onClick: () => void } | null} [action]
     */
    const appendBanner = (tone, message, action = null) => {
        const banner = document.createElement("div");
        banner.className = `jhs-115-sarch__banner jhs-115-sarch__banner--${tone}`;
        const text = document.createElement("span");
        text.className = "jhs-115-sarch__banner-text";
        text.textContent = message;
        banner.append(text);
        if (action) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "jhs-btn jhs-btn--sm";
            btn.setAttribute(action.attr, "true");
            btn.textContent = action.label;
            btn.addEventListener("click", action.onClick);
            banner.append(btn);
        }
        bannersEl.append(banner);
    };

    const renderBanners = () => {
        bannersEl.textContent = "";
        if (!actorMatchEnabled) {
            appendBanner(
                "warning",
                "主站「演员目录匹配」未开启，离线归档不会自动匹配演员目录，请前往主站设置开启。",
                { label: "前往主站设置", attr: "data-jhs-archive-open-settings", onClick: openMainSiteSettings },
            );
        }
        if (!trimmedRootPath) {
            appendBanner("warning", "未配置演员目录根路径，开始归档新建目录时需手动选择父目录。");
        } else if (rootMissing) {
            appendBanner("warning", "配置的演员目录根路径不存在，请在主站确认或开始归档时手动选择父目录。");
        } else if (rootInvalid) {
            appendBanner("error", "配置的演员目录根路径位于默认下载目录下或与其冲突，已禁用作为默认父目录，请重新设置。");
        }
        if (hasTruncatedMatch) {
            appendBanner("warning", "部分演员目录搜索结果已截断，建议人工核对或改选目标目录。");
        }
        if (hasPathUnverified || rootUnverified) {
            appendBanner("warning", "部分目录路径或祖先关系未能核验，已启用保守保护。");
        }
        if (filteredOutTotal > 0) {
            appendBanner("info", `已自动排除 ${filteredOutTotal} 个无关或受保护的候选目录。`);
        }
        const hasUnmatchedRows = planRows.some((row) => row.tier === "unmatched");
        if (prefs.unmatchedPolicy !== "skip" && !prefs.targetFolderId && hasUnmatchedRows) {
            appendBanner("warning", "未匹配策略为「移至指定目录」，但尚未选择目标目录，请选择目录或切换为跳过。");
        }
        bannersEl.hidden = bannersEl.childElementCount === 0;
    };

    const renderRows = () => {
        tbody.textContent = "";
        for (const row of planRows) {
            const tr = document.createElement("tr");
            tr.setAttribute("data-jhs-archive-row", row.itemId);

            const tdCheck = document.createElement("td");
            const tdStatus = document.createElement("td");
            tdStatus.textContent = row.statusText;
            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.checked = Boolean(row.checked);
            checkbox.disabled = running || (!row.targetFolderId && !isCreatableUnmatchedRow(row, prefs));
            checkbox.setAttribute("data-jhs-archive-check", row.itemId);
            checkbox.addEventListener("change", () => {
                row.checked = checkbox.checked;
                row.statusText = computeRowStatusText(row, prefs);
                tdStatus.textContent = row.statusText;
            });
            tdCheck.append(checkbox);

            const tdName = document.createElement("td");
            tdName.textContent = row.name;

            const tdCode = document.createElement("td");
            tdCode.className = "jhs-115-sarch__code";
            tdCode.textContent = row.code || "—";

            const tdTier = document.createElement("td");
            const badge = document.createElement("span");
            badge.className = `jhs-115-sarch__tier jhs-115-sarch__tier--${row.tier}`;
            badge.textContent = row.score ? `${tierLabel(row.tier)} (${row.score})` : tierLabel(row.tier);
            tdTier.append(badge);

            const tdTarget = document.createElement("td");
            tdTarget.className = "jhs-115-sarch__target-cell";
            const targetText = document.createElement("span");
            targetText.className = "jhs-115-sarch__target-text";
            targetText.textContent = row.matchedActor
                ? `${row.matchedActor} → ${row.targetPath}`
                : row.targetPath;
            tdTarget.append(targetText);

            const actions = document.createElement("div");
            actions.className = "jhs-115-sarch__target-actions";

            if (Array.isArray(row.candidates) && row.candidates.length > 1) {
                const candidateSelect = document.createElement("select");
                candidateSelect.setAttribute("data-jhs-archive-candidate", row.itemId);
                candidateSelect.disabled = running;
                for (const c of row.candidates) {
                    const cId = String(c?.folderId ?? c?.cid ?? "").trim();
                    const opt = document.createElement("option");
                    opt.value = cId;
                    opt.textContent = `${String(c?.name ?? cId)} (${Number(c?.score ?? 0)})`;
                    if (cId && cId === row.targetFolderId) opt.selected = true;
                    candidateSelect.append(opt);
                }
                candidateSelect.addEventListener("change", () => {
                    const picked = row.candidates.find((/** @type {any} */ c) => (
                        String(c?.folderId ?? c?.cid ?? "").trim() === candidateSelect.value
                    ));
                    if (!picked) return;
                    const nextId = String(picked.folderId ?? picked.cid ?? "").trim();
                    row.targetFolderId = nextId;
                    row.targetPath = String(picked.path ?? picked.name ?? nextId);
                    row.targetAncestorIds = Array.isArray(picked.ancestorIds) ? [...picked.ancestorIds] : null;
                    row.matchedActor = String(picked.name ?? "");
                    row.score = Number(picked.score ?? 0);
                    row.tier = classifyActorMatchTier({ candidates: [picked] });
                    row.manualOverride = true;
                    row.statusText = computeRowStatusText(row, prefs);
                    renderBanners();
                    renderRows();
                });
                actions.append(candidateSelect);
            }

            const pickBtn = document.createElement("button");
            pickBtn.type = "button";
            pickBtn.className = "jhs-btn jhs-btn--sm";
            pickBtn.setAttribute("data-jhs-archive-pick", row.itemId);
            pickBtn.textContent = "改选…";
            pickBtn.disabled = running;
            pickBtn.addEventListener("click", async () => {
                try {
                    const rowDisallowIds = [
                        ...(row.item?.isFolder && row.itemId ? [row.itemId] : []),
                        ...(normalizedDownloadFolderId ? [normalizedDownloadFolderId] : []),
                    ];
                    const picked = await openFolderPicker({
                        document,
                        dialog,
                        ui,
                        styles,
                        jquery,
                        offline,
                        folderPins,
                        accountId,
                        disallowIds: rowDisallowIds,
                        title: "改选归档目标目录",
                        scope: dialogScope,
                        trigger: pickBtn,
                    });
                    if (!picked) return;
                    const pickedId = String(picked.folderId || "").trim();
                    const pickedCanon = canonicalizeDigitId(pickedId);
                    const sourceCanon = canonicalizeDigitId(row.sourceFolderId);
                    if (pickedCanon && sourceCanon && pickedCanon === sourceCanon) {
                        setStatus("不能移入当前目录", true);
                        return;
                    }
                    const ancestors = await resolveStrictAncestorsForTarget(pickedId, {
                        offline,
                        scope: dialogScope,
                        trail: picked.trail,
                    });
                    if (ancestors === null) {
                        setStatus("无法核验所选目录祖先关系，已阻止变更", true);
                        return;
                    }
                    row.targetFolderId = pickedId;
                    row.targetPath = String(picked.path || picked.name || pickedId).trim();
                    row.targetAncestorIds = [...ancestors];
                    row.manualOverride = true;
                    row.checked = true;
                    row.statusText = computeRowStatusText(row, prefs);
                    renderBanners();
                    renderRows();
                } catch (error) {
                    setStatus(formatSafeError(error, "改选目标目录失败"), true);
                }
            });
            actions.append(pickBtn);

            if (row.targetFolderId) {
                const resetBtn = document.createElement("button");
                resetBtn.type = "button";
                resetBtn.className = "jhs-btn jhs-btn--sm";
                resetBtn.setAttribute("data-jhs-archive-reset", row.itemId);
                resetBtn.textContent = "回退未匹配";
                resetBtn.disabled = running;
                resetBtn.addEventListener("click", () => {
                    row.manualOverride = false;
                    row.tier = "unmatched";
                    row.score = 0;
                    row.matchedActor = "";
                    const useCustom = (prefs.unmatchedPolicy === "pending" || prefs.unmatchedPolicy === "custom")
                        && Boolean(prefs.targetFolderId);
                    row.targetFolderId = useCustom ? prefs.targetFolderId : "";
                    row.targetPath = useCustom ? (prefs.targetDirPath || prefs.targetFolderId) : "未指定";
                    row.targetAncestorIds = useCustom
                        ? (Array.isArray(targetDirAncestorIds) ? [...targetDirAncestorIds] : null)
                        : [];
                    row.checked = false;
                    row.statusText = computeRowStatusText(row, prefs);
                    renderBanners();
                    renderRows();
                });
                actions.append(resetBtn);
            }

            tdTarget.append(actions);

            tr.append(tdCheck, tdName, tdCode, tdTier, tdTarget, tdStatus);
            tbody.append(tr);
        }
    };

    /** @param {Record<string, any>} partial */
    const savePrefs = (partial) => {
        if (prefsLocked) {
            setStatus("归档偏好记录处于只读锁定状态，已跳过持久化", true);
            return;
        }
        const saved = writeSmartActorPrefs(storage, partial);
        if (saved.ok && saved.prefs) {
            prefs = saved.prefs;
        } else if (saved.reason === "readonly-locked") {
            setStatus("归档偏好记录处于只读锁定状态，已拒绝覆写", true);
        }
    };

    multiSelect.addEventListener("change", () => {
        prefs = { ...prefs, multiActorPolicy: multiSelect.value };
        savePrefs({ multiActorPolicy: multiSelect.value });
        applyPrefsToRows(planRows, prefs, { resetChecked: true, targetDirAncestorIds });
        renderBanners();
        renderRows();
    });

    unmatchedSelect.addEventListener("change", () => {
        prefs = { ...prefs, unmatchedPolicy: normalizeUnmatchedPolicy(unmatchedSelect.value) };
        savePrefs({ unmatchedPolicy: prefs.unmatchedPolicy });
        applyPrefsToRows(planRows, prefs, { resetChecked: true, targetDirAncestorIds });
        renderBanners();
        renderRows();
    });

    pickDirBtn.addEventListener("click", async () => {
        try {
            const topDisallowIds = [
                ...getFolderItemIds(),
                ...(normalizedDownloadFolderId ? [normalizedDownloadFolderId] : []),
            ];
            const picked = await openFolderPicker({
                document,
                dialog,
                ui,
                styles,
                jquery,
                offline,
                folderPins,
                accountId,
                disallowIds: topDisallowIds,
                title: "选择智能演员归档目标目录",
                scope: dialogScope,
                trigger: pickDirBtn,
            });
            if (!picked) return;
            const nextFolderId = String(picked.folderId || "").trim();
            const nextCanon = canonicalizeDigitId(nextFolderId);
            const currCanon = canonicalizeDigitId(currentFolderId);
            if (nextCanon && currCanon && nextCanon === currCanon) {
                setStatus("不能移入当前目录", true);
                return;
            }
            const ancestors = await resolveStrictAncestorsForTarget(nextFolderId, {
                offline,
                scope: dialogScope,
                trail: picked.trail,
            });
            if (ancestors === null) {
                setStatus("无法核验所选目录祖先关系，已拒绝保存", true);
                return;
            }
            const nextDirPath = String(picked.path || picked.name || "").trim();
            targetDirAncestorIds = [...ancestors];
            dirValue.textContent = nextDirPath || nextFolderId || "未选择目录";
            prefs = { ...prefs, targetFolderId: nextFolderId, targetDirPath: nextDirPath };
            savePrefs({ targetFolderId: nextFolderId, targetDirPath: nextDirPath });
            applyPrefsToRows(planRows, prefs, { resetChecked: false, targetDirAncestorIds });
            renderBanners();
            renderRows();
        } catch (error) {
            setStatus(formatSafeError(error, "选择目标目录失败"), true);
        }
    });

    /** @param {readonly any[]} targetRows */
    const executeRows = async (targetRows) => {
        if (running) {
            return { succeeded: [], failed: [], stoppedReason: /** @type {const} */ (""), stopMessage: "" };
        }
        running = true;
        activeAbort = new AbortController();
        runBtn.disabled = true;
        retryBtn.hidden = true;
        abortBtn.hidden = false;
        const rowErrorIds = new Set();
        /** @type {Map<string, any>} */
        const failedRowsMap = new Map();
        /** @type {any[]} */
        const preFailedEntries = [];
        lastFailedRows = [];
        let cancelledCreateMessage = "";

        renderRows();

        /** @type {Map<string, any>} */
        const rowById = new Map(planRows.map((row) => [row.itemId, row]));
        let result = {
            succeeded: /** @type {any[]} */ ([]),
            failed: /** @type {any[]} */ ([]),
            stoppedReason: /** @type {"" | "aborted" | "account-changed" | "auth-required"} */ (""),
            stopMessage: "",
        };

        try {
            const createRows = targetRows.filter((row) => row.checked && isCreatableUnmatchedRow(row, prefs));
            if (createRows.length > 0) {
                const entries = createRows.map((row) => ({
                    itemId: row.itemId,
                    item: row.item,
                    isFolder: Boolean(row.item?.isFolder),
                    actors: [...row.actors],
                    defaultActor: String(row.actors[0] ?? ""),
                    candidateActors: [...row.actors],
                    parentFolderId: defaultParent?.folderId ?? "",
                    parentPath: defaultParent?.path ?? "",
                    parentStrictAncestorIds: defaultParent ? [...defaultParent.strictAncestorIds] : null,
                }));
                const disallowFolderIds = [
                    ...getFolderItemIds(),
                    ...(normalizedDownloadFolderId ? [normalizedDownloadFolderId] : []),
                ];
                const createRes = await promptCreateActorFolders({
                    document,
                    dialog,
                    ui,
                    styles,
                    jquery,
                    offline,
                    folderPins,
                    openFolderPicker,
                    accountId,
                    entries,
                    multiActorPolicy: /** @type {"first" | "manual" | "skip"} */ (prefs.multiActorPolicy),
                    defaultParent,
                    defaultDownloadFolderId: normalizedDownloadFolderId,
                    defaultDownloadPath: dlMeta?.path ?? "",
                    disallowFolderIds,
                    scope: dialogScope,
                    trigger: runBtn,
                });
                if (createRes.cancelled) {
                    cancelledCreateMessage = "已取消新建演员目录，未执行归档";
                    return result;
                }
                let hasNewlyCreated = false;
                for (const row of createRows) {
                    if (createRes.resolvedByItemId.has(row.itemId)) {
                        const rec = /** @type {any} */ (createRes.resolvedByItemId.get(row.itemId));
                        row.targetFolderId = String(rec.folderId ?? "").trim();
                        row.targetPath = String(rec.path ?? row.targetFolderId);
                        row.targetAncestorIds = Array.isArray(rec.ancestorIds) ? [...rec.ancestorIds] : null;
                        row.matchedActor = String(rec.actor ?? "");
                        row.manualOverride = true;
                        row.statusText = rec.reused ? "已复用同名演员目录，准备归档" : "已新建演员目录，准备归档";
                        if (rec.reused === false) hasNewlyCreated = true;
                    } else if (createRes.fallbackItemIds.has(row.itemId)) {
                        const useFallbackTarget = (prefs.unmatchedPolicy === "pending" || prefs.unmatchedPolicy === "custom")
                            && Boolean(prefs.targetFolderId);
                        if (useFallbackTarget) {
                            /** @type {string[] | null} */
                            let ancestors = null;
                            try {
                                ancestors = await resolveStrictAncestorsForTarget(prefs.targetFolderId, {
                                    offline,
                                    scope: dialogScope,
                                });
                            } catch (err) {
                                if (isStopError(err)) throw err;
                                ancestors = null;
                            }
                            if (row.item?.isFolder && ancestors === null) {
                                const msg = "无法核验目标目录祖先关系，已阻止移动";
                                row.statusText = msg;
                                rowErrorIds.add(row.itemId);
                                failedRowsMap.set(row.itemId, row);
                                preFailedEntries.push({
                                    itemId: row.itemId,
                                    name: row.name,
                                    code: "ANCESTOR_UNVERIFIED",
                                    error: msg,
                                });
                            } else {
                                row.targetFolderId = prefs.targetFolderId;
                                row.targetPath = prefs.targetDirPath || prefs.targetFolderId;
                                row.targetAncestorIds = Array.isArray(ancestors) ? [...ancestors] : null;
                                row.matchedActor = "";
                                row.manualOverride = true;
                                row.statusText = "未新建，改移至指定目录";
                            }
                        } else {
                            row.checked = false;
                            row.targetFolderId = "";
                            row.targetPath = "未指定";
                            row.targetAncestorIds = [];
                            row.statusText = "未新建，按未匹配策略跳过";
                        }
                    } else if (createRes.skippedItemIds.has(row.itemId)) {
                        row.checked = false;
                        row.statusText = "已跳过新建与归档";
                    } else if (createRes.errors.has(row.itemId)) {
                        const msg = String(createRes.errors.get(row.itemId) || "新建演员目录失败");
                        row.statusText = msg;
                        rowErrorIds.add(row.itemId);
                        failedRowsMap.set(row.itemId, row);
                        preFailedEntries.push({
                            itemId: row.itemId,
                            name: row.name,
                            code: "CREATE_FOLDER_FAILED",
                            error: msg,
                        });
                    }
                }
                if (hasNewlyCreated && actorFolders && typeof actorFolders.invalidateCache === "function") {
                    actorFolders.invalidateCache(accountId);
                }
            }

            // Unified pre-move strict ancestor verification for every checked folder row missing ancestorIds.
            for (const row of targetRows) {
                if (!row.checked || !row.item?.isFolder || !row.targetFolderId || rowErrorIds.has(row.itemId)) continue;
                if (row.targetAncestorIds !== null) continue;
                /** @type {string[] | null} */
                let resolved = null;
                try {
                    resolved = await resolveStrictAncestorsForTarget(row.targetFolderId, {
                        offline,
                        scope: dialogScope,
                    });
                } catch (err) {
                    if (isStopError(err)) throw err;
                    resolved = null;
                }
                if (resolved === null) {
                    const msg = "无法核验目标目录祖先关系，已阻止移动";
                    row.statusText = msg;
                    rowErrorIds.add(row.itemId);
                    failedRowsMap.set(row.itemId, row);
                    preFailedEntries.push({
                        itemId: row.itemId,
                        name: row.name,
                        code: "ANCESTOR_UNVERIFIED",
                        error: msg,
                    });
                } else {
                    row.targetAncestorIds = [...resolved];
                }
            }

            const tasks = targetRows
                .filter((row) => row.checked && row.targetFolderId && !rowErrorIds.has(row.itemId))
                .map((row) => ({
                    itemId: row.itemId,
                    name: row.name,
                    isFolder: Boolean(row.item?.isFolder),
                    sourceFolderId: row.sourceFolderId,
                    targetFolderId: row.targetFolderId,
                    ...(Array.isArray(row.targetAncestorIds) ? { targetAncestorIds: [...row.targetAncestorIds] } : {}),
                    ...(row.item?.isFolder ? { requireTargetAncestors: true } : {}),
                }));

            if (tasks.length > 0) {
                result = await executeMoveWithVerify(tasks, {
                    offline,
                    accountId,
                    scope: dialogScope,
                    signal: activeAbort.signal,
                    sleep,
                });
                for (const ok of result.succeeded) {
                    const row = rowById.get(ok.itemId);
                    if (row) {
                        row.statusText = ok.verifiedLanded ? "回查确认已归档" : "已归档";
                        row.checked = false;
                    }
                }
                for (const fail of result.failed) {
                    const row = rowById.get(fail.itemId);
                    if (row) {
                        row.statusText = fail.error;
                        if (!failedRowsMap.has(row.itemId)) {
                            failedRowsMap.set(row.itemId, row);
                        }
                    }
                }
            }

            if (preFailedEntries.length > 0) {
                const seenFailedIds = new Set(result.failed.map((f) => f.itemId));
                const mergedFailed = [...result.failed];
                for (const entry of preFailedEntries) {
                    if (!seenFailedIds.has(entry.itemId)) {
                        seenFailedIds.add(entry.itemId);
                        mergedFailed.push(entry);
                    }
                }
                result = { ...result, failed: mergedFailed };
            }
            lastFailedRows = [...failedRowsMap.values()];
        } catch (error) {
            const stopKind = isAccountOrAuthError(error);
            if (stopKind) {
                result = {
                    ...result,
                    stoppedReason: stopKind,
                    stopMessage: stopKind === "account-changed"
                        ? "115 账号已切换，已立即停止归档"
                        : "115 登录态已失效，已立即停止归档",
                };
            } else if (isAbortError(error) || activeAbort?.signal.aborted) {
                result = { ...result, stoppedReason: "aborted", stopMessage: "操作已中止" };
            } else {
                result = { ...result, stopMessage: formatSafeError(error, "归档执行失败") };
            }
            lastFailedRows = [...failedRowsMap.values()];
        } finally {
            running = false;
            activeAbort = null;
            runBtn.disabled = matchFatalError;
            abortBtn.hidden = true;
            retryBtn.hidden = lastFailedRows.length === 0;
            renderBanners();
            renderRows();
            if (cancelledCreateMessage) {
                setStatus(cancelledCreateMessage, false);
            } else if (result.stopMessage) {
                setStatus(result.stopMessage, true);
            } else if (lastFailedRows.length > 0) {
                setStatus(`已归档 ${result.succeeded.length} 项，未完成 ${lastFailedRows.length} 项`, true);
            } else {
                setStatus(`归档完成，共 ${result.succeeded.length} 项`);
            }
            onComplete?.(result);
        }

        return result;
    };

    const close = () => {
        if (closed) return;
        closed = true;
        activeAbort?.abort();
        if (layerId != null) {
            dialogScope.dispose();
        } else {
            root.remove();
            dialogScope.dispose();
        }
    };

    abortBtn.addEventListener("click", () => { activeAbort?.abort(); });
    runBtn.addEventListener("click", () => { void executeRows(planRows); });
    retryBtn.addEventListener("click", () => { void executeRows(lastFailedRows); });
    closeBtn.addEventListener("click", close);

    try {
        planRows = await buildRows();
    } catch (error) {
        dialogScope.dispose();
        throw error;
    }
    if (matchWarnings.length > 0) {
        setStatus(matchWarnings[0], true);
        if (matchFatalError) runBtn.disabled = true;
    }
    renderBanners();
    renderRows();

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
            title: "智能演员归档",
            type: 1,
            content: jquery(root),
            root,
            area: ui?.getDialogArea ? ui.getDialogArea("lg") : ["760px", "640px"],
            ui,
            success: () => {
                root.style.display = "";
            },
            end: () => {
                root.remove();
                if (!closed) {
                    closed = true;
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
        getPlan: () => [...planRows],
        getSelectedItems: () => planRows.filter((row) => row.checked && row.targetFolderId),
        runExecution: () => executeRows(planRows),
        retryFailed: () => executeRows(lastFailedRows),
        abort: () => { activeAbort?.abort(); },
    };
}
