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
const COVER_SIBLING_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp"]);
const SUBTITLE_LANG_SUFFIX = /^(\.(?:chs|cht|jpn|eng|zh|cn|sc|tc))$/i;
const TRAILER_KEYWORD_PATTERN = /(?:^|[.\-_\s])(?:tp|trailer|sample|preview|pv|cm|予告|预告|試看|试看)(?:[.\-_\s]|$)/i;
const SMALL_FEATURE_THRESHOLD_BYTES = 180 * 1024 * 1024;
const KNOWN_UNCENSORED_SOURCES = new Set(Object.keys(ONE115_UNCENSORED_SOURCE_ALIASES));
const BADGE_TAG_PRIORITY = Object.freeze(["C", "破解", "4K", "LTX"]);
const BADGE_SUBTITLE_PATTERN = /(?:[-_.\s\[【(](?:UC|C))(?=$|[-_.\s\]】)])(?![-_]?\d)|中字|中文|简中|繁中|双语|硬字幕|内嵌字幕|(?:^|[-_.\s\[【(])(?:CHS|CHT|CN)(?=$|[-_.\s\]】)])/i;
const BADGE_UNCENSORED_PATTERN = /(?:[-_.\s\[【(](?:UC|U))(?=$|[-_.\s\]】)])(?![-_]?\d)|破解|无码|無碼|流出|uncensored|leaked/i;
const BADGE_4K_PATTERN = /(?:^|[-_.\s\[【(])(?:(?:4K|8K)(?:30|60|120)?(?:FPS)?|2160P(?:30|60|120)?(?:FPS)?|3840[x×*]2160|UHD)(?=$|[-_.\s\]】)]|[\u4e00-\u9fff])/i;
const BADGE_LTX_PATTERN = /(?:^|[-_.\s\[【(])LTX(?=$|[-_.\s\]】)])/i;
const NON_IDENTITY_TECH_TOKEN = /^(?:(?:CD|DISC|PART)[\s_-]*\d+|[HX][\s_-]*26[45]|(?:4|8)K[\s_-]*(?:30|60|120)|(?:480|540|720)P[\s_-]*(?:30|60|120)|3840X2160|1920X1080|1280X720)$/;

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

/** @param {string} code */
function buildStandardPattern(code) {
    const separator = "[\\s_-]*";
    const simple = code.match(/^([A-Z]{2,8})-?(\d{2,7})$/);
    if (simple) {
        return `(?:${escapeRegex(simple[1])}[\\s_-]+${escapeRegex(simple[2])}|${escapeRegex(simple[1])}0*${escapeRegex(simple[2].replace(/^0+(?=\d)/, ""))})`;
    }
    return code.split("-").map(escapeRegex).join(separator);
}

/** @param {string} evidence @param {string | null} fc2Num */
function hasConflictingIdentity(evidence, fc2Num) {
    const identities = evidence.match(/(?<![A-Z0-9])(?:FC2[\s_-]*(?:PPV[\s_-]*)?\d+|(?:[A-Z][A-Z0-9]{0,9}|\d{1,3}[A-Z]{1,8})[\s_-]*\d+|\d{6}[\s_-]+\d+|[A-Z][A-Z0-9]*[._\s-]+\d{4}[._\s-]+\d{1,2}[._\s-]+\d{1,2})(?![A-Z0-9])/g) || [];
    // These compact tokens describe encodings, resolutions, frame rates, or separate discs, not movie identities.
    if (identities.some(identity => !NON_IDENTITY_TECH_TOKEN.test(identity))) return true;
    if (fc2Num) {
        const numericIds = evidence.match(/(?<![A-Z0-9])\d{5,}(?![A-Z0-9])/g) || [];
        if (numericIds.some(identity => identity !== fc2Num)) return true;
    }
    return false;
}

export function normalize115Keyword(/** @type {unknown} */ carNum) { const normalized = normalizeCarNum(carNum); return normalized ? fc2Number(normalized) || normalized : null; }

/** Build ordered, deduplicated 115 search keywords from complete form to safe tail fallback.
 * @param {unknown} carNum
 * @returns {string[]}
 */
export function build115SearchVariants(carNum) {
    const target = normalizeCarNum(carNum);
    if (!target) return [];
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
    // Require >= 4 digits for bare numeric fallback so 1-3 digit tails do not flood search results.
    if (tail && tail.length >= 4) variants.push(tail);

    return [...new Set(variants.filter(Boolean))];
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

    const text = fileName.normalize("NFKC").replace(/[‐‑‒–—―﹘﹣－]/g, "-").toUpperCase().replace(/\.[A-Z0-9]{1,6}$/, "");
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
    const explicitRegex = new RegExp(`(?<![A-Z0-9])${pattern}(?![A-Z0-9])`, "g");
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
        const stem = raw.normalize("NFKC").replace(/[‐‑‒–—―﹘﹣－]/g, "-").replace(/\.[^.]{1,6}$/, "");
        if (BADGE_SUBTITLE_PATTERN.test(stem)) found.add("C");
        if (BADGE_UNCENSORED_PATTERN.test(stem)) found.add("破解");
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
/** @param {string} fileName @param {string} carNum @param {{uppercase?: boolean, keepTitle?: boolean, keepSuffix?: boolean, maxLength?: number, template?: string, title?: string, actors?: string}} [options] */
export function preview115Rename(fileName, carNum, options = {}) {
    const extension = fileName.match(/\.[^.]+$/)?.[0] || "", tags = fileName.match(/-(?:U|UC|C|4K|8K|H265|HEVC|CN|CHS|CHT)\b/gi) || [];
    const code = options.uppercase === false ? carNum : carNum.toUpperCase();
    const originalCode = fileName.match(/(?:^|[^a-z0-9])([a-z]{2,8})[-_\s]*(\d{2,7})(?![a-z0-9])/i);
    const tail = originalCode ? fileName.slice((originalCode.index || 0) + originalCode[0].length).replace(extension, "") : "";
    const disc = tail.match(/^[-_\s]+((?:(?:CD|DISC|PART)[-_\s]*)?\d{1,2})(?=$|[-_\s])/i)?.[1];
    const discSuffix = disc ? `-${disc.toUpperCase().replace(/[_\s]+/g, "-")}` : "";
    const tagSuffix = options.keepSuffix === false ? "" : [...new Set(tags.map(tag => tag.toUpperCase()))].join("");
    const maxLength = options.maxLength || 180;
    const template = options.template?.trim();
    if (template && template !== "${code}${suffix}") {
        const fields = { code, title: options.title ?? "", actors: options.actors ?? "", suffix: discSuffix + tagSuffix };
        const illegal = /[/\\:*?"<>|\x00-\x1f]/g;
        const base = template.replace(/\$\{(code|title|actors|suffix)\}/g, (_, key) => fields[/** @type {keyof typeof fields} */ (key)])
            .replace(illegal, "").trim().slice(0, maxLength).replace(/[. ]+$/, "");
        if (base) return `${base}${extension.replace(illegal, "")}`;
    }
    const titleSuffix = options.keepTitle ? ` ${fileName.replace(extension, "").replace(/^.*?\s+/, "")}` : "";
    return `${(code + discSuffix + titleSuffix + tagSuffix).slice(0, maxLength)}${extension}`;
}
