// @ts-check

import { parseBooleanSetting } from "../../core/feature-helpers.js";
import { getRegisteredOne15SubdialogEntries, registerOne115SubdialogEntry } from "./one115-subdialogs.js";

export const ONE115_ACTOR_SUBDIALOG_ID = "actor";
export const ONE115_ACTOR_SUBDIALOG_STYLE_ID = "jhs-115-actor-subdialog-style";

const ONE115_ACTOR_PATH_MAX_LENGTH = 240;
const ONE115_ACTOR_MAX_RESULTS_DEFAULT = 6;
const ONE115_ACTOR_MAX_RESULTS_MIN = 1;
const ONE115_ACTOR_MAX_RESULTS_MAX = 20;
const ONE115_ACTOR_ALIASES_MAX_LENGTH = 16000;
const ONE115_ACTOR_ORDER_DEFAULT = "actor,manual,custom";
const ONE115_ACTOR_ORDER_ITEMS = Object.freeze(["actor", "manual", "custom"]);
/** @type {Readonly<Record<string, { label: string, shortLabel: string }>>} */
const ONE115_ACTOR_ORDER_META = Object.freeze({
    actor: Object.freeze({ label: "演员目录匹配", shortLabel: "演员" }),
    manual: Object.freeze({ label: "手动选择目录", shortLabel: "手动" }),
    custom: Object.freeze({ label: "自定义目录", shortLabel: "自定义" }),
});
const INVALID_PATH_CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const INVALID_PATH_CHARS = /[\\:*?"<>|]/;
const INVALID_ALIASES_CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

export const ONE115_ACTOR_SETTING_KEYS = Object.freeze([
    "enable115ActorFolderMatch",
    "oneOneFiveActorFolderRoot",
    "oneOneFiveActorCustomDir",
    "enable115ActorAutoSelect",
    "enable115ActorMergeFolder",
    "oneOneFiveActorMaxResults",
    "enable115ActorParseInfo",
    "oneOneFiveActorAliases",
    "oneOneFiveActorOrder",
]);

export const ONE115_ACTOR_SUBDIALOG_STYLES = `
.jhs-115-actor-form {
    display: grid;
    gap: var(--jhs-space-3);
}
.jhs-115-actor-hint {
    margin: 0;
    padding: var(--jhs-space-2) var(--jhs-space-3);
    border: 1px solid var(--jhs-warning);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-warning-tint);
    color: var(--jhs-warning-text);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-actor-hint[hidden] {
    display: none;
}
.jhs-115-actor-hint--footer {
    flex: 0 0 auto;
    margin: 0 var(--jhs-space-4) var(--jhs-space-2);
}
.jhs-115-actor-section {
    display: grid;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface-2);
}
.jhs-115-actor-section__title {
    margin: 0;
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
}
.jhs-115-subdialog .jhs-115-actor-form label.jhs-115-actor-row:has(> :is(input[type="checkbox"], .jhs-switch, .mini-switch)),
.jhs-115-actor-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--jhs-space-2) var(--jhs-space-3);
    width: 100%;
    min-height: var(--jhs-control-height);
    box-sizing: border-box;
}
.jhs-115-actor-row > .jhs-switch {
    margin: 0;
    justify-self: end;
}
.jhs-115-actor-row--stacked {
    grid-template-columns: minmax(0, 1fr);
    align-items: stretch;
    gap: var(--jhs-space-1);
}
.jhs-115-actor-row__copy {
    display: grid;
    gap: var(--jhs-space-half);
    min-width: 0;
}
.jhs-115-actor-row__label {
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
}
.jhs-115-actor-row__desc {
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-actor-row__number {
    width: 112px;
    margin: 0;
    box-sizing: border-box;
    justify-self: end;
}
.jhs-115-actor-path-group {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--jhs-space-2);
    align-items: center;
}
.jhs-115-actor-path-group .jhs-field {
    width: 100%;
    max-width: none;
}
.jhs-115-actor-order-list {
    display: grid;
    gap: var(--jhs-space-1);
    margin: 0;
    padding: 0;
    list-style: none;
}
.jhs-115-actor-order-item {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-1) var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
}
.jhs-115-actor-order-item__rank {
    min-width: 22px;
    text-align: center;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    font-weight: var(--jhs-font-weight-semibold);
}
.jhs-115-actor-order-item__info {
    display: flex;
    align-items: baseline;
    gap: var(--jhs-space-2);
    min-width: 0;
}
.jhs-115-actor-order-item__label {
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
}
.jhs-115-actor-order-item__code {
    color: var(--jhs-text-muted);
    font-family: var(--jhs-font-mono);
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-actor-order-item__actions {
    display: inline-flex;
    gap: var(--jhs-space-1);
}
.jhs-115-actor-order-btn {
    min-width: 32px;
    padding: 0 var(--jhs-space-1);
}
.jhs-115-actor-textarea {
    width: 100%;
    max-width: none;
    resize: vertical;
}
@media (max-width: 767px), (pointer: coarse) {
    .jhs-115-subdialog .jhs-115-actor-form label.jhs-115-actor-row:has(> :is(input[type="checkbox"], .jhs-switch, .mini-switch)),
    .jhs-115-actor-row {
        min-height: var(--jhs-touch-target);
    }
    .jhs-115-actor-hint--footer {
        margin-inline: var(--jhs-space-3);
    }
    .jhs-115-actor-row__number,
    .jhs-115-actor-path-group .jhs-field,
    .jhs-115-actor-path-group .jhs-btn,
    .jhs-115-actor-order-btn {
        min-height: var(--jhs-touch-target);
    }
    .jhs-115-actor-row__number {
        width: 100%;
    }
    .jhs-115-actor-path-group {
        grid-template-columns: minmax(0, 1fr);
    }
    .jhs-115-actor-order-btn {
        min-width: var(--jhs-touch-target);
    }
}
`;

/** @typedef {"oneOneFiveActorFolderRoot" | "oneOneFiveActorCustomDir"} One115ActorPathField */
/** @typedef {(context: { field: One115ActorPathField, currentPath: string, trigger: HTMLButtonElement }) => Promise<string | { path?: string } | null | undefined> | string | { path?: string } | null | undefined} One115ActorPickFolder */

/** @type {{ pickFolder: One115ActorPickFolder | null }} */
const subdialogConfig = {
    pickFolder: null,
};

/** Inject actor subdialog styles once per document.
 * @param {Document | null | undefined} doc
 * @param {import("../../core/lifecycle-scope.js").LifecycleScope | null} [scope]
 */
export function ensureOne15ActorSubdialogStyles(doc, scope = null) {
    if (!doc?.head || doc.getElementById(ONE115_ACTOR_SUBDIALOG_STYLE_ID)) return () => {};
    const style = doc.createElement("style");
    style.id = ONE115_ACTOR_SUBDIALOG_STYLE_ID;
    style.textContent = ONE115_ACTOR_SUBDIALOG_STYLES;
    doc.head.append(style);
    const cleanup = () => style.remove();
    scope?.addCleanup?.(cleanup);
    return cleanup;
}

/** Parse and validate an order string; returns null when malformed.
 * @param {unknown} rawValue
 * @returns {string[] | null}
 */
function parseActorOrder(rawValue) {
    if (typeof rawValue !== "string") return null;
    const parts = rawValue.split(",").map((part) => part.trim());
    if (parts.length !== ONE115_ACTOR_ORDER_ITEMS.length || new Set(parts).size !== ONE115_ACTOR_ORDER_ITEMS.length || parts.some((part) => !ONE115_ACTOR_ORDER_ITEMS.includes(part))) {
        return null;
    }
    return parts;
}

/** Resolve safe integer maxResults for initialization/display.
 * @param {unknown} value
 * @returns {number}
 */
function resolveActorMaxResults(value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || typeof value === "boolean") return ONE115_ACTOR_MAX_RESULTS_DEFAULT;
    return Math.min(ONE115_ACTOR_MAX_RESULTS_MAX, Math.max(ONE115_ACTOR_MAX_RESULTS_MIN, Math.round(parsed)));
}

/** Validate an optional 115 path value allowing `/` separators.
 * @param {unknown} rawValue
 * @param {string} label
 * @returns {string | null}
 */
function validateActorPath(rawValue, label) {
    if (typeof rawValue !== "string") return `${label}必须是文本`;
    const trimmed = rawValue.trim();
    if (!trimmed) return null;
    if (INVALID_PATH_CONTROL_CHARS.test(trimmed)) return `${label}不能包含控制字符`;
    if (trimmed.length > ONE115_ACTOR_PATH_MAX_LENGTH) return `${label}长度不能超过 ${ONE115_ACTOR_PATH_MAX_LENGTH} 个字符`;
    if (trimmed.includes("..") || INVALID_PATH_CHARS.test(trimmed)) return `${label}包含非法路径字符`;
    const segments = trimmed.split("/").map((segment) => segment.trim()).filter(Boolean);
    if (!segments.length || segments.some((segment) => segment === "." || segment === "..")) return `${label}路径无效`;
    return null;
}

/** Validate maxResults text input strictly as integer 1..20.
 * @param {string} rawValue
 * @returns {{ valid: true, value: number } | { valid: false, message: string }}
 */
function parseMaxResultsInput(rawValue) {
    const trimmed = rawValue.trim();
    if (!trimmed) return { valid: false, message: "最大候选数不能为空（需为 1–20 的整数）" };
    if (!/^[+-]?\d+$/.test(trimmed)) return { valid: false, message: "最大候选数必须是整数（1–20）" };
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < ONE115_ACTOR_MAX_RESULTS_MIN || parsed > ONE115_ACTOR_MAX_RESULTS_MAX) {
        return { valid: false, message: `最大候选数需在 ${ONE115_ACTOR_MAX_RESULTS_MIN}–${ONE115_ACTOR_MAX_RESULTS_MAX} 之间` };
    }
    return { valid: true, value: parsed };
}

/** Validate multiline custom aliases allowing CRLF/LF/tab.
 * @param {unknown} rawValue
 * @returns {string | null}
 */
function validateActorAliases(rawValue) {
    if (typeof rawValue !== "string") return "自定义别名必须是文本";
    if (INVALID_ALIASES_CONTROL_CHARS.test(rawValue)) return "自定义别名不能包含控制字符";
    if (rawValue.length > ONE115_ACTOR_ALIASES_MAX_LENGTH) return `自定义别名长度不能超过 ${ONE115_ACTOR_ALIASES_MAX_LENGTH} 个字符`;
    return null;
}

/** Format concise status summary for the cloud-115 actor subdialog card.
 * @param {Record<string, any>} snapshot
 */
export function formatOne15ActorSummary(snapshot = {}) {
    if (!parseBooleanSetting(snapshot.enable115ActorFolderMatch, false)) return "未开启";
    const rootPath = typeof snapshot.oneOneFiveActorFolderRoot === "string" ? snapshot.oneOneFiveActorFolderRoot.trim() : "";
    const modeLabel = rootPath ? "指定根目录" : "全盘搜";
    const order = parseActorOrder(snapshot.oneOneFiveActorOrder) || [...ONE115_ACTOR_ORDER_ITEMS];
    const orderLabel = order.map((item) => ONE115_ACTOR_ORDER_META[item]?.shortLabel || item).join(">");
    return `已开启 · ${modeLabel} · ${orderLabel}`;
}

/** Build a labelled field row inside the actor subdialog.
 * @param {Document} doc
 * @param {string} key
 * @param {string} labelText
 * @param {string} descText
 * @param {HTMLElement} control
 * @param {boolean} stacked
 * @param {string} [controlId]
 */
function buildFormRow(doc, key, labelText, descText, control, stacked, controlId) {
    const row = doc.createElement(stacked ? "div" : "label");
    row.className = stacked ? "jhs-115-actor-row jhs-115-actor-row--stacked" : "jhs-115-actor-row";
    row.setAttribute("data-jhs-actor-row", key);

    const copy = doc.createElement("span");
    copy.className = "jhs-115-actor-row__copy";
    const label = doc.createElement(stacked && controlId ? "label" : "span");
    label.className = "jhs-115-actor-row__label";
    if (stacked && controlId) {
        label.setAttribute("for", controlId);
    }
    label.textContent = labelText;
    copy.append(label);
    if (descText) {
        const desc = doc.createElement("span");
        desc.className = "jhs-115-actor-row__desc";
        desc.textContent = descText;
        copy.append(desc);
    }

    row.append(copy, control);
    return row;
}

/** Render the 9-field actor folder matching subdialog body.
 * @param {import("./one115-subdialogs.js").One115SubdialogRenderContext} context
 */
function renderActorSubdialogBody({ document: doc, body, draft, scope }) {
    ensureOne15ActorSubdialogStyles(doc, scope);
    const idPrefix = `jhs-actor-${crypto.randomUUID()}`;

    draft.enable115ActorFolderMatch = parseBooleanSetting(draft.enable115ActorFolderMatch, false);
    draft.enable115ActorAutoSelect = parseBooleanSetting(draft.enable115ActorAutoSelect, false);
    draft.enable115ActorMergeFolder = parseBooleanSetting(draft.enable115ActorMergeFolder, false);
    draft.enable115ActorParseInfo = parseBooleanSetting(draft.enable115ActorParseInfo, true);
    if (typeof draft.oneOneFiveActorFolderRoot !== "string") draft.oneOneFiveActorFolderRoot = "";
    if (typeof draft.oneOneFiveActorCustomDir !== "string") draft.oneOneFiveActorCustomDir = "";
    if (typeof draft.oneOneFiveActorAliases !== "string") draft.oneOneFiveActorAliases = "";
    if (!Number.isSafeInteger(Number(draft.oneOneFiveActorMaxResults))) {
        draft.oneOneFiveActorMaxResults = ONE115_ACTOR_MAX_RESULTS_DEFAULT;
    } else {
        draft.oneOneFiveActorMaxResults = resolveActorMaxResults(draft.oneOneFiveActorMaxResults);
    }
    if (typeof draft.oneOneFiveActorOrder !== "string") draft.oneOneFiveActorOrder = ONE115_ACTOR_ORDER_DEFAULT;

    const form = doc.createElement("div");
    form.className = "jhs-115-actor-form";

    const disabledHint = doc.createElement("p");
    disabledHint.className = "jhs-115-actor-hint";
    disabledHint.setAttribute("data-jhs-actor-disabled-hint", "");
    disabledHint.setAttribute("role", "status");
    disabledHint.textContent = "总开关关闭时不会在离线前拦截匹配；以下规则仍可预先配置。";
    disabledHint.hidden = Boolean(draft.enable115ActorFolderMatch);

    const createSwitch = (/** @type {string} */ key, /** @type {boolean} */ checked) => {
        const input = doc.createElement("input");
        input.type = "checkbox";
        input.className = "jhs-switch mini-switch";
        input.setAttribute("role", "switch");
        input.setAttribute("data-jhs-actor-field", key);
        input.checked = checked;
        return input;
    };

    const masterSwitch = createSwitch("enable115ActorFolderMatch", draft.enable115ActorFolderMatch);
    const autoSwitch = createSwitch("enable115ActorAutoSelect", draft.enable115ActorAutoSelect);
    const mergeSwitch = createSwitch("enable115ActorMergeFolder", draft.enable115ActorMergeFolder);
    const parseInfoSwitch = createSwitch("enable115ActorParseInfo", draft.enable115ActorParseInfo);

    const maxResultsInput = doc.createElement("input");
    maxResultsInput.type = "number";
    maxResultsInput.className = "jhs-field jhs-115-actor-row__number";
    maxResultsInput.setAttribute("data-jhs-actor-field", "oneOneFiveActorMaxResults");
    maxResultsInput.min = String(ONE115_ACTOR_MAX_RESULTS_MIN);
    maxResultsInput.max = String(ONE115_ACTOR_MAX_RESULTS_MAX);
    maxResultsInput.step = "1";
    maxResultsInput.value = String(draft.oneOneFiveActorMaxResults);

    const switchSection = doc.createElement("section");
    switchSection.className = "jhs-115-actor-section";
    const switchTitle = doc.createElement("h4");
    switchTitle.className = "jhs-115-actor-section__title";
    switchTitle.textContent = "匹配开关";
    switchSection.append(
        switchTitle,
        buildFormRow(doc, "enable115ActorFolderMatch", "启用演员文件夹匹配", "离线前按演员名检索 115 目录，默认关闭", masterSwitch, false),
        buildFormRow(doc, "enable115ActorAutoSelect", "强匹配自动免窗", "命中强匹配演员目录或有效自定义目录时直接跳过确认弹窗", autoSwitch, false),
        buildFormRow(doc, "enable115ActorMergeFolder", "并入演员目录", "命中演员目录时将视频直接并入该目录（flatten）", mergeSwitch, false),
        buildFormRow(doc, "enable115ActorParseInfo", "解析详情页演员信息", "从详情页文本提取演员名并置顶参与目录匹配", parseInfoSwitch, false),
        buildFormRow(doc, "oneOneFiveActorMaxResults", "最大候选数", "单次匹配最多显示的候选目录数量（1–20）", maxResultsInput, false),
    );

    const pathSection = doc.createElement("section");
    pathSection.className = "jhs-115-actor-section";
    const pathTitle = doc.createElement("h4");
    pathTitle.className = "jhs-115-actor-section__title";
    pathTitle.textContent = "目录与兜底";
    const pickError = doc.createElement("p");
    pickError.className = "jhs-115-actor-hint";
    pickError.setAttribute("data-jhs-actor-pick-error", "");
    pickError.setAttribute("role", "status");
    pickError.hidden = true;

    const dispatchInput = (/** @type {HTMLElement} */ target) => {
        const EventCtor = doc.defaultView?.Event || Event;
        target.dispatchEvent(new EventCtor("input", { bubbles: true }));
    };
    const dispatchChange = (/** @type {HTMLElement} */ target) => {
        const EventCtor = doc.defaultView?.Event || Event;
        target.dispatchEvent(new EventCtor("change", { bubbles: true }));
    };

    /** @type {Record<One115ActorPathField, string>} */
    const rawPaths = {
        oneOneFiveActorFolderRoot: draft.oneOneFiveActorFolderRoot,
        oneOneFiveActorCustomDir: draft.oneOneFiveActorCustomDir,
    };

    /** @param {One115ActorPathField} field @param {string} labelText @param {string} descText @param {string} placeholder */
    const buildPathField = (field, labelText, descText, placeholder) => {
        const group = doc.createElement("div");
        group.className = "jhs-115-actor-path-group";

        const input = doc.createElement("input");
        input.type = "text";
        input.id = `${idPrefix}-${field}`;
        input.className = "jhs-field";
        input.setAttribute("data-jhs-actor-field", field);
        input.value = draft[field];
        input.placeholder = placeholder;

        const pickBtn = doc.createElement("button");
        pickBtn.type = "button";
        pickBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
        pickBtn.setAttribute("data-jhs-actor-pick", field);
        pickBtn.textContent = "选择目录…";
        const hasPicker = typeof subdialogConfig.pickFolder === "function";
        pickBtn.disabled = !hasPicker;
        if (!hasPicker) pickBtn.title = "目录选择器尚未接入";

        scope.listen(input, "input", () => {
            rawPaths[field] = input.value;
            draft[field] = input.value.trim();
            pickError.hidden = true;
            pickError.textContent = "";
        });

        let picking = false;
        scope.listen(pickBtn, "click", async () => {
            const pickFolder = subdialogConfig.pickFolder;
            if (picking || typeof pickFolder !== "function") return;
            picking = true;
            pickBtn.disabled = true;
            pickError.hidden = true;
            pickError.textContent = "";
            try {
                const picked = await pickFolder({
                    field,
                    currentPath: input.value.trim(),
                    trigger: pickBtn,
                });
                if (scope.disposed || !input.isConnected) return;
                const nextPath = typeof picked === "string"
                    ? picked
                    : (picked && typeof picked === "object" && typeof picked.path === "string" ? picked.path : null);
                if (nextPath !== null) {
                    input.value = nextPath.trim();
                    rawPaths[field] = input.value;
                    draft[field] = input.value;
                    dispatchInput(input);
                }
            } catch (error) {
                if (!scope.disposed && pickError.isConnected) {
                    pickError.textContent = `选择目录失败：${error instanceof Error ? error.message : String(error)}`;
                    pickError.hidden = false;
                }
            } finally {
                picking = false;
                if (!scope.disposed && pickBtn.isConnected) {
                    pickBtn.disabled = typeof subdialogConfig.pickFolder !== "function";
                }
            }
        });

        group.append(input, pickBtn);
        return { input, row: buildFormRow(doc, field, labelText, descText, group, true, input.id) };
    };

    const rootField = buildPathField(
        "oneOneFiveActorFolderRoot",
        "演员目录根路径",
        "仅在该 115 目录内检索演员文件夹；留空则全盘搜索",
        "例：/演员库（留空全盘搜）",
    );
    const customField = buildPathField(
        "oneOneFiveActorCustomDir",
        "自定义目录",
        "作为优先级列表中 custom 项的目标目录",
        "例：/云下载/待分类",
    );
    pathSection.append(pathTitle, rootField.row, customField.row);

    const orderSection = doc.createElement("section");
    orderSection.className = "jhs-115-actor-section";
    const orderTitle = doc.createElement("h4");
    orderTitle.className = "jhs-115-actor-section__title";
    orderTitle.textContent = "匹配优先级顺序";
    const orderDesc = doc.createElement("p");
    orderDesc.className = "jhs-115-actor-row__desc";
    orderDesc.textContent = "从高到低尝试匹配目录策略，支持键盘聚焦与上下移动调整。";
    const orderList = doc.createElement("ol");
    orderList.className = "jhs-115-actor-order-list";
    orderList.setAttribute("data-jhs-actor-order-list", "");

    const orderHint = doc.createElement("p");
    orderHint.className = "jhs-115-actor-hint";
    orderHint.setAttribute("data-jhs-actor-order-hint", "");
    orderHint.setAttribute("role", "status");
    orderHint.textContent = "原优先级配置已损坏，已回退默认顺序（actor,manual,custom）。";

    const parsedInitialOrder = parseActorOrder(draft.oneOneFiveActorOrder);
    let currentOrder = parsedInitialOrder || [...ONE115_ACTOR_ORDER_ITEMS];
    let rawOrder = currentOrder.join(",");
    const orderWasFallback = !parsedInitialOrder;
    orderHint.hidden = !orderWasFallback;
    if (orderWasFallback) {
        draft.oneOneFiveActorOrder = rawOrder;
    }

    /** @param {string} [focusItem] @param {"up" | "down"} [focusDir] */
    const renderOrderList = (focusItem, focusDir) => {
        orderList.replaceChildren();
        currentOrder.forEach((item, index) => {
            const meta = ONE115_ACTOR_ORDER_META[item] || { label: item, shortLabel: item };
            const li = doc.createElement("li");
            li.className = "jhs-115-actor-order-item";
            li.setAttribute("data-jhs-actor-order-row", item);

            const rank = doc.createElement("span");
            rank.className = "jhs-115-actor-order-item__rank";
            rank.textContent = String(index + 1);

            const info = doc.createElement("div");
            info.className = "jhs-115-actor-order-item__info";
            const label = doc.createElement("span");
            label.className = "jhs-115-actor-order-item__label";
            label.textContent = meta.label;
            const code = doc.createElement("code");
            code.className = "jhs-115-actor-order-item__code";
            code.textContent = item;
            info.append(label, code);

            const actions = doc.createElement("div");
            actions.className = "jhs-115-actor-order-item__actions";

            const makeMoveBtn = (/** @type {"up" | "down"} */ direction) => {
                const isUp = direction === "up";
                const btn = doc.createElement("button");
                btn.type = "button";
                btn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm jhs-115-actor-order-btn";
                btn.setAttribute("data-jhs-actor-order-item", item);
                btn.setAttribute("data-jhs-actor-order-move", direction);
                btn.setAttribute("aria-label", `${isUp ? "上移" : "下移"} ${meta.label}（当前第 ${index + 1} 项）`);
                btn.textContent = isUp ? "▲" : "▼";
                btn.disabled = isUp ? index === 0 : index === currentOrder.length - 1;
                btn.addEventListener("click", () => {
                    const targetIndex = isUp ? index - 1 : index + 1;
                    if (targetIndex < 0 || targetIndex >= currentOrder.length) return;
                    const nextOrder = [...currentOrder];
                    [nextOrder[index], nextOrder[targetIndex]] = [nextOrder[targetIndex], nextOrder[index]];
                    currentOrder = nextOrder;
                    rawOrder = nextOrder.join(",");
                    draft.oneOneFiveActorOrder = rawOrder;
                    orderHint.hidden = true;
                    renderOrderList(item, direction);
                    dispatchChange(orderList);
                });
                return btn;
            };

            const upBtn = makeMoveBtn("up");
            const downBtn = makeMoveBtn("down");
            actions.append(upBtn, downBtn);
            li.append(rank, info, actions);
            orderList.append(li);

            if (focusItem === item) {
                const preferred = focusDir === "up" ? upBtn : downBtn;
                const fallback = focusDir === "up" ? downBtn : upBtn;
                const target = !preferred.disabled ? preferred : fallback;
                if (!target.disabled) target.focus({ preventScroll: true });
            }
        });
    };
    renderOrderList();
    orderSection.append(orderTitle, orderDesc, orderHint, orderList);

    const aliasesSection = doc.createElement("section");
    aliasesSection.className = "jhs-115-actor-section";
    const aliasesTitle = doc.createElement("h4");
    aliasesTitle.className = "jhs-115-actor-section__title";
    aliasesTitle.textContent = "自定义演员别名";
    const aliasesTextarea = doc.createElement("textarea");
    aliasesTextarea.id = `${idPrefix}-oneOneFiveActorAliases`;
    aliasesTextarea.className = "jhs-field jhs-textarea jhs-115-actor-textarea";
    aliasesTextarea.setAttribute("data-jhs-actor-field", "oneOneFiveActorAliases");
    aliasesTextarea.rows = 4;
    aliasesTextarea.value = draft.oneOneFiveActorAliases;
    aliasesTextarea.placeholder = "# 注释行以 # 开头\n主名 = 别名1, 别名2";
    aliasesSection.append(
        aliasesTitle,
        buildFormRow(doc, "oneOneFiveActorAliases", "多行别名规则", "支持 # 注释、主名 = 别名1, 别名2，最多 16000 字符", aliasesTextarea, true, aliasesTextarea.id),
    );

    form.append(disabledHint, switchSection, pathSection, orderSection, aliasesSection);
    body.append(form);

    // Mount picker error outside the scroll body above the dirty banner so both stay visible without overlap.
    const subdialogShell = body.parentElement?.matches?.("[data-jhs-115-subdialog-shell]") ? body.parentElement : null;
    const dirtyBanner = subdialogShell?.querySelector?.("[data-jhs-115-subdialog-dirty]") ?? null;
    if (subdialogShell && dirtyBanner) {
        pickError.classList.add("jhs-115-actor-hint--footer");
        subdialogShell.insertBefore(pickError, dirtyBanner);
        scope.addCleanup(() => pickError.remove());
    } else {
        pathSection.append(pickError);
    }

    let rawMaxResults = maxResultsInput.value;
    let rawAliases = aliasesTextarea.value;

    scope.listen(masterSwitch, "change", () => {
        draft.enable115ActorFolderMatch = masterSwitch.checked;
        disabledHint.hidden = masterSwitch.checked;
    });
    scope.listen(autoSwitch, "change", () => {
        draft.enable115ActorAutoSelect = autoSwitch.checked;
    });
    scope.listen(mergeSwitch, "change", () => {
        draft.enable115ActorMergeFolder = mergeSwitch.checked;
    });
    scope.listen(parseInfoSwitch, "change", () => {
        draft.enable115ActorParseInfo = parseInfoSwitch.checked;
    });
    scope.listen(maxResultsInput, "input", () => {
        rawMaxResults = maxResultsInput.value;
        const parsed = parseMaxResultsInput(maxResultsInput.value);
        maxResultsInput.setCustomValidity?.(parsed.valid ? "" : parsed.message);
        if (parsed.valid) draft.oneOneFiveActorMaxResults = parsed.value;
    });
    scope.listen(aliasesTextarea, "input", () => {
        rawAliases = aliasesTextarea.value;
        draft.oneOneFiveActorAliases = aliasesTextarea.value;
    });

    return {
        validate: () => {
            const rootError = validateActorPath(rawPaths.oneOneFiveActorFolderRoot, "115 演员目录根路径");
            if (rootError) return { valid: false, message: rootError, field: rootField.input };

            const customError = validateActorPath(rawPaths.oneOneFiveActorCustomDir, "115 演员自定义目录");
            if (customError) return { valid: false, message: customError, field: customField.input };

            const maxCheck = parseMaxResultsInput(rawMaxResults);
            if (!maxCheck.valid) return { valid: false, message: maxCheck.message, field: maxResultsInput };

            const aliasError = validateActorAliases(rawAliases);
            if (aliasError) return { valid: false, message: aliasError, field: aliasesTextarea };

            const parsedOrder = parseActorOrder(rawOrder);
            if (!parsedOrder) return { valid: false, message: "匹配优先级必须完整包含 actor、manual、custom 且不可重复", field: orderList };

            draft.oneOneFiveActorFolderRoot = rawPaths.oneOneFiveActorFolderRoot.trim();
            draft.oneOneFiveActorCustomDir = rawPaths.oneOneFiveActorCustomDir.trim();
            draft.oneOneFiveActorMaxResults = maxCheck.value;
            draft.oneOneFiveActorAliases = rawAliases;
            draft.oneOneFiveActorOrder = parsedOrder.join(",");
            return null;
        },
    };
}

/** Idempotently register the UI-02(3) 115 actor folder match subdialog entry.
 * @param {{ pickFolder?: One115ActorPickFolder | null }} [options]
 */
export function ensureOne15ActorSubdialogRegistered(options = {}) {
    if (Object.hasOwn(options, "pickFolder")) {
        subdialogConfig.pickFolder = typeof options.pickFolder === "function" ? options.pickFolder : null;
    }

    const existing = getRegisteredOne15SubdialogEntries().find((entry) => entry.id === ONE115_ACTOR_SUBDIALOG_ID);
    if (existing) return existing;

    /** @type {import("./one115-subdialogs.js").One115SubdialogEntry} */
    const entry = {
        id: ONE115_ACTOR_SUBDIALOG_ID,
        title: "演员文件夹匹配",
        dialogTitle: "115 演员文件夹匹配配置",
        keys: [...ONE115_ACTOR_SETTING_KEYS],
        summary: formatOne15ActorSummary,
        renderBody: renderActorSubdialogBody,
    };
    registerOne115SubdialogEntry(entry);
    return entry;
}
