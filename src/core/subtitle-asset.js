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
