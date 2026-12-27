// @ts-check
// @vitest-environment jsdom

import { webcrypto } from "node:crypto";
import jqueryFactory from "jquery";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandRegistry } from "../src/app/command-registry.js";
import { DependencyContainer } from "../src/app/dependency-container.js";
import { FeatureRuntime } from "../src/app/feature-runtime.js";
import { PORT, SERVICE } from "../src/contracts/tokens.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { MagnetHubController } from "../src/features/external-bridge/magnet-hub-controller.js";
import externalBridgeManifest from "../src/features/external-bridge/manifest.js";
import magnetDialogManifest from "../src/features/external-bridge/magnet-dialog-manifest.js";
import { WhatsLinkNativeController } from "../src/features/external-bridge/whatslink-native-controller.js";
import { BrowserStyleAdapter } from "../src/platform/browser/browser-style-adapter.js";
import { JavBusHostAdapter } from "../src/platform/hosts/javbus-host-adapter.js";
import { JavDbHostAdapter } from "../src/platform/hosts/javdb-host-adapter.js";
import { DiagnosticsService } from "../src/services/diagnostics-service.js";
import { DomUiService } from "../src/services/dom-ui-service.js";
import { WHATSLINK_PREVIEW_STYLE_ID } from "../src/ui/detail/whatslink-preview-dialog.js";

const VALID_MAGNET_1 = "magnet:?xt=urn:btih:dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c&dn=Sample+1";
const VALID_MAGNET_2 = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Sample+2";
const VALID_ED2K = "ed2k://|file|sample.mp4|1024|0123456789abcdef0123456789abcdef|/";
const HTTP_LINK = "https://example.com/not-a-magnet";

/** @type {LifecycleScope[]} */
const activeScopes = [];

afterEach(() => {
    while (activeScopes.length) {
        activeScopes.pop()?.dispose();
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.head.innerHTML = "";
    document.body.innerHTML = "";
});

function installViewerMock() {
    /** @type {Array<{ host: HTMLElement, options: any, destroy: ReturnType<typeof vi.fn>, viewer: HTMLElement }>} */
    const instances = [];
    class ViewerMock {
        /** @param {HTMLElement} host @param {any} options */
        constructor(host, options) {
            this.host = host;
            this.options = options;
            this.viewer = document.createElement("div");
            this.viewer.className = "viewer-container jhs-image-viewer";
            this.canvas = document.createElement("div");
            this.footer = document.createElement("div");
            Object.defineProperty(this.footer, "offsetHeight", { configurable: true, value: 64 });
            this.viewer.append(this.canvas, this.footer);
            this.viewerData = { width: 1200, height: 800 };
            this.imageData = { width: 640, height: 360, naturalWidth: 640, naturalHeight: 360 };
            this.viewed = true;
            this.index = options.initialViewIndex || 0;
            this.zoomTo = vi.fn();
            this.moveTo = vi.fn();
            this.zoom = vi.fn();
            this.move = vi.fn();
            this.prev = vi.fn();
            this.next = vi.fn();
            this.destroy = vi.fn(() => {
                this.viewer.remove();
            });
            this.show = vi.fn(() => {
                document.body.append(this.viewer);
                options.ready?.();
                options.shown?.();
            });
            instances.push(this);
        }
    }
    vi.stubGlobal("Viewer", ViewerMock);
    return instances;
}

function createDeferred() {
    /** @type {(value: any) => void} */
    let resolve = () => {};
    /** @type {(reason?: unknown) => void} */
    let reject = () => {};
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function createSettings(initial = {}) {
    const target = new window.EventTarget();
    let values = { ...initial };
    return Object.assign(target, {
        snapshot: () => ({ ...values }),
        get: vi.fn(async (key) => values[key]),
        set: vi.fn(async (key, value) => {
            values = { ...values, [key]: value };
        }),
        update(patch) {
            values = { ...values, ...patch };
            target.dispatchEvent(new CustomEvent("settings.changed", { detail: { names: Object.keys(patch) } }));
        },
    });
}

function createEventBus() {
    /** @type {Map<string, Set<(payload?: any) => void>>} */
    const handlers = new Map();
    return {
        on(name, handler) {
            const set = handlers.get(name) ?? new Set();
            set.add(handler);
            handlers.set(name, set);
            return () => set.delete(handler);
        },
        emit(name, payload) {
            for (const handler of handlers.get(name) ?? []) handler(payload);
        },
        listenerCount(name) {
            return handlers.get(name)?.size ?? 0;
        },
    };
}

function createDialogPort(doc = document) {
    let nextId = 1;
    /** @type {Map<number, { layer: HTMLElement, end?: () => void }>} */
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
        activeCount: () => layers.size,
    };
}

function createWhatsLinkServiceMock(previewImpl) {
    return {
        preview: vi.fn(previewImpl ?? (async () => ({
            cached: false,
            result: {
                status: "unindexed",
                indexed: false,
                protocol: "magnet",
                cacheKey: "btih:dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c",
                shortHash: "dd8255ec",
                type: "UNKNOWN",
                fileType: "",
                fileTypeLabel: "",
                name: "",
                size: 0,
                count: 0,
                screenshots: [],
            },
        }))),
    };
}

function buildFeatureRuntime({ route = "detail", site = "javdb", hostAdapter, settings, events, whatslink, openImageViewer = vi.fn(), disabled = [], styleAdapter = new BrowserStyleAdapter(document) }) {
    const commands = new CommandRegistry();
    const diagnostics = new DiagnosticsService();
    const styleRegisterSpy = vi.spyOn(styleAdapter, "register");
    const dialog = createDialogPort(document);
    const container = new DependencyContainer()
        .register(PORT.style, styleAdapter)
        .register(SERVICE.clog, { debug: vi.fn(), warn: vi.fn(), error: vi.fn() })
        .register(SERVICE.storage, { getLocal: () => null, setLocal: vi.fn() })
        .register(SERVICE.http, { request: vi.fn() })
        .register(SERVICE.magnet, {
            getBuiltInSources: () => [{ id: "ext-src", name: "ExtSrc", baseUrl: "https://ext.example.test", enabled: true }],
            searchSource: vi.fn(async () => []),
            getSourceTargetUrl: (_id, keyword) => `https://ext.example.test/${keyword}`,
        })
        .register(SERVICE.clipboard, { copyText: vi.fn(async () => true) })
        .register(SERVICE.dialog, dialog)
        .register(SERVICE.domUi, {
            jquery: jqueryFactory,
            getResponsiveArea: () => ["720px", "700px"],
            openImageViewer,
        })
        .register(SERVICE.notifications, { info: vi.fn(), error: vi.fn(), ok: vi.fn() })
        .register(SERVICE.settings, settings)
        .register(SERVICE.offline, {
            api: { getIntegrationHomeUrl: () => "https://pan.example/", submitWithIntegration: vi.fn() },
            receipts: {},
            pan123Credential: { startTokenSync: vi.fn(), getStoredToken: vi.fn(async () => "") },
        })
        .register(SERVICE.state, { appendOfflineHistory: vi.fn(), patch: vi.fn() })
        .register(SERVICE.events, events)
        .register(SERVICE.whatslink, whatslink);
    if (hostAdapter) {
        container.register(PORT.host, hostAdapter);
    }
    const runtime = new FeatureRuntime({ container, commands, diagnostics, disabled, site, route });
    runtime.register(externalBridgeManifest);
    runtime.register(magnetDialogManifest);
    return { runtime, commands, diagnostics, styleAdapter, styleRegisterSpy, dialog };
}

describe("external-bridge and magnet-dialog WhatsLink manifest contract", () => {
    it("requires SERVICE.whatslink on both manifests while preserving external-bridge.optionalRequires", () => {
        expect(externalBridgeManifest.requires).toContain(SERVICE.whatslink);
        expect(magnetDialogManifest.requires).toContain(SERVICE.whatslink);
        expect(externalBridgeManifest.optionalRequires).toEqual([PORT.host, SERVICE.movie, SERVICE.translation]);
    });

    it("activates both manifests on the same Document with real BrowserStyleAdapter without Duplicate style and unmounts only after both dispose", async () => {
        const settings = createSettings({ enableWhatsLinkCheck: false, enable115Offline: false, enable123Offline: false });
        const events = createEventBus();
        const whatslink = createWhatsLinkServiceMock();
        const { runtime, diagnostics, styleRegisterSpy } = buildFeatureRuntime({ settings, events, whatslink });

        await runtime.start();
        const bridgeHandle = await runtime.activate("external-bridge");
        const dialogHandle = await runtime.activate("magnet-dialog");

        expect(diagnostics.errors).toEqual([]);
        expect(document.querySelectorAll(`#${WHATSLINK_PREVIEW_STYLE_ID}`)).toHaveLength(1);
        expect(styleRegisterSpy.mock.calls.filter(([id]) => id === WHATSLINK_PREVIEW_STYLE_ID)).toHaveLength(1);

        bridgeHandle.dispose();
        expect(document.querySelectorAll(`#${WHATSLINK_PREVIEW_STYLE_ID}`)).toHaveLength(1);

        dialogHandle.dispose();
        expect(document.querySelectorAll(`#${WHATSLINK_PREVIEW_STYLE_ID}`)).toHaveLength(0);

        // Reverse disposal order
        const second = buildFeatureRuntime({ settings, events, whatslink });
        await second.runtime.start();
        const b2 = await second.runtime.activate("external-bridge");
        const d2 = await second.runtime.activate("magnet-dialog");
        expect(document.querySelectorAll(`#${WHATSLINK_PREVIEW_STYLE_ID}`)).toHaveLength(1);
        d2.dispose();
        expect(document.querySelectorAll(`#${WHATSLINK_PREVIEW_STYLE_ID}`)).toHaveLength(1);
        b2.dispose();
        expect(document.querySelectorAll(`#${WHATSLINK_PREVIEW_STYLE_ID}`)).toHaveLength(0);
    });
});

describe("MagnetHubController WhatsLink integration and live toggle", () => {
    it("hides buttons by default, toggles live on settings.changed without refetching, aborts on disable/close, and preserves alt/referrerPolicy/metaBar via built-in createImageViewer", async () => {
        if (!window.crypto?.subtle) {
            Object.defineProperty(window, "crypto", { value: webcrypto, configurable: true });
        }
        const viewerInstances = installViewerMock();
        const scope = new LifecycleScope("magnet-hub-whatslink-test");
        activeScopes.push(scope);
        const settings = createSettings({
            enableWhatsLinkCheck: false,
            enable115Offline: false,
            enable123Offline: false,
        });
        const events = createEventBus();
        const dialog = createDialogPort(document);
        const pendingPreview = createDeferred();
        /** @type {AbortSignal | null} */
        let capturedSignal = null;
        const whatslink = createWhatsLinkServiceMock(async (_link, opts) => {
            capturedSignal = opts?.signal ?? null;
            return pendingPreview.promise;
        });
        const searchSource = vi.fn(async () => [
            { title: "Magnet One", magnet: VALID_MAGNET_1, source: "ext-src", seeders: 10 },
            { title: "ED2K Two", magnet: VALID_ED2K, source: "ext-src", seeders: 2 },
            { title: "HTTP Invalid", magnet: HTTP_LINK, source: "ext-src", seeders: 1 },
        ]);
        const legacyUiViewer = vi.fn();
        const ui = new DomUiService(jqueryFactory, {}, legacyUiViewer);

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
            settings,
            events,
            whatslink,
            dialog,
            ui,
            scope,
            site: "javdb",
            jquery: jqueryFactory,
            clipboard: { copyText: vi.fn(async () => true) },
            notifications: { info: vi.fn(), error: vi.fn(), ok: vi.fn() },
            diagnostics: new DiagnosticsService(),
            document,
            window,
        });

        const handle = controller.openDialog({ movieContext: { carNum: "ABC-123" }, excludeNative: true });
        expect(handle).not.toBeNull();
        await vi.waitFor(() => expect(handle.root.querySelectorAll(".magnet-result")).toHaveLength(3));
        expect(searchSource).toHaveBeenCalledTimes(1);

        // Default off: zero WhatsLink buttons
        expect(handle.root.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);

        // Live toggle ON: mounts buttons only for valid magnet & ed2k rows, without refetching searchSource
        settings.update({ enableWhatsLinkCheck: true });
        expect(handle.root.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(2);
        expect(searchSource).toHaveBeenCalledTimes(1);
        const rows = [...handle.root.querySelectorAll(".magnet-result")];
        expect(rows[0].querySelector(".jhs-magnet-extra-slot .jhs-whatslink-btn")?.textContent).toBe("验车");
        expect(rows[1].querySelector(".jhs-magnet-extra-slot .jhs-whatslink-btn")?.textContent).toBe("验车");
        expect(rows[2].querySelector(".jhs-whatslink-btn")).toBeNull();

        // Click triggers preview; live toggle OFF removes buttons and aborts active preview
        /** @type {HTMLButtonElement} */ (rows[0].querySelector(".jhs-whatslink-btn")).click();
        await vi.waitFor(() => expect(whatslink.preview).toHaveBeenCalledTimes(1));
        expect(capturedSignal?.aborted).toBe(false);

        settings.update({ enableWhatsLinkCheck: false });
        expect(handle.root.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);
        expect(capturedSignal?.aborted).toBe(true);
        expect(searchSource).toHaveBeenCalledTimes(1);

        // Turn back ON and verify screenshot response uses built-in createImageViewer preserving alt, referrerPolicy, metaBar, and scope disposal
        settings.update({ enableWhatsLinkCheck: true });
        expect(handle.root.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(2);
        whatslink.preview.mockResolvedValueOnce({
            cached: false,
            result: {
                status: "screenshots",
                indexed: true,
                protocol: "magnet",
                cacheKey: "btih:dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c",
                shortHash: "dd8255ec",
                type: "FOLDER",
                fileType: "folder",
                fileTypeLabel: "文件夹",
                name: "Sample Movie",
                size: 1024 * 1024,
                count: 2,
                screenshots: [{ url: "https://whatslink.link/image/aaa", time: 1 }],
            },
        });
        /** @type {HTMLButtonElement} */ (handle.root.querySelector(".jhs-whatslink-btn")).click();
        await vi.waitFor(() => expect(viewerInstances).toHaveLength(1));
        expect(legacyUiViewer).not.toHaveBeenCalled();
        const instance = viewerInstances[0];
        const sourceImg = instance.host.querySelector("img");
        expect(sourceImg?.getAttribute("alt")).toBe("Sample Movie");
        expect(sourceImg?.getAttribute("referrerpolicy")).toBe("no-referrer");
        expect(sourceImg?.referrerPolicy).toBe("no-referrer");
        expect(instance.viewer.querySelector("[data-jhs-viewer-meta] .jhs-image-viewer-meta__title")?.textContent).toBe("Sample Movie");
        expect(instance.destroy).not.toHaveBeenCalled();

        // Closing dialog releases mountScope, destroying the viewer and releasing listeners cleanly
        handle.close();
        expect(instance.destroy).toHaveBeenCalledTimes(1);
        const callsBefore = handle.workspace?.refreshExtraActions ? vi.spyOn(handle.workspace, "refreshExtraActions") : null;
        settings.update({ enableWhatsLinkCheck: false });
        if (callsBefore) expect(callsBefore).not.toHaveBeenCalled();
    });

    it("sanitizes preview.open rejections in MagnetHubController diagnostics and notifies user without console leaks", async () => {
        if (!window.crypto?.subtle) {
            Object.defineProperty(window, "crypto", { value: webcrypto, configurable: true });
        }
        const scope = new LifecycleScope("magnet-hub-whatslink-sanitize-test");
        activeScopes.push(scope);
        const settings = createSettings({ enableWhatsLinkCheck: true, enable115Offline: false, enable123Offline: false });
        const events = createEventBus();
        const dialog = createDialogPort(document);
        const diagnostics = new DiagnosticsService();
        const notifications = { info: vi.fn(), error: vi.fn(), ok: vi.fn() };
        const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        const secretSuffix = "magnet:?xt=urn:btih:dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c&dn=SECRET_NAME_ALPHA&tr=https%3A%2F%2Ftracker.secret.example%2Fannounce%3Fpasskey%3Dtopsecret123 file=secret_movie.mp4";
        const previewRejects = [
            { code: "UI_BOOM", detail: `failed opening ${secretSuffix}` },
            `failed string ${secretSuffix}`,
            new Error(`failed error ${secretSuffix}`),
        ];
        let rejectIdx = 0;
        const originalOpen = dialog.open.getMockImplementation();
        dialog.open.mockImplementation((opts) => {
            if (opts?.title === "WhatsLink 验车预览") {
                throw previewRejects[rejectIdx++];
            }
            return originalOpen(opts);
        });

        const controller = new MagnetHubController({
            storage: { getLocal: () => null, setLocal: vi.fn() },
            http: { request: vi.fn() },
            magnet: {
                getBuiltInSources: () => [{ id: "ext-src", name: "ExtSrc", baseUrl: "https://ext.example.test", enabled: true }],
                searchSource: vi.fn(async () => [{ title: "Magnet One", magnet: VALID_MAGNET_1, source: "ext-src", seeders: 10 }]),
                getSourceTargetUrl: (_id, keyword) => `https://ext.example.test/${keyword}`,
            },
            resourceSettings: {
                getBuiltInSources: async () => [],
                getMagnetSources: async () => [],
                getMagnetTagRules: async () => [],
                getMagnetFilterRules: async () => [],
                getCloudSettings: () => ({ enable123Offline: false, enable115Offline: false }),
            },
            settings,
            events,
            whatslink: createWhatsLinkServiceMock(),
            dialog,
            ui: { jquery: jqueryFactory },
            scope,
            site: "javdb",
            jquery: jqueryFactory,
            clipboard: { copyText: vi.fn(async () => true) },
            notifications,
            diagnostics,
            document,
            window,
        });

        const handle = controller.openDialog({ movieContext: { carNum: "ABC-123" }, excludeNative: true });
        await vi.waitFor(() => expect(handle.root.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(1));

        for (let i = 0; i < previewRejects.length; i++) {
            /** @type {HTMLButtonElement} */ (handle.root.querySelector(".jhs-whatslink-btn")).click();
            await vi.waitFor(() => expect(diagnostics.errors).toHaveLength(i + 1));
        }

        const serialized = JSON.stringify(diagnostics.errors);
        expect(serialized).not.toContain("magnet:");
        expect(serialized).not.toContain("dn=");
        expect(serialized).not.toContain("tr=");
        expect(serialized).not.toContain("passkey");
        expect(serialized).not.toContain("secret_movie.mp4");
        expect(serialized).not.toContain("SECRET_NAME_ALPHA");
        for (const entry of diagnostics.errors) {
            expect(entry.error).toBeUndefined();
            expect(typeof entry.code).toBe("string");
            expect(entry.code).toBe("NETWORK_ERROR");
        }
        expect(notifications.error).toHaveBeenCalledTimes(3);
        expect(consoleErrorSpy).not.toHaveBeenCalled();
    });
});

describe("WhatsLinkNativeController on JavDB and JavBus native magnet rows", () => {
    it("enforces JavDB invariants: default zero DOM, before .jhs-offline-btn, tail-append without offline btn, idempotent, link updates, dynamic rows, live close, click opens preview", () => {
        document.body.innerHTML = `
            <div class="video-detail">
                <div data-controller="magnet-sort">
                    <div id="magnets-content">
                        <div class="item" data-row="1">
                            <div class="magnet-name"><a href="${VALID_MAGNET_1}"><span class="name">One</span></a></div>
                            <div class="buttons">
                                <button class="copy-to-clipboard" data-clipboard-text="${VALID_MAGNET_1}">复制</button>
                                <button type="button" class="jhs-offline-btn">离线</button>
                            </div>
                        </div>
                        <div class="item" data-row="2">
                            <div class="magnet-name"><a href="${VALID_ED2K}"><span class="name">Two ED2K</span></a></div>
                            <div class="buttons">
                                <button class="copy-to-clipboard" data-clipboard-text="${VALID_ED2K}">复制</button>
                            </div>
                        </div>
                        <div class="item" data-row="3">
                            <div class="magnet-name"><a href="${HTTP_LINK}"><span class="name">Bad HTTP</span></a></div>
                            <div class="buttons">
                                <a href="${HTTP_LINK}">打开</a>
                            </div>
                        </div>
                    </div>
                </div>
                <section class="jhs-review-panel">
                    <div class="item"><div class="magnet-name"><a href="${VALID_MAGNET_1}">review</a></div><div class="buttons"></div></div>
                </section>
            </div>
        `;
        const hostAdapter = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc-1"));
        const settings = createSettings({ enableWhatsLinkCheck: false });
        const events = createEventBus();
        const whatslinkPreview = { open: vi.fn(async () => {}), cancel: vi.fn(), dispose: vi.fn() };
        const scope = new LifecycleScope("whatslink-native-javdb");
        activeScopes.push(scope);

        const controller = new WhatsLinkNativeController({
            document,
            window,
            route: "detail",
            site: "javdb",
            hostAdapter,
            settings,
            events,
            jquery: jqueryFactory,
            whatslinkPreview,
            scope,
        });
        expect(controller.start()).toBe(true);

        // Default off: zero buttons
        expect(document.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);

        // Enable live
        settings.update({ enableWhatsLinkCheck: true });
        const row1 = document.querySelector('[data-row="1"]');
        const row2 = document.querySelector('[data-row="2"]');
        const row3 = document.querySelector('[data-row="3"]');
        const r1Buttons = [...row1.querySelector(".buttons").children];
        expect(row1.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(1);
        expect(row1.querySelectorAll(".jhs-offline-btn")).toHaveLength(1);
        expect(r1Buttons.at(-1).classList.contains("jhs-offline-btn")).toBe(true);
        expect(r1Buttons.at(-2).classList.contains("jhs-whatslink-btn")).toBe(true);

        // Row without offline button: tail-appended
        expect(row2.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(1);
        expect(row2.querySelector(".buttons").lastElementChild.classList.contains("jhs-whatslink-btn")).toBe(true);

        // Invalid HTTP link ignored; review panel excluded
        expect(row3.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);
        expect(document.querySelectorAll(".jhs-review-panel .jhs-whatslink-btn")).toHaveLength(0);

        // Idempotent re-sync does not duplicate
        controller.sync();
        events.emit("magnet-items-updated");
        expect(row1.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(1);
        expect(row2.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(1);

        // Clicking opens whatslinkPreview.open with rawLink, trigger, and titleHint
        /** @type {HTMLButtonElement} */ (row1.querySelector(".jhs-whatslink-btn")).click();
        expect(whatslinkPreview.open).toHaveBeenCalledWith(VALID_MAGNET_1, expect.objectContaining({
            trigger: row1.querySelector(".jhs-whatslink-btn"),
            titleHint: "One",
        }));

        // Link changed on row1 -> re-sync updates target link
        row1.querySelector(".copy-to-clipboard").setAttribute("data-clipboard-text", VALID_MAGNET_2);
        row1.querySelector(".magnet-name a").setAttribute("href", VALID_MAGNET_2);
        events.emit("magnet-items-updated");
        expect(row1.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(1);
        /** @type {HTMLButtonElement} */ (row1.querySelector(".jhs-whatslink-btn")).click();
        expect(whatslinkPreview.open).toHaveBeenLastCalledWith(VALID_MAGNET_2, expect.objectContaining({
            trigger: row1.querySelector(".jhs-whatslink-btn"),
        }));

        // Dynamically added row gets button on magnet-items-updated
        const newRow = document.createElement("div");
        newRow.className = "item";
        newRow.setAttribute("data-row", "4");
        const nameDiv = document.createElement("div");
        nameDiv.className = "magnet-name";
        const link = document.createElement("a");
        link.href = VALID_MAGNET_2;
        link.textContent = "Four";
        nameDiv.append(link);
        const btnDiv = document.createElement("div");
        btnDiv.className = "buttons";
        const offBtn = document.createElement("button");
        offBtn.className = "jhs-offline-btn";
        offBtn.textContent = "离线";
        btnDiv.append(offBtn);
        newRow.append(nameDiv, btnDiv);
        document.querySelector("#magnets-content").append(newRow);
        events.emit("magnet-items-updated");
        expect(newRow.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(1);
        expect(newRow.querySelector(".buttons").lastElementChild).toBe(offBtn);

        // Live disable removes all buttons and cancels active preview
        whatslinkPreview.cancel.mockClear();
        settings.update({ enableWhatsLinkCheck: false });
        expect(document.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);
        expect(whatslinkPreview.cancel).toHaveBeenCalledTimes(1);

        // Dispose removes event listeners
        scope.dispose();
        expect(events.listenerCount("magnet-items-updated")).toBe(0);
        settings.update({ enableWhatsLinkCheck: true });
        expect(document.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);
    });

    it("enforces JavBus invariants: single .jhs-offline-actions in first td, schema columns unchanged, before .jhs-offline-btn, removes only empty owned wrappers", () => {
        document.body.innerHTML = `
            <div class="container">
                <div class="movie">
                    <table id="magnet-table">
                        <tbody>
                            <tr><td>磁力名称</td><td>大小</td><td>日期</td></tr>
                            <tr data-row="with-offline">
                                <td><a href="${VALID_MAGNET_1}">BUS-1</a><span class="jhs-offline-actions"><button type="button" class="jhs-offline-btn">离线</button></span></td>
                                <td>1GB</td>
                                <td>2026-12-01</td>
                            </tr>
                            <tr data-row="no-offline">
                                <td><a href="${VALID_MAGNET_2}">BUS-2</a></td>
                                <td>2GB</td>
                                <td>2026-12-02</td>
                            </tr>
                            <tr data-row="bad-link">
                                <td><a href="${HTTP_LINK}">BUS-BAD</a></td>
                                <td>3GB</td>
                                <td>2026-12-03</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>
        `;
        const hostAdapter = new JavBusHostAdapter(document, new URL("https://www.javbus.com/ABC-1"));
        const settings = createSettings({ enableWhatsLinkCheck: false });
        const events = createEventBus();
        const whatslinkPreview = { open: vi.fn(async () => {}), cancel: vi.fn(), dispose: vi.fn() };
        const scope = new LifecycleScope("whatslink-native-javbus");
        activeScopes.push(scope);

        const controller = new WhatsLinkNativeController({
            document,
            window,
            route: "detail",
            site: "javbus",
            hostAdapter,
            settings,
            events,
            jquery: jqueryFactory,
            whatslinkPreview,
            scope,
        });
        expect(controller.start()).toBe(true);

        // Default off: no buttons and no newly created empty wrapper
        const rowWithOffline = document.querySelector('[data-row="with-offline"]');
        const rowNoOffline = document.querySelector('[data-row="no-offline"]');
        const rowBad = document.querySelector('[data-row="bad-link"]');
        expect(document.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);
        expect(rowNoOffline.querySelectorAll(".jhs-offline-actions")).toHaveLength(0);

        // Enable live
        settings.update({ enableWhatsLinkCheck: true });
        expect(rowWithOffline.children).toHaveLength(3);
        expect(rowNoOffline.children).toHaveLength(3);
        expect(rowWithOffline.querySelector("td").querySelectorAll(":scope > .jhs-offline-actions")).toHaveLength(1);
        expect(rowNoOffline.querySelector("td").querySelectorAll(":scope > .jhs-offline-actions")).toHaveLength(1);
        expect(rowBad.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);
        expect(rowBad.querySelectorAll(".jhs-offline-actions")).toHaveLength(0);

        const withOfflineActions = rowWithOffline.querySelector(".jhs-offline-actions");
        expect(withOfflineActions.children[0].classList.contains("jhs-whatslink-btn")).toBe(true);
        expect(withOfflineActions.children[1].classList.contains("jhs-offline-btn")).toBe(true);

        // Idempotent re-sync
        events.emit("magnet-items-updated");
        expect(rowWithOffline.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(1);
        expect(rowNoOffline.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(1);
        expect(rowNoOffline.querySelectorAll(".jhs-offline-actions")).toHaveLength(1);

        // Live disable: removes buttons, keeps non-empty wrapper holding .jhs-offline-btn, removes empty owned wrapper
        settings.update({ enableWhatsLinkCheck: false });
        expect(document.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);
        expect(rowWithOffline.querySelectorAll(".jhs-offline-actions")).toHaveLength(1);
        expect(rowWithOffline.querySelectorAll(".jhs-offline-btn")).toHaveLength(1);
        expect(rowNoOffline.querySelectorAll(".jhs-offline-actions")).toHaveLength(0);

        // Dispose cleans up after re-enabling
        settings.update({ enableWhatsLinkCheck: true });
        expect(document.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(2);
        scope.dispose();
        expect(document.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);
        expect(rowNoOffline.querySelectorAll(".jhs-offline-actions")).toHaveLength(0);
    });

    it("mounts through external-bridge manifest on detail route and cleans up on feature disposal", async () => {
        document.body.innerHTML = `
            <div class="video-detail">
                <div data-controller="magnet-sort">
                    <div id="magnets-content">
                        <div class="item">
                            <div class="magnet-name"><a href="${VALID_MAGNET_1}"><span class="name">Manifest Row</span></a></div>
                            <div class="buttons">
                                <button class="copy-to-clipboard" data-clipboard-text="${VALID_MAGNET_1}">复制</button>
                                <button type="button" class="jhs-offline-btn">离线</button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
        const hostAdapter = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc-1"));
        const settings = createSettings({ enableWhatsLinkCheck: true, enable115Offline: false, enable123Offline: false });
        const events = createEventBus();
        const whatslink = createWhatsLinkServiceMock();
        const { runtime } = buildFeatureRuntime({ route: "detail", site: "javdb", hostAdapter, settings, events, whatslink });

        await runtime.start();
        const bridgeHandle = await runtime.activate("external-bridge");

        expect(document.querySelectorAll("#magnets-content .jhs-whatslink-btn")).toHaveLength(1);
        expect(document.querySelector("#magnets-content .buttons").lastElementChild.classList.contains("jhs-offline-btn")).toBe(true);

        bridgeHandle.dispose();
        expect(document.querySelectorAll("#magnets-content .jhs-whatslink-btn")).toHaveLength(0);
    });

    it("mounts native buttons via built-in createImageViewer preserving alt/referrerPolicy/metaBar and destroys viewer on scope disposal", async () => {
        const viewerInstances = installViewerMock();
        document.body.innerHTML = `
            <div class="video-detail">
                <div data-controller="magnet-sort">
                    <div id="magnets-content">
                        <div class="item">
                            <div class="magnet-name"><a href="${VALID_MAGNET_1}"><span class="name">Native Sample</span></a></div>
                            <div class="buttons">
                                <button class="copy-to-clipboard" data-clipboard-text="${VALID_MAGNET_1}">复制</button>
                                <button type="button" class="jhs-offline-btn">离线</button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
        const hostAdapter = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc-1"));
        const settings = createSettings({ enableWhatsLinkCheck: true });
        const events = createEventBus();
        const dialog = createDialogPort(document);
        const legacyUiViewer = vi.fn();
        const ui = new DomUiService(jqueryFactory, {}, legacyUiViewer);
        const whatslink = createWhatsLinkServiceMock(async () => ({
            cached: false,
            result: {
                status: "screenshots",
                indexed: true,
                protocol: "magnet",
                cacheKey: "btih:dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c",
                shortHash: "dd8255ec",
                type: "FOLDER",
                fileType: "folder",
                fileTypeLabel: "文件夹",
                name: "Native Sample Title",
                size: 2048,
                count: 1,
                screenshots: [{ url: "https://whatslink.link/image/native1", time: 0 }],
            },
        }));
        const scope = new LifecycleScope("whatslink-native-viewer-test");
        activeScopes.push(scope);

        const controller = new WhatsLinkNativeController({
            document,
            window,
            route: "detail",
            site: "javdb",
            hostAdapter,
            settings,
            events,
            jquery: jqueryFactory,
            whatslink,
            dialog,
            ui,
            diagnostics: new DiagnosticsService(),
            scope,
        });
        expect(controller.start()).toBe(true);

        /** @type {HTMLButtonElement} */ (document.querySelector(".jhs-whatslink-btn")).click();
        await vi.waitFor(() => expect(viewerInstances).toHaveLength(1));
        expect(legacyUiViewer).not.toHaveBeenCalled();
        const sourceImg = viewerInstances[0].host.querySelector("img");
        expect(sourceImg?.getAttribute("alt")).toBe("Native Sample Title");
        expect(sourceImg?.getAttribute("referrerpolicy")).toBe("no-referrer");
        expect(viewerInstances[0].viewer.querySelector("[data-jhs-viewer-meta] .jhs-image-viewer-meta__title")?.textContent).toBe("Native Sample Title");
        expect(viewerInstances[0].destroy).not.toHaveBeenCalled();

        scope.dispose();
        expect(viewerInstances[0].destroy).toHaveBeenCalledTimes(1);
    });

    it("mounts native buttons even when external-bridge.offline or UnifiedOfflinePlugin is disabled or fails to initialize", async () => {
        const javdbHtml = `
            <div class="video-detail">
                <div data-controller="magnet-sort">
                    <div id="magnets-content">
                        <div class="item">
                            <div class="magnet-name"><a href="${VALID_MAGNET_1}"><span class="name">JavDB Row</span></a></div>
                            <div class="buttons"><button class="copy-to-clipboard" data-clipboard-text="${VALID_MAGNET_1}">复制</button></div>
                        </div>
                    </div>
                </div>
            </div>
        `;
        const javbusHtml = `
            <div class="container">
                <div class="movie">
                    <table id="magnet-table">
                        <tbody>
                            <tr><td>磁力名称</td><td>大小</td><td>日期</td></tr>
                            <tr><td><a href="${VALID_MAGNET_1}">BUS-1</a></td><td>1GB</td><td>2026-12-01</td></tr>
                        </tbody>
                    </table>
                </div>
            </div>
        `;
        const settings = createSettings({ enableWhatsLinkCheck: true, enable115Offline: false, enable123Offline: false });
        const events = createEventBus();
        const whatslink = createWhatsLinkServiceMock();

        // 1) JavDB with external-bridge.offline disabled
        document.body.innerHTML = javdbHtml;
        const dbDisabled = buildFeatureRuntime({
            route: "detail",
            site: "javdb",
            hostAdapter: new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc-1")),
            settings,
            events,
            whatslink,
            disabled: ["external-bridge.offline"],
        });
        await dbDisabled.runtime.start();
        const dbHandle = await dbDisabled.runtime.activate("external-bridge");
        expect(document.querySelectorAll("#magnets-content .jhs-whatslink-btn")).toHaveLength(1);
        dbHandle.dispose();
        document.head.innerHTML = "";

        // 2) JavDB with legacy UnifiedOfflinePlugin disabled
        document.body.innerHTML = javdbHtml;
        const dbLegacy = buildFeatureRuntime({
            route: "detail",
            site: "javdb",
            hostAdapter: new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc-1")),
            settings,
            events,
            whatslink,
            disabled: ["UnifiedOfflinePlugin"],
        });
        await dbLegacy.runtime.start();
        const dbLegacyHandle = await dbLegacy.runtime.activate("external-bridge");
        expect(document.querySelectorAll("#magnets-content .jhs-whatslink-btn")).toHaveLength(1);
        dbLegacyHandle.dispose();
        document.head.innerHTML = "";

        // 3) JavBus with external-bridge.offline disabled
        document.body.innerHTML = javbusHtml;
        const busDisabled = buildFeatureRuntime({
            route: "detail",
            site: "javbus",
            hostAdapter: new JavBusHostAdapter(document, new URL("https://www.javbus.com/ABC-1")),
            settings,
            events,
            whatslink,
            disabled: ["external-bridge.offline"],
        });
        await busDisabled.runtime.start();
        const busHandle = await busDisabled.runtime.activate("external-bridge");
        expect(document.querySelectorAll("#magnet-table .jhs-whatslink-btn")).toHaveLength(1);
        busHandle.dispose();
        document.head.innerHTML = "";

        // 4) JavDB when UnifiedOfflineController initialization throws
        document.body.innerHTML = javdbHtml;
        const throwingStyleAdapter = new BrowserStyleAdapter(document);
        const origRegister = throwingStyleAdapter.register.bind(throwingStyleAdapter);
        vi.spyOn(throwingStyleAdapter, "register").mockImplementation((id, css) => {
            if (id === "jhs-external-bridge-offline-feature") {
                throw new Error("offline init boom");
            }
            return origRegister(id, css);
        });
        const dbOfflineThrows = buildFeatureRuntime({
            route: "detail",
            site: "javdb",
            hostAdapter: new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc-1")),
            settings,
            events,
            whatslink,
            styleAdapter: throwingStyleAdapter,
        });
        await dbOfflineThrows.runtime.start();
        const dbThrowHandle = await dbOfflineThrows.runtime.activate("external-bridge");
        expect(document.querySelectorAll("#magnets-content .jhs-whatslink-btn")).toHaveLength(1);
        dbThrowHandle.dispose();
    });

    it("sanitizes preview.open rejections in WhatsLinkNativeController diagnostics without leaking magnet URLs, dn, tr, passkey, or filenames", async () => {
        document.body.innerHTML = `
            <div class="video-detail">
                <div data-controller="magnet-sort">
                    <div id="magnets-content">
                        <div class="item">
                            <div class="magnet-name"><a href="${VALID_MAGNET_1}"><span class="name">Secret Row</span></a></div>
                            <div class="buttons"><button class="copy-to-clipboard" data-clipboard-text="${VALID_MAGNET_1}">复制</button></div>
                        </div>
                    </div>
                </div>
            </div>
        `;
        const hostAdapter = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc-1"));
        const settings = createSettings({ enableWhatsLinkCheck: true });
        const events = createEventBus();
        const diagnostics = new DiagnosticsService();
        const notifications = { error: vi.fn(), info: vi.fn(), ok: vi.fn() };
        const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        const secretSuffix = "magnet:?xt=urn:btih:dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c&dn=SECRET_NAME_ALPHA&tr=https%3A%2F%2Ftracker.secret.example%2Fannounce%3Fpasskey%3Dtopsecret123 file=secret_movie.mp4";
        const rejects = [
            { code: "UI_BOOM", status: 502, detail: `failed opening ${secretSuffix}` },
            `failed string ${secretSuffix}`,
            new Error(`failed error ${secretSuffix}`),
        ];
        const whatslinkPreview = {
            open: vi.fn()
                .mockRejectedValueOnce(rejects[0])
                .mockRejectedValueOnce(rejects[1])
                .mockRejectedValueOnce(rejects[2]),
            cancel: vi.fn(),
            dispose: vi.fn(),
        };
        const scope = new LifecycleScope("whatslink-native-sanitize");
        activeScopes.push(scope);

        const controller = new WhatsLinkNativeController({
            document,
            window,
            route: "detail",
            site: "javdb",
            hostAdapter,
            settings,
            events,
            jquery: jqueryFactory,
            whatslinkPreview,
            notifications,
            diagnostics,
            scope,
        });
        expect(controller.start()).toBe(true);

        const btn = /** @type {HTMLButtonElement} */ (document.querySelector(".jhs-whatslink-btn"));
        for (let i = 0; i < rejects.length; i++) {
            btn.click();
            await vi.waitFor(() => expect(diagnostics.errors).toHaveLength(i + 1));
        }

        const serialized = JSON.stringify(diagnostics.errors);
        expect(serialized).not.toContain("magnet:");
        expect(serialized).not.toContain("dn=");
        expect(serialized).not.toContain("tr=");
        expect(serialized).not.toContain("passkey");
        expect(serialized).not.toContain("secret_movie.mp4");
        expect(serialized).not.toContain("SECRET_NAME_ALPHA");
        expect(diagnostics.errors[0]).toMatchObject({ source: "whatslink-native", featureId: "external-bridge", code: "SERVER_ERROR", status: 502 });
        expect(diagnostics.errors[1]).toMatchObject({ source: "whatslink-native", featureId: "external-bridge", code: "NETWORK_ERROR" });
        expect(diagnostics.errors[2]).toMatchObject({ source: "whatslink-native", featureId: "external-bridge", code: "NETWORK_ERROR" });
        for (const entry of diagnostics.errors) {
            expect(entry.error).toBeUndefined();
        }
        expect(notifications.error).toHaveBeenCalledTimes(3);
        expect(consoleErrorSpy).not.toHaveBeenCalled();
    });
});
