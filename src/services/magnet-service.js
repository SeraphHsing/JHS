// @ts-check

import { CACHE_TTL } from "../core/cache-policy.js";
import { mapLimit } from "../core/feature-helpers.js";
import { JhsError, isAbortError, throwIfAborted } from "../core/jhs-error.js";
import { LifecycleScope } from "../core/lifecycle-scope.js";
import {
    buildJavdbSearchAliases,
    mergeAggregatedMagnets,
    normalizeMagnetKey,
    normalizeMagnetSearchKeyword,
    parseMagnetSizeBytes,
    parseMagnetTimestamp,
    resolveMagnetSearchQuery,
} from "../core/magnet-model.js";
import { assessMagnetQuality } from "../core/magnet-quality.js";
import { ExternalUrlPolicy } from "./external-url-policy.js";
import {
    BUILT_IN_EXTERNAL_MAGNET_SOURCES,
    DEFAULT_BUILT_IN_MAGNET_BASE_URLS,
    applyMagnetRules,
    mergeBuiltInSourceConfigs,
    validatePublicHttpsBaseUrl,
} from "./magnet-source-registry.js";

const DEFAULT_AGGREGATE_CONCURRENCY = 3;
const MAX_AGGREGATE_CONCURRENCY = 4;
const BTSOW_CACHE_TTL_MS = 30 * 60_000;
const PROBE_DEFAULT_KEYWORD = "SSIS-001";
const VALID_SORT_MODES = new Set(["quality", "sources", "seeders", "date-desc", "date-asc", "size-desc", "size-asc"]);

/** @typedef {Record<string, any>} MagnetRecord */
/** @typedef {"pending" | "ok" | "partial" | "error" | "timeout" | "skipped"} MagnetSourceStatus */
/** @typedef {{ id: string, name: string, status: MagnetSourceStatus, count: number, durationMs: number, error: string, errorCode: string, retryRemainingSec: number | null, targetUrl: string | null, warning: string, cached: boolean }} MagnetSourceState */

/** @param {unknown} value @returns {any[]} */
function parseSettingsArray(value) {
    if (Array.isArray(value)) return value;
    if (typeof value !== "string" || !value.trim()) return [];
    try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

/** @param {unknown} error @returns {{ status: "timeout" | "error", errorCode: string, error: string, retryRemainingSec: number | null }} */
function classifySourceError(error) {
    const item = /** @type {Record<string, any>} */ (error && typeof error === "object" ? error : {});
    const httpStatus = Number(item.details?.status ?? item.status) || 0;
    const code = String(item.code || "");
    const message = error instanceof Error ? error.message : String(error ?? "请求失败");

    if (code === "TIMEOUT" || (error instanceof DOMException && error.name === "TimeoutError")) {
        return { status: "timeout", errorCode: "TIMEOUT", error: message || "请求超时", retryRemainingSec: null };
    }
    if (code === "CF_BLOCKED") {
        return { status: "error", errorCode: "CF_BLOCKED", error: message || "Cloudflare 拦截", retryRemainingSec: null };
    }
    if (code === "RATE_LIMITED" || httpStatus === 429) {
        return { status: "error", errorCode: "HTTP_429", error: message || "HTTP 429 请求限流", retryRemainingSec: null };
    }
    if (code === "AUTH_REQUIRED" || httpStatus === 401) {
        return { status: "error", errorCode: "LOGIN_REQUIRED", error: message || "需要登录", retryRemainingSec: null };
    }
    if (code === "CIRCUIT_OPEN") {
        const remaining = Number(item.details?.remainingSeconds ?? item.remainingSeconds);
        return {
            status: "error",
            errorCode: "CIRCUIT_OPEN",
            error: message || "站点熔断中",
            retryRemainingSec: Number.isFinite(remaining) && remaining > 0 ? remaining : null,
        };
    }
    return { status: "error", errorCode: code || "ERROR", error: message || "请求失败", retryRemainingSec: null };
}

/** @param {MagnetRecord} item @param {string} sortMode @returns {number | null} */
function readSortMetric(item, sortMode) {
    if (sortMode === "sources") {
        const count = Number(item.sourceCount);
        return Number.isFinite(count) ? count : (Array.isArray(item.sources) ? item.sources.length : 1);
    }
    if (sortMode === "seeders") {
        if (item.seeders === null || item.seeders === undefined || String(item.seeders).trim() === "") return null;
        const count = Number(item.seeders);
        return Number.isFinite(count) && count >= 0 ? count : null;
    }
    if (sortMode === "date-desc" || sortMode === "date-asc") {
        const ts = parseMagnetTimestamp(item.date ?? item.createdAt);
        return ts > 0 ? ts : null;
    }
    if (sortMode === "size-desc" || sortMode === "size-asc") {
        const bytes = item.sizeBytes ?? parseMagnetSizeBytes(item.size);
        return typeof bytes === "number" && Number.isFinite(bytes) && bytes >= 0 ? bytes : null;
    }
    return Number(item._score?.total ?? item.qualityScore ?? 0);
}

/** @param {MagnetRecord} raw @param {string} sourceKey @param {string} sourceLabel @param {string | null} targetUrl */
function normalizeSourceEntry(raw, sourceKey, sourceLabel, targetUrl) {
    const item = raw && typeof raw === "object" ? raw : {};
    const resource = String(item.magnet || item.resource || (item.hash ? `magnet:?xt=urn:btih:${item.hash}` : "")).trim();
    const sizeBytes = item.sizeBytes ?? (typeof item.sizeMb === "number" && Number.isFinite(item.sizeMb) && item.sizeMb > 0 ? Math.round(item.sizeMb * 1024 * 1024) : null);
    return {
        ...item,
        magnet: resource,
        resource,
        source: sourceKey,
        sourceKey,
        sourceLabel: item.sourceLabel || item.label || sourceLabel,
        src: item.src || item.sourceUrl || targetUrl || "",
        ...(sizeBytes !== null ? { sizeBytes } : {}),
        ...(item.createdAt && !item.date ? { date: String(item.createdAt) } : {}),
        ...(Array.isArray(item.files) ? { files: [...item.files] } : {}),
    };
}

/** @param {AbortSignal | undefined} externalSignal @param {LifecycleScope | undefined} externalScope */
function createLinkedScope(externalSignal, externalScope) {
    const scope = new LifecycleScope("magnet-aggregate");
    /** @type {Array<() => void>} */
    const cleanups = [];
    const abortFromParent = () => {
        if (!scope.disposed) scope.dispose();
    };
    if (externalScope) {
        if (externalScope.disposed) {
            scope.dispose();
        } else {
            const release = externalScope.addCleanup(abortFromParent);
            cleanups.push(release);
        }
    }
    if (externalSignal) {
        if (externalSignal.aborted) {
            scope.dispose();
        } else {
            externalSignal.addEventListener("abort", abortFromParent, { once: true });
            cleanups.push(() => externalSignal.removeEventListener("abort", abortFromParent));
        }
    }
    return {
        scope,
        isExternalAborted: () => Boolean(externalSignal?.aborted || externalScope?.disposed),
        dispose: () => {
            for (const release of cleanups) {
                try { release(); } catch { /* ignore cleanup error */ }
            }
            scope.dispose();
        },
    };
}

export class MagnetService {
    /**
     * @param {import("../app/integration-registry.js").IntegrationRegistry | null} [integrations]
     * @param {{ settings?: { snapshot: () => Readonly<Record<string, any>> } | null, urlPolicy?: ExternalUrlPolicy | null }} [options]
     */
    constructor(integrations = null, options = {}) {
        this.integrations = integrations;
        this.settings = options.settings ?? null;
        this.urlPolicy = options.urlPolicy ?? new ExternalUrlPolicy();
        /** @type {Map<string, MagnetRecord[]>} */
        this.nativeSeeds = new Map();
        /** @type {Map<string, { expiresAt: number, items: MagnetRecord[] }>} */
        this.sourceCache = new Map();
    }

    /** @param {any} [override] @returns {Readonly<Record<string, any>>} */
    _settingsSnapshot(override = null) {
        if (override && typeof override === "object") {
            return typeof override.snapshot === "function" ? override.snapshot() : override;
        }
        if (!this.settings) return {};
        return typeof this.settings.snapshot === "function" ? this.settings.snapshot() : /** @type {Record<string, any>} */ (this.settings);
    }

    /** @param {Record<string, unknown>} movieRef @param {Record<string, any>} [context] */
    async listNative(movieRef, context = {}) {
        const providerId = typeof movieRef.providerId === "string" ? movieRef.providerId : "javdb";
        const manifest = (this.integrations?.list("movie.magnets") ?? []).find((item) => item.id === providerId);
        if (!manifest) return [];
        const adapter = this.integrations?.getAdapter(manifest.id);
        if (typeof adapter?.listMagnets !== "function") return [];
        const rows = await adapter.listMagnets(movieRef, context);
        if (!Array.isArray(rows)) return [];
        return rows.filter((item) => {
            if (!item || typeof item !== "object") return false;
            const resource = String(item.magnet || item.resource || "").trim();
            const hash = String(item.hash || item.infoHash || "").trim();
            return Boolean(resource || hash);
        });
    }

    getBuiltInSources() {
        return (this.integrations?.list("magnet.search") ?? []).flatMap((manifest) => {
            const adapter = this.integrations?.getAdapter(manifest.id);
            return typeof adapter?.getSources === "function" ? adapter.getSources() : [];
        });
    }

    /** Resolve all external built-in sources with user enablement, mirror overrides, and `javdbBaseUrl`.
     * @param {{ enabledOnly?: boolean, settings?: Record<string, any>, baseUrlOverrides?: Record<string, string> }} [options]
     */
    getResolvedBuiltInSources(options = {}) {
        const snapshot = this._settingsSnapshot(options.settings);
        const persisted = parseSettingsArray(snapshot.magnetBuiltInSources);
        const catalogMap = new Map(BUILT_IN_EXTERNAL_MAGNET_SOURCES.map((source) => [source.id, { ...source }]));
        for (const source of this.getBuiltInSources()) {
            if (!source?.id || String(source.id).startsWith("native-")) continue;
            const prev = catalogMap.get(source.id);
            catalogMap.set(source.id, prev ? { ...source, ...prev } : { ...source });
        }
        const merged = mergeBuiltInSourceConfigs(persisted, [...catalogMap.values()]);
        const javdbOverride = typeof snapshot.javdbBaseUrl === "string" ? snapshot.javdbBaseUrl.trim() : "";
        let resolvedJavdbBaseUrl = "";
        if (javdbOverride) {
            try { resolvedJavdbBaseUrl = validatePublicHttpsBaseUrl(javdbOverride); } catch { /* ignore invalid javdbBaseUrl */ }
        }
        const hasExplicitJavdbBase = persisted.some((item) => item?.id === "javdb" && typeof item.baseUrl === "string" && item.baseUrl.trim());
        const overrides = options.baseUrlOverrides || {};

        const list = merged
            .filter((source) => !String(source.id).startsWith("native-"))
            .map((source) => {
                const next = { ...source };
                if (next.id === "javdb" && !hasExplicitJavdbBase && resolvedJavdbBaseUrl) {
                    next.baseUrl = resolvedJavdbBaseUrl;
                    next.domain = new URL(resolvedJavdbBaseUrl).hostname;
                }
                if (overrides[next.id]) {
                    next.baseUrl = overrides[next.id];
                }
                if (next.id === "btsow" && next.cacheTtlMs == null) {
                    next.cacheTtlMs = BTSOW_CACHE_TTL_MS;
                }
                return next;
            })
            .sort((left, right) => Number(left.priority ?? 100) - Number(right.priority ?? 100));

        return options.enabledOnly ? list.filter((source) => source.enabled !== false) : list;
    }

    /** @param {string} sourceId @param {string} keyword @param {Record<string, any>} [context] */
    async searchSource(sourceId, keyword, context = {}) {
        for (const manifest of this.integrations?.list("magnet.search") ?? []) {
            const adapter = this.integrations?.getAdapter(manifest.id);
            if (adapter?.getSources?.().some((/** @type {{id: string}} */ source) => source.id === sourceId)) {
                return adapter.search(sourceId, keyword, context);
            }
        }
        return [];
    }

    /** @param {string} sourceId @param {string} keyword @param {Record<string, any>} [context] */
    getSourceTargetUrl(sourceId, keyword, context = {}) {
        for (const manifest of this.integrations?.list("magnet.search") ?? []) {
            const adapter = this.integrations?.getAdapter(manifest.id);
            if (adapter?.getSources?.().some((/** @type {{id: string}} */ source) => source.id === sourceId)) {
                return adapter.targetUrl(sourceId, keyword, context);
            }
        }
        if (sourceId === "javdb") {
            const origin = context.baseUrl || DEFAULT_BUILT_IN_MAGNET_BASE_URLS.javdb;
            try {
                return `${new URL(origin).origin}/search?q=${encodeURIComponent(keyword)}&f=all`;
            } catch {
                return `${DEFAULT_BUILT_IN_MAGNET_BASE_URLS.javdb}/search?q=${encodeURIComponent(keyword)}&f=all`;
            }
        }
        return null;
    }

    /** @param {Parameters<typeof assessMagnetQuality>[0]} magnet */
    assess(magnet) { return assessMagnetQuality(magnet); }

    /** Seed zero-request native DOM magnet/ed2k items for a work code.
     * @param {string} carNum
     * @param {readonly MagnetRecord[]} nativeItems
     */
    seedNativeRows(carNum, nativeItems = []) {
        const key = normalizeMagnetSearchKeyword(carNum);
        if (!key) return [];
        const normalized = (Array.isArray(nativeItems) ? nativeItems : [])
            .map((item) => {
                if (!item || typeof item !== "object") return null;
                const sourceKey = String(item.sourceKey || item.source || item.providerId || "native-javdb").trim() || "native-javdb";
                const sourceLabel = String(item.sourceLabel || item.label || (sourceKey === "native-javbus" ? "JavBus 本站" : "JavDB 本站")).trim();
                const normalizedItem = normalizeSourceEntry(item, sourceKey, sourceLabel, item.src || "");
                return normalizedItem.magnet ? normalizedItem : null;
            })
            .filter((item) => item !== null);
        this.nativeSeeds.set(key, normalized);
        return normalized.map((item) => ({ ...item }));
    }

    /** @param {string} carNum */
    getSeededNativeRows(carNum) {
        const key = normalizeMagnetSearchKeyword(carNum);
        return key ? (this.nativeSeeds.get(key) ?? []).map((item) => ({ ...item })) : [];
    }

    /** Apply user tag/filter/penalty rules and calibrated 100-pt quality scoring.
     * @param {readonly MagnetRecord[]} results
     * @param {{ tagRules?: MagnetRecord[], filterRules?: MagnetRecord[], settings?: Record<string, any>, sortMode?: string }} [options]
     */
    applyRules(results, options = {}) {
        const snapshot = this._settingsSnapshot(options.settings);
        const tagRules = Array.isArray(options.tagRules) ? options.tagRules : parseSettingsArray(snapshot.magnetTagRules);
        const filterRules = Array.isArray(options.filterRules) ? options.filterRules : parseSettingsArray(snapshot.magnetFilterRules);
        const titleFilters = filterRules.filter((rule) => (rule?.target || "title") === "title");
        const fileFilters = filterRules.filter((rule) => rule?.target === "file");

        const scored = (Array.isArray(results) ? results : []).map((record) => {
            const nativeTags = Array.isArray(record.nativeTags)
                ? record.nativeTags
                : (Array.isArray(record.tags) ? [...record.tags] : []);
            const ruled = applyMagnetRules({ ...record, nativeTags }, tagRules, titleFilters, fileFilters);
            const assessed = assessMagnetQuality(ruled);
            const total = Math.max(0, Math.min(100, assessed.score.total + (ruled.customTagWeight || 0) + (ruled.filterPenalty || 0)));
            const score = { ...assessed.score, total };
            return {
                ...ruled,
                nativeTags,
                _score: score,
                qualityScore: total,
                grade: assessed.grade,
                _signals: assessed,
            };
        });

        return options.sortMode ? this.sortResults(scored, options.sortMode) : scored;
    }

    /** Sort magnet results uniformly across the 7 supported modes, keeping missing metrics last.
     * @param {readonly MagnetRecord[]} results
     * @param {string} [sortMode]
     */
    sortResults(results, sortMode = "quality") {
        const mode = VALID_SORT_MODES.has(sortMode) ? sortMode : "quality";
        const ascending = mode === "date-asc" || mode === "size-asc";
        return [...(Array.isArray(results) ? results : [])].sort((left, right) => {
            const a = readSortMetric(left, mode);
            const b = readSortMetric(right, mode);
            if (a === null) return b === null ? 0 : 1;
            if (b === null) return -1;
            if (a !== b) return ascending ? a - b : b - a;
            return Number(right._score?.total ?? 0) - Number(left._score?.total ?? 0);
        });
    }

    /** Immutably patch in-memory result metadata (e.g., files/sizeBytes for PR 6 verification) and recalculate rules & score.
     * @param {readonly MagnetRecord[] | { items: MagnetRecord[], allItems?: MagnetRecord[] }} resultsOrSnapshot
     * @param {string} canonicalKey
     * @param {MagnetRecord} [patch]
     * @param {{ tagRules?: MagnetRecord[], filterRules?: MagnetRecord[], settings?: Record<string, any>, sortMode?: string }} [options]
     */
    patchResultMetadata(resultsOrSnapshot, canonicalKey, patch = {}, options = {}) {
        const targetKey = normalizeMagnetKey(canonicalKey) || String(canonicalKey || "").trim();
        if (!targetKey) return Array.isArray(resultsOrSnapshot) ? [...resultsOrSnapshot] : { ...resultsOrSnapshot };

        const applyPatch = (/** @type {readonly MagnetRecord[]} */ list) => list.map((item) => {
            const itemKey = item?.key || normalizeMagnetKey(item?.magnet || item?.resource) || "";
            if (itemKey !== targetKey) return item;
            const nextFiles = Array.isArray(patch.files) ? [...patch.files] : item.files;
            const nextFileCount = patch.fileCount ?? (Array.isArray(patch.files) ? nextFiles.length : item.fileCount);
            const updated = {
                ...item,
                ...patch,
                ...(nextFiles ? { files: nextFiles } : {}),
                ...(nextFileCount !== undefined ? { fileCount: nextFileCount } : {}),
            };
            return this.applyRules([updated], options)[0];
        });

        if (Array.isArray(resultsOrSnapshot)) {
            return applyPatch(resultsOrSnapshot);
        }
        if (resultsOrSnapshot && typeof resultsOrSnapshot === "object" && "items" in resultsOrSnapshot && Array.isArray(resultsOrSnapshot.items)) {
            const snapshotObj = /** @type {{ items: MagnetRecord[], allItems?: MagnetRecord[] }} */ (resultsOrSnapshot);
            const nextItems = applyPatch(snapshotObj.items);
            const nextAllItems = Array.isArray(snapshotObj.allItems) ? applyPatch(snapshotObj.allItems) : undefined;
            return {
                ...snapshotObj,
                items: options.sortMode ? this.sortResults(nextItems, options.sortMode) : nextItems,
                ...(nextAllItems ? { allItems: nextAllItems } : {}),
            };
        }
        return resultsOrSnapshot;
    }

    /** Aggregate native + built-in + custom magnet sources with concurrency cap, cancellation, streaming, and cache discipline.
     * @param {string | { keyword?: string, carNum?: string, movieRef?: MagnetRecord, nativeItems?: MagnetRecord[], sourceIds?: string[], includeCustom?: boolean, includeNative?: boolean, baseUrlOverrides?: Record<string, string>, sortMode?: string, includeHidden?: boolean }} input
     * @param {{ scope?: LifecycleScope, signal?: AbortSignal, concurrency?: number, refreshCache?: boolean, onUpdate?: (snapshot: any) => void, settings?: Record<string, any>, tagRules?: MagnetRecord[], filterRules?: MagnetRecord[], sourceIds?: string[], includeCustom?: boolean, includeNative?: boolean, includeHidden?: boolean, sortMode?: string, baseUrlOverrides?: Record<string, string>, http?: any }} [options]
     */
    async aggregate(input, options = {}) {
        const config = typeof input === "string" ? { keyword: input } : (input && typeof input === "object" ? input : {});
        const snapshotSettings = this._settingsSnapshot(options.settings);
        const rawKeyword = String(config.keyword ?? config.carNum ?? "").trim();
        const query = resolveMagnetSearchQuery(rawKeyword);
        const carNumKey = normalizeMagnetSearchKeyword(config.carNum ?? rawKeyword);
        const includeNative = (options.includeNative ?? config.includeNative) !== false;
        const explicitNative = Array.isArray(config.nativeItems) ? config.nativeItems.map((item) => {
            const sourceKey = String(item?.sourceKey || item?.source || item?.providerId || "native-javdb").trim();
            return normalizeSourceEntry(item, sourceKey, String(item?.sourceLabel || item?.label || "本站磁力"), "");
        }).filter((item) => item.magnet) : [];
        const seededNative = includeNative ? [...explicitNative, ...(carNumKey ? this.getSeededNativeRows(carNumKey) : [])] : [];
        const sortMode = options.sortMode || config.sortMode || String(snapshotSettings.magnetSortMode || "quality");
        const includeHidden = Boolean(options.includeHidden ?? config.includeHidden);

        const sourceTasks = this._buildSourceTasks({
            snapshotSettings,
            sourceIds: options.sourceIds ?? config.sourceIds,
            includeCustom: options.includeCustom ?? config.includeCustom,
            baseUrlOverrides: options.baseUrlOverrides ?? config.baseUrlOverrides,
        });

        /** @type {Record<string, MagnetSourceState>} */
        const sourceStates = {};
        /** @type {Record<string, MagnetRecord[]>} */
        const sourceOutputs = {};
        for (const task of sourceTasks) {
            const targetUrl = this._resolveTaskTargetUrl(task, query.primary);
            sourceStates[task.id] = {
                id: task.id,
                name: task.name,
                status: "pending",
                count: 0,
                durationMs: 0,
                error: "",
                errorCode: "",
                retryRemainingSec: null,
                targetUrl,
                warning: "",
                cached: false,
            };
        }

        const buildSnapshot = () => this._composeSnapshot({
            keyword: query.primary,
            nativeRows: seededNative,
            sourceTasks,
            sourceStates,
            sourceOutputs,
            sortMode,
            includeHidden,
            settings: snapshotSettings,
            tagRules: options.tagRules,
            filterRules: options.filterRules,
            movieRef: config.movieRef,
        });

        if (!query.primary && !seededNative.length) return buildSnapshot();
        if (!query.primary || !sourceTasks.length) {
            const finalSnap = buildSnapshot();
            options.onUpdate?.(finalSnap);
            return finalSnap;
        }
        return this._dispatchTasks({
            tasks: sourceTasks,
            query,
            sourceStates,
            sourceOutputs,
            buildSnapshot,
            options: { ...options, movieRef: config.movieRef },
        });
    }

    /** Retry only specified (or failed/timeout/partial) sources while reusing completed snapshots.
     * @param {Record<string, any>} stateOrSnapshot
     * @param {string[] | null | undefined} [failedIds]
     * @param {Record<string, any>} [options]
     */
    async retryFailedSources(stateOrSnapshot, failedIds = null, options = {}) {
        const prev = stateOrSnapshot && typeof stateOrSnapshot === "object" ? stateOrSnapshot : {};
        const prevStates = prev.sourceStates || {};
        const prevOutputs = prev.sources || {};
        const targetIds = Array.isArray(failedIds) && failedIds.length
            ? [...new Set(failedIds)]
            : Object.values(prevStates)
                .filter((item) => item && ["error", "timeout", "partial"].includes(item.status))
                .map((item) => item.id);

        const keyword = String(prev.keyword || "").trim();
        if (!keyword || !targetIds.length) return prev;

        const snapshotSettings = this._settingsSnapshot(options.settings);
        const allTasks = this._buildSourceTasks({
            snapshotSettings,
            sourceIds: Object.keys(prevStates).length ? Object.keys(prevStates) : undefined,
            includeCustom: true,
            baseUrlOverrides: options.baseUrlOverrides,
        });
        const retryTasks = allTasks.filter((task) => targetIds.includes(task.id));
        const query = resolveMagnetSearchQuery(keyword);
        const sortMode = options.sortMode || prev.sortMode || String(snapshotSettings.magnetSortMode || "quality");
        const includeHidden = Boolean(options.includeHidden ?? prev.includeHidden);
        const nativeRows = Array.isArray(prev.nativeRows) ? [...prev.nativeRows] : [];

        /** @type {Record<string, MagnetSourceState>} */
        const sourceStates = Object.fromEntries(
            Object.entries(prevStates).map(([id, st]) => [id, targetIds.includes(id)
                ? { ...st, status: "pending", error: "", errorCode: "", retryRemainingSec: null, warning: "", cached: false }
                : { ...st }]),
        );
        /** @type {Record<string, MagnetRecord[]>} */
        const sourceOutputs = Object.fromEntries(
            Object.entries(prevOutputs).map(([id, items]) => [id, targetIds.includes(id) ? [] : [...(Array.isArray(items) ? items : [])]]),
        );

        const buildSnapshot = () => this._composeSnapshot({
            keyword: query.primary,
            nativeRows,
            sourceTasks: allTasks,
            sourceStates,
            sourceOutputs,
            sortMode,
            includeHidden,
            settings: snapshotSettings,
            tagRules: options.tagRules,
            filterRules: options.filterRules,
            movieRef: prev.movieRef,
        });

        return this._dispatchTasks({
            tasks: retryTasks,
            query,
            sourceStates,
            sourceOutputs,
            buildSnapshot,
            options: { ...options, refreshCache: true, movieRef: prev.movieRef },
        });
    }

    /** Shared concurrent source dispatcher with streaming snapshot updates and cancellation.
     * @param {{ tasks: MagnetRecord[], query: { primary: string, fallback: string | null, isFc2: boolean }, sourceStates: Record<string, MagnetSourceState>, sourceOutputs: Record<string, MagnetRecord[]>, buildSnapshot: () => any, options: Record<string, any> }} params
     */
    async _dispatchTasks({ tasks, query, sourceStates, sourceOutputs, buildSnapshot, options }) {
        const linked = createLinkedScope(options.signal, options.scope);
        const concurrency = Math.min(MAX_AGGREGATE_CONCURRENCY, Math.max(1, Number(options.concurrency) || DEFAULT_AGGREGATE_CONCURRENCY));
        try {
            throwIfAborted(linked.scope.signal);
            await mapLimit(tasks, concurrency, async (task) => {
                throwIfAborted(linked.scope.signal);
                const outcome = await this._runSingleSourceTask(task, query, {
                    scope: linked.scope,
                    isExternalAborted: linked.isExternalAborted,
                    refreshCache: Boolean(options.refreshCache),
                    movieRef: options.movieRef,
                    http: options.http,
                });
                throwIfAborted(linked.scope.signal);
                sourceStates[task.id] = outcome.state;
                sourceOutputs[task.id] = outcome.items;
                options.onUpdate?.(buildSnapshot());
            });
            return buildSnapshot();
        } finally {
            linked.dispose();
        }
    }

    /** Real parse-level probe distinguishing HTTP 200 with 0 parsed items from real hits or failures.
     * @param {string | MagnetRecord} config
     * @param {{ keyword?: string, scope?: LifecycleScope, signal?: AbortSignal, baseUrl?: string, http?: any }} [options]
     */
    async testSource(config, options = {}) {
        const startedAt = Date.now();
        const keyword = String(options.keyword || PROBE_DEFAULT_KEYWORD).trim() || PROBE_DEFAULT_KEYWORD;
        const isObject = Boolean(config && typeof config === "object");
        const isCustom = isObject && (Boolean(/** @type {MagnetRecord} */ (config).searchUrlTemplate) || String(/** @type {MagnetRecord} */ (config).id || "").startsWith("custom:"));
        const sourceId = isObject ? String(/** @type {MagnetRecord} */ (config).id || "custom") : String(config || "");
        const baseUrl = isObject ? (options.baseUrl || /** @type {MagnetRecord} */ (config).baseUrl || "") : (options.baseUrl || "");

        const linked = createLinkedScope(options.signal, options.scope);
        try {
            if (baseUrl) {
                validatePublicHttpsBaseUrl(baseUrl);
            }
            if (isCustom) {
                const customCfg = /** @type {MagnetRecord} */ (config);
                validatePublicHttpsBaseUrl(customCfg.searchUrlTemplate.replace("{keyword}", "test"));
            }

            // Prefer C2.5.2 `probeSource` for torrent-sources targets (never route `javdb` to torrent-sources.probeSource)
            const torrentAdapter = (!isCustom && sourceId === "javdb") ? null : this._findAdapterWithMethod("magnet.search", "probeSource");
            if (torrentAdapter) {
                const probe = await torrentAdapter.probeSource(config, keyword, {
                    ...options,
                    ...(baseUrl ? { baseUrl } : {}),
                    scope: linked.scope,
                    signal: linked.scope.signal,
                    refreshCache: true,
                });
                const durationMs = Number(probe?.durationMs ?? (Date.now() - startedAt));
                const itemCount = Number(probe?.itemCount ?? (Array.isArray(probe?.items) ? probe.items.length : 0));
                const status = Number(probe?.status) || (probe?.ok ? 200 : 0);
                const warning = probe?.warning ? String(probe.warning) : (probe?.ok && itemCount === 0 ? "HTTP 200 连通，但解析到 0 条结果" : "");
                const rawError = probe?.error;
                const errorObj = rawError && typeof rawError === "object" ? /** @type {Record<string, any>} */ (rawError) : null;
                const error = errorObj
                    ? String(errorObj.message || errorObj.code || "探测失败")
                    : (rawError ? String(rawError) : "");
                const errorCode = String(probe?.errorCode || errorObj?.code || "");
                return {
                    ok: Boolean(probe?.ok),
                    status,
                    itemCount,
                    durationMs,
                    warning,
                    error,
                    ...(errorCode ? { errorCode } : {}),
                };
            }

            /** @type {MagnetRecord} */
            const task = isCustom
                ? {
                    id: sourceId.startsWith("custom:") ? sourceId : `custom:${sourceId}`,
                    rawId: sourceId,
                    name: /** @type {MagnetRecord} */ (config).name || sourceId,
                    isCustom: true,
                    config: /** @type {MagnetRecord} */ (config),
                    baseUrl: "",
                    cacheScope: "none",
                }
                : {
                    id: sourceId,
                    name: sourceId,
                    isCustom: false,
                    baseUrl: baseUrl || this.getResolvedBuiltInSources().find((s) => s.id === sourceId)?.baseUrl || DEFAULT_BUILT_IN_MAGNET_BASE_URLS[/** @type {keyof typeof DEFAULT_BUILT_IN_MAGNET_BASE_URLS} */ (sourceId)] || "",
                    cacheScope: "none",
                };

            const query = resolveMagnetSearchQuery(keyword);
            const outcome = await this._runSingleSourceTask(task, query, {
                scope: linked.scope,
                isExternalAborted: linked.isExternalAborted,
                refreshCache: true,
                http: options.http,
            });
            const durationMs = outcome.state.durationMs || (Date.now() - startedAt);
            if (outcome.state.status === "ok") {
                const itemCount = outcome.items.length;
                return {
                    ok: true,
                    status: 200,
                    itemCount,
                    durationMs,
                    warning: itemCount === 0 ? "HTTP 200 连通，但解析到 0 条结果" : "",
                    error: "",
                };
            }
            if (outcome.state.status === "partial") {
                const itemCount = outcome.items.length;
                return {
                    ok: itemCount > 0,
                    status: 200,
                    itemCount,
                    durationMs,
                    warning: outcome.state.warning || "部分解析完成",
                    error: itemCount > 0 ? "" : (outcome.state.warning || "部分解析未命中结果"),
                };
            }
            return {
                ok: false,
                status: outcome.state.errorCode === "HTTP_429" ? 429 : outcome.state.errorCode === "LOGIN_REQUIRED" ? 401 : 0,
                itemCount: 0,
                durationMs,
                warning: "",
                error: outcome.state.error || "探测失败",
                errorCode: outcome.state.errorCode || "ERROR",
            };
        } catch (error) {
            if (linked.isExternalAborted() && isAbortError(error)) throw error;
            const classified = classifySourceError(error);
            return {
                ok: false,
                status: classified.errorCode === "HTTP_429" ? 429 : classified.errorCode === "LOGIN_REQUIRED" ? 401 : 0,
                itemCount: 0,
                durationMs: Date.now() - startedAt,
                warning: "",
                error: classified.error,
                errorCode: classified.errorCode,
            };
        } finally {
            linked.dispose();
        }
    }

    /** @param {{ snapshotSettings: Readonly<Record<string, any>>, sourceIds?: string[], includeCustom?: boolean, baseUrlOverrides?: Record<string, string> }} params */
    _buildSourceTasks({ snapshotSettings, sourceIds, includeCustom = true, baseUrlOverrides }) {
        const filterSet = Array.isArray(sourceIds) && sourceIds.length ? new Set(sourceIds) : null;
        const builtIns = this.getResolvedBuiltInSources({ settings: snapshotSettings, baseUrlOverrides })
            .filter((source) => (filterSet ? filterSet.has(source.id) : source.enabled !== false))
            .map((source) => ({
                id: source.id,
                name: source.name || source.id,
                isCustom: false,
                baseUrl: source.baseUrl || "",
                priority: Number(source.priority ?? 100),
                cacheTtlMs: source.id === "btsow" ? BTSOW_CACHE_TTL_MS : Number(source.cacheTtlMs || CACHE_TTL.magnet),
                cacheScope: "public",
            }));

        const customList = includeCustom === false
            ? []
            : parseSettingsArray(snapshotSettings.customMagnetSources)
                .filter((cfg) => cfg && cfg.id && cfg.searchUrlTemplate)
                .filter((cfg) => {
                    const prefixed = `custom:${cfg.id}`;
                    return filterSet ? (filterSet.has(cfg.id) || filterSet.has(prefixed)) : cfg.enabled !== false;
                })
                .map((cfg) => {
                    const id = String(cfg.id).startsWith("custom:") ? String(cfg.id) : `custom:${cfg.id}`;
                    return {
                        id,
                        name: String(cfg.name || cfg.id),
                        isCustom: true,
                        config: cfg,
                        baseUrl: "",
                        priority: Number(cfg.priority ?? 100),
                        cacheTtlMs: CACHE_TTL.magnet,
                        cacheScope: "public",
                        configSignature: JSON.stringify([cfg.searchUrlTemplate, cfg.parserType, cfg.resultsPath, cfg.rowSelector, cfg.magnetPath, cfg.magnetSelector]),
                    };
                });

        return [...builtIns, ...customList].sort((a, b) => a.priority - b.priority);
    }

    /** @param {Record<string, any>} task @param {string} keyword @returns {string | null} */
    _resolveTaskTargetUrl(task, keyword) {
        if (!keyword) return null;
        if (task.isCustom) {
            const template = task.config?.targetUrlTemplate || task.config?.searchUrlTemplate || "";
            return template ? template.replaceAll("{keyword}", encodeURIComponent(keyword)) : null;
        }
        try {
            return this.getSourceTargetUrl(task.id, keyword, { baseUrl: task.baseUrl });
        } catch {
            return null;
        }
    }

    /** @param {string} capability @param {string} method */
    _findAdapterWithMethod(capability, method) {
        for (const manifest of this.integrations?.list(capability) ?? []) {
            const adapter = this.integrations?.getAdapter(manifest.id);
            if (typeof adapter?.[method] === "function") return adapter;
        }
        return null;
    }

    /** @param {string} sourceId */
    _findMagnetSearchAdapter(sourceId) {
        for (const manifest of this.integrations?.list("magnet.search") ?? []) {
            const adapter = this.integrations?.getAdapter(manifest.id);
            if (!adapter) continue;
            if (adapter.getSources?.().some((/** @type {{ id: string }} */ s) => s.id === sourceId) || adapter.supports?.(sourceId)) {
                return adapter;
            }
        }
        return null;
    }

    /** @returns {Record<string, any> | null} */
    _getJavdbAdapter() {
        try {
            return this.integrations?.getAdapter?.("javdb") ?? null;
        } catch {
            const manifest = (this.integrations?.list("movie.magnets") ?? []).find((item) => item.id === "javdb");
            return manifest ? this.integrations?.getAdapter?.(manifest.id) ?? null : null;
        }
    }

    /** @param {Record<string, any>} task @param {{ primary: string, fallback: string | null, isFc2: boolean }} query @param {{ scope: LifecycleScope, isExternalAborted: () => boolean, refreshCache: boolean, movieRef?: MagnetRecord, http?: any }} ctx */
    async _runSingleSourceTask(task, query, ctx) {
        const startedAt = Date.now();
        const targetUrl = this._resolveTaskTargetUrl(task, query.primary);
        const cacheKey = JSON.stringify([task.id, query.primary, task.baseUrl || "", task.configSignature || ""]);

        if (!ctx.refreshCache && task.cacheScope !== "none") {
            const cached = this.sourceCache.get(cacheKey);
            if (cached && Date.now() < cached.expiresAt) {
                return {
                    items: cached.items.map((item) => ({ ...item })),
                    state: /** @type {MagnetSourceState} */ ({
                        id: task.id,
                        name: task.name,
                        status: "ok",
                        count: cached.items.length,
                        durationMs: 0,
                        error: "",
                        errorCode: "",
                        retryRemainingSec: null,
                        targetUrl,
                        warning: "",
                        cached: true,
                    }),
                };
            }
        }

        try {
            if (task.baseUrl) {
                this.urlPolicy.assertAllowed(task.baseUrl, { trustClass: "custom-public" });
            }

            /** @type {{ skipped?: boolean, errorCode?: string, error?: string, partial?: boolean, warning?: string, items: MagnetRecord[] }} */
            let dispatch;
            if (task.isCustom) {
                dispatch = await this._executeCustomSource(task, query, ctx);
            } else if (task.id === "javdb") {
                dispatch = await this._executeJavdbSource(task, query, ctx);
            } else {
                dispatch = await this._executeTorrentSource(task, query, ctx);
            }

            if (ctx.isExternalAborted()) throw new JhsError("ABORTED", "请求已取消", { source: task.id });
            const durationMs = Date.now() - startedAt;

            if (dispatch.skipped) {
                return {
                    items: [],
                    state: /** @type {MagnetSourceState} */ ({
                        id: task.id,
                        name: task.name,
                        status: "skipped",
                        count: 0,
                        durationMs,
                        error: dispatch.error || "",
                        errorCode: dispatch.errorCode || "UNSUPPORTED",
                        retryRemainingSec: null,
                        targetUrl,
                        warning: "",
                        cached: false,
                    }),
                };
            }

            const normalized = dispatch.items
                .map((item) => normalizeSourceEntry(item, task.id, task.name, targetUrl))
                .filter((item) => item.magnet);

            if (dispatch.partial) {
                // Strict cache discipline: NEVER cache partial results!
                return {
                    items: normalized,
                    state: /** @type {MagnetSourceState} */ ({
                        id: task.id,
                        name: task.name,
                        status: "partial",
                        count: normalized.length,
                        durationMs,
                        error: "",
                        errorCode: "",
                        retryRemainingSec: null,
                        targetUrl,
                        warning: dispatch.warning || "部分结果返回",
                        cached: false,
                    }),
                };
            }

            if (task.cacheScope !== "none") {
                this.sourceCache.set(cacheKey, {
                    expiresAt: Date.now() + (Number(task.cacheTtlMs) || CACHE_TTL.magnet),
                    items: normalized.map((item) => ({ ...item })),
                });
            }

            return {
                items: normalized,
                state: /** @type {MagnetSourceState} */ ({
                    id: task.id,
                    name: task.name,
                    status: "ok",
                    count: normalized.length,
                    durationMs,
                    error: "",
                    errorCode: "",
                    retryRemainingSec: null,
                    targetUrl,
                    warning: "",
                    cached: false,
                }),
            };
        } catch (error) {
            if (ctx.isExternalAborted() && isAbortError(error)) throw error;
            // Strict cache discipline: NEVER cache error/timeout results!
            const classified = isAbortError(error)
                ? { status: /** @type {"timeout"} */ ("timeout"), errorCode: "TIMEOUT", error: "请求超时", retryRemainingSec: null }
                : classifySourceError(error);
            return {
                items: [],
                state: {
                    id: task.id,
                    name: task.name,
                    status: classified.status,
                    count: 0,
                    durationMs: Date.now() - startedAt,
                    error: classified.error,
                    errorCode: classified.errorCode,
                    retryRemainingSec: classified.retryRemainingSec,
                    targetUrl,
                    warning: "",
                    cached: false,
                },
            };
        }
    }

    /** @param {Record<string, any>} task @param {{ primary: string, fallback: string | null, isFc2: boolean }} query @param {{ scope: LifecycleScope, refreshCache: boolean }} ctx */
    async _executeCustomSource(task, query, ctx) {
        const searchUrl = String(task.config.searchUrlTemplate || "").replaceAll("{keyword}", encodeURIComponent(query.primary));
        this.urlPolicy.assertAllowed(searchUrl, { trustClass: "custom-public" });
        const adapter = this._findAdapterWithMethod("magnet.search", "searchCustomSource");
        if (!adapter) {
            return { skipped: true, errorCode: "UNSUPPORTED", error: "当前集成不支持自定义源查询", items: [] };
        }
        const runSearch = async (/** @type {string} */ kw) => adapter.searchCustomSource(task.config, kw, {
            scope: ctx.scope,
            signal: ctx.scope.signal,
            refreshCache: ctx.refreshCache,
        });
        let raw = await runSearch(query.primary);
        if (Array.isArray(raw) && !raw.length && query.isFc2 && query.fallback) {
            raw = await runSearch(query.fallback);
        }
        return this._unwrapAdapterResponse(raw);
    }

    /** @param {Record<string, any>} task @param {{ primary: string, fallback: string | null, isFc2: boolean }} query @param {{ scope: LifecycleScope, refreshCache: boolean, movieRef?: MagnetRecord }} ctx */
    async _executeJavdbSource(task, query, ctx) {
        const javdbAdapter = this._getJavdbAdapter();
        const movieId = ctx.movieRef?.movieId ? String(ctx.movieRef.movieId) : "";
        const javdbMovieRef = {
            ...(ctx.movieRef && typeof ctx.movieRef === "object" ? ctx.movieRef : {}),
            carNum: query.primary,
            ...(movieId ? { movieId } : {}),
            ...(task.baseUrl ? { baseUrl: task.baseUrl } : {}),
        };
        if (typeof javdbAdapter?.searchMagnets === "function") {
            const raw = await javdbAdapter.searchMagnets(javdbMovieRef, {
                baseUrl: task.baseUrl,
                scope: ctx.scope,
                signal: ctx.scope.signal,
                refreshCache: ctx.refreshCache,
            });
            return this._unwrapAdapterResponse(raw);
        }

        const torrentFallback = this._findMagnetSearchAdapter("javdb");
        if (torrentFallback) {
            const raw = await torrentFallback.search("javdb", query.primary, {
                baseUrl: task.baseUrl,
                scope: ctx.scope,
                signal: ctx.scope.signal,
                refreshCache: ctx.refreshCache,
            });
            return this._unwrapAdapterResponse(raw);
        }

        const hasWebFallback = typeof javdbAdapter?.fetchWebMagnets === "function" || typeof javdbAdapter?.searchWebMagnets === "function";
        if (!javdbAdapter || (typeof javdbAdapter.resolveMovie !== "function" && !hasWebFallback)) {
            return { skipped: true, errorCode: "UNSUPPORTED", error: "JavDB 跨站磁力集成未就绪", items: [] };
        }

        /** @type {unknown} */
        let apiError = null;
        if (typeof javdbAdapter.listMagnets === "function") {
            try {
                let movieRef = ctx.movieRef?.providerId === "javdb" && ctx.movieRef?.movieId ? ctx.movieRef : null;
                if (!movieRef && typeof javdbAdapter.resolveMovie === "function") {
                    for (const alias of buildJavdbSearchAliases(query.primary)) {
                        throwIfAborted(ctx.scope.signal);
                        movieRef = await javdbAdapter.resolveMovie({ carNum: alias }, { scope: ctx.scope });
                        if (movieRef?.movieId) break;
                    }
                }
                if (movieRef?.movieId) {
                    const list = await javdbAdapter.listMagnets(movieRef, { scope: ctx.scope });
                    if (Array.isArray(list) && list.length) {
                        return { items: list };
                    }
                }
            } catch (error) {
                if (isAbortError(error)) throw error;
                apiError = error;
            }
        }

        if (typeof javdbAdapter.fetchWebMagnets === "function") {
            const raw = await javdbAdapter.fetchWebMagnets(javdbMovieRef, {
                baseUrl: task.baseUrl,
                scope: ctx.scope,
                signal: ctx.scope.signal,
                refreshCache: ctx.refreshCache,
            });
            return this._unwrapAdapterResponse(raw);
        }

        if (typeof javdbAdapter.searchWebMagnets === "function") {
            const raw = await javdbAdapter.searchWebMagnets(query.primary, {
                baseUrl: task.baseUrl,
                scope: ctx.scope,
                signal: ctx.scope.signal,
                refreshCache: ctx.refreshCache,
            });
            return this._unwrapAdapterResponse(raw);
        }

        if (apiError) throw apiError;
        return { items: [] };
    }

    /** @param {Record<string, any>} task @param {{ primary: string, fallback: string | null, isFc2: boolean }} query @param {{ scope: LifecycleScope, refreshCache: boolean }} ctx */
    async _executeTorrentSource(task, query, ctx) {
        const adapter = this._findMagnetSearchAdapter(task.id);
        if (!adapter || typeof adapter.search !== "function") {
            return { skipped: true, errorCode: "UNSUPPORTED", error: `当前集成不支持来源 ${task.id}`, items: [] };
        }
        const searchOpts = {
            baseUrl: task.baseUrl,
            scope: ctx.scope,
            signal: ctx.scope.signal,
            refreshCache: ctx.refreshCache,
            ...(query.fallback ? { fallbackKeyword: query.fallback } : {}),
        };
        let raw = await adapter.search(task.id, query.primary, searchOpts);
        if (Array.isArray(raw) && !raw.length && query.isFc2 && query.fallback) {
            raw = await adapter.search(task.id, query.fallback, searchOpts);
        }
        return this._unwrapAdapterResponse(raw);
    }

    /** @param {unknown} raw */
    _unwrapAdapterResponse(raw) {
        if (Array.isArray(raw)) return { items: raw };
        if (raw && typeof raw === "object") {
            const obj = /** @type {Record<string, any>} */ (raw);
            return {
                items: Array.isArray(obj.items) ? obj.items : [],
                partial: Boolean(obj.partial || obj.status === "partial"),
                warning: String(obj.warning || ""),
            };
        }
        return { items: [] };
    }

    /** @param {{ keyword: string, nativeRows: MagnetRecord[], sourceTasks: MagnetRecord[], sourceStates: Record<string, MagnetSourceState>, sourceOutputs: Record<string, MagnetRecord[]>, sortMode: string, includeHidden: boolean, settings: Readonly<Record<string, any>>, tagRules?: MagnetRecord[], filterRules?: MagnetRecord[], movieRef?: MagnetRecord }} params */
    _composeSnapshot(params) {
        const rawEntries = [
            ...params.nativeRows,
            ...params.sourceTasks.flatMap((task) => params.sourceOutputs[task.id] ?? []),
        ];
        const merged = mergeAggregatedMagnets(rawEntries);
        const ruled = this.applyRules(merged, {
            settings: params.settings,
            tagRules: params.tagRules,
            filterRules: params.filterRules,
        });
        const sortedAll = this.sortResults(ruled, params.sortMode);
        const visibleItems = params.includeHidden ? sortedAll : sortedAll.filter((item) => !item.hidden);
        const statesCopy = Object.fromEntries(
            Object.entries(params.sourceStates).map(([id, state]) => [id, { ...state }]),
        );
        const completedCount = Object.values(statesCopy).filter((state) => state.status !== "pending").length;
        const totalCount = params.sourceTasks.length;

        return {
            keyword: params.keyword,
            items: visibleItems,
            allItems: sortedAll,
            hiddenCount: sortedAll.length - sortedAll.filter((item) => !item.hidden).length,
            sourceStates: statesCopy,
            sources: Object.fromEntries(Object.entries(params.sourceOutputs).map(([id, list]) => [id, [...list]])),
            nativeRows: [...params.nativeRows],
            completedCount,
            totalCount,
            done: completedCount === totalCount,
            sortMode: params.sortMode,
            includeHidden: params.includeHidden,
            ...(params.movieRef ? { movieRef: params.movieRef } : {}),
        };
    }
}
