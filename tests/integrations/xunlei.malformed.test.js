import { expect, it } from "vitest";
import { createXunleiAdapter } from "../../src/integrations/xunlei/manifest.js";
import { parseXunleiSubtitles } from "../../src/integrations/xunlei/parser.js";

it("rejects malformed Xunlei search responses", () => {
    expect(() => parseXunleiSubtitles({ data: null })).toThrow(/结构无效/);
});

it("drops unsafe subtitle URLs", () => {
    expect(parseXunleiSubtitles({ data: [{ name: "unsafe", ext: "srt", url: "http://127.0.0.1/a.srt" }] })).toEqual([]);
});

it("rejects non-text subtitle bodies and unavailable providers", async () => {
    const malformed = createXunleiAdapter({ request: async () => ({ data: {}, finalUrl: "https://subtitle.example/a.srt" }) });
    await expect(malformed.download({ url: "https://subtitle.example/a.srt" })).rejects.toThrow(/不是文本/);
    const unavailable = createXunleiAdapter({ request: async () => { throw new Error("provider unavailable"); } });
    await expect(unavailable.search({ carNum: "ABC-123" })).rejects.toThrow("provider unavailable");
});

it("ignores placeholder languages, strips 32/40/64-char bare hashes, and avoids false language matches", () => {
    const md5 = "5514340836cc7b1d2b9be59cd898969f";
    const sha1 = "3C7D5212B1213003FC527F1B8F4FA5042BCB013E";
    const sha256 = "a".repeat(64);
    const results = parseXunleiSubtitles({
        data: [
            {
                name: `${sha1}.srt`,
                simple_name: `[未知语言][SRT]${sha1}.srt`,
                languages: ["未知语言", "unknown", "N/A"],
                language: "none",
                ext: "srt",
                url: "https://subtitle.example/placeholder.srt",
            },
            {
                name: `【中字】${md5}.srt.ass`,
                languages: [null, 42],
                ext: "ass",
                url: "https://subtitle.example/md5.ass",
            },
            {
                name: `${sha256}.vtt`,
                simple_name: `English[SRT]${sha256}.vtt`,
                languages: [],
                ext: "vtt",
                url: "https://subtitle.example/sha256.vtt",
            },
            {
                name: "It is my movie.srt",
                simple_name: "[SRT]It is my movie.srt",
                languages: [],
                ext: "srt",
                url: "https://subtitle.example/movie.srt",
            },
            {
                name: `${sha1}.srt`,
                simple_name: { raw: "zh" },
                languages: { invalid: true },
                ext: "srt",
                url: "https://subtitle.example/obj-lang.srt",
            },
            {
                name: `${sha1}.srt`,
                simple_name: 123,
                languages: 404,
                ext: "srt",
                url: "https://subtitle.example/num-lang.srt",
            },
            {
                name: "SSIS-698 中文字幕.srt",
                languages: null,
                ext: "srt",
                url: "https://subtitle.example/null-lang.srt",
            },
        ],
    });

    expect(results).toEqual([
        { name: "", extension: "srt", url: "https://subtitle.example/placeholder.srt", providerId: "xunlei" },
        { name: "", extension: "ass", url: "https://subtitle.example/md5.ass", providerId: "xunlei", language: "zh" },
        { name: "", extension: "vtt", url: "https://subtitle.example/sha256.vtt", providerId: "xunlei", language: "en" },
        { name: "It is my movie.srt", extension: "srt", url: "https://subtitle.example/movie.srt", providerId: "xunlei" },
        { name: "", extension: "srt", url: "https://subtitle.example/obj-lang.srt", providerId: "xunlei" },
        { name: "", extension: "srt", url: "https://subtitle.example/num-lang.srt", providerId: "xunlei" },
        { name: "SSIS-698 中文字幕.srt", extension: "srt", url: "https://subtitle.example/null-lang.srt", providerId: "xunlei", language: "zh" },
    ]);
});
