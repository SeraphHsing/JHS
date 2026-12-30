// @ts-check

import { afterEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import jquery from "jquery";
import { createAppContext } from "../src/app/create-app-context.js";
import { SettingsRegistry } from "../src/app/settings-registry.js";
import { registerDefaultSettings } from "../src/app/settings-catalog.js";
import { PORT, SERVICE } from "../src/contracts/tokens.js";
import { JhsError } from "../src/core/jhs-error.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import settingsEntryManifest from "../src/features/settings/manifest.js";
import { SettingPlugin } from "../src/features/settings/settings-controller.js";
import { renderCloudSettings } from "../src/features/settings/resource-settings-controller.js";
import { OneOneFiveActorFolderService } from "../src/services/one-one-five-actor-folder-service.js";
import { OneOneFiveFolderPinsService } from "../src/services/one-one-five-folder-pins-service.js";
import { ResourceSettingsService } from "../src/services/resource-settings-service.js";
import { SettingsService } from "../src/services/settings-service.js";
import { FullSettingsSession } from "../src/ui/settings/full-settings-session.js";
import { ONE115_ACTOR_SUBDIALOG_ID } from "../src/ui/settings/one115-actor-subdialog.js";

/** @returns {any} */
function createMemoryStorage(initial = {}) {
    /** @type {Map<string, any>} */
    const map = new Map(Object.entries(initial));
    return {
        port: {},
        get: vi.fn(async (key) => (map.has(key) ? structuredClone(map.get(key)) : undefined)),
        set: vi.fn(async (key, value) => {
            map.set(key, structuredClone(value));
        }),
        remove: vi.fn(async (key) => {
            map.delete(key);
        }),
        keys: vi.fn(async () => [...map.keys()]),
        getLocal: () => null,
        setLocal: () => {},
        removeLocal: () => {},
        getValue: vi.fn((key) => map.get(key)),
        setValue: vi.fn((key, value) => map.set(key, value)),
        removeValue: vi.fn((key) => map.delete(key)),
        listValues: () => [...map.keys()],
        listenValue: vi.fn(() => "l1"),
        unlistenValue: vi.fn(),
    };
}

function createTestDom(html = '<!doctype html><html><head></head><body><main><div id="cloud-settings-catalog"></div></main></body></html>') {
    const dom = new JSDOM(html, { url: "https://javdb.com/" });
    dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false, media: "" });
    const $ = jquery(dom.window);
    vi.stubGlobal("$", $);
    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
    return { dom, $ };
}

function createFakeDialogManager(doc) {
    let seq = 1;
    /** @type {Map<number, { layer: HTMLElement, options: any }>} */
    const layers = new Map();
    const dialog = {
        open: vi.fn((options = {}) => {
            const id = seq++;
            const layer = doc.createElement("div");
            layer.className = "layui-layer";
            layer.id = `layui-layer${id}`;
            if (options.content instanceof doc.defaultView.HTMLElement) {
                layer.append(options.content);
            } else if (typeof options.content === "string") {
                const wrapper = doc.createElement("div");
                wrapper.innerHTML = options.content;
                layer.append(...wrapper.childNodes);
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
            entry.options.end?.();
            entry.layer.remove();
        }),
    };
    return { dialog, layers };
}

async function createSettingsHarness({ initialSettings = {}, offline, one115Match, folderPins } = {}) {
    const { dom, $ } = createTestDom();
    const doc = dom.window.document;
    const registry = new SettingsRegistry();
    registerDefaultSettings(registry);
    const storage = createMemoryStorage({ setting: { ...initialSettings } });
    const settings = new SettingsService(storage, { normalizers: registry.normalizers() });
    await settings.load();
    const resourceSettings = new ResourceSettingsService(settings);
    const session = new FullSettingsSession(settings);
    const parentScope = new LifecycleScope("test-settings-dialog");
    const { dialog, layers } = createFakeDialogManager(doc);
    const root = $("main");

    const owner = new SettingPlugin({
        jquery: $,
        document: doc,
        window: dom.window,
        site: "javdb",
        route: "list",
        one115Match,
        folderPins,
        utilities: /** @type {any} */ ({
            isMobileMode: () => false,
            getDialogArea: () => ["640px", "520px"],
            setupEscClose: vi.fn(),
            releaseEscClose: vi.fn(),
        }),
        domUi: /** @type {any} */ ({ isMobileMode: () => false }),
        notifications: { error: vi.fn(), ok: vi.fn(), info: vi.fn() },
        logger: { warn: vi.fn(), error: vi.fn(), debug: vi.fn(), log: vi.fn(), lowZIndex: vi.fn() },
        events: { on: vi.fn(() => () => {}), emit: vi.fn(async () => {}) },
        runtimeServices: {
            dialog,
            settings,
            resourceSettings,
            settingsRegistry: registry,
            offline,
            scope: () => parentScope,
        },
    });
    owner._settingsDialog = /** @type {any} */ ({ session, resources: resourceSettings, scope: parentScope, root, panel: "cloud", id: 1, generation: 1, formReady: true, resourcesReady: true });
    renderCloudSettings(owner, root, resourceSettings.getCloudSettings());
    return { dom, $, doc, root, settings, session, resourceSettings, parentScope, dialog, layers, owner };
}

function createFakeOffline(overrides = {}) {
    return {
        getAccountIdentity: vi.fn(async () => ({ accountId: "acc-101" })),
        checkAccount: vi.fn(async () => ({ authenticated: true, accountId: "acc-101" })),
        ensureFolderPath: vi.fn(async (_id, path, context) => {
            if (path === "/演员库" && context?.create === false) {
                return { exists: true, folderId: "555", path: "/演员库" };
            }
            return { exists: false, folderId: null, path };
        }),
        listDirectory: vi.fn(async (_id, folderId) => {
            if (String(folderId) === "555") {
                return {
                    items: [{ folderId: "777", name: "三上悠亚", isFolder: true }],
                    breadcrumbs: [{ cid: "0", name: "根目录" }, { cid: "555", name: "演员库" }],
                    hasMore: false,
                    nextOffset: 1,
                };
            }
            if (String(folderId) === "777") {
                return {
                    items: [],
                    breadcrumbs: [{ cid: "0", name: "根目录" }, { cid: "555", name: "演员库" }, { cid: "777", name: "三上悠亚" }],
                    hasMore: false,
                    nextOffset: 0,
                };
            }
            return {
                items: [{ folderId: "555", name: "演员库", isFolder: true }],
                breadcrumbs: [{ cid: "0", name: "根目录" }],
                hasMore: false,
                nextOffset: 1,
            };
        }),
        createFolder: vi.fn(async () => {
            throw new Error("createFolder must not be called while opening picker");
        }),
        renameFile: vi.fn(async () => ({ ok: true })),
        ...overrides,
    };
}

async function flushMicrotasks(turns = 6) {
    for (let i = 0; i < turns; i += 1) {
        await Promise.resolve();
    }
}

describe("115 actor folders & folder pins app/settings wiring", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("wires actorFolders and folderPins into SERVICE.offline and delegates resolveFolderPaths to one115Match", async () => {
        const { dom } = createTestDom("<!doctype html><html><body></body></html>");
        const storage = createMemoryStorage({
            setting: { oneOneFiveOfflineFolderId: "888" },
            favorite_actresses: [],
        });
        const gmRequest = vi.fn();
        const ctx = createAppContext({
            gmRequest,
            storage,
            localStorage: dom.window.localStorage,
            layer: { open: () => 1, close: () => {} },
            createFeedback: () => ({ clog: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} } }),
        });

        try {
            const offlineSvc = ctx.container.resolveDeclared([SERVICE.offline])[SERVICE.offline];
            expect(offlineSvc.actorFolders).toBeInstanceOf(OneOneFiveActorFolderService);
            expect(offlineSvc.folderPins).toBeInstanceOf(OneOneFiveFolderPinsService);
            expect(ctx.services.one115ActorFolders).toBe(offlineSvc.actorFolders);
            expect(ctx.services.one115FolderPins).toBe(offlineSvc.folderPins);

            // Verify zero eager network requests during wiring.
            expect(gmRequest).not.toHaveBeenCalled();

            // Verify settings adapter reads live snapshot and main path verifies folder meta via api.listDirectory.
            await ctx.services.settings.load();
            offlineSvc.match.accountId = "acc-42";
            const matchSpy = vi.spyOn(offlineSvc.match, "resolveFolderPaths").mockResolvedValue({ "901": "/旧缓存路径" });
            vi.spyOn(offlineSvc.api, "getAccountIdentity").mockResolvedValue({ accountId: "acc-42" });
            const listDirSpy = vi.spyOn(offlineSvc.api, "listDirectory").mockImplementation(async (_integrationId, folderId) => {
                if (String(folderId) === "888") {
                    return {
                        path: "/自定义默认夹",
                        breadcrumbs: [{ folderId: "888", name: "自定义默认夹" }],
                        items: [],
                        hasMore: false,
                    };
                }
                return {
                    path: "/演员库/测试演员",
                    breadcrumbs: [{ folderId: "901", name: "测试演员" }],
                    items: [],
                    hasMore: false,
                };
            });
            const searchSpy = vi.spyOn(offlineSvc.api, "searchFolders").mockResolvedValue({
                items: [
                    { folderId: "888", parentFolderId: "0", name: "自定义默认夹" },
                    { folderId: "901", parentFolderId: "0", name: "测试演员" },
                ],
                hasMore: false,
            });

            const result = await offlineSvc.actorFolders.matchActors(["测试演员"], { rootPath: "" });
            expect(searchSpy).toHaveBeenCalledTimes(1);
            expect(listDirSpy).toHaveBeenCalledTimes(2);
            expect(listDirSpy).toHaveBeenCalledWith("one115", "888", expect.any(Object));
            expect(listDirSpy).toHaveBeenCalledWith("one115", "901", expect.any(Object));
            expect(matchSpy).not.toHaveBeenCalled();
            expect(result.status).toBe("matched");
            expect(result.strong).toBe(true);
            expect(result.candidates).toEqual([
                expect.objectContaining({ folderId: "901", path: "/演员库/测试演员", ancestorIds: [] }),
            ]);
            expect(result.filteredOut).toEqual({
                selfOrExcluded: 0,
                codeFolder: 0,
                downloadFolder: 1,
                unverified: 0,
                total: 1,
            });

            // Verify folderPins is wired to the shared storage instance.
            const pinResult = await offlineSvc.folderPins.pin("acc-42", {
                cid: "901",
                name: "测试演员",
                path: "/演员库/测试演员",
                trail: [{ cid: "901", name: "测试演员" }],
            });
            expect(pinResult.ok).toBe(true);
            expect(await offlineSvc.folderPins.list("acc-42")).toHaveLength(1);
        } finally {
            ctx.rootScope.dispose();
        }
    });

    it("passes SERVICE.offline.folderPins and match through settings-entry manifest into SettingPlugin", async () => {
        const { dom, $ } = createTestDom("<!doctype html><html><body><div id='app'></div></body></html>");
        const doc = dom.window.document;
        const folderPins = { list: vi.fn(), pin: vi.fn(), unpin: vi.fn() };
        const one115Match = { getKnownAuthState: vi.fn(() => ({ status: "unknown", accountId: "" })) };
        const offlineApi = { listDirectory: vi.fn() };
        const scope = new LifecycleScope("manifest-test");
        /** @type {any} */
        let capturedPlugin = null;

        const registry = new SettingsRegistry();
        registerDefaultSettings(registry);
        const storage = createMemoryStorage({ setting: {} });
        const settings = new SettingsService(storage, { normalizers: registry.normalizers() });
        await settings.load();

        const deps = {
            [PORT.style]: { register: vi.fn(() => () => {}) },
            [PORT.host]: { document: doc },
            [SERVICE.profile]: {},
            [SERVICE.dialog]: { open: vi.fn(), close: vi.fn() },
            [SERVICE.storage]: storage,
            [SERVICE.settings]: settings,
            [SERVICE.settingsTools]: { resourceSettings: new ResourceSettingsService(settings), settingsRegistry: registry },
            [SERVICE.keywordRules]: {},
            [SERVICE.http]: {},
            [SERVICE.offline]: { api: offlineApi, match: one115Match, folderPins },
            [SERVICE.magnet]: {},
            [SERVICE.movie]: {},
            [SERVICE.state]: {},
            [SERVICE.translation]: {},
            [SERVICE.mediaLibrary]: {},
            [SERVICE.busImageLayout]: {},
            [SERVICE.events]: { on: vi.fn(() => () => {}), emit: vi.fn(async () => {}) },
            [SERVICE.domUi]: { jquery: $, isMobileMode: () => false },
            [SERVICE.clog]: { error: vi.fn(), warn: vi.fn(), debug: vi.fn(), lowZIndex: vi.fn() },
            [SERVICE.notifications]: { error: vi.fn(), ok: vi.fn(), info: vi.fn() },
        };

        await settingsEntryManifest.activate(deps, {
            scope,
            site: "javdb",
            route: "list",
            diagnostics: { recordError: vi.fn() },
            onCapabilityChanged: vi.fn(),
            provideCapability: (name, value) => {
                if (name === "settings.core") capturedPlugin = value;
            },
            registerCompatibilityBean: () => () => {},
            executeCommand: vi.fn(),
        });

        try {
            expect(capturedPlugin).toBeInstanceOf(SettingPlugin);
            expect(capturedPlugin.one115Match).toBe(one115Match);
            expect(capturedPlugin.folderPins).toBe(folderPins);
        } finally {
            scope.dispose();
        }
    });

    it("keeps cloud panel at 14 rows (12 in 115 group), renders actor card, and opens picker with readonly initialCid", async () => {
        const offline = createFakeOffline();
        const folderPins = {
            list: vi.fn(async () => []),
            pin: vi.fn(async () => ({ ok: true, items: [] })),
            unpin: vi.fn(async () => ({ ok: true, removed: true, items: [] })),
        };
        const one115Match = {
            getKnownAuthState: vi.fn(() => ({ status: "authenticated", accountId: "acc-101" })),
            probeAccountStatus: vi.fn(async () => ({ status: "authenticated", authenticated: true, accountId: "acc-101" })),
        };
        const { doc, root, session, settings, parentScope, dialog } = await createSettingsHarness({
            initialSettings: { oneOneFiveActorFolderRoot: "/演员库", oneOneFiveActorCustomDir: "/待分类" },
            offline,
            one115Match,
            folderPins,
        });

        try {
            expect(root.find("#cloud-settings-catalog .jhs-setting-row")).toHaveLength(14);
            expect(root.find('[data-jhs-cloud-group="115"] .jhs-setting-row')).toHaveLength(12);
            const gridCards = root.find(".jhs-115-subdialog-grid [data-jhs-115-subdialog]");
            expect(gridCards.toArray().map((el) => el.getAttribute("data-jhs-115-subdialog"))).toEqual(["organize", "scrape", ONE115_ACTOR_SUBDIALOG_ID, "web"]);

            // Open actor subdialog.
            root.find(`[data-jhs-115-subdialog="${ONE115_ACTOR_SUBDIALOG_ID}"]`).trigger("click");
            await flushMicrotasks();

            const rootPickBtn = /** @type {HTMLButtonElement | null} */ (doc.querySelector('[data-jhs-actor-pick="oneOneFiveActorFolderRoot"]'));
            expect(rootPickBtn).not.toBeNull();
            expect(rootPickBtn?.disabled).toBe(false);

            // Click pick button -> readonly ensureFolderPath(create:false) + open115FolderPicker at initialCid "555".
            rootPickBtn?.click();
            await flushMicrotasks(12);

            expect(offline.ensureFolderPath).toHaveBeenCalledWith("one115", "/演员库", {
                create: false,
                expectedAccountId: "acc-101",
                scope: parentScope,
            });
            expect(offline.createFolder).not.toHaveBeenCalled();
            expect(folderPins.list).toHaveBeenCalledWith("acc-101");
            expect(offline.listDirectory).toHaveBeenCalledWith("one115", "555", expect.objectContaining({ offset: 0 }));

            // Enter child folder "777" (三上悠亚) and confirm selection.
            const folderItem = /** @type {HTMLButtonElement | null} */ ([...doc.querySelectorAll(".jhs-115-fp__row-enter")].find((btn) => btn.textContent?.trim() === "三上悠亚") ?? null);
            expect(folderItem).not.toBeNull();
            folderItem?.click();
            await flushMicrotasks(10);

            const confirmBtn = /** @type {HTMLButtonElement | null} */ (doc.querySelector(".jhs-115-fp__confirm"));
            expect(confirmBtn?.disabled).toBe(false);
            confirmBtn?.click();
            await flushMicrotasks(10);

            const rootInput = /** @type {HTMLInputElement | null} */ (doc.querySelector('[data-jhs-actor-field="oneOneFiveActorFolderRoot"]'));
            expect(rootInput?.value).toBe("/演员库/三上悠亚");

            // Cancel subdialog -> does not pollute settings session draft.
            const cancelBtn = /** @type {HTMLButtonElement | null} */ (doc.querySelector("[data-jhs-115-subdialog-cancel]"));
            expect(cancelBtn).toBeTruthy();
            cancelBtn?.click();
            await flushMicrotasks(6);
            expect(session.snapshot().oneOneFiveActorFolderRoot).toBe("/演员库");

            // Re-open, pick again, and apply -> writes to settings session draft (not persisted yet).
            root.find(`[data-jhs-115-subdialog="${ONE115_ACTOR_SUBDIALOG_ID}"]`).trigger("click");
            await flushMicrotasks(6);
            const rootPickBtn2 = /** @type {HTMLButtonElement | null} */ (doc.querySelector('[data-jhs-actor-pick="oneOneFiveActorFolderRoot"]'));
            rootPickBtn2?.click();
            await flushMicrotasks(12);
            const folderItem2 = /** @type {HTMLButtonElement | null} */ ([...doc.querySelectorAll(".jhs-115-fp__row-enter")].find((btn) => btn.textContent?.trim() === "三上悠亚") ?? null);
            folderItem2?.click();
            await flushMicrotasks(10);
            /** @type {HTMLButtonElement | null} */ (doc.querySelector(".jhs-115-fp__confirm"))?.click();
            await flushMicrotasks(10);

            const applyBtn = /** @type {HTMLButtonElement | null} */ (doc.querySelector("[data-jhs-115-subdialog-apply]"));
            expect(applyBtn).toBeTruthy();
            applyBtn?.click();
            await flushMicrotasks(6);
            expect(session.snapshot().oneOneFiveActorFolderRoot).toBe("/演员库/三上悠亚");
            expect(settings.snapshot().oneOneFiveActorFolderRoot).toBe("/演员库");
            expect(dialog.open).toHaveBeenCalled();
        } finally {
            parentScope.dispose();
        }
    });

    it("falls back to root cid '0' when currentPath does not exist or lookup fails without creating folders", async () => {
        const offline = createFakeOffline({
            ensureFolderPath: vi.fn(async () => {
                throw new Error("directory lookup timeout");
            }),
        });
        const one115Match = {
            getKnownAuthState: vi.fn(() => ({ status: "authenticated", accountId: "acc-101" })),
            probeAccountStatus: vi.fn(async () => ({ status: "authenticated", authenticated: true, accountId: "acc-101" })),
        };
        const { doc, root, parentScope } = await createSettingsHarness({
            initialSettings: { oneOneFiveActorFolderRoot: "/不存在的目录" },
            offline,
            one115Match,
            folderPins: { list: vi.fn(async () => []), pin: vi.fn(), unpin: vi.fn() },
        });

        try {
            root.find(`[data-jhs-115-subdialog="${ONE115_ACTOR_SUBDIALOG_ID}"]`).trigger("click");
            await flushMicrotasks(6);
            const pickBtn = /** @type {HTMLButtonElement | null} */ (doc.querySelector('[data-jhs-actor-pick="oneOneFiveActorFolderRoot"]'));
            pickBtn?.click();
            await flushMicrotasks(12);

            expect(offline.ensureFolderPath).toHaveBeenCalledWith("one115", "/不存在的目录", {
                create: false,
                expectedAccountId: "acc-101",
                scope: parentScope,
            });
            expect(offline.createFolder).not.toHaveBeenCalled();
            expect(offline.listDirectory).toHaveBeenCalledWith("one115", "0", expect.objectContaining({ offset: 0 }));
        } finally {
            parentScope.dispose();
        }
    });

    it("shows clear Chinese error and re-enables pick button when 115 is unauthenticated", async () => {
        const offline = createFakeOffline();
        const one115Match = {
            getKnownAuthState: vi.fn(() => ({ status: "unknown", accountId: "" })),
            probeAccountStatus: vi.fn(async () => {
                throw new JhsError("AUTH_REQUIRED", "115 未登录", { source: "one115" });
            }),
        };
        const { doc, root, parentScope, dialog } = await createSettingsHarness({
            initialSettings: { oneOneFiveActorFolderRoot: "/演员库" },
            offline,
            one115Match,
            folderPins: { list: vi.fn(async () => []), pin: vi.fn(), unpin: vi.fn() },
        });

        try {
            root.find(`[data-jhs-115-subdialog="${ONE115_ACTOR_SUBDIALOG_ID}"]`).trigger("click");
            await flushMicrotasks(6);
            const openCountBefore = dialog.open.mock.calls.length;
            const pickBtn = /** @type {HTMLButtonElement | null} */ (doc.querySelector('[data-jhs-actor-pick="oneOneFiveActorFolderRoot"]'));
            pickBtn?.click();
            await flushMicrotasks(10);

            expect(one115Match.probeAccountStatus).toHaveBeenCalledWith({ scope: parentScope, force: true });
            expect(offline.ensureFolderPath).not.toHaveBeenCalled();
            expect(dialog.open.mock.calls.length).toBe(openCountBefore);
            expect(pickBtn?.disabled).toBe(false);
            const errorEl = /** @type {HTMLElement | null} */ (doc.querySelector("[data-jhs-actor-pick-error]"));
            expect(errorEl?.textContent).toContain("登录");
            expect(errorEl?.hidden).toBe(false);
        } finally {
            parentScope.dispose();
        }
    });

    it("verifies candidate path via api.listDirectory and returns error without tripping circuit on in-flight account switch", async () => {
        const { dom } = createTestDom("<!doctype html><html><body></body></html>");
        const storage = createMemoryStorage({ setting: {}, favorite_actresses: [] });
        const ctx = createAppContext({
            gmRequest: vi.fn(),
            storage,
            localStorage: dom.window.localStorage,
            layer: { open: () => 1, close: () => {} },
            createFeedback: () => ({ clog: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} } }),
        });

        try {
            const offlineSvc = ctx.container.resolveDeclared([SERVICE.offline])[SERVICE.offline];
            await ctx.services.settings.load();

            let liveAccount = "acc-B";
            vi.spyOn(offlineSvc.api, "getAccountIdentity").mockImplementation(async () => ({ accountId: liveAccount }));
            vi.spyOn(offlineSvc.api, "searchFolders").mockResolvedValue({
                items: [{ folderId: "901", parentFolderId: "0", name: "测试演员" }],
                hasMore: false,
            });
            const listDirSpy = vi.spyOn(offlineSvc.api, "listDirectory").mockResolvedValue({
                path: "/账号B/测试演员",
                breadcrumbs: [{ folderId: "901", name: "测试演员" }],
                items: [],
                hasMore: false,
            });

            const syncedResult = await offlineSvc.actorFolders.matchActors(["测试演员"], { rootPath: "" });
            expect(listDirSpy).toHaveBeenCalledTimes(1);
            expect(syncedResult.status).toBe("matched");
            expect(syncedResult.candidates[0]?.path).toBe("/账号B/测试演员");
            expect(syncedResult.candidates[0]?.ancestorIds).toEqual([]);

            // In-flight account switch during listDirectory returns status: "error" and must not trip circuit breaker.
            offlineSvc.actorFolders.invalidateCache();
            listDirSpy.mockImplementationOnce(async () => {
                liveAccount = "acc-C";
                return {
                    path: "/账号C/测试演员",
                    breadcrumbs: [{ folderId: "901", name: "测试演员" }],
                    items: [],
                    hasMore: false,
                };
            });

            const mismatchResult = await offlineSvc.actorFolders.matchActors(["测试演员"], { rootPath: "" });
            expect(mismatchResult.status).toBe("error");
            expect(mismatchResult.error).toContain("切换");

            // Next call for acc-B succeeds without hitting circuit-open.
            liveAccount = "acc-B";
            const afterMismatch = await offlineSvc.actorFolders.matchActors(["测试演员"], { rootPath: "" });
            expect(afterMismatch.status).toBe("matched");
            expect(afterMismatch.status).not.toBe("circuit-open");
        } finally {
            ctx.rootScope.dispose();
        }
    });

    it("syncs lagging one115Match.accountId via probeAccountStatus on resolveFolderPaths fallback and enforces strictExclude", async () => {
        const { dom } = createTestDom("<!doctype html><html><body></body></html>");
        const storage = createMemoryStorage({ setting: {}, favorite_actresses: [] });
        const ctx = createAppContext({
            gmRequest: vi.fn(),
            storage,
            localStorage: dom.window.localStorage,
            layer: { open: () => 1, close: () => {} },
            createFeedback: () => ({ clog: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} } }),
        });

        try {
            const offlineSvc = ctx.container.resolveDeclared([SERVICE.offline])[SERVICE.offline];
            await ctx.services.settings.load();

            offlineSvc.match.accountId = "acc-A";
            const probeSpy = vi.spyOn(offlineSvc.match, "probeAccountStatus").mockImplementation(async () => {
                offlineSvc.match.accountId = "acc-B";
                return { status: "authenticated", authenticated: true, accountId: "acc-B" };
            });
            vi.spyOn(offlineSvc.match, "resolveFolderPaths").mockResolvedValue({ "901": "/账号B/测试演员" });
            vi.spyOn(offlineSvc.api, "getAccountIdentity").mockResolvedValue({ accountId: "acc-B" });
            vi.spyOn(offlineSvc.api, "searchFolders").mockResolvedValue({
                items: [{ folderId: "901", parentFolderId: "0", name: "测试演员" }],
                hasMore: false,
            });
            const listDirSpy = vi.spyOn(offlineSvc.api, "listDirectory").mockRejectedValue(new Error("listDirectory unavailable"));

            const degraded = await offlineSvc.actorFolders.matchActors(["测试演员"], { rootPath: "", strictExclude: false });
            expect(probeSpy).toHaveBeenCalledWith({ force: true, scope: expect.any(LifecycleScope) });
            expect(offlineSvc.match.accountId).toBe("acc-B");
            expect(listDirSpy).toHaveBeenCalledTimes(1);
            expect(degraded.status).toBe("matched");
            expect(degraded.pathUnverified).toBe(true);
            expect(degraded.candidates[0]?.path).toBe("/账号B/测试演员");

            const strictResult = await offlineSvc.actorFolders.matchActors(["测试演员"], { rootPath: "" });
            expect(strictResult.status).toBe("empty");
            expect(strictResult.pathUnverified).toBe(true);
            expect(listDirSpy).toHaveBeenCalledTimes(2);
        } finally {
            ctx.rootScope.dispose();
        }
    });

    it("clears one115ActorFolders cache and circuit breaker when one115.auth.updated is emitted and cleans up on dispose", async () => {
        const { dom } = createTestDom("<!doctype html><html><body></body></html>");
        const listeners = new Map();
        const eventBus = {
            originId: "test-origin",
            on: vi.fn((type, handler) => {
                const set = listeners.get(type) ?? new Set();
                set.add(handler);
                listeners.set(type, set);
                return () => set.delete(handler);
            }),
            emit: vi.fn(async (type, payload = {}) => {
                for (const handler of [...(listeners.get(type) ?? [])]) {
                    await handler(payload, { type, payload, originId: "test-origin" });
                }
            }),
        };
        const storage = createMemoryStorage({ setting: {}, favorite_actresses: [] });
        const ctx = createAppContext({
            gmRequest: vi.fn(),
            storage,
            eventBus,
            localStorage: dom.window.localStorage,
            layer: { open: () => 1, close: () => {} },
            createFeedback: () => ({ clog: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} } }),
        });

        try {
            const offlineSvc = ctx.container.resolveDeclared([SERVICE.offline])[SERVICE.offline];
            await ctx.services.settings.load();
            vi.spyOn(offlineSvc.api, "getAccountIdentity").mockResolvedValue({ accountId: "acc-55" });
            const searchSpy = vi.spyOn(offlineSvc.api, "searchFolders").mockRejectedValueOnce(new Error("boom"));

            // Trip circuit breaker.
            const first = await offlineSvc.actorFolders.matchActors(["演员甲"], { rootPath: "" });
            expect(first.status).toBe("circuit-open");

            // Emit auth update -> clears breaker and cache immediately.
            searchSpy.mockResolvedValue({ items: [{ folderId: "123", parentFolderId: "0", name: "演员甲" }], hasMore: false });
            offlineSvc.match.accountId = "acc-55";
            vi.spyOn(offlineSvc.api, "listDirectory").mockResolvedValue({
                path: "/演员库/演员甲",
                breadcrumbs: [{ folderId: "123", name: "演员甲" }],
                items: [],
                hasMore: false,
            });
            // Keep resolveFolderPaths mocked only to confirm main path does not invoke it.
            const fallbackPathSpy = vi.spyOn(offlineSvc.match, "resolveFolderPaths").mockResolvedValue({ "123": "/演员库/演员甲" });

            await eventBus.emit("one115.auth.updated", { authenticated: true, accountId: "acc-55" });
            const recovered = await offlineSvc.actorFolders.matchActors(["演员甲"], { rootPath: "" });
            expect(recovered.status).toBe("matched");
            expect(searchSpy).toHaveBeenCalledTimes(2);
            expect(fallbackPathSpy).not.toHaveBeenCalled();

            // Cached result must be invalidated on another one115.auth.updated event.
            await eventBus.emit("one115.auth.updated", { authenticated: true, accountId: "acc-55" });
            await offlineSvc.actorFolders.matchActors(["演员甲"], { rootPath: "" });
            expect(searchSpy).toHaveBeenCalledTimes(3);

            expect(listeners.get("one115.auth.updated")?.size).toBe(1);
        } finally {
            ctx.rootScope.dispose();
        }
        expect(listeners.get("one115.auth.updated")?.size).toBe(0);
    });

    it("always re-verifies account with force:true before opening picker even when getKnownAuthState is cached as authenticated", async () => {
        const offline = createFakeOffline();
        const folderPins = {
            list: vi.fn(async () => []),
            pin: vi.fn(async () => ({ ok: true, items: [] })),
            unpin: vi.fn(async () => ({ ok: true, removed: true, items: [] })),
        };
        const one115Match = {
            getKnownAuthState: vi.fn(() => ({ status: "authenticated", accountId: "acc-stale" })),
            probeAccountStatus: vi.fn(async () => ({ status: "authenticated", authenticated: true, accountId: "acc-fresh" })),
        };
        const { doc, root, parentScope } = await createSettingsHarness({
            initialSettings: { oneOneFiveActorFolderRoot: "" },
            offline,
            one115Match,
            folderPins,
        });

        try {
            root.find(`[data-jhs-115-subdialog="${ONE115_ACTOR_SUBDIALOG_ID}"]`).trigger("click");
            await flushMicrotasks(6);
            const pickBtn = /** @type {HTMLButtonElement | null} */ (doc.querySelector('[data-jhs-actor-pick="oneOneFiveActorFolderRoot"]'));
            pickBtn?.click();
            await flushMicrotasks(12);

            expect(one115Match.probeAccountStatus).toHaveBeenCalledWith({ scope: parentScope, force: true });
            expect(folderPins.list).toHaveBeenCalledWith("acc-fresh");
            expect(folderPins.list).not.toHaveBeenCalledWith("acc-stale");
        } finally {
            parentScope.dispose();
        }
    });

    it("shows clear Chinese error and re-enables pick button when probeAccountStatus resolves with real unauthenticated payload", async () => {
        const offline = createFakeOffline();
        const one115Match = {
            getKnownAuthState: vi.fn(() => ({ status: "authenticated", accountId: "acc-stale" })),
            probeAccountStatus: vi.fn(async () => ({ status: "unauthenticated", authenticated: false, accountId: "" })),
        };
        const { doc, root, parentScope, dialog } = await createSettingsHarness({
            initialSettings: { oneOneFiveActorFolderRoot: "/演员库" },
            offline,
            one115Match,
            folderPins: { list: vi.fn(async () => []), pin: vi.fn(), unpin: vi.fn() },
        });

        try {
            root.find(`[data-jhs-115-subdialog="${ONE115_ACTOR_SUBDIALOG_ID}"]`).trigger("click");
            await flushMicrotasks(6);
            const openCountBefore = dialog.open.mock.calls.length;
            const pickBtn = /** @type {HTMLButtonElement | null} */ (doc.querySelector('[data-jhs-actor-pick="oneOneFiveActorFolderRoot"]'));
            pickBtn?.click();
            await flushMicrotasks(10);

            expect(one115Match.probeAccountStatus).toHaveBeenCalledWith({ scope: parentScope, force: true });
            expect(offline.ensureFolderPath).not.toHaveBeenCalled();
            expect(dialog.open.mock.calls.length).toBe(openCountBefore);
            expect(pickBtn?.disabled).toBe(false);
            const errorEl = /** @type {HTMLElement | null} */ (doc.querySelector("[data-jhs-actor-pick-error]"));
            expect(errorEl?.textContent).toContain("登录");
            expect(errorEl?.hidden).toBe(false);
        } finally {
            parentScope.dispose();
        }
    });
});
