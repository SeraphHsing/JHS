// @ts-check

import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { extractLocal115Code } from "../../core/one-one-five-organize-rules.js";
import {
    ONE115_WEB_COVER_WIDTH_DEFAULT,
    ONE115_WEB_COVER_WIDTH_MAX,
    ONE115_WEB_COVER_WIDTH_MIN,
    ONE115_WEB_INFO_MODES,
    ONE115_WEB_INFO_TARGETS,
    ONE115_WEB_STILLS_WIDTH_DEFAULT,
    ONE115_WEB_STILLS_WIDTH_MAX,
    ONE115_WEB_STILLS_WIDTH_MIN,
} from "../../services/resource-settings-service.js";
import { ensureOne115WebStyles } from "./styles.js";

export const MAX_CARD_STILLS = 50;
export const SINGLE_COLUMN_COVER_THRESHOLD = 300;
export const HIGH_RES_STILL_THRESHOLD = 160;
const IO_ROOT_MARGIN = "200px 0px";

/** @param {unknown} value */
function normalizeInfoMode(value) {
    const mode = String(value ?? "off");
    return ONE115_WEB_INFO_MODES.includes(mode) ? mode : "off";
}

/** @param {unknown} value */
function normalizeInfoTarget(value) {
    const target = String(value ?? "all");
    return ONE115_WEB_INFO_TARGETS.includes(target) ? target : "all";
}

/** @param {unknown} value @param {number} fallback @param {number} min @param {number} max */
function normalizeWidth(value, fallback, min, max) {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, Math.round(num)));
}

/** @param {Record<string, any> | null | undefined} settings */
function readNormalizedSettings(settings) {
    return {
        mode: normalizeInfoMode(settings?.oneOneFiveWebInfoMode),
        target: normalizeInfoTarget(settings?.oneOneFiveWebInfoTarget),
        coverWidth: normalizeWidth(
            settings?.oneOneFiveWebCoverWidth,
            ONE115_WEB_COVER_WIDTH_DEFAULT,
            ONE115_WEB_COVER_WIDTH_MIN,
            ONE115_WEB_COVER_WIDTH_MAX,
        ),
        stillsWidth: normalizeWidth(
            settings?.oneOneFiveWebStillsWidth,
            ONE115_WEB_STILLS_WIDTH_DEFAULT,
            ONE115_WEB_STILLS_WIDTH_MIN,
            ONE115_WEB_STILLS_WIDTH_MAX,
        ),
    };
}

/** @param {{isFolder?: boolean}} row @param {string} target */
function matchesTarget(row, target) {
    if (target === "video") return !row.isFolder;
    if (target === "folder") return Boolean(row.isFolder);
    return true;
}

/** @param {Element} root */
function stripTitleAttributes(root) {
    if (root.hasAttribute("title")) root.removeAttribute("title");
    for (const node of root.querySelectorAll("[title]")) node.removeAttribute("title");
}

/** @param {unknown} still @param {boolean} preferHighRes @returns {string} */
function pickStillUrl(still, preferHighRes) {
    if (typeof still === "string") return still;
    if (!still || typeof still !== "object") return "";
    const entry = /** @type {{url?: string, thumbnail?: string | null}} */ (still);
    if (preferHighRes) return entry.url || entry.thumbnail || "";
    return entry.thumbnail || entry.url || "";
}

/** @param {unknown} still @returns {string} */
function pickFullStillUrl(still) {
    if (typeof still === "string") return still;
    if (!still || typeof still !== "object") return "";
    const entry = /** @type {{url?: string, thumbnail?: string | null}} */ (still);
    return entry.url || entry.thumbnail || "";
}

/**
 * Open the local image viewer while keeping ref-counted blob URLs alive until viewer close.
 * Never passes card scope into options.scope so card unmounts cannot break an open viewer.
 * @param {{
 *   openImageViewer: (source: any, options?: Record<string, any>) => any,
 *   urlPool: { retain: (url: string) => string | null, release: (url: string) => boolean },
 *   images: Array<{ url: string, alt?: string }>,
 *   initialViewIndex?: number,
 *   trigger?: Element | null,
 * }} params
 */
export function openLocalViewerWithBlobPool({
    openImageViewer,
    urlPool,
    images,
    initialViewIndex = 0,
    trigger = null,
}) {
    if (typeof openImageViewer !== "function" || !images.length) return null;
    /** @type {string[]} */
    const retained = [];
    const seen = new Set();
    for (const item of images) {
        if (!item?.url || seen.has(item.url)) continue;
        seen.add(item.url);
        if (urlPool?.retain(item.url)) retained.push(item.url);
    }
    let released = false;
    const releaseRetained = () => {
        if (released) return;
        released = true;
        for (const url of retained) urlPool?.release(url);
    };
    const index = Math.min(images.length - 1, Math.max(0, Math.trunc(initialViewIndex) || 0));
    const source = images[index]?.url;
    let session;
    try {
        session = openImageViewer(source, {
            preferLocalDocument: true,
            images,
            initialViewIndex: index,
            imageKind: "photo",
            trigger: trigger || undefined,
        });
    } catch (error) {
        releaseRetained();
        throw error;
    }
    if (!session || typeof session.close !== "function") {
        releaseRetained();
        return session ?? null;
    }
    const originalClose = session.close.bind(session);
    session.close = (/** @type {boolean} */ restoreFocus = true) => {
        try {
            return originalClose(restoreFocus);
        } finally {
            releaseRetained();
        }
    };
    return session;
}

/**
 * Create the 4-mode lazy-loaded info card controller for 115.com list rows.
 * Uses pure DOM APIs (zero innerHTML) and deterministic Blob reference counting.
 * @param {{
 *   hostAdapter: any,
 *   metaLoader: { loadMetadata: (code: string, options?: Record<string, any>) => Promise<{ source: string, meta: Record<string, any> | null }>, resolveImageUrl: (url: string, options?: Record<string, any>) => Promise<string> },
 *   urlPool: { retain: (url: string) => string | null, release: (url: string) => boolean, releaseAll: () => number },
 *   openImageViewer: (source: any, options?: Record<string, any>) => any,
 *   getSettings: () => Record<string, any>,
 *   extractCode?: (name: string) => string,
 *   copyText?: (text: string) => Promise<boolean> | boolean,
 *   doc?: Document,
 *   win?: Window | null,
 *   logger?: { debug?: (...args: unknown[]) => void, warn?: (...args: unknown[]) => void } | null,
 *   onFeedback?: (message: string) => void,
 * }} deps
 */
export function createOne115InfoCardController(deps) {
    const {
        hostAdapter,
        metaLoader,
        urlPool,
        openImageViewer,
        getSettings,
        extractCode = extractLocal115Code,
        copyText,
        doc = globalThis.document,
        win = doc?.defaultView ?? null,
        logger = null,
        onFeedback,
    } = deps;

    /** @type {LifecycleScope | null} */
    let rootScope = null;
    /** @type {IntersectionObserver | null} */
    let observer = null;
    /** @type {() => void} */
    let releaseStyles = () => {};
    let currentSettings = readNormalizedSettings(getSettings?.());
    let renderGeneration = 0;

    /** @type {Map<string, { cleanup: () => void, cardScope: LifecycleScope, cardEl: HTMLElement, ownedUrls: string[], row: any, meta: Record<string, any> }>} */
    const mountedCards = new Map();
    /** @type {Map<Element, any>} */
    const observedRows = new Map();
    /** @type {Set<string>} */
    const loadingKeys = new Set();

    /** @param {string} key */
    const unmountCard = (key) => {
        const entry = mountedCards.get(key);
        if (!entry) return;
        mountedCards.delete(key);
        entry.cardScope.dispose();
        entry.cleanup();
        // Release ONLY card-owned refs so an open lightbox retains its own reference.
        for (const url of entry.ownedUrls) urlPool?.release(url);
    };

    const unmountAllCards = () => {
        renderGeneration += 1;
        loadingKeys.clear();
        for (const key of [...mountedCards.keys()]) unmountCard(key);
        if (observer) {
            for (const el of observedRows.keys()) observer.unobserve(el);
        }
        observedRows.clear();
    };

    /** @param {string} code @param {HTMLElement} badgeEl */
    const handleCopyCode = async (code, badgeEl) => {
        let copied = false;
        try {
            if (typeof copyText === "function") {
                copied = Boolean(await copyText(code));
            } else if (win?.navigator?.clipboard?.writeText) {
                await win.navigator.clipboard.writeText(code);
                copied = true;
            }
        } catch (error) {
            logger?.debug?.("[one115-web] copy code failed", error);
        }
        badgeEl.setAttribute("data-copied", copied ? "true" : "false");
        badgeEl.textContent = copied ? `${code} 已复制` : code;
        onFeedback?.(copied ? `已复制番号 ${code}` : `复制番号失败：${code}`);
        if (win?.setTimeout) {
            win.setTimeout(() => {
                if (!badgeEl.isConnected) return;
                badgeEl.removeAttribute("data-copied");
                badgeEl.textContent = code;
            }, 1500);
        }
    };

    /** @param {any} row @returns {boolean} */
    const isRowStillLive = (row) => {
        if (!row?.key || !row?.rowEl?.isConnected) return false;
        return hostAdapter.listVisibleRows().some((/** @type {any} */ item) => item.key === row.key && item.rowEl === row.rowEl);
    };

    /** @param {any} row @param {Record<string, any>} meta @param {number} generation */
    const renderCard = async (row, meta, generation) => {
        if (!rootScope || rootScope.disposed || generation !== renderGeneration) return;
        const settings = currentSettings;
        if (settings.mode === "off") return;
        const viewMode = hostAdapter.detectViewMode();
        if (viewMode === "grid-or-unsupported" || viewMode === "cloud-download") return;
        if (!isRowStillLive(row)) return;

        /** @type {string[]} */
        const ownedUrls = [];
        const rawCoverUrl = typeof meta.coverUrl === "string" ? meta.coverUrl : "";
        let coverDisplayUrl = "";
        if (rawCoverUrl) {
            const resolved = await metaLoader.resolveImageUrl(rawCoverUrl, {
                scope: rootScope,
                key: `cover:${meta.code || row.key}`,
            });
            const latestMode = hostAdapter.detectViewMode();
            const stillValid = Boolean(
                rootScope
                && !rootScope.disposed
                && generation === renderGeneration
                && currentSettings.mode !== "off"
                && latestMode !== "grid-or-unsupported"
                && latestMode !== "cloud-download"
                && isRowStillLive(row),
            );
            if (!stillValid) {
                if (resolved?.startsWith("blob:")) urlPool?.release(resolved);
                return;
            }
            if (resolved) {
                coverDisplayUrl = resolved;
                if (resolved.startsWith("blob:")) ownedUrls.push(resolved);
            }
        }

        const preferHighRes = settings.stillsWidth >= HIGH_RES_STILL_THRESHOLD;
        const rawStills = settings.mode === "full"
            ? (Array.isArray(meta.sampleImages) && meta.sampleImages.length
                ? meta.sampleImages
                : (Array.isArray(meta.stills) ? meta.stills : []))
                .slice(0, MAX_CARD_STILLS)
            : [];

        /** @type {Array<{ url: string, alt: string }>} */
        const viewerImages = [];
        if (coverDisplayUrl) {
            viewerImages.push({ url: coverDisplayUrl, alt: String(meta.code || meta.title || "") });
        }
        const stillItems = rawStills.map((still, idx) => {
            const displayUrl = pickStillUrl(still, preferHighRes);
            const fullUrl = pickFullStillUrl(still) || displayUrl;
            const viewerIndex = fullUrl ? viewerImages.length : -1;
            if (fullUrl) viewerImages.push({ url: fullUrl, alt: `${meta.code || ""} 剧照 ${idx + 1}` });
            return { displayUrl, fullUrl, viewerIndex };
        }).filter((item) => Boolean(item.displayUrl));

        const cardScope = new LifecycleScope(`one115-web:card:${row.key}`);
        const cardEl = doc.createElement("article");
        cardEl.className = "jhs-115-info-card";
        cardEl.setAttribute("data-mode", settings.mode);
        cardEl.setAttribute("data-single-column", settings.coverWidth >= SINGLE_COLUMN_COVER_THRESHOLD ? "true" : "false");
        cardEl.style.setProperty("--one115-cover-width", `${settings.coverWidth}px`);
        cardEl.style.setProperty("--one115-stills-width", `${settings.stillsWidth}px`);

        // Cover section
        if (coverDisplayUrl) {
            const coverWrap = doc.createElement("div");
            coverWrap.className = "jhs-115-info-card__cover";
            const coverImg = doc.createElement("img");
            coverImg.src = coverDisplayUrl;
            coverImg.alt = String(meta.code || meta.title || "");
            coverImg.loading = "lazy";
            coverImg.setAttribute("data-jhs-preview-url", coverDisplayUrl);
            cardScope.listen(coverImg, "error", () => {
                coverWrap.remove();
            });
            coverImg.addEventListener("click", (event) => {
                event.preventDefault();
                event.stopPropagation();
                try {
                    openLocalViewerWithBlobPool({
                        openImageViewer,
                        urlPool,
                        images: viewerImages,
                        initialViewIndex: 0,
                        trigger: coverImg,
                    });
                } catch (error) {
                    logger?.warn?.("[one115-web] failed to open local image viewer", error);
                }
            });
            coverWrap.append(coverImg);
            cardEl.append(coverWrap);
        }

        // Body section
        const body = doc.createElement("div");
        body.className = "jhs-115-info-card__body";
        const header = doc.createElement("div");
        header.className = "jhs-115-info-card__header";

        const code = String(meta.code || extractCode(row.name) || "").trim();
        if (code) {
            const codeBtn = doc.createElement("button");
            codeBtn.type = "button";
            codeBtn.className = "jhs-115-info-card__code";
            codeBtn.setAttribute("aria-label", `复制番号 ${code}`);
            codeBtn.textContent = code;
            codeBtn.addEventListener("click", (event) => {
                event.preventDefault();
                event.stopPropagation();
                void handleCopyCode(code, codeBtn);
            });
            codeBtn.addEventListener("keydown", (event) => {
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    event.stopPropagation();
                    void handleCopyCode(code, codeBtn);
                }
            });
            header.append(codeBtn);
        }
        body.append(header);

        const titleText = String(meta.titleZh || meta.title || "").trim();
        if (titleText) {
            const titleEl = doc.createElement("h4");
            titleEl.className = "jhs-115-info-card__title";
            titleEl.textContent = titleText;
            body.append(titleEl);
        }

        if (settings.mode === "standard" || settings.mode === "full") {
            const metaLine = doc.createElement("div");
            metaLine.className = "jhs-115-info-card__meta";
            for (const value of [meta.date, meta.duration, meta.director, meta.maker || meta.publisher, meta.series]) {
                if (!value) continue;
                const span = doc.createElement("span");
                span.textContent = String(value);
                metaLine.append(span);
            }
            if (metaLine.childNodes.length) body.append(metaLine);

            if (Array.isArray(meta.actors) && meta.actors.length) {
                const actorWrap = doc.createElement("div");
                actorWrap.className = "jhs-115-info-card__actors";
                for (const actor of meta.actors) {
                    const chip = doc.createElement("span");
                    chip.className = "jhs-115-info-card__chip";
                    chip.textContent = String(actor);
                    actorWrap.append(chip);
                }
                body.append(actorWrap);
            }

            if (Array.isArray(meta.tags) && meta.tags.length) {
                const tagWrap = doc.createElement("div");
                tagWrap.className = "jhs-115-info-card__tags";
                for (const tag of meta.tags) {
                    const chip = doc.createElement("span");
                    chip.className = "jhs-115-info-card__chip";
                    chip.textContent = String(tag);
                    tagWrap.append(chip);
                }
                body.append(tagWrap);
            }
        }

        if (settings.mode === "full" && stillItems.length) {
            const stillsGrid = doc.createElement("div");
            stillsGrid.className = "jhs-115-info-card__stills";
            for (const item of stillItems) {
                const wrap = doc.createElement("div");
                wrap.className = "jhs-115-info-card__still";
                const img = doc.createElement("img");
                img.src = item.displayUrl;
                img.alt = `${code || ""} 剧照`;
                img.loading = "lazy";
                img.setAttribute("data-jhs-preview-url", item.fullUrl);
                cardScope.listen(img, "error", () => {
                    wrap.remove();
                    if (!stillsGrid.children.length) stillsGrid.remove();
                });
                img.addEventListener("click", (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    try {
                        openLocalViewerWithBlobPool({
                            openImageViewer,
                            urlPool,
                            images: viewerImages,
                            initialViewIndex: item.viewerIndex >= 0 ? item.viewerIndex : 0,
                            trigger: img,
                        });
                    } catch (error) {
                        logger?.warn?.("[one115-web] failed to open local image viewer", error);
                    }
                });
                wrap.append(img);
                stillsGrid.append(wrap);
            }
            body.append(stillsGrid);
        }

        stripTitleAttributes(cardEl);
        cardEl.append(body);

        const finalMode = hostAdapter.detectViewMode();
        if (
            !rootScope
            || rootScope.disposed
            || generation !== renderGeneration
            || currentSettings.mode === "off"
            || finalMode === "grid-or-unsupported"
            || finalMode === "cloud-download"
            || !isRowStillLive(row)
        ) {
            cardScope.dispose();
            for (const url of ownedUrls) urlPool?.release(url);
            return;
        }
        unmountCard(row.key);
        const cleanup = hostAdapter.insertRowInfoCard(row, cardEl);
        mountedCards.set(row.key, { cleanup, cardScope, cardEl, ownedUrls, row, meta });
    };

    /** @param {any} row @param {number} generation */
    const loadRowCard = async (row, generation) => {
        if (!row?.key || mountedCards.has(row.key) || loadingKeys.has(row.key)) return;
        const code = String(extractCode(row.name) || "").trim();
        if (!code) return;
        loadingKeys.add(row.key);
        try {
            const result = await metaLoader.loadMetadata(code, { scope: rootScope });
            if (!result?.meta || !rootScope || rootScope.disposed || generation !== renderGeneration) return;
            await renderCard(row, { code, ...result.meta }, generation);
        } catch (error) {
            logger?.debug?.(`[one115-web] info card load failed for ${code}`, error);
        } finally {
            loadingKeys.delete(row.key);
        }
    };

    const ensureObserver = () => {
        if (observer) return observer;
        const IO = globalThis.IntersectionObserver ?? /** @type {any} */ (win)?.IntersectionObserver;
        if (typeof IO !== "function") return null;
        observer = new IO((entries) => {
            const generation = renderGeneration;
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                const row = observedRows.get(entry.target);
                if (!row) continue;
                observer?.unobserve(entry.target);
                observedRows.delete(entry.target);
                void loadRowCard(row, generation);
            }
        }, { rootMargin: IO_ROOT_MARGIN });
        return observer;
    };

    const syncRows = () => {
        if (!rootScope || rootScope.disposed) return;
        const viewMode = hostAdapter.detectViewMode();
        if (currentSettings.mode === "off" || viewMode === "grid-or-unsupported" || viewMode === "cloud-download") {
            unmountAllCards();
            return;
        }
        const rows = hostAdapter.listVisibleRows();
        const activeKeys = new Set();
        const activeObserver = ensureObserver();
        const generation = renderGeneration;

        for (const row of rows) {
            if (!matchesTarget(row, currentSettings.target)) continue;
            const code = String(extractCode(row.name) || "").trim();
            if (!code) continue;
            activeKeys.add(row.key);
            if (mountedCards.has(row.key) || loadingKeys.has(row.key)) continue;
            if (activeObserver) {
                if (!observedRows.has(row.rowEl)) {
                    observedRows.set(row.rowEl, row);
                    activeObserver.observe(row.rowEl);
                }
            } else {
                void loadRowCard(row, generation);
            }
        }

        for (const key of [...mountedCards.keys()]) {
            if (!activeKeys.has(key)) unmountCard(key);
        }
    };

    /** @param {Record<string, any>} nextSettings */
    const applySettings = (nextSettings) => {
        currentSettings = readNormalizedSettings(nextSettings);
        unmountAllCards();
        syncRows();
    };

    const destroy = () => {
        unmountAllCards();
        observer?.disconnect();
        observer = null;
        rootScope?.dispose();
        rootScope = null;
        releaseStyles();
        releaseStyles = () => {};
        // Do not call urlPool.releaseAll(): an open preferLocalDocument lightbox owns its ref until session.close().
    };

    const start = () => {
        if (rootScope && !rootScope.disposed) return;
        rootScope = new LifecycleScope("one115-web:info-cards");
        releaseStyles = ensureOne115WebStyles(doc);
        currentSettings = readNormalizedSettings(getSettings?.());
        syncRows();
        hostAdapter.observeViewAndRows((/** @type {{mode: string, modeChanged: boolean, cidChanged: boolean}} */ event) => {
            if (!rootScope || rootScope.disposed) return;
            if (event.mode === "grid-or-unsupported" || event.mode === "cloud-download") {
                unmountAllCards();
                return;
            }
            if (event.modeChanged || event.cidChanged) {
                unmountAllCards();
            }
            syncRows();
        }, rootScope);
        if (win) {
            const onPageHide = () => destroy();
            win.addEventListener("pagehide", onPageHide);
            rootScope.addCleanup(() => win.removeEventListener("pagehide", onPageHide));
        }
    };

    return Object.freeze({
        start,
        refresh: syncRows,
        applySettings,
        destroy,
    });
}
