// @ts-check
import { OwnedPopover } from "../../core/owned-popover.js";
import { format115Size, rank115Candidates } from "../../core/one-one-five-file-identity.js";

export const ONE115_PLAYER_MODES = Object.freeze([
    Object.freeze({ id: "official", label: "115 官方网页" }),
    Object.freeze({ id: "115master", label: "115 Master" }),
    Object.freeze({ id: "potplayer", label: "PotPlayer 直链" }),
]);

export const ONE115_CHOOSER_STYLES = `
.jhs-115-detail-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--jhs-space-2);
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
}
.jhs-115-detail-bar__left {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    min-width: 0;
    gap: var(--jhs-space-2);
}
.jhs-115-detail-badge {
    display: inline-flex;
    align-items: center;
    gap: var(--jhs-space-1);
    min-height: 24px;
    padding: 0 var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface-2);
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-xs);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
    white-space: nowrap;
}
.jhs-115-detail-bar__actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--jhs-space-2);
    flex: none;
}
.jhs-115-split-btn {
    display: inline-flex;
    align-items: stretch;
}
.jhs-115-split-btn > .jhs-115-split-main {
    border-top-right-radius: 0;
    border-bottom-right-radius: 0;
}
.jhs-115-split-btn > .jhs-115-split-caret {
    min-width: 28px;
    padding-inline: var(--jhs-space-1);
    border-left: 0;
    border-top-left-radius: 0;
    border-bottom-left-radius: 0;
}
.jhs-115-chooser {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    min-width: 0;
    background: var(--jhs-surface);
    color: var(--jhs-text);
}
.jhs-115-chooser__header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-3) var(--jhs-space-4);
    border-bottom: 1px solid var(--jhs-border);
    background: var(--jhs-surface-2);
}
.jhs-115-chooser__title {
    margin: 0;
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-md);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
}
.jhs-115-chooser__toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-2);
}
.jhs-115-chooser__status {
    margin: 0;
    padding: var(--jhs-space-2) var(--jhs-space-4);
    border-bottom: 1px solid var(--jhs-border);
    background: var(--jhs-surface-2);
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-chooser__list {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding: var(--jhs-space-2) var(--jhs-space-4);
    display: grid;
    align-content: start;
    gap: var(--jhs-space-2);
}
.jhs-115-chooser__row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--jhs-space-3);
    padding: var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-md);
    background: var(--jhs-surface);
    min-width: 0;
}
.jhs-115-chooser__row.is-low-priority {
    background: var(--jhs-surface-2);
}
.jhs-115-chooser__row[aria-busy="true"] {
    opacity: .65;
}
.jhs-115-chooser__info {
    display: grid;
    gap: var(--jhs-space-1);
    min-width: 0;
}
.jhs-115-chooser__info .jhs-115-match-filename {
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
    overflow-wrap: anywhere;
}
.jhs-115-chooser__row.is-low-priority .jhs-115-match-filename {
    color: var(--jhs-text-muted);
}
.jhs-115-chooser__meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-2);
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-chooser__path {
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
    overflow-wrap: anywhere;
}
.jhs-115-chooser__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--jhs-space-1);
}
.jhs-115-chooser-confirm__hint {
    margin: 0;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
    overflow-wrap: anywhere;
}
.jhs-115-chooser-confirm__footer {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--jhs-space-2);
    padding-top: var(--jhs-space-2);
    border-top: 1px solid var(--jhs-border);
}
.jhs-115-chooser-rename__error {
    margin: 0;
    color: var(--jhs-danger-text);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
@media (max-width: 767px), (pointer: coarse) {
    .jhs-115-detail-bar {
        flex-direction: column;
        align-items: stretch;
    }
    .jhs-115-detail-bar__left,
    .jhs-115-detail-bar__actions {
        min-height: var(--jhs-touch-target);
        align-items: center;
    }
    .jhs-115-detail-bar__actions > .jhs-115-split-btn,
    .jhs-115-detail-bar__actions > .jhs-btn {
        flex: 1 1 auto;
    }
    .jhs-115-detail-bar__actions .jhs-115-split-main {
        flex: 1 1 auto;
    }
    .jhs-dialog.jhs-115-chooser-dialog {
        top: auto !important;
        bottom: 0 !important;
        left: 0 !important;
        right: 0 !important;
        width: 100% !important;
        max-width: 100% !important;
        max-height: 82dvh !important;
        border-radius: var(--jhs-radius-lg) var(--jhs-radius-lg) 0 0;
    }
    .jhs-115-chooser__toolbar {
        width: 100%;
    }
    .jhs-115-chooser__toolbar .jhs-btn {
        min-height: var(--jhs-touch-target);
        flex: 1 1 auto;
    }
    .jhs-115-chooser__row {
        grid-template-columns: 1fr;
    }
    .jhs-115-chooser__actions {
        justify-content: stretch;
    }
    .jhs-115-chooser__actions > .jhs-115-split-btn,
    .jhs-115-chooser__actions > .jhs-btn {
        min-height: var(--jhs-touch-target);
        flex: 1 1 auto;
    }
    .jhs-115-chooser__actions .jhs-btn {
        min-height: var(--jhs-touch-target);
    }
}
`;

/** Build a split play button `[播放 │ ▾]` backed by OwnedPopover with 3 player options.
 * @param {{document: Document, scope: any, match: any, getDefaultMode: () => string, isMobile: () => boolean, onPlay: (match: any, mode: string, trigger: HTMLElement) => void, variantClass?: string, mainClass?: string}} options
 */
export function create115PlaySplitButton({
    document,
    scope,
    match,
    getDefaultMode,
    isMobile,
    onPlay,
    variantClass = "jhs-btn--primary",
    mainClass = "",
}) {
    const group = document.createElement("div");
    group.className = "jhs-115-split-btn";
    const main = document.createElement("button");
    main.type = "button";
    main.className = `jhs-btn ${variantClass} jhs-btn--sm jhs-115-split-main${mainClass ? ` ${mainClass}` : ""}`;
    main.textContent = "播放";
    const caret = document.createElement("button");
    caret.type = "button";
    caret.className = `jhs-btn ${variantClass} jhs-btn--sm jhs-115-split-caret`;
    caret.textContent = "▾";
    caret.setAttribute("aria-haspopup", "menu");
    caret.setAttribute("aria-expanded", "false");
    caret.setAttribute("aria-label", "选择播放器");

    const menu = document.createElement("div");
    menu.className = "jhs-popover";
    menu.setAttribute("role", "menu");
    menu.hidden = true;

    const popover = new OwnedPopover(caret, menu);
    scope?.addCleanup?.(() => popover.close());

    const renderMenu = () => {
        menu.replaceChildren();
        const defaultMode = getDefaultMode();
        const mobile = isMobile();
        for (const item of ONE115_PLAYER_MODES) {
            const option = document.createElement("button");
            option.type = "button";
            option.className = "jhs-btn jhs-btn--ghost jhs-btn--sm";
            option.setAttribute("role", "menuitem");
            const suffix = [
                item.id === defaultMode ? "默认" : "",
                mobile && item.id === "potplayer" ? "降级官方" : "",
            ].filter(Boolean).join(" · ");
            option.textContent = suffix ? `${item.label}（${suffix}）` : item.label;
            option.addEventListener("click", (event) => {
                event.preventDefault();
                event.stopPropagation();
                popover.close(true);
                onPlay(match, item.id, main);
            });
            menu.append(option);
        }
    };

    main.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        onPlay(match, getDefaultMode(), main);
    });
    caret.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (popover.opened) {
            popover.close(true);
            return;
        }
        renderMenu();
        popover.open();
    });

    group.append(main, caret, menu);
    return { group, main, caret, popover };
}

/** Build the UI-03 "115 匹配选择器" dialog content view.
 * @param {{document: Document, scope: any, carNum: string, matches: any[], getDefaultMode: () => string, isMobile: () => boolean, onPlay: (match: any, mode: string, trigger: HTMLElement) => void, onOpenFolder: (match: any, trigger: HTMLElement) => void, onOpenSubtitle: (match: any, trigger: HTMLElement) => void, onUploadCover?: (match: any, row: HTMLElement, trigger: HTMLElement) => Promise<void>, onRename: (match: any, row: HTMLElement, trigger: HTMLElement) => Promise<void>, onDelete: (match: any, row: HTMLElement, trigger: HTMLElement) => Promise<void>, onRematch: (trigger: HTMLElement) => Promise<void>, onLoadPaths: (folderIds: string[]) => Promise<Record<string, string>>, onBatchRename: (matches: any[], trigger: HTMLElement) => void, onBatchUploadCover?: (matches: any[], trigger: HTMLElement) => Promise<void>}} options
 */
export function create115Chooser({
    document,
    scope,
    carNum,
    matches,
    getDefaultMode,
    isMobile,
    onPlay,
    onOpenFolder,
    onOpenSubtitle,
    onUploadCover,
    onRename,
    onDelete,
    onRematch,
    onLoadPaths,
    onBatchRename,
    onBatchUploadCover,
}) {
    const root = document.createElement("div");
    root.className = "jhs-115-chooser jhs-ui";

    const header = document.createElement("div");
    header.className = "jhs-115-chooser__header";
    const title = document.createElement("h3");
    title.className = "jhs-115-chooser__title";
    const toolbar = document.createElement("div");
    toolbar.className = "jhs-115-chooser__toolbar";

    const rematchBtn = document.createElement("button");
    rematchBtn.type = "button";
    rematchBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
    rematchBtn.textContent = "重新匹配";

    const pathBtn = document.createElement("button");
    pathBtn.type = "button";
    pathBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
    pathBtn.textContent = "显示路径";
    pathBtn.setAttribute("aria-pressed", "false");

    const batchRenameBtn = document.createElement("button");
    batchRenameBtn.type = "button";
    batchRenameBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
    batchRenameBtn.textContent = "批量重命名";

    const batchCoverBtn = document.createElement("button");
    batchCoverBtn.type = "button";
    batchCoverBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm jhs-115-chooser__batch-cover";
    batchCoverBtn.textContent = "批量封面";
    batchCoverBtn.hidden = typeof onBatchUploadCover !== "function";

    toolbar.append(rematchBtn, pathBtn, batchRenameBtn, batchCoverBtn);
    header.append(title, toolbar);

    const status = document.createElement("p");
    status.className = "jhs-115-chooser__status";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.hidden = true;

    const list = document.createElement("div");
    list.className = "jhs-115-chooser__list jhs-scrollbar";
    root.append(header, status, list);

    let currentMatches = rank115Candidates(matches);
    let pathsVisible = false;
    let batchCoverBusy = false;
    /** @type {Record<string, string>} */
    let pathMap = {};

    const hasValidCoverTarget = (/** @type {any} */ match) => Boolean(match?.fileId) && Boolean(String(match?.folderId ?? "").trim());

    const syncToolbarBusyState = () => {
        const hasCoverTarget = currentMatches.some(hasValidCoverTarget);
        rematchBtn.disabled = batchCoverBusy;
        batchRenameBtn.disabled = batchCoverBusy || !currentMatches.length;
        batchCoverBtn.disabled = batchCoverBusy || !hasCoverTarget;
        if (batchCoverBusy) batchCoverBtn.setAttribute("aria-busy", "true");
        else batchCoverBtn.removeAttribute("aria-busy");
        for (const row of list.querySelectorAll(".jhs-115-chooser__row")) {
            const rowBusy = row.getAttribute("aria-busy") === "true";
            const fileId = row.getAttribute("data-jhs115-file-id") || "";
            const folderId = row.getAttribute("data-jhs115-folder-id") || "";
            const coverEl = /** @type {HTMLButtonElement | null} */ (row.querySelector(".jhs-115-chooser__cover"));
            const renameEl = /** @type {HTMLButtonElement | null} */ (row.querySelector(".jhs-115-chooser__rename"));
            const deleteEl = /** @type {HTMLButtonElement | null} */ (row.querySelector(".jhs-115-chooser__delete"));
            if (coverEl) coverEl.disabled = batchCoverBusy || rowBusy || !fileId || !folderId;
            if (renameEl) renameEl.disabled = batchCoverBusy || rowBusy || !fileId;
            if (deleteEl) deleteEl.disabled = batchCoverBusy || rowBusy || !fileId;
        }
    };

    /** @param {string} text */
    const setStatus = (text) => {
        status.textContent = text;
        status.hidden = !text;
    };

    const updatePathsInPlace = () => {
        for (const row of list.querySelectorAll(".jhs-115-chooser__row")) {
            const cid = row.getAttribute("data-jhs115-folder-id") || "";
            const pathEl = /** @type {HTMLElement | null} */ (row.querySelector(".jhs-115-chooser__path"));
            if (!pathEl) continue;
            pathEl.hidden = !pathsVisible;
            if (pathsVisible) pathEl.textContent = pathMap[cid] || (cid ? "路径读取中或暂不可用" : "根目录 /");
        }
    };

    const loadPaths = async () => {
        const folderIds = [...new Set(currentMatches.map(item => String(item.folderId ?? "").trim()).filter(Boolean))];
        if (!folderIds.length) return;
        setStatus("正在读取 115 目录路径…");
        try {
            const resolved = await onLoadPaths(folderIds);
            if (scope.disposed) return;
            pathMap = { ...pathMap, ...resolved };
            setStatus("");
            updatePathsInPlace();
        } catch (error) {
            if (!scope.disposed) setStatus(error instanceof Error ? error.message : "路径读取失败，可重试");
        }
    };

    const render = () => {
        currentMatches = rank115Candidates(currentMatches);
        title.textContent = `${carNum} 的 115 匹配 (${currentMatches.length})`;
        list.replaceChildren();
        for (const match of currentMatches) {
            const row = document.createElement("div");
            row.className = `jhs-115-chooser__row${match.lowPriorityReason ? " is-low-priority" : ""}`;
            row.dataset.jhs115FileId = String(match.fileId || "");
            row.dataset.jhs115FolderId = String(match.folderId ?? "").trim();

            const info = document.createElement("div");
            info.className = "jhs-115-chooser__info";
            const nameEl = document.createElement("span");
            nameEl.className = "jhs-115-match-filename";
            nameEl.textContent = String(match.name || "");

            const meta = document.createElement("div");
            meta.className = "jhs-115-chooser__meta";
            const sizeEl = document.createElement("span");
            sizeEl.textContent = format115Size(match.size);
            meta.append(sizeEl);
            if (match.lowPriorityReason) {
                const pill = document.createElement("span");
                pill.className = "jhs-badge jhs-badge--neutral";
                pill.textContent = match.lowPriorityReason;
                meta.append(pill);
            }

            const pathEl = document.createElement("div");
            pathEl.className = "jhs-115-chooser__path";
            pathEl.hidden = !pathsVisible;
            if (pathsVisible) {
                const cid = String(match.folderId ?? "").trim();
                pathEl.textContent = pathMap[cid] || (cid ? "路径读取中或暂不可用" : "根目录 /");
            }
            info.append(nameEl, meta, pathEl);

            const actions = document.createElement("div");
            actions.className = "jhs-115-chooser__actions";
            const split = create115PlaySplitButton({
                document, scope, match, getDefaultMode, isMobile, onPlay,
            });
            const folderBtn = document.createElement("button");
            folderBtn.type = "button";
            folderBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm jhs-115-chooser__folder";
            folderBtn.textContent = "目录";
            folderBtn.disabled = !match.folderId;
            folderBtn.addEventListener("click", () => onOpenFolder(match, folderBtn));

            const subtitleBtn = document.createElement("button");
            subtitleBtn.type = "button";
            subtitleBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm jhs-115-chooser__subtitle";
            subtitleBtn.textContent = "字幕";
            subtitleBtn.addEventListener("click", () => onOpenSubtitle(match, subtitleBtn));

            const coverBtn = document.createElement("button");
            coverBtn.type = "button";
            coverBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm jhs-115-chooser__cover";
            coverBtn.textContent = "封面";
            coverBtn.hidden = typeof onUploadCover !== "function";
            coverBtn.disabled = batchCoverBusy || !hasValidCoverTarget(match);
            coverBtn.addEventListener("click", () => { void onUploadCover?.(match, row, coverBtn); });

            const renameBtn = document.createElement("button");
            renameBtn.type = "button";
            renameBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm jhs-115-chooser__rename";
            renameBtn.textContent = "改名";
            renameBtn.disabled = batchCoverBusy || !match.fileId;
            renameBtn.addEventListener("click", () => { void onRename(match, row, renameBtn); });

            const deleteBtn = document.createElement("button");
            deleteBtn.type = "button";
            deleteBtn.className = "jhs-btn jhs-btn--ghost jhs-btn--danger jhs-btn--sm jhs-115-chooser__delete";
            deleteBtn.textContent = "删除";
            deleteBtn.disabled = batchCoverBusy || !match.fileId;
            deleteBtn.addEventListener("click", () => { void onDelete(match, row, deleteBtn); });

            actions.append(split.group, folderBtn, subtitleBtn, coverBtn, renameBtn, deleteBtn);
            row.append(info, actions);
            list.append(row);
        }
        syncToolbarBusyState();
    };

    rematchBtn.addEventListener("click", () => { void onRematch(rematchBtn); });
    pathBtn.addEventListener("click", () => {
        pathsVisible = !pathsVisible;
        pathBtn.setAttribute("aria-pressed", String(pathsVisible));
        pathBtn.textContent = pathsVisible ? "隐藏路径" : "显示路径";
        updatePathsInPlace();
        if (pathsVisible) void loadPaths();
    });
    batchRenameBtn.addEventListener("click", () => onBatchRename(currentMatches, batchRenameBtn));
    batchCoverBtn.addEventListener("click", () => { void onBatchUploadCover?.(currentMatches, batchCoverBtn); });

    render();
    return {
        root,
        batchCoverBtn,
        setStatus,
        /** @param {boolean} busy */
        setBatchCoverBusy(busy) {
            batchCoverBusy = Boolean(busy);
            syncToolbarBusyState();
        },
        /** @param {any[]} nextMatches */
        updateMatches(nextMatches) {
            currentMatches = rank115Candidates(nextMatches);
            render();
            if (pathsVisible && currentMatches.length) void loadPaths();
        },
        getMatches() { return currentMatches; },
    };
}

/** Build the single-layer JHS delete confirmation dialog view (Cancel on left, Danger on right).
 * @param {{document: Document, match: Record<string, any>, siblings: {all: any[]}, onCancel: () => void, onConfirm: (deleteSiblings: boolean) => void}} options
 */
export function create115DeleteConfirmView({ document, match, siblings, onCancel, onConfirm }) {
    const root = document.createElement("div");
    root.className = "jhs-115-chooser-confirm jhs-form-dialog jhs-ui";

    const message = document.createElement("p");
    message.textContent = `确认将「${String(match?.name || "")}」移入 115 回收站？`;
    root.append(message);

    /** @type {HTMLInputElement | null} */
    let checkbox = null;
    if (siblings.all.length > 0) {
        const label = document.createElement("label");
        label.className = "jhs-option-row";
        checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.className = "jhs-checkbox";
        checkbox.checked = true;
        const text = document.createElement("span");
        text.textContent = `同时移入回收站：${siblings.all.length} 个同名字幕/封面`;
        label.append(checkbox, text);
        const hint = document.createElement("p");
        hint.className = "jhs-115-chooser-confirm__hint";
        hint.textContent = siblings.all.map(item => String(item.name || "")).join("、");
        root.append(label, hint);
    }

    const footer = document.createElement("div");
    footer.className = "jhs-115-chooser-confirm__footer";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "jhs-btn jhs-btn--secondary";
    cancelBtn.textContent = "取消";
    cancelBtn.addEventListener("click", onCancel);

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "jhs-btn jhs-btn--danger";
    confirmBtn.textContent = "移入回收站";
    confirmBtn.addEventListener("click", () => onConfirm(Boolean(checkbox?.checked)));

    footer.append(cancelBtn, confirmBtn);
    root.append(footer);
    return { root, cancelBtn, confirmBtn, checkbox };
}

/** Build the single-file rename dialog view (Cancel on left, Primary on right).
 * @param {{document: Document, match: Record<string, any>, suggestedName: string, siblings: {all: any[]}, onCancel: () => void, onConfirm: (nextName: string) => void}} options
 */
export function create115SingleRenameView({ document, match, suggestedName, siblings, onCancel, onConfirm }) {
    const INVALID_CHARS = /[/\\:*?"<>|\x00-\x1f]/;
    const root = document.createElement("div");
    root.className = "jhs-115-chooser-rename jhs-form-dialog jhs-ui";

    const field = document.createElement("label");
    field.className = "jhs-form-field";
    const label = document.createElement("span");
    label.className = "jhs-form-label";
    label.textContent = "新文件名";
    const input = document.createElement("input");
    input.type = "text";
    input.className = "jhs-field";
    input.value = suggestedName || String(match?.name || "");
    field.append(label, input);
    root.append(field);

    const errorEl = document.createElement("p");
    errorEl.className = "jhs-115-chooser-rename__error";
    errorEl.setAttribute("role", "alert");
    errorEl.hidden = true;
    root.append(errorEl);

    if (siblings.all.length > 0) {
        const hint = document.createElement("p");
        hint.className = "jhs-115-chooser-confirm__hint";
        hint.textContent = `改名后将同步更新 ${siblings.all.length} 个同名字幕/封面：${siblings.all.map(item => String(item.name || "")).join("、")}`;
        root.append(hint);
    }

    const setError = (/** @type {string} */ text) => {
        errorEl.textContent = text;
        errorEl.hidden = !text;
    };

    const submit = () => {
        const nextName = input.value.trim();
        if (!match?.accountId) {
            setError("请重新匹配以确认账号");
            input.focus();
            return;
        }
        if (!nextName) {
            setError("文件名不能为空");
            input.focus();
            return;
        }
        if (INVALID_CHARS.test(nextName)) {
            setError('文件名不能包含 / \\ : * ? " < > | 等非法字符');
            input.focus();
            return;
        }
        setError("");
        onConfirm(nextName);
    };

    input.addEventListener("input", () => {
        if (!errorEl.hidden) setError("");
    });
    input.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        submit();
    });

    const footer = document.createElement("div");
    footer.className = "jhs-115-chooser-confirm__footer";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "jhs-btn jhs-btn--secondary";
    cancelBtn.textContent = "取消";
    cancelBtn.addEventListener("click", onCancel);

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "jhs-btn jhs-btn--primary";
    confirmBtn.textContent = "确认改名";
    confirmBtn.addEventListener("click", submit);

    footer.append(cancelBtn, confirmBtn);
    root.append(footer);
    return { root, input, errorEl, cancelBtn, confirmBtn };
}
