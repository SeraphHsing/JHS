// @ts-check

import { parseBooleanSetting } from "../../core/feature-helpers.js";
import { classifyWhatsLinkError, isWhatsLinkSupportedResource } from "../../core/whatslink-protocol.js";
import { getDetailResourceAdapter } from "../../ui/detail/detail-resource-adapter.js";
import {
    createWhatsLinkActionButton,
    createWhatsLinkPreviewController,
} from "../../ui/detail/whatslink-preview-dialog.js";

const EXCLUDED_ROW_CONTAINER_SELECTOR = ".magnet-container,.jhs-review-panel,.movie-detail-container";

/** @param {any} value @returns {HTMLElement | null} */
function toElementNode(value) {
    const node = value?.jquery ? value[0] : value;
    return node && node.nodeType === 1 ? /** @type {HTMLElement} */ (node) : null;
}

/**
 * Manages idempotent `.jhs-whatslink-btn` controls on native JavDB/JavBus detail magnet rows.
 */
export class WhatsLinkNativeController {
    /**
     * @param {{
     *   document?: Document,
     *   window?: Window,
     *   route?: string,
     *   site?: string,
     *   hostAdapter: any,
     *   settings?: any,
     *   events?: any,
     *   jquery?: (value: any) => any,
     *   whatslink?: any,
     *   dialog?: any,
     *   ui?: any,
     *   notifications?: any,
     *   openImageViewer?: (source: any, alt?: string, options?: Record<string, any>) => any,
     *   whatslinkPreview?: { open?: (rawLink: string, options?: Record<string, any>) => any, cancel?: () => void, dispose?: () => void } | null,
     *   diagnostics?: any,
     *   scope: import("../../core/lifecycle-scope.js").LifecycleScope,
     * }} options
     */
    constructor(options) {
        this.document = options.document ?? globalThis.document;
        this.window = options.window ?? globalThis.window;
        this.route = options.route ?? "";
        this.site = options.site ?? "";
        this.hostAdapter = options.hostAdapter ?? null;
        this.settings = options.settings ?? null;
        this.events = options.events ?? null;
        this.jquery = options.jquery ?? null;
        this.whatslink = options.whatslink ?? null;
        this.dialog = options.dialog ?? null;
        this.ui = options.ui ?? null;
        this.notifications = options.notifications ?? null;
        this.openImageViewer = typeof options.openImageViewer === "function" ? options.openImageViewer : undefined;
        this.diagnostics = options.diagnostics ?? null;
        this.scope = options.scope;

        this.injectedPreview = options.whatslinkPreview ?? null;
        /** @type {{ open?: (rawLink: string, options?: Record<string, any>) => any, cancel?: () => void, dispose?: () => void } | null} */
        this.previewController = this.injectedPreview;
        this.ownsPreviewController = false;

        this.started = false;
        this.disposed = false;
        /** @type {Set<HTMLElement>} */
        this._ownedButtons = new Set();
        /** @type {Set<HTMLElement>} */
        this._ownedWrappers = new Set();
    }

    /** @returns {boolean} */
    isEnabled() {
        return parseBooleanSetting(this.settings?.snapshot?.()?.enableWhatsLinkCheck, false);
    }

    start() {
        if (!this.scope || this.scope.disposed) return false;
        if (this.started) return true;
        if (this.route !== "detail" || !["javdb", "javbus"].includes(this.site) || !this.hostAdapter) {
            return false;
        }
        this.started = true;
        this.disposed = false;
        this.scope.addCleanup(() => this.dispose());

        if (typeof this.settings?.addEventListener === "function") {
            this.scope.listen(this.settings, "settings.changed", (/** @type {any} */ event) => {
                if (this.disposed || this.scope.disposed) return;
                if (event?.detail?.names?.includes("enableWhatsLinkCheck")) {
                    this.sync();
                }
            });
        }
        if (typeof this.events?.on === "function") {
            const off = this.events.on("magnet-items-updated", () => {
                if (this.disposed || this.scope.disposed) return;
                this.sync();
            });
            if (typeof off === "function") this.scope.addCleanup(off);
        }

        this.sync();
        return true;
    }

    _resolvePreviewController() {
        if (this.previewController) return this.previewController;
        if (!this.whatslink || !this.dialog || !this.document) return null;
        this.previewController = createWhatsLinkPreviewController({
            whatslink: this.whatslink,
            dialog: this.dialog,
            jquery: this.jquery ?? undefined,
            ...(this.openImageViewer ? { openImageViewer: this.openImageViewer } : {}),
            scope: this.scope,
            document: this.document,
            window: this.window,
        });
        this.ownsPreviewController = true;
        return this.previewController;
    }

    /** @param {string} rawLink @param {Element} row @param {any} adapter @param {HTMLButtonElement} trigger */
    _handlePreview(rawLink, row, adapter, trigger) {
        const preview = this._resolvePreviewController();
        if (!preview || typeof preview.open !== "function") return;
        const titleHint = adapter?.getTitleTarget?.(row)?.textContent?.replace(/\s+/g, " ").trim() || undefined;
        Promise.resolve(preview.open(rawLink, {
            trigger,
            ...(titleHint ? { titleHint } : {}),
        })).catch((/** @type {unknown} */ error) => {
            const info = classifyWhatsLinkError(error);
            this.diagnostics?.recordError?.({
                source: "whatslink-native",
                featureId: "external-bridge",
                code: info.code,
                ...(typeof info.status === "number" ? { status: info.status } : {}),
            });
            if (info.code !== "ABORTED") {
                this.notifications?.error?.("验车预览打开失败，请重试");
            }
        });
    }

    _pruneEmptyOwnedWrappers() {
        for (const wrapper of this._ownedWrappers) {
            if (!wrapper.isConnected) {
                this._ownedWrappers.delete(wrapper);
                continue;
            }
            if (wrapper.childNodes.length === 0) {
                wrapper.remove();
                this._ownedWrappers.delete(wrapper);
            }
        }
    }

    clearButtons() {
        for (const button of this._ownedButtons) {
            button.remove();
        }
        this._ownedButtons.clear();
        this._pruneEmptyOwnedWrappers();
    }

    /** Idempotently synchronize `.jhs-whatslink-btn` across current native magnet rows. */
    sync() {
        if (this.disposed || this.scope?.disposed) return;
        if (!this.isEnabled()) {
            this.clearButtons();
            this.previewController?.cancel?.();
            return;
        }

        const adapter = getDetailResourceAdapter(this.hostAdapter, {
            jquery: this.jquery ?? undefined,
            isDetailPage: this.route === "detail",
        });
        if (!adapter) {
            this.clearButtons();
            return;
        }
        const boundary = this.hostAdapter?.getDetailResourceBoundary?.() ?? null;

        for (const button of this._ownedButtons) {
            if (!button.isConnected) this._ownedButtons.delete(button);
        }

        for (const row of adapter.rows()) {
            if (!row || row.closest?.(EXCLUDED_ROW_CONTAINER_SELECTOR)) continue;
            const rawLink = String(adapter.getResource(row) || "").trim();
            const existingButtons = /** @type {HTMLButtonElement[]} */ ([...row.querySelectorAll(".jhs-whatslink-btn")]);

            if (!isWhatsLinkSupportedResource(rawLink)) {
                for (const btn of existingButtons) {
                    btn.remove();
                    this._ownedButtons.delete(btn);
                }
                continue;
            }

            const requiresWrapper = Boolean(boundary?.actionTargetRequiresWrapper?.(row));
            const rawTargetEl = requiresWrapper ? toElementNode(boundary?.getActionTarget?.(row)) : null;
            const hadWrapper = Boolean(rawTargetEl && [...rawTargetEl.children].some((el) => el.classList.contains("jhs-offline-actions")));

            const targetEl = toElementNode(adapter.getActionTarget(row));
            if (!targetEl) continue;

            if (requiresWrapper && !hadWrapper && targetEl.classList.contains("jhs-offline-actions")) {
                this._ownedWrappers.add(targetEl);
            }

            let button = existingButtons.find((btn) => btn.dataset.resource === rawLink) ?? null;
            for (const btn of existingButtons) {
                if (btn !== button) {
                    btn.remove();
                    this._ownedButtons.delete(btn);
                }
            }

            if (!button) {
                button = createWhatsLinkActionButton(rawLink, {
                    compact: adapter.site === "javbus",
                    doc: this.document,
                    onPreview: (link, { trigger }) => this._handlePreview(link, row, adapter, trigger),
                });
                if (!button) continue;
                button.dataset.resource = rawLink;
                this._ownedButtons.add(button);
            }

            const offlineBtn = [...targetEl.children].find((el) => el.classList.contains("jhs-offline-btn")) ?? null;
            if (offlineBtn) {
                const children = [...targetEl.children];
                const btnIndex = children.indexOf(button);
                const offlineIndex = children.indexOf(offlineBtn);
                if (btnIndex === -1 || btnIndex > offlineIndex) {
                    targetEl.insertBefore(button, offlineBtn);
                }
            } else if (button.parentElement !== targetEl) {
                targetEl.append(button);
            }
        }

        this._pruneEmptyOwnedWrappers();
    }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        this.clearButtons();
        if (this.ownsPreviewController) {
            this.previewController?.dispose?.();
        } else {
            this.previewController?.cancel?.();
        }
        this.previewController = null;
    }
}
