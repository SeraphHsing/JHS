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
const RENAME_TAG_PATTERN = new RegExp(
    [
        "(?:^|[-_.\\s\\[【(（]|(?<=[\\u4e00-\\u9fff]))",
        "(",
        [
            "(?:4K|8K)(?:(?:30|60|120)(?:FPS)?)?",
            "2160P(?:(?:30|60|120)(?:FPS)?)?",
            "3840[X×*]2160",
            "UHD",
            "H\\.?265",
            "HEVC",
            "LTX",
            "UC",
            "CU",
            "CHS",
            "CHT",
            "CN",
            "CH",
            "U",
            "C",
        ].join("|"),
        ")",
        "(?=$|[-_.\\s\\]】)）]|[\\u4e00-\\u9fff])",
        "|(",
        "无码流出|無碼流出|内嵌字幕|硬字幕|中字|中文|简中|繁中|双语|破解|无码|無碼|流出",
        ")",
    ].join(""),
    "gi",
);
const GENERIC_RENAME_CODE_PATTERN = new RegExp(
    `(?<![A-Z0-9])(?:FC2[\\s_-]*(?:PPV[\\s_-]*)?\\d+|(?:\\d{1,4}[A-Z]{2,8}|[A-Z]{2,8}|[A-Z]\\d{1,2}[\\s_-]+)\\d{2,7}|[A-Z][\\s_-]+\\d{2,7})(?:(${COMPACT_ATTACHED_SUFFIX}))?(?![A-Z0-9])`,
    "i",
);
const KNOWN_SITE_WATERMARK_TOKENS = new Set(["SIS001", "THZ", "T66Y", "98T", "1024"]);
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
/** @param {string} stem @param {string | null} target */
function locateRenameCodeSpan(stem, target) {
    /** @type {RegExp | null} */
    let matchRegex = null;
    if (target) {
        const western = parseWesternRelease(target);
        const uncensored = western ? null : parseUncensored6Digit(target);
        const number = western || uncensored ? null : fc2Number(target);
        if (western) {
            const sep = "[._\\s-]+";
            matchRegex = new RegExp(`(?<![A-Z0-9])${escapeRegex(western.label)}${sep}(?:${western.year}|${western.shortYear})${sep}0?${Number(western.month)}${sep}0?${Number(western.day)}(?![A-Z0-9])`, "i");
        } else if (uncensored) {
            const allowedAliases = uncensored.source ? ONE115_UNCENSORED_SOURCE_ALIASES[uncensored.source] ?? [uncensored.source] : [...KNOWN_UNCENSORED_SOURCES];
            const aliasPattern = allowedAliases.map(escapeRegex).join("|");
            matchRegex = new RegExp(`(?<![A-Z0-9])(?:(?:${aliasPattern})[\\s_-]+)?${uncensored.date}[\\s_-]*${uncensored.num}(?:[\\s_-]+(?:${aliasPattern}))?(?![A-Z0-9])`, "i");
        } else if (number) {
            const explicitFc2 = new RegExp(`(?<![A-Z0-9])FC2[\\s_-]*(?:PPV[\\s_-]*)?${number}(?:(${COMPACT_ATTACHED_SUFFIX}))?(?![A-Z0-9])`, "i");
            const explicitMatch = stem.match(explicitFc2);
            if (explicitMatch) {
                return { start: explicitMatch.index ?? 0, end: (explicitMatch.index ?? 0) + explicitMatch[0].length, compactSuffix: explicitMatch[1] || "" };
            }
            matchRegex = new RegExp(`(?<![A-Z0-9])${number}(?:(${COMPACT_ATTACHED_SUFFIX}))?(?![A-Z0-9])`, "i");
        } else {
            const candidates = [target, ...resolveMgsEquivalents(target)];
            matchRegex = new RegExp(`(?<![A-Z0-9])(?:${candidates.map(buildStandardPattern).join("|")})(?:(${COMPACT_ATTACHED_SUFFIX}))?(?![A-Z0-9])`, "i");
        }
    }
    const matched = (matchRegex ? stem.match(matchRegex) : null) || stem.match(GENERIC_RENAME_CODE_PATTERN);
    if (!matched) return null;
    return { start: matched.index ?? 0, end: (matched.index ?? 0) + matched[0].length, compactSuffix: matched[1] || "" };
}

/** @param {string} stem @param {{start: number, end: number, compactSuffix: string} | null} codeSpan */
function extractRenameDisc(stem, codeSpan) {
    let restStem = stem;
    if (codeSpan) {
        const before = stem.slice(0, codeSpan.start);
        const tail = stem.slice(codeSpan.end);
        const immediate = tail.match(/^[-_.\s]+((?:(?:CD|DISC|PART)[-_\s]*)?\d{1,2})(?=$|[-_.\s\[【(（])/i);
        if (immediate) {
            return {
                discSuffix: `-${immediate[1].toUpperCase().replace(/[_\s]+/g, "-")}`,
                restStem: `${before} ${tail.slice(immediate[0].length)}`,
            };
        }
        restStem = `${before} ${tail}`;
    }
    const explicit = restStem.match(/(?:^|[-_.\s\[【(（])((?:CD|DISC|PART)[-_\s]*\d{1,2})(?=$|[-_.\s\]】)）])/i);
    if (!explicit) return { discSuffix: "", restStem };
    const idx = explicit.index ?? 0;
    return {
        discSuffix: `-${explicit[1].toUpperCase().replace(/[_\s]+/g, "-")}`,
        restStem: `${restStem.slice(0, idx)} ${restStem.slice(idx + explicit[0].length)}`,
    };
}

/** @param {string} token */
function normalizeRenameTag(token) {
    const normalized = token.toUpperCase().replace(/\./g, "").replace(/[×*]/g, "X");
    if (normalized === "CU") return "UC";
    if (normalized === "CH") return "C";
    return normalized;
}

/** @param {string} compactSuffix @param {string} restStem */
function extractRenameTags(compactSuffix, restStem) {
    /** @type {string[]} */
    const tags = [];
    if (compactSuffix) {
        const upper = compactSuffix.toUpperCase();
        if (/UHD/.test(upper)) tags.push("UHD");
        const remainder = upper.replace(/FHD|UHD|HD/g, "");
        const sub = remainder.match(/UC|CU|CHS|CHT|CH|U|C/)?.[0];
        if (sub) tags.push(normalizeRenameTag(sub));
    }
    RENAME_TAG_PATTERN.lastIndex = 0;
    for (const match of restStem.matchAll(RENAME_TAG_PATTERN)) {
        const raw = match[1] || match[2];
        if (!raw) continue;
        tags.push(match[1] ? normalizeRenameTag(raw) : raw);
    }
    return [...new Set(tags)];
}

const ILLEGAL_FILENAME_CHARS = /[/\\:*?"<>|\x00-\x1f]/g;
const LEGACY_TEMPLATE_VARS = new Set(["code", "title", "actors", "suffix"]);
const EXTENDED_PREVIEW_OPTION_KEYS = [
    "titleZh", "titlezh",
    "actor", "maker", "series", "date", "year", "prefix", "c", "crack", "ltx", "leak", "vr",
    "res", "fps", "disc", "tags", "meta", "stripCodeFromTitle", "absorbSeparator", "verified",
];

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

/** @param {string} str @returns {string} */
function normalizePreviewActors(str) {
    return str.trim();
}

/** @param {string} template @param {Record<string, any>} options */
function shouldUseExtendedPreviewMode(template, options) {
    if (EXTENDED_PREVIEW_OPTION_KEYS.some((key) => options[key] !== undefined)) return true;
    for (const match of template.matchAll(/\$\{(\w+)\}/g)) {
        if (!LEGACY_TEMPLATE_VARS.has(match[1])) return true;
    }
    return false;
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
 */

/** @param {string} fileName @param {string} carNum @param {Preview115RenameOptions} [options] */
export function preview115Rename(fileName, carNum, options = {}) {
    const rawName = String(fileName ?? "");
    const extension = rawName.match(/\.[^.]+$/)?.[0] || "";
    const rawStem = rawName.slice(0, rawName.length - extension.length).normalize("NFKC").replace(/[‐‑‒–—―﹘﹣－]/g, "-");
    const stem = strip115WatermarkNoise(rawStem);
    const code = options.uppercase === false ? carNum : carNum.toUpperCase();
    const codeSpan = locateRenameCodeSpan(stem, normalizeCarNum(carNum));
    const { discSuffix, restStem } = extractRenameDisc(stem, codeSpan);
    const tags = options.keepSuffix === false ? [] : extractRenameTags(codeSpan?.compactSuffix || "", restStem);
    const tagSuffix = tags.map(tag => `-${tag}`).join("");
    const maxLength = options.maxLength || 180;
    const template = options.template?.trim();
    if (template && shouldUseExtendedPreviewMode(template, options)) {
        if (options.verified === false || !code) return rawName;
        const meta = options.meta && typeof options.meta === "object" ? options.meta : {};
        const actorSource = options.actors ?? meta.actors ?? options.actor ?? meta.actor ?? "";
        const actorList = Array.isArray(actorSource)
            ? actorSource.map((item) => String(item ?? "").trim()).filter(Boolean)
            : String(actorSource).split(/[,、;/|]+/).map((item) => item.trim()).filter(Boolean);
        const dedupedActors = [...new Set(actorList)];
        const rawTitle = String(options.title ?? meta.title ?? "");
        const title = options.stripCodeFromTitle === false ? rawTitle.trim() : strip115CodeFromTitle(rawTitle, code);
        const date = String(options.date ?? meta.date ?? "").trim();
        const year = String(options.year ?? meta.year ?? (date ? date.slice(0, 4) : "")).trim();
        const extendedRes = (() => {
            if (/(?:^|[^A-Za-z0-9])8k(?=$|[^A-Za-z0-9]|(?:30|60|120)(?:fps)?(?=$|[^A-Za-z0-9]))/i.test(restStem)) return "8K";
            if (/(?:^|[^A-Za-z0-9])(?:4k|2160p|uhd|3840[x×*]2160)(?=$|[^A-Za-z0-9]|(?:30|60|120)(?:fps)?(?=$|[^A-Za-z0-9])|[\u4e00-\u9fff])/i.test(restStem)) return "4K";
            if (/(?:^|[^A-Za-z0-9])1440p(?=$|[^A-Za-z0-9]|(?:30|60|120)(?:fps)?(?=$|[^A-Za-z0-9]))/i.test(restStem)) return "1440P";
            if (/(?:^|[^A-Za-z0-9])1080p(?=$|[^A-Za-z0-9]|(?:30|60|120)(?:fps)?(?=$|[^A-Za-z0-9]))/i.test(restStem)) return "1080P";
            if (/(?:^|[^A-Za-z0-9])720p(?=$|[^A-Za-z0-9]|(?:30|60|120)(?:fps)?(?=$|[^A-Za-z0-9]))/i.test(restStem)) return "720P";
            return "";
        })();
        const derivedRes = tags.find((tag) => /^(?:8K|4K|1440P|1080P|720P)$/i.test(tag))
            || (tags.some((tag) => tag === "2160P" || tag === "UHD" || tag === "3840X2160") ? "4K" : "")
            || extendedRes;
        const fpsMatch = restStem.match(/(?:^|[^A-Za-z0-9])(?:(?:8k|4k|2160p|1440p|1080p|fhd|720p|uhd)(60|120)(?:\s*fps)?|(60|120)\s*fps)(?=$|[^A-Za-z0-9])/i);
        const derivedFps = tags.find((tag) => /^\d+FPS$/i.test(tag))
            || (fpsMatch ? `${Number(fpsMatch[1] || fpsMatch[2])}FPS` : "");
        const hasVr = tags.includes("VR") || /(?:^|[^A-Za-z0-9])vr(?=$|[^A-Za-z0-9])/i.test(restStem);
        const hasLtx = tags.includes("LTX") || Boolean(options.ltx ?? meta.ltx);
        const hasC = tags.some((tag) => ["C", "UC", "CHS", "CHT", "CN", "中字", "中文", "简中", "繁中", "双语", "硬字幕", "内嵌字幕"].includes(tag));
        const hasCrack = !hasLtx && tags.some((tag) => ["破解", "UC", "U", "无码", "無碼"].includes(tag));
        const disc = String(options.disc ?? meta.disc ?? (discSuffix ? discSuffix.slice(1).toLowerCase() : "")).trim();
        const combinedTags = [...tags, ...(discSuffix ? [discSuffix.slice(1)] : [])];
        const fields = {
            code,
            prefix: String(options.prefix ?? meta.prefix ?? extract115CodePrefix(code)),
            c: String(options.c ?? meta.c ?? (hasC ? "C" : "")),
            crack: String(options.crack ?? meta.crack ?? (hasCrack ? "破解" : "")),
            ltx: String(options.ltx ?? meta.ltx ?? (hasLtx ? "LTX" : "")),
            leak: String(options.leak ?? meta.leak ?? (tags.includes("流出") ? "流出" : "")),
            vr: String(options.vr ?? meta.vr ?? (hasVr ? "VR" : "")),
            res: String(options.res ?? meta.res ?? derivedRes),
            fps: String(options.fps ?? meta.fps ?? derivedFps),
            disc,
            tags: String(options.tags ?? meta.tags ?? combinedTags.join("-")),
            suffix: discSuffix + tagSuffix,
            title,
            titlezh: resolve115TitleZhField({
                titleZh: options.titleZh ?? options.titlezh ?? meta.titleZh ?? meta.titlezh ?? "",
                title: rawTitle,
                code,
            }),
            actor: String(options.actor ?? meta.actor ?? dedupedActors[0] ?? "").trim(),
            actors: normalizePreviewActors(dedupedActors.join("、") || String(options.actors ?? meta.actors ?? "")),
            maker: String(options.maker ?? meta.maker ?? "").trim(),
            series: String(options.series ?? meta.series ?? "").trim(),
            date,
            year,
        };
        const rendered = render115TemplateString(template, fields, { ext: extension, maxLength, verified: true });
        if (rendered) return rendered;
        const fallbackBase = sanitize115Segment(`${code}${discSuffix}${tagSuffix}`).slice(0, maxLength).replace(/[. ]+$/, "");
        const safeExt = extension.replace(ILLEGAL_FILENAME_CHARS, "");
        return fallbackBase ? `${fallbackBase}${safeExt}` : rawName;
    }
    if (template && template !== "${code}${suffix}") {
        const fields = { code, title: options.title ?? "", actors: options.actors ?? "", suffix: discSuffix + tagSuffix };
        const base = template.replace(/\$\{(code|title|actors|suffix)\}/g, (_, key) => fields[/** @type {keyof typeof fields} */ (key)])
            .replace(ILLEGAL_FILENAME_CHARS, "").trim().slice(0, maxLength).replace(/[. ]+$/, "");
        if (base) return `${base}${extension.replace(ILLEGAL_FILENAME_CHARS, "")}`;
    }
    const titleSuffix = options.keepTitle ? ` ${rawName.slice(0, rawName.length - extension.length).replace(/^.*?\s+/, "")}` : "";
    return `${(code + discSuffix + titleSuffix + tagSuffix).slice(0, maxLength)}${extension}`;
}
