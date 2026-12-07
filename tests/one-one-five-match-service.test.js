import { describe, expect, it, vi } from "vitest";
import { OneOneFiveMatchService } from "../src/services/one-one-five-match-service.js";
import {
    ONE115_MGSTAGE_PREFIX_MAP,
    ONE115_UNCENSORED_SOURCE_ALIASES,
    ONE115_VIDEO_EXTENSIONS,
    build115SearchVariants,
    findSiblingAssets,
    get115LowPriorityReason,
    matches115FileName,
    preview115Rename,
    rank115Candidates,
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
            { fileId: "c1", name: "ABC-123-C.jpg", isFolder: false },
            { fileId: "other", name: "ABC-123-CD2.srt", isFolder: false },
            { fileId: "dir", name: "ABC-123-C", isFolder: true },
        ];
        const siblings = findSiblingAssets(entries, "ABC-123-C.mp4");
        expect(siblings.subtitles.map(item => item.fileId)).toEqual(["s1", "s2"]);
        expect(siblings.covers.map(item => item.fileId)).toEqual(["c1"]);
        expect(siblings.all.map(item => item.fileId)).toEqual(["s1", "s2", "c1"]);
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

    it("falls through all variants up to numeric tail when only small (< 180 MB) or trailer files exist", async () => {
        const { service, offline } = setup(async (_id, keyword) => {
            if (keyword === "MIVR-1234") return page([file("MIVR-1234.mp4", "small", { size: 179 * 1024 * 1024 })]);
            if (keyword === "MIVR1234") return page([]);
            return page([file("MIVR-1234.mp4", "main", { size: 180 * 1024 * 1024 })]);
        });
        const result = await service.matchMovie({ carNum: "MIVR-1234" });
        expect(offline.searchFilePage.mock.calls.map(call => call[1])).toEqual(["MIVR-1234", "MIVR1234", "1234"]);
        expect(result.matches.map(item => [item.fileId, item.lowPriorityReason])).toEqual([
            ["main", ""],
            ["small", "小体积"],
        ]);
    });

    it("caps one pass at ten pages and resumes from the cursor with existing matches", async () => {
        const { service, offline } = setup(async (_id, keyword, options) => page([file("ABC123.mp4", String(options.offset), { size: 1024 ** 3 })], options.offset < 1000, options.offset + 100));
        const first = await service.matchMovie({ carNum: "ABC-123" });
        expect(first.complete).toBe(false);
        expect(first.matches).toHaveLength(10);
        expect(first.continuation.offset).toBe(1000);
        expect(offline.searchFilePage).toHaveBeenCalledTimes(10);
        const next = await service.matchMovie({ carNum: "ABC-123" }, { continuation: first.continuation });
        expect(next.complete).toBe(true);
        expect(next.matches).toHaveLength(11);
        expect(next.continuation).toBeNull();
    });

    it("reuses read-only accountId for 15s across distinct movies and bypasses on force or TTL expiry", async () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date("2026-12-07T00:00:00Z"));
            const { service, offline } = setup(async (_id, kw) => page([file(`${kw}.mp4`, kw, { size: 1024 ** 3 })]));
            const first = await service.matchMovie({ carNum: "ABC-123" });
            first.matches[0].name = "changed by caller";
            expect((await service.matchMovie({ carNum: "ABC-123" })).matches[0].name).toBe("ABC-123.mp4");
            expect(offline.getAccountIdentity).toHaveBeenCalledTimes(2);
            expect(offline.searchFilePage).toHaveBeenCalledTimes(1);

            await service.matchMovie({ carNum: "DEF-456" });
            expect(offline.getAccountIdentity).toHaveBeenCalledTimes(2);
            expect(offline.searchFilePage).toHaveBeenCalledTimes(2);

            offline.getAccountIdentity.mockResolvedValue({ accountId: "2" });
            await service.matchMovie({ carNum: "ABC-123" }, { force: true });
            expect(offline.getAccountIdentity).toHaveBeenCalledTimes(4);
            expect(offline.searchFilePage).toHaveBeenCalledTimes(3);

            offline.getAccountIdentity.mockResolvedValue({ accountId: "3" });
            vi.advanceTimersByTime(15_000);
            await service.matchMovie({ carNum: "ABC-123" });
            expect(offline.getAccountIdentity).toHaveBeenCalledTimes(6);
            expect(offline.searchFilePage).toHaveBeenCalledTimes(4);
        } finally {
            vi.useRealTimers();
        }
    });

    it("rejects a changed account before publishing or continuing results", async () => {
        const { service, offline } = setup(async () => page([file("ABC-123.mp4")]));
        offline.getAccountIdentity.mockResolvedValueOnce({ accountId: "1" }).mockResolvedValueOnce({ accountId: "2" });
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
        expect(offline.getAccountIdentity).toHaveBeenCalledTimes(3); // 2 from initial match + 1 live check before rename
        expect(offline.renameFile).toHaveBeenCalledTimes(3);
        expect(offline.renameFile).toHaveBeenNthCalledWith(1, "one115", "v1", "OLD-123.mp4", expect.objectContaining({ expectedAccountId: "1" }));
        expect(offline.renameFile).toHaveBeenNthCalledWith(2, "one115", "s1", "OLD-123.chs.srt", expect.objectContaining({ expectedAccountId: "1" }));
        expect(offline.renameFile).toHaveBeenNthCalledWith(3, "one115", "c1", "OLD-123.jpg", expect.objectContaining({ expectedAccountId: "1" }));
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

    it("never writes login-bound 115 match cache or mutations to IndexedDB or WebStorage", async () => {
        const openSpy = vi.fn(() => { throw new Error("unexpected indexedDB access"); });
        vi.stubGlobal("indexedDB", { open: openSpy });
        try {
            const { service } = setup(async () => page([file("ABC-123.mp4", "v1", { size: 1024 ** 3 })]));
            await service.matchMovie({ carNum: "ABC-123" });
            expect(openSpy).not.toHaveBeenCalled();
            expect(service.cache.size).toBe(1);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it("preserves disc suffixes while accepting compact padded aliases", () => {
        expect(matches115FileName("mdvr00317-3.mp4", "MDVR-317")).toBe(true);
        expect(matches115FileName("START-0657.mp4", "START-657")).toBe(false);
        expect(matches115FileName("MIVR00345-5 ABC-123.mp4", "MIVR-345")).toBe(false);
        expect(preview115Rename("mdvr00317-3-4K-C.mp4", "MDVR-317")).toBe("MDVR-317-3-4K-C.mp4");
    });

    it("renders the rename template with safe filename characters and the original extension", () => {
        const name = "mdvr00317-3-4K-C.mp4";
        expect(preview115Rename(name, "mdvr-317", { template: "${code}${suffix}" })).toBe(preview115Rename(name, "mdvr-317"));
        expect(preview115Rename(name, "mdvr-317", {
            template: "${code} - ${title} [${actors}]${suffix}", title: 'A/B:C*D?E"F<G>H|I\\J', actors: "A/B",
        })).toBe("MDVR-317 - ABCDEFGHIJ [AB]-3-4K-C.mp4");
        expect(preview115Rename(name, "mdvr-317", { template: "${title}" })).toBe("MDVR-317-3-4K-C.mp4");
    });
});
