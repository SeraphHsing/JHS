// @ts-check
import { acquireButtonBusy } from "../../core/button-busy.js";
import { openOwnedDialog } from "../../core/dialog-shell.js";
import { isMobileMode } from "../../core/dom-actions.js";
import { observeDocumentElements } from "../../core/document-element-observer.js";

import { OneOneFiveMatchService } from "../../services/one-one-five-match-service.js";
import { create115RenamePreview } from "../../ui/detail/one115-rename-preview.js";
import {
    create115Chooser,
    create115DeleteConfirmView,
    create115PlaySplitButton,
    create115SingleRenameView,
} from "../../ui/detail/one115-chooser.js";

import { PRODUCT_NAMES } from "../../core/product-names.js";

import { escapeHtml } from "../../core/constants.js";
import { readListItem } from "../../core/list-item-reader.js";
import { mapLimit, parseBooleanSetting } from "../../core/feature-helpers.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { format115Size, normalize115Keyword, preview115Rename } from "./one-one-five-utils.js";

const POTPLAYER_CLIPBOARD_URI = "potplayer:///clipboard";

/** Own optional 115 file matching on supported list and detail surfaces. */
export class OneOneFiveMatchController {
    /** @param {{document: Document, window: Window & typeof globalThis, route: string, host: any, offline: any, match?: any, settings: any, events: any, dialog: any, ui: any, notifications: any, clipboard?: any, openSubtitle?: (payload: any) => Promise<any>, scope: LifecycleScope, diagnostics: any}} options */
    constructor(options) {
        this.document = options.document;
        this.window = options.window;
        this.route = options.route;
        this.host = options.host;
        this.offline = options.offline;
        this.match = options.match ?? new OneOneFiveMatchService(options.offline);
        this.settings = options.settings;
        this.events = options.events;
        this.dialog = options.dialog;
        this.ui = options.ui;
        this.notifications = options.notifications;
        this.clipboard = options.clipboard;
        this.openSubtitle = options.openSubtitle;
        this.scope = options.scope;
        this.diagnostics = options.diagnostics;
        this.matchGeneration = 0;
        this.concurrency = 4;
        this.cacheMinutes = 60;
        this.lifecycleScope = null;
        this.releaseMatchScope = null;
        this.observer = null;
        this.unsubscribeItems = null;
        this.flushTimer = null;
        this.flushTimerCleanup = null;
        this.pendingCards = new Set();
        /** @type {LifecycleScope | null} */ this.renameScope = null;
        /** @type {LifecycleScope | null} */ this.chooserScope = null;
        /** @type {Set<string>} */ this.activeFileRenames = new Set();
        this.disposed = false;
        this.managedByFeature = true;
        this.runtimeStatus = "managed-feature";
    }

    getName() { return "OneOneFiveMatchPlugin"; }

    /** Compatibility accessor for old diagnostics and integrations during migration. @param {string} name */
    getRuntimeService(name) {
        const services = /** @type {Record<string, any>} */ ({
            host: this.host, offline: this.offline, settings: this.settings, events: this.events,
            dialog: this.dialog, scope: () => Promise.resolve(this.lifecycleScope ?? this.scope),
        });
        return services[name];
    }

    start() {
        this.scope.assertActive();
        this.scope.listen(this.settings, "settings.changed", (/** @type {any} */ event) => {
            const names = event.detail?.names;
            if (names?.some((/** @type {string} */ name) => ["enable115Match", "oneOneFiveConcurrency", "oneOneFiveCacheMinutes"].includes(name))) {
                void this.configureMatching().catch((error) => this.report("115 匹配设置更新失败", error));
            }
        });
        if (this.events?.on) this.scope.addCleanup(this.events.on("subtitle.uploaded", () => {
            this.match.clear();
            return this.configureMatching().catch(error => this.report("115 字幕状态刷新失败", error));
        }));
        this.scope.addCleanup(() => this.dispose());
        void this.configureMatching().catch((error) => this.report("115 匹配启动失败", error));
        return true;
    }

    async configureMatching() {
        const generation = ++this.matchGeneration;
        this.stopMatching();
        const enabled = parseBooleanSetting(this.settings.snapshot().enable115Match, false);
        if (!enabled || this.disposed || this.scope.disposed || generation !== this.matchGeneration) return;
        const scope = this.lifecycleScope = new LifecycleScope(`115-match:${generation}`);
        this.releaseMatchScope = this.scope.addCleanup(() => {
            if (this.lifecycleScope === scope) this.lifecycleScope = null;
            scope.dispose();
        });
        await this.mountMatching(scope);
    }

    stopMatching() {
        this.releaseMatchScope?.();
        this.releaseMatchScope = null;
        this.lifecycleScope?.dispose();
        this.lifecycleScope = null;
        this.unsubscribeItems?.();
        this.unsubscribeItems = null;
        this.flushTimerCleanup?.();
        this.flushTimerCleanup = null;
        this.flushTimer = null;
        this.pendingCards.clear();
        this.observer?.disconnect();
        this.observer = null;
        for (const node of this.document.querySelectorAll(".jhs-115-match,.jhs-115-list-match")) node.remove();
        for (const card of this.document.querySelectorAll("[data-jhs115-observed],[data-jhs115-state]")) {
            card.removeAttribute("data-jhs115-observed");
            card.removeAttribute("data-jhs115-state");
        }
    }

    /** @param {LifecycleScope} scope */
    async mountMatching(scope) {
        if (scope.disposed || this.lifecycleScope !== scope) return;
        this.watchOwnedDetails(scope);
        if (this.route === "detail") await this.mountDetailMatching(scope);
        if (this.route === "list") await this.mountListMatching(scope);
    }

    /** @param {LifecycleScope} scope */
    watchOwnedDetails(scope) {
        const selector = ".jhs-fc2-workspace[data-jhs-movie-code]";
        /** @type {Map<Element, LifecycleScope>} */ const surfaces = new Map();
        const refresh = () => {
            for (const [root, owned] of surfaces) if (!root.isConnected) { owned.dispose(); surfaces.delete(root); }
            for (const root of this.document.querySelectorAll(selector)) {
                const summary = root.querySelector(".jhs-fc2-resource-stack");
                if (!summary || surfaces.has(root)) continue;
                const movie = { carNum: root.getAttribute("data-jhs-movie-code") };
                if (!normalize115Keyword(movie.carNum)) continue;
                const owned = new LifecycleScope("115-match:fc2");
                const release = scope.addCleanup(() => owned.dispose());
                owned.addCleanup(release);
                surfaces.set(root, owned);
                void this.mountDetailMatching(scope, null, { movie, summary, owned });
            }
        };
        refresh();
        observeDocumentElements(scope, this.document.body, refresh);
    }

    /** @param {LifecycleScope} scope @param {any} [continuation] @param {{movie: any, summary: Element, owned: LifecycleScope}} [surface] @param {boolean} [force] */
    async mountDetailMatching(scope, continuation = null, surface, force = false) {
        const movie = surface?.movie ?? this.host.readMovieRef(), carNum = movie?.carNum, keyword = normalize115Keyword(carNum);
        if (!keyword) return;
        const summary = surface?.summary ?? this.host.locateDetailSlots()?.summary;
        if (!summary) return;
        const owner = surface?.owned ?? scope;
        const current = () => this.isCurrent(scope) && !owner.disposed && summary.isConnected;
        const block = this.document.createElement("div");
        block.className = "panel-block jhs-115-match";
        const label = this.document.createElement("strong");
        label.textContent = `${PRODUCT_NAMES.one115} 匹配：`;
        block.append(label, this.document.createTextNode("匹配中"));
        const previous = summary.querySelector(":scope > .jhs-115-match");
        const restoreFocus = previous?.contains(this.document.activeElement);
        previous?.remove();
        summary.append(block);
        try {
            const cacheMinutes = this.readCacheMinutes();
            const result = await this.match.matchMovie(movie, { scope: owner, ttlMs: cacheMinutes * 60_000, continuation, force });
            if (!current()) return;
            this.renderDetailBlock({ block, label, result, carNum, scope, owner, surface });
        } catch (error) {
            if (!current()) return;
            block.replaceChildren(label, this.document.createTextNode("匹配失败，请登录后重试 "));
            const login = this.document.createElement("a");
            login.className = "jhs-btn jhs-btn--ghost";
            login.href = this.offline.getIntegrationHomeUrl("one115");
            login.target = "_blank";
            login.rel = "noopener noreferrer";
            login.textContent = "去登录";
            block.append(login, this.createRetryButton(() => this.mountDetailMatching(scope, null, surface, true)));
            this.report("115 匹配失败", error);
        } finally {
            if (restoreFocus && current() && this.document.activeElement === this.document.body) {
                /** @type {HTMLElement | null} */ (block.querySelector("button,a[href]") || null)?.focus({ preventScroll: true });
            }
        }
    }

    /** Render Q20 A single-line compact detail bar (or legacy empty-match retry text).
     * @param {{block: HTMLElement, label: HTMLElement, result: {matches: any[], complete: boolean, continuation: any}, carNum: string, scope: LifecycleScope, owner: LifecycleScope, surface?: any}} options
     */
    renderDetailBlock({ block, label, result, carNum, scope, owner, surface }) {
        const matches = result.matches;
        const current = () => this.isCurrent(scope) && !owner.disposed && block.isConnected;
        if (!matches.length) {
            block.replaceChildren(label);
            if (!result.complete) {
                const more = this.document.createElement("button");
                more.type = "button";
                more.className = "jhs-btn jhs-btn--secondary";
                more.textContent = "结果未完整 · 继续加载";
                more.addEventListener("click", () => {
                    if (current()) void this.mountDetailMatching(scope, result.continuation, surface);
                });
                block.append(more);
            }
            block.append(
                this.document.createTextNode(result.complete ? "未匹配 " : "尚未匹配 "),
                this.createRetryButton(() => this.mountDetailMatching(scope, null, surface, true)),
            );
            return;
        }

        const bar = this.document.createElement("div");
        bar.className = "jhs-115-detail-bar";
        const left = this.document.createElement("div");
        left.className = "jhs-115-detail-bar__left";
        const badge = this.document.createElement("span");
        badge.className = "jhs-115-detail-badge";
        badge.textContent = matches.length > 1 ? `${PRODUCT_NAMES.one115} ×${matches.length}` : PRODUCT_NAMES.one115;
        badge.title = matches[0]?.name || "";
        left.append(badge);
        if (matches[0]?.lowPriorityReason) {
            const pill = this.document.createElement("span");
            pill.className = "jhs-badge jhs-badge--neutral";
            pill.textContent = matches[0].lowPriorityReason;
            left.append(pill);
        }
        if (!result.complete) {
            const more = this.document.createElement("button");
            more.type = "button";
            more.className = "jhs-btn jhs-btn--ghost jhs-btn--sm";
            more.textContent = "结果未完整 · 继续加载";
            more.addEventListener("click", () => {
                if (current()) void this.mountDetailMatching(scope, result.continuation, surface);
            });
            left.append(more);
        }

        const actions = this.document.createElement("div");
        actions.className = "jhs-115-detail-bar__actions";
        const split = create115PlaySplitButton({
            document: this.document,
            scope: owner,
            match: matches[0],
            getDefaultMode: () => this.readPlayerMode(),
            isMobile: () => this.isMobile(),
            mainClass: "jhs-115-detail-play",
            onPlay: (targetMatch, mode, trigger) => { void this.openPlayback(targetMatch, { mode, trigger }); },
        });
        const manageBtn = this.document.createElement("button");
        manageBtn.type = "button";
        manageBtn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm jhs-115-manage-all";
        manageBtn.textContent = `管理全部 (${matches.length})`;
        const openChooser = () => {
            if (!current()) return;
            this.openChooserDialog({
                carNum,
                matches,
                trigger: manageBtn,
                parent: owner,
                onSyncMatches: (nextMatches) => {
                    if (!current()) return;
                    this.renderDetailBlock({ block, label, result: { ...result, matches: nextMatches }, carNum, scope, owner, surface });
                },
            });
        };
        manageBtn.addEventListener("click", openChooser);
        bar.addEventListener("contextmenu", (event) => {
            event.preventDefault();
            event.stopPropagation();
            openChooser();
        });
        actions.append(split.group, manageBtn);
        bar.append(left, actions);
        block.replaceChildren(bar);
    }

    /** Open UI-03 "115 匹配选择器" modal with full actions, path lookup, sibling rename/delete.
     * @param {{carNum: string, matches: any[], trigger: HTMLElement, parent: LifecycleScope, onSyncMatches?: (nextMatches: any[]) => void}} options
     */
    openChooserDialog({ carNum, matches, trigger, parent, onSyncMatches }) {
        if (this.chooserScope || parent.disposed || !this.isCurrent(this.lifecycleScope)) return;
        const chooserScope = this.chooserScope = new LifecycleScope("115-chooser");
        chooserScope.addCleanup(() => { this.chooserScope = null; });
        const release = parent.addCleanup(() => chooserScope.dispose());
        chooserScope.addCleanup(release);
        chooserScope.addCleanup(() => { if (trigger.isConnected) trigger.focus({ preventScroll: true }); });

        let currentMatches = [...matches];
        let dialogId = /** @type {number | null} */ (null);
        const closeChooser = () => {
            if (dialogId !== null) {
                const id = dialogId;
                dialogId = null;
                this.dialog.close(id);
            }
            chooserScope.dispose();
        };

        const view = create115Chooser({
            document: this.document,
            scope: chooserScope,
            carNum,
            matches: currentMatches,
            getDefaultMode: () => this.readPlayerMode(),
            isMobile: () => this.isMobile(),
            onPlay: (targetMatch, mode, btn) => { void this.openPlayback(targetMatch, { mode, trigger: btn }); },
            onOpenFolder: (targetMatch) => {
                const url = this.safeFolderUrl(targetMatch.folderId);
                if (!url) {
                    this.notifications.error("该匹配项缺少有效目录标识");
                    return;
                }
                this.window.open(url, "_blank", "noopener,noreferrer");
            },
            onOpenSubtitle: (targetMatch, btn) => {
                if (typeof this.openSubtitle !== "function") {
                    this.notifications.info("请先启用字幕工作区插件");
                    return;
                }
                void this.openSubtitle({ carNum, scope: chooserScope, trigger: btn, owner: view.root, lockedMatch: targetMatch });
            },
            onLoadPaths: (folderIds) => this.match.resolveFolderPaths(folderIds, { scope: chooserScope }),
            onBatchRename: (listMatches, btn) => {
                this.openRenamePreview(listMatches, carNum, btn, chooserScope, () => {
                    currentMatches = [...listMatches];
                    view.updateMatches(currentMatches);
                    onSyncMatches?.(currentMatches);
                });
            },
            onRematch: async (btn) => {
                const busy = acquireButtonBusy(btn);
                if (!busy) return;
                view.setStatus("正在强制重新匹配 115 文件…");
                try {
                    const next = await this.match.matchMovie({ carNum }, { scope: chooserScope, ttlMs: this.readCacheMinutes() * 60_000, force: true });
                    if (chooserScope.disposed) return;
                    currentMatches = [...next.matches];
                    onSyncMatches?.(currentMatches);
                    if (!currentMatches.length) {
                        this.notifications.info("重新匹配完成，当前未找到 115 文件");
                        closeChooser();
                        return;
                    }
                    view.setStatus(`重新匹配完成，共 ${currentMatches.length} 项`);
                    view.updateMatches(currentMatches);
                } catch (error) {
                    if (!chooserScope.disposed) {
                        view.setStatus("重新匹配失败，请检查 115 登录状态后重试");
                        this.report("115 选择器重新匹配失败", error);
                    }
                } finally {
                    busy();
                }
            },
            onRename: async (targetMatch, row, btn) => {
                await this.runChooserSingleRename({
                    carNum,
                    match: targetMatch,
                    row,
                    trigger: btn,
                    chooserScope,
                    onRenamed: (nextName, siblingCount) => {
                        targetMatch.name = nextName;
                        view.updateMatches(currentMatches);
                        onSyncMatches?.(currentMatches);
                        this.updateMatchedName(targetMatch, nextName);
                        this.notifications.ok(siblingCount ? `已重命名，并同步改名 ${siblingCount} 个同名字幕/封面` : "已重命名");
                    },
                });
            },
            onDelete: async (targetMatch, row, btn) => {
                await this.runChooserSingleDelete({
                    match: targetMatch,
                    row,
                    trigger: btn,
                    chooserScope,
                    onDeleted: (deletedSiblingsCount) => {
                        currentMatches = currentMatches.filter(item => item.fileId !== targetMatch.fileId);
                        onSyncMatches?.(currentMatches);
                        this.notifications.ok(deletedSiblingsCount ? `已移入回收站（含 ${deletedSiblingsCount} 个同名字幕/封面）` : "已移入回收站");
                        if (!currentMatches.length) {
                            closeChooser();
                            return;
                        }
                        view.updateMatches(currentMatches);
                    },
                });
            },
        });

        view.root.style.display = "none";
        this.document.body.append(view.root);
        try {
            dialogId = openOwnedDialog(this.dialog, chooserScope, {
                root: view.root,
                type: 1,
                title: `${carNum} 的 115 匹配 (${matches.length})`,
                content: this.ui.jquery(view.root),
                area: this.ui.getResponsiveArea(["720px", "700px"]),
                scrollbar: false,
                ui: { size: "md", body: "table" },
                success: (/** @type {any} */ layer) => {
                    const rootEl = layer?.nodeType === 1 ? layer : layer?.[0];
                    rootEl?.classList?.add?.("jhs-115-chooser-dialog");
                },
            });
        } catch (error) {
            chooserScope.dispose();
            this.report("115 匹配选择器打开失败", error);
        }
    }

    /** @param {{carNum: string, match: any, row: HTMLElement, trigger: HTMLElement, chooserScope: LifecycleScope, onRenamed: (nextName: string, siblingCount: number) => void}} options */
    async runChooserSingleRename({ carNum, match, row, trigger, chooserScope, onRenamed }) {
        if (chooserScope.disposed || this.activeFileRenames.has(match.fileId)) return;
        const releaseBusy = acquireButtonBusy(trigger);
        if (!releaseBusy) return;
        /** @type {{all: any[]}} */
        let siblings = { all: [] };
        try {
            siblings = await this.match.findMatchSiblings(match, { scope: chooserScope });
        } catch (error) {
            if (chooserScope.disposed) { releaseBusy(); return; }
            this.report("读取同目录关联文件失败", error);
        } finally {
            releaseBusy();
        }
        if (chooserScope.disposed) return;

        const suggestedName = preview115Rename(match.name, carNum, this.getRenameOptions(trigger));
        const subScope = new LifecycleScope("115-chooser-rename");
        const releaseParent = chooserScope.addCleanup(() => subScope.dispose());
        subScope.addCleanup(releaseParent);
        subScope.addCleanup(() => { if (trigger.isConnected) trigger.focus({ preventScroll: true }); });
        let subId = /** @type {number | null} */ (null);
        const closeSub = () => {
            if (subId !== null) { const id = subId; subId = null; this.dialog.close(id); }
            subScope.dispose();
        };

        const view = create115SingleRenameView({
            document: this.document,
            match,
            suggestedName,
            siblings,
            onCancel: closeSub,
            onConfirm: async (nextName) => {
                if (!nextName || nextName === match.name) {
                    closeSub();
                    if (nextName === match.name) this.notifications.info("名称未变化");
                    return;
                }
                closeSub();
                if (chooserScope.disposed || this.activeFileRenames.has(match.fileId)) return;
                this.activeFileRenames.add(match.fileId);
                this.setChooserRowBusy(row, true);
                try {
                    const result = await this.match.renameMatchWithSiblings(match, nextName, { scope: chooserScope });
                    if (!chooserScope.disposed) onRenamed(result.nextName, result.renamedSiblings.length);
                } catch (error) {
                    if (!chooserScope.disposed) {
                        this.report("115 重命名失败", error);
                        const authRequired = ["AUTH_REQUIRED", "LOGIN_REQUIRED", "SUBMISSION_ACCOUNT_CHANGED"].includes(/** @type {any} */ (error)?.code);
                        this.notifications.error(authRequired ? "115 登录状态已变化，请重新匹配" : "重命名失败，请重试");
                    }
                } finally {
                    this.activeFileRenames.delete(match.fileId);
                    this.setChooserRowBusy(row, false);
                }
            },
        });
        view.root.style.display = "none";
        this.document.body.append(view.root);
        try {
            subId = openOwnedDialog(this.dialog, subScope, {
                root: view.root,
                type: 1,
                title: "重命名 115 文件",
                content: this.ui.jquery(view.root),
                scrollbar: false,
                ui: { size: "sm", body: "scroll", initialFocus: view.input },
            });
        } catch (error) {
            subScope.dispose();
            this.report("打开重命名弹窗失败", error);
        }
    }

    /** @param {{match: any, row: HTMLElement, trigger: HTMLElement, chooserScope: LifecycleScope, onDeleted: (deletedSiblingsCount: number) => void}} options */
    async runChooserSingleDelete({ match, row, trigger, chooserScope, onDeleted }) {
        if (chooserScope.disposed || this.activeFileRenames.has(match.fileId)) return;
        const releaseBusy = acquireButtonBusy(trigger);
        if (!releaseBusy) return;
        /** @type {{all: any[]}} */
        let siblings = { all: [] };
        try {
            siblings = await this.match.findMatchSiblings(match, { scope: chooserScope });
        } catch (error) {
            if (chooserScope.disposed) { releaseBusy(); return; }
            this.report("检查同目录关联文件失败", error);
        } finally {
            releaseBusy();
        }
        if (chooserScope.disposed) return;

        const subScope = new LifecycleScope("115-chooser-delete");
        const releaseParent = chooserScope.addCleanup(() => subScope.dispose());
        subScope.addCleanup(releaseParent);
        subScope.addCleanup(() => { if (trigger.isConnected) trigger.focus({ preventScroll: true }); });
        let subId = /** @type {number | null} */ (null);
        const closeSub = () => {
            if (subId !== null) { const id = subId; subId = null; this.dialog.close(id); }
            subScope.dispose();
        };

        const view = create115DeleteConfirmView({
            document: this.document,
            match,
            siblings,
            onCancel: closeSub,
            onConfirm: async (deleteSiblings) => {
                closeSub();
                if (chooserScope.disposed || this.activeFileRenames.has(match.fileId)) return;
                this.activeFileRenames.add(match.fileId);
                this.setChooserRowBusy(row, true);
                try {
                    const result = await this.match.deleteMatchWithSiblings(match, {
                        deleteSiblings,
                        siblingIds: siblings.all.map(item => String(item.fileId)),
                        scope: chooserScope,
                    });
                    if (!chooserScope.disposed) onDeleted(result.deletedSiblingsCount);
                } catch (error) {
                    if (!chooserScope.disposed) {
                        this.report("115 删除失败", error);
                        const authRequired = ["AUTH_REQUIRED", "LOGIN_REQUIRED", "SUBMISSION_ACCOUNT_CHANGED"].includes(/** @type {any} */ (error)?.code);
                        this.notifications.error(authRequired ? "115 登录状态已变化，请重新匹配" : "移入回收站失败，请重试");
                    }
                } finally {
                    this.activeFileRenames.delete(match.fileId);
                    this.setChooserRowBusy(row, false);
                }
            },
        });
        view.root.style.display = "none";
        this.document.body.append(view.root);
        try {
            subId = openOwnedDialog(this.dialog, subScope, {
                root: view.root,
                type: 1,
                title: "移入回收站",
                content: this.ui.jquery(view.root),
                scrollbar: false,
                ui: { size: "sm", body: "scroll", initialFocus: view.cancelBtn },
            });
        } catch (error) {
            subScope.dispose();
            this.report("打开删除确认窗失败", error);
        }
    }

    /** @param {HTMLElement} row @param {boolean} busy */
    setChooserRowBusy(row, busy) {
        if (busy) row.setAttribute("aria-busy", "true");
        else row.removeAttribute("aria-busy");
        for (const button of row.querySelectorAll("button")) {
            /** @type {HTMLButtonElement} */ (button).disabled = busy;
        }
    }

    /** Execute playback across official / 115master / potplayer with mobile downgrade & PotPlayer fallback toast.
     * @param {Record<string, any>} match @param {{mode?: string, trigger?: HTMLElement}} [options]
     */
    async openPlayback(match, options = {}) {
        const mode = options.mode ?? this.readPlayerMode();
        const mobile = this.isMobile();
        if (mode !== "potplayer" || mobile) {
            const href = this.match.resolvePlayHref(match, { mode, mobile });
            if (!href) {
                this.notifications.error("该匹配项暂不可播放");
                return false;
            }
            this.window.open(href, "_blank", "noopener,noreferrer");
            return true;
        }
        const releaseBusy = options.trigger ? acquireButtonBusy(options.trigger) : null;
        if (options.trigger && !releaseBusy) return false;
        try {
            const action = await this.match.resolvePlayAction(match, {
                mode: "potplayer",
                mobile: false,
                scope: this.lifecycleScope ?? this.scope,
                clipboard: this.clipboard,
                userAgent: this.window.navigator?.userAgent,
            });
            if (action.ok && action.launchHref === POTPLAYER_CLIPBOARD_URI) {
                const anchor = this.document.createElement("a");
                anchor.href = POTPLAYER_CLIPBOARD_URI;
                anchor.rel = "noopener noreferrer";
                this.document.body.append(anchor);
                anchor.click();
                anchor.remove();
                this.notifications.info("已写入 PotPlayer 播放命令到剪贴板，正在唤起播放器");
                return true;
            }
            this.showPotPlayerFallbackToast(action.fallbackHref);
            return false;
        } catch (error) {
            if (error instanceof Error && error.name === "AbortError") return false;
            this.report("PotPlayer 直链唤起失败", error);
            this.showPotPlayerFallbackToast(this.match.resolvePlayHref(match, { mode: "official", mobile: false }));
            return false;
        } finally {
            releaseBusy?.();
        }
    }

    /** @param {string | null} fallbackHref */
    showPotPlayerFallbackToast(fallbackHref) {
        const toast = this.notifications.error("PotPlayer 直链唤起失败，可改用 115 官方网页播放", { duration: 8000, close: true });
        const container = toast?.toastElement?.querySelector?.(".jhs-toast__content") ?? toast?.toastElement;
        if (!container || !fallbackHref) return;
        const button = this.document.createElement("button");
        button.type = "button";
        button.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
        button.textContent = "改用 115 官方网页播放";
        button.addEventListener("click", () => {
            this.window.open(fallbackHref, "_blank", "noopener,noreferrer");
            toast.closeShow?.();
        });
        container.append(button);
    }

    /** @param {LifecycleScope} scope */
    async mountListMatching(scope) {
        const root = this.host.locateListRoot?.();
        if (!root) return;
        const Observer = this.window.IntersectionObserver;
        if (typeof Observer !== "function") throw new Error("当前浏览器不支持 115 卡片懒匹配");
        this.concurrency = this.readConcurrency();
        this.cacheMinutes = this.readCacheMinutes();
        this.observer = new Observer((/** @type {IntersectionObserverEntry[]} */ entries) => {
            if (!this.isCurrent(scope)) return;
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                this.observer?.unobserve(entry.target);
                this.pendingCards.add(entry.target);
            }
            if (this.pendingCards.size) this.scheduleFlush(scope);
        }, { rootMargin: "200px" });
        this.registerCards([...root.querySelectorAll(".item")]);
        this.unsubscribeItems = this.events.on("list-items-added", (/** @type {any} */ payload) => this.registerCards(payload.items || []));
        scope.ownObserver(this.observer);
        scope.addCleanup(() => {
            this.unsubscribeItems?.();
            this.unsubscribeItems = null;
            this.flushTimerCleanup?.();
            this.flushTimerCleanup = null;
            this.flushTimer = null;
            this.pendingCards.clear();
        });
    }

    /** @param {Element[]} cards */
    registerCards(cards) {
        for (const card of cards) {
            if (!(card instanceof this.window.HTMLElement)) continue;
            const listCard = /** @type {HTMLElement} */ (card);
            if (listCard.dataset.jhs115Observed === "true" || listCard.dataset.jhs115State === "matched") continue;
            listCard.dataset.jhs115Observed = "true";
            this.observer?.observe(card);
        }
    }

    /** @param {LifecycleScope} scope */
    scheduleFlush(scope) {
        if (this.flushTimer || !this.isCurrent(scope)) return;
        this.flushTimer = setTimeout(() => {
            this.flushTimer = null;
            this.flushTimerCleanup?.();
            this.flushTimerCleanup = null;
            const cards = [...this.pendingCards];
            this.pendingCards.clear();
            void mapLimit(cards, this.concurrency, (card) => this.isCurrent(scope) ? this.matchCard(card, scope) : undefined);
        }, 50);
        this.flushTimerCleanup = scope.ownTimeout(this.flushTimer);
    }

    /** @param {Element} element @param {LifecycleScope} scope @param {boolean} [force] @param {any} [continuation] @param {HTMLElement} [trigger] */
    async matchCard(element, scope, force = false, continuation = null, trigger) {
        if (!this.isCurrent(scope)) return;
        const { carNum } = readListItem(element, this.ui.jquery);
        if (!carNum || element.getAttribute("data-jhs115-state") === "pending") return;
        const restoreFocus = trigger === this.document.activeElement;
        const release = trigger && acquireButtonBusy(trigger);
        if (trigger && !release) return;
        try {
            element.setAttribute("data-jhs115-state", "pending");
            const result = await this.match.matchMovie({ carNum }, { scope, ttlMs: this.cacheMinutes * 60_000, force, continuation });
            if (!this.isCurrent(scope) || !element.isConnected) return;
            const matches = result.matches;
            element.querySelector(".jhs-115-list-match")?.remove();
            const badge = this.document.createElement("button");
            badge.type = "button";
            badge.className = "jhs-btn jhs-btn--ghost jhs-115-list-match";
            badge.textContent = result.complete ? matches.length ? `匹配${matches.length}个` : "未匹配" : `结果未完整 · 已匹配${matches.length}个 · 继续加载`;
            badge.addEventListener("click", (/** @type {MouseEvent} */ event) => {
                event.preventDefault();
                event.stopPropagation();
                if (!this.isCurrent(scope)) return;
                if (!result.complete) return void this.matchCard(element, scope, false, result.continuation, badge);
                if (!matches.length) return void this.matchCard(element, scope, true, null, badge);
                if (matches.length === 1) {
                    const url = this.safePlayUrl(matches[0]);
                    if (url) { this.window.open(url, "_blank", "noopener,noreferrer"); return; }
                }
                this.openMatchesDialog(carNum, matches);
            });
            element.querySelector(".video-title")?.prepend(badge);
            element.setAttribute("data-jhs115-state", "matched");
        } catch (error) {
            if (!this.isCurrent(scope) || !element.isConnected) return;
            element.setAttribute("data-jhs115-state", "failed");
            element.querySelector(".jhs-115-list-match")?.remove();
            const retry = this.document.createElement("button");
            retry.type = "button";
            retry.className = "jhs-btn jhs-btn--ghost jhs-115-list-match";
            retry.textContent = "失败·重试";
            retry.addEventListener("click", (/** @type {MouseEvent} */ event) => {
                event.preventDefault();
                event.stopPropagation();
                if (this.isCurrent(scope)) void this.matchCard(element, scope, true, null, retry);
            });
            element.querySelector(".video-title")?.prepend(retry);
            this.report("115 单卡匹配失败", error);
        } finally {
            release?.();
            if (restoreFocus && this.isCurrent(scope) && this.document.activeElement === this.document.body) {
                /** @type {HTMLButtonElement | null} */ (element.querySelector("button.jhs-115-list-match"))?.focus({ preventScroll: true });
            }
        }
    }

    /** @param {string} carNum @param {any[]} matches */
    openMatchesDialog(carNum, matches) {
        const links = matches.map((/** @type {any} */ match) => {
            const url = this.safePlayUrl(match);
            return url ? `<a class="jhs-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(match.name)}</a>` : `<span>${escapeHtml(match.name)} · 不可播放</span>`;
        }).join("<br>");
        this.dialog.open({ type: 1, title: `${carNum} ${PRODUCT_NAMES.one115} 匹配`, ui: { size: "md", body: "scroll" }, content: `<div class="jhs-dialog-content jhs-ui">${links}</div>` });
    }

    /** @param {any[]} matches @param {string} carNum @param {HTMLElement} trigger @param {LifecycleScope} parent @param {() => void} [onComplete] */
    openRenamePreview(matches, carNum, trigger, parent, onComplete) {
        if (this.renameScope || parent.disposed || !this.isCurrent(this.lifecycleScope)) return;
        const scope = this.renameScope = new LifecycleScope("115-rename-preview");
        scope.addCleanup(() => { this.renameScope = null; });
        const release = parent.addCleanup(() => scope.dispose());
        scope.addCleanup(release);
        const options = this.getRenameOptions(trigger);
        const view = create115RenamePreview({ document: this.document, records: matches.map(match => ({ ...match, nextName: preview115Rename(match.name, carNum, options) })) });
        let running = false;
        scope.listen(view.submit, "click", async () => {
            if (running) return;
            const selected = view.entries.filter(entry => entry.checkbox.checked && !entry.checkbox.disabled);
            if (!selected.length) { view.progress.textContent = "请勾选需要重命名的文件"; return; }
            running = true;
            view.submit.disabled = true;
            for (const entry of view.entries) entry.checkbox.disabled = true;
            let succeeded = 0, failed = 0;
            try {
                for (const entry of selected) {
                    if (scope.disposed) break;
                    const { fileId } = entry.record;
                    if (this.activeFileRenames.has(fileId)) {
                        failed++;
                        entry.status.textContent = "该文件正在重命名，请稍后重试";
                        continue;
                    }
                    this.activeFileRenames.add(fileId);
                    entry.status.textContent = "处理中";
                    try {
                        await this.match.renameMatchWithSiblings(entry.record, entry.record.nextName, { scope });
                        if (scope.disposed) break;
                        entry.status.textContent = "成功";
                        entry.checkbox.dataset.done = "1";
                        succeeded++;
                        const original = matches.find(match => match.fileId === entry.record.fileId);
                        if (original) original.name = entry.record.nextName;
                        this.updateMatchedName(entry.record, entry.record.nextName);
                    } catch (error) {
                        if (scope.disposed) break;
                        failed++;
                        const authRequired = ["AUTH_REQUIRED", "LOGIN_REQUIRED", "SUBMISSION_ACCOUNT_CHANGED"].includes(/** @type {any} */ (error)?.code);
                        entry.status.textContent = authRequired ? "登录失效，请登录 115" : "网络或服务错误，请重试";
                        this.report("115 批量重命名失败", error);
                        if (authRequired) break;
                    } finally {
                        this.activeFileRenames.delete(fileId);
                    }
                }
            } finally {
                running = false;
                if (!scope.disposed) {
                    view.progress.textContent = `成功 ${succeeded} · 失败 ${failed} · 未开始 ${selected.length - succeeded - failed}`;
                    for (const entry of view.entries) entry.checkbox.disabled = !entry.eligible || entry.checkbox.dataset.done === "1";
                    view.sync();
                    if (succeeded > 0) onComplete?.();
                }
            }
        });
        scope.addCleanup(() => { if (trigger.isConnected) trigger.focus({ preventScroll: true }); });
        view.root.style.display = "none";
        this.document.body.append(view.root);
        try {
            openOwnedDialog(this.dialog, scope, { root: view.root, type: 1, title: `${carNum} 115 重命名预览`, content: this.ui.jquery(view.root), area: this.ui.getResponsiveArea(["70%", "76%"]), scrollbar: false, ui: { body: "scroll" },
            });
        } catch (error) { scope.dispose(); this.report("115 重命名预览失败", error); }
    }

    /** @param {any} match @param {string} nextName */
    updateMatchedName(match, nextName) {
        for (const row of this.document.querySelectorAll("[data-jhs115-file-id]")) {
            if (row.getAttribute("data-jhs115-file-id") !== match.fileId) continue;
            const label = row.querySelector(".jhs-115-match-filename");
            if (!label) continue;
            if (row.classList.contains("jhs-115-chooser__row")) {
                label.textContent = nextName;
            } else {
                label.textContent = `${nextName}（${format115Size(match.size)}）${label.matches("a") ? "" : " · 不可播放"}`;
            }
        }
    }

    /** @param {any} match @param {string} carNum @param {LifecycleScope} scope */
    createRenameButton(match, carNum, scope) {
        const button = this.document.createElement("button");
        button.type = "button";
        button.className = "jhs-btn jhs-btn--ghost jhs-115-rename";
        button.textContent = "重命名";
        button.addEventListener("click", () => this.renameWithPreview(button, match, carNum, scope));
        return button;
    }

    /** @param {HTMLElement} trigger */
    getRenameOptions(trigger) {
        const template = this.settings.snapshot().oneOneFiveRenameTemplate;
        if (!template || template === "${code}${suffix}") return {};
        const fc2 = trigger.closest(".jhs-fc2-workspace");
        if (fc2) return {
            template,
            title: fc2.querySelector(".jhs-fc2-title .current-title")?.textContent ?? "",
            actors: [...fc2.querySelectorAll(".jhs-fc2-actor")].map(actor => actor.textContent).join(" "),
        };
        const movie = this.host.readMovieInfo?.();
        return { template, title: movie?.title, actors: [movie?.actress, movie?.actors].filter(Boolean).join(" ") };
    }

    /** @param {HTMLElement} trigger @param {any} match @param {string} carNum @param {LifecycleScope} scope */
    renameWithPreview(trigger, match, carNum, scope) {
        const nextName = preview115Rename(match.name, carNum, this.getRenameOptions(trigger));
        if (nextName === match.name) return void this.notifications.info("名称已规范，无需修改");
        if (scope.disposed || this.activeFileRenames.has(match.fileId)) return;
        const releaseButton = acquireButtonBusy(trigger);
        if (!releaseButton) return;
        this.activeFileRenames.add(match.fileId);
        const release = () => { this.activeFileRenames.delete(match.fileId); releaseButton(); };
        let running = false;
        let closeOwned = () => {};
        try {
            const id = this.dialog.confirm(`重命名此文件？<br>${escapeHtml(match.name)}<br>→ ${escapeHtml(nextName)}`, {
                confirmText: "重命名", cancelText: "取消", end: () => closeOwned(),
            }, async (/** @type {number} */ index) => {
                running = true;
                try {
                    this.dialog.close(index);
                    if (scope.disposed || !trigger.isConnected) return;
                    await this.offline.renameFile("one115", match.fileId, nextName, { scope, expectedAccountId: match.accountId });
                    this.match.clear();
                    if (!scope.disposed && trigger.isConnected) {
                        match.name = nextName;
                        this.updateMatchedName(match, nextName);
                        this.notifications.ok("已重命名");
                    }
                } catch (error) {
                    if (scope.disposed || !trigger.isConnected) return;
                    this.report("115 重命名失败", error);
                    this.notifications.error(["AUTH_REQUIRED", "LOGIN_REQUIRED"].includes(/** @type {any} */ (error)?.code) ? "115 登录失效，请重新登录" : "重命名失败，请重试");
                } finally { release(); }
            });
            closeOwned = scope.addCleanup(() => {
                if (!running) release();
                if (scope.disposed) this.dialog.close(id);
            });
        } catch (error) {
            release();
            this.report("115 重命名确认打开失败", error);
            this.notifications.error("无法打开重命名确认，请重试");
        }
    }

    /** @param {() => Promise<void>} retry */
    createRetryButton(retry) {
        const button = this.document.createElement("button");
        button.type = "button";
        button.className = "jhs-btn jhs-btn--ghost";
        button.textContent = "重试";
        button.addEventListener("click", () => { this.match.clear(); void retry().catch(error => this.report("115 匹配重试失败", error)); });
        return button;
    }

    /** @param {any} match */
    safePlayUrl(match) {
        return this.match.resolvePlayHref(match, { mode: this.readPlayerMode(), mobile: this.isMobile() });
    }

    /** @param {unknown} folderId */
    safeFolderUrl(folderId) {
        const cid = String(folderId ?? "").trim();
        if (!cid || typeof this.offline.getFolderUrl !== "function") return null;
        try {
            const url = new URL(this.offline.getFolderUrl("one115", cid));
            return ["http:", "https:"].includes(url.protocol) ? url.href : null;
        } catch { return null; }
    }

    readPlayerMode() {
        const mode = this.settings.snapshot().oneOneFivePlayerMode;
        return mode === "115master" || mode === "potplayer" ? mode : "official";
    }

    isMobile() {
        return isMobileMode(this.settings.snapshot().mobileMode, this.window);
    }

    readConcurrency() {
        return Math.max(1, Math.min(10, Number(this.settings.snapshot().oneOneFiveConcurrency ?? 4) || 4));
    }

    readCacheMinutes() {
        return Math.max(1, Number(this.settings.snapshot().oneOneFiveCacheMinutes ?? 60) || 60);
    }

    /** @param {LifecycleScope | null} scope */
    isCurrent(scope) { return !this.disposed && !this.scope.disposed && !scope?.disposed && this.lifecycleScope === scope; }

    /** @param {string} message @param {unknown} error */
    report(message, error) {
        const text = error instanceof Error ? error.message : String(error);
        this.diagnostics?.recordError?.({ source: "one-one-five-match", featureId: "one-one-five", contributionId: "external-bridge.115-match", message: `${message}: ${text}` });
        this.notifications.debug(message, error);
    }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        this.matchGeneration += 1;
        this.stopMatching();
    }
}
