// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { JhsError } from "../src/core/jhs-error.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { createObjectUrlPool } from "../src/core/object-url-pool.js";
import { CacheService } from "../src/services/cache-service.js";
import { DiagnosticsService } from "../src/services/diagnostics-service.js";
import { ExternalUrlPolicy } from "../src/services/external-url-policy.js";
import { HttpService } from "../src/services/http-service.js";
import {
    ONE115_PUBLIC_META_CACHE_KEY,
    ONE115_PUBLIC_META_MISS_TTL_MS,
    createOne115PublicMetaLoader,
} from "../src/features/one115-web/public-meta-loader.js";

afterEach(() => {
    vi.useRealTimers();
});

function createMemoryStorage(initial = {}) {
    const store = new Map(Object.entries(initial));
    return {
        store,
        getValue: vi.fn((key, fallback = null) => (store.has(key) ? store.get(key) : fallback)),
        setValue: vi.fn((key, value) => { store.set(key, value); }),
        removeValue: vi.fn((key) => { store.delete(key); }),
    };
}

function createDeferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function makePngBytes() {
    const buf = new Uint8Array(16);
    buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    return buf.buffer;
}

function createAbortError() {
    return new DOMException("The operation was aborted.", "AbortError");
}

describe("one115-web public-meta-loader pool, rate limit and cover fallback", () => {
    it("enforces default maxConcurrency=2 and minIntervalMs=400 across 5 requests with zero leftover timers", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-30T00:00:00.000Z"));

        let active = 0;
        let maxActive = 0;
        const startTimes = [];
        const pending = new Map();

        const loader = createOne115PublicMetaLoader({
            storage: createMemoryStorage(),
            sources: {
                javbus: vi.fn((code) => {
                    active += 1;
                    maxActive = Math.max(maxActive, active);
                    startTimes.push(Date.now());
                    const d = createDeferred();
                    pending.set(code, d);
                    return d.promise.finally(() => {
                        active -= 1;
                    });
                }),
            },
        });

        const base = Date.now();
        const p1 = loader.loadMetadata("AAA-001");
        const p2 = loader.loadMetadata("AAA-002");
        const p3 = loader.loadMetadata("AAA-003");
        const p4 = loader.loadMetadata("AAA-004");
        const p5 = loader.loadMetadata("AAA-005");

        // t=0: only first starts immediately due to 400ms minIntervalMs
        await Promise.resolve();
        expect(startTimes).toEqual([base]);

        // t=399: second still waiting
        await vi.advanceTimersByTimeAsync(399);
        expect(startTimes).toEqual([base]);

        // t=400: second starts; now 2 active (at maxConcurrency=2)
        await vi.advanceTimersByTimeAsync(1);
        expect(startTimes).toEqual([base, base + 400]);
        expect(active).toBe(2);

        // t=1000: still capped at 2 active, third must not start yet
        await vi.advanceTimersByTimeAsync(600);
        expect(startTimes).toHaveLength(2);
        expect(maxActive).toBe(2);

        // Finish AAA-001 -> third starts immediately (elapsed since t=400 is 600 >= 400)
        pending.get("AAA-001").resolve({ source: "javbus", code: "AAA-001", title: "T1" });
        await p1;
        await Promise.resolve();
        expect(startTimes).toEqual([base, base + 400, base + 1000]);

        // Finish AAA-002 immediately -> fourth must still wait 400ms after AAA-003
        pending.get("AAA-002").resolve({ source: "javbus", code: "AAA-002", title: "T2" });
        await p2;
        await vi.advanceTimersByTimeAsync(399);
        expect(startTimes).toHaveLength(3);
        await vi.advanceTimersByTimeAsync(1);
        expect(startTimes).toEqual([base, base + 400, base + 1000, base + 1400]);
        expect(maxActive).toBe(2);

        // Finish AAA-003 immediately -> fifth must wait 400ms after AAA-004
        pending.get("AAA-003").resolve({ source: "javbus", code: "AAA-003", title: "T3" });
        await p3;
        await vi.advanceTimersByTimeAsync(399);
        expect(startTimes).toHaveLength(4);
        await vi.advanceTimersByTimeAsync(1);
        expect(startTimes).toEqual([base, base + 400, base + 1000, base + 1400, base + 1800]);
        expect(maxActive).toBe(2);

        pending.get("AAA-004").resolve({ source: "javbus", code: "AAA-004", title: "T4" });
        pending.get("AAA-005").resolve({ source: "javbus", code: "AAA-005", title: "T5" });
        const results = await Promise.all([p4, p5]);
        expect(results.map((r) => r.status)).toEqual(["ok", "ok"]);
        for (let i = 1; i < startTimes.length; i += 1) {
            expect(startTimes[i] - startTimes[i - 1]).toBeGreaterThanOrEqual(400);
        }
        expect(maxActive).toBe(2);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("removes queued requests immediately on abort without blocking later items or leaving timers", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-30T00:00:00.000Z"));
        const pending = new Map();
        const started = [];
        const loader = createOne115PublicMetaLoader({
            storage: createMemoryStorage(),
            maxConcurrency: 1,
            minIntervalMs: 400,
            sources: {
                javbus: vi.fn((code) => {
                    started.push(code);
                    const d = createDeferred();
                    pending.set(code, d);
                    return d.promise;
                }),
            },
        });

        const acQueued = new AbortController();
        const p1 = loader.loadMetadata("Q-001");
        const p2 = loader.loadMetadata("Q-002", { scope: { signal: acQueued.signal } });
        const p3 = loader.loadMetadata("Q-003");

        acQueued.abort(createAbortError());
        await expect(p2).rejects.toMatchObject({ name: "AbortError" });

        pending.get("Q-001").resolve({ source: "javbus", code: "Q-001", title: "T1" });
        await p1;
        await vi.advanceTimersByTimeAsync(400);
        expect(started).toEqual(["Q-001", "Q-003"]);

        pending.get("Q-003").resolve({ source: "javbus", code: "Q-003", title: "T3" });
        expect((await p3).status).toBe("ok");
        expect(vi.getTimerCount()).toBe(0);

        // Aborting the sole waiting timer entry clears pending timer cleanly
        const timerPending = new Map();
        const timerLoader = createOne115PublicMetaLoader({
            storage: createMemoryStorage(),
            maxConcurrency: 2,
            minIntervalMs: 400,
            sources: {
                javbus: vi.fn((code) => {
                    const d = createDeferred();
                    timerPending.set(code, d);
                    return d.promise;
                }),
            },
        });
        const p4 = timerLoader.loadMetadata("Q-004");
        await Promise.resolve();
        const acOnly = new AbortController();
        const p5 = timerLoader.loadMetadata("Q-005", { scope: { signal: acOnly.signal } });
        expect(vi.getTimerCount()).toBe(1);
        acOnly.abort(createAbortError());
        await expect(p5).rejects.toMatchObject({ name: "AbortError" });
        expect(vi.getTimerCount()).toBe(0);
        timerPending.get("Q-004").resolve({ source: "javbus", code: "Q-004", title: "T4" });
        await p4;
    });

    it("deduplicates concurrent in-flight requests, isolates single-consumer abort, and clears inFlight when all consumers abort", async () => {
        const deferred = createDeferred();
        let receivedSignal = null;
        const javbus = vi.fn((code, opts) => {
            receivedSignal = opts?.scope?.signal ?? null;
            return deferred.promise;
        });

        const loader = createOne115PublicMetaLoader({
            storage: createMemoryStorage(),
            sources: { javbus },
            minIntervalMs: 0,
        });

        const ac1 = new AbortController();
        const ac2 = new AbortController();
        const p1 = loader.loadMetadata("DUP-001", { scope: { signal: ac1.signal } });
        const p2 = loader.loadMetadata("DUP-001", { scope: { signal: ac2.signal } });

        expect(javbus).toHaveBeenCalledTimes(1);

        // Aborting first consumer must reject only p1 and keep shared request alive for p2
        ac1.abort(createAbortError());
        await expect(p1).rejects.toMatchObject({ name: "AbortError" });
        expect(receivedSignal?.aborted).toBe(false);

        deferred.resolve({ source: "javbus", code: "DUP-001", title: "Shared Title" });
        const res2 = await p2;
        expect(res2).toEqual({
            source: "javbus",
            meta: { code: "DUP-001", title: "Shared Title" },
            status: "ok",
        });

        // Aborting ALL consumers cancels the shared operation and removes it from inFlight so retry starts fresh
        const deferred2 = createDeferred();
        let secondSignal = null;
        javbus.mockImplementationOnce((code, opts) => {
            secondSignal = opts?.scope?.signal ?? null;
            return deferred2.promise;
        });
        const ac3 = new AbortController();
        const ac4 = new AbortController();
        const p3 = loader.loadMetadata("DUP-002", { scope: { signal: ac3.signal } });
        const p4 = loader.loadMetadata("DUP-002", { scope: { signal: ac4.signal } });
        ac3.abort(createAbortError());
        await expect(p3).rejects.toMatchObject({ name: "AbortError" });
        expect(secondSignal?.aborted).toBe(false);

        ac4.abort(createAbortError());
        await expect(p4).rejects.toMatchObject({ name: "AbortError" });
        expect(secondSignal?.aborted).toBe(true);

        const deferred3 = createDeferred();
        javbus.mockImplementationOnce(() => deferred3.promise);
        const p5 = loader.loadMetadata("DUP-002");
        expect(javbus).toHaveBeenCalledTimes(3);
        deferred3.resolve({ source: "javbus", code: "DUP-002", title: "Retried Title" });
        expect(await p5).toEqual({
            source: "javbus",
            meta: { code: "DUP-002", title: "Retried Title" },
            status: "ok",
        });
        deferred2.reject(createAbortError());
    });

    it("does not write negative cache on transient/rate-limit errors and short-circuits on RATE_LIMITED or CIRCUIT_OPEN", async () => {
        const cases = [
            {
                name: "RATE_LIMITED",
                error: new JhsError("RATE_LIMITED", "HTTP 429", { source: "javbus", details: { domain: "www.javbus.com", remainingSeconds: 15 } }),
                expectedStatus: "rate_limited",
                shouldShortCircuit: true,
            },
            {
                name: "CIRCUIT_OPEN",
                error: new JhsError("CIRCUIT_OPEN", "open", { source: "javbus", details: { domain: "www.javbus.com", remainingSeconds: 15 } }),
                expectedStatus: "rate_limited",
                shouldShortCircuit: true,
            },
            {
                name: "TIMEOUT",
                error: new JhsError("TIMEOUT", "timeout", { source: "javbus" }),
                expectedStatus: "error",
                shouldShortCircuit: false,
            },
            {
                name: "NETWORK_ERROR",
                error: new JhsError("NETWORK_ERROR", "net down", { source: "javbus" }),
                expectedStatus: "error",
                shouldShortCircuit: false,
            },
            {
                name: "CF_BLOCKED",
                error: new JhsError("CF_BLOCKED", "challenge", { source: "javbus" }),
                expectedStatus: "error",
                shouldShortCircuit: false,
            },
        ];

        for (const item of cases) {
            const storage = createMemoryStorage();
            const javdb = vi.fn(async () => null);
            const fc2 = vi.fn(async () => null);
            const loader = createOne115PublicMetaLoader({
                storage,
                sources: {
                    javbus: vi.fn(async () => { throw item.error; }),
                    javdb,
                    fc2,
                },
                minIntervalMs: 0,
            });

            const res = await loader.loadMetadata("ERR-001");
            expect(res.source, item.name).toBe("none");
            expect(res.meta, item.name).toBeNull();
            expect(res.status, item.name).toBe(item.expectedStatus);
            expect(storage.setValue, item.name).not.toHaveBeenCalled();

            if (item.shouldShortCircuit) {
                expect(javdb, item.name).not.toHaveBeenCalled();
                expect(fc2, item.name).not.toHaveBeenCalled();
            } else {
                expect(javdb, item.name).toHaveBeenCalledTimes(1);
                expect(fc2, item.name).toHaveBeenCalledTimes(1);
            }
        }

        // Only when all queried sources finish normally returning null is miss cached for 5m
        const okStorage = createMemoryStorage();
        const okLoader = createOne115PublicMetaLoader({
            storage: okStorage,
            sources: {
                javbus: vi.fn(async () => null),
                javdb: vi.fn(async () => null),
            },
            minIntervalMs: 0,
        });
        const missRes = await okLoader.loadMetadata("REAL-MISS");
        expect(missRes).toEqual({ source: "none", meta: null, status: "not_found" });
        expect(okStorage.setValue).toHaveBeenCalledTimes(1);
        expect(okStorage.store.get(ONE115_PUBLIC_META_CACHE_KEY).entries["REAL-MISS"].miss).toBe(true);
    });

    it("notifies onRateLimited with remainingSeconds=15 or 0 and deduplicates within the same domain window", async () => {
        let nowMs = 1_000_000;
        const onRateLimited = vi.fn();
        const loader = createOne115PublicMetaLoader({
            storage: createMemoryStorage(),
            onRateLimited,
            now: () => nowMs,
            minIntervalMs: 0,
            sources: {
                javbus: vi.fn(async (code) => {
                    if (code === "ZERO-1" || code === "ZERO-2") {
                        throw new JhsError("RATE_LIMITED", "429", {
                            source: "javbus",
                            details: { domain: "jdforrepam.com", remainingSeconds: 0 },
                        });
                    }
                    throw new JhsError("RATE_LIMITED", "429", {
                        source: "javbus",
                        details: { domain: "www.javbus.com", remainingSeconds: 15 },
                    });
                }),
            },
        });

        await loader.loadMetadata("OPEN-1");
        await loader.loadMetadata("OPEN-2");
        expect(onRateLimited).toHaveBeenCalledTimes(1);
        expect(onRateLimited).toHaveBeenCalledWith({ domain: "www.javbus.com", remainingSeconds: 15 });

        // Still inside 15s window for www.javbus.com -> deduplicated
        nowMs += 14_000;
        await loader.loadMetadata("OPEN-3");
        expect(onRateLimited).toHaveBeenCalledTimes(1);

        // Different domain with remainingSeconds: 0 (unopened circuit) notifies once inside its window
        await loader.loadMetadata("ZERO-1");
        await loader.loadMetadata("ZERO-2");
        expect(onRateLimited).toHaveBeenCalledTimes(2);
        expect(onRateLimited).toHaveBeenLastCalledWith({ domain: "jdforrepam.com", remainingSeconds: 0 });

        // After www.javbus.com window expires, it notifies again
        nowMs += 2_000;
        await loader.loadMetadata("OPEN-4");
        expect(onRateLimited).toHaveBeenCalledTimes(3);
        expect(onRateLimited).toHaveBeenLastCalledWith({ domain: "www.javbus.com", remainingSeconds: 15 });
    });

    it("throttles cache-hit persistence until lastAccessAt is at least 1 hour old", async () => {
        let nowMs = 10_000_000;
        const storage = createMemoryStorage();
        const loader = createOne115PublicMetaLoader({
            storage,
            now: () => nowMs,
            sources: {
                javbus: vi.fn(async (code) => ({ source: "javbus", code, title: "Hit" })),
            },
        });

        // Initial write persists once
        await loader.loadMetadata("HIT-001");
        expect(storage.setValue).toHaveBeenCalledTimes(1);

        // Within 1h: cache hit must NOT call persistEntries/setValue
        nowMs += 59 * 60 * 1000;
        const res1 = await loader.loadMetadata("HIT-001");
        expect(res1).toMatchObject({ source: "cache", status: "ok", meta: { title: "Hit" } });
        expect(storage.setValue).toHaveBeenCalledTimes(1);

        // At >= 1h: cache hit persists updated lastAccessAt once
        nowMs += 60 * 1000;
        const res2 = await loader.loadMetadata("HIT-001");
        expect(res2).toMatchObject({ source: "cache", status: "ok", meta: { title: "Hit" } });
        expect(storage.setValue).toHaveBeenCalledTimes(2);
        expect(storage.store.get(ONE115_PUBLIC_META_CACHE_KEY).entries["HIT-001"].lastAccessAt).toBe(nowMs);
    });

    it("sends top-level JavBus Referer headers with trailing slash while preserving anonymous requestOptions and redacts error logs", async () => {
        const requests = [];
        const logger = { debug: vi.fn(), warn: vi.fn() };
        const http = {
            request: vi.fn(async (opts) => {
                requests.push(opts);
                if (opts.url.includes("fail-secret")) {
                    throw new JhsError("NETWORK_ERROR", "GET https://www.javbus.com/pics/fail-secret.jpg?token=abc123 failed", {
                        source: opts.providerId,
                        details: { status: 403, responseClass: "html" },
                    });
                }
                return { status: 200, finalUrl: opts.url, responseHeaders: "Content-Type: image/png", data: makePngBytes() };
            }),
        };
        let seq = 0;
        const urlPool = createObjectUrlPool({
            createObjectURL: () => `blob:https://115.com/test-${++seq}`,
            revokeObjectURL: () => {},
            onError: () => {},
        });
        const loader = createOne115PublicMetaLoader({ storage: createMemoryStorage(), http, urlPool, logger });

        const busUrl = await loader.resolveImageUrl("https://www.javbus.com/pics/cover/abc.jpg", { key: "bus" });
        expect(busUrl).toBe("blob:https://115.com/test-1");
        expect(requests[0].headers?.Referer).toBe("https://www.javbus.com/");
        expect(requests[0].requestOptions).toEqual({ anonymous: true });
        expect(requests[0].providerId).toBeTruthy();

        const otherUrl = await loader.resolveImageUrl("https://cdn.example.test/cover.png", { key: "other" });
        expect(otherUrl).toBe("blob:https://115.com/test-2");
        expect("headers" in requests[1]).toBe(false);
        expect(requests[1].requestOptions).toEqual({ anonymous: true });

        const failedUrl = await loader.resolveImageUrl("https://www.javbus.com/pics/fail-secret.jpg?token=abc123", { key: "fail" });
        expect(failedUrl).toBe("");
        expect(logger.debug).toHaveBeenCalledTimes(1);
        const loggedText = JSON.stringify(logger.debug.mock.calls[0]);
        expect(loggedText).toContain("403");
        expect(loggedText).toContain("html");
        expect(loggedText).toContain("providerId");
        expect(loggedText).not.toContain("token=abc123");
        expect(loggedText).not.toContain("?");
    });

    it("implements resolveCoverFallback with skipped, ok without overwriting primary meta, 30m hit cache, 5m miss cache and zero-cache rate-limited dedupe", async () => {
        let nowMs = 5_000_000;
        const storage = createMemoryStorage();
        const onRateLimited = vi.fn();
        const javdb = vi.fn(async (code) => {
            if (code === "FB-OK") {
                return { source: "javdb", code, title: "JavDB Title Must Not Overwrite", coverUrl: "https://c0.jdbstatic.com/covers/fb.jpg" };
            }
            if (code === "FB-MISS") return null;
            if (code === "FB-429") {
                throw new JhsError("RATE_LIMITED", "429", {
                    source: "javdb",
                    details: { domain: "javdb.com", remainingSeconds: 15 },
                });
            }
            return null;
        });

        const loader = createOne115PublicMetaLoader({
            storage,
            onRateLimited,
            now: () => nowMs,
            minIntervalMs: 0,
            sources: {
                javbus: vi.fn(async (code) => ({ source: "javbus", code, title: "Primary JavBus Title", actors: ["A1"] })),
                javdb,
            },
        });

        // skipped when currentSource is javdb
        expect(await loader.resolveCoverFallback("FB-OK", { currentSource: "javdb" })).toEqual({ ok: false, reason: "skipped" });
        expect(javdb).not.toHaveBeenCalled();

        // Populate primary metadata cache from javbus
        await loader.loadMetadata("FB-OK");
        const primaryBefore = loader.readPublicCacheSnapshot().entries["FB-OK"].meta;

        // ok + in-flight dedupe
        const [r1, r2] = await Promise.all([
            loader.resolveCoverFallback("FB-OK", { currentSource: "javbus" }),
            loader.resolveCoverFallback("fb-ok", { currentSource: "javbus" }),
        ]);
        expect(r1).toEqual({ ok: true, coverUrl: "https://c0.jdbstatic.com/covers/fb.jpg" });
        expect(r2).toEqual({ ok: true, coverUrl: "https://c0.jdbstatic.com/covers/fb.jpg" });
        expect(javdb).toHaveBeenCalledTimes(1);

        // Primary metadata must stay untouched
        expect(loader.readPublicCacheSnapshot().entries["FB-OK"].meta).toEqual(primaryBefore);

        // Hit cached in memory for 30m
        nowMs += 30 * 60 * 1000 - 1000;
        expect(await loader.resolveCoverFallback("FB-OK", { currentSource: "javbus" })).toEqual({
            ok: true,
            coverUrl: "https://c0.jdbstatic.com/covers/fb.jpg",
        });
        expect(javdb).toHaveBeenCalledTimes(1);

        // Expires after 30m
        nowMs += 2000;
        await loader.resolveCoverFallback("FB-OK", { currentSource: "javbus" });
        expect(javdb).toHaveBeenCalledTimes(2);

        // Not-found cached in memory for 5m
        expect(await loader.resolveCoverFallback("FB-MISS", { currentSource: "javbus" })).toEqual({ ok: false, reason: "not-found" });
        expect(javdb).toHaveBeenCalledTimes(3);
        nowMs += ONE115_PUBLIC_META_MISS_TTL_MS - 1000;
        expect(await loader.resolveCoverFallback("FB-MISS", { currentSource: "javbus" })).toEqual({ ok: false, reason: "not-found" });
        expect(javdb).toHaveBeenCalledTimes(3);
        nowMs += 2000;
        await loader.resolveCoverFallback("FB-MISS", { currentSource: "javbus" });
        expect(javdb).toHaveBeenCalledTimes(4);

        // Rate-limited returns rate-limited, does NOT cache, and deduplicates onRateLimited per domain window
        expect(await loader.resolveCoverFallback("FB-429", { currentSource: "javbus" })).toEqual({ ok: false, reason: "rate-limited" });
        expect(await loader.resolveCoverFallback("FB-429", { currentSource: "javbus" })).toEqual({ ok: false, reason: "rate-limited" });
        expect(javdb).toHaveBeenCalledTimes(6);
        expect(onRateLimited).toHaveBeenCalledTimes(1);
        expect(onRateLimited).toHaveBeenCalledWith({ domain: "javdb.com", remainingSeconds: 15 });

        // skipped when sources.javdb is unavailable
        const noJavdbLoader = createOne115PublicMetaLoader({ storage: createMemoryStorage(), sources: {} });
        expect(await noJavdbLoader.resolveCoverFallback("FB-OK", { currentSource: "javbus" })).toEqual({ ok: false, reason: "skipped" });

        // skipped when code is empty
        expect(await loader.resolveCoverFallback("  ", { currentSource: "javbus" })).toEqual({ ok: false, reason: "skipped" });
    });

    it("does not write negative cache when source returns forbidden fields and returns status=error", async () => {
        const storage = createMemoryStorage();
        const logger = { warn: vi.fn(), debug: vi.fn() };
        const loader = createOne115PublicMetaLoader({
            storage,
            logger,
            minIntervalMs: 0,
            sources: {
                javbus: vi.fn(async (code) => ({ source: "javbus", code, title: "Bad", fileId: "secret-fid" })),
                javdb: vi.fn(async () => null),
            },
        });

        const res = await loader.loadMetadata("FORB-001");
        expect(res).toEqual({ source: "none", meta: null, status: "error" });
        expect(storage.setValue).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    it("normalizes invalid remainingSeconds to 0 with 15s dedupe window, tolerates throwing callback, and does not hang with fixed now()", async () => {
        let nowMs = 2_000_000;
        const onRateLimited = vi.fn(() => { throw new Error("consumer callback boom"); });
        const values = [
            ["BAD-NEG", -5],
            ["BAD-NAN", NaN],
            ["BAD-STR", "abc"],
            ["BAD-INF", Infinity],
            ["BAD-ZERO", 0],
            ["BAD-UNDEF", undefined],
        ];
        const loader = createOne115PublicMetaLoader({
            storage: createMemoryStorage(),
            now: () => nowMs,
            onRateLimited,
            minIntervalMs: 0,
            sources: {
                javbus: vi.fn(async (code) => {
                    const [, val] = values.find(([k]) => k === code);
                    throw new JhsError("RATE_LIMITED", "429", {
                        source: "javbus",
                        details: { domain: code.toLowerCase(), remainingSeconds: val },
                    });
                }),
            },
        });

        for (const [code] of values) {
            const r1 = await loader.loadMetadata(code);
            const r2 = await loader.loadMetadata(code);
            expect(r1.status).toBe("rate_limited");
            expect(r2.status).toBe("rate_limited");
        }
        expect(onRateLimited).toHaveBeenCalledTimes(values.length);
        for (const [code] of values) {
            expect(onRateLimited).toHaveBeenCalledWith({ domain: code.toLowerCase(), remainingSeconds: 0 });
        }

        // Window expires cleanly at +15s instead of locking forever
        nowMs += 15_000;
        for (const [code] of values) {
            await loader.loadMetadata(code);
        }
        expect(onRateLimited).toHaveBeenCalledTimes(values.length * 2);

        // Fixed now() must not deadlock the request pool (pool uses Date.now + timers)
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-30T00:00:00.000Z"));
        const poolLoader = createOne115PublicMetaLoader({
            storage: createMemoryStorage(),
            now: () => 999_999,
            maxConcurrency: 2,
            minIntervalMs: 400,
            sources: {
                javbus: vi.fn(async (code) => ({ source: "javbus", code, title: code })),
            },
        });
        const batch = [
            poolLoader.loadMetadata("FIX-1"),
            poolLoader.loadMetadata("FIX-2"),
            poolLoader.loadMetadata("FIX-3"),
            poolLoader.loadMetadata("FIX-4"),
            poolLoader.loadMetadata("FIX-5"),
        ];
        await vi.advanceTimersByTimeAsync(2_000);
        const batchResults = await Promise.all(batch);
        expect(batchResults.every((r) => r.status === "ok")).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("applies JavBus Referer only to javbus.com and subdomains including http->https upgrades", async () => {
        const requests = [];
        const http = {
            request: vi.fn(async (opts) => {
                requests.push(opts);
                return { status: 200, finalUrl: opts.url, responseHeaders: "Content-Type: image/png", data: makePngBytes() };
            }),
        };
        let seq = 0;
        const urlPool = createObjectUrlPool({
            createObjectURL: () => `blob:https://115.com/host-${++seq}`,
            revokeObjectURL: () => {},
            onError: () => {},
        });
        const loader = createOne115PublicMetaLoader({ storage: createMemoryStorage(), http, urlPool });

        for (const url of [
            "https://javbus.com/pics/cover/1.jpg",
            "https://pics.javbus.com/cover/2.jpg",
            "http://www.javbus.com/pics/cover/3.jpg",
        ]) {
            expect(await loader.resolveImageUrl(url)).toMatch(/^blob:/);
        }
        for (const url of [
            "https://fakejavbus.com/cover/4.jpg",
            "https://www.javbus.com.evil.test/cover/5.jpg",
            "https://cdn.example.test/cover/6.jpg",
        ]) {
            expect(await loader.resolveImageUrl(url)).toMatch(/^blob:/);
        }

        for (const req of requests.slice(0, 3)) {
            expect(req.headers?.Referer).toBe("https://www.javbus.com/");
            expect(req.requestOptions).toEqual({ anonymous: true });
            expect(req.providerId).toBe("javbus-image");
        }
        for (const req of requests.slice(3)) {
            expect("headers" in req).toBe(false);
            expect(req.requestOptions).toEqual({ anonymous: true });
            expect(req.providerId).toBe("public-image");
        }
    });

    it("caps coverFallbackCache at 500 entries and never caches CIRCUIT_OPEN or non-rate-limit errors", async () => {
        const onRateLimited = vi.fn();
        const javdb = vi.fn(async (code) => {
            if (code === "CIRCUIT") {
                throw new JhsError("CIRCUIT_OPEN", "open", {
                    source: "javdb",
                    details: { domain: "javdb.com", remainingSeconds: 15 },
                });
            }
            if (code === "TIMEOUT") {
                throw new JhsError("TIMEOUT", "timeout", { source: "javdb" });
            }
            return { source: "javdb", code, coverUrl: `https://c0.jdbstatic.com/${code}.jpg` };
        });
        const loader = createOne115PublicMetaLoader({
            storage: createMemoryStorage(),
            onRateLimited,
            maxConcurrency: 10,
            minIntervalMs: 0,
            sources: { javdb },
        });

        expect(await loader.resolveCoverFallback("CIRCUIT", { currentSource: "javbus" })).toEqual({ ok: false, reason: "rate-limited" });
        expect(await loader.resolveCoverFallback("CIRCUIT", { currentSource: "javbus" })).toEqual({ ok: false, reason: "rate-limited" });
        expect(onRateLimited).toHaveBeenCalledTimes(1);
        expect(onRateLimited).toHaveBeenCalledWith({ domain: "javdb.com", remainingSeconds: 15 });

        expect(await loader.resolveCoverFallback("TIMEOUT", { currentSource: "javbus" })).toEqual({ ok: false, reason: "error" });
        expect(await loader.resolveCoverFallback("TIMEOUT", { currentSource: "javbus" })).toEqual({ ok: false, reason: "error" });
        expect(javdb).toHaveBeenCalledTimes(4);

        const beforeCap = javdb.mock.calls.length;
        for (let i = 0; i < 505; i += 1) {
            await loader.resolveCoverFallback(`CAP-${i}`, { currentSource: "javbus" });
        }
        expect(javdb.mock.calls.length - beforeCap).toBe(505);

        await loader.resolveCoverFallback("CAP-504", { currentSource: "javbus" });
        expect(javdb.mock.calls.length - beforeCap).toBe(505);

        await loader.resolveCoverFallback("CAP-0", { currentSource: "javbus" });
        expect(javdb.mock.calls.length - beforeCap).toBe(506);
    });

    it("does not cache forbidden-field responses in resolveCoverFallback, warns redactedly, and returns reason=error", async () => {
        const logger = { warn: vi.fn(), debug: vi.fn() };
        const javdb = vi.fn(async (code) => ({
            source: "javdb",
            code,
            coverUrl: "https://c0.jdbstatic.com/a.jpg?token=secret-query",
            fileId: "secret123",
        }));
        const loader = createOne115PublicMetaLoader({
            storage: createMemoryStorage(),
            logger,
            minIntervalMs: 0,
            sources: { javdb },
        });

        const r1 = await loader.resolveCoverFallback("FORB-FB", { currentSource: "javbus" });
        const r2 = await loader.resolveCoverFallback("FORB-FB", { currentSource: "javbus" });

        expect(r1).toEqual({ ok: false, reason: "error" });
        expect(r2).toEqual({ ok: false, reason: "error" });
        expect(javdb).toHaveBeenCalledTimes(2);
        expect(logger.warn).toHaveBeenCalledTimes(2);
        const loggedText = JSON.stringify(logger.warn.mock.calls);
        expect(loggedText).not.toContain("secret123");
        expect(loggedText).not.toContain("secret-query");
        expect(loggedText).not.toContain("?");
    });

    it("works with real HttpService cacheScope=public for loadMetadata and resolveCoverFallback without leaking consumers", async () => {
        const diagnostics = new DiagnosticsService();
        const cache = new CacheService({ diagnostics });
        const portRequest = vi.fn(async (opts) => {
            if (opts.url.includes("javbus.com")) {
                return {
                    status: 200,
                    finalUrl: opts.url,
                    responseHeaders: "Content-Type: application/json",
                    data: { title: "Public Bus Title" },
                };
            }
            return {
                status: 200,
                finalUrl: opts.url,
                responseHeaders: "Content-Type: application/json",
                data: { coverUrl: "https://c0.jdbstatic.com/covers/real-fb.jpg" },
            };
        });
        const http = new HttpService({ request: portRequest }, new ExternalUrlPolicy(), { diagnostics, cache });
        const requestPublic = (providerId, url, scope) => http.request({
            method: "GET",
            providerId,
            url,
            cacheScope: "public",
            ttlMs: 60_000,
            retryCount: 0,
            urlPolicy: { trustClass: "builtin-public", hosts: ["www.javbus.com", "javdb.com"] },
        }, scope);

        const storage = createMemoryStorage();
        const consumerScope = new LifecycleScope("test:public-meta");
        const loader = createOne115PublicMetaLoader({
            storage,
            minIntervalMs: 0,
            sources: {
                javbus: async (code, opts) => {
                    const res = await requestPublic("javbus", `https://www.javbus.com/${code}`, opts?.scope);
                    return { source: "javbus", code, title: res.data.title };
                },
                javdb: async (code, opts) => {
                    const res = await requestPublic("javdb", `https://javdb.com/v/${code}`, opts?.scope);
                    return { source: "javdb", code, coverUrl: res.data.coverUrl };
                },
            },
        });

        const metaResult = await loader.loadMetadata("REAL-001", { scope: consumerScope });
        expect(metaResult).toEqual({
            source: "javbus",
            meta: { code: "REAL-001", title: "Public Bus Title" },
            status: "ok",
        });

        const fallbackResult = await loader.resolveCoverFallback("REAL-001", { currentSource: "javbus", scope: consumerScope });
        expect(fallbackResult).toEqual({
            ok: true,
            coverUrl: "https://c0.jdbstatic.com/covers/real-fb.jpg",
        });
        expect(portRequest).toHaveBeenCalledTimes(2);
        expect(diagnostics.exportSnapshot()).toMatchObject({ requestConsumers: 0, underlyingRequests: 0 });
        consumerScope.dispose();
    });

    it("isolates single-consumer cancel and aborts real HttpService consumer when all consumers cancel", async () => {
        const diagnostics = new DiagnosticsService();
        const cache = new CacheService({ diagnostics });
        const pendingRequests = [];
        const portRequest = vi.fn((opts) => {
            const d = createDeferred();
            pendingRequests.push({ opts, deferred: d });
            return d.promise;
        });
        const http = new HttpService({ request: portRequest }, new ExternalUrlPolicy(), { diagnostics, cache });
        const requestPublic = (code, scope) => http.request({
            method: "GET",
            providerId: "javbus",
            url: `https://www.javbus.com/${code}`,
            cacheScope: "public",
            ttlMs: 60_000,
            retryCount: 0,
            urlPolicy: { trustClass: "builtin-public", hosts: ["www.javbus.com"] },
        }, scope);

        const observedScopes = [];
        const loader = createOne115PublicMetaLoader({
            storage: createMemoryStorage(),
            minIntervalMs: 0,
            sources: {
                javbus: async (code, opts) => {
                    observedScopes.push(opts?.scope);
                    const res = await requestPublic(code, opts?.scope);
                    return { source: "javbus", code, title: res.data.title };
                },
            },
        });

        // Partial abort keeps shared LifecycleScope and underlying HttpService request alive
        const scopeA = new LifecycleScope("test:consumer-a");
        const scopeB = new LifecycleScope("test:consumer-b");
        const pA = loader.loadMetadata("REAL-DUP-1", { scope: scopeA });
        const pB = loader.loadMetadata("REAL-DUP-1", { scope: scopeB });
        await vi.waitFor(() => expect(pendingRequests).toHaveLength(1));
        expect(observedScopes[0]).toBeInstanceOf(LifecycleScope);

        scopeA.dispose();
        await expect(pA).rejects.toMatchObject({ name: "AbortError" });
        expect(pendingRequests[0].opts.signal.aborted).toBe(false);
        expect(observedScopes[0].disposed).toBe(false);

        pendingRequests[0].deferred.resolve({
            status: 200,
            finalUrl: pendingRequests[0].opts.url,
            responseHeaders: "Content-Type: application/json",
            data: { title: "Survived Title" },
        });
        expect(await pB).toEqual({
            source: "javbus",
            meta: { code: "REAL-DUP-1", title: "Survived Title" },
            status: "ok",
        });
        expect(observedScopes[0].disposed).toBe(true);
        expect(diagnostics.exportSnapshot()).toMatchObject({ requestConsumers: 0, underlyingRequests: 0 });
        scopeB.dispose();

        // Cancelling all consumers immediately aborts underlying HttpService request via ownRequestConsumer
        const scopeC = new LifecycleScope("test:consumer-c");
        const scopeD = new LifecycleScope("test:consumer-d");
        const pC = loader.loadMetadata("REAL-DUP-2", { scope: scopeC });
        const pD = loader.loadMetadata("REAL-DUP-2", { scope: scopeD });
        await vi.waitFor(() => expect(pendingRequests).toHaveLength(2));

        scopeC.dispose();
        await expect(pC).rejects.toMatchObject({ name: "AbortError" });
        expect(pendingRequests[1].opts.signal.aborted).toBe(false);

        scopeD.dispose();
        await expect(pD).rejects.toMatchObject({ name: "AbortError" });
        expect(pendingRequests[1].opts.signal.aborted).toBe(true);
        expect(observedScopes[1].disposed).toBe(true);
        expect(diagnostics.exportSnapshot()).toMatchObject({ requestConsumers: 0 });

        pendingRequests[1].deferred.reject(createAbortError());
        await vi.waitFor(() => expect(diagnostics.exportSnapshot()).toMatchObject({ requestConsumers: 0, underlyingRequests: 0 }));

        // Subsequent retry runs cleanly without stale inFlight entry
        const pRetry = loader.loadMetadata("REAL-DUP-2");
        await vi.waitFor(() => expect(pendingRequests).toHaveLength(3));
        pendingRequests[2].deferred.resolve({
            status: 200,
            finalUrl: pendingRequests[2].opts.url,
            responseHeaders: "Content-Type: application/json",
            data: { title: "Fresh Retry Title" },
        });
        expect(await pRetry).toEqual({
            source: "javbus",
            meta: { code: "REAL-DUP-2", title: "Fresh Retry Title" },
            status: "ok",
        });
        expect(diagnostics.exportSnapshot()).toMatchObject({ requestConsumers: 0, underlyingRequests: 0 });
    });

    it("triggers onRateLimited and skips 5m negative cache on real HttpService 429 response", async () => {
        const diagnostics = new DiagnosticsService();
        const cache = new CacheService({ diagnostics });
        const onRateLimited = vi.fn();
        const portRequest = vi.fn(async (opts) => ({
            status: 429,
            finalUrl: opts.url,
            responseHeaders: "Content-Type: text/plain\r\nRetry-After: 15",
            data: "Too Many Requests",
        }));
        const http = new HttpService({ request: portRequest }, new ExternalUrlPolicy(), { diagnostics, cache });
        const storage = createMemoryStorage();
        const loader = createOne115PublicMetaLoader({
            storage,
            onRateLimited,
            minIntervalMs: 0,
            sources: {
                javbus: async (code, opts) => {
                    await http.request({
                        method: "GET",
                        providerId: "javbus",
                        url: `https://www.javbus.com/${code}`,
                        cacheScope: "public",
                        ttlMs: 60_000,
                        retryCount: 0,
                        urlPolicy: { trustClass: "builtin-public", hosts: ["www.javbus.com"] },
                    }, opts?.scope);
                    return null;
                },
                javdb: vi.fn(async () => null),
            },
        });

        const res = await loader.loadMetadata("REAL-429");
        expect(res).toEqual({ source: "none", meta: null, status: "rate_limited", reason: "RATE_LIMITED" });
        expect(onRateLimited).toHaveBeenCalledTimes(1);
        expect(onRateLimited).toHaveBeenCalledWith({ domain: "www.javbus.com", remainingSeconds: 15 });
        expect(storage.setValue).not.toHaveBeenCalled();
        expect(diagnostics.exportSnapshot()).toMatchObject({ requestConsumers: 0, underlyingRequests: 0 });
    });

    it("treats whitespace-padded CIRCUIT_OPEN and RATE_LIMITED codes as rate-limited in resolveCoverFallback", async () => {
        for (const [key, rawCode] of [
            ["PAD-CIRCUIT", "  CIRCUIT_OPEN  "],
            ["PAD-LIMIT", "  RATE_LIMITED  "],
            ["PAD-LIMIT-LOWER", "  rate_limited  "],
        ]) {
            const onRateLimited = vi.fn();
            const loader = createOne115PublicMetaLoader({
                storage: createMemoryStorage(),
                onRateLimited,
                minIntervalMs: 0,
                sources: {
                    javdb: vi.fn(async () => {
                        throw { code: rawCode };
                    }),
                },
            });

            const res = await loader.resolveCoverFallback(key, { currentSource: "javbus" });
            expect(res, key).toEqual({ ok: false, reason: "rate-limited" });
            expect(onRateLimited, key).toHaveBeenCalledTimes(1);
            expect(onRateLimited, key).toHaveBeenCalledWith({ domain: "javdb", remainingSeconds: 0 });
        }
    });

    it("normalizes whitespace-padded lowercase not_found and rate_limited codes in loadMetadata", async () => {
        const nfStorage = createMemoryStorage();
        const nfLoader = createOne115PublicMetaLoader({
            storage: nfStorage,
            minIntervalMs: 0,
            sources: {
                javbus: vi.fn(async () => {
                    throw { code: "  not_found  " };
                }),
            },
        });
        expect(await nfLoader.loadMetadata("NF-LOWER")).toEqual({
            source: "none",
            meta: null,
            status: "not_found",
        });
        expect(nfStorage.setValue).toHaveBeenCalledTimes(1);
        expect(nfStorage.store.get(ONE115_PUBLIC_META_CACHE_KEY).entries["NF-LOWER"]).toMatchObject({
            miss: true,
            source: "javbus",
            meta: null,
        });

        const rlStorage = createMemoryStorage();
        const onRateLimited = vi.fn();
        const rlLoader = createOne115PublicMetaLoader({
            storage: rlStorage,
            onRateLimited,
            minIntervalMs: 0,
            sources: {
                javbus: vi.fn(async () => {
                    throw { code: "  rate_limited  " };
                }),
            },
        });
        expect(await rlLoader.loadMetadata("RL-LOWER")).toEqual({
            source: "none",
            meta: null,
            status: "rate_limited",
            reason: "RATE_LIMITED",
        });
        expect(onRateLimited).toHaveBeenCalledTimes(1);
        expect(rlStorage.setValue).not.toHaveBeenCalled();
    });
});
