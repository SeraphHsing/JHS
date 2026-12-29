// @ts-check

import { getIcon } from "../../core/icons.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";

/** @type {Readonly<Record<string, string>>} */
const MENU_ICON_NAMES = Object.freeze({
    move: "list",
    organize: "inbox",
    smartActor: "user-round",
    rename: "pencil",
    subtitle: "captions",
    cover: "image",
    jump: "arrow-up-right",
    trailer: "play",
    screenshots: "scan-search",
});

/** @param {Node} node */
function stripWhitespaceTextNodes(node) {
    for (let i = node.childNodes.length - 1; i >= 0; i -= 1) {
        const child = node.childNodes[i];
        if (child.nodeType === 3 && !child.nodeValue?.trim()) {
            child.remove();
        } else if (child.nodeType === 1) {
            stripWhitespaceTextNodes(child);
        }
    }
}

/** Build a fixed 16x16 icon slot for context menu items using pure DOM parsing.
 * @param {Document} doc
 * @param {string | undefined} iconKey
 * @returns {HTMLSpanElement}
 */
export function createMenuIconSlot(doc, iconKey) {
    const slot = doc.createElement("span");
    slot.className = "jhs-115-menu-item__icon";
    slot.setAttribute("aria-hidden", "true");
    const iconName = iconKey ? MENU_ICON_NAMES[iconKey] : undefined;
    const Parser = doc.defaultView?.DOMParser ?? globalThis.DOMParser;
    if (!iconName || typeof Parser !== "function") return slot;
    try {
        const markup = getIcon(iconName).replace(/>\s+</g, "><");
        const parsed = new Parser().parseFromString(markup, "image/svg+xml");
        const svgEl = parsed?.documentElement;
        if (!svgEl || svgEl.tagName.toLowerCase() !== "svg") return slot;
        stripWhitespaceTextNodes(svgEl);
        slot.append(doc.importNode(svgEl, true));
    } catch {
        return slot;
    }
    return slot;
}

export const ONE115_MENU_ITEMS = Object.freeze([
    Object.freeze({ id: "move", settingKey: "enable115WebMenuMove", label: "移动并合并", group: "direct" }),
    Object.freeze({ id: "organize", settingKey: "enable115WebMenuOrganize", label: "按模板整理", group: "direct" }),
    Object.freeze({ id: "smartActor", settingKey: "enable115WebMenuSmartActor", label: "智能演员归档", group: "direct" }),
    Object.freeze({ id: "rename", settingKey: "enable115WebMenuRename", label: "规范改名对比", group: "direct" }),
    Object.freeze({ id: "subtitle", settingKey: "enable115WebMenuSubtitle", label: "传字幕", group: "assets" }),
    Object.freeze({ id: "cover", settingKey: "enable115WebMenuCover", label: "传伴生封面", group: "assets" }),
    Object.freeze({ id: "jump", settingKey: "enable115WebMenuJump", label: "外站跳转", group: "jump" }),
    Object.freeze({ id: "actions", settingKey: "enable115WebMenuActions", label: "操作（预告/预览）", group: "actions" }),
]);

/**
 * Create the 1+8 context menu controller for 115.com modern & classic menus.
 * Relies on hostAdapter.findContextMenuRoot to reject row hover action bars.
 * Pure DOM only (zero innerHTML).
 * @param {{
 *   hostAdapter: {
 *     detectViewMode: () => string,
 *     findContextMenuRoot: (node: Node | null | undefined) => Element | null,
 *     getSelectedRows: () => any[],
 *     getContextRows: () => any[],
 *     rememberContextRow: (target: EventTarget | null) => any,
 *     observeViewAndRows?: (callback: (event: { mode?: string }) => void, scope?: LifecycleScope) => (() => void) | void,
 *   },
 *   getSettings: () => Record<string, any>,
 *   onAction: (actionId: string, rows: any[], meta: { event: Event, extra?: any }) => unknown,
 *   buildJumpItems?: (primaryRow: any) => Array<{ id: string, label: string, url: string }>,
 *   doc?: Document,
 *   win?: Window | null,
 *   logger?: { debug?: (...args: unknown[]) => void } | null,
 * }} deps
 */
export function createOne115ContextMenuController(deps) {
    const {
        hostAdapter,
        getSettings,
        onAction,
        buildJumpItems,
        doc = globalThis.document,
        logger = null,
    } = deps;

    /** @type {LifecycleScope | null} */
    let rootScope = null;
    /** @type {Record<string, any>} */
    let currentSettings = getSettings?.() ?? {};
    /** @type {Set<Element>} */
    const activeMenus = new Set();

    const clearAllInjected = () => {
        if (!doc) return;
        for (const el of doc.querySelectorAll("[data-jhs-context-menu]")) el.remove();
        activeMenus.clear();
    };

    const resolveTargetRows = () => {
        const selected = hostAdapter.getSelectedRows?.() ?? [];
        if (Array.isArray(selected) && selected.length > 0) return selected;
        const contextRows = hostAdapter.getContextRows?.() ?? [];
        return Array.isArray(contextRows) ? contextRows : [];
    };

    /** @param {string} actionId @param {string} label @param {EventListener} handler @param {string} [iconKey] */
    const makeItemButton = (actionId, label, handler, iconKey = actionId) => {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "jhs-115-menu-item";
        btn.setAttribute("data-jhs-menu-id", actionId);
        const textSpan = doc.createElement("span");
        textSpan.className = "jhs-115-menu-item__label";
        textSpan.textContent = label;
        btn.append(createMenuIconSlot(doc, iconKey), textSpan);
        btn.addEventListener("click", handler);
        return btn;
    };

    /** @param {Element} menuRoot */
    const injectIntoMenu = (menuRoot) => {
        for (const existing of menuRoot.querySelectorAll("[data-jhs-context-menu]")) existing.remove();
        if (!currentSettings?.enable115WebContextMenu) return;
        const viewMode = hostAdapter.detectViewMode();
        if (viewMode !== "modern-list" && viewMode !== "classic-list") return;

        const directItems = ONE115_MENU_ITEMS.filter((item) => item.group === "direct" && Boolean(currentSettings[item.settingKey]));
        const assetItems = ONE115_MENU_ITEMS.filter((item) => item.group === "assets" && Boolean(currentSettings[item.settingKey]));
        const showJump = Boolean(currentSettings.enable115WebMenuJump);
        const showActions = Boolean(currentSettings.enable115WebMenuActions);

        if (!directItems.length && !assetItems.length && !showJump && !showActions) return;

        const wrapper = doc.createElement("div");
        wrapper.className = "jhs-115-menu-group";
        wrapper.setAttribute("data-jhs-context-menu", "true");

        for (const item of directItems) {
            wrapper.append(makeItemButton(item.id, item.label, (event) => {
                event.stopPropagation();
                onAction(item.id, resolveTargetRows(), { event });
            }, item.id));
        }

        // Dynamic parent group: hide entirely when both subtitle and cover are disabled.
        if (assetItems.length > 0) {
            const assetsGroup = doc.createElement("div");
            assetsGroup.className = "jhs-115-menu-group";
            assetsGroup.setAttribute("data-jhs-menu-group", "assets");
            const header = doc.createElement("div");
            header.className = "jhs-115-menu-item jhs-115-menu-item--header";
            header.textContent = "字幕与封面";
            assetsGroup.append(header);
            for (const item of assetItems) {
                assetsGroup.append(makeItemButton(item.id, item.label, (event) => {
                    event.stopPropagation();
                    onAction(item.id, resolveTargetRows(), { event });
                }, item.id));
            }
            wrapper.append(assetsGroup);
        }

        if (showJump) {
            const jumpGroup = doc.createElement("div");
            jumpGroup.className = "jhs-115-menu-group";
            jumpGroup.setAttribute("data-jhs-menu-group", "jump");
            const primaryRow = resolveTargetRows()[0] ?? null;
            const jumpTargets = typeof buildJumpItems === "function" ? buildJumpItems(primaryRow) : [];
            const header = doc.createElement("div");
            header.className = "jhs-115-menu-item jhs-115-menu-item--header";
            header.textContent = "外站跳转";
            jumpGroup.append(header);
            if (jumpTargets.length > 0) {
                for (const target of jumpTargets) {
                    jumpGroup.append(makeItemButton(`jump:${target.id}`, target.label, (event) => {
                        event.stopPropagation();
                        onAction("jump", resolveTargetRows(), { event, extra: target });
                    }, "jump"));
                }
            } else {
                jumpGroup.append(makeItemButton("jump", "打开外站搜索", (event) => {
                    event.stopPropagation();
                    onAction("jump", resolveTargetRows(), { event });
                }, "jump"));
            }
            wrapper.append(jumpGroup);
        }

        if (showActions) {
            const actionsGroup = doc.createElement("div");
            actionsGroup.className = "jhs-115-menu-group";
            actionsGroup.setAttribute("data-jhs-menu-group", "actions");
            const header = doc.createElement("div");
            header.className = "jhs-115-menu-item jhs-115-menu-item--header";
            header.textContent = "操作";
            actionsGroup.append(header);
            actionsGroup.append(
                makeItemButton("trailer", "预告片", (event) => {
                    event.stopPropagation();
                    onAction("trailer", resolveTargetRows(), { event });
                }, "trailer"),
                makeItemButton("screenshots", "预览图", (event) => {
                    event.stopPropagation();
                    onAction("screenshots", resolveTargetRows(), { event });
                }, "screenshots"),
            );
            wrapper.append(actionsGroup);
        }

        menuRoot.append(wrapper);
        activeMenus.add(menuRoot);
    };

    const syncOpenMenus = () => {
        for (const menu of [...activeMenus]) {
            if (!menu.isConnected) {
                activeMenus.delete(menu);
                continue;
            }
            injectIntoMenu(menu);
        }
        if (!currentSettings?.enable115WebContextMenu) {
            clearAllInjected();
            return;
        }
        // Fallback scan for already-open menu overlays when master switch is flipped on dynamically.
        const fixedMenus = doc?.querySelectorAll("div.fixed, #js_float_content") ?? [];
        for (const candidate of fixedMenus) {
            const root = hostAdapter.findContextMenuRoot(candidate);
            if (root && !activeMenus.has(root)) {
                injectIntoMenu(root);
            }
        }
    };

    /** @param {Record<string, any>} nextSettings */
    const applySettings = (nextSettings) => {
        currentSettings = nextSettings ?? {};
        if (!currentSettings.enable115WebContextMenu) {
            clearAllInjected();
            return;
        }
        syncOpenMenus();
    };

    const start = () => {
        if (rootScope && !rootScope.disposed) return;
        if (!doc?.body) return;
        rootScope = new LifecycleScope("one115-web:context-menu");
        currentSettings = getSettings?.() ?? {};

        rootScope.listen(doc, "contextmenu", (event) => {
            hostAdapter.rememberContextRow(event.target);
        }, true);

        if (typeof hostAdapter?.observeViewAndRows === "function") {
            const unsubscribe = hostAdapter.observeViewAndRows((/** @type {{mode?: string}} */ event) => {
                if (!rootScope || rootScope.disposed) return;
                if (event?.mode === "grid-or-unsupported" || event?.mode === "cloud-download") {
                    clearAllInjected();
                    return;
                }
                syncOpenMenus();
            }, rootScope);
            if (typeof unsubscribe === "function") rootScope.addCleanup(unsubscribe);
        }

        rootScope.observe(doc.body, (records) => {
            if (!rootScope || rootScope.disposed) return;
            const viewMode = hostAdapter.detectViewMode();
            const isListView = viewMode === "modern-list" || viewMode === "classic-list";
            for (const record of records) {
                for (const removed of record.removedNodes) {
                    if (removed.nodeType !== 1) continue;
                    for (const menu of [...activeMenus]) {
                        if (menu === removed || /** @type {Element} */ (removed).contains?.(menu)) {
                            activeMenus.delete(menu);
                        }
                    }
                }
                if (!isListView || !currentSettings?.enable115WebContextMenu) continue;
                for (const added of record.addedNodes) {
                    const menuRoot = hostAdapter.findContextMenuRoot(added);
                    if (menuRoot) {
                        logger?.debug?.("[one115-web] context menu detected");
                        injectIntoMenu(menuRoot);
                    }
                }
            }
        }, { childList: true, subtree: true });

        syncOpenMenus();
    };

    const destroy = () => {
        clearAllInjected();
        rootScope?.dispose();
        rootScope = null;
    };

    return Object.freeze({
        start,
        refresh: syncOpenMenus,
        applySettings,
        destroy,
    });
}
