// @ts-check

import { JhsError } from "../../core/jhs-error.js";
import { normalizeMovieCarNum } from "../../core/movie-identity.js";
import { assertJavDbWebResponse, parseJavDbWebMagnets } from "./web-magnets.js";

export { parseJavDbWebMagnets } from "./web-magnets.js";

const DEFAULT_WEB_DETAIL_TTL_MS = 30_000;
const DETAIL_CONTAINER_SELECTOR = ".video-detail, .video-meta-panel, .movie-panel-info, .column-video-info";

/** @param {unknown} value */
function cleanText(value) {
    return String(value ?? "").replace(/\s+/g, " ").trim();
}

/** @param {unknown} url */
function normalizeStaticImageUrl(url) {
    const raw = cleanText(url);
    return raw ? raw.replace(/https:\/\/[^/]+\/rhe951l4q/, "https://c0.jdbstatic.com") : "";
}

/** @param {unknown} rawUrl @param {string} origin */
function resolveAbsoluteHttpUrl(rawUrl, origin) {
    const raw = cleanText(rawUrl);
    if (!raw || raw.startsWith("#") || /^javascript:/i.test(raw)) return "";
    try {
        const resolved = new URL(raw, origin);
        if (!["http:", "https:"].includes(resolved.protocol)) return "";
        return normalizeStaticImageUrl(resolved.href);
    } catch {
        return "";
    }
}

/** @param {Element} block */
function readPanelLabel(block) {
    const labelNode = block.querySelector(":scope > strong, :scope > .label, strong, .label");
    return cleanText(labelNode?.textContent).replace(/\s*[:：]\s*$/u, "");
}

/** @param {Element} block */
function readPanelValueText(block) {
    const valueEl = block.querySelector(".value");
    if (valueEl) return cleanText(valueEl.textContent);
    const clone = /** @type {Element} */ (block.cloneNode(true));
    clone.querySelectorAll("strong, .label").forEach((node) => node.remove());
    return cleanText(clone.textContent).replace(/^[:：]\s*/u, "");
}

/** @param {Document | Element} doc @param {string} selector */
function queryDetailElement(doc, selector) {
    for (const el of doc.querySelectorAll(selector)) {
        if (!el.closest(".movie-list, .masonry, .item")) return el;
    }
    return null;
}

/** @param {Document} doc @param {Element[]} panelBlocks */
function extractDetailCarNum(doc, panelBlocks) {
    const copied = queryDetailElement(
        doc,
        'a[title="複製番號"][data-clipboard-text], a[data-clipboard-text][title*="番"], .movie-panel-info .first-block [data-clipboard-text]',
    )?.getAttribute("data-clipboard-text");
    if (copied) {
        const normalized = normalizeMovieCarNum(copied);
        if (normalized) return normalized;
    }
    for (const block of panelBlocks) {
        if (!/^(?:番號|番号|ID)$/iu.test(readPanelLabel(block))) continue;
        const candidate = block.querySelector("[data-clipboard-text]")?.getAttribute("data-clipboard-text")
            || readPanelValueText(block);
        const normalized = normalizeMovieCarNum(candidate);
        if (normalized) return normalized;
    }
    const fallback = queryDetailElement(doc, ".movie-panel-info .first-block .value, #video_id, .video-id, .video-title strong")?.textContent;
    return normalizeMovieCarNum(fallback);
}

/** @param {Document} doc @param {string | null} carNum */
function extractDetailTitles(doc, carNum) {
    const currentTitle = cleanText(queryDetailElement(doc, ".current-title")?.textContent);
    let title = currentTitle;
    if (!title) {
        const heading = queryDetailElement(
            doc,
            ".video-detail h2.title, .video-detail h1, .column-video-info h1, .column-video-info h2, h2.title, h1.title",
        );
        if (heading) {
            const rawHeading = cleanText(heading.textContent);
            if (carNum && rawHeading.toUpperCase().startsWith(carNum.toUpperCase())) {
                const stripped = cleanText(rawHeading.slice(carNum.length));
                title = stripped || rawHeading;
            } else {
                title = rawHeading;
            }
        }
    }
    const originalTitle = cleanText(queryDetailElement(doc, ".origin-title, .original-title")?.textContent) || title;
    return {
        title: title || originalTitle,
        originalTitle: originalTitle || title,
    };
}

/** @param {Element} block @returns {Array<{ id: string, name: string, gender: number | null }>} */
function extractDetailActors(block) {
    /** @type {Array<{ id: string, name: string, gender: number | null }>} */
    const actors = [];
    const seen = new Set();
    for (const link of block.querySelectorAll('a[href*="/actors/"]')) {
        const href = link.getAttribute("href") || "";
        const idMatch = href.match(/\/actors\/([^/?#]+)/u);
        const id = idMatch ? idMatch[1] : "";
        const name = cleanText(link.textContent);
        if (!id && !name) continue;
        const marker = link.nextElementSibling;
        let gender = /** @type {number | null} */ (null);
        if (link.matches(".actor-female") || marker?.matches(".female, .actor-female, .symbol.female") || /♀/.test(marker?.textContent || "")) {
            gender = 0;
        } else if (link.matches(".actor-male") || marker?.matches(".male, .actor-male, .symbol.male") || /♂/.test(marker?.textContent || "")) {
            gender = 1;
        }
        const dedupeKey = `${id}:${name}:${gender ?? "u"}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        actors.push(Object.freeze({ id, name, gender }));
    }
    return actors;
}

/** @param {Document} doc @param {string} origin @param {string | null} coverUrl */
function extractDetailImageUrls(doc, origin, coverUrl) {
    /** @type {string[]} */
    const urls = [];
    const seen = new Set();
    const pushUrl = (/** @type {unknown} */ raw) => {
        const resolved = resolveAbsoluteHttpUrl(raw, origin);
        if (!resolved || resolved === coverUrl || seen.has(resolved)) return;
        seen.add(resolved);
        urls.push(resolved);
    };
    const itemLinks = [...doc.querySelectorAll(".tile-images .tile-item[href], .preview-images a[href], .tile-images a[href]")]
        .filter((el) => !el.closest(".movie-list, .masonry"));
    for (const link of itemLinks) {
        pushUrl(link.getAttribute("href"));
    }
    if (!urls.length) {
        const imgs = [...doc.querySelectorAll(".tile-images img, .preview-images img, .video-preview-images img")]
            .filter((el) => !el.closest(".movie-list, .masonry"));
        for (const img of imgs) {
            pushUrl(img.getAttribute("data-src") || img.getAttribute("src"));
        }
    }
    return Object.freeze(urls);
}

/** @param {unknown} html @param {{ status?: number, finalUrl?: string, origin?: string, baseOrigin?: string }} [options] */
function assertJavDbWebDetailDocument(html, options = {}) {
    const doc = assertJavDbWebResponse(html, options);
    const hasContainer = Boolean(doc.querySelector(DETAIL_CONTAINER_SELECTOR));
    if (!hasContainer) {
        throw new JhsError("INVALID_RESPONSE", "JavDB 网页详情结构无效 (invalid detail markup)", { source: "javdb" });
    }
    const panelBlocks = [...doc.querySelectorAll(".panel-block")].filter((el) => !el.closest(".movie-list, .masonry"));
    const carNum = extractDetailCarNum(doc, panelBlocks);
    const { title, originalTitle } = extractDetailTitles(doc, carNum);
    if (!carNum && !title) {
        throw new JhsError("INVALID_RESPONSE", "JavDB 网页详情缺少番号与标题 (invalid detail metadata)", { source: "javdb" });
    }
    return { doc, panelBlocks, carNum, title, originalTitle };
}

/**
 * Parse a JavDB movie detail HTML document into the normalized MovieDetail contract.
 * @param {unknown} html
 * @param {{ movieId?: string, detailUrl?: string, origin?: string, baseOrigin?: string, status?: number, finalUrl?: string }} [options]
 */
export function parseJavDbWebDetail(html, options = {}) {
    const origin = resolveOrigin(options.origin || options.baseOrigin || options.detailUrl);
    const { doc, panelBlocks, carNum, title, originalTitle } = assertJavDbWebDetailDocument(html, { ...options, origin });
    const movieId = cleanText(options.movieId) || "";

    const coverEl = queryDetailElement(doc, ".column-video-cover img.video-cover, .column-video-cover img, .video-cover img, img.video-cover, .video-meta-panel .video-cover");
    const coverUrl = resolveAbsoluteHttpUrl(coverEl?.getAttribute("data-src") || coverEl?.getAttribute("src"), origin) || null;

    let primaryMaker = "";
    let fallbackPublisher = "";
    let series = "";
    let duration = /** @type {number | null} */ (null);
    let score = 0;
    let releaseDate = /** @type {string | null} */ (null);
    /** @type {string[]} */
    const tags = [];
    const seenTags = new Set();
    /** @type {Array<{ id: string, name: string, gender: number | null }>} */
    const actors = [];

    for (const block of panelBlocks) {
        const label = readPanelLabel(block);
        if (!label) continue;
        if (!releaseDate && /^(?:日期|發行日期|发行日期)$/iu.test(label)) {
            const rawDate = readPanelValueText(block);
            const matchedDate = rawDate.match(/\d{4}[-/]\d{1,2}[-/]\d{1,2}/)?.[0];
            releaseDate = matchedDate ? matchedDate.replaceAll("/", "-") : (rawDate || null);
        } else if (duration === null && /^(?:時長|时长)$/iu.test(label)) {
            const matchedDuration = readPanelValueText(block).match(/(\d+)/);
            const minutes = matchedDuration ? Number(matchedDuration[1]) : 0;
            duration = Number.isFinite(minutes) && minutes > 0 ? minutes : null;
        } else if (!score && /^(?:評分|评分)$/iu.test(label)) {
            const matchedScore = readPanelValueText(block).match(/(\d+(?:\.\d+)?)/);
            const parsedScore = matchedScore ? Number(matchedScore[1]) : 0;
            score = Number.isFinite(parsedScore) ? parsedScore : 0;
        } else if (!primaryMaker && /^(?:片商|製作商|制作商)$/iu.test(label)) {
            primaryMaker = readPanelValueText(block);
        } else if (!fallbackPublisher && /^(?:發行商|发行商|賣家|卖家)$/iu.test(label)) {
            fallbackPublisher = readPanelValueText(block);
        } else if (!series && /^系列$/iu.test(label)) {
            series = readPanelValueText(block);
        } else if (/^(?:類別|类别|標籤|标签)$/iu.test(label)) {
            const container = block.querySelector(".value") ?? block;
            const tagNodes = [...container.querySelectorAll("a, .tag")].filter((node) => !node.closest("strong, .label"));
            const candidates = tagNodes.length
                ? tagNodes.map((node) => cleanText(node.textContent))
                : readPanelValueText(block).split(/[,，、\n\r]+/u).map(cleanText);
            for (const tag of candidates) {
                if (!tag || seenTags.has(tag)) continue;
                seenTags.add(tag);
                tags.push(tag);
            }
        } else if (!actors.length && /^(?:演員|演员)$/iu.test(label)) {
            actors.push(...extractDetailActors(block));
        }
    }

    const imageUrls = extractDetailImageUrls(doc, origin, coverUrl);

    return Object.freeze({
        movieId,
        carNum,
        title,
        originalTitle,
        coverUrl,
        actors: Object.freeze(actors),
        duration,
        score,
        releaseDate,
        watchedCount: 0,
        imageUrls,
        providerId: "javdb",
        maker: primaryMaker || fallbackPublisher,
        series,
        tags: Object.freeze(tags),
    });
}

/** @param {unknown} candidate */
function resolveOrigin(candidate) {
    try {
        return new URL(String(candidate || "https://javdb.com")).origin;
    } catch {
        return "https://javdb.com";
    }
}

/** @param {any} response @param {{ origin: string, movieId: string, detailUrl: string }} context */
function isAcceptableWebDetailResponse(response, context) {
    if (!response || Number(response.status) === 451 || typeof response.data !== "string") return false;
    try {
        assertJavDbWebDetailDocument(response.data, {
            status: response.status,
            finalUrl: response.finalUrl,
            origin: context.origin,
        });
        return true;
    } catch {
        return false;
    }
}

/**
 * Create an adapter-scoped JavDB web detail page fetcher with (origin, movieId) in-flight coalescing
 * and short-lived TTL caching. Errors, login walls, HTTP 451, and malformed HTML are never cached.
 * @param {{request: (options: Record<string, any>, scope?: any) => Promise<any>}} http
 * @param {(baseUrl: string) => { trustClass: string, hosts?: string[], expectedOrigin: string }} hostPolicy
 * @param {{ ttlMs?: number }} [config]
 */
export function createJavDbWebDetail(http, hostPolicy, config = {}) {
    const ttlMs = Math.max(0, Number(config.ttlMs ?? DEFAULT_WEB_DETAIL_TTL_MS) || 0);
    /** @type {Map<string, Promise<Readonly<{ detail: any, magnets: readonly any[], detailUrl: string, origin: string }>>>} */
    const inFlight = new Map();
    /** @type {Map<string, { value: Readonly<{ detail: any, magnets: readonly any[], detailUrl: string, origin: string }>, expiresAt: number }>} */
    const ttlCache = new Map();

    /**
     * @param {Record<string, unknown>} movieRef
     * @param {{ scope?: any, baseUrl?: string, origin?: string, refreshCache?: boolean }} [options]
     */
    const fetchJavDbWebDetailPage = async (movieRef, options = {}) => {
        const movieId = cleanText(movieRef?.movieId);
        if (!movieId) throw new TypeError("JavDB movie id is required");
        const origin = resolveOrigin(options.origin || options.baseUrl || movieRef?.baseUrl || "https://javdb.com");
        const detailUrl = new URL(`/v/${encodeURIComponent(movieId)}`, origin).href;
        const cacheKey = `${origin}::${movieId}`;
        const refreshCache = Boolean(options.refreshCache);

        if (!refreshCache && ttlMs > 0) {
            const cached = ttlCache.get(cacheKey);
            if (cached) {
                if (Date.now() < cached.expiresAt) return cached.value;
                ttlCache.delete(cacheKey);
            }
        }

        if (!refreshCache) {
            const existing = inFlight.get(cacheKey);
            if (existing) return existing;
        }

        const pending = (async () => {
            const response = await http.request({
                providerId: "javdb-host",
                capability: "movie.detail",
                method: "GET",
                url: detailUrl,
                responseType: "text",
                acceptableStatuses: [451],
                urlPolicy: hostPolicy(origin),
                ...(refreshCache ? { refreshCache: true } : {}),
                cacheAccept: (/** @type {any} */ res) => isAcceptableWebDetailResponse(res, { origin, movieId, detailUrl }),
            }, options.scope);

            const parseMeta = {
                movieId,
                detailUrl,
                origin,
                status: response?.status,
                finalUrl: response?.finalUrl,
            };
            const detail = parseJavDbWebDetail(response?.data, parseMeta);
            const magnets = parseJavDbWebMagnets(response?.data, parseMeta);
            const result = Object.freeze({ detail, magnets, detailUrl, origin });

            if (ttlMs > 0) {
                ttlCache.set(cacheKey, { value: result, expiresAt: Date.now() + ttlMs });
            }
            return result;
        })().finally(() => {
            if (inFlight.get(cacheKey) === pending) {
                inFlight.delete(cacheKey);
            }
        });

        inFlight.set(cacheKey, pending);
        return pending;
    };

    return Object.freeze({ fetchJavDbWebDetailPage });
}
