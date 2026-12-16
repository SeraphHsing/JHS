// @ts-check

import { JhsError } from "../../core/jhs-error.js";
import { isBareHashSubtitleName, normalizeSubtitleLanguage } from "../../core/subtitle-asset.js";

const FORMAT_TAG_RE = /(?:\[|【)\s*(?:srt|ass|ssa|vtt|sub)\s*(?:\]|】)/giu;
const BRACKET_CONTENT_RE = /(?:\[([^\]]+)\]|【([^】]+)】)/gu;
const EXPLICIT_LANG_WORD_RE = /(?:^|[^a-z0-9])(chs|cht|zh(?:-(?:cn|tw|hk|sg|hans|hant))?|chi|zho|chinese|eng|en|english|jpn|ja|japanese|kor|ko|korean)(?=$|[^a-z0-9])/i;

/** Infer canonical subtitle language from a raw subtitle label or filename.
 * @param {unknown} value
 * @param {{stripFormatTags?: boolean}} [options]
 * @returns {string}
 */
function inferLanguageFromLabel(value, { stripFormatTags = false } = {}) {
    if (typeof value !== "string") return "";
    const text = stripFormatTags
        ? value.replace(FORMAT_TAG_RE, " ").replace(/\.(?:srt|ass|ssa|vtt|sub)$/i, " ").trim()
        : value.trim();
    if (!text) return "";

    const direct = normalizeSubtitleLanguage(text);
    if (direct) return direct;

    for (const match of text.matchAll(BRACKET_CONTENT_RE)) {
        const inner = match[1] ?? match[2] ?? "";
        const fromBracket = normalizeSubtitleLanguage(inner.split(/[\s/|&+·]+/u));
        if (fromBracket) return fromBracket;
    }

    const wordMatch = text.match(EXPLICIT_LANG_WORD_RE);
    return wordMatch ? normalizeSubtitleLanguage(wordMatch[1]) : "";
}

/** @param {any} payload */
export function parseXunleiSubtitles(payload) {
    if (!payload || typeof payload !== "object" || !Array.isArray(payload.data)) throw new JhsError("INVALID_RESPONSE", "迅雷字幕响应结构无效", { source: "xunlei" });
    return Object.freeze(payload.data.flatMap((/** @type {any} */ item) => {
        try {
            const url = new URL(String(item?.url ?? ""));
            if (url.protocol !== "https:" || url.username || url.password) return [];
            const extension = String(item?.ext ?? "").toLowerCase().replace(/^\./, "");
            if (!extension) return [];
            const rawName = String(item?.name ?? "");
            const name = isBareHashSubtitleName(rawName) ? "" : rawName;
            const language = normalizeSubtitleLanguage(item?.languages)
                || normalizeSubtitleLanguage([item?.language, item?.language_name, item?.lan])
                || inferLanguageFromLabel(item?.simple_name, { stripFormatTags: true })
                || inferLanguageFromLabel(rawName);
            return [Object.freeze({ name, extension, url: url.href, providerId: "xunlei", ...(language ? { language } : {}) })];
        } catch { return []; }
    }));
}
