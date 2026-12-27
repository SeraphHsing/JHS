import { describe, expect, it, vi } from "vitest";
import { CommandRegistry } from "../src/app/command-registry.js";
import { DependencyContainer } from "../src/app/dependency-container.js";
import { FeatureRuntime } from "../src/app/feature-runtime.js";
import { defineFeature } from "../src/contracts/manifests.js";
import { PORT, SERVICE } from "../src/contracts/tokens.js";
import { DiagnosticsService } from "../src/services/diagnostics-service.js";
import fc2Workspace from "../src/features/detail/fc2-workspace-manifest.js";
import { FC2_WORKSPACE_STYLES } from "../src/ui/detail/fc2-workspace-styles.js";
import { MAGNET_RESULTS_STYLES } from "../src/ui/detail/magnet-results.js";
import { MAGNET_WORKSPACE_STYLES } from "../src/ui/detail/magnet-workspace.js";
import { WHATSLINK_PREVIEW_STYLES, WHATSLINK_PREVIEW_STYLE_ID } from "../src/ui/detail/whatslink-preview-dialog.js";

describe("FC2 workspace Feature ownership", () => {
    it("resolves the FC2 service through its owner command during concurrent eager startup", async () => {
        const diagnostics = new DiagnosticsService();
        const styleReleases = new Map();
        const style = {
            register: vi.fn((id) => {
                const release = vi.fn();
                styleReleases.set(id, release);
                return release;
            }),
        };
        const whatslink = { preview: vi.fn() };
        const offline = { receipts: { read: vi.fn() } };
        const movie = { id: "injected-movie-service" };
        const events = {};
        const logger = { warn: vi.fn(), error: vi.fn() };
        const container = new DependencyContainer()
            .register(PORT.style, style)
            .register(SERVICE.movie, movie)
            .register(SERVICE.magnet, {})
            .register(SERVICE.dialog, {})
            .register(SERVICE.account, {})
            .register(SERVICE.credential, new EventTarget())
            .register(SERVICE.translation, {})
            .register(SERVICE.privacy, new EventTarget())
            .register(SERVICE.settings, {})
            .register(SERVICE.storage, {})
            .register(SERVICE.screenshot, {})
            .register(SERVICE.detailContent, { review: {}, related: {} })
            .register(SERVICE.keywordRules, {})
            .register(SERVICE.state, {})
            .register(SERVICE.events, events)
            .register(SERVICE.domUi, {})
            .register(SERVICE.clipboard, {})
            .register(SERVICE.notifications, {})
            .register(SERVICE.clog, logger)
            .register(SERVICE.whatslink, whatslink)
            .register(SERVICE.offline, offline);
        const commands = new CommandRegistry();
        const runtime = new FeatureRuntime({ container, commands, diagnostics, site: "javdb", route: "list" });

        /** @type {any} */ let consumedService = null;
        const consumer = defineFeature({
            id: "fc2-consumer-test", kind: "feature", disableable: true, sites: ["javdb"], routes: ["list"], startup: "eager",
            requires: [], contributes: [], providesCommands: ["test.fc2.consumer"],
            activate: async (_deps, api) => {
                consumedService = await api.executeCommand("detail.fc2.workspace");
                return { activeContributions: [], commands: { "test.fc2.consumer": () => consumedService } };
            },
        });
        runtime.register(fc2Workspace);
        runtime.register(consumer);

        const prevDocument = globalThis.document;
        const fakeDocument = /** @type {Document} */ ({});
        vi.stubGlobal("document", fakeDocument);
        try {
            await runtime.start();

            expect(consumedService).toBe(runtime.runtimeLookup.getBean("Fc2Plugin"));
            expect(fc2Workspace.requires).toContain(SERVICE.whatslink);
            expect(fc2Workspace.optionalRequires).toContain(SERVICE.offline);
            expect(consumedService.getRuntimeService("movie")).toBe(movie);
            expect(consumedService.getRuntimeService("events")).toBe(events);
            expect(consumedService.getRuntimeService("logger")).toBe(logger);
            expect(consumedService.getRuntimeService("whatslink")).toBe(whatslink);
            expect(consumedService.getRuntimeService("offline")).toBe(offline);
            expect(consumedService.managedByFeature).toBe(true);
            expect(style.register).toHaveBeenCalledTimes(2);
            const fc2Call = style.register.mock.calls.find(([id]) => id === "jhs-fc2-workspace-feature");
            expect(fc2Call).toBeDefined();
            const [styleId, styleCss] = fc2Call;
            expect(styleId).toBe("jhs-fc2-workspace-feature");
            expect(styleCss).toContain(FC2_WORKSPACE_STYLES);
            expect(styleCss).toContain(MAGNET_RESULTS_STYLES);
            expect(styleCss).toContain(MAGNET_WORKSPACE_STYLES);
            const whatslinkCall = style.register.mock.calls.find(([id]) => id === WHATSLINK_PREVIEW_STYLE_ID);
            expect(whatslinkCall).toEqual([WHATSLINK_PREVIEW_STYLE_ID, WHATSLINK_PREVIEW_STYLES]);
            expect(runtime.getActiveFeatureIds()).toEqual(["fc2-workspace", "fc2-consumer-test"]);

            const refreshAccounts = vi.spyOn(consumedService, "refreshWantAccounts");
            container.resolveDeclared([SERVICE.credential])[SERVICE.credential].dispatchEvent(new CustomEvent("credentials.changed", { detail: { key: "jhs_webdav_password" } }));
            expect(refreshAccounts).not.toHaveBeenCalled();
            container.resolveDeclared([SERVICE.credential])[SERVICE.credential].dispatchEvent(new CustomEvent("credentials.changed", { detail: { key: "jhs_appAuthorization" } }));
            expect(refreshAccounts).toHaveBeenCalledOnce();

            const active = await runtime.activate("fc2-workspace");
            active.dispose();
            expect(styleReleases.get("jhs-fc2-workspace-feature")).toHaveBeenCalledOnce();
            expect(styleReleases.get(WHATSLINK_PREVIEW_STYLE_ID)).toHaveBeenCalledOnce();
        } finally {
            if (prevDocument === undefined) vi.unstubAllGlobals();
            else vi.stubGlobal("document", prevDocument);
        }
    });
});
