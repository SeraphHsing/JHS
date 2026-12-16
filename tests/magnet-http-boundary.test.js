// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { MagnetHubController } from "../src/features/external-bridge/magnet-hub-controller.js";
import { ExternalUrlPolicy } from "../src/services/external-url-policy.js";
import torrentManifest from "../src/integrations/torrent-sources/manifest.js";
import { createJavDbAdapter } from "../src/integrations/javdb/manifest.js";
import { HttpService } from "../src/services/http-service.js";

function createPlugin() {
    const request = vi.fn(async options => ({ status: 200, data: "payload", finalUrl: options.url }));
    const plugin = new MagnetHubController({
        storage: {}, http: { request }, magnet: {}, resourceSettings: {}, scope: { id: "scope" }, site: "javdb",
        jquery: () => {}, clipboard: { copyText: async () => true }, document: {}, window: {},
    });
    return { plugin, request };
}

describe("MagnetHub HttpService boundary", () => {
    it("uses public cache and a declared host for built-in GET sources", async () => {
        const { plugin, request } = createPlugin();
        await expect(plugin.requestSource("u9a9", "https://u9a9.com/?search=ABC", { hosts: ["u9a9.com"] })).resolves.toBe("payload");
        expect(request).toHaveBeenCalledWith(expect.objectContaining({
            providerId: "magnet:u9a9", method: "GET", cacheScope: "public",
            urlPolicy: { trustClass: "builtin-public", hosts: ["u9a9.com"] },
        }), { id: "scope" });
    });

    it("uses custom-public trust for user sources", async () => {
        const { plugin, request } = createPlugin();
        await plugin.requestSource("custom", "https://search.example/?q=ABC", { custom: true, responseType: "json" });
        expect(request).toHaveBeenCalledWith(expect.objectContaining({ responseType: "json", urlPolicy: { trustClass: "custom-public" } }), expect.anything());
    });

    it("never applies generic cache to mutation requests", async () => {
        const { plugin, request } = createPlugin();
        await plugin.requestSource("btsow", "https://btsow.lol/search", { method: "POST", body: "[]", hosts: ["btsow.lol"] });
        expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: "POST", cacheScope: "none", body: "[]" }), expect.anything());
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
