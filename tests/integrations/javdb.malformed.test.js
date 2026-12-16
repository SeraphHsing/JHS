// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createJavDbAdapter } from "../../src/integrations/javdb/manifest.js";
import { parseJavDbWebMagnets } from "../../src/integrations/javdb/web-magnets.js";
import { JavDbHostAdapter } from "../../src/platform/hosts/javdb-host-adapter.js";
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
