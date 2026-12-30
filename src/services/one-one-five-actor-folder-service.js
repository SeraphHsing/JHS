// @ts-check

import { isAbortError } from "../core/jhs-error.js";
import { LifecycleScope } from "../core/lifecycle-scope.js";
import {
    ACTOR_STRONG_MATCH_SCORE,
    buildActorSearchVariants,
    extractActorsFromDetailText,
    filterActorFolderEntries,
    isPathUnderPrefix,
    isUnderDefaultDownloadPath,
    normActorFolderName,
    parseMultilineActorAliases,
    rankAndPickActorCandidates,
} from "../core/one-one-five-actor-match.js";

export const ACTOR_FOLDER_CACHE_TTL_MS = 60_000;
export const ACTOR_FOLDER_CIRCUIT_BREAKER_MS = 120_000;
export const ACTOR_SEARCH_PAGE_LIMIT = 50;
export const ACTOR_SEARCH_MAX_PAGES = 2;
export const MAX_PATH_VERIFY_IDS_PER_CALL = 24;

const POSITIVE_OR_ZERO_CID_RE = /^\d+$/;
const ACCOUNT_CHANGED_CODE = "SUBMISSION_ACCOUNT_CHANGED";
const AUTH_ERROR_CODES = new Set(["AUTH_REQUIRED", "LOGIN_REQUIRED"]);

/** @typedef {import("../core/one-one-five-actor-match.js").ActorAliasGraph} ActorAliasGraph */
/** @typedef {import("../core/one-one-five-actor-match.js").ActorFolderEntry} ActorFolderEntry */
/** @typedef {import("../core/one-one-five-actor-match.js").ActorFolderCandidate} ActorFolderCandidate */
/** @typedef {"root" | "global"} ActorFolderSearchMode */
/** @typedef {"matched" | "empty" | "root-missing" | "root-invalid" | "truncated" | "circuit-open" | "error"} ActorFolderMatchStatus */
/** @typedef {{ selfOrExcluded: number, codeFolder: number, downloadFolder: number, unverified: number, total: number }} ActorFolderFilteredOut */
/** @typedef {{ path: string, ancestorIds: string[], hasValidBreadcrumbs: boolean }} ActorFolderMeta */
/** @typedef {{ status: ActorFolderMatchStatus, candidates: ActorFolderCandidate[], matchedActor: string, strong: boolean, mode: ActorFolderSearchMode, truncated?: boolean, error?: string, filteredOut?: ActorFolderFilteredOut, pathUnverified?: boolean }} ActorFolderMatchResult */
/** @typedef {{ folderId: string, parentFolderId: string, name: string, createTime?: string }} CachedFolderItem */
/** @typedef {{ items: readonly CachedFolderItem[], hasMore: boolean }} CachedSearchPage */
/** @typedef {{ exists: boolean, folderId: string | null, path: string }} CachedRootResolution */
/** @typedef {{ uncachedCount: number, limit: number, pathUnverified: boolean, sawTruncated: boolean }} PathVerifyBudget */

/**
 * @typedef {{
 *   searchFolders: (integrationId: string, keyword: string, context?: Record<string, any>) => Promise<{ items?: readonly any[], hasMore?: boolean }>,
 *   ensureFolderPath: (integrationId: string, path: string, context?: Record<string, any>) => Promise<{ exists?: boolean, folderId?: string | null, path?: string }>,
 *   listDirectory?: (integrationId: string, folderId: string, context?: Record<string, any>) => Promise<{ path?: string, breadcrumbs?: readonly { folderId?: string | number, cid?: string | number, name?: string }[] }>,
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
 *   excludeFolderIds?: ReadonlySet<string | number> | readonly (string | number)[],
 *   excludeSubtreeRootIds?: ReadonlySet<string | number> | readonly (string | number)[],
 *   excludeCodeFolders?: boolean,
 *   strictExclude?: boolean,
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
    const trimmed = String(value).trim();
    if (!trimmed) return "";
    return POSITIVE_OR_ZERO_CID_RE.test(trimmed) ? (trimmed.replace(/^0+/, "") || "0") : trimmed;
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

/** @param {ReadonlySet<string | number> | readonly (string | number)[] | null | undefined} ids @returns {Set<string>} */
function toNormalizedIdSet(ids) {
    /** @type {Set<string>} */
    const out = new Set();
    const raw = ids instanceof Set ? ids : (Array.isArray(ids) ? ids : []);
    for (const id of raw) {
        const normalized = normalizeFolderId(id);
        if (normalized) out.add(normalized);
    }
    return out;
}

/** @param {readonly unknown[]} ids @returns {string[]} */
function dedupeNonZero(ids) {
    /** @type {string[]} */
    const out = [];
    /** @type {Set<string>} */
    const seen = new Set();
    for (const raw of ids) {
        const id = normalizeFolderId(raw);
        if (!id || id === "0" || seen.has(id)) continue;
        seen.add(id);
        out.push(id);
    }
    return out;
}

/** @param {readonly string[]} left @param {readonly string[]} right @returns {boolean} */
function arraysEqual(left, right) {
    if (left.length !== right.length) return false;
    for (let i = 0; i < left.length; i += 1) {
        if (left[i] !== right[i]) return false;
    }
    return true;
}

/** @param {{ path?: string, ancestorIds?: readonly string[], hasValidBreadcrumbs?: boolean } | null | undefined} meta @returns {boolean} */
function isMetaPathValid(meta) {
    return typeof meta?.path === "string" && meta.path.trim().startsWith("/");
}

/** @param {{ path?: string, ancestorIds?: readonly string[], hasValidBreadcrumbs?: boolean }} meta @returns {ActorFolderMeta} */
function cloneMeta(meta) {
    return {
        path: typeof meta.path === "string" ? meta.path : "",
        ancestorIds: Array.isArray(meta.ancestorIds) ? [...meta.ancestorIds] : [],
        hasValidBreadcrumbs: meta.hasValidBreadcrumbs === true,
    };
}

/**
 * Strictly validate breadcrumbs: non-empty array, every normalized id is a strictly positive integer,
 * and last normalized id matches normalized targetFolderId.
 * @param {unknown} rawBreadcrumbs
 * @param {string} targetFolderId
 * @returns {{ ancestorIds: string[], hasValidBreadcrumbs: boolean }}
 */
function parseBreadcrumbs(rawBreadcrumbs, targetFolderId) {
    const targetId = normalizeFolderId(targetFolderId);
    if (!POSITIVE_OR_ZERO_CID_RE.test(targetId) || targetId === "0") {
        return { ancestorIds: [], hasValidBreadcrumbs: false };
    }
    if (!Array.isArray(rawBreadcrumbs) || rawBreadcrumbs.length === 0) {
        return { ancestorIds: [], hasValidBreadcrumbs: false };
    }
    /** @type {string[]} */
    const chain = [];
    for (const entry of rawBreadcrumbs) {
        if (!entry || typeof entry !== "object") {
            return { ancestorIds: [], hasValidBreadcrumbs: false };
        }
        const record = /** @type {Record<string, any>} */ (entry);
        const id = normalizeFolderId(record.folderId ?? record.cid);
        if (!POSITIVE_OR_ZERO_CID_RE.test(id) || id === "0") {
            return { ancestorIds: [], hasValidBreadcrumbs: false };
        }
        chain.push(id);
    }
    if (chain[chain.length - 1] !== targetId) {
        return { ancestorIds: [], hasValidBreadcrumbs: false };
    }
    return {
        ancestorIds: dedupeNonZero(chain.filter((id) => id !== targetId)),
        hasValidBreadcrumbs: true,
    };
}

/**
 * Reconcile codeFolder count against folders exempted by later actors so a matched folder
 * is never simultaneously reported as excluded.
 * @param {ActorFolderFilteredOut} filteredOut
 * @param {ReadonlySet<string>} codeFolderExcludedIds
 * @param {ReadonlySet<string>} exemptedFromCodeIds
 * @returns {ActorFolderFilteredOut}
 */
function finalizeFilteredOut(filteredOut, codeFolderExcludedIds, exemptedFromCodeIds) {
    let codeFolder = 0;
    for (const fid of codeFolderExcludedIds) {
        if (!exemptedFromCodeIds.has(fid)) codeFolder += 1;
    }
    return { ...filteredOut, codeFolder };
}

/** @returns {ActorFolderFilteredOut} */
function createEmptyFilteredOut() {
    return {
        selfOrExcluded: 0,
        codeFolder: 0,
        downloadFolder: 0,
        unverified: 0,
        total: 0,
    };
}

/**
 * Attach filteredOut only when total > 0 and pathUnverified only when true.
 * @param {ActorFolderMatchResult} result
 * @param {ActorFolderFilteredOut} filteredOut
 * @param {boolean} pathUnverified
 * @returns {ActorFolderMatchResult}
 */
function attachOptionalMeta(result, filteredOut, pathUnverified) {
    const total = filteredOut.selfOrExcluded + filteredOut.codeFolder + filteredOut.downloadFolder + filteredOut.unverified;
    if (total > 0) {
        result.filteredOut = {
            selfOrExcluded: filteredOut.selfOrExcluded,
            codeFolder: filteredOut.codeFolder,
            downloadFolder: filteredOut.downloadFolder,
            unverified: filteredOut.unverified,
            total,
        };
    }
    if (pathUnverified) {
        result.pathUnverified = true;
    }
    return result;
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

/** @param {unknown} error @param {AbortSignal | undefined} signal @param {any} scope @returns {boolean} */
function isFatalMatchError(error, signal, scope) {
    return isAbortError(error)
        || isAccountChangedError(error)
        || isAuthFailure(error)
        || Boolean(signal?.aborted)
        || Boolean(scope?.signal?.aborted)
        || Boolean(scope?.disposed);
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

/** @param {readonly ActorFolderCandidate[]} candidates @returns {ActorFolderCandidate[]} */
function cloneCandidates(candidates) {
    return candidates.map((candidate) => {
        const copy = { ...candidate };
        if (Array.isArray(candidate.ancestorIds)) {
            copy.ancestorIds = [...candidate.ancestorIds];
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
     * Resolve path and strictly validated ancestor chain for a single folder id.
     * Shares the 60s account-isolated singleflight cache with matchActors.
     * @param {string | number} folderId
     * @param {{ accountId?: string, scope?: any, signal?: AbortSignal }} [options]
     * @returns {Promise<ActorFolderMeta>}
     * @throws {Error} 鉴权失效（AUTH_REQUIRED/LOGIN_REQUIRED）、账号切换（SUBMISSION_ACCOUNT_CHANGED）或中止（AbortError/ABORTED）时原样 reject，永不吞错或写入缓存。
     */
    async resolveFolderMeta(folderId, { accountId = "", scope, signal } = {}) {
        const fid = normalizeFolderId(folderId);
        const effectiveSignal = signal ?? scope?.signal;
        let activeAccountId = normalizeAccountId(accountId);
        activeAccountId = await this.#verifyLiveAccount(activeAccountId, scope, effectiveSignal);
        const accountKey = activeAccountId || "default";
        if (!fid) {
            return { path: "", ancestorIds: [], hasValidBreadcrumbs: false };
        }
        const metaById = await this.#resolveFolderMeta([fid], accountKey, activeAccountId, scope, effectiveSignal, null);
        const meta = metaById.get(fid);
        return meta ? cloneMeta(meta) : { path: "", ancestorIds: [], hasValidBreadcrumbs: false };
    }

    /**
     * Resolve folder path and strictly validated breadcrumbs via cached singleflight.
     * Falls back once to resolveFolderPaths only when listDirectory is missing or throws a non-fatal error.
     * @param {readonly string[]} folderIds
     * @param {string} accountKey
     * @param {string} activeAccountId
     * @param {any} scope
     * @param {AbortSignal | undefined} signal
     * @param {PathVerifyBudget | null} budgetState
     * @param {Map<string, ActorFolderMeta>} [memo]
     * @returns {Promise<Map<string, ActorFolderMeta>>}
     */
    async #resolveFolderMeta(folderIds, accountKey, activeAccountId, scope, signal, budgetState, memo) {
        /** @type {Map<string, ActorFolderMeta>} */
        const metaById = new Map();
        const uniqueIds = [...new Set(folderIds.map((id) => normalizeFolderId(id)).filter(Boolean))];
        for (const fid of uniqueIds) {
            if (memo?.has(fid)) {
                metaById.set(fid, cloneMeta(/** @type {ActorFolderMeta} */ (memo.get(fid))));
                continue;
            }
            const cacheKey = `${accountKey}\0meta\0${fid}`;
            const cached = this.#cache.get(cacheKey);
            const isCacheHit = Boolean(cached && this.#now() < cached.expiresAt);
            if (!isCacheHit && !this.#inFlight.has(cacheKey) && budgetState) {
                if (budgetState.uncachedCount >= budgetState.limit) {
                    budgetState.pathUnverified = true;
                    budgetState.sawTruncated = true;
                    const unverified = { path: "", ancestorIds: [], hasValidBreadcrumbs: false };
                    metaById.set(fid, unverified);
                    memo?.set(fid, cloneMeta(unverified));
                    continue;
                }
                budgetState.uncachedCount += 1;
            }

            const resolved = await this.#withCachedSingleflight(
                cacheKey,
                accountKey,
                async (sharedScope) => {
                    this.#assertNotAborted(sharedScope.signal, sharedScope);
                    if (typeof this.#offline?.listDirectory === "function") {
                        try {
                            const dir = await this.#offline.listDirectory("one115", fid, {
                                scope: sharedScope,
                                signal: sharedScope.signal,
                            });
                            await this.#verifyLiveAccount(activeAccountId, sharedScope, sharedScope.signal);
                            const path = typeof dir?.path === "string" ? dir.path.trim() : "";
                            const { ancestorIds, hasValidBreadcrumbs } = parseBreadcrumbs(dir?.breadcrumbs, fid);
                            return Object.freeze({
                                path,
                                ancestorIds: Object.freeze(ancestorIds),
                                hasValidBreadcrumbs,
                                degraded: false,
                            });
                        } catch (error) {
                            if (isFatalMatchError(error, sharedScope.signal, sharedScope)) {
                                throw error;
                            }
                            this.#logger?.debug?.("[actor-folder] listDirectory failed, falling back to resolveFolderPaths", { folderId: fid, error });
                        }
                    }

                    if (typeof this.#resolveFolderPaths === "function") {
                        try {
                            const pathMap = await this.#resolveFolderPaths([fid], {
                                scope: sharedScope,
                                expectedAccountId: activeAccountId || undefined,
                            });
                            await this.#verifyLiveAccount(activeAccountId, sharedScope, sharedScope.signal);
                            const fallbackPath = pathMap && typeof pathMap === "object" && typeof pathMap[fid] === "string"
                                ? pathMap[fid].trim()
                                : "";
                            return Object.freeze({
                                path: fallbackPath,
                                ancestorIds: Object.freeze([]),
                                hasValidBreadcrumbs: false,
                                degraded: true,
                            });
                        } catch (fallbackError) {
                            if (isFatalMatchError(fallbackError, sharedScope.signal, sharedScope)) {
                                throw fallbackError;
                            }
                            this.#logger?.debug?.("[actor-folder] resolveFolderPaths fallback degraded", { folderId: fid, error: fallbackError });
                        }
                    }
                    return Object.freeze({
                        path: "",
                        ancestorIds: Object.freeze([]),
                        hasValidBreadcrumbs: false,
                        degraded: true,
                    });
                },
                (value) => value.hasValidBreadcrumbs === true && isMetaPathValid(value),
                signal,
                scope,
            );

            if (resolved.degraded && budgetState) {
                budgetState.pathUnverified = true;
            }
            const copy = cloneMeta(resolved);
            metaById.set(fid, copy);
            memo?.set(fid, cloneMeta(copy));
        }
        return metaById;
    }

    /**
     * Filter and rank candidates for a single actor using shared actor-match filtering rules
     * with the actor's full search variants and deduplicated filteredOut accounting.
     * @param {string} actor
     * @param {readonly ActorFolderEntry[]} folders
     * @param {{
     *   aliasGraph: ActorAliasGraph,
     *   variants: readonly string[],
     *   maxResults?: number,
     *   defaultDownloadFolderId: string,
     *   excludeFolderIds: ReadonlySet<string>,
     *   excludeSubtreeRootIds: ReadonlySet<string>,
     *   excludeCodeFolders: boolean,
     *   countedStage1Ids: Set<string>,
     *   codeFolderExcludedIds: Set<string>,
     *   exemptedFromCodeIds: Set<string>,
     *   filteredOut: ActorFolderFilteredOut,
     * }} ctx
     */
    #pickForActor(actor, folders, ctx) {
        const filterOpts = {
            excludeFolderIds: ctx.excludeFolderIds,
            excludeSubtreeRootIds: ctx.excludeSubtreeRootIds,
            excludeCodeFolders: ctx.excludeCodeFolders,
            excludeDefaultDownload: true,
            defaultDownloadFolderId: ctx.defaultDownloadFolderId,
            variants: ctx.variants,
        };
        const { kept } = filterActorFolderEntries(folders, filterOpts);
        const keptIds = new Set(kept.map((item) => normalizeFolderId(item.folderId)));
        for (const fid of keptIds) {
            if (fid) ctx.exemptedFromCodeIds.add(fid);
        }
        for (const entry of folders) {
            const fid = normalizeFolderId(entry?.folderId);
            if (!fid || keptIds.has(fid) || ctx.countedStage1Ids.has(fid)) continue;
            const single = filterActorFolderEntries([entry], filterOpts);
            if (single.stats.codeFolder > 0) {
                ctx.codeFolderExcludedIds.add(fid);
                continue;
            }
            if (single.stats.total > 0) {
                ctx.countedStage1Ids.add(fid);
                ctx.filteredOut.selfOrExcluded += single.stats.selfOrExcluded;
                ctx.filteredOut.downloadFolder += single.stats.downloadFolder;
            }
        }
        if (kept.length === 0) {
            return { matchedActor: "", strong: false, candidates: [] };
        }
        return rankAndPickActorCandidates([actor], kept, {
            aliasGraph: ctx.aliasGraph,
            maxResults: ctx.maxResults,
        });
    }

    /**
     * Stage 2 strict meta verification for picked candidates in both root and global modes.
     * Writes meta.path and meta.ancestorIds as single source of truth on verified candidates.
     * @param {readonly ActorFolderCandidate[]} pickedCandidates
     * @param {{
     *   mode: ActorFolderSearchMode,
     *   accountKey: string,
     *   activeAccountId: string,
     *   scope: any,
     *   signal: AbortSignal | undefined,
     *   budgetState: PathVerifyBudget,
     *   metaMemo: Map<string, ActorFolderMeta>,
     *   defaultDownloadFolderId: string,
     *   dlMeta: ActorFolderMeta | null,
     *   resolvedRootPath: string,
     *   rootStrictChain: readonly string[],
     *   excludeSubtreeRootIds: ReadonlySet<string>,
     *   strictExclude: boolean,
     *   rejectedFolderIds: Set<string>,
     *   filteredOut: ActorFolderFilteredOut,
     * }} ctx
     * @returns {Promise<{ kept: ActorFolderCandidate[], rejectedAny: boolean }>}
     */
    async #verifyPickedCandidates(pickedCandidates, ctx) {
        const ids = pickedCandidates.map((item) => normalizeFolderId(item.folderId)).filter(Boolean);
        const metaById = await this.#resolveFolderMeta(
            ids,
            ctx.accountKey,
            ctx.activeAccountId,
            ctx.scope,
            ctx.signal,
            ctx.budgetState,
            ctx.metaMemo,
        );
        /** @type {ActorFolderCandidate[]} */
        const kept = [];
        let rejectedAny = false;

        for (const candidate of pickedCandidates) {
            const fid = normalizeFolderId(candidate.folderId);
            const meta = metaById.get(fid) ?? { path: "", ancestorIds: [], hasValidBreadcrumbs: false };
            const verified = isMetaPathValid(meta)
                && meta.hasValidBreadcrumbs === true
                && (ctx.defaultDownloadFolderId === "" || isMetaPathValid(ctx.dlMeta));

            if (!verified) {
                ctx.budgetState.pathUnverified = true;
                if (ctx.strictExclude) {
                    if (fid) ctx.rejectedFolderIds.add(fid);
                    ctx.filteredOut.unverified += 1;
                    rejectedAny = true;
                    continue;
                }
            }

            if (meta.ancestorIds.some((id) => id !== ctx.defaultDownloadFolderId && ctx.excludeSubtreeRootIds.has(id))) {
                if (fid) ctx.rejectedFolderIds.add(fid);
                ctx.filteredOut.selfOrExcluded += 1;
                rejectedAny = true;
                continue;
            }

            if (
                isUnderDefaultDownloadPath(meta.path)
                || (ctx.defaultDownloadFolderId !== "" && meta.ancestorIds.includes(ctx.defaultDownloadFolderId))
                || (isMetaPathValid(ctx.dlMeta) && isPathUnderPrefix(meta.path, /** @type {ActorFolderMeta} */ (ctx.dlMeta).path))
            ) {
                if (fid) ctx.rejectedFolderIds.add(fid);
                ctx.filteredOut.downloadFolder += 1;
                rejectedAny = true;
                continue;
            }

            if (ctx.mode === "root" && verified && !arraysEqual(meta.ancestorIds, ctx.rootStrictChain)) {
                if (ctx.strictExclude) {
                    if (fid) ctx.rejectedFolderIds.add(fid);
                    ctx.filteredOut.unverified += 1;
                    ctx.budgetState.pathUnverified = true;
                    rejectedAny = true;
                    continue;
                }
            }

            const copy = cloneCandidates([candidate])[0];
            if (verified) {
                copy.path = meta.path;
                copy.ancestorIds = [...meta.ancestorIds];
            } else {
                if (meta.path) {
                    copy.path = meta.path;
                } else if (ctx.mode === "root" && ctx.resolvedRootPath) {
                    copy.path = joinDirectChildPath(ctx.resolvedRootPath, String(copy.name ?? ""));
                }
                if (meta.hasValidBreadcrumbs) {
                    copy.ancestorIds = [...meta.ancestorIds];
                }
            }
            kept.push(copy);
        }

        return { kept, rejectedAny };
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

            const defaultDownloadFolderId = normalizeFolderId(
                options.defaultDownloadFolderId !== undefined
                    ? options.defaultDownloadFolderId
                    : readSetting(this.#settings, "oneOneFiveOfflineFolderId"),
            );
            const excludeFolderIds = toNormalizedIdSet(options.excludeFolderIds);
            const excludeSubtreeRootIds = toNormalizedIdSet(options.excludeSubtreeRootIds);
            const excludeCodeFolders = options.excludeCodeFolders !== false;
            const strictExclude = options.strictExclude !== false;
            const filteredOut = createEmptyFilteredOut();
            /** @type {PathVerifyBudget} */
            const budgetState = {
                uncachedCount: 0,
                limit: MAX_PATH_VERIFY_IDS_PER_CALL,
                pathUnverified: false,
                sawTruncated: false,
            };
            /** @type {Map<string, ActorFolderMeta>} */
            const metaMemo = new Map();
            /** @type {Set<string>} */
            const countedStage1Ids = new Set();
            /** @type {Set<string>} */
            const codeFolderExcludedIds = new Set();
            /** @type {Set<string>} */
            const exemptedFromCodeIds = new Set();
            /** @type {Set<string>} */
            const rejectedFolderIds = new Set();

            let rootCid = "";
            let resolvedRootPath = normalizedRootPath;
            /** @type {ActorFolderMeta | null} */
            let dlMeta = null;
            /** @type {string[]} */
            let rootStrictChain = [];

            if (mode === "root") {
                const root = await this.#resolveRootFolder(normalizedRootPath, accountKey, activeAccountId, scope, signal);
                this.#assertNotAborted(signal, scope);
                if (!root.exists || !root.folderId) {
                    return { status: "root-missing", candidates: [], matchedActor: "", strong: false, mode };
                }
                rootCid = root.folderId;
                resolvedRootPath = root.path;

                const idsToResolve = defaultDownloadFolderId && defaultDownloadFolderId !== rootCid
                    ? [rootCid, defaultDownloadFolderId]
                    : [rootCid];
                const metaById = await this.#resolveFolderMeta(
                    idsToResolve,
                    accountKey,
                    activeAccountId,
                    scope,
                    signal,
                    budgetState,
                    metaMemo,
                );
                const rootMeta = metaById.get(rootCid) ?? { path: "", ancestorIds: [], hasValidBreadcrumbs: false };
                dlMeta = defaultDownloadFolderId ? (metaById.get(defaultDownloadFolderId) ?? null) : null;
                const effectiveRootPath = isMetaPathValid(rootMeta) ? rootMeta.path.trim() : resolvedRootPath;
                if (isMetaPathValid(rootMeta)) {
                    resolvedRootPath = effectiveRootPath;
                }

                if (
                    isUnderDefaultDownloadPath(effectiveRootPath)
                    || (defaultDownloadFolderId !== "" && (rootCid === defaultDownloadFolderId || rootMeta.ancestorIds.includes(defaultDownloadFolderId)))
                    || (isMetaPathValid(dlMeta) && isPathUnderPrefix(effectiveRootPath, /** @type {ActorFolderMeta} */ (dlMeta).path))
                ) {
                    return { status: "root-invalid", candidates: [], matchedActor: "", strong: false, mode };
                }

                if (
                    strictExclude
                    && (
                        !isMetaPathValid(rootMeta)
                        || !rootMeta.hasValidBreadcrumbs
                        || (defaultDownloadFolderId !== "" && !isMetaPathValid(dlMeta))
                    )
                ) {
                    return { status: "empty", candidates: [], matchedActor: "", strong: false, mode, pathUnverified: true };
                }

                rootStrictChain = dedupeNonZero([...rootMeta.ancestorIds, rootCid]);
                needAccountCheck = true;
            } else if (defaultDownloadFolderId) {
                const metaById = await this.#resolveFolderMeta(
                    [defaultDownloadFolderId],
                    accountKey,
                    activeAccountId,
                    scope,
                    signal,
                    budgetState,
                    metaMemo,
                );
                dlMeta = metaById.get(defaultDownloadFolderId) ?? null;
                needAccountCheck = true;
            }

            const favoriteActresses = await this.#readFavoriteActresses();
            const aliasesText = typeof options.aliasesText === "string" ? options.aliasesText : "";
            const baseAliasGraph = parseMultilineActorAliases(aliasesText, { favoriteActresses });
            /** @type {Record<string, string[]>} */
            const wikiExtraAliases = {};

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
                /** @type {{ matchedActor: string, candidates: ActorFolderCandidate[] } | null} */
                let verifiedWeakForActor = null;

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

                        while (collectedById.size > 0) {
                            const pool = [...collectedById.values()].filter((item) => !rejectedFolderIds.has(normalizeFolderId(item.folderId)));
                            if (pool.length === 0) {
                                verifiedWeakForActor = null;
                                break;
                            }
                            const actorPicked = this.#pickForActor(actor, pool, {
                                aliasGraph,
                                variants,
                                maxResults: options.maxResults,
                                defaultDownloadFolderId,
                                excludeFolderIds,
                                excludeSubtreeRootIds,
                                excludeCodeFolders,
                                countedStage1Ids,
                                codeFolderExcludedIds,
                                exemptedFromCodeIds,
                                filteredOut,
                            });
                            if (actorPicked.candidates.length === 0) {
                                verifiedWeakForActor = null;
                                break;
                            }

                            const verification = await this.#verifyPickedCandidates(actorPicked.candidates, {
                                mode,
                                accountKey,
                                activeAccountId,
                                scope,
                                signal,
                                budgetState,
                                metaMemo,
                                defaultDownloadFolderId,
                                dlMeta,
                                resolvedRootPath,
                                rootStrictChain,
                                excludeSubtreeRootIds,
                                strictExclude,
                                rejectedFolderIds,
                                filteredOut,
                            });
                            if (verification.kept.length === 0) {
                                verifiedWeakForActor = null;
                                continue;
                            }

                            const stillStrong = verification.kept.some(
                                (item) => item.level === "strong" || item.score >= ACTOR_STRONG_MATCH_SCORE,
                            );
                            if (stillStrong) {
                                return attachOptionalMeta({
                                    status: "matched",
                                    candidates: verification.kept,
                                    matchedActor: actorPicked.matchedActor || actor,
                                    strong: true,
                                    mode,
                                }, finalizeFilteredOut(filteredOut, codeFolderExcludedIds, exemptedFromCodeIds), budgetState.pathUnverified);
                            }

                            verifiedWeakForActor = {
                                matchedActor: actorPicked.matchedActor || actor,
                                candidates: verification.kept,
                            };
                            if (verification.rejectedAny) {
                                continue;
                            }
                            break;
                        }

                        if (!result.hasMore) break;
                        if (page === ACTOR_SEARCH_MAX_PAGES - 1) {
                            sawTruncated = true;
                        }
                    }
                }

                if (!firstWeak && verifiedWeakForActor && verifiedWeakForActor.candidates.length > 0) {
                    firstWeak = verifiedWeakForActor;
                }
            }

            const finalFilteredOut = finalizeFilteredOut(filteredOut, codeFolderExcludedIds, exemptedFromCodeIds);

            if (sawTruncated || budgetState.sawTruncated) {
                const candidates = firstWeak ? cloneCandidates(firstWeak.candidates) : [];
                return attachOptionalMeta({
                    status: "truncated",
                    truncated: true,
                    candidates,
                    matchedActor: firstWeak?.matchedActor ?? "",
                    strong: false,
                    mode,
                }, finalFilteredOut, budgetState.pathUnverified);
            }

            if (firstWeak) {
                return attachOptionalMeta({
                    status: "matched",
                    candidates: cloneCandidates(firstWeak.candidates),
                    matchedActor: firstWeak.matchedActor,
                    strong: false,
                    mode,
                }, finalFilteredOut, budgetState.pathUnverified);
            }

            return attachOptionalMeta(
                { status: "empty", candidates: [], matchedActor: "", strong: false, mode },
                finalFilteredOut,
                budgetState.pathUnverified,
            );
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
