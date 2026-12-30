// @ts-check

import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { OwnedPopover } from "../../core/owned-popover.js";
import { HOST_BUTTON_RESET_GUARD } from "../../core/theme.js";
import {
    ONE115_WEB_COVER_WIDTH_DEFAULT,
    ONE115_WEB_COVER_WIDTH_MAX,
    ONE115_WEB_COVER_WIDTH_MIN,
    ONE115_WEB_INFO_MODES,
    ONE115_WEB_INFO_TARGETS,
    ONE115_WEB_STILLS_WIDTH_DEFAULT,
    ONE115_WEB_STILLS_WIDTH_MAX,
    ONE115_WEB_STILLS_WIDTH_MIN,
} from "../../services/resource-settings-service.js";

export const ONE115_WEB_POPOVER_STYLE_ID = "jhs-115-web-popover-style";
export const DEFAULT_MAIN_SETTINGS_URL = "https://javdb.com/";
export const SLIDER_THROTTLE_MS = 200;

const ALLOWED_MAIN_HOSTS = new Set(["javdb.com", "www.javdb.com", "javbus.com", "www.javbus.com"]);
const TRANSLATE_TITLE_READONLY_LABEL = "115 站内信息卡标题翻译（只读跟随主站「标题翻译」）";
const READONLY_LOCKED_NOTICE = "设置桥数据异常已只读保护，请前往主站检查并重新保存配置";
const CONFLICT_NOTICE = "设置保存冲突，已保留最新远端配置；如仍不同步，请刷新页面或前往主站保存";
const STALE_EPOCH_NOTICE = "主站已导入或恢复配置，已丢弃未提交草稿；如仍不同步，请刷新页面或前往主站保存";
const WRITE_ERROR_NOTICE = "写入设置桥失败，请检查油猴管理器存储权限后重试";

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
const INFO_MODE_LABELS = Object.freeze({
    off: "关闭",
    compact: "精简",
    standard: "标准",
    full: "完整",
});

/** @type {Readonly<Record<string, string>>} */
const INFO_TARGET_LABELS = Object.freeze({
    all: "全部",
    video: "仅视频",
    folder: "仅文件夹",
});

/** @type {ReadonlyArray<[string, string]>} */
const MENU_CHILD_DEFS = Object.freeze([
    ["enable115WebMenuMove", "移动并合并"],
    ["enable115WebMenuOrganize", "按模板整理"],
    ["enable115WebMenuSmartActor", "智能演员归档"],
    ["enable115WebMenuRename", "规范改名"],
    ["enable115WebMenuSubtitle", "传字幕"],
    ["enable115WebMenuCover", "传伴生封面"],
    ["enable115WebMenuJump", "外站跳转"],
    ["enable115WebMenuActions", "预告与预览图"],
]);

const MENU_CHILD_KEYS = Object.freeze(MENU_CHILD_DEFS.map(([key]) => key));

export const ONE115_WEB_POPOVER_STYLES = `
.jhs-115-topbar-btn${HOST_BUTTON_RESET_GUARD} {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--jhs-space-1);
    height: 32px;
    min-height: 32px;
    flex-shrink: 0;
    padding: 0 var(--jhs-space-3);
    border: 1px solid var(--jhs-border-strong);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface-2);
    color: var(--jhs-text);
    font-family: var(--jhs-font);
    font-size: var(--jhs-font-size-xs);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
    cursor: pointer;
    white-space: nowrap;
}
.jhs-115-topbar-btn:hover${HOST_BUTTON_RESET_GUARD},
.jhs-115-topbar-btn:focus-visible${HOST_BUTTON_RESET_GUARD} {
    border-color: var(--jhs-accent);
    background: var(--jhs-accent-tint);
    color: var(--jhs-accent);
    outline: none;
}
.jhs-115-popover {
    box-sizing: border-box;
    width: 320px;
    max-width: calc(100vw - 16px);
    overflow-y: auto;
    padding: var(--jhs-space-3);
    border: 1px solid var(--jhs-border-strong);
    border-radius: var(--jhs-radius-md);
    background: var(--jhs-surface);
    color: var(--jhs-text);
    box-shadow: var(--jhs-shadow-lg);
    font-family: var(--jhs-font);
    font-size: var(--jhs-font-size-sm);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-popover[hidden] {
    display: none;
}
.jhs-115-popover__body {
    display: grid;
    gap: var(--jhs-space-2);
}
.jhs-115-popover__title {
    margin: 0;
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
}
.jhs-115-popover__notice {
    margin: 0;
    padding: var(--jhs-space-2);
    border: 1px solid var(--jhs-danger);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-danger-tint);
    color: var(--jhs-danger-text);
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-popover__section {
    display: grid;
    gap: var(--jhs-space-1);
    padding-top: var(--jhs-space-2);
    border-top: 1px solid var(--jhs-border);
}
.jhs-115-popover__row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--jhs-space-2);
    min-height: 28px;
}
.jhs-owned-popover.jhs-115-popover label:is(.jhs-115-popover__row, .jhs-115-popover__check):has(> :is(.jhs-switch, .mini-switch, .jhs-checkbox)) {
    min-height: 26px;
}
.jhs-owned-popover.jhs-115-popover label.jhs-115-popover__row:has(> :is(.jhs-switch, .mini-switch)) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--jhs-space-2);
    width: 100%;
    box-sizing: border-box;
}
.jhs-owned-popover.jhs-115-popover label.jhs-115-popover__row > :is(.jhs-switch, .mini-switch) {
    margin: 0;
    justify-self: end;
    flex: none;
}
.jhs-115-popover__row.is-disabled .jhs-115-popover__label,
.jhs-115-popover__row.is-disabled .jhs-115-popover__output {
    color: var(--jhs-text-disabled);
}
.jhs-115-popover__readonly-row {
    display: grid;
    gap: var(--jhs-space-half);
    padding: var(--jhs-space-1) var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface-2);
}
.jhs-115-popover__readonly-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--jhs-space-2);
}
.jhs-115-popover__readonly-badge {
    flex: 0 0 auto;
    padding: 0 var(--jhs-space-1);
    border: 1px solid var(--jhs-border-strong);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-tight);
    white-space: nowrap;
}
.jhs-115-popover__readonly-row[data-translate-state="active"] .jhs-115-popover__readonly-badge {
    border-color: var(--jhs-accent);
    background: var(--jhs-accent-tint);
    color: var(--jhs-accent);
}
.jhs-115-popover__hint {
    margin: 0;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-popover__readonly-row.is-disabled .jhs-115-popover__label,
.jhs-115-popover__readonly-row.is-disabled .jhs-115-popover__hint {
    color: var(--jhs-text-disabled);
}
.jhs-115-popover__label {
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-popover__select {
    min-width: 108px;
    padding: var(--jhs-space-half) var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface-2);
    color: var(--jhs-text);
    font-family: var(--jhs-font);
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-popover__range-wrap {
    display: flex;
    align-items: center;
    gap: var(--jhs-space-2);
}
.jhs-115-popover__range {
    width: 120px;
}
.jhs-115-popover__output {
    min-width: 42px;
    text-align: right;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    font-variant-numeric: tabular-nums;
}
.jhs-115-popover__menu-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--jhs-space-1) var(--jhs-space-2);
}
.jhs-115-popover__check {
    display: inline-flex;
    align-items: center;
    gap: var(--jhs-space-1);
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-xs);
    cursor: pointer;
}
.jhs-115-popover__check.is-disabled {
    color: var(--jhs-text-disabled);
    cursor: not-allowed;
}
.jhs-115-popover__footer {
    padding-top: var(--jhs-space-2);
    border-top: 1px solid var(--jhs-border);
}
.jhs-owned-popover .jhs-115-popover__link-btn${HOST_BUTTON_RESET_GUARD} {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    min-height: 32px;
    padding: 0 var(--jhs-space-3);
    border: 1px solid var(--jhs-border-strong);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface-2);
    color: var(--jhs-accent);
    font-family: var(--jhs-font);
    font-size: var(--jhs-font-size-xs);
    font-weight: var(--jhs-font-weight-semibold);
    text-align: center;
    cursor: pointer;
}
.jhs-owned-popover .jhs-115-popover__link-btn:hover${HOST_BUTTON_RESET_GUARD},
.jhs-owned-popover .jhs-115-popover__link-btn:focus-visible${HOST_BUTTON_RESET_GUARD} {
    border-color: var(--jhs-accent);
    background: var(--jhs-accent-tint);
    outline: none;
}
.jhs-115-trailer-dialog,
.jhs-115-move-retry {
    box-sizing: border-box;
    display: grid;
    gap: var(--jhs-space-3);
    padding: var(--jhs-space-3) var(--jhs-space-4);
    background: var(--jhs-surface);
    color: var(--jhs-text);
    font-family: var(--jhs-font);
    font-size: var(--jhs-font-size-sm);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-trailer-dialog__video {
    display: block;
    width: 100%;
    max-height: 70vh;
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface-2);
}
.jhs-115-trailer-dialog__actions,
.jhs-115-move-retry__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--jhs-space-2);
}
.jhs-115-move-retry__warnings {
    margin: 0;
    padding: var(--jhs-space-2);
    border: 1px solid var(--jhs-danger);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-danger-tint);
    color: var(--jhs-danger-text);
    font-size: var(--jhs-font-size-xs);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}
`;

/** @param {Document | null | undefined} doc @param {{register?: (id: string, css: string) => () => void} | null} [styles] */
export function ensureOne15WebPopoverStyles(doc, styles = null) {
    if (doc?.getElementById?.(ONE115_WEB_POPOVER_STYLE_ID)) return () => {};
    if (typeof styles?.register === "function") {
        return styles.register(ONE115_WEB_POPOVER_STYLE_ID, ONE115_WEB_POPOVER_STYLES);
    }
    if (!doc?.head) return () => {};
    const style = doc.createElement("style");
    style.id = ONE115_WEB_POPOVER_STYLE_ID;
    style.textContent = ONE115_WEB_POPOVER_STYLES;
    doc.head.append(style);
    return () => { style.remove(); };
}

/** Validate main-site URL against strict HTTPS allowlist for safe GM_openInTab navigation.
 * @param {unknown} rawUrl
 * @returns {string}
 */
export function resolveMainSiteSettingsUrl(rawUrl) {
    const candidate = String(rawUrl ?? "").trim();
    if (!candidate) return DEFAULT_MAIN_SETTINGS_URL;
    try {
        const parsed = new URL(candidate);
        if (parsed.protocol !== "https:") return DEFAULT_MAIN_SETTINGS_URL;
        if (!ALLOWED_MAIN_HOSTS.has(parsed.hostname.toLowerCase())) return DEFAULT_MAIN_SETTINGS_URL;
        return parsed.href;
    } catch {
        return DEFAULT_MAIN_SETTINGS_URL;
    }
}

/** @param {unknown} value @param {number} fallback @param {number} min @param {number} max */
function clampSlider(value, fallback, min, max) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, Math.round(parsed)));
}

/**
 * Create the 320px bidirectional top-bar quick settings popover for 115.com.
 * Uses OwnedPopover, throttles slider GM writes (>=200ms), discards drafts on epoch bump,
 * and opens the main site via GM_openInTab without ever calling openSettingsUi.
 * @param {{
 *   hostAdapter: { mountTopBarEntry: (el: Element, scope?: LifecycleScope) => () => void },
 *   settingsBridge: {
 *     read: () => { epoch: number, seq: number, writable: Record<string, any>, projection?: Record<string, any>, readonlyLocked?: boolean },
 *     patchWritable: (patch: Record<string, any>, options?: { expectedEpoch?: number, expectedSeq?: number }) => any,
 *     subscribe: (handler: (event: any) => void, scope?: LifecycleScope) => () => void,
 *   },
 *   styles?: { register?: (id: string, css: string) => () => void } | null,
 *   openInTab?: ((url: string, options?: Record<string, any>) => unknown) | null,
 *   mainSiteUrl?: string,
 *   onPreview?: (key: string, value: number) => void,
 *   onNotify?: (message: string, kind?: string) => void,
 *   throttleMs?: number,
 *   doc?: Document,
 *   win?: Window | null,
 *   logger?: { warn?: (...args: unknown[]) => void } | null,
 * }} deps
 */
export function createOne115QuickSettingsPopover(deps) {
    const {
        hostAdapter,
        settingsBridge,
        styles = null,
        openInTab = /** @type {any} */ (globalThis).GM_openInTab,
        mainSiteUrl = DEFAULT_MAIN_SETTINGS_URL,
        onPreview,
        onNotify,
        throttleMs = SLIDER_THROTTLE_MS,
        doc = globalThis.document,
        win = doc?.defaultView ?? null,
        logger = null,
    } = deps;

    /** @type {LifecycleScope | null} */
    let rootScope = null;
    /** @type {() => void} */
    let releaseStyles = () => {};
    /** @type {() => void} */
    let releaseTopBarMount = () => {};
    /** @type {OwnedPopover | null} */
    let ownedPopover = null;
    /** @type {HTMLButtonElement | null} */
    let triggerBtn = null;
    /** @type {HTMLDivElement | null} */
    let panelEl = null;
    /** @type {HTMLParagraphElement | null} */
    let readonlyNoticeEl = null;
    /** @type {HTMLParagraphElement | null} */
    let statusEl = null;
    /** @type {HTMLDivElement | null} */
    let translateRowEl = null;
    /** @type {HTMLSpanElement | null} */
    let translateBadgeEl = null;
    /** @type {HTMLParagraphElement | null} */
    let translateHintEl = null;
    /** @type {Map<string, HTMLInputElement | HTMLSelectElement>} */
    const controls = new Map();
    /** @type {Map<string, HTMLElement>} */
    const rows = new Map();
    /** @type {Map<string, HTMLOutputElement>} */
    const outputs = new Map();
    /** @type {Map<string, number>} */
    const draftValues = new Map();
    /** @type {Map<string, ReturnType<typeof setTimeout>>} */
    const throttleTimers = new Map();
    let lastEpoch = 0;
    let lastLocked = false;

    const clearPendingDrafts = () => {
        for (const timer of throttleTimers.values()) clearTimeout(timer);
        throttleTimers.clear();
        draftValues.clear();
    };

    /** @param {string} text @param {boolean} [isError] */
    const showNotice = (text, isError = false) => {
        if (!statusEl) return;
        statusEl.textContent = text;
        statusEl.hidden = !text;
        statusEl.classList.toggle("jhs-115-popover__notice", isError);
    };

    const syncControlsFromBridge = () => {
        const snap = settingsBridge.read();
        const writable = snap?.writable ?? {};
        const projection = snap?.projection ?? {};
        const locked = Boolean(snap?.readonlyLocked);
        lastEpoch = Number.isSafeInteger(snap?.epoch) ? snap.epoch : 0;
        lastLocked = locked;

        if (readonlyNoticeEl) readonlyNoticeEl.hidden = !locked;
        if (statusEl?.textContent === READONLY_LOCKED_NOTICE) {
            showNotice("");
        }

        const infoMode = ONE115_WEB_INFO_MODES.includes(String(writable.oneOneFiveWebInfoMode))
            ? String(writable.oneOneFiveWebInfoMode)
            : "off";
        const infoOff = infoMode === "off";
        const ctxOn = Boolean(writable.enable115WebContextMenu);
        const translateState = resolveTranslateTitleState(infoMode, projection.translateTitle === true);
        if (translateRowEl) {
            translateRowEl.setAttribute("data-translate-state", translateState.state);
            translateRowEl.classList.toggle("is-disabled", locked || translateState.disabled);
        }
        if (translateBadgeEl) translateBadgeEl.textContent = translateState.badge;
        if (translateHintEl) translateHintEl.textContent = translateState.desc;

        const setSelect = (/** @type {string} */ key, /** @type {string} */ value, /** @type {boolean} */ disabled) => {
            const el = /** @type {HTMLSelectElement | undefined} */ (controls.get(key));
            if (!el) return;
            el.value = value;
            el.disabled = disabled;
            rows.get(key)?.classList.toggle("is-disabled", disabled);
        };
        const setSlider = (/** @type {string} */ key, /** @type {number} */ value, /** @type {boolean} */ disabled) => {
            const el = /** @type {HTMLInputElement | undefined} */ (controls.get(key));
            if (!el) return;
            const effective = draftValues.has(key) ? /** @type {number} */ (draftValues.get(key)) : value;
            el.value = String(effective);
            el.disabled = disabled;
            const output = outputs.get(key);
            if (output) output.textContent = `${effective}px`;
            rows.get(key)?.classList.toggle("is-disabled", disabled);
        };
        const setCheck = (/** @type {string} */ key, /** @type {boolean} */ checked, /** @type {boolean} */ disabled) => {
            const el = /** @type {HTMLInputElement | undefined} */ (controls.get(key));
            if (!el) return;
            el.checked = checked;
            el.disabled = disabled;
            rows.get(key)?.classList.toggle("is-disabled", disabled);
        };

        setSelect("oneOneFiveWebInfoMode", infoMode, locked);
        setSelect(
            "oneOneFiveWebInfoTarget",
            ONE115_WEB_INFO_TARGETS.includes(String(writable.oneOneFiveWebInfoTarget)) ? String(writable.oneOneFiveWebInfoTarget) : "all",
            locked || infoOff,
        );
        setSlider(
            "oneOneFiveWebCoverWidth",
            clampSlider(writable.oneOneFiveWebCoverWidth, ONE115_WEB_COVER_WIDTH_DEFAULT, ONE115_WEB_COVER_WIDTH_MIN, ONE115_WEB_COVER_WIDTH_MAX),
            locked || infoOff,
        );
        setSlider(
            "oneOneFiveWebStillsWidth",
            clampSlider(writable.oneOneFiveWebStillsWidth, ONE115_WEB_STILLS_WIDTH_DEFAULT, ONE115_WEB_STILLS_WIDTH_MIN, ONE115_WEB_STILLS_WIDTH_MAX),
            locked || infoOff,
        );
        setCheck("enable115WebActressAvatar", Boolean(writable.enable115WebActressAvatar), locked);
        setCheck("enable115WebCoverHover", Boolean(writable.enable115WebCoverHover), locked);
        setCheck("enable115WebContextMenu", ctxOn, locked);
        for (const key of MENU_CHILD_KEYS) {
            setCheck(key, Boolean(writable[key]), locked || !ctxOn);
        }
        setCheck("enable115WebMoveTouchFolder", Boolean(writable.enable115WebMoveTouchFolder), locked);
    };

    /** @param {Record<string, any>} patch */
    const commitPatch = (patch) => {
        const snap = settingsBridge.read();
        if (snap?.readonlyLocked) {
            clearPendingDrafts();
            onNotify?.(READONLY_LOCKED_NOTICE, "error");
            syncControlsFromBridge();
            return;
        }
        try {
            const result = settingsBridge.patchWritable(patch, {
                expectedEpoch: snap.epoch,
                expectedSeq: snap.seq,
            });
            if (result && result.ok === false && result.reason === "readonly-locked") {
                clearPendingDrafts();
                onNotify?.(READONLY_LOCKED_NOTICE, "error");
                syncControlsFromBridge();
                if (!lastLocked) showNotice(READONLY_LOCKED_NOTICE, true);
                return;
            } else if (result && result.ok === false && result.reason === "conflict") {
                clearPendingDrafts();
                showNotice(CONFLICT_NOTICE, true);
                onNotify?.(CONFLICT_NOTICE, "warning");
            } else if (result && result.ok === false && result.reason === "stale-epoch") {
                clearPendingDrafts();
                showNotice(STALE_EPOCH_NOTICE, true);
                onNotify?.(STALE_EPOCH_NOTICE, "warning");
            } else {
                showNotice("");
            }
        } catch (error) {
            if (/** @type {any} */ (error)?.code === "STALE_EPOCH") {
                clearPendingDrafts();
                showNotice(STALE_EPOCH_NOTICE, true);
                onNotify?.(STALE_EPOCH_NOTICE, "warning");
                syncControlsFromBridge();
                return;
            }
            logger?.warn?.("[one115-web] quick popover write failed", error);
            showNotice(WRITE_ERROR_NOTICE, true);
            onNotify?.(WRITE_ERROR_NOTICE, "error");
        }
        syncControlsFromBridge();
    };

    /** @param {string} key @param {number} value */
    const scheduleSliderWrite = (key, value) => {
        draftValues.set(key, value);
        if (throttleTimers.has(key)) return;
        const timer = setTimeout(() => {
            throttleTimers.delete(key);
            const latest = draftValues.get(key);
            draftValues.delete(key);
            if (latest !== undefined) commitPatch({ [key]: latest });
        }, Math.max(200, throttleMs));
        throttleTimers.set(key, timer);
    };

    /** @param {string} key @param {number} value */
    const flushSliderWrite = (key, value) => {
        const existing = throttleTimers.get(key);
        if (existing) {
            clearTimeout(existing);
            throttleTimers.delete(key);
        }
        draftValues.delete(key);
        commitPatch({ [key]: value });
    };

    const buildDom = () => {
        controls.clear();
        rows.clear();
        outputs.clear();

        const trigger = doc.createElement("button");
        trigger.type = "button";
        trigger.className = "jhs-115-topbar-btn";
        trigger.setAttribute("data-jhs-115-quick-trigger", "true");
        trigger.setAttribute("aria-haspopup", "dialog");
        trigger.setAttribute("aria-expanded", "false");
        trigger.textContent = "JHS";

        const panel = doc.createElement("div");
        panel.className = "jhs-115-popover";
        panel.setAttribute("data-jhs-115-quick-popover", "true");
        panel.setAttribute("role", "dialog");
        panel.setAttribute("aria-label", "JHS 115 站内快捷设置");
        panel.hidden = true;

        const body = doc.createElement("div");
        body.className = "jhs-115-popover__body";

        const title = doc.createElement("h3");
        title.className = "jhs-115-popover__title";
        title.textContent = "115 站内快捷设置";
        body.append(title);

        const readonlyNotice = doc.createElement("p");
        readonlyNotice.className = "jhs-115-popover__notice";
        readonlyNotice.setAttribute("data-jhs-readonly-notice", "true");
        readonlyNotice.textContent = READONLY_LOCKED_NOTICE;
        readonlyNotice.hidden = true;
        body.append(readonlyNotice);
        readonlyNoticeEl = readonlyNotice;

        const status = doc.createElement("p");
        status.className = "jhs-115-popover__label";
        status.setAttribute("role", "status");
        status.hidden = true;
        body.append(status);
        statusEl = status;

        const makeSelectRow = (/** @type {string} */ key, /** @type {string} */ labelText, /** @type {readonly string[]} */ options, /** @type {Record<string, string>} */ labels) => {
            const row = doc.createElement("div");
            row.className = "jhs-115-popover__row";
            const label = doc.createElement("label");
            label.className = "jhs-115-popover__label";
            label.textContent = labelText;
            const select = doc.createElement("select");
            select.className = "jhs-115-popover__select";
            select.setAttribute("data-setting-key", key);
            for (const optValue of options) {
                const opt = doc.createElement("option");
                opt.value = optValue;
                opt.textContent = labels[optValue] || optValue;
                select.append(opt);
            }
            select.addEventListener("change", () => commitPatch({ [key]: select.value }));
            row.append(label, select);
            controls.set(key, select);
            rows.set(key, row);
            return row;
        };

        const makeSliderRow = (/** @type {string} */ key, /** @type {string} */ labelText, /** @type {number} */ min, /** @type {number} */ max, /** @type {number} */ fallback) => {
            const row = doc.createElement("div");
            row.className = "jhs-115-popover__row";
            const label = doc.createElement("label");
            label.className = "jhs-115-popover__label";
            label.textContent = labelText;
            const wrap = doc.createElement("div");
            wrap.className = "jhs-115-popover__range-wrap";
            const input = doc.createElement("input");
            input.type = "range";
            input.className = "jhs-115-popover__range";
            input.min = String(min);
            input.max = String(max);
            input.step = "1";
            input.setAttribute("data-setting-key", key);
            const output = doc.createElement("output");
            output.className = "jhs-115-popover__output";
            output.setAttribute("data-output-for", key);
            output.textContent = `${fallback}px`;
            input.addEventListener("input", () => {
                const value = clampSlider(input.value, fallback, min, max);
                output.textContent = `${value}px`;
                onPreview?.(key, value);
                scheduleSliderWrite(key, value);
            });
            input.addEventListener("change", () => {
                const value = clampSlider(input.value, fallback, min, max);
                output.textContent = `${value}px`;
                flushSliderWrite(key, value);
            });
            wrap.append(input, output);
            row.append(label, wrap);
            controls.set(key, input);
            rows.set(key, row);
            outputs.set(key, output);
            return row;
        };

        const makeCheckRow = (/** @type {string} */ key, /** @type {string} */ labelText, compact = false) => {
            const label = doc.createElement("label");
            label.className = compact ? "jhs-115-popover__check" : "jhs-115-popover__row";
            const input = doc.createElement("input");
            input.type = "checkbox";
            if (compact) {
                input.className = "jhs-checkbox";
            } else {
                input.className = "jhs-switch mini-switch";
                input.setAttribute("role", "switch");
            }
            input.setAttribute("data-setting-key", key);
            input.addEventListener("change", () => commitPatch({ [key]: input.checked }));
            const text = doc.createElement("span");
            text.className = "jhs-115-popover__label";
            text.textContent = labelText;
            if (compact) label.append(input, text);
            else label.append(text, input);
            controls.set(key, input);
            rows.set(key, label);
            return label;
        };

        const translateRow = doc.createElement("div");
        translateRow.className = "jhs-115-popover__readonly-row";
        translateRow.setAttribute("data-jhs-translate-readonly-row", "true");
        const translateHead = doc.createElement("div");
        translateHead.className = "jhs-115-popover__readonly-head";
        const translateLabel = doc.createElement("span");
        translateLabel.className = "jhs-115-popover__label";
        translateLabel.textContent = TRANSLATE_TITLE_READONLY_LABEL;
        const translateBadge = doc.createElement("span");
        translateBadge.className = "jhs-115-popover__readonly-badge";
        translateBadge.setAttribute("data-jhs-translate-readonly-badge", "true");
        translateHead.append(translateLabel, translateBadge);
        const translateHint = doc.createElement("p");
        translateHint.className = "jhs-115-popover__hint";
        translateHint.setAttribute("data-jhs-translate-readonly-hint", "true");
        translateRow.append(translateHead, translateHint);
        translateRowEl = translateRow;
        translateBadgeEl = translateBadge;
        translateHintEl = translateHint;

        const infoSection = doc.createElement("div");
        infoSection.className = "jhs-115-popover__section";
        infoSection.append(
            makeSelectRow("oneOneFiveWebInfoMode", "信息卡展示模式", ONE115_WEB_INFO_MODES, INFO_MODE_LABELS),
            makeSelectRow("oneOneFiveWebInfoTarget", "作用范围", ONE115_WEB_INFO_TARGETS, INFO_TARGET_LABELS),
            makeSliderRow("oneOneFiveWebCoverWidth", "封面宽度", ONE115_WEB_COVER_WIDTH_MIN, ONE115_WEB_COVER_WIDTH_MAX, ONE115_WEB_COVER_WIDTH_DEFAULT),
            makeSliderRow("oneOneFiveWebStillsWidth", "剧照宽度", ONE115_WEB_STILLS_WIDTH_MIN, ONE115_WEB_STILLS_WIDTH_MAX, ONE115_WEB_STILLS_WIDTH_DEFAULT),
            translateRow,
            makeCheckRow("enable115WebActressAvatar", "演员文件夹圆形头像"),
            makeCheckRow("enable115WebCoverHover", "悬浮封面大图预览"),
        );
        body.append(infoSection);

        const menuSection = doc.createElement("div");
        menuSection.className = "jhs-115-popover__section";
        menuSection.append(makeCheckRow("enable115WebContextMenu", "启用右键增强菜单"));
        const menuGrid = doc.createElement("div");
        menuGrid.className = "jhs-115-popover__menu-grid";
        for (const [key, label] of MENU_CHILD_DEFS) {
            menuGrid.append(makeCheckRow(key, label, true));
        }
        menuSection.append(menuGrid);
        body.append(menuSection);

        const moveSection = doc.createElement("div");
        moveSection.className = "jhs-115-popover__section";
        moveSection.append(makeCheckRow("enable115WebMoveTouchFolder", "触碰目标文件夹更新时间"));
        body.append(moveSection);

        const footer = doc.createElement("div");
        footer.className = "jhs-115-popover__footer";
        const fullBtn = doc.createElement("button");
        fullBtn.type = "button";
        fullBtn.className = "jhs-115-popover__link-btn";
        fullBtn.setAttribute("data-jhs-open-main-settings", "true");
        fullBtn.textContent = "前往主站打开完整设置";
        fullBtn.addEventListener("click", () => {
            const safeUrl = resolveMainSiteSettingsUrl(mainSiteUrl);
            if (typeof openInTab === "function") {
                openInTab(safeUrl, { active: true, insert: true });
                return;
            }
            if (typeof win?.open === "function") {
                win.open(safeUrl, "_blank", "noopener,noreferrer");
            }
        });
        footer.append(fullBtn);
        body.append(footer);

        panel.append(body);
        triggerBtn = trigger;
        panelEl = panel;
    };

    const start = () => {
        if (rootScope && !rootScope.disposed) return;
        rootScope = new LifecycleScope("one115-web:quick-popover");
        releaseStyles = ensureOne15WebPopoverStyles(doc, styles);
        buildDom();
        if (!triggerBtn || !panelEl) return;

        releaseTopBarMount = hostAdapter.mountTopBarEntry(triggerBtn, rootScope) ?? (() => {});
        doc.body.append(panelEl);
        ownedPopover = new OwnedPopover(triggerBtn, panelEl, {
            minWidth: 320,
            maxWidth: 320,
            maxHeight: 640,
            manageKeyboard: false,
        });

        rootScope.listen(triggerBtn, "click", (event) => {
            if (!triggerBtn?.isConnected) return;
            event.preventDefault();
            event.stopPropagation();
            if (!ownedPopover) return;
            if (ownedPopover.opened) {
                ownedPopover.close(true);
            } else {
                syncControlsFromBridge();
                ownedPopover.open();
            }
        });

        settingsBridge.subscribe((event) => {
            const incomingEpoch = Number.isSafeInteger(event?.epoch) ? event.epoch : lastEpoch;
            if (event?.epochIncreased || incomingEpoch > lastEpoch || event?.cleared || event?.readonlyLocked) {
                clearPendingDrafts();
            }
            syncControlsFromBridge();
        }, rootScope);

        syncControlsFromBridge();
    };

    const destroy = () => {
        clearPendingDrafts();
        ownedPopover?.close(false);
        ownedPopover = null;
        releaseTopBarMount();
        releaseTopBarMount = () => {};
        panelEl?.remove();
        panelEl = null;
        triggerBtn?.remove();
        triggerBtn = null;
        readonlyNoticeEl = null;
        statusEl = null;
        translateRowEl = null;
        translateBadgeEl = null;
        translateHintEl = null;
        controls.clear();
        rows.clear();
        outputs.clear();
        lastLocked = false;
        rootScope?.dispose();
        rootScope = null;
        releaseStyles();
        releaseStyles = () => {};
    };

    return Object.freeze({
        start,
        refresh: syncControlsFromBridge,
        destroy,
    });
}
