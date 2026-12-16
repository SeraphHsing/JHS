import { describe, expect, it } from "vitest";
import {
    formatSubtitleDisplayName,
    formatSubtitleUploadName,
    isBareHashSubtitleName,
    normalizeSubtitleLangSuffix,
    normalizeSubtitleLanguage,
    parseSubtitleAsset,
    subtitleFilename,
    SUBTITLE_LANG_SUFFIXES,
    SUBTITLE_MAX_BYTES,
} from "../src/core/subtitle-asset.js";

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

    it("detects bare hash subtitle names without false positives on titled or coded files", () => {
        expect(isBareHashSubtitleName("3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(true);
        expect(isBareHashSubtitleName("5514340836cc7b1d2b9be59cd898969f.ass")).toBe(true);
        expect(isBareHashSubtitleName("a".repeat(64) + ".vtt")).toBe(true);
        expect(isBareHashSubtitleName("3C7D5212B1213003FC527F1B8F4FA5042BCB013E (1).srt")).toBe(true);
        expect(isBareHashSubtitleName("3C7D5212B1213003FC527F1B8F4FA5042BCB013E_1.srt")).toBe(true);
        expect(isBareHashSubtitleName("3C7D5212B1213003FC527F1B8F4FA5042BCB013E-1.srt")).toBe(true);
        expect(isBareHashSubtitleName("3C7D5212B1213003FC527F1B8F4FA5042BCB013E.zh.srt")).toBe(true);
        expect(isBareHashSubtitleName("3C7D5212B1213003FC527F1B8F4FA5042BCB013E.zh-cn.srt")).toBe(true);
        expect(isBareHashSubtitleName("5514340836cc7b1d2b9be59cd898969f.chs.ass")).toBe(true);
        expect(isBareHashSubtitleName("5514340836cc7b1d2b9be59cd898969f.eng.vtt")).toBe(true);
        expect(isBareHashSubtitleName("简体[SRT]3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(true);
        expect(isBareHashSubtitleName("【中字】3C7D5212B1213003FC527F1B8F4FA5042BCB013E.ass")).toBe(true);
        expect(isBareHashSubtitleName("【中字】 5514340836cc7b1d2b9be59cd898969f.srt.ass")).toBe(true);
        expect(isBareHashSubtitleName("【简体中文】3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(true);
        expect(isBareHashSubtitleName("【日本語/ASS】5514340836cc7b1d2b9be59cd898969f.ass")).toBe(true);
        expect(isBareHashSubtitleName("[zh-tw]3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(true);
        expect(isBareHashSubtitleName("[zh-hant]3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(true);
        expect(isBareHashSubtitleName("【zh-hk】3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(true);
        expect(isBareHashSubtitleName("[zh-tw/SRT]3C7D5212B1213003FC527F1B8F4FA5042BCB013E.ass")).toBe(true);
        expect(isBareHashSubtitleName("【zh-hk·ASS】3C7D5212B1213003FC527F1B8F4FA5042BCB013E.ass")).toBe(true);
        expect(isBareHashSubtitleName("[zh-hant_VTT]3C7D5212B1213003FC527F1B8F4FA5042BCB013E.vtt")).toBe(true);
        expect(isBareHashSubtitleName("[简体-SRT]3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(true);
        expect(isBareHashSubtitleName("[zh-tw-SRT]3C7D5212B1213003FC527F1B8F4FA5042BCB013E.ass")).toBe(true);
        expect(isBareHashSubtitleName("３Ｃ７Ｄ５２１２Ｂ１２１３００３ＦＣ５２７Ｆ１Ｂ８Ｆ４ＦＡ５０４２ＢＣＢ０１３Ｅ（２）.sub")).toBe(true);

        expect(isBareHashSubtitleName("SSIS-698.srt")).toBe(false);
        expect(isBareHashSubtitleName("SSIS-698-3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(false);
        expect(isBareHashSubtitleName("ABC-123 [SRT].srt")).toBe(false);
        expect(isBareHashSubtitleName("【SSIS-698】3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(false);
        expect(isBareHashSubtitleName("【我的片名】3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(false);
        expect(isBareHashSubtitleName("【字幕组】3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(false);
        expect(isBareHashSubtitleName("【SSIS698】3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(false);
        expect(isBareHashSubtitleName("【无码流出】3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(false);
        expect(isBareHashSubtitleName("[SSIS-698]3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(false);
        expect(isBareHashSubtitleName("[SSIS-698/SRT]3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(false);
        expect(isBareHashSubtitleName("[zh-tw-698]3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(false);
        expect(isBareHashSubtitleName("[-]3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(false);
        expect(isBareHashSubtitleName("[zh-tw-]3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(false);
        expect(isBareHashSubtitleName("[-zh-tw]3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(false);
        expect(isBareHashSubtitleName("[zh-tw--SRT]3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(false);
        expect(isBareHashSubtitleName("[简体-]3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(false);
        expect(isBareHashSubtitleName("[-SRT]3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(false);
        expect(isBareHashSubtitleName("[SRT-]3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe(false);
        expect(isBareHashSubtitleName("3C7D5212B1213003FC527F1B8F4FA5042BCB013E.zh")).toBe(false);
        expect(isBareHashSubtitleName("简体中文字幕.srt")).toBe(false);
        expect(isBareHashSubtitleName("")).toBe(false);
        expect(isBareHashSubtitleName("   ")).toBe(false);
        expect(isBareHashSubtitleName(null)).toBe(false);
        expect(isBareHashSubtitleName(undefined)).toBe(false);
        expect(isBareHashSubtitleName(12345)).toBe(false);
        expect(isBareHashSubtitleName("abcdef123456.srt")).toBe(false);
        expect(isBareHashSubtitleName(`${"a".repeat(31)}.srt`)).toBe(false);
        expect(isBareHashSubtitleName(`${"a".repeat(33)}.srt`)).toBe(false);
        expect(isBareHashSubtitleName(`${"a".repeat(41)}.srt`)).toBe(false);
        expect(isBareHashSubtitleName(`${"a".repeat(63)}.srt`)).toBe(false);
        expect(isBareHashSubtitleName(`${"a".repeat(65)}.srt`)).toBe(false);
    });

    it("formats subtitle display names with readable fallbacks for bare hashes and empty names", () => {
        expect(formatSubtitleDisplayName("3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt", { carNum: "SSIS-698" })).toBe("SSIS-698 字幕");
        expect(formatSubtitleDisplayName("5514340836cc7b1d2b9be59cd898969f.ass", { carNum: " SSIS-698 ", index: 2 })).toBe("SSIS-698 字幕 #2");
        expect(formatSubtitleDisplayName("   ", { index: 1 })).toBe("未命名字幕 #1");
        expect(formatSubtitleDisplayName(null)).toBe("未命名字幕");
        expect(formatSubtitleDisplayName("3C7D5212B1213003FC527F1B8F4FA5042BCB013E.srt")).toBe("未命名字幕");
        expect(formatSubtitleDisplayName("  SSIS-698.chs.srt  ", { carNum: "SSIS-698", index: 1 })).toBe("SSIS-698.chs.srt");
        expect(formatSubtitleDisplayName("简体中文字幕.srt", { carNum: "SSIS-698" })).toBe("简体中文字幕.srt");
    });

    it("normalizes subtitle languages from strings, arrays, delimited lists, and placeholders", () => {
        expect(normalizeSubtitleLanguage("zh")).toBe("zh");
        expect(normalizeSubtitleLanguage("zh-CN")).toBe("zh");
        expect(normalizeSubtitleLanguage("zh-TW")).toBe("zh");
        expect(normalizeSubtitleLanguage("zh-HK")).toBe("zh");
        expect(normalizeSubtitleLanguage("chs")).toBe("zh");
        expect(normalizeSubtitleLanguage("CHT")).toBe("zh");
        expect(normalizeSubtitleLanguage("cn")).toBe("zh");
        expect(normalizeSubtitleLanguage("chi")).toBe("zh");
        expect(normalizeSubtitleLanguage("zho")).toBe("zh");
        expect(normalizeSubtitleLanguage("简体")).toBe("zh");
        expect(normalizeSubtitleLanguage("繁體")).toBe("zh");
        expect(normalizeSubtitleLanguage("中文")).toBe("zh");
        expect(normalizeSubtitleLanguage("中字")).toBe("zh");
        expect(normalizeSubtitleLanguage("双语")).toBe("zh");
        expect(normalizeSubtitleLanguage("雙語")).toBe("zh");
        expect(normalizeSubtitleLanguage("汉语")).toBe("zh");
        expect(normalizeSubtitleLanguage("漢語")).toBe("zh");
        expect(normalizeSubtitleLanguage("国语")).toBe("zh");
        expect(normalizeSubtitleLanguage("國語")).toBe("zh");

        expect(normalizeSubtitleLanguage("en")).toBe("en");
        expect(normalizeSubtitleLanguage("eng")).toBe("en");
        expect(normalizeSubtitleLanguage("英语")).toBe("en");
        expect(normalizeSubtitleLanguage("英語")).toBe("en");
        expect(normalizeSubtitleLanguage("英文")).toBe("en");
        expect(normalizeSubtitleLanguage("English")).toBe("en");

        expect(normalizeSubtitleLanguage("ja")).toBe("ja");
        expect(normalizeSubtitleLanguage("jp")).toBe("ja");
        expect(normalizeSubtitleLanguage("jpn")).toBe("ja");
        expect(normalizeSubtitleLanguage("日语")).toBe("ja");
        expect(normalizeSubtitleLanguage("日語")).toBe("ja");
        expect(normalizeSubtitleLanguage("日文")).toBe("ja");
        expect(normalizeSubtitleLanguage("日本語")).toBe("ja");
        expect(normalizeSubtitleLanguage(["日本語"])).toBe("ja");
        expect(normalizeSubtitleLanguage("Japanese")).toBe("ja");

        expect(normalizeSubtitleLanguage("ko")).toBe("ko");
        expect(normalizeSubtitleLanguage("kr")).toBe("ko");
        expect(normalizeSubtitleLanguage("kor")).toBe("ko");
        expect(normalizeSubtitleLanguage("韩语")).toBe("ko");
        expect(normalizeSubtitleLanguage("韓語")).toBe("ko");
        expect(normalizeSubtitleLanguage("韩文")).toBe("ko");
        expect(normalizeSubtitleLanguage("韓文")).toBe("ko");
        expect(normalizeSubtitleLanguage("Korean")).toBe("ko");
        expect(normalizeSubtitleLanguage(["韓文"])).toBe("ko");

        expect(normalizeSubtitleLanguage("FR")).toBe("fr");
        expect(normalizeSubtitleLanguage("de")).toBe("de");
        expect(normalizeSubtitleLanguage("es")).toBe("es");
        expect(normalizeSubtitleLanguage("vi")).toBe("vi");
        expect(normalizeSubtitleLanguage("th")).toBe("th");
        expect(normalizeSubtitleLanguage("ru")).toBe("ru");
        expect(normalizeSubtitleLanguage("PT-BR")).toBe("pt-br");
        expect(normalizeSubtitleLanguage("es-MX")).toBe("es-mx");
        expect(normalizeSubtitleLanguage("fr-CA")).toBe("fr-ca");

        expect(normalizeSubtitleLanguage(["未知", "N/A", "繁體中文"])).toBe("zh");
        expect(normalizeSubtitleLanguage(["SRT", "简体"])).toBe("zh");
        expect(normalizeSubtitleLanguage("未知 / null、English")).toBe("en");
        expect(normalizeSubtitleLanguage("undefined, fr, zh")).toBe("fr");
        expect(normalizeSubtitleLanguage(["", "未知语言", "unknown", "none"])).toBe("");
        expect(normalizeSubtitleLanguage("srt")).toBe("");
        expect(normalizeSubtitleLanguage("ass")).toBe("");
        expect(normalizeSubtitleLanguage("ssa")).toBe("");
        expect(normalizeSubtitleLanguage("sub")).toBe("");
        expect(normalizeSubtitleLanguage("vtt")).toBe("");
        expect(normalizeSubtitleLanguage("abc")).toBe("");
        expect(normalizeSubtitleLanguage(null)).toBe("");
        expect(normalizeSubtitleLanguage(undefined)).toBe("");
        expect(normalizeSubtitleLanguage("gibberish-tag")).toBe("");
        expect(normalizeSubtitleLanguage("12345")).toBe("");
    });
});
