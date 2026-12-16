// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import manifest, {
    createTorrentSourcesAdapter,
    parseBtsowSource,
    parseOmagnetDetailHtml,
    parseOmagnetSearchHtml,
    parseSokittyHtml,
    parseTorrentSource,
} from "../../src/integrations/torrent-sources/manifest.js";
import { HttpService } from "../../src/services/http-service.js";
import { ExternalUrlPolicy } from "../../src/services/external-url-policy.js";

const fixture = readFileSync(join(import.meta.dirname, "../fixtures/integrations/torrent-sources/results.html"), "utf8");
const sukebei = readFileSync(join(import.meta.dirname, "../fixtures/integrations/torrent-sources/sukebei-comments.html"), "utf8");

it("reads Sukebei resource titles rather than comment links and skips incomplete rows", async () => {
    const results = parseTorrentSource(sukebei, "1234567", "sukebei");
    expect(results.map(result => result.title)).toEqual(["FC2-PPV-1234567 中文字幕样本", "FC2-PPV-1234567 no comments", "FC2 1234567 文本标题"]);
    expect(results[0]).toMatchObject({ source: "sukebei", seeders: 12, leechers: 3, size: "1.5 GiB" });
    const request = vi.fn(async () => ({ data: sukebei }));
    await expect(createTorrentSourcesAdapter({ request }).search("sukebei", "1234567")).resolves.toEqual(results);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: "https://sukebei.nyaa.si/?f=0&c=0_0&q=1234567" }), undefined);
});

it("retains other HTML source parsing and successful empty Sukebei results", () => {
    for (const source of ["u9a9", "u3c3"]) expect(parseTorrentSource(fixture, "ABC-123", source)).toHaveLength(1);
    expect(parseTorrentSource("<h3>No results found</h3>", "1234567", "sukebei")).toEqual([]);
});

it("normalizes HTML and JSON torrent source contracts", () => {
    expect(parseTorrentSource(fixture, "ABC-123", "u9a9")).toEqual([expect.objectContaining({ title: "ABC-123 sample", source: "u9a9", seeders: 12, leechers: 3 })]);
    expect(parseBtsowSource({ data: [{ name: "ABC-123", hash: "0123456789abcdef0123456789abcdef01234567", size: 1073741824, lastUpdateTime: 1787529600 }] })).toEqual([
        expect.objectContaining({ title: "ABC-123", source: "btsow", size: "1.00 GB" }),
    ]);
});

it("routes canonical and overridden sources through the correct URL policy", async () => {
    const request = vi.fn(async options => ({ data: fixture, finalUrl: options.url })), adapter = createTorrentSourcesAdapter({ request });
    await adapter.search("u9a9", "ABC-123", { scope: "scope" });
    expect(request.mock.calls[0][0]).toMatchObject({ providerId: "magnet:u9a9", capability: "magnet.search", urlPolicy: { trustClass: "builtin-public", hosts: ["u9a9.com"], expectedOrigin: "https://u9a9.com" } });
    await adapter.search("u9a9", "ABC-123", { baseUrl: "https://mirror.example.com", scope: "scope" });
    expect(request.mock.calls[1][0].urlPolicy).toEqual({ trustClass: "custom-public", expectedOrigin: "https://mirror.example.com" });
    expect(adapter.targetUrl("btsow", "ABC 123")).toBe("https://so2.btsow.top/search?key=ABC%20123");
});

it("enforces word-boundary title matching and FC2 zero-hit numeric fallback without doubling standard queries", async () => {
    const u9a9Html = `<table class="torrent-list"><tbody>
        <tr class="default"><td>1</td><td><a href="/view/1" title="ABC-12 sample">ABC-12 sample</a></td><td><a href="magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567">m</a></td><td>1 GB</td><td>2026-10-01</td><td>5</td><td>1</td></tr>
        <tr class="default"><td>1</td><td><a href="/view/2" title="ABC-123 false match">ABC-123 false match</a></td><td><a href="magnet:?xt=urn:btih:1111111111111111111111111111111111111111">m</a></td><td>1 GB</td><td>2026-10-01</td><td>5</td><td>1</td></tr>
    </tbody></table>`;
    expect(parseTorrentSource(u9a9Html, "ABC-12", "u9a9").map((r) => r.title)).toEqual(["ABC-12 sample"]);

    const stdRequest = vi.fn(async () => ({ data: '<table class="torrent-list"><tbody></tbody></table>' }));
    const stdAdapter = createTorrentSourcesAdapter({ request: stdRequest });
    await expect(stdAdapter.search("u9a9", "ABC-123")).resolves.toEqual([]);
    expect(stdRequest).toHaveBeenCalledTimes(1);

    const fc2Request = vi.fn()
        .mockResolvedValueOnce({ data: '<table class="torrent-list"><tbody></tbody></table>' })
        .mockResolvedValueOnce({ data: `<table class="torrent-list"><tbody><tr class="default"><td>1</td><td><a href="/view/9">4567890 中文</a></td><td><a href="magnet:?xt=urn:btih:2222222222222222222222222222222222222222">m</a></td><td>1.2 GB</td><td>2026-10-02</td><td>8</td><td>2</td></tr></tbody></table>` });
    const fc2Adapter = createTorrentSourcesAdapter({ request: fc2Request });
    const fc2Results = await fc2Adapter.search("sukebei", "FC2-4567890");
    expect(fc2Results).toHaveLength(1);
    expect(fc2Results[0]).toMatchObject({ title: "4567890 中文", source: "sukebei", seeders: 8, leechers: 2 });
    expect(fc2Request.mock.calls.map((c) => c[0].url)).toEqual([
        "https://sukebei.nyaa.si/?f=0&c=0_0&q=FC2-PPV-4567890",
        "https://sukebei.nyaa.si/?f=0&c=0_0&q=4567890",
    ]);
});

it("fetches U3C3 dynamic search2 token, caches it briefly, and refreshes once on stale token", async () => {
    const homeV1 = '<html><script>function search21(){ var nmefafej = "tok_v1_88"; }</script></html>';
    const homeV2 = '<html><script>function search21(){ var nmefafej = "tok_v2_99"; }</script></html>';
    const u3c3Rows = `<table class="torrent-list"><tbody>
        <tr><td>置顶</td><td><a href="/ad">推广广告 ABC-123</a></td><td><a href="magnet:?xt=urn:btih:9999999999999999999999999999999999999999">m</a></td><td>1 GB</td><td>2026-10-01</td></tr>
        <tr class="default"><td>AV</td><td><a href="/view/777" title="ABC-123 U3C3">ABC-123 U3C3</a></td><td><a href="magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567">m</a></td><td>2.3 GB</td><td>2026-10-03</td></tr>
        <tr class="default"><td>AV</td><td><a href="/view/778" title="ABC-1234 误匹配">ABC-1234 误匹配</a></td><td><a href="magnet:?xt=urn:btih:8888888888888888888888888888888888888888">m</a></td><td>2.0 GB</td><td>2026-10-03</td></tr>
    </tbody></table>`;
    const request = vi.fn(async (opts) => {
        if (opts.url === "https://u3c3.com/") return { data: request.mock.calls.filter((c) => c[0].url === "https://u3c3.com/").length === 1 ? homeV1 : homeV2 };
        if (opts.url.includes("search2=tok_v1_88") && opts.url.includes("search=DEF-456")) return { data: homeV1 };
        return { data: u3c3Rows.replaceAll("ABC-123", opts.url.includes("DEF-456") ? "DEF-456" : "ABC-123") };
    });
    const adapter = createTorrentSourcesAdapter({ request });
    const first = await adapter.search("u3c3", "ABC-123");
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ title: "ABC-123 U3C3", src: "https://u3c3.com/view/777", size: "2.3 GB", date: "2026-10-03", seeders: null, source: "u3c3" });
    expect(adapter.targetUrl("u3c3", "ABC-123")).toBe("https://u3c3.com/?search2=tok_v1_88&search=ABC-123");

    // Second search reuses cached token first, detects stale token page, clears cache, re-fetches token, and succeeds
    const second = await adapter.search("u3c3", "DEF-456");
    expect(second).toHaveLength(1);
    expect(second[0].title).toBe("DEF-456 U3C3");
    expect(request.mock.calls.map((c) => c[0].url)).toEqual([
        "https://u3c3.com/",
        "https://u3c3.com/?search2=tok_v1_88&search=ABC-123",
        "https://u3c3.com/?search2=tok_v1_88&search=DEF-456",
        "https://u3c3.com/",
        "https://u3c3.com/?search2=tok_v2_99&search=DEF-456",
    ]);
});

it("parses SoKitty panels with word-boundary filtering and exposes 6 built-in sources", async () => {
    expect(manifest.hosts).toEqual(expect.arrayContaining(["u9a9.com", "u3c3.com", "sukebei.nyaa.si", "w1.sokitty.me", "so2.btsow.top", "xn--mag-zna.net"]));
    const sokittyHtml = `<form action="/search"><input name="key"></form>
        <div class="panel search-panel">
            <h3 class="panel-title"><a class="list-title" href="/bt/0123456789abcdef0123456789abcdef01234567">ABC-123 SoKitty 中字</a></h3>
            <div class="panel-footer"><span class="info-item">大小: 4.20 GB</span><span class="info-item">2026-10-05</span></div>
        </div>
        <div class="panel search-panel">
            <h3 class="panel-title"><a class="list-title" href="/bt/1111111111111111111111111111111111111111">ABC-1234 误匹配</a></h3>
            <div class="panel-footer"><span class="info-item">1.00 GB</span><span class="info-item">2026-10-04</span></div>
        </div>`;
    expect(parseSokittyHtml(sokittyHtml, "ABC-123")).toEqual([
        expect.objectContaining({
            title: "ABC-123 SoKitty 中字",
            magnet: "magnet:?xt=urn:btih:0123456789ABCDEF0123456789ABCDEF01234567",
            src: "https://w1.sokitty.me/bt/0123456789abcdef0123456789abcdef01234567",
            size: "4.20 GB",
            date: "2026-10-05",
            seeders: null,
            source: "sokitty",
        }),
    ]);
    const request = vi.fn(async () => ({ data: sokittyHtml }));
    const adapter = createTorrentSourcesAdapter({ request });
    const sources = adapter.getSources();
    expect(sources.map((s) => s.id)).toEqual(["u9a9", "u3c3", "sukebei", "sokitty", "btsow", "omagnet"]);
    expect(sources.find((s) => s.id === "sokitty")?.enabled).toBe(true);
    expect(sources.find((s) => s.id === "btsow")?.enabled).toBe(false);
    expect(sources.find((s) => s.id === "omagnet")?.enabled).toBe(false);
    await expect(adapter.search("sokitty", "ABC-123")).resolves.toHaveLength(1);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: "https://w1.sokitty.me/search?key=ABC-123" }), undefined);
});

it("fetches ØMagnet details with bounded concurrency (<=3) and returns partial result when some detail pages fail", async () => {
    const searchHtml = `<input name="q"><table><tbody>
        <tr><td class="result-title"><a href="/!aaa">ABC-123 item 1</a></td><td class="result-meta"><div>3.10 GiB</div><div>2026-10-01</div></td></tr>
        <tr><td class="result-title"><a href="/!bbb">ABC-123 item 2</a></td><td class="result-meta"><div>1.50 GiB</div><div>2026-10-02</div></td></tr>
        <tr><td class="result-title"><a href="/!ccc">ABC-123 item 3</a></td><td class="result-meta"><div>2.00 GiB</div><div>2026-10-03</div></td></tr>
        <tr><td class="result-title"><a href="/!ddd">ABC-123 item 4</a></td><td class="result-meta"><div>4.00 GiB</div><div>2026-10-04</div></td></tr>
    </tbody></table>`;
    const makeDetail = (hash) => `<input id="input-magnet" value="magnet:?xt=urn:btih:${hash}"><table class="table table-hover file-list"><thead><tr><th>Files (7)</th></tr></thead><tbody><tr><td>ABC-123.mp4</td><td>3.1 GiB</td></tr><tr><td>ABC-123.srt</td><td>120 KiB</td></tr></tbody></table>`;
    expect(parseOmagnetSearchHtml(searchHtml, "ABC-123")).toHaveLength(4);
    expect(parseOmagnetDetailHtml(makeDetail("0123456789abcdef0123456789abcdef01234567"))).toMatchObject({
        magnet: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
        fileCount: 7,
        files: ["ABC-123.mp4", "ABC-123.srt"],
    });

    let active = 0;
    let maxActive = 0;
    const request = vi.fn(async (opts) => {
        if (opts.url.includes("/search?")) return { data: searchHtml };
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 15));
        active--;
        if (opts.url.endsWith("/!bbb")) throw new Error("detail timeout");
        const idx = opts.url.slice(-3);
        const char = idx[0] === "a" ? "1" : idx[0] === "c" ? "3" : "4";
        return { data: makeDetail(char.repeat(40)) };
    });
    const adapter = createTorrentSourcesAdapter({ request });
    const res = await adapter.search("omagnet", "ABC-123");
    expect(maxActive).toBeLessThanOrEqual(3);
    expect(res).toMatchObject({ partial: true, warning: expect.stringContaining("1/4") });
    expect(res.items).toHaveLength(3);
    expect(res.items[0]).toMatchObject({ title: "ABC-123 item 1", fileCount: 7, files: ["ABC-123.mp4", "ABC-123.srt"], seeders: null, source: "omagnet" });

    const probePartial = await adapter.probeSource("omagnet", "ABC-123");
    expect(probePartial).toMatchObject({ ok: true, status: 200, itemCount: 3, warning: expect.stringContaining("1/4"), error: null });
});

it("supports custom HTTPS searchCustomSource and probeSource distinguishing 200-empty vs failures", async () => {
    const customConfig = {
        id: "c1", name: "MyCustom", parserType: "json",
        searchUrlTemplate: "https://custom.example.test/api?q={keyword}",
        targetUrlTemplate: "https://custom.example.test/?q={keyword}",
        resultsPath: "data.items", titlePath: "name", hashPath: "infoHash", sizePath: "size",
    };
    const http = new HttpService({
        request: vi.fn(async (opts) => {
            if (opts.url.includes("empty")) return { status: 200, finalUrl: opts.url, data: JSON.stringify({ data: { items: [] } }) };
            if (opts.url.includes("cf")) return { status: 403, finalUrl: opts.url, responseText: "<title>Just a moment...</title>", data: "<title>Just a moment...</title>" };
            return { status: 200, finalUrl: opts.url, data: JSON.stringify({ data: { items: [{ name: "ABC-123 Custom", infoHash: "0123456789abcdef0123456789abcdef01234567", size: "2 GB" }] } }) };
        }),
    }, new ExternalUrlPolicy());
    const adapter = createTorrentSourcesAdapter(http);

    const found = await adapter.searchCustomSource(customConfig, "ABC-123");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ title: "ABC-123 Custom", source: "custom:c1" });

    const okProbe = await adapter.probeSource(customConfig, "ABC-123");
    expect(okProbe).toMatchObject({ ok: true, status: 200, itemCount: 1, warning: null, error: null });
    expect(typeof okProbe.durationMs).toBe("number");

    const emptyProbe = await adapter.probeSource(customConfig, "empty");
    expect(emptyProbe).toMatchObject({ ok: true, status: 200, itemCount: 0, items: [], error: null });
    expect(emptyProbe.warning).toBeTruthy();

    const cfProbe = await adapter.probeSource(customConfig, "cf");
    expect(cfProbe).toMatchObject({ ok: false, itemCount: 0, error: { code: "CF_BLOCKED" } });

    const tableConfig = {
        id: "c2", name: "HtmlCustom", parserType: "torrent-table",
        searchUrlTemplate: "https://custom.example.test/list?q={keyword}",
        rowSelector: "tr.item", titleSelector: ".t", magnetSelector: "a.m", sizeSelector: ".s", dateSelector: ".d",
    };
    const htmlHttp = new HttpService({
        request: vi.fn(async (opts) => {
            if (opts.url.includes("empty")) return { status: 200, finalUrl: opts.url, data: "<table><tbody></tbody></table>" };
            if (opts.url.includes("down")) return { status: 500, finalUrl: opts.url, data: "Server Error" };
            return { status: 200, finalUrl: opts.url, data: '<table><tr class="item"><td class="t">ABC-123 HTML</td><td><a class="m" href="magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567">m</a></td><td class="s">3.2 GB</td><td class="d">2026-10-06</td></tr></table>' };
        }),
    }, new ExternalUrlPolicy());
    const htmlAdapter = createTorrentSourcesAdapter(htmlHttp);
    await expect(htmlAdapter.searchCustomSource(tableConfig, "ABC-123")).resolves.toEqual([
        expect.objectContaining({ title: "ABC-123 HTML", size: "3.2 GB", date: "2026-10-06", source: "custom:c2" }),
    ]);
    await expect(htmlAdapter.probeSource(tableConfig, "empty")).resolves.toMatchObject({
        ok: true, status: 200, itemCount: 0, warning: expect.stringContaining("HTTP 200"), error: null,
    });
    await expect(htmlAdapter.probeSource(tableConfig, "down")).resolves.toMatchObject({
        ok: false, status: 500, itemCount: 0, error: { code: "NETWORK_ERROR" },
    });
});
