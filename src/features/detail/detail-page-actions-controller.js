// @ts-check

import { createStateActions } from "../../ui/detail/state-actions.js";
import { mountMovieRemark } from "../../ui/detail/movie-remark.js";
import { createMovieContext } from "../../core/movie-context.js";
import { extractWesternReleaseCode } from "../../core/movie-identity.js";
import { C, _, escapeHtml, normalizeCarNum } from "../../core/constants.js";
import { parseBooleanSetting } from "../../core/feature-helpers.js";
import { acquireButtonBusy } from "../../core/button-busy.js";
import { formatSubtitleDisplayName, isBareHashSubtitleName, subtitleFilename } from "../../core/subtitle-asset.js";
import { createJhsTable } from "../../ui/table/create-jhs-table.js";
import { createLatestSettingWriter } from "../../ui/settings/setting-binding-controller.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";

/** @typedef {{ url?: string, extension?: string, [key: string]: any }} SubtitleRecord */
/** @param {LifecycleScope} scope @param {any} el */
function watchDisconnect(scope, el) {
    const root = el?.nodeType === 1 ? el : el?.[0];
    if (root?.parentNode) scope.observe(root.parentNode, () => { if (!root.isConnected) scope.dispose(); }, { childList: true });
}
const errText = (/** @type {unknown} */ e) => e instanceof Error ? e.message : String(e);
const SRC = "detail-page-actions", CID = "detail.page-state-actions";
const magnetLabel = (/** @type {boolean} */ on) => on ? "关闭磁力过滤" : "开启磁力过滤";

/** Detail-page controls owned by the Detail Feature; the returned adapter keeps old cross-feature calls stable. */
export class DetailPageActionsController {
    /** @param {{hostAdapter: any, route: string, scope: import("../../core/lifecycle-scope.js").LifecycleScope, settings: any, dialog: any, subtitle: any, ui: any, notifications: any, events: any, diagnostics: any, readMagnetHub?: () => any, readMagnetFilter?: () => any, openMagnets?: (input: any) => Promise<any>, canOpenMagnets?: () => boolean, canOpenManualOffline?: () => boolean, openManualOffline?: (input: any) => Promise<any>, openSubtitles?: (movie: any) => Promise<any>}} options */
    constructor(options) {
        const { route, scope, settings, dialog, subtitle, ui, notifications: notify, events, diagnostics: diag } = options;
        const doc = options.hostAdapter.document, $ = ui.jquery, readFilter = options.readMagnetFilter ?? (() => null), readHub = options.readMagnetHub ?? (() => null);
        /** @type {any} */ let stateActions = null;
        /** @type {any} */ let featureWorkspace = null;
        /** @type {any} */ let magnetDialog = null;
        /** @type {WeakMap<LifecycleScope, Map<string, LifecycleScope>>} */ const opsMap = new WeakMap();
        this.hostAdapter = options.hostAdapter; this.scope = scope; this.stateBinding = /** @type {any} */ (null);
        this.openSubtitles = options.openSubtitles; this.openMagnets = options.openMagnets; this.canOpenMagnets = options.canOpenMagnets;
        this.canOpenManualOffline = options.canOpenManualOffline; this.openManualOffline = options.openManualOffline;

        const recErr = (/** @type {string} */ message, /** @type {unknown} */ error = undefined, /** @type {string} */ contributionId = "") =>
            diag.recordError({ source: SRC, message, ...(error !== undefined ? { error } : {}), ...(contributionId ? { contributionId } : {}) });
        const fail = (/** @type {string} */ msg, /** @type {unknown} */ err) => { recErr(msg, err); notify.error(msg); };
        const scopedDlg = (/** @type {LifecycleScope} */ owner, /** @type {string} */ name, /** @type {(idx: { value: number | null, close: () => void }, s: LifecycleScope) => Record<string, any>} */ build) => {
            const dlgScope = new LifecycleScope(name);
            dlgScope.addCleanup(owner.addCleanup(() => dlgScope.dispose()));
            const idx = { value: /** @type {number | null} */ (null), close: () => { if (idx.value !== null) { const id = idx.value; idx.value = null; dialog.close(id); } } };
            dlgScope.addCleanup(idx.close);
            return { scope: dlgScope, idx, open: () => {
                const cfg = build(idx, dlgScope), orig = cfg.success;
                idx.value = dialog.open({
                    type: 1, scrollbar: false, ...cfg,
                    success: (/** @type {any} */ el, /** @type {number} */ id) => { idx.value = id; ui.setupEscClose(id); watchDisconnect(dlgScope, el); orig?.(el, id); },
                    end: () => { idx.value = null; dlgScope.dispose(); },
                });
            } };
        };

        this.getName = () => "DetailPageButtonPlugin";
        /** @param {string} action @param {unknown} error */
        this.subtitleError = (action, error) => { notify.error(`字幕${action}失败，请重试`); recErr(`字幕${action}失败: ${errText(error)}`); };
        /** @param {unknown} carNum */ this.showStatus = async (carNum) => stateActions?.showStatus(carNum);
        this.getStateRecord = () => stateActions?.getStateRecord() ?? this.getPageInfo();
        this.getStateBinding = () => stateActions?.getStateBinding(doc) ?? null;
        this.getDetailStateController = () => stateActions?.stateController ?? null;
        /** @param {MouseEvent} event */ this.favoriteOne = async (event) => stateActions?.favoriteOne(event);
        /** @param {MouseEvent} event */ this.hasDownOne = async (event) => stateActions?.hasDownOne(event);
        /** @param {MouseEvent} event */ this.hasWatchOne = async (event) => stateActions?.hasWatchOne(event);
        /** @param {MouseEvent | null} event */ this.filterOne = async (event) => stateActions?.filterOne(event);

        this.getPageInfo = () => {
            const info = this.hostAdapter.readMovieInfo?.() ?? this.hostAdapter.readMovieRef?.() ?? {};
            return {
                carNum: normalizeCarNum(info.carNum), stateEligibility: info.stateEligibility, url: info.url ?? this.hostAdapter.location?.href ?? "",
                actress: info.actress ?? "", actors: info.actors ?? "", publishTime: info.publishTime ?? "",
                searchKeyword: info.displayCarNum ? extractWesternReleaseCode(info.title ?? "") || info.title || info.displayCarNum : undefined,
            };
        };
        this.getFeatureStateActionsAdapter = () => ({
            readPageInfo: () => this.getPageInfo(),
            ui: Object.freeze({
                document: doc, jquery: (/** @type {any} */ v) => $(v),
                confirm: (/** @type {MouseEvent | null} */ e, /** @type {string} */ m, /** @type {() => any} */ ok, /** @type {{confirmText?: string, cancelText?: string}} */ o) => ui.confirm(e, m, ok, o),
                closePage: (/** @type {any} */ o) => ui.closePage(o),
                reportError: (/** @type {string} */ m) => notify.error(m),
                /** @param {...unknown} args */ logError: (...args) => recErr(args.map(String).join(" ")),
            }),
            attach: (/** @type {any} */ c) => { stateActions = c; },
            attachWorkspace: (/** @type {any} */ c) => { featureWorkspace = c; },
            detachWorkspace: (/** @type {any} */ c) => { if (featureWorkspace === c) featureWorkspace = null; },
        });
        this.closeMagnetDialog = () => {
            const a = magnetDialog;
            if (!a) return;
            a.open = false; magnetDialog = null; a.scope.dispose();
            if (a.index !== null) dialog.close(a.index);
        };
        /** Delegate magnet dialog opening to `"magnet.open"`, falling back to `readMagnetHub()` when no command runner is registered. */
        /** @param {string} carNum @param {string} [keyword] @param {HTMLElement | null} [trigger] */
        this.openMagnetDialog = (carNum, keyword, trigger = null) => {
            const rec = this.getStateRecord(), ctx = createMovieContext({ ...rec, carNum, names: rec.names ?? rec.actress, detailUrl: rec.url }, "native-detail");
            if (this.canOpenMagnets ? this.canOpenMagnets() : typeof this.openMagnets === "function") {
                return void Promise.resolve(this.openMagnets?.({ movieContext: ctx, carNum, keyword, excludeNative: true, root: doc, trigger: trigger ?? doc.querySelector("#magnetSearchBtn"), scope })).catch((e) => fail("磁力搜索打开失败", e));
            }
            const hub = readHub();
            if (!hub) return void notify.info("磁力搜索功能已关闭");
            if (typeof hub.openDialog === "function") return hub.openDialog({ movieContext: ctx, carNum, keyword, excludeNative: true, root: doc, trigger, scope });
            if (magnetDialog?.open) return;
            /** @type {any} */ const active = { open: true, index: null, content: null, scope: new LifecycleScope("detail-magnet-dialog") };
            active.scope.addCleanup(scope.addCleanup(() => active.scope.dispose()));
            magnetDialog = active;
            const busy = (/** @type {boolean} */ b) => active.content?.attr("aria-busy", String(b));
            const load = async () => {
                const c = active.content;
                if (!c?.length) return;
                busy(true); c.empty().text("加载中…");
                try {
                    const node = await hub.createMagnetHub({ movieContext: ctx, keyword, root: doc }, { scope: active.scope, isActive: () => active.open && !active.scope.disposed });
                    if (active.open && !scope.disposed && readHub() === hub && c[0]?.isConnected) c.removeAttr("role").empty().append(node);
                } catch (error) {
                    if (!active.open || scope.disposed || !c[0]?.isConnected) return;
                    recErr("磁力来源初始化失败", error);
                    c.html('<div class="jhs-state-view"><p>磁力来源加载失败</p><button type="button" class="jhs-btn jhs-btn--secondary">重试</button></div>').find("button").on("click", () => void load());
                } finally { busy(false); }
            };
            try {
                active.index = dialog.open({
                    type: 1, title: `磁力搜索 ${escapeHtml(keyword ?? carNum)}`, content: '<div class="jhs-magnet-dialog"></div>',
                    ui: { size: "lg", body: "scroll" }, scrollbar: false,
                    success: (/** @type {any} */ el) => { active.content = $(el).find(".jhs-magnet-dialog"); void load(); },
                    end: () => { active.open = false; active.scope.dispose(); busy(false); if (magnetDialog === active) magnetDialog = null; },
                });
            } catch (error) { active.open = false; active.scope.dispose(); magnetDialog = null; fail("磁力搜索打开失败", error); }
        };
        this.hideVideoControls = () => {
            const root = $(doc);
            root.off("mouseenter.jhsDetailVideo").on("mouseenter.jhsDetailVideo", "#preview-video", (/** @type {Event & {currentTarget: HTMLVideoElement}} */ e) => { e.currentTarget.controls = true; });
            scope.addCleanup(() => root.off("mouseenter.jhsDetailVideo"));
        };
        this.createMenuBtn = () => {
            const host = this.hostAdapter, info = this.getPageInfo(), { carNum, searchKeyword } = info, btnSel = "#enable-magnets-filter";
            const row = $('<div class="jhs-detail-btn-row" data-jhs-detail-actions><div data-jhs-state-slot></div><div class="jhs-detail-extra-tools"><button type="button" id="enable-magnets-filter" class="jhs-btn jhs-btn--secondary"><span id="magnets-span">关闭磁力过滤</span></button><button type="button" id="magnetSearchBtn" class="jhs-btn jhs-btn--accent"><span>磁力搜索</span></button><button type="button" id="xunLeiSubtitleBtn" class="jhs-btn jhs-btn--secondary"><span>字幕</span></button></div></div>');
            row.attr("data-jhs-detail-actions", host.site).find("[data-jhs-state-slot]").replaceWith(createStateActions({ jquery: $ }));
            const slot = featureWorkspace?.getSlot?.("summary-actions");
            const mounted = slot?.length ? (slot.append(row), true) : host.mountDetailActions?.(row[0]) === true;
            scope.addCleanup(() => { this.closeMagnetDialog(); row.off(".jhsDetailActions").remove(); });
            if (!mounted) return false;
            row.on("click.jhsDetailActions", "#magnetSearchBtn", (/** @type {any} */ e) => this.openMagnetDialog(carNum ?? "", searchKeyword, e?.currentTarget ?? null));
            const magnetFilter = readFilter(), current = settings.snapshot().enableMagnetsFilter ?? _;
            if (!magnetFilter) row.find(btnSel).remove();
            const span = row.find("#magnets-span").text(magnetLabel(current === _));
            magnetFilter?.reconfigure?.();
            const writeFilter = createLatestSettingWriter({ settings, key: "enableMagnetsFilter", fallback: C, apply: (v) => {
                const on = v === _;
                if (on) magnetFilter?.doFilterMagnet?.(); else magnetFilter?.showAll?.();
                span.text(magnetLabel(on));
            }, onError: (error) => { recErr(`磁力过滤设置保存失败: ${errText(error)}`, undefined, CID); notify.error("磁力过滤设置保存失败，已恢复原设置"); } });
            row.on("click.jhsDetailActions", btnSel, () => magnetFilter ? writeFilter(span.text() === magnetLabel(true) ? C : _) : undefined);
            row.on("click.jhsDetailActions", "#xunLeiSubtitleBtn", (/** @type {any} */ e) => {
                const run = () => this.searchXunLeiSubtitle(searchKeyword ?? carNum ?? "");
                void (this.openSubtitles ? this.openSubtitles({ carNum, keyword: searchKeyword, scope, trigger: e.currentTarget }).then((/** @type {any} */ r) => r === null ? run() : r) : run()).catch((/** @type {unknown} */ err) => this.subtitleError("打开", err));
            });
            const extraTools = row.find(".jhs-detail-extra-tools")[0];
            if (extraTools) {
                const manualBtn = doc.createElement("button");
                manualBtn.type = "button";
                manualBtn.id = "manual115OfflineBtn";
                manualBtn.className = "jhs-btn jhs-btn--secondary";
                manualBtn.textContent = "115 手动离线";
                manualBtn.setAttribute("aria-label", "115 手动离线");
                manualBtn.title = "手动推送磁力、ed2k 或 InfoHash 到 115 离线下载";
                const syncManualOffline = () => {
                    const cmdReady = typeof this.openManualOffline === "function" && (!this.canOpenManualOffline || Boolean(this.canOpenManualOffline()));
                    manualBtn.hidden = !(cmdReady && parseBooleanSetting(settings?.snapshot?.()?.enable115Offline, false));
                };
                syncManualOffline();
                extraTools.appendChild(manualBtn);
                if (typeof settings?.addEventListener === "function") {
                    scope.listen(settings, "settings.changed", (/** @type {any} */ event) => {
                        const names = event?.detail?.names;
                        if (Array.isArray(names) && !names.includes("enable115Offline")) return;
                        syncManualOffline();
                    });
                }
                const releaseSettingsEvent = events?.on?.("settings-changed", (/** @type {any} */ payload) => {
                    const names = payload?.changedNames;
                    if (Array.isArray(names) && !names.includes("enable115Offline")) return;
                    syncManualOffline();
                });
                if (typeof releaseSettingsEvent === "function") scope.addCleanup(releaseSettingsEvent);
                scope.listen(manualBtn, "click", () => {
                    const release = acquireButtonBusy(manualBtn);
                    if (!release) return;
                    const rec = this.getStateRecord() ?? {};
                    const rawInfo = this.hostAdapter.readMovieInfo?.() ?? {};
                    const currentCarNum = normalizeCarNum(rec.carNum ?? info.carNum);
                    const actress = rec.actress ?? rawInfo.actress ?? info.actress ?? "";
                    const actors = rec.actors ?? rawInfo.actors ?? info.actors ?? "";
                    const title = rawInfo.title ?? rec.title ?? info.searchKeyword ?? "";
                    const movieContext = currentCarNum
                        ? createMovieContext({
                            ...rec,
                            carNum: currentCarNum,
                            names: rec.names ?? actress,
                            ...(actress ? { actress } : {}),
                            ...(actors ? { actors } : {}),
                            ...(title ? { title } : {}),
                            detailUrl: rec.url ?? rawInfo.url ?? info.url ?? "",
                        }, "native-detail")
                        : null;
                    try {
                        void Promise.resolve(this.openManualOffline?.({ movieContext, trigger: manualBtn, scope }))
                            .catch((/** @type {unknown} */ err) => fail("115 手动离线打开失败", err))
                            .finally(() => release());
                    } catch (err) {
                        fail("115 手动离线打开失败", err);
                        release();
                    }
                });
            }
            if (!carNum) {
                row.find("#filterBtn,#favoriteBtn,#hasDownBtn,#hasWatchBtn,#magnetSearchBtn,#xunLeiSubtitleBtn").prop("disabled", true).attr("title", "番号不可用");
                recErr("详情操作不可用：番号不可用", undefined, CID);
            } else {
                this.stateBinding = stateActions?.bind({ root: doc, carNum }) ?? null;
                if (stateActions && info.stateEligibility?.eligible) mountMovieRemark({
                    host: row[0], scope, getRecord: () => this.getStateRecord(), state: stateActions.state,
                    events, dialog, notifications: notify, report: (error) => { recErr("备注操作失败", error); notify.error("备注操作失败，请重试"); },
                });
            }
            return mounted;
        };
        this.start = () => {
            scope.assertActive();
            if (route !== "detail") return false;
            this.hideVideoControls();
            if (!this.createMenuBtn()) return false;
            const release = events?.on?.("car-state-changed", (/** @type {{carNums?: string[], scope?: string}} */ p) => {
                const carNum = this.getPageInfo().carNum;
                if (carNum && (p.scope === "all" || p.carNums?.includes(carNum))) void this.showStatus(carNum);
            });
            if (typeof release === "function") scope.addCleanup(release);
            return true;
        };
        /** @param {string} carNum */
        this.searchXunLeiSubtitle = async (carNum) => {
            if (scope.disposed) return;
            /** @type {any} */ let table;
            /** @type {any[]} */ let results = [];
            const dlg = scopedDlg(scope, "subtitle-table", (_idx, s) => ({
                title: "迅雷字幕", content: '<div class="jhs-table-dialog"><div id="xunlei-table-container" class="jhs-table-dialog__content"></div></div>',
                ui: { body: "table" }, area: ui.getResponsiveArea(["60%", "70%"]), anim: -1,
                success: (/** @type {any} */ el) => {
                    const root = el?.nodeType === 1 ? el : el[0], rows = results.map((/** @type {SubtitleRecord} */ item) => ({ ...item })), seqMap = new WeakMap();
                    let seq = 0;
                    for (const r of rows) { const n = typeof r.name === "string" ? r.name : ""; if (!n.trim() || isBareHashSubtitleName(n)) seqMap.set(r, ++seq); }
                    table = createJhsTable(/** @type {any} */ (globalThis).Tabulator, root.querySelector("#xunlei-table-container"), {
                        pagination: false, layout: "fitColumns", placeholder: "暂无数据", virtualDom: true, data: rows,
                        responsiveLayout: "collapse", responsiveLayoutCollapse: true,
                        columnDefaults: { headerHozAlign: "center", hozAlign: "center", headerSort: false, responsive: 0 },
                        columns: [
                            { title: "文件名", field: "name", formatter: (/** @type {any} */ c) => { const it = c.getData(), raw = c.getValue?.() ?? it?.name; return escapeHtml(formatSubtitleDisplayName(raw, { carNum, index: (it && seqMap.get(it)) || 0 })); } },
                            { title: "类型", field: "extension" },
                            { title: "操作", formatter: (/** @type {any} */ c, /** @type {any} */ _p, /** @type {(cb: () => void) => void} */ onRendered) => {
                                const it = c.getData(), name = subtitleFilename(it.language ? `${carNum}.${it.language}` : carNum, it.extension);
                                onRendered(() => {
                                    if (s.disposed) return;
                                    const cell = c.getElement();
                                    [[".subtitle-preview-btn", true], [".subtitle-download-btn", false]].forEach(([sel, prev]) => {
                                        const btn = cell.querySelector(/** @type {string} */ (sel));
                                        if (btn) s.listen(btn, "click", () => void this.runSubtitle(it, name, s, btn, /** @type {boolean} */ (prev)));
                                    });
                                });
                                return '<button type="button" class="jhs-btn jhs-btn--secondary subtitle-preview-btn">预览</button> <button type="button" class="jhs-btn jhs-btn--secondary subtitle-download-btn">下载</button>';
                            } },
                        ],
                    });
                },
            }));
            const { scope: ls, idx } = dlg;
            ls.addCleanup(() => { try { table?.destroy(); } finally { idx.close(); } });
            let releaseLoading = () => {};
            try {
                const loader = ui.loading();
                releaseLoading = ls.addCleanup(() => loader?.close?.());
                results = await subtitle.search("xunlei", { carNum }, { scope: ls });
                if (ls.disposed) return;
                if (!results?.length) return void notify.error("未找到该番号的迅雷字幕");
                dlg.open();
            } catch (error) {
                if (!ls.disposed) this.subtitleError("搜索", error);
                ls.dispose();
            } finally { releaseLoading(); if (idx.value === null) ls.dispose(); }
        };
        /** @param {SubtitleRecord} sub @param {string} filename @param {LifecycleScope} [s] */
        this.previewSubtitle = async (sub, filename, s = scope) => this.runSubtitle(sub, filename, s, null, true);
        /** @param {SubtitleRecord} rec @param {string} filename @param {LifecycleScope} owner @param {HTMLElement | null} button @param {boolean} preview */
        this.runSubtitle = async (rec, filename, owner, button, preview) => {
            if (owner.disposed) return;
            if (!rec?.url) return void recErr("字幕预览未提供文件 URL");
            const ext = String(rec.extension || "").toLowerCase();
            if (preview && ext !== "ass" && ext !== "srt") return void notify.error("仅支持 ASS 和 SRT 字幕");
            let ops = opsMap.get(owner);
            if (!ops) opsMap.set(owner, ops = new Map());
            const key = `${preview}:${rec.url}:${ext}`;
            if (ops.has(key)) return;
            const label = button?.textContent ?? "";
            const setBtn = (/** @type {boolean} */ busy) => {
                if (!button) return;
                if (busy) { button.setAttribute("aria-busy", "true"); button.setAttribute("aria-disabled", "true"); button.textContent = preview ? "加载中…" : "下载中…"; }
                else { button.removeAttribute("aria-busy"); button.removeAttribute("aria-disabled"); button.textContent = label; }
            };
            let data = "";
            const dlg = scopedDlg(owner, "subtitle-action", (_idx, s) => {
                const lines = data.split("\n"), w = String(lines.length).length;
                const escaped = lines.map((/** @type {string} */ line, /** @type {number} */ i) => `<span class="jhs-code-line-number">${String(i + 1).padStart(w, " ")}. </span>${escapeHtml(line)}`).join("\n");
                return {
                    title: `${ext.toUpperCase()} 字幕预览：${filename}`, area: ui.getResponsiveArea(["80%", "80%"]),
                    skin: "jhs-confirm-actions", ui: { body: "scroll" },
                    content: `<div class="jhs-code-viewer">${escaped}</div>`, btn: ["关闭", "下载"],
                    btn2: () => { if (!s.disposed) ui.download(data, filename); return false; },
                };
            });
            const { scope: ls, idx } = dlg;
            ops.set(key, ls);
            ls.addCleanup(() => { setBtn(false); if (ops.get(key) === ls) ops.delete(key); });
            setBtn(true);
            try {
                data = await subtitle.download("xunlei", rec, { scope: ls });
                if (ls.disposed) return;
                // Keep the trigger focusable before the dialog captures its return target.
                setBtn(false);
                if (!preview) return void ui.download(data, filename);
                dlg.open();
            } catch (error) {
                if (!ls.disposed) this.subtitleError(preview ? "预览" : "下载", error);
            } finally { if (idx.value === null) ls.dispose(); }
        };
    }
}
