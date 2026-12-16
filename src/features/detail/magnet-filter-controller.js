// @ts-check

import { _ } from "../../core/constants.js";
import { calcMagnetScore, getMagnetQualitySignals, magnetGrade } from "../../core/magnet-quality.js";

export const DETAIL_MAGNET_FILTER_STYLES = `.jhs-magnet-score{display:inline-flex;align-items:center;gap:var(--jhs-space-1);margin-left:var(--jhs-space-2);padding:var(--jhs-space-half) var(--jhs-space-2);border-radius:var(--jhs-radius-pill);font-size:var(--jhs-font-size-xs);font-weight:var(--jhs-font-weight-semibold);vertical-align:middle;cursor:help}.jhs-magnet-filter-hidden{display:none!important}`;

const CLS_HI = "high-quality", CLS_HIDE = "jhs-magnet-filter-hidden", BTN_FLT = "#enable-magnets-filter";

/** Owns native detail magnet filtering while exposing a narrow adapter to legacy UI surfaces. */
export class MagnetFilterController {
    /** @param {{document: Document, hostAdapter: any, settings: any, events: any, scope: import("../../core/lifecycle-scope.js").LifecycleScope, shouldSuppress?: () => boolean}} options */
    constructor(options) {
        const { document: doc, hostAdapter: host, settings, events, scope } = options;
        const suppress = options.shouldSuppress ?? (() => settings?.snapshot?.().magnetDisplayMode === "native-replace");
        const touched = new Set(), styles = new WeakMap();
        let started = false;
        this.document = doc; this.hostAdapter = host; this.settings = settings;
        this.events = events; this.scope = scope; this.touchedRows = touched; this.titleStyles = styles;

        const syncBtn = (/** @type {string} */ en) => {
            const sp = doc.querySelector("#magnets-span"), on = en === _;
            if (sp) sp.textContent = on ? "关闭磁力过滤" : "开启磁力过滤";
            doc.querySelector(BTN_FLT)?.setAttribute("aria-pressed", String(on));
        };
        const setHint = (/** @type {boolean} */ hasMatch) => {
            const b = doc.querySelector(BTN_FLT);
            if (!b) return;
            b.classList.remove("do-hide");
            b.setAttribute("data-tip", hasMatch ? "仅显示识别到的高质量或字幕磁力" : "未识别到可过滤项，当前未隐藏磁力");
        };
        this.showAll = () => {
            const bound = host.getDetailResourceBoundary?.();
            for (const r of new Set([...touched, ...(bound?.rows() ?? [])])) {
                r.classList.remove(CLS_HI, CLS_HIDE);
                const t = bound?.getTitleTarget(r) ?? r.querySelector(".name, td:first-child a:first-child");
                if (!t) continue;
                t.querySelector(".jhs-magnet-score")?.remove();
                const p = styles.get(t);
                if (p?.color) t.style.setProperty("color", p.color, p.priority); else t.style.removeProperty("color");
                styles.delete(t);
            }
            touched.clear();
            const b = doc.querySelector(BTN_FLT);
            b?.classList.remove("do-hide"); b?.removeAttribute("data-tip");
        };
        /** Adds a text-only quality badge to one host title. */
        /** @param {Element} target @param {string} title @param {boolean | { hasSubtitleTag?: boolean, date?: string, seeders?: number | null }} [optionsOrSubtitle] */
        this.injectScoreBadge = (target, title, optionsOrSubtitle = {}) => {
            if (target.querySelector(".jhs-magnet-score")) return;
            const o = typeof optionsOrSubtitle === "boolean" ? { hasSubtitleTag: optionsOrSubtitle } : (optionsOrSubtitle || {});
            const s = calcMagnetScore({ title: title || "", seeders: o.seeders ?? null, ...(o.hasSubtitleTag !== undefined ? { hasSubtitleTag: Boolean(o.hasSubtitleTag) } : {}), ...(o.date ? { date: o.date } : {}) });
            const label = magnetGrade(s.total), b = doc.createElement("span");
            const [fg, bg] = label === "高" ? ["success-text", "success-tint"] : label === "中" ? ["warning-text", "warning-tint"] : ["text-muted", "surface-2"];
            b.className = "jhs-magnet-score";
            b.title = `分辨率:${s.resolution}/25 字幕:${s.subtitle}/20 做种:${s.seeders}/35 新鲜度:${s.freshness}/15 完整性:${s.completeness}/5`;
            b.style.color = `var(--jhs-${fg})`; b.style.backgroundColor = `var(--jhs-${bg})`;
            b.textContent = `${label} ${s.total}`;
            target.append(b);
        };
        this.doFilterMagnet = () => {
            if (suppress()) return this.showAll();
            const b = host.getDetailResourceBoundary?.();
            if (!b) return setHint(false);
            const isBus = (b.site ?? host.site) === "javbus";
            /** @type {Element[]} */ const valid = [];
            let hasMatch = false;
            for (const r of b.rows()) {
                const t = b.getTitleTarget(r);
                if (!t) continue;
                touched.add(r);
                if (!styles.has(t)) styles.set(t, { color: t.style.getPropertyValue("color"), priority: t.style.getPropertyPriority("color") });
                const raw = t.textContent ?? "", lc = raw.toLowerCase(), hasSub = Boolean(b.hasSubtitleTag?.(r));
                r.classList.remove(CLS_HI, CLS_HIDE); r.classList.add("magnet-row");
                if (lc.includes("4k")) t.style.setProperty("color", "var(--jhs-danger-text)");
                if (getMagnetQualitySignals(lc, hasSub).highQuality) { hasMatch = true; r.classList.add(CLS_HI); }
                const date = (isBus ? r.querySelector("td:nth-child(3)") : r.querySelector(".date, .time"))?.textContent?.match(/\d{4}[-/]\d{1,2}[-/]\d{1,2}/)?.[0] || "";
                const sn = r.querySelector(".seeders")?.textContent?.trim() ?? "", num = sn === "" ? null : Number(sn);
                this.injectScoreBadge(t, raw, { hasSubtitleTag: hasSub, date, seeders: num !== null && Number.isSafeInteger(num) && num >= 0 ? num : null });
                valid.push(r);
            }
            if (hasMatch) for (const r of valid) if (!r.classList.contains(CLS_HI)) r.classList.add(CLS_HIDE);
            setHint(hasMatch);
        };
        this.reconfigure = () => {
            if (scope.disposed) return;
            const on = settings.snapshot().enableMagnetsFilter ?? _;
            if (suppress()) { this.showAll(); return syncBtn(on); }
            if (on === _) this.doFilterMagnet(); else this.showAll();
            syncBtn(on);
        };
        this.start = () => {
            scope.assertActive();
            if (started || (host.site !== "javdb" && host.site !== "javbus")) return false;
            started = true;
            scope.listen(settings, "settings.changed", (/** @type {Event} */ r) => {
                const n = /** @type {CustomEvent<{names?: string[]}>} */ (r).detail?.names ?? [];
                if (n.includes("enableMagnetsFilter") || n.includes("magnetDisplayMode")) this.reconfigure();
            });
            scope.addCleanup(events.on("magnet-items-updated", () => this.reconfigure()));
            scope.addCleanup(() => this.stop());
            this.reconfigure();
            return true;
        };
        this.stop = () => this.showAll();
        this.compatibilityAdapter = Object.freeze({ reconfigure: () => this.reconfigure(), doFilterMagnet: () => this.doFilterMagnet(), showAll: () => this.showAll() });
    }
}
