// @ts-check

import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { ONE115_SUBTITLE_EXTENSIONS, ONE115_VIDEO_EXTENSIONS } from "../../core/one-one-five-file-identity.js";
import { extractLocal115Code } from "../../core/one-one-five-organize-rules.js";
import { ensureOne115WebStyles } from "./styles.js";

export const AVATAR_BATCH_DELAY_MS = 80;
export const PREVIEW_HOVER_DELAY_MS = 350;
export const MAX_SPLIT_ACTORS = 4;
export const MAX_AVATAR_CACHE_ENTRIES = 2000;
export const AVATAR_MISS_TTL_MS = 5 * 60 * 1000;

const SYSTEM_FOLDER_NAMES = new Set([
    "云下载", "新建文件夹", "回收站", "我的接收", "我的收藏", "最近上传", "备份",
    "相册", "音乐", "文档", "软件", "学习", "电视剧", "电影", "动漫", "综艺",
    "根目录", "图片", "视频", "音频", "下载", "暂存", "缓存", "待整理", "已整理",
    "未分类", "合集", "精选", "杂项", "资料", "系统", "共享", "上传",
]);
const PROMO_KEYWORD_PATTERN = /广告|推广|福利|赌场|澳门|新葡京|公众号|客服|加群|最新地址|网址|官网|下载器|解压密码|密码|资源群|永久地址/;
const URL_OR_DOMAIN_PATTERN = /(?:https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|cc|me|tv|xyz|vip|info|cn|jp|io|co)\b)/i;
const FILE_EXT_PATTERN = new RegExp(`\\.(?:${[...ONE115_VIDEO_EXTENSIONS, ...ONE115_SUBTITLE_EXTENSIONS, "jpg", "jpeg", "png", "webp", "gif", "zip", "rar", "7z", "txt", "pdf", "nfo"].join("|")})$`, "i");
const BRACKET_MODIFIER_PATTERN = /[（(【\[][^）)】\]]*[）)】\]]/g;
const ACTOR_SPLIT_PATTERN = /[、,，/&+｜|]+|\s{2,}/;
const PREVIEW_TARGET_SELECTOR = ".jhs-115-info-card [data-jhs-preview-url], [data-jhs-115-preview]";
const PREVIEW_OFFSET = 16;
const VIEWPORT_PADDING = 8;
const PREVIEW_MAX_WIDTH = 420;
const PREVIEW_MAX_HEIGHT = 420;
const PREVIEW_MIN_MEASURED_SIZE = 32;

/** Split a folder name into up to 4 normalized actor names after stripping bracketed modifiers.
 * @param {unknown} rawName
 * @returns {string[]}
 */
export function splitActorFolderNames(rawName) {
    const stripped = String(rawName ?? "").replace(BRACKET_MODIFIER_PATTERN, " ").trim();
    if (!stripped) return [];
    const seen = new Set();
    /** @type {string[]} */
    const names = [];
    for (const part of stripped.split(ACTOR_SPLIT_PATTERN)) {
        const name = part.trim();
        if (!name || name.length > 24 || seen.has(name)) continue;
        seen.add(name);
        names.push(name);
        if (names.length >= MAX_SPLIT_ACTORS) break;
    }
    return names;
}

/** Return true when a folder name plausibly represents pure actor name(s).
 * @param {unknown} rawName
 * @returns {boolean}
 */
export function isPureActorFolderName(rawName) {
    const text = String(rawName ?? "").trim();
    if (!text) return false;
    if (SYSTEM_FOLDER_NAMES.has(text)) return false;
    if (URL_OR_DOMAIN_PATTERN.test(text)) return false;
    if (FILE_EXT_PATTERN.test(text)) return false;
    if (PROMO_KEYWORD_PATTERN.test(text)) return false;
    if (extractLocal115Code(text)) return false;
    const actors = splitActorFolderNames(text);
    if (!actors.length) return false;
    return actors.every((name) => !SYSTEM_FOLDER_NAMES.has(name) && !/^\d+$/.test(name));
}

/** Build a safe fallback silhouette SVG using pure createElementNS (zero innerHTML).
 * @param {Document} doc
 * @returns {SVGElement}
 */
function createFallbackAvatarSvg(doc) {
    const svgNs = "http://www.w3.org/2000/svg";
    const svg = doc.createElementNS(svgNs, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("aria-hidden", "true");
    const head = doc.createElementNS(svgNs, "circle");
    head.setAttribute("cx", "12");
    head.setAttribute("cy", "8");
    head.setAttribute("r", "4");
    const body = doc.createElementNS(svgNs, "path");
    body.setAttribute("d", "M4 20c0-4 3.6-6 8-6s8 2 8 6");
    body.setAttribute("stroke-linecap", "round");
    svg.append(head, body);
    return svg;
}

/** Extract normalized actor lookup key from a gfriends content URL, mirroring gfriends manifest parsing.
 * @param {string} rawUrl
 * @returns {string}
 */
function extractGfriendsAvatarKey(rawUrl) {
    let pathname = rawUrl.split(/[?#]/, 1)[0];
    const slashIndex = pathname.lastIndexOf("/");
    let filename = slashIndex >= 0 ? pathname.slice(slashIndex + 1) : pathname;
    try {
        filename = decodeURIComponent(filename);
    } catch {
        /* keep raw filename on malformed percent encoding */
    }
    let key = filename.replace(/\.(?:jpg|jpeg|png|webp|gif)$/i, "");
    if (key.startsWith("AI-Fix-")) key = key.slice(7);
    key = key.split("-")[0];
    return key.toLowerCase().trim();
}

/** Match a returned gfriends URL against an actor name using exact normalized filename key.
 * @param {string[]} urls
 * @param {string} actorName
 * @returns {string}
 */
function matchAvatarUrl(urls, actorName) {
    const target = actorName.toLowerCase().trim();
    if (!target) return "";
    for (const url of urls) {
        if (extractGfriendsAvatarKey(url) === target) return url;
    }
    return "";
}

/**
 * Create the combined actor circular avatar (80ms batched) and 350ms hover preview controller.
 * @param {{
 *   hostAdapter: any,
 *   summaryService?: { getAvatar?: (name: string) => { url?: string } | null } | null,
 *   avatarAdapter?: { searchAvatars?: (names: string[], options?: { scope?: any }) => Promise<readonly string[]> } | null,
 *   getSettings: () => Record<string, any>,
 *   doc?: Document,
 *   win?: Window | null,
 *   logger?: { debug?: (...args: unknown[]) => void } | null,
 * }} deps
 */
export function createOne115AvatarAndPreviewController(deps) {
    const {
        hostAdapter,
        summaryService = null,
        avatarAdapter = null,
        getSettings,
        doc = globalThis.document,
        win = doc?.defaultView ?? null,
        logger = null,
    } = deps;

    /** @type {LifecycleScope | null} */
    let rootScope = null;
    /** @type {() => void} */
    let releaseStyles = () => {};
    let settings = getSettings?.() ?? {};

    /** @type {Map<string, () => void>} */
    const mountedAvatars = new Map();
    /** @type {Map<string, { url: string, expiresAt: number }>} */
    const avatarUrlCache = new Map();
    /** @type {Map<string, Array<{ row: any, actors: string[] }>>} */
    const pendingAvatarQueue = new Map();

    /** @param {string} name @returns {string | undefined} */
    const readCachedAvatar = (name) => {
        const entry = avatarUrlCache.get(name);
        if (!entry) return undefined;
        if (entry.expiresAt <= Date.now()) {
            avatarUrlCache.delete(name);
            return undefined;
        }
        return entry.url;
    };

    /** @param {string} name @param {string} url */
    const writeCachedAvatar = (name, url) => {
        if (avatarUrlCache.has(name)) avatarUrlCache.delete(name);
        avatarUrlCache.set(name, {
            url,
            expiresAt: url ? Number.POSITIVE_INFINITY : Date.now() + AVATAR_MISS_TTL_MS,
        });
        while (avatarUrlCache.size > MAX_AVATAR_CACHE_ENTRIES) {
            const oldestKey = avatarUrlCache.keys().next().value;
            if (oldestKey === undefined) break;
            avatarUrlCache.delete(oldestKey);
        }
    };
    /** @type {ReturnType<typeof setTimeout> | null} */
    let avatarBatchTimer = null;

    /** @type {HTMLDivElement | null} */
    let previewEl = null;
    /** @type {HTMLImageElement | null} */
    let previewImg = null;
    /** @type {Array<() => void>} */
    let previewCleanups = [];
    /** @type {ReturnType<typeof setTimeout> | null} */
    let previewTimer = null;
    /** @type {Element | null} */
    let previewTarget = null;
    let lastPointerX = 0;
    let lastPointerY = 0;

    const clearInfoCardTitles = () => {
        if (!doc) return;
        for (const el of doc.querySelectorAll(".jhs-115-info-card [title]")) {
            el.removeAttribute("title");
        }
    };

    const clearPreviewTimer = () => {
        if (previewTimer !== null) {
            clearTimeout(previewTimer);
            previewTimer = null;
        }
    };

    const hidePreview = () => {
        clearPreviewTimer();
        previewTarget = null;
        if (previewEl) previewEl.classList.remove("is-visible");
    };

    const detachPreviewListeners = () => {
        for (const cleanup of previewCleanups) cleanup();
        previewCleanups = [];
    };

    const removePreviewOverlay = () => {
        detachPreviewListeners();
        hidePreview();
        previewEl?.remove();
        previewEl = null;
        previewImg = null;
    };

    const ensurePreviewOverlay = () => {
        if (previewEl?.isConnected) return previewEl;
        detachPreviewListeners();
        const container = doc.createElement("div");
        container.className = "jhs-115-hover-preview";
        container.setAttribute("aria-hidden", "true");
        const img = doc.createElement("img");
        img.alt = "";
        const onLoad = () => {
            if (img !== previewImg) return;
            if (previewEl?.classList.contains("is-visible")) {
                positionPreview(lastPointerX, lastPointerY);
            }
        };
        const onError = () => {
            if (img !== previewImg) return;
            hidePreview();
        };
        if (rootScope) {
            previewCleanups.push(
                rootScope.listen(img, "load", onLoad),
                rootScope.listen(img, "error", onError),
            );
        } else {
            img.addEventListener("load", onLoad);
            img.addEventListener("error", onError);
            previewCleanups.push(
                () => img.removeEventListener("load", onLoad),
                () => img.removeEventListener("error", onError),
            );
        }
        container.append(img);
        doc.body.append(container);
        previewEl = container;
        previewImg = img;
        return container;
    };

    /** @param {number} clientX @param {number} clientY */
    const positionPreview = (clientX, clientY) => {
        if (!previewEl) return;
        const vw = Math.max(320, Number(win?.innerWidth) || 1280);
        const vh = Math.max(240, Number(win?.innerHeight) || 720);
        const rect = previewEl.getBoundingClientRect();
        const isDecoded = Boolean(previewImg?.complete && previewImg.naturalWidth > 0);
        const width = isDecoded && rect.width >= PREVIEW_MIN_MEASURED_SIZE ? rect.width : PREVIEW_MAX_WIDTH;
        const height = isDecoded && rect.height >= PREVIEW_MIN_MEASURED_SIZE ? rect.height : PREVIEW_MAX_HEIGHT;

        let left = clientX + PREVIEW_OFFSET;
        if (left + width + VIEWPORT_PADDING > vw) {
            left = clientX - width - PREVIEW_OFFSET;
        }
        left = Math.min(Math.max(VIEWPORT_PADDING, left), Math.max(VIEWPORT_PADDING, vw - width - VIEWPORT_PADDING));

        let top = clientY + PREVIEW_OFFSET;
        if (top + height + VIEWPORT_PADDING > vh) {
            top = clientY - height - PREVIEW_OFFSET;
        }
        top = Math.min(Math.max(VIEWPORT_PADDING, top), Math.max(VIEWPORT_PADDING, vh - height - VIEWPORT_PADDING));

        previewEl.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
    };

    const unmountAvatars = () => {
        if (avatarBatchTimer !== null) {
            clearTimeout(avatarBatchTimer);
            avatarBatchTimer = null;
        }
        pendingAvatarQueue.clear();
        for (const cleanup of mountedAvatars.values()) cleanup();
        mountedAvatars.clear();
    };

    /** @param {any} row @param {string[]} actors */
    const renderRowAvatars = (row, actors) => {
        if (!rootScope || rootScope.disposed) return;
        const group = doc.createElement("span");
        group.className = "jhs-115-avatar-group";
        for (const name of actors) {
            const slot = doc.createElement("span");
            slot.className = "jhs-115-avatar";
            const url = readCachedAvatar(name) || "";
            if (url) {
                const img = doc.createElement("img");
                img.src = url;
                img.alt = name;
                img.loading = "lazy";
                img.addEventListener("error", () => {
                    img.remove();
                    slot.append(createFallbackAvatarSvg(doc));
                });
                slot.append(img);
            } else {
                slot.append(createFallbackAvatarSvg(doc));
            }
            group.append(slot);
        }
        mountedAvatars.get(row.key)?.();
        mountedAvatars.set(row.key, hostAdapter.insertRowAvatar(row, group));
    };

    const flushPendingAvatars = async () => {
        if (avatarBatchTimer !== null) {
            clearTimeout(avatarBatchTimer);
            avatarBatchTimer = null;
        }
        if (!pendingAvatarQueue.size || !rootScope || rootScope.disposed) return;
        const items = [...pendingAvatarQueue.values()].flat();
        pendingAvatarQueue.clear();

        /** @type {Set<string>} */
        const missingNames = new Set();
        for (const { actors } of items) {
            for (const name of actors) {
                if (readCachedAvatar(name) !== undefined) continue;
                const summary = summaryService?.getAvatar?.(name);
                if (summary?.url) {
                    writeCachedAvatar(name, summary.url);
                } else {
                    missingNames.add(name);
                }
            }
        }

        if (missingNames.size && typeof avatarAdapter?.searchAvatars === "function") {
            const nameList = [...missingNames];
            try {
                const urls = await avatarAdapter.searchAvatars(nameList, { scope: rootScope });
                const urlList = Array.isArray(urls) ? urls : [];
                for (const name of nameList) {
                    const matched = matchAvatarUrl(urlList, name);
                    writeCachedAvatar(name, matched);
                }
            } catch (error) {
                logger?.debug?.("[one115-web] gfriends avatar batch lookup failed", error);
                for (const name of nameList) {
                    if (readCachedAvatar(name) === undefined) writeCachedAvatar(name, "");
                }
            }
        } else {
            for (const name of missingNames) writeCachedAvatar(name, "");
        }

        if (!rootScope || rootScope.disposed) return;
        if (!settings.enable115WebActressAvatar) return;
        const viewMode = hostAdapter.detectViewMode();
        if (viewMode === "grid-or-unsupported" || viewMode === "cloud-download") return;
        const liveRows = new Map(hostAdapter.listVisibleRows().map((/** @type {any} */ r) => [r.key, r.rowEl]));
        for (const { row, actors } of items) {
            if (!row?.rowEl?.isConnected || liveRows.get(row.key) !== row.rowEl) continue;
            renderRowAvatars(row, actors);
        }
    };

    const syncAvatars = () => {
        const viewMode = hostAdapter.detectViewMode();
        if (!settings.enable115WebActressAvatar || viewMode === "grid-or-unsupported" || viewMode === "cloud-download") {
            unmountAvatars();
            return;
        }
        const rows = hostAdapter.listVisibleRows();
        const activeKeys = new Set();
        for (const row of rows) {
            if (!row.isFolder || !isPureActorFolderName(row.name)) continue;
            activeKeys.add(row.key);
            if (mountedAvatars.has(row.key) || pendingAvatarQueue.has(row.key)) continue;
            const actors = splitActorFolderNames(row.name);
            if (!actors.length) continue;
            pendingAvatarQueue.set(row.key, [{ row, actors }]);
        }
        for (const [key, cleanup] of mountedAvatars) {
            if (!activeKeys.has(key)) {
                cleanup();
                mountedAvatars.delete(key);
            }
        }
        if (pendingAvatarQueue.size && avatarBatchTimer === null) {
            avatarBatchTimer = setTimeout(() => {
                void flushPendingAvatars();
            }, AVATAR_BATCH_DELAY_MS);
        }
    };

    const syncAll = () => {
        clearInfoCardTitles();
        const viewMode = hostAdapter.detectViewMode();
        if (viewMode === "grid-or-unsupported" || viewMode === "cloud-download") {
            unmountAvatars();
            removePreviewOverlay();
            return;
        }
        syncAvatars();
        if (!settings.enable115WebCoverHover) removePreviewOverlay();
    };

    /** @param {Event} event */
    const onPointerOver = (event) => {
        if (!settings.enable115WebCoverHover || !rootScope || rootScope.disposed) return;
        const target = /** @type {Element | null} */ (event.target);
        const match = target?.closest?.(PREVIEW_TARGET_SELECTOR) ?? null;
        if (!match) return;
        const previewUrl = match.getAttribute("data-jhs-preview-url") || match.getAttribute("data-jhs-115-preview") || "";
        if (!previewUrl) return;
        clearInfoCardTitles();
        if (previewTarget === match) return;
        hidePreview();
        previewTarget = match;
        const pointer = /** @type {MouseEvent} */ (event);
        lastPointerX = Number(pointer.clientX) || 0;
        lastPointerY = Number(pointer.clientY) || 0;
        previewTimer = setTimeout(() => {
            if (!rootScope || rootScope.disposed || previewTarget !== match) return;
            const overlay = ensurePreviewOverlay();
            if (previewImg) previewImg.src = previewUrl;
            positionPreview(lastPointerX, lastPointerY);
            overlay.classList.add("is-visible");
        }, PREVIEW_HOVER_DELAY_MS);
    };

    /** @param {Event} event */
    const onPointerMove = (event) => {
        if (!previewTarget) return;
        const pointer = /** @type {MouseEvent} */ (event);
        lastPointerX = Number(pointer.clientX) || 0;
        lastPointerY = Number(pointer.clientY) || 0;
        if (previewEl?.classList.contains("is-visible")) {
            positionPreview(lastPointerX, lastPointerY);
        }
    };

    /** @param {Event} event */
    const onPointerOut = (event) => {
        if (!previewTarget) return;
        const related = /** @type {Node | null} */ ((/** @type {MouseEvent} */ (event)).relatedTarget ?? null);
        if (related && previewTarget.contains(related)) return;
        hidePreview();
    };

    /** @param {Record<string, any>} nextSettings */
    const applySettings = (nextSettings) => {
        settings = nextSettings ?? {};
        syncAll();
    };

    const destroy = () => {
        unmountAvatars();
        removePreviewOverlay();
        rootScope?.dispose();
        rootScope = null;
        releaseStyles();
        releaseStyles = () => {};
    };

    const start = () => {
        if (rootScope && !rootScope.disposed) return;
        rootScope = new LifecycleScope("one115-web:avatar-preview");
        releaseStyles = ensureOne115WebStyles(doc);
        settings = getSettings?.() ?? {};
        syncAll();

        rootScope.listen(doc, "pointerover", onPointerOver, true);
        rootScope.listen(doc, "pointermove", onPointerMove, true);
        rootScope.listen(doc, "pointerout", onPointerOut, true);
        rootScope.listen(doc, "pointerdown", hidePreview, true);
        rootScope.listen(doc, "mousedown", hidePreview, true);
        rootScope.listen(doc, "wheel", hidePreview, { capture: true, passive: true });
        rootScope.listen(doc, "scroll", hidePreview, { capture: true, passive: true });
        if (win) {
            rootScope.listen(win, "wheel", hidePreview, { passive: true });
            rootScope.listen(win, "scroll", hidePreview, { passive: true });
            rootScope.listen(win, "pagehide", destroy);
        }

        hostAdapter.observeViewAndRows(() => {
            if (!rootScope || rootScope.disposed) return;
            syncAll();
        }, rootScope);
    };

    return Object.freeze({
        start,
        refresh: syncAll,
        applySettings,
        flushPendingAvatars,
        destroy,
    });
}
