// @ts-check
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
    classifyWhatsLinkError,
    formatWhatsLinkBytes,
    formatWhatsLinkFileType,
    isSafeHttpsImageUrl,
    isWhatsLinkSupportedResource,
    parseWhatsLinkResponse,
    sanitizeWhatsLinkInput,
} from "../src/core/whatslink-protocol.js";

const fixtureDir = join(import.meta.dirname, "fixtures/integrations/whatslink");
const screenshotsOk = JSON.parse(readFileSync(join(fixtureDir, "screenshots-ok.json"), "utf8"));
const unindexedUnknown = JSON.parse(readFileSync(join(fixtureDir, "unindexed-unknown.json"), "utf8"));
const ed2kMetaOnly = JSON.parse(readFileSync(join(fixtureDir, "ed2k-meta-only.json"), "utf8"));
const malformedUrls = JSON.parse(readFileSync(join(fixtureDir, "malformed-urls.json"), "utf8"));
const errorPayload = JSON.parse(readFileSync(join(fixtureDir, "error-payload.json"), "utf8"));

const BBB_HEX = "dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c";
// RFC 4648 base32 encoding of dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c
const BBB_BASE32 = "3WBFL3G4PSSV7MF37AJSHWDQMLNR63I4";

describe("sanitizeWhatsLinkInput", () => {
    it("strips dn/tr/xl/ws params and normalizes 40-hex magnet to lowercase minimal link", () => {
        const raw = `  magnet:?xt=urn:btih:${BBB_HEX.toUpperCase()}&dn=Secret+Title&tr=udp%3A%2F%2Ftracker.example%3A80&xl=12345&ws=https://private.example/file  `;
        expect(sanitizeWhatsLinkInput(raw)).toEqual({
            ok: true,
            protocol: "magnet",
            link: `magnet:?xt=urn:btih:${BBB_HEX}`,
            cacheKey: `btih:${BBB_HEX}`,
            shortHash: "dd8255ec",
        });
    });

    it("decodes 32-char base32 BTIH to lowercase 40-hex and picks first valid xt", () => {
        const raw = `magnet:?xt=urn:sha1:notbtih&xt=urn:btih:${BBB_BASE32}&dn=Name&tr=http://tracker.local`;
        expect(sanitizeWhatsLinkInput(raw)).toEqual({
            ok: true,
            protocol: "magnet",
            link: `magnet:?xt=urn:btih:${BBB_HEX}`,
            cacheKey: `btih:${BBB_HEX}`,
            shortHash: "dd8255ec",
        });
    });

    it("rejects empty, invalid magnet, and non-magnet/ed2k protocols", () => {
        expect(sanitizeWhatsLinkInput("")).toMatchObject({ ok: false, reason: "EMPTY" });
        expect(sanitizeWhatsLinkInput("   ")).toMatchObject({ ok: false, reason: "EMPTY" });
        expect(sanitizeWhatsLinkInput(/** @type {any} */ (null))).toMatchObject({ ok: false, reason: "EMPTY" });
        expect(sanitizeWhatsLinkInput("magnet:?dn=nohash")).toMatchObject({ ok: false, reason: "INVALID_MAGNET" });
        expect(sanitizeWhatsLinkInput("magnet:?xt=urn:btih:1234")).toMatchObject({ ok: false, reason: "INVALID_MAGNET" });
        expect(sanitizeWhatsLinkInput("http://example.com")).toMatchObject({ ok: false, reason: "UNSUPPORTED_PROTOCOL" });
        expect(sanitizeWhatsLinkInput("https://example.com")).toMatchObject({ ok: false, reason: "UNSUPPORTED_PROTOCOL" });
        expect(sanitizeWhatsLinkInput("javascript:alert(1)")).toMatchObject({ ok: false, reason: "UNSUPPORTED_PROTOCOL" });
        expect(sanitizeWhatsLinkInput("data:text/plain,hi")).toMatchObject({ ok: false, reason: "UNSUPPORTED_PROTOCOL" });
        expect(sanitizeWhatsLinkInput("ed2k%3A%2F%2F%7Cfile%7Ctest.mp4%7C1024%7C00000000000000000000000000000000%7C%2F")).toMatchObject({
            ok: false,
            reason: "UNSUPPORTED_PROTOCOL",
        });
    });

    it("sanitizes valid ed2k file links, strips optional tail fields, and rejects smuggling (PG-3)", () => {
        const md4Upper = "0123456789ABCDEF0123456789ABCDEF";
        const md4Lower = md4Upper.toLowerCase();
        expect(sanitizeWhatsLinkInput(`ed2k://|file|test.mp4|1024|${md4Upper}|s=http://secret.local/a|h=ABCD|p=123|/`)).toEqual({
            ok: true,
            protocol: "ed2k",
            link: `ed2k://|file|test.mp4|1024|${md4Lower}|/`,
            cacheKey: `ed2k:${md4Lower}`,
            shortHash: "01234567",
        });

        // Decodes %7c only when raw ed2k:// tail has NO literal '|'
        expect(sanitizeWhatsLinkInput(`ed2k://%7Cfile%7Ctest.mp4%7C1024%7C${md4Upper}%7C/`)).toEqual({
            ok: true,
            protocol: "ed2k",
            link: `ed2k://|file|test.mp4|1024|${md4Lower}|/`,
            cacheKey: `ed2k:${md4Lower}`,
            shortHash: "01234567",
        });

        // PG-3 mandatory smuggling vector
        const smuggled = "ed2k://|file|a%7C9%7C0123456789abcdef0123456789abcdef|1024|ffffffffffffffffffffffffffffffff|/";
        expect(sanitizeWhatsLinkInput(smuggled)).toMatchObject({ ok: false, reason: "INVALID_ED2K" });

        // Size mismatch smuggling vector
        const sizeSmuggled = "ed2k://|file|a%7C9%7Cffffffffffffffffffffffffffffffff|1024|ffffffffffffffffffffffffffffffff|/";
        expect(sanitizeWhatsLinkInput(sizeSmuggled)).toMatchObject({ ok: false, reason: "INVALID_ED2K" });

        // Non-file types, missing trailing slash, zero/non-integer size, blank name, bad hash
        expect(sanitizeWhatsLinkInput("ed2k://|server|1.2.3.4|4661|/")).toMatchObject({ ok: false, reason: "INVALID_ED2K" });
        expect(sanitizeWhatsLinkInput("ed2k://|serverlist|http://example.com/list.met|/")).toMatchObject({ ok: false, reason: "INVALID_ED2K" });
        expect(sanitizeWhatsLinkInput("ed2k://|friend|alice|1.2.3.4|4662|/")).toMatchObject({ ok: false, reason: "INVALID_ED2K" });
        expect(sanitizeWhatsLinkInput(`ed2k://|file|test.mp4|1024|${md4Lower}|`)).toMatchObject({ ok: false, reason: "INVALID_ED2K" });
        expect(sanitizeWhatsLinkInput(`ed2k://|file|test.mp4|0|${md4Lower}|/`)).toMatchObject({ ok: false, reason: "INVALID_ED2K" });
        expect(sanitizeWhatsLinkInput(`ed2k://|file|%20|1024|${md4Lower}|/`)).toMatchObject({ ok: false, reason: "INVALID_ED2K" });
        expect(sanitizeWhatsLinkInput("ed2k://|file|test.mp4|1024|not-md4|/")).toMatchObject({ ok: false, reason: "INVALID_ED2K" });

        // W1A-2: reject ASCII control characters (raw and percent-encoded)
        expect(sanitizeWhatsLinkInput(`ed2k://|file|test.mp4\n|1024|${md4Lower}|/`)).toMatchObject({ ok: false, reason: "INVALID_ED2K" });
        expect(sanitizeWhatsLinkInput(`ed2k://|file|%00|1024|${md4Lower}|/`)).toMatchObject({ ok: false, reason: "INVALID_ED2K" });
        expect(sanitizeWhatsLinkInput(`ed2k://|file|test%0Amp4|1024|${md4Lower}|/`)).toMatchObject({ ok: false, reason: "INVALID_ED2K" });
        expect(sanitizeWhatsLinkInput(`ed2k://|file|test%0Dmp4|1024|${md4Lower}|/`)).toMatchObject({ ok: false, reason: "INVALID_ED2K" });

        // W1A-5: reject malformed percent-encoding
        expect(sanitizeWhatsLinkInput(`ed2k://|file|%E0%A4%A|1024|${md4Lower}|/`)).toMatchObject({ ok: false, reason: "INVALID_ED2K" });
    });

    it("exposes isWhatsLinkSupportedResource matching sanitizeWhatsLinkInput.ok", () => {
        expect(isWhatsLinkSupportedResource(`magnet:?xt=urn:btih:${BBB_HEX}`)).toBe(true);
        expect(isWhatsLinkSupportedResource("ed2k://|file|a%7C9%7C0123456789abcdef0123456789abcdef|1024|ffffffffffffffffffffffffffffffff|/")).toBe(false);
        expect(isWhatsLinkSupportedResource("https://example.com")).toBe(false);
    });
});

describe("isSafeHttpsImageUrl", () => {
    it("accepts clean https URLs and rejects insecure, control, or whitespace URLs", () => {
        expect(isSafeHttpsImageUrl("https://whatslink.link/image/befdcf1bc84697c2e2e17cd0c1d29ad2"))
            .toBe("https://whatslink.link/image/befdcf1bc84697c2e2e17cd0c1d29ad2");
        expect(isSafeHttpsImageUrl("http://whatslink.link/image/a")).toBeNull();
        expect(isSafeHttpsImageUrl("javascript:alert(1)")).toBeNull();
        expect(isSafeHttpsImageUrl("data:image/png;base64,abc")).toBeNull();
        expect(isSafeHttpsImageUrl("https://whatslink.link/a\nb")).toBeNull();
        expect(isSafeHttpsImageUrl("https://whatslink.link/a b")).toBeNull();
        expect(isSafeHttpsImageUrl("https://whatslink.link/a\u0007b")).toBeNull();
        expect(isSafeHttpsImageUrl("")).toBeNull();
        expect(isSafeHttpsImageUrl(null)).toBeNull();
    });
});

describe("parseWhatsLinkResponse", () => {
    const magnetSanitized = /** @type {import("../src/core/whatslink-protocol.js").WhatsLinkSanitizeResult & { ok: true }} */ (
        sanitizeWhatsLinkInput(`magnet:?xt=urn:btih:${BBB_HEX}`)
    );
    const ed2kSanitized = /** @type {import("../src/core/whatslink-protocol.js").WhatsLinkSanitizeResult & { ok: true }} */ (
        sanitizeWhatsLinkInput("ed2k://|file|test.mp4|1024|00000000000000000000000000000000|/")
    );

    it("parses L1 Sample A (Big Buck Bunny, 5 screenshots)", () => {
        const result = parseWhatsLinkResponse(screenshotsOk, magnetSanitized);
        expect(result.status).toBe("screenshots");
        expect(result.indexed).toBe(true);
        expect(result.type).toBe("FOLDER");
        expect(result.fileType).toBe("folder");
        expect(result.name).toBe("Big Buck Bunny");
        expect(result.size).toBe(276445467);
        expect(result.count).toBe(3);
        expect(result.screenshots).toHaveLength(5);
        expect(result.screenshots[0]).toEqual({
            url: "https://whatslink.link/image/befdcf1bc84697c2e2e17cd0c1d29ad2",
            time: 0,
        });
    });

    it("parses L1 Sample B (all-zero BTIH) and Sample D as unindexed", () => {
        const b = parseWhatsLinkResponse(unindexedUnknown, magnetSanitized);
        expect(b.status).toBe("unindexed");
        expect(b.indexed).toBe(false);
        expect(b.screenshots).toEqual([]);

        const d = parseWhatsLinkResponse(malformedUrls.sampleDEmptyUnknown, magnetSanitized);
        expect(d.status).toBe("unindexed");
        expect(d.indexed).toBe(false);
        expect(d.screenshots).toEqual([]);
    });

    it("parses L1 Sample C (ed2k meta-only with screenshots null)", () => {
        const c = parseWhatsLinkResponse(ed2kMetaOnly, ed2kSanitized);
        expect(c.status).toBe("meta-only");
        expect(c.indexed).toBe(true);
        expect(c.type).toBe("FILE");
        expect(c.fileType).toBe("video");
        expect(c.name).toBe("test.mp4");
        expect(c.size).toBe(1024);
        expect(c.count).toBe(1);
        expect(c.screenshots).toEqual([]);
    });

    it("filters unsafe screenshot URLs, deduplicates, and normalizes screenshot time", () => {
        const result = parseWhatsLinkResponse(malformedUrls.mixedScreenshots, magnetSanitized);
        expect(result.status).toBe("screenshots");
        expect(result.screenshots).toEqual([
            { url: "https://whatslink.link/image/befdcf1bc84697c2e2e17cd0c1d29ad2", time: 0 },
            { url: "https://whatslink.link/image/21d9bfc7fc6da4b1619bc2689e538812", time: null },
            { url: "https://whatslink.link/image/48dfb7ef5a4e9dfb072eca75efcafa94", time: null },
        ]);
    });

    it("throws structured errors for non-plain payloads and synthetic non-empty error strings", () => {
        expect(() => parseWhatsLinkResponse(null, magnetSanitized)).toThrow(expect.objectContaining({ code: "SERVER_ERROR" }));
        expect(() => parseWhatsLinkResponse([], magnetSanitized)).toThrow(expect.objectContaining({ code: "SERVER_ERROR" }));
        // Synthetic negative fixtures (not L1 captures)
        expect(() => parseWhatsLinkResponse(errorPayload.rateLimited, magnetSanitized)).toThrow(expect.objectContaining({ code: "RATE_LIMITED" }));
        expect(() => parseWhatsLinkResponse(errorPayload.serverError, magnetSanitized)).toThrow(expect.objectContaining({ code: "SERVER_ERROR" }));
    });
});

describe("classifyWhatsLinkError (PG-4)", () => {
    it("prioritizes ABORTED and CIRCUIT_OPEN with countdown seconds", () => {
        expect(classifyWhatsLinkError({ code: "ABORTED" })).toEqual({
            code: "ABORTED",
            message: "已取消查询",
            retryable: false,
        });
        expect(classifyWhatsLinkError({ name: "AbortError" }).code).toBe("ABORTED");
        expect(classifyWhatsLinkError({ code: "CIRCUIT_OPEN", details: { remainingSeconds: 12.2 } })).toEqual({
            code: "CIRCUIT_OPEN",
            message: "whatslink.info 暂时熔断，请 13 秒后再试",
            retryable: true,
            remainingSeconds: 13,
        });
        expect(classifyWhatsLinkError({ code: "CIRCUIT_OPEN" })).toEqual({
            code: "CIRCUIT_OPEN",
            message: "whatslink.info 暂时熔断，请稍后再试",
            retryable: true,
        });
    });

    it("reclassifies HTTP 5xx tagged NETWORK_ERROR by http-service as SERVER_ERROR", () => {
        expect(classifyWhatsLinkError({ code: "NETWORK_ERROR", details: { status: 502 } })).toEqual({
            code: "SERVER_ERROR",
            message: "WhatsLink 服务暂时不可用，请稍后重试",
            retryable: true,
            status: 502,
        });
        expect(classifyWhatsLinkError({ code: "NETWORK_ERROR", details: { status: 429 } })).toMatchObject({
            code: "RATE_LIMITED",
            retryable: true,
            status: 429,
        });
        expect(classifyWhatsLinkError({ code: "INVALID_RESPONSE", details: { status: 400 } })).toMatchObject({
            code: "INVALID_LINK",
            retryable: false,
            status: 400,
        });
    });

    it("falls back to semantic error codes and NETWORK_ERROR", () => {
        expect(classifyWhatsLinkError({ code: "TIMEOUT" })).toMatchObject({ code: "TIMEOUT", retryable: true });
        expect(classifyWhatsLinkError({ code: "RATE_LIMITED" })).toMatchObject({ code: "RATE_LIMITED", retryable: true });
        expect(classifyWhatsLinkError({ code: "INVALID_LINK" })).toMatchObject({ code: "INVALID_LINK", retryable: false });
        expect(classifyWhatsLinkError({ code: "SERVER_ERROR" })).toMatchObject({ code: "SERVER_ERROR", retryable: true });
        expect(classifyWhatsLinkError({ code: "CF_BLOCKED" })).toMatchObject({ code: "NETWORK_ERROR", retryable: true });
    });
});

describe("formatters", () => {
    it("formats bytes and file types", () => {
        expect(formatWhatsLinkBytes(0)).toBe("0 B");
        expect(formatWhatsLinkBytes(276445467)).toBe("263.64 MB");
        expect(formatWhatsLinkBytes(1024)).toBe("1.00 KB");
        expect(formatWhatsLinkBytes(2 * 1024 ** 3)).toBe("2.00 GB");
        expect(formatWhatsLinkFileType("video", "FILE")).toBe("视频");
        expect(formatWhatsLinkFileType("folder", "FOLDER")).toBe("文件夹");
        expect(formatWhatsLinkFileType("", "UNKNOWN")).toBe("未知类型");
    });
});
