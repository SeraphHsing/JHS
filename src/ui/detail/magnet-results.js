// @ts-check

import {
    canonicalSubmissionResource,
    normalizeMagnetKey,
    parseMagnetResource,
    parseMagnetSizeBytes,
    parseMagnetTimestamp,
    stripPromotionalSuffix,
} from "../../core/magnet-model.js";
import { calcMagnetScore, getMagnetQualitySignals, magnetGrade } from "../../core/magnet-quality.js";

export const MAGNET_RESULTS_STYLES = `
.jhs-magnet-view{display:grid;gap:var(--jhs-space-2);min-width:0;color:var(--jhs-text)}
.jhs-magnet-items{display:grid;min-width:0;border:1px solid var(--jhs-border);border-radius:var(--jhs-radius-md);background:var(--jhs-surface);overflow:hidden}
.jhs-magnet-view .magnet-result{display:grid;gap:var(--jhs-space-2);min-width:0;padding:var(--jhs-space-3) var(--jhs-space-4);border-bottom:1px solid var(--jhs-border)}
.jhs-magnet-view .magnet-result:last-child{border-bottom:0}
.jhs-magnet-view .magnet-result:hover{background:var(--jhs-surface-hover)}
.jhs-magnet-view .magnet-title{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--jhs-space-1) var(--jhs-space-2);width:100%;margin:0;min-width:0;font-weight:var(--jhs-font-weight-semibold)}
.jhs-magnet-view .magnet-title a{min-width:0;max-width:100%;color:var(--jhs-text);text-decoration:none;overflow-wrap:anywhere}
.jhs-magnet-view .magnet-title a:hover{color:var(--jhs-accent);text-decoration:underline}
.jhs-magnet-badges{display:inline-flex;flex-wrap:wrap;align-items:center;gap:var(--jhs-space-1)}
.jhs-magnet-view .magnet-score{margin:0;cursor:help}
.jhs-magnet-score--high{background:var(--jhs-success-tint);color:var(--jhs-success-text)}
.jhs-magnet-score--mid{background:var(--jhs-warning-tint);color:var(--jhs-warning-text)}
.jhs-magnet-score--low{background:var(--jhs-surface-2);color:var(--jhs-text-muted)}
.jhs-magnet-view .magnet-result__body{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:var(--jhs-space-2) var(--jhs-space-3);min-width:0}
.jhs-magnet-view .magnet-result__meta{display:grid;gap:var(--jhs-space-1);min-width:0}
.jhs-magnet-view .magnet-info{display:flex;flex-wrap:wrap;gap:var(--jhs-space-1) var(--jhs-space-3);color:var(--jhs-text-muted);font-size:var(--jhs-font-size-xs);overflow-wrap:anywhere}
.jhs-magnet-view .magnet-tags{display:flex;flex-wrap:wrap;align-items:center;gap:var(--jhs-space-1)}
.jhs-magnet-view .magnet-tags:empty{display:none}
.jhs-magnet-sources{font-size:var(--jhs-font-size-xs);color:var(--jhs-text-muted)}
.jhs-magnet-sources>summary{cursor:pointer;user-select:none;color:var(--jhs-accent-text)}
.jhs-magnet-sources__list{display:grid;gap:var(--jhs-space-1);margin:var(--jhs-space-1) 0 0;padding-left:var(--jhs-space-4)}
.jhs-magnet-sources__item{display:flex;flex-wrap:wrap;align-items:center;gap:var(--jhs-space-1) var(--jhs-space-2)}
.jhs-magnet-view .magnet-copy{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:var(--jhs-space-2);margin-top:0}
.jhs-magnet-view .magnet-copy .jhs-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;height:var(--jhs-control-height-sm);min-height:var(--jhs-control-height-sm);padding:0 var(--jhs-space-2);margin:0;font-size:var(--jhs-font-size-xs);line-height:1;vertical-align:middle;white-space:nowrap}
.jhs-magnet-extra-slot{display:inline-flex;flex-wrap:wrap;align-items:center;gap:var(--jhs-space-1)}
.jhs-magnet-extra-slot:empty{display:none}
.jhs-magnet-view--compact .magnet-result{padding:var(--jhs-space-2) var(--jhs-space-3)}
.jhs-magnet-view--compact .magnet-result__body{grid-template-columns:minmax(0,1fr)}
.jhs-magnet-view--compact .magnet-copy{justify-content:flex-start;gap:var(--jhs-space-1)}
@media (max-width:640px){
.jhs-magnet-view .magnet-result__body{grid-template-columns:minmax(0,1fr)}
.jhs-magnet-view .magnet-copy{justify-content:flex-start}
}
`;

const UNCENSORED_PATTERN = /无码|無碼|破解|uncensored|(?:-|\b)u(?:c)?\b/i;

/** @param {number} bytes */
function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return "";
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
    if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
    return `${Math.round(bytes)} B`;
}

/** @param {unknown} value */
export function magnetSizeBytes(value) {
    if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
    const match = String(value || "").trim().match(/^(\d+(?:\.\d+)?)\s*([KMGTPE]?)(I?B|BYTES?)(?=\s*(?:[,，]|$))/i);
    if (!match) return null;
    const power = " KMGTPE".indexOf(match[2].toUpperCase());
    return Number(match[1]) * (/^I/i.test(match[3]) ? 1024 : 1000) ** Math.max(0, power);
}

/** @param {Record<string, any>} record @returns {Array<{ sourceKey: string, label: string, src: string, size: string, date: string, files: any[], fileCount: number | null }>} */
function normalizeSourceEntries(record) {
    if (!Array.isArray(record.sources) || !record.sources.length) {
        if (!record.source && !record.sourceKey) return [];
        return [{
            sourceKey: String(record.sourceKey || record.source || ""),
            label: String(record.sourceLabel || record.source || record.sourceKey || ""),
            src: String(record.src || ""),
            size: String(record.size || ""),
            date: String(record.date || ""),
            files: Array.isArray(record.files) ? record.files : [],
            fileCount: record.fileCount ?? null,
        }];
    }
    /** @type {Array<{ sourceKey: string, label: string, src: string, size: string, date: string, files: any[], fileCount: number | null }>} */
    const list = [];
    for (const entry of record.sources) {
        if (typeof entry === "string") {
            if (entry) list.push({ sourceKey: entry, label: entry, src: "", size: "", date: "", files: [], fileCount: null });
            continue;
        }
        if (!entry || typeof entry !== "object") continue;
        const item = {
            sourceKey: String(entry.sourceKey || entry.source || ""),
            label: String(entry.label || entry.sourceLabel || entry.source || entry.sourceKey || ""),
            src: String(entry.src || entry.sourceUrl || ""),
            size: String(entry.size || ""),
            date: String(entry.date || ""),
            files: Array.isArray(entry.files) ? entry.files : [],
            fileCount: entry.fileCount ?? (Array.isArray(entry.files) && entry.files.length ? entry.files.length : null),
        };
        if (item.label || item.sourceKey) list.push(item);
    }
    return list;
}

/** @param {Record<string, any>} record @param {string} sourceId */
function recordMatchesSource(record, sourceId) {
    if (!sourceId) return true;
    if (record.source === sourceId || record.sourceKey === sourceId) return true;
    if (Array.isArray(record.sourceKeys) && record.sourceKeys.includes(sourceId)) return true;
    return normalizeSourceEntries(record).some((entry) => entry.sourceKey === sourceId || entry.label === sourceId);
}

/** @param {unknown} raw */
function safeResourceHref(raw) {
    const text = String(raw ?? "").trim();
    return /^(?:magnet:|ed2k:\/\/)/i.test(text) ? text : "#";
}

/** @param {unknown} raw */
function safeHttpHref(raw) {
    const text = String(raw ?? "").trim();
    return /^https?:\/\//i.test(text) ? text : "";
}

/**
 * Filter and sort magnet/ed2k records without mutating the input array.
 * @param {Record<string, any>[]} records
 * @param {string} [sort]
 * @param {string[]} [filters]
 * @param {{ keyword?: string, sourceId?: string }} [options]
 */
export function selectMagnetResults(records, sort = "quality", filters = [], options = {}) {
    const activeFilters = new Set((Array.isArray(filters) ? filters : []).map((f) => String(f)));
    const keyword = String(options?.keyword ?? "").trim().toLowerCase();
    const sourceId = String(options?.sourceId ?? "").trim();

    const selected = (Array.isArray(records) ? records : []).filter((record) => {
        if (!recordMatchesSource(record, sourceId)) return false;
        const cleanTitle = stripPromotionalSuffix(record.title || "");
        const signals = getMagnetQualitySignals(record);
        if (activeFilters.has("subtitle") && !signals.subtitle) return false;
        if (activeFilters.has("4k") && !["4k", "2160p"].includes(signals.resolution)) return false;
        if (activeFilters.has("1080p") && !(signals.is1080p || signals.resolution === "1080p")) return false;
        if (activeFilters.has("uncensored") && !UNCENSORED_PATTERN.test(`${cleanTitle} ${(record.tags || []).join(" ")}`)) return false;
        if ((activeFilters.has("multisource") || activeFilters.has("multi-source") || activeFilters.has("multiSource")) && signals.sourceCount < 2) return false;
        if ((activeFilters.has("has-files") || activeFilters.has("hasFiles") || activeFilters.has("files")) && !signals.hasFiles) return false;
        if (keyword) {
            const haystack = [
                record.title,
                cleanTitle,
                ...(Array.isArray(record.files) ? record.files : []),
                ...(Array.isArray(record.tags) ? record.tags : []),
                ...normalizeSourceEntries(record).map((s) => s.label),
            ].filter(Boolean).join(" ").toLowerCase();
            if (!haystack.includes(keyword)) return false;
        }
        return true;
    });

    /** @param {Record<string, any>} record */
    const metric = (record) => {
        if (sort === "sources") {
            const count = getMagnetQualitySignals(record).sourceCount;
            return count > 0 ? count : 1;
        }
        if (sort.startsWith("size")) {
            if (typeof record.sizeBytes === "number" && Number.isFinite(record.sizeBytes) && record.sizeBytes >= 0) return record.sizeBytes;
            return magnetSizeBytes(record.size) ?? parseMagnetSizeBytes(record.size);
        }
        if (sort === "date" || sort === "date-desc" || sort === "date-asc") {
            const time = parseMagnetTimestamp(record.date ?? record.createdAt);
            return time > 0 ? time : null;
        }
        if (sort === "seeders") {
            if (record.seeders == null || String(record.seeders).trim() === "") return null;
            const count = Number(record.seeders);
            return Number.isSafeInteger(count) && count >= 0 ? count : null;
        }
        return Number(record._score?.total ?? record.qualityScore ?? 0);
    };

    const ascending = sort === "size-asc" || sort === "date-asc";
    return selected.sort((left, right) => {
        const a = metric(left), b = metric(right);
        if (a === null) return b === null ? 0 : 1;
        if (b === null) return -1;
        if (a !== b) return ascending ? a - b : b - a;
        return Number(right._score?.total ?? right.qualityScore ?? 0) - Number(left._score?.total ?? left.qualityScore ?? 0);
    });
}

/** @param {Document} doc @param {string} tag @param {string} [className] @param {string} [text] */
function makeEl(doc, tag, className = "", text = "") {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}

/** @param {Record<string, any>} record */
function buildScoreTooltip(record) {
    const s = record._score;
    const rawSeeders = record.seeders;
    const seederNote = rawSeeders == null || String(rawSeeders).trim() === ""
        ? "（未知基准）"
        : Number(rawSeeders) === 0
            ? "（死种）"
            : "";
    const parts = [
        `做种 ${s.seeders}/35${seederNote}`,
        `分辨率 ${s.resolution}/25`,
        `字幕 ${s.subtitle}/20`,
        `时效 ${s.freshness}/15`,
        `完整性 ${s.completeness}/5`,
    ];
    if (record.customTagWeight) parts.push(`标签 ${record.customTagWeight > 0 ? "+" : ""}${record.customTagWeight}`);
    if (record.filterPenalty) parts.push(`规则 ${record.filterPenalty}`);
    return parts.join(" · ");
}

/** @param {Record<string, any>} record @param {((record: any) => boolean) | undefined} isSubmitted @param {Set<string> | undefined} receiptSet */
function checkRecordSubmitted(record, isSubmitted, receiptSet) {
    if (record.submitted === true) return true;
    if (typeof isSubmitted === "function" && isSubmitted(record)) return true;
    if (!receiptSet || !receiptSet.size) return false;
    const magnet = String(record.magnet || record.resource || "");
    const canonical = canonicalSubmissionResource(magnet);
    const normKey = normalizeMagnetKey(magnet);
    return Boolean(
        (record.key && receiptSet.has(record.key))
        || (canonical && receiptSet.has(canonical))
        || (normKey && receiptSet.has(normKey))
        || (magnet && receiptSet.has(magnet)),
    );
}

/** Reconcile result rows without replacing focused controls. */
export class MagnetResultsView {
    /**
     * @param {any} panel
     * @param {((value: any) => any) | null | undefined} jquery
     * @param {Record<string, any>} [preferences]
     * @param {Record<string, any>} [options]
     */
    constructor(panel, jquery, preferences = {}, options = {}) {
        /** @type {Record<string, any>} */
        const cfg = { sort: "quality", filters: [], ...preferences, ...options };
        this.jquery = typeof jquery === "function" ? jquery : null;
        this.panelEl = /** @type {HTMLElement} */ (panel?.jquery ? panel[0] : panel);
        this.panel = this.jquery ? this.jquery(this.panelEl) : this.panelEl;
        this.doc = this.panelEl.ownerDocument;
        this.cfg = cfg;
        /** @type {Record<string, any>[]} */ this.records = [];
        /** @type {Map<string, { row: HTMLElement, record: Record<string, any>, refs: Record<string, any> }>} */ this.rows = new Map();
        this.sort = cfg.sort || "quality";
        /** @type {string[]} */ this.filters = Array.isArray(cfg.filters) ? [...cfg.filters] : [];
        this.keyword = String(cfg.keyword || "");
        this.sourceId = String(cfg.sourceId || "");
        this.compact = Boolean(cfg.compact);
        this.offlineEnabled = cfg.offlineEnabled !== false;
        this.showOffline115 = cfg.showOffline115 !== false;
        this.showOffline123 = cfg.showOffline123 !== false;
        this.splitOfflineButtons = Boolean(
            cfg.splitOfflineButtons
            || typeof cfg.onOffline === "function"
            || cfg.showOffline115 !== undefined
            || cfg.showOffline123 !== undefined,
        );
        this.isSubmitted = typeof cfg.isSubmitted === "function" ? cfg.isSubmitted : undefined;
        this.receiptSet = cfg.receiptSet instanceof Set ? cfg.receiptSet : undefined;
        this.renderExtraActions = typeof cfg.renderExtraActions === "function" ? cfg.renderExtraActions : undefined;
        this.onOffline = typeof cfg.onOffline === "function" ? cfg.onOffline : undefined;
        this.onCopy = typeof cfg.onCopy === "function" ? cfg.onCopy : undefined;
        this.emptyText = typeof cfg.emptyText === "string" ? cfg.emptyText : "";
        this.showControls = cfg.showControls !== false;
        this.showSummary = Boolean(cfg.showSummary);
        this.disposed = false;
        /** @type {Set<ReturnType<typeof setTimeout>>} */ this.copyTimers = new Set();

        const rootEl = makeEl(this.doc, "div", `jhs-magnet-view${this.compact ? " jhs-magnet-view--compact" : ""}`);
        this.panelEl.append(rootEl);
        this.element = rootEl;
        this.root = this.jquery ? this.jquery(rootEl) : rootEl;

        /** @type {HTMLElement | null} */ this.controlsEl = null;
        /** @type {HTMLElement | null} */ this.sortingEl = null;
        if (this.showControls) {
            const controls = makeEl(this.doc, "div", "jhs-toolbar jhs-magnet-controls");
            const sorting = makeEl(this.doc, "div");
            sorting.setAttribute("role", "group");
            sorting.setAttribute("aria-label", "磁力排序");
            for (const [value, label] of [["quality", "质量"], ["seeders", "做种数"], ["date", "最新"], ["size-desc", "大小降序"], ["size-asc", "大小升序"]]) {
                const btn = /** @type {HTMLButtonElement} */ (makeEl(this.doc, "button", "jhs-btn jhs-btn--secondary", label));
                btn.type = "button";
                btn.setAttribute("data-sort", value);
                btn.setAttribute("aria-pressed", String(value === this.sort));
                sorting.append(btn);
            }
            controls.append(sorting);
            for (const [value, label] of [["subtitle", "字幕"], ["4k", "4K"], ["uncensored", "无码/破解"]]) {
                const field = makeEl(this.doc, "label");
                const input = /** @type {HTMLInputElement} */ (makeEl(this.doc, "input", "jhs-checkbox"));
                input.type = "checkbox";
                input.value = value;
                input.checked = this.filters.includes(value);
                field.append(input, this.doc.createTextNode(label));
                controls.append(field);
            }
            controls.addEventListener("change", (event) => {
                if (/** @type {HTMLElement} */ (event.target)?.tagName !== "INPUT") return;
                this.filters = [...controls.querySelectorAll("input:checked")].map((el) => /** @type {HTMLInputElement} */ (el).value);
                this.render();
            });
            sorting.addEventListener("click", (event) => {
                const btn = /** @type {HTMLElement | null} */ (event.target)?.closest?.("button[data-sort]");
                if (!btn) return;
                this.sort = btn.getAttribute("data-sort") || "quality";
                for (const sibling of sorting.querySelectorAll("button[data-sort]")) {
                    sibling.setAttribute("aria-pressed", String(sibling === btn));
                }
                this.render();
            });
            rootEl.append(controls);
            this.controlsEl = controls;
            this.sortingEl = sorting;
        }

        const summaryEl = makeEl(this.doc, "div", "magnet-query-status");
        summaryEl.setAttribute("role", "status");
        const listEl = makeEl(this.doc, "div", "jhs-magnet-items");
        rootEl.append(summaryEl, listEl);
        this.summaryEl = summaryEl;
        this.listEl = listEl;
        this.summary = this.jquery ? this.jquery(summaryEl) : summaryEl;
        this.list = this.jquery ? this.jquery(listEl) : listEl;

        listEl.addEventListener("click", (event) => this._handleListClick(event));
        listEl.addEventListener("contextmenu", (event) => this._handleListContextMenu(event));
    }

    /** @param {MouseEvent} event */
    _handleListClick(event) {
        const target = /** @type {HTMLElement | null} */ (event.target);
        const offlineBtn = /** @type {HTMLButtonElement | null} */ (target?.closest?.(".jhs-offline-btn"));
        if (offlineBtn && this.onOffline) {
            event.preventDefault();
            event.stopPropagation();
            const rowEl = offlineBtn.closest(".magnet-result");
            const key = rowEl?.getAttribute("data-magnet-key") || "";
            const entry = this.rows.get(key);
            if (entry) {
                this.onOffline(entry.record, {
                    provider: offlineBtn.getAttribute("data-provider") || "default",
                    bypassOrganize: false,
                    event,
                    button: offlineBtn,
                });
            }
            return;
        }
        const copyBtn = /** @type {HTMLButtonElement | null} */ (target?.closest?.(".copy-btn"));
        if (copyBtn && this.onCopy) {
            event.preventDefault();
            event.stopPropagation();
            const rowEl = copyBtn.closest(".magnet-result");
            const key = rowEl?.getAttribute("data-magnet-key") || "";
            const entry = this.rows.get(key);
            if (entry) void this._runCopyCallback(entry.record, copyBtn);
        }
    }

    /** @param {MouseEvent} event */
    _handleListContextMenu(event) {
        const target = /** @type {HTMLElement | null} */ (event.target);
        const offlineBtn = /** @type {HTMLButtonElement | null} */ (target?.closest?.(".jhs-offline-btn"));
        if (offlineBtn && this.onOffline) {
            event.preventDefault();
            event.stopPropagation();
            const rowEl = offlineBtn.closest(".magnet-result");
            const key = rowEl?.getAttribute("data-magnet-key") || "";
            const entry = this.rows.get(key);
            if (entry) {
                this.onOffline(entry.record, {
                    provider: offlineBtn.getAttribute("data-provider") || "default",
                    bypassOrganize: true,
                    event,
                    button: offlineBtn,
                });
            }
        }
    }

    /** @param {Record<string, any>} record @param {HTMLButtonElement} btn */
    async _runCopyCallback(record, btn) {
        try {
            const ok = await this.onCopy?.(record, btn);
            if (ok === false || this.disposed || !btn.isConnected) return;
            const prevLabel = btn.getAttribute("data-copy-label") || btn.textContent || "复制链接";
            btn.setAttribute("data-copy-label", prevLabel);
            btn.classList.add("copied");
            btn.textContent = "已复制";
            const timer = setTimeout(() => {
                this.copyTimers.delete(timer);
                if (!this.disposed && btn.isConnected) {
                    btn.classList.remove("copied");
                    btn.textContent = prevLabel;
                }
            }, 1800);
            this.copyTimers.add(timer);
        } catch {
            /* Clipboard handler errors are surfaced by the caller */
        }
    }

    /** @param {Record<string, any>[]} records @param {boolean | Record<string, any>} [offlineEnabledOrOptions] */
    update(records, offlineEnabledOrOptions = true) {
        if (this.disposed) return;
        if (typeof offlineEnabledOrOptions === "boolean") {
            this.offlineEnabled = offlineEnabledOrOptions;
        } else if (offlineEnabledOrOptions && typeof offlineEnabledOrOptions === "object") {
            if ("offlineEnabled" in offlineEnabledOrOptions) this.offlineEnabled = Boolean(offlineEnabledOrOptions.offlineEnabled);
            if ("isSubmitted" in offlineEnabledOrOptions) this.isSubmitted = offlineEnabledOrOptions.isSubmitted;
            if ("receiptSet" in offlineEnabledOrOptions) this.receiptSet = offlineEnabledOrOptions.receiptSet;
            if ("emptyText" in offlineEnabledOrOptions) this.emptyText = String(offlineEnabledOrOptions.emptyText || "");
        }
        this.records = (Array.isArray(records) ? records : []).map((record) => {
            const base = calcMagnetScore(record);
            return {
                ...record,
                _score: {
                    ...base,
                    total: Math.max(0, Math.min(100, base.total + (record.customTagWeight || 0) + (record.filterPenalty || 0))),
                },
            };
        });
        this.render();
    }

    /** @param {Record<string, any>} patch */
    setState(patch = {}) {
        if (this.disposed) return;
        if ("sort" in patch && patch.sort) this.sort = String(patch.sort);
        if ("filters" in patch && Array.isArray(patch.filters)) this.filters = [...patch.filters];
        if ("keyword" in patch) this.keyword = String(patch.keyword || "");
        if ("sourceId" in patch) this.sourceId = String(patch.sourceId || "");
        if ("compact" in patch) {
            this.compact = Boolean(patch.compact);
            this.element.classList.toggle("jhs-magnet-view--compact", this.compact);
        }
        if ("offlineEnabled" in patch) this.offlineEnabled = Boolean(patch.offlineEnabled);
        if ("showOffline115" in patch) this.showOffline115 = Boolean(patch.showOffline115);
        if ("showOffline123" in patch) this.showOffline123 = Boolean(patch.showOffline123);
        if ("isSubmitted" in patch) this.isSubmitted = patch.isSubmitted;
        if ("receiptSet" in patch) this.receiptSet = patch.receiptSet;
        if ("emptyText" in patch) this.emptyText = String(patch.emptyText || "");
        this.render();
    }

    /** @param {{ row: HTMLElement, record: Record<string, any>, refs: Record<string, any> }} entry */
    _renderRowExtra(entry) {
        entry.refs.extraSlot.replaceChildren();
        if (this.renderExtraActions) {
            this.renderExtraActions(entry.record, entry.refs.extraSlot, { row: entry.row, view: this, actionRow: entry.refs.copyBar });
        }
    }

    /** Re-render each surviving row's extra action slot without rebuilding rows or refetching data. */
    refreshExtraActions() {
        if (this.disposed) return;
        for (const entry of this.rows.values()) {
            this._renderRowExtra(entry);
        }
    }

    /** @param {boolean} enabled */
    setOfflineEnabled(enabled) {
        this.offlineEnabled = Boolean(enabled);
        for (const button of this.listEl.querySelectorAll(".jhs-offline-btn")) {
            const el = /** @type {HTMLButtonElement} */ (button);
            const provider = el.getAttribute("data-provider");
            const providerAllowed = provider === "115" ? this.showOffline115 : provider === "123" ? this.showOffline123 : true;
            el.hidden = !this.offlineEnabled || !providerAllowed;
        }
    }

    preferences() {
        const filters = this.controlsEl
            ? [...this.controlsEl.querySelectorAll("input:checked")].map((el) => /** @type {HTMLInputElement} */ (el).value)
            : [...this.filters];
        return { sort: this.sort, filters };
    }

    /** @param {string} key */
    _createRow(key) {
        const row = makeEl(this.doc, "div", "magnet-result");
        row.setAttribute("data-magnet-key", key);
        const titleWrap = makeEl(this.doc, "div", "magnet-title");
        const scoreEl = makeEl(this.doc, "span", "jhs-badge magnet-score");
        const badgesEl = makeEl(this.doc, "span", "jhs-magnet-badges");
        const linkEl = /** @type {HTMLAnchorElement} */ (makeEl(this.doc, "a"));
        titleWrap.append(scoreEl, badgesEl, linkEl);

        const infoEl = makeEl(this.doc, "div", "magnet-info");
        const tagsEl = makeEl(this.doc, "div", "magnet-tags");
        const sourcesEl = /** @type {HTMLDetailsElement} */ (makeEl(this.doc, "details", "jhs-magnet-sources"));
        const sourcesSummary = makeEl(this.doc, "summary");
        const sourcesList = makeEl(this.doc, "ul", "jhs-magnet-sources__list");
        sourcesEl.append(sourcesSummary, sourcesList);
        sourcesEl.hidden = true;

        const copyBar = makeEl(this.doc, "div", "magnet-copy");
        const copyBtn = /** @type {HTMLButtonElement} */ (makeEl(this.doc, "button", "jhs-btn jhs-btn--secondary jhs-btn--sm magnet-hub-btn copy-btn", "复制链接"));
        copyBtn.type = "button";
        const extraSlot = makeEl(this.doc, "span", "jhs-magnet-extra-slot");
        copyBar.append(copyBtn, extraSlot);

        /** @type {HTMLButtonElement | null} */ let offlineBtn = null;
        /** @type {HTMLButtonElement | null} */ let offline115Btn = null;
        /** @type {HTMLButtonElement | null} */ let offline123Btn = null;
        if (this.splitOfflineButtons) {
            offline115Btn = /** @type {HTMLButtonElement} */ (makeEl(this.doc, "button", "jhs-btn jhs-btn--secondary jhs-btn--sm magnet-hub-btn jhs-offline-btn", "115 离线"));
            offline115Btn.type = "button";
            offline115Btn.setAttribute("data-provider", "115");
            offline123Btn = /** @type {HTMLButtonElement} */ (makeEl(this.doc, "button", "jhs-btn jhs-btn--secondary jhs-btn--sm magnet-hub-btn jhs-offline-btn", "123 离线"));
            offline123Btn.type = "button";
            offline123Btn.setAttribute("data-provider", "123");
            copyBar.append(offline115Btn, offline123Btn);
        } else {
            offlineBtn = /** @type {HTMLButtonElement} */ (makeEl(this.doc, "button", "jhs-btn jhs-btn--secondary jhs-btn--sm magnet-hub-btn jhs-offline-btn", "离线"));
            offlineBtn.type = "button";
            copyBar.append(offlineBtn);
        }

        const bodyEl = makeEl(this.doc, "div", "magnet-result__body");
        const metaEl = makeEl(this.doc, "div", "magnet-result__meta");
        metaEl.append(infoEl, tagsEl, sourcesEl);
        bodyEl.append(metaEl, copyBar);
        row.append(titleWrap, bodyEl);
        return {
            row,
            record: /** @type {Record<string, any>} */ ({}),
            refs: { scoreEl, badgesEl, linkEl, infoEl, sourcesEl, sourcesSummary, sourcesList, tagsEl, copyBar, copyBtn, extraSlot, offlineBtn, offline115Btn, offline123Btn },
        };
    }

    /** @param {{ row: HTMLElement, record: Record<string, any>, refs: Record<string, any> }} entry @param {Record<string, any>} record */
    _updateRow(entry, record) {
        entry.record = record;
        const { refs } = entry;
        const score = record._score.total;
        const grade = magnetGrade(score);
        refs.scoreEl.className = `jhs-badge magnet-score ${grade === "高" ? "jhs-magnet-score--high" : grade === "中" ? "jhs-magnet-score--mid" : "jhs-magnet-score--low"}`;
        refs.scoreEl.textContent = `${grade} ${score}`;
        refs.scoreEl.setAttribute("title", buildScoreTooltip(record));

        const rawTitle = String(record.title || record.magnet || "");
        const displayTitle = stripPromotionalSuffix(rawTitle) || rawTitle;
        const signals = getMagnetQualitySignals(record);
        const parsed = parseMagnetResource(record.magnet || record.resource || "");
        const isEd2k = signals.ed2k || parsed?.protocol === "ed2k";

        refs.badgesEl.replaceChildren();
        /** @param {string} label @param {string} [tone] */
        const addBadge = (label, tone = "neutral") => {
            refs.badgesEl.append(makeEl(this.doc, "span", `jhs-badge jhs-badge--${tone}`, label));
        };
        if (isEd2k) addBadge("ED2K", "accent");
        if (signals.resolution === "4k" || signals.resolution === "2160p") addBadge("4K", "accent");
        else if (signals.is1080p) addBadge("1080P", "accent");
        if (signals.subtitle) addBadge("中字", "success");
        if (UNCENSORED_PATTERN.test(displayTitle)) addBadge("破解", "neutral");
        if (signals.sourceCount >= 2) addBadge(`★ 多站 ${signals.sourceCount}`, "accent");

        refs.linkEl.setAttribute("href", safeResourceHref(record.magnet));
        refs.linkEl.setAttribute("title", rawTitle);
        refs.linkEl.textContent = displayTitle;

        const sizeText = String(record.size || "").trim()
            || (typeof record.sizeBytes === "number" && record.sizeBytes > 0 ? formatBytes(record.sizeBytes) : "")
            || (parsed?.sizeBytes ? formatBytes(parsed.sizeBytes) : "")
            || "未知";
        const fileCount = Number(record.fileCount) > 0
            ? Number(record.fileCount)
            : (Array.isArray(record.files) && record.files.length ? record.files.length : 0);
        const infoParts = [`大小 ${sizeText}`];
        if (fileCount > 0) infoParts.push(`${fileCount} 个文件${record.fileCountSource ? `（${record.fileCountSource}）` : ""}`);
        if (record.seeders !== null && record.seeders !== undefined && String(record.seeders).trim() !== "") {
            const count = Number(record.seeders);
            if (Number.isFinite(count) && count >= 0) {
                infoParts.push(count === 0 ? "做种 0 (死种)" : `做种 ${count}`);
            }
        }
        infoParts.push(`日期 ${record.date || "未知"}`);
        refs.infoEl.textContent = infoParts.join(" · ");

        const sourceEntries = normalizeSourceEntries(record);
        const showDetails = sourceEntries.length >= 2;
        refs.sourcesEl.hidden = !showDetails;
        if (showDetails) {
            refs.sourcesSummary.textContent = `来源明细 (${sourceEntries.length})`;
            refs.sourcesList.replaceChildren();
            for (const srcItem of sourceEntries) {
                const li = makeEl(this.doc, "li", "jhs-magnet-sources__item");
                const parts = [srcItem.label || srcItem.sourceKey];
                if (srcItem.size) parts.push(srcItem.size);
                const srcFileCount = srcItem.fileCount ?? (srcItem.files.length || null);
                if (srcFileCount) parts.push(`${srcFileCount} 个文件`);
                if (srcItem.date) parts.push(srcItem.date);
                li.append(makeEl(this.doc, "span", "", parts.join(" · ")));
                const href = safeHttpHref(srcItem.src);
                if (href) {
                    const ext = /** @type {HTMLAnchorElement} */ (makeEl(this.doc, "a", "jhs-link", "原站"));
                    ext.href = href;
                    ext.target = "_blank";
                    ext.rel = "noopener noreferrer";
                    li.append(ext);
                }
                refs.sourcesList.append(li);
            }
        } else {
            refs.sourcesList.replaceChildren();
        }

        refs.tagsEl.replaceChildren();
        if (checkRecordSubmitted(record, this.isSubmitted, this.receiptSet)) {
            refs.tagsEl.append(makeEl(this.doc, "span", "jhs-badge jhs-badge--success jhs-magnet-receipt", "已离线"));
        }
        const tagLabels = [...new Set([...(Array.isArray(record.tags) ? record.tags : []), ...(Array.isArray(record.nativeTags) ? record.nativeTags : [])].filter(Boolean))];
        for (const tag of tagLabels) {
            refs.tagsEl.append(makeEl(this.doc, "span", "jhs-badge jhs-badge--neutral", String(tag)));
        }

        refs.copyBtn.setAttribute("data-magnet", record.magnet);
        if (this.jquery) this.jquery(refs.copyBtn).data("magnet", record.magnet);

        this._renderRowExtra(entry);

        if (this.splitOfflineButtons && refs.offline115Btn && refs.offline123Btn) {
            refs.offline115Btn.setAttribute("data-resource", record.magnet);
            refs.offline115Btn.hidden = !this.offlineEnabled || !this.showOffline115;
            refs.offline123Btn.setAttribute("data-resource", record.magnet);
            refs.offline123Btn.hidden = !this.offlineEnabled || !this.showOffline123;
            refs.offline123Btn.disabled = isEd2k;
            if (isEd2k) refs.offline123Btn.setAttribute("title", "123 云盘暂不支持 ED2K");
            else if (refs.offline123Btn.getAttribute("title") === "123 云盘暂不支持 ED2K") refs.offline123Btn.removeAttribute("title");
        } else if (refs.offlineBtn) {
            refs.offlineBtn.setAttribute("data-resource", record.magnet);
            refs.offlineBtn.hidden = !this.offlineEnabled;
        }
    }

    render() {
        if (this.disposed) return;
        const { sort, filters } = this.preferences();
        const selected = selectMagnetResults(this.records, sort, filters, { keyword: this.keyword, sourceId: this.sourceId });
        const keys = new Set();
        const focused = this.doc.activeElement;
        const scrollTop = this.panelEl.scrollTop;

        for (let idx = 0; idx < selected.length; idx++) {
            const record = selected[idx];
            const key = String(record.key || record.infoHash || record.magnet || `row-${idx}`);
            keys.add(key);
            let entry = this.rows.get(key);
            if (!entry) {
                entry = this._createRow(key);
                this.rows.set(key, entry);
            }
            this._updateRow(entry, record);
            this.listEl.append(entry.row);
        }
        for (const [key, entry] of this.rows) {
            if (!keys.has(key)) {
                entry.row.remove();
                this.rows.delete(key);
            }
        }
        this.listEl.hidden = selected.length === 0;
        if (selected.length === 0) {
            this.summaryEl.hidden = false;
            this.summaryEl.textContent = this.emptyText || "当前筛选无匹配资源";
        } else if (this.showSummary) {
            this.summaryEl.hidden = false;
            this.summaryEl.textContent = `显示 ${selected.length} 条资源`;
        } else {
            this.summaryEl.hidden = true;
            this.summaryEl.textContent = "";
        }
        if (focused && typeof /** @type {any} */ (focused).focus === "function" && focused.isConnected && this.doc.activeElement !== focused) {
            /** @type {HTMLElement} */ (focused).focus({ preventScroll: true });
        }
        this.panelEl.scrollTop = scrollTop;
    }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        for (const timer of this.copyTimers) clearTimeout(timer);
        this.copyTimers.clear();
        this.rows.clear();
        this.element.remove();
    }
}
