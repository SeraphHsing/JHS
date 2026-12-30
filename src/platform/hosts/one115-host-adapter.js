// @ts-check
import { classifyOne15Frame } from "../../core/site-context.js";

/** Maximum directory pages scanned on demand when resolving a row pickCode. */
export const MAX_PICKCODE_SCAN_PAGES = 10;

const MODERN_LIST_SELECTOR = '.file-list-wrap[data-netdisk-keyboard="true"][data-netdisk-list-selectable="true"]';
const MODERN_ROW_SELECTOR = ".file-list-item[data-file-id]";
const CLASSIC_ROW_SELECTOR = 'li[rel="item"]';
const GRID_ACTIVE_SELECTOR = 'button[data-netdisk-view="grid"] .ifm-thumb.blue';
const GRID_CONTAINER_SELECTOR = '.file-grid-item, .list-thumb, [data-view="grid"]';
const MODERN_TOOLBAR_SELECTOR = 'div[data-netdisk-toolbar="true"]';
const CLASSIC_TOP_PANEL_SELECTOR = "#js_top_panel_box .left-tvf";
const CLASSIC_CONTEXT_MENU_SELECTOR = "#js_float_content";
const CLOUD_DOWNLOAD_PATH_PATTERN = /^\/storage\/clouddownload(?:\/|$)/;
const DIGITS_ONLY_PATTERN = /^\d+$/;

/** @typedef {"modern-list" | "classic-list" | "cloud-download" | "grid-or-unsupported"} One15ViewMode */
/** @typedef {{key: string, rowEl: Element, mainRowEl: Element | null, checkboxEl: HTMLInputElement | null, iconSlotEl: Element | null, nameLineEl: Element | null, nameEl: Element | null, sizeEl: Element | null, typeEl: Element | null, timeEl: Element | null, hoverOpsEl: Element | null, name: string, isFolder: boolean, fileId: string, folderCid: string, parentFolderId: string, ext: string, selected: boolean}} One15RowDescriptor */
/** @typedef {{cid: string, entries: Map<string, string>, nextOffset: number, pagesScanned: number, exhausted: boolean}} PickCodeCache */

/** @param {string} name */
function extractExtension(name) {
    const dot = name.lastIndexOf(".");
    if (dot <= 0 || dot === name.length - 1) return "";
    return name.slice(dot + 1).toLowerCase();
}

/** @param {Window | null | undefined} win */
function isCompactOrTouchViewport(win) {
    if (!win) return false;
    const width = Number(win.innerWidth);
    if (Number.isFinite(width) && width > 0 && width < 768) return true;
    try {
        return Boolean(win.matchMedia?.("(pointer: coarse)")?.matches);
    } catch {
        /* matchMedia unavailable in host environment */
        return false;
    }
}

/** @param {Element} rowEl */
function findModernHoverOpsBar(rowEl) {
    const candidates = rowEl.querySelectorAll("div.hidden");
    for (const candidate of candidates) {
        if (candidate.classList.contains("group-hover:flex")) return candidate;
    }
    return null;
}

/** @param {unknown} error */
function isAbortError(error) {
    return Boolean(error && typeof error === "object" && /** @type {{name?: string}} */ (error).name === "AbortError");
}

/** Resolve the active modern or classic 115.com toolbar mount target.
 * @param {Document | null | undefined} doc
 * @returns {{container: Element, before: Element | null} | null}
 */
function findTopBarTarget(doc) {
    if (!doc) return null;
    const toolbar = doc.querySelector(MODERN_TOOLBAR_SELECTOR);
    if (toolbar) {
        const uploadTrigger = toolbar.querySelector('button[data-netdisk-upload-trigger="true"]');
        if (uploadTrigger) {
            if (uploadTrigger.parentElement === toolbar) {
                return { container: toolbar, before: null };
            }
            let candidate = uploadTrigger.parentElement;
            while (candidate && candidate.parentElement && candidate.parentElement !== toolbar) {
                candidate = candidate.parentElement;
            }
            if (candidate && candidate.parentElement === toolbar) {
                return { container: candidate, before: null };
            }
        }
        const leftGroup = toolbar.querySelector(":scope > div");
        if (leftGroup) return { container: leftGroup, before: null };
        const viewToggle = toolbar.querySelector('button[data-netdisk-view="list"], button[data-netdisk-view="grid"]');
        if (viewToggle?.parentElement) return { container: viewToggle.parentElement, before: viewToggle };
        return { container: toolbar, before: null };
    }
    const classicTarget = doc.querySelector(CLASSIC_TOP_PANEL_SELECTOR);
    if (classicTarget) return { container: classicTarget, before: null };
    return null;
}

/** Anti-corruption layer isolating all 115.com native DOM selectors and view transitions. */
export class One115HostAdapter {
    /**
     * @param {Document} doc
     * @param {Window | null} [win]
     * @param {{logger?: {debug?: (...args: unknown[]) => void}}} [options]
     */
    constructor(doc, win = doc?.defaultView ?? null, options = {}) {
        this.document = doc;
        this.window = win;
        this.logger = options.logger ?? null;
        /** @type {string | null} */
        this._lastContextKey = null;
        /** @type {PickCodeCache | null} */
        this._pickCodeCache = null;
    }

    /** Detect the active 115.com view following the strict 5-step L1 + L2 order.
     * @returns {One15ViewMode}
     */
    detectViewMode() {
        const doc = this.document;
        if (!doc) return "grid-or-unsupported";

        // Step 1: explicit grid flags or compact/touch viewport always disable list injection.
        if (
            doc.querySelector(GRID_ACTIVE_SELECTOR)
            || doc.querySelector(GRID_CONTAINER_SELECTOR)
            || isCompactOrTouchViewport(this.window)
        ) {
            return "grid-or-unsupported";
        }

        // Step 2: cloud download SPA route.
        try {
            const href = this.window?.location?.href;
            if (href && CLOUD_DOWNLOAD_PATH_PATTERN.test(new URL(href).pathname)) {
                return "cloud-download";
            }
        } catch {
            /* malformed location falls through to container checks */
        }

        // Step 3: modern SPA list container.
        if (doc.querySelector(MODERN_LIST_SELECTOR)) return "modern-list";

        // Step 4: classic L2 list container (never suppressed solely by missing modern container).
        if (doc.querySelector(CLASSIC_ROW_SELECTOR) || doc.querySelector("#js_top_panel_box")) {
            return "classic-list";
        }

        // Step 5: neither modern nor classic container is present.
        return "grid-or-unsupported";
    }

    /** Whether a supported desktop list view is currently active. */
    isDesktopListActive() {
        const mode = this.detectViewMode();
        return mode === "modern-list" || mode === "classic-list";
    }

    /** Read the current directory cid from URL query parameters, defaulting to "0". */
    getCurrentCid() {
        try {
            const href = this.window?.location?.href;
            if (!href) return "0";
            const cid = new URL(href).searchParams.get("cid") || "";
            return DIGITS_ONLY_PATTERN.test(cid) ? cid : "0";
        } catch {
            /* fallback to root cid when URL cannot be parsed */
            return "0";
        }
    }

    /** Clear the in-memory per-directory pickCode cache. */
    clearPickCodeCache() {
        this._pickCodeCache = null;
    }

    /** Enumerate currently visible rows without double-scanning nested modern wrappers.
     * @returns {One15RowDescriptor[]}
     */
    listVisibleRows() {
        const mode = this.detectViewMode();
        const currentCid = this.getCurrentCid();
        if (mode === "modern-list") {
            return [...this.document.querySelectorAll(MODERN_ROW_SELECTOR)].map((rowEl) => {
                const fileId = rowEl.getAttribute("data-file-id") || "";
                const folderWrapper = rowEl.querySelector("[data-netdisk-folder-cid]");
                const folderCid = folderWrapper?.getAttribute("data-netdisk-folder-cid") || "";
                const typeEl = rowEl.querySelector("[data-netdisk-type]");
                const isFolder = Boolean(folderWrapper) || typeEl?.textContent?.trim() === "文件夹";
                const mainRowEl = rowEl.querySelector('[data-netdisk-list-row="true"]');
                const checkboxEl = /** @type {HTMLInputElement | null} */ (rowEl.querySelector('.checkbox-area.sel-label input[type="checkbox"]'));
                const iconSlotEl = rowEl.querySelector("div.flex-shrink-0.w-10");
                const nameLineEl = rowEl.querySelector('[data-netdisk-name-line="true"]');
                const nameEl = nameLineEl?.querySelector(".file-name-responsive") || rowEl.querySelector(".file-name-responsive");
                const sizeEl = rowEl.querySelector("[data-netdisk-size]");
                const timeEl = rowEl.querySelector("[data-netdisk-time]");
                const hoverOpsEl = findModernHoverOpsBar(rowEl);
                const name = (nameEl?.getAttribute("title") || nameEl?.querySelector("span")?.textContent || nameEl?.textContent || "").trim();
                const selected = Boolean(checkboxEl?.checked || rowEl.getAttribute("aria-selected") === "true");
                return {
                    key: fileId || folderCid,
                    rowEl,
                    mainRowEl,
                    checkboxEl,
                    iconSlotEl,
                    nameLineEl,
                    nameEl,
                    sizeEl,
                    typeEl,
                    timeEl,
                    hoverOpsEl,
                    name,
                    isFolder,
                    fileId,
                    folderCid,
                    parentFolderId: currentCid,
                    ext: isFolder ? "" : extractExtension(name),
                    selected,
                };
            });
        }
        if (mode === "classic-list") {
            return [...this.document.querySelectorAll(CLASSIC_ROW_SELECTOR)].map((rowEl) => {
                const fileId = rowEl.getAttribute("file_id") || rowEl.getAttribute("data-file-id") || "";
                const folderCid = rowEl.getAttribute("cate_id") || "";
                const isFolder = Boolean(folderCid && folderCid !== "0") || rowEl.getAttribute("file_type") === "0";
                const checkboxEl = /** @type {HTMLInputElement | null} */ (rowEl.querySelector('input[type="checkbox"]'));
                const nameLineEl = rowEl.querySelector(".file-name-wrap");
                const nameEl = nameLineEl?.querySelector("a.name") || nameLineEl?.querySelector("a") || nameLineEl;
                const iconSlotEl = nameLineEl?.previousElementSibling ?? null;
                const hoverOpsEl = rowEl.querySelector(".file-opr");
                const name = (nameEl?.getAttribute("title") || rowEl.getAttribute("title") || nameEl?.textContent || "").trim();
                const selected = Boolean(rowEl.classList.contains("selected") || checkboxEl?.checked);
                return {
                    key: fileId || folderCid,
                    rowEl,
                    mainRowEl: rowEl,
                    checkboxEl,
                    iconSlotEl,
                    nameLineEl,
                    nameEl,
                    sizeEl: null,
                    typeEl: null,
                    timeEl: null,
                    hoverOpsEl,
                    name,
                    isFolder,
                    fileId,
                    folderCid,
                    parentFolderId: currentCid,
                    ext: isFolder ? "" : extractExtension(name),
                    selected,
                };
            });
        }
        return [];
    }

    /** Return all currently selected visible rows. */
    getSelectedRows() {
        return this.listVisibleRows().filter((row) => row.selected);
    }

    /** Record the row associated with a contextmenu event target.
     * @param {EventTarget | null} targetEl
     */
    rememberContextRow(targetEl) {
        if (!targetEl || typeof (/** @type {Element} */ (targetEl).closest) !== "function") {
            this._lastContextKey = null;
            return null;
        }
        const rowEl = /** @type {Element} */ (targetEl).closest(`${MODERN_ROW_SELECTOR}, ${CLASSIC_ROW_SELECTOR}`);
        if (!rowEl) {
            this._lastContextKey = null;
            return null;
        }
        const match = this.listVisibleRows().find((row) => row.rowEl === rowEl) ?? null;
        this._lastContextKey = match?.key || null;
        return match;
    }

    /** Return the effective rows targeted by the last context menu action. */
    getContextRows() {
        const rows = this.listVisibleRows();
        const selected = rows.filter((row) => row.selected);
        if (!this._lastContextKey) return selected;
        const contextRow = rows.find((row) => row.key === this._lastContextKey) ?? null;
        if (!contextRow) return selected;
        if (selected.some((row) => row.key === contextRow.key)) return selected;
        return [contextRow];
    }

    /** Resolve a row's pickCode lazily via paginated directory listing (in-memory only).
     * @param {Pick<One15RowDescriptor, "isFolder"> & {fileId?: string, folderCid?: string}} row
     * @param {{offline: {listDirectory: (provider: string, cid: string, options: {offset: number, limit: number, scope?: unknown}) => Promise<{items?: any[], nextOffset?: number, hasMore?: boolean}>}, scope?: {signal?: AbortSignal}, maxPages?: number}} options
     * @returns {Promise<{ok: true, pickCode: string} | {ok: false, reason: "missing-id" | "aborted" | "cid-changed" | "scan-limit-exceeded" | "not-found", message: string}>}
     */
    async resolveRowPickCode(row, { offline, scope, maxPages = MAX_PICKCODE_SCAN_PAGES }) {
        const currentCid = this.getCurrentCid();
        const targetId = String(row?.isFolder ? (row.folderCid || row.fileId || "") : (row?.fileId || row?.folderCid || ""));
        if (!targetId) {
            return { ok: false, reason: "missing-id", message: "未找到该条目的 115 ID，已回退官方网页播放" };
        }
        if (scope?.signal?.aborted) {
            return { ok: false, reason: "aborted", message: "已取消定位" };
        }
        if (!this._pickCodeCache || this._pickCodeCache.cid !== currentCid) {
            this._pickCodeCache = { cid: currentCid, entries: new Map(), nextOffset: 0, pagesScanned: 0, exhausted: false };
        }
        const cache = this._pickCodeCache;
        const cached = cache.entries.get(targetId);
        if (cached) return { ok: true, pickCode: cached };

        const pageLimit = Math.max(1, Math.trunc(maxPages || MAX_PICKCODE_SCAN_PAGES));
        while (!cache.exhausted && cache.pagesScanned < pageLimit) {
            if (scope?.signal?.aborted) {
                return { ok: false, reason: "aborted", message: "已取消定位" };
            }
            if (this.getCurrentCid() !== currentCid) {
                this.clearPickCodeCache();
                return { ok: false, reason: "cid-changed", message: "目录已切换，已取消定位" };
            }
            /** @type {{items?: any[], nextOffset?: number, hasMore?: boolean}} */
            let page;
            try {
                page = await offline.listDirectory("one115", currentCid, { offset: cache.nextOffset, limit: 100, scope });
            } catch (error) {
                if (scope?.signal?.aborted || isAbortError(error)) {
                    return { ok: false, reason: "aborted", message: "已取消定位" };
                }
                throw error;
            }
            if (scope?.signal?.aborted) {
                return { ok: false, reason: "aborted", message: "已取消定位" };
            }
            if (this.getCurrentCid() !== currentCid) {
                this.clearPickCodeCache();
                return { ok: false, reason: "cid-changed", message: "目录已切换，已取消定位" };
            }
            const items = Array.isArray(page?.items) ? page.items : [];
            for (const item of items) {
                // Folders normalize fileId to ""; key strictly by non-empty fileId or folderId.
                const id = String(item?.fileId || item?.folderId || "");
                const pickCode = String(item?.pickCode || "");
                if (id && pickCode) cache.entries.set(id, pickCode);
            }
            cache.pagesScanned += 1;
            const nextOffset = Number(page?.nextOffset);
            cache.nextOffset = Number.isFinite(nextOffset) && nextOffset >= 0 ? nextOffset : cache.nextOffset + items.length;
            cache.exhausted = !page?.hasMore || items.length === 0;

            const found = cache.entries.get(targetId);
            if (found) return { ok: true, pickCode: found };
        }

        if (!cache.exhausted && cache.pagesScanned >= pageLimit) {
            return {
                ok: false,
                reason: "scan-limit-exceeded",
                message: `当前目录条目较多，未在前 ${pageLimit} 页定位到该文件，已回退官方网页播放`,
            };
        }
        return { ok: false, reason: "not-found", message: "当前目录未定位到该文件播放码，已回退官方网页播放" };
    }

    /** Mount the JHS top-bar shortcut button into modern or classic toolbars with self-healing remount.
     * @param {Element} buttonEl
     * @param {import("../../core/lifecycle-scope.js").LifecycleScope} [scope]
     */
    mountTopBarEntry(buttonEl, scope) {
        scope?.assertActive?.();
        const doc = this.document;
        const win = this.window;
        let disposed = false;
        let scheduled = false;
        let loggedMiss = false;

        const ensureMounted = () => {
            scheduled = false;
            if (disposed) return;
            const target = findTopBarTarget(doc);
            if (!target) {
                if (!loggedMiss) {
                    loggedMiss = true;
                    this.logger?.debug?.("one115 top bar mount skipped: toolbar not found");
                }
                return;
            }
            if (buttonEl.isConnected && target.container.contains(buttonEl)) return;
            if (target.before && target.container.contains(target.before)) {
                target.container.insertBefore(buttonEl, target.before);
            } else {
                target.container.append(buttonEl);
            }
        };

        const scheduleEnsure = () => {
            if (scheduled || disposed) return;
            scheduled = true;
            queueMicrotask(ensureMounted);
        };

        // Attempt synchronous mount first so callers and existing suites see it immediately when present.
        ensureMounted();

        /** @type {MutationObserver | null} */
        let observer = null;
        if (doc?.body) {
            observer = new MutationObserver(scheduleEnsure);
            observer.observe(doc.body, { childList: true, subtree: true });
        }
        if (win) {
            win.addEventListener("popstate", scheduleEnsure);
            win.addEventListener("hashchange", scheduleEnsure);
        }

        const cleanup = () => {
            if (disposed) return;
            disposed = true;
            observer?.disconnect();
            observer = null;
            if (win) {
                win.removeEventListener("popstate", scheduleEnsure);
                win.removeEventListener("hashchange", scheduleEnsure);
            }
            buttonEl.remove();
        };
        try {
            scope?.addCleanup(cleanup);
        } catch (error) {
            cleanup();
            throw error;
        }
        return cleanup;
    }

    /** Locate a real context menu overlay, rejecting row hover action bars.
     * @param {Node | null | undefined} node
     * @returns {Element | null}
     */
    findContextMenuRoot(node) {
        if (!node || node.nodeType !== 1) return null;
        const element = /** @type {Element} */ (node);
        if (element.matches(CLASSIC_CONTEXT_MENU_SELECTOR)) return element;
        const isModernMenu = (/** @type {Element} */ el) => (
            el.tagName === "DIV"
            && el.classList.contains("fixed")
            && Boolean(el.querySelector("button[data-menu-action]"))
        );
        if (isModernMenu(element)) return element;
        const fixedCandidates = element.querySelectorAll("div.fixed");
        for (const candidate of fixedCandidates) {
            if (isModernMenu(candidate)) return candidate;
        }
        return element.querySelector(CLASSIC_CONTEXT_MENU_SELECTOR);
    }

    /** Inject JHS context menu buttons using pure DOM APIs (zero innerHTML).
     * @param {{menuRoot: Element | null, items: Array<{id: string, label: string, disabled?: boolean, title?: string}>, onSelect: (item: {id: string, label: string, disabled?: boolean, title?: string}, event: MouseEvent) => void}} options
     */
    injectContextMenuItems({ menuRoot, items, onSelect }) {
        if (!menuRoot || !Array.isArray(items) || !items.length) return () => {};
        for (const existing of menuRoot.querySelectorAll("[data-jhs-context-menu]")) existing.remove();
        const doc = menuRoot.ownerDocument || this.document;
        const group = doc.createElement("div");
        group.setAttribute("data-jhs-context-menu", "true");
        group.className = "jhs-115-menu-group";
        for (const item of items) {
            const button = doc.createElement("button");
            button.type = "button";
            button.className = "jhs-115-menu-item";
            button.setAttribute("data-jhs-menu-id", item.id);
            button.textContent = item.label;
            if (item.disabled) button.disabled = true;
            if (item.title) button.title = item.title;
            button.addEventListener("click", (event) => onSelect(item, event));
            group.append(button);
        }
        menuRoot.append(group);
        return () => { group.remove(); };
    }

    /** Insert a JHS info card into a visible row and return its cleanup handle.
     * @param {One15RowDescriptor} row
     * @param {Element} cardEl
     */
    insertRowInfoCard(row, cardEl) {
        if (!row?.rowEl || !cardEl) return () => {};
        for (const existing of row.rowEl.querySelectorAll("[data-jhs-115-info-card]")) existing.remove();
        cardEl.setAttribute("data-jhs-115-info-card", "true");
        const anchor = row.nameLineEl || row.mainRowEl;
        if (anchor && anchor.parentElement) anchor.after(cardEl);
        else row.rowEl.append(cardEl);
        return () => { cardEl.remove(); };
    }

    /** Replace the row icon image with a JHS avatar element and restore it on cleanup.
     * @param {One15RowDescriptor} row
     * @param {Element} avatarEl
     */
    insertRowAvatar(row, avatarEl) {
        if (!row?.rowEl || !avatarEl) return () => {};
        for (const existing of row.rowEl.querySelectorAll("[data-jhs-115-avatar]")) existing.remove();
        avatarEl.setAttribute("data-jhs-115-avatar", "true");
        if (row.iconSlotEl) {
            const nativeImg = /** @type {HTMLImageElement | null} */ (row.iconSlotEl.querySelector("img.w-8.h-8.object-contain") || row.iconSlotEl.querySelector("img"));
            const prevHidden = nativeImg ? nativeImg.hidden : false;
            if (nativeImg) nativeImg.hidden = true;
            row.iconSlotEl.append(avatarEl);
            return () => {
                avatarEl.remove();
                if (nativeImg) nativeImg.hidden = prevHidden;
            };
        }
        if (row.nameLineEl?.parentElement) {
            row.nameLineEl.before(avatarEl);
            return () => { avatarEl.remove(); };
        }
        return () => {};
    }

    /** Insert an inline PotPlayer button into the native hover ops bar or fallback container.
     * @param {One15RowDescriptor} row
     * @param {Element} btnEl
     */
    insertInlinePotPlayer(row, btnEl) {
        if (!row?.rowEl || !btnEl) return () => {};
        for (const existing of row.rowEl.querySelectorAll("[data-jhs-115-potplayer]")) existing.remove();
        btnEl.setAttribute("data-jhs-115-potplayer", "true");
        if (row.hoverOpsEl) {
            const innerBar = row.hoverOpsEl.querySelector("div.flex.items-center.bg-white");
            if (innerBar) {
                btnEl.setAttribute("data-jhs-potplayer-host", "inner");
                innerBar.prepend(btnEl);
                return () => { btnEl.remove(); };
            }
            btnEl.setAttribute("data-jhs-potplayer-host", "outer");
            row.hoverOpsEl.prepend(btnEl);
            return () => { btnEl.remove(); };
        }
        if (row.nameLineEl) {
            btnEl.setAttribute("data-jhs-potplayer-host", "outer");
            row.nameLineEl.append(btnEl);
            return () => { btnEl.remove(); };
        }
        return () => {};
    }

    /** Update the visible row name text and tooltip title without altering layout.
     * @param {One15RowDescriptor} row
     * @param {string} nextName
     */
    updateRowDisplayName(row, nextName) {
        if (!row?.nameEl) return;
        row.nameEl.setAttribute("title", nextName);
        const span = row.nameEl.querySelector("span");
        if (span) span.textContent = nextName;
        else row.nameEl.textContent = nextName;
    }

    /** Observe view switches (including grid -> list remount), cid changes and row updates.
     * @param {(event: {mode: One15ViewMode, cid: string, modeChanged: boolean, cidChanged: boolean, rowsChanged: boolean}) => void} callback
     * @param {import("../../core/lifecycle-scope.js").LifecycleScope} [scope]
     */
    observeViewAndRows(callback, scope) {
        const doc = this.document;
        const win = this.window;
        if (!doc?.body) return () => {};

        let lastMode = this.detectViewMode();
        let lastCid = this.getCurrentCid();
        const computeRowsSignature = () => this.listVisibleRows().map((row) => `${row.key}:${row.isFolder ? 1 : 0}`).join("|");
        let lastRowsSig = computeRowsSignature();
        let scheduled = false;
        let disposed = false;

        const check = () => {
            scheduled = false;
            if (disposed) return;
            const mode = this.detectViewMode();
            const cid = this.getCurrentCid();
            const rowsSig = computeRowsSignature();
            const modeChanged = mode !== lastMode;
            const cidChanged = cid !== lastCid;
            const rowsChanged = rowsSig !== lastRowsSig;
            if (!modeChanged && !cidChanged && !rowsChanged) return;
            lastMode = mode;
            lastCid = cid;
            lastRowsSig = rowsSig;
            if (cidChanged || mode === "grid-or-unsupported") this.clearPickCodeCache();
            callback({ mode, cid, modeChanged, cidChanged, rowsChanged });
        };

        const scheduleCheck = () => {
            if (scheduled || disposed) return;
            scheduled = true;
            queueMicrotask(check);
        };

        const observer = new MutationObserver(scheduleCheck);
        observer.observe(doc.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["class", "data-view"],
        });
        if (win) {
            win.addEventListener("resize", scheduleCheck);
            win.addEventListener("popstate", scheduleCheck);
            win.addEventListener("hashchange", scheduleCheck);
        }

        const cleanup = () => {
            if (disposed) return;
            disposed = true;
            observer.disconnect();
            if (win) {
                win.removeEventListener("resize", scheduleCheck);
                win.removeEventListener("popstate", scheduleCheck);
                win.removeEventListener("hashchange", scheduleCheck);
            }
        };
        scope?.addCleanup(cleanup);
        return cleanup;
    }

    /** Observe dynamic top-frame role transitions (spa-top <-> shell-top).
     * @param {(event: {previousRole: "ignored-frame" | "content-frame" | "shell-top" | "spa-top", role: "ignored-frame" | "content-frame" | "shell-top" | "spa-top"}) => void} callback
     * @param {import("../../core/lifecycle-scope.js").LifecycleScope} [scope]
     */
    observeFrameRoleChange(callback, scope) {
        const doc = this.document;
        const win = this.window;
        if (!doc?.body || !win) return () => {};
        const initialRole = classifyOne15Frame(win, doc);
        if (initialRole !== "spa-top" && initialRole !== "shell-top") return () => {};

        /** @type {"ignored-frame" | "content-frame" | "shell-top" | "spa-top"} */
        let currentRole = initialRole;
        let scheduled = false;
        let disposed = false;

        const check = () => {
            scheduled = false;
            if (disposed) return;
            const nextRole = classifyOne15Frame(win, doc);
            if (nextRole === currentRole) return;
            const previousRole = currentRole;
            currentRole = nextRole;
            callback({ previousRole, role: nextRole });
        };

        const scheduleCheck = () => {
            if (scheduled || disposed) return;
            scheduled = true;
            queueMicrotask(check);
        };

        const observer = new MutationObserver(scheduleCheck);
        observer.observe(doc.body, { childList: true, subtree: true });
        const cleanup = () => {
            if (disposed) return;
            disposed = true;
            observer.disconnect();
        };
        scope?.addCleanup(cleanup);
        return cleanup;
    }
}

/** @param {Document} doc @param {Window | null} [win] @param {{logger?: {debug?: (...args: unknown[]) => void}}} [options] */
export function createOne115HostAdapter(doc, win = doc?.defaultView ?? null, options = {}) {
    return new One115HostAdapter(doc, win, options);
}
