// @ts-check

import { JhsError } from "../../core/jhs-error.js";

export const AUTH_ERROR_NUMBERS = new Set([99, 990001, 990002]);
export const RATE_LIMIT_ERROR_NUMBER = 911;
const TASK_EXISTS_ERROR_NUMBER = 10008;
const RATE_LIMIT_TEXT_PATTERN = /频繁|rate\s*limit|too\s*many\s*requests|风控|行为验证|安全验证/i;
const AUTH_HTML_SCRIPT_PATTERN = /<script\b[^>]*>[\s\S]*?\blocation\b[\s\S]*?(?:passport\.115\.com|login|登录|goto)[\s\S]*?<\/script>/i;
const AUTH_HTML_PAGE_PATTERN = /(?:<title[^>]*>[^<]*(?:登录|login)|passport\.115\.com|请先登录|请登录|need[\s_-]?login|<form\b[^>]*(?:login|signin|passport|auth)|action\s*=\s*["'][^"']*(?:login|signin|passport|auth)|<input\b[^>]*type\s*=\s*["']password["']|<(?:html|body)\b[^>]*>\s*(?:login|登录)\s*<\/)/i;
const CAPTCHA_HTML_PATTERN = /<script\b[^>]*>[\s\S]*?captcha[\s\S]*?<\/script>|captchaapi\.115\.com/i;
const OSS_CODE_PATTERN = /^[A-Za-z0-9]{1,64}$/;
const OSS_REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const UNIX_TIMESTAMP_PATTERN = /^\d{9,13}$/;
/** @type {Readonly<Record<string, string>>} */
const OSS_403_SAFE_MESSAGES = Object.freeze({
    SignatureDoesNotMatch: "OSS 签名校验失败（HTTP 403）",
    AccessDenied: "OSS 拒绝访问（HTTP 403）",
    InvalidPolicyDocument: "OSS 上传策略校验失败（HTTP 403）",
    RequestTimeTooSkewed: "本机时钟偏差过大，OSS 拒绝上传（HTTP 403）",
    MalformedPOSTRequest: "OSS 上传请求格式错误（HTTP 403）",
    InvalidAccessKeyId: "OSS 上传凭证无效（HTTP 403）",
});

/** @param {any} headers @param {string} name */
function extractResponseHeader(headers, name) {
    const target = name.toLowerCase();
    if (typeof headers === "string") {
        const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return headers.match(new RegExp(`(?:^|[\\r\\n])${escaped}:\\s*([^\\r\\n]+)`, "i"))?.[1]?.trim() || "";
    }
    if (headers && typeof headers === "object") {
        for (const [key, value] of Object.entries(headers)) {
            if (key.toLowerCase() === target) return String(value ?? "").trim();
        }
    }
    return "";
}

/** @param {any} payload */
function extractErrorNumber(payload) {
    for (const raw of [payload?.errNo, payload?.errno, payload?.errcode]) {
        if (raw !== undefined && raw !== null && raw !== "") {
            const num = Number(raw);
            if (Number.isFinite(num)) return num;
        }
    }
    return NaN;
}

/** @param {any} response @param {string} rawText */
export function buildParseErrorDetails(response, rawText) {
    const statusNum = response?.status == null ? NaN : Number(response.status);
    const status = Number.isFinite(statusNum) ? statusNum : null;
    const contentType = extractResponseHeader(response?.responseHeaders, "content-type").split(";")[0].trim();
    const snippet = rawText
        .replace(/\?[^"'<>\s#]+/g, "?[REDACTED]")
        .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
        .replace(/"?\b(token|access_token|refresh_token|sid|seid|cid|uid|key|secret|sign|auth|password|passwd|pwd|session(?:id)?|pick_?code|pc)\b"?\s*([:=])\s*(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^\s;,&"'<>}\]]+)/gi, "$1$2[REDACTED]")
        .replace(/"?\b(cookie|set-cookie|authorization)\b"?\s*([:=])\s*(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^;\r\n"'<>]+)/gi, "$1$2[REDACTED]")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 120);
    return { status, contentType, bodyLength: rawText.length, snippet };
}

/** @param {string} text */
export function isRateLimitBody(text) {
    return CAPTCHA_HTML_PATTERN.test(text) || RATE_LIMIT_TEXT_PATTERN.test(text);
}

/** @param {any} payload @param {string} [fallback] */
export function extractErrorMessage(payload, fallback = "") {
    return String(payload?.error_msg || payload?.error || payload?.msg || fallback);
}

/** @param {any} payload */
export function isErrorPayload(payload) {
    const errNo = extractErrorNumber(payload);
    return payload?.state === false || payload?.state === 0 || AUTH_ERROR_NUMBERS.has(errNo) || errNo === RATE_LIMIT_ERROR_NUMBER;
}

/** @param {unknown} value @param {any} [response] */
export function parsePayload(value, response = null) {
    if (typeof value !== "string") return value;
    if (!value.trim()) {
        throw new JhsError("PARSE_ERROR", "115 返回异常响应", {
            source: "one115",
            details: buildParseErrorDetails(response, value),
        });
    }
    try { return JSON.parse(value); }
    catch (cause) {
        if (AUTH_HTML_SCRIPT_PATTERN.test(value)) {
            throw new JhsError("AUTH_REQUIRED", "115 未登录或登录态已失效，请登录 115 后重试", { source: "one115" });
        }
        if (isRateLimitBody(value)) {
            throw new JhsError("RATE_LIMITED", "115 请求触发频控或风控验证，请稍后重试", { source: "one115", retryable: true });
        }
        if (AUTH_HTML_PAGE_PATTERN.test(value)) {
            throw new JhsError("AUTH_REQUIRED", "115 未登录或登录态已失效，请登录 115 后重试", { source: "one115" });
        }
        throw new JhsError("PARSE_ERROR", "115 返回异常响应", {
            source: "one115",
            cause,
            details: buildParseErrorDetails(response, value),
        });
    }
}

/** @param {string} message @param {any} [payload] */
export function classify115OfflineError(message, payload = null) {
    const errNo = extractErrorNumber(payload);
    if (AUTH_ERROR_NUMBERS.has(errNo)) return "AUTH_REQUIRED";
    if (errNo === RATE_LIMIT_ERROR_NUMBER) return "RATE_LIMITED";
    if (errNo === TASK_EXISTS_ERROR_NUMBER) return "TASK_EXISTS";
    const text = String(message ?? "").toLowerCase();
    if (/未登录|请登录|登录|login|sign|授权|过期|token|cookie|uid|身份|auth|expire|needlogin|need login|\b99000[12]\b/i.test(text)) return "AUTH_REQUIRED";
    if (RATE_LIMIT_TEXT_PATTERN.test(text)) return "RATE_LIMITED";
    if (/已存在|重复|exists|duplicate|already|same|conflict|exist/i.test(text)) return "TASK_EXISTS";
    return "OPERATION_FAILED";
}

/** @param {any} response */
export function hasAuthRedirectUrlOrStatus(response) {
    const status = Number(response?.status);
    if (status === 401 || status === 403) return true;
    const finalUrl = typeof response?.finalUrl === "string" ? response.finalUrl : "";
    if (!finalUrl) return false;
    try {
        const parsed = new URL(finalUrl);
        return parsed.hostname === "passport.115.com" || parsed.searchParams.has("goto");
    } catch {
        return false;
    }
}

/** @param {any} response */
export function isAuthRedirectOrHtml(response) {
    if (hasAuthRedirectUrlOrStatus(response)) return true;
    const raw = typeof response?.responseText === "string" ? response.responseText
        : typeof response?.data === "string" ? response.data : "";
    if (!raw || isRateLimitBody(raw)) return false;
    return AUTH_HTML_SCRIPT_PATTERN.test(raw) || AUTH_HTML_PAGE_PATTERN.test(raw);
}

/** @param {any} response */
export function parse115ResponseOrThrow(response) {
    const status = Number(response?.status);
    if (status >= 500) {
        throw new JhsError("NETWORK_ERROR", `HTTP ${status}`, { source: "one115", retryable: true, details: { status } });
    }
    if (status === 429) {
        throw new JhsError("RATE_LIMITED", "HTTP 429", { source: "one115", retryable: true, details: { status } });
    }
    if (hasAuthRedirectUrlOrStatus(response)) {
        throw new JhsError("AUTH_REQUIRED", "115 未登录或登录态已失效，请登录 115 后重试", { source: "one115" });
    }
    if (typeof response?.data === "string") {
        return /** @type {any} */ (parsePayload(response.data, response));
    }
    if (response?.data == null) {
        const rawText = typeof response?.responseText === "string" ? response.responseText : "";
        return /** @type {any} */ (parsePayload(rawText, response));
    }
    if (isAuthRedirectOrHtml(response)) {
        throw new JhsError("AUTH_REQUIRED", "115 未登录或登录态已失效，请登录 115 后重试", { source: "one115" });
    }
    return /** @type {any} */ (response.data);
}

/** Pick the most precise 115 creation timestamp, preferring Unix tp/te over formatted t/create_time.
 * @param {any} item
 * @returns {string}
 */
export function pick115CreateTime(item) {
    const candidates = [item?.tp, item?.te, item?.t, item?.create_time];
    for (const raw of candidates) {
        if (raw == null || typeof raw === "boolean") continue;
        const text = String(raw).trim();
        if (UNIX_TIMESTAMP_PATTERN.test(text) && Number(text) > 0) return text;
    }
    for (const raw of candidates) {
        if (raw == null || typeof raw === "boolean") continue;
        const text = String(raw).trim();
        if (text && text !== "0") return text;
    }
    return "";
}

/** @param {any} response @param {string} targetUrl */
export function parseOss403Error(response, targetUrl) {
    const rawText = typeof response?.responseText === "string" ? response.responseText
        : typeof response?.data === "string" ? response.data : "";
    const candidateCode = rawText.match(/<Code>\s*([A-Za-z0-9]{1,64})\s*<\/Code>/)?.[1] ?? "";
    const ossCode = OSS_CODE_PATTERN.test(candidateCode) ? candidateCode : "";
    const rawRequestId = extractResponseHeader(response?.responseHeaders, "x-oss-request-id");
    const ossRequestId = OSS_REQUEST_ID_PATTERN.test(rawRequestId) ? rawRequestId : "";
    const contentType = extractResponseHeader(response?.responseHeaders, "content-type").split(";")[0].trim();
    const responseClass = /xml/i.test(contentType) ? "xml" : /json/i.test(contentType) ? "json" : /html/i.test(contentType) ? "html" : "other";
    let domain = "";
    try { domain = new URL(String(targetUrl || "")).hostname; } catch { domain = ""; }
    const safeMessage = Object.hasOwn(OSS_403_SAFE_MESSAGES, ossCode)
        ? OSS_403_SAFE_MESSAGES[ossCode]
        : "OSS 上传被拒绝（HTTP 403）";
    return new JhsError("OPERATION_FAILED", safeMessage, {
        source: "one115",
        retryable: false,
        details: {
            status: 403,
            domain,
            step: "upload-oss",
            ossCode,
            ossRequestId,
            responseClass,
        },
    });
}
