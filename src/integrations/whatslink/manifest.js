// @ts-check

import { defineIntegration } from "../../contracts/manifests.js";
import { SERVICE } from "../../contracts/tokens.js";
import { JhsError } from "../../core/jhs-error.js";
import {
    classifyWhatsLinkError,
    createWhatsLinkError,
    parseWhatsLinkResponse,
    sanitizeWhatsLinkInput,
} from "../../core/whatslink-protocol.js";

const WHATSLINK_HOST = "whatslink.info";
const WHATSLINK_API_ENDPOINT = `https://${WHATSLINK_HOST}/api/v1/link`;
const WHATSLINK_TIMEOUT_MS = 20_000;

/** @param {{ signal?: AbortSignal, scope?: any }} [options] */
function isCancelled(options = {}) {
    return Boolean(options.signal?.aborted || options.scope?.disposed || options.scope?.signal?.aborted);
}

/**
 * Build an HttpService-compatible `scope` (2nd arg) so `signal` is never overwritten by `scope?.signal`.
 * @param {{ signal?: AbortSignal, scope?: any }} [options]
 * @returns {{ scope: any, cleanup: () => void }}
 */
function createRequestScope(options = {}) {
    const baseScope = options.scope;
    const signal = options.signal;
    const noop = () => {};
    if (!signal) return { scope: baseScope, cleanup: noop };
    if (!baseScope) {
        return {
            scope: {
                signal,
                assertActive() {
                    if (signal.aborted) {
                        throw new JhsError("ABORTED", "请求已取消", { source: "whatslink" });
                    }
                },
            },
            cleanup: noop,
        };
    }
    if (baseScope.signal === signal) return { scope: baseScope, cleanup: noop };
    if (!baseScope.signal) {
        return {
            scope: {
                signal,
                assertActive() {
                    baseScope.assertActive?.();
                    if (signal.aborted) {
                        throw new JhsError("ABORTED", "请求已取消", { source: "whatslink" });
                    }
                },
            },
            cleanup: noop,
        };
    }

    const controller = new AbortController();
    const onAbort = () => controller.abort();
    const cleanup = () => {
        baseScope.signal.removeEventListener("abort", onAbort);
        signal.removeEventListener("abort", onAbort);
    };
    if (baseScope.signal.aborted || signal.aborted) {
        controller.abort();
    } else {
        baseScope.signal.addEventListener("abort", onAbort, { once: true });
        signal.addEventListener("abort", onAbort, { once: true });
    }
    return {
        scope: {
            signal: controller.signal,
            assertActive() {
                baseScope.assertActive?.();
                if (signal.aborted) {
                    throw new JhsError("ABORTED", "请求已取消", { source: "whatslink" });
                }
            },
        },
        cleanup,
    };
}

/**
 * Create a lazy WhatsLink HTTP client. Does not throw when `deps` omits HTTP so static inspection succeeds.
 * @param {Record<string | symbol, any>} [deps]
 */
export function createWhatsLinkClient(deps = {}) {
    const http = deps?.[SERVICE.http] ?? deps?.http;
    return Object.freeze({
        http,
        /**
         * @param {string} sanitizedLink
         * @param {{ signal?: AbortSignal, scope?: any }} [options]
         */
        async fetchLinkInfo(sanitizedLink, options = {}) {
            if (!http || typeof http.request !== "function") {
                throw new Error("WhatsLink HTTP client requires an http adapter");
            }
            const url = `${WHATSLINK_API_ENDPOINT}?url=${encodeURIComponent(sanitizedLink)}`;
            const { scope, cleanup } = createRequestScope(options);
            try {
                return await http.request({
                    providerId: "whatslink",
                    capability: "magnet.preview",
                    method: "GET",
                    url,
                    responseType: "json",
                    cacheScope: "none",
                    retryCount: 0,
                    timeout: WHATSLINK_TIMEOUT_MS,
                    headers: { Accept: "application/json" },
                    requestOptions: { anonymous: true, redirect: "error" },
                    urlPolicy: { trustClass: "builtin-public", hosts: [WHATSLINK_HOST] },
                }, scope);
            } catch (error) {
                const info = classifyWhatsLinkError(error);
                throw createWhatsLinkError(info.code, info.message, {
                    retryable: info.retryable,
                    status: info.status,
                    remainingSeconds: info.remainingSeconds,
                });
            } finally {
                cleanup();
            }
        },
    });
}

/**
 * Create the normalized `MagnetPreview` adapter for WhatsLink.
 * Re-validates links defensively before delegating to the HTTP client.
 * @param {{ fetchLinkInfo: (sanitizedLink: string, options?: { signal?: AbortSignal, scope?: any }) => Promise<any> }} client
 */
export function createWhatsLinkAdapter(client) {
    return Object.freeze({
        contracts: ["MagnetPreview"],
        /**
         * @param {string} rawLink
         * @param {{ signal?: AbortSignal, scope?: any }} [options]
         */
        async preview(rawLink, options = {}) {
            const sanitized = sanitizeWhatsLinkInput(rawLink);
            if (!sanitized.ok) {
                throw createWhatsLinkError("INVALID_LINK", sanitized.message, { retryable: false });
            }
            let response;
            try {
                response = await client.fetchLinkInfo(sanitized.link, { signal: options.signal, scope: options.scope });
            } catch (error) {
                if (isCancelled(options)) {
                    throw createWhatsLinkError("ABORTED", "已取消查询", { retryable: false });
                }
                throw error;
            }
            if (isCancelled(options)) {
                throw createWhatsLinkError("ABORTED", "已取消查询", { retryable: false });
            }
            const payload = response?.data ?? response?.response;
            return parseWhatsLinkResponse(payload, sanitized);
        },
    });
}

export default defineIntegration({
    id: "whatslink",
    trustClass: "builtin-public",
    hosts: [WHATSLINK_HOST],
    capabilities: ["magnet.preview"],
    requires: [SERVICE.http],
    createClient: (/** @type {any} */ deps) => createWhatsLinkClient(deps),
    createAdapter: (/** @type {any} */ client) => createWhatsLinkAdapter(client),
    createHostAdapter: null,
    cachePolicy: { "magnet.preview": "none" },
    quality: "silver",
});
