// @ts-check

import { normalizeCarNum } from "./constants.js";

/** Supported 115 video file extensions shared across matching, organization, and web integration. @type {readonly string[]} */
export const ONE115_VIDEO_EXTENSIONS = Object.freeze([
    "mp4", "mkv", "avi", "mov", "flv", "wmv", "ts", "m2ts", "m4v", "rmvb", "webm", "mpg", "mpeg",
]);

/** Bidirectional 20-group MGStage amateur numeric prefix map shared across matching and organization. @type {Readonly<Record<string, string>>} */
export const ONE115_MGSTAGE_PREFIX_MAP = Object.freeze({
    LUXU: "259LUXU",
    MIUM: "300MIUM",
    GANA: "200GANA",
    SIRO: "SIRO",
    DCV: "277DCV",
    JNT: "390JNT",
    JAC: "390JAC",
    HHH: "451HHH",
    HLM: "436HLM",
    SYS: "332SYS",
    NAMA: "332NAMA",
    HEN: "353HEN",
    ARA: "261ARA",
    FCT: "326FCT",
    ERK: "420ERK",
    STH: "420STH",
    MLA: "476MLA",
    MMC: "812MMC",
    MY: "292MY",
    OERO: "892OERO",
});

/** Six-digit uncensored provider aliases shared across matching and organization. @type {Readonly<Record<string, readonly string[]>>} */
export const ONE115_UNCENSORED_SOURCE_ALIASES = Object.freeze({
    PACO: Object.freeze(["PACO", "PACOPACOMAMA"]),
    PACOPACOMAMA: Object.freeze(["PACO", "PACOPACOMAMA"]),
    "10MU": Object.freeze(["10MU", "10MUSUME"]),
    "10MUSUME": Object.freeze(["10MU", "10MUSUME"]),
    "1PON": Object.freeze(["1PON", "1PONDO"]),
    "1PONDO": Object.freeze(["1PON", "1PONDO"]),
    CARIB: Object.freeze(["CARIB", "CARIBBEANCOM"]),
    CARIBBEANCOM: Object.freeze(["CARIB", "CARIBBEANCOM"]),
    HEYZO: Object.freeze(["HEYZO"]),
});

/** Supported 115 external subtitle file extensions shared across sibling matching and cloud search. @type {readonly string[]} */
export const ONE115_SUBTITLE_EXTENSIONS = Object.freeze(["srt", "ass", "ssa", "vtt", "sub"]);

const SUBTITLE_SIBLING_EXTENSIONS = new Set(ONE115_SUBTITLE_EXTENSIONS);
const VIDEO_EXTENSION_SET = new Set(ONE115_VIDEO_EXTENSIONS);
const COVER_SIBLING_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp"]);
const SUBTITLE_LANG_SUFFIX = /^(\.(?:chs|cht|jpn|eng|zh|cn|sc|tc))$/i;
const TRAILER_KEYWORD_PATTERN = /(?:^|[.\-_\s])(?:tp|trailer|sample|preview|pv|cm|予告|预告|試看|试看)(?:[.\-_\s]|$)/i;
const SMALL_FEATURE_THRESHOLD_BYTES = 180 * 1024 * 1024;
const KNOWN_UNCENSORED_SOURCES = new Set(Object.keys(ONE115_UNCENSORED_SOURCE_ALIASES));
const BADGE_TAG_PRIORITY = Object.freeze(["C", "破解", "4K", "LTX"]);
const BADGE_SUBTITLE_PATTERN = /(?:[-_.\s\[【(](?:UC|C))(?=$|[-_.\s\]】)])(?![-_]?\d)|中字|中文|简中|繁中|双语|硬字幕|内嵌字幕|(?:^|[-_.\s\[【(])(?:CHS|CHT|CN)(?=$|[-_.\s\]】)])/i;
const BADGE_UNCENSORED_PATTERN = /(?:[-_.\s\[【(](?:UC|U))(?=$|[-_.\s\]】)])(?![-_]?\d)|破解|无码|無碼|流出|uncensored|leaked/i;
const BADGE_COMPACT_SUBTITLE_PATTERN = /(?<![A-Z0-9])(?:\d{4})?[A-Z]{2,8}[-_\s]?\d{2,7}(?:FHD|UHD|HD)?(?:UC|CU|CHS|CHT|CH|C)(?=$|[-_.\s\]】)]|(?:FHD|UHD|HD)(?=$|[-_.\s\]】)]))/i;
const BADGE_COMPACT_UNCENSORED_PATTERN = /(?<![A-Z0-9])(?:\d{4})?[A-Z]{2,8}[-_\s]?\d{2,7}(?:FHD|UHD|HD)?(?:UC|CU|U)(?=$|[-_.\s\]】)]|(?:FHD|UHD|HD)(?=$|[-_.\s\]】)]))/i;
const BADGE_4K_PATTERN = /(?:^|[-_.\s\[【(])(?:(?:4K|8K)(?:30|60|120)?(?:FPS)?|2160P(?:30|60|120)?(?:FPS)?|3840[x×*]2160|UHD)(?=$|[-_.\s\]】)]|[\u4e00-\u9fff])/i;
const BADGE_LTX_PATTERN = /(?:^|[-_.\s\[【(])LTX(?=$|[-_.\s\]】)])/i;
const NON_IDENTITY_TECH_TOKEN = /^(?:(?:CD|DISC|PART)[\s_-]*\d+|[HX][\s_-]*26[45]|(?:4|8)K[\s_-]*(?:30|60|120)|(?:480|540|720)P[\s_-]*(?:30|60|120)|3840X2160|1920X1080|1280X720)$/;
const NON_TLD_CORE = "ZH|CHS|CHT|JPN|ENG|SC|TC|UHD|FHD|HD|MP4|MKV|AVI|MOV|FLV|WMV|TS|M2TS|M4V|RMVB|WEBM|MPG|MPEG|SRT|ASS|SSA|VTT|SUB|JPG|JPEG|PNG|WEBP|NFO";
const WWW_NON_TLD_SUFFIX = `(?:${NON_TLD_CORE})`;
const DOMAIN_HOST_LABELS = "(?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?\\.)+";
const EXACT_DOMAIN_CANDIDATE = new RegExp(`^(?:HTTPS?:\\/\\/)?(${DOMAIN_HOST_LABELS})(?!${WWW_NON_TLD_SUFFIX}$)([A-Z]{2,12})$`, "i");
const BRACKETED_DOMAIN_CANDIDATE = new RegExp(
    `[\\[【(]\\s*((?:HTTPS?:\\/\\/)?${DOMAIN_HOST_LABELS}(?!${WWW_NON_TLD_SUFFIX}\\b)[A-Z]{2,12})\\s*[\\]】)]`,
    "gi",
);
const LEADING_BARE_DOMAIN_PATTERN = new RegExp(
    `^((?:HTTPS?:\\/\\/)?(?:WWW\\.(?:[A-Z0-9-]+\\.)+(?!${WWW_NON_TLD_SUFFIX}\\b)[A-Z]{2,12}|[A-Z0-9-]{2,}\\.(?:COM|NET|ORG|CC|ME|TV|XYZ|TOP|VIP|INFO|CLUB|SITE|LIVE|PRO|IO|CO|LA|IN|US|PW|WS|TW|HK|JP|KR|SX|TO|GG|APP|DEV|ONE|RUN|FUN|LINK|SHOP|ONLINE|WORK|WORLD|CLOUD|STORE|SPACE|TODAY|MEDIA|VIDEO|SEX|XXX|PORN|ADULT|ASIA|MOE|AC|IM|SO|VC|BZ|NU|SE|NL|DE|RU|UK|CA|AU|EU)))(?=[@\\-_\\s\\[【(])`,
    "i",
);
const EXPLICIT_IDENTITY_IN_SEGMENT = /(?<![A-Z0-9])(?:FC2[\s_-]*(?:PPV[\s_-]*)?\d+|[A-Z]{2,8}[\s_-]+\d{2,7}|\d{3}[A-Z]{2,8}[\s_-]+\d{2,6}|\d{6}[\s_-]+\d{2,4}|[A-Z][A-Z0-9]*[._\s-]+\d{4}[._\s-]+\d{1,2}[._\s-]+\d{1,2})(?![A-Z0-9])/i;
const COMPACT_ATTACHED_SUFFIX = "(?:(?:FHD|UHD|HD)(?:UC|CU|CHS|CHT|CH|C|U)?|(?:UC|CU|CHS|CHT|CH|C|U)(?:FHD|UHD|HD)?)";
const KNOWN_SITE_WATERMARK_TOKENS = new Set(["SIS001", "THZ", "T66Y", "98T", "1024"]);

/** Fixed canonical suffix ordering: C > 8K > 4K > 1440P > 1080P > 720P > VR > 60FPS > 120FPS > LTX > 破解 > 流出 (artwork and cd* are appended in `artwork > cd*` order by `sort115SuffixTags`). @type {readonly string[]} */
export const SUFFIX_ORDER = Object.freeze([
    "C", "8K", "4K", "1440P", "1080P", "720P", "VR", "60FPS", "120FPS", "LTX", "破解", "流出",
]);

/** Canonical template variable names requiring movie metadata lookup. @type {readonly string[]} */
export const ONE115_METADATA_TEMPLATE_VARS = Object.freeze([
    "title",
    "titlezh",
    "actor",
    "actors",
    "maker",
    "series",
    "date",
    "year",
]);

const SUFFIX_ORDER_INDEX = new Map(SUFFIX_ORDER.map((tag, index) => [tag, index]));

/** Canonical English artwork filename tokens shared across suffix detection and cleanup classification. */
export const ARTWORK_ENGLISH_TOKENS = new Set([
    "poster", "cover", "fanart", "folder", "thumb", "thumbnail",
    "backdrop", "banner", "logo", "clearlogo", "disc", "discart", "landscape", "keyart",
]);

/** Canonical CJK artwork filename tokens shared across suffix detection and cleanup classification. @type {readonly string[]} */
export const ARTWORK_CJK_TOKENS = Object.freeze(["预览图", "剧照", "海报", "封面", "预览"]);

/** Known media, subtitle, image, document, and archive extensions allowed for stem/ext splitting. */
const MEDIA_OR_ARCHIVE_EXTS = new Set([
    ...ONE115_VIDEO_EXTENSIONS,
    ...ONE115_SUBTITLE_EXTENSIONS,
    "jpg", "jpeg", "png", "webp", "gif", "bmp", "tiff", "svg", "ico",
    "nfo", "txt", "md", "json", "xml", "csv", "log", "url", "html", "htm",
    "torrent", "zip", "rar", "7z", "tar", "gz", "iso", "pdf", "doc", "docx",
    "xls", "xlsx", "exe", "apk", "mp3", "flac", "aac", "wav", "m4a", "ogg",
    "lrc", "cue", "idx", "sup", "bin", "dat",
]);

/** Maximum numeric value accepted for bare disc suffixes and pure numeric disc parts. */
export const BARE_DISC_MAX_NUMBER = 15;

/** Known intermediate suffix tokens allowed between a movie code and a trailing disc token. */
const ORGANIZE_INTERMEDIATE_TAGS = "(?:8K|4K|2160P|1440P|1080P|720P|UHD|FHD|HD|HQ|LQ|SD|VR|LTX|UC|CU|UNC|CHS|CHT|CH|C|U|破解|无码|無碼|流出|中字|中文|中文字幕)";

/** Trailing guard ensuring bare numeric or alpha disc tokens end at EOS or a recognized tag/quality/artwork token. */
const BARE_DISC_TRAILING_PATTERN = new RegExp(
    "^(?:[\\s\\]】)）]*$|[-_.\\s\\[\\]()【】（）]+(?:"
    + "(?:中文字幕|中文版|中字|中文|硬字幕|内嵌字幕|字幕|简中|繁中|雙語|双语|內封|内封|內嵌|内嵌|外掛|外挂|破解|无码|無碼|流出|预览图|剧照|海报|封面|预览)(?=$|[^A-Za-z0-9\\p{Script=Han}])"
    + "|(?:(?:8K|4K|2160P|1440P|1080P|720P|UHD|FHD|HD)(?:(?:30|60|120)(?:FPS)?|(?:UC|CU|UNC|CHS|CHT|CH|C|U))?|3840[x×*]2160|1920[x×*]1080|1280[x×*]720)(?=$|[^A-Za-z0-9]|[\\u4e00-\\u9fff])"
    + "|(?:60|120)\\s*FPS(?=$|[^A-Za-z0-9])"
    + "|(?:LTX|VR|HQ|LQ|SD|BD|DVD|BLURAY|WEBDL|WEB-?DL|WEBRIP|BDRIP|UC|CU|UNC|CHS|CHT|CH|C|U|UN|BIG5|CHINESE|SUBTITLE|SUBBED|HACK|CRACK|UNCENSORED|UNCENSOR|RESTORED|LEAK|LEAKED|HEVC|AVC|X264|X265|H\\.?264|H\\.?265)(?=$|[^A-Za-z0-9])"
    + "|(?:poster|cover|fanart|folder|thumb|thumbnail|backdrop|banner|logo|clearlogo|disc|discart|landscape|keyart)(?=$|[^A-Za-z0-9])"
    + "))",
    "iu",
);

const ALPHA_DISC_CANDIDATE_PATTERN = new RegExp(
    `^(?:[-_.]+${ORGANIZE_INTERMEDIATE_TAGS}){0,2}[-_.]+([a-h])(?=$|[^A-Za-z0-9])`,
    "i",
);
const COMPACT_IDENTITY_SEGMENT = new RegExp(
    `^(?:FC2(?:PPV)?\\d+|(?:\\d{1,4})?[A-Z]{2,8}\\d{2,7}|[A-Z]\\d{4,7})(?:${COMPACT_ATTACHED_SUFFIX})?$`,
    "i",
);
const PROMO_VIDEO_KEYWORD_PATTERN = /宣传|广告|推广|福利|游戏大全|澳门|赌场|博彩|新葡京|网址|官网|最新地址|加群|公众号|联系客服/;

/** @param {string} value */
function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** @param {string} value */
function fc2Number(value) { return value.match(/^FC2-?(?:PPV-?)?(\d+)$/)?.[1] || null; }

/** @param {string} target */
function resolveMgsEquivalents(target) {
    /** @type {string[]} */
    const equivalents = [];
    const numbered = target.match(/^(\d{3})([A-Z]{2,10})-(\d{2,6})$/);
    if (numbered && ONE115_MGSTAGE_PREFIX_MAP[numbered[2]] === `${numbered[1]}${numbered[2]}`) {
        equivalents.push(`${numbered[2]}-${numbered[3]}`);
    }
    const bare = target.match(/^([A-Z]{2,10})-(\d{2,6})$/);
    const mapped = bare ? ONE115_MGSTAGE_PREFIX_MAP[bare[1]] : undefined;
    if (bare && mapped && mapped !== bare[1]) {
        equivalents.push(`${mapped}-${bare[2]}`);
    }
    return equivalents;
}

/** @param {string} target */
function parseUncensored6Digit(target) {
    const suffixForm = target.match(/^(\d{6})[-_](\d{2,4})(?:[-_]([A-Z0-9]+))?$/);
    if (suffixForm) {
        const source = suffixForm[3] && KNOWN_UNCENSORED_SOURCES.has(suffixForm[3]) ? suffixForm[3] : "";
        if (!suffixForm[3] || source) return { date: suffixForm[1], num: suffixForm[2], source };
    }
    const prefixForm = target.match(/^([A-Z0-9]+)[-_](\d{6})[-_](\d{2,4})$/);
    if (prefixForm && KNOWN_UNCENSORED_SOURCES.has(prefixForm[1])) {
        return { date: prefixForm[2], num: prefixForm[3], source: prefixForm[1] };
    }
    return null;
}

/** @param {string} target */
function parseWesternRelease(target) {
    const match = target.match(/^([A-Z][A-Z0-9]*)\.(\d{4})\.(\d{2})\.(\d{2})$/);
    if (!match) return null;
    return { label: match[1], year: match[2], shortYear: match[2].slice(-2), month: match[3], day: match[4] };
}

/** @param {string} seg */
function isPromoDomainSegment(seg) {
    const trimmed = String(seg ?? "").trim();
    const match = trimmed.match(EXACT_DOMAIN_CANDIDATE);
    if (!match) return false;
    const tld = match[2].toUpperCase();
    const hostWithoutWww = trimmed.replace(/^https?:\/\//i, "");
    if (/^www\./i.test(hostWithoutWww)) return true;
    const firstLabel = hostWithoutWww.split(".")[0];
    if (EXPLICIT_IDENTITY_IN_SEGMENT.test(firstLabel)) return false;
    if (tld === "CN" && COMPACT_IDENTITY_SEGMENT.test(firstLabel) && !NON_IDENTITY_TECH_TOKEN.test(firstLabel.toUpperCase())) {
        return false;
    }
    return true;
}

/** @param {string} text */
function stripBracketedDomains(text) {
    return text.replace(BRACKETED_DOMAIN_CANDIDATE, (full, inner) => (isPromoDomainSegment(inner) ? " " : full));
}

/** @param {string} rest */
function hasRemainingIdentity(rest) {
    if (EXPLICIT_IDENTITY_IN_SEGMENT.test(rest)) return true;
    const compactMatches = rest.toUpperCase().match(/(?<![A-Z0-9])(?:FC2(?:PPV)?\d+|(?:\d{1,4})?[A-Z]{2,8}\d{2,7}|[A-Z]\d{4,7})(?![A-Z0-9])/g) || [];
    return compactMatches.some(token => !NON_IDENTITY_TECH_TOKEN.test(token) && !KNOWN_SITE_WATERMARK_TOKENS.has(token));
}

/** @param {string} text */
function stripLeadingBareDomain(text) {
    const trimmed = text.trimStart();
    const match = trimmed.match(LEADING_BARE_DOMAIN_PATTERN);
    if (!match) return text;
    const matchedDomain = match[1];
    const rest = trimmed.slice(matchedDomain.length);
    if (!/[A-Z0-9]/i.test(rest) && !/[^\x00-\x7F]/.test(rest)) return text;
    const withoutScheme = matchedDomain.replace(/^https?:\/\//i, "");
    if (!/^www\./i.test(withoutScheme)) {
        const host = withoutScheme.split(".")[0];
        if (EXPLICIT_IDENTITY_IN_SEGMENT.test(host)) return text;
        if (!NON_IDENTITY_TECH_TOKEN.test(host.toUpperCase()) && COMPACT_IDENTITY_SEGMENT.test(host) && !hasRemainingIdentity(rest)) {
            return text;
        }
    }
    return ` ${rest}`;
}

/** Strip promo domain and site watermark noise from a NFKC/dash-normalized, extension-less stem.
 * @param {unknown} stem
 * @returns {string}
 */
export function strip115WatermarkNoise(stem) {
    if (typeof stem !== "string" || !stem) return "";
    let cleaned = stripBracketedDomains(stem);
    if (cleaned.includes("@")) {
        const segments = cleaned.split("@").map(seg => seg.trim()).filter(Boolean);
        if (segments.length >= 2 && isPromoDomainSegment(segments[segments.length - 1])) {
            segments.pop();
        }
        if (segments.length > 0) {
            const lastIndex = segments.length - 1;
            /** @type {string[]} */
            const kept = [];
            for (let i = 0; i < lastIndex; i++) {
                const seg = segments[i];
                const upper = seg.toUpperCase();
                if (isPromoDomainSegment(seg) || /[^\x00-\x7F]/.test(seg) || KNOWN_SITE_WATERMARK_TOKENS.has(upper)) {
                    continue;
                }
                if (EXPLICIT_IDENTITY_IN_SEGMENT.test(seg) || (!NON_IDENTITY_TECH_TOKEN.test(upper) && COMPACT_IDENTITY_SEGMENT.test(seg))) {
                    kept.push(seg);
                }
            }
            kept.push(segments[lastIndex]);
            cleaned = stripBracketedDomains(kept.join(" "));
        }
    }
    cleaned = stripLeadingBareDomain(cleaned);
    return cleaned.replace(/\s+/g, " ").trim();
}

/** @param {string} code */
function buildStandardPattern(code) {
    const separator = "[\\s_-]*";
    const simple = code.match(/^([A-Z]{2,8})-?(\d{2,7})$/);
    if (simple) {
        const core = `(?:${escapeRegex(simple[1])}[\\s_-]+${escapeRegex(simple[2])}|${escapeRegex(simple[1])}0*${escapeRegex(simple[2].replace(/^0+(?=\d)/, ""))})`;
        return `(?:\\d{4})?${core}`;
    }
    return code.split("-").map(escapeRegex).join(separator);
}

/** @param {string} evidence @param {string | null} fc2Num */
function hasConflictingIdentity(evidence, fc2Num) {
    const identities = evidence.match(new RegExp(`(?<![A-Z0-9])(?:FC2[\\s_-]*(?:PPV[\\s_-]*)?\\d+|(?:[A-Z][A-Z0-9]{0,9}|\\d{1,3}[A-Z]{1,8})[\\s_-]*\\d+|\\d{6}[\\s_-]+\\d+|[A-Z][A-Z0-9]*[._\\s-]+\\d{4}[._\\s-]+\\d{1,2}[._\\s-]+\\d{1,2})(?:${COMPACT_ATTACHED_SUFFIX})?(?![A-Z0-9])`, "g")) || [];
    // These compact tokens describe encodings, resolutions, frame rates, or separate discs, not movie identities.
    if (identities.some(identity => !NON_IDENTITY_TECH_TOKEN.test(identity))) return true;
    if (fc2Num) {
        const numericIds = evidence.match(/(?<![A-Z0-9])\d{5,}(?![A-Z0-9])/g) || [];
        if (numericIds.some(identity => identity !== fc2Num)) return true;
    }
    return false;
}

export function normalize115Keyword(/** @type {unknown} */ carNum) { const normalized = normalizeCarNum(carNum); return normalized ? fc2Number(normalized) || normalized : null; }

/** @param {string} target @param {number} minTailDigits @returns {string[]} */
function collectSearchVariants(target, minTailDigits) {
    /** @type {string[]} */
    const variants = [target];
    const compact = target.replace(/[-_]/g, "");
    if (compact && compact !== target) variants.push(compact);

    const fc2 = fc2Number(target);
    if (fc2) variants.push(`FC2-${fc2}`, `FC2-PPV-${fc2}`, fc2);

    for (const eq of resolveMgsEquivalents(target)) variants.push(eq);

    const uncensored = parseUncensored6Digit(target);
    if (uncensored) {
        variants.push(`${uncensored.date}-${uncensored.num}`);
        if (uncensored.source) {
            for (const alias of ONE115_UNCENSORED_SOURCE_ALIASES[uncensored.source] ?? []) {
                variants.push(`${uncensored.date}-${uncensored.num}-${alias}`, `${alias}-${uncensored.date}-${uncensored.num}`);
            }
        }
    }

    const tail = target.match(/(?:-|^)(\d+)$/)?.[1]?.replace(/^0+(?=\d)/, "");
    // Require minTailDigits for bare numeric fallback so short tails do not flood search results.
    if (tail && tail.length >= minTailDigits) variants.push(tail);

    return [...new Set(variants.filter(Boolean))];
}

/** Build ordered, deduplicated 115 search keywords from complete form to safe tail fallback.
 * @param {unknown} carNum
 * @returns {string[]}
 */
export function build115SearchVariants(carNum) {
    const target = normalizeCarNum(carNum);
    if (!target) return [];
    return collectSearchVariants(target, 4);
}

/** Build converged 115 match keywords: single bare number for >=6-digit FC2 and >=6-digit tail threshold.
 * @param {unknown} carNum
 * @returns {string[]}
 */
export function build115MatchKeywords(carNum) {
    const target = normalizeCarNum(carNum);
    if (!target) return [];
    const fc2 = fc2Number(target);
    if (fc2) return fc2.length >= 6 ? [fc2] : [...new Set([`FC2-${fc2}`, `FC2-PPV-${fc2}`, fc2])];
    return collectSearchVariants(target, 6);
}

/** Compare complete identities locally; a cloud search result alone is not matching evidence.
 * @param {unknown} fileName @param {unknown} carNum
 */
export function matches115FileName(fileName, carNum) {
    const target = normalizeCarNum(carNum);
    if (typeof fileName !== "string" || !target) return false;
    const western = parseWesternRelease(target);
    const uncensored = western ? null : parseUncensored6Digit(target);
    if (!western && (!/^(?:[A-Z0-9]+-)*[A-Z]*\d+$/.test(target) || /^FC2(?:-?PPV)?$/.test(target))) return false;

    const rawStem = fileName.normalize("NFKC").replace(/[‐‑‒–—―﹘﹣－]/g, "-").replace(/\.[A-Za-z0-9]{1,6}$/, "");
    const text = strip115WatermarkNoise(rawStem).toUpperCase();
    const number = fc2Number(target);

    if (western) {
        const sep = "[._\\s-]+";
        const westernPattern = `${escapeRegex(western.label)}${sep}(?:${western.year}|${western.shortYear})${sep}0?${Number(western.month)}${sep}0?${Number(western.day)}`;
        const regex = new RegExp(`(?<![A-Z0-9])${westernPattern}(?![A-Z0-9])`, "g");
        if (!regex.test(text)) return false;
        const evidence = text.replace(regex, " ");
        return !hasConflictingIdentity(evidence, null);
    }

    if (uncensored) {
        const allowedAliases = uncensored.source ? ONE115_UNCENSORED_SOURCE_ALIASES[uncensored.source] ?? [uncensored.source] : [...KNOWN_UNCENSORED_SOURCES];
        const aliasPattern = allowedAliases.map(escapeRegex).join("|");
        const corePattern = `${uncensored.date}[\\s_-]*${uncensored.num}`;
        const uncensoredRegex = new RegExp(`(?<![A-Z0-9])(?:(?:${aliasPattern})[\\s_-]+)?${corePattern}(?:[\\s_-]+(?:${aliasPattern}))?(?![A-Z0-9])`, "g");
        if (!uncensoredRegex.test(text)) return false;
        if (uncensored.source) {
            const disallowed = [...KNOWN_UNCENSORED_SOURCES].filter(alias => !allowedAliases.includes(alias));
            if (disallowed.some(alias => new RegExp(`(?<![A-Z0-9])${escapeRegex(alias)}(?![A-Z0-9])`).test(text))) return false;
        }
        const evidence = text.replace(uncensoredRegex, " ");
        return !hasConflictingIdentity(evidence, null);
    }

    const candidates = [target, ...resolveMgsEquivalents(target)];
    const pattern = number ? `FC2[\\s_-]*(?:PPV[\\s_-]*)?${number}` : `(?:${candidates.map(buildStandardPattern).join("|")})`;
    const explicitRegex = new RegExp(`(?<![A-Z0-9])${pattern}(?:${COMPACT_ATTACHED_SUFFIX})?(?![A-Z0-9])`, "g");
    const explicit = [...text.matchAll(explicitRegex)];
    // Remove only complete target occurrences before checking for conflicting identities.
    let evidence = text.replace(explicitRegex, " ");
    if (!explicit.length) {
        if (!number) return false;
        // Bare FC2 numbers must not be the numeric part of another provider's identity.
        const bare = new RegExp(`(?<![A-Z0-9])${number}(?![A-Z0-9])`, "g");
        if (!bare.test(text)) return false;
        evidence = text;
    }
    return !hasConflictingIdentity(evidence, number);
}

/** Detect promo/ad video filenames that should be ignored during folder fallback.
 * @param {unknown} fileName
 * @returns {boolean}
 */
export function is115PromoVideoName(fileName) {
    if (typeof fileName !== "string" || !fileName.trim()) return false;
    const stem = fileName.normalize("NFKC").replace(/\.[^.]{1,6}$/, "");
    return PROMO_VIDEO_KEYWORD_PATTERN.test(stem);
}

/** Validate an unnamed large video inside a matched folder when no identity-bearing video exists.
 * @param {Record<string, any> | null | undefined} entry
 * @param {unknown} carNum
 * @returns {boolean}
 */
export function is115UnnamedMainFeatureCandidate(entry, carNum) {
    if (!entry || entry.isFolder || typeof entry.name !== "string") return false;
    const name = entry.name.trim();
    const ext = name.match(/\.([^.]+)$/)?.[1]?.toLowerCase() || "";
    if (!ext || !VIDEO_EXTENSION_SET.has(ext)) return false;
    const size = Number(entry.size);
    if (!Number.isFinite(size) || size < SMALL_FEATURE_THRESHOLD_BYTES) return false;
    if (get115LowPriorityReason(entry) || is115PromoVideoName(name)) return false;
    const rawStem = name.normalize("NFKC").replace(/[‐‑‒–—―﹘﹣－]/g, "-").replace(/\.[A-Za-z0-9]{1,6}$/, "");
    const cleaned = strip115WatermarkNoise(rawStem).toUpperCase();
    const normalizedCarNum = normalizeCarNum(carNum);
    const fc2Num = normalizedCarNum ? fc2Number(normalizedCarNum) : null;
    return !hasConflictingIdentity(cleaned, fc2Num);
}

/** Return low-priority reason for trailers/samples or small videos (< 180 MB), or empty string for main features.
 * @param {{name?: unknown, size?: unknown}} match
 * @returns {"" | "疑似预告" | "小体积"}
 */
export function get115LowPriorityReason(match) {
    const stem = String(match?.name ?? "").replace(/\.[^.]+$/, "");
    if (TRAILER_KEYWORD_PATTERN.test(stem)) return "疑似预告";
    const size = Number(match?.size) || 0;
    if (size > 0 && size < SMALL_FEATURE_THRESHOLD_BYTES) return "小体积";
    return "";
}

/** Rank candidates non-destructively: main large features first, low-priority trailers/small files last.
 * @template {{name?: unknown, size?: unknown}} T
 * @param {readonly T[]} matches
 * @returns {(T & {lowPriorityReason: "" | "疑似预告" | "小体积"})[]}
 */
export function rank115Candidates(matches) {
    return (Array.isArray(matches) ? matches : [])
        .map((match) => ({ ...match, lowPriorityReason: get115LowPriorityReason(match) }))
        .sort((left, right) => {
            const leftLow = left.lowPriorityReason ? 1 : 0;
            const rightLow = right.lowPriorityReason ? 1 : 0;
            if (leftLow !== rightLow) return leftLow - rightLow;
            return (Number(right.size) || 0) - (Number(left.size) || 0);
        });
}

/** Find sibling external subtitles and cover images sharing the video stem in the same directory.
 * @param {readonly Record<string, any>[]} dirEntries
 * @param {unknown} videoName
 */
export function findSiblingAssets(dirEntries, videoName) {
    const rawVideo = typeof videoName === "string" ? videoName.trim() : "";
    const videoStem = rawVideo.replace(/\.[^.]+$/, "");
    if (!videoStem || !Array.isArray(dirEntries)) return { subtitles: [], covers: [], all: [] };
    const videoStemLower = videoStem.toLowerCase();
    /** @type {any[]} */ const subtitles = [];
    /** @type {any[]} */ const covers = [];
    for (const entry of dirEntries) {
        if (!entry || entry.isFolder || !entry.fileId) continue;
        const name = String(entry.name || "").trim();
        if (!name || name === rawVideo) continue;
        const extMatch = name.match(/\.([^.]+)$/);
        if (!extMatch) continue;
        const ext = extMatch[1].toLowerCase();
        const entryStem = name.slice(0, name.length - extMatch[0].length);
        const entryStemLower = entryStem.toLowerCase();
        if (SUBTITLE_SIBLING_EXTENSIONS.has(ext)) {
            let langSuffix = "";
            if (entryStemLower !== videoStemLower) {
                if (!entryStemLower.startsWith(`${videoStemLower}.`)) continue;
                const tail = entryStem.slice(videoStem.length);
                if (!SUBTITLE_LANG_SUFFIX.test(tail)) continue;
                langSuffix = tail;
            }
            subtitles.push({ ...entry, kind: /** @type {const} */ ("subtitle"), ext, langSuffix });
        } else if (COVER_SIBLING_EXTENSIONS.has(ext) && entryStemLower === videoStemLower) {
            covers.push({ ...entry, kind: /** @type {const} */ ("cover"), ext, langSuffix: "" });
        }
    }
    return { subtitles, covers, all: [...subtitles, ...covers] };
}

/** Strip browser-specific tokens and dangerous shell/command characters from User-Agent. @param {unknown} [userAgent] */
export function sanitize115DirectUserAgent(userAgent = globalThis.navigator?.userAgent ?? "") {
    let value = String(userAgent ?? "");
    if (/\b115Browser\//i.test(value)) {
        value = value.replace(/\s*115Browser\/[^\s]+/gi, "").replace(/\s*Chromium\/[^\s]+/gi, "");
    }
    return value.replace(/["\\\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim();
}

/** Encode a direct URL and sanitize UA/title for PotPlayer clipboard command invocation. @param {unknown} directUrl @param {{userAgent?: unknown, title?: unknown}} [options] */
export function build115PotPlayerCommand(directUrl, options = {}) {
    let parsed;
    try {
        parsed = new URL(String(directUrl ?? "").trim());
    } catch {
        throw new TypeError("115 直链地址无效");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new TypeError("115 直链协议无效");
    }
    const encodedUrl = parsed.href
        .replace(/%(?![0-9A-Fa-f]{2})/g, "%25")
        .replace(/@/g, "%40")
        .replace(/#/g, "%23")
        .replace(/\s/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`)
        .replace(/[^\x20-\x7e]/g, (ch) => encodeURIComponent(ch));
    const cleanUa = sanitize115DirectUserAgent(options.userAgent);
    const cleanTitle = String(options.title ?? "").replace(/["\\\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim();
    return [
        `potplayer://${encodedUrl}`,
        `/user_agent="${cleanUa}"`,
        '/referer="https://115.com/"',
        cleanTitle ? `/title="${cleanTitle}"` : "",
    ].filter(Boolean).join(" ");
}

export function format115Size(/** @type {unknown} */ bytes) { const value = Number(bytes) || 0; if (!value) return "0 B"; const units = ["B", "KB", "MB", "GB", "TB"], index = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024))); return `${(value / 1024 ** index).toFixed(index ? 2 : 0)} ${units[index]}`; }

/** Extract deduplicated version micro-tags (C / 破解 / 4K / LTX) and hard-subtitle state from matched 115 filenames.
 * Note: keep 4K detection filename-based for now; do not hardcode unverified 115 vdi clarity enum values.
 * @param {unknown} matches
 * @param {{maxTags?: number}} [options]
 * @returns {{tags: string[], visibleTags: string[], hasHardSubtitle: boolean}}
 */
export function extract115BadgeMeta(matches, options = {}) {
    const list = Array.isArray(matches) ? matches : matches ? [matches] : [];
    const found = new Set();
    for (const item of list) {
        const raw = typeof item === "string" ? item : item?.name;
        if (typeof raw !== "string" || !raw.trim()) continue;
        const rawStem = raw.normalize("NFKC").replace(/[‐‑‒–—―﹘﹣－]/g, "-").replace(/\.[^.]{1,6}$/, "");
        const stem = strip115WatermarkNoise(rawStem);
        if (BADGE_SUBTITLE_PATTERN.test(stem) || BADGE_COMPACT_SUBTITLE_PATTERN.test(stem)) found.add("C");
        if (BADGE_UNCENSORED_PATTERN.test(stem) || BADGE_COMPACT_UNCENSORED_PATTERN.test(stem)) found.add("破解");
        if (BADGE_4K_PATTERN.test(stem)) found.add("4K");
        if (BADGE_LTX_PATTERN.test(stem)) found.add("LTX");
    }
    const tags = BADGE_TAG_PRIORITY.filter((tag) => found.has(tag));
    const maxTags = Math.max(1, Math.min(BADGE_TAG_PRIORITY.length, Math.trunc(Number(options?.maxTags ?? 3) || 3)));
    return {
        tags,
        visibleTags: tags.slice(0, maxTags),
        hasHardSubtitle: found.has("C"),
    };
}
/** Split filename into stem and extension, ignoring non-extension dot segments and folders.
 * @param {string} rawName
 * @param {{isFolder?: boolean}} [options]
 */
export function splitNameAndExt(rawName, options = {}) {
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

/** Normalize Unicode punctuation and strip torrent/hash noise before code/tag parsing.
 * @param {string} text
 * @returns {string}
 */
export function normalizeTextForParse(text) {
    return String(text ?? "")
        .normalize("NFKC")
        .replace(/[‐‑‒–—―﹘﹣－]/g, "-")
        .replace(/urn:btih:[a-z0-9]+/gi, " ")
        .replace(/\|(?:\d{6,}|[a-f0-9]{32})(?=\|)/gi, "| ");
}

/** Normalize a raw movie code into canonical form (FC2-PPV-*, MGS prefixed, or standard uppercase).
 * @param {string} code
 * @returns {string}
 */
export function normalizeCodeValue(code) {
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

/** Build a case-insensitive regex that locates a normalized movie code within a cleaned filename stem.
 * @param {string} code
 * @returns {RegExp | null}
 */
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

/** Format a numeric or alpha disc token into uniform lowercase `cd1..cdN`.
 * @param {unknown} rawToken
 * @returns {string}
 */
export function formatDiscToken(rawToken) {
    const token = String(rawToken ?? "").trim();
    const num = /^\d+$/.test(token) ? Number(token) : (token.toLowerCase().charCodeAt(0) - 96);
    return Number.isFinite(num) && num >= 1 ? `cd${num}` : "";
}

/**
 * Scan same-code sibling filenames (including self) to determine whether bare `c` is a disc token.
 * Each filename contributes at most one leading bare alpha candidate so single-file `SSIS-402-B-C.mp4`
 * only yields `b` (never `b` + `c`).
 * @param {readonly string[]} siblingNames
 * @param {string} resolvedCode
 * @returns {{ active: boolean, letters: Set<string> }}
 */
export function buildAlphaDiscContext(siblingNames, resolvedCode) {
    /** @type {Set<string>} */
    const letters = new Set();
    const codeRegex = buildCodeSearchRegex(resolvedCode);
    if (!codeRegex) return { active: false, letters };
    for (const rawName of Array.isArray(siblingNames) ? siblingNames : []) {
        const { stem, ext } = splitNameAndExt(String(rawName ?? ""));
        const extLower = ext.slice(1).toLowerCase();
        if (!extLower || !VIDEO_EXTENSION_SET.has(extLower)) continue;
        const cleaned = strip115WatermarkNoise(normalizeTextForParse(stem));
        if (!cleaned) continue;
        const m = codeRegex.exec(cleaned);
        if (!m) continue;
        const afterCode = cleaned.slice(m.index + m[0].length);
        // Strip leading compact resolution+suffix (e.g., 1080PUC -> UC) before scanning bare alpha token
        const afterCompactSafe = afterCode.replace(
            /(?:^|([-_.\s\[\](){}【】（）]))(8K|4K|2160P|1440P|1080P|720P|FHD|UHD|HD)(UC|CU|UNC|CHS|CHT|CH|C|U)(?=$|[^A-Za-z0-9])/gi,
            (_, sep = "", _res, suffix) => `${sep || " "}${suffix}`,
        );
        const cand = afterCompactSafe.match(ALPHA_DISC_CANDIDATE_PATTERN);
        if (!cand) continue;
        const afterToken = afterCompactSafe.slice(cand[0].length);
        if (!BARE_DISC_TRAILING_PATTERN.test(afterToken)) continue;
        letters.add(cand[1].toLowerCase());
    }
    // Activate bare `c` -> cd3 when at least 2 distinct letters and either `a` exists or `b`+`c` coexist.
    const active = letters.size >= 2 && (letters.has("a") || (letters.has("b") && letters.has("c")));
    return { active, letters };
}

/**
 * Sole extractor for bare alpha disc tokens `[a-h]`, operating strictly in `afterCompactSafe` coordinates.
 * Non-ambiguous `a/b/d/e/f/g/h` always emit `cd1/cd2/cd4..cd8`; `c` only emits `cd3` when `alphaContext.active`.
 * @param {string} afterCompactSafe
 * @param {{ active: boolean, letters?: Set<string> }} alphaContext
 * @returns {{ disc: string, token: string, maskedAfterCompact: string, disambiguatedC: boolean }}
 */
export function extractAlphaDiscFromAfterCode(afterCompactSafe, alphaContext) {
    const empty = { disc: "", token: "", maskedAfterCompact: afterCompactSafe, disambiguatedC: false };
    const cand = afterCompactSafe.match(ALPHA_DISC_CANDIDATE_PATTERN);
    if (!cand) return empty;
    const matchEnd = cand[0].length;
    const afterToken = afterCompactSafe.slice(matchEnd);
    if (!BARE_DISC_TRAILING_PATTERN.test(afterToken)) return empty;
    const token = cand[1].toLowerCase();
    if (token === "c" && !alphaContext?.active) return empty;
    const tokenOffset = matchEnd - cand[1].length;
    return {
        disc: formatDiscToken(token),
        token,
        maskedAfterCompact: `${afterCompactSafe.slice(0, tokenOffset)} ${afterCompactSafe.slice(matchEnd)}`,
        disambiguatedC: token === "c",
    };
}

/**
 * Explicit keyword (`cd/disc/part/...` + number or `[a-h]`) and bare-numeric disc extractor.
 * Never matches bare alpha `[a-h]` so standalone `-C` / `-C-1080P` can never become `cd3`.
 * @param {string} cleaned
 * @param {string} resolvedCode
 * @returns {string}
 */
export function extractOrganizeDisc(cleaned, resolvedCode) {
    const codeRegex = buildCodeSearchRegex(resolvedCode);
    if (codeRegex) {
        const explicitAfterCode = cleaned.match(
            new RegExp(`${codeRegex.source}[-_.\\s\\[\\](){}]*(?:part|pt|cd|disc|vol|volume|ep)[-_.\\s\\[\\](){}]*0*(\\d{1,3}|[a-h])(?=$|[^A-Za-z0-9])`, "i"),
        );
        if (explicitAfterCode) return formatDiscToken(explicitAfterCode[1]);
        // Bare numeric: allow 0..2 separated known tags OR 1 compact-attached known tag (e.g., PPPD510c_1.mp4 -> cd1).
        const bareAfterCode = cleaned.match(
            new RegExp(`${codeRegex.source}(?:(?:[-_.]+${ORGANIZE_INTERMEDIATE_TAGS}){0,2}|${ORGANIZE_INTERMEDIATE_TAGS})[-_.]+0*(\\d{1,2})(?=$|[^A-Za-z0-9])`, "i"),
        );
        if (bareAfterCode) {
            const afterDisc = cleaned.slice((bareAfterCode.index ?? 0) + bareAfterCode[0].length);
            const numericVal = Number(bareAfterCode[1]);
            if (numericVal >= 1 && numericVal <= BARE_DISC_MAX_NUMBER && BARE_DISC_TRAILING_PATTERN.test(afterDisc)) {
                return formatDiscToken(String(numericVal));
            }
        }
    }
    const standalone = cleaned.match(
        /(?:^|[-_.\s\[\](){}])(?:part|pt|cd|disc|vol|volume|ep)[-._\s\[\](){}]*0*(\d{1,3}|[a-h])(?=$|[^A-Za-z0-9])/i,
    );
    return standalone ? formatDiscToken(standalone[1]) : "";
}

/** Detect an artwork keyword token from a stem after removing explicit disc markers.
 * @param {string} stem
 * @returns {string}
 */
function detectArtworkToken(stem) {
    const withoutDiscs = stem.replace(/(?:^|[^A-Za-z0-9])(?:disc|cd)[-_\s]*\d+/gi, " ");
    const english = withoutDiscs.toLowerCase().split(/[^a-z0-9]+/).find((token) => ARTWORK_ENGLISH_TOKENS.has(token));
    if (english) return english;
    return ARTWORK_CJK_TOKENS.find((token) => withoutDiscs.includes(token)) || "";
}

/** Normalize a date string into `YYYY-MM-DD` when possible.
 * @param {unknown} rawDate
 * @returns {string}
 */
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

/** Normalize actor list from array or delimited string into deduplicated sanitized names.
 * @param {unknown} rawActors
 * @param {unknown} rawSingleActor
 * @returns {string[]}
 */
export function normalizeActorList(rawActors, rawSingleActor) {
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
 * Detect normalized, mutually-exclusive, canonically ordered suffix tags using an already-resolved code.
 * @param {unknown} fileName
 * @param {string} resolvedCode
 * @param {{forceLtx?: boolean, includeDisc?: boolean, includeTags?: boolean, siblingNames?: readonly string[]}} [options]
 * @returns {string[]}
 */
export function detect115SuffixTagsCore(fileName, resolvedCode, options = {}) {
    const { stem, ext } = splitNameAndExt(String(fileName ?? ""));
    const cleaned = strip115WatermarkNoise(normalizeTextForParse(stem));
    if (!cleaned) return [];
    const extLower = ext.slice(1).toLowerCase();
    const isNonVideoFile = Boolean(extLower) && !VIDEO_EXTENSION_SET.has(extLower);

    const safeCode = String(resolvedCode ?? "");
    const includeTags = options.includeTags !== false;
    const includeDisc = options.includeDisc !== false;
    const codeRegex = buildCodeSearchRegex(safeCode);
    const codeMatch = codeRegex ? codeRegex.exec(cleaned) : null;
    const withoutCode = codeMatch
        ? `${cleaned.slice(0, codeMatch.index)} ${cleaned.slice(codeMatch.index + codeMatch[0].length)}`
        : cleaned;
    const afterCode = codeMatch ? cleaned.slice(codeMatch.index + codeMatch[0].length) : cleaned;

    /** @type {Set<string>} */
    const found = new Set();
    /** @type {Record<string, string>} */
    const compactResMap = { "8k": "8K", "4k": "4K", "2160p": "4K", uhd: "4K", "1440p": "1440P", "1080p": "1080P", fhd: "1080P", "720p": "720P", hd: "720P" };
    let afterCompactSafe = afterCode;
    let compactPending720 = false;
    if (safeCode) {
        const compactRegex = /(?:^|([-_.\s\[\](){}【】（）]))(8K|4K|2160P|1440P|1080P|720P|FHD|UHD|HD)(UC|CU|UNC|CHS|CHT|CH|C|U)(?=$|[^A-Za-z0-9])/gi;
        afterCompactSafe = afterCode.replace(compactRegex, (_, sep = "", res, suffix) => {
            if (includeTags) {
                const mapped = compactResMap[res.toLowerCase()];
                if (mapped === "720P") compactPending720 = true;
                else if (mapped) found.add(mapped);
            }
            return `${sep || " "}${suffix}`;
        });
    }

    const siblingNames = Array.isArray(options.siblingNames) ? options.siblingNames : [String(fileName ?? "")];
    const alphaRes = isNonVideoFile
        ? { disc: "", token: "", maskedAfterCompact: afterCompactSafe, disambiguatedC: false }
        : extractAlphaDiscFromAfterCode(afterCompactSafe, buildAlphaDiscContext(siblingNames, safeCode));
    const maskedAfterCompact = alphaRes.maskedAfterCompact;

    if (!includeTags) {
        if (includeDisc) {
            const disc = alphaRes.disc || extractOrganizeDisc(cleaned, safeCode);
            if (disc) found.add(disc);
        }
        return sort115SuffixTags([...found]);
    }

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

    if (safeCode) {
        if (/(?:^|[^A-Za-z0-9])(?:uc|cu|unc)(?=$|[^A-Za-z0-9])/i.test(maskedAfterCompact)) {
            found.add("C");
            if (!hasLtx) found.add("破解");
        } else {
            if (/(?:^|[^A-Za-z0-9])(?:chs|cht|ch|c)(?=$|[^A-Za-z0-9])(?![-_]\d+(?!\d)(?!(?:k(?=$|[^A-Za-z]|\d)|p(?=$|[^A-Za-z0-9])|\s*fps(?=$|[^A-Za-z0-9])|[x×*]\d)))/i.test(maskedAfterCompact)) found.add("C");
            if (!hasLtx && /(?:^|[^A-Za-z0-9])(?:u|un|unc|uncensored|restored)(?=$|[^A-Za-z0-9])/i.test(maskedAfterCompact)) {
                found.add("破解");
            }
        }
    }

    const artwork = detectArtworkToken(withoutCode);
    if (artwork) found.add(artwork);

    if (includeDisc) {
        const disc = alphaRes.disc || extractOrganizeDisc(cleaned, safeCode);
        if (disc) found.add(disc);
    }

    return sort115SuffixTags([...found]);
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
 * @property {string} titlezh
 * @property {string} actor
 * @property {string} actors
 * @property {string} maker
 * @property {string} series
 * @property {string} date
 * @property {string} year
 */

/** Build all 18+ normalized template fields using an already-resolved code.
 * @param {unknown} fileName
 * @param {string} resolvedCode
 * @param {Record<string, any>} [meta]
 * @param {{forceLtx?: boolean, verified?: boolean, includeDisc?: boolean, tags?: readonly string[], siblingNames?: readonly string[]}} [options]
 * @returns {Template115Fields}
 */
export function build115TemplateFieldsCore(fileName, resolvedCode, meta = {}, options = {}) {
    const rawName = String(fileName ?? "");
    const { ext } = splitNameAndExt(rawName);
    const safeMeta = meta && typeof meta === "object" ? meta : {};
    const explicitVerified = options.verified === false || safeMeta.verified === false ? false : undefined;
    const verified = explicitVerified !== false && Boolean(resolvedCode);
    const code = verified ? String(resolvedCode) : "";

    const includeDisc = options.includeDisc !== false;
    const allTags = code
        ? (Array.isArray(options.tags)
            ? sort115SuffixTags(
                options.tags
                    .map((tag) => String(tag ?? "").trim())
                    .filter((tag) => Boolean(tag) && (includeDisc || !/^(?:cd|sp)/i.test(tag))),
            )
            : detect115SuffixTagsCore(rawName, code, {
                forceLtx: Boolean(options.forceLtx),
                includeDisc,
                siblingNames: options.siblingNames,
            }))
        : [];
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
        titlezh: resolve115TitleZhField({
            titleZh: safeMeta.titleZh ?? safeMeta.titlezh ?? "",
            title: safeMeta.title ?? "",
            code,
        }),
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

const ILLEGAL_FILENAME_CHARS = /[/\\:*?"<>|\x00-\x1f]/g;

/** Extract canonical studio/series prefix from a normalized movie code.
 * @param {string} code
 * @returns {string}
 */
export function extract115CodePrefix(code) {
    if (!code) return "";
    const tokyoHot = code.match(/^(Tokyo-Hot)-n?\d+$/i);
    if (tokyoHot) return tokyoHot[1];
    const uncensoredWithAlias = code.match(/^\d{6}[-_]\d{2,4}-([A-Za-z0-9]+)$/);
    if (uncensoredWithAlias) return uncensoredWithAlias[1];
    const western = code.match(/^([A-Za-z][A-Za-z0-9]*)\.\d{4}\.\d{2}\.\d{2}$/);
    if (western) return western[1];
    return code.replace(/-\d+$/, "").replace(/_\d+-.*$/, "");
}

/** Sanitize a single filename or path segment without collapsing valid separators.
 * @param {unknown} value
 * @returns {string}
 */
export function sanitize115Segment(value) {
    return String(value ?? "").replace(ILLEGAL_FILENAME_CHARS, " ").replace(/\s+/g, " ").trim();
}

/** Strip duplicate movie codes (including MGS/FC2/Tokyo-Hot/zero-padded variants), empty brackets, and edge connectors from a title.
 * @param {unknown} title
 * @param {unknown} code
 * @returns {string}
 */
export function strip115CodeFromTitle(title, code) {
    const rawTitle = String(title ?? "").trim();
    const rawCode = String(code ?? "").trim();
    if (!rawTitle || !rawCode) return rawTitle;
    const normalized = normalizeCarNum(rawCode) || rawCode.toUpperCase();
    const candidates = [normalized, ...resolveMgsEquivalents(normalized)];
    /** @type {RegExp[]} */
    const patterns = [];
    for (const candidate of candidates) {
        const fc2 = candidate.match(/^FC2[-_.\s]*(?:PPV[-_.\s]*)?0*(\d+)$/i);
        if (fc2) {
            patterns.push(new RegExp(`(?:FC2[-_.\\s]*(?:PPV[-_.\\s]*)?|PPV[-_.\\s]*)0*${escapeRegex(fc2[1])}(?![0-9])`, "gi"));
            continue;
        }
        const tokyoHot = candidate.match(/^TOKYO[-_\s]*HOT[-_\s]*N?0*(\d{3,5})$/i);
        if (tokyoHot) {
            patterns.push(new RegExp(`(?:Tokyo[-_.\\s]*Hot[-_.\\s]*[nN]?|TokyoHot[nN]?|Hot[-_.\\s]*[nN]?)0*${escapeRegex(tokyoHot[1])}(?![0-9])`, "gi"));
            continue;
        }
        const uncensored = parseUncensored6Digit(candidate);
        if (uncensored) {
            const aliasGroup = uncensored.source
                ? (ONE115_UNCENSORED_SOURCE_ALIASES[uncensored.source] ?? [uncensored.source]).map(escapeRegex).join("|")
                : "";
            patterns.push(new RegExp(
                aliasGroup
                    ? `(?:(?:${aliasGroup})[-_.\\s]*)?${uncensored.date}[-_.\\s]*${uncensored.num}(?:[-_.\\s]*(?:${aliasGroup}))?(?![0-9])`
                    : `${uncensored.date}[-_.\\s]*${uncensored.num}(?![0-9])`,
                "gi",
            ));
            continue;
        }
        const standard = candidate.match(/^([A-Z0-9]+)[-_.\s]+0*(\d{1,7})$/) || candidate.match(/^([A-Z0-9]*[A-Z])0*(\d{1,7})$/);
        if (standard) {
            patterns.push(new RegExp(`(?<![A-Za-z0-9])${escapeRegex(standard[1])}[-_.\\s]*0*${escapeRegex(standard[2])}(?![0-9])`, "gi"));
            continue;
        }
        patterns.push(new RegExp(`(?<![A-Za-z0-9])${escapeRegex(candidate).replace(/[-_.]/g, "[-_.\\s]*")}(?![A-Za-z0-9])`, "gi"));
    }
    let cleaned = rawTitle;
    for (const pattern of patterns) {
        cleaned = cleaned.replace(pattern, " ");
    }
    return cleaned
        .replace(/[\[【(（]\s*[\]】)）]/g, " ")
        .replace(/^[\s\-_.\u00b7|]+|[\s\-_.\u00b7|]+$/g, "")
        .replace(/\s{2,}/g, " ")
        .trim();
}

/** Check whether any template string references `${varName}` verbatim.
 * @param {unknown} templates
 * @param {unknown} varName
 * @returns {boolean}
 */
export function templateUses115Variable(templates, varName) {
    const name = typeof varName === "string" ? varName.trim() : "";
    if (!name) return false;
    const pattern = new RegExp(`\\$\\{${escapeRegex(name)}\\}`);
    const list = Array.isArray(templates) ? templates : [templates];
    return list.some((item) => typeof item === "string" && pattern.test(item));
}

/** Check whether a title already contains Chinese characters without Japanese kana.
 * @param {unknown} title
 * @returns {boolean}
 */
export function isAlreadyChineseTitle(title) {
    const text = String(title ?? "").trim();
    if (!text) return false;
    if (/[\u3040-\u30ff\u31f0-\u31ff\uff65-\uff9f\u{1aff0}-\u{1b16f}]/u.test(text)) return false;
    return /[\u4e00-\u9fff]/.test(text);
}

/** Truncate a string by Unicode code points without splitting surrogate pairs, stripping trailing spaces and dots.
 * @param {unknown} value
 * @param {number} [maxCodePoints]
 * @returns {string}
 */
export function truncate115UnicodeCodePoints(value, maxCodePoints = 60) {
    const str = String(value ?? "");
    const limit = Number.isFinite(maxCodePoints) && maxCodePoints > 0 ? Math.trunc(maxCodePoints) : 60;
    return Array.from(str).slice(0, limit).join("").replace(/[\s.]+$/, "");
}

/** Resolve cleaned, code-stripped, 60-code-point `${titlezh}` field with fallback to cleaned original title.
 * @param {{titleZh?: unknown, title?: unknown, code?: unknown, maxCodePoints?: number}} [input]
 * @returns {string}
 */
export function resolve115TitleZhField(input = {}) {
    const { titleZh = "", title = "", code = "", maxCodePoints = 60 } = input && typeof input === "object" ? input : {};
    const cleanCandidate = (/** @type {unknown} */ raw) => {
        const singleLine = String(raw ?? "").replace(/[\r\n]+/g, " ");
        const stripped = strip115CodeFromTitle(singleLine, code);
        const sanitized = sanitize115Segment(stripped);
        return truncate115UnicodeCodePoints(sanitized, maxCodePoints);
    };
    const resolvedZh = cleanCandidate(titleZh);
    if (resolvedZh) return resolvedZh;
    return cleanCandidate(title);
}

/** Render a filename template with leading separator absorption, empty bracket cleanup, illegal char stripping, and extension preservation.
 * @param {unknown} template
 * @param {Record<string, unknown> | null | undefined} fields
 * @param {{ext?: unknown, maxLength?: number, verified?: boolean, allowUnverified?: boolean}} [options]
 * @returns {string}
 */
export function render115TemplateString(template, fields, options = {}) {
    const safeFields = fields && typeof fields === "object" ? fields : {};
    if (options.verified === false || safeFields.verified === false) return "";
    if (!options.allowUnverified && !String(safeFields.code ?? "").trim()) return "";

    const rawTemplate = String(template ?? "");
    if (!rawTemplate.trim()) return "";
    const explicitExt = typeof options.ext === "string" ? sanitize115Segment(options.ext).replace(/\s+/g, "") : "";
    const normalizedExt = explicitExt && !explicitExt.startsWith(".") ? `.${explicitExt}` : explicitExt;
    const inlineExtMatch = !normalizedExt ? rawTemplate.match(/(\.[A-Za-z0-9]{1,8})$/) : null;
    const inlineExt = inlineExtMatch ? inlineExtMatch[1] : "";
    const stemTemplate = inlineExt ? rawTemplate.slice(0, -inlineExt.length) : rawTemplate;
    const finalExt = normalizedExt || inlineExt;

    const replaced = stemTemplate.replace(/([-_.\s]*)\$\{(\w+)\}/g, (_, sep, key) => {
        if (!Object.prototype.hasOwnProperty.call(safeFields, key)) return "";
        const sanitized = sanitize115Segment(safeFields[key]);
        return sanitized ? `${sep}${sanitized}` : "";
    });
    const withoutEmptyBrackets = replaced.replace(/([-_.\s]*)(?:\[\s*\]|\(\s*\)|【\s*】|（\s*）)/g, "");
    const maxLength = Number.isFinite(options.maxLength) && Number(options.maxLength) > 0 ? Number(options.maxLength) : 180;
    const base = sanitize115Segment(withoutEmptyBrackets)
        .replace(/^[-_.\s]+/, "")
        .slice(0, maxLength)
        .replace(/[. ]+$/, "");
    if (!base) return "";
    return finalExt ? `${base}${finalExt}` : base;
}

/**
 * @typedef {Object} Preview115RenameOptions
 * @property {boolean} [uppercase]
 * @property {boolean} [keepTitle]
 * @property {boolean} [keepSuffix]
 * @property {number} [maxLength]
 * @property {string} [template]
 * @property {string} [title]
 * @property {string} [titleZh]
 * @property {string} [titlezh]
 * @property {string} [actors]
 * @property {string} [actor]
 * @property {string} [maker]
 * @property {string} [series]
 * @property {string} [date]
 * @property {string} [year]
 * @property {string} [prefix]
 * @property {string} [c]
 * @property {string} [crack]
 * @property {string} [ltx]
 * @property {string} [leak]
 * @property {string} [vr]
 * @property {string} [res]
 * @property {string} [fps]
 * @property {string} [disc]
 * @property {string} [tags]
 * @property {Record<string, any>} [meta]
 * @property {boolean} [stripCodeFromTitle]
 * @property {boolean} [absorbSeparator]
 * @property {boolean} [verified]
 * @property {boolean} [forceLtx]
 * @property {readonly string[]} [siblingNames]
 */

// Legacy media extensions accepted by matches115FileName outside ONE115_VIDEO_EXTENSIONS / MEDIA_OR_ARCHIVE_EXTS.
// Kept private so non-extension suffixes (.part1/.cd2/.4k/.foo/.09) and sibling video checks remain unchanged.
const LEGACY_PRESERVED_MEDIA_EXTS = new Set([
    "rm", "3gp", "3g2", "mts", "vob", "ogv", "ogm", "divx", "f4v", "asf",
    "mpe", "tp", "trp", "dv", "ifo", "bdmv", "m2p", "m2v", "mpv", "swf", "wtv", "mxf",
]);

/** @param {string} fileName @param {string} carNum @param {Preview115RenameOptions} [options] */
export function preview115Rename(fileName, carNum, options = {}) {
    const rawName = String(fileName ?? "");
    if (options.verified === false) return rawName;
    const { stem: knownStem, ext: knownExt } = splitNameAndExt(rawName);
    const trimmedRaw = rawName.trim();
    const fallbackExtMatch = !knownExt ? trimmedRaw.match(/(\.[A-Za-z0-9]{2,4})$/) : null;
    const fallbackExt = fallbackExtMatch && LEGACY_PRESERVED_MEDIA_EXTS.has(fallbackExtMatch[1].slice(1).toLowerCase())
        ? fallbackExtMatch[1]
        : "";
    const stem = fallbackExt ? trimmedRaw.slice(0, -fallbackExt.length) : knownStem;
    const outputExt = knownExt || fallbackExt;
    const parseName = fallbackExt ? stem : rawName;
    const safeRawCode = String(carNum ?? "").trim();
    const matchCode = normalizeCodeValue(normalizeCarNum(safeRawCode) || safeRawCode.toUpperCase());
    if (!matchCode) return rawName;
    const displayCode = options.uppercase === false ? safeRawCode : safeRawCode.toUpperCase();
    const includeTags = options.keepSuffix !== false;
    const baseMeta = options.meta && typeof options.meta === "object" ? options.meta : {};
    const mergedMeta = {
        ...baseMeta,
        code: matchCode,
        ...(options.title !== undefined ? { title: options.title } : {}),
        ...(options.titleZh !== undefined ? { titleZh: options.titleZh } : {}),
        ...(options.titlezh !== undefined ? { titlezh: options.titlezh } : {}),
        ...(options.actor !== undefined ? { actor: options.actor } : {}),
        ...(options.actors !== undefined ? { actors: options.actors } : {}),
        ...(options.maker !== undefined ? { maker: options.maker } : {}),
        ...(options.series !== undefined ? { series: options.series } : {}),
        ...(options.date !== undefined ? { date: options.date } : {}),
        ...(options.year !== undefined ? { year: options.year } : {}),
    };
    const siblingNames = Array.isArray(options.siblingNames) ? options.siblingNames : undefined;
    const rawTags = includeTags
        ? detect115SuffixTagsCore(parseName, matchCode, { forceLtx: Boolean(options.forceLtx), includeDisc: true, siblingNames })
        : detect115SuffixTagsCore(parseName, matchCode, { forceLtx: false, includeDisc: true, includeTags: false, siblingNames });
    const fields = build115TemplateFieldsCore(parseName, matchCode, mergedMeta, {
        tags: rawTags,
        verified: true,
        forceLtx: Boolean(options.forceLtx),
        includeDisc: true,
        siblingNames,
    });
    fields.code = displayCode;
    if (options.prefix !== undefined) fields.prefix = String(options.prefix);
    if (options.res !== undefined) fields.res = String(options.res);
    if (options.fps !== undefined) fields.fps = String(options.fps);
    if (options.disc !== undefined) fields.disc = String(options.disc);
    if (options.ltx !== undefined) fields.ltx = String(options.ltx);
    if (options.vr !== undefined) fields.vr = String(options.vr);
    if (options.c !== undefined) fields.c = String(options.c);
    if (options.crack !== undefined) fields.crack = String(options.crack);
    if (options.leak !== undefined) fields.leak = String(options.leak);
    if (options.tags !== undefined) fields.tags = String(options.tags);
    const maxLength = options.maxLength || 180;
    const template = String(options.template ?? "").trim();
    if (template && template !== "${code}${suffix}") {
        const rendered = render115TemplateString(template, fields, { ext: outputExt, maxLength, verified: true });
        if (rendered) return rendered;
    }
    const titleSuffix = options.keepTitle ? ` ${stem.replace(/^.*?\s+/, "")}` : "";
    const fallbackBase = sanitize115Segment(`${displayCode}${titleSuffix}${fields.suffix}`).slice(0, maxLength).replace(/[. ]+$/, "");
    return fallbackBase ? `${fallbackBase}${outputExt.replace(ILLEGAL_FILENAME_CHARS, "")}` : rawName;
}
