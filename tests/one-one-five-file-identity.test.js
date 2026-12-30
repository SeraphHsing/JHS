import { describe, expect, it } from "vitest";
import {
    ONE115_VIDEO_EXTENSIONS,
    build115MatchKeywords,
    build115SearchVariants,
    isAlreadyChineseTitle,
    preview115Rename,
    resolve115TitleZhField,
    templateUses115Variable,
    truncate115UnicodeCodePoints,
} from "../src/core/one-one-five-file-identity.js";

describe("115 match keywords convergence", () => {
    it("returns a single bare numeric keyword for >= 6 digit FC2 codes", () => {
        expect(build115MatchKeywords("FC2-5019077")).toEqual(["5019077"]);
        expect(build115MatchKeywords("FC2-PPV-5019077")).toEqual(["5019077"]);
        expect(build115MatchKeywords("fc2ppv123456")).toEqual(["123456"]);
    });

    it("keeps FC2 fallback variants for < 6 digit FC2 codes", () => {
        expect(build115MatchKeywords("FC2-12345")).toEqual(["FC2-12345", "FC2-PPV-12345", "12345"]);
        expect(build115MatchKeywords("FC2-PPV-999")).toEqual(["FC2-999", "FC2-PPV-999", "999"]);
    });

    it("drops < 6 digit bare numeric tail fallbacks for non-FC2 codes while keeping MGS and 6-digit aliases", () => {
        expect(build115MatchKeywords("SSIS-402")).toEqual(["SSIS-402", "SSIS402"]);
        expect(build115MatchKeywords("SSIS-1234")).toEqual(["SSIS-1234", "SSIS1234"]);
        expect(build115MatchKeywords("T28-123")).toEqual(["T28-123", "T28123"]);
        expect(build115MatchKeywords("ABC-12345")).toEqual(["ABC-12345", "ABC12345"]);
        expect(build115MatchKeywords("ABC-000123")).toEqual(["ABC-000123", "ABC000123"]);
        expect(build115MatchKeywords("ABP-123456")).toEqual(["ABP-123456", "ABP123456", "123456"]);
        expect(build115MatchKeywords("LUXU-1234")).toEqual(["LUXU-1234", "LUXU1234", "259LUXU-1234"]);
        expect(build115MatchKeywords("259LUXU-1234")).toEqual(["259LUXU-1234", "259LUXU1234", "LUXU-1234"]);
        expect(build115MatchKeywords("HEYZO-123456")).toEqual(["HEYZO-123456", "HEYZO123456", "123456"]);
        expect(build115MatchKeywords("123456-789")).toEqual(["123456-789", "123456789"]);
        expect(build115MatchKeywords("010123-001-1PON")).toEqual([
            "010123-001-1PON",
            "0101230011PON",
            "010123-001",
            "1PON-010123-001",
            "010123-001-1PONDO",
            "1PONDO-010123-001",
        ]);
        expect(build115MatchKeywords("")).toEqual([]);
        expect(build115MatchKeywords(null)).toEqual([]);
    });

    it("preserves legacy build115SearchVariants contract", () => {
        expect(build115SearchVariants("SSIS-1234")).toEqual(["SSIS-1234", "SSIS1234", "1234"]);
        expect(build115SearchVariants("FC2-1234567")).toEqual(["FC2-1234567", "FC21234567", "FC2-PPV-1234567", "1234567"]);
    });
});

describe("preview115Rename disc and suffix preservation", () => {
    it("preserves disc suffixes for numeric-prefix and FC2 codes as well as legacy examples", () => {
        expect(preview115Rename("FC2-5019077-CD2-C.mp4", "FC2-5019077")).toBe("FC2-5019077-C-cd2.mp4");
        expect(preview115Rename("FC2-PPV-5019077-CD2.mp4", "FC2-5019077")).toBe("FC2-5019077-cd2.mp4");
        expect(preview115Rename("259LUXU-1234-2.mp4", "LUXU-1234")).toBe("LUXU-1234-cd2.mp4");
        expect(preview115Rename("259LUXU-1234-2.mp4", "259LUXU-1234")).toBe("259LUXU-1234-cd2.mp4");
        expect(preview115Rename("T28-123-CD1.mp4", "T28-123")).toBe("T28-123-cd1.mp4");
        expect(preview115Rename("mdvr00317-3-4K-C.mp4", "MDVR-317")).toBe("MDVR-317-C-4K-cd3.mp4");
        expect(preview115Rename("START657-CD2.mkv", "START-657")).toBe("START-657-cd2.mkv");
    });

    it("preserves compact attached UC/C tags and bracketed/underscored/localized suffix tokens without duplication", () => {
        expect(preview115Rename("SSIS402UC.mp4", "SSIS-402")).toBe("SSIS-402-C-破解.mp4");
        expect(preview115Rename("PPPD510c.mp4", "PPPD-510")).toBe("PPPD-510-C.mp4");
        expect(preview115Rename("PPPD510c_1.mp4", "PPPD-510")).toBe("PPPD-510-cd1.mp4");
        expect(preview115Rename("ABC-123 [4K].mp4", "ABC-123")).toBe("ABC-123-4K.mp4");
        expect(preview115Rename("ABC-123_4K.mp4", "ABC-123")).toBe("ABC-123-4K.mp4");
        expect(preview115Rename("ABC-123.2160P.mp4", "ABC-123")).toBe("ABC-123-4K.mp4");
        expect(preview115Rename("ABC-123 [LTX].mp4", "ABC-123")).toBe("ABC-123-LTX.mp4");
        expect(preview115Rename("ABC-123 [中字].mp4", "ABC-123")).toBe("ABC-123-C.mp4");
        expect(preview115Rename("ABC-123 中文.mp4", "ABC-123")).toBe("ABC-123-C.mp4");
        expect(preview115Rename("ABC-123_破解.mp4", "ABC-123")).toBe("ABC-123-破解.mp4");
        expect(preview115Rename("ABC-123-4K中字.mp4", "ABC-123")).toBe("ABC-123-C-4K.mp4");
        expect(preview115Rename("ABC-123-4K破解.mp4", "ABC-123")).toBe("ABC-123-4K-破解.mp4");
        expect(preview115Rename("ABC-123【UC】(LTX).mp4", "ABC-123")).toBe("ABC-123-C-LTX.mp4");
        expect(preview115Rename("ABC-123-4K [4K]-4k.mp4", "ABC-123")).toBe("ABC-123-4K.mp4");
        expect(preview115Rename("SSIS402UC-UC.mp4", "SSIS-402")).toBe("SSIS-402-C-破解.mp4");
        expect(preview115Rename("SSIS-402-UHD.mp4", "SSIS-402")).toBe("SSIS-402-4K.mp4");
        expect(preview115Rename("SSIS402FHD.mp4", "SSIS-402")).toBe("SSIS-402-1080P.mp4");
        expect(preview115Rename("SSIS402HD.mp4", "SSIS-402")).toBe("SSIS-402-720P.mp4");
        expect(preview115Rename("FAYS-019[4K].mp4", "FAYS-019")).toBe("FAYS-019-4K.mp4");
        expect(preview115Rename("FAYS-019_4K_2160P_LTX_中字_破解.mp4", "FAYS-019")).toBe("FAYS-019-C-4K-LTX.mp4");
        expect(preview115Rename("ABC-123-H.265-h265-3840x2160-3840*2160.mp4", "ABC-123")).toBe("ABC-123-4K.mp4");
        expect(preview115Rename("ABC-123-4K-C-CD2.mp4", "ABC-123")).toBe("ABC-123-C-4K-cd2.mp4");
    });

    it("preserves separated CU/CH suffix tags like compact equivalents", () => {
        expect(preview115Rename("SSIS-402-CU.mp4", "SSIS-402")).toBe("SSIS-402-C-破解.mp4");
        expect(preview115Rename("SSIS-402 [CU].mp4", "SSIS-402")).toBe("SSIS-402-C-破解.mp4");
        expect(preview115Rename("SSIS-402-CH.mp4", "SSIS-402")).toBe("SSIS-402-C.mp4");
        expect(preview115Rename("SSIS-402 [CH].mp4", "SSIS-402")).toBe("SSIS-402-C.mp4");
        expect(preview115Rename("SSIS-402-UC-CU.mp4", "SSIS-402")).toBe("SSIS-402-C-破解.mp4");
    });

    it("does not misparse U from compact UHD suffix as uncensored U tag", () => {
        expect(preview115Rename("SSIS402UHD.mp4", "SSIS-402")).toBe("SSIS-402-4K.mp4");
        expect(preview115Rename("SSIS402UHDUC.mp4", "SSIS-402")).toBe("SSIS-402-C-4K-破解.mp4");
        expect(preview115Rename("SSIS402UHD-C.mp4", "SSIS-402")).toBe("SSIS-402-C-4K.mp4");
        expect(preview115Rename("SSIS402FHDUC.mp4", "SSIS-402")).toBe("SSIS-402-C-1080P-破解.mp4");
        expect(preview115Rename("SSIS402UHDU.mp4", "SSIS-402")).toBe("SSIS-402-4K-破解.mp4");
    });

    it("strips promo domain watermarks before extracting suffix tags and keeps existing template rules", () => {
        expect(preview115Rename("4k.me@FAYS-019.mp4", "FAYS-019")).toBe("FAYS-019.mp4");
        expect(preview115Rename("x1080x.com@FC2-5019077.mp4", "FC2-5019077")).toBe("FC2-5019077.mp4");
        expect(preview115Rename("x1080x.com@FC2-5019077-CD2-C.mp4", "FC2-5019077")).toBe("FC2-5019077-C-cd2.mp4");
        expect(preview115Rename("[www.4k.cc]FAYS-019.mp4", "FAYS-019")).toBe("FAYS-019.mp4");
        expect(preview115Rename("4k688.com@FAYS-019-4K.mp4", "FAYS-019")).toBe("FAYS-019-4K.mp4");
        expect(preview115Rename("old-4K-U.mkv", "abc-1")).toBe("ABC-1-4K-破解.mkv");
        expect(preview115Rename("SSIS-402-CD2", "SSIS-402")).toBe("SSIS-402-cd2");
        expect(preview115Rename("SSIS-402-4K-C", "SSIS-402")).toBe("SSIS-402-C-4K");
        expect(preview115Rename("  ssis-402  [4k] (uc) .mp4", "SSIS-402")).toBe("SSIS-402-C-4K-破解.mp4");
        expect(preview115Rename("SSIS-402.mp4", "ssis-402", { uppercase: false })).toBe("ssis-402.mp4");
        expect(preview115Rename("start00657-3-4K-C.mp4", "START-657", {
            template: "${code}/${title}${suffix}",
            title: "START-657 Browser Fixture",
        })).toBe("START-657 Browser Fixture-C-4K-cd3.mp4");
        expect(preview115Rename("SSIS-402-4K.mp4", "SSIS-402", {
            template: "${code}-${title}[${actors}]${suffix}",
            title: "",
            actors: "ActorA",
        })).toBe("SSIS-402[ActorA]-4K.mp4");
        expect(preview115Rename("FC2-5019077-CD2-C.mp4", "FC2-5019077", { keepSuffix: false })).toBe("FC2-5019077-cd2.mp4");
    });

    it("preserves legacy media extensions outside ONE115_VIDEO_EXTENSIONS without mis-stripping non-extension dot tokens", () => {
        for (const ext of ["rm", "3gp", "mts", "vob"]) {
            expect(ONE115_VIDEO_EXTENSIONS).not.toContain(ext);
        }
        expect(preview115Rename("SSIS-001.rm", "SSIS-001")).toBe("SSIS-001.rm");
        expect(preview115Rename("SSIS-001.RM", "SSIS-001")).toBe("SSIS-001.RM");
        expect(preview115Rename("SSIS-001.3gp", "SSIS-001")).toBe("SSIS-001.3gp");
        expect(preview115Rename("SSIS-001.mts", "SSIS-001")).toBe("SSIS-001.mts");
        expect(preview115Rename("SSIS-001.vob", "SSIS-001")).toBe("SSIS-001.vob");
        expect(preview115Rename("SSIS-001-C.rm", "SSIS-001")).toBe("SSIS-001-C.rm");
        expect(preview115Rename("SSIS-001.cd2.rm", "SSIS-001")).toBe("SSIS-001-cd2.rm");
        expect(preview115Rename("SSIS-001-C.rm", "SSIS-001", {
            template: "${code}-${title}${suffix}",
            title: "Sample Title",
        })).toBe("SSIS-001-Sample Title-C.rm");
        expect(preview115Rename("SSIS-001-C-CD2.rm", "SSIS-001", { keepSuffix: false })).toBe("SSIS-001-cd2.rm");
        expect(preview115Rename("SSIS-001-C.rm", "SSIS-001", { verified: false })).toBe("SSIS-001-C.rm");

        expect(preview115Rename("SSIS-001.part1", "SSIS-001")).toBe("SSIS-001-cd1");
        expect(preview115Rename("SSIS-001.cd2", "SSIS-001")).toBe("SSIS-001-cd2");
        expect(preview115Rename("SSIS-001.4k", "SSIS-001")).toBe("SSIS-001-4K");
        expect(preview115Rename("SSIS-001.foo", "SSIS-001")).toBe("SSIS-001");
        expect(preview115Rename("Brazzers.2024.05.09", "BRAZZERS.2024.05.09")).toBe("BRAZZERS.2024.05.09");
    });
});

describe("titlezh pure helpers and preview115Rename integration", () => {
    it("templateUses115Variable matches exact variable names across single strings and arrays without cross-matching", () => {
        expect(templateUses115Variable("${code}-${titlezh}", "titlezh")).toBe(true);
        expect(templateUses115Variable("${code}-${title}", "titlezh")).toBe(false);
        expect(templateUses115Variable("${code}-${titlezh}", "title")).toBe(false);
        expect(templateUses115Variable(["${code}", null, 123, "目录/${titlezh}"], "titlezh")).toBe(true);
        expect(templateUses115Variable([undefined, "${code}-${title}"], "titlezh")).toBe(false);
        expect(templateUses115Variable(null, "titlezh")).toBe(false);
        expect(templateUses115Variable("${titlezh}", "")).toBe(false);
        expect(templateUses115Variable("${titlezh}", "title.*")).toBe(false);
        expect(templateUses115Variable("${a+b}-${titlezh}", "a+b")).toBe(true);
        expect(templateUses115Variable("${aaab}", "a+b")).toBe(false);
        expect(templateUses115Variable("${titlezh}", null)).toBe(false);
        expect(templateUses115Variable("${titlezh}", 123)).toBe(false);
        expect(templateUses115Variable(123, "titlezh")).toBe(false);
        expect(templateUses115Variable({}, "titlezh")).toBe(false);
    });

    it("isAlreadyChineseTitle detects pure simplified/traditional Chinese titles and rejects kana, English, or empty strings", () => {
        expect(isAlreadyChineseTitle("纯中文标题 2026")).toBe(true);
        expect(isAlreadyChineseTitle("  繁體中文標題  ")).toBe(true);
        expect(isAlreadyChineseTitle("纯中文（第一弹）- 2026！")).toBe(true);
        expect(isAlreadyChineseTitle("日本語のタイトル")).toBe(false);
        expect(isAlreadyChineseTitle("漢字とひらがな")).toBe(false);
        expect(isAlreadyChineseTitle("中文カタカナ")).toBe(false);
        expect(isAlreadyChineseTitle("中文 ｶﾀｶﾅ")).toBe(false);
        expect(isAlreadyChineseTitle("新作ｱｲｳｴｵ")).toBe(false);
        expect(isAlreadyChineseTitle("中文ㇰㇱ")).toBe(false);
        expect(isAlreadyChineseTitle("中文𛀁")).toBe(false);
        expect(isAlreadyChineseTitle("English Title")).toBe(false);
        expect(isAlreadyChineseTitle("123456")).toBe(false);
        expect(isAlreadyChineseTitle("")).toBe(false);
        expect(isAlreadyChineseTitle("   ")).toBe(false);
        expect(isAlreadyChineseTitle(null)).toBe(false);
    });

    it("truncate115UnicodeCodePoints preserves surrogate pairs across the 60 code-point boundary and trims trailing spaces/dots", () => {
        const exact60 = "字".repeat(60);
        expect(truncate115UnicodeCodePoints(exact60)).toBe(exact60);
        expect(Array.from(truncate115UnicodeCodePoints(`${"字".repeat(65)}`))).toHaveLength(60);

        const emojiAt60 = `${"a".repeat(59)}😀tail`;
        const truncatedAt60 = truncate115UnicodeCodePoints(emojiAt60);
        expect(truncatedAt60).toBe(`${"a".repeat(59)}😀`);
        expect(Array.from(truncatedAt60)).toHaveLength(60);
        expect(truncatedAt60.isWellFormed()).toBe(true);

        const extKanjiAt60 = `${"字".repeat(59)}𠮷尾`;
        const truncatedExtKanji = truncate115UnicodeCodePoints(extKanjiAt60);
        expect(truncatedExtKanji).toBe(`${"字".repeat(59)}𠮷`);
        expect(Array.from(truncatedExtKanji)).toHaveLength(60);
        expect(truncatedExtKanji.isWellFormed()).toBe(true);

        const emojiPast60 = `${"a".repeat(60)}😀`;
        expect(truncate115UnicodeCodePoints(emojiPast60)).toBe("a".repeat(60));

        expect(truncate115UnicodeCodePoints(`${"文".repeat(57)} . .extra`)).toBe("文".repeat(57));
        expect(truncate115UnicodeCodePoints(`${"汉".repeat(59)}.extra`)).toBe("汉".repeat(59));
        expect(truncate115UnicodeCodePoints("  . . ")).toBe("");
        expect(truncate115UnicodeCodePoints(null)).toBe("");
    });

    it("resolve115TitleZhField and preview115Rename clean, fallback, absorb empty separators, and keep ${title} untruncated", () => {
        expect(resolve115TitleZhField({
            titleZh: "[SSIS-402] 第一行:\n第二行*测试",
            title: "SSIS-402 原題",
            code: "SSIS-402",
        })).toBe("第一行 第二行 测试");

        const longOriginal = `SSIS-402 ${"原".repeat(75)}`;
        expect(resolve115TitleZhField({
            titleZh: "",
            title: longOriginal,
            code: "SSIS-402",
        })).toBe("原".repeat(60));

        expect(resolve115TitleZhField({
            titleZh: "SSIS-402",
            title: "SSIS-402 中文兜底标题",
            code: "SSIS-402",
        })).toBe("中文兜底标题");

        expect(resolve115TitleZhField({
            titleZh: "SSIS-402 ... :::***",
            title: "SSIS-402\n回退:原题/测试",
            code: "SSIS-402",
        })).toBe("回退 原题 测试");

        expect(resolve115TitleZhField({ titleZh: "", title: "", code: "SSIS-402" })).toBe("");

        expect(preview115Rename("SSIS-402-4K.mp4", "SSIS-402", {
            template: "${code}-${titlezh}${suffix}",
            titleZh: "SSIS-402\r\n中文:译文",
            title: "原題",
        })).toBe("SSIS-402-中文 译文-4K.mp4");

        expect(preview115Rename("SSIS-402.mp4", "SSIS-402", {
            template: "${code}-${titlezh}",
            titlezh: "小写别名译文",
        })).toBe("SSIS-402-小写别名译文.mp4");

        expect(preview115Rename("SSIS-402.mp4", "SSIS-402", {
            template: "${code}-${titlezh}",
            meta: { titleZh: "元数据译文" },
        })).toBe("SSIS-402-元数据译文.mp4");

        expect(preview115Rename("SSIS-402-4K.mp4", "SSIS-402", {
            template: "${code}-${titlezh}${suffix}",
            titleZh: "",
            title: "",
        })).toBe("SSIS-402-4K.mp4");

        expect(preview115Rename("SSIS-402-4K.mp4", "SSIS-402", {
            template: "${titlezh}-${code}_[${titlezh}]${suffix}",
            titleZh: "",
            title: "",
        })).toBe("SSIS-402-4K.mp4");

        const title70 = "原".repeat(70);
        const zh70 = "译".repeat(70);
        expect(preview115Rename("SSIS-402.mp4", "SSIS-402", {
            template: "${code}-${titlezh}-${title}",
            titleZh: zh70,
            title: title70,
        })).toBe(`SSIS-402-${"译".repeat(60)}-${title70}.mp4`);
    });
});
