// @ts-check

import { JhsError } from "../../core/jhs-error.js";
import {
    buildJavdbSearchAliases,
    getFc2FallbackKeyword,
    normalizeMagnetKey,
    parseMagnetResource,
    parseMagnetSizeBytes,
    parseMagnetTimestamp,
} from "../../core/magnet-model.js";
import { extractJavDbMovieId, normalizeMovieCarNum } from "../../core/movie-identity.js";

/** @param {unknown} html @param {{ status?: number, finalUrl?: string, baseOrigin?: string, origin?: string }} [options] @returns {Document} */
export function assertJavDbWebResponse(html, options = {}) {
    const status = Number(options.status) || 0;
    const textPreview = typeof html === "string" ? html : "";
    const baseOrigin = options.baseOrigin || options.origin || "https://javdb.com";
    if (status === 451 || /451 Unavailable For Legal Reasons|Unavailable For Legal Reasons/i.test(textPreview)) {
        throw new JhsError("CONTENT_REJECTED", "JavDB 网页受地区/法律限制访问（HTTP 451）", {
            source: "javdb",
            details: { status: 451, reason: "HTTP_451" },
        });
    }
    if (options.finalUrl) {
        try {
            const finalPath = new URL(options.finalUrl, baseOrigin).pathname;
            if (/^\/(?:login|users\/sign_in)\/?$/u.test(finalPath)) {
                throw new JhsError("AUTH_REQUIRED", "JavDB 网页需要登录后访问", {
                    source: "javdb",
                    details: { reason: "LOGIN_WALL" },
                });
            }
        } catch (error) {
            if (error instanceof JhsError) throw error;
        }
    }
    if (typeof html !== "string") {
        throw new JhsError("INVALID_RESPONSE", "JavDB 网页响应不是有效 HTML (invalid HTML)", { source: "javdb" });
    }
    const doc = new DOMParser().parseFromString(html, "text/html");
    const bodyText = `${doc.title} ${doc.body?.textContent || ""}`;
    if (/Just a moment|cf-chl-|Cloudflare|Attention Required!/i.test(bodyText)) {
        throw new JhsError("CF_BLOCKED", "JavDB 网页被 Cloudflare 拦截", {
            source: "javdb",
            details: { reason: "CF_BLOCKED" },
        });
    }
    const hasContentArea = Boolean(doc.querySelector("#magnets-content, .movie-list, .video-detail, .movie-panel-info, .video-meta-panel, .column-video-info"));
    const hasLoginForm = Boolean(doc.querySelector('form[action="/login"], form[action="/users/sign_in"]'));
    if (!hasContentArea && (hasLoginForm || /需要登[入錄]|請先登[入錄]|Please sign in/i.test(bodyText))) {
        throw new JhsError("AUTH_REQUIRED", "JavDB 网页需要登录后访问", {
            source: "javdb",
            details: { reason: "LOGIN_WALL" },
        });
    }
    return doc;
}

/** @param {unknown} html @param {{ status?: number, finalUrl?: string, baseOrigin?: string, origin?: string, detailUrl?: string }} [options] */
export function parseJavDbWebMagnets(html, options = {}) {
    const doc = assertJavDbWebResponse(html, options);
    const container = doc.querySelector("#magnets-content");
    if (!container) {
        const recognizedDetail = Boolean(doc.querySelector(".movie-panel-info, .video-detail, .video-meta-panel, .column-video-info"))
            || /暫無磁力|暂无磁力|No magnets/i.test(doc.body?.textContent || "");
        if (recognizedDetail) return Object.freeze([]);
        throw new JhsError("INVALID_RESPONSE", "JavDB 网页缺少磁力列表容器 #magnets-content (invalid magnets markup)", { source: "javdb" });
    }

    /** @type {Map<string, Record<string, any>>} */
    const results = new Map();
    const nodes = container.querySelectorAll('a[href^="magnet:"], a[href^="ed2k://"], [data-clipboard-text^="magnet:"], [data-clipboard-text^="ed2k://"]');
    for (const node of nodes) {
        const rawResource = String(node.getAttribute("href") || node.getAttribute("data-clipboard-text") || "").trim();
        if (!rawResource) continue;
        const parsed = parseMagnetResource(rawResource);
        const key = normalizeMagnetKey(rawResource) || rawResource;
        if (results.has(key)) continue;

        const row = node.closest(".item, tr, .panel-block") ?? node.parentElement;
        if (!row) continue;
        const titleNode = row.querySelector(".magnet-name .name") ?? row.querySelector(".name") ?? row.querySelector(".magnet-name a");
        const title = titleNode?.textContent?.replace(/\s+/g, " ").trim()
            || node.getAttribute("title")?.trim()
            || node.textContent?.trim()
            || parsed?.name
            || "";
        const metaNode = row.querySelector(".meta") ?? row.querySelector(".magnet-name > div:not(.tags)") ?? row.querySelector(".magnet-name");
        const metaText = metaNode?.textContent?.trim() || "";
        const size = metaText.match(/\d+(?:\.\d+)?\s*(?:[KMGTPE]i?B|[KMGTPE]?B|bytes?)/i)?.[0] || "";
        const sizeBytes = parseMagnetSizeBytes(size) ?? parsed?.sizeBytes ?? null;
        const sizeMb = typeof sizeBytes === "number" && Number.isFinite(sizeBytes) && sizeBytes > 0
            ? Math.round((sizeBytes / (1024 * 1024)) * 100) / 100
            : 0;
        const fileMatch = metaText.match(/(\d+)\s*(?:个文件|個文件|files?)/i);
        const fileCount = fileMatch ? Number(fileMatch[1]) : null;
        const dateText = row.querySelector(".date, .time")?.textContent?.trim() || "";
        const date = dateText.match(/\d{4}[-/]\d{1,2}[-/]\d{1,2}/)?.[0] || "";
        const tags = [...row.querySelectorAll(".tag, .tags span")].map((tag) => tag.textContent?.trim() || "").filter(Boolean);
        const hasSubtitleTag = tags.some((tag) => /字幕|中字/i.test(tag));
        const hasHdTag = tags.some((tag) => /高清|\bHD\b|\b4K\b/i.test(tag));

        results.set(key, Object.freeze({
            key,
            protocol: parsed?.protocol ?? (rawResource.startsWith("ed2k://") ? "ed2k" : "magnet"),
            hash: parsed?.hash || "",
            infoHash: parsed?.hash || null,
            magnet: rawResource,
            resource: rawResource,
            name: title,
            title,
            size,
            sizeMb,
            sizeBytes,
            date,
            createdAt: date || null,
            timestamp: parseMagnetTimestamp(date),
            fileCount: fileCount ?? 0,
            files: Object.freeze([]),
            seeders: null,
            hasHdTag,
            hasSubtitleTag,
            tags: Object.freeze(tags),
            source: "javdb",
            providerId: "javdb",
            ...(options.detailUrl ? { src: options.detailUrl } : {}),
        }));
    }
    return Object.freeze([...results.values()]);
}

/** @param {unknown} html @param {readonly string[]} aliases @param {{ status?: number, finalUrl?: string, baseOrigin?: string, origin?: string }} [options] */
export function parseJavDbWebSearchMovie(html, aliases, options = {}) {
    const baseOrigin = options.baseOrigin || options.origin || "https://javdb.com";
    const doc = assertJavDbWebResponse(html, { ...options, baseOrigin });
    const normalizedTargets = new Set(aliases.map((a) => normalizeMovieCarNum(a)).filter(Boolean));
    const fc2Targets = new Set(aliases.map((a) => getFc2FallbackKeyword(a)).filter(Boolean));

    for (const link of doc.querySelectorAll('.movie-list .item a.box[href*="/v/"], .movie-list .item a[href*="/v/"]')) {
        const movieId = extractJavDbMovieId(link.getAttribute("href"), baseOrigin);
        if (!movieId) continue;
        const codeText = link.querySelector(".video-title strong, .uid")?.textContent?.trim() || "";
        const normalizedCode = normalizeMovieCarNum(codeText);
        if (!normalizedCode) continue;
        const fc2Code = getFc2FallbackKeyword(normalizedCode);
        if (normalizedTargets.has(normalizedCode) || (fc2Code && fc2Targets.has(fc2Code))) {
            return Object.freeze({
                movieId,
                carNum: normalizedCode,
                detailUrl: new URL(`/v/${encodeURIComponent(movieId)}`, baseOrigin).href,
            });
        }
    }
    return null;
}

/** @param {unknown} html @param {readonly string[]} aliases @param {{ status?: number, finalUrl?: string, baseOrigin?: string, origin?: string }} [options] */
export function parseJavDbWebSearchMovieId(html, aliases, options = {}) {
    return parseJavDbWebSearchMovie(html, aliases, options)?.movieId ?? null;
}

/** @param {any} response @param {string} baseOrigin */
export function isAcceptableWebHtmlResponse(response, baseOrigin) {
    if (!response || Number(response.status) === 451 || typeof response.data !== "string") return false;
    try {
        assertJavDbWebResponse(response.data, { status: response.status, finalUrl: response.finalUrl, baseOrigin });
        return true;
    } catch {
        return false;
    }
}

/**
 * Search a movie's JavDB webpage reference (`movieId`, `carNum`, `detailUrl`) via `/search?q=...&f=all`.
 * @param {{request: (options: Record<string, any>, scope?: any) => Promise<any>}} http
 * @param {(baseUrl: string) => { trustClass: string, hosts?: string[], expectedOrigin: string }} hostPolicy
 * @param {Record<string, unknown>} movieRef
 * @param {{scope?: any, baseUrl?: string, origin?: string, refreshCache?: boolean}} [options]
 */
export async function searchJavDbWebMovie(http, hostPolicy, movieRef, options = {}) {
    const baseOrigin = new URL(String(options.origin || options.baseUrl || movieRef.baseUrl || "https://javdb.com")).origin;
    const urlPolicy = hostPolicy(baseOrigin);
    const aliases = buildJavdbSearchAliases(movieRef.carNum);
    for (const alias of aliases) {
        const searchUrl = new URL("/search", baseOrigin);
        searchUrl.searchParams.set("q", alias);
        searchUrl.searchParams.set("f", "all");
        const searchResp = await http.request({
            providerId: "javdb-host",
            capability: "movie.search",
            method: "GET",
            url: searchUrl.href,
            responseType: "text",
            acceptableStatuses: [451],
            urlPolicy,
            ...(options.refreshCache ? { refreshCache: true } : {}),
            cacheAccept: (/** @type {any} */ res) => isAcceptableWebHtmlResponse(res, baseOrigin),
        }, options.scope);
        const matched = parseJavDbWebSearchMovie(searchResp.data, aliases, {
            status: searchResp.status,
            finalUrl: searchResp.finalUrl,
            baseOrigin,
        });
        if (matched) return matched;
    }
    return null;
}

/**
 * Create the JavDB webpage fallback magnet fetcher using the shared HTTP & URL policy boundary.
 * @param {{request: (options: Record<string, any>, scope?: any) => Promise<any>}} http
 * @param {(baseUrl: string) => { trustClass: string, hosts?: string[], expectedOrigin: string }} hostPolicy
 */
export function createJavDbWebMagnets(http, hostPolicy) {
    return Object.freeze({
        /** @param {Record<string, unknown>} movieRef @param {{scope?: any, baseUrl?: string, refreshCache?: boolean}} [options] */
        async fetchWebMagnets(movieRef, options = {}) {
            const baseOrigin = new URL(String(options.baseUrl || movieRef.baseUrl || "https://javdb.com")).origin;
            const urlPolicy = hostPolicy(baseOrigin);
            let movieId = String(movieRef.movieId || "").trim();

            if (!movieId) {
                const matched = await searchJavDbWebMovie(http, hostPolicy, movieRef, options);
                movieId = matched?.movieId || "";
            }

            if (!movieId) return Object.freeze([]);
            const detailUrl = new URL(`/v/${encodeURIComponent(movieId)}`, baseOrigin).href;
            const detailResp = await http.request({
                providerId: "javdb-host",
                capability: "movie.magnets",
                method: "GET",
                url: detailUrl,
                responseType: "text",
                acceptableStatuses: [451],
                urlPolicy,
                ...(options.refreshCache ? { refreshCache: true } : {}),
                cacheAccept: (/** @type {any} */ res) => isAcceptableWebHtmlResponse(res, baseOrigin),
            }, options.scope);
            return parseJavDbWebMagnets(detailResp.data, {
                status: detailResp.status,
                finalUrl: detailResp.finalUrl,
                baseOrigin,
                detailUrl,
            });
        },
    });
}
