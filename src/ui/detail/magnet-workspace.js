// @ts-check

import { parseBooleanSetting } from "../../core/feature-helpers.js";
import { isAbortError } from "../../core/jhs-error.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { normalizeMagnetKey } from "../../core/magnet-model.js";
import { assessMagnetQuality } from "../../core/magnet-quality.js";
import { MagnetResultsView } from "./magnet-results.js";

export const MAGNET_WORKSPACE_STYLES = `
.jhs-magnet-ws{display:grid;gap:var(--jhs-space-3);min-width:0;color:var(--jhs-text)}
.jhs-magnet-ws__tabs-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--jhs-space-2)}
.jhs-magnet-ws__default-tab{display:inline-flex;align-items:center;gap:var(--jhs-space-2);font-size:var(--jhs-font-size-xs);color:var(--jhs-text-muted)}
.jhs-magnet-ws__default-tab select{min-height:var(--jhs-control-height-sm);padding:var(--jhs-space-1) var(--jhs-space-2);font-size:var(--jhs-font-size-xs)}
.jhs-magnet-ws__agg-pane{display:grid;gap:var(--jhs-space-2);min-width:0}
.jhs-magnet-ws__header{position:sticky;top:0;z-index:var(--jhs-z-content);display:grid;gap:var(--jhs-space-2);padding:var(--jhs-space-2) var(--jhs-space-3);border:1px solid var(--jhs-border);border-radius:var(--jhs-radius-md);background:var(--jhs-surface-2)}
.jhs-magnet-ws__toolbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--jhs-space-2);min-width:0}
.jhs-magnet-ws__controls-left{display:flex;flex-wrap:wrap;align-items:center;gap:var(--jhs-space-2);flex:1 1 360px;min-width:0}
.jhs-magnet-ws__secondary{display:flex;flex-wrap:wrap;align-items:center;gap:var(--jhs-space-1) var(--jhs-space-2);min-width:0}
.jhs-magnet-ws__sort-bar{display:inline-flex;flex-wrap:wrap;align-items:center;gap:var(--jhs-space-half);padding:var(--jhs-space-half);border:1px solid var(--jhs-border);border-radius:var(--jhs-radius-md);background:var(--jhs-surface)}
.jhs-magnet-ws__sort-bar .jhs-segmented__item{min-height:28px;padding:0 var(--jhs-space-2);font-size:var(--jhs-font-size-xs);white-space:nowrap}
.jhs-magnet-ws__sort-bar .jhs-segmented__item[aria-pressed="true"]{background:var(--jhs-accent-tint);color:var(--jhs-accent-text);box-shadow:inset 0 -2px 0 var(--jhs-accent)}
.jhs-magnet-ws__filter-bar,.jhs-magnet-ws__source-chips,.jhs-magnet-ws__actions{display:flex;flex-wrap:wrap;align-items:center;gap:var(--jhs-space-1);min-width:0}
.jhs-magnet-ws__source-chips:empty{display:none}
.jhs-magnet-ws__source-picker{position:relative;display:inline-flex;flex-shrink:0}
.jhs-magnet-ws__source-menu{left:0;right:auto;min-width:220px;max-height:260px;overflow-y:auto}
.jhs-magnet-ws__source-item{justify-content:space-between}
.jhs-magnet-ws__source-slow{font-size:var(--jhs-font-size-xs);color:var(--jhs-warning-text)}
.jhs-magnet-ws__keyword{min-width:130px;flex:1 1 150px;min-height:var(--jhs-control-height-sm);padding:var(--jhs-space-1) var(--jhs-space-2);font-size:var(--jhs-font-size-xs);background:var(--jhs-surface)}
.jhs-magnet-ws__filter-bar .jhs-chip[aria-pressed="true"],.jhs-magnet-source-chip[aria-pressed="true"]{border-color:var(--jhs-accent);background:var(--jhs-accent-tint);color:var(--jhs-accent-text)}
.jhs-magnet-source-chip{cursor:pointer}
.jhs-magnet-source-chip.is-error,.jhs-magnet-source-chip.is-timeout{border-color:var(--jhs-danger);background:var(--jhs-danger-tint);color:var(--jhs-danger-text)}
.jhs-magnet-source-chip.is-partial{border-color:var(--jhs-warning);background:var(--jhs-warning-tint);color:var(--jhs-warning-text)}
.jhs-magnet-source-chip.is-ok{border-color:var(--jhs-border);background:var(--jhs-surface);color:var(--jhs-text)}
.jhs-magnet-ws__stats{font-size:var(--jhs-font-size-xs);color:var(--jhs-text-muted);white-space:nowrap}
.jhs-magnet-ws__stats:empty{display:none}
.jhs-magnet-ws__source-errors,.jhs-magnet-ws__native-filter{display:flex;flex-wrap:wrap;align-items:center;gap:var(--jhs-space-2);padding:var(--jhs-space-2) var(--jhs-space-3);border:1px solid var(--jhs-border);border-radius:var(--jhs-radius-sm);background:var(--jhs-surface-2);font-size:var(--jhs-font-size-xs);color:var(--jhs-text-muted)}
.jhs-magnet-ws__source-errors{border-color:var(--jhs-danger);background:var(--jhs-danger-tint);color:var(--jhs-danger-text)}
.jhs-magnet-ws__error-item{display:inline-flex;align-items:center;gap:var(--jhs-space-1)}
.jhs-magnet-ws__filters-fold{min-width:0;max-width:100%}
.jhs-magnet-ws__filters-fold>summary{cursor:pointer;font-size:var(--jhs-font-size-xs);color:var(--jhs-text-muted);margin-bottom:var(--jhs-space-1)}
.jhs-magnet-ws__native-state{min-height:96px;padding:var(--jhs-space-4)}
.jhs-magnet-ws--compact{gap:var(--jhs-space-2)}
.jhs-magnet-ws--compact .jhs-magnet-ws__header{padding:var(--jhs-space-2)}
.jhs-magnet-ws--compact .jhs-magnet-ws__controls-left{flex:1 1 100%}
`;

const SORT_ITEMS = Object.freeze([
    { key: "quality", label: "综合", defaultSort: "quality" },
    { key: "sources", label: "多站", defaultSort: "sources" },
    { key: "seeders", label: "做种", defaultSort: "seeders" },
    { key: "date", label: "日期 ↓", descSort: "date-desc", ascSort: "date-asc", descLabel: "日期 ↓", ascLabel: "日期 ↑" },
    { key: "size", label: "大小 ↓", descSort: "size-desc", ascSort: "size-asc", descLabel: "大小 ↓", ascLabel: "大小 ↑" },
]);

const FILTER_OPTIONS = Object.freeze([
    ["subtitle", "字幕"],
    ["4k", "4K"],
    ["1080p", "1080P"],
    ["uncensored", "无码"],
    ["multisource", "多站"],
    ["has-files", "有文件数"],
]);

/** @param {Document} doc @param {string} tag @param {string} [className] @param {string} [text] */
function createEl(doc, tag, className = "", text = "") {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}

/** @param {unknown} value */
function safeHttpLink(value) {
    const text = String(value ?? "").trim();
    return /^https?:\/\//i.test(text) ? text : "";
}

/** @param {Record<string, any>} state */
function formatSourceErrorReason(state) {
    const code = String(state.errorCode || "").trim();
    const msg = String(state.error || state.warning || "").trim();
    if (code === "CIRCUIT_OPEN" && Number(state.retryRemainingSec) > 0) {
        return `${code} (${state.retryRemainingSec}s)`;
    }
    if (code && msg && !msg.includes(code)) return `${code}: ${msg}`;
    return code || msg || (state.status === "timeout" ? "TIMEOUT" : "ERROR");
}

/** @param {Record<string, any>} patch @returns {Record<string, any>} */
function normalizeMetadataPatch(patch) {
    const source = patch && typeof patch === "object" ? patch : {};
    /** @type {Record<string, any>} */
    const normalized = { ...source };
    if (Array.isArray(source.files)) {
        normalized.files = [...source.files];
        if (normalized.fileCount === undefined) normalized.fileCount = normalized.files.length;
    } else if (typeof source.files === "number" && Number.isFinite(source.files) && source.files >= 0) {
        if (normalized.fileCount === undefined) normalized.fileCount = source.files;
        delete normalized.files;
    }
    return normalized;
}

/**
 * Shared magnet aggregation & native/aggregate dual-tab workspace UI orchestrator.
 */
export class MagnetWorkspace {
    /** @param {Record<string, any>} options */
    constructor(options = {}) {
        if (!options.magnetService) throw new TypeError("MagnetWorkspace requires magnetService");
        this.options = options;
        this.magnetService = options.magnetService;
        this.jquery = typeof options.jquery === "function" ? options.jquery : null;
        const containerEl = options.container?.jquery ? options.container[0] : (options.container || null);
        this.doc = options.document ?? containerEl?.ownerDocument ?? globalThis.document;
        this.win = options.window ?? this.doc.defaultView ?? globalThis.window;

        this.scope = new LifecycleScope("magnet-workspace");
        this.releaseParentCleanup = null;
        if (options.scope && !options.scope.disposed) {
            this.releaseParentCleanup = options.scope.addCleanup(() => this.dispose());
        }
        this.disposed = false;
        this.mode = options.mode === "tabs" ? "tabs" : "aggregate-only";
        /** @type {"native" | "aggregate"} */
        this.defaultTab = options.defaultTab === "aggregate" ? "aggregate" : "native";
        this.compact = Boolean(options.compact);
        this._sortMode = String(options.sortMode || "quality");
        /** @type {Set<string>} */ this.activeFilters = new Set(Array.isArray(options.filters) ? options.filters : []);
        this.keywordFilter = "";
        this.activeSourceFilter = "";
        this.showHidden = Boolean(options.showHidden);
        this.hideLowQuality = parseBooleanSetting(options.hideLowQuality ?? options.enableMagnetsFilter, false);
        this.nativeFilterRestored = false;
        this.autoSwitchOnEmpty = options.autoSwitchOnEmpty !== false;
        this.userSelectedTab = false;

        this.carNum = String(options.carNum || options.movieContext?.carNum || "").trim();
        this.searchKeyword = String(options.keyword || this.carNum || "").trim();
        this.movieContext = options.movieContext ?? (this.carNum ? { carNum: this.carNum } : null);
        this.nativeItems = Array.isArray(options.nativeItems) ? [...options.nativeItems] : [];
        this.nativeState = this._normalizeNativeState(options.nativeState);

        if (this.carNum && this.nativeItems.length && typeof this.magnetService.seedNativeRows === "function") {
            this.magnetService.seedNativeRows(this.carNum, this.nativeItems);
        }

        this.availableSources = this._resolveAvailableSources();
        /** @type {Set<string>} */
        this.selectedSourceIds = new Set(
            Array.isArray(options.selectedSourceIds)
                ? options.selectedSourceIds
                : this.availableSources.filter((s) => s.enabled !== false).map((s) => s.id),
        );

        /** @type {Record<string, any> | null} */ this.snapshot = null;
        /** @type {Record<string, any> | null} */ this.pendingSnapshot = null;
        this.pendingPatched = false;
        /** @type {Map<string, Record<string, any>>} */ this.metadataPatches = new Map();
        /** @type {number | null} */ this.rafId = null;
        this.rafUsesTimeout = false;
        this.queryGen = 0;
        /** @type {LifecycleScope | null} */ this.queryScope = null;
        /** @type {Promise<any> | null} */ this.activePromise = null;
        this.queryPending = false;
        this.aggregateLoaded = false;

        this.root = createEl(this.doc, "div", `jhs-magnet-ws jhs-ui${this.compact ? " jhs-magnet-ws--compact" : ""}`);
        if (containerEl) containerEl.append(this.root);

        const dom = this._buildDom();
        this.nativeTabBtn = dom.nativeTabBtn;
        this.aggTabBtn = dom.aggTabBtn;
        this.defaultTabSelect = dom.defaultTabSelect;
        this.nativePane = dom.nativePane;
        this.nativeFilterBar = dom.nativeFilterBar;
        this.nativeFilterText = dom.nativeFilterText;
        this.nativeStateEl = dom.nativeStateEl;
        this.nativeHost = dom.nativeHost;
        this.nativeView = dom.nativeView;
        this.aggPane = dom.aggPane;
        this.aggHeader = dom.aggHeader;
        this.pickerTrigger = dom.pickerTrigger;
        this.pickerMenu = dom.pickerMenu;
        this.refreshBtn = dom.refreshBtn;
        this.retryFailedBtn = dom.retryFailedBtn;
        this.toggleHiddenBtn = dom.toggleHiddenBtn;
        this.sortBar = dom.sortBar;
        this.filterBar = dom.filterBar;
        this.keywordInput = dom.keywordInput;
        this.statsEl = dom.statsEl;
        this.sourceChipsEl = dom.sourceChipsEl;
        this.sourceErrorsEl = dom.sourceErrorsEl;
        this.aggregateView = dom.aggregateView;

        this._renderSourcePicker();
        this._syncSortBar();

        if (this.mode === "tabs") {
            this._syncNativeTabLabel();
            this._renderNative();
            const shouldAutoSwitch = this.nativeState.status === "ready"
                && this.nativeItems.length === 0
                && this.autoSwitchOnEmpty
                && this._hasAvailableAggregateSources();
            /** @type {"native" | "aggregate"} */
            const initialTab = shouldAutoSwitch ? "aggregate" : this.defaultTab;
            this.setActiveTab(initialTab, { autoLoad: options.autoStart !== false, userInitiated: false });
        } else if (options.autoStart !== false && this.searchKeyword) {
            this.activeTab = "aggregate";
            void this.loadAggregate();
        }
    }

    get sortMode() {
        return this._sortMode;
    }

    set sortMode(value) {
        this._sortMode = String(value || "quality");
        if (this.sortBar) this._syncSortBar();
    }

    /** @param {any} state */
    _normalizeNativeState(state) {
        if (!state || typeof state !== "object" || !state.status) {
            return { status: "ready", message: "", actionLabel: "", onAction: undefined };
        }
        const status = ["idle", "loading", "ready", "error", "auth-required"].includes(state.status)
            ? state.status
            : "ready";
        return {
            status,
            message: typeof state.message === "string" ? state.message : "",
            actionLabel: typeof state.actionLabel === "string" ? state.actionLabel : "",
            onAction: typeof state.onAction === "function" ? state.onAction : undefined,
        };
    }

    _hasAvailableAggregateSources() {
        if (!this.searchKeyword) return false;
        return this.selectedSourceIds.size > 0 || this.availableSources.some((src) => src.enabled !== false);
    }

    _syncNativeTabLabel() {
        if (!this.nativeTabBtn) return;
        if (this.nativeState.status === "loading" && this.nativeItems.length === 0) {
            this.nativeTabBtn.textContent = "站内磁力 (加载中)";
            return;
        }
        this.nativeTabBtn.textContent = `站内磁力 (${this.nativeItems.length})`;
    }

    _syncSortBar() {
        if (!this.sortBar) return;
        for (const btn of this.sortBar.querySelectorAll("button[data-sort-group]")) {
            const group = btn.getAttribute("data-sort-group");
            const item = SORT_ITEMS.find((entry) => entry.key === group);
            if (!item) continue;
            if (item.descSort && item.ascSort) {
                const isAsc = this._sortMode === item.ascSort;
                const isDesc = this._sortMode === item.descSort || (item.key === "date" && this._sortMode === "date");
                btn.setAttribute("data-sort", isAsc ? item.ascSort : item.descSort);
                btn.textContent = isAsc ? item.ascLabel : item.descLabel;
                btn.setAttribute("aria-pressed", String(isAsc || isDesc));
            } else {
                btn.setAttribute("aria-pressed", String(this._sortMode === item.defaultSort));
            }
        }
    }

    /** @param {Record<string, any> | null | undefined} st */
    _shouldShowSourceChip(st) {
        if (!st) return false;
        if (st.status === "pending" || ["error", "timeout", "partial"].includes(st.status)) return true;
        return st.status === "ok" && Number(st.count) > 0;
    }

    _resolveAvailableSources() {
        const builtIn = typeof this.magnetService.getResolvedBuiltInSources === "function"
            ? this.magnetService.getResolvedBuiltInSources({ settings: this.options.settings })
            : (Array.isArray(this.options.sources) ? this.options.sources : []);
        const custom = (Array.isArray(this.options.customSources) ? this.options.customSources : [])
            .filter((src) => src && src.id)
            .map((src) => ({ ...src, id: String(src.id).startsWith("custom:") ? src.id : `custom:${src.id}` }));
        return [...builtIn, ...custom];
    }

    _sharedResultOptions() {
        return {
            showControls: false,
            compact: this.compact,
            offlineEnabled: this.options.offlineEnabled !== false,
            ...(this.options.showOffline115 !== undefined ? { showOffline115: this.options.showOffline115 } : {}),
            ...(this.options.showOffline123 !== undefined ? { showOffline123: this.options.showOffline123 } : {}),
            ...(this.options.splitOfflineButtons !== undefined ? { splitOfflineButtons: this.options.splitOfflineButtons } : {}),
            isSubmitted: this.options.isSubmitted,
            receiptSet: this.options.receiptSet,
            renderExtraActions: this.options.renderExtraActions,
            onOffline: this.options.onOffline,
            onCopy: this.options.onCopy ?? (this.options.clipboard
                ? (/** @type {any} */ rec) => this.options.clipboard.copyText("磁力链接", rec.magnet)
                : undefined),
        };
    }

    _buildDom() {
        const doc = this.doc;
        /** @type {HTMLButtonElement | null} */ let nativeTabBtn = null;
        /** @type {HTMLButtonElement | null} */ let aggTabBtn = null;
        /** @type {HTMLSelectElement | null} */ let defaultTabSelect = null;
        /** @type {HTMLElement | null} */ let nativePane = null;
        /** @type {HTMLElement | null} */ let nativeFilterBar = null;
        /** @type {HTMLElement | null} */ let nativeFilterText = null;
        /** @type {HTMLElement | null} */ let nativeStateEl = null;
        /** @type {HTMLElement | null} */ let nativeHost = null;
        /** @type {MagnetResultsView | null} */ let nativeView = null;

        if (this.mode === "tabs") {
            const tabsBar = createEl(doc, "div", "jhs-magnet-ws__tabs-bar");
            const tabList = createEl(doc, "div", "jhs-segmented");
            tabList.setAttribute("role", "tablist");
            tabList.setAttribute("aria-label", "磁力视图");

            nativeTabBtn = /** @type {HTMLButtonElement} */ (createEl(doc, "button", "jhs-segmented__item", `站内磁力 (${this.nativeItems.length})`));
            nativeTabBtn.type = "button";
            nativeTabBtn.setAttribute("role", "tab");
            nativeTabBtn.setAttribute("data-tab", "native");

            aggTabBtn = /** @type {HTMLButtonElement} */ (createEl(doc, "button", "jhs-segmented__item", "聚合搜索"));
            aggTabBtn.type = "button";
            aggTabBtn.setAttribute("role", "tab");
            aggTabBtn.setAttribute("data-tab", "aggregate");

            tabList.append(nativeTabBtn, aggTabBtn);

            const defaultWrap = createEl(doc, "label", "jhs-magnet-ws__default-tab");
            defaultWrap.append(doc.createTextNode("默认页签"));
            const selectEl = /** @type {HTMLSelectElement} */ (createEl(doc, "select", "jhs-field"));
            defaultTabSelect = selectEl;
            selectEl.setAttribute("data-role", "default-tab-select");
            selectEl.setAttribute("aria-label", "默认页签");
            for (const [val, label] of [["native", "站内磁力"], ["aggregate", "聚合搜索"]]) {
                const opt = /** @type {HTMLOptionElement} */ (createEl(doc, "option", "", label));
                opt.value = val;
                opt.selected = val === this.defaultTab;
                selectEl.append(opt);
            }
            defaultWrap.append(selectEl);
            tabsBar.append(tabList, defaultWrap);
            this.root.append(tabsBar);

            this.scope.listen(nativeTabBtn, "click", () => this.setActiveTab("native", { userInitiated: true }));
            this.scope.listen(aggTabBtn, "click", () => this.setActiveTab("aggregate", { userInitiated: true }));
            this.scope.listen(selectEl, "change", () => {
                const next = selectEl.value === "aggregate" ? "aggregate" : "native";
                this.defaultTab = next;
                this.options.onDefaultTabChange?.(next);
            });

            nativePane = createEl(doc, "div", "jhs-magnet-ws__native-pane");
            nativePane.setAttribute("data-jhs-role", "native-magnets");
            nativeFilterBar = createEl(doc, "div", "jhs-magnet-ws__native-filter");
            nativeFilterBar.hidden = true;
            nativeFilterText = createEl(doc, "span");
            const restoreBtn = /** @type {HTMLButtonElement} */ (createEl(doc, "button", "jhs-btn jhs-btn--ghost jhs-btn--sm", "显示全部"));
            restoreBtn.type = "button";
            restoreBtn.setAttribute("data-action", "restore-native");
            nativeFilterBar.append(nativeFilterText, restoreBtn);
            this.scope.listen(restoreBtn, "click", () => {
                this.nativeFilterRestored = true;
                this._renderNative();
                this.options.onFilterLowQualityToggle?.(false);
            });

            nativeStateEl = createEl(doc, "div", "jhs-state jhs-magnet-ws__native-state");
            nativeStateEl.hidden = true;
            nativeHost = createEl(doc, "div");
            nativePane.append(nativeFilterBar, nativeStateEl, nativeHost);
            nativeView = new MagnetResultsView(nativeHost, this.jquery, {
                ...this._sharedResultOptions(),
                sort: this.sortMode,
                emptyText: "暂无站内磁力",
            });
            this.root.append(nativePane);
        }

        const aggPane = createEl(doc, "div", "jhs-magnet-ws__agg-pane");
        this.root.append(aggPane);

        // Sticky light-surface header (2 compact rows)
        const aggHeader = createEl(doc, "div", "jhs-magnet-ws__header");
        const toolbar = createEl(doc, "div", "jhs-magnet-ws__toolbar");
        const controlsLeft = createEl(doc, "div", "jhs-magnet-ws__controls-left");
        const pickerWrap = createEl(doc, "div", "jhs-magnet-ws__source-picker");
        const pickerTrigger = /** @type {HTMLButtonElement} */ (createEl(doc, "button", "jhs-btn jhs-btn--secondary jhs-btn--sm"));
        pickerTrigger.type = "button";
        pickerTrigger.setAttribute("data-role", "source-picker-trigger");
        pickerTrigger.setAttribute("aria-expanded", "false");
        const pickerMenu = createEl(doc, "div", "jhs-popover jhs-magnet-ws__source-menu");
        pickerMenu.setAttribute("data-role", "source-picker-menu");
        pickerMenu.hidden = true;
        pickerWrap.append(pickerTrigger, pickerMenu);

        this.scope.listen(pickerTrigger, "click", (event) => {
            event.stopPropagation();
            this._toggleSourcePicker(pickerMenu.hidden);
        });
        this.scope.listen(doc, "click", (event) => {
            if (pickerMenu.hidden) return;
            const target = /** @type {Node | null} */ (event.target);
            if (target && !pickerWrap.contains(target)) this._toggleSourcePicker(false);
        });
        this.scope.listen(doc, "keydown", (event) => {
            if (/** @type {KeyboardEvent} */ (event).key === "Escape" && !pickerMenu.hidden) {
                this._toggleSourcePicker(false);
                pickerTrigger.focus();
            }
        });

        const statsEl = createEl(doc, "span", "jhs-magnet-ws__stats");
        statsEl.setAttribute("role", "status");
        const actions = createEl(doc, "div", "jhs-magnet-ws__actions");
        const refreshBtn = /** @type {HTMLButtonElement} */ (createEl(doc, "button", "jhs-btn jhs-btn--secondary jhs-btn--sm", "刷新"));
        refreshBtn.type = "button";
        refreshBtn.setAttribute("data-action", "refresh");
        const retryFailedBtn = /** @type {HTMLButtonElement} */ (createEl(doc, "button", "jhs-btn jhs-btn--secondary jhs-btn--sm", "仅重试失败站"));
        retryFailedBtn.type = "button";
        retryFailedBtn.setAttribute("data-action", "retry-failed");
        retryFailedBtn.disabled = true;
        retryFailedBtn.hidden = true;
        const toggleHiddenBtn = /** @type {HTMLButtonElement} */ (createEl(doc, "button", "jhs-btn jhs-btn--ghost jhs-btn--sm", "显示被过滤项"));
        toggleHiddenBtn.type = "button";
        toggleHiddenBtn.setAttribute("data-action", "toggle-hidden");
        toggleHiddenBtn.setAttribute("aria-pressed", String(this.showHidden));
        toggleHiddenBtn.hidden = !this.showHidden;
        actions.append(statsEl, refreshBtn, retryFailedBtn, toggleHiddenBtn);

        this.scope.listen(refreshBtn, "click", () => { void this.loadAggregate({ refreshCache: true }); });
        this.scope.listen(retryFailedBtn, "click", () => { void this.retryFailed(); });
        this.scope.listen(toggleHiddenBtn, "click", () => {
            this.showHidden = !this.showHidden;
            this.options.onShowHiddenChange?.(this.showHidden);
            this._syncVisibleResults();
        });

        // 5-segment compact sort capsule
        const sortBar = createEl(doc, "div", "jhs-segmented jhs-magnet-ws__sort-bar");
        sortBar.setAttribute("role", "group");
        sortBar.setAttribute("aria-label", "排序方式");
        for (const item of SORT_ITEMS) {
            const btn = /** @type {HTMLButtonElement} */ (createEl(doc, "button", "jhs-segmented__item", item.label));
            btn.type = "button";
            btn.setAttribute("data-sort-group", item.key);
            btn.setAttribute("data-sort", item.descSort ?? item.defaultSort ?? "quality");
            btn.setAttribute("aria-pressed", "false");
            sortBar.append(btn);
        }
        this.scope.listen(sortBar, "click", (event) => {
            const btn = /** @type {HTMLElement | null} */ (event.target)?.closest?.("button[data-sort]");
            if (!btn) return;
            const group = btn.getAttribute("data-sort-group") || "";
            const item = SORT_ITEMS.find((entry) => entry.key === group);
            let nextSort = btn.getAttribute("data-sort") || "quality";
            if (item?.descSort && item?.ascSort) {
                const isDesc = this._sortMode === item.descSort || (item.key === "date" && this._sortMode === "date");
                const isAsc = this._sortMode === item.ascSort;
                nextSort = isDesc ? item.ascSort : isAsc ? item.descSort : item.descSort;
            }
            this.sortMode = nextSort;
            this.aggregateView.setState({ sort: nextSort });
            this.options.onSortChange?.(nextSort);
        });

        const keywordInput = /** @type {HTMLInputElement} */ (createEl(doc, "input", "jhs-field jhs-magnet-ws__keyword"));
        keywordInput.type = "search";
        keywordInput.placeholder = "过滤标题/文件名…";
        keywordInput.setAttribute("data-role", "keyword-filter");
        keywordInput.setAttribute("aria-label", "关键词过滤");
        this.scope.listen(keywordInput, "input", () => {
            this.keywordFilter = keywordInput.value;
            this.aggregateView.setState({ keyword: this.keywordFilter });
        });

        controlsLeft.append(pickerWrap, sortBar, keywordInput);
        toolbar.append(controlsLeft, actions);

        // Row 2: 6 filter chips + active/failed source chips
        const secondaryRow = createEl(doc, "div", "jhs-magnet-ws__secondary");
        const filterBar = createEl(doc, "div", "jhs-magnet-ws__filter-bar");
        for (const [key, label] of FILTER_OPTIONS) {
            const chip = /** @type {HTMLButtonElement} */ (createEl(doc, "button", "jhs-chip", label));
            chip.type = "button";
            chip.setAttribute("data-filter", key);
            chip.setAttribute("aria-pressed", String(this.activeFilters.has(key)));
            filterBar.append(chip);
        }

        this.scope.listen(filterBar, "click", (event) => {
            const chip = /** @type {HTMLElement | null} */ (event.target)?.closest?.("button[data-filter]");
            if (!chip) return;
            const key = chip.getAttribute("data-filter") || "";
            if (!key) return;
            if (this.activeFilters.has(key)) this.activeFilters.delete(key);
            else this.activeFilters.add(key);
            chip.setAttribute("aria-pressed", String(this.activeFilters.has(key)));
            this.aggregateView.setState({ filters: [...this.activeFilters] });
        });

        /** @type {HTMLElement} */
        let filterContainer = filterBar;
        if (this.compact) {
            const fold = /** @type {HTMLDetailsElement} */ (createEl(doc, "details", "jhs-magnet-ws__filters-fold"));
            const summary = createEl(doc, "summary", "", "筛选条件");
            fold.append(summary, filterBar);
            filterContainer = fold;
        }

        const sourceChipsEl = createEl(doc, "div", "jhs-magnet-ws__source-chips");
        const sourceErrorsEl = createEl(doc, "div", "jhs-magnet-ws__source-errors");
        sourceErrorsEl.hidden = true;

        this.scope.listen(sourceChipsEl, "click", (event) => {
            const chip = /** @type {HTMLElement | null} */ (event.target)?.closest?.("button[data-source-id]");
            if (!chip) return;
            const sourceId = chip.getAttribute("data-source-id") || "";
            this.activeSourceFilter = this.activeSourceFilter === sourceId ? "" : sourceId;
            this._syncSourceChips();
            this.aggregateView.setState({ sourceId: this.activeSourceFilter });
        });

        secondaryRow.append(filterContainer, sourceChipsEl);
        aggHeader.append(toolbar, secondaryRow);

        const aggListHost = createEl(doc, "div", "jhs-magnet-ws__results");
        const aggregateView = new MagnetResultsView(aggListHost, this.jquery, {
            ...this._sharedResultOptions(),
            sort: this.sortMode,
            filters: [...this.activeFilters],
            emptyText: "暂无磁力结果",
        });

        aggPane.append(aggHeader, sourceErrorsEl, aggListHost);
        return {
            nativeTabBtn, aggTabBtn, defaultTabSelect, nativePane, nativeFilterBar, nativeFilterText, nativeStateEl, nativeHost, nativeView,
            aggPane, aggHeader, pickerTrigger, pickerMenu, refreshBtn, retryFailedBtn, toggleHiddenBtn,
            sortBar, filterBar, keywordInput, statsEl, sourceChipsEl, sourceErrorsEl, aggregateView,
        };
    }

    /** @param {boolean} open */
    _toggleSourcePicker(open) {
        this.pickerMenu.hidden = !open;
        this.pickerMenu.classList.toggle("is-open", open);
        this.pickerTrigger.setAttribute("aria-expanded", String(open));
    }

    _renderSourcePicker() {
        const total = this.availableSources.length;
        const selected = this.availableSources.filter((s) => this.selectedSourceIds.has(s.id)).length;
        this.pickerTrigger.textContent = `站点 ${selected}/${total}`;
        this.pickerMenu.replaceChildren();
        for (const src of this.availableSources) {
            const row = createEl(this.doc, "label", "jhs-option-row jhs-magnet-ws__source-item");
            const left = createEl(this.doc, "span", "jhs-toolbar__group");
            const checkbox = /** @type {HTMLInputElement} */ (createEl(this.doc, "input", "jhs-checkbox"));
            checkbox.type = "checkbox";
            checkbox.value = src.id;
            checkbox.checked = this.selectedSourceIds.has(src.id);
            left.append(checkbox, createEl(this.doc, "span", "", src.name || src.id));
            row.append(left);
            if (src.slow) row.append(createEl(this.doc, "span", "jhs-magnet-ws__source-slow", "慢源"));
            this.pickerMenu.append(row);
        }
        if (!this._pickerBound) {
            this._pickerBound = true;
            this.scope.listen(this.pickerMenu, "change", (event) => {
                const input = /** @type {HTMLInputElement | null} */ (event.target);
                if (!input || input.tagName !== "INPUT") return;
                if (input.checked) this.selectedSourceIds.add(input.value);
                else {
                    this.selectedSourceIds.delete(input.value);
                    if (this.activeSourceFilter === input.value) {
                        this.activeSourceFilter = "";
                        this.aggregateView.setState({ sourceId: "" });
                    }
                }
                const selectedNow = this.availableSources.filter((s) => this.selectedSourceIds.has(s.id)).length;
                this.pickerTrigger.textContent = `站点 ${selectedNow}/${this.availableSources.length}`;
                if (this.mode === "aggregate-only" || this.activeTab === "aggregate") {
                    void this.loadAggregate();
                } else {
                    this.aggregateLoaded = false;
                }
            });
        }
    }

    /** @param {"native" | "aggregate"} tab @param {{ autoLoad?: boolean, userInitiated?: boolean }} [opts] */
    setActiveTab(tab, opts = {}) {
        if (this.disposed || this.mode !== "tabs") return;
        if (opts.userInitiated !== false) this.userSelectedTab = true;
        this.activeTab = tab;
        const isNative = tab === "native";
        this.nativeTabBtn?.setAttribute("aria-selected", String(isNative));
        this.aggTabBtn?.setAttribute("aria-selected", String(!isNative));
        if (this.nativePane) this.nativePane.hidden = !isNative;
        this.aggPane.hidden = isNative;
        if (!isNative && !this.aggregateLoaded && opts.autoLoad !== false && this.searchKeyword) {
            void this.loadAggregate();
        }
    }

    /** @param {{ status: "idle" | "loading" | "ready" | "error" | "auth-required", message?: string, actionLabel?: string, onAction?: () => void }} state */
    setNativeState(state) {
        if (this.disposed) return;
        this.nativeState = this._normalizeNativeState(state);
        this._syncNativeTabLabel();
        this._renderNative();
        if (this.nativeState.status === "ready" && this.nativeItems.length === 0) {
            this._maybeAutoSwitchOnEmpty(this.autoSwitchOnEmpty);
        }
    }

    /** @param {Record<string, any>[]} items @param {{ status?: "idle" | "loading" | "ready" | "error" | "auth-required", message?: string, actionLabel?: string, onAction?: () => void, autoSwitchOnEmpty?: boolean }} [options] */
    setNativeItems(items, options = {}) {
        if (this.disposed) return;
        this.nativeItems = Array.isArray(items) ? [...items] : [];
        if (this.carNum && this.nativeItems.length && typeof this.magnetService.seedNativeRows === "function") {
            this.magnetService.seedNativeRows(this.carNum, this.nativeItems);
        }
        const status = options.status || "ready";
        this.nativeState = this._normalizeNativeState({ ...options, status });
        this._syncNativeTabLabel();
        this._renderNative();
        const allowAutoSwitch = options.autoSwitchOnEmpty !== undefined
            ? options.autoSwitchOnEmpty !== false
            : this.autoSwitchOnEmpty;
        if (this.nativeState.status === "ready" && this.nativeItems.length === 0) {
            this._maybeAutoSwitchOnEmpty(allowAutoSwitch);
        }
    }

    /** @param {boolean} [allowAutoSwitch] */
    _maybeAutoSwitchOnEmpty(allowAutoSwitch = this.autoSwitchOnEmpty) {
        if (this.disposed || this.mode !== "tabs") return false;
        if (this.userSelectedTab || !allowAutoSwitch) return false;
        if (this.nativeState.status !== "ready" || this.nativeItems.length > 0) return false;
        if (!this._hasAvailableAggregateSources()) return false;
        this.setActiveTab("aggregate", { autoLoad: this.options.autoStart !== false, userInitiated: false });
        return true;
    }

    /** @param {boolean | string} enabled */
    setHideLowQuality(enabled) {
        this.hideLowQuality = parseBooleanSetting(enabled, false);
        this.nativeFilterRestored = false;
        this._renderNative();
    }

    _renderNativeState() {
        if (!this.nativeStateEl) return false;
        const { status, message, actionLabel, onAction } = this.nativeState;
        const hasState = status === "loading" || status === "error" || status === "auth-required";
        if (!hasState) {
            this.nativeStateEl.hidden = true;
            this.nativeStateEl.className = "jhs-state jhs-magnet-ws__native-state";
            this.nativeStateEl.replaceChildren();
            return false;
        }
        this.nativeStateEl.hidden = false;
        this.nativeStateEl.className = `jhs-state jhs-magnet-ws__native-state${status === "error" ? " jhs-state--error" : ""}`;
        const content = createEl(this.doc, "div", "jhs-state__content");
        const titleText = status === "loading"
            ? "正在加载站内磁力…"
            : status === "auth-required"
                ? "需要登录以获取站内磁力"
                : "站内磁力加载失败";
        content.append(createEl(this.doc, "p", "jhs-state__title", titleText));
        if (message) content.append(createEl(this.doc, "p", "jhs-state__description", message));
        if (status !== "loading" && (actionLabel || onAction)) {
            const btn = /** @type {HTMLButtonElement} */ (createEl(
                this.doc,
                "button",
                "jhs-btn jhs-btn--secondary jhs-btn--sm",
                actionLabel || (status === "auth-required" ? "登录 JavDB" : "重试"),
            ));
            btn.type = "button";
            btn.setAttribute("data-action", "native-state-action");
            if (onAction) btn.addEventListener("click", () => onAction());
            content.append(btn);
        }
        this.nativeStateEl.replaceChildren(content);
        return this.nativeItems.length === 0;
    }

    _renderNative() {
        if (this.disposed || !this.nativeView || this.nativeView.disposed) return;
        if (!this.root || !this.nativeHost || !this.root.contains(this.nativeHost)) return;
        if (this.nativeView.element && this.nativeView.element.parentElement !== this.nativeHost) return;
        const hideListForState = this._renderNativeState();
        if (hideListForState) {
            if (this.nativeFilterBar) this.nativeFilterBar.hidden = true;
            if (this.nativeHost) this.nativeHost.hidden = true;
            this.nativeView.update([], { offlineEnabled: this.options.offlineEnabled !== false });
            return;
        }
        if (this.nativeHost) this.nativeHost.hidden = false;
        const ruled = typeof this.magnetService.applyRules === "function"
            ? this.magnetService.applyRules(this.nativeItems, { settings: this.options.settings })
            : this.nativeItems;

        let displayItems = ruled;
        let hiddenLowCount = 0;
        if (this.hideLowQuality && !this.nativeFilterRestored) {
            const highItems = ruled.filter((/** @type {any} */ item) => (item._signals?.highQuality ?? assessMagnetQuality(item).highQuality));
            if (highItems.length > 0 && highItems.length < ruled.length) {
                hiddenLowCount = ruled.length - highItems.length;
                displayItems = highItems;
            }
        }

        if (this.nativeFilterBar && this.nativeFilterText) {
            this.nativeFilterBar.hidden = hiddenLowCount === 0;
            if (hiddenLowCount > 0) this.nativeFilterText.textContent = `已隐藏 ${hiddenLowCount} 条普通站内磁力`;
        }
        this.nativeView.update(displayItems, { offlineEnabled: this.options.offlineEnabled !== false });
    }

    /** @param {{ refreshCache?: boolean, carNum?: string, keyword?: string, movieContext?: Record<string, any> | null, nativeItems?: Record<string, any>[], nativeState?: Record<string, any> }} [options] */
    async loadAggregate(options = {}) {
        if (this.disposed) return null;
        const nextCarNum = options.carNum !== undefined ? String(options.carNum || "").trim() : this.carNum;
        const carChanged = nextCarNum !== this.carNum;
        if (options.carNum !== undefined) {
            this.carNum = nextCarNum;
            if (options.keyword === undefined) this.searchKeyword = nextCarNum;
        }
        if (options.keyword !== undefined) {
            this.searchKeyword = String(options.keyword || "").trim();
        }
        if (options.movieContext !== undefined) {
            this.movieContext = options.movieContext;
        } else if (carChanged) {
            this.movieContext = this.carNum ? { carNum: this.carNum } : null;
        }
        if (Array.isArray(options.nativeItems)) {
            this.nativeItems = [...options.nativeItems];
            this.nativeState = this._normalizeNativeState(options.nativeState);
            if (this.carNum && this.nativeItems.length && typeof this.magnetService.seedNativeRows === "function") {
                this.magnetService.seedNativeRows(this.carNum, this.nativeItems);
            }
            this._syncNativeTabLabel();
            this._renderNative();
        } else if (carChanged) {
            this.nativeItems = [];
            this.nativeState = this._normalizeNativeState(options.nativeState);
            this._syncNativeTabLabel();
            this._renderNative();
        }
        if (!this.searchKeyword) return null;

        this.metadataPatches.clear();
        this.pendingSnapshot = null;
        this.pendingPatched = false;
        if (carChanged || options.keyword !== undefined) {
            this.snapshot = null;
            this.activeSourceFilter = "";
            this.nativeFilterRestored = false;
        }

        this.aggregateLoaded = true;
        return this._runQuery((queryScope, onUpdate) => this.magnetService.aggregate(
            {
                keyword: this.searchKeyword,
                ...(this.carNum ? { carNum: this.carNum } : {}),
                ...(this.movieContext ? { movieRef: this.movieContext } : {}),
                sourceIds: [...this.selectedSourceIds],
                includeNative: this.options.includeNative !== false,
                includeHidden: this.showHidden,
                sortMode: this.sortMode,
            },
            {
                scope: queryScope,
                signal: queryScope.signal,
                refreshCache: Boolean(options.refreshCache),
                settings: this.options.settings,
                onUpdate,
            },
        ));
    }

    /** @param {string[] | null} [failedIds] */
    async retryFailed(failedIds = null) {
        if (this.disposed || !this.snapshot || this.queryPending) return null;
        return this._runQuery((queryScope, onUpdate) => this.magnetService.retryFailedSources(
            this.snapshot,
            failedIds,
            {
                scope: queryScope,
                signal: queryScope.signal,
                settings: this.options.settings,
                sortMode: this.sortMode,
                includeHidden: this.showHidden,
                onUpdate,
            },
        ));
    }

    /** @param {(queryScope: LifecycleScope, onUpdate: (snapshot: any) => void) => Promise<any>} executor */
    async _runQuery(executor) {
        const generation = ++this.queryGen;
        this.queryScope?.dispose();
        const queryScope = new LifecycleScope("magnet-ws-query");
        this.queryScope = queryScope;
        const releaseFromWs = !this.scope.disposed ? this.scope.addCleanup(() => queryScope.dispose()) : null;
        queryScope.addCleanup(() => releaseFromWs?.());

        const canCommit = () => !this.disposed && !this.scope.disposed && !queryScope.disposed && generation === this.queryGen;
        this.queryPending = true;
        this.retryFailedBtn.disabled = true;

        /** @type {Promise<any> | null} */
        let runPromise = null;
        runPromise = (async () => {
            try {
                const finalSnap = await executor(queryScope, (snap) => {
                    if (!canCommit()) return;
                    this.pendingSnapshot = snap;
                    this.pendingPatched = false;
                    this._scheduleRender();
                });
                if (!canCommit()) return null;
                this.queryPending = false;
                this._cancelScheduledRender();
                if (finalSnap) this._applySnapshot(finalSnap, { replayPatches: true });
                return finalSnap ? this.snapshot : finalSnap;
            } catch (error) {
                if (isAbortError(error) || !canCommit()) return null;
                throw error;
            } finally {
                if (generation === this.queryGen) this.queryPending = false;
                if (this.activePromise === runPromise) this.activePromise = null;
                queryScope.dispose();
            }
        })();

        this.activePromise = runPromise;
        return runPromise;
    }

    /** Wait for any in-flight aggregation or retry query to settle. */
    async whenReady() {
        if (this.activePromise) await this.activePromise;
    }

    /** @param {Record<string, any>} snap @param {string} key @param {Record<string, any>} patch */
    _applyPatchToSnapshot(snap, key, patch) {
        if (!snap || typeof snap !== "object") return snap;
        if (typeof this.magnetService.patchResultMetadata === "function") {
            return this.magnetService.patchResultMetadata(snap, key, patch, {
                settings: this.options.settings,
                sortMode: this.sortMode,
            });
        }
        /** @param {Record<string, any>} item */
        const mergeItem = (item) => {
            const itemKey = item?.key || normalizeMagnetKey(item?.magnet || item?.resource) || "";
            if (itemKey !== key) return item;
            return {
                ...item,
                ...patch,
                ...(Array.isArray(patch.files) ? { files: [...patch.files] } : {}),
            };
        };
        return {
            ...snap,
            ...(Array.isArray(snap.items) ? { items: snap.items.map(mergeItem) } : {}),
            ...(Array.isArray(snap.allItems) ? { allItems: snap.allItems.map(mergeItem) } : {}),
        };
    }

    /** @param {Record<string, any>} snap */
    _replayMetadataPatches(snap) {
        if (!snap || !this.metadataPatches.size) return snap;
        let next = snap;
        for (const [key, patch] of this.metadataPatches) {
            next = this._applyPatchToSnapshot(next, key, patch);
        }
        return next;
    }

    /** In-memory metadata backfill hook (updates files/sizeBytes and triggers coalesced redraw).
     * @param {string} canonicalKey
     * @param {Record<string, any>} patch
     */
    patchMetadata(canonicalKey, patch) {
        if (this.disposed || !this.snapshot) return null;
        const key = normalizeMagnetKey(canonicalKey) || String(canonicalKey || "").trim();
        if (!key) return null;
        const normalizedPatch = normalizeMetadataPatch(patch);
        const prevPatch = this.metadataPatches.get(key);
        const mergedPatch = prevPatch
            ? {
                ...prevPatch,
                ...normalizedPatch,
                ...(Array.isArray(normalizedPatch.files)
                    ? { files: [...normalizedPatch.files] }
                    : Array.isArray(prevPatch.files)
                        ? { files: [...prevPatch.files] }
                        : {}),
            }
            : normalizedPatch;
        this.metadataPatches.set(key, mergedPatch);

        const updated = this._applyPatchToSnapshot(this.snapshot, key, mergedPatch);
        this.snapshot = updated;
        this.pendingSnapshot = updated;
        this.pendingPatched = true;
        this._scheduleRender();
        return updated;
    }

    _scheduleRender() {
        if (this.disposed || this.rafId !== null) return;
        const hasRaf = typeof this.win?.requestAnimationFrame === "function";
        this.rafUsesTimeout = !hasRaf;
        const schedule = hasRaf
            ? this.win.requestAnimationFrame.bind(this.win)
            : (/** @type {FrameRequestCallback} */ cb) => Number(setTimeout(() => cb(Date.now()), 0));
        this.rafId = schedule(() => {
            this.rafId = null;
            if (this.disposed || this.scope.disposed) return;
            if (this.pendingSnapshot) {
                const snap = this.pendingSnapshot;
                const replayPatches = !this.pendingPatched;
                this.pendingSnapshot = null;
                this.pendingPatched = false;
                this._applySnapshot(snap, { replayPatches });
            }
        });
    }

    _cancelScheduledRender() {
        if (this.rafId === null) return;
        if (this.rafUsesTimeout) clearTimeout(this.rafId);
        else this.win?.cancelAnimationFrame?.(this.rafId);
        this.rafId = null;
    }

    /** @param {Record<string, any>} snap @param {{ replayPatches?: boolean }} [options] */
    _applySnapshot(snap, options = {}) {
        if (this.disposed) return;
        const resolved = options.replayPatches === false ? snap : this._replayMetadataPatches(snap);
        this.snapshot = resolved;
        if (this.activeSourceFilter && !this._shouldShowSourceChip(resolved.sourceStates?.[this.activeSourceFilter])) {
            this.activeSourceFilter = "";
        }
        this._syncStatsAndErrors(resolved);
        this._syncSourceChips();
        this._syncVisibleResults();
    }

    _syncVisibleResults() {
        if (this.disposed || !this.snapshot) return;
        const items = this.showHidden && Array.isArray(this.snapshot.allItems)
            ? this.snapshot.allItems
            : (Array.isArray(this.snapshot.items) ? this.snapshot.items : []);
        const hiddenCount = Number(this.snapshot.hiddenCount) || 0;
        this.toggleHiddenBtn.hidden = hiddenCount === 0 && !this.showHidden;
        this.toggleHiddenBtn.setAttribute("aria-pressed", String(this.showHidden));
        this.toggleHiddenBtn.textContent = this.showHidden
            ? "恢复规则过滤"
            : (hiddenCount > 0 ? `显示被过滤项 (${hiddenCount})` : "显示被过滤项");
        this.aggregateView.setState({
            sort: this.sortMode,
            filters: [...this.activeFilters],
            keyword: this.keywordFilter,
            sourceId: this.activeSourceFilter,
        });
        this.aggregateView.update(items, {
            offlineEnabled: this.options.offlineEnabled !== false,
            emptyText: this.snapshot.done === false ? "正在检索磁力…" : "未找到匹配磁力资源",
        });
    }

    /** @param {Record<string, any>} snap */
    _syncStatsAndErrors(snap) {
        const items = Array.isArray(snap.items) ? snap.items : [];
        const multiCount = items.filter((item) => Number(item.sourceCount) >= 2 || (Array.isArray(item.sources) && item.sources.length >= 2)).length;
        const completed = Number(snap.completedCount) || 0;
        const total = Number(snap.totalCount) || 0;
        const hiddenCount = Number(snap.hiddenCount) || 0;
        const suffix = !this.showHidden && hiddenCount > 0 ? ` · 过滤 ${hiddenCount}` : "";
        this.statsEl.textContent = `${items.length} 条 · ${completed}/${total} 站${suffix}`;
        this.statsEl.setAttribute("title", `${completed}/${total} 站已返回 · 去重后 ${items.length} 条 · 多站 ${multiCount}${!this.showHidden && hiddenCount > 0 ? ` · 已过滤 ${hiddenCount} 条` : ""}`);

        const states = Object.values(snap.sourceStates || {});
        const failedStates = states.filter((st) => st && ["error", "timeout", "partial"].includes(st.status));
        this.retryFailedBtn.hidden = failedStates.length === 0;
        this.retryFailedBtn.disabled = failedStates.length === 0 || this.queryPending;
        this.sourceErrorsEl.hidden = failedStates.length === 0;
        this.sourceErrorsEl.replaceChildren();
        for (const st of failedStates) {
            const item = createEl(this.doc, "span", "jhs-magnet-ws__source-item jhs-magnet-ws__error-item");
            item.append(createEl(this.doc, "span", "", `${st.name}：${formatSourceErrorReason(st)}`));
            const href = safeHttpLink(st.targetUrl);
            if (href) {
                const link = /** @type {HTMLAnchorElement} */ (createEl(this.doc, "a", "jhs-link", "原站直达"));
                link.href = href;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                item.append(link);
            }
            this.sourceErrorsEl.append(item);
        }
    }

    _syncSourceChips() {
        const states = Object.values(this.snapshot?.sourceStates || {});
        /** @type {Map<string, HTMLButtonElement>} */
        const existing = new Map();
        for (const node of this.sourceChipsEl.querySelectorAll("button[data-source-id]")) {
            const btn = /** @type {HTMLButtonElement} */ (node);
            existing.set(btn.getAttribute("data-source-id") || "", btn);
        }
        const seen = new Set();
        for (const st of states) {
            if (!this._shouldShowSourceChip(st)) continue;
            seen.add(st.id);
            const statusText = st.status === "pending"
                ? `${st.name} 查询中`
                : st.status === "ok"
                    ? `${st.name} ${st.count ?? 0}`
                    : st.status === "partial"
                        ? `${st.name} ${st.count ?? 0} (部分)`
                        : st.status === "timeout"
                            ? `${st.name} 超时`
                            : st.status === "skipped"
                                ? `${st.name} 跳过`
                                : `${st.name} 失败`;
            let chip = existing.get(st.id);
            if (!chip) {
                chip = /** @type {HTMLButtonElement} */ (createEl(this.doc, "button"));
                chip.type = "button";
                chip.setAttribute("data-source-id", st.id);
            }
            chip.className = `jhs-chip jhs-magnet-source-chip is-${st.status}`;
            chip.textContent = statusText;
            chip.setAttribute("aria-pressed", String(this.activeSourceFilter === st.id));
            if (["error", "timeout", "partial"].includes(st.status)) {
                chip.setAttribute("title", formatSourceErrorReason(st));
            } else {
                chip.removeAttribute("title");
            }
            this.sourceChipsEl.append(chip);
        }
        for (const [id, btn] of existing) {
            if (!seen.has(id)) btn.remove();
        }
    }

    /** @param {boolean} enabled */
    setOfflineEnabled(enabled) {
        this.options.offlineEnabled = Boolean(enabled);
        this.nativeView?.setOfflineEnabled(this.options.offlineEnabled);
        this.aggregateView.setOfflineEnabled(this.options.offlineEnabled);
    }

    /** Re-render extra action slots across all workspace result views without refetching data. */
    refreshExtraActions() {
        if (this.disposed) return;
        this.nativeView?.refreshExtraActions();
        this.aggregateView.refreshExtraActions();
    }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        this._cancelScheduledRender();
        this.pendingSnapshot = null;
        this.pendingPatched = false;
        this.metadataPatches.clear();
        this.queryScope?.dispose();
        this.queryScope = null;
        this.releaseParentCleanup?.();
        this.releaseParentCleanup = null;
        this.nativeView?.dispose();
        this.aggregateView.dispose();
        this.scope.dispose();
    }
}

/** Factory helper for creating a shared magnet workspace.
 * @param {Record<string, any>} options
 * @returns {MagnetWorkspace}
 */
export function createMagnetWorkspace(options) {
    return new MagnetWorkspace(options);
}
