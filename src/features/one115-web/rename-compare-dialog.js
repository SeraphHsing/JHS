// @ts-check
import { isAbortError } from "../../core/jhs-error.js";
import { isAlreadyChineseTitle, sanitize115Segment, strip115CodeFromTitle, templateUses115Variable } from "../../core/one-one-five-file-identity.js";
import { redactSensitiveXmlTags } from "../../core/one-one-five-diagnostic-redact.js";
import {
    build115TemplateFields,
    dedupe115TargetNames,
    detect115SuffixTags,
    extractLocal115Code,
    extractUniqueParentFolderCode,
    isPureNumericDiscPart,
    render115Template,
    resolve115FileRename,
} from "../../core/one-one-five-organize-rules.js";

/** @typedef {{ level: "info" | "warning" | "error", code: string, text: string }} NoticeItem */
/**
 * @typedef {Object} RenameComparePlan
 * @property {Record<string, any>[]} entries
 * @property {number} changedCount
 * @property {number} skippedCount
 * @property {string} effectiveTemplate
 * @property {string[]} usedMetaVars
 * @property {boolean} usesTitleZh
 * @property {string[]} fetchableMissingCodes
 * @property {string[]} translatableMissingCodes
 * @property {number} partialMissingCount
 * @property {string[]} partialMissingVars
 * @property {number} borrowedParentCount
 * @property {number} dedupedCount
 * @property {NoticeItem[]} notices
 */
/** @typedef {{ plan: RenameComparePlan, summaryText?: string, stoppedReason?: "rate_limited" | "error" | "aborted" }} FetchMetaResult */

const METADATA_TEMPLATE_VARS = Object.freeze(["title", "titlezh", "actor", "actors", "maker", "series", "date", "year"]);

export const ONE115_WEB_RENAME_DIALOG_STYLE_ID = "jhs-115-web-rename-dialog-style";
export const RENAME_COMPARE_FILENAME = "Rename_Compare.txt";
const UTF8_BOM = "\uFEFF";

export const ONE115_WEB_RENAME_DIALOG_STYLES = `
.jhs-115-rename-compare {
    display: grid;
    gap: var(--jhs-space-3);
    padding: var(--jhs-space-4);
    color: var(--jhs-text);
    background: var(--jhs-surface);
    font-family: var(--jhs-font);
    box-sizing: border-box;
}
.jhs-115-rename-compare__toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-2);
}
.jhs-115-rename-compare__meta {
    display: grid;
    gap: var(--jhs-space-2);
}
.jhs-115-rename-compare__template {
    margin: 0;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
    overflow-wrap: anywhere;
}
.jhs-115-rename-compare__notices {
    display: grid;
    gap: var(--jhs-space-1);
}
.jhs-115-rename-compare__notice {
    margin: 0;
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
    overflow-wrap: anywhere;
}
.jhs-115-rename-compare__notice.is-info {
    color: var(--jhs-text-muted);
}
.jhs-115-rename-compare__notice.is-warning {
    color: var(--jhs-warning-text);
}
.jhs-115-rename-compare__notice.is-error {
    color: var(--jhs-danger-text);
}
.jhs-115-rename-compare__error {
    margin: 0;
    color: var(--jhs-danger-text);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
    overflow-wrap: anywhere;
}
.jhs-115-rename-compare__summary {
    margin: 0;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-rename-compare__list {
    display: grid;
    gap: var(--jhs-space-1);
    max-height: 360px;
    overflow-y: auto;
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-sm);
    padding: var(--jhs-space-2);
    background: var(--jhs-surface-2);
}
.jhs-115-rename-compare__row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: start;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-2);
    border-bottom: 1px solid var(--jhs-border);
    overflow-wrap: anywhere;
}
.jhs-115-rename-compare__row:last-child {
    border-bottom: none;
}
.jhs-115-rename-compare__body {
    display: grid;
    gap: var(--jhs-space-half);
    min-width: 0;
}
.jhs-115-rename-compare__before {
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-rename-compare__after {
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
}
.jhs-115-rename-compare__status {
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-rename-compare__status.is-error {
    color: var(--jhs-danger-text);
}
`;

/** Inject rename compare dialog styles once per document.
 * @param {Document | null | undefined} doc
 * @param {{register?: (id: string, css: string) => () => void} | null} [styles]
 * @returns {() => void}
 */
export function ensureOne15WebRenameDialogStyles(doc, styles = null) {
    if (typeof styles?.register === "function") {
        return styles.register(ONE115_WEB_RENAME_DIALOG_STYLE_ID, ONE115_WEB_RENAME_DIALOG_STYLES);
    }
    if (!doc?.head || doc.getElementById(ONE115_WEB_RENAME_DIALOG_STYLE_ID)) return () => {};
    const style = doc.createElement("style");
    style.id = ONE115_WEB_RENAME_DIALOG_STYLE_ID;
    style.textContent = ONE115_WEB_RENAME_DIALOG_STYLES;
    doc.head.append(style);
    return () => style.remove();
}

/** @param {Record<string, any> | null | undefined} previewFields @param {string} varName @returns {boolean} */
function hasTemplateMetaValue(previewFields, varName) {
    if (!previewFields || typeof previewFields !== "object") return false;
    return Boolean(sanitize115Segment(previewFields[varName] ?? ""));
}

/**
 * Build immutable rename comparison plan with parent-code borrowing, sibling alpha-disc disambiguation,
 * metadata/translation worklists, natural-order index-preserving dedupe, and user-facing notice matrix.
 * @param {readonly Record<string, any>[]} items
 * @param {{
 *   template?: string,
 *   metaByCode?: Record<string, Record<string, any>>,
 *   forceLtx?: boolean,
 *   maxLength?: number,
 *   existingNames?: Iterable<string>,
 *   siblingNamesByFolderId?: Record<string, readonly string[]>,
 *   parentFolderName?: string,
 *   parentFolderLookupStatus?: "skipped" | "ok" | "empty" | "failed",
 *   templateMeta?: {
 *     rawTemplate?: string,
 *     bridgeReadonlyLocked?: boolean,
 *     bridgeNeverSynced?: boolean,
 *     metaCacheReadonlyLocked?: boolean,
 *     fetchStatusNotice?: NoticeItem | null,
 *     translationStatusNotice?: NoticeItem | null,
 *     autoBusyText?: string,
 *   },
 * }} [options]
 * @returns {RenameComparePlan}
 */
export function buildRenameComparePlan(items, {
    template = "${code}${suffix}",
    metaByCode = {},
    forceLtx = false,
    maxLength,
    existingNames = [],
    siblingNamesByFolderId = {},
    parentFolderName = "",
    parentFolderLookupStatus = "skipped",
    templateMeta = {},
} = {}) {
    const list = Array.isArray(items) ? items : [];
    const rawTemplate = String(templateMeta?.rawTemplate ?? template ?? "");
    const effectiveTemplate = rawTemplate.trim() || "${code}${suffix}";
    const safeTemplate = effectiveTemplate;
    const usedMetaVars = METADATA_TEMPLATE_VARS.filter((v) => templateUses115Variable(effectiveTemplate, v));
    const usesTitleZh = templateUses115Variable(effectiveTemplate, "titlezh");
    const safeMetaByCode = metaByCode && typeof metaByCode === "object" ? metaByCode : {};
    const safeSiblingsMap = siblingNamesByFolderId && typeof siblingNamesByFolderId === "object" ? siblingNamesByFolderId : {};
    const parentCode = extractUniqueParentFolderCode(parentFolderName);

    /** @type {Map<string, string[]>} */
    const itemSiblingsByFolder = new Map();
    for (const item of list) {
        if (!item || item.isFolder || !item.name) continue;
        const pid = String(item.parentFolderId ?? "");
        const bucket = itemSiblingsByFolder.get(pid);
        if (bucket) bucket.push(String(item.name));
        else itemSiblingsByFolder.set(pid, [String(item.name)]);
    }

    const drafts = list.map((item) => {
        const originalName = String(item?.name ?? "");
        const isFolder = Boolean(item?.isFolder);
        const fileId = isFolder ? "" : String(item?.fileId ?? "");
        const folderId = isFolder ? String(item?.folderId ?? item?.folderCid ?? "") : String(item?.parentFolderId ?? "");
        const id = isFolder ? folderId : fileId;
        const dotIdx = originalName.lastIndexOf(".");
        const ext = !isFolder && dotIdx > 0 && dotIdx < originalName.length - 1 ? originalName.slice(dotIdx) : "";

        const ownCode = extractLocal115Code(originalName);
        const numericPart = !isFolder && !ownCode ? isPureNumericDiscPart(originalName) : null;
        const discNumber = numericPart?.discNumber ?? 0;
        const borrowedFromParent = Boolean(numericPart && parentCode);
        const borrowedParentCode = borrowedFromParent ? parentCode : "";
        const code = ownCode || borrowedParentCode;
        const parseName = numericPart && parentCode ? `${parentCode}-${discNumber}${ext}` : originalName;

        const mapSiblings = safeSiblingsMap[folderId];
        const fallbackSiblings = itemSiblingsByFolder.get(folderId) ?? (originalName ? [originalName] : []);
        const folderSiblings = borrowedFromParent
            ? [parseName]
            : (Array.isArray(mapSiblings) && mapSiblings.length > 0 ? mapSiblings : fallbackSiblings);

        const tags = code ? detect115SuffixTags(parseName, code, { forceLtx, siblingNames: folderSiblings }) : [];
        const soloTags = !borrowedFromParent && code && folderSiblings.length > 1
            ? detect115SuffixTags(parseName, code, { forceLtx, siblingNames: [parseName] })
            : tags;
        const alphaDiscDisambiguated = Boolean(
            !borrowedFromParent
            && code
            && folderSiblings.length > 1
            && tags.includes("cd3")
            && !soloTags.includes("cd3")
            && soloTags.includes("C"),
        );

        const rawMeta = code ? (safeMetaByCode[code] ?? {}) : {};
        const normalizedTitleZh = String(rawMeta?.titleZh ?? "").trim() || String(rawMeta?.titlezh ?? "").trim();
        const meta = rawMeta && typeof rawMeta === "object" && !String(rawMeta.titleZh ?? "").trim() && normalizedTitleZh
            ? { ...rawMeta, titleZh: normalizedTitleZh }
            : rawMeta;
        const resolved = isFolder
            ? null
            : resolve115FileRename(parseName, meta, { template: safeTemplate, forceLtx, maxLength, siblingNames: folderSiblings });
        const previewFields = code
            ? build115TemplateFields(parseName, meta, { forceLtx, tags, siblingNames: folderSiblings })
            : null;
        const folderTarget = isFolder && previewFields
            ? render115Template(safeTemplate, previewFields, { maxLength, ext: "" })
            : "";
        const skipped = isFolder ? (!code || !folderTarget) : Boolean(resolved?.skipped);
        const reason = isFolder
            ? (!code ? "unverified" : (!folderTarget ? "empty-target" : ""))
            : String(resolved?.reason ?? "");
        const rawTargetName = skipped
            ? originalName
            : isFolder
                ? (folderTarget || originalName)
                : (resolved?.targetName || (previewFields ? render115Template(safeTemplate, previewFields, { maxLength }) : originalName) || originalName);
        const missingMetaVars = code && reason !== "unverified"
            ? usedMetaVars.filter((varName) => !hasTemplateMetaValue(previewFields, varName))
            : [];
        return {
            id,
            fileId,
            folderId,
            isFolder,
            originalName,
            rawTargetName,
            targetName: rawTargetName,
            code,
            tags,
            missingMetaVars,
            alphaDiscDisambiguated,
            borrowedFromParent,
            borrowedParentCode,
            deduped: false,
            rename: !skipped && Boolean(rawTargetName && rawTargetName !== originalName),
            skipped,
            reason,
        };
    });

    const reserved = new Set(Array.from(existingNames ?? [], (name) => String(name ?? "")).filter(Boolean));
    for (const draft of drafts) {
        if (draft.skipped) reserved.add(draft.originalName);
    }

    const dedupedActive = dedupe115TargetNames(
        drafts.filter((draft) => !draft.skipped),
        reserved,
    );
    let activeIndex = 0;
    const entries = drafts.map((draft) => {
        if (draft.skipped) return draft;
        const next = dedupedActive[activeIndex];
        activeIndex += 1;
        return {
            ...next,
            deduped: next.targetName !== draft.rawTargetName,
            rename: next.targetName !== next.originalName,
        };
    });

    /** @type {Set<string>} */
    const fetchableSet = new Set();
    /** @type {Set<string>} */
    const partialVarSet = new Set();
    let partialMissingCount = 0;
    /** @type {Set<string>} */
    const translatableSet = new Set();
    let unverifiedCount = 0;
    let emptyTargetCount = 0;
    let borrowedParentCount = 0;
    let dedupedCount = 0;
    let hasAlphaDisambiguated = false;

    for (const entry of entries) {
        if (entry.borrowedFromParent) borrowedParentCount += 1;
        if (entry.deduped) dedupedCount += 1;
        if (entry.alphaDiscDisambiguated) hasAlphaDisambiguated = true;
        if (entry.reason === "unverified") unverifiedCount += 1;
        if (entry.reason === "empty-target") emptyTargetCount += 1;
        if (entry.code && entry.reason !== "unverified" && entry.missingMetaVars.length > 0) {
            if (safeMetaByCode[entry.code]) {
                partialMissingCount += 1;
                for (const v of entry.missingMetaVars) partialVarSet.add(v);
            } else {
                fetchableSet.add(entry.code);
            }
        }
        if (usesTitleZh && entry.code && entry.reason !== "unverified") {
            const record = safeMetaByCode[entry.code];
            const cleanedTitle = sanitize115Segment(strip115CodeFromTitle(record?.title ?? "", entry.code));
            const existingZh = sanitize115Segment(strip115CodeFromTitle(
                String(record?.titleZh ?? "").trim() || String(record?.titlezh ?? "").trim(),
                entry.code,
            ));
            if (cleanedTitle && !isAlreadyChineseTitle(cleanedTitle) && !existingZh) {
                translatableSet.add(entry.code);
            }
        }
    }

    const fetchableMissingCodes = [...fetchableSet];
    const translatableMissingCodes = [...translatableSet];
    const partialMissingVars = [...partialVarSet];
    const autoBusyText = String(templateMeta?.autoBusyText ?? "").trim();
    const bridgeReadonlyLocked = Boolean(templateMeta?.bridgeReadonlyLocked);
    const bridgeNeverSynced = Boolean(templateMeta?.bridgeNeverSynced);
    const metaCacheReadonlyLocked = Boolean(templateMeta?.metaCacheReadonlyLocked);

    /** @type {NoticeItem[]} */
    const notices = [];
    if (bridgeReadonlyLocked) {
        notices.push({
            level: "error",
            code: "bridge-readonly-locked",
            text: "配置同步已进入只读保护态（记录版本过高或损坏），当前无法读取主站重命名模板，暂按默认规则 ${code}${suffix} 预览。请在主站「设置 → 高级与诊断」检查配置同步状态。",
        });
    } else if (bridgeNeverSynced) {
        notices.push({
            level: "warning",
            code: "bridge-never-synced",
            text: "尚未检测到主站同步的重命名模板配置，暂按默认规则 ${code}${suffix} 预览。请前往主站打开一次设置并点击「保存」以完成同步。",
        });
    } else if (!rawTemplate.trim()) {
        notices.push({
            level: "info",
            code: "template-empty-default",
            text: "主站「重命名模板」留空，当前使用默认规则 ${code}${suffix}。如需自定义（如加入演员或标题），请前往主站「设置 → 云盘 / 离线 → 整理与刮削 → 重命名模板」修改并保存。",
        });
    }
    if (autoBusyText) {
        notices.push({ level: "info", code: "auto-busy", text: `正在自动补全影片信息（${autoBusyText}）…` });
    } else if (fetchableMissingCodes.length > 0) {
        notices.push({
            level: "warning",
            code: "meta-fetchable-missing",
            text: `模板包含需要影片信息的变量（${usedMetaVars.join("、")}），有 ${fetchableMissingCodes.length} 项本地暂无缓存已暂留空回退。可点击「重新拉取 / 重试补全」，或在主站完成浏览/刮削后再改名。`,
        });
    }
    if (partialMissingCount > 0) {
        notices.push({
            level: "warning",
            code: "meta-partial-missing",
            text: `有 ${partialMissingCount} 项本地已有部分影片记录，但缺少模板所需字段（${partialMissingVars.join("、")}），自动拉取不会覆盖已有摘要；请在主站完善影片信息或调整「重命名模板」。`,
        });
    }
    if (parentFolderLookupStatus === "failed") {
        notices.push({ level: "warning", code: "parent-dir-lookup-failed", text: "读取当前目录名称失败，纯数字分片暂按未识别番号跳过。请确认 115 登录态与网络后重试。" });
    } else if (parentFolderLookupStatus === "empty") {
        notices.push({ level: "warning", code: "parent-dir-lookup-empty", text: "未获取到当前目录名称，纯数字分片暂按未识别番号跳过。" });
    }
    if (borrowedParentCount > 0) {
        notices.push({ level: "info", code: "parent-code-borrowed", text: `有 ${borrowedParentCount} 项纯数字分片文件借用了父目录唯一番号（请核对下方「借用父目录番号」标记后再确认改名）。` });
    }
    if (dedupedCount > 0) {
        notices.push({ level: "warning", code: "dedupe-collision", text: `有 ${dedupedCount} 项因目标文件名冲突已自动按自然序/分碟号追加 .01/.02 后缀（请核对下方「冲突退化」标记）。` });
    }
    if (unverifiedCount > 0) {
        const parentHint = parentFolderName
            ? (parentCode
                ? `（仅纯数字分片支持借用当前目录番号「${parentFolderName}」，其余无番号文件未借用）`
                : `（且当前目录「${parentFolderName}」无唯一番号可供借用）`)
            : "";
        notices.push({
            level: "warning",
            code: "skipped-unverified",
            text: `有 ${unverifiedCount} 项未能从文件名识别番号${parentHint}，已自动跳过，避免误改名。`,
        });
    }
    if (emptyTargetCount > 0) {
        const hasRetryableWork = fetchableMissingCodes.length > 0 || translatableMissingCodes.length > 0;
        notices.push({
            level: "warning",
            code: "skipped-empty-target",
            text: hasRetryableWork
                ? `有 ${emptyTargetCount} 项按当前模板渲染结果为空（所需变量缺失），已自动跳过。请等待自动补全、点击「重新拉取 / 重试补全」，或在主站调整「重命名模板」。`
                : `有 ${emptyTargetCount} 项按当前模板渲染结果为空（所需变量缺失），已自动跳过。请在主站完善影片信息或调整「重命名模板」。`,
        });
    }
    if (metaCacheReadonlyLocked) {
        notices.push({ level: "warning", code: "meta-cache-readonly-locked", text: "本地公共元数据缓存处于只读保护态，仅能使用跨源摘要或无元数据字段。" });
    }
    if (hasAlphaDisambiguated) {
        notices.push({ level: "info", code: "alpha-disc-disambiguated", text: "已参考当前页面可见的同目录文件完成 A/B/C 分碟消歧（注意：分页或虚拟列表未渲染到页面的跨页文件不在消歧范围内）。" });
    }
    if (templateMeta?.fetchStatusNotice) notices.push(templateMeta.fetchStatusNotice);
    if (templateMeta?.translationStatusNotice) notices.push(templateMeta.translationStatusNotice);

    return {
        entries,
        changedCount: entries.filter((entry) => entry.rename && !entry.skipped).length,
        skippedCount: entries.filter((entry) => entry.skipped).length,
        effectiveTemplate,
        usedMetaVars,
        usesTitleZh,
        fetchableMissingCodes,
        translatableMissingCodes,
        partialMissingCount,
        partialMissingVars,
        borrowedParentCount,
        dedupedCount,
        notices,
    };
}

/** Format rename comparison entries as plain text (`old → new`).
 * @param {readonly Record<string, any>[]} entries
 */
export function formatRenameCompareText(entries) {
    const list = Array.isArray(entries) ? entries : [];
    return list.map((entry) => {
        const before = String(entry?.originalName ?? "");
        const after = String(entry?.targetName ?? before);
        if (entry?.skipped) {
            return entry.reason === "empty-target"
                ? `${before} （跳过：模板渲染为空，缺所需变量）`
                : `${before} （跳过：未识别番号）`;
        }
        if (!entry?.rename || before === after) return `${before} （无变化）`;
        return `${before} → ${after}`;
    }).join("\n");
}

/** Build UTF-8 BOM prefixed TXT content for Excel/Notepad compatibility.
 * @param {readonly Record<string, any>[]} entries
 */
export function buildRenameCompareTxtContent(entries) {
    return `${UTF8_BOM}${formatRenameCompareText(entries)}`;
}

/** Build a UTF-8 BOM Blob for `Rename_Compare.txt`.
 * @param {readonly Record<string, any>[]} entries
 */
export function buildRenameCompareTxtBlob(entries) {
    return new Blob([buildRenameCompareTxtContent(entries)], { type: "text/plain;charset=utf-8" });
}

/** Copy plain text rename comparison table via clipboard API.
 * @param {readonly Record<string, any>[]} entries
 * @param {{clipboard?: {writeText?: (text: string) => Promise<void>} | null}} [options]
 */
export async function copyRenameCompareText(entries, { clipboard = globalThis.navigator?.clipboard } = {}) {
    const text = formatRenameCompareText(entries);
    if (typeof clipboard?.writeText !== "function") {
        return { ok: false, text, error: "当前环境不支持剪贴板写入" };
    }
    try {
        await clipboard.writeText(text);
        return { ok: true, text };
    } catch (error) {
        return {
            ok: false,
            text,
            error: redactSensitiveXmlTags(error instanceof Error ? error.message : String(error ?? "复制失败")),
        };
    }
}

/** Trigger safe download of UTF-8 BOM `Rename_Compare.txt` and revoke its object URL.
 * @param {readonly Record<string, any>[]} entries
 * @param {{document: Document, URL?: {createObjectURL: (blob: Blob) => string, revokeObjectURL: (url: string) => void}, filename?: string}} options
 */
export function exportRenameCompareTxt(entries, {
    document,
    URL: urlApi = globalThis.URL,
    filename = RENAME_COMPARE_FILENAME,
}) {
    const blob = buildRenameCompareTxtBlob(entries);
    const objectUrl = urlApi.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    link.rel = "noopener";
    document.body?.append(link);
    try {
        link.click();
    } finally {
        link.remove();
        urlApi.revokeObjectURL(objectUrl);
    }
    return { ok: true, filename, size: blob.size };
}

/** Execute confirmed rename entries sequentially with abort support and XML redaction.
 * @param {{
 *   entries: readonly Record<string, any>[],
 *   offline: any,
 *   expectedAccountId?: string,
 *   scope?: any,
 *   onProgress?: (info: {done: number, total: number, entry: Record<string, any>}) => void,
 * }} options
 */
export async function executeRenamePlan({ entries, offline, expectedAccountId = "", scope, onProgress }) {
    const actionable = (Array.isArray(entries) ? entries : []).filter((entry) => entry && entry.rename && !entry.skipped && entry.id);
    /** @type {Record<string, any>[]} */ const succeeded = [];
    /** @type {Array<{entry: Record<string, any>, error: string}>} */ const failed = [];
    /** @type {Record<string, any>} */ const ctx = { scope };
    if (expectedAccountId) ctx.expectedAccountId = expectedAccountId;

    for (let i = 0; i < actionable.length; i += 1) {
        const entry = actionable[i];
        if (scope?.signal?.aborted) {
            failed.push({ entry, error: "已中止" });
            break;
        }
        try {
            await offline.renameFile("one115", String(entry.id), String(entry.targetName), ctx);
            succeeded.push(entry);
        } catch (error) {
            const msg = redactSensitiveXmlTags(error instanceof Error ? error.message : String(error ?? "重命名失败"));
            failed.push({ entry, error: msg });
        }
        onProgress?.({ done: i + 1, total: actionable.length, entry });
    }
    return { succeeded, failed };
}

/** @param {readonly Record<string, any>[]} entries @returns {RenameComparePlan} */
function wrapEntriesAsFallbackPlan(entries) {
    const list = Array.isArray(entries) ? [...entries] : [];
    return {
        entries: list,
        changedCount: list.filter((item) => item?.rename && !item?.skipped).length,
        skippedCount: list.filter((item) => item?.skipped).length,
        effectiveTemplate: "${code}${suffix}",
        usedMetaVars: [],
        usesTitleZh: false,
        fetchableMissingCodes: [],
        translatableMissingCodes: [],
        partialMissingCount: 0,
        partialMissingVars: [],
        borrowedParentCount: list.filter((item) => item?.borrowedFromParent).length,
        dedupedCount: list.filter((item) => item?.deduped).length,
        notices: [],
    };
}

/**
 * Create an updatable rename-compare dialog controller preserving user selection across auto/manual refreshes.
 * @param {{
 *   document: Document,
 *   entries?: readonly Record<string, any>[],
 *   plan?: RenameComparePlan,
 *   scope?: { signal?: AbortSignal },
 *   styles?: { register?: (id: string, css: string) => () => void } | null,
 *   autoFetchOnOpen?: boolean,
 *   onCopy?: (entries: Record<string, any>[]) => unknown,
 *   onExport?: (entries: Record<string, any>[]) => unknown,
 *   onConfirm?: (selected: Record<string, any>[]) => unknown,
 *   onCancel?: () => unknown,
 *   onFetchMeta?: (context?: { onProgress?: (text: string) => void }) => Promise<FetchMetaResult>,
 * }} options
 * @returns {{ root: HTMLDivElement, update: (nextPlan: RenameComparePlan) => void, triggerAutoFetch: () => Promise<void> }}
 */
export function createRenameCompareDialogController({
    document,
    entries = [],
    plan,
    scope,
    styles = null,
    autoFetchOnOpen = false,
    onCopy,
    onExport,
    onConfirm,
    onCancel,
    onFetchMeta,
}) {
    ensureOne15WebRenameDialogStyles(document, styles);

    /** @type {RenameComparePlan} */
    let currentPlan = plan ?? wrapEntriesAsFallbackPlan(entries);
    /** @type {Array<{ entry: Record<string, any>, checkbox: HTMLInputElement, status: HTMLElement }>} */
    let rowControls = [];
    let isFetching = false;
    /** @type {Map<string, boolean>} */
    const selectedByKey = new Map();

    const root = document.createElement("div");
    root.className = "jhs-115-rename-compare jhs-ui";

    const toolbar = document.createElement("div");
    toolbar.className = "jhs-115-rename-compare__toolbar";

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "jhs-btn jhs-btn--secondary";
    copyBtn.dataset.action = "copy";
    copyBtn.textContent = "复制对比";

    const exportBtn = document.createElement("button");
    exportBtn.type = "button";
    exportBtn.className = "jhs-btn jhs-btn--secondary";
    exportBtn.dataset.action = "export";
    exportBtn.textContent = "导出 TXT";

    const fetchMetaBtn = document.createElement("button");
    fetchMetaBtn.type = "button";
    fetchMetaBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
    fetchMetaBtn.dataset.action = "fetch-meta";
    fetchMetaBtn.hidden = true;
    fetchMetaBtn.textContent = "重新拉取 / 重试补全";

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "jhs-btn jhs-btn--primary";
    confirmBtn.dataset.action = "confirm";
    confirmBtn.textContent = "确认改名";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "jhs-btn jhs-btn--secondary";
    cancelBtn.dataset.action = "cancel";
    cancelBtn.textContent = "取消";

    toolbar.append(copyBtn, exportBtn, fetchMetaBtn, confirmBtn, cancelBtn);

    const metaSection = document.createElement("div");
    metaSection.className = "jhs-115-rename-compare__meta";
    const templateEl = document.createElement("p");
    templateEl.className = "jhs-115-rename-compare__template";
    const noticesEl = document.createElement("div");
    noticesEl.className = "jhs-115-rename-compare__notices";
    metaSection.append(templateEl, noticesEl);

    const inlineErrorEl = document.createElement("div");
    inlineErrorEl.className = "jhs-115-rename-compare__error";
    inlineErrorEl.setAttribute("role", "alert");
    inlineErrorEl.hidden = true;

    const summary = document.createElement("p");
    summary.className = "jhs-115-rename-compare__summary";
    summary.setAttribute("role", "status");

    const listEl = document.createElement("div");
    listEl.className = "jhs-115-rename-compare__list";

    root.append(toolbar, metaSection, inlineErrorEl, summary, listEl);

    const showInlineError = (/** @type {string} */ message) => {
        inlineErrorEl.textContent = message;
        inlineErrorEl.hidden = !message;
    };

    const syncFetchBtnState = () => {
        const hasMetaVars = Array.isArray(currentPlan.usedMetaVars) && currentPlan.usedMetaVars.length > 0;
        const hasFetchable = Array.isArray(currentPlan.fetchableMissingCodes) && currentPlan.fetchableMissingCodes.length > 0;
        const hasTranslatable = Array.isArray(currentPlan.translatableMissingCodes) && currentPlan.translatableMissingCodes.length > 0;
        fetchMetaBtn.hidden = !onFetchMeta || !hasMetaVars;
        fetchMetaBtn.disabled = isFetching || (!hasFetchable && !hasTranslatable);
        fetchMetaBtn.setAttribute("aria-busy", isFetching ? "true" : "false");
        fetchMetaBtn.textContent = isFetching ? "补全中…" : "重新拉取 / 重试补全";
    };

    const getRowSelectionKey = (/** @type {Record<string, any>} */ entry) => String(entry.id || entry.originalName || "");

    const syncSelectedFromDom = () => {
        for (const { entry, checkbox } of rowControls) {
            if (checkbox.disabled) continue;
            const key = getRowSelectionKey(entry);
            if (key) selectedByKey.set(key, checkbox.checked);
        }
    };

    const formatEntryStatusText = (/** @type {Record<string, any>} */ entry) => {
        const parts = [
            entry.skipped
                ? (entry.reason === "empty-target" ? "跳过（模板渲染为空，缺所需变量）" : "跳过（未识别番号）")
                : (entry.rename ? "待执行" : "无需修改"),
        ];
        if (entry.borrowedFromParent && entry.borrowedParentCode) {
            parts.push(`借用父目录番号 ${entry.borrowedParentCode}`);
        }
        if (entry.deduped) parts.push("冲突退化：已按自然序追加序号");
        if (Array.isArray(entry.missingMetaVars) && entry.missingMetaVars.length > 0) {
            parts.push(`缺 ${entry.missingMetaVars.join("、")}，已留空`);
        }
        if (entry.alphaDiscDisambiguated) parts.push("按同目录 A/B/C 序列识别为分碟");
        return parts.join(" · ");
    };

    const update = (/** @type {RenameComparePlan} */ nextPlan) => {
        showInlineError("");
        syncSelectedFromDom();
        currentPlan = nextPlan;
        const tpl = String(currentPlan.effectiveTemplate || "${code}${suffix}");
        templateEl.textContent = `当前模板：${tpl}（留空回退规则：默认 \${code}\${suffix}）`;
        noticesEl.replaceChildren();
        for (const notice of Array.isArray(currentPlan.notices) ? currentPlan.notices : []) {
            const p = document.createElement("p");
            p.className = `jhs-115-rename-compare__notice is-${notice.level || "info"}`;
            p.textContent = String(notice.text ?? "");
            noticesEl.append(p);
        }
        const listData = Array.isArray(currentPlan.entries) ? currentPlan.entries : [];
        const changedTotal = listData.filter((item) => item.rename && !item.skipped).length;
        const skippedTotal = listData.filter((item) => item.skipped).length;
        summary.textContent = `共 ${listData.length} 项：待改名 ${changedTotal} 项，跳过 ${skippedTotal} 项。`;
        listEl.replaceChildren();
        rowControls = listData.map((entry) => {
            const row = document.createElement("label");
            row.className = "jhs-115-rename-compare__row";
            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.className = "jhs-checkbox";
            const selectable = Boolean(entry.rename && !entry.skipped && entry.id);
            const key = getRowSelectionKey(entry);
            checkbox.disabled = !selectable;
            checkbox.checked = selectable ? (selectedByKey.has(key) ? Boolean(selectedByKey.get(key)) : true) : false;
            checkbox.addEventListener("change", () => {
                if (!checkbox.disabled && key) selectedByKey.set(key, checkbox.checked);
            });
            const body = document.createElement("span");
            body.className = "jhs-115-rename-compare__body";
            const before = document.createElement("span");
            before.className = "jhs-115-rename-compare__before";
            before.textContent = String(entry.originalName ?? "");
            const after = document.createElement("strong");
            after.className = "jhs-115-rename-compare__after";
            after.textContent = `→ ${String(entry.targetName ?? entry.originalName ?? "")}`;
            const status = document.createElement("span");
            status.className = "jhs-115-rename-compare__status";
            status.textContent = formatEntryStatusText(entry);
            body.append(before, after, status);
            row.append(checkbox, body);
            listEl.append(row);
            return { entry, checkbox, status };
        });
        syncFetchBtnState();
    };

    const runFetchMeta = async () => {
        if (isFetching || !onFetchMeta || scope?.signal?.aborted || !root.isConnected) return;
        isFetching = true;
        syncFetchBtnState();
        try {
            const result = await onFetchMeta({
                onProgress: (text) => {
                    if (root.isConnected && !scope?.signal?.aborted && summary.isConnected) {
                        summary.textContent = text;
                    }
                },
            });
            if (result?.stoppedReason === "aborted" || scope?.signal?.aborted || !root.isConnected) return;
            if (result?.plan) update(result.plan);
            if (result?.summaryText && summary.isConnected) summary.textContent = result.summaryText;
        } catch (err) {
            if (isAbortError(err) || scope?.signal?.aborted || !root.isConnected) return;
            const safeMsg = redactSensitiveXmlTags(err instanceof Error ? err.message : String(err ?? "自动补全失败"));
            showInlineError(`自动补全/重试失败：${safeMsg}。请稍后点击「重新拉取 / 重试补全」。`);
        } finally {
            isFetching = false;
            if (root.isConnected) {
                syncFetchBtnState();
                if (scope?.signal?.aborted) fetchMetaBtn.disabled = true;
            }
        }
    };

    const triggerAutoFetch = () => {
        if (!autoFetchOnOpen || !onFetchMeta) return Promise.resolve();
        const hasWork = (Array.isArray(currentPlan.fetchableMissingCodes) && currentPlan.fetchableMissingCodes.length > 0)
            || (Array.isArray(currentPlan.translatableMissingCodes) && currentPlan.translatableMissingCodes.length > 0);
        if (!hasWork) return Promise.resolve();
        return runFetchMeta();
    };

    copyBtn.addEventListener("click", () => {
        const activeEntries = Array.isArray(currentPlan.entries) ? currentPlan.entries : [];
        void Promise.resolve(onCopy ? onCopy(activeEntries) : copyRenameCompareText(activeEntries)).then((/** @type {any} */ res) => {
            summary.textContent = res && res.ok === false ? "复制对比失败" : "已复制对比表";
        });
    });
    exportBtn.addEventListener("click", () => {
        const activeEntries = Array.isArray(currentPlan.entries) ? currentPlan.entries : [];
        const applyExportStatus = (/** @type {any} */ res) => {
            if (res && res.ok === false) {
                summary.textContent = String(res.message || res.error || "导出失败或已取消");
                return;
            }
            summary.textContent = `已导出 ${RENAME_COMPARE_FILENAME}`;
        };
        const result = onExport ? onExport(activeEntries) : exportRenameCompareTxt(activeEntries, { document });
        if (result && typeof /** @type {any} */ (result).then === "function") {
            void Promise.resolve(result).then(applyExportStatus);
        } else {
            applyExportStatus(result);
        }
    });
    fetchMetaBtn.addEventListener("click", () => { void runFetchMeta(); });
    confirmBtn.addEventListener("click", () => {
        const selected = rowControls.filter(({ checkbox }) => checkbox.checked && !checkbox.disabled).map(({ entry }) => entry);
        onConfirm?.(selected);
    });
    cancelBtn.addEventListener("click", () => {
        onCancel?.();
    });

    update(currentPlan);
    return { root, update, triggerAutoFetch };
}

/**
 * Backward-compatible adapter accepting `{ document, entries, ... }` or `{ document, plan, ... }`.
 * @param {{
 *   document: Document,
 *   entries?: readonly Record<string, any>[],
 *   plan?: RenameComparePlan,
 *   scope?: { signal?: AbortSignal },
 *   styles?: { register?: (id: string, css: string) => () => void } | null,
 *   autoFetchOnOpen?: boolean,
 *   onCopy?: (entries: Record<string, any>[]) => unknown,
 *   onExport?: (entries: Record<string, any>[]) => unknown,
 *   onConfirm?: (selected: Record<string, any>[]) => unknown,
 *   onCancel?: () => unknown,
 *   onFetchMeta?: (context?: { onProgress?: (text: string) => void }) => Promise<FetchMetaResult>,
 * }} options
 * @returns {HTMLDivElement}
 */
export function renderRenameCompareDialogContent(options) {
    return createRenameCompareDialogController(options).root;
}
