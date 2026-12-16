// @ts-check

import { ExternalUrlPolicy } from "./external-url-policy.js";

export const MAGNET_SOURCE_IDS = Object.freeze(["native-javdb", "native-javbus", "javdb", "u9a9", "u3c3", "sukebei", "btsow", "sokitty", "omagnet"]);

export const DEFAULT_BUILT_IN_MAGNET_BASE_URLS = Object.freeze({
    javdb: "https://javdb.com",
    u9a9: "https://u9a9.com",
    u3c3: "https://u3c3.com",
    sukebei: "https://sukebei.nyaa.si",
    btsow: "https://so2.btsow.top",
    sokitty: "https://w1.sokitty.me",
    omagnet: "https://xn--mag-zna.net",
});

export const BUILT_IN_EXTERNAL_MAGNET_SOURCES = Object.freeze([
    Object.freeze({ id: "javdb", name: "JavDB", type: "跨站来源", domain: "javdb.com", baseUrl: DEFAULT_BUILT_IN_MAGNET_BASE_URLS.javdb, defaultBaseUrl: DEFAULT_BUILT_IN_MAGNET_BASE_URLS.javdb, priority: 15, enabled: true }),
    Object.freeze({ id: "u9a9", name: "U9A9", type: "网页来源", domain: "u9a9.com", baseUrl: DEFAULT_BUILT_IN_MAGNET_BASE_URLS.u9a9, defaultBaseUrl: DEFAULT_BUILT_IN_MAGNET_BASE_URLS.u9a9, priority: 20, enabled: true }),
    Object.freeze({ id: "u3c3", name: "U3C3", type: "网页来源", domain: "u3c3.com", baseUrl: DEFAULT_BUILT_IN_MAGNET_BASE_URLS.u3c3, defaultBaseUrl: DEFAULT_BUILT_IN_MAGNET_BASE_URLS.u3c3, priority: 30, enabled: true }),
    Object.freeze({ id: "sukebei", name: "Sukebei", type: "网页来源", domain: "sukebei.nyaa.si", baseUrl: DEFAULT_BUILT_IN_MAGNET_BASE_URLS.sukebei, defaultBaseUrl: DEFAULT_BUILT_IN_MAGNET_BASE_URLS.sukebei, priority: 40, enabled: true }),
    Object.freeze({ id: "sokitty", name: "SoKitty", type: "网页来源", domain: "w1.sokitty.me", baseUrl: DEFAULT_BUILT_IN_MAGNET_BASE_URLS.sokitty, defaultBaseUrl: DEFAULT_BUILT_IN_MAGNET_BASE_URLS.sokitty, priority: 45, enabled: true }),
    Object.freeze({ id: "btsow", name: "BTSOW", type: "网页来源", domain: "so2.btsow.top", baseUrl: DEFAULT_BUILT_IN_MAGNET_BASE_URLS.btsow, defaultBaseUrl: DEFAULT_BUILT_IN_MAGNET_BASE_URLS.btsow, priority: 50, enabled: false, cacheTtlMs: 30 * 60_000 }),
    Object.freeze({ id: "omagnet", name: "ØMagnet", type: "网页来源", domain: "xn--mag-zna.net", baseUrl: DEFAULT_BUILT_IN_MAGNET_BASE_URLS.omagnet, defaultBaseUrl: DEFAULT_BUILT_IN_MAGNET_BASE_URLS.omagnet, priority: 60, enabled: false, slow: true }),
]);

const PUBLIC_URL_POLICY = new ExternalUrlPolicy();

/** @param {string} id @returns {string} */
export function getDefaultBuiltInSourceBaseUrl(id) {
    return DEFAULT_BUILT_IN_MAGNET_BASE_URLS[/** @type {keyof typeof DEFAULT_BUILT_IN_MAGNET_BASE_URLS} */ (id)] || "";
}

/** @typedef {Record<string, any>} MagnetRecord */
/** @typedef {MagnetRecord & {id: string, name: string, search: (...args: any[]) => unknown, targetUrl: (...args: any[]) => unknown, enabled?: boolean, priority?: number}} MagnetProvider */

/** @param {MagnetRecord} result @param {string} source */
export function normalizeMagnetResult(result, source) {
    if (!result || !String(result.magnet || "").startsWith("magnet:")) return null;
    return { title: String(result.title || ""), magnet: result.magnet, size: result.size || "", date: result.date || "", seeders: Number(result.seeders) || 0, leechers: Number(result.leechers) || 0, source, ...(typeof result.hasSubtitleTag === "boolean" && { hasSubtitleTag: result.hasSubtitleTag }), ...(typeof result.hasHdTag === "boolean" && { hasHdTag: result.hasHdTag }), files: Array.isArray(result.files) ? result.files : [] };
}

export function extractInfoHash(/** @type {string} */ magnet) {
    let hash;
    try { hash = new URL(magnet).searchParams.getAll("xt").map(value => value.match(/^urn:btih:([a-z2-7]{32}|[a-f\d]{40})$/i)?.[1]).find(Boolean); }
    catch { return null; }
    if (!hash) return null;
    if (hash.length === 40) return hash.toUpperCase();
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let bits = 0, buffer = 0, hex = "";
    for (const character of hash.toUpperCase()) {
        buffer = (buffer << 5) | alphabet.indexOf(character);
        bits += 5;
        if (bits >= 8) {
            bits -= 8;
            hex += ((buffer >>> bits) & 255).toString(16).padStart(2, "0");
            buffer &= (1 << bits) - 1;
        }
    }
    return hex.toUpperCase();
}

export function deduplicateMagnetResults(/** @type {MagnetRecord[]} */ results) {
    /** @type {Map<string, MagnetRecord>} */
    const unique = new Map();
    results.forEach((result => {
        if (!result || !String(result.magnet || "").startsWith("magnet:")) return;
        const infoHash = extractInfoHash(result.magnet);
        const key = infoHash || `${result.source}:${result.magnet}`;
        const existing = unique.get(key);
        if (!existing) {
            unique.set(key, { ...result, infoHash, sources: [...new Set(result.sources || [result.source])] });
            return;
        }
        existing.sources = [...new Set([...existing.sources, ...(result.sources || [result.source])])];
        existing.seeders = Math.max(Number(existing.seeders) || 0, Number(result.seeders) || 0);
        for (const field of ["title", "size", "date", "leechers"]) {
            if (!existing[field] && result[field]) existing[field] = result[field];
        }
        existing.files = [...new Set([...(existing.files || []), ...(result.files || [])])];
    }));
    return [...unique.values()];
}

export class MagnetSourceRegistry {
    constructor(/** @type {MagnetProvider[]} */ sources = []) { /** @type {Map<string, MagnetProvider>} */ this.sources = new Map(); sources.forEach((source => this.register(source))); }
    register(/** @type {MagnetProvider} */ source) {
        if (!source?.id || !source.name || "function" !== typeof source.search || "function" !== typeof source.targetUrl) throw new TypeError("Invalid magnet provider");
        this.sources.set(source.id, { enabled: true, priority: 100, ...source });
        return this;
    }
    get(/** @type {string} */ id) { return this.sources.get(id) || null; }
    getEnabledSources() { return [...this.sources.values()].filter((source => source.enabled)).sort(((a, b) => a.priority - b.priority)); }
}

export function validateHttpsBaseUrl(/** @type {string} */ value) {
    const url = new URL(value);
    if ("https:" !== url.protocol) throw new TypeError("Source URL must use https");
    if (url.username || url.password) throw new TypeError("Source URL must not contain credentials");
    return url.origin;
}

/** Validate a user-editable built-in mirror URL against the public HTTPS boundary. @param {string} value */
export function validatePublicHttpsBaseUrl(value) {
    const origin = validateHttpsBaseUrl(value);
    PUBLIC_URL_POLICY.assertAllowed(origin, { trustClass: "custom-public", expectedOrigin: origin });
    return origin;
}

/** Merge persisted built-in overrides with the current catalog without dropping user switches or legacy order.
 * @param {readonly MagnetRecord[]} [persisted]
 * @param {readonly MagnetRecord[]} [catalog]
 */
export function mergeBuiltInSourceConfigs(persisted = [], catalog = BUILT_IN_EXTERNAL_MAGNET_SOURCES) {
    const list = Array.isArray(persisted) ? persisted.filter((item) => item && typeof item === "object" && MAGNET_SOURCE_IDS.includes(item.id)) : [];
    const catalogMap = new Map(catalog.map((item) => [item.id, item]));
    const seen = new Set();
    /** @type {MagnetRecord[]} */
    const merged = [];
    for (const item of list) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        const defaults = catalogMap.get(item.id);
        merged.push(defaults ? { ...defaults, ...item, defaultBaseUrl: defaults.defaultBaseUrl ?? defaults.baseUrl ?? "" } : { ...item });
    }
    for (const defaults of catalog) {
        if (seen.has(defaults.id)) continue;
        merged.push({ ...defaults });
    }
    return merged;
}

export function validateCustomMagnetSource(/** @type {MagnetRecord} */ config) {
    const allowed = ["id", "name", "enabled", "priority", "searchUrlTemplate", "targetUrlTemplate", "parserType", "rowSelector", "titleSelector", "magnetSelector", "sizeSelector", "dateSelector", "seedersSelector", "leechersSelector", "resultsPath", "titlePath", "hashPath", "magnetPath", "sizePath", "datePath", "seedersPath"];
    if (Object.keys(config).some((key => !allowed.includes(key)))) throw new TypeError("Unsupported custom source field");
    if (!["torrent-table", "magnet-links", "json"].includes(config.parserType)) throw new TypeError("Unsupported parser type");
    if (!String(config.name || "").trim()) throw new TypeError("Source name is required");
    validateHttpsBaseUrl(config.searchUrlTemplate.replace("{keyword}", "test"));
    validateHttpsBaseUrl((config.targetUrlTemplate || config.searchUrlTemplate).replace("{keyword}", "test"));
    if ("torrent-table" === config.parserType && (!config.rowSelector?.trim() || !config.magnetSelector?.trim())) throw new TypeError("表格来源必须填写结果行选择器和磁力选择器");
    if ("json" === config.parserType && (!config.resultsPath?.trim() || (!config.magnetPath?.trim() && !config.hashPath?.trim()))) throw new TypeError("JSON 来源必须填写结果数组路径，并填写磁力路径或哈希路径");
    return { ...config, name: config.name.trim(), targetUrlTemplate: config.targetUrlTemplate || config.searchUrlTemplate };
}

export function applyMagnetRules(/** @type {MagnetRecord} */ result, /** @type {MagnetRecord[]} */ tagRules = [], /** @type {MagnetRecord[]} */ titleFilters = [], /** @type {MagnetRecord[]} */ fileFilters = []) {
    const text = `${result.title || ""} ${(result.files || []).join(" ")}`;
    const matches = (/** @type {MagnetRecord} */ rule, /** @type {string} */ value) => {
        if ("regex" !== rule.type) return value.toLowerCase().includes(String(rule.pattern || "").toLowerCase());
        try { return new RegExp(rule.pattern, "i").test(value); }
        catch { return false; }
    };
    const tags = tagRules.filter((rule => rule.enabled && matches(rule, text)));
    let hidden = false, penalty = 0;
    /** @type {string[]} */
    const filteredReasons = [];
    /** @type {MagnetRecord[]} */
    const filterRules = [...titleFilters.map((rule => ({ ...rule, value: result.title || "" }))), ...fileFilters.map((rule => ({ ...rule, value: (result.files || []).join(" ") })))];
    filterRules.filter((rule => rule.enabled)).forEach((rule => {
        if (!matches(rule, rule.value)) return; filteredReasons.push(rule.id || rule.pattern); "hide" === rule.action ? hidden = true : penalty += Number(rule.penalty) || 0;
    }));
    const baseTags = Array.isArray(result.nativeTags) ? result.nativeTags : [];
    const ruleTagNames = tags.map((rule => rule.name));
    const mergedTags = baseTags.length ? [...new Set([...baseTags, ...ruleTagNames])] : ruleTagNames;
    return { ...result, tags: mergedTags, customTagWeight: tags.reduce(((sum, rule) => sum + (Number(rule.weight) || 0)), 0), hidden, filterPenalty: penalty, filteredReasons };
}

/** @param {Document | Element} root @param {string} source */
export function parseNativeMagnets(root, source) {
    /** @type {Map<string, MagnetRecord>} */
    const results = new Map();
    for (const node of root.querySelectorAll('a[href^="magnet:"],[data-clipboard-text^="magnet:"]')) {
        const magnet = node.getAttribute("data-clipboard-text") || node.getAttribute("href");
        const row = node.closest(".item,tr,.panel-block") ?? node.parentElement;
        if (!magnet || !row) continue;
        const tags = [...row.querySelectorAll(".tag, td:first-child a:not(:first-child)")].map(tag => tag.textContent?.trim() ?? "");
        const result = normalizeMagnetResult({
            magnet, title: row.querySelector(".name, .magnet-name a, td:first-child a")?.textContent?.trim() || node.textContent?.trim() || "本站磁力",
            size: row.querySelector(".meta,.size,td:nth-child(2)")?.textContent?.trim(),
            date: row.querySelector(".time,.date,td:nth-child(3)")?.textContent?.trim(),
            hasSubtitleTag: tags.some(text => text.includes("字幕")),
            hasHdTag: tags.some(text => /高清|\bHD\b/i.test(text)),
        }, source);
        const key = extractInfoHash(magnet) || magnet;
        if (result && !results.has(key)) results.set(key, result);
    }
    return [...results.values()];
}

function readJsonPath(/** @type {any} */ value, /** @type {unknown} */ path) { return String(path || "").split(".").filter(Boolean).reduce(((current, key) => current?.[key]), value); }
export function parseCustomMagnetResponse(/** @type {MagnetRecord} */ config, /** @type {any} */ payload, /** @type {string} */ sourceId) {
    config = validateCustomMagnetSource(config);
    if ("json" === config.parserType) return (readJsonPath(payload, config.resultsPath) || []).map(((/** @type {any} */ item) => normalizeMagnetResult({ title: readJsonPath(item, config.titlePath), magnet: config.magnetPath ? readJsonPath(item, config.magnetPath) : `magnet:?xt=urn:btih:${readJsonPath(item, config.hashPath)}`, size: readJsonPath(item, config.sizePath), date: readJsonPath(item, config.datePath), seeders: readJsonPath(item, config.seedersPath) }, `custom:${sourceId}`))).filter(Boolean);
    const root = $(new DOMParser().parseFromString(payload, "text/html")), rows = "magnet-links" === config.parserType ? root.find('a[href^="magnet:"]') : root.find(config.rowSelector);
    return rows.map(((/** @type {number} */ index, /** @type {Element} */ element) => { const row = $(element), magnetNode = "magnet-links" === config.parserType ? row : row.find(config.magnetSelector).first(); return normalizeMagnetResult({ title: "magnet-links" === config.parserType ? row.text().trim() : row.find(config.titleSelector).first().text().trim(), magnet: magnetNode.attr("href") || magnetNode.attr("data-magnet"), size: row.find(config.sizeSelector).text().trim(), date: row.find(config.dateSelector).text().trim(), seeders: row.find(config.seedersSelector).text().trim(), leechers: row.find(config.leechersSelector).text().trim() }, `custom:${sourceId}`); })).get().filter(Boolean);
}
