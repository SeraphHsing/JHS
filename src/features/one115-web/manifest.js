// @ts-check

import { defineFeature } from "../../contracts/manifests.js";
import { PORT, REGISTRY, SERVICE } from "../../contracts/tokens.js";
import { openOwnedDialog } from "../../core/dialog-shell.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { createObjectUrlPool } from "../../core/object-url-pool.js";
import { redactSensitiveXmlTags } from "../../core/one-one-five-diagnostic-redact.js";
import { extractLocal115Code } from "../../core/one-one-five-organize-rules.js";
import { classifyOne15Frame } from "../../core/site-context.js";
import { open115FolderPicker } from "../../ui/detail/one115-folder-picker.js";
import {
    buildExternalJumpUrls,
    openSafeExternalUrl,
    runScreenshotsActionForRow,
    runTrailerActionForRow,
    openSubtitleWorkflowForRow,
    uploadCompanionCoverForRow,
} from "./asset-and-jump-actions.js";
import { createOne115AvatarAndPreviewController } from "./avatar-and-preview-controller.js";
import { createOne115ContextMenuController } from "./context-menu-controller.js";
import { createOne115InfoCardController, createRateLimitNotifier } from "./info-card-controller.js";
import { createOne115InlinePotPlayerController } from "./inline-potplayer-controller.js";
import { runOne15MoveWorkflow } from "./move-workflow.js";
import { createOne115PublicMetaLoader } from "./public-meta-loader.js";
import {
    DEFAULT_MAIN_SETTINGS_URL,
    ONE115_WEB_POPOVER_STYLE_ID,
    ONE115_WEB_POPOVER_STYLES,
    createOne115QuickSettingsPopover,
    resolveMainSiteSettingsUrl,
} from "./quick-settings-popover.js";
import {
    buildRenameComparePlan,
    copyRenameCompareText,
    executeRenamePlan,
    exportRenameCompareTxt,
    renderRenameCompareDialogContent,
} from "./rename-compare-dialog.js";
import { open115SmartActorArchiveDialog } from "./smart-actor-archive-dialog.js";
import { ONE115_WEB_STYLE_ID, ONE115_WEB_STYLES } from "./styles.js";
import { open115TemplateOrganizeDialog } from "./template-organize-dialog.js";

const POTPLAYER_CLIPBOARD_URI = "potplayer:///clipboard";
const FC2_CODE_PATTERN = /^FC2[-_\s]*PPV[-_\s]*(\d+)$/i;
const SETTINGS_REFETCH_THROTTLE_MS = 300;

/** @param {any} integrations @param {string} id @param {any} logger */
function tryGetAdapter(integrations, id, logger) {
    if (typeof integrations?.getAdapter !== "function") return null;
    try {
        return integrations.getAdapter(id) ?? null;
    } catch (error) {
        logger?.debug?.(`[one115-web] integration adapter unavailable: ${id}`, error);
        return null;
    }
}

/** Wrap StylePort.register so repeated mounts or dialogs never throw Duplicate style.
 * @param {Document | null | undefined} doc
 * @param {{register?: (id: string, css: string) => () => void} | null | undefined} styles
 */
function createIdempotentStyleRegistrar(doc, styles) {
    const registerFn = styles?.register;
    if (!styles || typeof registerFn !== "function") return null;
    return {
        /** @param {string} id @param {string} css */
        register(id, css) {
            if (doc?.getElementById?.(id)) return () => {};
            return registerFn.call(styles, id, css);
        },
    };
}

/** Read domUi.jquery without triggering the getter error when jqueryRuntime is null.
 * @param {any} domUi
 */
function resolveSafeJquery(domUi) {
    if (!domUi || domUi.jqueryRuntime === null) return undefined;
    return typeof domUi.jquery === "function" ? domUi.jquery : undefined;
}

/** @param {unknown} value @returns {string} */
function normalizeSafeHttpsUrl(value) {
    const raw = String(value ?? "").trim();
    if (!raw) return "";
    try {
        const parsed = new URL(raw);
        return parsed.protocol === "https:" ? parsed.href : "";
    } catch {
        return "";
    }
}

/** Extract the first safe HTTPS stream URL from DMM preview sources (object map or array).
 * @param {unknown} sources
 * @returns {string}
 */
function extractTrailerStreamUrl(sources) {
    if (!sources || typeof sources !== "object") return "";
    const candidates = Array.isArray(sources) ? sources : Object.values(sources);
    for (const entry of candidates) {
        const raw = typeof entry === "string" ? entry : entry?.url ?? entry?.src ?? "";
        const safe = normalizeSafeHttpsUrl(raw);
        if (safe) return safe;
    }
    return "";
}

/** @param {any} preview @returns {string} */
function extractTrailerPageUrl(preview) {
    return normalizeSafeHttpsUrl(preview?.pageUrl) || normalizeSafeHttpsUrl(preview?.searchUrl);
}

/** @param {any} rawActors @returns {string[]} */
function normalizeActorNames(rawActors) {
    if (!Array.isArray(rawActors)) return [];
    const result = [];
    const seen = new Set();
    for (const item of rawActors) {
        const name = typeof item === "string" ? item.trim() : String(item?.name ?? "").trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        result.push(name);
    }
    return result;
}

/** Open a native-DOM video dialog for DMM direct trailer playback and release media on close.
 * @param {{doc: Document, dialog: any, jquery: any, win: Window | null, carNum: string, streamUrl: string, pageUrl: string}} options
 */
function openTrailerDialog({ doc, dialog, jquery, win, carNum, streamUrl, pageUrl }) {
    const dialogScope = new LifecycleScope("one115-web:trailer");
    const root = doc.createElement("div");
    root.className = "jhs-115-trailer-dialog jhs-ui";

    const video = doc.createElement("video");
    video.className = "jhs-115-trailer-dialog__video";
    video.setAttribute("controls", "");
    video.setAttribute("preload", "metadata");
    video.setAttribute("src", streamUrl);
    root.append(video);

    dialogScope.addCleanup(() => {
        try { video.pause(); } catch { /* ignore pause errors during teardown */ }
        video.removeAttribute("src");
        try { video.load(); } catch { /* ignore load errors during teardown */ }
    });

    const actions = doc.createElement("div");
    actions.className = "jhs-115-trailer-dialog__actions";
    if (pageUrl) {
        const openPageBtn = doc.createElement("button");
        openPageBtn.type = "button";
        openPageBtn.className = "jhs-btn jhs-btn--secondary";
        openPageBtn.textContent = "打开源站页面";
        openPageBtn.addEventListener("click", () => { openSafeExternalUrl(pageUrl, { windowObj: win }); });
        actions.append(openPageBtn);
    }
    const closeBtn = doc.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "jhs-btn jhs-btn--primary";
    closeBtn.textContent = "关闭";
    closeBtn.addEventListener("click", () => { dialogScope.dispose(); });
    actions.append(closeBtn);
    root.append(actions);

    if (doc.body) {
        root.style.display = "none";
        doc.body.append(root);
    }
    const layerId = openOwnedDialog(guardDialogCloseId(dialog), dialogScope, {
        title: `预告片 — ${carNum}`,
        type: 1,
        content: jquery ? jquery(root) : root,
        root,
        ui: { size: "lg" },
        success: () => { root.style.display = ""; },
        end: () => { root.remove(); },
    });
    if (layerId == null) {
        dialogScope.dispose();
        root.remove();
    }
}

/** Guard dialog.close against null/undefined IDs emitted by dialog-shell cleanup when open() returns null.
 * @param {Pick<import("../../contracts/ports.js").DialogPort, "open" | "close">} dialog
 */
function guardDialogCloseId(dialog) {
    return {
        open: (/** @type {any} */ opts) => dialog.open(opts),
        close: (/** @type {any} */ id) => { if (id != null) return dialog.close(id); },
    };
}

/** Open an owned retry dialog when move workflow finishes with unresolved items.
 * @param {{doc: Document, dialog: any, jquery: any, initialResult: any, onNotify: (msg: string, kind?: string) => void, logger: any}} options
 */
function openMoveRetryDialog({ doc, dialog, jquery, initialResult, onNotify, logger }) {
    let currentResult = initialResult;
    let retrying = false;
    const dialogScope = new LifecycleScope("one115-web:move-retry");
    const root = doc.createElement("div");
    root.className = "jhs-115-move-retry jhs-ui";

    const summary = doc.createElement("p");
    summary.setAttribute("data-jhs-move-retry-summary", "true");
    const warnings = doc.createElement("p");
    warnings.className = "jhs-115-move-retry__warnings";

    const actions = doc.createElement("div");
    actions.className = "jhs-115-move-retry__actions";
    const retryBtn = doc.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "jhs-btn jhs-btn--primary";
    retryBtn.setAttribute("data-jhs-move-retry-btn", "true");
    retryBtn.textContent = "重试未完成项";
    const closeBtn = doc.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "jhs-btn jhs-btn--secondary";
    closeBtn.textContent = "关闭";
    actions.append(closeBtn, retryBtn);

    const renderState = () => {
        const count = Array.isArray(currentResult?.unresolved) ? currentResult.unresolved.length : 0;
        summary.textContent = `${redactSensitiveXmlTags(String(currentResult?.message || `仍有 ${count} 项未完成`))}（未完成 ${count} 项）`;
        const warnText = Array.isArray(currentResult?.warnings)
            ? currentResult.warnings.map((/** @type {unknown} */ w) => redactSensitiveXmlTags(String(w ?? ""))).filter(Boolean).join("\n")
            : "";
        warnings.textContent = warnText;
        warnings.hidden = !warnText;
        retryBtn.disabled = retrying || count === 0 || typeof currentResult?.retryUnresolved !== "function";
    };

    retryBtn.addEventListener("click", async () => {
        if (retrying || typeof currentResult?.retryUnresolved !== "function") return;
        retrying = true;
        retryBtn.disabled = true;
        retryBtn.setAttribute("aria-busy", "true");
        try {
            const next = await currentResult.retryUnresolved();
            currentResult = next;
            if (!next?.unresolved?.length) {
                dialogScope.dispose();
                onNotify(String(next?.message || "未完成项已全部重试成功"), "success");
                return;
            }
            onNotify(String(next?.message || `仍有 ${next.unresolved.length} 项未完成`), "warning");
        } catch (error) {
            logger?.warn?.("[one115-web] move retry failed", error);
            onNotify(`重试失败：${redactSensitiveXmlTags(error instanceof Error ? error.message : String(error ?? "未知错误"))}`, "error");
        } finally {
            retrying = false;
            retryBtn.removeAttribute("aria-busy");
            if (!dialogScope.disposed) renderState();
        }
    });
    closeBtn.addEventListener("click", () => { dialogScope.dispose(); });

    renderState();
    root.append(summary, warnings, actions);

    if (doc.body) {
        root.style.display = "none";
        doc.body.append(root);
    }
    const layerId = openOwnedDialog(guardDialogCloseId(dialog), dialogScope, {
        title: "移动未完成项",
        type: 1,
        content: jquery ? jquery(root) : root,
        root,
        ui: { size: "sm" },
        success: () => { root.style.display = ""; },
        end: () => { root.remove(); },
    });
    if (layerId == null) {
        dialogScope.dispose();
        root.remove();
    }
}

/** @param {any} integrations @param {any} logger */
function createPublicMetaSources(integrations, logger) {
    return Object.freeze({
        async javbus(/** @type {string} */ code, /** @type {{scope?: any}} */ options = {}) {
            const adapter = tryGetAdapter(integrations, "javbus", logger);
            if (typeof adapter?.getDetail !== "function") return null;
            const detail = await adapter.getDetail({ carNum: code }, { scope: options.scope });
            if (!detail) return null;
            return { ...detail, source: "javbus" };
        },
        async javdb(/** @type {string} */ code, /** @type {{scope?: any}} */ options = {}) {
            const adapter = tryGetAdapter(integrations, "javdb", logger);
            if (typeof adapter?.resolveMovie !== "function" || typeof adapter?.getDetail !== "function") return null;
            const resolved = await adapter.resolveMovie({ carNum: code }, { scope: options.scope });
            if (!resolved?.movieId) return null;
            const detail = await adapter.getDetail({ movieId: resolved.movieId, carNum: code }, { scope: options.scope });
            if (!detail) return null;
            const actors = Array.isArray(detail.actors)
                ? detail.actors.map((/** @type {any} */ item) => (typeof item === "string" ? item : String(item?.name ?? "").trim())).filter(Boolean)
                : [];
            return {
                source: "javdb",
                title: detail.title || detail.originalTitle || "",
                coverUrl: detail.coverUrl || "",
                actors,
                date: detail.releaseDate || detail.date || "",
                duration: detail.duration ?? "",
                maker: detail.maker || "",
                series: detail.series || "",
                tags: Array.isArray(detail.tags) ? detail.tags : [],
                sampleImages: Array.isArray(detail.imageUrls) ? detail.imageUrls : [],
            };
        },
        async fc2(/** @type {string} */ code, /** @type {{scope?: any}} */ options = {}) {
            if (!FC2_CODE_PATTERN.test(code)) return null;
            const detailAdapter = tryGetAdapter(integrations, "fc2ppvdb", logger);
            const imagesAdapter = tryGetAdapter(integrations, "fc2content", logger);
            /** @type {Record<string, any> | null} */
            let detail = null;
            /** @type {any[]} */
            let images = [];
            if (typeof detailAdapter?.getDetail === "function") {
                detail = await detailAdapter.getDetail({ carNum: code }, { scope: options.scope });
            }
            let actors = normalizeActorNames(detail?.actors);
            if (!actors.length && typeof detailAdapter?.getPeople === "function") {
                try {
                    const people = await detailAdapter.getPeople({ carNum: code }, { scope: options.scope });
                    actors = normalizeActorNames(people?.actors);
                } catch (error) {
                    logger?.debug?.(`[one115-web] fc2ppvdb getPeople failed for ${code}`, error);
                }
            }
            if (typeof imagesAdapter?.getImages === "function") {
                const fetched = await imagesAdapter.getImages({ carNum: code }, { scope: options.scope });
                images = Array.isArray(fetched) ? fetched : [];
            }
            if (!detail && !images.length) return null;
            const imageUrls = images.map((item) => (typeof item === "string" ? item : String(item?.url ?? ""))).filter(Boolean);
            return {
                source: "fc2",
                title: detail?.title || "",
                coverUrl: detail?.coverUrl || imageUrls[0] || "",
                actors,
                date: detail?.date || "",
                duration: detail?.duration ?? "",
                maker: detail?.maker || "",
                tags: Array.isArray(detail?.tags) ? detail.tags : [],
                sampleImages: imageUrls,
            };
        },
    });
}

/** @param {string} url @param {Document} doc @param {Window | null} win */
function openPotPlayerOrHttpsUrl(url, doc, win) {
    if (url === POTPLAYER_CLIPBOARD_URI) {
        const anchor = doc.createElement("a");
        anchor.href = POTPLAYER_CLIPBOARD_URI;
        anchor.rel = "noopener noreferrer";
        doc.body.append(anchor);
        anchor.click();
        anchor.remove();
        return;
    }
    openSafeExternalUrl(url, { windowObj: win });
}

/** @param {Record<string, any>} row */
function rowToWorkflowItem(row) {
    return {
        id: row.isFolder ? (row.folderCid || row.fileId || "") : (row.fileId || ""),
        fileId: row.isFolder ? "" : String(row.fileId || ""),
        folderId: row.isFolder ? String(row.folderCid || "") : String(row.parentFolderId || ""),
        parentFolderId: String(row.parentFolderId || "0"),
        name: String(row.name || ""),
        isFolder: Boolean(row.isFolder),
        ext: String(row.ext || ""),
    };
}

export default defineFeature({
    id: "one115-web",
    kind: "feature",
    disableable: true,
    sites: ["one115"],
    routes: [],
    startup: "eager",
    requires: [
        PORT.host,
        PORT.style,
        SERVICE.offline,
        SERVICE.storage,
        SERVICE.http,
        SERVICE.translation,
        SERVICE.domUi,
        SERVICE.dialog,
        SERVICE.notifications,
        SERVICE.clipboard,
        SERVICE.screenshot,
        SERVICE.clog,
        REGISTRY.integration,
    ],
    contributes: [],
    providesCommands: [],
    activate: (/** @type {any} */ deps, /** @type {any} */ runtime) => {
        const hostAdapter = deps[PORT.host];
        const styles = deps[PORT.style];
        const offlineBundle = deps[SERVICE.offline];
        const storage = deps[SERVICE.storage];
        const http = deps[SERVICE.http];
        const translation = deps[SERVICE.translation] ?? null;
        const domUi = deps[SERVICE.domUi];
        const dialog = deps[SERVICE.dialog];
        const notifications = deps[SERVICE.notifications];
        const clipboard = deps[SERVICE.clipboard];
        const screenshotService = deps[SERVICE.screenshot];
        const logger = deps[SERVICE.clog];
        const integrations = deps[REGISTRY.integration];
        const scope = runtime.scope;
        const doc = hostAdapter?.document ?? globalThis.document;
        const win = hostAdapter?.window ?? doc?.defaultView ?? globalThis.window;

        const settingsBridge = offlineBundle?.webSettingsBridge ?? null;
        const summaryService = offlineBundle?.webSummary ?? null;
        const offlineApi = offlineBundle?.api ?? null;
        const matchService = offlineBundle?.match ?? null;
        const scrapeService = offlineBundle?.scrape ?? null;
        const actorFolders = offlineBundle?.actorFolders ?? null;
        const folderPins = offlineBundle?.folderPins ?? null;

        if (!hostAdapter || !settingsBridge || !offlineApi) {
            logger?.debug?.("[one115-web] skipped activation due to missing host/bridge/offline dependency");
            return { dispose() {} };
        }

        const safeStyles = createIdempotentStyleRegistrar(doc, styles);
        const safeJquery = resolveSafeJquery(domUi);

        // Hold outer style handles across the entire feature lifetime so child teardown never drops shared CSS.
        if (safeStyles) {
            scope.addCleanup(safeStyles.register(ONE115_WEB_STYLE_ID, ONE115_WEB_STYLES));
            scope.addCleanup(safeStyles.register(ONE115_WEB_POPOVER_STYLE_ID, ONE115_WEB_POPOVER_STYLES));
        }

        const urlPool = createObjectUrlPool({
            onError: (error) => { logger?.debug?.("[one115-web] blob revoke error", error); },
        });
        scope.addCleanup(() => { urlPool.releaseAll(); });

        const notifyMessage = (/** @type {string} */ msg, /** @type {{kind?: string, fallbackUrl?: string, fallbackAction?: () => unknown} | string | undefined} */ opts) => {
            const kind = typeof opts === "string" ? opts : opts?.kind;
            if (kind === "error" || kind === "warning") notifications?.error?.(msg);
            else if (kind === "success") notifications?.ok?.(msg);
            else notifications?.info?.(msg);
            if (opts && typeof opts === "object" && typeof opts.fallbackAction === "function") {
                try {
                    opts.fallbackAction();
                } catch (error) {
                    logger?.debug?.("[one115-web] fallbackAction failed", error);
                }
            }
        };

        const rateLimitNotifier = createRateLimitNotifier({
            onNotify: (msg, kind) => notifyMessage(msg, kind),
        });
        scope.addCleanup(() => { rateLimitNotifier.reset(); });

        const metaLoader = createOne115PublicMetaLoader({
            storage,
            summaryService,
            http,
            sources: createPublicMetaSources(integrations, logger),
            urlPool,
            onRateLimited: (payload) => rateLimitNotifier.notify(payload),
            logger,
        });

        const getMergedSettings = () => {
            try {
                return settingsBridge.getMergedSnapshot?.() ?? {};
            } catch (error) {
                logger?.debug?.("[one115-web] failed to read merged settings", {
                    name: error instanceof Error ? error.name : "Error",
                });
                return {};
            }
        };
        const getAccountId = () => String(matchService?.accountId || "");
        const resolveCurrentAccountId = async (/** @type {any} */ scopeRef) => {
            const live = getAccountId();
            if (live) return live;
            if (typeof offlineApi?.getAccountIdentity === "function") {
                try {
                    const identity = await offlineApi.getAccountIdentity("one115", scopeRef ? { scope: scopeRef } : undefined);
                    return String(identity?.accountId || "").trim();
                } catch (error) {
                    logger?.debug?.("[one115-web] resolveCurrentAccountId failed", error);
                }
            }
            return "";
        };

        /** @type {ReturnType<typeof createOne115QuickSettingsPopover> | null} */
        let quickPopover = null;
        /** @type {ReturnType<typeof createOne115InfoCardController> | null} */
        let infoCardCtrl = null;
        /** @type {ReturnType<typeof createOne115AvatarAndPreviewController> | null} */
        let avatarCtrl = null;
        /** @type {ReturnType<typeof createOne115InlinePotPlayerController> | null} */
        let potPlayerCtrl = null;
        /** @type {ReturnType<typeof createOne115ContextMenuController> | null} */
        let contextMenuCtrl = null;

        const handleMenuAction = async (/** @type {string} */ actionId, /** @type {any[]} */ selectedRows, /** @type {{extra?: any}} */ meta = {}) => {
            const rows = Array.isArray(selectedRows) ? selectedRows : [];
            const primaryRow = rows[0] ?? null;
            const currentCid = hostAdapter.getCurrentCid?.() ?? "0";
            const accountId = getAccountId();
            const merged = getMergedSettings();
            const items = rows.map(rowToWorkflowItem);

            try {
                if (actionId === "move") {
                    const result = await runOne15MoveWorkflow({
                        items,
                        sourceFolderId: currentCid,
                        offline: offlineApi,
                        openFolderPicker: open115FolderPicker,
                        folderPickerOptions: { document: doc, dialog, ui: domUi, styles: safeStyles, jquery: safeJquery, folderPins },
                        settings: merged,
                        expectedAccountId: accountId,
                        scope,
                    });
                    if (result?.unresolved?.length > 0 && typeof result.retryUnresolved === "function") {
                        openMoveRetryDialog({
                            doc,
                            dialog,
                            jquery: safeJquery,
                            initialResult: result,
                            onNotify: notifyMessage,
                            logger,
                        });
                        return;
                    }
                    if (result?.message) notifyMessage(result.message, result.status === "completed" ? "success" : "info");
                    return;
                }
                if (actionId === "organize") {
                    open115TemplateOrganizeDialog({
                        document: doc,
                        offline: offlineApi,
                        settingsBridge,
                        scrape: scrapeService,
                        folderPins,
                        openFolderPicker: open115FolderPicker,
                        items,
                        accountId,
                        currentFolderId: currentCid,
                        dialog,
                        ui: domUi,
                        styles: safeStyles,
                        jquery: safeJquery,
                        scope,
                    });
                    return;
                }
                if (actionId === "smartActor") {
                    const liveAccountId = accountId || await resolveCurrentAccountId(scope);
                    if (!liveAccountId) {
                        notifyMessage("未能确认 115 账号，请登录或刷新后重试", "error");
                        return;
                    }
                    await open115SmartActorArchiveDialog({
                        document: doc,
                        offline: offlineApi,
                        actorFolders,
                        storage,
                        metaResolver: async (code) => {
                            const loaded = await metaLoader.loadMetadata(code, { scope });
                            return loaded?.meta ?? null;
                        },
                        folderPins,
                        openFolderPicker: open115FolderPicker,
                        items,
                        accountId: liveAccountId,
                        currentFolderId: currentCid,
                        actorMatchEnabled: Boolean(merged.enable115ActorFolderMatch),
                        defaultDownloadFolderId: String(merged.oneOneFiveOfflineFolderId ?? "").trim(),
                        rootPath: String(merged.oneOneFiveActorFolderRoot ?? ""),
                        aliasesText: String(merged.oneOneFiveActorAliases ?? ""),
                        openInTab: /** @type {any} */ (win?.GM_openInTab ?? /** @type {any} */ (globalThis).GM_openInTab),
                        mainSiteUrl: resolveMainSiteSettingsUrl(DEFAULT_MAIN_SETTINGS_URL),
                        dialog,
                        ui: domUi,
                        styles: safeStyles,
                        jquery: safeJquery,
                        scope,
                    });
                    return;
                }
                if (actionId === "rename") {
                    const plan = buildRenameComparePlan(items, {
                        template: String(merged.oneOneFiveRenameTemplate || "${code}${suffix}"),
                    });
                    const dialogScope = new LifecycleScope("one115-web:rename-compare");
                    const content = renderRenameCompareDialogContent({
                        document: doc,
                        entries: plan.entries,
                        styles: safeStyles,
                        onCopy: (entries) => copyRenameCompareText(entries, { clipboard: win?.navigator?.clipboard }),
                        onExport: (entries) => exportRenameCompareTxt(entries, { document: doc }),
                        onConfirm: async (selected) => {
                            const result = await executeRenamePlan({
                                entries: selected,
                                offline: offlineApi,
                                expectedAccountId: accountId,
                                scope: dialogScope,
                            });
                            dialogScope.dispose();
                            notifyMessage(`重命名完成：成功 ${result.succeeded.length} 项，失败 ${result.failed.length} 项`, result.failed.length ? "warning" : "success");
                        },
                        onCancel: () => { dialogScope.dispose(); },
                    });
                    if (doc.body) {
                        content.style.display = "none";
                        doc.body.append(content);
                    }
                    const layerId = openOwnedDialog(guardDialogCloseId(dialog), dialogScope, {
                        title: "规范改名对比",
                        type: 1,
                        content: safeJquery ? safeJquery(content) : content,
                        root: content,
                        ui: { size: "md" },
                        success: () => { content.style.display = ""; },
                        end: () => { content.remove(); },
                    });
                    if (layerId == null) {
                        dialogScope.dispose();
                        content.remove();
                    }
                    return;
                }
                if (actionId === "subtitle" && primaryRow) {
                    const result = await openSubtitleWorkflowForRow({
                        row: rowToWorkflowItem(primaryRow),
                        currentCid,
                        accountId,
                        offline: offlineApi,
                        executeCommand: runtime.executeCommand,
                        document: doc,
                        scope,
                    });
                    if (!result.ok && result.reason !== "cancelled") notifyMessage(result.message || "打开字幕直传失败", "warning");
                    return;
                }
                if (actionId === "cover" && primaryRow) {
                    const result = await uploadCompanionCoverForRow({
                        row: rowToWorkflowItem(primaryRow),
                        currentCid,
                        accountId,
                        scrape: scrapeService,
                        resolveRowPickCode: (targetRow, opts) => hostAdapter.resolveRowPickCode(targetRow, opts),
                        offline: offlineApi,
                        document: doc,
                        scope,
                    });
                    notifyMessage(result.ok ? "伴生封面上传完成" : (result.message || "伴生封面上传未完成"), result.ok ? "success" : "warning");
                    return;
                }
                if (actionId === "jump") {
                    const targetUrl = meta.extra?.url
                        || (primaryRow ? buildExternalJumpUrls(extractLocal115Code(primaryRow.name))[0]?.url : "");
                    if (targetUrl) openSafeExternalUrl(targetUrl, { windowObj: win });
                    return;
                }
                if (actionId === "trailer" && primaryRow) {
                    const dmmAdapter = tryGetAdapter(integrations, "dmm", logger);
                    if (!dmmAdapter) {
                        notifyMessage("DMM 预告片适配器不可用", "warning");
                        return;
                    }
                    const trailerResult = await runTrailerActionForRow({
                        row: rowToWorkflowItem(primaryRow),
                        dmm: dmmAdapter,
                        document: doc,
                        notify: (message, fallbackUrl) => {
                            notifyMessage(message, "warning");
                            if (fallbackUrl) openSafeExternalUrl(fallbackUrl, { windowObj: win });
                        },
                        scope,
                    });
                    if (trailerResult?.ok && trailerResult.mode === "direct") {
                        const streamUrl = extractTrailerStreamUrl(trailerResult.preview?.sources);
                        const pageUrl = extractTrailerPageUrl(trailerResult.preview);
                        if (streamUrl) {
                            openTrailerDialog({
                                doc,
                                dialog,
                                jquery: safeJquery,
                                win,
                                carNum: trailerResult.carNum || extractLocal115Code(primaryRow.name) || "预告片",
                                streamUrl,
                                pageUrl,
                            });
                        } else if (pageUrl) {
                            notifyMessage("DMM 未提供直连视频流，已打开源站页面", "info");
                            openSafeExternalUrl(pageUrl, { windowObj: win });
                        } else {
                            notifyMessage("DMM 预告片地址不可用", "warning");
                        }
                    }
                    return;
                }
                if (actionId === "screenshots" && primaryRow) {
                    await runScreenshotsActionForRow({
                        row: rowToWorkflowItem(primaryRow),
                        screenshotService,
                        openImageViewer: (source, options) => domUi.openImageViewer(source, options),
                        settings: merged,
                        document: doc,
                        notify: (message) => notifyMessage(message, "warning"),
                        scope,
                    });
                }
            } catch (error) {
                logger?.warn?.(`[one115-web] menu action failed: ${actionId}`, error);
                notifyMessage(`操作失败：${error instanceof Error ? error.message : "未知错误"}`, "error");
            }
        };

        const mountTopBar = () => {
            if (quickPopover) return;
            quickPopover = createOne115QuickSettingsPopover({
                hostAdapter,
                settingsBridge,
                styles: safeStyles,
                onPreview: (key, value) => {
                    infoCardCtrl?.applySettings?.({ ...getMergedSettings(), [key]: value });
                },
                onNotify: notifyMessage,
                doc,
                win,
                logger,
            });
            try {
                quickPopover.start();
            } catch (error) {
                logger?.debug?.("[one115-web] quick popover start deferred due to settings read failure", {
                    name: error instanceof Error ? error.name : "Error",
                });
            }
        };

        const unmountTopBar = () => {
            quickPopover?.destroy();
            quickPopover = null;
        };

        const dynamicMatchService = matchService
            ? Object.create(matchService, {
                resolvePlayAction: {
                    value: async (/** @type {Record<string, any>} */ match, /** @type {Record<string, any>} */ opts = {}) => {
                        const liveAccountId = String(match?.accountId || "").trim() || await resolveCurrentAccountId(opts?.scope);
                        return matchService.resolvePlayAction(
                            liveAccountId ? { ...match, accountId: liveAccountId } : match,
                            opts,
                        );
                    },
                },
            })
            : null;

        const mountListSurface = () => {
            if (!infoCardCtrl) {
                infoCardCtrl = createOne115InfoCardController({
                    hostAdapter,
                    metaLoader,
                    urlPool,
                    openImageViewer: (source, options) => domUi.openImageViewer(source, options),
                    getSettings: getMergedSettings,
                    translation,
                    copyText: (text) => (
                        typeof clipboard?.writeRaw === "function"
                            ? clipboard.writeRaw(text)
                            : clipboard.copyText("番号", text)
                    ),
                    doc,
                    win,
                    logger,
                    onFeedback: (msg) => notifyMessage(msg, "info"),
                });
                infoCardCtrl.start();
            }
            if (!avatarCtrl) {
                avatarCtrl = createOne115AvatarAndPreviewController({
                    hostAdapter,
                    summaryService,
                    avatarAdapter: tryGetAdapter(integrations, "gfriends", logger),
                    getSettings: getMergedSettings,
                    doc,
                    win,
                    logger,
                });
                avatarCtrl.start();
            }
            if (!potPlayerCtrl && dynamicMatchService) {
                potPlayerCtrl = createOne115InlinePotPlayerController({
                    hostAdapter,
                    offline: offlineApi,
                    matchService: dynamicMatchService,
                    getSettings: getMergedSettings,
                    clipboard,
                    openFallbackUrl: (url) => openPotPlayerOrHttpsUrl(url, doc, win),
                    onNotify: notifyMessage,
                    accountId: getAccountId(),
                    doc,
                    win,
                    logger,
                });
                potPlayerCtrl.start();
            }
            if (!contextMenuCtrl) {
                contextMenuCtrl = createOne115ContextMenuController({
                    hostAdapter,
                    getSettings: getMergedSettings,
                    onAction: handleMenuAction,
                    buildJumpItems: (primaryRow) => {
                        const code = primaryRow ? extractLocal115Code(primaryRow.name) : "";
                        return code ? buildExternalJumpUrls(code) : [];
                    },
                    doc,
                    win,
                    logger,
                });
                contextMenuCtrl.start();
            }
        };

        const unmountListSurface = () => {
            contextMenuCtrl?.destroy();
            contextMenuCtrl = null;
            potPlayerCtrl?.destroy();
            potPlayerCtrl = null;
            avatarCtrl?.destroy();
            avatarCtrl = null;
            infoCardCtrl?.destroy();
            infoCardCtrl = null;
        };

        const applyRole = (/** @type {string} */ role) => {
            if (role === "shell-top") {
                unmountListSurface();
                mountTopBar();
                return;
            }
            if (role === "spa-top") {
                mountTopBar();
                mountListSurface();
                return;
            }
            if (role === "content-frame") {
                unmountTopBar();
                mountListSurface();
                return;
            }
            unmountListSurface();
            unmountTopBar();
        };

        applyRole(classifyOne15Frame(win, doc));

        if (typeof hostAdapter.observeFrameRoleChange === "function") {
            hostAdapter.observeFrameRoleChange((/** @type {{role: string}} */ event) => {
                applyRole(event.role);
            }, scope);
        }

        const buildSettingsState = () => {
            try {
                if (typeof settingsBridge.read === "function") {
                    const snapshot = settingsBridge.read();
                    const merged = snapshot && (snapshot.writable || snapshot.projection)
                        ? { ...(snapshot.writable ?? {}), ...(snapshot.projection ?? {}) }
                        : getMergedSettings();
                    const signature = `${snapshot?.epoch ?? 0}:${snapshot?.seq ?? 0}:${JSON.stringify(merged)}`;
                    return { merged, signature };
                }
                const merged = getMergedSettings();
                return { merged, signature: `0:0:${JSON.stringify(merged)}` };
            } catch (error) {
                logger?.debug?.("[one115-web] failed to read settings bridge", {
                    name: error instanceof Error ? error.name : "Error",
                });
                return null;
            }
        };

        const applyMergedSettings = (/** @type {Record<string, any>} */ merged) => {
            infoCardCtrl?.applySettings(merged);
            avatarCtrl?.applySettings(merged);
            contextMenuCtrl?.applySettings(merged);
            try {
                quickPopover?.refresh();
            } catch (error) {
                logger?.debug?.("[one115-web] quick popover refresh skipped due to settings read failure", {
                    name: error instanceof Error ? error.name : "Error",
                });
            }
        };

        let lastSettingsSignature = buildSettingsState()?.signature ?? "";
        const syncSettingsFromBridge = () => {
            if (scope.disposed) return;
            const next = buildSettingsState();
            if (!next || next.signature === lastSettingsSignature) return;
            lastSettingsSignature = next.signature;
            applyMergedSettings(next.merged);
        };

        let lastRefetchAt = -Infinity;
        /** @type {ReturnType<typeof setTimeout> | null} */
        let refetchTimer = null;
        const clearRefetchTimer = () => {
            if (refetchTimer !== null) {
                const clearFn = typeof win?.clearTimeout === "function" ? win.clearTimeout.bind(win) : clearTimeout;
                clearFn(refetchTimer);
                refetchTimer = null;
            }
        };
        const scheduleSettingsRefetch = () => {
            if (scope.disposed) return;
            const nowMs = Date.now();
            const elapsed = nowMs - lastRefetchAt;
            if (elapsed >= SETTINGS_REFETCH_THROTTLE_MS) {
                lastRefetchAt = nowMs;
                clearRefetchTimer();
                syncSettingsFromBridge();
                return;
            }
            if (refetchTimer !== null) return;
            const scheduleFn = typeof win?.setTimeout === "function" ? win.setTimeout.bind(win) : setTimeout;
            refetchTimer = scheduleFn(() => {
                refetchTimer = null;
                if (scope.disposed) return;
                lastRefetchAt = Date.now();
                syncSettingsFromBridge();
            }, SETTINGS_REFETCH_THROTTLE_MS - elapsed);
        };

        const onWindowRefetch = () => { scheduleSettingsRefetch(); };
        const onVisibilityRefetch = () => {
            if (doc?.visibilityState === "visible") scheduleSettingsRefetch();
        };
        if (win?.addEventListener) {
            win.addEventListener("focus", onWindowRefetch);
            win.addEventListener("pageshow", onWindowRefetch);
            scope.addCleanup(() => {
                win.removeEventListener("focus", onWindowRefetch);
                win.removeEventListener("pageshow", onWindowRefetch);
            });
        }
        if (doc?.addEventListener) {
            doc.addEventListener("visibilitychange", onVisibilityRefetch);
            scope.addCleanup(() => {
                doc.removeEventListener("visibilitychange", onVisibilityRefetch);
            });
        }
        scope.addCleanup(clearRefetchTimer);

        settingsBridge.subscribe(() => {
            const next = buildSettingsState();
            if (!next) return;
            lastSettingsSignature = next.signature;
            applyMergedSettings(next.merged);
        }, scope);

        let disposed = false;
        const dispose = () => {
            if (disposed) return;
            disposed = true;
            clearRefetchTimer();
            rateLimitNotifier.reset();
            unmountListSurface();
            unmountTopBar();
        };
        scope.addCleanup(dispose);

        return { dispose };
    },
});
