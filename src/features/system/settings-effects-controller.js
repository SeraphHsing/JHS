// @ts-check

import { siteContext } from "../../core/constants.js";
import { applyThemeMode } from "../../core/theme.js";
import { syncCardMatchSlotReserve } from "../../core/css-injection.js";
import { applyLayoutFromSettings } from "../../services/layout-settings-service.js";

/** Keep global settings effects alive independently of the lazy Settings UI. */
export class SettingsEffectsController {
    /** @param {{site?: string, settings: any, profile?: any, imageLayout: any, hostAdapter?: any, diagnostics: any, logger: any, scope: import("../../core/lifecycle-scope.js").LifecycleScope, applyLayout?: typeof applyLayoutFromSettings, applyTheme?: typeof applyThemeMode, syncSlotReserve?: typeof syncCardMatchSlotReserve}} options */
    constructor(options) {
        this.isOne15 = (options.site ?? siteContext.site) === "one115";
        this.settings = options.settings;
        this.profile = options.profile ?? null;
        this.imageLayout = options.imageLayout;
        this.hostAdapter = options.hostAdapter ?? null;
        this.diagnostics = options.diagnostics;
        this.logger = options.logger;
        this.scope = options.scope;
        this.applyLayout = options.applyLayout ?? applyLayoutFromSettings;
        this.applyTheme = options.applyTheme ?? applyThemeMode;
        this.syncSlotReserve = options.syncSlotReserve ?? syncCardMatchSlotReserve;
    }

    start() {
        if (!this.isOne15) {
            const snapshot = this.settings.snapshot();
            if ((snapshot.enableClog ?? "yes") === "yes") this.logger?.show?.();
            this.syncSlotReserve(snapshot, this.hostAdapter?.document);
            this.applyLayoutSafely();
        }
        this.scope.listen(this.settings, "settings.changed", (/** @type {any} */ event) => this.handleSettingsChanged(event));
        if (!this.isOne15 && this.profile) this.scope.listen(this.profile, "profile.changed", () => this.applyLayoutSafely());
    }

    /** @param {any} event */
    handleSettingsChanged(event) {
        const names = /** @type {string[] | undefined} */ (event.detail?.names) ?? [];
        if (!names.length) return;
        const snapshot = this.settings.snapshot();
        if (names.includes("themeMode")) this.applyTheme(snapshot.themeMode);
        if (this.isOne15) return;
        if (names.includes("enable115Match")) this.syncSlotReserve(snapshot, this.hostAdapter?.document);
        if (names.includes("enableClog")) {
            if (snapshot.enableClog === "yes") this.logger?.show?.();
            else this.logger?.hide?.();
        }
        if (names.some((name) => ["mobileMode", "enableVerticalModel", "containerColumns", "containerWidth", "detailCoverRatio"].includes(name))) {
            this.applyLayoutSafely();
        }
    }

    applyLayoutSafely() {
        Promise.resolve(this.applyLayout(this.settings.snapshot(), {
            imageLayout: this.imageLayout,
            hostAdapter: this.hostAdapter,
            ...(this.profile ? { mobile: this.profile.current() === "compact" } : {}),
        })).catch((error) => this.diagnostics.recordError({
            source: "settings-effects",
            message: error instanceof Error ? error.message : String(error),
        }));
    }
}
