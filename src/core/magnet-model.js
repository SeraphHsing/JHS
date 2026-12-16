// @ts-check

import { normalizeCarNum } from "./movie-identity.js";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const DASH_VARIANTS = /[‐‑‒–—―﹘﹣－]/g;
const NON_TLD_CORE = "ZH|CHS|CHT|JPN|ENG|SC|TC|UHD|FHD|HD|MP4|MKV|AVI|MOV|FLV|WMV|TS|M2TS|M4V|RMVB|WEBM|MPG|MPEG|SRT|ASS|SSA|VTT|SUB|JPG|JPEG|PNG|WEBP|NFO";
const DOMAIN_PATTERN = new RegExp(`(?:https?:\\/\\/|www\\.|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.(?!${NON_TLD_CORE}\\b)(?:com|net|org|cc|me|tv|xyz|top|vip|info|site|live|io|co|la|pw|ws|tw|hk|jp|kr|club|app|dev|fun|shop|online|cloud|store|space|today|media|video|asia|so|vc|bz|nu|de|ru|uk|ca|au|eu|cn))`, "i");
const PROMO_KEYWORD_PATTERN = /公众号|微信|wx|qq群|加群|电报|tg群|telegram|网址|官网|最新地址|备用地址|发布页|永久域名|防走丢|防屏蔽|推广|广告|宣传|福利|博彩|赌场|澳门|新葡京|联系客服|免费看|资源群|更多资源|每日更新|水印|论坛|社区|首发|(?:qq|微信|vx|tg|电报)\s*[:：]?\s*[a-z0-9_-]{4,}/i;
const UNCENSORED_STUDIOS = "CARIBBEANCOM|CARIB|1PONDO|1PON|10MUSUME|10MU|PACOPACOMAMA|PACO|HEYZO|MESUBUTA|TOKYOHOT|TOKYO-HOT";
const UNCENSORED_PREFIX_PATTERN = new RegExp(`^(?:${UNCENSORED_STUDIOS})[-_\\s]+(.+)$`);
const UNCENSORED_SUFFIX_PATTERN = new RegExp(`^(.+?)[-_\\s]+(?:${UNCENSORED_STUDIOS})$`);

/** @typedef {{ protocol: "magnet" | "ed2k", key: string, hash: string, name: string, sizeBytes: number | null }} ParsedMagnetResource */
/** @typedef {{ sourceKey: string, label: string, src: string, size: string, sizeBytes: number | null, date: string, files: string[], seeders: number | null }} AggregatedMagnetSource */

/** @param {string} base32 @returns {string | null} */
function decodeBase32ToHex(base32) {
    const upper = base32.toUpperCase();
    if (!/^[A-Z2-7]{32}$/.test(upper)) return null;
    let bits = 0;
    let buffer = 0;
    let hex = "";
    for (const ch of upper) {
        const idx = BASE32_ALPHABET.indexOf(ch);
        if (idx < 0) return null;
        buffer = (buffer << 5) | idx;
        bits += 5;
        if (bits >= 8) {
            bits -= 8;
            hex += ((buffer >>> bits) & 0xff).toString(16).padStart(2, "0");
            buffer &= (1 << bits) - 1;
        }
    }
    return hex.length === 40 ? hex : null;
}

/** @param {string} value @returns {string} */
function safeDecodeUriComponent(value) {
    try { return decodeURIComponent(value); } catch { return value; }
}

/** @param {unknown} value @returns {number | null} */
function parsePositiveInteger(value) {
    if (value === null || value === undefined || value === "") return null;
    const num = Number(value);
    return Number.isSafeInteger(num) && num >= 0 ? num : null;
}

/**
 * Parse a `magnet:` or `ed2k://` resource into a canonical dual-protocol descriptor.
 * @param {unknown} resource
 * @returns {ParsedMagnetResource | null}
 */
export function parseMagnetResource(resource) {
    const raw = typeof resource === "string" ? resource.trim() : "";
    if (!raw) return null;

    if (/^magnet:/i.test(raw)) {
        let btihToken = "";
        let name = "";
        let sizeBytes = /** @type {number | null} */ (null);
        try {
            const url = new URL(raw);
            btihToken = url.searchParams.getAll("xt")
                .map((value) => value.match(/^urn:btih:([a-z2-7]{32}|[a-f\d]{40})$/i)?.[1] || "")
                .find(Boolean) || "";
            name = (url.searchParams.get("dn") || "").trim();
            sizeBytes = parsePositiveInteger(url.searchParams.get("xl"));
        } catch {
            btihToken = raw.match(/(?:^|[?&])xt=urn:btih:([a-z2-7]{32}|[a-f\d]{40})(?=&|$)/i)?.[1] || "";
        }
        if (!btihToken) return null;
        const hash = btihToken.length === 40 ? btihToken.toLowerCase() : decodeBase32ToHex(btihToken);
        if (!hash) return null;
        return { protocol: "magnet", key: `btih:${hash}`, hash, name, sizeBytes };
    }

    if (/^ed2k:\/\//i.test(raw)) {
        const match = raw.match(/^ed2k:\/\/\|file\|([^|]*)\|(\d+)\|([a-f\d]{32})\|/i);
        if (!match) return null;
        const hash = match[3].toUpperCase();
        return {
            protocol: "ed2k",
            key: `ed2k:${hash}`,
            hash,
            name: safeDecodeUriComponent(match[1]).trim(),
            sizeBytes: parsePositiveInteger(match[2]),
        };
    }

    return null;
}

/**
 * Normalize a `magnet:` (`btih:<40hex>`) or `ed2k://` (`ed2k:<32HEX>`) link to a unique deduplication key.
 * @param {unknown} resource
 * @returns {string | null}
 */
export function normalizeMagnetKey(resource) {
    return parseMagnetResource(resource)?.key ?? null;
}

/**
 * Extract 40-char uppercase BTIH hex from a magnet URI (compatible with legacy callers).
 * @param {unknown} magnet
 * @returns {string | null}
 */
export function extractInfoHash(magnet) {
    const parsed = parseMagnetResource(magnet);
    return parsed?.protocol === "magnet" ? parsed.hash.toUpperCase() : null;
}

/**
 * Canonicalize a submission resource for offline receipts (`magnet:?xt=urn:btih:<40hex_lower>` or trimmed ed2k).
 * @param {unknown} resource
 * @returns {string}
 */
export function canonicalSubmissionResource(resource) {
    const value = String(resource ?? "").trim();
    if (!value) return "";
    const parsed = parseMagnetResource(value);
    return parsed?.protocol === "magnet" ? `magnet:?xt=urn:btih:${parsed.hash}` : value;
}

/**
 * Merge and deduplicate `tr=` trackers from secondary magnet URL into primary URL, preserving order and valid encoding.
 * @param {unknown} primaryUrl
 * @param {unknown} secondaryUrl
 * @returns {string}
 */
export function mergeMagnetTrackers(primaryUrl, secondaryUrl) {
    const primary = String(primaryUrl ?? "").trim();
    const secondary = String(secondaryUrl ?? "").trim();
    if (!primary) return secondary;
    if (!/^magnet:/i.test(primary)) return primary;

    const parsedPrimary = parseMagnetResource(primary);
    if (!parsedPrimary || parsedPrimary.protocol !== "magnet") return primary;

    try {
        const primaryUrlObj = new URL(primary);
        const parts = [`xt=urn:btih:${parsedPrimary.hash}`];
        for (const [key, val] of primaryUrlObj.searchParams.entries()) {
            if (key === "xt" || key === "tr") continue;
            parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(val)}`);
        }

        const seenTrackers = new Set();
        /** @param {URL} urlObj */
        const collectTrackers = (urlObj) => {
            for (const rawTracker of urlObj.searchParams.getAll("tr")) {
                const tracker = rawTracker.trim();
                const dedupeKey = tracker.toLowerCase();
                if (!tracker || seenTrackers.has(dedupeKey)) continue;
                seenTrackers.add(dedupeKey);
                parts.push(`tr=${encodeURIComponent(tracker)}`);
            }
        };

        collectTrackers(primaryUrlObj);
        if (secondary && /^magnet:/i.test(secondary)) {
            collectTrackers(new URL(secondary));
        }
        return `magnet:?${parts.join("&")}`;
    } catch {
        return primary;
    }
}

/**
 * Parse a human-readable size string (including comma separators and SI/IEC units) into bytes.
 * @param {unknown} size
 * @returns {number | null}
 */
export function parseMagnetSizeBytes(size) {
    if (typeof size === "number") return Number.isFinite(size) && size >= 0 ? Math.round(size) : null;
    const raw = String(size ?? "").trim().replace(/(\d),(?=\d{3}(?:\D|$))/g, "$1");
    if (!raw) return null;
    const match = raw.match(/^(\d+(?:\.\d+)?)\s*([KMGTPE]?)(I?B|BYTES?)(?=\s*(?:[,，]|$))/i);
    if (!match) return null;
    const num = Number(match[1]);
    if (!Number.isFinite(num) || num < 0) return null;
    const power = " KMGTPE".indexOf(match[2].toUpperCase());
    const base = /^I/i.test(match[3]) ? 1024 : 1000;
    return Math.round(num * base ** Math.max(0, power));
}

/**
 * Format bytes into a concise human-readable string when no explicit size label exists.
 * @param {number} bytes
 * @returns {string}
 */
function formatSizeBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return "";
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
    if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
    return `${Math.round(bytes)} B`;
}

/**
 * Parse `YYYY-MM-DD`, `YYYY/MM/DD`, ISO timestamps, or Unix second/millisecond timestamps into epoch ms.
 * @param {unknown} input
 * @returns {number}
 */
export function parseMagnetTimestamp(input) {
    if (input === null || input === undefined || typeof input === "boolean") return 0;
    if (input instanceof Date) return Number.isFinite(input.getTime()) ? input.getTime() : 0;

    if (typeof input === "number" || (typeof input === "string" && /^\s*\d+(?:\.\d+)?\s*$/.test(input))) {
        const num = Number(input);
        if (!Number.isFinite(num) || num <= 0) return 0;
        if (num >= 1e12) return Math.trunc(num);
        if (num >= 1e8) return Math.trunc(num * 1000);
        return 0;
    }

    const text = String(input).trim();
    if (!text) return 0;

    const dateMatch = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?$/);
    if (dateMatch) {
        const year = Number(dateMatch[1]), month = Number(dateMatch[2]), day = Number(dateMatch[3]);
        const hour = Number(dateMatch[4] || 0), minute = Number(dateMatch[5] || 0), second = Number(dateMatch[6] || 0);
        if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return 0;
        const probe = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
        if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return 0;
        return probe.getTime();
    }

    const isoDatePart = text.match(/^(\d{4})-(\d{2})-(\d{2})(?=T)/);
    if (isoDatePart) {
        const year = Number(isoDatePart[1]), month = Number(isoDatePart[2]), day = Number(isoDatePart[3]);
        const probe = new Date(Date.UTC(year, month - 1, day));
        if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return 0;
    }

    const parsed = Date.parse(text);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/** @param {unknown} raw @returns {string} */
function cleanSearchText(raw) {
    return String(raw ?? "")
        .normalize("NFKC")
        .replace(DASH_VARIANTS, "-")
        .replace(/[^\p{L}\p{N}_.\-\s]/gu, " ")
        .replace(/\s*-\s*/g, "-")
        .replace(/-+/g, "-")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/^-+|-+$/g, "");
}

/**
 * Extract pure numeric fallback keyword for FC2 queries, or `null` for non-FC2 codes.
 * @param {unknown} raw
 * @returns {string | null}
 */
export function getFc2FallbackKeyword(raw) {
    const cleaned = cleanSearchText(raw);
    const match = cleaned.match(/^FC2[\s_-]*(?:PPV[\s_-]*)?(\d{4,})$/i);
    return match ? match[1] : null;
}

/**
 * Normalize magnet search keyword: FC2 variants -> `FC2-PPV-<num>`; standard codes cleaned & uppercased.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeMagnetSearchKeyword(raw) {
    const cleaned = cleanSearchText(raw);
    if (!cleaned) return "";
    const fc2Num = getFc2FallbackKeyword(cleaned);
    if (fc2Num) return `FC2-PPV-${fc2Num}`;
    return /^[A-Za-z0-9_.\-\s]+$/.test(cleaned) ? cleaned.toUpperCase() : cleaned;
}

/**
 * Resolve primary search keyword and FC2 pure-number fallback together.
 * @param {unknown} raw
 * @returns {{ primary: string, fallback: string | null, isFc2: boolean }}
 */
export function resolveMagnetSearchQuery(raw) {
    const primary = normalizeMagnetSearchKeyword(raw);
    const fallback = getFc2FallbackKeyword(raw);
    return { primary, fallback, isFc2: fallback !== null };
}

/** @param {string} value */
function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Check whether a magnet title matches a target keyword with strict word boundaries:
 * ignores `-`/`_`/whitespace/`.` and leading-zero differences, forbids preceding letters,
 * and strictly forbids trailing digits (e.g. `ABC-12` never matches `ABC-123`).
 * @param {unknown} title
 * @param {unknown} keyword
 * @returns {boolean}
 */
export function magnetTitleMatchesKeyword(title, keyword) {
    const rawTitle = String(title ?? "").normalize("NFKC").replace(DASH_VARIANTS, "-").toUpperCase();
    const cleanKey = normalizeMagnetSearchKeyword(keyword).toUpperCase();
    if (!rawTitle || !cleanKey) return false;

    const fc2Num = getFc2FallbackKeyword(cleanKey);
    if (fc2Num) {
        const strippedNum = fc2Num.replace(/^0+(?=\d)/, "");
        const fc2Regex = new RegExp(`(?<![A-Z0-9])FC2[-_.\\s]*(?:PPV[-_.\\s]*)?0*${escapeRegex(strippedNum)}(?!\\d)`);
        return fc2Regex.test(rawTitle);
    }

    const tokens = cleanKey.match(/[A-Z]+|\d+|[^A-Z0-9\s_.-]+/g);
    if (!tokens?.length) return false;

    const parts = tokens.map((token) => {
        if (/^\d+$/.test(token)) {
            const core = token.replace(/^0+(?=\d)/, "");
            return /^0+$/.test(token) ? "0+" : `0*${escapeRegex(core)}`;
        }
        return escapeRegex(token);
    });

    const firstIsDigit = /^\d/.test(tokens[0]);
    const firstIsLetter = /^[A-Z]/.test(tokens[0]);
    const lastIsDigit = /\d$/.test(tokens[tokens.length - 1]);
    const lastIsLetter = /[A-Z]$/.test(tokens[tokens.length - 1]);

    const leftBoundary = firstIsDigit ? "(?<![A-Z0-9])" : firstIsLetter ? "(?<![A-Z])" : "";
    const rightBoundary = lastIsDigit ? "(?!\\d)" : lastIsLetter ? "(?![A-Z])" : "";

    const pattern = new RegExp(`${leftBoundary}${parts.join("[-_.\\s]*")}${rightBoundary}`);
    return pattern.test(rawTitle);
}

/**
 * Build ordered, deduplicated JavDB search aliases:
 * canonical code -> stripped MGS 3-digit prefix -> safe stripped uncensored studio -> FC2 `FC2-PPV-<num>` & `<num>`.
 * @param {unknown} carNum
 * @returns {string[]}
 */
export function buildJavdbSearchAliases(carNum) {
    const canonical = normalizeCarNum(String(carNum ?? "")) || normalizeMagnetSearchKeyword(carNum);
    if (!canonical) return [];

    /** @type {string[]} */
    const aliases = [];
    /** @param {string | null | undefined} value */
    const push = (value) => {
        const item = String(value ?? "").trim();
        if (item && !aliases.includes(item)) aliases.push(item);
    };

    push(canonical);

    const fc2Num = getFc2FallbackKeyword(canonical);
    if (fc2Num) {
        push(`FC2-PPV-${fc2Num}`);
        push(`FC2-${fc2Num}`);
        push(fc2Num);
        return aliases;
    }

    const mgs = canonical.match(/^\d{3}([A-Z]{2,10}-\d{2,6})$/);
    if (mgs) push(mgs[1]);

    const withoutReleaseTag = canonical.replace(/-(?:UC|C|U|4K|1080P|HD)$/i, "");
    if (withoutReleaseTag !== canonical) push(withoutReleaseTag);

    const hasSafeResidual = (/** @type {string} */ candidate) => /\d{6}[-_]\d{2,4}/.test(candidate) || candidate.replace(/\D/g, "").length >= 6;
    const prefixMatch = withoutReleaseTag.match(UNCENSORED_PREFIX_PATTERN);
    if (prefixMatch && hasSafeResidual(prefixMatch[1])) push(prefixMatch[1]);
    const suffixMatch = withoutReleaseTag.match(UNCENSORED_SUFFIX_PATTERN);
    if (suffixMatch && hasSafeResidual(suffixMatch[1])) push(suffixMatch[1]);

    return aliases;
}

/** @param {string} inner */
function isPromotionalSegment(inner) {
    const text = inner.trim();
    if (!text) return true;
    return PROMO_KEYWORD_PATTERN.test(text) || DOMAIN_PATTERN.test(text);
}

/**
 * Strip promotional bracket suffixes and ad watermarks while preserving real quality/subtitle tags.
 * @param {unknown} title
 * @returns {string}
 */
export function stripPromotionalSuffix(title) {
    const original = String(title ?? "").trim();
    if (!original) return "";

    let cleaned = original
        .replace(/(?:https?:\/\/|www\.)[^\s@]+\.[a-z]{2,12}@/gi, "")
        .replace(/^(?:[a-z0-9-]+\.)+[a-z]{2,12}@/i, "")
        .replace(/([\[【(（])\s*([^\]】)）]+?)\s*([\]】)）])/g, (full, _open, inner) => (isPromotionalSegment(inner) ? " " : full))
        .replace(/\s*[@\-–—|]+\s*(?:[^@\-–—|]*?(?:https?:\/\/|www\.|[a-z0-9-]+\.(?:com|net|org|cc|me|tv|xyz|top|vip|info|site|live|io|co|la)|公众号|加群|qq群|最新地址|官网|推广|广告|福利))[^]*$/i, "")
        .replace(/\s{2,}/g, " ")
        .trim();

    return cleaned || original;
}

/** @param {unknown} value @returns {number | null} */
function parseOptionalCount(value) {
    if (value === null || value === undefined || typeof value === "boolean") return null;
    if (typeof value === "string" && value.trim() === "") return null;
    const num = Number(value);
    return Number.isSafeInteger(num) && num >= 0 ? num : null;
}

/** @param {unknown} rawFiles @returns {string[]} */
function normalizeFilesList(rawFiles) {
    if (!Array.isArray(rawFiles)) return [];
    return rawFiles.map((item) => String(item ?? "").trim()).filter(Boolean);
}

/** @param {unknown} rawTags @returns {string[]} */
function normalizeTagsList(rawTags) {
    if (!Array.isArray(rawTags)) return [];
    return [...new Set(rawTags.map((item) => String(item ?? "").trim()).filter(Boolean))];
}

/** @param {string} title @returns {number} */
function meaningfulTitleLength(title) {
    return stripPromotionalSuffix(title).replace(/\s+/g, " ").trim().length;
}

/**
 * Merge and deduplicate magnet/ed2k entries from multiple sources without dropping flags,
 * null seeders, trackers, or per-source provenance.
 * @param {readonly Record<string, any>[]} entries
 * @returns {Record<string, any>[]}
 */
export function mergeAggregatedMagnets(entries) {
    if (!Array.isArray(entries)) return [];
    /** @type {Map<string, Record<string, any>>} */
    const grouped = new Map();

    for (const entry of entries) {
        if (!entry || typeof entry !== "object") continue;
        const rawResource = String(
            entry.magnet || entry.resource || (entry.hash ? `magnet:?xt=urn:btih:${entry.hash}` : ""),
        ).trim();
        if (!rawResource) continue;

        const parsed = parseMagnetResource(rawResource);
        const sourceKey = String(entry.sourceKey || entry.source || entry.providerId || "unknown").trim() || "unknown";
        const label = String(entry.sourceLabel || entry.label || entry.sourceName || sourceKey).trim() || sourceKey;
        const src = String(entry.src || entry.sourceUrl || entry.pageUrl || "").trim();
        const key = parsed?.key ?? `raw:${sourceKey}:${rawResource}`;

        const rawTitle = String(entry.title || parsed?.name || "").trim();
        const explicitBytes = parseMagnetSizeBytes(entry.sizeBytes);
        const stringBytes = parseMagnetSizeBytes(entry.size);
        const mbBytes = typeof entry.sizeMb === "number" && Number.isFinite(entry.sizeMb) && entry.sizeMb > 0
            ? Math.round(entry.sizeMb * 1024 * 1024)
            : null;
        const sizeBytes = explicitBytes ?? stringBytes ?? mbBytes ?? parsed?.sizeBytes ?? null;
        const sizeLabel = String(entry.size || "").trim() || (sizeBytes !== null ? formatSizeBytes(sizeBytes) : "");
        const date = String(entry.date || entry.createdAt || "").trim();
        const files = normalizeFilesList(entry.files);
        const fileCount = parseOptionalCount(entry.fileCount) ?? (files.length ? files.length : null);
        const seeders = parseOptionalCount(entry.seeders);
        const leechers = parseOptionalCount(entry.leechers);
        const hasSubtitle = Boolean(entry.hasSubtitleTag || entry.hasSubtitle);
        const hasHd = Boolean(entry.hasHdTag || entry.hasHd);
        const tags = normalizeTagsList(entry.tags);

        /** @type {AggregatedMagnetSource} */
        const sourceRecord = { sourceKey, label, src, size: sizeLabel, sizeBytes, date, files, seeders };

        const existing = grouped.get(key);
        if (!existing) {
            const canonicalMagnet = parsed?.protocol === "magnet"
                ? mergeMagnetTrackers(rawResource, "")
                : rawResource;
            grouped.set(key, {
                ...entry,
                key,
                protocol: parsed?.protocol ?? (rawResource.startsWith("ed2k://") ? "ed2k" : "unknown"),
                infoHash: parsed?.hash ?? null,
                magnet: canonicalMagnet,
                resource: canonicalMagnet,
                title: rawTitle,
                size: sizeLabel,
                sizeBytes,
                date,
                files,
                fileCount,
                ...(files.length || (fileCount && fileCount > 0) ? { fileCountSource: label } : {}),
                seeders,
                leechers,
                hasSubtitleTag: hasSubtitle,
                hasSubtitle,
                hasHdTag: hasHd,
                hasHd,
                tags,
                source: sourceKey,
                sources: [sourceRecord],
                sourceKeys: [sourceKey],
                sourceCount: 1,
            });
            continue;
        }

        if (rawTitle && meaningfulTitleLength(rawTitle) > meaningfulTitleLength(existing.title)) {
            existing.title = rawTitle;
        } else if (!existing.title && rawTitle) {
            existing.title = rawTitle;
        }

        if (sizeBytes !== null && (existing.sizeBytes === null || sizeBytes > existing.sizeBytes)) {
            existing.sizeBytes = sizeBytes;
            if (sizeLabel) existing.size = sizeLabel;
        } else if (!existing.size && sizeLabel) {
            existing.size = sizeLabel;
        }

        if (seeders !== null) {
            existing.seeders = existing.seeders === null ? seeders : Math.max(existing.seeders, seeders);
        }
        if (leechers !== null) {
            existing.leechers = existing.leechers === null ? leechers : Math.max(existing.leechers, leechers);
        }

        if (!existing.date && date) existing.date = date;

        if (!existing.files.length && files.length) {
            existing.files = files;
            existing.fileCount = files.length;
            existing.fileCountSource = label;
        } else if (!existing.fileCount && fileCount && fileCount > 0) {
            existing.fileCount = fileCount;
            existing.fileCountSource = label;
        }

        const mergedSub = Boolean(existing.hasSubtitleTag || hasSubtitle);
        const mergedHd = Boolean(existing.hasHdTag || hasHd);
        existing.hasSubtitleTag = mergedSub;
        existing.hasSubtitle = mergedSub;
        existing.hasHdTag = mergedHd;
        existing.hasHd = mergedHd;

        if (tags.length) {
            existing.tags = [...new Set([...existing.tags, ...tags])];
        }

        if (existing.protocol === "magnet" && parsed?.protocol === "magnet") {
            const mergedUrl = mergeMagnetTrackers(existing.magnet, rawResource);
            existing.magnet = mergedUrl;
            existing.resource = mergedUrl;
        }

        const existingSourceIdx = existing.sources.findIndex((/** @type {AggregatedMagnetSource} */ s) => s.sourceKey === sourceKey);
        if (existingSourceIdx < 0) {
            existing.sources.push(sourceRecord);
            existing.sourceKeys.push(sourceKey);
            existing.sourceCount = existing.sourceKeys.length;
        } else {
            const prev = existing.sources[existingSourceIdx];
            existing.sources[existingSourceIdx] = {
                sourceKey,
                label: prev.label || label,
                src: prev.src || src,
                size: prev.size || sizeLabel,
                sizeBytes: prev.sizeBytes ?? sizeBytes,
                date: prev.date || date,
                files: prev.files.length ? prev.files : files,
                seeders: prev.seeders ?? seeders,
            };
        }
    }

    return [...grouped.values()];
}
