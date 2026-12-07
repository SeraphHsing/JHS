// @ts-check
import { normalizeCarNum, assertMovieStateEligible } from "../core/movie-identity.js";
import { mapLimit } from "../core/feature-helpers.js";
import {
    build115PotPlayerCommand,
    build115SearchVariants,
    findSiblingAssets,
    get115LowPriorityReason,
    matches115FileName,
    normalize115Keyword,
    rank115Candidates,
} from "../core/one-one-five-file-identity.js";

/** @typedef {{ accountId: string, carNum: string, stage: number, offset: number, matches: any[] }} MatchContinuation */
/** @typedef {{ matches: any[], complete: boolean, continuation: MatchContinuation | null }} MatchResult */

const DEFAULT_ACCOUNT_TTL_MS = 15_000;
const INVALID_FILENAME_CHARS = /[\\/:*?"<>|\x00-\x1f]/;
const POTPLAYER_CLIPBOARD_URI = "potplayer:///clipboard";

/** @param {unknown} error */
function isAbortError(error) {
    return error instanceof Error && error.name === "AbortError";
}

/** @param {unknown} error */
function isAuthError(error) {
    const code = /** @type {any} */ (error)?.code;
    return code === "AUTH_REQUIRED" || code === "LOGIN_REQUIRED" || code === "SUBMISSION_ACCOUNT_CHANGED";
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
    /** @param {any} offline */
    constructor(offline) {
        this.offline = offline;
        /** @type {Map<string, {expires: number, result: MatchResult}>} */ this.cache = new Map();
        /** @type {Map<string, string>} */ this.folderPathCache = new Map();
        this.accountId = "";
        this.accountTtlMs = DEFAULT_ACCOUNT_TTL_MS;
        this.accountVerifiedAt = 0;
        this.generation = 0;
    }

    clear() {
        this.cache.clear();
        this.folderPathCache.clear();
        this.accountVerifiedAt = 0;
        this.generation++;
    }

    /** @param {{scope?: any, force?: boolean}} [options] */
    async resolveReadOnlyAccount(options = {}) {
        const now = Date.now();
        if (!options.force && this.accountId && this.accountVerifiedAt > 0 && now - this.accountVerifiedAt < this.accountTtlMs) {
            return { accountId: this.accountId, refreshed: false };
        }
        const identity = await this.offline.getAccountIdentity("one115", { scope: options.scope });
        options.scope?.assertActive();
        const accountId = String(identity?.accountId || "");
        if (!accountId) throw new Error("115 账号身份尚未确认");
        if (this.accountId !== accountId) {
            this.clear();
            this.accountId = accountId;
        }
        return { accountId, refreshed: true };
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
        if (typeof this.offline.searchFilePage !== "function") {
            const files = await this.offline.searchFiles("one115", keyword, options);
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
        if (!options.force && !options.continuation && cached && cached.expires > Date.now()) {
            if (refreshed) this.accountVerifiedAt = Date.now();
            return structuredClone(cached.result);
        }
        const generation = this.generation;
        const keywords = build115SearchVariants(carNum);
        const cursor = options.continuation;
        if (cursor && (cursor.accountId !== accountId || cursor.carNum !== carNum)) throw new Error("115 账号或影片已变化，请重新匹配");
        if (cursor && (!Number.isInteger(cursor.stage) || cursor.stage < 0 || cursor.stage >= keywords.length || !Number.isSafeInteger(cursor.offset) || cursor.offset < 0)) {
            throw new TypeError("115 匹配进度无效");
        }
        let stage = cursor?.stage ?? 0, offset = cursor?.offset ?? 0;
        const matches = new Map((cursor?.matches || []).map(file => [file.fileId || `${file.folderId}:${file.name}`, file]));
        const seenPages = new Set();
        let complete = false;
        for (let pages = 0; pages < 10; pages++) {
            options.scope?.assertActive();
            const page = await this.offline.searchFilePage("one115", keywords[stage], { scope: options.scope, offset, limit: 100, force: options.force });
            options.scope?.assertActive();
            const fingerprint = `${stage}:` + JSON.stringify(page.items.map((/** @type {any} */ file) => file.fileId || `${file.folderId}:${file.name}`));
            if (page.items.length && seenPages.has(fingerprint)) throw new Error("115 返回了重复分页，请稍后重试");
            seenPages.add(fingerprint);
            for (const file of page.items) {
                if (matches115FileName(file.name, carNum)) matches.set(file.fileId || `${file.folderId}:${file.name}`, { ...file, accountId });
            }
            if (page.hasMore) {
                if (!(page.nextOffset > offset)) throw new Error("115 分页未推进");
                offset = page.nextOffset;
            } else {
                const hasMainFeature = [...matches.values()].some(item => !get115LowPriorityReason(item));
                if (!hasMainFeature && stage + 1 < keywords.length) {
                    stage++;
                    offset = 0;
                } else {
                    complete = true;
                    break;
                }
            }
        }
        if (refreshed) {
            const current = await this.offline.getAccountIdentity("one115", { scope: options.scope });
            options.scope?.assertActive();
            if (String(current?.accountId || "") !== accountId) {
                this.clear();
                throw new Error("115 账号已切换，请重新匹配");
            }
            this.accountVerifiedAt = Date.now();
        }
        const ranked = rank115Candidates([...matches.values()]);
        const result = {
            matches: ranked,
            complete,
            continuation: complete ? null : { accountId, carNum, stage, offset, matches: ranked },
        };
        if (complete && generation === this.generation && this.accountId === accountId) {
            const ttl = Math.min(86_400_000, Math.max(0, options.ttlMs ?? 3_600_000));
            this.cache.set(key, { expires: Date.now() + ttl, result: structuredClone(result) });
            while (this.cache.size > 1000) this.cache.delete(/** @type {string} */ (this.cache.keys().next().value));
        }
        return result;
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
        return findSiblingAssets(entries, match.name);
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
