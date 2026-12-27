// @ts-check

import { parseMagnetResource } from "./magnet-model.js";

const STRICT_ED2K_PATTERN = /^ed2k:\/\/\|file\|([^|]+)\|([1-9]\d*)\|([0-9a-f]{32})\|(?:[^|]*\|)*\/$/i;
const RATE_LIMIT_MESSAGE_PATTERN = /rate|limit|too\s*many|429|frequent/i;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const CONTROL_OR_WHITESPACE_PATTERN = /[\u0000-\u001f\u007f\s]/;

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
 * @typedef {{ code: WhatsLinkErrorCode, message: string, retryable: boolean, status?: number, remainingSeconds?: number }} WhatsLinkErrorInfo
 */

/**
 * @param {WhatsLinkErrorCode} code
 * @param {string} message
 * @param {{ retryable?: boolean, status?: number, remainingSeconds?: number }} [meta]
 * @returns {Error & WhatsLinkErrorInfo}
 */
export function createWhatsLinkError(code, message, meta = {}) {
    const error = /** @type {Error & WhatsLinkErrorInfo} */ (new Error(message));
    error.name = "WhatsLinkError";
    error.code = code;
    error.retryable = meta.retryable ?? (code !== "ABORTED" && code !== "INVALID_LINK");
    if (meta.status !== undefined) error.status = meta.status;
    if (meta.remainingSeconds !== undefined) error.remainingSeconds = meta.remainingSeconds;
    return error;
}

/** @param {unknown} value @returns {value is Record<string, any>} */
function isPlainObject(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

/** @param {unknown} value @returns {number} */
function toNonNegativeSafeInt(value) {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

/**
 * Sanitize a magnet or ED2K file link to its minimal anonymous fingerprint for WhatsLink queries.
 * Reuses `parseMagnetResource` for magnet BTIH normalization and enforces dual-path anti-smuggling for ED2K (PG-3).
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
 * @returns {WhatsLinkPreviewResult}
 */
export function parseWhatsLinkResponse(payload, sanitized) {
    if (!isPlainObject(payload)) {
        throw createWhatsLinkError("SERVER_ERROR", "WhatsLink 响应格式无效", { retryable: true });
    }

    if (typeof payload.error === "string" && payload.error.trim()) {
        if (RATE_LIMIT_MESSAGE_PATTERN.test(payload.error)) {
            throw createWhatsLinkError("RATE_LIMITED", "WhatsLink 请求过于频繁，请稍后再试", { retryable: true });
        }
        throw createWhatsLinkError("SERVER_ERROR", "WhatsLink 服务暂时不可用，请稍后重试", { retryable: true });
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
 * Classify transport and domain errors for WhatsLink UI (PG-4).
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
            ? { code: "CIRCUIT_OPEN", message, retryable: true, remainingSeconds }
            : { code: "CIRCUIT_OPEN", message, retryable: true };
    }

    const status = Number(obj?.details?.status ?? obj?.status);
    if (status === 429) {
        return { code: "RATE_LIMITED", message: "WhatsLink 请求过于频繁，请稍后再试", retryable: true, status: 429 };
    }
    if (status === 400) {
        return { code: "INVALID_LINK", message: "仅支持有效的磁力链接或 ED2K 文件链接", retryable: false, status: 400 };
    }
    if (status >= 500 && status < 600) {
        return { code: "SERVER_ERROR", message: "WhatsLink 服务暂时不可用，请稍后重试", retryable: true, status };
    }

    if (code === "INVALID_LINK") {
        return { code: "INVALID_LINK", message: "仅支持有效的磁力链接或 ED2K 文件链接", retryable: false };
    }
    if (code === "RATE_LIMITED") {
        return { code: "RATE_LIMITED", message: "WhatsLink 请求过于频繁，请稍后再试", retryable: true };
    }
    if (code === "TIMEOUT") {
        return { code: "TIMEOUT", message: "WhatsLink 查询超时（20 秒），请稍后重试", retryable: true };
    }
    if (code === "SERVER_ERROR") {
        return { code: "SERVER_ERROR", message: "WhatsLink 服务暂时不可用，请稍后重试", retryable: true };
    }

    return { code: "NETWORK_ERROR", message: "无法连接 WhatsLink 服务，请检查网络或代理设置", retryable: true };
}
