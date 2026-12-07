import { createHash, generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createClipboardWriter } from "../src/platform/browser/file-actions.js";
import { CacheService } from "../src/services/cache-service.js";
import { DiagnosticsService } from "../src/services/diagnostics-service.js";
import { ExternalUrlPolicy } from "../src/services/external-url-policy.js";
import { HttpService } from "../src/services/http-service.js";
import {
    buildPotPlayerCommand,
    decodeM115Payload,
    encodeM115Payload,
    request115DirectUrl,
    sanitize115DirectUserAgent,
} from "../src/integrations/one115/direct-url.js";

function md5Hex(input) {
    return createHash("md5").update(String(input)).digest("hex").toLowerCase();
}

function b64UrlToBigInt(value) {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Buffer.from(base64, "base64");
    return BigInt(`0x${bytes.toString("hex")}`);
}

function modPow(base, exp, mod) {
    let result = 1n;
    let x = base % mod;
    let e = exp;
    while (e > 0n) {
        if (e & 1n) result = (result * x) % mod;
        x = (x * x) % mod;
        e >>= 1n;
    }
    return result;
}

const KEY_TABLE = [
    240, 229, 105, 174, 191, 220, 191, 138, 26, 69, 232, 190, 125, 166, 115, 184,
    222, 143, 231, 196, 69, 218, 134, 196, 155, 100, 139, 20, 106, 180, 241, 170,
    56, 1, 53, 158, 38, 105, 44, 134, 0, 107, 79, 165, 54, 52, 98, 166,
    42, 150, 104, 24, 242, 74, 253, 189, 107, 151, 143, 77, 143, 137, 19, 183,
    108, 142, 147, 237, 14, 13, 72, 62, 215, 47, 136, 216, 254, 254, 126, 134,
    80, 149, 79, 209, 235, 131, 38, 52, 219, 102, 123, 156, 126, 157, 122, 129,
    50, 234, 182, 51, 222, 58, 169, 89, 52, 102, 59, 170, 186, 129, 96, 72,
    185, 213, 129, 156, 248, 108, 132, 119, 255, 84, 120, 38, 95, 190, 232, 30,
    54, 159, 52, 128, 92, 69, 44, 155, 118, 213, 27, 143, 204, 195, 184, 245,
];
const KEY_12_DEFAULT = [120, 6, 173, 76, 51, 134, 93, 24, 76, 1, 63, 70];

function deriveTestKey(length, seed) {
    if (!seed) return KEY_12_DEFAULT.slice();
    return Array.from({ length }, (_, i) => ((seed[i] + KEY_TABLE[length * i]) & 255) ^ KEY_TABLE[length * (length - 1 - i)]);
}

function xorBytes(bytes, key) {
    const head = bytes.length % 4;
    const out = [];
    for (let i = 0; i < head; i += 1) out.push(bytes[i] ^ key[i % key.length]);
    for (let i = head; i < bytes.length; i += 1) out.push(bytes[i] ^ key[(i - head) % key.length]);
    return out;
}

function serverDecryptClientData(base64Data, privExp, modulus) {
    const raw = Buffer.from(base64Data, "base64");
    const decrypted = [];
    for (let i = 0; i < raw.length; i += 128) {
        const block = BigInt(`0x${raw.subarray(i, i + 128).toString("hex")}`);
        let hex = modPow(block, privExp, modulus).toString(16);
        if (hex.length % 2) hex = `0${hex}`;
        const buf = Buffer.from(hex, "hex");
        const zeroIdx = buf.indexOf(0, 1);
        decrypted.push(...buf.subarray(zeroIdx + 1));
    }
    return decrypted;
}

function serverEncryptResponse(plainText, clientKey, serverSeed, privExp, modulus) {
    const plainBytes = [...Buffer.from(plainText, "utf8")];
    const step1 = xorBytes(plainBytes, deriveTestKey(4, clientKey));
    step1.reverse();
    const step2 = xorBytes(step1, deriveTestKey(12, serverSeed));
    const full = [...serverSeed.slice(0, 16), ...step2];
    const chunks = [];
    for (let i = 0; i < full.length; i += 117) {
        const slice = full.subarray ? full.subarray(i, i + 117) : full.slice(i, i + 117);
        const padded = new Array(128).fill(0);
        let pos = 128;
        for (let j = slice.length - 1; j >= 0; j -= 1) padded[--pos] = slice[j];
        padded[--pos] = 0;
        while (pos > 2) padded[--pos] = 0xff;
        padded[--pos] = 2;
        const hex = modPow(BigInt(`0x${Buffer.from(padded).toString("hex")}`), privExp, modulus).toString(16).padStart(256, "0");
        chunks.push(Buffer.from(hex, "hex"));
    }
    return Buffer.concat(chunks).toString("base64");
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("115 direct url protocol", () => {
    it("round-trips RSA-1024 + XOR + 32-char lowercase hex ASCII MD5 keys and uses fixed 12-byte upload key", () => {
        const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 1024 });
        const jwk = privateKey.export({ format: "jwk" });
        const pubJwk = publicKey.export({ format: "jwk" });
        const modulus = b64UrlToBigInt(jwk.n);
        const pubExp = b64UrlToBigInt(pubJwk.e);
        const privExp = b64UrlToBigInt(jwk.d);

        const timestampSec = 1733539200;
        const encoded = encodeM115Payload({ pickcode: "abc123xyz" }, timestampSec, {
            md5: value => md5Hex(value).toUpperCase(),
            rsaExponent: pubExp,
            rsaModulus: modulus,
        });

        const expectedAsciiKey = [...md5Hex(`!@###@#${timestampSec}DFDR@#@#`)].map(ch => ch.charCodeAt(0));
        expect(encoded.key).toEqual(expectedAsciiKey);
        expect(encoded.key).toHaveLength(32);

        const decryptedUpload = serverDecryptClientData(encoded.data, privExp, modulus);
        expect(decryptedUpload.slice(0, 16)).toEqual(expectedAsciiKey.slice(0, 16));
        const bodyAfterUploadXor = xorBytes(decryptedUpload.slice(16), KEY_12_DEFAULT);
        bodyAfterUploadXor.reverse();
        const plainUpload = Buffer.from(xorBytes(bodyAfterUploadXor, deriveTestKey(4, expectedAsciiKey))).toString("utf8");
        expect(JSON.parse(plainUpload)).toEqual({ pickcode: "abc123xyz" });

        const serverSeed = Array.from({ length: 16 }, (_, i) => (i * 17 + 3) & 255);
        const responseJson = JSON.stringify({
            "1001": { file_name: "测试影片.mp4", url: { url: "https://cdn.example.115.com/video.mp4?token=1" } },
        });
        const encryptedResponse = serverEncryptResponse(responseJson, encoded.key, serverSeed, privExp, modulus);
        const decoded = decodeM115Payload(encryptedResponse, encoded.key, {
            rsaExponent: pubExp,
            rsaModulus: modulus,
        });
        expect(JSON.parse(decoded)).toEqual(JSON.parse(responseJson));
    });

    it("requests proapi downurl with a single shared unix second timestamp and retryCount 0", async () => {
        const timestampSec = 1733539999;
        const request = vi.fn(async options => {
            expect(options.url).toBe(`https://proapi.115.com/app/chrome/downurl?t=${timestampSec}`);
            expect(options.method).toBe("POST");
            expect(options.retryCount).toBe(0);
            expect(options.urlPolicy).toEqual({ trustClass: "builtin-public", hosts: ["115.com"] });
            const params = new URLSearchParams(options.body);
            expect(params.get("data")).toBeTruthy();
            return { data: { state: true, data: "mock-encrypted" } };
        });

        const decodeSpy = vi.fn(() => JSON.stringify({
            "99": { url: { url: "https://cdn.115.com/stream/file.mp4?t=1" } },
        }));
        const directUrl = await request115DirectUrl({ request }, "pick1234", {
            timestampSec,
            md5: md5Hex,
            decodePayload: decodeSpy,
            userAgent: 'Mozilla/5.0 115Browser/27.0 Chromium/108.0 "quoted"',
        });

        expect(directUrl).toBe("https://cdn.115.com/stream/file.mp4?t=1");
        expect(request.mock.calls[0][0].headers["User-Agent"]).toBe("Mozilla/5.0 quoted");
        expect(decodeSpy).toHaveBeenCalledWith("mock-encrypted", expect.any(Array));
    });

    it("rejects invalid pickCodes with UNSUPPORTED and missing md5 with MISSING_DEPENDENCY", async () => {
        const request = vi.fn();
        for (const badCode of ["", "   ", "bad pick", "../etc", 'a"b', "a&b=1", null]) {
            await expect(request115DirectUrl({ request }, badCode, { md5: md5Hex })).rejects.toMatchObject({
                name: "JhsError",
                code: "UNSUPPORTED",
            });
        }
        vi.stubGlobal("md5", undefined);
        await expect(request115DirectUrl({ request }, "pick1234")).rejects.toMatchObject({
            name: "JhsError",
            code: "MISSING_DEPENDENCY",
        });
        expect(request).not.toHaveBeenCalled();
    });

    it("sanitizes UA and title against command injection in PotPlayer command", () => {
        const ua = sanitize115DirectUserAgent('Mozilla/5.0 115Browser/25.0.1 Chromium/100.0 "evil"\r\n/exec=1');
        expect(ua).toBe("Mozilla/5.0 evil /exec=1");
        expect(ua).not.toContain('"');
        expect(ua).not.toMatch(/[\r\n]/);

        const command = buildPotPlayerCommand("https://cdn.115.com/a b/c@d#e.mp4?x=1%202%zz", {
            userAgent: 'UA"bad\nline',
            title: 'Movie "Title"\r\n/next',
        });
        expect(command).toBe(
            'potplayer://https://cdn.115.com/a%20b/c%40d%23e.mp4?x=1%202%25zz /user_agent="UA bad line" /referer="https://115.com/" /title="Movie Title /next"',
        );

        const noTitleCommand = buildPotPlayerCommand("https://cdn.115.com/v.mp4", {
            userAgent: "UA\\slash\x00\x1f\x7fEnd",
            title: "\"\\\x00\x07",
        });
        expect(noTitleCommand).toBe('potplayer://https://cdn.115.com/v.mp4 /user_agent="UA slash End" /referer="https://115.com/"');
        for (const badUrl of ["", "not-a-url", "file:///tmp/video.mp4", "potplayer://cdn.115.com/v.mp4"]) {
            expect(() => buildPotPlayerCommand(badUrl)).toThrow(/直链/);
        }
    });

    it("reuses globalThis.md5 with shared unix-second timestamp and never writes direct URLs to cache or diagnostics", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-07T01:02:03.900Z"));
        const expectedTs = Math.floor(Date.now() / 1000);
        const md5Spy = vi.fn(md5Hex);
        vi.stubGlobal("md5", md5Spy);

        const cache = new CacheService();
        const cacheGetSpy = vi.spyOn(cache, "get");
        const cacheSetSpy = vi.spyOn(cache, "set");
        const diagnostics = new DiagnosticsService();
        const urlPolicy = new ExternalUrlPolicy();
        const secretDirectUrl = "https://cdn.115.com/private-stream/token-secret-xyz/movie.mp4?k=secret";
        const http = new HttpService(
            {
                request: async () => ({
                    status: 200,
                    finalUrl: `https://proapi.115.com/app/chrome/downurl?t=${expectedTs}`,
                    data: { state: true, data: "encrypted-payload" },
                }),
            },
            urlPolicy,
            { diagnostics, cache },
        );

        try {
            const directUrl = await request115DirectUrl(http, "pick_shared_ts", {
                decodePayload: () => JSON.stringify({ "1": { url: { url: secretDirectUrl } } }),
            });
            expect(directUrl).toBe(secretDirectUrl);
            expect(md5Spy).toHaveBeenCalledWith(`!@###@#${expectedTs}DFDR@#@#`);
            expect(cacheGetSpy).not.toHaveBeenCalled();
            expect(cacheSetSpy).not.toHaveBeenCalled();
            expect(JSON.stringify(diagnostics.exportSnapshot())).not.toContain(secretDirectUrl);
            expect(JSON.stringify(diagnostics.exportSnapshot())).not.toContain("token-secret-xyz");
        } finally {
            vi.useRealTimers();
        }
    });

    it("rejects malformed md5 digests, ciphertexts, and server error responses", async () => {
        expect(() => encodeM115Payload({ pickcode: "abc123" }, 1733539200, { md5: () => "invalid-digest" })).toThrow(/MD5/);
        expect(() => decodeM115Payload("not-valid-base64!!!", [1, 2, 3])).toThrow(/Base64/);
        expect(() => decodeM115Payload(Buffer.from("short").toString("base64"), [1, 2, 3])).toThrow(/长度无效/);

        const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 1024 });
        const jwk = privateKey.export({ format: "jwk" });
        const pubJwk = publicKey.export({ format: "jwk" });
        const modulus = b64UrlToBigInt(jwk.n);
        const pubExp = b64UrlToBigInt(pubJwk.e);
        const privExp = b64UrlToBigInt(jwk.d);
        const shortPlain = serverEncryptResponse("", Array(32).fill(48), [1, 2, 3], privExp, modulus);
        expect(() => decodeM115Payload(shortPlain, Array(32).fill(48), { rsaExponent: pubExp, rsaModulus: modulus })).toThrow(/密钥头缺失/);

        const authFail = vi.fn(async () => ({ data: { state: false, error: "请先登录 115" } }));
        await expect(request115DirectUrl({ request: authFail }, "pick1", { md5: md5Hex })).rejects.toMatchObject({ code: "AUTH_REQUIRED" });

        const opFail = vi.fn(async () => ({ data: { state: false, msg: "文件不存在" } }));
        await expect(request115DirectUrl({ request: opFail }, "pick1", { md5: md5Hex })).rejects.toMatchObject({ code: "OPERATION_FAILED" });

        const emptyData = vi.fn(async () => ({ data: { state: true, data: "" } }));
        await expect(request115DirectUrl({ request: emptyData }, "pick1", { md5: md5Hex })).rejects.toMatchObject({ code: "INVALID_RESPONSE" });

        const badJson = vi.fn(async () => ({ data: { state: true, data: "enc" } }));
        await expect(request115DirectUrl({ request: badJson }, "pick1", { md5: md5Hex, decodePayload: () => "{bad-json" })).rejects.toMatchObject({ code: "PARSE_ERROR" });

        const missingUrl = vi.fn(async () => ({ data: { state: true, data: "enc" } }));
        await expect(request115DirectUrl({ request: missingUrl }, "pick1", { md5: md5Hex, decodePayload: () => JSON.stringify({ "1": {} }) })).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    });
});

describe("clipboard writeRaw", () => {
    it("prefers gmSetClipboard without emitting toast notifications", async () => {
        const info = vi.fn();
        const error = vi.fn();
        const logError = vi.fn();
        const gmSetClipboard = vi.fn();
        const writer = createClipboardWriter({ info, error }, { error: logError }, { gmSetClipboard });

        await expect(writer.writeRaw("potplayer://raw")).resolves.toBe(true);
        expect(gmSetClipboard).toHaveBeenCalledWith("potplayer://raw");
        expect(info).not.toHaveBeenCalled();
        expect(error).not.toHaveBeenCalled();
        expect(logError).not.toHaveBeenCalled();
    });

    it("falls back silently when gmSetClipboard throws and keeps copyText contract intact", async () => {
        const info = vi.fn();
        const error = vi.fn();
        const logError = vi.fn();
        const writeText = vi.fn().mockResolvedValue();
        vi.stubGlobal("navigator", { clipboard: { writeText } });
        const gmSetClipboard = vi.fn(() => { throw new Error("gm unavailable"); });
        const writer = createClipboardWriter({ info, error }, { error: logError }, { gmSetClipboard });

        await expect(writer.writeRaw("raw-text")).resolves.toBe(true);
        expect(logError).toHaveBeenCalledOnce();
        expect(writeText).toHaveBeenCalledWith("raw-text");
        expect(info).not.toHaveBeenCalled();
        expect(error).not.toHaveBeenCalled();

        await expect(writer("番号", "ABC-123")).resolves.toBe(true);
        expect(info).toHaveBeenCalledWith("番号已复制");
    });
});
