// @ts-check
// @vitest-environment jsdom

import jqueryFactory from "jquery";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandRegistry } from "../src/app/command-registry.js";
import { DependencyContainer } from "../src/app/dependency-container.js";
import { FeatureRuntime } from "../src/app/feature-runtime.js";
import { PORT, SERVICE } from "../src/contracts/tokens.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { assessMagnetQuality } from "../src/core/magnet-quality.js";
import { DiagnosticsService } from "../src/services/diagnostics-service.js";
import fc2Workspace from "../src/features/detail/fc2-workspace-manifest.js";
import { Fc2WorkspaceService } from "../src/features/detail/fc2-workspace-service.js";
import {
    WHATSLINK_PREVIEW_STYLES,
    WHATSLINK_PREVIEW_STYLE_ID,
    acquireWhatsLinkPreviewStyles,
} from "../src/ui/detail/whatslink-preview-dialog.js";

const VALID_HASH_A = "a".repeat(40);
const VALID_HASH_B = "b".repeat(40);
const VALID_MAGNET_A = `magnet:?xt=urn:btih:${VALID_HASH_A}`;
const VALID_MAGNET_B = `magnet:?xt=urn:btih:${VALID_HASH_B}`;
const VALID_ED2K = "ed2k://|file|sample.mp4|1048576|0123456789abcdef0123456789abcdef|/";

/** @type {Array<() => void>} */
const cleanups = [];

afterEach(() => {
    while (cleanups.length) {
        cleanups.pop()?.();
    }
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

/**
 * Create a lightweight settings store backed by EventTarget.
 * @param {Record<string, any>} initial
 */
function createSettingsMock(initial = {}) {
    /** @type {Record<string, any>} */
    let current = { ...initial };
    const target = new EventTarget();
    return {
        snapshot: () => ({ ...current }),
        addEventListener: target.addEventListener.bind(target),
        removeEventListener: target.removeEventListener.bind(target),
        /** @param {Record<string, any>} patch */
        patch(patch) {
            current = { ...current, ...patch };
            target.dispatchEvent(new CustomEvent("settings.changed", { detail: { names: Object.keys(patch) } }));
        },
        set: vi.fn(async (/** @type {string} */ key, /** @type {any} */ value) => {
            current = { ...current, [key]: value };
            target.dispatchEvent(new CustomEvent("settings.changed", { detail: { names: [key] } }));
        }),
    };
}

/**
 * Create a controllable dialog mock compatible with openOwnedDialog.
 */
function createDialogMock() {
    let nextId = 1;
    /** @type {Array<Record<string, any>>} */
    const opened = [];
    const closed = /** @type {number[]} */ ([]);
    return {
        opened,
        closed,
        open: vi.fn((/** @type {Record<string, any>} */ opts) => {
            const id = nextId++;
            opened.push({ id, opts });
            opts.success?.(opts.root ?? null, id);
            return id;
        }),
        close: vi.fn((/** @type {number} */ id) => {
            closed.push(id);
            const entry = opened.find((item) => item.id === id);
            entry?.opts?.end?.();
        }),
    };
}

/**
 * Create a shared harness for mounting Fc2WorkspaceService in jsdom.
 * @param {{
 *   settings?: Record<string, any>,
 *   nativeMagnets?: Array<Record<string, any>>,
 *   preview?: ReturnType<typeof vi.fn>,
 *   dialog?: ReturnType<typeof createDialogMock>,
 * }} [options]
 */
function createWorkspaceHarness(options = {}) {
    const $ = /** @type {any} */ (jqueryFactory).fn ? jqueryFactory : jqueryFactory(window);
    vi.stubGlobal("$", $);

    const host = document.createElement("main");
    host.id = "host";
    document.body.appendChild(host);

    const featureScope = new LifecycleScope("fc2-test-feature");
    cleanups.push(() => featureScope.dispose());

    const settings = createSettingsMock({
        magnetDisplayMode: "native-replace",
        enable123Offline: true,
        enable115Offline: false,
        enableMagnetsFilter: "no",
        enableLoadScreenShot: "no",
        enableLoadOtherSite: "no",
        translateTitle: "no",
        enableWhatsLinkCheck: false,
        ...options.settings,
    });

    const dialog = options.dialog ?? createDialogMock();
    const preview = options.preview ?? vi.fn(() => new Promise(() => {}));
    const whatslink = { preview };
    const diagnostics = { recordError: vi.fn() };
    const notifications = { info: vi.fn(), error: vi.fn(), ok: vi.fn() };
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

    const nativeMagnets = options.nativeMagnets ?? [
        { hash: VALID_HASH_A, title: "FC2-123 1080P", hasHdTag: true, hasSubtitleTag: true, sizeMb: 2048, fileCount: 1, createdAt: "2026-12-01", seeders: 12 },
        { hash: VALID_HASH_B, title: "FC2-123 SD", hasHdTag: false, hasSubtitleTag: false, sizeMb: 512, fileCount: 1, createdAt: "2026-12-02", seeders: 3 },
    ];

    const listNative = vi.fn(async () => nativeMagnets);
    const aggregate = vi.fn(async (_input, opts = {}) => {
        const snap = {
            status: "done",
            keyword: "FC2-123",
            items: [
                {
                    key: `btih:${VALID_HASH_A}`,
                    protocol: "magnet",
                    magnet: VALID_MAGNET_A,
                    resource: VALID_MAGNET_A,
                    title: "AGG-MAGNET-A",
                    size: "2.0 GB",
                    seeders: 10,
                    sourceKey: "u9a9",
                    sourceLabel: "U9A9",
                },
                {
                    key: "ed2k:0123456789abcdef0123456789abcdef",
                    protocol: "ed2k",
                    magnet: VALID_ED2K,
                    resource: VALID_ED2K,
                    title: "AGG-ED2K-VALID",
                    size: "1.0 MB",
                    seeders: 1,
                    sourceKey: "u9a9",
                    sourceLabel: "U9A9",
                },
                {
                    key: "invalid:http",
                    protocol: "unknown",
                    magnet: "https://example.invalid/not-a-magnet",
                    resource: "https://example.invalid/not-a-magnet",
                    title: "AGG-INVALID-HTTP",
                    size: "1.0 MB",
                    sourceKey: "u9a9",
                    sourceLabel: "U9A9",
                },
            ],
            allItems: [],
            sourceStates: {},
        };
        opts.onUpdate?.(snap);
        return snap;
    });

    const magnet = {
        listNative,
        aggregate,
        retryFailedSources: vi.fn(async (snap) => snap),
        getResolvedBuiltInSources: () => [{ id: "u9a9", name: "U9A9", enabled: true }],
        seedNativeRows: vi.fn(),
        applyRules: (/** @type {any[]} */ items) => items,
        assess: assessMagnetQuality,
    };

    const noopEvents = {
        on: vi.fn(() => () => {}),
        emit: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
    };

    const service = new Fc2WorkspaceService({
        runtimeServices: {
            want: { session: async () => ({ revision: null, value: "" }) },
            movie: {
                detail: vi.fn(async () => ({ title: "FC2-123 Demo", carNum: "FC2-123", actors: [], imageUrls: [] })),
                sourceUrls: () => [],
            },
            magnet,
            dialog,
            whatslink,
            account: { want: null, webReview: null },
            credential: new EventTarget(),
            translation: { enabled: false },
            privacy: new EventTarget(),
            settings,
            storage: { read: vi.fn(async () => null), write: vi.fn(async () => {}) },
            screenshot: { isEnabled: () => false },
            review: { list: vi.fn(async () => []) },
            keywordRules: { getReviewKeywords: async () => [] },
            related: { list: vi.fn(async () => []) },
            state: { getState: vi.fn(async () => ({})), patch: vi.fn(async () => ({})), subscribe: vi.fn(() => () => {}) },
            events: noopEvents,
            ui: {
                jquery: $,
                openImageViewer: vi.fn(),
                setupEscClose: vi.fn(),
                releaseEscClose: vi.fn(),
                formatDate: (/** @type {any} */ value) => String(value || ""),
            },
            clipboard: { copyText: vi.fn(async () => true) },
            notifications,
            diagnostics,
            logger,
            offline: null,
            scope: () => Promise.resolve(featureScope),
        },
        readMagnetHub: () => null,
        readExternalSites: () => null,
        readCatalog: () => null,
    });

    return { $, host, service, settings, dialog, whatslink, preview, listNative, aggregate, featureScope, diagnostics, notifications, logger };
}

/** Flush microtasks for async render pipelines. */
async function flushMicrotasks(rounds = 6) {
    for (let i = 0; i < rounds; i += 1) {
        await Promise.resolve();
    }
}

describe("fc2-workspace-manifest WhatsLink wiring", () => {
    it("declares SERVICE.whatslink in requires and shares ref-counted preview styles without Duplicate style", async () => {
        expect(fc2Workspace.requires).toContain(SERVICE.whatslink);
        expect(fc2Workspace.optionalRequires).toEqual([SERVICE.offline]);

        /** @type {Map<string, { css: string, release: ReturnType<typeof vi.fn> }>} */
        const registered = new Map();
        const style = {
            register: vi.fn((/** @type {string} */ id, /** @type {string} */ css) => {
                if (registered.has(id)) {
                    throw new Error(`Duplicate style: ${id}`);
                }
                const release = vi.fn(() => {
                    registered.delete(id);
                });
                registered.set(id, { css, release });
                return release;
            }),
        };

        // Simulate another Feature holding the same WhatsLink preview style key beforehand.
        const externalRelease = acquireWhatsLinkPreviewStyles(style, document);
        cleanups.push(externalRelease);

        const whatslink = { preview: vi.fn() };
        const container = new DependencyContainer()
            .register(PORT.style, style)
            .register(SERVICE.movie, {})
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
            .register(SERVICE.events, {})
            .register(SERVICE.domUi, {})
            .register(SERVICE.clipboard, {})
            .register(SERVICE.notifications, {})
            .register(SERVICE.clog, { warn: vi.fn(), error: vi.fn() })
            .register(SERVICE.whatslink, whatslink)
            .register(SERVICE.offline, { receipts: { read: vi.fn() } });

        const runtime = new FeatureRuntime({
            container,
            commands: new CommandRegistry(),
            diagnostics: new DiagnosticsService(),
            site: "javdb",
            route: "list",
        });
        runtime.register(fc2Workspace);
        await runtime.start();

        const service = runtime.runtimeLookup.getBean("Fc2Plugin");
        expect(service.getRuntimeService("whatslink")).toBe(whatslink);

        const whatslinkRegCalls = style.register.mock.calls.filter(([id]) => id === WHATSLINK_PREVIEW_STYLE_ID);
        expect(whatslinkRegCalls).toHaveLength(1);
        expect(whatslinkRegCalls[0][1]).toBe(WHATSLINK_PREVIEW_STYLES);

        const previewEntry = registered.get(WHATSLINK_PREVIEW_STYLE_ID);
        const fc2Entry = registered.get("jhs-fc2-workspace-feature");
        expect(previewEntry).toBeDefined();
        expect(fc2Entry).toBeDefined();

        // Disposing fc2-workspace alone must keep shared style alive while external holder remains.
        const active = await runtime.activate("fc2-workspace");
        active.dispose();
        expect(fc2Entry?.release).toHaveBeenCalledOnce();
        expect(previewEntry?.release).not.toHaveBeenCalled();

        // Releasing the last holder unloads the shared style.
        externalRelease();
        expect(previewEntry?.release).toHaveBeenCalledOnce();
    });

    it("does not throw when global document is undefined during activate", async () => {
        const originalDocument = globalThis.document;
        vi.stubGlobal("document", undefined);
        try {
            const style = { register: vi.fn(() => vi.fn()) };
            const container = new DependencyContainer()
                .register(PORT.style, style)
                .register(SERVICE.movie, {})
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
                .register(SERVICE.events, {})
                .register(SERVICE.domUi, {})
                .register(SERVICE.clipboard, {})
                .register(SERVICE.notifications, {})
                .register(SERVICE.clog, { warn: vi.fn(), error: vi.fn() })
                .register(SERVICE.whatslink, { preview: vi.fn() })
                .register(SERVICE.offline, { receipts: { read: vi.fn() } });

            const runtime = new FeatureRuntime({
                container,
                commands: new CommandRegistry(),
                diagnostics: new DiagnosticsService(),
                site: "javdb",
                route: "list",
            });
            runtime.register(fc2Workspace);
            await expect(runtime.start()).resolves.toBeUndefined();
            expect(style.register.mock.calls.some(([id]) => id === WHATSLINK_PREVIEW_STYLE_ID)).toBe(false);
        } finally {
            vi.stubGlobal("document", originalDocument);
        }
    });
});

describe("FC2 owned detail WhatsLink entry", () => {
    it("renders and hot-toggles preview buttons in native-replace dual-tab mode without refetching", async () => {
        /** @type {AbortSignal | undefined} */
        let activeSignal;
        const preview = vi.fn((_rawLink, opts) => {
            activeSignal = opts?.signal;
            return new Promise(() => {});
        });
        const { host, service, settings, dialog, listNative, aggregate } = createWorkspaceHarness({
            settings: { magnetDisplayMode: "native-replace", enableWhatsLinkCheck: false },
            preview,
        });

        const context = service.mountFc2Detail(host, {
            movieId: "movie-123",
            carNum: "FC2-123",
            url: "https://javdb.com/v/movie-123",
            source: "fc2",
            mode: "page",
        });
        cleanups.push(() => context.destroy());

        await flushMicrotasks(12);
        const ws = context.magnetWorkspace;
        expect(ws).toBeTruthy();
        if (!ws) return;

        // Default false: zero buttons and controller not eagerly created (P3-2).
        expect(host.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);
        expect(context.whatslinkPreview).toBeFalsy();
        const listCallsBeforeToggle = listNative.mock.calls.length;

        // Hot toggle true -> buttons appear immediately via refreshExtraActions().
        const refreshSpy = vi.spyOn(ws, "refreshExtraActions");
        settings.patch({ enableWhatsLinkCheck: true });
        expect(refreshSpy).toHaveBeenCalledOnce();

        const nativeBtns = host.querySelectorAll(".jhs-magnet-ws__native-pane .jhs-whatslink-btn");
        expect(nativeBtns).toHaveLength(2);
        expect(nativeBtns[0].textContent).toBe("验车");

        // Switch to aggregate tab and verify supported magnet + ed2k render, invalid link does not.
        const aggTab = /** @type {HTMLButtonElement | null} */ (host.querySelector('[data-tab="aggregate"]'));
        aggTab?.click();
        await ws.whenReady();
        await flushMicrotasks(6);
        const aggRows = [...host.querySelectorAll(".jhs-magnet-ws__agg-pane .magnet-result")];
        expect(aggRows.length).toBeGreaterThanOrEqual(2);
        expect(host.querySelectorAll(".jhs-magnet-ws__agg-pane .jhs-whatslink-btn")).toHaveLength(2);
        const invalidAggRow = aggRows.find((row) => row.textContent?.includes("AGG-INVALID-HTTP"));
        expect(invalidAggRow).toBeDefined();
        expect(invalidAggRow?.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);
        expect(aggregate).toHaveBeenCalledTimes(1);

        // Clicking ed2k button in aggregate tab triggers whatslink.preview with raw ed2k link.
        const ed2kAggRow = aggRows.find((row) => row.textContent?.includes("AGG-ED2K-VALID"));
        expect(ed2kAggRow).toBeDefined();
        const ed2kBtn = /** @type {HTMLButtonElement | null} */ (ed2kAggRow?.querySelector(".jhs-whatslink-btn") ?? null);
        expect(ed2kBtn).not.toBeNull();
        ed2kBtn?.click();
        await flushMicrotasks(4);
        expect(preview).toHaveBeenCalledWith(VALID_ED2K, expect.objectContaining({ signal: expect.any(AbortSignal) }));

        // Clicking native magnet button opens preview dialog and triggers whatslink.preview.
        /** @type {HTMLButtonElement} */ (nativeBtns[0]).click();
        await flushMicrotasks(4);
        expect(dialog.open).toHaveBeenCalledTimes(2);
        expect(preview).toHaveBeenCalledWith(
            `magnet:?xt=urn:btih:${VALID_HASH_A.toUpperCase()}`,
            expect.objectContaining({ signal: expect.any(AbortSignal) }),
        );
        expect(activeSignal?.aborted).toBe(false);

        // Hot toggle false -> removes all buttons, aborts active request, and does not refetch.
        settings.patch({ enableWhatsLinkCheck: false });
        expect(host.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);
        expect(activeSignal?.aborted).toBe(true);
        expect(listNative.mock.calls.length).toBe(listCallsBeforeToggle);
        expect(aggregate).toHaveBeenCalledTimes(1);
    });

    it("aborts active preview request when parentScope disposes", async () => {
        /** @type {AbortSignal | undefined} */
        let activeSignal;
        const preview = vi.fn((_rawLink, opts) => {
            activeSignal = opts?.signal;
            return new Promise(() => {});
        });
        const { host, service, featureScope } = createWorkspaceHarness({
            settings: { magnetDisplayMode: "native-replace", enableWhatsLinkCheck: true },
            preview,
        });

        const context = service.mountFc2Detail(host, {
            movieId: "movie-123",
            carNum: "FC2-123",
            url: "https://javdb.com/v/movie-123",
            source: "fc2",
            mode: "page",
        });
        cleanups.push(() => context.destroy());

        await flushMicrotasks(12);
        const btn = /** @type {HTMLButtonElement | null} */ (host.querySelector(".jhs-magnet-ws__native-pane .jhs-whatslink-btn"));
        expect(btn).not.toBeNull();
        btn?.click();
        await flushMicrotasks(4);
        expect(activeSignal?.aborted).toBe(false);

        featureScope.dispose();
        expect(activeSignal?.aborted).toBe(true);
    });

    it("catches preview open rejections without unhandledRejection and logs redacted diagnostics in both modes", async () => {
        /** @type {unknown[]} */
        const unhandled = [];
        const onUnhandled = (/** @type {unknown} */ reason) => {
            unhandled.push(reason);
        };
        process.on("unhandledRejection", onUnhandled);
        cleanups.push(() => process.off("unhandledRejection", onUnhandled));

        const dirtyLink = `magnet:?xt=urn:btih:${VALID_HASH_A}&dn=SecretMovieName&tr=https%3A%2F%2Ftracker.private%2Fannounce`;
        const failingDialog = createDialogMock();
        failingDialog.open.mockImplementation(() => {
            throw new Error(`dialog failed for ${dirtyLink}`);
        });

        // 1) native-replace + dialog.open throw
        const replaceEnv = createWorkspaceHarness({
            settings: { magnetDisplayMode: "native-replace", enableWhatsLinkCheck: true },
            dialog: failingDialog,
        });
        const replaceCtx = replaceEnv.service.mountFc2Detail(replaceEnv.host, {
            movieId: "movie-123",
            carNum: "FC2-123",
            url: "https://javdb.com/v/movie-123",
            source: "fc2",
            mode: "page",
        });
        cleanups.push(() => replaceCtx.destroy());
        await flushMicrotasks(12);
        const replaceBtn = /** @type {HTMLButtonElement | null} */ (replaceEnv.host.querySelector(".jhs-magnet-ws__native-pane .jhs-whatslink-btn"));
        expect(replaceBtn).not.toBeNull();
        replaceBtn?.click();
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(unhandled).toHaveLength(0);
        expect(replaceEnv.notifications.error).toHaveBeenCalledWith("验车预览打开失败，请重试");
        expect(replaceEnv.diagnostics.recordError).toHaveBeenCalledOnce();
        const replaceSummary = replaceEnv.diagnostics.recordError.mock.calls[0][0];
        expect(replaceSummary).toEqual({ source: "fc2-whatslink-entry", code: "Error" });
        const replaceSerialized = JSON.stringify(replaceSummary);
        expect(replaceSerialized).not.toContain("SecretMovieName");
        expect(replaceSerialized).not.toContain("dn=");
        expect(replaceSerialized).not.toContain("tr=");
        expect(replaceSerialized).not.toContain("magnet:");

        // 2) native-dialog + dialog.open throw
        const nativeDialogFailEnv = createWorkspaceHarness({
            settings: { magnetDisplayMode: "native-dialog", enableWhatsLinkCheck: true },
            dialog: failingDialog,
        });
        const nativeFailCtx = nativeDialogFailEnv.service.mountFc2Detail(nativeDialogFailEnv.host, {
            movieId: "movie-123",
            carNum: "FC2-123",
            url: "https://javdb.com/v/movie-123",
            source: "fc2",
            mode: "page",
        });
        cleanups.push(() => nativeFailCtx.destroy());
        await flushMicrotasks(12);
        const nativeFailBtn = /** @type {HTMLButtonElement | null} */ (nativeDialogFailEnv.host.querySelector(".jhs-fc2-magnet-item .jhs-whatslink-btn"));
        expect(nativeFailBtn).not.toBeNull();
        nativeFailBtn?.click();
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(unhandled).toHaveLength(0);
        expect(nativeDialogFailEnv.notifications.error).toHaveBeenCalledWith("验车预览打开失败，请重试");
        expect(nativeDialogFailEnv.diagnostics.recordError).toHaveBeenCalledOnce();
        expect(nativeDialogFailEnv.diagnostics.recordError.mock.calls[0][0]).toEqual({ source: "fc2-whatslink-entry", code: "Error" });

        // 3) native-dialog + missing Viewer constructor when screenshots return
        const prevViewer = /** @type {any} */ (globalThis).Viewer;
        vi.stubGlobal("Viewer", undefined);
        try {
            const viewerFailEnv = createWorkspaceHarness({
                settings: { magnetDisplayMode: "native-dialog", enableWhatsLinkCheck: true },
                preview: vi.fn(async () => ({
                    result: {
                        status: "screenshots",
                        indexed: true,
                        protocol: "magnet",
                        cacheKey: `btih:${VALID_HASH_A}`,
                        shortHash: VALID_HASH_A.slice(0, 8),
                        type: "VIDEO",
                        fileType: "video",
                        fileTypeLabel: "视频",
                        name: "SecretMovieName",
                        size: 1024,
                        count: 1,
                        screenshots: [{ url: "https://img.example.test/1.jpg", time: 10 }],
                    },
                })),
            });
            const viewerFailCtx = viewerFailEnv.service.mountFc2Detail(viewerFailEnv.host, {
                movieId: "movie-123",
                carNum: "FC2-123",
                url: "https://javdb.com/v/movie-123",
                source: "fc2",
                mode: "page",
            });
            cleanups.push(() => viewerFailCtx.destroy());
            await flushMicrotasks(12);
            const viewerFailBtn = /** @type {HTMLButtonElement | null} */ (viewerFailEnv.host.querySelector(".jhs-fc2-magnet-item .jhs-whatslink-btn"));
            expect(viewerFailBtn).not.toBeNull();
            viewerFailBtn?.click();
            await new Promise((resolve) => setTimeout(resolve, 20));

            expect(unhandled).toHaveLength(0);
            expect(viewerFailEnv.notifications.error).toHaveBeenCalledWith("验车预览打开失败，请重试");
            expect(viewerFailEnv.diagnostics.recordError).toHaveBeenCalledOnce();
            expect(viewerFailEnv.diagnostics.recordError.mock.calls[0][0]).toEqual({ source: "fc2-whatslink-entry", code: "TypeError" });
        } finally {
            vi.stubGlobal("Viewer", prevViewer);
        }
    });

    it("injects idempotent preview buttons between copy and offline in native-dialog fallback mode", async () => {
        /** @type {AbortSignal | undefined} */
        let activeSignal;
        const preview = vi.fn((_rawLink, opts) => {
            activeSignal = opts?.signal;
            return new Promise(() => {});
        });
        const { host, service, settings, dialog } = createWorkspaceHarness({
            settings: { magnetDisplayMode: "native-dialog", enableWhatsLinkCheck: false, enable123Offline: true },
            nativeMagnets: [
                { hash: VALID_HASH_A, title: "FC2-123 VALID", hasHdTag: true, hasSubtitleTag: true, sizeMb: 1024, fileCount: 1, createdAt: "2026-12-01", seeders: 10 },
                { hash: VALID_HASH_B, title: "FC2-123 NO-OFFLINE", hasHdTag: false, hasSubtitleTag: false, sizeMb: 512, fileCount: 1, createdAt: "2026-12-02", seeders: 5 },
            ],
            preview,
        });

        const context = service.mountFc2Detail(host, {
            movieId: "movie-123",
            carNum: "FC2-123",
            url: "https://javdb.com/v/movie-123",
            source: "fc2",
            mode: "page",
        });
        cleanups.push(() => context.destroy());

        await flushMicrotasks(12);
        const rows = [...host.querySelectorAll(".jhs-fc2-magnet-item")];
        expect(rows).toHaveLength(2);
        expect(host.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);

        // Remove offline button from row 2 and append an invalid fallback row.
        rows[1].querySelector(".jhs-offline-btn")?.remove();
        const invalidRow = document.createElement("div");
        invalidRow.className = "jhs-fc2-magnet-item";
        const invalidActions = document.createElement("div");
        invalidActions.className = "jhs-toolbar";
        const invalidCopy = document.createElement("button");
        invalidCopy.type = "button";
        invalidCopy.setAttribute("data-jhs-copy-magnet", "https://example.invalid/bad");
        invalidCopy.textContent = "复制";
        invalidActions.appendChild(invalidCopy);
        invalidRow.appendChild(invalidActions);
        rows[1].parentElement?.appendChild(invalidRow);

        // Hot toggle true -> row 1 placed between copy & offline; row 2 right after copy; invalid row skipped.
        settings.patch({ enableWhatsLinkCheck: true });

        const row1Actions = [...rows[0].querySelectorAll(".jhs-toolbar > button")];
        expect(row1Actions[0].hasAttribute("data-jhs-copy-magnet")).toBe(true);
        expect(row1Actions[1].classList.contains("jhs-whatslink-btn")).toBe(true);
        expect(row1Actions[2].classList.contains("jhs-offline-btn")).toBe(true);

        const row2Actions = [...rows[1].querySelectorAll(".jhs-toolbar > button")];
        expect(row2Actions[0].hasAttribute("data-jhs-copy-magnet")).toBe(true);
        expect(row2Actions[1].classList.contains("jhs-whatslink-btn")).toBe(true);

        expect(invalidRow.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);

        // Idempotency: re-running sync does not duplicate buttons.
        context.syncWhatsLinkNativeRows?.();
        context.syncWhatsLinkNativeRows?.();
        expect(rows[0].querySelectorAll(".jhs-whatslink-btn")).toHaveLength(1);
        expect(rows[1].querySelectorAll(".jhs-whatslink-btn")).toHaveLength(1);

        // Click triggers preview open.
        /** @type {HTMLButtonElement} */ (row1Actions[1]).click();
        await flushMicrotasks(4);
        expect(dialog.open).toHaveBeenCalledOnce();
        expect(preview).toHaveBeenCalledWith(
            `magnet:?xt=urn:btih:${VALID_HASH_A.toUpperCase()}`,
            expect.objectContaining({ signal: expect.any(AbortSignal) }),
        );
        expect(activeSignal?.aborted).toBe(false);

        // Hot toggle false -> removes all buttons and aborts active request.
        settings.patch({ enableWhatsLinkCheck: false });
        expect(host.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);
        expect(activeSignal?.aborted).toBe(true);

        // Guard: syncWhatsLinkNativeRows no-ops once context is destroyed (P3-4).
        context.destroy();
        settings.patch({ enableWhatsLinkCheck: true });
        service.syncWhatsLinkNativeRows(context);
        expect(host.querySelectorAll(".jhs-whatslink-btn")).toHaveLength(0);
    });
});
