// @ts-check

const JAVBUS_IMAGE_HEADERS = Object.freeze({
    // JavBus 图片防盗链校验要求同源 Referer 保留尾部斜杠
    Referer: "https://www.javbus.com/",
    Accept: "image/avif,image/webp,image/*,*/*;q=0.8",
});

/**
 * 判断主机名是否属于 JavBus 官方域名或其子域，排除伪造后缀与异常点号。
 * @param {string} hostname
 * @returns {boolean}
 */
export function isJavBusImageHost(hostname) {
    if (typeof hostname !== "string") return false;
    const normalized = hostname.trim().toLowerCase().replace(/\.$/, "");
    if (!normalized || /^\.|\.\./.test(normalized)) return false;
    return normalized === "javbus.com" || normalized.endsWith(".javbus.com");
}

/**
 * 为受防盗链保护的公共图片链接构建匿名请求头；其他域名、非 HTTPS、带端口/凭据或非法链接返回 undefined。
 * @param {string} rawUrl
 * @returns {Record<string, string> | undefined}
 */
export function buildPublicImageHeaders(rawUrl) {
    if (typeof rawUrl !== "string") return undefined;
    const trimmed = rawUrl.trim();
    if (!trimmed || /[\u0000-\u001f\u007f\\]/.test(trimmed)) return undefined;
    const authorityMatch = trimmed.match(/^https:\/\/([^/?#]*)/i);
    if (!authorityMatch) return undefined;
    const authority = authorityMatch[1];
    if (!authority || /[:@]/.test(authority)) return undefined;
    /** @type {URL} */
    let parsed;
    try {
        parsed = new URL(trimmed);
    } catch {
        return undefined;
    }
    if (parsed.protocol !== "https:") return undefined;
    if (parsed.username || parsed.password || parsed.port) return undefined;
    if (!isJavBusImageHost(parsed.hostname)) return undefined;
    return JAVBUS_IMAGE_HEADERS;
}
