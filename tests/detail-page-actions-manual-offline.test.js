// @vitest-environment jsdom
import jquery from "jquery";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandRegistry } from "../src/app/command-registry.js";
import { DependencyContainer } from "../src/app/dependency-container.js";
import { FeatureRuntime } from "../src/app/feature-runtime.js";
import { PORT, SERVICE } from "../src/contracts/tokens.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { DetailPageActionsController } from "../src/features/detail/detail-page-actions-controller.js";
import detailManifest from "../src/features/detail/manifest.js";
import { DiagnosticsService } from "../src/services/diagnostics-service.js";

const $ = jquery;
afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
});

function createSettingsTarget(initial = { enable115Offline: false }) {
    let value = { ...initial };
    const target = new EventTarget();
    const addSpy = vi.spyOn(target, "addEventListener");
    const removeSpy = vi.spyOn(target, "removeEventListener");
    return Object.assign(target, {
        snapshot: () => value,
        set(next) {
            value = { ...value, ...next };
            target.dispatchEvent(new CustomEvent("settings.changed", {
                detail: { names: Object.keys(next), snapshot: value },
            }));
        },
        addSpy,
        removeSpy,
    });
}

function createFixture({
    carNum = "ABC123",
    title = "Sample Title",
    actress = "Alice",
    actors = "Alice, Bob",
    enable115Offline = false,
    commandAvailable = true,
    openManualOffline,
    canOpenManualOffline,
} = {}) {
    document.body.innerHTML = '<div id="detail"></div><div id="preview-video"></div>';
    const scope = new LifecycleScope("test:detail-manual-offline");
    const settings = createSettingsTarget({ enableMagnetsFilter: "no", enable115Offline });
    const eventListeners = new Map();
    const events = {
        on: vi.fn((name, listener) => {
            if (!eventListeners.has(name)) eventListeners.set(name, new Set());
            eventListeners.get(name).add(listener);
            return () => eventListeners.get(name)?.delete(listener);
        }),
        emit(name, payload) {
            for (const listener of eventListeners.get(name) ?? []) listener(payload);
        },
    };
    const stateActions = {
        stateController: {},
        bind: vi.fn(() => ({})),
        showStatus: vi.fn(),
        getStateRecord: vi.fn(() => (carNum ? { carNum, actress, actors } : { actress, actors })),
        getStateBinding: vi.fn(() => ({})),
        favoriteOne: vi.fn(),
        hasDownOne: vi.fn(),
        hasWatchOne: vi.fn(),
        filterOne: vi.fn(),
    };
    const ui = {
        jquery: $,
        confirm: vi.fn(),
        closePage: vi.fn(),
        loading: vi.fn(() => ({ close: vi.fn() })),
        getResponsiveArea: vi.fn((area) => area),
        setupEscClose: vi.fn(),
        download: vi.fn(),
    };
    const notifications = { error: vi.fn(), info: vi.fn() };
    const diagnostics = { recordError: vi.fn() };
    const dialog = { open: vi.fn(() => 7), close: vi.fn() };
    const controller = new DetailPageActionsController({
        hostAdapter: {
            document,
            site: "javdb",
            location: { href: "https://javdb.example/v/test" },
            readMovieInfo: () => ({
                carNum,
                title,
                url: "https://javdb.example/v/test",
                actress,
                actors,
                publishTime: "2026-01-01",
            }),
            mountDetailActions: (row) => {
                document.querySelector("#detail").append(row);
                return true;
            },
        },
        route: "detail",
        scope,
        settings,
        dialog,
        subtitle: { search: vi.fn(async () => []), download: vi.fn() },
        ui,
        notifications,
        events,
        diagnostics,
        ...(openManualOffline !== undefined ? { openManualOffline } : {}),
        canOpenManualOffline: canOpenManualOffline ?? (() => commandAvailable),
    });
    controller.getFeatureStateActionsAdapter().attach(stateActions);
    return { controller, scope, settings, events, notifications, diagnostics, eventListeners };
}

describe("Detail page manual 115 offline entry", () => {
    it("shows the button only when enable115Offline is true and command is available", () => {
        const disabled = createFixture({
            enable115Offline: false,
            commandAvailable: true,
            openManualOffline: vi.fn(async () => null),
        });
        disabled.controller.start();
        const btnDisabled = document.querySelector("#manual115OfflineBtn");
        expect(btnDisabled).not.toBeNull();
        expect(btnDisabled.hidden).toBe(true);
        disabled.scope.dispose();

        const noCmd = createFixture({
            enable115Offline: true,
            commandAvailable: false,
            openManualOffline: vi.fn(async () => null),
        });
        noCmd.controller.start();
        expect(document.querySelector("#manual115OfflineBtn").hidden).toBe(true);
        noCmd.scope.dispose();

        const noCallback = createFixture({
            enable115Offline: true,
            canOpenManualOffline: () => true,
        });
        noCallback.controller.start();
        expect(document.querySelector("#manual115OfflineBtn").hidden).toBe(true);
        noCallback.scope.dispose();

        const enabled = createFixture({
            enable115Offline: true,
            commandAvailable: true,
            openManualOffline: vi.fn(async () => null),
        });
        enabled.controller.start();
        const btn = document.querySelector("#manual115OfflineBtn");
        expect(btn.hidden).toBe(false);
        expect(btn.textContent).toBe("115 手动离线");
        expect(btn.getAttribute("type")).toBe("button");
        expect(btn.getAttribute("style")).toBeNull();
        expect(btn.children.length).toBe(0);
        expect(btn.classList.contains("jhs-btn")).toBe(true);
        expect(btn.classList.contains("jhs-btn--secondary")).toBe(true);
        enabled.scope.dispose();
    });

    it("updates visibility live on settings.changed and cleans up listeners on dispose", () => {
        const fixture = createFixture({
            enable115Offline: false,
            commandAvailable: true,
            openManualOffline: vi.fn(async () => null),
        });
        fixture.controller.start();
        const btn = document.querySelector("#manual115OfflineBtn");
        expect(btn.hidden).toBe(true);

        fixture.settings.set({ enable115Offline: true });
        expect(btn.hidden).toBe(false);

        fixture.settings.set({ enable115Offline: false });
        expect(btn.hidden).toBe(true);

        fixture.scope.dispose();
        expect(document.querySelector("#manual115OfflineBtn")).toBeNull();
        expect(fixture.settings.removeSpy.mock.calls.some(([type]) => type === "settings.changed")).toBe(true);
        expect(fixture.eventListeners.get("settings-changed")?.size ?? 0).toBe(0);

        fixture.settings.set({ enable115Offline: true });
        fixture.events.emit("settings-changed", { changedNames: ["enable115Offline"] });
        expect(btn.hidden).toBe(true);
        expect(document.querySelector("#manual115OfflineBtn")).toBeNull();
    });

    it("updates visibility live on events settings-changed payload", () => {
        const fixture = createFixture({
            enable115Offline: false,
            commandAvailable: true,
            openManualOffline: vi.fn(async () => null),
        });
        fixture.controller.start();
        const btn = document.querySelector("#manual115OfflineBtn");
        expect(btn.hidden).toBe(true);

        fixture.settings.set({ enable115Offline: false });
        // Simulate legacy refresh path where snapshot updated and only event bus fires.
        fixture.settings.snapshot = () => ({ enableMagnetsFilter: "no", enable115Offline: true });
        fixture.events.emit("settings-changed", { changedNames: ["enable115Offline"] });
        expect(btn.hidden).toBe(false);
        fixture.scope.dispose();
    });

    it("dispatches movieContext, trigger and scope on click and guards against re-entry", async () => {
        let resolveCmd;
        const openManualOffline = vi.fn(() => new Promise((resolve) => { resolveCmd = resolve; }));
        const fixture = createFixture({
            enable115Offline: true,
            commandAvailable: true,
            openManualOffline,
        });
        fixture.controller.start();
        const btn = document.querySelector("#manual115OfflineBtn");

        btn.click();
        btn.click();

        expect(openManualOffline).toHaveBeenCalledOnce();
        expect(btn.getAttribute("aria-busy")).toBe("true");
        expect(openManualOffline).toHaveBeenCalledWith(expect.objectContaining({
            trigger: btn,
            scope: fixture.scope,
            movieContext: expect.objectContaining({
                carNum: "ABC-123",
                title: "Sample Title",
                actress: "Alice",
                actors: "Alice, Bob",
                detailUrl: "https://javdb.example/v/test",
                surface: "native-detail",
            }),
        }));

        resolveCmd({ succeeded: 1 });
        await vi.waitFor(() => expect(btn.getAttribute("aria-busy")).toBeNull());
        fixture.scope.dispose();
    });

    it("keeps manual offline enabled without carNum and catches command rejections", async () => {
        const openManualOffline = vi.fn().mockRejectedValueOnce(new Error("boom"));
        const fixture = createFixture({
            carNum: null,
            enable115Offline: true,
            commandAvailable: true,
            openManualOffline,
        });
        fixture.controller.start();
        const btn = document.querySelector("#manual115OfflineBtn");
        expect(btn.disabled).toBe(false);

        btn.click();
        await vi.waitFor(() => expect(fixture.notifications.error).toHaveBeenCalledWith("115 手动离线打开失败"));
        expect(openManualOffline).toHaveBeenCalledWith(expect.objectContaining({
            movieContext: null,
            trigger: btn,
            scope: fixture.scope,
        }));
        expect(fixture.diagnostics.recordError).toHaveBeenCalledWith(expect.objectContaining({
            source: "detail-page-actions",
        }));
        expect(btn.getAttribute("aria-busy")).toBeNull();
        fixture.scope.dispose();
    });

    it("recovers button state when openManualOffline throws synchronously", () => {
        const openManualOffline = vi.fn(() => {
            throw new Error("sync boom");
        });
        const fixture = createFixture({
            enable115Offline: true,
            commandAvailable: true,
            openManualOffline,
        });
        fixture.controller.start();
        const btn = document.querySelector("#manual115OfflineBtn");

        expect(() => btn.click()).not.toThrow();
        expect(fixture.notifications.error).toHaveBeenCalledWith("115 手动离线打开失败");
        expect(fixture.diagnostics.recordError).toHaveBeenCalledWith(expect.objectContaining({
            source: "detail-page-actions",
        }));
        expect(btn.disabled).toBe(false);
        expect(btn.getAttribute("aria-busy")).toBeNull();
        fixture.scope.dispose();
    });

    it("wires offline.manual115 through detail manifest command seam only", async () => {
        document.body.innerHTML = '<div id="detail"></div>';
        const commands = new CommandRegistry();
        const manualHandler = vi.fn(async () => ({ succeeded: 0 }));
        commands.registerOwner("offline.manual115", "test-manual");
        commands.registerHandler("offline.manual115", manualHandler, "test-manual");
        const settings = createSettingsTarget({ enableMagnetsFilter: "no", enable115Offline: true });
        const runtime = new FeatureRuntime({
            container: new DependencyContainer()
                .register(PORT.host, {
                    document,
                    site: "javdb",
                    location: { href: "https://javdb.example/v/abc" },
                    readMovieInfo: () => ({ carNum: "XYZ-001", title: "Demo", actress: "Ema", actors: "Ema" }),
                    readMovieRef: () => ({ carNum: "XYZ-001" }),
                    locateDetailRoot: () => null,
                    locateDetailSlots: () => ({}),
                    mountDetailActions: (row) => {
                        document.querySelector("#detail").append(row);
                        return true;
                    },
                })
                .register(PORT.style, { register: () => () => {} })
                .register(SERVICE.movie, {})
                .register(SERVICE.detailContent, {})
                .register(SERVICE.keywordRules, {})
                .register(SERVICE.magnet, {})
                .register(SERVICE.screenshot, {})
                .register(SERVICE.state, {})
                .register(SERVICE.events, { on: () => () => {}, emit: () => {} })
                .register(SERVICE.domUi, {
                    jquery: $,
                    confirm: vi.fn(),
                    closePage: vi.fn(),
                    loading: () => ({ close: vi.fn() }),
                    getResponsiveArea: (a) => a,
                    setupEscClose: vi.fn(),
                    download: vi.fn(),
                })
                .register(SERVICE.settings, settings)
                .register(SERVICE.notifications, { error: vi.fn(), info: vi.fn() })
                .register(SERVICE.storage, {})
                .register(SERVICE.clipboard, {})
                .register(SERVICE.dialog, { open: vi.fn(), close: vi.fn() })
                .register(SERVICE.subtitle, { search: {} })
                .register(SERVICE.clog, { error: vi.fn(), warn: vi.fn() })
                .register(SERVICE.whatslink, { preview: vi.fn() }),
            commands,
            diagnostics: new DiagnosticsService(),
            disabled: [
                "detail.javdb-native",
                "detail.workspace",
                "detail.shortcuts",
                "detail.javdb-preview",
                "detail.javbus-preview",
                "detail.reviews",
                "detail.related",
                "detail.native-magnets",
                "detail.screenshot",
            ],
            site: "javdb",
            route: "detail",
        });
        runtime.register(detailManifest);
        const feature = await runtime.activate("detail");
        const btn = document.querySelector("#manual115OfflineBtn");
        expect(btn).not.toBeNull();
        expect(btn.hidden).toBe(false);
        btn.click();
        await vi.waitFor(() => expect(manualHandler).toHaveBeenCalledOnce());
        expect(manualHandler).toHaveBeenCalledWith(expect.objectContaining({
            movieContext: expect.objectContaining({ carNum: "XYZ-001", title: "Demo" }),
            trigger: btn,
        }));
        feature.dispose();
    });
});
