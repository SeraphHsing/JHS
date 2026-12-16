import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createXunleiAdapter } from "../../src/integrations/xunlei/manifest.js";
import { parseXunleiSubtitles } from "../../src/integrations/xunlei/parser.js";
import { SubtitleService } from "../../src/services/subtitle-service.js";

const fixture = JSON.parse(readFileSync(join(import.meta.dirname, "../fixtures/integrations/xunlei/subtitles.json"), "utf8"));

it("normalizes Xunlei subtitle contracts", () => {
    expect(parseXunleiSubtitles(fixture)).toEqual([{ name: "ABC-123 Chinese", extension: "srt", url: "https://subtitle.example/ABC-123.srt", providerId: "xunlei", language: "zh" }]);
});

it("searches and downloads through explicit URL trust boundaries", async () => {
    const request = vi.fn()
        .mockResolvedValueOnce({ data: fixture, finalUrl: "https://api-shoulei-ssl.xunlei.com/oracle/subtitle" })
        .mockResolvedValueOnce({ data: "1\n00:00:01,000 --> 00:00:02,000\ntext", finalUrl: "https://subtitle.example/ABC-123.srt" });
    const adapter = createXunleiAdapter({ request });
    const [item] = await adapter.search({ carNum: "ABC-123" }, { scope: "scope" });
    await expect(adapter.download(item, { scope: "scope" })).resolves.toContain("text");
    expect(request.mock.calls[0][0]).toMatchObject({ capability: "subtitle.search", urlPolicy: { trustClass: "builtin-public", hosts: ["xunlei.com"] } });
    expect(request.mock.calls[1][0]).toMatchObject({ capability: "subtitle.download", urlPolicy: { trustClass: "custom-public" } });
});

it("routes subtitle operations through the selected Integration", async () => {
    const search = vi.fn(async () => [fixture.data[0]]), download = vi.fn(async () => "text");
    const integrations = { list: vi.fn(() => [{ id: "xunlei" }]), getAdapter: vi.fn(() => ({ search, download })) };
    const service = new SubtitleService(integrations);
    await expect(service.search("xunlei", { carNum: "ABC-123" })).resolves.toHaveLength(1);
    await expect(service.download("xunlei", { url: "https://subtitle.example/a.srt" })).resolves.toBe("text");
});

it("parses Xunlei languages arrays, fallback priority, and strips bare hash names", () => {
    const hash40 = "3C7D5212B1213003FC527F1B8F4FA5042BCB013E";
    const parsed = parseXunleiSubtitles({
        data: [
            {
                name: `${hash40}.srt`,
                simple_name: `简体[SRT]${hash40}.srt`,
                languages: ["简体"],
                ext: "srt",
                url: "https://subtitle.example/1.srt",
            },
            {
                name: `${hash40}.ass`,
                languages: ["未知语言", "繁体"],
                ext: "ass",
                url: "https://subtitle.example/2.ass",
            },
            {
                name: `${hash40}.vtt`,
                languages: ["日本語"],
                ext: "vtt",
                url: "https://subtitle.example/3.vtt",
            },
            {
                name: `${hash40}.srt`,
                languages: ["英语"],
                ext: "srt",
                url: "https://subtitle.example/4.srt",
            },
            {
                name: `简体[SRT]${hash40}.srt`,
                simple_name: `简体[SRT]${hash40}.srt`,
                languages: [],
                language_name: "繁体",
                ext: "srt",
                url: "https://subtitle.example/5.srt",
            },
            {
                name: `${hash40}.srt`,
                simple_name: `简体[SRT]${hash40}.srt`,
                languages: [],
                ext: "srt",
                url: "https://subtitle.example/6.srt",
            },
            {
                name: "SSIS-698 Japanese.srt",
                languages: [],
                ext: "srt",
                url: "https://subtitle.example/7.srt",
            },
            {
                name: `SSIS-698-${hash40}.srt`,
                languages: ["简体"],
                ext: "srt",
                url: "https://subtitle.example/8.srt",
            },
            {
                name: "SSIS-698 中文字幕.srt",
                languages: [],
                ext: "srt",
                url: "https://subtitle.example/9.srt",
            },
            {
                name: `${hash40}.ass`,
                simple_name: `繁體[ASS]${hash40}.ass`,
                languages: [],
                ext: "ass",
                url: "https://subtitle.example/10.ass",
            },
            {
                name: "SSIS-698 Chinese.srt",
                simple_name: "[SRT]English.srt",
                languages: ["未知语言"],
                lan: "ja",
                ext: "srt",
                url: "https://subtitle.example/11.srt",
            },
            {
                name: "SSIS-698 中文字幕.srt",
                simple_name: "English[SRT]abc.srt",
                languages: ["zh-TW"],
                language: "en",
                ext: "srt",
                url: "https://subtitle.example/12.srt",
            },
        ],
    });

    expect(Object.isFrozen(parsed)).toBe(true);
    expect(parsed.every(item => Object.isFrozen(item))).toBe(true);
    expect(Object.keys(parsed[0]).sort()).toEqual(["extension", "language", "name", "providerId", "url"]);
    expect(parsed).toEqual([
        { name: "", extension: "srt", url: "https://subtitle.example/1.srt", providerId: "xunlei", language: "zh" },
        { name: "", extension: "ass", url: "https://subtitle.example/2.ass", providerId: "xunlei", language: "zh" },
        { name: "", extension: "vtt", url: "https://subtitle.example/3.vtt", providerId: "xunlei", language: "ja" },
        { name: "", extension: "srt", url: "https://subtitle.example/4.srt", providerId: "xunlei", language: "en" },
        { name: "", extension: "srt", url: "https://subtitle.example/5.srt", providerId: "xunlei", language: "zh" },
        { name: "", extension: "srt", url: "https://subtitle.example/6.srt", providerId: "xunlei", language: "zh" },
        { name: "SSIS-698 Japanese.srt", extension: "srt", url: "https://subtitle.example/7.srt", providerId: "xunlei", language: "ja" },
        { name: `SSIS-698-${hash40}.srt`, extension: "srt", url: "https://subtitle.example/8.srt", providerId: "xunlei", language: "zh" },
        { name: "SSIS-698 中文字幕.srt", extension: "srt", url: "https://subtitle.example/9.srt", providerId: "xunlei", language: "zh" },
        { name: "", extension: "ass", url: "https://subtitle.example/10.ass", providerId: "xunlei", language: "zh" },
        { name: "SSIS-698 Chinese.srt", extension: "srt", url: "https://subtitle.example/11.srt", providerId: "xunlei", language: "ja" },
        { name: "SSIS-698 中文字幕.srt", extension: "srt", url: "https://subtitle.example/12.srt", providerId: "xunlei", language: "zh" },
    ]);
});
