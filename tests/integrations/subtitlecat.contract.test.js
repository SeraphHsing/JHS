// @vitest-environment jsdom
import { readFileSync } from "node:fs"; import { join } from "node:path"; import jquery from "jquery"; import { expect, it } from "vitest"; import { createSubtitleCatAdapter } from "../../src/integrations/subtitlecat/manifest.js"; import { parseSubtitleCatResults } from "../../src/integrations/subtitlecat/parser.js";
import { parseSubtitleCatSearch, parseSubtitleCatDownloads } from "../../src/integrations/subtitlecat/parser.js";
it("normalizes SubtitleCat results", () => { document.documentElement.innerHTML = readFileSync(join(import.meta.dirname, "../fixtures/integrations/subtitlecat/results.html"), "utf8"); expect(parseSubtitleCatResults(jquery(document), "https://subtitlecat.com/")[0]).toEqual({ language: "Chinese", url: "https://subtitlecat.com/subtitles/test-zh" }); });
it("owns the SubtitleCat search URL", () => { expect(createSubtitleCatAdapter().detailUrl({ carNum: "ABC-123" })).toBe("https://subtitlecat.com/index.php?search=ABC-123"); });
it("parses current relative search links and downloadable language variants", async () => {
    const search = readFileSync(join(import.meta.dirname, "../fixtures/integrations/subtitlecat/search.html"), "utf8");
    const detail = readFileSync(join(import.meta.dirname, "../fixtures/integrations/subtitlecat/detail.html"), "utf8");
    const candidates = parseSubtitleCatSearch(search, "https://www.subtitlecat.com/index.php", "SSIS-001");
    expect(candidates).toHaveLength(2);
    expect(candidates[0].url).toBe("https://www.subtitlecat.com/subs/1707/ssis-001-zhTW.html");
    expect(parseSubtitleCatDownloads(detail, candidates[0].url, "SSIS-001", candidates[0].name).map(item => item.language)).toEqual(["zh-CN", "zh-TW", "en"]);
    const calls = [];
    const adapter = createSubtitleCatAdapter({ request: async (options, scope) => { calls.push([options, scope]); return { data: calls.length === 1 ? search : detail, finalUrl: options.url }; } });
    expect(await adapter.search({ carNum: "SSIS-001" }, { scope: { assertActive() {} } })).toHaveLength(6);
    expect(calls).toHaveLength(3);
    expect(calls[0][0]).toMatchObject({ capability: "subtitle.search", urlPolicy: { hosts: ["subtitlecat.com"] } });
    expect(calls[0][0].cacheAccept({ data: search })).toBe(true);
    expect(calls[0][0].cacheAccept({ data: "<title>Just a moment</title>" })).toBe(false);
    expect(calls[1][0].cacheAccept({ data: detail })).toBe(true);
    expect(calls[1][0].cacheAccept({ data: "<html>error</html>" })).toBe(false);
    calls.length = 0;
    await adapter.search({ carNum: "SSIS-001" }, { refreshCache: true });
    expect(calls.every(([request]) => request.refreshCache === true)).toBe(true);
});

it("strips 32/40/64-char bare hex titles after movie code evidence while preserving readable titles", async () => {
    const md5 = "5514340836cc7b1d2b9be59cd898969f";
    const sha1 = "3C7D5212B1213003FC527F1B8F4FA5042BCB013E";
    const sha256 = "a".repeat(64);
    const searchHtml = [
        `<a href="/subs/101/SSIS-001.html">${md5}</a>`,
        `<a href="/subs/102/SSIS-001.html">${sha1}.srt</a>`,
        `<a href="/subs/103/SSIS-001.html">${sha256}</a>`,
        `<a href="/subs/104/SSIS-001.html">SSIS-001 中文字幕</a>`,
        `<a href="/subs/105/SSIS-001.html">[SSIS-001] ${sha1}.srt</a>`,
    ].join("");
    const detailHtml = `<a id="download_zh-CN" href="/subs/101/SSIS-001-zh-CN.srt">Download</a>`;

    const candidates = parseSubtitleCatSearch(searchHtml, "https://subtitlecat.com/index.php", "SSIS-001");
    expect(candidates).toEqual([
        { name: "", url: "https://subtitlecat.com/subs/101/SSIS-001.html" },
        { name: "", url: "https://subtitlecat.com/subs/102/SSIS-001.html" },
        { name: "", url: "https://subtitlecat.com/subs/103/SSIS-001.html" },
        { name: "SSIS-001 中文字幕", url: "https://subtitlecat.com/subs/104/SSIS-001.html" },
        { name: `[SSIS-001] ${sha1}.srt`, url: "https://subtitlecat.com/subs/105/SSIS-001.html" },
    ]);

    expect(parseSubtitleCatDownloads(detailHtml, "https://subtitlecat.com/subs/101/SSIS-001.html", "SSIS-001", md5)).toEqual([
        { providerId: "subtitlecat", name: "", language: "zh-CN", extension: "srt", url: "https://subtitlecat.com/subs/101/SSIS-001-zh-CN.srt" },
    ]);
    expect(parseSubtitleCatDownloads(detailHtml, "https://subtitlecat.com/subs/101/SSIS-001.html", "SSIS-001", sha1)).toEqual([
        { providerId: "subtitlecat", name: "", language: "zh-CN", extension: "srt", url: "https://subtitlecat.com/subs/101/SSIS-001-zh-CN.srt" },
    ]);
    expect(parseSubtitleCatDownloads(detailHtml, "https://subtitlecat.com/subs/101/SSIS-001.html", "SSIS-001", `${sha256}.ass`)).toEqual([
        { providerId: "subtitlecat", name: "", language: "zh-CN", extension: "srt", url: "https://subtitlecat.com/subs/101/SSIS-001-zh-CN.srt" },
    ]);
    expect(parseSubtitleCatDownloads(detailHtml, "https://subtitlecat.com/subs/104/SSIS-001.html", "SSIS-001", "SSIS-001 中文字幕")).toEqual([
        { providerId: "subtitlecat", name: "SSIS-001 中文字幕", language: "zh-CN", extension: "srt", url: "https://subtitlecat.com/subs/101/SSIS-001-zh-CN.srt" },
    ]);

    const searchForCodeTitle = `<a href="/subs/201/movie.html">SSIS-001</a><a href="/subs/202/SSIS-001.html">【简体】${sha1}.srt</a>`;
    expect(parseSubtitleCatSearch(searchForCodeTitle, "https://subtitlecat.com/index.php", "SSIS-001")).toEqual([
        { name: "SSIS-001", url: "https://subtitlecat.com/subs/201/movie.html" },
        { name: "", url: "https://subtitlecat.com/subs/202/SSIS-001.html" },
    ]);

    const adapter = createSubtitleCatAdapter({
        request: async options => ({
            data: options.url.includes("search=")
                ? `<a href="/subs/301/SSIS-001.html">${sha1}.srt</a>`
                : `<a id="download_zh-CN" href="/subs/301/SSIS-001-zh-CN.srt">Download</a>`,
            finalUrl: options.url,
        }),
    });
    expect(await adapter.search({ carNum: "SSIS-001" })).toEqual([
        { providerId: "subtitlecat", name: "", language: "zh-CN", extension: "srt", url: "https://www.subtitlecat.com/subs/301/SSIS-001-zh-CN.srt" },
    ]);
});
