// @ts-check

import { defineIntegration } from "../../contracts/manifests.js";
import { SERVICE } from "../../contracts/tokens.js";
import { JhsError } from "../../core/jhs-error.js";
import {
    magnetTitleMatchesKeyword,
    normalizeMagnetKey,
    parseMagnetResource,
    parseMagnetSizeBytes,
    parseMagnetTimestamp,
    resolveMagnetSearchQuery,
} from "../../core/magnet-model.js";

const BTSOW_CACHE_TTL_MS = 30 * 60 * 1000;
const U3C3_TOKEN_TTL_MS = 10 * 60 * 1000;
const OMAGNET_DETAIL_CONCURRENCY = 3;

const SOURCES = Object.freeze([
    Object.freeze({ id: "u9a9", name: "U9A9", type: "网页来源", domain: "u9a9.com", baseUrl: "https://u9a9.com", priority: 20, enabled: true, searchPath: (/** @type {string} */ keyword) => `/?type=2&search=${encodeURIComponent(keyword)}` }),
    Object.freeze({ id: "u3c3", name: "U3C3", type: "网页来源", domain: "u3c3.com", baseUrl: "https://u3c3.com", priority: 30, enabled: true, searchPath: (/** @type {string} */ keyword, /** @type {string} */ token = "a8lr16lo") => `/?search2=${encodeURIComponent(token)}&search=${encodeURIComponent(keyword)}` }),
    Object.freeze({ id: "sukebei", name: "Sukebei", type: "网页来源", domain: "sukebei.nyaa.si", baseUrl: "https://sukebei.nyaa.si", priority: 40, enabled: true, searchPath: (/** @type {string} */ keyword) => `/?f=0&c=0_0&q=${encodeURIComponent(keyword)}` }),
    Object.freeze({ id: "sokitty", name: "SoKitty", type: "网页来源", domain: "w1.sokitty.me", baseUrl: "https://w1.sokitty.me", priority: 45, enabled: true, searchPath: (/** @type {string} */ keyword) => `/search?key=${encodeURIComponent(keyword)}` }),
    Object.freeze({ id: "btsow", name: "BTSOW", type: "网页来源", domain: "so2.btsow.top", baseUrl: "https://so2.btsow.top", priority: 50, enabled: false, searchPath: (/** @type {string} */ keyword) => `/search?key=${encodeURIComponent(keyword)}` }),
    Object.freeze({ id: "omagnet", name: "ØMagnet", type: "网页来源", domain: "xn--mag-zna.net", baseUrl: "https://xn--mag-zna.net", priority: 60, enabled: false, slow: true, searchPath: (/** @type {string} */ keyword) => `/search?q=${encodeURIComponent(keyword)}` }),
]);

/** @param {unknown} value @returns {number | null} */
function parseOptionalInt(value) {
    if (value === null || value === undefined || typeof value === "boolean") return null;
    const text = String(value).trim();
    if (!text) return null;
    const num = Number(text);
    return Number.isSafeInteger(num) && num >= 0 ? num : null;
}

/** @param {unknown} rawUrl @param {string} baseOrigin @returns {string} */
function resolveHttpUrl(rawUrl, baseOrigin) {
    const raw = String(rawUrl || "").trim();
    if (!raw || !baseOrigin) return "";
    try {
        const url = new URL(raw, baseOrigin);
        return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
    } catch {
        return "";
    }
}

/** @param {unknown} html @param {string} source @returns {Document} */
function parseHtmlAssertNotBlocked(html, source) {
    if (typeof html !== "string") throw new JhsError("INVALID_RESPONSE", "磁力来源响应不是 HTML", { source });
    const doc = new DOMParser().parseFromString(html, "text/html");
    const text = `${doc.title} ${doc.body?.textContent || ""}`;
    if (/Just a moment|cf-chl-|Cloudflare/i.test(text)) throw new JhsError("CF_BLOCKED", "磁力来源被 Cloudflare 拦截", { source });
    return doc;
}

/** @param {unknown} value @param {string} source */
function normalizeMagnet(value, source) {
    const item = /** @type {any} */ (value);
    const rawResource = String(item?.magnet || "").trim();
    if (!rawResource) return null;
    const parsed = parseMagnetResource(rawResource);
    if (!parsed && !rawResource.startsWith("magnet:")) return null;
    const size = String(item?.size || "").trim();
    const date = String(item?.date || "").trim();
    const fileCount = parseOptionalInt(item?.fileCount);
    const files = Array.isArray(item?.files) ? Object.freeze(item.files.map((/** @type {unknown} */ f) => String(f || "").trim()).filter(Boolean)) : Object.freeze([]);
    const seeders = parseOptionalInt(item?.seeders);
    const leechers = parseOptionalInt(item?.leechers);
    const key = normalizeMagnetKey(rawResource) || parsed?.key || rawResource;
    return Object.freeze({
        title: String(item?.title || parsed?.name || ""),
        magnet: rawResource,
        key,
        protocol: parsed?.protocol ?? "magnet",
        infoHash: parsed?.hash ?? null,
        size,
        sizeBytes: parseMagnetSizeBytes(size) ?? parsed?.sizeBytes ?? null,
        date,
        timestamp: parseMagnetTimestamp(date),
        seeders,
        leechers,
        source,
        ...(item?.src ? { src: String(item.src) } : {}),
        ...(fileCount !== null ? { fileCount } : {}),
        files,
    });
}

/** @param {string} html */
export function extractU3c3SearchToken(html) {
    const doc = parseHtmlAssertNotBlocked(html, "u3c3");
    const scriptText = [...doc.querySelectorAll("script")].map((s) => s.textContent || "").join("\n") || html;
    const fnMatch = scriptText.match(/function\s+search21\s*\([^)]*\)\s*\{([\s\S]{0,4000}?)\}/);
    const fnBody = fnMatch ? fnMatch[1] : "";
    const tokenMatch = (fnBody ? fnBody.match(/(?:var|let|const)\s+[A-Za-z_$][\w$]*\s*=\s*["']([A-Za-z0-9_-]{4,64})["']/) : null)
        || (fnBody ? fnBody.match(/(?:[?&]|["'\s;]|^)search2=([A-Za-z0-9_-]{4,64})(?=[&"'\s;]|$)/) : null)
        || doc.querySelector('input[name="search2"]')?.getAttribute("value");
    const token = typeof tokenMatch === "string" ? tokenMatch.trim() : tokenMatch?.[1]?.trim() || "";
    if (!token) throw new JhsError("PARSE_ERROR", "U3C3 首页未能提取动态 search2 token", { source: "u3c3" });
    return token;
}

/** @param {string} html @param {string} keyword @param {string} source @param {string} [baseOrigin] */
export function parseTorrentSource(html, keyword, source, baseOrigin = "") {
    const document = parseHtmlAssertNotBlocked(html, source);
    const origin = baseOrigin || (source === "u3c3" ? "https://u3c3.com" : source === "sukebei" ? "https://sukebei.nyaa.si" : "https://u9a9.com");
    const typedRows = source === "u3c3"
        ? [...document.querySelectorAll("table.torrent-list tbody tr.default, table.torrent-list tbody tr.success")]
        : [];
    const rows = typedRows.length ? typedRows : [...document.querySelectorAll("table.torrent-list tbody tr, .torrent-list tbody tr")];
    if (!rows.length && !document.querySelector("table.torrent-list, .torrent-list")) {
        const recognizedEmpty = /no results|没有找到|无结果|0\s*(?:results|条结果)/i.test(document.body?.textContent || "");
        if (!recognizedEmpty) {
            throw new JhsError("INVALID_RESPONSE", "磁力来源返回的不是有效搜索结果页", { source });
        }
    }

    return Object.freeze(rows.flatMap((row) => {
        if (row.textContent?.includes("置顶")) return [];
        const titleNode = source === "sukebei"
            ? [...row.querySelectorAll("td:nth-child(2) a")].find((link) => {
                if (link.classList.contains("comments")) return false;
                try {
                    const url = new URL(link.getAttribute("href") || "", origin);
                    return /^\/view\/\d+\/?$/.test(url.pathname) && !url.hash;
                } catch { return false; }
            })
            : row.querySelector("td:nth-child(2) a");
        const title = titleNode?.getAttribute("title")?.trim() || titleNode?.textContent?.trim() || "";
        if (!title || !magnetTitleMatchesKeyword(title, keyword)) return [];
        const src = resolveHttpUrl(titleNode?.getAttribute("href"), origin);
        const result = normalizeMagnet({
            title,
            magnet: row.querySelector('td:nth-child(3) a[href^="magnet:"]')?.getAttribute("href"),
            size: row.querySelector("td:nth-child(4)")?.textContent?.trim(),
            date: row.querySelector("td:nth-child(5)")?.textContent?.trim(),
            seeders: row.querySelector("td:nth-child(6)")?.textContent?.trim(),
            leechers: row.querySelector("td:nth-child(7)")?.textContent?.trim(),
            src,
        }, source);
        return result ? [result] : [];
    }));
}

/** @param {unknown} payload */
export function parseBtsowSource(payload) {
    let value = payload;
    if (typeof value === "string") {
        try { value = JSON.parse(value); }
        catch (cause) { throw new JhsError("INVALID_RESPONSE", "BTSOW 返回了无效 JSON", { source: "btsow", cause }); }
    }
    const items = /** @type {any} */ (value)?.data;
    if (!Array.isArray(items)) throw new JhsError("INVALID_RESPONSE", "BTSOW 响应缺少结果数组", { source: "btsow" });
    return Object.freeze(items.flatMap((/** @type {any} */ item) => {
        const timestamp = Number(item.lastUpdateTime), date = Number.isFinite(timestamp) ? new Date(1000 * timestamp).toISOString().slice(0, 10) : "";
        const result = normalizeMagnet({ title: item.name, magnet: `magnet:?xt=urn:btih:${item.hash}`, size: `${(Number(item.size) / 1073741824).toFixed(2)} GB`, date }, "btsow");
        return result ? [result] : [];
    }));
}

/** Read the current BTSOW search page; unrelated landing pages are failures. */
export function parseBtsowHtml(/** @type {string} */ html) {
    const document = parseHtmlAssertNotBlocked(html, "btsow");
    const app = document.querySelector("#app");
    if (!app?.querySelector("h4")?.textContent?.includes("磁力搜索结果") || !document.querySelector('form[action="/search"] input[name="key"]')) {
        throw new JhsError("INVALID_RESPONSE", "BTSOW 返回的不是搜索结果页", { source: "btsow" });
    }
    /** @type {Map<string, NonNullable<ReturnType<typeof normalizeMagnet>>>} */
    const results = new Map();
    for (const link of app.querySelectorAll('a[href*="/hash/"]')) {
        let hash;
        try { hash = new URL(link.getAttribute("href") || "", "https://so2.btsow.top").pathname.match(/^\/hash\/([a-f\d]{40}|[a-z2-7]{32})\/?$/i)?.[1]; }
        catch { continue; }
        const title = link.getAttribute("title")?.trim() || link.textContent?.trim();
        if (!hash || !title) continue;
        const text = link.closest(".card2")?.textContent || "";
        const result = normalizeMagnet({
            title,
            magnet: `magnet:?xt=urn:btih:${hash.toUpperCase()}`,
            size: text.match(/\b\d+(?:\.\d+)?\s*(?:[KMGT]i?B|bytes)\b/i)?.[0],
            date: text.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0],
        }, "btsow");
        if (result && !results.has(hash.toUpperCase())) results.set(hash.toUpperCase(), result);
    }
    if (!results.size && app.querySelector(".card2")) throw new JhsError("INVALID_RESPONSE", "BTSOW 结果无法解析", { source: "btsow" });
    return Object.freeze([...results.values()]);
}

/** @param {string} html @param {string} keyword @param {string} [baseOrigin] */
export function parseSokittyHtml(html, keyword, baseOrigin = "https://w1.sokitty.me") {
    const doc = parseHtmlAssertNotBlocked(html, "sokitty");
    const panels = [...doc.querySelectorAll(".panel.search-panel")];
    if (!panels.length) {
        const isSearchPage = Boolean(doc.querySelector('form[action*="/search"] input[name="key"], input[name="key"]'))
            || /没有找到|无结果|no results|0\s*条结果|搜索结果|sokitty/i.test(`${doc.title} ${doc.body?.textContent || ""}`);
        if (!isSearchPage) throw new JhsError("INVALID_RESPONSE", "SoKitty 返回的不是有效搜索结果页", { source: "sokitty" });
        return Object.freeze([]);
    }

    let validRowSeen = false;
    /** @type {NonNullable<ReturnType<typeof normalizeMagnet>>[]} */
    const results = [];
    for (const panel of panels) {
        const link = panel.querySelector("h3.panel-title > a.list-title, .panel-title a.list-title");
        if (!link) continue;
        let url;
        try { url = new URL(link.getAttribute("href") || "", baseOrigin); } catch { continue; }
        const hash = url.pathname.match(/\/bt\/([a-f\d]{40}|[a-z2-7]{32})(?:[/?#.]|$)/i)?.[1];
        const title = link.getAttribute("title")?.trim() || link.textContent?.replace(/\s+/g, " ").trim() || "";
        if (!hash || !title) continue;
        validRowSeen = true;
        if (!magnetTitleMatchesKeyword(title, keyword)) continue;

        const infoTexts = [...panel.querySelectorAll(".panel-footer .info-item")].map((node) => node.textContent?.trim() || "");
        const fallbackFooter = panel.querySelector(".panel-footer")?.textContent || "";
        const combined = [...infoTexts, fallbackFooter].join(" ");
        const size = combined.match(/\b\d+(?:\.\d+)?\s*(?:[KMGTPE]i?B|bytes?)\b/i)?.[0] || "";
        const date = combined.match(/\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b/)?.[0] || "";
        const item = normalizeMagnet({
            title,
            magnet: `magnet:?xt=urn:btih:${hash.toUpperCase()}`,
            size,
            date,
            src: url.href,
        }, "sokitty");
        if (item) results.push(item);
    }
    if (!validRowSeen) throw new JhsError("INVALID_RESPONSE", "SoKitty 结果结构无法解析", { source: "sokitty" });
    return Object.freeze(results);
}

/** @param {string} html @param {string} keyword @param {string} [baseOrigin] */
export function parseOmagnetSearchHtml(html, keyword, baseOrigin = "https://xn--mag-zna.net") {
    const doc = parseHtmlAssertNotBlocked(html, "omagnet");
    const links = [...doc.querySelectorAll('td.result-title a[href^="/!"], td.result-title a[href]')];
    if (!links.length) {
        const recognized = Boolean(doc.querySelector('input[name="q"], form[action*="/search"]'))
            || /no results|没有找到|not found|0 results/i.test(`${doc.title} ${doc.body?.textContent || ""}`);
        if (!recognized) throw new JhsError("INVALID_RESPONSE", "ØMagnet 返回的不是有效搜索结果页", { source: "omagnet" });
        return Object.freeze([]);
    }
    /** @type {{ title: string, detailUrl: string, size: string, date: string }[]} */
    const candidates = [];
    for (const link of links) {
        let detailUrl;
        try { detailUrl = new URL(link.getAttribute("href") || "", baseOrigin); } catch { continue; }
        if (detailUrl.origin !== new URL(baseOrigin).origin || !detailUrl.pathname.startsWith("/!")) continue;
        const title = link.getAttribute("title")?.trim() || link.textContent?.replace(/\s+/g, " ").trim() || "";
        if (!title || !magnetTitleMatchesKeyword(title, keyword)) continue;
        const row = link.closest("tr") ?? link.parentElement?.parentElement;
        const metaTexts = row ? [...row.querySelectorAll(".result-meta > div")].map((div) => div.textContent?.trim() || "") : [];
        const metaCombined = metaTexts.join(" ");
        const size = metaCombined.match(/\b\d+(?:\.\d+)?\s*(?:[KMGTPE]i?B|bytes?)\b/i)?.[0] || "";
        const date = metaCombined.match(/\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b/)?.[0] || "";
        candidates.push({ title, detailUrl: detailUrl.href, size, date });
    }
    return Object.freeze(candidates);
}

/** @param {string} html */
export function parseOmagnetDetailHtml(html) {
    const doc = parseHtmlAssertNotBlocked(html, "omagnet");
    const inputVal = doc.querySelector("#input-magnet")?.getAttribute("value") || /** @type {HTMLInputElement | null} */ (doc.querySelector("#input-magnet"))?.value || "";
    const linkVal = doc.querySelector('a[href^="magnet:"]')?.getAttribute("href") || "";
    const magnet = (inputVal || linkVal).trim();
    if (!magnet.startsWith("magnet:")) {
        throw new JhsError("INVALID_RESPONSE", "ØMagnet 详情页缺少磁力链接", { source: "omagnet" });
    }
    const headerText = doc.querySelector("table.table-hover.file-list thead th:first-child")?.textContent || "";
    const fileMatch = headerText.match(/Files\s*\((\d+)\)/i);
    const fileCount = fileMatch ? Number(fileMatch[1]) : null;
    const files = [...doc.querySelectorAll("table.table-hover.file-list tbody tr td:first-child")]
        .map((td) => td.textContent?.replace(/\s+/g, " ").trim() || "")
        .filter(Boolean);
    return Object.freeze({ magnet, fileCount, files: Object.freeze(files) });
}

/** @param {any} value @param {unknown} path */
function readJsonPath(value, path) {
    return String(path || "").split(".").filter(Boolean).reduce((current, key) => current?.[key], value);
}

/** @param {Record<string, any>} config @param {unknown} payload @param {string} sourceId */
export function parseCustomSourceResponse(config, payload, sourceId) {
    const parserType = config?.parserType;
    if (!["torrent-table", "magnet-links", "json"].includes(parserType)) {
        throw new JhsError("UNSUPPORTED", `不支持的自定义源解析类型：${String(parserType || "")}`, { source: `custom:${sourceId}` });
    }
    if (parserType === "json") {
        let parsed = payload;
        if (typeof parsed === "string") {
            try { parsed = JSON.parse(parsed); }
            catch (cause) { throw new JhsError("INVALID_RESPONSE", "自定义 JSON 来源返回了无效 JSON", { source: `custom:${sourceId}`, cause }); }
        }
        const rows = readJsonPath(parsed, config.resultsPath);
        if (!Array.isArray(rows)) throw new JhsError("INVALID_RESPONSE", "自定义 JSON 来源缺少结果数组", { source: `custom:${sourceId}` });
        return Object.freeze(rows.flatMap((/** @type {any} */ item) => {
            const magnet = config.magnetPath ? readJsonPath(item, config.magnetPath) : `magnet:?xt=urn:btih:${readJsonPath(item, config.hashPath)}`;
            const result = normalizeMagnet({
                title: readJsonPath(item, config.titlePath),
                magnet,
                size: readJsonPath(item, config.sizePath),
                date: readJsonPath(item, config.datePath),
                seeders: readJsonPath(item, config.seedersPath),
            }, `custom:${sourceId}`);
            return result ? [result] : [];
        }));
    }
    const doc = parseHtmlAssertNotBlocked(payload, `custom:${sourceId}`);
    if (parserType === "magnet-links") {
        const links = [...doc.querySelectorAll('a[href^="magnet:"], a[href^="ed2k://"]')];
        return Object.freeze(links.flatMap((link) => {
            const result = normalizeMagnet({
                title: link.getAttribute("title")?.trim() || link.textContent?.trim() || "",
                magnet: link.getAttribute("href"),
            }, `custom:${sourceId}`);
            return result ? [result] : [];
        }));
    }
    const rows = [...doc.querySelectorAll(String(config.rowSelector || ""))];
    return Object.freeze(rows.flatMap((row) => {
        const magnetNode = row.querySelector(String(config.magnetSelector || ""));
        const magnet = magnetNode?.getAttribute("href") || magnetNode?.getAttribute("data-magnet") || magnetNode?.getAttribute("data-clipboard-text") || "";
        const result = normalizeMagnet({
            title: config.titleSelector ? row.querySelector(config.titleSelector)?.textContent?.trim() : "",
            magnet,
            size: config.sizeSelector ? row.querySelector(config.sizeSelector)?.textContent?.trim() : "",
            date: config.dateSelector ? row.querySelector(config.dateSelector)?.textContent?.trim() : "",
            seeders: config.seedersSelector ? row.querySelector(config.seedersSelector)?.textContent?.trim() : undefined,
            leechers: config.leechersSelector ? row.querySelector(config.leechersSelector)?.textContent?.trim() : undefined,
        }, `custom:${sourceId}`);
        return result ? [result] : [];
    }));
}

/** Replace only the retired built-in origin; preserve user-selected mirrors. */
function sourceOrigin(/** @type {{id: string, baseUrl: string}} */ source, /** @type {string | undefined} */ baseUrl) {
    const origin = new URL(baseUrl || source.baseUrl).origin;
    return source.id === "btsow" && origin === "https://btsow.lol" ? source.baseUrl : origin;
}

/** @param {{id: string, domain: string}} source @param {string} origin */
function buildSourceUrlPolicy(source, origin) {
    const overridden = new URL(origin).hostname !== source.domain;
    return overridden
        ? { trustClass: "custom-public", expectedOrigin: origin }
        : { trustClass: "builtin-public", hosts: [source.domain], expectedOrigin: origin };
}

/** @param {string} rawUrl @param {string} sourceId */
function buildCustomUrlPolicy(rawUrl, sourceId) {
    let url;
    try { url = new URL(rawUrl); }
    catch (cause) { throw new JhsError("INVALID_URL", "自定义来源地址无效", { source: sourceId, cause }); }
    return { url, urlPolicy: { trustClass: "custom-public", expectedOrigin: url.origin } };
}

/** @template T,R @param {readonly T[]} items @param {number} concurrency @param {(item: T, index: number) => Promise<R>} mapper @returns {Promise<PromiseSettledResult<R>[]>} */
async function settleBounded(items, concurrency, mapper) {
    /** @type {PromiseSettledResult<R>[]} */
    const settled = new Array(items.length);
    let cursor = 0;
    const workers = Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, async () => {
        while (cursor < items.length) {
            const idx = cursor++;
            try {
                settled[idx] = { status: "fulfilled", value: await mapper(items[idx], idx) };
            } catch (reason) {
                settled[idx] = { status: "rejected", reason };
            }
        }
    });
    await Promise.all(workers);
    return settled;
}

/** @param {unknown} result @returns {number} */
function countItems(result) {
    if (Array.isArray(result)) return result.length;
    if (result && typeof result === "object" && Array.isArray(/** @type {any} */ (result).items)) {
        return /** @type {any} */ (result).items.length;
    }
    return 0;
}

/** @param {{request: (options: Record<string, any>, scope?: any) => Promise<any>}} http */
export function createTorrentSourcesAdapter(http) {
    const find = (/** @type {string} */ id) => SOURCES.find((source) => source.id === id);
    /** @type {Map<string, { token: string, expiresAt: number }>} */
    const u3c3TokenCache = new Map();

    /** @param {typeof SOURCES[number]} source @param {string} origin @param {{scope?: any, refreshCache?: boolean}} options */
    async function resolveU3c3Token(source, origin, options) {
        const now = Date.now();
        if (!options.refreshCache) {
            const cached = u3c3TokenCache.get(origin);
            if (cached && cached.expiresAt > now) return { token: cached.token, fromCache: true };
        }
        const urlPolicy = buildSourceUrlPolicy(source, origin);
        const homeResp = await http.request({
            capability: "magnet.search", providerId: "magnet:u3c3", method: "GET", url: `${origin}/`,
            responseType: "text", urlPolicy, cacheScope: "none",
        }, options.scope);
        const token = extractU3c3SearchToken(homeResp.data);
        u3c3TokenCache.set(origin, { token, expiresAt: now + U3C3_TOKEN_TTL_MS });
        return { token, fromCache: false };
    }

    /** @param {(data: any) => unknown} validator */
    const buildCacheAccept = (validator) => (/** @type {any} */ res) => {
        try {
            validator(res?.data);
            return true;
        } catch {
            return false;
        }
    };

    /** @param {typeof SOURCES[number]} source @param {string} keyword @param {string} origin @param {{scope?: any, refreshCache?: boolean}} options @param {{status?: number}} [meta] */
    async function searchSingleKeyword(source, keyword, origin, options, meta = {}) {
        const urlPolicy = buildSourceUrlPolicy(source, origin);

        if (source.id === "u3c3") {
            let { token, fromCache } = await resolveU3c3Token(source, origin, options);
            const validateU3c3SearchHtml = (/** @type {string} */ html) => {
                const doc = parseHtmlAssertNotBlocked(html, "u3c3");
                const hasList = Boolean(doc.querySelector("table.torrent-list, .torrent-list"));
                const hasEmptyMarker = /没有找到|无结果|no results/i.test(doc.body?.textContent || "");
                if (!hasList && !hasEmptyMarker) {
                    throw new JhsError("INVALID_RESPONSE", "U3C3 未返回搜索结果列表", { source: "u3c3" });
                }
                return parseTorrentSource(html, keyword, "u3c3", origin);
            };
            const runQuery = async (/** @type {string} */ tok) => {
                const url = `${origin}${source.searchPath(keyword, tok)}`;
                const response = await http.request({
                    capability: "magnet.search", providerId: "magnet:u3c3", method: "GET", url,
                    responseType: "text", urlPolicy, ...(options.refreshCache ? { refreshCache: true } : {}),
                    cacheAccept: buildCacheAccept(validateU3c3SearchHtml),
                }, options.scope);
                meta.status = Number(response.status) || 200;
                const doc = parseHtmlAssertNotBlocked(response.data, "u3c3");
                const hasList = Boolean(doc.querySelector("table.torrent-list, .torrent-list"));
                const hasEmptyMarker = /没有找到|无结果|no results/i.test(doc.body?.textContent || "");
                return { html: response.data, stale: !hasList && !hasEmptyMarker };
            };
            let queryResult = await runQuery(token);
            if (queryResult.stale && fromCache) {
                u3c3TokenCache.delete(origin);
                ({ token } = await resolveU3c3Token(source, origin, { ...options, refreshCache: true }));
                queryResult = await runQuery(token);
            }
            if (queryResult.stale) throw new JhsError("INVALID_RESPONSE", "U3C3 未返回搜索结果列表", { source: "u3c3" });
            return parseTorrentSource(queryResult.html, keyword, "u3c3", origin);
        }

        if (source.id === "omagnet") {
            const url = `${origin}${source.searchPath(keyword)}`;
            const searchResp = await http.request({
                capability: "magnet.search", providerId: "magnet:omagnet", method: "GET", url,
                responseType: "text", urlPolicy, ...(options.refreshCache ? { refreshCache: true } : {}),
                cacheAccept: buildCacheAccept((html) => parseOmagnetSearchHtml(html, keyword, origin)),
            }, options.scope);
            meta.status = Number(searchResp.status) || 200;
            const candidates = parseOmagnetSearchHtml(searchResp.data, keyword, origin);
            if (!candidates.length) return Object.freeze([]);

            const settled = await settleBounded(candidates, OMAGNET_DETAIL_CONCURRENCY, async (candidate) => {
                const detailResp = await http.request({
                    capability: "magnet.search", providerId: "magnet:omagnet", method: "GET", url: candidate.detailUrl,
                    responseType: "text", urlPolicy, ...(options.refreshCache ? { refreshCache: true } : {}),
                    cacheAccept: buildCacheAccept(parseOmagnetDetailHtml),
                }, options.scope);
                const detail = parseOmagnetDetailHtml(detailResp.data);
                return normalizeMagnet({
                    title: candidate.title,
                    magnet: detail.magnet,
                    size: candidate.size,
                    date: candidate.date,
                    fileCount: detail.fileCount,
                    files: detail.files,
                    src: candidate.detailUrl,
                }, "omagnet");
            });

            /** @type {NonNullable<ReturnType<typeof normalizeMagnet>>[]} */
            const items = [];
            let failedCount = 0;
            /** @type {unknown} */
            let firstError = null;
            for (const outcome of settled) {
                if (outcome.status === "fulfilled" && outcome.value) items.push(outcome.value);
                else {
                    failedCount += 1;
                    if (!firstError && outcome.status === "rejected") firstError = outcome.reason;
                }
            }
            if (!items.length && failedCount > 0) {
                throw firstError instanceof Error ? firstError : new JhsError("OPERATION_FAILED", "ØMagnet 详情页拉取失败", { source: "omagnet" });
            }
            if (failedCount > 0) {
                return Object.freeze({
                    items: Object.freeze(items),
                    partial: true,
                    warning: `ØMagnet 有 ${failedCount}/${candidates.length} 条详情页获取失败，已返回部分结果`,
                });
            }
            return Object.freeze(items);
        }

        const url = `${origin}${source.searchPath(keyword)}`;
        const isBtsow = source.id === "btsow";
        const parseBuiltIn = (/** @type {string} */ html) => {
            if (isBtsow) return parseBtsowHtml(html);
            if (source.id === "sokitty") return parseSokittyHtml(html, keyword, origin);
            return parseTorrentSource(html, keyword, source.id, origin);
        };
        const response = await http.request({
            capability: "magnet.search", providerId: `magnet:${source.id}`, method: "GET", url,
            responseType: "text", urlPolicy,
            ...(options.refreshCache ? { refreshCache: true } : {}),
            ...(isBtsow ? { cacheScope: "public", ttlMs: BTSOW_CACHE_TTL_MS } : {}),
            cacheAccept: buildCacheAccept(parseBuiltIn),
        }, options.scope);
        meta.status = Number(response.status) || 200;

        return parseBuiltIn(response.data);
    }

    /** @param {Record<string, any>} config @param {string} keyword @param {{scope?: any, refreshCache?: boolean}} [options] @param {{status?: number}} [meta] */
    async function runCustomSearch(config, keyword, options = {}, meta = {}) {
        const sourceId = String(config?.id || "custom").trim() || "custom";
        const rawUrl = String(config?.searchUrlTemplate || "").replaceAll("{keyword}", encodeURIComponent(keyword));
        const { url, urlPolicy } = buildCustomUrlPolicy(rawUrl, `custom:${sourceId}`);
        const response = await http.request({
            capability: "magnet.search",
            providerId: `magnet:custom:${sourceId}`,
            method: "GET",
            url: url.href,
            responseType: config?.parserType === "json" ? "json" : "text",
            urlPolicy,
            ...(options.refreshCache ? { refreshCache: true } : {}),
            cacheAccept: buildCacheAccept((payload) => parseCustomSourceResponse(config, payload, sourceId)),
        }, options.scope);
        meta.status = Number(response.status) || 200;
        return parseCustomSourceResponse(config, response.data, sourceId);
    }

    return Object.freeze({
        contracts: ["Magnet", "MagnetSource"],
        getSources: () => Object.freeze(SOURCES.map((source) => Object.freeze({
            id: source.id,
            name: source.name,
            type: source.type,
            domain: source.domain,
            baseUrl: source.baseUrl,
            priority: source.priority,
            enabled: source.enabled,
            ...("slow" in source && source.slow ? { slow: true } : {}),
        }))),
        /** @param {string} sourceId @param {string} keyword @param {{baseUrl?: string, scope?: any, refreshCache?: boolean}} [options] */
        targetUrl(sourceId, keyword, options = {}) {
            const source = find(sourceId);
            if (!source) throw new JhsError("UNSUPPORTED", `未知磁力来源：${sourceId}`, { source: "torrent-sources" });
            const origin = sourceOrigin(source, options.baseUrl);
            const { primary, isFc2 } = resolveMagnetSearchQuery(keyword);
            const effectiveKeyword = isFc2 ? primary : String(keyword ?? "");
            if (source.id === "u3c3") {
                const cachedToken = u3c3TokenCache.get(origin)?.token;
                return `${origin}${source.searchPath(effectiveKeyword, cachedToken)}`;
            }
            return `${origin}${source.searchPath(effectiveKeyword)}`;
        },
        /** @param {string} sourceId @param {string} keyword @param {{baseUrl?: string, scope?: any, refreshCache?: boolean}} [options] */
        async search(sourceId, keyword, options = {}) {
            const source = find(sourceId);
            if (!source) throw new JhsError("UNSUPPORTED", `未知磁力来源：${sourceId}`, { source: "torrent-sources" });
            const origin = sourceOrigin(source, options.baseUrl);
            const { primary, fallback, isFc2 } = resolveMagnetSearchQuery(keyword);
            const primaryQuery = isFc2 ? primary : String(keyword ?? "");
            const firstResult = await searchSingleKeyword(source, primaryQuery, origin, options);
            if (isFc2 && fallback && countItems(firstResult) === 0) {
                return searchSingleKeyword(source, fallback, origin, options);
            }
            return firstResult;
        },
        /** @param {Record<string, any>} config @param {string} keyword @param {{scope?: any, refreshCache?: boolean}} [options] */
        async searchCustomSource(config, keyword, options = {}) {
            return runCustomSearch(config, keyword, options);
        },
        /** @param {string | { sourceId?: string, id?: string, baseUrl?: string, parserType?: string, searchUrlTemplate?: string, [key: string]: any }} target @param {string} [keyword] @param {{baseUrl?: string, scope?: any, refreshCache?: boolean}} [options] */
        async probeSource(target, keyword = "ABC-123", options = {}) {
            const startedAt = Date.now();
            const meta = { status: 0 };
            try {
                let rawResult;
                if (typeof target === "string" || (!target?.parserType && (target?.sourceId || target?.id))) {
                    const sourceId = typeof target === "string" ? target : String(target.sourceId || target.id);
                    const source = find(sourceId);
                    if (!source) throw new JhsError("UNSUPPORTED", `未知磁力来源：${sourceId}`, { source: "torrent-sources" });
                    const origin = sourceOrigin(source, options.baseUrl ?? (typeof target === "object" ? target.baseUrl : undefined));
                    const { primary, fallback, isFc2 } = resolveMagnetSearchQuery(keyword);
                    rawResult = await searchSingleKeyword(source, isFc2 ? primary : keyword, origin, { ...options, refreshCache: options.refreshCache ?? true }, meta);
                    if (isFc2 && fallback && countItems(rawResult) === 0) {
                        rawResult = await searchSingleKeyword(source, fallback, origin, { ...options, refreshCache: options.refreshCache ?? true }, meta);
                    }
                } else {
                    rawResult = await runCustomSearch(target, keyword, { ...options, refreshCache: options.refreshCache ?? true }, meta);
                }
                const partialResult = rawResult && typeof rawResult === "object" && !Array.isArray(rawResult) ? /** @type {{ items?: any[], partial?: boolean, warning?: string }} */ (rawResult) : null;
                const isPartial = Boolean(partialResult?.partial);
                const items = Array.isArray(rawResult) ? rawResult : (partialResult?.items || []);
                const durationMs = Math.max(0, Date.now() - startedAt);
                const warning = isPartial
                    ? String(partialResult?.warning || "")
                    : items.length === 0
                        ? `请求连通（HTTP ${meta.status || 200}），但未解析到有效磁力条目`
                        : null;
                return Object.freeze({
                    ok: true,
                    status: meta.status || 200,
                    itemCount: items.length,
                    durationMs,
                    items,
                    warning,
                    error: null,
                });
            } catch (error) {
                const durationMs = Math.max(0, Date.now() - startedAt);
                const err = /** @type {any} */ (error);
                const status = Number(err?.details?.status ?? (err?.code === "CF_BLOCKED" ? 403 : 0)) || 0;
                return Object.freeze({
                    ok: false,
                    status,
                    itemCount: 0,
                    durationMs,
                    items: Object.freeze([]),
                    warning: null,
                    error: Object.freeze({
                        code: String(err?.code || "OPERATION_FAILED"),
                        message: String(err?.message || error || "探测失败"),
                    }),
                });
            }
        },
    });
}

export default defineIntegration({
    id: "torrent-sources",
    trustClass: "builtin-public",
    hosts: ["u9a9.com", "u3c3.com", "sukebei.nyaa.si", "w1.sokitty.me", "so2.btsow.top", "xn--mag-zna.net"],
    capabilities: ["magnet.search"],
    requires: [SERVICE.http],
    createClient: (/** @type {any} */ dependencies) => Object.freeze({ http: dependencies[SERVICE.http] }),
    createAdapter: (/** @type {any} */ client) => createTorrentSourcesAdapter(client.http),
    createHostAdapter: null,
    cachePolicy: { "magnet.search": "source-configured" },
    quality: "silver",
});
