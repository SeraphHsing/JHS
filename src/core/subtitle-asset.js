// @ts-check

export const SUBTITLE_MAX_BYTES = 5 * 1024 * 1024;
export const SUBTITLE_EXTENSIONS = Object.freeze(["srt", "ass", "ssa", "vtt"]);
export const SUBTITLE_LANG_SUFFIXES = Object.freeze(["", ".chs", ".cht", ".jpn", ".eng"]);

/** Decode once while retaining the original upload/download bytes. @param {unknown} data @param {{extension?: unknown, headers?: string}} options */
export function parseSubtitleAsset(data, options) {
    const extension = String(options.extension || "").toLowerCase().replace(/^\./, "");
    if (!SUBTITLE_EXTENSIONS.includes(extension)) throw new TypeError("仅支持 SRT、ASS、SSA、VTT 字幕");
    const length = data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? data.byteLength : 0;
    if (!length || length > SUBTITLE_MAX_BYTES) throw new TypeError("字幕为空或超过 5 MiB 上限");
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data.slice(0))
        : ArrayBuffer.isView(data) ? Uint8Array.from(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)) : null;
    if (!bytes || !bytes.length || bytes.length > SUBTITLE_MAX_BYTES) throw new TypeError("字幕为空或超过 5 MiB 上限");
    if (/^content-type:\s*[^\r\n]*(?:html|xml|json)/im.test(options.headers || "")) throw new TypeError("下载地址返回了错误页面");
    const encodings = bytes[0] === 0xff && bytes[1] === 0xfe ? ["utf-16le"]
        : bytes[0] === 0xfe && bytes[1] === 0xff ? ["utf-16be"] : ["utf-8", "gb18030", "shift_jis", "big5", "euc-jp"];
    let encoding = "", text = "";
    for (const candidate of encodings) {
        try {
            text = new TextDecoder(candidate, { fatal: true }).decode(bytes);
            encoding = candidate;
            break;
        } catch { /* Continue with the next supported encoding. */ }
    }
    if (!encoding) throw new TypeError("字幕编码无效");
    const formatting = /<\/?(?:i|b|u|s|font)(?:\s[^<>]*)?>/giu;
    const firstLine = text.trimStart().split(/\r?\n/u, 1)[0];
    if (/^\s*[<{]/u.test(firstLine.replace(formatting, "")) || text.includes("\0")) throw new TypeError("下载内容不是字幕");
    const valid = extension === "vtt" ? /^\s*WEBVTT(?:\s|$)/.test(text)
        : ["ass", "ssa"].includes(extension) ? /^\s*\[(?:Script Info|Events)\]/im.test(text) && /^Dialogue\s*:/im.test(text)
            : /^[ \t]*\d{1,2}:\d{2}:\d{2}[,.]\d{3}[ \t]*-->[ \t]*\d{1,2}:\d{2}:\d{2}[,.]\d{3}/mu.test(text.replace(formatting, ""));
    if (!valid) throw new TypeError("字幕格式校验失败");
    return { bytes: /** @type {ArrayBuffer} */ (bytes.buffer), text, encoding, extension, size: bytes.length };
}

/** @param {unknown} name @param {string} extension */
export function subtitleFilename(name, extension) {
    const stem = String(name || "字幕").normalize("NFKC").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/\.(srt|ass|ssa|vtt)$/i, "").replace(/[. ]+$/, "").slice(0, 180);
    return `${stem || "字幕"}.${extension}`;
}

/** @param {unknown} suffix */
export function normalizeSubtitleLangSuffix(suffix) {
    const candidate = typeof suffix === "string" ? suffix.trim().toLowerCase() : "";
    return SUBTITLE_LANG_SUFFIXES.includes(candidate) ? candidate : "";
}

/** Build a normalized subtitle upload filename aligned with video stem and language suffix.
 * @param {{videoName?: unknown, carNum?: unknown, fallbackName?: unknown, extension?: unknown, langSuffix?: unknown}} [options]
 */
export function formatSubtitleUploadName({ videoName = "", carNum = "", fallbackName = "", extension = "", langSuffix = "" } = {}) {
    const rawFallback = typeof fallbackName === "string" ? fallbackName.trim() : "";
    const fallbackExt = rawFallback.match(/\.(srt|ass|ssa|vtt)$/i)?.[1] || "";
    const normalizedExt = String(extension || fallbackExt || "srt").trim().toLowerCase().replace(/^\./, "") || "srt";
    const safeExt = SUBTITLE_EXTENSIONS.includes(normalizedExt) ? normalizedExt : "srt";
    const safeSuffix = normalizeSubtitleLangSuffix(langSuffix);
    const rawVideo = typeof videoName === "string" ? videoName.trim() : "";
    const videoStem = rawVideo ? rawVideo.replace(/\.[^.]+$/, "").trim() : "";
    const rawCar = typeof carNum === "string" ? carNum.trim() : "";
    const fallbackStem = rawFallback ? rawFallback.replace(/\.(srt|ass|ssa|vtt)$/i, "").trim() : "";
    const baseSource = videoStem || (safeSuffix && rawCar ? rawCar : fallbackStem || rawCar || "字幕");
    const safeStem = subtitleFilename(baseSource, safeExt).slice(0, -(safeExt.length + 1)).slice(0, 180 - safeSuffix.length).replace(/[. ]+$/, "") || "字幕";
    return `${safeStem}${safeSuffix}.${safeExt}`;
}

const BARE_HASH_EXT_RE = /\.(?:srt|ass|ssa|vtt|sub)$/i;
const BARE_HASH_LANG_SUFFIX_RE = /\.(?:zh(?:-(?:cn|tw|hk|sg|hans|hant))?|chs|cht|cn|chi|zho|en(?:-(?:us|gb))?|eng|ja|jp|jpn|ko|kr|kor|sub|fr|de|es|pt(?:-br)?|ru|it|vi|th|id|ms|ar)$/i;
const BARE_HASH_COPY_RE = /(?:\s*\(\d+\)|[_-]\d+)$/u;
const BARE_HASH_PREFIX_WORD_RE = /^(?:简体中文|簡體中文|繁体中文|繁體中文|简体|簡體|繁体|繁體|简中|繁中|中文|中字|中英|简繁|双语|雙語|英语|英語|英文|日语|日語|日本語|日文|韩语|韓語|韩文|韓文)(?:字幕)?[\s\-_.:：/]*/u;
const BARE_HASH_BRACKET_TAG_RE = /^(?:\[([^\]]+)\]|【([^】]+)】)[\s\-_.:：/]*/u;
const BARE_HASH_TAG_WORD_RE = /^(?:srt|ass|ssa|vtt|sub|chs|cht|zh(?:-(?:cn|tw|hk|hans|hant))?|cn|chi|zho|eng|en|english|ja|jp|jpn|japanese|ko|kr|kor|korean|(?:简体中文|簡體中文|繁体中文|繁體中文|简体|簡體|繁体|繁體|简中|繁中|中文|中字|中英|简繁|双语|雙語|英语|英語|英文|日语|日語|日本語|日文|韩语|韓語|韩文|韓文)(?:字幕)?|字幕)$/iu;

/** Detect bare MD5/SHA-1/SHA-256 hash subtitle names after stripping known tags, copy suffixes, and extensions.
 * @param {unknown} name
 * @returns {boolean}
 */
export function isBareHashSubtitleName(name) {
    if (typeof name !== "string") return false;
    let stem = name.normalize("NFKC").trim();
    if (!stem) return false;

    let hasSubtitleExt = false;
    for (let prev = ""; stem !== prev;) {
        prev = stem;
        const withoutExt = stem.replace(BARE_HASH_EXT_RE, "").trim();
        if (withoutExt !== stem) {
            hasSubtitleExt = true;
            stem = withoutExt;
        }
        if (hasSubtitleExt) stem = stem.replace(BARE_HASH_LANG_SUFFIX_RE, "").trim();
        stem = stem.replace(BARE_HASH_COPY_RE, "").trim();
    }

    for (let prev = ""; stem !== prev;) {
        prev = stem;
        stem = stem.replace(BARE_HASH_PREFIX_WORD_RE, "").trim();
        const tagMatch = stem.match(BARE_HASH_BRACKET_TAG_RE);
        if (tagMatch) {
            const tokens = (tagMatch[1] ?? tagMatch[2] ?? "").trim().split(/[\s_.:：/|&+,，、·]+/u).filter(Boolean);
            const isAllowedBracketTag = tokens.length > 0 && tokens.every(token => {
                if (BARE_HASH_TAG_WORD_RE.test(token)) return true;
                if (!token.includes("-")) return false;
                if (/^-|-$|--/.test(token)) return false;
                const parts = token.match(/(?:^|(?<=-))zh-(?:cn|tw|hk|hans|hant)(?=$|-)|[^-]+/giu) || [];
                return parts.length > 0 && parts.every(part => BARE_HASH_TAG_WORD_RE.test(part));
            });
            if (isAllowedBracketTag) {
                stem = stem.slice(tagMatch[0].length).trim();
            }
        }
    }

    return /^(?:[0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{64})$/i.test(stem);
}

/** Format a subtitle display title, replacing empty or bare-hash filenames with a readable fallback.
 * @param {unknown} name
 * @param {{carNum?: unknown, index?: number}} [options]
 * @returns {string}
 */
export function formatSubtitleDisplayName(name, options = {}) {
    const trimmed = typeof name === "string" ? name.trim() : "";
    if (!trimmed || isBareHashSubtitleName(trimmed)) {
        const { carNum = "", index = 0 } = options || {};
        const cleanCar = String(carNum || "").trim();
        const base = cleanCar ? `${cleanCar} 字幕` : "未命名字幕";
        return index > 0 ? `${base} #${index}` : base;
    }
    return trimmed;
}

const IGNORED_SUBTITLE_LANGS = new Set(["", "未知", "未知语言", "unknown", "none", "null", "undefined", "n/a", "srt", "ass", "ssa", "vtt", "sub"]);
/** @type {readonly [string, RegExp, RegExp][]} */
const SUBTITLE_LANG_RULES = [
    ["zh", /^(?:zh(?:-[a-z0-9]{2,4})?|chs|cht|cn|chi|zho|chinese)$/i, /(?:简体|簡體|繁体|繁體|中文|中字|双语|雙語|汉语|漢語|国语|國語)/u],
    ["en", /^(?:en(?:-[a-z0-9]{2,4})?|eng|english)$/i, /(?:英语|英語|英文)/u],
    ["ja", /^(?:ja(?:-[a-z0-9]{2,4})?|jp|jpn|japanese)$/i, /(?:日本語|日语|日語|日文)/u],
    ["ko", /^(?:ko(?:-[a-z0-9]{2,4})?|kr|kor|korean)$/i, /(?:韩语|韓語|韩文|韓文)/u],
];
const SUPPORTED_SHORT_LANG_CODES = new Set([
    "fr", "de", "es", "pt", "ru", "it", "vi", "th", "id", "ms", "ar", "hi", "tr", "pl", "nl",
    "sv", "da", "fi", "no", "nb", "nn", "cs", "hu", "el", "he", "uk", "ro", "bg", "hr", "sk",
    "sl", "sr", "fa", "tl", "et", "lv", "lt", "is", "ga", "cy", "eu", "ca", "gl", "sq", "mk",
    "bs", "be", "kk", "uz", "az", "ka", "hy", "bn", "ta", "te", "ml", "kn", "mr", "gu", "pa",
    "ur", "ne", "si", "my", "km", "lo", "mn", "af", "sw", "am", "fil",
    "fre", "fra", "ger", "deu", "spa", "por", "rus", "ita", "vie", "tha", "ind", "msa", "may",
    "ara", "hin", "tur", "pol", "dut", "nld", "swe", "dan", "fin", "nor", "ces", "cze", "hun",
    "ell", "gre", "heb", "ukr", "ron", "rum", "bul", "hrv", "slk", "slo", "slv", "srp", "fas",
    "per", "tgl",
]);
const SHORT_LANG_CODE_RE = /^([a-z]{2,3})(?:-([a-z]{2}|\d{3}))?$/;

/** Normalize raw subtitle language labels or arrays into canonical JHS language codes.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeSubtitleLanguage(raw) {
    if (raw == null) return "";
    const items = Array.isArray(raw) ? raw : [raw];
    for (const item of items) {
        if (typeof item !== "string") continue;
        for (const part of item.normalize("NFKC").split(/[,/、]+/)) {
            const token = part.trim();
            const normalized = token.toLowerCase().replace(/_/g, "-");
            if (IGNORED_SUBTITLE_LANGS.has(normalized)) continue;
            for (const [canonical, codeRe, textRe] of SUBTITLE_LANG_RULES) {
                if (codeRe.test(normalized) || textRe.test(token)) return canonical;
            }
            const shortMatch = normalized.match(SHORT_LANG_CODE_RE);
            if (shortMatch && SUPPORTED_SHORT_LANG_CODES.has(shortMatch[1])) return normalized;
        }
    }
    return "";
}
