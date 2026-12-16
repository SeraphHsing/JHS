import { describe, expect, it } from "vitest";
import {
    assessMagnetQuality,
    calcMagnetScore,
    getMagnetQualitySignals,
    magnetGrade,
} from "../src/core/magnet-quality.js";
import {
    buildJavdbSearchAliases,
    canonicalSubmissionResource,
    extractInfoHash,
    getFc2FallbackKeyword,
    magnetTitleMatchesKeyword,
    mergeAggregatedMagnets,
    mergeMagnetTrackers,
    normalizeMagnetKey,
    normalizeMagnetSearchKeyword,
    parseMagnetResource,
    parseMagnetSizeBytes,
    parseMagnetTimestamp,
    resolveMagnetSearchQuery,
    stripPromotionalSuffix,
} from "../src/core/magnet-model.js";

describe("magnet-model protocol normalization and parsing", () => {
    it("normalizes 40-hex and 32-base32 magnet links to lowercase btih keys", () => {
        const hexUpper = "ABCDEF0123456789ABCDEF0123456789ABCDEF01";
        const hexLower = hexUpper.toLowerCase();
        expect(normalizeMagnetKey(`magnet:?xt=urn:btih:${hexUpper}&dn=Test`)).toBe(`btih:${hexLower}`);
        expect(normalizeMagnetKey(`magnet:?xt=urn:btih:${"A".repeat(32)}`)).toBe(`btih:${"0".repeat(40)}`);
        expect(normalizeMagnetKey(`magnet:?xt=urn:btih:${"7".repeat(32)}`)).toBe(`btih:${"f".repeat(40)}`);

        // RFC 4648 known vector: "MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U" -> 20 bytes hex
        const base32 = "MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U";
        const parsed = parseMagnetResource(`magnet:?xt=urn:btih:${base32}&dn=Sample%20Title&xl=2147483648`);
        expect(parsed).toEqual({
            protocol: "magnet",
            key: "btih:6162636465666768696a6b6c6d6e6f7071727374",
            hash: "6162636465666768696a6b6c6d6e6f7071727374",
            name: "Sample Title",
            sizeBytes: 2147483648,
        });
    });

    it("extracts ed2k 32-hex MD4 keys and derives sizeBytes", () => {
        const md4 = "0123456789abcdef0123456789abcdef";
        const ed2k = `ed2k://|file|ABC-123%20%E4%B8%AD%E5%AD%97.mp4|3221225472|${md4}|/`;
        expect(normalizeMagnetKey(ed2k)).toBe(`ed2k:${md4.toUpperCase()}`);
        expect(parseMagnetResource(ed2k)).toEqual({
            protocol: "ed2k",
            key: `ed2k:${md4.toUpperCase()}`,
            hash: md4.toUpperCase(),
            name: "ABC-123 中字.mp4",
            sizeBytes: 3221225472,
        });
    });

    it("degrades safely on invalid or unrecognized links", () => {
        for (const bad of ["", null, undefined, "https://example.com", "magnet:?xt=urn:btih:short", "magnet:?xt=urn:btih:1234", "ed2k://|file|a|bad|1234|/"] ) {
            expect(() => normalizeMagnetKey(bad)).not.toThrow();
            expect(normalizeMagnetKey(bad)).toBeNull();
            expect(parseMagnetResource(bad)).toBeNull();
        }
    });

    it("canonicalizes submission resources and merges unique trackers in order", () => {
        const hash = "A".repeat(32);
        const expectedPrefix = `magnet:?xt=urn:btih:${"0".repeat(40)}`;
        expect(canonicalSubmissionResource(`  magnet:?xt=urn:btih:${hash}&tr=udp%3A%2F%2Fa.example%3A80  `)).toBe(expectedPrefix);
        const ed2k = "ed2k://|file|demo.mp4|1024|0123456789abcdef0123456789abcdef|/";
        expect(canonicalSubmissionResource(` ${ed2k} `)).toBe(ed2k);
        expect(mergeMagnetTrackers(ed2k, "magnet:?xt=urn:btih:0000000000000000000000000000000000000000&tr=https://t.example")).toBe(ed2k);

        const merged = mergeMagnetTrackers(
            `magnet:?xt=urn:btih:${hash}&dn=Demo&tr=udp%3A%2F%2Fone.example%3A80%2Fannounce&tr=https%3A%2F%2Ftwo.example%2Fann`,
            `magnet:?xt=urn:btih:${"0".repeat(40)}&tr=UDP://one.example:80/announce&tr=https://three.example/ann`,
        );
        expect(merged.startsWith(`${expectedPrefix}&`)).toBe(true);
        const parsed = new URL(merged);
        expect(parsed.searchParams.get("xt")).toBe(`urn:btih:${"0".repeat(40)}`);
        expect(parsed.searchParams.get("dn")).toBe("Demo");
        expect(parsed.searchParams.getAll("tr")).toEqual([
            "udp://one.example:80/announce",
            "https://two.example/ann",
            "https://three.example/ann",
        ]);
    });

    it("parses size strings and timestamps accurately", () => {
        expect(parseMagnetSizeBytes(1024)).toBe(1024);
        expect(parseMagnetSizeBytes("512 B")).toBe(512);
        expect(parseMagnetSizeBytes("1,234.5 KB")).toBe(1234500);
        expect(parseMagnetSizeBytes("2.5 GB")).toBe(2_500_000_000);
        expect(parseMagnetSizeBytes("2 GiB")).toBe(2 * 1024 ** 3);
        expect(parseMagnetSizeBytes("1.5 TiB")).toBe(Math.round(1.5 * 1024 ** 4));
        expect(parseMagnetSizeBytes("unknown")).toBeNull();
        expect(parseMagnetSizeBytes(-1)).toBeNull();

        expect(parseMagnetTimestamp("2026-12-16")).toBe(Date.UTC(2026, 11, 16));
        expect(parseMagnetTimestamp("2026/01/05")).toBe(Date.UTC(2026, 0, 5));
        expect(parseMagnetTimestamp("2026-12-16T08:30:00Z")).toBe(Date.UTC(2026, 11, 16, 8, 30, 0));
        expect(parseMagnetTimestamp(1700000000)).toBe(1700000000 * 1000);
        expect(parseMagnetTimestamp(1700000000123)).toBe(1700000000123);
        expect(parseMagnetTimestamp("2026-02-31")).toBe(0);
        expect(parseMagnetTimestamp("invalid")).toBe(0);
        expect(parseMagnetTimestamp(null)).toBe(0);
    });
});

describe("magnet-model search keywords, boundaries, aliases, and promo stripping", () => {
    it("normalizes FC2 variants and extracts numeric fallback", () => {
        for (const input of ["FC2-1234567", "fc2 ppv 1234567", "fc2ppv-1234567", "FC2_1234567"]) {
            expect(normalizeMagnetSearchKeyword(input)).toBe("FC2-PPV-1234567");
            expect(getFc2FallbackKeyword(input)).toBe("1234567");
            expect(resolveMagnetSearchQuery(input)).toEqual({
                primary: "FC2-PPV-1234567",
                fallback: "1234567",
                isFc2: true,
            });
        }
        expect(normalizeMagnetSearchKeyword("  abc - 123 !! ")).toBe("ABC-123");
        expect(getFc2FallbackKeyword("ABC-123")).toBeNull();
    });

    it("enforces strict left/right word boundaries and leading-zero equivalence", () => {
        expect(magnetTitleMatchesKeyword("ABP-1 [1080p]", "ABP-001")).toBe(true);
        expect(magnetTitleMatchesKeyword("abp001_c.mp4", "ABP-1")).toBe(true);
        expect(magnetTitleMatchesKeyword("ABP_001-C", "ABP-001")).toBe(true);
        expect(magnetTitleMatchesKeyword("XABC-123 [4K]", "ABC-123")).toBe(false);
        expect(magnetTitleMatchesKeyword("ABC-123 中字", "ABC-12")).toBe(false);
        expect(magnetTitleMatchesKeyword("ABC-012 中字", "ABC-12")).toBe(true);
        expect(magnetTitleMatchesKeyword("ABC-12C", "ABC-12")).toBe(true);
        expect(magnetTitleMatchesKeyword("FC2PPV 1234567 1080p", "FC2-PPV-1234567")).toBe(true);
        expect(magnetTitleMatchesKeyword("FC2-12345678", "FC2-PPV-1234567")).toBe(false);
    });

    it("builds ordered deduplicated JavDB search aliases", () => {
        expect(buildJavdbSearchAliases("300MIUM-123")).toEqual(["300MIUM-123", "MIUM-123"]);
        expect(buildJavdbSearchAliases("CARIB-123456-001")).toEqual(["CARIB-123456-001", "123456-001"]);
        expect(buildJavdbSearchAliases("HEYZO-1234")).toEqual(["HEYZO-1234"]);
        expect(buildJavdbSearchAliases("FC2-1234567")).toEqual(["FC2-1234567", "FC2-PPV-1234567", "1234567"]);
    });

    it("strips promotional bracket suffixes while keeping valid quality/subtitle tags", () => {
        expect(stripPromotionalSuffix("ABP-001 [4K] [中字] 正片标题 【最新地址：promo.example】")).toBe("ABP-001 [4K] [中字] 正片标题");
        expect(stripPromotionalSuffix("ABP-001 【中文字幕】【1080P】 作品名 (加QQ群12345678)")).toBe("ABP-001 【中文字幕】【1080P】 作品名");
        expect(stripPromotionalSuffix("www.promo.example@ABP-001 中字")).toBe("ABP-001 中字");
        expect(stripPromotionalSuffix("ABP-001 [FHD/中字]")).toBe("ABP-001 [FHD/中字]");
    });
});

describe("magnet-model multi-source aggregation merge", () => {
    it("merges entries by dual-protocol key without losing flags, null seeders, trackers, or provenance", () => {
        const hexLower = "0".repeat(40);
        const base32 = "A".repeat(32);
        const md4 = "abcdef0123456789abcdef0123456789";

        const merged = mergeAggregatedMagnets([
            {
                sourceKey: "u9a9",
                sourceLabel: "U9A9",
                src: "https://u9a9.example/1",
                title: "ABP-001 【加群12345678公众号promo.example超长广告水字数】",
                magnet: `magnet:?xt=urn:btih:${base32}&tr=udp%3A%2F%2Ft1.example%3A80`,
                size: "1.2 GB",
                date: "",
                seeders: null,
                leechers: undefined,
                hasHdTag: true,
                tags: ["U9A9"],
            },
            {
                sourceKey: "sukebei",
                sourceLabel: "Sukebei",
                src: "https://sukebei.example/2",
                title: "ABP-001 完整正片标题带中文字幕高清版",
                magnet: `magnet:?xt=urn:btih:${hexLower}&tr=https://t2.example/ann`,
                size: "2.4 GiB",
                date: "2026-12-15",
                files: ["ABP-001.mp4", "ABP-001.srt"],
                seeders: null,
                leechers: null,
                hasSubtitleTag: true,
                tags: ["中字"],
            },
            {
                sourceKey: "javdb",
                sourceLabel: "JavDB",
                src: "https://javdb.example/v/1",
                title: "ABP-001.mp4",
                resource: `ed2k://|file|ABP-001.mp4|1073741824|${md4}|/`,
                date: "2026-12-10",
            },
        ]);

        expect(merged).toHaveLength(2);
        const magnetItem = merged[0];
        expect(magnetItem.key).toBe(`btih:${hexLower}`);
        expect(magnetItem.title).toBe("ABP-001 完整正片标题带中文字幕高清版");
        expect(magnetItem.size).toBe("2.4 GiB");
        expect(magnetItem.sizeBytes).toBe(Math.round(2.4 * 1024 ** 3));
        expect(magnetItem.seeders).toBeNull();
        expect(magnetItem.leechers).toBeNull();
        expect(magnetItem.date).toBe("2026-12-15");
        expect(magnetItem.files).toEqual(["ABP-001.mp4", "ABP-001.srt"]);
        expect(magnetItem.fileCountSource).toBe("Sukebei");
        expect(magnetItem.hasHdTag).toBe(true);
        expect(magnetItem.hasSubtitleTag).toBe(true);
        expect(magnetItem.hasHd).toBe(true);
        expect(magnetItem.hasSubtitle).toBe(true);
        expect(magnetItem.tags).toEqual(["U9A9", "中字"]);
        expect(magnetItem.sourceKeys).toEqual(["u9a9", "sukebei"]);
        expect(magnetItem.sourceCount).toBe(2);
        expect(magnetItem.sources).toHaveLength(2);
        expect(magnetItem.sources[0]).toMatchObject({ sourceKey: "u9a9", label: "U9A9", src: "https://u9a9.example/1" });
        expect(new URL(magnetItem.magnet).searchParams.getAll("tr")).toEqual([
            "udp://t1.example:80",
            "https://t2.example/ann",
        ]);

        const ed2kItem = merged[1];
        expect(ed2kItem.key).toBe(`ed2k:${md4.toUpperCase()}`);
        expect(ed2kItem.protocol).toBe("ed2k");
        expect(ed2kItem.sizeBytes).toBe(1073741824);
    });

    it("takes Math.max when numeric seeders exist including explicit zero vs null", () => {
        const hash = "1".repeat(40);
        const zeroAndNull = mergeAggregatedMagnets([
            { sourceKey: "a", magnet: `magnet:?xt=urn:btih:${hash}`, seeders: null },
            { sourceKey: "b", magnet: `magnet:?xt=urn:btih:${hash}`, seeders: 0 },
        ]);
        expect(zeroAndNull[0].seeders).toBe(0);

        const maxSeeders = mergeAggregatedMagnets([
            { sourceKey: "a", magnet: `magnet:?xt=urn:btih:${hash}`, seeders: 3 },
            { sourceKey: "b", magnet: `magnet:?xt=urn:btih:${hash}`, seeders: 25 },
        ]);
        expect(maxSeeders[0].seeders).toBe(25);
    });
});

describe("magnet-quality 4 bug fixes, 100-point calibration, and extended signals", () => {
    it("does not misclassify pure uncensored -u as Chinese subtitles while recognizing explicit subtitle markers", () => {
        expect(getMagnetQualitySignals("ABC-123-u")).toMatchObject({ subtitle: false, highQuality: false });
        expect(getMagnetQualitySignals("ABC-123-U 1080p")).toMatchObject({ subtitle: false, is1080p: true, hd: true });
        expect(getMagnetQualitySignals("ABC-123-U 【中字资源推广群123456】").subtitle).toBe(false);

        for (const title of [
            "ABC-123-c",
            "ABC-123-uc",
            "ABC-123 [ch]",
            "ABC-123.CHS.mp4",
            "ABC-123 [CHT]",
            "ABC-123 Chinese",
            "ABC-123 中字",
            "ABC-123 内嵌字幕",
        ]) {
            const sig = getMagnetQualitySignals(title);
            expect(sig.subtitle).toBe(true);
            expect(sig.highQuality).toBe(true);
        }
        expect(calcMagnetScore({ title: "ABC-123-u", seeders: 0 }).subtitle).toBe(0);
        expect(calcMagnetScore({ title: "ABC-123-uc", seeders: 0 }).subtitle).toBe(20);
        expect(calcMagnetScore({ title: "ABC-123 [ch]", seeders: 0 }).subtitle).toBe(20);
    });

    it("consumes hasSubtitleTag/hasSubtitle and hasHdTag/hasHd consistently across calcMagnetScore and assessMagnetQuality", () => {
        expect(calcMagnetScore({ title: "ABC-123", hasSubtitleTag: true, seeders: 0 }).subtitle).toBe(20);
        expect(calcMagnetScore({ title: "ABC-123", hasSubtitle: true, seeders: 0 }).subtitle).toBe(20);
        expect(calcMagnetScore({ title: "ABC-123", hasHdTag: true, seeders: 0 }).resolution).toBe(20);
        expect(calcMagnetScore({ title: "ABC-123", hasHd: true, seeders: 0 }).resolution).toBe(20);

        const byCanonical = assessMagnetQuality({ title: "ABC-123", hasSubtitle: true, hasHd: true });
        const byTag = assessMagnetQuality({ title: "ABC-123", hasSubtitleTag: true, hasHdTag: true });
        expect(byCanonical).toEqual(byTag);
        expect(byCanonical.subtitle).toBe(true);
        expect(byCanonical.highQuality).toBe(true);
        expect(byCanonical.score.subtitle).toBe(20);
        expect(byCanonical.score.resolution).toBe(20);
    });

    it("distinguishes missing seeders (15/35 neutral) from explicit zero seeders (3/35 dead)", () => {
        expect(calcMagnetScore({ title: "ABC-123", seeders: null }).seeders).toBe(15);
        expect(calcMagnetScore({ title: "ABC-123", seeders: undefined }).seeders).toBe(15);
        expect(calcMagnetScore({ title: "ABC-123", seeders: "" }).seeders).toBe(15);
        expect(calcMagnetScore({ title: "ABC-123", seeders: 0 }).seeders).toBe(3);
        expect(calcMagnetScore({ title: "ABC-123", seeders: 1 }).seeders).toBe(15);
        expect(calcMagnetScore({ title: "ABC-123", seeders: 10 }).seeders).toBe(25);
        expect(calcMagnetScore({ title: "ABC-123", seeders: 50 }).seeders).toBe(35);
        expect(assessMagnetQuality({ title: "ABC-123" }).score.seeders).toBe(15);
    });

    it("calibrates completeness to +5 (and -15 for sample/trailer) so maximum score equals 100", () => {
        const today = new Date().toISOString().slice(0, 10);
        const maxScore = calcMagnetScore({ title: "ABC-123 4K 中字", seeders: 80, date: today });
        expect(maxScore).toEqual({
            total: 100,
            seeders: 35,
            resolution: 25,
            subtitle: 20,
            freshness: 15,
            completeness: 5,
        });
        expect(calcMagnetScore({ title: "ABC-123 sample", seeders: 0 }).completeness).toBe(-15);
        expect(calcMagnetScore({ title: "ABC-123 trailer", seeders: 0 }).total).toBe(0);
        expect(magnetGrade(70)).toBe("高");
        expect(magnetGrade(40)).toBe("中");
        expect(magnetGrade(39)).toBe("低");
    });

    it("detects extended 1080p/hd/ed2k/hasFiles/sourceCount signals while preserving legacy signature", () => {
        const sig = getMagnetQualitySignals({
            title: "ABC-123 FHD",
            resource: "ed2k://|file|ABC-123.mp4|1024|0123456789abcdef0123456789abcdef|/",
            files: ["ABC-123.mp4"],
            sourceKeys: ["javdb", "u9a9"],
        });
        expect(sig).toMatchObject({
            resolution: "1080p",
            is1080p: true,
            hd: true,
            protocol: "ed2k",
            ed2k: true,
            hasFiles: true,
            sourceCount: 2,
            recognized: true,
        });
        expect(getMagnetQualitySignals("ABC-123", true).subtitle).toBe(true);
        expect(getMagnetQualitySignals("ABC-123").hasFiles).toBe(false);
    });
});

describe("magnet-core independent acceptance edge coverage", () => {
    it("aligns extractInfoHash with receipt semantics and safely degrades malformed encoded ed2k/size/date inputs", () => {
        const hexLower = "abcdef0123456789abcdef0123456789abcdef01";
        expect(extractInfoHash(`magnet:?xt=urn:btih:${hexLower}&dn=Demo`)).toBe(hexLower.toUpperCase());
        expect(extractInfoHash(`magnet:?xt=urn:btih:${"A".repeat(32)}`)).toBe("0".repeat(40));
        expect(extractInfoHash("ed2k://|file|demo.mp4|1024|0123456789abcdef0123456789abcdef|/")).toBeNull();
        expect(extractInfoHash("invalid")).toBeNull();

        const malformedEd2k = "ed2k://|file|ABC%ZZ.mp4|2048|0123456789abcdef0123456789abcdef|/";
        expect(parseMagnetResource(malformedEd2k)).toEqual({
            protocol: "ed2k",
            key: "ed2k:0123456789ABCDEF0123456789ABCDEF",
            hash: "0123456789ABCDEF0123456789ABCDEF",
            name: "ABC%ZZ.mp4",
            sizeBytes: 2048,
        });

        const primaryNoTracker = `magnet:?xt=urn:btih:${hexLower.toUpperCase()}&dn=Demo`;
        expect(mergeMagnetTrackers(primaryNoTracker, "https://not-magnet.example")).toBe(`magnet:?xt=urn:btih:${hexLower}&dn=Demo`);
        expect(parseMagnetSizeBytes("1,024.5 MiB")).toBe(Math.round(1024.5 * 1024 ** 2));
        expect(parseMagnetSizeBytes("2.5 GiB, 3 files")).toBe(Math.round(2.5 * 1024 ** 3));
        expect(parseMagnetTimestamp("2026-13-01")).toBe(0);
        expect(parseMagnetTimestamp(12345)).toBe(0);
        expect(parseMagnetTimestamp(false)).toBe(0);
        expect(parseMagnetTimestamp(new Date("invalid"))).toBe(0);
    });

    it("covers fullwidth/prefix-digit boundaries, alias suffix stripping, and promo-stripping preservation", () => {
        expect(magnetTitleMatchesKeyword("ａｂｐ－００１　中字", "ABP-1")).toBe(true);
        expect(magnetTitleMatchesKeyword("SSIS-10", "SSIS-1")).toBe(false);
        expect(magnetTitleMatchesKeyword("1PONDO 123456_01", "123456-01")).toBe(true);
        expect(magnetTitleMatchesKeyword("9123456-01", "123456-01")).toBe(false);
        expect(magnetTitleMatchesKeyword("XFC2-1234567", "FC2-PPV-1234567")).toBe(false);
        expect(magnetTitleMatchesKeyword("FC2-PPV-01234567", "FC2-1234567")).toBe(true);
        expect(magnetTitleMatchesKeyword("", "ABC-123")).toBe(false);
        expect(magnetTitleMatchesKeyword("ABC-123", "")).toBe(false);

        expect(buildJavdbSearchAliases("CARIB-123456-001-UC")).toEqual(["CARIB-123456-001-UC", "CARIB-123456-001", "123456-001"]);
        expect(buildJavdbSearchAliases("123456-001-1PON")).toEqual(["123456-001-1PON", "123456-001"]);
        expect(buildJavdbSearchAliases("")).toEqual([]);

        expect(stripPromotionalSuffix("ABC-123 [ABC-123.CHS.MP4] [720p] [UC] 【无码】")).toBe("ABC-123 [ABC-123.CHS.MP4] [720p] [UC] 【无码】");
        expect(stripPromotionalSuffix("ABC-123 - 完整版 - 最新地址 example.com")).toBe("ABC-123 - 完整版");
    });

    it("verifies score breakdown sums, freshness tiers, 4K precedence over hasHdTag, and signal options", () => {
        expect(getMagnetQualitySignals("ABC-123-CD1").subtitle).toBe(false);
        expect(getMagnetQualitySignals("ABC-123_U").subtitle).toBe(false);
        expect(getMagnetQualitySignals("ABC-123", { hasHdTag: true, hasSubtitleTag: true })).toMatchObject({
            hd: true,
            subtitle: true,
            highQuality: true,
            recognized: true,
        });
        expect(getMagnetQualitySignals({
            title: "ABC-123 1920×1080",
            fileCount: 3,
            sources: [{ sourceKey: "u9a9" }, { sourceKey: "sukebei" }],
        })).toMatchObject({
            resolution: "1080p",
            is1080p: true,
            hd: true,
            hasFiles: true,
            sourceCount: 2,
        });

        const assessed4k = assessMagnetQuality({ title: "ABC-123 4K", hasHdTag: true, seeders: 0 });
        expect(assessed4k.score.resolution).toBe(25);
        expect(assessed4k.highQuality).toBe(true);

        for (const missingSeeder of [Number.NaN, -5, false]) {
            expect(calcMagnetScore({ title: "ABC-123", seeders: missingSeeder }).seeders).toBe(15);
        }

        const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
        const cases = [
            { input: { title: "ABC-123 720p", seeders: 20, date: daysAgo(3) }, expected: { seeders: 25, resolution: 15, subtitle: 0, freshness: 15, completeness: 5 } },
            { input: { title: "ABC-123 1920×1080 -uc", seeders: 5, date: daysAgo(20) }, expected: { seeders: 15, resolution: 20, subtitle: 20, freshness: 12, completeness: 5 } },
            { input: { title: "ABC-123", seeders: 0, date: daysAgo(60) }, expected: { seeders: 3, resolution: 5, subtitle: 0, freshness: 8, completeness: 5 } },
            { input: { title: "ABC-123", seeders: null, date: daysAgo(120) }, expected: { seeders: 15, resolution: 5, subtitle: 0, freshness: 3, completeness: 5 } },
        ];
        for (const { input, expected } of cases) {
            const score = calcMagnetScore(input);
            expect(score).toMatchObject(expected);
            expect(score.total).toBe(score.seeders + score.resolution + score.subtitle + score.freshness + score.completeness);
        }
    });

    it("keeps seeders null when all sources lack numeric seeders, deduplicates same sourceKey, and ignores invalid entries", () => {
        const hash = "2".repeat(40);
        const merged = mergeAggregatedMagnets([
            null,
            { sourceKey: "empty" },
            { sourceKey: "u9a9", hash, seeders: undefined, title: "ABC-123" },
            { sourceKey: "u9a9", magnet: `magnet:?xt=urn:btih:${hash}`, src: "https://u9a9.example/2", size: "1.5 GiB", date: "2026-12-10", files: ["a.mp4"], seeders: "" },
        ]);
        expect(merged).toHaveLength(1);
        expect(merged[0]).toMatchObject({
            key: `btih:${hash}`,
            seeders: null,
            sourceCount: 1,
            sourceKeys: ["u9a9"],
            size: "1.5 GiB",
            date: "2026-12-10",
            files: ["a.mp4"],
        });
        expect(merged[0].sources[0]).toMatchObject({ sourceKey: "u9a9", src: "https://u9a9.example/2", seeders: null });
        expect(mergeAggregatedMagnets(null)).toEqual([]);
    });
});
