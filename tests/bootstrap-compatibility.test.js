import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { attachCompatibilityFacade } from "../src/app/compatibility-facade.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";

describe("bootstrap compatibility P0", () => {
    it("compatibility facade rejects when clog is missing", () => {
        expect(() => attachCompatibilityFacade({
            pluginManager: {}, utils: {}, stateService: {}, jhsEventBus: {},
            show: () => {}, loading: () => {},
        }, {})).toThrow(/Compatibility facade is missing clog/);
    });

    it("copies logger runtime values into the target instead of reading globalThis", () => {
        const clog = { log() {} };
        const show = { ok() {}, error() {}, info() {} };
        const loading = () => ({ close() {} });
        const target = {};
        attachCompatibilityFacade({ pluginManager: {}, utils: {}, stateService: {}, jhsEventBus: {}, clog, show, loading }, target);
        expect(target.clog).toBe(clog);
        expect(target.show).toBe(show);
        expect(target.loading).toBe(loading);
    });

    it("exposes clog synchronously before compatibility attach", async () => {
        vi.resetModules();
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        const scope = new LifecycleScope("test-logger-runtime");
        const previous = {
            window: globalThis.window,
            document: globalThis.document,
            localStorage: globalThis.localStorage,
            unsafeWindow: globalThis.unsafeWindow,
        };
        globalThis.window = dom.window;
        globalThis.document = dom.window.document;
        globalThis.localStorage = dom.window.localStorage;
        globalThis.unsafeWindow = dom.window;
        try {
            const { initializeLoggerRuntime } = await import("../src/core/logger.js?test=" + Date.now());
            const runtime = initializeLoggerRuntime(scope, { clogMsgCount: 2000 });
            expect(Object.isFrozen(runtime)).toBe(true);
            expect(dom.window.clog).toBeUndefined();
            expect(dom.window.show).toBeUndefined();
            expect(dom.window.loading).toBeUndefined();
            expect(typeof runtime.clog.log).toBe("function");
            expect(runtime.show?.error).toBeTypeOf("function");
            expect(typeof runtime.loading).toBe("function");
            const handle = runtime.loading(), overlay = dom.window.document.querySelector(".loading-container");
            expect(overlay?.getAttribute("role")).toBe("status");
            expect(overlay?.getAttribute("aria-live")).toBe("polite");
            expect(overlay?.getAttribute("aria-busy")).toBe("true");
            expect(overlay?.getAttribute("aria-label")).toBe("处理中");
            handle.close();
            expect(dom.window.document.querySelector(".loading-container")).toBeNull();
        } finally {
            globalThis.window = previous.window;
            globalThis.document = previous.document;
            globalThis.localStorage = previous.localStorage;
            globalThis.unsafeWindow = previous.unsafeWindow;
            scope.dispose();
        }
    });

    it("does not depend on async storage hydration to create clog", async () => {
        vi.resetModules();
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        const scope = new LifecycleScope("test-logger-no-storage");
        const previous = {
            window: globalThis.window,
            document: globalThis.document,
            localStorage: globalThis.localStorage,
            unsafeWindow: globalThis.unsafeWindow,
            storageManager: globalThis.storageManager,
        };
        globalThis.window = dom.window;
        globalThis.document = dom.window.document;
        globalThis.localStorage = dom.window.localStorage;
        globalThis.unsafeWindow = dom.window;
        const getSetting = vi.fn(() => new Promise(() => {}));
        globalThis.storageManager = { getSetting };
        try {
            const { initializeLoggerRuntime } = await import("../src/core/logger.js?no-storage=" + Date.now());
            const runtime = initializeLoggerRuntime(scope, { clogMsgCount: 2000 });
            expect(runtime.clog).toBeTruthy();
            expect(getSetting).not.toHaveBeenCalled();
        } finally {
            globalThis.window = previous.window;
            globalThis.document = previous.document;
            globalThis.localStorage = previous.localStorage;
            globalThis.unsafeWindow = previous.unsafeWindow;
            globalThis.storageManager = previous.storageManager;
            scope.dispose();
        }
    });

    it("synchronizes data-jhs-card-match-slot on root before injectCoreCss runs", async () => {
        for (const [enabled, expectedAttr] of [[true, "on"], [false, null]]) {
            vi.resetModules();
            const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
            const scope = new LifecycleScope("test-bootstrap-slot-reserve");
            const previous = {
                window: globalThis.window,
                document: globalThis.document,
                localStorage: globalThis.localStorage,
                unsafeWindow: globalThis.unsafeWindow,
            };
            globalThis.window = dom.window;
            globalThis.document = dom.window.document;
            globalThis.localStorage = dom.window.localStorage;
            globalThis.unsafeWindow = dom.window;
            let attrAtInjectCoreCss = "unset";
            const register = vi.fn((id) => {
                if (id === "jhs-ui-primitives") {
                    attrAtInjectCoreCss = dom.window.document.documentElement.getAttribute("data-jhs-card-match-slot");
                }
                return () => {};
            });
            vi.doMock("../src/platform/browser/resource-loader.js", () => ({ importVendorStyles() {} }));
            vi.doMock("../src/platform/userscript/vendor-runtime.js", () => ({ getVendorRuntime: () => ({ layer: { open() {}, close() {} } }) }));
            vi.doMock("../src/core/migration.js", async (original) => ({ ...await original(), assertSupportedDataVersion: async () => {}, runDataMigrations: async () => {} }));
            vi.doMock("../src/core/theme.js", async (original) => ({ ...await original(), initializeThemeRuntime() {} }));
            vi.doMock("../src/core/ui-primitives.js", async (original) => ({ ...await original(), initializeUiAccessibility() {} }));
            vi.doMock("../src/features/catalog.js", () => ({ featureManifests: [] }));
            vi.doMock("../src/app/integration-catalog.js", () => ({ integrationManifests: [] }));
            vi.doMock("../src/app/create-app-context.js", () => ({
                createAppContext: () => ({
                    rootScope: scope,
                    feedback: { clog: {}, show: { info() {}, error() {} }, loading() {} },
                    services: {
                        domUi: { isMobileMode: () => false },
                        clipboard: { copyText: vi.fn() },
                        dialog: {},
                        backgroundWork: { markReady: vi.fn() },
                        settings: { snapshot: () => ({ enable115Match: enabled, themeMode: "light" }), load: async () => {}, runExclusive: async (fn) => fn() },
                        credential: { migrateLegacy: async () => ({ issues: [] }), validateLegacyCleanup: async () => ({}), cleanupLegacyPageStorage: async () => {} },
                        storage: {},
                        state: { recoverPendingTransactionWithoutLock: async () => {} },
                        keywordRules: { getReviewKeywordsWithoutLock: async () => {} },
                        profile: { start() {} },
                        styles: { register },
                        diagnostics: { setBrowserMetadata() {} },
                    },
                    registries: {
                        integrations: { register() {} },
                        features: { register() {}, runtimeLookup: { getBean: () => undefined }, start: async () => {}, scheduleIdle() {} },
                    },
                }),
            }));
            try {
                const { bootstrapJhs } = await import("../src/app/bootstrap.js?slot-reserve=" + enabled);
                await bootstrapJhs({
                    headless: true,
                    remote: true,
                    bundledStyles: true,
                    location: new URL("https://javdb.com/"),
                    storage: { get: async () => ({}), set: async () => {} },
                    platform: {
                        settings: { snapshot: () => ({ enable115Match: enabled, themeMode: "light" }) },
                        storage: { get: async () => ({}), set: async () => {} },
                        javdbHost: { detectRoute: () => "list" },
                    },
                });
                expect(attrAtInjectCoreCss).toBe(expectedAttr);
                expect(dom.window.document.documentElement.getAttribute("data-jhs-card-match-slot")).toBe(expectedAttr);
            } finally {
                vi.doUnmock("../src/platform/browser/resource-loader.js");
                vi.doUnmock("../src/platform/userscript/vendor-runtime.js");
                vi.doUnmock("../src/core/migration.js");
                vi.doUnmock("../src/core/theme.js");
                vi.doUnmock("../src/core/ui-primitives.js");
                vi.doUnmock("../src/features/catalog.js");
                vi.doUnmock("../src/app/integration-catalog.js");
                vi.doUnmock("../src/app/create-app-context.js");
                vi.resetModules();
                globalThis.window = previous.window;
                globalThis.document = previous.document;
                globalThis.localStorage = previous.localStorage;
                globalThis.unsafeWindow = previous.unsafeWindow;
                scope.dispose();
            }
        }
    });

    it("forwards options and defaults to {} in services.notifications.info while returning ToastHandle", async () => {
        vi.resetModules();
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        dom.window.matchMedia ||= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
        const previous = {
            window: globalThis.window,
            document: globalThis.document,
            localStorage: globalThis.localStorage,
        };
        globalThis.window = dom.window;
        globalThis.document = dom.window.document;
        globalThis.localStorage = dom.window.localStorage;
        let context;
        try {
            const [{ createAppContext }, { IndexedDbStorageAdapter }, { StorageService }] = await Promise.all([
                import("../src/app/create-app-context.js?notifications-info=" + Date.now()),
                import("../src/platform/userscript/indexeddb-storage-adapter.js"),
                import("../src/services/storage-service.js"),
            ]);
            const values = new Map([["setting", {}]]);
            const forage = {
                getItem: async (key) => values.get(key),
                setItem: async (key, value) => { values.set(key, value); },
                removeItem: async (key) => { values.delete(key); },
                keys: async () => [...values.keys()],
            };
            const storage = new StorageService(new IndexedDbStorageAdapter(forage, dom.window.localStorage, (_key, fallback) => fallback, vi.fn()));
            const toastHandle = { showToast: vi.fn(), closeShow: vi.fn() };
            const info = vi.fn(() => toastHandle);
            context = createAppContext({
                gmRequest: vi.fn(),
                storage,
                localStorage: dom.window.localStorage,
                layer: {},
                createFeedback: () => ({ clog: console, show: { info, error: vi.fn(), ok: vi.fn() } }),
            });

            const customOptions = { duration: 10_000, close: true };
            const handleWithOptions = context.services.notifications.info("115 请求受限或响应异常，已暂停自动匹配 30 秒", customOptions);
            expect(info).toHaveBeenNthCalledWith(1, "115 请求受限或响应异常，已暂停自动匹配 30 秒", customOptions);
            expect(handleWithOptions).toBe(toastHandle);

            const handleDefault = context.services.notifications.info("常规提示");
            expect(info).toHaveBeenNthCalledWith(2, "常规提示", {});
            expect(handleDefault).toBe(toastHandle);
        } finally {
            context?.rootScope.dispose();
            globalThis.window = previous.window;
            globalThis.document = previous.document;
            globalThis.localStorage = previous.localStorage;
        }
    }, 15_000);

    it("degrades silently when window.sessionStorage throws in one115SessionStore", async () => {
        vi.resetModules();
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        dom.window.matchMedia ||= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
        const getItem = vi.fn(() => { throw new Error("storage disabled"); });
        const setItem = vi.fn(() => { throw new Error("quota exceeded"); });
        const removeItem = vi.fn(() => { throw new Error("remove denied"); });
        Object.defineProperty(dom.window, "sessionStorage", {
            configurable: true,
            value: { getItem, setItem, removeItem },
        });
        const previous = {
            window: globalThis.window,
            document: globalThis.document,
            localStorage: globalThis.localStorage,
        };
        globalThis.window = dom.window;
        globalThis.document = dom.window.document;
        globalThis.localStorage = dom.window.localStorage;
        let context;
        try {
            const [{ createAppContext }, { IndexedDbStorageAdapter }, { StorageService }] = await Promise.all([
                import("../src/app/create-app-context.js?session-store-error=" + Date.now()),
                import("../src/platform/userscript/indexeddb-storage-adapter.js"),
                import("../src/services/storage-service.js"),
            ]);
            const values = new Map([["setting", {}]]);
            const forage = {
                getItem: async (key) => values.get(key),
                setItem: async (key, value) => { values.set(key, value); },
                removeItem: async (key) => { values.delete(key); },
                keys: async () => [...values.keys()],
            };
            const storage = new StorageService(new IndexedDbStorageAdapter(forage, dom.window.localStorage, (_key, fallback) => fallback, vi.fn()));
            context = createAppContext({
                gmRequest: vi.fn(),
                storage,
                localStorage: dom.window.localStorage,
                layer: {},
                createFeedback: () => ({ clog: console, show: { info: vi.fn(), error: vi.fn(), ok: vi.fn() } }),
            });

            const { one115Match } = context.services;
            expect(one115Match.sessionStore).toBeTruthy();
            expect(one115Match.sessionStore.read()).toBeNull();
            expect(() => one115Match.sessionStore.write("{}")).not.toThrow();
            expect(() => one115Match.sessionStore.remove()).not.toThrow();
            expect(() => one115Match.writeSessionBadgeSummary("acc1", "ABC-123", { complete: true, matches: [] }, "video", 60_000)).not.toThrow();
            expect(() => one115Match.clearSessionStoreAll()).not.toThrow();
            expect(getItem).toHaveBeenCalled();
            expect(setItem).toHaveBeenCalled();
            expect(removeItem).toHaveBeenCalled();
        } finally {
            context?.rootScope.dispose();
            globalThis.window = previous.window;
            globalThis.document = previous.document;
            globalThis.localStorage = previous.localStorage;
        }
    }, 15_000);
});
