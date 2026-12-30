// @ts-check

import { isAbortError, JhsError } from "../core/jhs-error.js";
import { normalizeMovieCarNum } from "../core/movie-identity.js";
import { redactSensitiveXmlTags } from "../core/one-one-five-diagnostic-redact.js";
import { is115Fc2Code } from "../core/one-one-five-organize-rules.js";
import { buildPublicImageHeaders } from "../core/public-image-request.js";
import {
    build115MovieNfoXml,
    buildCompanionCoverFilename,
    computePortraitCropRect,
    hasUsableScrapeMetadata,
    plan115ScrapeFilenames,
} from "../core/one-one-five-scrape-nfo.js";
import {
    normalizeOneOneFiveScrapeExtrafanartLimit,
    parseBooleanSetting,
} from "./resource-settings-service.js";

const MAX_ASSET_BYTES = 5 * 1024 * 1024;
const MAX_DIRECTORY_PAGES = 50;
const DEFAULT_ASSET_UPLOAD_INTERVAL_MS = 150;
const OSS_CODE_PATTERN = /^[A-Za-z0-9]{1,64}$/;
const OSS_REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const UPLOAD_STEPS = new Set(["upload-init", "upload-oss"]);
const RESPONSE_CLASSES = new Set(["xml", "json", "html", "other"]);
const SAFE_DOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const SENTINEL_TITLE_PATTERN = /^(?:无标题|loading(?:\.\.\.|…)?|加载中(?:\.\.\.|…)?)$/i;
const PLACEHOLDER_URL_PATTERN = /\/(?:loading|placeholder|no[-_]?image|actor_unknow|default[-_]?cover)(?:[._/?#-]|$)/i;
const PRIVATE_IPV4_PATTERNS = [
    /^10\./,
    /^127\./,
    /^169\.254\./,
    /^192\.168\./,
    /^172\.(?:1[6-9]|2\d|3[01])\./,
    /^0\./,
];
const PROPAGATE_ERROR_CODES = new Set([
    "ABORTED",
    "AUTH_REQUIRED",
    "CIRCUIT_OPEN",
    "RATE_LIMITED",
    "SUBMISSION_ACCOUNT_CHANGED",
    "PAN115_ACCOUNT_MISMATCH",
    "LEADERSHIP_LOST",
]);

/** @param {unknown} error @returns {boolean} */
function shouldPropagate115Error(error) {
    if (isAbortError(error)) return true;
    const record = /** @type {Record<string, any> | null} */ (error && typeof error === "object" ? error : null);
    const code = String(record?.code ?? "").trim().toUpperCase();
    if (PROPAGATE_ERROR_CODES.has(code)) return true;
    return /115\s*账号已切换/.test(String(record?.message ?? ""));
}

/** @param {unknown} error @returns {boolean} */
function isFolderExistsConflictError(error) {
    const record = /** @type {Record<string, any> | null} */ (error && typeof error === "object" ? error : null);
    if (String(record?.code ?? "").trim().toUpperCase() === "TASK_EXISTS") return true;
    const text = error instanceof Error ? error.message : String(error ?? "");
    return /该目录名称已存在|目录已存在|名称已存在|文件夹已存在/.test(text);
}

/**
 * Single read-only lookup for a unique existing subfolder under `parentFolderId`.
 * Prefers `offline.searchFolders` (verifies `parentFolderId`); falls back to
 * `offline.listDirectory` (verifies `isFolder === true`) when folder search is unavailable.
 * @param {any} offline
 * @param {string} parentFolderId
 * @param {string} folderName
 * @param {any} scope
 * @returns {Promise<string>}
 */
async function lookupSingleExistingSubfolder(offline, parentFolderId, folderName, scope) {
    const normalizedParentId = String(parentFolderId ?? "").trim();
    const targetLower = String(folderName ?? "").trim().toLowerCase();
    if (!normalizedParentId || !targetLower) return "";

    let usedSearch = typeof offline?.searchFolders === "function";
    /** @type {any} */
    let res = null;
    if (usedSearch) {
        try {
            res = await offline.searchFolders("one115", folderName, {
                cid: normalizedParentId,
                offset: 0,
                limit: 100,
                scope,
            });
        } catch (error) {
            if (error instanceof TypeError && /does not support folder search/i.test(error.message)) {
                usedSearch = false;
            } else {
                throw error;
            }
        }
    }
    if (!usedSearch) {
        if (typeof offline?.listDirectory !== "function") return "";
        res = await offline.listDirectory("one115", normalizedParentId, {
            offset: 0,
            limit: 100,
            scope,
        });
    }

    const items = Array.isArray(res?.items) ? res.items : [];
    /** @type {Set<string>} */
    const matchedIds = new Set();
    for (const item of items) {
        if (!item || typeof item !== "object") continue;
        if (String(item.name ?? "").trim().toLowerCase() !== targetLower) continue;
        if (usedSearch) {
            if (String(item.parentFolderId ?? "").trim() !== normalizedParentId) continue;
        } else if (item.isFolder !== true) {
            continue;
        }
        const candidateId = String(item.folderId ?? item.cid ?? "").trim();
        if (/^[1-9]\d*$/.test(candidateId)) {
            matchedIds.add(candidateId);
        }
    }
    return matchedIds.size === 1 ? [...matchedIds][0] : "";
}

/** @param {string} message @returns {JhsError} */
function createIncompleteDirectoryError(message) {
    return Object.assign(
        new JhsError("TRUNCATED_RESULT", message, {
            source: "OneOneFiveScrapeService",
            details: { reason: "INCOMPLETE_DIRECTORY" },
        }),
        { code: "INCOMPLETE_DIRECTORY" },
    );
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

/** Normalize a public HTTP/HTTPS image URL to HTTPS while rejecting private hosts and placeholders.
 * @param {unknown} rawUrl
 * @returns {string}
 */
function normalizePublicHttpsUrl(rawUrl) {
    const text = String(rawUrl ?? "").trim();
    if (!text || text.startsWith("#") || /^(?:data|blob|javascript|file):/i.test(text)) return "";
    let parsed;
    try {
        parsed = new URL(text);
    } catch {
        return "";
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (parsed.username || parsed.password) return "";
    if (isPrivateHost(parsed.hostname)) return "";
    if (PLACEHOLDER_URL_PATTERN.test(parsed.pathname)) return "";
    if (parsed.protocol === "http:") {
        parsed.protocol = "https:";
    }
    return parsed.href;
}

/** @param {unknown} value @returns {string} */
function cleanText(value) {
    return String(value ?? "").replace(/\s+/g, " ").trim();
}

/** @param {unknown} rawTitle @param {string} code @returns {string} */
function cleanValidTitle(rawTitle, code) {
    const text = cleanText(rawTitle);
    if (!text || SENTINEL_TITLE_PATTERN.test(text)) return "";
    const normalizedCode = normalizeMovieCarNum(code) || code.toUpperCase();
    if (normalizedCode && text.toUpperCase() === normalizedCode.toUpperCase()) return "";
    return text;
}

/** @param {unknown} source @returns {string[]} */
function normalizeStringList(source) {
    /** @type {string[]} */
    const out = [];
    const seen = new Set();
    const push = (/** @type {unknown} */ item) => {
        const text = cleanText(item);
        if (!text || seen.has(text)) return;
        seen.add(text);
        out.push(text);
    };
    if (Array.isArray(source)) {
        for (const entry of source) {
            push(entry && typeof entry === "object" && "name" in entry ? entry.name : entry);
        }
    } else if (typeof source === "string" && source.trim()) {
        for (const part of source.split(/[,、;/|]+/)) {
            push(part);
        }
    }
    return out;
}

/** @param {unknown} raw @returns {string[]} */
function collectPublicImageUrls(raw) {
    if (!Array.isArray(raw)) return [];
    /** @type {string[]} */
    const urls = [];
    const seen = new Set();
    for (const item of raw) {
        const candidate = typeof item === "string"
            ? item
            : (item && typeof item === "object" ? (item.url ?? item.src ?? item.imageUrl ?? "") : "");
        const normalized = normalizePublicHttpsUrl(candidate);
        if (!normalized || seen.has(normalized)) continue;
        seen.add(normalized);
        urls.push(normalized);
    }
    return urls;
}

/** @param {unknown} value @returns {string} */
function normalizeDateText(value) {
    const text = cleanText(value);
    if (!text) return "";
    const match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[T\s])/);
    if (match) return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
    return text;
}

/** @param {unknown} value @returns {number} */
function normalizePositiveNumber(value) {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : 0;
}

/** @param {string} carNum @returns {string} */
function toFc2Av123Code(carNum) {
    const id = carNum.match(/^FC2(?:-?PPV)?-(\d+)$/i)?.[1];
    return id ? `FC2-${id}` : carNum;
}

/** @param {string} a @param {string} b @returns {boolean} */
function isSameMovieCode(a, b) {
    const normA = normalizeMovieCarNum(a) || cleanText(a).toUpperCase();
    const normB = normalizeMovieCarNum(b) || cleanText(b).toUpperCase();
    if (!normA || !normB) return false;
    if (normA === normB) return true;
    return toFc2Av123Code(normA) === toFc2Av123Code(normB);
}

/** @param {any} data @returns {ArrayBuffer | null} */
function toExactArrayBuffer(data) {
    if (data instanceof ArrayBuffer) return data;
    if (ArrayBuffer.isView(data)) {
        return /** @type {ArrayBuffer} */ (data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    }
    return null;
}

/** Detect supported image format from magic bytes (JPEG, PNG, WebP).
 * @param {ArrayBuffer} bytes
 * @returns {{mimeType: "image/jpeg" | "image/png" | "image/webp", ext: "jpg" | "png" | "webp"} | null}
 */
function detectImageFormat(bytes) {
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength < 4 || bytes.byteLength > MAX_ASSET_BYTES) return null;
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
function isRejectedResponseContentType(contentType) {
    if (!contentType) return false;
    if (contentType.startsWith("image/")) return false;
    if (contentType === "application/octet-stream" || contentType === "binary/octet-stream") return false;
    return true;
}

/** @param {ArrayBuffer} bytes @returns {Promise<string>} */
async function sha1Hex(bytes) {
    const digest = await crypto.subtle.digest("SHA-1", bytes);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** @param {Record<string, any>} target @param {Record<string, any>} source @param {string} code */
function mergeScrapeMeta(target, source, code) {
    if (!source || typeof source !== "object") return;
    if (!target.movieId && source.movieId) target.movieId = cleanText(source.movieId);
    if (!target.title) {
        const nextTitle = cleanValidTitle(source.title, code);
        if (nextTitle) target.title = nextTitle;
    }
    if (!target.originalTitle) {
        const nextOriginal = cleanValidTitle(source.originalTitle ?? source.origin_title, code);
        if (nextOriginal) target.originalTitle = nextOriginal;
    }
    if (!target.titleZh) {
        const nextZh = cleanValidTitle(source.titleZh ?? source.titlezh, code);
        if (nextZh) target.titleZh = nextZh;
    }
    if (!target.actors.length) {
        const actors = normalizeStringList(source.actors ?? source.actor ?? source.actress);
        if (actors.length) target.actors = actors;
    }
    if (!target.maker) {
        const maker = cleanText(source.maker ?? source.seller?.name ?? source.seller);
        if (maker) target.maker = maker;
    }
    if (!target.studio) {
        const studio = cleanText(source.studio) || target.maker;
        if (studio) target.studio = studio;
    }
    if (!target.series) {
        const series = cleanText(source.series);
        if (series) target.series = series;
    }
    if (!target.date) {
        const date = normalizeDateText(source.date ?? source.releaseDate);
        if (date) target.date = date;
    }
    if (!target.year && source.year) {
        target.year = cleanText(source.year);
    }
    if (!target.tags.length) {
        const tags = normalizeStringList(source.tags);
        if (tags.length) target.tags = tags;
    }
    if (!target.duration) {
        target.duration = Math.round(normalizePositiveNumber(source.duration));
    }
    if (!target.score) {
        target.score = normalizePositiveNumber(source.score ?? source.rating);
    }
    if (!target.coverUrl) {
        const cover = normalizePublicHttpsUrl(source.coverUrl ?? source.imageUrl);
        if (cover) target.coverUrl = cover;
    }
    const incomingStills = [
        ...collectPublicImageUrls(source.stills),
        ...collectPublicImageUrls(source.imageUrls),
    ];
    for (const url of incomingStills) {
        if (!target.stills.includes(url)) {
            target.stills.push(url);
        }
    }
}

/** @param {Blob} blob @param {Document | null} doc */
async function decodeBlobImage(blob, doc) {
    if (typeof globalThis.createImageBitmap === "function") {
        const bitmap = await globalThis.createImageBitmap(blob);
        return {
            source: bitmap,
            width: bitmap.width,
            height: bitmap.height,
            release: () => { try { bitmap.close?.(); } catch { /* ignore */ } },
        };
    }
    const ImageCtor = doc?.defaultView?.Image ?? globalThis.Image;
    const UrlApi = globalThis.URL;
    if (typeof ImageCtor === "function" && typeof UrlApi?.createObjectURL === "function") {
        const objectUrl = UrlApi.createObjectURL(blob);
        try {
            const img = await new Promise((resolve, reject) => {
                const element = new ImageCtor();
                element.onload = () => resolve(element);
                element.onerror = () => reject(new Error("图片解码失败"));
                element.src = objectUrl;
            });
            return {
                source: img,
                width: Number(img.naturalWidth || img.width || 0),
                height: Number(img.naturalHeight || img.height || 0),
                release: () => { try { UrlApi.revokeObjectURL(objectUrl); } catch { /* ignore */ } },
            };
        } catch (error) {
            try { UrlApi.revokeObjectURL(objectUrl); } catch { /* ignore */ }
            throw error;
        }
    }
    return null;
}

/** @param {any} source @param {{sx: number, sy: number, sw: number, sh: number, width: number, height: number}} rect @param {Document | null} doc @param {number} quality @returns {Promise<ArrayBuffer | null>} */
async function renderCroppedJpeg(source, rect, doc, quality) {
    if (typeof globalThis.OffscreenCanvas === "function") {
        const canvas = new globalThis.OffscreenCanvas(rect.width, rect.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.drawImage(source, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, rect.width, rect.height);
        const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
        return blob ? await blob.arrayBuffer() : null;
    }
    const canvas = doc?.createElement?.("canvas");
    if (canvas && typeof canvas.getContext === "function") {
        canvas.width = rect.width;
        canvas.height = rect.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.drawImage(source, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, rect.width, rect.height);
        const blob = await new Promise((resolve) => {
            if (typeof canvas.toBlob === "function") {
                canvas.toBlob((/** @type {Blob | null} */ out) => resolve(out), "image/jpeg", quality);
            } else {
                resolve(null);
            }
        });
        return blob ? await blob.arrayBuffer() : null;
    }
    return null;
}

/** @param {unknown} error @returns {boolean} */
function isOss403Error(error) {
    const record = /** @type {Record<string, any> | null} */ (error && typeof error === "object" ? error : null);
    const details = record?.details && typeof record.details === "object" ? record.details : null;
    return Boolean(details && details.step === "upload-oss" && Number(details.status) === 403);
}

/** @param {unknown} error @param {{status: "failed", uploadedCount: number, skippedCount: number, warnings: readonly string[], updatedAt: number}} summary @returns {unknown} */
function attachScrapeSummary(error, summary) {
    const frozenSummary = Object.freeze({
        status: /** @type {const} */ ("failed"),
        uploadedCount: summary.uploadedCount,
        skippedCount: summary.skippedCount,
        warnings: Object.freeze([...summary.warnings]),
        updatedAt: summary.updatedAt,
    });
    if (error && typeof error === "object" && Object.isExtensible(error)) {
        try {
            /** @type {Record<string, any>} */ (error).scrapeSummary = frozenSummary;
            return error;
        } catch {
            // Fall through to wrapped copy when scrapeSummary is non-writable.
        }
    }
    const record = /** @type {Record<string, any> | null} */ (error && typeof error === "object" ? error : null);
    const message = error instanceof Error ? error.message : String(error ?? "刮削中止");
    const wrapped = /** @type {Error & Record<string, any>} */ (new Error(message, error instanceof Error ? { cause: error } : undefined));
    if (error instanceof Error && error.name) wrapped.name = error.name;
    if (record && "code" in record) wrapped.code = record.code;
    if (record && "retryable" in record) wrapped.retryable = record.retryable;
    if (record && "source" in record) wrapped.source = record.source;
    if (record && "details" in record) wrapped.details = record.details;
    wrapped.scrapeSummary = frozenSummary;
    return wrapped;
}

/** @param {unknown} reason @returns {Error} */
function toAbortError(reason) {
    if (isAbortError(reason)) return /** @type {Error} */ (reason);
    return new JhsError("ABORTED", "操作已取消", {
        source: "one115",
        retryable: false,
        cause: reason,
    });
}

/** @param {number} ms @param {any} scope @returns {Promise<void>} */
function waitWithAbort(ms, scope) {
    scope?.assertActive?.();
    if (!(ms > 0)) return Promise.resolve();
    const signal = /** @type {AbortSignal | null | undefined} */ (scope?.signal);
    return new Promise((resolve, reject) => {
        let settled = false;
        /** @type {ReturnType<typeof setTimeout> | null} */
        let timer = null;
        const cleanup = () => {
            if (timer !== null) {
                clearTimeout(timer);
                timer = null;
            }
            if (signal) signal.removeEventListener("abort", onAbort);
        };
        const onAbort = () => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(toAbortError(signal?.reason));
        };
        if (signal?.aborted) {
            onAbort();
            return;
        }
        if (signal) signal.addEventListener("abort", onAbort, { once: true });
        timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            cleanup();
            try {
                scope?.assertActive?.();
                resolve();
            } catch (error) {
                reject(error);
            }
        }, ms);
    });
}

/** @param {unknown} raw @returns {string} */
function sanitizeWarningDetail(raw) {
    return redactSensitiveXmlTags(String(raw ?? ""))
        .replace(/\b(?:https?|ftp|file|data|blob):\/\/[^\s"'<>]+/gi, "[URL]")
        .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
        .replace(/\bBasic\s+[A-Za-z0-9+/=._~-]+/gi, "Basic [REDACTED]")
        .replace(/([?&])(cookie|cookies|token|access_token|refresh_token|pick_?code|sid|seid|uid|sig|signature|ossaccesskeyid|x-oss-security-token|policy|auth|password|passwd|pwd|secret|session(?:id)?)=([^&#\s"']+)/gi, "$1$2=[REDACTED]")
        .replace(/\s+/g, " ")
        .trim();
}

/** @param {unknown} error @returns {string} */
function formatWarningMeta(error) {
    const record = /** @type {Record<string, any> | null} */ (error && typeof error === "object" ? error : null);
    const details = record?.details && typeof record.details === "object" ? record.details : null;
    if (!details) return "";
    /** @type {string[]} */
    const parts = [];
    const step = typeof details.step === "string" ? details.step.trim() : "";
    if (UPLOAD_STEPS.has(step)) parts.push(step);
    const domain = typeof details.domain === "string" ? details.domain.trim() : "";
    if (domain && SAFE_DOMAIN_PATTERN.test(domain) && !isPrivateHost(domain)) parts.push(domain);
    const status = Number(details.status);
    if (Number.isInteger(status) && status >= 100 && status <= 599) parts.push(`HTTP ${status}`);
    const ossCode = typeof details.ossCode === "string" ? details.ossCode.trim() : "";
    if (ossCode && OSS_CODE_PATTERN.test(ossCode)) parts.push(ossCode);
    const ossRequestId = typeof details.ossRequestId === "string" ? details.ossRequestId.trim() : "";
    if (ossRequestId && OSS_REQUEST_ID_PATTERN.test(ossRequestId)) parts.push(`req=${ossRequestId}`);
    const responseClass = typeof details.responseClass === "string" ? details.responseClass.trim() : "";
    if (responseClass && RESPONSE_CLASSES.has(responseClass)) parts.push(responseClass);
    return parts.length ? `[${parts.join(" · ")}]` : "";
}

/** @param {unknown} message @param {unknown} error @returns {string} */
function formatWarning(message, error) {
    const detail = sanitizeWarningDetail(error instanceof Error ? error.message : error);
    const meta = formatWarningMeta(error);
    const tail = [detail, meta].filter(Boolean).join(" ");
    return tail ? `${message}: ${tail}` : String(message);
}

/** Build a minimal provider-scoped movie reference without leaking cross-origin URLs or foreign IDs.
 * @param {string} carNum
 * @param {string} [providerId]
 * @param {string} [movieId]
 * @returns {Record<string, string>}
 */
function buildPublicProviderRef(carNum, providerId = "", movieId = "") {
    /** @type {Record<string, string>} */
    const ref = { carNum };
    if (providerId) ref.providerId = providerId;
    if (providerId === "javdb" && movieId) ref.movieId = movieId;
    return ref;
}

/** Service for resolving public movie metadata, cropping/validating artwork, and uploading verified 115 scrape assets. */
export class OneOneFiveScrapeService {
    /** @param {{
     *   http: any,
     *   offline: any,
     *   movie: any,
     *   translation?: any,
     *   settings?: any,
     *   diagnostics?: any,
     *   logger?: any,
     *   cropPortraitPoster?: ((input: {bytes: ArrayBuffer, mimeType: string, code: string, rectHint: typeof computePortraitCropRect}) => Promise<{bytes: ArrayBuffer | ArrayBufferView, mimeType?: string, cropped?: boolean} | null>) | null,
     *   assetUploadIntervalMs?: number,
     *   document?: Document | null,
     * }} deps */
    constructor(deps) {
        this.http = deps.http;
        this.offline = deps.offline;
        this.movie = deps.movie;
        this.translation = deps.translation ?? null;
        this.settings = deps.settings ?? null;
        this.cropPortraitPoster = deps.cropPortraitPoster ?? null;
        const rawInterval = deps.assetUploadIntervalMs;
        this.assetUploadIntervalMs = Number.isFinite(rawInterval) && Number(rawInterval) >= 0
            ? Number(rawInterval)
            : DEFAULT_ASSET_UPLOAD_INTERVAL_MS;
        this.document = deps.document ?? (typeof globalThis.document !== "undefined" ? globalThis.document : null);
    }

    /** @param {unknown} text @param {any} scope @returns {Promise<string>} */
    async readCachedTranslation(text, scope) {
        const sourceText = cleanText(text);
        if (!sourceText || typeof this.translation?.peekCached !== "function") return "";
        try {
            const cached = await this.translation.peekCached(sourceText, { scope });
            return cleanText(cached);
        } catch (error) {
            if (isAbortError(error)) throw error;
            return "";
        }
    }

    /** Resolve scrape metadata and public image URLs by merging preserved metadata with public providers.
     * @param {Record<string, any>} movieRef
     * @param {Record<string, any>} [initialMeta]
     * @param {{scope?: any, forceRefresh?: boolean, needExtrafanart?: boolean}} [options]
     */
    async resolvePublicScrapeBundle(movieRef = {}, initialMeta = {}, options = {}) {
        const scope = options.scope;
        const forceRefresh = options.forceRefresh === true;
        scope?.assertActive?.();

        let code = normalizeMovieCarNum(movieRef?.carNum ?? initialMeta?.code ?? initialMeta?.carNum) || "";
        /** @type {string[]} */
        const warnings = [];
        /** @type {Record<string, any>} */
        const merged = {
            code,
            movieId: cleanText(movieRef?.movieId ?? initialMeta?.movieId),
            title: "",
            originalTitle: "",
            titleZh: "",
            actors: [],
            maker: "",
            studio: "",
            series: "",
            date: "",
            year: "",
            tags: [],
            duration: 0,
            score: 0,
            coverUrl: "",
            stills: [],
        };

        mergeScrapeMeta(merged, initialMeta, code);
        let lastTranslatedSource = "";
        const initialTranslationSource = cleanText(merged.title || merged.originalTitle);
        if (!merged.titleZh && initialTranslationSource) {
            lastTranslatedSource = initialTranslationSource;
            const cachedZh = await this.readCachedTranslation(initialTranslationSource, scope);
            if (cachedZh && !SENTINEL_TITLE_PATTERN.test(cachedZh)) {
                merged.titleZh = cachedZh;
            }
        }

        const wantStills = options.needExtrafanart ?? parseBooleanSetting(this.settings?.snapshot?.()?.enable115ScrapeExtrafanart, false);
        const isInitialComplete = () => (
            hasUsableScrapeMetadata({ ...merged, code })
            && Boolean(merged.coverUrl)
            && (!wantStills || merged.stills.length > 0)
        );

        if (code && (forceRefresh || !isInitialComplete())) {
            const isFc2 = is115Fc2Code(code);
            // 1. JavDB resolve + detail
            try {
                if (!merged.movieId && typeof this.movie?.resolve === "function") {
                    let resolved = null;
                    try {
                        resolved = await this.movie.resolve(buildPublicProviderRef(code, "javdb"), { scope });
                    } catch (error) {
                        if (isAbortError(error)) throw error;
                        const errCode = String(/** @type {any} */ (error)?.code ?? "").trim().toUpperCase();
                        if (errCode === "AUTH_REQUIRED" || errCode === "RATE_LIMITED") throw error;
                    }
                    if (!resolved?.movieId) {
                        resolved = await this.movie.resolve(buildPublicProviderRef(code), { scope });
                    }
                    if (resolved?.movieId) {
                        merged.movieId = cleanText(resolved.movieId);
                    }
                    const resolvedCode = normalizeMovieCarNum(resolved?.carNum);
                    if (resolvedCode && isSameMovieCode(resolvedCode.replace(/-/g, ""), code.replace(/-/g, ""))) {
                        code = resolvedCode;
                        merged.code = resolvedCode;
                    }
                }
                if (merged.movieId && typeof this.movie?.detail === "function") {
                    const detail = await this.movie.detail(buildPublicProviderRef(code, "javdb", merged.movieId), { scope });
                    if (detail) {
                        const detailCode = normalizeMovieCarNum(detail.carNum);
                        if (detailCode && isSameMovieCode(detailCode.replace(/-/g, ""), code.replace(/-/g, ""))) {
                            code = detailCode;
                            merged.code = detailCode;
                        }
                        mergeScrapeMeta(merged, detail, code);
                    }
                }
            } catch (error) {
                if (isAbortError(error)) throw error;
                warnings.push(formatWarning("JavDB 公共源补全失败", error));
            }

            // 2. Regular titles fall back to JavBus when metadata, cover, or stills are still missing.
            if (!isFc2 && (forceRefresh || !hasUsableScrapeMetadata({ ...merged, code }) || !merged.coverUrl || (wantStills && !merged.stills.length))) {
                try {
                    if (typeof this.movie?.detail === "function") {
                        const busDetail = await this.movie.detail(buildPublicProviderRef(code, "javbus"), { scope });
                        if (busDetail) mergeScrapeMeta(merged, busDetail, code);
                    }
                } catch (error) {
                    if (isAbortError(error)) throw error;
                    warnings.push(formatWarning("JavBus 公共源补全失败", error));
                }
            }

            // 3. FC2 enrichment across fc2ppvdb, fc2content, and av123.
            if (isFc2 && (forceRefresh || !hasUsableScrapeMetadata({ ...merged, code }) || !merged.maker || !merged.actors.length || !merged.coverUrl || (wantStills && !merged.stills.length))) {
                if (!merged.title || forceRefresh) {
                    try {
                        const dbDetail = await this.movie?.detail?.({ carNum: code, providerId: "fc2ppvdb" }, { scope });
                        if (dbDetail) mergeScrapeMeta(merged, dbDetail, code);
                    } catch (error) {
                        if (isAbortError(error)) throw error;
                        warnings.push(formatWarning("FC2PPVDB 详情补全失败", error));
                    }
                }
                if (!merged.actors.length || !merged.maker || forceRefresh) {
                    try {
                        const people = await this.movie?.people?.("fc2ppvdb", { carNum: code }, { scope });
                        if (people) mergeScrapeMeta(merged, people, code);
                    } catch (error) {
                        if (isAbortError(error)) throw error;
                        warnings.push(formatWarning("FC2PPVDB 演员与卖家补全失败", error));
                    }
                }
                if (!merged.coverUrl || !merged.stills.length || wantStills || forceRefresh) {
                    try {
                        const images = await this.movie?.images?.("fc2content", { carNum: code }, { scope });
                        if (Array.isArray(images) && images.length) {
                            mergeScrapeMeta(merged, { stills: images }, code);
                        }
                    } catch (error) {
                        if (isAbortError(error)) throw error;
                        warnings.push(formatWarning("FC2 剧照补全失败", error));
                    }
                }
                const av123Code = toFc2Av123Code(code);
                if (!merged.title || !merged.date || forceRefresh) {
                    try {
                        const avDetail = await this.movie?.detail?.({ carNum: av123Code, providerId: "av123" }, { scope });
                        if (avDetail) mergeScrapeMeta(merged, avDetail, code);
                    } catch (error) {
                        if (isAbortError(error)) throw error;
                        warnings.push(formatWarning("123AV 详情补全失败", error));
                    }
                }
                if (!merged.coverUrl || forceRefresh) {
                    try {
                        const catalog = await this.movie?.catalog?.("av123", { keyword: av123Code }, { scope });
                        const items = Array.isArray(catalog?.items) ? catalog.items : [];
                        const matched = items.find((/** @type {any} */ item) => isSameMovieCode(item?.carNum, code));
                        if (matched) mergeScrapeMeta(merged, { coverUrl: matched.imageUrl, title: matched.title }, code);
                    } catch (error) {
                        if (isAbortError(error)) throw error;
                        warnings.push(formatWarning("123AV 封面补全失败", error));
                    }
                }
                if (!merged.coverUrl && merged.stills.length > 0) {
                    merged.coverUrl = merged.stills[0];
                }
            }
        }

        const postTranslationSource = cleanText(merged.title || merged.originalTitle);
        if (!merged.titleZh && postTranslationSource && postTranslationSource !== lastTranslatedSource) {
            const cachedZh = await this.readCachedTranslation(postTranslationSource, scope);
            if (cachedZh && !SENTINEL_TITLE_PATTERN.test(cachedZh)) {
                merged.titleZh = cachedZh;
            }
        }

        const dedupedStills = merged.stills.filter((/** @type {string} */ url) => url && url !== merged.coverUrl);
        merged.stills = Object.freeze(dedupedStills);

        const finalMeta = Object.freeze({
            ...merged,
            actors: Object.freeze([...merged.actors]),
            tags: Object.freeze([...merged.tags]),
            stills: merged.stills,
        });

        return Object.freeze({
            code,
            movieId: merged.movieId,
            meta: finalMeta,
            coverUrl: merged.coverUrl,
            stills: merged.stills,
            warnings: Object.freeze(warnings),
        });
    }

    /** Fetch a public HTTPS image over anonymous arraybuffer transport and validate content-type and magic bytes.
     * @param {unknown} rawUrl
     * @param {{scope?: any}} [options]
     * @returns {Promise<{ok: true, bytes: ArrayBuffer, mimeType: "image/jpeg" | "image/png" | "image/webp", ext: "jpg" | "png" | "webp", url: string} | {ok: false, warning: string}>}
     */
    async fetchPublicImageBytes(rawUrl, options = {}) {
        const scope = options.scope;
        scope?.assertActive?.();
        const httpsUrl = normalizePublicHttpsUrl(rawUrl);
        if (!httpsUrl) {
            return { ok: false, warning: "图片地址无效或受限于公网安全策略，已跳过" };
        }
        const imageHeaders = buildPublicImageHeaders(httpsUrl);
        try {
            const response = await this.http.request({
                method: "GET",
                url: httpsUrl,
                responseType: "arraybuffer",
                cacheScope: "none",
                maxResponseBytes: MAX_ASSET_BYTES,
                ...(imageHeaders ? { headers: imageHeaders } : {}),
                requestOptions: { anonymous: true },
                urlPolicy: { trustClass: "custom-public" },
            }, scope);
            const finalUrl = normalizePublicHttpsUrl(response?.finalUrl || httpsUrl);
            if (!finalUrl) {
                return { ok: false, warning: "图片重定向目标受限于公网安全策略，已跳过" };
            }
            const contentType = extractContentType(response?.responseHeaders);
            if (isRejectedResponseContentType(contentType)) {
                return { ok: false, warning: `图片响应类型无效 (${contentType})，已跳过` };
            }
            const bytes = toExactArrayBuffer(response?.data);
            if (!bytes || bytes.byteLength === 0 || bytes.byteLength > MAX_ASSET_BYTES) {
                return { ok: false, warning: "图片响应字节为空或超出 5 MiB 限制，已跳过" };
            }
            const format = detectImageFormat(bytes);
            if (!format) {
                return { ok: false, warning: "图片魔数校验失败，已跳过" };
            }
            return { ok: true, bytes, mimeType: format.mimeType, ext: format.ext, url: finalUrl };
        } catch (error) {
            if (isAbortError(error)) throw error;
            return { ok: false, warning: formatWarning("图片下载失败，已跳过", error) };
        }
    }

    /** Crop portrait poster (3:4.26) or transcode to JPEG when Canvas is available; safely falls back to original valid bytes.
     * @param {{bytes: ArrayBuffer, mimeType: "image/jpeg" | "image/png" | "image/webp", code: string, portrait?: boolean, requireJpeg?: boolean, warnings?: string[]}} input
     * @returns {Promise<{bytes: ArrayBuffer, mimeType: string, cropped: boolean}>}
     */
    async prepareImageAsset(input) {
        const { bytes, mimeType, code, portrait = false, requireJpeg = false, warnings = [] } = input;
        if (portrait && typeof this.cropPortraitPoster === "function") {
            try {
                const injected = await this.cropPortraitPoster({
                    bytes,
                    mimeType,
                    code,
                    rectHint: computePortraitCropRect,
                });
                const injectedBytes = toExactArrayBuffer(injected?.bytes);
                if (injectedBytes && detectImageFormat(injectedBytes)) {
                    return {
                        bytes: injectedBytes,
                        mimeType: injected?.mimeType || "image/jpeg",
                        cropped: Boolean(injected?.cropped),
                    };
                }
                warnings.push("自定义海报裁切结果无效，已降级直传原图");
            } catch (error) {
                if (isAbortError(error)) throw error;
                warnings.push(formatWarning("海报裁切失败，已降级直传原图", error));
            }
            return { bytes, mimeType, cropped: false };
        }

        if (!portrait && (!requireJpeg || mimeType === "image/jpeg")) {
            return { bytes, mimeType, cropped: false };
        }

        let decoded = null;
        try {
            const blob = new Blob([bytes], { type: mimeType });
            decoded = await decodeBlobImage(blob, this.document);
            if (!decoded || decoded.width <= 0 || decoded.height <= 0) {
                if (portrait || requireJpeg) warnings.push("当前运行环境缺少图片解码/Canvas 能力，已降级直传原图");
                return { bytes, mimeType, cropped: false };
            }
            const rect = portrait
                ? computePortraitCropRect({ width: decoded.width, height: decoded.height, code })
                : { crop: false, sx: 0, sy: 0, sw: decoded.width, sh: decoded.height, width: decoded.width, height: decoded.height };
            if (!rect.crop && (!requireJpeg || mimeType === "image/jpeg")) {
                return { bytes, mimeType, cropped: false };
            }
            for (const quality of [0.92, 0.82]) {
                const jpegBytes = await renderCroppedJpeg(decoded.source, rect, this.document, quality);
                if (jpegBytes && jpegBytes.byteLength > 0 && jpegBytes.byteLength <= MAX_ASSET_BYTES && detectImageFormat(jpegBytes)) {
                    return { bytes: jpegBytes, mimeType: "image/jpeg", cropped: rect.crop };
                }
            }
            warnings.push("Canvas 导出 JPEG 失败或超出 5 MiB，已降级直传原图");
        } catch (error) {
            if (isAbortError(error)) throw error;
            warnings.push(formatWarning("图片 Canvas 处理失败，已降级直传原图", error));
        } finally {
            decoded?.release?.();
        }
        return { bytes, mimeType, cropped: false };
    }

    /** @param {string} expectedAccountId @param {any} scope @returns {Promise<string>} */
    async verifyAccount(expectedAccountId, scope) {
        scope?.assertActive?.();
        const identity = await this.offline.getAccountIdentity("one115", { scope });
        const liveId = String(identity?.accountId ?? "").trim();
        if (!liveId) {
            throw new JhsError("AUTH_REQUIRED", "未检测到有效的 115 登录账号", { source: "OneOneFiveScrapeService" });
        }
        if (expectedAccountId && liveId !== String(expectedAccountId)) {
            throw Object.assign(new TypeError("115 账号已切换，请重新确认目录"), { code: "SUBMISSION_ACCOUNT_CHANGED" });
        }
        return liveId;
    }

    /** @param {string} folderId @param {any} scope */
    async listAllDirectory(folderId, scope) {
        /** @type {any[]} */
        const allItems = [];
        const visited = new Set();
        let offset = 0;
        let complete = true;
        for (let page = 0; page < MAX_DIRECTORY_PAGES; page += 1) {
            scope?.assertActive?.();
            const res = await this.offline.listDirectory("one115", folderId, { offset, limit: 100, scope });
            const items = Array.isArray(res?.items) ? res.items : [];
            const fingerprint = items.map((/** @type {any} */ item) => `${item.fileId ?? ""}/${item.folderId ?? ""}/${item.name ?? ""}`).join("|");
            if (fingerprint && visited.has(fingerprint)) {
                complete = false;
                break;
            }
            if (fingerprint) visited.add(fingerprint);
            allItems.push(...items);
            if (!res?.hasMore || !items.length) break;
            const nextOffset = Number(res.nextOffset);
            if (!Number.isSafeInteger(nextOffset) || nextOffset <= offset) {
                complete = false;
                break;
            }
            offset = nextOffset;
            if (page === MAX_DIRECTORY_PAGES - 1) complete = false;
        }
        return { items: allItems, complete };
    }

    /** Upload a verified asset with SHA-1 deduplication and verify-before-delete overwrite semantics.
     * @param {{
     *   accountId?: string,
     *   folderId: string,
     *   filename: string,
     *   bytes: ArrayBuffer,
     *   conflictMode?: "skip" | "overwrite",
     *   prelistedItems?: readonly any[] | null,
     *   skipAccountPrecheck?: boolean,
     *   scope?: any,
     * }} input
     */
    async uploadVerifiedAsset(input) {
        const {
            accountId = "",
            folderId,
            filename,
            bytes,
            conflictMode = "skip",
            prelistedItems = null,
            skipAccountPrecheck = false,
            scope,
        } = input;

        if (!/^\d+$/.test(String(folderId ?? ""))) {
            throw new TypeError("115 目标目录无效");
        }
        if (!(bytes instanceof ArrayBuffer) || bytes.byteLength === 0 || bytes.byteLength > MAX_ASSET_BYTES) {
            throw new TypeError("115 上传资产字节无效或超出 5 MiB 上限");
        }

        const normalizedAccountId = String(accountId ?? "").trim();
        const activeAccountId = (skipAccountPrecheck && normalizedAccountId)
            ? normalizedAccountId
            : await this.verifyAccount(accountId, scope);
        const localSha1 = await sha1Hex(bytes);

        let initialItems;
        if (Array.isArray(prelistedItems)) {
            initialItems = prelistedItems;
        } else {
            const initialDir = await this.listAllDirectory(folderId, scope);
            if (!initialDir.complete) {
                throw createIncompleteDirectoryError("目标目录分页未完整，已安全跳过上传");
            }
            initialItems = initialDir.items;
        }
        const sameNameItems = initialItems.filter((item) => item && !item.isFolder && item.name === filename);

        const identical = sameNameItems.find((item) => (
            Number(item.size) === bytes.byteLength
            && Boolean(item.sha1)
            && String(item.sha1).toLowerCase() === localSha1
        ));
        if (identical) {
            return {
                status: /** @type {const} */ ("skipped-identical"),
                fileId: String(identical.fileId ?? ""),
                filename,
                warnings: /** @type {string[]} */ ([]),
            };
        }

        if (sameNameItems.length > 0 && conflictMode !== "overwrite") {
            return {
                status: /** @type {const} */ ("skipped-exists"),
                fileId: String(sameNameItems[0]?.fileId ?? ""),
                filename,
                warnings: /** @type {string[]} */ ([]),
            };
        }

        const oldIds = conflictMode === "overwrite"
            ? sameNameItems.map((item) => String(item.fileId ?? "").trim()).filter(Boolean)
            : [];
        const oldIdSet = new Set(oldIds);

        const uploadResult = await this.offline.uploadAsset("one115", {
            folderId,
            filename,
            bytes,
            accountId: activeAccountId,
        }, { scope, expectedAccountId: activeAccountId });

        const uploadedFileId = String(uploadResult?.fileId ?? "").trim();
        const afterDir = await this.listAllDirectory(folderId, scope);
        const landedItem = afterDir.items.find((item) => {
            if (!item || item.isFolder) return false;
            const itemId = String(item.fileId ?? "").trim();
            if (uploadedFileId && itemId === uploadedFileId) return true;
            if (oldIdSet.has(itemId)) return false;
            if (item.name !== filename || Number(item.size) !== bytes.byteLength) return false;
            const remoteSha1 = String(item.sha1 ?? "").toLowerCase();
            return !remoteSha1 || remoteSha1 === localSha1;
        });

        if (!landedItem) {
            if (!afterDir.complete) {
                throw createIncompleteDirectoryError("资产上传后目录分页未完整，无法核实落地且未删除旧文件");
            }
            throw new JhsError("OPERATION_FAILED", `资产 ${filename} 上传后未能从目录核实落地`, {
                source: "OneOneFiveScrapeService",
            });
        }

        const landedFileId = String(landedItem.fileId ?? uploadedFileId);
        /** @type {string[]} */
        const warnings = [];
        if (!afterDir.complete) {
            warnings.push(`资产 ${filename} 上传后目录分页未完整，已核实新资产落地`);
        }
        const deleteIds = oldIds.filter((id) => id && id !== landedFileId);
        if (deleteIds.length > 0) {
            await this.verifyAccount(activeAccountId, scope);
            try {
                await this.offline.deleteFiles("one115", deleteIds, {
                    scope,
                    expectedAccountId: activeAccountId,
                });
            } catch (error) {
                if (shouldPropagate115Error(error)) throw error;
                warnings.push(formatWarning(`旧资产 ${filename} 清理失败`, error));
            }
        }

        return {
            status: /** @type {const} */ ("uploaded"),
            fileId: landedFileId,
            filename,
            warnings,
        };
    }

    /** Scrape NFO, poster, fanart, thumb, and optional extrafanart into a settled 115 folder.
     * @param {{
     *   accountId?: string,
     *   targetFolderId: string,
     *   videoNames: readonly unknown[],
     *   isSharedDir?: boolean,
     *   flattened?: boolean,
     *   verified?: boolean,
     *   movieRef?: Record<string, any>,
     *   meta?: Record<string, any>,
     *   conflictMode?: "skip" | "overwrite",
     *   settings?: Record<string, any>,
     *   needExtrafanartImages?: boolean,
     *   forceRefreshMeta?: boolean,
     *   scope?: any,
     * }} input
     */
    async scrapeTarget(input) {
        const {
            accountId = "",
            targetFolderId,
            videoNames,
            isSharedDir = false,
            flattened = false,
            verified = true,
            movieRef = {},
            meta = {},
            conflictMode = "skip",
            settings = {},
            needExtrafanartImages = true,
            forceRefreshMeta = false,
            scope,
        } = input;

        scope?.assertActive?.();
        if (verified !== true) {
            return Object.freeze({
                status: /** @type {const} */ ("skipped"),
                uploadedCount: 0,
                skippedCount: 0,
                warnings: Object.freeze(["离线任务来源未核验，已安全跳过自动刮削"]),
                updatedAt: Date.now(),
            });
        }

        const snapshot = this.settings?.snapshot?.() ?? {};
        const enableThumb = parseBooleanSetting(
            settings.enableThumb ?? settings.enable115ScrapeThumb ?? snapshot.enable115ScrapeThumb,
            true,
        );
        const enableExtrafanart = parseBooleanSetting(
            settings.enableExtrafanart ?? settings.enable115ScrapeExtrafanart ?? snapshot.enable115ScrapeExtrafanart,
            false,
        );
        const extrafanartCount = normalizeOneOneFiveScrapeExtrafanartLimit(
            settings.extrafanartCount ?? settings.oneOneFiveScrapeExtrafanartLimit ?? snapshot.oneOneFiveScrapeExtrafanartLimit,
        );

        const plan = plan115ScrapeFilenames({
            videoNames,
            flattened,
            isSharedDir,
            enableThumb,
            enableExtrafanart,
            extrafanartCount,
        });
        if (plan.mode === "empty") {
            return Object.freeze({
                status: /** @type {const} */ ("skipped"),
                uploadedCount: 0,
                skippedCount: 0,
                warnings: Object.freeze(["未找到有效视频文件，已跳过刮削"]),
                updatedAt: Date.now(),
            });
        }

        const activeAccountId = await this.verifyAccount(accountId, scope);
        const wantExtrafanart = !flattened && !isSharedDir && plan.extrafanart.length > 0 && needExtrafanartImages;
        const bundle = await this.resolvePublicScrapeBundle(movieRef, meta, {
            scope,
            forceRefresh: forceRefreshMeta,
            needExtrafanart: wantExtrafanart,
        });

        /** @type {string[]} */
        const warnings = [...bundle.warnings];
        const prelistedDir = await this.listAllDirectory(targetFolderId, scope);
        if (!prelistedDir.complete) {
            return Object.freeze({
                status: /** @type {const} */ ("skipped"),
                uploadedCount: 0,
                skippedCount: 0,
                warnings: Object.freeze([...warnings, "目标目录分页未完整，已安全跳过自动刮削"]),
                updatedAt: Date.now(),
            });
        }
        const prelisted = prelistedDir.items;

        let uploadedCount = 0;
        let skippedCount = 0;
        let failedCount = 0;
        let ossDeniedAbort = false;
        let uploadAttemptIndex = 0;

        /** @param {string} folderId @param {string} filename @param {ArrayBuffer} bytes @param {readonly any[] | null} items */
        const uploadAndRecord = async (folderId, filename, bytes, items) => {
            if (ossDeniedAbort) return;
            try {
                if (uploadAttemptIndex > 0 && this.assetUploadIntervalMs > 0) {
                    await waitWithAbort(this.assetUploadIntervalMs, scope);
                }
                uploadAttemptIndex += 1;
                const res = await this.uploadVerifiedAsset({
                    accountId: activeAccountId,
                    folderId,
                    filename,
                    bytes,
                    conflictMode,
                    prelistedItems: items,
                    skipAccountPrecheck: true,
                    scope,
                });
                warnings.push(...res.warnings);
                if (res.status === "uploaded") uploadedCount += 1;
                else skippedCount += 1;
            } catch (error) {
                if (shouldPropagate115Error(error)) {
                    throw attachScrapeSummary(error, {
                        status: "failed",
                        uploadedCount,
                        skippedCount,
                        warnings: [...warnings, formatWarning(`上传 ${filename} 失败`, error)],
                        updatedAt: Date.now(),
                    });
                }
                failedCount += 1;
                warnings.push(formatWarning(`上传 ${filename} 失败`, error));
                if (isOss403Error(error)) {
                    ossDeniedAbort = true;
                }
            }
        };

        // 1. NFO generation (single movie.nfo or per-stem companion .nfo)
        let missingNfoWarned = false;
        const encoder = new TextEncoder();
        for (let index = 0; index < plan.nfo.length; index += 1) {
            if (ossDeniedAbort) break;
            const nfoFilename = plan.nfo[index];
            const artwork = {
                poster: plan.poster[index] || "",
                fanart: plan.fanart[index] || "",
                thumb: plan.thumb[index] || "",
            };
            const xml = build115MovieNfoXml(bundle.meta, { artwork });
            if (!xml) {
                if (!missingNfoWarned) {
                    warnings.push("元数据不足，已跳过生成空壳 NFO");
                    missingNfoWarned = true;
                }
                continue;
            }
            const bytes = toExactArrayBuffer(encoder.encode(xml));
            if (bytes) {
                await uploadAndRecord(targetFolderId, nfoFilename, bytes, prelisted);
            }
        }

        // 2. Fetch cover / fallback still once and reuse processed bytes across stems
        /** @type {{bytes: ArrayBuffer, mimeType: "image/jpeg" | "image/png" | "image/webp"} | null} */
        let coverRaw = null;
        if (!ossDeniedAbort && bundle.coverUrl) {
            const fetched = await this.fetchPublicImageBytes(bundle.coverUrl, { scope });
            if (fetched.ok) coverRaw = { bytes: fetched.bytes, mimeType: fetched.mimeType };
            else warnings.push(fetched.warning);
        }

        /** @type {Map<string, {bytes: ArrayBuffer, mimeType: "image/jpeg" | "image/png" | "image/webp"} | null>} */
        const stillCache = new Map();
        const fetchStillCached = async (/** @type {string} */ url) => {
            if (!url) return null;
            if (stillCache.has(url)) return stillCache.get(url) ?? null;
            const fetched = await this.fetchPublicImageBytes(url, { scope });
            if (fetched.ok) {
                const entry = { bytes: fetched.bytes, mimeType: fetched.mimeType };
                stillCache.set(url, entry);
                return entry;
            }
            warnings.push(fetched.warning);
            stillCache.set(url, null);
            return null;
        };

        const ensureFirstStill = () => (bundle.stills.length ? fetchStillCached(bundle.stills[0]) : Promise.resolve(null));

        const fanartSource = ossDeniedAbort ? null : (coverRaw ?? (plan.fanart.length > 0 ? await ensureFirstStill() : null));
        const posterSource = coverRaw ?? fanartSource;

        if (!ossDeniedAbort && plan.poster.length > 0) {
            if (posterSource) {
                const preparedPoster = await this.prepareImageAsset({
                    bytes: posterSource.bytes,
                    mimeType: posterSource.mimeType,
                    code: bundle.code,
                    portrait: true,
                    requireJpeg: true,
                    warnings,
                });
                for (const filename of plan.poster) {
                    if (ossDeniedAbort) break;
                    await uploadAndRecord(targetFolderId, filename, preparedPoster.bytes, prelisted);
                }
            } else {
                warnings.push("缺少可用封面图，已跳过 poster 上传");
            }
        }

        if (!ossDeniedAbort && plan.fanart.length > 0) {
            if (fanartSource) {
                const preparedFanart = await this.prepareImageAsset({
                    bytes: fanartSource.bytes,
                    mimeType: fanartSource.mimeType,
                    code: bundle.code,
                    portrait: false,
                    requireJpeg: true,
                    warnings,
                });
                for (const filename of plan.fanart) {
                    if (ossDeniedAbort) break;
                    await uploadAndRecord(targetFolderId, filename, preparedFanart.bytes, prelisted);
                }
            } else {
                warnings.push("缺少可用横图封面，已跳过 fanart 上传");
            }
        }

        if (!ossDeniedAbort && plan.thumb.length > 0) {
            const thumbSource = (await ensureFirstStill()) ?? fanartSource;
            if (thumbSource) {
                const preparedThumb = await this.prepareImageAsset({
                    bytes: thumbSource.bytes,
                    mimeType: thumbSource.mimeType,
                    code: bundle.code,
                    portrait: false,
                    requireJpeg: true,
                    warnings,
                });
                for (const filename of plan.thumb) {
                    if (ossDeniedAbort) break;
                    await uploadAndRecord(targetFolderId, filename, preparedThumb.bytes, prelisted);
                }
            } else {
                warnings.push("缺少可用缩略图，已跳过 thumb 上传");
            }
        }

        // 3. Extrafanart (standalone dir only; fetch valid stills BEFORE creating extrafanart folder)
        if (!ossDeniedAbort && wantExtrafanart && bundle.stills.length > 0) {
            /** @type {Array<{bytes: ArrayBuffer, mimeType: "image/jpeg" | "image/png" | "image/webp"}>} */
            const downloadedStills = [];
            for (const url of bundle.stills) {
                if (downloadedStills.length >= plan.extrafanart.length) break;
                const cachedStill = await fetchStillCached(url);
                if (cachedStill) {
                    downloadedStills.push(cachedStill);
                }
            }

            if (downloadedStills.length > 0) {
                let extrafanartFolderId = "";
                /** @type {readonly any[] | null} */
                let extrafanartItems = null;
                try {
                    const existingFolder = prelisted.find((item) => item && item.isFolder && item.name === "extrafanart");
                    if (existingFolder?.folderId) {
                        extrafanartFolderId = String(existingFolder.folderId);
                    } else {
                        await this.verifyAccount(activeAccountId, scope);
                        try {
                            const created = await this.offline.createFolder("one115", "extrafanart", targetFolderId, {
                                scope,
                                expectedAccountId: activeAccountId,
                            });
                            extrafanartFolderId = String(created?.folderId ?? "").trim();
                        } catch (createError) {
                            if (shouldPropagate115Error(createError) || !isFolderExistsConflictError(createError)) {
                                throw createError;
                            }
                            const recoveredFolderId = await lookupSingleExistingSubfolder(
                                this.offline,
                                String(targetFolderId ?? "").trim(),
                                "extrafanart",
                                scope,
                            );
                            if (!recoveredFolderId) {
                                throw createError;
                            }
                            extrafanartFolderId = recoveredFolderId;
                        }
                    }

                    if (/^\d+$/.test(extrafanartFolderId)) {
                        const extrafanartDir = await this.listAllDirectory(extrafanartFolderId, scope);
                        if (!extrafanartDir.complete) {
                            warnings.push("extrafanart 目录分页未完整，已跳过剧照上传");
                        } else {
                            extrafanartItems = extrafanartDir.items;
                        }
                    } else {
                        failedCount += downloadedStills.length;
                        warnings.push("未能创建或定位 extrafanart 目录");
                    }
                } catch (error) {
                    if (shouldPropagate115Error(error)) {
                        throw attachScrapeSummary(error, {
                            status: "failed",
                            uploadedCount,
                            skippedCount,
                            warnings: [...warnings, formatWarning("准备 extrafanart 目录失败", error)],
                            updatedAt: Date.now(),
                        });
                    }
                    failedCount += downloadedStills.length;
                    warnings.push(formatWarning("准备 extrafanart 目录失败", error));
                }

                if (extrafanartItems !== null) {
                    for (let index = 0; index < downloadedStills.length; index += 1) {
                        if (ossDeniedAbort) break;
                        const still = downloadedStills[index];
                        const preparedStill = await this.prepareImageAsset({
                            bytes: still.bytes,
                            mimeType: still.mimeType,
                            code: bundle.code,
                            portrait: false,
                            requireJpeg: true,
                            warnings,
                        });
                        await uploadAndRecord(extrafanartFolderId, `fanart${index + 1}.jpg`, preparedStill.bytes, extrafanartItems);
                    }
                }
            }
        }

        /** @type {"done" | "partial" | "skipped" | "failed"} */
        let status = "done";
        if (uploadedCount === 0 && skippedCount === 0) {
            status = failedCount > 0 ? "failed" : "skipped";
        } else if (warnings.length > 0 || failedCount > 0) {
            status = "partial";
        }

        return Object.freeze({
            status,
            uploadedCount,
            skippedCount,
            warnings: Object.freeze(warnings),
            updatedAt: Date.now(),
        });
    }

    /** Fetch and validate public cover bytes once for batch companion cover reuse.
     * @param {{movieRef?: Record<string, any>, carNum?: string, meta?: Record<string, any>, scope?: any, forceRefresh?: boolean}} [options]
     */
    async fetchPublicCoverBytes(options = {}) {
        const { movieRef = {}, carNum = "", meta = {}, scope, forceRefresh = false } = options;
        scope?.assertActive?.();
        const resolvedCode = normalizeMovieCarNum(carNum || movieRef?.carNum || meta?.code || meta?.carNum) || "";
        /** @type {string[]} */
        const warnings = [];

        if (!forceRefresh && meta?.coverUrl) {
            const direct = await this.fetchPublicImageBytes(meta.coverUrl, { scope });
            if (direct.ok) {
                return Object.freeze({
                    bytes: direct.bytes,
                    mimeType: direct.mimeType,
                    ext: direct.ext,
                    sourceUrl: direct.url,
                    code: resolvedCode,
                    meta,
                    warnings: Object.freeze(warnings),
                });
            }
            warnings.push(direct.warning);
        }

        const bundle = await this.resolvePublicScrapeBundle(
            { ...movieRef, ...(resolvedCode ? { carNum: resolvedCode } : {}) },
            meta,
            { scope, forceRefresh, needExtrafanart: false },
        );
        warnings.push(...bundle.warnings);

        const candidateUrl = bundle.coverUrl || bundle.stills[0] || "";
        if (!candidateUrl) {
            warnings.push("未找到可用的公共封面地址");
            return Object.freeze({
                bytes: null,
                mimeType: null,
                ext: null,
                sourceUrl: "",
                code: bundle.code || resolvedCode,
                meta: bundle.meta,
                warnings: Object.freeze(warnings),
            });
        }

        const fetched = await this.fetchPublicImageBytes(candidateUrl, { scope });
        if (!fetched.ok) {
            warnings.push(fetched.warning);
            return Object.freeze({
                bytes: null,
                mimeType: null,
                ext: null,
                sourceUrl: candidateUrl,
                code: bundle.code || resolvedCode,
                meta: bundle.meta,
                warnings: Object.freeze(warnings),
            });
        }

        return Object.freeze({
            bytes: fetched.bytes,
            mimeType: fetched.mimeType,
            ext: fetched.ext,
            sourceUrl: fetched.url,
            code: bundle.code || resolvedCode,
            meta: bundle.meta,
            warnings: Object.freeze(warnings),
        });
    }

    /** Upload a companion `<stem>.jpg` cover next to a matched 115 video, verifying landing before deleting old covers.
     * @param {{folderId?: string, accountId?: string, name?: string}} match
     * @param {{
     *   movieRef?: Record<string, any>,
     *   carNum?: string,
     *   meta?: Record<string, any>,
     *   accountId?: string,
     *   preloadedCover?: {bytes?: ArrayBuffer | null, mimeType?: "image/jpeg" | "image/png" | "image/webp" | null, code?: string} | null,
     *   portrait?: boolean,
     *   conflictMode?: "skip" | "overwrite",
     *   scope?: any,
     * }} [options]
     */
    async uploadCompanionCover(match, options = {}) {
        const {
            movieRef = {},
            carNum = "",
            meta = {},
            accountId = "",
            preloadedCover = null,
            portrait = false,
            conflictMode = "overwrite",
            scope,
        } = options;
        scope?.assertActive?.();

        const folderId = String(match?.folderId ?? "").trim();
        if (!/^\d+$/.test(folderId)) {
            throw new TypeError("115 伴生封面目标目录无效");
        }
        const effectiveCode = normalizeMovieCarNum(carNum || movieRef?.carNum || meta?.code || meta?.carNum || preloadedCover?.code) || "";
        const filename = buildCompanionCoverFilename(match?.name, effectiveCode);

        /** @type {string[]} */
        const warnings = [];
        let rawBytes = toExactArrayBuffer(preloadedCover?.bytes);
        let rawMime = preloadedCover?.mimeType ?? (rawBytes ? detectImageFormat(rawBytes)?.mimeType ?? null : null);

        if (!rawBytes || !rawMime) {
            const fetched = await this.fetchPublicCoverBytes({ movieRef, carNum: effectiveCode, meta, scope });
            warnings.push(...fetched.warnings);
            rawBytes = fetched.bytes;
            rawMime = fetched.mimeType;
        }

        if (!rawBytes || !rawMime) {
            return Object.freeze({
                status: /** @type {const} */ ("skipped"),
                fileId: "",
                filename,
                warnings: Object.freeze(warnings),
            });
        }

        const prepared = await this.prepareImageAsset({
            bytes: rawBytes,
            mimeType: rawMime,
            code: effectiveCode,
            portrait,
            requireJpeg: true,
            warnings,
        });

        const uploaded = await this.uploadVerifiedAsset({
            accountId: accountId || String(match?.accountId ?? ""),
            folderId,
            filename,
            bytes: prepared.bytes,
            conflictMode,
            scope,
        });

        return Object.freeze({
            status: uploaded.status,
            fileId: uploaded.fileId,
            filename,
            warnings: Object.freeze([...warnings, ...uploaded.warnings]),
        });
    }
}
