// @ts-check
import { subtitleUploadEnabled } from "../../core/enhancement-controls.js";
import { defineFeature } from "../../contracts/manifests.js";
import { PORT, SERVICE } from "../../contracts/tokens.js";
import { createReadonlySettingsProxy } from "../../services/one-one-five-web-settings-bridge.js";
import { SubtitleUploadController } from "./subtitle-upload-controller.js";
import { SubtitleWorkspaceController } from "./subtitle-workspace-controller.js";
import { SUBTITLE_WORKSPACE_STYLES } from "../../ui/detail/subtitle-workspace.js";

export default defineFeature({
    id: "subtitle-workspace", kind: "feature", disableable: true, sites: ["javdb", "javbus", "one115"], routes: ["list", "detail", "owned-detail", "other"], startup: "on-command",
    requires: [PORT.style, SERVICE.subtitle, SERVICE.dialog, SERVICE.domUi, SERVICE.offline, SERVICE.settings], contributes: [], providesCommands: ["subtitle.open"],
    activate: async (/** @type {any} */ deps, /** @type {any} */ runtime) => {
        runtime.scope.addCleanup(deps[PORT.style].register("jhs-subtitle-workspace", SUBTITLE_WORKSPACE_STYLES));
        let settingsView = deps[SERVICE.settings];
        if (runtime.site === "one115") {
            const bridge = deps[SERVICE.offline]?.webSettingsBridge;
            if (!bridge) throw new TypeError("115 站点挂载 subtitle-workspace 缺少跨源只读设置代理");
            const proxy = typeof bridge.createReadonlySettingsProxy === "function"
                ? bridge.createReadonlySettingsProxy()
                : createReadonlySettingsProxy(bridge);
            if (typeof proxy?.dispose === "function") runtime.scope.addCleanup(() => proxy.dispose());
            settingsView = proxy;
        }
        const uploader = new SubtitleUploadController({ document, dialog: deps[SERVICE.dialog], ui: deps[SERVICE.domUi], settings: settingsView, matching: deps[SERVICE.offline].match, uploads: deps[SERVICE.subtitle].upload });
        const controller = new SubtitleWorkspaceController({ document, scope: runtime.scope, subtitle: deps[SERVICE.subtitle].search, dialog: deps[SERVICE.dialog], ui: deps[SERVICE.domUi], uploadEnabled: () => subtitleUploadEnabled(settingsView.snapshot()), upload: (/** @type {any} */ input) => uploader.open(input), uploadRecords: (/** @type {any} */ input) => uploader.openRecords(input) });
        return { commands: { "subtitle.open": (/** @type {any} */ movie) => controller.open(movie) } };
    },
});
