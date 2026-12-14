// @ts-check

import { normalizeCarNum } from "./constants.js";
import { extractWesternReleaseCode } from "./movie-identity.js";
import {
    ONE115_MGSTAGE_PREFIX_MAP,
    ONE115_SUBTITLE_EXTENSIONS,
    ONE115_UNCENSORED_SOURCE_ALIASES,
    ONE115_VIDEO_EXTENSIONS,
    extract115CodePrefix,
    render115TemplateString,
    sanitize115Segment,
    strip115CodeFromTitle,
    strip115WatermarkNoise,
} from "./one-one-five-file-identity.js";

export {
    ONE115_MGSTAGE_PREFIX_MAP,
    ONE115_SUBTITLE_EXTENSIONS,
    ONE115_UNCENSORED_SOURCE_ALIASES,
    ONE115_VIDEO_EXTENSIONS,
    sanitize115Segment,
    strip115WatermarkNoise,
    strip115CodeFromTitle as stripCodeFromTitle,
};

/** Fixed canonical suffix ordering: C > 8K > 4K > 1440P > 1080P > 720P > VR > 60FPS > 120FPS > LTX > 破解 > 流出 (artwork and cd* are appended in `artwork > cd*` order by `sort115SuffixTags`). @type {readonly string[]} */
export const SUFFIX_ORDER = Object.freeze([
    "C", "8K", "4K", "1440P", "1080P", "720P", "VR", "60FPS", "120FPS", "LTX", "破解", "流出",
]);

const SUFFIX_ORDER_INDEX = new Map(SUFFIX_ORDER.map((tag, index) => [tag, index]));

const ARTWORK_ENGLISH_TOKENS = new Set([
    "poster", "cover", "fanart", "folder", "thumb", "thumbnail",
    "backdrop", "banner", "logo", "clearlogo", "disc", "discart", "landscape", "keyart",
]);
const ARTWORK_CJK_TOKENS = Object.freeze(["预览图", "剧照", "海报", "封面", "预览"]);

const NON_CODE_PREFIXES = new Set([
    "HD", "FHD", "UHD", "SD", "VR", "AV", "AVC", "HEVC", "AAC", "AC3", "DTS", "FLAC",
    "WEB", "WEBDL", "WEBRIP", "BLURAY", "BDRIP", "DVD", "BD", "ISO", "MP4", "MKV", "AVI",
    "MOV", "FLV", "WMV", "TS", "M2TS", "M4V", "RMVB", "WEBM", "MPG", "MPEG", "SRT", "ASS",
    "SSA", "VTT", "SUB", "JPG", "JPEG", "PNG", "WEBP", "CD", "PART", "DISC", "VOL", "EP",
    "FPS", "X264", "X265", "H264", "H265", "CHS", "CHT", "CN", "GB", "BIG5", "SUBBED",
    "UNCENSORED", "LEAK", "LEAKED", "LTX", "4K", "8K", "2160P", "1440P", "1080P", "720P", "480P",
    "60FPS", "120FPS", "GG5", "THZ", "SIS001", "T66Y", "98T", "1024",
]);

const RESOLUTION_NUMBERS = new Set(["2160", "1440", "1080", "720", "480"]);
const MEDIA_OR_ARCHIVE_EXTS = new Set([
    ...ONE115_VIDEO_EXTENSIONS,
    ...ONE115_SUBTITLE_EXTENSIONS,
    "jpg", "jpeg", "png", "webp", "gif", "bmp", "tiff", "svg", "ico",
    "nfo", "txt", "md", "json", "xml", "csv", "log", "url", "html", "htm",
    "torrent", "zip", "rar", "7z", "tar", "gz", "iso", "pdf", "doc", "docx",
    "xls", "xlsx", "exe", "apk", "mp3", "flac", "aac", "wav", "m4a", "ogg",
    "lrc", "cue", "idx", "sup", "bin", "dat",
]);

/** @param {string} value */
function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** @param {string} rawName @param {{isFolder?: boolean}} [options] */
function splitNameAndExt(rawName, options = {}) {
    const str = String(rawName ?? "").trim();
    if (options.isFolder) return { stem: str, ext: "" };
    const dotIndex = str.lastIndexOf(".");
    if (dotIndex <= 0 || dotIndex === str.length - 1) return { stem: str, ext: "" };
    const ext = str.slice(dotIndex);
    const extLower = ext.slice(1).toLowerCase();
    // Only split genuine file extensions; ignore numeric suffixes (.09), resolutions (.1080p/.4k), codecs (.x265/.hevc), and TLDs (.com).
    if (!MEDIA_OR_ARCHIVE_EXTS.has(extLower)) {
        return { stem: str, ext: "" };
    }
    return { stem: str.slice(0, dotIndex), ext };
}

/** @param {string} text */
function normalizeTextForParse(text) {
    return String(text ?? "")
        .normalize("NFKC")
        .replace(/[‐‑‒–—―﹘﹣－]/g, "-")
        .replace(/urn:btih:[a-z0-9]+/gi, " ")
        .replace(/\|(?:\d{6,}|[a-f0-9]{32})(?=\|)/gi, "| ");
}

/** @param {unknown} value @returns {boolean} */
export function is115Fc2Code(value) {
    return /^FC2(?:-?PPV)?-\d+$/i.test(String(value ?? "").trim());
}

/** @param {string} code @returns {string} */
function normalizeCodeValue(code) {
    const trimmed = String(code ?? "").trim();
    if (!trimmed || /^(?:N\/?A|NONE|UNKNOWN|UNDEFINED|NULL|未知|暂无|无|[-?]+)$/i.test(trimmed)) return "";
    const fc2Match = trimmed.match(/^FC2[-_.\s]*(?:PPV[-_.\s]*)?(\d+)$/i);
    if (fc2Match) return `FC2-PPV-${fc2Match[1]}`;
    const mgsPrefixed = trimmed.match(/^(\d{3})([A-Z]{2,10})[-_.\s]*(\d{2,6})$/i);
    if (mgsPrefixed && ONE115_MGSTAGE_PREFIX_MAP[mgsPrefixed[2].toUpperCase()] === `${mgsPrefixed[1]}${mgsPrefixed[2].toUpperCase()}`) {
        return `${mgsPrefixed[1]}${mgsPrefixed[2].toUpperCase()}-${mgsPrefixed[3]}`;
    }
    return normalizeCarNum(trimmed) || trimmed.toUpperCase();
}

/** Extract normalized local movie code from a filename (supporting MGS 20-group, 6-digit uncensored aliases, FC2, Tokyo-Hot, Western dates).
 * @param {unknown} fileName
 * @returns {string}
 */
export function extractLocal115Code(fileName) {
    const { stem } = splitNameAndExt(String(fileName ?? ""));
    const cleaned = strip115WatermarkNoise(normalizeTextForParse(stem));
    if (!cleaned) return "";

    const western = extractWesternReleaseCode(cleaned);
    if (western) return western;

    const tokyoHot = cleaned.match(/Tokyo[-_\s.]*Hot[-_\s.]*n?(\d{3,5})(?=$|[^0-9])/i);
    if (tokyoHot) return `Tokyo-Hot-n${tokyoHot[1].padStart(4, "0")}`;

    const fc2Patterns = [
        /FC2[-_\s.]*PPV[-_\s.]*(\d{4,9})(?=$|[^0-9])/i,
        /FC2PPV[-_\s.]*(\d{4,9})(?=$|[^0-9])/i,
        /FC2[-_\s.]*(\d{4,9})(?=$|[^0-9])/i,
        /(?<![A-Z0-9])PPV[-_\s.]*(\d{5,9})(?=$|[^0-9])/i,
    ];
    for (const pattern of fc2Patterns) {
        const match = cleaned.match(pattern);
        if (match) return `FC2-PPV-${match[1]}`;
    }

    const sixDigit = cleaned.match(/(?:^|[^0-9])(\d{6})[-_\s.](\d{2,4})(?=$|[^A-Za-z0-9])/);
    if (sixDigit) {
        const upper = cleaned.toUpperCase();
        if (/\b(?:1PON|1PONDO)\b|1PONDO|1PON/i.test(upper)) return `${sixDigit[1]}_${sixDigit[2]}-1Pondo`;
        if (/\b(?:CARIB|CARIBBEANCOM)\b|CARIBBEANCOM|CARIB/i.test(upper)) return `${sixDigit[1]}-${sixDigit[2]}-Carib`;
        if (/\b(?:PACO|PACOPACOMAMA)\b|PACOPACOMAMA|PACO/i.test(upper)) return `${sixDigit[1]}_${sixDigit[2]}-Paco`;
        if (/\b(?:10MU|10MUSUME)\b|10MUSUME|10MU/i.test(upper)) return `${sixDigit[1]}_${sixDigit[2]}-10mu`;
        if (/HEYDOUGA/i.test(upper)) return `${sixDigit[1]}-${sixDigit[2]}-Heydouga`;
        return `${sixDigit[1]}-${sixDigit[2]}`;
    }

    const upper = cleaned.toUpperCase();
    for (const [barePrefix, mappedPrefix] of Object.entries(ONE115_MGSTAGE_PREFIX_MAP)) {
        if (mappedPrefix !== barePrefix) {
            const numberedMatch = upper.match(new RegExp(`(?<![A-Z0-9])${escapeRegex(mappedPrefix)}[-_\\s.]*(\\d{2,6})(?=$|[^0-9])`));
            if (numberedMatch) return `${mappedPrefix}-${numberedMatch[1]}`;
        }
        const bareMatch = upper.match(new RegExp(`(?<![A-Z0-9])${escapeRegex(barePrefix)}[-_\\s.]*(\\d{2,6})(?=$|[^0-9])`));
        if (bareMatch) return `${mappedPrefix}-${bareMatch[1]}`;
    }

    const numericPrefixed = upper.match(/(?<![A-Z0-9])(\d{2,4})([A-Z]{2,10})[-_\s.]*(\d{2,6})(?=$|[^0-9])/);
    if (numericPrefixed && !NON_CODE_PREFIXES.has(numericPrefixed[2])) {
        return `${numericPrefixed[1]}${numericPrefixed[2]}-${numericPrefixed[3]}`;
    }

    const genericPattern = /(?<![A-Z0-9])([A-Z]{2,12})[-_\s.]*(\d{2,7})(?=$|[^0-9])/g;
    for (const match of upper.matchAll(genericPattern)) {
        const prefix = match[1];
        const digits = match[2];
        if (NON_CODE_PREFIXES.has(prefix)) continue;
        const tail = upper.slice((match.index ?? 0) + match[0].length, (match.index ?? 0) + match[0].length + 3);
        if (RESOLUTION_NUMBERS.has(String(Number(digits))) && /^(?:P|I|FPS)/i.test(tail)) continue;
        return `${prefix}-${digits}`;
    }

    return "";
}

/** Sort suffix tags according to SUFFIX_ORDER, artwork tokens, and trailing cd* / sp* disc tokens.
 * @param {readonly string[]} tags
 * @returns {string[]}
 */
export function sort115SuffixTags(tags) {
    const unique = [...new Set((Array.isArray(tags) ? tags : []).filter(Boolean))];
    return unique.sort((left, right) => {
        const leftDisc = /^(?:cd|sp)/i.test(left);
        const rightDisc = /^(?:cd|sp)/i.test(right);
        if (leftDisc || rightDisc) {
            if (leftDisc !== rightDisc) return leftDisc ? 1 : -1;
            return left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" });
        }
        const leftIdx = SUFFIX_ORDER_INDEX.get(left) ?? 999;
        const rightIdx = SUFFIX_ORDER_INDEX.get(right) ?? 999;
        if (leftIdx !== rightIdx) return leftIdx - rightIdx;
        return 0;
    });
}

/** @param {string} code */
function buildCodeSearchRegex(code) {
    if (!code) return null;
    const fc2 = code.match(/^FC2[-_.\s]*(?:PPV[-_.\s]*)?0*(\d+)$/i);
    if (fc2) {
        return new RegExp(`(?:FC2[-_.\\s]*(?:PPV[-_.\\s]*)?|PPV[-_.\\s]*)0*${escapeRegex(fc2[1])}(?![0-9])`, "i");
    }
    const mgsMatch = code.match(/^(\d{3})([A-Z]{2,10})-(\d{2,6})$/i);
    if (mgsMatch) {
        const bare = `${escapeRegex(mgsMatch[2])}[-_.\\s]*0*${escapeRegex(String(Number(mgsMatch[3])))}`;
        const full = `${escapeRegex(mgsMatch[1])}${bare}`;
        return new RegExp(`(?:${full}|${bare})(?![0-9])`, "i");
    }
    const std = code.match(/^([A-Z]+)-(\d+)$/i);
    if (std) {
        return new RegExp(`${escapeRegex(std[1])}[-_.\\s]*0*${escapeRegex(String(Number(std[2])))}`, "i");
    }
    return new RegExp(escapeRegex(code).replace(/[-_]/g, "[-_.\\s]*"), "i");
}

const BARE_DISC_MAX_NUMBER = 15;
const BARE_DISC_TRAILING_PATTERN = new RegExp(
    "^(?:[\\s\\]】)）]*$|[-_.\\s\\[\\]()【】（）]+(?:"
    + "(?:中文字幕|中文版|中字|中文|硬字幕|内嵌字幕|字幕|简中|繁中|雙語|双语|內封|内封|內嵌|内嵌|外掛|外挂|破解|无码|無碼|流出|预览图|剧照|海报|封面|预览)(?=$|[^A-Za-z0-9\\p{Script=Han}])"
    + "|(?:(?:8K|4K|2160P|1440P|1080P|720P|UHD|FHD|HD)(?:(?:30|60|120)(?:FPS)?|(?:UC|CU|UNC|CHS|CHT|CH|C|U))?|3840[x×*]2160|1920[x×*]1080|1280[x×*]720)(?=$|[^A-Za-z0-9]|[\\u4e00-\\u9fff])"
    + "|(?:60|120)\\s*FPS(?=$|[^A-Za-z0-9])"
    + "|(?:LTX|VR|UC|CU|UNC|CHS|CHT|CH|C|U|UN|BIG5|CHINESE|SUBTITLE|SUBBED|HACK|CRACK|UNCENSORED|UNCENSOR|RESTORED|LEAK|LEAKED|HEVC|AVC|X264|X265|H\\.?264|H\\.?265)(?=$|[^A-Za-z0-9])"
    + "|(?:poster|cover|fanart|folder|thumb|thumbnail|backdrop|banner|logo|clearlogo|disc|discart|landscape|keyart)(?=$|[^A-Za-z0-9])"
    + "))",
    "iu",
);

/** @param {string} stem @param {string} code @returns {string} */
function extractOrganizeDisc(stem, code) {
    const codeRegex = buildCodeSearchRegex(code);
    if (codeRegex) {
        const explicitAfterCode = stem.match(new RegExp(`${codeRegex.source}[-_.\\s\\[\\](){}]*(?:part|pt|cd|disc|vol|volume|ep)[-_.\\s\\[\\](){}]*0*(\\d{1,3}|[ab])(?=$|[^A-Za-z0-9])`, "i"));
        if (explicitAfterCode) {
            const val = /^\d+$/.test(explicitAfterCode[1]) ? String(Number(explicitAfterCode[1])) : explicitAfterCode[1].toLowerCase();
            return `cd${val}`;
        }
        // Bare disc tokens without an explicit keyword must attach via - / _ / . and end at EOS or a known tech/artwork tag so spaces, units (GB/FPS), and title words never become cd*.
        const bareAfterCode = stem.match(new RegExp(`${codeRegex.source}[-_.]+0*(\\d{1,2}|[ab])(?=$|[^A-Za-z0-9])`, "i"));
        if (bareAfterCode) {
            const afterDisc = stem.slice((bareAfterCode.index ?? 0) + bareAfterCode[0].length);
            const rawToken = bareAfterCode[1];
            const isNumeric = /^\d+$/.test(rawToken);
            const numericVal = isNumeric ? Number(rawToken) : 0;
            if ((!isNumeric || (numericVal >= 1 && numericVal <= BARE_DISC_MAX_NUMBER)) && BARE_DISC_TRAILING_PATTERN.test(afterDisc)) {
                return `cd${isNumeric ? String(numericVal) : rawToken.toLowerCase()}`;
            }
        }
    }
    const standalone = stem.match(/(?:^|[^A-Za-z0-9])(?:part|pt|cd|disc|vol|volume|ep)[-_. \s\[\](){}]*0*(\d{1,3}|[ab])(?=$|[^A-Za-z0-9])/i);
    if (standalone) {
        const val = /^\d+$/.test(standalone[1]) ? String(Number(standalone[1])) : standalone[1].toLowerCase();
        return `cd${val}`;
    }
    return "";
}

/** @param {string} stem */
function detectArtworkToken(stem) {
    const withoutDiscs = stem.replace(/(?:^|[^A-Za-z0-9])(?:disc|cd)[-_\s]*\d+/gi, " ");
    const english = withoutDiscs.toLowerCase().split(/[^a-z0-9]+/).find((token) => ARTWORK_ENGLISH_TOKENS.has(token));
    if (english) return english;
    return ARTWORK_CJK_TOKENS.find((token) => withoutDiscs.includes(token)) || "";
}

/** Detect normalized, mutually-exclusive, canonically ordered suffix tags from a filename.
 * @param {unknown} fileName
 * @param {unknown} [code]
 * @param {{forceLtx?: boolean, includeDisc?: boolean}} [options]
 * @returns {string[]}
 */
export function detect115SuffixTags(fileName, code = "", options = {}) {
    const { stem } = splitNameAndExt(String(fileName ?? ""));
    const cleaned = strip115WatermarkNoise(normalizeTextForParse(stem));
    if (!cleaned) return [];

    const resolvedCode = normalizeCodeValue(String(code ?? "")) || extractLocal115Code(fileName);
    const codeRegex = buildCodeSearchRegex(resolvedCode);
    const codeMatch = codeRegex ? codeRegex.exec(cleaned) : null;
    const withoutCode = codeMatch
        ? `${cleaned.slice(0, codeMatch.index)} ${cleaned.slice(codeMatch.index + codeMatch[0].length)}`
        : cleaned;
    const afterCode = codeMatch ? cleaned.slice(codeMatch.index + codeMatch[0].length) : cleaned;

    /** @type {Set<string>} */
    const found = new Set();
    const hasLtx = Boolean(options.forceLtx) || /(?:^|[^A-Za-z0-9])ltx(?=$|[^A-Za-z0-9])/i.test(withoutCode);
    if (hasLtx) found.add("LTX");

    if (/(?:中字|硬字幕|内嵌字幕|字幕|简中|繁中|雙語|双语|內封|内封|內嵌|内嵌|外掛|外挂)|(?<!\p{Script=Han})(?:中文字幕|中文版|中文)(?=$|[^A-Za-z0-9\p{Script=Han}])|(?<![A-Za-z0-9])(?:chs|cht|big5|chinese|subtitle|subbed)(?![A-Za-z0-9])|(?<![A-Za-z0-9])(?<!\d\s*)gb(?![A-Za-z0-9])/iu.test(withoutCode)) {
        found.add("C");
    }
    if (!hasLtx && (/(?:破解|无码|無碼)|(?<![A-Za-z0-9])(?:hack|crack|uncensored|uncensor|restored)(?![A-Za-z0-9])/i.test(withoutCode))) {
        found.add("破解");
    }
    if (/(?:流出)|(?<![A-Za-z0-9])(?:leak|leaked)(?![A-Za-z0-9])/i.test(withoutCode)) found.add("流出");
    if (/(?:^|[^A-Za-z0-9])vr(?=$|[^A-Za-z0-9])/i.test(withoutCode)) found.add("VR");

    /** @type {Record<string, string>} */
    const compactResMap = { "8k": "8K", "4k": "4K", "2160p": "4K", uhd: "4K", "1440p": "1440P", "1080p": "1080P", fhd: "1080P", "720p": "720P", hd: "720P" };
    let afterCompactSafe = afterCode;
    let compactPending720 = false;
    if (resolvedCode) {
        const compactRegex = /(?:^|([-_.\s\[\](){}【】（）]))(8K|4K|2160P|1440P|1080P|720P|FHD|UHD|HD)(UC|CU|UNC|CHS|CHT|CH|C|U)(?=$|[^A-Za-z0-9])/gi;
        afterCompactSafe = afterCode.replace(compactRegex, (_, sep = "", res, suffix) => {
            const mapped = compactResMap[res.toLowerCase()];
            if (mapped === "720P") compactPending720 = true;
            else if (mapped) found.add(mapped);
            return `${sep || " "}${suffix}`;
        });
    }

    if (/(?:^|[^A-Za-z0-9])8k(?=$|[^A-Za-z0-9])/i.test(withoutCode)) found.add("8K");
    if (/(?:^|[^A-Za-z0-9])(?:4k|2160p|uhd|3840[x×*]2160)(?=$|[^A-Za-z0-9]|[\u4e00-\u9fff])/i.test(withoutCode)) found.add("4K");
    if (/(?:^|[^A-Za-z0-9])1440p(?=$|[^A-Za-z0-9])/i.test(withoutCode)) found.add("1440P");
    if (/(?:^|[^A-Za-z0-9])(?:1080p|fhd|1920[x×*]1080)(?=$|[^A-Za-z0-9])/i.test(withoutCode)) found.add("1080P");
    if ((compactPending720 || /(?:^|[^A-Za-z0-9])(?:720p|hd|1280[x×*]720)(?=$|[^A-Za-z0-9])/i.test(withoutCode))
        && !found.has("8K") && !found.has("4K") && !found.has("1440P") && !found.has("1080P")) {
        found.add("720P");
    }

    if (/(?:^|[^A-Za-z0-9])60\s*fps(?=$|[^A-Za-z0-9])/i.test(withoutCode)) found.add("60FPS");
    if (/(?:^|[^A-Za-z0-9])120\s*fps(?=$|[^A-Za-z0-9])/i.test(withoutCode)) found.add("120FPS");

    const stuckResFps = withoutCode.match(/(?:^|[^A-Za-z0-9])(8k|4k|2160p|1440p|1080p|fhd|720p|uhd)(60|120)(?:\s*fps)?(?=$|[^A-Za-z0-9])/i);
    if (stuckResFps) {
        const mappedRes = compactResMap[stuckResFps[1].toLowerCase()];
        if (mappedRes) {
            if (mappedRes === "720P" && (found.has("8K") || found.has("4K") || found.has("1440P") || found.has("1080P"))) {
                // Higher resolution suppresses 720P
            } else {
                found.add(mappedRes);
            }
        }
        found.add(`${Number(stuckResFps[2])}FPS`);
    }

    if (resolvedCode) {
        if (/(?:^|[^A-Za-z0-9])(?:uc|cu|unc)(?=$|[^A-Za-z0-9])/i.test(afterCompactSafe)) {
            found.add("C");
            if (!hasLtx) found.add("破解");
        } else {
            if (/(?:^|[^A-Za-z0-9])(?:chs|cht|ch|c)(?=$|[^A-Za-z0-9])(?![-_]\d+(?!\d)(?!(?:k(?=$|[^A-Za-z]|\d)|p(?=$|[^A-Za-z0-9])|\s*fps(?=$|[^A-Za-z0-9])|[x×*]\d)))/i.test(afterCompactSafe)) found.add("C");
            if (!hasLtx && /(?:^|[^A-Za-z0-9])(?:u|un|unc|uncensored|restored)(?=$|[^A-Za-z0-9])/i.test(afterCompactSafe)) {
                found.add("破解");
            }
        }
    }

    const artwork = detectArtworkToken(withoutCode);
    if (artwork) found.add(artwork);

    if (options.includeDisc !== false) {
        const disc = extractOrganizeDisc(cleaned, resolvedCode);
        if (disc) found.add(disc);
    }

    return sort115SuffixTags([...found]);
}

/** @param {unknown} rawDate @returns {string} */
function normalizeDateString(rawDate) {
    const str = String(rawDate ?? "").trim();
    if (!str) return "";
    const separated = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (separated) {
        return `${separated[1]}-${separated[2].padStart(2, "0")}-${separated[3].padStart(2, "0")}`;
    }
    const compact = str.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
    return str;
}

/** @param {unknown} rawActors @param {unknown} rawSingleActor @returns {string[]} */
function normalizeActorList(rawActors, rawSingleActor) {
    const source = rawActors !== undefined && rawActors !== null ? rawActors : rawSingleActor;
    if (Array.isArray(source)) {
        return [...new Set(source.map((item) => sanitize115Segment(typeof item === "object" && item ? item.name : item)).filter(Boolean))];
    }
    if (typeof source === "string" && source.trim()) {
        return [...new Set(source.split(/[,、;/|]+/).map((item) => sanitize115Segment(item)).filter(Boolean))];
    }
    return [];
}

/**
 * @typedef {Object} Template115Fields
 * @property {string} code
 * @property {string} prefix
 * @property {string} c
 * @property {string} crack
 * @property {string} ltx
 * @property {string} leak
 * @property {string} vr
 * @property {string} res
 * @property {string} fps
 * @property {string} disc
 * @property {string} tags
 * @property {string} suffix
 * @property {string} title
 * @property {string} actor
 * @property {string} actors
 * @property {string} maker
 * @property {string} series
 * @property {string} date
 * @property {string} year
 */

/** Build all 18+ normalized template fields from a filename and movie metadata.
 * @param {unknown} fileName
 * @param {Record<string, any>} [meta]
 * @param {{forceLtx?: boolean, verified?: boolean}} [options]
 * @returns {Template115Fields}
 */
export function build115TemplateFields(fileName, meta = {}, options = {}) {
    const rawName = String(fileName ?? "");
    const { ext } = splitNameAndExt(rawName);
    const safeMeta = meta && typeof meta === "object" ? meta : {};
    const explicitVerified = options.verified === false || safeMeta.verified === false ? false : undefined;

    const explicitCode = normalizeCodeValue(safeMeta.code ?? safeMeta.carNum ?? "");
    const detectedCode = explicitVerified === false ? "" : (explicitCode || extractLocal115Code(rawName));
    const verified = explicitVerified !== false && Boolean(detectedCode);
    const code = verified ? detectedCode : "";

    const allTags = code ? detect115SuffixTags(rawName, code, { forceLtx: Boolean(options.forceLtx) }) : [];
    const disc = allTags.find((tag) => /^(?:cd|sp)/i.test(tag)) || "";
    const res = allTags.find((tag) => /^(?:8K|4K|1440P|1080P|720P)$/i.test(tag)) || "";
    const fps = allTags.find((tag) => /^\d+FPS$/i.test(tag)) || "";
    const hasTag = (/** @type {string} */ name) => (allTags.includes(name) ? name : "");

    const actorList = normalizeActorList(safeMeta.actors, safeMeta.actor);
    const date = normalizeDateString(safeMeta.date ?? "");
    const yearMatch = String(safeMeta.year ?? date).match(/\d{4}/);
    const year = yearMatch ? yearMatch[0] : "";
    const prefix = extract115CodePrefix(code);

    /** @type {Template115Fields} */
    const fields = {
        code,
        prefix,
        c: hasTag("C"),
        crack: hasTag("破解"),
        ltx: hasTag("LTX"),
        leak: hasTag("流出"),
        vr: hasTag("VR"),
        res,
        fps,
        disc,
        tags: allTags.join("-"),
        suffix: allTags.map((tag) => `-${tag}`).join(""),
        title: strip115CodeFromTitle(safeMeta.title ?? "", code),
        actor: actorList[0] || "",
        actors: actorList.join("、"),
        maker: sanitize115Segment(safeMeta.maker ?? ""),
        series: sanitize115Segment(safeMeta.series ?? ""),
        date,
        year,
    };

    Object.defineProperties(fields, {
        verified: { value: verified, enumerable: false },
        ext: { value: ext, enumerable: false },
    });
    return fields;
}

/** Render a 115 filename template with separator absorption, illegal char cleanup, and unverified-code protection.
 * @param {unknown} template
 * @param {Record<string, unknown> | null | undefined} fields
 * @param {{ext?: unknown, maxLength?: number, verified?: boolean, allowUnverified?: boolean}} [options]
 * @returns {string}
 */
export function render115Template(template, fields, options = {}) {
    return render115TemplateString(template, fields, options);
}

/** Render a multi-segment directory path template, cascadingly deleting empty variable segments and their preceding static category folders, and stripping variables for FC2.
 * @param {unknown} template
 * @param {Record<string, unknown> | null | undefined} fields
 * @param {{isFc2?: boolean, verified?: boolean, fallbackDir?: string}} [options]
 * @returns {string}
 */
export function render115DirPath(template, fields, options = {}) {
    const safeFields = fields && typeof fields === "object" ? fields : {};
    const code = String(safeFields.code ?? "").trim();
    const isFc2 = options.isFc2 === true || is115Fc2Code(code);
    const isUnverified = options.verified === false || safeFields.verified === false || !code;
    /** @type {Record<string, unknown>} */
    const effectiveFields = isFc2 || isUnverified ? {} : safeFields;

    const rawSegments = String(template ?? "").split("/").map((rawSeg) => {
        const vars = [...rawSeg.matchAll(/\$\{(\w+)\}/g)].map((match) => match[1]);
        const blocked = vars.length > 0 && vars.every((key) => !sanitize115Segment(effectiveFields[key]));
        const staticRemainder = rawSeg.replace(/\$\{\w+\}/g, "").replace(/[^\p{L}\p{N}]/gu, "");
        const pureVar = vars.length > 0 && staticRemainder === "";
        const rendered = blocked ? "" : render115TemplateString(rawSeg, effectiveFields, { allowUnverified: true });
        return { vars, blocked, pureVar, rendered };
    });

    /** @type {Set<number>} */
    const deletedIndices = new Set();
    rawSegments.forEach((seg, index) => {
        if (!seg.blocked) return;
        deletedIndices.add(index);
        const prevIndex = index - 1;
        const prev = rawSegments[prevIndex];
        // Never cascade-delete segment 0 (the root base folder such as "云下载").
        if (seg.pureVar && prevIndex > 0 && prev && prev.vars.length === 0) {
            deletedIndices.add(prevIndex);
        }
    });

    const kept = rawSegments
        .filter((seg, index) => !deletedIndices.has(index) && seg.rendered && seg.rendered !== "." && seg.rendered !== "..")
        .map((seg) => seg.rendered);

    if (kept.length > 0) return kept.join("/");
    return options.fallbackDir ? sanitize115Segment(options.fallbackDir) : "";
}

/** Resolve FC2 folder organization layout based on main video count, other kept file count, flatten setting, and verification state.
 * @param {unknown} code
 * @param {number} videoCount
 * @param {number} [otherKeepCount]
 * @param {{flatten?: boolean, verified?: boolean}} [options]
 * @returns {{mode: "folder" | "flat" | "skip", folderName: string} | null}
 */
export function resolve115Fc2Layout(code, videoCount, otherKeepCount = 0, options = {}) {
    if (options.verified === false) return { mode: "skip", folderName: "" };
    const normalized = normalizeCodeValue(String(code ?? ""));
    if (!is115Fc2Code(normalized)) return null;
    const fc2Code = normalized.toUpperCase();
    const videos = Number(videoCount) || 0;
    const others = Number(otherKeepCount) || 0;
    if (videos >= 2) return { mode: "folder", folderName: `${fc2Code}-CD` };
    if (videos === 1 && others === 0) {
        return options.flatten === true
            ? { mode: "flat", folderName: "" }
            : { mode: "folder", folderName: fc2Code };
    }
    if (videos + others > 0) return { mode: "folder", folderName: fc2Code };
    return { mode: "flat", folderName: "" };
}

/** Resolve target folder name for an FC2 release (empty string when flattened with a single video or skipped).
 * @param {unknown} code
 * @param {{videoCount?: number, otherKeepCount?: number, flatten?: boolean, verified?: boolean}} [options]
 * @returns {string}
 */
export function resolve115Fc2FolderName(code, options = {}) {
    const layout = resolve115Fc2Layout(code, options.videoCount ?? 1, options.otherKeepCount ?? 0, options);
    return layout ? layout.folderName : "";
}

/** Resolve safe rename plan for a single file, guarding unverified codes from being renamed.
 * @param {unknown} fileName
 * @param {Record<string, any>} [meta]
 * @param {{template?: string, forceLtx?: boolean, maxLength?: number, verified?: boolean}} [options]
 * @returns {{rename: boolean, skipped: boolean, reason: string, targetName: string, code: string}}
 */
export function resolve115FileRename(fileName, meta = {}, options = {}) {
    const original = String(fileName ?? "");
    const safeMeta = meta && typeof meta === "object" ? meta : {};
    const fields = build115TemplateFields(original, safeMeta, {
        forceLtx: Boolean(options.forceLtx),
        verified: options.verified === false || safeMeta.verified === false ? false : undefined,
    });
    if (!fields.code) {
        return { rename: false, skipped: true, reason: "unverified", targetName: original, code: "" };
    }
    const { ext } = splitNameAndExt(original);
    const template = String(options.template ?? "${code}${suffix}").trim() || "${code}${suffix}";
    const targetName = render115Template(template, fields, { ext, maxLength: options.maxLength });
    if (!targetName) {
        return { rename: false, skipped: true, reason: "empty-target", targetName: original, code: fields.code };
    }
    return {
        rename: targetName !== original,
        skipped: false,
        reason: "",
        targetName,
        code: fields.code,
    };
}

/** @param {unknown} item */
function readTargetName(item) {
    if (typeof item === "string") return item;
    if (item && typeof item === "object") {
        const record = /** @type {Record<string, unknown>} */ (item);
        if (typeof record.targetName === "string") return record.targetName;
        if (typeof record.newName === "string") return record.newName;
        if (typeof record.nextName === "string") return record.nextName;
        if (typeof record.name === "string") return record.name;
    }
    return "";
}

/** @param {any} item @param {string} nextName */
function writeTargetName(item, nextName) {
    if (typeof item === "string") return nextName;
    if (item && typeof item === "object") {
        if ("targetName" in item) return { ...item, targetName: nextName };
        if ("newName" in item) return { ...item, newName: nextName };
        if ("nextName" in item) return { ...item, nextName: nextName };
        return { ...item, name: nextName };
    }
    return nextName;
}

/** Deduplicate colliding target filenames in the same directory case-insensitively using .01, .02 before the extension while avoiding existing names.
 * @template {string | Record<string, any>} T
 * @param {readonly T[]} items
 * @param {Iterable<string>} [existingNames]
 * @returns {T[]}
 */
export function dedupe115TargetNames(items, existingNames = []) {
    const list = Array.isArray(items) ? items : [];
    const existingSet = new Set(
        Array.from(existingNames ?? [], (name) => String(name ?? "").trim().toLowerCase()).filter(Boolean),
    );
    /** @type {Map<string, number>} */
    const counts = new Map();
    for (const item of list) {
        const key = readTargetName(item).trim().toLowerCase();
        if (!key) continue;
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const occupied = new Set(existingSet);
    return list.map((item) => {
        const rawTarget = readTargetName(item).trim();
        if (!rawTarget) return item;
        const lowerKey = rawTarget.toLowerCase();
        const needsSeq = (counts.get(lowerKey) ?? 0) > 1 || occupied.has(lowerKey);
        if (!needsSeq) {
            occupied.add(lowerKey);
            return /** @type {T} */ (writeTargetName(item, rawTarget));
        }
        const isFolder = Boolean(item && typeof item === "object" && item.isFolder);
        const { stem, ext } = splitNameAndExt(rawTarget, { isFolder });
        let seq = 1;
        let candidate = `${stem}.${String(seq).padStart(2, "0")}${ext}`;
        while (occupied.has(candidate.toLowerCase())) {
            seq += 1;
            candidate = `${stem}.${String(seq).padStart(2, "0")}${ext}`;
        }
        occupied.add(candidate.toLowerCase());
        return /** @type {T} */ (writeTargetName(item, candidate));
    });
}
