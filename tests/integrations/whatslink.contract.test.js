// @ts-check
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DependencyContainer } from "../../src/app/dependency-container.js";
import { IntegrationRegistry } from "../../src/app/integration-registry.js";
import { integrationManifests } from "../../src/app/integration-catalog.js";
import { SERVICE } from "../../src/contracts/tokens.js";
import { LifecycleScope } from "../../src/core/lifecycle-scope.js";
import whatslinkManifest from "../../src/integrations/whatslink/manifest.js";
import { ExternalUrlPolicy } from "../../src/services/external-url-policy.js";
import { HttpService } from "../../src/services/http-service.js";

const fixtureDir = join(import.meta.dirname, "../fixtures/integrations/whatslink");
const screenshotsOk = JSON.parse(readFileSync(join(fixtureDir, "screenshots-ok.json"), "utf8"));
const unindexedUnknown = JSON.parse(readFileSync(join(fixtureDir, "unindexed-unknown.json"), "utf8"));
const ed2kMetaOnly = JSON.parse(readFileSync(join(fixtureDir, "ed2k-meta-only.json"), "utf8"));
const mainSource = readFileSync(join(import.meta.dirname, "../../src/main.js"), "utf8");

const BBB_HEX = "dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c";

describe("whatslink integration contract", () => {
    it("is registered in integration-catalog as a silver builtin-public integration", () => {
        expect(integrationManifests).toContain(whatslinkManifest);
        expect(integrationManifests.length).toBe(24);
        expect(whatslinkManifest).toMatchObject({
            id: "whatslink",
            trustClass: "builtin-public",
            hosts: ["whatslink.info"],
            capabilities: ["magnet.preview"],
            requires: [SERVICE.http],
            cachePolicy: { "magnet.preview": "none" },
            quality: "silver",
        });
    });

    it("adds only whatslink.info to @connect and never whatslink.link", () => {
        expect(mainSource).toMatch(/^\/\/ @connect\s+whatslink\.info$/m);
        expect(mainSource).not.toMatch(/^\/\/ @connect\s+whatslink\.link$/m);
    });

    it("does not throw when createClient({}) lacks http and defers check until request time", async () => {
        const client = whatslinkManifest.createClient({});
        const adapter = whatslinkManifest.createAdapter(client, {});
        expect(adapter.contracts).toEqual(["MagnetPreview"]);
        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`)).rejects.toThrow(/http/i);
    });

    it("sends minimal anonymous GET without dn/tr, redirect error, retryCount 0, and no native-fetch", async () => {
        const controller = new AbortController();
        const request = vi.fn(async () => ({ status: 200, data: screenshotsOk }));
        const client = whatslinkManifest.createClient({ [SERVICE.http]: { request } });
        const adapter = whatslinkManifest.createAdapter(client, {});

        const raw = `magnet:?xt=urn:btih:${BBB_HEX.toUpperCase()}&dn=Private+Name&tr=udp://tracker.example:80`;
        const result = await adapter.preview(raw, { signal: controller.signal });

        expect(result.status).toBe("screenshots");
        expect(result.screenshots).toHaveLength(5);
        expect(request).toHaveBeenCalledTimes(1);

        const [reqOptions, requestScope] = request.mock.calls[0];
        expect(reqOptions.url).toBe(`https://whatslink.info/api/v1/link?url=${encodeURIComponent(`magnet:?xt=urn:btih:${BBB_HEX}`)}`);
        expect(reqOptions.url).not.toContain("Private");
        expect(reqOptions.url).not.toContain("dn=");
        expect(reqOptions.url).not.toContain("tr=");
        expect(reqOptions).toMatchObject({
            method: "GET",
            responseType: "json",
            cacheScope: "none",
            retryCount: 0,
            timeout: 20000,
            headers: { Accept: "application/json" },
            requestOptions: { anonymous: true, redirect: "error" },
            urlPolicy: { trustClass: "builtin-public", hosts: ["whatslink.info"] },
        });
        expect("signal" in reqOptions).toBe(false);
        expect(requestScope?.signal).toBe(controller.signal);
        expect(typeof requestScope?.assertActive).toBe("function");
        expect(reqOptions.transport).not.toBe("native-fetch");
    });

    it("forwards active signal and blocks pre-aborted requests through real IntegrationRegistry and HttpService", async () => {
        const port = {
            request: vi.fn(async (portOptions) => ({
                status: 200,
                finalUrl: portOptions.url,
                data: screenshotsOk,
            })),
        };
        const httpService = new HttpService(port, new ExternalUrlPolicy());
        const container = new DependencyContainer().register(SERVICE.http, httpService);
        const diagnostics = { recordError: vi.fn() };
        const registry = new IntegrationRegistry(container, /** @type {any} */ (diagnostics));
        registry.register(whatslinkManifest);
        const adapter = registry.getAdapter("whatslink");

        const activeController = new AbortController();
        const result = await adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`, { signal: activeController.signal });
        expect(result.status).toBe("screenshots");
        expect(port.request).toHaveBeenCalledTimes(1);
        expect(port.request.mock.calls[0][0].signal).toBe(activeController.signal);
        expect(port.request.mock.calls[0][0].requestOptions).toEqual({ anonymous: true, redirect: "error" });

        const abortedController = new AbortController();
        abortedController.abort();
        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`, { signal: abortedController.signal }))
            .rejects.toMatchObject({ code: "ABORTED" });
        expect(port.request).toHaveBeenCalledTimes(1);

        // Dual scope + signal compatibility: abort while in flight
        const scope = new LifecycleScope("whatslink-dual-scope");
        const secondController = new AbortController();
        /** @type {(value: any) => void} */
        let resolvePending = () => {};
        port.request.mockImplementationOnce((portOptions) => new Promise((resolve) => {
            resolvePending = () => resolve({ status: 200, finalUrl: portOptions.url, data: screenshotsOk });
        }));
        const pendingPreview = adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`, { scope, signal: secondController.signal });
        await Promise.resolve();
        expect(port.request).toHaveBeenCalledTimes(2);
        const dualSignal = port.request.mock.calls[1][0].signal;
        expect(dualSignal).toBeDefined();
        expect(dualSignal.aborted).toBe(false);

        secondController.abort();
        expect(dualSignal.aborted).toBe(true);
        resolvePending(undefined);
        await expect(pendingPreview).rejects.toMatchObject({ code: "ABORTED" });

        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`, { scope, signal: secondController.signal }))
            .rejects.toMatchObject({ code: "ABORTED" });
        expect(port.request).toHaveBeenCalledTimes(2);
        scope.dispose();

        const disposedScope = new LifecycleScope("whatslink-disposed");
        disposedScope.dispose();
        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`, { scope: disposedScope, signal: new AbortController().signal }))
            .rejects.toMatchObject({ code: "ABORTED" });
        expect(port.request).toHaveBeenCalledTimes(2);
    });

    it("rejects with ABORTED without returning a parsed result when scope is disposed while in flight", async () => {
        /** @type {(value: any) => void} */
        let resolvePending = () => {};
        const port = {
            request: vi.fn((portOptions) => new Promise((resolve) => {
                resolvePending = () => resolve({ status: 200, finalUrl: portOptions.url, data: screenshotsOk });
            })),
        };
        const httpService = new HttpService(port, new ExternalUrlPolicy());
        const container = new DependencyContainer().register(SERVICE.http, httpService);
        const diagnostics = { recordError: vi.fn() };
        const registry = new IntegrationRegistry(container, /** @type {any} */ (diagnostics));
        registry.register(whatslinkManifest);
        const adapter = registry.getAdapter("whatslink");

        const scope = new LifecycleScope("whatslink-in-flight-dispose");
        const pendingPreview = adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`, { scope });
        await Promise.resolve();
        expect(port.request).toHaveBeenCalledTimes(1);
        expect(port.request.mock.calls[0][0].signal.aborted).toBe(false);

        scope.dispose();
        expect(port.request.mock.calls[0][0].signal.aborted).toBe(true);
        resolvePending(undefined);

        const [settled] = await Promise.allSettled([pendingPreview]);
        expect(settled.status).toBe("rejected");
        if (settled.status === "rejected") {
            expect(settled.reason).toMatchObject({ code: "ABORTED" });
        }
        expect(port.request).toHaveBeenCalledTimes(1);
    });

    it("normalizes late transport rejections and custom scope.signal aborts to ABORTED", async () => {
        const createAdapterHarness = (port) => {
            const httpService = new HttpService(port, new ExternalUrlPolicy());
            const container = new DependencyContainer().register(SERVICE.http, httpService);
            const diagnostics = { recordError: vi.fn() };
            const registry = new IntegrationRegistry(container, /** @type {any} */ (diagnostics));
            registry.register(whatslinkManifest);
            return registry.getAdapter("whatslink");
        };

        // 1. In-flight signal.abort() followed by late socket rejection
        {
            /** @type {(reason?: unknown) => void} */
            let rejectPending = () => {};
            const port = {
                request: vi.fn(() => new Promise((_, reject) => {
                    rejectPending = reject;
                })),
            };
            const adapter = createAdapterHarness(port);
            const controller = new AbortController();
            const pendingPreview = adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`, { signal: controller.signal });
            await Promise.resolve();
            expect(port.request).toHaveBeenCalledTimes(1);
            controller.abort();
            rejectPending(new Error("socket hang up"));
            await expect(pendingPreview).rejects.toMatchObject({ code: "ABORTED" });
        }

        // 2. In-flight scope.dispose() followed by late socket rejection
        {
            /** @type {(reason?: unknown) => void} */
            let rejectPending = () => {};
            const port = {
                request: vi.fn(() => new Promise((_, reject) => {
                    rejectPending = reject;
                })),
            };
            const adapter = createAdapterHarness(port);
            const scope = new LifecycleScope("whatslink-in-flight-dispose-reject");
            const pendingPreview = adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`, { scope });
            await Promise.resolve();
            expect(port.request).toHaveBeenCalledTimes(1);
            scope.dispose();
            rejectPending(new Error("socket hang up"));
            await expect(pendingPreview).rejects.toMatchObject({ code: "ABORTED" });
        }

        // 3. Custom scope with only signal (disposed stays false) aborted before late resolution
        {
            /** @type {(value: any) => void} */
            let resolvePending = () => {};
            const port = {
                request: vi.fn((portOptions) => new Promise((resolve) => {
                    resolvePending = () => resolve({ status: 200, finalUrl: portOptions.url, data: screenshotsOk });
                })),
            };
            const adapter = createAdapterHarness(port);
            const controller = new AbortController();
            const scope = { disposed: false, signal: controller.signal, assertActive: () => {} };
            const pendingPreview = adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`, { scope });
            await Promise.resolve();
            expect(port.request).toHaveBeenCalledTimes(1);
            controller.abort();
            resolvePending(undefined);
            await expect(pendingPreview).rejects.toMatchObject({ code: "ABORTED" });
        }
    });

    it("handles L1 Sample B (unindexed) and Sample C (ed2k meta-only)", async () => {
        const request = vi.fn()
            .mockResolvedValueOnce({ status: 200, data: unindexedUnknown })
            .mockResolvedValueOnce({ status: 200, data: ed2kMetaOnly });
        const adapter = whatslinkManifest.createAdapter(
            whatslinkManifest.createClient({ [SERVICE.http]: { request } }),
            {},
        );

        const b = await adapter.preview("magnet:?xt=urn:btih:0000000000000000000000000000000000000000");
        expect(b.status).toBe("unindexed");

        const c = await adapter.preview("ed2k://|file|test.mp4|1024|00000000000000000000000000000000|s=http://secret/|/");
        expect(c.status).toBe("meta-only");
        expect(c.name).toBe("test.mp4");
        expect(request.mock.calls[1][0].url).not.toContain("secret");
    });
});
