// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import $ from "jquery";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createIntegrationRequestFacade, IntegrationRegistry } from "../src/app/integration-registry.js";
import { DependencyContainer } from "../src/app/dependency-container.js";
import { SERVICE } from "../src/contracts/tokens.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { MagnetHubController } from "../src/features/external-bridge/magnet-hub-controller.js";
import { createJavDbAdapter } from "../src/integrations/javdb/manifest.js";
import torrentManifest from "../src/integrations/torrent-sources/manifest.js";
import { CacheService } from "../src/services/cache-service.js";
import { ExternalUrlPolicy } from "../src/services/external-url-policy.js";
import { HttpService } from "../src/services/http-service.js";
import { MagnetService } from "../src/services/magnet-service.js";

const SAMPLE_TORRENT_HTML = `<table class="torrent-list"><tbody>
    <tr class="default">
        <td>1</td>
        <td><a href="/view/1" title="ABC-123 sample">ABC-123 sample</a></td>
        <td><a href="magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567">magnet</a></td>
        <td>1.5 GB</td><td>2026-08-24</td><td>12</td><td>3</td>
    </tr>
</tbody></table>`;

const scopes = [];
afterEach(() => {
    scopes.splice(0).forEach((scope) => scope.dispose());
    document.body.innerHTML = "";
});

function createTorrentAdapter(http) {
    const facade = createIntegrationRequestFacade(http, torrentManifest);
    return {
        facade,
        adapter: torrentManifest.createAdapter(torrentManifest.createClient({ [SERVICE.http]: facade })),
    };
}

describe("MagnetHub HttpService boundary", () => {
    it("uses public cache and a declared host for built-in GET sources", async () => {
        const http = {
            request: vi.fn(async (options) => ({ status: 200, data: SAMPLE_TORRENT_HTML, finalUrl: options.url })),
        };
        const scope = { id: "scope" };
        const { adapter } = createTorrentAdapter(http);

        const results = await adapter.search("u9a9", "ABC-123", { scope });
        expect(results).toHaveLength(1);
        expect(results[0]).toMatchObject({ title: "ABC-123 sample", source: "u9a9" });
        expect(http.request).toHaveBeenCalledWith(expect.objectContaining({
            providerId: "magnet:u9a9",
            method: "GET",
            url: "https://u9a9.com/?type=2&search=ABC-123",
            cacheScope: "public",
            cacheNamespace: "source",
            ttlMs: 21_600_000,
            urlPolicy: expect.objectContaining({
                trustClass: "builtin-public",
                hosts: expect.arrayContaining(["u9a9.com"]),
                expectedOrigin: "https://u9a9.com",
            }),
        }), scope);
    });

    it("uses custom-public trust for user sources and rejects private or non-HTTPS addresses", async () => {
        const port = {
            request: vi.fn(async (options) => {
                if (options.url.includes("json.example")) {
                    return {
                        status: 200,
                        finalUrl: options.url,
                        data: JSON.stringify({ items: [{ title: "ABC-123 JSON", infoHash: "0123456789abcdef0123456789abcdef01234567" }] }),
                    };
                }
                return {
                    status: 200,
                    finalUrl: options.url,
                    data: '<table><tr class="item"><td class="t">ABC-123 HTML</td><td><a class="m" href="magnet:?xt=urn:btih:1111111111111111111111111111111111111111">m</a></td></tr></table>',
                };
            }),
        };
        const httpService = new HttpService(port, new ExternalUrlPolicy());
        const httpSpy = vi.spyOn(httpService, "request");
        const { adapter } = createTorrentAdapter(httpService);
        const scope = new LifecycleScope("custom-boundary");
        scopes.push(scope);

        const jsonConfig = {
            id: "c-json",
            parserType: "json",
            searchUrlTemplate: "https://json.example/api?q={keyword}",
            resultsPath: "items",
            titlePath: "title",
            hashPath: "infoHash",
        };
        const htmlConfig = {
            id: "c-html",
            parserType: "torrent-table",
            searchUrlTemplate: "https://html.example/search?q={keyword}",
            rowSelector: "tr.item",
            titleSelector: ".t",
            magnetSelector: "a.m",
        };

        await expect(adapter.searchCustomSource(jsonConfig, "ABC-123", { scope })).resolves.toEqual([
            expect.objectContaining({ title: "ABC-123 JSON", source: "custom:c-json" }),
        ]);
        await expect(adapter.searchCustomSource(htmlConfig, "ABC-123", { scope })).resolves.toEqual([
            expect.objectContaining({ title: "ABC-123 HTML", source: "custom:c-html" }),
        ]);

        expect(httpSpy).toHaveBeenNthCalledWith(1, expect.objectContaining({
            providerId: "magnet:custom:c-json",
            responseType: "json",
            urlPolicy: expect.objectContaining({ trustClass: "custom-public", expectedOrigin: "https://json.example" }),
        }), scope);
        expect(httpSpy).toHaveBeenNthCalledWith(2, expect.objectContaining({
            providerId: "magnet:custom:c-html",
            responseType: "text",
            urlPolicy: expect.objectContaining({ trustClass: "custom-public", expectedOrigin: "https://html.example" }),
        }), scope);

        const callsBeforeReject = port.request.mock.calls.length;
        for (const badTemplate of [
            "https://127.0.0.1/api?q={keyword}",
            "https://192.168.1.10/api?q={keyword}",
            "http://plain.example/api?q={keyword}",
        ]) {
            await expect(adapter.searchCustomSource({ ...jsonConfig, searchUrlTemplate: badTemplate }, "ABC-123", { scope }))
                .rejects.toMatchObject({ code: "INVALID_URL" });
        }
        expect(port.request).toHaveBeenCalledTimes(callsBeforeReject);
    });

    it("never applies generic cache to mutation or cacheScope=none token requests and routes MagnetHubController through MagnetService", async () => {
        const cache = new CacheService();
        const port = {
            request: vi.fn(async (options) => {
                if (options.url === "https://u3c3.com/") {
                    return {
                        status: 200,
                        finalUrl: options.url,
                        data: '<html><script>function search21(){ var tok = "tok_test_1"; }</script></html>',
                    };
                }
                if (options.url.startsWith("https://u3c3.com/?")) {
                    return { status: 200, finalUrl: options.url, data: SAMPLE_TORRENT_HTML };
                }
                return { status: 200, finalUrl: options.url, data: "ok" };
            }),
        };
        const httpService = new HttpService(port, new ExternalUrlPolicy(), { cache });
        const httpSpy = vi.spyOn(httpService, "request");
        const { facade, adapter } = createTorrentAdapter(httpService);

        await expect(httpService.request({
            providerId: "magnet:btsow",
            method: "POST",
            url: "https://so2.btsow.top/search",
            body: "[]",
            cacheScope: "public",
            urlPolicy: { trustClass: "builtin-public", hosts: ["so2.btsow.top"] },
        })).rejects.toThrow(TypeError);

        await facade.request({
            capability: "magnet.search",
            providerId: "magnet:btsow",
            method: "POST",
            url: "https://so2.btsow.top/search",
            body: "[]",
            urlPolicy: { trustClass: "builtin-public", hosts: ["so2.btsow.top"] },
        });
        await facade.request({
            capability: "magnet.search",
            providerId: "magnet:btsow",
            method: "POST",
            url: "https://so2.btsow.top/search",
            body: "[]",
            urlPolicy: { trustClass: "builtin-public", hosts: ["so2.btsow.top"] },
        });
        expect(httpSpy).toHaveBeenCalledWith(expect.objectContaining({
            method: "POST",
            cacheScope: "none",
            ttlMs: 0,
            body: "[]",
        }), undefined);
        expect(port.request).toHaveBeenCalledTimes(2);
        expect(cache.publicCache.size).toBe(0);

        await expect(adapter.search("u3c3", "ABC-123")).resolves.toHaveLength(1);
        expect(httpSpy).toHaveBeenCalledWith(expect.objectContaining({
            providerId: "magnet:u3c3",
            method: "GET",
            url: "https://u3c3.com/",
            cacheScope: "none",
        }), undefined);
        const u3c3TokenCalls = port.request.mock.calls.filter(([opts]) => opts.url === "https://u3c3.com/");
        expect(u3c3TokenCalls).toHaveLength(1);
        expect(u3c3TokenCalls[0][0].cacheScope).toBe("none");

        expect("requestSource" in MagnetHubController.prototype).toBe(false);

        const controllerHttpRequest = vi.fn();
        const bridgePort = {
            request: vi.fn(async (options) => ({ status: 200, finalUrl: options.url, data: SAMPLE_TORRENT_HTML })),
        };
        const bridgeHttp = new HttpService(bridgePort, new ExternalUrlPolicy());
        const container = new DependencyContainer();
        container.register(SERVICE.http, bridgeHttp);
        const registry = new IntegrationRegistry(container, { recordError: vi.fn() });
        registry.register(torrentManifest);
        const magnetService = new MagnetService(registry, {
            settings: {
                snapshot: () => ({
                    magnetBuiltInSources: JSON.stringify([
                        { id: "u9a9", enabled: true },
                        { id: "u3c3", enabled: false },
                        { id: "sukebei", enabled: false },
                        { id: "sokitty", enabled: false },
                        { id: "btsow", enabled: false },
                        { id: "omagnet", enabled: false },
                    ]),
                    customMagnetSources: "[]",
                    magnetTagRules: "[]",
                    magnetFilterRules: "[]",
                }),
            },
            urlPolicy: new ExternalUrlPolicy(),
        });

        const scope = new LifecycleScope("magnet-controller-boundary");
        scopes.push(scope);
        const root = $('<main id="movie"></main>').appendTo(document.body);
        const controller = new MagnetHubController({
            storage: { getLocal: () => undefined, setLocal: vi.fn() },
            http: { request: controllerHttpRequest },
            magnet: magnetService,
            resourceSettings: {
                getBuiltInSources: async () => [],
                getMagnetSources: async () => [],
                getMagnetTagRules: async () => [],
                getMagnetFilterRules: async () => [],
            },
            scope,
            site: "other",
            jquery: $,
            clipboard: { copyText: vi.fn(async () => true) },
            diagnostics: { recordError: vi.fn() },
            document,
            window,
        });

        const hub = await controller.createMagnetHub({ movieContext: { carNum: "ABC-123" }, root, excludeNative: true });
        root.append(hub);
        await hub.data("jhsMagnetWorkspace").whenReady();

        expect(controllerHttpRequest).not.toHaveBeenCalled();
        expect(bridgePort.request).toHaveBeenCalledWith(expect.objectContaining({
            providerId: "magnet:u9a9",
            method: "GET",
            cacheScope: "public",
            urlPolicy: expect.objectContaining({ trustClass: "builtin-public", hosts: ["u9a9.com"] }),
        }));
        expect(hub.find(".magnet-result")).toHaveLength(1);
    });

    it("declares explicit @connect hosts and manifest hosts for built-in magnet sources", () => {
        const mainSource = readFileSync(join(import.meta.dirname, "../src/main.js"), "utf8");
        const connectHosts = [...mainSource.matchAll(/^\/\/\s*@connect\s+(\S+)/gm)].map((match) => match[1]);
        for (const host of ["u3c3.com", "u9a9.com", "sukebei.nyaa.si", "so2.btsow.top", "w1.sokitty.me", "xn--mag-zna.net"]) {
            expect(connectHosts).toContain(host);
            expect(torrentManifest.hosts).toContain(host);
        }
    });

    it("enforces ExternalUrlPolicy boundaries for built-in and custom magnet hosts", () => {
        const policy = new ExternalUrlPolicy();
        for (const [host, url] of [
            ["w1.sokitty.me", "https://w1.sokitty.me/search?key=ABC-123"],
            ["xn--mag-zna.net", "https://xn--mag-zna.net/search?q=ABC-123"],
            ["so2.btsow.top", "https://so2.btsow.top/search?key=ABC-123"],
        ]) {
            expect(policy.assertAllowed(url, { trustClass: "builtin-public", hosts: [host], expectedOrigin: `https://${host}` }).hostname).toBe(host);
        }
        expect(() => policy.assertAllowed("https://127.0.0.1/search", { trustClass: "custom-public", expectedOrigin: "https://127.0.0.1" })).toThrow(/公网 HTTPS/);
        expect(() => policy.assertAllowed("https://[::1]/search", { trustClass: "custom-public", expectedOrigin: "https://[::1]" })).toThrow(/公网 HTTPS/);
        expect(() => policy.assertAllowed("http://mirror.example.com/search", { trustClass: "custom-public", expectedOrigin: "http://mirror.example.com" })).toThrow(/公网 HTTPS/);
    });

    it("enforces ExternalUrlPolicy boundaries for JavDB web fallback mirrors", async () => {
        const port = { request: vi.fn(() => { throw new Error("network should not be called"); }) };
        const adapter = createJavDbAdapter(new HttpService(port, new ExternalUrlPolicy()));
        await expect(adapter.fetchWebMagnets({ movieId: "m1", baseUrl: "http://javdb521.com" })).rejects.toMatchObject({ code: "INVALID_URL" });
        await expect(adapter.fetchWebMagnets({ movieId: "m1", baseUrl: "https://127.0.0.1" })).rejects.toMatchObject({ code: "INVALID_URL" });
        expect(port.request).not.toHaveBeenCalled();
    });
});
