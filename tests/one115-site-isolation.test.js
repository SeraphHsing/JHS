// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyOne15Frame, detectSite } from "../src/core/site-context.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { SettingsEffectsController } from "../src/features/system/settings-effects-controller.js";

const seam = vi.hoisted(() => ({
    createStorageAdapter: vi.fn(),
    applyThemeMode: vi.fn(),
    syncSlotReserve: vi.fn(),
    injectCoreCss: vi.fn(),
    runDataMigrations: vi.fn(),
    migrateLegacy: vi.fn(),
    initWebDav: vi.fn(),
    loggerShow: vi.fn(),
    loggerRuntimeCalls: 0,
    contextCreated: vi.fn(),
    capturedFeedback: null,
}));

vi.mock("../src/platform/userscript/indexeddb-storage-adapter.js", async (original) => ({
    ...await original(),
    createUserscriptStorageAdapter: seam.createStorageAdapter,
}));
vi.mock("../src/platform/browser/resource-loader.js", () => ({ importVendorStyles() {}, importResource() {} }));
vi.mock("../src/platform/userscript/vendor-runtime.js", () => ({ getVendorRuntime: () => ({ layer: { open() {}, close() {} }, localforage: {} }) }));
vi.mock("../src/core/theme.js", async (original) => ({
    ...await original(),
    initializeThemeRuntime() {},
    applyThemeMode: seam.applyThemeMode,
}));
vi.mock("../src/core/css-injection.js", async (original) => {
    const mod = await original();
    return {
        ...mod,
        injectCoreCss: (...args) => { seam.injectCoreCss(...args); return mod.injectCoreCss(...args); },
        syncCardMatchSlotReserve: (...args) => { seam.syncSlotReserve(...args); return mod.syncCardMatchSlotReserve(...args); },
    };
});
vi.mock("../src/core/migration.js", async (original) => ({
    ...await original(),
    assertSupportedDataVersion: async () => {},
    runDataMigrations: seam.runDataMigrations,
}));
vi.mock("../src/core/logger.js", () => ({
    initializeLoggerRuntime: () => {
        seam.loggerRuntimeCalls += 1;
        return {
            clog: {
                log() {}, warn() {}, debug() {}, error() {},
                show: seam.loggerShow,
                hide() {},
            },
            show: { info() {}, error() {}, ok() {} },
            loading() { return { close() {} }; },
            showImageViewer() {},
            ImageHoverPreview: class {},
        };
    },
}));
vi.mock("../src/core/ui-primitives.js", async (original) => ({ ...await original(), initializeUiAccessibility() {} }));
vi.mock("../src/app/compatibility-facade.js", () => ({ attachCompatibilityFacade() {} }));
vi.mock("../src/features/catalog.js", () => ({ featureManifests: [] }));
vi.mock("../src/app/integration-catalog.js", () => ({ integrationManifests: [] }));
vi.mock("../src/app/create-app-context.js", () => ({
    createAppContext: (runtime) => {
        seam.contextCreated();
        const scope = new LifecycleScope("test-one115-bootstrap");
        seam.capturedFeedback = runtime.createFeedback(scope);
        return {
            rootScope: scope,
            feedback: seam.capturedFeedback,
            services: {
                domUi: { isMobileMode: () => false },
                clipboard: { copyText: vi.fn() },
                dialog: {},
                backgroundWork: { markReady: vi.fn() },
                settings: {
                    snapshot: () => ({ themeMode: "light", enable115Match: true, enableClog: "yes" }),
                    load: async () => {},
                    runExclusive: async (fn) => fn(),
                },
                credential: {
                    migrateLegacy: seam.migrateLegacy,
                    validateLegacyCleanup: async () => ({}),
                    cleanupLegacyPageStorage: async () => {},
                },
                storage: {},
                state: { recoverPendingTransactionWithoutLock: async () => {} },
                keywordRules: { getReviewKeywordsWithoutLock: async () => {} },
                webdavSync: { initializeStoreWithoutLock: seam.initWebDav },
                profile: { start() {} },
                styles: { register: () => () => {} },
                diagnostics: { setBrowserMetadata() {} },
            },
            registries: {
                integrations: { register() {} },
                features: { register() {}, runtimeLookup: { getBean: () => undefined }, start: async () => {}, scheduleIdle() {} },
            },
        };
    },
}));

import { bootstrapJhs } from "../src/app/bootstrap.js";

beforeEach(() => {
    vi.clearAllMocks();
    seam.loggerRuntimeCalls = 0;
    seam.capturedFeedback = null;
    vi.stubGlobal("localStorage", globalThis.jsdom.window.localStorage);
    vi.stubGlobal("unsafeWindow", {});
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("data-jhs-theme");
    document.documentElement.removeAttribute("data-jhs-card-match-slot");
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("115.com site detection, frame classification and isolation", () => {
    it("declares @match entries for 115.com and www.115.com in src/main.js", () => {
        const mainSource = readFileSync(path.resolve("src/main.js"), "utf8");
        expect(mainSource).toContain("// @match        https://115.com/*");
        expect(mainSource).toContain("// @match        https://www.115.com/*");
        expect(mainSource).toContain("// @grant        GM_openInTab");
        expect(mainSource).not.toMatch(/javxy/i);
    });

    it("detects only exact 115.com and www.115.com hostnames", () => {
        expect(detectSite("https://115.com/storage/allfiles?cid=0")).toMatchObject({ site: "one115", isOne15: true });
        expect(detectSite("https://www.115.com/?cid=0")).toMatchObject({ site: "one115", isOne15: true });
        expect(detectSite("https://lixian.115.com/")).toMatchObject({ site: "unknown", isOne15: false });
        expect(detectSite("https://my.115.com/")).toMatchObject({ site: "unknown", isOne15: false });
        expect(detectSite("https://javdb.com/")).toMatchObject({ site: "javdb", isOne15: false });
    });

    it("classifies 115 frame roles safely and treats thrown frameElement/top as ignored-frame", () => {
        const topWin = {};
        topWin.top = topWin;
        expect(classifyOne15Frame(topWin, { querySelector: () => null })).toBe("spa-top");
        expect(classifyOne15Frame(topWin, { querySelector: (sel) => (sel === 'iframe[rel="wangpan"]' ? {} : null) })).toBe("shell-top");

        const wangpanFrame = {
            top: topWin,
            frameElement: { getAttribute: (name) => (name === "rel" ? "wangpan" : null) },
        };
        expect(classifyOne15Frame(wangpanFrame, document)).toBe("content-frame");

        const otherFrame = {
            top: topWin,
            frameElement: { getAttribute: () => "ads" },
        };
        expect(classifyOne15Frame(otherFrame, document)).toBe("ignored-frame");

        const throwingFrame = {};
        Object.defineProperty(throwingFrame, "top", { value: topWin });
        Object.defineProperty(throwingFrame, "frameElement", { get() { throw new DOMException("Blocked", "SecurityError"); } });
        expect(classifyOne15Frame(throwingFrame, document)).toBe("ignored-frame");

        const throwingTop = {};
        Object.defineProperty(throwingTop, "top", { get() { throw new DOMException("Blocked", "SecurityError"); } });
        expect(classifyOne15Frame(throwingTop, document)).toBe("ignored-frame");
    });

    it("exits before createUserscriptStorageAdapter on ignored-frame and throwing frameElement", async () => {
        const prevTop = Object.getOwnPropertyDescriptor(window, "top");
        const prevFrame = Object.getOwnPropertyDescriptor(window, "frameElement");
        Object.defineProperty(window, "top", { value: {}, configurable: true });
        Object.defineProperty(window, "frameElement", { get() { throw new Error("cross-origin"); }, configurable: true });
        try {
            const result = await bootstrapJhs({ location: new URL("https://115.com/storage/allfiles?cid=0") });
            expect(result).toBeNull();
            expect(seam.createStorageAdapter).not.toHaveBeenCalled();
            expect(seam.contextCreated).not.toHaveBeenCalled();
            expect(seam.injectCoreCss).not.toHaveBeenCalled();
            expect(seam.applyThemeMode).not.toHaveBeenCalled();
        } finally {
            if (prevTop) Object.defineProperty(window, "top", prevTop);
            if (prevFrame) Object.defineProperty(window, "frameElement", prevFrame);
        }
    });

    it("skips migrations, webdav, slot reserve, layout css, auto-show logger and empty-DB theme overwrite on 115.com", async () => {
        const prevTop = Object.getOwnPropertyDescriptor(window, "top");
        const prevFrame = Object.getOwnPropertyDescriptor(window, "frameElement");
        Object.defineProperty(window, "top", { value: window, configurable: true });
        Object.defineProperty(window, "frameElement", { value: null, configurable: true });

        const gmValues = new Map([
            ["jhs_one115_web_settings_v1", { version: 1, epoch: 1, seq: 1, writable: {}, projection: { themeMode: "dark" } }],
        ]);
        const gmGetValue = vi.fn((key) => gmValues.get(key));
        const gmSetValue = vi.fn();
        vi.stubGlobal("GM_getValue", gmGetValue);
        vi.stubGlobal("GM_setValue", gmSetValue);

        const storageGet = vi.fn(async () => ({ themeMode: "light" }));
        const storageSet = vi.fn(async () => {});
        const registeredStyleIds = [];
        try {
            await bootstrapJhs({
                location: new URL("https://115.com/storage/allfiles?cid=0&mode=wangpan"),
                bundledStyles: true,
                storage: { get: storageGet, set: storageSet, getValue: gmGetValue, setValue: gmSetValue },
            });

            // Applied dark theme from GM bridge and never overwritten by empty-DB light theme.
            expect(seam.applyThemeMode).toHaveBeenCalledWith("dark");
            expect(seam.applyThemeMode).not.toHaveBeenCalledWith("light");
            expect(gmSetValue).not.toHaveBeenCalled();
            expect(storageSet).not.toHaveBeenCalled();
            expect(storageGet).not.toHaveBeenCalledWith("setting");

            // Skipped migrations, credential migrate, webdav, slot reserve.
            expect(seam.runDataMigrations).not.toHaveBeenCalled();
            expect(seam.migrateLegacy).not.toHaveBeenCalled();
            expect(seam.initWebDav).not.toHaveBeenCalled();
            expect(seam.syncSlotReserve).not.toHaveBeenCalled();

            // Auto-show suppressed on logger wrapper.
            seam.capturedFeedback.clog.show();
            expect(seam.loggerShow).not.toHaveBeenCalled();

            // injectCoreCss skipped jhs-core-layout while preserving theme & ui primitives.
            const { injectCoreCss } = await import("../src/core/css-injection.js");
            injectCoreCss({ register: (id) => { registeredStyleIds.push(id); return () => {}; } });
            expect(registeredStyleIds).toContain("jhs-core-theme");
            expect(registeredStyleIds).toContain("jhs-ui-primitives");
            expect(registeredStyleIds).not.toContain("jhs-core-layout");
            expect(registeredStyleIds).not.toContain("jhs-host-javdb");
            expect(registeredStyleIds).not.toContain("jhs-host-javbus");
        } finally {
            if (prevTop) Object.defineProperty(window, "top", prevTop);
            if (prevFrame) Object.defineProperty(window, "frameElement", prevFrame);
        }
    });

    it.each([
        ["higher version", { version: 2, projection: { themeMode: "dark" } }],
        ["invalid JSON string", "{invalid-json"],
        ["missing version object", { projection: { themeMode: "dark" } }],
    ])("ignores %s GM theme records without overwriting GM or IDB", async (_label, badRecord) => {
        const prevTop = Object.getOwnPropertyDescriptor(window, "top");
        const prevFrame = Object.getOwnPropertyDescriptor(window, "frameElement");
        Object.defineProperty(window, "top", { value: window, configurable: true });
        Object.defineProperty(window, "frameElement", { value: null, configurable: true });

        const gmGetValue = vi.fn(() => badRecord);
        const gmSetValue = vi.fn();
        const storageGet = vi.fn(async () => null);
        const storageSet = vi.fn(async () => {});
        vi.stubGlobal("GM_getValue", gmGetValue);
        vi.stubGlobal("GM_setValue", gmSetValue);
        try {
            await expect(bootstrapJhs({
                location: new URL("https://115.com/storage/allfiles?cid=0"),
                bundledStyles: true,
                storage: { get: storageGet, set: storageSet, getValue: gmGetValue, setValue: gmSetValue },
            })).resolves.toBeTruthy();
            expect(seam.applyThemeMode).not.toHaveBeenCalled();
            expect(gmSetValue).not.toHaveBeenCalled();
            expect(storageSet).not.toHaveBeenCalled();
        } finally {
            if (prevTop) Object.defineProperty(window, "top", prevTop);
            if (prevFrame) Object.defineProperty(window, "frameElement", prevFrame);
        }
    });

    it("restricts SettingsEffectsController to themeMode hot switch on one115", () => {
        const settings = Object.assign(new EventTarget(), {
            value: { themeMode: "light", enableClog: "yes", enable115Match: true, containerWidth: 90 },
            snapshot() { return { ...this.value }; },
        });
        const applyLayout = vi.fn(async () => {});
        const applyTheme = vi.fn();
        const syncSlotReserve = vi.fn();
        const logger = { show: vi.fn(), hide: vi.fn() };
        const scope = new LifecycleScope("one115-effects-test");

        const controller = new SettingsEffectsController({
            site: "one115",
            settings,
            imageLayout: null,
            hostAdapter: null,
            diagnostics: { recordError: vi.fn() },
            logger,
            scope,
            applyLayout,
            applyTheme,
            syncSlotReserve,
        });
        controller.start();
        expect(logger.show).not.toHaveBeenCalled();
        expect(syncSlotReserve).not.toHaveBeenCalled();
        expect(applyLayout).not.toHaveBeenCalled();

        settings.value.enableClog = "no";
        settings.value.enable115Match = false;
        settings.value.containerWidth = 80;
        const unrelated = new Event("settings.changed");
        Object.defineProperty(unrelated, "detail", { value: { names: ["enableClog", "enable115Match", "containerWidth"] } });
        settings.dispatchEvent(unrelated);
        expect(logger.hide).not.toHaveBeenCalled();
        expect(syncSlotReserve).not.toHaveBeenCalled();
        expect(applyLayout).not.toHaveBeenCalled();

        settings.value.themeMode = "dark";
        const themeEvt = new Event("settings.changed");
        Object.defineProperty(themeEvt, "detail", { value: { names: ["themeMode"] } });
        settings.dispatchEvent(themeEvt);
        expect(applyTheme).toHaveBeenCalledWith("dark");
        scope.dispose();
    });
});
