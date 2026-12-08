// @ts-check
import { consumeUntilAbort, waitForSettlement } from "../core/async-settlement.js";
import { JhsError } from "../core/jhs-error.js";
import { normalizeCarNum, assertMovieStateEligible } from "../core/movie-identity.js";
import { mapLimit } from "../core/feature-helpers.js";
import {
    ONE115_SUBTITLE_EXTENSIONS,
    ONE115_VIDEO_EXTENSIONS,
    build115PotPlayerCommand,
    build115SearchVariants,
    findSiblingAssets,
    get115LowPriorityReason,
    is115UnnamedMainFeatureCandidate,
    matches115FileName,
    normalize115Keyword,
    rank115Candidates,
} from "../core/one-one-five-file-identity.js";

/** @typedef {{ accountId: string, carNum: string, stage: number, offset: number, matches: any[] }} MatchContinuation */
/** @typedef {{ matches: any[], complete: boolean, continuation: MatchContinuation | null }} MatchResult */

const DEFAULT_ACCOUNT_TTL_MS = 15_000;
const AUTH_CIRCUIT_BREAKER_MS = 10 * 60_000;
const INVALID_FILENAME_CHARS = /[\\/:*?"<>|\x00-\x1f]/;
const POTPLAYER_CLIPBOARD_URI = "potplayer:///clipboard";
const ACTIVE_OFFLINE_STATUSES = new Set([0, 1, "0", "1", "等待", "下载中"]);
const VIDEO_EXTENSION_PATTERN = new RegExp(`\\.(?:${ONE115_VIDEO_EXTENSIONS.join("|")})$`, "i");
const SUBTITLE_EXTENSION_PATTERN = new RegExp(`\\.(?:${ONE115_SUBTITLE_EXTENSIONS.join("|")})$`, "i");
const MAX_FALLBACK_MATCHED_FOLDERS = 2;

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
    /** @param {any} offline @param {{clock?: () => number}} [options] */
    constructor(offline, options = {}) {
        this.offline = offline;
        this.clock = options.clock ?? (() => Date.now());
        /** @type {Map<string, {expires: number, result: MatchResult}>} */ this.cache = new Map();
        /** @type {Map<string, string>} */ this.folderPathCache = new Map();
        /** @type {Map<string, boolean>} */ this.folderSubtitleCache = new Map();
        /** @type {Map<string, boolean>} */ this.movieSubtitleCache = new Map();
        /** @type {Map<string, number>} */ this.movieGenerations = new Map();
        this.accountId = "";
        this.accountTtlMs = DEFAULT_ACCOUNT_TTL_MS;
        this.accountVerifiedAt = 0;
        /** @type {{controller: AbortController, consumers: number, settled: boolean, promise: Promise<any>} | null} */
        this.accountPending = null;
        /** @type {{controller: AbortController, consumers: number, settled: boolean, promise: Promise<any>} | null} */
        this.accountVerifyPending = null;
        this.authPausedUntil = 0;
        this.authNoticeDismissed = false;
        this.authEpoch = 0;
        this.generation = 0;
    }

    clear() {
        this.cache.clear();
        this.folderPathCache.clear();
        this.folderSubtitleCache.clear();
        this.movieSubtitleCache.clear();
        this.movieGenerations.clear();
        this.accountVerifiedAt = 0;
        this.generation++;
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
        if (!this.isAuthPaused() || force) {
            this.authPausedUntil = this.clock() + AUTH_CIRCUIT_BREAKER_MS;
            this.authNoticeDismissed = false;
        }
    }

    resetAuthCircuit() {
        this.authPausedUntil = 0;
        this.authNoticeDismissed = false;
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
        const matchedCacheKeys = new Set();
        for (const target of targets) {
            this.movieGenerations.set(/** @type {string} */ (target), (this.movieGenerations.get(/** @type {string} */ (target)) || 0) + 1);
        }
        for (const [key, entry] of [...this.cache.entries()]) {
            const sep = key.indexOf(":");
            const carNum = sep >= 0 ? key.slice(sep + 1) : key;
            if (!targets.has(carNum)) continue;
            if (unmatchedOnly && entry.result.matches.length > 0) {
                matchedCacheKeys.add(key);
                continue;
            }
            this.cache.delete(key);
            removed++;
        }
        for (const key of [...this.movieSubtitleCache.keys()]) {
            const sep = key.indexOf(":");
            const carNum = sep >= 0 ? key.slice(sep + 1) : key;
            if (!targets.has(carNum)) continue;
            if (unmatchedOnly && matchedCacheKeys.has(key)) continue;
            this.movieSubtitleCache.delete(key);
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
            this.clear();
            this.accountId = accountId;
        }
        return { accountId, refreshed: true };
    }

    /** @param {{scope?: any, force?: boolean}} [options] */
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
            const identity = await this.offline.getAccountIdentity("one115", { scope: lookupScope });
            lookupScope?.assertActive?.();
            if (lookupEpoch !== this.authEpoch) {
                throw new JhsError("AUTH_REQUIRED", "115 未登录或登录态已失效", { source: "one115" });
            }
            return this.commitResolvedAccount(identity);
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
            if (String(current?.accountId || "") !== accountId) {
                this.clear();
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

    /** Live verification for write mutations; never trusts the 15s read-only cache.
     * @param {string} expectedAccountId @param {any} [scope]
     */
    async assertLiveAccount(expectedAccountId, scope) {
        if (!expectedAccountId) throw new Error("缺少 115 账号标识，请重新匹配");
        if (typeof this.offline.getAccountIdentity !== "function") return;
        const identity = await this.offline.getAccountIdentity("one115", { scope });
        scope?.assertActive();
        const current = String(identity?.accountId || "");
        if (current !== String(expectedAccountId)) {
            this.clear();
            throw Object.assign(new Error("115 账号已切换，请重新匹配后操作"), { code: "SUBMISSION_ACCOUNT_CHANGED" });
        }
    }

    /** @param {{carNum?: unknown}} movie @param {{scope?: any, ttlMs?: number, force?: boolean, continuation?: MatchContinuation | null}} [options] @returns {Promise<MatchResult>} */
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
        const authEpoch = this.authEpoch;
        try {
            if (typeof this.offline.searchFilePage !== "function") {
                const files = await this.offline.searchFiles("one115", keyword, options);
                if (authEpoch === this.authEpoch) this.resetAuthCircuit();
                return {
                    matches: rank115Candidates(files.filter((/** @type {any} */ file) => matches115FileName(file.name, carNum))),
                    complete: true,
                    continuation: null,
                };
            }
            const { accountId, refreshed } = await this.resolveReadOnlyAccount({ scope: options.scope, force: Boolean(options.force) });
            const key = `${accountId}:${carNum}`;
            if (options.force) {
                this.cache.delete(key);
                this.generation++;
            }
            const cached = this.cache.get(key);
            if (!options.force && !options.continuation && cached && cached.expires > this.clock()) {
                if (authEpoch === this.authEpoch) {
                    if (refreshed) this.accountVerifiedAt = this.clock();
                    this.resetAuthCircuit();
                }
                return structuredClone(cached.result);
            }
            const generation = this.generation;
            const movieGeneration = this.movieGenerations.get(carNum) || 0;
            const keywords = build115SearchVariants(carNum);
            const cursor = options.continuation;
            if (cursor && (cursor.accountId !== accountId || cursor.carNum !== carNum)) throw new Error("115 账号或影片已变化，请重新匹配");
            if (cursor && (!Number.isInteger(cursor.stage) || cursor.stage < 0 || cursor.stage >= keywords.length || !Number.isSafeInteger(cursor.offset) || cursor.offset < 0)) {
                throw new TypeError("115 匹配进度无效");
            }
            let stage = cursor?.stage ?? 0, offset = cursor?.offset ?? 0;
            const matches = new Map((cursor?.matches || []).map(file => [file.fileId || `${file.folderId}:${file.name}`, file]));
            /** @type {Map<string, any>} */
            const matchedFolders = new Map();
            const collectMatchedFolders = (/** @type {unknown} */ folders) => {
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
                for (let videoPages = 0; videoPages < 3; videoPages++) {
                    options.scope?.assertActive();
                    const videoPage = await this.offline.searchFilePage("one115", targetKeyword, {
                        scope: options.scope,
                        offset: videoOffset,
                        limit: 100,
                        force: options.force,
                        mediaType: "video",
                    });
                    options.scope?.assertActive();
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
            for (let pages = 0; pages < 10; pages++) {
                options.scope?.assertActive();
                const page = await this.offline.searchFilePage("one115", keywords[stage], { scope: options.scope, offset, limit: 100, force: options.force });
                options.scope?.assertActive();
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
                for (const sub of Array.isArray(page.subtitles) ? page.subtitles : []) {
                    if (matches115FileName(sub?.name, carNum) && authEpoch === this.authEpoch) {
                        this.recordCarSubtitleState(accountId, carNum, true);
                        if (sub.folderId) this.recordFolderSubtitleState(accountId, sub.folderId, true);
                    }
                }
                collectMatchedFolders(page.folders);
                const scanned = Number(page.scanned ?? page.items?.length) || 0;
                if (pageMatchedVideos > 0) {
                    consecutiveMissPages = 0;
                } else if (scanned > 0 && page.hasMore) {
                    consecutiveMissPages += 1;
                }
                const hasMainFeature = [...matches.values()].some(item => !get115LowPriorityReason(item));
                if (!hasMainFeature && consecutiveMissPages >= 2) {
                    const fallback = await fallbackVideoSearch(keywords[stage]);
                    if (fallback.foundMainFeature || stage + 1 >= keywords.length) {
                        complete = true;
                        break;
                    }
                    stage++;
                    offset = 0;
                    consecutiveMissPages = 0;
                    lastPageHasMore = false;
                    continue;
                }
                lastPageHasMore = Boolean(page.hasMore);
                if (page.hasMore) {
                    if (!(page.nextOffset > offset)) throw new Error("115 分页未推进");
                    offset = page.nextOffset;
                } else {
                    if (!hasMainFeature && stage + 1 < keywords.length) {
                        stage++;
                        offset = 0;
                        consecutiveMissPages = 0;
                        lastPageHasMore = false;
                    } else {
                        complete = true;
                        break;
                    }
                }
            }
            if (!complete && lastPageHasMore) {
                const hasMainFeature = [...matches.values()].some(item => !get115LowPriorityReason(item));
                if (!hasMainFeature) {
                    const fallback = await fallbackVideoSearch(keywords[stage]);
                    if (fallback.foundMainFeature) {
                        complete = true;
                    } else if (stage + 1 < keywords.length) {
                        stage++;
                        offset = 0;
                    } else if (!fallback.hasMore) {
                        complete = true;
                    }
                }
            }
            if (complete && matches.size === 0 && matchedFolders.size > 0 && typeof this.offline.listDirectory === "function") {
                for (const folder of [...matchedFolders.values()].slice(0, MAX_FALLBACK_MATCHED_FOLDERS)) {
                    options.scope?.assertActive();
                    let dir;
                    try {
                        dir = await this.offline.listDirectory("one115", folder.folderId, {
                            scope: options.scope,
                            offset: 0,
                            limit: 100,
                        });
                    } catch (error) {
                        if (options.scope?.disposed || isAbortError(error) || /** @type {any} */ (error)?.code === "ABORTED" || isAuthError(error)) {
                            throw error;
                        }
                        continue;
                    }
                    options.scope?.assertActive();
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
                await this.verifyRefreshedAccount(accountId, { scope: options.scope, force: Boolean(options.force) });
            }
            if (authEpoch === this.authEpoch) this.resetAuthCircuit();
            const ranked = rank115Candidates([...matches.values()]);
            const result = {
                matches: ranked,
                complete,
                continuation: complete ? null : { accountId, carNum, stage, offset, matches: ranked },
            };
            if (complete && authEpoch === this.authEpoch && generation === this.generation && movieGeneration === (this.movieGenerations.get(carNum) || 0) && this.accountId === accountId) {
                const ttl = Math.min(86_400_000, Math.max(0, options.ttlMs ?? 3_600_000));
                this.cache.set(key, { expires: this.clock() + ttl, result: structuredClone(result) });
                while (this.cache.size > 1000) this.cache.delete(/** @type {string} */ (this.cache.keys().next().value));
            }
            return result;
        } catch (error) {
            if (isAuthCircuitError(error) && authEpoch === this.authEpoch) {
                this.tripAuthCircuit({ force: Boolean(options.force) });
            }
            throw error;
        }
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
        this.movieSubtitleCache.set(`${cleanAccountId}:${normalizedCarNum}`, Boolean(hasExternalSubtitle));
        while (this.movieSubtitleCache.size > 1000) {
            this.movieSubtitleCache.delete(/** @type {string} */ (this.movieSubtitleCache.keys().next().value));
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
     * @param {Record<string, any>} match @param {string} nextName @param {{scope?: any}} [options]
     */
    async renameMatchWithSiblings(match, nextName, { scope } = {}) {
        const fileId = String(match?.fileId ?? "").trim();
        const trimmedName = typeof nextName === "string" ? nextName.trim() : "";
        if (!fileId) throw new Error("缺少 115 文件 ID");
        if (!trimmedName || INVALID_FILENAME_CHARS.test(trimmedName)) throw new TypeError("文件名包含不支持的字符");
        await this.assertLiveAccount(match.accountId, scope);
        let siblings = { subtitles: /** @type {any[]} */ ([]), covers: /** @type {any[]} */ ([]), all: /** @type {any[]} */ ([]) };
        try {
            siblings = await this.findMatchSiblings(match, { scope });
        } catch (error) {
            if (scope?.disposed || isAbortError(error) || isAuthError(error)) throw error;
        }
        await this.offline.renameFile("one115", fileId, trimmedName, { scope, expectedAccountId: match.accountId });
        const nextStem = trimmedName.replace(/\.[^.]+$/, "");
        /** @type {any[]} */ const renamedSiblings = [];
        /** @type {{sibling: any, error: unknown}[]} */ const failedSiblings = [];
        for (const sibling of siblings.all) {
            const nextSiblingName = `${nextStem}${sibling.langSuffix || ""}.${sibling.ext}`;
            if (nextSiblingName === sibling.name) continue;
            try {
                await this.offline.renameFile("one115", String(sibling.fileId), nextSiblingName, { scope, expectedAccountId: match.accountId });
                renamedSiblings.push({ ...sibling, nextName: nextSiblingName });
            } catch (error) {
                if (scope?.disposed || isAbortError(error) || isAuthError(error)) throw error;
                failedSiblings.push({ sibling, error });
            }
        }
        this.patchCachedMatch(match.accountId, fileId, (item) => ({ ...item, name: trimmedName }));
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
        this.patchCachedMatch(match.accountId, fileId, null);
        return { success: true, deletedIds: idsToDelete, deletedSiblingsCount: idsToDelete.length - 1 };
    }

    /** @param {string} accountId @param {string} fileId @param {((item: any) => any) | null} updater */
    patchCachedMatch(accountId, fileId, updater) {
        const prefix = `${accountId}:`;
        for (const [key, entry] of this.cache) {
            if (!key.startsWith(prefix)) continue;
            const list = entry.result.matches;
            if (!list.some(item => item.fileId === fileId)) continue;
            const nextList = updater
                ? rank115Candidates(list.map(item => (item.fileId === fileId ? updater(item) : item)))
                : rank115Candidates(list.filter(item => item.fileId !== fileId));
            entry.result = {
                ...entry.result,
                matches: nextList,
                ...(entry.result.continuation ? { continuation: { ...entry.result.continuation, matches: nextList } } : {}),
            };
        }
    }
}
