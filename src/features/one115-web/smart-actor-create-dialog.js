// @ts-check

import { openOwnedDialog } from "../../core/dialog-shell.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import {
    isPathUnderPrefix,
    isUnderDefaultDownloadPath,
    normActorFolderName,
} from "../../core/one-one-five-actor-match.js";
import { HOST_BUTTON_RESET_GUARD } from "../../core/theme.js";
import { open115FolderPicker } from "../../ui/detail/one115-folder-picker.js";
import {
    ensureScopedStyle,
    formatSafeError,
    isAccountOrAuthError,
} from "./template-organize-dialog.js";

export const MAX_SIBLING_SCAN_PAGES = 10;
export const SIBLING_SCAN_PAGE_LIMIT = 100;
export const ONE115_WEB_SMART_ACTOR_CREATE_STYLE_ID = "jhs-115-web-smart-actor-create-style";

const MAX_FOLDER_NAME_LENGTH = 180;
const INVALID_FOLDER_NAME_CHARS = /[\\/:*?"<>|\x00-\x1f\x7f]/;
const AUTH_ERROR_MESSAGE = "未能确认 115 账号，请登录或刷新后重试";

export const ONE115_WEB_SMART_ACTOR_CREATE_STYLES = `
.jhs-115-sarch-create {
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
.jhs-115-sarch-create__summary {
    margin: 0;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-sarch-create__toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--jhs-space-2) var(--jhs-space-3);
    padding: var(--jhs-space-2) var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface-2);
}
.jhs-115-sarch-create__parent-info {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--jhs-space-2);
    min-width: 0;
    flex: 1 1 auto;
}
.jhs-115-sarch-create__parent-path {
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-xs);
    max-width: 360px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.jhs-115-sarch-create__parent-path--invalid {
    color: var(--jhs-danger-text);
}
.jhs-115-sarch-create__table-wrap {
    overflow: auto;
    max-height: 340px;
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
}
.jhs-115-sarch-create__table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-sarch-create__table th,
.jhs-115-sarch-create__table td {
    padding: var(--jhs-space-2);
    border-bottom: 1px solid var(--jhs-border);
    text-align: left;
    vertical-align: top;
}
.jhs-115-sarch-create__table th {
    background: var(--jhs-surface-2);
    color: var(--jhs-text-muted);
    font-weight: var(--jhs-font-weight-semibold);
    white-space: nowrap;
}
.jhs-115-sarch-create select {
    box-sizing: border-box;
    min-width: 120px;
    min-height: var(--jhs-control-height-sm);
    padding: 0 var(--jhs-space-2);
    padding-right: 28px;
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
    color: var(--jhs-text);
    font-family: var(--jhs-font);
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-sarch-create__row-parent {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--jhs-space-1) var(--jhs-space-2);
    min-width: 0;
}
.jhs-115-sarch-create__row-parent-text {
    max-width: 220px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.jhs-115-sarch-create__row-parent-text--invalid {
    color: var(--jhs-danger-text);
}
.jhs-115-sarch-create__row-error {
    color: var(--jhs-danger-text);
    font-size: var(--jhs-font-size-xs);
    margin-top: var(--jhs-space-half);
}
.jhs-115-sarch-create__status {
    min-height: 1.4em;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    overflow-wrap: anywhere;
}
.jhs-115-sarch-create__status--error {
    color: var(--jhs-danger-text);
}
.jhs-115-sarch-create__footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: var(--jhs-space-2);
}
:where(.jhs-115-sarch-create) .jhs-btn${HOST_BUTTON_RESET_GUARD} {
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
:where(.jhs-115-sarch-create) .jhs-btn:hover${HOST_BUTTON_RESET_GUARD} {
    border-color: var(--jhs-accent);
    background: var(--jhs-surface-2);
    color: var(--jhs-accent);
}
:where(.jhs-115-sarch-create) .jhs-btn--primary${HOST_BUTTON_RESET_GUARD} {
    border-color: var(--jhs-accent);
    background: var(--jhs-accent);
    color: var(--jhs-accent-text-on);
}
:where(.jhs-115-sarch-create) .jhs-btn--primary:hover${HOST_BUTTON_RESET_GUARD} {
    border-color: var(--jhs-accent-hover);
    background: var(--jhs-accent-hover);
    color: var(--jhs-accent-text-on);
}
:where(.jhs-115-sarch-create) .jhs-btn--sm${HOST_BUTTON_RESET_GUARD} {
    padding: 0 var(--jhs-space-2);
}
:where(.jhs-115-sarch-create) .jhs-btn:is(:disabled,[aria-disabled="true"])${HOST_BUTTON_RESET_GUARD} {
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
    :where(.jhs-115-sarch-create) .jhs-btn${HOST_BUTTON_RESET_GUARD},
    .jhs-115-sarch-create select {
        min-height: var(--jhs-touch-target);
    }
}
`;

/**
 * @typedef {{
 *   folderId: string,
 *   path: string,
 *   strictAncestorIds: string[] | null,
 * }} ParentSelection
 */

/**
 * @typedef {{
 *   itemId: string,
 *   item: any,
 *   isFolder: boolean,
 *   actors: string[],
 *   defaultActor: string,
 *   candidateActors: string[],
 *   parentFolderId: string,
 *   parentPath: string,
 *   parentStrictAncestorIds: string[] | null,
 * }} CreateActorEntryInput
 */

/**
 * @typedef {{
 *   parentFolderId: string,
 *   normActor: string,
 *   folderId: string,
 *   path: string,
 *   ancestorIds: string[],
 *   reused: boolean,
 * }} CreatedFolderRecord
 */

/**
 * @typedef {{
 *   key: string,
 *   actor: string,
 *   normActor: string,
 *   folderId: string,
 *   path: string,
 *   ancestorIds: string[],
 *   reused: boolean,
 * }} ResolvedItemRecord
 */

/**
 * @typedef {{
 *   cancelled: boolean,
 *   createdByKey: Map<string, CreatedFolderRecord>,
 *   resolvedByItemId: Map<string, ResolvedItemRecord>,
 *   fallbackItemIds: Set<string>,
 *   skippedItemIds: Set<string>,
 *   errors: Map<string, string>,
 * }} CreateActorFoldersResult
 */

/**
 * @typedef {{
 *   document: Document,
 *   dialog?: any,
 *   ui?: any,
 *   styles?: any,
 *   jquery?: any,
 *   offline: any,
 *   folderPins?: any,
 *   openFolderPicker?: typeof open115FolderPicker,
 *   accountId: string,
 *   entries: readonly CreateActorEntryInput[],
 *   multiActorPolicy: "first" | "manual" | "skip",
 *   defaultParent: { folderId: string, path: string, strictAncestorIds: string[] } | null,
 *   defaultDownloadFolderId: string,
 *   defaultDownloadPath: string,
 *   disallowFolderIds: readonly string[],
 *   scope?: LifecycleScope | null,
 *   trigger?: HTMLElement | null,
 * }} PromptCreateActorFoldersOptions
 */

/**
 * Normalize a numeric ID string/integer and collapse leading zeros.
 * Returns null for non-digits, negatives, floats, booleans, or objects.
 * @param {unknown} value
 * @returns {string | null}
 */
function canonicalizeDigitId(value) {
    if (typeof value === "number") {
        if (!Number.isSafeInteger(value) || value < 0) return null;
        return String(value);
    }
    if (typeof value !== "string") return null;
    const raw = value.trim();
    if (!/^\d+$/.test(raw)) return null;
    return raw.replace(/^0+/, "") || "0";
}

/**
 * Normalize a positive non-zero numeric ID (rejecting "0", "00", "000").
 * @param {unknown} value
 * @returns {string | null}
 */
function canonicalizePositiveId(value) {
    const id = canonicalizeDigitId(value);
    return id && id !== "0" ? id : null;
}

/**
 * Validate a single 115 actor folder name strictly without silently replacing illegal characters.
 * Returns empty string when the name is empty, reserved, overlength, or contains illegal characters.
 * @param {unknown} raw
 * @returns {string}
 */
function sanitizeActorFolderName(raw) {
    if (typeof raw !== "string") return "";
    const trimmed = raw.trim();
    if (!trimmed || trimmed === "." || trimmed === ".." || trimmed.length > MAX_FOLDER_NAME_LENGTH) return "";
    if (INVALID_FOLDER_NAME_CHARS.test(trimmed)) return "";
    return trimmed;
}

/**
 * Join parent path and child folder name without duplicate slashes.
 * @param {string} parentPath
 * @param {string} folderName
 * @returns {string}
 */
function joinFolderPath(parentPath, folderName) {
    const base = String(parentPath ?? "").trim().replace(/\/+$/, "");
    return base ? `${base}/${folderName}` : `/${folderName}`;
}

/**
 * Create an empty result container matching the dialog return contract.
 * @param {boolean} cancelled
 * @returns {CreateActorFoldersResult}
 */
function createEmptyResult(cancelled) {
    return {
        cancelled,
        createdByKey: new Map(),
        resolvedByItemId: new Map(),
        fallbackItemIds: new Set(),
        skippedItemIds: new Set(),
        errors: new Map(),
    };
}

/**
 * Inject scoped stylesheet for the batch actor folder creation dialog.
 * @param {Document | null | undefined} doc
 * @param {any} [stylesOrScope]
 * @param {LifecycleScope | null} [maybeScope]
 * @returns {() => void}
 */
export function ensureOne15SmartActorCreateStyles(doc, stylesOrScope = null, maybeScope = null) {
    return ensureScopedStyle(
        doc,
        ONE115_WEB_SMART_ACTOR_CREATE_STYLE_ID,
        ONE115_WEB_SMART_ACTOR_CREATE_STYLES,
        stylesOrScope,
        maybeScope,
    );
}

/**
 * Extract strict ancestor IDs from picker trail (`{cid, name}`) or directory breadcrumbs (`{folderId, name}`).
 * 1) `selfFolderId` must be a positive integer and not zero (including leading-zero all-zero strings).
 * 2) `trail` must be a non-empty array.
 * 3) Every entry ID must consist strictly of digits (`/^\d+$/`), and the last entry must match `selfFolderId`.
 * 4) Filter out `"0"` and `selfFolderId`, deduplicating while preserving order. Top-level folders return `[]`.
 * @param {unknown} trail
 * @param {unknown} selfFolderId
 * @returns {string[] | null}
 */
export function extractStrictAncestorsFromTrail(trail, selfFolderId) {
    const selfId = canonicalizePositiveId(selfFolderId);
    if (!selfId || !Array.isArray(trail) || trail.length === 0) return null;

    /** @type {string[]} */
    const normalized = [];
    for (const entry of trail) {
        const rawId = entry && typeof entry === "object"
            ? (/** @type {any} */ (entry).cid ?? /** @type {any} */ (entry).folderId)
            : undefined;
        const id = canonicalizeDigitId(rawId);
        if (id === null) return null;
        normalized.push(id);
    }

    if (normalized[normalized.length - 1] !== selfId) return null;

    /** @type {string[]} */
    const ancestors = [];
    /** @type {Set<string>} */
    const seen = new Set();
    for (const id of normalized) {
        if (id === "0" || id === selfId || seen.has(id)) continue;
        seen.add(id);
        ancestors.push(id);
    }
    return ancestors;
}

/**
 * Append a positive parentFolderId onto its verified ancestor list without duplicates.
 * @param {unknown} parentFolderId
 * @param {unknown} parentStrictAncestorIds
 * @returns {string[] | null}
 */
export function buildChildAncestorIds(parentFolderId, parentStrictAncestorIds) {
    const parentId = canonicalizePositiveId(parentFolderId);
    if (!parentId || !Array.isArray(parentStrictAncestorIds)) return null;

    /** @type {string[]} */
    const result = [];
    /** @type {Set<string>} */
    const seen = new Set();
    for (const raw of parentStrictAncestorIds) {
        const id = canonicalizeDigitId(raw);
        if (id === null) return null;
        if (id === "0" || seen.has(id)) continue;
        seen.add(id);
        result.push(id);
    }
    if (!seen.has(parentId)) {
        result.push(parentId);
    }
    return result;
}

/**
 * Build the deduplication key for creating or reusing an actor directory under a parent folder.
 * @param {string} parentFolderId
 * @param {string} normActor
 * @returns {string}
 */
export function createGroupKey(parentFolderId, normActor) {
    return `${parentFolderId}\0${normActor}`;
}

/**
 * Resolve strict ancestors from a picker trail, falling back to a single `listDirectory` breadcrumbs lookup.
 * Returns `null` when strict ancestors cannot be verified (never fabricates `[]`).
 * @param {unknown} folderId
 * @param {{ offline?: any, scope?: LifecycleScope | null, trail?: unknown }} [options]
 * @returns {Promise<string[] | null>}
 */
export async function resolveStrictAncestorsForTarget(folderId, options = {}) {
    const targetId = canonicalizePositiveId(folderId);
    if (!targetId) return null;

    const fromTrail = extractStrictAncestorsFromTrail(options.trail, targetId);
    if (fromTrail !== null) return fromTrail;

    if (typeof options.offline?.listDirectory !== "function") return null;
    const dir = await options.offline.listDirectory("one115", targetId, {
        offset: 0,
        limit: 1,
        scope: options.scope ?? null,
    });
    return extractStrictAncestorsFromTrail(dir?.breadcrumbs, targetId);
}

/**
 * Validate a candidate parent folder against download directory and archiving folder ancestor guards.
 * @param {ParentSelection | null | undefined} parent
 * @param {{
 *   defaultDownloadFolderId: string,
 *   defaultDownloadPath: string,
 *   relatedFolderIds: readonly string[],
 * }} context
 * @returns {{ ok: true, folderId: string, path: string, strictAncestorIds: string[] } | { ok: false, reason: string }}
 */
function validateParentDirectory(parent, context) {
    const folderId = canonicalizePositiveId(parent?.folderId);
    if (!folderId) return { ok: false, reason: "请选择合法的父目录" };

    const downloadFolderId = canonicalizePositiveId(context.defaultDownloadFolderId);
    if (downloadFolderId && folderId === downloadFolderId) {
        return { ok: false, reason: "父目录不能是默认下载目录" };
    }

    const parentPath = typeof parent?.path === "string" ? parent.path.trim() : "";
    if (parentPath && isUnderDefaultDownloadPath(parentPath)) {
        return { ok: false, reason: "父目录不能位于默认下载目录下" };
    }
    if (parentPath && context.defaultDownloadPath && isPathUnderPrefix(parentPath, context.defaultDownloadPath)) {
        return { ok: false, reason: "父目录不能位于自定义默认下载目录下" };
    }

    const rawAncestors = parent?.strictAncestorIds;
    if (!Array.isArray(rawAncestors)) {
        return { ok: false, reason: "父目录祖先链未核验，请重新选择" };
    }

    /** @type {string[]} */
    const strictAncestorIds = [];
    /** @type {Set<string>} */
    const ancestorSet = new Set();
    for (const raw of rawAncestors) {
        const id = canonicalizeDigitId(raw);
        if (id === null) {
            return { ok: false, reason: "父目录祖先链无效，请重新选择" };
        }
        if (id !== "0" && !ancestorSet.has(id)) {
            ancestorSet.add(id);
            strictAncestorIds.push(id);
        }
    }

    if (downloadFolderId && ancestorSet.has(downloadFolderId)) {
        return { ok: false, reason: "父目录不能是默认下载目录的子目录" };
    }

    for (const rawId of context.relatedFolderIds) {
        const relatedId = canonicalizePositiveId(rawId);
        if (!relatedId) continue;
        if (folderId === relatedId || ancestorSet.has(relatedId)) {
            return { ok: false, reason: "父目录不能是待归档文件夹自身或其子目录" };
        }
    }

    return { ok: true, folderId, path: parentPath, strictAncestorIds };
}

/**
 * Deduplicate non-empty trimmed actor names preserving order.
 * @param {readonly string[] | undefined | null} rawActors
 * @returns {string[]}
 */
function normalizeActorList(rawActors) {
    if (!Array.isArray(rawActors)) return [];
    /** @type {string[]} */
    const out = [];
    /** @type {Set<string>} */
    const seen = new Set();
    for (const value of rawActors) {
        const name = String(value ?? "").trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        out.push(name);
    }
    return out;
}

/**
 * Scan up to `MAX_SIBLING_SCAN_PAGES` pages of `parentFolderId` to reuse an existing matching actor folder.
 * Fails closed on errors or page overflow to prevent blind duplicate creation.
 * @param {any} offline
 * @param {string} parentFolderId
 * @param {string} normActor
 * @param {{ scope: LifecycleScope, signal: AbortSignal, disallowIds?: ReadonlySet<string> }} options
 * @returns {Promise<{ found: true, folderId: string, name: string } | { found: false }>}
 */
async function findExistingSiblingFolder(offline, parentFolderId, normActor, options) {
    if (typeof offline?.listDirectory !== "function") {
        throw new Error("当前环境缺少目录探测能力，已阻止盲建演员目录");
    }
    let offset = 0;
    for (let page = 0; page < MAX_SIBLING_SCAN_PAGES; page += 1) {
        if (options.signal.aborted) {
            throw Object.assign(new Error("操作已中止"), { name: "AbortError", code: "ABORTED" });
        }
        const res = await offline.listDirectory("one115", String(parentFolderId), {
            offset,
            limit: SIBLING_SCAN_PAGE_LIMIT,
            scope: options.scope,
        });
        if (!res || typeof res !== "object" || !Array.isArray(res.items)) {
            throw new Error("探测同名演员目录返回格式无效，已阻止盲建");
        }
        const items = res.items;
        for (const item of items) {
            if (!item?.isFolder) continue;
            const entryName = typeof item?.name === "string" ? item.name : "";
            if (normActorFolderName(entryName) !== normActor) continue;
            const folderId = canonicalizePositiveId(item?.folderId ?? item?.cid ?? item?.id);
            if (folderId) {
                if (options.disallowIds?.has(folderId)) {
                    throw new Error("探测到同名目录命中待归档文件夹或禁用目录，已阻止复用及盲建");
                }
                return { found: true, folderId, name: entryName };
            }
        }
        if (!res?.hasMore) return { found: false };
        if (!items.length) {
            throw new Error("探测同名演员目录时分页未推进，已阻止盲建");
        }
        const nextOffset = Number(res.nextOffset);
        offset = Number.isFinite(nextOffset) && nextOffset > offset ? nextOffset : offset + items.length;
    }
    throw new Error(`探测同名演员目录超过 ${MAX_SIBLING_SCAN_PAGES} 页上限，已阻止盲建`);
}

/**
 * Open a single batch confirmation dialog for creating missing actor folders and selecting parent directories.
 * @param {PromptCreateActorFoldersOptions} options
 * @returns {Promise<CreateActorFoldersResult>}
 */
export function promptCreateActorFolders(options) {
    const normalizedAccountId = String(options?.accountId ?? "").trim();
    if (!normalizedAccountId) {
        return Promise.reject(new Error(AUTH_ERROR_MESSAGE));
    }

    const {
        document,
        dialog,
        ui,
        styles,
        jquery,
        offline,
        folderPins,
        openFolderPicker = open115FolderPicker,
        entries = [],
        multiActorPolicy = "first",
        defaultParent = null,
        defaultDownloadFolderId = "",
        defaultDownloadPath = "",
        disallowFolderIds = [],
        scope: parentScope = null,
        trigger = null,
    } = options;

    if (parentScope?.disposed || parentScope?.signal?.aborted) {
        return Promise.resolve(createEmptyResult(true));
    }

    if (!Array.isArray(entries) || entries.length === 0) {
        return Promise.resolve(createEmptyResult(false));
    }

    const dialogScope = new LifecycleScope("one115-smart-actor-create-dialog");
    ensureOne15SmartActorCreateStyles(document, styles, dialogScope);

    const normalizedDownloadPath = String(defaultDownloadPath ?? "").trim();
    /** @type {Set<string>} */
    const baseDisallowIds = new Set();
    for (const rawId of disallowFolderIds) {
        const id = canonicalizePositiveId(rawId);
        if (id) baseDisallowIds.add(id);
    }
    const canonicalDownloadId = canonicalizePositiveId(defaultDownloadFolderId);
    if (canonicalDownloadId) baseDisallowIds.add(canonicalDownloadId);

    /** @type {ParentSelection} */
    let unifiedParent = defaultParent
        ? {
            folderId: String(defaultParent.folderId ?? "").trim(),
            path: String(defaultParent.path ?? "").trim(),
            strictAncestorIds: Array.isArray(defaultParent.strictAncestorIds)
                ? [...defaultParent.strictAncestorIds]
                : null,
        }
        : { folderId: "", path: "", strictAncestorIds: null };

    const rowModels = entries.map((entry) => {
        const actors = normalizeActorList(entry.actors);
        const candidates = normalizeActorList(entry.candidateActors);
        const candidateActors = candidates.length > 0 ? candidates : actors;
        const isMultiActor = candidateActors.length > 1;
        const multiBlockedBySkip = multiActorPolicy === "skip" && isMultiActor;

        /** @type {"create" | "fallback" | "skip"} */
        const action = multiBlockedBySkip ? "skip" : "create";

        let selectedActor = "";
        if (!multiBlockedBySkip) {
            if (multiActorPolicy === "manual" && isMultiActor) {
                selectedActor = "";
            } else {
                selectedActor = String(entry.defaultActor || candidateActors[0] || actors[0] || "").trim();
            }
        }

        const hasEntryParent = Boolean(String(entry.parentFolderId ?? "").trim());
        /** @type {ParentSelection} */
        const parent = hasEntryParent
            ? {
                folderId: String(entry.parentFolderId).trim(),
                path: String(entry.parentPath ?? "").trim(),
                strictAncestorIds: Array.isArray(entry.parentStrictAncestorIds)
                    ? [...entry.parentStrictAncestorIds]
                    : null,
            }
            : {
                folderId: unifiedParent.folderId,
                path: unifiedParent.path,
                strictAncestorIds: unifiedParent.strictAncestorIds
                    ? [...unifiedParent.strictAncestorIds]
                    : null,
            };

        return {
            itemId: String(entry.itemId ?? ""),
            displayName: String(entry.item?.name ?? entry.item?.fileName ?? entry.item?.title ?? entry.itemId ?? ""),
            isFolder: Boolean(entry.isFolder),
            candidateActors,
            isMultiActor,
            multiBlockedBySkip,
            action: /** @type {"create" | "fallback" | "skip"} */ (action),
            selectedActor,
            parent,
        };
    });

    const allFolderItemIds = rowModels
        .filter((row) => row.isFolder)
        .map((row) => row.itemId);
    /** @type {Set<string>} */
    const probeDisallowIds = new Set(baseDisallowIds);
    for (const rawId of allFolderItemIds) {
        const id = canonicalizePositiveId(rawId);
        if (id) probeDisallowIds.add(id);
    }

    /** @type {number | undefined} */
    let layerId;
    /** @type {(() => void) | null} */
    let releaseParentCleanup = null;
    let submitting = false;
    let settled = false;
    let picking = false;

    const root = document.createElement("div");
    root.className = "jhs-115-sarch-create jhs-ui";
    root.setAttribute("data-jhs-create-dialog", "true");

    const summary = document.createElement("p");
    summary.className = "jhs-115-sarch-create__summary";
    summary.textContent = `以下 ${rowModels.length} 项尚未匹配到演员目录，请确认新建方案与目标父目录。`;

    const toolbar = document.createElement("div");
    toolbar.className = "jhs-115-sarch-create__toolbar";

    const parentInfo = document.createElement("div");
    parentInfo.className = "jhs-115-sarch-create__parent-info";
    const parentLabel = document.createElement("span");
    parentLabel.textContent = "统一父目录：";
    const defaultParentValue = document.createElement("span");
    defaultParentValue.className = "jhs-115-sarch-create__parent-path";
    defaultParentValue.setAttribute("data-jhs-create-default-parent", "true");
    parentInfo.append(parentLabel, defaultParentValue);

    const pickDefaultBtn = document.createElement("button");
    pickDefaultBtn.type = "button";
    pickDefaultBtn.className = "jhs-btn jhs-btn--sm";
    pickDefaultBtn.setAttribute("data-jhs-create-pick-default", "true");
    pickDefaultBtn.textContent = "改选父目录…";

    toolbar.append(parentInfo, pickDefaultBtn);

    const tableWrap = document.createElement("div");
    tableWrap.className = "jhs-115-sarch-create__table-wrap";
    const table = document.createElement("table");
    table.className = "jhs-115-sarch-create__table";
    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    for (const label of ["条目", "动作", "新建演员目录名", "父目录"]) {
        const th = document.createElement("th");
        th.textContent = label;
        headRow.append(th);
    }
    thead.append(headRow);
    const tbody = document.createElement("tbody");
    table.append(thead, tbody);
    tableWrap.append(table);

    const statusEl = document.createElement("div");
    statusEl.className = "jhs-115-sarch-create__status";
    statusEl.setAttribute("data-jhs-create-status", "true");

    const footer = document.createElement("div");
    footer.className = "jhs-115-sarch-create__footer";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "jhs-btn";
    cancelBtn.setAttribute("data-jhs-create-cancel", "true");
    cancelBtn.textContent = "取消";

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "jhs-btn jhs-btn--primary";
    confirmBtn.setAttribute("data-jhs-create-confirm", "true");
    confirmBtn.textContent = "新建并归档";

    footer.append(cancelBtn, confirmBtn);
    root.append(summary, toolbar, tableWrap, statusEl, footer);

    /** @param {string} message @param {boolean} [isError] */
    const setStatus = (message, isError = false) => {
        statusEl.textContent = message;
        statusEl.classList.toggle("jhs-115-sarch-create__status--error", isError);
    };

    /**
     * Validate a single row model and return an error message when creation cannot proceed.
     * @param {(typeof rowModels)[number]} row
     * @returns {string}
     */
    const validateRow = (row) => {
        if (row.action !== "create") return "";
        if (row.multiBlockedBySkip) {
            return "当前多演员策略为跳过，不能新建目录";
        }
        if (!row.selectedActor) {
            return "请选择用于新建目录的演员";
        }
        const safeName = sanitizeActorFolderName(row.selectedActor);
        if (!safeName || !normActorFolderName(safeName)) {
            return "演员目录名无效或包含非法字符";
        }
        const parentCheck = validateParentDirectory(row.parent, {
            defaultDownloadFolderId,
            defaultDownloadPath: normalizedDownloadPath,
            relatedFolderIds: allFolderItemIds,
        });
        return parentCheck.ok ? "" : parentCheck.reason;
    };

    /** @type {((result: CreateActorFoldersResult) => void) | null} */
    let resolvePromise = null;

    const restoreTriggerFocus = () => {
        if (trigger?.isConnected && typeof trigger.focus === "function") {
            trigger.focus({ preventScroll: true });
        }
    };

    const cleanupDomAndScope = () => {
        releaseParentCleanup?.();
        releaseParentCleanup = null;
        if (layerId != null) {
            dialogScope.dispose();
        } else {
            root.remove();
            dialogScope.dispose();
        }
    };

    /** @param {CreateActorFoldersResult} result */
    const finish = (result) => {
        if (settled) return;
        settled = true;
        cleanupDomAndScope();
        resolvePromise?.(result);
        queueMicrotask(restoreTriggerFocus);
    };

    /** @param {string} [stickyMessage] @param {boolean} [stickyError] */
    const syncState = (stickyMessage = "", stickyError = false) => {
        const unifiedCheck = validateParentDirectory(unifiedParent, {
            defaultDownloadFolderId,
            defaultDownloadPath: normalizedDownloadPath,
            relatedFolderIds: allFolderItemIds,
        });
        defaultParentValue.textContent = unifiedParent.path || unifiedParent.folderId || "未选择合法父目录";
        defaultParentValue.classList.toggle("jhs-115-sarch-create__parent-path--invalid", !unifiedCheck.ok);

        const activeCreateRows = rowModels.filter((row) => row.action === "create");
        let firstError = "";
        for (const row of rowModels) {
            const err = validateRow(row);
            const rowErrEl = root.querySelector(`[data-jhs-create-row-error="${row.itemId}"]`);
            if (rowErrEl) {
                rowErrEl.textContent = err;
            }
            const rowParentText = root.querySelector(`[data-jhs-create-row-parent="${row.itemId}"]`);
            if (rowParentText) {
                const parentOk = row.action !== "create" || validateParentDirectory(row.parent, {
                    defaultDownloadFolderId,
                    defaultDownloadPath: normalizedDownloadPath,
                    relatedFolderIds: allFolderItemIds,
                }).ok;
                rowParentText.textContent = row.parent.path || row.parent.folderId || "未选择";
                rowParentText.classList.toggle("jhs-115-sarch-create__row-parent-text--invalid", !parentOk);
            }
            if (!firstError && err) firstError = err;
        }

        confirmBtn.textContent = submitting
            ? "处理中…"
            : (activeCreateRows.length > 0 ? "新建并归档" : "确认处理");
        confirmBtn.disabled = submitting || Boolean(firstError);
        pickDefaultBtn.disabled = submitting || picking;
        cancelBtn.disabled = submitting;

        const controls = root.querySelectorAll("select, button[data-jhs-create-pick-row]");
        for (const ctrl of controls) {
            if (ctrl.tagName === "SELECT" || ctrl.tagName === "BUTTON") {
                const isRowPick = ctrl.hasAttribute("data-jhs-create-pick-row");
                /** @type {HTMLSelectElement | HTMLButtonElement} */ (ctrl).disabled = submitting || (isRowPick && picking);
            }
        }

        if (stickyMessage) {
            setStatus(stickyMessage, stickyError);
        } else if (firstError) {
            setStatus(firstError, true);
        } else if (activeCreateRows.length > 0 && !unifiedCheck.ok) {
            setStatus("默认父目录无效，将按各行已核验的独立父目录探测并在未命中时新建。");
        } else if (activeCreateRows.length > 0) {
            setStatus("确认后将先探测同名目录，未命中时再新建并归档。");
        } else {
            setStatus("当前无待新建目录，确认后将按各行动作处理。");
        }
    };

    /**
     * Pick and strictly verify a parent directory using trail or `listDirectory` breadcrumbs fallback.
     * @param {readonly string[]} extraDisallowIds
     * @param {readonly string[]} relatedFolderIds
     * @param {string} title
     * @param {HTMLElement | null} pickerTrigger
     * @returns {Promise<{ folderId: string, path: string, strictAncestorIds: string[] } | null>}
     */
    const pickVerifiedParent = async (extraDisallowIds, relatedFolderIds, title, pickerTrigger) => {
        if (picking || submitting || settled) return null;
        picking = true;
        syncState();
        try {
            const disallow = new Set(baseDisallowIds);
            for (const rawId of extraDisallowIds) {
                const id = canonicalizePositiveId(rawId);
                if (id) disallow.add(id);
            }
            const picked = await openFolderPicker({
                document,
                dialog,
                ui,
                styles,
                jquery,
                offline,
                folderPins,
                accountId: normalizedAccountId,
                title,
                disallowIds: [...disallow],
                scope: dialogScope,
                trigger: pickerTrigger,
            });
            if (!picked || settled) return null;

            const targetId = canonicalizePositiveId(picked.folderId);
            if (!targetId) {
                syncState("所选父目录 ID 无效，请重新选择", true);
                return null;
            }

            const strictAncestors = await resolveStrictAncestorsForTarget(targetId, {
                offline,
                scope: dialogScope,
                trail: picked.trail,
            });
            if (!Array.isArray(strictAncestors)) {
                syncState("无法核验所选父目录的祖先链，已阻止选择，请重试或换选目录", true);
                return null;
            }

            const candidate = {
                folderId: targetId,
                path: String(picked.path || picked.name || "").trim(),
                strictAncestorIds: strictAncestors,
            };
            const check = validateParentDirectory(candidate, {
                defaultDownloadFolderId,
                defaultDownloadPath: normalizedDownloadPath,
                relatedFolderIds,
            });
            if (!check.ok) {
                syncState(check.reason, true);
                return null;
            }
            return {
                folderId: check.folderId,
                path: check.path,
                strictAncestorIds: check.strictAncestorIds,
            };
        } catch (error) {
            syncState(formatSafeError(error, "选择父目录失败"), true);
            return null;
        } finally {
            picking = false;
            if (!settled) {
                syncState(statusEl.textContent || "", statusEl.classList.contains("jhs-115-sarch-create__status--error"));
            }
        }
    };

    const renderRows = () => {
        tbody.textContent = "";
        for (const row of rowModels) {
            const tr = document.createElement("tr");
            tr.setAttribute("data-jhs-create-row", row.itemId);

            const tdItem = document.createElement("td");
            tdItem.textContent = row.displayName;
            const errEl = document.createElement("div");
            errEl.className = "jhs-115-sarch-create__row-error";
            errEl.setAttribute("data-jhs-create-row-error", row.itemId);
            tdItem.append(errEl);

            const tdAction = document.createElement("td");
            const actionSelect = document.createElement("select");
            actionSelect.setAttribute("data-jhs-create-action", row.itemId);
            for (const [val, text] of /** @type {const} */ ([
                ["create", "新建"],
                ["fallback", "改走未匹配"],
                ["skip", "跳过"],
            ])) {
                const opt = document.createElement("option");
                opt.value = val;
                opt.textContent = text;
                if (val === "create" && row.multiBlockedBySkip) {
                    opt.disabled = true;
                }
                if (row.action === val) opt.selected = true;
                actionSelect.append(opt);
            }
            actionSelect.addEventListener("change", () => {
                const next = actionSelect.value;
                if (next === "create" && row.multiBlockedBySkip) {
                    actionSelect.value = row.action;
                    return;
                }
                if (next === "create" || next === "fallback" || next === "skip") {
                    row.action = next;
                }
                syncState();
            });
            tdAction.append(actionSelect);

            const tdActor = document.createElement("td");
            if (multiActorPolicy === "manual" && row.isMultiActor && !row.multiBlockedBySkip) {
                const actorSelect = document.createElement("select");
                actorSelect.setAttribute("data-jhs-create-actor", row.itemId);
                const placeholder = document.createElement("option");
                placeholder.value = "";
                placeholder.textContent = "请选择演员…";
                if (!row.selectedActor) placeholder.selected = true;
                actorSelect.append(placeholder);
                for (const name of row.candidateActors) {
                    const opt = document.createElement("option");
                    opt.value = name;
                    opt.textContent = name;
                    if (row.selectedActor === name) opt.selected = true;
                    actorSelect.append(opt);
                }
                actorSelect.addEventListener("change", () => {
                    row.selectedActor = actorSelect.value;
                    syncState();
                });
                tdActor.append(actorSelect);
            } else if (row.multiBlockedBySkip) {
                tdActor.textContent = `多演员已按策略跳过（${row.candidateActors.join(" / ")}）`;
            } else {
                tdActor.textContent = row.selectedActor || "—";
            }

            const tdParent = document.createElement("td");
            const parentWrap = document.createElement("div");
            parentWrap.className = "jhs-115-sarch-create__row-parent";
            const parentText = document.createElement("span");
            parentText.className = "jhs-115-sarch-create__row-parent-text";
            parentText.setAttribute("data-jhs-create-row-parent", row.itemId);
            const pickRowBtn = document.createElement("button");
            pickRowBtn.type = "button";
            pickRowBtn.className = "jhs-btn jhs-btn--sm";
            pickRowBtn.setAttribute("data-jhs-create-pick-row", row.itemId);
            pickRowBtn.textContent = "改选父目录…";
            pickRowBtn.addEventListener("click", async () => {
                const selected = await pickVerifiedParent(
                    allFolderItemIds,
                    allFolderItemIds,
                    "选择演员目录父目录",
                    pickRowBtn,
                );
                if (!selected || settled) return;
                row.parent = selected;
                syncState();
            });
            parentWrap.append(parentText, pickRowBtn);
            tdParent.append(parentWrap);

            tr.append(tdItem, tdAction, tdActor, tdParent);
            tbody.append(tr);
        }
    };

    const handleConfirm = async () => {
        if (submitting || settled) return;

        const createRows = rowModels.filter((row) => row.action === "create");
        for (const row of createRows) {
            const err = validateRow(row);
            if (err) {
                syncState(err, true);
                return;
            }
        }

        submitting = true;
        syncState(createRows.length > 0 ? "正在探测并新建演员目录…" : "正在确认处理…");

        const result = createEmptyResult(false);
        for (const row of rowModels) {
            if (row.action === "fallback") result.fallbackItemIds.add(row.itemId);
            if (row.action === "skip") result.skippedItemIds.add(row.itemId);
        }

        /** @type {Map<string, {
         *   key: string,
         *   parentFolderId: string,
         *   parentPath: string,
         *   parentStrictAncestorIds: string[],
         *   actor: string,
         *   safeName: string,
         *   normActor: string,
         *   rows: Array<(typeof rowModels)[number]>,
         * }>} */
        const groups = new Map();

        for (const row of createRows) {
            const safeName = sanitizeActorFolderName(row.selectedActor);
            const normActor = normActorFolderName(safeName);
            const parentCheck = validateParentDirectory(row.parent, {
                defaultDownloadFolderId,
                defaultDownloadPath: normalizedDownloadPath,
                relatedFolderIds: allFolderItemIds,
            });
            if (!safeName || !normActor) {
                result.errors.set(row.itemId, "演员目录名无效或包含非法字符");
                continue;
            }
            if (!parentCheck.ok) {
                result.errors.set(row.itemId, parentCheck.reason);
                continue;
            }
            const key = createGroupKey(parentCheck.folderId, normActor);
            const existing = groups.get(key);
            if (existing) {
                existing.rows.push(row);
            } else {
                groups.set(key, {
                    key,
                    parentFolderId: parentCheck.folderId,
                    parentPath: parentCheck.path,
                    parentStrictAncestorIds: parentCheck.strictAncestorIds,
                    actor: row.selectedActor,
                    safeName,
                    normActor,
                    rows: [row],
                });
            }
        }

        let stopMessage = "";
        for (const group of groups.values()) {
            if (settled || dialogScope.signal.aborted) return;
            if (stopMessage) {
                for (const row of group.rows) {
                    result.errors.set(row.itemId, stopMessage);
                }
                continue;
            }

            const childAncestorIds = buildChildAncestorIds(group.parentFolderId, group.parentStrictAncestorIds);
            if (!childAncestorIds) {
                for (const row of group.rows) {
                    result.errors.set(row.itemId, "父目录祖先链无效，已阻止新建");
                }
                continue;
            }

            try {
                const probe = await findExistingSiblingFolder(offline, group.parentFolderId, group.normActor, {
                    scope: dialogScope,
                    signal: dialogScope.signal,
                    disallowIds: probeDisallowIds,
                });
                if (settled || dialogScope.signal.aborted) return;

                let folderId = "";
                let resolvedName = group.safeName;
                let reused = false;

                if (probe.found) {
                    folderId = probe.folderId;
                    resolvedName = probe.name || group.safeName;
                    reused = true;
                } else {
                    if (settled || dialogScope.signal.aborted) return;
                    if (typeof offline?.createFolder !== "function") {
                        throw new Error("当前环境缺少新建目录能力");
                    }
                    const created = await offline.createFolder("one115", group.safeName, group.parentFolderId, {
                        expectedAccountId: normalizedAccountId,
                        scope: dialogScope,
                    });
                    const createdId = canonicalizePositiveId(created?.folderId ?? created?.cid ?? created?.id);
                    if (!createdId) {
                        throw new Error("115 未返回有效的新建目录 ID");
                    }
                    if (probeDisallowIds.has(createdId)) {
                        throw new Error("新建目录返回 ID 命中待归档文件夹或禁用目录，已阻止归档");
                    }
                    folderId = createdId;
                    resolvedName = typeof created?.name === "string" && created.name.trim()
                        ? created.name.trim()
                        : group.safeName;
                    reused = false;
                }

                const resolvedPath = joinFolderPath(group.parentPath, resolvedName);
                result.createdByKey.set(group.key, {
                    parentFolderId: group.parentFolderId,
                    normActor: group.normActor,
                    folderId,
                    path: resolvedPath,
                    ancestorIds: [...childAncestorIds],
                    reused,
                });
                for (const row of group.rows) {
                    result.resolvedByItemId.set(row.itemId, {
                        key: group.key,
                        actor: row.selectedActor,
                        normActor: group.normActor,
                        folderId,
                        path: resolvedPath,
                        ancestorIds: [...childAncestorIds],
                        reused,
                    });
                }
            } catch (error) {
                if (settled || dialogScope.signal.aborted) return;
                const msg = formatSafeError(error, "新建演员目录失败");
                for (const row of group.rows) {
                    result.errors.set(row.itemId, msg);
                }
                if (isAccountOrAuthError(error) || /** @type {any} */ (error)?.name === "AbortError" || dialogScope.signal.aborted) {
                    stopMessage = msg;
                }
            }
        }

        submitting = false;
        finish(result);
    };

    const handleCancel = () => {
        if (settled) return;
        finish(createEmptyResult(true));
    };

    pickDefaultBtn.addEventListener("click", async () => {
        const selected = await pickVerifiedParent(
            allFolderItemIds,
            allFolderItemIds,
            "选择统一父目录",
            pickDefaultBtn,
        );
        if (!selected || settled) return;
        unifiedParent = selected;
        for (const row of rowModels) {
            row.parent = {
                folderId: selected.folderId,
                path: selected.path,
                strictAncestorIds: [...selected.strictAncestorIds],
            };
        }
        syncState();
    });

    cancelBtn.addEventListener("click", handleCancel);
    confirmBtn.addEventListener("click", () => { void handleConfirm(); });

    renderRows();
    syncState();

    return new Promise((resolve) => {
        resolvePromise = resolve;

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
                title: "新建演员目录确认",
                type: 1,
                content: jquery(root),
                root,
                area: ui?.getDialogArea ? ui.getDialogArea("md") : ["680px", "520px"],
                ui,
                success: () => {
                    root.style.display = "";
                },
                end: () => {
                    releaseParentCleanup?.();
                    releaseParentCleanup = null;
                    root.remove();
                    if (!settled) {
                        settled = true;
                        dialogScope.dispose();
                        resolve(createEmptyResult(true));
                        queueMicrotask(restoreTriggerFocus);
                    }
                },
            });
            if (layerId == null) {
                finish(createEmptyResult(true));
                return;
            }
        } else if (document.body) {
            document.body.append(root);
        }

        if (parentScope && !parentScope.disposed) {
            releaseParentCleanup = parentScope.addCleanup(handleCancel);
        }
    });
}
