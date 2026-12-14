import { describe, expect, it } from "vitest";
import {
    ONE115_MGSTAGE_PREFIX_MAP,
    ONE115_SUBTITLE_EXTENSIONS,
    ONE115_UNCENSORED_SOURCE_ALIASES,
    ONE115_VIDEO_EXTENSIONS,
    SUFFIX_ORDER,
    build115TemplateFields,
    dedupe115TargetNames,
    detect115SuffixTags,
    extractLocal115Code,
    render115DirPath,
    render115Template,
    resolve115Fc2FolderName,
    resolve115Fc2Layout,
    resolve115FileRename,
    strip115WatermarkNoise,
    stripCodeFromTitle,
} from "../src/core/one-one-five-organize-rules.js";
import {
    ONE115_MGSTAGE_PREFIX_MAP as IDENTITY_MGS_MAP,
    ONE115_SUBTITLE_EXTENSIONS as IDENTITY_SUB_EXTS,
    ONE115_UNCENSORED_SOURCE_ALIASES as IDENTITY_UNCENSORED,
    ONE115_VIDEO_EXTENSIONS as IDENTITY_VIDEO_EXTS,
    preview115Rename,
} from "../src/core/one-one-five-file-identity.js";

describe("shared constants and suffix ordering", () => {
    it("reuses 13 video extensions, subtitle extensions, 20-group MGS map, and 6-digit uncensored aliases from file-identity", () => {
        expect(ONE115_VIDEO_EXTENSIONS).toBe(IDENTITY_VIDEO_EXTS);
        expect(ONE115_VIDEO_EXTENSIONS).toHaveLength(13);
        expect(ONE115_VIDEO_EXTENSIONS).toContain("mpg");
        expect(ONE115_VIDEO_EXTENSIONS).toContain("mpeg");
        expect(ONE115_SUBTITLE_EXTENSIONS).toBe(IDENTITY_SUB_EXTS);
        expect(ONE115_MGSTAGE_PREFIX_MAP).toBe(IDENTITY_MGS_MAP);
        expect(Object.keys(ONE115_MGSTAGE_PREFIX_MAP)).toHaveLength(20);
        expect(ONE115_UNCENSORED_SOURCE_ALIASES).toBe(IDENTITY_UNCENSORED);
    });

    it("enforces SUFFIX_ORDER, LTX suppressing 破解, UC/CU/UNC expansion, and promo domain stripping", () => {
        expect(SUFFIX_ORDER).toEqual([
            "C", "8K", "4K", "1440P", "1080P", "720P", "VR", "60FPS", "120FPS", "LTX", "破解", "流出",
        ]);
        expect(strip115WatermarkNoise("x1080x.com@SSIS-402-4K-C")).toBe("SSIS-402-4K-C");
        expect(detect115SuffixTags("x1080x.com@SSIS-402_流出_4K_中字_60fps_CD2.mp4", "SSIS-402")).toEqual([
            "C", "4K", "60FPS", "流出", "cd2",
        ]);
        expect(detect115SuffixTags("SSIS-402-UC-4K.mp4", "SSIS-402")).toEqual([
            "C", "4K", "破解",
        ]);
        expect(detect115SuffixTags("SSIS-402-CU-LTX-破解.mp4", "SSIS-402")).toEqual([
            "C", "LTX",
        ]);
        expect(detect115SuffixTags("SSIS-402-UNC-120FPS-8K-VR-cd1.mp4", "SSIS-402")).toEqual([
            "C", "8K", "VR", "120FPS", "破解", "cd1",
        ]);
        expect(detect115SuffixTags("SSIS-402-1080p-720p-fanart.jpg", "SSIS-402")).toEqual([
            "1080P", "fanart",
        ]);
    });
});

describe("stripCodeFromTitle and 18+ variable template engine", () => {
    it("strips duplicate codes, empty brackets, and edge punctuation from titles", () => {
        expect(stripCodeFromTitle("[START-657] START657 标题示例 (start00657)", "START-657")).toBe("标题示例");
        expect(stripCodeFromTitle("【FC2-PPV-5019077】FC2 5019077 素人测试 -", "FC2-PPV-5019077")).toBe("素人测试");
        expect(stripCodeFromTitle("259LUXU-1234 夜店特辑", "LUXU-1234")).toBe("夜店特辑");
        expect(stripCodeFromTitle("SSIS-402 - 纯标题", "SSIS-402")).toBe("纯标题");
    });

    it("extracts all 18+ normalized template fields and handles MGS/FC2/uncensored codes", () => {
        const fields = build115TemplateFields("4k.me@SSIS-402-4K-UC-60fps-VR-流出-CD2.mp4", {
            title: "[SSIS-402] 作品标题",
            actors: ["演员甲", "演员乙", "演员甲"],
            maker: "S1 NO.1 STYLE",
            series: "系列A",
            date: "2024/1/5",
        });
        expect(fields).toEqual({
            code: "SSIS-402",
            prefix: "SSIS",
            c: "C",
            crack: "破解",
            ltx: "",
            leak: "流出",
            vr: "VR",
            res: "4K",
            fps: "60FPS",
            disc: "cd2",
            tags: "C-4K-VR-60FPS-破解-流出-cd2",
            suffix: "-C-4K-VR-60FPS-破解-流出-cd2",
            title: "作品标题",
            actor: "演员甲",
            actors: "演员甲、演员乙",
            maker: "S1 NO.1 STYLE",
            series: "系列A",
            date: "2024-01-05",
            year: "2024",
        });

        expect(extractLocal115Code("luxu-1234.mp4")).toBe("259LUXU-1234");
        expect(extractLocal115Code("my-088.mpg")).toBe("292MY-088");
        expect(extractLocal115Code("oero-123.mpeg")).toBe("892OERO-123");
        expect(extractLocal115Code("siro-5000.mp4")).toBe("SIRO-5000");
        expect(extractLocal115Code("fc2ppv5019077.mp4")).toBe("FC2-PPV-5019077");
        expect(extractLocal115Code("010123-001-1pondo.mp4")).toBe("010123_001-1Pondo");
        expect(extractLocal115Code("010123-001-1pon.mp4")).toBe("010123_001-1Pondo");
        expect(extractLocal115Code("caribbeancom-030324-005.mp4")).toBe("030324-005-Carib");
        expect(extractLocal115Code("040424-002-10musume.mp4")).toBe("040424_002-10mu");
        expect(extractLocal115Code("pacopacomama-020224-003.mp4")).toBe("020224_003-Paco");
        expect(extractLocal115Code("heyzo-3123.mp4")).toBe("HEYZO-3123");
        expect(extractLocal115Code("Brazzers.2024.05.09.mp4")).toBe("BRAZZERS.2024.05.09");
        expect(extractLocal115Code("TokyoHot-n1234.mp4")).toBe("Tokyo-Hot-n1234");
        expect(detect115SuffixTags("SSIS-402-4K60.mp4", "SSIS-402")).toEqual(["4K", "60FPS"]);
        expect(detect115SuffixTags("SSIS-402-8K120FPS.mp4", "SSIS-402")).toEqual(["8K", "120FPS"]);
        expect(detect115SuffixTags("SSIS-402-1440P.mp4", "SSIS-402")).toEqual(["1440P"]);
    });

    it("preserves extension when truncating long rendered stems across all 13 video extensions", () => {
        const longTitle = "A".repeat(200);
        const fields = build115TemplateFields("SSIS-402.mpeg", { code: "SSIS-402", title: longTitle });
        const rendered = render115Template("${code}-${title}", fields, { ext: ".mpeg", maxLength: 32 });
        expect(rendered.endsWith(".mpeg")).toBe(true);
        expect(rendered.length).toBe(32 + ".mpeg".length);
        for (const ext of ONE115_VIDEO_EXTENSIONS) {
            expect(extractLocal115Code(`SSIS-402.${ext}`)).toBe("SSIS-402");
        }
    });

    it("renders templates with leading separator absorption, illegal char cleanup, bracket cleanup, extension safety, and unverified guard", () => {
        const noActorFields = build115TemplateFields("SSIS-001.mp4", {
            code: "SSIS-001",
            title: "标题:非法*字符?",
            actors: [],
            date: "2025-02-03",
        });
        expect(render115Template("${code}-${actor}.mp4", noActorFields)).toBe("SSIS-001.mp4");
        expect(render115Template("${code} [${actor}] - ${title}", noActorFields, { ext: ".mp4" })).toBe("SSIS-001 - 标题 非法 字符.mp4");
        expect(render115Template("${code}-${actor}-${maker}-${year}", noActorFields, { ext: ".mkv" })).toBe("SSIS-001-2025.mkv");

        expect(render115Template("${code}${suffix}", { code: "" }, { verified: false })).toBe("");
        expect(render115Template("${code}${suffix}", noActorFields, { verified: false })).toBe("");
        expect(resolve115FileRename("unknown-video-without-code.mp4", { verified: false })).toEqual({
            rename: false,
            skipped: true,
            reason: "unverified",
            targetName: "unknown-video-without-code.mp4",
            code: "",
        });
    });

    it("supports all 20 MGStage prefix mappings consistently", () => {
        for (const [bare, prefixed] of Object.entries(ONE115_MGSTAGE_PREFIX_MAP)) {
            expect(extractLocal115Code(`${bare}-123.mp4`)).toBe(`${prefixed}-123`);
            expect(extractLocal115Code(`${prefixed}-123.mp4`)).toBe(`${prefixed}-123`);
        }
    });
});

describe("render115DirPath, FC2 layout rules, and dedupe115TargetNames", () => {
    it("deletes empty variable segments and cascades to preceding static category segments", () => {
        const emptyActor = build115TemplateFields("SSIS-402.mp4", { code: "SSIS-402", actor: "", series: "" });
        const withActor = build115TemplateFields("SSIS-402.mp4", { code: "SSIS-402", actor: "三上悠亜", series: "系列1" });

        expect(render115DirPath("云下载/演员/${actor}", emptyActor)).toBe("云下载");
        expect(render115DirPath("云下载/${actor}", emptyActor)).toBe("云下载");
        expect(render115DirPath("云下载/演员/${actor}/${series}", withActor)).toBe("云下载/演员/三上悠亜/系列1");
        expect(render115DirPath("云下载/分类/${actor}/${code}", emptyActor)).toBe("云下载/SSIS-402");
        expect(render115DirPath("云下载/固定_${actor}", emptyActor)).toBe("云下载");
        expect(render115DirPath("云下载/固定_${actor}_${code}", emptyActor)).toBe("云下载/固定_SSIS-402");
    });

    it("strips variables from FC2 directory paths and resolves FC2 folder rules", () => {
        const fc2Fields = build115TemplateFields("FC2-5019077.mp4", {
            actor: "素人",
            maker: "卖家A",
        });
        expect(fc2Fields.code).toBe("FC2-PPV-5019077");
        expect(render115DirPath("云下载/演员/${actor}/${code}", fc2Fields)).toBe("云下载");
        expect(render115DirPath("云下载/${actor}", fc2Fields)).toBe("云下载");

        expect(resolve115Fc2FolderName("FC2-5019077", { videoCount: 2, otherKeepCount: 0, flatten: true })).toBe("FC2-PPV-5019077-CD");
        expect(resolve115Fc2FolderName("FC2-PPV-5019077", { videoCount: 1, otherKeepCount: 0, flatten: true })).toBe("");
        expect(resolve115Fc2FolderName("FC2-PPV-5019077", { videoCount: 1, otherKeepCount: 0, flatten: false })).toBe("FC2-PPV-5019077");
        expect(resolve115Fc2Layout("FC2-5019077", 1, 1, { flatten: true })).toEqual({
            mode: "folder",
            folderName: "FC2-PPV-5019077",
        });
        expect(resolve115Fc2Layout("FC2-5019077", 1, 0, { flatten: true, verified: false })).toEqual({
            mode: "skip",
            folderName: "",
        });
    });

    it("deduplicates colliding target names case-insensitively with .01/.02 before extension and avoids existing files", () => {
        expect(dedupe115TargetNames(["SSIS-402.mp4", "ssis-402.mp4"])).toEqual([
            "SSIS-402.01.mp4",
            "ssis-402.02.mp4",
        ]);
        expect(dedupe115TargetNames(["SSIS-402.mp4"], ["ssis-402.mp4", "SSIS-402.01.mp4"])).toEqual([
            "SSIS-402.02.mp4",
        ]);
        expect(dedupe115TargetNames([
            { id: "a", targetName: "SSIS-402.mp4" },
            { id: "b", targetName: "SSIS-402.mp4" },
            { id: "c", targetName: "SSIS-402-CD2.mp4" },
        ])).toEqual([
            { id: "a", targetName: "SSIS-402.01.mp4" },
            { id: "b", targetName: "SSIS-402.02.mp4" },
            { id: "c", targetName: "SSIS-402-CD2.mp4" },
        ]);
    });
});

describe("preview115Rename backward-compatible extension", () => {
    it("supports extended variables and separator absorption without breaking legacy 4-var templates", () => {
        expect(preview115Rename("SSIS-402-4K-C.mp4", "SSIS-402", {
            template: "${code}-${actor}-${maker}-${year}${suffix}",
            actor: "",
            maker: "S1",
            date: "2024-03-01",
        })).toBe("SSIS-402-S1-2024-4K-C.mp4");

        expect(preview115Rename("SSIS-402-4K-LTX.mp4", "SSIS-402", {
            template: "${code}-${prefix}-${res}-${ltx}-${year}",
            date: "2024-08-15",
        })).toBe("SSIS-402-SSIS-4K-LTX-2024.mp4");

        // Legacy 4-var contract remains unchanged
        expect(preview115Rename("start00657-3-4K-C.mp4", "START-657", {
            template: "${code}/${title}${suffix}",
            title: "START-657 Browser Fixture",
        })).toBe("START-657START-657 Browser Fixture-3-4K-C.mp4");
        expect(preview115Rename("SSIS-402-4K.mp4", "SSIS-402", {
            template: "${code}-${title}[${actors}]${suffix}",
            title: "",
            actors: "ActorA",
        })).toBe("SSIS-402-[ActorA]-4K.mp4");
    });
});

describe("regression tests for round-1 defects", () => {
    it("1) dedupe115TargetNames keeps case-insensitive uniqueness against generated .01/.02 and avoids splitting non-extension dot segments or folders", () => {
        const dedupedBatch = dedupe115TargetNames(["SSIS-402.mp4", "SSIS-402.mp4", "SSIS-402.01.mp4"]);
        expect(new Set(dedupedBatch.map((name) => name.toLowerCase())).size).toBe(3);
        expect(dedupedBatch).toEqual(["SSIS-402.01.mp4", "SSIS-402.02.mp4", "SSIS-402.01.01.mp4"]);

        expect(dedupe115TargetNames(["BRAZZERS.2024.05.09", "BRAZZERS.2024.05.09"])).toEqual([
            "BRAZZERS.2024.05.09.01",
            "BRAZZERS.2024.05.09.02",
        ]);
        expect(dedupe115TargetNames(["SSIS-402.1080p", "SSIS-402.1080p"])).toEqual([
            "SSIS-402.1080p.01",
            "SSIS-402.1080p.02",
        ]);
        expect(dedupe115TargetNames([
            { name: "SSIS-402.mp4", isFolder: true },
            { name: "SSIS-402.mp4", isFolder: true },
        ])).toEqual([
            { name: "SSIS-402.mp4.01", isFolder: true },
            { name: "SSIS-402.mp4.02", isFolder: true },
        ]);
        expect(extractLocal115Code("Brazzers.2024.05.09")).toBe("BRAZZERS.2024.05.09");
        expect(extractLocal115Code("SSIS-402.x265")).toBe("SSIS-402");
    });

    it("2) render115DirPath does not cascade-delete static parent folders when mixed static CJK/Japanese prefix segments become empty", () => {
        const emptyActor = build115TemplateFields("SSIS-402.mp4", { code: "SSIS-402", actor: "" });
        expect(render115DirPath("云下载/分类/前缀_${actor}", emptyActor)).toBe("云下载/分类");
        expect(render115DirPath("云下载/分類/プレフィックス_${actor}", emptyActor)).toBe("云下载/分類");
        expect(render115DirPath("云下载/分类/a_${actor}", emptyActor)).toBe("云下载/分类");
        expect(render115DirPath("云下载/演员/${actor}", emptyActor)).toBe("云下载");
    });

    it("3) stripCodeFromTitle handles unhyphenated zero-padded codes without greedy digit swallowing", () => {
        expect(stripCodeFromTitle("[START-657] 标题", "start00657")).toBe("标题");
        expect(stripCodeFromTitle("[300MIUM-123] 测试标题", "300mium00123")).toBe("测试标题");
    });

    it("4) extractLocal115Code does not hijack numeric-prefixed codes as bare MGS prefixes", () => {
        expect(extractLocal115Code("100STH-123.mp4")).toBe("100STH-123");
        expect(extractLocal115Code("STH-123.mp4")).toBe("420STH-123");
    });

    it("5) detect115SuffixTags enforces word boundaries for English tokens and parses compact resolution + UC/CU/CHS tags", () => {
        expect(detect115SuffixTags("SSIS-402 8GB Love Shack Bleak.mp4", "SSIS-402")).toEqual([]);
        expect(detect115SuffixTags("SSIS-402-4KUC.mp4", "SSIS-402")).toEqual(["C", "4K", "破解"]);
        expect(detect115SuffixTags("SSIS-402-1080PUC.mp4", "SSIS-402")).toEqual(["C", "1080P", "破解"]);
        expect(detect115SuffixTags("SSIS-402-4KCHS.mp4", "SSIS-402")).toEqual(["C", "4K"]);
    });

    it("6) preview115Rename never leaves unexpanded placeholders on empty extended template and extracts 1080P/720P/VR/FPS", () => {
        expect(preview115Rename("SSIS-402.mp4", "SSIS-402", {
            template: "${actor}-${maker}",
            actor: "",
            maker: "",
        })).toBe("SSIS-402.mp4");
        expect(preview115Rename("SSIS-402-1080P-VR-60FPS.mp4", "SSIS-402", {
            template: "${code}-${res}-${vr}-${fps}",
        })).toBe("SSIS-402-1080P-VR-60FPS.mp4");
        expect(preview115Rename("SSIS-402-720P-120FPS.mp4", "SSIS-402", {
            template: "${code}-${res}-${fps}",
        })).toBe("SSIS-402-720P-120FPS.mp4");
    });

    it("7) build115TemplateFields extracts normalized prefix for uncensored aliases and Tokyo-Hot", () => {
        expect(build115TemplateFields("caribbeancom-030324-005.mp4").prefix).toBe("Carib");
        expect(build115TemplateFields("010123-001-1pon.mp4").prefix).toBe("1Pondo");
        expect(build115TemplateFields("pacopacomama-020224-003.mp4").prefix).toBe("Paco");
        expect(build115TemplateFields("040424-002-10musume.mp4").prefix).toBe("10mu");
        expect(build115TemplateFields("heyzo-3123.mp4").prefix).toBe("HEYZO");
        expect(build115TemplateFields("TokyoHot-n1234.mp4").prefix).toBe("Tokyo-Hot");
        expect(build115TemplateFields("Brazzers.2024.05.09.mp4").prefix).toBe("BRAZZERS");
    });

    it("independent verification boundaries: reverse-order dedupe, mixed-case + existingNames, multi-dot folders, FC2 mixed static paths, and legacy preview115Rename", () => {
        const reverseOrder = dedupe115TargetNames(["SSIS-402.01.mp4", "SSIS-402.mp4", "SSIS-402.mp4"]);
        expect(new Set(reverseOrder.map((name) => name.toLowerCase())).size).toBe(3);
        expect(reverseOrder).toEqual(["SSIS-402.01.mp4", "SSIS-402.02.mp4", "SSIS-402.03.mp4"]);

        const mixedWithExisting = dedupe115TargetNames(
            ["SSIS-402.01.mp4", "ssis-402.mp4", "SSIS-402.mp4"],
            ["SSIS-402.02.MP4"],
        );
        expect(new Set(mixedWithExisting.map((name) => name.toLowerCase())).size).toBe(3);
        expect(mixedWithExisting).toEqual(["SSIS-402.01.mp4", "ssis-402.03.mp4", "SSIS-402.04.mp4"]);

        expect(dedupe115TargetNames([
            { name: "Brazzers.2024.05.09.mp4", isFolder: true },
            { name: "Brazzers.2024.05.09.mp4", isFolder: true },
        ])).toEqual([
            { name: "Brazzers.2024.05.09.mp4.01", isFolder: true },
            { name: "Brazzers.2024.05.09.mp4.02", isFolder: true },
        ]);
        expect(dedupe115TargetNames(["SSIS-402.4k", "SSIS-402.4k"])).toEqual(["SSIS-402.4k.01", "SSIS-402.4k.02"]);

        const fc2Fields = build115TemplateFields("FC2-5019077.mp4", { actor: "素人" });
        expect(render115DirPath("云下载/分类/前缀_${actor}", fc2Fields)).toBe("云下载/分类");
        const withActor = build115TemplateFields("SSIS-402.mp4", { code: "SSIS-402", actor: "三上悠亜" });
        expect(render115DirPath("云下载/分类/前缀_${actor}", withActor)).toBe("云下载/分类/前缀_三上悠亜");

        expect(detect115SuffixTags("SSIS-402 8 GB Love Shack Bleak.mp4", "SSIS-402")).toEqual([]);
        expect(detect115SuffixTags("SSIS-402 60 FPS.mp4", "SSIS-402")).toEqual(["60FPS"]);
        expect(detect115SuffixTags("SSIS-402 A Love Story.mp4", "SSIS-402")).toEqual([]);
        expect(detect115SuffixTags("SSIS-402-720PC.mp4", "SSIS-402")).toEqual(["C", "720P"]);
        expect(preview115Rename("SSIS-402-4K-C.mp4", "SSIS-402")).toBe("SSIS-402-4K-C.mp4");
        expect(build115TemplateFields("heydouga-4017-123.mp4").prefix).toBe("HEYDOUGA");
        expect(build115TemplateFields("010123-001-heydouga.mp4").prefix).toBe("Heydouga");
    });
});

describe("regression tests for round-2 bare disc boundary hardening", () => {
    it("rejects space-separated numbers/letters, measurement units, title words, and out-of-range bare disc numbers", () => {
        expect(detect115SuffixTags("SSIS-402 8 GB Love Shack Bleak.mp4", "SSIS-402")).toEqual([]);
        expect(detect115SuffixTags("SSIS-402 60 FPS.mp4", "SSIS-402")).toEqual(["60FPS"]);
        expect(detect115SuffixTags("SSIS-402 A Love Story.mp4", "SSIS-402")).toEqual([]);
        expect(detect115SuffixTags("SSIS-402-8-GB-Love.mp4", "SSIS-402")).not.toContain("cd8");
        expect(detect115SuffixTags("SSIS-402-8-MB-Love.mp4", "SSIS-402")).toEqual([]);
        expect(detect115SuffixTags("SSIS-402-60-FPS.mp4", "SSIS-402")).toEqual([]);
        expect(detect115SuffixTags("SSIS-402-A-Love-Story.mp4", "SSIS-402")).toEqual([]);
        expect(detect115SuffixTags("SSIS-402-12-MIN.mp4", "SSIS-402")).toEqual([]);
        expect(detect115SuffixTags("SSIS-402-0.mp4", "SSIS-402")).toEqual([]);
        expect(detect115SuffixTags("SSIS-402-16.mp4", "SSIS-402")).toEqual([]);
    });

    it("preserves legitimate bare and explicit disc tokens", () => {
        expect(detect115SuffixTags("START-657-3-4K-C.mp4", "START-657")).toEqual(["C", "4K", "cd3"]);
        expect(detect115SuffixTags("SSIS-402-1.mp4", "SSIS-402")).toEqual(["cd1"]);
        expect(detect115SuffixTags("SSIS-402_2.mp4", "SSIS-402")).toEqual(["cd2"]);
        expect(detect115SuffixTags("SSIS-402.1.mp4", "SSIS-402")).toEqual(["cd1"]);
        expect(detect115SuffixTags("SSIS-402-A.mp4", "SSIS-402")).toEqual(["cda"]);
        expect(detect115SuffixTags("SSIS-402-B-C.mp4", "SSIS-402")).toEqual(["C", "cdb"]);
        expect(detect115SuffixTags("SSIS-402-CD2.mp4", "SSIS-402")).toEqual(["cd2"]);
        expect(detect115SuffixTags("SSIS-402 disc 2.mp4", "SSIS-402")).toEqual(["cd2"]);
        expect(detect115SuffixTags("SSIS-402 part 1.mp4", "SSIS-402")).toEqual(["cd1"]);
    });
});

describe("regression tests for round-3 review findings (P1-1, P1-2, P1-3)", () => {
    it("P1-1: extracts leading space-separated explicit disc tokens", () => {
        expect(detect115SuffixTags("CD 2 - SSIS-402.mp4", "SSIS-402")).toEqual(["cd2"]);
        expect(detect115SuffixTags("[CD 2] SSIS-402.mp4", "SSIS-402")).toEqual(["cd2"]);
        expect(detect115SuffixTags("disc 2 - SSIS-402.mp4", "SSIS-402")).toEqual(["cd2"]);
        expect(detect115SuffixTags("CD2 - SSIS-402.mp4", "SSIS-402")).toEqual(["cd2"]);
    });

    it("P1-2: extracts compact resolution+suffix after disc token and preserves C before resolution/fps", () => {
        expect(detect115SuffixTags("SSIS-402-2-1080PUC.mp4", "SSIS-402")).toEqual(["C", "1080P", "破解", "cd2"]);
        expect(detect115SuffixTags("SSIS-402-1-4KUC.mp4", "SSIS-402")).toEqual(["C", "4K", "破解", "cd1"]);
        expect(detect115SuffixTags("SSIS-402-1-C-4K.mp4", "SSIS-402")).toEqual(["C", "4K", "cd1"]);
        expect(detect115SuffixTags("SSIS-402-C-1080P.mp4", "SSIS-402")).toEqual(["C", "1080P"]);
        expect(detect115SuffixTags("SSIS-402-4KUC.mp4", "SSIS-402")).toEqual(["C", "4K", "破解"]);
        expect(detect115SuffixTags("SSIS-402-C-4K.mp4", "SSIS-402")).toEqual(["C", "4K"]);
        expect(detect115SuffixTags("SSIS-402-C-60FPS.mp4", "SSIS-402")).toEqual(["C", "60FPS"]);
        expect(detect115SuffixTags("SSIS-402-C-1.mp4", "SSIS-402")).not.toContain("C");
        expect(detect115SuffixTags("SSIS-402-C1.mp4", "SSIS-402")).not.toContain("C");
    });

    it("P1-3: prevents CJK title words after bare disc token from triggering C or cd*", () => {
        expect(detect115SuffixTags("SSIS-402-1-中文标题.mp4", "SSIS-402")).toEqual([]);
        expect(detect115SuffixTags("SSIS-402-1-中字.mp4", "SSIS-402")).toEqual(["C", "cd1"]);
        expect(detect115SuffixTags("SSIS-402-1-中文.mp4", "SSIS-402")).toEqual(["C", "cd1"]);
        expect(detect115SuffixTags("SSIS-402-1-中文字幕.mp4", "SSIS-402")).toEqual(["C", "cd1"]);
        expect(detect115SuffixTags("SSIS-402-1-破解.mp4", "SSIS-402")).toEqual(["破解", "cd1"]);
    });
});
