// @ts-check

import { getIcon } from "../../core/icons.js";
import { ONE115_VIDEO_EXTENSIONS } from "../../core/one-one-five-file-identity.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { ensureOne115WebStyles } from "./styles.js";

const VIDEO_EXT_SET = new Set(ONE115_VIDEO_EXTENSIONS);

/** Build a pure-DOM play icon SVG matching the native hover action bar weight.
 * @param {Document} doc
 * @returns {Node | null}
 */
function createPlayIcon(doc) {
    const Parser = doc.defaultView?.DOMParser ?? globalThis.DOMParser;
    if (typeof Parser !== "function") return null;
    try {
        const markup = getIcon("play").replace(/>\s+</g, "><");
        const parsed = new Parser().parseFromString(markup, "image/svg+xml");
        const svgEl = parsed?.documentElement;
        if (!svgEl || svgEl.tagName.toLowerCase() !== "svg") return null;
        return doc.importNode(svgEl, true);
    } catch {
        return null;
    }
}

/** Build official 115vod playback URL fallback.
 * @param {string} [pickCode]
 * @returns {string}
 */
function buildOfficialVodFallbackUrl(pickCode) {
    return pickCode
        ? `https://115vod.com/?pickcode=${encodeURIComponent(pickCode)}`
        : "https://115vod.com/";
}

/**
 * Create the inline PotPlayer button controller for 115.com video rows.
 * Zero 115 API calls happen during list rendering; pickCode resolves lazily on click.
 * @param {{
 *   hostAdapter: any,
 *   offline: { listDirectory: (provider: string, cid: string, options: { offset: number, limit: number, scope?: any }) => Promise<any> },
 *   matchService: { resolvePlayAction: (match: Record<string, any>, options?: Record<string, any>) => Promise<any> },
 *   getSettings: () => Record<string, any>,
 *   clipboard?: { writeRaw?: (value: unknown) => Promise<boolean> },
 *   openFallbackUrl?: (url: string) => void,
 *   onNotify?: (message: string, options?: { kind?: string, fallbackUrl?: string, fallbackAction?: () => void }) => void,
 *   accountId?: string,
 *   doc?: Document,
 *   win?: Window | null,
 *   logger?: { debug?: (...args: unknown[]) => void, warn?: (...args: unknown[]) => void } | null,
 * }} deps
 */
export function createOne115InlinePotPlayerController(deps) {
    const {
        hostAdapter,
        offline,
        matchService,
        getSettings,
        clipboard,
        openFallbackUrl,
        onNotify,
        accountId = "",
        doc = globalThis.document,
        win = doc?.defaultView ?? null,
        logger = null,
    } = deps;

    /** @type {LifecycleScope | null} */
    let rootScope = null;
    /** @type {() => void} */
    let releaseStyles = () => {};
    /** @type {Map<string, { cleanup: () => void, rowEl: Element, btn: HTMLButtonElement }>} */
    const mounted = new Map();

    const triggerFallback = (/** @type {string} */ url) => {
        if (typeof openFallbackUrl === "function") {
            openFallbackUrl(url);
        } else if (win?.open) {
            win.open(url, "_blank", "noopener,noreferrer");
        }
    };

    /** @param {any} row @param {HTMLButtonElement} btn */
    const handlePlayClick = async (row, btn) => {
        if (btn.getAttribute("aria-busy") === "true") return;
        btn.setAttribute("aria-busy", "true");
        btn.disabled = true;
        const actionScope = rootScope;
        let fallbackUrl = buildOfficialVodFallbackUrl("");
        try {
            const resolved = await hostAdapter.resolveRowPickCode(row, { offline, scope: actionScope });
            if (!resolved?.ok || !resolved.pickCode) {
                const message = resolved?.message || "未定位到该文件播放码，已回退官方网页播放";
                onNotify?.(message, {
                    kind: "warning",
                    fallbackUrl,
                    fallbackAction: () => triggerFallback(fallbackUrl),
                });
                return;
            }
            fallbackUrl = buildOfficialVodFallbackUrl(resolved.pickCode);
            const settings = getSettings?.() ?? {};
            const mode = typeof settings.oneOneFivePlayerMode === "string" && settings.oneOneFivePlayerMode
                ? settings.oneOneFivePlayerMode
                : "potplayer";
            const match = {
                fileId: row.fileId,
                folderId: row.parentFolderId,
                pickCode: resolved.pickCode,
                name: row.name,
                accountId,
            };
            const mobile = Boolean(win && Number(win.innerWidth) > 0 && Number(win.innerWidth) < 768);
            const action = await matchService.resolvePlayAction(match, {
                mode,
                mobile,
                scope: actionScope,
                clipboard,
                userAgent: win?.navigator?.userAgent,
            });
            if (action?.fallbackHref) fallbackUrl = action.fallbackHref;
            if (action?.ok && action.kind === "href" && action.href) {
                triggerFallback(action.href);
                return;
            }
            if (action?.ok && action.kind === "clipboard") {
                onNotify?.("已复制 PotPlayer 播放命令", { kind: "success", fallbackUrl });
                if (action.launchHref && typeof openFallbackUrl === "function") {
                    openFallbackUrl(action.launchHref);
                }
                return;
            }
            onNotify?.("外部播放启动失败，已提供官方 115vod 网页播放回退", {
                kind: "warning",
                fallbackUrl,
                fallbackAction: () => triggerFallback(fallbackUrl),
            });
        } catch (error) {
            logger?.warn?.("[one115-web] inline PotPlayer action failed", error);
            onNotify?.("播放解析失败，已提供官方 115vod 网页播放回退", {
                kind: "warning",
                fallbackUrl,
                fallbackAction: () => triggerFallback(fallbackUrl),
            });
        } finally {
            btn.removeAttribute("aria-busy");
            btn.disabled = false;
        }
    };

    const unmountAll = () => {
        for (const entry of mounted.values()) entry.cleanup();
        mounted.clear();
    };

    const syncButtons = () => {
        const viewMode = hostAdapter.detectViewMode();
        if (viewMode === "grid-or-unsupported" || viewMode === "cloud-download") {
            unmountAll();
            return;
        }
        const rows = hostAdapter.listVisibleRows();
        const activeKeys = new Set();
        for (const row of rows) {
            if (row.isFolder || !VIDEO_EXT_SET.has(String(row.ext || "").toLowerCase())) continue;
            activeKeys.add(row.key);
            const existing = mounted.get(row.key);
            if (existing?.btn?.isConnected && existing.rowEl === row.rowEl) continue;
            if (existing) {
                existing.cleanup();
                mounted.delete(row.key);
            }
            const btn = doc.createElement("button");
            btn.type = "button";
            btn.className = "jhs-115-potplayer-btn";
            const icon = createPlayIcon(doc);
            if (icon) btn.append(icon);
            btn.append(doc.createTextNode("PotPlayer"));
            btn.setAttribute("aria-label", `使用 PotPlayer 播放 ${row.name}`);
            btn.addEventListener("click", (event) => {
                event.preventDefault();
                event.stopPropagation();
                void handlePlayClick(row, btn);
            });
            const cleanup = hostAdapter.insertInlinePotPlayer(row, btn);
            mounted.set(row.key, { cleanup, rowEl: row.rowEl, btn });
        }
        for (const [key, entry] of mounted) {
            if (!activeKeys.has(key)) {
                entry.cleanup();
                mounted.delete(key);
            }
        }
    };

    const start = () => {
        if (rootScope && !rootScope.disposed) return;
        rootScope = new LifecycleScope("one115-web:inline-potplayer");
        releaseStyles = ensureOne115WebStyles(doc);
        syncButtons();
        let scheduled = false;
        const scheduleSync = () => {
            if (scheduled || !rootScope || rootScope.disposed) return;
            scheduled = true;
            queueMicrotask(() => {
                scheduled = false;
                if (!rootScope || rootScope.disposed) return;
                syncButtons();
            });
        };
        hostAdapter.observeViewAndRows(scheduleSync, rootScope);
        // Host SPA can replace a row DOM node while keeping the same data-file-id key.
        if (doc?.body) {
            rootScope.observe(doc.body, scheduleSync, { childList: true, subtree: true });
        }
    };

    const destroy = () => {
        unmountAll();
        rootScope?.dispose();
        rootScope = null;
        releaseStyles();
        releaseStyles = () => {};
    };

    return Object.freeze({
        start,
        refresh: syncButtons,
        destroy,
    });
}
