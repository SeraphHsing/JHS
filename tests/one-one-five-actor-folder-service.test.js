import { describe, expect, it, vi } from "vitest";
import {
    ACTOR_FOLDER_CACHE_TTL_MS,
    ACTOR_FOLDER_CIRCUIT_BREAKER_MS,
    ACTOR_SEARCH_MAX_PAGES,
    ACTOR_SEARCH_PAGE_LIMIT,
    MAX_PATH_VERIFY_IDS_PER_CALL,
    OneOneFiveActorFolderService,
} from "../src/services/one-one-five-actor-folder-service.js";
import { JhsError } from "../src/core/jhs-error.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";

function createDeferred() {
    /** @type {(value: any) => void} */
    let resolve = () => {};
    /** @type {(reason?: any) => void} */
    let reject = () => {};
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function createClock(start = 1_700_000_000_000) {
    let current = start;
    return {
        now: () => current,
        advance: (ms) => { current += ms; },
    };
}

function createStorage(favorites = []) {
    return {
        get: vi.fn((key) => (key === "favorite_actresses" ? favorites : null)),
    };
}

function createDirEntry(path, chainIds) {
    return {
        path,
        breadcrumbs: chainIds.map((id) => ({ folderId: String(id), name: String(id) })),
        items: [],
        hasMore: false,
    };
}

function createListDirectoryMock(map) {
    return vi.fn(async (_integrationId, folderId) => {
        const key = String(folderId);
        if (Object.prototype.hasOwnProperty.call(map, key)) {
            const val = map[key];
            if (typeof val === "function") return val(folderId);
            return val;
        }
        throw new Error(`unexpected listDirectory call for folderId=${key}`);
    });
}

function createOfflineMock(overrides = {}) {
    return {
        getAccountIdentity: vi.fn(async () => ({ accountId: "acc-1" })),
        ensureFolderPath: vi.fn(async () => ({ folderId: "100", path: "/演员", created: false, exists: true })),
        searchFolders: vi.fn(async () => ({ items: [], total: 0, nextOffset: 0, hasMore: false, scanned: 0 })),
        listDirectory: vi.fn(async () => {
            throw new Error("listDirectory must NOT be called in actor folder search");
        }),
        ...overrides,
    };
}

describe("OneOneFiveActorFolderService", () => {
    it("exports expected timing and pagination constants", () => {
        expect(ACTOR_FOLDER_CACHE_TTL_MS).toBe(60_000);
        expect(ACTOR_FOLDER_CIRCUIT_BREAKER_MS).toBe(120_000);
        expect(ACTOR_SEARCH_PAGE_LIMIT).toBe(50);
        expect(ACTOR_SEARCH_MAX_PAGES).toBe(2);
        expect(MAX_PATH_VERIFY_IDS_PER_CALL).toBe(24);
    });

    describe("root path mode (errata 1)", () => {
        it("resolves rootPath read-only and returns root-missing without searching or creating when missing", async () => {
            const offline = createOfflineMock({
                ensureFolderPath: vi.fn(async () => ({ folderId: null, path: "/不存在", created: false, exists: false })),
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            const result = await service.matchActors(["三上悠亚"], { rootPath: "/不存在" });

            expect(result).toEqual({
                status: "root-missing",
                candidates: [],
                matchedActor: "",
                strong: false,
                mode: "root",
            });
            expect(offline.ensureFolderPath).toHaveBeenCalledTimes(1);
            expect(offline.ensureFolderPath).toHaveBeenCalledWith(
                "one115",
                "/不存在",
                expect.objectContaining({ create: false }),
            );
            expect(offline.searchFolders).not.toHaveBeenCalled();
            expect(offline.listDirectory).not.toHaveBeenCalled();
        });

        it("searches with cid, drops entries with missing/empty/wrong parentFolderId, and verifies direct child meta via listDirectory", async () => {
            const listDirectory = createListDirectoryMock({
                200: createDirEntry("/演员", ["200"]),
                204: createDirEntry("/演员/三上悠亚 精选", ["200", "204"]),
            });
            const offline = createOfflineMock({
                ensureFolderPath: vi.fn(async () => ({ folderId: "200", path: "/演员", created: false, exists: true })),
                searchFolders: vi.fn(async () => ({
                    items: [
                        { folderId: "201", parentFolderId: "999", name: "三上悠亚" },
                        { folderId: "202", parentFolderId: "", name: "三上悠亚" },
                        { folderId: "203", name: "三上悠亚" },
                        { folderId: "204", parentFolderId: "200", name: "三上悠亚 精选" },
                    ],
                    total: 4,
                    nextOffset: 4,
                    hasMore: false,
                    scanned: 4,
                })),
                listDirectory,
            });
            const resolveFolderPaths = vi.fn(async () => ({}));
            const service = new OneOneFiveActorFolderService({
                offline,
                storage: createStorage(),
                resolveFolderPaths,
            });

            const result = await service.matchActors(["三上悠亚"], { rootPath: " /演员/ " });

            expect(result.status).toBe("matched");
            expect(result.mode).toBe("root");
            expect(result.strong).toBe(true);
            expect(result.matchedActor).toBe("三上悠亚");
            expect(result.candidates).toHaveLength(1);
            expect(result.candidates[0]).toMatchObject({
                folderId: "204",
                parentFolderId: "200",
                name: "三上悠亚 精选",
                path: "/演员/三上悠亚 精选",
                ancestorIds: ["200"],
                score: 88,
            });
            expect(offline.searchFolders).toHaveBeenCalledWith(
                "one115",
                "三上悠亚",
                expect.objectContaining({ cid: "200", offset: 0, limit: 50 }),
            );
            expect(listDirectory.mock.calls.map((call) => call[1])).toEqual(["200", "204"]);
            expect(resolveFolderPaths).not.toHaveBeenCalled();
        });

        it("returns truncated (never empty) when 2 pages still have hasMore without a strong match", async () => {
            const listDirectory = createListDirectoryMock({
                200: createDirEntry("/演员", ["200"]),
                301: createDirEntry("/演员/合集 三上悠亚", ["200", "301"]),
            });
            const offline = createOfflineMock({
                ensureFolderPath: vi.fn(async () => ({ folderId: "200", path: "/演员", created: false, exists: true })),
                searchFolders: vi.fn(async (_id, _variant, opts) => {
                    if (opts.offset === 0) {
                        return {
                            items: [{ folderId: "301", parentFolderId: "200", name: "合集 三上悠亚" }],
                            total: 150,
                            nextOffset: 50,
                            hasMore: true,
                            scanned: 50,
                        };
                    }
                    return {
                        items: [],
                        total: 150,
                        nextOffset: 100,
                        hasMore: true,
                        scanned: 50,
                    };
                }),
                listDirectory,
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            const result = await service.matchActors(["三上悠亚"], {
                rootPath: "/演员",
                aliasesText: "三上悠亚 = 鬼头桃菜",
            });

            expect(result.status).toBe("truncated");
            expect(result.truncated).toBe(true);
            expect(result.strong).toBe(false);
            expect(result.mode).toBe("root");
            expect(result.matchedActor).toBe("三上悠亚");
            expect(result.candidates.map((c) => c.folderId)).toEqual(["301"]);
            expect(listDirectory.mock.calls.map((call) => call[1])).toEqual(["200", "301"]);
            // Variant 1 ("三上悠亚") and Variant 2 ("鬼头桃菜") each fetch at most 2 pages (offsets 0, 50)
            expect(offline.searchFolders).toHaveBeenCalledTimes(4);
            expect(offline.searchFolders.mock.calls.map((call) => [call[1], call[2].offset])).toEqual([
                ["三上悠亚", 0],
                ["三上悠亚", 50],
                ["鬼头桃菜", 0],
                ["鬼头桃菜", 50],
            ]);
        });

        it("returns truncated with empty candidates when no matches exist but hasMore is true after 2 pages", async () => {
            const offline = createOfflineMock({
                ensureFolderPath: vi.fn(async () => ({ folderId: "200", path: "/演员", created: false, exists: true })),
                searchFolders: vi.fn(async (_id, _variant, opts) => ({
                    items: [],
                    total: 200,
                    nextOffset: opts.offset + 50,
                    hasMore: true,
                    scanned: 50,
                })),
                listDirectory: createListDirectoryMock({
                    200: createDirEntry("/演员", ["200"]),
                }),
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            const result = await service.matchActors(["未知演员"], { rootPath: "/演员" });

            expect(result.status).toBe("truncated");
            expect(result.truncated).toBe(true);
            expect(result.candidates).toEqual([]);
            expect(result.strong).toBe(false);
        });

        it("returns empty only when all pages are exhausted without matches", async () => {
            const offline = createOfflineMock({
                ensureFolderPath: vi.fn(async () => ({ folderId: "200", path: "/演员", created: false, exists: true })),
                searchFolders: vi.fn(async () => ({
                    items: [{ folderId: "401", parentFolderId: "999", name: "未知演员" }],
                    total: 1,
                    nextOffset: 1,
                    hasMore: false,
                    scanned: 1,
                })),
                listDirectory: createListDirectoryMock({
                    200: createDirEntry("/演员", ["200"]),
                }),
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            const result = await service.matchActors(["未知演员"], { rootPath: "/演员" });

            expect(result).toEqual({
                status: "empty",
                candidates: [],
                matchedActor: "",
                strong: false,
                mode: "root",
            });
        });

        it("short-circuits immediately on page 1 strong match without fetching page 2 or next actor", async () => {
            const offline = createOfflineMock({
                ensureFolderPath: vi.fn(async () => ({ folderId: "200", path: "/演员", created: false, exists: true })),
                searchFolders: vi.fn(async () => ({
                    items: [{ folderId: "501", parentFolderId: "200", name: "三上悠亚" }],
                    total: 120,
                    nextOffset: 50,
                    hasMore: true,
                    scanned: 50,
                })),
                listDirectory: createListDirectoryMock({
                    200: createDirEntry("/演员", ["200"]),
                    501: createDirEntry("/演员/三上悠亚", ["200", "501"]),
                }),
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            const result = await service.matchActors(["三上悠亚", "桥本有菜"], { rootPath: "/演员" });

            expect(result.status).toBe("matched");
            expect(result.strong).toBe(true);
            expect(result.matchedActor).toBe("三上悠亚");
            expect(result.candidates[0].score).toBe(100);
            expect(result.candidates[0].path).toBe("/演员/三上悠亚");
            expect(result.candidates[0].ancestorIds).toEqual(["200"]);
            expect(offline.searchFolders).toHaveBeenCalledTimes(1);
        });
    });

    describe("global mode", () => {
        it("omits cid, filters default download folder, and verifies final candidate meta via listDirectory", async () => {
            const listDirectory = createListDirectoryMock({
                888: createDirEntry("/云下载", ["888"]),
                701: createDirEntry("/收藏/合集 三上悠亚", ["10", "701"]),
            });
            const offline = createOfflineMock({
                searchFolders: vi.fn(async () => ({
                    items: [
                        { folderId: "888", parentFolderId: "0", name: "三上悠亚" },
                        { folderId: "701", parentFolderId: "10", name: "合集 三上悠亚" },
                    ],
                    total: 2,
                    nextOffset: 2,
                    hasMore: false,
                    scanned: 2,
                })),
                listDirectory,
            });
            const resolveFolderPaths = vi.fn(async () => ({ 701: "/旧缓存路径" }));
            const service = new OneOneFiveActorFolderService({
                offline,
                storage: createStorage(),
                resolveFolderPaths,
            });

            const result = await service.matchActors(["三上悠亚"], {
                defaultDownloadFolderId: "888",
            });

            expect(result.mode).toBe("global");
            expect(result.status).toBe("matched");
            expect(result.strong).toBe(false);
            expect(result.candidates).toHaveLength(1);
            expect(result.candidates[0]).toMatchObject({
                folderId: "701",
                path: "/收藏/合集 三上悠亚",
                ancestorIds: ["10"],
            });
            expect(result.filteredOut).toEqual({
                selfOrExcluded: 0,
                codeFolder: 0,
                downloadFolder: 1,
                unverified: 0,
                total: 1,
            });
            expect(resolveFolderPaths).not.toHaveBeenCalled();
            const searchCallOptions = offline.searchFolders.mock.calls[0][2];
            expect(searchCallOptions).not.toHaveProperty("cid");
        });

        it("returns empty with filteredOut when default download folder is the only candidate", async () => {
            const offline = createOfflineMock({
                searchFolders: vi.fn(async () => ({
                    items: [{ folderId: "888", parentFolderId: "0", name: "云下载" }],
                    total: 1,
                    nextOffset: 1,
                    hasMore: false,
                    scanned: 1,
                })),
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            const result = await service.matchActors(["云下载"]);

            expect(result).toEqual({
                status: "empty",
                candidates: [],
                matchedActor: "",
                strong: false,
                mode: "global",
                filteredOut: {
                    selfOrExcluded: 0,
                    codeFolder: 0,
                    downloadFolder: 1,
                    unverified: 0,
                    total: 1,
                },
            });
        });

        it("blocks unverified candidate by default (strictExclude: true) when listDirectory and resolveFolderPaths fail", async () => {
            const offline = createOfflineMock({
                searchFolders: vi.fn(async () => ({
                    items: [{ folderId: "701", parentFolderId: "10", name: "三上悠亚" }],
                    total: 1,
                    nextOffset: 1,
                    hasMore: false,
                    scanned: 1,
                })),
                listDirectory: vi.fn(async () => {
                    throw new Error("listDirectory failed");
                }),
            });
            const resolveFolderPaths = vi.fn(async () => {
                throw new Error("path resolve failed");
            });
            const service = new OneOneFiveActorFolderService({
                offline,
                storage: createStorage(),
                resolveFolderPaths,
            });

            const result = await service.matchActors(["三上悠亚"]);

            expect(result).toEqual({
                status: "empty",
                candidates: [],
                matchedActor: "",
                strong: false,
                mode: "global",
                pathUnverified: true,
                filteredOut: {
                    selfOrExcluded: 0,
                    codeFolder: 0,
                    downloadFolder: 0,
                    unverified: 1,
                    total: 1,
                },
            });
        });

        it("degrades gracefully with pathUnverified when strictExclude is false and listDirectory fails", async () => {
            const offline = createOfflineMock({
                searchFolders: vi.fn(async () => ({
                    items: [{ folderId: "701", parentFolderId: "10", name: "三上悠亚" }],
                    total: 1,
                    nextOffset: 1,
                    hasMore: false,
                    scanned: 1,
                })),
                listDirectory: vi.fn(async () => {
                    throw new Error("listDirectory failed");
                }),
            });
            const resolveFolderPaths = vi.fn(async () => ({ 701: "/收藏/三上悠亚" }));
            const service = new OneOneFiveActorFolderService({
                offline,
                storage: createStorage(),
                resolveFolderPaths,
            });

            const result = await service.matchActors(["三上悠亚"], { strictExclude: false });

            expect(result.status).toBe("matched");
            expect(result.strong).toBe(true);
            expect(result.pathUnverified).toBe(true);
            expect(result.candidates[0].folderId).toBe("701");
            expect(result.candidates[0].path).toBe("/收藏/三上悠亚");
            expect(resolveFolderPaths).toHaveBeenCalledTimes(1);
        });

        it("propagates AUTH_REQUIRED and AbortError from listDirectory as error without silent fallback or tripping breaker", async () => {
            const listDirectory = vi.fn()
                .mockRejectedValueOnce(new JhsError("AUTH_REQUIRED", "登录失效", { source: "one115" }))
                .mockRejectedValueOnce(new DOMException("The operation was aborted.", "AbortError"))
                .mockResolvedValueOnce(createDirEntry("/收藏/三上悠亚", ["10", "701"]));
            const offline = createOfflineMock({
                searchFolders: vi.fn(async () => ({
                    items: [{ folderId: "701", parentFolderId: "10", name: "三上悠亚" }],
                    total: 1,
                    nextOffset: 1,
                    hasMore: false,
                    scanned: 1,
                })),
                listDirectory,
            });
            const resolveFolderPaths = vi.fn(async () => ({ 701: "/回退路径" }));
            const service = new OneOneFiveActorFolderService({
                offline,
                storage: createStorage(),
                resolveFolderPaths,
            });

            const authResult = await service.matchActors(["三上悠亚"], { accountId: "acc-1" });
            expect(authResult.status).toBe("error");
            expect(authResult.candidates).toEqual([]);
            expect(authResult.error).toContain("登录失效");
            expect(resolveFolderPaths).not.toHaveBeenCalled();

            const abortResult = await service.matchActors(["三上悠亚"], { accountId: "acc-1" });
            expect(abortResult.status).toBe("error");
            expect(abortResult.candidates).toEqual([]);
            expect(resolveFolderPaths).not.toHaveBeenCalled();

            // Circuit breaker must stay closed after AUTH_REQUIRED and AbortError
            const recovered = await service.matchActors(["三上悠亚"], { accountId: "acc-1" });
            expect(recovered.status).toBe("matched");
            expect(recovered.candidates[0].path).toBe("/收藏/三上悠亚");
            expect(recovered.candidates[0].ancestorIds).toEqual(["10"]);
        });

        it("does not pollute cached global candidates when caller mutates returned result", async () => {
            const clock = createClock();
            const offline = createOfflineMock({
                searchFolders: vi.fn(async () => ({
                    items: [{ folderId: "702", parentFolderId: "10", name: "三上悠亚" }],
                    total: 1,
                    nextOffset: 1,
                    hasMore: false,
                    scanned: 1,
                })),
                listDirectory: createListDirectoryMock({
                    702: createDirEntry("/收藏/三上悠亚", ["10", "702"]),
                }),
            });
            const service = new OneOneFiveActorFolderService({
                offline,
                storage: createStorage(),
                now: clock.now,
            });

            const first = await service.matchActors(["三上悠亚"], { accountId: "acc-1" });
            first.candidates[0].name = "MUTATED_NAME";
            first.candidates[0].path = "/MUTATED";
            first.candidates[0].ancestorIds.push("MUTATED_ANCESTOR");
            first.candidates.push({ folderId: "999", name: "INJECTED", score: 100, level: "strong", matchType: "exact", matchedVariant: "x" });

            clock.advance(ACTOR_FOLDER_CACHE_TTL_MS - 1);
            const second = await service.matchActors(["三上悠亚"], { accountId: "acc-1" });
            expect(offline.searchFolders).toHaveBeenCalledTimes(1);
            expect(offline.listDirectory).toHaveBeenCalledTimes(1);
            expect(second.candidates).toHaveLength(1);
            expect(second.candidates[0]).toMatchObject({
                folderId: "702",
                name: "三上悠亚",
                path: "/收藏/三上悠亚",
                ancestorIds: ["10"],
            });
        });

        it("returns truncated when global search hasMore is true after 2 pages without strong match", async () => {
            const offline = createOfflineMock({
                searchFolders: vi.fn(async (_id, _variant, opts) => ({
                    items: [],
                    total: 120,
                    nextOffset: opts.offset + 50,
                    hasMore: true,
                    scanned: 50,
                })),
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            const result = await service.matchActors(["无强匹配"], {});

            expect(result.status).toBe("truncated");
            expect(result.truncated).toBe(true);
            expect(result.mode).toBe("global");
        });
    });

    describe("detailText, favorite_actresses, and wiki aliases", () => {
        it("extracts detailText actors first, combines favorite_actresses and aliasesText, and ignores storage failure", async () => {
            const offline = createOfflineMock({
                searchFolders: vi.fn(async (_id, variant) => {
                    if (variant === "鬼头桃菜") {
                        return {
                            items: [{ folderId: "901", parentFolderId: "1", name: "鬼头桃菜" }],
                            total: 1,
                            nextOffset: 1,
                            hasMore: false,
                            scanned: 1,
                        };
                    }
                    return { items: [], total: 0, nextOffset: 0, hasMore: false, scanned: 0 };
                }),
                listDirectory: createListDirectoryMock({
                    901: createDirEntry("/演员库/鬼头桃菜", ["1", "901"]),
                }),
            });
            const storage = createStorage([{ name: "三上悠亚", allName: ["鬼头桃菜"] }]);
            const service = new OneOneFiveActorFolderService({ offline, storage });

            const result = await service.matchActors(["其他演员"], {
                detailText: "演员: 三上悠亚, 其他演员",
                parseDetailText: true,
            });

            expect(result.status).toBe("matched");
            expect(result.strong).toBe(true);
            expect(result.matchedActor).toBe("三上悠亚");
            expect(result.candidates[0].folderId).toBe("901");

            const failingStorage = {
                get: vi.fn(() => { throw new Error("storage unavailable"); }),
            };
            const service2 = new OneOneFiveActorFolderService({ offline, storage: failingStorage });
            const degraded = await service2.matchActors(["其他演员"], { parseDetailText: false });
            expect(degraded.status).toBe("empty");
        });

        it("calls actressInfo.lookupAliases lazily only when useWikiAliases is true and local aliases are absent, degrading on error", async () => {
            const offline = createOfflineMock({
                searchFolders: vi.fn(async (_id, variant) => {
                    if (variant === "深田咏美") {
                        return {
                            items: [{ folderId: "950", parentFolderId: "1", name: "深田咏美" }],
                            total: 1,
                            nextOffset: 1,
                            hasMore: false,
                            scanned: 1,
                        };
                    }
                    return { items: [], total: 0, nextOffset: 0, hasMore: false, scanned: 0 };
                }),
                listDirectory: createListDirectoryMock({
                    950: createDirEntry("/演员库/深田咏美", ["1", "950"]),
                }),
            });
            const lookupAliases = vi.fn(async (actor) => {
                if (actor === "天海こころ") return ["深田咏美"];
                throw new Error("wiki 404");
            });
            const service = new OneOneFiveActorFolderService({
                offline,
                storage: createStorage([{ name: "本地已有别名", allName: ["别名A"] }]),
                actressInfo: { lookupAliases },
            });

            // Without useWikiAliases: never called
            await service.matchActors(["天海こころ"]);
            expect(lookupAliases).not.toHaveBeenCalled();

            // With local aliases present: skipped
            await service.matchActors(["本地已有别名"], { useWikiAliases: true });
            expect(lookupAliases).not.toHaveBeenCalled();

            // With useWikiAliases and no local alias: succeeds via wiki alias
            const matched = await service.matchActors(["天海こころ", "失败演员"], { useWikiAliases: true });
            expect(matched.status).toBe("matched");
            expect(matched.candidates[0].folderId).toBe("950");
            expect(lookupAliases).toHaveBeenCalledTimes(1);
            expect(lookupAliases).toHaveBeenCalledWith("天海こころ", expect.objectContaining({ scope: undefined }));

            // Wiki error degrades gracefully without breaking matchActors or tripping circuit breaker
            const degraded = await service.matchActors(["失败演员"], { useWikiAliases: true });
            expect(degraded.status).toBe("empty");
            expect(lookupAliases).toHaveBeenCalledTimes(2);
        });
    });

    describe("cache, singleflight, and account isolation", () => {
        it("caches search results for 60s, isolates by accountId, copies results defensively, and supports invalidation", async () => {
            const clock = createClock();
            let activeAccount = "acc-1";
            const offline = createOfflineMock({
                getAccountIdentity: vi.fn(async () => ({ accountId: activeAccount })),
                ensureFolderPath: vi.fn(async () => ({ folderId: "200", path: "/演员", created: false, exists: true })),
                searchFolders: vi.fn(async () => ({
                    items: [{ folderId: "601", parentFolderId: "200", name: "三上悠亚" }],
                    total: 1,
                    nextOffset: 1,
                    hasMore: false,
                    scanned: 1,
                })),
                listDirectory: createListDirectoryMock({
                    200: createDirEntry("/演员", ["200"]),
                    601: createDirEntry("/演员/三上悠亚", ["200", "601"]),
                }),
            });
            const service = new OneOneFiveActorFolderService({
                offline,
                storage: createStorage(),
                now: clock.now,
            });

            const first = await service.matchActors(["三上悠亚"], { rootPath: "/演员", accountId: "acc-1" });
            first.candidates[0].name = "MUTATED_BY_CALLER";

            clock.advance(ACTOR_FOLDER_CACHE_TTL_MS - 1);
            const second = await service.matchActors(["三上悠亚"], { rootPath: "/演员", accountId: "acc-1" });
            expect(second.candidates[0].name).toBe("三上悠亚");
            expect(offline.searchFolders).toHaveBeenCalledTimes(1);
            expect(offline.ensureFolderPath).toHaveBeenCalledTimes(1);

            // Different account must not reuse acc-1 cache
            activeAccount = "acc-2";
            await service.matchActors(["三上悠亚"], { rootPath: "/演员", accountId: "acc-2" });
            expect(offline.searchFolders).toHaveBeenCalledTimes(2);

            // Invalidate only acc-1
            service.invalidateCache("acc-1");
            activeAccount = "acc-2";
            await service.matchActors(["三上悠亚"], { rootPath: "/演员", accountId: "acc-2" });
            expect(offline.searchFolders).toHaveBeenCalledTimes(2);

            activeAccount = "acc-1";
            await service.matchActors(["三上悠亚"], { rootPath: "/演员", accountId: "acc-1" });
            expect(offline.searchFolders).toHaveBeenCalledTimes(3);

            // TTL expiry forces refresh
            clock.advance(ACTOR_FOLDER_CACHE_TTL_MS);
            await service.matchActors(["三上悠亚"], { rootPath: "/演员", accountId: "acc-1" });
            expect(offline.searchFolders).toHaveBeenCalledTimes(4);

            // Global invalidate clears everything
            service.invalidateCache();
            activeAccount = "acc-2";
            await service.matchActors(["三上悠亚"], { rootPath: "/演员", accountId: "acc-2" });
            expect(offline.searchFolders).toHaveBeenCalledTimes(5);
        });

        it("deduplicates concurrent requests via singleflight and skips writing stale cache after invalidateCache", async () => {
            const ensureDeferred = createDeferred();
            const searchDeferred = createDeferred();
            const offline = createOfflineMock({
                ensureFolderPath: vi.fn(() => ensureDeferred.promise),
                searchFolders: vi.fn(() => searchDeferred.promise),
                listDirectory: createListDirectoryMock({
                    200: createDirEntry("/演员", ["200"]),
                    601: createDirEntry("/演员/三上悠亚", ["200", "601"]),
                }),
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            const p1 = service.matchActors(["三上悠亚"], { rootPath: "/演员", accountId: "acc-1" });
            const p2 = service.matchActors(["三上悠亚"], { rootPath: "/演员", accountId: "acc-1" });

            await vi.waitFor(() => {
                expect(offline.ensureFolderPath).toHaveBeenCalledTimes(1);
            });
            ensureDeferred.resolve({ folderId: "200", path: "/演员", created: false, exists: true });
            await vi.waitFor(() => {
                expect(offline.searchFolders).toHaveBeenCalledTimes(1);
            });

            // Invalidate while in-flight so resolved result must not populate cache
            service.invalidateCache("acc-1");
            searchDeferred.resolve({
                items: [{ folderId: "601", parentFolderId: "200", name: "三上悠亚" }],
                total: 1,
                nextOffset: 1,
                hasMore: false,
                scanned: 1,
            });

            const [r1, r2] = await Promise.all([p1, p2]);
            expect(r1.status).toBe("matched");
            expect(r2.status).toBe("matched");

            // Next call should miss cache because it was invalidated mid-flight
            offline.ensureFolderPath.mockResolvedValueOnce({ folderId: "200", path: "/演员", created: false, exists: true });
            offline.searchFolders.mockResolvedValueOnce({ items: [], total: 0, nextOffset: 0, hasMore: false, scanned: 0 });
            const r3 = await service.matchActors(["三上悠亚"], { rootPath: "/演员", accountId: "acc-1" });
            expect(r3.status).toBe("empty");
            expect(offline.searchFolders).toHaveBeenCalledTimes(2);
        });

        it("keeps stale epoch rejection from deleting new inFlight or tripping current account breaker", async () => {
            const firstDeferred = createDeferred();
            const secondDeferred = createDeferred();
            const offline = createOfflineMock({
                searchFolders: vi.fn()
                    .mockImplementationOnce(() => firstDeferred.promise)
                    .mockImplementationOnce(() => secondDeferred.promise),
                listDirectory: createListDirectoryMock({
                    602: createDirEntry("/收藏/三上悠亚", ["1", "602"]),
                }),
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            const p1 = service.matchActors(["三上悠亚"], { accountId: "acc-1" });
            await vi.waitFor(() => {
                expect(offline.searchFolders).toHaveBeenCalledTimes(1);
            });

            service.invalidateCache();
            const p2 = service.matchActors(["三上悠亚"], { accountId: "acc-1" });
            await vi.waitFor(() => {
                expect(offline.searchFolders).toHaveBeenCalledTimes(2);
            });

            // Stale epoch fails after invalidation; must neither trip breaker nor evict p2's inFlight entry
            firstDeferred.reject(new JhsError("RATE_LIMITED", "stale rate limit", { source: "one115" }));
            await p1;

            // p3 must join p2's inFlight entry rather than starting a 3rd request
            const p3 = service.matchActors(["三上悠亚"], { accountId: "acc-1" });
            await Promise.resolve();
            expect(offline.searchFolders).toHaveBeenCalledTimes(2);

            secondDeferred.resolve({
                items: [{ folderId: "602", parentFolderId: "1", name: "三上悠亚" }],
                total: 1,
                nextOffset: 1,
                hasMore: false,
                scanned: 1,
            });
            const [r2, r3] = await Promise.all([p2, p3]);
            expect(r2.status).toBe("matched");
            expect(r3.status).toBe("matched");

            // Circuit breaker must stay closed after stale rejection
            const r4 = await service.matchActors(["三上悠亚"], { accountId: "acc-1" });
            expect(r4.status).toBe("matched");
            expect(offline.searchFolders).toHaveBeenCalledTimes(2);
        });

        it("ref-counts shared AbortController signal across singleflight waiters and aborts underlying request only when all waiters abort", async () => {
            const sharedDeferred1 = createDeferred();
            /** @type {AbortSignal | undefined} */
            let capturedSignal1;
            const sharedDeferred2 = createDeferred();
            /** @type {AbortSignal | undefined} */
            let capturedSignal2;
            const offline = createOfflineMock({
                searchFolders: vi.fn()
                    .mockImplementationOnce((_id, _variant, opts) => {
                        capturedSignal1 = opts.signal;
                        return sharedDeferred1.promise;
                    })
                    .mockImplementationOnce((_id, _variant, opts) => {
                        capturedSignal2 = opts.signal;
                        return sharedDeferred2.promise;
                    })
                    .mockResolvedValueOnce({ items: [], total: 0, nextOffset: 0, hasMore: false, scanned: 0 }),
                listDirectory: createListDirectoryMock({
                    610: createDirEntry("/收藏/三上悠亚", ["1", "610"]),
                }),
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            // Case 1: only waiter A aborts -> waiter B still succeeds, underlying signal NOT aborted
            const acA = new AbortController();
            const acB = new AbortController();
            const pA = service.matchActors(["三上悠亚"], { accountId: "acc-1", signal: acA.signal });
            const pB = service.matchActors(["三上悠亚"], { accountId: "acc-1", signal: acB.signal });
            await vi.waitFor(() => {
                expect(offline.searchFolders).toHaveBeenCalledTimes(1);
            });

            acA.abort();
            const rA = await pA;
            expect(rA.status).toBe("error");
            expect(capturedSignal1?.aborted).toBe(false);

            sharedDeferred1.resolve({
                items: [{ folderId: "610", parentFolderId: "1", name: "三上悠亚" }],
                total: 1,
                nextOffset: 1,
                hasMore: false,
                scanned: 1,
            });
            const rB = await pB;
            expect(rB.status).toBe("matched");
            expect(rB.candidates[0].folderId).toBe("610");

            // Case 2: both waiters abort -> underlying signal IS aborted, circuit breaker remains closed
            const acC = new AbortController();
            const acD = new AbortController();
            const pC = service.matchActors(["桥本有菜"], { accountId: "acc-1", signal: acC.signal });
            const pD = service.matchActors(["桥本有菜"], { accountId: "acc-1", signal: acD.signal });
            await vi.waitFor(() => {
                expect(offline.searchFolders).toHaveBeenCalledTimes(2);
            });

            acC.abort();
            expect((await pC).status).toBe("error");
            expect(capturedSignal2?.aborted).toBe(false);

            acD.abort();
            expect((await pD).status).toBe("error");
            expect(capturedSignal2?.aborted).toBe(true);

            // Let underlying deferred reject with AbortError after everyone detached; must not trip breaker
            sharedDeferred2.reject(new DOMException("The operation was aborted.", "AbortError"));
            await Promise.resolve();
            const after = await service.matchActors(["桥本有菜"], { accountId: "acc-1" });
            expect(after.status).toBe("empty");
            expect(offline.searchFolders).toHaveBeenCalledTimes(3);
        });

        it("forwards ref-counted shared LifecycleScope to scope-only adapter without aborting waiter B when scopeA disposes", async () => {
            const deferred1 = createDeferred();
            const deferred2 = createDeferred();
            /** @type {any} */
            let capturedScope1;
            /** @type {any} */
            let capturedScope2;
            const offline = createOfflineMock({
                searchFolders: vi.fn()
                    // Real 115 adapter reads options.scope only and ignores options.signal.
                    .mockImplementationOnce((_id, _variant, opts) => {
                        capturedScope1 = opts.scope;
                        return deferred1.promise;
                    })
                    .mockImplementationOnce((_id, _variant, opts) => {
                        capturedScope2 = opts.scope;
                        return deferred2.promise;
                    })
                    .mockResolvedValueOnce({ items: [], total: 0, nextOffset: 0, hasMore: false, scanned: 0 }),
                listDirectory: createListDirectoryMock({
                    620: createDirEntry("/收藏/三上悠亚", ["1", "620"]),
                }),
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            // Case 1: two callers with independent LifecycleScopes share one singleflight request.
            const scopeA = new LifecycleScope("actor-caller-a");
            const scopeB = new LifecycleScope("actor-caller-b");
            const pA = service.matchActors(["三上悠亚"], { accountId: "acc-1", scope: scopeA });
            const pB = service.matchActors(["三上悠亚"], { accountId: "acc-1", scope: scopeB });
            await vi.waitFor(() => {
                expect(offline.searchFolders).toHaveBeenCalledTimes(1);
            });

            expect(capturedScope1).toBeInstanceOf(LifecycleScope);
            expect(capturedScope1).not.toBe(scopeA);
            expect(capturedScope1).not.toBe(scopeB);

            scopeA.dispose();
            const rA = await pA;
            expect(rA.status).toBe("error");
            expect(capturedScope1.signal.aborted).toBe(false);
            expect(() => capturedScope1.assertActive()).not.toThrow();

            deferred1.resolve({
                items: [{ folderId: "620", parentFolderId: "1", name: "三上悠亚" }],
                total: 1,
                nextOffset: 1,
                hasMore: false,
                scanned: 1,
            });
            const rB = await pB;
            expect(rB.status).toBe("matched");
            expect(rB.candidates[0].folderId).toBe("620");
            scopeB.dispose();

            // Case 2: disposing all caller scopes aborts sharedScope and assertActive throws AbortError, without tripping breaker.
            const scopeC = new LifecycleScope("actor-caller-c");
            const scopeD = new LifecycleScope("actor-caller-d");
            const pC = service.matchActors(["桥本有菜"], { accountId: "acc-1", scope: scopeC });
            const pD = service.matchActors(["桥本有菜"], { accountId: "acc-1", scope: scopeD });
            await vi.waitFor(() => {
                expect(offline.searchFolders).toHaveBeenCalledTimes(2);
            });

            scopeC.dispose();
            expect((await pC).status).toBe("error");
            expect(capturedScope2.signal.aborted).toBe(false);
            expect(() => capturedScope2.assertActive()).not.toThrow();

            scopeD.dispose();
            expect((await pD).status).toBe("error");
            expect(capturedScope2.signal.aborted).toBe(true);
            expect(() => capturedScope2.assertActive()).toThrow(/disposed|aborted/i);

            deferred2.reject(new DOMException("The operation was aborted.", "AbortError"));
            await Promise.resolve();
            const after = await service.matchActors(["桥本有菜"], { accountId: "acc-1" });
            expect(after.status).toBe("empty");
            expect(offline.searchFolders).toHaveBeenCalledTimes(3);
        });

        it("aborts shared LifecycleScope when signal-only callers all abort without passing scope", async () => {
            const deferred = createDeferred();
            /** @type {any} */
            let capturedScope;
            const offline = createOfflineMock({
                searchFolders: vi.fn((_id, _variant, opts) => {
                    capturedScope = opts.scope;
                    return deferred.promise;
                }),
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            const ac1 = new AbortController();
            const ac2 = new AbortController();
            const p1 = service.matchActors(["桃乃木香奈"], { accountId: "acc-1", signal: ac1.signal });
            const p2 = service.matchActors(["桃乃木香奈"], { accountId: "acc-1", signal: ac2.signal });
            await vi.waitFor(() => {
                expect(offline.searchFolders).toHaveBeenCalledTimes(1);
            });

            expect(capturedScope).toBeInstanceOf(LifecycleScope);
            ac1.abort();
            expect((await p1).status).toBe("error");
            expect(capturedScope.signal.aborted).toBe(false);

            ac2.abort();
            expect((await p2).status).toBe("error");
            expect(capturedScope.signal.aborted).toBe(true);
            expect(() => capturedScope.assertActive()).toThrow(/disposed|aborted/i);

            deferred.reject(new DOMException("The operation was aborted.", "AbortError"));
            await Promise.resolve();
            offline.searchFolders.mockResolvedValueOnce({ items: [], total: 0, nextOffset: 0, hasMore: false, scanned: 0 });
            expect((await service.matchActors(["桃乃木香奈"], { accountId: "acc-1" })).status).toBe("empty");
        });

        it("refuses to cache global search result when account switches in-flight before searchFolders resolves", async () => {
            const clock = createClock();
            let liveAccount = "acc-1";
            const searchDeferred = createDeferred();
            const offline = createOfflineMock({
                getAccountIdentity: vi.fn(async () => ({ accountId: liveAccount })),
                searchFolders: vi.fn()
                    .mockImplementationOnce(() => searchDeferred.promise)
                    .mockResolvedValueOnce({ items: [], total: 0, nextOffset: 0, hasMore: false, scanned: 0 }),
            });
            const service = new OneOneFiveActorFolderService({
                offline,
                storage: createStorage(),
                resolveFolderPaths: vi.fn(async () => ({ 999: "/acc-2/三上悠亚" })),
                now: clock.now,
            });

            const pending = service.matchActors(["三上悠亚"], { accountId: "acc-1" });
            await vi.waitFor(() => {
                expect(offline.searchFolders).toHaveBeenCalledTimes(1);
            });

            // Switch to acc-2 while searchFolders is in-flight and resolve with acc-2's strong hit.
            liveAccount = "acc-2";
            searchDeferred.resolve({
                items: [{ folderId: "999", parentFolderId: "1", name: "三上悠亚" }],
                total: 1,
                nextOffset: 1,
                hasMore: false,
                scanned: 1,
            });

            const first = await pending;
            expect(first.status).toBe("error");
            expect(first.candidates).toEqual([]);

            // Switching back to acc-1 within 60s must miss cache and re-query searchFolders.
            liveAccount = "acc-1";
            clock.advance(1000);
            const second = await service.matchActors(["三上悠亚"], { accountId: "acc-1" });
            expect(second.status).toBe("empty");
            expect(offline.searchFolders).toHaveBeenCalledTimes(2);
        });

        it("refuses to cache root ensureFolderPath result when account switches in-flight before resolving", async () => {
            const clock = createClock();
            let liveAccount = "acc-1";
            const ensureDeferred = createDeferred();
            const offline = createOfflineMock({
                getAccountIdentity: vi.fn(async () => ({ accountId: liveAccount })),
                ensureFolderPath: vi.fn()
                    .mockImplementationOnce(() => ensureDeferred.promise)
                    .mockResolvedValueOnce({ folderId: "111", path: "/演员", created: false, exists: true }),
                searchFolders: vi.fn(async () => ({ items: [], total: 0, nextOffset: 0, hasMore: false, scanned: 0 })),
                listDirectory: createListDirectoryMock({
                    111: createDirEntry("/演员", ["111"]),
                }),
            });
            const service = new OneOneFiveActorFolderService({
                offline,
                storage: createStorage(),
                now: clock.now,
            });

            const pending = service.matchActors(["三上悠亚"], { rootPath: "/演员", accountId: "acc-1" });
            await vi.waitFor(() => {
                expect(offline.ensureFolderPath).toHaveBeenCalledTimes(1);
            });

            // Switch to acc-2 while ensureFolderPath is in-flight and resolve with acc-2's folderId.
            liveAccount = "acc-2";
            ensureDeferred.resolve({ folderId: "888", path: "/演员", created: false, exists: true });

            const first = await pending;
            expect(first.status).toBe("error");
            expect(first.candidates).toEqual([]);

            // Switching back to acc-1 within 60s must re-resolve rootPath instead of reusing folderId "888".
            liveAccount = "acc-1";
            clock.advance(1000);
            const second = await service.matchActors(["三上悠亚"], { rootPath: "/演员", accountId: "acc-1" });
            expect(second.status).toBe("empty");
            expect(offline.ensureFolderPath).toHaveBeenCalledTimes(2);
            expect(offline.searchFolders).toHaveBeenCalledWith(
                "one115",
                "三上悠亚",
                expect.objectContaining({ cid: "111" }),
            );
        });
    });

    describe("circuit breaker, abort, and account switch protection", () => {
        it("opens 120s circuit breaker on RATE_LIMITED and blocks requests until expiry or clearCircuitBreaker", async () => {
            const clock = createClock();
            const offline = createOfflineMock({
                searchFolders: vi.fn(async () => {
                    throw new JhsError("RATE_LIMITED", "触发频控", { source: "one115", retryable: true });
                }),
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage(), now: clock.now });

            const first = await service.matchActors(["三上悠亚"]);
            expect(first.status).toBe("circuit-open");
            expect(offline.searchFolders).toHaveBeenCalledTimes(1);

            clock.advance(ACTOR_FOLDER_CIRCUIT_BREAKER_MS - 1);
            const blocked = await service.matchActors(["三上悠亚"]);
            expect(blocked.status).toBe("circuit-open");
            expect(offline.searchFolders).toHaveBeenCalledTimes(1);

            // Expiry allows retry
            clock.advance(1);
            offline.searchFolders.mockResolvedValueOnce({ items: [], total: 0, nextOffset: 0, hasMore: false, scanned: 0 });
            const afterExpiry = await service.matchActors(["三上悠亚"]);
            expect(afterExpiry.status).toBe("empty");
            expect(offline.searchFolders).toHaveBeenCalledTimes(2);

            // Manual clearCircuitBreaker reopens immediately
            offline.searchFolders.mockRejectedValueOnce(new Error("network boom"));
            expect((await service.matchActors(["桥本有菜"])).status).toBe("circuit-open");
            service.clearCircuitBreaker();
            offline.searchFolders.mockResolvedValueOnce({ items: [], total: 0, nextOffset: 0, hasMore: false, scanned: 0 });
            expect((await service.matchActors(["桥本有菜"])).status).toBe("empty");
        });

        it("isolates 120s circuit breaker per account and supports targeted clearCircuitBreaker(accountId)", async () => {
            const clock = createClock();
            let activeAccount = "acc-1";
            const offline = createOfflineMock({
                getAccountIdentity: vi.fn(async () => ({ accountId: activeAccount })),
                searchFolders: vi.fn(async () => {
                    if (activeAccount === "acc-1") {
                        throw new JhsError("RATE_LIMITED", "acc-1 频控", { source: "one115", retryable: true });
                    }
                    return { items: [], total: 0, nextOffset: 0, hasMore: false, scanned: 0 };
                }),
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage(), now: clock.now });

            // acc-1 trips its own breaker
            expect((await service.matchActors(["三上悠亚"], { accountId: "acc-1" })).status).toBe("circuit-open");
            expect(offline.searchFolders).toHaveBeenCalledTimes(1);

            // acc-2 must remain unaffected
            activeAccount = "acc-2";
            expect((await service.matchActors(["三上悠亚"], { accountId: "acc-2" })).status).toBe("empty");
            expect(offline.searchFolders).toHaveBeenCalledTimes(2);

            // Trip acc-2 as well, then clear only acc-1
            offline.searchFolders.mockRejectedValueOnce(new Error("acc-2 boom"));
            expect((await service.matchActors(["桥本有菜"], { accountId: "acc-2" })).status).toBe("circuit-open");

            service.clearCircuitBreaker("acc-1");
            // acc-2 stays open
            expect((await service.matchActors(["桥本有菜"], { accountId: "acc-2" })).status).toBe("circuit-open");
            // acc-1 is cleared and tries again
            activeAccount = "acc-1";
            offline.searchFolders.mockResolvedValueOnce({ items: [], total: 0, nextOffset: 0, hasMore: false, scanned: 0 });
            expect((await service.matchActors(["三上悠亚"], { accountId: "acc-1" })).status).toBe("empty");
        });

        it("returns error (never empty) and does NOT open 120s circuit breaker on AUTH_REQUIRED", async () => {
            const clock = createClock();
            const offline = createOfflineMock({
                ensureFolderPath: vi.fn()
                    .mockRejectedValueOnce(new JhsError("AUTH_REQUIRED", "登录已失效", { source: "one115" }))
                    .mockResolvedValueOnce({ folderId: null, path: "/演员", created: false, exists: false }),
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage(), now: clock.now });

            const result = await service.matchActors(["三上悠亚"], { rootPath: "/演员" });
            expect(result.status).toBe("error");
            expect(result.error).toContain("登录已失效");

            // Retry immediately after re-login must NOT return circuit-open
            const retried = await service.matchActors(["三上悠亚"], { rootPath: "/演员" });
            expect(retried.status).toBe("root-missing");
            expect(offline.ensureFolderPath).toHaveBeenCalledTimes(2);
        });

        it("aborts cleanly on AbortSignal without tripping circuit breaker", async () => {
            const offline = createOfflineMock();
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });
            const controller = new AbortController();
            controller.abort();

            const result = await service.matchActors(["三上悠亚"], { signal: controller.signal });
            expect(result.status).toBe("error");
            expect(offline.searchFolders).not.toHaveBeenCalled();

            // Circuit breaker must stay closed
            const next = await service.matchActors(["三上悠亚"]);
            expect(next.status).toBe("empty");
        });

        it("aborts immediately when live account switches between pages without mixing cache or tripping breaker", async () => {
            let liveAccount = "acc-1";
            const offline = createOfflineMock({
                getAccountIdentity: vi.fn(async () => ({ accountId: liveAccount })),
                searchFolders: vi.fn(async () => {
                    liveAccount = "acc-2";
                    return {
                        items: [],
                        total: 120,
                        nextOffset: 50,
                        hasMore: true,
                        scanned: 50,
                    };
                }),
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            const result = await service.matchActors(["三上悠亚"], { accountId: "acc-1" });
            expect(result.status).toBe("error");
            expect(result.candidates).toEqual([]);
            expect(offline.searchFolders).toHaveBeenCalledTimes(1);

            // Circuit breaker must remain closed after account switch
            offline.getAccountIdentity.mockResolvedValue({ accountId: "acc-2" });
            offline.searchFolders.mockResolvedValueOnce({ items: [], total: 0, nextOffset: 0, hasMore: false, scanned: 0 });
            const after = await service.matchActors(["三上悠亚"], { accountId: "acc-2" });
            expect(after.status).toBe("empty");
        });
    });

    describe("resolveFolderMeta and strict ancestor verification", () => {
        it("rejects public resolveFolderMeta on account switch and AUTH_REQUIRED without caching", async () => {
            let liveAccount = "acc-1";
            const listDeferred = createDeferred();
            const listDirectory = vi.fn()
                .mockImplementationOnce(() => listDeferred.promise)
                .mockRejectedValueOnce(new JhsError("AUTH_REQUIRED", "需要重新登录", { source: "one115" }))
                .mockResolvedValueOnce(createDirEntry("/演员", ["200"]));
            const offline = createOfflineMock({
                getAccountIdentity: vi.fn(async () => ({ accountId: liveAccount })),
                listDirectory,
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            const pending = service.resolveFolderMeta("200", { accountId: "acc-1" });
            await vi.waitFor(() => {
                expect(listDirectory).toHaveBeenCalledTimes(1);
            });
            liveAccount = "acc-2";
            listDeferred.resolve(createDirEntry("/演员", ["200"]));
            await expect(pending).rejects.toMatchObject({ code: "SUBMISSION_ACCOUNT_CHANGED" });

            liveAccount = "acc-1";
            await expect(service.resolveFolderMeta("200", { accountId: "acc-1" })).rejects.toMatchObject({ code: "AUTH_REQUIRED" });

            const recovered = await service.resolveFolderMeta("200", { accountId: "acc-1" });
            expect(recovered).toEqual({ path: "/演员", ancestorIds: [], hasValidBreadcrumbs: true });
            expect(listDirectory).toHaveBeenCalledTimes(3);
        });

        it("returns status error and skips caching when account switches during matchActors listDirectory call", async () => {
            let liveAccount = "acc-1";
            const listDeferred = createDeferred();
            const listDirectory = vi.fn()
                .mockImplementationOnce(() => listDeferred.promise)
                .mockResolvedValueOnce(createDirEntry("/演员库/三上悠亚", ["10", "777"]));
            const offline = createOfflineMock({
                getAccountIdentity: vi.fn(async () => ({ accountId: liveAccount })),
                searchFolders: vi.fn(async () => ({
                    items: [{ folderId: "777", parentFolderId: "10", name: "三上悠亚" }],
                    total: 1,
                    nextOffset: 1,
                    hasMore: false,
                    scanned: 1,
                })),
                listDirectory,
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            const pending = service.matchActors(["三上悠亚"], { accountId: "acc-1" });
            await vi.waitFor(() => {
                expect(listDirectory).toHaveBeenCalledTimes(1);
            });
            liveAccount = "acc-2";
            listDeferred.resolve(createDirEntry("/账号2/三上悠亚", ["99", "777"]));

            const first = await pending;
            expect(first.status).toBe("error");
            expect(first.error).toContain("切换");

            liveAccount = "acc-1";
            const second = await service.matchActors(["三上悠亚"], { accountId: "acc-1" });
            expect(second.status).toBe("matched");
            expect(second.candidates[0].path).toBe("/演员库/三上悠亚");
            expect(listDirectory).toHaveBeenCalledTimes(2);
        });

        it("rejects root candidate whose breadcrumb ancestorIds do not strictly equal rootStrictChain", async () => {
            const listDirectory = createListDirectoryMock({
                200: createDirEntry("/演员", ["100", "200"]),
                204: createDirEntry("/其他目录/三上悠亚", ["999", "204"]),
            });
            const offline = createOfflineMock({
                ensureFolderPath: vi.fn(async () => ({ folderId: "200", path: "/演员", created: false, exists: true })),
                searchFolders: vi.fn(async () => ({
                    items: [{ folderId: "204", parentFolderId: "200", name: "三上悠亚" }],
                    total: 1,
                    nextOffset: 1,
                    hasMore: false,
                    scanned: 1,
                })),
                listDirectory,
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            const result = await service.matchActors(["三上悠亚"], { rootPath: "/演员" });
            expect(result).toEqual({
                status: "empty",
                candidates: [],
                matchedActor: "",
                strong: false,
                mode: "root",
                pathUnverified: true,
                filteredOut: {
                    selfOrExcluded: 0,
                    codeFolder: 0,
                    downloadFolder: 0,
                    unverified: 1,
                    total: 1,
                },
            });
        });

        it("returns root-invalid when actor root is under default download path", async () => {
            const offline = createOfflineMock({
                ensureFolderPath: vi.fn(async () => ({ folderId: "888", path: "/云下载/演员", created: false, exists: true })),
                listDirectory: createListDirectoryMock({
                    888: createDirEntry("/云下载/演员", ["10", "888"]),
                }),
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            const result = await service.matchActors(["三上悠亚"], { rootPath: "/云下载/演员" });
            expect(result).toEqual({
                status: "root-invalid",
                candidates: [],
                matchedActor: "",
                strong: false,
                mode: "root",
            });
            expect(offline.searchFolders).not.toHaveBeenCalled();
        });

        it("filters fallback default download path when defaultDownloadFolderId is empty and strictExclude is false", async () => {
            const offline = createOfflineMock({
                searchFolders: vi.fn(async () => ({
                    items: [{ folderId: "701", parentFolderId: "10", name: "三上悠亚" }],
                    total: 1,
                    nextOffset: 1,
                    hasMore: false,
                    scanned: 1,
                })),
                listDirectory: vi.fn(async () => {
                    throw new Error("listDirectory unavailable");
                }),
            });
            const resolveFolderPaths = vi.fn(async () => ({ 701: "/云下载/三上悠亚" }));
            const service = new OneOneFiveActorFolderService({
                offline,
                storage: createStorage(),
                resolveFolderPaths,
            });

            const result = await service.matchActors(["三上悠亚"], {
                defaultDownloadFolderId: "",
                strictExclude: false,
            });
            expect(result).toEqual({
                status: "empty",
                candidates: [],
                matchedActor: "",
                strong: false,
                mode: "global",
                pathUnverified: true,
                filteredOut: {
                    selfOrExcluded: 0,
                    codeFolder: 0,
                    downloadFolder: 1,
                    unverified: 0,
                    total: 1,
                },
            });
        });

        it("passes full search variants to filterActorFolderEntries and exempts actor name with trailing year", async () => {
            const offline = createOfflineMock({
                searchFolders: vi.fn(async () => ({
                    items: [
                        { folderId: "701", parentFolderId: "10", name: "Yua Mikami 2024" },
                        { folderId: "702", parentFolderId: "10", name: "ABC-123 Yua Mikami" },
                    ],
                    total: 2,
                    nextOffset: 2,
                    hasMore: false,
                    scanned: 2,
                })),
                listDirectory: createListDirectoryMock({
                    701: createDirEntry("/演员库/Yua Mikami 2024", ["10", "701"]),
                    702: createDirEntry("/演员库/ABC-123 Yua Mikami", ["10", "702"]),
                }),
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            const result = await service.matchActors(["Yua Mikami"], {
                aliasesText: "Yua Mikami = 三上悠亚",
            });
            expect(result.status).toBe("matched");
            expect(result.candidates.map((c) => c.folderId)).toEqual(["701"]);
            expect(result.filteredOut).toEqual({
                selfOrExcluded: 0,
                codeFolder: 1,
                downloadFolder: 0,
                unverified: 0,
                total: 1,
            });
        });

        it("reuses cached folder meta across 30 repeated calls with only 1 listDirectory invocation per folderId", async () => {
            const listDirectory = createListDirectoryMock({
                200: createDirEntry("/演员", ["200"]),
                204: createDirEntry("/演员/三上悠亚", ["200", "204"]),
            });
            const offline = createOfflineMock({
                ensureFolderPath: vi.fn(async () => ({ folderId: "200", path: "/演员", created: false, exists: true })),
                searchFolders: vi.fn(async () => ({
                    items: [{ folderId: "204", parentFolderId: "200", name: "三上悠亚" }],
                    total: 1,
                    nextOffset: 1,
                    hasMore: false,
                    scanned: 1,
                })),
                listDirectory,
            });
            const service = new OneOneFiveActorFolderService({ offline, storage: createStorage() });

            for (let i = 0; i < 30; i += 1) {
                const res = await service.matchActors(["三上悠亚"], { rootPath: "/演员", accountId: "acc-1" });
                expect(res.status).toBe("matched");
                expect(res.candidates[0].path).toBe("/演员/三上悠亚");
            }
            expect(listDirectory).toHaveBeenCalledTimes(2);
            expect(listDirectory.mock.calls.map((call) => call[1])).toEqual(["200", "204"]);
        });

        it("validates breadcrumbs strictly, rejects zero-only/empty/non-digit/mismatched ids, accepts top-level folder, and defensively copies ancestorIds", async () => {
            const invalidCases = [
                [],
                null,
                "not-an-array",
                [{ cid: "0" }, { folderId: "200" }],
                [{ folderId: "00" }, { folderId: "200" }],
                [{ cid: "000" }, { folderId: "200" }],
                [{ folderId: "abc" }, { folderId: "200" }],
                [{ folderId: "10" }, { folderId: "201" }],
            ];
            for (const breadcrumbs of invalidCases) {
                const service = new OneOneFiveActorFolderService({
                    offline: createOfflineMock({
                        listDirectory: vi.fn(async () => ({ path: "/演员", breadcrumbs, items: [], hasMore: false })),
                    }),
                    storage: createStorage(),
                });
                const meta = await service.resolveFolderMeta("200", { accountId: "acc-1" });
                expect(meta.hasValidBreadcrumbs).toBe(false);
                expect(meta.ancestorIds).toEqual([]);
            }

            const listDirectory = vi.fn(async () => createDirEntry("/演员", ["10", "200"]));
            const service = new OneOneFiveActorFolderService({
                offline: createOfflineMock({ listDirectory }),
                storage: createStorage(),
            });
            const first = await service.resolveFolderMeta("0200", { accountId: "acc-1" });
            expect(first).toEqual({ path: "/演员", ancestorIds: ["10"], hasValidBreadcrumbs: true });
            first.ancestorIds.push("999");

            const second = await service.resolveFolderMeta("200", { accountId: "acc-1" });
            expect(second).toEqual({ path: "/演员", ancestorIds: ["10"], hasValidBreadcrumbs: true });
            expect(listDirectory).toHaveBeenCalledTimes(1);

            const topLevelService = new OneOneFiveActorFolderService({
                offline: createOfflineMock({
                    listDirectory: vi.fn(async () => createDirEntry("/演员", ["200"])),
                }),
                storage: createStorage(),
            });
            expect(await topLevelService.resolveFolderMeta("200", { accountId: "acc-1" })).toEqual({
                path: "/演员",
                ancestorIds: [],
                hasValidBreadcrumbs: true,
            });
        });

        it("normalizes leading zeros in numeric folder ids for root-invalid and excludeSubtreeRootIds checks", async () => {
            const rootDirectSelf = new OneOneFiveActorFolderService({
                offline: createOfflineMock({
                    ensureFolderPath: vi.fn(async () => ({ folderId: "20", path: "/演员", created: false, exists: true })),
                    listDirectory: createListDirectoryMock({
                        20: createDirEntry("/演员", ["20"]),
                    }),
                }),
                storage: createStorage(),
            });
            expect((await rootDirectSelf.matchActors(["三上悠亚"], {
                rootPath: "/演员",
                defaultDownloadFolderId: "020",
            })).status).toBe("root-invalid");

            const rootDescendant = new OneOneFiveActorFolderService({
                offline: createOfflineMock({
                    ensureFolderPath: vi.fn(async () => ({ folderId: "30", path: "/某目录/演员", created: false, exists: true })),
                    listDirectory: createListDirectoryMock({
                        30: createDirEntry("/某目录/演员", ["20", "30"]),
                        20: createDirEntry("/其他默认", ["20"]),
                    }),
                }),
                storage: createStorage(),
            });
            expect((await rootDescendant.matchActors(["三上悠亚"], {
                rootPath: "/某目录/演员",
                defaultDownloadFolderId: "020",
            })).status).toBe("root-invalid");

            const excludedSubtree = new OneOneFiveActorFolderService({
                offline: createOfflineMock({
                    searchFolders: vi.fn(async () => ({
                        items: [{ folderId: "701", parentFolderId: "20", name: "三上悠亚" }],
                        total: 1,
                        nextOffset: 1,
                        hasMore: false,
                        scanned: 1,
                    })),
                    listDirectory: createListDirectoryMock({
                        701: createDirEntry("/合集/三上悠亚", ["20", "701"]),
                    }),
                }),
                storage: createStorage(),
            });
            expect(await excludedSubtree.matchActors(["三上悠亚"], {
                excludeSubtreeRootIds: ["020"],
            })).toEqual({
                status: "empty",
                candidates: [],
                matchedActor: "",
                strong: false,
                mode: "global",
                filteredOut: {
                    selfOrExcluded: 1,
                    codeFolder: 0,
                    downloadFolder: 0,
                    unverified: 0,
                    total: 1,
                },
            });
        });

        it("ignores non-slash fallback dlMeta.path when checking download path prefixes in root and global modes", async () => {
            const rootService = new OneOneFiveActorFolderService({
                offline: createOfflineMock({
                    ensureFolderPath: vi.fn(async () => ({ folderId: "200", path: "/actors/sub", created: false, exists: true })),
                    listDirectory: createListDirectoryMock({
                        200: createDirEntry("/actors/sub", ["10", "200"]),
                        999: () => { throw new Error("listDirectory failed"); },
                    }),
                }),
                storage: createStorage(),
                resolveFolderPaths: vi.fn(async () => ({ 999: "actors" })),
            });
            expect(await rootService.matchActors(["三上悠亚"], {
                rootPath: "/actors/sub",
                defaultDownloadFolderId: "999",
            })).toEqual({
                status: "empty",
                candidates: [],
                matchedActor: "",
                strong: false,
                mode: "root",
                pathUnverified: true,
            });

            const globalService = new OneOneFiveActorFolderService({
                offline: createOfflineMock({
                    searchFolders: vi.fn(async () => ({
                        items: [{ folderId: "701", parentFolderId: "10", name: "三上悠亚" }],
                        total: 1,
                        nextOffset: 1,
                        hasMore: false,
                        scanned: 1,
                    })),
                    listDirectory: createListDirectoryMock({
                        999: () => { throw new Error("listDirectory failed"); },
                        701: createDirEntry("/actors/三上悠亚", ["10", "701"]),
                    }),
                }),
                storage: createStorage(),
                resolveFolderPaths: vi.fn(async () => ({ 999: "actors" })),
            });
            const globalResult = await globalService.matchActors(["三上悠亚"], {
                defaultDownloadFolderId: "999",
                strictExclude: false,
            });
            expect(globalResult.status).toBe("matched");
            expect(globalResult.pathUnverified).toBe(true);
            expect(globalResult.filteredOut).toBeUndefined();
            expect(globalResult.candidates.map((c) => c.folderId)).toEqual(["701"]);
        });

        it("marks pathUnverified for all concurrent callers sharing a degraded in-flight resolveFolderMeta request", async () => {
            const listDeferred = createDeferred();
            const listDirectory = vi.fn(() => listDeferred.promise);
            const service = new OneOneFiveActorFolderService({
                offline: createOfflineMock({
                    listDirectory,
                    searchFolders: vi.fn(async () => ({ items: [], total: 0, nextOffset: 0, hasMore: false, scanned: 0 })),
                }),
                storage: createStorage(),
                resolveFolderPaths: vi.fn(async () => ({ 888: "/云下载" })),
            });

            const pA = service.matchActors(["三上悠亚"], { defaultDownloadFolderId: "888", accountId: "acc-1" });
            const pB = service.matchActors(["三上悠亚"], { defaultDownloadFolderId: "888", accountId: "acc-1" });
            await vi.waitFor(() => {
                expect(listDirectory).toHaveBeenCalledTimes(1);
            });
            listDeferred.reject(new Error("temporary failure"));

            const [rA, rB] = await Promise.all([pA, pB]);
            expect(rA).toEqual({
                status: "empty",
                candidates: [],
                matchedActor: "",
                strong: false,
                mode: "global",
                pathUnverified: true,
            });
            expect(rB).toEqual({
                status: "empty",
                candidates: [],
                matchedActor: "",
                strong: false,
                mode: "global",
                pathUnverified: true,
            });
        });

        it("does not count a folder as codeFolder when a later actor exempts and matches it", async () => {
            const service = new OneOneFiveActorFolderService({
                offline: createOfflineMock({
                    searchFolders: vi.fn(async (_id, variant) => {
                        if (variant === "桥本有菜" || variant === "Yua Mikami") {
                            return {
                                items: [{ folderId: "55", parentFolderId: "10", name: "Yua Mikami 2024" }],
                                total: 1,
                                nextOffset: 1,
                                hasMore: false,
                                scanned: 1,
                            };
                        }
                        return { items: [], total: 0, nextOffset: 0, hasMore: false, scanned: 0 };
                    }),
                    listDirectory: createListDirectoryMock({
                        55: createDirEntry("/演员库/Yua Mikami 2024", ["10", "55"]),
                    }),
                }),
                storage: createStorage(),
            });

            const result = await service.matchActors(["桥本有菜", "Yua Mikami"]);
            expect(result.status).toBe("matched");
            expect(result.matchedActor).toBe("Yua Mikami");
            expect(result.candidates.map((c) => c.folderId)).toEqual(["55"]);
            expect(result.filteredOut).toBeUndefined();

            const mixedService = new OneOneFiveActorFolderService({
                offline: createOfflineMock({
                    searchFolders: vi.fn(async () => ({
                        items: [
                            { folderId: "55", parentFolderId: "10", name: "Yua Mikami 2024" },
                            { folderId: "56", parentFolderId: "10", name: "ABC-123" },
                        ],
                        total: 2,
                        nextOffset: 2,
                        hasMore: false,
                        scanned: 2,
                    })),
                    listDirectory: createListDirectoryMock({
                        55: createDirEntry("/演员库/Yua Mikami 2024", ["10", "55"]),
                    }),
                }),
                storage: createStorage(),
            });
            const mixed = await mixedService.matchActors(["桥本有菜", "Yua Mikami"]);
            expect(mixed.status).toBe("matched");
            expect(mixed.filteredOut).toEqual({
                selfOrExcluded: 0,
                codeFolder: 1,
                downloadFolder: 0,
                unverified: 0,
                total: 1,
            });
        });

        it("enforces MAX_PATH_VERIFY_IDS_PER_CALL=24 on uncached misses while allowing >24 cache hits", async () => {
            const missItems = Array.from({ length: 25 }, (_, i) => ({
                folderId: String(1001 + i),
                parentFolderId: "10",
                name: "三上悠亚",
            }));
            const missListDirectory = vi.fn(async (_id, fid) => createDirEntry(`/云下载/${fid}`, ["10", fid]));
            const missService = new OneOneFiveActorFolderService({
                offline: createOfflineMock({
                    searchFolders: vi.fn(async () => ({
                        items: missItems,
                        total: 25,
                        nextOffset: 25,
                        hasMore: false,
                        scanned: 25,
                    })),
                    listDirectory: missListDirectory,
                }),
                storage: createStorage(),
            });
            const missResult = await missService.matchActors(["三上悠亚"], { maxResults: 1 });
            expect(missListDirectory).toHaveBeenCalledTimes(24);
            expect(missResult.status).toBe("truncated");
            expect(missResult.truncated).toBe(true);
            expect(missResult.pathUnverified).toBe(true);

            const hitItems = Array.from({ length: 26 }, (_, i) => ({
                folderId: String(2001 + i),
                parentFolderId: "10",
                name: "三上悠亚",
            }));
            const hitListDirectory = vi.fn(async (_id, fid) => {
                if (fid === "2026") return createDirEntry("/演员库/三上悠亚", ["10", "2026"]);
                return createDirEntry(`/云下载/${fid}`, ["10", fid]);
            });
            const hitService = new OneOneFiveActorFolderService({
                offline: createOfflineMock({
                    searchFolders: vi.fn(async () => ({
                        items: hitItems,
                        total: 26,
                        nextOffset: 26,
                        hasMore: false,
                        scanned: 26,
                    })),
                    listDirectory: hitListDirectory,
                }),
                storage: createStorage(),
            });
            for (const item of hitItems) {
                await hitService.resolveFolderMeta(item.folderId, { accountId: "acc-1" });
            }
            hitListDirectory.mockClear();
            const hitResult = await hitService.matchActors(["三上悠亚"], { accountId: "acc-1", maxResults: 1 });
            expect(hitListDirectory).toHaveBeenCalledTimes(0);
            expect(hitResult.status).toBe("matched");
            expect(hitResult.truncated).toBeUndefined();
            expect(hitResult.pathUnverified).toBeUndefined();
            expect(hitResult.candidates[0].folderId).toBe("2026");
        });

        it("returns empty with pathUnverified when rootMeta or dlMeta is unverified under strictExclude in root mode", async () => {
            const unverifiedRoot = new OneOneFiveActorFolderService({
                offline: createOfflineMock({
                    ensureFolderPath: vi.fn(async () => ({ folderId: "200", path: "/演员", created: false, exists: true })),
                    listDirectory: createListDirectoryMock({
                        200: { path: "演员", breadcrumbs: [], items: [], hasMore: false },
                    }),
                }),
                storage: createStorage(),
            });
            expect(await unverifiedRoot.matchActors(["三上悠亚"], { rootPath: "/演员" })).toEqual({
                status: "empty",
                candidates: [],
                matchedActor: "",
                strong: false,
                mode: "root",
                pathUnverified: true,
            });

            const unverifiedDl = new OneOneFiveActorFolderService({
                offline: createOfflineMock({
                    ensureFolderPath: vi.fn(async () => ({ folderId: "200", path: "/演员", created: false, exists: true })),
                    listDirectory: createListDirectoryMock({
                        200: createDirEntry("/演员", ["10", "200"]),
                        888: { path: "相对路径", breadcrumbs: [{ folderId: "888", name: "888" }], items: [], hasMore: false },
                    }),
                }),
                storage: createStorage(),
            });
            expect(await unverifiedDl.matchActors(["三上悠亚"], {
                rootPath: "/演员",
                defaultDownloadFolderId: "888",
            })).toEqual({
                status: "empty",
                candidates: [],
                matchedActor: "",
                strong: false,
                mode: "root",
                pathUnverified: true,
            });
        });
    });
});
