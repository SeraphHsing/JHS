// @ts-check

import { openOwnedDialog } from "../../core/dialog-shell.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { ACTOR_STRONG_MATCH_SCORE } from "../../core/one-one-five-actor-match.js";
import { redactSensitiveXmlTags } from "../../core/one-one-five-diagnostic-redact.js";
import { extractLocal115Code } from "../../core/one-one-five-organize-rules.js";
import { open115FolderPicker } from "../../ui/detail/one115-folder-picker.js";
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
const UNMATCHED_POLICIES = Object.freeze(["pending", "custom", "skip"]);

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
.jhs-115-sarch__title {
    margin: 0;
    font-size: var(--jhs-font-size-md);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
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
@media (max-width: 767px) {
    .jhs-115-sarch__field {
        min-height: var(--jhs-touch-target);
    }
}
`;

/** @typedef {"strong" | "weak" | "unmatched"} ActorMatchTier */

/** @param {unknown} value @returns {value is Record<string, any>} */
function isPlainObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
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
    const unmatchedPolicy = UNMATCHED_POLICIES.includes(String(parsed.unmatchedPolicy))
        ? String(parsed.unmatchedPolicy)
        : DEFAULT_PREFS.unmatchedPolicy;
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
        unmatchedPolicy: UNMATCHED_POLICIES.includes(String(input.unmatchedPolicy))
            ? String(input.unmatchedPolicy)
            : current.prefs.unmatchedPolicy,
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
 * Recompute derived target folder, checkbox default, and status label for archive rows from current prefs.
 * @param {any[]} rows
 * @param {{ multiActorPolicy: string, unmatchedPolicy: string, targetDirPath: string, targetFolderId: string }} prefs
 * @param {{ resetChecked?: boolean }} [options]
 */
export function applyPrefsToRows(rows, prefs, options = {}) {
    const resetChecked = options.resetChecked !== false;
    for (const row of rows) {
        if (row.tier === "unmatched") {
            const useCustom = (prefs.unmatchedPolicy === "custom" || prefs.unmatchedPolicy === "pending") && Boolean(prefs.targetFolderId);
            row.targetFolderId = useCustom ? prefs.targetFolderId : "";
            row.targetPath = useCustom ? (prefs.targetDirPath || prefs.targetFolderId) : "未指定";
        }
        if (resetChecked) {
            let nextChecked = row.tier === "strong" && Boolean(row.targetFolderId);
            if (row.isMultiActor && (prefs.multiActorPolicy === "skip" || prefs.multiActorPolicy === "manual")) {
                nextChecked = false;
            }
            if (row.tier === "unmatched" && prefs.unmatchedPolicy === "skip") {
                nextChecked = false;
            }
            row.checked = nextChecked;
        } else if (!row.targetFolderId) {
            row.checked = false;
        }
        if (row.tier === "weak") {
            row.statusText = "弱匹配，建议人工核对";
        } else if (row.tier === "unmatched" && prefs.unmatchedPolicy === "skip") {
            row.statusText = "按策略跳过";
        } else if (row.isMultiActor && prefs.multiActorPolicy === "skip") {
            row.statusText = "多演员默认跳过";
        } else if (row.isMultiActor && prefs.multiActorPolicy === "manual") {
            row.statusText = "多演员待人工勾选";
        } else {
            row.statusText = row.targetFolderId ? "待归档" : "跳过（无目标目录）";
        }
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
 * Open the smart actor archive dialog (item #6) with per-row checkboxes, abort, and account-change guard.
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
 *   rootPath?: string,
 *   aliasesText?: string,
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
        rootPath = "",
        aliasesText = "",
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
    let running = false;
    let matchFatalError = false;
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

    const buildRows = async () => {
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
                    ...(rootPath ? { rootPath } : {}),
                    ...(aliasesText ? { aliasesText } : {}),
                });
                if (matchResult?.status === "error" || matchResult?.status === "circuit-open") {
                    const errText = formatSafeError(matchResult.error, "演员目录匹配失败");
                    matchWarnings.push(errText);
                    if (/账号|切换|登录|AUTH|LOGIN/i.test(errText)) {
                        matchFatalError = true;
                    }
                }
            }
            const tier = classifyActorMatchTier(matchResult);
            const topCandidate = Array.isArray(matchResult?.candidates) ? matchResult.candidates[0] : null;
            const isMultiActor = actors.length > 1;
            const targetFolderId = tier !== "unmatched" && topCandidate
                ? String(topCandidate.folderId ?? topCandidate.cid ?? "").trim()
                : "";
            const targetPath = tier !== "unmatched" && topCandidate
                ? String(topCandidate.path ?? topCandidate.name ?? targetFolderId)
                : "未指定";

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
                matchedActor: String(matchResult?.matchedActor ?? topCandidate?.name ?? ""),
                targetFolderId,
                targetPath,
                checked: false,
                statusText: "",
            });
        }
        return applyPrefsToRows(built, prefs, { resetChecked: true });
    };

    const root = document.createElement("div");
    root.className = "jhs-115-sarch jhs-ui";

    const title = document.createElement("h3");
    title.className = "jhs-115-sarch__title";
    title.textContent = "智能演员归档";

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
    for (const [value, text] of [["pending", "移至待整理"], ["custom", "移至手选目录"], ["skip", "跳过"]]) {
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

    root.append(title, prefsBar, tableWrap, statusEl, footer);

    /** @param {string} message @param {boolean} [isError] */
    const setStatus = (message, isError = false) => {
        statusEl.textContent = redactSensitiveXmlTags(message);
        statusEl.classList.toggle("jhs-115-sarch__status--error", isError);
    };

    const renderRows = () => {
        tbody.textContent = "";
        for (const row of planRows) {
            const tr = document.createElement("tr");
            tr.setAttribute("data-jhs-archive-row", row.itemId);

            const tdCheck = document.createElement("td");
            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.checked = Boolean(row.checked);
            checkbox.disabled = running || !row.targetFolderId;
            checkbox.setAttribute("data-jhs-archive-check", row.itemId);
            checkbox.addEventListener("change", () => {
                row.checked = checkbox.checked;
            });
            tdCheck.append(checkbox);

            const tdName = document.createElement("td");
            tdName.textContent = row.name;

            const tdCode = document.createElement("td");
            tdCode.textContent = row.code || "—";

            const tdTier = document.createElement("td");
            const badge = document.createElement("span");
            badge.className = `jhs-115-sarch__tier jhs-115-sarch__tier--${row.tier}`;
            badge.textContent = row.score ? `${tierLabel(row.tier)} (${row.score})` : tierLabel(row.tier);
            tdTier.append(badge);

            const tdTarget = document.createElement("td");
            tdTarget.textContent = row.matchedActor
                ? `${row.matchedActor} → ${row.targetPath}`
                : row.targetPath;

            const tdStatus = document.createElement("td");
            tdStatus.textContent = row.statusText;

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
        applyPrefsToRows(planRows, prefs, { resetChecked: true });
        renderRows();
    });

    unmatchedSelect.addEventListener("change", () => {
        prefs = { ...prefs, unmatchedPolicy: unmatchedSelect.value };
        savePrefs({ unmatchedPolicy: unmatchedSelect.value });
        applyPrefsToRows(planRows, prefs, { resetChecked: true });
        renderRows();
    });

    pickDirBtn.addEventListener("click", async () => {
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
                title: "选择智能演员归档目标目录",
                scope: dialogScope,
                trigger: pickDirBtn,
            });
            if (!picked) return;
            const nextFolderId = String(picked.folderId || "").trim();
            const nextDirPath = String(picked.path || picked.name || "").trim();
            dirValue.textContent = nextDirPath || nextFolderId || "未选择目录";
            prefs = { ...prefs, targetFolderId: nextFolderId, targetDirPath: nextDirPath };
            savePrefs({ targetFolderId: nextFolderId, targetDirPath: nextDirPath });
            applyPrefsToRows(planRows, prefs, { resetChecked: false });
            renderRows();
        } catch (error) {
            setStatus(formatSafeError(error, "选择目标目录失败"), true);
        }
    });

    /** @param {readonly any[]} targetRows */
    const executeRows = async (targetRows) => {
        if (running) return { succeeded: [], failed: [], stoppedReason: /** @type {const} */ (""), stopMessage: "" };
        running = true;
        activeAbort = new AbortController();
        runBtn.disabled = true;
        retryBtn.hidden = true;
        abortBtn.hidden = false;

        const tasks = targetRows
            .filter((row) => row.checked && row.targetFolderId)
            .map((row) => ({
                itemId: row.itemId,
                name: row.name,
                isFolder: Boolean(row.item?.isFolder),
                sourceFolderId: row.sourceFolderId,
                targetFolderId: row.targetFolderId,
            }));

        /** @type {Map<string, any>} */
        const rowById = new Map(planRows.map((row) => [row.itemId, row]));
        let result = {
            succeeded: /** @type {any[]} */ ([]),
            failed: /** @type {any[]} */ ([]),
            stoppedReason: /** @type {"" | "aborted" | "account-changed" | "auth-required"} */ (""),
            stopMessage: "",
        };

        try {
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
                }
            }
            lastFailedRows = result.failed
                .map((fail) => rowById.get(fail.itemId))
                .filter(Boolean);
        } finally {
            running = false;
            activeAbort = null;
            runBtn.disabled = false;
            abortBtn.hidden = true;
            retryBtn.hidden = lastFailedRows.length === 0;
            renderRows();
            if (result.stopMessage) {
                setStatus(result.stopMessage, true);
            } else if (result.failed.length > 0) {
                setStatus(`已归档 ${result.succeeded.length} 项，未完成 ${result.failed.length} 项`, true);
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
