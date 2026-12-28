// @ts-check

import {
    classifyWhatsLinkError,
    createWhatsLinkError,
    pickWhatsLinkDiagnosticFields,
    sanitizeWhatsLinkInput,
} from "../core/whatslink-protocol.js";

export const MAX_CACHE_ENTRIES = 200;
export const HIT_TTL_MS = 10 * 60 * 1000;
export const UNINDEXED_TTL_MS = 60 * 1000;

const WHATSLINK_DOMAIN = "whatslink.info";

/** @param {AbortSignal | undefined} signal @param {any} scope */
function isCancelled(signal, scope) {
    return Boolean(signal?.aborted || scope?.disposed || scope?.signal?.aborted);
}

/**
 * Shallow+screenshot copy so callers mutating a returned result never corrupt the in-memory cache.
 * @param {import("../core/whatslink-protocol.js").WhatsLinkPreviewResult} result
 * @returns {import("../core/whatslink-protocol.js").WhatsLinkPreviewResult}
 */
function clonePreviewResult(result) {
    return {
        ...result,
        screenshots: Array.isArray(result.screenshots)
            ? result.screenshots.map((item) => ({ ...item }))
            : [],
    };
}

/**
 * In-memory LRU+TTL cache, circuit-breaker recovery, and redacted diagnostics wrapper for WhatsLink previews.
 * Depends only on an injected `fetchPreview` adapter so `services/` never imports `integrations/`.
 */
export class WhatsLinkService {
    /**
     * @param {{
     *   fetchPreview: (link: string, options?: { signal?: AbortSignal, scope?: any }) => Promise<import("../core/whatslink-protocol.js").WhatsLinkPreviewResult>,
     *   diagnostics?: { recordError?: (error: unknown) => void, resetCircuitBreaker?: (domain: string) => void } | null,
     *   now?: () => number,
     * }} options
     */
    constructor({ fetchPreview, diagnostics = null, now = () => Date.now() }) {
        this.fetchPreview = fetchPreview;
        this.diagnostics = diagnostics;
        this.now = now;
        /** @type {Map<string, { result: import("../core/whatslink-protocol.js").WhatsLinkPreviewResult, expiresAt: number }>} */
        this.cache = new Map();
    }

    /**
     * @param {unknown} rawLink
     * @param {{ signal?: AbortSignal, scope?: any, forceRefresh?: boolean }} [options]
     * @returns {Promise<{ result: import("../core/whatslink-protocol.js").WhatsLinkPreviewResult, cached: boolean }>}
     */
    async preview(rawLink, options = {}) {
        const { signal, scope, forceRefresh = false } = options;
        const sanitized = sanitizeWhatsLinkInput(rawLink);
        if (!sanitized.ok) {
            throw createWhatsLinkError("INVALID_LINK", sanitized.message, { retryable: false });
        }
        if (isCancelled(signal, scope)) {
            throw createWhatsLinkError("ABORTED", "已取消查询", { retryable: false });
        }

        if (forceRefresh !== true) {
            const cached = this.cache.get(sanitized.cacheKey);
            if (cached) {
                if (this.now() < cached.expiresAt) {
                    // Refresh LRU order on cache hit.
                    this.cache.delete(sanitized.cacheKey);
                    this.cache.set(sanitized.cacheKey, cached);
                    return { result: clonePreviewResult(cached.result), cached: true };
                }
                this.cache.delete(sanitized.cacheKey);
            }
        } else {
            this.diagnostics?.resetCircuitBreaker?.(WHATSLINK_DOMAIN);
        }

        try {
            if (typeof this.fetchPreview !== "function") {
                throw createWhatsLinkError("SERVER_ERROR", "WhatsLink 服务未配置", { retryable: false });
            }
            const result = await this.fetchPreview(sanitized.link, { signal, scope });
            if (isCancelled(signal, scope)) {
                throw createWhatsLinkError("ABORTED", "已取消查询", { retryable: false });
            }
            const ttlMs = result?.status === "unindexed" ? UNINDEXED_TTL_MS : HIT_TTL_MS;
            const entry = { result: clonePreviewResult(result), expiresAt: this.now() + ttlMs };
            this.cache.delete(sanitized.cacheKey);
            this.cache.set(sanitized.cacheKey, entry);
            while (this.cache.size > MAX_CACHE_ENTRIES) {
                const oldestKey = this.cache.keys().next().value;
                if (oldestKey === undefined) break;
                this.cache.delete(oldestKey);
            }
            return { result: clonePreviewResult(entry.result), cached: false };
        } catch (error) {
            if (isCancelled(signal, scope)) {
                throw createWhatsLinkError("ABORTED", "已取消查询", { retryable: false });
            }
            const info = classifyWhatsLinkError(error);
            const safeFields = pickWhatsLinkDiagnosticFields(info);
            if (info.code !== "ABORTED") {
                /** @type {Record<string, unknown>} */
                const diagnostic = {
                    source: "whatslink-service",
                    code: info.code,
                    keyPrefix: sanitized.shortHash,
                    ...safeFields,
                };
                this.diagnostics?.recordError?.(diagnostic);
            }
            throw createWhatsLinkError(info.code, info.message, {
                retryable: info.retryable,
                remainingSeconds: info.remainingSeconds,
                ...safeFields,
            });
        }
    }

    clearCache() {
        this.cache.clear();
    }

    getCacheSize() {
        return this.cache.size;
    }
}
