import { describe, expect, it } from "vitest";
import {
    ACTOR_MATCH_SCORES,
    ACTOR_STRONG_MATCH_SCORE,
    buildActorSearchVariants,
    extractActorsFromDetailText,
    getActorAliases,
    normActorFolderName,
    parseMultilineActorAliases,
    rankAndPickActorCandidates,
    scoreActorFolder,
} from "../src/core/one-one-five-actor-match.js";

describe("actor match constants and normActorFolderName", () => {
    it("exports canonical score constants and strong match threshold", () => {
        expect(ACTOR_STRONG_MATCH_SCORE).toBe(88);
        expect(ACTOR_MATCH_SCORES).toEqual({
            exact: 100,
            prefix: 88,
            folderPrefix: 74,
            substring: 70,
            containedInActor: 58,
        });
        expect(Object.isFrozen(ACTOR_MATCH_SCORES)).toBe(true);
    });

    it("normalizes NFKC, case, fullwidth spaces, and separators while keeping CJK/kana/alnum", () => {
        expect(normActorFolderName("  Yua\u3000Mikami（三上・悠亜）_4K  ")).toBe("yuamikami三上悠亜4k");
        expect(normActorFolderName("Ｍｏｍｏ-桜・2024 / [HD]【合集】")).toBe("momo桜2024hd合集");
        expect(normActorFolderName("ＡＢＣ：１２３！？”’《》{}（）")).toBe("abc123");
        expect(normActorFolderName("ミーちゃん・テスト")).toBe("ミーちゃんテスト");
    });

    it("returns empty string for non-string or blank/punctuation-only inputs", () => {
        expect(normActorFolderName("")).toBe("");
        expect(normActorFolderName("   \u3000  ")).toBe("");
        expect(normActorFolderName("--- / () ・")).toBe("");
        expect(normActorFolderName(null)).toBe("");
        expect(normActorFolderName(undefined)).toBe("");
        expect(normActorFolderName(12345)).toBe("");
    });
});

describe("parseMultilineActorAliases and getActorAliases", () => {
    it("parses comment lines, blank lines, =/＝主名映射, and comma/semicolon/pipe groups", () => {
        const raw = [
            "# 注释行",
            "   # 带缩进注释",
            "",
            "三上悠亚 = 鬼头桃菜, Yua Mikami；ゆあ",
            "桥本有菜＝新有菜，Arina Hashimoto | Arina",
            "葵司, Tsukasa Aoi; つかさ",
            "单独名字",
        ].join("\r\n");

        const graph = parseMultilineActorAliases(raw);
        expect(Object.isFrozen(graph)).toBe(true);
        expect(Object.isFrozen(graph.entries)).toBe(true);
        expect(Object.isFrozen(graph.entries[normActorFolderName("三上悠亚")])).toBe(true);
        expect(getActorAliases("三上悠亚", graph)).toEqual(["鬼头桃菜", "Yua Mikami", "ゆあ"]);
        expect(getActorAliases("鬼头桃菜", graph)).toEqual(["三上悠亚", "Yua Mikami", "ゆあ"]);
        expect(getActorAliases("yua mikami", graph)).toEqual(["三上悠亚", "鬼头桃菜", "ゆあ"]);
        expect(getActorAliases("新有菜", graph)).toEqual(["桥本有菜", "Arina Hashimoto", "Arina"]);
        expect(getActorAliases("Tsukasa Aoi", graph)).toEqual(["葵司", "つかさ"]);
        expect(getActorAliases("单独名字", graph)).toEqual([]);
        expect(getActorAliases("不存在", graph)).toEqual([]);
    });

    it("merges favoriteActresses (array and record shapes) and extraAliases (array[][] and record)", () => {
        const graph = parseMultilineActorAliases("三上悠亚 = 鬼头桃菜", {
            favoriteActresses: {
                star1: {
                    name: "三上悠亚",
                    allName: ["Yua Mikami", "三上悠亜"],
                    actressProfile: { matchedName: "三上悠亜（ウィキ）" },
                },
                star2: {
                    name: "枫可怜",
                    allName: ["Karen Kaede"],
                },
            },
            extraAliases: [
                ["Karen Kaede", "田中レモン"],
            ],
        });

        expect(getActorAliases("鬼头桃菜", graph)).toEqual(
            expect.arrayContaining(["三上悠亚", "Yua Mikami", "三上悠亜", "三上悠亜（ウィキ）"]),
        );
        expect(getActorAliases("枫可怜", graph)).toEqual(["Karen Kaede", "田中レモン"]);

        const arrayGraph = parseMultilineActorAliases("", {
            favoriteActresses: [
                { name: "河北彩花", allName: ["河北彩伽"], actressProfile: { matchedName: "Saika Kawakita" } },
            ],
            extraAliases: {
                河北彩花: ["かわきたさいか"],
            },
        });
        expect(getActorAliases("河北彩伽", arrayGraph)).toEqual(
            expect.arrayContaining(["河北彩花", "Saika Kawakita", "かわきたさいか"]),
        );
    });

    it("does not bridge unrelated actors through single-character or empty normalized tokens", () => {
        const graph = parseMultilineActorAliases([
            "张三 = A, 爱, ---",
            "李四 = A, 爱, ...",
            "王五 = X, 张三",
        ].join("\n"));

        expect(getActorAliases("张三", graph)).not.toContain("李四");
        expect(getActorAliases("李四", graph)).not.toContain("张三");
        expect(getActorAliases("王五", graph)).toContain("张三");
        expect(getActorAliases("王五", graph)).not.toContain("李四");
    });

    it("returns safe immutable alias graph on invalid or prototype-like keys", () => {
        const graph = parseMultilineActorAliases("constructor = __proto__");
        expect(getActorAliases("toString", graph)).toEqual([]);
        expect(getActorAliases("hasOwnProperty", graph)).toEqual([]);
        expect(getActorAliases("constructor", graph)).toContain("__proto__");
    });

    it("splits comma/semicolon-separated heads on the left side of =", () => {
        const graph = parseMultilineActorAliases("甲乙, 丙丁 = 戊己；庚辛");
        expect(getActorAliases("甲乙", graph)).toEqual(["丙丁", "戊己", "庚辛"]);
        expect(getActorAliases("丙丁", graph)).toEqual(["甲乙", "戊己", "庚辛"]);
        expect(getActorAliases("戊己", graph)).toEqual(["甲乙", "丙丁", "庚辛"]);
    });
});

describe("buildActorSearchVariants", () => {
    it("strips bracket notes, label prefixes, and trailing CV tags, preserving ordered unique variants", () => {
        const graph = parseMultilineActorAliases("三上悠亚 = Yua Mikami");
        expect(buildActorSearchVariants("出演: 三上悠亚 (無碼) [精选] 【4K】 CV: 某声优", graph)).toEqual([
            "三上悠亚",
            "Yua Mikami",
            "Yua",
        ]);
        expect(buildActorSearchVariants("出演: 张三 (CV: 李四)")).toEqual(["张三"]);
        expect(buildActorSearchVariants("三上悠亚（CV：某声优）", graph)).toEqual([
            "三上悠亚",
            "Yua Mikami",
            "Yua",
        ]);
    });

    it("extracts leading CJK sequence and skips single-character first words and single-char variants", () => {
        expect(buildActorSearchVariants("A Mikami")).toEqual(["A Mikami"]);
        expect(buildActorSearchVariants("三上悠亚XYZ")).toEqual(["三上悠亚XYZ", "三上悠亚"]);
        expect(buildActorSearchVariants("爱")).toEqual([]);
        expect(buildActorSearchVariants("   ")).toEqual([]);
        expect(buildActorSearchVariants(null)).toEqual([]);
    });

    it("deduplicates variants across normalized forms while preserving priority order", () => {
        const graph = parseMultilineActorAliases("Yua Mikami = yua-mikami, 鬼头桃菜");
        expect(buildActorSearchVariants("Yua Mikami (無碼)", graph)).toEqual([
            "Yua Mikami",
            "Yua",
            "鬼头桃菜",
        ]);
    });
});

describe("scoreActorFolder", () => {
    it("scores all 5 tiers accurately with strong/weak/none levels", () => {
        expect(scoreActorFolder("三上悠亚", ["三上悠亚"])).toEqual({
            score: 100,
            level: "strong",
            matchType: "exact",
            matchedVariant: "三上悠亚",
        });
        expect(scoreActorFolder("三上悠亚 2024 合集", ["三上悠亚"])).toEqual({
            score: 88,
            level: "strong",
            matchType: "prefix",
            matchedVariant: "三上悠亚",
        });
        expect(scoreActorFolder("三上", ["三上悠亚"])).toEqual({
            score: 74,
            level: "weak",
            matchType: "folderPrefix",
            matchedVariant: "三上悠亚",
        });
        expect(scoreActorFolder("精选合集 - 三上悠亚", ["三上悠亚"])).toEqual({
            score: 70,
            level: "weak",
            matchType: "substring",
            matchedVariant: "三上悠亚",
        });
        expect(scoreActorFolder("悠亚", ["三上悠亚"])).toEqual({
            score: 58,
            level: "weak",
            matchType: "containedInActor",
            matchedVariant: "三上悠亚",
        });
        expect(scoreActorFolder("其他演员", ["三上悠亚"])).toEqual({
            score: 0,
            level: "none",
            matchType: "none",
            matchedVariant: "",
        });
    });

    it("enforces raw word boundaries for short 1-4 char ASCII alphanumeric tokens", () => {
        // Must NOT false-match inside longer ASCII words
        expect(scoreActorFolder("main", ["ai"]).score).toBe(0);
        expect(scoreActorFolder("daily_videos", ["ai"]).score).toBe(0);
        expect(scoreActorFolder("train", ["ai"]).score).toBe(0);
        expect(scoreActorFolder("Aina 2024", ["ai"]).score).toBe(0);
        expect(scoreActorFolder("ai", ["main"]).score).toBe(0);
        expect(scoreActorFolder("ao", ["kaori"]).score).toBe(0);
        expect(scoreActorFolder("mao", ["ao"]).score).toBe(0);
        expect(scoreActorFolder("Aoi", ["ao"]).score).toBe(0);
        expect(scoreActorFolder("ai2024", ["ai"]).score).toBe(0);
        expect(scoreActorFolder("momo", ["momoka"]).score).toBe(0);
        expect(scoreActorFolder("momoka", ["momo"]).score).toBe(0);
        expect(scoreActorFolder("momoko", ["momo"]).score).toBe(0);

        // Must match when separated by true non-alphanumeric boundaries or internal dots
        expect(scoreActorFolder("Ai 2024", ["ai"])).toMatchObject({ score: 88, level: "strong", matchType: "prefix" });
        expect(scoreActorFolder("a.i. 2024", ["a.i."])).toMatchObject({ score: 88, level: "strong", matchType: "prefix" });
        expect(scoreActorFolder("A.I. 2024", ["ai"])).toMatchObject({ score: 88, level: "strong", matchType: "prefix" });
        expect(scoreActorFolder("合集 - A.I.", ["ai"])).toMatchObject({ score: 70, level: "weak", matchType: "substring" });
        expect(scoreActorFolder("[ai] 合集", ["ai"])).toMatchObject({ score: 88, level: "strong", matchType: "prefix" });
        expect(scoreActorFolder("合集 - Ai", ["ai"])).toMatchObject({ score: 70, level: "weak", matchType: "substring" });
        expect(scoreActorFolder("momo_4K", ["momo"])).toMatchObject({ score: 88, level: "strong", matchType: "prefix" });
        expect(scoreActorFolder("momo", ["momo sakurai"])).toMatchObject({ score: 74, level: "weak", matchType: "folderPrefix" });
        expect(scoreActorFolder("ao", ["sakura ao"])).toMatchObject({ score: 58, level: "weak", matchType: "containedInActor" });
    });

    it("does not allow 1-char folder names to hit folderPrefix or containedInActor", () => {
        expect(scoreActorFolder("三", ["三上悠亚"]).score).toBe(0);
        expect(scoreActorFolder("a", ["ai"]).score).toBe(0);
    });

    it("picks the highest score across multiple variants", () => {
        expect(scoreActorFolder("Yua Mikami - 4K", ["三上悠亚", "Yua Mikami"])).toEqual({
            score: 88,
            level: "strong",
            matchType: "prefix",
            matchedVariant: "Yua Mikami",
        });
    });
});

describe("extractActorsFromDetailText", () => {
    it("extracts, cleans, and deduplicates actors from common detail labels", () => {
        const text = [
            "标题: 某作品",
            "出演: 三上悠亚, 桥本有菜、葵司 / 三上悠亚 (無碼)",
            "演员：河北彩花；枫可怜",
            "Actor: Yua Mikami, N/A, -",
            "Cast: Tsukasa Aoi / 未知",
            "女優: 桃乃木かな",
            "主演: 相沢みなみ",
        ].join("\n");

        expect(extractActorsFromDetailText(text)).toEqual([
            "三上悠亚",
            "桥本有菜",
            "葵司",
            "河北彩花",
            "枫可怜",
            "Yua Mikami",
            "Tsukasa Aoi",
            "桃乃木かな",
            "相沢みなみ",
        ]);
    });

    it("stops at next metadata label on the same line and returns [] when absent", () => {
        expect(extractActorsFromDetailText("出演: 三上悠亚, 桥本有菜 制作: S1 发行: 2024")).toEqual([
            "三上悠亚",
            "桥本有菜",
        ]);
        expect(extractActorsFromDetailText("Actor: Yua Mikami URL: https://example.com")).toEqual([
            "Yua Mikami",
        ]);
        expect(extractActorsFromDetailText("出演: 张三 (CV: 李四), 王五")).toEqual([
            "张三",
            "王五",
        ]);
        expect(extractActorsFromDetailText("没有演员信息的简介")).toEqual([]);
        expect(extractActorsFromDetailText("")).toEqual([]);
        expect(extractActorsFromDetailText(null)).toEqual([]);
    });

    it("does not false-match English words containing actor/cast or Voice Actor", () => {
        const text = [
            "Forecast: Sunny",
            "ReCast: Foo Bar",
            "Voice Actor: John Doe",
            "Voice Actors: Alice, Bob",
            "Subactor: Jane Doe",
        ].join("\n");
        expect(extractActorsFromDetailText(text)).toEqual([]);
        expect(extractActorsFromDetailText("Voice Actor: John Doe; Actor: Yua Mikami")).toEqual(["Yua Mikami"]);
    });
});

describe("rankAndPickActorCandidates", () => {
    const folders = [
        { folderId: "1", name: "三上悠亚合集 2024", path: "/演员/三上悠亚合集 2024" },
        { folderId: "2", name: "三上悠亚", path: "/演员/三上悠亚" },
        { folderId: "3", name: "三上", path: "/演员/三上" },
        { folderId: "4", name: "合集 - 桥本有菜", path: "/演员/合集 - 桥本有菜" },
        { folderId: "5", name: "葵司 精选", path: "/演员/葵司 精选" },
        { folderId: "6", name: "Excluded", path: "/演员/Excluded" },
    ];

    it("short-circuits on the first actor with any strong match (>=88)", () => {
        const result = rankAndPickActorCandidates(["三上悠亚", "葵司"], folders);
        expect(result.strong).toBe(true);
        expect(result.matchedActor).toBe("三上悠亚");
        expect(result.candidates.map((item) => item.folderId)).toEqual(["2", "1", "3"]);
        expect(result.candidates[0]).toMatchObject({ score: 100, level: "strong", matchType: "exact" });
    });

    it("prefers later actor with strong match over earlier actor with only weak match", () => {
        const result = rankAndPickActorCandidates(["桥本有菜", "葵司"], folders);
        expect(result.strong).toBe(true);
        expect(result.matchedActor).toBe("葵司");
        expect(result.candidates.map((item) => item.folderId)).toEqual(["5"]);
    });

    it("falls back to the first actor with weak matches when no actor has a strong match", () => {
        const result = rankAndPickActorCandidates(["无命中演员", "桥本有菜", "其他弱匹配"], [
            { folderId: "4", name: "合集 - 桥本有菜" },
            { folderId: "9", name: "合集 - 其他弱匹配" },
        ]);
        expect(result.strong).toBe(false);
        expect(result.matchedActor).toBe("桥本有菜");
        expect(result.candidates).toHaveLength(1);
        expect(result.candidates[0]).toMatchObject({ folderId: "4", score: 70, level: "weak" });
    });

    it("supports excludeFolderIds (Set and array), aliasGraph, maxResults, and stable tie-breaking", () => {
        const aliasGraph = parseMultilineActorAliases("鬼头桃菜 = 三上悠亚");
        const manyFolders = Array.from({ length: 8 }, (_, index) => ({
            folderId: `f-${index}`,
            name: `三上悠亚 ${String(8 - index).padStart(2, "0")}`,
        }));

        const limited = rankAndPickActorCandidates(["鬼头桃菜"], manyFolders, {
            aliasGraph,
            maxResults: 3,
            excludeFolderIds: new Set(["f-7"]),
        });
        expect(limited.strong).toBe(true);
        expect(limited.candidates).toHaveLength(3);
        expect(limited.candidates.map((item) => item.folderId)).toEqual(["f-6", "f-5", "f-4"]);

        const excludedArr = rankAndPickActorCandidates(["三上悠亚"], folders, {
            excludeFolderIds: ["2", "1", "3"],
        });
        expect(excludedArr).toEqual({
            matchedActor: "",
            strong: false,
            candidates: [],
        });

        // Numeric folderId compatibility with string/number excludeFolderIds
        const numericFolders = [
            { folderId: 101, name: "三上悠亚" },
            { folderId: 102, name: "三上悠亚 2024" },
        ];
        const excludedNumeric = rankAndPickActorCandidates(["三上悠亚"], numericFolders, {
            excludeFolderIds: ["101"],
        });
        expect(excludedNumeric.candidates.map((item) => item.folderId)).toEqual([102]);
        const excludedMixed = rankAndPickActorCandidates(["三上悠亚"], folders, {
            excludeFolderIds: new Set([2]),
        });
        expect(excludedMixed.candidates.map((item) => item.folderId)).toEqual(["1", "3"]);

        // Non-positive maxResults returns empty result consistently
        expect(rankAndPickActorCandidates(["三上悠亚"], folders, { maxResults: 0 })).toEqual({
            matchedActor: "",
            strong: false,
            candidates: [],
        });
        expect(rankAndPickActorCandidates(["三上悠亚"], folders, { maxResults: -3 })).toEqual({
            matchedActor: "",
            strong: false,
            candidates: [],
        });
    });

    it("returns empty result when no actor matches", () => {
        expect(rankAndPickActorCandidates(["未知演员"], folders)).toEqual({
            matchedActor: "",
            strong: false,
            candidates: [],
        });
        expect(rankAndPickActorCandidates([], folders)).toEqual({
            matchedActor: "",
            strong: false,
            candidates: [],
        });
    });
});
