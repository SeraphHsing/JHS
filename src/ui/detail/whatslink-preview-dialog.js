// @ts-check

import { openOwnedDialog } from "../../core/dialog-shell.js";
import { createImageViewer } from "../../core/image-viewer.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import {
    classifyWhatsLinkError,
    formatWhatsLinkBytes,
    formatWhatsLinkFileType,
    isWhatsLinkSupportedResource,
} from "../../core/whatslink-protocol.js";

export const WHATSLINK_PREVIEW_STYLE_ID = "jhs-whatslink-preview-ui";

const PRIVACY_NOTICE_TEXT = "仅向 whatslink.info 匿名提交最小磁力指纹（不含文件名与 Tracker）";

export const WHATSLINK_PREVIEW_STYLES = `
.jhs-whatslink-root {
    display: flex;
    flex-direction: column;
    gap: var(--jhs-space-3);
    padding: var(--jhs-space-4);
    box-sizing: border-box;
    min-width: 0;
    background: var(--jhs-surface);
    color: var(--jhs-text);
    font-family: var(--jhs-font);
    font-size: var(--jhs-font-size-sm);
    line-height: var(--jhs-line-height-ui);
    overflow-wrap: anywhere;
}
.jhs-whatslink-root--pending {
    display: none;
}
.jhs-whatslink-btn {
    white-space: nowrap;
}
.jhs-whatslink-btn--compact {
    padding-inline: var(--jhs-space-2);
}
.jhs-whatslink-eyebrow {
    margin: 0;
    font-size: var(--jhs-font-size-xs);
    font-weight: var(--jhs-font-weight-semibold);
    color: var(--jhs-text-muted);
    letter-spacing: 0.04em;
}
.jhs-whatslink-title {
    margin: 0;
    font-size: var(--jhs-font-size-lg);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
    color: var(--jhs-text);
    overflow-wrap: anywhere;
}
.jhs-whatslink-loading {
    display: flex;
    align-items: center;
    gap: var(--jhs-space-3);
    padding: var(--jhs-space-3) var(--jhs-space-4);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-md);
    background: var(--jhs-surface-2);
}
.jhs-whatslink-spinner {
    flex: 0 0 auto;
    width: var(--jhs-space-5);
    height: var(--jhs-space-5);
    border: 2px solid var(--jhs-border);
    border-top-color: var(--jhs-accent);
    border-radius: var(--jhs-radius-pill);
    box-sizing: border-box;
    animation: jhs-whatslink-spin 0.8s linear infinite;
}
@keyframes jhs-whatslink-spin {
    to {
        transform: rotate(360deg);
    }
}
.jhs-whatslink-loading__text {
    margin: 0;
    font-size: var(--jhs-font-size-md);
    font-weight: var(--jhs-font-weight-semibold);
    color: var(--jhs-text);
}
.jhs-whatslink-privacy {
    margin: 0;
    padding: var(--jhs-space-2) var(--jhs-space-3);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-accent-tint);
    color: var(--jhs-accent-text);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-whatslink-note {
    margin: 0;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-whatslink-card {
    display: flex;
    flex-direction: column;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-3) var(--jhs-space-4);
    border-radius: var(--jhs-radius-md);
    border: 1px solid var(--jhs-border);
    background: var(--jhs-surface-2);
    min-width: 0;
}
.jhs-whatslink-card--unindexed {
    background: var(--jhs-warning-tint);
    color: var(--jhs-warning-text);
    border-color: var(--jhs-warning);
}
.jhs-whatslink-card--error {
    background: var(--jhs-danger-tint);
    color: var(--jhs-danger-text);
    border-color: var(--jhs-danger);
}
.jhs-whatslink-card__message {
    margin: 0;
    font-size: var(--jhs-font-size-sm);
    line-height: var(--jhs-line-height-ui);
    overflow-wrap: anywhere;
}
.jhs-whatslink-hash {
    display: inline-block;
    align-self: flex-start;
    padding: var(--jhs-space-1) var(--jhs-space-2);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface);
    color: var(--jhs-text);
    border: 1px solid var(--jhs-border);
    font-family: var(--jhs-font-mono);
    font-size: var(--jhs-font-size-xs);
    overflow-wrap: anywhere;
}
.jhs-whatslink-meta {
    margin: 0;
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: var(--jhs-space-2) var(--jhs-space-3);
    padding: var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-md);
    background: var(--jhs-surface-2);
    min-width: 0;
}
.jhs-whatslink-meta__term {
    margin: 0;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    white-space: nowrap;
}
.jhs-whatslink-meta__value {
    margin: 0;
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-sm);
    min-width: 0;
    overflow-wrap: anywhere;
}
.jhs-whatslink-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--jhs-space-2);
    padding-top: var(--jhs-space-2);
    border-top: 1px solid var(--jhs-border);
}
.jhs-whatslink-actions__group {
    display: flex;
    align-items: center;
    gap: var(--jhs-space-2);
}
@media (max-width: 767px) {
    .jhs-whatslink-root {
        padding: var(--jhs-space-3);
        max-width: 100%;
    }
    .jhs-whatslink-meta {
        grid-template-columns: minmax(0, 1fr);
        gap: var(--jhs-space-1);
    }
    .jhs-whatslink-actions {
        flex-wrap: wrap;
    }
    /* Beat .jhs-magnet-view .magnet-copy .jhs-btn (0,3,0) fixed height on mobile */
    .jhs-magnet-view .magnet-copy .jhs-btn.jhs-whatslink-btn,
    .jhs-whatslink-btn,
    .jhs-whatslink-root .jhs-btn {
        height: auto;
        min-height: var(--jhs-touch-target);
    }
}
`;

/**
 * Module-private ref-counted style registry per Document.
 * Avoids `BrowserStyleAdapter` throwing `Duplicate style` across multiple features.
 * @type {WeakMap<Document, Map<string, { count: number, release: (() => void) | null }>>}
 */
const styleRefRegistry = new WeakMap();

/**
 * Acquire ref-counted WhatsLink preview styles on `doc`.
 * Calling the returned release function is idempotent.
 * @param {{ register?: (id: string, css: string) => (() => void) | void } | null | undefined} styles
 * @param {Document} [doc]
 * @returns {() => void}
 */
export function acquireWhatsLinkPreviewStyles(styles, doc = globalThis.document) {
    if (!styles || typeof styles.register !== "function" || !doc) {
        return () => {};
    }

    const targetMap = styleRefRegistry.get(doc) ?? new Map();
    let entry = targetMap.get(WHATSLINK_PREVIEW_STYLE_ID);
    if (!entry) {
        const unregister = styles.register(WHATSLINK_PREVIEW_STYLE_ID, WHATSLINK_PREVIEW_STYLES);
        entry = {
            count: 1,
            release: typeof unregister === "function" ? unregister : null,
        };
        targetMap.set(WHATSLINK_PREVIEW_STYLE_ID, entry);
        if (!styleRefRegistry.has(doc)) {
            styleRefRegistry.set(doc, targetMap);
        }
    } else {
        entry.count += 1;
    }

    const ownedEntry = entry;
    let released = false;
    return () => {
        if (released) return;
        released = true;
        const current = targetMap.get(WHATSLINK_PREVIEW_STYLE_ID);
        if (!current || current !== ownedEntry) return;
        current.count -= 1;
        if (current.count <= 0) {
            targetMap.delete(WHATSLINK_PREVIEW_STYLE_ID);
            if (targetMap.size === 0) styleRefRegistry.delete(doc);
            current.release?.();
        }
    };
}

/**
 * Create a pure JHS "验车" action button for magnet/ED2K links, or null for unsupported links.
 * @param {unknown} rawLink
 * @param {{ compact?: boolean, onPreview?: (rawLink: string, ctx: { trigger: HTMLButtonElement }) => void, doc?: Document }} [options]
 * @returns {HTMLButtonElement | null}
 */
export function createWhatsLinkActionButton(rawLink, options = {}) {
    const { compact = false, onPreview, doc = globalThis.document } = options;
    if (!doc || typeof rawLink !== "string" || !isWhatsLinkSupportedResource(rawLink)) {
        return null;
    }

    const button = doc.createElement("button");
    button.type = "button";
    button.className = compact
        ? "jhs-btn jhs-btn--ghost jhs-btn--sm jhs-whatslink-btn jhs-whatslink-btn--compact"
        : "jhs-btn jhs-btn--ghost jhs-btn--sm jhs-whatslink-btn";
    button.textContent = "验车";
    button.title = "通过 WhatsLink 匿名预览磁力或 ED2K 信息";
    button.setAttribute("aria-label", "验车预览（WhatsLink）");
    button.dataset.jhsWhatslinkBtn = "1";
    button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        onPreview?.(rawLink, { trigger: button });
    });
    return button;
}

/**
 * @param {Document} doc
 * @param {string} tag
 * @param {string} className
 * @param {string} [text]
 */
function createEl(doc, tag, className, text) {
    const el = doc.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
}

/**
 * @param {Document} doc
 * @param {string} label
 * @param {string} className
 * @param {() => void} onClick
 */
function createActionButton(doc, label, className, onClick) {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = className;
    btn.textContent = label;
    btn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        onClick();
    });
    return btn;
}

/**
 * @param {import("../../core/whatslink-protocol.js").WhatsLinkPreviewResult} result
 * @returns {string[]}
 */
function buildMetaItems(result) {
    /** @type {string[]} */
    const items = [];
    if (typeof result.count === "number" && result.count > 0) {
        items.push(`${result.count} 个文件`);
    }
    if (typeof result.size === "number" && result.size > 0) {
        items.push(formatWhatsLinkBytes(result.size));
    }
    const label = result.fileTypeLabel || formatWhatsLinkFileType(result.fileType, result.type);
    if (label) {
        items.push(label);
    }
    return items;
}

/**
 * @param {HTMLElement} root
 * @param {Document} doc
 * @param {{ onCancel: () => void }} handlers
 */
function renderLoadingState(root, doc, { onCancel }) {
    const loadingBox = createEl(doc, "div", "jhs-whatslink-loading");
    loadingBox.setAttribute("role", "status");
    loadingBox.setAttribute("aria-live", "polite");
    const spinner = createEl(doc, "span", "jhs-whatslink-spinner");
    spinner.setAttribute("aria-hidden", "true");
    const text = createEl(doc, "p", "jhs-whatslink-loading__text", "正在获取验车预览…");
    loadingBox.append(spinner, text);

    const privacy = createEl(doc, "p", "jhs-whatslink-privacy", PRIVACY_NOTICE_TEXT);

    const actions = createEl(doc, "div", "jhs-whatslink-actions");
    const cancelBtn = createActionButton(doc, "取消", "jhs-btn jhs-btn--secondary jhs-btn--sm", onCancel);
    actions.append(cancelBtn);

    root.replaceChildren(loadingBox, privacy, actions);
}

/**
 * @param {HTMLElement} root
 * @param {Document} doc
 * @param {import("../../core/whatslink-protocol.js").WhatsLinkPreviewResult} result
 * @param {{ titleHint?: string, onClose: () => void }} options
 */
function renderMetaOnlyState(root, doc, result, { titleHint, onClose }) {
    const eyebrow = createEl(doc, "p", "jhs-whatslink-eyebrow", "验车预览");
    const title = createEl(doc, "h3", "jhs-whatslink-title", "未返回预览截图");

    const list = createEl(doc, "dl", "jhs-whatslink-meta");
    const typeLabel = result.fileTypeLabel || formatWhatsLinkFileType(result.fileType, result.type);
    const sizeText = result.size > 0 ? `${formatWhatsLinkBytes(result.size)} · ${typeLabel}` : typeLabel;
    /** @type {Array<[string, string]>} */
    const rows = [
        ["资源名称", result.name || titleHint || "未知资源"],
        ["文件数量", result.count > 0 ? `${result.count} 个文件` : "未知"],
        ["资源大小", sizeText],
    ];
    for (const [term, value] of rows) {
        list.append(
            createEl(doc, "dt", "jhs-whatslink-meta__term", term),
            createEl(doc, "dd", "jhs-whatslink-meta__value", value),
        );
    }

    const note = createEl(doc, "p", "jhs-whatslink-note", "WhatsLink 暂未提供该资源的预览截图，仅返回以上元数据。");

    const actions = createEl(doc, "div", "jhs-whatslink-actions");
    const closeBtn = createActionButton(doc, "关闭", "jhs-btn jhs-btn--secondary jhs-btn--sm", onClose);
    actions.append(closeBtn);

    root.replaceChildren(eyebrow, title, list, note, actions);
}

/**
 * @param {HTMLElement} root
 * @param {Document} doc
 * @param {import("../../core/whatslink-protocol.js").WhatsLinkPreviewResult} result
 * @param {{ onClose: () => void }} options
 */
function renderUnindexedState(root, doc, result, { onClose }) {
    const eyebrow = createEl(doc, "p", "jhs-whatslink-eyebrow", "验车预览");
    const title = createEl(doc, "h3", "jhs-whatslink-title", "暂未收录该资源");

    const card = createEl(doc, "div", "jhs-whatslink-card jhs-whatslink-card--unindexed");
    const message = createEl(
        doc,
        "p",
        "jhs-whatslink-card__message",
        "WhatsLink 数据库暂未收录该磁力或 ED2K 链接，可稍后再试。",
    );
    card.append(message);
    if (result.shortHash) {
        card.append(createEl(doc, "code", "jhs-whatslink-hash", `指纹前缀：${result.shortHash}`));
    }

    const actions = createEl(doc, "div", "jhs-whatslink-actions");
    const closeBtn = createActionButton(doc, "关闭", "jhs-btn jhs-btn--secondary jhs-btn--sm", onClose);
    actions.append(closeBtn);

    root.replaceChildren(eyebrow, title, card, actions);
}

/**
 * @param {HTMLElement} root
 * @param {Document} doc
 * @param {import("../../core/whatslink-protocol.js").WhatsLinkErrorInfo} info
 * @param {{ onClose: () => void, onRetry: (() => void) | null }} options
 */
function renderErrorState(root, doc, info, { onClose, onRetry }) {
    const eyebrow = createEl(doc, "p", "jhs-whatslink-eyebrow", "验车预览");
    const title = createEl(doc, "h3", "jhs-whatslink-title", "预览获取失败");

    const card = createEl(doc, "div", "jhs-whatslink-card jhs-whatslink-card--error");
    card.setAttribute("role", "alert");
    card.append(createEl(doc, "p", "jhs-whatslink-card__message", info.message));

    const actions = createEl(doc, "div", "jhs-whatslink-actions");
    const closeBtn = createActionButton(doc, "关闭", "jhs-btn jhs-btn--secondary jhs-btn--sm", onClose);
    actions.append(closeBtn);

    if (onRetry) {
        const retryBtn = createActionButton(doc, "重试", "jhs-btn jhs-btn--primary jhs-btn--sm", onRetry);
        actions.append(retryBtn);
    }

    root.replaceChildren(eyebrow, title, card, actions);
}

/**
 * @typedef {{
 *   seq: number,
 *   controller: AbortController,
 *   dialogScope: LifecycleScope,
 *   releaseParentCleanup: (() => void) | null,
 *   layerId: number | undefined,
 *   transitioningToViewer: boolean,
 *   closed: boolean,
 *   finalized: boolean,
 *   root: HTMLElement,
 *   rawLink: string,
 *   titleHint?: string,
 *   trigger?: HTMLElement | null,
 * }} ActivePreviewSession
 */

/**
 * Create a single-active-request WhatsLink three-state preview controller.
 * @param {{
 *   whatslink: { preview: (rawLink: string, options?: { signal?: AbortSignal, scope?: LifecycleScope, forceRefresh?: boolean }) => Promise<any> },
 *   dialog: Pick<import("../../contracts/ports.js").DialogPort, "open" | "close">,
 *   jquery?: (node: HTMLElement) => any,
 *   openImageViewer?: (source: any, alt?: string, options?: any) => any,
 *   scope?: LifecycleScope | null,
 *   document?: Document,
 *   window?: Window,
 * }} deps
 */
export function createWhatsLinkPreviewController(deps) {
    const {
        whatslink,
        dialog,
        jquery,
        openImageViewer,
        scope: parentScope = null,
        document: doc = globalThis.document,
    } = deps;

    let currentSeq = 0;
    /** @type {ActivePreviewSession | null} */
    let activeSession = null;
    let disposed = false;
    /** @type {ReturnType<typeof createImageViewer> | null} */
    let fallbackViewer = null;
    /** @type {LifecycleScope | null} */
    let fallbackViewerScope = null;

    /** @returns {(source: any, alt?: string, options?: any) => any} */
    const resolveImageViewer = () => {
        if (typeof openImageViewer === "function") return openImageViewer;
        if (!fallbackViewer) {
            const ownerScope = parentScope ?? (fallbackViewerScope = new LifecycleScope("whatslink-preview-viewer"));
            fallbackViewer = createImageViewer(ownerScope);
        }
        return fallbackViewer;
    };

    /** @param {ActivePreviewSession} session */
    const finalizeSession = (session) => {
        if (session.finalized) return;
        session.finalized = true;
        session.closed = true;
        const releaseParent = session.releaseParentCleanup;
        session.releaseParentCleanup = null;
        releaseParent?.();
        if (!session.transitioningToViewer) {
            session.controller.abort();
        }
        if (activeSession === session) {
            activeSession = null;
        }
    };

    /** @param {ActivePreviewSession} session */
    const closeSessionDialog = (session) => {
        finalizeSession(session);
        if (!session.dialogScope.disposed) {
            session.dialogScope.dispose();
        }
        if (session.layerId == null) {
            session.root.remove();
        }
    };

    /** @param {ActivePreviewSession} session */
    const isSessionActive = (session) => (
        !disposed
        && !session.closed
        && !session.controller.signal.aborted
        && session.seq === currentSeq
        && !session.dialogScope.disposed
        && !parentScope?.disposed
    );

    const cancel = () => {
        currentSeq += 1;
        const session = activeSession;
        if (!session) return;
        closeSessionDialog(session);
    };

    const releaseParentCancel = parentScope?.addCleanup?.(() => cancel()) ?? null;

    const dispose = () => {
        if (disposed) return;
        disposed = true;
        cancel();
        releaseParentCancel?.();
        fallbackViewerScope?.dispose();
        fallbackViewerScope = null;
        fallbackViewer = null;
    };

    /**
     * @param {ActivePreviewSession} session
     * @param {{ forceRefresh: boolean }} options
     * @returns {Promise<void>}
     */
    const runQuery = async (session, { forceRefresh }) => {
        if (!whatslink || typeof whatslink.preview !== "function") {
            const info = classifyWhatsLinkError({ code: "SERVER_ERROR" });
            renderErrorState(session.root, doc, info, {
                onClose: () => closeSessionDialog(session),
                onRetry: null,
            });
            return;
        }

        let response;
        try {
            response = await whatslink.preview(session.rawLink, {
                signal: session.controller.signal,
                scope: session.dialogScope,
                ...(forceRefresh ? { forceRefresh: true } : {}),
            });
        } catch (error) {
            if (!isSessionActive(session)) return;
            const info = classifyWhatsLinkError(error);
            if (info.code === "ABORTED") {
                closeSessionDialog(session);
                return;
            }
            renderErrorState(session.root, doc, info, {
                onClose: () => closeSessionDialog(session),
                onRetry: info.retryable ? () => retrySession(session) : null,
            });
            return;
        }
        if (!isSessionActive(session)) return;

        /** @type {import("../../core/whatslink-protocol.js").WhatsLinkPreviewResult | null} */
        const result = response && typeof response === "object" && "result" in response
            ? response.result
            : response;

        if (result?.status === "screenshots" && Array.isArray(result.screenshots) && result.screenshots.length > 0) {
            const items = result.screenshots.map((shot) => shot.url);
            const alt = result.name || session.titleHint || "WhatsLink 预览截图";
            const metaItems = buildMetaItems(result);
            const usesExplicitViewer = typeof openImageViewer === "function";
            session.transitioningToViewer = true;
            closeSessionDialog(session);
            if (disposed || parentScope?.disposed) return;
            const showViewer = resolveImageViewer();
            await showViewer(items, alt, {
                images: items,
                imageKind: "photo",
                referrerPolicy: "no-referrer",
                metaBar: { title: alt, items: metaItems },
                trigger: session.trigger,
                scope: usesExplicitViewer ? (parentScope ?? undefined) : undefined,
            });
            return;
        }

        if (result?.status === "meta-only") {
            renderMetaOnlyState(session.root, doc, result, {
                titleHint: session.titleHint,
                onClose: () => closeSessionDialog(session),
            });
            return;
        }

        if (result?.status === "unindexed") {
            renderUnindexedState(session.root, doc, result, {
                onClose: () => closeSessionDialog(session),
            });
            return;
        }

        renderErrorState(session.root, doc, classifyWhatsLinkError({ code: "SERVER_ERROR" }), {
            onClose: () => closeSessionDialog(session),
            onRetry: () => retrySession(session),
        });
    };

    /** @param {ActivePreviewSession} session */
    const retrySession = (session) => {
        if (disposed || session.closed || session.dialogScope.disposed || parentScope?.disposed || activeSession !== session) {
            return;
        }
        session.controller.abort();
        session.controller = new AbortController();
        session.seq = ++currentSeq;
        renderLoadingState(session.root, doc, { onCancel: () => closeSessionDialog(session) });
        void runQuery(session, { forceRefresh: true });
    };

    /**
     * Open the preview dialog and always settle errors via Promise rejection.
     * @param {string} rawLink
     * @param {{ trigger?: HTMLElement | null, titleHint?: string }} [options]
     * @returns {Promise<void>}
     */
    const open = async (rawLink, options = {}) => {
        if (disposed || parentScope?.disposed) return;
        cancel();
        if (!dialog || typeof dialog.open !== "function" || !doc?.body) return;

        const dialogScope = new LifecycleScope("whatslink-preview-dialog");
        const root = createEl(doc, "div", "jhs-whatslink-root jhs-whatslink-root--pending jhs-ui");
        doc.body.appendChild(root);

        /** @type {ActivePreviewSession} */
        const session = {
            seq: ++currentSeq,
            controller: new AbortController(),
            dialogScope,
            releaseParentCleanup: null,
            layerId: undefined,
            transitioningToViewer: false,
            closed: false,
            finalized: false,
            root,
            rawLink,
            titleHint: options.titleHint,
            trigger: options.trigger ?? null,
        };

        renderLoadingState(root, doc, { onCancel: () => closeSessionDialog(session) });

        session.releaseParentCleanup = parentScope?.addCleanup?.(() => {
            if (!dialogScope.disposed) dialogScope.dispose();
        }) ?? null;
        dialogScope.addCleanup(() => finalizeSession(session));
        activeSession = session;

        const safeDialog = {
            /** @param {Record<string, any>} dialogOptions */
            open: (dialogOptions) => dialog.open(dialogOptions),
            /** @param {number | null | undefined} id */
            close: (id) => (id != null ? dialog.close(id) : undefined),
        };

        let layerId;
        try {
            layerId = openOwnedDialog(safeDialog, dialogScope, {
                type: 1,
                title: "WhatsLink 验车预览",
                content: jquery ? jquery(root) : root,
                root,
                ui: { size: "sm", body: "scroll", autoHeight: true },
                scrollbar: false,
                success: (/** @type {unknown} */ _, /** @type {number} */ id) => {
                    session.layerId = id;
                    root.classList.remove("jhs-whatslink-root--pending");
                },
                end: () => {
                    finalizeSession(session);
                },
            });
        } catch (error) {
            closeSessionDialog(session);
            throw error;
        }

        session.layerId = layerId;
        if (layerId == null) {
            closeSessionDialog(session);
            return;
        }
        if (!isSessionActive(session)) return;

        await runQuery(session, { forceRefresh: false });
    };

    return { open, cancel, dispose };
}
