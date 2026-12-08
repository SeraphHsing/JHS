// @ts-check
import { acquireButtonBusy } from "../../core/button-busy.js";
import { openOwnedDialog } from "../../core/dialog-shell.js";
import { dismissActiveTooltip } from "../../core/tooltip-controller.js";
import { isMobileMode } from "../../core/dom-actions.js";
import { observeDocumentElements } from "../../core/document-element-observer.js";

import { OneOneFiveMatchService } from "../../services/one-one-five-match-service.js";
import { create115RenamePreview } from "../../ui/detail/one115-rename-preview.js";
import {
    create115Chooser,
    create115DeleteConfirmView,
    create115PlaySplitButton,
    create115SingleRenameView,
} from "../../ui/detail/one115-chooser.js";

import { PRODUCT_NAMES } from "../../core/product-names.js";

import { escapeHtml } from "../../core/constants.js";
import { readListItem } from "../../core/list-item-reader.js";
import { mapLimit, parseBooleanSetting } from "../../core/feature-helpers.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { normalizeCarNum } from "../../core/movie-identity.js";
import { extract115BadgeMeta } from "../../core/one-one-five-file-identity.js";
import { format115Size, normalize115Keyword, preview115Rename } from "./one-one-five-utils.js";

const POTPLAYER_CLIPBOARD_URI = "potplayer:///clipboard";
const FILTER_LABELS = Object.freeze({
    all: "全部",
    matched: "115 已有",
    unmatched: "115 未匹配",
    unknown: "待查/失败",
});
const FILTER_BATCH_SIZE = 24;

/** @param {Element} card */
function isCardDomDownloaded(card) {
    try {
        const raw = card.getAttribute("data-jhs-flags");
        return raw ? JSON.parse(raw).downloaded === true : false;
    } catch {
        return false;
    }
}

/** @param {unknown} error */
function isAuthCircuitError(error) {
    const code = /** @type {any} */ (error)?.code;
    return code === "AUTH_REQUIRED" || code === "LOGIN_REQUIRED";
}

/** @param {readonly any[]} matches @param {{tags: string[]}} meta @param {boolean} hasSub */
function buildBadgeTooltip(matches, meta, hasSub) {
    const lines = matches.slice(0, 6).map((item, index) => {
        const size = format115Size(item?.size);
        const low = item?.lowPriorityReason ? ` [${item.lowPriorityReason}]` : "";
        return `${index + 1}. ${item?.name || "未命名"} (${size})${low}`;
    });
    if (matches.length > 6) lines.push(`…共 ${matches.length} 个候选`);
    const allTags = [...meta.tags, ...(hasSub ? ["字幕"] : [])];
    if (allTags.length) lines.push(`标签：${allTags.join(" / ")}`);
    lines.push("右键打开 115 匹配管理窗");
    return lines.join("\n");
}

/** Own optional 115 file matching on supported list and detail surfaces. */
export class OneOneFiveMatchController {
    /** @param {{document: Document, window: Window & typeof globalThis, route: string, host: any, offline: any, match?: any, offlineTasks?: any, state?: any, subtitleUpload?: any, settings: any, events: any, dialog: any, ui: any, notifications: any, clipboard?: any, openSubtitle?: (payload: any) => Promise<any>, scope: LifecycleScope, diagnostics: any}} options */
    constructor(options) {
        this.document = options.document;
        this.window = options.window;
        this.route = options.route;
        this.host = options.host;
        this.offline = options.offline;
        this.match = options.match ?? new OneOneFiveMatchService(options.offline);
        this.offlineTasks = options.offlineTasks ?? null;
        this.state = options.state ?? null;
        this.subtitleUpload = options.subtitleUpload ?? null;
        this.settings = options.settings;
        this.events = options.events;
        this.dialog = options.dialog;
        this.ui = options.ui;
        this.notifications = options.notifications;
        this.clipboard = options.clipboard;
        this.openSubtitle = options.openSubtitle;
        this.scope = options.scope;
        this.diagnostics = options.diagnostics;
        this.matchGeneration = 0;
        this.concurrency = 4;
        this.cacheMinutes = 60;
        this.lifecycleScope = null;
        this.releaseMatchScope = null;
        this.observer = null;
        this.unsubscribeItems = null;
        this.flushTimer = null;
        this.flushTimerCleanup = null;
        this.pendingCards = new Set();
        /** @type {Map<Element, {carNum: string, status: string, result: any, started: boolean}>} */ this.listCards = new Map();
        /** @type {Map<Element, any>} */ this.detailSurfaces = new Map();
        this.filter = "all";
        /** @type {HTMLElement | null} */ this.filterStatus = null;
        this.queryingFilter = false;
        /** @type {Set<string>} */ this.uploadedSubtitleCarNums = new Set();
        this.uploadedSubtitleLoadedAccount = "";
        /** @type {any} */ this.offlineTasksState = null;
        /** @type {Set<string>} */ this.downloadedCarNums = new Set();
        this.downloadedLoaded = false;
        /** @type {LifecycleScope | null} */ this.renameScope = null;
        /** @type {LifecycleScope | null} */ this.chooserScope = null;
        /** @type {Set<string>} */ this.activeFileRenames = new Set();
        this.recheckingAuth = false;
        this.disposed = false;
        this.managedByFeature = true;
        this.runtimeStatus = "managed-feature";
    }

    getName() { return "OneOneFiveMatchPlugin"; }

    /** Compatibility accessor for old diagnostics and integrations during migration. @param {string} name */
    getRuntimeService(name) {
        const services = /** @type {Record<string, any>} */ ({
            host: this.host, offline: this.offline, settings: this.settings, events: this.events,
            dialog: this.dialog, scope: () => Promise.resolve(this.lifecycleScope ?? this.scope),
        });
        return services[name];
    }

    start() {
        this.scope.assertActive();
        this.scope.listen(this.settings, "settings.changed", (/** @type {any} */ event) => {
            const names = event.detail?.names;
            if (names?.some((/** @type {string} */ name) => ["enable115Match", "oneOneFiveConcurrency", "oneOneFiveCacheMinutes"].includes(name))) {
                void this.configureMatching().catch((error) => this.report("115 匹配设置更新失败", error));
            }
        });
        if (this.events?.on) {
            this.scope.addCleanup(this.events.on("subtitle.uploaded", (/** @type {any} */ payload) => {
                return this.handleSubtitleUploaded(payload).catch(error => this.report("115 字幕状态刷新失败", error));
            }));
            this.scope.addCleanup(this.events.on("offline-history-changed", (/** @type {any} */ payload) => {
                void this.handleOfflineHistoryChanged(payload).catch(error => this.report("115 离线记录刷新失败", error));
            }));
            this.scope.addCleanup(this.events.on("car-state-changed", () => {
                this.downloadedLoaded = false;
            }));
            this.scope.addCleanup(this.events.on("one115.subtitles.updated", (/** @type {any} */ payload) => {
                this.refreshMatchedSubtitleViews(payload);
            }));
            this.scope.addCleanup(this.events.on("one115.auth.updated", (/** @type {any} */ payload) => {
                if (payload?.authenticated === true) this.match.resetAuthCircuit?.();
                this.syncFilterAuthStatus();
            }));
        }
        this.scope.addCleanup(() => this.dispose());
        void this.configureMatching().catch((error) => this.report("115 匹配启动失败", error));
        return true;
    }

    /** Invalidate cached 115 results when a 115 offline submission succeeds and refresh affected cards/details.
     * @param {any} payload
     */
    async handleOfflineHistoryChanged(payload) {
        if (typeof this.offlineTasks?.read === "function") {
            try { this.offlineTasksState = await this.offlineTasks.read(); }
            catch (error) { this.report("读取离线任务状态失败", error); }
        }
        if (payload?.removed || typeof this.state?.getOfflineHistory !== "function") return;
        const history = await this.state.getOfflineHistory();
        if (this.disposed || this.scope.disposed) return;
        const ids = Array.isArray(payload?.ids) && payload.ids.length ? new Set(payload.ids) : null;
        /** @type {string[]} */
        const carNums = [];
        for (const item of Array.isArray(history) ? history : []) {
            if (ids && !ids.has(item?.id)) continue;
            if (item?.providerId !== "one115") continue;
            if (!["submitted", "success"].includes(item?.status) && item?.submissionOutcome !== "exists") continue;
            if (item.carNum) carNums.push(item.carNum);
        }
        if (!carNums.length) return;
        this.match.invalidateMovies?.(carNums);
        const normalizedSet = new Set(carNums.map(code => normalizeCarNum(code)).filter(Boolean));
        const scope = this.lifecycleScope;
        if (!scope || !this.isCurrent(scope)) return;
        for (const [element, entry] of this.listCards) {
            const code = normalizeCarNum(entry.carNum);
            if (!code || !normalizedSet.has(code)) continue;
            entry.started = false;
            entry.status = "unknown";
            entry.result = null;
            element.removeAttribute("data-jhs115-state");
            if (element.isConnected) void this.matchCard(element, scope);
        }
        for (const ctx of [...this.detailSurfaces.values()]) {
            const code = normalizeCarNum(ctx.carNum);
            if (code && normalizedSet.has(code) && ctx.owner && !ctx.owner.disposed) {
                void this.mountDetailMatching(ctx.scope, null, ctx.surface);
            }
        }
    }

    /** Load reused local state (car_list.down & jhs_extension_offline_tasks_v1) into memory without network/storage writes.
     * @param {LifecycleScope} scope
     */
    async ensureLocalStatesLoaded(scope) {
        if (!this.downloadedLoaded && typeof this.state?.getCarMap === "function") {
            try {
                const carMap = await this.state.getCarMap();
                if (scope.disposed) return;
                const next = new Set();
                if (carMap instanceof Map) {
                    for (const [carNum, record] of carMap) {
                        if (record?.stateFlags?.downloaded === true || record?.status === "down") next.add(carNum);
                    }
                }
                this.downloadedCarNums = next;
                this.downloadedLoaded = true;
            } catch (error) {
                this.report("读取已下载状态失败", error);
            }
        }
        if (typeof this.offlineTasks?.read === "function") {
            try {
                const state = await this.offlineTasks.read();
                if (!scope.disposed) this.offlineTasksState = state;
            } catch (error) {
                this.report("读取离线任务状态失败", error);
            }
        }
    }

    /** Reload local subtitle upload records and refresh matched slots in place without clearing match caches.
     * @param {{accountId?: unknown, folderId?: unknown, folderIds?: readonly unknown[], carNum?: unknown, carNums?: readonly unknown[]}} [payload]
     */
    async handleSubtitleUploaded(payload = {}) {
        const scope = this.lifecycleScope;
        if (this.disposed || this.scope.disposed || !scope || !this.isCurrent(scope)) return;
        const eventAccountId = String(payload?.accountId ?? "").trim();
        const currentAccountId = String(this.match.accountId ?? "").trim();
        if (eventAccountId && currentAccountId && eventAccountId !== currentAccountId) return;
        this.uploadedSubtitleLoadedAccount = "";
        await this.refreshUploadedSubtitles(scope, eventAccountId || currentAccountId);
        if (this.disposed || this.scope.disposed || !this.isCurrent(scope)) return;
        this.refreshMatchedSubtitleViews(payload);
    }

    /** @param {LifecycleScope} scope @param {string} [accountId] */
    async refreshUploadedSubtitles(scope, accountId = this.match.accountId) {
        if (typeof this.subtitleUpload?.records !== "function") return;
        const resolvedAccount = String(accountId || this.match.accountId || "").trim();
        if (!resolvedAccount && typeof this.subtitleUpload?.currentAccount !== "function") return;
        if (resolvedAccount && this.uploadedSubtitleLoadedAccount === resolvedAccount) return;
        try {
            const next = await this.match.readUploadedSubtitleCarNums?.(this.subtitleUpload, { accountId: resolvedAccount, scope });
            if (scope.disposed || !(next instanceof Set)) return;
            this.uploadedSubtitleCarNums = next;
            if (resolvedAccount) this.uploadedSubtitleLoadedAccount = resolvedAccount;
        } catch (error) {
            if (!scope.disposed) this.report("读取字幕上传记录失败", error);
        }
    }

    /** In-place re-render matched list cards and detail surfaces whose carNum or folderId has updated subtitle state.
     * @param {{accountId?: unknown, folderId?: unknown, folderIds?: readonly unknown[], carNum?: unknown, carNums?: readonly unknown[]}} [payload]
     */
    refreshMatchedSubtitleViews(payload = {}) {
        const scope = this.lifecycleScope;
        if (this.disposed || this.scope.disposed || !scope || !this.isCurrent(scope)) return;
        const eventAccountId = String(payload?.accountId ?? "").trim();
        const currentAccountId = String(this.match.accountId ?? "").trim();
        if (eventAccountId && currentAccountId && eventAccountId !== currentAccountId) return;

        const rawCarNums = [
            ...(Array.isArray(payload?.carNums) ? payload.carNums : []),
            ...(payload?.carNum != null ? [payload.carNum] : []),
        ];
        const targetCarNums = new Set(rawCarNums.map(code => normalizeCarNum(code)).filter(Boolean));
        const rawFolderIds = [
            ...(Array.isArray(payload?.folderIds) ? payload.folderIds : []),
            ...(payload?.folderId != null ? [payload.folderId] : []),
        ];
        const targetFolderIds = new Set(rawFolderIds.map(id => String(id ?? "").trim()).filter(Boolean));
        const hasExplicitFilter = targetCarNums.size > 0 || targetFolderIds.size > 0;

        const isExplicitHit = (/** @type {unknown} */ carNum, /** @type {readonly any[]} */ matches) => {
            const normalizedCar = normalizeCarNum(carNum);
            if (normalizedCar && targetCarNums.has(normalizedCar)) return true;
            return targetFolderIds.size > 0 && matches.some((/** @type {any} */ item) => targetFolderIds.has(String(item?.folderId ?? "").trim()));
        };

        for (const [element, entry] of this.listCards) {
            if (!element.isConnected || entry.status !== "matched") continue;
            const matches = entry.result?.matches || [];
            if (!matches.length) continue;
            const hasSubDom = Boolean(element.querySelector(".jhs-card-match-slot .jhs-115-badge__sub"));
            if (hasExplicitFilter && !isExplicitHit(entry.carNum, matches) && hasSubDom === this.hasSubtitleAsset(entry.carNum, matches)) continue;
            this.renderCardSlot(element, scope, entry);
        }

        for (const [surfaceKey, ctx] of [...this.detailSurfaces]) {
            if (!ctx?.block?.isConnected || ctx.owner?.disposed || !this.isCurrent(ctx.scope)) {
                this.detailSurfaces.delete(surfaceKey);
                continue;
            }
            const matches = ctx.result?.matches || [];
            if (!matches.length) continue;
            const hasSubDom = Boolean(ctx.block.querySelector(".jhs-115-detail-bar .jhs-115-badge__sub"));
            if (hasExplicitFilter && !isExplicitHit(ctx.carNum, matches) && hasSubDom === this.hasSubtitleAsset(ctx.carNum, matches)) continue;
            this.renderDetailBlock(ctx);
        }
    }

    /** @param {unknown} carNum @param {readonly any[]} matches */
    hasSubtitleAsset(carNum, matches) {
        const normalized = normalizeCarNum(carNum);
        const meta = extract115BadgeMeta(matches);
        if (meta.hasHardSubtitle) return true;
        if (normalized && this.uploadedSubtitleCarNums.has(normalized)) return true;
        if (this.match.hasSessionExternalSubtitle?.(matches, carNum)) return true;
        return false;
    }

    notifyAuthPausedIfNeeded() {
        const circuit = this.match.getAuthCircuitState?.();
        if (!circuit?.noticePending) return;
        this.match.dismissAuthNotice?.();
        const toast = this.notifications.error("115 未登录或授权已失效，已暂停自动匹配 10 分钟", { duration: 10_000, close: true });
        this.syncFilterAuthStatus();
        const container = toast?.toastElement?.querySelector?.(".jhs-toast__content") ?? toast?.toastElement;
        if (!container) return;
        const homeUrl = this.safeIntegrationHomeUrl();
        if (homeUrl) {
            const loginLink = this.document.createElement("a");
            loginLink.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
            loginLink.href = homeUrl;
            loginLink.target = "_blank";
            loginLink.rel = "noopener noreferrer";
            loginLink.textContent = "前往登录 115";
            container.append(loginLink);
        }
        const recheckBtn = this.document.createElement("button");
        recheckBtn.type = "button";
        recheckBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
        recheckBtn.textContent = "重新检测";
        recheckBtn.addEventListener("click", () => {
            toast?.closeShow?.();
            void this.recheckAfterAuthPause(recheckBtn).catch((error) => this.report("115 登录态重检失败", error));
        });
        container.append(recheckBtn);
    }

    syncFilterAuthStatus() {
        const statusEl = this.filterStatus;
        if (!statusEl) return;
        if (!this.match.isAuthPaused?.()) {
            delete statusEl.dataset.jhsAuthPaused;
            if (!this.queryingFilter) statusEl.replaceChildren();
            return;
        }
        if (statusEl.dataset.jhsAuthPaused === "true") return;
        statusEl.dataset.jhsAuthPaused = "true";
        const scope = this.lifecycleScope;
        const text = this.document.createTextNode("115 未登录已暂停 ");
        const recheckBtn = this.document.createElement("button");
        recheckBtn.type = "button";
        recheckBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
        recheckBtn.textContent = "重新检测";
        recheckBtn.addEventListener("click", () => {
            if (scope && this.isCurrent(scope)) {
                void this.recheckAfterAuthPause(recheckBtn).catch((error) => this.report("115 登录态重检失败", error));
            }
        });
        statusEl.replaceChildren(text, recheckBtn);
    }

    /** @param {HTMLElement} [trigger] */
    async recheckAfterAuthPause(trigger) {
        const scope = this.lifecycleScope;
        if (!scope || !this.isCurrent(scope) || this.recheckingAuth) return;
        const release = trigger?.isConnected ? acquireButtonBusy(trigger) : null;
        if (trigger?.isConnected && !release) return;
        const restoreFilterFocus = Boolean(trigger && this.filterStatus?.contains(trigger) && this.document.activeElement === trigger);
        this.recheckingAuth = true;
        try {
            if (this.route === "detail") {
                await this.mountDetailMatching(scope, null, undefined, true);
                for (const ctx of [...this.detailSurfaces.values()]) {
                    if (ctx.surface && ctx.owner && !ctx.owner.disposed && this.isCurrent(scope)) {
                        await this.mountDetailMatching(scope, null, ctx.surface, true);
                    }
                }
                if (!this.match.isAuthPaused?.()) this.syncFilterAuthStatus();
                return;
            }
            const pausedCards = [...this.listCards.entries()]
                .filter(([element, entry]) => element.isConnected && entry.status === "auth_paused")
                .map(([element]) => element);
            if (pausedCards.length > 0) {
                const [firstCard, ...restCards] = pausedCards;
                await this.matchCard(firstCard, scope, true);
                if (!this.isCurrent(scope) || this.match.isAuthPaused?.()) return;
                this.syncFilterAuthStatus();
                if (restCards.length > 0) {
                    const prioritized = this.match.prioritizeDownloadedCards?.(restCards, {
                        getCarNum: (/** @type {Element} */ card) => this.listCards.get(card)?.carNum,
                        downloadedCarNums: this.downloadedCarNums,
                        isDomDownloaded: isCardDomDownloaded,
                    }) ?? restCards;
                    await mapLimit(prioritized, this.concurrency, (card) => {
                        if (!this.isCurrent(scope) || this.match.isAuthPaused?.()) return undefined;
                        return this.matchCard(card, scope);
                    });
                }
            } else {
                try {
                    await this.match.resolveReadOnlyAccount?.({ scope, force: true });
                    this.match.resetAuthCircuit?.();
                    this.syncFilterAuthStatus();
                } catch (error) {
                    if (isAuthCircuitError(error)) {
                        this.match.tripAuthCircuit?.({ force: true });
                        this.notifyAuthPausedIfNeeded();
                    }
                    this.report("115 登录态重检失败", error);
                    return;
                }
            }
            if (this.isCurrent(scope) && !this.match.isAuthPaused?.()) {
                this.syncFilterAuthStatus();
                void this.runFilterQueries(scope);
                if (restoreFilterFocus && this.document.activeElement === this.document.body) {
                    /** @type {HTMLElement | null} */ (this.document.querySelector('.jhs-115-filter__buttons .jhs-btn[aria-pressed="true"]') || null)?.focus({ preventScroll: true });
                }
            }
        } finally {
            this.recheckingAuth = false;
            release?.();
        }
    }

    async configureMatching() {
        const generation = ++this.matchGeneration;
        this.stopMatching();
        const enabled = parseBooleanSetting(this.settings.snapshot().enable115Match, false);
        if (!enabled || this.disposed || this.scope.disposed || generation !== this.matchGeneration) return;
        const scope = this.lifecycleScope = new LifecycleScope(`115-match:${generation}`);
        this.releaseMatchScope = this.scope.addCleanup(() => {
            if (this.lifecycleScope === scope) this.lifecycleScope = null;
            scope.dispose();
        });
        await this.mountMatching(scope);
    }

    stopMatching() {
        this.releaseMatchScope?.();
        this.releaseMatchScope = null;
        this.lifecycleScope?.dispose();
        this.lifecycleScope = null;
        this.unsubscribeItems?.();
        this.unsubscribeItems = null;
        this.flushTimerCleanup?.();
        this.flushTimerCleanup = null;
        this.flushTimer = null;
        this.pendingCards.clear();
        this.listCards.clear();
        this.detailSurfaces.clear();
        this.filter = "all";
        this.filterStatus = null;
        this.queryingFilter = false;
        this.recheckingAuth = false;
        this.observer?.disconnect();
        this.observer = null;
        dismissActiveTooltip(this.document);
        for (const node of this.document.querySelectorAll(".jhs-115-match,.jhs-115-list-match,.jhs-115-filter,[data-jhs-115-slot-item],[data-jhs-115-sub-badge]")) node.remove();
        for (const slot of this.document.querySelectorAll(".jhs-card-match-slot")) {
            if (slot.children.length === 0) slot.remove();
        }
        let clearedFilter = false;
        for (const filtered of this.document.querySelectorAll("[data-jhs-115-filtered]")) {
            filtered.removeAttribute("data-jhs-115-filtered");
            clearedFilter = true;
        }
        if (clearedFilter) this.document.dispatchEvent(new this.window.Event("jhs-card-visibility-changed"));
        for (const card of this.document.querySelectorAll("[data-jhs115-observed],[data-jhs115-state]")) {
            card.removeAttribute("data-jhs115-observed");
            card.removeAttribute("data-jhs115-state");
        }
    }

    /** @param {LifecycleScope} scope */
    async mountMatching(scope) {
        if (scope.disposed || this.lifecycleScope !== scope) return;
        this.watchOwnedDetails(scope);
        if (this.route === "detail") await this.mountDetailMatching(scope);
        if (this.route === "list") await this.mountListMatching(scope);
    }

    /** @param {LifecycleScope} scope */
    watchOwnedDetails(scope) {
        const selector = ".jhs-fc2-workspace[data-jhs-movie-code]";
        /** @type {Map<Element, LifecycleScope>} */ const surfaces = new Map();
        const refresh = () => {
            for (const [root, owned] of surfaces) if (!root.isConnected) { owned.dispose(); surfaces.delete(root); }
            for (const root of this.document.querySelectorAll(selector)) {
                const summary = root.querySelector(".jhs-fc2-resource-stack");
                if (!summary || surfaces.has(root)) continue;
                const movie = { carNum: root.getAttribute("data-jhs-movie-code") };
                if (!normalize115Keyword(movie.carNum)) continue;
                const owned = new LifecycleScope("115-match:fc2");
                const release = scope.addCleanup(() => owned.dispose());
                owned.addCleanup(release);
                surfaces.set(root, owned);
                void this.mountDetailMatching(scope, null, { movie, summary, owned });
            }
        };
        refresh();
        observeDocumentElements(scope, this.document.body, refresh);
    }

    /** @param {LifecycleScope} scope @param {any} [continuation] @param {{movie: any, summary: Element, owned: LifecycleScope}} [surface] @param {boolean} [force] */
    async mountDetailMatching(scope, continuation = null, surface, force = false) {
        const movie = surface?.movie ?? this.host.readMovieRef(), carNum = movie?.carNum, keyword = normalize115Keyword(carNum);
        if (!keyword) return;
        const summary = surface?.summary ?? this.host.locateDetailSlots()?.summary;
        if (!summary) return;
        const owner = surface?.owned ?? scope;
        const current = () => this.isCurrent(scope) && !owner.disposed && summary.isConnected;
        const block = this.document.createElement("div");
        block.className = "panel-block jhs-115-match";
        const label = this.document.createElement("strong");
        label.textContent = `${PRODUCT_NAMES.one115} 匹配：`;
        block.append(label, this.document.createTextNode("匹配中"));
        const previous = summary.querySelector(":scope > .jhs-115-match");
        const restoreFocus = previous?.contains(this.document.activeElement);
        previous?.remove();
        summary.append(block);
        try {
            const cacheMinutes = this.readCacheMinutes();
            const result = await this.match.matchMovie(movie, { scope: owner, ttlMs: cacheMinutes * 60_000, continuation, force });
            if (!current()) return;
            await this.refreshUploadedSubtitles(owner);
            if (!current()) return;
            this.renderDetailBlock({ block, label, result, carNum, scope, owner, surface });
        } catch (error) {
            if (!current()) return;
            this.syncDetailSubtitleButtons(false, surface);
            if (isAuthCircuitError(error)) this.notifyAuthPausedIfNeeded();
            block.replaceChildren(label, this.document.createTextNode("匹配失败，请登录后重试 "));
            const login = this.document.createElement("a");
            login.className = "jhs-btn jhs-btn--ghost";
            login.href = this.offline.getIntegrationHomeUrl("one115");
            login.target = "_blank";
            login.rel = "noopener noreferrer";
            login.textContent = "去登录";
            block.append(login, this.createRetryButton(() => this.mountDetailMatching(scope, null, surface, true)));
            this.report("115 匹配失败", error);
        } finally {
            if (restoreFocus && current() && this.document.activeElement === this.document.body) {
                /** @type {HTMLElement | null} */ (block.querySelector("button,a[href]") || null)?.focus({ preventScroll: true });
            }
        }
    }

    /** Render Q20 A single-line compact detail bar (or legacy empty-match retry text).
     * @param {{block: HTMLElement, label: HTMLElement, result: {matches: any[], complete: boolean, continuation: any}, carNum: string, scope: LifecycleScope, owner: LifecycleScope, surface?: any}} options
     */
    renderDetailBlock({ block, label, result, carNum, scope, owner, surface }) {
        const matches = result.matches;
        const current = () => this.isCurrent(scope) && !owner.disposed && block.isConnected;
        const surfaceKey = surface?.summary ?? block.parentElement ?? this.document.body;
        this.detailSurfaces.set(surfaceKey, { block, label, result, carNum, scope, owner, surface });
        const meta = extract115BadgeMeta(matches);
        const hasSub = this.hasSubtitleAsset(carNum, matches);
        this.syncDetailSubtitleButtons(hasSub, surface);
        if (!matches.length) {
            block.replaceChildren(label);
            if (!result.complete) {
                const more = this.document.createElement("button");
                more.type = "button";
                more.className = "jhs-btn jhs-btn--secondary";
                more.textContent = "结果未完整 · 继续加载";
                more.addEventListener("click", () => {
                    if (current()) void this.mountDetailMatching(scope, result.continuation, surface);
                });
                block.append(more);
            }
            block.append(
                this.document.createTextNode(result.complete ? "未匹配 " : "尚未匹配 "),
                this.createRetryButton(() => this.mountDetailMatching(scope, null, surface, true)),
            );
            return;
        }

        const bar = this.document.createElement("div");
        bar.className = "jhs-115-detail-bar";
        const left = this.document.createElement("div");
        left.className = "jhs-115-detail-bar__left";
        const badge = this.document.createElement("span");
        badge.className = "jhs-115-detail-badge";
        badge.textContent = matches.length > 1 ? `${PRODUCT_NAMES.one115} ×${matches.length}` : PRODUCT_NAMES.one115;
        badge.title = buildBadgeTooltip(matches, meta, hasSub);
        left.append(badge);
        for (const tag of meta.visibleTags) {
            const tagEl = this.document.createElement("span");
            tagEl.className = "jhs-115-badge__tag";
            tagEl.setAttribute("data-jhs-115-tag", tag);
            tagEl.textContent = tag;
            left.append(tagEl);
        }
        if (hasSub) {
            const subEl = this.document.createElement("span");
            subEl.className = "jhs-115-badge__sub";
            subEl.textContent = "字幕";
            left.append(subEl);
        }
        if (matches[0]?.lowPriorityReason) {
            const pill = this.document.createElement("span");
            pill.className = "jhs-badge jhs-badge--neutral";
            pill.textContent = matches[0].lowPriorityReason;
            left.append(pill);
        }
        if (!result.complete) {
            const more = this.document.createElement("button");
            more.type = "button";
            more.className = "jhs-btn jhs-btn--ghost jhs-btn--sm";
            more.textContent = "结果未完整 · 继续加载";
            more.addEventListener("click", () => {
                if (current()) void this.mountDetailMatching(scope, result.continuation, surface);
            });
            left.append(more);
        }

        const actions = this.document.createElement("div");
        actions.className = "jhs-115-detail-bar__actions";
        const split = create115PlaySplitButton({
            document: this.document,
            scope: owner,
            match: matches[0],
            getDefaultMode: () => this.readPlayerMode(),
            isMobile: () => this.isMobile(),
            mainClass: "jhs-115-detail-play",
            onPlay: (targetMatch, mode, trigger) => { void this.openPlayback(targetMatch, { mode, trigger }); },
        });
        const manageBtn = this.document.createElement("button");
        manageBtn.type = "button";
        manageBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm jhs-115-manage-all";
        manageBtn.textContent = `管理全部 (${matches.length})`;
        const openChooser = () => {
            if (!current()) return;
            this.openChooserDialog({
                carNum,
                matches,
                trigger: manageBtn,
                parent: owner,
                onSyncMatches: (nextMatches) => {
                    if (!current()) return;
                    this.renderDetailBlock({ block, label, result: { ...result, matches: nextMatches }, carNum, scope, owner, surface });
                },
            });
        };
        manageBtn.addEventListener("click", openChooser);
        bar.addEventListener("contextmenu", (event) => {
            event.preventDefault();
            event.stopPropagation();
            openChooser();
        });
        actions.append(split.group, manageBtn);
        bar.append(left, actions);
        const activeEl = /** @type {HTMLElement | null} */ (this.document.activeElement);
        const hadFocusInBlock = Boolean(activeEl && block.contains(activeEl));
        const focusSelector = hadFocusInBlock
            ? (activeEl?.classList.contains("jhs-115-manage-all") ? ".jhs-115-manage-all"
                : activeEl?.classList.contains("jhs-115-split-caret") ? ".jhs-115-split-caret"
                : ".jhs-115-detail-play")
            : "";
        dismissActiveTooltip(this.document, block);
        block.replaceChildren(bar);
        if (hadFocusInBlock && this.document.activeElement === this.document.body) {
            /** @type {HTMLElement | null} */ (bar.querySelector(focusSelector) || bar.querySelector("button,a[href]"))?.focus({ preventScroll: true });
        }
    }

    /** Idempotently attach or remove a low-saturation subtitle badge on detail subtitle action buttons.
     * @param {boolean} hasSub @param {{summary: Element}} [surface]
     */
    syncDetailSubtitleButtons(hasSub, surface) {
        const scopeRoot = surface?.summary?.closest?.(".jhs-fc2-workspace") || this.document;
        const buttons = scopeRoot.querySelectorAll('#xunLeiSubtitleBtn, [data-jhs-action="subtitles"]');
        for (const button of buttons) {
            button.querySelectorAll("[data-jhs-115-sub-badge]").forEach(node => node.remove());
            if (!hasSub) continue;
            const badge = this.document.createElement("span");
            badge.className = "jhs-115-badge__sub";
            badge.setAttribute("data-jhs-115-sub-badge", "true");
            badge.setAttribute("aria-hidden", "true");
            badge.textContent = "字幕";
            button.append(badge);
        }
    }

    /** Open UI-03 "115 匹配选择器" modal with full actions, path lookup, sibling rename/delete.
     * @param {{carNum: string, matches: any[], trigger: HTMLElement, parent: LifecycleScope, onSyncMatches?: (nextMatches: any[]) => void}} options
     */
    openChooserDialog({ carNum, matches, trigger, parent, onSyncMatches }) {
        if (this.chooserScope || parent.disposed || !this.isCurrent(this.lifecycleScope)) return;
        const chooserScope = this.chooserScope = new LifecycleScope("115-chooser");
        chooserScope.addCleanup(() => { this.chooserScope = null; });
        const release = parent.addCleanup(() => chooserScope.dispose());
        chooserScope.addCleanup(release);
        chooserScope.addCleanup(() => { if (trigger.isConnected) trigger.focus({ preventScroll: true }); });

        let currentMatches = [...matches];
        let dialogId = /** @type {number | null} */ (null);
        const closeChooser = () => {
            if (dialogId !== null) {
                const id = dialogId;
                dialogId = null;
                this.dialog.close(id);
            }
            chooserScope.dispose();
        };

        const view = create115Chooser({
            document: this.document,
            scope: chooserScope,
            carNum,
            matches: currentMatches,
            getDefaultMode: () => this.readPlayerMode(),
            isMobile: () => this.isMobile(),
            onPlay: (targetMatch, mode, btn) => { void this.openPlayback(targetMatch, { mode, trigger: btn }); },
            onOpenFolder: (targetMatch) => {
                const url = this.safeFolderUrl(targetMatch.folderId);
                if (!url) {
                    this.notifications.error("该匹配项缺少有效目录标识");
                    return;
                }
                this.window.open(url, "_blank", "noopener,noreferrer");
            },
            onOpenSubtitle: (targetMatch, btn) => {
                if (typeof this.openSubtitle !== "function") {
                    this.notifications.info("请先启用字幕工作区插件");
                    return;
                }
                void this.openSubtitle({ carNum, scope: chooserScope, trigger: btn, owner: view.root, lockedMatch: targetMatch });
            },
            onLoadPaths: (folderIds) => this.match.resolveFolderPaths(folderIds, { scope: chooserScope }),
            onBatchRename: (listMatches, btn) => {
                this.openRenamePreview(listMatches, carNum, btn, chooserScope, () => {
                    currentMatches = [...listMatches];
                    view.updateMatches(currentMatches);
                    onSyncMatches?.(currentMatches);
                });
            },
            onRematch: async (btn) => {
                const busy = acquireButtonBusy(btn);
                if (!busy) return;
                view.setStatus("正在强制重新匹配 115 文件…");
                try {
                    const next = await this.match.matchMovie({ carNum }, { scope: chooserScope, ttlMs: this.readCacheMinutes() * 60_000, force: true });
                    if (chooserScope.disposed) return;
                    currentMatches = [...next.matches];
                    onSyncMatches?.(currentMatches);
                    if (!currentMatches.length) {
                        this.notifications.info("重新匹配完成，当前未找到 115 文件");
                        closeChooser();
                        return;
                    }
                    view.setStatus(`重新匹配完成，共 ${currentMatches.length} 项`);
                    view.updateMatches(currentMatches);
                } catch (error) {
                    if (!chooserScope.disposed) {
                        view.setStatus("重新匹配失败，请检查 115 登录状态后重试");
                        this.report("115 选择器重新匹配失败", error);
                    }
                } finally {
                    busy();
                }
            },
            onRename: async (targetMatch, row, btn) => {
                await this.runChooserSingleRename({
                    carNum,
                    match: targetMatch,
                    row,
                    trigger: btn,
                    chooserScope,
                    onRenamed: (nextName, siblingCount) => {
                        targetMatch.name = nextName;
                        view.updateMatches(currentMatches);
                        onSyncMatches?.(currentMatches);
                        this.updateMatchedName(targetMatch, nextName);
                        this.notifications.ok(siblingCount ? `已重命名，并同步改名 ${siblingCount} 个同名字幕/封面` : "已重命名");
                    },
                });
            },
            onDelete: async (targetMatch, row, btn) => {
                await this.runChooserSingleDelete({
                    carNum,
                    match: targetMatch,
                    row,
                    trigger: btn,
                    chooserScope,
                    onDeleted: (deletedSiblingsCount) => {
                        currentMatches = currentMatches.filter(item => item.fileId !== targetMatch.fileId);
                        onSyncMatches?.(currentMatches);
                        this.notifications.ok(deletedSiblingsCount ? `已移入回收站（含 ${deletedSiblingsCount} 个同名字幕/封面）` : "已移入回收站");
                        if (!currentMatches.length) {
                            closeChooser();
                            return;
                        }
                        view.updateMatches(currentMatches);
                    },
                });
            },
        });

        view.root.style.display = "none";
        this.document.body.append(view.root);
        try {
            dialogId = openOwnedDialog(this.dialog, chooserScope, {
                root: view.root,
                type: 1,
                title: `${carNum} 的 115 匹配 (${matches.length})`,
                content: this.ui.jquery(view.root),
                area: this.ui.getResponsiveArea(["720px", "700px"]),
                scrollbar: false,
                ui: { size: "md", body: "table", canShadeClose: () => this.activeFileRenames.size === 0 },
                success: (/** @type {any} */ layer) => {
                    const rootEl = layer?.nodeType === 1 ? layer : layer?.[0];
                    rootEl?.classList?.add?.("jhs-115-chooser-dialog");
                },
            });
        } catch (error) {
            chooserScope.dispose();
            this.report("115 匹配选择器打开失败", error);
        }
    }

    /** @param {{carNum: string, match: any, row: HTMLElement, trigger: HTMLElement, chooserScope: LifecycleScope, onRenamed: (nextName: string, siblingCount: number) => void}} options */
    async runChooserSingleRename({ carNum, match, row, trigger, chooserScope, onRenamed }) {
        if (chooserScope.disposed || this.activeFileRenames.has(match.fileId)) return;
        const releaseBusy = acquireButtonBusy(trigger);
        if (!releaseBusy) return;
        /** @type {{subtitles?: any[], covers?: any[], all: any[]}} */
        let siblings = { subtitles: [], covers: [], all: [] };
        try {
            siblings = await this.match.findMatchSiblings(match, { scope: chooserScope });
            if (!chooserScope.disposed && (siblings.subtitles?.length ?? 0) > 0) {
                this.match.recordCarSubtitleState?.(match?.accountId || this.match.accountId || "", carNum, true);
                this.refreshMatchedSubtitleViews({
                    accountId: match?.accountId,
                    folderIds: match?.folderId ? [match.folderId] : [],
                    carNums: [carNum],
                });
            }
        } catch (error) {
            if (chooserScope.disposed) { releaseBusy(); return; }
            this.report("读取同目录关联文件失败", error);
        } finally {
            releaseBusy();
        }
        if (chooserScope.disposed) return;

        const suggestedName = preview115Rename(match.name, carNum, this.getRenameOptions(trigger));
        const subScope = new LifecycleScope("115-chooser-rename");
        const releaseParent = chooserScope.addCleanup(() => subScope.dispose());
        subScope.addCleanup(releaseParent);
        subScope.addCleanup(() => { if (trigger.isConnected) trigger.focus({ preventScroll: true }); });
        let subId = /** @type {number | null} */ (null);
        let closing = false;
        const closeSub = () => {
            if (closing) return;
            closing = true;
            if (subId !== null) { const id = subId; subId = null; this.dialog.close(id); }
            subScope.dispose();
        };

        const view = create115SingleRenameView({
            document: this.document,
            match,
            suggestedName,
            siblings,
            onCancel: closeSub,
            onConfirm: async (nextName) => {
                if (chooserScope.disposed || this.activeFileRenames.has(match.fileId)) return;
                if (!nextName || nextName === match.name) {
                    closeSub();
                    if (nextName === match.name) this.notifications.info("名称未变化");
                    return;
                }
                closeSub();
                this.activeFileRenames.add(match.fileId);
                this.setChooserRowBusy(row, true);
                try {
                    const result = await this.match.renameMatchWithSiblings(match, nextName, { scope: chooserScope });
                    if (!chooserScope.disposed) onRenamed(result.nextName, result.renamedSiblings.length);
                } catch (error) {
                    if (!chooserScope.disposed) {
                        this.report("115 重命名失败", error);
                        const authRequired = ["AUTH_REQUIRED", "LOGIN_REQUIRED", "SUBMISSION_ACCOUNT_CHANGED"].includes(/** @type {any} */ (error)?.code);
                        this.notifications.error(authRequired ? "115 登录状态已变化，请重新匹配" : "重命名失败，请重试");
                    }
                } finally {
                    this.activeFileRenames.delete(match.fileId);
                    this.setChooserRowBusy(row, false);
                }
            },
        });
        view.root.style.display = "none";
        this.document.body.append(view.root);
        try {
            subId = openOwnedDialog(this.dialog, subScope, {
                root: view.root,
                type: 1,
                title: "重命名 115 文件",
                content: this.ui.jquery(view.root),
                scrollbar: false,
                ui: {
                    size: "sm",
                    body: "scroll",
                    initialFocus: view.input,
                    canShadeClose: () => !this.activeFileRenames.has(match.fileId),
                },
                cancel: () => {
                    if (this.activeFileRenames.has(match.fileId)) return false;
                    closeSub();
                    return false;
                },
            });
        } catch (error) {
            subScope.dispose();
            this.report("打开重命名弹窗失败", error);
        }
    }

    /** @param {{carNum?: string, match: any, row: HTMLElement, trigger: HTMLElement, chooserScope: LifecycleScope, onDeleted: (deletedSiblingsCount: number) => void}} options */
    async runChooserSingleDelete({ carNum = "", match, row, trigger, chooserScope, onDeleted }) {
        if (chooserScope.disposed || this.activeFileRenames.has(match.fileId)) return;
        const releaseBusy = acquireButtonBusy(trigger);
        if (!releaseBusy) return;
        /** @type {{subtitles?: any[], covers?: any[], all: any[]}} */
        let siblings = { subtitles: [], covers: [], all: [] };
        try {
            siblings = await this.match.findMatchSiblings(match, { scope: chooserScope });
            if (!chooserScope.disposed && (siblings.subtitles?.length ?? 0) > 0) {
                this.match.recordCarSubtitleState?.(match?.accountId || this.match.accountId || "", carNum, true);
                this.refreshMatchedSubtitleViews({
                    accountId: match?.accountId,
                    folderIds: match?.folderId ? [match.folderId] : [],
                    carNums: carNum ? [carNum] : [],
                });
            }
        } catch (error) {
            if (chooserScope.disposed) { releaseBusy(); return; }
            this.report("检查同目录关联文件失败", error);
        } finally {
            releaseBusy();
        }
        if (chooserScope.disposed) return;

        const subScope = new LifecycleScope("115-chooser-delete");
        const releaseParent = chooserScope.addCleanup(() => subScope.dispose());
        subScope.addCleanup(releaseParent);
        subScope.addCleanup(() => { if (trigger.isConnected) trigger.focus({ preventScroll: true }); });
        let subId = /** @type {number | null} */ (null);
        const closeSub = () => {
            if (subId !== null) { const id = subId; subId = null; this.dialog.close(id); }
            subScope.dispose();
        };

        const view = create115DeleteConfirmView({
            document: this.document,
            match,
            siblings,
            onCancel: closeSub,
            onConfirm: async (deleteSiblings) => {
                closeSub();
                if (chooserScope.disposed || this.activeFileRenames.has(match.fileId)) return;
                this.activeFileRenames.add(match.fileId);
                this.setChooserRowBusy(row, true);
                try {
                    const result = await this.match.deleteMatchWithSiblings(match, {
                        deleteSiblings,
                        siblingIds: siblings.all.map(item => String(item.fileId)),
                        scope: chooserScope,
                    });
                    if (!chooserScope.disposed) onDeleted(result.deletedSiblingsCount);
                } catch (error) {
                    if (!chooserScope.disposed) {
                        this.report("115 删除失败", error);
                        const authRequired = ["AUTH_REQUIRED", "LOGIN_REQUIRED", "SUBMISSION_ACCOUNT_CHANGED"].includes(/** @type {any} */ (error)?.code);
                        this.notifications.error(authRequired ? "115 登录状态已变化，请重新匹配" : "移入回收站失败，请重试");
                    }
                } finally {
                    this.activeFileRenames.delete(match.fileId);
                    this.setChooserRowBusy(row, false);
                }
            },
        });
        view.root.style.display = "none";
        this.document.body.append(view.root);
        try {
            subId = openOwnedDialog(this.dialog, subScope, {
                root: view.root,
                type: 1,
                title: "移入回收站",
                content: this.ui.jquery(view.root),
                shadeClose: false,
                scrollbar: false,
                ui: { size: "sm", body: "scroll", initialFocus: view.cancelBtn },
            });
        } catch (error) {
            subScope.dispose();
            this.report("打开删除确认窗失败", error);
        }
    }

    /** @param {HTMLElement} row @param {boolean} busy */
    setChooserRowBusy(row, busy) {
        if (busy) row.setAttribute("aria-busy", "true");
        else row.removeAttribute("aria-busy");
        for (const button of row.querySelectorAll("button")) {
            /** @type {HTMLButtonElement} */ (button).disabled = busy;
        }
    }

    /** Execute playback across official / 115master / potplayer with mobile downgrade & PotPlayer fallback toast.
     * @param {Record<string, any>} match @param {{mode?: string, trigger?: HTMLElement}} [options]
     */
    async openPlayback(match, options = {}) {
        const mode = options.mode ?? this.readPlayerMode();
        const mobile = this.isMobile();
        if (mode !== "potplayer" || mobile) {
            const href = this.match.resolvePlayHref(match, { mode, mobile });
            if (!href) {
                this.notifications.error("该匹配项暂不可播放");
                return false;
            }
            this.window.open(href, "_blank", "noopener,noreferrer");
            return true;
        }
        const releaseBusy = options.trigger ? acquireButtonBusy(options.trigger) : null;
        if (options.trigger && !releaseBusy) return false;
        try {
            const action = await this.match.resolvePlayAction(match, {
                mode: "potplayer",
                mobile: false,
                scope: this.lifecycleScope ?? this.scope,
                clipboard: this.clipboard,
                userAgent: this.window.navigator?.userAgent,
            });
            if (action.ok && action.launchHref === POTPLAYER_CLIPBOARD_URI) {
                const anchor = this.document.createElement("a");
                anchor.href = POTPLAYER_CLIPBOARD_URI;
                anchor.rel = "noopener noreferrer";
                this.document.body.append(anchor);
                anchor.click();
                anchor.remove();
                this.notifications.info("已写入 PotPlayer 播放命令到剪贴板，正在唤起播放器");
                return true;
            }
            this.showPotPlayerFallbackToast(action.fallbackHref);
            return false;
        } catch (error) {
            if (error instanceof Error && error.name === "AbortError") return false;
            this.report("PotPlayer 直链唤起失败", error);
            this.showPotPlayerFallbackToast(this.match.resolvePlayHref(match, { mode: "official", mobile: false }));
            return false;
        } finally {
            releaseBusy?.();
        }
    }

    /** @param {string | null} fallbackHref */
    showPotPlayerFallbackToast(fallbackHref) {
        const toast = this.notifications.error("PotPlayer 直链唤起失败，可改用 115 官方网页播放", { duration: 8000, close: true });
        const container = toast?.toastElement?.querySelector?.(".jhs-toast__content") ?? toast?.toastElement;
        if (!container || !fallbackHref) return;
        const button = this.document.createElement("button");
        button.type = "button";
        button.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
        button.textContent = "改用 115 官方网页播放";
        button.addEventListener("click", () => {
            this.window.open(fallbackHref, "_blank", "noopener,noreferrer");
            toast.closeShow?.();
        });
        container.append(button);
    }

    /** @param {LifecycleScope} scope */
    async mountListMatching(scope) {
        const root = this.host.locateListRoot?.();
        if (!root) return;
        const Observer = this.window.IntersectionObserver;
        if (typeof Observer !== "function") throw new Error("当前浏览器不支持 115 卡片懒匹配");
        this.concurrency = this.readConcurrency();
        this.cacheMinutes = this.readCacheMinutes();
        this.localStateReady = this.ensureLocalStatesLoaded(scope);
        this.observer = new Observer((/** @type {IntersectionObserverEntry[]} */ entries) => {
            if (!this.isCurrent(scope)) return;
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                this.observer?.unobserve(entry.target);
                this.pendingCards.add(entry.target);
            }
            if (this.pendingCards.size) this.scheduleFlush(scope);
        }, { rootMargin: "200px" });
        this.registerCards([...root.querySelectorAll(".item")]);
        this.mountFilter(scope);
        observeDocumentElements(scope, this.document.body, () => {
            if (this.isCurrent(scope)) this.mountFilter(scope);
        }, records => records.some(record => [...record.addedNodes, ...record.removedNodes].some(node =>
            node.nodeType === 1 && !/** @type {Element} */ (node).matches(".jhs-115-filter,.jhs-card-match-slot,.jhs-115-badge,[data-jhs-115-slot-item],[data-jhs-115-sub-badge]"))));
        this.unsubscribeItems = this.events.on("list-items-added", (/** @type {any} */ payload) => {
            this.registerCards(payload.items || []);
            void this.runFilterQueries(scope);
        });
        scope.ownObserver(this.observer);
        scope.addCleanup(() => {
            this.unsubscribeItems?.();
            this.unsubscribeItems = null;
            this.flushTimerCleanup?.();
            this.flushTimerCleanup = null;
            this.flushTimer = null;
            this.pendingCards.clear();
        });
    }

    /** Ensure shared fixed-height 22px slot exists directly above .video-title (never inside it).
     * @param {Element} card
     */
    ensureCardSlot(card) {
        const titleNode = card.querySelector(".video-title");
        if (!titleNode || !titleNode.parentElement) return null;
        const previous = titleNode.previousElementSibling;
        if (previous?.classList?.contains("jhs-card-match-slot")) return /** @type {HTMLElement} */ (previous);
        const existing = card.querySelector(".jhs-card-match-slot");
        if (existing) {
            titleNode.before(existing);
            return /** @type {HTMLElement} */ (existing);
        }
        const slot = this.document.createElement("div");
        slot.className = "jhs-card-match-slot jhs-ui";
        titleNode.before(slot);
        return slot;
    }

    /** @param {Element[]} cards */
    registerCards(cards) {
        for (const card of cards) {
            if (!(card instanceof this.window.HTMLElement)) continue;
            if (this.host.isMovieListItem?.(card) === false) continue;
            let carNum = "";
            try { carNum = String(readListItem(card, this.ui.jquery)?.carNum || ""); } catch { continue; }
            if (!carNum) continue;
            this.ensureCardSlot(card);
            if (!this.listCards.has(card)) {
                this.listCards.set(card, { carNum, status: "unknown", result: null, started: false });
            }
            this.applyFilter(card);
            const listCard = /** @type {HTMLElement} */ (card);
            if (listCard.dataset.jhs115Observed === "true" || listCard.dataset.jhs115State === "matched") continue;
            listCard.dataset.jhs115Observed = "true";
            this.observer?.observe(card);
        }
    }

    /** @param {LifecycleScope} scope */
    scheduleFlush(scope) {
        if (this.flushTimer || !this.isCurrent(scope)) return;
        this.flushTimer = setTimeout(() => {
            void (async () => {
                this.flushTimer = null;
                this.flushTimerCleanup?.();
                this.flushTimerCleanup = null;
                const pending = [...this.pendingCards];
                this.pendingCards.clear();
                if (!pending.length || !this.isCurrent(scope)) return;
                await this.localStateReady;
                if (!this.isCurrent(scope)) return;
                if (this.match.isAuthPaused?.()) {
                    for (const card of pending) this.markCardAuthPaused(card, scope);
                    this.notifyAuthPausedIfNeeded();
                    this.syncFilterAuthStatus();
                    return;
                }
                const prioritized = this.match.prioritizeDownloadedCards?.(pending, {
                    getCarNum: (/** @type {Element} */ card) => this.listCards.get(card)?.carNum,
                    downloadedCarNums: this.downloadedCarNums,
                    isDomDownloaded: isCardDomDownloaded,
                }) ?? pending;
                await mapLimit(prioritized, this.concurrency, (card) => {
                    if (!this.isCurrent(scope)) return undefined;
                    if (this.match.isAuthPaused?.()) {
                        this.markCardAuthPaused(card, scope);
                        this.notifyAuthPausedIfNeeded();
                        this.syncFilterAuthStatus();
                        return undefined;
                    }
                    return this.matchCard(card, scope);
                });
            })().catch((error) => this.report("115 列表批量匹配失败", error));
        }, 50);
        this.flushTimerCleanup = scope.ownTimeout(this.flushTimer);
    }

    /** @param {Element} element @param {LifecycleScope} scope @param {{carNum: string, status: string, result: any, started: boolean}} [existingEntry] */
    markCardAuthPaused(element, scope, existingEntry) {
        this.ensureCardSlot(element);
        let entry = existingEntry ?? this.listCards.get(element);
        if (!entry) {
            let carNum = "";
            try { carNum = String(readListItem(element, this.ui.jquery)?.carNum || ""); } catch { return; }
            if (!carNum) return;
            entry = { carNum, status: "auth_paused", result: null, started: true };
            this.listCards.set(element, entry);
        } else {
            entry.started = true;
            entry.status = "auth_paused";
            entry.result = null;
        }
        element.setAttribute("data-jhs115-state", "auth-paused");
        this.renderCardSlot(element, scope, entry);
        this.applyFilter(element);
    }

    /** @param {Element} element @param {LifecycleScope} scope @param {boolean} [force] @param {any} [continuation] @param {HTMLElement} [trigger] */
    async matchCard(element, scope, force = false, continuation = null, trigger) {
        if (!this.isCurrent(scope)) return;
        const { carNum } = readListItem(element, this.ui.jquery);
        if (!carNum || element.getAttribute("data-jhs115-state") === "pending") return;
        this.ensureCardSlot(element);
        let entry = this.listCards.get(element);
        if (!entry) {
            entry = { carNum, status: "unknown", result: null, started: false };
            this.listCards.set(element, entry);
        }
        if (!force && this.match.isAuthPaused?.()) {
            this.markCardAuthPaused(element, scope, entry);
            this.notifyAuthPausedIfNeeded();
            this.syncFilterAuthStatus();
            return;
        }
        entry.started = true;
        const restoreFocus = trigger === this.document.activeElement;
        const release = trigger && acquireButtonBusy(trigger);
        if (trigger && !release) return;
        try {
            element.setAttribute("data-jhs115-state", "pending");
            await this.localStateReady;
            const result = await this.match.matchMovie({ carNum }, { scope, ttlMs: this.cacheMinutes * 60_000, force, continuation });
            if (!this.isCurrent(scope) || !element.isConnected) return;
            await this.refreshUploadedSubtitles(scope);
            if (!this.isCurrent(scope) || !element.isConnected) return;
            entry.result = result;
            entry.status = result.matches.length ? "matched" : result.complete ? "unmatched" : "incomplete";
            element.setAttribute("data-jhs115-state", "matched");
            this.renderCardSlot(element, scope, entry);
            this.applyFilter(element);
        } catch (error) {
            if (!this.isCurrent(scope) || !element.isConnected) return;
            if (isAuthCircuitError(error)) {
                this.markCardAuthPaused(element, scope, entry);
                this.notifyAuthPausedIfNeeded();
                this.syncFilterAuthStatus();
            } else {
                entry.status = "failed";
                entry.result = null;
                element.setAttribute("data-jhs115-state", "failed");
                this.renderCardSlot(element, scope, entry);
                this.applyFilter(element);
            }
            this.report("115 单卡匹配失败", error);
        } finally {
            release?.();
            if (restoreFocus && this.isCurrent(scope) && this.document.activeElement === this.document.body) {
                /** @type {HTMLButtonElement | null} */ (element.querySelector(".jhs-card-match-slot [data-jhs-115-slot-item]"))?.focus({ preventScroll: true });
            }
        }
    }

    /** Render Q21 / UI-04 list slot: blank when unmatched, soft offline badge when downloading, compact neutral badge when matched.
     * @param {Element} element @param {LifecycleScope} scope @param {{carNum: string, status: string, result: any}} entry
     */
    renderCardSlot(element, scope, entry) {
        const slot = this.ensureCardSlot(element);
        if (!slot) return;
        const hadFocusInSlot = Boolean(this.document.activeElement && slot.contains(this.document.activeElement));
        dismissActiveTooltip(this.document, slot);
        slot.querySelector('[data-jhs-115-slot-item="true"]')?.remove();
        element.querySelector(".jhs-115-list-match")?.remove();

        const { carNum, status, result } = entry;
        if (status === "auth_paused") {
            return;
        }
        if (status === "failed") {
            const retry = this.document.createElement("button");
            retry.type = "button";
            retry.className = "jhs-115-badge jhs-115-badge--error";
            retry.setAttribute("data-jhs-115-slot-item", "true");
            retry.setAttribute("data-jhs-115-status", "failed");
            retry.textContent = "失败·重试";
            retry.title = "115 匹配失败，点击重试";
            const onRetry = (/** @type {MouseEvent} */ event) => {
                event.preventDefault();
                event.stopPropagation();
                if (this.isCurrent(scope)) void this.matchCard(element, scope, true, null, retry);
            };
            retry.addEventListener("click", onRetry);
            retry.addEventListener("contextmenu", onRetry);
            slot.append(retry);
            return;
        }

        const matches = result?.matches || [];
        if (!matches.length) {
            if (result && !result.complete) {
                const more = this.document.createElement("button");
                more.type = "button";
                more.className = "jhs-115-badge jhs-115-badge--muted";
                more.setAttribute("data-jhs-115-slot-item", "true");
                more.setAttribute("data-jhs-115-status", "incomplete");
                more.textContent = "结果未完整·继续加载";
                more.addEventListener("click", (/** @type {MouseEvent} */ event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (this.isCurrent(scope)) void this.matchCard(element, scope, false, result.continuation, more);
                });
                more.addEventListener("contextmenu", (/** @type {MouseEvent} */ event) => {
                    event.preventDefault();
                    event.stopPropagation();
                });
                slot.append(more);
                return;
            }
            if (this.match.hasActiveOfflineTask?.(this.offlineTasksState, carNum)) {
                const offlineBtn = this.document.createElement("button");
                offlineBtn.type = "button";
                offlineBtn.className = "jhs-115-badge jhs-115-badge--offline";
                offlineBtn.setAttribute("data-jhs-115-slot-item", "true");
                offlineBtn.setAttribute("data-jhs-115-status", "offline");
                offlineBtn.textContent = `${PRODUCT_NAMES.one115} 离线中`;
                offlineBtn.title = "115 正在离线下载，点击重新检查";
                const recheck = (/** @type {MouseEvent} */ event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (this.isCurrent(scope)) void this.matchCard(element, scope, true, null, offlineBtn);
                };
                offlineBtn.addEventListener("click", recheck);
                offlineBtn.addEventListener("contextmenu", recheck);
                slot.append(offlineBtn);
            }
            // Unmatched cards remain cleanly blank inside the fixed 22px slot.
            return;
        }

        const meta = extract115BadgeMeta(matches);
        const hasSub = this.hasSubtitleAsset(carNum, matches);
        const badge = this.document.createElement("button");
        badge.type = "button";
        badge.className = "jhs-115-badge";
        badge.setAttribute("data-jhs-115-slot-item", "true");
        badge.setAttribute("data-jhs-115-status", "matched");
        badge.title = buildBadgeTooltip(matches, meta, hasSub);

        const label = this.document.createElement("span");
        label.className = "jhs-115-badge__label";
        label.textContent = matches.length > 1 ? `${PRODUCT_NAMES.one115} ×${matches.length}` : PRODUCT_NAMES.one115;
        badge.append(label);

        meta.visibleTags.forEach((tag, index) => {
            const tagEl = this.document.createElement("span");
            tagEl.className = index > 0 ? "jhs-115-badge__tag jhs-115-badge__tag--secondary" : "jhs-115-badge__tag";
            tagEl.setAttribute("data-jhs-115-tag", tag);
            tagEl.textContent = tag;
            badge.append(tagEl);
        });
        if (hasSub) {
            const subEl = this.document.createElement("span");
            subEl.className = "jhs-115-badge__sub";
            subEl.textContent = "字幕";
            badge.append(subEl);
        }

        const openChooser = () => {
            if (!this.isCurrent(scope)) return;
            this.openChooserDialog({
                carNum,
                matches,
                trigger: badge,
                parent: scope,
                onSyncMatches: (nextMatches) => {
                    if (!this.isCurrent(scope) || !element.isConnected) return;
                    entry.result = { ...(entry.result || { complete: true, continuation: null }), matches: nextMatches };
                    entry.status = nextMatches.length ? "matched" : "unmatched";
                    this.renderCardSlot(element, scope, entry);
                    this.applyFilter(element);
                },
            });
        };

        badge.addEventListener("click", (/** @type {MouseEvent} */ event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!this.isCurrent(scope)) return;
            if (matches.length === 1) {
                const mode = this.readPlayerMode();
                const playable = (mode === "potplayer" && !this.isMobile()) || Boolean(this.safePlayUrl(matches[0]));
                if (playable) {
                    void this.openPlayback(matches[0], { mode, trigger: badge });
                    return;
                }
            }
            openChooser();
        });
        badge.addEventListener("contextmenu", (/** @type {MouseEvent} */ event) => {
            event.preventDefault();
            event.stopPropagation();
            openChooser();
        });
        slot.append(badge);
        if (hadFocusInSlot && this.document.activeElement === this.document.body) {
            badge.focus({ preventScroll: true });
        }
    }

    /** @param {Element} element */
    applyFilter(element) {
        const entry = this.listCards.get(element);
        if (!entry) return;
        let filtered = false;
        if (this.filter === "matched") filtered = entry.status !== "matched";
        else if (this.filter === "unmatched") filtered = entry.status !== "unmatched";
        else if (this.filter === "unknown") filtered = entry.status === "matched" || entry.status === "unmatched";
        if (element.hasAttribute("data-jhs-115-filtered") === filtered) return;
        element.toggleAttribute("data-jhs-115-filtered", filtered);
        this.document.dispatchEvent(new this.window.Event("jhs-card-visibility-changed"));
    }

    /** @param {LifecycleScope} scope */
    mountFilter(scope) {
        const existing = this.document.querySelector(".jhs-115-filter");
        const menu = this.document.documentElement.classList.contains("jhs-fab-mounted")
            ? this.document.querySelector(".jhs-mobile-filter-menu")
            : this.document.querySelector(".jhs-quick-filter__menu");
        if (existing) {
            if (menu && existing.parentElement !== menu) menu.append(existing);
            this.syncFilterAuthStatus();
            return;
        }
        const list = this.host.locateListRoot?.();
        if (!list) return;
        const root = this.document.createElement("div");
        root.className = "jhs-115-filter jhs-ui";
        root.setAttribute("role", "group");
        root.setAttribute("aria-label", "115 匹配筛选");
        const label = this.document.createElement("span");
        label.className = "jhs-115-filter__label";
        label.textContent = PRODUCT_NAMES.one115;
        const buttons = this.document.createElement("div");
        buttons.className = "jhs-115-filter__buttons";
        for (const [value, text] of Object.entries(FILTER_LABELS)) {
            const button = this.document.createElement("button");
            button.type = "button";
            button.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
            button.dataset["115Filter"] = value;
            button.setAttribute("aria-pressed", String(this.filter === value));
            button.textContent = text;
            scope.listen(button, "click", () => {
                this.filter = value;
                buttons.querySelectorAll("button").forEach(node => node.setAttribute("aria-pressed", String(node === button)));
                for (const card of this.listCards.keys()) this.applyFilter(card);
                void this.runFilterQueries(scope);
            });
            buttons.append(button);
        }
        const hint = this.document.createElement("span");
        hint.className = "jhs-115-filter__status";
        hint.setAttribute("role", "status");
        this.filterStatus = hint;
        root.append(label, buttons, hint);
        this.syncFilterAuthStatus();
        (menu || this.document.querySelector("#jhs-quick-filter") || list.parentElement).append(root);
        scope.addCleanup(() => {
            root.remove();
            if (this.filterStatus === hint) this.filterStatus = null;
        });
    }

    /** @param {LifecycleScope} scope */
    async runFilterQueries(scope) {
        if (this.queryingFilter || !["matched", "unmatched"].includes(this.filter) || !this.isCurrent(scope)) return;
        this.queryingFilter = true;
        try {
            await this.localStateReady;
            while (this.isCurrent(scope) && ["matched", "unmatched"].includes(this.filter)) {
                if (this.match.isAuthPaused?.()) {
                    this.notifyAuthPausedIfNeeded();
                    break;
                }
                const cards = [...this.listCards.entries()].filter(([element]) => element.isConnected);
                const pending = cards
                    .filter(([, entry]) => !entry.started && entry.status === "unknown")
                    .map(([element]) => element);
                if (!pending.length) break;
                if (this.filterStatus) {
                    delete this.filterStatus.dataset.jhsAuthPaused;
                    this.filterStatus.textContent = `筛选 115: ${cards.length - pending.length}/${cards.length}`;
                }
                const prioritized = this.match.prioritizeDownloadedCards?.(pending, {
                    getCarNum: (/** @type {Element} */ card) => this.listCards.get(card)?.carNum,
                    downloadedCarNums: this.downloadedCarNums,
                    isDomDownloaded: isCardDomDownloaded,
                }) ?? pending;
                await mapLimit(prioritized.slice(0, FILTER_BATCH_SIZE), this.concurrency, (card) => this.matchCard(card, scope));
            }
        } finally {
            this.queryingFilter = false;
            this.syncFilterAuthStatus();
            if (this.lifecycleScope && scope !== this.lifecycleScope && this.isCurrent(this.lifecycleScope)) {
                void this.runFilterQueries(this.lifecycleScope);
            }
        }
    }

    /** @param {any[]} matches @param {string} carNum @param {HTMLElement} trigger @param {LifecycleScope} parent @param {() => void} [onComplete] */
    openRenamePreview(matches, carNum, trigger, parent, onComplete) {
        if (this.renameScope || parent.disposed || !this.isCurrent(this.lifecycleScope)) return;
        const scope = this.renameScope = new LifecycleScope("115-rename-preview");
        scope.addCleanup(() => { this.renameScope = null; });
        const release = parent.addCleanup(() => scope.dispose());
        scope.addCleanup(release);
        const options = this.getRenameOptions(trigger);
        const view = create115RenamePreview({ document: this.document, records: matches.map(match => ({ ...match, nextName: preview115Rename(match.name, carNum, options) })) });
        let running = false;
        scope.listen(view.submit, "click", async () => {
            if (running) return;
            const selected = view.entries.filter(entry => entry.checkbox.checked && !entry.checkbox.disabled);
            if (!selected.length) { view.progress.textContent = "请勾选需要重命名的文件"; return; }
            running = true;
            view.submit.disabled = true;
            for (const entry of view.entries) entry.checkbox.disabled = true;
            let succeeded = 0, failed = 0;
            try {
                for (const entry of selected) {
                    if (scope.disposed) break;
                    const { fileId } = entry.record;
                    if (this.activeFileRenames.has(fileId)) {
                        failed++;
                        entry.status.textContent = "该文件正在重命名，请稍后重试";
                        continue;
                    }
                    this.activeFileRenames.add(fileId);
                    entry.status.textContent = "处理中";
                    try {
                        await this.match.renameMatchWithSiblings(entry.record, entry.record.nextName, { scope });
                        if (scope.disposed) break;
                        entry.status.textContent = "成功";
                        entry.checkbox.dataset.done = "1";
                        succeeded++;
                        const original = matches.find(match => match.fileId === entry.record.fileId);
                        if (original) original.name = entry.record.nextName;
                        this.updateMatchedName(entry.record, entry.record.nextName);
                    } catch (error) {
                        if (scope.disposed) break;
                        failed++;
                        const authRequired = ["AUTH_REQUIRED", "LOGIN_REQUIRED", "SUBMISSION_ACCOUNT_CHANGED"].includes(/** @type {any} */ (error)?.code);
                        entry.status.textContent = authRequired ? "登录失效，请登录 115" : "网络或服务错误，请重试";
                        this.report("115 批量重命名失败", error);
                        if (authRequired) break;
                    } finally {
                        this.activeFileRenames.delete(fileId);
                    }
                }
            } finally {
                running = false;
                if (!scope.disposed) {
                    view.progress.textContent = `成功 ${succeeded} · 失败 ${failed} · 未开始 ${selected.length - succeeded - failed}`;
                    for (const entry of view.entries) entry.checkbox.disabled = !entry.eligible || entry.checkbox.dataset.done === "1";
                    view.sync();
                    if (succeeded > 0) onComplete?.();
                }
            }
        });
        scope.addCleanup(() => { if (trigger.isConnected) trigger.focus({ preventScroll: true }); });
        view.root.style.display = "none";
        this.document.body.append(view.root);
        try {
            openOwnedDialog(this.dialog, scope, {
                root: view.root,
                type: 1,
                title: `${carNum} 115 重命名预览`,
                content: this.ui.jquery(view.root),
                area: this.ui.getResponsiveArea(["70%", "76%"]),
                scrollbar: false,
                ui: { body: "scroll", canShadeClose: () => !running },
            });
        } catch (error) { scope.dispose(); this.report("115 重命名预览失败", error); }
    }

    /** @param {any} match @param {string} nextName */
    updateMatchedName(match, nextName) {
        for (const row of this.document.querySelectorAll("[data-jhs115-file-id]")) {
            if (row.getAttribute("data-jhs115-file-id") !== match.fileId) continue;
            const label = row.querySelector(".jhs-115-match-filename");
            if (!label) continue;
            if (row.classList.contains("jhs-115-chooser__row")) {
                label.textContent = nextName;
            } else {
                label.textContent = `${nextName}（${format115Size(match.size)}）${label.matches("a") ? "" : " · 不可播放"}`;
            }
        }
    }

    /** @param {any} match @param {string} carNum @param {LifecycleScope} scope */
    createRenameButton(match, carNum, scope) {
        const button = this.document.createElement("button");
        button.type = "button";
        button.className = "jhs-btn jhs-btn--ghost jhs-115-rename";
        button.textContent = "重命名";
        button.addEventListener("click", () => this.renameWithPreview(button, match, carNum, scope));
        return button;
    }

    /** @param {HTMLElement} trigger */
    getRenameOptions(trigger) {
        const template = this.settings.snapshot().oneOneFiveRenameTemplate;
        if (!template || template === "${code}${suffix}") return {};
        const fc2 = trigger.closest(".jhs-fc2-workspace");
        if (fc2) return {
            template,
            title: fc2.querySelector(".jhs-fc2-title .current-title")?.textContent ?? "",
            actors: [...fc2.querySelectorAll(".jhs-fc2-actor")].map(actor => actor.textContent).join(" "),
        };
        const movie = this.host.readMovieInfo?.();
        return { template, title: movie?.title, actors: [movie?.actress, movie?.actors].filter(Boolean).join(" ") };
    }

    /** @param {HTMLElement} trigger @param {any} match @param {string} carNum @param {LifecycleScope} scope */
    renameWithPreview(trigger, match, carNum, scope) {
        const nextName = preview115Rename(match.name, carNum, this.getRenameOptions(trigger));
        if (nextName === match.name) return void this.notifications.info("名称已规范，无需修改");
        if (scope.disposed || this.activeFileRenames.has(match.fileId)) return;
        const releaseButton = acquireButtonBusy(trigger);
        if (!releaseButton) return;
        this.activeFileRenames.add(match.fileId);
        const release = () => { this.activeFileRenames.delete(match.fileId); releaseButton(); };
        let running = false;
        let closeOwned = () => {};
        try {
            const id = this.dialog.confirm(`重命名此文件？<br>${escapeHtml(match.name)}<br>→ ${escapeHtml(nextName)}`, {
                confirmText: "重命名", cancelText: "取消", end: () => closeOwned(),
            }, async (/** @type {number} */ index) => {
                running = true;
                try {
                    this.dialog.close(index);
                    if (scope.disposed || !trigger.isConnected) return;
                    await this.offline.renameFile("one115", match.fileId, nextName, { scope, expectedAccountId: match.accountId });
                    this.match.clear();
                    if (!scope.disposed && trigger.isConnected) {
                        match.name = nextName;
                        this.updateMatchedName(match, nextName);
                        this.notifications.ok("已重命名");
                    }
                } catch (error) {
                    if (scope.disposed || !trigger.isConnected) return;
                    this.report("115 重命名失败", error);
                    this.notifications.error(["AUTH_REQUIRED", "LOGIN_REQUIRED"].includes(/** @type {any} */ (error)?.code) ? "115 登录失效，请重新登录" : "重命名失败，请重试");
                } finally { release(); }
            });
            closeOwned = scope.addCleanup(() => {
                if (!running) release();
                if (scope.disposed) this.dialog.close(id);
            });
        } catch (error) {
            release();
            this.report("115 重命名确认打开失败", error);
            this.notifications.error("无法打开重命名确认，请重试");
        }
    }

    /** @param {() => Promise<void>} retry */
    createRetryButton(retry) {
        const button = this.document.createElement("button");
        button.type = "button";
        button.className = "jhs-btn jhs-btn--ghost";
        button.textContent = "重试";
        button.addEventListener("click", () => { this.match.clear(); void retry().catch(error => this.report("115 匹配重试失败", error)); });
        return button;
    }

    /** @param {any} match */
    safePlayUrl(match) {
        return this.match.resolvePlayHref(match, { mode: this.readPlayerMode(), mobile: this.isMobile() });
    }

    /** @param {unknown} folderId */
    safeFolderUrl(folderId) {
        const cid = String(folderId ?? "").trim();
        if (!cid || typeof this.offline.getFolderUrl !== "function") return null;
        try {
            const url = new URL(this.offline.getFolderUrl("one115", cid));
            return ["http:", "https:"].includes(url.protocol) ? url.href : null;
        } catch { return null; }
    }

    safeIntegrationHomeUrl() {
        if (typeof this.offline?.getIntegrationHomeUrl !== "function") return null;
        try {
            const url = new URL(this.offline.getIntegrationHomeUrl("one115"));
            return ["http:", "https:"].includes(url.protocol) ? url.href : null;
        } catch {
            return null;
        }
    }

    readPlayerMode() {
        const mode = this.settings.snapshot().oneOneFivePlayerMode;
        return mode === "115master" || mode === "potplayer" ? mode : "official";
    }

    isMobile() {
        return isMobileMode(this.settings.snapshot().mobileMode, this.window);
    }

    readConcurrency() {
        return Math.max(1, Math.min(10, Number(this.settings.snapshot().oneOneFiveConcurrency ?? 4) || 4));
    }

    readCacheMinutes() {
        return Math.max(1, Number(this.settings.snapshot().oneOneFiveCacheMinutes ?? 60) || 60);
    }

    /** @param {LifecycleScope | null} scope */
    isCurrent(scope) { return !this.disposed && !this.scope.disposed && !scope?.disposed && this.lifecycleScope === scope; }

    /** @param {string} message @param {unknown} error */
    report(message, error) {
        const text = error instanceof Error ? error.message : String(error);
        this.diagnostics?.recordError?.({ source: "one-one-five-match", featureId: "one-one-five", contributionId: "external-bridge.115-match", message: `${message}: ${text}` });
        this.notifications.debug(message, error);
    }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        this.matchGeneration += 1;
        this.stopMatching();
    }
}
