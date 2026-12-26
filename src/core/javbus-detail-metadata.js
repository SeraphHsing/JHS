// @ts-check

import { findJavBusDetailRoot, readJavBusDetailImageSequence } from "./javbus-detail-images.js";

const JAVBUS_PLACEHOLDER_IMAGE_PATH_RE = /(?:^|\/)(?:loading|placeholder|spinner|blank|spacer|transparent)(?:\/|$)|(?:^|[/._-])(?:loading|placeholder|spinner|blank|spacer|transparent)(?:[-_.]|$)/i;

/** @param {string | null | undefined} value */
export function cleanJavBusMetadataText(value) {
    return String(value ?? "").replace(/\s+/g, " ").trim();
}

/** @param {string | null | undefined} rawUrl @param {string} baseUrl */
export function resolveJavBusImageUrl(rawUrl, baseUrl) {
    const raw = cleanJavBusMetadataText(rawUrl);
    if (!raw || raw.startsWith("#") || /^javascript:/i.test(raw)) return "";
    try {
        const url = new URL(raw, baseUrl || "https://www.javbus.com");
        if (url.origin === "https://www.prestige-av.com" && !url.username && !url.password && url.pathname.startsWith("/images/corner/goods/")) {
            url.hostname = "image.mgstage.com";
            url.pathname = "/images/" + url.pathname.slice("/images/corner/goods/".length);
        }
        if (!["http:", "https:"].includes(url.protocol)) return "";
        if (!url.pathname || url.pathname === "/" || JAVBUS_PLACEHOLDER_IMAGE_PATH_RE.test(url.pathname)) return "";
        return url.href;
    } catch {
        return "";
    }
}

/** @param {string} rawUrl */
function stripUrlHash(rawUrl) {
    try {
        const url = new URL(rawUrl);
        url.hash = "";
        return url.href;
    } catch {
        return rawUrl.split("#")[0];
    }
}

/** @param {Document | Element} root @param {string} baseUrl */
export function readJavBusDetailCoverUrl(root, baseUrl) {
    for (const img of root.querySelectorAll("a.bigImage img, .bigImage img")) {
        const resolved = resolveJavBusImageUrl(img.getAttribute("data-src"), baseUrl)
            || resolveJavBusImageUrl(img.getAttribute("src"), baseUrl);
        if (resolved) return resolved;
    }
    return "";
}

/** @param {Element} element */
function isJavBusActorNode(element) {
    return element.matches('[onmouseover*="star_"], a[href*="/star/"]')
        || Boolean(element.querySelector('[onmouseover*="star_"], a[href*="/star/"]'));
}

/** @param {Document | Element} root @returns {readonly string[]} */
function readJavBusActors(root) {
    /** @type {string[]} */
    const actors = [];
    const seen = new Set();
    const pushActor = (/** @type {Element} */ node) => {
        const name = cleanJavBusMetadataText(node.textContent);
        if (!name || seen.has(name)) return;
        seen.add(name);
        actors.push(name);
    };
    for (const node of root.querySelectorAll('span[onmouseover*="star_"] a')) pushActor(node);
    const infoRoot = root.querySelector(".info") ?? root;
    for (const node of infoRoot.querySelectorAll('a[href*="/star/"]')) pushActor(node);
    return Object.freeze(actors);
}

/**
 * Extract normalized sample images (full URL and thumbnail URL) from a JavBus detail root.
 * @param {Element | null} detailRoot
 * @param {string} pageUrl
 * @param {string} coverUrl
 * @returns {readonly { url: string, thumbnail: string | null }[]}
 */
export function readJavBusDetailSampleImages(detailRoot, pageUrl, coverUrl) {
    const pageUrlNoHash = stripUrlHash(pageUrl);
    /** @type {Array<{ url: string, thumbnail: string | null }>} */
    const sampleImages = [];
    const seen = new Set();
    for (const entry of readJavBusDetailImageSequence(detailRoot, pageUrl)) {
        const rawHref = cleanJavBusMetadataText(entry.trigger?.getAttribute?.("href"));
        const hrefUsable = Boolean(rawHref && !rawHref.startsWith("#") && !/^javascript:/i.test(rawHref));
        const resolvedEntry = hrefUsable ? resolveJavBusImageUrl(entry.url, pageUrl) : "";
        let candidate = resolvedEntry && stripUrlHash(resolvedEntry) !== pageUrlNoHash ? resolvedEntry : "";
        if (!candidate) {
            const fallback = resolveJavBusImageUrl(entry.image?.getAttribute?.("data-src"), pageUrl)
                || resolveJavBusImageUrl(entry.image?.getAttribute?.("src"), pageUrl);
            if (fallback && stripUrlHash(fallback) !== pageUrlNoHash) candidate = fallback;
        }
        if (!candidate || candidate === coverUrl || seen.has(candidate)) continue;
        seen.add(candidate);
        const thumbnail = resolveJavBusImageUrl(entry.image?.getAttribute?.("data-src"), pageUrl)
            || resolveJavBusImageUrl(entry.image?.getAttribute?.("src"), pageUrl)
            || null;
        sampleImages.push(Object.freeze({ url: candidate, thumbnail }));
    }
    return Object.freeze(sampleImages);
}

/** @param {Element | null} detailRoot @param {string} pageUrl @param {string} coverUrl @returns {readonly string[]} */
export function readJavBusDetailStills(detailRoot, pageUrl, coverUrl) {
    return Object.freeze(readJavBusDetailSampleImages(detailRoot, pageUrl, coverUrl).map((entry) => entry.url));
}

/**
 * Extract structured metadata fields from JavBus `.info p` detail blocks.
 * @param {Document | Element} root
 * @returns {{ date: string, director: string, duration: string, maker: string, publisher: string, series: string, tags: readonly string[] }}
 */
export function parseJavBusMovieMetadata(root) {
    const infoRoot = root.querySelector(".info") ?? root;
    let date = "";
    let director = "";
    let duration = "";
    let primaryMaker = "";
    let publisher = "";
    let series = "";
    /** @type {string[]} */
    const tags = [];
    const seenTags = new Set();

    /** @param {Element} paragraph @param {Element | null} header */
    const readParagraphValue = (paragraph, header) => {
        if (header && header !== paragraph) {
            const clone = /** @type {Element} */ (paragraph.cloneNode(true));
            clone.querySelectorAll(".header").forEach((node) => node.remove());
            return cleanJavBusMetadataText(clone.textContent).replace(/^[:：]\s*/u, "");
        }
        const next = paragraph.nextElementSibling;
        if (!next || next.matches(".header") || next.querySelector(".header") || isJavBusActorNode(next)) return "";
        return cleanJavBusMetadataText(next.textContent);
    };

    /** @param {Element} container @param {boolean} stripHeader */
    const collectTags = (container, stripHeader) => {
        const links = [...container.querySelectorAll(".genre a, a")].filter((node) => !node.closest(".header") && !isJavBusActorNode(node) && !node.closest('[onmouseover*="star_"]'));
        if (links.length) return links.map((node) => cleanJavBusMetadataText(node.textContent));
        const genres = [...container.querySelectorAll(".genre")].filter((node) => !node.closest(".header") && !isJavBusActorNode(node));
        if (genres.length) return genres.map((node) => cleanJavBusMetadataText(node.textContent));
        if (container.matches(".genre") && !isJavBusActorNode(container)) return [cleanJavBusMetadataText(container.textContent)];
        if (isJavBusActorNode(container)) return [];
        const text = stripHeader ? readParagraphValue(container, container.querySelector(".header")) : cleanJavBusMetadataText(container.textContent);
        return text ? text.split(/[,，、\n\r]+/u).map(cleanJavBusMetadataText) : [];
    };

    /** @param {readonly string[]} candidates */
    const pushTags = (candidates) => {
        for (const tag of candidates) {
            if (!tag || seenTags.has(tag)) continue;
            seenTags.add(tag);
            tags.push(tag);
        }
    };

    for (const paragraph of infoRoot.querySelectorAll("p")) {
        const header = paragraph.matches(".header") ? paragraph : paragraph.querySelector(".header");
        const label = cleanJavBusMetadataText(header?.textContent).replace(/\s*[:：]\s*$/u, "");
        if (!label) continue;
        if (!date && /^(?:發行日期|发行日期|日期)$/u.test(label)) {
            date = readParagraphValue(paragraph, header);
        } else if (!duration && /^(?:長度|长度|時長|时长)$/u.test(label)) {
            duration = readParagraphValue(paragraph, header);
        } else if (!director && /^(?:導演|导演)$/u.test(label)) {
            director = readParagraphValue(paragraph, header);
        } else if (!primaryMaker && /^(?:製作商|制作商)$/u.test(label)) {
            primaryMaker = readParagraphValue(paragraph, header);
        } else if (!publisher && /^(?:發行商|发行商)$/u.test(label)) {
            publisher = readParagraphValue(paragraph, header);
        } else if (!series && /^系列$/u.test(label)) {
            series = readParagraphValue(paragraph, header);
        } else if (/^(?:類別|类别)$/u.test(label)) {
            const inlineTags = paragraph.matches(".header") ? [] : collectTags(paragraph, true).filter(Boolean);
            if (inlineTags.length) {
                pushTags(inlineTags);
                continue;
            }
            let sibling = paragraph.nextElementSibling;
            if (sibling?.matches(".genre")) {
                while (sibling && sibling.matches(".genre") && !sibling.matches(".header") && !sibling.querySelector(".header") && !isJavBusActorNode(sibling)) {
                    pushTags(collectTags(sibling, false));
                    sibling = sibling.nextElementSibling;
                }
            } else if (sibling && !sibling.matches(".header") && !sibling.querySelector(".header") && !isJavBusActorNode(sibling)) {
                pushTags(collectTags(sibling, false));
            }
        }
    }

    return {
        date,
        director,
        duration,
        maker: primaryMaker || publisher,
        publisher,
        series,
        tags: Object.freeze(tags),
    };
}

/**
 * Pure single-source parser for JavBus public movie detail metadata.
 * @param {Document | Element} root
 * @param {string} pageUrl
 * @param {{ detailRoot?: Element | null, strictTitle?: boolean }} [options]
 */
export function parseJavBusDetailMetadata(root, pageUrl, options = {}) {
    const isDocument = typeof root?.nodeType === "number" && root.nodeType === 9;
    const primaryTitleEl = root.querySelector(".container > h3, .container > .row > h3");
    const titleEl = options.strictTitle ? primaryTitleEl : (primaryTitleEl ?? root.querySelector(".row.movie h3, h3"));
    const title = cleanJavBusMetadataText(titleEl?.textContent);
    const actors = readJavBusActors(root);
    const fields = parseJavBusMovieMetadata(root);
    const coverUrl = readJavBusDetailCoverUrl(root, pageUrl);
    const detailRoot = options.detailRoot
        ?? (isDocument ? findJavBusDetailRoot(/** @type {Document} */ (root)) : null)
        ?? (isDocument ? /** @type {Document} */ (root).body ?? /** @type {Document} */ (root).documentElement : /** @type {Element} */ (root));
    const sampleImages = readJavBusDetailSampleImages(detailRoot, pageUrl, coverUrl);
    const stills = Object.freeze(sampleImages.map((entry) => entry.url));

    return Object.freeze({
        title,
        coverUrl,
        actors,
        actress: actors.join(" "),
        date: fields.date,
        director: fields.director,
        duration: fields.duration,
        maker: fields.maker,
        publisher: fields.publisher,
        series: fields.series,
        tags: fields.tags,
        genres: fields.tags,
        sampleImages,
        stills,
    });
}
