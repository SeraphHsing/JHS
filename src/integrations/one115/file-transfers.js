// @ts-check
import { JhsError } from "../../core/jhs-error.js";
import { SUBTITLE_EXTENSIONS, SUBTITLE_MAX_BYTES, subtitleFilename } from "../../core/subtitle-asset.js";
import { classify115OfflineError, extractErrorMessage, isErrorPayload, parse115ResponseOrThrow, parseOss403Error } from "./response-parser.js";

/** @param {unknown} error @param {"upload-init" | "upload-oss"} step */
function withUploadStep(error, step) {
    if (error instanceof JhsError) {
        if (error.details?.step === step) return error;
        return new JhsError(error.code, error.message, {
            source: error.source,
            retryable: error.retryable,
            cause: error.cause ?? error,
            details: { ...(error.details ?? {}), step },
        });
    }
    if (error && typeof error === "object" && "details" in error && error.details && typeof error.details === "object") {
        const record = /** @type {Record<string, any>} */ (error);
        if (!Object.isFrozen(record.details)) {
            record.details.step = step;
        } else if (Object.isExtensible(record)) {
            record.details = Object.freeze({ ...record.details, step });
        }
    }
    return error;
}

const policy115 = { trustClass: "builtin-public", hosts: ["115.com"] };
const ONE115_WEB_HEADERS = Object.freeze({
    Accept: "application/json, text/plain, */*",
    Referer: "https://115.com/",
});

/** Whitelisted 115 upload asset extensions (subtitles, NFO, and artwork up to 5 MiB). @type {readonly string[]} */
export const ONE115_ASSET_EXTENSIONS = Object.freeze([
    "srt", "ass", "ssa", "vtt", "sub", "nfo", "jpg", "jpeg", "png", "webp",
]);

/** @param {any} data @param {string} fallbackMessage */
function assert115PayloadOk(data, fallbackMessage) {
    if (!isErrorPayload(data)) return;
    const message = extractErrorMessage(data, fallbackMessage);
    const code = classify115OfflineError(message, data);
    throw new JhsError(code, message, {
        source: "one115",
        ...(code === "RATE_LIMITED" ? { retryable: true } : {}),
    });
}

/** @param {string} folderId */
function assertFolder(folderId) { if (!/^\d+$/.test(folderId)) throw new TypeError("115 目标目录无效"); }

/** @param {unknown} name @param {string} ext */
function isSafeAssetFilename(name, ext) {
    if (typeof name !== "string" || !ext) return false;
    if (SUBTITLE_EXTENSIONS.includes(ext)) return subtitleFilename(name, ext) === name;
    const raw = name.normalize("NFKC");
    if (!raw.toLowerCase().endsWith(`.${ext}`) || raw.slice(-ext.length) !== ext) return false;
    const stem = raw.slice(0, raw.length - ext.length - 1);
    if (!stem || stem.length > 180) return false;
    const sanitized = stem.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/[. ]+$/, "");
    return sanitized === stem;
}

/** @param {unknown} rawPath @param {string} folderId */
function parseBreadcrumbs(rawPath, folderId) {
    if (!Array.isArray(rawPath)) return { path: folderId === "0" ? "/" : "", breadcrumbs: [] };
    const breadcrumbs = rawPath
        .filter((entry) => entry && typeof entry.name === "string" && entry.name.trim() && String(entry.cid ?? "") !== "0")
        .map((entry) => ({ folderId: String(entry.cid ?? ""), name: String(entry.name) }));
    const path = folderId === "0" ? "/" : breadcrumbs.length ? `/${breadcrumbs.map((entry) => entry.name).join("/")}` : "";
    return { path, breadcrumbs };
}

/** @param {unknown} input */
export function assert115UploadTarget(input) {
    const url = new URL(String(input || ""));
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash || url.pathname !== "/" || !/^[a-z0-9-]+\.oss-[a-z0-9-]+\.aliyuncs\.com$/.test(url.hostname)) throw new TypeError("115 返回的上传目标未获授权");
    return url.href;
}

/** @param {any} http @param {string} folderId @param {{scope?: any, offset?: number, limit?: number}} [options] */
export async function list115Directory(http, folderId, options = {}) {
    assertFolder(folderId);
    const offset = Math.max(0, Math.trunc(options.offset || 0)), limit = Math.max(1, Math.min(100, Math.trunc(options.limit || 100)));
    const url = new URL("https://webapi.115.com/files");
    for (const [key, value] of Object.entries({
        cid: folderId,
        offset,
        limit,
        show_dir: 1,
        format: "json",
        aid: 1,
        o: "user_ptime",
        asc: 0,
        natsort: 1,
        record_open_time: 1,
    })) url.searchParams.set(key, String(value));
    const response = await http.request({ providerId: "one115", capability: "file.list", url: url.href, headers: { ...ONE115_WEB_HEADERS }, responseType: "text", requestOptions: { anonymous: false }, urlPolicy: policy115 }, options.scope);
    const data = parse115ResponseOrThrow(response);
    assert115PayloadOk(data, "115 目录读取失败");
    if (!data || !Array.isArray(data.data) || data.data.length > limit) throw new TypeError("115 目录读取失败");
    const items = data.data.map((/** @type {any} */ item) => {
        const isFolder = !item.fid;
        const rawTime = item.t ?? item.create_time;
        const createTime = rawTime != null && String(rawTime).trim() !== "" ? String(rawTime) : "";
        return {
            fileId: String(item.fid || ""),
            folderId: String(isFolder ? (item.cid || item.pid || folderId) : (item.pid || item.cid || folderId)),
            pickCode: String(item.pc || item.pick_code || ""),
            name: String(item.n || item.file_name || ""),
            size: Number(item.s || item.size || 0),
            sha1: String(item.sha || item.sha1 || "").toLowerCase(),
            isFolder,
            ...(createTime ? { createTime } : {}),
        };
    });
    if (data.count == null || data.count === "" || typeof data.count === "boolean") throw new TypeError("115 目录分页信息无效");
    const nextOffset = offset + items.length, total = Number(data.count);
    if (!Number.isSafeInteger(total) || total < 0 || nextOffset < total && !items.length) throw new TypeError("115 目录分页信息无效");
    const { path, breadcrumbs } = parseBreadcrumbs(data.path, folderId);
    return { items, nextOffset, hasMore: nextOffset < total, total, path, breadcrumbs };
}

/** Upload a whitelisted subtitle, NFO, or artwork asset to 115 via rapid-upload or OSS.
 * @param {any} http
 * @param {(options: any) => Promise<{accountId: string}>} identity
 * @param {{folderId: string, filename: string, bytes: ArrayBuffer, accountId: string}} file
 * @param {{scope?: any, onMutationDispatch?: () => void, allowedExtensions?: readonly string[], errorLabel?: string}} [options]
 */
export async function upload115Asset(http, identity, file, options = {}) {
    assertFolder(file.folderId);
    const allowedExtensions = options.allowedExtensions ?? ONE115_ASSET_EXTENSIONS;
    const errorLabel = options.errorLabel ?? "115 上传文件无效";
    const ext = String(file.filename || "").split(".").pop()?.toLowerCase() || "";
    if (!allowedExtensions.includes(ext) || !isSafeAssetFilename(file.filename, ext) || !(file.bytes instanceof ArrayBuffer) || !file.bytes.byteLength || file.bytes.byteLength > SUBTITLE_MAX_BYTES) {
        throw new TypeError(errorLabel);
    }
    const checkAccount = async () => {
        if (!file.accountId || (await identity(options)).accountId !== file.accountId) {
            throw Object.assign(new TypeError("115 账号已切换，请重新确认目录"), { code: "SUBMISSION_ACCOUNT_CHANGED" });
        }
    };
    await checkAccount();
    let data;
    try {
        const init = await http.request({
            providerId: "one115",
            capability: "file.upload",
            method: "POST",
            url: "https://uplb.115.com/3.0/sampleinitupload.php",
            body: new URLSearchParams({ filename: file.filename, filesize: String(file.bytes.byteLength), target: `U_1_${file.folderId}` }).toString(),
            headers: { ...ONE115_WEB_HEADERS, "Content-Type": "application/x-www-form-urlencoded" },
            responseType: "text",
            retryCount: 0,
            requestOptions: { anonymous: false },
            urlPolicy: policy115,
        }, options.scope);
        data = parse115ResponseOrThrow(init);
        assert115PayloadOk(data, "115 上传初始化失败");
    } catch (error) {
        throw withUploadStep(error, "upload-init");
    }
    if (!data) throw new TypeError("115 上传初始化失败");
    if (!data.host) {
        const rapidFileId = String(data.file_id || data.fid || data.data?.file_id || data.data?.fid || "").trim();
        const rapidConfirmed = (data.state === true || data.state === 1) && Number(data.status) === 2 && Boolean(rapidFileId);
        if (!rapidConfirmed) throw new TypeError("115 返回的上传目标未获授权");
        options.onMutationDispatch?.();
        return { success: true, fileId: rapidFileId, rapid: true, needsVerify: true };
    }
    const target = assert115UploadTarget(data.host);
    for (const key of ["object", "policy", "accessid", "callback", "signature"]) {
        if (typeof data[key] !== "string" || !data[key].trim()) throw new TypeError("115 上传凭据不完整");
    }
    if (data.object.includes("${") || /[\r\n]/.test(data.object)) throw new TypeError("115 上传对象无效");
    await checkAccount();
    options.scope?.assertActive();
    const body = new FormData();
    for (const [key, value] of Object.entries({ name: file.filename, key: data.object, policy: data.policy, OSSAccessKeyId: data.accessid, callback: data.callback, signature: data.signature, success_action_status: "200" })) {
        body.append(key, value);
    }
    body.append("file", new Blob([file.bytes], { type: "application/octet-stream" }), file.filename);
    let response;
    try {
        response = await http.request({
            providerId: "one115",
            capability: "file.upload",
            method: "POST",
            url: target,
            body,
            responseType: "text",
            acceptableStatuses: [403],
            retryCount: 0,
            onDispatch: options.onMutationDispatch,
            requestOptions: { anonymous: true, fetch: true, redirect: "error" },
            urlPolicy: { trustClass: "builtin-public", hosts: ["aliyuncs.com"], expectedOrigin: new URL(target).origin, expectedUrl: target },
        }, options.scope);
    } catch (error) {
        throw withUploadStep(error, "upload-oss");
    }
    if (response.finalUrl && new URL(response.finalUrl).href !== target) throw new TypeError("115 上传响应离开已确认目标");
    if (Number(response.status) === 403) throw parseOss403Error(response, target);
    const result = parse115ResponseOrThrow(response);
    assert115PayloadOk(result, "115 上传结果尚未确认");
    if (result?.state !== true && result?.state !== 1) throw new TypeError("115 上传结果尚未确认");
    return { success: true, fileId: String(result.file_id || result.fid || result.data?.file_id || result.data?.fid || "") };
}

/** @param {any} http @param {(options: any) => Promise<{accountId: string}>} identity @param {{folderId: string, filename: string, bytes: ArrayBuffer, accountId: string}} file @param {{scope?: any, onMutationDispatch?: () => void}} [options] */
export async function upload115Subtitle(http, identity, file, options = {}) {
    return upload115Asset(http, identity, file, {
        ...options,
        allowedExtensions: SUBTITLE_EXTENSIONS,
        errorLabel: "115 字幕上传文件无效",
    });
}
