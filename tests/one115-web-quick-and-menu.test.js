// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { createOne115HostAdapter } from "../src/platform/hosts/one115-host-adapter.js";
import {
    ONE115_WEB_SETTINGS_KEY,
    ONE115_WEB_WRITABLE_KEYS,
    One115WebSettingsBridge,
} from "../src/services/one-one-five-web-settings-bridge.js";
import {
    ONE115_WEB_POPOVER_STYLE_ID,
    createOne115QuickSettingsPopover,
} from "../src/features/one115-web/quick-settings-popover.js";
import { createOne115ContextMenuController } from "../src/features/one115-web/context-menu-controller.js";
import { ONE115_WEB_STYLES } from "../src/features/one115-web/styles.js";
import one115WebManifest from "../src/features/one115-web/manifest.js";
import { PORT, REGISTRY, SERVICE } from "../src/contracts/tokens.js";
import { featureManifests } from "../src/features/catalog.js";
import { BrowserStyleAdapter } from "../src/platform/browser/browser-style-adapter.js";
import { createClipboardWriter } from "../src/platform/browser/file-actions.js";

function createMemoryGmStorage(initial = {}) {
    const store = new Map(Object.entries(initial));
    const listeners = new Map();
    let seq = 1;
    return {
        store,
        getValue: vi.fn((key, fallback = undefined) => (store.has(key) ? structuredClone(store.get(key)) : fallback)),
        setValue: vi.fn((key, value) => {
            const oldVal = store.has(key) ? structuredClone(store.get(key)) : undefined;
            const cloned = structuredClone(value);
            store.set(key, cloned);
            for (const entry of listeners.values()) {
                if (entry.key === key) entry.cb(key, oldVal, structuredClone(cloned), false);
            }
        }),
        removeValue: vi.fn((key) => {
            const oldVal = store.has(key) ? structuredClone(store.get(key)) : undefined;
            store.delete(key);
            for (const entry of listeners.values()) {
                if (entry.key === key) entry.cb(key, oldVal, undefined, false);
            }
        }),
        listenValue: vi.fn((key, cb) => {
            const id = seq++;
            listeners.set(id, { key, cb });
            return id;
        }),
        unlistenValue: vi.fn((id) => {
            listeners.delete(id);
        }),
        emitRemote(key, nextValue) {
            const oldVal = store.has(key) ? structuredClone(store.get(key)) : undefined;
            if (nextValue === undefined || nextValue === null) {
                store.delete(key);
            } else {
                store.set(key, structuredClone(nextValue));
            }
            for (const entry of listeners.values()) {
                if (entry.key === key) entry.cb(key, oldVal, nextValue == null ? nextValue : structuredClone(nextValue), true);
            }
        },
    };
}

function buildModernToolbarDom() {
    document.body.innerHTML = `
        <div data-netdisk-toolbar="true" class="flex items-center justify-between">
            <div class="flex items-center space-x-2.5">
                <button type="button" data-netdisk-upload-trigger="true">上传</button>
                <button type="button">新建</button>
            </div>
            <div class="flex items-center space-x-2.5">
                <button type="button" data-netdisk-view="list"><i class="icon-file-model ifm-list blue"></i></button>
                <button type="button" data-netdisk-view="grid"><i class="icon-file-model ifm-thumb"></i></button>
            </div>
        </div>
        <div class="file-list-wrap" data-netdisk-keyboard="true" data-netdisk-list-selectable="true">
            <div class="file-list-item" data-file-id="1001" data-index="0">
                <div class="group relative file-list-item">
                    <div data-netdisk-list-row="true">
                        <div class="checkbox-area sel-label"><input type="checkbox" checked /></div>
                        <div class="flex-shrink-0 w-10"><img class="w-8 h-8 object-contain" src="/icons/types/mp4.svg" /></div>
                        <div data-netdisk-name-line="true"><div class="file-name-responsive" title="ABC-123.mp4"><span>ABC-123.mp4</span></div></div>
                    </div>
                    <div class="hidden group-hover:flex">
                        <div data-menu-action="download"><button type="button">下载</button></div>
                    </div>
                </div>
            </div>
            <div class="file-list-item" data-file-id="1002" data-index="1">
                <div class="group relative file-list-item">
                    <div data-netdisk-list-row="true">
                        <div class="checkbox-area sel-label"><input type="checkbox" /></div>
                        <div class="flex-shrink-0 w-10"><img class="w-8 h-8 object-contain" src="/icons/types/mp4.svg" /></div>
                        <div data-netdisk-name-line="true"><div class="file-name-responsive" title="FC2-PPV-123456.mp4"><span>FC2-PPV-123456.mp4</span></div></div>
                    </div>
                </div>
            </div>
        </div>
    `;
}

function appendModernContextMenu() {
    const menu = document.createElement("div");
    menu.className = "fixed bg-white rounded-lg shadow-xl border py-2";
    for (const action of ["open", "rename", "move", "delete"]) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.setAttribute("data-menu-action", action);
        btn.textContent = action;
        menu.append(btn);
    }
    document.body.append(menu);
    return menu;
}

function createBridge(initialWritable = {}, extra = {}) {
    const storage = createMemoryGmStorage({
        [ONE115_WEB_SETTINGS_KEY]: {
            version: 1,
            epoch: extra.epoch ?? 1,
            seq: extra.seq ?? 1,
            writerId: "main-origin",
            updatedAt: 1000,
            writable: {
                oneOneFiveWebInfoMode: "off",
                oneOneFiveWebInfoTarget: "all",
                oneOneFiveWebCoverWidth: 180,
                oneOneFiveWebStillsWidth: 160,
                enable115WebActressAvatar: false,
                enable115WebCoverHover: false,
                enable115WebContextMenu: false,
                enable115WebMenuMove: false,
                enable115WebMenuOrganize: false,
                enable115WebMenuSmartActor: false,
                enable115WebMenuRename: false,
                enable115WebMenuSubtitle: false,
                enable115WebMenuCover: false,
                enable115WebMenuJump: false,
                enable115WebMenuActions: false,
                enable115WebMoveTouchFolder: false,
                oneOneFiveOrgTargetDir: "",
                enable115OrgActorDetect: false,
                enable115OrgKeepCode: false,
                oneOneFiveOrgOrder: [],
                ...initialWritable,
            },
            projection: {
                themeMode: "light",
                oneOneFiveRenameTemplate: "${code}${suffix}",
                oneOneFiveOfflineMinSizeMb: 150,
                oneOneFiveSubtitleLangSuffix: ".zh",
                oneOneFivePlayerMode: "potplayer",
                enable115ActorMergeFolder: false,
                oneOneFiveActorFolderRoot: "/Actors",
                oneOneFiveActorAliases: "",
                enableSubtitle115Upload: true,
                ...(extra.projection ?? {}),
            },
        },
    });
    const bridge = new One115WebSettingsBridge({ storage });
    return { storage, bridge };
}

beforeEach(() => {
    vi.useRealTimers();
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
    window.history.replaceState({}, "", "/storage/allfiles?cid=42&mode=wangpan");
    const topWin = window;
    Object.defineProperty(window, "top", { value: topWin, configurable: true });
    Object.defineProperty(window, "frameElement", { value: null, configurable: true });
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("quick-settings-popover", () => {
    it("mounts top-bar entry, opens 320px popover, toggles linked disabled states, and opens main site without openSettingsUi", () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({
            oneOneFiveWebInfoMode: "off",
            enable115WebContextMenu: false,
        });
        const hostAdapter = createOne115HostAdapter(document, window);
        const openInTab = vi.fn();
        const popover = createOne115QuickSettingsPopover({
            hostAdapter,
            settingsBridge: bridge,
            openInTab,
            mainSiteUrl: "https://javdb.com/",
            doc: document,
            win: window,
        });
        popover.start();

        expect(document.getElementById(ONE115_WEB_POPOVER_STYLE_ID)).not.toBeNull();
        const trigger = document.querySelector("[data-jhs-115-quick-trigger]");
        expect(trigger).not.toBeNull();

        trigger.click();
        const panel = document.querySelector("[data-jhs-115-quick-popover]");
        expect(panel).not.toBeNull();
        expect(panel.hidden).toBe(false);
        expect(panel.classList.contains("jhs-owned-popover")).toBe(true);

        // Info mode = off -> target & sliders disabled
        expect(panel.querySelector('[data-setting-key="oneOneFiveWebInfoTarget"]').disabled).toBe(true);
        expect(panel.querySelector('[data-setting-key="oneOneFiveWebCoverWidth"]').disabled).toBe(true);
        expect(panel.querySelector('[data-setting-key="oneOneFiveWebStillsWidth"]').disabled).toBe(true);

        // Context menu master off -> all 8 children disabled
        const childKeys = ONE115_WEB_WRITABLE_KEYS.filter((k) => k.startsWith("enable115WebMenu"));
        expect(childKeys).toHaveLength(8);
        for (const key of childKeys) {
            expect(panel.querySelector(`[data-setting-key="${key}"]`).disabled).toBe(true);
        }

        // Turn info mode on -> target & sliders enabled
        const modeSelect = panel.querySelector('[data-setting-key="oneOneFiveWebInfoMode"]');
        modeSelect.value = "standard";
        modeSelect.dispatchEvent(new Event("change", { bubbles: true }));
        expect(bridge.read().writable.oneOneFiveWebInfoMode).toBe("standard");
        expect(panel.querySelector('[data-setting-key="oneOneFiveWebInfoTarget"]').disabled).toBe(false);
        expect(panel.querySelector('[data-setting-key="oneOneFiveWebCoverWidth"]').disabled).toBe(false);

        // Turn context menu master on -> 8 children enabled
        const ctxMaster = panel.querySelector('[data-setting-key="enable115WebContextMenu"]');
        ctxMaster.checked = true;
        ctxMaster.dispatchEvent(new Event("change", { bubbles: true }));
        expect(bridge.read().writable.enable115WebContextMenu).toBe(true);
        for (const key of childKeys) {
            expect(panel.querySelector(`[data-setting-key="${key}"]`).disabled).toBe(false);
        }

        // "前往主站打开完整设置" opens main site via openInTab and never calls openSettingsUi
        const fullSettingsBtn = panel.querySelector("[data-jhs-open-main-settings]");
        expect(fullSettingsBtn.textContent).toContain("前往主站打开完整设置");
        fullSettingsBtn.click();
        expect(openInTab).toHaveBeenCalledWith("https://javdb.com/", { active: true, insert: true });

        popover.destroy();
        expect(document.querySelector("[data-jhs-115-quick-trigger]")).toBeNull();
    });

    it("throttles slider input writes (>= 200ms) and flushes immediately on change without writing on every input", () => {
        vi.useFakeTimers();
        buildModernToolbarDom();
        const { bridge } = createBridge({ oneOneFiveWebInfoMode: "full", oneOneFiveWebCoverWidth: 180 });
        const patchSpy = vi.spyOn(bridge, "patchWritable");
        const onPreview = vi.fn();
        const hostAdapter = createOne115HostAdapter(document, window);
        const popover = createOne115QuickSettingsPopover({
            hostAdapter,
            settingsBridge: bridge,
            onPreview,
            doc: document,
            win: window,
        });
        popover.start();
        document.querySelector("[data-jhs-115-quick-trigger]").click();

        const slider = document.querySelector('[data-setting-key="oneOneFiveWebCoverWidth"]');
        const output = document.querySelector('[data-output-for="oneOneFiveWebCoverWidth"]');

        slider.value = "210";
        slider.dispatchEvent(new Event("input", { bubbles: true }));
        slider.value = "240";
        slider.dispatchEvent(new Event("input", { bubbles: true }));
        slider.value = "260";
        slider.dispatchEvent(new Event("input", { bubbles: true }));

        expect(output.textContent).toBe("260px");
        expect(onPreview).toHaveBeenLastCalledWith("oneOneFiveWebCoverWidth", 260);
        expect(patchSpy).not.toHaveBeenCalled();

        vi.advanceTimersByTime(199);
        expect(patchSpy).not.toHaveBeenCalled();

        vi.advanceTimersByTime(1);
        expect(patchSpy).toHaveBeenCalledTimes(1);
        expect(patchSpy).toHaveBeenCalledWith(
            { oneOneFiveWebCoverWidth: 260 },
            expect.objectContaining({ expectedEpoch: 1, expectedSeq: 1 }),
        );

        // change flushes immediately and cancels pending timer
        slider.value = "300";
        slider.dispatchEvent(new Event("input", { bubbles: true }));
        slider.dispatchEvent(new Event("change", { bubbles: true }));
        expect(patchSpy).toHaveBeenCalledTimes(2);
        expect(bridge.read().writable.oneOneFiveWebCoverWidth).toBe(300);

        vi.advanceTimersByTime(500);
        expect(patchSpy).toHaveBeenCalledTimes(2);
        popover.destroy();
    });

    it("discards uncommitted slider draft and cancels throttle timer when remote epoch increases", () => {
        vi.useFakeTimers();
        buildModernToolbarDom();
        const { storage, bridge } = createBridge({ oneOneFiveWebInfoMode: "standard", oneOneFiveWebCoverWidth: 180 }, { epoch: 1, seq: 2 });
        const patchSpy = vi.spyOn(bridge, "patchWritable");
        const hostAdapter = createOne115HostAdapter(document, window);
        const popover = createOne115QuickSettingsPopover({
            hostAdapter,
            settingsBridge: bridge,
            doc: document,
            win: window,
        });
        popover.start();
        document.querySelector("[data-jhs-115-quick-trigger]").click();

        const slider = document.querySelector('[data-setting-key="oneOneFiveWebCoverWidth"]');
        const output = document.querySelector('[data-output-for="oneOneFiveWebCoverWidth"]');
        slider.value = "340";
        slider.dispatchEvent(new Event("input", { bubbles: true }));
        expect(output.textContent).toBe("340px");

        // Remote import/restore bumps epoch 1 -> 2
        const nextRecord = structuredClone(storage.store.get(ONE115_WEB_SETTINGS_KEY));
        nextRecord.epoch = 2;
        nextRecord.seq = 0;
        nextRecord.writerId = "remote-import";
        nextRecord.writable.oneOneFiveWebCoverWidth = 220;
        storage.emitRemote(ONE115_WEB_SETTINGS_KEY, nextRecord);

        expect(slider.value).toBe("220");
        expect(output.textContent).toBe("220px");

        vi.advanceTimersByTime(500);
        expect(patchSpy).not.toHaveBeenCalled();
        popover.destroy();
    });

    it("disables all write controls and shows notice when readonlyLocked is true", () => {
        buildModernToolbarDom();
        const storage = createMemoryGmStorage({
            [ONE115_WEB_SETTINGS_KEY]: { version: 99, epoch: 1, seq: 1, writable: {}, projection: {} },
        });
        const bridge = new One115WebSettingsBridge({ storage });
        const hostAdapter = createOne115HostAdapter(document, window);
        const popover = createOne115QuickSettingsPopover({
            hostAdapter,
            settingsBridge: bridge,
            doc: document,
            win: window,
        });
        popover.start();
        document.querySelector("[data-jhs-115-quick-trigger]").click();

        const panel = document.querySelector("[data-jhs-115-quick-popover]");
        expect(panel.querySelector("[data-jhs-readonly-notice]").hidden).toBe(false);
        for (const control of panel.querySelectorAll("input, select")) {
            expect(control.disabled).toBe(true);
        }
        popover.destroy();
    });

    it("rejects non-HTTPS or non-whitelisted mainSiteUrl and falls back to https://javdb.com/", () => {
        buildModernToolbarDom();
        const { bridge } = createBridge();
        const hostAdapter = createOne115HostAdapter(document, window);
        const openInTab = vi.fn();
        const popover = createOne115QuickSettingsPopover({
            hostAdapter,
            settingsBridge: bridge,
            openInTab,
            mainSiteUrl: "javascript:alert(1)",
            doc: document,
            win: window,
        });
        popover.start();
        document.querySelector("[data-jhs-115-quick-trigger]").click();
        document.querySelector("[data-jhs-open-main-settings]").click();
        expect(openInTab).toHaveBeenCalledWith("https://javdb.com/", { active: true, insert: true });
        popover.destroy();
    });

    it("mounts lazily when toolbar appears later, reuses trigger after toolbar replacement and route switch, and cleans up on destroy", async () => {
        document.body.innerHTML = "";
        const { bridge } = createBridge({ oneOneFiveWebInfoMode: "off" });
        const hostAdapter = createOne115HostAdapter(document, window);
        const mountSpy = vi.spyOn(hostAdapter, "mountTopBarEntry");
        const popover = createOne115QuickSettingsPopover({
            hostAdapter,
            settingsBridge: bridge,
            doc: document,
            win: window,
        });
        popover.start();

        expect(document.querySelectorAll(".jhs-115-topbar-btn")).toHaveLength(0);
        const mountCleanup = mountSpy.mock.results[0]?.value;
        expect(typeof mountCleanup).toBe("function");

        // Toolbar mounts later.
        buildModernToolbarDom();
        await Promise.resolve();
        await Promise.resolve();

        const trigger1 = document.querySelector(".jhs-115-topbar-btn");
        expect(trigger1).not.toBeNull();
        expect(document.querySelectorAll(".jhs-115-topbar-btn")).toHaveLength(1);

        // Toolbar gets replaced completely (e.g. React remount / route switch) while body-mounted panel stays put.
        window.history.replaceState({}, "", "/storage/clouddownload");
        const nextToolbar = document.createElement("div");
        nextToolbar.setAttribute("data-netdisk-toolbar", "true");
        nextToolbar.innerHTML = `
            <div class="flex items-center">
                <button type="button" data-netdisk-upload-trigger="true">上传</button>
            </div>
        `;
        document.querySelector('[data-netdisk-toolbar="true"]')?.replaceWith(nextToolbar);
        window.dispatchEvent(new Event("popstate"));
        await Promise.resolve();
        await Promise.resolve();

        const trigger2 = document.querySelector(".jhs-115-topbar-btn");
        expect(trigger2).toBe(trigger1);
        expect(document.querySelectorAll(".jhs-115-topbar-btn")).toHaveLength(1);

        // Clicking reused trigger still opens popover.
        trigger2.click();
        const panel = document.querySelector("[data-jhs-115-quick-popover]");
        expect(panel?.hidden).toBe(false);

        // Calling click on a detached trigger is a safe no-op.
        trigger2.remove();
        trigger2.click();
        expect(panel?.hidden).toBe(false);

        popover.destroy();
        expect(document.querySelectorAll(".jhs-115-topbar-btn")).toHaveLength(0);
        expect(document.querySelector("[data-jhs-115-quick-popover]")).toBeNull();

        // Subsequent toolbar mount after destroy must not re-inject the button.
        buildModernToolbarDom();
        await Promise.resolve();
        await Promise.resolve();
        expect(document.querySelectorAll(".jhs-115-topbar-btn")).toHaveLength(0);
    });

    it("does not remount or throw when destroy runs while a mount microtask is already queued", async () => {
        document.body.innerHTML = "";
        const { bridge } = createBridge({ oneOneFiveWebInfoMode: "off" });
        const hostAdapter = createOne115HostAdapter(document, window);
        const popover = createOne115QuickSettingsPopover({
            hostAdapter,
            settingsBridge: bridge,
            doc: document,
            win: window,
        });
        popover.start();

        // Queue remount via toolbar insertion and popstate, then destroy before flushing microtasks.
        buildModernToolbarDom();
        window.dispatchEvent(new Event("popstate"));
        popover.destroy();

        await Promise.resolve();
        await Promise.resolve();
        expect(document.querySelectorAll(".jhs-115-topbar-btn")).toHaveLength(0);
        expect(document.querySelector("[data-jhs-115-quick-popover]")).toBeNull();
    });
});

describe("context-menu-controller (1+8)", () => {
    it("injects only into real div.fixed button[data-menu-action] menu and never into row hover action bar", async () => {
        buildModernToolbarDom();
        const hostAdapter = createOne115HostAdapter(document, window);
        const onAction = vi.fn();
        let currentSettings = {
            enable115WebContextMenu: true,
            enable115WebMenuMove: true,
            enable115WebMenuOrganize: true,
            enable115WebMenuSmartActor: true,
            enable115WebMenuRename: true,
            enable115WebMenuSubtitle: true,
            enable115WebMenuCover: true,
            enable115WebMenuJump: true,
            enable115WebMenuActions: true,
        };
        const ctrl = createOne115ContextMenuController({
            hostAdapter,
            getSettings: () => currentSettings,
            onAction,
            buildJumpItems: (row) => [{ id: "javdb", label: "JavDB", url: `https://javdb.com/search?q=${encodeURIComponent(row?.name ?? "")}` }],
            doc: document,
            win: window,
        });
        ctrl.start();

        // Row hover bar must never be touched
        const hoverBar = document.querySelector(".group-hover\\:flex");
        expect(hoverBar.querySelector("[data-jhs-context-menu]")).toBeNull();

        // Open real context menu
        const menu = appendModernContextMenu();
        await Promise.resolve();

        expect(menu.querySelector("[data-jhs-context-menu]")).not.toBeNull();
        expect(menu.querySelector('[data-jhs-menu-id="move"]')).not.toBeNull();
        expect(menu.querySelector('[data-jhs-menu-id="organize"]')).not.toBeNull();
        expect(menu.querySelector('[data-jhs-menu-id="smartActor"]')).not.toBeNull();
        expect(menu.querySelector('[data-jhs-menu-id="rename"]')).not.toBeNull();
        expect(menu.querySelector('[data-jhs-menu-group="assets"]')).not.toBeNull();
        expect(menu.querySelector('[data-jhs-menu-id="subtitle"]')).not.toBeNull();
        expect(menu.querySelector('[data-jhs-menu-id="cover"]')).not.toBeNull();
        expect(menu.querySelector('[data-jhs-menu-group="jump"]')).not.toBeNull();
        expect(menu.querySelector('[data-jhs-menu-group="actions"]')).not.toBeNull();

        // Click item invokes onAction with selected row
        menu.querySelector('[data-jhs-menu-id="move"]').click();
        expect(onAction).toHaveBeenCalledTimes(1);
        expect(onAction.mock.calls[0][0]).toBe("move");
        expect(onAction.mock.calls[0][1][0].fileId).toBe("1001");

        // Hide assets parent group when both subtitle and cover are turned off
        currentSettings = {
            ...currentSettings,
            enable115WebMenuSubtitle: false,
            enable115WebMenuCover: false,
        };
        ctrl.applySettings(currentSettings);
        expect(menu.querySelector('[data-jhs-menu-group="assets"]')).toBeNull();
        expect(menu.querySelector('[data-jhs-menu-id="subtitle"]')).toBeNull();
        expect(menu.querySelector('[data-jhs-menu-id="cover"]')).toBeNull();
        expect(menu.querySelector('[data-jhs-menu-id="move"]')).not.toBeNull();

        // Master switch off immediately removes all injected menu DOM
        currentSettings = { ...currentSettings, enable115WebContextMenu: false };
        ctrl.applySettings(currentSettings);
        expect(menu.querySelector("[data-jhs-context-menu]")).toBeNull();

        ctrl.destroy();
    });

    it("does not inject when master switch is off and falls back to right-clicked row when none selected", async () => {
        buildModernToolbarDom();
        const checkbox = document.querySelector('input[type="checkbox"]');
        checkbox.checked = false;
        const hostAdapter = createOne115HostAdapter(document, window);
        const onAction = vi.fn();
        const settings = { enable115WebContextMenu: false, enable115WebMenuRename: true };
        const ctrl = createOne115ContextMenuController({
            hostAdapter,
            getSettings: () => settings,
            onAction,
            doc: document,
            win: window,
        });
        ctrl.start();

        const menu = appendModernContextMenu();
        await Promise.resolve();
        expect(menu.querySelector("[data-jhs-context-menu]")).toBeNull();

        // Enable master switch, right-click row 2 (FC2-PPV-123456.mp4)
        settings.enable115WebContextMenu = true;
        ctrl.applySettings(settings);
        const row2 = document.querySelector('.file-list-item[data-file-id="1002"] [data-netdisk-list-row="true"]');
        row2.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
        menu.querySelector('[data-jhs-menu-id="rename"]').click();
        expect(onAction).toHaveBeenCalledTimes(1);
        expect(onAction.mock.calls[0][1][0].fileId).toBe("1002");

        ctrl.destroy();
        expect(menu.querySelector("[data-jhs-context-menu]")).toBeNull();
    });

    it("clears injected menu on grid-or-unsupported/cloud-download view switch and skips DOM churn until back to list", async () => {
        buildModernToolbarDom();
        let currentMode = "modern-list";
        /** @type {Array<(event: any) => void>} */
        const viewListeners = [];
        const baseAdapter = createOne115HostAdapter(document, window);
        const hostAdapter = {
            ...baseAdapter,
            detectViewMode: () => currentMode,
            findContextMenuRoot: (node) => baseAdapter.findContextMenuRoot(node),
            getSelectedRows: () => baseAdapter.getSelectedRows(),
            getContextRows: () => baseAdapter.getContextRows(),
            rememberContextRow: (target) => baseAdapter.rememberContextRow(target),
            observeViewAndRows: (cb, scope) => {
                viewListeners.push(cb);
                scope?.addCleanup?.(() => {
                    const idx = viewListeners.indexOf(cb);
                    if (idx >= 0) viewListeners.splice(idx, 1);
                });
            },
        };
        const ctrl = createOne115ContextMenuController({
            hostAdapter,
            getSettings: () => ({ enable115WebContextMenu: true, enable115WebMenuMove: true }),
            onAction: vi.fn(),
            doc: document,
            win: window,
        });
        ctrl.start();

        const menu = appendModernContextMenu();
        await Promise.resolve();
        expect(document.querySelectorAll("[data-jhs-context-menu]").length).toBe(1);

        // Switch to grid-or-unsupported: existing injected items must be removed immediately
        currentMode = "grid-or-unsupported";
        for (const cb of [...viewListeners]) cb({ mode: currentMode, cid: "42", modeChanged: true, cidChanged: false, rowsChanged: false });
        expect(document.querySelectorAll("[data-jhs-context-menu]").length).toBe(0);

        // DOM churn while in grid mode must not re-inject
        menu.remove();
        appendModernContextMenu();
        await Promise.resolve();
        expect(document.querySelectorAll("[data-jhs-context-menu]").length).toBe(0);

        // Switch back to modern-list: new menu injects again
        currentMode = "modern-list";
        for (const cb of [...viewListeners]) cb({ mode: currentMode, cid: "42", modeChanged: true, cidChanged: false, rowsChanged: false });
        expect(document.querySelectorAll("[data-jhs-context-menu]").length).toBe(1);

        // Switch to cloud-download: clears immediately
        currentMode = "cloud-download";
        for (const cb of [...viewListeners]) cb({ mode: currentMode, cid: "42", modeChanged: true, cidChanged: false, rowsChanged: false });
        expect(document.querySelectorAll("[data-jhs-context-menu]").length).toBe(0);

        ctrl.destroy();
    });

    it("gives .jhs-115-menu-group an opaque theme surface background and foreground text color", () => {
        const match = ONE115_WEB_STYLES.match(/\.jhs-115-menu-group\s*\{([^}]*)\}/);
        expect(match).not.toBeNull();
        expect(match[1]).toMatch(/background\s*:\s*var\(--jhs-surface\)/);
        expect(match[1]).toMatch(/color\s*:\s*var\(--jhs-text\)/);
    });
});

describe("one115-web manifest & dynamic frame role lifecycle", () => {
    function createDeps(bridge) {
        const registeredStyles = new Map();
        const styles = {
            register: vi.fn((id, css) => {
                registeredStyles.set(id, css);
                return () => { registeredStyles.delete(id); };
            }),
        };
        const hostAdapter = createOne115HostAdapter(document, window);
        return {
            registeredStyles,
            deps: {
                [PORT.host]: hostAdapter,
                [PORT.style]: styles,
                [SERVICE.offline]: {
                    api: { listDirectory: vi.fn(async () => ({ items: [], hasMore: false, nextOffset: 0 })) },
                    match: { accountId: "acc-1", resolvePlayAction: vi.fn(async () => ({ ok: false })) },
                    scrape: { uploadCompanionCover: vi.fn(async () => ({ status: "skipped" })) },
                    actorFolders: { matchActors: vi.fn(async () => ({ matches: [] })) },
                    folderPins: { list: vi.fn(() => []) },
                    webSummary: { getMovie: vi.fn(() => null), getAvatar: vi.fn(() => null) },
                    webSettingsBridge: bridge,
                },
                [SERVICE.storage]: { getValue: vi.fn(() => null), setValue: vi.fn(), removeValue: vi.fn() },
                [SERVICE.http]: { request: vi.fn(async () => ({ data: null })) },
                [SERVICE.domUi]: { openImageViewer: vi.fn(() => null), isMobileMode: () => false },
                [SERVICE.dialog]: { open: vi.fn(() => 1), close: vi.fn(), confirm: vi.fn() },
                [SERVICE.notifications]: { info: vi.fn(), ok: vi.fn(), error: vi.fn() },
                [SERVICE.clipboard]: { copyText: vi.fn(async () => true), writeRaw: vi.fn(async () => true) },
                [SERVICE.screenshot]: { resolve: vi.fn(async () => []) },
                [SERVICE.clog]: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
                [REGISTRY.integration]: { getAdapter: vi.fn(() => null) },
            },
        };
    }

    it("declares sites:['one115'], routes:[], startup:'eager' and is registered in catalog (34 features)", () => {
        expect(one115WebManifest).toMatchObject({
            id: "one115-web",
            kind: "feature",
            sites: ["one115"],
            routes: [],
            startup: "eager",
        });
        expect(featureManifests).toHaveLength(34);
        expect(featureManifests.some((item) => item.id === "one115-web")).toBe(true);
    });

    it("mounts top-bar + list + context menu on spa-top and downgrades/upgrades dynamically on spa-top <-> shell-top", async () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({ enable115WebContextMenu: true, enable115WebMenuMove: true });
        const { deps, registeredStyles } = createDeps(bridge);
        const scope = new LifecycleScope("manifest-test");

        const result = await one115WebManifest.activate(deps, {
            scope,
            site: "one115",
            route: "other",
            executeCommand: vi.fn(async () => ({ ok: true })),
        });

        // Outer style handles held by manifest
        expect(registeredStyles.has("jhs-115-web-style")).toBe(true);
        expect(registeredStyles.has("jhs-115-web-popover-style")).toBe(true);
        expect(document.querySelector("[data-jhs-115-quick-trigger]")).not.toBeNull();
        expect(document.querySelectorAll("[data-jhs-115-potplayer]").length).toBeGreaterThan(0);

        const menu = appendModernContextMenu();
        await Promise.resolve();
        expect(menu.querySelector("[data-jhs-context-menu]")).not.toBeNull();

        // Downgrade: spa-top -> shell-top by adding iframe[rel="wangpan"]
        const iframe = document.createElement("iframe");
        iframe.setAttribute("rel", "wangpan");
        document.body.append(iframe);
        await Promise.resolve();
        await Promise.resolve();

        expect(document.querySelector("[data-jhs-115-quick-trigger]")).not.toBeNull();
        expect(document.querySelectorAll("[data-jhs-115-potplayer]").length).toBe(0);
        expect(menu.querySelector("[data-jhs-context-menu]")).toBeNull();

        // Upgrade back: shell-top -> spa-top by removing iframe
        iframe.remove();
        await Promise.resolve();
        await Promise.resolve();

        expect(document.querySelectorAll("[data-jhs-115-potplayer]").length).toBeGreaterThan(0);
        expect(menu.querySelector("[data-jhs-context-menu]")).not.toBeNull();

        result?.dispose?.();
        scope.dispose();
        expect(document.querySelector("[data-jhs-115-quick-trigger]")).toBeNull();
        expect(registeredStyles.size).toBe(0);
    });

    it("mounts only list + context menu (no top-bar popover) in content-frame", async () => {
        buildModernToolbarDom();
        const topWin = {};
        topWin.top = topWin;
        Object.defineProperty(window, "top", { value: topWin, configurable: true });
        Object.defineProperty(window, "frameElement", {
            value: { getAttribute: (name) => (name === "rel" ? "wangpan" : null) },
            configurable: true,
        });

        const { bridge } = createBridge({ enable115WebContextMenu: true, enable115WebMenuMove: true });
        const { deps } = createDeps(bridge);
        const scope = new LifecycleScope("content-frame-test");

        const result = await one115WebManifest.activate(deps, {
            scope,
            site: "one115",
            route: "other",
            executeCommand: vi.fn(async () => ({ ok: true })),
        });

        expect(document.querySelector("[data-jhs-115-quick-trigger]")).toBeNull();
        expect(document.querySelectorAll("[data-jhs-115-potplayer]").length).toBeGreaterThan(0);

        result?.dispose?.();
        scope.dispose();
    });

    it("wires One115HostAdapter into bootstrap.js for PORT.host without touching openSettingsUi or Javxy", () => {
        const bootstrapSource = readFileSync(path.resolve("src/app/bootstrap.js"), "utf8");
        expect(bootstrapSource).toContain("createOne115HostAdapter");
        expect(bootstrapSource).toContain("one115HostAdapter");
        expect(bootstrapSource).not.toMatch(/openSettingsUi/i);
        expect(bootstrapSource).not.toMatch(/javxy/i);
    });

    it("wires rename, subtitle, move, organize and smartActor menu handlers without ReferenceError", async () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({
            enable115WebContextMenu: true,
            enable115WebMenuMove: true,
            enable115WebMenuOrganize: true,
            enable115WebMenuSmartActor: true,
            enable115WebMenuRename: true,
            enable115WebMenuSubtitle: true,
        });
        const { deps } = createDeps(bridge);
        const executeCommand = vi.fn(async () => ({ ok: true }));
        const scope = new LifecycleScope("manifest-actions-test");

        const result = await one115WebManifest.activate(deps, {
            scope,
            site: "one115",
            route: "other",
            executeCommand,
        });

        const menu = appendModernContextMenu();
        await Promise.resolve();

        // Trigger rename compare dialog via menu click
        menu.querySelector('[data-jhs-menu-id="rename"]').click();
        await Promise.resolve();
        expect(deps[SERVICE.dialog].open).toHaveBeenCalledTimes(1);

        // Trigger subtitle workflow via menu click -> executeCommand("subtitle.open", ...)
        menu.querySelector('[data-jhs-menu-id="subtitle"]').click();
        await Promise.resolve();
        await Promise.resolve();
        expect(executeCommand).toHaveBeenCalledWith(
            "subtitle.open",
            expect.objectContaining({
                carNum: "ABC-123",
                lockedMatch: expect.objectContaining({ folderId: "42", name: "ABC-123.mp4", accountId: "acc-1" }),
            }),
        );

        // Trigger move menu item -> must not throw ReferenceError on open115FolderPicker
        menu.querySelector('[data-jhs-menu-id="move"]').click();
        await Promise.resolve();
        expect(deps[SERVICE.notifications].error).not.toHaveBeenCalledWith(expect.stringContaining("openFolderPicker"));

        result?.dispose?.();
        scope.dispose();
    });

    it("activates, toggles spa-top <-> shell-top, and reopens dialogs safely with real BrowserStyleAdapter", async () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({
            enable115WebContextMenu: true,
            enable115WebMenuOrganize: true,
            enable115WebMenuSmartActor: true,
            enable115WebMenuRename: true,
            enable115WebMenuMove: true,
        });
        const realStyles = new BrowserStyleAdapter(document);
        const fakeJquery = (el) => Object.assign([el], { jquery: "test", 0: el, remove: () => el.remove() });
        const openCalls = [];
        const { deps } = createDeps(bridge);
        deps[PORT.style] = realStyles;
        deps[SERVICE.domUi] = { openImageViewer: vi.fn(() => null), isMobileMode: () => false, jquery: fakeJquery };
        const connectedAtOpen = [];
        deps[SERVICE.dialog] = {
            open: vi.fn((opts) => {
                const el = opts.content?.[0] ?? opts.content;
                connectedAtOpen.push(Boolean(el?.isConnected));
                const id = openCalls.length + 1;
                if (el && el.nodeType === 1) {
                    const layer = document.createElement("div");
                    layer.className = "layui-layer";
                    layer.id = `layui-layer${id}`;
                    const content = document.createElement("div");
                    content.className = "layui-layer-content";
                    content.append(el);
                    layer.append(content);
                    document.body.append(layer);
                }
                openCalls.push(opts);
                opts.success?.(el, id);
                return id;
            }),
            close: vi.fn((id) => {
                document.getElementById(`layui-layer${id}`)?.remove();
            }),
            confirm: vi.fn(),
        };
        const scope = new LifecycleScope("real-style-adapter-test");

        const result = await one115WebManifest.activate(deps, {
            scope,
            site: "one115",
            route: "other",
            executeCommand: vi.fn(async () => ({ ok: true })),
        });
        try {
            expect(document.getElementById("jhs-115-web-style")).not.toBeNull();
            expect(document.getElementById("jhs-115-web-popover-style")).not.toBeNull();

            // Dynamic downgrade -> upgrade with real BrowserStyleAdapter must not throw Duplicate style
            const iframe = document.createElement("iframe");
            iframe.setAttribute("rel", "wangpan");
            document.body.append(iframe);
            await Promise.resolve();
            await Promise.resolve();
            iframe.remove();
            await Promise.resolve();
            await Promise.resolve();

            const menu = appendModernContextMenu();
            await Promise.resolve();

            // Repeatedly opening organize / smartActor / rename / move must use dialog.open (with jquery) and never throw Duplicate style
            menu.querySelector('[data-jhs-menu-id="organize"]').click();
            await Promise.resolve();
            expect(document.querySelector("body > .jhs-115-torg")).toBeNull();
            menu.querySelector('[data-jhs-menu-id="organize"]').click();
            await Promise.resolve();

            menu.querySelector('[data-jhs-menu-id="smartActor"]').click();
            await vi.waitFor(() => expect(openCalls.length).toBeGreaterThanOrEqual(3));
            expect(document.querySelector("body > .jhs-115-sarch")).toBeNull();

            menu.querySelector('[data-jhs-menu-id="rename"]').click();
            await Promise.resolve();
            const renameOpt = openCalls[openCalls.length - 1];
            const renameRoot = renameOpt.content?.[0] ?? renameOpt.content;
            expect(renameOpt.type).toBe(1);
            expect(connectedAtOpen[openCalls.length - 1]).toBe(true);
            renameOpt.end?.();
            expect(renameRoot.isConnected).toBe(false);
            menu.querySelector('[data-jhs-menu-id="rename"]').click();
            await Promise.resolve();

            menu.querySelector('[data-jhs-menu-id="move"]').click();
            await vi.waitFor(() => expect(openCalls.length).toBeGreaterThanOrEqual(6));
        } finally {
            result?.dispose?.();
            scope.dispose();
        }
        expect(document.getElementById("jhs-115-web-style")).toBeNull();
        expect(document.getElementById("jhs-115-web-popover-style")).toBeNull();
    });

    it("copies actual movie code (not empty string) with real createClipboardWriter", async () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({ oneOneFiveWebInfoMode: "compact" });
        const gmSetClipboard = vi.fn(async () => {});
        const notifications = { info: vi.fn(), ok: vi.fn(), error: vi.fn() };
        const realCopy = createClipboardWriter(notifications, { error: vi.fn() }, { gmSetClipboard });
        const { deps } = createDeps(bridge);
        deps[PORT.style] = new BrowserStyleAdapter(document);
        deps[SERVICE.notifications] = notifications;
        deps[SERVICE.clipboard] = { copyText: realCopy, writeRaw: realCopy.writeRaw };
        deps[SERVICE.offline].webSummary.getMovie = vi.fn(() => ({
            code: "ABC-123",
            title: "Sample Movie",
            actors: ["Actor A"],
        }));
        const scope = new LifecycleScope("real-clipboard-test");

        const result = await one115WebManifest.activate(deps, {
            scope,
            site: "one115",
            route: "other",
            executeCommand: vi.fn(async () => ({ ok: true })),
        });

        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        const codeBadge = document.querySelector(".jhs-115-info-card__code");
        expect(codeBadge).not.toBeNull();
        codeBadge.click();
        await Promise.resolve();
        await Promise.resolve();
        expect(gmSetClipboard).toHaveBeenCalledWith("ABC-123");

        result?.dispose?.();
        scope.dispose();
    });

    it("opens owned dialog with native <video> on DMM direct trailer success and releases src on close", async () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({ enable115WebContextMenu: true, enable115WebMenuActions: true });
        const { deps } = createDeps(bridge);
        deps[PORT.style] = new BrowserStyleAdapter(document);
        const fakeJquery = (el) => Object.assign([el], { jquery: "test", 0: el, remove: () => el.remove() });
        deps[SERVICE.domUi] = { openImageViewer: vi.fn(() => null), isMobileMode: () => false, jquery: fakeJquery };
        let openedOpts = null;
        let rootConnectedAtOpen = false;
        deps[SERVICE.dialog] = {
            open: vi.fn((opts) => {
                openedOpts = opts;
                const el = opts.content?.[0] ?? opts.content;
                rootConnectedAtOpen = Boolean(el?.isConnected);
                opts.success?.(el, 7);
                return 7;
            }),
            close: vi.fn(),
            confirm: vi.fn(),
        };
        deps[REGISTRY.integration] = {
            getAdapter: vi.fn((id) => (id === "dmm"
                ? {
                    getPreviewForMovie: vi.fn(async () => ({
                        sources: { "720p": "https://cc3001.dmm.co.jp/litevideo/freepv/a/abc/abc00123/abc00123_dmb_w.mp4" },
                        pageUrl: "https://www.dmm.co.jp/digital/videoa/-/detail/=/cid=abc00123/",
                    })),
                }
                : null)),
        };
        const scope = new LifecycleScope("trailer-direct-test");

        const result = await one115WebManifest.activate(deps, {
            scope,
            site: "one115",
            route: "other",
            executeCommand: vi.fn(async () => ({ ok: true })),
        });
        try {
            const menu = appendModernContextMenu();
            await Promise.resolve();
            menu.querySelector('[data-jhs-menu-id="trailer"]').click();
            await vi.waitFor(() => expect(deps[SERVICE.dialog].open).toHaveBeenCalledTimes(1));

            const root = openedOpts.content?.[0] ?? openedOpts.content;
            expect(openedOpts.type).toBe(1);
            expect(rootConnectedAtOpen).toBe(true);
            const video = root.querySelector("video");
            expect(video).not.toBeNull();
            expect(video.getAttribute("src")).toBe("https://cc3001.dmm.co.jp/litevideo/freepv/a/abc/abc00123/abc00123_dmb_w.mp4");
            expect(video.hasAttribute("controls")).toBe(true);
            const pauseSpy = vi.spyOn(video, "pause").mockImplementation(() => {});
            const loadSpy = vi.spyOn(video, "load").mockImplementation(() => {});
            openedOpts.end?.();
            expect(root.isConnected).toBe(false);
            expect(pauseSpy).toHaveBeenCalledTimes(1);
            expect(video.hasAttribute("src")).toBe(false);
            expect(loadSpy).toHaveBeenCalledTimes(1);
        } finally {
            result?.dispose?.();
            scope.dispose();
        }
    });

    it("falls back to pageUrl when DMM returns direct mode without safe stream URL", async () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({ enable115WebContextMenu: true, enable115WebMenuActions: true });
        const { deps } = createDeps(bridge);
        deps[PORT.style] = new BrowserStyleAdapter(document);
        const winOpenSpy = vi.spyOn(window, "open").mockImplementation(() => null);
        deps[REGISTRY.integration] = {
            getAdapter: vi.fn((id) => (id === "dmm"
                ? {
                    getPreviewForMovie: vi.fn(async () => ({
                        sources: { bad: "javascript:alert(1)" },
                        pageUrl: "https://www.dmm.co.jp/digital/videoa/-/detail/=/cid=abc00123/",
                    })),
                }
                : null)),
        };
        const scope = new LifecycleScope("trailer-page-fallback-test");

        const result = await one115WebManifest.activate(deps, {
            scope,
            site: "one115",
            route: "other",
            executeCommand: vi.fn(async () => ({ ok: true })),
        });

        const menu = appendModernContextMenu();
        await Promise.resolve();
        menu.querySelector('[data-jhs-menu-id="trailer"]').click();
        await vi.waitFor(() => expect(winOpenSpy).toHaveBeenCalledWith(
            "https://www.dmm.co.jp/digital/videoa/-/detail/=/cid=abc00123/",
            "_blank",
            "noopener,noreferrer",
        ));

        result?.dispose?.();
        scope.dispose();
    });

    it("shows owned retry dialog for unresolved move items and executes retryUnresolved on click", async () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({ enable115WebContextMenu: true, enable115WebMenuMove: true });
        const { deps } = createDeps(bridge);
        deps[PORT.style] = new BrowserStyleAdapter(document);
        const fakeJquery = (el) => Object.assign([el], { jquery: "test", 0: el, remove: () => el.remove() });
        deps[SERVICE.domUi] = { openImageViewer: vi.fn(() => null), isMobileMode: () => false, jquery: fakeJquery };
        const opened = [];
        const connectedAtOpen = new WeakMap();
        deps[SERVICE.dialog] = {
            open: vi.fn((opts) => {
                opened.push(opts);
                const el = opts.content?.[0] ?? opts.content;
                connectedAtOpen.set(opts, Boolean(el?.isConnected));
                opts.success?.(el, opened.length);
                return opened.length;
            }),
            close: vi.fn(),
            confirm: vi.fn(),
        };
        let moveCalls = 0;
        deps[SERVICE.offline].api = {
            listDirectory: vi.fn(async (_p, cid) => {
                if (cid === "42") return { items: [{ fileId: "1001", name: "ABC-123.mp4" }, { folderId: "900", name: "Target", isFolder: true }], hasMore: false, nextOffset: 2 };
                return { items: [], hasMore: false, nextOffset: 0 };
            }),
            moveItems: vi.fn(async () => {
                moveCalls += 1;
                if (moveCalls === 1) throw Object.assign(new Error("boom"), { code: "UNKNOWN_ERROR" });
                return { ok: true };
            }),
        };
        const scope = new LifecycleScope("move-retry-dialog-test");

        const result = await one115WebManifest.activate(deps, {
            scope,
            site: "one115",
            route: "other",
            executeCommand: vi.fn(async () => ({ ok: true })),
        });
        try {
            const getDialogRoot = (opt) => opt?.content?.[0] ?? opt?.content;
            const menu = appendModernContextMenu();
            await Promise.resolve();
            menu.querySelector('[data-jhs-menu-id="move"]').click();

            await vi.waitFor(() => expect(opened.length).toBeGreaterThanOrEqual(1));
            const pickerRoot = getDialogRoot(opened[0]);
            await vi.waitFor(() => expect([...pickerRoot.querySelectorAll("button")].some((b) => b.textContent?.includes("Target"))).toBe(true));
            const targetBtn = [...pickerRoot.querySelectorAll("button")].find((b) => b.textContent?.includes("Target"));
            targetBtn.click();
            await vi.waitFor(() => expect(pickerRoot.querySelector(".jhs-115-fp__confirm")?.disabled).toBe(false));
            pickerRoot.querySelector(".jhs-115-fp__confirm").click();

            await vi.waitFor(() => expect(opened.some((opt) => getDialogRoot(opt)?.querySelector?.("[data-jhs-move-retry-btn]"))).toBe(true), { timeout: 8000 });
            const retryDialog = opened.find((opt) => getDialogRoot(opt)?.querySelector?.("[data-jhs-move-retry-btn]"));
            expect(retryDialog.type).toBe(1);
            expect(connectedAtOpen.get(retryDialog)).toBe(true);
            const retryRoot = getDialogRoot(retryDialog);
            const retryBtn = retryRoot.querySelector("[data-jhs-move-retry-btn]");
            retryBtn.click();
            await vi.waitFor(() => expect(moveCalls).toBe(2), { timeout: 8000 });
            retryDialog.end?.();
            expect(retryRoot.isConnected).toBe(false);
        } finally {
            result?.dispose?.();
            scope.dispose();
        }
    }, 15000);

    it("previews slider width immediately on mounted info cards and resolves dynamic accountId for PotPlayer", async () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({ oneOneFiveWebInfoMode: "compact", oneOneFiveWebCoverWidth: 180 });
        const { deps } = createDeps(bridge);
        deps[PORT.style] = new BrowserStyleAdapter(document);
        deps[SERVICE.offline].match.accountId = "";
        deps[SERVICE.offline].api.listDirectory = vi.fn(async () => ({
            items: [{ fileId: "1001", name: "ABC-123.mp4", pickCode: "pc-1001" }],
            hasMore: false,
            nextOffset: 1,
        }));
        deps[SERVICE.offline].webSummary.getMovie = vi.fn(() => ({
            code: "ABC-123",
            title: "Preview Movie",
            actors: ["Actor A"],
        }));
        const scope = new LifecycleScope("preview-and-dynamic-account-test");

        const result = await one115WebManifest.activate(deps, {
            scope,
            site: "one115",
            route: "other",
            executeCommand: vi.fn(async () => ({ ok: true })),
        });

        await vi.waitFor(() => expect(document.querySelector(".jhs-115-info-card")).not.toBeNull());
        // Open quick popover and drag cover width slider (before 200ms GM write)
        document.querySelector("[data-jhs-115-quick-trigger]").click();
        const slider = document.querySelector('[data-setting-key="oneOneFiveWebCoverWidth"]');
        slider.value = "280";
        slider.dispatchEvent(new Event("input", { bubbles: true }));
        await Promise.resolve();
        const card = document.querySelector(".jhs-115-info-card");
        expect(card.style.getPropertyValue("--one115-cover-width")).toBe("280px");

        // Late accountId login after activation -> PotPlayer click must resolve latest accountId
        deps[SERVICE.offline].match.accountId = "late-acc-99";
        const playBtn = document.querySelector("[data-jhs-115-potplayer]");
        playBtn.click();
        await vi.waitFor(() => expect(deps[SERVICE.offline].match.resolvePlayAction).toHaveBeenCalledTimes(1));
        expect(deps[SERVICE.offline].match.resolvePlayAction.mock.calls[0][0].accountId).toBe("late-acc-99");

        result?.dispose?.();
        scope.dispose();
    });

    it("enriches FC2 public metadata with actors from fc2ppvdb.getPeople and degrades gracefully on error", async () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({ oneOneFiveWebInfoMode: "standard" });
        const { deps } = createDeps(bridge);
        deps[PORT.style] = new BrowserStyleAdapter(document);
        const getPeople = vi.fn(async () => ({
            actors: [{ name: "FC2 Actress", url: "https://fc2ppvdb.com/actress/1" }],
            seller: null,
        }));
        deps[REGISTRY.integration] = {
            getAdapter: vi.fn((id) => {
                if (id === "fc2ppvdb") {
                    return {
                        getDetail: vi.fn(async () => ({ carNum: "FC2-123456", title: "FC2 Sample" })),
                        getPeople,
                    };
                }
                if (id === "fc2content") {
                    return { getImages: vi.fn(async () => []) };
                }
                return null;
            }),
        };
        const scope = new LifecycleScope("fc2-get-people-test");

        const result = await one115WebManifest.activate(deps, {
            scope,
            site: "one115",
            route: "other",
            executeCommand: vi.fn(async () => ({ ok: true })),
        });
        try {
            await vi.waitFor(() => expect(getPeople).toHaveBeenCalledWith({ carNum: "FC2-PPV-123456" }, expect.anything()));
            await vi.waitFor(() => expect(document.body.textContent).toContain("FC2 Actress"));
        } finally {
            result?.dispose?.();
            scope.dispose();
        }
    });

    it("degrades gracefully when fc2ppvdb.getPeople fails while preserving detail metadata", async () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({ oneOneFiveWebInfoMode: "standard" });
        const { deps } = createDeps(bridge);
        deps[PORT.style] = new BrowserStyleAdapter(document);
        const getPeople = vi.fn(async () => { throw new Error("people down"); });
        deps[REGISTRY.integration] = {
            getAdapter: vi.fn((id) => {
                if (id === "fc2ppvdb") {
                    return {
                        getDetail: vi.fn(async () => ({ carNum: "FC2-123456", title: "FC2 Title Kept" })),
                        getPeople,
                    };
                }
                if (id === "fc2content") {
                    return { getImages: vi.fn(async () => []) };
                }
                return null;
            }),
        };
        const scope = new LifecycleScope("fc2-get-people-fallback-test");

        const result = await one115WebManifest.activate(deps, {
            scope,
            site: "one115",
            route: "other",
            executeCommand: vi.fn(async () => ({ ok: true })),
        });
        try {
            await vi.waitFor(() => expect(getPeople).toHaveBeenCalledTimes(1));
            await vi.waitFor(() => expect(document.body.textContent).toContain("FC2 Title Kept"));
        } finally {
            result?.dispose?.();
            scope.dispose();
        }
    });

    it("opens https://115vod.com/ fallback when inline PotPlayer fails to resolve pickCode", async () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({});
        const { deps } = createDeps(bridge);
        deps[PORT.style] = new BrowserStyleAdapter(document);
        deps[SERVICE.offline].api.listDirectory = vi.fn(async () => ({ items: [], hasMore: false, nextOffset: 0 }));
        const prevGmOpen = globalThis.GM_openInTab;
        const gmOpenSpy = vi.fn();
        globalThis.GM_openInTab = gmOpenSpy;
        const winOpenSpy = vi.spyOn(window, "open").mockImplementation(() => null);
        const scope = new LifecycleScope("potplayer-pickcode-fail-fallback-test");

        const result = await one115WebManifest.activate(deps, {
            scope,
            site: "one115",
            route: "other",
            executeCommand: vi.fn(async () => ({ ok: true })),
        });
        try {
            const playBtn = document.querySelector("[data-jhs-115-potplayer]");
            expect(playBtn).not.toBeNull();
            playBtn.click();
            await vi.waitFor(() => expect(deps[SERVICE.notifications].error).toHaveBeenCalledTimes(1));
            expect(gmOpenSpy).toHaveBeenCalledWith("https://115vod.com/", { active: true, insert: true });
            expect(winOpenSpy).not.toHaveBeenCalled();
        } finally {
            globalThis.GM_openInTab = prevGmOpen;
            result?.dispose?.();
            scope.dispose();
        }
    });

    it("opens 115vod fallback with pickcode when inline PotPlayer resolvePlayAction fails", async () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({});
        const { deps } = createDeps(bridge);
        deps[PORT.style] = new BrowserStyleAdapter(document);
        deps[SERVICE.offline].api.listDirectory = vi.fn(async () => ({
            items: [{ fileId: "1001", name: "ABC-123.mp4", pickCode: "pc-1001" }],
            hasMore: false,
            nextOffset: 1,
        }));
        deps[SERVICE.offline].match.resolvePlayAction = vi.fn(async () => ({
            ok: false,
            fallbackHref: "https://115vod.com/?pickcode=pc-1001",
        }));
        const prevGmOpen = globalThis.GM_openInTab;
        const gmOpenSpy = vi.fn();
        globalThis.GM_openInTab = gmOpenSpy;
        const winOpenSpy = vi.spyOn(window, "open").mockImplementation(() => null);
        const scope = new LifecycleScope("potplayer-play-fail-fallback-test");

        const result = await one115WebManifest.activate(deps, {
            scope,
            site: "one115",
            route: "other",
            executeCommand: vi.fn(async () => ({ ok: true })),
        });
        try {
            const playBtn = document.querySelector("[data-jhs-115-potplayer]");
            playBtn.click();
            await vi.waitFor(() => expect(deps[SERVICE.notifications].error).toHaveBeenCalledTimes(1));
            expect(gmOpenSpy).toHaveBeenCalledWith("https://115vod.com/?pickcode=pc-1001", { active: true, insert: true });
            expect(winOpenSpy).not.toHaveBeenCalled();
        } finally {
            globalThis.GM_openInTab = prevGmOpen;
            result?.dispose?.();
            scope.dispose();
        }
    });

    it("launches potplayer:///clipboard via anchor click without opening 115vod on success", async () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({});
        const { deps } = createDeps(bridge);
        deps[PORT.style] = new BrowserStyleAdapter(document);
        deps[SERVICE.offline].api.listDirectory = vi.fn(async () => ({
            items: [{ fileId: "1001", name: "ABC-123.mp4", pickCode: "pc-1001" }],
            hasMore: false,
            nextOffset: 1,
        }));
        deps[SERVICE.offline].match.resolvePlayAction = vi.fn(async () => ({
            ok: true,
            kind: "clipboard",
            launchHref: "potplayer:///clipboard",
            fallbackHref: "https://115vod.com/?pickcode=pc-1001",
        }));
        const prevGmOpen = globalThis.GM_openInTab;
        const gmOpenSpy = vi.fn();
        globalThis.GM_openInTab = gmOpenSpy;
        const winOpenSpy = vi.spyOn(window, "open").mockImplementation(() => null);
        const clickedHrefs = [];
        const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
            clickedHrefs.push(this.getAttribute("href"));
        });
        const scope = new LifecycleScope("potplayer-success-no-fallback-test");

        const result = await one115WebManifest.activate(deps, {
            scope,
            site: "one115",
            route: "other",
            executeCommand: vi.fn(async () => ({ ok: true })),
        });
        try {
            const playBtn = document.querySelector("[data-jhs-115-potplayer]");
            playBtn.click();
            await vi.waitFor(() => expect(clickedHrefs).toContain("potplayer:///clipboard"));
            expect(gmOpenSpy).not.toHaveBeenCalled();
            expect(winOpenSpy).not.toHaveBeenCalled();
            expect(deps[SERVICE.notifications].ok).toHaveBeenCalledWith("已复制 PotPlayer 播放命令");
        } finally {
            clickSpy.mockRestore();
            globalThis.GM_openInTab = prevGmOpen;
            result?.dispose?.();
            scope.dispose();
        }
    });

    it("cleans up pre-mounted root and avoids dialog.close(null) when openOwnedDialog returns null", async () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({ enable115WebContextMenu: true, enable115WebMenuRename: true });
        const { deps } = createDeps(bridge);
        deps[PORT.style] = new BrowserStyleAdapter(document);
        const fakeJquery = (el) => Object.assign([el], { jquery: "test", 0: el, remove: () => el.remove() });
        deps[SERVICE.domUi] = { openImageViewer: vi.fn(() => null), isMobileMode: () => false, jquery: fakeJquery };
        let capturedRoot = null;
        deps[SERVICE.dialog] = {
            open: vi.fn((opts) => {
                capturedRoot = opts.content?.[0] ?? opts.content;
                return null;
            }),
            close: vi.fn(),
            confirm: vi.fn(),
        };
        const scope = new LifecycleScope("open-returns-null-test");
        const result = await one115WebManifest.activate(deps, {
            scope,
            site: "one115",
            route: "other",
            executeCommand: vi.fn(async () => ({ ok: true })),
        });
        try {
            const menu = appendModernContextMenu();
            await Promise.resolve();
            menu.querySelector('[data-jhs-menu-id="rename"]').click();
            await Promise.resolve();
            expect(capturedRoot).not.toBeNull();
            expect(capturedRoot.isConnected).toBe(false);
            expect(deps[SERVICE.dialog].close).not.toHaveBeenCalled();
        } finally {
            result?.dispose?.();
            scope.dispose();
        }
    });
});
