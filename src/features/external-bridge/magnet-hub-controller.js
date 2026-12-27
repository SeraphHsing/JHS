// @ts-check

import { escapeHtml } from "../../core/constants.js";
import { openOwnedDialog } from "../../core/dialog-shell.js";
import { parseBooleanSetting } from "../../core/feature-helpers.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { canonicalSubmissionResource, normalizeMagnetKey } from "../../core/magnet-model.js";
import { calcMagnetScore } from "../../core/magnet-quality.js";
import { createMovieContext, normalizeMovieContext } from "../../core/movie-context.js";
import { renderStateView } from "../../core/ui-primitives.js";
import { classifyWhatsLinkError } from "../../core/whatslink-protocol.js";
import { MagnetService } from "../../services/magnet-service.js";
import { MagnetSourceRegistry, applyMagnetRules, parseNativeMagnets } from "../../services/magnet-source-registry.js";
import { BUILT_IN_NATIVE_MAGNET_SOURCES, ResourceSettingsService } from "../../services/resource-settings-service.js";
import { MagnetWorkspace } from "../../ui/detail/magnet-workspace.js";
import {
    createWhatsLinkActionButton,
    createWhatsLinkPreviewController,
} from "../../ui/detail/whatslink-preview-dialog.js";

/** @typedef {any} JQueryHandle */
/** @typedef {{ id: string, name: string, enabled?: boolean, applicable?: boolean, priority?: number, baseUrl?: string, [key: string]: any }} MagnetSource */
/** @typedef {{ title: string, magnet: string, size?: string | number, date?: string, seeders?: number, tags?: string[], customTagWeight?: number, filterPenalty?: number, hidden?: boolean, _score?: any, [key: string]: any }} MagnetResult */
/** @typedef {{ id: string, name: string, enabled?: boolean, searchUrlTemplate: string, targetUrlTemplate: string, parserType?: string, [key: string]: any }} CustomSource */
/** @typedef {{ movieContext?: import("../../core/movie-context.js").MovieContext, keyword?: string, nativeItems?: Record<string, any>[], nativeRows?: Record<string, any>[], root?: JQueryHandle | Element | Document, initialEngineId?: string, requireExternal?: boolean, excludeNative?: boolean, isActive?: () => boolean, scope?: LifecycleScope }} MagnetHubOptions */
/** @typedef {{ movieContext?: Record<string, any> | null, movieMeta?: Record<string, any> | null, carNum?: string, title?: string, keyword?: string, nativeRows?: Record<string, any>[], nativeItems?: Record<string, any>[], excludeNative?: boolean, root?: JQueryHandle | Element | Document, trigger?: HTMLElement | null, scope?: LifecycleScope }} MagnetDialogOptions */

const SELECTED_ENGINE_KEY = "jhs_magnetHub_selectedEngine";
const SUBMISSION_RECEIPT_MS = 24 * 60 * 60 * 1000;

export const MAGNET_HUB_STYLES = `
.jhs-magnet-dialog{padding:var(--jhs-space-4);}
.magnet-container{width:100%;margin:var(--jhs-space-3) auto;color:var(--jhs-text);}
`;

/** @param {unknown} raw @returns {string[]} */
function parseSelectedPref(raw) {
    const text = String(raw ?? "").trim();
    if (!text || text === "all") return [];
    return text.split(",").map((item) => item.trim()).filter(Boolean);
}

/** @param {Set<string>} selected @param {MagnetSource[]} available @returns {string} */
function encodeSelectedPref(selected, available) {
    const enabled = available.filter((src) => src.enabled !== false);
    const ids = available.filter((src) => selected.has(src.id)).map((src) => src.id);
    if (enabled.length && ids.length === enabled.length && enabled.every((src) => selected.has(src.id))) {
        return "all";
    }
    const joined = ids.join(",");
    return joined.length <= 128 ? joined : "all";
}

export class MagnetHubController {
    /** @param {{storage: any, http: any, magnet: any, resourceSettings: any, settings?: any, submissionReceipts?: any, events?: any, whatslink?: any, openImageViewer?: (source: any, alt?: string, options?: Record<string, any>) => any, scope: LifecycleScope, site: string, jquery: (value: any) => JQueryHandle, clipboard: any, dialog?: any, ui?: any, notifications?: any, diagnostics?: any, document?: Document, window?: Window}} options */
    constructor(options) {
        this.storage = options.storage;
        this.http = options.http;
        this.magnet = options.magnet;
        this.scope = options.scope;
        this.site = options.site;
        this.jquery = options.jquery;
        this.clipboard = options.clipboard;
        this.dialog = options.dialog;
        this.ui = options.ui;
        this.openImageViewer = typeof options.openImageViewer === "function" ? options.openImageViewer : undefined;
        this.notifications = options.notifications;
        this.diagnostics = options.diagnostics;
        this.document = options.document ?? globalThis.document;
        this.window = options.window ?? globalThis.window;
        this.resourceSettings = options.resourceSettings;
        this.settings = options.settings;
        this.submissionReceipts = options.submissionReceipts ?? null;
        this.events = options.events ?? null;
        this.whatslink = options.whatslink ?? null;
        this.managedByFeature = true;
        this.runtimeStatus = "managed-feature";
        /** @type {MagnetSourceRegistry} */
        this.sourceRegistry = new MagnetSourceRegistry();
        /** @type {MagnetSource[]} */
        this.searchEngines = [];
        /** @type {{ close: () => void, root: HTMLElement, workspace?: MagnetWorkspace | null } | null} */
        this.activeDialog = null;
    }

    getName() {
        return "MagnetHubPlugin";
    }

    async initCss() {
        return MAGNET_HUB_STYLES;
    }

    /** Preserve legacy source initialization and searchEngines inspection surface. */
    async initializeSources() {
        const settings = this.resourceSettings;
        const [overrides = [], custom = []] = await Promise.all([
            settings?.getBuiltInSources?.() ?? [],
            settings?.getMagnetSources?.() ?? [],
        ]);
        const integrationSources = this.magnet?.getBuiltInSources?.() ?? [];
        const catalog = [...BUILT_IN_NATIVE_MAGNET_SOURCES, ...integrationSources];
        const configured = (/** @type {string} */ id) => ({
            ...(catalog.find((/** @type {MagnetSource} */ source) => source.id === id) || {}),
            ...(overrides.find((/** @type {MagnetSource} */ source) => source.id === id) || {}),
        });
        const externalSources = integrationSources.map((/** @type {MagnetSource} */ source) => {
            const config = configured(source.id);
            const baseUrl = String(config.baseUrl || source.baseUrl || "").replace(/\/$/, "");
            return {
                ...source,
                ...config,
                search: async (/** @type {string} */ keyword, /** @type {any} */ _root, /** @type {LifecycleScope | undefined} */ scope, /** @type {boolean} */ refreshCache) =>
                    this.magnet.searchSource(source.id, keyword, { baseUrl, scope: scope ?? this.scope, refreshCache }),
                targetUrl: (/** @type {string} */ keyword) => this.magnet.getSourceTargetUrl(source.id, keyword, { baseUrl }),
            };
        });
        this.sourceRegistry = new MagnetSourceRegistry([
            {
                name: "JavDB 本站",
                id: "native-javdb",
                applicable: this.site === "javdb",
                enabled: this.site === "javdb",
                priority: 1,
                search: async (/** @type {string} */ _keyword, root = this.document) => parseNativeMagnets((/** @type {any} */ (root))?.jquery ? (/** @type {any} */ (root))[0] : root, "javdb"),
                targetUrl: () => this.window.location.href,
            },
            {
                name: "JavBus 本站",
                id: "native-javbus",
                applicable: this.site === "javbus",
                enabled: this.site === "javbus",
                priority: 2,
                search: async (/** @type {string} */ _keyword, root = this.document) => parseNativeMagnets((/** @type {any} */ (root))?.jquery ? (/** @type {any} */ (root))[0] : root, "javbus"),
                targetUrl: () => this.window.location.href,
            },
            ...externalSources,
        ].map((source) => {
            const config = configured(source.id);
            const applicable = source.applicable ?? true;
            return { ...source, ...config, enabled: applicable && (config.enabled ?? source.enabled ?? true), search: source.search, targetUrl: source.targetUrl };
        }));
        /** @type {CustomSource[]} */ (custom)
            .filter((source) => source?.enabled)
            .forEach((config) => this.sourceRegistry.register({
                ...config,
                id: `custom:${config.id}`,
                search: async () => [],
                targetUrl: (/** @type {string} */ keyword) => String(config.targetUrlTemplate || config.searchUrlTemplate || "").replaceAll("{keyword}", encodeURIComponent(keyword)),
            }));
        const enabled = this.sourceRegistry.getEnabledSources().map((source) => ({
            ...source,
            targetPage: typeof source.targetUrl === "function" ? source.targetUrl("{keyword}").replace("%7Bkeyword%7D", "{keyword}") : "#",
        }));
        this.searchEngines = enabled.length ? [{ id: "all", name: "全部", targetPage: "#", targetUrl: () => "#" }, ...enabled] : [];
    }

    /** @param {MagnetResult[]} results @param {boolean} [showHidden] */
    async applyRuntimeRules(results, showHidden = false) {
        const service = this.resourceSettings;
        const [tags = [], filters = []] = await Promise.all([
            service?.getMagnetTagRules?.() ?? [],
            service?.getMagnetFilterRules?.() ?? [],
        ]);
        const titleFilters = filters.filter((/** @type {any} */ rule) => (rule?.target || "title") === "title");
        const fileFilters = filters.filter((/** @type {any} */ rule) => rule?.target === "file");
        return /** @type {MagnetResult[]} */ (/** @type {unknown} */ (results
            .map((result) => applyMagnetRules(result, tags, titleFilters, fileFilters))
            .filter((result) => showHidden || !result.hidden)));
    }

    offlineEnabled() {
        const cloud = this.resourceSettings?.getCloudSettings?.();
        return !cloud || cloud.enable123Offline || cloud.enable115Offline;
    }

    /** @param {MagnetResult} result */
    calcMagnetScore(result) {
        return calcMagnetScore(result);
    }

    /** Build a settings snapshot + MagnetService instance compatible with both production MagnetService and unit-test mocks.
     * @param {{ excludeNative?: boolean }} [options]
     */
    async _prepareRuntime(options = {}) {
        const rs = this.resourceSettings;
        const hasRealSettings = Boolean(this.settings && typeof this.settings.snapshot === "function");
        const usesStockRs = Boolean(
            hasRealSettings
            && rs instanceof ResourceSettingsService
            && rs.getBuiltInSources === ResourceSettingsService.prototype.getBuiltInSources
            && rs.getMagnetSources === ResourceSettingsService.prototype.getMagnetSources
            && rs.getMagnetTagRules === ResourceSettingsService.prototype.getMagnetTagRules
            && rs.getMagnetFilterRules === ResourceSettingsService.prototype.getMagnetFilterRules,
        );

        const baseSnapshot = hasRealSettings ? this.settings.snapshot() : {};
        /** @type {MagnetSource[]} */
        let builtInOverrides = [];
        /** @type {CustomSource[]} */
        let customSources = [];
        let runtimeSettings = this.settings;

        if (!usesStockRs) {
            const [builtIn = [], custom = [], tagRules = [], filterRules = []] = await Promise.all([
                rs?.getBuiltInSources?.() ?? [],
                rs?.getMagnetSources?.() ?? [],
                rs?.getMagnetTagRules?.() ?? [],
                rs?.getMagnetFilterRules?.() ?? [],
            ]);
            builtInOverrides = builtIn;
            customSources = custom;
            const merged = {
                ...baseSnapshot,
                magnetBuiltInSources: JSON.stringify(builtIn),
                customMagnetSources: JSON.stringify(custom),
                magnetTagRules: JSON.stringify(tagRules),
                magnetFilterRules: JSON.stringify(filterRules),
            };
            runtimeSettings = { snapshot: () => merged };
        } else {
            try {
                const rawCustom = baseSnapshot.customMagnetSources;
                customSources = typeof rawCustom === "string" ? JSON.parse(rawCustom) : (Array.isArray(rawCustom) ? rawCustom : []);
            } catch {
                customSources = [];
            }
        }

        const isRealMagnetService = typeof this.magnet?.aggregate === "function"
            && typeof this.magnet?.retryFailedSources === "function";

        let service = this.magnet;
        if (!isRealMagnetService) {
            const legacy = this.magnet;
            const adapter = {
                getSources: () => legacy?.getBuiltInSources?.() ?? [],
                search: (/** @type {string} */ id, /** @type {string} */ keyword, /** @type {any} */ ctx) =>
                    legacy?.searchSource?.(id, keyword, ctx) ?? [],
                targetUrl: (/** @type {string} */ id, /** @type {string} */ keyword, /** @type {any} */ ctx) =>
                    legacy?.getSourceTargetUrl?.(id, keyword, ctx) ?? "",
            };
            service = new MagnetService(/** @type {any} */ ({
                list: (/** @type {string} */ cap) => (cap === "magnet.search" ? [{ id: "legacy-magnet" }] : []),
                getAdapter: (/** @type {string} */ id) => (id === "legacy-magnet" ? adapter : null),
            }), { settings: runtimeSettings });
            service.getResolvedBuiltInSources = (/** @type {{ enabledOnly?: boolean }} */ opts = {}) => {
                const list = (adapter.getSources() || [])
                    .filter((/** @type {MagnetSource} */ src) => src?.id && (!options.excludeNative || !String(src.id).startsWith("native-")))
                    .map((/** @type {MagnetSource} */ src) => {
                        const ov = builtInOverrides.find((item) => item?.id === src.id);
                        return ov ? { ...src, ...ov } : { ...src };
                    });
                return opts.enabledOnly ? list.filter((/** @type {MagnetSource} */ src) => src.enabled !== false) : list;
            };
        }

        return { service, runtimeSettings, customSources };
    }

    /** Attach asynchronous submission receipt sync & live receipt event updates to a MagnetWorkspace.
     * @param {() => MagnetWorkspace | null} getWs
     * @param {any} service
     * @param {LifecycleScope} mountScope
     * @param {() => boolean} [isActive]
     */
    _attachReceiptSync(getWs, service, mountScope, isActive) {
        /** @type {Set<string>} */
        const receiptSet = new Set();
        /** @type {Set<string>} */
        const checked = new Set();

        /** @param {unknown} rawResource */
        const addResourceKeys = (rawResource) => {
            const trimmed = String(rawResource ?? "").trim();
            if (!trimmed) return false;
            let added = false;
            for (const candidate of [trimmed, canonicalSubmissionResource(trimmed), normalizeMagnetKey(trimmed)]) {
                if (candidate && !receiptSet.has(candidate)) {
                    receiptSet.add(candidate);
                    added = true;
                }
            }
            return added;
        };

        const checkRecords = async (/** @type {readonly any[]} */ records) => {
            const ws = getWs();
            if (!ws || !this.submissionReceipts || !Array.isArray(records) || !records.length) return;
            const subtle = this.window?.crypto?.subtle;
            const Encoder = /** @type {any} */ (this.window)?.TextEncoder ?? globalThis.TextEncoder;
            if (!subtle || typeof Encoder !== "function") return;

            let updated = false;
            for (const rec of records) {
                const raw = String(rec?.magnet || rec?.resource || "").trim();
                const canonical = canonicalSubmissionResource(raw);
                if (!canonical || checked.has(canonical)) continue;
                checked.add(canonical);
                try {
                    const digestBuf = await subtle.digest("SHA-256", new Encoder().encode(canonical));
                    const hex = Array.from(new Uint8Array(digestBuf), (b) => b.toString(16).padStart(2, "0")).join("");
                    const receiptKey = `jhs_offline_receipt_v1:${hex}`;
                    const receipt = await this.submissionReceipts.read(receiptKey, SUBMISSION_RECEIPT_MS);
                    if (mountScope.disposed || ws.disposed) return;
                    if (receipt?.state === "submitted" && addResourceKeys(raw)) {
                        updated = true;
                    }
                } catch {
                    /* Best-effort receipt lookup */
                }
            }
            if (updated && !mountScope.disposed && !ws.disposed) {
                ws.aggregateView.setState({ receiptSet: new Set(receiptSet) });
            }
        };

        if (typeof this.events?.on === "function") {
            const off = this.events.on("offline-receipt-updated", (/** @type {any} */ payload) => {
                const ws = getWs();
                if (!ws || mountScope.disposed || ws.disposed || !payload) return;
                const changed = [payload.resource, payload.rawResource, payload.normalizedKey]
                    .reduce((acc, val) => (addResourceKeys(val) ? true : acc), false);
                if (changed) {
                    ws.aggregateView.setState({ receiptSet: new Set(receiptSet) });
                }
            });
            if (typeof off === "function") mountScope.addCleanup(off);
        }

        const guardActive = (/** @type {any} */ opts) => {
            if (typeof isActive === "function" && !isActive()) {
                const ws = getWs();
                ws?._cancelScheduledRender?.();
                ws?.queryScope?.dispose?.();
                return false;
            }
            return !mountScope.disposed && !getWs()?.disposed && !opts?.signal?.aborted;
        };

        const proxyService = Object.create(service);
        proxyService.aggregate = async (/** @type {any} */ input, /** @type {any} */ opts = {}) => {
            const snap = await service.aggregate(input, {
                ...opts,
                onUpdate: (/** @type {any} */ s) => {
                    if (!guardActive(opts)) return;
                    opts.onUpdate?.(s);
                    void checkRecords(s?.allItems ?? s?.items);
                },
            });
            if (!guardActive(opts)) return null;
            void checkRecords(snap?.allItems ?? snap?.items);
            return snap;
        };
        proxyService.retryFailedSources = async (/** @type {any} */ state, /** @type {any} */ failedIds, /** @type {any} */ opts = {}) => {
            const snap = await service.retryFailedSources(state, failedIds, {
                ...opts,
                onUpdate: (/** @type {any} */ s) => {
                    if (!guardActive(opts)) return;
                    opts.onUpdate?.(s);
                    void checkRecords(s?.allItems ?? s?.items);
                },
            });
            if (!guardActive(opts)) return null;
            void checkRecords(snap?.allItems ?? snap?.items);
            return snap;
        };

        return { proxyService, receiptSet };
    }

    /** Persist selected engine / source IDs to both `magnetHubSelectedEngine` setting and legacy storage.
     * @param {string} value
     */
    _persistSelectedEngine(value) {
        if (typeof this.settings?.set === "function") {
            Promise.resolve(this.settings.set("magnetHubSelectedEngine", value)).catch((/** @type {unknown} */ error) => {
                this.diagnostics?.recordError?.({ source: "magnet-hub", message: "保存磁力来源偏好失败", error });
            });
            return;
        }
        this.storage?.setLocal?.(SELECTED_ENGINE_KEY, value);
    }

    /** @param {string} sortMode */
    _persistSortMode(sortMode) {
        if (typeof this.settings?.set === "function") {
            Promise.resolve(this.settings.set("magnetSortMode", sortMode)).catch((/** @type {unknown} */ error) => {
                this.diagnostics?.recordError?.({ source: "magnet-hub", message: "保存磁力排序偏好失败", error });
            });
        }
    }

    /** Open a standalone magnet aggregation dialog anchored to a trigger and movie context. */
    /** @param {MagnetDialogOptions} [options] */
    openDialog(options = {}) {
        if (this.activeDialog) return this.activeDialog;
        if (!this.dialog || !this.scope || this.scope.disposed) return null;

        const rawContext = options.movieContext ?? (options.movieMeta || options.carNum || options.title
            ? {
                ...(options.movieMeta || {}),
                ...(options.carNum ? { carNum: options.carNum } : {}),
                ...(options.title ? { title: options.title } : {}),
            }
            : null);
        const context = normalizeMovieContext(rawContext, "list-item");
        if (!context) {
            this.notifications?.info?.("无法确定影片身份，未加载磁力");
            return null;
        }

        const keyword = typeof options.keyword === "string" && options.keyword.trim() ? options.keyword.trim() : undefined;
        const nativeRows = Array.isArray(options.nativeRows)
            ? options.nativeRows
            : (Array.isArray(options.nativeItems) ? options.nativeItems : undefined);
        const excludeNative = options.excludeNative ?? (nativeRows ? false : true);

        const dialogScope = new LifecycleScope("magnet-dialog");
        const releaseParent = this.scope.addCleanup(() => dialogScope.dispose());
        dialogScope.addCleanup(releaseParent);
        if (options.scope) {
            const releaseCaller = options.scope.addCleanup(() => dialogScope.dispose());
            dialogScope.addCleanup(releaseCaller);
        }

        const focusTarget = options.trigger || /** @type {HTMLElement | null} */ (this.document.activeElement);
        dialogScope.addCleanup(() => {
            if (focusTarget?.isConnected) focusTarget.focus({ preventScroll: true });
        });

        const content = this.jquery('<div class="jhs-magnet-dialog jhs-ui"></div>');
        const contentElement = /** @type {HTMLElement} */ (content[0]);
        /** @type {any} */ (contentElement).__jhsMovieContext = context;
        content.data("jhsMovieContext", context);

        /** @type {{ close: () => void, root: HTMLElement, workspace: MagnetWorkspace | null }} */
        const handle = { close: () => dialogScope.dispose(), root: contentElement, workspace: null };
        this.activeDialog = handle;
        dialogScope.addCleanup(() => {
            if (this.activeDialog === handle) this.activeDialog = null;
        });

        contentElement.style.display = "none";
        this.document.body.append(contentElement);

        const load = async () => {
            if (dialogScope.disposed || !contentElement.isConnected) return;
            content.attr("aria-busy", "true");
            renderStateView(content, { type: "loading", title: "正在加载磁力来源…", jquery: this.jquery });
            try {
                const hub = await this.createMagnetHub(
                    {
                        movieContext: context,
                        keyword,
                        ...(nativeRows ? { nativeItems: nativeRows } : {}),
                        root: options.root ?? this.document,
                        excludeNative,
                    },
                    { scope: dialogScope, isActive: () => !dialogScope.disposed && contentElement.isConnected },
                );
                if (dialogScope.disposed || !contentElement.isConnected) {
                    hub?.data?.("jhsMagnetWorkspace")?.dispose?.();
                    return;
                }
                handle.workspace = hub?.data?.("jhsMagnetWorkspace") ?? null;
                content.removeAttr("role").empty().append(hub);
            } catch (error) {
                if (dialogScope.disposed || !contentElement.isConnected) return;
                this.diagnostics?.recordError?.({ source: "magnet-hub", message: "磁力来源初始化失败", error });
                renderStateView(content, { type: "error", title: "磁力来源加载失败", actionLabel: "重试", onAction: () => void load(), jquery: this.jquery });
            } finally {
                content.attr("aria-busy", "false");
            }
        };

        const area = this.ui?.getResponsiveArea?.(["76%", "82%"]);
        openOwnedDialog(this.dialog, dialogScope, {
            root: contentElement,
            type: 1,
            title: `磁力搜索 ${escapeHtml(keyword ?? /** @type {string} */ (context.displayCarNum || context.carNum))}`,
            content,
            ...(area ? { area } : {}),
            ui: { size: "lg", body: "scroll" },
            scrollbar: false,
            anim: -1,
            success: () => {
                void load();
            },
        });
        return handle;
    }

    /** Create a magnet aggregation surface backed by MagnetWorkspace and MagnetService. */
    /** @param {string | MagnetHubOptions} movie @param {MagnetHubOptions} [options] */
    async createMagnetHub(movie, options = {}) {
        await this.initializeSources();
        const input = typeof movie === "string" ? null : movie;
        const movieContext = typeof movie === "string" ? createMovieContext({ carNum: movie }) : input?.movieContext;
        const container = this.jquery('<div class="magnet-container jhs-ui"></div>');
        if (!movieContext?.carNum) {
            return container.append(this.jquery('<div class="magnet-error"></div>').text("无法确定影片身份，未加载磁力"));
        }

        container.data("jhsMovieContext", movieContext);
        /** @type {any} */ (container[0]).__jhsMovieContext = movieContext;

        const keyword = typeof input?.keyword === "string" && input.keyword.trim() ? input.keyword.trim() : movieContext.carNum;
        const excludeNative = Boolean(options.excludeNative ?? input?.excludeNative);
        const requireExternal = Boolean(options.requireExternal ?? input?.requireExternal);
        const ownerScope = options.scope ?? input?.scope ?? this.scope;
        if (!ownerScope || ownerScope.disposed) return container;

        const { service, runtimeSettings, customSources } = await this._prepareRuntime({ excludeNative });
        if (ownerScope.disposed) return container;

        const builtIn = service.getResolvedBuiltInSources({ settings: runtimeSettings });
        const customEnabled = (Array.isArray(customSources) ? customSources : [])
            .filter((src) => src?.id)
            .map((src) => ({ ...src, id: String(src.id).startsWith("custom:") ? src.id : `custom:${src.id}` }));
        const available = [...builtIn, ...customEnabled];
        const enabledExternalIds = available
            .filter((src) => src.enabled !== false && !String(src.id).startsWith("native-"))
            .map((src) => src.id);
        const enabledIds = available
            .filter((src) => src.enabled !== false)
            .map((src) => src.id);

        if ((requireExternal && !enabledExternalIds.length) || (!requireExternal && !enabledIds.length)) {
            const msg = requireExternal ? "第三方磁力来源未启用，请前往资源来源设置" : "暂无可用磁力来源，请前往设置启用来源";
            return container.append(this.jquery('<div class="magnet-query-status" role="status"></div>').text(msg));
        }

        const savedPref = options.initialEngineId
            ?? input?.initialEngineId
            ?? this.settings?.snapshot?.()?.magnetHubSelectedEngine
            ?? this.storage?.getLocal?.(SELECTED_ENGINE_KEY)
            ?? "";
        const requestedIds = requireExternal ? [] : parseSelectedPref(savedPref);
        const availableSet = new Set(available.map((src) => src.id));
        const matchedIds = requestedIds.filter((id) => availableSet.has(id));
        const selectedSourceIds = matchedIds.length ? matchedIds : (requireExternal ? enabledExternalIds : enabledIds);

        const sortMode = String(this.settings?.snapshot?.()?.magnetSortMode || "quality");
        const nativeItems = Array.isArray(input?.nativeItems)
            ? input.nativeItems
            : (Array.isArray(input?.nativeRows) ? input.nativeRows : []);

        const mountScope = new LifecycleScope("magnet-hub-mount");
        const releaseOwner = ownerScope.addCleanup(() => mountScope.dispose());
        mountScope.addCleanup(releaseOwner);

        /** @type {MagnetWorkspace | null} */
        let ws = null;
        const isActive = options.isActive ?? input?.isActive;
        const { proxyService, receiptSet } = this._attachReceiptSync(() => ws, service, mountScope, isActive);
        const isWhatsLinkEnabled = () => parseBooleanSetting(this.settings?.snapshot?.()?.enableWhatsLinkCheck, false);
        const previewController = this.whatslink && this.dialog
            ? createWhatsLinkPreviewController({
                whatslink: this.whatslink,
                dialog: this.dialog,
                jquery: this.jquery,
                ...(this.openImageViewer ? { openImageViewer: this.openImageViewer } : {}),
                scope: mountScope,
                document: this.document,
                window: this.window,
            })
            : null;
        if (previewController) {
            mountScope.addCleanup(() => previewController.dispose());
        }
        /** @param {MagnetResult} rec @param {HTMLElement} extraSlot */
        const renderExtraActions = (rec, extraSlot) => {
            if (!isWhatsLinkEnabled() || !rec?.magnet) return;
            const btn = createWhatsLinkActionButton(rec.magnet, {
                compact: true,
                doc: this.document,
                onPreview: (rawLink, { trigger }) => {
                    if (!previewController) return;
                    const titleHint = typeof rec.title === "string" && rec.title.trim() ? rec.title.trim() : undefined;
                    Promise.resolve(previewController.open(rawLink, {
                        trigger,
                        ...(titleHint ? { titleHint } : {}),
                    })).catch((/** @type {unknown} */ error) => {
                        const info = classifyWhatsLinkError(error);
                        this.diagnostics?.recordError?.({
                            source: "magnet-hub",
                            code: info.code,
                            ...(typeof info.status === "number" ? { status: info.status } : {}),
                        });
                        if (info.code !== "ABORTED") {
                            this.notifications?.error?.("验车预览打开失败，请重试");
                        }
                    });
                },
            });
            if (btn) extraSlot.append(btn);
        };

        ws = new MagnetWorkspace({
            container: container[0],
            magnetService: proxyService,
            jquery: this.jquery,
            document: this.document,
            window: this.window,
            scope: mountScope,
            mode: "aggregate-only",
            carNum: movieContext.carNum,
            keyword,
            movieContext,
            nativeItems,
            includeNative: !excludeNative && !requireExternal,
            customSources,
            selectedSourceIds,
            sortMode,
            settings: runtimeSettings,
            offlineEnabled: this.offlineEnabled(),
            receiptSet,
            renderExtraActions,
            onCopy: (/** @type {MagnetResult} */ rec) => this.clipboard?.copyText?.("磁力链接", rec.magnet),
            onSortChange: (/** @type {string} */ nextSort) => this._persistSortMode(nextSort),
            autoStart: false,
        });

        if (this.settings && typeof this.settings.addEventListener === "function") {
            mountScope.listen(this.settings, "settings.changed", (/** @type {any} */ event) => {
                if (mountScope.disposed || ws.disposed) return;
                const names = event?.detail?.names;
                if (names?.some((/** @type {string} */ n) => ["enable123Offline", "enable115Offline"].includes(n))) {
                    ws.setOfflineEnabled(this.offlineEnabled());
                }
                if (names?.includes("magnetSortMode")) {
                    const nextSort = String(this.settings.snapshot()?.magnetSortMode || "quality");
                    ws.sortMode = nextSort;
                    for (const btn of ws.sortBar.querySelectorAll("button[data-sort]")) {
                        btn.setAttribute("aria-pressed", String(btn.getAttribute("data-sort") === nextSort));
                    }
                    ws.aggregateView.setState({ sort: nextSort });
                }
                if (names?.includes("enableWhatsLinkCheck")) {
                    if (!isWhatsLinkEnabled()) {
                        previewController?.cancel?.();
                    }
                    ws.refreshExtraActions();
                }
            });
        }

        mountScope.listen(ws.pickerMenu, "change", () => {
            if (mountScope.disposed || ws.disposed) return;
            this._persistSelectedEngine(encodeSelectedPref(ws.selectedSourceIds, ws.availableSources));
        });

        container.data("jhsMagnetWorkspace", ws);
        container.data("jhsOpenExternalMagnets", () => {
            if (!ws || ws.disposed || mountScope.disposed) return;
            const extIds = ws.availableSources
                .filter((src) => src.enabled !== false && !String(src.id).startsWith("native-"))
                .map((src) => src.id);
            if (!extIds.length) {
                ws.dispose();
                container.empty().append(this.jquery('<div class="magnet-query-status" role="status"></div>').text("第三方磁力来源未启用，请前往资源来源设置"));
                return;
            }
            const sameSet = ws.selectedSourceIds.size === extIds.length && extIds.every((id) => ws.selectedSourceIds.has(id));
            if (sameSet && (ws.queryPending || ws.aggregateLoaded)) return;
            ws.selectedSourceIds = new Set(extIds);
            ws._renderSourcePicker();
            void ws.loadAggregate();
        });

        void ws.loadAggregate();
        return container;
    }
}
