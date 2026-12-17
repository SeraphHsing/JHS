import { describe, expect, it, vi } from "vitest";
import { MagnetService } from "../src/services/magnet-service.js";
import { ExternalUrlPolicy } from "../src/services/external-url-policy.js";
import { JhsError } from "../src/core/jhs-error.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";

function createSettings(snapshot = {}) {
    return { snapshot: () => snapshot };
}

function createMagnetLink(hexChar, extra = "") {
    return `magnet:?xt=urn:btih:${hexChar.repeat(40)}${extra}`;
}

function createAllSourcesIntegrations(handlers = {}) {
    const sources = [
        { id: "u9a9", name: "U9A9", baseUrl: "https://u9a9.com", priority: 20, enabled: true },
        { id: "u3c3", name: "U3C3", baseUrl: "https://u3c3.com", priority: 30, enabled: true },
        { id: "sukebei", name: "Sukebei", baseUrl: "https://sukebei.nyaa.si", priority: 40, enabled: true },
        { id: "sokitty", name: "SoKitty", baseUrl: "https://w1.sokitty.me", priority: 45, enabled: true },
        { id: "btsow", name: "BTSOW", baseUrl: "https://so2.btsow.top", priority: 50, enabled: false },
        { id: "omagnet", name: "ØMagnet", baseUrl: "https://xn--mag-zna.net", priority: 60, enabled: false },
    ];
    const torrentAdapter = {
        getSources: vi.fn(() => sources),
        targetUrl: vi.fn((id, keyword, opts = {}) => `${opts.baseUrl || sources.find(s => s.id === id)?.baseUrl}/s?q=${encodeURIComponent(keyword)}`),
        search: vi.fn(async (id, keyword, opts = {}) => {
            if (handlers.search) return handlers.search(id, keyword, opts);
            return [];
        }),
        ...(handlers.searchCustomSource ? { searchCustomSource: handlers.searchCustomSource } : {}),
        ...(handlers.probeSource ? { probeSource: handlers.probeSource } : {}),
    };
    const javdbAdapter = {
        resolveMovie: vi.fn(async ({ carNum }) => (handlers.javdbResolve ? handlers.javdbResolve(carNum) : { carNum, movieId: "m1", providerId: "javdb" })),
        listMagnets: vi.fn(async (movieRef, opts) => (handlers.javdbList ? handlers.javdbList(movieRef, opts) : [])),
        ...(handlers.javdbSearchMagnets ? { searchMagnets: handlers.javdbSearchMagnets } : {}),
        ...(handlers.javdbSearchWebMagnets ? { searchWebMagnets: handlers.javdbSearchWebMagnets } : {}),
    };
    const list = vi.fn((capability) => {
        if (capability === "magnet.search") return [{ id: "torrent-sources" }];
        if (capability === "movie.magnets") return [{ id: "javdb" }];
        return [];
    });
    const getAdapter = vi.fn((id) => (id === "torrent-sources" ? torrentAdapter : id === "javdb" ? javdbAdapter : null));
    return { integrations: { list, getAdapter }, torrentAdapter, javdbAdapter };
}

describe("MagnetService", () => {
    it("loads native magnets only from the selected Integration", async () => {
        const listMagnets = vi.fn(async () => [{ hash: "abc", providerId: "javdb" }]);
        const integrations = { list: vi.fn(() => [{ id: "javdb" }]), getAdapter: vi.fn(() => ({ listMagnets })) };
        await expect(new MagnetService(integrations).listNative({ movieId: "9", providerId: "javdb" }, { scope: "scope" })).resolves.toEqual([{ hash: "abc", providerId: "javdb" }]);
        expect(listMagnets).toHaveBeenCalledWith({ movieId: "9", providerId: "javdb" }, { scope: "scope" });
    });

    it("preserves web-fallback ed2k entries and metadata in listNative without dropping items lacking btih hash", async () => {
        const ed2kEntry = {
            name: "FC2-4995326.mp4",
            title: "FC2-4995326.mp4",
            hash: "",
            infoHash: null,
            magnet: "ed2k://|file|FC2-4995326.mp4|2147483648|0123456789ABCDEF0123456789ABCDEF|/",
            resource: "ed2k://|file|FC2-4995326.mp4|2147483648|0123456789ABCDEF0123456789ABCDEF|/",
            protocol: "ed2k",
            sizeBytes: 2147483648,
            fileCount: 1,
            tags: ["字幕"],
            date: "2026-10-05",
            createdAt: "2026-10-05",
            hasHdTag: false,
            hasSubtitleTag: true,
            providerId: "javdb",
        };
        const magnetEntry = {
            name: "FC2-4995326 中字高清",
            title: "FC2-4995326 中字高清",
            hash: "0123456789abcdef0123456789abcdef01234567",
            magnet: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
            resource: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
            protocol: "magnet",
            sizeBytes: 3758096384,
            fileCount: 4,
            tags: ["字幕", "高清"],
            date: "2026-10-06",
            hasHdTag: true,
            hasSubtitleTag: true,
            providerId: "javdb",
        };
        const integrations = {
            list: vi.fn(() => [{ id: "javdb" }]),
            getAdapter: vi.fn(() => ({ listMagnets: vi.fn(async () => [ed2kEntry, magnetEntry]) })),
        };

        const rows = await new MagnetService(integrations).listNative({ movieId: "m-fc2", providerId: "javdb" });
        expect(rows).toHaveLength(2);
        expect(rows[0]).toEqual(ed2kEntry);
        expect(rows[1]).toEqual(magnetEntry);

        // Entries lacking magnet, resource, hash, and infoHash must be filtered out while keeping metadata rows
        const mixedIntegrations = {
            list: vi.fn(() => [{ id: "javdb" }]),
            getAdapter: vi.fn(() => ({
                listMagnets: vi.fn(async () => [ed2kEntry, { title: "empty-row", hash: "" }, null, magnetEntry]),
            })),
        };
        const filteredRows = await new MagnetService(mixedIntegrations).listNative({ movieId: "m-fc2", providerId: "javdb" });
        expect(filteredRows).toEqual([ed2kEntry, magnetEntry]);
    });

    it("routes built-in source discovery and search through the magnet Integration", async () => {
        const sources = [{ id: "u9a9", baseUrl: "https://u9a9.com" }], search = vi.fn(async () => [{ source: "u9a9" }]), targetUrl = vi.fn(() => "https://u9a9.com/?search=ABC");
        const adapter = { getSources: vi.fn(() => sources), search, targetUrl };
        const integrations = { list: vi.fn(() => [{ id: "torrent-sources" }]), getAdapter: vi.fn(() => adapter) };
        const service = new MagnetService(integrations);

        expect(service.getBuiltInSources()).toEqual(sources);
        await expect(service.searchSource("u9a9", "ABC", { scope: "scope" })).resolves.toEqual([{ source: "u9a9" }]);
        expect(search).toHaveBeenCalledWith("u9a9", "ABC", { scope: "scope" });
        expect(service.getSourceTargetUrl("u9a9", "ABC")).toBe("https://u9a9.com/?search=ABC");
        expect(targetUrl).toHaveBeenCalledWith("u9a9", "ABC", {});
    });

    it("resolves 7 built-in sources with 5 fast sources enabled by default, respects javdbBaseUrl and mirror baseUrl overrides", async () => {
        const called = [];
        const { integrations } = createAllSourcesIntegrations({
            search: async (id, _kw, opts) => { called.push([id, opts.baseUrl]); return []; },
            javdbSearchMagnets: async (_kw, opts) => { called.push(["javdb", opts.baseUrl]); return []; },
        });
        const settings = createSettings({
            javdbBaseUrl: "https://javdb521.com/movies",
            magnetBuiltInSources: JSON.stringify([
                { id: "sokitty", enabled: true, baseUrl: "https://mirror.sokitty.example" },
                { id: "u9a9", enabled: false },
            ]),
        });
        const service = new MagnetService(integrations, { settings, urlPolicy: new ExternalUrlPolicy() });
        const resolved = service.getResolvedBuiltInSources();
        expect(resolved.map(s => s.id)).toEqual(["javdb", "u9a9", "u3c3", "sukebei", "sokitty", "btsow", "omagnet"]);
        expect(resolved.find(s => s.id === "javdb")?.baseUrl).toBe("https://javdb521.com");
        expect(resolved.find(s => s.id === "btsow")?.enabled).toBe(false);
        expect(resolved.find(s => s.id === "omagnet")?.enabled).toBe(false);

        await service.aggregate("ABC-123");
        expect(called).toEqual(expect.arrayContaining([
            ["javdb", "https://javdb521.com"],
            ["u3c3", "https://u3c3.com"],
            ["sukebei", "https://sukebei.nyaa.si"],
            ["sokitty", "https://mirror.sokitty.example"],
        ]));
        expect(called.map(x => x[0])).not.toContain("u9a9");
        expect(called.map(x => x[0])).not.toContain("btsow");
        expect(called.map(x => x[0])).not.toContain("omagnet");
    });

    it("seeds native rows with zero requests (including ed2k) and merges/scores them uniformly with external sources", async () => {
        const hashA = "a".repeat(40);
        const ed2k = "ed2k://|file|ABC-123.mp4|2147483648|0123456789abcdef0123456789abcdef|/";
        const { integrations, torrentAdapter, javdbAdapter } = createAllSourcesIntegrations({
            search: async (id) => id === "u9a9"
                ? [{ title: "ABC-123 1080p", magnet: `magnet:?xt=urn:btih:${hashA}&tr=https://t1.example`, seeders: 60, date: new Date().toISOString().slice(0, 10) }]
                : [],
        });
        const service = new MagnetService(integrations, {
            settings: createSettings({
                magnetBuiltInSources: JSON.stringify([
                    { id: "javdb", enabled: false },
                    { id: "u9a9", enabled: true },
                    { id: "u3c3", enabled: false },
                    { id: "sukebei", enabled: false },
                    { id: "sokitty", enabled: false },
                ]),
            }),
        });

        service.seedNativeRows("abc-123", [
            { title: "ABC-123 原生中字", magnet: `magnet:?xt=urn:btih:${hashA}`, hasSubtitleTag: true, hasHdTag: true, size: "4.2 GB" },
            { title: "ABC-123 ED2K", resource: ed2k, hasSubtitleTag: true },
        ]);

        const snapshot = await service.aggregate({ carNum: "ABC-123" });
        expect(javdbAdapter.listMagnets).not.toHaveBeenCalled();
        expect(torrentAdapter.search).toHaveBeenCalledTimes(1);
        expect(snapshot.items).toHaveLength(2);
        const mergedMagnet = snapshot.items.find(item => item.key === `btih:${hashA}`);
        expect(mergedMagnet).toMatchObject({
            sourceCount: 2,
            hasSubtitleTag: true,
            hasHdTag: true,
            seeders: 60,
        });
        expect(mergedMagnet.sources.map(s => s.sourceKey)).toEqual(["native-javdb", "u9a9"]);
        expect(snapshot.items.find(item => item.protocol === "ed2k")).toMatchObject({
            protocol: "ed2k",
            sizeBytes: 2147483648,
        });
    });

    it("enforces concurrency cap 3-4, propagates AbortSignal/LifecycleScope cancellation, and streams incremental onUpdate snapshots", async () => {
        let active = 0;
        let maxActive = 0;
        const snapshots = [];
        const { integrations } = createAllSourcesIntegrations({
            search: async (id) => {
                active += 1;
                maxActive = Math.max(maxActive, active);
                await new Promise(resolve => setTimeout(resolve, 15));
                active -= 1;
                return [{ title: `ABC-123 ${id}`, magnet: createMagnetLink(id[0]) }];
            },
            javdbSearchMagnets: async () => {
                active += 1;
                maxActive = Math.max(maxActive, active);
                await new Promise(resolve => setTimeout(resolve, 15));
                active -= 1;
                return [{ title: "ABC-123 javdb", magnet: createMagnetLink("f") }];
            },
        });
        const service = new MagnetService(integrations, {
            settings: createSettings({
                magnetBuiltInSources: JSON.stringify([
                    { id: "javdb", enabled: true },
                    { id: "u9a9", enabled: true },
                    { id: "u3c3", enabled: true },
                    { id: "sukebei", enabled: true },
                    { id: "sokitty", enabled: true },
                    { id: "btsow", enabled: true },
                    { id: "omagnet", enabled: true },
                ]),
            }),
        });

        const result = await service.aggregate("ABC-123", {
            concurrency: 10,
            onUpdate: (snap) => snapshots.push({ completedCount: snap.completedCount, totalCount: snap.totalCount, itemCount: snap.items.length }),
        });
        expect(maxActive).toBeLessThanOrEqual(4);
        expect(maxActive).toBeGreaterThanOrEqual(2);
        expect(result.completedCount).toBe(7);
        expect(result.totalCount).toBe(7);
        expect(snapshots.some(s => s.completedCount > 0 && s.completedCount < 7)).toBe(true);
        expect(snapshots.at(-1)).toEqual({ completedCount: 7, totalCount: 7, itemCount: result.items.length });

        const scope = new LifecycleScope("test-abort");
        const abortingService = new MagnetService({
            list: () => [{ id: "torrent-sources" }],
            getAdapter: () => ({
                getSources: () => [{ id: "u9a9", name: "U9A9", enabled: true }],
                targetUrl: () => "https://u9a9.com/?search=ABC",
                search: (_id, _kw, opts) => new Promise((_resolve, reject) => {
                    opts.scope?.signal?.addEventListener("abort", () => reject(new JhsError("ABORTED", "cancelled")), { once: true });
                }),
            }),
        });
        const pending = abortingService.aggregate("ABC-123", {
            sourceIds: ["u9a9"],
            scope,
            settings: undefined,
        });
        setTimeout(() => scope.dispose(), 10);
        await expect(pending).rejects.toMatchObject({ code: "ABORTED" });
    });

    it("never caches error, timeout, or partial source results and exposes structured failure reasons + targetUrl", async () => {
        const counts = { javdb: 0, u9a9: 0, u3c3: 0, sukebei: 0, sokitty: 0, omagnet: 0 };
        const { integrations } = createAllSourcesIntegrations({
            javdbSearchMagnets: async () => {
                counts.javdb += 1;
                if (counts.javdb === 1) throw new JhsError("AUTH_REQUIRED", "请登录");
                return [{ title: "ABC-123 javdb ok", magnet: createMagnetLink("a") }];
            },
            search: async (id) => {
                counts[id] += 1;
                if (id === "u9a9" && counts.u9a9 === 1) throw new JhsError("CF_BLOCKED", "Cloudflare 拦截");
                if (id === "u3c3" && counts.u3c3 === 1) throw new JhsError("TIMEOUT", "请求超时");
                if (id === "sukebei" && counts.sukebei === 1) throw new JhsError("CIRCUIT_OPEN", "站点已熔断", { details: { remainingSeconds: 42 } });
                if (id === "omagnet" && counts.omagnet === 1) {
                    return { items: [{ title: "ABC-123 partial", magnet: createMagnetLink("b") }], partial: true, warning: "部分详情超时" };
                }
                if (id === "sokitty") return [{ title: "ABC-123 sokitty ok", magnet: createMagnetLink("c") }];
                return [{ title: `ABC-123 ${id} recovered`, magnet: createMagnetLink("d") }];
            },
        });
        const service = new MagnetService(integrations, {
            settings: createSettings({
                magnetBuiltInSources: JSON.stringify([
                    { id: "javdb", enabled: true },
                    { id: "u9a9", enabled: true },
                    { id: "u3c3", enabled: true },
                    { id: "sukebei", enabled: true },
                    { id: "sokitty", enabled: true },
                    { id: "omagnet", enabled: true },
                ]),
            }),
        });

        const first = await service.aggregate("ABC-123");
        expect(first.sourceStates.javdb).toMatchObject({ status: "error", errorCode: "LOGIN_REQUIRED" });
        expect(first.sourceStates.u9a9).toMatchObject({ status: "error", errorCode: "CF_BLOCKED" });
        expect(first.sourceStates.u3c3).toMatchObject({ status: "timeout", errorCode: "TIMEOUT" });
        expect(first.sourceStates.sukebei).toMatchObject({ status: "error", errorCode: "CIRCUIT_OPEN", retryRemainingSec: 42 });
        expect(first.sourceStates.omagnet).toMatchObject({ status: "partial", warning: "部分详情超时" });
        expect(first.sourceStates.sokitty).toMatchObject({ status: "ok", targetUrl: "https://w1.sokitty.me/s?q=ABC-123" });

        // Re-running without refreshCache must reuse cached `ok` (sokitty), and re-fetch error/timeout/partial sources!
        const second = await service.aggregate("ABC-123");
        expect(counts.sokitty).toBe(1);
        expect(second.sourceStates.sokitty.cached).toBe(true);
        expect(counts.javdb).toBe(2);
        expect(counts.u9a9).toBe(2);
        expect(counts.u3c3).toBe(2);
        expect(counts.sukebei).toBe(2);
        expect(counts.omagnet).toBe(2);
    });

    it("retryFailedSources only re-queries failed sources and preserves completed snapshots", async () => {
        const calls = { u9a9: 0, u3c3: 0 };
        const { integrations } = createAllSourcesIntegrations({
            search: async (id) => {
                calls[id] = (calls[id] || 0) + 1;
                if (id === "u9a9") return [{ title: "ABC-123 u9a9", magnet: createMagnetLink("1") }];
                if (id === "u3c3" && calls.u3c3 === 1) throw new JhsError("RATE_LIMITED", "HTTP 429", { details: { status: 429 } });
                if (id === "u3c3") return [{ title: "ABC-123 u3c3 ok", magnet: createMagnetLink("2") }];
                return [];
            },
        });
        const service = new MagnetService(integrations, {
            settings: createSettings({
                magnetBuiltInSources: JSON.stringify([
                    { id: "javdb", enabled: false },
                    { id: "u9a9", enabled: true },
                    { id: "u3c3", enabled: true },
                    { id: "sukebei", enabled: false },
                    { id: "sokitty", enabled: false },
                ]),
            }),
        });

        const first = await service.aggregate("ABC-123");
        expect(first.sourceStates.u3c3).toMatchObject({ status: "error", errorCode: "HTTP_429" });
        expect(first.items).toHaveLength(1);

        const updates = [];
        const retried = await service.retryFailedSources(first, ["u3c3"], { onUpdate: snap => updates.push(snap) });
        expect(calls.u9a9).toBe(1);
        expect(calls.u3c3).toBe(2);
        expect(retried.sourceStates.u3c3.status).toBe("ok");
        expect(retried.items).toHaveLength(2);
        expect(updates.length).toBeGreaterThan(0);
    });

    it("testSource distinguishes HTTP 200 with 0 parsed items from real hits and network/CF failures", async () => {
        const { integrations } = createAllSourcesIntegrations({
            search: async (id) => {
                if (id === "u9a9") return [{ title: "SSIS-001", magnet: createMagnetLink("1") }];
                if (id === "u3c3") return [];
                throw new JhsError("CF_BLOCKED", "被 Cloudflare 拦截");
            },
            searchCustomSource: async (config) => {
                if (config.id === "c1") return [{ title: "Custom", magnet: createMagnetLink("3") }];
                return [];
            },
        });
        const service = new MagnetService(integrations, { urlPolicy: new ExternalUrlPolicy() });

        const hit = await service.testSource("u9a9");
        expect(hit).toMatchObject({ ok: true, status: 200, itemCount: 1, error: "" });
        expect(typeof hit.durationMs).toBe("number");

        const empty200 = await service.testSource("u3c3");
        expect(empty200).toMatchObject({ ok: true, status: 200, itemCount: 0 });
        expect(empty200.warning).toContain("0");

        const blocked = await service.testSource("sukebei");
        expect(blocked).toMatchObject({ ok: false, itemCount: 0, errorCode: "CF_BLOCKED" });
        expect(blocked.error).toContain("Cloudflare");

        const customHit = await service.testSource({
            id: "c1", name: "Custom", parserType: "json",
            searchUrlTemplate: "https://custom.example/s?q={keyword}",
            resultsPath: "items", magnetPath: "magnet",
        });
        expect(customHit).toMatchObject({ ok: true, itemCount: 1 });
    });

    it("patchResultMetadata immutably updates files/sizeBytes by canonical key and recalculates rules/score", () => {
        const hash = "a".repeat(40);
        const ed2k = "ed2k://|file|ABC-123.mp4|1048576|0123456789abcdef0123456789abcdef|/";
        const service = new MagnetService(null, {
            settings: createSettings({
                magnetTagRules: JSON.stringify([{ id: "t", name: "内嵌中文", type: "contains", target: "file", pattern: "chs.srt", enabled: true, weight: 15 }]),
                magnetFilterRules: JSON.stringify([]),
            }),
        });
        const initial = service.applyRules([
            { key: `btih:${hash}`, protocol: "magnet", title: "ABC-123 1080p", magnet: `magnet:?xt=urn:btih:${hash}`, sizeBytes: 1000, size: "1000 B", files: [], seeders: 20 },
            { key: "ed2k:0123456789ABCDEF0123456789ABCDEF", protocol: "ed2k", title: "ABC-123", magnet: ed2k, sizeBytes: 1048576, files: [] },
        ]);

        const patched = service.patchResultMetadata(initial, `magnet:?xt=urn:btih:${hash.toUpperCase()}`, {
            files: ["ABC-123.mp4", "ABC-123.chs.srt"],
            sizeBytes: 3 * 1024 ** 3,
            fileCountSource: "whatslink",
        });
        expect(patched).not.toBe(initial);
        expect(initial[0].files).toEqual([]);
        expect(patched[0]).toMatchObject({
            files: ["ABC-123.mp4", "ABC-123.chs.srt"],
            fileCount: 2,
            sizeBytes: 3 * 1024 ** 3,
            fileCountSource: "whatslink",
            tags: ["内嵌中文"],
            customTagWeight: 15,
        });
        expect(patched[0]._score.total).toBeGreaterThan(initial[0]._score.total);
        expect(patched[1]).toBe(initial[1]);
    });

    it("supports all 7 sort modes and degrades gracefully without C2.5.2 adapter methods", async () => {
        const service = new MagnetService(null);
        const items = service.applyRules([
            { key: "btih:" + "1".repeat(40), title: "A 4K 中字", magnet: createMagnetLink("1"), sourceCount: 1, seeders: 10, date: "2026-10-01", sizeBytes: 500 },
            { key: "btih:" + "2".repeat(40), title: "B", magnet: createMagnetLink("2"), sourceCount: 4, seeders: 80, date: "2026-12-01", sizeBytes: 3000 },
            { key: "btih:" + "3".repeat(40), title: "C 720p", magnet: createMagnetLink("3"), sourceCount: 2, seeders: null, date: "", sizeBytes: 1500 },
        ]);

        expect(service.sortResults(items, "quality").map(i => i.title)).toEqual(["A 4K 中字", "B", "C 720p"]);
        expect(service.sortResults(items, "sources").map(i => i.title)).toEqual(["B", "C 720p", "A 4K 中字"]);
        expect(service.sortResults(items, "seeders").map(i => i.title)).toEqual(["B", "A 4K 中字", "C 720p"]);
        expect(service.sortResults(items, "date-desc").map(i => i.title)).toEqual(["B", "A 4K 中字", "C 720p"]);
        expect(service.sortResults(items, "date-asc").map(i => i.title)).toEqual(["A 4K 中字", "B", "C 720p"]);
        expect(service.sortResults(items, "size-desc").map(i => i.title)).toEqual(["B", "C 720p", "A 4K 中字"]);
        expect(service.sortResults(items, "size-asc").map(i => i.title)).toEqual(["A 4K 中字", "C 720p", "B"]);

        // Graceful degradation when integrations have only legacy torrent-sources without sokitty/omagnet/searchCustomSource/probeSource
        const legacyTorrent = {
            getSources: () => [{ id: "u9a9", name: "U9A9", baseUrl: "https://u9a9.com", enabled: true }],
            targetUrl: () => "https://u9a9.com/?search=ABC-123",
            search: async () => [{ title: "ABC-123 legacy", magnet: createMagnetLink("9") }],
        };
        const legacyIntegrations = {
            list: (cap) => (cap === "magnet.search" ? [{ id: "torrent-sources" }] : []),
            getAdapter: (id) => (id === "torrent-sources" ? legacyTorrent : null),
        };
        const legacyService = new MagnetService(legacyIntegrations, {
            settings: createSettings({
                customMagnetSources: JSON.stringify([{
                    id: "custom-1", name: "MyCustom", enabled: true, parserType: "json",
                    searchUrlTemplate: "https://custom.example/s?q={keyword}",
                    targetUrlTemplate: "https://custom.example/s?q={keyword}",
                    resultsPath: "data", magnetPath: "magnet",
                }]),
            }),
        });
        const snap = await legacyService.aggregate("ABC-123");
        expect(snap.sourceStates.u9a9.status).toBe("ok");
        expect(snap.sourceStates.sokitty.status).toBe("skipped");
        expect(snap.sourceStates.javdb.status).toBe("skipped");
        expect(snap.sourceStates["custom:custom-1"].status).toBe("skipped");
        expect(snap.items).toHaveLength(1);
    });

    it("handles AbortSignal cancellation, FC2 numeric fallback, JavDB alias/web fallback, and private probe URL rejection", async () => {
        const ac = new AbortController();
        const { integrations, torrentAdapter, javdbAdapter } = createAllSourcesIntegrations({
            search: async (id, kw) => {
                if (id === "u9a9" && kw === "FC2-PPV-1234567") return [];
                if (id === "u9a9" && kw === "1234567") return [{ title: "FC2PPV 1234567", magnet: createMagnetLink("4") }];
                return [];
            },
            javdbResolve: async (alias) => (alias === "MIUM-123" ? { carNum: alias, movieId: "m-mium", providerId: "javdb" } : null),
            javdbList: async () => [],
            javdbSearchWebMagnets: vi.fn(async () => [{
                title: "300MIUM-123 ED2K",
                resource: "ed2k://|file|300MIUM-123.mp4|1024|abcdef0123456789abcdef0123456789|/",
            }]),
        });
        const service = new MagnetService(integrations, {
            urlPolicy: new ExternalUrlPolicy(),
            settings: createSettings({
                magnetBuiltInSources: JSON.stringify([
                    { id: "javdb", enabled: true },
                    { id: "u9a9", enabled: true },
                    { id: "u3c3", enabled: false },
                    { id: "sukebei", enabled: false },
                    { id: "sokitty", enabled: false },
                ]),
            }),
        });

        // FC2 numeric fallback on u9a9
        const fc2Snap = await service.aggregate("fc2-1234567", { sourceIds: ["u9a9"] });
        expect(torrentAdapter.search).toHaveBeenCalledWith("u9a9", "FC2-PPV-1234567", expect.anything());
        expect(torrentAdapter.search).toHaveBeenCalledWith("u9a9", "1234567", expect.anything());
        expect(fc2Snap.items).toHaveLength(1);

        // JavDB alias chain -> empty API -> web magnet fallback
        const javdbSnap = await service.aggregate("300MIUM-123", { sourceIds: ["javdb"] });
        expect(javdbAdapter.resolveMovie).toHaveBeenCalledWith({ carNum: "300MIUM-123" }, expect.anything());
        expect(javdbAdapter.resolveMovie).toHaveBeenCalledWith({ carNum: "MIUM-123" }, expect.anything());
        expect(javdbAdapter.searchWebMagnets).toHaveBeenCalled();
        expect(javdbSnap.items[0].protocol).toBe("ed2k");

        // AbortSignal pre-aborted rejects immediately with AbortError
        ac.abort();
        await expect(service.aggregate("ABC-123", { signal: ac.signal })).rejects.toMatchObject({ name: "AbortError" });

        // Private mirror probe is rejected before any network call
        const badProbe = await service.testSource({ id: "u9a9", baseUrl: "https://127.0.0.1" });
        expect(badProbe.ok).toBe(false);
        expect(badProbe.errorCode).toBe("INVALID_URL");
    });

    it("aligns javdb.searchMagnets call with C2.5.2 movieRef contract", async () => {
        const javdbSearchMagnets = vi.fn(async (movieRef) => {
            if (!movieRef || typeof movieRef !== "object" || !movieRef.carNum) return [];
            return [{ title: `${movieRef.carNum} javdb`, magnet: createMagnetLink("6"), source: "javdb" }];
        });
        const { integrations } = createAllSourcesIntegrations({ javdbSearchMagnets });
        const service = new MagnetService(integrations, {
            urlPolicy: new ExternalUrlPolicy(),
            settings: createSettings({
                magnetBuiltInSources: JSON.stringify([
                    { id: "javdb", enabled: true },
                    { id: "u9a9", enabled: false },
                    { id: "u3c3", enabled: false },
                    { id: "sukebei", enabled: false },
                    { id: "sokitty", enabled: false },
                ]),
            }),
        });

        // C2.5.2 javdb.searchMagnets expects movieRef object as 1st arg, not a bare keyword string
        const agg = await service.aggregate({ carNum: "ABC-123", movieRef: { movieId: "m1", carNum: "ABC-123" } });
        expect(javdbSearchMagnets).toHaveBeenCalledWith(
            expect.objectContaining({ carNum: "ABC-123", movieId: "m1" }),
            expect.objectContaining({ baseUrl: "https://javdb.com" }),
        );
        expect(agg.items).toHaveLength(1);
    });

    it("aligns torrent-sources.probeSource call and error unwrapping with C2.5.2 contract", async () => {
        const probeSource = vi.fn(async (target, keyword, _opts = {}) => {
            if (target === "javdb") {
                throw new JhsError("UNSUPPORTED", "未知磁力来源：javdb");
            }
            if (keyword === "CF-001") {
                return {
                    ok: false,
                    status: 403,
                    itemCount: 0,
                    durationMs: 15,
                    items: [],
                    warning: null,
                    error: { code: "CF_BLOCKED", message: "磁力来源被 Cloudflare 拦截" },
                };
            }
            return {
                ok: true,
                status: 200,
                itemCount: 1,
                durationMs: 10,
                items: [{ title: `${keyword} hit`, magnet: createMagnetLink("5") }],
                warning: null,
                error: null,
            };
        });
        const { integrations } = createAllSourcesIntegrations({
            probeSource,
            javdbSearchWebMagnets: vi.fn(async () => [{ title: "javdb probe web", magnet: createMagnetLink("7") }]),
        });
        const service = new MagnetService(integrations, { urlPolicy: new ExternalUrlPolicy() });

        // C2.5.2 torrent-sources.probeSource expects (target, keywordString, optionsObject)
        const okProbe = await service.testSource("u9a9", { keyword: "SSIS-001", baseUrl: "https://mirror.u9a9.example" });
        expect(probeSource).toHaveBeenCalledWith(
            "u9a9",
            "SSIS-001",
            expect.objectContaining({ baseUrl: "https://mirror.u9a9.example", refreshCache: true }),
        );
        expect(okProbe).toMatchObject({ ok: true, status: 200, itemCount: 1, error: "" });

        // C2.5.2 probeSource failure returns error: { code, message }
        const cfProbe = await service.testSource("u9a9", { keyword: "CF-001" });
        expect(cfProbe).toMatchObject({
            ok: false,
            errorCode: "CF_BLOCKED",
            error: "磁力来源被 Cloudflare 拦截",
        });

        // testSource("javdb") must not delegate to torrent-sources.probeSource
        const javdbProbe = await service.testSource("javdb", { keyword: "ABC-123" });
        expect(javdbProbe.ok).toBe(true);
    });

    it("patches snapshot objects immutably (including ed2k) and auto-retries all failed/timeout/partial sources when failedIds is omitted", async () => {
        const calls = { u9a9: 0, u3c3: 0, omagnet: 0 };
        const ed2k = "ed2k://|file|ABC-123.mp4|1048576|0123456789abcdef0123456789abcdef|/";
        const { integrations } = createAllSourcesIntegrations({
            search: async (id) => {
                calls[id] = (calls[id] || 0) + 1;
                if (id === "u9a9") return [{ title: "ABC-123 u9a9", magnet: createMagnetLink("1"), sizeBytes: 1000 }];
                if (id === "u3c3" && calls.u3c3 === 1) throw new JhsError("TIMEOUT", "超时");
                if (id === "u3c3") return [{ title: "ABC-123 u3c3", magnet: createMagnetLink("2"), sizeBytes: 5000 }];
                if (id === "omagnet" && calls.omagnet === 1) return { items: [{ title: "ABC-123 partial", magnet: createMagnetLink("3") }], partial: true, warning: "部分失败" };
                if (id === "omagnet") return [{ title: "ABC-123 omagnet ok", magnet: createMagnetLink("3"), sizeBytes: 2000 }];
                return [];
            },
        });
        const service = new MagnetService(integrations, {
            settings: createSettings({
                magnetBuiltInSources: JSON.stringify([
                    { id: "javdb", enabled: false },
                    { id: "u9a9", enabled: true },
                    { id: "u3c3", enabled: true },
                    { id: "sukebei", enabled: false },
                    { id: "sokitty", enabled: false },
                    { id: "omagnet", enabled: true },
                ]),
            }),
        });
        service.seedNativeRows("ABC-123", [{ title: "ABC-123 ED2K", resource: ed2k }]);

        const first = await service.aggregate("ABC-123");
        const retried = await service.retryFailedSources(first);
        expect(calls.u9a9).toBe(1);
        expect(calls.u3c3).toBe(2);
        expect(calls.omagnet).toBe(2);
        expect(retried.sourceStates.u3c3.status).toBe("ok");
        expect(retried.sourceStates.omagnet.status).toBe("ok");
        expect(retried.nativeRows).toHaveLength(1);

        const patchedSnap = service.patchResultMetadata(
            retried,
            "ed2k://|file|ABC-123.mp4|1048576|0123456789ABCDEF0123456789ABCDEF|/",
            { files: ["ABC-123.mp4"], sizeBytes: 9 * 1024 ** 3 },
            { sortMode: "size-desc" },
        );
        expect(patchedSnap).not.toBe(retried);
        expect(patchedSnap.items[0]).toMatchObject({
            protocol: "ed2k",
            fileCount: 1,
            sizeBytes: 9 * 1024 ** 3,
        });
        expect(patchedSnap.allItems.find(item => item.protocol === "ed2k")?.fileCount).toBe(1);
    });
});
