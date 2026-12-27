// @ts-check

import { parseBooleanSetting as parseBooleanSettingValue } from "../core/feature-helpers.js";
import { normalizeSubtitleLangSuffix, SUBTITLE_LANG_SUFFIXES } from "../core/subtitle-asset.js";
import {
    BUILT_IN_EXTERNAL_MAGNET_SOURCES,
    DEFAULT_BUILT_IN_MAGNET_BASE_URLS,
    MAGNET_SOURCE_IDS,
    getDefaultBuiltInSourceBaseUrl,
    mergeBuiltInSourceConfigs,
    validateCustomMagnetSource,
    validateHttpsBaseUrl,
    validatePublicHttpsBaseUrl,
} from "./magnet-source-registry.js";

export const ONE115_PLAYER_MODES = Object.freeze(["official", "115master", "potplayer"]);
export const ONE115_SEARCH_SCOPE_MODES = Object.freeze(["list-video-detail-all", "all"]);
export const ONE115_SUBTITLE_DIR_MAX_LENGTH = 240;
export const ONE115_OFFLINE_DIR_TEMPLATE_DEFAULT = "云下载/${actor}";
export const ONE115_OFFLINE_FOLDER_TEMPLATE_DEFAULT = "${code}${suffix}";
export const ONE115_OFFLINE_MIN_SIZE_DEFAULT = 150;
export const ONE115_OFFLINE_MIN_SIZE_MAX = 100000;
export const ONE115_SCRAPE_EXTRAFANART_DEFAULT = 6;
export const ONE115_SCRAPE_EXTRAFANART_MIN = 1;
export const ONE115_SCRAPE_EXTRAFANART_MAX = 15;
export const ONE115_ACTOR_MAX_RESULTS_DEFAULT = 6;
export const ONE115_ACTOR_MAX_RESULTS_MIN = 1;
export const ONE115_ACTOR_MAX_RESULTS_MAX = 20;
export const ONE115_ACTOR_ALIASES_MAX_LENGTH = 16000;
export const ONE115_ACTOR_ORDER_ITEMS = Object.freeze(["actor", "manual", "custom"]);
export const ONE115_ACTOR_ORDER_DEFAULT = "actor,manual,custom";
export const ONE115_WEB_INFO_MODES = Object.freeze(["off", "compact", "standard", "full"]);
export const ONE115_WEB_INFO_TARGETS = Object.freeze(["all", "video", "folder"]);
export const ONE115_WEB_COVER_WIDTH_DEFAULT = 180;
export const ONE115_WEB_COVER_WIDTH_MIN = 100;
export const ONE115_WEB_COVER_WIDTH_MAX = 400;
export const ONE115_WEB_STILLS_WIDTH_DEFAULT = 160;
export const ONE115_WEB_STILLS_WIDTH_MIN = 80;
export const ONE115_WEB_STILLS_WIDTH_MAX = 360;
const ONE115_WEB_BOOL_KEYS = Object.freeze([
    "enable115WebActressAvatar",
    "enable115WebCoverHover",
    "enable115WebContextMenu",
    "enable115WebMenuMove",
    "enable115WebMenuOrganize",
    "enable115WebMenuSmartActor",
    "enable115WebMenuRename",
    "enable115WebMenuSubtitle",
    "enable115WebMenuCover",
    "enable115WebMenuJump",
    "enable115WebMenuActions",
    "enable115WebMoveTouchFolder",
]);
const ONE115_WEB_ALL_KEYS = Object.freeze([
    "oneOneFiveWebInfoMode",
    "oneOneFiveWebInfoTarget",
    "oneOneFiveWebCoverWidth",
    "oneOneFiveWebStillsWidth",
    ...ONE115_WEB_BOOL_KEYS,
]);
const INVALID_115_DIR_CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const INVALID_115_ALIASES_CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const INVALID_115_DIR_NAME_CHARS = /[\\:*?"<>|]/;

export const BUILT_IN_NATIVE_MAGNET_SOURCES = Object.freeze([
    { id: "native-javdb", name: "JavDB 本站", type: "本站资源", domain: "javdb.com", priority: 10, enabled: true, testMode: "host-page" },
    { id: "native-javbus", name: "JavBus 本站", type: "本站资源", domain: "javbus.com", priority: 11, enabled: true, testMode: "host-page" }
]);
export const BUILT_IN_MAGNET_SOURCES = BUILT_IN_NATIVE_MAGNET_SOURCES;
export { BUILT_IN_EXTERNAL_MAGNET_SOURCES, DEFAULT_BUILT_IN_MAGNET_BASE_URLS };

/** @typedef {Record<string, any>} ResourceRecord */

export function validateRule(/** @type {ResourceRecord} */ rule) {
    if (!rule.name?.trim() || !rule.pattern?.trim()) throw new TypeError("规则名称和匹配内容不能为空");
    if ("regex" === rule.type) try { new RegExp(rule.pattern); } catch { throw new TypeError("正则表达式无效"); }
    return { ...rule, name: rule.name.trim(), pattern: rule.pattern.trim() };
}

export function buildCustomMagnetSource(/** @type {ResourceRecord} */ form, /** @type {ResourceRecord | null} */ existing = null) {
    const parserType = form.parserType || "magnet-links";
    const config = { id: existing?.id || `source-${Date.now()}`, name: String(form.name || "").trim(), enabled: Boolean(form.enabled), priority: Number(form.priority) || 100, searchUrlTemplate: String(form.searchUrlTemplate || "").trim(), targetUrlTemplate: String(form.targetUrlTemplate || form.searchUrlTemplate || "").trim(), parserType };
    if (!config.name) throw new TypeError("来源名称不能为空");
    if ("torrent-table" === parserType) Object.assign(config, { rowSelector: form.rowSelector, titleSelector: form.titleSelector, magnetSelector: form.magnetSelector, sizeSelector: form.sizeSelector, dateSelector: form.dateSelector, seedersSelector: form.seedersSelector, leechersSelector: form.leechersSelector });
    if ("json" === parserType) Object.assign(config, { resultsPath: form.resultsPath, titlePath: form.titlePath, magnetPath: form.magnetPath, hashPath: form.hashPath, sizePath: form.sizePath, datePath: form.datePath, seedersPath: form.seedersPath });
    return validateCustomMagnetSource(config);
}

/** @param {unknown} value @param {boolean} [fallback] */
export function parseBooleanSetting(value, fallback = false) { return parseBooleanSettingValue(value, fallback); }

/** Parse finite numeric setting with optional bounds. */
/** @param {unknown} value @param {number} fallback @param {{min?: number, max?: number}} [bounds] */
export function parseFiniteNumberSetting(value, fallback, bounds = {}) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    const rounded = Math.round(parsed);
    if (bounds.min != null && rounded < bounds.min) return bounds.min;
    if (bounds.max != null && rounded > bounds.max) return bounds.max;
    return rounded;
}

/** Validate and normalize a 115 directory or folder name template.
 * @param {unknown} value
 * @param {string} label
 * @param {{ allowSlash?: boolean, defaultValue?: string }} [options]
 */
function normalizeOneOneFivePathValue(value, label, { allowSlash = true, defaultValue = "" } = {}) {
    if (value == null) return defaultValue;
    if (typeof value !== "string") throw new TypeError(`${label}必须是文本`);
    const trimmed = value.trim();
    if (!trimmed) return "";
    if (INVALID_115_DIR_CONTROL_CHARS.test(trimmed)) throw new TypeError(`${label}不能包含控制字符`);
    if (trimmed.length > ONE115_SUBTITLE_DIR_MAX_LENGTH) throw new TypeError(`${label}长度不能超过 ${ONE115_SUBTITLE_DIR_MAX_LENGTH} 个字符`);
    if (trimmed.includes("..") || INVALID_115_DIR_NAME_CHARS.test(trimmed)) throw new TypeError(`${label}包含非法路径字符`);
    if (!allowSlash && trimmed.includes("/")) throw new TypeError(`${label}不能包含 /`);
    const segments = trimmed.split("/").map(segment => segment.trim()).filter(Boolean);
    if (!segments.length || segments.some(segment => segment === "." || segment === "..")) throw new TypeError(`${label}路径无效`);
    return trimmed;
}

/** Normalize and validate the optional 115 subtitle fallback directory path.
 * @param {unknown} value
 */
export function normalizeOneOneFiveSubtitleDefaultDir(value) {
    return normalizeOneOneFivePathValue(value, "115 字幕默认目录", { allowSlash: true, defaultValue: "" });
}

/** Normalize and validate the 115 offline target directory template.
 * @param {unknown} value
 */
export function normalizeOneOneFiveOfflineDirTemplate(value) {
    return normalizeOneOneFivePathValue(value, "115 离线目录模板", {
        allowSlash: true,
        defaultValue: ONE115_OFFLINE_DIR_TEMPLATE_DEFAULT,
    });
}

/** Normalize and validate the 115 offline outer folder name template.
 * @param {unknown} value
 */
export function normalizeOneOneFiveOfflineFolderTemplate(value) {
    return normalizeOneOneFivePathValue(value, "115 外层文件夹模板", {
        allowSlash: false,
        defaultValue: ONE115_OFFLINE_FOLDER_TEMPLATE_DEFAULT,
    });
}

/** Normalize the minimum retained video size (MB) for 115 offline cleanup.
 * @param {unknown} value
 */
export function normalizeOneOneFiveOfflineMinSizeMb(value) {
    if (value == null || typeof value === "boolean" || (typeof value === "string" && value.trim() === "")) {
        return ONE115_OFFLINE_MIN_SIZE_DEFAULT;
    }
    return parseFiniteNumberSetting(value, ONE115_OFFLINE_MIN_SIZE_DEFAULT, {
        min: 0,
        max: ONE115_OFFLINE_MIN_SIZE_MAX,
    });
}

/** Normalize the extrafanart download limit (1..15) for 115 offline scraping.
 * @param {unknown} value
 */
export function normalizeOneOneFiveScrapeExtrafanartLimit(value) {
    if (value == null || typeof value === "boolean" || (typeof value === "string" && value.trim() === "")) {
        return ONE115_SCRAPE_EXTRAFANART_DEFAULT;
    }
    return parseFiniteNumberSetting(value, ONE115_SCRAPE_EXTRAFANART_DEFAULT, {
        min: ONE115_SCRAPE_EXTRAFANART_MIN,
        max: ONE115_SCRAPE_EXTRAFANART_MAX,
    });
}

/** Normalize and validate the optional 115 actor folder root path.
 * @param {unknown} value
 */
export function normalizeOneOneFiveActorFolderRoot(value) {
    return normalizeOneOneFivePathValue(value, "115 演员目录根路径", { allowSlash: true, defaultValue: "" });
}

/** Normalize and validate the optional 115 actor custom directory path.
 * @param {unknown} value
 */
export function normalizeOneOneFiveActorCustomDir(value) {
    return normalizeOneOneFivePathValue(value, "115 演员自定义目录", { allowSlash: true, defaultValue: "" });
}

/** Normalize the maximum actor folder candidates (1..20).
 * @param {unknown} value
 */
export function normalizeOneOneFiveActorMaxResults(value) {
    if (value == null || typeof value === "boolean" || (typeof value === "string" && value.trim() === "")) {
        return ONE115_ACTOR_MAX_RESULTS_DEFAULT;
    }
    return parseFiniteNumberSetting(value, ONE115_ACTOR_MAX_RESULTS_DEFAULT, {
        min: ONE115_ACTOR_MAX_RESULTS_MIN,
        max: ONE115_ACTOR_MAX_RESULTS_MAX,
    });
}

/** Normalize and validate multiline custom actor aliases (allows CRLF/LF/tab, forbids other control chars).
 * @param {unknown} value
 */
export function normalizeOneOneFiveActorAliases(value) {
    if (value == null) return "";
    if (typeof value !== "string") throw new TypeError("115 演员自定义别名必须是文本");
    if (INVALID_115_ALIASES_CONTROL_CHARS.test(value)) throw new TypeError("115 演员自定义别名不能包含控制字符");
    if (value.length > ONE115_ACTOR_ALIASES_MAX_LENGTH) throw new TypeError(`115 演员自定义别名长度不能超过 ${ONE115_ACTOR_ALIASES_MAX_LENGTH} 个字符`);
    return value;
}

/** Normalize and strictly validate the actor folder priority order permutation.
 * @param {unknown} value
 */
export function normalizeOneOneFiveActorOrder(value) {
    if (value == null) return ONE115_ACTOR_ORDER_DEFAULT;
    if (typeof value !== "string") throw new TypeError("115 演员匹配优先级必须是文本");
    const parts = value.split(",").map((part) => part.trim());
    if (parts.length !== ONE115_ACTOR_ORDER_ITEMS.length || new Set(parts).size !== ONE115_ACTOR_ORDER_ITEMS.length || parts.some((part) => !ONE115_ACTOR_ORDER_ITEMS.includes(part))) {
        throw new TypeError("115 演员匹配优先级必须完整包含 actor、manual、custom 且不可重复");
    }
    return parts.join(",");
}

/** Normalize one canonical cloud setting before it reaches storage. */
/** @param {string} key @param {unknown} value */
export function normalizeCloudSetting(key, value) {
    if (["enable123Offline", "enable115Offline", "enable115Match", "enable115LoginRedirect", "enable115OfflineOrganize", "enable115OfflineAutoOrganize", "enable115OfflineFlatten", "enable115OfflineScrape", "enable115ScrapeExtrafanart", "enable115ActorFolderMatch", "enable115ActorAutoSelect", "enable115ActorMergeFolder", ...ONE115_WEB_BOOL_KEYS].includes(key)) return parseBooleanSetting(value, false);
    if (key === "enable115ScrapeThumb" || key === "enable115ActorParseInfo") return parseBooleanSetting(value, true);
    if (key === "oneOneFiveWebInfoMode") return ONE115_WEB_INFO_MODES.includes(String(value)) ? String(value) : "off";
    if (key === "oneOneFiveWebInfoTarget") return ONE115_WEB_INFO_TARGETS.includes(String(value)) ? String(value) : "all";
    if (key === "oneOneFiveWebCoverWidth") {
        if (value == null || typeof value === "boolean" || (typeof value === "string" && value.trim() === "")) return ONE115_WEB_COVER_WIDTH_DEFAULT;
        return parseFiniteNumberSetting(value, ONE115_WEB_COVER_WIDTH_DEFAULT, { min: ONE115_WEB_COVER_WIDTH_MIN, max: ONE115_WEB_COVER_WIDTH_MAX });
    }
    if (key === "oneOneFiveWebStillsWidth") {
        if (value == null || typeof value === "boolean" || (typeof value === "string" && value.trim() === "")) return ONE115_WEB_STILLS_WIDTH_DEFAULT;
        return parseFiniteNumberSetting(value, ONE115_WEB_STILLS_WIDTH_DEFAULT, { min: ONE115_WEB_STILLS_WIDTH_MIN, max: ONE115_WEB_STILLS_WIDTH_MAX });
    }
    if (key === "offlineProviderMode") return ["ask", "123", "115"].includes(String(value)) ? String(value) : "ask";
    if (key === "oneOneFiveConcurrency") return parseFiniteNumberSetting(value, 6, { min: 1, max: 10 });
    if (key === "oneOneFiveCacheMinutes") return parseFiniteNumberSetting(value, 60, { min: 1, max: 1440 });
    if (key === "oneOneFiveOfflineFolderId") {
        const folderId = typeof value === "string" ? value.trim() : "";
        if (!/^\d*$/.test(folderId)) throw new TypeError("115 离线目录 ID 只能包含数字");
        return folderId;
    }
    if (key === "oneOneFiveRenameTemplate") return typeof value === "string" ? value.trim() : "";
    if (key === "oneOneFiveSearchScope") return ONE115_SEARCH_SCOPE_MODES.includes(String(value)) ? String(value) : "list-video-detail-all";
    if (key === "oneOneFivePlayerMode") return ONE115_PLAYER_MODES.includes(String(value)) ? String(value) : "official";
    if (key === "oneOneFiveSubtitleDefaultDir") return normalizeOneOneFiveSubtitleDefaultDir(value);
    if (key === "oneOneFiveSubtitleLangSuffix") return normalizeSubtitleLangSuffix(value);
    if (key === "oneOneFiveOfflineDirTemplate") return normalizeOneOneFiveOfflineDirTemplate(value);
    if (key === "oneOneFiveOfflineFolderTemplate") return normalizeOneOneFiveOfflineFolderTemplate(value);
    if (key === "oneOneFiveOfflineMinSizeMb") return normalizeOneOneFiveOfflineMinSizeMb(value);
    if (key === "oneOneFiveScrapeExtrafanartLimit") return normalizeOneOneFiveScrapeExtrafanartLimit(value);
    if (key === "oneOneFiveActorFolderRoot") return normalizeOneOneFiveActorFolderRoot(value);
    if (key === "oneOneFiveActorCustomDir") return normalizeOneOneFiveActorCustomDir(value);
    if (key === "oneOneFiveActorMaxResults") return normalizeOneOneFiveActorMaxResults(value);
    if (key === "oneOneFiveActorAliases") return normalizeOneOneFiveActorAliases(value);
    if (key === "oneOneFiveActorOrder") return normalizeOneOneFiveActorOrder(value);
    throw new TypeError(`未知云盘设置: ${key}`);
}

export { SUBTITLE_LANG_SUFFIXES };

export class ResourceSettingsService {
    /** @param {Pick<import("./settings-service.js").SettingsService, "snapshot" | "set" | "update" | "patch">} settings */
    constructor(settings) { this.settings = settings; }

    getArray(/** @type {string} */ key) { return readResourceArray(this.settings.snapshot()[key]); }

    async saveArray(/** @type {string} */ key, /** @type {any[]} */ value) {
        if (!Array.isArray(value)) throw new TypeError("配置必须是数组");
        await this.settings.set(key, JSON.stringify(value));
        return value;
    }

    async updateArray(/** @type {string} */ key, /** @type {(list: any[]) => any[]} */ updater) {
        /** @type {any[] | undefined} */ let result;
        await this.settings.update(draft => {
            result = updater(readResourceArray(draft[key]));
            if (!Array.isArray(result)) throw new TypeError("配置必须是数组");
            draft[key] = JSON.stringify(result);
        });
        return result;
    }
    getMagnetSources() { return this.getArray("customMagnetSources"); }
    saveMagnetSources(/** @type {ResourceRecord[]} */ value) { value.forEach(validateCustomMagnetSource); return this.saveArray("customMagnetSources", value); }
    getMagnetTagRules() { return this.getArray("magnetTagRules"); }
    saveMagnetTagRules(/** @type {ResourceRecord[]} */ value) { value.forEach(validateRule); return this.saveArray("magnetTagRules", value); }
    getMagnetFilterRules() { return this.getArray("magnetFilterRules"); }
    saveMagnetFilterRules(/** @type {ResourceRecord[]} */ value) { value.forEach(validateRule); return this.saveArray("magnetFilterRules", value); }
    /** @param {{ includeDefaults?: boolean }} [options] */
    getBuiltInSources(options = {}) {
        const stored = this.getArray("magnetBuiltInSources");
        if (!stored.length) return options.includeDefaults ? mergeBuiltInSourceConfigs([]) : [];
        return mergeBuiltInSourceConfigs(stored);
    }
    /** @param {{ includeNative?: boolean }} [options] */
    getResolvedBuiltInSources(options = {}) {
        const catalog = options.includeNative
            ? [...BUILT_IN_NATIVE_MAGNET_SOURCES, ...BUILT_IN_EXTERNAL_MAGNET_SOURCES]
            : BUILT_IN_EXTERNAL_MAGNET_SOURCES;
        return mergeBuiltInSourceConfigs(this.getArray("magnetBuiltInSources"), catalog)
            .sort((left, right) => Number(left.priority ?? 100) - Number(right.priority ?? 100));
    }
    saveBuiltInSources(/** @type {ResourceRecord[]} */ value) {
        value.forEach((source => {
            if (!MAGNET_SOURCE_IDS.includes(source.id)) throw new TypeError("未知的内置磁力源");
            if (source.baseUrl) validateHttpsBaseUrl(source.baseUrl);
            if (source.priority != null && (!Number.isFinite(Number(source.priority)) || Number(source.priority) < 1)) throw new TypeError("来源优先级无效");
        }));
        return this.saveArray("magnetBuiltInSources", value);
    }
    /** Persist a validated public HTTPS mirror override for a built-in source (empty string restores default).
     * @param {string} sourceId @param {string | null | undefined} baseUrl */
    async saveBuiltInSourceBaseUrl(sourceId, baseUrl) {
        if (!MAGNET_SOURCE_IDS.includes(sourceId)) throw new TypeError("未知的内置磁力源");
        const trimmed = baseUrl == null ? "" : String(baseUrl).trim();
        if (!trimmed) return this.resetBuiltInSourceBaseUrl(sourceId);
        const origin = validatePublicHttpsBaseUrl(trimmed);
        const domain = new URL(origin).hostname;
        return this.updateArray("magnetBuiltInSources", (list) => {
            const merged = mergeBuiltInSourceConfigs(list);
            const target = merged.find((item) => item.id === sourceId);
            if (target) {
                target.baseUrl = origin;
                target.domain = domain;
            } else {
                merged.push({ id: sourceId, baseUrl: origin, domain });
            }
            return merged;
        });
    }
    /** Restore a built-in source's mirror URL back to its factory default. @param {string} sourceId */
    async resetBuiltInSourceBaseUrl(sourceId) {
        if (!MAGNET_SOURCE_IDS.includes(sourceId)) throw new TypeError("未知的内置磁力源");
        const defaultUrl = getDefaultBuiltInSourceBaseUrl(sourceId);
        const defaultDomain = defaultUrl ? new URL(defaultUrl).hostname : "";
        return this.updateArray("magnetBuiltInSources", (list) => {
            const merged = mergeBuiltInSourceConfigs(list);
            const target = merged.find((item) => item.id === sourceId);
            if (target) {
                if (defaultUrl) {
                    target.baseUrl = defaultUrl;
                    target.domain = defaultDomain;
                } else {
                    delete target.baseUrl;
                }
            }
            return merged;
        });
    }
    getScreenshotSettings() {
        const { screenshotMode = "auto", screenshotProviders } = this.settings.snapshot();
        return { mode: screenshotMode, providers: readResourceArray(screenshotProviders) };
    }
    async saveScreenshotMode(/** @type {string} */ mode) { await this.settings.set("screenshotMode", mode); return mode; }
    async saveScreenshotProviders(/** @type {ResourceRecord[]} */ providers) { return this.saveArray("screenshotProviders", providers); }
    saveScreenshotSettings(/** @type {ResourceRecord} */ value) {
        return this.settings.patch({ screenshotMode: value.mode, screenshotProviders: JSON.stringify(value.providers) });
    }
    getCloudSettings() {
        const settings = this.settings.snapshot();
        const readSafe = (/** @type {() => string} */ fn, /** @type {string} */ fallback) => {
            try { return fn(); }
            catch { return fallback; }
        };
        return {
            enable123Offline: parseBooleanSetting(settings.enable123Offline, true),
            enable115Offline: parseBooleanSetting(settings.enable115Offline),
            enable115Match: parseBooleanSetting(settings.enable115Match),
            enable115LoginRedirect: parseBooleanSetting(settings.enable115LoginRedirect),
            providerMode: normalizeCloudSetting("offlineProviderMode", settings.offlineProviderMode),
            concurrency: parseFiniteNumberSetting(settings.oneOneFiveConcurrency, 6, { min: 1, max: 10 }),
            cacheMinutes: parseFiniteNumberSetting(settings.oneOneFiveCacheMinutes, 60, { min: 1, max: 1440 }),
            oneOneFiveOfflineFolderId: normalizeCloudSetting("oneOneFiveOfflineFolderId", settings.oneOneFiveOfflineFolderId),
            oneOneFiveRenameTemplate: normalizeCloudSetting("oneOneFiveRenameTemplate", settings.oneOneFiveRenameTemplate),
            oneOneFiveSearchScope: normalizeCloudSetting("oneOneFiveSearchScope", settings.oneOneFiveSearchScope),
            oneOneFivePlayerMode: normalizeCloudSetting("oneOneFivePlayerMode", settings.oneOneFivePlayerMode),
            oneOneFiveSubtitleDefaultDir: readSafe(() => normalizeOneOneFiveSubtitleDefaultDir(settings.oneOneFiveSubtitleDefaultDir), ""),
            oneOneFiveSubtitleLangSuffix: normalizeCloudSetting("oneOneFiveSubtitleLangSuffix", settings.oneOneFiveSubtitleLangSuffix),
            enable115OfflineOrganize: parseBooleanSetting(settings.enable115OfflineOrganize, false),
            enable115OfflineAutoOrganize: parseBooleanSetting(settings.enable115OfflineAutoOrganize, false),
            oneOneFiveOfflineDirTemplate: readSafe(() => normalizeOneOneFiveOfflineDirTemplate(settings.oneOneFiveOfflineDirTemplate), ONE115_OFFLINE_DIR_TEMPLATE_DEFAULT),
            oneOneFiveOfflineFolderTemplate: readSafe(() => normalizeOneOneFiveOfflineFolderTemplate(settings.oneOneFiveOfflineFolderTemplate), ONE115_OFFLINE_FOLDER_TEMPLATE_DEFAULT),
            enable115OfflineFlatten: parseBooleanSetting(settings.enable115OfflineFlatten, false),
            oneOneFiveOfflineMinSizeMb: normalizeOneOneFiveOfflineMinSizeMb(settings.oneOneFiveOfflineMinSizeMb),
            enable115OfflineScrape: parseBooleanSetting(settings.enable115OfflineScrape, false),
            enable115ScrapeThumb: parseBooleanSetting(settings.enable115ScrapeThumb, true),
            enable115ScrapeExtrafanart: parseBooleanSetting(settings.enable115ScrapeExtrafanart, false),
            oneOneFiveScrapeExtrafanartLimit: normalizeOneOneFiveScrapeExtrafanartLimit(settings.oneOneFiveScrapeExtrafanartLimit),
            enable115ActorFolderMatch: parseBooleanSetting(settings.enable115ActorFolderMatch, false),
            oneOneFiveActorFolderRoot: readSafe(() => normalizeOneOneFiveActorFolderRoot(settings.oneOneFiveActorFolderRoot), ""),
            oneOneFiveActorCustomDir: readSafe(() => normalizeOneOneFiveActorCustomDir(settings.oneOneFiveActorCustomDir), ""),
            enable115ActorAutoSelect: parseBooleanSetting(settings.enable115ActorAutoSelect, false),
            enable115ActorMergeFolder: parseBooleanSetting(settings.enable115ActorMergeFolder, false),
            oneOneFiveActorMaxResults: normalizeOneOneFiveActorMaxResults(settings.oneOneFiveActorMaxResults),
            enable115ActorParseInfo: parseBooleanSetting(settings.enable115ActorParseInfo, true),
            oneOneFiveActorAliases: readSafe(() => normalizeOneOneFiveActorAliases(settings.oneOneFiveActorAliases), ""),
            oneOneFiveActorOrder: readSafe(() => normalizeOneOneFiveActorOrder(settings.oneOneFiveActorOrder), ONE115_ACTOR_ORDER_DEFAULT),
            oneOneFiveWebInfoMode: normalizeCloudSetting("oneOneFiveWebInfoMode", settings.oneOneFiveWebInfoMode),
            oneOneFiveWebInfoTarget: normalizeCloudSetting("oneOneFiveWebInfoTarget", settings.oneOneFiveWebInfoTarget),
            oneOneFiveWebCoverWidth: normalizeCloudSetting("oneOneFiveWebCoverWidth", settings.oneOneFiveWebCoverWidth),
            oneOneFiveWebStillsWidth: normalizeCloudSetting("oneOneFiveWebStillsWidth", settings.oneOneFiveWebStillsWidth),
            enable115WebActressAvatar: parseBooleanSetting(settings.enable115WebActressAvatar, false),
            enable115WebCoverHover: parseBooleanSetting(settings.enable115WebCoverHover, false),
            enable115WebContextMenu: parseBooleanSetting(settings.enable115WebContextMenu, false),
            enable115WebMenuMove: parseBooleanSetting(settings.enable115WebMenuMove, false),
            enable115WebMenuOrganize: parseBooleanSetting(settings.enable115WebMenuOrganize, false),
            enable115WebMenuSmartActor: parseBooleanSetting(settings.enable115WebMenuSmartActor, false),
            enable115WebMenuRename: parseBooleanSetting(settings.enable115WebMenuRename, false),
            enable115WebMenuSubtitle: parseBooleanSetting(settings.enable115WebMenuSubtitle, false),
            enable115WebMenuCover: parseBooleanSetting(settings.enable115WebMenuCover, false),
            enable115WebMenuJump: parseBooleanSetting(settings.enable115WebMenuJump, false),
            enable115WebMenuActions: parseBooleanSetting(settings.enable115WebMenuActions, false),
            enable115WebMoveTouchFolder: parseBooleanSetting(settings.enable115WebMoveTouchFolder, false),
        };
    }
    async saveCloudSetting(/** @type {string} */ key, /** @type {unknown} */ value) {
        const normalized = normalizeCloudSetting(key, value);
        await this.settings.set(key, normalized);
        return normalized;
    }
    saveCloudSettings(/** @type {ResourceRecord} */ value) {
        const normalized = { enable123Offline: normalizeCloudSetting("enable123Offline", value.enable123Offline), enable115Offline: normalizeCloudSetting("enable115Offline", value.enable115Offline), enable115Match: normalizeCloudSetting("enable115Match", value.enable115Match), enable115LoginRedirect: normalizeCloudSetting("enable115LoginRedirect", value.enable115LoginRedirect), offlineProviderMode: normalizeCloudSetting("offlineProviderMode", value.providerMode || "ask"), oneOneFiveConcurrency: normalizeCloudSetting("oneOneFiveConcurrency", value.concurrency), oneOneFiveCacheMinutes: normalizeCloudSetting("oneOneFiveCacheMinutes", value.cacheMinutes) };
        for (const key of /** @type {const} */ ([
            "oneOneFiveOfflineFolderId", "oneOneFiveRenameTemplate", "oneOneFiveSearchScope",
            "oneOneFivePlayerMode", "oneOneFiveSubtitleDefaultDir", "oneOneFiveSubtitleLangSuffix",
            "enable115OfflineOrganize", "enable115OfflineAutoOrganize", "oneOneFiveOfflineDirTemplate",
            "oneOneFiveOfflineFolderTemplate", "enable115OfflineFlatten", "oneOneFiveOfflineMinSizeMb",
            "enable115OfflineScrape", "enable115ScrapeThumb", "enable115ScrapeExtrafanart", "oneOneFiveScrapeExtrafanartLimit",
            "enable115ActorFolderMatch", "oneOneFiveActorFolderRoot", "oneOneFiveActorCustomDir",
            "enable115ActorAutoSelect", "enable115ActorMergeFolder", "oneOneFiveActorMaxResults",
            "enable115ActorParseInfo", "oneOneFiveActorAliases", "oneOneFiveActorOrder",
            ...ONE115_WEB_ALL_KEYS,
        ])) {
            if (Object.hasOwn(value, key)) Object.assign(normalized, { [key]: normalizeCloudSetting(key, value[key]) });
        }
        return this.settings.patch(normalized);
    }
    exportConfig() { return { customMagnetSources: this.getMagnetSources(), magnetTagRules: this.getMagnetTagRules(), magnetFilterRules: this.getMagnetFilterRules(), magnetBuiltInSources: this.getBuiltInSources(), screenshot: this.getScreenshotSettings() }; }
    async importConfig(/** @type {string} */ text) {
        /** @type {ResourceRecord} */ let value; try { value = JSON.parse(text); } catch (error) { throw new TypeError(`配置格式错误：${error instanceof Error ? error.message : String(error)}`); }
        if (!value || "object" !== typeof value || Array.isArray(value)) throw new TypeError("配置格式错误：根节点必须是对象");
        /** @type {Array<() => Promise<unknown>>} */ const operations = [];
        if (Object.hasOwn(value, "customMagnetSources")) { if (!Array.isArray(value.customMagnetSources)) throw new TypeError("自定义磁力源必须是数组"); value.customMagnetSources.forEach(validateCustomMagnetSource); operations.push(() => this.saveMagnetSources(value.customMagnetSources)); }
        if (Object.hasOwn(value, "magnetTagRules")) { if (!Array.isArray(value.magnetTagRules)) throw new TypeError("标签规则必须是数组"); value.magnetTagRules.forEach(validateRule); operations.push(() => this.saveMagnetTagRules(value.magnetTagRules)); }
        if (Object.hasOwn(value, "magnetFilterRules")) { if (!Array.isArray(value.magnetFilterRules)) throw new TypeError("过滤规则必须是数组"); value.magnetFilterRules.forEach(validateRule); operations.push(() => this.saveMagnetFilterRules(value.magnetFilterRules)); }
        if (Object.hasOwn(value, "magnetBuiltInSources")) { if (!Array.isArray(value.magnetBuiltInSources)) throw new TypeError("内置磁力源配置必须是数组"); operations.push(() => this.saveBuiltInSources(value.magnetBuiltInSources)); }
        if (Object.hasOwn(value, "screenshot")) { if (!value.screenshot || !["auto", "manual"].includes(value.screenshot.mode) || !Array.isArray(value.screenshot.providers)) throw new TypeError("截图配置无效"); operations.push(() => this.saveScreenshotSettings(value.screenshot)); }
        for (const operation of operations) await operation();
        return value;
    }
}

/** @param {unknown} value @returns {any[]} */
function readResourceArray(value) {
    if (Array.isArray(value)) return value;
    if (typeof value !== "string") return [];
    try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
}
