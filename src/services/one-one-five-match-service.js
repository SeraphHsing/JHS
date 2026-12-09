// @ts-check
import { consumeUntilAbort, waitForSettlement } from "../core/async-settlement.js";
import { JhsError } from "../core/jhs-error.js";
import { normalizeCarNum, assertMovieStateEligible } from "../core/movie-identity.js";
import { mapLimit } from "../core/feature-helpers.js";
import {
    ONE115_SUBTITLE_EXTENSIONS,
    ONE115_VIDEO_EXTENSIONS,
    build115MatchKeywords,
    build115PotPlayerCommand,
    extract115BadgeMeta,
    findSiblingAssets,
    get115LowPriorityReason,
    is115UnnamedMainFeatureCandidate,
    matches115FileName,
    normalize115Keyword,
    rank115Candidates,
} from "../core/one-one-five-file-identity.js";

/** @typedef {{ accountId: string, carNum: string, stage: number, offset: number, matches: any[], mode?: "video" | "all" }} MatchContinuation */
/** @typedef {{ matches: any[], complete: boolean, continuation: MatchContinuation | null }} MatchResult */
/** @typedef {{ exp: number, status: "matched" | "unmatched", count: number, tags: string[], hasHardSub: boolean, hasExtSub: boolean, complete: boolean, mode: "video" | "all" }} SessionBadgeSummary */
/** @typedef {{ origin: string, read: () => string | null, write: (value: string) => void, remove?: () => void }} SessionStoreAdapter */

export const ONE115_BADGE_SESSION_KEY = "jhs_115_badge_session_v1";

const DEFAULT_ACCOUNT_TTL_MS = 180_000;
const DEFAULT_TRANSIENT_COOLDOWN_MS = 30_000;
const AUTH_CIRCUIT_BREAKER_MS = 10 * 60_000;
const SESSION_BADGE_SCHEMA = 1;
const SESSION_BADGE_MAX_ENTRIES = 300;
const SESSION_BADGE_MAX_TTL_MS = 3_600_000;
const MAX_SEARCH_PAGES_PER_KEYWORD = 2;
const MAX_VIDEO_FALLBACK_PAGES = 1;
const INVALID_FILENAME_CHARS = /[\\/:*?"<>|\x00-\x1f]/;
const POTPLAYER_CLIPBOARD_URI = "potplayer:///clipboard";
const ACTIVE_OFFLINE_STATUSES = new Set([0, 1, "0", "1", "等待", "下载中"]);
const VIDEO_EXTENSION_PATTERN = new RegExp(`\\.(?:${ONE115_VIDEO_EXTENSIONS.join("|")})$`, "i");
const SUBTITLE_EXTENSION_PATTERN = new RegExp(`\\.(?:${ONE115_SUBTITLE_EXTENSIONS.join("|")})$`, "i");
const MAX_FALLBACK_MATCHED_FOLDERS = 2;

/** @param {string} key */
function parseMatchCacheKey(key) {
    const firstSep = key.indexOf(":");
    const lastSep = key.lastIndexOf(":");
    if (firstSep < 0) return { accountId: "", mode: "all", carNum: key };
    if (firstSep === lastSep) return { accountId: key.slice(0, firstSep), mode: "all", carNum: key.slice(firstSep + 1) };
    return {
        accountId: key.slice(0, firstSep),
        mode: key.slice(firstSep + 1, lastSep),
        carNum: key.slice(lastSep + 1),
    };
}

/** @param {unknown} raw @param {number} now @returns {SessionBadgeSummary | null} */
function sanitizeSessionBadgeEntry(raw, now) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const item = /** @type {Record<string, any>} */ (raw);
    const exp = Number(item.exp);
    if (!Number.isFinite(exp) || exp <= now) return null;
    const status = item.status === "matched" || item.status === "unmatched" ? item.status : null;
    const mode = item.mode === "video" || item.mode === "all" ? item.mode : null;
    const count = Number(item.count);
    if (!status || !mode || !Number.isInteger(count) || count < 0) return null;
    const tags = Array.isArray(item.tags)
        ? item.tags.filter((/** @type {unknown} */ t) => typeof t === "string" && t.length > 0 && t.length <= 16).slice(0, 4)
        : [];
    return {
        exp,
        status,
        count,
        tags,
        hasHardSub: Boolean(item.hasHardSub),
        hasExtSub: Boolean(item.hasExtSub),
        complete: Boolean(item.complete),
        mode,
    };
}

/** @param {unknown} error */
function isAbortError(error) {
    return error instanceof Error && error.name === "AbortError";
}

/** @param {unknown} error */
function isAuthCircuitError(error) {
    const code = /** @type {any} */ (error)?.code;
    return code === "AUTH_REQUIRED" || code === "LOGIN_REQUIRED";
}

/** @param {unknown} error */
function isAuthError(error) {
    const code = /** @type {any} */ (error)?.code;
    return isAuthCircuitError(error) || code === "SUBMISSION_ACCOUNT_CHANGED";
}

/** @param {unknown} rawUrl */
function sanitizeHttpUrl(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;
    try {
        const parsed = new URL(rawUrl.trim());
        return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
    } catch {
        return null;
    }
}

/** Shared, account-bound matching, playback resolution, and sibling-aware file actions for 115. */
export class OneOneFiveMatchService {
    /** @param {any} offline @param {{clock?: () => number, accountTtlMs?: number, transientCooldownMs?: number, sessionStore?: SessionStoreAdapter | null}} [options] */
    constructor(offline, options = {}) {
        this.offline = offline;
        this.clock = options.clock ?? (() => Date.now());
        /** @type {Map<string, {expires: number, result: MatchResult}>} */ this.cache = new Map();
        /** @type {Map<string, string>} */ this.folderPathCache = new Map();
        /** @type {Map<string, boolean>} */ this.folderSubtitleCache = new Map();
        /** @type {Map<string, boolean>} */ this.movieSubtitleCache = new Map();
        /** @type {Map<string, number>} */ this.movieGenerations = new Map();
        /** @type {Map<string, {controller: AbortController, consumers: number, settled: boolean, promise: Promise<any>}>} */
        this.pendingMatches = new Map();
        this.sessionStore = options.sessionStore ?? null;
        this.accountId = "";
        this.accountTtlMs = typeof options.accountTtlMs === "number" && Number.isFinite(options.accountTtlMs) && options.accountTtlMs >= 0
            ? options.accountTtlMs
            : DEFAULT_ACCOUNT_TTL_MS;
        this.transientCooldownMs = typeof options.transientCooldownMs === "number" && Number.isFinite(options.transientCooldownMs) && options.transientCooldownMs >= 0
            ? options.transientCooldownMs
            : DEFAULT_TRANSIENT_COOLDOWN_MS;
        this.accountVerifiedAt = 0;
        /** @type {{controller: AbortController, consumers: number, settled: boolean, promise: Promise<any>} | null} */
        this.accountPending = null;
        /** @type {{controller: AbortController, consumers: number, settled: boolean, promise: Promise<any>} | null} */
        this.accountVerifyPending = null;
        this.authPausedUntil = 0;
        this.authNoticeDismissed = false;
        this.authEpoch = 0;
        this.transientPausedUntil = 0;
        this.transientReason = "";
        this.consecutiveParseErrors = 0;
        this.generation = 0;
    }

    clearInMemoryState() {
        this.cache.clear();
        this.folderPathCache.clear();
        this.folderSubtitleCache.clear();
        this.movieSubtitleCache.clear();
        this.movieGenerations.clear();
        this.pendingMatches.clear();
        this.accountVerifiedAt = 0;
        this.generation++;
    }

    clear() {
        const previousAccountId = this.accountId;
        this.clearInMemoryState();
        if (previousAccountId) this.clearSessionStoreAccount(previousAccountId);
        else this.clearSessionStoreAll();
    }

    isTransientPaused() {
        return this.transientPausedUntil > this.clock();
    }

    getTransientCircuitState() {
        const paused = this.isTransientPaused();
        return {
            paused,
            pausedUntil: paused ? this.transientPausedUntil : 0,
            reason: paused ? this.transientReason : "",
            consecutiveParseErrors: this.consecutiveParseErrors,
        };
    }

    resetTransientCircuit() {
        this.transientPausedUntil = 0;
        this.transientReason = "";
        this.consecutiveParseErrors = 0;
    }

    /** @param {unknown} error */
    recordTransientFailure(error) {
        if (!error || typeof error !== "object") return;
        const err = /** @type {Record<string, any>} */ (error);
        const code = err.code;
        if (code === "ABORTED" || isAbortError(error) || isAuthCircuitError(error)) return;
        if (code === "RATE_LIMITED" || code === "CIRCUIT_OPEN") {
            this.transientPausedUntil = this.clock() + this.transientCooldownMs;
            this.transientReason = String(err.message || code);
            return;
        }
        if (code === "PARSE_ERROR") {
            this.consecutiveParseErrors += 1;
            if (this.consecutiveParseErrors >= 2) {
                this.transientPausedUntil = this.clock() + this.transientCooldownMs;
                this.transientReason = String(err.message || code);
            }
        }
    }

    isAuthPaused() {
        return this.authPausedUntil > this.clock();
    }

    getAuthCircuitState() {
        const paused = this.isAuthPaused();
        return { paused, pausedUntil: this.authPausedUntil, noticePending: paused && !this.authNoticeDismissed };
    }

    /** Synchronously read current in-memory 115 account authentication state without network requests. */
    getKnownAuthState() {
        if (this.isAuthPaused()) {
            return { status: /** @type {const} */ ("expired"), accountId: "", pausedUntil: this.authPausedUntil };
        }
        if (this.accountId && this.accountVerifiedAt > 0) {
            return { status: /** @type {const} */ ("authenticated"), accountId: this.accountId, verifiedAt: this.accountVerifiedAt };
        }
        return { status: /** @type {const} */ ("unknown"), accountId: "" };
    }

    dismissAuthNotice() {
        this.authNoticeDismissed = true;
    }

    /** @param {{force?: boolean}} [options] */
    tripAuthCircuit(options = {}) {
        const force = options?.force === true;
        this.authEpoch += 1;
        this.accountId = "";
        this.accountVerifiedAt = 0;
        this.accountPending = null;
        this.accountVerifyPending = null;
        this.pendingMatches.clear();
        if (!this.isAuthPaused() || force) {
            this.authPausedUntil = this.clock() + AUTH_CIRCUIT_BREAKER_MS;
            this.authNoticeDismissed = false;
        }
    }

    resetAuthCircuit() {
        this.authPausedUntil = 0;
        this.authNoticeDismissed = false;
    }

    /** @returns {{schema: number, origin: string, accounts: Record<string, Record<string, SessionBadgeSummary>>} | null} */
    readSessionStoreState() {
        if (!this.sessionStore || typeof this.sessionStore.read !== "function") return null;
        const expectedOrigin = String(this.sessionStore.origin || "");
        try {
            const raw = this.sessionStore.read();
            if (!raw) return { schema: SESSION_BADGE_SCHEMA, origin: expectedOrigin, accounts: Object.create(null) };
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
            if (parsed.schema !== SESSION_BADGE_SCHEMA || String(parsed.origin || "") !== expectedOrigin) return null;
            if (!parsed.accounts || typeof parsed.accounts !== "object" || Array.isArray(parsed.accounts)) return null;
            const now = this.clock();
            /** @type {Record<string, Record<string, SessionBadgeSummary>>} */
            const accounts = Object.create(null);
            for (const [accId, rawAccountMap] of Object.entries(parsed.accounts)) {
                if (!accId || !rawAccountMap || typeof rawAccountMap !== "object" || Array.isArray(rawAccountMap)) continue;
                /** @type {Record<string, SessionBadgeSummary>} */
                const cleanMap = Object.create(null);
                for (const [rawCarNum, rawEntry] of Object.entries(rawAccountMap)) {
                    const carNum = normalizeCarNum(rawCarNum);
                    if (!carNum) continue;
                    const entry = sanitizeSessionBadgeEntry(rawEntry, now);
                    if (entry) cleanMap[carNum] = entry;
                }
                if (Object.keys(cleanMap).length > 0) accounts[accId] = cleanMap;
            }
            return { schema: SESSION_BADGE_SCHEMA, origin: expectedOrigin, accounts };
        } catch {
            return null;
        }
    }

    /** @param {{schema: number, origin: string, accounts: Record<string, Record<string, SessionBadgeSummary>>}} state */
    writeSessionStoreState(state) {
        if (!this.sessionStore) return;
        const accountKeys = Object.keys(state.accounts);
        try {
            if (!accountKeys.length) {
                if (typeof this.sessionStore.remove === "function") {
                    this.sessionStore.remove();
                    return;
                }
            }
            if (typeof this.sessionStore.write === "function") {
                this.sessionStore.write(JSON.stringify({
                    schema: SESSION_BADGE_SCHEMA,
                    origin: String(this.sessionStore.origin || ""),
                    accounts: state.accounts,
                }));
            }
        } catch {
            // Best-effort per-tab cache: ignore quota/storage errors.
        }
    }

    /** @param {string} accountId */
    clearSessionStoreAccount(accountId) {
        if (!this.sessionStore || !accountId) return;
        const state = this.readSessionStoreState();
        if (!state || !Object.hasOwn(state.accounts, accountId)) return;
        delete state.accounts[accountId];
        this.writeSessionStoreState(state);
    }

    clearSessionStoreAll() {
        if (!this.sessionStore) return;
        try {
            if (typeof this.sessionStore.remove === "function") {
                this.sessionStore.remove();
                return;
            }
            if (typeof this.sessionStore.write === "function") {
                this.sessionStore.write(JSON.stringify({
                    schema: SESSION_BADGE_SCHEMA,
                    origin: String(this.sessionStore.origin || ""),
                    accounts: {},
                }));
            }
        } catch {
            // Best-effort clear.
        }
    }

    /** @param {string} accountId @param {string} carNum @param {MatchResult} result @param {"video" | "all"} mode @param {number} ttlMs */
    writeSessionBadgeSummary(accountId, carNum, result, mode, ttlMs) {
        if (!this.sessionStore || !accountId || !carNum || !result?.complete) return;
        const effectiveTtl = Math.min(SESSION_BADGE_MAX_TTL_MS, Math.max(0, ttlMs));
        if (effectiveTtl <= 0) return;
        const now = this.clock();
        const meta = extract115BadgeMeta(result.matches);
        const entry = sanitizeSessionBadgeEntry({
            exp: now + effectiveTtl,
            status: result.matches.length > 0 ? "matched" : "unmatched",
            count: result.matches.length,
            tags: meta.tags,
            hasHardSub: meta.hasHardSubtitle,
            hasExtSub: this.hasSessionExternalSubtitle(result.matches, carNum),
            complete: true,
            mode: mode === "video" ? "video" : "all",
        }, now);
        if (!entry) return;
        const state = this.readSessionStoreState() ?? {
            schema: SESSION_BADGE_SCHEMA,
            origin: String(this.sessionStore.origin || ""),
            accounts: Object.create(null),
        };
        const accountMap = Object.hasOwn(state.accounts, accountId) ? state.accounts[accountId] : Object.create(null);
        accountMap[carNum] = entry;
        const keys = Object.keys(accountMap);
        while (keys.length > SESSION_BADGE_MAX_ENTRIES) {
            const oldest = keys.shift();
            if (oldest) delete accountMap[oldest];
        }
        state.accounts[accountId] = accountMap;
        this.writeSessionStoreState(state);
    }

    /** Read sanitized per-tab sessionStorage badge summary for fast first-frame rendering after reload.
     * @param {unknown} carNum @param {{accountId?: string}} [options]
     * @returns {SessionBadgeSummary | null}
     */
    readSessionBadgeSummary(carNum, options = {}) {
        const normalized = normalizeCarNum(carNum);
        const accountId = String(options?.accountId || this.accountId || "").trim();
        if (!normalized || !accountId) return null;
        const state = this.readSessionStoreState();
        if (!state || !Object.hasOwn(state.accounts, accountId)) return null;
        const entry = state.accounts[accountId][normalized];
        return entry ? { ...entry, tags: [...entry.tags] } : null;
    }

    /** Invalidate in-memory cached matches for one or more carNums without affecting unrelated movies or touching L2 storage.
     * @param {unknown | readonly unknown[]} carNums
     * @param {{unmatchedOnly?: boolean}} [options]
     */
    invalidateMovies(carNums, { unmatchedOnly = false } = {}) {
        const list = Array.isArray(carNums) ? carNums : [carNums];
        const targets = new Set(list.map(item => normalizeCarNum(item)).filter(Boolean));
        if (!targets.size) return 0;
        let removed = 0;
        const matchedMovieKeys = new Set();
        for (const target of targets) {
            this.movieGenerations.set(/** @type {string} */ (target), (this.movieGenerations.get(/** @type {string} */ (target)) || 0) + 1);
        }
        for (const [key, entry] of [...this.cache.entries()]) {
            const { accountId, carNum } = parseMatchCacheKey(key);
            if (!targets.has(carNum)) continue;
            if (unmatchedOnly && entry.result.matches.length > 0) {
                matchedMovieKeys.add(`${accountId}:${carNum}`);
                continue;
            }
            this.cache.delete(key);
            removed++;
        }
        for (const key of [...this.movieSubtitleCache.keys()]) {
            const sep = key.indexOf(":");
            const carNum = sep >= 0 ? key.slice(sep + 1) : key;
            if (!targets.has(carNum)) continue;
            if (unmatchedOnly && matchedMovieKeys.has(key)) continue;
            this.movieSubtitleCache.delete(key);
        }
        if (!unmatchedOnly) {
            for (const key of [...this.pendingMatches.keys()]) {
                const { carNum } = parseMatchCacheKey(key);
                if (targets.has(carNum)) this.pendingMatches.delete(key);
            }
        }
        if (this.sessionStore) {
            const state = this.readSessionStoreState();
            if (state) {
                let changed = false;
                const accountIds = this.accountId && Object.hasOwn(state.accounts, this.accountId)
                    ? [this.accountId]
                    : Object.keys(state.accounts);
                for (const accId of accountIds) {
                    const accountMap = state.accounts[accId];
                    if (!accountMap) continue;
                    for (const target of targets) {
                        const carNum = /** @type {string} */ (target);
                        if (!Object.hasOwn(accountMap, carNum)) continue;
                        if (unmatchedOnly && (accountMap[carNum].status === "matched" || matchedMovieKeys.has(`${accId}:${carNum}`))) {
                            continue;
                        }
                        delete accountMap[carNum];
                        changed = true;
                    }
                    if (Object.keys(accountMap).length === 0) delete state.accounts[accId];
                }
                if (changed) this.writeSessionStoreState(state);
            }
        }
        return removed;
    }

    /** @param {{controller: AbortController, consumers: number, settled: boolean, promise: Promise<any>}} entry @param {any} [scope] */
    consumeAccountSingleflight(entry, scope) {
        entry.consumers += 1;
        let released = false;
        const release = () => {
            if (released) return;
            released = true;
            entry.consumers -= 1;
            if (entry.consumers === 0 && !entry.settled) entry.controller.abort();
        };
        /** @type {(() => void) | undefined} */
        let removeFromScope;
        try {
            if (typeof scope?.ownRequestConsumer === "function") {
                removeFromScope = scope.ownRequestConsumer({ release });
            } else if (scope?.signal) {
                scope.signal.addEventListener("abort", release, { once: true });
                removeFromScope = () => scope.signal.removeEventListener("abort", release);
            }
        } catch (error) {
            void waitForSettlement(entry.promise);
            release();
            throw error;
        }
        const result = scope?.signal
            ? consumeUntilAbort(
                entry.promise,
                scope.signal,
                () => new JhsError("ABORTED", "请求已取消", { source: scope.id || "OneOneFiveMatchService" }),
            )
            : entry.promise;
        return result.finally(() => {
            removeFromScope?.();
            release();
        });
    }

    /** @param {(innerScope: {signal: AbortSignal, disposed: boolean, assertActive: () => void}) => Promise<any>} task */
    createAccountEntry(task) {
        const controller = new AbortController();
        const innerScope = {
            signal: controller.signal,
            get disposed() { return controller.signal.aborted; },
            assertActive() {
                if (controller.signal.aborted) throw new JhsError("ABORTED", "请求已取消", { source: "OneOneFiveMatchService" });
            },
        };
        const entry = { controller, consumers: 0, settled: false, promise: Promise.resolve() };
        entry.promise = (async () => {
            try {
                return await task(innerScope);
            } finally {
                entry.settled = true;
            }
        })();
        return entry;
    }

    /** @param {"accountPending" | "accountVerifyPending"} slot @param {(innerScope: {signal: AbortSignal, disposed: boolean, assertActive: () => void}) => Promise<any>} task @param {any} [scope] */
    runAccountSingleflight(slot, task, scope) {
        scope?.assertActive?.();
        let entry = this[slot];
        if (!entry || entry.controller.signal.aborted) {
            const nextEntry = this.createAccountEntry(async (innerScope) => {
                try {
                    return await task(innerScope);
                } finally {
                    if (this[slot] === nextEntry) this[slot] = null;
                }
            });
            entry = nextEntry;
            this[slot] = entry;
        }
        return this.consumeAccountSingleflight(entry, scope);
    }

    /** @param {any} identity */
    commitResolvedAccount(identity) {
        const accountId = String(identity?.accountId || "");
        if (!accountId) throw Object.assign(new Error("115 账号身份尚未确认"), { code: "AUTH_REQUIRED" });
        if (this.accountId !== accountId) {
            this.clearInMemoryState();
            this.accountId = accountId;
        }
        this.accountVerifiedAt = this.clock();
        return { accountId, refreshed: true };
    }

    /** @param {{scope?: any, force?: boolean, recordTransient?: boolean}} [options] */
    async resolveReadOnlyAccount(options = {}) {
        const now = this.clock();
        if (!options.force && this.accountId && this.accountVerifiedAt > 0 && now - this.accountVerifiedAt < this.accountTtlMs) {
            return { accountId: this.accountId, refreshed: false };
        }
        const runLookup = async (/** @type {any} */ lookupScope, /** @type {boolean} */ recheckCache) => {
            const lookupEpoch = this.authEpoch;
            if (recheckCache && this.accountId && this.accountVerifiedAt > 0 && this.clock() - this.accountVerifiedAt < this.accountTtlMs) {
                return { accountId: this.accountId, refreshed: false };
            }
            try {
                const identity = await this.offline.getAccountIdentity("one115", { scope: lookupScope });
                lookupScope?.assertActive?.();
                if (lookupEpoch !== this.authEpoch) {
                    throw new JhsError("AUTH_REQUIRED", "115 未登录或登录态已失效", { source: "one115" });
                }
                return this.commitResolvedAccount(identity);
            } catch (error) {
                if (options.recordTransient) {
                    if (isAuthCircuitError(error)) {
                        if (lookupEpoch === this.authEpoch) this.tripAuthCircuit({ force: Boolean(options.force) });
                    } else {
                        this.recordTransientFailure(error);
                    }
                }
                throw error;
            }
        };
        if (options.force) {
            options.scope?.assertActive?.();
            return this.consumeAccountSingleflight(this.createAccountEntry((innerScope) => runLookup(innerScope, false)), options.scope);
        }
        return this.runAccountSingleflight("accountPending", (innerScope) => runLookup(innerScope, true), options.scope);
    }

    /** Probe 115 account authentication status via shared singleflight, updating circuit state without tripping on transient errors.
     * @param {{scope?: any, force?: boolean}} [options]
     */
    async probeAccountStatus({ scope, force = false } = {}) {
        scope?.assertActive?.();
        const epoch = this.authEpoch;
        try {
            let accountId = "";
            let refreshed = false;
            if (typeof this.offline.getAccountIdentity === "function") {
                ({ accountId, refreshed } = await this.resolveReadOnlyAccount({ scope, force: Boolean(force) }));
            } else if (typeof this.offline.checkAccount === "function") {
                const runCheck = async (/** @type {any} */ checkScope) => {
                    const checkEpoch = this.authEpoch;
                    const checked = await this.offline.checkAccount("one115", { scope: checkScope });
                    checkScope?.assertActive?.();
                    if (checkEpoch !== this.authEpoch || !checked?.authenticated) {
                        throw new JhsError("AUTH_REQUIRED", "115 未登录或登录态已失效", { source: "one115" });
                    }
                    return checked.accountId
                        ? this.commitResolvedAccount({ accountId: checked.accountId })
                        : { accountId: this.accountId || "", refreshed: true };
                };
                ({ accountId, refreshed } = force
                    ? await this.consumeAccountSingleflight(this.createAccountEntry(runCheck), scope)
                    : await this.runAccountSingleflight("accountPending", runCheck, scope));
            } else {
                throw new JhsError("AUTH_REQUIRED", "115 账号探测能力不可用", { source: "one115" });
            }
            if (epoch !== this.authEpoch) {
                throw new JhsError("AUTH_REQUIRED", "115 未登录或登录态已失效", { source: "one115" });
            }
            if (refreshed || !this.accountVerifiedAt) {
                this.accountVerifiedAt = this.clock();
            }
            this.resetAuthCircuit();
            return { status: /** @type {const} */ ("authenticated"), authenticated: true, accountId };
        } catch (error) {
            if (isAuthCircuitError(error)) {
                if (epoch === this.authEpoch) {
                    this.tripAuthCircuit({ force: Boolean(force) });
                }
                return { status: /** @type {const} */ ("unauthenticated"), authenticated: false, accountId: "" };
            }
            throw error;
        }
    }

    /** @param {string} accountId @param {{scope?: any, force?: boolean}} [options] */
    async verifyRefreshedAccount(accountId, options = {}) {
        if (!options.force && this.accountId === accountId && this.accountVerifiedAt > 0 && this.clock() - this.accountVerifiedAt < this.accountTtlMs) {
            return;
        }
        const runCheck = async (/** @type {any} */ checkScope) => {
            const checkEpoch = this.authEpoch;
            if (!options.force && this.accountId === accountId && this.accountVerifiedAt > 0 && this.clock() - this.accountVerifiedAt < this.accountTtlMs) {
                return;
            }
            const current = await this.offline.getAccountIdentity("one115", { scope: checkScope });
            checkScope?.assertActive?.();
            if (checkEpoch !== this.authEpoch) {
                throw new JhsError("AUTH_REQUIRED", "115 未登录或登录态已失效", { source: "one115" });
            }
            const currentId = String(current?.accountId || "");
            if (currentId !== accountId) {
                this.clearInMemoryState();
                throw new Error("115 账号已切换，请重新匹配");
            }
            this.accountVerifiedAt = this.clock();
        };
        if (options.force) {
            options.scope?.assertActive?.();
            await this.consumeAccountSingleflight(this.createAccountEntry(runCheck), options.scope);
            return;
        }
        await this.runAccountSingleflight("accountVerifyPending", runCheck, options.scope);
    }

    /** Live verification for write mutations; never trusts the 180s read-only cache.
     * @param {string} expectedAccountId @param {any} [scope]
     */
    async assertLiveAccount(expectedAccountId, scope) {
        if (!expectedAccountId) throw new Error("缺少 115 账号标识，请重新匹配");
        if (typeof this.offline.getAccountIdentity !== "function") return;
        const identity = await this.offline.getAccountIdentity("one115", { scope, force: true });
        scope?.assertActive();
        const current = String(identity?.accountId || "");
        if (current !== String(expectedAccountId)) {
            this.clearInMemoryState();
            throw Object.assign(new Error("115 账号已切换，请重新匹配后操作"), { code: "SUBMISSION_ACCOUNT_CHANGED" });
        }
    }

    /** @param {{carNum?: unknown}} movie @param {{scope?: any, ttlMs?: number, force?: boolean, continuation?: MatchContinuation | null, videoOnly?: boolean}} [options] @returns {Promise<MatchResult>} */
    async matchMovie(movie, options = {}) {
        assertMovieStateEligible(movie);
        const carNum = /** @type {string} */ (normalizeCarNum(movie.carNum));
        const keyword = /** @type {string} */ (normalize115Keyword(carNum));
        options.scope?.assertActive();
        if (!options.force && this.isAuthPaused()) {
            throw Object.assign(new Error("115 登录已失效，已暂停自动匹配"), {
                code: "AUTH_REQUIRED",
                authPaused: true,
                pausedUntil: this.authPausedUntil,
            });
        }
        if (!options.force && this.isTransientPaused()) {
            const pausedUntil = this.transientPausedUntil;
            const reason = this.transientReason;
            const pausedError = new JhsError("CIRCUIT_OPEN", "115 搜索处于瞬态冷却期，已暂停自动匹配", {
                source: "OneOneFiveMatchService",
                retryable: true,
                details: { transientPaused: true, pausedUntil, reason },
            });
            throw Object.assign(pausedError, { transientPaused: true, pausedUntil, reason });
        }
        const videoOnly = options.videoOnly === true;
        const mode = /** @type {"video" | "all"} */ (videoOnly ? "video" : "all");
        const authEpoch = this.authEpoch;
        if (typeof this.offline.searchFilePage !== "function") {
            try {
                const files = await this.offline.searchFiles("one115", keyword, options);
                if (authEpoch === this.authEpoch) {
                    this.resetAuthCircuit();
                    this.resetTransientCircuit();
                }
                return {
                    matches: rank115Candidates(files.filter((/** @type {any} */ file) => matches115FileName(file.name, carNum))),
                    complete: true,
                    continuation: null,
                };
            } catch (error) {
                if (isAuthCircuitError(error)) {
                    if (authEpoch === this.authEpoch) this.tripAuthCircuit({ force: Boolean(options.force) });
                } else {
                    this.recordTransientFailure(error);
                }
                throw error;
            }
        }
        const { accountId, refreshed } = await this.resolveReadOnlyAccount({
            scope: options.scope,
            force: Boolean(options.force),
            recordTransient: true,
        });
            const allKey = `${accountId}:all:${carNum}`;
            const videoKey = `${accountId}:video:${carNum}`;
            const modeKey = `${accountId}:${mode}:${carNum}`;
            if (options.force) {
                this.cache.delete(allKey);
                this.cache.delete(videoKey);
                this.pendingMatches.delete(modeKey);
                this.movieGenerations.set(carNum, (this.movieGenerations.get(carNum) || 0) + 1);
                this.generation++;
            }
            if (!options.force && !options.continuation) {
                const now = this.clock();
                const allCached = this.cache.get(allKey);
                const cached = allCached && allCached.expires > now
                    ? allCached
                    : (videoOnly ? this.cache.get(videoKey) : undefined);
                if (cached && cached.expires > now) {
                    if (authEpoch === this.authEpoch) {
                        if (refreshed) this.accountVerifiedAt = now;
                        this.resetAuthCircuit();
                    }
                    return structuredClone(cached.result);
                }
            }

            const runMatchSearch = async (/** @type {any} */ execScope) => {
                try {
                    const generation = this.generation;
                    const movieGeneration = this.movieGenerations.get(carNum) || 0;
                const keywords = build115MatchKeywords(carNum);
                const cursor = options.continuation;
                if (cursor && (cursor.accountId !== accountId || cursor.carNum !== carNum)) throw new Error("115 账号或影片已变化，请重新匹配");
                if (cursor && cursor.mode && cursor.mode !== mode) throw new Error("115 账号或影片已变化，请重新匹配");
                if (cursor && (!Number.isInteger(cursor.stage) || cursor.stage < 0 || cursor.stage >= keywords.length || !Number.isSafeInteger(cursor.offset) || cursor.offset < 0)) {
                    throw new TypeError("115 匹配进度无效");
                }
                let stage = cursor?.stage ?? 0;
                let offset = cursor?.offset ?? 0;
                const matches = new Map((cursor?.matches || []).map(file => [file.fileId || `${file.folderId}:${file.name}`, file]));
                /** @type {Map<string, any>} */
                const matchedFolders = new Map();
                const collectMatchedFolders = (/** @type {unknown} */ folders) => {
                    if (videoOnly) return;
                    for (const folder of Array.isArray(folders) ? folders : []) {
                        const folderId = String(folder?.folderId ?? "").trim();
                        if (!folderId || folderId === "0" || matchedFolders.has(folderId)) continue;
                        if (matches115FileName(folder?.name, carNum)) {
                            matchedFolders.set(folderId, { ...folder, folderId });
                        }
                    }
                };
                const seenPages = new Set();
                let complete = false;
                let consecutiveMissPages = 0;
                let lastPageHasMore = false;
                const fallbackVideoSearch = async (/** @type {string} */ targetKeyword) => {
                    let videoOffset = 0;
                    let videoHasMore = false;
                    for (let videoPages = 0; videoPages < MAX_VIDEO_FALLBACK_PAGES; videoPages++) {
                        execScope?.assertActive?.();
                        const videoPage = await this.offline.searchFilePage("one115", targetKeyword, {
                            scope: execScope,
                            offset: videoOffset,
                            limit: 100,
                            force: options.force,
                            mediaType: "video",
                        });
                        execScope?.assertActive?.();
                        for (const file of videoPage.items) {
                            if (matches115FileName(file.name, carNum)) {
                                matches.set(file.fileId || `${file.folderId}:${file.name}`, { ...file, accountId });
                            }
                        }
                        collectMatchedFolders(videoPage.folders);
                        if ([...matches.values()].some(item => !get115LowPriorityReason(item))) {
                            return { foundMainFeature: true, hasMore: Boolean(videoPage.hasMore) };
                        }
                        videoHasMore = Boolean(videoPage.hasMore);
                        if (!videoHasMore) break;
                        if (!(videoPage.nextOffset > videoOffset)) throw new Error("115 分页未推进");
                        videoOffset = videoPage.nextOffset;
                    }
                    return {
                        foundMainFeature: [...matches.values()].some(item => !get115LowPriorityReason(item)),
                        hasMore: videoHasMore,
                    };
                };
                let stagePages = 0;
                while (stage < keywords.length) {
                    execScope?.assertActive?.();
                    const page = await this.offline.searchFilePage("one115", keywords[stage], {
                        scope: execScope,
                        offset,
                        limit: 100,
                        force: options.force,
                        ...(videoOnly ? { mediaType: "video" } : {}),
                    });
                    execScope?.assertActive?.();
                    const fingerprint = `${stage}:` + JSON.stringify(page.items.map((/** @type {any} */ file) => file.fileId || `${file.folderId}:${file.name}`));
                    if (page.items.length && seenPages.has(fingerprint)) throw new Error("115 返回了重复分页，请稍后重试");
                    seenPages.add(fingerprint);
                    let pageMatchedVideos = 0;
                    for (const file of page.items) {
                        if (matches115FileName(file.name, carNum)) {
                            pageMatchedVideos += 1;
                            matches.set(file.fileId || `${file.folderId}:${file.name}`, { ...file, accountId });
                        }
                    }
                    if (!videoOnly) {
                        for (const sub of Array.isArray(page.subtitles) ? page.subtitles : []) {
                            if (matches115FileName(sub?.name, carNum) && authEpoch === this.authEpoch) {
                                this.recordCarSubtitleState(accountId, carNum, true);
                                if (sub.folderId) this.recordFolderSubtitleState(accountId, sub.folderId, true);
                            }
                        }
                        collectMatchedFolders(page.folders);
                    }
                    const scanned = Number(page.scanned ?? page.items?.length) || 0;
                    if (pageMatchedVideos > 0) {
                        consecutiveMissPages = 0;
                    } else if (scanned > 0 && page.hasMore) {
                        consecutiveMissPages += 1;
                    }
                    const hasMainFeature = [...matches.values()].some(item => !get115LowPriorityReason(item));
                    if (!videoOnly && !hasMainFeature && consecutiveMissPages >= 1) {
                        const fallback = await fallbackVideoSearch(keywords[stage]);
                        if (fallback.foundMainFeature || stage + 1 >= keywords.length) {
                            complete = true;
                            break;
                        }
                        stage++;
                        offset = 0;
                        stagePages = 0;
                        consecutiveMissPages = 0;
                        lastPageHasMore = false;
                        continue;
                    }
                    lastPageHasMore = Boolean(page.hasMore);
                    stagePages += 1;
                    if (page.hasMore) {
                        if (!(page.nextOffset > offset)) throw new Error("115 分页未推进");
                        offset = page.nextOffset;
                        if (stagePages >= MAX_SEARCH_PAGES_PER_KEYWORD) {
                            if (hasMainFeature) break;
                            if (!videoOnly) {
                                const fallback = await fallbackVideoSearch(keywords[stage]);
                                if (fallback.foundMainFeature) {
                                    complete = true;
                                    break;
                                }
                                if (stage + 1 < keywords.length) {
                                    stage++;
                                    offset = 0;
                                    stagePages = 0;
                                    consecutiveMissPages = 0;
                                    lastPageHasMore = false;
                                    continue;
                                }
                                if (!fallback.hasMore) complete = true;
                                break;
                            }
                            if (stage + 1 < keywords.length) {
                                stage++;
                                offset = 0;
                                stagePages = 0;
                                consecutiveMissPages = 0;
                                lastPageHasMore = false;
                                continue;
                            }
                            break;
                        }
                    } else {
                        if (!hasMainFeature && stage + 1 < keywords.length) {
                            stage++;
                            offset = 0;
                            stagePages = 0;
                            consecutiveMissPages = 0;
                            lastPageHasMore = false;
                        } else {
                            complete = true;
                            break;
                        }
                    }
                }
                if (!videoOnly && complete && matches.size === 0 && matchedFolders.size > 0 && typeof this.offline.listDirectory === "function") {
                    for (const folder of [...matchedFolders.values()].slice(0, MAX_FALLBACK_MATCHED_FOLDERS)) {
                        execScope?.assertActive?.();
                        let dir;
                        try {
                            dir = await this.offline.listDirectory("one115", folder.folderId, {
                                scope: execScope,
                                offset: 0,
                                limit: 100,
                            });
                        } catch (error) {
                            if (execScope?.disposed || isAbortError(error) || /** @type {any} */ (error)?.code === "ABORTED" || isAuthError(error)) {
                                throw error;
                            }
                            continue;
                        }
                        execScope?.assertActive?.();
                        const entries = Array.isArray(dir?.items) ? dir.items : [];
                        const namedVideos = entries.filter((/** @type {any} */ entry) => entry
                            && !entry.isFolder
                            && typeof entry.name === "string"
                            && VIDEO_EXTENSION_PATTERN.test(entry.name.trim())
                            && matches115FileName(entry.name, carNum));
                        const pickedVideos = namedVideos.length > 0
                            ? namedVideos
                            : entries.filter((/** @type {any} */ entry) => is115UnnamedMainFeatureCandidate(entry, carNum));
                        if (!pickedVideos.length) continue;
                        for (const entry of pickedVideos) {
                            const mapped = {
                                videoId: String(entry.videoId || entry.pickCode || ""),
                                folderId: String(entry.folderId || folder.folderId),
                                fileId: String(entry.fileId || ""),
                                name: String(entry.name || ""),
                                size: Number(entry.size) || 0,
                                createTime: String(entry.createTime || ""),
                                isVideo: true,
                                accountId,
                            };
                            matches.set(mapped.fileId || `${mapped.folderId}:${mapped.name}`, mapped);
                        }
                        const hasSubtitles = entries.some((/** @type {any} */ entry) => entry
                            && !entry.isFolder
                            && typeof entry.name === "string"
                            && SUBTITLE_EXTENSION_PATTERN.test(entry.name.trim()));
                        if (hasSubtitles && authEpoch === this.authEpoch) {
                            this.recordFolderSubtitleState(accountId, folder.folderId, true);
                            this.recordCarSubtitleState(accountId, carNum, true);
                        }
                    }
                }
                if (refreshed) {
                    await this.verifyRefreshedAccount(accountId, { scope: execScope });
                }
                if (authEpoch === this.authEpoch) {
                    this.resetAuthCircuit();
                    this.resetTransientCircuit();
                }
                const ranked = rank115Candidates([...matches.values()]);
                const result = {
                    matches: ranked,
                    complete,
                    continuation: complete ? null : { accountId, carNum, stage, offset, matches: ranked, mode },
                };
                if (complete && authEpoch === this.authEpoch && generation === this.generation && movieGeneration === (this.movieGenerations.get(carNum) || 0) && this.accountId === accountId) {
                    const ttl = Math.min(86_400_000, Math.max(0, options.ttlMs ?? 3_600_000));
                    this.cache.set(modeKey, { expires: this.clock() + ttl, result: structuredClone(result) });
                    while (this.cache.size > 1000) this.cache.delete(/** @type {string} */ (this.cache.keys().next().value));
                    this.writeSessionBadgeSummary(accountId, carNum, result, mode, ttl);
                }
                return result;
                } catch (error) {
                    if (isAuthCircuitError(error)) {
                        if (authEpoch === this.authEpoch) this.tripAuthCircuit({ force: Boolean(options.force) });
                    } else {
                        this.recordTransientFailure(error);
                    }
                    throw error;
                }
            };

            const attachCustomAssert = (/** @type {{signal: AbortSignal, disposed: boolean, assertActive: () => void}} */ innerScope) => {
                if (options.scope && !options.scope.signal && typeof options.scope.ownRequestConsumer !== "function" && typeof options.scope.assertActive === "function") {
                    const baseAssert = innerScope.assertActive.bind(innerScope);
                    return {
                        signal: innerScope.signal,
                        get disposed() { return innerScope.disposed || Boolean(options.scope?.disposed); },
                        assertActive() {
                            options.scope.assertActive();
                            baseAssert();
                        },
                    };
                }
                return innerScope;
            };

            if (!options.force && !options.continuation) {
                let entry = this.pendingMatches.get(modeKey);
                if (!entry || entry.controller.signal.aborted) {
                    const nextEntry = this.createAccountEntry(async (innerScope) => {
                        try {
                            return await runMatchSearch(attachCustomAssert(innerScope));
                        } finally {
                            if (this.pendingMatches.get(modeKey) === nextEntry) this.pendingMatches.delete(modeKey);
                        }
                    });
                    entry = nextEntry;
                    this.pendingMatches.set(modeKey, entry);
                }
                return structuredClone(await this.consumeAccountSingleflight(entry, options.scope));
            }
            options.scope?.assertActive?.();
            return structuredClone(await this.consumeAccountSingleflight(
                this.createAccountEntry((innerScope) => runMatchSearch(attachCustomAssert(innerScope))),
                options.scope,
            ));
    }

    /** Synchronously resolve a web play URL (auto-downgrading mobile potplayer to official).
     * @param {Record<string, any>} match @param {{mode?: string, mobile?: boolean}} [options]
     */
    resolvePlayHref(match, { mode = "official", mobile = false } = {}) {
        const effectiveMode = mobile && mode === "potplayer" ? "official" : mode;
        if (effectiveMode === "potplayer") return null;
        const targetMode = effectiveMode === "115master" ? "115master" : "official";
        return sanitizeHttpUrl(this.offline.getPlayUrl("one115", match, targetMode));
    }

    /** Resolve playback for official/115master/potplayer, returning structured fallback details when PotPlayer fails.
     * @param {Record<string, any>} match
     * @param {{mode?: string, mobile?: boolean, scope?: any, clipboard?: {writeRaw?: (value: unknown) => Promise<boolean>}, userAgent?: unknown}} [options]
     */
    async resolvePlayAction(match, { mode = "official", mobile = false, scope, clipboard, userAgent } = {}) {
        const effectiveMode = mobile && mode === "potplayer" ? "official" : mode;
        const fallbackHref = this.resolvePlayHref(match, { mode: "official", mobile });
        if (effectiveMode !== "potplayer") {
            const href = this.resolvePlayHref(match, { mode: effectiveMode, mobile });
            return href
                ? { ok: true, kind: /** @type {const} */ ("href"), mode: effectiveMode, href, launchHref: null, fallbackHref }
                : { ok: false, kind: /** @type {const} */ ("unavailable"), mode: effectiveMode, href: null, launchHref: null, fallbackHref: null, error: new Error("该匹配项缺少播放标识") };
        }
        // shortcut: relies on 115 chrome downurl protocol, fallback to official 115vod when upstream changes
        try {
            scope?.assertActive();
            const direct = await this.offline.getDirectUrl("one115", match, { scope, userAgent });
            scope?.assertActive();
            const directUrl = typeof direct === "string" ? direct : direct?.url;
            const resolvedUa = typeof direct === "object" && direct?.userAgent ? direct.userAgent : userAgent;
            const command = build115PotPlayerCommand(directUrl, { userAgent: resolvedUa, title: match?.name });
            if (typeof clipboard?.writeRaw !== "function") throw new Error("剪贴板能力不可用");
            const copied = await clipboard.writeRaw(command);
            if (!copied) throw new Error("剪贴板写入失败");
            return { ok: true, kind: /** @type {const} */ ("clipboard"), mode: "potplayer", href: null, launchHref: POTPLAYER_CLIPBOARD_URI, command, fallbackHref };
        } catch (error) {
            if (scope?.disposed || isAbortError(error)) throw error;
            return { ok: false, kind: /** @type {const} */ ("fallback"), mode: "potplayer", href: null, launchHref: null, fallbackHref, error };
        }
    }

    /** Resolve breadcrumb folder paths for multiple folderIds with 4-concurrency and per-folder caching.
     * @param {readonly unknown[]} folderIds @param {{scope?: any, force?: boolean}} [options]
     * @returns {Promise<Record<string, string>>}
     */
    async resolveFolderPaths(folderIds, options = {}) {
        const scope = options.scope;
        scope?.assertActive();
        const unique = [...new Set((Array.isArray(folderIds) ? folderIds : []).map(id => String(id ?? "").trim()).filter(Boolean))];
        /** @type {Record<string, string>} */
        const result = {};
        /** @type {string[]} */
        const missing = [];
        const prefix = `${this.accountId || "default"}:`;
        for (const folderId of unique) {
            if (folderId === "0") {
                result[folderId] = "/";
                continue;
            }
            const cacheKey = `${prefix}${folderId}`;
            if (!options.force && this.folderPathCache.has(cacheKey)) {
                result[folderId] = /** @type {string} */ (this.folderPathCache.get(cacheKey));
            } else {
                missing.push(folderId);
            }
        }
        if (!missing.length || typeof this.offline.listDirectory !== "function") return result;
        await mapLimit(missing, 4, async (folderId) => {
            scope?.assertActive();
            try {
                const dir = await this.offline.listDirectory("one115", folderId, { scope, offset: 0, limit: 1 });
                scope?.assertActive();
                const path = typeof dir?.path === "string" && dir.path
                    ? dir.path
                    : Array.isArray(dir?.breadcrumbs) && dir.breadcrumbs.length
                        ? `/${dir.breadcrumbs.map((/** @type {any} */ b) => b.name).join("/")}`
                        : "";
                if (path) {
                    this.folderPathCache.set(`${prefix}${folderId}`, path);
                    result[folderId] = path;
                }
            } catch (error) {
                if (scope?.disposed || isAbortError(error) || isAuthError(error)) throw error;
            }
        });
        return result;
    }

    /** List entries in the match's directory and detect same-stem sibling subtitles and covers.
     * @param {Record<string, any>} match @param {{scope?: any}} [options]
     */
    async findMatchSiblings(match, { scope } = {}) {
        const folderId = String(match?.folderId ?? "").trim();
        if (!folderId || typeof this.offline.listDirectory !== "function") {
            return { subtitles: [], covers: [], all: [] };
        }
        /** @type {any[]} */
        const entries = [];
        let offset = 0;
        for (let pageIndex = 0; pageIndex < 5; pageIndex++) {
            scope?.assertActive();
            const dir = await this.offline.listDirectory("one115", folderId, { scope, offset, limit: 100 });
            scope?.assertActive();
            if (Array.isArray(dir?.items)) entries.push(...dir.items);
            if (!dir?.hasMore || !(dir.nextOffset > offset)) break;
            offset = dir.nextOffset;
        }
        const siblings = findSiblingAssets(entries, match.name);
        const accountId = String(match?.accountId || this.accountId || "default");
        this.recordFolderSubtitleState(accountId, folderId, siblings.subtitles.length > 0);
        return siblings;
    }

    /** Record in-memory whether a 115 directory has external subtitles for this session (FIFO-bounded to 1000).
     * @param {string} accountId @param {string} folderId @param {boolean} hasExternalSubtitle
     */
    recordFolderSubtitleState(accountId, folderId, hasExternalSubtitle) {
        const cleanFolderId = String(folderId ?? "").trim();
        if (!cleanFolderId) return;
        const cleanAccountId = String(accountId || this.accountId || "default");
        this.folderSubtitleCache.set(`${cleanAccountId}:${cleanFolderId}`, Boolean(hasExternalSubtitle));
        while (this.folderSubtitleCache.size > 1000) {
            this.folderSubtitleCache.delete(/** @type {string} */ (this.folderSubtitleCache.keys().next().value));
        }
    }

    /** Record in-memory whether a normalized carNum has external subtitles for this session (FIFO-bounded to 1000).
     * @param {string} accountId @param {unknown} carNum @param {boolean} hasExternalSubtitle
     */
    recordCarSubtitleState(accountId, carNum, hasExternalSubtitle) {
        const normalizedCarNum = normalizeCarNum(carNum);
        if (!normalizedCarNum) return;
        const cleanAccountId = String(accountId || this.accountId || "default");
        const nextFlag = Boolean(hasExternalSubtitle);
        this.movieSubtitleCache.set(`${cleanAccountId}:${normalizedCarNum}`, nextFlag);
        while (this.movieSubtitleCache.size > 1000) {
            this.movieSubtitleCache.delete(/** @type {string} */ (this.movieSubtitleCache.keys().next().value));
        }
        if (this.sessionStore) {
            const state = this.readSessionStoreState();
            if (state && Object.hasOwn(state.accounts, cleanAccountId) && Object.hasOwn(state.accounts[cleanAccountId], normalizedCarNum)) {
                const existing = state.accounts[cleanAccountId][normalizedCarNum];
                if (existing.hasExtSub !== nextFlag) {
                    existing.hasExtSub = nextFlag;
                    this.writeSessionStoreState(state);
                }
            }
        }
    }

    /** Check whether a matched file's directory or carNum was found to have external subtitles in this session.
     * @param {unknown} matchOrMatches
     * @param {unknown} [carNum]
     */
    hasSessionExternalSubtitle(matchOrMatches, carNum = "") {
        const list = Array.isArray(matchOrMatches) ? matchOrMatches : matchOrMatches ? [matchOrMatches] : [];
        const folderMatched = list.some((item) => {
            const folderId = String(item?.folderId ?? "").trim();
            if (!folderId) return false;
            const accountId = String(item?.accountId || this.accountId || "default");
            return this.folderSubtitleCache.get(`${accountId}:${folderId}`) === true;
        });
        if (folderMatched) return true;
        const normalizedCarNum = normalizeCarNum(carNum);
        if (!normalizedCarNum) return false;
        const candidateAccounts = new Set(list.map((item) => String(item?.accountId || "").trim()).filter(Boolean));
        if (!candidateAccounts.size) candidateAccounts.add(String(this.accountId || "default"));
        for (const accountId of candidateAccounts) {
            if (this.movieSubtitleCache.get(`${accountId}:${normalizedCarNum}`) === true) return true;
        }
        return false;
    }

    /** Read jhs_subtitle_upload_v1_* records for the current accountId and return carNums with state === "success".
     * @param {any} subtitleUpload @param {{accountId?: string, scope?: any}} [options]
     * @returns {Promise<Set<string>>}
     */
    async readUploadedSubtitleCarNums(subtitleUpload, { accountId, scope } = {}) {
        if (typeof subtitleUpload?.records !== "function") return new Set();
        let targetAccountId = String(accountId || this.accountId || "").trim();
        if (!targetAccountId && typeof subtitleUpload.currentAccount === "function") {
            try {
                const identity = await subtitleUpload.currentAccount({ scope });
                targetAccountId = String(identity?.accountId || "").trim();
            } catch (error) {
                if (scope?.disposed || isAbortError(error)) throw error;
                return new Set();
            }
        }
        if (!targetAccountId) return new Set();
        const records = await subtitleUpload.records({ accountId: targetAccountId });
        const result = new Set();
        for (const record of Array.isArray(records) ? records : []) {
            if (record?.accountId !== targetAccountId || record?.state !== "success") continue;
            const carNum = normalizeCarNum(record.carNum);
            if (carNum) result.add(carNum);
        }
        return result;
    }

    /** Check jhs_extension_offline_tasks_v1 state for active (waiting / downloading) 115 offline tasks matching carNum.
     * @param {any} tasksState @param {unknown} carNum
     */
    hasActiveOfflineTask(tasksState, carNum) {
        const target = normalizeCarNum(carNum);
        const items = tasksState?.one115?.items;
        if (!target || !Array.isArray(items) || !items.length) return false;
        return items.some((/** @type {any} */ item) => {
            if (!ACTIVE_OFFLINE_STATUSES.has(item?.status)) return false;
            if (item.carNum && normalizeCarNum(item.carNum) === target) return true;
            const name = typeof item?.name === "string" ? item.name.trim() : "";
            if (!name) return false;
            return matches115FileName(name, target) || matches115FileName(`${name}.mp4`, target);
        });
    }

    /** Stably sort car_list.down items ahead of non-downloaded items so list batching prioritizes downloaded works.
     * @template T
     * @param {readonly T[]} items
     * @param {{getCarNum?: (item: T) => unknown, downloadedCarNums?: ReadonlySet<string>, isDomDownloaded?: (item: T) => boolean}} [options]
     * @returns {T[]}
     */
    prioritizeDownloadedCards(items, { getCarNum, downloadedCarNums, isDomDownloaded } = {}) {
        const prioritized = [];
        const others = [];
        for (const item of Array.isArray(items) ? items : []) {
            const carNum = getCarNum ? normalizeCarNum(getCarNum(item)) : "";
            const isDown = Boolean((carNum && downloadedCarNums?.has(carNum)) || isDomDownloaded?.(item));
            if (isDown) prioritized.push(item);
            else others.push(item);
        }
        return [...prioritized, ...others];
    }

    /** Rename a matched video and automatically sync same-stem sibling subtitles/covers.
     * @param {Record<string, any>} match @param {string} nextName @param {{scope?: any, siblings?: readonly Record<string, any>[]}} [options]
     */
    async renameMatchWithSiblings(match, nextName, options = {}) {
        const { scope } = options;
        const fileId = String(match?.fileId ?? "").trim();
        const trimmedName = typeof nextName === "string" ? nextName.trim() : "";
        if (!fileId) throw new Error("缺少 115 文件 ID");
        if (!trimmedName || INVALID_FILENAME_CHARS.test(trimmedName)) throw new TypeError("文件名包含不支持的字符");
        await this.assertLiveAccount(match.accountId, scope);
        let siblingList = /** @type {any[]} */ ([]);
        if (Array.isArray(options.siblings)) {
            const hasParsedShape = options.siblings.some(item => item && typeof item.ext === "string" && item.ext);
            siblingList = hasParsedShape
                ? options.siblings.filter(item => item && !item.isFolder && item.fileId)
                : findSiblingAssets(options.siblings, match.name).all;
        } else {
            try {
                siblingList = (await this.findMatchSiblings(match, { scope })).all;
            } catch (error) {
                if (scope?.disposed || isAbortError(error) || isAuthError(error)) throw error;
            }
        }
        await this.offline.renameFile("one115", fileId, trimmedName, {
            scope,
            expectedAccountId: match.accountId,
            skipAccountCheck: true,
        });
        const nextStem = trimmedName.replace(/\.[^.]+$/, "");
        /** @type {any[]} */ const renamedSiblings = [];
        /** @type {{sibling: any, error: unknown}[]} */ const failedSiblings = [];
        for (const sibling of siblingList) {
            const nextSiblingName = `${nextStem}${sibling.langSuffix || ""}.${sibling.ext}`;
            if (nextSiblingName === sibling.name) continue;
            try {
                await this.offline.renameFile("one115", String(sibling.fileId), nextSiblingName, {
                    scope,
                    expectedAccountId: match.accountId,
                    skipAccountCheck: true,
                });
                renamedSiblings.push({ ...sibling, nextName: nextSiblingName });
            } catch (error) {
                if (scope?.disposed || isAbortError(error) || isAuthError(error)) throw error;
                failedSiblings.push({ sibling, error });
            }
        }
        const patchedCount = this.patchCachedMatch(match.accountId, fileId, (item) => ({ ...item, name: trimmedName }));
        if (patchedCount === 0 && match?.carNum) {
            this.invalidateSessionCarNum(match.accountId, match.carNum);
        }
        return { success: true, fileId, nextName: trimmedName, renamedSiblings, failedSiblings };
    }

    /** Move a matched video (and optionally its same-stem sibling subtitles/covers) to the recycle bin.
     * @param {Record<string, any>} match @param {{deleteSiblings?: boolean, siblingIds?: readonly string[], scope?: any}} [options]
     */
    async deleteMatchWithSiblings(match, { deleteSiblings = false, siblingIds = [], scope } = {}) {
        const fileId = String(match?.fileId ?? "").trim();
        if (!fileId) throw new Error("缺少 115 文件 ID");
        await this.assertLiveAccount(match.accountId, scope);
        /** @type {string[]} */
        const idsToDelete = [fileId];
        if (deleteSiblings) {
            const extraIds = siblingIds.length
                ? siblingIds.map(id => String(id ?? "").trim()).filter(Boolean)
                : (await this.findMatchSiblings(match, { scope })).all.map(item => String(item.fileId));
            for (const id of extraIds) if (!idsToDelete.includes(id)) idsToDelete.push(id);
        }
        await this.offline.deleteFiles("one115", idsToDelete, { scope, expectedAccountId: match.accountId });
        const folderId = String(match?.folderId ?? "").trim();
        if (deleteSiblings && folderId) {
            this.folderSubtitleCache.delete(`${String(match.accountId || this.accountId || "default")}:${folderId}`);
        }
        const patchedCount = this.patchCachedMatch(match.accountId, fileId, null);
        if (patchedCount === 0 && match?.carNum) {
            this.invalidateSessionCarNum(match.accountId, match.carNum);
        }
        return { success: true, deletedIds: idsToDelete, deletedSiblingsCount: idsToDelete.length - 1 };
    }

    /** @param {string} accountId @param {unknown} carNum */
    invalidateSessionCarNum(accountId, carNum) {
        const normalized = normalizeCarNum(carNum);
        if (!this.sessionStore || !accountId || !normalized) return;
        const state = this.readSessionStoreState();
        if (!state || !Object.hasOwn(state.accounts, accountId) || !Object.hasOwn(state.accounts[accountId], normalized)) return;
        delete state.accounts[accountId][normalized];
        if (Object.keys(state.accounts[accountId]).length === 0) delete state.accounts[accountId];
        this.writeSessionStoreState(state);
    }

    /** @param {string} accountId @param {string} fileId @param {((item: any) => any) | null} updater */
    patchCachedMatch(accountId, fileId, updater) {
        const prefix = `${accountId}:`;
        let patchedCount = 0;
        const now = this.clock();
        /** @type {Map<string, {mode: "video" | "all", result: MatchResult, expires: number}>} */
        const sessionUpdates = new Map();
        for (const [key, entry] of this.cache) {
            if (!key.startsWith(prefix)) continue;
            const list = entry.result.matches;
            if (!list.some(item => item.fileId === fileId)) continue;
            patchedCount += 1;
            const nextList = updater
                ? rank115Candidates(list.map(item => (item.fileId === fileId ? updater(item) : item)))
                : rank115Candidates(list.filter(item => item.fileId !== fileId));
            entry.result = {
                ...entry.result,
                matches: nextList,
                ...(entry.result.continuation ? { continuation: { ...entry.result.continuation, matches: nextList } } : {}),
            };
            const parsed = parseMatchCacheKey(key);
            const mode = parsed.mode === "video" ? "video" : "all";
            const existingUpdate = sessionUpdates.get(parsed.carNum);
            if (!existingUpdate || (existingUpdate.mode === "video" && mode === "all")) {
                sessionUpdates.set(parsed.carNum, { mode, result: entry.result, expires: entry.expires });
            }
        }
        for (const [carNum, info] of sessionUpdates) {
            if (info.expires > now && info.result.complete) {
                this.writeSessionBadgeSummary(accountId, carNum, info.result, info.mode, info.expires - now);
            } else {
                this.invalidateSessionCarNum(accountId, carNum);
            }
        }
        return patchedCount;
    }
}
