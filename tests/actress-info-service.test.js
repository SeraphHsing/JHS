import { expect, it, vi } from "vitest";
import { CACHE_TTL } from "../src/core/cache-policy.js";
import { JhsError } from "../src/core/jhs-error.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { ActressInfoService } from "../src/services/actress-info-service.js";
import { CacheService } from "../src/services/cache-service.js";

it("normalizes aliases, uses v4 cache prefix with 7d/24h TTLs, and caches actress information", async () => {
    const lookup = vi.fn(async name => ({ name, url: `https://ja.wikipedia.org/wiki/${encodeURIComponent(name)}` }));
    const adapter = { lookup, profileUrl: name => `profile:${name}` };
    const integrations = { list: () => [{ id: "wikipedia" }], getAdapter: () => adapter };
    const cache = new CacheService();
    await cache.set("actress-info", "actress-info:v3:三上悠亜", { name: "Unverified" }, { scope: "public", ttlMs: 60_000 });
    const setSpy = vi.spyOn(cache, "set");
    const service = new ActressInfoService(integrations, cache);

    await expect(service.lookup("三上悠亞")).resolves.toMatchObject({ name: "三上悠亜" });
    await expect(service.lookup("三上悠亞")).resolves.toMatchObject({ name: "三上悠亜" });
    expect(lookup).toHaveBeenCalledOnce();
    expect(setSpy).toHaveBeenCalledWith("actress-info", "actress-info:v4:三上悠亜", expect.any(Object), expect.objectContaining({
        scope: "public",
        ttlMs: CACHE_TTL.actressInfo,
        negative: false,
    }));
    expect(service.profileUrl("A")).toBe("profile:A");
});

it("caches normal misses and NOT_FOUND errors for 24h while propagating abort and network errors", async () => {
    const lookup = vi.fn(async () => null);
    const cache = new CacheService();
    const setSpy = vi.spyOn(cache, "set");
    const service = new ActressInfoService({ list: () => [{ id: "wikipedia" }], getAdapter: () => ({ lookup, profileUrl: () => "" }) }, cache);
    await expect(service.lookup("Missing")).resolves.toBeNull();
    await expect(service.lookup("Missing")).resolves.toBeNull();
    expect(lookup).toHaveBeenCalledOnce();
    expect(setSpy).toHaveBeenCalledWith("actress-info", "actress-info:v4:Missing", null, expect.objectContaining({
        scope: "public",
        ttlMs: CACHE_TTL.actressInfoNegative,
        negative: true,
    }));

    const notFoundLookup = vi.fn(async () => { throw new JhsError("NOT_FOUND", "404", { details: { status: 404 } }); });
    const notFoundService = new ActressInfoService({ list: () => [{ id: "wikipedia" }], getAdapter: () => ({ lookup: notFoundLookup, profileUrl: () => "" }) }, new CacheService());
    await expect(notFoundService.lookup("Gone")).resolves.toBeNull();
    await expect(notFoundService.lookup("Gone")).resolves.toBeNull();
    expect(notFoundLookup).toHaveBeenCalledOnce();

    const failing = vi.fn(async () => { throw new Error("network"); });
    const failingService = new ActressInfoService({ list: () => [{ id: "wikipedia" }], getAdapter: () => ({ lookup: failing, profileUrl: () => "" }) }, new CacheService());
    await expect(failingService.lookup("Error")).rejects.toThrow("network");

    const aborted = vi.fn(async () => { throw new JhsError("ABORTED", "aborted"); });
    const abortService = new ActressInfoService({ list: () => [{ id: "wikipedia" }], getAdapter: () => ({ lookup: aborted, profileUrl: () => "" }) }, new CacheService());
    await expect(abortService.lookup("AbortMe")).rejects.toMatchObject({ code: "ABORTED" });
});

it("lookupAny deduplicates names in order, returns first hit, ignores NOT_FOUND, and short-circuits on abort or transient block", async () => {
    const called = [];
    const lookup = vi.fn(async (name) => {
        called.push(name);
        if (name === "三上悠亜") return null;
        if (name === "鬼頭桃菜") return { birthday: "1993年8月16日", url: "https://ja.wikipedia.org/wiki/Kito" };
        return null;
    });
    const service = new ActressInfoService({ list: () => [{ id: "wikipedia" }], getAdapter: () => ({ lookup }) }, new CacheService());
    await expect(service.lookupAny(["三上悠亞 (無碼)", "三上悠亜", "鬼頭桃菜[1]", "备用名"])).resolves.toEqual({
        info: { birthday: "1993年8月16日", url: "https://ja.wikipedia.org/wiki/Kito" },
        matchedName: "鬼頭桃菜",
    });
    expect(called).toEqual(["三上悠亜", "鬼頭桃菜"]);

    const blockCalls = [];
    const blockService = new ActressInfoService({
        list: () => [{ id: "wikipedia" }],
        getAdapter: () => ({
            lookup: vi.fn(async (name) => {
                blockCalls.push(name);
                throw new JhsError("RATE_LIMITED", "429", { retryable: true });
            }),
        }),
    }, new CacheService());
    await expect(blockService.lookupAny(["First", "Second"])).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(blockCalls).toEqual(["First"]);

    const scope = new LifecycleScope("lookup-any-abort");
    scope.dispose();
    await expect(service.lookupAny(["Unreached"], { scope })).rejects.toMatchObject({ code: "ABORTED" });

    const notFoundService = new ActressInfoService({ list: () => [{ id: "wikipedia" }], getAdapter: () => ({ lookup: vi.fn(async () => null) }) }, new CacheService());
    await expect(notFoundService.lookupAny(["One", "Two"])).resolves.toBeNull();
});

it("routes avatar source lookup and placeholders through declared Integrations", async () => {
    const searchAvatars = vi.fn(async () => ["avatar:a"]), adapters = {
        gfriends: { getSources: () => [{ id: "jsdelivr" }], searchAvatars },
        javdb: { actorPlaceholderUrl: () => "avatar:placeholder" },
    };
    const integrations = { list: capability => capability === "person.avatar-search" ? [{ id: "gfriends" }] : [], getAdapter: id => adapters[id] };
    const service = new ActressInfoService(integrations, new CacheService());
    expect(service.getAvatarSources()).toEqual([{ id: "jsdelivr" }]);
    await expect(service.searchAvatars(["Alice"], "jsdelivr", { scope: "scope" })).resolves.toEqual(["avatar:a"]);
    expect(searchAvatars).toHaveBeenCalledWith(["Alice"], { sourceId: "jsdelivr", scope: "scope" });
    expect(service.placeholderUrl("javdb")).toBe("avatar:placeholder");
});

it("bypasses cached misses when refresh is true", async () => {
    const lookup = vi.fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ url: "https://ja.wikipedia.org/wiki/RefreshTarget", height: "160cm" });
    const service = new ActressInfoService({ list: () => [{ id: "wikipedia" }], getAdapter: () => ({ lookup }) }, new CacheService());

    await expect(service.lookupAny(["RefreshTarget"])).resolves.toBeNull();
    await expect(service.lookupAny(["RefreshTarget"])).resolves.toBeNull();
    expect(lookup).toHaveBeenCalledTimes(1);

    await expect(service.lookupAny(["RefreshTarget"], { refresh: true })).resolves.toEqual({
        info: { url: "https://ja.wikipedia.org/wiki/RefreshTarget", height: "160cm" },
        matchedName: "RefreshTarget",
    });
    expect(lookup).toHaveBeenCalledTimes(2);
    await expect(service.lookupAny(["RefreshTarget"])).resolves.toMatchObject({ matchedName: "RefreshTarget" });
    expect(lookup).toHaveBeenCalledTimes(2);
});

it("caches lookupAliases under actress-aliases:v1: independently of actress-info:v4: and degrades safely", async () => {
    const lookup = vi.fn(async (name) => ({ name, url: "https://ja.wikipedia.org/wiki/Test" }));
    const lookupActressAliases = vi.fn(async () => ({
        matchedName: "三上悠亜",
        aliases: ["鬼頭桃菜", " 鬼頭桃菜 ", "", "三上悠亜"],
        url: "https://ja.wikipedia.org/wiki/Mikami",
    }));
    const cache = new CacheService();
    const setSpy = vi.spyOn(cache, "set");
    const service = new ActressInfoService(
        { list: () => [{ id: "wikipedia" }], getAdapter: () => ({ lookup, lookupActressAliases }) },
        cache,
    );

    await expect(service.lookupAliases("   ")).resolves.toEqual([]);
    expect(lookupActressAliases).not.toHaveBeenCalled();

    await expect(service.lookupAliases("三上悠亞")).resolves.toEqual(["鬼頭桃菜", "三上悠亜"]);
    const cachedAliases = await service.lookupAliases("三上悠亞");
    expect(cachedAliases).toEqual(["鬼頭桃菜", "三上悠亜"]);
    cachedAliases.push("POLLUTED");
    await expect(service.lookupAliases("三上悠亞")).resolves.toEqual(["鬼頭桃菜", "三上悠亜"]);
    expect(lookupActressAliases).toHaveBeenCalledOnce();
    expect(setSpy).toHaveBeenCalledWith("actress-info", "actress-aliases:v1:三上悠亜", ["鬼頭桃菜", "三上悠亜"], expect.objectContaining({
        scope: "public",
        ttlMs: CACHE_TTL.actressInfo,
        negative: false,
    }));

    // Existing v4 lookup remains isolated and unaffected
    await expect(service.lookup("三上悠亞")).resolves.toMatchObject({ name: "三上悠亜" });
    expect(setSpy).toHaveBeenCalledWith("actress-info", "actress-info:v4:三上悠亜", expect.any(Object), expect.objectContaining({
        scope: "public",
        ttlMs: CACHE_TTL.actressInfo,
        negative: false,
    }));

    // Empty result is negatively cached to avoid repeated Wikipedia hits
    const emptyAliases = vi.fn(async () => ({ matchedName: "Nobody", aliases: [], url: "" }));
    const emptyCache = new CacheService();
    const emptySetSpy = vi.spyOn(emptyCache, "set");
    const emptyService = new ActressInfoService(
        { list: () => [{ id: "wikipedia" }], getAdapter: () => ({ lookupActressAliases: emptyAliases }) },
        emptyCache,
    );
    await expect(emptyService.lookupAliases("Nobody")).resolves.toEqual([]);
    await expect(emptyService.lookupAliases("Nobody")).resolves.toEqual([]);
    expect(emptyAliases).toHaveBeenCalledOnce();
    expect(emptySetSpy).toHaveBeenCalledWith("actress-info", "actress-aliases:v1:Nobody", [], expect.objectContaining({
        scope: "public",
        ttlMs: CACHE_TTL.actressInfoNegative,
        negative: true,
    }));

    // Missing provider method and transient failures degrade to [] without throwing
    const unsupportedService = new ActressInfoService(
        { list: () => [{ id: "wikipedia" }], getAdapter: () => ({ lookup }) },
        new CacheService(),
    );
    await expect(unsupportedService.lookupAliases("Alice")).resolves.toEqual([]);

    const logger = { debug: vi.fn() };
    const failingAliases = vi.fn(async () => { throw new Error("timeout"); });
    const failingCache = new CacheService();
    const failingSetSpy = vi.spyOn(failingCache, "set");
    const failingService = new ActressInfoService(
        { list: () => [{ id: "wikipedia" }], getAdapter: () => ({ lookupActressAliases: failingAliases }) },
        failingCache,
        logger,
    );
    await expect(failingService.lookupAliases("Flaky")).resolves.toEqual([]);
    expect(logger.debug).toHaveBeenCalledOnce();
    expect(failingSetSpy).not.toHaveBeenCalled();

    const abortedAliases = vi.fn(async () => { throw new JhsError("ABORTED", "aborted"); });
    const abortCache = new CacheService();
    const abortSetSpy = vi.spyOn(abortCache, "set");
    const abortService = new ActressInfoService(
        { list: () => [{ id: "wikipedia" }], getAdapter: () => ({ lookupActressAliases: abortedAliases }) },
        abortCache,
        logger,
    );
    await expect(abortService.lookupAliases("Aborted")).resolves.toEqual([]);
    expect(abortSetSpy).not.toHaveBeenCalled();

    // NOT_FOUND writes a negative cache entry and prevents redundant provider calls
    const notFoundAliases = vi.fn(async () => { throw new JhsError("NOT_FOUND", "404", { details: { status: 404 } }); });
    const notFoundCache = new CacheService();
    const notFoundSetSpy = vi.spyOn(notFoundCache, "set");
    const notFoundService = new ActressInfoService(
        { list: () => [{ id: "wikipedia" }], getAdapter: () => ({ lookupActressAliases: notFoundAliases }) },
        notFoundCache,
    );
    await expect(notFoundService.lookupAliases("Gone")).resolves.toEqual([]);
    await expect(notFoundService.lookupAliases("Gone")).resolves.toEqual([]);
    expect(notFoundAliases).toHaveBeenCalledOnce();
    expect(notFoundSetSpy).toHaveBeenCalledWith("actress-info", "actress-aliases:v1:Gone", [], expect.objectContaining({
        scope: "public",
        ttlMs: CACHE_TTL.actressInfoNegative,
        negative: true,
    }));
});
