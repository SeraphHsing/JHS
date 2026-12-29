// @ts-check

import { parseBooleanSetting } from "../../core/feature-helpers.js";
import { getRegisteredOne15SubdialogEntries, registerOne115SubdialogEntry } from "./one115-subdialogs.js";

const ONE115_WEB_INFO_MODES = Object.freeze(["off", "compact", "standard", "full"]);
const ONE115_WEB_INFO_TARGETS = Object.freeze(["all", "video", "folder"]);
const ONE115_WEB_COVER_WIDTH_DEFAULT = 180;
const ONE115_WEB_COVER_WIDTH_MIN = 100;
const ONE115_WEB_COVER_WIDTH_MAX = 400;
const ONE115_WEB_STILLS_WIDTH_DEFAULT = 160;
const ONE115_WEB_STILLS_WIDTH_MIN = 80;
const ONE115_WEB_STILLS_WIDTH_MAX = 360;

/** @param {unknown} value */
function normalizeInfoMode(value) {
    return ONE115_WEB_INFO_MODES.includes(String(value)) ? String(value) : "off";
}

/** @param {unknown} value */
function normalizeInfoTarget(value) {
    return ONE115_WEB_INFO_TARGETS.includes(String(value)) ? String(value) : "all";
}

/** @param {unknown} value @param {number} fallback @param {number} min @param {number} max */
function normalizeWidth(value, fallback, min, max) {
    if (value == null || typeof value === "boolean" || (typeof value === "string" && value.trim() === "")) return fallback;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, Math.round(parsed)));
}

export const ONE115_WEB_SUBDIALOG_ID = "web";
export const ONE115_WEB_SUBDIALOG_STYLE_ID = "jhs-115-web-subdialog-style";

/** @type {ReadonlyArray<[string, string, string]>} */
const MENU_ITEM_DEFS = Object.freeze([
    ["enable115WebMenuMove", "移动并合并", "批量或单条移动并合并目标目录"],
    ["enable115WebMenuOrganize", "按模板整理", "使用 5 模式按模板整理选中项"],
    ["enable115WebMenuSmartActor", "智能演员归档", "匹配演员目录并支持批量确认归档"],
    ["enable115WebMenuRename", "规范改名", "按重命名模板本地改名并对比导出"],
    ["enable115WebMenuSubtitle", "传字幕", "锁定当前父目录打开单视频字幕直传"],
    ["enable115WebMenuCover", "传伴生封面", "下载公共封面并直传伴生图片"],
    ["enable115WebMenuJump", "外站跳转", "跳转至 JavDB / JavBus / FC2 详情页"],
    ["enable115WebMenuActions", "预告与预览图", "调用 DMM 预告片或预览图灯箱"],
]);

export const ONE115_WEB_MENU_CHILD_KEYS = Object.freeze(MENU_ITEM_DEFS.map(([key]) => key));

export const ONE115_WEB_SETTING_KEYS = Object.freeze([
    "oneOneFiveWebInfoMode",
    "oneOneFiveWebInfoTarget",
    "oneOneFiveWebCoverWidth",
    "oneOneFiveWebStillsWidth",
    "enable115WebActressAvatar",
    "enable115WebCoverHover",
    "enable115WebContextMenu",
    ...ONE115_WEB_MENU_CHILD_KEYS,
    "enable115WebMoveTouchFolder",
]);

/** @type {Readonly<Record<string, string>>} */
const INFO_MODE_LABELS = Object.freeze({
    off: "关闭",
    compact: "精简",
    standard: "标准",
    full: "完整",
});

const TRANSLATE_TITLE_READONLY_LABEL = "115 站内信息卡标题翻译（只读跟随主站「标题翻译」）";
const TWO_STEP_SAVE_FOOTER_HINT = "点击「应用到草稿」后，还需点击外层「保存」才会同步到 115";

/** @param {string} infoMode @param {boolean} translateTitleEnabled */
function resolveTranslateTitleState(infoMode, translateTitleEnabled) {
    if (infoMode === "off") {
        return {
            state: "mode-off",
            badge: "未生效",
            disabled: true,
            desc: "需先将「信息卡展示模式」设为精简/标准/完整后生效，且需在主站开启「标题翻译」",
        };
    }
    if (!translateTitleEnabled) {
        return {
            state: "main-off",
            badge: "未开启",
            disabled: true,
            desc: "当前跟随主站「标题翻译」：未开启，前往主站开启后生效",
        };
    }
    return {
        state: "active",
        badge: "已启用",
        disabled: false,
        desc: "已启用（仅显示中文译文，悬停查看原文）",
    };
}

/** @type {Readonly<Record<string, string>>} */
const INFO_TARGET_LABELS = Object.freeze({
    all: "全部",
    video: "仅视频",
    folder: "仅文件夹",
});

export const ONE115_WEB_SUBDIALOG_STYLES = `
.jhs-115-web-form {
    display: grid;
    gap: var(--jhs-space-3);
}
.jhs-115-web-section {
    display: grid;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface-2);
}
.jhs-115-web-section__title {
    margin: 0;
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
}
.jhs-115-subdialog .jhs-115-web-form label.jhs-115-web-row:has(> :is(input[type="checkbox"], .jhs-switch, .mini-switch)),
.jhs-115-web-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--jhs-space-2) var(--jhs-space-3);
    width: 100%;
    min-height: var(--jhs-control-height);
    box-sizing: border-box;
}
.jhs-115-web-row > .jhs-switch {
    margin: 0;
    justify-self: end;
}
.jhs-115-web-row--range {
    grid-template-columns: minmax(0, 1fr) 200px;
}
.jhs-115-web-row__copy {
    display: grid;
    gap: var(--jhs-space-half);
    min-width: 0;
}
.jhs-115-web-row__label {
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
}
.jhs-115-web-row__desc {
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-web-row.is-disabled .jhs-115-web-row__label,
.jhs-115-web-row.is-disabled .jhs-115-web-row__desc,
.jhs-115-web-row.is-disabled .jhs-115-web-range__output {
    color: var(--jhs-text-disabled);
}
.jhs-115-web-readonly-badge {
    flex: 0 0 auto;
    padding: var(--jhs-space-half) var(--jhs-space-2);
    border: 1px solid var(--jhs-border-strong);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-tight);
    white-space: nowrap;
}
.jhs-115-web-row--readonly[data-jhs-web-translate-state="active"] .jhs-115-web-readonly-badge {
    border-color: var(--jhs-accent);
    background: var(--jhs-accent-tint);
    color: var(--jhs-accent);
}
.jhs-115-web-row__select {
    min-width: 140px;
}
.jhs-115-web-range {
    display: flex;
    align-items: center;
    gap: var(--jhs-space-2);
    width: 100%;
}
.jhs-115-web-range input[type="range"] {
    flex: 1 1 auto;
    min-width: 0;
}
.jhs-115-web-range__output {
    flex: 0 0 auto;
    min-width: 48px;
    text-align: right;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    font-variant-numeric: tabular-nums;
}
.jhs-115-web-menu-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--jhs-space-1) var(--jhs-space-3);
    padding-top: var(--jhs-space-1);
    border-top: 1px solid var(--jhs-border);
}
@media (max-width:767px), (max-height:480px) and (pointer:coarse) {
    .jhs-115-subdialog .jhs-115-web-form label.jhs-115-web-row:has(> :is(input[type="checkbox"], .jhs-switch, .mini-switch)),
    .jhs-115-web-row {
        min-height: var(--jhs-touch-target);
    }
    .jhs-115-web-row--range {
        grid-template-columns: minmax(0, 1fr);
    }
    .jhs-115-web-menu-grid {
        grid-template-columns: minmax(0, 1fr);
    }
}
`;

/** Inject web enhancement subdialog styles once per document.
 * @param {Document | null | undefined} doc
 * @param {import("../../core/lifecycle-scope.js").LifecycleScope | null} [scope]
 */
export function ensureOne15WebSubdialogStyles(doc, scope = null) {
    if (!doc?.head || doc.getElementById(ONE115_WEB_SUBDIALOG_STYLE_ID)) return () => {};
    const style = doc.createElement("style");
    style.id = ONE115_WEB_SUBDIALOG_STYLE_ID;
    style.textContent = ONE115_WEB_SUBDIALOG_STYLES;
    doc.head.append(style);
    const cleanup = () => style.remove();
    scope?.addCleanup?.(cleanup);
    return cleanup;
}

/** Format concise status summary for the cloud-115 web enhancement card.
 * @param {Record<string, any>} snapshot
 */
export function formatOne15WebSummary(snapshot) {
    const mode = normalizeInfoMode(snapshot?.oneOneFiveWebInfoMode);
    const ctxOn = parseBooleanSetting(snapshot?.enable115WebContextMenu, false);
    const enabledMenuCount = ONE115_WEB_MENU_CHILD_KEYS.filter((key) => parseBooleanSetting(snapshot?.[key], false)).length;
    const avatarOn = parseBooleanSetting(snapshot?.enable115WebActressAvatar, false);
    const hoverOn = parseBooleanSetting(snapshot?.enable115WebCoverHover, false);
    const parts = [];
    if (mode !== "off") parts.push(`信息卡:${INFO_MODE_LABELS[mode] || mode}`);
    if (ctxOn) parts.push(`右键:${enabledMenuCount}项`);
    if (!parts.length && (avatarOn || hoverOn)) {
        parts.push([avatarOn ? "头像" : "", hoverOn ? "悬浮" : ""].filter(Boolean).join("/"));
    }
    return parts.length ? parts.join(" · ") : "未开启";
}

/**
 * @param {Document} doc
 * @param {string} key
 * @param {string} title
 * @param {string} desc
 * @param {HTMLElement} control
 * @param {{ labelFor?: string, extraClass?: string }} [options]
 */
function buildRow(doc, key, title, desc, control, { labelFor = "", extraClass = "" } = {}) {
    const isLabel = !labelFor;
    const row = doc.createElement(isLabel ? "label" : "div");
    row.className = extraClass ? `jhs-115-web-row ${extraClass}` : "jhs-115-web-row";
    row.setAttribute("data-jhs-web-row", key);
    if (isLabel && control.id) row.setAttribute("for", control.id);

    const copy = doc.createElement("div");
    copy.className = "jhs-115-web-row__copy";
    const labelEl = doc.createElement(labelFor ? "label" : "span");
    labelEl.className = "jhs-115-web-row__label";
    labelEl.textContent = title;
    if (labelFor) labelEl.setAttribute("for", labelFor);
    const descEl = doc.createElement("span");
    descEl.className = "jhs-115-web-row__desc";
    descEl.textContent = desc;
    copy.append(labelEl, descEl);
    row.append(copy, control);
    return row;
}

/**
 * @param {Document} doc
 * @param {string} titleText
 */
function buildSection(doc, titleText) {
    const section = doc.createElement("section");
    section.className = "jhs-115-web-section";
    const title = doc.createElement("h4");
    title.className = "jhs-115-web-section__title";
    title.textContent = titleText;
    section.append(title);
    return section;
}

/**
 * @param {Document} doc
 * @param {string} idPrefix
 * @param {string} key
 * @param {boolean} checked
 */
function createSwitch(doc, idPrefix, key, checked) {
    const input = doc.createElement("input");
    input.type = "checkbox";
    input.id = `${idPrefix}-${key}`;
    input.className = "jhs-switch";
    input.setAttribute("data-jhs-web-field", key);
    input.checked = checked;
    return input;
}

/**
 * @param {Document} doc
 * @param {string} idPrefix
 * @param {string} key
 * @param {readonly string[]} values
 * @param {Readonly<Record<string, string>>} labels
 * @param {string} current
 */
function createSelect(doc, idPrefix, key, values, labels, current) {
    const select = doc.createElement("select");
    select.id = `${idPrefix}-${key}`;
    select.className = "jhs-select jhs-115-web-row__select";
    select.setAttribute("data-jhs-web-field", key);
    for (const value of values) {
        const opt = doc.createElement("option");
        opt.value = value;
        opt.textContent = labels[value] || value;
        select.append(opt);
    }
    select.value = current;
    return select;
}

/**
 * @param {Document} doc
 * @param {string} idPrefix
 * @param {string} key
 * @param {number} value
 * @param {number} min
 * @param {number} max
 */
function createRangeControl(doc, idPrefix, key, value, min, max) {
    const wrap = doc.createElement("div");
    wrap.className = "jhs-115-web-range";
    const input = doc.createElement("input");
    input.type = "range";
    input.id = `${idPrefix}-${key}`;
    input.min = String(min);
    input.max = String(max);
    input.step = "10";
    input.value = String(value);
    input.setAttribute("data-jhs-web-field", key);
    const output = doc.createElement("output");
    output.className = "jhs-115-web-range__output";
    output.setAttribute("for", input.id);
    output.setAttribute("data-jhs-web-output", key);
    output.textContent = `${value}px`;
    wrap.append(input, output);
    return { wrap, input, output };
}

/** @param {HTMLElement} row @param {HTMLInputElement | HTMLSelectElement} control @param {boolean} disabled */
function setControlDisabled(row, control, disabled) {
    control.disabled = disabled;
    row.classList.toggle("is-disabled", disabled);
}

/** Render the 115 web enhancement subdialog body.
 * @param {import("./one115-subdialogs.js").One115SubdialogRenderContext} context
 */
function renderWebSubdialogBody({ document: doc, body, draft, scope }) {
    ensureOne15WebSubdialogStyles(doc, scope);
    const idPrefix = `jhs-web-${crypto.randomUUID().slice(0, 8)}`;

    // Normalize draft defaults conservatively before rendering controls.
    draft.oneOneFiveWebInfoMode = normalizeInfoMode(draft.oneOneFiveWebInfoMode);
    draft.oneOneFiveWebInfoTarget = normalizeInfoTarget(draft.oneOneFiveWebInfoTarget);
    draft.oneOneFiveWebCoverWidth = normalizeWidth(draft.oneOneFiveWebCoverWidth, ONE115_WEB_COVER_WIDTH_DEFAULT, ONE115_WEB_COVER_WIDTH_MIN, ONE115_WEB_COVER_WIDTH_MAX);
    draft.oneOneFiveWebStillsWidth = normalizeWidth(draft.oneOneFiveWebStillsWidth, ONE115_WEB_STILLS_WIDTH_DEFAULT, ONE115_WEB_STILLS_WIDTH_MIN, ONE115_WEB_STILLS_WIDTH_MAX);
    for (const key of [
        "enable115WebActressAvatar",
        "enable115WebCoverHover",
        "enable115WebContextMenu",
        ...ONE115_WEB_MENU_CHILD_KEYS,
        "enable115WebMoveTouchFolder",
    ]) {
        draft[key] = parseBooleanSetting(draft[key], false);
    }

    const form = doc.createElement("div");
    form.className = "jhs-115-web-form";

    // Section 1: Info card display
    const infoSection = buildSection(doc, "信息卡展示");
    const infoModeSelect = createSelect(doc, idPrefix, "oneOneFiveWebInfoMode", ONE115_WEB_INFO_MODES, INFO_MODE_LABELS, draft.oneOneFiveWebInfoMode);
    const infoTargetSelect = createSelect(doc, idPrefix, "oneOneFiveWebInfoTarget", ONE115_WEB_INFO_TARGETS, INFO_TARGET_LABELS, draft.oneOneFiveWebInfoTarget);
    const coverRange = createRangeControl(doc, idPrefix, "oneOneFiveWebCoverWidth", draft.oneOneFiveWebCoverWidth, ONE115_WEB_COVER_WIDTH_MIN, ONE115_WEB_COVER_WIDTH_MAX);
    const stillsRange = createRangeControl(doc, idPrefix, "oneOneFiveWebStillsWidth", draft.oneOneFiveWebStillsWidth, ONE115_WEB_STILLS_WIDTH_MIN, ONE115_WEB_STILLS_WIDTH_MAX);

    const infoModeRow = buildRow(doc, "oneOneFiveWebInfoMode", "信息卡展示模式", "默认关闭，按需在 115.com 列表展示作品信息卡", infoModeSelect, { labelFor: infoModeSelect.id });
    const infoTargetRow = buildRow(doc, "oneOneFiveWebInfoTarget", "作用范围", "选择显示信息卡的条目类型", infoTargetSelect, { labelFor: infoTargetSelect.id });
    const coverWidthRow = buildRow(doc, "oneOneFiveWebCoverWidth", "封面宽度", `${ONE115_WEB_COVER_WIDTH_MIN}–${ONE115_WEB_COVER_WIDTH_MAX} px`, coverRange.wrap, { labelFor: coverRange.input.id, extraClass: "jhs-115-web-row--range" });
    const stillsWidthRow = buildRow(doc, "oneOneFiveWebStillsWidth", "剧照宽度", `${ONE115_WEB_STILLS_WIDTH_MIN}–${ONE115_WEB_STILLS_WIDTH_MAX} px`, stillsRange.wrap, { labelFor: stillsRange.input.id, extraClass: "jhs-115-web-row--range" });
    const translateBadge = doc.createElement("span");
    translateBadge.className = "jhs-115-web-readonly-badge";
    translateBadge.setAttribute("data-jhs-web-translate-badge", "");
    const translateTitleRow = buildRow(doc, "translateTitleReadonly", TRANSLATE_TITLE_READONLY_LABEL, "", translateBadge, { labelFor: "", extraClass: "jhs-115-web-row--readonly" });
    // Keep the readonly row as a non-interactive container without an implicit <label for> binding.
    const translateRowDiv = doc.createElement("div");
    translateRowDiv.className = "jhs-115-web-row jhs-115-web-row--readonly";
    translateRowDiv.setAttribute("data-jhs-web-row", "translateTitleReadonly");
    while (translateTitleRow.firstChild) translateRowDiv.append(translateTitleRow.firstChild);
    const translateDesc = /** @type {HTMLElement} */ (translateRowDiv.querySelector(".jhs-115-web-row__desc"));
    const mainTranslateTitleEnabled = parseBooleanSetting(draft.translateTitle, false);
    infoSection.append(infoModeRow, infoTargetRow, coverWidthRow, stillsWidthRow, translateRowDiv);

    // Section 2: List helpers
    const helperSection = buildSection(doc, "列表辅助");
    const avatarSwitch = createSwitch(doc, idPrefix, "enable115WebActressAvatar", draft.enable115WebActressAvatar);
    const hoverSwitch = createSwitch(doc, idPrefix, "enable115WebCoverHover", draft.enable115WebCoverHover);
    helperSection.append(
        buildRow(doc, "enable115WebActressAvatar", "演员文件夹圆形头像", "识别纯演员名文件夹并替换为圆形头像", avatarSwitch),
        buildRow(doc, "enable115WebCoverHover", "悬浮封面大图预览", "悬停封面或条目名时展示大图预览", hoverSwitch),
    );

    // Section 3: Context menu (1 master + 8 child switches)
    const menuSection = buildSection(doc, "右键增强菜单");
    const menuMasterSwitch = createSwitch(doc, idPrefix, "enable115WebContextMenu", draft.enable115WebContextMenu);
    menuSection.append(
        buildRow(doc, "enable115WebContextMenu", "启用右键增强菜单", "关闭后将灰显下方 8 项右键动作", menuMasterSwitch),
    );
    const menuGrid = doc.createElement("div");
    menuGrid.className = "jhs-115-web-menu-grid";
    /** @type {Array<{ row: HTMLElement, input: HTMLInputElement, key: string }>} */
    const menuChildren = [];
    for (const [key, label, desc] of MENU_ITEM_DEFS) {
        const input = createSwitch(doc, idPrefix, key, draft[key]);
        const row = buildRow(doc, key, label, desc, input);
        menuChildren.push({ row, input, key });
        menuGrid.append(row);
    }
    menuSection.append(menuGrid);

    // Section 4: Move & merge option
    const moveSection = buildSection(doc, "移动并合并选项");
    const touchFolderSwitch = createSwitch(doc, idPrefix, "enable115WebMoveTouchFolder", draft.enable115WebMoveTouchFolder);
    moveSection.append(
        buildRow(doc, "enable115WebMoveTouchFolder", "触碰目标文件夹更新时间", "默认关闭；开启后会在合并时创建并删除临时文件", touchFolderSwitch),
    );

    form.append(infoSection, helperSection, menuSection, moveSection);
    body.append(form);

    const syncInfoDisabled = () => {
        const disabled = draft.oneOneFiveWebInfoMode === "off";
        setControlDisabled(infoTargetRow, infoTargetSelect, disabled);
        setControlDisabled(coverWidthRow, coverRange.input, disabled);
        setControlDisabled(stillsWidthRow, stillsRange.input, disabled);
        const translateState = resolveTranslateTitleState(draft.oneOneFiveWebInfoMode, mainTranslateTitleEnabled);
        translateRowDiv.setAttribute("data-jhs-web-translate-state", translateState.state);
        translateRowDiv.classList.toggle("is-disabled", translateState.disabled);
        translateBadge.textContent = translateState.badge;
        translateDesc.textContent = translateState.desc;
    };
    const syncMenuDisabled = () => {
        const disabled = !draft.enable115WebContextMenu;
        for (const child of menuChildren) {
            setControlDisabled(child.row, child.input, disabled);
        }
    };
    syncInfoDisabled();
    syncMenuDisabled();

    scope.listen(infoModeSelect, "change", () => {
        draft.oneOneFiveWebInfoMode = normalizeInfoMode(infoModeSelect.value);
        syncInfoDisabled();
    });
    scope.listen(infoTargetSelect, "change", () => {
        draft.oneOneFiveWebInfoTarget = normalizeInfoTarget(infoTargetSelect.value);
    });
    scope.listen(coverRange.input, "input", () => {
        const next = normalizeWidth(coverRange.input.value, ONE115_WEB_COVER_WIDTH_DEFAULT, ONE115_WEB_COVER_WIDTH_MIN, ONE115_WEB_COVER_WIDTH_MAX);
        draft.oneOneFiveWebCoverWidth = next;
        coverRange.output.textContent = `${next}px`;
    });
    scope.listen(stillsRange.input, "input", () => {
        const next = normalizeWidth(stillsRange.input.value, ONE115_WEB_STILLS_WIDTH_DEFAULT, ONE115_WEB_STILLS_WIDTH_MIN, ONE115_WEB_STILLS_WIDTH_MAX);
        draft.oneOneFiveWebStillsWidth = next;
        stillsRange.output.textContent = `${next}px`;
    });
    scope.listen(avatarSwitch, "change", () => {
        draft.enable115WebActressAvatar = avatarSwitch.checked;
    });
    scope.listen(hoverSwitch, "change", () => {
        draft.enable115WebCoverHover = hoverSwitch.checked;
    });
    scope.listen(menuMasterSwitch, "change", () => {
        draft.enable115WebContextMenu = menuMasterSwitch.checked;
        syncMenuDisabled();
    });
    for (const child of menuChildren) {
        scope.listen(child.input, "change", () => {
            draft[child.key] = child.input.checked;
        });
    }
    scope.listen(touchFolderSwitch, "change", () => {
        draft.enable115WebMoveTouchFolder = touchFolderSwitch.checked;
    });

    return {
        validate: () => {
            draft.oneOneFiveWebInfoMode = normalizeInfoMode(draft.oneOneFiveWebInfoMode);
            draft.oneOneFiveWebInfoTarget = normalizeInfoTarget(draft.oneOneFiveWebInfoTarget);
            draft.oneOneFiveWebCoverWidth = normalizeWidth(draft.oneOneFiveWebCoverWidth, ONE115_WEB_COVER_WIDTH_DEFAULT, ONE115_WEB_COVER_WIDTH_MIN, ONE115_WEB_COVER_WIDTH_MAX);
            draft.oneOneFiveWebStillsWidth = normalizeWidth(draft.oneOneFiveWebStillsWidth, ONE115_WEB_STILLS_WIDTH_DEFAULT, ONE115_WEB_STILLS_WIDTH_MIN, ONE115_WEB_STILLS_WIDTH_MAX);
            return null;
        },
    };
}

/** Idempotently register the 115 web enhancement subdialog entry. */
export function ensureOne15WebSubdialogRegistered() {
    const existing = getRegisteredOne15SubdialogEntries().find((entry) => entry.id === ONE115_WEB_SUBDIALOG_ID);
    if (existing) return existing;

    /** @type {import("./one115-subdialogs.js").One115SubdialogEntry} */
    const entry = {
        id: ONE115_WEB_SUBDIALOG_ID,
        title: "115 站内增强",
        dialogTitle: "115 站内增强配置",
        keys: [...ONE115_WEB_SETTING_KEYS],
        footerHint: TWO_STEP_SAVE_FOOTER_HINT,
        summary: formatOne15WebSummary,
        renderBody: renderWebSubdialogBody,
    };
    registerOne115SubdialogEntry(entry);
    return entry;
}
