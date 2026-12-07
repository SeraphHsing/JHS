import { describe, expect, it } from "vitest";
import { formatSubtitleUploadName, normalizeSubtitleLangSuffix, parseSubtitleAsset, subtitleFilename, SUBTITLE_LANG_SUFFIXES, SUBTITLE_MAX_BYTES } from "../src/core/subtitle-asset.js";

const srt = "1\n00:00:01,000 --> 00:00:02,000\n字幕 <i>文字</i>\n";
const utf8 = text => new TextEncoder().encode(text).buffer;

describe("raw subtitle assets", () => {
    it("retains bytes and decodes UTF-8 without interpreting dialogue markup", () => {
        const bytes = utf8(srt), asset = parseSubtitleAsset(bytes, { extension: ".SRT" });
        expect(asset).toMatchObject({ text: srt, encoding: "utf-8", size: bytes.byteLength, extension: "srt" });
        expect(asset.bytes).toEqual(bytes);
        expect(asset.bytes).not.toBe(bytes);
    });
    it.each(["utf-16le", "utf-16be"])("recognizes BOM-marked %s", encoding => {
        const text = "1\n00:00:01,000 --> 00:00:02,000\n字幕";
        const bytes = new Uint8Array((text.length + 1) * 2), view = new DataView(bytes.buffer), little = encoding === "utf-16le";
        view.setUint16(0, 0xfeff, little);
        [...text].forEach((char, index) => view.setUint16((index + 1) * 2, char.charCodeAt(0), little));
        expect(parseSubtitleAsset(bytes.buffer, { extension: "srt" })).toMatchObject({ text, encoding });
    });
    it("falls back to GB18030 and supports typed-array slices", () => {
        const prefix = new TextEncoder().encode("1\n00:00:01,000 --> 00:00:02,000\n");
        const bytes = new Uint8Array(prefix.length + 6);
        bytes.set(prefix, 2); bytes.set([0xd6, 0xd0, 0xce, 0xc4], prefix.length + 2);
        expect(parseSubtitleAsset(bytes.subarray(2), { extension: "srt" })).toMatchObject({ encoding: "gb18030", text: expect.stringContaining("中文") });
    });
    it.each([
        ["ass", "[Script Info]\n[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,字幕"],
        ["ssa", "[Events]\nDialogue: Marked=0,0:00:01.00,0:00:02.00,Default,,0,0,0,,字幕"],
        ["vtt", "WEBVTT\n\n00:01.000 --> 00:02.000\n字幕"],
    ])("accepts %s", (extension, text) => expect(parseSubtitleAsset(utf8(text), { extension }).text).toBe(text));
    it.each(["<!doctype html><html>Error</html>", "<?xml version='1.0'?><Error>denied</Error>", "<Error>denied</Error>", '{"error":"denied"}', "not a subtitle"])("rejects error bodies %s", text => {
        expect(() => parseSubtitleAsset(utf8(text), { extension: "srt" })).toThrow();
    });
    it("rejects empty, oversized, unsupported and HTML-labelled resources", () => {
        expect(() => parseSubtitleAsset(new ArrayBuffer(0), { extension: "srt" })).toThrow();
        expect(() => parseSubtitleAsset(new ArrayBuffer(SUBTITLE_MAX_BYTES + 1), { extension: "srt" })).toThrow();
        expect(() => parseSubtitleAsset(utf8(srt), { extension: "zip" })).toThrow();
        expect(() => parseSubtitleAsset(utf8(srt), { extension: "srt", headers: "Content-Type: text/html; charset=utf-8" })).toThrow();
        expect(subtitleFilename("../SSIS-001.srt", "srt")).toBe(".._SSIS-001.srt");
    });
    it("accepts inline formatting around an SRT timestamp", () => {
        const marked = "<i>" + srt.replace("00:00:02,000", "00:00:02,000</i>");
        expect(parseSubtitleAsset(utf8(marked), { extension: "srt" }).text).toBe(marked);
    });
    it("rejects HTML wrapping a timestamp even when the server labels it as plain text", () => {
        expect(() => parseSubtitleAsset(utf8(`<pre>${srt}</pre>`), { extension: "srt", headers: "Content-Type: text/plain" })).toThrow();
        expect(() => parseSubtitleAsset(utf8(`<!-- error -->\n${srt}`), { extension: "srt" })).toThrow();
    });

    it("formats subtitle upload names from video stem, language suffix, and fallback inputs safely", () => {
        expect(SUBTITLE_LANG_SUFFIXES).toEqual(["", ".chs", ".cht", ".jpn", ".eng"]);
        expect(formatSubtitleUploadName({ videoName: "SSIS-001-C.mp4", extension: "srt", langSuffix: ".chs" })).toBe("SSIS-001-C.chs.srt");
        expect(formatSubtitleUploadName({ videoName: "ABC.123.4K.mkv", extension: ".ASS", langSuffix: ".CHT" })).toBe("ABC.123.4K.cht.ass");
        expect(formatSubtitleUploadName({ videoName: "../SSIS:001.mp4", extension: "vtt", langSuffix: ".jpn" })).toBe(".._SSIS_001.jpn.vtt");
        expect(formatSubtitleUploadName({ carNum: "ABC-123", fallbackName: "ABC-123.zh.srt", extension: "srt", langSuffix: "" })).toBe("ABC-123.zh.srt");
        expect(formatSubtitleUploadName({ carNum: "ABC-123", fallbackName: "ABC-123.zh.srt", extension: "srt", langSuffix: ".eng" })).toBe("ABC-123.eng.srt");
        expect(formatSubtitleUploadName({ fallbackName: "Custom.Name.srt", extension: "srt", langSuffix: ".chs" })).toBe("Custom.Name.chs.srt");
        expect(formatSubtitleUploadName({ videoName: "ABC-123.mp4", extension: "srt", langSuffix: "../evil" })).toBe("ABC-123.srt");
        expect(formatSubtitleUploadName({ extension: "srt", langSuffix: null })).toBe("字幕.srt");
    });

    it("normalizes language suffixes and handles overlong stems, invalid extensions, and empty stems", () => {
        expect(normalizeSubtitleLangSuffix(" .CHS ")).toBe(".chs");
        expect(normalizeSubtitleLangSuffix(".unknown")).toBe("");
        expect(normalizeSubtitleLangSuffix(123)).toBe("");

        const longStem = "A".repeat(200);
        const formattedLong = formatSubtitleUploadName({ videoName: `${longStem}.mp4`, extension: "ass", langSuffix: ".eng" });
        expect(formattedLong).toBe(`${"A".repeat(176)}.eng.ass`);

        expect(formatSubtitleUploadName({ videoName: "SSIS-001.mp4", fallbackName: "SSIS-001.vtt", extension: "zip", langSuffix: ".cht" })).toBe("SSIS-001.cht.srt");
        expect(formatSubtitleUploadName({ videoName: "SSIS-001.mp4", fallbackName: "SSIS-001.vtt", extension: "", langSuffix: ".chs" })).toBe("SSIS-001.chs.vtt");
        expect(formatSubtitleUploadName({ videoName: ".mp4", carNum: "SSIS-001", extension: "srt", langSuffix: ".jpn" })).toBe("SSIS-001.jpn.srt");
        expect(formatSubtitleUploadName({ videoName: "... ", fallbackName: "", carNum: "", extension: "srt", langSuffix: ".chs" })).toBe("字幕.chs.srt");
    });
});
