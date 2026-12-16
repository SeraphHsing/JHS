// @ts-check

import { parseMagnetResource, parseMagnetTimestamp, stripPromotionalSuffix } from "./magnet-model.js";

const SUBTITLE_SIGNAL_PATTERN = /(?:[-_](?:uc|c)(?![a-z0-9])|\[(?:c|uc|ch|chs|cht)\]|(?<![a-z0-9])(?:chs|cht|chinese)(?![a-z0-9])|中字|字幕)/i;
const HD_MARKER_PATTERN = /(?:^|[-_.\s\[【(])(?:hd|fhd|uhd)(?=$|[-_.\s\]】)])/i;

/** @param {unknown} value @returns {number | null} */
function parseSeederCount(value) {
    if (value === null || value === undefined || typeof value === "boolean") return null;
    if (typeof value === "string" && value.trim() === "") return null;
    const count = Number(value);
    return Number.isFinite(count) && count >= 0 ? count : null;
}

/** @param {unknown} value @returns {number} */
function daysSince(value) {
    const timestamp = parseMagnetTimestamp(value);
    if (!timestamp) return 999;
    return Math.max(0, Math.floor((Date.now() - timestamp) / 86_400_000));
}

/** @param {unknown} title @param {unknown} [resolution] @returns {string} */
function cleanSignalText(title, resolution = "") {
    return `${stripPromotionalSuffix(title)} ${String(resolution || "")}`.trim().toLowerCase();
}

/** @param {Record<string, any>} [record] @returns {number} */
function resolveSourceCount(record = {}) {
    if (typeof record.sourceCount === "number" && Number.isFinite(record.sourceCount) && record.sourceCount >= 0) {
        return record.sourceCount;
    }
    if (Array.isArray(record.sourceKeys) && record.sourceKeys.length) {
        return new Set(record.sourceKeys.map((item) => String(item || "").trim()).filter(Boolean)).size;
    }
    if (Array.isArray(record.sources) && record.sources.length) {
        return new Set(
            record.sources.map((item) => (typeof item === "string" ? item : item?.sourceKey || item?.source || item?.label)).filter(Boolean),
        ).size;
    }
    return record.source || record.sourceKey ? 1 : 0;
}

/**
 * Score a magnet/ed2k entry on a calibrated 0–100 scale (`35 + 25 + 20 + 15 + 5 = 100`).
 * @param {Record<string, any>} magnet
 */
export function calcMagnetScore(magnet = {}) {
    const seedersCount = parseSeederCount(magnet.seeders);
    const seedersScore = seedersCount === null ? 15
        : seedersCount >= 50 ? 35
            : seedersCount >= 10 ? 25
                : seedersCount >= 1 ? 15
                    : 3;

    const cleanText = cleanSignalText(magnet.title, magnet.resolution);
    const hasHd = Boolean(magnet.hasHd || magnet.hasHdTag);
    const hasSubtitle = Boolean(magnet.hasSubtitle || magnet.hasSubtitleTag);

    const is4k = /(?:4k|2160p)/.test(cleanText);
    const is1080p = /(?:1080p|\bfhd\b|1920[x×*]1080)/.test(cleanText);
    const is720p = /720p/.test(cleanText);
    const resolutionScore = is4k ? 25 : (is1080p || hasHd) ? 20 : is720p ? 15 : 5;

    const subtitleScore = hasSubtitle || SUBTITLE_SIGNAL_PATTERN.test(cleanText) ? 20 : 0;
    const days = daysSince(magnet.date ?? magnet.createdAt);
    const freshnessScore = days <= 7 ? 15 : days <= 30 ? 12 : days <= 90 ? 8 : 3;
    const completenessScore = /sample|预告|trailer/i.test(cleanText) ? -15 : 5;

    const total = Math.max(0, Math.min(100, seedersScore + resolutionScore + subtitleScore + freshnessScore + completenessScore));
    return { total, seeders: seedersScore, resolution: resolutionScore, subtitle: subtitleScore, freshness: freshnessScore, completeness: completenessScore };
}

/**
 * Extract quality, protocol, file, and multi-source signals from a title string or magnet record.
 * Preserves the legacy `(title, hasSubtitleTag)` signature alongside `(record)` / `(title, options)`.
 * @param {unknown} input
 * @param {boolean | Record<string, any>} [optionsOrHasSubtitle]
 */
export function getMagnetQualitySignals(input, optionsOrHasSubtitle = false) {
    const isRecord = Boolean(input && typeof input === "object" && !Array.isArray(input));
    const record = /** @type {Record<string, any>} */ (
        isRecord ? input : (optionsOrHasSubtitle && typeof optionsOrHasSubtitle === "object" ? { title: input, ...optionsOrHasSubtitle } : { title: input })
    );
    const hasSubtitleFlag = typeof optionsOrHasSubtitle === "boolean"
        ? optionsOrHasSubtitle
        : Boolean(record.hasSubtitleTag || record.hasSubtitle);
    const hasHdFlag = Boolean(record.hasHdTag || record.hasHd);
    const value = cleanSignalText(record.title, record.resolution);

    let resolution = /(?:4k|2160p|1080p|720p)/.exec(value)?.[0] || "";
    const is1080p = resolution === "1080p" || /\bfhd\b|1920[x×*]1080/.test(value);
    if (!resolution && is1080p) resolution = "1080p";
    const is4k = resolution === "4k" || resolution === "2160p";
    const hd = hasHdFlag || is4k || is1080p || resolution === "720p" || HD_MARKER_PATTERN.test(value);
    const subtitle = hasSubtitleFlag || Boolean(record.hasSubtitleTag || record.hasSubtitle) || SUBTITLE_SIGNAL_PATTERN.test(value);

    const parsedResource = parseMagnetResource(record.magnet || record.resource || "");
    const rawProtocol = String(record.protocol || parsedResource?.protocol || "").toLowerCase();
    const protocol = rawProtocol === "ed2k" || rawProtocol === "magnet" ? rawProtocol : "";
    const ed2k = protocol === "ed2k";
    const fileCount = Number(record.fileCount);
    const hasFiles = (Array.isArray(record.files) && record.files.length > 0) || (Number.isFinite(fileCount) && fileCount > 0);
    const sourceCount = resolveSourceCount(record);

    return {
        resolution,
        is1080p,
        hd,
        subtitle,
        protocol,
        ed2k,
        hasFiles,
        sourceCount,
        recognized: Boolean(resolution) || subtitle || hd,
        highQuality: is4k || subtitle,
    };
}

/**
 * Assess overall quality signals, calibrated score, and grade for a magnet/ed2k candidate.
 * @param {Record<string, any>} [magnet]
 */
export function assessMagnetQuality(magnet = {}) {
    const signals = getMagnetQualitySignals(magnet);
    const hasHd = Boolean(magnet.hasHdTag || magnet.hasHd);
    const highQuality = hasHd || signals.highQuality;
    const score = calcMagnetScore({
        ...magnet,
        resolution: hasHd && !signals.resolution ? "1080p" : (magnet.resolution || signals.resolution),
        hasHd,
        hasSubtitle: signals.subtitle,
    });
    return { ...signals, highQuality, score, grade: magnetGrade(score.total) };
}

/** @param {number} score */
export function magnetGrade(score) { return score >= 70 ? "高" : score >= 40 ? "中" : "低"; }
