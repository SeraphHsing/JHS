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
import { HOST_BUTTON_RESET_GUARD } from "../src/core/theme.js";
import { buildControlStatesCss } from "../src/core/control-states.js";
import { buildFeedbackCss } from "../src/core/feedback-styles.js";
import { buildUiPrimitivesCss } from "../src/core/ui-primitives-styles.js";
import { ONE115_FOLDER_PICKER_STYLES } from "../src/ui/detail/one115-folder-picker.js";
import {
    ONE115_WEB_POPOVER_STYLES,
    ONE115_WEB_POPOVER_STYLE_ID,
    createOne115QuickSettingsPopover,
} from "../src/features/one115-web/quick-settings-popover.js";
import {
    createMenuIconSlot,
    createOne115ContextMenuController,
} from "../src/features/one115-web/context-menu-controller.js";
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

    it("aligns control labels with the main subdialog and renders readonly translateTitle guidance for off, compact, standard, and full modes", () => {
        buildModernToolbarDom();
        const { storage, bridge } = createBridge(
            { oneOneFiveWebInfoMode: "off" },
            { projection: { translateTitle: false } },
        );
        const hostAdapter = createOne115HostAdapter(document, window);
        const popover = createOne115QuickSettingsPopover({
            hostAdapter,
            settingsBridge: bridge,
            doc: document,
            win: window,
        });
        popover.start();
        try {
            document.querySelector("[data-jhs-115-quick-trigger]").click();

            const panel = document.querySelector("[data-jhs-115-quick-popover]");
            const labelFor = (key) => {
                const control = panel.querySelector(`[data-setting-key="${key}"]`);
                return control?.closest(".jhs-115-popover__row, .jhs-115-popover__check")?.querySelector(".jhs-115-popover__label")?.textContent;
            };
            expect(labelFor("oneOneFiveWebInfoMode")).toBe("信息卡展示模式");
            expect(labelFor("oneOneFiveWebInfoTarget")).toBe("作用范围");
            expect(labelFor("oneOneFiveWebCoverWidth")).toBe("封面宽度");
            expect(labelFor("oneOneFiveWebStillsWidth")).toBe("剧照宽度");
            expect(labelFor("enable115WebActressAvatar")).toBe("演员文件夹圆形头像");
            expect(labelFor("enable115WebCoverHover")).toBe("悬浮封面大图预览");
            expect(labelFor("enable115WebContextMenu")).toBe("启用右键增强菜单");
            expect(labelFor("enable115WebMenuRename")).toBe("规范改名");
            expect(labelFor("enable115WebMenuActions")).toBe("预告与预览图");
            expect(labelFor("enable115WebMoveTouchFolder")).toBe("触碰目标文件夹更新时间");

            const translateRow = panel.querySelector("[data-jhs-translate-readonly-row]");
            expect(translateRow).toBeTruthy();
            expect(translateRow.querySelector("input, select")).toBeNull();
            expect(translateRow.querySelector(".jhs-115-popover__label").textContent).toBe("115 站内信息卡标题翻译（只读跟随主站「标题翻译」）");
            const translateHint = translateRow.querySelector("[data-jhs-translate-readonly-hint]");
            expect(translateRow.classList.contains("is-disabled")).toBe(true);
            expect(translateHint.textContent).toBe("需先将「信息卡展示模式」设为精简/标准/完整后生效，且需在主站开启「标题翻译」");

            const modeSelect = panel.querySelector('[data-setting-key="oneOneFiveWebInfoMode"]');
            for (const mode of ["compact", "standard", "full"]) {
                modeSelect.value = mode;
                modeSelect.dispatchEvent(new Event("change", { bubbles: true }));
                expect(translateRow.getAttribute("data-translate-state")).toBe("main-off");
                expect(translateHint.textContent).toBe("当前跟随主站「标题翻译」：未开启，前往主站开启后生效");
                expect(translateHint.textContent).not.toContain("不支持");
            }

            const nextRecord = structuredClone(storage.store.get(ONE115_WEB_SETTINGS_KEY));
            nextRecord.seq += 1;
            nextRecord.writerId = "main-origin";
            nextRecord.writable.oneOneFiveWebInfoMode = "off";
            nextRecord.projection.translateTitle = true;
            storage.emitRemote(ONE115_WEB_SETTINGS_KEY, nextRecord);

            expect(translateRow.classList.contains("is-disabled")).toBe(true);
            expect(translateRow.getAttribute("data-translate-state")).toBe("mode-off");
            expect(translateHint.textContent).toBe("需先将「信息卡展示模式」设为精简/标准/完整后生效，且需在主站开启「标题翻译」");
            expect(translateRow.querySelector("[data-jhs-translate-readonly-badge]").textContent).toBe("未生效");

            for (const mode of ["compact", "standard", "full"]) {
                modeSelect.value = mode;
                modeSelect.dispatchEvent(new Event("change", { bubbles: true }));
                expect(translateRow.classList.contains("is-disabled")).toBe(false);
                expect(translateRow.getAttribute("data-translate-state")).toBe("active");
                expect(translateHint.textContent).toBe("已启用（仅显示中文译文，悬停查看原文）");
                expect(translateRow.querySelector("[data-jhs-translate-readonly-badge]").textContent).toBe("已启用");
            }

            // Missing projection falls back safely without throwing.
            const origRead = bridge.read.bind(bridge);
            vi.spyOn(bridge, "read").mockImplementationOnce(() => ({
                ...origRead(),
                projection: undefined,
            }));
            popover.refresh();
            expect(translateRow.classList.contains("is-disabled")).toBe(true);
            expect(translateRow.getAttribute("data-translate-state")).toBe("main-off");
            expect(translateRow.querySelector("[data-jhs-translate-readonly-badge]").textContent).toBe("未开启");
        } finally {
            popover.destroy();
        }
    });

    it("keeps actionable error guidance visible on conflict, readonly-locked, stale-epoch, STALE_EPOCH, and thrown write errors", () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({ oneOneFiveWebInfoMode: "standard" });
        const onNotify = vi.fn();
        const logger = { warn: vi.fn() };
        const hostAdapter = createOne115HostAdapter(document, window);
        const popover = createOne115QuickSettingsPopover({
            hostAdapter,
            settingsBridge: bridge,
            onNotify,
            logger,
            doc: document,
            win: window,
        });
        popover.start();
        try {
            document.querySelector("[data-jhs-115-quick-trigger]").click();

            const panel = document.querySelector("[data-jhs-115-quick-popover]");
            const readonlyNoticeEl = panel.querySelector("[data-jhs-readonly-notice]");
            const statusEl = panel.querySelector('[role="status"]');
            const modeSelect = panel.querySelector('[data-setting-key="oneOneFiveWebInfoMode"]');

            const patchSpy = vi.spyOn(bridge, "patchWritable");
            patchSpy.mockReturnValueOnce({ ok: false, reason: "conflict" });
            modeSelect.value = "full";
            modeSelect.dispatchEvent(new Event("change", { bubbles: true }));
            expect(statusEl.hidden).toBe(false);
            expect(statusEl.textContent).toBe("设置保存冲突，已保留最新远端配置；如仍不同步，请刷新页面或前往主站保存");
            expect(onNotify).toHaveBeenLastCalledWith(statusEl.textContent, "warning");

            // When patchWritable reports readonly-locked while read() is still unlocked, statusEl surfaces the error.
            patchSpy.mockReturnValueOnce({ ok: false, reason: "readonly-locked" });
            modeSelect.value = "compact";
            modeSelect.dispatchEvent(new Event("change", { bubbles: true }));
            expect(readonlyNoticeEl.hidden).toBe(true);
            expect(statusEl.hidden).toBe(false);
            expect(statusEl.textContent).toBe("设置桥数据异常已只读保护，请前往主站检查并重新保存配置");

            // Refresh clears stale READONLY_LOCKED_NOTICE from statusEl once unlocked.
            popover.refresh();
            expect(statusEl.hidden).toBe(true);
            expect(statusEl.textContent).toBe("");

            patchSpy.mockReturnValueOnce({ ok: false, reason: "stale-epoch" });
            modeSelect.value = "full";
            modeSelect.dispatchEvent(new Event("change", { bubbles: true }));
            expect(statusEl.hidden).toBe(false);
            expect(statusEl.textContent).toContain("刷新页面或前往主站保存");
            expect(onNotify).toHaveBeenLastCalledWith(statusEl.textContent, "warning");

            patchSpy.mockImplementationOnce(() => {
                throw Object.assign(new Error("stale"), { code: "STALE_EPOCH" });
            });
            modeSelect.value = "full";
            modeSelect.dispatchEvent(new Event("change", { bubbles: true }));
            expect(statusEl.hidden).toBe(false);
            expect(statusEl.textContent).toContain("刷新页面或前往主站保存");

            patchSpy.mockImplementationOnce(() => {
                throw new Error("storage denied");
            });
            modeSelect.value = "full";
            modeSelect.dispatchEvent(new Event("change", { bubbles: true }));
            expect(statusEl.hidden).toBe(false);
            expect(statusEl.textContent).toBe("写入设置桥失败，请检查油猴管理器存储权限后重试");
            expect(logger.warn).toHaveBeenCalled();
        } finally {
            popover.destroy();
        }
    });

    it("shows only one readonly notice banner when locked and clears it cleanly after bridge recovery", () => {
        buildModernToolbarDom();
        const { storage, bridge } = createBridge({ oneOneFiveWebInfoMode: "standard" });
        const validRecord = structuredClone(storage.store.get(ONE115_WEB_SETTINGS_KEY));
        const onNotify = vi.fn();
        const hostAdapter = createOne115HostAdapter(document, window);
        const popover = createOne115QuickSettingsPopover({
            hostAdapter,
            settingsBridge: bridge,
            onNotify,
            doc: document,
            win: window,
        });
        popover.start();
        try {
            document.querySelector("[data-jhs-115-quick-trigger]").click();

            const panel = document.querySelector("[data-jhs-115-quick-popover]");
            const readonlyNoticeEl = panel.querySelector("[data-jhs-readonly-notice]");
            const statusEl = panel.querySelector('[role="status"]');
            const modeSelect = panel.querySelector('[data-setting-key="oneOneFiveWebInfoMode"]');

            // Race: read() sees unlocked snapshot, then patchWritable locks bridge and returns readonly-locked.
            vi.spyOn(bridge, "patchWritable").mockImplementationOnce(() => {
                storage.emitRemote(ONE115_WEB_SETTINGS_KEY, { version: 99, epoch: 1, seq: 9, writable: {}, projection: {} });
                return { ok: false, reason: "readonly-locked" };
            });
            modeSelect.value = "full";
            modeSelect.dispatchEvent(new Event("change", { bubbles: true }));

            expect(readonlyNoticeEl.hidden).toBe(false);
            expect(statusEl.hidden).toBe(true);
            expect(statusEl.textContent).toBe("");
            expect(onNotify).toHaveBeenLastCalledWith(readonlyNoticeEl.textContent, "error");

            // Bridge recovers to a valid record -> both banners are hidden with no stale notice.
            const recovered = structuredClone(validRecord);
            recovered.epoch = 2;
            recovered.seq = 0;
            storage.emitRemote(ONE115_WEB_SETTINGS_KEY, recovered);

            expect(readonlyNoticeEl.hidden).toBe(true);
            expect(statusEl.hidden).toBe(true);
            expect(statusEl.textContent).toBe("");
        } finally {
            popover.destroy();
        }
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
    function createDeps(bridge, overrides = {}) {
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
                    api: {
                        listDirectory: vi.fn(async () => ({ items: [], hasMore: false, nextOffset: 0, path: "/", breadcrumbs: [] })),
                        ensureFolderPath: vi.fn(async (_id, p) => ({ exists: true, folderId: "200", path: String(p || "/Actors") })),
                    },
                    match: { accountId: "acc-1", resolvePlayAction: vi.fn(async () => ({ ok: false })) },
                    scrape: { uploadCompanionCover: vi.fn(async () => ({ status: "skipped" })) },
                    actorFolders: { matchActors: vi.fn(async () => ({ matches: [] })) },
                    folderPins: { list: vi.fn(() => []) },
                    webSummary: { getMovie: vi.fn(() => null), getAvatar: vi.fn(() => null) },
                    webSettingsBridge: bridge,
                },
                [SERVICE.storage]: { getValue: vi.fn(() => null), setValue: vi.fn(), removeValue: vi.fn() },
                [SERVICE.http]: { request: vi.fn(async () => ({ data: null })) },
                [SERVICE.translation]: overrides.translation ?? {
                    translate: vi.fn(async () => ""),
                    peekCached: vi.fn(async () => null),
                },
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

    it("degrades gracefully when SERVICE.translation is omitted from manifest deps", () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({ oneOneFiveWebInfoMode: "compact" }, { projection: { translateTitle: true } });
        const { deps } = createDeps(bridge);
        delete deps[SERVICE.translation];
        const scope = new LifecycleScope("missing-translation-test");
        let result = null;
        try {
            result = one115WebManifest.activate(deps, {
                scope,
                site: "one115",
                route: "other",
                executeCommand: vi.fn(async () => ({ ok: true })),
            });
            expect(result).toBeTruthy();
        } finally {
            result?.dispose?.();
            scope.dispose();
        }
    });

    it("reports deduplicated cooldown and skip-only rate-limit notices from manifest meta loader", async () => {
        buildModernToolbarDom();
        const listWrap = document.querySelector(".file-list-wrap");
        const extraRow = document.createElement("div");
        extraRow.className = "file-list-item";
        extraRow.setAttribute("data-file-id", "1003");
        extraRow.setAttribute("data-index", "2");
        extraRow.innerHTML = `
            <div class="group relative file-list-item">
                <div data-netdisk-list-row="true">
                    <div class="checkbox-area sel-label"><input type="checkbox" /></div>
                    <div class="flex-shrink-0 w-10"><img class="w-8 h-8 object-contain" src="/icons/types/mp4.svg" /></div>
                    <div data-netdisk-name-line="true"><div class="file-name-responsive" title="XYZ-789.mp4"><span>XYZ-789.mp4</span></div></div>
                </div>
            </div>
        `;
        listWrap.append(extraRow);

        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-30T10:00:00Z"));
        const { bridge } = createBridge({ oneOneFiveWebInfoMode: "compact" });
        const { deps } = createDeps(bridge);
        let javbusRateLimitCalls = 0;
        deps[REGISTRY.integration] = {
            getAdapter: vi.fn((id) => {
                if (id === "javbus") {
                    return {
                        getDetail: vi.fn(async ({ carNum }) => {
                            if (carNum === "FC2-PPV-123456") return null;
                            javbusRateLimitCalls += 1;
                            throw Object.assign(new Error("limited"), {
                                code: "RATE_LIMITED",
                                details: { domain: "javbus.com", remainingSeconds: 15 },
                            });
                        }),
                    };
                }
                if (id === "javdb") {
                    return {
                        resolveMovie: vi.fn(async () => {
                            throw Object.assign(new Error("skip-only"), {
                                code: "RATE_LIMITED",
                                details: { domain: "javdb.com", remainingSeconds: 0 },
                            });
                        }),
                        getDetail: vi.fn(async () => null),
                    };
                }
                return null;
            }),
        };
        const scope = new LifecycleScope("rate-limit-manifest-test");
        let result = null;
        try {
            result = one115WebManifest.activate(deps, {
                scope,
                site: "one115",
                route: "other",
                executeCommand: vi.fn(async () => ({ ok: true })),
            });

            await Promise.resolve();
            await vi.advanceTimersByTimeAsync(2_000);

            const errors = deps[SERVICE.notifications].error.mock.calls.map(([msg]) => msg);
            expect(javbusRateLimitCalls).toBe(2);
            const cooldownMsg = errors.find((msg) => msg.includes("javbus.com"));
            expect(cooldownMsg).toBeDefined();
            expect(cooldownMsg).toContain("已自动暂停并冷却约 15 秒");
            expect(cooldownMsg).not.toContain("已跳过当前条目");
            expect(errors.filter((msg) => msg.includes("javbus.com"))).toHaveLength(1);

            const skipMsg = errors.find((msg) => msg.includes("javdb.com"));
            expect(skipMsg).toBeDefined();
            expect(skipMsg).toContain("已跳过当前条目的该源请求");
            expect(skipMsg).not.toContain("冷却约");
            expect(skipMsg).not.toContain("0 秒");
            expect(errors.filter((msg) => msg.includes("javdb.com"))).toHaveLength(1);
        } finally {
            result?.dispose?.();
            scope.dispose();
        }
    });

    it("refetches settings on focus/pageshow/visibilitychange with 300ms throttle, skips unchanged state, and cleans up on dispose", async () => {
        buildModernToolbarDom();
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-30T10:00:00Z"));
        const { storage, bridge } = createBridge({ oneOneFiveWebInfoMode: "off" }, { epoch: 1, seq: 1 });
        const { deps } = createDeps(bridge);
        deps[REGISTRY.integration] = {
            getAdapter: vi.fn((id) => (id === "javbus"
                ? { getDetail: vi.fn(async ({ carNum }) => ({ code: carNum, title: `标题 ${carNum}` })) }
                : null)),
        };
        const readSpy = vi.spyOn(bridge, "read");
        const scope = new LifecycleScope("settings-refetch-test");
        let result = null;
        try {
            result = one115WebManifest.activate(deps, {
                scope,
                site: "one115",
                route: "other",
                executeCommand: vi.fn(async () => ({ ok: true })),
            });
            readSpy.mockClear();

            // visibilitychange while hidden must not trigger any settings read.
            Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
            document.dispatchEvent(new Event("visibilitychange"));
            expect(readSpy).toHaveBeenCalledTimes(0);

            // First focus triggers an immediate read; unchanged state must not mount info cards or refresh controllers.
            window.dispatchEvent(new Event("focus"));
            expect(readSpy).toHaveBeenCalledTimes(1);
            expect(document.querySelectorAll(".jhs-115-info-card")).toHaveLength(0);

            // Burst within 300ms is throttled to a single trailing timer.
            window.dispatchEvent(new Event("pageshow"));
            Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
            document.dispatchEvent(new Event("visibilitychange"));
            expect(readSpy).toHaveBeenCalledTimes(1);

            // Mutate underlying GM storage directly without triggering subscribe event.
            const current = storage.getValue(ONE115_WEB_SETTINGS_KEY);
            storage.setValue(ONE115_WEB_SETTINGS_KEY, {
                ...current,
                seq: 2,
                writable: { ...current.writable, oneOneFiveWebInfoMode: "compact" },
            });
            await vi.advanceTimersByTimeAsync(1_000);
            const firstCard = document.querySelector(".jhs-115-info-card");
            expect(firstCard).not.toBeNull();

            // Unchanged state after cooldown triggers exactly one read and skips redundant applySettings/refresh.
            const countAfterChange = readSpy.mock.calls.length;
            window.dispatchEvent(new Event("focus"));
            expect(readSpy).toHaveBeenCalledTimes(countAfterChange + 1);
            expect(document.querySelector(".jhs-115-info-card")).toBe(firstCard);

            // Dispose clears listeners and any pending timer.
            const countBeforeDispose = readSpy.mock.calls.length;
            result.dispose();
            scope.dispose();
            result = null;
            window.dispatchEvent(new Event("focus"));
            document.dispatchEvent(new Event("visibilitychange"));
            await vi.advanceTimersByTimeAsync(500);
            expect(readSpy).toHaveBeenCalledTimes(countBeforeDispose);
        } finally {
            result?.dispose?.();
            scope.dispose();
        }
    });

    it("pairs custom win.setTimeout with win.clearTimeout on dispose so throttled timer does not leak", () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({ oneOneFiveWebInfoMode: "off" }, { epoch: 1, seq: 1 });
        const { deps } = createDeps(bridge);
        const listeners = new Map();
        const activeTimers = new Map();
        let nextTimerId = 9000;
        let winClearCalls = 0;
        const customWin = {
            innerWidth: 1280,
            innerHeight: 800,
            location: window.location,
            history: window.history,
            navigator: window.navigator,
            document,
            setTimeout: vi.fn((fn) => {
                const id = ++nextTimerId;
                activeTimers.set(id, fn);
                return id;
            }),
            clearTimeout: vi.fn((id) => {
                winClearCalls += 1;
                activeTimers.delete(id);
            }),
            addEventListener: vi.fn((type, fn) => {
                const list = listeners.get(type) ?? [];
                list.push(fn);
                listeners.set(type, list);
            }),
            removeEventListener: vi.fn((type, fn) => {
                const list = listeners.get(type) ?? [];
                listeners.set(type, list.filter((item) => item !== fn));
            }),
            dispatch(type) {
                for (const fn of [...(listeners.get(type) ?? [])]) fn(new Event(type));
            },
        };
        deps[PORT.host] = createOne115HostAdapter(document, customWin);
        const scope = new LifecycleScope("paired-timer-test");
        let result = null;
        try {
            result = one115WebManifest.activate(deps, {
                scope,
                site: "one115",
                route: "other",
                executeCommand: vi.fn(async () => ({ ok: true })),
            });
            customWin.dispatch("focus");
            customWin.dispatch("focus");
            expect(activeTimers.size).toBe(1);
            result.dispose();
            scope.dispose();
            result = null;
            expect(winClearCalls).toBe(1);
            expect(activeTimers.size).toBe(0);
        } finally {
            result?.dispose?.();
            scope.dispose();
        }
    });

    it("handles null and throwing settingsBridge.read across activate, focus refetch, and subscribe without crashing", () => {
        buildModernToolbarDom();
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-30T10:00:00Z"));
        const { bridge } = createBridge({ oneOneFiveWebInfoMode: "off" }, { epoch: 1, seq: 1 });
        let subscriber = null;
        let mode = "throw";
        const readFn = vi.fn(() => {
            if (mode === "throw") throw new Error("storage denied");
            if (mode === "null") return null;
            return bridge.read();
        });
        const flakyBridge = {
            read: readFn,
            getMergedSnapshot: () => ({ oneOneFiveWebInfoMode: "off" }),
            subscribe: vi.fn((cb, scopeRef) => {
                subscriber = cb;
                scopeRef?.addCleanup?.(() => { subscriber = null; });
                return () => { subscriber = null; };
            }),
        };
        const { deps } = createDeps(flakyBridge);
        const scope = new LifecycleScope("flaky-bridge-test");
        let result = null;
        try {
            expect(() => {
                result = one115WebManifest.activate(deps, {
                    scope,
                    site: "one115",
                    route: "other",
                    executeCommand: vi.fn(async () => ({ ok: true })),
                });
            }).not.toThrow();
            expect(deps[SERVICE.clog].debug).toHaveBeenCalled();

            // Focus refetch while read() throws must not throw out of event handler.
            expect(() => {
                window.dispatchEvent(new Event("focus"));
            }).not.toThrow();

            // subscribe callback while read() throws must not throw.
            expect(() => {
                subscriber?.();
            }).not.toThrow();

            // read() returning null falls back safely to getMergedSnapshot.
            mode = "null";
            vi.advanceTimersByTime(400);
            expect(() => {
                window.dispatchEvent(new Event("focus"));
            }).not.toThrow();
        } finally {
            result?.dispose?.();
            scope.dispose();
        }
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

    it("smartActor 冷启动取号失败拒开弹窗，且透传 4 投影键与 openInTab / 缺 ensureFolderPath 安全降级", async () => {
        buildModernToolbarDom();
        const gmOpen = vi.fn();
        const origOpenInTab = window.GM_openInTab;
        window.GM_openInTab = gmOpen;
        try {
            const { bridge } = createBridge(
                { enable115WebContextMenu: true, enable115WebMenuSmartActor: true },
                {
                    projection: {
                        enable115ActorFolderMatch: false,
                        oneOneFiveOfflineFolderId: "888",
                        oneOneFiveActorFolderRoot: "/Actors",
                        oneOneFiveActorAliases: "A=B",
                    },
                },
            );

            // 1. 冷启动取号为空 -> 明确报错且不开弹窗
            const { deps: emptyDeps } = createDeps(bridge);
            emptyDeps[SERVICE.offline].match.accountId = "";
            emptyDeps[SERVICE.offline].api.getAccountIdentity = vi.fn(async () => ({ accountId: "" }));
            const scope1 = new LifecycleScope("smart-actor-empty-acct");
            const r1 = await one115WebManifest.activate(emptyDeps, { scope: scope1, site: "one115", route: "other", executeCommand: vi.fn() });
            const menu1 = appendModernContextMenu();
            await Promise.resolve();
            menu1.querySelector('[data-jhs-menu-id="smartActor"]').click();
            await vi.waitFor(() => expect(emptyDeps[SERVICE.notifications].error).toHaveBeenCalledWith(expect.stringContaining("未能确认 115 账号")));
            expect(emptyDeps[SERVICE.dialog].open).not.toHaveBeenCalled();
            r1?.dispose?.();
            scope1.dispose();

            // 2. 冷启动取号成功 + 缺 ensureFolderPath 安全降级不阻塞打开 + 横幅按钮调用 GM_openInTab
            document.body.innerHTML = "";
            buildModernToolbarDom();
            const { deps } = createDeps(bridge);
            deps[SERVICE.offline].match.accountId = "";
            deps[SERVICE.offline].api = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "live-9" })),
                listDirectory: vi.fn(async () => ({ items: [], hasMore: false, nextOffset: 0, path: "/", breadcrumbs: [] })),
            };
            let openedRoot = null;
            deps[SERVICE.domUi].jquery = (el) => ({ jquery: "test", 0: el, closest: () => null });
            deps[SERVICE.dialog].open = vi.fn((opts) => {
                openedRoot = opts.content?.[0] ?? opts.content;
                opts.success?.(openedRoot, 1);
                return 1;
            });
            const scope2 = new LifecycleScope("smart-actor-proj-test");
            const r2 = await one115WebManifest.activate(deps, { scope: scope2, site: "one115", route: "other", executeCommand: vi.fn() });
            const menu2 = appendModernContextMenu();
            await Promise.resolve();
            menu2.querySelector('[data-jhs-menu-id="smartActor"]').click();
            await vi.waitFor(() => expect(openedRoot).not.toBeNull());
            expect(deps[SERVICE.offline].api.getAccountIdentity).toHaveBeenCalled();
            const banners = openedRoot.querySelector(".jhs-115-sarch__banners")?.textContent || "";
            expect(banners).toContain("未开启");
            expect(banners).toContain("未能核验");
            openedRoot.querySelector("[data-jhs-archive-open-settings]")?.click();
            expect(gmOpen).toHaveBeenCalledWith("https://javdb.com/", expect.objectContaining({ active: true }));
            r2?.dispose?.();
            scope2.dispose();

            // 3. 含演员条目 + ensureFolderPath 可用 -> 完整锁定 4 个真实投影键映射
            document.body.innerHTML = "";
            buildModernToolbarDom();
            const { deps: fullDeps } = createDeps(bridge);
            fullDeps[SERVICE.offline].match.accountId = "acct-full";
            fullDeps[SERVICE.offline].webSummary.getMovie = vi.fn(() => ({
                code: "ABC-123",
                title: "Sample Movie",
                actors: ["Actor A"],
            }));
            const ensureSpy = vi.fn(async (_id, p) => ({ exists: true, folderId: "200", path: String(p) }));
            const listSpy = vi.fn(async (_id, fid) => ({
                items: [],
                hasMore: false,
                nextOffset: 0,
                path: String(fid) === "888" ? "/CloudDownload" : "/Actors",
                breadcrumbs: [{ folderId: String(fid), name: String(fid) === "888" ? "CloudDownload" : "Actors" }],
            }));
            const matchSpy = vi.fn(async () => ({ status: "empty", candidates: [] }));
            fullDeps[SERVICE.offline].api = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "acct-full" })),
                ensureFolderPath: ensureSpy,
                listDirectory: listSpy,
            };
            fullDeps[SERVICE.offline].actorFolders = { matchActors: matchSpy };
            let openedRootFull = null;
            fullDeps[SERVICE.domUi].jquery = (el) => ({ jquery: "test", 0: el, closest: () => null });
            fullDeps[SERVICE.dialog].open = vi.fn((opts) => {
                openedRootFull = opts.content?.[0] ?? opts.content;
                opts.success?.(openedRootFull, 2);
                return 2;
            });
            const scope3 = new LifecycleScope("smart-actor-4-keys-test");
            const r3 = await one115WebManifest.activate(fullDeps, { scope: scope3, site: "one115", route: "other", executeCommand: vi.fn() });
            const menu3 = appendModernContextMenu();
            await Promise.resolve();
            menu3.querySelector('[data-jhs-menu-id="smartActor"]').click();
            await vi.waitFor(() => expect(openedRootFull).not.toBeNull());
            expect(ensureSpy).toHaveBeenCalledWith("one115", "/Actors", expect.objectContaining({ create: false, expectedAccountId: "acct-full" }));
            expect(listSpy).toHaveBeenCalledWith("one115", "888", expect.objectContaining({ offset: 0, limit: 1 }));
            expect(matchSpy).toHaveBeenCalledWith(["Actor A"], expect.objectContaining({
                accountId: "acct-full",
                rootPath: "/Actors",
                aliasesText: "A=B",
                defaultDownloadFolderId: "888",
            }));
            expect(openedRootFull.querySelector(".jhs-115-sarch__banners")?.textContent || "").toContain("未开启");
            r3?.dispose?.();
            scope3.dispose();

            // 4. enable115ActorFolderMatch: true 正例 -> 不显示“未开启”横幅且无前往设置按钮
            document.body.innerHTML = "";
            buildModernToolbarDom();
            const { bridge: enabledBridge } = createBridge(
                { enable115WebContextMenu: true, enable115WebMenuSmartActor: true },
                {
                    projection: {
                        enable115ActorFolderMatch: true,
                        oneOneFiveOfflineFolderId: "888",
                        oneOneFiveActorFolderRoot: "/Actors",
                        oneOneFiveActorAliases: "A=B",
                    },
                },
            );
            const { deps: enabledDeps } = createDeps(enabledBridge);
            enabledDeps[SERVICE.offline].match.accountId = "acct-enabled";
            enabledDeps[SERVICE.offline].webSummary.getMovie = vi.fn(() => ({
                code: "ABC-123",
                title: "Sample Movie",
                actors: ["Actor A"],
            }));
            const enabledMatchSpy = vi.fn(async () => ({ status: "empty", candidates: [] }));
            enabledDeps[SERVICE.offline].api = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "acct-enabled" })),
                ensureFolderPath: vi.fn(async (_id, p) => ({ exists: true, folderId: "200", path: String(p) })),
                listDirectory: vi.fn(async (_id, fid) => ({
                    items: [],
                    hasMore: false,
                    nextOffset: 0,
                    path: String(fid) === "888" ? "/CloudDownload" : "/Actors",
                    breadcrumbs: [{ folderId: String(fid), name: String(fid) === "888" ? "CloudDownload" : "Actors" }],
                })),
            };
            enabledDeps[SERVICE.offline].actorFolders = { matchActors: enabledMatchSpy };
            let openedRootEnabled = null;
            enabledDeps[SERVICE.domUi].jquery = (el) => ({ jquery: "test", 0: el, closest: () => null });
            enabledDeps[SERVICE.dialog].open = vi.fn((opts) => {
                openedRootEnabled = opts.content?.[0] ?? opts.content;
                opts.success?.(openedRootEnabled, 3);
                return 3;
            });
            const scope4 = new LifecycleScope("smart-actor-match-enabled-test");
            const r4 = await one115WebManifest.activate(enabledDeps, { scope: scope4, site: "one115", route: "other", executeCommand: vi.fn() });
            const menu4 = appendModernContextMenu();
            await Promise.resolve();
            menu4.querySelector('[data-jhs-menu-id="smartActor"]').click();
            await vi.waitFor(() => expect(openedRootEnabled).not.toBeNull());
            expect(enabledMatchSpy).toHaveBeenCalledWith(["Actor A"], expect.objectContaining({
                accountId: "acct-enabled",
                rootPath: "/Actors",
                aliasesText: "A=B",
                defaultDownloadFolderId: "888",
            }));
            expect(openedRootEnabled.querySelector(".jhs-115-sarch__banners")?.textContent || "").not.toContain("未开启");
            expect(openedRootEnabled.querySelector("[data-jhs-archive-open-settings]")).toBeNull();
            r4?.dispose?.();
            scope4.dispose();
        } finally {
            if (origOpenInTab === undefined) delete window.GM_openInTab;
            else window.GM_openInTab = origOpenInTab;
        }
    });

    it("organize 冷启动取号失败拒开弹窗，取号成功时透传 accountId 打开弹窗", async () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({
            enable115WebContextMenu: true,
            enable115WebMenuOrganize: true,
            enable115WebMenuSmartActor: true,
        });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["code", "original", "strip", "actor", "custom"],
            enable115OrgKeepCode: true,
        });

        // 1. match.accountId 与 getAccountIdentity 均为空 -> 报错且拒开弹窗
        const { deps: emptyDeps } = createDeps(bridge);
        emptyDeps[SERVICE.offline].match.accountId = "";
        emptyDeps[SERVICE.offline].api.getAccountIdentity = vi.fn(async () => ({ accountId: "" }));
        const scope1 = new LifecycleScope("organize-empty-acct");
        const r1 = await one115WebManifest.activate(emptyDeps, { scope: scope1, site: "one115", route: "other", executeCommand: vi.fn() });
        const menu1 = appendModernContextMenu();
        await Promise.resolve();
        menu1.querySelector('[data-jhs-menu-id="organize"]').click();
        await vi.waitFor(() => expect(emptyDeps[SERVICE.notifications].error).toHaveBeenCalledWith(expect.stringContaining("未能确认 115 账号")));
        expect(emptyDeps[SERVICE.dialog].open).not.toHaveBeenCalled();
        r1?.dispose?.();
        scope1.dispose();

        // 2. match.accountId 为纯空格且 getAccountIdentity 返回空 -> organize 与 smartActor 均报错且拒开弹窗
        document.body.innerHTML = "";
        buildModernToolbarDom();
        const { deps: blankDeps } = createDeps(bridge);
        blankDeps[SERVICE.offline].match.accountId = "   ";
        blankDeps[SERVICE.offline].api.getAccountIdentity = vi.fn(async () => ({ accountId: "" }));
        const scopeBlank = new LifecycleScope("organize-blank-acct");
        const rBlank = await one115WebManifest.activate(blankDeps, { scope: scopeBlank, site: "one115", route: "other", executeCommand: vi.fn() });
        const menuBlank = appendModernContextMenu();
        await Promise.resolve();
        menuBlank.querySelector('[data-jhs-menu-id="organize"]').click();
        await vi.waitFor(() => expect(blankDeps[SERVICE.notifications].error).toHaveBeenCalledTimes(1));
        expect(blankDeps[SERVICE.notifications].error).toHaveBeenCalledWith(expect.stringContaining("未能确认 115 账号"));
        expect(blankDeps[SERVICE.offline].api.getAccountIdentity).toHaveBeenCalledTimes(1);
        expect(blankDeps[SERVICE.dialog].open).not.toHaveBeenCalled();
        menuBlank.querySelector('[data-jhs-menu-id="smartActor"]').click();
        await vi.waitFor(() => expect(blankDeps[SERVICE.notifications].error).toHaveBeenCalledTimes(2));
        expect(blankDeps[SERVICE.offline].api.getAccountIdentity).toHaveBeenCalledTimes(2);
        expect(blankDeps[SERVICE.dialog].open).not.toHaveBeenCalled();
        rBlank?.dispose?.();
        scopeBlank.dispose();

        // 3. match.accountId 为空但 getAccountIdentity 返回有效账号 -> 正常打开并透传 accountId
        document.body.innerHTML = "";
        buildModernToolbarDom();
        const { deps } = createDeps(bridge);
        deps[SERVICE.offline].match.accountId = "";
        const createFolderSpy = vi.fn(async () => ({ folderId: "300" }));
        deps[SERVICE.offline].api = {
            getAccountIdentity: vi.fn(async () => ({ accountId: "live-org-9" })),
            listDirectory: vi.fn(async () => ({ items: [], hasMore: false, nextOffset: 0, path: "/", breadcrumbs: [] })),
            createFolder: createFolderSpy,
            moveItems: vi.fn(async () => ({ success: true })),
        };
        let openedRoot = null;
        deps[SERVICE.domUi].jquery = (el) => ({ jquery: "test", 0: el, closest: () => null });
        deps[SERVICE.dialog].open = vi.fn((opts) => {
            openedRoot = opts.content?.[0] ?? opts.content;
            opts.success?.(openedRoot, 1);
            return 1;
        });
        const scope2 = new LifecycleScope("organize-live-acct");
        const r2 = await one115WebManifest.activate(deps, { scope: scope2, site: "one115", route: "other", executeCommand: vi.fn() });
        const menu2 = appendModernContextMenu();
        await Promise.resolve();
        menu2.querySelector('[data-jhs-menu-id="organize"]').click();
        await vi.waitFor(() => expect(openedRoot).not.toBeNull());
        expect(deps[SERVICE.offline].api.getAccountIdentity).toHaveBeenCalled();
        openedRoot.querySelector('[data-jhs-org-run="true"]')?.click();
        await vi.waitFor(() => expect(createFolderSpy).toHaveBeenCalled());
        expect(createFolderSpy).toHaveBeenCalledWith(
            "one115",
            "ABC-123",
            expect.anything(),
            expect.objectContaining({ expectedAccountId: "live-org-9" }),
        );
        r2?.dispose?.();
        scope2.dispose();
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
        try {
            const codeBadge = await vi.waitFor(() => {
                const el = document.querySelector(".jhs-115-info-card__code");
                expect(el).not.toBeNull();
                return el;
            });
            codeBadge.click();
            await Promise.resolve();
            await Promise.resolve();
            expect(gmSetClipboard).toHaveBeenCalledWith("ABC-123");
        } finally {
            result?.dispose?.();
            scope.dispose();
        }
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
        try {
            await vi.waitFor(() => expect(document.querySelector(".jhs-115-info-card")).not.toBeNull());
            // Open quick popover and drag cover width slider (before 200ms GM write)
            document.querySelector("[data-jhs-115-quick-trigger]").click();
            const slider = document.querySelector('[data-setting-key="oneOneFiveWebCoverWidth"]');
            slider.value = "280";
            slider.dispatchEvent(new Event("input", { bubbles: true }));
            await vi.waitFor(() => {
                const card = document.querySelector(".jhs-115-info-card");
                expect(card?.style.getPropertyValue("--one115-cover-width")).toBe("280px");
            });

            // Late accountId login after activation -> PotPlayer click must resolve latest accountId
            deps[SERVICE.offline].match.accountId = "late-acc-99";
            const playBtn = document.querySelector("[data-jhs-115-potplayer]");
            playBtn.click();
            await vi.waitFor(() => expect(deps[SERVICE.offline].match.resolvePlayAction).toHaveBeenCalledTimes(1));
            expect(deps[SERVICE.offline].match.resolvePlayAction.mock.calls[0][0].accountId).toBe("late-acc-99");
        } finally {
            result?.dispose?.();
            scope.dispose();
        }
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

function splitTopLevel(input, separator) {
    const parts = [];
    let current = "";
    let depth = 0;
    let quote = null;
    for (let i = 0; i < input.length; i += 1) {
        const ch = input[i];
        if (quote) {
            current += ch;
            if (ch === "\\" && i + 1 < input.length) {
                current += input[i + 1];
                i += 1;
            } else if (ch === quote) {
                quote = null;
            }
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            current += ch;
            continue;
        }
        if (ch === "(" || ch === "[") depth += 1;
        else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
        if (ch === separator && depth === 0) {
            parts.push(current.trim());
            current = "";
            continue;
        }
        current += ch;
    }
    if (current.trim()) parts.push(current.trim());
    return parts;
}

function parseCssRules(css) {
    const cleaned = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [];
    const walk = (text) => {
        let i = 0;
        while (i < text.length) {
            const openIdx = text.indexOf("{", i);
            if (openIdx === -1) break;
            const prelude = text.slice(i, openIdx).trim();
            let depth = 1;
            let cursor = openIdx + 1;
            while (cursor < text.length && depth > 0) {
                if (text[cursor] === "{") depth += 1;
                else if (text[cursor] === "}") depth -= 1;
                cursor += 1;
            }
            const body = text.slice(openIdx + 1, cursor - 1).trim();
            i = cursor;
            if (!prelude) continue;
            if (prelude.startsWith("@media") || prelude.startsWith("@supports")) {
                walk(body);
                continue;
            }
            if (prelude.startsWith("@")) continue;
            const declarations = splitTopLevel(body, ";").filter(Boolean);
            for (const selector of splitTopLevel(prelude, ",")) {
                if (selector) rules.push({ selector, declarations });
            }
        }
    };
    walk(cleaned);
    return rules;
}

const RESET_SENSITIVE_PROP = /^(?:border(?:-[\w-]+)?|background(?:-[\w-]+)?|padding(?:-[\w-]+)?|cursor)$/i;

function hasNonImportantResetDeclaration(declarations) {
    if (declarations.length === 0) return false;
    const allImportant = declarations.every((decl) => /!important\s*$/i.test(decl));
    if (allImportant) return false;
    return declarations.some((decl) => {
        const colonIdx = decl.indexOf(":");
        if (colonIdx === -1) return false;
        const prop = decl.slice(0, colonIdx).trim();
        const value = decl.slice(colonIdx + 1).trim();
        return RESET_SENSITIVE_PROP.test(prop) && !/!important\s*$/i.test(value);
    });
}

function stripDynamicPseudoClasses(selector) {
    return selector
        .replace(/:(?:hover|focus-visible|active)(?![\w-])/g, "")
        .replace(/\s{2,}/g, " ")
        .trim();
}

function hasDuplicateContainerClass(selector) {
    const containers = [
        ".jhs-toast",
        ".jhs-image-viewer",
        ".console-logger-container",
        ".jhs-115-folder-picker",
    ];
    return containers.some((cls) => {
        const escaped = cls.replace(/\./g, "\\.");
        const matches = selector.match(new RegExp(`${escaped}(?![\\w-])`, "g"));
        return (matches?.length ?? 0) > 1;
    });
}

function buildResetProbeFixtures(doc) {
    const root = doc.createElement("div");
    const buttonProbes = [];
    const nonButtonProbes = [];

    const addNestedButton = (containerClass, buttonClass, key) => {
        const container = doc.createElement("div");
        container.className = containerClass;
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = buttonClass;
        container.append(btn);
        root.append(container);
        buttonProbes.push({ el: btn, key });
    };

    const addStandaloneButton = (buttonClass, key) => {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = buttonClass;
        root.append(btn);
        buttonProbes.push({ el: btn, key });
    };

    const scopeAContainers = [
        "jhs-115-carnum-prompt",
        "jhs-115-rename-compare",
        "jhs-115-sarch",
        "jhs-115-torg",
        "jhs-115-trailer-dialog",
        "jhs-115-move-retry",
        "jhs-115-folder-picker",
        "jhs-subtitles",
        "jhs-image-viewer",
        "console-logger-container",
    ];
    for (const container of scopeAContainers) {
        addNestedButton(container, "jhs-btn", ".jhs-btn");
        addNestedButton(container, "jhs-btn jhs-btn--primary", ".jhs-btn");
        addNestedButton(container, "jhs-btn jhs-btn--secondary", ".jhs-btn");
        addNestedButton(container, "jhs-btn jhs-btn--ghost", ".jhs-btn");
        addNestedButton(container, "jhs-btn jhs-btn--sm", ".jhs-btn");
    }

    addNestedButton("jhs-toast", "toast-close", ".toast-close");
    addNestedButton("jhs-image-viewer", "jhs-btn jhs-image-viewer-close", ".jhs-image-viewer-close");
    addNestedButton("jhs-image-viewer", "jhs-btn jhs-image-viewer-nav", ".jhs-image-viewer-nav");
    addNestedButton("console-logger-container", "jhs-btn console-logger-toggle", ".console-logger-toggle");
    addNestedButton("console-logger-container", "jhs-btn console-logger-filter", ".console-logger-filter");
    addNestedButton("jhs-115-folder-picker", "jhs-115-fp__crumb", ".jhs-115-fp__crumb");
    addNestedButton("jhs-115-folder-picker", "jhs-115-fp__pin-jump", ".jhs-115-fp__pin-jump");
    addNestedButton("jhs-115-folder-picker", "jhs-115-fp__pin-remove", ".jhs-115-fp__pin-remove");
    addNestedButton("jhs-115-folder-picker", "jhs-115-fp__row-enter", ".jhs-115-fp__row-enter");
    addStandaloneButton("jhs-115-info-card__code", ".jhs-115-info-card__code");
    addStandaloneButton("jhs-115-potplayer-btn", ".jhs-115-potplayer-btn");
    addStandaloneButton("jhs-115-menu-item", "button.jhs-115-menu-item");
    addStandaloneButton("jhs-115-topbar-btn", ".jhs-115-topbar-btn");
    addNestedButton("jhs-owned-popover", "jhs-115-popover__link-btn", ".jhs-115-popover__link-btn");

    const variantMutators = [
        (el) => { el.disabled = true; },
        (el) => { el.setAttribute("aria-disabled", "true"); },
        (el) => { el.classList.add("active"); },
        (el) => { el.setAttribute("aria-pressed", "true"); },
        (el) => { el.setAttribute("aria-current", "page"); },
        (el) => { el.setAttribute("data-copied", "true"); },
        (el) => { el.setAttribute("aria-busy", "true"); },
        (el) => { el.disabled = true; el.setAttribute("aria-busy", "true"); },
        (el) => { el.disabled = true; el.setAttribute("aria-pressed", "true"); },
        (el) => { el.setAttribute("data-jhs-potplayer-host", "inner"); },
        (el) => { el.setAttribute("data-jhs-potplayer-host", "outer"); },
    ];
    const expandedButtonProbes = [];
    for (const probe of buttonProbes) {
        expandedButtonProbes.push(probe);
        const parent = probe.el.parentElement;
        for (const mutate of variantMutators) {
            if (parent && parent !== root) {
                const parentClone = parent.cloneNode(false);
                const btnClone = probe.el.cloneNode(false);
                mutate(btnClone);
                parentClone.append(btnClone);
                root.append(parentClone);
                expandedButtonProbes.push({ el: btnClone, key: probe.key });
            } else {
                const btnClone = probe.el.cloneNode(false);
                mutate(btnClone);
                root.append(btnClone);
                expandedButtonProbes.push({ el: btnClone, key: probe.key });
            }
        }
    }

    for (const cls of [
        "toastify jhs-toast",
        "jhs-feedback",
        "jhs-115-info-card",
        "jhs-115-menu-group",
        "jhs-115-popover",
        "jhs-115-popover__notice",
        "jhs-115-fp__row",
        "jhs-115-menu-item jhs-115-menu-item--header",
    ]) {
        const div = doc.createElement("div");
        div.className = cls;
        root.append(div);
        nonButtonProbes.push(div);
    }

    return { buttonProbes: expandedButtonProbes, nonButtonProbes };
}

function validateHostResetGuards(styleEntries, doc) {
    const { buttonProbes, nonButtonProbes } = buildResetProbeFixtures(doc);
    const violations = [];
    const hitSelectors = [];
    const unmatchedGuardedSelectors = [];
    /** @type {Map<string, number>} */
    const hitCounts = new Map();

    for (const { name, css } of styleEntries) {
        if (css.includes("data-jhs-host")) {
            violations.push(`${name}: must not depend on data-jhs-host`);
        }
        for (const rule of parseCssRules(css)) {
            if (hasDuplicateContainerClass(rule.selector)) {
                violations.push(`${name}: duplicate container class in selector "${rule.selector}"`);
            }
            if (!hasNonImportantResetDeclaration(rule.declarations)) continue;
            const matchable = stripDynamicPseudoClasses(rule.selector);
            if (!matchable) continue;
            const matchedKeys = new Set();
            for (const probe of buttonProbes) {
                try {
                    if (probe.el.matches(matchable)) {
                        matchedKeys.add(probe.key);
                    }
                } catch {
                    // Ignore pseudo-elements or selectors jsdom cannot match directly.
                }
            }
            if (matchedKeys.size === 0) {
                if (rule.selector.includes(HOST_BUTTON_RESET_GUARD)) {
                    unmatchedGuardedSelectors.push(`${name}: "${rule.selector}"`);
                }
                continue;
            }
            hitSelectors.push(rule.selector);
            for (const key of matchedKeys) {
                hitCounts.set(key, (hitCounts.get(key) ?? 0) + 1);
            }
            if (!rule.selector.includes(HOST_BUTTON_RESET_GUARD)) {
                violations.push(`${name}: unguarded button rule "${rule.selector}"`);
            }
        }
    }
    return { violations, hitSelectors, hitCounts, nonButtonProbes, unmatchedGuardedSelectors };
}

describe("host button reset guards and styling contracts", () => {
    it("exports HOST_BUTTON_RESET_GUARD with (3,0,0) specificity shape", () => {
        expect(HOST_BUTTON_RESET_GUARD).toBe(":not(#jhs-g1):not(#jhs-g2):not(#jhs-g3)");
    });

    it("guards every non-!important button reset-sensitive rule across all four style exports and catches synthetic regressions", () => {
        const exportsToCheck = [
            { name: "buildFeedbackCss", css: buildFeedbackCss() },
            { name: "ONE115_FOLDER_PICKER_STYLES", css: ONE115_FOLDER_PICKER_STYLES },
            { name: "ONE115_WEB_STYLES", css: ONE115_WEB_STYLES },
            { name: "ONE115_WEB_POPOVER_STYLES", css: ONE115_WEB_POPOVER_STYLES },
        ];

        const { violations, hitCounts, nonButtonProbes, unmatchedGuardedSelectors } = validateHostResetGuards(exportsToCheck, document);
        expect(violations).toEqual([]);
        expect(unmatchedGuardedSelectors).toEqual([]);

        const requiredTargets = [
            ".jhs-btn",
            ".toast-close",
            ".console-logger-toggle",
            ".console-logger-filter",
            ".jhs-image-viewer-close",
            ".jhs-115-fp__crumb",
            ".jhs-115-info-card__code",
            ".jhs-115-potplayer-btn",
            "button.jhs-115-menu-item",
            ".jhs-115-topbar-btn",
            ".jhs-115-popover__link-btn",
        ];
        for (const target of requiredTargets) {
            expect(hitCounts.get(target) ?? 0, `expected at least one guarded rule matching ${target}`).toBeGreaterThanOrEqual(1);
        }

        // Removing feedback-styles rules for an excluded button must drop its real probe hit count to 0.
        const rawFeedbackCss = buildFeedbackCss();
        for (const targetClass of [".console-logger-toggle", ".console-logger-filter", ".jhs-image-viewer-close"]) {
            const strippedFeedbackCss = parseCssRules(rawFeedbackCss)
                .filter((rule) => !rule.selector.includes(targetClass))
                .map((rule) => `${rule.selector} { ${rule.declarations.join("; ")}; }`)
                .join("\n");
            const strippedExports = exportsToCheck.map((entry) => (
                entry.name === "buildFeedbackCss" ? { ...entry, css: strippedFeedbackCss } : entry
            ));
            const strippedResult = validateHostResetGuards(strippedExports, document);
            expect(strippedResult.hitCounts.get(targetClass) ?? 0, `removing ${targetClass} rules must drop probe hits to 0`).toBe(0);
        }

        // Non-button probes must be exempted even when unguarded.
        const nonButtonRules = nonButtonProbes
            .map((el) => `div.${[...el.classList].join(".")} { border: 1px solid var(--jhs-border); background: var(--jhs-surface); cursor: default; }`)
            .join("\n");
        const nonButtonResult = validateHostResetGuards([{ name: "non-buttons", css: nonButtonRules }], document);
        expect(nonButtonResult.violations).toEqual([]);
        expect(nonButtonResult.hitSelectors).toEqual([]);

        // Three mandatory reverse self-checks plus stripping the guard from the combo busy:disabled rule.
        const reverseCases = [
            '.jhs-115-potplayer-btn[aria-busy="true"] { cursor: progress; }',
            ":where(.console-logger-container) .console-logger-filter.active { cursor: pointer; }",
            ":where(.jhs-115-folder-picker) .jhs-btn { border: 1px solid red; }",
        ];
        for (const badCss of reverseCases) {
            const result = validateHostResetGuards([{ name: "synthetic", css: badCss }], document);
            expect(result.violations.length, `expected validator to reject: ${badCss}`).toBeGreaterThanOrEqual(1);
        }

        const busyDisabledUnguarded = ONE115_WEB_STYLES.replace(
            `[aria-busy="true"]:disabled${HOST_BUTTON_RESET_GUARD}`,
            '[aria-busy="true"]:disabled',
        );
        expect(busyDisabledUnguarded).not.toBe(ONE115_WEB_STYLES);
        const busyMutationResult = validateHostResetGuards(
            exportsToCheck.map((entry) => (entry.name === "ONE115_WEB_STYLES" ? { ...entry, css: busyDisabledUnguarded } : entry)),
            document,
        );
        expect(busyMutationResult.violations.length).toBeGreaterThanOrEqual(1);
    });

    it("preserves variant hover, selected, pressed, and busy-disabled cursor states for .jhs-btn and .toast-close", () => {
        const webRules = parseCssRules(ONE115_WEB_STYLES);
        const feedbackRules = parseCssRules(buildFeedbackCss());
        const findDecl = (rules, predicate) => rules.filter(predicate).map((r) => r.declarations.join("; ")).join(" | ");

        const secondaryHover = findDecl(webRules, (r) => r.selector.includes(".jhs-btn--secondary") && r.selector.includes(":hover"));
        expect(secondaryHover).toContain("var(--jhs-accent)");
        expect(secondaryHover).toContain("var(--jhs-surface-2)");

        const ghostHover = findDecl(webRules, (r) => r.selector.includes(".jhs-btn--ghost") && r.selector.includes(":hover"));
        expect(ghostHover).toContain("transparent");
        expect(ghostHover).toContain("var(--jhs-surface-2)");
        expect(ghostHover).toContain("var(--jhs-text)");

        const selectedRule = webRules.find((r) => r.selector.includes('[aria-pressed="true"]') && r.selector.includes(".active"));
        expect(selectedRule).toBeDefined();
        expect(selectedRule.selector).not.toContain(":not(:disabled");
        expect(selectedRule.declarations.join("; ")).toContain("var(--jhs-accent-tint)");
        expect(selectedRule.declarations.join("; ")).toContain("var(--jhs-accent)");

        const pickerWrap = document.createElement("div");
        pickerWrap.className = "jhs-115-folder-picker";
        const pinnedDisabled = document.createElement("button");
        pinnedDisabled.type = "button";
        pinnedDisabled.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
        pinnedDisabled.setAttribute("aria-pressed", "true");
        pinnedDisabled.disabled = true;
        pickerWrap.append(pinnedDisabled);
        expect(pinnedDisabled.matches(selectedRule.selector)).toBe(true);

        const loggerWrap = document.createElement("div");
        loggerWrap.className = "console-logger-container";
        const loggerFilter = document.createElement("button");
        loggerFilter.type = "button";
        loggerFilter.className = "jhs-btn console-logger-filter active";
        loggerWrap.append(loggerFilter);
        expect(loggerFilter.matches(selectedRule.selector)).toBe(false);

        const btnActive = findDecl(webRules, (r) => r.selector.includes(".jhs-btn") && r.selector.includes(":active"));
        expect(btnActive).toContain("box-shadow: inset 0 0 0 1px currentColor");
        expect(btnActive).toContain("border-color: currentColor");

        const disabledIdx = webRules.findIndex((r) => r.selector.includes('.jhs-btn') && r.selector.includes(':is(:disabled,[aria-disabled="true"])'));
        const busyIdx = webRules.findIndex((r) => r.selector.includes('.jhs-btn') && r.selector.includes('[aria-busy="true"]') && !r.selector.includes(":disabled"));
        const busyDisabledIdx = webRules.findIndex((r) => r.selector.includes('.jhs-btn') && r.selector.includes('[aria-busy="true"]:disabled'));
        expect(disabledIdx).toBeGreaterThanOrEqual(0);
        expect(pinnedDisabled.matches(webRules[disabledIdx].selector)).toBe(true);
        expect(webRules[disabledIdx].declarations.join("; ")).toContain("cursor: not-allowed");
        expect(busyIdx).toBeGreaterThan(disabledIdx);
        expect(busyDisabledIdx).toBeGreaterThan(disabledIdx);
        expect(webRules[busyIdx].selector).toContain(HOST_BUTTON_RESET_GUARD);
        expect(webRules[busyDisabledIdx].selector).toContain(HOST_BUTTON_RESET_GUARD);
        expect(webRules[busyIdx].declarations.join("; ")).toContain("cursor: progress");
        expect(webRules[busyDisabledIdx].declarations.join("; ")).toContain("cursor: progress");

        const toastActive = findDecl(feedbackRules, (r) => r.selector.includes(".toast-close:active"));
        expect(toastActive).toContain("box-shadow:inset 0 0 0 1px currentColor");
        expect(toastActive).toContain("background:var(--jhs-surface-hover)");
    });

    it("uses div headers with --header styling, no hover rule, and clean SVG icon slots in context menus", async () => {
        buildModernToolbarDom();
        const hostAdapter = createOne115HostAdapter(document, window);
        const ctrl = createOne115ContextMenuController({
            hostAdapter,
            getSettings: () => ({
                enable115WebContextMenu: true,
                enable115WebMenuMove: true,
                enable115WebMenuOrganize: true,
                enable115WebMenuSmartActor: true,
                enable115WebMenuRename: true,
                enable115WebMenuSubtitle: true,
                enable115WebMenuCover: true,
                enable115WebMenuJump: true,
                enable115WebMenuActions: true,
            }),
            onAction: vi.fn(),
            buildJumpItems: () => [{ id: "javdb", label: "JavDB", url: "https://javdb.com/search?q=ABC-123" }],
            doc: document,
            win: window,
        });
        ctrl.start();

        const menu = appendModernContextMenu();
        await Promise.resolve();

        // Group headers are <div> with --header class and no button hover rule matches them.
        const headers = [...menu.querySelectorAll(".jhs-115-menu-item--header")];
        expect(headers.length).toBe(3);
        for (const header of headers) {
            expect(header.tagName).toBe("DIV");
            expect(header.classList.contains("jhs-115-menu-item")).toBe(true);
        }

        const webRules = parseCssRules(ONE115_WEB_STYLES);
        const headerRule = webRules.find((r) => r.selector === ".jhs-115-menu-item.jhs-115-menu-item--header");
        expect(headerRule).toBeDefined();
        const headerDecl = headerRule.declarations.join("; ");
        for (const expected of [
            "box-sizing: border-box",
            "display: flex",
            "align-items: center",
            "width: 100%",
            "padding: var(--jhs-space-1) var(--jhs-space-3)",
            "color: var(--jhs-text-muted)",
            "font-family: var(--jhs-font)",
            "font-size: var(--jhs-font-size-sm)",
            "text-align: left",
            "cursor: default",
        ]) {
            expect(headerDecl).toContain(expected);
        }
        const hoverMatchingHeader = webRules.filter((r) => r.selector.includes(":hover") && headers[0].matches(stripDynamicPseudoClasses(r.selector)));
        expect(hoverMatchingHeader).toEqual([]);

        // Menu buttons keep exact textContent and clean SVG icon slots.
        const expectedIcons = [
            ["move", "list", "移动并合并"],
            ["organize", "inbox", "按模板整理"],
            ["smartActor", "user-round", "智能演员归档"],
            ["rename", "pencil", "规范改名对比"],
            ["subtitle", "captions", "传字幕"],
            ["cover", "image", "传伴生封面"],
            ["jump:javdb", "arrow-up-right", "JavDB"],
            ["trailer", "play", "预告片"],
            ["screenshots", "scan-search", "预览图"],
        ];
        for (const [menuId, iconName, label] of expectedIcons) {
            const btn = menu.querySelector(`[data-jhs-menu-id="${menuId}"]`);
            expect(btn).not.toBeNull();
            const iconSlot = btn.querySelector(".jhs-115-menu-item__icon");
            expect(iconSlot).not.toBeNull();
            expect(iconSlot.textContent).toBe("");
            const svg = iconSlot.querySelector("svg");
            expect(svg).not.toBeNull();
            expect(svg.getAttribute("data-jhs-icon")).toBe(iconName);
            expect(svg.textContent).toBe("");
            expect(btn.textContent).toBe(label);
        }

        // Unknown icon key falls back to an empty icon slot without throwing.
        expect(() => {
            const fallback = createMenuIconSlot(document, "nonexistent-icon-key");
            expect(fallback.className).toBe("jhs-115-menu-item__icon");
            expect(fallback.textContent).toBe("");
            expect(fallback.children.length).toBe(0);
        }).not.toThrow();

        ctrl.destroy();
    });

    it("wires switch/checkbox input classes, row heights, and 320x640 OwnedPopover limits", () => {
        buildModernToolbarDom();
        const { bridge } = createBridge({ oneOneFiveWebInfoMode: "standard", enable115WebContextMenu: true });
        const hostAdapter = createOne115HostAdapter(document, window);
        const popover = createOne115QuickSettingsPopover({
            hostAdapter,
            settingsBridge: bridge,
            openInTab: vi.fn(),
            mainSiteUrl: "https://javdb.com/",
            doc: document,
            win: window,
        });
        popover.start();

        const trigger = document.querySelector("[data-jhs-115-quick-trigger]");
        trigger.click();
        const panel = document.querySelector("[data-jhs-115-quick-popover]");
        expect(panel.style.minWidth).toBe("320px");
        expect(panel.style.maxWidth).toBe("320px");
        expect(panel.style.maxHeight).toBe("640px");
        expect(ONE115_WEB_POPOVER_STYLES).not.toContain("max-height: 75vh");

        const topSwitch = panel.querySelector('label.jhs-115-popover__row > input[data-setting-key="enable115WebContextMenu"]');
        expect(topSwitch).not.toBeNull();
        expect(topSwitch.className).toBe("jhs-switch mini-switch");
        expect(topSwitch.getAttribute("role")).toBe("switch");

        const compactCheck = panel.querySelector('label.jhs-115-popover__check > input[data-setting-key="enable115WebMenuMove"]');
        expect(compactCheck).not.toBeNull();
        expect(compactCheck.className).toBe("jhs-checkbox");

        const popoverRules = parseCssRules(ONE115_WEB_POPOVER_STYLES);
        const topbarBase = popoverRules.find((r) => r.selector === `.jhs-115-topbar-btn${HOST_BUTTON_RESET_GUARD}`);
        expect(topbarBase).toBeDefined();
        const topbarDecl = topbarBase.declarations.join("; ");
        expect(topbarDecl).toContain("height: 32px");
        expect(topbarDecl).toContain("min-height: 32px");
        expect(popoverRules.some((r) => r.selector === `.jhs-115-topbar-btn:hover${HOST_BUTTON_RESET_GUARD}`)).toBe(true);
        expect(popoverRules.some((r) => r.selector === `.jhs-115-topbar-btn:focus-visible${HOST_BUTTON_RESET_GUARD}`)).toBe(true);

        const linkBtnBase = popoverRules.find((r) => r.selector === `.jhs-owned-popover .jhs-115-popover__link-btn${HOST_BUTTON_RESET_GUARD}`);
        expect(linkBtnBase).toBeDefined();
        const linkBtnDecl = linkBtnBase.declarations.join("; ");
        expect(linkBtnDecl).toContain("display: inline-flex");
        expect(linkBtnDecl).toContain("justify-content: center");
        expect(linkBtnDecl).toContain("min-height: 32px");
        expect(linkBtnDecl).toContain("text-align: center");
        expect(popoverRules.some((r) => r.selector === `.jhs-owned-popover .jhs-115-popover__link-btn:hover${HOST_BUTTON_RESET_GUARD}`)).toBe(true);
        expect(popoverRules.some((r) => r.selector === `.jhs-owned-popover .jhs-115-popover__link-btn:focus-visible${HOST_BUTTON_RESET_GUARD}`)).toBe(true);

        expect(ONE115_WEB_POPOVER_STYLES).toContain(
            ".jhs-owned-popover.jhs-115-popover label:is(.jhs-115-popover__row, .jhs-115-popover__check):has(> :is(.jhs-switch, .mini-switch, .jhs-checkbox))",
        );
        expect(ONE115_WEB_POPOVER_STYLES).toContain("min-height: 26px;");
        expect(ONE115_WEB_POPOVER_STYLES).toContain("min-height: 28px;");

        popover.destroy();
    });

    it("styles inner and outer inline PotPlayer host variants consistently", () => {
        const webRules = parseCssRules(ONE115_WEB_STYLES);
        const innerRule = webRules.find((r) => r.selector === `.jhs-115-potplayer-btn[data-jhs-potplayer-host="inner"]${HOST_BUTTON_RESET_GUARD}`);
        const outerRule = webRules.find((r) => r.selector === `.jhs-115-potplayer-btn[data-jhs-potplayer-host="outer"]${HOST_BUTTON_RESET_GUARD}`);
        expect(innerRule).toBeDefined();
        expect(outerRule).toBeDefined();
        const innerDecl = innerRule.declarations.join("; ");
        expect(innerDecl).toContain("height: 28px");
        expect(innerDecl).toContain("border: 0");
        expect(innerDecl).toContain("border-right: 1px solid var(--jhs-border)");
        expect(innerDecl).toContain("border-radius: 0");
        expect(innerDecl).toContain("background: transparent");
        const outerDecl = outerRule.declarations.join("; ");
        expect(outerDecl).toContain("height: 28px");
        expect(outerDecl).toContain("border: 1px solid var(--jhs-accent)");
        expect(outerDecl).toContain("border-radius: var(--jhs-radius-xs)");
    });

    it("right-aligns popover switches and guards all switch and forced-colors rules against host resets", () => {
        const popoverRules = parseCssRules(ONE115_WEB_POPOVER_STYLES);
        const gridSelector = ".jhs-owned-popover.jhs-115-popover label.jhs-115-popover__row:has(> :is(.jhs-switch, .mini-switch))";
        const switchAlignSelector = ".jhs-owned-popover.jhs-115-popover label.jhs-115-popover__row > :is(.jhs-switch, .mini-switch)";

        const gridRule = popoverRules.find((r) => r.selector === gridSelector);
        expect(gridRule).toBeDefined();
        const gridDecl = gridRule.declarations.join("; ");
        expect(gridDecl).toContain("display: grid");
        expect(gridDecl).toContain("grid-template-columns: minmax(0, 1fr) auto");
        expect(gridDecl).toContain("align-items: center");
        expect(gridDecl).toContain("gap: var(--jhs-space-2)");
        expect(gridDecl).toContain("width: 100%");
        expect(gridDecl).toContain("box-sizing: border-box");

        const alignRule = popoverRules.find((r) => r.selector === switchAlignSelector);
        expect(alignRule).toBeDefined();
        const alignDecl = alignRule.declarations.join("; ");
        expect(alignDecl).toContain("margin: 0");
        expect(alignDecl).toContain("justify-self: end");
        expect(alignDecl).toContain("flex: none");

        // Ensure bare label.jhs-115-popover__row is not emitted and checkbox labels are not matched as switch grids.
        expect(popoverRules.some((r) => r.selector === "label.jhs-115-popover__row")).toBe(false);
        expect(popoverRules.some((r) => r.selector.startsWith("label.jhs-115-popover__row:"))).toBe(false);
        const checkGridRules = popoverRules.filter(
            (r) => r.selector.includes(".jhs-115-popover__check") && r.declarations.some((d) => /display\s*:\s*grid\b/.test(d)),
        );
        expect(checkGridRules).toHaveLength(0);
        const checkBase = popoverRules.find((r) => r.selector === ".jhs-115-popover__check");
        expect(checkBase).toBeDefined();
        expect(checkBase.declarations.join("; ")).toContain("display: inline-flex");

        const rawPrimitives = buildUiPrimitivesCss().replace(/^[\s\S]*?<style[^>]*>/i, "").replace(/<\/style>[\s\S]*$/i, "");
        const primitiveRules = parseCssRules(rawPrimitives);
        const g = HOST_BUTTON_RESET_GUARD;
        const expectedPrimitiveSelectors = [
            `:is(.jhs-switch, .mini-switch)${g}`,
            `:is(.jhs-switch, .mini-switch)${g}::before`,
            `:is(.jhs-switch, .mini-switch)${g}:checked`,
            `:is(.jhs-switch, .mini-switch)${g}:checked::before`,
            `:is(.jhs-switch, .mini-switch)${g}:hover:not(:checked):not(:disabled):not([aria-disabled="true"]):not(:focus-visible)`,
            `:is(.jhs-switch, .mini-switch)${g}:hover:checked:not(:disabled):not([aria-disabled="true"])`,
            `:is(.jhs-switch, .mini-switch)${g}:focus-visible:not(:disabled):not([aria-disabled="true"])`,
            `:is(.jhs-switch, .mini-switch)${g}:is(:disabled, [aria-disabled="true"])`,
            `:is(.jhs-switch, .mini-switch)${g}:is(:disabled, [aria-disabled="true"])::before`,
        ];
        for (const selector of expectedPrimitiveSelectors) {
            expect(primitiveRules.some((r) => r.selector === selector), `missing primitive rule: ${selector}`).toBe(true);
        }
        const switchBase = primitiveRules.find((r) => r.selector === `:is(.jhs-switch, .mini-switch)${g}`);
        const switchBaseDecl = switchBase.declarations.join("; ");
        for (const decl of [
            "appearance: none",
            "display: inline-flex",
            "align-items: center",
            "justify-content: flex-start",
            "flex: none",
            "box-sizing: border-box",
            "width: 40px",
            "min-width: 40px",
            "height: 22px",
            "min-height: 22px",
            "margin: 0",
            "padding: 2px",
        ]) {
            expect(switchBaseDecl).toContain(decl);
        }
        const unguardedSwitchRules = primitiveRules.filter(
            (r) =>
                r.selector.startsWith(":is(.jhs-switch") &&
                !r.selector.includes(g) &&
                r.declarations.some((d) => !/!important\s*$/i.test(d)),
        );
        expect(unguardedSwitchRules).toEqual([]);
        const switchKnob = primitiveRules.find((r) => r.selector === `:is(.jhs-switch, .mini-switch)${g}::before`);
        const switchKnobDecl = switchKnob.declarations.join("; ");
        expect(switchKnobDecl).toContain("width: 16px");
        expect(switchKnobDecl).toContain("height: 16px");
        expect(switchKnobDecl).toContain("border-radius: 50%");

        const statesCss = buildControlStatesCss(".jhs-field");
        const mediaStart = statesCss.indexOf("@media (forced-colors:active)");
        expect(mediaStart).toBeGreaterThanOrEqual(0);
        const braceStart = statesCss.indexOf("{", mediaStart);
        let depth = 1;
        let cursor = braceStart + 1;
        while (cursor < statesCss.length && depth > 0) {
            if (statesCss[cursor] === "{") depth += 1;
            else if (statesCss[cursor] === "}") depth -= 1;
            cursor += 1;
        }
        const forcedRules = parseCssRules(statesCss.slice(braceStart + 1, cursor - 1));
        const expectedForcedRules = [
            [`:is(.jhs-switch,.mini-switch)${g}`, ["border-color:ButtonText", "background:Canvas"]],
            [`:is(.jhs-switch,.mini-switch)${g}::before`, ["background:ButtonText", "border:1px solid ButtonText", "box-sizing:border-box"]],
            [`:is(.jhs-switch,.mini-switch)${g}:checked`, ["border-color:Highlight", "background:Canvas"]],
            [`:is(.jhs-switch,.mini-switch)${g}:checked::before`, ["background:Highlight", "border-color:Highlight"]],
            [`:is(.jhs-switch,.mini-switch)${g}:hover:not(:checked):not(:disabled):not([aria-disabled="true"]):not(:focus-visible)`, ["border-color:Highlight"]],
            [`:is(.jhs-switch,.mini-switch)${g}:hover:checked:not(:disabled):not([aria-disabled="true"])`, ["border-color:Highlight", "background:Canvas"]],
            [`:is(.jhs-switch,.mini-switch)${g}:is(:disabled,[aria-disabled="true"])`, ["border-color:GrayText", "background:Canvas"]],
            [`:is(.jhs-switch,.mini-switch)${g}:is(:disabled,[aria-disabled="true"])::before`, ["background:GrayText", "border-color:GrayText"]],
        ];
        for (const [selector, decls] of expectedForcedRules) {
            const matched = forcedRules.find((r) => r.selector === selector);
            expect(matched, `missing forced-colors rule: ${selector}`).toBeDefined();
            const joined = matched.declarations.join("; ");
            for (const decl of decls) {
                expect(joined).toContain(decl);
            }
        }
        const unguardedForcedSwitchRules = forcedRules.filter(
            (r) => r.selector.includes("switch") && !r.selector.includes(g),
        );
        expect(unguardedForcedSwitchRules).toEqual([]);
    });
});
