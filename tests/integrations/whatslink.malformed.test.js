// @ts-check
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { SERVICE } from "../../src/contracts/tokens.js";
import whatslinkManifest from "../../src/integrations/whatslink/manifest.js";

const fixtureDir = join(import.meta.dirname, "../fixtures/integrations/whatslink");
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

    it("rejects non-object payloads and synthetic HTTP 200 error bodies", async () => {
        const request = vi.fn()
            .mockResolvedValueOnce({ status: 200, data: "not-json" })
            .mockResolvedValueOnce({ status: 200, data: errorPayload.rateLimited })
            .mockResolvedValueOnce({ status: 200, data: errorPayload.serverError });
        const adapter = whatslinkManifest.createAdapter(
            whatslinkManifest.createClient({ [SERVICE.http]: { request } }),
            {},
        );

        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`)).rejects.toMatchObject({ code: "SERVER_ERROR" });
        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`)).rejects.toMatchObject({ code: "RATE_LIMITED" });
        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`)).rejects.toMatchObject({ code: "SERVER_ERROR" });
    });

    it("normalizes HTTP 5xx and CIRCUIT_OPEN errors thrown by http transport", async () => {
        const request = vi.fn()
            .mockRejectedValueOnce({ code: "NETWORK_ERROR", details: { status: 503 } })
            .mockRejectedValueOnce({ code: "CIRCUIT_OPEN", details: { remainingSeconds: 20 } });
        const adapter = whatslinkManifest.createAdapter(
            whatslinkManifest.createClient({ [SERVICE.http]: { request } }),
            {},
        );

        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`)).rejects.toMatchObject({
            code: "SERVER_ERROR",
            status: 503,
            retryable: true,
        });
        await expect(adapter.preview(`magnet:?xt=urn:btih:${BBB_HEX}`)).rejects.toMatchObject({
            code: "CIRCUIT_OPEN",
            remainingSeconds: 20,
            retryable: true,
        });
    });
});
