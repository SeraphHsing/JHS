// @ts-check
import vm from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import jquery from "jquery";
import { createAppContext } from "../src/app/create-app-context.js";
import { SettingsRegistry } from "../src/app/settings-registry.js";
import { registerDefaultSettings } from "../src/app/settings-catalog.js";
import { PORT, SERVICE } from "../src/contracts/tokens.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { StorageMutationCoordinator } from "../src/core/storage-mutation-coordinator.js";
import { SNAPSHOTS_KEY } from "../src/core/portable-snapshots.js";
import { PORTABLE_DATA_KEYS } from "../src/core/migration.js";
import { renderCloudSettings } from "../src/features/settings/resource-settings-controller.js";
import subtitleWorkspaceManifest from "../src/features/detail/subtitle-workspace-manifest.js";
import {
    ONE115_WEB_READONLY_PROJECTION_KEYS,
    ONE115_WEB_SETTINGS_KEY,
    ONE115_WEB_WRITABLE_KEYS,
    ONE115_SMART_ACTOR_PREFS_KEY,
    One115WebSettingsBridge,
    createReadonlySettingsProxy,
} from "../src/services/one-one-five-web-settings-bridge.js";
import {
    ONE115_PUBLIC_META_CACHE_KEY,
    ONE115_WEB_SUMMARY_KEY,
    One115WebSummaryService,
} from "../src/services/one-one-five-web-summary-service.js";
import {
    ONE115_WEB_COVER_WIDTH_DEFAULT,
    ONE115_WEB_COVER_WIDTH_MAX,
    ONE115_WEB_COVER_WIDTH_MIN,
    ONE115_WEB_INFO_MODES,
    ONE115_WEB_INFO_TARGETS,
    ONE115_WEB_STILLS_WIDTH_DEFAULT,
    ONE115_WEB_STILLS_WIDTH_MAX,
    ONE115_WEB_STILLS_WIDTH_MIN,
    ResourceSettingsService,
    normalizeCloudSetting,
} from "../src/services/resource-settings-service.js";
import { SettingsService } from "../src/services/settings-service.js";
import { FullSettingsSession } from "../src/ui/settings/full-settings-session.js";
import { ONE115_SUBDIALOG_STYLES } from "../src/ui/settings/one115-subdialogs.js";
import {
    ONE115_WEB_MENU_CHILD_KEYS,
    ONE115_WEB_SETTING_KEYS,
    ONE115_WEB_SUBDIALOG_ID,
    ONE115_WEB_SUBDIALOG_STYLE_ID,
    ONE115_WEB_SUBDIALOG_STYLES,
    ensureOne15WebSubdialogRegistered,
    ensureOne15WebSubdialogStyles,
    formatOne15WebSummary,
} from "../src/ui/settings/one115-web-subdialog.js";
import { FULL_SETTINGS_STYLES } from "../src/ui/settings/setting-styles.js";

const PR5_GM_KEYS = [
    ONE115_WEB_SUMMARY_KEY,
    ONE115_PUBLIC_META_CACHE_KEY,
    ONE115_WEB_SETTINGS_KEY,
    ONE115_SMART_ACTOR_PREFS_KEY,
];

function createFullMemoryStorage(initialIdb = {}, initialGm = {}) {
    const idb = new Map(Object.entries(initialIdb));
    const gm = new Map(Object.entries(initialGm));
    const listeners = new Map();
    let nextId = 1;
    const emitGm = (key, oldVal, newVal, remote = true) => {
        for (const cb of [...(listeners.get(key)?.values() ?? [])]) {
            cb(key, oldVal === undefined ? undefined : structuredClone(oldVal), newVal === undefined ? undefined : structuredClone(newVal), remote);
        }
    };
    const storage = {
        idb,
        gm,
        emitGm,
        port: {},
        get: vi.fn(async (key) => (idb.has(key) ? structuredClone(idb.get(key)) : undefined)),
        set: vi.fn(async (key, val) => { idb.set(key, structuredClone(val)); }),
        remove: vi.fn(async (key) => { idb.delete(key); }),
        keys: vi.fn(async () => [...idb.keys()]),
        readAtomicSnapshot: vi.fn(async (keys) => Object.fromEntries(keys.map((k) => [k, idb.has(k) ? { exists: true, value: structuredClone(idb.get(k)) } : { exists: false }]))),
        commitAtomicBatch: vi.fn(async (batch) => {
            for (const [k, v] of Object.entries(batch.puts)) idb.set(k, structuredClone(v));
            for (const k of batch.deletes) idb.delete(k);
        }),
        getLocal: () => null,
        setLocal: () => {},
        removeLocal: () => {},
        getValue: vi.fn((key, fallback) => (gm.has(key) ? structuredClone(gm.get(key)) : fallback)),
        setValue: vi.fn((key, value) => {
            const oldVal = gm.get(key);
            gm.set(key, structuredClone(value));
            emitGm(key, oldVal, value, false);
        }),
        removeValue: vi.fn((key) => {
            const oldVal = gm.get(key);
            gm.delete(key);
            emitGm(key, oldVal, undefined, false);
        }),
        listValues: () => [...gm.keys()],
        listenValue: vi.fn((key, cb) => {
            const id = nextId++;
            if (!listeners.has(key)) listeners.set(key, new Map());
            listeners.get(key).set(id, cb);
            return id;
        }),
        unlistenValue: vi.fn((id) => {
            for (const map of listeners.values()) map.delete(id);
        }),
    };
    return storage;
}

function createFakeDialog(doc) {
    let seq = 1;
    const layers = new Map();
    const dialog = {
        open: vi.fn((options = {}) => {
            const id = seq++;
            const layer = doc.createElement("div");
            layer.className = "layui-layer";
            layer.id = `layui-layer${id}`;
            if (options.content instanceof doc.defaultView.HTMLElement) {
                layer.append(options.content);
            } else if (options.content?.[0] instanceof doc.defaultView.HTMLElement) {
                layer.append(options.content[0]);
            }
            doc.body.append(layer);
            layers.set(id, { layer, options });
            options.success?.(layer, id);
            return id;
        }),
        close: vi.fn((id) => {
            const entry = layers.get(id);
            if (!entry) return;
            layers.delete(id);
            entry.layer.remove();
            entry.options.end?.();
        }),
    };
    return { dialog, layers };
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("115 web settings registration, defaults, and normalization", () => {
    it("registers all 16 115 web keys with surfaces: [] and conservative defaults matching the GM bridge", () => {
        const registry = new SettingsRegistry();
        registerDefaultSettings(registry);

        expect(ONE115_WEB_SETTING_KEYS).toHaveLength(16);
        for (const key of ONE115_WEB_SETTING_KEYS) {
            expect(ONE115_WEB_WRITABLE_KEYS).toContain(key);
            const descriptor = registry.get(key);
            expect(descriptor, `missing descriptor for ${key}`).toBeTruthy();
            expect(descriptor.surfaces).toEqual([]);
            expect(descriptor.section).toBe("cloud");
        }

        const storage = createFullMemoryStorage();
        const bridge = new One115WebSettingsBridge({ storage, writerId: "ref" });
        const bridgeDefaults = bridge.read().writable;

        for (const key of ONE115_WEB_SETTING_KEYS) {
            expect(registry.get(key).defaultValue).toBe(bridgeDefaults[key]);
        }
        expect(registry.get("oneOneFiveWebInfoMode").defaultValue).toBe("off");
        expect(registry.get("oneOneFiveWebInfoTarget").defaultValue).toBe("all");
        expect(registry.get("oneOneFiveWebCoverWidth").defaultValue).toBe(ONE115_WEB_COVER_WIDTH_DEFAULT);
        expect(registry.get("oneOneFiveWebStillsWidth").defaultValue).toBe(ONE115_WEB_STILLS_WIDTH_DEFAULT);
        expect(registry.get("enable115WebMoveTouchFolder").defaultValue).toBe(false);
        expect(ONE115_WEB_INFO_MODES).toEqual(["off", "compact", "standard", "full"]);
        expect(ONE115_WEB_INFO_TARGETS).toEqual(["all", "video", "folder"]);

        for (const gmKey of PR5_GM_KEYS) {
            expect(PORTABLE_DATA_KEYS).not.toContain(gmKey);
        }
    });

    it("normalizes and clamps all 16 keys in ResourceSettingsService", async () => {
        expect(normalizeCloudSetting("oneOneFiveWebInfoMode", "standard")).toBe("standard");
        expect(normalizeCloudSetting("oneOneFiveWebInfoMode", "bogus")).toBe("off");
        expect(normalizeCloudSetting("oneOneFiveWebInfoTarget", "folder")).toBe("folder");
        expect(normalizeCloudSetting("oneOneFiveWebInfoTarget", "invalid")).toBe("all");
        expect(normalizeCloudSetting("oneOneFiveWebCoverWidth", 9999)).toBe(ONE115_WEB_COVER_WIDTH_MAX);
        expect(normalizeCloudSetting("oneOneFiveWebCoverWidth", 10)).toBe(ONE115_WEB_COVER_WIDTH_MIN);
        expect(normalizeCloudSetting("oneOneFiveWebCoverWidth", "not-a-num")).toBe(ONE115_WEB_COVER_WIDTH_DEFAULT);
        expect(normalizeCloudSetting("oneOneFiveWebStillsWidth", 9999)).toBe(ONE115_WEB_STILLS_WIDTH_MAX);
        expect(normalizeCloudSetting("oneOneFiveWebStillsWidth", 1)).toBe(ONE115_WEB_STILLS_WIDTH_MIN);
        expect(normalizeCloudSetting("oneOneFiveWebStillsWidth", null)).toBe(ONE115_WEB_STILLS_WIDTH_DEFAULT);
        expect(normalizeCloudSetting("enable115WebMoveTouchFolder", "yes")).toBe(true);
        expect(normalizeCloudSetting("enable115WebContextMenu", "no")).toBe(false);

        const storage = createFullMemoryStorage();
        const registry = new SettingsRegistry();
        registerDefaultSettings(registry);
        const settings = new SettingsService(storage, { normalizers: registry.normalizers() });
        await settings.load();
        const resources = new ResourceSettingsService(settings);

        const initial = resources.getCloudSettings();
        expect(initial.oneOneFiveWebInfoMode).toBe("off");
        expect(initial.enable115WebContextMenu).toBe(false);
        expect(initial.enable115WebMoveTouchFolder).toBe(false);

        await resources.saveCloudSettings({
            enable123Offline: true,
            enable115Offline: false,
            enable115Match: false,
            enable115LoginRedirect: false,
            providerMode: "ask",
            concurrency: 6,
            cacheMinutes: 60,
            oneOneFiveWebInfoMode: "full",
            oneOneFiveWebInfoTarget: "video",
            oneOneFiveWebCoverWidth: 260,
            oneOneFiveWebStillsWidth: 200,
            enable115WebActressAvatar: true,
            enable115WebCoverHover: true,
            enable115WebContextMenu: true,
            enable115WebMenuMove: true,
            enable115WebMoveTouchFolder: true,
        });

        const updated = resources.getCloudSettings();
        expect(updated.oneOneFiveWebInfoMode).toBe("full");
        expect(updated.oneOneFiveWebInfoTarget).toBe("video");
        expect(updated.oneOneFiveWebCoverWidth).toBe(260);
        expect(updated.oneOneFiveWebStillsWidth).toBe(200);
        expect(updated.enable115WebActressAvatar).toBe(true);
        expect(updated.enable115WebCoverHover).toBe(true);
        expect(updated.enable115WebContextMenu).toBe(true);
        expect(updated.enable115WebMenuMove).toBe(true);
        expect(updated.enable115WebMoveTouchFolder).toBe(true);
    });
});

describe("cloud panel 4-column grid, localized 780px width, and 115 web subdialog", () => {
    it("widens only #cloud-panel .jhs-setting-body-inner to min(780px, 100%) and keeps global max-width 640px", () => {
        expect(FULL_SETTINGS_STYLES).toMatch(/\.jhs-setting-body-inner\s*\{[^}]*max-width\s*:\s*640px/);
        expect(FULL_SETTINGS_STYLES).toMatch(/#cloud-panel\s+\.jhs-setting-body-inner\s*\{[^}]*max-width\s*:\s*min\(780px,\s*100%\)/);

        const desktopGridMatch = ONE115_SUBDIALOG_STYLES.match(/\.jhs-115-subdialog-grid\s*\{([^}]*)\}/);
        expect(desktopGridMatch?.[1] || "").toContain("repeat(4, minmax(0, 1fr))");
        expect(ONE115_SUBDIALOG_STYLES).toMatch(/grid-template-areas\s*:[^}]*"title title"[^}]*"summary action"/s);
        expect(ONE115_SUBDIALOG_STYLES).toContain("gap: var(--jhs-space-half) var(--jhs-space-5);");
    });

    it("keeps safe static CSS/DOM invariants and injects styles idempotently", () => {
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>");
        const doc = dom.window.document;
        ensureOne15WebSubdialogStyles(doc);
        ensureOne15WebSubdialogStyles(doc);
        expect(doc.querySelectorAll(`#${ONE115_WEB_SUBDIALOG_STYLE_ID}`)).toHaveLength(1);
        expect(ONE115_WEB_SUBDIALOG_STYLES).not.toMatch(/z-index\s*:\s*\d+/i);
        expect(ONE115_WEB_SUBDIALOG_STYLES).not.toMatch(/style\s*=/i);
    });

    it("renders 4th card, toggles dependent disables, updates slider outputs, and applies to draft", async () => {
        const dom = new JSDOM('<!doctype html><html><head></head><body><main><div id="cloud-settings-catalog"></div></main></body></html>', { url: "https://javdb.com/" });
        const $ = jquery(dom.window);
        const root = $("main");
        vi.stubGlobal("$", $);
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);
        vi.stubGlobal("HTMLElement", dom.window.HTMLElement);

        try {
            const storage = createFullMemoryStorage();
            const registry = new SettingsRegistry();
            registerDefaultSettings(registry);
            const settings = new SettingsService(storage, { normalizers: registry.normalizers() });
            await settings.load();
            const resources = new ResourceSettingsService(settings);
            const defaults = Object.fromEntries(registry.list().filter((d) => d.defaultValue !== undefined).map((d) => [d.key, d.defaultValue]));
            const session = new FullSettingsSession(settings, defaults);
            const { dialog } = createFakeDialog(dom.window.document);

            const owner = {
                jquery: $,
                document: dom.window.document,
                utils: { setupEscClose: vi.fn(), releaseEscClose: vi.fn(), getDialogArea: () => ["720px", "700px"] },
                fullSettings: session,
                fullResources: resources,
                _settingsDialog: { session, scope: null },
                getRuntimeService: (name) => (name === "settingsRegistry" ? registry : name === "dialog" ? dialog : null),
                notifications: { error: vi.fn() },
                checkOneOneFiveLogin: vi.fn(),
            };

            ensureOne15WebSubdialogRegistered();
            renderCloudSettings(owner, root, resources.getCloudSettings());

            expect(root.find("#cloud-settings-catalog .jhs-setting-row")).toHaveLength(14);
            expect(root.find('[data-jhs-cloud-group="115"] .jhs-setting-row')).toHaveLength(12);
            expect(root.find("[data-jhs-115-subdialog]")).toHaveLength(4);
            expect(root.find(`[data-jhs-115-subdialog="${ONE115_WEB_SUBDIALOG_ID}"]`)).toHaveLength(1);
            expect(root.find(`[data-jhs-115-subdialog-card="${ONE115_WEB_SUBDIALOG_ID}"] .jhs-115-subdialog-card__title`).text()).toBe("115 站内增强");
            expect(root.find(`[data-jhs-115-subdialog-summary="${ONE115_WEB_SUBDIALOG_ID}"]`).text()).toBe("未开启");

            root.find(`[data-jhs-115-subdialog="${ONE115_WEB_SUBDIALOG_ID}"]`)[0].click();
            const shell = dom.window.document.querySelector("[data-jhs-115-subdialog-shell]");
            expect(shell).toBeTruthy();

            const infoMode = /** @type {HTMLSelectElement} */ (shell.querySelector('[data-jhs-web-field="oneOneFiveWebInfoMode"]'));
            const infoTarget = /** @type {HTMLSelectElement} */ (shell.querySelector('[data-jhs-web-field="oneOneFiveWebInfoTarget"]'));
            const coverWidth = /** @type {HTMLInputElement} */ (shell.querySelector('[data-jhs-web-field="oneOneFiveWebCoverWidth"]'));
            const stillsWidth = /** @type {HTMLInputElement} */ (shell.querySelector('[data-jhs-web-field="oneOneFiveWebStillsWidth"]'));
            const coverOutput = shell.querySelector('[data-jhs-web-output="oneOneFiveWebCoverWidth"]');
            const stillsOutput = shell.querySelector('[data-jhs-web-output="oneOneFiveWebStillsWidth"]');
            const ctxMaster = /** @type {HTMLInputElement} */ (shell.querySelector('[data-jhs-web-field="enable115WebContextMenu"]'));
            const touchFolder = /** @type {HTMLInputElement} */ (shell.querySelector('[data-jhs-web-field="enable115WebMoveTouchFolder"]'));

            // Default conservative disabled state
            expect(infoMode.value).toBe("off");
            expect(infoTarget.disabled).toBe(true);
            expect(coverWidth.disabled).toBe(true);
            expect(stillsWidth.disabled).toBe(true);
            expect(shell.querySelector('[data-jhs-web-row="oneOneFiveWebInfoTarget"]').classList.contains("is-disabled")).toBe(true);
            expect(ctxMaster.checked).toBe(false);
            const ctxMasterDesc = shell.querySelector('[data-jhs-web-row="enable115WebContextMenu"] .jhs-115-web-row__desc');
            expect(ctxMasterDesc.textContent).toBe("关闭后将灰显下方 8 项右键动作");
            expect(ctxMasterDesc.textContent).not.toContain("隐藏");
            expect(ONE115_WEB_MENU_CHILD_KEYS).toHaveLength(8);
            for (const key of ONE115_WEB_MENU_CHILD_KEYS) {
                const input = /** @type {HTMLInputElement} */ (shell.querySelector(`[data-jhs-web-field="${key}"]`));
                expect(input.disabled).toBe(true);
                expect(shell.querySelector(`[data-jhs-web-row="${key}"]`).classList.contains("is-disabled")).toBe(true);
            }
            expect(touchFolder.checked).toBe(false);

            // Enable info mode -> target & sliders unlock
            infoMode.value = "standard";
            infoMode.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            expect(infoTarget.disabled).toBe(false);
            expect(coverWidth.disabled).toBe(false);
            expect(stillsWidth.disabled).toBe(false);

            coverWidth.value = "240";
            coverWidth.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            expect(coverOutput.textContent).toBe("240px");
            stillsWidth.value = "200";
            stillsWidth.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            expect(stillsOutput.textContent).toBe("200px");

            // Enable context menu master -> all 8 child switches unlock
            ctxMaster.checked = true;
            ctxMaster.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            for (const key of ONE115_WEB_MENU_CHILD_KEYS) {
                const input = /** @type {HTMLInputElement} */ (shell.querySelector(`[data-jhs-web-field="${key}"]`));
                expect(input.disabled).toBe(false);
            }
            const moveSwitch = /** @type {HTMLInputElement} */ (shell.querySelector('[data-jhs-web-field="enable115WebMenuMove"]'));
            moveSwitch.checked = true;
            moveSwitch.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            const renameSwitch = /** @type {HTMLInputElement} */ (shell.querySelector('[data-jhs-web-field="enable115WebMenuRename"]'));
            renameSwitch.checked = true;
            renameSwitch.dispatchEvent(new dom.window.Event("change", { bubbles: true }));

            // Re-disabling info mode re-locks target & sliders
            infoMode.value = "off";
            infoMode.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            expect(infoTarget.disabled).toBe(true);
            infoMode.value = "standard";
            infoMode.dispatchEvent(new dom.window.Event("change", { bubbles: true }));

            // Apply to draft
            shell.querySelector("[data-jhs-115-subdialog-apply]").click();
            await vi.waitFor(() => expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(0));

            const nextSnap = session.snapshot();
            expect(nextSnap.oneOneFiveWebInfoMode).toBe("standard");
            expect(nextSnap.oneOneFiveWebCoverWidth).toBe(240);
            expect(nextSnap.oneOneFiveWebStillsWidth).toBe(200);
            expect(nextSnap.enable115WebContextMenu).toBe(true);
            expect(nextSnap.enable115WebMenuMove).toBe(true);
            expect(nextSnap.enable115WebMenuRename).toBe(true);
            expect(root.find(`[data-jhs-115-subdialog-summary="${ONE115_WEB_SUBDIALOG_ID}"]`).text()).toContain("标准");
            expect(root.find(`[data-jhs-115-subdialog-summary="${ONE115_WEB_SUBDIALOG_ID}"]`).text()).toContain("2项");
            expect(formatOne15WebSummary({ oneOneFiveWebInfoMode: "off", enable115WebContextMenu: false })).toBe("未开启");
            session.dispose();
        } finally {
            dom.window.close();
        }
    });

    it("discards dirty edits and closes cleanly when clicking cancel in 115 web subdialog", async () => {
        const dom = new JSDOM('<!doctype html><html><head></head><body><main><div id="cloud-settings-catalog"></div></main></body></html>', { url: "https://javdb.com/" });
        const $ = jquery(dom.window);
        const root = $("main");
        vi.stubGlobal("$", $);
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);
        vi.stubGlobal("HTMLElement", dom.window.HTMLElement);

        try {
            const storage = createFullMemoryStorage();
            const registry = new SettingsRegistry();
            registerDefaultSettings(registry);
            const settings = new SettingsService(storage, { normalizers: registry.normalizers() });
            await settings.load();
            const resources = new ResourceSettingsService(settings);
            const defaults = Object.fromEntries(registry.list().filter((d) => d.defaultValue !== undefined).map((d) => [d.key, d.defaultValue]));
            const session = new FullSettingsSession(settings, defaults);
            const { dialog } = createFakeDialog(dom.window.document);
            const owner = {
                jquery: $,
                document: dom.window.document,
                utils: { setupEscClose: vi.fn(), releaseEscClose: vi.fn(), getDialogArea: () => ["720px", "700px"] },
                fullSettings: session,
                fullResources: resources,
                _settingsDialog: { session, scope: null },
                getRuntimeService: (name) => (name === "settingsRegistry" ? registry : name === "dialog" ? dialog : null),
                notifications: { error: vi.fn() },
                checkOneOneFiveLogin: vi.fn(),
            };

            ensureOne15WebSubdialogRegistered();
            renderCloudSettings(owner, root, resources.getCloudSettings());
            root.find(`[data-jhs-115-subdialog="${ONE115_WEB_SUBDIALOG_ID}"]`)[0].click();

            const shell = dom.window.document.querySelector("[data-jhs-115-subdialog-shell]");
            const dirtyBanner = shell.querySelector("[data-jhs-115-subdialog-dirty]");
            expect(dirtyBanner.hidden).toBe(true);

            const infoMode = /** @type {HTMLSelectElement} */ (shell.querySelector('[data-jhs-web-field="oneOneFiveWebInfoMode"]'));
            infoMode.value = "full";
            infoMode.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            const ctxMaster = /** @type {HTMLInputElement} */ (shell.querySelector('[data-jhs-web-field="enable115WebContextMenu"]'));
            ctxMaster.checked = true;
            ctxMaster.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            expect(dirtyBanner.hidden).toBe(false);

            shell.querySelector("[data-jhs-115-subdialog-cancel]").click();
            await vi.waitFor(() => expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(0));

            expect(session.snapshot().oneOneFiveWebInfoMode).toBe("off");
            expect(session.snapshot().enable115WebContextMenu).toBe(false);
            expect(root.find(`[data-jhs-115-subdialog-summary="${ONE115_WEB_SUBDIALOG_ID}"]`).text()).toBe("未开启");
            session.dispose();
        } finally {
            dom.window.close();
        }
    });

    it("renders two-step save footer hint without altering footer buttons and displays readonly translateTitle status across off, compact, standard, and full modes", async () => {
        const dom = new JSDOM('<!doctype html><html><head></head><body><main><div id="cloud-settings-catalog"></div></main></body></html>', { url: "https://javdb.com/" });
        const $ = jquery(dom.window);
        const root = $("main");
        vi.stubGlobal("$", $);
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);
        vi.stubGlobal("HTMLElement", dom.window.HTMLElement);

        try {
            const storage = createFullMemoryStorage({ setting: { translateTitle: "no", oneOneFiveWebInfoMode: "off" } });
            const registry = new SettingsRegistry();
            registerDefaultSettings(registry);
            const settings = new SettingsService(storage, { normalizers: registry.normalizers() });
            await settings.load();
            const resources = new ResourceSettingsService(settings);
            const defaults = Object.fromEntries(registry.list().filter((d) => d.defaultValue !== undefined).map((d) => [d.key, d.defaultValue]));
            const session = new FullSettingsSession(settings, defaults);
            const { dialog } = createFakeDialog(dom.window.document);
            const owner = {
                jquery: $,
                document: dom.window.document,
                utils: { setupEscClose: vi.fn(), releaseEscClose: vi.fn(), getDialogArea: () => ["720px", "700px"] },
                fullSettings: session,
                fullResources: resources,
                _settingsDialog: { session, scope: null },
                getRuntimeService: (name) => (name === "settingsRegistry" ? registry : name === "dialog" ? dialog : null),
                notifications: { error: vi.fn() },
                checkOneOneFiveLogin: vi.fn(),
            };

            ensureOne15WebSubdialogRegistered();
            renderCloudSettings(owner, root, resources.getCloudSettings());
            root.find(`[data-jhs-115-subdialog="${ONE115_WEB_SUBDIALOG_ID}"]`)[0].click();

            const shell = dom.window.document.querySelector("[data-jhs-115-subdialog-shell]");
            const footerButtons = [...shell.querySelectorAll(".jhs-115-subdialog__footer button")];
            expect(footerButtons.map((btn) => btn.textContent)).toEqual(["取消", "应用到草稿"]);
            const footerHint = shell.querySelector("[data-jhs-115-subdialog-footer-hint]");
            expect(footerHint).toBeTruthy();
            expect(footerHint.tagName).not.toBe("BUTTON");
            expect(footerHint.textContent).toBe("点击「应用到草稿」后，还需点击外层「保存」才会同步到 115");

            expect(ONE115_WEB_SETTING_KEYS).toHaveLength(16);
            expect(shell.querySelector('[data-jhs-web-field="enable115WebTranslateTitle"]')).toBeNull();

            const translateRow = shell.querySelector('[data-jhs-web-row="translateTitleReadonly"]');
            expect(translateRow).toBeTruthy();
            expect(translateRow.querySelector("input, select")).toBeNull();
            expect(translateRow.querySelector(".jhs-115-web-row__label").textContent).toBe("115 站内信息卡标题翻译（只读跟随主站「标题翻译」）");
            const desc = translateRow.querySelector(".jhs-115-web-row__desc");
            expect(translateRow.classList.contains("is-disabled")).toBe(true);
            expect(desc.textContent).toBe("需先将「信息卡展示模式」设为精简/标准/完整后生效，且需在主站开启「标题翻译」");

            const infoMode = /** @type {HTMLSelectElement} */ (shell.querySelector('[data-jhs-web-field="oneOneFiveWebInfoMode"]'));
            for (const mode of ["compact", "standard", "full"]) {
                infoMode.value = mode;
                infoMode.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
                expect(translateRow.getAttribute("data-jhs-web-translate-state")).toBe("main-off");
                expect(desc.textContent).toBe("当前跟随主站「标题翻译」：未开启，前往主站开启后生效");
                expect(desc.textContent).not.toContain("不支持");
            }

            shell.querySelector("[data-jhs-115-subdialog-cancel]").click();
            await vi.waitFor(() => expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(0));

            await session.patch({ translateTitle: "yes", oneOneFiveWebInfoMode: "off" });
            root.find(`[data-jhs-115-subdialog="${ONE115_WEB_SUBDIALOG_ID}"]`)[0].click();
            const activeShell = dom.window.document.querySelector("[data-jhs-115-subdialog-shell]");
            const activeRow = activeShell.querySelector('[data-jhs-web-row="translateTitleReadonly"]');
            const activeDesc = activeRow.querySelector(".jhs-115-web-row__desc");
            const activeBadge = activeRow.querySelector("[data-jhs-web-translate-badge]");
            expect(activeRow.classList.contains("is-disabled")).toBe(true);
            expect(activeRow.getAttribute("data-jhs-web-translate-state")).toBe("mode-off");
            expect(activeDesc.textContent).toBe("需先将「信息卡展示模式」设为精简/标准/完整后生效，且需在主站开启「标题翻译」");
            expect(activeBadge.textContent).toBe("未生效");

            const activeInfoMode = /** @type {HTMLSelectElement} */ (activeShell.querySelector('[data-jhs-web-field="oneOneFiveWebInfoMode"]'));
            for (const mode of ["compact", "standard", "full"]) {
                activeInfoMode.value = mode;
                activeInfoMode.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
                expect(activeRow.classList.contains("is-disabled")).toBe(false);
                expect(activeRow.getAttribute("data-jhs-web-translate-state")).toBe("active");
                expect(activeDesc.textContent).toBe("已启用（仅显示中文译文，悬停查看原文）");
                expect(activeBadge.textContent).toBe("已启用");
            }

            activeShell.querySelector("[data-jhs-115-subdialog-cancel]").click();
            await vi.waitFor(() => expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(0));
            session.dispose();
        } finally {
            dom.window.close();
        }
    });
});

describe("createAppContext bidirectional GM bridge and one115 origin isolation", () => {
    it("projects on cold start and normal save (without bumping epoch), merges remote writable with re-entrancy suppression, drops remote projection, and bumps epoch on import/restore", async () => {
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        dom.window.matchMedia = () => /** @type {any} */ ({ matches: false, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false, media: "" });
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);

        const snapshot = {
            id: "snap-1",
            name: "测试恢复点",
            source: "manual",
            time: "2026-12-27 07:00",
            createdAt: 1000,
            itemCount: 1,
            data: { data_version: 1, setting: { themeMode: "light", enable115WebContextMenu: false } },
        };
        const storage = createFullMemoryStorage(
            {
                data_version: 1,
                setting: { themeMode: "dark", enable115WebContextMenu: false, enable115WebCoverHover: false },
                [SNAPSHOTS_KEY]: [snapshot],
            },
            {
                [ONE115_WEB_SETTINGS_KEY]: {
                    version: 1,
                    epoch: 0,
                    seq: 3,
                    writerId: "remote-115",
                    updatedAt: 100,
                    writable: { enable115WebActressAvatar: true, enable115WebContextMenu: false },
                    projection: { themeMode: "light" },
                },
            },
        );
        const ctx = createAppContext({
            gmRequest: vi.fn(),
            storage,
            storageMutationCoordinator: new StorageMutationCoordinator({ lockManager: null }),
            localStorage: dom.window.localStorage,
            layer: {},
            site: "javdb",
            route: "list",
        });

        try {
            expect(ctx.services.one115WebSummary).toBeInstanceOf(One115WebSummaryService);
            expect(ctx.services.one115WebSettingsBridge).toBeInstanceOf(One115WebSettingsBridge);
            expect(ctx.services.offline).toBeTruthy();

            // Cold start pulls existing remote writable into main IDB before projecting main projection keys
            await ctx.services.settings.load();
            const afterLoad = storage.gm.get(ONE115_WEB_SETTINGS_KEY);
            expect(afterLoad.epoch).toBe(0);
            expect(afterLoad.projection.themeMode).toBe("dark");
            expect(afterLoad.projection.translateTitle).toBe(true);
            expect(afterLoad.writable.enable115WebActressAvatar).toBe(true);
            expect(ctx.services.settings.snapshot().enable115WebActressAvatar).toBe(true);

            // Regular save projects forward without bumping epoch
            const seqBeforeSave = afterLoad.seq;
            await ctx.services.settings.set("oneOneFiveWebCoverWidth", 260);
            const afterSave = storage.gm.get(ONE115_WEB_SETTINGS_KEY);
            expect(afterSave.epoch).toBe(0);
            expect(afterSave.seq).toBe(seqBeforeSave + 1);
            expect(afterSave.writable.oneOneFiveWebCoverWidth).toBe(260);

            // Remote writable change syncs back with re-entrancy suppression (no seq ping-pong) and drops remote projection
            const gmWritesBeforeRemote = storage.setValue.mock.calls.length;
            const rogueRemote = {
                ...afterSave,
                seq: afterSave.seq + 1,
                writerId: "one115-tab",
                writable: {
                    ...afterSave.writable,
                    enable115WebContextMenu: true,
                    themeMode: "light", // rogue projection key inside writable must be dropped
                },
                projection: {
                    ...afterSave.projection,
                    themeMode: "light", // remote projection must be dropped
                    oneOneFiveRenameTemplate: "EVIL",
                },
            };
            storage.gm.set(ONE115_WEB_SETTINGS_KEY, rogueRemote);
            storage.emitGm(ONE115_WEB_SETTINGS_KEY, afterSave, rogueRemote, true);

            await vi.waitFor(() => expect(ctx.services.settings.snapshot().enable115WebContextMenu).toBe(true));
            expect(ctx.services.settings.snapshot().themeMode).toBe("dark");
            expect(ctx.services.settings.snapshot().oneOneFiveRenameTemplate).toBeUndefined();
            expect(storage.setValue.mock.calls.length).toBe(gmWritesBeforeRemote);

            // Import bumps epoch + 1
            await ctx.services.backup.importDataWithGuard({
                data_version: 1,
                setting: { themeMode: "auto", enable115WebContextMenu: false },
            });
            const afterImport = storage.gm.get(ONE115_WEB_SETTINGS_KEY);
            expect(afterImport.epoch).toBe(1);
            expect(afterImport.seq).toBe(0);
            expect(afterImport.projection.themeMode).toBe("auto");

            // Snapshot restore also bumps epoch + 1
            await ctx.services.backup.restoreSnapshot("snap-1");
            const afterRestore = storage.gm.get(ONE115_WEB_SETTINGS_KEY);
            expect(afterRestore.epoch).toBe(2);
            expect(afterRestore.seq).toBe(0);
            expect(afterRestore.projection.themeMode).toBe("light");
        } finally {
            ctx.rootScope.dispose();
            dom.window.close();
        }
    });

    it("never writes origin IndexedDB on one115 site and hot-switches themeMode from GM bridge", async () => {
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://115.com/storage/allfiles?cid=0&mode=wangpan" });
        dom.window.matchMedia = () => /** @type {any} */ ({ matches: false, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false, media: "" });
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);

        const initialGm = {
            version: 1,
            epoch: 1,
            seq: 2,
            writerId: "javdb-tab",
            updatedAt: 50,
            writable: { enable115WebContextMenu: false },
            projection: { themeMode: "light", enableSubtitle115Upload: true },
        };
        const storage = createFullMemoryStorage({}, { [ONE115_WEB_SETTINGS_KEY]: initialGm });
        const ctx = createAppContext({
            gmRequest: vi.fn(),
            storage,
            storageMutationCoordinator: new StorageMutationCoordinator({ lockManager: null }),
            localStorage: dom.window.localStorage,
            layer: {},
            site: "one115",
            route: "other",
        });

        try {
            const nextGm = {
                ...initialGm,
                seq: 3,
                projection: { ...initialGm.projection, themeMode: "dark" },
            };
            storage.gm.set(ONE115_WEB_SETTINGS_KEY, nextGm);
            storage.emitGm(ONE115_WEB_SETTINGS_KEY, initialGm, nextGm, true);

            expect(dom.window.document.documentElement.getAttribute("data-jhs-theme")).toBe("dark");
            expect(storage.set).not.toHaveBeenCalled();
            expect(storage.setValue).not.toHaveBeenCalled();

            const settingsListenerCall = storage.listenValue.mock.calls.find(([key]) => key === ONE115_WEB_SETTINGS_KEY);
            expect(settingsListenerCall).toBeTruthy();
            const settingsListenerIndex = storage.listenValue.mock.calls.indexOf(settingsListenerCall);
            const settingsListenerHandle = storage.listenValue.mock.results[settingsListenerIndex]?.value;

            ctx.rootScope.dispose();
            expect(storage.unlistenValue).toHaveBeenCalledWith(settingsListenerHandle);
        } finally {
            ctx.rootScope.dispose();
            dom.window.close();
        }
    });

    it("keeps current dark theme on readonlyLocked (v2/corrupt GM) and resets to light only on cleared on one115 site", async () => {
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://115.com/storage/allfiles?cid=0&mode=wangpan" });
        dom.window.matchMedia = () => /** @type {any} */ ({ matches: false, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false, media: "" });
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);

        const initialGm = {
            version: 1,
            epoch: 1,
            seq: 1,
            writerId: "javdb-tab",
            updatedAt: 50,
            writable: { enable115WebContextMenu: false },
            projection: { themeMode: "dark" },
        };
        const storage = createFullMemoryStorage({}, { [ONE115_WEB_SETTINGS_KEY]: initialGm });
        const ctx = createAppContext({
            gmRequest: vi.fn(),
            storage,
            storageMutationCoordinator: new StorageMutationCoordinator({ lockManager: null }),
            localStorage: dom.window.localStorage,
            layer: {},
            site: "one115",
            route: "other",
        });

        try {
            // Prime theme to dark first
            storage.emitGm(ONE115_WEB_SETTINGS_KEY, null, initialGm, true);
            expect(dom.window.document.documentElement.getAttribute("data-jhs-theme")).toBe("dark");

            // Higher version -> readonlyLocked must preserve dark theme
            const v2Payload = { version: 2, epoch: 2, seq: 1, writable: {}, projection: { themeMode: "light" } };
            storage.gm.set(ONE115_WEB_SETTINGS_KEY, v2Payload);
            storage.emitGm(ONE115_WEB_SETTINGS_KEY, initialGm, v2Payload, true);
            expect(dom.window.document.documentElement.getAttribute("data-jhs-theme")).toBe("dark");

            // Corrupt JSON string -> readonlyLocked must preserve dark theme
            storage.gm.set(ONE115_WEB_SETTINGS_KEY, "{broken");
            storage.emitGm(ONE115_WEB_SETTINGS_KEY, v2Payload, "{broken", true);
            expect(dom.window.document.documentElement.getAttribute("data-jhs-theme")).toBe("dark");

            // Deleted key -> cleared must fall back to light
            storage.gm.delete(ONE115_WEB_SETTINGS_KEY);
            storage.emitGm(ONE115_WEB_SETTINGS_KEY, "{broken", undefined, true);
            expect(dom.window.document.documentElement.getAttribute("data-jhs-theme")).toBe("light");
            expect(storage.set).not.toHaveBeenCalled();
            expect(storage.setValue).not.toHaveBeenCalled();
        } finally {
            ctx.rootScope.dispose();
            dom.window.close();
        }
    });

    it("projects cold-start and subsequent saves cleanly when GM returns cross-realm objects", async () => {
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        dom.window.matchMedia = () => /** @type {any} */ ({ matches: false, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false, media: "" });
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);

        const storage = createFullMemoryStorage({
            data_version: 1,
            setting: { themeMode: "dark", enable115WebContextMenu: false },
        });
        /** @type {Map<string, string>} */
        const serializedGm = new Map();
        storage.getValue = vi.fn((key, fallback) => {
            if (!serializedGm.has(key)) return fallback;
            return vm.runInNewContext(`(${serializedGm.get(key)})`);
        });
        storage.setValue = vi.fn((key, value) => {
            serializedGm.set(key, JSON.stringify(value));
        });

        const ctx = createAppContext({
            gmRequest: vi.fn(),
            storage,
            storageMutationCoordinator: new StorageMutationCoordinator({ lockManager: null }),
            localStorage: dom.window.localStorage,
            layer: {},
            site: "javdb",
            route: "list",
        });

        try {
            await ctx.services.settings.load();
            const afterLoad = JSON.parse(serializedGm.get(ONE115_WEB_SETTINGS_KEY) ?? "null");
            expect(afterLoad.epoch).toBe(0);
            expect(afterLoad.seq).toBe(0);
            expect(ctx.services.one115WebSettingsBridge.readonlyLocked).toBe(false);

            await ctx.services.settings.set("enable115WebContextMenu", true);
            const afterSave = JSON.parse(serializedGm.get(ONE115_WEB_SETTINGS_KEY) ?? "null");
            expect(afterSave.epoch).toBe(0);
            expect(afterSave.seq).toBe(1);
            expect(afterSave.writable.enable115WebContextMenu).toBe(true);
            expect(ctx.services.one115WebSettingsBridge.readonlyLocked).toBe(false);
            expect(ctx.services.diagnostics.errors.filter((entry) => entry.source === "one115-web-bridge")).toEqual([]);
        } finally {
            ctx.rootScope.dispose();
            dom.window.close();
        }
    });

    it.each([
        ["corrupt JSON string", "{broken", "invalid", { rawType: "string", isNull: false, isArray: false, protoKind: "other", hasVersion: false, versionType: "undefined" }],
        ["higher version 99", { version: 99, epoch: 1, seq: 1, writable: {}, projection: {} }, "unsupported", { rawType: "object", isNull: false, isArray: false, protoKind: "object", hasVersion: true, versionType: "number" }],
    ])("records one115-web-bridge diagnostic when settings bridge is readonly-locked (%s)", async (_label, rawPayload, expectedStatus, expectedShape) => {
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        dom.window.matchMedia = () => /** @type {any} */ ({ matches: false, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false, media: "" });
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);

        const clog = { log: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
        const show = { error: vi.fn(), info: vi.fn(), ok: vi.fn() };
        const storage = createFullMemoryStorage(
            { data_version: 1, setting: { themeMode: "light", enable115WebContextMenu: false } },
            { [ONE115_WEB_SETTINGS_KEY]: rawPayload },
        );
        const ctx = createAppContext({
            createFeedback: () => ({ clog, show }),
            gmRequest: vi.fn(),
            storage,
            storageMutationCoordinator: new StorageMutationCoordinator({ lockManager: null }),
            localStorage: dom.window.localStorage,
            layer: {},
            site: "javdb",
            route: "list",
        });

        try {
            await ctx.services.settings.load();
            expect(ctx.services.one115WebSettingsBridge.readonlyLocked).toBe(true);
            expect(storage.setValue).not.toHaveBeenCalled();
            expect(storage.gm.get(ONE115_WEB_SETTINGS_KEY)).toEqual(rawPayload);
            expect(ctx.services.diagnostics.errors).toEqual(expect.arrayContaining([
                expect.objectContaining({
                    source: "one115-web-bridge",
                    message: "设置桥处于只读保护态，主站设置未写入",
                    bridgeReason: "readonly-locked",
                    diag: expect.objectContaining({
                        reason: "readonly-locked",
                        postWriteStatus: expectedStatus,
                        payloadShape: expectedShape,
                    }),
                    errorName: null,
                    errorCode: null,
                    changedKeysCount: 0,
                }),
            ]));
            expect(clog.error).toHaveBeenCalledWith("[one115-web-bridge]", {
                bridgeReason: "readonly-locked",
                reason: "readonly-locked",
                postWriteStatus: expectedStatus,
                errorName: null,
                errorCode: null,
                changedKeysCount: 0,
            });
            expect(show.error).toHaveBeenCalledTimes(1);
            expect(show.error).toHaveBeenCalledWith("115 站内设置同步未写入，请在高级与诊断查看详情", {});
        } finally {
            ctx.rootScope.dispose();
            dom.window.close();
        }
    });

    it("does not reuse stale failure diagnostic when snapshot or changedNames fails before projectFromMain and preserves one-shot iterables", async () => {
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        dom.window.matchMedia = () => /** @type {any} */ ({ matches: false, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false, media: "" });
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);

        const clog = { log: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
        const show = { error: vi.fn(), info: vi.fn(), ok: vi.fn() };
        const storage = createFullMemoryStorage(
            { data_version: 1, setting: { themeMode: "dark", enable115WebContextMenu: false } },
            {
                [ONE115_WEB_SETTINGS_KEY]: {
                    version: 1,
                    epoch: 0,
                    seq: 0,
                    writerId: "seed",
                    updatedAt: 1,
                    writable: { enable115WebContextMenu: false },
                    projection: { themeMode: "dark" },
                },
            },
        );
        const ctx = createAppContext({
            createFeedback: () => ({ clog, show }),
            gmRequest: vi.fn(),
            storage,
            storageMutationCoordinator: new StorageMutationCoordinator({ lockManager: null }),
            localStorage: dom.window.localStorage,
            layer: {},
            site: "javdb",
            route: "list",
        });

        try {
            // 1. Trigger STALE_EPOCH through the real bridge
            const baseSetValue = storage.setValue.getMockImplementation();
            storage.setValue.mockImplementationOnce((key, value) => {
                storage.gm.set(key, {
                    ...value,
                    writerId: "other-tab",
                    epoch: 5,
                    seq: 0,
                });
            });
            await ctx.services.settings.set("enable115WebContextMenu", true);
            expect(ctx.services.one115WebSettingsBridge.lastProjectDiagnostic?.reason).toBe("stale-epoch");
            expect(show.error).toHaveBeenCalledTimes(1);

            // 2. Snapshot getter throws before projectFromMain is called -> must not reuse stale-epoch diag or suppress toast
            const explodingSnapshot = {};
            Object.defineProperty(explodingSnapshot, "explode", {
                get() { throw new RangeError("snap-explode"); },
                enumerable: true,
            });
            ctx.services.settings.dispatchEvent(new CustomEvent("settings.changed", {
                detail: { names: ["enable115WebCoverHover"], snapshot: explodingSnapshot },
            }));
            expect(show.error).toHaveBeenCalledTimes(2);
            expect(ctx.services.diagnostics.errors.at(-1)).toMatchObject({
                source: "one115-web-bridge",
                message: "向 115 设置桥投影主站设置失败",
                bridgeReason: "exception",
                diag: null,
                errorName: "RangeError",
                errorCode: null,
                changedKeysCount: 1,
            });
            expect(clog.error).toHaveBeenLastCalledWith("[one115-web-bridge]", {
                bridgeReason: "exception",
                reason: null,
                postWriteStatus: null,
                errorName: "RangeError",
                errorCode: null,
                changedKeysCount: 1,
            });

            // 3. One-shot generator changedNames must not be exhausted before projectFromMain
            storage.setValue.mockImplementation(baseSetValue);
            storage.gm.set(ONE115_WEB_SETTINGS_KEY, {
                version: 1,
                epoch: 0,
                seq: 0,
                writerId: "seed",
                updatedAt: 2,
                writable: { enable115WebContextMenu: false },
                projection: { themeMode: "dark" },
            });
            function* oneShotNames() {
                yield "enable115WebContextMenu";
            }
            const oneShotIterable = Object.assign(oneShotNames(), { includes: () => false, some: () => false });
            ctx.services.settings.dispatchEvent(new CustomEvent("settings.changed", {
                detail: {
                    names: oneShotIterable,
                    snapshot: { themeMode: "dark", enable115WebContextMenu: true },
                },
            }));
            expect(ctx.services.one115WebSettingsBridge.lastProjectDiagnostic?.reason).toBe("written");
            expect(storage.gm.get(ONE115_WEB_SETTINGS_KEY).writable.enable115WebContextMenu).toBe(true);
            expect(storage.gm.get(ONE115_WEB_SETTINGS_KEY).seq).toBe(1);

            // 4. Throwing changedNames iterable must be caught inside projectMainSettings with diag: null
            const throwingIterable = {
                includes: () => false,
                some: () => false,
                [Symbol.iterator]() {
                    throw new TypeError("iter-boom");
                },
            };
            expect(() => {
                ctx.services.settings.dispatchEvent(new CustomEvent("settings.changed", {
                    detail: {
                        names: throwingIterable,
                        snapshot: { themeMode: "dark" },
                    },
                }));
            }).not.toThrow();
            expect(ctx.services.diagnostics.errors.at(-1)).toMatchObject({
                source: "one115-web-bridge",
                message: "向 115 设置桥投影主站设置失败",
                bridgeReason: "exception",
                diag: null,
                errorName: "TypeError",
                errorCode: null,
                changedKeysCount: 0,
            });
            expect(show.error).toHaveBeenCalledTimes(3);
        } finally {
            ctx.rootScope.dispose();
            dom.window.close();
        }
    });

    it("alerts via clog.error, diagnostics, and deduplicated toast on bridge failures, resets after success, and stays silent on noop or suppressed", async () => {
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        dom.window.matchMedia = () => /** @type {any} */ ({ matches: false, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false, media: "" });
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);

        const storage = createFullMemoryStorage({
            data_version: 1,
            setting: { themeMode: "dark", enable115WebContextMenu: false },
        });
        const clog = { log: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
        const show = { error: vi.fn(), info: vi.fn(), ok: vi.fn() };
        const callOrder = [];
        let mockDiag = null;
        /** @type {(snapshot: unknown, options?: Record<string, unknown>) => any} */
        let projectImpl = () => {
            mockDiag = Object.freeze({ reason: "written", epoch: 0, seq: 0, attempts: 1, postWriteStatus: "ok", errorName: null, errorCode: null });
            return { ok: true, noop: false, epoch: 0, seq: 0 };
        };
        const bridge = {
            get lastProjectDiagnostic() {
                callOrder.push("lastProjectDiagnostic");
                return mockDiag;
            },
            projectFromMain: vi.fn((snapshot, options) => {
                callOrder.push("projectFromMain");
                return projectImpl(snapshot, options);
            }),
            subscribe: vi.fn(() => () => {}),
            withRemoteApplySuppressed: vi.fn((fn) => fn()),
        };

        const ctx = createAppContext({
            createFeedback: () => ({ clog, show }),
            gmRequest: vi.fn(),
            storage,
            storageMutationCoordinator: new StorageMutationCoordinator({ lockManager: null }),
            localStorage: dom.window.localStorage,
            layer: {},
            site: "javdb",
            route: "list",
            platform: { one115WebSettingsBridge: bridge },
        });

        try {
            // Cold start succeeds silently
            await ctx.services.settings.load();
            expect(ctx.services.diagnostics.errors.filter((e) => e.source === "one115-web-bridge")).toEqual([]);
            expect(clog.error).not.toHaveBeenCalled();
            expect(show.error).not.toHaveBeenCalled();

            // First conflict alerts once across diagnostics, clog.error, and toast
            callOrder.length = 0;
            projectImpl = () => {
                mockDiag = Object.freeze({ reason: "conflict", epoch: 0, seq: 2, attempts: 3, postWriteStatus: "ok", errorName: null, errorCode: null });
                return { ok: false, reason: "conflict" };
            };
            await ctx.services.settings.set("enable115WebContextMenu", true);
            expect(callOrder[0]).toBe("projectFromMain");
            expect(callOrder[1]).toBe("lastProjectDiagnostic");
            expect(show.error).toHaveBeenCalledTimes(1);
            expect(show.error).toHaveBeenCalledWith("115 站内设置同步未写入，请在高级与诊断查看详情", {});
            expect(clog.error).toHaveBeenCalledTimes(1);
            expect(clog.error).toHaveBeenCalledWith("[one115-web-bridge]", {
                bridgeReason: "conflict",
                reason: "conflict",
                postWriteStatus: "ok",
                errorName: null,
                errorCode: null,
                changedKeysCount: 1,
            });
            expect(ctx.services.diagnostics.errors.at(-1)).toMatchObject({
                source: "one115-web-bridge",
                message: "设置桥 CAS 重试耗尽，已保留远端最新值",
                bridgeReason: "conflict",
                diag: { reason: "conflict", postWriteStatus: "ok" },
                errorName: null,
                errorCode: null,
                changedKeysCount: 1,
            });

            // Repeated conflict deduplicates toast but still records error and clog.error
            await ctx.services.settings.set("enable115WebCoverHover", true);
            expect(show.error).toHaveBeenCalledTimes(1);
            expect(clog.error).toHaveBeenCalledTimes(2);
            expect(ctx.services.diagnostics.errors).toHaveLength(2);

            // Successful write resets toast deduplication
            projectImpl = () => {
                mockDiag = Object.freeze({ reason: "written", epoch: 0, seq: 3, attempts: 1, postWriteStatus: "ok", errorName: null, errorCode: null });
                return { ok: true, noop: false, epoch: 0, seq: 3 };
            };
            await ctx.services.settings.set("enable115WebActressAvatar", true);

            // Same conflict reason after success triggers toast again
            projectImpl = () => {
                mockDiag = Object.freeze({ reason: "conflict", epoch: 0, seq: 4, attempts: 3, postWriteStatus: "ok", errorName: null, errorCode: null });
                return { ok: false, reason: "conflict" };
            };
            await ctx.services.settings.set("enable115WebActressAvatar", false);
            expect(show.error).toHaveBeenCalledTimes(2);

            // Throw after prior written must not reuse stale written diag
            mockDiag = Object.freeze({ reason: "written", epoch: 0, seq: 5, attempts: 1, postWriteStatus: "ok", errorName: null, errorCode: null });
            callOrder.length = 0;
            projectImpl = () => {
                throw Object.assign(new TypeError("boom secret"), { code: "STALE_EPOCH" });
            };
            await ctx.services.settings.set("enable115WebMenuMove", true);
            expect(callOrder[0]).toBe("projectFromMain");
            expect(callOrder[1]).toBe("lastProjectDiagnostic");
            expect(show.error).toHaveBeenCalledTimes(3);
            expect(ctx.services.diagnostics.errors.at(-1)).toMatchObject({
                source: "one115-web-bridge",
                message: "向 115 设置桥投影主站设置失败",
                bridgeReason: "stale-epoch",
                diag: null,
                errorName: "TypeError",
                errorCode: "STALE_EPOCH",
                changedKeysCount: 1,
            });
            expect(clog.error).toHaveBeenLastCalledWith("[one115-web-bridge]", {
                bridgeReason: "stale-epoch",
                reason: null,
                postWriteStatus: null,
                errorName: "TypeError",
                errorCode: "STALE_EPOCH",
                changedKeysCount: 1,
            });

            // noop and suppressed emit zero diagnostics, zero clog.error, zero toast
            const errCountBefore = ctx.services.diagnostics.errors.length;
            const clogCountBefore = clog.error.mock.calls.length;
            const toastCountBefore = show.error.mock.calls.length;
            projectImpl = () => {
                mockDiag = Object.freeze({ reason: "noop", epoch: 0, seq: 5, attempts: 0, postWriteStatus: "ok", errorName: null, errorCode: null });
                return { ok: true, noop: true };
            };
            await ctx.services.settings.set("enable115WebMenuRename", true);
            projectImpl = () => {
                mockDiag = Object.freeze({ reason: "suppressed", epoch: 0, seq: 5, attempts: 0, postWriteStatus: null, errorName: null, errorCode: null });
                return { ok: true, suppressed: true };
            };
            await ctx.services.settings.set("enable115WebMenuSubtitle", true);
            expect(ctx.services.diagnostics.errors).toHaveLength(errCountBefore);
            expect(clog.error).toHaveBeenCalledTimes(clogCountBefore);
            expect(show.error).toHaveBeenCalledTimes(toastCountBefore);
        } finally {
            ctx.rootScope.dispose();
            dom.window.close();
        }
    });

    it("syncs cross-writer writable changes regardless of event.remote flag while ignoring self-echo, unregistered organize keys, and projection", async () => {
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        dom.window.matchMedia = () => /** @type {any} */ ({ matches: false, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false, media: "" });
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);

        const initialGm = {
            version: 1,
            epoch: 0,
            seq: 1,
            writerId: "javdb-main",
            updatedAt: 100,
            writable: { enable115WebCoverHover: false, enable115WebContextMenu: false, oneOneFiveOrgTargetDir: "", oneOneFiveOrgOrder: [] },
            projection: { themeMode: "dark" },
        };
        const storage = createFullMemoryStorage(
            {
                data_version: 1,
                setting: { themeMode: "dark", enable115WebCoverHover: false },
            },
            { [ONE115_WEB_SETTINGS_KEY]: initialGm },
        );
        const ctx = createAppContext({
            gmRequest: vi.fn(),
            storage,
            storageMutationCoordinator: new StorageMutationCoordinator({ lockManager: null }),
            localStorage: dom.window.localStorage,
            layer: {},
            site: "javdb",
            route: "list",
        });

        try {
            await ctx.services.settings.load();
            const writesBefore = storage.setValue.mock.calls.length;

            // Step 1: self-echo matching the bridge writerId must be ignored
            const selfEcho = {
                ...storage.gm.get(ONE115_WEB_SETTINGS_KEY),
                seq: 2,
                writerId: ctx.services.one115WebSettingsBridge.writerId,
                writable: { ...storage.gm.get(ONE115_WEB_SETTINGS_KEY).writable, enable115WebCoverHover: true },
            };
            storage.emitGm(ONE115_WEB_SETTINGS_KEY, initialGm, selfEcho, true);
            await Promise.resolve();
            expect(ctx.services.settings.snapshot().enable115WebCoverHover).toBe(false);

            // Step 2: remote===false from a different writerId still applies without ping-pong
            const incoming = {
                version: 1,
                epoch: 0,
                seq: 2,
                writerId: "other-writer",
                updatedAt: 200,
                writable: {
                    enable115WebCoverHover: true,
                    enable115WebContextMenu: true, // not explicitly present in main snapshot yet, differs from default false
                    oneOneFiveOrgTargetDir: "/整理", // unregistered in settings-catalog.js -> must ignore
                    oneOneFiveOrgOrder: ["actor"], // unregistered in settings-catalog.js -> must ignore
                    themeMode: "light", // rogue projection -> must drop
                },
                projection: { themeMode: "light" },
            };
            storage.gm.set(ONE115_WEB_SETTINGS_KEY, incoming);
            storage.emitGm(ONE115_WEB_SETTINGS_KEY, initialGm, incoming, false);

            await vi.waitFor(() => expect(ctx.services.settings.snapshot().enable115WebCoverHover).toBe(true));
            expect(ctx.services.settings.snapshot().enable115WebContextMenu).toBe(true);
            expect(ctx.services.settings.snapshot().themeMode).toBe("dark");
            expect(Object.hasOwn(ctx.services.settings.snapshot(), "oneOneFiveOrgTargetDir")).toBe(false);
            expect(Object.hasOwn(ctx.services.settings.snapshot(), "oneOneFiveOrgOrder")).toBe(false);
            expect(storage.setValue.mock.calls.length).toBe(writesBefore);
        } finally {
            ctx.rootScope.dispose();
            dom.window.close();
        }
    });

    it("pulls remote writable changes on pageshow and visibilitychange, preserves main IDB when bridge is empty or locked, and projects translateTitle changes", async () => {
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        dom.window.matchMedia = () => /** @type {any} */ ({ matches: false, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false, media: "" });
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);

        // Empty GM bridge on first install must not overwrite main IDB
        const emptyStorage = createFullMemoryStorage({
            data_version: 1,
            setting: { themeMode: "dark", enable115WebContextMenu: true, translateTitle: "no" },
        });
        const ctx = createAppContext({
            gmRequest: vi.fn(),
            storage: emptyStorage,
            storageMutationCoordinator: new StorageMutationCoordinator({ lockManager: null }),
            localStorage: dom.window.localStorage,
            layer: {},
            site: "javdb",
            route: "list",
        });

        try {
            await ctx.services.settings.load();
            expect(ctx.services.settings.snapshot().enable115WebContextMenu).toBe(true);
            expect(emptyStorage.gm.get(ONE115_WEB_SETTINGS_KEY).writable.enable115WebContextMenu).toBe(true);
            expect(emptyStorage.gm.get(ONE115_WEB_SETTINGS_KEY).projection.translateTitle).toBe(false);

            // Turning translateTitle back on projects boolean true
            await ctx.services.settings.set("translateTitle", "yes");
            expect(emptyStorage.gm.get(ONE115_WEB_SETTINGS_KEY).projection.translateTitle).toBe(true);

            // Simulate remote 115 write missed by event listener; visibilitychange pulls it without ping-pong
            const prevGm = emptyStorage.gm.get(ONE115_WEB_SETTINGS_KEY);
            emptyStorage.gm.set(ONE115_WEB_SETTINGS_KEY, {
                ...prevGm,
                seq: prevGm.seq + 1,
                writerId: "one15-tab",
                writable: { ...prevGm.writable, enable115WebCoverHover: true },
            });
            const gmWritesBeforeVis = emptyStorage.setValue.mock.calls.length;
            Object.defineProperty(dom.window.document, "visibilityState", { value: "visible", configurable: true });
            dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange"));
            await vi.waitFor(() => expect(ctx.services.settings.snapshot().enable115WebCoverHover).toBe(true));
            expect(emptyStorage.setValue.mock.calls.length).toBe(gmWritesBeforeVis);

            // Simulate BFCache pageshow restore pulling another missed write
            const prevGm2 = emptyStorage.gm.get(ONE115_WEB_SETTINGS_KEY);
            emptyStorage.gm.set(ONE115_WEB_SETTINGS_KEY, {
                ...prevGm2,
                seq: prevGm2.seq + 1,
                writerId: "one15-tab",
                writable: { ...prevGm2.writable, enable115WebMenuMove: true },
            });
            const pageshowEvent = new dom.window.Event("pageshow");
            Object.defineProperty(pageshowEvent, "persisted", { value: true });
            dom.window.dispatchEvent(pageshowEvent);
            await vi.waitFor(() => expect(ctx.services.settings.snapshot().enable115WebMenuMove).toBe(true));
            expect(emptyStorage.setValue.mock.calls.length).toBe(gmWritesBeforeVis);

            // Locked payload during visibilitychange must not overwrite main IDB
            emptyStorage.gm.set(ONE115_WEB_SETTINGS_KEY, "{corrupt");
            dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange"));
            await new Promise((resolve) => setTimeout(resolve, 20));
            expect(ctx.services.settings.snapshot().enable115WebContextMenu).toBe(true);
            expect(emptyStorage.setValue.mock.calls.length).toBe(gmWritesBeforeVis);

            // After dispose, listeners stop pulling
            emptyStorage.gm.set(ONE115_WEB_SETTINGS_KEY, {
                ...prevGm2,
                seq: prevGm2.seq + 2,
                writerId: "one15-tab",
                writable: { ...prevGm2.writable, enable115WebMenuJump: true },
            });
            ctx.rootScope.dispose();
            dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange"));
            await new Promise((resolve) => setTimeout(resolve, 20));
            expect(ctx.services.settings.snapshot().enable115WebMenuJump).toBeUndefined();
        } finally {
            ctx.rootScope.dispose();
            dom.window.close();
        }
    });

    it("records diagnostic and clog error when pulling from GM bridge throws", async () => {
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        dom.window.matchMedia = () => /** @type {any} */ ({ matches: false, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false, media: "" });
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);

        const clog = { log: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
        const storage = createFullMemoryStorage(
            { data_version: 1, setting: { themeMode: "dark" } },
            {
                [ONE115_WEB_SETTINGS_KEY]: {
                    version: 1,
                    epoch: 0,
                    seq: 1,
                    writerId: "one15-tab",
                    updatedAt: 10,
                    writable: { enable115WebActressAvatar: true },
                    projection: { themeMode: "dark" },
                },
            },
        );
        const ctx = createAppContext({
            createFeedback: () => ({ clog, show: { error: vi.fn(), info: vi.fn(), ok: vi.fn() } }),
            gmRequest: vi.fn(),
            storage,
            storageMutationCoordinator: new StorageMutationCoordinator({ lockManager: null }),
            localStorage: dom.window.localStorage,
            layer: {},
            site: "javdb",
            route: "list",
        });

        try {
            vi.spyOn(ctx.services.one115WebSettingsBridge, "readWithStatus").mockImplementationOnce(() => {
                throw Object.assign(new Error("pull boom"), { code: "PULL_FAILED" });
            });
            await ctx.services.settings.load();
            expect(ctx.services.diagnostics.errors).toEqual(expect.arrayContaining([
                expect.objectContaining({
                    source: "one115-web-bridge",
                    errorName: "Error",
                    errorCode: "PULL_FAILED",
                }),
            ]));
            expect(clog.error).toHaveBeenCalledWith("[one115-web-bridge]", {
                action: "pull",
                errorName: "Error",
                errorCode: "PULL_FAILED",
            });
        } finally {
            ctx.rootScope.dispose();
            dom.window.close();
        }
    });

    it("preserves main IDB when bridge is invalid or unsupported at cold start, keeps unregistered organize keys in GM without polluting main IDB, and detaches pageshow on dispose", async () => {
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        dom.window.matchMedia = () => /** @type {any} */ ({ matches: false, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false, media: "" });
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);

        for (const badPayload of [
            "{broken-json",
            { version: 2, epoch: 0, seq: 1, writerId: "future", updatedAt: 1, writable: { enable115WebContextMenu: false }, projection: {} },
        ]) {
            const lockedStorage = createFullMemoryStorage(
                { data_version: 1, setting: { themeMode: "dark", enable115WebContextMenu: true } },
                { [ONE115_WEB_SETTINGS_KEY]: badPayload },
            );
            const lockedCtx = createAppContext({
                gmRequest: vi.fn(),
                storage: lockedStorage,
                storageMutationCoordinator: new StorageMutationCoordinator({ lockManager: null }),
                localStorage: dom.window.localStorage,
                layer: {},
                site: "javdb",
                route: "list",
            });
            try {
                await lockedCtx.services.settings.load();
                expect(lockedCtx.services.settings.snapshot().enable115WebContextMenu).toBe(true);
                expect(lockedStorage.setValue).not.toHaveBeenCalled();
            } finally {
                lockedCtx.rootScope.dispose();
            }
        }

        const storage = createFullMemoryStorage(
            {
                data_version: 1,
                setting: {
                    themeMode: "dark",
                    enable115WebContextMenu: false,
                    enable115WebCoverHover: false,
                },
            },
            {
                [ONE115_WEB_SETTINGS_KEY]: {
                    version: 1,
                    epoch: 0,
                    seq: 5,
                    writerId: "one15-tab",
                    updatedAt: 100,
                    writable: {
                        enable115WebContextMenu: true,
                        oneOneFiveOrgTargetDir: "/整理目录",
                        enable115OrgActorDetect: true,
                        enable115OrgKeepCode: true,
                        oneOneFiveOrgOrder: ["code", "actor"],
                    },
                    projection: { themeMode: "light" },
                },
            },
        );
        const ctx = createAppContext({
            gmRequest: vi.fn(),
            storage,
            storageMutationCoordinator: new StorageMutationCoordinator({ lockManager: null }),
            localStorage: dom.window.localStorage,
            layer: {},
            site: "javdb",
            route: "list",
        });

        try {
            await ctx.services.settings.load();
            const afterLoad = storage.gm.get(ONE115_WEB_SETTINGS_KEY);
            // Registered remote writable wins over stale main value; unregistered organize keys stay intact in GM only
            expect(ctx.services.settings.snapshot().enable115WebContextMenu).toBe(true);
            expect(afterLoad.writable.enable115WebContextMenu).toBe(true);
            expect(afterLoad.writable.oneOneFiveOrgTargetDir).toBe("/整理目录");
            expect(afterLoad.writable.enable115OrgActorDetect).toBe(true);
            expect(afterLoad.writable.enable115OrgKeepCode).toBe(true);
            expect(afterLoad.writable.oneOneFiveOrgOrder).toEqual(["code", "actor"]);
            expect(afterLoad.projection.translateTitle).toBe(true);
            for (const key of ["oneOneFiveOrgTargetDir", "enable115OrgActorDetect", "enable115OrgKeepCode", "oneOneFiveOrgOrder"]) {
                expect(Object.hasOwn(ctx.services.settings.snapshot(), key)).toBe(false);
            }

            // Hidden visibilitychange and non-persisted pageshow must not pull
            storage.gm.set(ONE115_WEB_SETTINGS_KEY, {
                ...afterLoad,
                seq: afterLoad.seq + 1,
                writerId: "one15-tab",
                writable: { ...afterLoad.writable, enable115WebCoverHover: true },
            });
            Object.defineProperty(dom.window.document, "visibilityState", { value: "hidden", configurable: true });
            dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange"));
            const nonPersisted = new dom.window.Event("pageshow");
            Object.defineProperty(nonPersisted, "persisted", { value: false });
            dom.window.dispatchEvent(nonPersisted);
            await new Promise((resolve) => setTimeout(resolve, 20));
            expect(ctx.services.settings.snapshot().enable115WebCoverHover).toBe(false);

            // Disposing detaches pageshow listener so persisted restore stops pulling
            ctx.rootScope.dispose();
            const persisted = new dom.window.Event("pageshow");
            Object.defineProperty(persisted, "persisted", { value: true });
            dom.window.dispatchEvent(persisted);
            await new Promise((resolve) => setTimeout(resolve, 20));
            expect(ctx.services.settings.snapshot().enable115WebCoverHover).toBe(false);
        } finally {
            ctx.rootScope.dispose();
            dom.window.close();
        }
    });

    it("projects cold-start snapshot once via settings.runExclusive without overwriting remote writable keys", async () => {
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        dom.window.matchMedia = () => /** @type {any} */ ({ matches: false, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false, media: "" });
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);

        const storage = createFullMemoryStorage(
            { data_version: 1, setting: { themeMode: "dark" } },
            {
                [ONE115_WEB_SETTINGS_KEY]: {
                    version: 1,
                    epoch: 0,
                    seq: 4,
                    writerId: "remote-115",
                    updatedAt: 500,
                    writable: { enable115WebMenuMove: true },
                    projection: { themeMode: "light" },
                },
            },
        );
        const ctx = createAppContext({
            gmRequest: vi.fn(),
            storage,
            storageMutationCoordinator: new StorageMutationCoordinator({ lockManager: null }),
            localStorage: dom.window.localStorage,
            layer: {},
            site: "javdb",
            route: "list",
        });

        try {
            await ctx.services.settings.runExclusive(async () => {});
            const projected = storage.gm.get(ONE115_WEB_SETTINGS_KEY);
            expect(projected.epoch).toBe(0);
            expect(projected.projection.themeMode).toBe("dark");
            expect(projected.writable.enable115WebMenuMove).toBe(true);
        } finally {
            ctx.rootScope.dispose();
            dom.window.close();
        }
    });

    it("projects default enableSubtitle115Upload===true for sparse main setting on load, runExclusive, and normal save without overwriting 115 writable or bumping epoch", async () => {
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        dom.window.matchMedia = () => /** @type {any} */ ({ matches: false, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false, media: "" });
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);

        const storage = createFullMemoryStorage(
            { data_version: 1, setting: {} },
            {
                [ONE115_WEB_SETTINGS_KEY]: {
                    version: 1,
                    epoch: 0,
                    seq: 2,
                    writerId: "remote-115",
                    updatedAt: 500,
                    writable: { enable115WebMenuMove: true },
                    projection: { themeMode: "light" },
                },
            },
        );
        const ctxLoad = createAppContext({
            gmRequest: vi.fn(),
            storage,
            storageMutationCoordinator: new StorageMutationCoordinator({ lockManager: null }),
            localStorage: dom.window.localStorage,
            layer: {},
            site: "javdb",
            route: "list",
        });

        try {
            // Cold start via load()
            await ctxLoad.services.settings.load();
            const afterLoad = storage.gm.get(ONE115_WEB_SETTINGS_KEY);
            expect(afterLoad.epoch).toBe(0);
            expect(afterLoad.projection.enableSubtitle115Upload).toBe(true);
            expect(afterLoad.writable.enable115WebMenuMove).toBe(true);

            // Regular save with sparse setting keeps enableSubtitle115Upload===true
            await ctxLoad.services.settings.set("themeMode", "dark");
            const afterSave = storage.gm.get(ONE115_WEB_SETTINGS_KEY);
            expect(afterSave.epoch).toBe(0);
            expect(afterSave.projection.enableSubtitle115Upload).toBe(true);
            expect(afterSave.writable.enable115WebMenuMove).toBe(true);

            // Read on 115 side via createReadonlySettingsProxy
            const webBridge = new One115WebSettingsBridge({ storage, writerId: "one115-tab" });
            const webProxy = createReadonlySettingsProxy(webBridge);
            expect(webProxy.snapshot().enableSubtitle115Upload).toBe(true);
            webProxy.dispose();
        } finally {
            ctxLoad.rootScope.dispose();
        }

        // Cold start via runExclusive() on sparse setting
        const storage2 = createFullMemoryStorage(
            { data_version: 1, setting: {} },
            {
                [ONE115_WEB_SETTINGS_KEY]: {
                    version: 1,
                    epoch: 0,
                    seq: 1,
                    writerId: "remote-115",
                    updatedAt: 500,
                    writable: { enable115WebActressAvatar: true },
                    projection: {},
                },
            },
        );
        const ctxExec = createAppContext({
            gmRequest: vi.fn(),
            storage: storage2,
            storageMutationCoordinator: new StorageMutationCoordinator({ lockManager: null }),
            localStorage: dom.window.localStorage,
            layer: {},
            site: "javdb",
            route: "list",
        });
        try {
            await ctxExec.services.settings.runExclusive(async () => {});
            const afterExec = storage2.gm.get(ONE115_WEB_SETTINGS_KEY);
            expect(afterExec.epoch).toBe(0);
            expect(afterExec.projection.enableSubtitle115Upload).toBe(true);
            expect(afterExec.writable.enable115WebActressAvatar).toBe(true);
        } finally {
            ctxExec.rootScope.dispose();
            dom.window.close();
        }
    });

    it("preserves explicit enableSubtitle115Upload===false when saved on main origin", async () => {
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        dom.window.matchMedia = () => /** @type {any} */ ({ matches: false, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false, media: "" });
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);

        const storage = createFullMemoryStorage({ data_version: 1, setting: {} });
        const ctx = createAppContext({
            gmRequest: vi.fn(),
            storage,
            storageMutationCoordinator: new StorageMutationCoordinator({ lockManager: null }),
            localStorage: dom.window.localStorage,
            layer: {},
            site: "javdb",
            route: "list",
        });
        try {
            await ctx.services.settings.load();
            expect(storage.gm.get(ONE115_WEB_SETTINGS_KEY).projection.enableSubtitle115Upload).toBe(true);

            await ctx.services.settings.set("enableSubtitle115Upload", false);
            expect(storage.gm.get(ONE115_WEB_SETTINGS_KEY).projection.enableSubtitle115Upload).toBe(false);
        } finally {
            ctx.rootScope.dispose();
            dom.window.close();
        }
    });
});

describe("subtitle-workspace-manifest on one115 / other", () => {
    it("declares one115 site and other route, mounts with read-only GM proxy, receives settings.changed, and disposes cleanly", async () => {
        expect(subtitleWorkspaceManifest.sites).toContain("one115");
        expect(subtitleWorkspaceManifest.routes).toContain("other");

        const storage = createFullMemoryStorage({}, {
            [ONE115_WEB_SETTINGS_KEY]: {
                version: 1,
                epoch: 0,
                seq: 1,
                writerId: "main",
                updatedAt: 10,
                writable: {},
                projection: { enableSubtitle115Upload: true, oneOneFiveSubtitleLangSuffix: ".chs" },
            },
        });
        const bridge = new One115WebSettingsBridge({ storage, writerId: "one115-tab" });
        const scope = new LifecycleScope("subtitle-one115");

        const deps = {
            [PORT.style]: { register: vi.fn(() => () => {}) },
            [SERVICE.subtitle]: { search: {}, upload: { availability: () => "", resolveTargets: () => [] } },
            [SERVICE.dialog]: { open: vi.fn(), close: vi.fn() },
            [SERVICE.domUi]: { jquery: (v) => v },
            [SERVICE.offline]: { match: {}, webSettingsBridge: bridge },
            [SERVICE.settings]: { snapshot: () => ({ enableSubtitle115Upload: false }) },
        };

        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://115.com/storage/allfiles?cid=0&mode=wangpan" });
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);
        try {
            const activated = await subtitleWorkspaceManifest.activate(deps, {
                site: "one115",
                route: "other",
                scope,
            });
            expect(typeof activated.commands["subtitle.open"]).toBe("function");
            expect(storage.listenValue).toHaveBeenCalledOnce();

            // Disposal unsubscribes GM bridge listener cleanly
            scope.dispose();
            expect(storage.unlistenValue).toHaveBeenCalledOnce();
        } finally {
            scope.dispose();
            dom.window.close();
        }
    });

    it("fails closed on one115 when webSettingsBridge is missing instead of falling back to empty-DB SettingsService", async () => {
        const scope = new LifecycleScope("subtitle-missing-bridge");
        const deps = {
            [PORT.style]: { register: vi.fn(() => () => {}) },
            [SERVICE.subtitle]: { search: {}, upload: {} },
            [SERVICE.dialog]: { open: vi.fn(), close: vi.fn() },
            [SERVICE.domUi]: { jquery: (v) => v },
            [SERVICE.offline]: { match: {} },
            [SERVICE.settings]: { snapshot: () => ({ enableSubtitle115Upload: false }) },
        };

        await expect(subtitleWorkspaceManifest.activate(deps, {
            site: "one115",
            route: "other",
            scope,
        })).rejects.toThrow();
        scope.dispose();
    });

    it("propagates live settings.changed events through the read-only proxy without touching origin IndexedDB", () => {
        const storage = createFullMemoryStorage({}, {
            [ONE115_WEB_SETTINGS_KEY]: {
                version: 1,
                epoch: 0,
                seq: 1,
                writerId: "main",
                updatedAt: 10,
                writable: {},
                projection: { enableSubtitle115Upload: true, oneOneFiveSubtitleLangSuffix: ".chs" },
            },
        });
        const bridge = new One115WebSettingsBridge({ storage, writerId: "one115-tab" });
        const proxy = createReadonlySettingsProxy(bridge);
        const scope = new LifecycleScope("proxy-listener");
        const onChanged = vi.fn();
        scope.listen(proxy, "settings.changed", onChanged);

        expect(proxy.snapshot().enableSubtitle115Upload).toBe(true);
        expect(ONE115_WEB_READONLY_PROJECTION_KEYS).toContain("enableSubtitle115Upload");

        const prev = storage.gm.get(ONE115_WEB_SETTINGS_KEY);
        const next = { ...prev, seq: 2, projection: { ...prev.projection, enableSubtitle115Upload: false } };
        storage.gm.set(ONE115_WEB_SETTINGS_KEY, next);
        storage.emitGm(ONE115_WEB_SETTINGS_KEY, prev, next, true);

        expect(onChanged).toHaveBeenCalledTimes(1);
        expect(proxy.snapshot().enableSubtitle115Upload).toBe(false);
        expect(storage.set).not.toHaveBeenCalled();

        scope.dispose();
        proxy.dispose();
        expect(storage.unlistenValue).toHaveBeenCalledOnce();
    });
});
