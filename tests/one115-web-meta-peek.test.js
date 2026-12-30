import { describe, expect, it, vi } from "vitest";
import { JhsError } from "../src/core/jhs-error.js";
import {
    ONE115_PUBLIC_META_ACCESS_PERSIST_INTERVAL_MS,
    ONE115_PUBLIC_META_CACHE_KEY,
    ONE115_PUBLIC_META_HIT_TTL_MS,
    ONE115_PUBLIC_META_MISS_TTL_MS,
    createOne115PublicMetaLoader,
} from "../src/features/one115-web/public-meta-loader.js";

function createMemoryStorage(initial = {}) {
    const store = new Map(Object.entries(initial));
    return {
        store,
        getValue: vi.fn((key, fallback = null) => (store.has(key) ? store.get(key) : fallback)),
        setValue: vi.fn((key, value) => {
            store.set(key, value);
        }),
    };
}

describe("one115-web public-meta-loader peekMetadata", () => {
    it("returns all five statuses without network requests or storage writes", () => {
        let nowMs = 10_000;
        const storage = createMemoryStorage();
        const summaryService = {
            getMovie: vi.fn((code) => (
                code === "SUM-001"
                    ? { code: "SUM-001", title: "摘要影片", coverUrl: "https://cdn.example.test/sum.jpg" }
                    : null
            )),
        };
        const http = { request: vi.fn() };
        const sources = {
            javbus: vi.fn(),
            javdb: vi.fn(),
            fc2: vi.fn(),
        };
        const loader = createOne115PublicMetaLoader({
            storage,
            summaryService,
            http,
            sources,
            now: () => nowMs,
        });

        expect(Object.isFrozen(loader)).toBe(true);
        expect(loader.peekMetadata("")).toEqual({ source: "none", meta: null, status: "none" });
        expect(loader.peekMetadata(null)).toEqual({ source: "none", meta: null, status: "none" });
        expect(loader.peekMetadata(undefined)).toEqual({ source: "none", meta: null, status: "none" });
        expect(loader.peekMetadata("UNKNOWN-1")).toEqual({ source: "none", meta: null, status: "none" });
        expect(loader.peekMetadata("  sum-001  ")).toEqual({
            source: "summary",
            meta: { code: "SUM-001", title: "摘要影片", coverUrl: "https://cdn.example.test/sum.jpg" },
            status: "ok",
        });

        loader.writePublicCache("HIT-001", { source: "javbus", meta: { title: "缓存影片" } });
        loader.writePublicCache("MISS-001", { source: "javdb", meta: null, miss: true });
        storage.setValue.mockClear();

        nowMs += 5_000;
        expect(loader.peekMetadata("  hit-001  ")).toEqual({
            source: "cache",
            meta: { code: "HIT-001", title: "缓存影片" },
            status: "ok",
        });
        expect(loader.peekMetadata("  miss-001  ")).toEqual({
            source: "cache",
            meta: null,
            status: "miss",
        });
        expect(storage.store.get(ONE115_PUBLIC_META_CACHE_KEY).entries["HIT-001"].lastAccessAt).toBe(10_000);
        expect(storage.store.get(ONE115_PUBLIC_META_CACHE_KEY).entries["MISS-001"].lastAccessAt).toBe(10_000);

        nowMs = 10_000 + ONE115_PUBLIC_META_MISS_TTL_MS - 1;
        expect(loader.peekMetadata("MISS-001")).toEqual({ source: "cache", meta: null, status: "miss" });
        nowMs = 10_000 + ONE115_PUBLIC_META_MISS_TTL_MS;
        expect(loader.peekMetadata("MISS-001")).toEqual({ source: "none", meta: null, status: "expired" });
        expect(loader.peekMetadata("HIT-001").status).toBe("ok");

        nowMs = 10_000 + ONE115_PUBLIC_META_HIT_TTL_MS - 1;
        expect(loader.peekMetadata("HIT-001").status).toBe("ok");
        nowMs = 10_000 + ONE115_PUBLIC_META_HIT_TTL_MS;
        expect(loader.peekMetadata("HIT-001")).toEqual({ source: "none", meta: null, status: "expired" });

        expect(storage.setValue).not.toHaveBeenCalled();
        expect(http.request).not.toHaveBeenCalled();
        expect(sources.javbus).not.toHaveBeenCalled();
        expect(sources.javdb).not.toHaveBeenCalled();
        expect(sources.fc2).not.toHaveBeenCalled();
    });

    it("returns readonly-locked when cache payload is corrupt or newer version, while still serving summary hits", () => {
        for (const badPayload of [{ version: 2, entries: {} }, "not-json{{{", { entries: {} }]) {
            const storage = createMemoryStorage({ [ONE115_PUBLIC_META_CACHE_KEY]: badPayload });
            const summaryService = {
                getMovie: vi.fn((code) => (code === "SUM-LOCKED" ? { code, title: "摘要可用" } : null)),
            };
            const loader = createOne115PublicMetaLoader({ storage, summaryService });
            expect(loader.peekMetadata("SUM-LOCKED")).toEqual({
                source: "summary",
                meta: { code: "SUM-LOCKED", title: "摘要可用" },
                status: "ok",
            });
            expect(loader.peekMetadata("ABC-001")).toEqual({
                source: "none",
                meta: null,
                status: "readonly-locked",
            });
            expect(storage.setValue).not.toHaveBeenCalled();
        }
    });

    it("filters forbidden fields from summary and pre-populated cache entries", () => {
        const storage = createMemoryStorage({
            [ONE115_PUBLIC_META_CACHE_KEY]: {
                version: 1,
                entries: {
                    "DIRTY-1": {
                        miss: false,
                        source: "javbus",
                        meta: { code: "DIRTY-1", title: "脏数据", pickCode: "pc-secret" },
                        updatedAt: 1_000,
                        lastAccessAt: 1_000,
                    },
                    "FALLBACK-1": {
                        miss: false,
                        source: "javdb",
                        meta: { code: "FALLBACK-1", title: "干净缓存" },
                        updatedAt: 1_000,
                        lastAccessAt: 1_000,
                    },
                },
            },
        });
        const summaryService = {
            getMovie: vi.fn((code) => {
                if (code === "FALLBACK-1") {
                    return { code, title: "摘要污染", nested: { cookie: "UID=1" } };
                }
                if (code === "SUMMARY-ONLY") {
                    return { code, title: "摘要污染", directUrl: "https://cdn.example.test/raw" };
                }
                return null;
            }),
        };
        const loader = createOne115PublicMetaLoader({ storage, summaryService, now: () => 2_000 });

        expect(loader.peekMetadata("DIRTY-1")).toEqual({ source: "none", meta: null, status: "none" });
        expect(loader.peekMetadata("SUMMARY-ONLY")).toEqual({ source: "none", meta: null, status: "none" });
        expect(loader.peekMetadata("FALLBACK-1")).toEqual({
            source: "cache",
            meta: { code: "FALLBACK-1", title: "干净缓存" },
            status: "ok",
        });
        expect(storage.setValue).not.toHaveBeenCalled();
    });
});

describe("one115-web public-meta-loader loadMetadata result statuses", () => {
    it("covers empty code, summary hit, valid cache hit, negative cache hit, and upstream hit", async () => {
        let nowMs = 5_000;
        const storage = createMemoryStorage();
        const summaryService = {
            getMovie: vi.fn((code) => (code === "SUM-1" ? { code: "SUM-1", title: "摘要标题" } : null)),
        };
        const sources = {
            javbus: vi.fn(async (code) => (
                code === "UP-1" ? { source: "javbus", code, title: "上游标题" } : null
            )),
            javdb: vi.fn(async () => null),
        };
        const loader = createOne115PublicMetaLoader({ storage, summaryService, sources, now: () => nowMs });

        expect(await loader.loadMetadata("   ")).toEqual({
            source: "none",
            meta: null,
            status: "not_found",
        });

        expect(await loader.loadMetadata("sum-1")).toEqual({
            source: "summary",
            meta: { code: "SUM-1", title: "摘要标题" },
            status: "ok",
        });

        expect(await loader.loadMetadata("up-1")).toEqual({
            source: "javbus",
            meta: { code: "UP-1", title: "上游标题" },
            status: "ok",
        });
        nowMs += 1_000;
        expect(await loader.loadMetadata("UP-1")).toEqual({
            source: "cache",
            meta: { code: "UP-1", title: "上游标题" },
            status: "ok",
        });
        expect(storage.store.get(ONE115_PUBLIC_META_CACHE_KEY).entries["UP-1"].lastAccessAt).toBe(5_000);
        nowMs += ONE115_PUBLIC_META_ACCESS_PERSIST_INTERVAL_MS;
        expect(await loader.loadMetadata("UP-1")).toEqual({
            source: "cache",
            meta: { code: "UP-1", title: "上游标题" },
            status: "ok",
        });
        expect(storage.store.get(ONE115_PUBLIC_META_CACHE_KEY).entries["UP-1"].lastAccessAt).toBe(nowMs);

        loader.writePublicCache("NEG-1", { source: "javdb", meta: null, miss: true });
        expect(await loader.loadMetadata("NEG-1")).toEqual({
            source: "cache",
            meta: null,
            status: "not_found",
        });
        expect(sources.javbus).toHaveBeenCalledTimes(1);
    });

    it("short-circuits subsequent sources without writing negative cache on RATE_LIMITED or CIRCUIT_OPEN", async () => {
        for (const errCode of ["RATE_LIMITED", "CIRCUIT_OPEN"]) {
            const storage = createMemoryStorage();
            const sources = {
                javbus: vi.fn(async () => {
                    throw new JhsError(errCode, errCode);
                }),
                javdb: vi.fn(async () => ({ source: "javdb", code: "RL-1", title: "不应被调用" })),
                fc2: vi.fn(async () => null),
            };
            const loader = createOne115PublicMetaLoader({ storage, sources, now: () => 1_000 });

            const result = await loader.loadMetadata("RL-1");
            expect(result).toEqual({
                source: "none",
                meta: null,
                status: "rate_limited",
                reason: errCode,
            });
            expect(sources.javdb).not.toHaveBeenCalled();
            expect(sources.fc2).not.toHaveBeenCalled();
            expect(storage.setValue).not.toHaveBeenCalled();
        }
    });

    it("returns error without writing negative cache for non-abort non-NOT_FOUND failures", async () => {
        for (const [thrown, expectedReason] of [
            [new JhsError("TIMEOUT", "timeout"), "TIMEOUT"],
            [new JhsError("NETWORK_ERROR", "offline"), "NETWORK_ERROR"],
            [new JhsError("CF_BLOCKED", "challenge"), "CF_BLOCKED"],
            [new Error("boom"), "FETCH_FAILED"],
            [Object.assign(new Error("blank"), { code: "   " }), "FETCH_FAILED"],
            [{ code: 429 }, "FETCH_FAILED"],
            ["network-down", "FETCH_FAILED"],
            [null, "FETCH_FAILED"],
        ]) {
            const storage = createMemoryStorage();
            const sources = {
                javbus: vi.fn(async () => {
                    throw thrown;
                }),
                javdb: vi.fn(async () => {
                    throw new JhsError("NOT_FOUND", "missing");
                }),
            };
            const loader = createOne115PublicMetaLoader({ storage, sources, now: () => 1_000 });

            const result = await loader.loadMetadata("ERR-1");
            expect(result).toEqual({
                source: "none",
                meta: null,
                status: "error",
                reason: expectedReason,
            });
            expect(sources.javdb).toHaveBeenCalledTimes(1);
            expect(storage.setValue).not.toHaveBeenCalled();
        }
    });

    it("returns ok if a later source succeeds after an earlier error, and prefers rate_limited over earlier error", async () => {
        const storage1 = createMemoryStorage();
        const loader1 = createOne115PublicMetaLoader({
            storage: storage1,
            sources: {
                javbus: vi.fn(async () => {
                    throw new JhsError("TIMEOUT", "timeout");
                }),
                javdb: vi.fn(async (code) => ({ source: "javdb", code, title: "备源命中" })),
            },
            now: () => 2_000,
        });
        expect(await loader1.loadMetadata("REC-1")).toEqual({
            source: "javdb",
            meta: { code: "REC-1", title: "备源命中" },
            status: "ok",
        });
        expect(storage1.store.get(ONE115_PUBLIC_META_CACHE_KEY).entries["REC-1"]).toMatchObject({
            miss: false,
            source: "javdb",
        });

        const storage2 = createMemoryStorage();
        const fc2 = vi.fn(async () => null);
        const loader2 = createOne115PublicMetaLoader({
            storage: storage2,
            sources: {
                javbus: vi.fn(async () => {
                    throw new JhsError("TIMEOUT", "timeout");
                }),
                javdb: vi.fn(async () => {
                    throw new JhsError("RATE_LIMITED", "limited");
                }),
                fc2,
            },
            now: () => 2_000,
        });
        expect(await loader2.loadMetadata("RL-2")).toEqual({
            source: "none",
            meta: null,
            status: "rate_limited",
            reason: "RATE_LIMITED",
        });
        expect(fc2).not.toHaveBeenCalled();
        expect(storage2.setValue).not.toHaveBeenCalled();
    });

    it("writes negative cache only when all queried sources finish with null or NOT_FOUND", async () => {
        const storage = createMemoryStorage();
        const sources = {
            javbus: vi.fn(async () => null),
            javdb: vi.fn(async () => {
                throw new JhsError("NOT_FOUND", "missing");
            }),
        };
        const loader = createOne115PublicMetaLoader({ storage, sources, now: () => 3_000 });

        const result = await loader.loadMetadata("MISS-1");
        expect(result).toEqual({
            source: "none",
            meta: null,
            status: "not_found",
        });
        expect(storage.setValue).toHaveBeenCalledTimes(1);
        expect(storage.store.get(ONE115_PUBLIC_META_CACHE_KEY).entries["MISS-1"]).toMatchObject({
            miss: true,
            source: "javdb",
            meta: null,
        });

        const emptyStorage = createMemoryStorage();
        const emptyLoader = createOne115PublicMetaLoader({ storage: emptyStorage, sources: {}, now: () => 3_000 });
        expect(await emptyLoader.loadMetadata("MISS-2")).toEqual({
            source: "none",
            meta: null,
            status: "not_found",
        });
        expect(emptyStorage.setValue).not.toHaveBeenCalled();
    });

    it("preserves existing cache entry when force reload hits RATE_LIMITED", async () => {
        const storage = createMemoryStorage();
        const loader = createOne115PublicMetaLoader({
            storage,
            sources: {
                javbus: vi.fn(async () => {
                    throw new JhsError("RATE_LIMITED", "limited");
                }),
            },
            now: () => 4_000,
        });
        loader.writePublicCache("KEEP-1", { source: "javbus", meta: { title: "保留旧缓存" } });
        storage.setValue.mockClear();

        expect(await loader.loadMetadata("KEEP-1", { force: true })).toEqual({
            source: "none",
            meta: null,
            status: "rate_limited",
            reason: "RATE_LIMITED",
        });
        expect(storage.setValue).not.toHaveBeenCalled();
        expect(loader.peekMetadata("KEEP-1")).toEqual({
            source: "cache",
            meta: { code: "KEEP-1", title: "保留旧缓存" },
            status: "ok",
        });
    });

    it("rethrows AbortError and ABORTED without writing negative cache", async () => {
        for (const abortErr of [
            new DOMException("aborted", "AbortError"),
            new JhsError("ABORTED", "aborted"),
        ]) {
            const storage = createMemoryStorage();
            const loader = createOne115PublicMetaLoader({
                storage,
                sources: {
                    javbus: vi.fn(async () => {
                        throw abortErr;
                    }),
                },
            });

            await expect(loader.loadMetadata("ABT-1")).rejects.toBe(abortErr);
            expect(storage.setValue).not.toHaveBeenCalled();
        }
    });
});
