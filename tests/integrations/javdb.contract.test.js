// @vitest-environment jsdom
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createJavDbAdapter } from "../../src/integrations/javdb/manifest.js";
import { parseJavDbWebMagnets } from "../../src/integrations/javdb/web-magnets.js";
import { HttpService } from "../../src/services/http-service.js";
import { CacheService } from "../../src/services/cache-service.js";
import { ExternalUrlPolicy } from "../../src/services/external-url-policy.js";
import { createIntegrationRequestFacade } from "../../src/app/integration-registry.js";
import javdbManifest from "../../src/integrations/javdb/manifest.js";
import { AccountService } from "../../src/services/account-service.js";
import { JavDbHostAdapter } from "../../src/platform/hosts/javdb-host-adapter.js";

it("normalizes JavDB actor contracts", () => {
    const html = '<div id="actors"><div class="actor-box"><a href="/actors/a1" title="Actor"><span class="info">有码</span></a></div></div>';
    expect(new JavDbHostAdapter().parseActorCollection(html, "https://javdb.com")).toMatchObject({ state: "valid", actors: [{ starId: "a1", name: "Actor" }] });
});

it("owns JavDB list roots and creates host-compatible JHS list surfaces", () => {
    document.body.innerHTML = '<section><div class="container"><div class="movie-list"><article class="item"></article></div></div></section>';
    const host = new JavDbHostAdapter(document, window.location), owned = host.createOwnedListRoot(["jhs-owned-list"]);
    expect(host.locateListItems()).toHaveLength(1);
    expect(host.getListContainer()).toBe(document.querySelector(".container"));
    expect(host.getListLayoutContainer()).toBe(document.querySelector("section .container"));
    expect(owned.classList.contains("movie-list")).toBe(true);
    expect(owned.classList.contains("jhs-owned-list")).toBe(true);
});

it("restores the original JavDB list, pagination and sibling order when the 123AV catalog unmounts", () => {
    const dom = new JSDOM('<section><div class="container"><h2 class="section-title">FC2</h2><div class="box">host tools</div><div class="tool-box">host filters</div><div class="movie-list"><article class="item">host result</article></div><nav class="pagination">host pages</nav><div id="after-list">host footer</div></div></section>', { url: "https://javdb.com/tags/fc2?c10=1&jhs_source=123av" });
    const host = new JavDbHostAdapter(dom.window.document, dom.window.location), root = host.createOwnedListRoot(["jhs-123av-list"]);
    const container = dom.window.document.querySelector(".container"), originalChildren = [...container.children];
    host.mountExternalFc2Catalog(root);
    expect(dom.window.document.querySelectorAll(".movie-list")).toHaveLength(1);
    expect(dom.window.document.querySelector(".box")).toBeNull();
    expect(host.unmountExternalFc2Catalog(root)).toBe(true);
    expect(dom.window.document.querySelector(".movie-list .item").textContent).toBe("host result");
    expect(dom.window.document.querySelector(".box").textContent).toBe("host tools");
    expect(dom.window.document.querySelector(".tool-box").textContent).toBe("host filters");
    expect(dom.window.document.querySelector("nav.pagination").textContent).toBe("host pages");
    expect([...container.children]).toEqual(originalChildren);
    expect([...container.childNodes].filter((node) => node.nodeType === 8)).toHaveLength(0);
});

it.each([
    "/advanced_search?type=3", "/advanced_search?type=100", "/want_watch_videos", "/watched_videos",
])("detects DOM-backed JavDB list route %s", (path) => {
    const dom = new JSDOM('<div class="movie-list"><article class="item"></article></div>', { url: `https://javdb.com${path}` });
    expect(new JavDbHostAdapter(dom.window.document, dom.window.location).detectRoute()).toBe("list");
});

it("keeps explicit detail routes ahead of incidental list markup", () => {
    const dom = new JSDOM('<div class="movie-list"></div>', { url: "https://javdb.com/v/test-id" });
    expect(new JavDbHostAdapter(dom.window.document, dom.window.location).detectRoute()).toBe("detail");
});

it("recognizes /users/collection_codes as owned-detail even when a movie-list exists", () => {
    const dom = new JSDOM('<div class="movie-list"></div>', { url: "https://javdb.com/users/collection_codes?movieId=1&carNum=FC2-123" });
    expect(new JavDbHostAdapter(dom.window.document, dom.window.location).detectRoute()).toBe("owned-detail");
});

it("normalizes JavDB host actor movies and uncollect mutations", async () => {
    const html = readFileSync(join(import.meta.dirname, "../fixtures/integrations/javdb/actor-movies.html"), "utf8");
    const hostAdapter = new JavDbHostAdapter();
    expect(hostAdapter.parseActorMovies(html, "https://javdb.com")).toEqual([{
        carNum: "ABC-123", title: "Sample title", coverUrl: "https://javdb.com/covers/a.jpg", url: "https://javdb.com/v/a", publishTime: "2026-08-24",
        score: 0, voteCount: 0, stateEligibility: {eligible:true,reason:null},
    }]);
    const request = vi.fn()
        .mockResolvedValueOnce({ data: html, finalUrl: "https://javdb.com/actors/a?t=d" })
        .mockResolvedValueOnce({ data: "removeClass", finalUrl: "https://javdb.com/actors/a/uncollect" });
    const adapter = createJavDbAdapter({ request }, () => "signature", hostAdapter);
    await expect(adapter.listActorMovies({ actorId: "a" }, { scope: "scope" })).resolves.toHaveLength(1);
    await expect(adapter.uncollectActor({ actorId: "a", csrfToken: "csrf" }, { scope: "scope" })).resolves.toEqual({ success: true });
    expect(request.mock.calls[0][0]).toMatchObject({ capability: "actor.movies", urlPolicy: { trustClass: "builtin-public", hosts: ["javdb.com"], expectedOrigin: "https://javdb.com" } });
    expect(request.mock.calls[1][0]).toMatchObject({ method: "POST", capability: "actor.uncollect", headers: { "Content-Type": "application/json", "x-csrf-token": "csrf" } });
});

it("normalizes JavDB host actor collections with absolute URLs", () => {
    const hostAdapter = new JavDbHostAdapter(), parsed = hostAdapter.parseActorCollection(`
        <div id="actors"><div class="actor-box"><a title="Actor, Alias" href="/actors/a"><img src="/avatars/a.jpg"><span class="info">無碼</span></a></div></div>
        <a class="pagination-next" href="?page=2"></a>
    `, "https://javdb.com/users/collection_actors");
    expect(parsed).toMatchObject({ state: "valid", isEmpty: false, nextUrl: "https://javdb.com/users/collection_actors?page=2", actors: [{
        starId: "a", name: "Actor", allName: ["Actor", "Alias"], avatar: "https://javdb.com/avatars/a.jpg", actressType: "uncensored",
    }] });
});

it("resolves actor movie pages and rejects a next link for a different actor or origin", async () => {
    const html = readFileSync(join(import.meta.dirname, "../fixtures/integrations/javdb/actor-movies-paginated.html"), "utf8");
    const host = new JavDbHostAdapter(), current = "https://javdb.com/actors/a?t=d&page=2";
    expect(host.parseActorMoviePage(html, current)).toMatchObject({ items: [{ carNum: "ABC-321" }], nextUrl: "https://javdb.com/actors/a?t=d&page=3" });
    for (const url of ["https://other.example/actors/a?page=3", "/actors/b?page=3", "?t=d&amp;page=2"]) {
        expect(() => host.parseActorMoviePage(html.replace("?t=d&amp;page=3", url), current)).toThrowError(expect.objectContaining({ code: "PARSE_ERROR" }));
    }
    const request = vi.fn(async () => ({ data: html, finalUrl: current }));
    const adapter = createJavDbAdapter({ request }, () => "signature", host);
    await expect(adapter.listActorMoviePage({}, { actorId: "a", page: 2 })).resolves.toMatchObject({ nextUrl: "https://javdb.com/actors/a?t=d&page=3" });
    expect(request.mock.lastCall[0].url).toBe(current);
    await expect(adapter.listActorMoviePage({ actorId: "a" }, { pageUrl: "?t=d&page=2" })).resolves.toMatchObject({ items: [{ carNum: "ABC-321" }] });
    expect(request.mock.lastCall[0].url).toBe(current);
    await expect(adapter.listActorMoviePage({ actorId: "a" }, { pageUrl: "https://javdb.com/actors/b?t=d&page=2" })).rejects.toMatchObject({ code: "INVALID_URL" });
    expect(request).toHaveBeenCalledTimes(2);
});

it("posts an explicit actor collection change and requires a valid web session", async () => {
    const request = vi.fn().mockResolvedValueOnce({ data: "addClass" })
        .mockResolvedValueOnce({ data: "<form></form>", finalUrl: "https://javdb.com/login" });
    const adapter = createJavDbAdapter({ request }, () => "signature");
    const ref = { actorId: "a", csrfToken: "token" };
    await expect(adapter.collectActor(ref, { scope: "scope" })).resolves.toEqual({ success: true });
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
        url: "https://javdb.com/actors/a/collect", method: "POST", capability: "actor.collect", headers: { "Content-Type": "application/json", "x-csrf-token": "token" },
    }), "scope");
    await expect(adapter.collectActor(ref)).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(adapter.collectActor({ ...ref, csrfToken: "" })).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    expect(request).toHaveBeenCalledTimes(2);
});

it("normalizes JavDB actor search results including empty search results", async () => {
    const hostAdapter = new JavDbHostAdapter();
    const empty = hostAdapter.parseActorSearch('<div class="empty-message">沒有找到相關演員</div>', "https://javdb.com/search?q=missing&f=actor");
    expect(empty).toMatchObject({ state: "valid", isEmpty: true, actors: [] });
    const request = vi.fn(async () => ({
        data: '<div id="actors"><div class="actor-box"><a title="Merged, Old" href="/actors/merged-1"><img src="/avatars/m1.jpg"><span class="info">有碼</span></a></div></div>',
        finalUrl: "https://javdb.com/search?q=Merged&f=actor"
    }));
    const adapter = createJavDbAdapter({ request }, () => "signature", hostAdapter);
    await expect(adapter.searchActors({ keyword: "Merged", baseUrl: "https://javdb.com" })).resolves.toMatchObject({
        state: "valid", isEmpty: false, actors: [{ starId: "merged-1", name: "Merged", allName: ["Merged", "Old"], avatar: "https://javdb.com/avatars/m1.jpg", actressType: "censored" }]
    });
    expect(request.mock.calls[0][0]).toMatchObject({ capability: "actor.search", url: "https://javdb.com/search?q=Merged&f=actor" });
});

it("normalizes JavDB login without caching credentials", async () => {
    const request = vi.fn(async options => ({ data: { success: 1, data: { token: "token" } }, finalUrl: options.url }));
    const adapter = createJavDbAdapter({ request }, () => "signature");
    await expect(adapter.login({ username: "user", password: "secret" }, { scope: "scope" })).resolves.toEqual({ success: true, token: "token", message: "" });
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: "POST", capability: "account.login", urlPolicy: { trustClass: "builtin-public", hosts: ["jdforrepam.com"] } }), "scope");
    const login = vi.fn(async () => ({ success: true, token: "token" }));
    const service = new AccountService({ list: () => [{ id: "javdb" }], getAdapter: () => ({ login }) });
    await expect(service.login("javdb", { username: "user", password: "secret" })).resolves.toMatchObject({ success: true });
});

it("normalizes JavDB review and related API contracts through HttpService", async () => {
    const request = vi.fn()
        .mockResolvedValueOnce({ data: { data: { reviews: [{ username: "A", content: "text", score: 4, created_at: "2026-01-01", likes_count: 2 }] } } })
        .mockResolvedValueOnce({ data: { data: { lists: [{ id: 7, name: "List", movies_count: 3, collections_count: 2, views_count: 9, created_at: "2026-01-02" }] } } });
    const adapter = createJavDbAdapter({ request }, () => "signature");
    await expect(adapter.listReviews({ movieId: "m1" })).resolves.toEqual([{ author: "A", content: "text", score: 4, createdAt: "2026-01-01", likes: 2 }]);
    await expect(adapter.listRelated({ movieId: "m1" })).resolves.toEqual([{ id: "7", name: "List", movieCount: 3, collectionCount: 2, viewCount: 9, createdAt: "2026-01-02" }]);
    expect(request.mock.calls[0][0]).toMatchObject({ providerId: "javdb", capability: "movie.reviews", urlPolicy: { trustClass: "builtin-public", hosts: ["jdforrepam.com"] } });
});

it("resolves an exact normalized movie reference through the JavDB search contract", async () => {
    const request = vi.fn(async () => ({ data: { data: { movies: [{ id: 9, number: "ABC-123" }, { id: 10, number: "ABC-124" }] } } }));
    const adapter = createJavDbAdapter({ request }, () => "signature");
    await expect(adapter.resolveMovie({ carNum: "abc-123" })).resolves.toEqual({ carNum: "ABC-123", movieId: "9", providerId: "javdb" });
});

it("normalizes JavDB detail and magnet contracts", async () => {
    const request = vi.fn()
        .mockResolvedValueOnce({ data: { data: { movie: { id: 9, number: "ABC-123", title: "Display Title", origin_title: "Original Title", cover_url: "https://old/rhe951l4q/cover.jpg", actors: [{ id: 2, name: "Actor", gender: 0 }], preview_images: [{ large_url: "https://old/rhe951l4q/a.jpg" }], watched_count: 8 } } } })
        .mockResolvedValueOnce({ data: { data: { magnets: [{ hash: "abc", name: "Magnet", hd: true, cnsub: false, size: 2048, files_count: 2 }] } } });
    const adapter = createJavDbAdapter({ request }, () => "signature");
    await expect(adapter.getDetail({ movieId: "9" })).resolves.toMatchObject({ movieId: "9", carNum: "ABC-123", title: "Display Title", originalTitle: "Original Title", coverUrl: "https://c0.jdbstatic.com/cover.jpg", imageUrls: ["https://c0.jdbstatic.com/a.jpg"] });
    await expect(adapter.listMagnets({ movieId: "9" })).resolves.toEqual([{ hash: "abc", title: "Magnet", hasHdTag: true, hasSubtitleTag: false, createdAt: null, seeders: 0, sizeMb: 2048, fileCount: 2, providerId: "javdb" }]);
});

it("normalizes JavDB ranking contracts", async () => {
    const request = vi.fn(async () => ({ data: { data: { movies: [{ id: 9, number: "ABC-123", origin_title: "Title", cover_url: "https://old/rhe951l4q/a.jpg", has_cnsub: true, magnets_count: 2 }] } } }));
    await expect(createJavDbAdapter({ request }, () => "signature").listRankings({ period: "weekly" })).resolves.toEqual([
        { movieId: "9", carNum: "ABC-123", title: "Title", coverUrl: "https://c0.jdbstatic.com/a.jpg", releaseDate: null, hasSubtitle: true, magnetCount: 2, newMagnets: false, providerId: "javdb" },
    ]);
    expect(request.mock.calls[0][0].url).toContain("period=weekly");
});

it("uses the current encrypted account token and keeps login failures out of detail cache", async () => {
    let token = "";
    const credential = { get: vi.fn(async key => { expect(key).toBe("jhs_appAuthorization"); return token; }) };
    const request = vi.fn(async options => ({ status: 200, finalUrl: options.url,
        data: options.headers.authorization ? { success: 1, data: { movie: { id: "fixture-id", number: "FC2-4995326", title: "Fixture" } } } : { success: 0, message: "請登錄帳號", data: null },
    }));
    const cache = new CacheService();
    const http = new HttpService({ request }, new ExternalUrlPolicy(), { cache });
    const adapter = createJavDbAdapter(createIntegrationRequestFacade(http, javdbManifest), () => "signature", null, credential);
    await expect(adapter.getDetail({ movieId: "fixture-id" })).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    token = "fixture-account-one";
    await expect(adapter.getDetail({ movieId: "fixture-id" })).resolves.toMatchObject({ carNum: "FC2-4995326" });
    await adapter.getDetail({ movieId: "fixture-id" });
    expect(request).toHaveBeenCalledTimes(2);
    token = "fixture-account-two";
    await adapter.getDetail({ movieId: "fixture-id" });
    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls[1][0].headers.authorization).toBe("Bearer fixture-account-one");
    expect(request.mock.calls[2][0].headers.authorization).toBe("Bearer fixture-account-two");
    token = "";
    await expect(adapter.getDetail({ movieId: "fixture-id" })).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    expect(request).toHaveBeenCalledTimes(4);
    expect(JSON.stringify([...cache.publicCache])).not.toContain("fixture-account-");
});

it("reports an expired saved login as authentication required without caching its response", async () => {
    const request = vi.fn(async () => ({ data: { success: 0, message: "請重新登入", data: null } }));
    const adapter = createJavDbAdapter({ request }, () => "signature", null, { get: async () => "expired-fixture-token" });
    await expect(adapter.getDetail({ movieId: "fixture-id" })).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    expect(request.mock.calls[0][0].headers.authorization).toBe("Bearer expired-fixture-token");
    expect(request.mock.calls[0][0].cacheAccept({ data: { success: 0, message: "請重新登入" } })).toBe(false);
});

it("resolves movie references via ordered search aliases when the primary code misses", async () => {
    const request = vi.fn(async (opts) => {
        if (opts.url.includes("q=118ABF-123")) return { data: { data: { movies: [] } } };
        if (opts.url.includes("q=ABF-123")) return { data: { data: { movies: [{ id: "m-abf", number: "ABF-123" }] } } };
        throw new Error(`unexpected url ${opts.url}`);
    });
    const adapter = createJavDbAdapter({ request }, () => "signature");
    await expect(adapter.resolveMovie({ carNum: "118ABF-123" })).resolves.toEqual({
        carNum: "ABF-123",
        movieId: "m-abf",
        providerId: "javdb",
    });
    expect(request).toHaveBeenCalledTimes(2);
});

it("parses #magnets-content with both magnet: and ed2k:// entries, tags, file counts, and falls back from failed API", async () => {
    const detailHtml = `
        <div id="navbar-menu-user"><a href="/login">登录</a></div>
        <div id="magnets-content" class="magnet-links">
            <div class="item odd">
                <div class="magnet-name">
                    <a href="magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567">
                        <span class="name">ABC-123 中文字幕高清</span>
                        <span class="tag">字幕</span>
                        <span class="tag">高清</span>
                    </a>
                    <div class="meta">4.20GB, 12个文件</div>
                </div>
                <div class="date"><span class="time">2026-10-05</span></div>
                <div class="buttons"><button class="copy-to-clipboard" data-clipboard-text="magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567">复制</button></div>
            </div>
            <div class="item">
                <div class="magnet-name">
                    <a href="ed2k://|file|ABC-123.mp4|2147483648|0123456789ABCDEF0123456789ABCDEF|/">
                        <span class="name">ABC-123.mp4</span>
                    </a>
                </div>
                <div class="date">2026-10-04</div>
            </div>
        </div>`;

    const parsed = parseJavDbWebMagnets(detailHtml, { baseOrigin: "https://javdb.com", detailUrl: "https://javdb.com/v/m1" });
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
        protocol: "magnet",
        magnet: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
        title: "ABC-123 中文字幕高清",
        size: "4.20GB",
        fileCount: 12,
        date: "2026-10-05",
        hasHdTag: true,
        hasSubtitleTag: true,
        seeders: null,
        source: "javdb",
    });
    expect(parsed[1]).toMatchObject({
        protocol: "ed2k",
        magnet: "ed2k://|file|ABC-123.mp4|2147483648|0123456789ABCDEF0123456789ABCDEF|/",
        sizeBytes: 2147483648,
        date: "2026-10-04",
        seeders: null,
        source: "javdb",
    });

    const searchHtml = `<div class="movie-list"><div class="item"><a class="box" href="/v/m99"><div class="video-title"><strong>ABC-123</strong> Title</div></a></div></div>`;
    const request = vi.fn(async (opts) => {
        if (opts.url.includes("jdforrepam.com")) {
            return { data: { success: 0, message: "請登錄帳號" } };
        }
        if (opts.url.includes("/search?q=ABC-123")) {
            return { status: 200, finalUrl: opts.url, data: searchHtml };
        }
        if (opts.url.includes("/v/m99")) {
            return { status: 200, finalUrl: opts.url, data: detailHtml };
        }
        throw new Error(`unexpected url ${opts.url}`);
    });
    const adapter = createJavDbAdapter({ request }, () => "signature");
    const items = await adapter.searchMagnets({ carNum: "ABC-123", baseUrl: "https://javdb521.com" }, { scope: "scope" });
    expect(items).toHaveLength(2);
    expect(request.mock.calls.some((c) => c[0].url === "https://javdb521.com/v/m99" && c[0].urlPolicy?.trustClass === "custom-public" && c[0].urlPolicy?.expectedOrigin === "https://javdb521.com")).toBe(true);
});

it("prefers JavDB API magnets when available without triggering web fallback", async () => {
    const request = vi.fn(async (opts) => {
        if (opts.url.includes("/api/v2/search")) return { data: { data: { movies: [{ id: "m1", number: "ABC-123" }] } } };
        if (opts.url.includes("/api/v1/movies/m1/magnets")) return { data: { data: { magnets: [{ hash: "0123456789abcdef0123456789abcdef01234567", name: "ABC-123 API", hd: true, cnsub: true, size: 1024, seeders: 25, files_count: 3, created_at: "2026-10-01" }] } } };
        throw new Error(`unexpected fallback ${opts.url}`);
    });
    const adapter = createJavDbAdapter({ request }, () => "signature");
    const items = await adapter.searchMagnets({ carNum: "ABC-123" });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
        magnet: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
        seeders: 25,
        fileCount: 3,
        hasHdTag: true,
        hasSubtitleTag: true,
        source: "javdb",
    });
    expect(request).toHaveBeenCalledTimes(2);
});

it("falls back to web magnets when JavDB API returns empty results and rethrows aborts without fallback", async () => {
    expect(parseJavDbWebMagnets('<div class="movie-panel-info">暫無磁力</div>')).toEqual([]);

    const emptyApiRequest = vi.fn(async (opts) => {
        if (opts.url.includes("/api/v2/search")) return { data: { data: { movies: [] } } };
        if (opts.url.includes("/search?q=118ABF-123")) return { status: 200, finalUrl: opts.url, data: '<div class="movie-list"></div>' };
        if (opts.url.includes("/search?q=ABF-123")) return { status: 200, finalUrl: opts.url, data: '<div class="movie-list"><div class="item"><a class="box" href="/v/m2"><div class="video-title"><strong>ABF-123</strong></div></a></div></div>' };
        if (opts.url.includes("/v/m2")) return { status: 200, finalUrl: opts.url, data: '<div id="magnets-content"><div class="item"><div class="magnet-name"><a href="magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567"><span class="name">ABF-123 WEB</span></a></div></div></div>' };
        throw new Error(`unexpected url ${opts.url}`);
    });
    const fallbackAdapter = createJavDbAdapter({ request: emptyApiRequest }, () => "signature");
    await expect(fallbackAdapter.searchMagnets({ carNum: "118ABF-123" })).resolves.toEqual([
        expect.objectContaining({ title: "ABF-123 WEB", source: "javdb" }),
    ]);

    const abortRequest = vi.fn(async () => { throw new DOMException("Aborted", "AbortError"); });
    const abortAdapter = createJavDbAdapter({ request: abortRequest }, () => "signature");
    await expect(abortAdapter.searchMagnets({ carNum: "ABC-123" })).rejects.toMatchObject({ name: "AbortError" });
    expect(abortRequest).toHaveBeenCalledTimes(1);
});
