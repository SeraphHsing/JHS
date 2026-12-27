// @vitest-environment jsdom

import jqueryFactory from "jquery";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandRegistry } from "../src/app/command-registry.js";
import { DependencyContainer } from "../src/app/dependency-container.js";
import { FeatureRuntime } from "../src/app/feature-runtime.js";
import { PORT, SERVICE } from "../src/contracts/tokens.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { canonicalSubmissionResource } from "../src/core/magnet-model.js";
import { JavBusHostAdapter } from "../src/platform/hosts/javbus-host-adapter.js";
import { JavDbHostAdapter } from "../src/platform/hosts/javdb-host-adapter.js";
import { MagnetService } from "../src/services/magnet-service.js";
import { OfflineSubmissionReceiptService } from "../src/services/offline-submission-receipt-service.js";
import detailManifest from "../src/features/detail/manifest.js";
import { MagnetFilterController } from "../src/features/detail/magnet-filter-controller.js";
import { NativeMagnetWorkspaceController } from "../src/features/detail/native-magnet-workspace-controller.js";

const $ = jqueryFactory;

function makeSettings(initial = {}) {
    let snapshot = {
        enableMagnetsFilter: "no",
        magnetDisplayMode: "native-replace",
        nativeMagnetDefaultTab: "native",
        magnetSortMode: "quality",
        enable123Offline: true,
        enable115Offline: false,
        ...initial,
    };
    const target = new EventTarget();
    return {
        snapshot: () => ({ ...snapshot }),
        set: vi.fn(async (key, value) => {
            snapshot = { ...snapshot, [key]: value };
            target.dispatchEvent(new CustomEvent("settings.changed", { detail: { names: [key] } }));
            return { ...snapshot };
        }),
        update: vi.fn(async (mutator) => {
            const draft = { ...snapshot };
            mutator(draft);
            const names = Object.keys(draft).filter((k) => draft[k] !== snapshot[k]);
            snapshot = draft;
            if (names.length) target.dispatchEvent(new CustomEvent("settings.changed", { detail: { names } }));
            return { ...snapshot };
        }),
        addEventListener: target.addEventListener.bind(target),
        removeEventListener: target.removeEventListener.bind(target),
    };
}

function makeEvents() {
    /** @type {Map<string, Set<Function>>} */
    const listeners = new Map();
    return {
        on: vi.fn((name, handler) => {
            if (!listeners.has(name)) listeners.set(name, new Set());
            listeners.get(name).add(handler);
            return () => listeners.get(name)?.delete(handler);
        }),
        emit: async (name, payload) => {
            for (const handler of [...(listeners.get(name) ?? [])]) await handler(payload);
        },
        count: (name) => listeners.get(name)?.size ?? 0,
    };
}

function makeMagnetService(handlers = {}) {
    const sources = [
        { id: "javdb", name: "JavDB", enabled: true, priority: 15, baseUrl: "https://javdb.com" },
        { id: "u9a9", name: "U9A9", enabled: true, priority: 20, baseUrl: "https://u9a9.com" },
    ];
    const torrentAdapter = {
        getSources: () => sources.filter((s) => s.id !== "javdb"),
        targetUrl: (id, kw) => `https://${id}.example/search?q=${encodeURIComponent(kw)}`,
        search: vi.fn(async (id, kw, opts) => (handlers.search ? handlers.search(id, kw, opts) : [])),
    };
    const javdbAdapter = {
        searchMagnets: vi.fn(async (ref, opts) => (handlers.javdbSearch ? handlers.javdbSearch(ref, opts) : [])),
    };
    const integrations = {
        list: (cap) => (cap === "magnet.search" ? [{ id: "torrent-sources" }] : cap === "movie.magnets" ? [{ id: "javdb" }] : []),
        getAdapter: (id) => (id === "torrent-sources" ? torrentAdapter : id === "javdb" ? javdbAdapter : null),
    };
    return {
        magnetService: new MagnetService(integrations, { settings: handlers.settings }),
        torrentAdapter,
        javdbAdapter,
    };
}

function renderJavDbDetailDom({ withRows = true, withTabs = true } = {}) {
    const hashHi = "a".repeat(40);
    const hashLo = "b".repeat(40);
    const ed2kHash = "0123456789abcdef0123456789abcdef";
    const ed2k = `ed2k://|file|ABC-123.mp4|2147483648|${ed2kHash}|/`;
    const today = new Date().toISOString().slice(0, 10);
    const rowsHtml = withRows
        ? `
            <div class="item" id="row-sub">
                <div class="magnet-name">
                    <a href="magnet:?xt=urn:btih:${hashHi}">
                        <span class="name">ABC-123 4K</span>
                        <span class="tag">字幕</span>
                        <span class="tag">高清</span>
                    </a>
                    <div class="meta">6.40 GB, 3 个文件</div>
                </div>
                <div class="date">${today}</div>
                <div class="buttons">
                    <button class="copy-to-clipboard" data-clipboard-text="magnet:?xt=urn:btih:${hashHi}">复制</button>
                </div>
            </div>
            <div class="item" id="row-ed2k">
                <div class="magnet-name">
                    <a href="${ed2k}"><span class="name">ABC-123.mp4</span></a>
                    <div class="meta">1 个文件</div>
                </div>
                <div class="date">2025-01-01</div>
                <div class="buttons">
                    <button class="copy-to-clipboard" data-clipboard-text="${ed2k}">复制</button>
                </div>
            </div>
            <div class="item" id="row-low">
                <div class="magnet-name">
                    <a href="magnet:?xt=urn:btih:${hashLo}"><span class="name">ABC-123 SD</span></a>
                    <div class="meta">1.20 GB</div>
                </div>
                <div class="date">2024-01-01</div>
                <div class="buttons">
                    <button class="copy-to-clipboard" data-clipboard-text="magnet:?xt=urn:btih:${hashLo}">复制</button>
                </div>
            </div>
        `
        : "";

    document.body.innerHTML = `
        <main class="container">
            <div class="video-detail">
                <section class="movie-panel-info"><div class="panel-block first-block"><strong>番號:</strong><span class="value">ABC-123</span></div></section>
                <div class="video-meta-panel"><h2><a title="複製番號" data-clipboard-text="ABC-123">ABC-123</a> <strong>ABC-123 Test</strong></h2></div>
                ${withTabs ? '<div class="tabs"></div>' : ""}
                <section class="video-panel">
                    <div class="magnet-links" data-controller="magnet-sort">
                        <div id="magnets-content">${rowsHtml}</div>
                    </div>
                </section>
                <section id="reviews"></section>
            </div>
        </main>
    `;
    return { hashHi, hashLo, ed2k, today };
}

function renderJavBusDetailDom() {
    const hash = "c".repeat(40);
    const today = new Date().toISOString().slice(0, 10);
    document.body.innerHTML = `
        <main class="container">
            <h3>ABC-123 JavBus</h3>
            <div class="row movie"><div class="info"><p><span class="header">識別碼:</span> ABC-123</p></div></div>
            <table id="magnet-table">
                <tbody>
                    <tr>
                        <td>
                            <a href="magnet:?xt=urn:btih:${hash}">ABC-123 1080P</a>
                            <a class="btn btn-mini-warning">字幕</a>
                        </td>
                        <td><a href="magnet:?xt=urn:btih:${hash}">4.00 GB</a></td>
                        <td><a href="magnet:?xt=urn:btih:${hash}">${today}</a></td>
                    </tr>
                </tbody>
            </table>
        </main>
    `;
    return { hash, today };
}

const scopes = [];
afterEach(() => {
    scopes.splice(0).forEach((s) => s.dispose());
    document.body.innerHTML = "";
    localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("MagnetFilterController native-dialog score calibration and mode mutex", () => {
    it("passes hasSubtitleTag and date to injectScoreBadge in native-dialog mode and skips hidden native rows in native-replace mode", async () => {
        const { today } = renderJavDbDetailDom();
        const settings = makeSettings({ enableMagnetsFilter: "yes", magnetDisplayMode: "native-dialog" });
        const events = makeEvents();
        const scope = new LifecycleScope("test:magnet-filter-fix");
        scopes.push(scope);
        const hostAdapter = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc"));

        const filterController = new MagnetFilterController({ document, hostAdapter, settings, events, scope });
        expect(filterController.start()).toBe(true);

        const subRow = document.querySelector("#row-sub");
        const subBadge = subRow.querySelector(".jhs-magnet-score");
        expect(subBadge).not.toBeNull();
        // 4K (25) + subtitle tag (20) + today freshness (15) + completeness (5) + unknown seeders (15) = 80
        expect(subBadge.textContent).toBe("高 80");
        expect(subBadge.getAttribute("title")).toContain("字幕:20/20");
        expect(subBadge.getAttribute("title")).toContain("新鲜度:15/15");
        expect(document.querySelector("#row-low").classList.contains("jhs-magnet-filter-hidden")).toBe(true);

        // Switching to native-replace cleans native badges and does not re-decorate host rows
        await settings.set("magnetDisplayMode", "native-replace");
        expect(document.querySelectorAll(".jhs-magnet-score")).toHaveLength(0);
        expect(document.querySelector("#row-low").classList.contains("jhs-magnet-filter-hidden")).toBe(false);
    });

    it("calibrates injectScoreBadge differences across subtitle tags and date freshness on JavDB and JavBus", () => {
        const { today } = renderJavDbDetailDom();
        const settings = makeSettings({ enableMagnetsFilter: "yes", magnetDisplayMode: "native-dialog" });
        const scope = new LifecycleScope("test:score-diff-db");
        scopes.push(scope);
        const hostAdapter = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc"));
        const filterController = new MagnetFilterController({ document, hostAdapter, settings, events: makeEvents(), scope });

        const targetWithSubRecent = document.createElement("span");
        const targetNoSubRecent = document.createElement("span");
        const targetNoSubOld = document.createElement("span");
        filterController.injectScoreBadge(targetWithSubRecent, "ABC-123 1080P", { hasSubtitleTag: true, date: today });
        filterController.injectScoreBadge(targetNoSubRecent, "ABC-123 1080P", { hasSubtitleTag: false, date: today });
        filterController.injectScoreBadge(targetNoSubOld, "ABC-123 1080P", { hasSubtitleTag: false, date: "2020-01-01" });

        // 1080P(20) + unknown seeders(15) + completeness(5) + freshness(15) + subtitle(20 vs 0) -> 75 vs 55 (20-pt diff)
        expect(targetWithSubRecent.querySelector(".jhs-magnet-score").textContent).toBe("高 75");
        expect(targetNoSubRecent.querySelector(".jhs-magnet-score").textContent).toBe("中 55");
        // freshness(15 vs 3) -> 55 vs 43 (12-pt diff)
        expect(targetNoSubOld.querySelector(".jhs-magnet-score").textContent).toBe("中 43");
        expect(targetNoSubOld.querySelector(".jhs-magnet-score").getAttribute("title")).toContain("新鲜度:3/15");

        // JavBus native table also passes a.btn-mini-warning subtitle tag and td:nth-child(3) date
        renderJavBusDetailDom();
        const busScope = new LifecycleScope("test:score-diff-bus");
        scopes.push(busScope);
        const busAdapter = new JavBusHostAdapter(document, new URL("https://www.javbus.com/ABC-123"));
        const busFilter = new MagnetFilterController({ document, hostAdapter: busAdapter, settings, events: makeEvents(), scope: busScope });
        expect(busFilter.start()).toBe(true);
        const busBadge = document.querySelector("#magnet-table .jhs-magnet-score");
        expect(busBadge).not.toBeNull();
        expect(busBadge.textContent).toBe("高 75");
        expect(busBadge.getAttribute("title")).toContain("字幕:20/20");
        expect(busBadge.getAttribute("title")).toContain("新鲜度:15/15");
    });
});

describe("NativeMagnetWorkspaceController", () => {
    it("replaces JavDB native table with dual tabs, seeds native rows zero-request, lazy-loads aggregate, and restores native table in native-dialog", async () => {
        const { hashHi } = renderJavDbDetailDom();
        const extHash = "d".repeat(40);
        const settings = makeSettings({ enableMagnetsFilter: "yes", magnetDisplayMode: "native-replace", nativeMagnetDefaultTab: "native" });
        const events = makeEvents();
        const { magnetService, torrentAdapter } = makeMagnetService({
            settings,
            search: async (id) => id === "u9a9" ? [{ title: "ABC-123 4K 聚合", magnet: `magnet:?xt=urn:btih:${extHash}`, size: "5.0 GB", seeders: 20 }] : [],
        });
        const seedSpy = vi.spyOn(magnetService, "seedNativeRows");
        const aggSpy = vi.spyOn(magnetService, "aggregate");
        const scope = new LifecycleScope("test:native-ws-javdb");
        scopes.push(scope);

        const hostAdapter = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc"));
        const filterController = new MagnetFilterController({ document, hostAdapter, settings, events, scope });
        filterController.start();

        const wsController = new NativeMagnetWorkspaceController({
            document, window, hostAdapter, route: "detail", settings, events, magnetService,
            clipboard: { copyText: vi.fn(async () => true) },
            ui: { jquery: $ },
            diagnostics: { recordError: vi.fn() },
            scope,
            magnetFilter: filterController,
        });
        expect(wsController.start()).toBe(true);

        const nativeRoot = document.querySelector("#magnets-content");
        expect(nativeRoot.hidden).toBe(true);
        expect(nativeRoot.classList.contains("jhs-native-magnets-hidden")).toBe(true);
        expect(nativeRoot.getAttribute("style")).toBeNull();

        // Seeded zero-request on JavDB without external calls
        expect(seedSpy).toHaveBeenCalledWith("ABC-123", expect.arrayContaining([
            expect.objectContaining({ protocol: "magnet", hasSubtitleTag: true }),
            expect.objectContaining({ protocol: "ed2k" }),
        ]));
        expect(aggSpy).not.toHaveBeenCalled();
        expect(torrentAdapter.search).not.toHaveBeenCalled();

        // Native tab renders ED2K and applies enableMagnetsFilter ("yes" hides row-low)
        const wsHost = document.querySelector("[data-jhs-native-magnet-workspace]");
        expect(wsHost).not.toBeNull();
        expect(wsHost.querySelectorAll(".jhs-magnet-ws__native-pane .magnet-result")).toHaveLength(1);

        // Restore native filtered items updates setting back to "no"
        wsHost.querySelector('[data-action="restore-native"]').click();
        await vi.waitFor(() => expect(settings.snapshot().enableMagnetsFilter).toBe("no"));
        expect(wsHost.querySelectorAll(".jhs-magnet-ws__native-pane .magnet-result")).toHaveLength(3);
        expect(wsHost.querySelector(".jhs-magnet-ws__native-pane").textContent).toContain("ED2K");

        // Changing default tab dropdown & sort persists settings
        const select = wsHost.querySelector('[data-role="default-tab-select"]');
        select.value = "aggregate";
        select.dispatchEvent(new Event("change", { bubbles: true }));
        await vi.waitFor(() => expect(settings.snapshot().nativeMagnetDefaultTab).toBe("aggregate"));

        // Switching to aggregate lazily triggers search (and reuses seeded JavDB rows without hitting JavDB integration)
        wsHost.querySelector('[data-tab="aggregate"]').click();
        await wsController.workspace.whenReady();
        expect(aggSpy).toHaveBeenCalledTimes(1);
        expect(wsHost.querySelector(".jhs-magnet-ws__agg-pane").textContent).toContain("ABC-123 4K 聚合");

        wsHost.querySelector('button[data-sort="sources"]').click();
        await vi.waitFor(() => expect(settings.snapshot().magnetSortMode).toBe("sources"));

        // Switch back to native-dialog: workspace removed, native table restored
        await settings.set("magnetDisplayMode", "native-dialog");
        expect(document.querySelector("[data-jhs-native-magnet-workspace]")).toBeNull();
        expect(nativeRoot.hidden).toBe(false);
        expect(nativeRoot.classList.contains("jhs-native-magnets-hidden")).toBe(false);

        // Re-enabling enableMagnetsFilter in native-dialog triggers MagnetFilterController score badges & hiding
        await settings.set("enableMagnetsFilter", "yes");
        expect(nativeRoot.querySelectorAll(".jhs-magnet-score")).toHaveLength(3);
        expect(nativeRoot.querySelector("#row-low").classList.contains("jhs-magnet-filter-hidden")).toBe(true);

        // Switching back to native-replace cleans score badges before re-extracting native rows
        await settings.set("magnetDisplayMode", "native-replace");
        const reExtracted = magnetService.getSeededNativeRows("ABC-123");
        const hiRow = reExtracted.find((r) => r.magnet.includes(hashHi));
        expect(hiRow.title).not.toContain("高 80");
    });

    it("auto-switches to aggregate when native rows are empty and mounts cleanly on JavBus #magnet-table", async () => {
        renderJavDbDetailDom({ withRows: false });
        const extHash = "e".repeat(40);
        const settings = makeSettings({ magnetDisplayMode: "native-replace", nativeMagnetDefaultTab: "native" });
        const { magnetService } = makeMagnetService({
            settings,
            search: async (id) => id === "u9a9" ? [{ title: "ABC-123 AUTO", magnet: `magnet:?xt=urn:btih:${extHash}`, seeders: 15 }] : [],
        });
        const scope = new LifecycleScope("test:native-ws-empty");
        scopes.push(scope);
        const hostAdapter = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc"));

        const wsController = new NativeMagnetWorkspaceController({
            document, window, hostAdapter, route: "detail", settings, events: makeEvents(), magnetService,
            ui: { jquery: $ }, diagnostics: { recordError: vi.fn() }, scope,
        });
        expect(wsController.start()).toBe(true);
        await wsController.workspace.whenReady();
        expect(document.querySelector('[data-tab="aggregate"]').getAttribute("aria-selected")).toBe("true");
        expect(document.querySelector(".jhs-magnet-ws__agg-pane").textContent).toContain("ABC-123 AUTO");
        scope.dispose();

        // JavBus #magnet-table
        renderJavBusDetailDom();
        const busScope = new LifecycleScope("test:native-ws-bus");
        scopes.push(busScope);
        const busHost = new JavBusHostAdapter(document, new URL("https://www.javbus.com/ABC-123"));
        const busCtrl = new NativeMagnetWorkspaceController({
            document, window, hostAdapter: busHost, route: "detail", settings, events: makeEvents(), magnetService,
            ui: { jquery: $ }, diagnostics: { recordError: vi.fn() }, scope: busScope,
        });
        expect(busCtrl.start()).toBe(true);
        expect(document.querySelector("#magnet-table").hidden).toBe(true);
        expect(document.querySelector(".jhs-magnet-ws__native-pane").textContent).toContain("ABC-123 1080P");
    });

    it("yields to third-party magnet assistant (.mag-btn-group[data-mag-assistant='1']) dynamically and disconnects observer on dispose", async () => {
        renderJavDbDetailDom();
        const settings = makeSettings({ magnetDisplayMode: "native-replace" });
        const { magnetService } = makeMagnetService({ settings });
        const scope = new LifecycleScope("test:assistant-yield");
        scopes.push(scope);
        const hostAdapter = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc"));

        const wsController = new NativeMagnetWorkspaceController({
            document, window, hostAdapter, route: "detail", settings, events: makeEvents(), magnetService,
            ui: { jquery: $ }, diagnostics: { recordError: vi.fn() }, scope,
        });
        wsController.start();
        const nativeRoot = document.querySelector("#magnets-content");
        const wsHost = document.querySelector("[data-jhs-native-magnet-workspace]");
        expect(nativeRoot.hidden).toBe(true);
        expect(wsHost.hasAttribute("data-jhs-assistant-yield")).toBe(false);

        // Third-party assistant dynamically injects buttons inside #magnets-content
        const assistant = document.createElement("div");
        assistant.className = "mag-btn-group";
        assistant.setAttribute("data-mag-assistant", "1");
        assistant.innerHTML = '<button type="button">第三方助手</button>';
        nativeRoot.append(assistant);

        await vi.waitFor(() => expect(wsHost.getAttribute("data-jhs-assistant-yield")).toBe("true"));
        expect(nativeRoot.hidden).toBe(false);
        expect(nativeRoot.classList.contains("jhs-native-magnets-hidden")).toBe(false);
        expect(assistant.isConnected).toBe(true);

        // Dispose disconnects observer and restores native table
        const disconnectSpy = vi.spyOn(MutationObserver.prototype, "disconnect");
        scope.dispose();
        expect(disconnectSpy).toHaveBeenCalled();
    });

    it("displays submitted receipt badges via SERVICE.offline and integrates cleanly with detail manifest (with or without SERVICE.offline)", async () => {
        vi.stubGlobal("$", $);
        const { hashHi, ed2k } = renderJavDbDetailDom();
        const receipts = new OfflineSubmissionReceiptService(localStorage);
        const canonicalMag = canonicalSubmissionResource(`magnet:?xt=urn:btih:${hashHi}`);
        const digestBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalMag));
        const hex = Array.from(new Uint8Array(digestBytes), (b) => b.toString(16).padStart(2, "0")).join("");
        receipts.write(`jhs_offline_receipt_v1:${hex}`, "submitted", { providerId: "115" });

        const canonicalEd2k = canonicalSubmissionResource(ed2k);
        const ed2kDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalEd2k));
        const ed2kHex = Array.from(new Uint8Array(ed2kDigest), (b) => b.toString(16).padStart(2, "0")).join("");
        receipts.write(`jhs_offline_receipt_v1:${ed2kHex}`, "submitted", { providerId: "115" });

        const settings = makeSettings({ magnetDisplayMode: "native-replace", enableMagnetsFilter: "no" });
        const events = makeEvents();
        const { magnetService } = makeMagnetService({ settings });

        const buildRuntime = (withOffline) => {
            const container = new DependencyContainer()
                .register(PORT.host, new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc")))
                .register(PORT.style, { register: vi.fn(() => () => {}) })
                .register(SERVICE.movie, { resolve: vi.fn() })
                .register(SERVICE.detailContent, { review: {}, related: {} })
                .register(SERVICE.keywordRules, { getReviewKeywords: vi.fn(async () => []) })
                .register(SERVICE.magnet, magnetService)
                .register(SERVICE.screenshot, {})
                .register(SERVICE.state, { getState: vi.fn(async () => null) })
                .register(SERVICE.events, events)
                .register(SERVICE.domUi, { jquery: $, confirm: vi.fn(), loading: vi.fn(), closePage: vi.fn(), enhanceSelect: vi.fn(), refreshSelect: vi.fn() })
                .register(SERVICE.settings, settings)
                .register(SERVICE.notifications, { error: vi.fn(), info: vi.fn(), ok: vi.fn() })
                .register(SERVICE.storage, { getLocal: vi.fn(), setLocal: vi.fn() })
                .register(SERVICE.clipboard, { copyText: vi.fn(async () => true) })
                .register(SERVICE.dialog, { open: vi.fn(() => 1), close: vi.fn() })
                .register(SERVICE.subtitle, { search: vi.fn(async () => []), download: vi.fn() })
                .register(SERVICE.clog, { log: vi.fn(), warn: vi.fn(), error: vi.fn() })
                .register(SERVICE.whatslink, { preview: vi.fn() });
            if (withOffline) container.register(SERVICE.offline, { receipts, api: {} });

            const runtime = new FeatureRuntime({
                container, commands: new CommandRegistry(), diagnostics: {
                    recordError: vi.fn(), setFeature: vi.fn(), setContribution: vi.fn(),
                    recordStartup: vi.fn(), updateScope: vi.fn(),
                }, site: "javdb", route: "detail",
            });
            runtime.register(detailManifest);
            return runtime;
        };

        expect(detailManifest.optionalRequires).toContain(SERVICE.offline);

        // With SERVICE.offline -> shows "已离线" badge on submitted magnet & ed2k rows
        const runtimeWithOffline = buildRuntime(true);
        const act1 = await runtimeWithOffline.activate("detail");
        await vi.waitFor(() => expect(document.querySelectorAll(".jhs-magnet-receipt")).toHaveLength(2));
        expect(document.querySelector(".jhs-magnet-receipt").textContent).toContain("已离线");
        act1.dispose();

        // Without SERVICE.offline -> still activates cleanly without error
        renderJavDbDetailDom();
        const runtimeMinimal = buildRuntime(false);
        const act2 = await runtimeMinimal.activate("detail");
        expect(act2.enabledContributions).toContain("detail.native-magnets");
        expect(document.querySelector("[data-jhs-native-magnet-workspace]")).not.toBeNull();
        act2.dispose();
    });

    it("defers automatic aggregation via backgroundWork.waitForTurn during startup to protect initial request budget", async () => {
        renderJavDbDetailDom({ withRows: false });
        const extHash = "f".repeat(40);
        const settings = makeSettings({ magnetDisplayMode: "native-replace", nativeMagnetDefaultTab: "native" });
        const { magnetService, torrentAdapter } = makeMagnetService({
            search: async (id) => id === "u9a9" ? [{ title: "ABC-123 DEFERRED", magnet: `magnet:?xt=urn:btih:${extHash}`, seeders: 25 }] : [],
        });
        let releaseTurn;
        const backgroundWork = {
            waitForTurn: vi.fn(() => new Promise((resolve) => { releaseTurn = resolve; })),
        };
        const scope = new LifecycleScope("test:deferred-bg-work");
        scopes.push(scope);
        const hostAdapter = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc"));

        const wsController = new NativeMagnetWorkspaceController({
            document, window, hostAdapter, route: "detail", settings, events: makeEvents(), magnetService,
            ui: { jquery: $ }, diagnostics: { recordError: vi.fn() },
            backgroundWork, isStartupReady: () => false, scope,
        });
        expect(wsController.start()).toBe(true);
        expect(backgroundWork.waitForTurn).toHaveBeenCalledOnce();
        expect(torrentAdapter.search).not.toHaveBeenCalled();

        releaseTurn();
        await vi.waitFor(() => expect(document.querySelector(".jhs-magnet-ws__agg-pane").textContent).toContain("ABC-123 DEFERRED"));
    });

    it("handles repeated native-replace <-> native-dialog toggles without listener or observer leaks and supports JavBus mode restore", async () => {
        renderJavBusDetailDom();
        const settings = makeSettings({ enableMagnetsFilter: "yes", magnetDisplayMode: "native-replace" });
        const events = makeEvents();
        const { magnetService } = makeMagnetService({ settings });
        const scope = new LifecycleScope("test:repeated-toggle-bus");
        scopes.push(scope);

        const hostAdapter = new JavBusHostAdapter(document, new URL("https://www.javbus.com/ABC-123"));
        const filterController = new MagnetFilterController({ document, hostAdapter, settings, events, scope });
        filterController.start();
        const wsController = new NativeMagnetWorkspaceController({
            document, window, hostAdapter, route: "detail", settings, events, magnetService,
            ui: { jquery: $ }, diagnostics: { recordError: vi.fn() }, scope, magnetFilter: filterController,
        });
        expect(wsController.start()).toBe(true);

        const baseUpdatedCount = events.count("magnet-items-updated");
        const baseCarStateCount = events.count("car-state-changed");
        const disconnectSpy = vi.spyOn(MutationObserver.prototype, "disconnect");
        const busTable = document.querySelector("#magnet-table");

        for (let round = 1; round <= 3; round++) {
            await settings.set("magnetDisplayMode", "native-dialog");
            expect(disconnectSpy).toHaveBeenCalledTimes(round);
            expect(document.querySelectorAll("[data-jhs-native-magnet-workspace]")).toHaveLength(0);
            expect(busTable.hidden).toBe(false);
            expect(busTable.querySelectorAll(".jhs-magnet-score")).toHaveLength(1);

            await settings.set("magnetDisplayMode", "native-replace");
            expect(document.querySelectorAll("[data-jhs-native-magnet-workspace]")).toHaveLength(1);
            expect(busTable.hidden).toBe(true);
            expect(busTable.querySelectorAll(".jhs-magnet-score")).toHaveLength(0);
        }

        expect(events.count("magnet-items-updated")).toBe(baseUpdatedCount);
        expect(events.count("car-state-changed")).toBe(baseCarStateCount);

        // External sort setting change syncs sortBar aria-pressed state
        await settings.set("magnetSortMode", "date-asc");
        expect(document.querySelector('button[data-sort="date-asc"]').getAttribute("aria-pressed")).toBe("true");
        expect(document.querySelector('button[data-sort="quality"]').getAttribute("aria-pressed")).toBe("false");
    });
});
