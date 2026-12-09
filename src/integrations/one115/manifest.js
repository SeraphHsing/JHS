// @ts-check

import { defineIntegration } from "../../contracts/manifests.js";
import { SERVICE } from "../../contracts/tokens.js";
import { consumeUntilAbort } from "../../core/async-settlement.js";
import { ONE115_SUBTITLE_EXTENSIONS, ONE115_VIDEO_EXTENSIONS } from "../../core/one-one-five-file-identity.js";
import { JhsError } from "../../core/jhs-error.js";
import { request115DirectUrl } from "./direct-url.js";
import { list115Directory, upload115Asset, upload115Subtitle } from "./file-transfers.js";

const HOME_URL = "https://115.com";
const URL_POLICY = Object.freeze({ trustClass: "builtin-public", hosts: ["115.com"] });
const ONE115_REQUEST_HEADERS = Object.freeze({
    Accept: "application/json, text/plain, */*",
    Referer: "https://115.com/",
});
const AUTH_ERROR_NUMBERS = new Set([99, 990001, 990002]);
const RATE_LIMIT_ERROR_NUMBER = 911;
const RATE_LIMIT_TEXT_PATTERN = /频繁|rate\s*limit|too\s*many\s*requests|风控|行为验证|安全验证/i;
const AUTH_HTML_SCRIPT_PATTERN = /<script\b[^>]*>[\s\S]*?\blocation\b[\s\S]*?(?:passport\.115\.com|login|登录|goto)[\s\S]*?<\/script>/i;
const AUTH_HTML_PAGE_PATTERN = /(?:<title[^>]*>[^<]*(?:登录|login)|passport\.115\.com|请先登录|请登录|need[\s_-]?login|<form\b[^>]*(?:login|signin|passport|auth)|action\s*=\s*["'][^"']*(?:login|signin|passport|auth)|<input\b[^>]*type\s*=\s*["']password["']|<(?:html|body)\b[^>]*>\s*(?:login|登录)\s*<\/)/i;
const CAPTCHA_HTML_PATTERN = /<script\b[^>]*>[\s\S]*?captcha[\s\S]*?<\/script>|captchaapi\.115\.com/i;
const DEFAULT_SEARCH_MIN_INTERVAL_MS = 80;
const SEARCH_TIMEOUT_MS = 15_000;
const VIDEO_EXTENSION_PATTERN = new RegExp(`\\.(?:${ONE115_VIDEO_EXTENSIONS.join("|")})$`, "i");
const SUBTITLE_EXTENSION_PATTERN = new RegExp(`\\.(?:${ONE115_SUBTITLE_EXTENSIONS.join("|")})$`, "i");
const DELETE_BATCH_SIZE = 60;
const INVALID_SEGMENT_CHARS = /[\\/:*?"<>|\x00-\x1f]/;

const CAPABILITIES = Object.freeze([
    "account.status", "file.search", "file.rename", "file.list", "file.upload",
    "file.delete", "file.move", "file.directUrl",
    "folder.create", "folder.resolve", "folder.search",
    "offline.submit", "offline.list",
]);

/** @param {any} response @param {string} rawText */
function buildParseErrorDetails(response, rawText) {
    const statusNum = response?.status == null ? NaN : Number(response.status);
    const status = Number.isFinite(statusNum) ? statusNum : null;
    const headers = response?.responseHeaders;
    let contentType = "";
    if (typeof headers === "string") {
        contentType = headers.match(/(?:^|[\r\n])content-type:\s*([^;\r\n]+)/i)?.[1]?.trim() || "";
    } else if (headers && typeof headers === "object") {
        const rawCt = headers["content-type"] ?? headers["Content-Type"] ?? "";
        contentType = String(rawCt).split(";")[0].trim();
    }
    const snippet = rawText
        .replace(/\?[^"'<>\s#]+/g, "?[REDACTED]")
        .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
        .replace(/"?(token|access_token|refresh_token|sid|seid|cid|uid|key|secret|sign|auth|password|passwd|pwd|session(?:id)?)"?\s*([:=])\s*(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^\s;,&"'<>}\]]+)/gi, "$1$2[REDACTED]")
        .replace(/"?(cookie|set-cookie|authorization)"?\s*([:=])\s*(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^;\r\n"'<>]+)/gi, "$1$2[REDACTED]")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 120);
    return { status, contentType, bodyLength: rawText.length, snippet };
}

/** @param {string} text */
function isRateLimitBody(text) {
    return CAPTCHA_HTML_PATTERN.test(text) || RATE_LIMIT_TEXT_PATTERN.test(text);
}

/** @param {any} payload @param {string} [fallback] */
function extractErrorMessage(payload, fallback = "") {
    return String(payload?.error_msg || payload?.error || payload?.msg || fallback);
}

/** @param {any} payload */
function isErrorPayload(payload) {
    const errNo = Number(payload?.errNo ?? payload?.errno);
    return payload?.state === false || payload?.state === 0 || AUTH_ERROR_NUMBERS.has(errNo) || errNo === RATE_LIMIT_ERROR_NUMBER;
}

/** @param {unknown} value @param {any} [response] */
function parsePayload(value, response = null) {
    if (typeof value !== "string") return value;
    if (!value.trim()) {
        throw new JhsError("PARSE_ERROR", "115 返回异常响应", {
            source: "one115",
            details: buildParseErrorDetails(response, value),
        });
    }
    try { return JSON.parse(value); }
    catch (cause) {
        if (AUTH_HTML_SCRIPT_PATTERN.test(value)) {
            throw new JhsError("AUTH_REQUIRED", "115 未登录或登录态已失效，请登录 115 后重试", { source: "one115" });
        }
        if (isRateLimitBody(value)) {
            throw new JhsError("RATE_LIMITED", "115 请求触发频控或风控验证，请稍后重试", { source: "one115", retryable: true });
        }
        if (AUTH_HTML_PAGE_PATTERN.test(value)) {
            throw new JhsError("AUTH_REQUIRED", "115 未登录或登录态已失效，请登录 115 后重试", { source: "one115" });
        }
        throw new JhsError("PARSE_ERROR", "115 返回异常响应", {
            source: "one115",
            cause,
            details: buildParseErrorDetails(response, value),
        });
    }
}

/** @param {string} message @param {any} [payload] */
export function classify115OfflineError(message, payload = null) {
    const errNo = Number(payload?.errNo ?? payload?.errno);
    if (AUTH_ERROR_NUMBERS.has(errNo)) return "AUTH_REQUIRED";
    if (errNo === RATE_LIMIT_ERROR_NUMBER) return "RATE_LIMITED";
    const text = String(message ?? "").toLowerCase();
    if (/未登录|请登录|登录|login|sign|授权|过期|token|cookie|uid|身份|auth|expire|needlogin|need login|\b99000[12]\b/i.test(text)) return "AUTH_REQUIRED";
    if (RATE_LIMIT_TEXT_PATTERN.test(text)) return "RATE_LIMITED";
    if (/已存在|重复|exists|duplicate|already|same|conflict|exist/i.test(text)) return "TASK_EXISTS";
    return "OPERATION_FAILED";
}

/** @param {any} response */
function isAuthRedirectOrHtml(response) {
    if (hasAuthRedirectUrlOrStatus(response)) return true;
    const raw = typeof response?.responseText === "string" ? response.responseText
        : typeof response?.data === "string" ? response.data : "";
    if (!raw || isRateLimitBody(raw)) return false;
    return AUTH_HTML_SCRIPT_PATTERN.test(raw) || AUTH_HTML_PAGE_PATTERN.test(raw);
}

/** @param {any} response */
function hasAuthRedirectUrlOrStatus(response) {
    const status = Number(response?.status);
    if (status === 401 || status === 403) return true;
    const finalUrl = typeof response?.finalUrl === "string" ? response.finalUrl : "";
    if (!finalUrl) return false;
    try {
        const parsed = new URL(finalUrl);
        return parsed.hostname === "passport.115.com" || parsed.searchParams.has("goto");
    } catch {
        return false;
    }
}

/** @param {any} payload @param {readonly [string, string][]} paths */
function extractNumericAccountId(payload, paths) {
    for (const [containerKey, fieldKey] of paths) {
        const container = containerKey ? payload?.[containerKey] : payload;
        const raw = container?.[fieldKey];
        const id = String(raw ?? "").trim();
        if (/^\d+$/.test(id) && id !== "0") return id;
    }
    return "";
}

/** @param {any} response */
function parse115ResponseOrThrow(response) {
    const status = Number(response?.status);
    if (status >= 500) {
        throw new JhsError("NETWORK_ERROR", `HTTP ${status}`, { source: "one115", retryable: true, details: { status } });
    }
    if (status === 429) {
        throw new JhsError("RATE_LIMITED", "HTTP 429", { source: "one115", retryable: true, details: { status } });
    }
    if (hasAuthRedirectUrlOrStatus(response)) {
        throw new JhsError("AUTH_REQUIRED", "115 未登录或登录态已失效，请登录 115 后重试", { source: "one115" });
    }
    if (typeof response?.data === "string") {
        return /** @type {any} */ (parsePayload(response.data, response));
    }
    if (response?.data == null) {
        const rawText = typeof response?.responseText === "string" ? response.responseText : "";
        return /** @type {any} */ (parsePayload(rawText, response));
    }
    if (isAuthRedirectOrHtml(response)) {
        throw new JhsError("AUTH_REQUIRED", "115 未登录或登录态已失效，请登录 115 后重试", { source: "one115" });
    }
    return /** @type {any} */ (response.data);
}

/** @param {number} delayMs @param {AbortSignal | undefined} signal */
function waitWithAbort(delayMs, signal) {
    if (signal?.aborted) {
        return Promise.reject(new JhsError("ABORTED", "请求已取消", { source: "one115", cause: signal.reason }));
    }
    if (delayMs <= 0) return Promise.resolve();
    return new Promise((/** @type {(value?: void) => void} */ resolve, reject) => {
        const onAbort = () => {
            clearTimeout(timer);
            reject(new JhsError("ABORTED", "请求已取消", { source: "one115", cause: signal?.reason }));
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, delayMs);
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}

/** Split a 115 search response payload into normalized video, external subtitle, and folder entries in a single pass.
 * @param {unknown} payload
 */
export function normalize115SearchEntries(payload) {
    const value = /** @type {any} */ (payload);
    if (!value || !Array.isArray(value.data)) throw new JhsError("INVALID_RESPONSE", "115 文件搜索响应无效", { source: "one115" });
    /** @type {any[]} */ const videos = [];
    /** @type {any[]} */ const subtitles = [];
    /** @type {any[]} */ const folders = [];
    for (const item of value.data) {
        if (!item || typeof item !== "object") continue;
        const name = String(item.n || item.file_name || "");
        const rawFileId = item.fid == null ? "" : String(item.fid).trim();
        if (!rawFileId || rawFileId === "0") {
            const folderId = String(item.cid ?? item.category_id ?? "").trim();
            if (/^\d+$/.test(folderId) && folderId !== "0" && name.trim()) {
                folders.push(Object.freeze({
                    folderId,
                    parentFolderId: String(item.pid ?? ""),
                    name,
                    createTime: String(item.t || item.create_time || ""),
                    isFolder: true,
                }));
            }
            continue;
        }
        if (VIDEO_EXTENSION_PATTERN.test(name)) {
            videos.push(Object.freeze({
                folderId: String(item.pid ?? item.cid ?? ""),
                fileId: rawFileId,
                videoId: String(item.pc || item.pick_code || ""),
                name,
                size: Number(item.s || item.size) || 0,
                createTime: String(item.t || item.create_time || ""),
                isVideo: true,
            }));
            continue;
        }
        if (SUBTITLE_EXTENSION_PATTERN.test(name)) {
            subtitles.push(Object.freeze({
                folderId: String(item.pid ?? item.cid ?? ""),
                fileId: rawFileId,
                name,
                size: Number(item.s || item.size) || 0,
                createTime: String(item.t || item.create_time || ""),
                isSubtitle: true,
            }));
        }
    }
    return Object.freeze({
        videos: Object.freeze(videos),
        subtitles: Object.freeze(subtitles),
        folders: Object.freeze(folders),
    });
}

/** @param {unknown} payload */
export function normalize115SearchResults(payload) {
    return normalize115SearchEntries(payload).videos;
}

/** @param {unknown} fileIds @param {string} errorMessage */
function normalizePositiveIds(fileIds, errorMessage) {
    if (!Array.isArray(fileIds)) throw new JhsError("UNSUPPORTED", errorMessage, { source: "one115" });
    if (!fileIds.length) return [];
    /** @type {string[]} */
    const normalized = [];
    for (const raw of fileIds) {
        const id = String(raw ?? "").trim();
        if (!/^\d+$/.test(id) || id === "0") throw new JhsError("UNSUPPORTED", errorMessage, { source: "one115" });
        if (!normalized.includes(id)) normalized.push(id);
    }
    return normalized;
}

/** @param {any} payload @param {string} fallbackMessage */
function assertConfirmedMutation(payload, fallbackMessage) {
    if (!payload || isErrorPayload(payload)) {
        const message = extractErrorMessage(payload, fallbackMessage);
        throw new JhsError(classify115OfflineError(message, payload), message, { source: "one115" });
    }
    if (payload.state !== true && payload.state !== 1 && payload.errno !== 0) {
        throw new JhsError("INVALID_RESPONSE", fallbackMessage, { source: "one115" });
    }
}

/** @param {unknown} path */
function parseFolderSegments(path) {
    const raw = typeof path === "string" ? path.trim() : "";
    if (!raw || /[\\:*?"<>|\x00-\x1f]/.test(raw)) {
        throw new JhsError("UNSUPPORTED", "115 目录路径无效", { source: "one115" });
    }
    const segments = raw.split("/").map((segment) => segment.trim()).filter(Boolean);
    if (segments.some((segment) => segment === "." || segment === ".." || INVALID_SEGMENT_CHARS.test(segment))) {
        throw new JhsError("UNSUPPORTED", "115 目录路径包含非法段", { source: "one115" });
    }
    return segments;
}

/** @param {{request: (options: Record<string, any>, scope?: any) => Promise<any>}} http @param {{searchMinIntervalMs?: number}} [adapterOptions] */
export function createOne115Adapter(http, adapterOptions = {}) {
    const rawSearchMinInterval = adapterOptions?.searchMinIntervalMs;
    const searchMinIntervalMs = rawSearchMinInterval == null
        ? DEFAULT_SEARCH_MIN_INTERVAL_MS
        : Math.max(0, Number(rawSearchMinInterval) || 0);
    let lastSearchDispatchAt = 0;
    let searchGate = Promise.resolve();

    /** @param {any} scope */
    const acquireSearchSlot = async (scope) => {
        const signal = scope?.signal;
        if (signal?.aborted) {
            throw new JhsError("ABORTED", "请求已取消", { source: "one115", cause: signal.reason });
        }
        scope?.assertActive?.();
        if (searchMinIntervalMs <= 0) return;
        const previous = searchGate;
        /** @type {() => void} */
        let release = () => {};
        searchGate = new Promise((resolve) => { release = resolve; });
        try {
            if (signal) {
                await consumeUntilAbort(previous, signal, () => new JhsError("ABORTED", "请求已取消", { source: "one115", cause: signal.reason }));
            } else {
                await previous;
            }
            while (lastSearchDispatchAt > 0) {
                const remaining = searchMinIntervalMs - (Date.now() - lastSearchDispatchAt);
                if (remaining <= 0) break;
                await waitWithAbort(remaining, signal);
            }
            if (signal?.aborted) {
                throw new JhsError("ABORTED", "请求已取消", { source: "one115", cause: signal.reason });
            }
            scope?.assertActive?.();
            lastSearchDispatchAt = Date.now();
        } finally {
            release();
        }
    };

    /** @param {string} url @param {Record<string, any>} [options] */
    const request = (url, options = {}) => http.request({
        providerId: "one115",
        capability: options.capability || "account.status",
        method: options.method || "GET",
        url,
        body: options.body,
        headers: { ...ONE115_REQUEST_HEADERS, ...options.headers },
        responseType: options.responseType || "json",
        requestOptions: { anonymous: false, ...options.requestOptions },
        urlPolicy: URL_POLICY,
        ...(options.timeout != null ? { timeout: options.timeout } : {}),
        ...(options.retryCount != null ? { retryCount: options.retryCount } : options.method === "POST" ? { retryCount: 0 } : {}),
        onDispatch: options.onDispatch,
    }, options.scope);

    /** @param {string | undefined} expectedAccountId @param {{scope?: any}} [options] */
    const assertExpectedAccount = async (expectedAccountId, options = {}) => {
        if (!expectedAccountId) return;
        const { accountId } = await adapter.getAccountIdentity(options);
        if (accountId !== String(expectedAccountId)) {
            throw Object.assign(new Error("115 账号已切换，请重新核对后操作"), { code: "SUBMISSION_ACCOUNT_CHANGED" });
        }
    };

    /** @param {string} path @param {{scope?: any}} [options] */
    const lookupFolderIdByPath = async (path, options = {}) => {
        const url = new URL("https://webapi.115.com/files/getid");
        url.searchParams.set("path", path);
        const response = await request(url.href, { capability: "folder.resolve", scope: options.scope });
        const payload = parse115ResponseOrThrow(response);
        if (isErrorPayload(payload)) {
            const message = extractErrorMessage(payload);
            const code = classify115OfflineError(message, payload);
            if (code === "AUTH_REQUIRED") {
                throw new JhsError("AUTH_REQUIRED", message || "请先登录 115", { source: "one115" });
            }
            if (code === "RATE_LIMITED") {
                throw new JhsError("RATE_LIMITED", message || "115 请求触发频控或风控验证，请稍后重试", { source: "one115", retryable: true });
            }
        }
        const id = String(payload?.id ?? payload?.cid ?? payload?.file_id ?? payload?.data?.id ?? "").trim();
        return /^\d+$/.test(id) && id !== "0" ? id : null;
    };

    const adapter = Object.freeze({
        contracts: ["AccountStatus", "CloudFile", "OfflineSubmission"],
        homeUrl: HOME_URL,
        /** @param {{page?: number, scope?: any, includeEvidence?: boolean}} [options] */
        async listTasks(options = {}) {
            const page = options.page ?? 1;
            const response = await request(`https://lixian.115.com/lixian/?ct=lixian&ac=task_lists&page=${page}`, { method: "POST", capability: "offline.list", scope: options.scope });
            const payload = parse115ResponseOrThrow(response);
            if (!payload?.state || isErrorPayload(payload)) {
                const message = extractErrorMessage(payload, "请先登录 115");
                const code = classify115OfflineError(message, payload);
                if (code === "RATE_LIMITED") {
                    throw new JhsError("RATE_LIMITED", message, { source: "one115", retryable: true });
                }
                throw new JhsError("AUTH_REQUIRED", message, { source: "one115" });
            }
            if (!Array.isArray(payload.tasks)) throw new JhsError("INVALID_RESPONSE", "115 任务列表无效", { source: "one115" });
            const labels = new Map([[0, "等待"], [1, "下载中"], [2, "完成"], [-1, "失败"]]);
            return {
                page,
                total: Number(payload.total || 0),
                items: payload.tasks.map((/** @type {any} */ task) => ({
                    id: String(task.info_hash),
                    name: String(task.name || ""),
                    status: labels.get(task.status) || String(task.status),
                    progress: Number(task.percentDone || 0),
                    ...(options.includeEvidence && typeof task.url === "string" && { resourceUrl: task.url }),
                })),
            };
        },
        /** @param {string} folderId @param {any} [options] */
        listDirectory(folderId, options) { return list115Directory(http, folderId, options); },
        /** @param {any} file @param {any} [options] */
        uploadSubtitle(file, options) { return upload115Subtitle(http, context => adapter.getAccountIdentity(context), file, options); },
        /** @param {any} file @param {any} [options] */
        async uploadAsset(file, options = {}) {
            if (options.expectedAccountId && file?.accountId && String(file.accountId) !== String(options.expectedAccountId)) {
                throw Object.assign(new Error("115 账号已切换，请重新确认目录"), { code: "SUBMISSION_ACCOUNT_CHANGED" });
            }
            const targetFile = file?.accountId || !options.expectedAccountId ? file : { ...file, accountId: String(options.expectedAccountId) };
            return upload115Asset(http, context => adapter.getAccountIdentity(context), targetFile, options);
        },
        /** @param {{scope?: any}} [options] */
        async checkAccount(options = {}) {
            try {
                const { accountId } = await adapter.getAccountIdentity(options);
                return Object.freeze({ authenticated: true, accountId });
            } catch (error) {
                const code = /** @type {any} */ (error)?.code;
                if (code === "AUTH_REQUIRED" || code === "LOGIN_REQUIRED") {
                    return Object.freeze({ authenticated: false, accountId: "" });
                }
                throw error;
            }
        },
        /** @param {{scope?: any}} [options] */
        async getAccountIdentity(options = {}) {
            const steps = [
                {
                    url: () => `https://115.com/?ct=offline&ac=space&_=${Date.now()}`,
                    extract: (/** @type {any} */ data) => (data?.sign
                        ? extractNumericAccountId(data, [["", "uid"], ["data", "uid"], ["", "user_id"], ["data", "user_id"]])
                        : ""),
                },
                {
                    url: () => "https://my.115.com/?ct=ajax&ac=nav",
                    extract: (/** @type {any} */ data) => (data?.state
                        ? extractNumericAccountId(data, [["data", "user_id"], ["data", "uid"], ["", "user_id"], ["", "uid"]])
                        : ""),
                },
                {
                    url: () => "https://webapi.115.com/files/index_info",
                    extract: (/** @type {any} */ data) => (data?.state
                        ? extractNumericAccountId(data, [["data", "user_id"], ["data", "uid"], ["", "user_id"], ["", "uid"]])
                        : ""),
                },
            ];
            for (const step of steps) {
                let response;
                try {
                    response = await request(step.url(), { capability: "account.status", scope: options.scope });
                    const payload = parse115ResponseOrThrow(response);
                    const message = extractErrorMessage(payload);
                    if (Number(payload?.errNo ?? payload?.errno) === RATE_LIMIT_ERROR_NUMBER
                        || ((!payload?.state || payload?.state === false || payload?.state === 0) && classify115OfflineError(message, payload) === "RATE_LIMITED")) {
                        throw new JhsError("RATE_LIMITED", message || "115 请求触发频控或风控验证，请稍后重试", { source: "one115", retryable: true });
                    }
                    if (payload?.state === false || payload?.state === 0 || AUTH_ERROR_NUMBERS.has(Number(payload?.errNo ?? payload?.errno))) {
                        continue;
                    }
                    const accountId = step.extract(payload);
                    if (accountId) return Object.freeze({ accountId });
                } catch (error) {
                    const code = /** @type {any} */ (error)?.code;
                    if (code === "AUTH_REQUIRED" || code === "PARSE_ERROR" || code === "INVALID_RESPONSE" || code === "NOT_FOUND") {
                        continue;
                    }
                    throw error;
                }
            }
            throw new JhsError("AUTH_REQUIRED", "115 未登录或登录态已失效，请登录 115 后重试", { source: "one115" });
        },
        /** @param {string} keyword @param {{scope?: any, offset?: number, limit?: number, ttlMs?: number, force?: boolean, mediaType?: "video" | string}} [options] */
        async searchFilePage(keyword, options = {}) {
            const offset = Math.max(0, Math.trunc(Number(options.offset) || 0));
            const limit = Math.max(1, Math.min(100, Math.trunc(Number(options.limit) || 50)));
            const url = new URL("https://webapi.115.com/files/search");
            url.searchParams.set("search_value", keyword);
            url.searchParams.set("offset", String(offset));
            url.searchParams.set("limit", String(limit));
            if (options.mediaType === "video") url.searchParams.set("type", "4");
            await acquireSearchSlot(options.scope);
            const response = await request(url.href, {
                capability: "file.search",
                scope: options.scope,
                timeout: SEARCH_TIMEOUT_MS,
                retryCount: 0,
            });
            const payload = parse115ResponseOrThrow(response);
            if (isErrorPayload(payload)) {
                const message = extractErrorMessage(payload, "115 文件查询失败");
                throw new JhsError(classify115OfflineError(message, payload), message, { source: "one115" });
            }
            const { videos: items, subtitles, folders } = normalize115SearchEntries(payload);
            if (payload.data.length > limit) throw new JhsError("INVALID_RESPONSE", "115 返回条目超过请求分页上限", { source: "one115" });
            const count = payload.count == null ? null : Number(payload.count);
            const total = count !== null && Number.isSafeInteger(count) && count >= 0 ? count : null;
            const nextOffset = offset + payload.data.length;
            let hasMore = total === null ? payload.data.length === limit : nextOffset < total;
            if (hasMore && !payload.data.length) {
                if (offset === 0) throw new JhsError("INVALID_RESPONSE", "115 分页未推进", { source: "one115" });
                hasMore = false;
            }
            return Object.freeze({ items, subtitles, folders, total, nextOffset, hasMore, scanned: payload.data.length });
        },
        /** @param {string} keyword @param {{scope?: any, offset?: number, limit?: number, ttlMs?: number, force?: boolean}} [options] */
        async searchFiles(keyword, options = {}) { return (await adapter.searchFilePage(keyword, options)).items; },
        /** Search 115 folders using type=0 and retain only folder entries.
         * @param {string} keyword @param {{scope?: any, offset?: number, limit?: number}} [options]
         */
        async searchFolders(keyword, options = {}) {
            const query = typeof keyword === "string" ? keyword.trim() : "";
            if (!query) throw new JhsError("UNSUPPORTED", "115 目录搜索关键词无效", { source: "one115" });
            const offset = Math.max(0, Math.trunc(Number(options.offset) || 0));
            const limit = Math.max(1, Math.min(100, Math.trunc(Number(options.limit) || 50)));
            const url = new URL("https://webapi.115.com/files/search");
            url.searchParams.set("search_value", query);
            url.searchParams.set("offset", String(offset));
            url.searchParams.set("limit", String(limit));
            url.searchParams.set("type", "0");
            const response = await request(url.href, { capability: "folder.search", scope: options.scope });
            const payload = parse115ResponseOrThrow(response);
            if (isErrorPayload(payload)) {
                const message = extractErrorMessage(payload, "115 目录搜索失败");
                throw new JhsError(classify115OfflineError(message, payload), message, { source: "one115" });
            }
            if (!payload || !Array.isArray(payload.data)) throw new JhsError("INVALID_RESPONSE", "115 目录搜索响应无效", { source: "one115" });
            if (payload.data.length > limit) throw new JhsError("INVALID_RESPONSE", "115 返回条目超过请求分页上限", { source: "one115" });
            const items = Object.freeze(payload.data
                .filter((/** @type {any} */ item) => !item?.fid || String(item.fid) === "0")
                .map((/** @type {any} */ item) => Object.freeze({
                    folderId: String(item.cid ?? item.category_id ?? ""),
                    parentFolderId: String(item.pid ?? ""),
                    name: String(item.n || item.file_name || ""),
                    createTime: String(item.t || item.create_time || ""),
                }))
                .filter((/** @type {{folderId: string, name: string}} */ item) => /^\d+$/.test(item.folderId) && Boolean(item.name)));
            const count = payload.count == null ? null : Number(payload.count);
            const total = count !== null && Number.isSafeInteger(count) && count >= 0 ? count : null;
            const nextOffset = offset + payload.data.length;
            let hasMore = total === null ? payload.data.length === limit : nextOffset < total;
            if (hasMore && !payload.data.length) {
                if (offset === 0) throw new JhsError("INVALID_RESPONSE", "115 分页未推进", { source: "one115" });
                hasMore = false;
            }
            return Object.freeze({ items, total, nextOffset, hasMore, scanned: payload.data.length });
        },
        /** @param {string} resource @param {{scope?: any, folderId?: string, expectedAccountId?: string, onMutationDispatch?: () => void}} [options] */
        async submit(resource, options = {}) {
            if (!/^magnet:/i.test(resource) && !/^ed2k:/i.test(resource)) throw new JhsError("UNSUPPORTED", "Unsupported offline URL", { source: "one115" });
            const infoResponse = await request(`https://115.com/?ct=offline&ac=space&_=${Date.now()}`, { capability: "offline.submit", scope: options.scope });
            const info = parse115ResponseOrThrow(infoResponse);
            const infoMessage = extractErrorMessage(info);
            if (Number(info?.errNo ?? info?.errno) === RATE_LIMIT_ERROR_NUMBER
                || (!info?.sign && classify115OfflineError(infoMessage, info) === "RATE_LIMITED")) {
                throw new JhsError("RATE_LIMITED", infoMessage || "115 请求触发频控或风控验证，请稍后重试", { source: "one115", retryable: true });
            }
            if (!info?.sign) throw new JhsError("AUTH_REQUIRED", "115 未登录或离线空间信息获取失败", { source: "one115" });
            let uid = extractNumericAccountId(info, [["", "uid"], ["data", "uid"], ["", "user_id"], ["data", "user_id"]]);
            if (!uid) {
                uid = (await adapter.getAccountIdentity(options)).accountId;
            }
            if (options.expectedAccountId && uid !== String(options.expectedAccountId)) {
                throw Object.assign(new Error("115 账号已切换，请重新核对任务"), { code: "SUBMISSION_ACCOUNT_CHANGED" });
            }
            const body = new URLSearchParams({ url: resource, wp_path_id: options.folderId || "", uid, sign: info.sign, time: String(info.time || "") }).toString();
            const response = await request("https://115.com/web/lixian/?ct=lixian&ac=add_task_url", { capability: "offline.submit", scope: options.scope, method: "POST", body, responseType: "text", headers: { "Content-Type": "application/x-www-form-urlencoded" }, onDispatch: options.onMutationDispatch });
            const payload = parse115ResponseOrThrow(response);
            if (!payload || isErrorPayload(payload)) {
                const message = extractErrorMessage(payload, "115 离线任务创建失败"), code = classify115OfflineError(message, payload);
                throw new JhsError(code, message, { source: "one115", details: { state: payload?.state ?? null, ...(payload && { submissionOutcome: "rejected" }) } });
            }
            if (payload.state !== true && payload.state !== 1) throw new JhsError("INVALID_RESPONSE", "115 未返回明确的离线任务创建成功状态", { source: "one115" });
            return Object.freeze({ success: true, taskId: String(payload.task_id || payload.info_hash || "") });
        },
        /** @param {string} fileId @param {string} newName @param {{scope?: any, expectedAccountId?: string, skipAccountCheck?: boolean, onMutationDispatch?: () => void, onDispatch?: () => void}} [options] */
        async renameFile(fileId, newName, options = {}) {
            if (typeof fileId !== "string" && typeof fileId !== "number") {
                throw new JhsError("UNSUPPORTED", "115 重命名文件 ID 无效", { source: "one115" });
            }
            const [fid] = normalizePositiveIds([fileId], "115 重命名文件 ID 无效");
            if (/^0+$/.test(fid)) throw new JhsError("UNSUPPORTED", "115 重命名文件 ID 无效", { source: "one115" });
            const fileName = typeof newName === "string" ? newName.trim() : "";
            if (!fileName || INVALID_SEGMENT_CHARS.test(fileName)) {
                throw new JhsError("UNSUPPORTED", "115 重命名文件名无效", { source: "one115" });
            }
            if (options.expectedAccountId && options.skipAccountCheck !== true
                && (await adapter.getAccountIdentity(options)).accountId !== String(options.expectedAccountId)) {
                throw new JhsError("AUTH_REQUIRED", "115 账号已切换，请重新匹配后操作", { source: "one115" });
            }
            const body = new URLSearchParams({ fid, file_name: fileName }).toString();
            const response = await request("https://webapi.115.com/files/edit", {
                capability: "file.rename",
                scope: options.scope,
                method: "POST",
                body,
                responseType: "json",
                headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
                retryCount: 0,
                onDispatch: options.onMutationDispatch ?? options.onDispatch,
            });
            const payload = parse115ResponseOrThrow(response);
            if (isErrorPayload(payload)) {
                const message = extractErrorMessage(payload, "115 重命名失败");
                throw new JhsError(classify115OfflineError(message, payload), message, { source: "one115" });
            }
            if (payload?.state !== true && payload?.state !== 1 && payload?.success !== true && payload?.errno !== 0) {
                throw new JhsError("INVALID_RESPONSE", "115 重命名结果待确认，请刷新匹配", { source: "one115" });
            }
            return Object.freeze({ success: true });
        },
        /** Soft-delete 115 files/folders into the recycle bin in batches of 60.
         * @param {string[]} fileIds @param {{scope?: any, expectedAccountId?: string, onMutationDispatch?: () => void}} [options]
         */
        async deleteFiles(fileIds, options = {}) {
            const ids = normalizePositiveIds(fileIds, "115 删除文件 ID 无效");
            await assertExpectedAccount(options.expectedAccountId, options);
            if (!ids.length) return Object.freeze({ success: true, deleted: 0, batches: 0 });
            let batches = 0;
            for (let offset = 0; offset < ids.length; offset += DELETE_BATCH_SIZE) {
                if (offset > 0) await assertExpectedAccount(options.expectedAccountId, options);
                const chunk = ids.slice(offset, offset + DELETE_BATCH_SIZE);
                const params = new URLSearchParams();
                chunk.forEach((id, index) => params.set(`fid[${index}]`, id));
                params.set("ignore_warn", "1");
                const response = await request("https://webapi.115.com/rb/delete", {
                    capability: "file.delete",
                    scope: options.scope,
                    method: "POST",
                    body: params.toString(),
                    headers: { "Content-Type": "application/x-www-form-urlencoded" },
                    onDispatch: options.onMutationDispatch,
                });
                assertConfirmedMutation(parse115ResponseOrThrow(response), "115 删除操作未确认");
                batches += 1;
            }
            return Object.freeze({ success: true, deleted: ids.length, batches });
        },
        /** Move 115 files/folders to a target folder with optional conflict policies.
         * @param {string[]} fileIds @param {string} targetFolderId @param {{scope?: any, expectedAccountId?: string, conflictPolicy?: Record<string, string> | string, onMutationDispatch?: () => void}} [options]
         */
        async moveItems(fileIds, targetFolderId, options = {}) {
            const ids = normalizePositiveIds(fileIds, "115 移动条目 ID 无效");
            const pid = String(targetFolderId ?? "").trim();
            if (!/^\d+$/.test(pid)) throw new JhsError("UNSUPPORTED", "115 目标目录 ID 无效", { source: "one115" });
            await assertExpectedAccount(options.expectedAccountId, options);
            if (!ids.length) return Object.freeze({ success: true, moved: 0 });
            const params = new URLSearchParams();
            ids.forEach((id, index) => params.set(`fid[${index}]`, id));
            params.set("pid", pid);
            params.set("move_proid", "");
            if (options.conflictPolicy) {
                /** @type {Record<string, {action: string}>} */
                const policyMap = {};
                if (typeof options.conflictPolicy === "string") {
                    for (const id of ids) policyMap[id] = { action: options.conflictPolicy };
                } else {
                    for (const id of ids) {
                        const action = options.conflictPolicy[id];
                        if (action) policyMap[id] = { action };
                    }
                }
                if (Object.keys(policyMap).length) params.set("conflict_policy", JSON.stringify(policyMap));
            }
            const response = await request("https://webapi.115.com/files/move", {
                capability: "file.move",
                scope: options.scope,
                method: "POST",
                body: params.toString(),
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                onDispatch: options.onMutationDispatch,
            });
            assertConfirmedMutation(parse115ResponseOrThrow(response), "115 移动操作未确认");
            return Object.freeze({ success: true, moved: ids.length });
        },
        /** Create a single folder under parentFolderId.
         * @param {string} name @param {string} [parentFolderId] @param {{scope?: any, expectedAccountId?: string, onMutationDispatch?: () => void}} [options]
         */
        async createFolder(name, parentFolderId = "0", options = {}) {
            const folderName = typeof name === "string" ? name.trim() : "";
            if (!folderName || folderName === "." || folderName === ".." || folderName.length > 180 || INVALID_SEGMENT_CHARS.test(folderName)) {
                throw new JhsError("UNSUPPORTED", "115 目录名称无效", { source: "one115" });
            }
            const pid = String(parentFolderId ?? "0").trim() || "0";
            if (!/^\d+$/.test(pid)) throw new JhsError("UNSUPPORTED", "115 父目录 ID 无效", { source: "one115" });
            await assertExpectedAccount(options.expectedAccountId, options);
            const body = new URLSearchParams({ cname: folderName, pid }).toString();
            const response = await request("https://webapi.115.com/files/add", {
                capability: "folder.create",
                scope: options.scope,
                method: "POST",
                body,
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                onDispatch: options.onMutationDispatch,
            });
            const payload = parse115ResponseOrThrow(response);
            assertConfirmedMutation(payload, "115 新建目录未确认");
            const folderId = String(payload?.cid ?? payload?.cate_id ?? payload?.id ?? payload?.file_id ?? "").trim();
            if (!/^\d+$/.test(folderId) || folderId === "0") {
                throw new JhsError("INVALID_RESPONSE", "115 未返回有效的目录 ID", { source: "one115" });
            }
            return Object.freeze({ success: true, folderId, name: folderName, parentFolderId: pid });
        },
        /** Resolve a folder path read-only by default; create missing segments only when create is explicitly true.
         * @param {string} path @param {{create?: boolean, expectedAccountId?: string, scope?: any, onMutationDispatch?: () => void}} [options]
         */
        async ensureFolderPath(path, options = {}) {
            const segments = parseFolderSegments(path);
            await assertExpectedAccount(options.expectedAccountId, options);
            if (!segments.length) return Object.freeze({ folderId: "0", path: "/", created: false, exists: true });
            const normalizedPath = `/${segments.join("/")}`;
            const existing = await lookupFolderIdByPath(normalizedPath, options);
            if (existing) return Object.freeze({ folderId: existing, path: normalizedPath, created: false, exists: true });
            if (options.create !== true) {
                return Object.freeze({ folderId: null, path: normalizedPath, created: false, exists: false });
            }
            let currentId = "0";
            let prefix = "";
            let created = false;
            for (const segment of segments) {
                prefix = prefix ? `${prefix}/${segment}` : segment;
                const found = !created && `/${prefix}` === normalizedPath ? null : await lookupFolderIdByPath(`/${prefix}`, options);
                if (found) {
                    currentId = found;
                    continue;
                }
                const made = await adapter.createFolder(segment, currentId, {
                    scope: options.scope,
                    expectedAccountId: options.expectedAccountId,
                    onMutationDispatch: options.onMutationDispatch,
                });
                currentId = made.folderId;
                created = true;
            }
            return Object.freeze({ folderId: currentId, path: normalizedPath, created, exists: true });
        },
        /** Request a temporary direct stream URL via proapi downurl.
         * @param {Record<string, any> | string} match @param {Record<string, any>} [options]
         */
        getDirectUrl(match, options = {}) {
            const pickCode = typeof match === "string" ? match : (match?.videoId ?? match?.pickCode ?? match?.pickcode ?? "");
            return request115DirectUrl(http, pickCode, options);
        },
        /** @param {Record<string, any>} match @param {"official" | "115master" | string} [mode] */
        getPlayUrl(match, mode = "official") {
            const pickCode = String(match?.videoId ?? match?.pickCode ?? match?.pickcode ?? "").trim();
            if (!pickCode) return null;
            const pc = encodeURIComponent(pickCode);
            if (mode === "115master") {
                const cid = String(match?.folderId ?? match?.cid ?? "").trim();
                return `https://115.com/web/lixian/master/video/?${cid ? `cid=${encodeURIComponent(cid)}&` : ""}pick_code=${pc}`;
            }
            return `https://115vod.com/?pickcode=${pc}&share_id=0`;
        },
        /** @param {string} folderId */
        getFolderUrl(folderId) {
            const cid = String(folderId ?? "").trim();
            return /^\d+$/.test(cid) ? `https://115.com/?cid=${encodeURIComponent(cid)}&offset=0&mode=wangpan` : null;
        },
    });
    return adapter;
}

export default defineIntegration({
    id: "one115",
    trustClass: "builtin-public",
    hosts: ["115.com", "aliyuncs.com"],
    capabilities: [...CAPABILITIES],
    requires: [SERVICE.http],
    createClient: (/** @type {any} */ dependencies) => Object.freeze({ http: dependencies[SERVICE.http] }),
    createAdapter: (/** @type {any} */ client) => createOne115Adapter(client.http),
    createHostAdapter: null,
    cachePolicy: Object.fromEntries(CAPABILITIES.map((capability) => [capability, "none"])),
    quality: "silver",
});
