import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { CacheService } from "../src/services/cache-service.js";
import { DiagnosticsService } from "../src/services/diagnostics-service.js";
import { ExternalUrlPolicy } from "../src/services/external-url-policy.js";
import { canonicalizeUrl, createRequestKey, HttpService, isCloudflareChallenge, parseRetryAfterMs } from "../src/services/http-service.js";
import { SettingsService } from "../src/services/settings-service.js";
import { deferred } from "./helpers/deferred.js";

describe("HTTP, URL and settings contracts", () => {
    it("reuses legacy cache-key hashes for requests without a body or varying headers", async () => {
        const hash = value => createHash("sha256").update(value).digest("hex");
        const digest = vi.spyOn(crypto.subtle, "digest");
        const options = { url: "https://example.test/films", providerId: "fixture", cacheScope: "shared" };
        try {
            const key = await createRequestKey(options);
            expect(key).toMatchObject({ bodyHash: hash("null"), varyHeadersHash: hash("{}") });
            await expect(createRequestKey({ ...options, body: null, varyHeaders: [] })).resolves.toEqual(key);
            expect(digest).not.toHaveBeenCalled();
            await expect(createRequestKey({ ...options, body: { b: 2, a: 1 }, headers: { Accept: "text/html" }, varyHeaders: ["accept"] })).resolves.toMatchObject({
                bodyHash: hash('{"a":1,"b":2}'), varyHeadersHash: hash('{"accept":"text/html"}'),
            });
            expect(digest).toHaveBeenCalledTimes(2);
        } finally { digest.mockRestore(); }
    });

    it("clears transport circuits after reconnection and disregards late transport failures from the old connection", async () => {
        const delayed = deferred();
        const port = { request: vi.fn()
            .mockRejectedValueOnce(new Error("connection lost"))
            .mockResolvedValueOnce({ status: 503, data: "" })
            .mockResolvedValueOnce({ status: 403, data: "<title>Just a moment...</title>" })
            .mockReturnValueOnce(delayed.promise)
            .mockResolvedValue({ status: 200, data: "ok" }) };
        const http = new HttpService(port, new ExternalUrlPolicy());
        const request = subdomain => http.request({ url: `https://${subdomain}.example.test/`, retryCount: 0, circuitThreshold: 1,
            urlPolicy: { trustClass: "builtin-public", hosts: ["example.test"] } });

        await expect(request("dropped")).rejects.toMatchObject({ code: "NETWORK_ERROR" });
        await expect(request("server")).rejects.toMatchObject({ details: { status: 503 } });
        await expect(request("challenge")).rejects.toMatchObject({ code: "CF_BLOCKED" });
        const pending = expect(request("old")).rejects.toMatchObject({ code: "NETWORK_ERROR" });
        http.resetConnectionFailures();
        delayed.reject(new Error("old connection"));
        await pending;

        await expect(request("dropped")).resolves.toMatchObject({ status: 200 });
        await expect(request("old")).resolves.toMatchObject({ status: 200 });
        await expect(request("server")).rejects.toMatchObject({ code: "CIRCUIT_OPEN" });
        await expect(request("challenge")).rejects.toMatchObject({ code: "CIRCUIT_OPEN" });
        expect(port.request).toHaveBeenCalledTimes(6);
    });
    it("isolates authoritative account reads from advisory and mutation failures", async () => {
        const port = {request:vi.fn().mockResolvedValueOnce({status:500,data:{}}).mockResolvedValueOnce({status:500,data:{}}).mockImplementation(async options=>({status:200,data:{},finalUrl:options.url}))};
        const service = new HttpService(port,new ExternalUrlPolicy());
        const options = {providerId:"javdb",url:"https://javdb.com/users/simple_lists",retryCount:0,circuitThreshold:1,urlPolicy:{trustClass:"builtin-public",hosts:["javdb.com"]}};
        await expect(service.request(options)).rejects.toThrow();
        await expect(service.request({...options,method:"POST",circuitGroup:"account-mutation"})).rejects.toThrow();
        await expect(service.request({...options,circuitGroup:"account-read"})).resolves.toMatchObject({status:200});
        await expect(service.request(options)).rejects.toMatchObject({code:"CIRCUIT_OPEN"});
        await expect(service.request({...options,method:"POST",circuitGroup:"account-mutation"})).rejects.toMatchObject({code:"CIRCUIT_OPEN"});
        expect(port.request).toHaveBeenCalledTimes(3);
    });
    it("keeps explicit account mutations available when an advisory read opens the circuit", async () => {
        const port = { request: vi.fn(async options => ({ status: options.method === "POST" ? 200 : 500, data: {}, finalUrl: options.url, responseHeaders: "content-type: text/html" })) };
        const service = new HttpService(port, new ExternalUrlPolicy());
        const options = { providerId: "javdb", url: "https://jdforrepam.com/api/detail", retryCount: 0, circuitThreshold: 1, urlPolicy: { trustClass: "builtin-public", hosts: ["jdforrepam.com"] } };
        await expect(service.request(options)).rejects.toMatchObject({ details: { status: 500, transport: "gm-xhr", responseClass: "html" } });
        await expect(service.request(options)).rejects.toMatchObject({ code: "CIRCUIT_OPEN" });
        await expect(service.request({ ...options, method: "POST", circuitGroup: "account-mutation" })).resolves.toMatchObject({ status: 200 });
        expect(port.request).toHaveBeenCalledTimes(2);
    });
    it("passes the configured request deadline to native fetch without changing GM requests", async () => {
        const port = { request: vi.fn(async options => ({ status: 200, data: "ok", finalUrl: options.url })) };
        const service = new HttpService(port, new ExternalUrlPolicy());
        const options = { providerId: "host-page", url: "https://javdb.com/tags", cacheScope: "none", timeout: 9000,
            urlPolicy: { trustClass: "builtin-public", hosts: ["javdb.com"] } };
        await service.request({ ...options, transport: "native-fetch" });
        expect(port.request).toHaveBeenLastCalledWith(expect.objectContaining({ nativeTimeout: 9000 }));
        await service.request(options);
        expect(port.request).toHaveBeenLastCalledWith(expect.not.objectContaining({ nativeTimeout: expect.anything() }));
    });
    it("does not derive RequestKeys for mutation or no-cache requests", async () => {
        const digest = vi.spyOn(crypto.subtle, "digest"), port = { request: vi.fn(async options => ({ status: 200, data: {}, finalUrl: options.url })) };
        const service = new HttpService(port, new ExternalUrlPolicy());
        await service.request({ providerId: "account", method: "POST", url: "https://api.example.test/login?password=secret", responseType: "json", cacheScope: "none", urlPolicy: { trustClass: "builtin-public", hosts: ["example.test"] } });
        expect(digest).not.toHaveBeenCalled();
        digest.mockRestore();
    });
    it("canonicalizes RequestKey without retaining credential values", async () => {
        expect(canonicalizeUrl("https://api.example.test/a?z=2&a=1#secret")).toBe("https://api.example.test/a?a=1&z=2");
        const key = await createRequestKey({ providerId: "example", method: "GET", url: "https://api.example.test/a", headers: { Authorization: "Bearer secret" }, varyHeaders: ["Authorization"], cacheScope: "session", sessionScopeId: "account-a" });
        expect(JSON.stringify(key)).not.toContain("Bearer secret");
        expect(key.varyHeadersHash).toHaveLength(64);
    });

    it("deduplicates scoped GET consumers and aborts only after the last consumer", async () => {
        let resolveRequest;
        const request = vi.fn(() => new Promise((resolve) => { resolveRequest = resolve; }));
        const diagnostics = new DiagnosticsService();
        const service = new HttpService({ request }, new ExternalUrlPolicy(), { diagnostics, cache: new CacheService({ diagnostics }) });
        const firstScope = new LifecycleScope("first");
        const secondScope = new LifecycleScope("second");
        const options = { providerId: "example", url: "https://api.example.test/data", urlPolicy: { trustClass: "builtin-public", hosts: ["api.example.test"] }, cacheScope: "public", ttlMs: 1000 };
        const first = service.request(options, firstScope);
        const second = service.request(options, secondScope);
        await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
        firstScope.dispose();
        await expect(first).rejects.toMatchObject({ code: "ABORTED" });
        expect(request.mock.calls[0][0].signal.aborted).toBe(false);
        resolveRequest({ status: 200, data: { ok: true }, finalUrl: "https://api.example.test/data" });
        await expect(second).resolves.toMatchObject({ data: { ok: true } });
        expect(diagnostics.exportSnapshot()).toMatchObject({ requestConsumers: 0, underlyingRequests: 0 });
    });

    it("shares a fresh retry and keeps it alive when another retry consumer closes", async () => {
        let finish;
        const request = vi.fn(() => new Promise(resolve => { finish = resolve; }));
        const service = new HttpService({request}, new ExternalUrlPolicy(), {cache:new CacheService()});
        const options = {providerId:"example",url:"https://api.example.test/data",urlPolicy:{trustClass:"builtin-public",hosts:["example.test"]},cacheScope:"public",ttlMs:1000,refreshCache:true};
        const firstScope = new LifecycleScope("retry-first"), secondScope = new LifecycleScope("retry-second");
        const first = service.request(options, firstScope);
        await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
        const second = service.request(options, secondScope);
        await vi.waitFor(() => expect(service.inflight.values().next().value.consumers).toBe(2));
        firstScope.dispose();
        await expect(first).rejects.toMatchObject({code:"ABORTED"});
        expect(request.mock.calls[0][0].signal.aborted).toBe(false);
        finish({status:200,data:"fresh",finalUrl:options.url});
        await expect(second).resolves.toMatchObject({data:"fresh"});
        expect(request).toHaveBeenCalledOnce();
        secondScope.dispose();
    });

    it("starts a fresh shared request after the last consumer cancels and observes the old rejection", async () => {
        const late = deferred(), scope = new LifecycleScope("abandoned");
        const request = vi.fn().mockReturnValueOnce(late.promise).mockResolvedValue({ status: 200, data: "fresh" });
        const http = new HttpService({ request }, new ExternalUrlPolicy());
        const options = { providerId: "example", url: "https://api.example.test/data", urlPolicy: { trustClass: "builtin-public", hosts: ["example.test"] }, cacheScope: "public" };
        const cancelled = expect(http.request(options, scope)).rejects.toMatchObject({ code: "ABORTED" });
        await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
        scope.dispose();
        await cancelled;
        await expect(http.request(options)).resolves.toMatchObject({ data: "fresh" });
        late.reject(new Error("late transport failure"));
        await vi.waitFor(() => expect(http.getDomainStats()["api.example.test"]?.errors).toBe(1));
        expect(http.inflight.size).toBe(0);
        expect(request).toHaveBeenCalledTimes(2);
    });

    it("waits for an older cache write before refreshing without overwriting the new value", async () => {
        let finishWrite;
        const values = new Map();
        const storage = {get:async key=>values.get(key), set:vi.fn(async (key,value)=>{
            if (!values.size) await new Promise(resolve=>{finishWrite=resolve;});
            values.set(key,value);
        })};
        const request = vi.fn(async options=>({status:200,data:request.mock.calls.length,finalUrl:options.url}));
        const service = new HttpService({request}, new ExternalUrlPolicy(), {cache:new CacheService({storage})});
        const options = {providerId:"example",url:"https://api.example.test/data",urlPolicy:{trustClass:"builtin-public",hosts:["example.test"]},cacheScope:"public",ttlMs:1000};
        const old = service.request(options);
        await vi.waitFor(()=>expect(finishWrite).toBeTypeOf("function"));
        const fresh = service.request({...options,refreshCache:true});
        await vi.waitFor(()=>expect(service.inflight.values().next().value.consumers).toBe(2));
        finishWrite();
        expect((await old).data).toBe(1);
        expect((await fresh).data).toBe(2);
        expect((await service.request(options)).data).toBe(2);
        expect(request).toHaveBeenCalledTimes(2);
        expect([...values.values()][0].value.data).toBe(2);
    });

    it("does not refill public cache when an in-flight network response crosses clearPublic", async () => {
        let resolveRequest;
        const request = vi.fn(() => new Promise((resolve) => { resolveRequest = resolve; })), cache = new CacheService({ storage: {
            get: vi.fn(async () => undefined), set: vi.fn(async () => {}), remove: vi.fn(async () => {}), keys: vi.fn(async () => []),
        } });
        const service = new HttpService({ request }, new ExternalUrlPolicy(), { cache });
        const options = { providerId: "example", url: "https://api.example.test/data", urlPolicy: { trustClass: "builtin-public", hosts: ["api.example.test"] }, cacheScope: "public", ttlMs: 1000 };
        const pending = service.request(options);
        await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
        await cache.clearPublic();
        resolveRequest({ status: 200, data: { value: "stale" }, finalUrl: options.url });
        await expect(pending).resolves.toMatchObject({ data: { value: "stale" } });
        expect(cache.publicCache.size).toBe(0);
    });

    it("revalidates finalUrl for every trust class", async () => {
        const service = new HttpService({ request: async () => ({ status: 200, finalUrl: "https://evil.example/data" }) }, new ExternalUrlPolicy());
        await expect(service.request({ providerId: "example", url: "https://api.example.test/data", urlPolicy: { trustClass: "builtin-public", hosts: ["api.example.test"] }, cacheScope: "none" })).rejects.toMatchObject({ code: "INVALID_URL" });
    });

    it("cancels non-cached requests with their LifecycleScope", async () => {
        const request = vi.fn(options => new Promise((resolve, reject) => options.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true })));
        const service = new HttpService({ request }, new ExternalUrlPolicy()), scope = new LifecycleScope("settings:test-source");
        const pending = service.request({ providerId: "example", url: "https://api.example.test/data", urlPolicy: { trustClass: "builtin-public", hosts: ["api.example.test"] }, cacheScope: "none" }, scope);
        await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
        scope.dispose();
        await expect(pending).rejects.toMatchObject({ code: "ABORTED" });
        expect(request.mock.calls[0][0].signal.aborted).toBe(true);
    });

    it("normalizes authentication and rate-limit HTTP statuses", async () => {
        const policy = new ExternalUrlPolicy(), options = { providerId: "example", url: "https://api.example.test/data", urlPolicy: { trustClass: "builtin-public", hosts: ["api.example.test"] }, cacheScope: "none" };
        const unauthorized = new HttpService({ request: async () => ({ status: 401, finalUrl: options.url }) }, policy);
        await expect(unauthorized.request(options)).rejects.toMatchObject({ code: "AUTH_REQUIRED", retryable: false, details: { status: 401 } });
        const forbidden = new HttpService({ request: async () => ({ status: 403, finalUrl: options.url }) }, policy);
        await expect(forbidden.request(options)).rejects.toMatchObject({ code: "AUTH_REQUIRED", retryable: false, details: { status: 403 } });
        const limitedRequest = vi.fn(async () => ({ status: 429, finalUrl: options.url }));
        const limited = new HttpService({ request: limitedRequest }, policy);
        await expect(limited.request({ ...options, retryCount: 2, retryDelayMs: 0 })).rejects.toMatchObject({
            code: "RATE_LIMITED",
            retryable: false,
            details: { status: 429, retryAfterMs: 0, remainingSeconds: 15 },
        });
        expect(limitedRequest).toHaveBeenCalledTimes(1);
    });

    it("accepts declared WebDAV statuses and counts one breaker failure per logical request", async () => {
        const policy = new ExternalUrlPolicy(), options = { providerId: "webdav", url: "https://dav.example.test/JHS", urlPolicy: { trustClass: "builtin-public", hosts: ["dav.example.test"] }, cacheScope: "none", retryCount: 2, retryDelayMs: 0, circuitThreshold: 3 };
        const accepted = new HttpService({ request: async () => ({ status: 405, finalUrl: options.url }) }, policy);
        await expect(accepted.request({ ...options, acceptableStatuses: [405, 409] })).resolves.toMatchObject({ status: 405 });
        expect(accepted.getCircuitBreakerStatus()["dav.example.test"]).toMatchObject({ failCount: 0, state: "closed" });

        const request = vi.fn(async () => ({ status: 503, finalUrl: options.url }));
        const failed = new HttpService({ request }, policy);
        await expect(failed.request(options)).rejects.toMatchObject({ code: "NETWORK_ERROR" });
        expect(request).toHaveBeenCalledTimes(3);
        expect(failed.getCircuitBreakerStatus()["dav.example.test"]).toMatchObject({ failCount: 1, state: "closed" });

        const limitedRequest = vi.fn(async () => ({ status: 429, finalUrl: options.url }));
        const limited = new HttpService({ request: limitedRequest }, policy);
        await expect(limited.request({ ...options, retryCount: 0 })).rejects.toMatchObject({
            code: "RATE_LIMITED",
            retryable: false,
            details: { status: 429, retryAfterMs: 0, remainingSeconds: 15 },
        });
        expect(limited.getCircuitBreakerStatus()["dav.example.test"]).toMatchObject({
            state: "open",
            rateLimitStreak: 1,
            probing: false,
        });
        await expect(limited.request({ ...options, retryCount: 0 })).rejects.toMatchObject({
            code: "CIRCUIT_OPEN",
            details: { domain: "dav.example.test", remainingSeconds: 15 },
        });
        expect(limitedRequest).toHaveBeenCalledTimes(1);
    });

    it("parses Retry-After from raw CRLF headers, Headers, and objects with clamping", () => {
        const now = Date.UTC(2026, 11, 30, 0, 0, 0);
        expect(parseRetryAfterMs("fake-retry-after: 99\r\nRetry-After: 12\r\ncontent-type: text/plain", now)).toBe(12_000);
        expect(parseRetryAfterMs("x-retry-after: 99\nretry-after: 8\ncontent-type: text/plain", now)).toBe(8_000);
        expect(parseRetryAfterMs("x-retry-after: 99", now)).toBe(0);
        expect(parseRetryAfterMs("retry-after: 0", now)).toBe(0);
        expect(parseRetryAfterMs("Retry-After:   \r\ncontent-type: text/plain", now)).toBe(0);
        expect(parseRetryAfterMs("Retry-After: 999", now)).toBe(300_000);
        expect(parseRetryAfterMs(`Retry-After: ${new Date(now + 45_000).toUTCString()}`, now)).toBe(45_000);
        expect(parseRetryAfterMs(`Retry-After: ${new Date(now + 600_000).toUTCString()}`, now)).toBe(300_000);
        expect(parseRetryAfterMs(`Retry-After: ${new Date(now).toUTCString()}`, now)).toBe(0);
        expect(parseRetryAfterMs(`Retry-After: ${new Date(now - 5_000).toUTCString()}`, now)).toBe(0);
        expect(parseRetryAfterMs("Retry-After: -5", now)).toBe(0);
        expect(parseRetryAfterMs("Retry-After: 1.5", now)).toBe(0);
        expect(parseRetryAfterMs("Retry-After: 1e3", now)).toBe(0);
        expect(parseRetryAfterMs("Retry-After: +5", now)).toBe(0);
        expect(parseRetryAfterMs("Retry-After: 5s", now)).toBe(0);
        expect(parseRetryAfterMs("Retry-After: not-a-date", now)).toBe(0);
        expect(parseRetryAfterMs(new Headers({ "Retry-After": "25" }), now)).toBe(25_000);
        expect(parseRetryAfterMs({ "retry-after": "30" }, now)).toBe(30_000);
        expect(parseRetryAfterMs(null, now)).toBe(0);
    });

    it("escalates 429 cooldown across 15s, 30s, and 60s steps and resets after success", async () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date("2026-12-30T00:00:00.000Z"));
            const policy = new ExternalUrlPolicy();
            const request = vi.fn(async () => ({ status: 429, finalUrl: "https://api.example.test/data" }));
            const service = new HttpService({ request }, policy);
            const options = { providerId: "example", url: "https://api.example.test/data", cacheScope: "none", retryCount: 2, urlPolicy: { trustClass: "builtin-public", hosts: ["api.example.test"] } };

            await expect(service.request(options)).rejects.toMatchObject({ code: "RATE_LIMITED", details: { retryAfterMs: 0, remainingSeconds: 15 } });
            await expect(service.request(options)).rejects.toMatchObject({ code: "CIRCUIT_OPEN", details: { remainingSeconds: 15 } });
            expect(request).toHaveBeenCalledTimes(1);

            await vi.advanceTimersByTimeAsync(15_000);
            await expect(service.request(options)).rejects.toMatchObject({ code: "RATE_LIMITED", details: { remainingSeconds: 30 } });
            await expect(service.request(options)).rejects.toMatchObject({ code: "CIRCUIT_OPEN", details: { remainingSeconds: 30 } });

            await vi.advanceTimersByTimeAsync(30_000);
            await expect(service.request(options)).rejects.toMatchObject({ code: "RATE_LIMITED", details: { remainingSeconds: 60 } });
            await expect(service.request(options)).rejects.toMatchObject({ code: "CIRCUIT_OPEN", details: { remainingSeconds: 60 } });

            await vi.advanceTimersByTimeAsync(60_000);
            await expect(service.request(options)).rejects.toMatchObject({ code: "RATE_LIMITED", details: { remainingSeconds: 60 } });

            await vi.advanceTimersByTimeAsync(60_000);
            request.mockResolvedValueOnce({ status: 200, data: "ok", finalUrl: options.url });
            await expect(service.request(options)).resolves.toMatchObject({ status: 200 });
            expect(service.getCircuitBreakerStatus()["api.example.test"]).toMatchObject({ state: "closed", rateLimitStreak: 0 });

            await expect(service.request(options)).rejects.toMatchObject({ code: "RATE_LIMITED", details: { remainingSeconds: 15 } });
        } finally {
            vi.useRealTimers();
        }
    });

    it("applies Retry-After floor of 15s and cap of 300s without overwriting normal circuit cooldown", async () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date("2026-12-30T00:00:00.000Z"));
            const policy = new ExternalUrlPolicy();
            const request = vi.fn()
                .mockResolvedValueOnce({ status: 429, responseHeaders: "Retry-After: 5", finalUrl: "https://api.example.test/a" })
                .mockResolvedValueOnce({ status: 429, responseHeaders: "Retry-After: 600", finalUrl: "https://api.example.test/a" })
                .mockResolvedValueOnce({ status: 200, data: "ok", finalUrl: "https://api.example.test/a" })
                .mockResolvedValueOnce({ status: 503, finalUrl: "https://api.example.test/a" });
            const service = new HttpService({ request }, policy);
            const options = { providerId: "example", url: "https://api.example.test/a", cacheScope: "none", retryCount: 0, circuitThreshold: 1, circuitCooldownMs: 40_000, urlPolicy: { trustClass: "builtin-public", hosts: ["api.example.test"] } };

            await expect(service.request(options)).rejects.toMatchObject({ code: "RATE_LIMITED", details: { retryAfterMs: 5_000, remainingSeconds: 15 } });
            await vi.advanceTimersByTimeAsync(15_000);

            await expect(service.request(options)).rejects.toMatchObject({ code: "RATE_LIMITED", details: { retryAfterMs: 300_000, remainingSeconds: 300 } });
            await expect(service.request(options)).rejects.toMatchObject({ code: "CIRCUIT_OPEN", details: { remainingSeconds: 300 } });
            await vi.advanceTimersByTimeAsync(300_000);

            await expect(service.request(options)).resolves.toMatchObject({ status: 200 });
            await expect(service.request(options)).rejects.toMatchObject({ code: "NETWORK_ERROR" });
            await expect(service.request(options)).rejects.toMatchObject({ code: "CIRCUIT_OPEN", details: { remainingSeconds: 40 } });
        } finally {
            vi.useRealTimers();
        }
    });

    it("does not advance the fallback cooldown streak when a 429 response supplies Retry-After", async () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date("2026-12-30T00:00:00.000Z"));
            const policy = new ExternalUrlPolicy();
            const request = vi.fn()
                .mockResolvedValueOnce({ status: 429, responseHeaders: "Retry-After: 20", finalUrl: "https://api.example.test/streak" })
                .mockResolvedValue({ status: 429, finalUrl: "https://api.example.test/streak" });
            const service = new HttpService({ request }, policy);
            const options = { providerId: "example", url: "https://api.example.test/streak", cacheScope: "none", retryCount: 0, urlPolicy: { trustClass: "builtin-public", hosts: ["api.example.test"] } };

            await expect(service.request(options)).rejects.toMatchObject({
                code: "RATE_LIMITED",
                details: { retryAfterMs: 20_000, remainingSeconds: 20 },
            });
            expect(service.getCircuitBreakerStatus()["api.example.test"]).toMatchObject({ state: "open", rateLimitStreak: 0 });

            await vi.advanceTimersByTimeAsync(20_000);
            await expect(service.request(options)).rejects.toMatchObject({
                code: "RATE_LIMITED",
                details: { retryAfterMs: 0, remainingSeconds: 15 },
            });
            expect(service.getCircuitBreakerStatus()["api.example.test"]).toMatchObject({ state: "open", rateLimitStreak: 1 });

            await vi.advanceTimersByTimeAsync(15_000);
            await expect(service.request(options)).rejects.toMatchObject({
                code: "RATE_LIMITED",
                details: { retryAfterMs: 0, remainingSeconds: 30 },
            });
            expect(service.getCircuitBreakerStatus()["api.example.test"]).toMatchObject({ state: "open", rateLimitStreak: 2 });

            await vi.advanceTimersByTimeAsync(30_000);
            await expect(service.request(options)).rejects.toMatchObject({
                code: "RATE_LIMITED",
                details: { retryAfterMs: 0, remainingSeconds: 60 },
            });
            expect(service.getCircuitBreakerStatus()["api.example.test"]).toMatchObject({ state: "open", rateLimitStreak: 3 });
        } finally {
            vi.useRealTimers();
        }
    });

    it("gates default scraping domains by concurrency and min interval and aborts queued callers cleanly", async () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date("2026-12-30T00:00:00.000Z"));
            let active = 0;
            let peak = 0;
            /** @type {number[]} */
            const starts = [];
            /** @type {Array<(value: any) => void>} */
            const resolvers = [];
            const request = vi.fn((opts) => new Promise((resolve) => {
                active += 1;
                peak = Math.max(peak, active);
                starts.push(Date.now());
                resolvers.push((value) => { active -= 1; resolve({ ...value, finalUrl: opts.url }); });
            }));
            const service = new HttpService({ request }, new ExternalUrlPolicy());
            const options = (id) => ({
                providerId: "javdb",
                url: `https://javdb.com/v/${id}`,
                cacheScope: "none",
                retryCount: 0,
                urlPolicy: { trustClass: "builtin-public", hosts: ["javdb.com"] },
            });

            const p1 = service.request(options("1"));
            const p2 = service.request(options("2"));
            const abortScope = new LifecycleScope("queued-cancel");
            const p3 = service.request(options("3"), abortScope);
            const p4 = service.request(options("4"));

            await Promise.resolve();
            expect(request).toHaveBeenCalledTimes(1);
            abortScope.dispose();
            await expect(p3).rejects.toMatchObject({ code: "ABORTED" });

            await vi.advanceTimersByTimeAsync(499);
            expect(request).toHaveBeenCalledTimes(1);
            await vi.advanceTimersByTimeAsync(1);
            expect(request).toHaveBeenCalledTimes(2);
            expect(peak).toBe(2);

            await vi.advanceTimersByTimeAsync(1000);
            expect(request).toHaveBeenCalledTimes(2);

            resolvers[0]({ status: 200, data: "1" });
            await p1;
            await vi.advanceTimersByTimeAsync(0);
            expect(request).toHaveBeenCalledTimes(3);
            expect(starts.map((t) => t - starts[0])).toEqual([0, 500, 1500]);

            resolvers[1]({ status: 200, data: "2" });
            resolvers[2]({ status: 200, data: "4" });
            await Promise.all([p2, p4]);
            expect(peak).toBe(2);
            expect(vi.getTimerCount()).toBe(0);
        } finally {
            vi.useRealTimers();
        }
    });

    it("keeps POST requests at zero retries on HTTP 403 and 429 even when settings enable retries", async () => {
        const policy = new ExternalUrlPolicy();
        const request = vi.fn()
            .mockResolvedValueOnce({ status: 403, finalUrl: "https://api.example.test/write" })
            .mockResolvedValueOnce({ status: 429, finalUrl: "https://api.example.test/write" });
        const service = new HttpService({ request }, policy, { settings: { snapshot: () => ({ httpRetryCount: 4 }) } });
        const options = { providerId: "example", method: "POST", url: "https://api.example.test/write", cacheScope: "none", urlPolicy: { trustClass: "builtin-public", hosts: ["api.example.test"] } };
        await expect(service.request(options)).rejects.toMatchObject({ code: "AUTH_REQUIRED", retryable: false, details: { status: 403 } });
        await expect(service.request(options)).rejects.toMatchObject({ code: "RATE_LIMITED", retryable: false, details: { status: 429 } });
        expect(request).toHaveBeenCalledTimes(2);
    });

    it("gates jdforrepam.com and www.javbus.com with default limits and releases slots after errors", async () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date("2026-12-30T00:00:00.000Z"));
            for (const host of ["jdforrepam.com", "www.javbus.com"]) {
                /** @type {number[]} */
                const starts = [];
                /** @type {Array<{ resolve: (value: any) => void, reject: (error: any) => void }>} */
                const pending = [];
                const request = vi.fn(() => new Promise((resolve, reject) => {
                    starts.push(Date.now());
                    pending.push({ resolve, reject });
                }));
                const service = new HttpService({ request }, new ExternalUrlPolicy());
                const req = (id) => service.request({
                    providerId: "test",
                    url: `https://${host}/${id}`,
                    cacheScope: "none",
                    retryCount: 0,
                    urlPolicy: { trustClass: "builtin-public", hosts: [host] },
                });

                const p1 = req("1");
                const p2 = req("2");
                const p3 = req("3");
                await Promise.resolve();
                expect(request).toHaveBeenCalledTimes(1);

                await vi.advanceTimersByTimeAsync(500);
                expect(request).toHaveBeenCalledTimes(2);

                pending[0].resolve({ status: 500, finalUrl: `https://${host}/1` });
                pending[1].reject(new TypeError("network down"));
                await expect(p1).rejects.toMatchObject({ code: "NETWORK_ERROR" });
                await expect(p2).rejects.toMatchObject({ code: "NETWORK_ERROR" });

                await vi.advanceTimersByTimeAsync(500);
                expect(request).toHaveBeenCalledTimes(3);
                pending[2].resolve({ status: 200, data: "ok", finalUrl: `https://${host}/3` });
                await expect(p3).resolves.toMatchObject({ status: 200 });
                expect(starts.map((t) => t - starts[0])).toEqual([0, 500, 1000]);
                expect(service.domainGates.get(host)?.active).toBe(0);
                expect(vi.getTimerCount()).toBe(0);
            }
        } finally {
            vi.useRealTimers();
        }
    });

    it("blocks a queued same-domain request with CIRCUIT_OPEN when the active request hits HTTP 429", async () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date("2026-12-30T00:00:00.000Z"));
            /** @type {Array<(value: any) => void>} */
            const resolvers = [];
            const request = vi.fn((opts) => new Promise((resolve) => {
                resolvers.push((value) => resolve({ ...value, finalUrl: opts.url }));
            }));
            const service = new HttpService({ request }, new ExternalUrlPolicy());
            const options = (id) => ({
                providerId: "javdb",
                url: `https://javdb.com/v/${id}`,
                cacheScope: "none",
                retryCount: 0,
                urlPolicy: { trustClass: "builtin-public", hosts: ["javdb.com"] },
            });

            const p1 = service.request(options("1"));
            const p2 = service.request(options("2"));
            const p2Result = expect(p2).rejects.toMatchObject({ code: "CIRCUIT_OPEN", details: { domain: "javdb.com", remainingSeconds: 25 } });
            await Promise.resolve();
            expect(request).toHaveBeenCalledTimes(1);

            await vi.advanceTimersByTimeAsync(400);
            expect(request).toHaveBeenCalledTimes(1);
            resolvers[0]({ status: 429, responseHeaders: "Retry-After: 25" });
            await expect(p1).rejects.toMatchObject({ code: "RATE_LIMITED", retryable: false, details: { retryAfterMs: 25_000, remainingSeconds: 25 } });

            await vi.advanceTimersByTimeAsync(100);
            await p2Result;
            expect(request).toHaveBeenCalledTimes(1);
            expect(service.domainGates.get("javdb.com")?.active).toBe(0);
            expect(vi.getTimerCount()).toBe(0);
        } finally {
            vi.useRealTimers();
        }
    });

    it("supports custom domainLimits without delaying unrestricted domains", async () => {
        const request = vi.fn(async (opts) => ({ status: 200, data: "ok", finalUrl: opts.url }));
        const service = new HttpService({ request }, new ExternalUrlPolicy(), {
            domainLimits: { "javdb.com": null },
        });
        const results = await Promise.all([
            service.request({ providerId: "javdb", url: "https://javdb.com/v/a", cacheScope: "none", urlPolicy: { trustClass: "builtin-public", hosts: ["javdb.com"] } }),
            service.request({ providerId: "javdb", url: "https://javdb.com/v/b", cacheScope: "none", urlPolicy: { trustClass: "builtin-public", hosts: ["javdb.com"] } }),
            service.request({ providerId: "other", url: "https://api.example.test/c", cacheScope: "none", urlPolicy: { trustClass: "builtin-public", hosts: ["api.example.test"] } }),
        ]);
        expect(results).toHaveLength(3);
        expect(request).toHaveBeenCalledTimes(3);
    });

    it("retries transient failures and records domain health", async () => {
        const request = vi.fn()
            .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
            .mockResolvedValueOnce({ status: 200, data: "ok", finalUrl: "https://api.example.test/data" });
        const service = new HttpService({ request }, new ExternalUrlPolicy());
        await expect(service.request({ providerId: "example", url: "https://api.example.test/data", cacheScope: "none", retryCount: 1, retryDelayMs: 0, urlPolicy: { trustClass: "builtin-public", hosts: ["example.test"] } })).resolves.toMatchObject({ data: "ok" });
        expect(request).toHaveBeenCalledTimes(2);
        expect(service.getDomainStats()["api.example.test"]).toMatchObject({ count: 2, errors: 1 });
    });

    it("detects Cloudflare challenges and opens a domain circuit", async () => {
        const challenge = '<title>Just a moment...</title><form id="challenge-form"><script src="/cdn-cgi/challenge-platform/x"></script></form>';
        expect(isCloudflareChallenge(challenge, 503)).toBe(true);
        const request = vi.fn(async options => ({ status: 503, data: challenge, responseText: challenge, finalUrl: options.url }));
        const service = new HttpService({ request }, new ExternalUrlPolicy()), options = {
            providerId: "example", url: "https://api.example.test/data?token=secret", cacheScope: "none", retryCount: 0, circuitThreshold: 2,
            urlPolicy: { trustClass: "builtin-public", hosts: ["example.test"] },
        };
        await expect(service.request(options)).rejects.toMatchObject({ code: "CF_BLOCKED", details: { domain: "api.example.test", status: 503 } });
        await expect(service.request(options)).rejects.toMatchObject({ code: "CF_BLOCKED" });
        await expect(service.request(options)).rejects.toMatchObject({ code: "CIRCUIT_OPEN", details: { domain: "api.example.test" } });
        expect(request).toHaveBeenCalledTimes(2);
        expect(JSON.stringify(service.getCircuitBreakerStatus())).not.toContain("secret");
    });

    it("can constrain builtin requests and redirects to an exact origin", () => {
        const policy = new ExternalUrlPolicy(), contract = { trustClass: "builtin-public", hosts: ["example.test"], expectedOrigin: "https://example.test" };
        expect(policy.assertAllowed("https://example.test/page", contract).pathname).toBe("/page");
        expect(() => policy.assertAllowed("https://api.example.test/page", contract)).toThrow(/精确 origin/);
        expect(() => policy.assertFinalUrl("https://api.example.test/page", contract)).toThrow(/精确 origin/);
    });

    it("permits user-local only for an explicitly authorized exact origin", () => {
        const policy = new ExternalUrlPolicy({ localOrigins: ["http://192.168.1.10:5244"] });
        expect(policy.assertAllowed("http://192.168.1.10:5244/dav", { trustClass: "user-local", expectedOrigin: "http://192.168.1.10:5244" }).pathname).toBe("/dav");
        expect(() => policy.assertFinalUrl("http://192.168.1.10:8080/dav", { trustClass: "user-local", expectedOrigin: "http://192.168.1.10:5244" })).toThrow();
        expect(() => policy.assertAllowed("https://127.0.0.1/data", { trustClass: "custom-public" })).toThrow();
    });

    it("updates a settings snapshot only after persistence succeeds", async () => {
        const values = new Map([["setting", { theme: "light" }]]);
        const storage = { get: async (key) => values.get(key), set: vi.fn(async (key, value) => values.set(key, value)) };
        const settings = new SettingsService(storage, { validators: { theme: (value) => ["light", "dark"].includes(String(value)) } });
        await settings.load();
        await settings.set("theme", "dark");
        expect(settings.snapshot()).toEqual({ theme: "dark" });
        await expect(settings.set("theme", "invalid")).rejects.toThrow(/Invalid/);
    });

    it("serializes concurrent settings writes without dropping fields", async () => {
        const values = new Map([["setting", { existing: true }]]), storage = {
            get: vi.fn(async key => values.get(key)),
            set: vi.fn(async (key, value) => { await Promise.resolve(); values.set(key, value); }),
        };
        const settings = new SettingsService(storage);
        await settings.load();
        await Promise.all([settings.set("sortMethod", "date"), settings.set("theme", "dark")]);
        expect(settings.snapshot()).toEqual({ existing: true, sortMethod: "date", theme: "dark" });
        expect(values.get("setting")).toEqual(settings.snapshot());
    });

    it("replaces, patches and refreshes the single runtime settings snapshot", async () => {
        const values = new Map([["setting", { mobileMode: "auto", reviewCount: 20 }]]), afterPersist = vi.fn(), storage = {
            get: vi.fn(async key => values.get(key)),
            set: vi.fn(async (key, value) => values.set(key, value)),
        };
        const settings = new SettingsService(storage, { afterPersist });
        await settings.load();
        await settings.patch({ reviewCount: 50, themeMode: "dark" });
        expect(settings.snapshot()).toEqual({ mobileMode: "auto", reviewCount: 50, themeMode: "dark" });
        await settings.replace({ mobileMode: "off" });
        expect(settings.snapshot()).toEqual({ mobileMode: "off" });
        values.set("setting", { mobileMode: "on", legacyWrite: true });
        await settings.refresh();
        expect(settings.snapshot()).toEqual({ mobileMode: "on", legacyWrite: true });
        expect(afterPersist).toHaveBeenCalledTimes(2);
    });

    it("uses the bound HTTP service for network diagnostics through DiagnosticsService", () => {
        const http = {
            getCircuitBreakerStatus: vi.fn(() => ({ "api.example": { state: "open" } })),
            getDomainStats: vi.fn(() => ({ "api.example": { count: 2, errors: 1 } })),
            resetCircuitBreaker: vi.fn(), resetAllCircuitBreakers: vi.fn(), clearDomainStats: vi.fn(),
        };
        const diagnostics = new DiagnosticsService();
        diagnostics.setNetworkController(http);
        expect(diagnostics.getNetworkDiagnostics()).toEqual({
            circuitBreakers: { "api.example": { state: "open" } },
            domainStats: { "api.example": { count: 2, errors: 1 } },
        });
        diagnostics.resetCircuitBreaker("api.example");
        diagnostics.resetAllCircuitBreakers();
        diagnostics.clearDomainStats();
        expect(http.resetCircuitBreaker).toHaveBeenCalledWith("api.example");
        expect(http.resetAllCircuitBreakers).toHaveBeenCalledOnce();
        expect(http.clearDomainStats).toHaveBeenCalledOnce();
    });
});
