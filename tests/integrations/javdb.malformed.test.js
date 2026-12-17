// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createJavDbAdapter } from "../../src/integrations/javdb/manifest.js";
import { parseJavDbWebDetail } from "../../src/integrations/javdb/web-detail.js";
import { parseJavDbWebMagnets } from "../../src/integrations/javdb/web-magnets.js";
import { JavDbHostAdapter } from "../../src/platform/hosts/javdb-host-adapter.js";
import { createIntegrationRequestFacade } from "../../src/app/integration-registry.js";
import javdbManifest from "../../src/integrations/javdb/manifest.js";
import { HttpService } from "../../src/services/http-service.js";
import { CacheService } from "../../src/services/cache-service.js";
import { ExternalUrlPolicy } from "../../src/services/external-url-policy.js";

it("classifies malformed JavDB actor pages", () => {
    expect(new JavDbHostAdapter().parseActorCollection("<main></main>", "https://javdb.com").state).toBe("invalid");
});

it("rejects JavDB actor challenge pages and classifies challenge/invalid actor searches", () => {
    const hostAdapter = new JavDbHostAdapter();
    expect(() => hostAdapter.parseActorMovies("<title>Just a moment...</title>", "https://javdb.com")).toThrowError(expect.objectContaining({ code: "CF_BLOCKED", message: expect.stringContaining("Cloudflare") }));
    expect(hostAdapter.parseActorSearch("<title>Just a moment...</title>", "https://javdb.com").state).toBe("challenge");
    expect(hostAdapter.parseActorSearch("<main></main>", "https://javdb.com").state).toBe("invalid");
});

it("rejects malformed JavDB API contracts", async () => {
    const adapter = createJavDbAdapter({ request: async () => ({ data: { data: {} } }) }, () => "signature");
    await expect(adapter.listReviews({ movieId: "m1" })).rejects.toThrow(/invalid/);
    await expect(adapter.listRelated({ movieId: "m1" })).rejects.toThrow(/invalid/);
    await expect(adapter.getDetail({ movieId: "m1" })).rejects.toThrow(/invalid/);
    await expect(adapter.listMagnets({ movieId: "m1" })).rejects.toThrow(/invalid/);
    await expect(adapter.listRankings()).rejects.toThrow(/invalid/);
});

it("rejects malformed JavDB login responses", async () => {
    const adapter = createJavDbAdapter({ request: async () => ({ data: { success: 1, data: {} } }) }, () => "signature");
    await expect(adapter.login({ username: "user", password: "secret" })).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("identifies JavDB web fallback login wall, Cloudflare challenge, HTTP 451, and invalid markup", async () => {
    expect(() => parseJavDbWebMagnets("<title>Just a moment...</title>")).toThrowError(expect.objectContaining({ code: "CF_BLOCKED" }));
    expect(() => parseJavDbWebMagnets('<form action="/login"><input name="email"></form>')).toThrowError(expect.objectContaining({ code: "AUTH_REQUIRED", details: expect.objectContaining({ reason: "LOGIN_WALL" }) }));
    expect(() => parseJavDbWebMagnets("<h1>451 Unavailable For Legal Reasons</h1>", { status: 451 })).toThrowError(expect.objectContaining({ code: "CONTENT_REJECTED", details: expect.objectContaining({ status: 451, reason: "HTTP_451" }) }));
    expect(() => parseJavDbWebMagnets("<div>unrelated page</div>")).toThrowError(expect.objectContaining({ code: "INVALID_RESPONSE" }));

    const request = vi.fn(async (opts) => {
        if (opts.url.includes("jdforrepam.com")) return { data: { success: 0, message: "error" } };
        if (opts.url.includes("/v/m1")) return { status: 200, finalUrl: "https://javdb.com/login", data: '<form action="/login"></form>' };
        return { status: 451, finalUrl: opts.url, data: "451 Unavailable For Legal Reasons" };
    });
    const adapter = createJavDbAdapter({ request }, () => "signature");
    await expect(adapter.searchMagnets({ movieId: "m1", carNum: "ABC-123" })).rejects.toMatchObject({ code: "AUTH_REQUIRED", details: expect.objectContaining({ reason: "LOGIN_WALL" }) });
    await expect(adapter.searchMagnets({ carNum: "ABC-123" })).rejects.toMatchObject({ code: "CONTENT_REJECTED", details: expect.objectContaining({ status: 451, reason: "HTTP_451" }) });

    const cache = new CacheService();
    const http = new HttpService({
        request: vi.fn(async (opts) => ({ status: 451, finalUrl: opts.url, data: "451 Unavailable For Legal Reasons" })),
    }, new ExternalUrlPolicy(), { cache });
    const httpAdapter = createJavDbAdapter(http, () => "signature");
    await expect(httpAdapter.fetchWebMagnets({ movieId: "m1" })).rejects.toMatchObject({ code: "CONTENT_REJECTED", details: { status: 451, reason: "HTTP_451" } });
    expect(cache.publicCache.size).toBe(0);
});

it("rejects and never caches web detail fallback login wall, HTTP 451, Cloudflare, or malformed HTML", async () => {
    expect(() => parseJavDbWebDetail("<title>Just a moment...</title>", { movieId: "m1" })).toThrowError(expect.objectContaining({ code: "CF_BLOCKED" }));
    expect(() => parseJavDbWebDetail('<form action="/login"><input name="email"></form>', { movieId: "m1" })).toThrowError(expect.objectContaining({ code: "AUTH_REQUIRED", details: expect.objectContaining({ reason: "LOGIN_WALL" }) }));
    expect(() => parseJavDbWebDetail("<h1>451 Unavailable For Legal Reasons</h1>", { movieId: "m1", status: 451 })).toThrowError(expect.objectContaining({ code: "CONTENT_REJECTED", details: expect.objectContaining({ status: 451, reason: "HTTP_451" }) }));
    expect(() => parseJavDbWebDetail("<div>unrelated page</div>", { movieId: "m1" })).toThrowError(expect.objectContaining({ code: "INVALID_RESPONSE", message: expect.stringMatching(/invalid/i) }));
    expect(() => parseJavDbWebDetail('<div class="video-detail"></div>', { movieId: "m1" })).toThrowError(expect.objectContaining({ code: "INVALID_RESPONSE", message: expect.stringMatching(/invalid/i) }));
    expect(() => parseJavDbWebDetail('{"unexpected":true}', { movieId: "m1" })).toThrowError(expect.objectContaining({ code: "INVALID_RESPONSE", message: expect.stringMatching(/invalid/i) }));
    expect(() => parseJavDbWebDetail("", { movieId: "m1" })).toThrowError(expect.objectContaining({ code: "INVALID_RESPONSE", message: expect.stringMatching(/invalid/i) }));
    expect(() => parseJavDbWebDetail(null, { movieId: "m1" })).toThrowError(expect.objectContaining({ code: "INVALID_RESPONSE", message: expect.stringMatching(/invalid/i) }));

    let webPhase = "login";
    const cache = new CacheService();
    const request = vi.fn(async (opts) => {
        if (opts.url.includes("jdforrepam.com")) {
            return { status: 200, finalUrl: opts.url, data: { success: 0, action: "UpgradeRequired", message: "請更新 App", data: null } };
        }
        if (webPhase === "login") return { status: 200, finalUrl: "https://javdb.com/login", data: '<form action="/login"></form>' };
        if (webPhase === "451") return { status: 451, finalUrl: opts.url, data: "451 Unavailable For Legal Reasons" };
        if (webPhase === "cf") return { status: 403, finalUrl: opts.url, data: "<title>Just a moment...</title>" };
        if (webPhase === "malformed") return { status: 200, finalUrl: opts.url, data: '{"not":"html"}' };
        return {
            status: 200,
            finalUrl: opts.url,
            data: '<div class="video-detail"><h2 class="title"><strong class="current-title">Recovered Title</strong></h2><div class="movie-panel-info"><div class="panel-block"><strong>番號:</strong><span class="value">ABC-123</span></div></div></div>',
        };
    });
    const http = new HttpService({ request }, new ExternalUrlPolicy(), { cache });
    const adapter = createJavDbAdapter(createIntegrationRequestFacade(http, javdbManifest), () => "signature");

    await expect(adapter.getDetail({ movieId: "m1" })).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    expect(cache.publicCache.size).toBe(0);

    webPhase = "451";
    await expect(adapter.getDetail({ movieId: "m1" })).rejects.toMatchObject({ code: "CONTENT_REJECTED" });
    expect(cache.publicCache.size).toBe(0);

    webPhase = "cf";
    await expect(adapter.getDetail({ movieId: "m1" })).rejects.toMatchObject({ code: "CF_BLOCKED" });
    expect(cache.publicCache.size).toBe(0);

    webPhase = "malformed";
    await expect(adapter.listMagnets({ movieId: "m1" })).rejects.toMatchObject({ code: "INVALID_RESPONSE", message: expect.stringMatching(/invalid/i) });
    expect(cache.publicCache.size).toBe(0);

    // Must recover on next attempt since previous errors/malformed responses were never cached
    webPhase = "ok";
    await expect(adapter.getDetail({ movieId: "m1" })).resolves.toMatchObject({ movieId: "m1", carNum: "ABC-123", title: "Recovered Title" });
});
