// @ts-check

import { JhsError } from "../../core/jhs-error.js";

// shortcut: relies on 115 chrome downurl protocol, fallback to official 115vod when upstream changes
const DIRECT_URL_ENDPOINT = "https://proapi.115.com/app/chrome/downurl";
const DIRECT_URL_POLICY = Object.freeze({ trustClass: "builtin-public", hosts: ["115.com"] });
const PICKCODE_PATTERN = /^[a-z0-9_-]{2,64}$/i;

const RSA_MODULUS = BigInt(
    "0x8686980c0f5a24c4b9d43020cd2c22703ff3f450756529058b1cf88f09b86021"
    + "36477198a6e2683149659bd122c33592fdb5ad47944ad1ea4d36c6b172aad633"
    + "8c3bb6ac6227502d010993ac967d1aef00f0c8e038de2e4d3bc2ec368af2e9f1"
    + "0a6f1eda4f7262f136420c07c331b871bf139f74f3010e3c4fe57df3afb71683",
);
const RSA_EXPONENT = 0x10001n;

const M115_KEY_TABLE = [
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
const KEY_4_DEFAULT = [41, 35, 33, 94];
const KEY_12_DEFAULT = [120, 6, 173, 76, 51, 134, 93, 24, 76, 1, 63, 70];

/** @param {bigint} base @param {bigint} exponent @param {bigint} modulus */
function modPow(base, exponent, modulus) {
    let result = 1n;
    let current = base % modulus;
    let exp = exponent;
    while (exp > 0n) {
        if (exp & 1n) result = (result * current) % modulus;
        current = (current * current) % modulus;
        exp >>= 1n;
    }
    return result;
}

/** @param {number[]} bytes */
function bytesToHex(bytes) {
    return bytes.map((byte) => Number(byte).toString(16).padStart(2, "0")).join("");
}

/** @param {string} hex */
function hexToBytes(hex) {
    const bytes = [];
    for (let index = 0; index < hex.length; index += 2) {
        bytes.push(parseInt(hex.slice(index, index + 2), 16));
    }
    return bytes;
}

/** @param {bigint} value */
function bigIntToBytes(value) {
    const raw = value.toString(16);
    return hexToBytes(raw.length % 2 ? `0${raw}` : raw);
}

/** @param {number[]} chunk @param {bigint} exponent @param {bigint} modulus */
function rsaEncryptBlock(chunk, exponent, modulus) {
    const block = new Array(128).fill(0);
    let cursor = block.length;
    for (let index = chunk.length - 1; index >= 0; index -= 1) {
        block[--cursor] = chunk[index];
    }
    block[--cursor] = 0;
    while (cursor > 2) block[--cursor] = 255;
    block[--cursor] = 2;
    return modPow(BigInt(`0x${bytesToHex(block)}`), exponent, modulus).toString(16).padStart(256, "0");
}

/** @param {number[]} chunk @param {bigint} exponent @param {bigint} modulus */
function rsaDecryptBlock(chunk, exponent, modulus) {
    const block = bigIntToBytes(modPow(BigInt(`0x${bytesToHex(chunk)}`), exponent, modulus));
    let separator = 1;
    while (separator < block.length && block[separator] !== 0) separator += 1;
    if (separator >= block.length) {
        throw new JhsError("PARSE_ERROR", "115 直链响应分组解密失败", { source: "one115" });
    }
    return block.slice(separator + 1);
}

/** @param {number} length @param {number[] | null} seed */
function deriveXorKey(length, seed) {
    if (!seed) return (length === 12 ? KEY_12_DEFAULT : KEY_4_DEFAULT).slice();
    return Array.from(
        { length },
        (_, index) => ((seed[index] + M115_KEY_TABLE[length * index]) & 255) ^ M115_KEY_TABLE[length * (length - 1 - index)],
    );
}

/** @param {number[]} bytes @param {number[]} key */
function xorBytes(bytes, key) {
    const head = bytes.length % 4;
    const output = [];
    for (let index = 0; index < head; index += 1) output.push(bytes[index] ^ key[index % key.length]);
    for (let index = head; index < bytes.length; index += 1) output.push(bytes[index] ^ key[(index - head) % key.length]);
    return output;
}

/** @param {number[]} bytes @param {number[]} key */
function symEncode(bytes, key) {
    const pass1 = xorBytes(bytes, deriveXorKey(4, key));
    pass1.reverse();
    return xorBytes(pass1, deriveXorKey(12, null));
}

/** @param {number[]} bytes @param {number[]} key @param {number[]} responseKey */
function symDecode(bytes, key, responseKey) {
    const pass1 = xorBytes(bytes, deriveXorKey(12, responseKey));
    pass1.reverse();
    return xorBytes(pass1, deriveXorKey(4, key));
}

/** Validate a 115 pickCode before encoding or requesting a direct URL. @param {unknown} pickCode */
export function assertValid115PickCode(pickCode) {
    const normalized = typeof pickCode === "string" ? pickCode.trim() : "";
    if (!PICKCODE_PATTERN.test(normalized)) {
        throw new JhsError("UNSUPPORTED", "115 pickcode 无效", { source: "one115" });
    }
    return normalized;
}

/** Derive the 32-byte ASCII hex MD5 key required by 115 direct-url requests. @param {number} timestampSec @param {{md5?: (input: string) => string}} [options] */
export function deriveM115Md5KeyBytes(timestampSec, options = {}) {
    const md5Fn = options.md5 ?? /** @type {any} */ (globalThis).md5;
    if (typeof md5Fn !== "function") {
        throw new JhsError("MISSING_DEPENDENCY", "缺少 MD5 运行时，无法请求 115 直链", { source: "one115" });
    }
    const digestHex = String(md5Fn(`!@###@#${timestampSec}DFDR@#@#`) ?? "").trim().toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(digestHex)) {
        throw new JhsError("MISSING_DEPENDENCY", "MD5 运行时返回无效摘要", { source: "one115" });
    }
    return [...digestHex].map((ch) => ch.charCodeAt(0));
}

/** Encode a 115 direct-url request payload using RSA-1024 + XOR + MD5. @param {unknown} payload @param {number} [timestampSec] @param {{md5?: (input: string) => string, rsaExponent?: bigint, rsaModulus?: bigint}} [options] */
export function encodeM115Payload(payload, timestampSec = Math.floor(Date.now() / 1000), options = {}) {
    const key = deriveM115Md5KeyBytes(timestampSec, options);
    const text = typeof payload === "string" ? payload : JSON.stringify(payload);
    const plainBytes = Array.from(new TextEncoder().encode(text));
    const fullBytes = key.slice(0, 16).concat(symEncode(plainBytes, key));
    const exponent = options.rsaExponent ?? RSA_EXPONENT;
    const modulus = options.rsaModulus ?? RSA_MODULUS;
    let encryptedHex = "";
    for (let offset = 0; offset < fullBytes.length; offset += 117) {
        encryptedHex += rsaEncryptBlock(fullBytes.slice(offset, offset + 117), exponent, modulus);
    }
    const binary = hexToBytes(encryptedHex).map((byte) => String.fromCharCode(byte)).join("");
    return { data: btoa(binary), key, timestampSec };
}

/** Decode a 115 direct-url encrypted response payload. @param {string} encodedData @param {number[]} key @param {{rsaExponent?: bigint, rsaModulus?: bigint}} [options] */
export function decodeM115Payload(encodedData, key, options = {}) {
    let rawBytes;
    try {
        const binary = atob(String(encodedData || "").trim());
        rawBytes = [...binary].map((ch) => ch.charCodeAt(0));
    } catch (cause) {
        throw new JhsError("PARSE_ERROR", "115 直链响应 Base64 解码失败", { source: "one115", cause });
    }
    if (!rawBytes.length || rawBytes.length % 128 !== 0) {
        throw new JhsError("PARSE_ERROR", "115 直链响应密文长度无效", { source: "one115" });
    }
    const exponent = options.rsaExponent ?? RSA_EXPONENT;
    const modulus = options.rsaModulus ?? RSA_MODULUS;
    /** @type {number[]} */
    const decrypted = [];
    for (let offset = 0; offset < rawBytes.length; offset += 128) {
        decrypted.push(...rsaDecryptBlock(rawBytes.slice(offset, offset + 128), exponent, modulus));
    }
    if (decrypted.length < 16) {
        throw new JhsError("PARSE_ERROR", "115 直链响应密钥头缺失", { source: "one115" });
    }
    const plainBytes = symDecode(decrypted.slice(16), key, decrypted.slice(0, 16));
    return new TextDecoder().decode(Uint8Array.from(plainBytes));
}

/** Strip browser-specific tokens and dangerous shell/command characters from User-Agent. @param {unknown} [userAgent] */
export function sanitize115DirectUserAgent(userAgent = globalThis.navigator?.userAgent ?? "") {
    let value = String(userAgent ?? "");
    if (/\b115Browser\//i.test(value)) {
        value = value.replace(/\s*115Browser\/[^\s]+/gi, "").replace(/\s*Chromium\/[^\s]+/gi, "");
    }
    return value.replace(/["\\\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim();
}

/** Encode a direct URL and sanitize UA/title for PotPlayer clipboard command invocation. @param {string} directUrl @param {{userAgent?: unknown, title?: unknown}} [options] */
export function buildPotPlayerCommand(directUrl, options = {}) {
    let parsed;
    try {
        parsed = new URL(String(directUrl ?? "").trim());
    } catch (cause) {
        throw new JhsError("INVALID_URL", "115 直链地址无效", { source: "one115", cause });
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new JhsError("INVALID_URL", "115 直链协议无效", { source: "one115" });
    }
    const encodedUrl = parsed.href
        .replace(/%(?![0-9A-Fa-f]{2})/g, "%25")
        .replace(/@/g, "%40")
        .replace(/#/g, "%23")
        .replace(/\s/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`)
        .replace(/[^\x20-\x7e]/g, (ch) => encodeURIComponent(ch));
    const cleanUa = sanitize115DirectUserAgent(options.userAgent);
    const cleanTitle = String(options.title ?? "").replace(/["\\\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim();
    return [
        `potplayer://${encodedUrl}`,
        `/user_agent="${cleanUa}"`,
        '/referer="https://115.com/"',
        cleanTitle ? `/title="${cleanTitle}"` : "",
    ].filter(Boolean).join(" ");
}

/** @param {unknown} value */
function parseJsonResponse(value) {
    if (typeof value !== "string") return value;
    try {
        return JSON.parse(value);
    } catch (cause) {
        throw new JhsError("PARSE_ERROR", "115 直链返回异常响应", { source: "one115", cause });
    }
}

/** Request a temporary direct playback URL from 115 proapi without caching or logging the URL.
 * @param {{request: (options: Record<string, any>, scope?: any) => Promise<any>}} http
 * @param {string} pickCode
 * @param {{scope?: any, timestampSec?: number, md5?: (input: string) => string, userAgent?: unknown, decodePayload?: (encoded: string, key: number[]) => string}} [options]
 */
export async function request115DirectUrl(http, pickCode, options = {}) {
    const cleanPickCode = assertValid115PickCode(pickCode);
    const timestampSec = Number.isSafeInteger(options.timestampSec) ? Number(options.timestampSec) : Math.floor(Date.now() / 1000);
    const { data, key } = encodeM115Payload({ pickcode: cleanPickCode }, timestampSec, { md5: options.md5 });
    const userAgent = sanitize115DirectUserAgent(options.userAgent);
    const headers = {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: "https://115.com/",
        ...(userAgent ? { "User-Agent": userAgent } : {}),
    };
    const response = await http.request({
        providerId: "one115",
        capability: "file.directUrl",
        method: "POST",
        url: `${DIRECT_URL_ENDPOINT}?t=${timestampSec}`,
        body: new URLSearchParams({ data }).toString(),
        headers,
        responseType: "json",
        retryCount: 0,
        urlPolicy: DIRECT_URL_POLICY,
    }, options.scope);
    const payload = /** @type {any} */ (parseJsonResponse(response?.data));
    if (!payload || !payload.state) {
        const message = String(payload?.msg || payload?.error || payload?.error_msg || `errno:${payload?.errno || 0}`);
        const code = /未登录|请登录|登录|login|sign|授权|过期|token|cookie|auth|expire/i.test(message) ? "AUTH_REQUIRED" : "OPERATION_FAILED";
        throw new JhsError(code, message, { source: "one115" });
    }
    if (typeof payload.data !== "string" || !payload.data.trim()) {
        throw new JhsError("INVALID_RESPONSE", "115 未返回直链加密数据", { source: "one115" });
    }
    let decoded;
    try {
        const decode = options.decodePayload ?? ((encoded, keyBytes) => decodeM115Payload(encoded, keyBytes));
        decoded = JSON.parse(decode(payload.data, key));
    } catch (cause) {
        if (cause instanceof JhsError) throw cause;
        throw new JhsError("PARSE_ERROR", "115 直链结果 JSON 解析失败", { source: "one115", cause });
    }
    const entries = decoded && typeof decoded === "object" ? Object.values(decoded) : [];
    const directUrl = entries.find((/** @type {any} */ entry) => typeof entry?.url?.url === "string" && entry.url.url.trim())?.url?.url?.trim() || "";
    if (!directUrl) {
        throw new JhsError("INVALID_RESPONSE", "115 未返回可播放直链", { source: "one115" });
    }
    let parsed;
    try {
        parsed = new URL(directUrl);
    } catch (cause) {
        throw new JhsError("INVALID_RESPONSE", "115 返回了无效直链地址", { source: "one115", cause });
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new JhsError("INVALID_RESPONSE", "115 返回了不支持的直链协议", { source: "one115" });
    }
    return parsed.href;
}
