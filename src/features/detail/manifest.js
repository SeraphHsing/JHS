// @ts-check

import { defineFeature } from "../../contracts/manifests.js";
import { PORT, SERVICE } from "../../contracts/tokens.js";
import { mountContribution } from "../../core/feature-helpers.js";
import { DetailController } from "./detail-controller.js";
import { RelatedController } from "./related-controller.js";
import { ReviewController } from "./review-controller.js";
import { ScreenshotController } from "./screenshot-controller.js";
import { JAVBUS_PREVIEW_STYLES, JavBusPreviewController } from "./javbus-preview-controller.js";
import { DETAIL_MAGNET_FILTER_STYLES, MagnetFilterController } from "./magnet-filter-controller.js";
import { JAVDB_PREVIEW_STYLES, JavDbPreviewController } from "./javdb-preview-controller.js";
import { DetailPageActionsController } from "./detail-page-actions-controller.js";
import { DETAIL_SHORTCUT_STYLES, DetailShortcutController } from "./detail-shortcut-controller.js";
import { NATIVE_MAGNET_WORKSPACE_STYLES, NativeMagnetWorkspaceController } from "./native-magnet-workspace-controller.js";
import { MAGNET_RESULTS_STYLES } from "../../ui/detail/magnet-results.js";
import { MAGNET_WORKSPACE_STYLES } from "../../ui/detail/magnet-workspace.js";
import { acquireWhatsLinkPreviewStyles } from "../../ui/detail/whatslink-preview-dialog.js";

export default defineFeature({
    id: "detail", kind: "feature", disableable: true, sites: ["javdb", "javbus"], routes: ["detail", "owned-detail"], startup: "eager",
    requires: [PORT.host, PORT.style, SERVICE.movie, SERVICE.detailContent, SERVICE.keywordRules, SERVICE.magnet, SERVICE.screenshot, SERVICE.state, SERVICE.events, SERVICE.domUi, SERVICE.settings, SERVICE.notifications, SERVICE.storage, SERVICE.clipboard, SERVICE.dialog, SERVICE.subtitle, SERVICE.clog, SERVICE.whatslink],
    optionalRequires: [SERVICE.offline],
    contributionRoutes: ["detail", "owned-detail"],
    contributionAvailability: {
        "detail.javdb-native": { sites: ["javdb"] },
        "detail.javdb-preview": { sites: ["javdb"] },
        "detail.javbus-preview": { sites: ["javbus"] },
        "detail.shortcuts": { routes: ["list", "detail", "owned-detail"] },
        "detail.screenshot": { routes: ["list", "detail"] },
    },
    contributes: ["detail.javdb-native", "detail.workspace", "detail.page-state-actions", "detail.shortcuts", "detail.javdb-preview", "detail.javbus-preview", "detail.reviews", "detail.related", "detail.native-magnets", "detail.screenshot"],
    providesCommands: [],
    activate: async (/** @type {any} */ deps, /** @type {any} */ runtime) => {
        if (runtime.route === "owned-detail") return { activeContributions: [], dispose: () => {} };
        const host = deps[PORT.host], styles = deps[PORT.style], movie = deps[SERVICE.movie], content = deps[SERVICE.detailContent];
        const state = deps[SERVICE.state], events = deps[SERVICE.events], ui = deps[SERVICE.domUi], settings = deps[SERVICE.settings];
        const notify = deps[SERVICE.notifications], storage = deps[SERVICE.storage], dialog = deps[SERVICE.dialog], clog = deps[SERVICE.clog];
        const clipboard = deps[SERVICE.clipboard], whatslink = deps[SERVICE.whatslink];
        const { scope, diagnostics, enabledContributions: enabled, route, isStartupReady, backgroundWork, isCommandAvailable: hasCmd, executeCommand: runCmd, registerCompatibilityBean: regBean, provideCapability: pubCap, getCapability: getCap, onCapabilityChanged: onCap } = runtime;
        const recErr = (/** @type {string} */ contributionId, /** @type {unknown} */ err) =>
            diagnostics.recordError({ source: "detail-feature", featureId: "detail", contributionId, message: err instanceof Error ? err.message : String(err) });
        const ownBean = (/** @type {any} */ s, /** @type {string} */ name, /** @type {any} */ inst) => {
            const rel = regBean?.(name, inst);
            if (rel) s.addCleanup(rel);
        };

        const has = (/** @type {string} */ id) => enabled.includes(id), cmd = (/** @type {string} */ id, /** @type {any} */ x) => hasCmd?.(id) ? runCmd(id, x) : Promise.resolve(null);
        const pageActionsController = route === "detail" && has("detail.page-state-actions")
            ? new DetailPageActionsController({
                hostAdapter: host, route, scope,
                readMagnetHub: () => getCap?.("detail.external-magnets"),
                readMagnetFilter: () => getCap?.("detail.native-magnets"),
                canOpenMagnets: () => Boolean(hasCmd?.("magnet.open")),
                openMagnets: (/** @type {any} */ x) => runCmd("magnet.open", x),
                canOpenManualOffline: () => Boolean(hasCmd?.("offline.manual115")),
                openManualOffline: (/** @type {any} */ x) => cmd("offline.manual115", x),
                settings, dialog, subtitle: deps[SERVICE.subtitle].search,
                openSubtitles: (/** @type {any} */ m) => cmd("subtitle.open", m),
                ui, notifications: notify, events, diagnostics,
            })
            : null;
        if (pageActionsController) onCap?.("detail.external-magnets", () => pageActionsController.closeMagnetDialog());
        const pageActions = pageActionsController?.getFeatureStateActionsAdapter() ?? null;
        const workspaceUi = has("detail.workspace") ? ui : null;
        const featureActivated = new Set(["detail.shortcuts", "detail.native-magnets", "detail.javdb-preview", "detail.javbus-preview", "detail.reviews", "detail.related", "detail.screenshot"]);
        const controller = new DetailController({
            hostAdapter: host, scope, enabledContributions: enabled.filter((/** @type {string} */ id) => !featureActivated.has(id)),
            state, settings, diagnostics, pageActions, workspaceUi, styles, eventBus: events,
            onWorkspaceError: (err) => recErr("detail.workspace", err),
        });
        let releasePageActionsBean = () => {};
        if (pageActionsController) {
            const rel = regBean?.("DetailPageButtonPlugin", pageActionsController);
            if (typeof rel === "function") { releasePageActionsBean = rel; scope.addCleanup(rel); }
        }
        const activeContributions = [...controller.start().activeContributions];
        const base = { document, window, hostAdapter: host, route, settings, events, ui, notifications: notify, diagnostics };
        if (has("detail.screenshot")) {
            try { if (new ScreenshotController({ ...base, screenshot: deps[SERVICE.screenshot], styles, scope }).start()) activeContributions.push("detail.screenshot"); }
            catch (err) { recErr("detail.screenshot", err); }
        }
        if (has("detail.native-magnets")) {
            let releaseStyle = () => {};
            let releaseWhatsLinkStyle = () => {};
            try {
                releaseStyle = styles.register("jhs-detail-magnet-filter-feature", `${MAGNET_RESULTS_STYLES}\n${MAGNET_WORKSPACE_STYLES}\n${DETAIL_MAGNET_FILTER_STYLES}\n${NATIVE_MAGNET_WORKSPACE_STYLES}`);
                releaseWhatsLinkStyle = acquireWhatsLinkPreviewStyles(styles, host?.document ?? globalThis.document);
                /** @type {NativeMagnetWorkspaceController | null} */ let nativeWs = null;
                const magnetFilter = new MagnetFilterController({ ...base, scope, shouldSuppress: () => Boolean(nativeWs?.isReplacing()) });
                nativeWs = new NativeMagnetWorkspaceController({ ...base, magnetService: deps[SERVICE.magnet], whatslink, dialog, offline: deps[SERVICE.offline] ?? null, clipboard, backgroundWork, isStartupReady, scope, magnetFilter });
                const fOk = magnetFilter.start(), wOk = nativeWs.start();
                if (fOk || wOk) { pubCap?.("detail.native-magnets", wOk ? nativeWs.compatibilityAdapter : magnetFilter.compatibilityAdapter); scope.addCleanup(releaseStyle); scope.addCleanup(releaseWhatsLinkStyle); activeContributions.push("detail.native-magnets"); }
                else { releaseWhatsLinkStyle(); releaseStyle(); }
            } catch (err) { releaseWhatsLinkStyle(); releaseStyle(); recErr("detail.native-magnets", err); }
        }
        if (pageActionsController) {
            const drop = () => { const i = activeContributions.indexOf("detail.page-state-actions"); if (i >= 0) activeContributions.splice(i, 1); releasePageActionsBean(); };
            try { if (pageActionsController.start()) pubCap?.("detail.page-state-actions", pageActionsController); else drop(); }
            catch (err) { drop(); recErr("detail.page-state-actions", err); }
            if (pageActionsController.stateBinding && has("detail.shortcuts")) {
                const root = host.document.querySelector("[data-jhs-detail-actions]");
                const shortcuts = root ? new DetailShortcutController({ root, settings, scope }) : null;
                if (shortcuts?.start()) { scope.addCleanup(styles.register("jhs-detail-shortcuts-feature", DETAIL_SHORTCUT_STYLES)); shortcuts.prepareFrameFocus(events); activeContributions.push("detail.shortcuts"); }
            }
        }
        const pBase = { ...base, scope, storage, isStartupReady, movie, dialog, logger: clog, detailActions: pageActionsController?.stateBinding ? pageActionsController : null };
        /** @type {Promise<string | null>[]} */ const optionalStarts = [];
        const mountOpt = (/** @type {string} */ id, /** @type {string} */ bean, /** @type {(s: any) => any} */ create, /** @type {string} */ styleName = "", /** @type {string} */ css = "") => {
            if (has(id)) optionalStarts.push(mountContribution(runtime, id, async (s) => {
                if (styleName) s.addCleanup(styles.register(styleName, css));
                const inst = create(s), res = await inst.start();
                if (!res || s.disposed) return false;
                if (bean) ownBean(s, bean, inst);
                return true;
            }));
        };
        mountOpt("detail.javdb-preview", "PreviewVideoPlugin", (s) => new JavDbPreviewController({ ...pBase, scope: s, utilities: ui }), "jhs-detail-javdb-preview-feature", JAVDB_PREVIEW_STYLES);
        mountOpt("detail.javbus-preview", "", (s) => new JavBusPreviewController({ ...pBase, scope: s, ui: { ...ui, notifications: notify } }), "jhs-detail-javbus-preview-feature", JAVBUS_PREVIEW_STYLES);
        mountOpt("detail.related", "RelatedPlugin", (s) => new RelatedController({ ...base, related: content.related, movie, scope: s }));
        mountOpt("detail.reviews", "ReviewPlugin", (s) => new ReviewController({ ...base, review: content.review, movie, keywordRules: deps[SERVICE.keywordRules], clipboard, scope: s }));
        for (const id of await Promise.all(optionalStarts)) if (id) activeContributions.push(id);
        return { activeContributions, dispose: () => controller.dispose() };
    },
});
