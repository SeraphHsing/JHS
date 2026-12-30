// @ts-check

import { extractWesternReleaseCode } from "./movie-identity.js";
import {
    ARTWORK_CJK_TOKENS,
    ARTWORK_ENGLISH_TOKENS,
    BARE_DISC_MAX_NUMBER,
    ONE115_MGSTAGE_PREFIX_MAP,
    ONE115_SUBTITLE_EXTENSIONS,
    ONE115_UNCENSORED_SOURCE_ALIASES,
    ONE115_VIDEO_EXTENSIONS,
    SUFFIX_ORDER,
    build115TemplateFieldsCore,
    buildAlphaDiscContext,
    detect115SuffixTagsCore,
    extractAlphaDiscFromAfterCode,
    extractOrganizeDisc,
    formatDiscToken,
    normalizeCodeValue,
    normalizeTextForParse,
    rank115Candidates,
    render115TemplateString,
    sanitize115Segment,
    sort115SuffixTags,
    splitNameAndExt,
    strip115CodeFromTitle,
    strip115WatermarkNoise,
} from "./one-one-five-file-identity.js";

export {
    ONE115_MGSTAGE_PREFIX_MAP,
    ONE115_SUBTITLE_EXTENSIONS,
    ONE115_UNCENSORED_SOURCE_ALIASES,
    ONE115_VIDEO_EXTENSIONS,
    SUFFIX_ORDER,
    buildAlphaDiscContext,
    extractAlphaDiscFromAfterCode,
    extractOrganizeDisc,
    formatDiscToken,
    sanitize115Segment,
    sort115SuffixTags,
    strip115WatermarkNoise,
    strip115CodeFromTitle as stripCodeFromTitle,
};

const NON_CODE_PREFIXES = new Set([
    "HD", "FHD", "UHD", "SD", "VR", "AV", "AVC", "HEVC", "AAC", "AC3", "DTS", "FLAC",
    "WEB", "WEBDL", "WEBRIP", "BLURAY", "BDRIP", "DVD", "BD", "ISO", "MP4", "MKV", "AVI",
    "MOV", "FLV", "WMV", "TS", "M2TS", "M4V", "RMVB", "WEBM", "MPG", "MPEG", "SRT", "ASS",
    "SSA", "VTT", "SUB", "JPG", "JPEG", "PNG", "WEBP", "CD", "PART", "DISC", "VOL", "EP",
    "FPS", "X264", "X265", "H264", "H265", "CHS", "CHT", "CN", "GB", "BIG5", "SUBBED",
    "UNCENSORED", "LEAK", "LEAKED", "LTX", "4K", "8K", "2160P", "1440P", "1080P", "720P", "480P",
    "60FPS", "120FPS", "GG5", "THZ", "SIS001", "T66Y", "98T", "1024",
    "POSTER", "COVER", "FANART", "FOLDER", "THUMB", "THUMBNAIL", "BACKDROP", "BANNER",
    "LOGO", "CLEARLOGO", "DISCART", "LANDSCAPE", "KEYART",
    "PROMO", "ADS", "QRCODE", "BBS", "FORUM", "IMG", "IMAGE", "PIC", "PICS",
    "PHOTO", "PHOTOS", "PREVIEW", "SAMPLE", "TRAILER",
]);

const RESOLUTION_NUMBERS = new Set(["2160", "1440", "1080", "720", "480"]);
const SINGLE_DIGIT_PSEUDO_PREFIX = /^(?:[KD](?:UHD|FHD|HD|SD|VR|MP4|MKV|AVC|HEVC|AV)|[KD]?(?:HD|FHD|UHD|SD|VR))$/;
const GENERIC_PARENT_FOLDER_NAMES = new Set([
    "全部文件", "根目录", "云下载", "离线下载", "我的接收", "最近上传", "未分类", "杂项", "新建文件夹", "默认", "共享", "收藏", "网盘",
    "downloads", "download", "videos", "video", "movies", "movie", "media", "temp", "tmp", "inbox", "share", "115", "netdisk",
]);

/** @param {string} value */
function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** @param {unknown} value @returns {boolean} */
export function is115Fc2Code(value) {
    return /^FC2(?:-?PPV)?-\d+$/i.test(String(value ?? "").trim());
}

/**
 * Shared collector backing both extractLocal115Code (early return) and extractAllLocal115Codes (deduped full scan).
 * When a conventional media/software whole-string rejection guard is integrated, invoke it right before numericPrefixedPattern.
 * @param {unknown} fileName
 * @param {{ stopAfterFirst?: boolean }} [options]
 * @returns {string[]}
 */
function collectLocal115Codes(fileName, { stopAfterFirst = true } = {}) {
    const { stem } = splitNameAndExt(String(fileName ?? ""));
    const cleaned = strip115WatermarkNoise(normalizeTextForParse(stem));
    if (!cleaned) return [];

    /** @type {string[]} */
    const collected = [];
    /** @type {Set<string>} */
    const seen = new Set();
    /** @type {Array<[number, number]>} */
    const consumedSpans = [];
    const overlapsConsumed = (/** @type {number} */ start, /** @type {number} */ end) => (
        consumedSpans.some(([s, e]) => start < e && end > s)
    );
    const record = (/** @type {string} */ code, /** @type {number} */ start = -1, /** @type {number} */ end = -1) => {
        if (start >= 0 && end > start) {
            if (overlapsConsumed(start, end)) return false;
            consumedSpans.push([start, end]);
        }
        if (!code || seen.has(code)) return false;
        seen.add(code);
        collected.push(code);
        return stopAfterFirst;
    };

    let westernScanText = cleaned;
    while (true) {
        const western = extractWesternReleaseCode(westernScanText);
        if (!western) break;
        let wStart = -1;
        let wEnd = -1;
        const wm = western.match(/^([A-Za-z][A-Za-z0-9]*)\.(\d{4})\.(\d{2})\.(\d{2})$/);
        if (wm) {
            const sep = "[._\\s-]+";
            const westernSpan = westernScanText.match(new RegExp(
                `(?<![A-Za-z0-9])${escapeRegex(wm[1])}${sep}(?:${wm[2]}|${wm[2].slice(2)})${sep}0?${Number(wm[3])}${sep}0?${Number(wm[4])}(?![A-Za-z0-9])`,
                "i",
            ));
            if (westernSpan && westernSpan.index !== undefined) {
                wStart = westernSpan.index;
                wEnd = westernSpan.index + westernSpan[0].length;
            }
        }
        if (record(western, wStart, wEnd)) return collected;
        if (wStart < 0 || wEnd <= wStart) break;
        // Mask matched span with equal-length spaces to preserve coordinates for later Western and non-Western codes.
        westernScanText = `${westernScanText.slice(0, wStart)}${" ".repeat(wEnd - wStart)}${westernScanText.slice(wEnd)}`;
    }

    for (const tokyoHot of cleaned.matchAll(/Tokyo[-_\s.]*Hot[-_\s.]*n?(\d{3,5})(?=$|[^0-9])/gi)) {
        const start = tokyoHot.index ?? -1;
        if (record(`Tokyo-Hot-n${tokyoHot[1].padStart(4, "0")}`, start, start + tokyoHot[0].length)) return collected;
    }

    const fc2Patterns = [
        /FC2[-_\s.]*PPV[-_\s.]*(\d{4,9})(?=$|[^0-9])/gi,
        /FC2PPV[-_\s.]*(\d{4,9})(?=$|[^0-9])/gi,
        /FC2[-_\s.]*(\d{4,9})(?=$|[^0-9])/gi,
        /(?<![A-Z0-9])PPV[-_\s.]*(\d{5,9})(?=$|[^0-9])/gi,
    ];
    for (const pattern of fc2Patterns) {
        for (const match of cleaned.matchAll(pattern)) {
            const start = match.index ?? -1;
            if (record(`FC2-PPV-${match[1]}`, start, start + match[0].length)) return collected;
        }
    }

    const upper = cleaned.toUpperCase();
    const sixDigitMatches = [...cleaned.matchAll(/(?:^|[^0-9])(\d{6})[-_\s.](\d{2,4})(?=$|[^A-Za-z0-9])/g)];
    /** @param {string} text @param {string} d1 @param {string} d2 */
    const formatSixDigitByStudio = (text, d1, d2) => {
        if (/\b(?:1PON|1PONDO)\b|1PONDO|1PON/i.test(text)) return `${d1}_${d2}-1Pondo`;
        if (/\b(?:CARIB|CARIBBEANCOM)\b|CARIBBEANCOM|CARIB/i.test(text)) return `${d1}-${d2}-Carib`;
        if (/\b(?:PACO|PACOPACOMAMA)\b|PACOPACOMAMA|PACO/i.test(text)) return `${d1}_${d2}-Paco`;
        if (/\b(?:10MU|10MUSUME)\b|10MUSUME|10MU/i.test(text)) return `${d1}_${d2}-10mu`;
        if (/HEYDOUGA/i.test(text)) return `${d1}-${d2}-Heydouga`;
        return "";
    };
    const trailingStudioPattern = /^[-_.]*(1PONDO|1PON|CARIBBEANCOM|CARIB|PACOPACOMAMA|PACO|10MUSUME|10MU|HEYDOUGA)(?=$|[^A-Za-z0-9])/i;
    let prevSixDigitSuffixEnd = 0;
    for (let i = 0; i < sixDigitMatches.length; i += 1) {
        const sixDigit = sixDigitMatches[i];
        const start = sixDigit.index ?? -1;
        const end = start + sixDigit[0].length;
        const digitsStart = end - sixDigit[1].length - 1 - sixDigit[2].length;
        const nextMatch = sixDigitMatches[i + 1];
        const nextDigitsStart = nextMatch
            ? (nextMatch.index ?? cleaned.length) + nextMatch[0].length - nextMatch[1].length - 1 - nextMatch[2].length
            : cleaned.length;
        if (start >= 0 && overlapsConsumed(start, end)) {
            prevSixDigitSuffixEnd = Math.max(prevSixDigitSuffixEnd, end);
            continue;
        }
        const leftRaw = cleaned.slice(prevSixDigitSuffixEnd, digitsStart);
        const leftWindow = i === 0 ? leftRaw : leftRaw.trim().split(/\s+/).at(-1) || "";
        const rightRaw = cleaned.slice(end, nextDigitsStart);
        const directTrailing = rightRaw.match(trailingStudioPattern);
        const rightWindow = i === sixDigitMatches.length - 1
            ? rightRaw
            : (directTrailing ? directTrailing[0] : (rightRaw.split(/\s+/)[0] || ""));
        const code = formatSixDigitByStudio(rightWindow, sixDigit[1], sixDigit[2])
            || formatSixDigitByStudio(leftWindow, sixDigit[1], sixDigit[2])
            || `${sixDigit[1]}-${sixDigit[2]}`;
        prevSixDigitSuffixEnd = directTrailing ? end + directTrailing[0].length : end;
        if (record(code, start, prevSixDigitSuffixEnd)) return collected;
    }

    for (const [barePrefix, mappedPrefix] of Object.entries(ONE115_MGSTAGE_PREFIX_MAP)) {
        if (mappedPrefix !== barePrefix) {
            const numberedPattern = new RegExp(`(?<![A-Z0-9])${escapeRegex(mappedPrefix)}[-_\\s.]*(\\d{2,6})(?=$|[^0-9])`, "g");
            for (const numberedMatch of upper.matchAll(numberedPattern)) {
                const start = numberedMatch.index ?? -1;
                if (record(`${mappedPrefix}-${numberedMatch[1]}`, start, start + numberedMatch[0].length)) return collected;
            }
        }
        const barePattern = new RegExp(`(?<![A-Z0-9])${escapeRegex(barePrefix)}[-_\\s.]*(\\d{2,6})(?=$|[^0-9])`, "g");
        for (const bareMatch of upper.matchAll(barePattern)) {
            const start = bareMatch.index ?? -1;
            if (record(`${mappedPrefix}-${bareMatch[1]}`, start, start + bareMatch[0].length)) return collected;
        }
    }

    // Integration seam: apply conventional media/software whole-string rejection guard here so Scene releases never fall through to generic patterns.

    const numericPrefixedPattern = /(?<![A-Z0-9])(\d{1,4})([A-Z]{2,10})[-_\s.]*(\d{2,6})(?=$|[^0-9])/g;
    for (const match of upper.matchAll(numericPrefixedPattern)) {
        const numPrefix = match[1];
        const prefix = match[2];
        const digits = match[3];
        if (NON_CODE_PREFIXES.has(prefix)) continue;
        if (numPrefix.length === 1 && SINGLE_DIGIT_PSEUDO_PREFIX.test(prefix)) continue;
        if (numPrefix.length === 1 && /^[KD][XH]$/.test(prefix) && (digits === "264" || digits === "265")) continue;
        const start = match.index ?? 0;
        const end = start + match[0].length;
        const tail = upper.slice(end, end + 3);
        if (RESOLUTION_NUMBERS.has(String(Number(digits))) && /^(?:P|I|FPS)/i.test(tail)) continue;
        if (record(`${numPrefix}${prefix}-${digits}`, start, end)) return collected;
    }

    const genericPattern = /(?<![A-Z0-9])([A-Z]{2,12})[-_\s.]*(\d{2,7})(?=$|[^0-9])/g;
    for (const match of upper.matchAll(genericPattern)) {
        const prefix = match[1];
        const digits = match[2];
        if (NON_CODE_PREFIXES.has(prefix)) continue;
        const start = match.index ?? 0;
        const end = start + match[0].length;
        const tail = upper.slice(end, end + 3);
        if (RESOLUTION_NUMBERS.has(String(Number(digits))) && /^(?:P|I|FPS)/i.test(tail)) continue;
        if (record(`${prefix}-${digits}`, start, end)) return collected;
    }

    return collected;
}

/** Extract normalized local movie code from a filename (supporting MGS 20-group, 6-digit uncensored aliases, FC2, Tokyo-Hot, Western dates).
 * @param {unknown} fileName
 * @returns {string}
 */
export function extractLocal115Code(fileName) {
    return collectLocal115Codes(fileName, { stopAfterFirst: true })[0] || "";
}

/** Extract all deduplicated normalized movie codes from a filename or folder name.
 * @param {unknown} fileName
 * @returns {string[]}
 */
export function extractAllLocal115Codes(fileName) {
    return collectLocal115Codes(fileName, { stopAfterFirst: false });
}

/** Detect pure numeric video disc part filenames such as `1.mp4`, `01.mp4`, `15.mkv`.
 * @param {unknown} fileName
 * @returns {{ isPart: true, discNumber: number } | null}
 */
export function isPureNumericDiscPart(fileName) {
    const { stem, ext } = splitNameAndExt(String(fileName ?? ""));
    const extLower = ext.slice(1).toLowerCase();
    if (!extLower || !ONE115_VIDEO_EXTENSIONS.includes(extLower)) return null;
    const cleaned = strip115WatermarkNoise(normalizeTextForParse(stem)).trim();
    const match = cleaned.match(/^0*([1-9]\d{0,2})$/);
    if (!match) return null;
    const num = Number(match[1]);
    return num >= 1 && num <= BARE_DISC_MAX_NUMBER ? { isPart: true, discNumber: num } : null;
}

/** Extract a unique movie code from a parent folder name, rejecting generic folders and multi-code names.
 * @param {unknown} parentFolderName
 * @returns {string}
 */
export function extractUniqueParentFolderCode(parentFolderName) {
    const trimmed = String(parentFolderName ?? "").trim();
    if (!trimmed || GENERIC_PARENT_FOLDER_NAMES.has(trimmed.toLowerCase())) return "";
    const codes = extractAllLocal115Codes(trimmed);
    return codes.length === 1 ? codes[0] : "";
}

/** Detect normalized, mutually-exclusive, canonically ordered suffix tags from a filename.
 * @param {unknown} fileName
 * @param {unknown} [code]
 * @param {{forceLtx?: boolean, includeDisc?: boolean, includeTags?: boolean, siblingNames?: readonly string[]}} [options]
 * @returns {string[]}
 */
export function detect115SuffixTags(fileName, code = "", options = {}) {
    const resolvedCode = normalizeCodeValue(String(code ?? "")) || extractLocal115Code(fileName);
    return detect115SuffixTagsCore(fileName, resolvedCode, options);
}

/** Build all 18+ normalized template fields from a filename and movie metadata.
 * @param {unknown} fileName
 * @param {Record<string, any>} [meta]
 * @param {{forceLtx?: boolean, verified?: boolean, includeDisc?: boolean, tags?: readonly string[], siblingNames?: readonly string[]}} [options]
 * @returns {import("./one-one-five-file-identity.js").Template115Fields}
 */
export function build115TemplateFields(fileName, meta = {}, options = {}) {
    const rawName = String(fileName ?? "");
    const safeMeta = meta && typeof meta === "object" ? meta : {};
    const explicitVerified = options.verified === false || safeMeta.verified === false ? false : undefined;
    const explicitCode = normalizeCodeValue(safeMeta.code ?? safeMeta.carNum ?? "");
    const resolvedCode = explicitVerified === false ? "" : (explicitCode || extractLocal115Code(rawName));
    return build115TemplateFieldsCore(rawName, resolvedCode, safeMeta, options);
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

const ARTWORK_TAG_SET = new Set([...ARTWORK_ENGLISH_TOKENS, ...ARTWORK_CJK_TOKENS]);
const SHARED_QUALITY_TAGS = new Set(["C", "破解", "流出", "LTX", "VR"]);
const SENTINEL_TITLE_PATTERN = /^(?:无标题|loading(?:\.\.\.)?|加载中(?:\.\.\.|…)?)$/i;

/** @param {unknown} keptVideos @returns {{name: string, size: number}[]} */
function normalizeKeptVideoEntries(keptVideos) {
    if (!Array.isArray(keptVideos)) return [];
    /** @type {{name: string, size: number}[]} */
    const entries = [];
    for (const item of keptVideos) {
        const name = typeof item === "string"
            ? item.trim()
            : (item && typeof item === "object" ? String(item.name ?? "").trim() : "");
        if (!name) continue;
        const size = item && typeof item === "object" ? (Number(item.size) || 0) : 0;
        entries.push({ name, size });
    }
    return entries;
}

/** @param {string} tag @returns {boolean} */
function isOuterFolderSuffixTag(tag) {
    return Boolean(tag) && !/^(?:cd|sp)/i.test(tag) && !ARTWORK_TAG_SET.has(tag);
}

/** @param {unknown} rawTitle @param {string} [code] @returns {string} */
function stripSentinelTitle(rawTitle, code = "") {
    const trimmed = String(rawTitle ?? "").trim();
    if (!trimmed || SENTINEL_TITLE_PATTERN.test(trimmed)) return "";
    const singleLine = trimmed.replace(/[\r\n]+/g, " ");
    const stripped = sanitize115Segment(code ? strip115CodeFromTitle(singleLine, code) : singleLine);
    return !stripped || SENTINEL_TITLE_PATTERN.test(stripped) ? "" : trimmed;
}

/** Aggregate outer-folder suffix tags across kept videos (excluding disc and artwork tokens; resolution comes from primary video).
 * @param {readonly (string | {name?: unknown, size?: unknown})[]} [keptVideos]
 * @param {unknown} [code]
 * @param {{forceLtx?: boolean}} [options]
 * @returns {string[]}
 */
export function aggregate115KeptVideoTags(keptVideos = [], code = "", options = {}) {
    const normalized = normalizeKeptVideoEntries(keptVideos);
    if (!normalized.length) return [];

    const [mainVideo, ...otherVideos] = rank115Candidates(normalized);
    const forceLtx = Boolean(options?.forceLtx);
    const siblingNames = normalized.map((v) => v.name);
    const merged = new Set(
        detect115SuffixTags(mainVideo.name, code, { forceLtx, includeDisc: false, siblingNames }).filter(isOuterFolderSuffixTag),
    );
    for (const video of otherVideos) {
        for (const tag of detect115SuffixTags(video.name, code, { forceLtx, includeDisc: false, siblingNames })) {
            if (isOuterFolderSuffixTag(tag) && SHARED_QUALITY_TAGS.has(tag)) {
                merged.add(tag);
            }
        }
    }
    if (merged.has("LTX")) merged.delete("破解");
    return sort115SuffixTags([...merged]);
}

/** Resolve final target name for the outer result folder (empty string means no rename / skip).
 * @param {{
 *   code?: unknown,
 *   resultFolderName?: unknown,
 *   folderTemplate?: unknown,
 *   keptVideos?: readonly (string | {name?: unknown, size?: unknown})[],
 *   otherKeepCount?: number,
 *   meta?: Record<string, any>,
 *   flatten?: boolean,
 *   verified?: boolean,
 *   forceLtx?: boolean,
 * }} [input]
 * @returns {string}
 */
export function resolve115OuterFolderName({
    code = "",
    resultFolderName = "",
    folderTemplate = "",
    keptVideos = [],
    otherKeepCount = 0,
    meta = {},
    flatten = false,
    verified = true,
    forceLtx = false,
} = {}) {
    const safeMeta = meta && typeof meta === "object" ? meta : {};
    if (verified === false || safeMeta.verified === false) return "";

    const normalizedVideos = normalizeKeptVideoEntries(keptVideos);
    const resolvedCode = normalizeCodeValue(String(code || safeMeta.code || safeMeta.carNum || ""));
    const fc2Layout = is115Fc2Code(resolvedCode)
        ? resolve115Fc2Layout(resolvedCode, normalizedVideos.length, otherKeepCount, { flatten, verified })
        : null;
    const isMultiVideoFc2 = Boolean(is115Fc2Code(resolvedCode) && normalizedVideos.length >= 2);

    const cleanUsableTitle = (/** @type {unknown} */ raw) => {
        const nonSentinel = stripSentinelTitle(raw, resolvedCode);
        return nonSentinel ? sanitize115Segment(strip115CodeFromTitle(nonSentinel, resolvedCode)) : "";
    };
    const usableTitle = cleanUsableTitle(safeMeta.titleZh ?? safeMeta.titlezh) || cleanUsableTitle(safeMeta.title);

    const template = String(folderTemplate ?? "").trim();
    if (isMultiVideoFc2 && (!template || !usableTitle)) {
        return fc2Layout?.folderName || "";
    }
    if (!template) return "";

    const effectiveMeta = {
        ...safeMeta,
        ...(resolvedCode ? { code: resolvedCode } : {}),
        title: stripSentinelTitle(safeMeta.title, resolvedCode),
        ...(safeMeta.titleZh !== undefined ? { titleZh: stripSentinelTitle(safeMeta.titleZh, resolvedCode) } : {}),
        ...(safeMeta.titlezh !== undefined ? { titlezh: stripSentinelTitle(safeMeta.titlezh, resolvedCode) } : {}),
    };

    const mainVideo = normalizedVideos.length ? rank115Candidates(normalizedVideos)[0] : null;
    const siblingNames = normalizedVideos.map((v) => v.name);
    const aggregatedTags = normalizedVideos.length
        ? aggregate115KeptVideoTags(normalizedVideos, resolvedCode, { forceLtx })
        : undefined;
    const seedName = mainVideo ? mainVideo.name : (String(resultFolderName ?? "").trim() || resolvedCode);
    const fields = build115TemplateFields(seedName, effectiveMeta, {
        verified,
        forceLtx,
        includeDisc: false,
        siblingNames,
        ...(aggregatedTags ? { tags: aggregatedTags } : {}),
    });
    const rendered = render115Template(template, fields, { verified });
    return rendered || fc2Layout?.folderName || "";
}

/** Resolve safe rename plan for a single file, guarding unverified codes from being renamed.
 * @param {unknown} fileName
 * @param {Record<string, any>} [meta]
 * @param {{template?: string, forceLtx?: boolean, maxLength?: number, verified?: boolean, siblingNames?: readonly string[]}} [options]
 * @returns {{rename: boolean, skipped: boolean, reason: string, targetName: string, code: string}}
 */
export function resolve115FileRename(fileName, meta = {}, options = {}) {
    const original = String(fileName ?? "");
    const safeMeta = meta && typeof meta === "object" ? meta : {};
    const fields = build115TemplateFields(original, safeMeta, {
        forceLtx: Boolean(options.forceLtx),
        verified: options.verified === false || safeMeta.verified === false ? false : undefined,
        siblingNames: options.siblingNames,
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

const NATURAL_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** @param {string | Record<string, any>} itemA @param {string | Record<string, any>} itemB @param {number} idxA @param {number} idxB */
function compareDedupeEntry(itemA, itemB, idxA, idxB) {
    const keyA = String((itemA && typeof itemA === "object" ? (itemA.originalName ?? itemA.name) : "") || readTargetName(itemA)).trim();
    const keyB = String((itemB && typeof itemB === "object" ? (itemB.originalName ?? itemB.name) : "") || readTargetName(itemB)).trim();
    const cmp = NATURAL_COLLATOR.compare(keyA, keyB);
    return cmp !== 0 ? cmp : idxA - idxB;
}

/**
 * Deduplicate colliding target filenames case-insensitively with natural-order sequence assignment
 * in O(n) grouping + cursor-advancing sequence allocation while strictly preserving input array index order.
 * @template {string | Record<string, any>} T
 * @param {readonly T[]} items
 * @param {Iterable<string>} [existingNames]
 * @returns {T[]}
 */
export function dedupe115TargetNames(items, existingNames = []) {
    const list = Array.isArray(items) ? items : [];
    /** @type {Set<string>} */
    const occupied = new Set();
    if (existingNames) {
        for (const name of existingNames) {
            const key = String(name ?? "").trim().toLowerCase();
            if (key) occupied.add(key);
        }
    }
    const results = new Array(list.length);
    /** @type {Map<string, number[]>} */
    const groups = new Map();

    // Pass 1: single O(n) scan preserving first-seen group order.
    for (let i = 0; i < list.length; i += 1) {
        const rawTarget = readTargetName(list[i]).trim();
        if (!rawTarget) {
            results[i] = list[i];
            continue;
        }
        const lowerKey = rawTarget.toLowerCase();
        const bucket = groups.get(lowerKey);
        if (bucket) bucket.push(i);
        else groups.set(lowerKey, [i]);
    }

    // Pass 2: assign in first-seen order without pre-occupying singletons so generated sequences stay stable.
    /** @type {Map<string, number>} */
    const nextSeqByBase = new Map();
    for (const [lowerKey, groupIndices] of groups.entries()) {
        if (groupIndices.length === 1 && !occupied.has(lowerKey)) {
            const idx = groupIndices[0];
            const rawTarget = readTargetName(list[idx]).trim();
            occupied.add(lowerKey);
            results[idx] = writeTargetName(list[idx], rawTarget);
            continue;
        }
        groupIndices.sort((a, b) => compareDedupeEntry(list[a], list[b], a, b));
        for (const origIdx of groupIndices) {
            const entry = list[origIdx];
            const entryRaw = readTargetName(entry).trim();
            const isFolder = Boolean(entry && typeof entry === "object" && entry.isFolder);
            const { stem, ext } = splitNameAndExt(entryRaw, { isFolder });
            const baseKey = `${stem.toLowerCase()}\0${ext.toLowerCase()}`;
            let seq = nextSeqByBase.get(baseKey) ?? 1;
            let candidate = `${stem}.${String(seq).padStart(2, "0")}${ext}`;
            while (occupied.has(candidate.toLowerCase())) {
                seq += 1;
                candidate = `${stem}.${String(seq).padStart(2, "0")}${ext}`;
            }
            nextSeqByBase.set(baseKey, seq + 1);
            occupied.add(candidate.toLowerCase());
            results[origIdx] = writeTargetName(entry, candidate);
        }
    }
    return results;
}

// ============================================================================
// 4-depth / 40-folder recursive cleanup, subtitle protection & flatten
// ============================================================================

/** Default maximum recursion depth when planning 115 folder organization. */
export const ONE115_ORGANIZE_MAX_DEPTH = 4;

/** Default maximum scanned subfolder count when planning 115 folder organization. */
export const ONE115_ORGANIZE_MAX_FOLDERS = 40;

/** Image extensions eligible for code/artwork preservation vs ad-image filtering. @type {readonly string[]} */
export const ONE115_IMAGE_EXTENSIONS = Object.freeze(["jpg", "jpeg"]);

/** 19 media artwork keywords (14 English word-bounded tokens + 5 CJK tokens) preserved for jpg/jpeg files. @type {readonly string[]} */
export const ONE115_ARTWORK_KEYWORDS = Object.freeze([
    ...ARTWORK_ENGLISH_TOKENS,
    ...ARTWORK_CJK_TOKENS,
]);

/** 20 file-level ad keywords (space-separated AND tokens; double-quoted exact phrases; case-insensitive). @type {readonly string[]} */
export const ONE115_JUNK_FILE_KEYWORDS = Object.freeze([
    "最新地址",
    "最新网址",
    "论坛地址",
    "永久地址",
    "地址发布",
    "扫码 安装",
    "扫码 下载",
    "免費 掃碼",
    "澳门 赌场",
    "皇冠 赌场",
    "免费18禁手游",
    "免费黄游手游",
    "在线影城",
    "秀场 小视频",
    "裸秀 主播 免费看",
    "第一会所 宣传",
    "SIS 影视联盟",
    "\"最 新 位 址 獲 取\"",
    "\"社 區 最 新 情 報\"",
    "\"聚 合 全 網 H 直 播\"",
]);

/** 3 folder-level ad keywords matched after stripping leading '#'. @type {readonly string[]} */
export const ONE115_JUNK_FOLDER_KEYWORDS = Object.freeze([
    "#論壇文宣",
    "#宣傳文本",
    "#文宣",
]);

/** 50 non-video junk file extensions (jpg/jpeg handled separately at priority level 3). @type {readonly string[]} */
export const ONE115_JUNK_EXTENSIONS = Object.freeze([
    "png", "gif", "webp", "bmp", "tif", "tiff", "heic", "jfif",
    "txt", "url", "html", "htm", "mht", "mhtml", "nfo", "md", "json", "xml", "log", "cue", "sfv",
    "exe", "msi", "bat", "cmd", "lnk", "db", "torrent",
    "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx",
    "ini", "bak", "tmp", "diz", "webloc", "website", "apk", "swf", "vbs", "scr", "hta",
    "zip", "rar", "7z", "chm",
]);

/** Human-readable Chinese labels for organize classification and planning reasons. @type {Readonly<Record<string, string>>} */
export const ONE115_ORGANIZE_REASON_LABELS = Object.freeze({
    subtitle: "外挂字幕保留",
    "ad-keyword": "广告关键词",
    "ad-image": "广告图片",
    "image-code": "番号图片保留",
    artwork: "媒体艺术图保留",
    "image-no-code": "无番号图片",
    "not-video": "非视频垃圾文件",
    "keep-subtitled-small-video": "带字幕小视频保留",
    "too-small": "小于体积阈值",
    keep: "正片保留",
    "no-code": "无番号视频保留",
    unknown: "未知类型保守保留",
    "junk-folder": "垃圾广告目录",
    folder: "目录保留",
    "truncated-keep": "超限目录保守保留",
});

const VIDEO_EXT_SET = new Set(ONE115_VIDEO_EXTENSIONS);
const SUBTITLE_EXT_SET = new Set(ONE115_SUBTITLE_EXTENSIONS);
const IMAGE_EXT_SET = new Set(ONE115_IMAGE_EXTENSIONS);
const JUNK_EXT_SET = new Set(ONE115_JUNK_EXTENSIONS);
const AD_IMAGE_MARKER_REGEX = /(?:1024|2048|(?:^|[^a-z])qr)/i;
const SIBLING_SUBTITLE_LANG_SUFFIX = /^\.(?:chs|cht|jpn|eng|zh|cn|sc|tc)$/i;

const JUNK_FILE_KEYWORD_MATCHERS = ONE115_JUNK_FILE_KEYWORDS.map((raw) => {
    const trimmed = raw.trim();
    if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
        return {
            exact: true,
            phrase: trimmed.slice(1, -1).normalize("NFKC").toLowerCase(),
            tokens: /** @type {readonly string[]} */ ([]),
        };
    }
    return {
        exact: false,
        phrase: "",
        tokens: trimmed.normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean),
    };
});

const JUNK_FOLDER_TOKENS = Object.freeze([
    ...new Set([
        ...ONE115_JUNK_FOLDER_KEYWORDS.map((kw) => kw.replace(/^#+/, "").normalize("NFKC").toLowerCase()),
        "论坛文宣",
        "宣传文本",
    ]),
]);

/** Resolve a readable Chinese description for a classification/plan reason code.
 * @param {unknown} reason
 * @returns {string}
 */
export function get115OrganizeReasonLabel(reason) {
    const key = String(reason ?? "").trim();
    return ONE115_ORGANIZE_REASON_LABELS[key] || key;
}

/** @param {string} fileName @returns {{stem: string, ext: string}} */
function splitRawFileExtension(fileName) {
    const str = String(fileName ?? "").trim();
    const dotIndex = str.lastIndexOf(".");
    if (dotIndex <= 0 || dotIndex === str.length - 1) return { stem: str, ext: "" };
    return { stem: str.slice(0, dotIndex), ext: str.slice(dotIndex + 1).toLowerCase() };
}

/** @param {string} stem @returns {string} */
function detectImageArtworkToken(stem) {
    const english = stem.toLowerCase().split(/[^a-z0-9]+/).find((token) => ARTWORK_ENGLISH_TOKENS.has(token));
    if (english) return english;
    return ARTWORK_CJK_TOKENS.find((token) => stem.includes(token)) || "";
}

/** @param {string} fileName @returns {boolean} */
function matches115JunkFileKeyword(fileName) {
    const haystack = String(fileName ?? "").normalize("NFKC").toLowerCase();
    if (!haystack) return false;
    return JUNK_FILE_KEYWORD_MATCHERS.some((matcher) => (
        matcher.exact
            ? haystack.includes(matcher.phrase)
            : matcher.tokens.length > 0 && matcher.tokens.every((token) => haystack.includes(token))
    ));
}

/** @param {string} folderName @returns {boolean} */
function is115JunkFolderName(folderName) {
    const normalized = String(folderName ?? "").trim().replace(/^#+/, "").normalize("NFKC").toLowerCase();
    if (!normalized) return false;
    return JUNK_FOLDER_TOKENS.some((token) => normalized.includes(token));
}

/** @param {string} fileName @param {string} code @returns {string} */
function extractCodeForClassify(fileName, code = "") {
    if (code) return code;
    const direct = extractLocal115Code(fileName);
    if (direct) return direct;
    const { stem } = splitRawFileExtension(fileName);
    return stem ? extractLocal115Code(`${stem}.mp4`) : "";
}

/** @param {string} videoName @param {string} videoCode @param {Iterable<string | {name?: unknown, code?: unknown}> | undefined} siblingSubtitles @param {string} expectedCode @returns {boolean} */
function hasMatchingSiblingSubtitle(videoName, videoCode, siblingSubtitles, expectedCode) {
    if (!siblingSubtitles) return false;
    const { stem: videoStem } = splitRawFileExtension(videoName);
    const videoStemLower = videoStem.toLowerCase();
    const normalizedVideoCode = normalizeCodeValue(videoCode);
    const normalizedExpected = normalizeCodeValue(expectedCode);

    for (const sub of siblingSubtitles) {
        const subName = typeof sub === "string" ? sub : String(sub?.name ?? "").trim();
        if (!subName) continue;
        const { stem: subStem, ext: subExt } = splitRawFileExtension(subName);
        if (!subExt || !SUBTITLE_EXT_SET.has(subExt)) continue;

        const subStemLower = subStem.toLowerCase();
        if (videoStemLower && subStemLower) {
            if (subStemLower === videoStemLower) return true;
            if (subStemLower.startsWith(`${videoStemLower}.`) && SIBLING_SUBTITLE_LANG_SUFFIX.test(subStemLower.slice(videoStemLower.length))) {
                return true;
            }
        }

        const explicitSubCode = typeof sub === "object" && sub ? normalizeCodeValue(String(sub.code ?? "")) : "";
        const subCode = explicitSubCode || extractCodeForClassify(subName);
        if (normalizedVideoCode && subCode && subCode === normalizedVideoCode) return true;
        if (!normalizedVideoCode && normalizedExpected && subCode === normalizedExpected && is115Fc2Code(normalizedExpected)) {
            const fc2Digits = normalizedExpected.match(/(\d+)$/)?.[1];
            if (fc2Digits && new RegExp(`(?<![0-9])${escapeRegex(fc2Digits)}(?![0-9])`).test(videoStem)) {
                return true;
            }
        }
    }
    return false;
}

/**
 * @typedef {Object} Classify115Result
 * @property {boolean} keep
 * @property {string} reason
 * @property {string} category
 * @property {string} code
 */

/**
 * @typedef {Object} Classify115Options
 * @property {number} [minSizeMb]
 * @property {Iterable<string | {name?: unknown, code?: unknown}>} [siblingSubtitles]
 * @property {boolean} [hasHardSub]
 * @property {string} [expectedCode]
 * @property {readonly string[]} [siblingNames]
 */

/** Classify a single 115 entry under the strict 6-level cleanup priority.
 * @param {string | {name?: unknown, size?: unknown, isFolder?: unknown, fileId?: unknown, folderId?: unknown}} entry
 * @param {Classify115Options} [options]
 * @returns {Readonly<Classify115Result>}
 */
export function classify115Item(entry, options = {}) {
    const safeEntry = typeof entry === "string"
        ? { name: entry }
        : (entry && typeof entry === "object" ? entry : {});
    const name = String(safeEntry.name ?? "").trim();
    const safeOptions = options && typeof options === "object" ? options : {};

    if (safeEntry.isFolder) {
        return is115JunkFolderName(name)
            ? Object.freeze({ keep: false, reason: "junk-folder", category: "folder", code: "" })
            : Object.freeze({ keep: true, reason: "folder", category: "folder", code: "" });
    }

    const { stem, ext } = splitRawFileExtension(name);

    // Priority 1: external subtitles are always preserved.
    if (SUBTITLE_EXT_SET.has(ext)) {
        return Object.freeze({
            keep: true,
            reason: "subtitle",
            category: "subtitle",
            code: extractCodeForClassify(name),
        });
    }

    // Priority 2: 20 file ad keywords override images, junk extensions, and small-video subtitle protection.
    if (matches115JunkFileKeyword(name)) {
        return Object.freeze({
            keep: false,
            reason: "ad-keyword",
            category: "junk",
            code: "",
        });
    }

    // Priority 3: jpg/jpeg special classification (strip watermark & code -> ad markers -> code -> artwork -> image-no-code).
    if (IMAGE_EXT_SET.has(ext)) {
        const cleanedStem = strip115WatermarkNoise(normalizeTextForParse(stem));
        const code = extractCodeForClassify(name);
        const adCheckText = code ? strip115CodeFromTitle(cleanedStem, code) : cleanedStem;
        if (AD_IMAGE_MARKER_REGEX.test(adCheckText)) {
            return Object.freeze({ keep: false, reason: "ad-image", category: "image", code: "" });
        }
        if (code) {
            return Object.freeze({ keep: true, reason: "image-code", category: "image", code });
        }
        if (detectImageArtworkToken(cleanedStem || stem)) {
            return Object.freeze({ keep: true, reason: "artwork", category: "image", code: "" });
        }
        return Object.freeze({ keep: false, reason: "image-no-code", category: "image", code: "" });
    }

    // Priority 4: non-video junk extensions blacklist.
    if (JUNK_EXT_SET.has(ext)) {
        return Object.freeze({ keep: false, reason: "not-video", category: "junk", code: "" });
    }

    // Priority 5: video files with small-video subtitle protection.
    if (VIDEO_EXT_SET.has(ext)) {
        const code = extractCodeForClassify(name);
        const size = Number(safeEntry.size);
        const minSizeMb = Number(safeOptions.minSizeMb ?? 0);
        const isTooSmall = Number.isFinite(size) && size > 0
            && Number.isFinite(minSizeMb) && minSizeMb > 0
            && size < minSizeMb * 1024 * 1024;
        if (isTooSmall) {
            const hasHardSub = safeOptions.hasHardSub === true
                || detect115SuffixTags(name, code, { includeDisc: false, siblingNames: safeOptions.siblingNames }).includes("C");
            const hasSiblingSub = hasMatchingSiblingSubtitle(
                name,
                code,
                safeOptions.siblingSubtitles,
                String(safeOptions.expectedCode ?? ""),
            );
            if (hasHardSub || hasSiblingSub) {
                return Object.freeze({
                    keep: true,
                    reason: "keep-subtitled-small-video",
                    category: "video",
                    code,
                });
            }
            return Object.freeze({
                keep: false,
                reason: "too-small",
                category: "video",
                code,
            });
        }
        return Object.freeze({
            keep: true,
            reason: code ? "keep" : "no-code",
            category: "video",
            code,
        });
    }

    // Priority 6: unknown or extensionless files are conservatively preserved.
    return Object.freeze({
        keep: true,
        reason: "unknown",
        category: "unknown",
        code: "",
    });
}

/**
 * @typedef {Object} OrganizeTreeNode
 * @property {unknown} [id]
 * @property {unknown} [fileId]
 * @property {unknown} [folderId]
 * @property {unknown} [cid]
 * @property {unknown} [fid]
 * @property {unknown} [name]
 * @property {unknown} [size]
 * @property {unknown} [isFolder]
 * @property {unknown} [kind]
 * @property {readonly OrganizeTreeNode[]} [entries]
 * @property {readonly OrganizeTreeNode[]} [children]
 */

/**
 * @typedef {Object} Plan115OrganizeOptions
 * @property {number} [minSizeMb]
 * @property {number} [maxDepth]
 * @property {number} [maxFolders]
 * @property {boolean} [flatten]
 * @property {string} [expectedCode]
 * @property {"folder" | "flat" | "merged" | "fc2-cd"} [kind]
 * @property {string} [renameTemplate]
 * @property {string} [folderTemplate]
 * @property {Record<string, any>} [meta]
 * @property {boolean} [verified]
 * @property {{mode?: string, action?: string, folderName?: string} | null} [fc2Layout]
 */

/** @param {OrganizeTreeNode | null | undefined} node @returns {string} */
function readNodeId(node) {
    if (!node || typeof node !== "object") return "";
    return String(node.folderId ?? node.fileId ?? node.id ?? node.cid ?? node.fid ?? "");
}

/** @param {OrganizeTreeNode | null | undefined} node @returns {readonly OrganizeTreeNode[]} */
function readNodeEntries(node) {
    if (!node || typeof node !== "object") return [];
    if (Array.isArray(node.entries)) return node.entries;
    if (Array.isArray(node.children)) return node.children;
    return [];
}

/** @param {string} parentPath @param {string} name @returns {string} */
function joinRelativePath(parentPath, name) {
    return parentPath ? `${parentPath}/${name}` : name;
}

/** @param {OrganizeTreeNode} node @param {Record<string, unknown>} extra */
function buildFrozenPlanItem(node, extra) {
    return Object.freeze({
        ...node,
        ...extra,
    });
}

/**
 * @param {readonly Record<string, any>[]} keeps
 * @param {readonly Record<string, any>[]} junk
 * @param {readonly OrganizeTreeNode[]} rootEntries
 * @param {WeakMap<OrganizeTreeNode, boolean>} rootDirectFileKeepMap
 * @param {WeakSet<OrganizeTreeNode>} junkRootFolderSet
 * @param {boolean} cleanupBlocked
 * @param {"folder" | "flat" | "merged" | "fc2-cd"} effectiveKind
 * @param {Plan115OrganizeOptions} options
 */
function buildOrganizeFlattenPlan(
    keeps,
    junk,
    rootEntries,
    rootDirectFileKeepMap,
    junkRootFolderSet,
    cleanupBlocked,
    effectiveKind,
    options,
) {
    const flattenEnabled = options.flatten === true;
    if (!flattenEnabled) {
        return Object.freeze({ enabled: false, reason: "disabled", moves: Object.freeze([]), removeSourceFolder: false });
    }
    if (options.verified === false) {
        return Object.freeze({ enabled: false, reason: "unverified", moves: Object.freeze([]), removeSourceFolder: false });
    }
    if (cleanupBlocked) {
        return Object.freeze({ enabled: false, reason: "cleanup-blocked", moves: Object.freeze([]), removeSourceFolder: false });
    }
    if (effectiveKind === "flat") {
        return Object.freeze({ enabled: false, reason: "flat-target", moves: Object.freeze([]), removeSourceFolder: false });
    }
    if (effectiveKind === "merged") {
        return Object.freeze({ enabled: false, reason: "merged-target", moves: Object.freeze([]), removeSourceFolder: false });
    }

    const keptVideos = keeps.filter((item) => !item.isFolder && item.category === "video");
    const otherKeepsCount = keeps.length - keptVideos.length;
    const fc2CandidateCode = normalizeCodeValue(String(options.expectedCode ?? ""))
        || String(keptVideos.find((item) => is115Fc2Code(item.code))?.code ?? "");
    const computedFc2Layout = is115Fc2Code(fc2CandidateCode)
        ? resolve115Fc2Layout(fc2CandidateCode, keptVideos.length, otherKeepsCount, {
            flatten: true,
            verified: options.verified,
        })
        : null;
    const isFc2CdProtected = effectiveKind === "fc2-cd"
        || options.fc2Layout?.action === "keep-cd-folder"
        || (options.fc2Layout?.mode === "folder" && String(options.fc2Layout?.folderName ?? "").endsWith("-CD"))
        || Boolean(computedFc2Layout?.mode === "folder" && computedFc2Layout.folderName.endsWith("-CD"));

    if (isFc2CdProtected) {
        return Object.freeze({ enabled: false, reason: "fc2-cd-folder", moves: Object.freeze([]), removeSourceFolder: false });
    }
    if (junk.length === 0 && keeps.length === 0 && rootEntries.length === 0) {
        return Object.freeze({ enabled: true, reason: "", moves: Object.freeze([]), removeSourceFolder: true });
    }

    /** @type {Readonly<Record<string, any>>[]} */
    const moves = [];
    for (const entry of rootEntries) {
        if (!entry || typeof entry !== "object") continue;
        if (entry.isFolder) {
            if (junkRootFolderSet.has(entry)) continue;
            moves.push(Object.freeze({ ...entry, isFolder: true, conflictPolicy: "merge" }));
        } else if (rootDirectFileKeepMap.get(entry) === true) {
            moves.push(Object.freeze({ ...entry, isFolder: false, conflictPolicy: "keep_both" }));
        }
    }
    return Object.freeze({
        enabled: true,
        reason: "",
        moves: Object.freeze(moves),
        removeSourceFolder: true,
    });
}

/**
 * @param {readonly Record<string, any>[]} keeps
 * @param {Plan115OrganizeOptions} options
 * @param {Map<string, readonly string[]>} [siblingNamesByDirPath]
 */
function buildOrganizeRenamePreviews(keeps, options, siblingNamesByDirPath = new Map()) {
    const template = String(options.renameTemplate ?? "").trim();
    if (!template) return Object.freeze([]);

    const safeMeta = options.meta && typeof options.meta === "object" ? options.meta : {};
    const normalizedMetaCode = normalizeCodeValue(String(safeMeta.code ?? safeMeta.carNum ?? ""));
    /** @type {Map<string, Record<string, any>[]>} */
    const dirGroups = new Map();
    for (const item of keeps) {
        if (item.isFolder) continue;
        const dirKey = String(item.dirPath ?? "");
        const bucket = dirGroups.get(dirKey);
        if (bucket) bucket.push(item);
        else dirGroups.set(dirKey, [item]);
    }

    /** @type {Readonly<Record<string, any>>[]} */
    const previews = [];
    for (const [dirKey, groupItems] of dirGroups.entries()) {
        const dirSiblings = siblingNamesByDirPath.get(dirKey)
            ?? groupItems.map((it) => String(it.name ?? "")).filter(Boolean);
        /** @type {Set<string>} */
        const unrenamedNames = new Set();
        /** @type {Record<string, any>[]} */
        const activeCandidates = [];
        for (const item of groupItems) {
            const name = String(item.name ?? "");
            if (item.category === "unknown" || item.reason === "unknown") {
                unrenamedNames.add(name);
                previews.push(Object.freeze({
                    ...item,
                    originalName: name,
                    targetName: name,
                    rename: false,
                    skipped: true,
                    reason: "unknown",
                    code: String(item.code ?? ""),
                }));
                continue;
            }
            const normalizedItemCode = normalizeCodeValue(String(item.code ?? ""));
            const itemMeta = normalizedItemCode && normalizedMetaCode && normalizedItemCode !== normalizedMetaCode
                ? { code: normalizedItemCode }
                : safeMeta;
            const resolved = resolve115FileRename(name, itemMeta, {
                template,
                verified: options.verified,
                siblingNames: dirSiblings,
            });
            if (resolved.skipped) {
                unrenamedNames.add(name);
                previews.push(Object.freeze({
                    ...item,
                    originalName: name,
                    targetName: name,
                    rename: false,
                    skipped: true,
                    reason: resolved.reason,
                    code: resolved.code,
                }));
            } else {
                activeCandidates.push({
                    ...item,
                    originalName: name,
                    targetName: resolved.targetName,
                    rename: resolved.rename,
                    skipped: false,
                    reason: resolved.reason,
                    code: resolved.code,
                });
            }
        }
        const deduped = dedupe115TargetNames(activeCandidates, unrenamedNames);
        for (const entry of deduped) {
            previews.push(Object.freeze({
                ...entry,
                rename: entry.targetName !== entry.originalName,
            }));
        }
    }
    return Object.freeze(previews);
}

/** Plan recursive cleanup, folder folding, safety lock, and flatten steps for an in-memory 115 folder tree.
 * Pure and side-effect-free: returns an immutable OrganizePlan data structure.
 * @param {OrganizeTreeNode | null | undefined} tree
 * @param {Plan115OrganizeOptions} [options]
 */
export function plan115OrganizeTree(tree, options = {}) {
    const safeTree = tree && typeof tree === "object" ? tree : {};
    const safeOptions = options && typeof options === "object" ? options : {};
    const minSizeMb = Number(safeOptions.minSizeMb ?? 0);
    const maxDepth = Number.isFinite(Number(safeOptions.maxDepth)) && Number(safeOptions.maxDepth) >= 0
        ? Math.trunc(Number(safeOptions.maxDepth))
        : ONE115_ORGANIZE_MAX_DEPTH;
    const maxFolders = Number.isFinite(Number(safeOptions.maxFolders)) && Number(safeOptions.maxFolders) >= 0
        ? Math.trunc(Number(safeOptions.maxFolders))
        : ONE115_ORGANIZE_MAX_FOLDERS;
    const expectedCode = String(safeOptions.expectedCode ?? "");
    const effectiveKind = /** @type {"folder" | "flat" | "merged" | "fc2-cd"} */ (
        safeOptions.kind || safeTree.kind || "folder"
    );

    let scannedFolders = 0;
    let maxDepthVisited = 0;
    let maxDepthReached = false;
    let maxFoldersReached = false;
    let totalFiles = 0;

    /** @type {WeakMap<OrganizeTreeNode, boolean>} */
    const rootDirectFileKeepMap = new WeakMap();
    /** @type {WeakSet<OrganizeTreeNode>} */
    const junkRootFolderSet = new WeakSet();
    /** @type {Map<string, readonly string[]>} */
    const siblingNamesByDirPath = new Map();

    /** @param {OrganizeTreeNode} folderNode @param {number} currentDepth @param {string} currentPath */
    function scanFolder(folderNode, currentDepth, currentPath) {
        const entries = readNodeEntries(folderNode);
        const currentId = readNodeId(folderNode);
        /** @type {OrganizeTreeNode[]} */
        const directFiles = [];
        /** @type {OrganizeTreeNode[]} */
        const directFolders = [];
        for (const entry of entries) {
            if (!entry || typeof entry !== "object") continue;
            if (entry.isFolder) directFolders.push(entry);
            else directFiles.push(entry);
        }

        const directFileNames = directFiles
            .map((file) => String(file.name ?? "").trim())
            .filter(Boolean);
        const siblingVideoNames = directFileNames
            .filter((name) => VIDEO_EXT_SET.has(splitRawFileExtension(name).ext));
        siblingNamesByDirPath.set(currentPath, siblingVideoNames);

        const siblingSubtitles = directFileNames
            .filter((name) => SUBTITLE_EXT_SET.has(splitRawFileExtension(name).ext));

        /** @type {Readonly<Record<string, any>>[]} */
        const localKeeps = [];
        /** @type {Readonly<Record<string, any>>[]} */
        const localJunk = [];
        let localTruncated = false;

        for (const file of directFiles) {
            totalFiles += 1;
            const fileName = String(file.name ?? "").trim();
            const classified = classify115Item(file, {
                minSizeMb,
                siblingSubtitles,
                expectedCode,
                siblingNames: siblingVideoNames,
            });
            const planItem = buildFrozenPlanItem(file, {
                isFolder: false,
                keep: classified.keep,
                reason: classified.reason,
                category: classified.category,
                code: classified.code,
                path: joinRelativePath(currentPath, fileName),
                dirPath: currentPath,
                depth: currentDepth + 1,
                parentId: currentId,
            });
            if (currentDepth === 0) rootDirectFileKeepMap.set(file, classified.keep);
            if (classified.keep) localKeeps.push(planItem);
            else localJunk.push(planItem);
        }

        for (const subFolder of directFolders) {
            const subName = String(subFolder.name ?? "").trim();
            const childDepth = currentDepth + 1;
            const childPath = joinRelativePath(currentPath, subName);

            if (childDepth > maxDepth) {
                maxDepthReached = true;
                localTruncated = true;
                localKeeps.push(buildFrozenPlanItem(subFolder, {
                    isFolder: true,
                    keep: true,
                    reason: "truncated-keep",
                    category: "folder",
                    code: "",
                    truncated: true,
                    path: childPath,
                    dirPath: currentPath,
                    depth: childDepth,
                    parentId: currentId,
                }));
                continue;
            }

            if (scannedFolders >= maxFolders) {
                maxFoldersReached = true;
                localTruncated = true;
                localKeeps.push(buildFrozenPlanItem(subFolder, {
                    isFolder: true,
                    keep: true,
                    reason: "truncated-keep",
                    category: "folder",
                    code: "",
                    truncated: true,
                    path: childPath,
                    dirPath: currentPath,
                    depth: childDepth,
                    parentId: currentId,
                }));
                continue;
            }

            if (is115JunkFolderName(subName)) {
                if (currentDepth === 0) junkRootFolderSet.add(subFolder);
                localJunk.push(buildFrozenPlanItem(subFolder, {
                    isFolder: true,
                    keep: false,
                    reason: "junk-folder",
                    category: "folder",
                    code: "",
                    foldedCount: 0,
                    path: childPath,
                    dirPath: currentPath,
                    depth: childDepth,
                    parentId: currentId,
                }));
                continue;
            }

            scannedFolders += 1;
            if (childDepth > maxDepthVisited) maxDepthVisited = childDepth;
            const subResult = scanFolder(subFolder, childDepth, childPath);
            if (subResult.truncated) localTruncated = true;

            if (!subResult.truncated && subResult.keeps.length === 0 && subResult.junk.length > 0) {
                const foldedCount = subResult.junk.reduce((sum, item) => sum + (Number(item.foldedCount) || 1), 0);
                if (currentDepth === 0) junkRootFolderSet.add(subFolder);
                localJunk.push(buildFrozenPlanItem(subFolder, {
                    isFolder: true,
                    keep: false,
                    reason: "junk-folder",
                    category: "folder",
                    code: "",
                    foldedCount,
                    path: childPath,
                    dirPath: currentPath,
                    depth: childDepth,
                    parentId: currentId,
                }));
            } else {
                localKeeps.push(...subResult.keeps);
                localJunk.push(...subResult.junk);
            }
        }

        return { keeps: localKeeps, junk: localJunk, truncated: localTruncated };
    }

    const rootResult = scanFolder(safeTree, 0, "");
    const keeps = Object.freeze(rootResult.keeps);
    const junk = Object.freeze(rootResult.junk);
    const cleanupBlocked = keeps.length === 0 && junk.length > 0;
    const cleanupBlockReason = cleanupBlocked ? "cleanup-would-empty-target" : "";
    const rootEntries = readNodeEntries(safeTree);
    const flattenPlan = buildOrganizeFlattenPlan(
        keeps,
        junk,
        rootEntries,
        rootDirectFileKeepMap,
        junkRootFolderSet,
        cleanupBlocked,
        effectiveKind,
        safeOptions,
    );
    const renames = buildOrganizeRenamePreviews(keeps, safeOptions, siblingNamesByDirPath);
    const truncated = maxDepthReached || maxFoldersReached;

    return Object.freeze({
        kind: effectiveKind,
        keeps,
        junk,
        cleanupBlocked,
        cleanupBlockReason,
        flattenPlan,
        stats: Object.freeze({
            scannedFolders,
            maxDepthVisited,
            truncated,
            maxDepthReached,
            maxFoldersReached,
            totalFiles,
            keepCount: keeps.length,
            junkCount: junk.length,
        }),
        renames,
    });
}

const AUTO_LOOKUP_VIDEO_EXT_SET = new Set(ONE115_VIDEO_EXTENSIONS);
const AUTO_LOOKUP_EXCLUDED_PREFIXES = new Set([...NON_CODE_PREFIXES, "HDR", "HDR10"]);
const AUTO_LOOKUP_FC2_PATTERNS = Object.freeze([
    /FC2[-_\s.]*PPV[-_\s.]*(\d{4,9})(?=$|[^0-9])/i,
    /FC2PPV[-_\s.]*(\d{4,9})(?=$|[^0-9])/i,
    /FC2[-_\s.]*(\d{4,9})(?=$|[^0-9])/i,
    /(?<![A-Z0-9])PPV[-_\s.]*(\d{5,9})(?=$|[^0-9])/i,
]);
const AUTO_LOOKUP_PREFIXED_FC2_PATTERN = /[A-Za-z0-9]-FC2[-_\s.]*(?:PPV[-_\s.]*)?\d{4,9}(?=$|[^0-9])/i;
const AUTO_LOOKUP_HYPHEN_SEMVER_PATTERN = /(?<![A-Za-z0-9])[A-Za-z0-9]{1,32}-\d{1,6}(?:\.\d{1,3}(?=$|[^A-Za-z0-9])|\.\d{1,3}\.\d{1,3}(?=$|[^A-Za-z0-9]))/;
const AUTO_LOOKUP_CHAINED_DIGITS_PATTERN = /(?<![A-Za-z0-9])[A-Za-z0-9]{1,32}-\d{1,6}-\d{1,6}-\d{1,6}(?=$|[^A-Za-z0-9])/g;
const AUTO_LOOKUP_BRANDED_SIX_DIGIT_CHAIN_PATTERN = /^(?:1PON(?:DO)?|CARIB(?:BEANCOM)?|PACO(?:PACOMAMA)?|10MU(?:SUME)?|HEYDOUGA)-(?:\d{6}-\d{2,4}-(?:19\d{2}|20\d{2})|(?:19\d{2}|20\d{2})-\d{6}-\d{2,4})$/i;
const AUTO_LOOKUP_YEAR_TOKEN_PATTERN = /(?:^|[^0-9])(?:19\d{2}|20\d{2})(?=$|[^0-9])/;
const AUTO_LOOKUP_MULTI_WORD_TITLE_YEAR_PATTERN = /(?<![A-Za-z0-9])[A-Za-z]{2,}(?:[._\s]+[A-Za-z]{2,}){1,24}[._\s]+(?:19\d{2}|20\d{2})(?:\(\d+\))?(?=$|[-_.\s\[(\u3010\uff08])/;
const AUTO_LOOKUP_MEDIA_TECH_PATTERN_SOURCE = [
    "2160P|1440P|1080[PI]|720[PI]|480[PI]|[48]K|UHD|FHD|HD|SD|60FPS|120FPS",
    "HDR10(?:\\+?PLUS|\\+)?|HDRIP|HDR|DV|DOLBY|HLG|10-?BIT",
    "BLURAY|BDREMUX|BDRIP|BRRIP|REMUX|HDTV|WEB-?DL|WEBRIP|WEB|DVDRIP|DVD|BD|ISO|HDCAM|HDTC|CAM|TS|M2TS",
    "MP4|MKV|AVI|MOV|FLV|WMV|M4V|RMVB|WEBM|MPE?G",
    "HEVC|AVC|AV1|VP9|XVID|DIVX|H\\.?26[45]|X26[45]",
    "TRUEHD|ATMOS|DTS(?:-?HD|X|:X)?|DD\\+(?:\\d(?:\\.\\d)?)?|DDP?\\d?(?:\\.\\d)?|EAC3|AC3|AAC\\d?(?:\\.\\d)?|FLAC|LPCM",
    "S\\d{1,2}E\\d{1,3}",
].join("|");
const AUTO_LOOKUP_WORD_YEAR_TECH_PATTERN = new RegExp(
    `(?<![A-Za-z0-9])[A-Za-z]{2,}[._\\s]+(?:19\\d{2}|20\\d{2})(?:[._\\s]*[\\[(\\u3010\\uff08]|[._\\s]+)(?:${AUTO_LOOKUP_MEDIA_TECH_PATTERN_SOURCE})(?=$|[^A-Za-z0-9])`,
    "i",
);
const AUTO_LOOKUP_SINGLE_DOT_TITLE_YEAR_PATTERN = /(?<![A-Za-z0-9])[A-Za-z]{2,}\.(?:19\d{2}|20\d{2})(?:\(\d+\))?(?=$|[-_.\s\[(\u3010\uff08])/;
const AUTO_LOOKUP_LEADING_HYPHEN_CODE_PATTERN = /^(?:(\d{1,4})([A-Z]{2,10})|([A-Z]{2,12}))-(\d{2,7})(?=$|[-_.\s\[(\u3010\uff08])/;
const AUTO_LOOKUP_SIX_DIGIT_TAIL_PATTERN = /^[-_\s.]\d{2,4}(?=$|[^A-Za-z0-9])/;
const AUTO_LOOKUP_YEAR_SIX_DIGIT_TAIL_PATTERN = /^[-_\s.]\d{6}[-_\s.]\d{2,4}(?=$|[^A-Za-z0-9])/;
const AUTO_LOOKUP_CHAINED_NUMERIC_TAIL_PATTERN = /^-\d+(?:-\d+)+(?=$|[^A-Za-z0-9])/;
const AUTO_LOOKUP_RESOLUTION_TAIL_PATTERN = /^(?:P|I|FPS)/i;

/** @param {string} numPrefix @param {string} prefix @param {string} digits @param {string} text @param {number} matchIndex @param {number} matchLength @returns {boolean} */
function isAutoLookupPseudoCode(numPrefix, prefix, digits, text, matchIndex, matchLength) {
    if (!prefix || AUTO_LOOKUP_EXCLUDED_PREFIXES.has(prefix)) return true;
    if (numPrefix && numPrefix.length === 1 && SINGLE_DIGIT_PSEUDO_PREFIX.test(prefix)) return true;
    if (numPrefix && numPrefix.length === 1 && /^[KD][XH]$/.test(prefix) && (digits === "264" || digits === "265")) return true;
    const tail = text.slice(matchIndex + matchLength, matchIndex + matchLength + 3);
    if (RESOLUTION_NUMBERS.has(String(Number(digits))) && AUTO_LOOKUP_RESOLUTION_TAIL_PATTERN.test(tail)) return true;
    const before = text.slice(0, matchIndex);
    const after = text.slice(matchIndex + matchLength);
    if (/[A-Z0-9]-\s*$/.test(before) && AUTO_LOOKUP_CHAINED_NUMERIC_TAIL_PATTERN.test(after)) return true;
    return false;
}

/** @param {string} cleaned @returns {boolean} */
function hasDisallowedChainedDigits(cleaned) {
    for (const match of cleaned.matchAll(AUTO_LOOKUP_CHAINED_DIGITS_PATTERN)) {
        if (!AUTO_LOOKUP_BRANDED_SIX_DIGIT_CHAIN_PATTERN.test(match[0])) return true;
    }
    return false;
}

/** @param {unknown} fileName @param {boolean} isFolder @returns {string} */
function splitAutoLookupStem(fileName, isFolder) {
    const raw = normalizeTextForParse(String(fileName ?? "")).trim();
    if (!raw) return "";
    if (isFolder) return raw;
    const dotIndex = raw.lastIndexOf(".");
    if (dotIndex <= 0 || dotIndex === raw.length - 1) return "";
    const extLower = raw.slice(dotIndex + 1).toLowerCase();
    if (!AUTO_LOOKUP_VIDEO_EXT_SET.has(extLower)) return "";
    return raw.slice(0, dotIndex);
}

/** @param {string} prefix @returns {string} */
function mapAutoLookupMgsPrefix(prefix) {
    return Object.prototype.hasOwnProperty.call(ONE115_MGSTAGE_PREFIX_MAP, prefix)
        ? ONE115_MGSTAGE_PREFIX_MAP[prefix]
        : prefix;
}

/**
 * Extract a high-precision normalized movie code for unattended automatic lookups
 * (for example, 115.com list info cards). Normalizes full-width punctuation/extensions
 * via `normalizeTextForParse`, requires a video extension for non-folder items, and
 * rejects hyphenated software version chains, chained numeric ids, and title+year
 * releases (dot, space, or underscore separated) without movie/release-group wordlists.
 *
 * Keeps `extractLocal115Code` untouched for rename, organize, matching, and manual flows.
 *
 * @param {unknown} fileName
 * @param {{ isFolder?: boolean }} [options]
 * @returns {string}
 */
export function extractAutoLookup115Code(fileName, options = {}) {
    const isFolder = Boolean(options?.isFolder);
    const stem = splitAutoLookupStem(fileName, isFolder);
    if (!stem) return "";
    const cleaned = strip115WatermarkNoise(normalizeTextForParse(stem));
    if (!cleaned) return "";

    // 1. 链式版本号与三段以上纯数字链整串拒收（置于所有早返回之前；仅豁免五大 6 位无码品牌带年份链）
    if (AUTO_LOOKUP_HYPHEN_SEMVER_PATTERN.test(cleaned)) return "";
    if (hasDisallowedChainedDigits(cleaned)) return "";

    const upper = cleaned.toUpperCase();
    const hasYearToken = AUTO_LOOKUP_YEAR_TOKEN_PATTERN.test(cleaned);

    // 2. 行首明确连字符真番号豁免（先于标题+年份守卫；不截胡 6 位无码日期链及年份前置无码链；同步归一化裸 MGS 前缀）
    const baseUpper = upper.replace(/^.*[/\\]/, "").trim();
    const baseOffset = upper.length - baseUpper.length;
    const leadingMatch = baseUpper.match(AUTO_LOOKUP_LEADING_HYPHEN_CODE_PATTERN);
    if (leadingMatch) {
        const numPrefix = leadingMatch[1] ?? "";
        const prefix = leadingMatch[2] ?? leadingMatch[3] ?? "";
        const digits = leadingMatch[4];
        const afterLeading = baseUpper.slice((leadingMatch.index ?? 0) + leadingMatch[0].length);
        const isPrefixedSixDigit = (digits.length === 6 && AUTO_LOOKUP_SIX_DIGIT_TAIL_PATTERN.test(afterLeading))
            || (/^(?:19\d{2}|20\d{2})$/.test(digits) && AUTO_LOOKUP_YEAR_SIX_DIGIT_TAIL_PATTERN.test(afterLeading));
        if (!isPrefixedSixDigit && !isAutoLookupPseudoCode(numPrefix, prefix, digits, upper, baseOffset + (leadingMatch.index ?? 0), leadingMatch[0].length)) {
            const resolvedPrefix = numPrefix ? `${numPrefix}${prefix}` : mapAutoLookupMgsPrefix(prefix);
            return `${resolvedPrefix}-${digits}`;
        }
    }

    // 3. 多词标题+年份与单词+年份+媒体技术尾缀整串拒收（点/空格/下划线，先于 Western 及全部早返回）
    if (hasYearToken && AUTO_LOOKUP_MULTI_WORD_TITLE_YEAR_PATTERN.test(cleaned)) return "";
    if (hasYearToken && AUTO_LOOKUP_WORD_YEAR_TECH_PATTERN.test(cleaned)) return "";

    // 4. 高可信欧美日期发行码（多词标题已在步骤 3 拦截，单词日期如 Brazzers.2024.05.09.mp4 正常放行）
    const western = extractWesternReleaseCode(cleaned);
    if (western) return western;

    // 5. 单词点分隔 Title.Year 整串拒收（置于 Tokyo-Hot / FC2 / 6 位无码 / 带编号 MGS 之前）
    if (hasYearToken && AUTO_LOOKUP_SINGLE_DOT_TITLE_YEAR_PATTERN.test(cleaned)) return "";

    // 6. 其余高可信特例直通（阻断 ASCII 连字符前接伪 FC2 与无品牌 6 位日期链）
    const tokyoHot = cleaned.match(/Tokyo[-_\s.]*Hot[-_\s.]*n?(\d{3,5})(?=$|[^0-9])/i);
    if (tokyoHot) return `Tokyo-Hot-n${tokyoHot[1].padStart(4, "0")}`;

    if (AUTO_LOOKUP_PREFIXED_FC2_PATTERN.test(cleaned)) return "";
    for (const pattern of AUTO_LOOKUP_FC2_PATTERNS) {
        const match = cleaned.match(pattern);
        if (match) return `FC2-PPV-${match[1]}`;
    }

    const sixDigit = cleaned.match(/(?:^|[^0-9])(\d{6})[-_\s.](\d{2,4})(?=$|[^A-Za-z0-9])/);
    if (sixDigit) {
        const digitsStart = (sixDigit.index ?? 0) + sixDigit[0].indexOf(sixDigit[1]);
        const beforeSixDigit = cleaned.slice(0, digitsStart);
        if (/\b(?:1PON|1PONDO)\b|1PONDO|1PON/i.test(upper)) return `${sixDigit[1]}_${sixDigit[2]}-1Pondo`;
        if (/\b(?:CARIB|CARIBBEANCOM)\b|CARIBBEANCOM|CARIB/i.test(upper)) return `${sixDigit[1]}-${sixDigit[2]}-Carib`;
        if (/\b(?:PACO|PACOPACOMAMA)\b|PACOPACOMAMA|PACO/i.test(upper)) return `${sixDigit[1]}_${sixDigit[2]}-Paco`;
        if (/\b(?:10MU|10MUSUME)\b|10MUSUME|10MU/i.test(upper)) return `${sixDigit[1]}_${sixDigit[2]}-10mu`;
        if (/HEYDOUGA/i.test(upper)) return `${sixDigit[1]}-${sixDigit[2]}-Heydouga`;
        if (/[A-Za-z][A-Za-z0-9]*-$/.test(beforeSixDigit)) return "";
        return `${sixDigit[1]}-${sixDigit[2]}`;
    }

    // 7. 带数字前缀的 20 组 MGS 映射（禁 "."，统一经过伪代码守卫）
    for (const [barePrefix, mappedPrefix] of Object.entries(ONE115_MGSTAGE_PREFIX_MAP)) {
        if (mappedPrefix === barePrefix) continue;
        const numberedMatch = upper.match(new RegExp(`(?<![A-Z0-9])${escapeRegex(mappedPrefix)}[-_\\s]*(\\d{2,6})(?=$|[^0-9])`));
        if (numberedMatch) {
            const digits = numberedMatch[1];
            const numPart = mappedPrefix.match(/^(\d+)/)?.[1] ?? "";
            if (!isAutoLookupPseudoCode(numPart, barePrefix, digits, upper, numberedMatch.index ?? 0, numberedMatch[0].length)) {
                return `${mappedPrefix}-${digits}`;
            }
        }
    }

    // 8. 通用带数字前缀正则（严格禁用 "."）
    const numericPrefixedPattern = /(?<![A-Z0-9])(\d{1,4})([A-Z]{2,10})[-_\s]*(\d{2,6})(?=$|[^0-9])/g;
    for (const match of upper.matchAll(numericPrefixedPattern)) {
        const numPrefix = match[1];
        const prefix = match[2];
        const digits = match[3];
        if (isAutoLookupPseudoCode(numPrefix, prefix, digits, upper, match.index ?? 0, match[0].length)) continue;
        return `${numPrefix}${prefix}-${digits}`;
    }

    // 9. 裸 MGS 别名（严格禁用 "."，统一经过伪代码守卫）
    for (const [barePrefix, mappedPrefix] of Object.entries(ONE115_MGSTAGE_PREFIX_MAP)) {
        const bareMatch = upper.match(new RegExp(`(?<![A-Z0-9])${escapeRegex(barePrefix)}[-_\\s]*(\\d{2,6})(?=$|[^0-9])`));
        if (bareMatch) {
            const digits = bareMatch[1];
            if (!isAutoLookupPseudoCode("", barePrefix, digits, upper, bareMatch.index ?? 0, bareMatch[0].length)) {
                return `${mappedPrefix}-${digits}`;
            }
        }
    }

    // 10. 通用番号正则（严格禁用 "."）
    const genericPattern = /(?<![A-Z0-9])([A-Z]{2,12})[-_\s]*(\d{2,7})(?=$|[^0-9])/g;
    for (const match of upper.matchAll(genericPattern)) {
        const prefix = match[1];
        const digits = match[2];
        if (isAutoLookupPseudoCode("", prefix, digits, upper, match.index ?? 0, match[0].length)) continue;
        return `${prefix}-${digits}`;
    }

    return "";
}
