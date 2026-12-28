// @ts-check

import { parseMagnetResource } from "./magnet-model.js";
import { isPlainObject } from "./serialized-data.js";

const STRICT_ED2K_PATTERN = /^ed2k:\/\/\|file\|([^|]+)\|([1-9]\d*)\|([0-9a-f]{32})\|(?:[^|]*\|)*\/$/i;
const RATE_LIMIT_MESSAGE_PATTERN = /rate|limit|too\s*many|429|frequent/i;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const CONTROL_OR_WHITESPACE_PATTERN = /[\u0000-\u001f\u007f\s]/;

const DIAGNOSTIC_REASONS = new Set([
    "http_5xx",
    "http_redirect",
    "empty_body",
    "json_parse",
    "non_object",
    "remote_error",
    "rate_limited",
    "invalid_link",
    "circuit_open",
    "timeout",
    "network_error",
]);
const PROTO_KINDS = new Set(["null", "object", "cross-realm-object", "other"]);
const PAYLOAD_TYPES = new Set([
    "undefined",
    "object",
    "boolean",
    "number",
    "bigint",
    "string",
    "symbol",
    "function",
]);

const FILE_TYPE_LABELS = Object.freeze({
    video: "视频",
    folder: "文件夹",
    archive: "压缩包",
    image: "图片",
    audio: "音频",
    document: "文档",
    software: "软件",
    text: "文本",
});

const RESOURCE_TYPE_LABELS = Object.freeze({
    FOLDER: "文件夹",
    FILE: "文件",
    VIDEO: "视频",
});

/**
 * @typedef {"magnet" | "ed2k"} WhatsLinkProtocol
 * @typedef {{ ok: true, protocol: WhatsLinkProtocol, link: string, cacheKey: string, shortHash: string }
 *   | { ok: false, reason: "EMPTY" | "UNSUPPORTED_PROTOCOL" | "INVALID_MAGNET" | "INVALID_ED2K", message: string }} WhatsLinkSanitizeResult
 * @typedef {{ url: string, time: number | null }} WhatsLinkScreenshot
 * @typedef {"screenshots" | "meta-only" | "unindexed"} WhatsLinkResultStatus
 * @typedef {{
 *   status: WhatsLinkResultStatus,
 *   indexed: boolean,
 *   protocol: WhatsLinkProtocol,
 *   cacheKey: string,
 *   shortHash: string,
 *   type: string,
 *   fileType: string,
 *   fileTypeLabel: string,
 *   name: string,
 *   size: number,
 *   count: number,
 *   screenshots: WhatsLinkScreenshot[],
 * }} WhatsLinkPreviewResult
 * @typedef {"ABORTED" | "INVALID_LINK" | "RATE_LIMITED" | "CIRCUIT_OPEN" | "TIMEOUT" | "SERVER_ERROR" | "NETWORK_ERROR"} WhatsLinkErrorCode
 * @typedef {"http_5xx" | "http_redirect" | "empty_body" | "json_parse" | "non_object" | "remote_error" | "rate_limited" | "invalid_link" | "circuit_open" | "timeout" | "network_error"} WhatsLinkErrorReason
 * @typedef {"null" | "object" | "cross-realm-object" | "other"} WhatsLinkProtoKind
 * @typedef {{
 *   retryable?: boolean,
 *   status?: number,
 *   remainingSeconds?: number,
 *   reason?: WhatsLinkErrorReason,
 *   payloadType?: string,
 *   isNull?: boolean,
 *   hasErrorField?: boolean,
 *   protoKind?: WhatsLinkProtoKind,
 * }} WhatsLinkErrorMeta
 * @typedef {{
 *   code: WhatsLinkErrorCode,
 *   message: string,
 *   retryable: boolean,
 *   status?: number,
 *   remainingSeconds?: number,
 *   reason?: WhatsLinkErrorReason,
 *   payloadType?: string,
 *   isNull?: boolean,
 *   hasErrorField?: boolean,
 *   protoKind?: WhatsLinkProtoKind,
 * }} WhatsLinkErrorInfo
 */

const OBJECT_CTOR_STRING = Function.prototype.toString.call(Object);

/** @param {Record<string, any> | null} obj @param {string} key @returns {unknown} */
function readOwnValue(obj, key) {
    if (!obj || typeof obj !== "object") return undefined;
    try {
        if (!Object.hasOwn(obj, key)) return undefined;
        return obj[key];
    } catch {
        return undefined;
    }
}

/** @param {Record<string, any> | null} obj @returns {number | undefined} */
function pickStatus(obj) {
    const details = readOwnValue(obj, "details");
    const detailsObj = details && typeof details === "object" ? /** @type {Record<string, any>} */ (details) : null;
    const detailsStatus = readOwnValue(detailsObj, "status");
    const raw = detailsStatus !== undefined ? detailsStatus : readOwnValue(obj, "status");
    return typeof raw === "number" && Number.isInteger(raw) && raw >= 100 && raw <= 599 ? raw : undefined;
}

/** @param {unknown} value @returns {WhatsLinkProtoKind} */
function getProtoKind(value) {
    if (value === null) return "null";
    if (typeof value !== "object") return "other";
    try {
        const proto = Object.getPrototypeOf(value);
        if (proto === null) return "null";
        if (proto === Object.prototype) return "object";
        if (Object.getPrototypeOf(proto) !== null) return "other";
        const ctorDesc = Object.getOwnPropertyDescriptor(proto, "constructor");
        const ctor = ctorDesc?.value;
        if (!ctorDesc || ctorDesc.enumerable !== false || typeof ctor !== "function") return "other";
        if (Function.prototype.toString.call(ctor) !== OBJECT_CTOR_STRING) return "other";
        const hasOwnDesc = Object.getOwnPropertyDescriptor(proto, "hasOwnProperty");
        if (!hasOwnDesc || hasOwnDesc.enumerable !== false || typeof hasOwnDesc.value !== "function") return "other";
        return "cross-realm-object";
    } catch {
        return "other";
    }
}

/**
 * Copy only allowlisted, redacted diagnostic fields from an error-like object.
 * Reads own properties only and never carries response bodies, URLs, or full hashes.
 * @param {unknown} source
 * @returns {Omit<WhatsLinkErrorMeta, "retryable" | "remainingSeconds">}
 */
export function pickWhatsLinkDiagnosticFields(source) {
    const obj = source && typeof source === "object" ? /** @type {Record<string, any>} */ (source) : null;
    if (!obj) return {};
    /** @type {Omit<WhatsLinkErrorMeta, "retryable" | "remainingSeconds">} */
    const result = {};
    const status = pickStatus(obj);
    if (status !== undefined) result.status = status;
    const reason = readOwnValue(obj, "reason");
    if (typeof reason === "string" && DIAGNOSTIC_REASONS.has(reason)) {
        result.reason = /** @type {WhatsLinkErrorReason} */ (reason);
    }
    const payloadType = readOwnValue(obj, "payloadType");
    if (typeof payloadType === "string" && PAYLOAD_TYPES.has(payloadType)) {
        result.payloadType = payloadType;
    }
    const isNull = readOwnValue(obj, "isNull");
    if (typeof isNull === "boolean") {
        result.isNull = isNull;
    }
    const hasErrorField = readOwnValue(obj, "hasErrorField");
    if (typeof hasErrorField === "boolean") {
        result.hasErrorField = hasErrorField;
    }
    const protoKind = readOwnValue(obj, "protoKind");
    if (typeof protoKind === "string" && PROTO_KINDS.has(protoKind)) {
        result.protoKind = /** @type {WhatsLinkProtoKind} */ (protoKind);
    }
    return result;
}

/**
 * @param {WhatsLinkErrorCode} code
 * @param {string} message
 * @param {WhatsLinkErrorMeta} [meta]
 * @returns {Error & WhatsLinkErrorInfo}
 */
export function createWhatsLinkError(code, message, meta = {}) {
    const safeMeta = meta && typeof meta === "object" ? /** @type {Record<string, any>} */ (meta) : {};
    const error = /** @type {Error & WhatsLinkErrorInfo} */ (new Error(message));
    error.name = "WhatsLinkError";
    error.code = code;
    const rawRetryable = readOwnValue(safeMeta, "retryable");
    error.retryable = typeof rawRetryable === "boolean"
        ? rawRetryable
        : (code !== "ABORTED" && code !== "INVALID_LINK");
    const diag = pickWhatsLinkDiagnosticFields(safeMeta);
    if (diag.status !== undefined) error.status = diag.status;
    if (diag.reason !== undefined) error.reason = diag.reason;
    if (diag.payloadType !== undefined) error.payloadType = diag.payloadType;
    if (diag.isNull !== undefined) error.isNull = diag.isNull;
    if (diag.hasErrorField !== undefined) error.hasErrorField = diag.hasErrorField;
    if (diag.protoKind !== undefined) error.protoKind = diag.protoKind;
    const rawRemaining = readOwnValue(safeMeta, "remainingSeconds");
    if (typeof rawRemaining === "number" && Number.isFinite(rawRemaining) && rawRemaining > 0) {
        error.remainingSeconds = rawRemaining;
    }
    return error;
}

/** @param {unknown} value @returns {number} */
function toNonNegativeSafeInt(value) {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

/**
 * Sanitize a magnet or ED2K file link to its minimal anonymous fingerprint for WhatsLink queries.
 * Reuses `parseMagnetResource` for magnet BTIH normalization and enforces dual-path anti-smuggling for ED2K.
 * @param {unknown} rawLink
 * @returns {WhatsLinkSanitizeResult}
 */
export function sanitizeWhatsLinkInput(rawLink) {
    const trimmed = typeof rawLink === "string" ? rawLink.trim() : "";
    if (!trimmed) {
        return { ok: false, reason: "EMPTY", message: "链接不能为空" };
    }

    if (/^magnet:/i.test(trimmed)) {
        const parsed = parseMagnetResource(trimmed);
        if (!parsed || parsed.protocol !== "magnet") {
            return { ok: false, reason: "INVALID_MAGNET", message: "磁力链接缺少有效的 BTIH 哈希" };
        }
        return {
            ok: true,
            protocol: "magnet",
            link: `magnet:?xt=urn:btih:${parsed.hash}`,
            cacheKey: `btih:${parsed.hash}`,
            shortHash: parsed.hash.slice(0, 8),
        };
    }

    if (/^ed2k:\/\//i.test(trimmed)) {
        const rest = trimmed.slice("ed2k://".length);
        let candidate = trimmed;
        const hasRawPipe = rest.includes("|");

        if (!hasRawPipe) {
            candidate = `ed2k://${rest.replace(/%7c/gi, "|")}`;
        }

        const match = candidate.match(STRICT_ED2K_PATTERN);
        if (!match) {
            return { ok: false, reason: "INVALID_ED2K", message: "仅支持有效的 ed2k://|file|文件名|大小|哈希|/ 链接" };
        }

        const [, nameRaw, sizeRaw, md4Raw] = match;
        const md4Lower = md4Raw.toLowerCase();

        // Dual-path consistency check: reject percent-encoded pipe smuggling that alters size or MD4.
        if (hasRawPipe && /%7c/i.test(rest)) {
            const decodedCandidate = `ed2k://${rest.replace(/%7c/gi, "|")}`;
            const decodedMatch = decodedCandidate.match(STRICT_ED2K_PATTERN);
            if (decodedMatch) {
                const decodedSize = decodedMatch[2];
                const decodedMd4 = decodedMatch[3].toLowerCase();
                if (decodedMd4 !== md4Lower || decodedSize !== sizeRaw) {
                    return { ok: false, reason: "INVALID_ED2K", message: "ED2K 链接包含歧义管道符编码，已拒绝" };
                }
            }
        }

        let decodedName = "";
        try {
            decodedName = decodeURIComponent(nameRaw);
        } catch {
            return { ok: false, reason: "INVALID_ED2K", message: "ED2K 文件名编码无效" };
        }
        if (!decodedName.trim() || CONTROL_CHAR_PATTERN.test(nameRaw) || CONTROL_CHAR_PATTERN.test(decodedName)) {
            return { ok: false, reason: "INVALID_ED2K", message: "ED2K 文件名无效或包含控制字符" };
        }

        return {
            ok: true,
            protocol: "ed2k",
            link: `ed2k://|file|${nameRaw}|${sizeRaw}|${md4Lower}|/`,
            cacheKey: `ed2k:${md4Lower}`,
            shortHash: md4Lower.slice(0, 8),
        };
    }

    return { ok: false, reason: "UNSUPPORTED_PROTOCOL", message: "仅支持 magnet 或 ed2k 文件链接" };
}

/**
 * Fast predicate determining whether a raw link is supported by WhatsLink preview.
 * @param {unknown} rawLink
 * @returns {boolean}
 */
export function isWhatsLinkSupportedResource(rawLink) {
    return sanitizeWhatsLinkInput(rawLink).ok;
}

/**
 * Validate screenshot image URLs strictly as HTTPS with non-empty host and no control/whitespace chars.
 * @param {unknown} rawUrl
 * @returns {string | null}
 */
export function isSafeHttpsImageUrl(rawUrl) {
    if (typeof rawUrl !== "string") return null;
    const trimmed = rawUrl.trim();
    if (!trimmed || CONTROL_OR_WHITESPACE_PATTERN.test(trimmed)) return null;
    try {
        const url = new URL(trimmed);
        if (url.protocol !== "https:" || !url.hostname) return null;
        return url.href;
    } catch {
        return null;
    }
}

/**
 * Format byte sizes into readable binary-unit labels.
 * @param {number} bytes
 * @returns {string}
 */
export function formatWhatsLinkBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    if (bytes >= 1024 ** 4) return `${(bytes / 1024 ** 4).toFixed(2)} TB`;
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
    if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(2)} KB`;
    return `${Math.round(bytes)} B`;
}

/**
 * Convert WhatsLink `file_type` and `type` fields to concise Chinese labels.
 * @param {string} fileType
 * @param {string} type
 * @returns {string}
 */
export function formatWhatsLinkFileType(fileType, type) {
    const normalizedFileType = typeof fileType === "string" ? fileType.trim().toLowerCase() : "";
    if (normalizedFileType && Object.hasOwn(FILE_TYPE_LABELS, normalizedFileType)) {
        return FILE_TYPE_LABELS[/** @type {keyof typeof FILE_TYPE_LABELS} */ (normalizedFileType)];
    }
    const normalizedType = typeof type === "string" ? type.trim().toUpperCase() : "";
    if (normalizedType && Object.hasOwn(RESOURCE_TYPE_LABELS, normalizedType)) {
        return RESOURCE_TYPE_LABELS[/** @type {keyof typeof RESOURCE_TYPE_LABELS} */ (normalizedType)];
    }
    return "未知类型";
}

/**
 * Parse a WhatsLink API JSON response strictly according to L1 sample behavior.
 * Throws structured `WhatsLinkError` on non-plain payloads or non-empty `error` fields.
 * @param {unknown} payload
 * @param {{ protocol: WhatsLinkProtocol, cacheKey: string, shortHash: string }} sanitized
 * @param {{ status?: number }} [meta]
 * @returns {WhatsLinkPreviewResult}
 */
export function parseWhatsLinkResponse(payload, sanitized, meta = {}) {
    const httpStatus = pickStatus(meta && typeof meta === "object" ? /** @type {Record<string, any>} */ (meta) : null);
    if (!isPlainObject(payload)) {
        throw createWhatsLinkError("SERVER_ERROR", "WhatsLink 响应格式无效", {
            retryable: true,
            status: httpStatus,
            reason: "non_object",
            payloadType: typeof payload,
            isNull: payload === null,
            protoKind: getProtoKind(payload),
        });
    }

    if (typeof payload.error === "string" && payload.error.trim()) {
        if (RATE_LIMIT_MESSAGE_PATTERN.test(payload.error)) {
            throw createWhatsLinkError("RATE_LIMITED", "WhatsLink 请求过于频繁，请稍后再试", {
                retryable: true,
                status: httpStatus,
                reason: "rate_limited",
                hasErrorField: true,
            });
        }
        throw createWhatsLinkError("SERVER_ERROR", "WhatsLink 服务暂时不可用，请稍后重试", {
            retryable: true,
            status: httpStatus,
            reason: "remote_error",
            hasErrorField: true,
        });
    }

    /** @type {Set<string>} */
    const seenUrls = new Set();
    /** @type {WhatsLinkScreenshot[]} */
    const screenshots = [];
    if (Array.isArray(payload.screenshots)) {
        for (const item of payload.screenshots) {
            const url = isSafeHttpsImageUrl(item?.screenshot);
            if (!url || seenUrls.has(url)) continue;
            seenUrls.add(url);
            const rawTime = item?.time;
            const time = typeof rawTime === "number" && Number.isFinite(rawTime) && rawTime >= 0 ? rawTime : null;
            screenshots.push({ url, time });
        }
    }

    const type = typeof payload.type === "string" && payload.type.trim() ? payload.type.trim().toUpperCase() : "UNKNOWN";
    const fileType = typeof payload.file_type === "string" ? payload.file_type.trim().toLowerCase() : "";
    const name = typeof payload.name === "string" ? payload.name.trim() : "";
    const size = toNonNegativeSafeInt(payload.size);
    const count = toNonNegativeSafeInt(payload.count);
    const indexed = !(type === "UNKNOWN" && screenshots.length === 0 && size <= 0 && !fileType);
    const status = screenshots.length > 0 ? "screenshots" : indexed ? "meta-only" : "unindexed";

    return {
        status,
        indexed,
        protocol: sanitized.protocol,
        cacheKey: sanitized.cacheKey,
        shortHash: sanitized.shortHash,
        type,
        fileType,
        fileTypeLabel: formatWhatsLinkFileType(fileType, type),
        name,
        size,
        count,
        screenshots,
    };
}

/**
 * Classify transport and domain errors for WhatsLink UI.
 * Prioritizes `ABORTED`, `CIRCUIT_OPEN`, and HTTP status codes (`5xx` -> `SERVER_ERROR`, overriding `http-service.js`).
 * @param {unknown} error
 * @returns {WhatsLinkErrorInfo}
 */
export function classifyWhatsLinkError(error) {
    const obj = error && typeof error === "object" ? /** @type {Record<string, any>} */ (error) : null;
    const code = obj?.code;
    const name = obj?.name;

    if (code === "ABORTED" || name === "AbortError") {
        return { code: "ABORTED", message: "已取消查询", retryable: false };
    }

    if (code === "CIRCUIT_OPEN") {
        const rawSeconds = Number(obj?.details?.remainingSeconds ?? obj?.remainingSeconds);
        const remainingSeconds = Number.isFinite(rawSeconds) && rawSeconds > 0 ? Math.ceil(rawSeconds) : undefined;
        const message = remainingSeconds
            ? `whatslink.info 暂时熔断，请 ${remainingSeconds} 秒后再试`
            : "whatslink.info 暂时熔断，请稍后再试";
        return remainingSeconds !== undefined
            ? { code: "CIRCUIT_OPEN", message, retryable: true, remainingSeconds, reason: "circuit_open" }
            : { code: "CIRCUIT_OPEN", message, retryable: true, reason: "circuit_open" };
    }

    const diag = pickWhatsLinkDiagnosticFields(obj);
    const { status, ...extra } = diag;
    if (status === 429) {
        return {
            code: "RATE_LIMITED",
            message: "WhatsLink 请求过于频繁，请稍后再试",
            retryable: true,
            status: 429,
            ...extra,
            reason: extra.reason ?? "rate_limited",
        };
    }
    if (status === 400) {
        return {
            code: "INVALID_LINK",
            message: "仅支持有效的磁力链接或 ED2K 文件链接",
            retryable: false,
            status: 400,
            ...extra,
            reason: extra.reason ?? "invalid_link",
        };
    }
    if (status !== undefined && status >= 500 && status < 600) {
        return {
            code: "SERVER_ERROR",
            message: "WhatsLink 服务暂时不可用，请稍后重试",
            retryable: true,
            status,
            ...extra,
            reason: extra.reason ?? "http_5xx",
        };
    }

    if (code === "INVALID_LINK") {
        return {
            code: "INVALID_LINK",
            message: "仅支持有效的磁力链接或 ED2K 文件链接",
            retryable: false,
            ...diag,
            reason: diag.reason ?? "invalid_link",
        };
    }
    if (code === "RATE_LIMITED") {
        return {
            code: "RATE_LIMITED",
            message: "WhatsLink 请求过于频繁，请稍后再试",
            retryable: true,
            ...diag,
            reason: diag.reason ?? "rate_limited",
        };
    }
    if (code === "TIMEOUT") {
        return {
            code: "TIMEOUT",
            message: "WhatsLink 查询超时（20 秒），请稍后重试",
            retryable: true,
            ...diag,
            reason: diag.reason ?? "timeout",
        };
    }
    if (code === "SERVER_ERROR") {
        return {
            code: "SERVER_ERROR",
            message: "WhatsLink 服务暂时不可用，请稍后重试",
            retryable: true,
            ...diag,
        };
    }

    return {
        code: "NETWORK_ERROR",
        message: "无法连接 WhatsLink 服务，请检查网络或代理设置",
        retryable: true,
        ...diag,
        reason: diag.reason ?? "network_error",
    };
}
