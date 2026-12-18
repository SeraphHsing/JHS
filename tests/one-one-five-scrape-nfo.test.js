import { describe, expect, it } from "vitest";
import {
    build115MovieNfoXml,
    buildCompanionCoverFilename,
    computePortraitCropRect,
    hasUsableScrapeMetadata,
    plan115ScrapeFilenames,
} from "../src/core/one-one-five-scrape-nfo.js";

describe("plan115ScrapeFilenames", () => {
    it("returns empty plan when videoNames is empty or has no valid video stems", () => {
        expect(plan115ScrapeFilenames({ videoNames: [] })).toEqual({
            mode: "empty",
            nfo: [],
            poster: [],
            fanart: [],
            thumb: [],
            extrafanart: [],
        });
        expect(plan115ScrapeFilenames({
            videoNames: ["", "   ", ".mp4", "poster.jpg", "cover.webp", "thumb.png", "sub.srt", "movie.nfo", "readme.txt", "archive.zip"],
            flattened: false,
            isSharedDir: false,
            enableThumb: true,
            enableExtrafanart: true,
        })).toEqual({
            mode: "empty",
            nfo: [],
            poster: [],
            fanart: [],
            thumb: [],
            extrafanart: [],
        });
    });

    it("plans folder-level assets for standalone directories including multi-part FC2 videos", () => {
        expect(plan115ScrapeFilenames({
            videoNames: ["FC2-PPV-123456.01.mp4", "FC2-PPV-123456.02.mkv"],
            flattened: false,
            isSharedDir: false,
            enableThumb: true,
            enableExtrafanart: true,
            extrafanartCount: 4,
        })).toEqual({
            mode: "folder",
            nfo: ["movie.nfo"],
            poster: ["poster.jpg"],
            fanart: ["fanart.jpg"],
            thumb: ["thumb.jpg"],
            extrafanart: [
                "extrafanart/fanart1.jpg",
                "extrafanart/fanart2.jpg",
                "extrafanart/fanart3.jpg",
                "extrafanart/fanart4.jpg",
            ],
        });
    });

    it("clamps extrafanartCount between 1 and 15 and omits thumb/extrafanart when disabled", () => {
        expect(plan115ScrapeFilenames({
            videoNames: ["SSIS-402.mp4"],
            flattened: false,
            isSharedDir: false,
            enableThumb: false,
            enableExtrafanart: false,
            extrafanartCount: 8,
        })).toEqual({
            mode: "folder",
            nfo: ["movie.nfo"],
            poster: ["poster.jpg"],
            fanart: ["fanart.jpg"],
            thumb: [],
            extrafanart: [],
        });

        expect(plan115ScrapeFilenames({
            videoNames: ["SSIS-402.mp4"],
            enableExtrafanart: true,
            extrafanartCount: 0,
        }).extrafanart).toEqual(["extrafanart/fanart1.jpg"]);

        expect(plan115ScrapeFilenames({
            videoNames: ["SSIS-402.mp4"],
            enableExtrafanart: true,
            extrafanartCount: -3,
        }).extrafanart).toEqual(["extrafanart/fanart1.jpg"]);

        const fallbackDefault = plan115ScrapeFilenames({
            videoNames: ["SSIS-402.mp4"],
            enableExtrafanart: true,
            extrafanartCount: Number.NaN,
        }).extrafanart;
        expect(fallbackDefault).toHaveLength(6);
        expect(fallbackDefault[0]).toBe("extrafanart/fanart1.jpg");
        expect(fallbackDefault[5]).toBe("extrafanart/fanart6.jpg");

        expect(plan115ScrapeFilenames({
            videoNames: ["SSIS-402.AVI", "IPZZ-101.m2ts", "ABP-100.WEBM", "JUQ-200.rmvb", "MIDE-300.TS"],
            isSharedDir: true,
        }).nfo).toEqual([
            "SSIS-402.nfo",
            "IPZZ-101.nfo",
            "ABP-100.nfo",
            "JUQ-200.nfo",
            "MIDE-300.nfo",
        ]);

        const clampedMax = plan115ScrapeFilenames({
            videoNames: ["SSIS-402.mp4"],
            enableExtrafanart: true,
            extrafanartCount: 99,
        }).extrafanart;
        expect(clampedMax).toHaveLength(15);
        expect(clampedMax[0]).toBe("extrafanart/fanart1.jpg");
        expect(clampedMax[14]).toBe("extrafanart/fanart15.jpg");
    });

    it("plans companion filenames without movie.nfo or extrafanart in shared/flattened directories", () => {
        expect(plan115ScrapeFilenames({
            videoNames: ["SSIS-402-C.mp4", "SSIS-402-C.mkv", "SSIS-402-CD2.MP4"],
            flattened: true,
            isSharedDir: false,
            enableThumb: true,
            enableExtrafanart: true,
            extrafanartCount: 6,
        })).toEqual({
            mode: "companion",
            nfo: ["SSIS-402-C.nfo", "SSIS-402-CD2.nfo"],
            poster: ["SSIS-402-C-poster.jpg", "SSIS-402-CD2-poster.jpg"],
            fanart: ["SSIS-402-C-fanart.jpg", "SSIS-402-CD2-fanart.jpg"],
            thumb: ["SSIS-402-C-thumb.jpg", "SSIS-402-CD2-thumb.jpg"],
            extrafanart: [],
        });

        expect(plan115ScrapeFilenames({
            videoNames: ["ABP:123?.mp4"],
            flattened: false,
            isSharedDir: true,
            enableThumb: false,
            enableExtrafanart: true,
        })).toEqual({
            mode: "companion",
            nfo: ["ABP 123.nfo"],
            poster: ["ABP 123-poster.jpg"],
            fanart: ["ABP 123-fanart.jpg"],
            thumb: [],
            extrafanart: [],
        });
    });
});

describe("hasUsableScrapeMetadata and build115MovieNfoXml", () => {
    it("rejects missing code or code-only / sentinel-only metadata", () => {
        expect(hasUsableScrapeMetadata(null)).toBe(false);
        expect(hasUsableScrapeMetadata({ title: "有标题无番号" })).toBe(false);
        expect(hasUsableScrapeMetadata({ carNum: "N/A", title: "有效标题" })).toBe(false);
        expect(hasUsableScrapeMetadata({ code: "SSIS-402" })).toBe(false);
        expect(hasUsableScrapeMetadata({
            code: "SSIS-402",
            title: "SSIS-402",
            originalTitle: "无标题",
            titleZh: "Loading...",
            duration: 0,
            score: 8.5,
            actors: [],
            tags: [],
            date: "invalid-date",
        })).toBe(false);
        expect(hasUsableScrapeMetadata({
            code: "SSIS-402",
            title: "[SSIS-402] 加载中...",
            originalTitle: "SSIS-402 无标题",
        })).toBe(false);
        expect(hasUsableScrapeMetadata({
            code: "SSIS-402",
            title: "SSIS-402 - loading...",
            originalTitle: "LOADING",
            titleZh: "加载中…",
            date: "1899-01-01",
            year: "2101",
            duration: -10,
            rating: -5,
        })).toBe(false);
        expect(build115MovieNfoXml({ code: "SSIS-402", title: "无标题" })).toBeNull();
    });

    it("accepts metadata with any substantive field alongside valid code", () => {
        expect(hasUsableScrapeMetadata({ code: "ssis-402", title: "作品标题" })).toBe(true);
        expect(hasUsableScrapeMetadata({ carNum: "FC2-PPV-123456", originalTitle: "素人原题" })).toBe(true);
        expect(hasUsableScrapeMetadata({ code: "ABP-123", titleZh: "中文标题" })).toBe(true);
        expect(hasUsableScrapeMetadata({ code: "ABP-123", actors: ["演员甲"] })).toBe(true);
        expect(hasUsableScrapeMetadata({ code: "ABP-123", maker: "Prestige" })).toBe(true);
        expect(hasUsableScrapeMetadata({ code: "ABP-123", series: "系列A" })).toBe(true);
        expect(hasUsableScrapeMetadata({ code: "ABP-123", date: "2024/1/5" })).toBe(true);
        expect(hasUsableScrapeMetadata({ code: "ABP-123", tags: ["单体作品"] })).toBe(true);
        expect(hasUsableScrapeMetadata({ code: "ABP-123", duration: 120 })).toBe(true);
    });

    it("builds escaped, control-char-free NFO XML with all populated tags and default artwork", () => {
        const xml = build115MovieNfoXml({
            code: "ssis-402",
            title: "Original <Title> & \"Special\"\u0000\u0007\uFFFE",
            originalTitle: "日本語\u001Fタイトル 'A&B'",
            titleZh: "中文标题 & <精选>",
            date: "2024/1/5",
            duration: 125,
            score: 8.6,
            maker: "S1 & Co.",
            series: "Series <1>",
            tags: ["单体作品", "4K", "单体作品", "   ", "\u0000"],
            actors: ["演员甲", { name: "演员乙" }, "演员甲"],
        });

        expect(xml).not.toBeNull();
        expect(xml).toContain('<?xml version="1.0" encoding="utf-8" standalone="yes"?>');
        expect(xml).toContain("<title>中文标题 &amp; &lt;精选&gt;</title>");
        expect(xml).toContain("<originaltitle>日本語タイトル &apos;A&amp;B&apos;</originaltitle>");
        expect(xml).toContain("<sorttitle>SSIS-402</sorttitle>");
        expect(xml).toContain("<num>SSIS-402</num>");
        expect(xml).toContain("<id>SSIS-402</id>");
        expect(xml).toContain('<uniqueid type="jhs" default="true">SSIS-402</uniqueid>');
        expect(xml).toContain("<premiered>2024-01-05</premiered>");
        expect(xml).toContain("<releasedate>2024-01-05</releasedate>");
        expect(xml).toContain("<year>2024</year>");
        expect(xml).toContain("<runtime>125</runtime>");
        expect(xml).toContain("<rating>8.6</rating>");
        expect(xml).toContain("<studio>S1 &amp; Co.</studio>");
        expect(xml).toContain("<maker>S1 &amp; Co.</maker>");
        expect(xml).toContain("<set>\n    <name>Series &lt;1&gt;</name>\n  </set>");
        expect(xml).toContain("<tag>单体作品</tag>");
        expect(xml).toContain("<tag>4K</tag>");
        expect(xml?.match(/<tag>单体作品<\/tag>/g)).toHaveLength(1);
        expect(xml).toContain("<genre>单体作品</genre>");
        expect(xml).toContain("<genre>4K</genre>");
        expect(xml?.match(/<genre>单体作品<\/genre>/g)).toHaveLength(1);
        expect(xml).toContain("<actor>\n    <name>演员甲</name>\n    <type>Actor</type>\n  </actor>");
        expect(xml).toContain("<actor>\n    <name>演员乙</name>\n    <type>Actor</type>\n  </actor>");
        expect(xml).toContain('<thumb aspect="poster">poster.jpg</thumb>');
        expect(xml).toContain('<thumb aspect="landscape">thumb.jpg</thumb>');
        expect(xml).toContain("<fanart>\n    <thumb>fanart.jpg</thumb>\n  </fanart>");
        expect(xml).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/);
    });

    it("omits empty nodes and respects custom artwork filenames (skipping landscape when thumb omitted)", () => {
        const xml = build115MovieNfoXml(
            {
                carNum: "FC2-PPV-123456",
                title: "无标题",
                actors: ["素人"],
            },
            {
                artwork: {
                    poster: "FC2-PPV-123456-poster.jpg",
                    fanart: "FC2-PPV-123456-fanart.jpg",
                },
            },
        );
        expect(xml).not.toBeNull();
        expect(xml).toContain("<title>FC2-PPV-123456</title>");
        expect(xml).not.toContain("<originaltitle>");
        expect(xml).not.toContain("<premiered>");
        expect(xml).not.toContain("<releasedate>");
        expect(xml).not.toContain("<year>");
        expect(xml).not.toContain("<runtime>");
        expect(xml).not.toContain("<rating>");
        expect(xml).not.toContain("<studio>");
        expect(xml).not.toContain("<maker>");
        expect(xml).not.toContain("<set>");
        expect(xml).not.toContain("<tag>");
        expect(xml).not.toContain("<genre>");
        expect(xml).toContain('<thumb aspect="poster">FC2-PPV-123456-poster.jpg</thumb>');
        expect(xml).not.toContain('aspect="landscape"');
        expect(xml).toContain("<fanart>\n    <thumb>FC2-PPV-123456-fanart.jpg</thumb>\n  </fanart>");

        const xmlWithThumb = build115MovieNfoXml(
            { code: "SSIS-402", title: "伴生缩略图测试" },
            {
                artwork: {
                    poster: "SSIS-402-poster.jpg",
                    thumb: "SSIS-402-thumb.jpg",
                    fanart: "SSIS-402-fanart.jpg",
                },
            },
        );
        expect(xmlWithThumb).toContain('<thumb aspect="poster">SSIS-402-poster.jpg</thumb>');
        expect(xmlWithThumb).toContain('<thumb aspect="landscape">SSIS-402-thumb.jpg</thumb>');
        expect(xmlWithThumb).toContain("<fanart>\n    <thumb>SSIS-402-fanart.jpg</thumb>\n  </fanart>");

        const xmlYearOnlyAndNoArtwork = build115MovieNfoXml(
            { code: "IPZZ-001", originalTitle: "Original Only", year: 2023 },
            { artwork: null },
        );
        expect(xmlYearOnlyAndNoArtwork).toContain("<title>Original Only</title>");
        expect(xmlYearOnlyAndNoArtwork).toContain("<originaltitle>Original Only</originaltitle>");
        expect(xmlYearOnlyAndNoArtwork).toContain("<year>2023</year>");
        expect(xmlYearOnlyAndNoArtwork).not.toContain("<premiered>");
        expect(xmlYearOnlyAndNoArtwork).not.toContain("<thumb");
        expect(xmlYearOnlyAndNoArtwork).not.toContain("<fanart>");

        const xmlCompactDate = build115MovieNfoXml({ code: "IPZZ-002", date: "20240105" });
        expect(xmlCompactDate).toContain("<premiered>2024-01-05</premiered>");
        expect(xmlCompactDate).toContain("<year>2024</year>");
    });
});

describe("computePortraitCropRect", () => {
    it("throws TypeError on zero, negative, or non-finite dimensions", () => {
        expect(() => computePortraitCropRect({ width: 0, height: 500, code: "SSIS-402" })).toThrow(TypeError);
        expect(() => computePortraitCropRect({ width: 800, height: -10, code: "SSIS-402" })).toThrow(TypeError);
        expect(() => computePortraitCropRect({ width: Number.NaN, height: 500, code: "SSIS-402" })).toThrow(TypeError);
        expect(() => computePortraitCropRect({ width: 800, height: Number.POSITIVE_INFINITY })).toThrow(TypeError);
        expect(() => computePortraitCropRect(/** @type {any} */ (null))).toThrow(TypeError);
    });

    it("passes through portrait images untouched", () => {
        expect(computePortraitCropRect({ width: 600, height: 900, code: "SSIS-402" })).toEqual({
            crop: false,
            sx: 0,
            sy: 0,
            sw: 600,
            sh: 900,
            width: 600,
            height: 900,
        });
    });

    it("crops landscape and square regular titles right-aligned to 3:4.26", () => {
        expect(computePortraitCropRect({ width: 800, height: 538, code: "SSIS-402" })).toEqual({
            crop: true,
            sx: 421,
            sy: 0,
            sw: 379,
            sh: 538,
            width: 379,
            height: 538,
        });

        expect(computePortraitCropRect({ width: 1000, height: 1000, code: "ABP-123" })).toEqual({
            crop: true,
            sx: 296,
            sy: 0,
            sw: 704,
            sh: 1000,
            width: 704,
            height: 1000,
        });

        expect(computePortraitCropRect({ width: 1, height: 1, code: "ABP-123" })).toEqual({
            crop: true,
            sx: 0,
            sy: 0,
            sw: 1,
            sh: 1,
            width: 1,
            height: 1,
        });
    });

    it("crops landscape and square FC2 titles center-aligned to 3:4.26", () => {
        expect(computePortraitCropRect({ width: 1920, height: 1080, code: "FC2-PPV-123456" })).toEqual({
            crop: true,
            sx: 580,
            sy: 0,
            sw: 761,
            sh: 1080,
            width: 761,
            height: 1080,
        });

        expect(computePortraitCropRect({ width: 1000, height: 1000, code: "fc2-998877" })).toEqual({
            crop: true,
            sx: 148,
            sy: 0,
            sw: 704,
            sh: 1000,
            width: 704,
            height: 1000,
        });

        expect(computePortraitCropRect({ width: 800, height: 538, code: "fc2ppv-123456" })).toEqual({
            crop: true,
            sx: 211,
            sy: 0,
            sw: 379,
            sh: 538,
            width: 379,
            height: 538,
        });
    });
});

describe("buildCompanionCoverFilename", () => {
    it("strips video extension while keeping multi-part suffixes and sanitizing illegal characters", () => {
        expect(buildCompanionCoverFilename("SSIS-402-C.mp4", "SSIS-402")).toBe("SSIS-402-C.jpg");
        expect(buildCompanionCoverFilename("FC2-PPV-123456.01.MKV", "FC2-PPV-123456")).toBe("FC2-PPV-123456.01.jpg");
        expect(buildCompanionCoverFilename("ABP:123?.avi", "ABP-123")).toBe("ABP 123.jpg");
        expect(buildCompanionCoverFilename("ABP：123？.mp4", "ABP-123")).toBe("ABP 123.jpg");
    });

    it("falls back to carNum when videoName is missing or becomes empty after sanitization", () => {
        expect(buildCompanionCoverFilename("", "SSIS-402")).toBe("SSIS-402.jpg");
        expect(buildCompanionCoverFilename("   ", "SSIS-402")).toBe("SSIS-402.jpg");
        expect(buildCompanionCoverFilename(".mp4", "ABP-123")).toBe("ABP-123.jpg");
        expect(buildCompanionCoverFilename('<>:"/\\|?*.mkv', "FC2-PPV-123456")).toBe("FC2-PPV-123456.jpg");
        expect(buildCompanionCoverFilename("", "")).toBe("cover.jpg");
    });

    it("truncates stem to <= 180 chars without trailing dots/spaces or broken surrogate pairs", () => {
        const longName = `${"A".repeat(179)}. .${"B".repeat(20)}.mp4`;
        const filename = buildCompanionCoverFilename(longName, "SSIS-402");
        expect(filename.endsWith(".jpg")).toBe(true);
        const stem = filename.slice(0, -4);
        expect(stem.length).toBeLessThanOrEqual(180);
        expect(stem.endsWith(".") || stem.endsWith(" ")).toBe(false);

        const emojiName = `${"A".repeat(179)}\uD83D\uDE00.mp4`;
        const emojiFilename = buildCompanionCoverFilename(emojiName, "SSIS-402");
        const emojiStem = emojiFilename.slice(0, -4);
        expect(emojiStem.length).toBeLessThanOrEqual(180);
        expect(emojiStem).toBe("A".repeat(179));

        const dotsThenChar = `${".".repeat(180)}B.mp4`;
        expect(buildCompanionCoverFilename(dotsThenChar, "SSIS-402")).toBe("cover.jpg");
    });
});
