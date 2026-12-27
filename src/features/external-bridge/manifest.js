// @ts-check

import { defineFeature } from "../../contracts/manifests.js";
import { PORT, SERVICE } from "../../contracts/tokens.js";
import { classifyWhatsLinkError } from "../../core/whatslink-protocol.js";
import { ResourceSettingsService } from "../../services/resource-settings-service.js";
import { acquireWhatsLinkPreviewStyles } from "../../ui/detail/whatslink-preview-dialog.js";

export default defineFeature({
    id: "external-bridge", kind: "feature", disableable: true,
    sites: ["javdb", "javbus", "123pan", "javtrailers", "subtitlecat"], routes: [], startup: "eager",
    requires: [PORT.style, SERVICE.notifications, SERVICE.clog, SERVICE.storage, SERVICE.http, SERVICE.magnet, SERVICE.clipboard, SERVICE.domUi, SERVICE.dialog, SERVICE.offline, SERVICE.state, SERVICE.settings, SERVICE.events, SERVICE.whatslink],
    optionalRequires: [PORT.host, SERVICE.movie, SERVICE.translation],
    contributionAvailability: {
        "external-bridge.offline": { sites: ["javdb", "javbus"], routes: ["detail", "list", "owned-detail"] },
        "external-bridge.123pan": { sites: ["javdb", "javbus", "123pan"] },
        "external-bridge.javtrailers": { sites: ["javtrailers"] },
        "external-bridge.subtitle": { sites: ["subtitlecat"] },
        "detail.external-magnets": { sites: ["javdb", "javbus"] },
    },
    contributes: ["external-bridge.offline", "external-bridge.123pan", "external-bridge.javtrailers", "external-bridge.subtitle", "detail.external-magnets"],
    providesCommands: [],
    activate: async (/** @type {any} */ deps, /** @type {any} */ runtime) => {
        /** @type {string[]} */ const activeContributions = [];
        let releaseWhatsLinkStyle = () => {};
        let whatsLinkStyleAcquired = false;
        const ensureWhatsLinkStyle = () => {
            if (whatsLinkStyleAcquired) return;
            whatsLinkStyleAcquired = true;
            const release = acquireWhatsLinkPreviewStyles(deps[PORT.style], globalThis.document);
            releaseWhatsLinkStyle = () => { release(); };
            runtime.scope.addCleanup(releaseWhatsLinkStyle);
        };
        if (runtime.enabledContributions.includes("external-bridge.offline")) {
            /** @type {import("./unified-offline-controller.js").UnifiedOfflineController|null} */ let controller = null;
            try {
                const { UnifiedOfflineController } = await import("./unified-offline-controller.js");
                controller = new UnifiedOfflineController({
                    document, window, route: runtime.route, site: runtime.site, hostAdapter: deps[PORT.host],
                    offline: deps[SERVICE.offline].api, organize: deps[SERVICE.offline]?.organize, actorFolders: deps[SERVICE.offline]?.actorFolders ?? null, folderPins: deps[SERVICE.offline]?.folderPins ?? null, movie: deps[SERVICE.movie], translation: deps[SERVICE.translation] ?? null,
                    submissionReceipts: deps[SERVICE.offline].receipts, dialog: deps[SERVICE.dialog], state: deps[SERVICE.state], settings: deps[SERVICE.settings],
                    styles: deps[PORT.style], events: deps[SERVICE.events], pan123Credential: deps[SERVICE.offline].pan123Credential,
                    ui: deps[SERVICE.domUi], notifications: deps[SERVICE.notifications], diagnostics: runtime.diagnostics, scope: runtime.scope,
                });
                if (controller.start()) {
                    runtime.provideCapability?.("external-bridge.offline", controller);
                    const releaseCompatibilityBean = runtime.registerCompatibilityBean?.("UnifiedOfflinePlugin", controller);
                    if (typeof releaseCompatibilityBean === "function") runtime.scope.addCleanup(releaseCompatibilityBean);
                    activeContributions.push("external-bridge.offline");
                }
                if (deps[SERVICE.offline]?.organize) {
                    /** @type {import("./one-one-five-organize-controller.js").OneOneFiveOrganizeController | null} */
                    let organizeController = null;
                    try {
                        const { OneOneFiveOrganizeController } = await import("./one-one-five-organize-controller.js");
                        organizeController = new OneOneFiveOrganizeController({
                            document,
                            window,
                            organize: deps[SERVICE.offline].organize,
                            settings: deps[SERVICE.settings],
                            dialog: deps[SERVICE.dialog],
                            ui: deps[SERVICE.domUi],
                            notifications: deps[SERVICE.notifications],
                            styles: deps[PORT.style],
                            diagnostics: runtime.diagnostics,
                            scope: runtime.scope,
                        });
                        if (organizeController.start()) {
                            runtime.provideCapability?.("external-bridge.115-organize", organizeController);
                        }
                    } catch (organizeError) {
                        organizeController?.dispose();
                        runtime.diagnostics.recordError({
                            source: "external-bridge-feature",
                            featureId: "external-bridge",
                            contributionId: "external-bridge.115-organize",
                            message: organizeError instanceof Error ? organizeError.message : String(organizeError),
                        });
                    }
                }
            } catch (error) {
                controller?.dispose();
                runtime.diagnostics.recordError({ source: "external-bridge-feature", featureId: "external-bridge", contributionId: "external-bridge.offline", message: error instanceof Error ? error.message : String(error) });
            }
        }
        if (runtime.route === "detail" && ["javdb", "javbus"].includes(runtime.site) && deps[PORT.host]) {
            /** @type {import("./whatslink-native-controller.js").WhatsLinkNativeController | null} */
            let whatsLinkController = null;
            try {
                ensureWhatsLinkStyle();
                const { WhatsLinkNativeController } = await import("./whatslink-native-controller.js");
                whatsLinkController = new WhatsLinkNativeController({
                    document: globalThis.document,
                    window: globalThis.window,
                    route: runtime.route,
                    site: runtime.site,
                    hostAdapter: deps[PORT.host],
                    settings: deps[SERVICE.settings],
                    events: deps[SERVICE.events],
                    jquery: deps[SERVICE.domUi]?.jquery,
                    whatslink: deps[SERVICE.whatslink] ?? null,
                    dialog: deps[SERVICE.dialog],
                    ui: deps[SERVICE.domUi],
                    notifications: deps[SERVICE.notifications],
                    diagnostics: runtime.diagnostics,
                    scope: runtime.scope,
                });
                whatsLinkController.start();
            } catch (whatsLinkError) {
                whatsLinkController?.dispose();
                const info = classifyWhatsLinkError(whatsLinkError);
                runtime.diagnostics.recordError({
                    source: "external-bridge-feature",
                    featureId: "external-bridge",
                    contributionId: "external-bridge.whatslink-native",
                    code: info.code,
                    ...(typeof info.status === "number" ? { status: info.status } : {}),
                });
            }
        }
        if (runtime.enabledContributions.includes("detail.external-magnets")) {
            let releaseStyle = () => {};
            let unregisterCompatibilityBean = () => {};
            try {
                const [
                    { MAGNET_HUB_STYLES, MagnetHubController },
                    { MAGNET_RESULTS_STYLES },
                    { MAGNET_WORKSPACE_STYLES },
                ] = await Promise.all([
                    import("./magnet-hub-controller.js"),
                    import("../../ui/detail/magnet-results.js"),
                    import("../../ui/detail/magnet-workspace.js"),
                ]);
                const controller = new MagnetHubController({
                    storage: deps[SERVICE.storage], http: deps[SERVICE.http], magnet: deps[SERVICE.magnet],
                    scope: runtime.scope, site: runtime.site, jquery: deps[SERVICE.domUi].jquery,
                    clipboard: deps[SERVICE.clipboard], dialog: deps[SERVICE.dialog], ui: deps[SERVICE.domUi],
                    diagnostics: runtime.diagnostics, settings: deps[SERVICE.settings],
                    submissionReceipts: deps[SERVICE.offline]?.receipts ?? null, events: deps[SERVICE.events] ?? null,
                    whatslink: deps[SERVICE.whatslink] ?? null,
                    resourceSettings: new ResourceSettingsService(deps[SERVICE.settings]),
                });
                ensureWhatsLinkStyle();
                const magnetStyles = [MAGNET_HUB_STYLES, MAGNET_RESULTS_STYLES, MAGNET_WORKSPACE_STYLES].join("\n");
                const removeStyle = deps[PORT.style].register("jhs-detail-external-magnets-feature", magnetStyles);
                let styleRemoved = false;
                releaseStyle = () => { if (styleRemoved) return; styleRemoved = true; removeStyle(); };
                runtime.scope.addCleanup(releaseStyle);
                const releaseCompatibilityBean = runtime.registerCompatibilityBean?.("MagnetHubPlugin", controller);
                let compatibilityBeanReleased = false;
                unregisterCompatibilityBean = () => {
                    if (compatibilityBeanReleased) return;
                    compatibilityBeanReleased = true;
                    if (typeof releaseCompatibilityBean === "function") releaseCompatibilityBean();
                };
                runtime.scope.addCleanup(unregisterCompatibilityBean);
                runtime.provideCapability?.("detail.external-magnets", controller);
                activeContributions.push("detail.external-magnets");
            } catch (error) {
                releaseStyle();
                unregisterCompatibilityBean();
                runtime.diagnostics.recordError({ source: "external-bridge-feature", featureId: "external-bridge", contributionId: "detail.external-magnets", message: error instanceof Error ? error.message : String(error) });
            }
        }
        if (runtime.enabledContributions.includes("external-bridge.123pan")) {
            try {
                deps[SERVICE.offline].pan123Credential.startTokenSync(runtime.scope);
                activeContributions.push("external-bridge.123pan");
            } catch (error) {
                runtime.diagnostics.recordError({ source: "external-bridge-feature", featureId: "external-bridge", contributionId: "external-bridge.123pan", message: error instanceof Error ? error.message : String(error) });
            }
        }
        if (runtime.enabledContributions.includes("external-bridge.javtrailers")) {
            try {
                const { JavTrailersController } = await import("./javtrailers-controller.js");
                const logger = deps[SERVICE.clog];
                const controller = new JavTrailersController({ scope: runtime.scope, warnPlayback: logger.warn.bind(logger) });
                if (controller.start()) activeContributions.push("external-bridge.javtrailers");
            } catch (error) {
                runtime.diagnostics.recordError({ source: "external-bridge-feature", featureId: "external-bridge", contributionId: "external-bridge.javtrailers", message: error instanceof Error ? error.message : String(error) });
            }
        }
        if (runtime.enabledContributions.includes("external-bridge.subtitle")) {
            try {
                const { SubtitleCatController } = await import("./subtitlecat-controller.js");
                new SubtitleCatController({ scope: runtime.scope, notifications: deps[SERVICE.notifications] }).start();
                activeContributions.push("external-bridge.subtitle");
            } catch (error) {
                runtime.diagnostics.recordError({ source: "external-bridge-feature", featureId: "external-bridge", contributionId: "external-bridge.subtitle", message: error instanceof Error ? error.message : String(error) });
            }
        }
        return { activeContributions };
    },
});
