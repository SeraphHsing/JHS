// @vitest-environment jsdom
import jquery from "jquery";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandRegistry } from "../src/app/command-registry.js";
import { DependencyContainer } from "../src/app/dependency-container.js";
import { FeatureRuntime } from "../src/app/feature-runtime.js";
import { PORT, SERVICE } from "../src/contracts/tokens.js";
import { HistoryDialogController } from "../src/features/library/history-dialog-controller.js";
import libraryManifest from "../src/features/library/manifest.js";
import { DiagnosticsService } from "../src/services/diagnostics-service.js";

const $ = jquery;
afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
});

function createSettingsTarget(initial = { enable115Offline: false }) {
    let value = { ...initial };
    const target = new EventTarget();
    const removeSpy = vi.spyOn(target, "removeEventListener");
    return Object.assign(target, {
        snapshot: () => value,
        set(next) {
            value = { ...value, ...next };
            target.dispatchEvent(new CustomEvent("settings.changed", {
                detail: { names: Object.keys(next), snapshot: value },
            }));
        },
        removeSpy,
    });
}

function createDialogFixture({
    offlineHistory = [],
    enable115Offline = false,
    commandAvailable = true,
    openManualOffline,
    offlineTasks = { refresh: vi.fn() },
    withEvents = true,
} = {}) {
    let historyItems = [...offlineHistory];
    let dialogOptions = null;
    const settings = createSettingsTarget({ enable115Offline });
    const eventListeners = new Map();
    const events = withEvents ? {
        on: vi.fn((name, listener) => {
            if (!eventListeners.has(name)) eventListeners.set(name, new Set());
            eventListeners.get(name).add(listener);
            return () => eventListeners.get(name)?.delete(listener);
        }),
        emit(name, payload) {
            for (const listener of eventListeners.get(name) ?? []) listener(payload);
        },
    } : undefined;
    const offlineRepoSpy = vi.fn(async () => historyItems);
    const repository = {
        list: vi.fn(async () => []),
        offline: offlineRepoSpy,
        activity: vi.fn(async () => ({ entries: [] })),
        removeOffline: vi.fn(async () => {}),
    };
    const notifications = { ok: vi.fn(), info: vi.fn(), error: vi.fn() };
    const logger = { error: vi.fn(), warn: vi.fn() };
    const domUi = {
        jquery: $,
        confirm: vi.fn((_e, _m, ok) => ok?.()),
        loading: vi.fn(() => ({ close: vi.fn() })),
        enhanceSelect: vi.fn(),
        refreshSelect: vi.fn(),
        setSelectValue: vi.fn(),
    };
    const dialog = {
        open: vi.fn((opts) => {
            dialogOptions = opts;
            return 101;
        }),
        close: vi.fn(),
    };
    const originalTabulator = window.Tabulator;
    window.Tabulator = class FakeTabulator {
        on() {}
        getRows() { return []; }
        destroy() {}
        getColumn() { return null; }
        clearSort() {}
        setSort() {}
        deselectRow() {}
        setPage() { return Promise.resolve(); }
        getPage() { return 1; }
    };
    const controller = new HistoryDialogController({
        document,
        window,
        jquery: $,
        domUi,
        dialog,
        notifications,
        logger,
        clipboard: { copyText: vi.fn() },
        movie: { matchesProviderUrl: () => false, externalSiteOrigin: () => "" },
        settings,
        state: { clearFinishedOfflineHistory: vi.fn(async () => {}) },
        events,
        repository,
        site: "javdb",
        offlineTasks,
        isAvailable: (cmd) => (cmd === "offline.manual115" ? commandAvailable : false),
        ...(openManualOffline !== undefined ? { openManualOffline } : {}),
    });

    async function openToOffline() {
        controller.openHistory();
        const root = $("<div></div>").html(dialogOptions.content).appendTo(document.body);
        await dialogOptions.success(root[0]);
        root.find('[data-history-view="offline"]').trigger("click");
        await vi.waitFor(() => {
            expect(offlineRepoSpy).toHaveBeenCalled();
            expect(root.find("#table-container").children().length).toBeGreaterThan(0);
        });
        return root;
    }

    return {
        controller,
        settings,
        events,
        eventListeners,
        notifications,
        logger,
        offlineRepoSpy,
        setHistory(next) { historyItems = [...next]; },
        getDialogOptions: () => dialogOptions,
        openToOffline,
        restore() { window.Tabulator = originalTabulator; },
    };
}

describe("History offline panel manual 115 entry", () => {
    it("renders toolbar with manual offline button in empty state when enabled and command available", async () => {
        const fixture = createDialogFixture({
            offlineHistory: [],
            enable115Offline: true,
            commandAvailable: true,
            openManualOffline: vi.fn(async () => null),
        });
        const root = await fixture.openToOffline();
        const toolbar = root.find("#table-container .jhs-toolbar");
        expect(toolbar).toHaveLength(1);
        const btn = toolbar.find(".jhs-manual-offline-btn")[0];
        expect(btn).not.toBeUndefined();
        expect(btn.hidden).toBe(false);
        expect(btn.textContent).toBe("115 手动离线");
        expect(btn.getAttribute("style")).toBeNull();
        expect(btn.children.length).toBe(0);
        expect(root.find("#table-container .jhs-state--empty").text()).toContain("暂无离线任务");

        fixture.controller.dispose();
        fixture.restore();
    });

    it("omits empty-state manual offline button when disabled or command unavailable, and toggles live on settings.changed", async () => {
        const fixture = createDialogFixture({
            offlineHistory: [],
            enable115Offline: false,
            commandAvailable: true,
            openManualOffline: vi.fn(async () => null),
            withEvents: false,
        });
        const root = await fixture.openToOffline();
        expect(root.find("#table-container .jhs-manual-offline-btn:visible")).toHaveLength(0);
        expect(root.find("#table-container .jhs-state--empty").text()).toContain("暂无离线任务");

        fixture.settings.set({ enable115Offline: true });
        const toolbar = root.find("#table-container .jhs-toolbar");
        expect(toolbar).toHaveLength(1);
        expect(toolbar[0].hidden).toBe(false);
        expect(toolbar.find(".jhs-manual-offline-btn")[0].hidden).toBe(false);

        fixture.settings.set({ enable115Offline: false });
        expect(toolbar[0].hidden).toBe(true);
        expect(toolbar.find(".jhs-manual-offline-btn")[0].hidden).toBe(true);

        fixture.getDialogOptions().end();
        expect(fixture.settings.removeSpy.mock.calls.some(([type]) => type === "settings.changed")).toBe(true);
        fixture.controller.dispose();
        fixture.restore();

        const noCmd = createDialogFixture({
            offlineHistory: [],
            enable115Offline: true,
            commandAvailable: false,
            openManualOffline: vi.fn(async () => null),
        });
        const noCmdRoot = await noCmd.openToOffline();
        expect(noCmdRoot.find("#table-container .jhs-toolbar")).toHaveLength(0);
        expect(noCmdRoot.find("#table-container .jhs-manual-offline-btn")).toHaveLength(0);
        expect(noCmdRoot.find("#table-container .jhs-state--empty").text()).toContain("暂无离线任务");
        noCmd.settings.set({ enable115Offline: false });
        noCmd.settings.set({ enable115Offline: true });
        expect(noCmdRoot.find("#table-container .jhs-toolbar")).toHaveLength(0);
        noCmd.controller.dispose();
        noCmd.restore();
    });

    it("toggles empty-state visibility live on events settings-changed", async () => {
        const fixture = createDialogFixture({
            offlineHistory: [],
            enable115Offline: false,
            commandAvailable: true,
            openManualOffline: vi.fn(async () => null),
        });
        const root = await fixture.openToOffline();
        expect(root.find("#table-container .jhs-toolbar")).toHaveLength(0);

        fixture.settings.snapshot = () => ({ enable115Offline: true });
        fixture.events.emit("settings-changed", { changedNames: ["enable115Offline"] });
        const toolbar = root.find("#table-container .jhs-toolbar");
        expect(toolbar).toHaveLength(1);
        expect(toolbar[0].hidden).toBe(false);
        expect(toolbar.find(".jhs-manual-offline-btn")[0].hidden).toBe(false);

        fixture.settings.snapshot = () => ({ enable115Offline: false });
        fixture.events.emit("settings-changed", { changedNames: ["enable115Offline"] });
        expect(toolbar[0].hidden).toBe(true);
        expect(toolbar.find(".jhs-manual-offline-btn")[0].hidden).toBe(true);

        fixture.controller.dispose();
        fixture.restore();
    });

    it("mounts manual offline button inside existing non-empty toolbar and keeps existing controls", async () => {
        const fixture = createDialogFixture({
            offlineHistory: [{
                id: "off-1",
                providerId: "115",
                carNum: "ABC-123",
                resource: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
                status: "submitted",
                createdAt: 1730000000000,
            }],
            enable115Offline: true,
            commandAvailable: true,
            openManualOffline: vi.fn(async () => null),
        });
        const root = await fixture.openToOffline();
        const toolbar = root.find("#table-container > .jhs-toolbar");
        expect(toolbar).toHaveLength(1);
        expect(toolbar.find(".jhs-manual-offline-btn")[0].hidden).toBe(false);
        expect(toolbar.find(".jhs-verify-offline")).toHaveLength(1);
        expect(toolbar.find(".jhs-clear-finished-offline")).toHaveLength(1);

        fixture.settings.set({ enable115Offline: false });
        expect(toolbar.find(".jhs-manual-offline-btn")[0].hidden).toBe(true);
        expect(toolbar[0].hidden).toBe(false);

        fixture.settings.set({ enable115Offline: true });
        expect(toolbar.find(".jhs-manual-offline-btn")[0].hidden).toBe(false);

        fixture.controller.dispose();
        fixture.restore();
    });

    it("refreshes offline history when command resolves with succeeded > 0, prevents re-entry, and catches rejections", async () => {
        let resolveCmd;
        const openManualOffline = vi.fn()
            .mockImplementationOnce(() => new Promise((resolve) => { resolveCmd = resolve; }))
            .mockRejectedValueOnce(new Error("dialog failed"));
        const fixture = createDialogFixture({
            offlineHistory: [],
            enable115Offline: true,
            commandAvailable: true,
            openManualOffline,
        });
        const root = await fixture.openToOffline();
        const initialCalls = fixture.offlineRepoSpy.mock.calls.length;
        const btn = root.find(".jhs-manual-offline-btn")[0];

        btn.click();
        btn.click();
        expect(openManualOffline).toHaveBeenCalledOnce();
        expect(openManualOffline).toHaveBeenCalledWith(expect.objectContaining({
            trigger: btn,
            scope: fixture.controller.dialogScope,
        }));
        expect(btn.getAttribute("aria-busy")).toBe("true");

        fixture.setHistory([{
            id: "off-2",
            providerId: "115",
            carNum: "DEF-456",
            resource: "magnet:?xt=urn:btih:abcdef0123456789abcdef0123456789abcdef01",
            status: "submitted",
            createdAt: 1730000001000,
        }]);
        resolveCmd({ succeeded: 1 });
        await vi.waitFor(() => expect(fixture.offlineRepoSpy.mock.calls.length).toBeGreaterThan(initialCalls));
        await vi.waitFor(() => expect(root.text()).toContain("DEF-456"));

        const refreshedBtn = root.find(".jhs-manual-offline-btn")[0];
        refreshedBtn.click();
        await vi.waitFor(() => expect(fixture.notifications.error).toHaveBeenCalledWith("115 手动离线打开失败"));
        expect(fixture.logger.error).toHaveBeenCalled();
        expect(refreshedBtn.getAttribute("aria-busy")).toBeNull();

        fixture.controller.dispose();
        fixture.restore();
    });

    it("does not refresh when command returns succeeded=0 or panel already closed", async () => {
        let resolveLate;
        const openManualOffline = vi.fn()
            .mockResolvedValueOnce({ succeeded: 0 })
            .mockResolvedValueOnce(null)
            .mockImplementationOnce(() => new Promise((resolve) => { resolveLate = resolve; }));
        const fixture = createDialogFixture({
            offlineHistory: [],
            enable115Offline: true,
            commandAvailable: true,
            openManualOffline,
        });
        const root = await fixture.openToOffline();
        const baseCalls = fixture.offlineRepoSpy.mock.calls.length;
        const btn = root.find(".jhs-manual-offline-btn")[0];

        btn.click();
        await vi.waitFor(() => expect(btn.getAttribute("aria-busy")).toBeNull());
        btn.click();
        await vi.waitFor(() => expect(btn.getAttribute("aria-busy")).toBeNull());
        expect(fixture.offlineRepoSpy).toHaveBeenCalledTimes(baseCalls);

        btn.click();
        fixture.getDialogOptions().end();
        resolveLate({ succeeded: 2 });
        await Promise.resolve();
        await Promise.resolve();
        expect(fixture.offlineRepoSpy).toHaveBeenCalledTimes(baseCalls);

        fixture.controller.dispose();
        fixture.restore();
    });

    it("recovers from synchronous throw and ignores stale resolve after switching tabs", async () => {
        let resolveStale;
        const openManualOffline = vi.fn()
            .mockImplementationOnce(() => {
                throw new Error("sync history boom");
            })
            .mockImplementationOnce(() => new Promise((resolve) => { resolveStale = resolve; }));
        const fixture = createDialogFixture({
            offlineHistory: [],
            enable115Offline: true,
            commandAvailable: true,
            openManualOffline,
        });
        const root = await fixture.openToOffline();
        const baseCalls = fixture.offlineRepoSpy.mock.calls.length;
        const btn = root.find(".jhs-manual-offline-btn")[0];

        expect(() => btn.click()).not.toThrow();
        await vi.waitFor(() => expect(fixture.notifications.error).toHaveBeenCalledWith("115 手动离线打开失败"));
        expect(fixture.logger.error).toHaveBeenCalled();
        expect(btn.disabled).toBe(false);
        expect(btn.getAttribute("aria-busy")).toBeNull();

        btn.click();
        root.find('[data-history-view="activity"]').trigger("click");
        await Promise.resolve();
        resolveStale({ succeeded: 1 });
        await Promise.resolve();
        await Promise.resolve();
        expect(fixture.offlineRepoSpy).toHaveBeenCalledTimes(baseCalls);

        fixture.controller.dispose();
        fixture.restore();
    });

    it("wires offline.manual115 through library manifest command seam", async () => {
        const commands = new CommandRegistry();
        const manualHandler = vi.fn(async () => ({ succeeded: 0 }));
        commands.registerOwner("offline.manual115", "test-manual");
        commands.registerHandler("offline.manual115", manualHandler, "test-manual");
        const settings = createSettingsTarget({ enable115Offline: true });
        let dialogOpts = null;
        const runtime = new FeatureRuntime({
            container: new DependencyContainer()
                .register(PORT.host, {})
                .register(PORT.style, { register: () => () => {} })
                .register(SERVICE.http, {})
                .register(SERVICE.notifications, { ok: vi.fn(), info: vi.fn(), error: vi.fn() })
                .register(SERVICE.storage, { get: vi.fn(async () => []) })
                .register(SERVICE.state, { getActivityLog: vi.fn(), getOfflineHistory: vi.fn(async () => []) })
                .register(SERVICE.settings, settings)
                .register(SERVICE.movie, { matchesProviderUrl: () => false, externalSiteOrigin: () => "" })
                .register(SERVICE.actressInfo, {})
                .register(SERVICE.keywordRules, {})
                .register(SERVICE.domUi, {
                    jquery: $,
                    confirm: vi.fn(),
                    loading: () => ({ close: vi.fn() }),
                    enhanceSelect: vi.fn(),
                    refreshSelect: vi.fn(),
                    setSelectValue: vi.fn(),
                })
                .register(SERVICE.events, { emit: vi.fn(), on: vi.fn(() => () => {}) })
                .register(SERVICE.profile, new EventTarget())
                .register(SERVICE.dialog, { open: (opts) => { dialogOpts = opts; return 51; }, close: vi.fn() })
                .register(SERVICE.offline, { tasks: { refresh: vi.fn() } })
                .register(SERVICE.clipboard, { copyText: vi.fn() })
                .register(SERVICE.clog, { error: vi.fn(), warn: vi.fn() }),
            commands,
            diagnostics: new DiagnosticsService(),
            disabled: ["BlacklistPlugin", "WantAndWatchedVideosPlugin", "FavoriteActressesPlugin", "FilterTitleKeywordPlugin"],
            site: "javdb",
            route: "list",
        });
        const originalTabulator = window.Tabulator;
        window.Tabulator = class FakeTabulator {
            on() {}
            getRows() { return []; }
            destroy() {}
            getColumn() { return null; }
            clearSort() {}
            setSort() {}
            deselectRow() {}
            setPage() { return Promise.resolve(); }
            getPage() { return 1; }
        };
        try {
            runtime.register(libraryManifest);
            const feature = await runtime.activate("library");
            await commands.execute("library.history.open");
            const root = $("<div></div>").html(dialogOpts.content).appendTo(document.body);
            await dialogOpts.success(root[0]);
            root.find('[data-history-view="offline"]').trigger("click");
            await vi.waitFor(() => expect(root.find(".jhs-manual-offline-btn")).toHaveLength(1));
            root.find(".jhs-manual-offline-btn")[0].click();
            await vi.waitFor(() => expect(manualHandler).toHaveBeenCalledOnce());
            feature.dispose();
        } finally {
            window.Tabulator = originalTabulator;
        }
    });
});
