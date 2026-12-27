// @ts-check

import { C, _, normalizeCarNum } from "../../core/constants.js";
import { parseBooleanSetting } from "../../core/feature-helpers.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { canonicalSubmissionResource } from "../../core/magnet-model.js";
import { createMovieContext } from "../../core/movie-context.js";
import { extractWesternReleaseCode } from "../../core/movie-identity.js";
import { isWhatsLinkSupportedResource } from "../../core/whatslink-protocol.js";
import { extractNativeMagnetRows } from "../../ui/detail/detail-resource-adapter.js";
import { createMagnetWorkspace } from "../../ui/detail/magnet-workspace.js";
import { createWhatsLinkActionButton, createWhatsLinkPreviewController } from "../../ui/detail/whatslink-preview-dialog.js";

export const NATIVE_MAGNET_WORKSPACE_STYLES = `.jhs-native-magnets-hidden{display:none!important}.jhs-native-magnet-workspace{margin:var(--jhs-space-3) 0;min-width:0}`;

const RECEIPT_TTL = 86_4e5, PREFIX = "jhs_offline_receipt_v1:";
const K_MODE = "magnetDisplayMode", K_FLT = "enableMagnetsFilter", K_TAB = "nativeMagnetDefaultTab", K_SORT = "magnetSortMode", K_123 = "enable123Offline", K_115 = "enable115Offline", K_WL = "enableWhatsLinkCheck", TAB_AGG = "aggregate", TAB_NAT = "native", BTN_FLT = "#enable-magnets-filter";

/** @param {any} receipts @param {Window} win @param {any[]} records */
async function collectReceipts(receipts, win, records) {
    const out = new Set(), subtle = win?.crypto?.subtle ?? crypto?.subtle;
    if (!subtle || typeof receipts?.read !== "function") return out;
    const enc = new TextEncoder(), seen = new Set();
    for (const r of records) {
        const raw = String(r?.magnet || r?.resource || "").trim();
        if (!raw || seen.has(raw)) continue;
        seen.add(raw);
        const c = canonicalSubmissionResource(raw);
        for (const sub of c && c !== raw ? [c, raw] : [raw]) {
            const hex = [...new Uint8Array(await subtle.digest("SHA-256", enc.encode(sub)))].map((b) => b.toString(16).padStart(2, "0")).join("");
            if (await receipts.read(PREFIX + hex, RECEIPT_TTL)) { out.add(c || raw); break; }
        }
    }
    return out;
}

/** In-place dual-tab (native / aggregate) magnet workspace controller for detail pages. */
export class NativeMagnetWorkspaceController {
    /** @param {Record<string, any>} options */
    constructor(options) {
        this._o = options; this.scope = options.scope;
        this.workspace = /** @type {import("../../ui/detail/magnet-workspace.js").MagnetWorkspace | null} */ (null);
        this._stop = () => {};
        this._filter = /** @type {(on?: boolean) => void} */ (() => {});
        this.compatibilityAdapter = Object.freeze({
            reconfigure: () => this._filter(),
            doFilterMagnet: () => this._filter(true),
            showAll: () => this._filter(false),
        });
    }

    isReplacing() { return Boolean(this.workspace && !this.workspace.disposed); }

    start() {
        const sc = this.scope, o = this._o, doc = /** @type {Document} */ (o.document), host = o.hostAdapter;
        const win = /** @type {Window} */ (o.window ?? doc.defaultView ?? globalThis.window);
        sc.assertActive();
        if (this._started || (o.route ?? "detail") !== "detail" || (host?.site !== "javdb" && host?.site !== "javbus") || !host.getDetailResourceBoundary?.()?.resourceRoot) return false;
        this._started = true;

        const settings = o.settings, receipts = o.offline?.receipts ?? null, ms = o.magnetService, fc = o.magnetFilter ?? null;
        const snap = () => settings.snapshot(), receiptSet = new Set();
        let scanSeq = 0, prevHidden = false;
        /** @type {LifecycleScope | null} */ let wsScope = null;
        /** @type {HTMLElement | null} */ let wsHost = null;
        /** @type {HTMLElement | null} */ let nativeRoot = null;

        const isReplace = () => snap()[K_MODE] !== "native-dialog";
        const isOff = (/** @type {any} */ s) => parseBooleanSetting(s[K_123], true) || parseBooleanSetting(s[K_115], false);
        const isWhatsLinkEnabled = (/** @type {any} */ s = snap()) => s[K_WL] === true;
        const recErr = (/** @type {unknown} */ e) => o.diagnostics?.recordError?.({ source: "detail-native-magnets", message: String(e) });
        const recWhatsLinkErr = (/** @type {unknown} */ err) => {
            const e = err && typeof err === "object" ? /** @type {Record<string, any>} */ (err) : null;
            const code = typeof e?.code === "string" && e.code.trim()
                ? e.code.trim()
                : (typeof e?.name === "string" && e.name.trim() ? e.name.trim() : "OPEN_FAILED");
            o.diagnostics?.recordError?.({ source: "detail-whatslink-entry", code });
            if (code !== "ABORTED" && code !== "AbortError") {
                o.notifications?.error?.("验车预览打开失败，请重试");
            }
        };
        const whatslinkPreview = createWhatsLinkPreviewController({
            whatslink: o.whatslink,
            dialog: o.dialog,
            jquery: o.ui?.jquery,
            ...(typeof o.openImageViewer === "function" ? { openImageViewer: o.openImageViewer } : {}),
            scope: sc,
            document: doc,
            window: win,
        });
        const renderExtraActions = (/** @type {any} */ record, /** @type {HTMLElement} */ extraSlot) => {
            if (!isWhatsLinkEnabled()) return;
            const rawLink = typeof record?.magnet === "string" ? record.magnet : "";
            if (!isWhatsLinkSupportedResource(rawLink)) return;
            const btn = createWhatsLinkActionButton(rawLink, {
                doc,
                onPreview: (link, ctx) => {
                    void whatslinkPreview.open(link, {
                        trigger: ctx?.trigger ?? null,
                        titleHint: typeof record?.title === "string" ? record.title : undefined,
                    }).catch(recWhatsLinkErr);
                },
            });
            if (btn) extraSlot.append(btn);
        };
        const persist = (/** @type {string} */ k, /** @type {unknown} */ v) => Promise.resolve(settings?.set ? settings.set(k, v) : settings?.update?.((/** @type {any} */ d) => { d[k] = v; })).catch(recErr);
        const stale = (/** @type {any} */ ws) => !ws || this.workspace !== ws || ws.disposed;
        const setViews = (/** @type {Record<string, any>} */ st) => { const ws = this.workspace; ws?.nativeView?.setState(st); ws?.aggregateView?.setState(st); };
        const setHidden = (/** @type {boolean} */ hide) => { if (!nativeRoot) return; nativeRoot.classList.toggle("jhs-native-magnets-hidden", hide); nativeRoot.hidden = hide || prevHidden; };
        const syncBtn = (/** @type {boolean} */ on) => {
            const sp = doc.querySelector("#magnets-span");
            if (sp) sp.textContent = on ? "关闭磁力过滤" : "开启磁力过滤";
            doc.querySelector(BTN_FLT)?.setAttribute("aria-pressed", String(on));
        };
        const refreshReceipts = async () => {
            const ws = this.workspace;
            if (!receipts || stale(ws)) return;
            const seq = ++scanSeq, sn = ws?.snapshot;
            const found = await collectReceipts(receipts, win, [...(ws?.nativeItems || []), ...(sn?.items || []), ...(sn?.allItems || [])]);
            if (seq !== scanSeq || stale(ws)) return;
            receiptSet.clear(); found.forEach((x) => receiptSet.add(x));
            setViews({ receiptSet });
        };
        const syncAssistant = () => {
            if (!wsHost || !nativeRoot || !isReplace()) return;
            const list = [...doc.querySelectorAll('.mag-btn-group[data-mag-assistant="1"]')];
            if (list.length) { wsHost.dataset.jhsAssistantYield = "true"; if (list.some((e) => nativeRoot?.contains(e))) setHidden(false); }
            else { delete wsHost.dataset.jhsAssistantYield; setHidden(true); }
        };
        const readNative = (/** @type {any} */ b) => {
            fc?.showAll?.();
            const info = host.readMovieInfo?.() ?? host.readMovieRef?.() ?? {}, carNum = normalizeCarNum(info.carNum) || "";
            const keyword = (info.displayCarNum ? extractWesternReleaseCode(info.title ?? "") || info.title || info.displayCarNum : "") || carNum;
            const items = extractNativeMagnetRows(b.resourceRoot, { site: b.site, boundary: b });
            if (carNum && items.length) ms.seedNativeRows?.(carNum, items);
            return { carNum, keyword, items, movieContext: carNum ? createMovieContext({ ...info, carNum, names: info.names ?? info.actress, detailUrl: info.url ?? host.location?.href ?? "" }, "native-detail") : null };
        };
        const unmount = () => { whatslinkPreview.cancel(); wsScope?.dispose(); wsScope = null; this.workspace = null; wsHost?.remove(); wsHost = null; setHidden(false); nativeRoot = null; };
        this._stop = unmount;

        const mount = () => {
            const b = host.getDetailResourceBoundary?.(), root = /** @type {HTMLElement | null} */ (b?.resourceRoot ?? null);
            if (!root) return;
            const s = snap(), { carNum, keyword, items, movieContext } = readNative(b);
            nativeRoot = root; prevHidden = root.hidden; setHidden(true);
            const ls = wsScope = new LifecycleScope("native-magnet-workspace");
            ls.addCleanup(sc.addCleanup(() => ls.dispose()));
            const el = wsHost = doc.createElement("div");
            el.className = "jhs-native-magnet-workspace jhs-ui";
            el.dataset.jhsNativeMagnetWorkspace = "true"; el.dataset.jhsSlot = "native-magnets";
            if (movieContext) /** @type {any} */ (el).__jhsMovieContext = movieContext;
            root.insertAdjacentElement("afterend", el);

            const defaultTab = s[K_TAB] === TAB_AGG ? TAB_AGG : TAB_NAT;
            const defer = Boolean(keyword && (!items.length || defaultTab === TAB_AGG) && o.backgroundWork?.waitForTurn && !o.isStartupReady?.());
            const ws = this.workspace = createMagnetWorkspace({
                container: el, scope: ls, jquery: o.ui?.jquery, magnetService: ms, settings, clipboard: o.clipboard,
                carNum, keyword, movieContext, nativeItems: items, mode: "tabs", defaultTab,
                sortMode: String(s[K_SORT] || "quality"), enableMagnetsFilter: s[K_FLT] ?? _,
                offlineEnabled: isOff(s), receiptSet, autoStart: !defer, onOffline: o.onOffline, renderExtraActions,
                onDefaultTabChange: (/** @type {string} */ t) => void persist(K_TAB, t),
                onSortChange: (/** @type {string} */ v) => void persist(K_SORT, v),
                onFilterLowQualityToggle: (/** @type {boolean} */ on) => { syncBtn(on); void persist(K_FLT, on ? _ : C); },
            });
            ls.listen(el, "click", (/** @type {Event} */ e) => {
                if (!/** @type {HTMLElement | null} */ (e.target)?.closest?.(".jhs-offline-btn")) return;
                const t = win.setTimeout(() => void refreshReceipts(), 250);
                ls.addCleanup(() => win.clearTimeout(t));
            });
            const obsRoot = b.hostRoot || doc.body || doc.documentElement;
            if (obsRoot) ls.observe(obsRoot, syncAssistant, { childList: true, subtree: true });
            syncAssistant(); void refreshReceipts();
            if (defer) void o.backgroundWork.waitForTurn({ signal: ls.signal }).then(() => (
                !ls.disposed && !stale(ws) && ws.activeTab === TAB_AGG && !ws.aggregateLoaded ? ws.loadAggregate().then(refreshReceipts) : null
            )).catch((/** @type {any} */ err) => { if (err?.name !== "AbortError") recErr(err); });
        };

        this._filter = (/** @type {boolean | undefined} */ on) => {
            if (sc.disposed) return;
            if (!this.isReplacing()) return void fc?.[on === undefined ? "reconfigure" : on ? "doFilterMagnet" : "showAll"]?.();
            const next = on === undefined ? (snap()[K_FLT] ?? _) === _ : on;
            this.workspace?.setHideLowQuality(next); syncBtn(next);
        };
        const reconcile = () => {
            if (sc.disposed) return;
            if (isReplace()) { if (stale(this.workspace)) mount(); this._filter(); }
            else { unmount(); fc?.reconfigure?.(); }
        };

        sc.listen(settings, "settings.changed", (/** @type {Event} */ raw) => {
            const n = /** @type {CustomEvent<{names?: string[]}>} */ (raw).detail?.names ?? [], ws = this.workspace;
            if (n.includes(K_MODE)) return reconcile();
            const s = snap();
            if (n.includes(K_WL) && !isWhatsLinkEnabled(s)) whatslinkPreview.cancel();
            if (stale(ws) || !ws) return;
            if (n.includes(K_FLT)) this._filter();
            if (n.includes(K_TAB)) { const next = s[K_TAB] === TAB_AGG ? TAB_AGG : TAB_NAT; ws.defaultTab = next; if (ws.defaultTabSelect) ws.defaultTabSelect.value = next; }
            if (n.includes(K_SORT)) {
                const sort = String(s[K_SORT] || "quality");
                ws.sortMode = sort;
                ws.sortBar.querySelectorAll("button[data-sort]").forEach((/** @type {Element} */ b) => b.setAttribute("aria-pressed", String(b.getAttribute("data-sort") === sort)));
                setViews({ sort });
            }
            if (n.includes(K_123) || n.includes(K_115)) ws.setOfflineEnabled(isOff(s));
            if (n.includes(K_WL)) ws.refreshExtraActions();
        });

        const onEv = (/** @type {string} */ ev, /** @type {() => void} */ fn) => { const off = o.events?.on?.(ev, fn); if (typeof off === "function") sc.addCleanup(off); };
        onEv("magnet-items-updated", () => {
            if (sc.disposed || !isReplace()) return;
            const ws = this.workspace;
            if (stale(ws) || !ws) return reconcile();
            const b = host.getDetailResourceBoundary?.();
            if (!b?.resourceRoot) return;
            const { items } = readNative(b);
            ws.nativeItems = items;
            if (ws.nativeTabBtn) ws.nativeTabBtn.textContent = `站内磁力 (${items.length})`;
            ws._renderNative(); syncAssistant(); void refreshReceipts();
        });
        onEv("car-state-changed", () => void refreshReceipts());
        if (typeof win?.addEventListener === "function") sc.listen(win, "storage", (/** @type {Event} */ e) => {
            const k = /** @type {StorageEvent} */ (e).key;
            if (!k || k.startsWith(PREFIX)) void refreshReceipts();
        });
        sc.addCleanup(() => this.dispose()); reconcile();
        return true;
    }

    dispose() { this._stop(); this._started = false; }
}
