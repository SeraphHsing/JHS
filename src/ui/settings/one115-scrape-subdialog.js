// @ts-check

import { parseBooleanSetting } from "../../core/feature-helpers.js";
import { getRegisteredOne15SubdialogEntries, registerOne115SubdialogEntry } from "./one115-subdialogs.js";

export const ONE115_SCRAPE_SUBDIALOG_ID = "scrape";
export const ONE115_SCRAPE_SUBDIALOG_STYLE_ID = "jhs-115-scrape-subdialog-style";

const ONE115_SCRAPE_EXTRAFANART_DEFAULT = 6;
const ONE115_SCRAPE_EXTRAFANART_MIN = 1;
const ONE115_SCRAPE_EXTRAFANART_MAX = 15;

export const ONE115_SCRAPE_SETTING_KEYS = Object.freeze([
    "enable115OfflineScrape",
    "enable115ScrapeThumb",
    "enable115ScrapeExtrafanart",
    "oneOneFiveScrapeExtrafanartLimit",
]);

export const ONE115_SCRAPE_SUBDIALOG_STYLES = `
.jhs-115-scrape-form {
    display: grid;
    gap: var(--jhs-space-3);
}
.jhs-115-scrape-hint {
    margin: 0;
    padding: var(--jhs-space-2) var(--jhs-space-3);
    border: 1px solid var(--jhs-warning);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-warning-tint);
    color: var(--jhs-warning-text);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-scrape-hint[hidden] {
    display: none;
}
.jhs-115-scrape-section {
    display: grid;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface-2);
}
.jhs-115-scrape-section__title {
    margin: 0;
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
}
.jhs-115-scrape-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--jhs-space-2) var(--jhs-space-3);
    min-height: var(--jhs-control-height);
}
.jhs-115-scrape-row__copy {
    display: grid;
    gap: var(--jhs-space-half);
    min-width: 0;
}
.jhs-115-scrape-row__label {
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
}
.jhs-115-scrape-row__desc {
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-scrape-row.is-disabled .jhs-115-scrape-row__label,
.jhs-115-scrape-row.is-disabled .jhs-115-scrape-row__desc {
    color: var(--jhs-text-disabled);
}
.jhs-115-scrape-row__number {
    width: 112px;
}
.jhs-115-scrape-notice {
    display: grid;
    gap: var(--jhs-space-1);
    padding: var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface);
}
.jhs-115-scrape-notice__text {
    margin: 0;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
@media (max-width:767px), (max-height:480px) and (pointer:coarse) {
    .jhs-115-scrape-row {
        min-height: var(--jhs-touch-target);
    }
    .jhs-115-scrape-row__number {
        width: 100%;
        min-height: var(--jhs-touch-target);
    }
}
`;

/** Inject scrape subdialog styles once per document.
 * @param {Document | null | undefined} doc
 * @param {import("../../core/lifecycle-scope.js").LifecycleScope | null} [scope]
 */
export function ensureOne15ScrapeSubdialogStyles(doc, scope = null) {
    if (!doc?.head || doc.getElementById(ONE115_SCRAPE_SUBDIALOG_STYLE_ID)) return () => {};
    const style = doc.createElement("style");
    style.id = ONE115_SCRAPE_SUBDIALOG_STYLE_ID;
    style.textContent = ONE115_SCRAPE_SUBDIALOG_STYLES;
    doc.head.append(style);
    const cleanup = () => style.remove();
    scope?.addCleanup?.(cleanup);
    return cleanup;
}

/** Clamp extrafanart download limit for display/initialization.
 * @param {unknown} value
 * @returns {number}
 */
function resolveExtrafanartLimit(value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || typeof value === "boolean") return ONE115_SCRAPE_EXTRAFANART_DEFAULT;
    const rounded = Math.round(parsed);
    return Math.min(ONE115_SCRAPE_EXTRAFANART_MAX, Math.max(ONE115_SCRAPE_EXTRAFANART_MIN, rounded));
}

/** Validate extrafanart download limit text input strictly as integer 1..15.
 * @param {string} rawValue
 * @returns {{ valid: true, value: number } | { valid: false, message: string }}
 */
function parseExtrafanartLimitInput(rawValue) {
    const trimmed = rawValue.trim();
    if (!trimmed) return { valid: false, message: "剧照数量上限不能为空（需为 1–15 的整数）" };
    if (!/^[+-]?\d+$/.test(trimmed)) return { valid: false, message: "剧照数量上限必须是整数（1–15）" };
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < ONE115_SCRAPE_EXTRAFANART_MIN || parsed > ONE115_SCRAPE_EXTRAFANART_MAX) {
        return { valid: false, message: `剧照数量上限需在 ${ONE115_SCRAPE_EXTRAFANART_MIN}–${ONE115_SCRAPE_EXTRAFANART_MAX} 之间` };
    }
    return { valid: true, value: parsed };
}

/** Format concise status summary for the cloud-115 scrape subdialog card.
 * @param {Record<string, any>} snapshot
 */
export function formatOne15ScrapeSummary(snapshot = {}) {
    if (!parseBooleanSetting(snapshot.enable115OfflineScrape, false)) return "未开启";
    const includeThumb = parseBooleanSetting(snapshot.enable115ScrapeThumb, true);
    const includeExtrafanart = parseBooleanSetting(snapshot.enable115ScrapeExtrafanart, false);
    if (!includeThumb && !includeExtrafanart) return "已开启 · 标准包";
    const parts = ["已开启"];
    if (includeThumb) parts.push("含缩略图");
    if (includeExtrafanart) parts.push(`剧照 ${resolveExtrafanartLimit(snapshot.oneOneFiveScrapeExtrafanartLimit)} 张`);
    return parts.join(" · ");
}

/** Build a labelled field row inside the scrape subdialog.
 * @param {Document} doc
 * @param {string} key
 * @param {string} labelText
 * @param {string} descText
 * @param {HTMLElement} control
 */
function buildFormRow(doc, key, labelText, descText, control) {
    const row = doc.createElement("label");
    row.className = "jhs-115-scrape-row";
    row.setAttribute("data-jhs-scrape-row", key);

    const copy = doc.createElement("span");
    copy.className = "jhs-115-scrape-row__copy";
    const label = doc.createElement("span");
    label.className = "jhs-115-scrape-row__label";
    label.textContent = labelText;
    copy.append(label);
    if (descText) {
        const desc = doc.createElement("span");
        desc.className = "jhs-115-scrape-row__desc";
        desc.textContent = descText;
        copy.append(desc);
    }

    control.setAttribute("data-jhs-scrape-field", key);
    row.append(copy, control);
    return row;
}

/** Render the 4-field scrape subdialog body.
 * @param {import("./one115-subdialogs.js").One115SubdialogRenderContext} context
 */
function renderScrapeSubdialogBody({ document: doc, body, draft, scope }) {
    ensureOne15ScrapeSubdialogStyles(doc, scope);

    draft.enable115OfflineScrape = parseBooleanSetting(draft.enable115OfflineScrape, false);
    draft.enable115ScrapeThumb = parseBooleanSetting(draft.enable115ScrapeThumb, true);
    draft.enable115ScrapeExtrafanart = parseBooleanSetting(draft.enable115ScrapeExtrafanart, false);
    draft.oneOneFiveScrapeExtrafanartLimit = resolveExtrafanartLimit(draft.oneOneFiveScrapeExtrafanartLimit);

    const form = doc.createElement("div");
    form.className = "jhs-115-scrape-form";

    const organizeHint = doc.createElement("p");
    organizeHint.className = "jhs-115-scrape-hint";
    organizeHint.setAttribute("data-jhs-scrape-organize-hint", "");
    organizeHint.setAttribute("role", "status");
    organizeHint.textContent = "需同时开启离线整理后自动刮削才会生效。";
    organizeHint.hidden = parseBooleanSetting(draft.enable115OfflineOrganize, false);

    const createSwitch = (/** @type {boolean} */ checked) => {
        const input = doc.createElement("input");
        input.type = "checkbox";
        input.className = "jhs-switch mini-switch";
        input.setAttribute("role", "switch");
        input.checked = checked;
        return input;
    };

    const scrapeSwitch = createSwitch(draft.enable115OfflineScrape);
    const thumbSwitch = createSwitch(draft.enable115ScrapeThumb);
    const extrafanartSwitch = createSwitch(draft.enable115ScrapeExtrafanart);
    const limitInput = doc.createElement("input");
    limitInput.type = "number";
    limitInput.className = "jhs-field jhs-115-scrape-row__number";
    limitInput.min = String(ONE115_SCRAPE_EXTRAFANART_MIN);
    limitInput.max = String(ONE115_SCRAPE_EXTRAFANART_MAX);
    limitInput.step = "1";
    limitInput.value = String(draft.oneOneFiveScrapeExtrafanartLimit);

    const section = doc.createElement("section");
    section.className = "jhs-115-scrape-section";
    const sectionTitle = doc.createElement("h4");
    sectionTitle.className = "jhs-115-scrape-section__title";
    sectionTitle.textContent = "自动刮削内容";

    const scrapeRow = buildFormRow(
        doc,
        "enable115OfflineScrape",
        "启用离线后自动刮削",
        "离线整理落盘后自动生成标准 NFO 与封面资产（movie.nfo / poster.jpg / fanart.jpg）",
        scrapeSwitch,
    );
    const thumbRow = buildFormRow(
        doc,
        "enable115ScrapeThumb",
        "生成横向缩略图（thumb）",
        "额外生成 thumb.jpg（共享目录为 <视频基名>-thumb.jpg）供横版卡片展示",
        thumbSwitch,
    );
    const extrafanartRow = buildFormRow(
        doc,
        "enable115ScrapeExtrafanart",
        "下载剧照（extrafanart）",
        "仅在独立作品目录下载剧照至 extrafanart/ 子目录",
        extrafanartSwitch,
    );
    const limitRow = buildFormRow(
        doc,
        "oneOneFiveScrapeExtrafanartLimit",
        "剧照下载上限（张）",
        "单部作品最多下载的剧照数量，支持 1–15 的整数",
        limitInput,
    );
    section.append(sectionTitle, scrapeRow, thumbRow, extrafanartRow, limitRow);

    const notice = doc.createElement("section");
    notice.className = "jhs-115-scrape-notice";
    notice.setAttribute("data-jhs-scrape-notice", "");
    const noticeTitle = doc.createElement("h4");
    noticeTitle.className = "jhs-115-scrape-section__title";
    noticeTitle.textContent = "目录与只读说明";
    const noticeBody = doc.createElement("p");
    noticeBody.className = "jhs-115-scrape-notice__text";
    noticeBody.textContent = "media-library 保持纯只读，刮削元数据与图片仅从公共源按需获取并直接落盘到 115；开启「视频并入离线目录」时自动切换 <视频基名> 伴生命名且跳过 extrafanart。";
    notice.append(noticeTitle, noticeBody);

    form.append(organizeHint, section, notice);
    body.append(form);

    let rawLimitInput = limitInput.value;

    const syncControlStates = () => {
        const scrapeEnabled = Boolean(draft.enable115OfflineScrape);
        const extrafanartEnabled = Boolean(draft.enable115ScrapeExtrafanart);

        for (const [control, row] of /** @type {Array<[HTMLInputElement, HTMLElement]>} */ ([
            [thumbSwitch, thumbRow],
            [extrafanartSwitch, extrafanartRow],
        ])) {
            control.disabled = !scrapeEnabled;
            row.classList.toggle("is-disabled", !scrapeEnabled);
        }

        const limitDisabled = !scrapeEnabled || !extrafanartEnabled;
        limitInput.disabled = limitDisabled;
        limitRow.classList.toggle("is-disabled", limitDisabled);
    };

    scope.listen(scrapeSwitch, "change", () => {
        draft.enable115OfflineScrape = scrapeSwitch.checked;
        syncControlStates();
    });
    scope.listen(thumbSwitch, "change", () => {
        draft.enable115ScrapeThumb = thumbSwitch.checked;
    });
    scope.listen(extrafanartSwitch, "change", () => {
        draft.enable115ScrapeExtrafanart = extrafanartSwitch.checked;
        syncControlStates();
    });
    scope.listen(limitInput, "input", () => {
        rawLimitInput = limitInput.value;
        const parsed = parseExtrafanartLimitInput(limitInput.value);
        if (parsed.valid) draft.oneOneFiveScrapeExtrafanartLimit = parsed.value;
    });

    syncControlStates();

    return {
        validate: () => {
            if (limitInput.disabled || !draft.enable115OfflineScrape || !draft.enable115ScrapeExtrafanart) {
                return null;
            }
            const limitCheck = parseExtrafanartLimitInput(rawLimitInput);
            if (!limitCheck.valid) return { valid: false, message: limitCheck.message, field: limitInput };
            draft.oneOneFiveScrapeExtrafanartLimit = limitCheck.value;
            return null;
        },
    };
}

/** Idempotently register the UI-02(2) 115 scrape package subdialog entry. */
export function ensureOne15ScrapeSubdialogRegistered() {
    const existing = getRegisteredOne15SubdialogEntries().find((entry) => entry.id === ONE115_SCRAPE_SUBDIALOG_ID);
    if (existing) return existing;

    /** @type {import("./one115-subdialogs.js").One115SubdialogEntry} */
    const entry = {
        id: ONE115_SCRAPE_SUBDIALOG_ID,
        title: "媒体库刮削包",
        dialogTitle: "115 媒体库刮削包配置",
        keys: [...ONE115_SCRAPE_SETTING_KEYS],
        summary: formatOne15ScrapeSummary,
        renderBody: renderScrapeSubdialogBody,
    };
    registerOne115SubdialogEntry(entry);
    return entry;
}
