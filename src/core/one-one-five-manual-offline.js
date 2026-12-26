// @ts-check

import { canonicalSubmissionResource, parseMagnetResource } from "./magnet-model.js";
import { extractLocal115Code } from "./one-one-five-organize-rules.js";

const BARE_HEX_HASH_PATTERN = /^[0-9a-fA-F]{40}$/;
const BARE_BASE32_HASH_PATTERN = /^[A-Za-z2-7]{32}$/;
const STRICT_ED2K_FILE_PATTERN = /^ed2k:\/\/\|file\|[^|]+\|[1-9]\d*\|[0-9a-f]{32}\|(?:[^|]*\|)*\/$/i;

/** @typedef {"magnet" | "ed2k" | ""} ManualOfflineProtocol */
/** @typedef {{ valid: boolean, raw: string, protocol: ManualOfflineProtocol, resource: string, canonicalKey: string, displayName: string, extractedCode: string, error: string }} ManualOfflineLineResult */
/** @typedef {ManualOfflineLineResult & { lineNumber: number, duplicate: boolean }} ManualOfflineBatchItem */
/** @typedef {{ items: ManualOfflineBatchItem[], validItems: ManualOfflineBatchItem[], invalidItems: ManualOfflineBatchItem[], validCount: number, invalidCount: number, duplicateCount: number, inferredCode: string }} ManualOfflineBatchResult */

/**
 * Remove URI hash tokens and 32/40-char hash segments before code extraction
 * so hash substrings like `ABC123...` are never mistaken for movie codes.
 * @param {string} text
 * @returns {string}
 */
function stripHashNoise(text) {
    return text
        .replace(/urn:btih:[a-z0-9]+/gi, " ")
        .replace(/(?<![a-z0-9])[a-f0-9]{40}(?![a-z0-9])/gi, " ")
        .replace(/(?<![a-z0-9])[a-f0-9]{32}(?![a-z0-9])/gi, " ")
        .replace(/(?<![a-z0-9])[a-z2-7]{32}(?![a-z0-9])/gi, " ")
        .replace(/\s+/g, " ")
        .trim();
}

/** @param {string} raw @param {string} error @returns {ManualOfflineLineResult} */
function invalidResult(raw, error) {
    return {
        valid: false,
        raw,
        protocol: "",
        resource: "",
        canonicalKey: "",
        displayName: "",
        extractedCode: "",
        error,
    };
}

/**
 * Normalize a single manual offline line (magnet URI, strict ed2k file URI, bare 40-hex or 32-base32 InfoHash)
 * by reusing `magnet-model.js` and `extractLocal115Code`.
 * @param {unknown} raw
 * @returns {ManualOfflineLineResult}
 */
export function normalizeManualOfflineLine(raw) {
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (!trimmed) return invalidResult("", "空链接");

    const isBareHash = BARE_HEX_HASH_PATTERN.test(trimmed) || BARE_BASE32_HASH_PATTERN.test(trimmed);
    const candidate = isBareHash ? `magnet:?xt=urn:btih:${trimmed}` : trimmed;

    if (/^ed2k:\/\//i.test(candidate)) {
        if (!STRICT_ED2K_FILE_PATTERN.test(candidate)) {
            return invalidResult(trimmed, "仅支持完整的 ed2k://|file|文件名|大小|哈希|/ 链接");
        }
        const parsed = parseMagnetResource(candidate);
        if (!parsed || parsed.protocol !== "ed2k" || !parsed.name) {
            return invalidResult(trimmed, "ed2k 链接缺少有效文件名、大小或哈希");
        }
        const extractedCode = extractLocal115Code(stripHashNoise(parsed.name));
        return {
            valid: true,
            raw: trimmed,
            protocol: "ed2k",
            resource: canonicalSubmissionResource(candidate),
            canonicalKey: parsed.key,
            displayName: parsed.name,
            extractedCode,
            error: "",
        };
    }

    if (/^magnet:/i.test(candidate)) {
        const parsed = parseMagnetResource(candidate);
        if (!parsed || parsed.protocol !== "magnet") {
            return invalidResult(trimmed, "magnet 链接缺少有效的 BTIH 哈希");
        }
        const displayName = isBareHash ? "" : parsed.name;
        const extractedCode = displayName ? extractLocal115Code(stripHashNoise(displayName)) : "";
        return {
            valid: true,
            raw: trimmed,
            protocol: "magnet",
            resource: canonicalSubmissionResource(candidate),
            canonicalKey: parsed.key,
            displayName,
            extractedCode,
            error: "",
        };
    }

    return invalidResult(trimmed, "不支持的链接格式，仅支持 magnet、ed2k 文件链接或裸 InfoHash");
}

/**
 * Parse a multi-line batch of manual offline links, skipping blank and `#` comment lines,
 * deduplicating valid entries by canonicalKey, and inferring a consistent code or applying `codeOverride`.
 * @param {unknown} text
 * @param {{ codeOverride?: string }} [options]
 * @returns {ManualOfflineBatchResult}
 */
export function parseManualOfflineBatch(text, options = {}) {
    const source = typeof text === "string" ? text : "";
    const lines = source.split(/\r?\n/);

    /** @type {ManualOfflineBatchItem[]} */
    const items = [];
    /** @type {ManualOfflineBatchItem[]} */
    const validItems = [];
    /** @type {ManualOfflineBatchItem[]} */
    const invalidItems = [];
    /** @type {Map<string, ManualOfflineBatchItem>} */
    const firstItemByKey = new Map();
    const extractedCodes = new Set();
    let duplicateCount = 0;

    for (let index = 0; index < lines.length; index++) {
        const trimmed = lines[index].trim();
        if (!trimmed || trimmed.startsWith("#")) continue;

        const normalized = normalizeManualOfflineLine(trimmed);
        if (!normalized.valid) {
            const invalidItem = { ...normalized, lineNumber: index + 1, duplicate: false };
            items.push(invalidItem);
            invalidItems.push(invalidItem);
            continue;
        }

        const existingItem = firstItemByKey.get(normalized.canonicalKey);
        const batchItem = { ...normalized, lineNumber: index + 1, duplicate: Boolean(existingItem) };
        items.push(batchItem);
        if (existingItem) {
            duplicateCount++;
            if (!existingItem.displayName && normalized.displayName) {
                existingItem.displayName = normalized.displayName;
            }
            if (!existingItem.extractedCode && normalized.extractedCode) {
                existingItem.extractedCode = normalized.extractedCode;
                extractedCodes.add(normalized.extractedCode);
            }
            continue;
        }

        firstItemByKey.set(normalized.canonicalKey, batchItem);
        validItems.push(batchItem);
        if (normalized.extractedCode) {
            extractedCodes.add(normalized.extractedCode);
        }
    }

    const codeOverride = typeof options.codeOverride === "string" ? options.codeOverride.trim() : "";
    const inferredCode = codeOverride || (extractedCodes.size === 1 ? [...extractedCodes][0] : "");

    return {
        items,
        validItems,
        invalidItems,
        validCount: validItems.length,
        invalidCount: invalidItems.length,
        duplicateCount,
        inferredCode,
    };
}
