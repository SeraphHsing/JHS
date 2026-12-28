// @ts-check
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { SERVICE } from "../../src/contracts/tokens.js";
import whatslinkManifest from "../../src/integrations/whatslink/manifest.js";

const fixtureDir = join(import.meta.dirname, "../fixtures/integrations/whatslink");
const screenshotsOk = JSON.parse(readFileSync(join(fixtureDir, "screenshots-ok.json"), "utf8"));
const malformedUrls = JSON.parse(readFileSync(join(fixtureDir, "malformed-urls.json"), "utf8"));
// Synthetic negative fixtures (not L1 captures)
const errorPayload = JSON.parse(readFileSync(join(fixtureDir, "error-payload.json"), "utf8"));

const BBB_HEX = "dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c";

describe("whatslink integration malformed and error handling", () => {
    it("rejects invalid and smuggled links locally without issuing HTTP requests", async () => {
        const request = vi.fn();
        const adapter = whatslinkManifest.createAdapter(
            whatslinkManifest.createClient({ [SERVICE.http]: { request } }),
            {},
        );

        await expect(adapter.preview("http://example.com")).rejects.toMatchObject({ code: "INVALID_LINK" });
        await expect(adapter.preview("ed2k://|file|a%7C9%7C0123456789abcdef0123456789abcdef|1024|ffffffffffffffffffffffffffffffff|/"))
            .rejects.toMatchObject({ code: "INVALID_LINK" });
        expect(request).not.toHaveBeenCalled();
    });

    it("filters unsafe screenshot URLs and accepts res.response fallback field", async () => {
        const request = vi.fn(async () => ({ status: 200, response: malformedUrls.mixedScreenshots }));
        const adapter = whatslinkManifest.createAdapter(
            whatslinkManifest.createClient({ [SERVICE.http]: { request } }),
            {},
        );

        const result = await adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`);
        expect(result.status).toBe("screenshots");
        expect(result.screenshots).toHaveLength(3);
    });

    it("parses JSON strings from data or responseText fallback and cross-realm plain objects while preserving request safety options", async () => {
        const crossRealm = vm.runInNewContext(`(${JSON.stringify(screenshotsOk)})`);
        const request = vi.fn()
            .mockResolvedValueOnce({ status: 200, data: JSON.stringify(screenshotsOk) })
            .mockResolvedValueOnce({ status: 200, data: undefined, response: undefined, responseText: JSON.stringify(malformedUrls.mixedScreenshots) })
            .mockResolvedValueOnce({ status: 200, data: crossRealm })
            .mockResolvedValueOnce({ status: "302", data: screenshotsOk })
            .mockResolvedValueOnce({ status: [302], data: screenshotsOk });
        const adapter = whatslinkManifest.createAdapter(
            whatslinkManifest.createClient({ [SERVICE.http]: { request } }),
            {},
        );

        const fromDataString = await adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`);
        expect(fromDataString.status).toBe("screenshots");
        expect(fromDataString.screenshots).toHaveLength(5);

        const fromResponseText = await adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`);
        expect(fromResponseText.status).toBe("screenshots");
        expect(fromResponseText.screenshots).toHaveLength(3);

        const fromCrossRealm = await adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`);
        expect(fromCrossRealm.status).toBe("screenshots");
        expect(fromCrossRealm.name).toBe("Big Buck Bunny");

        const fromStringStatus = await adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`);
        expect(fromStringStatus.status).toBe("screenshots");

        const fromArrayStatus = await adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`);
        expect(fromArrayStatus.status).toBe("screenshots");

        expect(request.mock.calls[0][0]).toMatchObject({
            requestOptions: { anonymous: true, redirect: "error" },
            urlPolicy: { trustClass: "builtin-public", hosts: ["whatslink.info"] },
        });
    });

    it("rejects empty bodies, invalid JSON strings, null payloads, 3xx redirects, and synthetic HTTP 200 error bodies with redacted reasons", async () => {
        const request = vi.fn()
            .mockResolvedValueOnce({ status: 200, data: "   " })
            .mockResolvedValueOnce({ status: 200, data: "not-json" })
            .mockResolvedValueOnce({ status: 200, data: undefined, response: null })
            .mockResolvedValueOnce({ status: 200, data: null, response: undefined, responseText: JSON.stringify(screenshotsOk) })
            .mockResolvedValueOnce({ status: 200, data: null, response: undefined, responseText: "" })
            .mockResolvedValueOnce({ status: 302, data: null, response: undefined, responseText: "<html>secret</html>" })
            .mockResolvedValueOnce({ status: 302, data: "<html>redirect-secret</html>" })
            .mockResolvedValueOnce({ status: 200, data: errorPayload.rateLimited })
            .mockResolvedValueOnce({ status: 200, data: errorPayload.serverError });
        const adapter = whatslinkManifest.createAdapter(
            whatslinkManifest.createClient({ [SERVICE.http]: { request } }),
            {},
        );

        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`)).rejects.toMatchObject({
            code: "SERVER_ERROR",
            status: 200,
            reason: "empty_body",
            payloadType: "string",
            isNull: false,
        });
        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`)).rejects.toMatchObject({
            code: "SERVER_ERROR",
            status: 200,
            reason: "json_parse",
            payloadType: "string",
            isNull: false,
        });
        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`)).rejects.toMatchObject({
            code: "SERVER_ERROR",
            status: 200,
            reason: "non_object",
            payloadType: "object",
            isNull: true,
            protoKind: "null",
        });
        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`)).rejects.toMatchObject({
            code: "SERVER_ERROR",
            status: 200,
            reason: "non_object",
            payloadType: "object",
            isNull: true,
            protoKind: "null",
        });
        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`)).rejects.toMatchObject({
            code: "SERVER_ERROR",
            status: 200,
            reason: "non_object",
            payloadType: "object",
            isNull: true,
            protoKind: "null",
        });
        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`)).rejects.toMatchObject({
            code: "SERVER_ERROR",
            status: 302,
            reason: "http_redirect",
            retryable: true,
            payloadType: "object",
            isNull: true,
        });
        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`)).rejects.toMatchObject({
            code: "SERVER_ERROR",
            status: 302,
            reason: "http_redirect",
            retryable: true,
            payloadType: "string",
            isNull: false,
        });
        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`)).rejects.toMatchObject({
            code: "RATE_LIMITED",
            status: 200,
            reason: "rate_limited",
            hasErrorField: true,
        });
        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`)).rejects.toMatchObject({
            code: "SERVER_ERROR",
            status: 200,
            reason: "remote_error",
            hasErrorField: true,
        });
    });

    it("normalizes HTTP 5xx, CIRCUIT_OPEN, and preserves allowlisted diagnostics in client catch", async () => {
        const request = vi.fn()
            .mockRejectedValueOnce({ code: "NETWORK_ERROR", details: { status: 503 } })
            .mockRejectedValueOnce({ code: "CIRCUIT_OPEN", details: { remainingSeconds: 20 } })
            .mockRejectedValueOnce({
                code: "SERVER_ERROR",
                status: 302,
                reason: "http_redirect",
                payloadType: "string",
                isNull: false,
                hasErrorField: false,
                protoKind: "other",
                body: "secret-response-snippet",
            });
        const adapter = whatslinkManifest.createAdapter(
            whatslinkManifest.createClient({ [SERVICE.http]: { request } }),
            {},
        );

        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`)).rejects.toMatchObject({
            code: "SERVER_ERROR",
            status: 503,
            reason: "http_5xx",
            retryable: true,
        });
        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`)).rejects.toMatchObject({
            code: "CIRCUIT_OPEN",
            remainingSeconds: 20,
            reason: "circuit_open",
            retryable: true,
        });
        const redirected = await adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`).catch((err) => err);
        expect(redirected).toMatchObject({
            code: "SERVER_ERROR",
            status: 302,
            reason: "http_redirect",
            payloadType: "string",
            isNull: false,
            hasErrorField: false,
            protoKind: "other",
            retryable: true,
        });
        expect(redirected.body).toBeUndefined();
    });
});
