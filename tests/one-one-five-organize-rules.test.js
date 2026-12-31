import { describe, expect, it } from "vitest";
import {
    ONE115_ARTWORK_KEYWORDS,
    ONE115_IMAGE_EXTENSIONS,
    ONE115_JUNK_EXTENSIONS,
    ONE115_JUNK_FILE_KEYWORDS,
    ONE115_JUNK_FOLDER_KEYWORDS,
    ONE115_MGSTAGE_PREFIX_MAP,
    ONE115_ORGANIZE_MAX_DEPTH,
    ONE115_ORGANIZE_MAX_FOLDERS,
    ONE115_SUBTITLE_EXTENSIONS,
    ONE115_UNCENSORED_SOURCE_ALIASES,
    ONE115_VIDEO_EXTENSIONS,
    SUFFIX_ORDER,
    aggregate115KeptVideoTags,
    build115TemplateFields,
    buildAlphaDiscContext,
    classify115Item,
    dedupe115TargetNames,
    detect115SuffixTags,
    extractAllLocal115Codes,
    extractLocal115Code,
    extractUniqueParentFolderCode,
    formatDiscToken,
    get115OrganizeReasonLabel,
    isPureNumericDiscPart,
    plan115OrganizeTree,
    render115DirPath,
    render115Template,
    resolve115Fc2FolderName,
    resolve115Fc2Layout,
    resolve115FileRename,
    resolve115OuterFolderName,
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
            titlezh: "作品标题",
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
        })).toBe("SSIS-402-S1-2024-C-4K.mp4");

        expect(preview115Rename("SSIS-402-4K-LTX.mp4", "SSIS-402", {
            template: "${code}-${prefix}-${res}-${ltx}-${year}",
            date: "2024-08-15",
        })).toBe("SSIS-402-SSIS-4K-LTX-2024.mp4");

        // All templates share canonical suffix order, code stripping, and separator absorption
        expect(preview115Rename("start00657-3-4K-C.mp4", "START-657", {
            template: "${code}/${title}${suffix}",
            title: "START-657 Browser Fixture",
        })).toBe("START-657 Browser Fixture-C-4K-cd3.mp4");
        expect(preview115Rename("SSIS-402-4K.mp4", "SSIS-402", {
            template: "${code}-${title}[${actors}]${suffix}",
            title: "",
            actors: "ActorA",
        })).toBe("SSIS-402[ActorA]-4K.mp4");
    });
});

describe("dedupe, path rendering, code extraction, and suffix regressions", () => {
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

    it("4b) extractLocal115Code recognizes single-digit numeric-prefixed codes while rejecting resolution and quality false positives", () => {
        expect(extractLocal115Code("3dsvr-1998")).toBe("3DSVR-1998");
        expect(extractLocal115Code("3DSVR-0395.mp4")).toBe("3DSVR-0395");
        expect(extractLocal115Code("第一會所新片@SIS001@(SOD)(3DSVR-0395)标题.mp4")).toBe("3DSVR-0395");
        expect(extractLocal115Code("4KUHD-1080P 3dsvr-1998.mp4")).toBe("3DSVR-1998");

        for (const noise of [
            "4K-1080P",
            "4K688",
            "4KUHD-1080P",
            "4KUHD-123",
            "4KHEVC-123",
            "4KAV-123",
            "3DHD-1080P",
            "2DVR-720P",
            "2DVR-2024",
            "1080P-2024",
            "3D-1080P",
            "4K.2160P",
            "60FPS-1080",
            "100ABC-1080P",
        ]) {
            expect(extractLocal115Code(noise), noise).toBe("");
        }
    });

    it("4c) extractLocal115Code guards additional quality prefixes while preserving legitimate single-digit prefixed codes", () => {
        expect(extractLocal115Code("3DSVR-0395")).toBe("3DSVR-0395");
        expect(extractLocal115Code("1STH-123.mp4")).toBe("1STH-123");
        expect(extractLocal115Code("1PONDO-123.mp4")).toBe("1PONDO-123");
        expect(extractLocal115Code("1PON-123.mp4")).toBe("1PON-123");

        for (const noise of [
            "1X265-1080P",
            "8K-2160",
            "1HD-123",
            "2FHD-123",
            "3UHD-123",
            "4SD-123",
            "5VR-123",
            "4KMKV-123",
            "4KAVC-123",
        ]) {
            expect(extractLocal115Code(noise), noise).toBe("");
        }
    });

    it("4d) extractLocal115Code skips compact 4K/3D codec tags (x264/x265/h264/h265) without shadowing real codes", () => {
        expect(extractLocal115Code("SSIS-402.4Kx264.mp4")).toBe("SSIS-402");
        expect(extractLocal115Code("SSIS-402-4Kx264.mp4")).toBe("SSIS-402");
        expect(extractLocal115Code("SSIS-402 [4Kx264].mp4")).toBe("SSIS-402");
        expect(extractLocal115Code("AVSA-472.4Kx264.mp4")).toBe("AVSA-472");
        expect(extractLocal115Code("SSIS-402.4Kx265.1080p.mp4")).toBe("SSIS-402");
        expect(extractLocal115Code("SSIS-402.4Kh264.mp4")).toBe("SSIS-402");
        expect(extractLocal115Code("SSIS-402.4Kh265.mp4")).toBe("SSIS-402");
        expect(extractLocal115Code("4Kx264-1080P")).toBe("");
        expect(extractLocal115Code("3dsvr-1998.4Kx264.mp4")).toBe("3DSVR-1998");
        expect(extractLocal115Code("4KUHD-1080P 3dsvr-1998.mp4")).toBe("3DSVR-1998");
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
        expect(preview115Rename("SSIS-402-4K-C.mp4", "SSIS-402")).toBe("SSIS-402-C-4K.mp4");
        expect(build115TemplateFields("heydouga-4017-123.mp4").prefix).toBe("HEYDOUGA");
        expect(build115TemplateFields("010123-001-heydouga.mp4").prefix).toBe("Heydouga");
    });
});

describe("bare disc boundary hardening regressions", () => {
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
        expect(detect115SuffixTags("SSIS-402-A.mp4", "SSIS-402")).toEqual(["cd1"]);
        expect(detect115SuffixTags("SSIS-402-B-C.mp4", "SSIS-402")).toEqual(["C", "cd2"]);
        expect(detect115SuffixTags("SSIS-402-CD2.mp4", "SSIS-402")).toEqual(["cd2"]);
        expect(detect115SuffixTags("SSIS-402 disc 2.mp4", "SSIS-402")).toEqual(["cd2"]);
        expect(detect115SuffixTags("SSIS-402 part 1.mp4", "SSIS-402")).toEqual(["cd1"]);
    });
});

describe("disc token boundary and suffix extraction regressions", () => {
    it("extracts leading space-separated explicit disc tokens", () => {
        expect(detect115SuffixTags("CD 2 - SSIS-402.mp4", "SSIS-402")).toEqual(["cd2"]);
        expect(detect115SuffixTags("[CD 2] SSIS-402.mp4", "SSIS-402")).toEqual(["cd2"]);
        expect(detect115SuffixTags("disc 2 - SSIS-402.mp4", "SSIS-402")).toEqual(["cd2"]);
        expect(detect115SuffixTags("CD2 - SSIS-402.mp4", "SSIS-402")).toEqual(["cd2"]);
    });

    it("extracts compact resolution+suffix after disc token and preserves C before resolution/fps", () => {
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

    it("prevents CJK title words after bare disc token from triggering C or cd*", () => {
        expect(detect115SuffixTags("SSIS-402-1-中文标题.mp4", "SSIS-402")).toEqual([]);
        expect(detect115SuffixTags("SSIS-402-1-中字.mp4", "SSIS-402")).toEqual(["C", "cd1"]);
        expect(detect115SuffixTags("SSIS-402-1-中文.mp4", "SSIS-402")).toEqual(["C", "cd1"]);
        expect(detect115SuffixTags("SSIS-402-1-中文字幕.mp4", "SSIS-402")).toEqual(["C", "cd1"]);
        expect(detect115SuffixTags("SSIS-402-1-破解.mp4", "SSIS-402")).toEqual(["破解", "cd1"]);
    });
});

describe("organize cleanup constants and classify115Item 6-level priority", () => {
    it("exports frozen cleanup constants with exact counts and values", () => {
        expect(ONE115_ORGANIZE_MAX_DEPTH).toBe(4);
        expect(ONE115_ORGANIZE_MAX_FOLDERS).toBe(40);
        expect(ONE115_IMAGE_EXTENSIONS).toEqual(["jpg", "jpeg"]);
        expect(Object.isFrozen(ONE115_IMAGE_EXTENSIONS)).toBe(true);
        expect(ONE115_ARTWORK_KEYWORDS).toHaveLength(19);
        expect(ONE115_JUNK_FILE_KEYWORDS).toHaveLength(20);
        expect(ONE115_JUNK_FOLDER_KEYWORDS).toEqual(["#論壇文宣", "#宣傳文本", "#文宣"]);
        expect(ONE115_JUNK_EXTENSIONS).toHaveLength(50);
        expect(Object.isFrozen(ONE115_ARTWORK_KEYWORDS)).toBe(true);
        expect(Object.isFrozen(ONE115_JUNK_FILE_KEYWORDS)).toBe(true);
        expect(Object.isFrozen(ONE115_JUNK_FOLDER_KEYWORDS)).toBe(true);
        expect(Object.isFrozen(ONE115_JUNK_EXTENSIONS)).toBe(true);
        expect(get115OrganizeReasonLabel("keep-subtitled-small-video")).toBeTruthy();
    });

    it("1) permanently preserves all external subtitle extensions even with ad-like words", () => {
        for (const ext of ONE115_SUBTITLE_EXTENSIONS) {
            const res = classify115Item({ name: `SSIS-402.${ext}`, size: 120 });
            expect(res.keep).toBe(true);
            expect(res.reason).toBe("subtitle");
            expect(res.category).toBe("subtitle");
            expect(Object.isFrozen(res)).toBe(true);
        }
        const noisySub = classify115Item({ name: "最新地址-SSIS-402.srt", size: 64 });
        expect(noisySub).toMatchObject({ keep: true, reason: "subtitle", category: "subtitle" });
    });

    it("2) matches all 20 junk file keywords with space-AND and quoted exact phrase semantics above videos/images/sub-protection", () => {
        const keywordSamples = [
            "最新地址.txt",
            "最新网址发布.html",
            "论坛地址集合.url",
            "永久地址收藏.htm",
            "地址发布页.nfo",
            "扫码_马上_安装.mp4",
            "请扫码下载App.png",
            "免費_掃碼_領取.jpg",
            "澳门皇室赌场欢迎您.mp4",
            "皇冠娱乐赌场注册.avi",
            "免费18禁手游下载.apk",
            "免费黄游手游合集.exe",
            "在线影城入口.url",
            "秀场美女小视频.mp4",
            "裸秀女主播免费看.mp4",
            "第一会所官方宣传片.mp4",
            "sis 影视联盟出品.mp4",
            "最 新 位 址 獲 取.txt",
            "社 區 最 新 情 報.nfo",
            "聚 合 全 網 H 直 播.html",
        ];
        expect(keywordSamples).toHaveLength(20);
        for (const name of keywordSamples) {
            const result = classify115Item({ name, size: 1024 * 1024 });
            expect(result).toMatchObject({ keep: false, reason: "ad-keyword" });
        }

        // Partial words for space-AND or broken spacing for quoted exact phrase must NOT trigger ad-keyword
        expect(classify115Item({ name: "请扫码查看SSIS-402.mp4", size: 300 * 1024 * 1024 })).toMatchObject({
            keep: true,
            reason: "keep",
        });
        expect(classify115Item({ name: "最新位址獲取-SSIS-402.mp4", size: 300 * 1024 * 1024 })).toMatchObject({
            keep: true,
            reason: "keep",
        });

        // Ad-keyword beats hard subtitles and sibling subtitle protection for small videos
        const adSmallVideo = classify115Item(
            { name: "SIS 影视联盟 SSIS-402-C.mp4", size: 10 * 1024 * 1024 },
            { minSizeMb: 150, hasHardSub: true, siblingSubtitles: ["SSIS-402.srt"] },
        );
        expect(adSmallVideo).toMatchObject({ keep: false, reason: "ad-keyword" });
    });

    it("3) classifies jpg/jpeg into ad-image, image-code (stripping code first), artwork (word-bounded), and image-no-code", () => {
        // Code containing 1024 or QR must be stripped before checking ad markers
        expect(classify115Item({ name: "ABP-1024.jpg" })).toMatchObject({
            keep: true,
            reason: "image-code",
            code: "ABP-1024",
        });
        expect(classify115Item({ name: "QR-001.jpeg" })).toMatchObject({
            keep: true,
            reason: "image-code",
            code: "QR-001",
        });
        expect(classify115Item({ name: "1024.com@SSIS-402.jpg" })).toMatchObject({
            keep: true,
            reason: "image-code",
            code: "SSIS-402",
        });
        expect(classify115Item({ name: "010123-1024-1pon.jpg" })).toMatchObject({
            keep: true,
            reason: "image-code",
            code: "010123_1024-1Pondo",
        });
        expect(classify115Item({ name: "FC2-PPV-1024567.jpg" })).toMatchObject({
            keep: true,
            reason: "image-code",
            code: "FC2-PPV-1024567",
        });

        // Ad images with 1024 / 2048 / qr outside code
        expect(classify115Item({ name: "SSIS-402_1024.jpg" })).toMatchObject({ keep: false, reason: "ad-image" });
        expect(classify115Item({ name: "promo_2048.jpeg" })).toMatchObject({ keep: false, reason: "ad-image" });
        expect(classify115Item({ name: "qrcode_bonus.jpg" })).toMatchObject({ keep: false, reason: "ad-image" });
        expect(classify115Item({ name: "SSIS-402-QR.jpg" })).toMatchObject({ keep: false, reason: "ad-image" });

        // Artwork keywords (19 words) + word boundary check
        for (const token of ONE115_ARTWORK_KEYWORDS) {
            expect(classify115Item({ name: `${token}-01.jpg` })).toMatchObject({
                keep: true,
                reason: "artwork",
            });
        }
        expect(classify115Item({ name: "discover-nature.jpg" })).toMatchObject({
            keep: false,
            reason: "image-no-code",
        });
        expect(classify115Item({ name: "square-photo.jpg" })).toMatchObject({
            keep: false,
            reason: "image-no-code",
        });
        expect(classify115Item({ name: "random_junk_pic.jpeg" })).toMatchObject({
            keep: false,
            reason: "image-no-code",
        });
    });

    it("4) rejects all non-video junk extensions as not-video", () => {
        for (const ext of ONE115_JUNK_EXTENSIONS) {
            expect(classify115Item({ name: `SSIS-402.${ext}` })).toMatchObject({
                keep: false,
                reason: "not-video",
            });
        }
    });

    it("5) enforces small-video subtitle protection (sibling code/stem & hard-sub) without false-protecting unrelated codes", () => {
        const mb = 1024 * 1024;
        // Small video with matching-code sibling subtitle (after watermark stripping) -> protected
        expect(classify115Item(
            { name: "SSIS-402.mp4", size: 50 * mb },
            { minSizeMb: 150, siblingSubtitles: ["4k.me@SSIS-402.chs.srt"] },
        )).toMatchObject({ keep: true, reason: "keep-subtitled-small-video", code: "SSIS-402" });

        // Small video without code, matching stem sibling subtitle -> protected
        expect(classify115Item(
            { name: "特典访谈.mp4", size: 30 * mb },
            { minSizeMb: 150, siblingSubtitles: ["特典访谈.ASS"] },
        )).toMatchObject({ keep: true, reason: "keep-subtitled-small-video" });

        // Small video with hard-sub tag (-C / -UC / 中字) or explicit hasHardSub -> protected
        expect(classify115Item({ name: "SSIS-402-UC.mp4", size: 40 * mb }, { minSizeMb: 150 }))
            .toMatchObject({ keep: true, reason: "keep-subtitled-small-video" });
        expect(classify115Item({ name: "SSIS-402-中字.mp4", size: 40 * mb }, { minSizeMb: 150 }))
            .toMatchObject({ keep: true, reason: "keep-subtitled-small-video" });
        expect(classify115Item({ name: "bonus-clip.mp4", size: 20 * mb }, { minSizeMb: 150, hasHardSub: true }))
            .toMatchObject({ keep: true, reason: "keep-subtitled-small-video" });

        // Small video with NO subtitle and NO matching sibling -> too-small
        expect(classify115Item({ name: "SSIS-402-1-中文标题.mp4", size: 40 * mb }, { minSizeMb: 150 }))
            .toMatchObject({ keep: false, reason: "too-small" });
        // Unrelated sibling subtitle in same folder must NOT protect
        expect(classify115Item(
            { name: "SSIS-402.mp4", size: 40 * mb },
            { minSizeMb: 150, siblingSubtitles: ["ABC-123.srt"], expectedCode: "ABC-123" },
        )).toMatchObject({ keep: false, reason: "too-small" });
        expect(classify115Item(
            { name: "bonus.mp4", size: 40 * mb },
            { minSizeMb: 150, siblingSubtitles: ["ABC-123.srt"], expectedCode: "ABC-123" },
        )).toMatchObject({ keep: false, reason: "too-small" });

        // Large video, minSizeMb=0, or size=0 -> keep / no-code
        expect(classify115Item({ name: "SSIS-402.mp4", size: 150 * mb }, { minSizeMb: 150 }))
            .toMatchObject({ keep: true, reason: "keep", code: "SSIS-402" });
        expect(classify115Item({ name: "unknown-video.mp4", size: 150 * mb }, { minSizeMb: 150 }))
            .toMatchObject({ keep: true, reason: "no-code" });
        expect(classify115Item({ name: "SSIS-402.mp4", size: 10 * mb }, { minSizeMb: 0 }))
            .toMatchObject({ keep: true, reason: "keep" });
        expect(classify115Item({ name: "SSIS-402.mp4", size: 0 }, { minSizeMb: 150 }))
            .toMatchObject({ keep: true, reason: "keep" });
    });

    it("6) conservatively preserves unknown or extensionless files", () => {
        expect(classify115Item({ name: "custom-data.mystery" })).toMatchObject({
            keep: true,
            reason: "unknown",
            category: "unknown",
        });
        expect(classify115Item({ name: "README_NO_EXT" })).toMatchObject({
            keep: true,
            reason: "unknown",
            category: "unknown",
        });
    });

    it("ignores extensionless entries in siblingSubtitles when protecting small videos", () => {
        const mb = 1024 * 1024;
        expect(classify115Item(
            { name: "SSIS-402.mp4", size: 40 * mb },
            { minSizeMb: 150, siblingSubtitles: ["SSIS-402"] },
        )).toMatchObject({
            keep: false,
            reason: "too-small",
            code: "SSIS-402",
        });
    });
});

describe("plan115OrganizeTree recursive planning, folding, safety lock, and flattenPlan", () => {
    const MB = 1024 * 1024;

    it("enforces maxDepth=4 by scanning depth 4 files while conservatively preserving depth > 4 subfolders", () => {
        const tree = {
            id: "root",
            name: "SSIS-402",
            entries: [
                { id: "v1", name: "SSIS-402.mp4", size: 500 * MB },
                {
                    id: "d1",
                    name: "level1",
                    isFolder: true,
                    entries: [
                        {
                            id: "d2",
                            name: "level2",
                            isFolder: true,
                            entries: [
                                {
                                    id: "d3",
                                    name: "level3",
                                    isFolder: true,
                                    entries: [
                                        {
                                            id: "d4",
                                            name: "level4",
                                            isFolder: true,
                                            entries: [
                                                { id: "j4", name: "readme.txt", size: 100 },
                                                {
                                                    id: "d5",
                                                    name: "level5-unscanned",
                                                    isFolder: true,
                                                    entries: [
                                                        { id: "j5", name: "should-not-scan.txt", size: 100 },
                                                    ],
                                                },
                                            ],
                                        },
                                    ],
                                },
                            ],
                        },
                    ],
                },
            ],
        };

        const plan = plan115OrganizeTree(tree, { minSizeMb: 150 });
        expect(Object.isFrozen(plan)).toBe(true);
        expect(Object.isFrozen(plan.stats)).toBe(true);
        expect(plan.stats.scannedFolders).toBe(4);
        expect(plan.stats.maxDepthVisited).toBe(4);
        expect(plan.stats.truncated).toBe(true);
        expect(plan.stats.maxDepthReached).toBe(true);
        expect(plan.stats.maxFoldersReached).toBe(false);
        expect(plan.stats.totalFiles).toBe(2);
        // level4 junk file is collected, level5 subfolder is preserved without expanding, and level1..4 are NOT folded
        expect(plan.junk.map((item) => item.name)).toEqual(["readme.txt"]);
        expect(plan.keeps.map((item) => item.name)).toEqual(["SSIS-402.mp4", "level5-unscanned"]);
        expect(plan.keeps.find((item) => item.name === "level5-unscanned")).toMatchObject({
            isFolder: true,
            reason: "truncated-keep",
            truncated: true,
        });
    });

    it("enforces maxFolders=40 and conservatively preserves folders beyond the 40th", () => {
        const folders = Array.from({ length: 42 }, (_, idx) => ({
            id: `dir-${idx + 1}`,
            name: `sub-${idx + 1}`,
            isFolder: true,
            entries: [{ id: `f-${idx + 1}`, name: `junk-${idx + 1}.txt`, size: 100 }],
        }));
        const tree = { id: "root", name: "Batch", entries: folders };

        const plan = plan115OrganizeTree(tree);
        expect(plan.stats.scannedFolders).toBe(40);
        expect(plan.stats.truncated).toBe(true);
        expect(plan.stats.maxFoldersReached).toBe(true);
        expect(plan.stats.maxDepthReached).toBe(false);
        expect(plan.junk).toHaveLength(40);
        expect(plan.junk.every((item) => item.isFolder && item.reason === "junk-folder")).toBe(true);
        expect(plan.keeps.map((item) => item.name)).toEqual(["sub-41", "sub-42"]);
        expect(plan.cleanupBlocked).toBe(false);
    });

    it("treats all 3 ad folder keywords (with or without leading # and simplified variants) as junk-folder without scanning inside", () => {
        const tree = {
            id: "root",
            name: "SSIS-402",
            entries: [
                { id: "main", name: "SSIS-402.mp4", size: 500 * MB },
                {
                    id: "jf1",
                    name: "#論壇文宣",
                    isFolder: true,
                    entries: [{ id: "inside-1", name: "inside-keep.mp4", size: 500 * MB }],
                },
                {
                    id: "jf2",
                    name: "#宣傳文本",
                    isFolder: true,
                    entries: [{ id: "inside-2", name: "inside-2.txt", size: 10 }],
                },
                {
                    id: "jf3",
                    name: "文宣",
                    isFolder: true,
                    entries: [],
                },
                {
                    id: "jf4",
                    name: "论坛文宣",
                    isFolder: true,
                    entries: [],
                },
            ],
        };

        const plan = plan115OrganizeTree(tree, { minSizeMb: 150 });
        expect(plan.stats.totalFiles).toBe(1);
        expect(plan.keeps.map((item) => item.name)).toEqual(["SSIS-402.mp4"]);
        expect(plan.junk.map((item) => item.name)).toEqual(["#論壇文宣", "#宣傳文本", "文宣", "论坛文宣"]);
        expect(plan.junk.every((item) => item.isFolder && item.reason === "junk-folder")).toBe(true);
    });

    it("folds non-truncated pure-junk subfolders into junk-folder without duplicating inner junk, preserves mixed/empty folders, and enforces sibling subtitle isolation per folder", () => {
        const tree = {
            id: "root",
            name: "SSIS-402",
            entries: [
                { id: "main", name: "SSIS-402.mp4", size: 500 * MB },
                {
                    id: "pure-junk-dir",
                    name: "AdsBundle",
                    isFolder: true,
                    entries: [
                        { id: "j1", name: "最新地址.txt", size: 100 },
                        {
                            id: "nested-junk",
                            name: "MoreAds",
                            isFolder: true,
                            entries: [{ id: "j2", name: "banner.png", size: 200 }],
                        },
                    ],
                },
                {
                    id: "mixed-dir",
                    name: "Extras",
                    isFolder: true,
                    entries: [
                        { id: "small-sub", name: "SSIS-402-extra.mp4", size: 20 * MB },
                        { id: "sub-file", name: "SSIS-402-extra.srt", size: 5 * 1024 },
                        { id: "mixed-junk", name: "promo.url", size: 50 },
                    ],
                },
                {
                    id: "empty-dir",
                    name: "EmptyFolder",
                    isFolder: true,
                    entries: [],
                },
            ],
        };

        const plan = plan115OrganizeTree(tree, { minSizeMb: 150 });
        expect(plan.keeps.map((item) => item.name)).toEqual([
            "SSIS-402.mp4",
            "SSIS-402-extra.mp4",
            "SSIS-402-extra.srt",
        ]);
        // pure-junk-dir collapses to 1 junk-folder with foldedCount=2; mixed-dir does NOT collapse and exposes promo.url; empty-dir is NOT deleted
        expect(plan.junk).toHaveLength(2);
        expect(plan.junk[0]).toMatchObject({
            name: "AdsBundle",
            isFolder: true,
            reason: "junk-folder",
            foldedCount: 2,
        });
        expect(plan.junk[1]).toMatchObject({
            name: "promo.url",
            isFolder: false,
            reason: "not-video",
        });
    });

    it("triggers cleanupBlocked safety lock when keeps is empty and junk is non-empty, blocking flattenPlan", () => {
        const tree = {
            id: "root",
            name: "OnlyJunk",
            entries: [
                { id: "j1", name: "too-small.mp4", size: 10 * MB },
                {
                    id: "jdir",
                    name: "JunkSub",
                    isFolder: true,
                    entries: [{ id: "j2", name: "readme.nfo", size: 100 }],
                },
            ],
        };

        const plan = plan115OrganizeTree(tree, { minSizeMb: 150, flatten: true });
        expect(plan.keeps).toHaveLength(0);
        expect(plan.junk).toHaveLength(2);
        expect(plan.cleanupBlocked).toBe(true);
        expect(plan.cleanupBlockReason).toBe("cleanup-would-empty-target");
        expect(plan.flattenPlan).toEqual({
            enabled: false,
            reason: "cleanup-blocked",
            moves: [],
            removeSourceFolder: false,
        });
    });

    it("generates flattenPlan moves (keep_both for files, merge for kept folders, excluding junk/junk-folders) and skips flat/merged/fc2-cd/disabled", () => {
        const tree = {
            id: "root",
            name: "SSIS-402",
            entries: [
                { id: "v1", name: "SSIS-402.mp4", size: 500 * MB },
                { id: "s1", name: "SSIS-402.srt", size: 1024 },
                { id: "j1", name: "最新网址.url", size: 128 },
                {
                    id: "sub-keep",
                    name: "SubKeep",
                    isFolder: true,
                    entries: [
                        { id: "v2", name: "SSIS-402-CD2.mp4", size: 400 * MB },
                        { id: "j2", name: "ad.txt", size: 50 },
                    ],
                },
                {
                    id: "sub-junk",
                    name: "SubJunk",
                    isFolder: true,
                    entries: [{ id: "j3", name: "only-junk.txt", size: 50 }],
                },
                {
                    id: "ad-folder",
                    name: "#文宣",
                    isFolder: true,
                    entries: [],
                },
            ],
        };

        const enabledPlan = plan115OrganizeTree(tree, { minSizeMb: 150, flatten: true, kind: "folder" });
        expect(enabledPlan.cleanupBlocked).toBe(false);
        expect(enabledPlan.flattenPlan.enabled).toBe(true);
        expect(enabledPlan.flattenPlan.removeSourceFolder).toBe(true);
        expect(enabledPlan.flattenPlan.moves.map((m) => ({ name: m.name, isFolder: m.isFolder, conflictPolicy: m.conflictPolicy }))).toEqual([
            { name: "SSIS-402.mp4", isFolder: false, conflictPolicy: "keep_both" },
            { name: "SSIS-402.srt", isFolder: false, conflictPolicy: "keep_both" },
            { name: "SubKeep", isFolder: true, conflictPolicy: "merge" },
        ]);

        expect(plan115OrganizeTree(tree, { flatten: false }).flattenPlan).toMatchObject({
            enabled: false,
            reason: "disabled",
            moves: [],
            removeSourceFolder: false,
        });
        expect(plan115OrganizeTree(tree, { flatten: true, kind: "flat" }).flattenPlan).toMatchObject({
            enabled: false,
            reason: "flat-target",
            moves: [],
            removeSourceFolder: false,
        });
        expect(plan115OrganizeTree(tree, { flatten: true, kind: "merged" }).flattenPlan).toMatchObject({
            enabled: false,
            reason: "merged-target",
            moves: [],
            removeSourceFolder: false,
        });

        // FC2 multi-video <FC2>-CD layout coordination prevents destructive flattening
        const fc2MultiTree = {
            id: "fc2-root",
            name: "FC2-PPV-5019077-CD",
            entries: [
                { id: "fc2-1", name: "FC2-PPV-5019077-1.mp4", size: 400 * MB },
                { id: "fc2-2", name: "FC2-PPV-5019077-2.mp4", size: 400 * MB },
            ],
        };
        const fc2CdPlan = plan115OrganizeTree(fc2MultiTree, {
            flatten: true,
            expectedCode: "FC2-PPV-5019077",
        });
        expect(fc2CdPlan.flattenPlan).toMatchObject({
            enabled: false,
            reason: "fc2-cd-folder",
            moves: [],
            removeSourceFolder: false,
        });
    });

    it("optionally computes deduped rename previews per directory when renameTemplate is supplied and supports children alias", () => {
        const tree = {
            id: "root",
            name: "SSIS-402",
            children: [
                { id: "v1", name: "4k.me@SSIS-402.mp4", size: 500 * MB },
                { id: "v2", name: "SSIS-402-4K.mp4", size: 500 * MB },
                { id: "s-root", name: "SSIS-402.srt", size: 1024 },
                {
                    id: "sub",
                    name: "Sub",
                    isFolder: true,
                    children: [
                        { id: "v3", name: "SSIS-402.mp4", size: 500 * MB },
                        { id: "small-in-sub", name: "SSIS-402-extra.mp4", size: 20 * MB },
                    ],
                },
            ],
        };
        const withoutTemplate = plan115OrganizeTree(tree, { minSizeMb: 150 });
        expect(withoutTemplate.renames).toEqual([]);
        // Root subtitle does NOT cross-protect small video inside Sub/
        expect(withoutTemplate.junk.map((item) => item.name)).toEqual(["SSIS-402-extra.mp4"]);

        const withTemplate = plan115OrganizeTree(tree, {
            minSizeMb: 150,
            renameTemplate: "${code}",
            meta: { code: "SSIS-402" },
        });
        expect(withTemplate.renames.map((item) => ({ path: item.path, targetName: item.targetName }))).toEqual([
            { path: "4k.me@SSIS-402.mp4", targetName: "SSIS-402.01.mp4" },
            { path: "SSIS-402-4K.mp4", targetName: "SSIS-402.02.mp4" },
            { path: "SSIS-402.srt", targetName: "SSIS-402.srt" },
            { path: "Sub/SSIS-402.mp4", targetName: "SSIS-402.mp4" },
        ]);
    });

    it("skips renaming category=unknown / extensionless files in rename previews and prevents collision with existing unknown names", () => {
        const tree = {
            id: "root",
            name: "SSIS-402",
            entries: [
                { id: "v1", name: "SSIS-402.mp4", size: 500 * MB },
                { id: "u1", name: "README_NO_EXT", size: 1024 },
                { id: "u2", name: "custom-data.mystery", size: 2048 },
                { id: "u3", name: "SSIS-402", size: 1024 },
            ],
        };

        const plan = plan115OrganizeTree(tree, {
            minSizeMb: 150,
            renameTemplate: "${code}${suffix}",
            meta: { code: "SSIS-402" },
        });
        expect(plan.renames.map((item) => ({
            originalName: item.originalName,
            targetName: item.targetName,
            rename: item.rename,
            skipped: item.skipped,
            reason: item.reason,
        }))).toEqual([
            { originalName: "README_NO_EXT", targetName: "README_NO_EXT", rename: false, skipped: true, reason: "unknown" },
            { originalName: "custom-data.mystery", targetName: "custom-data.mystery", rename: false, skipped: true, reason: "unknown" },
            { originalName: "SSIS-402", targetName: "SSIS-402", rename: false, skipped: true, reason: "unknown" },
            { originalName: "SSIS-402.mp4", targetName: "SSIS-402.mp4", rename: false, skipped: false, reason: "" },
        ]);
    });

    it("isolates files with distinct extracted codes from mismatched meta while preserving meta for matching or codeless companion files", () => {
        const tree = {
            id: "root",
            name: "MixedCodes",
            entries: [
                { id: "v1", name: "SSIS-402.mp4", size: 500 * MB },
                { id: "v2", name: "ABP-123.mp4", size: 500 * MB },
                { id: "s1", name: "subtitle.srt", size: 1024 },
                { id: "img1", name: "poster.jpg", size: 10240 },
            ],
        };

        const plan = plan115OrganizeTree(tree, {
            minSizeMb: 150,
            renameTemplate: "${code}${suffix} - ${actor} - ${title}",
            meta: {
                code: "SSIS-402",
                actor: "三上悠亚",
                title: "作品A",
            },
        });
        expect(plan.renames.map((item) => ({
            originalName: item.originalName,
            targetName: item.targetName,
            code: item.code,
            rename: item.rename,
        }))).toEqual([
            { originalName: "SSIS-402.mp4", targetName: "SSIS-402 - 三上悠亚 - 作品A.mp4", code: "SSIS-402", rename: true },
            { originalName: "ABP-123.mp4", targetName: "ABP-123.mp4", code: "ABP-123", rename: false },
            { originalName: "subtitle.srt", targetName: "SSIS-402-C - 三上悠亚 - 作品A.srt", code: "SSIS-402", rename: true },
            { originalName: "poster.jpg", targetName: "SSIS-402-poster - 三上悠亚 - 作品A.jpg", code: "SSIS-402", rename: true },
        ]);

        const simplePlan = plan115OrganizeTree({
            id: "root-simple",
            name: "MixedSimple",
            entries: [
                { id: "v1", name: "SSIS-402.mp4", size: 500 * MB },
                { id: "v2", name: "ABP-123.mp4", size: 500 * MB },
            ],
        }, {
            minSizeMb: 150,
            renameTemplate: "${code}${suffix}",
            meta: { code: "SSIS-402", actor: "三上悠亚", title: "作品A" },
        });
        expect(simplePlan.renames.map((item) => ({
            originalName: item.originalName,
            targetName: item.targetName,
            rename: item.rename,
        }))).toEqual([
            { originalName: "SSIS-402.mp4", targetName: "SSIS-402.mp4", rename: false },
            { originalName: "ABP-123.mp4", targetName: "ABP-123.mp4", rename: false },
        ]);
    });

    it("blocks flattenPlan with reason=unverified when options.verified === false (including FC2 folders)", () => {
        const normalTree = {
            id: "root",
            name: "UnknownMovie",
            entries: [
                { id: "v1", name: "movie.mp4", size: 500 * MB },
            ],
        };
        expect(plan115OrganizeTree(normalTree, {
            flatten: true,
            verified: false,
        }).flattenPlan).toEqual({
            enabled: false,
            reason: "unverified",
            moves: [],
            removeSourceFolder: false,
        });

        const fc2MultiTree = {
            id: "fc2-root",
            name: "FC2-PPV-5019077-CD",
            entries: [
                { id: "fc2-1", name: "FC2-PPV-5019077-1.mp4", size: 400 * MB },
                { id: "fc2-2", name: "FC2-PPV-5019077-2.mp4", size: 400 * MB },
            ],
        };
        expect(plan115OrganizeTree(fc2MultiTree, {
            flatten: true,
            verified: false,
            expectedCode: "FC2-PPV-5019077",
        }).flattenPlan).toEqual({
            enabled: false,
            reason: "unverified",
            moves: [],
            removeSourceFolder: false,
        });
    });
});

describe("titlezh template support across organize rules", () => {
    it("populates titlezh in build115TemplateFields and renders rename, folder, and dir-path templates", () => {
        const fieldsWithZh = build115TemplateFields("SSIS-402-4K.mp4", {
            code: "SSIS-402",
            title: "SSIS-402 日本語タイトル",
            titleZh: "[SSIS-402] 中文译文:\n第二行",
            actor: "演员甲",
        });
        expect(fieldsWithZh.titlezh).toBe("中文译文 第二行");
        expect(fieldsWithZh.title).toBe("日本語タイトル");

        expect(resolve115FileRename("SSIS-402-4K.mp4", {
            code: "SSIS-402",
            title: "日本語タイトル",
            titleZh: "SSIS-402 中文译文",
        }, { template: "${code}-${titlezh}${suffix}" })).toEqual({
            rename: true,
            skipped: false,
            reason: "",
            targetName: "SSIS-402-中文译文-4K.mp4",
            code: "SSIS-402",
        });

        expect(render115Template("${code} - ${titlezh}", fieldsWithZh)).toBe("SSIS-402 - 中文译文 第二行");
        expect(render115DirPath("云下载/${actor}/${code}-${titlezh}", fieldsWithZh)).toBe("云下载/演员甲/SSIS-402-中文译文 第二行");
    });

    it("falls back to cleaned original title, truncates at 60 code points, and absorbs separators when both are empty", () => {
        const longZh = `SSIS-402 ${"译".repeat(70)}`;
        const longFields = build115TemplateFields("SSIS-402.mp4", {
            code: "SSIS-402",
            title: "原".repeat(70),
            titleZh: longZh,
        });
        expect(longFields.titlezh).toBe("译".repeat(60));
        expect(longFields.title).toBe("原".repeat(70));
        expect(render115Template("${code}-${titlezh}", longFields)).toBe(`SSIS-402-${"译".repeat(60)}`);
        expect(render115DirPath("云下载/${code}-${titlezh}", longFields)).toBe(`云下载/SSIS-402-${"译".repeat(60)}`);

        const fallbackFields = build115TemplateFields("SSIS-402.mp4", {
            code: "SSIS-402",
            title: `SSIS-402 ${"原".repeat(65)}`,
            titleZh: "",
        });
        expect(fallbackFields.titlezh).toBe("原".repeat(60));
        expect(resolve115FileRename("SSIS-402.mp4", {
            code: "SSIS-402",
            title: `SSIS-402 ${"原".repeat(65)}`,
        }, { template: "${code}-${titlezh}" }).targetName).toBe(`SSIS-402-${"原".repeat(60)}.mp4`);

        const emptyFields = build115TemplateFields("SSIS-402.mp4", { code: "SSIS-402", title: "", titleZh: "" });
        expect(emptyFields.titlezh).toBe("");
        expect(resolve115FileRename("SSIS-402.mp4", { code: "SSIS-402" }, { template: "${code}-${titlezh}" }).targetName).toBe("SSIS-402.mp4");
        expect(render115Template("${code}-${titlezh}", emptyFields)).toBe("SSIS-402");
        expect(render115DirPath("云下载/中文/${titlezh}/${code}", emptyFields)).toBe("云下载/SSIS-402");
        expect(render115DirPath("云下载/精选-${titlezh}/${code}", emptyFields)).toBe("云下载/SSIS-402");
        expect(render115DirPath("云下载/${code}-${titlezh}/正片", emptyFields)).toBe("云下载/SSIS-402/正片");

        const lowercaseFields = build115TemplateFields("SSIS-402.mp4", {
            code: "SSIS-402",
            title: "原題",
            titlezh: "SSIS-402 小写字段译文",
        });
        expect(lowercaseFields.titlezh).toBe("小写字段译文");

        const surrogateFields = build115TemplateFields("SSIS-402.mp4", {
            code: "SSIS-402",
            titleZh: `${"译".repeat(59)}𠮷多余`,
        });
        expect(surrogateFields.titlezh).toBe(`${"译".repeat(59)}𠮷`);
        expect(surrogateFields.titlezh.isWellFormed()).toBe(true);
        expect(render115Template("${code}-${titlezh}", surrogateFields)).toBe(`SSIS-402-${"译".repeat(59)}𠮷`);
        expect(render115DirPath("云下载/${code}-${titlezh}", surrogateFields)).toBe(`云下载/SSIS-402-${"译".repeat(59)}𠮷`);

        const dirtyZhFallback = build115TemplateFields("SSIS-402.mp4", {
            code: "SSIS-402",
            titleZh: "SSIS-402 ...:::",
            title: "SSIS-402\r\n原题*回退",
        });
        expect(dirtyZhFallback.titlezh).toBe("原题 回退");
    });
});

describe("FC2 outer folder template/suffix rules and tag aggregation", () => {
    it("supports includeDisc=false and explicit tags override in build115TemplateFields", () => {
        const noDisc = build115TemplateFields("FC2-PPV-5020631-C-4K-CD1.mp4", {
            code: "FC2-PPV-5020631",
            title: "测试标题",
        }, { includeDisc: false });
        expect(noDisc.disc).toBe("");
        expect(noDisc.tags).toBe("C-4K");
        expect(noDisc.suffix).toBe("-C-4K");

        const overridden = build115TemplateFields("FC2-PPV-5020631-CD1.mp4", {
            code: "FC2-PPV-5020631",
        }, {
            tags: ["4K", "C", "VR", "60FPS", "LTX", "流出", "破解"],
        });
        expect(overridden).toMatchObject({
            c: "C",
            res: "4K",
            vr: "VR",
            fps: "60FPS",
            ltx: "LTX",
            crack: "破解",
            leak: "流出",
            disc: "",
            tags: "C-4K-VR-60FPS-LTX-破解-流出",
            suffix: "-C-4K-VR-60FPS-LTX-破解-流出",
        });

        const cleared = build115TemplateFields("FC2-PPV-5020631-CD1.mp4", {
            code: "FC2-PPV-5020631",
        }, { tags: [] });
        expect(cleared.suffix).toBe("");
        expect(cleared.disc).toBe("");

        const tagsFilteredByIncludeDisc = build115TemplateFields("FC2-PPV-5020631-CD1.mp4", {
            code: "FC2-PPV-5020631",
        }, {
            includeDisc: false,
            tags: ["4K", "C", "cd1", "sp2"],
        });
        expect(tagsFilteredByIncludeDisc.disc).toBe("");
        expect(tagsFilteredByIncludeDisc.tags).toBe("C-4K");
        expect(tagsFilteredByIncludeDisc.suffix).toBe("-C-4K");
    });

    it("aggregates outer tags from kept videos without disc or artwork tokens", () => {
        expect(aggregate115KeptVideoTags([], "FC2-PPV-5020631")).toEqual([]);
        expect(aggregate115KeptVideoTags([
            { name: "fc2-ppv-5020631-4K-CD1.mp4", size: 2_000_000_000 },
            { name: "fc2-ppv-5020631-C-1080P-CD2.mp4", size: 1_500_000_000 },
        ], "FC2-PPV-5020631")).toEqual(["C", "4K"]);
        expect(aggregate115KeptVideoTags([
            { name: "fc2-ppv-5020631-trailer-4K.mp4", size: 300_000_000 },
            { name: "fc2-ppv-5020631-C-1080P-CD1.mp4", size: 200_000_000 },
            { name: "fc2-ppv-5020631-LTX-CD2.mp4", size: 190_000_000 },
        ], "FC2-PPV-5020631")).toEqual(["C", "1080P", "LTX"]);
        expect(aggregate115KeptVideoTags([
            { name: "SSIS-402-破解-cover.mp4", size: 1_000_000_000 },
            { name: "SSIS-402-LTX-sp1.mp4", size: 800_000_000 },
        ], "SSIS-402")).toEqual(["LTX"]);
    });

    it("renders multi-video FC2 outer folder names with title and outer suffix without -cd1", () => {
        const template = "${actor}-${code}${suffix}-${title}";
        expect(resolve115OuterFolderName({
            code: "FC2-5020631",
            resultFolderName: "raw-torrent-5020631",
            folderTemplate: template,
            keptVideos: [
                { name: "fc2-ppv-5020631-C-CD1.mp4", size: 1_200_000_000 },
                { name: "fc2-ppv-5020631-C-CD2.mp4", size: 1_100_000_000 },
            ],
            meta: { title: "FC2-PPV-5020631 原页面实测标题" },
        })).toBe("FC2-PPV-5020631-C-原页面实测标题");

        expect(resolve115OuterFolderName({
            code: "FC2-PPV-5020631",
            resultFolderName: "raw-torrent-5020631",
            folderTemplate: template,
            keptVideos: [
                { name: "fc2-ppv-5020631-4K-CD1.mp4", size: 2_000_000_000 },
                { name: "fc2-ppv-5020631-4K-CD2.mp4", size: 1_800_000_000 },
            ],
            meta: { title: "日语原题", titleZh: "中文译名" },
        })).toBe("FC2-PPV-5020631-4K-日语原题");
    });

    it("falls back to -CD for multi-video FC2 when template or usable title is missing", () => {
        const videos = [
            { name: "fc2-ppv-5020631-C-CD1.mp4", size: 1_200_000_000 },
            { name: "fc2-ppv-5020631-C-CD2.mp4", size: 1_100_000_000 },
        ];
        for (const sentinel of [
            "",
            "无标题",
            "Loading...",
            "  加载中... ",
            "加载中…",
            "FC2-PPV-5020631",
            "FC2-PPV-5020631 无标题",
            "[FC2-PPV-5020631] Loading...",
            "FC2-PPV-5020631 - 加载中...",
            "FC2-PPV-5020631 加载中…",
        ]) {
            expect(resolve115OuterFolderName({
                code: "FC2-PPV-5020631",
                folderTemplate: "${actor}-${code}${suffix}-${title}",
                keptVideos: videos,
                meta: { title: sentinel, titleZh: "" },
            })).toBe("FC2-PPV-5020631-CD");
        }
        expect(resolve115OuterFolderName({
            code: "FC2-PPV-5020631",
            folderTemplate: "${actor}-${code}${suffix}-${titlezh}",
            keptVideos: videos,
            meta: { title: "FC2-PPV-5020631 无标题", titleZh: "FC2-PPV-5020631 加载中..." },
        })).toBe("FC2-PPV-5020631-CD");
        expect(resolve115OuterFolderName({
            code: "FC2-PPV-5020631",
            folderTemplate: "",
            keptVideos: videos,
            meta: { title: "有效标题" },
        })).toBe("FC2-PPV-5020631-CD");

        expect(resolve115OuterFolderName({
            code: "FC2-PPV-5020631",
            folderTemplate: "${actor}-${code}${suffix}-${titlezh}",
            keptVideos: videos,
            meta: { title: "无标题", titleZh: "中文译名" },
        })).toBe("FC2-PPV-5020631-C-中文译名");

        expect(resolve115OuterFolderName({
            code: "FC2-PPV-5020631",
            folderTemplate: "${actor}-${code}${suffix}-${titlezh}",
            keptVideos: videos,
            meta: { title: "无标题", titleZh: "加载中..." },
        })).toBe("FC2-PPV-5020631-CD");

        expect(resolve115OuterFolderName({
            code: "FC2-PPV-5020631",
            folderTemplate: "${actor}",
            keptVideos: videos,
            meta: { title: "有效标题" },
        })).toBe("FC2-PPV-5020631-CD");
    });

    it("extracts outer suffix without disc on single-video FC2 and normal movies, and honors verified=false", () => {
        expect(resolve115OuterFolderName({
            code: "FC2-PPV-4985073",
            resultFolderName: "raw-dir",
            folderTemplate: "${actor}-${code}${suffix}-${title}",
            keptVideos: [{ name: "fc2-ppv-4985073-C-CD1.mp4", size: 1_000_000_000 }],
            meta: { title: "无标题" },
        })).toBe("FC2-PPV-4985073-C");

        expect(resolve115OuterFolderName({
            code: "FC2-PPV-4985073",
            resultFolderName: "raw-dir",
            folderTemplate: "${actor}-${code}${suffix}-${title}",
            keptVideos: [{ name: "fc2-ppv-4985073-C-CD1.mp4", size: 1_000_000_000 }],
            meta: { title: "FC2-PPV-4985073 无标题" },
        })).toBe("FC2-PPV-4985073-C");

        expect(resolve115OuterFolderName({
            code: "SSIS-001",
            resultFolderName: "raw-ssis-001",
            folderTemplate: "${code}-${title}",
            keptVideos: [{ name: "ssis-001.mp4", size: 1_500_000_000 }],
            meta: { title: "SSIS-001 正常的无标题党作品名" },
        })).toBe("SSIS-001-正常的无标题党作品名");

        expect(resolve115OuterFolderName({
            code: "SSIS-402",
            resultFolderName: "raw-ssis-402",
            folderTemplate: "${actor}-${code}${suffix}-${title}",
            keptVideos: [{ name: "ssis-402-4K-C-CD1.mp4", size: 2_000_000_000 }],
            meta: { actor: "三上悠亜", title: "作品标题" },
        })).toBe("三上悠亜-SSIS-402-C-4K-作品标题");

        expect(resolve115OuterFolderName({
            code: "SSIS-402",
            resultFolderName: "SSIS-402-C",
            folderTemplate: "${code}${suffix}-${title}",
            keptVideos: [],
            meta: { title: "标题" },
        })).toBe("SSIS-402-C-标题");

        expect(resolve115OuterFolderName({
            code: "FC2-PPV-5020631",
            folderTemplate: "${code}-${title}",
            keptVideos: [{ name: "fc2-ppv-5020631.mp4", size: 1_000_000_000 }],
            meta: { title: "标题" },
            verified: false,
        })).toBe("");
    });
});

describe("unified alpha disc disambiguation, numeric disc part borrowing, and natural dedupe", () => {
    it("formats numeric and alpha disc tokens into uniform lowercase cd1..cd8", () => {
        expect(formatDiscToken("1")).toBe("cd1");
        expect(formatDiscToken("02")).toBe("cd2");
        expect(formatDiscToken("a")).toBe("cd1");
        expect(formatDiscToken("B")).toBe("cd2");
        expect(formatDiscToken("c")).toBe("cd3");
        expect(formatDiscToken("H")).toBe("cd8");
        expect(formatDiscToken("0")).toBe("");
    });

    it("matches all single-file and multi-sibling alpha/numeric disc disambiguation vectors", () => {
        expect(detect115SuffixTags("SSIS-001-C.mp4", "SSIS-001")).toEqual(["C"]);
        expect(detect115SuffixTags("SSIS-402-C-1080P.mp4", "SSIS-402")).toEqual(["C", "1080P"]);
        expect(detect115SuffixTags("SSIS-402-C-4K.mp4", "SSIS-402")).toEqual(["C", "4K"]);
        expect(detect115SuffixTags("SSIS-402-C-60FPS.mp4", "SSIS-402")).toEqual(["C", "60FPS"]);
        expect(detect115SuffixTags("SSIS-402-C-1.mp4", "SSIS-402")).toEqual(["cd1"]);
        expect(detect115SuffixTags("SSIS-402-C1.mp4", "SSIS-402")).toEqual([]);
        expect(detect115SuffixTags("PPPD510c_1.mp4", "PPPD-510")).toEqual(["cd1"]);
        expect(preview115Rename("PPPD510c_1.mp4", "PPPD-510")).toBe("PPPD-510-cd1.mp4");
        expect(detect115SuffixTags("SSIS-402-B-C.mp4", "SSIS-402")).toEqual(["C", "cd2"]);
        expect(detect115SuffixTags("SSIS-001-D.mp4", "SSIS-001")).toEqual(["cd4"]);
        expect(detect115SuffixTags("SSIS-001-H.mp4", "SSIS-001")).toEqual(["cd8"]);
        expect(detect115SuffixTags("SSIS-001-C-D.mp4", "SSIS-001")).toEqual(["C", "cd4"]);
        expect(detect115SuffixTags("SSIS-001-UC-A.mp4", "SSIS-001")).toEqual(["C", "破解", "cd1"]);

        const bcSiblings = ["EBVR-016-B.mp4", "EBVR-016-C.mp4"];
        expect(detect115SuffixTags("EBVR-016-B.mp4", "EBVR-016", { siblingNames: bcSiblings })).toEqual(["cd2"]);
        expect(detect115SuffixTags("EBVR-016-C.mp4", "EBVR-016", { siblingNames: bcSiblings })).toEqual(["cd3"]);

        const abcdSiblings = ["EBVR-016-A.mp4", "EBVR-016-B.mp4", "EBVR-016-C.mp4", "EBVR-016-D.mp4"];
        expect(abcdSiblings.map((name) => detect115SuffixTags(name, "EBVR-016", { siblingNames: abcdSiblings }))).toEqual([
            ["cd1"], ["cd2"], ["cd3"], ["cd4"],
        ]);

        const acSiblings = ["EBVR-016-A.mp4", "EBVR-016-C.mp4"];
        expect(detect115SuffixTags("EBVR-016-A.mp4", "EBVR-016", { siblingNames: acSiblings })).toEqual(["cd1"]);
        expect(detect115SuffixTags("EBVR-016-C.mp4", "EBVR-016", { siblingNames: acSiblings })).toEqual(["cd3"]);

        const doubleCSiblings = ["EBVR-016-A.mp4", "EBVR-016-B.mp4", "EBVR-016-C-C.mp4"];
        expect(detect115SuffixTags("EBVR-016-C-C.mp4", "EBVR-016", { siblingNames: doubleCSiblings })).toEqual(["C", "cd3"]);

        const compactSiblings = ["EBVR-016-A.mp4", "EBVR-016-B.mp4", "4k2.com@EBVR-016-C-1080PUC.mp4"];
        expect(detect115SuffixTags("4k2.com@EBVR-016-C-1080PUC.mp4", "EBVR-016", { siblingNames: compactSiblings })).toEqual([
            "C", "1080P", "破解", "cd3",
        ]);

        const hqSiblings = ["4k2.com@savr00624_1_hq.mp4", "4k2.com@savr00624_2_hq.mp4"];
        expect(detect115SuffixTags("4k2.com@savr00624_1_hq.mp4", "SAVR-00624", { siblingNames: hqSiblings })).toEqual(["cd1"]);
        expect(detect115SuffixTags("4k2.com@savr00624_2_hq.mp4", "SAVR-00624", { siblingNames: hqSiblings })).toEqual(["cd2"]);

        // Uppercase/mixed-case suffix & negative context vectors
        expect(detect115SuffixTags("SSIS-001-C.MP4", "SSIS-001")).toEqual(["C"]);
        expect(detect115SuffixTags("PPPD510C_1.MP4", "PPPD-510")).toEqual(["cd1"]);
        const mixedCompactSiblings = ["EBVR-016-a.mp4", "EBVR-016-b.mp4", "EBVR-016-c-1080pUC.mp4"];
        expect(detect115SuffixTags("EBVR-016-c-1080pUC.mp4", "EBVR-016", { siblingNames: mixedCompactSiblings })).toEqual([
            "C", "1080P", "破解", "cd3",
        ]);
        const cdSiblings = ["EBVR-016-C.mp4", "EBVR-016-D.mp4"];
        expect(buildAlphaDiscContext(cdSiblings, "EBVR-016").active).toBe(false);
        expect(detect115SuffixTags("EBVR-016-C.mp4", "EBVR-016", { siblingNames: cdSiblings })).toEqual(["C"]);
        expect(buildAlphaDiscContext(["SSIS-402-B-C.mp4"], "SSIS-402").active).toBe(false);
        expect(buildAlphaDiscContext(bcSiblings, "EBVR-016").active).toBe(true);
        // Non-video siblings must never activate bare `c` -> cd3 disambiguation
        expect(buildAlphaDiscContext(["SSIS-001-A.srt", "SSIS-001-C.mp4"], "SSIS-001").active).toBe(false);
        expect(detect115SuffixTags("SSIS-001-C.mp4", "SSIS-001", {
            siblingNames: ["SSIS-001-A.srt", "SSIS-001-C.mp4"],
        })).toEqual(["C"]);
        expect(detect115SuffixTags("EBVR-016-A.srt", "EBVR-016", {
            siblingNames: ["EBVR-016-A.srt", "EBVR-016-C.mp4"],
        })).toEqual([]);
        expect(detect115SuffixTags("EBVR-016-A.jpg", "EBVR-016", {
            siblingNames: ["EBVR-016-A.jpg", "EBVR-016-C.mp4"],
        })).toEqual([]);
        expect(buildAlphaDiscContext(["EBVR-016-A.jpg", "EBVR-016-C.mp4"], "EBVR-016").active).toBe(false);
    });

    it("propagates full sibling context across outer folder naming, small-video classification, and organize rename previews", () => {
        expect(resolve115OuterFolderName({
            code: "EBVR-016",
            folderTemplate: "${actor}-${code}-${title}${suffix}",
            meta: { actor: "示例演员", title: "示例标题" },
            keptVideos: [
                { name: "EBVR-016-A.mp4", size: 2_000_000_000 },
                { name: "EBVR-016-B.mp4", size: 1_900_000_000 },
                { name: "EBVR-016-C.mp4", size: 1_800_000_000 },
            ],
        })).toBe("示例演员-EBVR-016-示例标题");
        expect(resolve115OuterFolderName({
            code: "EBVR-016",
            folderTemplate: "${code}${suffix}",
            keptVideos: [
                { name: "EBVR-016-A.mp4", size: 2_000_000_000 },
                { name: "EBVR-016-B.mp4", size: 1_900_000_000 },
                { name: "EBVR-016-C.mp4", size: 1_800_000_000 },
            ],
        })).toBe("EBVR-016");

        const smallCPlan = plan115OrganizeTree({
            folderId: "root",
            name: "EBVR-016",
            entries: [
                { fileId: "fa", name: "EBVR-016-A.mp4", size: 2_000_000_000, isFolder: false },
                { fileId: "fb", name: "EBVR-016-B.mp4", size: 2_000_000_000, isFolder: false },
                { fileId: "fc", name: "EBVR-016-C.mp4", size: 50 * 1024 * 1024, isFolder: false },
            ],
        }, { minSizeMb: 150 });
        expect(smallCPlan.junk.map((item) => [item.name, item.reason])).toEqual([
            ["EBVR-016-C.mp4", "too-small"],
        ]);

        const droppedAPlan = plan115OrganizeTree({
            folderId: "root",
            name: "EBVR-016",
            entries: [
                { fileId: "fa", name: "EBVR-016-A.mp4", size: 50 * 1024 * 1024, isFolder: false },
                { fileId: "fb", name: "EBVR-016-B.mp4", size: 2_000_000_000, isFolder: false },
                { fileId: "fc", name: "EBVR-016-C.mp4", size: 2_000_000_000, isFolder: false },
            ],
        }, {
            minSizeMb: 150,
            renameTemplate: "${code}${suffix}",
            meta: { code: "EBVR-016" },
        });
        expect(droppedAPlan.junk.map((item) => [item.name, item.reason])).toEqual([
            ["EBVR-016-A.mp4", "too-small"],
        ]);
        expect(droppedAPlan.renames.map((item) => [item.originalName, item.targetName])).toEqual([
            ["EBVR-016-B.mp4", "EBVR-016-cd2.mp4"],
            ["EBVR-016-C.mp4", "EBVR-016-cd3.mp4"],
        ]);

        const imageASmallCPlan = plan115OrganizeTree({
            folderId: "root",
            name: "EBVR-016",
            entries: [
                { fileId: "fa", name: "EBVR-016-A.jpg", size: 500 * 1024, isFolder: false },
                { fileId: "fc", name: "EBVR-016-C.mp4", size: 50 * 1024 * 1024, isFolder: false },
            ],
        }, { minSizeMb: 150 });
        expect(imageASmallCPlan.junk).toEqual([]);
        expect(imageASmallCPlan.keeps.map((item) => [item.name, item.reason])).toEqual([
            ["EBVR-016-A.jpg", "image-code"],
            ["EBVR-016-C.mp4", "keep-subtitled-small-video"],
        ]);

        const srtACPlan = plan115OrganizeTree({
            folderId: "root",
            name: "EBVR-016",
            entries: [
                { fileId: "fa", name: "EBVR-016-A.srt", size: 1024, isFolder: false },
                { fileId: "fc", name: "EBVR-016-C.mp4", size: 2_000_000_000, isFolder: false },
            ],
        }, {
            minSizeMb: 150,
            renameTemplate: "${code}${suffix}",
            meta: { code: "EBVR-016" },
        });
        expect(srtACPlan.renames.map((item) => [item.originalName, item.targetName])).toEqual([
            ["EBVR-016-A.srt", "EBVR-016.srt"],
            ["EBVR-016-C.mp4", "EBVR-016-C.mp4"],
        ]);
    });

    it("detects pure numeric disc parts and extracts unique parent folder codes with blacklist and multi-code rejection", () => {
        expect(isPureNumericDiscPart("1.mp4")).toEqual({ isPart: true, discNumber: 1 });
        expect(isPureNumericDiscPart("01.mp4")).toEqual({ isPart: true, discNumber: 1 });
        expect(isPureNumericDiscPart("2.mkv")).toEqual({ isPart: true, discNumber: 2 });
        expect(isPureNumericDiscPart("15.mp4")).toEqual({ isPart: true, discNumber: 15 });

        for (const rejected of ["0.mp4", "16.mp4", "1080.mp4", "2025.mp4", "123456.mp4", "1.jpg", "1.srt", "1-中文.mp4"]) {
            expect(isPureNumericDiscPart(rejected), rejected).toBeNull();
        }

        expect(extractAllLocal115Codes("SSIS-001 ABP-123")).toEqual(["SSIS-001", "ABP-123"]);
        expect(extractUniqueParentFolderCode("SSIS-001 ABP-123")).toBe("");
        expect(extractAllLocal115Codes("FC2-PPV-1234567 ABP-123")).toEqual(["FC2-PPV-1234567", "ABP-123"]);
        expect(extractUniqueParentFolderCode("FC2-PPV-1234567 ABP-123")).toBe("");
        expect(extractAllLocal115Codes("ABP-123 FC2-PPV-1234567")).toEqual(["FC2-PPV-1234567", "ABP-123"]);
        expect(extractUniqueParentFolderCode("FC2-PPV-1234567")).toBe("FC2-PPV-1234567");
        expect(extractAllLocal115Codes("FC2-PPV-1234567-PPV-7654321")).toEqual(["FC2-PPV-1234567", "FC2-PPV-7654321"]);
        expect(extractUniqueParentFolderCode("FC2-PPV-1234567-PPV-7654321")).toBe("");
        expect(extractAllLocal115Codes("FC2-PPV-1234567-PPV-1234567")).toEqual(["FC2-PPV-1234567"]);
        expect(extractAllLocal115Codes("123456-789-Carib")).toEqual(["123456-789-Carib"]);
        expect(extractAllLocal115Codes("123456-789 Carib")).toEqual(["123456-789-Carib"]);
        expect(extractAllLocal115Codes("1Pondo-123456-789")).toEqual(["123456_789-1Pondo"]);
        expect(extractAllLocal115Codes("123456-789 Heydouga")).toEqual(["123456-789-Heydouga"]);
        expect(extractAllLocal115Codes("123456-789-Carib 234567-890-1Pondo")).toEqual(["123456-789-Carib", "234567_890-1Pondo"]);
        expect(extractAllLocal115Codes("123456-789-1Pondo 234567-890-Carib")).toEqual(["123456_789-1Pondo", "234567-890-Carib"]);
        expect(extractAllLocal115Codes("caribbeancom-030324-005 1Pondo-123456-789")).toEqual(["030324-005-Carib", "123456_789-1Pondo"]);
        expect(extractAllLocal115Codes("1Pondo 123456-789 Carib 234567-890")).toEqual(["123456_789-1Pondo", "234567-890-Carib"]);
        expect(extractAllLocal115Codes("123456-789-Carib paco 234567-890")).toEqual(["123456-789-Carib", "234567_890-Paco"]);
        expect(extractAllLocal115Codes("123456-789-Carib heydouga 234567-890")).toEqual(["123456-789-Carib", "234567-890-Heydouga"]);
        expect(extractAllLocal115Codes("123456-789 10mu 234567-890")).toEqual(["123456-789", "234567_890-10mu"]);
        expect(extractAllLocal115Codes("123456-789 Carib 234567-890")).toEqual(["123456-789", "234567-890-Carib"]);
        expect(extractAllLocal115Codes("123456-789-Carib 01")).toEqual(["123456-789-Carib"]);
        expect(extractUniqueParentFolderCode("123456-789-Carib 01")).toBe("123456-789-Carib");
        expect(extractAllLocal115Codes("123456-789-Carib-10mu")).toEqual(["123456-789-Carib"]);
        expect(extractAllLocal115Codes("123456-789-Carib 10mu 234567-890")).toEqual(["123456-789-Carib", "234567_890-10mu"]);
        expect(extractAllLocal115Codes("123456-789-Carib-10mu-234567-890")).toEqual(["123456-789-Carib", "234567_890-10mu"]);
        expect(extractAllLocal115Codes("123456-789-Carib_10mu_234567-890")).toEqual(["123456-789-Carib", "234567_890-10mu"]);
        expect(extractAllLocal115Codes("123456-789-Heydouga 4017")).toEqual(["123456-789-Heydouga"]);
        expect(extractAllLocal115Codes("123456-789-Carib-123")).toEqual(["123456-789-Carib"]);
        expect(extractAllLocal115Codes("123456-789-Carib SSIS-001")).toEqual(["123456-789-Carib", "SSIS-001"]);
        expect(extractUniqueParentFolderCode("123456-789-Carib 234567-890-1Pondo")).toBe("");
        expect(extractAllLocal115Codes("caribbeancom-030324-005")).toEqual(["030324-005-Carib"]);
        expect(extractAllLocal115Codes("caribbeancom-030324-005 ABP-123")).toEqual(["030324-005-Carib", "ABP-123"]);
        expect(extractUniqueParentFolderCode("123456-789 SSIS-001")).toBe("");
        expect(extractUniqueParentFolderCode("SSIS-001 123456-789")).toBe("");
        expect(extractAllLocal115Codes("259LUXU-1234")).toEqual(["259LUXU-1234"]);
        expect(extractAllLocal115Codes("LUXU-1234")).toEqual(["259LUXU-1234"]);
        expect(extractAllLocal115Codes("259LUXU-1234 ABP-123")).toEqual(["259LUXU-1234", "ABP-123"]);
        expect(extractUniqueParentFolderCode("259LUXU-1234 ABP-123")).toBe("");
        expect(extractAllLocal115Codes("Brazzers.2024.05.09")).toEqual(["BRAZZERS.2024.05.09"]);
        expect(extractAllLocal115Codes("Brazzers.2024.05.09 RealityKings.2024.05.10")).toEqual(["BRAZZERS.2024.05.09", "REALITYKINGS.2024.05.10"]);
        expect(extractUniqueParentFolderCode("Brazzers.2024.05.09 RealityKings.2024.05.10")).toBe("");
        expect(extractAllLocal115Codes("Brazzers.2024.05.09 SSIS-001")).toEqual(["BRAZZERS.2024.05.09", "SSIS-001"]);
        expect(extractUniqueParentFolderCode("Brazzers.2024.05.09 SSIS-001")).toBe("");
        expect(extractAllLocal115Codes("Tokyo-Hot-n1234 ABP-123")).toEqual(["Tokyo-Hot-n1234", "ABP-123"]);
        expect(extractUniqueParentFolderCode("云下载")).toBe("");
        expect(extractUniqueParentFolderCode("Downloads")).toBe("");
        expect(extractUniqueParentFolderCode("SSIS-001")).toBe("SSIS-001");
        expect(extractUniqueParentFolderCode("SSIS-001 收藏")).toBe("SSIS-001");
        expect(extractUniqueParentFolderCode("FC2-PPV-1234567")).toBe("FC2-PPV-1234567");
        expect(extractUniqueParentFolderCode("[4K] FC2-PPV-5019077")).toBe("FC2-PPV-5019077");
        expect(extractUniqueParentFolderCode("FC2-123")).toBe("");
        expect(extractUniqueParentFolderCode("123456-789-Carib")).toBe("123456-789-Carib");
        for (const rejectedFolder of [
            "Some.Movie.2021.1080p.BluRay.x264-GROUP",
            "Dune 2021 2160p WEB-DL DDP5.1 H265-GROUP",
            "Photoshop.2024.v25.1.0",
            "Movie Name 2022 1080p WEB-DL x264",
        ]) {
            expect(extractUniqueParentFolderCode(rejectedFolder), rejectedFolder).toBe("");
        }
    });

    it("deduplicates target names naturally by source name while strictly preserving input array order", () => {
        expect(dedupe115TargetNames(["SSIS-402.mp4", "ssis-402.mp4"])).toEqual([
            "SSIS-402.01.mp4", "ssis-402.02.mp4",
        ]);
        expect(dedupe115TargetNames(["SSIS-402.mp4", "SSIS-402.mp4", "SSIS-402.01.mp4"])).toEqual([
            "SSIS-402.01.mp4", "SSIS-402.02.mp4", "SSIS-402.01.01.mp4",
        ]);
        expect(dedupe115TargetNames(["A.mp4", "A.mp4", "A.01.mp4", "A.02.mp4"])).toEqual([
            "A.01.mp4", "A.02.mp4", "A.01.01.mp4", "A.02.01.mp4",
        ]);
        expect(dedupe115TargetNames(["SSIS-402.01.mp4", "ssis-402.mp4", "SSIS-402.mp4"], ["SSIS-402.02.MP4"])).toEqual([
            "SSIS-402.01.mp4", "ssis-402.03.mp4", "SSIS-402.04.mp4",
        ]);
        expect(dedupe115TargetNames([
            { id: "1", originalName: "4k2.com@savr00624_2_hq.mp4", targetName: "SAVR-00624.mp4" },
            { id: "2", originalName: "4k2.com@savr00624_1_hq.mp4", targetName: "SAVR-00624.mp4" },
        ])).toEqual([
            { id: "1", originalName: "4k2.com@savr00624_2_hq.mp4", targetName: "SAVR-00624.02.mp4" },
            { id: "2", originalName: "4k2.com@savr00624_1_hq.mp4", targetName: "SAVR-00624.01.mp4" },
        ]);

        // Cross-group case-insensitive collision vectors
        expect(dedupe115TargetNames(["a.mp4", "a.mp4", "A.01.mp4"])).toEqual([
            "a.01.mp4", "a.02.mp4", "A.01.01.mp4",
        ]);
        expect(dedupe115TargetNames(["A.01.mp4", "a.mp4", "a.mp4"])).toEqual([
            "A.01.mp4", "a.02.mp4", "a.03.mp4",
        ]);
        expect(dedupe115TargetNames(["a.mp4", "A.mp4", "a.01.mp4", "A.01.mp4"])).toEqual([
            "a.01.mp4", "A.02.mp4", "a.01.01.mp4", "A.01.02.mp4",
        ]);

        // Linear-time large batch uniqueness & latency guard
        const uniqueInput = Array.from({ length: 8606 }, (_, i) => `TARGET-${i}.mp4`);
        const uniqueStart = performance.now();
        const uniqueOut = dedupe115TargetNames(uniqueInput);
        const uniqueMs = performance.now() - uniqueStart;
        expect(uniqueOut).toHaveLength(8606);
        expect(new Set(uniqueOut.map((n) => n.toLowerCase())).size).toBe(8606);
        expect(uniqueMs).toBeLessThan(500);

        const collideInput = Array.from({ length: 3000 }, (_, i) => ({
            id: String(i),
            originalName: `source-${String(i + 1).padStart(4, "0")}.mp4`,
            targetName: "SAME.mp4",
        }));
        const collideStart = performance.now();
        const collideOut = dedupe115TargetNames(collideInput);
        const collideMs = performance.now() - collideStart;
        expect(collideOut).toHaveLength(3000);
        expect(new Set(collideOut.map((x) => x.targetName.toLowerCase())).size).toBe(3000);
        expect(collideOut[0].targetName).toBe("SAME.01.mp4");
        expect(collideOut[2999].targetName).toBe("SAME.3000.mp4");
        expect(collideMs).toBeLessThan(500);
    });
});
