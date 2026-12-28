// @ts-check
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import {
    classifyWhatsLinkError,
    createWhatsLinkError,
    formatWhatsLinkBytes,
    formatWhatsLinkFileType,
    isSafeHttpsImageUrl,
    isWhatsLinkSupportedResource,
    parseWhatsLinkResponse,
    pickWhatsLinkDiagnosticFields,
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

    it("sanitizes valid ed2k file links, strips optional tail fields, and rejects smuggling", () => {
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

        // Mandatory smuggling vector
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

        // Reject ASCII control characters (raw and percent-encoded)
        expect(sanitizeWhatsLinkInput(`ed2k://|file|test.mp4\n|1024|${md4Lower}|/`)).toMatchObject({ ok: false, reason: "INVALID_ED2K" });
        expect(sanitizeWhatsLinkInput(`ed2k://|file|%00|1024|${md4Lower}|/`)).toMatchObject({ ok: false, reason: "INVALID_ED2K" });
        expect(sanitizeWhatsLinkInput(`ed2k://|file|test%0Amp4|1024|${md4Lower}|/`)).toMatchObject({ ok: false, reason: "INVALID_ED2K" });
        expect(sanitizeWhatsLinkInput(`ed2k://|file|test%0Dmp4|1024|${md4Lower}|/`)).toMatchObject({ ok: false, reason: "INVALID_ED2K" });

        // Reject malformed percent-encoding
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

    it("accepts cross-realm plain objects from vm contexts", () => {
        const crossRealm = vm.runInNewContext(`(${JSON.stringify(screenshotsOk)})`);
        const result = parseWhatsLinkResponse(crossRealm, magnetSanitized, { status: 200 });
        expect(result.status).toBe("screenshots");
        expect(result.name).toBe("Big Buck Bunny");
        expect(result.screenshots).toHaveLength(5);
    });

    it("throws structured errors with redacted diagnostic metadata for non-plain payloads and synthetic error strings", () => {
        expect(() => parseWhatsLinkResponse(null, magnetSanitized)).toThrow(expect.objectContaining({
            code: "SERVER_ERROR",
            reason: "non_object",
            payloadType: "object",
            isNull: true,
            protoKind: "null",
        }));
        expect(() => parseWhatsLinkResponse([], magnetSanitized, { status: 200 })).toThrow(expect.objectContaining({
            code: "SERVER_ERROR",
            reason: "non_object",
            status: 200,
            payloadType: "object",
            isNull: false,
            protoKind: "other",
        }));
        expect(() => parseWhatsLinkResponse("raw-body", magnetSanitized, { status: 200 })).toThrow(expect.objectContaining({
            code: "SERVER_ERROR",
            reason: "non_object",
            status: 200,
            payloadType: "string",
            isNull: false,
            protoKind: "other",
        }));
        const taggedObject = Object.defineProperty({}, Symbol.toStringTag, { value: "Custom" });
        expect(() => parseWhatsLinkResponse(taggedObject, magnetSanitized)).toThrow(expect.objectContaining({
            code: "SERVER_ERROR",
            reason: "non_object",
            payloadType: "object",
            isNull: false,
            protoKind: "object",
        }));
        const crossRealmTagged = vm.runInNewContext('Object.defineProperty({}, Symbol.toStringTag, { value: "Foreign" })');
        expect(() => parseWhatsLinkResponse(crossRealmTagged, magnetSanitized)).toThrow(expect.objectContaining({
            code: "SERVER_ERROR",
            reason: "non_object",
            payloadType: "object",
            isNull: false,
            protoKind: "cross-realm-object",
        }));
        const doubleNullProto = Object.create(Object.create(null));
        expect(() => parseWhatsLinkResponse(doubleNullProto, magnetSanitized)).toThrow(expect.objectContaining({
            code: "SERVER_ERROR",
            reason: "non_object",
            payloadType: "object",
            isNull: false,
            protoKind: "other",
        }));
        // Synthetic negative fixtures (not L1 captures)
        expect(() => parseWhatsLinkResponse(errorPayload.rateLimited, magnetSanitized, { status: 200 })).toThrow(expect.objectContaining({
            code: "RATE_LIMITED",
            reason: "rate_limited",
            status: 200,
            hasErrorField: true,
        }));
        expect(() => parseWhatsLinkResponse(errorPayload.serverError, magnetSanitized, { status: 200 })).toThrow(expect.objectContaining({
            code: "SERVER_ERROR",
            reason: "remote_error",
            status: 200,
            hasErrorField: true,
        }));
    });
});

describe("createWhatsLinkError", () => {
    it("filters diagnostic metadata through strict allowlists", () => {
        const sanitizedErr = createWhatsLinkError("SERVER_ERROR", "failed", /** @type {any} */ ({
            retryable: true,
            status: 302,
            reason: "http_redirect",
            payloadType: "string",
            isNull: false,
            hasErrorField: false,
            protoKind: "other",
            remainingSeconds: 10,
            body: "secret-response-body",
            url: "https://whatslink.info/api/v1/link?url=secret",
        }));
        expect(sanitizedErr.status).toBe(302);
        expect(sanitizedErr.reason).toBe("http_redirect");
        expect(sanitizedErr.payloadType).toBe("string");
        expect(sanitizedErr.isNull).toBe(false);
        expect(sanitizedErr.hasErrorField).toBe(false);
        expect(sanitizedErr.protoKind).toBe("other");
        expect(sanitizedErr.remainingSeconds).toBe(10);
        expect(/** @type {any} */ (sanitizedErr).body).toBeUndefined();
        expect(/** @type {any} */ (sanitizedErr).url).toBeUndefined();

        const rejected = createWhatsLinkError("SERVER_ERROR", "failed", /** @type {any} */ ({
            status: 999,
            reason: "arbitrary_body_leak",
            payloadType: "not-a-js-type",
            isNull: "yes",
            hasErrorField: 1,
            protoKind: "evil",
        }));
        expect(rejected.status).toBeUndefined();
        expect(rejected.reason).toBeUndefined();
        expect(rejected.payloadType).toBeUndefined();
        expect(rejected.isNull).toBeUndefined();
        expect(rejected.hasErrorField).toBeUndefined();
        expect(rejected.protoKind).toBeUndefined();
    });

    it("rejects non-number status coercion, inherited properties, throwing getters, and null meta", () => {
        expect(pickWhatsLinkDiagnosticFields({ status: [200] }).status).toBeUndefined();
        expect(pickWhatsLinkDiagnosticFields({ status: "302" }).status).toBeUndefined();
        expect(pickWhatsLinkDiagnosticFields({ status: " 200 " }).status).toBeUndefined();
        expect(pickWhatsLinkDiagnosticFields({ status: { valueOf: () => 200 } }).status).toBeUndefined();
        expect(pickWhatsLinkDiagnosticFields({ status: 200 }).status).toBe(200);

        const inherited = Object.create({
            reason: "http_redirect",
            payloadType: "string",
            isNull: false,
            hasErrorField: true,
            protoKind: "other",
            status: 302,
        });
        expect(pickWhatsLinkDiagnosticFields(inherited)).toEqual({});

        const hostile = {};
        Object.defineProperty(hostile, "reason", {
            get() {
                throw new Error("getter boom");
            },
        });
        Object.defineProperty(hostile, "details", {
            get() {
                throw new Error("details boom");
            },
        });
        expect(pickWhatsLinkDiagnosticFields(hostile)).toEqual({});
        expect(classifyWhatsLinkError(hostile)).toEqual({
            code: "NETWORK_ERROR",
            message: "无法连接 WhatsLink 服务，请检查网络或代理设置",
            retryable: true,
            reason: "network_error",
        });

        const nullMetaErr = createWhatsLinkError("SERVER_ERROR", "msg", /** @type {any} */ (null));
        expect(nullMetaErr).toMatchObject({
            code: "SERVER_ERROR",
            message: "msg",
            retryable: true,
        });
    });
});

describe("classifyWhatsLinkError", () => {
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
            reason: "circuit_open",
        });
        expect(classifyWhatsLinkError({ code: "CIRCUIT_OPEN" })).toEqual({
            code: "CIRCUIT_OPEN",
            message: "whatslink.info 暂时熔断，请稍后再试",
            retryable: true,
            reason: "circuit_open",
        });
    });

    it("reclassifies HTTP 5xx tagged NETWORK_ERROR by http-service as SERVER_ERROR", () => {
        expect(classifyWhatsLinkError({ code: "NETWORK_ERROR", details: { status: 502 } })).toEqual({
            code: "SERVER_ERROR",
            message: "WhatsLink 服务暂时不可用，请稍后重试",
            retryable: true,
            status: 502,
            reason: "http_5xx",
        });
        expect(classifyWhatsLinkError({ code: "NETWORK_ERROR", details: { status: 429 } })).toMatchObject({
            code: "RATE_LIMITED",
            retryable: true,
            status: 429,
            reason: "rate_limited",
        });
        expect(classifyWhatsLinkError({ code: "INVALID_RESPONSE", details: { status: 400 } })).toMatchObject({
            code: "INVALID_LINK",
            retryable: false,
            status: 400,
            reason: "invalid_link",
        });
    });

    it("falls back to semantic error codes and NETWORK_ERROR while preserving allowlisted diagnostics", () => {
        expect(classifyWhatsLinkError({ code: "TIMEOUT" })).toMatchObject({ code: "TIMEOUT", retryable: true, reason: "timeout" });
        expect(classifyWhatsLinkError({ code: "RATE_LIMITED" })).toMatchObject({ code: "RATE_LIMITED", retryable: true, reason: "rate_limited" });
        expect(classifyWhatsLinkError({ code: "INVALID_LINK" })).toMatchObject({ code: "INVALID_LINK", retryable: false, reason: "invalid_link" });
        expect(classifyWhatsLinkError({ code: "SERVER_ERROR" })).toEqual({
            code: "SERVER_ERROR",
            message: "WhatsLink 服务暂时不可用，请稍后重试",
            retryable: true,
        });
        expect(classifyWhatsLinkError({
            code: "SERVER_ERROR",
            status: 302,
            reason: "http_redirect",
            payloadType: "string",
            isNull: false,
            hasErrorField: false,
            protoKind: "other",
            body: "secret-body",
        })).toEqual({
            code: "SERVER_ERROR",
            message: "WhatsLink 服务暂时不可用，请稍后重试",
            retryable: true,
            status: 302,
            reason: "http_redirect",
            payloadType: "string",
            isNull: false,
            hasErrorField: false,
            protoKind: "other",
        });
        expect(classifyWhatsLinkError({ code: "CF_BLOCKED" })).toMatchObject({ code: "NETWORK_ERROR", retryable: true, reason: "network_error" });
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
