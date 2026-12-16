// @ts-check

import { normalizeMagnetKey, parseMagnetResource, parseMagnetSizeBytes } from "../../core/magnet-model.js";

/** @typedef {any} JQueryHandle Legacy jQuery runtime handle. */

const RESOURCE_LINK_SELECTOR = 'a[href^="magnet:"],a[href^="ed2k:"],[data-clipboard-text^="magnet:"],[data-clipboard-text^="ed2k:"]';
const SIZE_TEXT_PATTERN = /\d+(?:\.\d+)?\s*(?:[KMGTPE]i?B|[KMGTPE]?B|bytes?)/i;
const FILE_COUNT_PATTERN = /(\d+)\s*(?:个文件|個文件|files?)/i;
const DATE_TEXT_PATTERN = /\d{4}[-/]\d{1,2}[-/]\d{1,2}/;

/** @param {Element} row */
function readRowResource(row) {
    const node = row.querySelector('[data-clipboard-text^="magnet:"],[data-clipboard-text^="ed2k:"],a[href^="magnet:"],a[href^="ed2k:"]')
        ?? [...row.querySelectorAll("a[href],[data-clipboard-text]")].find((el) => /^(?:magnet:|ed2k:\/\/)/i.test(
            el.getAttribute("data-clipboard-text") || el.getAttribute("href") || "",
        ));
    if (!node) return "";
    return String(node.getAttribute("data-clipboard-text") || node.getAttribute("href") || "").trim();
}

/** @param {Element} row @param {string} site @param {any} [boundary] */
function extractRowEntry(row, site, boundary) {
    const rawResource = String(boundary?.getResource?.(row) || readRowResource(row) || "").trim();
    if (!rawResource || !/^(?:magnet:|ed2k:\/\/)/i.test(rawResource)) return null;

    const parsed = parseMagnetResource(rawResource);
    const key = normalizeMagnetKey(rawResource) || rawResource;
    const isJavBus = site === "javbus";

    const titleNode = isJavBus
        ? (boundary?.getTitleTarget?.(row) || row.querySelector("td:first-child a:first-child"))
        : (row.querySelector(".magnet-name .name") || row.querySelector(".name") || row.querySelector(".magnet-name a") || boundary?.getTitleTarget?.(row));
    const linkNode = row.querySelector(RESOURCE_LINK_SELECTOR);
    const title = titleNode?.textContent?.replace(/\s+/g, " ").trim()
        || linkNode?.getAttribute("title")?.trim()
        || linkNode?.textContent?.replace(/\s+/g, " ").trim()
        || parsed?.name
        || "";

    const tagNodes = isJavBus
        ? [...row.querySelectorAll("td:first-child a:not(:first-child)")]
        : [...row.querySelectorAll(".tag, .tags span")];
    const tags = [...new Set(tagNodes.map((tag) => tag.textContent?.replace(/\s+/g, " ").trim() || "").filter(Boolean))];
    const hasSubtitleTag = Boolean(boundary?.hasSubtitleTag?.(row)) || tags.some((tag) => /字幕|中字/i.test(tag));
    const hasHdTag = tags.some((tag) => /高清|\bHD\b|\b4K\b|\b1080P\b/i.test(tag));

    const metaNode = isJavBus
        ? row.querySelector("td:nth-child(2)")
        : (row.querySelector(".meta, .size") || row.querySelector(".magnet-name > div:not(.tags)") || row.querySelector(".magnet-name"));
    const metaText = metaNode?.textContent?.replace(/\s+/g, " ").trim() || "";
    const size = metaText.match(SIZE_TEXT_PATTERN)?.[0] || "";
    const sizeBytes = parseMagnetSizeBytes(size) ?? parsed?.sizeBytes ?? null;
    const fileMatch = metaText.match(FILE_COUNT_PATTERN);
    const fileCount = fileMatch ? Number(fileMatch[1]) : null;

    const dateNode = isJavBus ? row.querySelector("td:nth-child(3)") : row.querySelector(".date, .time");
    const rawDate = dateNode?.textContent?.replace(/\s+/g, " ").trim() || "";
    const date = rawDate.match(DATE_TEXT_PATTERN)?.[0] || "";

    const seederText = row.querySelector(".seeders")?.textContent?.trim() ?? "";
    const seederNum = seederText === "" ? null : Number(seederText);
    const seeders = seederNum !== null && Number.isSafeInteger(seederNum) && seederNum >= 0 ? seederNum : null;

    const sourceKey = isJavBus ? "native-javbus" : "native-javdb";
    const sourceLabel = isJavBus ? "JavBus 本站" : "JavDB 本站";

    return {
        key,
        protocol: parsed?.protocol ?? (/^ed2k:\/\//i.test(rawResource) ? "ed2k" : "magnet"),
        infoHash: parsed?.hash ?? null,
        magnet: rawResource,
        resource: rawResource,
        title,
        size,
        sizeBytes,
        ...(fileCount !== null ? { fileCount, fileCountSource: sourceLabel } : {}),
        files: [],
        date,
        seeders,
        hasSubtitleTag,
        hasSubtitle: hasSubtitleTag,
        hasHdTag,
        hasHd: hasHdTag,
        tags,
        nativeTags: tags,
        source: sourceKey,
        sourceKey,
        sourceLabel,
    };
}

/**
 * Extract native magnet & ed2k rows from JavDB `#magnets-content` or JavBus `#magnet-table` DOM.
 * @param {any} rootOrBoundary
 * @param {{ site?: string, boundary?: any }} [options]
 * @returns {Record<string, any>[]}
 */
export function extractNativeMagnetRows(rootOrBoundary, options = {}) {
    if (!rootOrBoundary) return [];
    const boundary = options.boundary ?? (typeof rootOrBoundary.rows === "function" ? rootOrBoundary : null);
    const rawNode = boundary?.resourceRoot?.jquery ? boundary.resourceRoot[0]
        : (boundary?.resourceRoot || (rootOrBoundary?.jquery ? rootOrBoundary[0] : rootOrBoundary));
    if (!rawNode || typeof rawNode.querySelectorAll !== "function") return [];

    const container = rawNode.matches?.("#magnets-content, #magnet-table")
        ? rawNode
        : (rawNode.querySelector("#magnets-content, #magnet-table") || rawNode);
    const site = options.site || boundary?.site
        || (container.matches?.("#magnet-table") || container.querySelector("#magnet-table") ? "javbus" : "javdb");

    const rows = typeof boundary?.rows === "function"
        ? boundary.rows()
        : site === "javbus"
            ? [...container.querySelectorAll("tr")].filter((row) => readRowResource(row))
            : [...container.querySelectorAll(".item")].filter((row) => readRowResource(row));

    const candidates = rows.length ? rows : [...container.querySelectorAll(RESOURCE_LINK_SELECTOR)]
        .map((node) => node.closest(".item, tr, .panel-block") ?? node.parentElement)
        .filter(Boolean);

    /** @type {Map<string, Record<string, any>>} */
    const results = new Map();
    for (const row of candidates) {
        const entry = extractRowEntry(row, site, boundary);
        if (entry && !results.has(entry.key)) results.set(entry.key, entry);
    }
    return [...results.values()];
}

/** 返回当前详情页的宿主资源边界；调用者不得重挂载这些节点。 */
/** @param {any} hostAdapter @param {{jquery?: (value: any) => any, isDetailPage?: boolean}} [runtime] */
export function getDetailResourceAdapter(hostAdapter, runtime = {}) {
    const active = runtime.isDetailPage ?? window.isDetailPage;
    if (!active || typeof hostAdapter?.getDetailResourceBoundary !== "function") return null;
    const $ = runtime.jquery ?? /** @type {any} */ (globalThis).$;
    const boundary = hostAdapter.getDetailResourceBoundary();
    if (!boundary) return null;
    return {
        ...boundary, hostRoot: $(boundary.hostRoot), controller: $(boundary.controller), observeRoot: $(boundary.observeRoot), resourceRoot: $(boundary.resourceRoot), resourceRegion: $(boundary.resourceRegion),
        sortSelect: $(boundary.sortSelect),
        getResource: (/** @type {Element} */ row) => boundary.getResource?.(row) || readRowResource(row),
        extractNativeRows: () => extractNativeMagnetRows(boundary.resourceRoot, { site: boundary.site, boundary }),
        getActionTarget(/** @type {Element} */ row) {
            const target = $(boundary.getActionTarget(row));
            if (!target.length || !boundary.actionTargetRequiresWrapper?.(row)) return target;
            let actions = target.children(".jhs-offline-actions").first();
            return actions.length || (actions = $('<span class="jhs-offline-actions"></span>').appendTo(target)), actions;
        },
    };
}
