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
import { isAbortError } from "../../core/jhs-error.js";
import { readCardNames, readListItem } from "../../core/list-item-reader.js";
import { parseBooleanSetting } from "../../core/feature-helpers.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { normalizeCarNum } from "../../core/movie-identity.js";
import { extract115BadgeMeta, templateUses115Variable } from "../../core/one-one-five-file-identity.js";
import { format115Size, normalize115Keyword, preview115Rename, rank115Candidates } from "./one-one-five-utils.js";
import { readOriginalCardTitle, resolveTitleZhThreeTier } from "./one-one-five-title-zh.js";

const POTPLAYER_CLIPBOARD_URI = "potplayer:///clipboard";
const FILTER_LABELS = Object.freeze({
    all: "全部",
    matched: "115 已有",
    unmatched: "115 未匹配",
    unknown: "待查/失败",
});
const FILTER_BATCH_SIZE = 24;
const DEFAULT_CONCURRENCY = 6;
const FLUSH_DEBOUNCE_MS = 30;
const SCROLL_WAKE_DEBOUNCE_MS = 100;

/** @param {unknown} value */
function cleanMovieTitle(value) {
    const text = String(value ?? "").trim();
    return !text || text === "无标题" ? "" : text;
}

/** @param {any} summary @param {boolean} hasSub */
function buildSummaryTooltip(summary, hasSub) {
    /** @type {string[]} */
    const lines = [];
    if (Number(summary?.count) > 1) lines.push(`共 ${summary.count} 个候选（点击加载详情）`);
    const allTags = [...(Array.isArray(summary?.tags) ? summary.tags : []), ...(hasSub ? ["字幕"] : [])];
    if (allTags.length) lines.push(`标签：${allTags.join(" / ")}`);
    lines.push("点击加载详情 · 右键打开 115 匹配管理窗");
    return lines.join("\n");
}

/** @param {Element} card */
function isCardDomDownloaded(card) {
    try {
        const raw = card.getAttribute("data-jhs-flags");
        return raw ? JSON.parse(raw).downloaded === true : false;
    } catch {
        return false;
    }
}

const CRITICAL_COVER_ERROR_CODES = new Set([
    "ABORTED",
    "AUTH_REQUIRED",
    "LOGIN_REQUIRED",
    "RATE_LIMITED",
    "SUBMISSION_ACCOUNT_CHANGED",
    "PAN115_ACCOUNT_MISMATCH",
    "LEADERSHIP_LOST",
]);

/** @param {unknown} raw @returns {string} */
function sanitizeCoverStatusDetail(raw) {
    return String(raw ?? "")
        .replace(/\b(?:https?|ftp|file|data|blob):\/\/[^\s"'<>]+/gi, "[URL]")
        .replace(/\b(?:data|blob):[^\s"'<>]+/gi, "[URL]")
        .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
        .replace(/\bBasic\s+[A-Za-z0-9+/=._~-]+/gi, "Basic [REDACTED]")
        .replace(/([?&])(cookie|cookies|token|access_token|refresh_token|pick_?code|sid|seid|uid|sig|signature|auth|password|passwd|pwd|secret|session(?:id)?)=([^&#\s"']+)/gi, "$1$2=[REDACTED]")
        .replace(/\s+/g, " ")
        .trim();
}

/** @param {unknown} warnings @returns {string} */
function formatCoverWarnings(warnings) {
    if (!Array.isArray(warnings) || !warnings.length) return "";
    const items = [...new Set(warnings.map(sanitizeCoverStatusDetail).filter(Boolean))];
    return items.slice(0, 2).join("；");
}

/** @param {unknown} error @returns {boolean} */
function isCriticalCoverError(error) {
    if (isAbortError(error)) return true;
    const record = /** @type {Record<string, any> | null} */ (error && typeof error === "object" ? error : null);
    const code = String(record?.code ?? "").trim().toUpperCase();
    if (CRITICAL_COVER_ERROR_CODES.has(code)) return true;
    return /115\s*账号已切换/.test(String(record?.message ?? ""));
}

/** @param {unknown} error @returns {string} */
function formatCoverErrorMessage(error) {
    if (isAbortError(error)) return "伴生封面上传已取消";
    const record = /** @type {Record<string, any> | null} */ (error && typeof error === "object" ? error : null);
    const code = String(record?.code ?? "").trim().toUpperCase();
    if (code === "ABORTED") return "伴生封面上传已取消";
    if (code === "SUBMISSION_ACCOUNT_CHANGED" || code === "PAN115_ACCOUNT_MISMATCH" || /115\s*账号已切换/.test(String(record?.message ?? ""))) {
        return "115 账号已切换，已中止封面上传，请重新匹配";
    }
    if (code === "AUTH_REQUIRED" || code === "LOGIN_REQUIRED") return "115 登录状态已失效，请重新登录后重试";
    if (code === "RATE_LIMITED") return "115 接口触发限流，已中止封面上传，请稍后重试";
    if (code === "LEADERSHIP_LOST") return "当前标签页已失去操作权，已中止封面上传";
    const detail = sanitizeCoverStatusDetail(error instanceof Error ? error.message : error);
    return detail ? `封面上传失败：${detail}` : "封面上传失败，请重试";
}

/** @param {unknown} rawUrl @param {string} baseHref @param {boolean} [upgradeThumb] @returns {string} */
function normalizeCoverUrl(rawUrl, baseHref, upgradeThumb = false) {
    const text = String(rawUrl ?? "").trim();
    if (!text || text.startsWith("#") || /^(?:data|blob|javascript|file):/i.test(text)) return "";
    try {
        const parsed = new URL(text, baseHref || undefined);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
        return upgradeThumb ? parsed.href.replace("/thumbs/", "/covers/") : parsed.href;
    } catch {
        return "";
    }
}

/** @param {any} match @returns {boolean} */
function isValidCoverTarget(match) {
    return Boolean(match?.fileId) && Boolean(String(match?.folderId ?? "").trim());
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
    /** @param {{document: Document, window: Window & typeof globalThis, route: string, host: any, offline: any, match?: any, offlineTasks?: any, state?: any, subtitleUpload?: any, settings: any, events: any, dialog: any, ui: any, notifications: any, clipboard?: any, translation?: any, scrape?: any, openSubtitle?: (payload: any) => Promise<any>, scope: LifecycleScope, diagnostics: any}} options */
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
        this.translation = options.translation ?? null;
        this.scrape = options.scrape ?? null;
        this.openSubtitle = options.openSubtitle;
        this.scope = options.scope;
        this.diagnostics = options.diagnostics;
        this.matchGeneration = 0;
        this.concurrency = DEFAULT_CONCURRENCY;
        this.cacheMinutes = 60;
        this.lifecycleScope = null;
        this.releaseMatchScope = null;
        this.observer = null;
        this.unsubscribeItems = null;
        this.flushTimer = null;
        this.flushTimerCleanup = null;
        this.scrollWakeTimer = null;
        this.scrollWakeCleanup = null;
        this.pendingCards = new Set();
        this.listQueue = new Set();
        this.inFlightCards = new Set();
        /** @type {Map<Element, boolean>} */ this.pendingSlotUpdates = new Map();
        /** @type {number | null} */ this.domFlushHandle = null;
        this.domFlushIsRaf = false;
        /** @type {Set<() => void>} */ this.queueWaiters = new Set();
        /** @type {Map<string, Promise<void>>} */ this.uploadedSubtitleInflight = new Map();
        /** @type {Map<Element, {carNum: string, status: string, result: any, started: boolean, mode?: string, summaryOnly?: boolean, summary?: any, allRetried?: boolean}>} */ this.listCards = new Map();
        /** @type {Map<Element, any>} */ this.detailSurfaces = new Map();
        this.filter = "all";
        /** @type {HTMLElement | null} */ this.filterStatus = null;
        this.queryingFilter = false;
        /** @type {Set<string>} */ this.uploadedSubtitleCarNums = new Set();
        this.uploadedSubtitleLoadedAccount = "";
        this.sessionSummaryAccountId = "";
        /** @type {any} */ this.offlineTasksState = null;
        /** @type {Set<string>} */ this.downloadedCarNums = new Set();
        this.downloadedLoaded = false;
        /** @type {LifecycleScope | null} */ this.renameScope = null;
        /** @type {LifecycleScope | null} */ this.chooserScope = null;
        /** @type {Set<string>} */ this.activeFileRenames = new Set();
        this.batchCoverRunning = false;
        this.recheckingAuth = false;
        this.transientNoticeShown = false;
        this.transientNoticeShownUntil = 0;
        /** @type {any} */ this.transientNoticeToast = null;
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
                return;
            }
            if (names?.includes("oneOneFiveSearchScope")) {
                void this.handleSearchScopeChanged().catch((error) => this.report("115 搜索范围更新失败", error));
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
        const inflightKey = resolvedAccount || "__default__";
        let inflight = this.uploadedSubtitleInflight.get(inflightKey);
        if (!inflight) {
            const sharedScope = this.lifecycleScope ?? this.scope;
            inflight = (async () => {
                try {
                    const next = await this.match.readUploadedSubtitleCarNums?.(this.subtitleUpload, { accountId: resolvedAccount, scope: sharedScope });
                    if (this.disposed || this.scope.disposed || !sharedScope || sharedScope.disposed || !(next instanceof Set)) return;
                    this.uploadedSubtitleCarNums = next;
                    if (resolvedAccount) this.uploadedSubtitleLoadedAccount = resolvedAccount;
                } catch (error) {
                    if (!this.disposed && !this.scope.disposed) this.report("读取字幕上传记录失败", error);
                } finally {
                    if (this.uploadedSubtitleInflight.get(inflightKey) === inflight) {
                        this.uploadedSubtitleInflight.delete(inflightKey);
                    }
                }
            })();
            this.uploadedSubtitleInflight.set(inflightKey, inflight);
        }
        await inflight;
        if (scope.disposed) return;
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
            if (entry.summaryOnly && entry.summary) {
                const normalizedCar = normalizeCarNum(entry.carNum);
                if (!hasExplicitFilter || (normalizedCar && targetCarNums.has(normalizedCar))) {
                    this.renderCardSlot(element, scope, entry);
                }
                continue;
            }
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

    /** @param {LifecycleScope} [scope] */
    notifyTransientPausedIfNeeded(scope = this.lifecycleScope ?? undefined) {
        const circuit = this.match.getTransientCircuitState?.();
        if (!circuit?.paused) return;
        this.syncFilterAuthStatus();
        const pausedUntil = Number(circuit.pausedUntil) || 0;
        if (this.transientNoticeShown && (!pausedUntil || this.transientNoticeShownUntil === pausedUntil)) return;
        this.transientNoticeShown = true;
        this.transientNoticeShownUntil = pausedUntil;
        const toast = this.notifications.info("115 请求受限或响应异常，已暂停自动匹配 30 秒", { duration: 10_000, close: true });
        this.transientNoticeToast = toast ?? null;
        const container = toast?.toastElement?.querySelector?.(".jhs-toast__content") ?? toast?.toastElement;
        if (!container) return;
        const resumeBtn = this.document.createElement("button");
        resumeBtn.type = "button";
        resumeBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
        resumeBtn.textContent = "恢复检查";
        resumeBtn.addEventListener("click", () => {
            if (scope && this.isCurrent(scope)) {
                void this.resumeAfterTransientPause(resumeBtn).catch((error) => this.report("115 恢复检查失败", error));
            } else {
                toast?.closeShow?.();
                void this.resumeAfterTransientPause(resumeBtn).catch((error) => this.report("115 恢复检查失败", error));
            }
        });
        container.append(resumeBtn);
    }

    syncFilterAuthStatus() {
        const statusEl = this.filterStatus;
        if (!statusEl) return;
        if (this.match.isAuthPaused?.()) {
            delete statusEl.dataset.jhsTransientPaused;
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
            return;
        }
        delete statusEl.dataset.jhsAuthPaused;
        if (this.match.isTransientPaused?.()) {
            if (statusEl.dataset.jhsTransientPaused === "true") return;
            statusEl.dataset.jhsTransientPaused = "true";
            const scope = this.lifecycleScope;
            const text = this.document.createTextNode("115 请求受限已冷却 ");
            const resumeBtn = this.document.createElement("button");
            resumeBtn.type = "button";
            resumeBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
            resumeBtn.textContent = "恢复检查";
            resumeBtn.addEventListener("click", () => {
                if (scope && this.isCurrent(scope)) {
                    void this.resumeAfterTransientPause(resumeBtn).catch((error) => this.report("115 恢复检查失败", error));
                }
            });
            statusEl.replaceChildren(text, resumeBtn);
            return;
        }
        delete statusEl.dataset.jhsTransientPaused;
        if (!this.queryingFilter) statusEl.replaceChildren();
    }

    /** @param {HTMLElement} [trigger] */
    async resumeAfterTransientPause(trigger) {
        const scope = this.lifecycleScope;
        if (!scope || !this.isCurrent(scope)) return;
        const release = trigger?.isConnected ? acquireButtonBusy(trigger) : null;
        if (trigger?.isConnected && !release) return;
        try {
            this.match.resetTransientCircuit?.();
            this.transientNoticeShown = false;
            this.transientNoticeShownUntil = 0;
            this.transientNoticeToast?.closeShow?.();
            this.transientNoticeToast = null;
            this.syncFilterAuthStatus();
            if (this.route === "detail") {
                await this.mountDetailMatching(scope, null, undefined, true);
                for (const ctx of [...this.detailSurfaces.values()]) {
                    if (ctx.surface && ctx.owner && !ctx.owner.disposed && this.isCurrent(scope)) {
                        await this.mountDetailMatching(scope, null, ctx.surface, true);
                    }
                }
                return;
            }
            for (const [element, entry] of this.listCards) {
                if (!element.isConnected || entry.summaryOnly || this.inFlightCards.has(element)) continue;
                if (!entry.started || entry.status === "unknown" || entry.status === "failed") {
                    entry.started = false;
                    entry.status = "unknown";
                    entry.result = null;
                    element.removeAttribute("data-jhs115-state");
                    this.listQueue.add(element);
                }
            }
            this.drainListQueue(scope);
            if (["matched", "unmatched"].includes(this.filter)) {
                void this.runFilterQueries(scope);
            }
        } finally {
            release?.();
        }
    }

    async handleSearchScopeChanged() {
        const scope = this.lifecycleScope;
        if (!scope || !this.isCurrent(scope) || this.route !== "list") return;
        if (this.readSearchScope() !== "all") return;
        if (this.match.isAuthPaused?.() || this.match.isTransientPaused?.()) return;
        let queued = 0;
        for (const [element, entry] of this.listCards) {
            if (!element.isConnected || this.inFlightCards.has(element)) continue;
            if (entry.mode === "video" && entry.status !== "matched" && !entry.allRetried) {
                entry.allRetried = true;
                entry.started = false;
                entry.summaryOnly = false;
                entry.summary = null;
                entry.mode = undefined;
                entry.status = "unknown";
                entry.result = null;
                element.removeAttribute("data-jhs115-state");
                this.listQueue.add(element);
                queued += 1;
            }
        }
        if (queued > 0) this.drainListQueue(scope);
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
                    for (const card of restCards) {
                        const entry = this.listCards.get(card);
                        if (entry) {
                            entry.started = false;
                            entry.status = "unknown";
                            entry.result = null;
                        }
                        card.removeAttribute("data-jhs115-state");
                        this.listQueue.add(card);
                    }
                    this.drainListQueue(scope);
                    await this.waitForCardsSettled(new Set(restCards), scope);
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
        this.scrollWakeCleanup?.();
        this.scrollWakeCleanup = null;
        this.scrollWakeTimer = null;
        if (this.domFlushHandle !== null && this.domFlushIsRaf) {
            this.window.cancelAnimationFrame?.(this.domFlushHandle);
        }
        this.domFlushHandle = null;
        this.domFlushIsRaf = false;
        this.pendingSlotUpdates.clear();
        this.pendingCards.clear();
        this.listQueue.clear();
        this.inFlightCards.clear();
        this.notifyQueueWaiters();
        this.uploadedSubtitleInflight.clear();
        this.listCards.clear();
        this.detailSurfaces.clear();
        this.filter = "all";
        this.filterStatus = null;
        this.queryingFilter = false;
        this.recheckingAuth = false;
        this.sessionSummaryAccountId = "";
        this.transientNoticeShown = false;
        this.transientNoticeShownUntil = 0;
        this.transientNoticeToast?.closeShow?.();
        this.transientNoticeToast = null;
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
            const safeContinuation = continuation?.mode === "video" ? null : continuation;
            const result = await this.match.matchMovie(movie, {
                scope: owner,
                ttlMs: cacheMinutes * 60_000,
                continuation: safeContinuation,
                force,
                videoOnly: false,
            });
            if (!current()) return;
            await this.refreshUploadedSubtitles(owner);
            if (!current()) return;
            this.renderDetailBlock({ block, label, result, carNum, scope, owner, surface });
        } catch (error) {
            if (!current()) return;
            this.syncDetailSubtitleButtons(false, surface);
            const authRequired = isAuthCircuitError(error);
            if (authRequired) this.notifyAuthPausedIfNeeded();
            else if (this.match.isTransientPaused?.() || /** @type {any} */ (error)?.transientPaused) {
                this.notifyTransientPausedIfNeeded(scope);
            }
            if (authRequired) {
                block.replaceChildren(label, this.document.createTextNode("匹配失败，请登录后重试 "));
                const login = this.document.createElement("a");
                login.className = "jhs-btn jhs-btn--ghost";
                login.href = this.offline.getIntegrationHomeUrl("one115");
                login.target = "_blank";
                login.rel = "noopener noreferrer";
                login.textContent = "去登录";
                block.append(login, this.createRetryButton(() => this.mountDetailMatching(scope, null, surface, true)));
            } else {
                const msg = (this.match.isTransientPaused?.() || /** @type {any} */ (error)?.transientPaused)
                    ? "匹配暂时受限，请稍后重试 "
                    : "匹配失败，请重试 ";
                block.replaceChildren(label, this.document.createTextNode(msg), this.createRetryButton(() => {
                    this.match.resetTransientCircuit?.();
                    return this.mountDetailMatching(scope, null, surface, true);
                }));
            }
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
        const movieMeta = this.collectMovieMeta(surface?.summary ?? block);
        const openChooser = () => {
            if (!current()) return;
            this.openChooserDialog({
                carNum,
                matches,
                trigger: manageBtn,
                parent: owner,
                movieMeta,
                sourceSurfaceKey: surfaceKey,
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

    /** Open UI-03 "115 匹配选择器" modal with full actions, path lookup, sibling rename/delete, and companion covers.
     * @param {{carNum: string, matches: any[], trigger: HTMLElement, parent: LifecycleScope, movieMeta?: {title: string, actors: string, coverUrl?: string, movieId?: string}, sourceCard?: Element, sourceSurfaceKey?: Element, onSyncMatches?: (nextMatches: any[]) => void}} options
     */
    openChooserDialog({ carNum, matches, trigger, parent, movieMeta, sourceCard, sourceSurfaceKey, onSyncMatches }) {
        if (this.chooserScope || parent.disposed || !this.isCurrent(this.lifecycleScope)) return;
        const chooserScope = this.chooserScope = new LifecycleScope("115-chooser");
        chooserScope.addCleanup(() => { this.chooserScope = null; });
        const release = parent.addCleanup(() => chooserScope.dispose());
        chooserScope.addCleanup(release);
        chooserScope.addCleanup(() => { if (trigger.isConnected) trigger.focus({ preventScroll: true }); });
        const resolvedMovieMeta = movieMeta ?? this.collectMovieMeta(sourceCard || trigger);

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

        const canUploadCover = typeof this.scrape?.uploadCompanionCover === "function";
        const canBatchUploadCover = canUploadCover && typeof this.scrape?.fetchPublicCoverBytes === "function";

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
            ...(canUploadCover ? {
                onUploadCover: async (/** @type {any} */ targetMatch, /** @type {HTMLElement} */ row, /** @type {HTMLElement} */ btn) => {
                    await this.runChooserSingleCover({
                        carNum,
                        match: targetMatch,
                        row,
                        trigger: btn,
                        chooserScope,
                        movieMeta: resolvedMovieMeta,
                        onStatus: (text) => view.setStatus(text),
                    });
                },
            } : {}),
            ...(canBatchUploadCover ? {
                onBatchUploadCover: async (/** @type {any[]} */ listMatches, /** @type {HTMLElement} */ btn) => {
                    await this.runChooserBatchCover({
                        carNum,
                        matches: listMatches,
                        trigger: btn,
                        chooserScope,
                        movieMeta: resolvedMovieMeta,
                        view,
                    });
                },
            } : {}),
            onLoadPaths: (folderIds) => this.match.resolveFolderPaths(folderIds, { scope: chooserScope }),
            onBatchRename: (listMatches, btn) => {
                if (this.batchCoverRunning) return;
                this.openRenamePreview(listMatches, carNum, btn, chooserScope, (renamedByFileId) => {
                    currentMatches = currentMatches.map((item) => {
                        const nextName = renamedByFileId?.get?.(String(item.fileId ?? ""));
                        return nextName ? { ...item, name: nextName } : item;
                    });
                    view.updateMatches(currentMatches);
                    onSyncMatches?.(currentMatches);
                    if (renamedByFileId?.size) {
                        for (const [fileId, nextName] of renamedByFileId) {
                            this.syncViewsForFileChange({ fileId, carNum, nextName, excludeCard: sourceCard, excludeSurfaceKey: sourceSurfaceKey });
                        }
                    }
                }, resolvedMovieMeta);
            },
            onRematch: async (btn) => {
                if (this.batchCoverRunning) return;
                const busy = acquireButtonBusy(btn);
                if (!busy) return;
                view.setStatus("正在强制重新匹配 115 文件…");
                try {
                    const next = await this.match.matchMovie({ carNum }, { scope: chooserScope, ttlMs: this.readCacheMinutes() * 60_000, force: true, videoOnly: false });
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
                        const authRequired = isAuthCircuitError(error);
                        view.setStatus(authRequired ? "重新匹配失败，请检查 115 登录状态后重试" : "重新匹配失败，请稍后重试");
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
                    movieMeta: resolvedMovieMeta,
                    onRenamed: (nextName, siblingCount, failedSiblings = []) => {
                        const targetId = String(targetMatch.fileId ?? "");
                        currentMatches = currentMatches.map((item) => String(item.fileId ?? "") === targetId ? { ...item, name: nextName } : item);
                        targetMatch.name = nextName;
                        view.updateMatches(currentMatches);
                        onSyncMatches?.(currentMatches);
                        this.updateMatchedName(targetMatch, nextName, { carNum, excludeCard: sourceCard, excludeSurfaceKey: sourceSurfaceKey });
                        if (failedSiblings.length > 0) {
                            this.notifications.error(`主文件已重命名为 ${nextName}，但 ${failedSiblings.length} 个同名字幕/封面改名失败`);
                        } else {
                            this.notifications.ok(siblingCount ? `已重命名，并同步改名 ${siblingCount} 个同名字幕/封面` : "已重命名");
                        }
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
                        const targetId = String(targetMatch.fileId ?? "");
                        currentMatches = currentMatches.filter(item => String(item.fileId ?? "") !== targetId);
                        onSyncMatches?.(currentMatches);
                        this.syncViewsForFileChange({ fileId: targetId, carNum, remove: true, excludeCard: sourceCard, excludeSurfaceKey: sourceSurfaceKey });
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
                ui: { size: "md", body: "table", canShadeClose: () => this.activeFileRenames.size === 0 && !this.batchCoverRunning },
                cancel: () => (this.batchCoverRunning ? false : undefined),
                success: (/** @type {any} */ layer, /** @type {number} */ id) => {
                    const rootEl = layer?.nodeType === 1 ? layer : layer?.[0];
                    rootEl?.classList?.add?.("jhs-115-chooser-dialog");
                    this.ui.setupEscClose?.(id, {
                        requestClose: () => {
                            if (this.batchCoverRunning || this.activeFileRenames.size > 0) return false;
                            closeChooser();
                            return true;
                        },
                    });
                },
            });
        } catch (error) {
            chooserScope.dispose();
            this.report("115 匹配选择器打开失败", error);
        }
    }

    /** @param {string} carNum @param {Iterable<any>} candidates @param {LifecycleScope} chooserScope */
    async refreshCoverFolderSubtitles(carNum, candidates, chooserScope) {
        /** @type {Set<string>} */
        const seenFolders = new Set();
        for (const sampleMatch of candidates) {
            if (chooserScope.disposed || chooserScope.signal?.aborted) break;
            const folderId = String(sampleMatch?.folderId ?? "").trim();
            if (folderId) {
                if (seenFolders.has(folderId)) continue;
                seenFolders.add(folderId);
            }
            try {
                const siblings = await this.match.findMatchSiblings(sampleMatch, { scope: chooserScope });
                if (!chooserScope.disposed && (siblings?.subtitles?.length ?? 0) > 0) {
                    this.match.recordCarSubtitleState?.(sampleMatch?.accountId || this.match.accountId || "", carNum, true);
                    this.refreshMatchedSubtitleViews({
                        accountId: sampleMatch?.accountId,
                        folderIds: folderId ? [folderId] : [],
                        carNums: [carNum],
                    });
                }
            } catch (refreshError) {
                if (!chooserScope.disposed) this.report("刷新伴生封面关联缓存失败", refreshError);
            }
        }
    }

    /** @param {{carNum: string, match: any, row: HTMLElement, trigger: HTMLElement, chooserScope: LifecycleScope, movieMeta?: {title: string, actors: string, coverUrl?: string, movieId?: string, titleZh?: string, listItem?: Element, fc2Root?: Element}, onStatus?: (text: string) => void}} options */
    async runChooserSingleCover({ carNum, match, row, trigger, chooserScope, movieMeta, onStatus }) {
        if (
            typeof this.scrape?.uploadCompanionCover !== "function"
            || chooserScope.disposed
            || this.batchCoverRunning
            || !isValidCoverTarget(match)
            || this.activeFileRenames.has(match.fileId)
        ) return;
        const fileId = match.fileId;
        this.activeFileRenames.add(fileId);
        this.setChooserRowBusy(row, true);
        onStatus?.("正在抓取并上传伴生封面…");
        const movieId = String(movieMeta?.movieId ?? "").trim();
        try {
            const result = await this.scrape.uploadCompanionCover(match, {
                carNum,
                meta: movieMeta ?? {},
                ...(movieId ? { movieRef: { carNum, movieId } } : {}),
                accountId: String(match?.accountId || this.match.accountId || ""),
                portrait: false,
                conflictMode: "overwrite",
                scope: chooserScope,
            });
            if (chooserScope.disposed) return;
            const warnText = formatCoverWarnings(result?.warnings);
            const filename = String(result?.filename || "伴生封面");
            if (result?.status === "uploaded" || result?.status === "skipped-identical") {
                await this.refreshCoverFolderSubtitles(carNum, [match], chooserScope);
                if (chooserScope.disposed) return;
                if (result.status === "uploaded") {
                    const suffix = warnText ? `（警告：${warnText}）` : "";
                    onStatus?.(`伴生封面已上传：${filename}${suffix}`);
                    this.notifications.ok(`已上传伴生封面 ${filename}`);
                } else {
                    onStatus?.(`伴生封面已是最新，无需重复上传：${filename}`);
                    this.notifications.info(`伴生封面已存在且内容一致：${filename}`);
                }
                return;
            }
            const reason = warnText || (result?.status === "skipped-exists" ? "同名封面已存在" : "未找到可用公共封面");
            onStatus?.(`已跳过伴生封面 ${filename}：${reason}`);
            this.notifications.info(reason);
        } catch (error) {
            if (chooserScope.disposed) return;
            const message = formatCoverErrorMessage(error);
            onStatus?.(message);
            this.notifications.error(message);
            this.report("115 伴生封面上传失败", error);
        } finally {
            this.activeFileRenames.delete(fileId);
            this.setChooserRowBusy(row, false);
        }
    }

    /** @param {{carNum: string, matches: any[], trigger: HTMLElement, chooserScope: LifecycleScope, movieMeta?: {title: string, actors: string, coverUrl?: string, movieId?: string, titleZh?: string, listItem?: Element, fc2Root?: Element}, view: {setStatus: (text: string) => void, setBatchCoverBusy: (busy: boolean) => void}}} options */
    async runChooserBatchCover({ carNum, matches, chooserScope, movieMeta, view }) {
        if (
            typeof this.scrape?.fetchPublicCoverBytes !== "function"
            || typeof this.scrape?.uploadCompanionCover !== "function"
            || chooserScope.disposed
            || this.batchCoverRunning
        ) return;
        const targets = matches.filter(isValidCoverTarget);
        if (!targets.length) {
            view.setStatus("当前没有可上传伴生封面的匹配文件");
            return;
        }
        if (this.activeFileRenames.size > 0) {
            view.setStatus("当前有文件操作进行中，请稍后再试");
            return;
        }

        this.batchCoverRunning = true;
        view.setBatchCoverBusy(true);
        const movieId = String(movieMeta?.movieId ?? "").trim();
        const movieRef = movieId ? { carNum, movieId } : undefined;
        /** @type {string[]} */
        const warnings = [];
        let uploadedCount = 0;
        let skippedCount = 0;
        let failedCount = 0;
        let abortedMessage = "";
        /** @type {Map<string, any>} */
        const refreshCandidates = new Map();

        try {
            view.setStatus("正在拉取公共封面…");
            /** @type {any} */
            let fetched;
            try {
                fetched = await this.scrape.fetchPublicCoverBytes({
                    carNum,
                    meta: movieMeta ?? {},
                    ...(movieRef ? { movieRef } : {}),
                    scope: chooserScope,
                });
            } catch (error) {
                if (!chooserScope.disposed) {
                    const message = isCriticalCoverError(error)
                        ? formatCoverErrorMessage(error)
                        : `拉取公共封面失败：${sanitizeCoverStatusDetail(error instanceof Error ? error.message : error) || "请重试"}`;
                    view.setStatus(message);
                    this.notifications.error(message);
                    this.report("115 批量封面拉取失败", error);
                }
                return;
            }
            if (chooserScope.disposed || chooserScope.signal?.aborted) return;

            if (Array.isArray(fetched?.warnings) && fetched.warnings.length) {
                warnings.push(...fetched.warnings);
            }
            if (!(Number(fetched?.bytes?.byteLength) > 0) || !fetched?.mimeType) {
                const warnText = formatCoverWarnings(warnings);
                const message = warnText ? `未获取到可用公共封面，已停止上传：${warnText}` : "未获取到可用公共封面，已停止上传";
                view.setStatus(message);
                this.notifications.info("未获取到可用公共封面");
                return;
            }

            const preloadedCover = {
                bytes: fetched.bytes,
                mimeType: fetched.mimeType,
                code: fetched.code || carNum,
            };
            const effectiveMeta = fetched.meta && typeof fetched.meta === "object" ? fetched.meta : (movieMeta ?? {});

            for (const target of targets) {
                if (chooserScope.disposed || chooserScope.signal?.aborted) {
                    abortedMessage = "批量封面上传已取消";
                    break;
                }
                const fileId = target.fileId;
                if (this.activeFileRenames.has(fileId)) {
                    failedCount += 1;
                    warnings.push("存在并发文件操作，已跳过");
                    continue;
                }
                this.activeFileRenames.add(fileId);
                try {
                    const result = await this.scrape.uploadCompanionCover(target, {
                        carNum,
                        meta: effectiveMeta,
                        ...(movieRef ? { movieRef } : {}),
                        accountId: String(target?.accountId || this.match.accountId || ""),
                        preloadedCover,
                        portrait: false,
                        conflictMode: "overwrite",
                        scope: chooserScope,
                    });
                    if (chooserScope.disposed) break;
                    if (Array.isArray(result?.warnings) && result.warnings.length) {
                        warnings.push(...result.warnings);
                    }
                    if (result?.status === "uploaded" || result?.status === "skipped-identical") {
                        if (result.status === "uploaded") uploadedCount += 1;
                        else skippedCount += 1;
                        const folderId = String(target.folderId ?? "").trim();
                        if (folderId && !refreshCandidates.has(folderId)) refreshCandidates.set(folderId, target);
                    } else {
                        skippedCount += 1;
                    }
                } catch (error) {
                    if (chooserScope.disposed) break;
                    if (isCriticalCoverError(error)) {
                        abortedMessage = formatCoverErrorMessage(error);
                        this.report("115 批量封面上传中止", error);
                        break;
                    }
                    failedCount += 1;
                    warnings.push(sanitizeCoverStatusDetail(error instanceof Error ? error.message : error) || "上传失败");
                    this.report("115 批量封面单项上传失败", error);
                } finally {
                    this.activeFileRenames.delete(fileId);
                }
            }

            if (!chooserScope.disposed && !chooserScope.signal?.aborted && refreshCandidates.size > 0) {
                await this.refreshCoverFolderSubtitles(carNum, refreshCandidates.values(), chooserScope);
            }

            if (chooserScope.disposed) return;
            const warnText = formatCoverWarnings(warnings);
            const warnSuffix = warnText ? `（${warnText}）` : "";
            if (abortedMessage) {
                const message = `${abortedMessage}（已完成：上传 ${uploadedCount} · 跳过 ${skippedCount} · 失败 ${failedCount}）`;
                view.setStatus(message);
                this.notifications.error(abortedMessage);
                return;
            }
            const summary = `批量封面完成：上传 ${uploadedCount} · 跳过 ${skippedCount} · 失败 ${failedCount}${warnSuffix}`;
            view.setStatus(summary);
            if (uploadedCount > 0) this.notifications.ok(summary);
            else this.notifications.info(summary);
        } finally {
            this.batchCoverRunning = false;
            if (!chooserScope.disposed) view.setBatchCoverBusy(false);
        }
    }

    /** @param {{carNum: string, match: any, row: HTMLElement, trigger: HTMLElement, chooserScope: LifecycleScope, movieMeta?: {title: string, actors: string, titleZh?: string, listItem?: Element, fc2Root?: Element}, onRenamed: (nextName: string, siblingCount: number, failedSiblings?: any[]) => void}} options */
    async runChooserSingleRename({ carNum, match, row, trigger, chooserScope, movieMeta, onRenamed }) {
        if (chooserScope.disposed || this.batchCoverRunning || this.activeFileRenames.has(match.fileId)) return;
        const releaseBusy = acquireButtonBusy(trigger);
        if (!releaseBusy) return;
        const fileId = match.fileId;
        let lockHeld = true;
        const releaseFileLock = () => {
            if (!lockHeld) return;
            lockHeld = false;
            this.activeFileRenames.delete(fileId);
        };
        this.activeFileRenames.add(fileId);
        /** @type {{subtitles?: any[], covers?: any[], all: any[]}} */
        let siblings = { subtitles: [], covers: [], all: [] };
        let siblingsLoaded = false;
        let renameOptions = {};
        const siblingsPromise = this.match.findMatchSiblings(match, { scope: chooserScope });
        const optionsPromise = this.resolveRenameOptions(trigger, { carNum, movieMeta, scope: chooserScope });
        try {
            siblings = await siblingsPromise;
            siblingsLoaded = true;
            if (!chooserScope.disposed && (siblings.subtitles?.length ?? 0) > 0) {
                this.match.recordCarSubtitleState?.(match?.accountId || this.match.accountId || "", carNum, true);
                this.refreshMatchedSubtitleViews({
                    accountId: match?.accountId,
                    folderIds: match?.folderId ? [match.folderId] : [],
                    carNums: [carNum],
                });
            }
        } catch (error) {
            if (chooserScope.disposed) {
                await optionsPromise;
                releaseFileLock();
                releaseBusy();
                return;
            }
            this.report("读取同目录关联文件失败", error);
        } finally {
            renameOptions = await optionsPromise;
            releaseBusy();
        }
        if (chooserScope.disposed) {
            releaseFileLock();
            return;
        }

        const suggestedName = preview115Rename(match.name, carNum, renameOptions);
        const subScope = new LifecycleScope("115-chooser-rename");
        const releaseParent = chooserScope.addCleanup(() => subScope.dispose());
        subScope.addCleanup(releaseParent);
        subScope.addCleanup(() => { if (trigger.isConnected) trigger.focus({ preventScroll: true }); });
        let subId = /** @type {number | null} */ (null);
        let closing = false;
        let executing = false;
        subScope.addCleanup(() => {
            if (!executing) releaseFileLock();
        });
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
                if (chooserScope.disposed || executing) return;
                if (this.batchCoverRunning) {
                    this.notifications.info("正在上传批量封面，请稍后再试");
                    return;
                }
                if (!nextName || nextName === match.name) {
                    closeSub();
                    if (nextName === match.name) this.notifications.info("名称未变化");
                    return;
                }
                executing = true;
                closeSub();
                this.setChooserRowBusy(row, true);
                try {
                    let latestSiblings = siblings;
                    let latestLoaded = siblingsLoaded;
                    if (!latestLoaded) {
                        try {
                            latestSiblings = await this.match.findMatchSiblings(match, { scope: chooserScope });
                            latestLoaded = true;
                        } catch (refreshError) {
                            if (chooserScope.disposed) return;
                            this.report("确认改名前刷新同目录关联文件失败", refreshError);
                        }
                    }
                    const result = await this.match.renameMatchWithSiblings(match, nextName, {
                        scope: chooserScope,
                        ...(latestLoaded ? { siblings: latestSiblings.all } : {}),
                    });
                    if (!chooserScope.disposed) {
                        onRenamed(result.nextName, result.renamedSiblings.length, result.failedSiblings || []);
                    }
                } catch (error) {
                    if (!chooserScope.disposed) {
                        this.report("115 重命名失败", error);
                        const authRequired = ["AUTH_REQUIRED", "LOGIN_REQUIRED", "SUBMISSION_ACCOUNT_CHANGED"].includes(/** @type {any} */ (error)?.code);
                        this.notifications.error(authRequired ? "115 登录状态已变化，请重新匹配" : "重命名失败，请重试");
                    }
                } finally {
                    executing = false;
                    releaseFileLock();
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
                    canShadeClose: () => !executing,
                },
                cancel: () => {
                    if (executing) return false;
                    closeSub();
                    return false;
                },
            });
        } catch (error) {
            subScope.dispose();
            releaseFileLock();
            this.report("打开重命名弹窗失败", error);
        }
    }

    /** @param {{carNum?: string, match: any, row: HTMLElement, trigger: HTMLElement, chooserScope: LifecycleScope, onDeleted: (deletedSiblingsCount: number) => void}} options */
    async runChooserSingleDelete({ carNum = "", match, row, trigger, chooserScope, onDeleted }) {
        if (chooserScope.disposed || this.batchCoverRunning || this.activeFileRenames.has(match.fileId)) return;
        const releaseBusy = acquireButtonBusy(trigger);
        if (!releaseBusy) return;
        const fileId = match.fileId;
        let lockHeld = true;
        const releaseFileLock = () => {
            if (!lockHeld) return;
            lockHeld = false;
            this.activeFileRenames.delete(fileId);
        };
        this.activeFileRenames.add(fileId);
        /** @type {{subtitles?: any[], covers?: any[], all: any[]}} */
        let siblings = { subtitles: [], covers: [], all: [] };
        let siblingsLoaded = false;
        try {
            siblings = await this.match.findMatchSiblings(match, { scope: chooserScope });
            siblingsLoaded = true;
            if (!chooserScope.disposed && (siblings.subtitles?.length ?? 0) > 0) {
                this.match.recordCarSubtitleState?.(match?.accountId || this.match.accountId || "", carNum, true);
                this.refreshMatchedSubtitleViews({
                    accountId: match?.accountId,
                    folderIds: match?.folderId ? [match.folderId] : [],
                    carNums: carNum ? [carNum] : [],
                });
            }
        } catch (error) {
            if (chooserScope.disposed) {
                releaseFileLock();
                releaseBusy();
                return;
            }
            this.report("检查同目录关联文件失败", error);
        } finally {
            releaseBusy();
        }
        if (chooserScope.disposed) {
            releaseFileLock();
            return;
        }

        const subScope = new LifecycleScope("115-chooser-delete");
        const releaseParent = chooserScope.addCleanup(() => subScope.dispose());
        subScope.addCleanup(releaseParent);
        subScope.addCleanup(() => { if (trigger.isConnected) trigger.focus({ preventScroll: true }); });
        let subId = /** @type {number | null} */ (null);
        let executing = false;
        subScope.addCleanup(() => {
            if (!executing) releaseFileLock();
        });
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
                if (chooserScope.disposed || executing) return;
                if (this.batchCoverRunning) {
                    this.notifications.info("正在上传批量封面，请稍后再试");
                    return;
                }
                executing = true;
                closeSub();
                this.setChooserRowBusy(row, true);
                try {
                    let siblingIds = siblings.all.map((/** @type {any} */ item) => String(item.fileId));
                    if (deleteSiblings && !siblingsLoaded) {
                        try {
                            const latestSiblings = await this.match.findMatchSiblings(match, { scope: chooserScope });
                            siblingIds = latestSiblings.all.map((/** @type {any} */ item) => String(item.fileId));
                        } catch (refreshError) {
                            if (chooserScope.disposed) return;
                            this.report("确认删除前刷新同目录关联文件失败", refreshError);
                        }
                    }
                    const result = await this.match.deleteMatchWithSiblings(match, {
                        deleteSiblings,
                        siblingIds,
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
                    executing = false;
                    releaseFileLock();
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
            releaseFileLock();
            this.report("打开删除确认窗失败", error);
        }
    }

    /** @param {HTMLElement} row @param {boolean} busy */
    setChooserRowBusy(row, busy) {
        if (busy) row.setAttribute("aria-busy", "true");
        else row.removeAttribute("aria-busy");
        const keepActionDisabled = !busy && this.batchCoverRunning;
        const fileId = row.getAttribute("data-jhs115-file-id") || "";
        const folderId = row.getAttribute("data-jhs115-folder-id") || "";
        for (const button of row.querySelectorAll("button")) {
            const btn = /** @type {HTMLButtonElement} */ (button);
            if (busy) {
                btn.disabled = true;
            } else if (btn.classList.contains("jhs-115-chooser__cover")) {
                btn.disabled = keepActionDisabled || !fileId || !folderId;
            } else if (btn.classList.contains("jhs-115-chooser__rename") || btn.classList.contains("jhs-115-chooser__delete")) {
                btn.disabled = keepActionDisabled || !fileId;
            } else if (btn.classList.contains("jhs-115-chooser__folder")) {
                btn.disabled = !folderId;
            } else {
                btn.disabled = false;
            }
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
    async resolveSessionSummaryAccount(scope) {
        const direct = String(this.match.accountId || "").trim();
        if (direct) return direct;
        if (typeof this.match.readSessionBadgeSummary !== "function") return "";
        const storeState = this.match.readSessionStoreState?.();
        const accountIds = storeState?.accounts ? Object.keys(storeState.accounts) : [];
        if (!accountIds.length || typeof this.match.resolveReadOnlyAccount !== "function") return "";
        try {
            const resolved = await this.match.resolveReadOnlyAccount({ scope, recordTransient: true });
            return String(resolved?.accountId || this.match.accountId || "").trim();
        } catch (error) {
            if (isAuthCircuitError(error)) {
                this.notifyAuthPausedIfNeeded();
                this.syncFilterAuthStatus();
            } else if (this.match.isTransientPaused?.()) {
                this.notifyTransientPausedIfNeeded(scope);
                this.syncFilterAuthStatus();
            }
            return "";
        }
    }

    /** @param {LifecycleScope} scope */
    watchFilterHost(scope) {
        const findHost = () => {
            if (this.document.documentElement.classList.contains("jhs-fab-mounted")) {
                return this.document.querySelector(".jhs-mobile-filter-menu")
                    || this.document.querySelector(".jhs-quick-filter__menu")
                    || this.document.querySelector("#jhs-quick-filter");
            }
            return this.document.querySelector(".jhs-quick-filter__menu")
                || this.document.querySelector("#jhs-quick-filter")
                || this.document.querySelector(".jhs-quick-filter");
        };
        const isOwnUiMutation = (/** @type {MutationRecord[]} */ records) => records.some(record =>
            [...record.addedNodes, ...record.removedNodes].some(node =>
                node.nodeType === 1 && !/** @type {Element} */ (node).matches(".jhs-115-filter,.jhs-card-match-slot,.jhs-115-badge,[data-jhs-115-slot-item],[data-jhs-115-sub-badge]")));

        const attachNarrowObserver = (/** @type {Element} */ host) => {
            const target = host.closest("#jhs-quick-filter,.jhs-quick-filter,.jhs-mobile-filter-menu") || host;
            observeDocumentElements(scope, /** @type {HTMLElement} */ (target), () => {
                if (this.isCurrent(scope)) this.mountFilter(scope);
            }, isOwnUiMutation);
        };

        const existingHost = findHost();
        if (existingHost) {
            attachNarrowObserver(existingHost);
            return;
        }

        const MutationObs = this.window.MutationObserver || globalThis.MutationObserver;
        if (typeof MutationObs !== "function") return;
        const bodyObserver = new MutationObs((records) => {
            if (!this.isCurrent(scope)) {
                bodyObserver.disconnect();
                return;
            }
            if (!isOwnUiMutation(records)) return;
            const host = findHost();
            if (!host) return;
            bodyObserver.disconnect();
            this.mountFilter(scope);
            attachNarrowObserver(host);
        });
        bodyObserver.observe(this.document.body, { childList: true, subtree: true });
        scope.ownObserver(bodyObserver);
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
        this.mountFilter(scope);
        this.watchFilterHost(scope);
        const onWake = () => this.scheduleScrollWake(scope);
        scope.listen(this.window, "scroll", onWake, { passive: true });
        scope.listen(this.window, "resize", onWake, { passive: true });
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
            this.scrollWakeCleanup?.();
            this.scrollWakeCleanup = null;
            this.scrollWakeTimer = null;
            this.pendingCards.clear();
            this.listQueue.clear();
        });
        const directAccount = String(this.match.accountId || "").trim();
        const storeAccounts = !directAccount ? Object.keys(this.match.readSessionStoreState?.()?.accounts || {}) : [];
        if (directAccount) {
            this.sessionSummaryAccountId = directAccount;
        } else if (storeAccounts.length > 0) {
            this.sessionSummaryAccountId = await this.resolveSessionSummaryAccount(scope);
            if (!this.isCurrent(scope)) return;
        }
        this.registerCards([...root.querySelectorAll(".item")]);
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
        const scope = this.lifecycleScope;
        const accountId = String(this.match.accountId || this.sessionSummaryAccountId || "").trim();
        const searchScope = this.readSearchScope();
        let visibilityChanged = false;
        for (const card of cards) {
            if (!(card instanceof this.window.HTMLElement)) continue;
            if (this.host.isMovieListItem?.(card) === false) continue;
            let carNum = "";
            try { carNum = String(readListItem(card, this.ui.jquery)?.carNum || ""); } catch { continue; }
            if (!carNum) continue;
            this.ensureCardSlot(card);
            let entry = this.listCards.get(card);
            if (!entry) {
                entry = { carNum, status: "unknown", result: null, started: false };
                this.listCards.set(card, entry);
            }
            const listCard = /** @type {HTMLElement} */ (card);
            if (scope && accountId && !entry.started && typeof this.match.readSessionBadgeSummary === "function") {
                const summary = this.match.readSessionBadgeSummary(carNum, { accountId });
                const allowVideoSummaryUpgrade = searchScope === "all" && summary?.mode === "video" && summary?.status === "unmatched";
                if (summary && !allowVideoSummaryUpgrade) {
                    entry.started = true;
                    entry.summaryOnly = true;
                    entry.summary = summary;
                    entry.mode = summary.mode === "video" ? "video" : "all";
                    entry.status = summary.status === "matched" ? "matched" : "unmatched";
                    entry.result = null;
                    listCard.setAttribute("data-jhs115-state", "matched");
                    listCard.dataset.jhs115Observed = "true";
                    this.renderCardSlot(card, scope, entry);
                    if (this.applyFilter(card, { dispatchEvent: false })) visibilityChanged = true;
                    if (entry.status === "unmatched" && !this.offlineTasksState) {
                        void this.localStateReady?.then(() => {
                            if (this.isCurrent(scope) && entry.summaryOnly && entry.status === "unmatched" && card.isConnected && this.match.hasActiveOfflineTask?.(this.offlineTasksState, carNum)) {
                                this.renderCardSlot(card, scope, entry);
                            }
                        });
                    }
                    continue;
                }
            }
            if (this.applyFilter(card, { dispatchEvent: false })) visibilityChanged = true;
            if (listCard.dataset.jhs115Observed === "true" || listCard.dataset.jhs115State === "matched") continue;
            listCard.dataset.jhs115Observed = "true";
            this.observer?.observe(card);
        }
        if (visibilityChanged) this.dispatchVisibilityChanged();
    }

    /** @param {Element} element */
    isElementInViewport(element) {
        if (!element?.isConnected || typeof element.getBoundingClientRect !== "function") return false;
        if (element.hasAttribute?.("data-jhs-115-filtered")) return false;
        const rect = element.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0 && rect.top === 0 && rect.bottom === 0 && rect.left === 0 && rect.right === 0) {
            return true;
        }
        const viewHeight = this.window.innerHeight || this.document.documentElement?.clientHeight || 0;
        const viewWidth = this.window.innerWidth || this.document.documentElement?.clientWidth || 0;
        if (viewHeight <= 0 || viewWidth <= 0) return true;
        return rect.bottom > 0 && rect.top < viewHeight && rect.right > 0 && rect.left < viewWidth;
    }

    /** @param {Element} card */
    isCardDownloaded(card) {
        const carNum = normalizeCarNum(this.listCards.get(card)?.carNum);
        return Boolean((carNum && this.downloadedCarNums.has(carNum)) || isCardDomDownloaded(card));
    }

    /** @param {readonly Element[]} cards */
    prioritizeCards(cards) {
        /** @type {Element[]} */ const visibleDown = [];
        /** @type {Element[]} */ const visibleNormal = [];
        /** @type {Element[]} */ const offscreenDown = [];
        /** @type {Element[]} */ const offscreenNormal = [];
        for (const card of cards) {
            if (!card.isConnected) continue;
            const inView = this.isElementInViewport(card);
            const isDown = this.isCardDownloaded(card);
            if (inView) (isDown ? visibleDown : visibleNormal).push(card);
            else (isDown ? offscreenDown : offscreenNormal).push(card);
        }
        return [...visibleDown, ...visibleNormal, ...offscreenDown, ...offscreenNormal];
    }

    pickNextQueuedCard() {
        /** @type {Element | null} */
        let bestCard = null;
        let bestRank = 5;
        for (const card of [...this.listQueue]) {
            if (!card.isConnected) {
                this.listQueue.delete(card);
                continue;
            }
            if (this.inFlightCards.has(card)) continue;
            const inView = this.isElementInViewport(card);
            const isDown = this.isCardDownloaded(card);
            const rank = inView ? (isDown ? 1 : 2) : (isDown ? 3 : 4);
            if (rank < bestRank) {
                bestRank = rank;
                bestCard = card;
                if (rank === 1) break;
            }
        }
        return bestCard;
    }

    notifyQueueWaiters() {
        for (const wake of [...this.queueWaiters]) wake();
    }

    /** @param {Set<Element>} targetCards @param {LifecycleScope} scope */
    waitForCardsSettled(targetCards, scope) {
        const isSettled = () => {
            if (!this.isCurrent(scope)) return true;
            if (this.match.isAuthPaused?.() || this.match.isTransientPaused?.()) return true;
            for (const card of targetCards) {
                if (this.listQueue.has(card) || this.inFlightCards.has(card)) return false;
            }
            return true;
        };
        if (isSettled()) return Promise.resolve();
        return new Promise(/** @param {(value?: void) => void} resolve */ (resolve) => {
            const check = () => {
                if (!isSettled()) return;
                this.queueWaiters.delete(check);
                resolve();
            };
            this.queueWaiters.add(check);
        });
    }

    /** @param {LifecycleScope} scope */
    scheduleScrollWake(scope) {
        if (this.scrollWakeTimer || !this.isCurrent(scope)) return;
        this.scrollWakeTimer = setTimeout(() => {
            this.scrollWakeTimer = null;
            this.scrollWakeCleanup?.();
            this.scrollWakeCleanup = null;
            if (!this.isCurrent(scope)) return;
            if (this.match.isAuthPaused?.() || this.match.isTransientPaused?.()) return;
            for (const [card, entry] of this.listCards) {
                if (!card.isConnected || entry.started || entry.summaryOnly || this.inFlightCards.has(card) || this.listQueue.has(card)) continue;
                if (this.isElementInViewport(card)) {
                    this.observer?.unobserve?.(card);
                    this.listQueue.add(card);
                }
            }
            if (this.listQueue.size > 0) void this.drainListQueue(scope);
        }, SCROLL_WAKE_DEBOUNCE_MS);
        this.scrollWakeCleanup = scope.ownTimeout(this.scrollWakeTimer);
    }

    /** @param {LifecycleScope} scope */
    scheduleFlush(scope) {
        if (this.flushTimer || !this.isCurrent(scope)) return;
        this.flushTimer = setTimeout(() => {
            this.flushTimer = null;
            this.flushTimerCleanup?.();
            this.flushTimerCleanup = null;
            const pending = [...this.pendingCards];
            this.pendingCards.clear();
            if (!pending.length || !this.isCurrent(scope)) return;
            for (const card of pending) {
                if (card.isConnected) this.listQueue.add(card);
            }
            void this.drainListQueue(scope).catch((error) => this.report("115 列表批量匹配失败", error));
        }, FLUSH_DEBOUNCE_MS);
        this.flushTimerCleanup = scope.ownTimeout(this.flushTimer);
    }

    /** @param {LifecycleScope} scope */
    async drainListQueue(scope) {
        if (!this.isCurrent(scope) || this.drainingQueue) return;
        this.drainingQueue = true;
        try {
            await this.localStateReady;
            while (this.isCurrent(scope) && this.inFlightCards.size < this.concurrency && this.listQueue.size > 0) {
                if (this.match.isAuthPaused?.()) {
                    for (const card of [...this.listQueue]) {
                        if (card.isConnected) this.markCardAuthPaused(card, scope);
                    }
                    this.listQueue.clear();
                    this.notifyAuthPausedIfNeeded();
                    this.syncFilterAuthStatus();
                    this.notifyQueueWaiters();
                    break;
                }
                if (this.match.isTransientPaused?.()) {
                    this.notifyTransientPausedIfNeeded(scope);
                    this.syncFilterAuthStatus();
                    this.notifyQueueWaiters();
                    break;
                }
                const nextCard = this.pickNextQueuedCard();
                if (!nextCard) break;
                this.listQueue.delete(nextCard);
                const entry = this.listCards.get(nextCard);
                if (!nextCard.isConnected || !entry || (entry.started && entry.status !== "unknown") || entry.summaryOnly) continue;
                this.inFlightCards.add(nextCard);
                void this.matchCard(nextCard, scope, false, null, undefined, { batchDom: true })
                    .finally(() => {
                        this.inFlightCards.delete(nextCard);
                        this.notifyQueueWaiters();
                        if (this.isCurrent(scope)) void this.drainListQueue(scope);
                    });
            }
        } finally {
            this.drainingQueue = false;
        }
    }

    /** @param {Element} element @param {LifecycleScope} scope @param {boolean} [renderSlot] */
    queueSlotUpdate(element, scope, renderSlot = true) {
        const prev = this.pendingSlotUpdates.get(element);
        this.pendingSlotUpdates.set(element, Boolean(prev || renderSlot));
        if (this.domFlushHandle !== null) return;
        const flush = () => {
            this.domFlushHandle = null;
            this.domFlushIsRaf = false;
            if (!this.isCurrent(scope)) {
                this.pendingSlotUpdates.clear();
                return;
            }
            const updates = [...this.pendingSlotUpdates.entries()];
            this.pendingSlotUpdates.clear();
            let visibilityChanged = false;
            for (const [card, shouldRender] of updates) {
                if (!card.isConnected) continue;
                const entry = this.listCards.get(card);
                if (!entry) continue;
                if (shouldRender) this.renderCardSlot(card, scope, entry);
                if (this.applyFilter(card, { dispatchEvent: false })) visibilityChanged = true;
            }
            if (visibilityChanged) this.dispatchVisibilityChanged();
        };
        if (typeof this.window.requestAnimationFrame === "function") {
            this.domFlushIsRaf = true;
            this.domFlushHandle = this.window.requestAnimationFrame(flush);
        } else {
            this.domFlushIsRaf = false;
            this.domFlushHandle = 0;
            queueMicrotask(flush);
        }
    }

    dispatchVisibilityChanged() {
        this.document.dispatchEvent(new this.window.Event("jhs-card-visibility-changed"));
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

    /** @param {Element} element @param {LifecycleScope} scope @param {boolean} [force] @param {any} [continuation] @param {HTMLElement} [trigger] @param {{batchDom?: boolean}} [options] */
    async matchCard(element, scope, force = false, continuation = null, trigger, options = {}) {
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
        if (!force && this.match.isTransientPaused?.()) {
            this.listQueue.add(element);
            this.notifyTransientPausedIfNeeded(scope);
            this.syncFilterAuthStatus();
            return;
        }
        entry.started = true;
        const restoreFocus = trigger === this.document.activeElement;
        const release = trigger && acquireButtonBusy(trigger);
        if (trigger && !release) return;
        const batchDom = Boolean(options?.batchDom && !trigger);
        const isContinue = Boolean(continuation);
        const safeContinuation = continuation?.mode === "video" ? null : continuation;
        const videoOnly = !isContinue && this.route === "list" && this.readSearchScope() === "list-video-detail-all";
        try {
            element.setAttribute("data-jhs115-state", "pending");
            await this.localStateReady;
            const result = await this.match.matchMovie({ carNum }, {
                scope,
                ttlMs: this.cacheMinutes * 60_000,
                force,
                continuation: safeContinuation,
                videoOnly,
            });
            if (!this.isCurrent(scope) || !element.isConnected) return;
            await this.refreshUploadedSubtitles(scope);
            if (!this.isCurrent(scope) || !element.isConnected) return;
            entry.result = result;
            entry.summaryOnly = false;
            entry.summary = null;
            entry.mode = videoOnly ? "video" : "all";
            entry.status = result.matches.length ? "matched" : result.complete ? "unmatched" : "incomplete";
            element.setAttribute("data-jhs115-state", "matched");
            if (batchDom) {
                this.queueSlotUpdate(element, scope, true);
            } else {
                this.renderCardSlot(element, scope, entry);
                this.applyFilter(element);
            }
        } catch (error) {
            if (!this.isCurrent(scope) || !element.isConnected) return;
            if (isAuthCircuitError(error)) {
                this.markCardAuthPaused(element, scope, entry);
                this.notifyAuthPausedIfNeeded();
                this.syncFilterAuthStatus();
            } else if (/** @type {any} */ (error)?.transientPaused === true) {
                entry.started = false;
                entry.status = "unknown";
                entry.result = null;
                element.removeAttribute("data-jhs115-state");
                this.listQueue.add(element);
                this.notifyTransientPausedIfNeeded(scope);
                this.syncFilterAuthStatus();
            } else {
                entry.status = "failed";
                entry.result = null;
                element.setAttribute("data-jhs115-state", "failed");
                if (batchDom) {
                    this.queueSlotUpdate(element, scope, true);
                } else {
                    this.renderCardSlot(element, scope, entry);
                    this.applyFilter(element);
                }
                if (this.match.isTransientPaused?.()) {
                    this.notifyTransientPausedIfNeeded(scope);
                    this.syncFilterAuthStatus();
                }
            }
            this.report("115 单卡匹配失败", error);
        } finally {
            release?.();
            if (restoreFocus && this.isCurrent(scope) && this.document.activeElement === this.document.body) {
                /** @type {HTMLButtonElement | null} */ (element.querySelector(".jhs-card-match-slot [data-jhs-115-slot-item]"))?.focus({ preventScroll: true });
            }
        }
    }

    /** Hydrate a sessionStorage summary-only list card on user interaction (click or contextmenu) and continue the action.
     * @param {Element} element @param {LifecycleScope} scope @param {any} entry @param {HTMLElement} trigger @param {"click" | "contextmenu"} action
     */
    async handleSummaryBadgeAction(element, scope, entry, trigger, action) {
        if (!this.isCurrent(scope) || !element.isConnected) return;
        const releaseBusy = acquireButtonBusy(trigger);
        if (!releaseBusy) return;
        let nextResult = null;
        try {
            nextResult = await this.match.matchMovie({ carNum: entry.carNum }, {
                scope,
                ttlMs: this.cacheMinutes * 60_000,
                videoOnly: false,
            });
            if (!this.isCurrent(scope) || !element.isConnected) return;
            await this.refreshUploadedSubtitles(scope);
            if (!this.isCurrent(scope) || !element.isConnected) return;
            entry.result = nextResult;
            entry.summaryOnly = false;
            entry.summary = null;
            entry.mode = "all";
            entry.status = nextResult.matches.length ? "matched" : nextResult.complete ? "unmatched" : "incomplete";
            element.setAttribute("data-jhs115-state", "matched");
            this.renderCardSlot(element, scope, entry);
            this.applyFilter(element);
        } catch (error) {
            if (!this.isCurrent(scope) || !element.isConnected) return;
            if (isAuthCircuitError(error)) {
                this.markCardAuthPaused(element, scope, entry);
                this.notifyAuthPausedIfNeeded();
                this.syncFilterAuthStatus();
            } else if (/** @type {any} */ (error)?.transientPaused || this.match.isTransientPaused?.()) {
                this.notifyTransientPausedIfNeeded(scope);
                this.syncFilterAuthStatus();
            } else {
                this.notifications.error("115 匹配详情加载失败，请重试");
            }
            this.report("115 摘要卡按需补拉失败", error);
            return;
        } finally {
            releaseBusy();
        }
        if (!this.isCurrent(scope) || !element.isConnected || !nextResult) return;
        const freshMatches = nextResult.matches || [];
        if (!freshMatches.length) {
            this.notifications.info("115 文件列表已变化，当前暂无匹配");
            return;
        }
        const freshBadge = /** @type {HTMLElement} */ (element.querySelector(".jhs-card-match-slot .jhs-115-badge") || trigger);
        if (action === "click" && freshMatches.length === 1) {
            const mode = this.readPlayerMode();
            const playable = (mode === "potplayer" && !this.isMobile()) || Boolean(this.safePlayUrl(freshMatches[0]));
            if (playable) {
                void this.openPlayback(freshMatches[0], { mode, trigger: freshBadge });
                return;
            }
        }
        this.openChooserDialog({
            carNum: entry.carNum,
            matches: freshMatches,
            trigger: freshBadge,
            parent: scope,
            movieMeta: this.collectMovieMeta(element),
            sourceCard: element,
            onSyncMatches: (synced) => {
                if (!this.isCurrent(scope) || !element.isConnected) return;
                entry.result = { ...(entry.result || { complete: true, continuation: null }), matches: synced };
                entry.status = synced.length ? "matched" : "unmatched";
                this.renderCardSlot(element, scope, entry);
                this.applyFilter(element);
            },
        });
    }

    /** Render Q21 / UI-04 list slot: blank when unmatched, soft offline badge when downloading, compact neutral badge when matched.
     * @param {Element} element @param {LifecycleScope} scope @param {{carNum: string, status: string, result: any, summaryOnly?: boolean, summary?: any}} entry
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
        if (entry.summaryOnly && entry.summary) {
            const summary = entry.summary;
            if (summary.status !== "matched") {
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
                return;
            }
            const normalizedCar = normalizeCarNum(carNum);
            const hasSub = Boolean(
                summary.hasHardSub
                || summary.hasExtSub
                || (normalizedCar && this.uploadedSubtitleCarNums.has(normalizedCar))
                || this.match.hasSessionExternalSubtitle?.([], carNum),
            );
            const badge = this.document.createElement("button");
            badge.type = "button";
            badge.className = "jhs-115-badge";
            badge.setAttribute("data-jhs-115-slot-item", "true");
            badge.setAttribute("data-jhs-115-status", "matched");
            badge.title = buildSummaryTooltip(summary, hasSub);

            const label = this.document.createElement("span");
            label.className = "jhs-115-badge__label";
            label.textContent = Number(summary.count) > 1 ? `${PRODUCT_NAMES.one115} ×${summary.count}` : PRODUCT_NAMES.one115;
            badge.append(label);

            const visibleTags = (Array.isArray(summary.tags) ? summary.tags : []).slice(0, 3);
            visibleTags.forEach((/** @type {string} */ tag, /** @type {number} */ index) => {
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
            badge.addEventListener("click", (/** @type {MouseEvent} */ event) => {
                event.preventDefault();
                event.stopPropagation();
                void this.handleSummaryBadgeAction(element, scope, entry, badge, "click");
            });
            badge.addEventListener("contextmenu", (/** @type {MouseEvent} */ event) => {
                event.preventDefault();
                event.stopPropagation();
                void this.handleSummaryBadgeAction(element, scope, entry, badge, "contextmenu");
            });
            slot.append(badge);
            if (hadFocusInSlot && this.document.activeElement === this.document.body) {
                badge.focus({ preventScroll: true });
            }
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
                movieMeta: this.collectMovieMeta(element),
                sourceCard: element,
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

    /** @param {Element} element @param {{dispatchEvent?: boolean}} [options] */
    applyFilter(element, options = {}) {
        const entry = this.listCards.get(element);
        if (!entry) return false;
        let filtered = false;
        if (this.filter === "matched") filtered = entry.status !== "matched";
        else if (this.filter === "unmatched") filtered = entry.status !== "unmatched";
        else if (this.filter === "unknown") filtered = entry.status === "matched" || entry.status === "unmatched";
        if (element.hasAttribute("data-jhs-115-filtered") === filtered) return false;
        element.toggleAttribute("data-jhs-115-filtered", filtered);
        if (options.dispatchEvent !== false) this.dispatchVisibilityChanged();
        return true;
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
                let visibilityChanged = false;
                for (const card of this.listCards.keys()) {
                    if (this.applyFilter(card, { dispatchEvent: false })) visibilityChanged = true;
                }
                if (visibilityChanged) this.dispatchVisibilityChanged();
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
                if (this.match.isTransientPaused?.()) {
                    this.notifyTransientPausedIfNeeded(scope);
                    break;
                }
                const cards = [...this.listCards.entries()].filter(([element]) => element.isConnected);
                const pending = cards
                    .filter(([element, entry]) => !entry.started && entry.status === "unknown" && !this.inFlightCards.has(element))
                    .map(([element]) => element);
                if (!pending.length) {
                    const active = cards.filter(([element]) => this.inFlightCards.has(element) || this.listQueue.has(element)).map(([element]) => element);
                    if (!active.length) break;
                    await this.waitForCardsSettled(new Set(active), scope);
                    continue;
                }
                if (this.filterStatus) {
                    delete this.filterStatus.dataset.jhsAuthPaused;
                    delete this.filterStatus.dataset.jhsTransientPaused;
                    this.filterStatus.textContent = `筛选 115: ${cards.length - pending.length}/${cards.length}`;
                }
                const batch = this.prioritizeCards(pending).slice(0, FILTER_BATCH_SIZE);
                const batchSet = new Set(batch);
                for (const card of batch) this.listQueue.add(card);
                void this.drainListQueue(scope);
                await this.waitForCardsSettled(batchSet, scope);
            }
        } finally {
            this.queryingFilter = false;
            this.syncFilterAuthStatus();
            if (this.lifecycleScope && scope !== this.lifecycleScope && this.isCurrent(this.lifecycleScope)) {
                void this.runFilterQueries(this.lifecycleScope);
            }
        }
    }

    /** @param {any[]} matches @param {string} carNum @param {HTMLElement} trigger @param {LifecycleScope} parent @param {(renamedByFileId?: Map<string, string>) => void} [onComplete] @param {{title: string, actors: string, titleZh?: string, listItem?: Element, fc2Root?: Element}} [movieMeta] */
    openRenamePreview(matches, carNum, trigger, parent, onComplete, movieMeta) {
        if (this.renameScope || parent.disposed || !this.isCurrent(this.lifecycleScope)) return;
        const template = this.settings.snapshot().oneOneFiveRenameTemplate;
        if (!templateUses115Variable(template, "titlezh")) {
            const scope = this.renameScope = new LifecycleScope("115-rename-preview");
            scope.addCleanup(() => { this.renameScope = null; });
            const release = parent.addCleanup(() => scope.dispose());
            scope.addCleanup(release);
            this.renderRenamePreviewDialog(matches, carNum, trigger, scope, this.getRenameOptions(trigger, movieMeta), onComplete);
            return;
        }
        const releaseBusy = trigger ? acquireButtonBusy(trigger) : () => {};
        if (trigger && !releaseBusy) return;
        const scope = this.renameScope = new LifecycleScope("115-rename-preview");
        scope.addCleanup(() => { this.renameScope = null; });
        const release = parent.addCleanup(() => scope.dispose());
        scope.addCleanup(release);
        void (async () => {
            /** @type {Record<string, any>} */
            let options = {};
            try {
                options = await this.resolveRenameOptions(trigger, { carNum, movieMeta, scope });
            } finally {
                releaseBusy?.();
            }
            if (scope.disposed || parent.disposed || !this.isCurrent(this.lifecycleScope)) {
                scope.dispose();
                return;
            }
            this.renderRenamePreviewDialog(matches, carNum, trigger, scope, options, onComplete);
        })();
    }

    /** @param {any[]} matches @param {string} carNum @param {HTMLElement} trigger @param {LifecycleScope} scope @param {Record<string, any>} options @param {(renamedByFileId?: Map<string, string>) => void} [onComplete] */
    renderRenamePreviewDialog(matches, carNum, trigger, scope, options, onComplete) {
        const view = create115RenamePreview({ document: this.document, records: matches.map(match => ({ ...match, nextName: preview115Rename(match.name, carNum, options) })) });
        let running = false;
        /** @type {Map<string, string>} */
        const renamedByFileId = new Map();
        scope.listen(view.submit, "click", async () => {
            if (running || view.hasConflict?.()) return;
            const selected = view.entries.filter(entry => entry.checkbox.checked && !entry.checkbox.disabled);
            if (!selected.length) { view.progress.textContent = "请勾选需要重命名的文件"; return; }
            running = true;
            view.submit.disabled = true;
            for (const entry of view.entries) entry.checkbox.disabled = true;
            let succeeded = 0, failed = 0, partialFailed = 0;
            try {
                for (const entry of selected) {
                    if (scope.disposed) break;
                    const { fileId } = entry.record;
                    if (this.activeFileRenames.has(fileId)) {
                        failed++;
                        entry.checkbox.dataset.settled = "1";
                        entry.status.classList.add("is-danger");
                        entry.status.textContent = "该文件正在重命名，请稍后重试";
                        continue;
                    }
                    this.activeFileRenames.add(fileId);
                    entry.status.classList.remove("is-danger", "is-warning");
                    entry.status.textContent = "处理中";
                    try {
                        const renameResult = await this.match.renameMatchWithSiblings(entry.record, entry.record.nextName, { scope });
                        if (scope.disposed) break;
                        const nextName = renameResult?.nextName || entry.record.nextName;
                        const failedSiblings = renameResult?.failedSiblings || [];
                        entry.checkbox.dataset.done = "1";
                        entry.checkbox.dataset.settled = "1";
                        if (failedSiblings.length > 0) {
                            partialFailed++;
                            entry.row?.classList?.add("is-partial-error");
                            entry.status.classList.add("is-warning");
                            entry.status.textContent = `主文件已改名，${failedSiblings.length} 个关联字幕/封面失败`;
                        } else {
                            entry.status.textContent = "成功";
                        }
                        succeeded++;
                        renamedByFileId.set(String(fileId), nextName);
                        const original = matches.find(match => match.fileId === entry.record.fileId);
                        if (original) original.name = nextName;
                        this.updateMatchedName(entry.record, nextName, { carNum });
                    } catch (error) {
                        if (scope.disposed) break;
                        failed++;
                        entry.checkbox.dataset.settled = "1";
                        entry.status.classList.add("is-danger");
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
                    const partialSuffix = partialFailed > 0 ? `（含 ${partialFailed} 项关联失败）` : "";
                    delete view.progress.dataset.conflictHint;
                    view.progress.textContent = `成功 ${succeeded}${partialSuffix} · 失败 ${failed} · 未开始 ${selected.length - succeeded - failed}`;
                    for (const entry of view.entries) entry.checkbox.disabled = !entry.eligible || entry.checkbox.dataset.done === "1";
                    view.sync();
                    if (succeeded > 0) onComplete?.(renamedByFileId);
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
                cancel: () => (running ? false : undefined),
            });
        } catch (error) { scope.dispose(); this.report("115 重命名预览失败", error); }
    }

    /** @param {any} match @param {string} nextName @param {{carNum?: string, excludeCard?: Element, excludeSurfaceKey?: Element}} [options] */
    updateMatchedName(match, nextName, options = {}) {
        const targetFileId = String(match?.fileId ?? "");
        for (const row of this.document.querySelectorAll("[data-jhs115-file-id]")) {
            if (row.getAttribute("data-jhs115-file-id") !== targetFileId) continue;
            const label = row.querySelector(".jhs-115-match-filename");
            if (!label) continue;
            if (row.classList.contains("jhs-115-chooser__row")) {
                label.textContent = nextName;
            } else {
                label.textContent = `${nextName}（${format115Size(match.size)}）${label.matches("a") ? "" : " · 不可播放"}`;
            }
        }
        this.syncViewsForFileChange({
            fileId: targetFileId,
            carNum: options.carNum || match?.carNum || "",
            nextName,
            excludeCard: options.excludeCard,
            excludeSurfaceKey: options.excludeSurfaceKey,
        });
    }

    /** @param {{fileId?: string, carNum?: string, nextName?: string, remove?: boolean, excludeCard?: Element, excludeSurfaceKey?: Element}} options */
    syncViewsForFileChange({ fileId = "", carNum = "", nextName = "", remove = false, excludeCard, excludeSurfaceKey }) {
        const scope = this.lifecycleScope;
        const normalizedCar = normalizeCarNum(carNum);
        if (scope && this.isCurrent(scope)) {
            for (const [element, entry] of this.listCards) {
                if (element === excludeCard || !element.isConnected || entry.summaryOnly || !entry.result?.matches?.length) continue;
                const sameCar = normalizedCar && normalizeCarNum(entry.carNum) === normalizedCar;
                const hasFile = fileId && entry.result.matches.some((/** @type {any} */ item) => String(item?.fileId ?? "") === fileId);
                if (!sameCar && !hasFile) continue;
                const nextMatches = remove
                    ? rank115Candidates(entry.result.matches.filter((/** @type {any} */ item) => String(item?.fileId ?? "") !== fileId))
                    : rank115Candidates(entry.result.matches.map((/** @type {any} */ item) => String(item?.fileId ?? "") === fileId ? { ...item, name: nextName } : item));
                entry.result = { ...entry.result, matches: nextMatches };
                entry.status = nextMatches.length ? "matched" : entry.result.complete ? "unmatched" : "incomplete";
                this.renderCardSlot(element, scope, entry);
                this.applyFilter(element);
            }
        }
        for (const [surfaceKey, ctx] of [...this.detailSurfaces]) {
            if (surfaceKey === excludeSurfaceKey) continue;
            if (!ctx?.block?.isConnected || ctx.owner?.disposed || !this.isCurrent(ctx.scope)) {
                this.detailSurfaces.delete(surfaceKey);
                continue;
            }
            const matches = ctx.result?.matches || [];
            const sameCar = normalizedCar && normalizeCarNum(ctx.carNum) === normalizedCar;
            const hasFile = fileId && matches.some((/** @type {any} */ item) => String(item?.fileId ?? "") === fileId);
            if (!sameCar && !hasFile) continue;
            const nextMatches = remove
                ? rank115Candidates(matches.filter((/** @type {any} */ item) => String(item?.fileId ?? "") !== fileId))
                : rank115Candidates(matches.map((/** @type {any} */ item) => String(item?.fileId ?? "") === fileId ? { ...item, name: nextName } : item));
            this.renderDetailBlock({ ...ctx, result: { ...ctx.result, matches: nextMatches } });
        }
    }

    /** @param {any} match @param {string} carNum @param {LifecycleScope} scope @param {{title: string, actors: string}} [movieMeta] */
    createRenameButton(match, carNum, scope, movieMeta) {
        const button = this.document.createElement("button");
        button.type = "button";
        button.className = "jhs-btn jhs-btn--ghost jhs-115-rename";
        button.textContent = "重命名";
        button.addEventListener("click", () => this.renameWithPreview(button, match, carNum, scope, movieMeta));
        return button;
    }

    /** @param {Element | null | undefined} source */
    collectMovieMeta(source) {
        const baseHref = String(this.window?.location?.href ?? "");
        const fc2 = source?.closest?.(".jhs-fc2-workspace");
        if (fc2) {
            const rawTitle = fc2.querySelector(".jhs-fc2-title .current-title")?.textContent
                ?? fc2.querySelector(".jhs-fc2-title strong")?.textContent;
            const img = fc2.querySelector('[data-jhs-role="main-preview"] img');
            const rawCover = img?.getAttribute("src") || img?.getAttribute("data-original") || img?.getAttribute("data-src") || "";
            const ref = this.host.readMovieRef?.();
            const movieId = String(fc2.getAttribute("data-movie-id") || ref?.movieId || "").trim();
            return {
                title: cleanMovieTitle(rawTitle),
                actors: [...fc2.querySelectorAll(".jhs-fc2-actor")].map(actor => String(actor.textContent ?? "").trim()).filter(Boolean).join(" "),
                coverUrl: normalizeCoverUrl(rawCover, baseHref),
                movieId,
                fc2Root: fc2,
            };
        }
        const card = source?.closest?.(".item");
        if (card) {
            let fallbackTitle = "";
            try { fallbackTitle = readListItem(card, this.ui.jquery)?.title ?? ""; } catch { fallbackTitle = ""; }
            const img = card.querySelector(".cover img");
            const rawCover = img?.getAttribute("data-original") || img?.getAttribute("data-src") || img?.getAttribute("src") || "";
            const movieId = String(card.getAttribute("data-movie-id") || "").trim();
            return {
                title: cleanMovieTitle(readOriginalCardTitle(card, fallbackTitle)),
                actors: readCardNames(card),
                coverUrl: normalizeCoverUrl(rawCover, baseHref, true),
                movieId,
                listItem: card,
            };
        }
        if (this.route === "list") return { title: "", actors: "", coverUrl: "", movieId: "" };
        const movie = this.host.readMovieInfo?.();
        const ref = this.host.readMovieRef?.();
        return {
            title: cleanMovieTitle(movie?.title),
            actors: [movie?.actress, movie?.actors].filter(Boolean).join(" "),
            coverUrl: normalizeCoverUrl(movie?.coverUrl, baseHref),
            movieId: String(movie?.movieId ?? ref?.movieId ?? "").trim(),
        };
    }

    /** @param {HTMLElement} trigger @param {{title?: string, actors?: string, titleZh?: string, titlezh?: string, listItem?: Element, fc2Root?: Element}} [movieMeta] */
    getRenameOptions(trigger, movieMeta) {
        const template = this.settings.snapshot().oneOneFiveRenameTemplate;
        if (!template || template === "${code}${suffix}") return {};
        const meta = movieMeta
            ? {
                title: cleanMovieTitle(movieMeta.title),
                actors: String(movieMeta.actors ?? "").trim(),
                titleZh: cleanMovieTitle(movieMeta.titleZh ?? movieMeta.titlezh),
            }
            : { ...this.collectMovieMeta(trigger), titleZh: "" };
        return {
            template,
            title: meta.title,
            actors: meta.actors,
            ...(meta.titleZh ? { titleZh: meta.titleZh } : {}),
        };
    }

    /** @param {HTMLElement | null | undefined} trigger @param {{carNum?: string, movieMeta?: {title?: string, actors?: string, titleZh?: string, titlezh?: string, listItem?: Element, fc2Root?: Element}, scope?: LifecycleScope, timeoutMs?: number}} [options] */
    async resolveRenameOptions(trigger, options = {}) {
        const template = this.settings.snapshot().oneOneFiveRenameTemplate;
        if (!template || template === "${code}${suffix}") return {};
        const domMeta = trigger ? this.collectMovieMeta(trigger) : null;
        const baseMeta = options.movieMeta
            ? {
                title: cleanMovieTitle(options.movieMeta.title),
                actors: String(options.movieMeta.actors ?? "").trim(),
                titleZh: cleanMovieTitle(options.movieMeta.titleZh ?? options.movieMeta.titlezh),
                listItem: options.movieMeta.listItem ?? domMeta?.listItem,
                fc2Root: options.movieMeta.fc2Root ?? domMeta?.fc2Root,
            }
            : (domMeta ?? { title: "", actors: "" });
        if (!templateUses115Variable(template, "titlezh")) {
            return { template, title: baseMeta.title, actors: baseMeta.actors };
        }
        let titleZh = cleanMovieTitle(/** @type {any} */ (baseMeta).titleZh);
        if (!titleZh) {
            const resolved = await resolveTitleZhThreeTier({
                templates: template,
                title: baseMeta.title,
                carNum: options.carNum ?? "",
                document: this.document,
                trigger,
                listItem: /** @type {any} */ (baseMeta).listItem,
                fc2Root: /** @type {any} */ (baseMeta).fc2Root,
                translation: this.translation,
                scope: options.scope ?? this.lifecycleScope ?? this.scope,
                timeoutMs: options.timeoutMs ?? 5000,
                onError: (error) => this.notifications?.debug?.("115 重命名标题翻译失败", error),
            });
            titleZh = cleanMovieTitle(resolved.titleZh);
        }
        return {
            template,
            title: baseMeta.title,
            actors: baseMeta.actors,
            ...(titleZh ? { titleZh } : {}),
        };
    }

    /** @param {HTMLElement} trigger @param {any} match @param {string} carNum @param {LifecycleScope} scope @param {{title?: string, actors?: string, titleZh?: string, listItem?: Element, fc2Root?: Element}} [movieMeta] */
    renameWithPreview(trigger, match, carNum, scope, movieMeta) {
        const template = this.settings.snapshot().oneOneFiveRenameTemplate;
        if (!templateUses115Variable(template, "titlezh")) {
            this.openRenameWithPreviewDialog(trigger, match, carNum, scope, this.getRenameOptions(trigger, movieMeta));
            return;
        }
        if (scope.disposed || this.activeFileRenames.has(match.fileId)) return;
        const releasePrepBusy = acquireButtonBusy(trigger);
        if (!releasePrepBusy) return;
        void (async () => {
            /** @type {Record<string, any>} */
            let options = {};
            try {
                options = await this.resolveRenameOptions(trigger, { carNum, movieMeta, scope });
            } finally {
                releasePrepBusy();
            }
            if (scope.disposed || !trigger.isConnected || this.activeFileRenames.has(match.fileId)) return;
            this.openRenameWithPreviewDialog(trigger, match, carNum, scope, options);
        })();
    }

    /** @param {HTMLElement} trigger @param {any} match @param {string} carNum @param {LifecycleScope} scope @param {Record<string, any>} options */
    openRenameWithPreviewDialog(trigger, match, carNum, scope, options) {
        const nextName = preview115Rename(match.name, carNum, options);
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
                    const patched = match?.accountId && match?.fileId
                        ? this.match.patchCachedMatch?.(match.accountId, match.fileId, (/** @type {any} */ item) => ({ ...item, name: nextName }))
                        : 0;
                    if (!patched) this.match.invalidateMovies?.([carNum]);
                    if (!scope.disposed && trigger.isConnected) {
                        match.name = nextName;
                        this.updateMatchedName(match, nextName, { carNum });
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

    readSearchScope() {
        return this.settings.snapshot().oneOneFiveSearchScope === "all" ? "all" : "list-video-detail-all";
    }

    isMobile() {
        return isMobileMode(this.settings.snapshot().mobileMode, this.window);
    }

    readConcurrency() {
        return Math.max(1, Math.min(10, Number(this.settings.snapshot().oneOneFiveConcurrency ?? DEFAULT_CONCURRENCY) || DEFAULT_CONCURRENCY));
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
