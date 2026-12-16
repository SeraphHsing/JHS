// @ts-check

import { parseBooleanSetting } from "../../core/feature-helpers.js";
import { build115TemplateFields, render115DirPath, render115Template } from "../../core/one-one-five-organize-rules.js";
import { getRegisteredOne15SubdialogEntries, registerOne115SubdialogEntry } from "./one115-subdialogs.js";

export const ONE115_ORGANIZE_SUBDIALOG_ID = "organize";
export const ONE115_ORGANIZE_SUBDIALOG_STYLE_ID = "jhs-115-organize-subdialog-style";

const ONE115_ORGANIZE_DIR_DEFAULT = "云下载/${actor}";
const ONE115_ORGANIZE_FOLDER_DEFAULT = "${code}${suffix}";
const ONE115_ORGANIZE_RENAME_DEFAULT = "${code}${suffix}";
const ONE115_ORGANIZE_PREVIEW_SAMPLE = Object.freeze({
    fileName: "start-657-4K-C.mp4",
    meta: Object.freeze({
        code: "START-657",
        title: "START-657 秘密の残業レッスン",
        titleZh: "秘密加班课程",
        actors: ["小湊よつ葉"],
        maker: "SOD Create",
        series: "STARTER",
        date: "2026-01-15",
    }),
});
const ONE115_ORGANIZE_MIN_SIZE_DEFAULT = 150;
const ONE115_ORGANIZE_MIN_SIZE_MAX = 100000;
const ONE115_ORGANIZE_PATH_MAX_LENGTH = 240;
const INVALID_CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const INVALID_PATH_CHARS = /[\\:*?"<>|]/;

export const ONE115_ORGANIZE_SETTING_KEYS = Object.freeze([
    "enable115OfflineOrganize",
    "enable115OfflineAutoOrganize",
    "oneOneFiveOfflineDirTemplate",
    "oneOneFiveOfflineFolderTemplate",
    "enable115OfflineFlatten",
    "oneOneFiveOfflineMinSizeMb",
    "oneOneFiveRenameTemplate",
]);

export const ONE115_RENAME_TEMPLATE_VARIABLES = Object.freeze([
    Object.freeze({ token: "${code}", label: "番号" }),
    Object.freeze({ token: "${prefix}", label: "厂商前缀" }),
    Object.freeze({ token: "${c}", label: "中字标记" }),
    Object.freeze({ token: "${crack}", label: "破解标记" }),
    Object.freeze({ token: "${ltx}", label: "无码流出" }),
    Object.freeze({ token: "${leak}", label: "泄密标记" }),
    Object.freeze({ token: "${vr}", label: "VR 标记" }),
    Object.freeze({ token: "${res}", label: "分辨率" }),
    Object.freeze({ token: "${fps}", label: "帧率" }),
    Object.freeze({ token: "${disc}", label: "分碟/分段" }),
    Object.freeze({ token: "${tags}", label: "属性标签串" }),
    Object.freeze({ token: "${suffix}", label: "完整后缀" }),
    Object.freeze({ token: "${title}", label: "原标题" }),
    Object.freeze({ token: "${titlezh}", label: "中文标题" }),
    Object.freeze({ token: "${actor}", label: "主演员" }),
    Object.freeze({ token: "${actors}", label: "全部演员" }),
    Object.freeze({ token: "${maker}", label: "片商" }),
    Object.freeze({ token: "${series}", label: "系列" }),
    Object.freeze({ token: "${date}", label: "发行日期" }),
    Object.freeze({ token: "${year}", label: "年份" }),
]);

export const ONE115_ORGANIZE_SUBDIALOG_STYLES = `
.jhs-115-organize-form {
    display: grid;
    gap: var(--jhs-space-3);
}
.jhs-115-organize-section {
    display: grid;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface-2);
}
.jhs-115-organize-section__title {
    margin: 0;
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
}
.jhs-115-organize-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--jhs-space-2) var(--jhs-space-3);
    min-height: var(--jhs-control-height);
}
.jhs-115-organize-row--stacked {
    grid-template-columns: minmax(0, 1fr);
    align-items: stretch;
    gap: var(--jhs-space-1);
}
.jhs-115-organize-row__copy {
    display: grid;
    gap: var(--jhs-space-half);
    min-width: 0;
}
.jhs-115-organize-row__label {
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
}
.jhs-115-organize-row__desc {
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-organize-row.is-disabled .jhs-115-organize-row__label,
.jhs-115-organize-row.is-disabled .jhs-115-organize-row__desc {
    color: var(--jhs-text-disabled);
}
.jhs-115-organize-row .jhs-field {
    width: 100%;
    max-width: none;
}
.jhs-115-organize-row__number {
    width: 132px;
}
.jhs-115-organize-hint {
    margin: 0;
    padding: var(--jhs-space-1) var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-organize-hint[hidden] {
    display: none;
}
.jhs-115-organize-vars {
    display: grid;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface);
}
.jhs-115-organize-vars__list {
    display: flex;
    flex-wrap: wrap;
    gap: var(--jhs-space-1);
}
.jhs-115-organize-var-chip {
    display: inline-flex;
    align-items: center;
    gap: var(--jhs-space-1);
    min-height: 26px;
    padding: 2px var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-pill);
    background: var(--jhs-surface-2);
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-tight);
    cursor: pointer;
}
.jhs-115-organize-var-chip:hover {
    border-color: var(--jhs-accent);
    background: var(--jhs-accent-tint);
    color: var(--jhs-accent);
}
.jhs-115-organize-var-chip code {
    font-family: var(--jhs-font-mono);
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-organize-preview {
    display: grid;
    gap: var(--jhs-space-1);
    padding: var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
}
.jhs-115-organize-preview__title {
    margin: 0;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
}
.jhs-115-organize-preview__rows {
    display: grid;
    gap: var(--jhs-space-half);
}
.jhs-115-organize-preview__row {
    display: grid;
    grid-template-columns: 64px minmax(0, 1fr);
    align-items: baseline;
    gap: var(--jhs-space-2);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-organize-preview__key {
    color: var(--jhs-text-muted);
}
.jhs-115-organize-preview__val {
    color: var(--jhs-text);
    font-family: var(--jhs-font-mono);
    overflow-wrap: anywhere;
}
@media (max-width:767px), (max-height:480px) and (pointer:coarse) {
    .jhs-115-organize-row__number {
        width: 100%;
    }
    .jhs-115-organize-var-chip {
        min-height: var(--jhs-touch-target);
    }
}
`;

/** Inject organize subdialog styles once per document.
 * @param {Document | null | undefined} doc
 * @param {import("../../core/lifecycle-scope.js").LifecycleScope | null} [scope]
 */
export function ensureOne15OrganizeSubdialogStyles(doc, scope = null) {
    if (!doc?.head || doc.getElementById(ONE115_ORGANIZE_SUBDIALOG_STYLE_ID)) return () => {};
    const style = doc.createElement("style");
    style.id = ONE115_ORGANIZE_SUBDIALOG_STYLE_ID;
    style.textContent = ONE115_ORGANIZE_SUBDIALOG_STYLES;
    doc.head.append(style);
    const cleanup = () => style.remove();
    scope?.addCleanup?.(cleanup);
    return cleanup;
}

/** Validate a 115 template path value without importing service modules.
 * @param {unknown} rawValue
 * @param {string} label
 * @param {boolean} allowSlash
 * @returns {string | null} Error message or null when valid
 */
function validatePathTemplate(rawValue, label, allowSlash) {
    if (typeof rawValue !== "string") return `${label}必须是文本`;
    const trimmed = rawValue.trim();
    if (!trimmed) return null;
    if (INVALID_CONTROL_CHARS.test(trimmed)) return `${label}不能包含控制字符`;
    if (trimmed.length > ONE115_ORGANIZE_PATH_MAX_LENGTH) return `${label}长度不能超过 ${ONE115_ORGANIZE_PATH_MAX_LENGTH} 个字符`;
    if (trimmed.includes("..") || INVALID_PATH_CHARS.test(trimmed)) return `${label}包含非法路径字符`;
    if (!allowSlash && trimmed.includes("/")) return `${label}不能包含 /`;
    const segments = trimmed.split("/").map((segment) => segment.trim()).filter(Boolean);
    if (!segments.length || segments.some((segment) => segment === "." || segment === "..")) return `${label}路径无效`;
    return null;
}

/** Validate minimum retained video size input in MB.
 * @param {string} rawValue
 * @returns {{ valid: true, value: number } | { valid: false, message: string }}
 */
function parseMinSizeMbInput(rawValue) {
    const trimmed = rawValue.trim();
    if (!trimmed) return { valid: false, message: "最小视频体积不能为空（设为 0 表示不按体积清理）" };
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || !Number.isSafeInteger(parsed)) {
        return { valid: false, message: "最小视频体积必须是整数（MB）" };
    }
    if (parsed < 0 || parsed > ONE115_ORGANIZE_MIN_SIZE_MAX) {
        return { valid: false, message: `最小视频体积需在 0–${ONE115_ORGANIZE_MIN_SIZE_MAX} MB 之间` };
    }
    return { valid: true, value: parsed };
}

/** Format concise status summary for the cloud-115 subdialog card.
 * @param {Record<string, any>} snapshot
 */
export function formatOne15OrganizeSummary(snapshot = {}) {
    if (!parseBooleanSetting(snapshot.enable115OfflineOrganize, false)) return "未开启";
    return parseBooleanSetting(snapshot.enable115OfflineAutoOrganize, false) ? "已开启 · 自动" : "已开启 · 手动";
}

/** Build a labelled field row inside the organize subdialog.
 * @param {Document} doc
 * @param {string} key
 * @param {string} labelText
 * @param {string} descText
 * @param {HTMLElement} control
 * @param {boolean} stacked
 */
function buildFormRow(doc, key, labelText, descText, control, stacked) {
    const row = doc.createElement("label");
    row.className = stacked ? "jhs-115-organize-row jhs-115-organize-row--stacked" : "jhs-115-organize-row";
    row.setAttribute("data-jhs-organize-row", key);

    const copy = doc.createElement("span");
    copy.className = "jhs-115-organize-row__copy";
    const label = doc.createElement("span");
    label.className = "jhs-115-organize-row__label";
    label.textContent = labelText;
    copy.append(label);
    if (descText) {
        const desc = doc.createElement("span");
        desc.className = "jhs-115-organize-row__desc";
        desc.textContent = descText;
        copy.append(desc);
    }

    control.setAttribute("data-jhs-organize-field", key);
    row.append(copy, control);
    return row;
}

/** Render the 7-field organize subdialog body.
 * @param {import("./one115-subdialogs.js").One115SubdialogRenderContext} context
 */
function renderOrganizeSubdialogBody({ document: doc, body, draft, scope }) {
    ensureOne15OrganizeSubdialogStyles(doc, scope);

    draft.enable115OfflineOrganize = parseBooleanSetting(draft.enable115OfflineOrganize, false);
    draft.enable115OfflineAutoOrganize = parseBooleanSetting(draft.enable115OfflineAutoOrganize, false);
    draft.enable115OfflineFlatten = parseBooleanSetting(draft.enable115OfflineFlatten, false);
    if (typeof draft.oneOneFiveOfflineDirTemplate !== "string") draft.oneOneFiveOfflineDirTemplate = ONE115_ORGANIZE_DIR_DEFAULT;
    if (typeof draft.oneOneFiveOfflineFolderTemplate !== "string") draft.oneOneFiveOfflineFolderTemplate = ONE115_ORGANIZE_FOLDER_DEFAULT;
    if (typeof draft.oneOneFiveRenameTemplate !== "string") draft.oneOneFiveRenameTemplate = "";
    if (!Number.isSafeInteger(Number(draft.oneOneFiveOfflineMinSizeMb))) {
        draft.oneOneFiveOfflineMinSizeMb = ONE115_ORGANIZE_MIN_SIZE_DEFAULT;
    }

    const form = doc.createElement("div");
    form.className = "jhs-115-organize-form";

    const createSwitch = (/** @type {boolean} */ checked) => {
        const input = doc.createElement("input");
        input.type = "checkbox";
        input.className = "jhs-switch mini-switch";
        input.setAttribute("role", "switch");
        input.checked = checked;
        return input;
    };
    const createText = (/** @type {string} */ value, /** @type {string} */ placeholder) => {
        const input = doc.createElement("input");
        input.type = "text";
        input.className = "jhs-field";
        input.value = value;
        input.placeholder = placeholder;
        return input;
    };

    const masterSwitch = createSwitch(draft.enable115OfflineOrganize);
    const autoSwitch = createSwitch(draft.enable115OfflineAutoOrganize);
    const dirInput = createText(draft.oneOneFiveOfflineDirTemplate, ONE115_ORGANIZE_DIR_DEFAULT);
    const folderInput = createText(draft.oneOneFiveOfflineFolderTemplate, ONE115_ORGANIZE_FOLDER_DEFAULT);
    const flattenSwitch = createSwitch(draft.enable115OfflineFlatten);
    const minSizeInput = doc.createElement("input");
    minSizeInput.type = "number";
    minSizeInput.className = "jhs-field jhs-115-organize-row__number";
    minSizeInput.min = "0";
    minSizeInput.max = String(ONE115_ORGANIZE_MIN_SIZE_MAX);
    minSizeInput.step = "1";
    minSizeInput.value = String(draft.oneOneFiveOfflineMinSizeMb);
    const renameInput = createText(draft.oneOneFiveRenameTemplate, "留空沿用默认规则，如 ${code}${suffix}");

    const switchSection = doc.createElement("section");
    switchSection.className = "jhs-115-organize-section";
    const switchTitle = doc.createElement("h4");
    switchTitle.className = "jhs-115-organize-section__title";
    switchTitle.textContent = "整理模式";
    const masterRow = buildFormRow(doc, "enable115OfflineOrganize", "启用离线后整理", "开启后，左键离线推送自动入队整理目录与文件名", masterSwitch, false);
    const autoRow = buildFormRow(doc, "enable115OfflineAutoOrganize", "全自动清理与改名", "关闭时需在整理面板确认后再删除垃圾文件或重命名", autoSwitch, false);
    const flattenRow = buildFormRow(doc, "enable115OfflineFlatten", "视频并入离线目录", "视频直接落入目标目录，不保留种子外层夹并清理空夹", flattenSwitch, false);
    const minSizeRow = buildFormRow(doc, "oneOneFiveOfflineMinSizeMb", "最小视频体积（MB）", "小于该体积且无外挂字幕的视频视为花絮/广告清理；0 表示不清理", minSizeInput, false);
    switchSection.append(switchTitle, masterRow, autoRow, flattenRow, minSizeRow);

    const templateSection = doc.createElement("section");
    templateSection.className = "jhs-115-organize-section";
    const templateTitle = doc.createElement("h4");
    templateTitle.className = "jhs-115-organize-section__title";
    templateTitle.textContent = "目录与重命名模板";
    const dirRow = buildFormRow(doc, "oneOneFiveOfflineDirTemplate", "离线目录模板", "仅允许使用 / 分隔层级，默认 云下载/${actor}", dirInput, true);
    const folderRow = buildFormRow(doc, "oneOneFiveOfflineFolderTemplate", "外层文件夹模板", "作品外层夹命名模板，默认 ${code}${suffix}（禁止 /）", folderInput, true);
    const flattenHint = doc.createElement("p");
    flattenHint.className = "jhs-115-organize-hint";
    flattenHint.setAttribute("data-jhs-organize-flatten-hint", "");
    flattenHint.textContent = "已启用「视频并入离线目录」，外层文件夹模板暂不生效。";
    const renameRow = buildFormRow(doc, "oneOneFiveRenameTemplate", "重命名模板（联动主面板）", "自动保留扩展名，修改后同步更新云盘主面板重命名模板草稿", renameInput, true);

    const previewBox = doc.createElement("div");
    previewBox.className = "jhs-115-organize-preview";
    previewBox.setAttribute("data-jhs-organize-preview-box", "");
    const previewTitle = doc.createElement("p");
    previewTitle.className = "jhs-115-organize-preview__title";
    previewTitle.textContent = "实时示例预览（示例：START-657 · 秘密の残業レッスン → 秘密加班课程）";
    const previewRows = doc.createElement("div");
    previewRows.className = "jhs-115-organize-preview__rows";
    const buildPreviewLine = (/** @type {string} */ key, /** @type {string} */ labelText) => {
        const line = doc.createElement("div");
        line.className = "jhs-115-organize-preview__row";
        const keyEl = doc.createElement("span");
        keyEl.className = "jhs-115-organize-preview__key";
        keyEl.textContent = labelText;
        const valEl = doc.createElement("code");
        valEl.className = "jhs-115-organize-preview__val";
        valEl.setAttribute("data-jhs-organize-preview", key);
        line.append(keyEl, valEl);
        previewRows.append(line);
        return valEl;
    };
    const previewDirVal = buildPreviewLine("dir", "离线目录");
    const previewFolderVal = buildPreviewLine("folder", "外层夹");
    const previewFileVal = buildPreviewLine("file", "文件名");
    previewBox.append(previewTitle, previewRows);

    templateSection.append(templateTitle, dirRow, folderRow, flattenHint, renameRow, previewBox);

    const varsBox = doc.createElement("section");
    varsBox.className = "jhs-115-organize-vars";
    const varsTitle = doc.createElement("h4");
    varsTitle.className = "jhs-115-organize-section__title";
    varsTitle.textContent = "可用模板变量（点击插入当前焦点模板）";
    const varsList = doc.createElement("div");
    varsList.className = "jhs-115-organize-vars__list";
    /** @type {HTMLInputElement} */
    let activeTemplateInput = renameInput;
    for (const targetInput of [dirInput, folderInput, renameInput]) {
        scope.listen(targetInput, "focus", () => {
            activeTemplateInput = targetInput;
        });
    }
    for (const item of ONE115_RENAME_TEMPLATE_VARIABLES) {
        const chip = doc.createElement("button");
        chip.type = "button";
        chip.className = "jhs-115-organize-var-chip";
        const code = doc.createElement("code");
        code.textContent = item.token;
        const label = doc.createElement("span");
        label.textContent = item.label;
        chip.append(code, label);
        scope.listen(chip, "click", () => {
            const target = !activeTemplateInput.disabled ? activeTemplateInput : renameInput;
            const start = target.selectionStart ?? target.value.length;
            const end = target.selectionEnd ?? target.value.length;
            target.value = `${target.value.slice(0, start)}${item.token}${target.value.slice(end)}`;
            target.focus({ preventScroll: true });
            target.setSelectionRange?.(start + item.token.length, start + item.token.length);
            const InputEventCtor = doc.defaultView?.Event || Event;
            target.dispatchEvent(new InputEventCtor("input", { bubbles: true }));
        });
        varsList.append(chip);
    }
    varsBox.append(varsTitle, varsList);

    form.append(switchSection, templateSection, varsBox);
    body.append(form);

    /** @type {Record<"oneOneFiveOfflineDirTemplate" | "oneOneFiveOfflineFolderTemplate" | "oneOneFiveOfflineMinSizeMb", string>} */
    const rawInputs = {
        oneOneFiveOfflineDirTemplate: dirInput.value,
        oneOneFiveOfflineFolderTemplate: folderInput.value,
        oneOneFiveOfflineMinSizeMb: minSizeInput.value,
    };

    const sampleFields = build115TemplateFields(ONE115_ORGANIZE_PREVIEW_SAMPLE.fileName, ONE115_ORGANIZE_PREVIEW_SAMPLE.meta);
    const sampleExt = ONE115_ORGANIZE_PREVIEW_SAMPLE.fileName.match(/\.[^.]+$/)?.[0] || ".mp4";
    const syncPreview = () => {
        const dirTemplate = dirInput.value.trim() || ONE115_ORGANIZE_DIR_DEFAULT;
        const folderTemplate = folderInput.value.trim() || ONE115_ORGANIZE_FOLDER_DEFAULT;
        const renameTemplate = renameInput.value.trim() || ONE115_ORGANIZE_RENAME_DEFAULT;
        previewDirVal.textContent = render115DirPath(dirTemplate, sampleFields, { fallbackDir: "云下载" }) || "云下载";
        previewFolderVal.textContent = flattenSwitch.checked
            ? "（已并入离线目录，不建外层夹）"
            : (render115Template(folderTemplate, sampleFields) || "START-657-4K-C");
        previewFileVal.textContent = render115Template(renameTemplate, sampleFields, { ext: sampleExt }) || ONE115_ORGANIZE_PREVIEW_SAMPLE.fileName;
    };

    const syncControlStates = () => {
        const organizeEnabled = Boolean(draft.enable115OfflineOrganize);
        const flattenEnabled = Boolean(draft.enable115OfflineFlatten);

        for (const [control, row] of /** @type {Array<[HTMLInputElement, HTMLElement]>} */ ([
            [autoSwitch, autoRow],
            [dirInput, dirRow],
            [flattenSwitch, flattenRow],
            [minSizeInput, minSizeRow],
        ])) {
            control.disabled = !organizeEnabled;
            row.classList.toggle("is-disabled", !organizeEnabled);
        }

        const folderDisabled = !organizeEnabled || flattenEnabled;
        folderInput.disabled = folderDisabled;
        folderRow.classList.toggle("is-disabled", folderDisabled);
        flattenHint.hidden = !(organizeEnabled && flattenEnabled);
        syncPreview();
    };

    scope.listen(masterSwitch, "change", () => {
        draft.enable115OfflineOrganize = masterSwitch.checked;
        syncControlStates();
    });
    scope.listen(autoSwitch, "change", () => {
        draft.enable115OfflineAutoOrganize = autoSwitch.checked;
    });
    scope.listen(flattenSwitch, "change", () => {
        draft.enable115OfflineFlatten = flattenSwitch.checked;
        syncControlStates();
    });
    scope.listen(dirInput, "input", () => {
        rawInputs.oneOneFiveOfflineDirTemplate = dirInput.value;
        draft.oneOneFiveOfflineDirTemplate = dirInput.value.trim();
        syncPreview();
    });
    scope.listen(folderInput, "input", () => {
        rawInputs.oneOneFiveOfflineFolderTemplate = folderInput.value;
        draft.oneOneFiveOfflineFolderTemplate = folderInput.value.trim();
        syncPreview();
    });
    scope.listen(renameInput, "input", () => {
        draft.oneOneFiveRenameTemplate = renameInput.value.trim();
        syncPreview();
    });
    scope.listen(minSizeInput, "input", () => {
        rawInputs.oneOneFiveOfflineMinSizeMb = minSizeInput.value;
        const parsed = parseMinSizeMbInput(minSizeInput.value);
        if (parsed.valid) draft.oneOneFiveOfflineMinSizeMb = parsed.value;
    });

    syncControlStates();

    return {
        validate: () => {
            const dirError = validatePathTemplate(rawInputs.oneOneFiveOfflineDirTemplate, "115 离线目录模板", true);
            if (dirError) return { valid: false, message: dirError, field: dirInput };

            const folderError = validatePathTemplate(rawInputs.oneOneFiveOfflineFolderTemplate, "115 外层文件夹模板", false);
            if (folderError) return { valid: false, message: folderError, field: folderInput };

            const sizeCheck = parseMinSizeMbInput(rawInputs.oneOneFiveOfflineMinSizeMb);
            if (!sizeCheck.valid) return { valid: false, message: sizeCheck.message, field: minSizeInput };

            draft.oneOneFiveOfflineDirTemplate = rawInputs.oneOneFiveOfflineDirTemplate.trim();
            draft.oneOneFiveOfflineFolderTemplate = rawInputs.oneOneFiveOfflineFolderTemplate.trim();
            draft.oneOneFiveRenameTemplate = renameInput.value.trim();
            draft.oneOneFiveOfflineMinSizeMb = sizeCheck.value;
            return null;
        },
    };
}

/** Idempotently register the UI-02(1) 115 offline organize subdialog entry. */
export function ensureOne15OrganizeSubdialogRegistered() {
    const existing = getRegisteredOne15SubdialogEntries().find((entry) => entry.id === ONE115_ORGANIZE_SUBDIALOG_ID);
    if (existing) return existing;

    /** @type {import("./one115-subdialogs.js").One115SubdialogEntry} */
    const entry = {
        id: ONE115_ORGANIZE_SUBDIALOG_ID,
        title: "离线整理规则",
        dialogTitle: "115 离线整理规则",
        keys: [...ONE115_ORGANIZE_SETTING_KEYS],
        summary: formatOne15OrganizeSummary,
        renderBody: renderOrganizeSubdialogBody,
    };
    registerOne115SubdialogEntry(entry);
    return entry;
}
