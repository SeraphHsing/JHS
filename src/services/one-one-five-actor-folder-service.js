// @ts-check

import { isAbortError } from "../core/jhs-error.js";
import { LifecycleScope } from "../core/lifecycle-scope.js";
import {
    buildActorSearchVariants,
    extractActorsFromDetailText,
    normActorFolderName,
    parseMultilineActorAliases,
    rankAndPickActorCandidates,
} from "../core/one-one-five-actor-match.js";

export const ACTOR_FOLDER_CACHE_TTL_MS = 60_000;
export const ACTOR_FOLDER_CIRCUIT_BREAKER_MS = 120_000;
export const ACTOR_SEARCH_PAGE_LIMIT = 50;
export const ACTOR_SEARCH_MAX_PAGES = 2;

const POSITIVE_OR_ZERO_CID_RE = /^\d+$/;
const DEFAULT_DOWNLOAD_FOLDER_NAMES = new Set(["云下载", "雲下載", "clouddownload"]);
const ACCOUNT_CHANGED_CODE = "SUBMISSION_ACCOUNT_CHANGED";
const AUTH_ERROR_CODES = new Set(["AUTH_REQUIRED", "LOGIN_REQUIRED"]);

/** @typedef {import("../core/one-one-five-actor-match.js").ActorAliasGraph} ActorAliasGraph */
/** @typedef {import("../core/one-one-five-actor-match.js").ActorFolderEntry} ActorFolderEntry */
/** @typedef {import("../core/one-one-five-actor-match.js").ActorFolderCandidate} ActorFolderCandidate */
/** @typedef {"root" | "global"} ActorFolderSearchMode */
/** @typedef {"matched" | "empty" | "root-missing" | "truncated" | "circuit-open" | "error"} ActorFolderMatchStatus */
/** @typedef {{ status: ActorFolderMatchStatus, candidates: ActorFolderCandidate[], matchedActor: string, strong: boolean, mode: ActorFolderSearchMode, truncated?: boolean, error?: string }} ActorFolderMatchResult */
/** @typedef {{ folderId: string, parentFolderId: string, name: string, createTime?: string }} CachedFolderItem */
/** @typedef {{ items: readonly CachedFolderItem[], hasMore: boolean }} CachedSearchPage */
/** @typedef {{ exists: boolean, folderId: string | null, path: string }} CachedRootResolution */

/**
 * @typedef {{
 *   searchFolders: (integrationId: string, keyword: string, context?: Record<string, any>) => Promise<{ items?: readonly any[], hasMore?: boolean }>,
 *   ensureFolderPath: (integrationId: string, path: string, context?: Record<string, any>) => Promise<{ exists?: boolean, folderId?: string | null, path?: string }>,
 *   getAccountIdentity?: (integrationId: string, context?: Record<string, any>) => Promise<{ accountId?: string }>,
 *   checkAccount?: (integrationId: string, context?: Record<string, any>) => Promise<{ authenticated?: boolean, accountId?: string }>,
 * }} ActorFolderOfflinePort
 */
/** @typedef {{ get?: (key: string, fallback?: any) => any }} ActorFolderStoragePort */
/** @typedef {{ get?: (key: string, fallback?: any) => any, [key: string]: any }} ActorFolderSettingsPort */
/** @typedef {{ lookupAliases?: (name: string, options?: { scope?: any, signal?: AbortSignal }) => Promise<string[]> }} ActressInfoPort */
/** @typedef {(folderIds: readonly string[], options?: { scope?: any, expectedAccountId?: string }) => Promise<Record<string, string>>} ResolveFolderPathsFn */
/** @typedef {{ debug?: (...args: any[]) => void, warn?: (...args: any[]) => void }} ActorFolderLoggerPort */
/**
 * @typedef {{
 *   rootPath?: string,
 *   aliasesText?: string,
 *   maxResults?: number,
 *   parseDetailText?: boolean,
 *   detailText?: string,
 *   useWikiAliases?: boolean,
 *   accountId?: string,
 *   defaultDownloadFolderId?: string | number,
 *   scope?: any,
 *   signal?: AbortSignal,
 * }} MatchActorsOptions
 */

/** @param {unknown} value @returns {string} */
function normalizeAccountId(value) {
    return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

/** @param {unknown} value @returns {string} */
function normalizeFolderId(value) {
    if (value == null) return "";
    return String(value).trim();
}

/** @param {unknown} raw @returns {string} */
function normalizeRootPath(raw) {
    if (typeof raw !== "string") return "";
    const trimmed = raw.trim();
    if (!trimmed) return "";
    const segments = trimmed.split(/[\\/]+/).map((segment) => segment.trim()).filter(Boolean);
    return segments.length ? `/${segments.join("/")}` : "/";
}

/** @param {string} rootPath @param {string} name @returns {string} */
function joinDirectChildPath(rootPath, name) {
    const cleanName = name.trim();
    if (!cleanName) return rootPath || "/";
    return rootPath === "/" ? `/${cleanName}` : `${rootPath}/${cleanName}`;
}

/** @param {unknown} name @returns {boolean} */
function isDefaultDownloadFolderName(name) {
    return DEFAULT_DOWNLOAD_FOLDER_NAMES.has(normActorFolderName(name));
}

/** @param {ActorFolderSettingsPort | undefined} settings @param {string} key @returns {unknown} */
function readSetting(settings, key) {
    if (!settings) return undefined;
    if (typeof settings.get === "function") return settings.get(key);
    return settings[key];
}

/** @param {unknown} error @returns {string} */
function getErrorCode(error) {
    if (!error || typeof error !== "object") return "";
    return String(/** @type {Record<string, any>} */ (error).code ?? "");
}

/** @param {unknown} error @param {string} fallback @returns {string} */
function getErrorMessage(error, fallback) {
    if (error instanceof Error && error.message) return error.message;
    if (error && typeof error === "object" && typeof /** @type {Record<string, any>} */ (error).message === "string") {
        const msg = /** @type {Record<string, any>} */ (error).message;
        if (msg) return msg;
    }
    return fallback;
}

/** @param {unknown} error @returns {boolean} */
function isAccountChangedError(error) {
    return getErrorCode(error) === ACCOUNT_CHANGED_CODE;
}

/** @param {unknown} error @returns {boolean} */
function isAuthFailure(error) {
    return AUTH_ERROR_CODES.has(getErrorCode(error));
}

/** @param {string} code @param {string} message @returns {Error & { code: string }} */
function createCodedError(code, message) {
    return Object.assign(new Error(message), { code });
}

/** @param {readonly unknown[]} actors @param {MatchActorsOptions} options @returns {string[]} */
function collectOrderedActors(actors, options) {
    /** @type {string[]} */
    const ordered = [];
    /** @type {Set<string>} */
    const seen = new Set();

    /** @param {unknown} raw */
    const push = (raw) => {
        if (typeof raw !== "string") return;
        const name = raw.trim();
        if (!name) return;
        const norm = normActorFolderName(name) || name.toLowerCase();
        if (seen.has(norm)) return;
        seen.add(norm);
        ordered.push(name);
    };

    if (options.parseDetailText !== false && typeof options.detailText === "string" && options.detailText.trim()) {
        for (const extracted of extractActorsFromDetailText(options.detailText)) {
            push(extracted);
        }
    }
    if (Array.isArray(actors)) {
        for (const actor of actors) push(actor);
    }
    return ordered;
}

/** @param {readonly ActorFolderCandidate[]} candidates @param {string} [rootPath] @returns {ActorFolderCandidate[]} */
function cloneCandidates(candidates, rootPath) {
    return candidates.map((candidate) => {
        const copy = { ...candidate };
        if (rootPath) {
            copy.path = joinDirectChildPath(rootPath, String(copy.name ?? ""));
        }
        return copy;
    });
}

/** @typedef {{ accountKey: string, epoch: string, promise: Promise<any>, scope: LifecycleScope, waiters: number, settled: boolean }} InFlightEntry */

/**
 * Searches 115 actor folders via root-scoped cid search or global search with
 * local parent verification, 60s account-isolated caching, singleflight dedup,
 * and a 120s circuit breaker.
 */
export class OneOneFiveActorFolderService {
    /** @type {ActorFolderOfflinePort} */
    #offline;
    /** @type {ActorFolderStoragePort | undefined} */
    #storage;
    /** @type {ActorFolderSettingsPort | undefined} */
    #settings;
    /** @type {ActressInfoPort | undefined} */
    #actressInfo;
    /** @type {ResolveFolderPathsFn | undefined} */
    #resolveFolderPaths;
    /** @type {Record<string, any> | undefined} */
    #diagnostics;
    /** @type {ActorFolderLoggerPort | undefined} */
    #logger;
    /** @type {() => number} */
    #now;
    /** @type {Map<string, number>} */
    #circuitOpenUntilByAccount = new Map();
    /** @type {number} */
    #globalEpoch = 0;
    /** @type {Map<string, number>} */
    #accountEpochs = new Map();
    /** @type {Map<string, { accountKey: string, expiresAt: number, value: any }>} */
    #cache = new Map();
    /** @type {Map<string, InFlightEntry>} */
    #inFlight = new Map();

    /**
     * @param {{
     *   offline: ActorFolderOfflinePort,
     *   storage?: ActorFolderStoragePort,
     *   settings?: ActorFolderSettingsPort,
     *   actressInfo?: ActressInfoPort,
     *   resolveFolderPaths?: ResolveFolderPathsFn,
     *   diagnostics?: Record<string, any>,
     *   logger?: ActorFolderLoggerPort,
     *   now?: () => number,
     * }} deps
     */
    constructor({ offline, storage, settings, actressInfo, resolveFolderPaths, diagnostics, logger, now = () => Date.now() }) {
        this.#offline = offline;
        this.#storage = storage;
        this.#settings = settings;
        this.#actressInfo = actressInfo;
        this.#resolveFolderPaths = resolveFolderPaths;
        this.#diagnostics = diagnostics;
        this.#logger = logger;
        this.#now = now;
    }

    /** @param {string} accountKey @returns {string} */
    #getEpoch(accountKey) {
        return `${this.#globalEpoch}:${this.#accountEpochs.get(accountKey) ?? 0}`;
    }

    /** @param {string} accountKey @returns {boolean} */
    #isCircuitOpen(accountKey) {
        const openUntil = this.#circuitOpenUntilByAccount.get(accountKey) ?? 0;
        if (openUntil <= 0) return false;
        if (this.#now() < openUntil) return true;
        this.#circuitOpenUntilByAccount.delete(accountKey);
        return false;
    }

    /** @param {string} accountKey @param {string} requestEpoch */
    #tripCircuitBreaker(accountKey, requestEpoch) {
        if (this.#getEpoch(accountKey) !== requestEpoch) return;
        const openUntil = this.#now() + ACTOR_FOLDER_CIRCUIT_BREAKER_MS;
        this.#circuitOpenUntilByAccount.set(accountKey, openUntil);
        this.#diagnostics?.record?.("actor-folder.circuit-open", { accountKey, openUntil });
    }

    /**
     * Clear cached root resolutions and search pages for a single account or all accounts.
     * Bumps the cache epoch so in-flight requests cannot repopulate stale entries.
     * @param {string} [accountId]
     */
    invalidateCache(accountId) {
        const key = normalizeAccountId(accountId);
        if (!key) {
            this.#globalEpoch += 1;
            this.#cache.clear();
            this.#inFlight.clear();
            return;
        }
        this.#accountEpochs.set(key, (this.#accountEpochs.get(key) ?? 0) + 1);
        for (const [cacheKey, entry] of this.#cache) {
            if (entry.accountKey === key) this.#cache.delete(cacheKey);
        }
        for (const [cacheKey, entry] of this.#inFlight) {
            if (entry.accountKey === key) this.#inFlight.delete(cacheKey);
        }
    }

    /**
     * Reset the 120s circuit breaker for one account or all accounts.
     * @param {string} [accountId]
     */
    clearCircuitBreaker(accountId) {
        const key = normalizeAccountId(accountId);
        if (!key) {
            this.#circuitOpenUntilByAccount.clear();
            return;
        }
        this.#circuitOpenUntilByAccount.delete(key);
    }

    /** @param {AbortSignal | undefined} signal @param {any} scope */
    #assertNotAborted(signal, scope) {
        if (signal?.aborted || scope?.signal?.aborted || scope?.disposed) {
            throw createCodedError("ABORTED", "演员目录匹配已取消");
        }
    }

    /**
     * Verify live account identity against the expected account before requests and page/variant transitions.
     * @param {string} expectedAccountId
     * @param {any} scope
     * @param {AbortSignal | undefined} signal
     * @returns {Promise<string>}
     */
    async #verifyLiveAccount(expectedAccountId, scope, signal) {
        this.#assertNotAborted(signal, scope);
        if (typeof this.#offline?.getAccountIdentity === "function") {
            const identity = await this.#offline.getAccountIdentity("one115", { scope });
            this.#assertNotAborted(signal, scope);
            const liveAccountId = normalizeAccountId(identity?.accountId);
            if (expectedAccountId && liveAccountId && liveAccountId !== expectedAccountId) {
                throw createCodedError(ACCOUNT_CHANGED_CODE, "115 账号已切换，已中止演员目录匹配");
            }
            if (expectedAccountId && !liveAccountId) {
                throw createCodedError("AUTH_REQUIRED", "115 未登录或登录态已失效");
            }
            return liveAccountId || expectedAccountId;
        }
        if (typeof this.#offline?.checkAccount === "function") {
            const checked = await this.#offline.checkAccount("one115", { scope });
            this.#assertNotAborted(signal, scope);
            if (!checked?.authenticated) {
                throw createCodedError("AUTH_REQUIRED", "115 未登录或登录态已失效");
            }
            const liveAccountId = normalizeAccountId(checked?.accountId);
            if (expectedAccountId && liveAccountId && liveAccountId !== expectedAccountId) {
                throw createCodedError(ACCOUNT_CHANGED_CODE, "115 账号已切换，已中止演员目录匹配");
            }
            return liveAccountId || expectedAccountId;
        }
        return expectedAccountId;
    }

    /**
     * Share one in-flight loader per cacheKey using a ref-counted LifecycleScope so cancelling
     * one caller never aborts other active waiters, while cancelling the last waiter disposes the shared scope.
     * @template T
     * @param {string} cacheKey
     * @param {string} accountKey
     * @param {(sharedScope: LifecycleScope) => Promise<T>} loader
     * @param {(value: T) => boolean} shouldCache
     * @param {AbortSignal | undefined} signal
     * @param {any} callerScope
     * @returns {Promise<T>}
     */
    async #withCachedSingleflight(cacheKey, accountKey, loader, shouldCache, signal, callerScope) {
        const now = this.#now();
        const cached = this.#cache.get(cacheKey);
        if (cached) {
            if (now < cached.expiresAt) return /** @type {T} */ (cached.value);
            this.#cache.delete(cacheKey);
        }
        this.#assertNotAborted(signal, callerScope);

        let entry = this.#inFlight.get(cacheKey);
        if (!entry) {
            const sharedScope = new LifecycleScope(`actor-folder:${cacheKey}`);
            const epoch = this.#getEpoch(accountKey);
            /** @type {InFlightEntry} */
            const created = {
                accountKey,
                epoch,
                promise: /** @type {Promise<any>} */ (Promise.resolve()),
                scope: sharedScope,
                waiters: 0,
                settled: false,
            };
            created.promise = Promise.resolve()
                .then(() => loader(sharedScope))
                .then((value) => {
                    if (this.#getEpoch(accountKey) === epoch && !sharedScope.disposed && !sharedScope.signal.aborted && shouldCache(value)) {
                        this.#cache.set(cacheKey, {
                            accountKey,
                            expiresAt: this.#now() + ACTOR_FOLDER_CACHE_TTL_MS,
                            value,
                        });
                    }
                    return value;
                })
                .finally(() => {
                    created.settled = true;
                    if (this.#inFlight.get(cacheKey) === created) {
                        this.#inFlight.delete(cacheKey);
                    }
                });
            this.#inFlight.set(cacheKey, created);
            entry = created;
        }

        const activeEntry = entry;
        activeEntry.waiters += 1;
        let released = false;
        /** @param {boolean} abortIfLast */
        const releaseWaiter = (abortIfLast) => {
            if (released) return;
            released = true;
            activeEntry.waiters = Math.max(0, activeEntry.waiters - 1);
            if (abortIfLast && activeEntry.waiters === 0 && !activeEntry.settled) {
                if (this.#inFlight.get(cacheKey) === activeEntry) {
                    this.#inFlight.delete(cacheKey);
                }
                activeEntry.scope.dispose();
                // Nobody awaits activeEntry.promise once the last waiter aborts.
                activeEntry.promise.catch((error) => {
                    this.#logger?.debug?.("[actor-folder] aborted in-flight rejected", { error });
                });
            }
        };

        /** @type {AbortSignal[]} */
        const abortSignals = [];
        if (signal) abortSignals.push(signal);
        if (callerScope?.signal && callerScope.signal !== signal) abortSignals.push(callerScope.signal);

        if (abortSignals.length === 0) {
            return activeEntry.promise.finally(() => releaseWaiter(false));
        }

        return new Promise((resolve, reject) => {
            const detachListeners = () => {
                for (const s of abortSignals) s.removeEventListener("abort", onAbort);
            };
            const onAbort = () => {
                detachListeners();
                releaseWaiter(true);
                reject(createCodedError("ABORTED", "演员目录匹配已取消"));
            };
            for (const s of abortSignals) s.addEventListener("abort", onAbort, { once: true });
            activeEntry.promise.then(
                (value) => {
                    detachListeners();
                    releaseWaiter(false);
                    resolve(value);
                },
                (error) => {
                    detachListeners();
                    releaseWaiter(false);
                    reject(error);
                },
            );
        });
    }

    /**
     * Resolve rootPath strictly read-only (`create: false`) with caching and singleflight dedup.
     * Re-verifies the live account after the port resolves so in-flight account switches never poison the cache.
     * @param {string} rootPath
     * @param {string} accountKey
     * @param {string} activeAccountId
     * @param {any} scope
     * @param {AbortSignal | undefined} signal
     * @returns {Promise<CachedRootResolution>}
     */
    async #resolveRootFolder(rootPath, accountKey, activeAccountId, scope, signal) {
        const cacheKey = `${accountKey}\0root-id\0${rootPath}`;
        return this.#withCachedSingleflight(
            cacheKey,
            accountKey,
            async (sharedScope) => {
                const ensured = await this.#offline.ensureFolderPath("one115", rootPath, {
                    create: false,
                    expectedAccountId: activeAccountId || undefined,
                    scope: sharedScope,
                    signal: sharedScope.signal,
                });
                await this.#verifyLiveAccount(activeAccountId, sharedScope, sharedScope.signal);
                const folderId = normalizeFolderId(ensured?.folderId);
                if (!ensured?.exists || !folderId || !POSITIVE_OR_ZERO_CID_RE.test(folderId)) {
                    return Object.freeze({ exists: false, folderId: null, path: rootPath });
                }
                const resolvedPath = normalizeRootPath(ensured.path || rootPath) || rootPath;
                return Object.freeze({ exists: true, folderId, path: resolvedPath });
            },
            (value) => value.exists && Boolean(value.folderId),
            signal,
            scope,
        );
    }

    /**
     * Fetch one search page with 60s caching and singleflight dedup.
     * Re-verifies the live account after the port resolves so in-flight account switches never poison the cache.
     * @param {ActorFolderSearchMode} mode
     * @param {string} accountKey
     * @param {string} activeAccountId
     * @param {string} rootCid
     * @param {string} variant
     * @param {number} offset
     * @param {any} scope
     * @param {AbortSignal | undefined} signal
     * @returns {Promise<CachedSearchPage>}
     */
    async #searchFolderPage(mode, accountKey, activeAccountId, rootCid, variant, offset, scope, signal) {
        const limit = ACTOR_SEARCH_PAGE_LIMIT;
        const scopeKey = mode === "root" ? rootCid : "";
        const cacheKey = `${accountKey}\0${mode}\0${scopeKey}\0${variant}\0${offset}\0${limit}`;
        return this.#withCachedSingleflight(
            cacheKey,
            accountKey,
            async (sharedScope) => {
                /** @type {Record<string, any>} */
                const searchOptions = mode === "root"
                    ? { cid: rootCid, offset, limit, scope: sharedScope, signal: sharedScope.signal }
                    : { offset, limit, scope: sharedScope, signal: sharedScope.signal };
                const response = await this.#offline.searchFolders("one115", variant, searchOptions);
                await this.#verifyLiveAccount(activeAccountId, sharedScope, sharedScope.signal);
                const rawItems = Array.isArray(response?.items) ? response.items : [];
                /** @type {CachedFolderItem[]} */
                const items = [];
                for (const raw of rawItems) {
                    if (!raw || typeof raw !== "object") continue;
                    const folderId = normalizeFolderId(raw.folderId);
                    const name = typeof raw.name === "string" ? raw.name : "";
                    if (!folderId || !name) continue;
                    const parentFolderId = normalizeFolderId(raw.parentFolderId);
                    const createTime = typeof raw.createTime === "string" ? raw.createTime : undefined;
                    items.push(Object.freeze({ folderId, parentFolderId, name, ...(createTime ? { createTime } : {}) }));
                }
                return Object.freeze({ items: Object.freeze(items), hasMore: response?.hasMore === true });
            },
            () => true,
            signal,
            scope,
        );
    }

    /** @returns {Promise<unknown>} */
    async #readFavoriteActresses() {
        if (typeof this.#storage?.get !== "function") return [];
        try {
            const value = await this.#storage.get("favorite_actresses", []);
            return value ?? [];
        } catch (error) {
            this.#logger?.debug?.("[actor-folder] favorite_actresses read degraded", { error });
            return [];
        }
    }

    /**
     * Pick best candidate set for a single actor, filtering default download folders in global mode
     * unless doing so would leave zero candidates.
     * @param {string} actor
     * @param {readonly ActorFolderEntry[]} folders
     * @param {{ mode: ActorFolderSearchMode, aliasGraph: ActorAliasGraph, maxResults?: number, defaultDownloadFolderId: string }} ctx
     */
    #pickForActor(actor, folders, ctx) {
        const unfiltered = rankAndPickActorCandidates([actor], folders, {
            aliasGraph: ctx.aliasGraph,
            maxResults: ctx.maxResults,
        });
        if (ctx.mode !== "global" || unfiltered.candidates.length === 0) {
            return unfiltered;
        }
        /** @type {Set<string>} */
        const excludeFolderIds = new Set();
        if (ctx.defaultDownloadFolderId) excludeFolderIds.add(ctx.defaultDownloadFolderId);
        for (const folder of folders) {
            if (isDefaultDownloadFolderName(folder.name)) {
                const fid = normalizeFolderId(folder.folderId);
                if (fid) excludeFolderIds.add(fid);
            }
        }
        if (excludeFolderIds.size === 0) return unfiltered;
        const filtered = rankAndPickActorCandidates([actor], folders, {
            aliasGraph: ctx.aliasGraph,
            maxResults: ctx.maxResults,
            excludeFolderIds,
        });
        return filtered.candidates.length > 0 ? filtered : unfiltered;
    }

    /**
     * Enrich final global-mode candidates via the injected resolveFolderPaths callback without failing on errors.
     * @param {ActorFolderCandidate[]} candidates
     * @param {string} activeAccountId
     * @param {any} scope
     * @param {AbortSignal | undefined} signal
     * @returns {Promise<ActorFolderCandidate[]>}
     */
    async #enrichGlobalPaths(candidates, activeAccountId, scope, signal) {
        if (!candidates.length || typeof this.#resolveFolderPaths !== "function") {
            return candidates;
        }
        const ids = [...new Set(candidates.map((item) => normalizeFolderId(item.folderId)).filter(Boolean))];
        if (!ids.length) return candidates;
        try {
            const pathMap = await this.#resolveFolderPaths(ids, {
                scope,
                expectedAccountId: activeAccountId || undefined,
            });
            await this.#verifyLiveAccount(activeAccountId, scope, signal);
            if (!pathMap || typeof pathMap !== "object") return candidates;
            return candidates.map((candidate) => {
                const fid = normalizeFolderId(candidate.folderId);
                const resolved = fid && typeof pathMap[fid] === "string" ? pathMap[fid].trim() : "";
                return resolved ? { ...candidate, path: resolved } : candidate;
            });
        } catch (error) {
            if (isAbortError(error) || isAccountChangedError(error) || isAuthFailure(error) || signal?.aborted || scope?.signal?.aborted || scope?.disposed) {
                throw error;
            }
            this.#logger?.debug?.("[actor-folder] resolveFolderPaths degraded", { error });
            return candidates;
        }
    }

    /**
     * Match actor names against 115 folders using root-scoped cid search or global search.
     * @param {readonly unknown[]} actors
     * @param {MatchActorsOptions} [options]
     * @returns {Promise<ActorFolderMatchResult>}
     */
    async matchActors(actors, options = {}) {
        const normalizedRootPath = normalizeRootPath(options.rootPath);
        /** @type {ActorFolderSearchMode} */
        const mode = normalizedRootPath ? "root" : "global";
        const signal = options.signal ?? options.scope?.signal;
        const scope = options.scope;

        let activeAccountId = normalizeAccountId(options.accountId);
        let accountKey = activeAccountId || "default";

        if (signal?.aborted || scope?.signal?.aborted || scope?.disposed) {
            return { status: "error", candidates: [], matchedActor: "", strong: false, mode, error: "演员目录匹配已取消" };
        }
        if (this.#isCircuitOpen(accountKey)) {
            return { status: "circuit-open", candidates: [], matchedActor: "", strong: false, mode, error: "115 目录检索熔断中，请稍后重试" };
        }

        const orderedActors = collectOrderedActors(actors, options);
        if (orderedActors.length === 0) {
            return { status: "empty", candidates: [], matchedActor: "", strong: false, mode };
        }

        let requestEpoch = this.#getEpoch(accountKey);

        try {
            const initialAccountKey = accountKey;
            activeAccountId = await this.#verifyLiveAccount(activeAccountId, scope, signal);
            accountKey = activeAccountId || "default";
            if (accountKey !== initialAccountKey && this.#isCircuitOpen(accountKey)) {
                return { status: "circuit-open", candidates: [], matchedActor: "", strong: false, mode, error: "115 目录检索熔断中，请稍后重试" };
            }
            requestEpoch = this.#getEpoch(accountKey);
            let needAccountCheck = false;

            let rootCid = "";
            let resolvedRootPath = normalizedRootPath;
            if (mode === "root") {
                const root = await this.#resolveRootFolder(normalizedRootPath, accountKey, activeAccountId, scope, signal);
                this.#assertNotAborted(signal, scope);
                if (!root.exists || !root.folderId) {
                    return { status: "root-missing", candidates: [], matchedActor: "", strong: false, mode };
                }
                rootCid = root.folderId;
                resolvedRootPath = root.path;
                needAccountCheck = true;
            }

            const favoriteActresses = await this.#readFavoriteActresses();
            const aliasesText = typeof options.aliasesText === "string" ? options.aliasesText : "";
            const baseAliasGraph = parseMultilineActorAliases(aliasesText, { favoriteActresses });
            /** @type {Record<string, string[]>} */
            const wikiExtraAliases = {};
            const defaultDownloadFolderId = normalizeFolderId(
                options.defaultDownloadFolderId !== undefined
                    ? options.defaultDownloadFolderId
                    : readSetting(this.#settings, "oneOneFiveOfflineFolderId"),
            );

            let sawTruncated = false;
            /** @type {{ matchedActor: string, candidates: ActorFolderCandidate[] } | null} */
            let firstWeak = null;
            /** @type {Set<string>} */
            const wikiQueried = new Set();

            for (const actor of orderedActors) {
                if (needAccountCheck) {
                    activeAccountId = await this.#verifyLiveAccount(activeAccountId, scope, signal);
                    accountKey = activeAccountId || "default";
                    needAccountCheck = false;
                }

                let aliasGraph = baseAliasGraph;
                const actorNorm = normActorFolderName(actor);
                const hasLocalAliases = baseAliasGraph.get(actor).length > 0;
                if (
                    options.useWikiAliases === true
                    && typeof this.#actressInfo?.lookupAliases === "function"
                    && !hasLocalAliases
                    && actorNorm
                    && !wikiQueried.has(actorNorm)
                ) {
                    wikiQueried.add(actorNorm);
                    try {
                        const fetched = await this.#actressInfo.lookupAliases(actor, { scope, signal });
                        this.#assertNotAborted(signal, scope);
                        needAccountCheck = true;
                        if (Array.isArray(fetched) && fetched.length > 0) {
                            wikiExtraAliases[actor] = fetched.filter((item) => typeof item === "string" && item.trim());
                            aliasGraph = parseMultilineActorAliases(aliasesText, {
                                favoriteActresses,
                                extraAliases: wikiExtraAliases,
                            });
                        }
                    } catch (error) {
                        if (isAbortError(error) || signal?.aborted || scope?.signal?.aborted || scope?.disposed) throw error;
                        this.#logger?.debug?.("[actor-folder] wiki alias lookup degraded", { actor, error });
                    }
                } else if (Object.keys(wikiExtraAliases).length > 0) {
                    aliasGraph = parseMultilineActorAliases(aliasesText, {
                        favoriteActresses,
                        extraAliases: wikiExtraAliases,
                    });
                }

                const variants = buildActorSearchVariants(actor, aliasGraph);
                if (variants.length === 0) continue;

                /** @type {Map<string, ActorFolderEntry>} */
                const collectedById = new Map();
                /** @type {ReturnType<typeof rankAndPickActorCandidates>} */
                let actorPicked = { matchedActor: "", strong: false, candidates: [] };

                for (const variant of variants) {
                    for (let page = 0; page < ACTOR_SEARCH_MAX_PAGES; page += 1) {
                        if (needAccountCheck) {
                            activeAccountId = await this.#verifyLiveAccount(activeAccountId, scope, signal);
                            accountKey = activeAccountId || "default";
                        }

                        const offset = page * ACTOR_SEARCH_PAGE_LIMIT;
                        const result = await this.#searchFolderPage(mode, accountKey, activeAccountId, rootCid, variant, offset, scope, signal);
                        needAccountCheck = true;
                        this.#assertNotAborted(signal, scope);

                        for (const item of result.items) {
                            if (mode === "root" && item.parentFolderId !== rootCid) {
                                continue;
                            }
                            if (!collectedById.has(item.folderId)) {
                                collectedById.set(item.folderId, { ...item });
                            }
                        }

                        if (collectedById.size > 0) {
                            actorPicked = this.#pickForActor(actor, [...collectedById.values()], {
                                mode,
                                aliasGraph,
                                maxResults: options.maxResults,
                                defaultDownloadFolderId,
                            });
                            if (actorPicked.strong) {
                                const cloned = cloneCandidates(actorPicked.candidates, mode === "root" ? resolvedRootPath : "");
                                const candidates = mode === "root"
                                    ? cloned
                                    : await this.#enrichGlobalPaths(cloned, activeAccountId, scope, signal);
                                return {
                                    status: "matched",
                                    candidates,
                                    matchedActor: actorPicked.matchedActor || actor,
                                    strong: true,
                                    mode,
                                };
                            }
                        }

                        if (!result.hasMore) break;
                        if (page === ACTOR_SEARCH_MAX_PAGES - 1) {
                            sawTruncated = true;
                        }
                    }
                }

                if (!firstWeak && actorPicked.candidates.length > 0) {
                    firstWeak = {
                        matchedActor: actorPicked.matchedActor || actor,
                        candidates: actorPicked.candidates,
                    };
                }
            }

            if (sawTruncated) {
                const cloned = firstWeak ? cloneCandidates(firstWeak.candidates, mode === "root" ? resolvedRootPath : "") : [];
                const candidates = mode === "root" || !cloned.length
                    ? cloned
                    : await this.#enrichGlobalPaths(cloned, activeAccountId, scope, signal);
                return {
                    status: "truncated",
                    truncated: true,
                    candidates,
                    matchedActor: firstWeak?.matchedActor ?? "",
                    strong: false,
                    mode,
                };
            }

            if (firstWeak) {
                const cloned = cloneCandidates(firstWeak.candidates, mode === "root" ? resolvedRootPath : "");
                const candidates = mode === "root"
                    ? cloned
                    : await this.#enrichGlobalPaths(cloned, activeAccountId, scope, signal);
                return {
                    status: "matched",
                    candidates,
                    matchedActor: firstWeak.matchedActor,
                    strong: false,
                    mode,
                };
            }

            return { status: "empty", candidates: [], matchedActor: "", strong: false, mode };
        } catch (error) {
            if (isAbortError(error) || signal?.aborted || scope?.signal?.aborted || scope?.disposed) {
                return {
                    status: "error",
                    candidates: [],
                    matchedActor: "",
                    strong: false,
                    mode,
                    error: getErrorMessage(error, "演员目录匹配已取消"),
                };
            }
            if (isAccountChangedError(error)) {
                return {
                    status: "error",
                    candidates: [],
                    matchedActor: "",
                    strong: false,
                    mode,
                    error: getErrorMessage(error, "115 账号已切换，已中止演员目录匹配"),
                };
            }
            if (isAuthFailure(error)) {
                return {
                    status: "error",
                    candidates: [],
                    matchedActor: "",
                    strong: false,
                    mode,
                    error: getErrorMessage(error, "115 未登录或登录态已失效"),
                };
            }
            this.#tripCircuitBreaker(accountKey, requestEpoch);
            return {
                status: "circuit-open",
                candidates: [],
                matchedActor: "",
                strong: false,
                mode,
                error: getErrorMessage(error, "115 目录检索失败，已开启熔断"),
            };
        }
    }
}
