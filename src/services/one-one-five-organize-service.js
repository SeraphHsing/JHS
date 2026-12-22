// @ts-check

import { normalizeCarNum } from "../core/constants.js";
import { LifecycleScope } from "../core/lifecycle-scope.js";
import {
    ONE115_VIDEO_EXTENSIONS,
    is115PromoVideoName,
    isAlreadyChineseTitle,
    matches115FileName,
    rank115Candidates,
    templateUses115Variable,
} from "../core/one-one-five-file-identity.js";
import {
    ONE115_ORGANIZE_MAX_DEPTH,
    ONE115_ORGANIZE_MAX_FOLDERS,
    build115TemplateFields,
    classify115Item,
    extractLocal115Code,
    is115Fc2Code,
    plan115OrganizeTree,
    render115DirPath,
    resolve115OuterFolderName,
} from "../core/one-one-five-organize-rules.js";

export const ONE115_ORGANIZE_JOBS_KEY = "jhs_one115_organize_jobs_v1";
export const ONE115_ORGANIZE_LEADER_KEY = "jhs_one115_organize_leader_v1";
export const ONE115_ORGANIZE_LOCK_NAME = "jhs_one115_organize_runner_v1";
export const ONE115_ORGANIZE_SCHEMA_VERSION = 1;

export const ONE115_ORGANIZE_JOB_STATUS = Object.freeze({
    Queued: "Queued",
    Polling: "Polling",
    Settling: "Settling",
    PlanReady: "PlanReady",
    Executing: "Executing",
    Done: "Done",
    TimedOut: "TimedOut",
    Blocked: "Blocked",
    Failed: "Failed",
});

/** @type {Set<string>} */
const TERMINAL_STATUSES = new Set([
    ONE115_ORGANIZE_JOB_STATUS.Done,
    ONE115_ORGANIZE_JOB_STATUS.TimedOut,
    ONE115_ORGANIZE_JOB_STATUS.Blocked,
    ONE115_ORGANIZE_JOB_STATUS.Failed,
]);

const DEFAULT_POLL_BACKOFF_MS = Object.freeze([2000, 3000, 5000, 8000, 12000, 15000]);
const DEFAULT_POLL_TIMEOUT_MS = 300_000;
const DEFAULT_SETTLE_INTERVAL_MS = 1000;
const DEFAULT_SETTLE_TIMEOUT_MS = 15_000;
const DEFAULT_SETTLE_STABLE_COUNT = 2;
const DEFAULT_FOLD_POLL_ATTEMPTS = 3;
const DEFAULT_FOLD_POLL_INTERVAL_MS = 600;
const DEFAULT_TRANSIENT_RETRY_ATTEMPTS = 2;
const DEFAULT_TRANSIENT_RETRY_DELAYS_MS = Object.freeze([1500, 3000]);
const DEFAULT_FLATTEN_DELAY_MS = 1200;
const DEFAULT_FLATTEN_MOVE_RETRIES = 4;
const DEFAULT_FLATTEN_RETRY_DELAY_MS = 1800;
const DEFAULT_FLATTEN_EMPTY_CHECK_ATTEMPTS = 6;
const DEFAULT_FLATTEN_EMPTY_CHECK_INTERVAL_MS = 1200;
const DEFAULT_LEADER_TTL_MS = 20_000;
const DEFAULT_LEADER_RENEW_INTERVAL_MS = 6_000;
const DEFAULT_LEADER_SETTLE_MS = 300;
const DEFAULT_TITLE_ZH_TIMEOUT_MS = 5000;
const MAX_DELETE_BATCH_SIZE = 60;
const MAX_TERMINAL_JOBS = 50;
const MAX_TOTAL_JOBS = 100;
const MAX_BEFORE_FOLDERS = 3;
const MAX_MANUAL_CANDIDATES = 50;
const MAX_TASK_LIST_PAGES = 10;
const RECENT_DIR_WINDOW_PAGES = 2;
const LARGE_DIR_TIMESTAMP_TOLERANCE_MS = 120_000;
const BEFORE_SNAPSHOT_BLOCK_REASONS = new Set([
    "before-snapshot-truncated",
    "before-snapshot-failed",
    "before-snapshot-incomplete",
]);
const DIAGNOSTIC_STEP_PATTERN = /^[a-z0-9-]{1,32}$/i;
const DIAGNOSTIC_DOMAIN_PATTERN = /^[a-z0-9.-]{1,128}$/i;
const DIAGNOSTIC_OSS_CODE_PATTERN = /^[A-Za-z0-9]{1,64}$/;
const DIAGNOSTIC_OSS_REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const DIAGNOSTIC_RESPONSE_CLASSES = new Set(["xml", "json", "html", "other"]);
const HTTP_STATUS_STRING_PATTERN = /^[1-5]\d{2}$/;
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BTIH_EXTRACT_PATTERN = /(?:^|[?&])xt=urn:btih:([a-f0-9]{40}|[a-z2-7]{32})(?=$|[&#\s])/i;
const BTIH_XT_PATTERN = /^urn:btih:([a-f0-9]{40}|[a-z2-7]{32})$/i;
const SENSITIVE_XML_TAGS = new Map([
    ["stringtosign", "StringToSign"],
    ["signatureprovided", "SignatureProvided"],
    ["ossaccesskeyid", "OSSAccessKeyId"],
    ["awsaccesskeyid", "AWSAccessKeyId"],
    ["message", "Message"],
]);

/**
 * @typedef {Object} TimerPort
 * @property {(fn: () => void, ms: number) => any} setTimeout
 * @property {(id: any) => void} clearTimeout
 * @property {(fn: () => void, ms: number) => any} setInterval
 * @property {(id: any) => void} clearInterval
 */

/**
 * @typedef {Object} BeforeFolderSnapshot
 * @property {string} folderId
 * @property {string} name
 * @property {string} code
 * @property {string[]} childIds
 */

/**
 * @typedef {Object} OrganizeManualCandidate
 * @property {string} id
 * @property {string} name
 * @property {boolean} isFolder
 * @property {number} size
 * @property {boolean} isNew
 * @property {string} hint
 */

/**
 * @typedef {Object} OrganizeJobScrapeSummary
 * @property {"done" | "partial" | "skipped" | "failed"} status
 * @property {number} uploadedCount
 * @property {number} skippedCount
 * @property {string[]} warnings
 * @property {number} updatedAt
 */

/**
 * @typedef {Object} OrganizeJob
 * @property {string} id
 * @property {string} accountId
 * @property {string} carNum
 * @property {string} resourceUrl
 * @property {string} taskId
 * @property {string} taskName
 * @property {string} infoHash
 * @property {string} targetFolderId
 * @property {string} targetFolderPath
 * @property {string} pendingTargetDirPath
 * @property {string} dirTemplate
 * @property {boolean} pendingDirFromTemplate
 * @property {string[]} beforeIds
 * @property {BeforeFolderSnapshot[]} beforeFolderIds
 * @property {boolean} beforeSnapshotTruncated
 * @property {boolean} beforeSnapshotFailed
 * @property {string} status
 * @property {string} blockReason
 * @property {string} errorMessage
 * @property {"folder" | "flat" | "flat-bundle" | "merged" | "fc2-cd" | ""} kind
 * @property {string} resultFolderId
 * @property {string} resultFolderName
 * @property {string} resultItemId
 * @property {string} resultItemName
 * @property {string[]} bundleItemIds
 * @property {OrganizeManualCandidate[]} ambiguousCandidates
 * @property {string[]} mergedNewIds
 * @property {boolean | undefined} autoOrganize
 * @property {boolean | undefined} flatten
 * @property {number | undefined} minSizeMb
 * @property {string | undefined} renameTemplate
 * @property {string | undefined} folderTemplate
 * @property {Record<string, any>} meta
 * @property {boolean} verified
 * @property {Record<string, any> | null} fc2Layout
 * @property {Record<string, any> | null} plan
 * @property {OrganizeJobScrapeSummary | null} scrape
 * @property {string} folderTargetName
 * @property {string[]} warnings
 * @property {number} createdAt
 * @property {number} updatedAt
 * @property {number | null} startedAt
 * @property {number | null} finishedAt
 */

/**
 * @typedef {Object} OrganizeServiceOptions
 * @property {any} offline
 * @property {any} storage
 * @property {{snapshot?: () => Record<string, any>} | null} [settings]
 * @property {{recordError?: (error: unknown) => void} | null} [diagnostics]
 * @property {any} [scrape]
 * @property {(info: {carNum: string, accountId: string, jobId: string}) => void} [onMovieMutated]
 * @property {LockManager | null} [locks]
 * @property {string} [origin]
 * @property {() => number} [now]
 * @property {TimerPort} [timers]
 * @property {{warn?: Function, error?: Function, debug?: Function}} [logger]
 * @property {readonly number[]} [pollBackoffMs]
 * @property {number} [pollTimeoutMs]
 * @property {number} [settleIntervalMs]
 * @property {number} [settleTimeoutMs]
 * @property {number} [settleStableCount]
 * @property {number} [foldPollAttempts]
 * @property {number} [foldPollIntervalMs]
 * @property {number} [transientRetryAttempts]
 * @property {readonly number[]} [transientRetryDelaysMs]
 * @property {number} [flattenDelayMs]
 * @property {number} [flattenMoveRetries]
 * @property {number} [flattenRetryDelayMs]
 * @property {number} [flattenEmptyCheckAttempts]
 * @property {number} [flattenEmptyCheckIntervalMs]
 * @property {number} [leaderTtlMs]
 * @property {number} [leaderRenewIntervalMs]
 * @property {number} [leaderSettleMs]
 * @property {Pick<import("./translation-service.js").TranslationService, "peekCached" | "translate"> | null} [translation]
 * @property {number} [titleZhTimeoutMs]
 */

/** @template T @param {T} value @returns {T} */
function deepFreeze(value) {
    if (!value || typeof value !== "object") return value;
    if (Object.isFrozen(value)) return value;
    if (Array.isArray(value)) {
        for (const item of value) deepFreeze(item);
        return Object.freeze(value);
    }
    for (const key of Object.keys(value)) {
        deepFreeze(/** @type {Record<string, unknown>} */ (value)[key]);
    }
    return Object.freeze(value);
}

/** @type {Set<string>} */
const SENSITIVE_CREDENTIAL_KEYS = new Set(["cookie", "cookies", "token", "pickcode"]);

/** @template T @param {T} value @returns {T} */
function cloneSanitizedValue(value) {
    if (value === undefined || value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) {
        return /** @type {T} */ (value.map((item) => cloneSanitizedValue(item)));
    }
    if (value instanceof Date) {
        return /** @type {T} */ (new Date(value.getTime()));
    }
    /** @type {Record<string, any>} */
    const out = {};
    for (const key of Object.keys(value)) {
        if (SENSITIVE_CREDENTIAL_KEYS.has(key.toLowerCase())) continue;
        out[key] = cloneSanitizedValue(/** @type {Record<string, any>} */ (value)[key]);
    }
    return /** @type {T} */ (out);
}

/** @param {Record<string, any>} item @param {any[]} [entries] @returns {Record<string, any>} */
function buildSafeOrganizeTreeNode(item, entries) {
    /** @type {Record<string, any>} */
    const node = {
        name: String(item?.name ?? ""),
        isFolder: Boolean(item?.isFolder),
    };
    if (item?.size !== undefined) node.size = item.size;
    if (item?.fileId !== undefined && item?.fileId !== "") node.fileId = String(item.fileId);
    if (item?.folderId !== undefined && item?.folderId !== "") node.folderId = String(item.folderId);
    if (item?.id !== undefined && item?.id !== "") node.id = String(item.id);
    if (item?.cid !== undefined && item?.cid !== "") node.cid = String(item.cid);
    if (item?.fid !== undefined && item?.fid !== "") node.fid = String(item.fid);
    if (typeof item?.dirPath === "string" && item.dirPath) node.dirPath = item.dirPath;
    if (typeof item?.path === "string" && item.path) node.path = item.path;
    if (Array.isArray(entries)) {
        node.entries = entries;
    } else if (!node.isFolder) {
        if (item?.entries !== undefined) node.entries = cloneSanitizedValue(item.entries);
        if (item?.children !== undefined) node.children = cloneSanitizedValue(item.children);
    }
    return node;
}

/** @param {unknown} item @returns {string} */
function readEntryId(item) {
    if (!item || typeof item !== "object") return "";
    const record = /** @type {Record<string, unknown>} */ (item);
    if (record.isFolder) return String(record.folderId ?? record.id ?? record.cid ?? "").trim();
    return String(record.fileId ?? record.id ?? record.fid ?? "").trim();
}

/** @param {string} raw @returns {string} */
function decodeBase32BtihToHex(raw) {
    const upper = raw.toUpperCase();
    let bits = 0;
    let value = 0;
    let out = "";
    for (let i = 0; i < upper.length; i += 1) {
        const idx = BASE32_ALPHABET.indexOf(upper[i]);
        if (idx < 0) return "";
        value = (value << 5) | idx;
        bits += 5;
        if (bits >= 8) {
            bits -= 8;
            out += ((value >>> bits) & 0xff).toString(16).padStart(2, "0");
        }
    }
    return out.length === 40 ? out : "";
}

/** @param {string} value @returns {string} */
function normalizeBtihValue(value) {
    const lower = value.toLowerCase();
    if (/^[a-f0-9]{40}$/.test(lower)) return lower;
    if (/^[a-z2-7]{32}$/.test(lower)) return decodeBase32BtihToHex(lower);
    return lower;
}

/** @param {unknown} resource @returns {string} */
function extractInfoHash(resource) {
    const text = String(resource ?? "").trim();
    if (!text) return "";
    const match = text.match(BTIH_EXTRACT_PATTERN);
    return match ? normalizeBtihValue(match[1]) : "";
}

/** @param {unknown} raw @returns {string} */
function normalizeResourceUrl(raw) {
    const text = String(raw ?? "").trim();
    if (!text) return "";
    if (/^magnet:/i.test(text)) {
        const queryIndex = text.indexOf("?");
        if (queryIndex < 0) return text.toLowerCase();
        const params = new URLSearchParams(text.slice(queryIndex + 1));
        const xts = params.getAll("xt").map((v) => {
            const trimmed = v.trim();
            const btihMatch = trimmed.match(BTIH_XT_PATTERN);
            if (btihMatch) return `urn:btih:${normalizeBtihValue(btihMatch[1])}`;
            return trimmed.toLowerCase();
        }).filter(Boolean).sort();
        return xts.length ? `magnet:${xts.join("&")}` : text.toLowerCase();
    }
    if (/^ed2k:/i.test(text)) {
        const fileMatch = text.match(/^ed2k:\/\/\|file\|[^|]*\|(\d+)\|([a-f0-9]{32})(?:\||$)/i);
        if (fileMatch) return `ed2k:${fileMatch[1]}:${fileMatch[2].toLowerCase()}`;
        return text.replace(/\/+$/, "").toLowerCase();
    }
    return text;
}

/** @param {Pick<OrganizeJob, "accountId" | "infoHash" | "taskId" | "resourceUrl">} job @returns {string} */
function buildJobIdempotencyKey(job) {
    const accountId = String(job.accountId ?? "").trim();
    if (!accountId) return "";
    const rawInfoHash = String(job.infoHash ?? "").trim();
    if (rawInfoHash) return `hash:${accountId}:${normalizeBtihValue(rawInfoHash)}`;
    const taskId = String(job.taskId ?? "").trim().toLowerCase();
    if (taskId) return `task:${accountId}:${taskId}`;
    const normalizedUrl = normalizeResourceUrl(job.resourceUrl);
    if (normalizedUrl) return `url:${accountId}:${normalizedUrl}`;
    return "";
}

/** @param {unknown} raw @returns {number} */
function parse115TimestampMs(raw) {
    if (raw == null || raw === "" || typeof raw === "boolean") return NaN;
    if (typeof raw === "number") {
        if (!Number.isFinite(raw) || raw <= 0) return NaN;
        return raw < 1e12 ? raw * 1000 : raw;
    }
    const text = String(raw).trim();
    if (!text) return NaN;
    if (/^\d+(?:\.\d+)?$/.test(text)) {
        const num = Number(text);
        if (!Number.isFinite(num) || num <= 0) return NaN;
        return num < 1e12 ? num * 1000 : num;
    }
    const parsed = Date.parse(text);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : NaN;
}

/** @param {Readonly<OrganizeJob>} job @returns {{ blockReason: string, message: string }} */
function resolveBeforeSnapshotBlockMeta(job) {
    if (job.beforeSnapshotFailed && !job.beforeSnapshotTruncated) {
        return {
            blockReason: "before-snapshot-failed",
            message: "提交前目录快照读取失败，请手动确认目标目录或文件",
        };
    }
    return {
        blockReason: "before-snapshot-truncated",
        message: "目录条目过多导致提交前快照截断，请手动确认目标目录或文件",
    };
}

/**
 * Merge window and search directory entries by entry id, preserving richer metadata.
 * @param {readonly Record<string, any>[]} primaryItems
 * @param {readonly Record<string, any>[]} secondaryItems
 * @returns {Record<string, any>[]}
 */
function mergeDirectoryEntries(primaryItems, secondaryItems) {
    /** @type {Map<string, Record<string, any>>} */
    const byId = new Map();
    /** @param {Record<string, any>} item */
    const upsert = (item) => {
        const id = readEntryId(item);
        if (!id) return;
        const existing = byId.get(id);
        if (!existing) {
            byId.set(id, item);
            return;
        }
        const merged = { ...existing, ...item };
        if (!merged.createTime && existing.createTime) merged.createTime = existing.createTime;
        if ((!Number.isFinite(Number(merged.size)) || Number(merged.size) <= 0) && Number(existing.size) > 0) {
            merged.size = existing.size;
        }
        if (!merged.parentFolderId && existing.parentFolderId) merged.parentFolderId = existing.parentFolderId;
        if (!merged.folderId && existing.folderId) merged.folderId = existing.folderId;
        byId.set(id, merged);
    };
    for (const item of primaryItems) upsert(item);
    for (const item of secondaryItems) upsert(item);
    return [...byId.values()];
}

/** @param {unknown} value @returns {string} */
function normalizeCodeSafe(value) {
    const raw = String(value ?? "").trim();
    if (!raw) return "";
    const extracted = extractLocal115Code(raw);
    if (extracted) return extracted;
    return normalizeCarNum(raw) || raw.toUpperCase();
}

/** @param {unknown} status @returns {boolean} */
function isTaskDoneStatus(status) {
    return status === "完成" || status === 2 || status === "2" || status === 11 || status === "11";
}

/** @param {unknown} status @returns {boolean} */
function isTaskFailedStatus(status) {
    return status === "失败" || status === -1 || status === "-1" || status === 3 || status === "3" || status === 9 || status === "9";
}

/** @param {unknown} status @returns {boolean} */
function isTaskInProgressStatus(status) {
    return status === "等待" || status === "下载中" || status === 0 || status === "0" || status === 1 || status === "1";
}

/** @param {unknown} error @returns {boolean} */
function isAbortError(error) {
    const record = /** @type {Record<string, any> | null} */ (error && typeof error === "object" ? error : null);
    return record?.name === "AbortError" || record?.code === "ABORTED";
}

/** @param {unknown} error @returns {boolean} */
function isLeadershipLostError(error) {
    const record = /** @type {Record<string, any> | null} */ (error && typeof error === "object" ? error : null);
    return record?.code === "LEADERSHIP_LOST";
}

/** @param {unknown} error @returns {boolean} */
function isAccountMismatchError(error) {
    const record = /** @type {Record<string, any> | null} */ (error && typeof error === "object" ? error : null);
    const code = String(record?.code ?? "");
    if (code === "PAN115_ACCOUNT_MISMATCH" || code === "SUBMISSION_ACCOUNT_CHANGED") return true;
    if (code === "AUTH_REQUIRED" && /账号|切换/.test(String(record?.message ?? ""))) return true;
    return false;
}

/** @type {Set<string>} */
const TRANSIENT_READ_ERROR_CODES = new Set(["RATE_LIMITED", "PARSE_ERROR", "TIMEOUT", "NETWORK_ERROR"]);

/** @param {unknown} error @returns {boolean} */
function isTransientReadError(error) {
    if (isAbortError(error) || isLeadershipLostError(error) || isAccountMismatchError(error)) return false;
    const record = /** @type {Record<string, any> | null} */ (error && typeof error === "object" ? error : null);
    const code = String(record?.code ?? "").trim().toUpperCase();
    return TRANSIENT_READ_ERROR_CODES.has(code);
}

/** @param {unknown} raw @returns {string} */
function normalizePendingTargetDirPath(raw) {
    return String(raw ?? "")
        .trim()
        .split("/")
        .map((segment) => segment.trim())
        .filter(Boolean)
        .join("/");
}

/** @param {unknown} rawStatus @returns {string} */
function sanitizeHttpStatus(rawStatus) {
    if (typeof rawStatus === "number") {
        return Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599 ? String(rawStatus) : "";
    }
    if (typeof rawStatus === "string") {
        const trimmed = rawStatus.trim();
        return HTTP_STATUS_STRING_PATTERN.test(trimmed) ? trimmed : "";
    }
    return "";
}

/**
 * Single-pass linear XML tag redactor to avoid regex backtracking and unclosed/attributed bypasses.
 * @param {string} text
 * @returns {string}
 */
function redactSensitiveXmlTags(text) {
    if (!text.includes("<")) return text;
    const lower = text.toLowerCase();
    const len = text.length;
    let out = "";
    let cursor = 0;

    while (cursor < len) {
        const lt = text.indexOf("<", cursor);
        if (lt < 0) {
            out += text.slice(cursor);
            break;
        }
        if (text[lt + 1] === "/") {
            out += text.slice(cursor, lt + 1);
            cursor = lt + 1;
            continue;
        }
        let nameEnd = lt + 1;
        while (nameEnd < len) {
            const code = lower.charCodeAt(nameEnd);
            const isNameChar = (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 95 || code === 45 || code === 58;
            if (!isNameChar) break;
            nameEnd += 1;
        }
        const nameLower = lower.slice(lt + 1, nameEnd);
        const canonical = SENSITIVE_XML_TAGS.get(nameLower);
        const nextCh = nameEnd < len ? text[nameEnd] : "";
        const validBoundary = !nextCh || nextCh === ">" || nextCh === "/" || /\s/.test(nextCh);
        if (!canonical || !validBoundary) {
            out += text.slice(cursor, lt + 1);
            cursor = lt + 1;
            continue;
        }

        out += text.slice(cursor, lt);
        // Scan attributes while ignoring '>' and '/' inside quotes.
        let i = nameEnd;
        let quote = "";
        let openTagEnd = -1;
        while (i < len) {
            const ch = text[i];
            if (quote) {
                if (ch === quote) quote = "";
            } else if (ch === "\"" || ch === "'") {
                quote = ch;
            } else if (ch === ">") {
                openTagEnd = i;
                break;
            }
            i += 1;
        }
        if (openTagEnd < 0) {
            out += `<${canonical}>[REDACTED]</${canonical}>`;
            return out;
        }
        let k = openTagEnd - 1;
        while (k >= nameEnd && /\s/.test(text[k])) k -= 1;
        if (k >= nameEnd && text[k] === "/") {
            out += `<${canonical}>[REDACTED]</${canonical}>`;
            cursor = openTagEnd + 1;
            continue;
        }

        const closeNeedle = `</${nameLower}`;
        let searchPos = openTagEnd + 1;
        let closeTagEnd = -1;
        while (searchPos < len) {
            const closeStart = lower.indexOf(closeNeedle, searchPos);
            if (closeStart < 0) break;
            let cEnd = closeStart + closeNeedle.length;
            while (cEnd < len && /\s/.test(text[cEnd])) cEnd += 1;
            if (cEnd < len && text[cEnd] === ">") {
                closeTagEnd = cEnd;
                break;
            }
            searchPos = closeStart + 2;
        }
        out += `<${canonical}>[REDACTED]</${canonical}>`;
        if (closeTagEnd < 0) {
            return out;
        }
        cursor = closeTagEnd + 1;
    }
    return out;
}

/** @param {unknown} raw @returns {string} */
function redactSensitiveText(raw) {
    return redactSensitiveXmlTags(String(raw ?? ""))
        .replace(/\?[^"'<>\s#]+/g, "?[REDACTED]")
        .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
        .replace(/\bBasic\s+[A-Za-z0-9+/=._~-]+/gi, "Basic [REDACTED]")
        .replace(/([?&])(cookie|cookies|token|access_token|refresh_token|pick_?code|sid|seid|uid|secret|auth|password|passwd|pwd|session(?:id)?|ossaccesskeyid|signature|expires|security-token|x-oss-security-token|x-oss-signature|policy|callback|callback-var)=([^&#\s"']+)/gi, "$1$2=[REDACTED]")
        .replace(/"?(cookie|cookies|set-cookie|authorization|token|access_token|refresh_token|pick_?code|sid|seid|uid|secret|auth|password|passwd|pwd|session(?:id)?|ossaccesskeyid|signature|expires|security-token|x-oss-security-token|x-oss-signature|policy|callback|callback-var)"?\s*([:=])\s*(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^\s;,&"'<>}\]]+)/gi, "$1$2[REDACTED]")
        .replace(/\s+/g, " ")
        .trim();
}

/** @template T @param {T} value @returns {T} */
function redactSanitizedValue(value) {
    const clean = cloneSanitizedValue(value);
    if (typeof clean === "string") return /** @type {T} */ (redactSensitiveText(clean));
    if (Array.isArray(clean)) return /** @type {T} */ (clean.map((item) => redactSanitizedValue(item)));
    if (clean && typeof clean === "object") {
        /** @type {Record<string, any>} */
        const out = {};
        for (const [key, val] of Object.entries(clean)) {
            out[key] = redactSanitizedValue(val);
        }
        return /** @type {T} */ (out);
    }
    return clean;
}

/** @param {unknown} rawDetails @returns {Record<string, any> | undefined} */
function sanitizeFailureDetails(rawDetails) {
    if (!rawDetails || typeof rawDetails !== "object") return undefined;
    const sanitized = redactSanitizedValue(/** @type {Record<string, any>} */ (rawDetails));
    if (typeof sanitized.snippet === "string") {
        sanitized.snippet = sanitized.snippet.slice(0, 64);
    }
    return sanitized;
}

/** @param {unknown} error @returns {string} */
function errorMessage(error) {
    if (error instanceof Error) return error.message;
    return String(error ?? "未知错误");
}

/** @param {number} ms @param {AbortSignal | null | undefined} signal @param {TimerPort} timers */
function waitWithSignal(ms, signal, timers) {
    if (signal?.aborted) {
        return Promise.reject(Object.assign(new Error("操作已取消"), { name: "AbortError", code: "ABORTED" }));
    }
    const duration = Math.max(0, Number(ms) || 0);
    return new Promise((resolve, reject) => {
        let settled = false;
        const onAbort = () => {
            if (settled) return;
            settled = true;
            timers.clearTimeout(timerId);
            reject(Object.assign(new Error("操作已取消"), { name: "AbortError", code: "ABORTED" }));
        };
        const timerId = timers.setTimeout(() => {
            if (settled) return;
            settled = true;
            signal?.removeEventListener("abort", onAbort);
            resolve(undefined);
        }, duration);
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}

/** @param {unknown} input @returns {BeforeFolderSnapshot[]} */
function normalizeBeforeFolders(input) {
    if (!Array.isArray(input)) return [];
    /** @type {BeforeFolderSnapshot[]} */
    const out = [];
    for (const raw of input) {
        if (out.length >= MAX_BEFORE_FOLDERS) break;
        if (typeof raw === "string") {
            const folderId = raw.trim();
            if (folderId) out.push({ folderId, name: "", code: "", childIds: [] });
            continue;
        }
        if (!raw || typeof raw !== "object") continue;
        const record = /** @type {Record<string, any>} */ (raw);
        const folderId = String(record.folderId ?? record.id ?? record.cid ?? "").trim();
        if (!folderId) continue;
        const name = String(record.name ?? "").trim();
        const code = normalizeCodeSafe(record.code ?? name);
        const childIds = Array.isArray(record.childIds)
            ? [...new Set(record.childIds.map((/** @type {unknown} */ id) => String(id ?? "").trim()).filter(Boolean))]
            : [];
        out.push({ folderId, name, code, childIds });
    }
    return out;
}

/** @param {unknown} a @param {unknown} b @returns {boolean} */
function sameTaskName(a, b) {
    const left = String(a ?? "").trim();
    const right = String(b ?? "").trim();
    return Boolean(left && right && left === right);
}

/** @param {unknown} rawCandidates @returns {OrganizeManualCandidate[]} */
function sanitizeManualCandidates(rawCandidates) {
    if (!Array.isArray(rawCandidates)) return [];
    /** @type {OrganizeManualCandidate[]} */
    const out = [];
    for (const raw of rawCandidates) {
        if (out.length >= MAX_MANUAL_CANDIDATES) break;
        const clean = cloneSanitizedValue(raw);
        if (!clean || typeof clean !== "object") continue;
        const record = /** @type {Record<string, any>} */ (clean);
        const id = String(record.id ?? "").trim();
        if (!id) continue;
        const sizeNum = Number(record.size);
        out.push({
            id,
            name: String(record.name ?? "").trim(),
            isFolder: Boolean(record.isFolder),
            size: Number.isFinite(sizeNum) && sizeNum >= 0 ? sizeNum : 0,
            isNew: Boolean(record.isNew),
            hint: String(record.hint ?? "").trim(),
        });
    }
    return out;
}

const VIDEO_EXTENSION_SET = new Set(ONE115_VIDEO_EXTENSIONS);
const SCRAPE_STATUSES = new Set(["done", "partial", "skipped", "failed"]);
const SCRAPE_ALWAYS_PROPAGATE_ERROR_CODES = new Set([
    "ABORTED",
    "SUBMISSION_ACCOUNT_CHANGED",
    "PAN115_ACCOUNT_MISMATCH",
    "LEADERSHIP_LOST",
]);
const SCRAPE_MANUAL_PROPAGATE_ERROR_CODES = new Set([
    "AUTH_REQUIRED",
    "RATE_LIMITED",
]);

/** @param {unknown} name @returns {boolean} */
function isVideoFilename(name) {
    const raw = String(name ?? "").trim();
    const dot = raw.lastIndexOf(".");
    if (dot <= 0 || dot >= raw.length - 1) return false;
    return VIDEO_EXTENSION_SET.has(raw.slice(dot + 1).toLowerCase());
}

/**
 * @param {unknown} error
 * @param {{ manual?: boolean }} [options]
 * @returns {boolean}
 */
function shouldPropagateScrapeError(error, options = {}) {
    if (isAbortError(error) || isLeadershipLostError(error) || isAccountMismatchError(error)) return true;
    const record = /** @type {Record<string, any> | null} */ (error && typeof error === "object" ? error : null);
    const code = String(record?.code ?? "").trim().toUpperCase();
    if (SCRAPE_ALWAYS_PROPAGATE_ERROR_CODES.has(code)) return true;
    if (options.manual && SCRAPE_MANUAL_PROPAGATE_ERROR_CODES.has(code)) return true;
    return /115\s*账号已切换/.test(String(record?.message ?? ""));
}

/** @param {unknown} raw @returns {string} */
function sanitizeScrapeWarning(raw) {
    const cleaned = String(raw ?? "")
        .replace(/(?:https?|ftp|ftps|file|data|blob):\/\/[^\s"'<>]+/gi, "[URL]")
        .replace(/\b(?:data|blob):[^\s"'<>]+/gi, "[URL]")
        .replace(/\bBasic\s+[A-Za-z0-9+/=._~-]+/gi, "Basic [REDACTED]");
    return redactSensitiveText(cleaned);
}

/** @param {unknown} raw @returns {OrganizeJobScrapeSummary | null} */
function sanitizeJobScrape(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const record = /** @type {Record<string, any>} */ (raw);
    const status = String(record.status ?? "").trim();
    if (!SCRAPE_STATUSES.has(status)) return null;
    const uploadedRaw = Number(record.uploadedCount);
    const skippedRaw = Number(record.skippedCount);
    const uploadedCount = Number.isFinite(uploadedRaw) ? Math.max(0, Math.trunc(uploadedRaw)) : 0;
    const skippedCount = Number.isFinite(skippedRaw) ? Math.max(0, Math.trunc(skippedRaw)) : 0;
    const warnings = Array.isArray(record.warnings)
        ? record.warnings.map(sanitizeScrapeWarning).filter(Boolean)
        : [];
    const updatedAt = Number.isFinite(Number(record.updatedAt)) ? Number(record.updatedAt) : 0;
    return {
        status: /** @type {OrganizeJobScrapeSummary["status"]} */ (status),
        uploadedCount,
        skippedCount,
        warnings,
        updatedAt,
    };
}

/** @param {unknown} rawMeta @returns {Record<string, any>} */
function sanitizeJobMeta(rawMeta) {
    // Strip any accidental sensitive keys recursively from persisted metadata.
    return rawMeta && typeof rawMeta === "object" && !Array.isArray(rawMeta)
        ? cloneSanitizedValue(/** @type {Record<string, any>} */ (rawMeta))
        : {};
}

/** @param {unknown} raw @returns {OrganizeJob | null} */
function sanitizeJob(raw) {
    if (!raw || typeof raw !== "object") return null;
    const record = /** @type {Record<string, any>} */ (raw);
    const id = String(record.id ?? "").trim();
    const accountId = String(record.accountId ?? "").trim();
    if (!id || !accountId) return null;
    const meta = sanitizeJobMeta(record.meta);
    return {
        id,
        accountId,
        carNum: String(record.carNum ?? "").trim(),
        resourceUrl: String(record.resourceUrl ?? "").trim(),
        taskId: String(record.taskId ?? "").trim(),
        taskName: String(record.taskName ?? "").trim(),
        infoHash: String(record.infoHash ?? extractInfoHash(record.resourceUrl)).trim().toLowerCase(),
        targetFolderId: String(record.targetFolderId ?? "0").trim() || "0",
        targetFolderPath: String(record.targetFolderPath ?? "").trim(),
        pendingTargetDirPath: normalizePendingTargetDirPath(record.pendingTargetDirPath),
        dirTemplate: typeof record.dirTemplate === "string" ? record.dirTemplate : "",
        pendingDirFromTemplate: Boolean(record.pendingDirFromTemplate),
        beforeIds: Array.isArray(record.beforeIds)
            ? [...new Set(record.beforeIds.map((/** @type {unknown} */ x) => String(x ?? "").trim()).filter(Boolean))]
            : [],
        beforeFolderIds: normalizeBeforeFolders(record.beforeFolderIds),
        beforeSnapshotTruncated: Boolean(record.beforeSnapshotTruncated),
        beforeSnapshotFailed: Boolean(record.beforeSnapshotFailed),
        status: String(record.status ?? ONE115_ORGANIZE_JOB_STATUS.Queued),
        blockReason: String(record.blockReason ?? ""),
        errorMessage: String(record.errorMessage ?? ""),
        kind: /** @type {OrganizeJob["kind"]} */ (String(record.kind ?? "")),
        resultFolderId: String(record.resultFolderId ?? ""),
        resultFolderName: String(record.resultFolderName ?? ""),
        resultItemId: String(record.resultItemId ?? ""),
        resultItemName: String(record.resultItemName ?? ""),
        bundleItemIds: Array.isArray(record.bundleItemIds)
            ? [...new Set(record.bundleItemIds.map((/** @type {unknown} */ x) => String(x ?? "").trim()).filter(Boolean))]
            : [],
        ambiguousCandidates: sanitizeManualCandidates(record.ambiguousCandidates),
        mergedNewIds: Array.isArray(record.mergedNewIds)
            ? [...new Set(record.mergedNewIds.map((/** @type {unknown} */ x) => String(x ?? "").trim()).filter(Boolean))]
            : [],
        autoOrganize: typeof record.autoOrganize === "boolean" ? record.autoOrganize : undefined,
        flatten: typeof record.flatten === "boolean" ? record.flatten : undefined,
        minSizeMb: typeof record.minSizeMb === "number" && Number.isFinite(record.minSizeMb) ? record.minSizeMb : undefined,
        renameTemplate: typeof record.renameTemplate === "string" ? record.renameTemplate : undefined,
        folderTemplate: typeof record.folderTemplate === "string" ? record.folderTemplate : undefined,
        meta,
        verified: record.verified !== false,
        fc2Layout: record.fc2Layout && typeof record.fc2Layout === "object" ? cloneSanitizedValue(record.fc2Layout) : null,
        plan: record.plan && typeof record.plan === "object" ? sanitizePlanSnapshot(record.plan) : null,
        scrape: sanitizeJobScrape(record.scrape),
        folderTargetName: String(record.folderTargetName ?? ""),
        warnings: Array.isArray(record.warnings) ? record.warnings.map((/** @type {unknown} */ w) => String(w)) : [],
        createdAt: Number(record.createdAt) || 0,
        updatedAt: Number(record.updatedAt) || 0,
        startedAt: typeof record.startedAt === "number" ? record.startedAt : null,
        finishedAt: typeof record.finishedAt === "number" ? record.finishedAt : null,
    };
}

/** @param {OrganizeJob[]} jobs @returns {OrganizeJob[]} */
function trimJobsForStorage(jobs) {
    /** @type {OrganizeJob[]} */
    const active = [];
    /** @type {OrganizeJob[]} */
    const terminal = [];
    for (const job of jobs) {
        if (TERMINAL_STATUSES.has(job.status)) terminal.push(job);
        else active.push(job);
    }
    terminal.sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
    const keptTerminal = terminal.slice(0, MAX_TERMINAL_JOBS);
    const combined = [...active, ...keptTerminal];
    if (combined.length <= MAX_TOTAL_JOBS) return combined;
    const remainingSlots = Math.max(0, MAX_TOTAL_JOBS - active.length);
    return [...active.slice(0, MAX_TOTAL_JOBS), ...keptTerminal.slice(0, remainingSlots)];
}

/** @param {OrganizeJob} job @param {Record<string, any>} settingsSnapshot */
function isAutoOrganizeEnabled(job, settingsSnapshot) {
    if (typeof job.autoOrganize === "boolean") return job.autoOrganize;
    return Boolean(settingsSnapshot?.enable115OfflineAutoOrganize);
}

/** @param {OrganizeJob} job @param {Record<string, any>} settingsSnapshot */
function resolveJobSettings(job, settingsSnapshot) {
    const safeSettings = settingsSnapshot && typeof settingsSnapshot === "object" ? settingsSnapshot : {};
    const flatten = typeof job.flatten === "boolean" ? job.flatten : Boolean(safeSettings.enable115OfflineFlatten);
    const minSizeMb = typeof job.minSizeMb === "number" && Number.isFinite(job.minSizeMb)
        ? job.minSizeMb
        : Number(safeSettings.oneOneFiveOfflineMinSizeMb ?? 150);
    const renameTemplate = typeof job.renameTemplate === "string"
        ? job.renameTemplate
        : String(safeSettings.oneOneFiveRenameTemplate ?? "${code}${suffix}");
    const folderTemplate = typeof job.folderTemplate === "string"
        ? job.folderTemplate
        : String(safeSettings.oneOneFiveOfflineFolderTemplate ?? "${code}${suffix}");
    return { flatten, minSizeMb, renameTemplate, folderTemplate };
}

/** @param {OrganizeJob} job @param {Record<string, any>} settingsSnapshot */
function needsAutomaticProcessing(job, settingsSnapshot) {
    if (TERMINAL_STATUSES.has(job.status)) return false;
    if (job.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady) {
        return isAutoOrganizeEnabled(job, settingsSnapshot) && !job.plan?.cleanupBlocked;
    }
    return true;
}

/** @param {OrganizeJob} job @param {readonly Record<string, any>[]} items */
function matchTaskInList(job, items) {
    if (!Array.isArray(items) || !items.length) return null;
    if (job.taskId) {
        const byId = items.find((item) => String(item?.id ?? "").trim().toLowerCase() === job.taskId.toLowerCase());
        if (byId) return byId;
    }
    if (job.infoHash) {
        const byHash = items.find((item) => String(item?.id ?? "").trim().toLowerCase() === job.infoHash);
        if (byHash) return byHash;
    }
    if (job.taskName) {
        const byTaskName = items.find((item) => sameTaskName(item?.name, job.taskName));
        if (byTaskName) return byTaskName;
    }
    const targetCode = normalizeCodeSafe(job.carNum);
    const matchTarget = job.carNum || targetCode;
    if (targetCode || matchTarget) {
        const byCode = items.find((item) => {
            const name = String(item?.name ?? "");
            if (!name) return false;
            if (targetCode && normalizeCodeSafe(name) === targetCode) return true;
            if (matchTarget && matches115FileName(name, matchTarget)) return true;
            return Boolean(targetCode && name.toUpperCase().includes(targetCode));
        });
        if (byCode) return byCode;
    }
    return null;
}

/** @param {Record<string, any>} item @param {Readonly<OrganizeJob>} job @param {string} expectedCode @returns {boolean} */
function isHighConfidenceJobEntryMatch(item, job, expectedCode) {
    const name = String(item?.name ?? "").trim();
    if (!name) return false;
    if (sameTaskName(name, job.taskName)) return true;
    const matchTarget = job.carNum || expectedCode;
    if (matchTarget && matches115FileName(name, matchTarget)) return true;
    if (expectedCode && normalizeCodeSafe(name) === expectedCode) return true;
    return false;
}

/** @param {unknown} items @returns {any[]} */
function stripPlanItemsTreeRefs(items) {
    if (!Array.isArray(items)) return [];
    return items.map((item) => {
        const sanitized = cloneSanitizedValue(item);
        if (sanitized && typeof sanitized === "object" && !Array.isArray(sanitized) && sanitized.isFolder) {
            // Strip nested folder subtrees from flat plan items; keep non-folder entries intact for safety-rail tests.
            delete sanitized.entries;
            delete sanitized.children;
        }
        return sanitized;
    });
}

/** @param {Record<string, any>} plan */
function sanitizePlanSnapshot(plan) {
    const safeFlatten = plan?.flattenPlan && typeof plan.flattenPlan === "object"
        ? {
            ...cloneSanitizedValue(plan.flattenPlan),
            ...(Object.hasOwn(plan.flattenPlan, "moves") ? { moves: stripPlanItemsTreeRefs(plan.flattenPlan.moves) } : {}),
        }
        : cloneSanitizedValue(plan?.flattenPlan);
    return cloneSanitizedValue({
        kind: plan?.kind,
        keeps: stripPlanItemsTreeRefs(plan?.keeps),
        junk: stripPlanItemsTreeRefs(plan?.junk),
        cleanupBlocked: Boolean(plan?.cleanupBlocked),
        cleanupBlockReason: String(plan?.cleanupBlockReason ?? ""),
        flattenPlan: safeFlatten,
        stats: plan?.stats,
        renames: stripPlanItemsTreeRefs(plan?.renames),
    });
}

export class OneOneFiveOrganizeService {
    /** @param {OrganizeServiceOptions} options */
    constructor(options) {
        if (!options || typeof options !== "object") throw new TypeError("OneOneFiveOrganizeService options are required");
        if (!options.offline) throw new TypeError("OneOneFiveOrganizeService requires offline");
        if (!options.storage) throw new TypeError("OneOneFiveOrganizeService requires storage");

        this.offline = options.offline;
        this.storage = options.storage;
        this.settings = options.settings ?? null;
        this.diagnostics = options.diagnostics ?? null;
        this.scrape = options.scrape ?? null;
        this.onMovieMutated = options.onMovieMutated ?? null;
        this.locks = options.locks === undefined ? globalThis.navigator?.locks ?? null : options.locks;
        this.origin = String(options.origin ?? globalThis.location?.origin ?? "");
        this.now = options.now ?? (() => Date.now());
        /** @type {TimerPort} */
        this.timers = options.timers ?? {
            setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
            clearTimeout: (id) => globalThis.clearTimeout(id),
            setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
            clearInterval: (id) => globalThis.clearInterval(id),
        };
        this.logger = options.logger ?? null;

        this.pollBackoffMs = options.pollBackoffMs?.length ? [...options.pollBackoffMs] : [...DEFAULT_POLL_BACKOFF_MS];
        this.pollTimeoutMs = Number(options.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS);
        this.settleIntervalMs = Number(options.settleIntervalMs ?? DEFAULT_SETTLE_INTERVAL_MS);
        this.settleTimeoutMs = Number(options.settleTimeoutMs ?? DEFAULT_SETTLE_TIMEOUT_MS);
        this.settleStableCount = Math.max(2, Number(options.settleStableCount ?? DEFAULT_SETTLE_STABLE_COUNT));
        this.foldPollAttempts = Math.max(1, Number(options.foldPollAttempts ?? DEFAULT_FOLD_POLL_ATTEMPTS));
        this.foldPollIntervalMs = Number(options.foldPollIntervalMs ?? DEFAULT_FOLD_POLL_INTERVAL_MS);
        this.transientRetryAttempts = Math.max(0, Number(options.transientRetryAttempts ?? DEFAULT_TRANSIENT_RETRY_ATTEMPTS));
        this.transientRetryDelaysMs = options.transientRetryDelaysMs?.length
            ? [...options.transientRetryDelaysMs]
            : [...DEFAULT_TRANSIENT_RETRY_DELAYS_MS];
        this.flattenDelayMs = Number(options.flattenDelayMs ?? DEFAULT_FLATTEN_DELAY_MS);
        this.flattenMoveRetries = Math.max(0, Number(options.flattenMoveRetries ?? DEFAULT_FLATTEN_MOVE_RETRIES));
        this.flattenRetryDelayMs = Number(options.flattenRetryDelayMs ?? DEFAULT_FLATTEN_RETRY_DELAY_MS);
        this.flattenEmptyCheckAttempts = Math.max(1, Number(options.flattenEmptyCheckAttempts ?? DEFAULT_FLATTEN_EMPTY_CHECK_ATTEMPTS));
        this.flattenEmptyCheckIntervalMs = Number(options.flattenEmptyCheckIntervalMs ?? DEFAULT_FLATTEN_EMPTY_CHECK_INTERVAL_MS);
        this.leaderTtlMs = Number(options.leaderTtlMs ?? DEFAULT_LEADER_TTL_MS);
        this.leaderRenewIntervalMs = Number(options.leaderRenewIntervalMs ?? DEFAULT_LEADER_RENEW_INTERVAL_MS);
        this.leaderSettleMs = Number(options.leaderSettleMs ?? DEFAULT_LEADER_SETTLE_MS);
        this.translation = options.translation ?? null;
        this.titleZhTimeoutMs = Number.isFinite(Number(options.titleZhTimeoutMs))
            ? Math.max(0, Number(options.titleZhTimeoutMs))
            : DEFAULT_TITLE_ZH_TIMEOUT_MS;

        this.ownerId = `${this.origin || "local"}:${Math.random().toString(36).slice(2)}:${this.now()}`;
        this.disposed = false;
        this.started = false;
        this.schemaBlocked = false;
        this.schemaBlockMessage = "";

        /** @type {Set<() => void>} */
        this.listeners = new Set();
        /** @type {any[]} */
        this.storageListenerHandles = [];
        this.storageListenersAttached = false;

        /** @type {Promise<void> | null} */
        this.runnerPromise = null;
        /** @type {LifecycleScope | null} */
        this.runnerScope = null;
        /** @type {any} */
        this.renewTimerId = null;
        /** @type {any} */
        this.standbyTimerId = null;
        /** @type {Promise<void>} */
        this.flattenQueue = Promise.resolve();
        /** @type {Promise<void>} */
        this.storageWriteChain = Promise.resolve();
        /** @type {Map<string, { nextPollAt: number, attempt: number }>} */
        this.pollState = new Map();
        /** @type {(() => void) | null} */
        this.pollWakeResolver = null;
        this.lastLiveAccountId = "";
    }

    /** @returns {boolean} */
    hasWebLocks() {
        return Boolean(this.locks && typeof this.locks.request === "function");
    }

    /** @param {string} folderId @returns {string | null} */
    getFolderUrl(folderId) {
        const cid = String(folderId ?? "").trim();
        if (!/^\d+$/.test(cid)) return null;
        if (typeof this.offline?.getFolderUrl === "function") {
            return this.offline.getFolderUrl("one115", cid);
        }
        return `https://115.com/?cid=${encodeURIComponent(cid)}&offset=0&mode=wangpan`;
    }

    /** @param {() => void} listener @returns {() => void} */
    subscribe(listener) {
        if (typeof listener !== "function") throw new TypeError("Organize listener must be a function");
        if (this.disposed) return () => {};
        this.listeners.add(listener);
        this.attachStorageListeners();
        return () => {
            this.listeners.delete(listener);
        };
    }

    emitChanged() {
        for (const listener of [...this.listeners]) {
            try {
                listener();
            } catch (error) {
                this.logger?.error?.("[115-organize] subscriber error", error);
            }
        }
    }

    attachStorageListeners() {
        if (this.disposed || this.storageListenersAttached) return;
        if (typeof this.storage?.listenValue !== "function") return;
        this.storageListenersAttached = true;

        const jobsHandle = this.storage.listenValue(
            ONE115_ORGANIZE_JOBS_KEY,
            (/** @type {string} */ _name, /** @type {unknown} */ _oldVal, /** @type {unknown} */ _newVal, /** @type {boolean} */ remote) => {
                if (this.disposed) return;
                this.readEnvelope();
                if (remote) {
                    this.emitChanged();
                    if (!this.schemaBlocked && this.hasAutomaticWorkPending()) {
                        this.scheduleRunner();
                    }
                }
            },
        );
        if (jobsHandle !== undefined) this.storageListenerHandles.push(jobsHandle);

        const leaderHandle = this.storage.listenValue(
            ONE115_ORGANIZE_LEADER_KEY,
            (/** @type {string} */ _name, /** @type {unknown} */ _oldVal, /** @type {unknown} */ newVal, /** @type {boolean} */ remote) => {
                if (this.disposed || !remote) return;
                const lease = /** @type {Record<string, any> | null} */ (newVal && typeof newVal === "object" ? newVal : null);
                const expiredOrReleased = !lease || Number(lease.expiresAt) <= this.now();
                if (expiredOrReleased && !this.schemaBlocked && this.hasAutomaticWorkPending()) {
                    this.clearStandbyTimer();
                    this.scheduleRunner();
                }
            },
        );
        if (leaderHandle !== undefined) this.storageListenerHandles.push(leaderHandle);
    }

    detachStorageListeners() {
        if (!this.storageListenersAttached) return;
        this.storageListenersAttached = false;
        if (typeof this.storage?.unlistenValue === "function") {
            for (const handle of this.storageListenerHandles) {
                this.storage.unlistenValue(handle);
            }
        }
        this.storageListenerHandles = [];
    }

    /** @returns {{version: number, updatedAt: number, jobs: OrganizeJob[], blocked: boolean}} */
    readEnvelope() {
        const raw = this.storage.getValue(ONE115_ORGANIZE_JOBS_KEY);
        if (raw == null) {
            this.schemaBlocked = false;
            this.schemaBlockMessage = "";
            return { version: ONE115_ORGANIZE_SCHEMA_VERSION, updatedAt: 0, jobs: [], blocked: false };
        }
        if (typeof raw === "object" && !Array.isArray(raw)) {
            const record = /** @type {Record<string, any>} */ (raw);
            if (Number(record.version) > ONE115_ORGANIZE_SCHEMA_VERSION) {
                this.schemaBlocked = true;
                this.schemaBlockMessage = "检测到高版本离线整理队列数据，请升级脚本后再操作";
                return { version: Number(record.version), updatedAt: Number(record.updatedAt) || 0, jobs: [], blocked: true };
            }
            this.schemaBlocked = false;
            this.schemaBlockMessage = "";
            const list = Array.isArray(record.jobs) ? record.jobs : [];
            const jobs = list.map(sanitizeJob).filter((/** @type {OrganizeJob | null} */ item) => Boolean(item));
            return {
                version: ONE115_ORGANIZE_SCHEMA_VERSION,
                updatedAt: Number(record.updatedAt) || 0,
                jobs: /** @type {OrganizeJob[]} */ (jobs),
                blocked: false,
            };
        }
        this.schemaBlocked = false;
        this.schemaBlockMessage = "";
        return { version: ONE115_ORGANIZE_SCHEMA_VERSION, updatedAt: 0, jobs: [], blocked: false };
    }

    assertNotSchemaBlocked() {
        this.readEnvelope();
        if (this.schemaBlocked) {
            throw Object.assign(new Error(this.schemaBlockMessage || "检测到高版本离线整理队列数据"), {
                code: "ORGANIZE_SCHEMA_VERSION_UNSUPPORTED",
            });
        }
    }

    /** @param {(jobs: OrganizeJob[]) => OrganizeJob[]} mutator @param {{scope?: LifecycleScope | null, requireLeadership?: boolean}} [options] @returns {Promise<OrganizeJob[]>} */
    mutateJobs(mutator, options = {}) {
        const requireLeadership = Boolean(options?.requireLeadership);
        const scope = options?.scope ?? null;
        const run = async () => {
            if (this.disposed) {
                throw Object.assign(new Error("整理服务已释放"), { name: "AbortError", code: "ABORTED" });
            }
            if (requireLeadership) {
                this.assertLeadershipActive(scope);
            }
            const envelope = this.readEnvelope();
            if (envelope.blocked) {
                throw Object.assign(new Error(this.schemaBlockMessage || "检测到高版本离线整理队列数据"), {
                    code: "ORGANIZE_SCHEMA_VERSION_UNSUPPORTED",
                });
            }
            const nextJobs = trimJobsForStorage(mutator(envelope.jobs.map((job) => cloneSanitizedValue(job))))
                .map((job) => sanitizeJob(job) ?? cloneSanitizedValue(job));
            if (this.disposed) {
                throw Object.assign(new Error("整理服务已释放"), { name: "AbortError", code: "ABORTED" });
            }
            if (requireLeadership) {
                this.assertLeadershipActive(scope);
            }
            this.storage.setValue(ONE115_ORGANIZE_JOBS_KEY, {
                version: ONE115_ORGANIZE_SCHEMA_VERSION,
                updatedAt: this.now(),
                jobs: nextJobs,
            });
            this.emitChanged();
            return nextJobs;
        };
        const queued = this.storageWriteChain.then(run, run);
        this.storageWriteChain = queued.then(() => undefined, () => undefined);
        return queued;
    }

    /** @param {string} jobId @param {(job: OrganizeJob) => OrganizeJob | void} updater @param {LifecycleScope | null} [scope] @returns {Promise<OrganizeJob | null>} */
    async updateJob(jobId, updater, scope = null) {
        if (scope) {
            this.assertLeadershipActive(scope);
        }
        /** @type {OrganizeJob | null} */
        let updated = null;
        await this.mutateJobs((jobs) => {
            const index = jobs.findIndex((item) => item.id === jobId);
            if (index < 0) return jobs;
            const draft = cloneSanitizedValue(jobs[index]);
            const result = updater(draft);
            const next = result ? result : draft;
            next.updatedAt = this.now();
            const sanitizedNext = sanitizeJob(next) ?? cloneSanitizedValue(next);
            jobs[index] = sanitizedNext;
            updated = cloneSanitizedValue(sanitizedNext);
            return jobs;
        }, scope ? { scope, requireLeadership: true } : undefined);
        return updated;
    }

    /** @param {{accountId?: string}} [options] @returns {readonly Readonly<OrganizeJob>[]} */
    getJobs(options = {}) {
        const envelope = this.readEnvelope();
        if (envelope.blocked) return Object.freeze([]);
        let list = envelope.jobs;
        if (options && Object.hasOwn(options, "accountId")) {
            const targetAccountId = String(options.accountId ?? "").trim();
            if (!targetAccountId) return Object.freeze([]);
            list = list.filter((job) => job.accountId === targetAccountId);
        }
        return deepFreeze(list.map((job) => cloneSanitizedValue(job)));
    }

    /** @param {string} jobId @returns {Readonly<OrganizeJob> | null} */
    getJob(jobId) {
        const id = String(jobId ?? "").trim();
        if (!id) return null;
        const envelope = this.readEnvelope();
        if (envelope.blocked) return null;
        const found = envelope.jobs.find((job) => job.id === id);
        return found ? deepFreeze(cloneSanitizedValue(found)) : null;
    }

    /** @returns {boolean} */
    hasAutomaticWorkPending() {
        const envelope = this.readEnvelope();
        if (envelope.blocked) return false;
        const settingsSnapshot = this.settings?.snapshot?.() ?? {};
        return envelope.jobs.some((job) => needsAutomaticProcessing(job, settingsSnapshot));
    }

    /** Start listening and resume any pending automatic jobs if applicable. */
    start() {
        if (this.disposed) return;
        this.started = true;
        this.attachStorageListeners();
        const envelope = this.readEnvelope();
        if (envelope.blocked) return;
        if (this.hasAutomaticWorkPending()) {
            if (!this.hasWebLocks()) {
                void this.blockAllAutomaticJobsForMissingLocks().catch((error) => {
                    this.logger?.warn?.("[115-organize] failed to mark missing-lock jobs", error);
                });
                return;
            }
            this.scheduleRunner();
        }
    }

    async blockAllAutomaticJobsForMissingLocks() {
        const settingsSnapshot = this.settings?.snapshot?.() ?? {};
        await this.mutateJobs((jobs) => jobs.map((job) => {
            if (!needsAutomaticProcessing(job, settingsSnapshot)) return job;
            return {
                ...job,
                status: ONE115_ORGANIZE_JOB_STATUS.Blocked,
                blockReason: "web-locks-unavailable",
                errorMessage: "当前环境缺少 Web Locks，已暂停后台自动整理",
                updatedAt: this.now(),
                finishedAt: this.now(),
            };
        }));
    }

    /** @param {Record<string, any>} input @returns {Promise<Readonly<OrganizeJob>>} */
    async enqueue(input) {
        if (this.disposed) throw new Error("整理服务已释放");
        this.assertNotSchemaBlocked();
        const accountId = String(input?.accountId ?? "").trim();
        if (!accountId) throw new TypeError("离线整理任务必须包含有效的 accountId");

        this.attachStorageListeners();
        const ts = this.now();
        const jobId = String(input?.id ?? "").trim() || `org_${ts}_${Math.random().toString(36).slice(2, 8)}`;
        const resourceUrl = String(input?.resourceUrl ?? input?.resource ?? "").trim();
        const missingLocks = !this.hasWebLocks();
        const explicitInfoHash = String(input?.infoHash ?? "").trim().toLowerCase();

        /** @type {OrganizeJob} */
        const job = {
            id: jobId,
            accountId,
            carNum: String(input?.carNum ?? "").trim(),
            resourceUrl,
            taskId: String(input?.taskId ?? "").trim(),
            taskName: String(input?.taskName ?? "").trim(),
            infoHash: explicitInfoHash || extractInfoHash(resourceUrl),
            targetFolderId: String(input?.targetFolderId ?? "0").trim() || "0",
            targetFolderPath: String(input?.targetFolderPath ?? "").trim(),
            pendingTargetDirPath: normalizePendingTargetDirPath(input?.pendingTargetDirPath),
            dirTemplate: typeof input?.dirTemplate === "string" ? input.dirTemplate : "",
            pendingDirFromTemplate: Boolean(input?.pendingDirFromTemplate),
            beforeIds: Array.isArray(input?.beforeIds)
                ? [...new Set(input.beforeIds.map((/** @type {unknown} */ id) => String(id ?? "").trim()).filter(Boolean))]
                : [],
            beforeFolderIds: normalizeBeforeFolders(input?.beforeFolderIds),
            beforeSnapshotTruncated: Boolean(input?.beforeSnapshotTruncated),
            beforeSnapshotFailed: Boolean(input?.beforeSnapshotFailed),
            status: missingLocks ? ONE115_ORGANIZE_JOB_STATUS.Blocked : ONE115_ORGANIZE_JOB_STATUS.Queued,
            blockReason: missingLocks ? "web-locks-unavailable" : "",
            errorMessage: missingLocks ? "当前环境缺少 Web Locks，已暂停后台自动整理" : "",
            kind: "",
            resultFolderId: "",
            resultFolderName: "",
            resultItemId: "",
            resultItemName: "",
            bundleItemIds: [],
            ambiguousCandidates: [],
            mergedNewIds: [],
            autoOrganize: typeof input?.autoOrganize === "boolean" ? input.autoOrganize : undefined,
            flatten: typeof input?.flatten === "boolean" ? input.flatten : undefined,
            minSizeMb: typeof input?.minSizeMb === "number" && Number.isFinite(input.minSizeMb) ? input.minSizeMb : undefined,
            renameTemplate: typeof input?.renameTemplate === "string" ? input.renameTemplate : undefined,
            folderTemplate: typeof input?.folderTemplate === "string" ? input.folderTemplate : undefined,
            meta: sanitizeJobMeta(input?.meta),
            verified: input?.verified !== false,
            fc2Layout: input?.fc2Layout && typeof input.fc2Layout === "object" ? cloneSanitizedValue(input.fc2Layout) : null,
            plan: null,
            scrape: sanitizeJobScrape(input?.scrape),
            folderTargetName: "",
            warnings: [],
            createdAt: ts,
            updatedAt: ts,
            startedAt: null,
            finishedAt: missingLocks ? ts : null,
        };

        let existingMatch = /** @type {OrganizeJob | null} */ (null);
        const idempotencyKey = buildJobIdempotencyKey(job);
        await this.mutateJobs((jobs) => {
            if (idempotencyKey) {
                const matched = jobs.find((existing) => (
                    existing.accountId === accountId
                    && (!TERMINAL_STATUSES.has(existing.status) || existing.status === ONE115_ORGANIZE_JOB_STATUS.Blocked)
                    && buildJobIdempotencyKey(existing) === idempotencyKey
                ));
                if (matched) {
                    existingMatch = matched;
                    return jobs;
                }
            }
            return [...jobs, job];
        });
        if (existingMatch) {
            return /** @type {Readonly<OrganizeJob>} */ (deepFreeze(cloneSanitizedValue(existingMatch)));
        }
        if (!missingLocks) {
            this.wakePollWaiters();
            this.scheduleRunner();
        }
        return /** @type {Readonly<OrganizeJob>} */ (deepFreeze(cloneSanitizedValue(job)));
    }

    clearRenewTimer() {
        if (this.renewTimerId !== null) {
            this.timers.clearInterval(this.renewTimerId);
            this.renewTimerId = null;
        }
    }

    clearStandbyTimer() {
        if (this.standbyTimerId !== null) {
            this.timers.clearTimeout(this.standbyTimerId);
            this.standbyTimerId = null;
        }
    }

    /** @param {AbortSignal | null | undefined} signal @returns {Promise<boolean>} */
    async acquireLeadership(signal) {
        if (this.disposed || signal?.aborted) return false;
        const current = /** @type {Record<string, any> | null} */ (this.storage.getValue(ONE115_ORGANIZE_LEADER_KEY));
        const nowTs = this.now();
        if (current && typeof current === "object" && current.ownerId && current.ownerId !== this.ownerId && Number(current.expiresAt) > nowTs) {
            return false;
        }
        const alreadyMine = Boolean(current && current.ownerId === this.ownerId && Number(current.expiresAt) > nowTs);
        const claim = {
            ownerId: this.ownerId,
            origin: this.origin,
            expiresAt: nowTs + this.leaderTtlMs,
            updatedAt: nowTs,
        };
        this.storage.setValue(ONE115_ORGANIZE_LEADER_KEY, claim);
        if (!alreadyMine && this.leaderSettleMs > 0) {
            await waitWithSignal(this.leaderSettleMs, signal, this.timers);
        }
        if (this.disposed || signal?.aborted) return false;
        const latest = /** @type {Record<string, any> | null} */ (this.storage.getValue(ONE115_ORGANIZE_LEADER_KEY));
        return Boolean(latest && latest.ownerId === this.ownerId && Number(latest.expiresAt) > this.now());
    }

    startLeaderRenewal() {
        this.clearRenewTimer();
        this.renewTimerId = this.timers.setInterval(() => {
            if (this.disposed) {
                this.clearRenewTimer();
                return;
            }
            const current = /** @type {Record<string, any> | null} */ (this.storage.getValue(ONE115_ORGANIZE_LEADER_KEY));
            if (!current || current.ownerId !== this.ownerId) {
                this.clearRenewTimer();
                return;
            }
            const nowTs = this.now();
            this.storage.setValue(ONE115_ORGANIZE_LEADER_KEY, {
                ownerId: this.ownerId,
                origin: this.origin,
                expiresAt: nowTs + this.leaderTtlMs,
                updatedAt: nowTs,
            });
        }, this.leaderRenewIntervalMs);
    }

    releaseLeadership() {
        this.clearRenewTimer();
        const current = /** @type {Record<string, any> | null} */ (this.storage.getValue(ONE115_ORGANIZE_LEADER_KEY));
        if (current && current.ownerId === this.ownerId) {
            if (typeof this.storage.removeValue === "function") {
                this.storage.removeValue(ONE115_ORGANIZE_LEADER_KEY);
            } else {
                this.storage.setValue(ONE115_ORGANIZE_LEADER_KEY, null);
            }
        }
    }

    scheduleStandbyWakeup() {
        this.clearStandbyTimer();
        if (this.disposed || this.schemaBlocked || !this.hasAutomaticWorkPending()) return;
        const lease = /** @type {Record<string, any> | null} */ (this.storage.getValue(ONE115_ORGANIZE_LEADER_KEY));
        const waitMs = lease && Number(lease.expiresAt) > this.now()
            ? Math.max(10, Number(lease.expiresAt) - this.now() + 20)
            : 50;
        this.standbyTimerId = this.timers.setTimeout(() => {
            this.standbyTimerId = null;
            if (!this.disposed && !this.schemaBlocked && this.hasAutomaticWorkPending()) {
                this.scheduleRunner();
            }
        }, waitMs);
    }

    scheduleRunner() {
        if (this.disposed || this.schemaBlocked || this.runnerPromise) return;
        if (!this.hasWebLocks()) {
            void this.blockAllAutomaticJobsForMissingLocks().catch((error) => {
                this.logger?.warn?.("[115-organize] block missing locks failed", error);
            });
            return;
        }
        const scope = new LifecycleScope("one115-organize-runner");
        this.runnerScope = scope;
        const promise = this.runWithLocks(scope).finally(() => {
            scope.dispose();
            if (this.runnerScope === scope) this.runnerScope = null;
            if (this.runnerPromise === promise) this.runnerPromise = null;
            if (!this.disposed && !this.schemaBlocked && this.hasAutomaticWorkPending()) {
                const lease = /** @type {Record<string, any> | null} */ (this.storage.getValue(ONE115_ORGANIZE_LEADER_KEY));
                if (!lease || Number(lease.expiresAt) <= this.now()) {
                    this.scheduleRunner();
                } else {
                    this.scheduleStandbyWakeup();
                }
            }
        });
        this.runnerPromise = promise;
    }

    /** @template T @param {(scope: LifecycleScope) => Promise<T>} fn @returns {Promise<T>} */
    async withExclusiveLeadership(fn) {
        if (this.disposed) throw new Error("整理服务已释放");
        if (!this.hasWebLocks()) {
            throw Object.assign(new Error("当前环境缺少 Web Locks，无法安全执行整理操作"), {
                code: "WEB_LOCKS_UNAVAILABLE",
            });
        }
        const scope = new LifecycleScope("one115-organize-op");
        try {
            return await /** @type {LockManager} */ (this.locks).request(ONE115_ORGANIZE_LOCK_NAME, async () => {
                if (this.disposed) throw Object.assign(new Error("操作已取消"), { name: "AbortError", code: "ABORTED" });
                const acquired = await this.acquireLeadership(scope.signal);
                if (!acquired) {
                    throw Object.assign(new Error("另一个页面正在执行整理，请稍后重试"), { code: "LEADERSHIP_BUSY" });
                }
                this.startLeaderRenewal();
                try {
                    return await fn(scope);
                } finally {
                    this.releaseLeadership();
                }
            });
        } finally {
            scope.dispose();
        }
    }

    /** @param {LifecycleScope} scope */
    async runWithLocks(scope) {
        if (this.disposed || scope.disposed || !this.hasWebLocks()) return;
        try {
            await /** @type {LockManager} */ (this.locks).request(ONE115_ORGANIZE_LOCK_NAME, async () => {
                if (this.disposed || scope.disposed) return;
                const acquired = await this.acquireLeadership(scope.signal);
                if (!acquired) {
                    this.scheduleStandbyWakeup();
                    return;
                }
                this.startLeaderRenewal();
                try {
                    await this.processPendingJobs(scope);
                } finally {
                    this.releaseLeadership();
                }
            });
        } catch (error) {
            if (!isAbortError(error)) {
                this.logger?.error?.("[115-organize] runner failed", error);
            }
        }
    }

    /** @param {LifecycleScope | null | undefined} scope */
    assertLeadershipActive(scope) {
        if (this.disposed) throw Object.assign(new Error("整理服务已释放"), { name: "AbortError", code: "ABORTED" });
        scope?.assertActive?.();
        const lease = /** @type {Record<string, any> | null} */ (this.storage.getValue(ONE115_ORGANIZE_LEADER_KEY));
        if (!lease || lease.ownerId !== this.ownerId || Number(lease.expiresAt) <= this.now()) {
            throw Object.assign(new Error("当前标签页已失去整理领导权"), { code: "LEADERSHIP_LOST" });
        }
    }

    /** @param {OrganizeJob} job @param {LifecycleScope} scope */
    async assertSafeToWrite(job, scope) {
        this.assertLeadershipActive(scope);
        await this.assertExpectedAccount(job.accountId, scope);
    }

    /** @param {string} expectedAccountId @param {LifecycleScope} scope */
    async assertExpectedAccount(expectedAccountId, scope) {
        if (!expectedAccountId || typeof this.offline?.getAccountIdentity !== "function") return;
        const identity = await this.offline.getAccountIdentity("one115", { scope });
        const liveAccountId = String(identity?.accountId ?? "").trim();
        if (liveAccountId !== expectedAccountId) {
            throw Object.assign(new Error("115 账号已切换，已安全暂停整理"), { code: "PAN115_ACCOUNT_MISMATCH" });
        }
    }

    /** @param {LifecycleScope} scope */
    async getLiveAccountId(scope) {
        if (typeof this.offline?.getAccountIdentity !== "function") return "";
        try {
            const identity = await this.offline.getAccountIdentity("one115", { scope });
            return String(identity?.accountId ?? "").trim();
        } catch (error) {
            if (isAbortError(error)) throw error;
            return "";
        }
    }

    wakePollWaiters() {
        const resolver = this.pollWakeResolver;
        if (resolver) {
            this.pollWakeResolver = null;
            resolver();
        }
    }

    /** @param {number} ms @param {LifecycleScope} scope @returns {Promise<"timeout" | "woken">} */
    waitForNextPoll(ms, scope) {
        const signal = scope?.signal;
        if (signal?.aborted) {
            return Promise.reject(Object.assign(new Error("操作已取消"), { name: "AbortError", code: "ABORTED" }));
        }
        const duration = Math.max(1, Number(ms) || 1);
        return new Promise((resolve, reject) => {
            let settled = false;
            const cleanup = () => {
                if (this.pollWakeResolver === onWake) {
                    this.pollWakeResolver = null;
                }
                signal?.removeEventListener("abort", onAbort);
            };
            const onAbort = () => {
                if (settled) return;
                settled = true;
                this.timers.clearTimeout(timerId);
                cleanup();
                reject(Object.assign(new Error("操作已取消"), { name: "AbortError", code: "ABORTED" }));
            };
            const onWake = () => {
                if (settled) return;
                settled = true;
                this.timers.clearTimeout(timerId);
                cleanup();
                resolve("woken");
            };
            const timerId = this.timers.setTimeout(() => {
                if (settled) return;
                settled = true;
                cleanup();
                resolve("timeout");
            }, duration);
            this.pollWakeResolver = onWake;
            signal?.addEventListener("abort", onAbort, { once: true });
        });
    }

    /**
     * Fetch task list pages once for a batch of polling jobs, stopping early once all jobs match or end of list is reached.
     * @param {readonly OrganizeJob[]} jobs
     * @param {LifecycleScope} scope
     * @param {number} [maxPages]
     * @returns {Promise<Map<string, Record<string, any> | null>>}
     */
    async fetchTaskPagesForJobs(jobs, scope, maxPages = MAX_TASK_LIST_PAGES) {
        /** @type {Map<string, Record<string, any> | null>} */
        const matchedMap = new Map();
        for (const job of jobs) matchedMap.set(job.id, null);
        if (!jobs.length) return matchedMap;

        const pageLimit = Math.max(1, Number(maxPages) || MAX_TASK_LIST_PAGES);
        const remaining = [...jobs];
        let seenCount = 0;

        for (let page = 1; page <= pageLimit; page++) {
            this.assertLeadershipActive(scope);
            const taskList = await this.callReadWithRetry(
                () => this.offline.listTasks("one115", { page, scope }),
                scope,
            );
            const items = Array.isArray(taskList?.items) ? taskList.items : [];
            seenCount += items.length;

            for (let i = remaining.length - 1; i >= 0; i--) {
                const job = remaining[i];
                const hit = matchTaskInList(job, items);
                if (hit) {
                    matchedMap.set(job.id, hit);
                    remaining.splice(i, 1);
                }
            }

            if (!remaining.length) break;
            if (!items.length) break;
            const total = Number(taskList?.total);
            if (Number.isFinite(total) && total >= 0 && seenCount >= total) break;
            if (taskList?.hasMore === false) break;
        }
        return matchedMap;
    }

    /** @param {Readonly<OrganizeJob>} job @param {LifecycleScope} scope @param {number} [maxPages] */
    async listTasksMatchingJob(job, scope, maxPages = MAX_TASK_LIST_PAGES) {
        const matched = await this.fetchTaskPagesForJobs([job], scope, maxPages);
        return matched.get(job.id) ?? null;
    }

    /** @param {LifecycleScope} scope */
    async processPendingJobs(scope) {
        try {
            while (!this.disposed && !scope.disposed) {
                this.assertLeadershipActive(scope);
                const envelope = this.readEnvelope();
                if (envelope.blocked) return;
                const settingsSnapshot = this.settings?.snapshot?.() ?? {};
                const liveAccountId = await this.getLiveAccountId(scope);
                this.assertLeadershipActive(scope);

                if (liveAccountId && this.lastLiveAccountId && liveAccountId !== this.lastLiveAccountId) {
                    this.pollState.clear();
                }
                if (liveAccountId) {
                    this.lastLiveAccountId = liveAccountId;
                }

                const activePollIds = new Set(
                    envelope.jobs
                        .filter((job) => !job.kind && (job.status === ONE115_ORGANIZE_JOB_STATUS.Queued || job.status === ONE115_ORGANIZE_JOB_STATUS.Polling))
                        .map((job) => job.id),
                );
                for (const key of this.pollState.keys()) {
                    if (!activePollIds.has(key)) this.pollState.delete(key);
                }

                const candidates = envelope.jobs.filter((job) => needsAutomaticProcessing(job, settingsSnapshot));
                if (!candidates.length) {
                    this.pollState.clear();
                    return;
                }

                const accountJobs = liveAccountId
                    ? candidates.filter((job) => job.accountId === liveAccountId)
                    : candidates;

                if (!accountJobs.length) {
                    // Only interrupt in-flight jobs of another account; leave untouched Queued jobs of another account alone.
                    const inFlightForeign = candidates.find((job) => job.status !== ONE115_ORGANIZE_JOB_STATUS.Queued);
                    if (inFlightForeign) {
                        await this.markAccountMismatch(inFlightForeign.id, scope);
                        continue;
                    }
                    return;
                }

                // Priority 1: advance earliest job already past polling (Settling / PlanReady / Executing / claimed kind).
                const laterStageJob = accountJobs.find(
                    (job) => Boolean(job.kind)
                        || (job.status !== ONE115_ORGANIZE_JOB_STATUS.Queued && job.status !== ONE115_ORGANIZE_JOB_STATUS.Polling),
                );
                if (laterStageJob) {
                    this.pollState.delete(laterStageJob.id);
                    await this.runJobLifecycle(laterStageJob.id, scope);
                    continue;
                }

                // Priority 2: only Queued/Polling jobs remain; batch-fetch cloud tasks and serve ready siblings first.
                const pollingJobs = accountJobs;
                const batchPollStartedAt = this.now();
                /** @type {Map<string, Record<string, any> | null>} */
                let matchedMap;
                try {
                    matchedMap = await this.fetchTaskPagesForJobs(pollingJobs, scope, MAX_TASK_LIST_PAGES);
                } catch (error) {
                    if (isAbortError(error) || isLeadershipLostError(error)) throw error;
                    if (isAccountMismatchError(error)) {
                        await this.markAccountMismatch(pollingJobs[0].id, scope);
                        continue;
                    }
                    this.pollState.delete(pollingJobs[0].id);
                    await this.recordJobFailure(pollingJobs[0].id, error, scope);
                    continue;
                }

                const readyCloudJob = pollingJobs.find((job) => {
                    const matched = matchedMap.get(job.id);
                    return Boolean(matched && (isTaskFailedStatus(matched.status) || isTaskDoneStatus(matched.status)));
                });
                if (readyCloudJob) {
                    this.pollState.delete(readyCloudJob.id);
                    await this.runJobLifecycle(readyCloudJob.id, scope, {
                        prefetchedTask: matchedMap.get(readyCloudJob.id),
                        pollStartedAt: batchPollStartedAt,
                    });
                    continue;
                }

                const nowTs = this.now();
                const dueJobs = pollingJobs.filter((job) => {
                    const state = this.pollState.get(job.id);
                    return !state || state.nextPollAt <= nowTs;
                });
                const jobsToStep = dueJobs.length ? dueJobs : [];

                let advancedReady = false;
                for (const job of jobsToStep) {
                    this.assertLeadershipActive(scope);
                    const outcome = await this.stepPollingJob(
                        job,
                        matchedMap.get(job.id) ?? null,
                        pollingJobs,
                        scope,
                        batchPollStartedAt,
                    );
                    if (outcome === "ready") {
                        this.pollState.delete(job.id);
                        await this.runJobLifecycle(job.id, scope, { skipPolling: true });
                        advancedReady = true;
                        break;
                    }
                    if (outcome === "terminal") {
                        this.pollState.delete(job.id);
                        advancedReady = true;
                    }
                }
                if (advancedReady) continue;

                let minNextPollAt = Infinity;
                for (const job of pollingJobs) {
                    const state = this.pollState.get(job.id);
                    if (state && state.nextPollAt < minNextPollAt) {
                        minNextPollAt = state.nextPollAt;
                    }
                }
                if (!Number.isFinite(minNextPollAt)) continue;
                const sleepStartNow = this.now();
                const waitMs = Math.max(1, minNextPollAt - sleepStartNow);
                const wakeReason = await this.waitForNextPoll(waitMs, scope);
                if (wakeReason === "timeout") {
                    const postSleepNow = this.now();
                    if (postSleepNow < minNextPollAt) {
                        for (const state of this.pollState.values()) {
                            if (state.nextPollAt <= minNextPollAt) {
                                state.nextPollAt = postSleepNow;
                            }
                        }
                    }
                }
            }
        } catch (error) {
            if (isLeadershipLostError(error)) return;
            throw error;
        }
    }

    /** @param {string} jobId @param {LifecycleScope | null} [scope] */
    async markAccountMismatch(jobId, scope = null) {
        await this.updateJob(jobId, (draft) => {
            draft.status = ONE115_ORGANIZE_JOB_STATUS.Blocked;
            draft.blockReason = "account-mismatch";
            draft.errorMessage = "115 账号已切换，已安全暂停整理";
            draft.finishedAt = this.now();
        }, scope);
    }

    /** @param {unknown} error @returns {string} */
    formatOrganizeFailureSummary(error) {
        const baseMessage = redactSensitiveText(errorMessage(error)) || "未知错误";
        const details = error && typeof error === "object" ? /** @type {Record<string, any>} */ (error).details : null;
        if (!details || typeof details !== "object") return baseMessage;

        const rawStep = typeof details.step === "string" ? details.step.trim() : "";
        const step = DIAGNOSTIC_STEP_PATTERN.test(rawStep) ? redactSensitiveText(rawStep) : "";
        const rawDomain = typeof details.domain === "string" ? details.domain.trim().toLowerCase() : "";
        const domain = DIAGNOSTIC_DOMAIN_PATTERN.test(rawDomain) ? redactSensitiveText(rawDomain) : "";
        const rawOssCode = typeof details.ossCode === "string" ? details.ossCode.trim() : "";
        const ossCode = DIAGNOSTIC_OSS_CODE_PATTERN.test(rawOssCode) ? redactSensitiveText(rawOssCode) : "";
        const rawOssRequestId = typeof details.ossRequestId === "string" ? details.ossRequestId.trim() : "";
        const ossRequestId = DIAGNOSTIC_OSS_REQUEST_ID_PATTERN.test(rawOssRequestId) ? redactSensitiveText(rawOssRequestId) : "";
        const rawResponseClass = typeof details.responseClass === "string" ? details.responseClass.trim().toLowerCase() : "";
        const responseClass = DIAGNOSTIC_RESPONSE_CLASSES.has(rawResponseClass) ? rawResponseClass : "";

        if (step || domain || ossCode || ossRequestId || responseClass) {
            /** @type {string[]} */
            const parts = [];
            if (step) parts.push(step);
            if (domain) parts.push(domain);
            const statusText = sanitizeHttpStatus(details.status);
            if (statusText) parts.push(`HTTP ${statusText}`);
            if (ossCode) parts.push(ossCode);
            if (ossRequestId) parts.push(`req=${ossRequestId}`);
            if (responseClass) parts.push(responseClass);
            return parts.length ? `${baseMessage} [${parts.join(" · ")}]` : baseMessage;
        }

        const safeStatus = sanitizeHttpStatus(details.status);
        const hasDiagnosticMeta = (
            Boolean(safeStatus)
            || details.contentType !== undefined
            || details.bodyLength !== undefined
            || details.snippet !== undefined
        );
        if (!hasDiagnosticMeta) return baseMessage;
        const statusText = safeStatus || "?";
        const contentTypeText = redactSensitiveText(details.contentType ?? "") || "unknown";
        const bodyLenNum = Number(details.bodyLength ?? 0);
        const bodyLengthText = Number.isFinite(bodyLenNum) ? bodyLenNum : 0;
        const safeSnippet = details.snippet == null ? "" : redactSensitiveText(details.snippet).slice(0, 64);
        const tail = `[HTTP ${statusText} · ${contentTypeText} · len=${bodyLengthText}${safeSnippet ? ` · ${safeSnippet}` : ""}]`;
        return `${baseMessage} ${tail}`;
    }

    /** @template T @param {() => Promise<T>} action @param {LifecycleScope | null | undefined} scope @returns {Promise<T>} */
    async callReadWithRetry(action, scope) {
        let attempt = 0;
        while (true) {
            this.assertLeadershipActive(scope);
            try {
                return await action();
            } catch (error) {
                if (!isTransientReadError(error) || attempt >= this.transientRetryAttempts) {
                    throw error;
                }
                const delay = this.transientRetryDelaysMs[Math.min(attempt, this.transientRetryDelaysMs.length - 1)] ?? 1500;
                attempt += 1;
                await waitWithSignal(delay, scope?.signal, this.timers);
                this.assertLeadershipActive(scope);
            }
        }
    }

    /** @param {string} jobId @param {unknown} error @param {LifecycleScope | null} scope @param {string} [fallbackCode] */
    async recordJobFailure(jobId, error, scope, fallbackCode = "ORGANIZE_FAILED") {
        const formattedMessage = this.formatOrganizeFailureSummary(error);
        const record = /** @type {Record<string, any> | null} */ (error && typeof error === "object" ? error : null);
        const code = String(record?.code ?? fallbackCode);
        const details = sanitizeFailureDetails(record?.details);
        await this.updateJob(jobId, (draft) => {
            draft.status = ONE115_ORGANIZE_JOB_STATUS.Failed;
            draft.errorMessage = formattedMessage;
            draft.finishedAt = this.now();
        }, scope);
        this.diagnostics?.recordError?.({
            source: "115-organize",
            featureId: "external-bridge",
            code,
            message: formattedMessage,
            details,
        });
    }

    /** @param {string} jobId @param {LifecycleScope} scope @param {{prefetchedTask?: Record<string, any> | null, skipPolling?: boolean, pollStartedAt?: number}} [options] */
    async runJobLifecycle(jobId, scope, options = {}) {
        try {
            this.assertLeadershipActive(scope);
            let job = this.getJob(jobId);
            if (!job) return;
            const settingsSnapshot = this.settings?.snapshot?.() ?? {};
            if (!needsAutomaticProcessing(job, settingsSnapshot)) return;

            if (!options?.skipPolling && !job.kind && (job.status === ONE115_ORGANIZE_JOB_STATUS.Queued || job.status === ONE115_ORGANIZE_JOB_STATUS.Polling)) {
                const polled = await this.runPollingStage(job, scope, {
                    prefetchedTask: options?.prefetchedTask,
                    pollStartedAt: options?.pollStartedAt,
                });
                if (!polled) return;
                job = this.getJob(jobId);
                if (!job || TERMINAL_STATUSES.has(job.status)) return;
            }

            if (!job.kind) {
                const resolved = await this.resolveResultTarget(job, scope);
                if (!resolved) return;
                job = this.getJob(jobId);
                if (!job || TERMINAL_STATUSES.has(job.status)) return;
            }

            if (job.pendingTargetDirPath || !job.plan || job.status === ONE115_ORGANIZE_JOB_STATUS.Settling) {
                await this.ensureJobTitleZh(job, scope);
                job = this.getJob(jobId);
                if (!job || TERMINAL_STATUSES.has(job.status)) return;
            }

            if (job.pendingTargetDirPath && !TERMINAL_STATUSES.has(job.status)) {
                const relocated = await this.relocatePendingTarget(job, scope);
                if (!relocated) return;
                job = this.getJob(jobId);
                if (!job || TERMINAL_STATUSES.has(job.status)) return;
            }

            if (job.kind === "flat-bundle" && !job.pendingTargetDirPath && !TERMINAL_STATUSES.has(job.status)) {
                const latestFoldSettings = resolveJobSettings(job, this.settings?.snapshot?.() ?? {});
                const alreadyFallback = job.warnings.some((w) => w.includes("多文件折入新目录"));
                if (!alreadyFallback && !latestFoldSettings.flatten && job.verified !== false && String(latestFoldSettings.folderTemplate || "").trim()) {
                    const folded = await this.tryFoldFlatBundleForJob(job, latestFoldSettings.folderTemplate, scope);
                    if (!folded) return;
                    job = this.getJob(jobId);
                    if (!job || TERMINAL_STATUSES.has(job.status)) return;
                }
            }

            if (!job.plan && (job.status === ONE115_ORGANIZE_JOB_STATUS.Queued || job.status === ONE115_ORGANIZE_JOB_STATUS.Settling)) {
                await this.runSettlingStage(job, scope);
                job = this.getJob(jobId);
                if (!job || TERMINAL_STATUSES.has(job.status)) return;
            }

            if (!job.plan || job.status === ONE115_ORGANIZE_JOB_STATUS.Settling) {
                await this.buildAndSavePlan(job, scope);
                job = this.getJob(jobId);
                if (!job || TERMINAL_STATUSES.has(job.status)) return;
            }

            const latestSettings = this.settings?.snapshot?.() ?? {};
            if (
                (job.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady && isAutoOrganizeEnabled(job, latestSettings) && !job.plan?.cleanupBlocked)
                || job.status === ONE115_ORGANIZE_JOB_STATUS.Executing
            ) {
                await this.runExecutionStage(job, scope);
            }
        } catch (error) {
            if (isAbortError(error)) return;
            if (isLeadershipLostError(error)) throw error;
            if (isAccountMismatchError(error)) {
                await this.markAccountMismatch(jobId, scope);
                return;
            }
            await this.recordJobFailure(jobId, error, scope);
        }
    }

    /**
     * Persist matched cloud task metadata while transitioning/maintaining Polling state.
     * @param {Readonly<OrganizeJob>} job
     * @param {Record<string, any> | null} matchedTask
     * @param {number} startAt
     * @param {LifecycleScope} scope
     */
    async syncPollingJobState(job, matchedTask, startAt, scope) {
        const matchedName = String(matchedTask?.name ?? "").trim();
        const matchedId = String(matchedTask?.id ?? "").trim();
        const matchedHash = /^[a-f0-9]{32,40}$/i.test(matchedId) ? matchedId.toLowerCase() : "";
        const needsUpdate = (
            job.status !== ONE115_ORGANIZE_JOB_STATUS.Polling
            || job.startedAt == null
            || (Boolean(matchedName) && job.taskName !== matchedName)
            || (Boolean(matchedId) && !job.taskId)
            || (Boolean(matchedHash) && !job.infoHash)
        );
        if (!needsUpdate) return job;
        const updated = await this.updateJob(job.id, (draft) => {
            draft.status = ONE115_ORGANIZE_JOB_STATUS.Polling;
            draft.startedAt ??= startAt;
            if (matchedName) draft.taskName = matchedName;
            if (matchedId && !draft.taskId) draft.taskId = matchedId;
            if (matchedHash && !draft.infoHash) draft.infoHash = matchedHash;
        }, scope);
        return updated ?? job;
    }

    /**
     * Perform one non-blocking poll check for a Queued/Polling job and update memory pollState when waiting.
     * @param {Readonly<OrganizeJob>} initialJob
     * @param {Record<string, any> | null} matchedTask
     * @param {readonly OrganizeJob[]} pollingSiblings
     * @param {LifecycleScope} scope
     * @param {number} [pollStartedAt]
     * @returns {Promise<"ready" | "pending" | "terminal">}
     */
    async stepPollingJob(initialJob, matchedTask, pollingSiblings, scope, pollStartedAt) {
        try {
            const startAt = initialJob.startedAt ?? pollStartedAt ?? this.now();
            const job = await this.syncPollingJobState(initialJob, matchedTask, startAt, scope);

            if (matchedTask) {
                if (isTaskFailedStatus(matchedTask.status)) {
                    await this.recordJobFailure(
                        job.id,
                        Object.assign(new Error("115 离线任务下载失败"), {
                            code: "OFFLINE_TASK_FAILED",
                            details: { jobId: job.id },
                        }),
                        scope,
                        "OFFLINE_TASK_FAILED",
                    );
                    return "terminal";
                }
                if (isTaskDoneStatus(matchedTask.status)) {
                    return "ready";
                }
            }

            const taskStillRunning = Boolean(matchedTask && isTaskInProgressStatus(matchedTask.status));
            if (!taskStillRunning) {
                this.assertLeadershipActive(scope);
                const dir = await this.listAllDirectory(job.targetFolderId, scope);
                const beforeIdSet = new Set(job.beforeIds);
                const newItems = dir.items.filter((item) => {
                    const id = readEntryId(item);
                    return Boolean(id) && !beforeIdSet.has(id);
                });
                const expectedCode = normalizeCodeSafe(job.carNum || job.meta?.code || "");
                const hasActiveSiblingInDir = pollingSiblings.some(
                    (s) => s.id !== job.id
                        && s.accountId === job.accountId
                        && s.targetFolderId === job.targetFolderId
                        && !s.kind
                        && (s.status === ONE115_ORGANIZE_JOB_STATUS.Queued || s.status === ONE115_ORGANIZE_JOB_STATUS.Polling),
                );

                if (hasActiveSiblingInDir) {
                    const highConfidenceHit = newItems.some((item) => isHighConfidenceJobEntryMatch(item, job, expectedCode));
                    if (highConfidenceHit) return "ready";
                    if (expectedCode) {
                        for (const snap of job.beforeFolderIds) {
                            if (snap.code !== expectedCode || !Array.isArray(snap.childIds)) continue;
                            const baselineSet = new Set(snap.childIds);
                            const subDir = await this.listAllDirectory(snap.folderId, scope);
                            const addedHighConfidence = subDir.items.some((item) => {
                                const id = readEntryId(item);
                                return Boolean(id) && !baselineSet.has(id) && isHighConfidenceJobEntryMatch(item, job, expectedCode);
                            });
                            if (addedHighConfidence) return "ready";
                        }
                    }
                } else if (newItems.length > 0) {
                    return "ready";
                }
            }

            if (this.now() - startAt >= this.pollTimeoutMs) {
                await this.updateJob(job.id, (draft) => {
                    draft.status = ONE115_ORGANIZE_JOB_STATUS.TimedOut;
                    draft.errorMessage = "任务已添加，稍后去网盘查看";
                    draft.finishedAt = this.now();
                }, scope);
                return "terminal";
            }

            const prevState = this.pollState.get(job.id);
            const attempt = prevState?.attempt ?? 0;
            const delay = this.pollBackoffMs[Math.min(attempt, this.pollBackoffMs.length - 1)] ?? 2000;
            this.pollState.set(job.id, {
                attempt: attempt + 1,
                nextPollAt: this.now() + delay,
            });
            return "pending";
        } catch (error) {
            if (isAbortError(error) || isLeadershipLostError(error)) throw error;
            if (isAccountMismatchError(error)) {
                await this.markAccountMismatch(initialJob.id, scope);
                return "terminal";
            }
            await this.recordJobFailure(initialJob.id, error, scope);
            return "terminal";
        }
    }

    /** @param {Readonly<OrganizeJob>} initialJob @param {LifecycleScope} scope @param {{prefetchedTask?: Record<string, any> | null, pollStartedAt?: number}} [options] @returns {Promise<boolean>} */
    async runPollingStage(initialJob, scope, options = {}) {
        const startAt = initialJob.startedAt ?? options?.pollStartedAt ?? this.now();
        let currentJob = initialJob;
        let attempt = 0;
        let prefetched = options?.prefetchedTask;

        while (!this.disposed && !scope.disposed) {
            this.assertLeadershipActive(scope);
            await this.assertExpectedAccount(currentJob.accountId, scope);
            this.assertLeadershipActive(scope);

            const matchedTask = prefetched !== undefined
                ? prefetched
                : await this.listTasksMatchingJob(currentJob, scope, MAX_TASK_LIST_PAGES);
            prefetched = undefined;

            const activeSiblings = this.readEnvelope().jobs.filter(
                (s) => s.id !== currentJob.id
                    && s.accountId === currentJob.accountId
                    && s.targetFolderId === currentJob.targetFolderId
                    && !s.kind
                    && (s.status === ONE115_ORGANIZE_JOB_STATUS.Queued || s.status === ONE115_ORGANIZE_JOB_STATUS.Polling),
            );
            const outcome = await this.stepPollingJob(currentJob, matchedTask, activeSiblings, scope, startAt);
            if (outcome === "ready") return true;
            if (outcome === "terminal") return false;

            currentJob = this.getJob(currentJob.id) ?? currentJob;
            const delay = this.pollBackoffMs[Math.min(attempt, this.pollBackoffMs.length - 1)] ?? 2000;
            attempt += 1;
            await waitWithSignal(delay, scope.signal, this.timers);
        }
        return false;
    }

    /**
     * Build sanitized, capped manual selection candidates sorted by newness and match priority.
     * @param {readonly Record<string, any>[]} dirItems
     * @param {Set<string>} beforeIdSet
     * @param {Readonly<OrganizeJob>} job
     * @param {string} expectedCode
     * @param {{ snapshotIncomplete?: boolean }} [options]
     * @returns {OrganizeManualCandidate[]}
     */
    buildManualCandidates(dirItems, beforeIdSet, job, expectedCode, options = {}) {
        const snapshotIncomplete = Boolean(options?.snapshotIncomplete ?? (job.beforeSnapshotTruncated || job.beforeSnapshotFailed));
        /** @type {OrganizeManualCandidate[]} */
        const matchFolders = [];
        /** @type {OrganizeManualCandidate[]} */
        const matchFiles = [];
        /** @type {OrganizeManualCandidate[]} */
        const miscItems = [];
        /** @type {OrganizeManualCandidate[]} */
        const otherCodeItems = [];

        for (const item of dirItems) {
            const id = readEntryId(item);
            if (!id) continue;
            const name = String(item?.name ?? "").trim();
            const isFolder = Boolean(item?.isFolder);
            const sizeNum = Number(item?.size);
            const size = Number.isFinite(sizeNum) && sizeNum >= 0 ? sizeNum : 0;
            const isNew = snapshotIncomplete ? false : !beforeIdSet.has(id);

            if (isHighConfidenceJobEntryMatch(item, job, expectedCode)) {
                const hint = isFolder ? "match-folder" : "match-file";
                const entry = { id, name, isFolder, size, isNew, hint };
                if (isFolder) matchFolders.push(entry);
                else matchFiles.push(entry);
            } else if (extractLocal115Code(name)) {
                otherCodeItems.push({ id, name, isFolder, size, isNew, hint: "other-code" });
            } else {
                miscItems.push({ id, name, isFolder, size, isNew, hint: "misc" });
            }
        }

        /** @param {OrganizeManualCandidate[]} bucket */
        const sortByNew = (bucket) => (snapshotIncomplete
            ? bucket
            : [...bucket].sort((a, b) => (b.isNew ? 1 : 0) - (a.isNew ? 1 : 0)));

        const rankedMatchFiles = rank115Candidates(matchFiles).map(({ lowPriorityReason: _lp, ...rest }) => rest);
        const ordered = [
            ...sortByNew(matchFolders),
            ...sortByNew(rankedMatchFiles),
            ...sortByNew(miscItems),
            ...sortByNew(otherCodeItems),
        ];
        return sanitizeManualCandidates(ordered);
    }

    /**
     * @param {Readonly<OrganizeJob>} job
     * @param {readonly Record<string, any>[]} dirItems
     * @param {Set<string>} beforeIdSet
     * @param {string} expectedCode
     * @param {string} blockReason
     * @param {string} message
     * @param {LifecycleScope} scope
     * @param {{ snapshotIncomplete?: boolean }} [options]
     * @returns {Promise<false>}
     */
    async blockWithAmbiguousCandidates(job, dirItems, beforeIdSet, expectedCode, blockReason, message, scope, options = {}) {
        const candidates = this.buildManualCandidates(dirItems, beforeIdSet, job, expectedCode, options);
        await this.updateJob(job.id, (draft) => {
            draft.status = ONE115_ORGANIZE_JOB_STATUS.Blocked;
            draft.blockReason = blockReason;
            draft.errorMessage = message;
            draft.ambiguousCandidates = candidates;
            draft.finishedAt = this.now();
        }, scope);
        return false;
    }

    /**
     * Claim a single flat file (folding into a work folder when configured, or keeping flat).
     * @param {Readonly<OrganizeJob>} job
     * @param {Record<string, any>} single
     * @param {string} targetDirPath
     * @param {{flatten: boolean, folderTemplate: string}} resolvedSettings
     * @param {LifecycleScope} scope
     * @param {{clearBlocked?: boolean}} [options]
     * @returns {Promise<boolean>}
     */
    async claimSingleFlatFile(job, single, targetDirPath, resolvedSettings, scope, options = {}) {
        const singleId = readEntryId(single);
        const clearBlocked = Boolean(options?.clearBlocked);
        let foldFallbackWarning = "";
        // Single flat file: fold into a newly created folder unless pendingTargetDirPath defers folder creation to relocatePendingTarget.
        if (!job.pendingTargetDirPath && !resolvedSettings.flatten && job.verified !== false && String(resolvedSettings.folderTemplate || "").trim()) {
            const folded = await this.tryFoldFlatResult(job, single, targetDirPath, resolvedSettings.folderTemplate, scope);
            if (folded?.status === "folded") {
                await this.updateJob(job.id, (draft) => {
                    draft.kind = "folder";
                    draft.resultFolderId = folded.folderId;
                    draft.resultFolderName = folded.folderName;
                    draft.resultItemId = singleId;
                    draft.resultItemName = String(single.name ?? "");
                    draft.bundleItemIds = [];
                    if (clearBlocked) {
                        draft.blockReason = "";
                        draft.errorMessage = "";
                        draft.ambiguousCandidates = [];
                        draft.finishedAt = null;
                    }
                    draft.status = ONE115_ORGANIZE_JOB_STATUS.Settling;
                }, scope);
                return true;
            }
            if (folded?.status === "unconfirmed") {
                await this.updateJob(job.id, (draft) => {
                    draft.kind = "folder";
                    draft.resultFolderId = folded.folderId;
                    draft.resultFolderName = folded.folderName;
                    draft.resultItemId = singleId;
                    draft.resultItemName = String(single.name ?? "");
                    draft.bundleItemIds = [];
                    draft.ambiguousCandidates = [];
                    draft.status = ONE115_ORGANIZE_JOB_STATUS.Blocked;
                    draft.blockReason = "fold-unconfirmed";
                    draft.errorMessage = "单文件已移入新目录但暂未确认落地，请稍后重新扫描确认";
                    draft.finishedAt = this.now();
                    if (folded.warning && !draft.warnings.includes(folded.warning)) {
                        draft.warnings.push(folded.warning);
                    }
                }, scope);
                return false;
            }
            if (folded?.status === "fallback_flat" && folded.warning) {
                foldFallbackWarning = folded.warning;
            }
        }

        await this.updateJob(job.id, (draft) => {
            draft.kind = "flat";
            draft.resultFolderId = "";
            draft.resultFolderName = "";
            draft.resultItemId = singleId;
            draft.resultItemName = String(single.name ?? "");
            draft.bundleItemIds = [];
            if (clearBlocked) {
                draft.blockReason = "";
                draft.errorMessage = "";
                draft.ambiguousCandidates = [];
                draft.finishedAt = null;
            }
            draft.status = ONE115_ORGANIZE_JOB_STATUS.Settling;
            if (foldFallbackWarning && !draft.warnings.includes(foldFallbackWarning)) {
                draft.warnings.push(foldFallbackWarning);
            }
        }, scope);
        return true;
    }

    /**
     * Claim a flat multi-file bundle (folding via tryFoldFlatBundle when configured, or keeping flat-bundle).
     * @param {Readonly<OrganizeJob>} job
     * @param {readonly Record<string, any>[]} bundleEntries
     * @param {string} targetDirPath
     * @param {{flatten: boolean, folderTemplate: string}} resolvedSettings
     * @param {LifecycleScope} scope
     * @returns {Promise<boolean>}
     */
    async claimFlatBundle(job, bundleEntries, targetDirPath, resolvedSettings, scope) {
        const bundleItemIds = [...new Set(bundleEntries.map(readEntryId).filter(Boolean))];
        if (!bundleItemIds.length) return false;
        let foldFallbackWarning = "";

        if (!job.pendingTargetDirPath && !resolvedSettings.flatten && job.verified !== false && String(resolvedSettings.folderTemplate || "").trim()) {
            const folded = await this.tryFoldFlatBundle(job, bundleEntries, targetDirPath, resolvedSettings.folderTemplate, scope);
            if (folded?.status === "folded") {
                await this.updateJob(job.id, (draft) => {
                    draft.kind = "folder";
                    draft.resultFolderId = folded.folderId;
                    draft.resultFolderName = folded.folderName;
                    draft.resultItemId = "";
                    draft.resultItemName = "";
                    draft.bundleItemIds = [];
                    draft.ambiguousCandidates = [];
                    draft.status = ONE115_ORGANIZE_JOB_STATUS.Settling;
                }, scope);
                return true;
            }
            if (folded?.status === "unconfirmed") {
                await this.updateJob(job.id, (draft) => {
                    draft.kind = "folder";
                    draft.resultFolderId = folded.folderId;
                    draft.resultFolderName = folded.folderName;
                    draft.resultItemId = "";
                    draft.resultItemName = "";
                    draft.bundleItemIds = [];
                    draft.ambiguousCandidates = [];
                    draft.status = ONE115_ORGANIZE_JOB_STATUS.Blocked;
                    draft.blockReason = "fold-unconfirmed";
                    draft.errorMessage = "多文件已移入新目录但暂未确认落地，请稍后重新扫描确认";
                    draft.finishedAt = this.now();
                    if (folded.warning && !draft.warnings.includes(folded.warning)) {
                        draft.warnings.push(folded.warning);
                    }
                }, scope);
                return false;
            }
            if (folded?.status === "fallback_flat" && folded.warning) {
                foldFallbackWarning = folded.warning;
            }
        }

        await this.updateJob(job.id, (draft) => {
            draft.kind = "flat-bundle";
            draft.resultFolderId = "";
            draft.resultFolderName = "";
            draft.resultItemId = "";
            draft.resultItemName = "";
            draft.bundleItemIds = bundleItemIds;
            draft.ambiguousCandidates = [];
            draft.status = ONE115_ORGANIZE_JOB_STATUS.Settling;
            if (foldFallbackWarning && !draft.warnings.includes(foldFallbackWarning)) {
                draft.warnings.push(foldFallbackWarning);
            }
        }, scope);
        return true;
    }

    /** @param {Readonly<OrganizeJob>} job @param {LifecycleScope} scope @returns {Promise<boolean>} */
    async resolveResultTarget(job, scope) {
        this.assertLeadershipActive(scope);
        await this.assertExpectedAccount(job.accountId, scope);
        this.assertLeadershipActive(scope);
        const recentDir = await this.listRecentDirectoryWindow(job.targetFolderId, RECENT_DIR_WINDOW_PAGES, scope);
        const beforeIdSet = new Set(job.beforeIds);
        const expectedCode = normalizeCodeSafe(job.carNum || job.meta?.code || "");
        const resolvedSettings = resolveJobSettings(job, this.settings?.snapshot?.() ?? {});
        const snapshotIncomplete = Boolean(job.beforeSnapshotTruncated || job.beforeSnapshotFailed);
        const sameTargetSiblings = this.readEnvelope().jobs.filter(
            (s) => s.id !== job.id && s.accountId === job.accountId && s.targetFolderId === job.targetFolderId,
        );
        const hasCompetingTargetJob = sameTargetSiblings.some(
            (s) => !s.kind && (
                !TERMINAL_STATUSES.has(s.status)
                || (
                    s.status === ONE115_ORGANIZE_JOB_STATUS.Blocked
                    && (s.blockReason === "ambiguous" || BEFORE_SNAPSHOT_BLOCK_REASONS.has(s.blockReason))
                )
            ),
        );

        if (!recentDir.complete || snapshotIncomplete) {
            const searchItems = await this.searchDirectoryCandidates(job, expectedCode, scope);
            const windowNew = recentDir.items.filter((item) => {
                const id = readEntryId(item);
                return Boolean(id) && !beforeIdSet.has(id);
            });
            const searchNew = searchItems.filter((item) => {
                const id = readEntryId(item);
                return Boolean(id) && !beforeIdSet.has(id);
            });
            const candidatePool = mergeDirectoryEntries(windowNew, searchNew);
            const displayItems = mergeDirectoryEntries(recentDir.items, searchItems);
            const blockMeta = resolveBeforeSnapshotBlockMeta(job);

            const targetFolderId = String(job.targetFolderId ?? "").trim();
            const jobCreatedAt = Number(job.createdAt);
            const hasValidCreatedAt = Number.isFinite(jobCreatedAt) && jobCreatedAt > 0;
            const minCreatedMs = hasValidCreatedAt ? jobCreatedAt - LARGE_DIR_TIMESTAMP_TOLERANCE_MS : Infinity;
            const freshEligible = hasValidCreatedAt
                ? candidatePool.filter((item) => {
                    if (item.isFolder) {
                        const parentId = String(item.parentFolderId ?? "").trim();
                        if (parentId && parentId !== targetFolderId) return false;
                    } else {
                        const folderId = String(item.folderId ?? "").trim();
                        if (folderId && folderId !== targetFolderId) return false;
                    }
                    const createdMs = parse115TimestampMs(item.createTime);
                    return Number.isFinite(createdMs) && createdMs >= minCreatedMs;
                })
                : [];

            if (!hasCompetingTargetJob) {
                const claimedIds = new Set();
                for (const sibling of sameTargetSiblings) {
                    const siblingFolderId = String(sibling.resultFolderId ?? "").trim();
                    if (siblingFolderId) claimedIds.add(siblingFolderId);
                    const siblingItemId = String(sibling.resultItemId ?? "").trim();
                    if (siblingItemId) claimedIds.add(siblingItemId);
                    if (Array.isArray(sibling.bundleItemIds)) {
                        for (const bundleId of sibling.bundleItemIds) {
                            const cleanBundleId = String(bundleId ?? "").trim();
                            if (cleanBundleId) claimedIds.add(cleanBundleId);
                        }
                    }
                }
                const unclaimedFreshEligible = freshEligible.filter((item) => {
                    const id = readEntryId(item);
                    return Boolean(id) && !claimedIds.has(id);
                });
                const exactNameHits = unclaimedFreshEligible.filter((item) => sameTaskName(item.name, job.taskName));
                if (exactNameHits.length === 1) {
                    const hit = exactNameHits[0];
                    if (hit.isFolder) {
                        await this.updateJob(job.id, (draft) => {
                            draft.kind = "folder";
                            draft.resultFolderId = readEntryId(hit);
                            draft.resultFolderName = String(hit.name ?? "");
                            draft.ambiguousCandidates = [];
                            draft.status = ONE115_ORGANIZE_JOB_STATUS.Settling;
                        }, scope);
                        return true;
                    }
                    return this.claimSingleFlatFile(job, hit, recentDir.path, resolvedSettings, scope);
                }
                if (exactNameHits.length === 0) {
                    const folderHits = unclaimedFreshEligible.filter(
                        (item) => Boolean(item.isFolder) && isHighConfidenceJobEntryMatch(item, job, expectedCode),
                    );
                    if (folderHits.length === 1) {
                        const folder = folderHits[0];
                        await this.updateJob(job.id, (draft) => {
                            draft.kind = "folder";
                            draft.resultFolderId = readEntryId(folder);
                            draft.resultFolderName = String(folder.name ?? "");
                            draft.ambiguousCandidates = [];
                            draft.status = ONE115_ORGANIZE_JOB_STATUS.Settling;
                        }, scope);
                        return true;
                    }
                }
            }

            return this.blockWithAmbiguousCandidates(
                job,
                displayItems,
                beforeIdSet,
                expectedCode,
                blockMeta.blockReason,
                blockMeta.message,
                scope,
                { snapshotIncomplete: true },
            );
        }

        const targetDir = recentDir;
        const newItems = targetDir.items.filter((item) => {
            const id = readEntryId(item);
            return Boolean(id) && !beforeIdSet.has(id);
        });

        if (newItems.length === 1) {
            const single = newItems[0];
            const singleId = readEntryId(single);
            if (single.isFolder) {
                await this.updateJob(job.id, (draft) => {
                    draft.kind = "folder";
                    draft.resultFolderId = singleId;
                    draft.resultFolderName = String(single.name ?? "");
                    draft.ambiguousCandidates = [];
                    draft.status = ONE115_ORGANIZE_JOB_STATUS.Settling;
                }, scope);
                return true;
            }
            return this.claimSingleFlatFile(job, single, targetDir.path, resolvedSettings, scope);
        }

        if (newItems.length > 1) {
            const matchedFolders = newItems.filter(
                (item) => Boolean(item.isFolder) && isHighConfidenceJobEntryMatch(item, job, expectedCode),
            );
            if (matchedFolders.length === 1) {
                const folder = matchedFolders[0];
                await this.updateJob(job.id, (draft) => {
                    draft.kind = "folder";
                    draft.resultFolderId = readEntryId(folder);
                    draft.resultFolderName = String(folder.name ?? "");
                    draft.ambiguousCandidates = [];
                    draft.status = ONE115_ORGANIZE_JOB_STATUS.Settling;
                }, scope);
                return true;
            }
            if (matchedFolders.length >= 2) {
                return this.blockWithAmbiguousCandidates(
                    job,
                    targetDir.items,
                    beforeIdSet,
                    expectedCode,
                    "ambiguous",
                    "目标目录出现多项匹配的结果目录，已安全跳过整理",
                    scope,
                );
            }

            const matchedFiles = newItems.filter(
                (item) => !item.isFolder && isHighConfidenceJobEntryMatch(item, job, expectedCode),
            );
            if (!matchedFiles.length) {
                return this.blockWithAmbiguousCandidates(
                    job,
                    targetDir.items,
                    beforeIdSet,
                    expectedCode,
                    "ambiguous",
                    "目标目录出现多项新增结果，已安全跳过整理",
                    scope,
                );
            }

            const matchedFileIdSet = new Set(matchedFiles.map(readEntryId));
            const otherNewItems = newItems.filter((item) => !matchedFileIdSet.has(readEntryId(item)));
            const matchTarget = job.carNum || expectedCode;

            /** @param {Record<string, any>} item */
            const isForeignIdentified = (item) => {
                const itemName = String(item?.name ?? "").trim();
                const itemCode = extractLocal115Code(itemName);
                const isOtherCode = Boolean(
                    itemCode && (!expectedCode || (itemCode !== expectedCode && !(matchTarget && matches115FileName(itemName, matchTarget)))),
                );
                const matchesSibling = sameTargetSiblings.some(
                    (s) => (!TERMINAL_STATUSES.has(s.status) || s.status === ONE115_ORGANIZE_JOB_STATUS.Blocked)
                        && (sameTaskName(itemName, s.taskName) || (s.carNum && matches115FileName(itemName, s.carNum))),
                );
                return isOtherCode || matchesSibling;
            };

            /** @param {Record<string, any>} item */
            const isAmbiguousNamelessVideo = (item) => {
                if (item.isFolder) return false;
                const itemName = String(item?.name ?? "").trim();
                if (is115PromoVideoName(itemName)) return false;
                const classified = classify115Item(item, { minSizeMb: resolvedSettings.minSizeMb, expectedCode });
                return classified.category === "video" && classified.keep === true;
            };

            const safeToBundle = (
                !hasCompetingTargetJob
                && !otherNewItems.some((item) => Boolean(item.isFolder))
                && !otherNewItems.some((item) => isForeignIdentified(item))
                && !otherNewItems.some((item) => isAmbiguousNamelessVideo(item))
            );
            if (safeToBundle) {
                const bundleEntries = [...matchedFiles, ...otherNewItems];
                if (bundleEntries.length === 1) {
                    return this.claimSingleFlatFile(job, bundleEntries[0], targetDir.path, resolvedSettings, scope);
                }
                return this.claimFlatBundle(job, bundleEntries, targetDir.path, resolvedSettings, scope);
            }

            // Concurrent/foreign items present: claim exact matchedFiles only when every other new item is clearly foreign-identified.
            const allOtherClearlyForeign = otherNewItems.length > 0 && otherNewItems.every((item) => isForeignIdentified(item));
            if (allOtherClearlyForeign) {
                if (matchedFiles.length === 1) {
                    return this.claimSingleFlatFile(job, matchedFiles[0], targetDir.path, resolvedSettings, scope);
                }
                return this.claimFlatBundle(job, matchedFiles, targetDir.path, resolvedSettings, scope);
            }

            return this.blockWithAmbiguousCandidates(
                job,
                targetDir.items,
                beforeIdSet,
                expectedCode,
                "ambiguous",
                "目标目录出现多项新增结果，已安全跳过整理",
                scope,
            );
        }

        // newItems.length === 0: inspect up to 3 beforeFolderIds for unique merged mode.
        const candidateFolders = job.beforeFolderIds.filter((entry) => {
            if (!expectedCode || !entry.code) return true;
            return entry.code === expectedCode;
        });
        /** @type {Array<{snapshot: BeforeFolderSnapshot, name: string, addedIds: string[]}>} */
        const matchedMerged = [];
        for (const snap of candidateFolders) {
            if (!Array.isArray(snap.childIds)) continue;
            this.assertLeadershipActive(scope);
            const baselineSet = new Set(snap.childIds);
            const subDir = await this.listAllDirectory(snap.folderId, scope);
            const added = subDir.items.map(readEntryId).filter((id) => Boolean(id) && !baselineSet.has(id));
            if (added.length > 0) {
                matchedMerged.push({
                    snapshot: snap,
                    name: snap.name || subDir.path.split("/").filter(Boolean).pop() || "",
                    addedIds: added,
                });
            }
        }
        if (matchedMerged.length === 1) {
            const hit = matchedMerged[0];
            await this.updateJob(job.id, (draft) => {
                draft.kind = "merged";
                draft.resultFolderId = hit.snapshot.folderId;
                draft.resultFolderName = hit.name;
                draft.mergedNewIds = hit.addedIds;
                draft.ambiguousCandidates = [];
                draft.status = ONE115_ORGANIZE_JOB_STATUS.Settling;
            }, scope);
            return true;
        }

        const blockReason = matchedMerged.length > 1 ? "ambiguous" : "result-not-found";
        const message = matchedMerged.length > 1
            ? "多个同番号目录均发生变更，已安全跳过整理"
            : "未在目标目录定位到唯一离线结果，已安全跳过";
        return this.blockWithAmbiguousCandidates(job, targetDir.items, beforeIdSet, expectedCode, blockReason, message, scope);
    }

    /** @param {Readonly<OrganizeJob>} job @param {readonly Record<string, any>[]} entries @param {string} folderTemplate */
    computeFoldWorkFolderName(job, entries, folderTemplate) {
        if (!entries.length) return "";
        const resolved = resolveJobSettings(job, this.settings?.snapshot?.() ?? {});
        const expectedCode = normalizeCodeSafe(job.carNum || job.meta?.code || "");
        const classifiedKepts = entries
            .map((entry) => ({
                entry,
                classified: classify115Item(entry, { minSizeMb: resolved.minSizeMb, expectedCode }),
            }))
            .filter(({ classified }) => classified.keep);
        const keptVideos = classifiedKepts
            .filter(({ classified }) => classified.category === "video")
            .map(({ entry }) => entry);
        const otherKeepCount = classifiedKepts.length - keptVideos.length;
        const effectiveVideos = keptVideos.length ? keptVideos : (entries.length === 1 ? entries : []);
        return resolve115OuterFolderName({
            code: job.carNum || job.meta?.code || "",
            resultFolderName: String(entries[0]?.name ?? "").trim(),
            folderTemplate,
            keptVideos: effectiveVideos,
            otherKeepCount,
            meta: job.meta,
            flatten: false,
            verified: job.verified,
        });
    }

    /**
     * Create work folder under target directory, move entries in, and verify landing or fallback.
     * @param {Readonly<OrganizeJob>} job
     * @param {readonly Record<string, any>[]} entries
     * @param {string} targetDirPath
     * @param {string} folderTemplate
     * @param {LifecycleScope} scope
     * @param {{singleFileMode?: boolean}} [options]
     */
    async foldItemsIntoWorkFolder(job, entries, targetDirPath, folderTemplate, scope, options = {}) {
        const itemIds = [...new Set(entries.map(readEntryId).filter(Boolean))];
        if (!itemIds.length) return null;
        const folderName = this.computeFoldWorkFolderName(job, entries, folderTemplate);
        if (!folderName) return null;

        await this.assertSafeToWrite(job, scope);
        let createdFolderId = "";
        const basePath = (job.targetFolderPath || targetDirPath || (job.targetFolderId === "0" ? "" : "")).replace(/\/+$/, "");
        if (basePath || job.targetFolderId === "0") {
            const fullPath = `${basePath}/${folderName}`;
            const ensured = await this.offline.ensureFolderPath("one115", fullPath, {
                create: true,
                expectedAccountId: job.accountId,
                scope,
            });
            createdFolderId = String(ensured?.folderId ?? "").trim();
        } else if (typeof this.offline.createFolder === "function") {
            const created = await this.offline.createFolder("one115", folderName, job.targetFolderId, {
                expectedAccountId: job.accountId,
                scope,
            });
            createdFolderId = String(created?.folderId ?? "").trim();
        } else if (typeof this.offline.ensureFolderPath === "function") {
            const ensured = await this.offline.ensureFolderPath("one115", `/${folderName}`, {
                create: true,
                expectedAccountId: job.accountId,
                scope,
            });
            createdFolderId = String(ensured?.folderId ?? "").trim();
        }
        if (!createdFolderId || createdFolderId === "0") return null;

        await this.assertSafeToWrite(job, scope);
        await this.offline.moveItems("one115", itemIds, createdFolderId, {
            expectedAccountId: job.accountId,
            conflictPolicy: "keep_both",
            scope,
        });

        const singleName = options?.singleFileMode ? String(entries[0]?.name ?? "").trim() : "";
        for (let attempt = 0; attempt < this.foldPollAttempts; attempt++) {
            await waitWithSignal(this.foldPollIntervalMs, scope.signal, this.timers);
            this.assertLeadershipActive(scope);
            const landed = await this.listAllDirectory(createdFolderId, scope);
            const landedIds = new Set(landed.items.map(readEntryId).filter(Boolean));
            const confirmed = options?.singleFileMode
                ? landed.items.some((item) => !item.isFolder && (readEntryId(item) === itemIds[0] || (singleName && item.name === singleName)))
                : itemIds.every((id) => landedIds.has(id));
            if (confirmed) {
                return { status: "folded", folderId: createdFolderId, folderName };
            }
        }

        // moveItems succeeded, but landing in createdFolderId was not observed within poll attempts.
        // Re-check source folder so we never falsely treat already-moved files as still flat at source.
        this.assertLeadershipActive(scope);
        const sourceCheck = await this.listAllDirectory(job.targetFolderId, scope);
        const sourceIds = new Set(sourceCheck.items.filter((item) => !item.isFolder).map(readEntryId).filter(Boolean));
        const allStillInSource = itemIds.every((id) => sourceIds.has(id));
        if (allStillInSource) {
            const warning = options?.singleFileMode
                ? "单文件折入新目录后未确认落地且仍在原目录，已回退原路径继续处理"
                : "多文件折入新目录后未确认落地且仍在原目录，已回退原路径继续处理";
            this.logger?.warn?.("[115-organize] fold move unconfirmed, item remains at source", {
                jobId: job.id,
                itemIds,
                createdFolderId,
            });
            return { status: "fallback_flat", folderId: createdFolderId, folderName, warning };
        }
        const warning = options?.singleFileMode
            ? "单文件已移入新目录但轮询未确认落地，已安全暂停以防误判原路径"
            : "多文件已移入新目录但轮询未确认落地，已安全暂停以防误判原路径";
        this.logger?.warn?.("[115-organize] fold move left source but landing unconfirmed after polling", {
            jobId: job.id,
            itemIds,
            createdFolderId,
        });
        return { status: "unconfirmed", folderId: createdFolderId, folderName, warning };
    }

    /** @param {Readonly<OrganizeJob>} job @param {Record<string, any>} fileItem @param {string} targetDirPath @param {string} folderTemplate @param {LifecycleScope} scope */
    async tryFoldFlatResult(job, fileItem, targetDirPath, folderTemplate, scope) {
        const fileId = readEntryId(fileItem);
        const fileName = String(fileItem?.name ?? "").trim();
        if (!fileId || !fileName) return null;
        return this.foldItemsIntoWorkFolder(job, [fileItem], targetDirPath, folderTemplate, scope, { singleFileMode: true });
    }

    /** @param {Readonly<OrganizeJob>} job @param {readonly Record<string, any>[]} bundleEntries @param {string} targetDirPath @param {string} folderTemplate @param {LifecycleScope} scope */
    async tryFoldFlatBundle(job, bundleEntries, targetDirPath, folderTemplate, scope) {
        if (!Array.isArray(bundleEntries) || !bundleEntries.length) return null;
        return this.foldItemsIntoWorkFolder(job, bundleEntries, targetDirPath, folderTemplate, scope, { singleFileMode: false });
    }

    /** @param {Readonly<OrganizeJob>} job @param {string} folderTemplate @param {LifecycleScope} scope @returns {Promise<boolean>} */
    async tryFoldFlatBundleForJob(job, folderTemplate, scope) {
        const idSet = new Set(job.bundleItemIds);
        if (!idSet.size) return true;
        const dir = await this.listAllDirectory(job.targetFolderId, scope);
        const bundleEntries = dir.items.filter((entry) => !entry.isFolder && idSet.has(readEntryId(entry)));
        if (!bundleEntries.length) return true;
        const folded = await this.tryFoldFlatBundle(job, bundleEntries, dir.path, folderTemplate, scope);
        if (!folded) return true;
        if (folded.status === "folded") {
            await this.updateJob(job.id, (draft) => {
                draft.kind = "folder";
                draft.resultFolderId = folded.folderId;
                draft.resultFolderName = folded.folderName;
                draft.bundleItemIds = [];
                draft.status = ONE115_ORGANIZE_JOB_STATUS.Settling;
            }, scope);
            return true;
        }
        if (folded.status === "unconfirmed") {
            await this.updateJob(job.id, (draft) => {
                draft.kind = "folder";
                draft.resultFolderId = folded.folderId;
                draft.resultFolderName = folded.folderName;
                draft.bundleItemIds = [];
                draft.status = ONE115_ORGANIZE_JOB_STATUS.Blocked;
                draft.blockReason = "fold-unconfirmed";
                draft.errorMessage = "多文件已移入新目录但暂未确认落地，请稍后重新扫描确认";
                draft.finishedAt = this.now();
                if (folded.warning && !draft.warnings.includes(folded.warning)) {
                    draft.warnings.push(folded.warning);
                }
            }, scope);
            return false;
        }
        if (folded.status === "fallback_flat" && folded.warning) {
            await this.updateJob(job.id, (draft) => {
                if (!draft.warnings.includes(folded.warning)) {
                    draft.warnings.push(folded.warning);
                }
            }, scope);
        }
        return true;
    }

    /** @param {Readonly<OrganizeJob>} job @param {string} targetParentId @param {string[]} expectedIds @param {string} sourceParentId @param {LifecycleScope} scope */
    async verifyRelocateLanding(job, targetParentId, expectedIds, sourceParentId, scope) {
        const wanted = [...new Set(expectedIds)].filter(Boolean);
        for (let attempt = 0; attempt < this.foldPollAttempts; attempt++) {
            await waitWithSignal(this.foldPollIntervalMs, scope.signal, this.timers);
            this.assertLeadershipActive(scope);
            const landed = await this.listAllDirectory(targetParentId, scope);
            const landedIds = new Set(landed.items.map(readEntryId).filter(Boolean));
            if (wanted.length && wanted.every((id) => landedIds.has(id))) {
                return { status: /** @type {const} */ ("confirmed"), dir: landed };
            }
        }
        this.assertLeadershipActive(scope);
        const sourceCheck = await this.listAllDirectory(sourceParentId, scope);
        const sourceIds = new Set(sourceCheck.items.map(readEntryId).filter(Boolean));
        if (wanted.some((id) => sourceIds.has(id))) {
            return { status: /** @type {const} */ ("still_in_source"), dir: null };
        }
        this.logger?.warn?.("[115-organize] relocate left source but landing unconfirmed after polling", {
            jobId: job.id,
            targetParentId,
            sourceParentId,
        });
        return { status: /** @type {const} */ ("unconfirmed"), dir: null };
    }

    /** @param {Readonly<OrganizeJob>} job @param {string} destFolderId @param {string} destPath @param {(draft: OrganizeJob) => void} applyState @param {string} message @param {LifecycleScope} scope */
    async markRelocateUnconfirmed(job, destFolderId, destPath, applyState, message, scope) {
        await this.updateJob(job.id, (draft) => {
            draft.targetFolderId = destFolderId;
            draft.targetFolderPath = destPath;
            draft.pendingTargetDirPath = "";
            applyState(draft);
            draft.status = ONE115_ORGANIZE_JOB_STATUS.Blocked;
            draft.blockReason = "relocate-unconfirmed";
            draft.errorMessage = message;
            draft.finishedAt = this.now();
        }, scope);
    }

    /**
     * Move items to targetParentId and verify landing or handle still-in-source / unconfirmed states uniformly.
     * @param {Readonly<OrganizeJob>} job
     * @param {{ids: string[], targetParentId: string, sourceParentId: string, destFolderId: string, destPath: string, stillMessage: string, unconfirmedMessage: string, applyConfirmed: (draft: OrganizeJob, dir: any) => void, applyUnconfirmed?: (draft: OrganizeJob) => void}} params
     * @param {LifecycleScope} scope
     * @returns {Promise<boolean>}
     */
    async moveAndVerifyRelocate(job, params, scope) {
        await this.assertSafeToWrite(job, scope);
        await this.offline.moveItems("one115", params.ids, params.targetParentId, {
            expectedAccountId: job.accountId,
            conflictPolicy: "keep_both",
            scope,
        });
        const verification = await this.verifyRelocateLanding(job, params.targetParentId, params.ids, params.sourceParentId, scope);
        if (verification.status === "still_in_source") {
            throw Object.assign(new Error(params.stillMessage), {
                code: "RELOCATE_NOT_APPLIED",
                retryable: true,
            });
        }
        if (verification.status === "unconfirmed") {
            await this.markRelocateUnconfirmed(
                job,
                params.destFolderId,
                params.destPath,
                params.applyUnconfirmed ?? (() => {}),
                params.unconfirmedMessage,
                scope,
            );
            return false;
        }
        await this.updateJob(job.id, (draft) => {
            draft.targetFolderId = params.destFolderId;
            draft.targetFolderPath = params.destPath;
            draft.pendingTargetDirPath = "";
            params.applyConfirmed(draft, verification.dir);
            draft.status = ONE115_ORGANIZE_JOB_STATUS.Settling;
        }, scope);
        this.notifyMovieMutated(job);
        return true;
    }

    /** @param {Readonly<OrganizeJob>} job @param {string} seedName @param {{flatten: boolean, folderTemplate: string}} resolved @param {readonly Record<string, any>[]} [keptVideos] @returns {string} */
    resolveRelocateWorkFolderName(job, seedName, resolved, keptVideos = []) {
        if (resolved.flatten || job.verified === false) return "";
        const entries = Array.isArray(keptVideos) && keptVideos.length
            ? keptVideos
            : (seedName ? [{ name: String(seedName).trim(), size: 0 }] : []);
        const expectedCode = normalizeCodeSafe(job.carNum || job.meta?.code || "");
        if (!entries.length && !is115Fc2Code(expectedCode)) return "";
        return resolve115OuterFolderName({
            code: job.carNum || job.meta?.code || "",
            resultFolderName: String(seedName ?? "").trim(),
            folderTemplate: resolved.folderTemplate,
            keptVideos: entries,
            meta: job.meta,
            flatten: resolved.flatten,
            verified: job.verified,
        });
    }

    /** @param {Readonly<OrganizeJob>} job @param {LifecycleScope} scope */
    async ensureJobTitleZh(job, scope) {
        if (!job || TERMINAL_STATUSES.has(job.status) || this.disposed || scope?.disposed || !this.translation) return;
        const existingTitleZh = String(job.meta?.titleZh ?? "").trim();
        const rawTitle = String(job.meta?.title ?? "").trim();
        if (existingTitleZh || !rawTitle || isAlreadyChineseTitle(rawTitle)) return;

        const resolved = resolveJobSettings(job, this.settings?.snapshot?.() ?? {});
        if (!templateUses115Variable([job.dirTemplate, resolved.folderTemplate, resolved.renameTemplate], "titlezh")) {
            return;
        }

        let translatedTitle = "";
        try {
            this.assertLeadershipActive(scope);
            if (typeof this.translation.peekCached === "function") {
                const cached = await this.translation.peekCached(rawTitle, {
                    sourceLanguage: "ja",
                    targetLanguage: "zh-CN",
                    cacheAlias: job.carNum,
                    scope,
                });
                translatedTitle = String(cached ?? "").trim();
            }

            if (!translatedTitle && typeof this.translation.translate === "function") {
                const childScope = new LifecycleScope("organize-titlezh");
                const onParentAbort = () => childScope.dispose();
                scope?.signal?.addEventListener("abort", onParentAbort, { once: true });
                /** @type {any} */
                let timerId = null;
                let raceSettled = false;
                try {
                    if (this.disposed || scope?.disposed || scope?.signal?.aborted) {
                        childScope.dispose();
                        return;
                    }
                    const translatePromise = Promise.resolve().then(() => this.translation?.translate(rawTitle, {
                        sourceLanguage: "ja",
                        targetLanguage: "zh-CN",
                        cacheAlias: job.carNum,
                        scope: childScope,
                    })).catch((error) => {
                        if (!raceSettled) throw error;
                        if (!this.disposed && !scope?.disposed) {
                            this.logger?.debug?.("[115-organize] 超时后忽略迟到的 titlezh 补翻异常", {
                                jobId: job.id,
                                reason: redactSensitiveText(errorMessage(error)),
                            });
                        }
                        return "";
                    });
                    const timeoutPromise = new Promise((_, reject) => {
                        timerId = this.timers.setTimeout(() => {
                            childScope.dispose();
                            reject(Object.assign(new Error("标题补翻超时"), { name: "TimeoutError", code: "TITLE_ZH_TIMEOUT" }));
                        }, this.titleZhTimeoutMs);
                    });
                    const result = await Promise.race([translatePromise, timeoutPromise]);
                    translatedTitle = String(result ?? "").trim();
                } finally {
                    raceSettled = true;
                    if (timerId !== null) {
                        this.timers.clearTimeout(timerId);
                        timerId = null;
                    }
                    scope?.signal?.removeEventListener("abort", onParentAbort);
                    childScope.dispose();
                }
            }

            if (!translatedTitle || this.disposed || scope?.disposed) return;

            await this.updateJob(job.id, (draft) => {
                /** @type {Record<string, any>} */
                const currentMeta = draft.meta && typeof draft.meta === "object" ? draft.meta : {};
                if (String(currentMeta.titleZh ?? "").trim()) return;
                /** @type {Record<string, any>} */
                const nextMeta = { ...currentMeta, titleZh: translatedTitle };
                draft.meta = nextMeta;
                if (
                    draft.pendingTargetDirPath
                    && !TERMINAL_STATUSES.has(draft.status)
                    && draft.pendingDirFromTemplate === true
                    && templateUses115Variable(draft.dirTemplate, "titlezh")
                ) {
                    const fields = build115TemplateFields(
                        "",
                        { ...nextMeta, code: draft.carNum || nextMeta.code },
                        { verified: draft.verified },
                    );
                    const recomputed = normalizePendingTargetDirPath(
                        render115DirPath(draft.dirTemplate, fields, { verified: draft.verified }),
                    );
                    if (recomputed) {
                        draft.pendingTargetDirPath = recomputed;
                    }
                }
            }, scope);
        } catch (error) {
            if (isLeadershipLostError(error)) throw error;
            if (this.disposed || scope?.disposed) return;
            this.logger?.warn?.("[115-organize] 二次补翻 titlezh 失败，已降级使用原标题", {
                jobId: job.id,
                carNum: job.carNum,
                reason: redactSensitiveText(errorMessage(error)),
            });
        }
    }

    /** @param {Readonly<OrganizeJob>} job @param {LifecycleScope} scope @returns {Promise<boolean>} */
    async relocatePendingTarget(job, scope) {
        if (!job.pendingTargetDirPath || TERMINAL_STATUSES.has(job.status)) return true;

        await this.assertSafeToWrite(job, scope);
        const ensuredDest = await this.offline.ensureFolderPath("one115", job.pendingTargetDirPath, {
            create: true,
            expectedAccountId: job.accountId,
            scope,
        });
        const destFolderId = String(ensuredDest?.folderId ?? "").trim();
        const destPath = String(ensuredDest?.path ?? `/${job.pendingTargetDirPath}`).trim();
        if (!destFolderId) {
            throw new Error("无法创建或解析目标归位目录");
        }

        const resolved = resolveJobSettings(job, this.settings?.snapshot?.() ?? {});
        const flatWorkFolderName = job.kind === "flat"
            ? this.resolveRelocateWorkFolderName(job, String(job.resultItemName ?? "").trim(), resolved)
            : "";

        let bundleEntries = /** @type {Record<string, any>[]} */ ([]);
        let bundleKeptVideos = /** @type {Record<string, any>[]} */ ([]);
        let bundleWorkFolderName = "";
        if (job.kind === "flat-bundle") {
            const movedIds = [...new Set(job.bundleItemIds)].filter(Boolean);
            if (!movedIds.length) throw new Error("缺少待归位的打包条目 ID");
            const sourceDir = await this.listAllDirectory(job.targetFolderId, scope);
            const idSet = new Set(movedIds);
            bundleEntries = sourceDir.items.filter((entry) => idSet.has(readEntryId(entry)));
            const expectedCode = normalizeCodeSafe(job.carNum || job.meta?.code || "");
            bundleKeptVideos = bundleEntries.filter((entry) => {
                if (entry.isFolder) return false;
                const c = classify115Item(entry, { minSizeMb: resolved.minSizeMb, expectedCode });
                return c.keep && c.category === "video";
            });
            const seedName = String(bundleEntries[0]?.name ?? job.carNum ?? job.meta?.code ?? "").trim();
            bundleWorkFolderName = this.resolveRelocateWorkFolderName(job, seedName, resolved, bundleKeptVideos);
        }

        if (destFolderId === job.targetFolderId && !flatWorkFolderName && !bundleWorkFolderName) {
            await this.updateJob(job.id, (draft) => {
                if (destPath) draft.targetFolderPath = destPath;
                draft.pendingTargetDirPath = "";
                draft.status = ONE115_ORGANIZE_JOB_STATUS.Settling;
            }, scope);
            return true;
        }

        const baseDestPath = destPath.replace(/\/+$/, "");

        /** @param {string} folderName */
        const createWorkFolderUnderDest = async (folderName) => {
            await this.assertSafeToWrite(job, scope);
            const ensuredWork = await this.offline.ensureFolderPath("one115", `${baseDestPath}/${folderName}`, {
                create: true,
                expectedAccountId: job.accountId,
                scope,
            });
            const workFolderId = String(ensuredWork?.folderId ?? "").trim();
            if (!workFolderId || workFolderId === "0") {
                throw new Error("无法创建目标作品目录");
            }
            return workFolderId;
        };

        if (job.kind === "folder") {
            const folderId = job.resultFolderId;
            if (!folderId) throw new Error("缺少待归位的结果目录 ID");
            return this.moveAndVerifyRelocate(job, {
                ids: [folderId],
                targetParentId: destFolderId,
                sourceParentId: job.targetFolderId,
                destFolderId,
                destPath,
                stillMessage: "结果目录移动后仍停留在原目录，归位未生效，请重试",
                unconfirmedMessage: "结果目录已移出原目录但暂未在新目标目录确认落地，请稍后重试从新目录核验恢复",
                applyConfirmed: () => {},
            }, scope);
        }

        if (job.kind === "flat") {
            const fileId = job.resultItemId;
            if (!fileId) throw new Error("缺少待归位的结果文件 ID");

            const folderName = flatWorkFolderName;
            if (folderName) {
                const workFolderId = await createWorkFolderUnderDest(folderName);
                const applyFolderState = (/** @type {OrganizeJob} */ draft) => {
                    draft.kind = "folder";
                    draft.resultFolderId = workFolderId;
                    draft.resultFolderName = folderName;
                };
                return this.moveAndVerifyRelocate(job, {
                    ids: [fileId],
                    targetParentId: workFolderId,
                    sourceParentId: job.targetFolderId,
                    destFolderId,
                    destPath,
                    stillMessage: "单文件移动后仍停留在原目录，归位未生效，请重试",
                    unconfirmedMessage: "单文件已移出原目录但暂未在目标作品目录确认落地，请稍后重试从新目录核验恢复",
                    applyConfirmed: applyFolderState,
                    applyUnconfirmed: applyFolderState,
                }, scope);
            }

            return this.moveAndVerifyRelocate(job, {
                ids: [fileId],
                targetParentId: destFolderId,
                sourceParentId: job.targetFolderId,
                destFolderId,
                destPath,
                stillMessage: "单文件移动后仍停留在原目录，归位未生效，请重试",
                unconfirmedMessage: "单文件已移出原目录但暂未在新目标目录确认落地，请稍后重试从新目录核验恢复",
                applyConfirmed: () => {},
            }, scope);
        }

        if (job.kind === "merged") {
            const movedIds = [...new Set(job.mergedNewIds)].filter(Boolean);
            const oldParentFolderId = job.resultFolderId;
            if (!movedIds.length || !oldParentFolderId) {
                throw new Error("缺少待归位的新增条目或源合流目录");
            }

            const seedName = job.resultFolderName || job.carNum || job.meta?.code || "";
            const folderName = this.resolveRelocateWorkFolderName(job, seedName, resolved);
            if (folderName) {
                const workFolderId = await createWorkFolderUnderDest(folderName);
                const applyFolderState = (/** @type {OrganizeJob} */ draft) => {
                    draft.kind = "folder";
                    draft.resultFolderId = workFolderId;
                    draft.resultFolderName = folderName;
                    draft.mergedNewIds = [];
                };
                return this.moveAndVerifyRelocate(job, {
                    ids: movedIds,
                    targetParentId: workFolderId,
                    sourceParentId: oldParentFolderId,
                    destFolderId,
                    destPath,
                    stillMessage: "新增文件移动后仍停留在原目录，归位未生效，请重试",
                    unconfirmedMessage: "新增文件已移出原目录但暂未在目标作品目录确认落地，请稍后重试从新目录核验恢复",
                    applyConfirmed: applyFolderState,
                    applyUnconfirmed: applyFolderState,
                }, scope);
            }

            return this.moveAndVerifyRelocate(job, {
                ids: movedIds,
                targetParentId: destFolderId,
                sourceParentId: oldParentFolderId,
                destFolderId,
                destPath,
                stillMessage: "新增文件移动后仍停留在原目录，归位未生效，请重试",
                unconfirmedMessage: "新增文件已移出原目录但暂未在新目标目录确认落地，请稍后重试从新目录核验恢复",
                applyUnconfirmed: (draft) => {
                    draft.resultFolderId = destFolderId;
                    draft.resultFolderName = destPath.split("/").filter(Boolean).pop() || "";
                    draft.mergedNewIds = movedIds;
                },
                applyConfirmed: (draft, dir) => {
                    const movedEntries = movedIds
                        .map((id) => dir?.items.find((/** @type {any} */ entry) => readEntryId(entry) === id))
                        .filter(Boolean);
                    if (movedIds.length === 1 && movedEntries.length === 1 && !movedEntries[0].isFolder) {
                        draft.kind = "flat";
                        draft.resultItemId = movedIds[0];
                        draft.resultItemName = String(movedEntries[0].name ?? "");
                        draft.resultFolderId = "";
                        draft.resultFolderName = "";
                        draft.mergedNewIds = [];
                    } else if (movedIds.length === 1 && movedEntries.length === 1 && movedEntries[0].isFolder) {
                        draft.kind = "folder";
                        draft.resultFolderId = movedIds[0];
                        draft.resultFolderName = String(movedEntries[0].name ?? "");
                        draft.mergedNewIds = [];
                    } else {
                        draft.resultFolderId = destFolderId;
                        draft.resultFolderName = destPath.split("/").filter(Boolean).pop() || "";
                        draft.mergedNewIds = movedIds;
                    }
                },
            }, scope);
        }

        if (job.kind === "flat-bundle") {
            const movedIds = [...new Set(job.bundleItemIds)].filter(Boolean);
            if (!movedIds.length) throw new Error("缺少待归位的打包条目 ID");
            if (bundleWorkFolderName) {
                const workFolderId = await createWorkFolderUnderDest(bundleWorkFolderName);
                const applyFolderState = (/** @type {OrganizeJob} */ draft) => {
                    draft.kind = "folder";
                    draft.resultFolderId = workFolderId;
                    draft.resultFolderName = bundleWorkFolderName;
                    draft.bundleItemIds = [];
                };
                return this.moveAndVerifyRelocate(job, {
                    ids: movedIds,
                    targetParentId: workFolderId,
                    sourceParentId: job.targetFolderId,
                    destFolderId,
                    destPath,
                    stillMessage: "打包文件移动后仍停留在原目录，归位未生效，请重试",
                    unconfirmedMessage: "打包文件已移出原目录但暂未在目标作品目录确认落地，请稍后重试从新目录核验恢复",
                    applyConfirmed: applyFolderState,
                    applyUnconfirmed: applyFolderState,
                }, scope);
            }

            return this.moveAndVerifyRelocate(job, {
                ids: movedIds,
                targetParentId: destFolderId,
                sourceParentId: job.targetFolderId,
                destFolderId,
                destPath,
                stillMessage: "打包文件移动后仍停留在原目录，归位未生效，请重试",
                unconfirmedMessage: "打包文件已移出原目录但暂未在新目标目录确认落地，请稍后重试从新目录核验恢复",
                applyConfirmed: (draft) => {
                    draft.bundleItemIds = movedIds;
                },
                applyUnconfirmed: (draft) => {
                    draft.bundleItemIds = movedIds;
                },
            }, scope);
        }

        return true;
    }

    /** @param {Readonly<OrganizeJob>} job @param {LifecycleScope} scope */
    async runSettlingStage(job, scope) {
        if (job.status !== ONE115_ORGANIZE_JOB_STATUS.Settling) {
            await this.updateJob(job.id, (draft) => {
                draft.status = ONE115_ORGANIZE_JOB_STATUS.Settling;
            }, scope);
        }
        const settleStart = this.now();
        let lastSignature = "";
        let stableCount = 0;

        while (!this.disposed && !scope.disposed) {
            this.assertLeadershipActive(scope);
            await this.assertExpectedAccount(job.accountId, scope);
            this.assertLeadershipActive(scope);
            const signature = await this.computeTargetSignature(job, scope);
            if (signature === lastSignature) {
                stableCount += 1;
            } else {
                lastSignature = signature;
                stableCount = 1;
            }
            if (stableCount >= this.settleStableCount) {
                return;
            }
            if (this.now() - settleStart >= this.settleTimeoutMs) {
                await this.updateJob(job.id, (draft) => {
                    if (!draft.warnings.includes("文件大小稳定等待超时，已按当前目录快照继续")) {
                        draft.warnings.push("文件大小稳定等待超时，已按当前目录快照继续");
                    }
                }, scope);
                return;
            }
            await waitWithSignal(this.settleIntervalMs, scope.signal, this.timers);
        }
    }

    /** @param {Readonly<OrganizeJob>} job @param {LifecycleScope} scope @returns {Promise<string>} */
    async computeTargetSignature(job, scope) {
        if (job.kind === "flat") {
            const dir = await this.listAllDirectory(job.targetFolderId, scope);
            const item = dir.items.find((entry) => readEntryId(entry) === job.resultItemId);
            return item ? `1:${Number(item.size) || 0}` : "0:0";
        }
        if (job.kind === "flat-bundle") {
            const dir = await this.listAllDirectory(job.targetFolderId, scope);
            const allow = new Set(job.bundleItemIds);
            const items = dir.items.filter((entry) => allow.has(readEntryId(entry)));
            const totalBytes = items.reduce((sum, entry) => sum + (Number(entry.size) || 0), 0);
            return `${items.length}:${totalBytes}`;
        }
        const dir = await this.listAllDirectory(job.resultFolderId, scope);
        let items = dir.items;
        if (job.kind === "merged" && job.mergedNewIds.length) {
            const allow = new Set(job.mergedNewIds);
            items = items.filter((entry) => allow.has(readEntryId(entry)));
        }
        const totalBytes = items.reduce((sum, entry) => sum + (Number(entry.size) || 0), 0);
        return `${items.length}:${totalBytes}`;
    }

    /** @param {Readonly<OrganizeJob>} job @param {LifecycleScope} scope @param {{preserveTerminalOnCleanupBlocked?: boolean}} [options] */
    async buildAndSavePlan(job, scope, options = {}) {
        this.assertLeadershipActive(scope);
        const tree = await this.buildOrganizeTree(job, scope);
        const resolved = resolveJobSettings(job, this.settings?.snapshot?.() ?? {});
        const expectedCode = normalizeCodeSafe(job.carNum || job.meta?.code || job.resultFolderName || "");

        const plan = plan115OrganizeTree(tree, {
            minSizeMb: resolved.minSizeMb,
            maxDepth: ONE115_ORGANIZE_MAX_DEPTH,
            maxFolders: ONE115_ORGANIZE_MAX_FOLDERS,
            flatten: job.kind === "flat-bundle" ? false : resolved.flatten,
            expectedCode,
            kind: job.kind === "flat-bundle" ? "flat" : (job.kind || "folder"),
            renameTemplate: resolved.renameTemplate,
            folderTemplate: resolved.folderTemplate,
            meta: job.meta,
            verified: job.verified,
            fc2Layout: job.fc2Layout,
        });

        const folderTargetName = this.computeFolderTargetName(job, plan, resolved, expectedCode);
        const serializedPlan = sanitizePlanSnapshot(plan);
        const preserveTerminal = Boolean(
            options?.preserveTerminalOnCleanupBlocked
            && plan.cleanupBlocked
            && TERMINAL_STATUSES.has(job.status)
        );

        await this.updateJob(job.id, (draft) => {
            draft.plan = serializedPlan;
            draft.folderTargetName = folderTargetName;
            if (!preserveTerminal) {
                draft.status = ONE115_ORGANIZE_JOB_STATUS.PlanReady;
            }
        }, scope);
    }

    /** @param {Readonly<OrganizeJob>} job @param {Record<string, any>} plan @param {{flatten: boolean, folderTemplate: string}} resolved @param {string} expectedCode */
    computeFolderTargetName(job, plan, resolved, expectedCode) {
        if (job.kind !== "folder" || plan.flattenPlan?.enabled || job.verified === false) return "";

        const keptVideos = (plan.keeps || []).filter((/** @type {any} */ item) => !item.isFolder && item.category === "video");
        const otherKeepCount = (plan.keeps || []).length - keptVideos.length;
        const target = resolve115OuterFolderName({
            code: expectedCode || job.carNum || job.meta?.code || "",
            resultFolderName: job.resultFolderName,
            folderTemplate: resolved.folderTemplate,
            keptVideos,
            otherKeepCount,
            meta: job.meta,
            flatten: resolved.flatten,
            verified: job.verified,
        });
        return target && target !== job.resultFolderName ? target : "";
    }

    /** @param {Readonly<OrganizeJob>} job @param {LifecycleScope} scope */
    async buildOrganizeTree(job, scope) {
        if (job.kind === "flat") {
            const dir = await this.listAllDirectory(job.targetFolderId, scope);
            const targetItem = dir.items.find((entry) => readEntryId(entry) === job.resultItemId);
            return {
                folderId: job.targetFolderId,
                name: "",
                kind: "flat",
                entries: targetItem ? [buildSafeOrganizeTreeNode(targetItem)] : [],
            };
        }

        if (job.kind === "flat-bundle") {
            const dir = await this.listAllDirectory(job.targetFolderId, scope);
            const allow = new Set(job.bundleItemIds);
            const entries = dir.items
                .filter((entry) => !entry.isFolder && allow.has(readEntryId(entry)))
                .map((entry) => buildSafeOrganizeTreeNode(entry));
            return {
                folderId: job.targetFolderId,
                name: "",
                kind: "flat-bundle",
                entries,
            };
        }

        const allowRootIds = job.kind === "merged" ? new Set(job.mergedNewIds) : null;
        let scannedFolders = 0;

        /** @param {string} folderId @param {string} folderName @param {number} depth @param {boolean} isRoot */
        const scanNode = async (folderId, folderName, depth, isRoot) => {
            this.assertLeadershipActive(scope);
            const dir = await this.listAllDirectory(folderId, scope);
            const rawEntries = isRoot && allowRootIds
                ? dir.items.filter((entry) => allowRootIds.has(readEntryId(entry)))
                : dir.items;

            /** @type {any[]} */
            const entries = [];
            for (const item of rawEntries) {
                if (!item.isFolder) {
                    entries.push(buildSafeOrganizeTreeNode(item));
                    continue;
                }
                const subId = readEntryId(item);
                const subName = String(item.name ?? "").trim();
                const childDepth = depth + 1;
                if (childDepth > ONE115_ORGANIZE_MAX_DEPTH || scannedFolders >= ONE115_ORGANIZE_MAX_FOLDERS) {
                    entries.push(buildSafeOrganizeTreeNode(item, []));
                    continue;
                }
                if (classify115Item({ name: subName, isFolder: true }).keep === false) {
                    // Skip API requests for known junk folders; planner folds them without inspecting children.
                    entries.push(buildSafeOrganizeTreeNode(item, []));
                    continue;
                }
                scannedFolders += 1;
                const childTree = await scanNode(subId, subName, childDepth, false);
                entries.push(buildSafeOrganizeTreeNode(item, childTree.entries));
            }
            return {
                folderId,
                name: folderName,
                kind: job.kind || "folder",
                entries,
            };
        };

        return scanNode(job.resultFolderId, job.resultFolderName, 0, true);
    }

    /** @param {string} folderId @param {number} maxPages @param {LifecycleScope} scope */
    async listDirectoryPages(folderId, maxPages, scope) {
        /** @type {any[]} */
        const allItems = [];
        const visited = new Set();
        const pageLimit = Math.max(1, Math.trunc(Number(maxPages) || 1));
        let offset = 0;
        let dirPath = "";
        let total = 0;
        let complete = true;
        for (let page = 0; page < pageLimit; page++) {
            scope?.assertActive?.();
            const res = await this.callReadWithRetry(
                () => this.offline.listDirectory("one115", folderId, { offset, limit: 100, scope }),
                scope,
            );
            if (!dirPath && typeof res?.path === "string" && res.path) {
                dirPath = res.path;
            } else if (!dirPath && Array.isArray(res?.breadcrumbs) && res.breadcrumbs.length) {
                dirPath = `/${res.breadcrumbs.map((/** @type {any} */ b) => String(b?.name ?? "").trim()).filter(Boolean).join("/")}`;
            }
            const items = Array.isArray(res?.items) ? res.items : [];
            const fingerprint = items.map((/** @type {any} */ item) => `${item?.fileId ?? ""}/${item?.folderId ?? ""}/${item?.name ?? ""}`).join("|");
            if (fingerprint && visited.has(fingerprint)) {
                complete = false;
                break;
            }
            if (fingerprint) visited.add(fingerprint);
            allItems.push(...items);
            if (typeof res?.total === "number") total = res.total;
            if (!res?.hasMore || !items.length) break;
            const nextOffset = typeof res.nextOffset === "number" ? res.nextOffset : offset + items.length;
            if (!Number.isSafeInteger(nextOffset) || nextOffset <= offset) {
                complete = false;
                break;
            }
            offset = nextOffset;
            if (page === pageLimit - 1) complete = false;
        }
        return { items: allItems, path: dirPath, total: total || allItems.length, complete };
    }

    /** @param {string} folderId @param {number} [maxPages] @param {LifecycleScope} [scope] */
    async listRecentDirectoryWindow(folderId, maxPages = RECENT_DIR_WINDOW_PAGES, scope) {
        return this.listDirectoryPages(folderId, maxPages, /** @type {LifecycleScope} */ (scope));
    }

    /**
     * Search target directory candidates by taskName / expectedCode without passing unverified cid param.
     * Filters locally by folder.parentFolderId or file.folderId === job.targetFolderId.
     * @param {Readonly<OrganizeJob>} job
     * @param {string} expectedCode
     * @param {LifecycleScope} scope
     * @returns {Promise<Record<string, any>[]>}
     */
    async searchDirectoryCandidates(job, expectedCode, scope) {
        if (typeof this.offline?.searchFilePage !== "function") return [];
        const targetFolderId = String(job.targetFolderId ?? "").trim();
        const keywords = [...new Set([String(job.taskName ?? "").trim(), String(expectedCode ?? "").trim()].filter(Boolean))];
        if (!keywords.length) return [];

        /** @type {Record<string, any>[]} */
        const matched = [];
        for (const keyword of keywords) {
            try {
                const res = await this.callReadWithRetry(
                    () => this.offline.searchFilePage("one115", keyword, { limit: 50, scope }),
                    scope,
                );
                const folders = Array.isArray(res?.folders) ? res.folders : [];
                const videos = Array.isArray(res?.items) ? res.items : [];
                const subtitles = Array.isArray(res?.subtitles) ? res.subtitles : [];
                for (const item of folders) {
                    if (!item || typeof item !== "object") continue;
                    const parentId = String(item.parentFolderId ?? "").trim();
                    if (parentId !== targetFolderId) continue;
                    const folderId = String(item.folderId ?? item.id ?? item.cid ?? "").trim();
                    if (!folderId) continue;
                    matched.push({ ...item, isFolder: true, folderId, parentFolderId: parentId });
                }
                for (const item of [...videos, ...subtitles]) {
                    if (!item || typeof item !== "object") continue;
                    const folderId = String(item.folderId ?? "").trim();
                    if (folderId !== targetFolderId) continue;
                    const fileId = String(item.fileId ?? item.id ?? item.fid ?? "").trim();
                    if (!fileId) continue;
                    matched.push({ ...item, isFolder: false, fileId, folderId });
                }
            } catch (error) {
                if (isAbortError(error) || isLeadershipLostError(error) || isAccountMismatchError(error)) {
                    throw error;
                }
                this.logger?.warn?.("[115-organize] search fallback degraded", {
                    jobId: job.id,
                    message: redactSensitiveText(errorMessage(error)),
                });
            }
        }
        return mergeDirectoryEntries(matched, []);
    }

    /** @param {string} folderId @param {LifecycleScope} scope */
    async listAllDirectory(folderId, scope) {
        return this.listDirectoryPages(folderId, 50, scope);
    }

    /** @param {Readonly<OrganizeJob> | null | undefined} job @returns {boolean} */
    hasScrapeTarget(job) {
        if (!job) return false;
        if (job.plan?.flattenPlan?.enabled && String(job.targetFolderId ?? "").trim()) return true;
        if (job.kind === "flat") return Boolean(String(job.targetFolderId ?? "").trim() && String(job.resultItemId ?? "").trim());
        if (job.kind === "flat-bundle") return Boolean(String(job.targetFolderId ?? "").trim() && Array.isArray(job.bundleItemIds) && job.bundleItemIds.length > 0);
        if (job.kind === "folder" || job.kind === "fc2-cd" || job.kind === "merged" || !job.kind) {
            return Boolean(String(job.resultFolderId ?? "").trim());
        }
        return false;
    }

    /** @param {Readonly<OrganizeJob>} job @param {LifecycleScope} scope */
    async resolveScrapeTarget(job, scope) {
        const isFlattened = Boolean(job.plan?.flattenPlan?.enabled);
        if (isFlattened) {
            const targetFolderId = String(job.targetFolderId ?? "").trim();
            if (!targetFolderId) return { ok: false, warning: "未找到有效的落盘目录，已跳过刮削" };
            if (job.verified === false) {
                return { ok: true, targetFolderId, videoNames: /** @type {string[]} */ ([]), isSharedDir: true, flattened: true };
            }
            const dir = await this.listAllDirectory(targetFolderId, scope);
            if (!dir.complete) return { ok: false, warning: "目标目录分页未完整，已安全跳过刮削" };
            const movedIds = new Set();
            const renames = Array.isArray(job.plan?.renames) ? job.plan.renames : [];
            for (const entry of renames) {
                if (!entry || entry.isFolder) continue;
                const entryName = entry.targetName || entry.originalName || entry.name;
                if (entry.category === "video" || isVideoFilename(entryName)) {
                    const id = readEntryId(entry);
                    if (id) movedIds.add(id);
                }
            }
            if (!movedIds.size && Array.isArray(job.plan?.flattenPlan?.moves)) {
                for (const entry of job.plan.flattenPlan.moves) {
                    if (!entry || entry.isFolder) continue;
                    if (isVideoFilename(entry.name)) {
                        const id = readEntryId(entry);
                        if (id) movedIds.add(id);
                    }
                }
            }
            const videoNames = dir.items
                .filter((item) => !item?.isFolder && movedIds.has(readEntryId(item)) && isVideoFilename(item?.name))
                .map((item) => String(item.name).trim());
            if (!videoNames.length) return { ok: false, warning: "未定位到已移动的视频文件，已跳过刮削" };
            return { ok: true, targetFolderId, videoNames, isSharedDir: true, flattened: true };
        }

        if (job.kind === "flat") {
            const targetFolderId = String(job.targetFolderId ?? "").trim();
            const itemId = String(job.resultItemId ?? "").trim();
            if (!targetFolderId || !itemId) return { ok: false, warning: "未找到有效的单文件落盘目标，已跳过刮削" };
            if (job.verified === false) {
                return { ok: true, targetFolderId, videoNames: /** @type {string[]} */ ([]), isSharedDir: true, flattened: false };
            }
            const dir = await this.listAllDirectory(targetFolderId, scope);
            if (!dir.complete) return { ok: false, warning: "目标目录分页未完整，已安全跳过刮削" };
            const matched = dir.items.find((item) => !item?.isFolder && readEntryId(item) === itemId && isVideoFilename(item?.name));
            if (!matched) return { ok: false, warning: "未定位到目标视频文件，已跳过刮削" };
            return { ok: true, targetFolderId, videoNames: [String(matched.name).trim()], isSharedDir: true, flattened: false };
        }

        if (job.kind === "flat-bundle") {
            const targetFolderId = String(job.targetFolderId ?? "").trim();
            const allowIds = new Set(Array.isArray(job.bundleItemIds) ? job.bundleItemIds : []);
            if (!targetFolderId || !allowIds.size) return { ok: false, warning: "未找到有效的平铺多文件落盘目标，已跳过刮削" };
            if (job.verified === false) {
                return { ok: true, targetFolderId, videoNames: /** @type {string[]} */ ([]), isSharedDir: true, flattened: false };
            }
            const dir = await this.listAllDirectory(targetFolderId, scope);
            if (!dir.complete) return { ok: false, warning: "目标目录分页未完整，已安全跳过刮削" };
            const videoNames = dir.items
                .filter((item) => !item?.isFolder && allowIds.has(readEntryId(item)) && isVideoFilename(item?.name))
                .map((item) => String(item.name).trim());
            if (!videoNames.length) return { ok: false, warning: "未定位到目标视频文件，已跳过刮削" };
            return { ok: true, targetFolderId, videoNames, isSharedDir: true, flattened: false };
        }

        if (job.kind === "folder" || job.kind === "fc2-cd" || job.kind === "merged" || !job.kind) {
            const targetFolderId = String(job.resultFolderId ?? "").trim();
            if (!targetFolderId) return { ok: false, warning: "未找到有效的落盘目录，已跳过刮削" };
            if (job.verified === false) {
                return { ok: true, targetFolderId, videoNames: /** @type {string[]} */ ([]), isSharedDir: false, flattened: false };
            }
            const dir = await this.listAllDirectory(targetFolderId, scope);
            if (!dir.complete) return { ok: false, warning: "目标目录分页未完整，已安全跳过刮削" };
            const videoNames = dir.items
                .filter((item) => !item?.isFolder && isVideoFilename(item?.name))
                .map((item) => String(item.name).trim());
            if (!videoNames.length) return { ok: false, warning: "未在目标目录找到视频文件，已跳过刮削" };
            return { ok: true, targetFolderId, videoNames, isSharedDir: false, flattened: false };
        }

        return { ok: false, warning: "未找到有效的落盘目标，已跳过刮削" };
    }

    /**
     * @param {Readonly<OrganizeJob>} job
     * @param {LifecycleScope} scope
     * @param {{ conflictMode?: "skip" | "overwrite", forceRefreshMeta?: boolean, manual?: boolean }} [options]
     * @returns {Promise<OrganizeJobScrapeSummary | null>}
     */
    async runScrapeForJob(job, scope, options = {}) {
        const conflictMode = options.conflictMode ?? "skip";
        const forceRefreshMeta = Boolean(options.forceRefreshMeta);
        const manual = Boolean(options.manual);

        if (!this.scrape || typeof this.scrape.scrapeTarget !== "function") {
            if (manual) {
                throw Object.assign(new Error("刮削服务不可用"), { code: "SCRAPE_SERVICE_UNAVAILABLE" });
            }
            return null;
        }

        const settingsSnapshot = this.settings?.snapshot?.() ?? {};
        if (!manual && !settingsSnapshot.enable115OfflineScrape) {
            return null;
        }

        try {
            const target = await this.resolveScrapeTarget(job, scope);
            if (!target.ok) {
                return {
                    status: "skipped",
                    uploadedCount: 0,
                    skippedCount: 0,
                    warnings: [sanitizeScrapeWarning(target.warning)],
                    updatedAt: this.now(),
                };
            }
            const movieRef = {
                carNum: job.carNum || job.meta?.code || "",
                movieId: String(job.meta?.movieId ?? ""),
                url: String(job.meta?.url ?? ""),
            };
            const rawResult = await this.scrape.scrapeTarget({
                accountId: job.accountId,
                targetFolderId: target.targetFolderId,
                videoNames: target.videoNames,
                isSharedDir: target.isSharedDir,
                flattened: target.flattened,
                verified: job.verified !== false,
                movieRef,
                meta: job.meta,
                conflictMode,
                settings: settingsSnapshot,
                needExtrafanartImages: true,
                forceRefreshMeta,
                scope,
            });
            return sanitizeJobScrape(rawResult) ?? {
                status: "failed",
                uploadedCount: 0,
                skippedCount: 0,
                warnings: ["刮削返回无效摘要"],
                updatedAt: this.now(),
            };
        } catch (error) {
            if (shouldPropagateScrapeError(error, { manual })) throw error;
            const formatted = this.formatOrganizeFailureSummary(error);
            this.logger?.warn?.("[115-organize] scrape degraded", { jobId: job.id, message: sanitizeScrapeWarning(formatted) });
            if (error && typeof error === "object" && "scrapeSummary" in error) {
                const preserved = sanitizeJobScrape(/** @type {Record<string, any>} */ (error).scrapeSummary);
                if (preserved) return preserved;
            }
            return {
                status: "failed",
                uploadedCount: 0,
                skippedCount: 0,
                warnings: [sanitizeScrapeWarning(`刮削失败：${formatted}`)],
                updatedAt: this.now(),
            };
        }
    }

    /** @param {Readonly<OrganizeJob>} initialJob @param {LifecycleScope} scope */
    async runExecutionStage(initialJob, scope) {
        this.assertLeadershipActive(scope);
        await this.updateJob(initialJob.id, (draft) => {
            draft.status = ONE115_ORGANIZE_JOB_STATUS.Executing;
        }, scope);

        let current = this.getJob(initialJob.id);
        if (!current || !current.plan) return;

        if (!current.plan.cleanupBlocked && Array.isArray(current.plan.junk) && current.plan.junk.length > 0) {
            await this.executeCleanup(current, scope);
        }

        current = this.getJob(initialJob.id);
        if (!current || TERMINAL_STATUSES.has(current.status)) return;

        await this.executeRename(current, scope);

        current = this.getJob(initialJob.id);
        if (!current || TERMINAL_STATUSES.has(current.status)) return;

        if (current.plan?.flattenPlan?.enabled && !current.plan?.cleanupBlocked) {
            await this.enqueueFlatten(current, scope);
        }

        current = this.getJob(initialJob.id);
        if (!current || TERMINAL_STATUSES.has(current.status)) return;

        const scrapeSummary = await this.runScrapeForJob(current, scope, { conflictMode: "skip", forceRefreshMeta: false });
        await this.updateJob(current.id, (draft) => {
            if (scrapeSummary) draft.scrape = scrapeSummary;
            draft.status = ONE115_ORGANIZE_JOB_STATUS.Done;
            draft.finishedAt = this.now();
        }, scope);
    }

    /** @param {Readonly<OrganizeJob>} job @param {LifecycleScope} scope */
    async executeCleanup(job, scope) {
        const plan = job.plan;
        if (!plan) return;
        if (plan.cleanupBlocked) {
            throw new Error("清理安全锁已触发：清理将清空全部文件，已阻断删除");
        }
        const junkItems = Array.isArray(plan.junk) ? plan.junk : [];
        // Never traverse item.entries or item.children; operate strictly on flat plan items.
        const junkIds = [...new Set(junkItems.map((/** @type {any} */ item) => readEntryId(item)).filter(Boolean))];
        if (!junkIds.length) return;

        /** @type {Set<string>} */
        const deletedIds = new Set();
        /** @type {string[]} */
        const failedIds = [];

        for (let offset = 0; offset < junkIds.length; offset += MAX_DELETE_BATCH_SIZE) {
            const batch = junkIds.slice(offset, offset + MAX_DELETE_BATCH_SIZE);
            await this.assertSafeToWrite(job, scope);
            try {
                await this.offline.deleteFiles("one115", batch, { expectedAccountId: job.accountId, scope });
                for (const id of batch) deletedIds.add(id);
            } catch (error) {
                if (isAbortError(error) || isLeadershipLostError(error) || isAccountMismatchError(error)) {
                    throw error;
                }
                for (const singleId of batch) {
                    await this.assertSafeToWrite(job, scope);
                    try {
                        await this.offline.deleteFiles("one115", [singleId], { expectedAccountId: job.accountId, scope });
                        deletedIds.add(singleId);
                    } catch (singleError) {
                        if (isAbortError(singleError) || isLeadershipLostError(singleError) || isAccountMismatchError(singleError)) {
                            throw singleError;
                        }
                        failedIds.push(singleId);
                    }
                }
            }
        }

        if (deletedIds.size > 0) {
            this.notifyMovieMutated(job);
        }

        await this.updateJob(job.id, (draft) => {
            if (draft.plan && Array.isArray(draft.plan.junk)) {
                draft.plan.junk = draft.plan.junk.filter((/** @type {any} */ item) => !deletedIds.has(readEntryId(item)));
                if (draft.plan.stats) draft.plan.stats.junkCount = draft.plan.junk.length;
            }
            if (Array.isArray(draft.bundleItemIds) && draft.bundleItemIds.length) {
                draft.bundleItemIds = draft.bundleItemIds.filter((id) => !deletedIds.has(id));
            }
            if (failedIds.length) {
                draft.warnings.push(`部分垃圾项删除失败（${failedIds.length} 项）`);
            }
        }, scope);
    }

    /** @param {Readonly<OrganizeJob>} job @param {LifecycleScope} scope */
    async executeRename(job, scope) {
        const plan = job.plan;
        if (!plan) return;
        const renames = Array.isArray(plan.renames) ? plan.renames : [];
        let mutated = false;
        let fileRenameFailures = 0;
        /** @type {Set<string>} */
        const renamedIds = new Set();

        for (const item of renames) {
            if (!item || item.isFolder || item.rename !== true || item.skipped) continue;
            const fileId = readEntryId(item);
            const targetName = String(item.targetName ?? "").trim();
            if (!fileId || !targetName || targetName === item.originalName) continue;
            await this.assertSafeToWrite(job, scope);
            try {
                await this.offline.renameFile("one115", fileId, targetName, { expectedAccountId: job.accountId, scope });
                mutated = true;
                renamedIds.add(fileId);
            } catch (error) {
                if (isAbortError(error) || isLeadershipLostError(error) || isAccountMismatchError(error)) {
                    throw error;
                }
                fileRenameFailures += 1;
                await this.updateJob(job.id, (draft) => {
                    draft.warnings.push(`文件改名失败：${item.originalName || fileId} (${errorMessage(error)})`);
                }, scope);
            }
        }

        if (renamedIds.size > 0) {
            await this.updateJob(job.id, (draft) => {
                if (draft.plan && Array.isArray(draft.plan.renames)) {
                    draft.plan.renames = draft.plan.renames.map((/** @type {any} */ entry) => {
                        const id = readEntryId(entry);
                        if (!renamedIds.has(id)) return entry;
                        return { ...entry, originalName: entry.targetName, rename: false };
                    });
                }
            }, scope);
        }

        // Only rename the outer result folder after all kept files have been renamed with 0 failures.
        const latest = this.getJob(job.id) || job;
        const needsOuterFolderRename = Boolean(
            latest.kind === "folder"
            && !latest.plan?.flattenPlan?.enabled
            && latest.folderTargetName
            && latest.resultFolderId
            && latest.folderTargetName !== latest.resultFolderName
        );
        if (needsOuterFolderRename && fileRenameFailures > 0) {
            const warnText = `部分留存文件改名失败（${fileRenameFailures} 项），已跳过结果目录改名`;
            this.logger?.warn?.("[115-organize] skip outer folder rename due to file rename failures", {
                jobId: latest.id,
                fileRenameFailures,
            });
            await this.updateJob(latest.id, (draft) => {
                draft.warnings.push(warnText);
            }, scope);
        } else if (needsOuterFolderRename) {
            await this.assertSafeToWrite(latest, scope);
            try {
                await this.offline.renameFile("one115", latest.resultFolderId, latest.folderTargetName, {
                    expectedAccountId: latest.accountId,
                    scope,
                });
                mutated = true;
                await this.updateJob(latest.id, (draft) => {
                    draft.resultFolderName = draft.folderTargetName;
                    draft.folderTargetName = "";
                }, scope);
            } catch (error) {
                if (isAbortError(error) || isLeadershipLostError(error) || isAccountMismatchError(error)) {
                    throw error;
                }
                await this.updateJob(latest.id, (draft) => {
                    draft.warnings.push(`结果目录改名失败：${errorMessage(error)}`);
                }, scope);
            }
        }

        if (mutated) {
            this.notifyMovieMutated(latest);
        }
    }

    /** @param {Readonly<OrganizeJob>} job @param {LifecycleScope} scope */
    enqueueFlatten(job, scope) {
        const next = this.flattenQueue.then(() => this.executeFlatten(job, scope));
        this.flattenQueue = next.then(() => undefined, () => undefined);
        return next;
    }

    /** @param {Readonly<OrganizeJob>} job @param {LifecycleScope} scope */
    async executeFlatten(job, scope) {
        const flattenPlan = job.plan?.flattenPlan;
        if (!flattenPlan?.enabled || job.plan?.cleanupBlocked) return;

        if (this.flattenDelayMs > 0) {
            await waitWithSignal(this.flattenDelayMs, scope.signal, this.timers);
        }

        const moves = Array.isArray(flattenPlan.moves) ? flattenPlan.moves : [];
        const fileIds = [...new Set(moves.filter((/** @type {any} */ m) => !m?.isFolder).map((/** @type {any} */ m) => readEntryId(m)).filter(Boolean))];
        const folderIds = [...new Set(moves.filter((/** @type {any} */ m) => Boolean(m?.isFolder)).map((/** @type {any} */ m) => readEntryId(m)).filter(Boolean))];

        let anyMoved = false;
        let moveFailed = false;

        if (fileIds.length) {
            const ok = await this.moveWithRetries(job, fileIds, "keep_both", scope);
            if (ok) anyMoved = true;
            else moveFailed = true;
        }
        if (folderIds.length && !moveFailed) {
            const ok = await this.moveWithRetries(job, folderIds, "merge", scope);
            if (ok) anyMoved = true;
            else moveFailed = true;
        }

        if (anyMoved) {
            this.notifyMovieMutated(job);
        }

        if (moveFailed) {
            await this.updateJob(job.id, (draft) => {
                draft.warnings.push("并入离线目录移动失败，已保留原结果目录");
            }, scope);
            return;
        }

        if (flattenPlan.removeSourceFolder && job.resultFolderId) {
            let confirmedEmpty = false;
            for (let attempt = 0; attempt < this.flattenEmptyCheckAttempts; attempt++) {
                this.assertLeadershipActive(scope);
                const dir = await this.listAllDirectory(job.resultFolderId, scope);
                if (dir.items.length === 0) {
                    confirmedEmpty = true;
                    break;
                }
                if (attempt < this.flattenEmptyCheckAttempts - 1) {
                    await waitWithSignal(this.flattenEmptyCheckIntervalMs, scope.signal, this.timers);
                }
            }
            if (!confirmedEmpty) {
                await this.updateJob(job.id, (draft) => {
                    draft.warnings.push("原结果目录仍有残留项，已安全跳过删夹");
                }, scope);
                return;
            }
            await this.assertSafeToWrite(job, scope);
            await this.offline.deleteFiles("one115", [job.resultFolderId], {
                expectedAccountId: job.accountId,
                scope,
            });
            this.notifyMovieMutated(job);
        }
    }

    /** @param {Readonly<OrganizeJob>} job @param {string[]} ids @param {string} conflictPolicy @param {LifecycleScope} scope @returns {Promise<boolean>} */
    async moveWithRetries(job, ids, conflictPolicy, scope) {
        const totalAttempts = 1 + this.flattenMoveRetries;
        for (let attempt = 0; attempt < totalAttempts; attempt++) {
            await this.assertSafeToWrite(job, scope);
            try {
                await this.offline.moveItems("one115", ids, job.targetFolderId, {
                    expectedAccountId: job.accountId,
                    conflictPolicy,
                    scope,
                });
                return true;
            } catch (error) {
                if (isAbortError(error) || isLeadershipLostError(error) || isAccountMismatchError(error)) {
                    throw error;
                }
                if (attempt < totalAttempts - 1) {
                    await waitWithSignal(this.flattenRetryDelayMs, scope.signal, this.timers);
                }
            }
        }
        return false;
    }

    /** @param {Readonly<OrganizeJob>} job */
    notifyMovieMutated(job) {
        try {
            this.onMovieMutated?.({
                carNum: job.carNum,
                accountId: job.accountId,
                jobId: job.id,
            });
        } catch (error) {
            this.logger?.warn?.("[115-organize] onMovieMutated callback failed", error);
        }
    }

    /** @param {Readonly<OrganizeJob> | null | undefined} job */
    assertManualOperationAllowed(job) {
        if (!job) return;
        if (job.status === ONE115_ORGANIZE_JOB_STATUS.Executing) {
            throw Object.assign(new Error("任务正在执行中，无法并发操作"), {
                code: "ORGANIZE_JOB_EXECUTING",
            });
        }
        if (
            job.status === ONE115_ORGANIZE_JOB_STATUS.Queued
            || job.status === ONE115_ORGANIZE_JOB_STATUS.Polling
            || job.status === ONE115_ORGANIZE_JOB_STATUS.Settling
        ) {
            throw Object.assign(new Error(`任务正在准备中（${job.status}），无法并发操作`), {
                code: "ORGANIZE_JOB_IN_PROGRESS",
            });
        }
    }

    /** @param {string} jobId @returns {Promise<Readonly<OrganizeJob> | null>} */
    async rescanJob(jobId) {
        this.assertNotSchemaBlocked();
        this.assertManualOperationAllowed(this.getJob(jobId));
        return this.withExclusiveLeadership(async (scope) => this.rescanJobWithoutLock(jobId, scope));
    }

    /** @param {string} jobId @param {LifecycleScope} scope @param {{preserveTerminalOnCleanupBlocked?: boolean}} [options] @returns {Promise<Readonly<OrganizeJob> | null>} */
    async rescanJobWithoutLock(jobId, scope, options = {}) {
        const job = this.getJob(jobId);
        if (!job) return null;
        this.assertManualOperationAllowed(job);
        try {
            this.assertLeadershipActive(scope);
            await this.assertExpectedAccount(job.accountId, scope);
            if (!job.kind) {
                const resolved = await this.resolveResultTarget(job, scope);
                if (!resolved) return this.getJob(jobId);
            }
            let afterResolve = this.getJob(jobId);
            if (afterResolve && !TERMINAL_STATUSES.has(afterResolve.status)) {
                await this.ensureJobTitleZh(afterResolve, scope);
                afterResolve = this.getJob(jobId);
            }
            if (afterResolve && afterResolve.pendingTargetDirPath && !TERMINAL_STATUSES.has(afterResolve.status)) {
                const relocated = await this.relocatePendingTarget(afterResolve, scope);
                if (!relocated) return this.getJob(jobId);
            }
            const refreshed = this.getJob(jobId);
            if (!refreshed) return null;
            await this.buildAndSavePlan(refreshed, scope, options);
            return this.getJob(jobId);
        } catch (error) {
            if (isAccountMismatchError(error)) {
                await this.markAccountMismatch(jobId, scope);
            }
            throw error;
        }
    }

    /** @param {string} jobId @returns {Promise<Readonly<OrganizeJob> | null>} */
    async runCleanup(jobId) {
        this.assertNotSchemaBlocked();
        const preCheck = this.getJob(jobId);
        this.assertManualOperationAllowed(preCheck);
        if (preCheck?.plan?.cleanupBlocked) {
            throw new Error("清理安全锁已触发：清理将清空全部文件，已阻断删除");
        }
        return this.withExclusiveLeadership(async (scope) => {
            const initial = this.getJob(jobId);
            if (!initial) return null;
            this.assertManualOperationAllowed(initial);
            if (initial.plan?.cleanupBlocked) {
                throw new Error("清理安全锁已触发：清理将清空全部文件，已阻断删除");
            }
            try {
                await this.rescanJobWithoutLock(jobId, scope, { preserveTerminalOnCleanupBlocked: true });
                const latest = this.getJob(jobId);
                if (!latest || !latest.plan) return latest;
                if (latest.plan.cleanupBlocked) {
                    throw new Error("清理安全锁已触发：清理将清空全部文件，已阻断删除");
                }
                await this.executeCleanup(latest, scope);
                const after = this.getJob(jobId);
                if (after && !TERMINAL_STATUSES.has(after.status)) {
                    const hasPendingRenames = (after.plan?.renames || []).some((/** @type {any} */ item) => item.rename === true && !item.skipped);
                    const hasPendingFolderRename = Boolean(after.folderTargetName);
                    const hasFlatten = Boolean(after.plan?.flattenPlan?.enabled);
                    if (!hasPendingRenames && !hasPendingFolderRename && !hasFlatten && !(after.plan?.junk?.length)) {
                        const scrapeSummary = await this.runScrapeForJob(after, scope, { conflictMode: "skip", forceRefreshMeta: false });
                        await this.updateJob(after.id, (draft) => {
                            if (scrapeSummary) draft.scrape = scrapeSummary;
                            draft.status = ONE115_ORGANIZE_JOB_STATUS.Done;
                            draft.finishedAt = this.now();
                        }, scope);
                    }
                }
                return this.getJob(jobId);
            } catch (error) {
                if (isAccountMismatchError(error)) {
                    await this.markAccountMismatch(jobId, scope);
                }
                throw error;
            }
        });
    }

    /** @param {string} jobId @returns {Promise<Readonly<OrganizeJob> | null>} */
    async runRename(jobId) {
        this.assertNotSchemaBlocked();
        this.assertManualOperationAllowed(this.getJob(jobId));
        return this.withExclusiveLeadership(async (scope) => {
            const initial = this.getJob(jobId);
            if (!initial) return null;
            this.assertManualOperationAllowed(initial);
            try {
                await this.rescanJobWithoutLock(jobId, scope);
                let latest = this.getJob(jobId);
                if (!latest || !latest.plan) return latest;
                await this.executeRename(latest, scope);
                latest = this.getJob(jobId);
                if (latest && latest.plan?.flattenPlan?.enabled && !latest.plan?.cleanupBlocked) {
                    await this.enqueueFlatten(latest, scope);
                }
                const after = this.getJob(jobId);
                if (after && !TERMINAL_STATUSES.has(after.status) && !(after.plan?.junk?.length)) {
                    const scrapeSummary = await this.runScrapeForJob(after, scope, { conflictMode: "skip", forceRefreshMeta: false });
                    await this.updateJob(after.id, (draft) => {
                        if (scrapeSummary) draft.scrape = scrapeSummary;
                        draft.status = ONE115_ORGANIZE_JOB_STATUS.Done;
                        draft.finishedAt = this.now();
                    }, scope);
                }
                return this.getJob(jobId);
            } catch (error) {
                if (isAccountMismatchError(error)) {
                    await this.markAccountMismatch(jobId, scope);
                }
                throw error;
            }
        });
    }

    /** @param {string} jobId @param {string} fileId @param {string} newName @returns {Promise<Readonly<OrganizeJob> | null>} */
    async runSingleRename(jobId, fileId, newName) {
        this.assertNotSchemaBlocked();
        const fid = String(fileId ?? "").trim();
        const targetName = String(newName ?? "").trim();
        if (!fid || !targetName) throw new TypeError("单行改名参数无效");
        this.assertManualOperationAllowed(this.getJob(jobId));

        return this.withExclusiveLeadership(async (scope) => {
            const job = this.getJob(jobId);
            if (!job) return null;
            this.assertManualOperationAllowed(job);
            try {
                await this.assertSafeToWrite(job, scope);
                await this.offline.renameFile("one115", fid, targetName, {
                    expectedAccountId: job.accountId,
                    scope,
                });
                this.notifyMovieMutated(job);
                await this.updateJob(job.id, (draft) => {
                    if (draft.resultFolderId === fid) {
                        draft.resultFolderName = targetName;
                        if (draft.folderTargetName === targetName) draft.folderTargetName = "";
                    }
                    if (draft.resultItemId === fid) {
                        draft.resultItemName = targetName;
                    }
                    if (draft.plan && Array.isArray(draft.plan.renames)) {
                        draft.plan.renames = draft.plan.renames.map((/** @type {any} */ entry) => (
                            readEntryId(entry) === fid
                                ? { ...entry, originalName: targetName, targetName, rename: false }
                                : entry
                        ));
                    }
                }, scope);
                return this.getJob(jobId);
            } catch (error) {
                if (isAccountMismatchError(error)) {
                    await this.markAccountMismatch(jobId, scope);
                }
                throw error;
            }
        });
    }

    /**
     * Read-only list latest entries in targetFolderId, annotate isNew & hint, persist capped ambiguousCandidates, and return them.
     * @param {string} jobId
     * @returns {Promise<readonly Readonly<OrganizeManualCandidate>[]>}
     */
    async listManualTargetCandidates(jobId) {
        this.assertNotSchemaBlocked();
        const preCheck = this.getJob(jobId);
        if (!preCheck) return Object.freeze([]);
        this.assertManualOperationAllowed(preCheck);
        return this.withExclusiveLeadership(async (scope) => {
            const job = this.getJob(jobId);
            if (!job) return Object.freeze([]);
            this.assertManualOperationAllowed(job);
            try {
                this.assertLeadershipActive(scope);
                await this.assertExpectedAccount(job.accountId, scope);
                const recentDir = await this.listRecentDirectoryWindow(job.targetFolderId, RECENT_DIR_WINDOW_PAGES, scope);
                const beforeIdSet = new Set(job.beforeIds);
                const expectedCode = normalizeCodeSafe(job.carNum || job.meta?.code || "");
                const snapshotIncomplete = !recentDir.complete || Boolean(job.beforeSnapshotTruncated || job.beforeSnapshotFailed);
                const dirItems = snapshotIncomplete
                    ? mergeDirectoryEntries(recentDir.items, await this.searchDirectoryCandidates(job, expectedCode, scope))
                    : recentDir.items;
                const candidates = this.buildManualCandidates(dirItems, beforeIdSet, job, expectedCode, { snapshotIncomplete });
                await this.updateJob(job.id, (draft) => {
                    draft.ambiguousCandidates = candidates;
                }, scope);
                return deepFreeze(cloneSanitizedValue(candidates));
            } catch (error) {
                if (isAccountMismatchError(error)) {
                    await this.markAccountMismatch(jobId, scope);
                }
                throw error;
            }
        });
    }

    /**
     * Manually confirm target folder (single) or files (1 or multiple flat-bundle) for a Blocked job, reset to Settling, and trigger runner.
     * @param {string} jobId
     * @param {{itemIds?: readonly string[]}} selection
     * @returns {Promise<Readonly<OrganizeJob> | null>}
     */
    async selectManualTarget(jobId, selection) {
        this.assertNotSchemaBlocked();
        const selectedIds = Array.isArray(selection?.itemIds)
            ? [...new Set(selection.itemIds.map((id) => String(id ?? "").trim()).filter(Boolean))]
            : [];
        if (!selectedIds.length) {
            throw Object.assign(new TypeError("请至少选择一个目录或文件"), { code: "INVALID_MANUAL_SELECTION" });
        }
        const preCheck = this.getJob(jobId);
        if (!preCheck) return null;
        if (preCheck.status !== ONE115_ORGANIZE_JOB_STATUS.Blocked) {
            throw Object.assign(new Error("仅支持对已暂停阻塞的任务手动选定目标"), { code: "ORGANIZE_JOB_NOT_BLOCKED" });
        }

        const updated = await this.withExclusiveLeadership(async (scope) => {
            const job = this.getJob(jobId);
            if (!job) return null;
            if (job.status !== ONE115_ORGANIZE_JOB_STATUS.Blocked) {
                throw Object.assign(new Error("仅支持对已暂停阻塞的任务手动选定目标"), { code: "ORGANIZE_JOB_NOT_BLOCKED" });
            }
            try {
                await this.assertSafeToWrite(job, scope);
                const dir = await this.listRecentDirectoryWindow(job.targetFolderId, RECENT_DIR_WINDOW_PAGES, scope);
                /** @type {Map<string, Record<string, any>>} */
                const entryMap = new Map();
                for (const item of dir.items) {
                    const id = readEntryId(item);
                    if (id) entryMap.set(id, item);
                }
                const hasMissingId = selectedIds.some((id) => !entryMap.has(id));
                if (hasMissingId && (!dir.complete || job.beforeSnapshotTruncated || job.beforeSnapshotFailed)) {
                    const expectedCode = normalizeCodeSafe(job.carNum || job.meta?.code || "");
                    const searchItems = await this.searchDirectoryCandidates(job, expectedCode, scope);
                    for (const item of searchItems) {
                        const id = readEntryId(item);
                        if (id && !entryMap.has(id)) entryMap.set(id, item);
                    }
                }
                /** @type {Record<string, any>[]} */
                const chosenItems = [];
                for (const id of selectedIds) {
                    const found = entryMap.get(id);
                    if (!found) {
                        throw Object.assign(new Error("所选条目已不在目标网盘目录中，请刷新后重试"), {
                            code: "MANUAL_TARGET_NOT_FOUND",
                        });
                    }
                    chosenItems.push(found);
                }

                const folderCount = chosenItems.filter((item) => Boolean(item.isFolder)).length;
                if (folderCount > 0 && chosenItems.length > 1) {
                    throw Object.assign(new Error("选中目录时仅允许单选 1 个目录"), {
                        code: "INVALID_MANUAL_SELECTION",
                    });
                }

                if (folderCount === 1) {
                    const folder = chosenItems[0];
                    await this.updateJob(job.id, (draft) => {
                        draft.kind = "folder";
                        draft.resultFolderId = readEntryId(folder);
                        draft.resultFolderName = String(folder.name ?? "");
                        draft.resultItemId = "";
                        draft.resultItemName = "";
                        draft.bundleItemIds = [];
                        draft.blockReason = "";
                        draft.errorMessage = "";
                        draft.ambiguousCandidates = [];
                        draft.finishedAt = null;
                        draft.status = ONE115_ORGANIZE_JOB_STATUS.Settling;
                    }, scope);
                } else if (chosenItems.length === 1) {
                    const resolvedSettings = resolveJobSettings(job, this.settings?.snapshot?.() ?? {});
                    await this.claimSingleFlatFile(job, chosenItems[0], dir.path, resolvedSettings, scope, {
                        clearBlocked: true,
                    });
                } else {
                    await this.updateJob(job.id, (draft) => {
                        draft.kind = "flat-bundle";
                        draft.resultFolderId = "";
                        draft.resultFolderName = "";
                        draft.resultItemId = "";
                        draft.resultItemName = "";
                        draft.bundleItemIds = selectedIds;
                        draft.blockReason = "";
                        draft.errorMessage = "";
                        draft.ambiguousCandidates = [];
                        draft.finishedAt = null;
                        draft.status = ONE115_ORGANIZE_JOB_STATUS.Settling;
                    }, scope);
                }
                return this.getJob(jobId);
            } catch (error) {
                if (isAccountMismatchError(error)) {
                    await this.markAccountMismatch(jobId, scope);
                }
                throw error;
            }
        });

        if (updated && updated.status === ONE115_ORGANIZE_JOB_STATUS.Settling && this.hasWebLocks()) {
            this.pollState.delete(updated.id);
            this.wakePollWaiters();
            this.scheduleRunner();
        }
        return updated ? deepFreeze(cloneSanitizedValue(updated)) : null;
    }

    /** Manually re-scrape a completed job in overwrite mode with refreshed public metadata.
     * @param {string} jobId
     * @returns {Promise<Readonly<OrganizeJob> | null>}
     */
    async runScrape(jobId) {
        this.assertNotSchemaBlocked();
        const preCheck = this.getJob(jobId);
        if (!preCheck) return null;
        this.assertManualOperationAllowed(preCheck);
        if (preCheck.status !== ONE115_ORGANIZE_JOB_STATUS.Done) {
            throw Object.assign(new Error("仅支持对已完成（Done）的任务执行重新补刮"), {
                code: "ORGANIZE_JOB_NOT_DONE",
            });
        }
        if (!this.hasScrapeTarget(preCheck)) {
            throw Object.assign(new Error("未找到有效的落盘目标，无法执行重新补刮"), {
                code: "SCRAPE_TARGET_MISSING",
            });
        }
        return this.withExclusiveLeadership(async (scope) => {
            const job = this.getJob(jobId);
            if (!job) return null;
            this.assertManualOperationAllowed(job);
            if (job.status !== ONE115_ORGANIZE_JOB_STATUS.Done) {
                throw Object.assign(new Error("仅支持对已完成（Done）的任务执行重新补刮"), {
                    code: "ORGANIZE_JOB_NOT_DONE",
                });
            }
            if (!this.hasScrapeTarget(job)) {
                throw Object.assign(new Error("未找到有效的落盘目标，无法执行重新补刮"), {
                    code: "SCRAPE_TARGET_MISSING",
                });
            }
            await this.assertSafeToWrite(job, scope);
            const summary = await this.runScrapeForJob(job, scope, {
                conflictMode: "overwrite",
                forceRefreshMeta: true,
                manual: true,
            });
            await this.updateJob(job.id, (draft) => {
                draft.scrape = summary;
            }, scope);
            this.notifyMovieMutated(job);
            return this.getJob(jobId);
        });
    }

    /** @param {string} jobId @returns {Promise<Readonly<OrganizeJob> | null>} */
    async retryJob(jobId) {
        this.assertNotSchemaBlocked();
        const missingLocks = !this.hasWebLocks();
        const updated = await this.updateJob(jobId, (draft) => {
            if (missingLocks) {
                draft.status = ONE115_ORGANIZE_JOB_STATUS.Blocked;
                draft.blockReason = "web-locks-unavailable";
                draft.errorMessage = "当前环境缺少 Web Locks，已暂停后台自动整理";
                draft.finishedAt = this.now();
                return;
            }
            draft.status = ONE115_ORGANIZE_JOB_STATUS.Queued;
            draft.blockReason = "";
            draft.errorMessage = "";
            draft.ambiguousCandidates = [];
            draft.finishedAt = null;
        });
        if (updated && !missingLocks) {
            this.pollState.delete(updated.id);
            this.wakePollWaiters();
            this.scheduleRunner();
        }
        return updated ? deepFreeze(updated) : null;
    }

    /** @param {string} jobId @returns {Promise<boolean>} */
    async dismissJob(jobId) {
        this.assertNotSchemaBlocked();
        let removed = false;
        await this.mutateJobs((jobs) => {
            const next = jobs.filter((job) => job.id !== jobId);
            removed = next.length !== jobs.length;
            return next;
        });
        if (removed) {
            this.pollState.delete(jobId);
        }
        return removed;
    }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        this.pollState.clear();
        this.wakePollWaiters();
        this.clearRenewTimer();
        this.clearStandbyTimer();
        this.runnerScope?.dispose();
        this.runnerScope = null;
        this.detachStorageListeners();
        this.releaseLeadership();
        this.listeners.clear();
    }
}
