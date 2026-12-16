// @ts-check
import { defineFeature } from "../../contracts/manifests.js";
import { PORT, SERVICE } from "../../contracts/tokens.js";
import { ResourceSettingsService } from "../../services/resource-settings-service.js";
import { MAGNET_HUB_STYLES, MagnetHubController } from "./magnet-hub-controller.js";

export default defineFeature({
    id: "magnet-dialog",
    kind: "feature",
    disableable: true,
    sites: ["javdb", "javbus"],
    routes: ["list", "detail", "owned-detail"],
    startup: "on-command",
    requires: [PORT.style, SERVICE.storage, SERVICE.http, SERVICE.magnet, SERVICE.clipboard, SERVICE.dialog, SERVICE.domUi, SERVICE.notifications, SERVICE.settings],
    optionalRequires: [SERVICE.offline, SERVICE.events],
    contributes: [],
    providesCommands: ["magnet.open"],
    activate: async (/** @type {any} */ deps, /** @type {any} */ runtime) => {
        runtime.scope.addCleanup(deps[PORT.style].register("jhs-magnet-dialog-feature", MAGNET_HUB_STYLES));
        const controller = new MagnetHubController({
            storage: deps[SERVICE.storage],
            http: deps[SERVICE.http],
            magnet: deps[SERVICE.magnet],
            scope: runtime.scope,
            site: runtime.site,
            jquery: deps[SERVICE.domUi].jquery,
            clipboard: deps[SERVICE.clipboard],
            dialog: deps[SERVICE.dialog],
            ui: deps[SERVICE.domUi],
            notifications: deps[SERVICE.notifications],
            diagnostics: runtime.diagnostics,
            settings: deps[SERVICE.settings],
            submissionReceipts: deps[SERVICE.offline]?.receipts ?? null,
            events: deps[SERVICE.events] ?? null,
            resourceSettings: new ResourceSettingsService(deps[SERVICE.settings]),
        });
        return {
            commands: {
                "magnet.open": (/** @type {any} */ input) => {
                    if (!runtime.isContributionEnabled("external-bridge", "detail.external-magnets", "MagnetHubPlugin")) {
                        deps[SERVICE.notifications]?.info?.("磁力搜索功能已关闭");
                        return null;
                    }
                    return controller.openDialog(input);
                },
            },
        };
    },
});
