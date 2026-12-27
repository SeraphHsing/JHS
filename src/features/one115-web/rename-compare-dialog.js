// @ts-check
import { redactSensitiveXmlTags } from "../../core/one-one-five-diagnostic-redact.js";
import {
    build115TemplateFields,
    dedupe115TargetNames,
    detect115SuffixTags,
    extractLocal115Code,
    render115Template,
    resolve115FileRename,
} from "../../core/one-one-five-organize-rules.js";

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

/**
 * Build a pure local 20-variable rename comparison plan without any 115 write API side effects.
 * @param {readonly Record<string, any>[]} items
 * @param {{
 *   template?: string,
 *   metaByCode?: Record<string, Record<string, any>>,
 *   forceLtx?: boolean,
 *   maxLength?: number,
 *   existingNames?: Iterable<string>,
 * }} [options]
 */
export function buildRenameComparePlan(items, {
    template = "${code}${suffix}",
    metaByCode = {},
    forceLtx = false,
    maxLength,
    existingNames = [],
} = {}) {
    const list = Array.isArray(items) ? items : [];
    const safeTemplate = String(template || "${code}${suffix}").trim() || "${code}${suffix}";
    const drafts = list.map((item) => {
        const originalName = String(item?.name ?? "");
        const isFolder = Boolean(item?.isFolder);
        const fileId = isFolder ? "" : String(item?.fileId ?? "");
        const folderId = isFolder ? String(item?.folderId ?? item?.folderCid ?? "") : String(item?.parentFolderId ?? "");
        const id = isFolder ? folderId : fileId;
        const code = extractLocal115Code(originalName);
        const tags = code ? detect115SuffixTags(originalName, code, { forceLtx }) : [];
        const meta = code && metaByCode && typeof metaByCode === "object" ? (metaByCode[code] ?? {}) : {};
        const resolved = isFolder
            ? null
            : resolve115FileRename(originalName, meta, { template: safeTemplate, forceLtx, maxLength });
        const previewFields = code ? build115TemplateFields(originalName, meta, { forceLtx, tags }) : null;
        const folderTarget = isFolder && previewFields
            ? render115Template(safeTemplate, previewFields, { maxLength, ext: "" })
            : "";
        const skipped = isFolder ? (!code || !folderTarget) : Boolean(resolved?.skipped);
        const reason = isFolder ? (!code ? "unverified" : (!folderTarget ? "empty-target" : "")) : String(resolved?.reason ?? "");
        const previewTarget = skipped
            ? originalName
            : isFolder
                ? folderTarget
                : (resolved?.targetName || (previewFields ? render115Template(safeTemplate, previewFields, { maxLength }) : originalName));
        return {
            id,
            fileId,
            folderId,
            isFolder,
            originalName,
            targetName: previewTarget || originalName,
            code,
            tags,
            rename: !skipped && Boolean(previewTarget && previewTarget !== originalName),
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
            rename: next.targetName !== next.originalName,
        };
    });

    return {
        entries,
        changedCount: entries.filter((entry) => entry.rename && !entry.skipped).length,
        skippedCount: entries.filter((entry) => entry.skipped).length,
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
        if (entry?.skipped) return `${before} （跳过：未识别番号）`;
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

/**
 * Render the pure-DOM rename compare dialog (zero innerHTML).
 * @param {{
 *   document: Document,
 *   entries: readonly Record<string, any>[],
 *   styles?: {register?: (id: string, css: string) => () => void} | null,
 *   onCopy?: (entries: readonly Record<string, any>[]) => unknown,
 *   onExport?: (entries: readonly Record<string, any>[]) => unknown,
 *   onConfirm?: (selectedEntries: Record<string, any>[]) => unknown,
 *   onCancel?: () => unknown,
 * }} options
 */
export function renderRenameCompareDialogContent({
    document,
    entries,
    styles = null,
    onCopy,
    onExport,
    onConfirm,
    onCancel,
}) {
    ensureOne15WebRenameDialogStyles(document, styles);
    const listData = Array.isArray(entries) ? entries : [];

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

    toolbar.append(copyBtn, exportBtn, confirmBtn, cancelBtn);

    const summary = document.createElement("p");
    summary.className = "jhs-115-rename-compare__summary";
    summary.setAttribute("role", "status");
    const changedTotal = listData.filter((item) => item.rename && !item.skipped).length;
    const skippedTotal = listData.filter((item) => item.skipped).length;
    summary.textContent = `共 ${listData.length} 项：待改名 ${changedTotal} 项，跳过 ${skippedTotal} 项。`;

    const listEl = document.createElement("div");
    listEl.className = "jhs-115-rename-compare__list";

    const rowControls = listData.map((entry) => {
        const row = document.createElement("label");
        row.className = "jhs-115-rename-compare__row";

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.className = "jhs-checkbox";
        const selectable = Boolean(entry.rename && !entry.skipped && entry.id);
        checkbox.disabled = !selectable;
        checkbox.checked = selectable;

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
        status.textContent = entry.skipped ? "跳过（未识别番号）" : entry.rename ? "待执行" : "无需修改";

        body.append(before, after, status);
        row.append(checkbox, body);
        listEl.append(row);
        return { entry, checkbox, status };
    });

    copyBtn.addEventListener("click", () => {
        void Promise.resolve(onCopy ? onCopy(listData) : copyRenameCompareText(listData)).then((/** @type {any} */ res) => {
            summary.textContent = res && res.ok === false ? "复制对比失败" : "已复制对比表";
        });
    });
    exportBtn.addEventListener("click", () => {
        const applyExportStatus = (/** @type {any} */ res) => {
            if (res && res.ok === false) {
                summary.textContent = String(res.message || res.error || "导出失败或已取消");
                return;
            }
            summary.textContent = `已导出 ${RENAME_COMPARE_FILENAME}`;
        };
        const result = onExport ? onExport(listData) : exportRenameCompareTxt(listData, { document });
        if (result && typeof /** @type {any} */ (result).then === "function") {
            void Promise.resolve(result).then(applyExportStatus);
        } else {
            applyExportStatus(result);
        }
    });
    confirmBtn.addEventListener("click", () => {
        const selected = rowControls.filter(({ checkbox }) => checkbox.checked && !checkbox.disabled).map(({ entry }) => entry);
        onConfirm?.(selected);
    });
    cancelBtn.addEventListener("click", () => {
        onCancel?.();
    });

    root.append(toolbar, summary, listEl);
    return root;
}
