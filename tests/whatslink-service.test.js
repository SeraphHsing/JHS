// @ts-check
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { createAppContext } from "../src/app/create-app-context.js";
import { SERVICE } from "../src/contracts/tokens.js";
import { createWhatsLinkError } from "../src/core/whatslink-protocol.js";
import whatslinkManifest from "../src/integrations/whatslink/manifest.js";
import {
    HIT_TTL_MS,
    MAX_CACHE_ENTRIES,
    UNINDEXED_TTL_MS,
    WhatsLinkService,
} from "../src/services/whatslink-service.js";

const fixtureDir = join(import.meta.dirname, "fixtures/integrations/whatslink");
const screenshotsOk = JSON.parse(readFileSync(join(fixtureDir, "screenshots-ok.json"), "utf8"));

const BBB_HEX = "dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c";
// RFC 4648 base32 encoding of dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c
const BBB_BASE32 = "3WBFL3G4PSSV7MF37AJSHWDQMLNR63I4";

/** @param {number} index */
function makeHexHash(index) {
    return index.toString(16).padStart(40, "0");
}

/** @param {Partial<import("../src/core/whatslink-protocol.js").WhatsLinkPreviewResult>} [overrides] */
function makePreviewResult(overrides = {}) {
    return {
        status: /** @type {"screenshots" | "meta-only" | "unindexed"} */ ("screenshots"),
        indexed: true,
        protocol: /** @type {"magnet" | "ed2k"} */ ("magnet"),
        cacheKey: `btih:${BBB_HEX}`,
        shortHash: BBB_HEX.slice(0, 8),
        type: "FOLDER",
        fileType: "folder",
        fileTypeLabel: "文件夹",
        name: "Big Buck Bunny",
        size: 276445467,
        count: 3,
        screenshots: [{ url: "https://whatslink.link/image/befdcf1bc84697c2e2e17cd0c1d29ad2", time: 0 }],
        ...overrides,
    };
}

function createClock(start = 1_000_000) {
    let current = start;
    return {
        now: () => current,
        advance(ms) {
            current += ms;
        },
    };
}

function createMockDiagnostics() {
    return {
        recordError: vi.fn(),
        resetCircuitBreaker: vi.fn(),
    };
}

describe("WhatsLinkService", () => {
    it("caches screenshots and meta-only results for 10 minutes and normalizes equivalent cache keys", async () => {
        const clock = createClock();
        const diagnostics = createMockDiagnostics();
        const fetchPreview = vi.fn(async () => makePreviewResult());
        const service = new WhatsLinkService({ fetchPreview, diagnostics, now: clock.now });

        const rawHex = `magnet:?xt=urn:btih:${BBB_HEX.toUpperCase()}&dn=Secret+Name&tr=udp://tracker.example:80`;
        const rawBase32 = `magnet:?xt=urn:btih:${BBB_BASE32}&dn=Other+Name`;

        const first = await service.preview(rawHex);
        expect(first.cached).toBe(false);
        expect(first.result.name).toBe("Big Buck Bunny");
        expect(fetchPreview).toHaveBeenCalledTimes(1);
        expect(fetchPreview.mock.calls[0][0]).toBe(`magnet:?xt=urn:btih:${BBB_HEX}`);
        expect(service.getCacheSize()).toBe(1);

        // Mutating caller result must not corrupt cached entry
        first.result.name = "MUTATED";
        first.result.screenshots[0].url = "https://mutated.example/img.jpg";

        clock.advance(HIT_TTL_MS - 1);
        const second = await service.preview(rawBase32);
        expect(second.cached).toBe(true);
        expect(second.result.name).toBe("Big Buck Bunny");
        expect(second.result.screenshots[0].url).toBe("https://whatslink.link/image/befdcf1bc84697c2e2e17cd0c1d29ad2");
        expect(fetchPreview).toHaveBeenCalledTimes(1);

        // Expire exactly at HIT_TTL_MS
        clock.advance(1);
        const third = await service.preview(rawHex);
        expect(third.cached).toBe(false);
        expect(fetchPreview).toHaveBeenCalledTimes(2);

        // Verify meta-only uses the same 10-minute TTL
        const ed2kHash = "0123456789abcdef0123456789abcdef";
        const ed2kLink = `ed2k://|file|video.mp4|1024|${ed2kHash}|/`;
        fetchPreview.mockResolvedValueOnce(makePreviewResult({
            status: "meta-only",
            protocol: "ed2k",
            cacheKey: `ed2k:${ed2kHash}`,
            shortHash: ed2kHash.slice(0, 8),
            type: "FILE",
            fileType: "video",
            fileTypeLabel: "视频",
            name: "video.mp4",
            size: 1024,
            count: 1,
            screenshots: [],
        }));
        const metaFirst = await service.preview(ed2kLink);
        expect(metaFirst.cached).toBe(false);
        clock.advance(HIT_TTL_MS - 1);
        const metaHit = await service.preview(ed2kLink);
        expect(metaHit.cached).toBe(true);
        expect(fetchPreview).toHaveBeenCalledTimes(3);
        clock.advance(1);
        fetchPreview.mockResolvedValueOnce(makePreviewResult({ status: "meta-only", protocol: "ed2k", screenshots: [] }));
        const metaExpired = await service.preview(ed2kLink);
        expect(metaExpired.cached).toBe(false);
        expect(fetchPreview).toHaveBeenCalledTimes(4);
    });

    it("caches unindexed results for 60 seconds and refetches after expiration", async () => {
        const clock = createClock();
        const fetchPreview = vi.fn(async () => makePreviewResult({
            status: "unindexed",
            indexed: false,
            type: "UNKNOWN",
            fileType: "",
            fileTypeLabel: "未知类型",
            name: "",
            size: 0,
            count: 0,
            screenshots: [],
        }));
        const service = new WhatsLinkService({ fetchPreview, now: clock.now });
        const link = `magnet:?xt=urn:btih:${makeHexHash(99)}`;

        const first = await service.preview(link);
        expect(first.cached).toBe(false);
        expect(first.result.status).toBe("unindexed");

        clock.advance(UNINDEXED_TTL_MS - 1);
        const hit = await service.preview(link);
        expect(hit.cached).toBe(true);
        expect(fetchPreview).toHaveBeenCalledTimes(1);

        clock.advance(1);
        const expired = await service.preview(link);
        expect(expired.cached).toBe(false);
        expect(fetchPreview).toHaveBeenCalledTimes(2);
    });

    it("evicts least-recently-used entries beyond 200 and refreshes order on hit", async () => {
        expect(MAX_CACHE_ENTRIES).toBe(200);
        const clock = createClock();
        const fetchPreview = vi.fn(async (link) => {
            const hash = String(link).slice(-40);
            return makePreviewResult({ cacheKey: `btih:${hash}`, shortHash: hash.slice(0, 8), name: hash });
        });
        const service = new WhatsLinkService({ fetchPreview, now: clock.now });

        for (let i = 1; i <= MAX_CACHE_ENTRIES; i += 1) {
            await service.preview(`magnet:?xt=urn:btih:${makeHexHash(i)}`);
        }
        expect(service.getCacheSize()).toBe(200);

        // Touch entry #1 so entry #2 becomes the LRU entry
        const touched = await service.preview(`magnet:?xt=urn:btih:${makeHexHash(1)}`);
        expect(touched.cached).toBe(true);
        expect(fetchPreview).toHaveBeenCalledTimes(200);

        // Inserting entry #201 must evict entry #2, keeping entry #1
        await service.preview(`magnet:?xt=urn:btih:${makeHexHash(201)}`);
        expect(service.getCacheSize()).toBe(200);
        expect(fetchPreview).toHaveBeenCalledTimes(201);

        const stillCached = await service.preview(`magnet:?xt=urn:btih:${makeHexHash(1)}`);
        expect(stillCached.cached).toBe(true);
        expect(fetchPreview).toHaveBeenCalledTimes(201);

        const evictedRefetch = await service.preview(`magnet:?xt=urn:btih:${makeHexHash(2)}`);
        expect(evictedRefetch.cached).toBe(false);
        expect(fetchPreview).toHaveBeenCalledTimes(202);

        service.clearCache();
        expect(service.getCacheSize()).toBe(0);
    });

    it("never caches any error, rejects invalid links and pre-aborted signals without hitting upstream", async () => {
        const diagnostics = createMockDiagnostics();
        const fetchPreview = vi.fn();
        const service = new WhatsLinkService({ fetchPreview, diagnostics });

        // Invalid link (including ED2K smuggling) never requests upstream or caches
        await expect(service.preview("https://example.com/not-magnet")).rejects.toMatchObject({
            code: "INVALID_LINK",
            retryable: false,
        });
        await expect(
            service.preview("ed2k://|file|a%7C9%7C0123456789abcdef0123456789abcdef|1024|ffffffffffffffffffffffffffffffff|/")
        ).rejects.toMatchObject({ code: "INVALID_LINK", retryable: false });
        expect(fetchPreview).not.toHaveBeenCalled();
        expect(service.getCacheSize()).toBe(0);

        // Pre-aborted signal never requests upstream, records diagnostics, or caches
        const abortedController = new AbortController();
        abortedController.abort();
        await expect(service.preview(`magnet:?xt=urn:btih:${BBB_HEX}`, { signal: abortedController.signal }))
            .rejects.toMatchObject({ code: "ABORTED", retryable: false });
        expect(fetchPreview).not.toHaveBeenCalled();
        expect(diagnostics.recordError).not.toHaveBeenCalled();

        // Pre-disposed scope never requests upstream, records diagnostics, or caches
        await expect(service.preview(`magnet:?xt=urn:btih:${BBB_HEX}`, { scope: { disposed: true } }))
            .rejects.toMatchObject({ code: "ABORTED", retryable: false });
        expect(fetchPreview).not.toHaveBeenCalled();
        expect(diagnostics.recordError).not.toHaveBeenCalled();

        const errorCases = [
            { raw: { details: { status: 502 }, code: "NETWORK_ERROR" }, expectedCode: "SERVER_ERROR", expectedStatus: 502 },
            { raw: { details: { status: 429 }, code: "RATE_LIMITED" }, expectedCode: "RATE_LIMITED", expectedStatus: 429 },
            { raw: { code: "CIRCUIT_OPEN", details: { remainingSeconds: 42 } }, expectedCode: "CIRCUIT_OPEN", expectedStatus: undefined },
            { raw: { code: "TIMEOUT" }, expectedCode: "TIMEOUT", expectedStatus: undefined },
            { raw: new Error("offline socket hang up"), expectedCode: "NETWORK_ERROR", expectedStatus: undefined },
            { raw: createWhatsLinkError("INVALID_LINK", "bad", { retryable: false }), expectedCode: "INVALID_LINK", expectedStatus: undefined },
            { raw: createWhatsLinkError("ABORTED", "cancelled", { retryable: false }), expectedCode: "ABORTED", expectedStatus: undefined },
        ];

        for (const [idx, testCase] of errorCases.entries()) {
            const link = `magnet:?xt=urn:btih:${makeHexHash(500 + idx)}`;
            fetchPreview.mockRejectedValueOnce(testCase.raw);
            await expect(service.preview(link)).rejects.toMatchObject({ code: testCase.expectedCode });
            expect(service.getCacheSize()).toBe(0);

            // Second attempt must hit upstream again (zero negative error cache)
            fetchPreview.mockResolvedValueOnce(makePreviewResult({ cacheKey: `btih:${makeHexHash(500 + idx)}` }));
            const recovered = await service.preview(link);
            expect(recovered.cached).toBe(false);
            service.clearCache();
        }
    });

    it("bypasses cache on forceRefresh and resets whatslink.info circuit breaker before fetching", async () => {
        const callOrder = [];
        const diagnostics = {
            recordError: vi.fn(),
            resetCircuitBreaker: vi.fn((domain) => {
                callOrder.push(`reset:${domain}`);
            }),
        };
        const fetchPreview = vi.fn(async () => {
            callOrder.push("fetch");
            return makePreviewResult();
        });
        const service = new WhatsLinkService({ fetchPreview, diagnostics });
        const link = `magnet:?xt=urn:btih:${BBB_HEX}`;

        await service.preview(link);
        expect(diagnostics.resetCircuitBreaker).not.toHaveBeenCalled();

        callOrder.length = 0;
        const refreshed = await service.preview(link, { forceRefresh: true });
        expect(refreshed.cached).toBe(false);
        expect(diagnostics.resetCircuitBreaker).toHaveBeenCalledTimes(1);
        expect(diagnostics.resetCircuitBreaker).toHaveBeenCalledWith("whatslink.info");
        expect(callOrder).toEqual(["reset:whatslink.info", "fetch"]);
    });

    it("forwards signal and scope and records only redacted minimal diagnostics on non-ABORTED errors", async () => {
        const diagnostics = createMockDiagnostics();
        const fetchPreview = vi.fn(async () => {
            const err = Object.assign(
                new Error("Request failed https://whatslink.info/api/v1/link?url=magnet%3A%3Fxt%3Durn%3Abtih%3Asecret&dn=PrivateFile.mp4&tr=udp://tracker.local"),
                { code: "NETWORK_ERROR", details: { status: 503 } },
            );
            throw err;
        });
        const service = new WhatsLinkService({ fetchPreview, diagnostics });
        const controller = new AbortController();
        const scope = { disposed: false, signal: controller.signal, assertActive: vi.fn() };
        const rawLink = `magnet:?xt=urn:btih:${BBB_HEX}&dn=TopSecretMovieName.mkv&tr=http://private-tracker.example/announce`;

        await expect(service.preview(rawLink, { signal: controller.signal, scope }))
            .rejects.toMatchObject({ code: "SERVER_ERROR", status: 503 });

        expect(fetchPreview).toHaveBeenCalledWith(`magnet:?xt=urn:btih:${BBB_HEX}`, { signal: controller.signal, scope });
        expect(diagnostics.recordError).toHaveBeenCalledTimes(1);

        const logged = diagnostics.recordError.mock.calls[0][0];
        expect(logged).toEqual({
            source: "whatslink-service",
            code: "SERVER_ERROR",
            status: 503,
            reason: "http_5xx",
            keyPrefix: BBB_HEX.slice(0, 8),
        });
        const serialized = JSON.stringify(logged);
        expect(serialized).not.toContain(BBB_HEX);
        expect(serialized).not.toContain("magnet:");
        expect(serialized).not.toContain("dn=");
        expect(serialized).not.toContain("tr=");
        expect(serialized).not.toContain("?url=");
        expect(serialized).not.toContain("TopSecretMovieName");
        expect(serialized).not.toContain("PrivateFile");
        expect(serialized).not.toContain("private-tracker");

        // ABORTED from adapter must not call diagnostics.recordError
        diagnostics.recordError.mockClear();
        fetchPreview.mockRejectedValueOnce(createWhatsLinkError("ABORTED", "cancelled", { retryable: false }));
        await expect(service.preview(rawLink, { signal: controller.signal })).rejects.toMatchObject({ code: "ABORTED" });
        expect(diagnostics.recordError).not.toHaveBeenCalled();
    });

    it("propagates redacted 3xx redirect and malformed payload diagnostics end-to-end without leaking response content", async () => {
        const diagnostics = createMockDiagnostics();
        const secretBodySnippet = "SENSITIVE_BODY_TOKEN_987654";
        const request = vi.fn()
            .mockResolvedValueOnce({ status: 302, data: `<html>${secretBodySnippet}</html>` })
            .mockResolvedValueOnce({ status: 200, data: "   " })
            .mockResolvedValueOnce({ status: 200, data: `{"broken": "${secretBodySnippet}` })
            .mockResolvedValueOnce({ status: 200, data: { error: `upstream ${secretBodySnippet}` } });
        const adapter = whatslinkManifest.createAdapter(
            whatslinkManifest.createClient({ [SERVICE.http]: { request } }),
            {},
        );
        const service = new WhatsLinkService({
            fetchPreview: (link, opts) => adapter.preview(link, opts),
            diagnostics,
        });
        const rawMagnet = `magnet:?xt=urn:btih:${BBB_HEX}&dn=SecretName&tr=udp://tracker.example:80`;

        const cases = [
            {
                expectedDiag: {
                    source: "whatslink-service",
                    code: "SERVER_ERROR",
                    keyPrefix: BBB_HEX.slice(0, 8),
                    status: 302,
                    reason: "http_redirect",
                    payloadType: "string",
                    isNull: false,
                },
            },
            {
                expectedDiag: {
                    source: "whatslink-service",
                    code: "SERVER_ERROR",
                    keyPrefix: BBB_HEX.slice(0, 8),
                    status: 200,
                    reason: "empty_body",
                    payloadType: "string",
                    isNull: false,
                },
            },
            {
                expectedDiag: {
                    source: "whatslink-service",
                    code: "SERVER_ERROR",
                    keyPrefix: BBB_HEX.slice(0, 8),
                    status: 200,
                    reason: "json_parse",
                    payloadType: "string",
                    isNull: false,
                },
            },
            {
                expectedDiag: {
                    source: "whatslink-service",
                    code: "SERVER_ERROR",
                    keyPrefix: BBB_HEX.slice(0, 8),
                    status: 200,
                    reason: "remote_error",
                    hasErrorField: true,
                },
            },
        ];

        for (const [index, testCase] of cases.entries()) {
            const thrown = await service.preview(rawMagnet).catch((err) => err);
            expect(thrown).toMatchObject({
                code: testCase.expectedDiag.code,
                status: testCase.expectedDiag.status,
                reason: testCase.expectedDiag.reason,
            });
            const logged = diagnostics.recordError.mock.calls[index][0];
            expect(logged).toEqual(testCase.expectedDiag);
            const serialized = JSON.stringify(logged);
            expect(serialized).not.toContain(BBB_HEX);
            expect(serialized).not.toContain("magnet:");
            expect(serialized).not.toContain("ed2k:");
            expect(serialized).not.toContain("dn=");
            expect(serialized).not.toContain("tr=");
            expect(serialized).not.toContain("?url=");
            expect(serialized).not.toContain(secretBodySnippet);
        }
    });

    it("rejects with ABORTED without caching or recording diagnostics when cancelled while in flight", async () => {
        const rawLink = `magnet:?xt=urn:btih:${BBB_HEX}`;

        // 1. In-flight signal.abort() while fetchPreview still resolves
        {
            const diagnostics = createMockDiagnostics();
            const controller = new AbortController();
            /** @type {(value: import("../src/core/whatslink-protocol.js").WhatsLinkPreviewResult) => void} */
            let resolveFetch = () => {};
            const fetchPreview = vi.fn(() => new Promise((resolve) => {
                resolveFetch = resolve;
            }));
            const service = new WhatsLinkService({ fetchPreview, diagnostics });

            const pending = service.preview(rawLink, { signal: controller.signal });
            await Promise.resolve();
            controller.abort();
            resolveFetch(makePreviewResult());

            await expect(pending).rejects.toMatchObject({ code: "ABORTED", retryable: false });
            expect(service.getCacheSize()).toBe(0);
            expect(diagnostics.recordError).not.toHaveBeenCalled();
        }

        // 2. In-flight scope.disposed = true while fetchPreview still resolves
        {
            const diagnostics = createMockDiagnostics();
            const scope = { disposed: false };
            /** @type {(value: import("../src/core/whatslink-protocol.js").WhatsLinkPreviewResult) => void} */
            let resolveFetch = () => {};
            const fetchPreview = vi.fn(() => new Promise((resolve) => {
                resolveFetch = resolve;
            }));
            const service = new WhatsLinkService({ fetchPreview, diagnostics });

            const pending = service.preview(rawLink, { scope });
            await Promise.resolve();
            scope.disposed = true;
            resolveFetch(makePreviewResult());

            await expect(pending).rejects.toMatchObject({ code: "ABORTED", retryable: false });
            expect(service.getCacheSize()).toBe(0);
            expect(diagnostics.recordError).not.toHaveBeenCalled();
        }

        // 3. In-flight abort while fetchPreview rejects with NETWORK_ERROR
        {
            const diagnostics = createMockDiagnostics();
            const controller = new AbortController();
            /** @type {(reason?: unknown) => void} */
            let rejectFetch = () => {};
            const fetchPreview = vi.fn(() => new Promise((_, reject) => {
                rejectFetch = reject;
            }));
            const service = new WhatsLinkService({ fetchPreview, diagnostics });

            const pending = service.preview(rawLink, { signal: controller.signal });
            await Promise.resolve();
            controller.abort();
            rejectFetch(createWhatsLinkError("NETWORK_ERROR", "late failure", { retryable: true }));

            await expect(pending).rejects.toMatchObject({ code: "ABORTED", retryable: false });
            expect(service.getCacheSize()).toBe(0);
            expect(diagnostics.recordError).not.toHaveBeenCalled();
        }

        // 4. Custom scope carrying only signal (without setting disposed) aborted while fetchPreview still resolves
        {
            const diagnostics = createMockDiagnostics();
            const controller = new AbortController();
            const scope = { disposed: false, signal: controller.signal };
            /** @type {(value: import("../src/core/whatslink-protocol.js").WhatsLinkPreviewResult) => void} */
            let resolveFetch = () => {};
            const fetchPreview = vi.fn(() => new Promise((resolve) => {
                resolveFetch = resolve;
            }));
            const service = new WhatsLinkService({ fetchPreview, diagnostics });

            const pending = service.preview(rawLink, { scope });
            await Promise.resolve();
            controller.abort();
            resolveFetch(makePreviewResult());

            await expect(pending).rejects.toMatchObject({ code: "ABORTED", retryable: false });
            expect(service.getCacheSize()).toBe(0);
            expect(diagnostics.recordError).not.toHaveBeenCalled();
        }
    });

    it("wires SERVICE.whatslink into createAppContext and clears real HttpService circuit breaker on forceRefresh", async () => {
        const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://javdb.com/" });
        dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
        const previous = { window: globalThis.window, document: globalThis.document, localStorage: globalThis.localStorage };
        globalThis.window = dom.window;
        globalThis.document = dom.window.document;
        globalThis.localStorage = dom.window.localStorage;
        try {
            const storage = {
                port: {},
                get: vi.fn(async () => null),
                set: vi.fn(async () => {}),
                remove: vi.fn(async () => {}),
                keys: vi.fn(async () => []),
                getLocal: () => null,
                setLocal: () => {},
                removeLocal: () => {},
                getValue: vi.fn(() => undefined),
                setValue: vi.fn(),
                removeValue: vi.fn(),
                listValues: () => [],
                listenValue: vi.fn(() => "l1"),
                unlistenValue: vi.fn(),
            };
            const gmRequest = vi.fn();
            const ctx = createAppContext({
                gmRequest,
                storage,
                localStorage: dom.window.localStorage,
                layer: { open: () => 1, close: () => {} },
                createFeedback: () => ({ clog: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} } }),
            });
            ctx.registries.integrations.register(whatslinkManifest);

            const resolved = ctx.container.resolveDeclared([SERVICE.whatslink])[SERVICE.whatslink];
            expect(resolved).toBeInstanceOf(WhatsLinkService);
            expect(ctx.services.whatslink).toBe(resolved);
            expect(gmRequest).not.toHaveBeenCalled();

            // Trip the real HttpService circuit breaker for whatslink.info
            ctx.services.http.recordBreakerFailure("whatslink.info", { circuitThreshold: 1, circuitCooldownMs: 60_000 });
            expect(ctx.services.diagnostics.getNetworkDiagnostics().circuitBreakers["whatslink.info"]?.state).toBe("open");

            // Normal preview hits CIRCUIT_OPEN without invoking gmRequest
            const link = `magnet:?xt=urn:btih:${BBB_HEX}&dn=ShouldBeStripped`;
            await expect(resolved.preview(link)).rejects.toMatchObject({ code: "CIRCUIT_OPEN", retryable: true });
            expect(gmRequest).not.toHaveBeenCalled();
            expect(resolved.getCacheSize()).toBe(0);

            // forceRefresh resets the real HttpService breaker and succeeds
            gmRequest.mockImplementationOnce((opts) => {
                opts.onload?.({ status: 200, finalUrl: opts.url, responseText: JSON.stringify(screenshotsOk), response: screenshotsOk });
            });
            const retried = await resolved.preview(link, { forceRefresh: true });
            expect(retried.cached).toBe(false);
            expect(retried.result.status).toBe("screenshots");
            expect(retried.result.screenshots).toHaveLength(5);
            expect(gmRequest).toHaveBeenCalledTimes(1);
            expect(gmRequest.mock.calls[0][0].url).toBe(
                `https://whatslink.info/api/v1/link?url=${encodeURIComponent(`magnet:?xt=urn:btih:${BBB_HEX}`)}`,
            );
            expect(ctx.services.diagnostics.getNetworkDiagnostics().circuitBreakers["whatslink.info"]?.state).not.toBe("open");

            ctx.rootScope.dispose();
        } finally {
            globalThis.window = previous.window;
            globalThis.document = previous.document;
            globalThis.localStorage = previous.localStorage;
        }
    });
});
