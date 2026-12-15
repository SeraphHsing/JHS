// @ts-check

import { JhsError } from "../../core/jhs-error.js";

export const AUTH_ERROR_NUMBERS = new Set([99, 990001, 990002]);
export const RATE_LIMIT_ERROR_NUMBER = 911;
const TASK_EXISTS_ERROR_NUMBER = 10008;
const RATE_LIMIT_TEXT_PATTERN = /频繁|rate\s*limit|too\s*many\s*requests|风控|行为验证|安全验证/i;
const AUTH_HTML_SCRIPT_PATTERN = /<script\b[^>]*>[\s\S]*?\blocation\b[\s\S]*?(?:passport\.115\.com|login|登录|goto)[\s\S]*?<\/script>/i;
const AUTH_HTML_PAGE_PATTERN = /(?:<title[^>]*>[^<]*(?:登录|login)|passport\.115\.com|请先登录|请登录|need[\s_-]?login|<form\b[^>]*(?:login|signin|passport|auth)|action\s*=\s*["'][^"']*(?:login|signin|passport|auth)|<input\b[^>]*type\s*=\s*["']password["']|<(?:html|body)\b[^>]*>\s*(?:login|登录)\s*<\/)/i;
const CAPTCHA_HTML_PATTERN = /<script\b[^>]*>[\s\S]*?captcha[\s\S]*?<\/script>|captchaapi\.115\.com/i;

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
    const headers = response?.responseHeaders;
    let contentType = "";
    if (typeof headers === "string") {
        contentType = headers.match(/(?:^|[\r\n])content-type:\s*([^;\r\n]+)/i)?.[1]?.trim() || "";
    } else if (headers && typeof headers === "object") {
        const rawCt = headers["content-type"] ?? headers["Content-Type"] ?? "";
        contentType = String(rawCt).split(";")[0].trim();
    }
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
