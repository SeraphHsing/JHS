// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import manifest, {
    createTorrentSourcesAdapter,
    parseBtsowSource,
    parseOmagnetDetailHtml,
    parseOmagnetSearchHtml,
    parseSokittyHtml,
    parseTorrentSource,
} from "../../src/integrations/torrent-sources/manifest.js";
import { createIntegrationRequestFacade } from "../../src/app/integration-registry.js";
import { HttpService } from "../../src/services/http-service.js";
import { CacheService } from "../../src/services/cache-service.js";
import { ExternalUrlPolicy } from "../../src/services/external-url-policy.js";

it("rejects malformed and blocked torrent source responses", () => {
    expect(() => parseTorrentSource(42, "ABC", "u9a9")).toThrow(/不是 HTML/);
    expect(() => parseTorrentSource("<title>Just a moment...</title>", "ABC", "u9a9")).toThrow(/Cloudflare/);
    expect(() => parseBtsowSource("not-json")).toThrow(/无效 JSON/);
    expect(() => parseBtsowSource({ ok: true })).toThrow(/结果数组/);
    expect(() => parseSokittyHtml("<h1>502 Bad Gateway</h1>", "ABC-123")).toThrow(/INVALID_RESPONSE|SoKitty/);
    expect(() => parseSokittyHtml('<div class="panel search-panel"><span>broken</span></div>', "ABC-123")).toThrow();
    expect(() => parseOmagnetSearchHtml("<title>Just a moment...</title>", "ABC-123")).toThrow(/Cloudflare/);
    expect(() => parseOmagnetDetailHtml("<div>no magnet here</div>")).toThrow(/磁力/);
});

it("rejects unknown built-in source ids", async () => {
    const adapter = createTorrentSourcesAdapter({ request: async () => ({}) });
    await expect(adapter.search("unknown", "ABC")).rejects.toMatchObject({ code: "UNSUPPORTED" });
});

it("reports explicit error when U3C3 homepage fails to yield search2 token or stale token persists", async () => {
    const adapter = createTorrentSourcesAdapter({ request: async () => ({ data: "<html><body>No token script</body></html>" }) });
    await expect(adapter.search("u3c3", "ABC-123")).rejects.toMatchObject({ code: "PARSE_ERROR", message: expect.stringContaining("search2") });

    const unrelatedScriptAdapter = createTorrentSourcesAdapter({
        request: async () => ({ data: '<html><script>var theme = "dark"; const lang = "zh-CN"; var q = "search2=outside123";</script><body>No search21</body></html>' }),
    });
    await expect(unrelatedScriptAdapter.search("u3c3", "ABC-123")).rejects.toMatchObject({ code: "PARSE_ERROR", message: expect.stringContaining("search2") });

    const staleAdapter = createTorrentSourcesAdapter({
        request: vi.fn(async (opts) => {
            if (opts.url === "https://u3c3.com/") return { data: '<script>function search21(){ var x = "tok_1234"; }</script>' };
            return { data: "<html><body>Invalid search page</body></html>" };
        }),
    });
    await expect(staleAdapter.search("u3c3", "ABC-123")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });

    const cfAdapter = createTorrentSourcesAdapter({ request: async () => ({ data: "<title>Just a moment...</title>" }) });
    await expect(cfAdapter.search("u3c3", "ABC-123")).rejects.toMatchObject({ code: "CF_BLOCKED" });
});

it("fails ØMagnet search when all detail pages fail rather than returning partial", async () => {
    const searchHtml = '<input name="q"><table><tbody><tr><td class="result-title"><a href="/!aaa">ABC-123 item</a></td></tr></tbody></table>';
    const request = vi.fn(async (opts) => {
        if (opts.url.includes("/search?")) return { data: searchHtml };
        throw new Error("network down");
    });
    const adapter = createTorrentSourcesAdapter({ request });
    await expect(adapter.search("omagnet", "ABC-123")).rejects.toThrow();
});

it("rejects non-HTTPS and private IP custom sources via ExternalUrlPolicy", async () => {
    const port = { request: vi.fn(() => { throw new Error("network should not be called"); }) };
    const adapter = createTorrentSourcesAdapter(new HttpService(port, new ExternalUrlPolicy()));
    const httpCfg = { id: "bad1", name: "HTTP", parserType: "magnet-links", searchUrlTemplate: "http://example.com/?q={keyword}" };
    const privateCfg = { id: "bad2", name: "Priv", parserType: "magnet-links", searchUrlTemplate: "https://192.168.1.10/?q={keyword}" };
    await expect(adapter.searchCustomSource(httpCfg, "ABC-123")).rejects.toMatchObject({ code: "INVALID_URL" });
    await expect(adapter.searchCustomSource(privateCfg, "ABC-123")).rejects.toMatchObject({ code: "INVALID_URL" });
    await expect(adapter.probeSource(privateCfg, "ABC-123")).resolves.toMatchObject({ ok: false, itemCount: 0, error: { code: "INVALID_URL" } });
    expect(port.request).not.toHaveBeenCalled();
});

it("never caches HTTP 200 Cloudflare or malformed responses for U3C3, ØMagnet, SoKitty, U9A9, and Sukebei", async () => {
    const cfHtml = "<html><head><title>Just a moment...</title></head><body>Cloudflare</body></html>";
    const malformedHtml = "<html><body><h1>502 Bad Gateway</h1><div>Maintenance</div></body></html>";
    const cases = [
        {
            id: "u3c3",
            validHtml: `<table class="torrent-list"><tbody><tr class="default"><td>AV</td><td><a href="/v/1" title="ABC-123 ok">ABC-123 ok</a></td><td><a href="magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567">m</a></td><td>1 GB</td><td>2026-10-01</td></tr></tbody></table>`,
            homeHtml: '<script>function search21(){ var tok = "tok_cache_1"; }</script>',
        },
        {
            id: "omagnet",
            validHtml: `<input name="q"><table><tbody><tr><td class="result-title"><a href="/!aaa">ABC-123 omagnet</a></td><td class="result-meta"><div>2.0 GiB</div><div>2026-10-01</div></td></tr></tbody></table>`,
            detailHtml: '<input id="input-magnet" value="magnet:?xt=urn:btih:1111111111111111111111111111111111111111">',
        },
        {
            id: "sokitty",
            validHtml: `<form action="/search"><input name="key"></form><div class="panel search-panel"><h3 class="panel-title"><a class="list-title" href="/bt/2222222222222222222222222222222222222222">ABC-123 sokitty</a></h3><div class="panel-footer"><span class="info-item">1.5 GB</span><span class="info-item">2026-10-01</span></div></div>`,
        },
        {
            id: "u9a9",
            validHtml: `<table class="torrent-list"><tbody><tr><td>1</td><td><a title="ABC-123 u9a9">ABC-123 u9a9</a></td><td><a href="magnet:?xt=urn:btih:3333333333333333333333333333333333333333">m</a></td><td>1.2 GB</td><td>2026-10-01</td><td>5</td><td>1</td></tr></tbody></table>`,
        },
        {
            id: "sukebei",
            validHtml: `<table class="torrent-list"><tbody><tr><td>1</td><td><a href="/view/99" title="ABC-123 sukebei">ABC-123 sukebei</a></td><td><a href="magnet:?xt=urn:btih:4444444444444444444444444444444444444444">m</a></td><td>2.2 GB</td><td>2026-10-01</td><td>9</td><td>2</td></tr></tbody></table>`,
        },
    ];

    for (const item of cases) {
        const cache = new CacheService();
        let phase = "cf";
        const portRequest = vi.fn(async (opts) => {
            if (item.homeHtml && opts.url === "https://u3c3.com/") {
                return { status: 200, finalUrl: opts.url, data: item.homeHtml, responseText: item.homeHtml };
            }
            if (item.detailHtml && opts.url.includes("/!aaa")) {
                return { status: 200, finalUrl: opts.url, data: item.detailHtml, responseText: item.detailHtml };
            }
            const body = phase === "cf" ? cfHtml : phase === "malformed" ? malformedHtml : item.validHtml;
            return { status: 200, finalUrl: opts.url, data: body, responseText: body };
        });
        const http = new HttpService({ request: portRequest }, new ExternalUrlPolicy(), { cache });
        const adapter = createTorrentSourcesAdapter(createIntegrationRequestFacade(http, manifest));

        phase = "cf";
        await expect(adapter.search(item.id, "ABC-123")).rejects.toMatchObject({ code: "CF_BLOCKED" });
        expect(cache.publicCache.size).toBe(0);

        phase = "malformed";
        // Simulate direct cacheAccept inspection and verify malformed 200 page is never cached
        const spyRequest = vi.fn(async () => ({ status: 200, data: malformedHtml }));
        const spyAdapter = createTorrentSourcesAdapter({ request: spyRequest });
        if (item.id === "u3c3") {
            const u3Spy = vi.fn(async (opts) => ({ status: 200, data: opts.url === "https://u3c3.com/" ? item.homeHtml : malformedHtml }));
            await expect(createTorrentSourcesAdapter({ request: u3Spy }).search("u3c3", "ABC-123")).rejects.toThrow();
            const queryCall = u3Spy.mock.calls.find((c) => c[0].url.includes("search="))?.[0];
            expect(typeof queryCall?.cacheAccept).toBe("function");
            expect(queryCall.cacheAccept({ status: 200, data: cfHtml })).toBe(false);
            expect(queryCall.cacheAccept({ status: 200, data: malformedHtml })).toBe(false);
        } else {
            await spyAdapter.search(item.id, "ABC-123").catch(() => {});
            const callOpts = spyRequest.mock.calls[0]?.[0];
            expect(typeof callOpts?.cacheAccept).toBe("function");
            expect(callOpts.cacheAccept({ status: 200, data: cfHtml })).toBe(false);
            expect(callOpts.cacheAccept({ status: 200, data: malformedHtml })).toBe(false);
        }

        // Real HttpService rejects malformed 200 and keeps publicCache empty
        await expect(adapter.search(item.id, "ABC-123")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
        expect(cache.publicCache.size).toBe(0);

        // Recovery succeeds and populates cache cleanly
        phase = "valid";
        const recovered = await adapter.search(item.id, "ABC-123");
        expect(recovered).toHaveLength(1);
        expect(cache.publicCache.size).toBeGreaterThan(0);
    }
});
