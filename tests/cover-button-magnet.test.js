// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import jqueryFactory from "jquery";
import { CommandRegistry } from "../src/app/command-registry.js";
import { DependencyContainer } from "../src/app/dependency-container.js";
import { FeatureRuntime } from "../src/app/feature-runtime.js";
import { registerDefaultSettings } from "../src/app/settings-catalog.js";
import { SettingsRegistry } from "../src/app/settings-registry.js";
import { defineFeature } from "../src/contracts/manifests.js";
import { PORT, SERVICE } from "../src/contracts/tokens.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { readOwnedMovieContext } from "../src/core/movie-context.js";
import { CoverButtonController } from "../src/features/list/cover-button-controller.js";
import listManifest from "../src/features/list/manifest.js";
import { MagnetHubController } from "../src/features/external-bridge/magnet-hub-controller.js";
import externalBridgeManifest from "../src/features/external-bridge/manifest.js";
import magnetDialogManifest from "../src/features/external-bridge/magnet-dialog-manifest.js";
import { BrowserStyleAdapter } from "../src/platform/browser/browser-style-adapter.js";
import { JavDbHostAdapter } from "../src/platform/hosts/javdb-host-adapter.js";
import { DiagnosticsService } from "../src/services/diagnostics-service.js";

function createSettings(initial = {}) {
    let values = { ...initial };
    const listeners = new Set();
    return {
        snapshot: () => ({ ...values }),
        addEventListener: (_name, handler) => listeners.add(handler),
        removeEventListener: (_name, handler) => listeners.delete(handler),
        update: (patch) => {
            values = { ...values, ...patch };
            for (const handler of listeners) handler({ detail: { names: Object.keys(patch) } });
        },
    };
}

function createDialogPort(doc, onOpen) {
    let nextId = 1;
    const layers = new Map();
    return {
        open: vi.fn((options) => {
            const id = nextId++;
            const layer = doc.createElement("div");
            layer.id = `layui-layer${id}`;
            layer.className = "layui-layer";
            const content = options.content?.jquery ? options.content[0] : options.content;
            if (content instanceof Element) {
                content.style.display = "";
                layer.append(content);
            }
            doc.body.append(layer);
            layers.set(id, { layer, end: options.end });
            options.success?.(layer, id);
            onOpen?.({ id, layer, options });
            return id;
        }),
        close: vi.fn((id) => {
            const entry = layers.get(id);
            if (!entry) return;
            layers.delete(id);
            entry.layer.remove();
            entry.end?.();
        }),
        confirm: vi.fn(),
    };
}

function createListCardFixture({
    carNum = "ABC-123",
    displayCarNum,
    title = "ABC-123 Test title",
    url = "/v/abc-123",
    settingValues = {},
    canOpenMagnets = () => true,
    canOpenSubtitles = () => true,
    openMagnets = vi.fn(async () => ({})),
    openSubtitles = vi.fn(async () => ({})),
} = {}) {
    const doc = window.document;
    doc.body.innerHTML = `<div class="movie-list"><div class="item"><a href="${url}"><img class="cover-image" src="https://images.example.test/cover.jpg"><div class="video-title"><strong>${displayCarNum ?? carNum}</strong> ${title}</div><div class="meta">2026-08-25</div></a><div class="tags"></div></div></div>`;
    const $ = jqueryFactory;
    const settings = createSettings({
        enableMagnetSvg: "yes",
        enableSubtitleSvg: "yes",
        enableScreenSvg: "yes",
        enableVideoSvg: "yes",
        enablePreviewVideo: "no",
        enableHandleSvg: "yes",
        enableSiteSvg: "yes",
        enableCopySvg: "yes",
        ...settingValues,
    });
    const scope = new LifecycleScope("cover-button-magnet-test");
    const controller = new CoverButtonController({
        document: doc,
        window,
        list: {
            getSelector: () => ({ itemSelector: ".movie-list .item" }),
            findCarNumAndHref: () => ({ carNum, ...(displayCarNum && { displayCarNum }), title, url, publishTime: "2026-08-25", fc2Source: null, stateEligibility: { eligible: true, reason: null } }),
            parseActressName: vi.fn(async () => ""),
        },
        settings,
        state: { getState: vi.fn(async () => null), patch: vi.fn(async () => {}) },
        http: {},
        screenshot: { resolvePreview: vi.fn(async () => null) },
        storage: {},
        movie: { externalSiteOrigin: (key) => `https://${key}.example.test`, providerOrigin: () => "https://123av.example.test" },
        scope,
        ui: { jquery: $, confirm: vi.fn(), loading: () => ({ close: vi.fn() }), openImageViewer: vi.fn() },
        clipboard: { copyText: vi.fn(async () => true) },
        notifications: { error: vi.fn(), ok: vi.fn(), info: vi.fn() },
        diagnostics: { recordError: vi.fn() },
        navigation: { open: vi.fn() },
        screenshotAvailable: true,
        isJavBus: false,
        canOpenMagnets,
        canOpenSubtitles,
        openMagnets,
        openSubtitles,
    });
    return { doc, $, settings, scope, controller, openMagnets, openSubtitles };
}

describe("list card magnet and subtitle quick buttons", () => {
    /** @type {LifecycleScope[]} */
    const scopes = [];

    afterEach(() => {
        scopes.splice(0).forEach((scope) => scope.dispose());
        jqueryFactory(document).off(".jhsCoverButton");
        document.body.innerHTML = "";
        document.head.innerHTML = "";
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("renders magnet and subtitle buttons at the front of .jhs-cover-tools with Lucide icons", async () => {
        const fixture = createListCardFixture();
        scopes.push(fixture.scope);
        await fixture.controller.start();

        const tools = fixture.doc.querySelector(".jhs-cover-tools");
        expect(tools).not.toBeNull();
        const children = [...tools.children];
        expect(children[0].classList.contains("magnetSvg")).toBe(true);
        expect(children[1].classList.contains("subtitleSvg")).toBe(true);
        expect(children[2].classList.contains("screenSvg")).toBe(true);
        expect(children[0].classList.contains("jhs-btn")).toBe(true);
        expect(children[0].classList.contains("jhs-icon-btn")).toBe(true);
        expect(children[1].classList.contains("jhs-btn")).toBe(true);
        expect(children[1].classList.contains("jhs-icon-btn")).toBe(true);
        expect(children[0].querySelector('svg[data-jhs-icon="magnet"]')).not.toBeNull();
        expect(children[1].querySelector('svg[data-jhs-icon="captions"]')).not.toBeNull();
    });

    it("forwards movieContext, extracted keyword and trigger when magnet or subtitle button is clicked", async () => {
        const fixture = createListCardFixture({
            carNum: "JAVDB-WESTERN1",
            displayCarNum: "BLACKED",
            title: "BLACKED.2025.01.02 Demo Release",
            url: "/v/western1",
        });
        scopes.push(fixture.scope);
        await fixture.controller.start();

        const magnetBtn = /** @type {HTMLButtonElement} */ (fixture.doc.querySelector(".magnetSvg"));
        const subtitleBtn = /** @type {HTMLButtonElement} */ (fixture.doc.querySelector(".subtitleSvg"));
        magnetBtn.click();
        subtitleBtn.click();

        await vi.waitFor(() => expect(fixture.openMagnets).toHaveBeenCalledOnce());
        expect(fixture.openMagnets).toHaveBeenCalledWith(expect.objectContaining({
            movieContext: expect.objectContaining({
                carNum: "JAVDB-WESTERN1",
                displayCarNum: "BLACKED",
                title: "BLACKED.2025.01.02 Demo Release",
                detailUrl: "/v/western1",
                surface: "list-item",
            }),
            keyword: "BLACKED.2025.01.02",
            excludeNative: true,
            trigger: magnetBtn,
            scope: fixture.scope,
        }));

        await vi.waitFor(() => expect(fixture.openSubtitles).toHaveBeenCalledOnce());
        expect(fixture.openSubtitles).toHaveBeenCalledWith(expect.objectContaining({
            carNum: "JAVDB-WESTERN1",
            keyword: "BLACKED.2025.01.02",
            trigger: subtitleBtn,
            scope: fixture.scope,
        }));
    });

    it("hides magnet and subtitle buttons when disabled in settings or when commands become unavailable", async () => {
        let magnetEnabled = true;
        let subtitleEnabled = true;
        const fixture = createListCardFixture({
            canOpenMagnets: () => magnetEnabled,
            canOpenSubtitles: () => subtitleEnabled,
        });
        scopes.push(fixture.scope);
        await fixture.controller.start();

        const mag = /** @type {HTMLElement} */ (fixture.doc.querySelector(".magnetSvg"));
        const sub = /** @type {HTMLElement} */ (fixture.doc.querySelector(".subtitleSvg"));
        expect(mag.style.display).not.toBe("none");
        expect(sub.style.display).not.toBe("none");

        fixture.settings.update({ enableMagnetSvg: "no" });
        expect(mag.style.display).toBe("none");
        expect(sub.style.display).not.toBe("none");

        fixture.settings.update({ enableMagnetSvg: "yes", enableSubtitleSvg: "no" });
        expect(mag.style.display).not.toBe("none");
        expect(sub.style.display).toBe("none");

        fixture.settings.update({ enableSubtitleSvg: "yes" });
        expect(sub.style.display).not.toBe("none");
        magnetEnabled = false;
        subtitleEnabled = false;
        fixture.doc.dispatchEvent(new CustomEvent("jhs-feature-availability-changed"));
        expect(mag.style.display).toBe("none");
        expect(sub.style.display).toBe("none");

        magnetEnabled = true;
        subtitleEnabled = true;
        fixture.doc.dispatchEvent(new CustomEvent("jhs-feature-availability-changed"));
        expect(mag.style.display).not.toBe("none");
        expect(sub.style.display).not.toBe("none");
    });

    it("defaults enableMagnetSvg and enableSubtitleSvg to yes in settings catalog and mounts on JavBus cards", async () => {
        const registry = new SettingsRegistry();
        registerDefaultSettings(registry);
        expect(registry.get("enableMagnetSvg")).toMatchObject({ defaultValue: "yes", section: "card-buttons", effect: "live", surfaces: ["full"] });
        expect(registry.get("enableSubtitleSvg")).toMatchObject({ defaultValue: "yes", section: "card-buttons", effect: "live", surfaces: ["full"] });

        const doc = window.document;
        doc.body.innerHTML = `<div id="waterfall"><div class="item"><a href="/ABC-789"><div class="photo-frame"><img src="https://images.example.test/cover.jpg"></div><div class="photo-info"><date>ABC-789</date><date>2026-08-25</date></div></a></div></div>`;
        const settings = createSettings({});
        const scope = new LifecycleScope("javbus-cover-button-test");
        scopes.push(scope);
        const openMagnets = vi.fn(async () => ({}));
        const openSubtitles = vi.fn(async () => ({}));
        const controller = new CoverButtonController({
            document: doc,
            window,
            list: {
                getSelector: () => ({ itemSelector: "#waterfall .item" }),
                findCarNumAndHref: () => ({ carNum: "ABC-789", title: "ABC-789 JavBus Title", url: "/ABC-789", publishTime: "2026-08-25", fc2Source: null, stateEligibility: { eligible: true, reason: null } }),
                parseActressName: vi.fn(async () => ""),
            },
            settings,
            state: { getState: vi.fn(async () => null), patch: vi.fn(async () => {}) },
            http: {},
            screenshot: { resolvePreview: vi.fn(async () => null) },
            storage: {},
            movie: { externalSiteOrigin: (key) => `https://${key}.example.test`, providerOrigin: () => "https://123av.example.test" },
            scope,
            ui: { jquery: jqueryFactory, confirm: vi.fn(), loading: () => ({ close: vi.fn() }), openImageViewer: vi.fn() },
            clipboard: { copyText: vi.fn(async () => true) },
            notifications: { error: vi.fn(), ok: vi.fn(), info: vi.fn() },
            diagnostics: { recordError: vi.fn() },
            navigation: { open: vi.fn() },
            screenshotAvailable: true,
            isJavBus: true,
            openMagnets,
            openSubtitles,
        });
        await controller.start();

        const tools = doc.querySelector(".photo-info .jhs-cover-tools");
        expect(tools).not.toBeNull();
        expect(tools.children[0].classList.contains("magnetSvg")).toBe(true);
        expect(tools.children[1].classList.contains("subtitleSvg")).toBe(true);
        /** @type {HTMLButtonElement} */ (tools.querySelector(".magnetSvg")).click();
        /** @type {HTMLButtonElement} */ (tools.querySelector(".subtitleSvg")).click();
        await vi.waitFor(() => expect(openMagnets).toHaveBeenCalledOnce());
        await vi.waitFor(() => expect(openSubtitles).toHaveBeenCalledOnce());
    });

    it("wires list Feature commands to magnet.open and subtitle.open and hides .magnetSvg when detail.external-magnets is disabled", async () => {
        const subtitleOpen = vi.fn(async () => ({ close: vi.fn(), root: document.createElement("div") }));
        const subtitleProvider = defineFeature({
            id: "subtitle-workspace",
            kind: "feature",
            disableable: true,
            sites: ["javdb", "javbus"],
            routes: ["list", "detail", "owned-detail"],
            startup: "on-command",
            requires: [],
            contributes: [],
            providesCommands: ["subtitle.open"],
            activate: async () => ({ commands: { "subtitle.open": subtitleOpen } }),
        });

        const runListRuntime = async (disabled) => {
            vi.stubGlobal("$", jqueryFactory);
            document.body.innerHTML = `<div class="movie-list"><div class="item"><a href="/v/w1" title="BLACKED.2025.01.02 Demo"><div class="cover"><img src="https://images.example.test/cover.jpg"></div><div class="video-title"><strong>BLACKED</strong> BLACKED.2025.01.02 Demo</div><div class="meta">2026-08-25</div></a><div class="tags"></div></div></div>`;
            const commands = new CommandRegistry();
            const diagnostics = new DiagnosticsService();
            const settings = Object.assign(createSettings({
                enableMagnetSvg: "yes",
                enableSubtitleSvg: "yes",
                enable115Offline: false,
                enable123Offline: false,
                defaultQuickFilterTab: "all",
                sortMethod: "default",
                enable115Match: false,
            }), {
                get: vi.fn(async () => undefined),
                set: vi.fn(async () => {}),
                readStoredSnapshot: vi.fn(async () => settings.snapshot()),
            });
            const dialog = createDialogPort(document);
            const notifications = { info: vi.fn(), error: vi.fn(), ok: vi.fn() };
            const host = new JavDbHostAdapter(document, new URL("https://javdb.com/"));
            const container = new DependencyContainer()
                .register(PORT.host, host)
                .register(PORT.style, new BrowserStyleAdapter(document))
                .register(SERVICE.clog, { debug: vi.fn(), warn: vi.fn(), error: vi.fn() })
                .register(SERVICE.translation, { translate: vi.fn(async () => []) })
                .register(SERVICE.storage, { getLocal: () => null, setLocal: vi.fn() })
                .register(SERVICE.storageMutation, { mutate: vi.fn() })
                .register(SERVICE.keywordRules, { getTitleKeywords: vi.fn(async () => []) })
                .register(SERVICE.http, { request: vi.fn() })
                .register(SERVICE.magnet, {
                    getBuiltInSources: () => [{ id: "ext-src", name: "ExtSrc", baseUrl: "https://ext.example.test", enabled: true }],
                    searchSource: vi.fn(async () => []),
                    getSourceTargetUrl: () => "https://ext.example.test/s",
                })
                .register(SERVICE.clipboard, { copyText: vi.fn(async () => true) })
                .register(SERVICE.dialog, dialog)
                .register(SERVICE.domUi, { jquery: jqueryFactory, getResponsiveArea: () => ["720px", "700px"], navigation: { open: vi.fn() }, confirm: vi.fn(), loading: () => ({ close: vi.fn() }), openImageViewer: vi.fn(), openPage: vi.fn() })
                .register(SERVICE.notifications, notifications)
                .register(SERVICE.settings, settings)
                .register(SERVICE.offline, { api: {}, receipts: {}, pan123Credential: { startTokenSync: vi.fn(), getStoredToken: vi.fn(async () => "") } })
                .register(SERVICE.state, {
                    getCarMap: vi.fn(async () => ({})),
                    getListActivity: vi.fn(async () => ({})),
                    getBlacklistMap: vi.fn(async () => ({})),
                    getBlacklistCarList: vi.fn(async () => []),
                    getFavoriteActressList: vi.fn(async () => []),
                    getPersonalRatings: vi.fn(async () => ({})),
                    getActressWorkIndex: vi.fn(async () => ({})),
                    getState: vi.fn(async () => null),
                    patch: vi.fn(async () => {}),
                })
                .register(SERVICE.events, { on: () => () => {}, emit: vi.fn() })
                .register(SERVICE.whatslink, { preview: vi.fn() })
                .register(SERVICE.busImageLayout, { attach: () => () => {} })
                .register(SERVICE.screenshot, { resolvePreview: vi.fn(async () => null) })
                .register(SERVICE.movie, { externalSiteOrigin: (k) => `https://${k}.example.test`, providerOrigin: () => "https://123av.example.test" });

            const runtime = new FeatureRuntime({ container, commands, diagnostics, disabled, site: "javdb", route: "list" });
            runtime.register(externalBridgeManifest);
            runtime.register(magnetDialogManifest);
            runtime.register(subtitleProvider);
            runtime.register(listManifest);
            await runtime.start();
            return { runtime, commands, dialog };
        };

        const enabled = await runListRuntime([]);
        const executeSpy = vi.spyOn(enabled.commands, "execute");
        const magnetBtn = /** @type {HTMLButtonElement} */ (document.querySelector(".magnetSvg"));
        const subtitleBtn = /** @type {HTMLButtonElement} */ (document.querySelector(".subtitleSvg"));
        expect(magnetBtn.style.display).not.toBe("none");
        expect(subtitleBtn.style.display).not.toBe("none");
        magnetBtn.click();
        subtitleBtn.click();
        await vi.waitFor(() => expect(enabled.dialog.open).toHaveBeenCalledOnce());
        await vi.waitFor(() => expect(subtitleOpen).toHaveBeenCalledOnce());
        expect(executeSpy).toHaveBeenCalledWith("magnet.open", expect.objectContaining({
            movieContext: expect.objectContaining({ displayCarNum: "BLACKED", surface: "list-item" }),
            keyword: "BLACKED.2025.01.02",
            excludeNative: true,
            trigger: magnetBtn,
        }));
        expect(executeSpy).toHaveBeenCalledWith("subtitle.open", expect.objectContaining({
            keyword: "BLACKED.2025.01.02",
            trigger: subtitleBtn,
            owner: document.querySelector(".movie-list .item"),
        }));
        (await enabled.runtime.activate("list")).dispose();
        (await enabled.runtime.activate("magnet-dialog")).dispose();
        (await enabled.runtime.activate("external-bridge")).dispose();
        document.head.innerHTML = "";
        document.body.innerHTML = "";

        const disabled = await runListRuntime(["detail.external-magnets"]);
        expect(/** @type {HTMLElement} */ (document.querySelector(".magnetSvg")).style.display).toBe("none");
        expect(/** @type {HTMLElement} */ (document.querySelector(".subtitleSvg")).style.display).not.toBe("none");
        (await disabled.runtime.activate("list")).dispose();
        (await disabled.runtime.activate("external-bridge")).dispose();
    });

    it("rejects magnet.open when detail.external-magnets is disabled and avoids duplicate styles when both features activate", async () => {
        const searchSource = vi.fn(async () => []);
        const buildRuntime = (disabled) => {
            const commands = new CommandRegistry();
            const diagnostics = new DiagnosticsService();
            const settings = createSettings({ enable115Offline: false, enable123Offline: false });
            const dialog = createDialogPort(document);
            const notifications = { info: vi.fn(), error: vi.fn(), ok: vi.fn() };
            const styleAdapter = new BrowserStyleAdapter(document);
            const styleRegisterSpy = vi.spyOn(styleAdapter, "register");
            const container = new DependencyContainer()
                .register(PORT.style, styleAdapter)
                .register(SERVICE.clog, { debug: vi.fn(), warn: vi.fn(), error: vi.fn() })
                .register(SERVICE.storage, { getLocal: () => null, setLocal: vi.fn() })
                .register(SERVICE.http, { request: vi.fn() })
                .register(SERVICE.magnet, {
                    getBuiltInSources: () => [{ id: "ext-src", name: "ExtSrc", baseUrl: "https://ext.example.test", enabled: true }],
                    searchSource,
                    getSourceTargetUrl: () => "https://ext.example.test/s",
                })
                .register(SERVICE.clipboard, { copyText: vi.fn(async () => true) })
                .register(SERVICE.dialog, dialog)
                .register(SERVICE.domUi, { jquery: jqueryFactory, getResponsiveArea: () => ["720px", "700px"] })
                .register(SERVICE.notifications, notifications)
                .register(SERVICE.settings, Object.assign(settings, {
                    get: vi.fn(async () => undefined),
                    set: vi.fn(async () => {}),
                }))
                .register(SERVICE.offline, { api: {}, receipts: {}, pan123Credential: { startTokenSync: vi.fn(), getStoredToken: vi.fn(async () => "") } })
                .register(SERVICE.state, {})
                .register(SERVICE.events, { on: () => () => {} })
                .register(SERVICE.whatslink, { preview: vi.fn() });
            const runtime = new FeatureRuntime({ container, commands, diagnostics, disabled, site: "javdb", route: "list" });
            runtime.register(externalBridgeManifest);
            runtime.register(magnetDialogManifest);
            return { runtime, commands, dialog, notifications, styleRegisterSpy };
        };

        const disabledCase = buildRuntime(["detail.external-magnets"]);
        await disabledCase.runtime.start();
        const rejected = await disabledCase.commands.execute("magnet.open", { movieContext: { carNum: "ABC-123" } });
        expect(rejected).toBeNull();
        expect(disabledCase.dialog.open).not.toHaveBeenCalled();
        expect(disabledCase.notifications.info).toHaveBeenCalledWith("磁力搜索功能已关闭");
        (await disabledCase.runtime.activate("magnet-dialog")).dispose();
        document.head.innerHTML = "";
        document.body.innerHTML = "";

        const enabledCase = buildRuntime([]);
        await enabledCase.runtime.start();
        expect(document.querySelectorAll("#jhs-detail-external-magnets-feature")).toHaveLength(1);
        await enabledCase.commands.execute("magnet.open", {
            movieContext: { carNum: "JAVDB-W1", displayCarNum: "BLACKED", title: "BLACKED.2025.01.02 Demo" },
            keyword: "BLACKED.2025.01.02",
            excludeNative: true,
        });
        expect(document.querySelectorAll("#jhs-magnet-dialog-feature")).toHaveLength(1);
        expect(document.querySelectorAll("#jhs-detail-external-magnets-feature")).toHaveLength(1);
        const registerKeys = enabledCase.styleRegisterSpy.mock.calls.map(([key]) => key);
        expect(registerKeys.filter((key) => key === "jhs-detail-external-magnets-feature")).toHaveLength(1);
        expect(registerKeys.filter((key) => key === "jhs-magnet-dialog-feature")).toHaveLength(1);
        for (const styleId of ["#jhs-detail-external-magnets-feature", "#jhs-magnet-dialog-feature"]) {
            const cssText = document.querySelector(styleId)?.textContent ?? "";
            expect(cssText).toContain(".jhs-magnet-dialog");
            expect(cssText).toContain(".magnet-container");
            expect(cssText).toContain(".jhs-magnet-view .magnet-result__body");
            expect(cssText).toContain(".jhs-magnet-view .magnet-copy .jhs-btn");
            expect(cssText).toContain(".jhs-magnet-ws__header");
            expect(cssText).toContain(".jhs-magnet-ws__sort-bar");
        }
        await vi.waitFor(() => expect(searchSource).toHaveBeenCalledWith("ext-src", "BLACKED.2025.01.02", expect.any(Object)));
        (await enabledCase.runtime.activate("external-bridge")).dispose();
        (await enabledCase.runtime.activate("magnet-dialog")).dispose();
        expect(document.querySelectorAll("#jhs-detail-external-magnets-feature")).toHaveLength(0);
        expect(document.querySelectorAll("#jhs-magnet-dialog-feature")).toHaveLength(0);
        document.head.innerHTML = "";
        document.body.innerHTML = "";

        const detailCase = (() => {
            const commands = new CommandRegistry();
            const diagnostics = new DiagnosticsService();
            const settings = createSettings({ enable115Offline: false, enable123Offline: false });
            const dialog = createDialogPort(document);
            const notifications = { info: vi.fn(), error: vi.fn(), ok: vi.fn() };
            const container = new DependencyContainer()
                .register(PORT.style, new BrowserStyleAdapter(document))
                .register(SERVICE.clog, { debug: vi.fn(), warn: vi.fn(), error: vi.fn() })
                .register(SERVICE.storage, { getLocal: () => null, setLocal: vi.fn() })
                .register(SERVICE.http, { request: vi.fn() })
                .register(SERVICE.magnet, { getBuiltInSources: () => [{ id: "ext-src", name: "ExtSrc", baseUrl: "https://ext.example.test", enabled: true }], searchSource, getSourceTargetUrl: () => "https://ext.example.test/s" })
                .register(SERVICE.clipboard, { copyText: vi.fn(async () => true) })
                .register(SERVICE.dialog, dialog)
                .register(SERVICE.domUi, { jquery: jqueryFactory, getResponsiveArea: () => ["720px", "700px"] })
                .register(SERVICE.notifications, notifications)
                .register(SERVICE.settings, Object.assign(settings, { get: vi.fn(async () => undefined), set: vi.fn(async () => {}) }))
                .register(SERVICE.offline, { api: {}, receipts: {}, pan123Credential: { startTokenSync: vi.fn(), getStoredToken: vi.fn(async () => "") } })
                .register(SERVICE.state, {})
                .register(SERVICE.events, { on: () => () => {} })
                .register(SERVICE.whatslink, { preview: vi.fn() });
            const runtime = new FeatureRuntime({ container, commands, diagnostics, disabled: [], site: "javdb", route: "detail" });
            runtime.register(externalBridgeManifest);
            runtime.register(magnetDialogManifest);
            return { runtime, commands };
        })();
        await detailCase.runtime.start();
        await detailCase.commands.execute("magnet.open", { movieContext: { carNum: "ABC-123" } });
        expect(document.querySelectorAll("#jhs-detail-external-magnets-feature")).toHaveLength(1);
        expect(document.querySelectorAll("#jhs-magnet-dialog-feature")).toHaveLength(1);
        (await detailCase.runtime.activate("external-bridge")).dispose();
        (await detailCase.runtime.activate("magnet-dialog")).dispose();
    });

    it("writes __jhsMovieContext on the dialog root without global $, excludes native sources, and restores focus to trigger on close", async () => {
        const searchSource = vi.fn(async () => [{
            title: "BLACKED.2025.01.02.1080p",
            magnet: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
            size: "2 GB",
            source: "ExtSrc",
        }]);
        const scope = new LifecycleScope("magnet-dialog-open-test");
        scopes.push(scope);
        const dialog = createDialogPort(document);
        const trigger = document.createElement("button");
        trigger.type = "button";
        document.body.append(trigger);
        trigger.focus();

        const controller = new MagnetHubController({
            storage: { getLocal: () => "native-javdb", setLocal: vi.fn() },
            http: { request: vi.fn() },
            magnet: {
                getBuiltInSources: () => [{ id: "ext-src", name: "ExtSrc", baseUrl: "https://ext.example.test", enabled: true }],
                searchSource,
                getSourceTargetUrl: (_id, keyword) => `https://ext.example.test/${keyword}`,
            },
            resourceSettings: {
                getBuiltInSources: async () => [],
                getMagnetSources: async () => [],
                getMagnetTagRules: async () => [],
                getMagnetFilterRules: async () => [],
                getCloudSettings: () => ({ enable123Offline: true, enable115Offline: false }),
            },
            scope,
            site: "javdb",
            jquery: jqueryFactory,
            clipboard: { copyText: vi.fn(async () => true) },
            dialog,
            ui: { jquery: jqueryFactory },
            notifications: { info: vi.fn(), error: vi.fn(), ok: vi.fn() },
            diagnostics: { recordError: vi.fn() },
        });

        const workspace = controller.openDialog({
            movieContext: { carNum: "JAVDB-W1", displayCarNum: "BLACKED", detailUrl: "/v/w1" },
            keyword: "BLACKED.2025.01.02",
            excludeNative: true,
            trigger,
            scope,
        });
        expect(workspace).not.toBeNull();
        expect(workspace.root.__jhsMovieContext).toMatchObject({ carNum: "JAVDB-W1", displayCarNum: "BLACKED" });

        await vi.waitFor(() => expect(workspace.root.querySelector(".jhs-offline-btn")).not.toBeNull());
        expect(/** @type {any} */ (workspace.root.querySelector(".magnet-container")).__jhsMovieContext).toMatchObject({ carNum: "JAVDB-W1", displayCarNum: "BLACKED" });
        expect(workspace.root.querySelector('[data-engine="native-javdb"]')).toBeNull();
        expect(workspace.root.querySelector('[data-role="source-picker-menu"] input[value="ext-src"]')).not.toBeNull();
        await vi.waitFor(() => expect(workspace.root.querySelector('.jhs-magnet-source-chip[data-source-id="ext-src"]')).not.toBeNull());

        // Simulate missing globalThis.$ so readOwnedMovieContext relies on __jhsMovieContext.
        const savedDollar = /** @type {any} */ (globalThis).$;
        delete (/** @type {any} */ (globalThis)).$;
        try {
            const offlineBtn = workspace.root.querySelector(".jhs-offline-btn");
            expect(readOwnedMovieContext(offlineBtn)).toMatchObject({ carNum: "JAVDB-W1", displayCarNum: "BLACKED" });
        } finally {
            if (savedDollar !== undefined) /** @type {any} */ (globalThis).$ = savedDollar;
        }

        workspace.close();
        expect(document.activeElement).toBe(trigger);
    });

    it("aborts in-flight magnet queries and releases feature cleanups when the magnet dialog closes", async () => {
        /** @type {Array<{ id: string, scope: LifecycleScope, resolve: (value: any[]) => void }>} */
        const pending = [];
        const searchSource = vi.fn((id, _keyword, options) => new Promise((resolve) => {
            pending.push({ id, scope: options.scope, resolve });
        }));
        const featureScope = new LifecycleScope("magnet-dialog-feature-scope");
        scopes.push(featureScope);
        const dialog = createDialogPort(document);

        const controller = new MagnetHubController({
            storage: { getLocal: () => "all", setLocal: vi.fn() },
            http: { request: vi.fn() },
            magnet: {
                getBuiltInSources: () => [
                    { id: "ext-1", name: "Ext1", baseUrl: "https://ext1.example.test", enabled: true },
                    { id: "ext-2", name: "Ext2", baseUrl: "https://ext2.example.test", enabled: true },
                ],
                searchSource,
                getSourceTargetUrl: (_id, keyword) => `https://ext.example.test/${keyword}`,
            },
            resourceSettings: {
                getBuiltInSources: async () => [],
                getMagnetSources: async () => [],
                getMagnetTagRules: async () => [],
                getMagnetFilterRules: async () => [],
                getCloudSettings: () => ({ enable123Offline: false, enable115Offline: false }),
            },
            scope: featureScope,
            site: "javdb",
            jquery: jqueryFactory,
            clipboard: { copyText: vi.fn(async () => true) },
            dialog,
            ui: { jquery: jqueryFactory },
            notifications: { info: vi.fn(), error: vi.fn(), ok: vi.fn() },
            diagnostics: { recordError: vi.fn() },
        });

        const workspace = controller.openDialog({
            movieContext: { carNum: "ABC-123" },
            excludeNative: true,
        });
        expect(workspace).not.toBeNull();
        await vi.waitFor(() => expect(pending).toHaveLength(2));
        const activeQueryScope = pending[0].scope;
        expect(activeQueryScope.disposed).toBe(false);
        expect(activeQueryScope.signal.aborted).toBe(false);

        const cleanupsBeforeClose = featureScope.cleanups.size;
        workspace.close();

        expect(activeQueryScope.disposed).toBe(true);
        expect(activeQueryScope.signal.aborted).toBe(true);
        expect(featureScope.cleanups.size).toBeLessThan(cleanupsBeforeClose);

        // Closing again remains idempotent.
        expect(() => workspace.close()).not.toThrow();

        // Resolving in-flight requests late must not throw or render stale DOM.
        for (const item of pending) item.resolve([{ title: "Late", magnet: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567" }]);
        await Promise.resolve();
        await Promise.resolve();
        expect(workspace.root.isConnected).toBe(false);
    });

    it("releases query cleanups from both feature and dialog scopes after a normal search completes", async () => {
        const searchSource = vi.fn(async (_id, _keyword, options) => {
            expect(options.scope.disposed).toBe(false);
            return [{
                title: "ABC-123",
                magnet: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
                size: "1 GB",
                source: "ExtSrc",
            }];
        });
        const featureScope = new LifecycleScope("magnet-dialog-feature-scope");
        const callerScope = new LifecycleScope("caller-scope");
        scopes.push(featureScope, callerScope);
        const dialog = createDialogPort(document);

        const controller = new MagnetHubController({
            storage: { getLocal: () => "ext-src", setLocal: vi.fn() },
            http: { request: vi.fn() },
            magnet: {
                getBuiltInSources: () => [{ id: "ext-src", name: "ExtSrc", baseUrl: "https://ext.example.test", enabled: true }],
                searchSource,
                getSourceTargetUrl: (_id, keyword) => `https://ext.example.test/${keyword}`,
            },
            resourceSettings: {
                getBuiltInSources: async () => [],
                getMagnetSources: async () => [],
                getMagnetTagRules: async () => [],
                getMagnetFilterRules: async () => [],
                getCloudSettings: () => ({ enable123Offline: false, enable115Offline: false }),
            },
            scope: featureScope,
            site: "javdb",
            jquery: jqueryFactory,
            clipboard: { copyText: vi.fn(async () => true) },
            dialog,
            ui: { jquery: jqueryFactory },
            notifications: { info: vi.fn(), error: vi.fn(), ok: vi.fn() },
            diagnostics: { recordError: vi.fn() },
        });

        const workspace = controller.openDialog({
            movieContext: { carNum: "ABC-123" },
            excludeNative: true,
            scope: callerScope,
        });
        expect(workspace).not.toBeNull();
        await vi.waitFor(() => expect(workspace.root.querySelector(".magnet-result")).not.toBeNull());
        await vi.waitFor(() => expect(workspace.data?.workspace?.queryPending ?? workspace.workspace?.queryPending).toBe(false));
        await Promise.resolve();
        // Only the dialog cleanup should remain on featureScope after query completes.
        expect(featureScope.cleanups.size).toBe(1);
        // Triggering a second search while dialog is open must not accumulate cleanups on featureScope.
        /** @type {HTMLButtonElement} */ (workspace.root.querySelector('[data-action="refresh"]')).click();
        await vi.waitFor(() => expect(searchSource).toHaveBeenCalledTimes(2));
        await vi.waitFor(() => expect(workspace.workspace?.queryPending).toBe(false));
        await Promise.resolve();
        expect(featureScope.cleanups.size).toBe(1);
        workspace.close();
        expect(featureScope.cleanups.size).toBe(0);
    });

    it("aborts superseded queryScope on tab switch and honors featureScope when createMagnetHub omits options.scope", async () => {
        /** @type {Array<{ id: string, scope: LifecycleScope, resolve: (value: any[]) => void }>} */
        const pending = [];
        const searchSource = vi.fn((id, _keyword, options) => new Promise((resolve) => {
            pending.push({ id, scope: options.scope, resolve });
        }));
        const featureScope = new LifecycleScope("magnet-detail-mount-scope");
        scopes.push(featureScope);

        const controller = new MagnetHubController({
            storage: { getLocal: () => "ext-1", setLocal: vi.fn() },
            http: { request: vi.fn() },
            magnet: {
                getBuiltInSources: () => [
                    { id: "ext-1", name: "Ext1", baseUrl: "https://ext1.example.test", enabled: true },
                    { id: "ext-2", name: "Ext2", baseUrl: "https://ext2.example.test", enabled: true },
                ],
                searchSource,
                getSourceTargetUrl: (_id, keyword) => `https://ext.example.test/${keyword}`,
            },
            resourceSettings: {
                getBuiltInSources: async () => [],
                getMagnetSources: async () => [],
                getMagnetTagRules: async () => [],
                getMagnetFilterRules: async () => [],
                getCloudSettings: () => ({ enable123Offline: false, enable115Offline: false }),
            },
            scope: featureScope,
            site: "javdb",
            jquery: jqueryFactory,
            clipboard: { copyText: vi.fn(async () => true) },
            ui: { jquery: jqueryFactory },
            notifications: { info: vi.fn(), error: vi.fn(), ok: vi.fn() },
            diagnostics: { recordError: vi.fn() },
        });

        const hub = await controller.createMagnetHub({ movieContext: { carNum: "ABC-123" } });
        document.body.append(hub[0]);
        await vi.waitFor(() => expect(pending).toHaveLength(1));
        const firstScope = pending[0].scope;
        expect(firstScope.disposed).toBe(false);

        // Toggling a source checkbox in the picker must abort the previous in-flight queryScope.
        const ext2Input = /** @type {HTMLInputElement} */ (hub[0].querySelector('[data-role="source-picker-menu"] input[value="ext-2"]'));
        ext2Input.checked = true;
        ext2Input.dispatchEvent(new Event("change", { bubbles: true }));
        await vi.waitFor(() => expect(pending).toHaveLength(3));
        expect(firstScope.disposed).toBe(true);
        expect(firstScope.signal.aborted).toBe(true);

        const secondScope = pending[1].scope;
        const latestScope = pending[2].scope;
        expect(secondScope.disposed).toBe(false);
        expect(latestScope.disposed).toBe(false);
        featureScope.dispose();
        expect(secondScope.disposed).toBe(true);
        expect(latestScope.disposed).toBe(true);
        expect(latestScope.signal.aborted).toBe(true);
    });

    it("supports optional magnet.open parameters (carNum, movieMeta, title, nativeRows, trigger) for cross-surface callers", async () => {
        const searchSource = vi.fn(async () => []);
        const commands = new CommandRegistry();
        const diagnostics = new DiagnosticsService();
        const settings = createSettings({ enable115Offline: false, enable123Offline: false });
        const dialog = createDialogPort(document);
        const container = new DependencyContainer()
            .register(PORT.style, new BrowserStyleAdapter(document))
            .register(SERVICE.clog, { debug: vi.fn(), warn: vi.fn(), error: vi.fn() })
            .register(SERVICE.storage, { getLocal: () => null, setLocal: vi.fn() })
            .register(SERVICE.http, { request: vi.fn() })
            .register(SERVICE.magnet, {
                getBuiltInSources: () => [{ id: "ext-src", name: "ExtSrc", baseUrl: "https://ext.example.test", enabled: true }],
                searchSource,
                getSourceTargetUrl: (_id, keyword) => `https://ext.example.test/${keyword}`,
            })
            .register(SERVICE.clipboard, { copyText: vi.fn(async () => true) })
            .register(SERVICE.dialog, dialog)
            .register(SERVICE.domUi, { jquery: jqueryFactory, getResponsiveArea: () => ["720px", "700px"] })
            .register(SERVICE.notifications, { info: vi.fn(), error: vi.fn(), ok: vi.fn() })
            .register(SERVICE.settings, Object.assign(settings, { get: vi.fn(async () => undefined), set: vi.fn(async () => {}) }))
            .register(SERVICE.offline, { api: {}, receipts: {}, pan123Credential: { startTokenSync: vi.fn(), getStoredToken: vi.fn(async () => "") } })
            .register(SERVICE.state, {})
            .register(SERVICE.events, { on: () => () => {} })
            .register(SERVICE.whatslink, { preview: vi.fn() });
        const runtime = new FeatureRuntime({ container, commands, diagnostics, disabled: [], site: "javdb", route: "detail" });
        runtime.register(externalBridgeManifest);
        runtime.register(magnetDialogManifest);
        await runtime.start();

        const trigger = document.createElement("button");
        document.body.append(trigger);
        const handle = await commands.execute("magnet.open", {
            carNum: "SSIS-777",
            keyword: "SSIS-777",
            movieMeta: { maker: "S1", actress: "三上悠亜" },
            title: "Original Title",
            nativeRows: [{ title: "站内ED2K", magnet: "ed2k://|file|SSIS-777.mp4|1024|0123456789abcdef0123456789abcdef|/", sourceKey: "native-javdb" }],
            trigger,
        });
        expect(handle).not.toBeNull();
        expect(handle.root.__jhsMovieContext).toMatchObject({ carNum: "SSIS-777", maker: "S1", title: "Original Title" });
        await vi.waitFor(() => expect(searchSource).toHaveBeenCalledWith("ext-src", "SSIS-777", expect.any(Object)));
        handle.close();
        (await runtime.activate("external-bridge")).dispose();
        (await runtime.activate("magnet-dialog")).dispose();
    });

    it("aborts in-flight queries and discards late results when closing openDialog", async () => {
        /** @type {Array<{ scope: LifecycleScope, resolve: (value: any[]) => void }>} */
        const pending = [];
        const searchSource = vi.fn((_id, _keyword, options) => new Promise((resolve) => {
            pending.push({ scope: options.scope, resolve });
        }));
        const featureScope = new LifecycleScope("magnet-dialog-abort-scope");
        scopes.push(featureScope);
        const dialog = createDialogPort(document);

        const controller = new MagnetHubController({
            storage: { getLocal: () => null, setLocal: vi.fn() },
            http: { request: vi.fn() },
            magnet: {
                getBuiltInSources: () => [{ id: "ext-src", name: "ExtSrc", baseUrl: "https://ext.example.test", enabled: true }],
                searchSource,
                getSourceTargetUrl: (_id, keyword) => `https://ext.example.test/${keyword}`,
            },
            resourceSettings: {
                getBuiltInSources: async () => [],
                getMagnetSources: async () => [],
                getMagnetTagRules: async () => [],
                getMagnetFilterRules: async () => [],
                getCloudSettings: () => ({ enable123Offline: false, enable115Offline: false }),
            },
            scope: featureScope,
            site: "javdb",
            jquery: jqueryFactory,
            clipboard: { copyText: vi.fn(async () => true) },
            dialog,
            ui: { jquery: jqueryFactory },
            notifications: { info: vi.fn(), error: vi.fn(), ok: vi.fn() },
            diagnostics: { recordError: vi.fn() },
        });

        const handle = controller.openDialog({
            movieContext: { carNum: "ABC-123" },
            excludeNative: true,
        });
        expect(handle).not.toBeNull();
        await vi.waitFor(() => expect(pending).toHaveLength(1));
        const inFlightScope = pending[0].scope;
        expect(inFlightScope.disposed).toBe(false);

        handle.close();
        expect(inFlightScope.disposed).toBe(true);
        expect(inFlightScope.signal.aborted).toBe(true);

        pending[0].resolve([{ title: "Late magnet", magnet: "magnet:?xt=urn:btih:" + "1".repeat(40), source: "ext-src" }]);
        await Promise.resolve();
        await Promise.resolve();
        expect(handle.root.querySelector(".magnet-result")).toBeNull();
        expect(controller.diagnostics.recordError).not.toHaveBeenCalled();
    });
});
