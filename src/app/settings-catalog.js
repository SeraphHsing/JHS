// @ts-check

/**
 * Canonical settings definition source for JHS 6.5.
 *
 * Every UI-visible setting is registered here once; the full settings dialog,
 * the quick settings panel and any future surface read the same descriptor and
 * write through the same SettingsService key. Feature toggles are "live":
 * changes apply immediately through the feature owner's mount/unmount/reconfigure.
 */
import { PRODUCT_NAMES } from "../core/product-names.js";
import { DEFAULT_QUICK_FILTER_OPTIONS } from "../core/list-filters.js";
import { parseBooleanSetting } from "../core/feature-helpers.js";
import { MANUAL_SETTINGS } from "../contracts/manual-settings.js";
import {
    MAGNET_DISPLAY_MODES,
    MAGNET_SORT_MODES,
    NATIVE_MAGNET_DEFAULT_TABS,
    booleanMap,
    magnetValidators,
    normalizeMagnetHubSelectedEngine,
    resourceValidators,
    stringList,
} from "./settings-sync-validation.js";
import { DEFAULT_TRANSLATION_PROMPT, normalizeTranslationPrompt } from "../core/translation-model.js";
import {
    ONE115_OFFLINE_DIR_TEMPLATE_DEFAULT,
    ONE115_OFFLINE_FOLDER_TEMPLATE_DEFAULT,
    ONE115_OFFLINE_MIN_SIZE_DEFAULT,
    ONE115_OFFLINE_MIN_SIZE_MAX,
    ONE115_SCRAPE_EXTRAFANART_DEFAULT,
    ONE115_SCRAPE_EXTRAFANART_MAX,
    ONE115_SCRAPE_EXTRAFANART_MIN,
    ONE115_ACTOR_MAX_RESULTS_DEFAULT,
    ONE115_ACTOR_MAX_RESULTS_MAX,
    ONE115_ACTOR_MAX_RESULTS_MIN,
    ONE115_ACTOR_ORDER_DEFAULT,
    ONE115_WEB_COVER_WIDTH_DEFAULT,
    ONE115_WEB_COVER_WIDTH_MAX,
    ONE115_WEB_COVER_WIDTH_MIN,
    ONE115_WEB_INFO_MODES,
    ONE115_WEB_INFO_TARGETS,
    ONE115_WEB_STILLS_WIDTH_DEFAULT,
    ONE115_WEB_STILLS_WIDTH_MAX,
    ONE115_WEB_STILLS_WIDTH_MIN,
    ONE115_PLAYER_MODES,
    ONE115_SEARCH_SCOPE_MODES,
    SUBTITLE_LANG_SUFFIXES,
    normalizeCloudSetting,
} from "../services/resource-settings-service.js";

/** @param {import("./settings-registry.js").SettingsRegistry} registry */
export function registerDefaultSettings(registry) {
    for (const descriptor of MANUAL_SETTINGS) registry.register(descriptor);
    for (const [key, label, type, defaultValue] of /** @type {Array<[string, string, string, any]>} */ ([
        ["enabledExternalSites", "外部站点选择", "json", []], ["imageSearchSelections", "图片搜索站点", "json", {}],
        ["magnetHubSelectedEngine", "磁力来源选择", "text", ""], ["newVideoViewMode", "新作品视图", "text", ""],
        ["tagExpanded", "标签展开", "boolean", false], ["actressAvatarSourceIndex", "头像来源", "number", 0],
    ])) registry.register({ key, label, type, defaultValue, owner: "PersonalPreferencesFeature", effect: "live", surfaces: [],
        ...(key === "enabledExternalSites" ? { validateSync: stringList }
            : key === "imageSearchSelections" ? { validateSync: booleanMap }
            : key === "magnetHubSelectedEngine" ? { normalize: normalizeMagnetHubSelectedEngine, validateSync: magnetValidators.magnetHubSelectedEngine }
            : key === "tagExpanded" ? { validateSync: (/** @type {any} */ value) => typeof value === "boolean" }
            : key === "actressAvatarSourceIndex" ? { validateSync: (/** @type {any} */ value) => Number.isSafeInteger(value) && value >= 0 }
            : {}),
    });
    for (const [key, validateSync] of Object.entries(resourceValidators)) registry.register({ key, label: ({ customMagnetSources: "自定义磁力源", magnetTagRules: "磁力标签规则", magnetFilterRules: "磁力过滤规则", magnetBuiltInSources: "内置磁力源", detailShortcuts: "详情快捷键" })[key], type: "json", owner: key === "detailShortcuts" ? "DetailShortcutFeature" : "MagnetFeature", effect: "manual", surfaces: [], validateSync });
    const boolean = { type: "boolean", effect: "live" };
    const yes = "yes", no = "no";
    /** @type {Record<string, string>} */
    const sections = {
        enableVerticalModel: "appearance", hoverBigImg: "appearance",
        enableScreenSvg: "media", enableLoadScreenShot: "media", enablePreviewVideo: "media", enableLoadPreviewVideo: "media",
        enableMagnetSvg: "card-buttons", enableSubtitleSvg: "card-buttons",
        enableVideoSvg: "card-buttons", enableHandleSvg: "card-buttons", enableSiteSvg: "card-buttons", enableCopySvg: "card-buttons",
        autoPage: "list", translateTitle: "list", enableLoadReview: "detail", enableLoadActressInfo: "detail",
        enableLoadOtherSite: "resources", enableMagnetsFilter: "filter",
    };
    const quickContributions = { enableLoadScreenShot: "detail.screenshot", enablePreviewVideo: "detail.javdb-preview",
        enableLoadPreviewVideo: "detail.javdb-preview", autoPage: "list.auto-page", translateTitle: "translation.title",
        enableLoadReview: "detail.reviews", enableLoadActressInfo: "identity.actress-info", enableMagnetsFilter: "detail.native-magnets",
        enable115Match: "external-bridge.115-match", enableLoadOtherSite: "external-sites.links" };
    /** @param {string} key @param {string} owner @param {string} label @param {Record<string, any>} [extra] */
    const toggle = (key, owner, label, extra = {}) => registry.register({ key, owner, label, contribution: quickContributions[/** @type {keyof typeof quickContributions} */ (key)], section: sections[key], ...boolean, defaultValue: extra.defaultValue ?? yes, ...extra });
    /** @param {unknown} value @param {number} fallback @param {number} min @param {number} max */
    const normalizeInteger = (value, fallback, min, max) => {
        const parsed = Number(value);
        if (!Number.isFinite(parsed)) return fallback;
        return Math.min(max, Math.max(min, Math.round(parsed)));
    };

    registry.register({ key: "enableSubtitle115Upload", owner: "SubtitleFeature", label: "115 字幕直传", section: "cloud", type: "boolean", defaultValue: true, effect: "live", surfaces: ["full"], normalize: (/** @type {unknown} */ value) => parseBooleanSetting(value, true) });
    toggle("coverContextMenu", "ListPageFeature", "封面右键屏蔽菜单", { section: "filter", defaultValue: true, surfaces: ["full"], normalize: (/** @type {unknown} */ value) => parseBooleanSetting(value, true) });
    // ---- Screenshot（列表按钮与详情自动加载独立开关） ----
    toggle("enableScreenSvg", "ScreenshotFeature", "列表长缩略图", {
        description: "在列表卡片显示长缩略图入口",
        surfaces: ["full"], defaultValue: yes,
    });
    toggle("enableLoadScreenShot", "ScreenshotFeature", "详情页长缩略图", {
        description: `在详情页与 ${PRODUCT_NAMES.fc2} 页面加载长缩略图`,
        surfaces: ["full", "quick"],
    });

    // ---- Preview（总开关 + DMM 增强子开关） ----
    toggle("enablePreviewVideo", "PreviewVideoFeature", "预览视频", {
        description: "在列表与详情页显示预览视频",
        surfaces: ["full", "quick"],
    });
    toggle("enableLoadPreviewVideo", "PreviewVideoFeature", `${PRODUCT_NAMES.dmm} 高画质预览`, {
        description: `优先使用 ${PRODUCT_NAMES.dmm} 高画质预览，关闭后使用站点预览`,
        surfaces: ["full", "quick"],
        indent: true,
    });

    // ---- 卡片按钮 ----
    toggle("enableMagnetSvg", "CoverButtonFeature", "磁力聚合", { description: "", surfaces: ["full"] });
    toggle("enableSubtitleSvg", "CoverButtonFeature", "字幕聚合", { description: "", surfaces: ["full"] });
    toggle("enableVideoSvg", "CoverButtonFeature", "播放", { description: "", surfaces: ["full"] });
    toggle("enableHandleSvg", "CoverButtonFeature", "鉴定", { description: "", surfaces: ["full"] });
    toggle("enableSiteSvg", "CoverButtonFeature", "第三方站点", { description: "", surfaces: ["full"] });
    toggle("enableCopySvg", "CoverButtonFeature", "复制", { description: "", surfaces: ["full"] });

    // ---- 列表 ----
    toggle("autoPage", "AutoPageFeature", "瀑布流", {
        description: "滚动到底加载下一页，开启后仅支持默认排序",
        surfaces: ["full", "quick"],
    });
    toggle("translateTitle", "TranslateFeature", "标题翻译", {
        description: "翻译列表与详情页标题",
        surfaces: ["full", "quick"],
    });
    toggle("androidTranslateTitle", "TranslateFeature", "标题翻译", { defaultValue: yes, surfaces: [] });
    registry.register({ key: "androidCatalogLayout", owner: "PersonalPreferencesFeature", label: "作品视图", type: "select", defaultValue: "grid",
        options: [["grid", "海报墙"], ["list", "列表"]], surfaces: [], effect: "live", validate: (/** @type {unknown} */ value) => value === "grid" || value === "list" });
    registry.register({key:"translationPrompt",owner:"TranslateFeature",label:"翻译提示模板",type:"text",defaultValue:DEFAULT_TRANSLATION_PROMPT,effect:"live",surfaces:[],normalize:normalizeTranslationPrompt,validateSync:(/** @type {any} */ value) => typeof value === "string" && value.includes("{text}") && value.length <= 16000 && !value.includes("\0")});
    for (const [key,label,defaultValue,min,max] of /** @type {Array<[string,string,number,number,number]>} */ ([
        ["translationConcurrency","翻译并发",2,1,10],
    ])) registry.register({key,owner:"TranslateFeature",label,type:"number",defaultValue,min,max,step:1,effect:"live",surfaces:[],normalize:(/** @type {unknown} */ value) => normalizeInteger(value,defaultValue,min,max),validateSync:(/** @type {any} */ value) => Number.isSafeInteger(value) && value >= min && value <= max});
    toggle("hoverBigImg", "ListImageFeature", "悬浮大图", {
        description: "悬停封面时显示大图",
        surfaces: ["full", "quick"],
        defaultValue: no,
    });
    registry.register({
        key: "defaultQuickFilterTab", owner: "ListPageFeature", label: "默认筛选",
        description: "下次进入列表时生效",
        type: "select", defaultValue: "waitCheck", effect: "nextNavigation", surfaces: ["full"],
        options: DEFAULT_QUICK_FILTER_OPTIONS,
    });

    // ---- 详情 ----
    toggle("enableLoadReview", "ReviewFeature", "评论", {
        description: `在详情页与 ${PRODUCT_NAMES.fc2} 页面显示评论`,
        surfaces: ["full", "quick"],
    });
    toggle("enableLoadOtherSite", "OtherSiteFeature", "第三方站点", {
        description: "在详情页显示第三方站点入口",
        surfaces: ["full", "quick"],
    });
    toggle("enableLoadActressInfo", "ActressInfoFeature", "演员信息", {
        description: "在详情页与演员页显示资料",
        surfaces: ["full", "quick"],
    });
    toggle("enableMagnetsFilter", "MagnetFeature", "磁力质量过滤", {
        description: "隐藏低质量磁力",
        surfaces: ["full"],
    });
    registry.register({
        key: "magnetDisplayMode", owner: "MagnetFeature", label: "详情磁力展示模式",
        description: "选择详情页磁力区域呈现方式",
        section: "detail", type: "select", defaultValue: "native-replace", effect: "live", surfaces: ["full"],
        options: Object.freeze([
            { value: "native-replace", label: "原位增强双页签（站内 / 聚合）" },
            { value: "native-dialog", label: "保留原生 + 按钮弹窗" },
        ]),
        normalize: (/** @type {unknown} */ value) => MAGNET_DISPLAY_MODES.includes(String(value)) ? String(value) : "native-replace",
        validateSync: magnetValidators.magnetDisplayMode,
    });
    registry.register({
        key: "nativeMagnetDefaultTab", owner: "MagnetFeature", label: "详情磁力默认页签",
        description: "原位增强模式下默认打开的磁力页签",
        section: "detail", type: "select", defaultValue: "native", effect: "live", surfaces: ["full"],
        options: Object.freeze([
            { value: "native", label: "站内磁力" },
            { value: "aggregate", label: "聚合搜索" },
        ]),
        normalize: (/** @type {unknown} */ value) => NATIVE_MAGNET_DEFAULT_TABS.includes(String(value)) ? String(value) : "native",
        validateSync: magnetValidators.nativeMagnetDefaultTab,
    });
    registry.register({
        key: "magnetSortMode", owner: "MagnetFeature", label: "磁力默认排序",
        description: "磁力结果默认排序方式",
        section: "detail", type: "select", defaultValue: "quality", effect: "live", surfaces: ["full"],
        options: Object.freeze([
            { value: "quality", label: "综合质量" },
            { value: "sources", label: "多站优先" },
            { value: "seeders", label: "做种数" },
            { value: "date-desc", label: "最新" },
            { value: "date-asc", label: "最早" },
            { value: "size-desc", label: "大小降序" },
            { value: "size-asc", label: "大小升序" },
        ]),
        normalize: (/** @type {unknown} */ value) => MAGNET_SORT_MODES.includes(String(value)) ? String(value) : "quality",
        validateSync: magnetValidators.magnetSortMode,
    });
    registry.register({
        key: "enableWhatsLinkCheck",
        owner: "MagnetFeature",
        label: "WhatsLink 磁力验车预览",
        description: "在磁力与 ED2K 条目显示「验车」按钮；仅以匿名请求向 whatslink.info 提交最小磁力指纹（不含文件名与 Tracker），默认关闭",
        section: "detail",
        type: "boolean",
        defaultValue: false,
        effect: "live",
        surfaces: ["full"],
        normalize: (/** @type {unknown} */ value) => parseBooleanSetting(value, false),
        validateSync: (/** @type {unknown} */ value) => typeof value === "boolean",
    });

    registry.register({ key: "privacyTargets", owner: "PrivacyFeature", label: "隐私遮罩目标", type: "json", defaultValue: ["title", "code", "actors", "images", "video"], effect: "live", surfaces: [], validateSync: (/** @type {any} */ value) => Array.isArray(value) && value.every(item => ["title", "code", "actors", "images", "video"].includes(item)) });
    registry.register({ key: "privacyShortcut", owner: "PrivacyFeature", label: "隐私遮罩快捷键", type: "json", defaultValue: null, effect: "live", surfaces: [], validateSync: (/** @type {any} */ value) => value === null || Boolean(value && resourceValidators.detailShortcuts({ favorite: value })) });

    // ---- 界面/布局 ----
    toggle("needClosePage", "WorkflowFeature", "鉴定后关闭详情页", {
        description: "鉴定完成后自动关闭",
        surfaces: ["full", "quick"],
    });
    toggle("enableVerticalModel", "LayoutFeature", "竖图模式", {
        description: "使用竖图比例显示封面",
        surfaces: ["full", "quick"],
        defaultValue: no,
    });
    registry.register({ key: "mobileMode", owner: "LayoutFeature", label: "移动模式", type: "select", defaultValue: "auto", effect: "live", surfaces: ["full"], options: Object.freeze([{ value: "auto", label: "自动检测" }, { value: "on", label: "强制开启" }, { value: "off", label: "强制关闭" }]) });
    registry.register({ key: "themeMode", owner: "ThemeFeature", label: "主题", type: "select", defaultValue: "light", effect: "live", surfaces: ["full"], options: Object.freeze([{ value: "light", label: "浅色" }, { value: "dark", label: "深色" }, { value: "auto", label: "跟随系统" }]) });
    registry.register({ key: "containerColumns", owner: "LayoutFeature", label: "列表列数", type: "number", defaultValue: 5, min: 2, max: 8, step: 1, integer: true, normalize: (/** @type {unknown} */ value) => normalizeInteger(value, 5, 2, 8), effect: "live", surfaces: ["full"] });
    registry.register({ key: "containerWidth", owner: "LayoutFeature", label: "列表宽度", type: "number", defaultValue: 100, min: 70, max: 100, step: 1, integer: true, normalize: (/** @type {unknown} */ value) => normalizeInteger(value, 100, 70, 100), effect: "live", surfaces: ["full"] });
    registry.register({ key: "detailCoverRatio", owner: "LayoutFeature", label: "JavDB 桌面详情比例", section: "detail", type: "select", defaultValue: "auto", effect: "live", surfaces: ["full"], options: [
        { value: "auto", label: "跟随站点" }, { value: "balanced", label: "等宽" }, { value: "wide-cover", label: "封面更宽" }, { value: "wide-info", label: "信息更宽" },
    ] });

    registry.register({ key: "enableMediaLibrary", owner: "MediaLibraryFeature", label: "媒体库联动", type: "boolean", defaultValue: false, effect: "live", surfaces: [], normalize: (/** @type {unknown} */ value) => parseBooleanSetting(value, false) });

    // ---- 资源/高级（完整设置面板自行管理交互，仅注册 descriptor） ----
    registry.register({ key: "screenshotMode", owner: "ScreenshotFeature", label: "截图来源模式", type: "select", defaultValue: "auto", effect: "manual", surfaces: ["full"], options: Object.freeze([{ value: "auto", label: "自动选择" }, { value: "manual", label: "手动选择" }]) });
    registry.register({ key: "screenshotProviders", owner: "ScreenshotFeature", label: "截图来源", type: "json", defaultValue: [], effect: "manual", surfaces: ["full"] });
    registry.register({ key: "enableClog", owner: "CoreFeature", label: "日志", type: "boolean", defaultValue: yes, effect: "live", surfaces: ["full"], options: Object.freeze([{ value: yes, label: "开启" }, { value: no, label: "关闭" }]) });
    registry.register({ key: "videoMuted", owner: "PreviewVideoFeature", label: "视频默认静音", section: "media", type: "boolean", defaultValue: true, effect: "live", surfaces: ["full"], normalize: (/** @type {unknown} */ value) => parseBooleanSetting(value, true) });

    // ---- 云盘服务（与完整设置的云盘面板共用 Catalog / Binding） ----
    toggle("enable123Offline", "OfflineFeature", `${PRODUCT_NAMES.pan123}离线`, {
        description: `支持磁力，需先在 ${PRODUCT_NAMES.pan123}页面同步授权`,
        surfaces: ["full"], section: "cloud", defaultValue: true, normalize: (/** @type {unknown} */ value) => parseBooleanSetting(value, false),
    });
    toggle("enable115Offline", "OfflineFeature", `${PRODUCT_NAMES.one115} 离线下载`, {
        description: "支持磁力与 ED2K",
        surfaces: ["full"], section: "cloud", defaultValue: false, normalize: (/** @type {unknown} */ value) => parseBooleanSetting(value, false),
    });
    registry.register({ key: "oneOneFiveOfflineFolderId", owner: "OfflineFeature", label: "离线目录 ID", description: "填入数字 cid，留空使用默认目录", type: "text", defaultValue: "", section: "cloud", effect: "live", surfaces: ["full"],
        normalize: (/** @type {unknown} */ value) => typeof value === "string" ? value.trim() : "",
        validateSync: (/** @type {unknown} */ value) => {
            if (typeof value !== "string") return false;
            normalizeCloudSetting("oneOneFiveOfflineFolderId", value);
            return true;
        },
    });
    registry.register({
        key: "oneOneFiveRenameTemplate", owner: "OfflineFeature", label: "重命名模板",
        description: "留空沿用原规则。支持 ${code}、${prefix}、${c}、${crack}、${ltx}、${leak}、${vr}、${res}、${fps}、${disc}、${tags}、${suffix}、${title}（原标题）、${titlezh}（中文标题，自动取译文/按需翻译，失败回退 ${title}）、${actor}、${actors}、${maker}、${series}、${date}、${year}，自动保留扩展名。",
        type: "text", defaultValue: "", section: "cloud", effect: "live", surfaces: ["full"],
    });
    registry.register({
        key: "offlineProviderMode", owner: "OfflineFeature", label: "默认服务", description: "选择优先使用的离线服务",
        type: "select", defaultValue: "ask", effect: "live", surfaces: ["full"], section: "cloud",
        options: Object.freeze([{ value: "ask", label: "每次询问" }, { value: "123", label: "优先 123" }, { value: "115", label: "优先 115" }]),
        normalize: (/** @type {unknown} */ value) => ["ask", "123", "115"].includes(String(value)) ? String(value) : "ask",
    });
    toggle("enable115Match", "OfflineFeature", `${PRODUCT_NAMES.one115} 文件匹配`, {
        description: "按番号查找云盘中的影片",
        surfaces: ["full"], section: "cloud", defaultValue: false, normalize: (/** @type {unknown} */ value) => parseBooleanSetting(value, false),
    });
    toggle("enable115LoginRedirect", "OfflineFeature", "未登录时显示入口", {
        description: `提交失败时显示 ${PRODUCT_NAMES.one115} 登录入口`,
        surfaces: ["full"], section: "cloud", defaultValue: false, normalize: (/** @type {unknown} */ value) => parseBooleanSetting(value, false),
    });
    registry.register({
        key: "oneOneFiveConcurrency", owner: "OfflineFeature", label: "匹配并发数", description: "范围 1–10",
        type: "number", defaultValue: 6, effect: "live", surfaces: ["full"], section: "cloud",
        min: 1, max: 10, step: 1, normalize: (/** @type {unknown} */ value) => normalizeInteger(value, 6, 1, 10),
    });
    registry.register({
        key: "oneOneFiveCacheMinutes", owner: "OfflineFeature", label: "匹配缓存（分钟）", description: "范围 1–1440 分钟",
        type: "number", defaultValue: 60, effect: "live", surfaces: ["full"], section: "cloud",
        min: 1, max: 1440, step: 1, normalize: (/** @type {unknown} */ value) => normalizeInteger(value, 60, 1, 1440),
    });
    registry.register({
        key: "oneOneFiveSearchScope", owner: "OfflineFeature", label: "115 搜索范围",
        type: "select", defaultValue: "list-video-detail-all", effect: "live", surfaces: ["full"], section: "cloud",
        options: Object.freeze([{ value: "list-video-detail-all", label: "列表仅搜视频（极速，详情全量）" }, { value: "all", label: "列表和详情都全量搜" }]),
        normalize: (/** @type {unknown} */ value) => ONE115_SEARCH_SCOPE_MODES.includes(String(value)) ? String(value) : "list-video-detail-all",
        validateSync: (/** @type {unknown} */ value) => typeof value === "string" && ONE115_SEARCH_SCOPE_MODES.includes(value),
    });
    registry.register({
        key: "oneOneFivePlayerMode", owner: "OfflineFeature", label: "115 播放器", description: "匹配影片的默认播放方式",
        type: "select", defaultValue: "official", effect: "live", surfaces: ["full"], section: "cloud",
        options: Object.freeze([{ value: "official", label: "115 官方新版 (115vod)" }, { value: "115master", label: "115 旧版 Master" }, { value: "potplayer", label: "本地 PotPlayer" }]),
        normalize: (/** @type {unknown} */ value) => ONE115_PLAYER_MODES.includes(String(value)) ? String(value) : "official",
        validateSync: (/** @type {unknown} */ value) => typeof value === "string" && ONE115_PLAYER_MODES.includes(value),
    });
    registry.register({
        key: "oneOneFiveSubtitleDefaultDir", owner: "SubtitleFeature", label: "字幕默认目录", description: "留空仅匹配作品目录，例 /字幕",
        type: "text", defaultValue: "", effect: "live", surfaces: ["full"], section: "cloud",
        normalize: (/** @type {unknown} */ value) => typeof value === "string" ? value.trim() : "",
        validateSync: (/** @type {unknown} */ value) => {
            if (typeof value !== "string") return false;
            normalizeCloudSetting("oneOneFiveSubtitleDefaultDir", value);
            return true;
        },
    });
    registry.register({
        key: "oneOneFiveSubtitleLangSuffix", owner: "SubtitleFeature", label: "字幕语言后缀", description: "直传到 115 时附加的文件后缀",
        type: "select", defaultValue: "", effect: "live", surfaces: ["full"], section: "cloud",
        options: Object.freeze([{ value: "", label: "无后缀" }, { value: ".chs", label: "简体 (.chs)" }, { value: ".cht", label: "繁体 (.cht)" }, { value: ".jpn", label: "日文 (.jpn)" }, { value: ".eng", label: "英文 (.eng)" }]),
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("oneOneFiveSubtitleLangSuffix", value),
        validateSync: (/** @type {unknown} */ value) => typeof value === "string" && SUBTITLE_LANG_SUFFIXES.includes(value),
    });

    // ---- 115 离线整理（二级配置弹窗承载，不平铺主设置页） ----
    registry.register({
        key: "enable115OfflineOrganize", owner: "OfflineFeature", label: "离线后整理",
        description: "启用 115 离线后整理队列与自动目录路由",
        type: "boolean", defaultValue: false, effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("enable115OfflineOrganize", value),
        validateSync: (/** @type {unknown} */ value) => typeof value === "boolean",
    });
    registry.register({
        key: "enable115OfflineAutoOrganize", owner: "OfflineFeature", label: "全自动清理改名",
        description: "整理计划就绪后自动执行垃圾清理与规范改名；关闭时需在整理面板确认",
        type: "boolean", defaultValue: false, effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("enable115OfflineAutoOrganize", value),
        validateSync: (/** @type {unknown} */ value) => typeof value === "boolean",
    });
    registry.register({
        key: "oneOneFiveOfflineDirTemplate", owner: "OfflineFeature", label: "离线目录模板",
        description: "离线任务目标根目录模板，仅支持 / 分隔路径，如 云下载/${actor}",
        type: "text", defaultValue: ONE115_OFFLINE_DIR_TEMPLATE_DEFAULT, effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("oneOneFiveOfflineDirTemplate", value),
        validateSync: (/** @type {unknown} */ value) => {
            if (typeof value !== "string") return false;
            normalizeCloudSetting("oneOneFiveOfflineDirTemplate", value);
            return true;
        },
    });
    registry.register({
        key: "oneOneFiveOfflineFolderTemplate", owner: "OfflineFeature", label: "外层文件夹模板",
        description: "离线单作品外层夹名称模板，如 ${code}${suffix}（禁止 /）",
        type: "text", defaultValue: ONE115_OFFLINE_FOLDER_TEMPLATE_DEFAULT, effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("oneOneFiveOfflineFolderTemplate", value),
        validateSync: (/** @type {unknown} */ value) => {
            if (typeof value !== "string") return false;
            normalizeCloudSetting("oneOneFiveOfflineFolderTemplate", value);
            return true;
        },
    });
    registry.register({
        key: "enable115OfflineFlatten", owner: "OfflineFeature", label: "视频并入离线目录",
        description: "视频直接并入离线目标目录，不保留种子外层夹",
        type: "boolean", defaultValue: false, effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("enable115OfflineFlatten", value),
        validateSync: (/** @type {unknown} */ value) => typeof value === "boolean",
    });
    registry.register({
        key: "oneOneFiveOfflineMinSizeMb", owner: "OfflineFeature", label: "最小视频体积（MB）",
        description: "清理小于该体积的非字幕短片视频；设为 0 表示不按体积清理",
        type: "number", defaultValue: ONE115_OFFLINE_MIN_SIZE_DEFAULT, min: 0, max: ONE115_OFFLINE_MIN_SIZE_MAX, step: 1, integer: true,
        effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("oneOneFiveOfflineMinSizeMb", value),
        validateSync: (/** @type {unknown} */ value) => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= ONE115_OFFLINE_MIN_SIZE_MAX,
    });

    // ---- 115 媒体库刮削包（UI-02② 二级弹窗承载，不平铺主设置页） ----
    registry.register({
        key: "enable115OfflineScrape", owner: "OfflineFeature", label: "离线后自动刮削",
        description: "115 离线整理落盘后自动生成 NFO 与封面资产",
        type: "boolean", defaultValue: false, effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("enable115OfflineScrape", value),
        validateSync: (/** @type {unknown} */ value) => typeof value === "boolean",
    });
    registry.register({
        key: "enable115ScrapeThumb", owner: "OfflineFeature", label: "刮削横向缩略图",
        description: "额外生成 thumb.jpg（共享目录为 <视频基名>-thumb.jpg）",
        type: "boolean", defaultValue: true, effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("enable115ScrapeThumb", value),
        validateSync: (/** @type {unknown} */ value) => typeof value === "boolean",
    });
    registry.register({
        key: "enable115ScrapeExtrafanart", owner: "OfflineFeature", label: "下载剧照（extrafanart）",
        description: "仅在独立作品目录下载剧照至 extrafanart/ 子目录",
        type: "boolean", defaultValue: false, effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("enable115ScrapeExtrafanart", value),
        validateSync: (/** @type {unknown} */ value) => typeof value === "boolean",
    });
    registry.register({
        key: "oneOneFiveScrapeExtrafanartLimit", owner: "OfflineFeature", label: "剧照下载上限",
        description: "单部作品最多下载剧照数量（1–15 张）",
        type: "number", defaultValue: ONE115_SCRAPE_EXTRAFANART_DEFAULT, min: ONE115_SCRAPE_EXTRAFANART_MIN, max: ONE115_SCRAPE_EXTRAFANART_MAX, step: 1, integer: true,
        effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("oneOneFiveScrapeExtrafanartLimit", value),
        validateSync: (/** @type {unknown} */ value) => Number.isSafeInteger(value) && Number(value) >= ONE115_SCRAPE_EXTRAFANART_MIN && Number(value) <= ONE115_SCRAPE_EXTRAFANART_MAX,
    });

    // ---- 115 演员文件夹匹配（UI-02③ 二级弹窗承载，不平铺主设置页） ----
    registry.register({
        key: "enable115ActorFolderMatch", owner: "OfflineFeature", label: "演员文件夹匹配",
        description: "离线前自动匹配 115 网盘中的演员目录",
        type: "boolean", defaultValue: false, effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("enable115ActorFolderMatch", value),
        validateSync: (/** @type {unknown} */ value) => typeof value === "boolean",
    });
    registry.register({
        key: "oneOneFiveActorFolderRoot", owner: "OfflineFeature", label: "演员目录根路径",
        description: "指定仅在该 115 目录内检索演员夹，留空则全盘搜索",
        type: "text", defaultValue: "", effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("oneOneFiveActorFolderRoot", value),
        validateSync: (/** @type {unknown} */ value) => {
            if (typeof value !== "string") return false;
            normalizeCloudSetting("oneOneFiveActorFolderRoot", value);
            return true;
        },
    });
    registry.register({
        key: "oneOneFiveActorCustomDir", owner: "OfflineFeature", label: "演员自定义目录",
        description: "作为优先级列表中的 custom 兜底目标目录",
        type: "text", defaultValue: "", effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("oneOneFiveActorCustomDir", value),
        validateSync: (/** @type {unknown} */ value) => {
            if (typeof value !== "string") return false;
            normalizeCloudSetting("oneOneFiveActorCustomDir", value);
            return true;
        },
    });
    registry.register({
        key: "enable115ActorAutoSelect", owner: "OfflineFeature", label: "强匹配自动免窗",
        description: "命中强匹配演员目录时自动选择并跳过确认弹窗",
        type: "boolean", defaultValue: false, effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("enable115ActorAutoSelect", value),
        validateSync: (/** @type {unknown} */ value) => typeof value === "boolean",
    });
    registry.register({
        key: "enable115ActorMergeFolder", owner: "OfflineFeature", label: "并入演员目录",
        description: "命中演员目录时将视频直接并入该目录",
        type: "boolean", defaultValue: false, effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("enable115ActorMergeFolder", value),
        validateSync: (/** @type {unknown} */ value) => typeof value === "boolean",
    });
    registry.register({
        key: "oneOneFiveActorMaxResults", owner: "OfflineFeature", label: "最大候选数",
        description: "单次演员目录匹配最多返回的候选数量（1–20）",
        type: "number", defaultValue: ONE115_ACTOR_MAX_RESULTS_DEFAULT, min: ONE115_ACTOR_MAX_RESULTS_MIN, max: ONE115_ACTOR_MAX_RESULTS_MAX, step: 1, integer: true,
        effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("oneOneFiveActorMaxResults", value),
        validateSync: (/** @type {unknown} */ value) => Number.isSafeInteger(value) && Number(value) >= ONE115_ACTOR_MAX_RESULTS_MIN && Number(value) <= ONE115_ACTOR_MAX_RESULTS_MAX,
    });
    registry.register({
        key: "enable115ActorParseInfo", owner: "OfflineFeature", label: "解析详情页演员信息",
        description: "从详情页文本提取演员名并置顶参与目录匹配",
        type: "boolean", defaultValue: true, effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("enable115ActorParseInfo", value),
        validateSync: (/** @type {unknown} */ value) => typeof value === "boolean",
    });
    registry.register({
        key: "oneOneFiveActorAliases", owner: "OfflineFeature", label: "演员自定义别名",
        description: "支持多行别名映射与 # 注释，长度上限 16000 字符",
        type: "text", defaultValue: "", effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("oneOneFiveActorAliases", value),
        validateSync: (/** @type {unknown} */ value) => {
            if (typeof value !== "string") return false;
            normalizeCloudSetting("oneOneFiveActorAliases", value);
            return true;
        },
    });
    registry.register({
        key: "oneOneFiveActorOrder", owner: "OfflineFeature", label: "匹配优先级顺序",
        description: "actor、manual、custom 三项不重复的逗号分隔顺序",
        type: "text", defaultValue: ONE115_ACTOR_ORDER_DEFAULT, effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("oneOneFiveActorOrder", value),
        validateSync: (/** @type {unknown} */ value) => {
            if (typeof value !== "string") return false;
            normalizeCloudSetting("oneOneFiveActorOrder", value);
            return true;
        },
    });

    // ---- 115 站内增强（UI-02④ 二级弹窗承载，不平铺主设置页） ----
    registry.register({
        key: "oneOneFiveWebInfoMode", owner: "One115WebFeature", label: "信息卡展示模式",
        description: "控制 115.com 列表页作品信息卡显示密度（默认关闭）",
        type: "select", defaultValue: "off", effect: "live", surfaces: [], section: "cloud",
        options: Object.freeze([
            { value: "off", label: "关闭" },
            { value: "compact", label: "精简" },
            { value: "standard", label: "标准" },
            { value: "full", label: "完整" },
        ]),
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("oneOneFiveWebInfoMode", value),
        validateSync: (/** @type {unknown} */ value) => typeof value === "string" && ONE115_WEB_INFO_MODES.includes(value),
    });
    registry.register({
        key: "oneOneFiveWebInfoTarget", owner: "One115WebFeature", label: "信息卡作用范围",
        description: "指定 115.com 信息卡仅作用于全部条目、仅视频或仅文件夹",
        type: "select", defaultValue: "all", effect: "live", surfaces: [], section: "cloud",
        options: Object.freeze([
            { value: "all", label: "全部" },
            { value: "video", label: "仅视频" },
            { value: "folder", label: "仅文件夹" },
        ]),
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("oneOneFiveWebInfoTarget", value),
        validateSync: (/** @type {unknown} */ value) => typeof value === "string" && ONE115_WEB_INFO_TARGETS.includes(value),
    });
    registry.register({
        key: "oneOneFiveWebCoverWidth", owner: "One115WebFeature", label: "信息卡封面宽度",
        description: `115.com 信息卡封面宽度（${ONE115_WEB_COVER_WIDTH_MIN}–${ONE115_WEB_COVER_WIDTH_MAX} px）`,
        type: "number", defaultValue: ONE115_WEB_COVER_WIDTH_DEFAULT, min: ONE115_WEB_COVER_WIDTH_MIN, max: ONE115_WEB_COVER_WIDTH_MAX, step: 10, integer: true,
        effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("oneOneFiveWebCoverWidth", value),
        validateSync: (/** @type {unknown} */ value) => Number.isSafeInteger(value) && Number(value) >= ONE115_WEB_COVER_WIDTH_MIN && Number(value) <= ONE115_WEB_COVER_WIDTH_MAX,
    });
    registry.register({
        key: "oneOneFiveWebStillsWidth", owner: "One115WebFeature", label: "信息卡剧照宽度",
        description: `115.com 信息卡剧照宽度（${ONE115_WEB_STILLS_WIDTH_MIN}–${ONE115_WEB_STILLS_WIDTH_MAX} px）`,
        type: "number", defaultValue: ONE115_WEB_STILLS_WIDTH_DEFAULT, min: ONE115_WEB_STILLS_WIDTH_MIN, max: ONE115_WEB_STILLS_WIDTH_MAX, step: 10, integer: true,
        effect: "live", surfaces: [], section: "cloud",
        normalize: (/** @type {unknown} */ value) => normalizeCloudSetting("oneOneFiveWebStillsWidth", value),
        validateSync: (/** @type {unknown} */ value) => Number.isSafeInteger(value) && Number(value) >= ONE115_WEB_STILLS_WIDTH_MIN && Number(value) <= ONE115_WEB_STILLS_WIDTH_MAX,
    });
    for (const [key, label, description] of /** @type {Array<[string, string, string]>} */ ([
        ["enable115WebActressAvatar", "演员文件夹圆形头像", "在纯演员名文件夹图标位显示圆形头像"],
        ["enable115WebCoverHover", "悬浮封面大图预览", "悬停 115.com 列表封面或名称时预览大图"],
        ["enable115WebContextMenu", "启用 115 右键增强菜单", "在 115.com 右键浮层中挂载 JHS 增强动作总开关"],
        ["enable115WebMenuMove", "右键：移动并合并", "显示移动并合并文件夹右键动作"],
        ["enable115WebMenuOrganize", "右键：按模板整理", "显示 5 模式按模板整理右键动作"],
        ["enable115WebMenuSmartActor", "右键：智能演员归档", "显示智能演员归档右键动作"],
        ["enable115WebMenuRename", "右键：规范改名", "显示规范改名与对比导出右键动作"],
        ["enable115WebMenuSubtitle", "右键：传字幕", "显示单视频锁定传字幕右键动作"],
        ["enable115WebMenuCover", "右键：传伴生封面", "显示伴生封面上传右键动作"],
        ["enable115WebMenuJump", "右键：外站跳转", "显示 JavDB/JavBus/FC2 等外站跳转动作"],
        ["enable115WebMenuActions", "右键：预告与预览图", "显示预告片与预览图快捷动作"],
        ["enable115WebMoveTouchFolder", "移动并合并时触碰文件夹", "移动并合并时创建/删除临时文件以更新文件夹时间（默认关）"],
    ])) {
        registry.register({
            key, owner: "One115WebFeature", label, description,
            type: "boolean", defaultValue: false, effect: "live", surfaces: [], section: "cloud",
            normalize: (/** @type {unknown} */ value) => normalizeCloudSetting(key, value),
            validateSync: (/** @type {unknown} */ value) => typeof value === "boolean",
        });
    }
}
