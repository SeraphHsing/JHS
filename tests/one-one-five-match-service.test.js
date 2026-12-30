import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { createAppContext } from "../src/app/create-app-context.js";
import { JhsError } from "../src/core/jhs-error.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { IndexedDbStorageAdapter } from "../src/platform/userscript/indexeddb-storage-adapter.js";
import { StorageService } from "../src/services/storage-service.js";
import { ONE115_BADGE_SESSION_KEY, OneOneFiveMatchService } from "../src/services/one-one-five-match-service.js";
import {
    ONE115_MGSTAGE_PREFIX_MAP,
    ONE115_SUBTITLE_EXTENSIONS,
    ONE115_UNCENSORED_SOURCE_ALIASES,
    ONE115_VIDEO_EXTENSIONS,
    build115SearchVariants,
    extract115BadgeMeta,
    findSiblingAssets,
    get115LowPriorityReason,
    is115PromoVideoName,
    is115UnnamedMainFeatureCandidate,
    matches115FileName,
    preview115Rename,
    rank115Candidates,
    strip115WatermarkNoise,
} from "../src/core/one-one-five-file-identity.js";

const file = (name, fileId = "1", extra = {}) => ({ name, fileId, folderId: "folder", ...extra });
const page = (items, hasMore = false, nextOffset = items.length) => ({ items, hasMore, nextOffset });
function setup(search) {
    const offline = { getAccountIdentity: vi.fn(async () => ({ accountId: "1" })), searchFilePage: vi.fn(search) };
    return { offline, service: new OneOneFiveMatchService(offline) };
}

describe("115 file identity pure core", () => {
    it("exports 13 video extensions, 20 MGS bidirectional prefixes, and 6-digit uncensored aliases", () => {
        expect(ONE115_VIDEO_EXTENSIONS).toEqual([
            "mp4", "mkv", "avi", "mov", "flv", "wmv", "ts", "m2ts", "m4v", "rmvb", "webm", "mpg", "mpeg",
        ]);
        expect(Object.keys(ONE115_MGSTAGE_PREFIX_MAP)).toHaveLength(20);
        expect(ONE115_MGSTAGE_PREFIX_MAP.SIRO).toBe("SIRO");
        expect(ONE115_MGSTAGE_PREFIX_MAP.GANA).toBe("200GANA");
        expect(ONE115_MGSTAGE_PREFIX_MAP.MIUM).toBe("300MIUM");
        expect(ONE115_UNCENSORED_SOURCE_ALIASES.PACO).toEqual(["PACO", "PACOPACOMAMA"]);
        expect(ONE115_UNCENSORED_SOURCE_ALIASES["10MU"]).toEqual(["10MU", "10MUSUME"]);
        expect(ONE115_UNCENSORED_SOURCE_ALIASES["1PON"]).toEqual(["1PON", "1PONDO"]);
        expect(ONE115_UNCENSORED_SOURCE_ALIASES.CARIB).toEqual(["CARIB", "CARIBBEANCOM"]);
        expect(ONE115_UNCENSORED_SOURCE_ALIASES.HEYZO).toEqual(["HEYZO"]);
    });

    it("builds ordered deduplicated search variants and avoids short numeric tails", () => {
        expect(build115SearchVariants("ABC-123")).toEqual(["ABC-123", "ABC123"]);
        expect(build115SearchVariants("T28-123")).toEqual(["T28-123", "T28123"]);
        expect(build115SearchVariants("SSIS-0012")).toEqual(["SSIS-0012", "SSIS0012"]);
        expect(build115SearchVariants("SSIS-1234")).toEqual(["SSIS-1234", "SSIS1234", "1234"]);
        expect(build115SearchVariants("LUXU-1234")).toEqual(["LUXU-1234", "LUXU1234", "259LUXU-1234", "1234"]);
        expect(build115SearchVariants("259LUXU-1234")).toEqual(["259LUXU-1234", "259LUXU1234", "LUXU-1234", "1234"]);
        expect(build115SearchVariants("GANA-2800")).toEqual(["GANA-2800", "GANA2800", "200GANA-2800", "2800"]);
        expect(build115SearchVariants("FC2-1234567")).toEqual(["FC2-1234567", "FC21234567", "FC2-PPV-1234567", "1234567"]);
        expect(build115SearchVariants("010123-001-1PON")).toEqual([
            "010123-001-1PON",
            "0101230011PON",
            "010123-001",
            "1PON-010123-001",
            "010123-001-1PONDO",
            "1PONDO-010123-001",
        ]);
    });

    it("matches MGS aliases, 6-digit uncensored aliases, and Western release dates while keeping conflict rejection", () => {
        expect(matches115FileName("259LUXU-1234-C.mp4", "LUXU-1234")).toBe(true);
        expect(matches115FileName("luxu1234.mkv", "259LUXU-1234")).toBe(true);
        expect(matches115FileName("300MIUM-999.mpeg", "MIUM-999")).toBe(true);
        expect(matches115FileName("200GANA-2800.rmvb", "GANA-2800")).toBe(true);
        expect(matches115FileName("259LUXU-1234_ABC-999.mp4", "LUXU-1234")).toBe(false);
        expect(matches115FileName("259LUXU-1234_300MIUM-5678.mp4", "LUXU-1234")).toBe(false);

        expect(matches115FileName("010123_001-1PONDO.mp4", "1PON-010123-001")).toBe(true);
        expect(matches115FileName("1PON-010123-001.mp4", "010123-001")).toBe(true);
        expect(matches115FileName("010123_001.mp4", "1PONDO-010123-001")).toBe(true);
        expect(matches115FileName("PACOPACOMAMA-010123_001.mp4", "PACO-010123-001")).toBe(true);
        expect(matches115FileName("10MUSUME_010123_001.mp4", "10MU-010123-001")).toBe(true);
        expect(matches115FileName("CARIBBEANCOM-010123-001.mp4", "CARIB-010123-001")).toBe(true);
        expect(matches115FileName("CARIB-010123-001.mp4", "1PONDO-010123-001")).toBe(false);
        expect(matches115FileName("010123-001_020223-002.mp4", "010123-001")).toBe(false);

        expect(matches115FileName("Brazzers.2024.01.02.Scene.1080p.mp4", "BRAZZERS.2024.01.02")).toBe(true);
        expect(matches115FileName("Brazzers.24.01.02.Scene.mp4", "BRAZZERS.2024.01.02")).toBe(true);
        expect(matches115FileName("Brazzers_2024_1_2.mkv", "BRAZZERS.2024.01.02")).toBe(true);
        expect(matches115FileName("Brazzers.2024.01.02 ABC-123.mp4", "BRAZZERS.2024.01.02")).toBe(false);
        expect(matches115FileName("Brazzers.2024.01.02 Brazzers.2024.02.03.mp4", "BRAZZERS.2024.01.02")).toBe(false);
    });

    it("ranks main large features before trailers and small files", () => {
        const trailer = file("ABC-123-trailer.mp4", "t", { size: 500 * 1024 * 1024 });
        const small = file("ABC-123-sample-cut.mp4", "s1", { size: 80 * 1024 * 1024 });
        const smallNoKw = file("ABC-123-cut.mp4", "s2", { size: 100 * 1024 * 1024 });
        const featureSm = file("ABC-123.mp4", "f1", { size: 1.5 * 1024 ** 3 });
        const featureLg = file("ABC-123-4K.mkv", "f2", { size: 4.2 * 1024 ** 3 });

        expect(get115LowPriorityReason(trailer)).toBe("疑似预告");
        expect(get115LowPriorityReason(small)).toBe("疑似预告");
        expect(get115LowPriorityReason(smallNoKw)).toBe("小体积");
        expect(get115LowPriorityReason(featureLg)).toBe("");

        const ranked = rank115Candidates([trailer, featureSm, smallNoKw, featureLg]);
        expect(ranked.map(item => item.fileId)).toEqual(["f2", "f1", "t", "s2"]);
        expect(ranked.map(item => item.lowPriorityReason)).toEqual(["", "", "疑似预告", "小体积"]);
    });

    it("finds same-stem sibling subtitles and covers", () => {
        const entries = [
            { fileId: "v1", name: "ABC-123-C.mp4", isFolder: false },
            { fileId: "s1", name: "abc-123-c.srt", isFolder: false },
            { fileId: "s2", name: "ABC-123-C.chs.ass", isFolder: false },
            { fileId: "s3", name: "ABC-123-C.ssa", isFolder: false },
            { fileId: "s4", name: "ABC-123-C.vtt", isFolder: false },
            { fileId: "s5", name: "ABC-123-C.sub", isFolder: false },
            { fileId: "c1", name: "ABC-123-C.jpg", isFolder: false },
            { fileId: "other", name: "ABC-123-CD2.srt", isFolder: false },
            { fileId: "dir", name: "ABC-123-C", isFolder: true },
        ];
        const siblings = findSiblingAssets(entries, "ABC-123-C.mp4");
        expect(siblings.subtitles.map(item => item.fileId)).toEqual(["s1", "s2", "s3", "s4", "s5"]);
        expect(siblings.covers.map(item => item.fileId)).toEqual(["c1"]);
        expect(siblings.all.map(item => item.fileId)).toEqual(["s1", "s2", "s3", "s4", "s5", "c1"]);
    });

    it("extracts deduplicated C/破解/4K/LTX badge tags in priority order and detects hard subtitles", () => {
        expect(extract115BadgeMeta([])).toEqual({ tags: [], visibleTags: [], hasHardSubtitle: false });
        expect(extract115BadgeMeta([
            { name: "ABC-123-LTX-4K.mkv" },
            { name: "ABC-123-UC.mp4" },
            { name: "ABC-123-4K-C.mp4" },
        ])).toEqual({
            tags: ["C", "破解", "4K", "LTX"],
            visibleTags: ["C", "破解", "4K"],
            hasHardSubtitle: true,
        });
        expect(extract115BadgeMeta([
            { name: "START-657.2160p.无码流出.mp4" },
            { name: "START-657-LTX.mp4" },
        ], { maxTags: 2 })).toEqual({
            tags: ["破解", "4K", "LTX"],
            visibleTags: ["破解", "4K"],
            hasHardSubtitle: false,
        });
        // Avoid false positives on studio prefixes or disc numbers like C-123 / CD1 / UHD-less names
        expect(extract115BadgeMeta([{ name: "C-123-CD1.mp4" }])).toEqual({
            tags: [],
            visibleTags: [],
            hasHardSubtitle: false,
        });
        expect(extract115BadgeMeta([{ name: "ABC-123 中字.mp4" }])).toEqual({
            tags: ["C"],
            visibleTags: ["C"],
            hasHardSubtitle: true,
        });
    });

    it("recognizes 4K/8K/UHD/fps/bracket variants without false positives and allows 4K fps tokens in identity matching", () => {
        expect(ONE115_SUBTITLE_EXTENSIONS).toEqual(["srt", "ass", "ssa", "vtt", "sub"]);
        for (const name of [
            "ABC-123 (4K).mp4",
            "ABC-123 （4K）.mp4",
            "ABC-123 【4K】.mp4",
            "ABC-123-4K中字.mp4",
            "ABC-123-4K破解.mp4",
            "ABC-123-4K60.mp4",
            "ABC-123-4K60FPS.mp4",
            "ABC-123-4K120.mp4",
            "ABC-123-2160P60.mp4",
            "ABC-123-3840x2160.mp4",
            "ABC-123-UHD.mp4",
            "ABC-123-8K.mp4",
        ]) {
            expect(extract115BadgeMeta([{ name }]).tags).toContain("4K");
        }
        expect(extract115BadgeMeta([{ name: "F4K-123.mp4" }]).tags).toEqual([]);
        expect(extract115BadgeMeta([{ name: "ABC-4K123.mp4" }]).tags).toEqual([]);
        expect(extract115BadgeMeta([{ name: "ABC-123【UC】(LTX).mp4" }])).toEqual({
            tags: ["C", "破解", "LTX"],
            visibleTags: ["C", "破解", "LTX"],
            hasHardSubtitle: true,
        });

        expect(matches115FileName("ABP-101-4K60.mp4", "ABP-101")).toBe(true);
        expect(matches115FileName("STARS-303-C-UC-LTX-4K60.mp4", "STARS-303")).toBe(true);
        expect(matches115FileName("ABP-101-4K-60.mp4", "ABP-101")).toBe(true);
        expect(matches115FileName("ABP-101-4K120.mp4", "ABP-101")).toBe(true);
        expect(matches115FileName("ABP-101-8K60.mp4", "ABP-101")).toBe(true);
        expect(matches115FileName("ABP-101-720P60.mp4", "ABP-101")).toBe(true);
        expect(matches115FileName("ABP-101-CD-1.mp4", "ABP-101")).toBe(true);
        expect(matches115FileName("ABC-123_DEF-456-4K60.mp4", "ABC-123")).toBe(false);
        expect(matches115FileName("259LUXU-1234_300MIUM-5678.mp4", "LUXU-1234")).toBe(false);
    });

    it("strips promo domain watermarks without false 4K badges and preserves dual-identity conflict guards", () => {
        expect(strip115WatermarkNoise("4k688.com@FAYS-019")).toBe("FAYS-019");
        expect(matches115FileName("4k688.com@FAYS-019.mp4", "FAYS-019")).toBe(true);
        expect(matches115FileName("4k688.com@FAYS-019.zh.ass", "FAYS-019")).toBe(true);
        expect(matches115FileName("4k2.me@jur-941.mp4", "JUR-941")).toBe(true);
        expect(matches115FileName("yyk11.cc@FTHTD-247.mp4", "FTHTD-247")).toBe(true);
        expect(matches115FileName("hhd800.com@jur-941.mp4", "JUR-941")).toBe(true);
        expect(matches115FileName("kcf9.com@FAYS-019.mp4", "FAYS-019")).toBe(true);
        expect(matches115FileName("sex8.cc@FAYS-019.mp4", "FAYS-019")).toBe(true);
        expect(matches115FileName("第一會所新片@SIS001@FNS-280.mp4", "FNS-280")).toBe(true);
        expect(matches115FileName("4k2.me_jur-941.mp4", "JUR-941")).toBe(true);
        expect(matches115FileName("www.4k.cc-FAYS-019.mp4", "FAYS-019")).toBe(true);
        expect(matches115FileName("[www.4k.cc]FAYS-019.mp4", "FAYS-019")).toBe(true);
        expect(matches115FileName("(4k2.me)JUR-941.mp4", "JUR-941")).toBe(true);
        expect(matches115FileName("【sex8.cc】FAYS-019.mp4", "FAYS-019")).toBe(true);
        expect(matches115FileName("FAYS-019@4k688.com.mp4", "FAYS-019")).toBe(true);
        expect(matches115FileName("1024@FNS-280.mp4", "FNS-280")).toBe(true);
        expect(matches115FileName("98T@FNS-280.mp4", "FNS-280")).toBe(true);
        expect(matches115FileName("T66Y@FNS-280.mp4", "FNS-280")).toBe(true);
        expect(matches115FileName("THZ@FNS-280.mp4", "FNS-280")).toBe(true);

        expect(extract115BadgeMeta([{ name: "4k.me@FAYS-019.mp4" }])).toEqual({ tags: [], visibleTags: [], hasHardSubtitle: false });
        expect(extract115BadgeMeta([{ name: "[www.4k.cc]FAYS-019.mp4" }])).toEqual({ tags: [], visibleTags: [], hasHardSubtitle: false });
        expect(extract115BadgeMeta([{ name: "4k688.com@FAYS-019-4K.mp4" }])).toEqual({ tags: ["4K"], visibleTags: ["4K"], hasHardSubtitle: false });

        expect(matches115FileName("ABC-123@DEF-456.mp4", "DEF-456")).toBe(false);
        expect(matches115FileName("ABC123@DEF-456.mp4", "DEF-456")).toBe(false);
        expect(matches115FileName("START-657@START-651.mp4", "START-657")).toBe(false);
        expect(matches115FileName("START657@START651.mp4", "START-657")).toBe(false);
        expect(matches115FileName("259LUXU-1234@300MIUM-5678.mp4", "LUXU-1234")).toBe(false);
        expect(matches115FileName("FC2-1234567@FC2-7654321.mp4", "FC2-1234567")).toBe(false);
        expect(matches115FileName("010123-001@020223-002.mp4", "010123-001")).toBe(false);
        expect(matches115FileName("Brazzers.2024.01.02.Scene.mp4", "BRAZZERS.2024.01.02")).toBe(true);
        expect(strip115WatermarkNoise("Brazzers.2024.01.02.Scene")).toBe("Brazzers.2024.01.02.Scene");
        expect(strip115WatermarkNoise("START.657.UHD")).toBe("START.657.UHD");
        expect(extract115BadgeMeta([{ name: "START.657.UHD.mp4" }]).tags).toEqual(["4K"]);
    });

    it("supports compact 4-digit date prefixes, whitelisted attached suffixes, and compact C/UC badges without weakening boundaries", () => {
        expect(matches115FileName("0628eyan090FHD.mp4", "EYAN-090")).toBe(true);
        expect(matches115FileName("0628eyan090FHD_1.mp4", "EYAN-090")).toBe(true);
        expect(matches115FileName("PPPD510c.mp4", "PPPD-510")).toBe(true);
        expect(matches115FileName("PPPD510c_1.mp4", "PPPD-510")).toBe(true);
        expect(matches115FileName("SSIS402UC.mp4", "SSIS-402")).toBe(true);

        expect(extract115BadgeMeta([{ name: "PPPD510c.mp4" }])).toEqual({ tags: ["C"], visibleTags: ["C"], hasHardSubtitle: true });
        expect(extract115BadgeMeta([{ name: "PPPD510c_1.mp4" }])).toEqual({ tags: ["C"], visibleTags: ["C"], hasHardSubtitle: true });
        expect(extract115BadgeMeta([{ name: "SSIS402UC.mp4" }])).toEqual({ tags: ["C", "破解"], visibleTags: ["C", "破解"], hasHardSubtitle: true });
        expect(extract115BadgeMeta([{ name: "ABC-123C4.mp4" }]).tags).toEqual([]);
        expect(extract115BadgeMeta([{ name: "C-123-CD1.mp4" }]).tags).toEqual([]);
        expect(extract115BadgeMeta([{ name: "0628eyan090FHD.mp4" }]).tags).toEqual([]);
        expect(extract115BadgeMeta([{ name: "MUSIC.mp4" }]).tags).toEqual([]);

        expect(matches115FileName("START-657C4.mp4", "START-657")).toBe(false);
        expect(matches115FileName("12345EYAN090.mp4", "EYAN-090")).toBe(false);
        expect(matches115FileName("START-657X.mp4", "START-657")).toBe(false);
        expect(matches115FileName("XSTART-657.mp4", "START-657")).toBe(false);
        expect(matches115FileName("START-0657.mp4", "START-657")).toBe(false);
        expect(matches115FileName("START-6570.mp4", "START-657")).toBe(false);
        expect(matches115FileName("START-657_START-651.mp4", "START-657")).toBe(false);
        expect(matches115FileName("START-657 ABC123.mp4", "START-657")).toBe(false);
        expect(matches115FileName("ABC-123.zh.ass", "ABC-123")).toBe(true);
    });

    it("preserves .cn subtitle language suffix and trailing non-domain pseudo-TLD tokens", () => {
        expect(strip115WatermarkNoise("ABC-123.cn")).toBe("ABC-123.cn");
        expect(matches115FileName("ABC-123.cn.ass", "ABC-123")).toBe(true);
        expect(matches115FileName("ABC-123.cn.srt", "ABC-123")).toBe(true);
        expect(matches115FileName("4k688.com@ABC-123.cn.ass", "ABC-123")).toBe(true);
        expect(matches115FileName("START-657.tv.mp4", "START-657")).toBe(true);
        expect(matches115FileName("START-657.pro.mp4", "START-657")).toBe(true);
    });

    it("rejects dual compact-with-numeric-prefix or multi-prefix @ identities", () => {
        expect(matches115FileName("259LUXU1234@300MIUM-5678.mp4", "MIUM-5678")).toBe(false);
        expect(matches115FileName("T28123@DEF-456.mp4", "DEF-456")).toBe(false);
        expect(matches115FileName("START657C@START-651.mp4", "START-651")).toBe(false);
        expect(matches115FileName("第一會所新片@ABC123@DEF-456.mp4", "DEF-456")).toBe(false);
    });

    it("guards .cn/.tv suffixes with trailing tags, .cn promo domains, and multi-@ numeric-prefix compact conflicts", () => {
        expect(matches115FileName("ABC-123.cn [中字].ass", "ABC-123")).toBe(true);
        expect(matches115FileName("START-657.tv [1080p].mp4", "START-657")).toBe(true);
        expect(matches115FileName("START657.tv [1080p].mp4", "START-657")).toBe(true);
        expect(matches115FileName("4k688.com_FAYS-019.mp4", "FAYS-019")).toBe(true);
        expect(matches115FileName("hhd800.com_jur-941.mp4", "JUR-941")).toBe(true);
        expect(matches115FileName("www.4k.cn-FAYS-019.mp4", "FAYS-019")).toBe(true);
        expect(matches115FileName("[4k688.cn]FAYS-019.mp4", "FAYS-019")).toBe(true);
        expect(matches115FileName("4k.cn@FAYS-019.mp4", "FAYS-019")).toBe(true);
        expect(matches115FileName("4K60@FAYS-019.mp4", "FAYS-019")).toBe(true);
        expect(matches115FileName("H265@FAYS-019.mp4", "FAYS-019")).toBe(true);
        expect(extract115BadgeMeta([{ name: "4k.cn@FAYS-019.mp4" }]).tags).toEqual([]);
        expect(extract115BadgeMeta([{ name: "[4k688.cn]FAYS-019.mp4" }]).tags).toEqual([]);
        expect(extract115BadgeMeta([{ name: "www.4k.cn-FAYS-019.mp4" }]).tags).toEqual([]);
        expect(extract115BadgeMeta([{ name: "4k688.cn@FAYS-019-4K.mp4" }]).tags).toEqual(["4K"]);
        expect(matches115FileName("ABC123@DEF456.mp4", "DEF-456")).toBe(false);
        expect(matches115FileName("ABC123@DEF456.mp4", "ABC-123")).toBe(false);
        expect(matches115FileName("START-657.tv_DEF-456.mp4", "DEF-456")).toBe(false);
        expect(matches115FileName("第一會所新片@259LUXU1234@300MIUM-5678.mp4", "MIUM-5678")).toBe(false);
    });

    it("identifies promo video names and unnamed main feature candidates for folder fallback", () => {
        expect(is115PromoVideoName("18+游戏大全.mp4")).toBe(true);
        expect(is115PromoVideoName("最新地址_福利宣传.mp4")).toBe(true);
        expect(is115PromoVideoName("正片.mp4")).toBe(false);

        expect(is115UnnamedMainFeatureCandidate({ name: "正片.mp4", size: 200 * 1024 * 1024, isFolder: false }, "ABC-123")).toBe(true);
        expect(is115UnnamedMainFeatureCandidate({ name: "4k688.com@1080p.mp4", size: 200 * 1024 * 1024, isFolder: false }, "ABC-123")).toBe(true);
        expect(is115UnnamedMainFeatureCandidate({ name: "正片.mp4", size: 180 * 1024 * 1024, isFolder: false }, "ABC-123")).toBe(true);
        expect(is115UnnamedMainFeatureCandidate({ name: "正片.mp4", size: 180 * 1024 * 1024 - 1, isFolder: false }, "ABC-123")).toBe(false);
        expect(is115UnnamedMainFeatureCandidate({ name: "18+游戏大全.mp4", size: 500 * 1024 * 1024, isFolder: false }, "ABC-123")).toBe(false);
        expect(is115UnnamedMainFeatureCandidate({ name: "DEF-456.mp4", size: 2 * 1024 ** 3, isFolder: false }, "ABC-123")).toBe(false);
        expect(is115UnnamedMainFeatureCandidate({ name: "正片", size: 2 * 1024 ** 3, isFolder: true }, "ABC-123")).toBe(false);
        expect(is115UnnamedMainFeatureCandidate({ name: "正片.srt", size: 2 * 1024 ** 3, isFolder: false }, "ABC-123")).toBe(false);
    });
});

describe("115 shared matching", () => {
    it("searches variants in order, continues past trailers/small files, and stops early on main feature", async () => {
        const { service, offline } = setup(async (_id, keyword) => {
            if (keyword === "MIVR-1234") return page([file("MIVR-1234-trailer.mp4", "t", { size: 50 * 1024 * 1024 })]);
            if (keyword === "MIVR1234") return page([file("MIVR01234-5.mp4", "f", { size: 2 * 1024 ** 3 }), file("MIVR-1235.mp4", "wrong")]);
            return page([file("1234-other.mp4", "tail")]);
        });
        const result = await service.matchMovie({ carNum: "MIVR-1234" });
        expect(result.complete).toBe(true);
        expect(result.matches.map(item => item.fileId)).toEqual(["f", "t"]);
        expect(result.matches.map(item => item.lowPriorityReason)).toEqual(["", "疑似预告"]);
        // Stopped early after MIVR1234 hit a non-low-priority feature, without querying "1234".
        expect(offline.searchFilePage.mock.calls.map(call => call[1])).toEqual(["MIVR-1234", "MIVR1234"]);
        expect(result.matches[0].accountId).toBe("1");
    });

    it("falls through all variants up to >=6-digit numeric tail when only small (< 180 MB) or trailer files exist", async () => {
        const { service, offline } = setup(async (_id, keyword) => {
            if (keyword === "MIVR-123456") return page([file("MIVR-123456.mp4", "small", { size: 179 * 1024 * 1024 })]);
            if (keyword === "MIVR123456") return page([]);
            return page([file("MIVR-123456.mp4", "main", { size: 180 * 1024 * 1024 })]);
        });
        const result = await service.matchMovie({ carNum: "MIVR-123456" });
        expect(offline.searchFilePage.mock.calls.map(call => call[1])).toEqual(["MIVR-123456", "MIVR123456", "123456"]);
        expect(result.matches.map(item => [item.fileId, item.lowPriorityReason])).toEqual([
            ["main", ""],
            ["small", "小体积"],
        ]);
    });

    it("caps one pass per keyword at 2 pages and resumes from the cursor with existing matches", async () => {
        const { service, offline } = setup(async (_id, _keyword, options) => page([file("ABC123.mp4", String(options.offset), { size: 1024 ** 3 })], options.offset < 200, options.offset + 100));
        const first = await service.matchMovie({ carNum: "ABC-123" });
        expect(first.complete).toBe(false);
        expect(first.matches).toHaveLength(2);
        expect(first.continuation.offset).toBe(200);
        expect(offline.searchFilePage).toHaveBeenCalledTimes(2);
        const next = await service.matchMovie({ carNum: "ABC-123" }, { continuation: first.continuation });
        expect(next.complete).toBe(true);
        expect(next.matches).toHaveLength(3);
        expect(next.continuation).toBeNull();
    });

    it("reuses read-only accountId for 180s across distinct movies with 1 cold-start lookup and bypasses on force or TTL expiry", async () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date("2026-12-07T00:00:00Z"));
            const { service, offline } = setup(async (_id, kw) => page([file(`${kw}.mp4`, kw, { size: 1024 ** 3 })]));
            const first = await service.matchMovie({ carNum: "ABC-123" });
            first.matches[0].name = "changed by caller";
            expect((await service.matchMovie({ carNum: "ABC-123" })).matches[0].name).toBe("ABC-123.mp4");
            expect(offline.getAccountIdentity).toHaveBeenCalledTimes(1);
            expect(offline.searchFilePage).toHaveBeenCalledTimes(1);

            await service.matchMovie({ carNum: "DEF-456" });
            expect(offline.getAccountIdentity).toHaveBeenCalledTimes(1);
            expect(offline.searchFilePage).toHaveBeenCalledTimes(2);

            offline.getAccountIdentity.mockResolvedValue({ accountId: "2" });
            await service.matchMovie({ carNum: "ABC-123" }, { force: true });
            expect(offline.getAccountIdentity).toHaveBeenCalledTimes(2);
            expect(offline.searchFilePage).toHaveBeenCalledTimes(3);

            vi.advanceTimersByTime(179_000);
            await service.matchMovie({ carNum: "GHI-789" });
            expect(offline.getAccountIdentity).toHaveBeenCalledTimes(2);

            offline.getAccountIdentity.mockResolvedValue({ accountId: "3" });
            vi.advanceTimersByTime(1_000);
            await service.matchMovie({ carNum: "ABC-123" });
            expect(offline.getAccountIdentity).toHaveBeenCalledTimes(3);
            expect(offline.searchFilePage).toHaveBeenCalledTimes(5);
        } finally {
            vi.useRealTimers();
        }
    });

    it("rejects a changed account before publishing or continuing results", async () => {
        let now = 1_000;
        const offline = {
            getAccountIdentity: vi.fn()
                .mockResolvedValueOnce({ accountId: "1" })
                .mockResolvedValueOnce({ accountId: "2" })
                .mockResolvedValue({ accountId: "1" }),
            searchFilePage: vi.fn(async () => {
                now += 5_000;
                return page([file("ABC-123.mp4")]);
            }),
        };
        const service = new OneOneFiveMatchService(offline, { clock: () => now, accountTtlMs: 1_000 });
        await expect(service.matchMovie({ carNum: "ABC-123" })).rejects.toThrow("账号已切换");
        expect(service.cache.size).toBe(0);
        await expect(service.matchMovie({ carNum: "ABC-123" }, { continuation: { accountId: "other", carNum: "ABC-123", stage: 0, offset: 100, matches: [] } })).rejects.toThrow("账号或影片已变化");
    });

    it("rejects nonadvancing and duplicate pages", async () => {
        const stalled = setup(async () => page([file("ABC-123.mp4")], true, 0));
        await expect(stalled.service.matchMovie({ carNum: "ABC-123" })).rejects.toThrow("分页未推进");
        const repeated = setup(async (_id, _keyword, options) => page([file("ABC-123.mp4")], true, options.offset + 100));
        await expect(repeated.service.matchMovie({ carNum: "ABC-123" })).rejects.toThrow("重复分页");
    });

    it("resolves 3 play modes, downgrades mobile potplayer, and builds fallback on PotPlayer failure", async () => {
        const offline = {
            getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
            getPlayUrl: vi.fn((_id, match, mode) => mode === "115master" ? `https://115.com/web/lixian/master/video/?pick_code=${match.videoId}` : `https://115vod.com/?pickcode=${match.videoId}&share_id=0`),
            getDirectUrl: vi.fn(async () => "https://cdn.115.com/stream.mp4?t=1"),
        };
        const service = new OneOneFiveMatchService(offline);
        const match = { fileId: "1", videoId: "pc123", folderId: "10", name: 'ABC-123 "cut"\n.mp4' };

        expect(service.resolvePlayHref(match, { mode: "official", mobile: false })).toBe("https://115vod.com/?pickcode=pc123&share_id=0");
        expect(service.resolvePlayHref(match, { mode: "115master", mobile: false })).toBe("https://115.com/web/lixian/master/video/?pick_code=pc123");
        expect(service.resolvePlayHref(match, { mode: "potplayer", mobile: false })).toBeNull();
        expect(service.resolvePlayHref(match, { mode: "potplayer", mobile: true })).toBe("https://115vod.com/?pickcode=pc123&share_id=0");

        const clipboard = { writeRaw: vi.fn(async () => true) };
        const pot = await service.resolvePlayAction(match, { mode: "potplayer", mobile: false, clipboard, userAgent: 'Mozilla/5.0 115Browser/1.0 "bad"' });
        expect(pot.ok).toBe(true);
        expect(pot.launchHref).toBe("potplayer:///clipboard");
        expect(clipboard.writeRaw).toHaveBeenCalledOnce();
        const cmd = clipboard.writeRaw.mock.calls[0][0];
        expect(cmd).toContain("potplayer://https://cdn.115.com/stream.mp4?t=1");
        expect(cmd).not.toContain("115Browser");
        expect(cmd).toContain('/title="ABC-123 cut .mp4"');

        offline.getDirectUrl.mockRejectedValueOnce(new Error("proapi changed"));
        const failed = await service.resolvePlayAction(match, { mode: "potplayer", mobile: false, clipboard });
        expect(failed.ok).toBe(false);
        expect(failed.kind).toBe("fallback");
        expect(failed.fallbackHref).toBe("https://115vod.com/?pickcode=pc123&share_id=0");

        clipboard.writeRaw.mockResolvedValueOnce(false);
        const copyFailed = await service.resolvePlayAction(match, { mode: "potplayer", mobile: false, clipboard });
        expect(copyFailed.ok).toBe(false);
        expect(copyFailed.kind).toBe("fallback");
        expect(copyFailed.fallbackHref).toBe("https://115vod.com/?pickcode=pc123&share_id=0");

        offline.getDirectUrl.mockResolvedValueOnce("javascript:alert(1)");
        const unsafeUrl = await service.resolvePlayAction(match, { mode: "potplayer", mobile: false, clipboard });
        expect(unsafeUrl.ok).toBe(false);
        expect(unsafeUrl.kind).toBe("fallback");
    });

    it("resolves folder paths with 4-concurrency and caches per folder", async () => {
        let active = 0, maxActive = 0;
        const offline = {
            getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
            listDirectory: vi.fn(async (_id, cid) => {
                active++;
                maxActive = Math.max(maxActive, active);
                await new Promise(resolve => setTimeout(resolve, 10));
                active--;
                return { items: [], hasMore: false, nextOffset: 0, total: 0, path: `/目录/${cid}`, breadcrumbs: [] };
            }),
        };
        const service = new OneOneFiveMatchService(offline);
        const paths = await service.resolveFolderPaths(["0", "11", "12", "13", "14", "15", "11"]);
        expect(maxActive).toBeLessThanOrEqual(4);
        expect(paths).toEqual({ "0": "/", "11": "/目录/11", "12": "/目录/12", "13": "/目录/13", "14": "/目录/14", "15": "/目录/15" });
        expect(offline.listDirectory).toHaveBeenCalledTimes(5);
        await service.resolveFolderPaths(["11", "12"]);
        expect(offline.listDirectory).toHaveBeenCalledTimes(5);
    });

    it("enforces live account verification on rename/delete and syncs sibling assets", async () => {
        const offline = {
            getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
            searchFilePage: vi.fn(async () => page([file("old-123-raw.mp4", "v1", { size: 1024 ** 3 })])),
            listDirectory: vi.fn(async () => ({
                items: [
                    { fileId: "v1", name: "old-123-raw.mp4", isFolder: false },
                    { fileId: "s1", name: "old-123-raw.chs.srt", isFolder: false },
                    { fileId: "c1", name: "old-123-raw.jpg", isFolder: false },
                    { fileId: "keep", name: "other.srt", isFolder: false },
                ],
                hasMore: false,
            })),
            renameFile: vi.fn(async () => ({ success: true })),
            deleteFiles: vi.fn(async () => ({ success: true, deleted: 3, batches: 1 })),
        };
        const service = new OneOneFiveMatchService(offline);
        await service.matchMovie({ carNum: "OLD-123" });
        const target = { fileId: "v1", folderId: "folder", accountId: "1", name: "old-123-raw.mp4" };

        const renamed = await service.renameMatchWithSiblings(target, "OLD-123.mp4");
        expect(offline.getAccountIdentity).toHaveBeenCalledTimes(2); // 1 from initial match + 1 live check before rename
        expect(offline.renameFile).toHaveBeenCalledTimes(3);
        expect(offline.renameFile).toHaveBeenNthCalledWith(1, "one115", "v1", "OLD-123.mp4", expect.objectContaining({ expectedAccountId: "1", skipAccountCheck: true }));
        expect(offline.renameFile).toHaveBeenNthCalledWith(2, "one115", "s1", "OLD-123.chs.srt", expect.objectContaining({ expectedAccountId: "1", skipAccountCheck: true }));
        expect(offline.renameFile).toHaveBeenNthCalledWith(3, "one115", "c1", "OLD-123.jpg", expect.objectContaining({ expectedAccountId: "1", skipAccountCheck: true }));
        expect(renamed.renamedSiblings).toHaveLength(2);
        expect((await service.matchMovie({ carNum: "OLD-123" })).matches[0].name).toBe("OLD-123.mp4");

        const deleted = await service.deleteMatchWithSiblings({ ...target, name: "OLD-123.mp4" }, { deleteSiblings: true, siblingIds: ["s1", "c1"] });
        expect(offline.deleteFiles).toHaveBeenCalledWith("one115", ["v1", "s1", "c1"], expect.objectContaining({ expectedAccountId: "1" }));
        expect(deleted.deletedSiblingsCount).toBe(2);
        expect((await service.matchMovie({ carNum: "OLD-123" })).matches).toHaveLength(0);

        // Write ops never trust 15s cached accountId and keep zero L2 persistence
        offline.getAccountIdentity.mockResolvedValueOnce({ accountId: "2" });
        await expect(service.renameMatchWithSiblings({ ...target, name: "OLD-123.mp4" }, "OLD-123-NEW.mp4")).rejects.toThrow("账号已切换");
        expect(offline.renameFile).toHaveBeenCalledTimes(3);

        offline.getAccountIdentity.mockResolvedValueOnce({ accountId: "2" });
        await expect(service.deleteMatchWithSiblings({ ...target, name: "OLD-123.mp4" }, { deleteSiblings: true })).rejects.toThrow("账号已切换");
        expect(offline.deleteFiles).toHaveBeenCalledTimes(1);
    });

    it("never writes login-bound 115 match cache or mutations to IndexedDB or localStorage and stores only whitelisted summaries in sessionStore", async () => {
        const openSpy = vi.fn(() => { throw new Error("unexpected indexedDB access"); });
        const localGetSpy = vi.fn(() => { throw new Error("unexpected localStorage access"); });
        const localSetSpy = vi.fn(() => { throw new Error("unexpected localStorage access"); });
        vi.stubGlobal("indexedDB", { open: openSpy });
        vi.stubGlobal("localStorage", { getItem: localGetSpy, setItem: localSetSpy, removeItem: localSetSpy });
        let savedRaw = null;
        const sessionStore = {
            origin: "https://javdb.com",
            read: vi.fn(() => savedRaw),
            write: vi.fn((val) => { savedRaw = val; }),
            remove: vi.fn(() => { savedRaw = null; }),
        };
        try {
            const offline = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
                searchFilePage: vi.fn(async () => page([
                    file("ABC-123-C-4K.mp4", "secret-file-id", {
                        videoId: "secret-video-id",
                        pickCode: "secret-pick-code",
                        folderId: "secret-folder-id",
                        size: 1024 ** 3,
                        path: "/secret/path/ABC-123-C-4K.mp4",
                        directUrl: "https://cdn.115.com/secret-token",
                    }),
                ])),
            };
            const service = new OneOneFiveMatchService(offline, { sessionStore });
            await service.matchMovie({ carNum: "ABC-123" });
            expect(openSpy).not.toHaveBeenCalled();
            expect(localGetSpy).not.toHaveBeenCalled();
            expect(localSetSpy).not.toHaveBeenCalled();
            expect(service.cache.size).toBe(1);
            expect(savedRaw).toBeTypeOf("string");
            for (const forbidden of ["secret-file-id", "secret-video-id", "secret-pick-code", "secret-folder-id", "ABC-123-C-4K.mp4", "/secret/path", "secret-token", "fileId", "videoId", "pickCode", "folderId"]) {
                expect(savedRaw).not.toContain(forbidden);
            }
            const parsed = JSON.parse(savedRaw);
            expect(Object.keys(parsed.accounts["1"]["ABC-123"]).sort()).toEqual([
                "complete", "count", "exp", "hasExtSub", "hasHardSub", "mode", "status", "tags",
            ]);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it("preserves disc suffixes while accepting compact padded aliases", () => {
        expect(matches115FileName("mdvr00317-3.mp4", "MDVR-317")).toBe(true);
        expect(matches115FileName("START-0657.mp4", "START-657")).toBe(false);
        expect(matches115FileName("MIVR00345-5 ABC-123.mp4", "MIVR-345")).toBe(false);
        expect(preview115Rename("mdvr00317-3-4K-C.mp4", "MDVR-317")).toBe("MDVR-317-C-4K-cd3.mp4");
    });

    it("renders the rename template with safe filename characters and the original extension", () => {
        const name = "mdvr00317-3-4K-C.mp4";
        expect(preview115Rename(name, "mdvr-317", { template: "${code}${suffix}" })).toBe(preview115Rename(name, "mdvr-317"));
        expect(preview115Rename(name, "mdvr-317", {
            template: "${code} - ${title} [${actors}]${suffix}", title: 'A/B:C*D?E"F<G>H|I\\J', actors: "A/B",
        })).toBe("MDVR-317 - A B C D E F G H I J [A、B]-C-4K-cd3.mp4");
        expect(preview115Rename(name, "mdvr-317", { template: "${title}" })).toBe("MDVR-317-C-4K-cd3.mp4");
    });

    it("trips a 10-minute auth circuit breaker on AUTH_REQUIRED and lifts on successful forced rematch", async () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date("2026-12-07T00:00:00Z"));
            const offline = {
                getAccountIdentity: vi.fn()
                    .mockRejectedValueOnce(Object.assign(new Error("请先登录 115"), { code: "AUTH_REQUIRED" }))
                    .mockResolvedValue({ accountId: "1" }),
                searchFilePage: vi.fn(async () => page([file("DEF-456.mp4", "v2", { size: 1024 ** 3 })])),
            };
            const service = new OneOneFiveMatchService(offline);

            await expect(service.matchMovie({ carNum: "ABC-123" })).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
            expect(service.isAuthPaused()).toBe(true);
            expect(service.getAuthCircuitState()).toMatchObject({ paused: true, noticePending: true });
            service.dismissAuthNotice();
            expect(service.getAuthCircuitState().noticePending).toBe(false);

            // Non-forced auto queries pause without hitting 115 API during 10-minute cooldown
            await expect(service.matchMovie({ carNum: "DEF-456" })).rejects.toMatchObject({ authPaused: true });
            expect(offline.getAccountIdentity).toHaveBeenCalledTimes(1);
            expect(offline.searchFilePage).not.toHaveBeenCalled();

            // Forced rematch bypasses pause and resets circuit upon success
            const forced = await service.matchMovie({ carNum: "DEF-456" }, { force: true });
            expect(forced.matches).toHaveLength(1);
            expect(service.isAuthPaused()).toBe(false);

            // Auto-expires after 10 minutes as well
            offline.getAccountIdentity.mockRejectedValueOnce(Object.assign(new Error("expired"), { code: "LOGIN_REQUIRED" }));
            await expect(service.matchMovie({ carNum: "GHI-789" }, { force: true })).rejects.toMatchObject({ code: "LOGIN_REQUIRED" });
            expect(service.isAuthPaused()).toBe(true);
            vi.advanceTimersByTime(10 * 60_000);
            expect(service.isAuthPaused()).toBe(false);
        } finally {
            vi.useRealTimers();
        }
    });

    it("clears unmatched memory cache on 115 offline submission without touching unrelated cache or IDB", async () => {
        const openSpy = vi.fn(() => { throw new Error("unexpected indexedDB access"); });
        vi.stubGlobal("indexedDB", { open: openSpy });
        try {
            const { service, offline } = setup(async (_id, kw) => kw === "ABC-123" ? page([]) : page([file("DEF-456.mp4", "v2", { size: 1024 ** 3 })]));
            await service.matchMovie({ carNum: "ABC-123" });
            await service.matchMovie({ carNum: "DEF-456" });
            expect(service.cache.size).toBe(2);

            const cleared = service.invalidateMovies(["abc-123"], { unmatchedOnly: true });
            expect(cleared).toBe(1);
            expect(service.cache.has("1:all:ABC-123")).toBe(false);
            expect(service.cache.has("1:all:DEF-456")).toBe(true);

            // Calling invalidateMovies with unmatchedOnly: true leaves matched entries intact
            expect(service.invalidateMovies(["DEF-456"], { unmatchedOnly: true })).toBe(0);
            expect(service.cache.has("1:all:DEF-456")).toBe(true);

            offline.searchFilePage.mockResolvedValueOnce(page([file("ABC-123.mp4", "v1", { size: 1024 ** 3 })]));
            const refreshed = await service.matchMovie({ carNum: "ABC-123" });
            expect(refreshed.matches).toHaveLength(1);
            expect(openSpy).not.toHaveBeenCalled();
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it("prioritizes down-flagged cards, filters uploaded subtitle records by accountId, and detects active offline tasks", async () => {
        const offline = {
            getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
            listDirectory: vi.fn(async () => ({
                items: [
                    { fileId: "v1", name: "ABC-123.mp4", isFolder: false },
                    { fileId: "s1", name: "ABC-123.chs.srt", isFolder: false },
                ],
                hasMore: false,
            })),
        };
        const service = new OneOneFiveMatchService(offline);

        // 1. Prioritize car_list.down cards first stably
        const cards = [
            { carNum: "AAA-111", down: false },
            { carNum: "BBB-222", down: false },
            { carNum: "CCC-333", down: false },
            { carNum: "DDD-444", down: true },
        ];
        const sorted = service.prioritizeDownloadedCards(cards, {
            getCarNum: (c) => c.carNum,
            downloadedCarNums: new Set(["BBB-222"]),
            isDomDownloaded: (c) => c.down,
        });
        expect(sorted.map(c => c.carNum)).toEqual(["BBB-222", "DDD-444", "AAA-111", "CCC-333"]);

        // 2. Read jhs_subtitle_upload_v1_* filtered by accountId and state === "success"
        const subtitleUpload = {
            records: vi.fn(async ({ accountId }) => [
                { accountId, carNum: "ABC-123", state: "success" },
                { accountId, carNum: "DEF-456", state: "pending" },
                { accountId: "other", carNum: "GHI-789", state: "success" },
            ].filter(r => r.accountId === accountId)),
        };
        const uploadedSet = await service.readUploadedSubtitleCarNums(subtitleUpload, { accountId: "1" });
        expect([...uploadedSet]).toEqual(["ABC-123"]);

        // 3. Session external subtitle cache from findMatchSiblings
        const match = { fileId: "v1", folderId: "f1", accountId: "1", name: "ABC-123.mp4" };
        expect(service.hasSessionExternalSubtitle([match])).toBe(false);
        await service.findMatchSiblings(match);
        expect(service.hasSessionExternalSubtitle([match])).toBe(true);

        // 4. Read jhs_extension_offline_tasks_v1 active tasks (0:等待 / 1:下载中)
        const offlineTasks = {
            read: vi.fn(async () => ({
                one115: {
                    enabled: true,
                    items: [
                        { id: "1", name: "ZZZ-999.mp4", status: "等待" },
                        { id: "2", name: "YYY-888-C.mkv", status: 1 },
                        { id: "3", name: "DONE-111.mp4", status: "完成" },
                        { id: "4", name: "FAIL-222.mp4", status: -1 },
                    ],
                },
            })),
        };
        const tasksState = await offlineTasks.read();
        expect(service.hasActiveOfflineTask(tasksState, "ZZZ-999")).toBe(true);
        expect(service.hasActiveOfflineTask(tasksState, "YYY-888")).toBe(true);
        expect(service.hasActiveOfflineTask(tasksState, "DONE-111")).toBe(false);
        expect(service.hasActiveOfflineTask(tasksState, "FAIL-222")).toBe(false);
        expect(service.hasActiveOfflineTask({
            one115: {
                items: [
                    { id: "5", name: "WAIT-001", carNum: "wait-001", status: 0 },
                    { id: "6", name: "WAIT-002.mp4", status: "0" },
                    { id: "7", name: "DL-003.mp4", status: "下载中" },
                ],
            },
        }, "WAIT-001")).toBe(true);
        expect(service.hasActiveOfflineTask({ one115: { items: [{ id: "6", name: "WAIT-002.mp4", status: "0" }] } }, "WAIT-002")).toBe(true);
        expect(service.hasActiveOfflineTask({ one115: { items: [{ id: "7", name: "DL-003.mp4", status: "下载中" }] } }, "DL-003")).toBe(true);
    });

    it("clears both matched and unmatched entries on full invalidateMovies while keeping other movies intact", async () => {
        const { service } = setup(async (_id, kw) => page([file(`${kw}.mp4`, `id-${kw}`, { size: 1024 ** 3 })]));
        await service.matchMovie({ carNum: "AAA-111" });
        await service.matchMovie({ carNum: "BBB-222" });
        expect(service.cache.size).toBe(2);

        expect(service.invalidateMovies(["aaa-111"])).toBe(1);
        expect(service.cache.has("1:all:AAA-111")).toBe(false);
        expect(service.cache.has("1:all:BBB-222")).toBe(true);
    });

    it("deduplicates concurrent matchMovie identity lookups, isolates consumer abort, and keeps tripAuthCircuit idempotent", async () => {
        // 1. 4 concurrent matchMovie calls hitting AUTH_REQUIRED call getAccountIdentity once and keep noticePending off once dismissed
        let rejectAuth;
        const authOffline = {
            getAccountIdentity: vi.fn(() => new Promise((_resolve, reject) => { rejectAuth = reject; })),
            searchFilePage: vi.fn(),
        };
        const authService = new OneOneFiveMatchService(authOffline);
        const authCalls = ["AAA-101", "BBB-102", "CCC-103", "DDD-104"].map(carNum => authService.matchMovie({ carNum }));
        await vi.waitFor(() => expect(authOffline.getAccountIdentity).toHaveBeenCalledTimes(1));
        rejectAuth(Object.assign(new Error("need login"), { code: "AUTH_REQUIRED" }));
        const authResults = await Promise.allSettled(authCalls);
        expect(authResults.every(item => item.status === "rejected" && item.reason?.code === "AUTH_REQUIRED")).toBe(true);
        expect(authOffline.getAccountIdentity).toHaveBeenCalledTimes(1);
        expect(authService.getAuthCircuitState()).toMatchObject({ paused: true, noticePending: true });
        authService.dismissAuthNotice();
        expect(authService.getAuthCircuitState().noticePending).toBe(false);

        // Trailing non-forced tripAuthCircuit never re-arms noticePending; forced retry does re-arm noticePending
        authService.tripAuthCircuit();
        expect(authService.getAuthCircuitState().noticePending).toBe(false);
        authService.tripAuthCircuit({ force: true });
        expect(authService.getAuthCircuitState().noticePending).toBe(true);

        // 2. 4 concurrent matchMovie calls share 1 cold-start getAccountIdentity lookup, then 0 within 180s TTL
        let resolveIdentity;
        const okOffline = {
            getAccountIdentity: vi.fn(() => new Promise((resolve) => { resolveIdentity = resolve; })),
            searchFilePage: vi.fn(async (_id, kw) => page([file(`${kw}.mp4`, `id-${kw}`, { size: 1024 ** 3 })])),
        };
        const okService = new OneOneFiveMatchService(okOffline);
        const concurrentOk = Promise.all(["AAA-101", "BBB-102", "CCC-103", "DDD-104"].map(carNum => okService.matchMovie({ carNum })));
        await vi.waitFor(() => expect(okOffline.getAccountIdentity).toHaveBeenCalledTimes(1));
        resolveIdentity({ accountId: "1" });
        const okResults = await concurrentOk;
        expect(okResults).toHaveLength(4);
        expect(okOffline.getAccountIdentity).toHaveBeenCalledTimes(1);
        await okService.matchMovie({ carNum: "EEE-105" });
        expect(okOffline.getAccountIdentity).toHaveBeenCalledTimes(1);

        // 3. Disposing the first consumer scope aborts only that consumer, not shared peers; disposing all aborts underlying request
        const capturedSignals = [];
        let releaseShared;
        const abortOffline = {
            getAccountIdentity: vi.fn((_id, opts) => {
                capturedSignals.push(opts?.scope?.signal);
                return new Promise((resolve) => { releaseShared = resolve; });
            }),
            searchFilePage: vi.fn(async (_id, kw) => page([file(`${kw}.mp4`, `id-${kw}`, { size: 1024 ** 3 })])),
        };
        const abortService = new OneOneFiveMatchService(abortOffline);
        const s1 = new LifecycleScope("card-1");
        const s2 = new LifecycleScope("card-2");
        const p1 = abortService.matchMovie({ carNum: "FFF-101" }, { scope: s1 });
        const p2 = abortService.matchMovie({ carNum: "FFF-102" }, { scope: s2 });
        await vi.waitFor(() => expect(abortOffline.getAccountIdentity).toHaveBeenCalledTimes(1));
        s1.dispose();
        await expect(p1).rejects.toMatchObject({ code: "ABORTED" });
        expect(capturedSignals[0]?.aborted).toBe(false);
        releaseShared({ accountId: "1" });
        await expect(p2).resolves.toMatchObject({ complete: true });
        expect(abortOffline.getAccountIdentity).toHaveBeenCalledTimes(1);

        const s3 = new LifecycleScope("card-3");
        const p3 = abortService.matchMovie({ carNum: "FFF-103" }, { scope: s3, force: true });
        await vi.waitFor(() => expect(abortOffline.getAccountIdentity).toHaveBeenCalledTimes(2));
        s3.dispose();
        await expect(p3).rejects.toBeInstanceOf(Error);
        expect(capturedSignals[1]?.aborted).toBe(true);
    });

    it("propagates transient identity and search errors through matchMovie without tripping the 10-minute auth circuit", async () => {
        for (const err of [
            Object.assign(new Error("offline"), { code: "NETWORK_ERROR" }),
            Object.assign(new Error("timed out"), { code: "TIMEOUT" }),
            Object.assign(new Error("http 429"), { code: "RATE_LIMITED" }),
            Object.assign(new Error("HTTP 502"), { code: "NETWORK_ERROR", details: { status: 502 } }),
        ]) {
            const idFailService = new OneOneFiveMatchService({
                getAccountIdentity: vi.fn().mockRejectedValueOnce(err),
                searchFilePage: vi.fn(),
            });
            await expect(idFailService.matchMovie({ carNum: "TRN-101" })).rejects.toBe(err);
            expect(idFailService.isAuthPaused()).toBe(false);
            expect(idFailService.getAuthCircuitState()).toMatchObject({ paused: false, noticePending: false });

            const searchFailService = new OneOneFiveMatchService({
                getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
                searchFilePage: vi.fn().mockRejectedValueOnce(err),
            });
            await expect(searchFailService.matchMovie({ carNum: "TRN-102" })).rejects.toBe(err);
            expect(searchFailService.isAuthPaused()).toBe(false);
            expect(searchFailService.getAuthCircuitState()).toMatchObject({ paused: false, noticePending: false });
        }
    });

    it("caches same-page matched external subtitles in memory only and cleans them on invalidateMovies/clear", async () => {
        const openSpy = vi.fn(() => { throw new Error("unexpected indexedDB access"); });
        vi.stubGlobal("indexedDB", { open: openSpy });
        try {
            const { service } = setup(async (_id, keyword) => {
                if (keyword === "SUB-101") {
                    return {
                        items: [file("SUB-101.mp4", "v1", { folderId: "vid-dir", size: 1024 ** 3 })],
                        subtitles: [
                            { folderId: "sub-dir", fileId: "s1", name: "SUB-101.chs.srt", isSubtitle: true },
                            { folderId: "other-dir", fileId: "s2", name: "OTHER-999.srt", isSubtitle: true },
                        ],
                        hasMore: false,
                        nextOffset: 3,
                        scanned: 3,
                    };
                }
                return page([]);
            });

            const res = await service.matchMovie({ carNum: "SUB-101" });
            expect(res.matches).toHaveLength(1);
            expect(service.hasSessionExternalSubtitle(res.matches, "SUB-101")).toBe(true);
            expect(service.hasSessionExternalSubtitle([{ folderId: "sub-dir", accountId: "1" }])).toBe(true);
            expect(service.hasSessionExternalSubtitle([], "OTHER-999")).toBe(false);
            expect(openSpy).not.toHaveBeenCalled();

            service.invalidateMovies(["SUB-101"]);
            expect(service.hasSessionExternalSubtitle([], "SUB-101")).toBe(false);

            service.recordCarSubtitleState("1", "SUB-202", true);
            expect(service.hasSessionExternalSubtitle([], "SUB-202")).toBe(true);
            service.clear();
            expect(service.hasSessionExternalSubtitle([], "SUB-202")).toBe(false);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it("falls back to mediaType=video after 1 consecutive non-video miss page or 2 exhausted pages without a main feature", async () => {
        const crowded = setup(async (_id, keyword, opts) => {
            if (opts.mediaType === "video") {
                return {
                    items: [file("CROWD-101.mp4", "v-crowd", { size: 2 * 1024 ** 3 })],
                    subtitles: [],
                    hasMore: true,
                    nextOffset: 100,
                    scanned: 1,
                };
            }
            return {
                items: [],
                subtitles: [],
                hasMore: true,
                nextOffset: opts.offset + 100,
                scanned: 100,
            };
        });
        const crowdedResult = await crowded.service.matchMovie({ carNum: "CROWD-101" });
        expect(crowdedResult.complete).toBe(true);
        expect(crowdedResult.matches.map(item => item.fileId)).toEqual(["v-crowd"]);
        expect(crowded.offline.searchFilePage).toHaveBeenCalledTimes(2);
        expect(crowded.offline.searchFilePage.mock.calls[1][2]).toMatchObject({ offset: 0, mediaType: "video" });

        const exhausted = setup(async (_id, _keyword, opts) => {
            if (opts.mediaType === "video") {
                return {
                    items: [file("EXHAUST-202.mp4", "v-exhaust", { size: 2 * 1024 ** 3 })],
                    subtitles: [],
                    hasMore: false,
                    nextOffset: 1,
                    scanned: 1,
                };
            }
            return {
                items: [file("EXHAUST-202-trailer.mp4", `t-${opts.offset}`, { size: 50 * 1024 * 1024 })],
                subtitles: [],
                hasMore: true,
                nextOffset: opts.offset + 100,
                scanned: 100,
            };
        });
        const exhaustedResult = await exhausted.service.matchMovie({ carNum: "EXHAUST-202" });
        expect(exhaustedResult.complete).toBe(true);
        expect(exhaustedResult.matches[0].fileId).toBe("v-exhaust");
        expect(exhausted.offline.searchFilePage).toHaveBeenCalledTimes(3);
        expect(exhausted.offline.searchFilePage.mock.calls[2][2]).toMatchObject({ offset: 0, mediaType: "video" });
    });

    it("reports getKnownAuthState tri-state and deduplicates/recovers probeAccountStatus without tripping on transient errors", async () => {
        vi.useFakeTimers();
        try {
            let now = new Date("2026-12-08T00:00:00Z").getTime();
            let resolveId;
            const offline = {
                getAccountIdentity: vi.fn(() => new Promise(resolve => { resolveId = resolve; })),
            };
            const service = new OneOneFiveMatchService(offline, { clock: () => now });
            expect(service.getKnownAuthState()).toEqual({ status: "unknown", accountId: "" });

            const p1 = service.probeAccountStatus();
            const p2 = service.probeAccountStatus();
            await vi.waitFor(() => expect(offline.getAccountIdentity).toHaveBeenCalledTimes(1));
            resolveId({ accountId: "12345" });
            const [r1, r2] = await Promise.all([p1, p2]);
            expect(r1).toEqual({ status: "authenticated", authenticated: true, accountId: "12345" });
            expect(r2).toEqual({ status: "authenticated", authenticated: true, accountId: "12345" });
            expect(service.getKnownAuthState()).toEqual({ status: "authenticated", accountId: "12345", verifiedAt: now });

            const transient = Object.assign(new Error("network"), { code: "NETWORK_ERROR" });
            offline.getAccountIdentity.mockRejectedValueOnce(transient);
            await expect(service.probeAccountStatus({ force: true })).rejects.toBe(transient);
            expect(service.isAuthPaused()).toBe(false);
            expect(service.getKnownAuthState()).toEqual({ status: "authenticated", accountId: "12345", verifiedAt: now });

            offline.getAccountIdentity.mockRejectedValueOnce(Object.assign(new Error("expired"), { code: "AUTH_REQUIRED" }));
            await expect(service.probeAccountStatus({ force: true })).resolves.toEqual({ status: "unauthenticated", authenticated: false, accountId: "" });
            expect(service.isAuthPaused()).toBe(true);
            expect(service.getKnownAuthState()).toEqual({ status: "expired", accountId: "", pausedUntil: now + 10 * 60_000 });

            offline.getAccountIdentity.mockResolvedValueOnce({ accountId: "12345" });
            await expect(service.probeAccountStatus({ force: true })).resolves.toEqual({ status: "authenticated", authenticated: true, accountId: "12345" });
            expect(service.isAuthPaused()).toBe(false);
            expect(service.getKnownAuthState().status).toBe("authenticated");

            const fallbackService = new OneOneFiveMatchService({
                checkAccount: vi.fn()
                    .mockResolvedValueOnce({ authenticated: true, accountId: "99" })
                    .mockResolvedValueOnce({ authenticated: false, accountId: "" })
                    .mockRejectedValueOnce(Object.assign(new Error("timeout"), { code: "TIMEOUT" })),
            }, { clock: () => now });
            await expect(fallbackService.probeAccountStatus()).resolves.toEqual({ status: "authenticated", authenticated: true, accountId: "99" });
            await expect(fallbackService.probeAccountStatus({ force: true })).resolves.toEqual({ status: "unauthenticated", authenticated: false, accountId: "" });
            expect(fallbackService.isAuthPaused()).toBe(true);
            await expect(fallbackService.probeAccountStatus({ force: true })).rejects.toMatchObject({ code: "TIMEOUT" });
            now += 10 * 60_000;
            expect(fallbackService.getKnownAuthState()).toEqual({ status: "unknown", accountId: "" });
        } finally {
            vi.useRealTimers();
        }
    });

    it("enforces 1000-entry FIFO bound, accountId isolation, and unmatchedOnly invalidation on subtitle caches", () => {
        const service = new OneOneFiveMatchService({ getAccountIdentity: vi.fn() });
        for (let i = 1; i <= 1005; i++) {
            service.recordCarSubtitleState("1", `CAR-${String(i).padStart(4, "0")}`, true);
        }
        expect(service.movieSubtitleCache.size).toBe(1000);
        expect(service.hasSessionExternalSubtitle([], "CAR-0001")).toBe(false);
        expect(service.hasSessionExternalSubtitle([{ accountId: "1" }], "CAR-0006")).toBe(true);
        expect(service.hasSessionExternalSubtitle([{ accountId: "2", folderId: "f1" }], "CAR-0006")).toBe(false);

        service.recordFolderSubtitleState("1", "f1", true);
        expect(service.hasSessionExternalSubtitle([{ accountId: "1", folderId: "f1" }])).toBe(true);
        expect(service.hasSessionExternalSubtitle([{ accountId: "2", folderId: "f1" }])).toBe(false);

        service.cache.set("1:CAR-0006", { expires: Date.now() + 60_000, result: { matches: [{ fileId: "v1" }], complete: true, continuation: null } });
        service.cache.set("1:CAR-0007", { expires: Date.now() + 60_000, result: { matches: [], complete: true, continuation: null } });
        expect(service.invalidateMovies(["CAR-0006", "CAR-0007"], { unmatchedOnly: true })).toBe(1);
        expect(service.hasSessionExternalSubtitle([{ accountId: "1" }], "CAR-0006")).toBe(true);
        expect(service.hasSessionExternalSubtitle([{ accountId: "1" }], "CAR-0007")).toBe(false);
    });

    it("caps mediaType=video fallback at 1 page, stops early on main feature, and avoids redundant video calls on normal hits", async () => {
        const normal = setup(async () => ({
            items: [file("NORM-101.mp4", "v1", { size: 2 * 1024 ** 3 })],
            subtitles: [],
            hasMore: false,
            nextOffset: 1,
            scanned: 1,
        }));
        await normal.service.matchMovie({ carNum: "NORM-101" });
        expect(normal.offline.searchFilePage).toHaveBeenCalledTimes(1);
        expect(normal.offline.searchFilePage.mock.calls[0][2]?.mediaType).toBeUndefined();

        const alreadyMatched = setup(async (_id, _kw, opts) => {
            if (opts.offset === 0) {
                return {
                    items: [file("NORM-202.mp4", "v2", { size: 2 * 1024 ** 3 })],
                    subtitles: [],
                    hasMore: true,
                    nextOffset: 100,
                    scanned: 100,
                };
            }
            return { items: [], subtitles: [], hasMore: false, nextOffset: 200, scanned: 100 };
        });
        await alreadyMatched.service.matchMovie({ carNum: "NORM-202" });
        expect(alreadyMatched.offline.searchFilePage).toHaveBeenCalledTimes(2);
        expect(alreadyMatched.offline.searchFilePage.mock.calls.every(([, , o]) => o.mediaType === undefined)).toBe(true);

        const capped = setup(async (_id, _kw, opts) => {
            if (opts.mediaType === "video") {
                return {
                    items: [file("CAP-101.mp4", "v-cap", { size: 2 * 1024 ** 3 })],
                    subtitles: [],
                    hasMore: true,
                    nextOffset: opts.offset + 100,
                    scanned: 100,
                };
            }
            return { items: [], subtitles: [], hasMore: true, nextOffset: opts.offset + 100, scanned: 100 };
        });
        const cappedResult = await capped.service.matchMovie({ carNum: "CAP-101" });
        expect(cappedResult.complete).toBe(true);
        expect(cappedResult.matches.map(item => item.fileId)).toEqual(["v-cap"]);
        // 1 non-video miss page + 1 video fallback page
        expect(capped.offline.searchFilePage).toHaveBeenCalledTimes(2);

        const exhausted1 = setup(async (_id, _kw, opts) => {
            if (opts.mediaType === "video") {
                return { items: [], subtitles: [], hasMore: true, nextOffset: opts.offset + 100, scanned: 100 };
            }
            return { items: [], subtitles: [], hasMore: true, nextOffset: opts.offset + 100, scanned: 100 };
        });
        await exhausted1.service.matchMovie({ carNum: "CAP-202" });
        // 1 non-video miss page + 1 video fallback page for stage 0, then 1 non-video + 1 video for stage 1 ("CAP202")
        const videoCalls = exhausted1.offline.searchFilePage.mock.calls.filter(([, , o]) => o.mediaType === "video");
        expect(videoCalls).toHaveLength(2);
    });

    it("clears cached verification state when matchMovie trips the auth circuit so probeAccountStatus/getKnownAuthState do not report stale authenticated", async () => {
        let now = new Date("2026-12-08T00:00:00Z").getTime();
        const offline = {
            getAccountIdentity: vi.fn()
                .mockResolvedValueOnce({ accountId: "12345" })
                .mockRejectedValueOnce(Object.assign(new Error("expired"), { code: "AUTH_REQUIRED" })),
            searchFilePage: vi.fn()
                .mockRejectedValueOnce(Object.assign(new Error("expired"), { code: "AUTH_REQUIRED" })),
        };
        const service = new OneOneFiveMatchService(offline, { clock: () => now });

        await expect(service.probeAccountStatus()).resolves.toEqual({ status: "authenticated", authenticated: true, accountId: "12345" });
        now += 2_000;
        await expect(service.matchMovie({ carNum: "ABC-123" })).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
        expect(service.isAuthPaused()).toBe(true);

        // Within 15s TTL after matchMovie tripped auth circuit, probeAccountStatus() must NOT trust stale cache or reset the circuit
        await expect(service.probeAccountStatus()).resolves.toEqual({ status: "unauthenticated", authenticated: false, accountId: "" });
        expect(service.isAuthPaused()).toBe(true);

        // After 10-minute cooldown expires, getKnownAuthState() must return unknown rather than authenticated
        now += 10 * 60_000;
        expect(service.getKnownAuthState()).toEqual({ status: "unknown", accountId: "" });
    });

    it("ignores stale in-flight accountPending responses across tripAuthCircuit and recovery", async () => {
        let now = new Date("2026-12-08T00:00:00Z").getTime();
        const deferred = [];
        const offline = {
            getAccountIdentity: vi.fn(() => new Promise((resolve, reject) => {
                deferred.push({ resolve, reject });
            })),
        };
        const service = new OneOneFiveMatchService(offline, { clock: () => now });

        // 1. Stale probe starts before tripAuthCircuit; a post-trip probe must NOT join it
        const staleProbe = service.probeAccountStatus();
        await vi.waitFor(() => expect(offline.getAccountIdentity).toHaveBeenCalledTimes(1));
        service.tripAuthCircuit();
        expect(service.isAuthPaused()).toBe(true);

        const freshProbe = service.probeAccountStatus();
        await vi.waitFor(() => expect(offline.getAccountIdentity).toHaveBeenCalledTimes(2));

        // Even if the stale pre-trip identity lookup resolves with an accountId, it must not restore auth or lift the breaker
        deferred[0].resolve({ accountId: "12345" });
        await expect(staleProbe).resolves.toEqual({ status: "unauthenticated", authenticated: false, accountId: "" });
        expect(service.isAuthPaused()).toBe(true);
        expect(service.getKnownAuthState()).toEqual({ status: "expired", accountId: "", pausedUntil: now + 10 * 60_000 });

        // Fresh post-trip probe succeeds (user re-logged in) and lifts the breaker
        deferred[1].resolve({ accountId: "12345" });
        await expect(freshProbe).resolves.toEqual({ status: "authenticated", authenticated: true, accountId: "12345" });
        expect(service.isAuthPaused()).toBe(false);
        expect(service.getKnownAuthState()).toEqual({ status: "authenticated", accountId: "12345", verifiedAt: now });

        // 2. A stale pre-recovery probe rejecting with AUTH_REQUIRED later must NOT re-trip the newly recovered auth state
        const oldBeforeTrip = service.probeAccountStatus({ force: true });
        await vi.waitFor(() => expect(offline.getAccountIdentity).toHaveBeenCalledTimes(3));
        service.tripAuthCircuit();
        const recovered = service.probeAccountStatus({ force: true });
        await vi.waitFor(() => expect(offline.getAccountIdentity).toHaveBeenCalledTimes(4));
        deferred[3].resolve({ accountId: "12345" });
        await expect(recovered).resolves.toEqual({ status: "authenticated", authenticated: true, accountId: "12345" });

        deferred[2].reject(Object.assign(new Error("late expired"), { code: "AUTH_REQUIRED" }));
        await expect(oldBeforeTrip).resolves.toEqual({ status: "unauthenticated", authenticated: false, accountId: "" });
        expect(service.isAuthPaused()).toBe(false);
        expect(service.getKnownAuthState()).toEqual({ status: "authenticated", accountId: "12345", verifiedAt: now });
    });

    it("ignores stale in-flight accountVerifyPending and search completions across tripAuthCircuit without polluting state or cache", async () => {
        let now = new Date("2026-12-08T00:00:00Z").getTime();
        const idQueue = [];
        let resolveSearch;
        const offline = {
            getAccountIdentity: vi.fn(() => new Promise((resolve, reject) => {
                idQueue.push({ resolve, reject });
            })),
            searchFilePage: vi.fn(() => new Promise((resolve) => {
                resolveSearch = resolve;
            })),
        };
        const service = new OneOneFiveMatchService(offline, { clock: () => now });

        // 1. M1 completes initial identity lookup (refreshed=true) and search across TTL expiry, then blocks on verifyRefreshedAccount (accountVerifyPending)
        const m1 = service.matchMovie({ carNum: "RACE-101" });
        await vi.waitFor(() => expect(offline.getAccountIdentity).toHaveBeenCalledTimes(1));
        idQueue[0].resolve({ accountId: "1" });
        await vi.waitFor(() => expect(offline.searchFilePage).toHaveBeenCalledTimes(1));
        now += 180_000;
        resolveSearch(page([file("RACE-101.mp4", "v1", { size: 1024 ** 3 })]));
        await vi.waitFor(() => expect(offline.getAccountIdentity).toHaveBeenCalledTimes(2));

        // Trip auth circuit while M1's verifyRefreshedAccount is in flight, then recover with account "2"
        service.tripAuthCircuit();
        now += 1_000;
        const recover = service.probeAccountStatus();
        await vi.waitFor(() => expect(offline.getAccountIdentity).toHaveBeenCalledTimes(3));
        idQueue[2].resolve({ accountId: "2" });
        await expect(recover).resolves.toEqual({ status: "authenticated", authenticated: true, accountId: "2" });

        // Late resolution of M1's stale accountVerifyPending (even with a different accountId) must NOT clear/overwrite account "2",
        // must NOT re-trip circuit, and must NOT write RACE-101 into cache
        now += 2_000;
        idQueue[1].resolve({ accountId: "9" });
        await expect(m1).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
        expect(service.isAuthPaused()).toBe(false);
        expect(service.getKnownAuthState()).toEqual({ status: "authenticated", accountId: "2", verifiedAt: now - 2_000 });
        expect(service.cache.size).toBe(0);

        // 2. M2 starts within 15s TTL (refreshed=false) and blocks on searchFilePage; tripAuthCircuit occurs before search resolves
        const m2 = service.matchMovie({ carNum: "RACE-201" });
        await vi.waitFor(() => expect(offline.searchFilePage).toHaveBeenCalledTimes(2));
        service.tripAuthCircuit();
        resolveSearch(page([file("RACE-201.mp4", "v2", { size: 1024 ** 3 })]));
        await expect(m2).resolves.toMatchObject({ complete: true });
        expect(service.isAuthPaused()).toBe(true);
        expect(service.getKnownAuthState().status).toBe("expired");
        expect(service.cache.size).toBe(0);
    });

    it("keeps authEpoch isolation intact across clear(), invalidateMovies(), and resetAuthCircuit() with no dangling state", async () => {
        let now = new Date("2026-12-08T00:00:00Z").getTime();
        const idQueue = [];
        const offline = {
            getAccountIdentity: vi.fn(() => new Promise((resolve, reject) => {
                idQueue.push({ resolve, reject });
            })),
            searchFilePage: vi.fn(async (_id, kw) => page([file(`${kw}.mp4`, `id-${kw}`, { size: 1024 ** 3 })])),
        };
        const service = new OneOneFiveMatchService(offline, { clock: () => now });

        // Start a pre-trip probe, then trip circuit and invoke resetAuthCircuit/clear/invalidateMovies before stale probe settles
        const staleProbe = service.probeAccountStatus();
        await vi.waitFor(() => expect(offline.getAccountIdentity).toHaveBeenCalledTimes(1));
        service.tripAuthCircuit();
        service.resetAuthCircuit();
        service.clear();
        expect(service.invalidateMovies(["ABC-123"])).toBe(0);
        expect(service.isAuthPaused()).toBe(false);
        expect(service.getKnownAuthState()).toEqual({ status: "unknown", accountId: "" });

        // Stale pre-trip probe resolving after resetAuthCircuit/clear must STILL be rejected by authEpoch
        idQueue[0].resolve({ accountId: "999" });
        await expect(staleProbe).resolves.toEqual({ status: "unauthenticated", authenticated: false, accountId: "" });
        expect(service.getKnownAuthState()).toEqual({ status: "unknown", accountId: "" });

        // Subsequent fresh probe + matchMovie + invalidateMovies + clear behave cleanly
        const freshProbe = service.probeAccountStatus();
        await vi.waitFor(() => expect(offline.getAccountIdentity).toHaveBeenCalledTimes(2));
        idQueue[1].resolve({ accountId: "999" });
        await expect(freshProbe).resolves.toEqual({ status: "authenticated", authenticated: true, accountId: "999" });

        await service.matchMovie({ carNum: "ABC-123" });
        await service.matchMovie({ carNum: "DEF-456" });
        expect(service.cache.size).toBe(2);
        expect(service.invalidateMovies(["ABC-123"])).toBe(1);
        expect(service.cache.has("999:all:ABC-123")).toBe(false);
        expect(service.cache.has("999:all:DEF-456")).toBe(true);
        expect(service.getKnownAuthState()).toEqual({ status: "authenticated", accountId: "999", verifiedAt: now });

        service.clear();
        expect(service.cache.size).toBe(0);
        expect(service.getKnownAuthState()).toEqual({ status: "unknown", accountId: "" });
    });

    it("does not reset video fallback counter when pages only contain mismatched ad videos", async () => {
        let videoFallbackCalled = false;
        const { service, offline } = setup(async (_id, _kw, opts) => {
            if (opts.mediaType === "video") {
                videoFallbackCalled = true;
                return {
                    items: [file("AD-101.mp4", "v-main", { size: 2 * 1024 ** 3 })],
                    subtitles: [],
                    folders: [],
                    hasMore: false,
                    nextOffset: 1,
                    scanned: 1,
                };
            }
            return {
                items: [file("18+游戏大全.mp4", `ad-${opts.offset}`, { size: 15 * 1024 * 1024 })],
                subtitles: [],
                folders: [],
                hasMore: true,
                nextOffset: opts.offset + 100,
                scanned: 100,
            };
        });
        const res = await service.matchMovie({ carNum: "AD-101" });
        expect(videoFallbackCalled).toBe(true);
        expect(res.complete).toBe(true);
        expect(res.matches.map(item => item.fileId)).toEqual(["v-main"]);
        expect(offline.searchFilePage).toHaveBeenCalledTimes(2);
    });

    it("lazily inspects at most 2 matched folders only when direct search yields zero matches, mapping pickCode and caching subtitles in memory only", async () => {
        const openSpy = vi.fn(() => { throw new Error("unexpected indexedDB access"); });
        vi.stubGlobal("indexedDB", { open: openSpy });
        try {
            // 1. Direct video hit -> 0 listDirectory calls
            const directListDir = vi.fn();
            const directService = new OneOneFiveMatchService({
                getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
                searchFilePage: vi.fn(async () => ({
                    items: [file("DIR-101.mp4", "v-direct", { size: 2 * 1024 ** 3 })],
                    subtitles: [],
                    folders: [{ folderId: "101", name: "DIR-101", isFolder: true }],
                    hasMore: false,
                    nextOffset: 1,
                    scanned: 1,
                })),
                listDirectory: directListDir,
            });
            const directRes = await directService.matchMovie({ carNum: "DIR-101" });
            expect(directRes.matches.map(m => m.fileId)).toEqual(["v-direct"]);
            expect(directListDir).not.toHaveBeenCalled();

            // 2. Zero direct matches, 3 matched folders -> inspects at most 2, filters ads/small/conflict, picks unnamed main feature, maps pickCode->videoId, records subtitle in memory
            const listDir = vi.fn(async (_id, folderId) => {
                if (folderId === "f1") {
                    throw new Error("temporary dir error");
                }
                if (folderId === "f2") {
                    return {
                        items: [
                            { fileId: "s-sub", folderId: "f2", name: "01.srt", size: 1024, isFolder: false },
                            { fileId: "ad-1", folderId: "f2", pickCode: "pc-ad", name: "18+游戏大全.mp4", size: 500 * 1024 * 1024, isFolder: false },
                            { fileId: "small-1", folderId: "f2", pickCode: "pc-sm", name: "正片.mp4", size: 100 * 1024 * 1024, isFolder: false },
                            { fileId: "other-1", folderId: "f2", pickCode: "pc-ot", name: "OTHER-999.mp4", size: 2 * 1024 ** 3, isFolder: false },
                            { fileId: "main-2", folderId: "f2", pickCode: "pc-main-2", name: "4k688.com@1080p.mp4", size: 2.2 * 1024 ** 3, isFolder: false },
                        ],
                        hasMore: false,
                    };
                }
                throw new Error("should not query 3rd folder");
            });
            const fallbackService = new OneOneFiveMatchService({
                getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
                searchFilePage: vi.fn(async (_id, kw) => ({
                    items: [],
                    subtitles: [],
                    folders: kw === "DIR-202" ? [
                        { folderId: "f1", name: "4k688.com@DIR-202", isFolder: true },
                        { folderId: "f2", name: "DIR-202", isFolder: true },
                        { folderId: "f3", name: "DIR-202 [4K]", isFolder: true },
                    ] : [],
                    hasMore: false,
                    nextOffset: 3,
                    scanned: 3,
                })),
                listDirectory: listDir,
            });
            const fallbackRes = await fallbackService.matchMovie({ carNum: "DIR-202" });
            expect(listDir).toHaveBeenCalledTimes(2);
            expect(listDir.mock.calls.map(c => c[1])).toEqual(["f1", "f2"]);
            expect(listDir.mock.calls[0][2]).toMatchObject({ offset: 0, limit: 100 });
            expect(fallbackRes.matches).toHaveLength(1);
            expect(fallbackRes.matches[0]).toMatchObject({
                videoId: "pc-main-2",
                folderId: "f2",
                fileId: "main-2",
                name: "4k688.com@1080p.mp4",
                isVideo: true,
                accountId: "1",
            });
            expect(fallbackService.hasSessionExternalSubtitle(fallbackRes.matches, "DIR-202")).toBe(true);
            expect(openSpy).not.toHaveBeenCalled();

            // 3. Named videos inside folder take priority over unnamed main feature; AUTH_REQUIRED in listDirectory trips circuit
            const namedListDir = vi.fn(async () => ({
                items: [
                    { fileId: "unnamed-big", folderId: "f10", pickCode: "pc-u", name: "花絮.mp4", size: 2 * 1024 ** 3, isFolder: false },
                    { fileId: "named-1", folderId: "f10", pickCode: "pc-n", name: "DIR-303-C.mp4", size: 1.5 * 1024 ** 3, isFolder: false },
                    { fileId: "sub-1", folderId: "f10", name: "DIR-303.srt", size: 1024, isFolder: false },
                ],
                hasMore: false,
            }));
            const namedService = new OneOneFiveMatchService({
                getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
                searchFilePage: vi.fn(async () => ({
                    items: [],
                    subtitles: [],
                    folders: [{ folderId: "f10", name: "DIR-303", isFolder: true }],
                    hasMore: false,
                    nextOffset: 1,
                    scanned: 1,
                })),
                listDirectory: namedListDir,
            });
            const namedRes = await namedService.matchMovie({ carNum: "DIR-303" });
            expect(namedRes.matches.map(m => m.fileId)).toEqual(["named-1"]);

            const authService = new OneOneFiveMatchService({
                getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
                searchFilePage: vi.fn(async () => ({
                    items: [],
                    subtitles: [],
                    folders: [{ folderId: "f99", name: "DIR-404", isFolder: true }],
                    hasMore: false,
                    nextOffset: 1,
                    scanned: 1,
                })),
                listDirectory: vi.fn(async () => {
                    throw Object.assign(new Error("expired"), { code: "AUTH_REQUIRED" });
                }),
            });
            await expect(authService.matchMovie({ carNum: "DIR-404" })).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
            expect(authService.isAuthPaused()).toBe(true);

            const abortError = Object.assign(new Error("aborted"), { name: "AbortError" });
            const abortListDir = vi.fn(async () => { throw abortError; });
            const abortService = new OneOneFiveMatchService({
                getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
                searchFilePage: vi.fn(async () => ({
                    items: [],
                    subtitles: [],
                    folders: [
                        { folderId: "f20", name: "DIR-505", isFolder: true },
                        { folderId: "f21", name: "DIR-505 [4K]", isFolder: true },
                    ],
                    hasMore: false,
                    nextOffset: 2,
                    scanned: 2,
                })),
                listDirectory: abortListDir,
            });
            await expect(abortService.matchMovie({ carNum: "DIR-505" })).rejects.toBe(abortError);
            expect(abortListDir).toHaveBeenCalledTimes(1);

            let epochService;
            epochService = new OneOneFiveMatchService({
                getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
                searchFilePage: vi.fn(async () => ({
                    items: [],
                    subtitles: [],
                    folders: [{ folderId: "f30", name: "DIR-606", isFolder: true }],
                    hasMore: false,
                    nextOffset: 1,
                    scanned: 1,
                })),
                listDirectory: vi.fn(async () => {
                    epochService.tripAuthCircuit();
                    return {
                        items: [
                            { fileId: "v-606", folderId: "f30", pickCode: "pc-606", name: "DIR-606.mp4", size: 2 * 1024 ** 3, isFolder: false },
                            { fileId: "s-606", folderId: "f30", name: "DIR-606.srt", size: 1024, isFolder: false },
                        ],
                        hasMore: false,
                    };
                }),
            });
            const epochRes = await epochService.matchMovie({ carNum: "DIR-606" });
            expect(epochRes.matches.map(m => m.fileId)).toEqual(["v-606"]);
            expect(epochService.hasSessionExternalSubtitle(epochRes.matches, "DIR-606")).toBe(false);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it("supports videoOnly mode with mediaType=video, 2-page cap, no fallback/folder inspection, and one-way all->video cache reuse", async () => {
        const searchFilePage = vi.fn(async (_id, _kw, opts) => ({
            items: opts.mediaType === "video" && opts.offset === 100
                ? [file("VID-101.mp4", "v-vid", { size: 2 * 1024 ** 3 })]
                : [file("VID-101-trailer.mp4", `tr-${opts.offset}`, { size: 50 * 1024 * 1024 })],
            subtitles: [{ folderId: "sub-dir", fileId: "s1", name: "VID-101.srt", isSubtitle: true }],
            folders: [{ folderId: "f-vid", name: "VID-101", isFolder: true }],
            hasMore: opts.offset === 0,
            nextOffset: opts.offset + 100,
            scanned: 100,
        }));
        const listDirectory = vi.fn();
        const service = new OneOneFiveMatchService({
            getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
            searchFilePage,
            listDirectory,
        });

        // 1. videoOnly: true queries mediaType="video" up to 2 pages per keyword, skipping listDirectory and subtitles
        const vidRes = await service.matchMovie({ carNum: "VID-101" }, { videoOnly: true });
        expect(vidRes.complete).toBe(true);
        expect(vidRes.matches[0].fileId).toBe("v-vid");
        expect(searchFilePage).toHaveBeenCalledTimes(2);
        expect(searchFilePage.mock.calls.every(([, , opts]) => opts.mediaType === "video")).toBe(true);
        expect(listDirectory).not.toHaveBeenCalled();
        expect(service.hasSessionExternalSubtitle(vidRes.matches, "VID-101")).toBe(false);

        // 2. videoOnly: false MUST NOT reuse video cache and runs full search (bringing subtitles)
        searchFilePage.mockClear();
        searchFilePage.mockResolvedValueOnce({
            items: [file("VID-101-C.mp4", "v-all", { size: 2 * 1024 ** 3 })],
            subtitles: [{ folderId: "sub-dir", fileId: "s1", name: "VID-101.srt", isSubtitle: true }],
            folders: [],
            hasMore: false,
            nextOffset: 1,
            scanned: 1,
        });
        const allRes = await service.matchMovie({ carNum: "VID-101" }, { videoOnly: false });
        expect(searchFilePage).toHaveBeenCalledTimes(1);
        expect(searchFilePage.mock.calls[0][2]?.mediaType).toBeUndefined();
        expect(allRes.matches[0].fileId).toBe("v-all");
        expect(service.hasSessionExternalSubtitle(allRes.matches, "VID-101")).toBe(true);

        // 3. videoOnly: true now reuses unexpired "all" cache with zero API calls
        searchFilePage.mockClear();
        const reused = await service.matchMovie({ carNum: "VID-101" }, { videoOnly: true });
        expect(searchFilePage).not.toHaveBeenCalled();
        expect(reused.matches[0].fileId).toBe("v-all");

        // 4. invalidateMovies clears both video and all cache entries for the same movie
        expect(service.invalidateMovies(["VID-101"])).toBe(2);
        expect(service.cache.size).toBe(0);

        // 5. videoOnly: true with 0 matches still skips listDirectory lazy folder fallback
        const noMatchListDir = vi.fn();
        const noMatchService = new OneOneFiveMatchService({
            getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
            searchFilePage: vi.fn(async () => ({
                items: [],
                subtitles: [],
                folders: [{ folderId: "f-only", name: "VID-202", isFolder: true }],
                hasMore: false,
                nextOffset: 0,
                scanned: 1,
            })),
            listDirectory: noMatchListDir,
        });
        const emptyVid = await noMatchService.matchMovie({ carNum: "VID-202" }, { videoOnly: true });
        expect(emptyVid.matches).toEqual([]);
        expect(noMatchListDir).not.toHaveBeenCalled();
    });

    it("deduplicates concurrent in-flight matchMovie calls per (accountId, mode, carNum) and isolates partial consumer aborts", async () => {
        let resolveSearch;
        const capturedSignals = [];
        const offline = {
            getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
            searchFilePage: vi.fn((_id, _kw, opts) => {
                capturedSignals.push(opts?.scope?.signal);
                return new Promise((resolve) => { resolveSearch = resolve; });
            }),
        };
        const service = new OneOneFiveMatchService(offline);

        // 1. Concurrent non-forced calls for same carNum & mode share one search; partial abort doesn't abort peer
        const s1 = new LifecycleScope("card-1");
        const s2 = new LifecycleScope("card-2");
        const p1 = service.matchMovie({ carNum: "SFL-101" }, { scope: s1, videoOnly: true });
        const p2 = service.matchMovie({ carNum: "SFL-101" }, { scope: s2, videoOnly: true });
        await vi.waitFor(() => expect(offline.searchFilePage).toHaveBeenCalledTimes(1));
        s1.dispose();
        await expect(p1).rejects.toMatchObject({ code: "ABORTED" });
        expect(capturedSignals[0]?.aborted).toBe(false);
        resolveSearch(page([file("SFL-101.mp4", "v1", { size: 2 * 1024 ** 3 })]));
        const r2 = await p2;
        expect(r2.matches[0].fileId).toBe("v1");
        expect(offline.searchFilePage).toHaveBeenCalledTimes(1);

        // 2. Concurrent calls share result via structuredClone (caller mutation doesn't leak) and different mode does not coalesce
        let resolveShared;
        offline.searchFilePage.mockImplementation((_id, _kw, opts) => {
            capturedSignals.push(opts?.scope?.signal);
            return new Promise((resolve) => { resolveShared = resolve; });
        });
        const a1 = service.matchMovie({ carNum: "SFL-202" });
        const a2 = service.matchMovie({ carNum: "SFL-202" });
        await vi.waitFor(() => expect(offline.searchFilePage).toHaveBeenCalledTimes(2));
        resolveShared(page([file("SFL-202.mp4", "v2", { size: 2 * 1024 ** 3 })]));
        const [res1, res2] = await Promise.all([a1, a2]);
        res1.matches[0].name = "mutated";
        expect(res2.matches[0].name).toBe("SFL-202.mp4");

        // 3. Disposing ALL consumers aborts underlying search signal; force: true bypasses and rebuilds cleanly
        const s3 = new LifecycleScope("card-3");
        const s4 = new LifecycleScope("card-4");
        const q1 = service.matchMovie({ carNum: "SFL-303" }, { scope: s3 });
        const q2 = service.matchMovie({ carNum: "SFL-303" }, { scope: s4 });
        await vi.waitFor(() => expect(offline.searchFilePage).toHaveBeenCalledTimes(3));
        s3.dispose();
        expect(capturedSignals.at(-1)?.aborted).toBe(false);
        s4.dispose();
        await expect(q1).rejects.toMatchObject({ code: "ABORTED" });
        await expect(q2).rejects.toMatchObject({ code: "ABORTED" });
        expect(capturedSignals.at(-1)?.aborted).toBe(true);

        offline.searchFilePage.mockResolvedValueOnce(page([file("SFL-202-NEW.mp4", "v2-new", { size: 2 * 1024 ** 3 })]));
        const forced = await service.matchMovie({ carNum: "SFL-202" }, { force: true });
        expect(forced.matches[0].fileId).toBe("v2-new");
    });

    it("persists sanitized per-tab sessionStorage summaries with origin/accountId isolation, 300-entry FIFO, and mutation sync", async () => {
        let now = new Date("2026-12-09T00:00:00Z").getTime();
        let storeRaw = null;
        const sessionStore = {
            origin: "https://javdb.com",
            read: () => storeRaw,
            write: (val) => { storeRaw = val; },
            remove: () => { storeRaw = null; },
        };
        expect(ONE115_BADGE_SESSION_KEY).toBe("jhs_115_badge_session_v1");
        const offline = {
            getAccountIdentity: vi.fn(async () => ({ accountId: "100" })),
            searchFilePage: vi.fn(async (_id, kw) => ({
                items: [file(`${kw}-4K-C.mp4`, `fid-${kw}`, { videoId: `vid-${kw}`, pickCode: `pc-${kw}`, folderId: "dir-1", size: 2 * 1024 ** 3 })],
                subtitles: [],
                hasMore: false,
                nextOffset: 1,
                scanned: 1,
            })),
        };
        const service = new OneOneFiveMatchService(offline, { clock: () => now, sessionStore });

        // 1. Writes sanitized summary capped at 3_600_000 ms TTL even if ttlMs is 24h
        await service.matchMovie({ carNum: "SES-101" }, { ttlMs: 86_400_000 });
        const summary = service.readSessionBadgeSummary("ses-101");
        expect(summary).toEqual({
            exp: now + 3_600_000,
            status: "matched",
            count: 1,
            tags: ["C", "4K"],
            hasHardSub: true,
            hasExtSub: false,
            complete: true,
            mode: "all",
        });

        // 2. Simulates F5 page reload: fresh service instance reads summary after 1 resolveReadOnlyAccount without calling searchFilePage
        const reloaded = new OneOneFiveMatchService(offline, { clock: () => now, sessionStore });
        const { accountId } = await reloaded.resolveReadOnlyAccount();
        expect(accountId).toBe("100");
        expect(reloaded.readSessionBadgeSummary("SES-101")).toEqual(summary);
        expect(offline.searchFilePage).toHaveBeenCalledTimes(1);

        // 3. Different origin / corrupted JSON / expired entries degrade safely to null
        const wrongOriginService = new OneOneFiveMatchService(offline, {
            clock: () => now,
            sessionStore: { origin: "https://evil.example", read: () => storeRaw, write: vi.fn() },
        });
        expect(wrongOriginService.readSessionBadgeSummary("SES-101", { accountId: "100" })).toBeNull();
        const corruptService = new OneOneFiveMatchService(offline, {
            clock: () => now,
            sessionStore: { origin: "https://javdb.com", read: () => "{corrupt-json", write: vi.fn() },
        });
        expect(corruptService.readSessionBadgeSummary("SES-101", { accountId: "100" })).toBeNull();

        // 4. Syncs recordCarSubtitleState, patchCachedMatch (rename/delete), invalidateMovies, and clear
        service.recordCarSubtitleState("100", "SES-101", true);
        expect(service.readSessionBadgeSummary("SES-101")?.hasExtSub).toBe(true);
        service.patchCachedMatch("100", "fid-SES-101", (item) => ({ ...item, name: "SES-101.mp4" }));
        expect(service.readSessionBadgeSummary("SES-101")).toMatchObject({ tags: [], hasHardSub: false, hasExtSub: true, count: 1 });
        service.patchCachedMatch("100", "fid-SES-101", null);
        expect(service.readSessionBadgeSummary("SES-101")).toMatchObject({ status: "unmatched", count: 0 });
        service.invalidateMovies(["SES-101"], { unmatchedOnly: true });
        expect(service.readSessionBadgeSummary("SES-101")).toBeNull();

        // 5. Enforces 300-entry FIFO cap per account and clears on service.clear()
        for (let i = 1; i <= 305; i++) {
            service.writeSessionBadgeSummary("100", `FIFO-${String(i).padStart(4, "0")}`, { matches: [], complete: true, continuation: null }, "video", 60_000);
        }
        expect(service.readSessionBadgeSummary("FIFO-0001")).toBeNull();
        expect(service.readSessionBadgeSummary("FIFO-0005")).toBeNull();
        expect(service.readSessionBadgeSummary("FIFO-0006")).toMatchObject({ status: "unmatched", mode: "video" });
        expect(service.readSessionBadgeSummary("FIFO-0305")).toMatchObject({ status: "unmatched", mode: "video" });
        service.clear();
        expect(service.readSessionBadgeSummary("FIFO-0305", { accountId: "100" })).toBeNull();
    });

    it("trips 30s transientCircuit on RATE_LIMITED/CIRCUIT_OPEN or 2 consecutive PARSE_ERRORs without touching authCircuit", async () => {
        let now = new Date("2026-12-09T00:00:00Z").getTime();
        const parseErr1 = new JhsError("PARSE_ERROR", "bad json 1", { source: "one115" });
        const parseErr2 = new JhsError("PARSE_ERROR", "bad json 2", { source: "one115" });
        const rateErr = Object.assign(new Error("911 rate limit"), { code: "RATE_LIMITED" });

        const offline = {
            getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
            searchFilePage: vi.fn()
                .mockRejectedValueOnce(parseErr1)
                .mockResolvedValueOnce(page([]))
                .mockResolvedValueOnce(page([]))
                .mockRejectedValueOnce(parseErr1)
                .mockRejectedValueOnce(parseErr2)
                .mockResolvedValueOnce(page([file("REC-101.mp4", "v1", { size: 2 * 1024 ** 3 })]))
                .mockRejectedValueOnce(rateErr),
        };
        const service = new OneOneFiveMatchService(offline, { clock: () => now });

        // 1. Single PARSE_ERROR increments consecutiveParseErrors to 1 without pausing; unmatched normal completion resets it to 0
        await expect(service.matchMovie({ carNum: "TRN-001" })).rejects.toBe(parseErr1);
        expect(service.isTransientPaused()).toBe(false);
        expect(service.isAuthPaused()).toBe(false);
        expect(service.getTransientCircuitState()).toMatchObject({ paused: false, consecutiveParseErrors: 1 });

        await expect(service.matchMovie({ carNum: "TRN-002" })).resolves.toMatchObject({ matches: [], complete: true });
        expect(service.getTransientCircuitState().consecutiveParseErrors).toBe(0);

        // 2. Concurrent singleflight failure counts as 1 PARSE_ERROR, not 3; 2nd PARSE_ERROR trips 30s cooldown
        const sharedParseFail = Promise.allSettled([
            service.matchMovie({ carNum: "TRN-003" }),
            service.matchMovie({ carNum: "TRN-003" }),
            service.matchMovie({ carNum: "TRN-003" }),
        ]);
        const settled = await sharedParseFail;
        expect(settled.every(item => item.status === "rejected" && item.reason === parseErr1)).toBe(true);
        expect(service.getTransientCircuitState().consecutiveParseErrors).toBe(1);
        expect(service.isTransientPaused()).toBe(false);

        await expect(service.matchMovie({ carNum: "TRN-004" })).rejects.toBe(parseErr2);
        expect(service.isTransientPaused()).toBe(true);
        expect(service.isAuthPaused()).toBe(false);
        expect(service.getTransientCircuitState()).toMatchObject({ paused: true, pausedUntil: now + 30_000, reason: "bad json 2" });

        // 3. During cooldown, non-forced auto matchMovie fails fast with JhsError({ transientPaused: true }); force: true lifts cooldown
        await expect(service.matchMovie({ carNum: "TRN-005" })).rejects.toMatchObject({
            name: "JhsError",
            code: "CIRCUIT_OPEN",
            transientPaused: true,
            pausedUntil: now + 30_000,
            reason: "bad json 2",
        });
        expect(offline.searchFilePage).toHaveBeenCalledTimes(5);

        const recovered = await service.matchMovie({ carNum: "REC-101" }, { force: true });
        expect(recovered.matches[0].fileId).toBe("v1");
        expect(service.isTransientPaused()).toBe(false);
        expect(service.getTransientCircuitState().consecutiveParseErrors).toBe(0);

        // 4. RATE_LIMITED (even without retryable) immediately trips 30s cooldown; expires after 30s or resetTransientCircuit()
        await expect(service.matchMovie({ carNum: "TRN-006" })).rejects.toBe(rateErr);
        expect(service.isTransientPaused()).toBe(true);
        expect(service.isAuthPaused()).toBe(false);
        now += 30_000;
        expect(service.isTransientPaused()).toBe(false);

        const circuitOpenErr = new JhsError("CIRCUIT_OPEN", "upstream circuit open", { source: "one115" });
        offline.searchFilePage.mockRejectedValueOnce(circuitOpenErr);
        await expect(service.matchMovie({ carNum: "TRN-007" })).rejects.toBe(circuitOpenErr);
        expect(service.isTransientPaused()).toBe(true);
        service.resetTransientCircuit();
        expect(service.isTransientPaused()).toBe(false);
    });

    it("reuses pre-fetched options.siblings and passes skipAccountCheck: true during renameMatchWithSiblings", async () => {
        const listDirectory = vi.fn();
        const offline = {
            getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
            listDirectory,
            renameFile: vi.fn(async () => ({ success: true })),
        };
        const service = new OneOneFiveMatchService(offline);
        const match = { fileId: "v1", folderId: "folder", accountId: "1", name: "old-name.mp4" };
        const preFetchedSiblings = [
            { fileId: "s1", name: "old-name.chs.srt", ext: "srt", langSuffix: ".chs", kind: "subtitle" },
            { fileId: "c1", name: "old-name.jpg", ext: "jpg", langSuffix: "", kind: "cover" },
        ];
        const res = await service.renameMatchWithSiblings(match, "ABC-123.mp4", { siblings: preFetchedSiblings });
        expect(listDirectory).not.toHaveBeenCalled();
        expect(offline.getAccountIdentity).toHaveBeenCalledTimes(1);
        expect(offline.renameFile).toHaveBeenCalledTimes(3);
        expect(offline.renameFile).toHaveBeenNthCalledWith(1, "one115", "v1", "ABC-123.mp4", expect.objectContaining({ expectedAccountId: "1", skipAccountCheck: true }));
        expect(offline.renameFile).toHaveBeenNthCalledWith(2, "one115", "s1", "ABC-123.chs.srt", expect.objectContaining({ expectedAccountId: "1", skipAccountCheck: true }));
        expect(offline.renameFile).toHaveBeenNthCalledWith(3, "one115", "c1", "ABC-123.jpg", expect.objectContaining({ expectedAccountId: "1", skipAccountCheck: true }));
        expect(res.renamedSiblings).toHaveLength(2);
    });

    it("isolates in-flight pendingMatches across movieGenerations invalidation, distinct modes, and mismatched continuation mode", async () => {
        let storeRaw = null;
        const sessionStore = {
            origin: "https://javdb.com",
            read: () => storeRaw,
            write: (val) => { storeRaw = val; },
            remove: () => { storeRaw = null; },
        };
        const pendingSearches = [];
        const offline = {
            getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
            searchFilePage: vi.fn((_id, kw, opts) => new Promise((resolve) => {
                pendingSearches.push({ kw, mediaType: opts?.mediaType, resolve });
            })),
        };
        const service = new OneOneFiveMatchService(offline, { sessionStore });

        // 1. In-flight matchMovie invalidated mid-flight via invalidateMovies must NOT write stale cache/sessionStore,
        //    while subsequent matchMovie starts a fresh search and unrelated movies stay unaffected.
        const staleGenPromise = service.matchMovie({ carNum: "GEN-101" });
        const unrelatedPromise = service.matchMovie({ carNum: "GEN-202" });
        await vi.waitFor(() => expect(pendingSearches).toHaveLength(2));

        expect(service.invalidateMovies(["GEN-101"])).toBe(0);
        const freshGenPromise = service.matchMovie({ carNum: "GEN-101" });
        await vi.waitFor(() => expect(pendingSearches).toHaveLength(3));

        pendingSearches[0].resolve(page([file("GEN-101-OLD.mp4", "v-old", { size: 2 * 1024 ** 3 })]));
        const staleRes = await staleGenPromise;
        expect(staleRes.matches[0].fileId).toBe("v-old");
        expect(service.cache.has("1:all:GEN-101")).toBe(false);
        expect(service.readSessionBadgeSummary("GEN-101")).toBeNull();

        pendingSearches[2].resolve(page([file("GEN-101-4K.mp4", "v-new", { size: 2 * 1024 ** 3 })]));
        const freshRes = await freshGenPromise;
        expect(freshRes.matches[0].fileId).toBe("v-new");
        expect(service.cache.get("1:all:GEN-101")?.result.matches[0].fileId).toBe("v-new");
        expect(service.readSessionBadgeSummary("GEN-101")).toMatchObject({ status: "matched", tags: ["4K"] });

        pendingSearches[1].resolve(page([file("GEN-202.mp4", "v-202", { size: 2 * 1024 ** 3 })]));
        await expect(unrelatedPromise).resolves.toMatchObject({ complete: true });
        expect(service.cache.has("1:all:GEN-202")).toBe(true);
        expect(service.readSessionBadgeSummary("GEN-202")).toMatchObject({ status: "matched", count: 1 });

        // 2. Concurrent videoOnly: true and videoOnly: false for same carNum must NOT coalesce in pendingMatches
        pendingSearches.length = 0;
        const vidConcurrent = service.matchMovie({ carNum: "MODE-101" }, { videoOnly: true });
        const allConcurrent = service.matchMovie({ carNum: "MODE-101" }, { videoOnly: false });
        await vi.waitFor(() => expect(pendingSearches).toHaveLength(2));
        expect(pendingSearches.map(item => item.mediaType)).toEqual(["video", undefined]);
        pendingSearches[0].resolve(page([file("MODE-101.mp4", "m-vid", { size: 2 * 1024 ** 3 })]));
        pendingSearches[1].resolve(page([file("MODE-101-C.mp4", "m-all", { size: 2 * 1024 ** 3 })]));
        await Promise.all([vidConcurrent, allConcurrent]);

        // 3. Passing a video-mode continuation to videoOnly: false rejects cleanly
        offline.searchFilePage.mockImplementation(async (_id, _kw, opts) => page(
            [file("CONT-101.mp4", `id-${opts.offset}`, { size: 2 * 1024 ** 3 })],
            true,
            opts.offset + 100,
        ));
        const partial = await service.matchMovie({ carNum: "CONT-101" }, { videoOnly: true });
        expect(partial.complete).toBe(false);
        expect(partial.continuation?.mode).toBe("video");
        await expect(service.matchMovie({ carNum: "CONT-101" }, { videoOnly: false, continuation: partial.continuation })).rejects.toThrow("115 账号或影片已变化");
    });

    it("synchronizes and cleans sessionStorage summaries across renameMatchWithSiblings, deleteMatchWithSiblings, full invalidateMovies, accountId isolation, expiry, and storage errors", async () => {
        let now = new Date("2026-12-09T01:00:00Z").getTime();
        let storeRaw = null;
        const sessionStore = {
            origin: "https://javdb.com",
            read: () => storeRaw,
            write: (val) => { storeRaw = val; },
            remove: () => { storeRaw = null; },
        };
        const offline = {
            getAccountIdentity: vi.fn(async () => ({ accountId: "100" })),
            searchFilePage: vi.fn(async (_id, kw) => page([file(`${kw}-4K-C.mp4`, `fid-${kw}`, { folderId: `dir-${kw}`, size: 2 * 1024 ** 3 })])),
            listDirectory: vi.fn(async () => ({ items: [], hasMore: false })),
            renameFile: vi.fn(async () => ({ success: true })),
            deleteFiles: vi.fn(async () => ({ success: true })),
        };
        const service = new OneOneFiveMatchService(offline, { clock: () => now, sessionStore });

        // 1. AccountId isolation & exact exp boundary
        await service.matchMovie({ carNum: "ISO-101" }, { ttlMs: 10_000 });
        expect(service.readSessionBadgeSummary("ISO-101", { accountId: "100" })).toMatchObject({ status: "matched", exp: now + 10_000 });
        expect(service.readSessionBadgeSummary("ISO-101", { accountId: "200" })).toBeNull();
        now += 10_000;
        expect(service.readSessionBadgeSummary("ISO-101", { accountId: "100" })).toBeNull();

        // 2. Sanitizes invalid fields, prototype keys, and strips unauthorized metadata from raw JSON
        storeRaw = JSON.stringify({
            schema: 1,
            origin: "https://javdb.com",
            accounts: {
                "100": {
                    "BAD-1": { exp: now + 60_000, status: "bogus", count: 1, mode: "all" },
                    "BAD-2": { exp: now + 60_000, status: "matched", count: -1, mode: "all" },
                    "BAD-3": { exp: now + 60_000, status: "matched", count: 1, mode: "invalid" },
                    "CLEAN-1": {
                        exp: now + 60_000,
                        status: "matched",
                        count: 1,
                        tags: ["4K", "", 123, "A".repeat(17), "C"],
                        hasHardSub: 1,
                        hasExtSub: 0,
                        complete: true,
                        mode: "all",
                        fileId: "leak-fid",
                        pickCode: "leak-pc",
                        url: "https://leak.example",
                    },
                },
                "__proto__": { "ISO-999": { exp: now + 60_000, status: "matched", count: 1, mode: "all" } },
            },
        });
        expect(service.readSessionBadgeSummary("BAD-1", { accountId: "100" })).toBeNull();
        expect(service.readSessionBadgeSummary("BAD-2", { accountId: "100" })).toBeNull();
        expect(service.readSessionBadgeSummary("BAD-3", { accountId: "100" })).toBeNull();
        expect(service.readSessionBadgeSummary("CLEAN-1", { accountId: "100" })).toEqual({
            exp: now + 60_000,
            status: "matched",
            count: 1,
            tags: ["4K", "C"],
            hasHardSub: true,
            hasExtSub: false,
            complete: true,
            mode: "all",
        });

        // 3. Full invalidateMovies removes matched summary; recordCarSubtitleState does not fabricate missing summary
        await service.matchMovie({ carNum: "INV-101" });
        expect(service.readSessionBadgeSummary("INV-101")).toMatchObject({ status: "matched" });
        expect(service.invalidateMovies(["INV-101"], { unmatchedOnly: true })).toBe(0);
        expect(service.readSessionBadgeSummary("INV-101")).toMatchObject({ status: "matched" });
        expect(service.invalidateMovies(["INV-101"])).toBe(1);
        expect(service.readSessionBadgeSummary("INV-101")).toBeNull();
        service.recordCarSubtitleState("100", "NO-ENTRY-101", true);
        expect(service.readSessionBadgeSummary("NO-ENTRY-101")).toBeNull();

        // 4. End-to-end renameMatchWithSiblings & deleteMatchWithSiblings sync sessionStore (cached & uncached-with-carNum)
        const matched = await service.matchMovie({ carNum: "ACT-101" });
        expect(service.readSessionBadgeSummary("ACT-101")).toMatchObject({ tags: ["C", "4K"], hasHardSub: true, count: 1 });
        await service.renameMatchWithSiblings(matched.matches[0], "ACT-101.mp4", { siblings: [] });
        expect(service.readSessionBadgeSummary("ACT-101")).toMatchObject({ tags: [], hasHardSub: false, count: 1 });
        await service.deleteMatchWithSiblings(matched.matches[0]);
        expect(service.readSessionBadgeSummary("ACT-101")).toMatchObject({ status: "unmatched", count: 0 });

        // Uncached post-reload fallback using match.carNum cleans stale sessionStore summary
        const uncached1 = await service.matchMovie({ carNum: "ACT-202" });
        const uncached2 = await service.matchMovie({ carNum: "ACT-303" });
        service.cache.clear();
        await service.renameMatchWithSiblings({ ...uncached1.matches[0], carNum: "ACT-202" }, "ACT-202.mp4", { siblings: [] });
        expect(service.readSessionBadgeSummary("ACT-202")).toBeNull();
        await service.deleteMatchWithSiblings({ ...uncached2.matches[0], carNum: "ACT-303" });
        expect(service.readSessionBadgeSummary("ACT-303")).toBeNull();

        // 5. Storage error degradation in OneOneFiveMatchService and createAppContext's one115SessionStore adapter
        const throwingService = new OneOneFiveMatchService({
            getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
            searchFilePage: vi.fn(async () => page([file("ERR-101.mp4", "v1", { size: 2 * 1024 ** 3 })])),
        }, {
            sessionStore: {
                origin: "https://javdb.com",
                read: () => { throw new Error("SecurityError"); },
                write: () => { throw new Error("QuotaExceededError"); },
                remove: () => { throw new Error("SecurityError"); },
            },
        });
        await expect(throwingService.matchMovie({ carNum: "ERR-101" })).resolves.toMatchObject({ complete: true });
        expect(throwingService.readSessionBadgeSummary("ERR-101")).toBeNull();
        expect(() => throwingService.clear()).not.toThrow();

        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/v/abc" });
        const prev = {
            window: globalThis.window,
            document: globalThis.document,
            localStorage: globalThis.localStorage,
        };
        let appContext;
        try {
            Object.defineProperty(dom.window, "sessionStorage", {
                configurable: true,
                value: {
                    getItem: vi.fn(() => { throw new Error("SecurityError"); }),
                    setItem: vi.fn(() => { throw new Error("QuotaExceededError"); }),
                    removeItem: vi.fn(() => { throw new Error("SecurityError"); }),
                },
            });
            dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
            globalThis.window = dom.window;
            globalThis.document = dom.window.document;
            globalThis.localStorage = dom.window.localStorage;
            const values = new Map([["setting", {}]]);
            const forage = {
                getItem: async (k) => values.get(k),
                setItem: async (k, v) => values.set(k, v),
                removeItem: async (k) => values.delete(k),
                keys: async () => [...values.keys()],
            };
            const storage = new StorageService(new IndexedDbStorageAdapter(forage, dom.window.localStorage, (_k, fb) => fb, vi.fn()));
            appContext = createAppContext({ gmRequest: vi.fn(), storage, localStorage: dom.window.localStorage, layer: {} });
            const store = appContext.services.one115Match.sessionStore;
            expect(store?.origin).toBe("https://javdb.com");
            expect(() => store?.read()).not.toThrow();
            expect(store?.read()).toBeNull();
            expect(() => store?.write("{}")).not.toThrow();
            expect(() => store?.remove?.()).not.toThrow();
            expect(dom.window.sessionStorage.getItem).toHaveBeenCalledWith(ONE115_BADGE_SESSION_KEY);
            expect(dom.window.sessionStorage.setItem).toHaveBeenCalledWith(ONE115_BADGE_SESSION_KEY, "{}");
            expect(dom.window.sessionStorage.removeItem).toHaveBeenCalledWith(ONE115_BADGE_SESSION_KEY);
        } finally {
            appContext?.rootScope.dispose();
            globalThis.window = prev.window;
            globalThis.document = prev.document;
            globalThis.localStorage = prev.localStorage;
        }
    });

    it("handles cold-start transientCircuit trips, abort/auth immunity, forced failure persistence, and raw siblings in renameMatchWithSiblings", async () => {
        let now = new Date("2026-12-09T02:00:00Z").getTime();
        const parseErr = new JhsError("PARSE_ERROR", "bad payload", { source: "one115" });
        const rateErr = Object.assign(new Error("911"), { code: "RATE_LIMITED" });
        const abortErr = Object.assign(new Error("aborted"), { name: "AbortError" });
        const authErr = Object.assign(new Error("need login"), { code: "AUTH_REQUIRED" });

        // 1. Cold-start getAccountIdentity RATE_LIMITED trips 30s transient cooldown without tripping authCircuit
        const coldOffline = {
            getAccountIdentity: vi.fn()
                .mockRejectedValueOnce(rateErr)
                .mockResolvedValue({ accountId: "1" }),
            searchFilePage: vi.fn(async () => page([])),
        };
        const coldService = new OneOneFiveMatchService(coldOffline, { clock: () => now });
        await expect(coldService.matchMovie({ carNum: "CLD-101" })).rejects.toBe(rateErr);
        expect(coldService.isTransientPaused()).toBe(true);
        expect(coldService.isAuthPaused()).toBe(false);
        await expect(coldService.matchMovie({ carNum: "CLD-102" })).rejects.toMatchObject({ code: "CIRCUIT_OPEN", transientPaused: true });

        // 2. Abort and AUTH_REQUIRED never increment consecutiveParseErrors; forced PARSE_ERROR keeps transient cooldown
        coldService.resetTransientCircuit();
        coldOffline.searchFilePage
            .mockRejectedValueOnce(parseErr)
            .mockRejectedValueOnce(abortErr)
            .mockRejectedValueOnce(authErr)
            .mockRejectedValueOnce(parseErr)
            .mockRejectedValueOnce(parseErr)
            .mockResolvedValueOnce(page([]));

        await expect(coldService.matchMovie({ carNum: "CLD-201" })).rejects.toBe(parseErr);
        expect(coldService.getTransientCircuitState().consecutiveParseErrors).toBe(1);
        await expect(coldService.matchMovie({ carNum: "CLD-202" })).rejects.toBe(abortErr);
        expect(coldService.getTransientCircuitState().consecutiveParseErrors).toBe(1);
        await expect(coldService.matchMovie({ carNum: "CLD-203" })).rejects.toBe(authErr);
        expect(coldService.isAuthPaused()).toBe(true);
        expect(coldService.getTransientCircuitState().consecutiveParseErrors).toBe(1);

        coldService.resetAuthCircuit();
        await expect(coldService.matchMovie({ carNum: "CLD-204" })).rejects.toBe(parseErr);
        expect(coldService.isTransientPaused()).toBe(true);
        const firstPausedUntil = coldService.getTransientCircuitState().pausedUntil;

        now += 5_000;
        await expect(coldService.matchMovie({ carNum: "CLD-205" }, { force: true })).rejects.toBe(parseErr);
        expect(coldService.isTransientPaused()).toBe(true);
        expect(coldService.getTransientCircuitState().pausedUntil).toBe(now + 30_000);
        expect(coldService.getTransientCircuitState().pausedUntil).toBeGreaterThan(firstPausedUntil);

        await expect(coldService.matchMovie({ carNum: "CLD-206" }, { force: true })).resolves.toMatchObject({ complete: true });
        expect(coldService.isTransientPaused()).toBe(false);
        expect(coldService.getTransientCircuitState().consecutiveParseErrors).toBe(0);

        // 3. renameMatchWithSiblings with raw unparsed options.siblings filters same-stem siblings and skips listDirectory
        const listDirectory = vi.fn();
        const renameFile = vi.fn(async () => ({ success: true }));
        const rawSiblingService = new OneOneFiveMatchService({
            getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
            listDirectory,
            renameFile,
        });
        const match = { fileId: "v-raw", folderId: "f-raw", accountId: "1", name: "old-stem.mp4" };
        const rawEntries = [
            { fileId: "dir-1", name: "old-stem", isFolder: true },
            { fileId: "s-raw", name: "old-stem.cht.ass", isFolder: false },
            { fileId: "other-sub", name: "other-movie.srt", isFolder: false },
        ];
        const renamed = await rawSiblingService.renameMatchWithSiblings(match, "NEW-101.mp4", { siblings: rawEntries });
        expect(listDirectory).not.toHaveBeenCalled();
        expect(renameFile).toHaveBeenCalledTimes(2);
        expect(renameFile).toHaveBeenNthCalledWith(1, "one115", "v-raw", "NEW-101.mp4", expect.objectContaining({ expectedAccountId: "1", skipAccountCheck: true }));
        expect(renameFile).toHaveBeenNthCalledWith(2, "one115", "s-raw", "NEW-101.cht.ass", expect.objectContaining({ expectedAccountId: "1", skipAccountCheck: true }));
        expect(renamed.renamedSiblings).toHaveLength(1);
    });
});
