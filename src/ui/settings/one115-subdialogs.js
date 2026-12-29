// @ts-check

import { openOwnedDialog } from "../../core/dialog-shell.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { JhsSelect } from "../../core/ui-primitives.js";

export const ONE115_SUBDIALOG_STYLE_ID = "jhs-115-subdialogs-style";

export const ONE115_SUBDIALOG_STYLES = `
.jhs-cloud-115-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--jhs-space-half) var(--jhs-space-5);
    align-items: stretch;
}
.jhs-cloud-115-grid .jhs-setting-row {
    min-height: 0;
    padding: 0;
    gap: var(--jhs-space-half) var(--jhs-space-2);
    border-bottom: 0;
}
.jhs-cloud-115-grid .jhs-setting-row:not(.jhs-cloud-115-row--wide):not(:has(> .jhs-setting-row__control > input[type="checkbox"])) {
    grid-template-columns: minmax(0, 1fr);
    align-content: space-between;
}
.jhs-cloud-115-grid .jhs-setting-row:has(> .jhs-setting-row__control > input[type="checkbox"]) {
    grid-template-columns: minmax(0, 1fr) auto;
    min-height: var(--jhs-control-height-sm);
    align-items: center;
}
.jhs-cloud-115-grid .jhs-setting-row:not(.jhs-cloud-115-row--wide):not(:has(> .jhs-setting-row__control > input[type="checkbox"])) .jhs-setting-row__control {
    width: 100%;
    justify-self: stretch;
}
.jhs-cloud-115-grid .jhs-setting-row:not(.jhs-cloud-115-row--wide):not(:has(> .jhs-setting-row__control > input[type="checkbox"])) :is(.jhs-field, .jhs-select-control) {
    width: 100%;
    max-width: none;
}
.jhs-cloud-115-grid .jhs-cloud-115-row--wide {
    grid-column: 1 / -1;
    grid-template-columns: minmax(0, 1fr) 260px;
    align-items: center;
    gap: var(--jhs-space-1) var(--jhs-space-4);
}
.jhs-cloud-field-error {
    grid-column: 1 / -1;
    margin: var(--jhs-space-half) 0 0;
    color: var(--jhs-danger-text);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-cloud-field-error[hidden] {
    display: none;
}
.jhs-115-subdialog-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--jhs-space-1) var(--jhs-space-2);
    margin-top: var(--jhs-space-1);
}
.jhs-115-subdialog-grid[hidden] {
    display: none;
}
.jhs-115-subdialog-card {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
        "title title"
        "summary action";
    align-items: center;
    gap: var(--jhs-space-half) var(--jhs-space-2);
    min-width: 0;
    padding: var(--jhs-space-1) var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface-2);
}
.jhs-115-subdialog-card__copy {
    display: contents;
}
.jhs-115-subdialog-card__title {
    grid-area: title;
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.jhs-115-subdialog-card__summary {
    grid-area: summary;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-tight);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.jhs-115-subdialog-card .jhs-btn {
    grid-area: action;
    flex: 0 0 auto;
}
.jhs-115-subdialog {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    min-width: 0;
    background: var(--jhs-surface);
    color: var(--jhs-text);
}
.jhs-115-subdialog__body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding: var(--jhs-space-4);
    display: grid;
    gap: var(--jhs-space-3);
    align-content: start;
}
.jhs-115-subdialog__error {
    flex: 0 0 auto;
    margin: 0 0 var(--jhs-space-2);
    padding: var(--jhs-space-2) var(--jhs-space-3);
    border: 1px solid var(--jhs-danger);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-danger-tint);
    color: var(--jhs-danger-text);
    font-size: var(--jhs-font-size-sm);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-subdialog__error:empty {
    display: none;
}
.jhs-115-subdialog__dirty {
    flex: 0 0 auto;
    margin: 0 var(--jhs-space-4) var(--jhs-space-2);
    padding: var(--jhs-space-1) var(--jhs-space-2);
    border: 1px solid var(--jhs-warning);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-warning-tint);
    color: var(--jhs-warning-text);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-tight);
}
.jhs-115-subdialog__dirty[hidden] {
    display: none;
}
.jhs-115-subdialog__footer {
    display: flex;
    flex: 0 0 auto;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-3) var(--jhs-space-4);
    border-top: 1px solid var(--jhs-border);
    background: var(--jhs-surface);
}
.jhs-115-subdialog__footer-hint {
    flex: 1 1 auto;
    min-width: 0;
    margin-right: var(--jhs-space-2);
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-subdialog__footer > .jhs-btn {
    flex: 0 0 auto;
}
@media (min-width:1024px) {
    .jhs-cloud-115-grid {
        row-gap: var(--jhs-space-2);
    }
    .jhs-cloud-115-grid .jhs-setting-row__description {
        line-height: var(--jhs-line-height-tight);
    }
    .jhs-cloud-115-grid .jhs-setting-row:not(.jhs-cloud-115-row--wide):not(:has(> .jhs-setting-row__control > input[type="checkbox"])) {
        grid-template-columns: minmax(0, 1fr) 156px;
        align-items: center;
        align-content: center;
    }
    .jhs-cloud-115-grid .jhs-setting-row:not(.jhs-cloud-115-row--wide):not(:has(> .jhs-setting-row__control > input[type="checkbox"])) :is(.jhs-field, .jhs-select-trigger),
    .jhs-cloud-115-grid .jhs-cloud-115-row--wide :is(.jhs-field, .jhs-select-trigger) {
        min-height: var(--jhs-control-height-sm);
        height: var(--jhs-control-height-sm);
    }
    .jhs-cloud-115-grid .jhs-cloud-115-row--wide {
        grid-template-columns: minmax(0, 1fr) 220px;
    }
}
@media (max-width:767px), (max-height:480px) and (pointer:coarse) {
    .jhs-cloud-115-grid,
    .jhs-115-subdialog-grid {
        grid-template-columns: minmax(0, 1fr);
    }
    .jhs-cloud-115-grid {
        gap: var(--jhs-space-1);
    }
    .jhs-cloud-115-grid .jhs-setting-row {
        padding: var(--jhs-space-1) 0;
    }
    .jhs-cloud-115-grid .jhs-cloud-115-row--wide {
        grid-template-columns: minmax(0, 1fr);
        gap: var(--jhs-space-1);
    }
    .jhs-115-subdialog-card {
        display: flex;
        flex-direction: column;
        align-items: stretch;
    }
    .jhs-115-subdialog-card__copy {
        display: grid;
        gap: var(--jhs-space-half);
        min-width: 0;
    }
    .jhs-115-subdialog-card .jhs-btn,
    .jhs-115-subdialog__footer > .jhs-btn {
        width: 100%;
        min-height: var(--jhs-touch-target);
    }
    .jhs-115-subdialog__footer-hint {
        flex: 1 0 100%;
        margin-right: 0;
    }
    .jhs-115-subdialog__footer > .jhs-btn {
        flex: 1 1 0;
    }
}
`;

/** @typedef {{
 *   id: string,
 *   title: string,
 *   dialogTitle?: string,
 *   keys?: string[],
 *   footerHint?: string,
 *   summary?: (snapshot: Record<string, any>) => string,
 *   renderBody: (context: One115SubdialogRenderContext) => ({ validate?: (draft: Record<string, any>) => unknown } | void),
 *   validate?: (draft: Record<string, any>) => unknown,
 * }} One115SubdialogEntry */

/** @typedef {{
 *   document: Document,
 *   body: HTMLElement,
 *   draft: Record<string, any>,
 *   scope: LifecycleScope,
 *   revalidate: () => { valid: boolean, message: string, field: HTMLElement | null },
 * }} One115SubdialogRenderContext */

/** @type {Map<string, One115SubdialogEntry>} */
const registeredEntries = new Map();

/** Register a 115 advanced configuration subdialog entry.
 * @param {One115SubdialogEntry} entry
 */
export function registerOne115SubdialogEntry(entry) {
    if (!entry?.id || typeof entry.renderBody !== "function") {
        throw new TypeError("115 二级配置入口需要有效 id 与 renderBody");
    }
    registeredEntries.set(entry.id, entry);
    return () => {
        if (registeredEntries.get(entry.id) === entry) registeredEntries.delete(entry.id);
    };
}

/** Return registered 115 subdialog entries in insertion order. @returns {One115SubdialogEntry[]} */
export function getRegisteredOne15SubdialogEntries() {
    return [...registeredEntries.values()];
}

/** Inject subdialog and compact cloud-115 styles once per document.
 * @param {Document | null | undefined} doc
 * @param {LifecycleScope | null} [scope]
 */
export function ensureOne115SubdialogStyles(doc, scope = null) {
    if (!doc?.head || doc.getElementById(ONE115_SUBDIALOG_STYLE_ID)) return () => {};
    const style = doc.createElement("style");
    style.id = ONE115_SUBDIALOG_STYLE_ID;
    style.textContent = ONE115_SUBDIALOG_STYLES;
    doc.head.append(style);
    const cleanup = () => style.remove();
    scope?.addCleanup?.(cleanup);
    return cleanup;
}

/** Render the compact 2x2 subdialog entry slot at the bottom of the 115 cloud group.
 * @param {{
 *   document: Document,
 *   entries?: One115SubdialogEntry[],
 *   getSnapshot: () => Record<string, any>,
 *   onOpenEntry: (entry: One115SubdialogEntry, trigger: HTMLButtonElement) => unknown,
 *   scope?: LifecycleScope | null,
 * }} options
 */
export function createOne115SubdialogEntriesHost({ document, entries = getRegisteredOne15SubdialogEntries(), getSnapshot, onOpenEntry, scope = null }) {
    const root = document.createElement("div");
    root.className = "jhs-115-subdialog-grid";
    root.setAttribute("data-jhs-115-subdialogs", "");
    /** @type {Map<string, HTMLElement>} */
    const summaryNodes = new Map();

    const sync = (snapshot = getSnapshot()) => {
        for (const entry of entries) {
            const summaryNode = summaryNodes.get(entry.id);
            if (!summaryNode) continue;
            const text = typeof entry.summary === "function" ? entry.summary(snapshot || {}) : "";
            summaryNode.textContent = text || "点击配置";
        }
    };

    if (!entries.length) {
        root.hidden = true;
        return { root, sync };
    }

    const initialSnapshot = getSnapshot();
    for (const entry of entries) {
        const card = document.createElement("div");
        card.className = "jhs-115-subdialog-card";
        card.setAttribute("data-jhs-115-subdialog-card", entry.id);

        const copy = document.createElement("div");
        copy.className = "jhs-115-subdialog-card__copy";
        const title = document.createElement("span");
        title.className = "jhs-115-subdialog-card__title";
        title.textContent = entry.title;
        const summary = document.createElement("span");
        summary.className = "jhs-115-subdialog-card__summary";
        summary.setAttribute("data-jhs-115-subdialog-summary", entry.id);
        summaryNodes.set(entry.id, summary);
        copy.append(title, summary);

        const button = document.createElement("button");
        button.type = "button";
        button.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
        button.setAttribute("data-jhs-115-subdialog", entry.id);
        button.setAttribute("aria-label", `配置 ${entry.title}`);
        button.textContent = "配置…";

        const onClick = () => { void onOpenEntry(entry, button); };
        if (typeof scope?.listen === "function") scope.listen(button, "click", onClick);
        else {
            button.addEventListener("click", onClick);
            scope?.addCleanup?.(() => button.removeEventListener("click", onClick));
        }

        card.append(copy, button);
        root.append(card);
    }
    sync(initialSnapshot);
    return { root, sync };
}

/** Normalize validation result from native constraints or custom validators.
 * @param {unknown} outcome
 * @returns {{ valid: boolean, message: string, field: HTMLElement | null }}
 */
function normalizeValidationResult(outcome) {
    if (outcome === undefined || outcome === null || outcome === true) {
        return { valid: true, message: "", field: null };
    }
    if (outcome === false) {
        return { valid: false, message: "配置内容无效，请检查输入", field: null };
    }
    if (typeof outcome === "string") {
        const message = outcome.trim();
        return message ? { valid: false, message, field: null } : { valid: true, message: "", field: null };
    }
    if (typeof outcome === "object") {
        const record = /** @type {{ valid?: boolean, message?: unknown, field?: HTMLElement | null }} */ (outcome);
        if (record.valid === true) return { valid: true, message: "", field: null };
        const message = typeof record.message === "string" && record.message.trim() ? record.message.trim() : "配置内容无效，请检查输入";
        return { valid: false, message, field: record.field instanceof HTMLElement ? record.field : null };
    }
    return { valid: true, message: "", field: null };
}

/** Build the reusable secondary configuration dialog shell synced to FullSettingsSession.
 * @param {{
 *   document: Document,
 *   dialog: Pick<import("../../contracts/ports.js").DialogPort, "open" | "close">,
 *   ui?: {
 *     jquery?: (value: any) => any,
 *     getDialogArea?: (size: string) => [string, string],
 *     setupEscClose?: (index: number, options?: { requestClose?: (() => unknown) | null }) => void,
 *     releaseEscClose?: (index: number) => void,
 *   },
 *   jquery?: (value: any) => any,
 *   parentScope?: LifecycleScope | null,
 *   session: { snapshot: () => Record<string, any>, patch: (values: Record<string, any>) => Promise<unknown> | unknown },
 *   title: string,
 *   trigger?: HTMLElement | null,
 *   keys?: string[],
 *   footerHint?: string,
 *   renderBody: (context: One115SubdialogRenderContext) => ({ validate?: (draft: Record<string, any>) => unknown } | void),
 *   validate?: (draft: Record<string, any>) => unknown,
 *   onApplied?: (patch: Record<string, any>) => unknown,
 *   onCancel?: () => unknown,
 * }} options
 */
export function openOne115Subdialog(options) {
    const {
        document,
        dialog,
        ui,
        parentScope = null,
        session,
        title,
        trigger = null,
        keys,
        renderBody,
        validate,
        onApplied,
        onCancel,
    } = options;
    if (parentScope?.disposed) return null;

    const jquery = options.jquery || ui?.jquery;
    const subScope = new LifecycleScope("one115-subdialog");
    const releaseParent = parentScope?.addCleanup?.(() => subScope.dispose());
    if (releaseParent) subScope.addCleanup(releaseParent);

    ensureOne115SubdialogStyles(document, parentScope);

    const baseSnapshot = structuredClone(session?.snapshot?.() || {});
    const localDraft = structuredClone(baseSnapshot);

    const shell = document.createElement("div");
    shell.className = "jhs-115-subdialog jhs-ui";
    shell.setAttribute("data-jhs-115-subdialog-shell", "");

    const body = document.createElement("div");
    body.className = "jhs-115-subdialog__body jhs-scrollbar";

    const errorBanner = document.createElement("p");
    errorBanner.className = "jhs-115-subdialog__error";
    errorBanner.setAttribute("role", "alert");
    errorBanner.id = `jhs-115-subdialog-error-${crypto.randomUUID()}`;

    const dirtyBanner = document.createElement("p");
    dirtyBanner.className = "jhs-115-subdialog__dirty";
    dirtyBanner.setAttribute("data-jhs-115-subdialog-dirty", "");
    dirtyBanner.setAttribute("role", "status");
    dirtyBanner.textContent = "有未应用的修改";
    dirtyBanner.hidden = true;

    const footer = document.createElement("footer");
    footer.className = "jhs-115-subdialog__footer";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "jhs-btn jhs-btn--secondary";
    cancelBtn.setAttribute("data-jhs-115-subdialog-cancel", "");
    cancelBtn.textContent = "取消";
    const applyBtn = document.createElement("button");
    applyBtn.type = "button";
    applyBtn.className = "jhs-btn jhs-btn--primary";
    applyBtn.setAttribute("data-jhs-115-subdialog-apply", "");
    applyBtn.textContent = "应用到草稿";
    const rawFooterHint = typeof options.footerHint === "string"
        ? options.footerHint
        : [...registeredEntries.values()].find((entry) => entry.renderBody === renderBody)?.footerHint;
    const footerHint = typeof rawFooterHint === "string" ? rawFooterHint.trim() : "";
    if (footerHint) {
        const hintEl = document.createElement("span");
        hintEl.className = "jhs-115-subdialog__footer-hint";
        hintEl.setAttribute("data-jhs-115-subdialog-footer-hint", "");
        hintEl.textContent = footerHint;
        footer.append(hintEl);
    }
    footer.append(cancelBtn, applyBtn);
    shell.append(body, errorBanner, dirtyBanner, footer);

    /** @type {HTMLElement | null} */
    let markedInvalidField = null;
    /** @type {{ validate?: (draft: Record<string, any>) => unknown } | void} */
    let bodyHandle;

    const clearInvalidMarker = () => {
        errorBanner.textContent = "";
        if (markedInvalidField) {
            markedInvalidField.removeAttribute("aria-invalid");
            if (markedInvalidField.getAttribute("aria-describedby") === errorBanner.id) {
                markedInvalidField.removeAttribute("aria-describedby");
            }
            markedInvalidField = null;
        }
    };

    /** @param {{ focusFirst?: boolean }} [cfg] */
    const runValidation = ({ focusFirst = false } = {}) => {
        clearInvalidMarker();
        const nativeInvalid = /** @type {HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | undefined} */ (
            [...body.querySelectorAll("input,select,textarea")].find(
                (el) => {
                    const control = /** @type {HTMLInputElement} */ (el);
                    return !control.disabled && control.willValidate && !control.checkValidity();
                },
            )
        );
        if (nativeInvalid) {
            const message = nativeInvalid.validationMessage || "请检查输入内容";
            errorBanner.textContent = message;
            nativeInvalid.setAttribute("aria-invalid", "true");
            if (!nativeInvalid.hasAttribute("aria-describedby")) nativeInvalid.setAttribute("aria-describedby", errorBanner.id);
            markedInvalidField = nativeInvalid;
            if (focusFirst) nativeInvalid.focus({ preventScroll: true });
            return { valid: false, message, field: nativeInvalid };
        }

        for (const validator of [bodyHandle?.validate, validate]) {
            if (typeof validator !== "function") continue;
            let result;
            try {
                result = normalizeValidationResult(validator(localDraft));
            } catch (error) {
                result = {
                    valid: false,
                    message: error instanceof Error ? error.message : String(error),
                    field: /** @type {HTMLElement | null} */ (/** @type {any} */ (error)?.field instanceof HTMLElement ? /** @type {any} */ (error).field : null),
                };
            }
            if (!result.valid) {
                errorBanner.textContent = result.message;
                const targetField = result.field || /** @type {HTMLElement | null} */ (body.querySelector('[aria-invalid="true"]'));
                if (targetField) {
                    targetField.setAttribute("aria-invalid", "true");
                    if (!targetField.hasAttribute("aria-describedby")) targetField.setAttribute("aria-describedby", errorBanner.id);
                    markedInvalidField = targetField;
                    if (focusFirst) targetField.focus({ preventScroll: true });
                }
                return { valid: false, message: result.message, field: targetField };
            }
        }
        return { valid: true, message: "", field: null };
    };

    bodyHandle = renderBody({
        document,
        body,
        draft: localDraft,
        scope: subScope,
        revalidate: () => runValidation({ focusFirst: false }),
    });
    JhsSelect.enhance(jquery ? jquery(body) : body);

    const syncDirtyBanner = () => {
        const trackedKeys = Array.isArray(keys) && keys.length
            ? keys
            : [...new Set([...Object.keys(baseSnapshot), ...Object.keys(localDraft)])];
        dirtyBanner.hidden = !trackedKeys.some(
            (key) => JSON.stringify(localDraft[key]) !== JSON.stringify(baseSnapshot[key]),
        );
    };
    const revalidateLive = () => {
        runValidation({ focusFirst: false });
        syncDirtyBanner();
    };
    subScope.listen(body, "input", revalidateLive);
    subScope.listen(body, "change", revalidateLive);

    /** @type {number | undefined} */
    let dialogId;
    let settled = false;
    let closing = false;
    let applying = false;

    const restoreTriggerFocus = () => {
        if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };

    /** @param {boolean} cancelled */
    const closeSubdialog = (cancelled) => {
        if (closing) return;
        closing = true;
        if (dialogId !== undefined) {
            const id = dialogId;
            dialogId = undefined;
            ui?.releaseEscClose?.(id);
            try { dialog.close(id); } catch { /* Layer might already be removed during parent teardown. */ }
        }
        if (cancelled && !settled) onCancel?.();
        subScope.dispose();
        restoreTriggerFocus();
    };

    const requestCancelClose = () => {
        if (applying || subScope.disposed) return false;
        closeSubdialog(true);
        return false;
    };

    subScope.listen(cancelBtn, "click", () => { requestCancelClose(); });
    subScope.listen(shell, "keydown", (/** @type {Event} */ rawEvent) => {
        const event = /** @type {KeyboardEvent} */ (rawEvent);
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        requestCancelClose();
    });

    subScope.listen(applyBtn, "click", async () => {
        if (applying || subScope.disposed) return;
        const check = runValidation({ focusFirst: true });
        if (!check.valid) return;
        applying = true;
        applyBtn.disabled = true;
        try {
            /** @type {Record<string, any>} */
            const patch = {};
            if (Array.isArray(keys) && keys.length) {
                for (const key of keys) {
                    if (Object.hasOwn(localDraft, key)) patch[key] = localDraft[key];
                }
            } else {
                for (const key of new Set([...Object.keys(baseSnapshot), ...Object.keys(localDraft)])) {
                    if (JSON.stringify(localDraft[key]) !== JSON.stringify(baseSnapshot[key])) {
                        patch[key] = localDraft[key];
                    }
                }
            }
            if (Object.keys(patch).length && typeof session?.patch === "function") {
                await session.patch(patch);
            }
            if (subScope.disposed) return;
            settled = true;
            onApplied?.(patch);
            closeSubdialog(false);
        } finally {
            applying = false;
            if (!subScope.disposed && applyBtn.isConnected) applyBtn.disabled = false;
        }
    });

    shell.style.display = "none";
    document.body.append(shell);
    try {
        dialogId = openOwnedDialog(dialog, subScope, {
            root: shell,
            type: 1,
            title,
            content: jquery ? jquery(shell) : shell,
            scrollbar: false,
            area: ui?.getDialogArea?.("md"),
            ui: { size: "md", body: "scroll" },
            cancel: requestCancelClose,
            success: (/** @type {unknown} */ _element, /** @type {number} */ layerId) => {
                dialogId = layerId;
                shell.style.display = "";
                ui?.setupEscClose?.(layerId, {
                    requestClose: () => { requestCancelClose(); },
                });
            },
            end: () => {
                const id = dialogId;
                dialogId = undefined;
                if (id !== undefined) ui?.releaseEscClose?.(id);
                if (!settled && !closing) onCancel?.();
                closing = true;
                queueMicrotask(restoreTriggerFocus);
            },
        });
        return {
            close: () => closeSubdialog(true),
            getDialogId: () => dialogId ?? null,
            scope: subScope,
            shell,
        };
    } catch (error) {
        subScope.dispose();
        restoreTriggerFocus();
        throw error;
    }
}
