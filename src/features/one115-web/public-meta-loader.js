// @ts-check

import { createObjectUrlPool } from "../../core/object-url-pool.js";
import { isAbortError } from "../../core/jhs-error.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { buildPublicImageHeaders, isJavBusImageHost } from "../../core/public-image-request.js";
import { isPlainObject } from "../../core/serialized-data.js";

export const ONE115_PUBLIC_META_CACHE_KEY = "jhs_one15_public_meta_cache_v1";
export const ONE115_PUBLIC_META_CACHE_VERSION = 1;
export const ONE115_PUBLIC_META_HIT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const ONE115_PUBLIC_META_MISS_TTL_MS = 5 * 60 * 1000;
export const ONE115_PUBLIC_META_ACCESS_PERSIST_INTERVAL_MS = 60 * 60 * 1000;
export const MAX_ONE115_PUBLIC_META_ENTRIES = 1500;
export const MAX_PUBLIC_IMAGE_BYTES = 5 * 1024 * 1024;
/** @type {readonly PublicMetaSourceId[]} */
export const ALLOWED_PUBLIC_META_SOURCES = Object.freeze(["javbus", "javdb", "fc2"]);

const DEFAULT_MAX_CONCURRENCY = 2;
const DEFAULT_MIN_INTERVAL_MS = 400;
const DEFAULT_RATE_LIMIT_NOTIFY_WINDOW_MS = 15 * 1000;
const COVER_FALLBACK_HIT_TTL_MS = 30 * 60 * 1000;
const COVER_FALLBACK_MISS_TTL_MS = 5 * 60 * 1000;
const MAX_COVER_FALLBACK_ENTRIES = 500;
const RATE_LIMITED_CODES = new Set(["RATE_LIMITED", "CIRCUIT_OPEN"]);

const ALLOWED_SOURCE_SET = new Set(ALLOWED_PUBLIC_META_SOURCES);
const PRIVATE_IPV4_PATTERNS = [
    /^10\./,
    /^127\./,
    /^169\.254\./,
    /^192\.168\./,
    /^172\.(?:1[6-9]|2\d|3[01])\./,
    /^0\./,
];
const PLACEHOLDER_URL_PATTERN = /\/(?:loading|placeholder|no[-_]?image|actor_unknow|default[-_]?cover)(?:[._/?#-]|$)/i;
const FORBIDDEN_CACHE_FIELDS = new Set([
    "fileid",
    "file_id",
    "videoid",
    "video_id",
    "pickcode",
    "pick_code",
    "folderid",
    "folder_id",
    "cid",
    "fid",
    "pc",
    "path",
    "netdiskpath",
    "netdisk_path",
    "directurl",
    "direct_url",
    "downloadurl",
    "download_url",
    "cookie",
    "cookies",
    "setcookie",
    "set_cookie",
    "authorization",
    "token",
    "credential",
    "credentials",
    "accountid",
    "account_id",
    "uid",
]);

/** @typedef {"javbus" | "javdb" | "fc2"} PublicMetaSourceId */
/** @typedef {{ code: string, title?: string, titleZh?: string, coverUrl?: string, actors?: string[], date?: string, director?: string, duration?: string | number, maker?: string, publisher?: string, series?: string, tags?: string[], sampleImages?: Array<{url: string, thumbnail: string | null}>, stills?: string[] }} PublicMetaRecord */
/** @typedef {{ version: number, entries: Record<string, { miss: boolean, source: PublicMetaSourceId, meta: PublicMetaRecord | null, updatedAt: number, lastAccessAt: number }> }} PublicMetaCachePayload */
/** @typedef {"ok" | "not_found" | "rate_limited" | "error"} PublicMetaStatus */
/** @typedef {{ ok: true, coverUrl: string } | { ok: false, reason: "skipped" | "rate-limited" | "not-found" | "error" }} CoverFallbackResult */

/** @param {AbortSignal | undefined} signal @returns {Error} */
function toAbortError(signal) {
    if (signal?.reason instanceof Error) return signal.reason;
    return new DOMException("The operation was aborted.", "AbortError");
}

/** @param {unknown} error @returns {string} */
function extractErrorCode(error) {
    return typeof /** @type {{ code?: unknown }} */ (error)?.code === "string"
        ? /** @type {{ code: string }} */ (error).code.trim().toUpperCase()
        : "";
}

/** @param {unknown} error @returns {boolean} */
function isRateLimitError(error) {
    return RATE_LIMITED_CODES.has(extractErrorCode(error));
}

/** @param {unknown} error @param {string} fallbackDomain @returns {{ domain: string, remainingSeconds: number }} */
function extractRateLimitPayload(error, fallbackDomain) {
    const errObj = /** @type {any} */ (error);
    const domain = String(errObj?.details?.domain || fallbackDomain || "").trim().toLowerCase() || "unknown";
    const rawRemaining = Number(errObj?.details?.remainingSeconds);
    const remainingSeconds = Number.isFinite(rawRemaining) && rawRemaining > 0 ? Math.ceil(rawRemaining) : 0;
    return { domain, remainingSeconds };
}

/** @param {string} httpsUrl @returns {string} */
function resolveImageProviderId(httpsUrl) {
    try {
        return isJavBusImageHost(new URL(httpsUrl).hostname) ? "javbus-image" : "public-image";
    } catch {
        return "public-image";
    }
}

/** @param {unknown} error @returns {{ status: number, responseClass: string }} */
function extractRedactedErrorMeta(error) {
    const errObj = /** @type {any} */ (error);
    const status = Number(errObj?.details?.status ?? errObj?.status) || 0;
    const responseClass = String(
        errObj?.details?.responseClass
        || (errObj?.code ? String(errObj.code).toLowerCase() : "unknown"),
    );
    return { status, responseClass };
}

/** Create a bounded concurrency and minimum-start-interval queue honoring AbortSignal.
 * @param {number} maxConcurrency
 * @param {number} minIntervalMs
 */
function createRequestPool(maxConcurrency, minIntervalMs) {
    let active = 0;
    let lastStartAt = -Infinity;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timerId = null;
    /** @type {Array<{ run: () => Promise<any>, signal?: AbortSignal, resolve: (value: any) => void, reject: (reason?: any) => void, onAbort?: () => void }>} */
    const queue = [];

    const clearTimer = () => {
        if (timerId !== null) {
            clearTimeout(timerId);
            timerId = null;
        }
    };

    const drain = () => {
        while (active < maxConcurrency && queue.length > 0) {
            const next = queue[0];
            if (next.signal?.aborted) {
                queue.shift();
                if (next.onAbort) next.signal.removeEventListener("abort", next.onAbort);
                next.reject(toAbortError(next.signal));
                continue;
            }
            const elapsed = Date.now() - lastStartAt;
            const waitMs = lastStartAt === -Infinity ? 0 : Math.max(0, minIntervalMs - elapsed);
            if (waitMs > 0) {
                if (timerId === null) {
                    timerId = setTimeout(() => {
                        timerId = null;
                        drain();
                    }, waitMs);
                }
                break;
            }
            clearTimer();
            queue.shift();
            if (next.signal && next.onAbort) {
                next.signal.removeEventListener("abort", next.onAbort);
            }
            active += 1;
            lastStartAt = Date.now();
            let resultPromise;
            try {
                resultPromise = Promise.resolve(next.run());
            } catch (error) {
                resultPromise = Promise.reject(error);
            }
            resultPromise.then(next.resolve, next.reject).finally(() => {
                active -= 1;
                drain();
            });
        }
        if (queue.length === 0) clearTimer();
    };

    /**
     * @template T
     * @param {() => Promise<T>} run
     * @param {AbortSignal | undefined} signal
     * @returns {Promise<T>}
     */
    const enqueue = (run, signal) => {
        if (signal?.aborted) {
            return Promise.reject(toAbortError(signal));
        }
        return new Promise((resolve, reject) => {
            /** @type {{ run: () => Promise<any>, signal?: AbortSignal, resolve: (value: any) => void, reject: (reason?: any) => void, onAbort?: () => void }} */
            const item = { run, signal, resolve, reject };
            if (signal) {
                const onAbort = () => {
                    const index = queue.indexOf(item);
                    if (index !== -1) queue.splice(index, 1);
                    signal.removeEventListener("abort", onAbort);
                    reject(toAbortError(signal));
                    drain();
                };
                item.onAbort = onAbort;
                signal.addEventListener("abort", onAbort, { once: true });
            }
            queue.push(item);
            drain();
        });
    };

    return { enqueue };
}

/** @param {string} hostname @returns {boolean} */
function isPrivateHost(hostname) {
    const value = hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
    if (!value || value === "localhost" || value.endsWith(".localhost") || value === "::" || value === "::1") {
        return true;
    }
    const mapped = /^::ffff:([\da-f]{1,4}):([\da-f]{1,4})$/.exec(value);
    if (mapped) {
        const high = parseInt(mapped[1], 16);
        const low = parseInt(mapped[2], 16);
        const ipv4 = `${high >>> 8}.${high & 255}.${low >>> 8}.${low & 255}`;
        return PRIVATE_IPV4_PATTERNS.some((pattern) => pattern.test(ipv4));
    }
    if (value.includes(":")) {
        const first = Number.parseInt(value.split(":")[0], 16);
        return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
    }
    return PRIVATE_IPV4_PATTERNS.some((pattern) => pattern.test(value));
}

/** Normalize an external image URL to public HTTPS, rejecting private hosts and dangerous schemes.
 * @param {unknown} rawUrl
 * @returns {string}
 */
export function normalizePublicImageHttpsUrl(rawUrl) {
    const text = String(rawUrl ?? "").trim();
    if (!text || text.startsWith("#") || /^(?:data|blob|javascript|vbscript|file):/i.test(text)) return "";
    let parsed;
    try {
        parsed = new URL(text);
    } catch {
        /* malformed URL rejected */
        return "";
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (parsed.username || parsed.password) return "";
    if (isPrivateHost(parsed.hostname)) return "";
    if (PLACEHOLDER_URL_PATTERN.test(parsed.pathname)) return "";
    if (parsed.protocol === "http:") parsed.protocol = "https:";
    return parsed.href;
}

/** @param {unknown} data @returns {ArrayBuffer | null} */
function toExactArrayBuffer(data) {
    if (data instanceof ArrayBuffer) return data;
    if (ArrayBuffer.isView(data)) {
        return /** @type {ArrayBuffer} */ (data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    }
    return null;
}

/** Detect supported image format from magic bytes (JPEG, PNG, WebP, GIF).
 * @param {ArrayBuffer} bytes
 * @returns {{mimeType: "image/jpeg" | "image/png" | "image/webp" | "image/gif", ext: "jpg" | "png" | "webp" | "gif"} | null}
 */
export function detectPublicImageFormat(bytes) {
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength < 4 || bytes.byteLength > MAX_PUBLIC_IMAGE_BYTES) {
        return null;
    }
    const view = new Uint8Array(bytes);
    if (view[0] === 0xff && view[1] === 0xd8 && view[2] === 0xff) {
        return { mimeType: "image/jpeg", ext: "jpg" };
    }
    if (view[0] === 0x89 && view[1] === 0x50 && view[2] === 0x4e && view[3] === 0x47) {
        return { mimeType: "image/png", ext: "png" };
    }
    if (
        view.byteLength >= 12
        && view[0] === 0x52 && view[1] === 0x49 && view[2] === 0x46 && view[3] === 0x46
        && view[8] === 0x57 && view[9] === 0x45 && view[10] === 0x42 && view[11] === 0x50
    ) {
        return { mimeType: "image/webp", ext: "webp" };
    }
    if (
        view.byteLength >= 6
        && view[0] === 0x47 && view[1] === 0x49 && view[2] === 0x46
        && view[3] === 0x38 && (view[4] === 0x37 || view[4] === 0x39) && view[5] === 0x61
    ) {
        return { mimeType: "image/gif", ext: "gif" };
    }
    return null;
}

/** @param {unknown} headers @returns {string} */
function extractContentType(headers) {
    if (typeof headers === "string") {
        const match = headers.match(/(?:^|\r?\n)content-type:\s*([^;\r\n]+)/i);
        return match ? match[1].trim().toLowerCase() : "";
    }
    if (headers && typeof headers === "object") {
        for (const [key, value] of Object.entries(headers)) {
            if (key.toLowerCase() === "content-type") {
                return String(value ?? "").split(";")[0].trim().toLowerCase();
            }
        }
    }
    return "";
}

/** @param {string} contentType @returns {boolean} */
function isRejectedContentType(contentType) {
    if (!contentType) return false;
    if (contentType.startsWith("image/")) return false;
    if (contentType === "application/octet-stream" || contentType === "binary/octet-stream") return false;
    return true;
}

/** @param {unknown} code @returns {string} */
function normalizeCodeKey(code) {
    return String(code ?? "").trim().toUpperCase();
}

/** Detect any forbidden 115 logged-in field iteratively across arbitrary depth with cycle protection.
 * @param {unknown} value
 * @returns {boolean}
 */
function hasForbiddenField(value) {
    if (!value || typeof value !== "object") return false;
    const seen = new WeakSet();
    /** @type {unknown[]} */
    const stack = [value];
    while (stack.length) {
        const current = stack.pop();
        if (!current || typeof current !== "object") continue;
        if (seen.has(current)) continue;
        seen.add(current);
        if (Array.isArray(current)) {
            for (const item of current) {
                if (item && typeof item === "object") stack.push(item);
            }
            continue;
        }
        for (const [key, child] of Object.entries(current)) {
            if (FORBIDDEN_CACHE_FIELDS.has(key.toLowerCase())) return true;
            if (child && typeof child === "object") stack.push(child);
        }
    }
    return false;
}

/** @param {unknown} raw @returns {string[]} */
function normalizeStringList(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    /** @type {string[]} */
    const list = [];
    for (const item of raw) {
        const text = typeof item === "string" ? item.trim() : "";
        if (!text || seen.has(text)) continue;
        seen.add(text);
        list.push(text);
    }
    return list;
}

/** @param {unknown} raw @returns {Array<{url: string, thumbnail: string | null}>} */
function normalizeSampleImages(raw) {
    if (!Array.isArray(raw)) return [];
    /** @type {Array<{url: string, thumbnail: string | null}>} */
    const result = [];
    const seen = new Set();
    for (const item of raw) {
        const url = typeof item === "string"
            ? normalizePublicImageHttpsUrl(item)
            : normalizePublicImageHttpsUrl(item?.url);
        if (!url || seen.has(url)) continue;
        seen.add(url);
        const thumbnail = typeof item === "object" && item && "thumbnail" in item
            ? (normalizePublicImageHttpsUrl(item.thumbnail) || null)
            : null;
        result.push({ url, thumbnail });
    }
    return result;
}

/** @param {string} code @param {Record<string, any>} raw @returns {PublicMetaRecord} */
function sanitizeMetaRecord(code, raw) {
    /** @type {PublicMetaRecord} */
    const clean = { code };
    if (typeof raw.title === "string" && raw.title.trim()) clean.title = raw.title.trim();
    if (typeof raw.titleZh === "string" && raw.titleZh.trim()) clean.titleZh = raw.titleZh.trim();
    const coverUrl = normalizePublicImageHttpsUrl(raw.coverUrl);
    if (coverUrl) clean.coverUrl = coverUrl;
    const actors = normalizeStringList(raw.actors);
    if (actors.length) clean.actors = actors;
    if (typeof raw.date === "string" && raw.date.trim()) clean.date = raw.date.trim();
    if (typeof raw.director === "string" && raw.director.trim()) clean.director = raw.director.trim();
    if (typeof raw.duration === "string" && raw.duration.trim()) clean.duration = raw.duration.trim();
    else if (typeof raw.duration === "number" && Number.isFinite(raw.duration) && raw.duration >= 0) clean.duration = raw.duration;
    if (typeof raw.maker === "string" && raw.maker.trim()) clean.maker = raw.maker.trim();
    if (typeof raw.publisher === "string" && raw.publisher.trim()) clean.publisher = raw.publisher.trim();
    if (typeof raw.series === "string" && raw.series.trim()) clean.series = raw.series.trim();
    const tags = normalizeStringList(raw.tags ?? raw.genres);
    if (tags.length) clean.tags = tags;
    const sampleImages = normalizeSampleImages(raw.sampleImages ?? raw.stills);
    if (sampleImages.length) {
        clean.sampleImages = sampleImages;
        clean.stills = sampleImages.map((entry) => entry.url);
    }
    return clean;
}

/** @param {Record<string, any>} entries */
function pruneLruEntries(entries) {
    const pairs = Object.entries(entries);
    if (pairs.length <= MAX_ONE115_PUBLIC_META_ENTRIES) return entries;
    pairs.sort((left, right) => {
        const accessDiff = (left[1].lastAccessAt || left[1].updatedAt || 0) - (right[1].lastAccessAt || right[1].updatedAt || 0);
        if (accessDiff !== 0) return accessDiff;
        return left[0].localeCompare(right[0]);
    });
    return Object.fromEntries(pairs.slice(pairs.length - MAX_ONE115_PUBLIC_META_ENTRIES));
}

/**
 * Parse raw cache storage payload with strict fail-closed validation.
 * @param {unknown} raw
 * @returns {{ readonlyLocked: boolean, entries: PublicMetaCachePayload["entries"] }}
 */
function parseCachePayload(raw) {
    if (raw === undefined || raw === null) {
        return { readonlyLocked: false, entries: {} };
    }
    let parsed = raw;
    if (typeof raw === "string") {
        try {
            parsed = JSON.parse(raw);
        } catch {
            /* corrupt JSON locks cache read/write */
            return { readonlyLocked: true, entries: {} };
        }
    }
    if (!isPlainObject(parsed)) {
        return { readonlyLocked: true, entries: {} };
    }
    if (
        !Object.hasOwn(parsed, "version")
        || !Number.isInteger(parsed.version)
        || parsed.version !== ONE115_PUBLIC_META_CACHE_VERSION
    ) {
        return { readonlyLocked: true, entries: {} };
    }
    if (parsed.entries !== undefined && !isPlainObject(parsed.entries)) {
        return { readonlyLocked: true, entries: {} };
    }
    /** @type {PublicMetaCachePayload["entries"]} */
    const entries = {};
    for (const [rawKey, entry] of Object.entries(parsed.entries ?? {})) {
        const key = normalizeCodeKey(rawKey);
        if (!key || !isPlainObject(entry)) continue;
        if (!ALLOWED_SOURCE_SET.has(entry.source)) continue;
        const updatedAt = Number(entry.updatedAt);
        const lastAccessAt = Number(entry.lastAccessAt ?? entry.updatedAt);
        if (!Number.isFinite(updatedAt) || updatedAt < 0) continue;
        const miss = Boolean(entry.miss);
        if (!miss && (!isPlainObject(entry.meta) || hasForbiddenField(entry.meta))) continue;
        entries[key] = {
            miss,
            source: entry.source,
            meta: miss ? null : sanitizeMetaRecord(key, entry.meta),
            updatedAt,
            lastAccessAt: Number.isFinite(lastAccessAt) && lastAccessAt >= 0 ? lastAccessAt : updatedAt,
        };
    }
    return { readonlyLocked: false, entries: pruneLruEntries(entries) };
}

/**
 * Build an anonymous public metadata loader and anti-hotlink Blob image resolver for 115.com.
 * @param {{
 *   storage?: { getValue: (key: string, fallback?: unknown) => unknown, setValue: (key: string, value: unknown) => void, removeValue?: (key: string) => void } | null,
 *   summaryService?: { getMovie?: (code: string) => Record<string, any> | null } | null,
 *   http?: { request: (options: Record<string, any>, scope?: any) => Promise<any> } | null,
 *   sources?: Partial<Record<PublicMetaSourceId, (code: string, options?: { scope?: any }) => Promise<Record<string, any> | null>>>,
 *   urlPool?: ReturnType<typeof createObjectUrlPool> | null,
 *   maxConcurrency?: number,
 *   minIntervalMs?: number,
 *   onRateLimited?: ((payload: { domain: string, remainingSeconds: number }) => void) | null,
 *   now?: () => number,
 *   logger?: { warn?: (...args: unknown[]) => void, debug?: (...args: unknown[]) => void } | null,
 * }} [deps]
 */
export function createOne115PublicMetaLoader(deps = {}) {
    const storage = deps.storage ?? null;
    const summaryService = deps.summaryService ?? null;
    const http = deps.http ?? null;
    const sources = deps.sources ?? {};
    const urlPool = deps.urlPool ?? createObjectUrlPool({
        onError: () => { /* Never let pool revoke errors crash rendering */ },
    });
    const maxConcurrency = Number.isInteger(deps.maxConcurrency) && /** @type {number} */ (deps.maxConcurrency) >= 1
        ? /** @type {number} */ (deps.maxConcurrency)
        : DEFAULT_MAX_CONCURRENCY;
    const minIntervalMs = Number.isFinite(deps.minIntervalMs) && /** @type {number} */ (deps.minIntervalMs) >= 0
        ? /** @type {number} */ (deps.minIntervalMs)
        : DEFAULT_MIN_INTERVAL_MS;
    const onRateLimited = typeof deps.onRateLimited === "function" ? deps.onRateLimited : null;
    const now = deps.now ?? (() => Date.now());
    const logger = deps.logger ?? null;
    const pool = createRequestPool(maxConcurrency, minIntervalMs);
    /** @type {Map<string, { promise: Promise<any>, scope: LifecycleScope, activeConsumers: number, settled: boolean }>} */
    const inFlight = new Map();
    /** @type {Map<string, number>} */
    const rateLimitNotifiedUntil = new Map();
    /** @type {Map<string, { ok: true, coverUrl: string, expiresAt: number } | { ok: false, reason: "not-found", expiresAt: number }>} */
    const coverFallbackCache = new Map();
    let readonlyLocked = false;
    /** @type {boolean} */
    let hasMemoryState = false;
    /** @type {unknown} */
    let lastPersistedRef = null;
    /** @type {PublicMetaCachePayload["entries"]} */
    let memoryEntries = {};

    const readState = () => {
        if (!storage) return { readonlyLocked: false, entries: /** @type {PublicMetaCachePayload["entries"]} */ ({}) };
        const raw = storage.getValue(ONE115_PUBLIC_META_CACHE_KEY, null);
        // Fast path: reuse validated in-memory map when storage still holds our last written payload reference.
        if (hasMemoryState && !readonlyLocked && raw === lastPersistedRef && raw !== null && raw !== undefined) {
            return { readonlyLocked: false, entries: memoryEntries };
        }
        const state = parseCachePayload(raw);
        if (state.readonlyLocked && !readonlyLocked) {
            logger?.warn?.("[one115-web] public meta cache payload invalid or newer version; locking read-only");
        }
        readonlyLocked = state.readonlyLocked;
        hasMemoryState = true;
        memoryEntries = state.entries;
        lastPersistedRef = raw;
        return state;
    };

    /** @param {PublicMetaCachePayload["entries"]} entries */
    const persistEntries = (entries) => {
        if (!storage) return;
        const pruned = pruneLruEntries(entries);
        const payload = {
            version: ONE115_PUBLIC_META_CACHE_VERSION,
            entries: pruned,
        };
        memoryEntries = pruned;
        hasMemoryState = true;
        lastPersistedRef = payload;
        storage.setValue(ONE115_PUBLIC_META_CACHE_KEY, payload);
    };

    /**
     * Write a validated anonymous public metadata entry (or negative cache miss) into local cache.
     * Strictly rejects non-allowlisted sources and any 115 logged-in fields.
     * @param {string} rawCode
     * @param {{ source: string, meta: Record<string, any> | null, miss?: boolean }} payload
     * @returns {{ ok: true } | { ok: false, reason: "missing-code" | "readonly-locked" | "invalid-source" | "forbidden-field" | "invalid-meta" }}
     */
    const writePublicCache = (rawCode, payload) => {
        const code = normalizeCodeKey(rawCode);
        if (!code) return { ok: false, reason: "missing-code" };
        const state = readState();
        if (state.readonlyLocked) return { ok: false, reason: "readonly-locked" };
        const source = String(payload?.source ?? "").trim().toLowerCase();
        if (!ALLOWED_SOURCE_SET.has(/** @type {PublicMetaSourceId} */ (source))) {
            return { ok: false, reason: "invalid-source" };
        }
        const miss = Boolean(payload?.miss || payload?.meta === null);
        if (!miss) {
            if (!isPlainObject(payload?.meta)) return { ok: false, reason: "invalid-meta" };
            if (hasForbiddenField(payload.meta)) return { ok: false, reason: "forbidden-field" };
        }
        const ts = now();
        state.entries[code] = {
            miss,
            source: /** @type {PublicMetaSourceId} */ (source),
            meta: miss ? null : sanitizeMetaRecord(code, /** @type {Record<string, any>} */ (payload.meta)),
            updatedAt: ts,
            lastAccessAt: ts,
        };
        persistEntries(state.entries);
        return { ok: true };
    };

    /** @param {string} domain @param {number} remainingSeconds */
    const notifyRateLimited = (domain, remainingSeconds) => {
        if (!onRateLimited) return;
        const ts = now();
        if ((rateLimitNotifiedUntil.get(domain) ?? 0) > ts) return;
        const windowMs = remainingSeconds > 0 ? remainingSeconds * 1000 : DEFAULT_RATE_LIMIT_NOTIFY_WINDOW_MS;
        rateLimitNotifiedUntil.set(domain, ts + windowMs);
        try {
            onRateLimited({ domain, remainingSeconds });
        } catch {
            /* Keep loader state intact if consumer callback throws */
        }
    };

    /**
     * Share one pooled task across concurrent callers while isolating per-consumer AbortSignal cancellation.
     * @template T
     * @param {string | null} key
     * @param {(sharedScope: LifecycleScope) => Promise<T>} task
     * @param {any} consumerScope
     * @returns {Promise<T>}
     */
    const runWithDedupe = (key, task, consumerScope) => {
        const consumerSignal = consumerScope?.signal;
        try {
            consumerScope?.assertActive?.();
        } catch (error) {
            return Promise.reject(error);
        }
        if (consumerSignal?.aborted) {
            return Promise.reject(toAbortError(consumerSignal));
        }

        const existing = key ? inFlight.get(key) : undefined;
        /** @type {{ promise: Promise<T>, scope: LifecycleScope, activeConsumers: number, settled: boolean }} */
        let entry;
        if (existing && !existing.settled) {
            entry = existing;
            entry.activeConsumers += 1;
        } else {
            const sharedScope = new LifecycleScope("one115-web:meta-dedupe");
            entry = {
                promise: /** @type {Promise<T>} */ (/** @type {unknown} */ (null)),
                scope: sharedScope,
                activeConsumers: 1,
                settled: false,
            };
            if (key) inFlight.set(key, entry);
            entry.promise = pool.enqueue(() => task(sharedScope), sharedScope.signal).finally(() => {
                entry.settled = true;
                if (key && inFlight.get(key) === entry) inFlight.delete(key);
                sharedScope.dispose();
            });
        }

        return new Promise((resolve, reject) => {
            let done = false;
            /** @type {(() => void) | null} */
            let onAbort = null;
            const detach = () => {
                if (consumerSignal && onAbort) {
                    consumerSignal.removeEventListener("abort", onAbort);
                }
            };
            if (consumerSignal) {
                onAbort = () => {
                    if (done) return;
                    done = true;
                    detach();
                    entry.activeConsumers -= 1;
                    // Only abort the shared request once no active consumer remains.
                    if (entry.activeConsumers <= 0 && !entry.settled) {
                        if (key && inFlight.get(key) === entry) inFlight.delete(key);
                        entry.scope.dispose();
                    }
                    reject(toAbortError(consumerSignal));
                };
                consumerSignal.addEventListener("abort", onAbort, { once: true });
            }
            entry.promise.then(
                (value) => {
                    if (done) return;
                    done = true;
                    detach();
                    resolve(value);
                },
                (error) => {
                    if (done) return;
                    done = true;
                    detach();
                    reject(error);
                },
            );
        });
    };

    /**
     * Read-only metadata lookup across summary -> local public cache without network or GM writes.
     * @param {string} rawCode
     * @returns {{ source: "summary" | "cache" | "none", meta: PublicMetaRecord | null, status: "ok" | "miss" | "expired" | "readonly-locked" | "none" }}
     */
    const peekMetadata = (rawCode) => {
        const code = normalizeCodeKey(rawCode);
        if (!code) return { source: "none", meta: null, status: "none" };
        if (typeof summaryService?.getMovie === "function") {
            const summary = summaryService.getMovie(code);
            if (summary && isPlainObject(summary) && !hasForbiddenField(summary)) {
                return { source: "summary", meta: sanitizeMetaRecord(code, summary), status: "ok" };
            }
        }
        const cacheState = readState();
        if (cacheState.readonlyLocked) return { source: "none", meta: null, status: "readonly-locked" };
        const cached = cacheState.entries[code];
        if (!cached) return { source: "none", meta: null, status: "none" };
        const ttl = cached.miss ? ONE115_PUBLIC_META_MISS_TTL_MS : ONE115_PUBLIC_META_HIT_TTL_MS;
        if (now() - cached.updatedAt >= ttl) return { source: "none", meta: null, status: "expired" };
        if (cached.miss) return { source: "cache", meta: null, status: "miss" };
        return { source: "cache", meta: cached.meta, status: "ok" };
    };

    /**
     * Resolve metadata through summary -> local public cache (30d hit / 5m miss) -> javbus/javdb/fc2.
     * @param {string} rawCode
     * @param {{ scope?: any, force?: boolean }} [options]
     * @returns {Promise<{ source: "summary" | "cache" | PublicMetaSourceId | "none", meta: PublicMetaRecord | null, status: PublicMetaStatus, reason?: string }>}
     */
    const loadMetadata = async (rawCode, options = {}) => {
        const code = normalizeCodeKey(rawCode);
        if (!code) return { source: "none", meta: null, status: "not_found" };
        const scope = options.scope;

        if (!options.force && typeof summaryService?.getMovie === "function") {
            const summary = summaryService.getMovie(code);
            if (summary && isPlainObject(summary) && !hasForbiddenField(summary)) {
                return { source: "summary", meta: sanitizeMetaRecord(code, summary), status: "ok" };
            }
        }

        const cacheState = readState();
        const ts = now();
        if (!options.force && !cacheState.readonlyLocked) {
            const cached = cacheState.entries[code];
            if (cached) {
                const ttl = cached.miss ? ONE115_PUBLIC_META_MISS_TTL_MS : ONE115_PUBLIC_META_HIT_TTL_MS;
                if (ts - cached.updatedAt < ttl) {
                    if (ts - cached.lastAccessAt >= ONE115_PUBLIC_META_ACCESS_PERSIST_INTERVAL_MS) {
                        cached.lastAccessAt = ts;
                        persistEntries(cacheState.entries);
                    }
                    return {
                        source: "cache",
                        meta: cached.miss ? null : cached.meta,
                        status: cached.miss ? "not_found" : "ok",
                    };
                }
            }
        }

        const inFlightKey = options.force ? null : `meta:${code}`;
        return runWithDedupe(inFlightKey, async (sharedScope) => {
            /** @type {PublicMetaSourceId | null} */
            let lastQueriedSource = null;
            let hasError = false;
            let failureReason = "";
            for (const sourceId of ALLOWED_PUBLIC_META_SOURCES) {
                const queryFn = sources[sourceId];
                if (typeof queryFn !== "function") continue;
                lastQueriedSource = sourceId;
                sharedScope.assertActive();
                try {
                    const result = await queryFn(code, { scope: sharedScope });
                    if (result && isPlainObject(result)) {
                        const effectiveSource = String(result.source ?? sourceId).trim().toLowerCase();
                        if (!ALLOWED_SOURCE_SET.has(/** @type {PublicMetaSourceId} */ (effectiveSource))) continue;
                        if (hasForbiddenField(result)) {
                            logger?.warn?.(`[one115-web] dropped metadata from ${effectiveSource} due to forbidden field`);
                            hasError = true;
                            continue;
                        }
                        const sanitized = sanitizeMetaRecord(code, result);
                        writePublicCache(code, { source: effectiveSource, meta: sanitized, miss: false });
                        return {
                            source: /** @type {PublicMetaSourceId} */ (effectiveSource),
                            meta: sanitized,
                            status: /** @type {PublicMetaStatus} */ ("ok"),
                        };
                    }
                } catch (error) {
                    if (isAbortError(error)) throw error;
                    const errCode = extractErrorCode(error);
                    if (isRateLimitError(error)) {
                        const { domain, remainingSeconds } = extractRateLimitPayload(error, sourceId);
                        notifyRateLimited(domain, remainingSeconds);
                        return {
                            source: /** @type {const} */ ("none"),
                            meta: null,
                            status: /** @type {PublicMetaStatus} */ ("rate_limited"),
                            reason: errCode || "RATE_LIMITED",
                        };
                    }
                    // Never write negative cache when any source fails with a non-abort, non-NOT_FOUND error.
                    if (errCode !== "NOT_FOUND") {
                        hasError = true;
                        failureReason = errCode || "FETCH_FAILED";
                    }
                    logger?.debug?.(`[one115-web] public source ${sourceId} failed for ${code}`);
                }
            }

            if (hasError) {
                return failureReason
                    ? { source: /** @type {const} */ ("none"), meta: null, status: /** @type {PublicMetaStatus} */ ("error"), reason: failureReason }
                    : { source: /** @type {const} */ ("none"), meta: null, status: /** @type {PublicMetaStatus} */ ("error") };
            }
            if (lastQueriedSource) {
                writePublicCache(code, { source: lastQueriedSource, meta: null, miss: true });
            }
            return { source: /** @type {const} */ ("none"), meta: null, status: /** @type {PublicMetaStatus} */ ("not_found") };
        }, scope);
    };

    /**
     * Write a bounded in-memory cover fallback entry without touching primary metadata cache.
     * @param {string} code
     * @param {{ ok: true, coverUrl: string, expiresAt: number } | { ok: false, reason: "not-found", expiresAt: number }} entry
     */
    const writeCoverFallbackCache = (code, entry) => {
        coverFallbackCache.delete(code);
        coverFallbackCache.set(code, entry);
        while (coverFallbackCache.size > MAX_COVER_FALLBACK_ENTRIES) {
            const oldestKey = coverFallbackCache.keys().next().value;
            if (oldestKey === undefined) break;
            coverFallbackCache.delete(oldestKey);
        }
    };

    /**
     * Single-shot JavDB cover URL fallback that never overwrites primary source metadata.
     * @param {string} rawCode
     * @param {{ scope?: any, currentSource?: string }} [options]
     * @returns {Promise<CoverFallbackResult>}
     */
    const resolveCoverFallback = async (rawCode, options = {}) => {
        const code = normalizeCodeKey(rawCode);
        const currentSource = String(options.currentSource ?? "").trim().toLowerCase();
        const javdbQuery = sources.javdb;
        if (!code || currentSource === "javdb" || typeof javdbQuery !== "function") {
            return { ok: false, reason: "skipped" };
        }
        const ts = now();
        const cached = coverFallbackCache.get(code);
        if (cached && cached.expiresAt > ts) {
            return cached.ok
                ? { ok: true, coverUrl: cached.coverUrl }
                : { ok: false, reason: cached.reason };
        }
        if (cached) coverFallbackCache.delete(code);

        return runWithDedupe(`cover-fallback:${code}`, async (sharedScope) => {
            sharedScope.assertActive();
            try {
                const result = await javdbQuery(code, { scope: sharedScope });
                if (result && isPlainObject(result) && hasForbiddenField(result)) {
                    logger?.warn?.("[one115-web] dropped cover fallback metadata from javdb due to forbidden field");
                    return /** @type {CoverFallbackResult} */ ({ ok: false, reason: "error" });
                }
                const coverUrl = result && isPlainObject(result)
                    ? normalizePublicImageHttpsUrl(result.coverUrl)
                    : "";
                if (coverUrl) {
                    writeCoverFallbackCache(code, { ok: true, coverUrl, expiresAt: now() + COVER_FALLBACK_HIT_TTL_MS });
                    return /** @type {CoverFallbackResult} */ ({ ok: true, coverUrl });
                }
                writeCoverFallbackCache(code, { ok: false, reason: "not-found", expiresAt: now() + COVER_FALLBACK_MISS_TTL_MS });
                return /** @type {CoverFallbackResult} */ ({ ok: false, reason: "not-found" });
            } catch (error) {
                if (isAbortError(error)) throw error;
                if (isRateLimitError(error)) {
                    const { domain, remainingSeconds } = extractRateLimitPayload(error, "javdb");
                    notifyRateLimited(domain, remainingSeconds);
                    return /** @type {CoverFallbackResult} */ ({ ok: false, reason: "rate-limited" });
                }
                const redacted = extractRedactedErrorMeta(error);
                logger?.debug?.("[one115-web] cover fallback failed", { providerId: "javdb", ...redacted });
                return /** @type {CoverFallbackResult} */ ({ ok: false, reason: "error" });
            }
        }, options.scope);
    };

    /**
     * Fetch an anti-hotlink public image anonymously, verify magic bytes, and register it in the Blob pool.
     * @param {unknown} rawUrl
     * @param {{ scope?: any, key?: string }} [options]
     * @returns {Promise<string>}
     */
    const resolveImageUrl = async (rawUrl, options = {}) => {
        const httpsUrl = normalizePublicImageHttpsUrl(rawUrl);
        if (!httpsUrl) return "";
        if (!http || typeof http.request !== "function") return httpsUrl;
        const headers = buildPublicImageHeaders(httpsUrl);
        const providerId = resolveImageProviderId(httpsUrl);
        try {
            const response = await http.request({
                method: "GET",
                url: httpsUrl,
                providerId,
                ...(headers ? { headers } : {}),
                responseType: "arraybuffer",
                cacheScope: "none",
                maxResponseBytes: MAX_PUBLIC_IMAGE_BYTES,
                requestOptions: { anonymous: true },
                urlPolicy: { trustClass: "custom-public" },
            }, options.scope);
            const finalUrl = normalizePublicImageHttpsUrl(response?.finalUrl || httpsUrl);
            if (!finalUrl) return "";
            const contentType = extractContentType(response?.responseHeaders);
            if (isRejectedContentType(contentType)) return "";
            const bytes = toExactArrayBuffer(response?.data);
            if (!bytes || bytes.byteLength === 0 || bytes.byteLength > MAX_PUBLIC_IMAGE_BYTES) return "";
            const format = detectPublicImageFormat(bytes);
            if (!format) return "";
            const blob = new Blob([bytes], { type: format.mimeType });
            return urlPool.register(blob, options.key || finalUrl) || "";
        } catch (error) {
            if (isAbortError(error)) throw error;
            const redacted = extractRedactedErrorMeta(error);
            logger?.debug?.("[one115-web] anti-hotlink image fetch skipped", { providerId, ...redacted });
            return "";
        }
    };

    return Object.freeze({
        loadMetadata,
        peekMetadata,
        writePublicCache,
        resolveImageUrl,
        resolveCoverFallback,
        readPublicCacheSnapshot: () => readState(),
        isCacheReadonlyLocked: () => readonlyLocked,
        urlPool,
    });
}
