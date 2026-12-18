// @ts-check

import { normalizeMovieCarNum } from "./movie-identity.js";
import {
    ONE115_SUBTITLE_EXTENSIONS,
    ONE115_VIDEO_EXTENSIONS,
    sanitize115Segment,
    strip115CodeFromTitle,
} from "./one-one-five-file-identity.js";
import {
    ONE115_IMAGE_EXTENSIONS,
    ONE115_JUNK_EXTENSIONS,
    is115Fc2Code,
} from "./one-one-five-organize-rules.js";

const VIDEO_EXTENSION_SET = new Set(ONE115_VIDEO_EXTENSIONS);
const NON_VIDEO_EXTENSION_SET = new Set([
    ...ONE115_SUBTITLE_EXTENSIONS,
    ...ONE115_IMAGE_EXTENSIONS,
    ...ONE115_JUNK_EXTENSIONS,
    "png", "webp", "gif", "bmp", "tiff", "svg", "ico",
    "nfo", "md", "json", "xml", "csv", "log", "pdf", "doc", "docx",
    "xls", "xlsx", "exe", "apk", "mp3", "flac", "aac", "wav", "m4a", "ogg",
    "lrc", "cue", "idx", "sup", "bin", "dat", "iso", "tar", "gz",
]);

const PORTRAIT_ASPECT_RATIO = 3 / 4.26;
const COMPANION_COVER_MAX_STEM_LENGTH = 180;

/** Strip supported video extension and sanitize a single filename stem.
 * @param {unknown} rawName
 * @param {{rejectNonVideo?: boolean}} [options]
 * @returns {string}
 */
function extractSafeVideoStem(rawName, options = {}) {
    const trimmed = String(rawName ?? "").trim();
    if (!trimmed) return "";
    const dotIndex = trimmed.lastIndexOf(".");
    let rawStem = trimmed;
    if (dotIndex > 0 && dotIndex < trimmed.length - 1) {
        const ext = trimmed.slice(dotIndex + 1).toLowerCase();
        if (VIDEO_EXTENSION_SET.has(ext)) {
            rawStem = trimmed.slice(0, dotIndex);
        } else if (options.rejectNonVideo && NON_VIDEO_EXTENSION_SET.has(ext)) {
            return "";
        }
    }
    // Handle leading-dot extension-only filenames like ".mp4".
    if (dotIndex === 0 && VIDEO_EXTENSION_SET.has(trimmed.slice(1).toLowerCase())) {
        return "";
    }
    const stem = sanitize115Segment(rawStem.normalize("NFKC")).replace(/[. ]+$/, "");
    return !stem || stem === "." || stem === ".." ? "" : stem;
}

/** Extract and deduplicate safe video stems while rejecting known non-video asset filenames.
 * @param {unknown} videoNames
 * @returns {string[]}
 */
function collectVideoStems(videoNames) {
    if (!Array.isArray(videoNames)) return [];
    /** @type {string[]} */
    const stems = [];
    const seen = new Set();
    for (const item of videoNames) {
        const raw = typeof item === "string"
            ? item
            : (item && typeof item === "object" && "name" in item ? String(item.name ?? "") : "");
        const stem = extractSafeVideoStem(raw, { rejectNonVideo: true });
        if (!stem) continue;
        const key = stem.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        stems.push(stem);
    }
    return stems;
}

/** Truncate stem to max UTF-16 code units without splitting surrogate pairs or leaving trailing dots/spaces.
 * @param {string} stem
 * @param {number} [maxLength]
 * @returns {string}
 */
function truncateSafeStem(stem, maxLength = COMPANION_COVER_MAX_STEM_LENGTH) {
    if (stem.length <= maxLength) return stem;
    let end = maxLength;
    const lastCodeUnit = stem.charCodeAt(end - 1);
    if (lastCodeUnit >= 0xD800 && lastCodeUnit <= 0xDBFF) {
        end -= 1;
    }
    return stem.slice(0, end).replace(/[. ]+$/, "");
}

/** Clamp extrafanart asset count to 1..15 with default 6 when omitted.
 * @param {unknown} value
 * @returns {number}
 */
function clampExtrafanartCount(value) {
    if (value === undefined || value === null || value === "") return 6;
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return 6;
    return Math.min(15, Math.max(1, Math.trunc(numeric)));
}

/**
 * @typedef {Object} ScrapeFilenamePlan
 * @property {"empty" | "folder" | "companion"} mode
 * @property {string[]} nfo
 * @property {string[]} poster
 * @property {string[]} fanart
 * @property {string[]} thumb
 * @property {string[]} extrafanart
 */

const INVALID_CODE_PATTERN = /^(?:N\/?A|NONE|UNKNOWN|UNDEFINED|NULL|未知|暂无|无|[-?]+)$/i;
const SENTINEL_TITLE_PATTERN = /^(?:无标题|loading(?:\.\.\.|…)?|加载中(?:\.\.\.|…)?)$/i;
// XML 1.0 forbids U+0000-U+0008, U+000B-U+000C, U+000E-U+001F, U+FFFE, and U+FFFF.
const XML_ILLEGAL_CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/** Strip XML 1.0 forbidden control characters.
 * @param {unknown} value
 * @returns {string}
 */
function stripXmlControlChars(value) {
    return String(value ?? "").replace(XML_ILLEGAL_CONTROL_CHARS, "");
}

/** Normalize single-line metadata text without illegal XML control characters.
 * @param {unknown} value
 * @returns {string}
 */
function cleanMetaText(value) {
    return stripXmlControlChars(value).replace(/[\r\n]+/g, " ").trim();
}

/** Escape XML special characters after stripping illegal control characters.
 * @param {unknown} value
 * @returns {string}
 */
function escapeXml(value) {
    return stripXmlControlChars(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&apos;");
}

/** Return non-empty title only when it is neither a placeholder sentinel nor a bare code.
 * @param {unknown} rawTitle
 * @param {string} code
 * @returns {string}
 */
function cleanUsableTitle(rawTitle, code) {
    const cleaned = cleanMetaText(rawTitle);
    if (!cleaned || SENTINEL_TITLE_PATTERN.test(cleaned)) return "";
    const stripped = sanitize115Segment(strip115CodeFromTitle(cleaned, code));
    return !stripped || SENTINEL_TITLE_PATTERN.test(stripped) ? "" : cleaned;
}

/** Normalize a non-empty movie code/carNum while rejecting placeholders.
 * @param {unknown} rawCode
 * @returns {string}
 */
function normalizeValidScrapeCode(rawCode) {
    const raw = cleanMetaText(rawCode);
    if (!raw || INVALID_CODE_PATTERN.test(raw)) return "";
    const normalized = normalizeMovieCarNum(raw);
    if (!normalized || INVALID_CODE_PATTERN.test(normalized)) return "";
    return normalized;
}

/** Parse normalized YYYY-MM-DD date and YYYY year from metadata fields.
 * @param {unknown} rawDate
 * @param {unknown} rawYear
 * @returns {{date: string, year: string}}
 */
function parseScrapeDate(rawDate, rawYear) {
    const str = cleanMetaText(rawDate);
    if (str) {
        const separated = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[T\s])/);
        const compact = separated ? null : str.match(/^(\d{4})(\d{2})(\d{2})$/);
        const match = separated || compact;
        if (match) {
            const yearNum = Number(match[1]);
            const monthNum = Number(match[2]);
            const dayNum = Number(match[3]);
            if (yearNum >= 1900 && yearNum <= 2100 && monthNum >= 1 && monthNum <= 12 && dayNum >= 1 && dayNum <= 31) {
                return {
                    date: `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`,
                    year: match[1],
                };
            }
        }
    }
    const yearCandidate = str || cleanMetaText(rawYear);
    const yearMatch = yearCandidate.match(/^(\d{4})$/);
    if (yearMatch) {
        const yearNum = Number(yearMatch[1]);
        if (yearNum >= 1900 && yearNum <= 2100) {
            return { date: "", year: yearMatch[1] };
        }
    }
    return { date: "", year: "" };
}

/** Normalize actor/tag lists from arrays or delimited strings, preserving order and uniqueness.
 * @param {unknown} source
 * @returns {string[]}
 */
function normalizeMetaStringList(source) {
    /** @type {string[]} */
    const result = [];
    const seen = new Set();
    const pushItem = (/** @type {unknown} */ value) => {
        const text = cleanMetaText(value);
        if (!text || seen.has(text)) return;
        seen.add(text);
        result.push(text);
    };
    if (Array.isArray(source)) {
        for (const item of source) {
            pushItem(item && typeof item === "object" && "name" in item ? item.name : item);
        }
    } else if (typeof source === "string" && source.trim()) {
        for (const part of source.split(/[,、;/|]+/)) {
            pushItem(part);
        }
    }
    return result;
}

/** Parse and validate raw scrape metadata into normalized NFO fields.
 * @param {unknown} meta
 */
function normalizeScrapeMetadata(meta) {
    if (!meta || typeof meta !== "object" || Array.isArray(meta)) return null;
    const record = /** @type {Record<string, any>} */ (meta);
    const code = normalizeValidScrapeCode(record.code ?? record.carNum);
    if (!code) return null;

    const titleZh = cleanUsableTitle(record.titleZh ?? record.titlezh, code);
    const title = cleanUsableTitle(record.title, code);
    const originalTitle = cleanUsableTitle(record.originalTitle, code);
    const actors = normalizeMetaStringList(record.actors ?? record.actor ?? record.actress);
    const maker = cleanMetaText(record.maker ?? record.studio);
    const studio = cleanMetaText(record.studio) || maker;
    const series = cleanMetaText(record.series);
    const { date, year } = parseScrapeDate(record.date ?? record.releaseDate, record.year);
    const tags = normalizeMetaStringList(record.tags);
    const durationNum = Number(record.duration);
    const duration = Number.isFinite(durationNum) && durationNum > 0 ? Math.round(durationNum) : 0;
    const ratingNum = Number(record.score ?? record.rating);
    const rating = Number.isFinite(ratingNum) && ratingNum > 0 ? ratingNum : 0;

    const hasSubstantiveField = Boolean(
        titleZh
        || title
        || originalTitle
        || actors.length > 0
        || maker
        || series
        || date
        || year
        || tags.length > 0
        || duration > 0,
    );

    return {
        code,
        titleZh,
        title,
        originalTitle,
        actors,
        maker,
        studio,
        series,
        date,
        year,
        tags,
        duration,
        rating,
        hasSubstantiveField,
    };
}

/** Determine whether metadata has a valid code and at least one non-placeholder substantive field.
 * @param {unknown} meta
 * @returns {boolean}
 */
export function hasUsableScrapeMetadata(meta) {
    const parsed = normalizeScrapeMetadata(meta);
    return Boolean(parsed && parsed.hasSubstantiveField);
}

/** Build a UTF-8 Kodi/Emby/Jellyfin movie.nfo XML document, or null when metadata is insufficient.
 * @param {unknown} meta
 * @param {{artwork?: {poster?: unknown, thumb?: unknown, fanart?: unknown} | null}} [options]
 * @returns {string | null}
 */
export function build115MovieNfoXml(meta, options = {}) {
    const parsed = normalizeScrapeMetadata(meta);
    if (!parsed || !parsed.hasSubstantiveField) return null;

    const displayTitle = parsed.titleZh || parsed.title || parsed.originalTitle || parsed.code;
    const originalTitle = parsed.originalTitle || parsed.title;
    const lines = [
        '<?xml version="1.0" encoding="utf-8" standalone="yes"?>',
        "<movie>",
        `  <title>${escapeXml(displayTitle)}</title>`,
    ];

    if (originalTitle) lines.push(`  <originaltitle>${escapeXml(originalTitle)}</originaltitle>`);
    lines.push(
        `  <sorttitle>${escapeXml(parsed.code)}</sorttitle>`,
        `  <num>${escapeXml(parsed.code)}</num>`,
        `  <id>${escapeXml(parsed.code)}</id>`,
        `  <uniqueid type="jhs" default="true">${escapeXml(parsed.code)}</uniqueid>`,
    );

    if (parsed.date) {
        lines.push(
            `  <premiered>${escapeXml(parsed.date)}</premiered>`,
            `  <releasedate>${escapeXml(parsed.date)}</releasedate>`,
        );
    }
    if (parsed.year) lines.push(`  <year>${escapeXml(parsed.year)}</year>`);
    if (parsed.duration > 0) lines.push(`  <runtime>${parsed.duration}</runtime>`);
    if (parsed.rating > 0) lines.push(`  <rating>${parsed.rating}</rating>`);
    if (parsed.studio) lines.push(`  <studio>${escapeXml(parsed.studio)}</studio>`);
    if (parsed.maker) lines.push(`  <maker>${escapeXml(parsed.maker)}</maker>`);
    if (parsed.series) {
        lines.push("  <set>", `    <name>${escapeXml(parsed.series)}</name>`, "  </set>");
    }

    for (const tag of parsed.tags) {
        lines.push(`  <tag>${escapeXml(tag)}</tag>`);
    }
    for (const tag of parsed.tags) {
        lines.push(`  <genre>${escapeXml(tag)}</genre>`);
    }
    for (const actor of parsed.actors) {
        lines.push("  <actor>", `    <name>${escapeXml(actor)}</name>`, "    <type>Actor</type>", "  </actor>");
    }

    const hasArtworkOption = Boolean(options && typeof options === "object" && "artwork" in options && options.artwork !== undefined);
    const artworkInput = hasArtworkOption && options.artwork && typeof options.artwork === "object"
        ? options.artwork
        : null;
    const posterName = hasArtworkOption
        ? (artworkInput ? cleanMetaText(artworkInput.poster === undefined ? "poster.jpg" : artworkInput.poster) : "")
        : "poster.jpg";
    const thumbName = hasArtworkOption
        ? (artworkInput ? cleanMetaText(artworkInput.thumb) : "")
        : "thumb.jpg";
    const fanartName = hasArtworkOption
        ? (artworkInput ? cleanMetaText(artworkInput.fanart === undefined ? "fanart.jpg" : artworkInput.fanart) : "")
        : "fanart.jpg";

    if (posterName) lines.push(`  <thumb aspect="poster">${escapeXml(posterName)}</thumb>`);
    if (thumbName) lines.push(`  <thumb aspect="landscape">${escapeXml(thumbName)}</thumb>`);
    if (fanartName) {
        lines.push("  <fanart>", `    <thumb>${escapeXml(fanartName)}</thumb>`, "  </fanart>");
    }

    lines.push("</movie>");
    return lines.join("\n");
}

/** Plan NFO and artwork filenames for either standalone movie directories or shared/flattened directories.
 * @param {{
 *   videoNames?: unknown,
 *   flattened?: boolean,
 *   isSharedDir?: boolean,
 *   enableThumb?: boolean,
 *   enableExtrafanart?: boolean,
 *   extrafanartCount?: unknown,
 * }} [options]
 * @returns {ScrapeFilenamePlan}
 */
export function plan115ScrapeFilenames(options = {}) {
    const {
        videoNames = [],
        flattened = false,
        isSharedDir = false,
        enableThumb = false,
        enableExtrafanart = false,
        extrafanartCount = 6,
    } = options && typeof options === "object" ? options : {};

    const stems = collectVideoStems(videoNames);
    if (!stems.length) {
        return {
            mode: "empty",
            nfo: [],
            poster: [],
            fanart: [],
            thumb: [],
            extrafanart: [],
        };
    }

    if (flattened === true || isSharedDir === true) {
        return {
            mode: "companion",
            nfo: stems.map((stem) => `${stem}.nfo`),
            poster: stems.map((stem) => `${stem}-poster.jpg`),
            fanart: stems.map((stem) => `${stem}-fanart.jpg`),
            thumb: enableThumb ? stems.map((stem) => `${stem}-thumb.jpg`) : [],
            extrafanart: [],
        };
    }

    const fanartLimit = enableExtrafanart === true ? clampExtrafanartCount(extrafanartCount) : 0;
    const extrafanart = [];
    for (let index = 1; index <= fanartLimit; index += 1) {
        extrafanart.push(`extrafanart/fanart${index}.jpg`);
    }

    return {
        mode: "folder",
        nfo: ["movie.nfo"],
        poster: ["poster.jpg"],
        fanart: ["fanart.jpg"],
        thumb: enableThumb ? ["thumb.jpg"] : [],
        extrafanart,
    };
}

/**
 * @typedef {Object} PortraitCropRect
 * @property {boolean} crop
 * @property {number} sx
 * @property {number} sy
 * @property {number} sw
 * @property {number} sh
 * @property {number} width
 * @property {number} height
 */

/** Compute 3:4.26 portrait crop geometry (passthrough for portrait, center for FC2, right-aligned for regular).
 * @param {{width?: unknown, height?: unknown, code?: unknown}} input
 * @returns {PortraitCropRect}
 */
export function computePortraitCropRect(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw new TypeError("computePortraitCropRect requires a dimensions object");
    }
    const { width, height, code = "" } = input;
    if (
        typeof width !== "number"
        || typeof height !== "number"
        || !Number.isFinite(width)
        || !Number.isFinite(height)
        || width <= 0
        || height <= 0
    ) {
        throw new TypeError("Image width and height must be positive finite numbers");
    }

    if (height > width) {
        return {
            crop: false,
            sx: 0,
            sy: 0,
            sw: width,
            sh: height,
            width,
            height,
        };
    }

    const sh = height;
    const sw = Math.max(1, Math.min(width, Math.round(height * PORTRAIT_ASPECT_RATIO)));
    const normalizedCode = normalizeMovieCarNum(code) || String(code ?? "").trim();
    const sx = is115Fc2Code(normalizedCode)
        ? Math.max(0, Math.round((width - sw) / 2))
        : Math.max(0, width - sw);

    return {
        crop: true,
        sx,
        sy: 0,
        sw,
        sh,
        width: sw,
        height: sh,
    };
}

/** Build a safe companion cover filename (`<stem>.jpg`) matching `isSafeAssetFilename` constraints.
 * @param {unknown} videoName
 * @param {unknown} [carNum]
 * @returns {string}
 */
export function buildCompanionCoverFilename(videoName, carNum = "") {
    const primaryStem = extractSafeVideoStem(videoName);
    const fallbackStem = sanitize115Segment(String(carNum ?? "").normalize("NFKC")).replace(/[. ]+$/, "");
    const candidate = primaryStem || (fallbackStem && fallbackStem !== "." && fallbackStem !== ".." ? fallbackStem : "");
    const truncated = candidate ? truncateSafeStem(candidate, COMPANION_COVER_MAX_STEM_LENGTH) : "";
    return `${truncated || "cover"}.jpg`;
}
