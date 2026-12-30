import { webcrypto } from "node:crypto";
import jqueryFactory from "jquery";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PORT, SERVICE } from "../src/contracts/tokens.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import externalBridgeManifest from "../src/features/external-bridge/manifest.js";
import { UnifiedOfflineController } from "../src/features/external-bridge/unified-offline-controller.js";
import { Fc2CatalogController } from "../src/features/external-bridge/fc2-catalog-controller.js";
import { createFc2DetailContext, createFc2DetailShell } from "../src/ui/detail/fc2-detail-workspace.js";

const MAGNET_SSIS = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567";
const MAGNET_FC2 = "magnet:?xt=urn:btih:fedcba9876543210fedcba9876543210fedcba98";

const cleanups = [];
afterEach(() => {
    while (cleanups.length) {
        const fn = cleanups.pop();
        fn();
    }
});

function createHarness(overrides = {}) {
    const dom = new JSDOM('<div class="detail"><button type="button" class="jhs-offline-btn">离线</button></div>', { url: "https://javdb.example/v/ssis-001" });
    Object.defineProperty(dom.window, "crypto", { value: webcrypto });
    dom.window.TextEncoder = TextEncoder;
    const $ = jqueryFactory(dom.window);
    const scope = new LifecycleScope("test:unified-offline-organize");

    const settingsState = {
        enable115Offline: true,
        enable123Offline: false,
        offlineProviderMode: "115",
        enable115OfflineOrganize: true,
        enable115OfflineAutoOrganize: false,
        oneOneFiveOfflineDirTemplate: "云下载/${actor}",
        oneOneFiveOfflineFolderTemplate: "${code}${suffix}",
        enable115OfflineFlatten: false,
        oneOneFiveOfflineMinSizeMb: 150,
        oneOneFiveRenameTemplate: "",
        oneOneFiveOfflineFolderId: "5193736",
        needClosePage: "no",
        ...overrides.settings,
    };
    const settingsTarget = new dom.window.EventTarget();
    const settings = Object.assign(settingsTarget, {
        snapshot: () => ({ ...settingsState }),
    });

    const lockCalls = [];
    const locks = {
        request: vi.fn(async (name, opts, fn) => {
            const cb = typeof opts === "function" ? opts : fn;
            const lockOpts = typeof opts === "function" ? undefined : opts;
            lockCalls.push({ name, opts: lockOpts });
            return cb({});
        }),
    };
    Object.defineProperty(dom.window.navigator, "locks", { value: locks, configurable: true });

    const offline = {
        getIntegrationHomeUrl: vi.fn((id) => (id === "pan123" ? "https://www.123pan.com" : "https://115.com")),
        getAccountIdentity: vi.fn(async () => ({ accountId: "10086" })),
        ensureFolderPath: vi.fn(async (_id, dirPath) => ({
            folderId: "888001",
            path: dirPath.startsWith("/") ? dirPath : `/${dirPath}`,
            created: false,
            exists: true,
        })),
        listDirectory: vi.fn(async () => ({ items: [], total: 0, hasMore: false, nextOffset: 0, path: "/云下载/三上悠亜" })),
        submitWithIntegration: vi.fn(async () => ({ success: true, taskId: "task-115-001" })),
        ...overrides.offline,
    };

    const organize = overrides.organize === null ? null : {
        enqueue: vi.fn(async (input) => ({ id: "org_1", ...input })),
        ...overrides.organize,
    };

    const movie = overrides.movie === null ? null : {
        resolve: vi.fn(async ({ carNum }) => ({ carNum, movieId: "m-1", providerId: "javdb" })),
        detail: vi.fn(async () => ({
            carNum: "SSIS-001",
            movieId: "m-1",
            providerId: "javdb",
            title: "SSIS-001 API 标题",
            actors: [{ id: "a1", name: "三上悠亜", gender: 0 }],
            releaseDate: "2024-05-01",
            maker: "S1",
            series: "标准系列",
            tags: ["单体作品", "美少女"],
            coverUrl: "https://cdn.example/cover.jpg",
        })),
        ...overrides.movie,
    };

    const translation = overrides.translation === undefined ? null : overrides.translation;

    const hostAdapter = {
        site: "javdb",
        locateListItems: () => [],
        readMovieInfo: vi.fn(() => ({
            carNum: "SSIS-001",
            title: "SSIS-001 页面标题",
            actress: "三上悠亜",
            actors: "",
            publishTime: "2024-05-01",
            maker: "S1",
            series: "页面系列",
            tags: ["单体作品"],
        })),
        ...overrides.hostAdapter,
    };

    const notifications = { ok: vi.fn(), error: vi.fn(), info: vi.fn() };
    const diagnostics = { recordError: vi.fn() };
    const state = {
        appendOfflineHistory: vi.fn(async () => {}),
        patch: vi.fn(async () => {}),
        getState: vi.fn(async () => ({ stateFlags: { downloaded: true } })),
    };

    const events = { on: vi.fn(() => () => {}), emit: vi.fn(), ...overrides.events };
    const controller = new UnifiedOfflineController({
        window: dom.window,
        document: dom.window.document,
        route: overrides.route ?? "detail",
        site: overrides.site ?? "javdb",
        hostAdapter,
        offline,
        organize,
        actorFolders: overrides.actorFolders,
        folderPins: overrides.folderPins,
        movie,
        translation,
        submissionReceipts: overrides.submissionReceipts,
        resolveActorFolderRoute: overrides.resolveActorFolderRoute,
        dialog: overrides.dialog ?? { open: vi.fn(() => 1), close: vi.fn() },
        state,
        settings,
        styles: { register: vi.fn(() => () => {}) },
        events,
        pan123Credential: { getStoredToken: vi.fn(async () => "pan123-token") },
        ui: { jquery: $, confirm: vi.fn(), closePage: vi.fn(async () => true), getOwningLayerIndex: () => null },
        notifications,
        diagnostics,
        scope,
    });
    controller.start();
    cleanups.push(() => {
        scope.dispose();
        dom.window.close();
    });

    return {
        $,
        button: $(".jhs-offline-btn"),
        controller,
        diagnostics,
        dom,
        events,
        hostAdapter,
        lockCalls,
        locks,
        movie,
        notifications,
        offline,
        organize,
        scope,
        settings,
        settingsState,
        state,
    };
}

describe("unified offline organize wiring", () => {
    it("resolves 4-tier target folder priority: ActorFolders > DirTemplate > FixedFolderId > Root", async () => {
        // Tier 1: ActorFolders explicit seam overrides dir template & fixed folderId (read-only hit -> pendingTargetDirPath: "")
        const actorHook = vi.fn(async () => ({ folderPath: "专属演员/三上悠亜" }));
        const t1 = createHarness({ resolveActorFolderRoute: actorHook });
        t1.offline.ensureFolderPath.mockResolvedValueOnce({ folderId: "999001", path: "/专属演员/三上悠亜", created: false, exists: true });
        await t1.controller.submitResource({}, MAGNET_SSIS, t1.button);
        expect(actorHook).toHaveBeenCalledWith(expect.objectContaining({
            carNum: "SSIS-001",
            accountId: "10086",
            route: "detail",
            site: "javdb",
        }));
        expect(t1.offline.ensureFolderPath).toHaveBeenCalledWith("one115", "专属演员/三上悠亜", expect.objectContaining({
            create: false,
            expectedAccountId: "10086",
        }));
        expect(t1.offline.ensureFolderPath.mock.calls.some((call) => call[2]?.create === true)).toBe(false);
        expect(t1.offline.submitWithIntegration).toHaveBeenCalledWith("one115", MAGNET_SSIS, expect.objectContaining({
            folderId: "999001",
            expectedAccountId: "10086",
        }));
        expect(t1.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            targetFolderId: "999001",
            targetFolderPath: "/专属演员/三上悠亜",
            pendingTargetDirPath: "",
        }));

        // Tier 1b: ActorFolders explicit numeric folderId bypasses read-only folder probing and emits pendingTargetDirPath: ""
        const t1Id = createHarness({ resolveActorFolderRoute: async () => ({ folderId: "999002", folderPath: "/专属演员/三上悠亜" }) });
        await t1Id.controller.submitResource({}, MAGNET_SSIS, t1Id.button);
        expect(t1Id.offline.ensureFolderPath).not.toHaveBeenCalled();
        expect(t1Id.offline.submitWithIntegration).toHaveBeenCalledWith("one115", MAGNET_SSIS, expect.objectContaining({
            folderId: "999002",
            expectedAccountId: "10086",
        }));
        expect(t1Id.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            targetFolderId: "999002",
            targetFolderPath: "/专属演员/三上悠亜",
            pendingTargetDirPath: "",
        }));

        // Tier 2: Dir template with cascade fallback using read-only probing when ActorFolders returns null
        const t2 = createHarness({
            resolveActorFolderRoute: async () => null,
            settings: { oneOneFiveOfflineDirTemplate: "云下载/片商/${maker}/女优/${actor}" },
            hostAdapter: {
                site: "javdb",
                locateListItems: () => [],
                readMovieInfo: () => ({ carNum: "SSIS-001", title: "Demo", actress: "", actors: "", publishTime: "2024-01-01", maker: "S1", series: "" }),
            },
            movie: null,
        });
        await t2.controller.submitResource({}, MAGNET_SSIS, t2.button);
        // Empty ${actor} cascades away "女优" static segment
        expect(t2.offline.ensureFolderPath).toHaveBeenCalledWith("one115", "云下载/片商/S1", expect.objectContaining({
            create: false,
            expectedAccountId: "10086",
        }));
        expect(t2.offline.ensureFolderPath.mock.calls.some((call) => call[2]?.create === true)).toBe(false);
        expect(t2.lockCalls.some((call) => call.name.includes("jhs_one115_dir_v1:"))).toBe(false);
        expect(t2.offline.submitWithIntegration).toHaveBeenCalledWith("one115", MAGNET_SSIS, expect.objectContaining({
            folderId: "888001",
        }));
        expect(t2.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            targetFolderId: "888001",
            pendingTargetDirPath: "",
        }));

        // Tier 2b: FC2 strips template variables when rendering dir path
        const t2Fc2 = createHarness({
            settings: { oneOneFiveOfflineDirTemplate: "云下载/${actor}" },
            hostAdapter: {
                site: "javdb",
                locateListItems: () => [],
                readMovieInfo: () => ({ carNum: "FC2-PPV-1234567", title: "FC2 Demo", actress: "素人", publishTime: "2024-02-02" }),
            },
        });
        await t2Fc2.controller.submitResource({}, MAGNET_FC2, t2Fc2.button);
        expect(t2Fc2.offline.ensureFolderPath).toHaveBeenCalledWith("one115", "云下载", expect.objectContaining({ create: false }));
        expect(t2Fc2.movie.resolve).not.toHaveBeenCalled();

        // Tier 3: Falls back to fixed oneOneFiveOfflineFolderId on non-fatal probe error and preserves pendingTargetDirPath when organize is enabled
        const t3 = createHarness({ settings: { oneOneFiveOfflineFolderId: "5193736" } });
        t3.offline.ensureFolderPath.mockRejectedValueOnce(new Error("transient probe error"));
        await t3.controller.submitResource({}, MAGNET_SSIS, t3.button);
        expect(t3.diagnostics.recordError).toHaveBeenCalledWith(expect.objectContaining({ source: "offline-ensure-folder" }));
        expect(t3.offline.submitWithIntegration).toHaveBeenCalledWith("one115", MAGNET_SSIS, expect.objectContaining({
            folderId: "5193736",
        }));
        expect(t3.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            targetFolderId: "5193736",
            pendingTargetDirPath: "云下载/三上悠亜",
        }));

        // Tier 4: Falls back to root "0" (omitting folderId on submit) when fixed folderId is also empty
        const t4 = createHarness({ settings: { oneOneFiveOfflineFolderId: "", oneOneFiveOfflineDirTemplate: "" } });
        await t4.controller.submitResource({}, MAGNET_SSIS, t4.button);
        expect(t4.offline.submitWithIntegration.mock.calls[0][2]).not.toHaveProperty("folderId");
        expect(t4.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            targetFolderId: "0",
            pendingTargetDirPath: "",
        }));

        // Non-115 provider (pan123) is completely unaffected
        const t123 = createHarness({
            settings: { enable115Offline: false, enable123Offline: true, offlineProviderMode: "123", enable115OfflineOrganize: true },
        });
        await t123.controller.submitResource({}, MAGNET_SSIS, t123.button);
        expect(t123.offline.ensureFolderPath).not.toHaveBeenCalled();
        expect(t123.offline.listDirectory).not.toHaveBeenCalled();
        expect(t123.organize.enqueue).not.toHaveBeenCalled();
        expect(t123.offline.submitWithIntegration).toHaveBeenCalledWith("pan123", MAGNET_SSIS, expect.any(Object));
    });

    it("collects page metadata without calling movie when all template-referenced fields are present", async () => {
        const h = createHarness({
            settings: {
                oneOneFiveOfflineDirTemplate: "云下载/${maker}/${actor}",
                oneOneFiveOfflineFolderTemplate: "${code} ${series}",
                oneOneFiveRenameTemplate: "${code} ${title}",
            },
        });

        await h.controller.submitResource({}, MAGNET_SSIS, h.button);

        expect(h.movie.resolve).not.toHaveBeenCalled();
        expect(h.movie.detail).not.toHaveBeenCalled();
        expect(h.offline.ensureFolderPath).toHaveBeenCalledWith("one115", "云下载/S1/三上悠亜", expect.any(Object));
        expect(h.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            meta: expect.objectContaining({
                code: "SSIS-001",
                carNum: "SSIS-001",
                title: "SSIS-001 页面标题",
                actor: "三上悠亜",
                actors: ["三上悠亜"],
                maker: "S1",
                series: "页面系列",
                tags: ["单体作品"],
                date: "2024-05-01",
                year: "2024",
                metaSource: "page",
            }),
        }));
    });

    it("enriches missing template fields on demand via movie service while preserving page fields", async () => {
        const h = createHarness({
            settings: {
                oneOneFiveOfflineDirTemplate: "云下载/${maker}/${series}",
                oneOneFiveOfflineFolderTemplate: "${code}${suffix}",
                oneOneFiveRenameTemplate: "${code} ${title}",
            },
            hostAdapter: {
                site: "javbus",
                locateListItems: () => [],
                readMovieInfo: () => ({
                    carNum: "SSIS-001",
                    title: "页面优先标题",
                    actress: "三上悠亜",
                    actors: "",
                    publishTime: "2024-05-01",
                    maker: "",
                    series: "",
                    tags: [],
                }),
            },
        });

        await h.controller.submitResource({}, MAGNET_SSIS, h.button);

        expect(h.movie.resolve).toHaveBeenCalledWith({ carNum: "SSIS-001" }, { scope: h.scope });
        expect(h.movie.detail).toHaveBeenCalledWith({ carNum: "SSIS-001", movieId: "m-1", providerId: "javdb" }, { scope: h.scope });
        expect(h.offline.ensureFolderPath).toHaveBeenCalledWith("one115", "云下载/S1/标准系列", expect.any(Object));
        const enqueued = h.organize.enqueue.mock.calls[0][0];
        expect(enqueued.meta).toMatchObject({
            title: "页面优先标题",
            maker: "S1",
            series: "标准系列",
            coverUrl: "https://cdn.example/cover.jpg",
            metaSource: "page+javdb",
        });
        expect(enqueued.meta).not.toHaveProperty("token");
        expect(enqueued.meta).not.toHaveProperty("cookie");
    });

    it("skips movie enrichment when template only uses code/suffix, and degrades on movie errors", async () => {
        // Template doesn't reference missing metadata -> 0 movie calls
        const noNeed = createHarness({
            settings: {
                oneOneFiveOfflineDirTemplate: "云下载",
                oneOneFiveOfflineFolderTemplate: "${code}${suffix}",
                oneOneFiveRenameTemplate: "${code}${suffix}",
            },
            hostAdapter: {
                site: "javdb",
                locateListItems: () => [],
                readMovieInfo: () => ({ carNum: "SSIS-001", title: "", actress: "", publishTime: "", maker: "", series: "" }),
            },
        });
        await noNeed.controller.submitResource({}, MAGNET_SSIS, noNeed.button);
        expect(noNeed.movie.resolve).not.toHaveBeenCalled();
        expect(noNeed.movie.detail).not.toHaveBeenCalled();
        expect(noNeed.organize.enqueue.mock.calls[0][0].meta.metaSource).toBe("none");

        // movie service throws -> record error and still submit offline
        const failing = createHarness({
            settings: {
                oneOneFiveOfflineDirTemplate: "云下载/${maker}",
                oneOneFiveOfflineFolderTemplate: "${code}",
                oneOneFiveRenameTemplate: "",
            },
            hostAdapter: {
                site: "javdb",
                locateListItems: () => [],
                readMovieInfo: () => ({ carNum: "SSIS-001", title: "", actress: "", publishTime: "", maker: "", series: "" }),
            },
            movie: {
                resolve: vi.fn(async () => { throw new Error("javdb lookup failed"); }),
                detail: vi.fn(),
            },
        });
        await failing.controller.submitResource({}, MAGNET_SSIS, failing.button);
        expect(failing.diagnostics.recordError).toHaveBeenCalledWith(expect.objectContaining({ source: "offline-meta-enrich" }));
        expect(failing.offline.submitWithIntegration).toHaveBeenCalledOnce();
        expect(failing.organize.enqueue).toHaveBeenCalledOnce();
    });

    it("captures paginated beforeIds and up to 3 same-code beforeFolderIds before submitting, and passes exact enqueue fields", async () => {
        const h = createHarness({
            settings: {
                enable115OfflineAutoOrganize: true,
                enable115OfflineFlatten: true,
                oneOneFiveOfflineMinSizeMb: 200,
                oneOneFiveOfflineDirTemplate: "云下载/${actor}",
                oneOneFiveOfflineFolderTemplate: "${code} [${actor}]",
                oneOneFiveRenameTemplate: "${code}${suffix} ${title}",
            },
        });
        h.offline.listDirectory.mockImplementation(async (_id, folderId, opts = {}) => {
            if (folderId === "888001") {
                if ((opts.offset ?? 0) === 0) {
                    return {
                        items: [
                            { fileId: "f1", name: "existing.mp4", isFolder: false },
                            { folderId: "d1", name: "SSIS-001 备份1", isFolder: true },
                            { folderId: "d2", name: "SSIS-001 备份2", isFolder: true },
                            { folderId: "d_other", name: "ABP-999", isFolder: true },
                        ],
                        hasMore: true,
                        nextOffset: 4,
                        total: 6,
                        path: "/云下载/三上悠亜",
                    };
                }
                return {
                    items: [
                        { folderId: "d3", name: "ssis001", isFolder: true },
                        { folderId: "d4", name: "SSIS-001 超过3个", isFolder: true },
                    ],
                    hasMore: false,
                    nextOffset: 6,
                    total: 6,
                    path: "/云下载/三上悠亜",
                };
            }
            if (folderId === "d1") return { items: [{ fileId: "c1", name: "old1.mp4", isFolder: false }], hasMore: false };
            if (folderId === "d2") throw new Error("subfolder unreadable");
            if (folderId === "d3") return { items: [{ fileId: "c3", name: "old3.mp4", isFolder: false }], hasMore: false };
            return { items: [], hasMore: false };
        });

        const callOrder = [];
        h.offline.ensureFolderPath.mockImplementation(async () => {
            callOrder.push("ensureFolderPath");
            return { folderId: "888001", path: "/云下载/三上悠亜", created: false, exists: true };
        });
        const origList = h.offline.listDirectory.getMockImplementation();
        h.offline.listDirectory.mockImplementation(async (...args) => {
            callOrder.push(`listDirectory:${args[1]}`);
            return origList(...args);
        });
        h.offline.submitWithIntegration.mockImplementation(async () => {
            callOrder.push("submit");
            return { success: true, taskId: "task-999" };
        });
        h.organize.enqueue.mockImplementation(async (input) => {
            callOrder.push("enqueue");
            return input;
        });

        await h.controller.submitResource({}, MAGNET_SSIS, h.button);

        expect(callOrder[0]).toBe("ensureFolderPath");
        expect(callOrder.indexOf("listDirectory:888001")).toBeLessThan(callOrder.indexOf("submit"));
        expect(callOrder.indexOf("submit")).toBeLessThan(callOrder.indexOf("enqueue"));

        expect(h.diagnostics.recordError).toHaveBeenCalledWith(expect.objectContaining({ source: "offline-before-folder-snapshot" }));
        expect(h.organize.enqueue).toHaveBeenCalledWith({
            accountId: "10086",
            carNum: "SSIS-001",
            resourceUrl: MAGNET_SSIS,
            taskId: "task-999",
            taskName: "",
            targetFolderId: "888001",
            targetFolderPath: "/云下载/三上悠亜",
            pendingTargetDirPath: "",
            dirTemplate: "云下载/${actor}",
            pendingDirFromTemplate: false,
            beforeIds: ["f1", "d1", "d2", "d_other", "d3", "d4"],
            beforeFolderIds: [
                { folderId: "d1", name: "SSIS-001 备份1", code: "SSIS-001", childIds: ["c1"] },
                { folderId: "d3", name: "ssis001", code: "SSIS-001", childIds: ["c3"] },
            ],
            beforeSnapshotTruncated: false,
            beforeSnapshotFailed: false,
            meta: expect.objectContaining({
                code: "SSIS-001",
                carNum: "SSIS-001",
                title: "SSIS-001 页面标题",
                actor: "三上悠亜",
                actors: ["三上悠亜"],
                metaSource: "page",
            }),
            verified: true,
            autoOrganize: true,
            flatten: true,
            minSizeMb: 200,
            renameTemplate: "${code}${suffix} ${title}",
            folderTemplate: "${code} [${actor}]",
        });
    });

    it("degrades gracefully when beforeIds snapshot or organize.enqueue fails without breaking offline submission", async () => {
        const h = createHarness();
        h.offline.listDirectory.mockRejectedValueOnce(new Error("directory list failed"));
        h.organize.enqueue.mockRejectedValueOnce(new Error("storage full"));

        await h.controller.submitResource({}, MAGNET_SSIS, h.button);

        expect(h.diagnostics.recordError).toHaveBeenCalledWith(expect.objectContaining({ source: "offline-before-snapshot" }));
        expect(h.diagnostics.recordError).toHaveBeenCalledWith(expect.objectContaining({ source: "offline-organize-enqueue" }));
        expect(h.offline.submitWithIntegration).toHaveBeenCalledOnce();
        expect(h.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            beforeIds: [],
            beforeFolderIds: [],
            beforeSnapshotTruncated: false,
            beforeSnapshotFailed: true,
        }));
        expect(h.button.text()).toBe("已提交");
        expect(h.notifications.ok).toHaveBeenCalledWith("115 离线任务已创建");
        expect(h.notifications.error).toHaveBeenCalledWith("离线任务已创建，但加入整理队列失败");
    });

    it("supports right-click contextmenu direct push bypassing organize, updates button title hints, and cleans up on dispose", async () => {
        const h = createHarness({
            settings: { enable115OfflineOrganize: true, oneOneFiveOfflineFolderId: "5193736" },
        });
        h.button.attr("data-resource", MAGNET_SSIS);

        expect(h.button.attr("title")).toBe("左键推送并整理 / 右键直接推送");

        const contextEvent = new h.dom.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 12, clientY: 34 });
        const prevented = !h.button[0].dispatchEvent(contextEvent);
        expect(prevented).toBe(true);

        await vi.waitFor(() => expect(h.offline.submitWithIntegration).toHaveBeenCalledOnce());

        expect(h.offline.ensureFolderPath).not.toHaveBeenCalled();
        expect(h.offline.listDirectory).not.toHaveBeenCalled();
        expect(h.movie.resolve).not.toHaveBeenCalled();
        expect(h.organize.enqueue).not.toHaveBeenCalled();
        expect(h.offline.submitWithIntegration).toHaveBeenCalledWith("one115", MAGNET_SSIS, expect.objectContaining({
            folderId: "5193736",
        }));
        expect(h.notifications.ok).toHaveBeenCalledWith("已右键直推 115（跳过整理）");

        // Toggling setting off removes the organize title hint
        h.settingsState.enable115OfflineOrganize = false;
        h.settings.dispatchEvent(new h.dom.window.CustomEvent("settings.changed", { detail: { names: ["enable115OfflineOrganize"] } }));
        expect(h.button.attr("title")).toBeUndefined();

        // Toggling setting on restores hint, and dispose unbinds contextmenu listener
        h.settingsState.enable115OfflineOrganize = true;
        h.settings.dispatchEvent(new h.dom.window.CustomEvent("settings.changed", { detail: { names: ["enable115OfflineOrganize"] } }));
        expect(h.button.attr("title")).toBe("左键推送并整理 / 右键直接推送");

        // Toggling enable115Offline off removes the organize title hint even when enable115OfflineOrganize remains true
        h.settingsState.enable115Offline = false;
        h.settings.dispatchEvent(new h.dom.window.CustomEvent("settings.changed", { detail: { names: ["enable115Offline"] } }));
        expect(h.button.attr("title")).toBeUndefined();

        h.settingsState.enable115Offline = true;
        h.settings.dispatchEvent(new h.dom.window.CustomEvent("settings.changed", { detail: { names: ["enable115Offline"] } }));
        expect(h.button.attr("title")).toBe("左键推送并整理 / 右键直接推送");

        h.controller.dispose();
        const postDisposeEvent = new h.dom.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        h.button[0].dispatchEvent(postDisposeEvent);
        expect(postDisposeEvent.defaultPrevented).toBe(false);
        expect(h.offline.submitWithIntegration).toHaveBeenCalledOnce();
    });

    it("degrades left-click to plain direct push when enable115OfflineOrganize is false", async () => {
        const h = createHarness({
            settings: { enable115OfflineOrganize: false, oneOneFiveOfflineFolderId: "5193736" },
        });
        expect(h.button.attr("title")).toBeUndefined();

        await h.controller.submitResource({}, MAGNET_SSIS, h.button);

        expect(h.offline.ensureFolderPath).not.toHaveBeenCalled();
        expect(h.offline.listDirectory).not.toHaveBeenCalled();
        expect(h.movie.resolve).not.toHaveBeenCalled();
        expect(h.organize.enqueue).not.toHaveBeenCalled();
        expect(h.offline.submitWithIntegration).toHaveBeenCalledWith("one115", MAGNET_SSIS, expect.objectContaining({
            folderId: "5193736",
        }));
        expect(h.notifications.ok).toHaveBeenCalledWith("115 离线任务已创建");
    });

    it("wires organize and optional movie service from external-bridge manifest without breaking containers lacking movie", async () => {
        const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://javdb.example/v/ssis-001" });
        const prevWindow = globalThis.window;
        const prevDocument = globalThis.document;
        globalThis.window = dom.window;
        globalThis.document = dom.window.document;
        const $ = jqueryFactory(dom.window);
        const scope = new LifecycleScope("test:manifest-wiring");
        cleanups.push(() => {
            scope.dispose();
            globalThis.window = prevWindow;
            globalThis.document = prevDocument;
            dom.window.close();
        });
        const organize = { enqueue: vi.fn() };
        const movie = { resolve: vi.fn(), detail: vi.fn() };
        const diagnostics = { recordError: vi.fn() };
        let wiredController = null;

        const actorFolders = { matchActors: vi.fn() };
        const folderPins = { list: vi.fn(() => []), pin: vi.fn(), unpin: vi.fn(), isPinned: vi.fn(() => false) };
        await externalBridgeManifest.activate({
            [PORT.style]: { register: vi.fn(() => () => {}) },
            [PORT.host]: { site: "javdb", locateListItems: () => [] },
            [SERVICE.offline]: {
                api: { getIntegrationHomeUrl: () => "https://115.com", submitWithIntegration: vi.fn() },
                organize,
                actorFolders,
                folderPins,
                pan123Credential: { getStoredToken: vi.fn(async () => "") },
            },
            [SERVICE.movie]: movie,
            [SERVICE.dialog]: { open: vi.fn(), close: vi.fn() },
            [SERVICE.state]: { appendOfflineHistory: vi.fn(), patch: vi.fn() },
            [SERVICE.settings]: { snapshot: () => ({ enable115Offline: true, enable123Offline: false }) },
            [SERVICE.events]: { on: vi.fn(() => () => {}) },
            [SERVICE.domUi]: { jquery: $, confirm: vi.fn(), closePage: vi.fn(), getDialogArea: () => [] },
            [SERVICE.notifications]: { ok: vi.fn(), error: vi.fn(), info: vi.fn() },
        }, {
            enabledContributions: ["external-bridge.offline"],
            scope,
            diagnostics,
            site: "javdb",
            route: "detail",
            registerCompatibilityBean: (_name, bean) => {
                wiredController = bean;
                return () => {};
            },
        });

        expect(diagnostics.recordError).not.toHaveBeenCalled();
        expect(wiredController).not.toBeNull();
        expect(wiredController.organize).toBe(organize);
        expect(wiredController.movie).toBe(movie);
        expect(wiredController.actorFolders).toBe(actorFolders);
        expect(wiredController.folderPins).toBe(folderPins);
    });

    it("handles dynamic entries across magnet hub, review panel, FC2 DOM, and metadata enrichment timeouts gracefully", async () => {
        vi.useFakeTimers();
        try {
            const h = createHarness({
                settings: {
                    enable115OfflineOrganize: true,
                    oneOneFiveOfflineDirTemplate: "云下载/${maker}/${actor}",
                    oneOneFiveRenameTemplate: "${code} ${title}",
                },
                hostAdapter: {
                    site: "javdb",
                    locateListItems: () => [],
                    readMovieInfo: () => null,
                },
                movie: {
                    resolve: vi.fn(() => new Promise(() => {})), // Never resolves -> triggers timeout
                    detail: vi.fn(),
                },
            });

            // Mount an FC2-style container and dynamic magnet button after start()
            const fc2Wrap = h.$(`<div class="jhs-fc2-detail">
                <span data-jhs-role="actress-data">三上悠亜</span>
                <span data-jhs-role="publish-time">2024/6/9</span>
                <button type="button" class="jhs-offline-btn" data-car-num="SSIS-001" data-title="属性标题" data-resource="${MAGNET_SSIS}">离线</button>
            </div>`).appendTo(h.dom.window.document.body);
            const dynamicBtn = fc2Wrap.find(".jhs-offline-btn");

            // Hover syncs title lazily for dynamically mounted buttons across magnet/review/FC2 panels
            dynamicBtn.trigger("mouseenter");
            expect(dynamicBtn.attr("title")).toBe("左键推送并整理 / 右键直接推送");

            const pending = h.controller.submitResource({}, MAGNET_SSIS, dynamicBtn);
            await vi.waitFor(() => expect(h.movie.resolve).toHaveBeenCalledOnce());
            await vi.advanceTimersByTimeAsync(8500);
            await pending;

            expect(h.diagnostics.recordError).toHaveBeenCalledWith(expect.objectContaining({ source: "offline-meta-enrich" }));
            expect(h.offline.ensureFolderPath).toHaveBeenCalledWith("one115", "云下载/三上悠亜", expect.any(Object));
            expect(h.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
                carNum: "SSIS-001",
                meta: expect.objectContaining({
                    title: "属性标题",
                    actor: "三上悠亜",
                    date: "2024-06-09",
                    year: "2024",
                    metaSource: "page",
                }),
            }));
        } finally {
            vi.useRealTimers();
        }
    });

    it("does not fall back to Tier 3/4 when ensureFolderPath fails with account mismatch, auth, rate limit, or abort error", async () => {
        const fatalErrors = [
            Object.assign(new Error("115 error PAN115_ACCOUNT_MISMATCH"), { code: "PAN115_ACCOUNT_MISMATCH" }),
            Object.assign(new Error("115 error SUBMISSION_ACCOUNT_CHANGED"), { code: "SUBMISSION_ACCOUNT_CHANGED" }),
            Object.assign(new Error("115 error SUBMISSION_ACCOUNT_UNVERIFIED"), { code: "SUBMISSION_ACCOUNT_UNVERIFIED" }),
            Object.assign(new Error("115 error PAN115_AUTH_REQUIRED"), { code: "PAN115_AUTH_REQUIRED" }),
            Object.assign(new Error("115 error AUTH_REQUIRED"), { code: "AUTH_REQUIRED" }),
            Object.assign(new Error("115 error LOGIN_REQUIRED"), { code: "LOGIN_REQUIRED" }),
            Object.assign(new Error("115 error TOKEN_EXPIRED"), { code: "TOKEN_EXPIRED" }),
            Object.assign(new Error("115 error TOKEN_MISSING"), { code: "TOKEN_MISSING" }),
            Object.assign(new Error("115 error RATE_LIMITED"), { code: "RATE_LIMITED" }),
            Object.assign(new Error("115 error SERVICE_DISABLED"), { code: "SERVICE_DISABLED" }),
            Object.assign(new Error("115 error SUBMIT_CANCELLED"), { code: "SUBMIT_CANCELLED" }),
            Object.assign(new Error("115 error ABORTED"), { code: "ABORTED" }),
            Object.assign(new Error("Aborted"), { name: "AbortError" }),
        ];
        for (const fatalError of fatalErrors) {
            const h = createHarness({
                settings: {
                    enable115OfflineOrganize: true,
                    oneOneFiveOfflineDirTemplate: "云下载/${actor}",
                    oneOneFiveOfflineFolderId: "5193736",
                },
            });
            h.offline.ensureFolderPath.mockRejectedValueOnce(fatalError);

            await h.controller.submitResource({}, MAGNET_SSIS, h.button);

            expect(h.offline.submitWithIntegration).not.toHaveBeenCalled();
            expect(h.organize.enqueue).not.toHaveBeenCalled();
        }
    });

    it("passes verified=false to organize.enqueue when carNum is not a canonical recognized code", async () => {
        const h = createHarness({
            settings: {
                enable115OfflineOrganize: true,
                oneOneFiveOfflineDirTemplate: "",
                oneOneFiveOfflineFolderId: "5193736",
            },
            hostAdapter: {
                site: "javdb",
                locateListItems: () => [],
                readMovieInfo: () => ({ carNum: "JAVDB-2Y9E1", title: "Internal Key Only" }),
            },
            movie: null,
        });

        await h.controller.submitResource({}, MAGNET_SSIS, h.button);

        expect(h.offline.submitWithIntegration).toHaveBeenCalledOnce();
        expect(h.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            verified: false,
        }));

        for (const unverifiedCode of ["JAVDB-12345", "UNKNOWN", "NONE"]) {
            const extra = createHarness({
                settings: {
                    enable115OfflineOrganize: true,
                    oneOneFiveOfflineDirTemplate: "云下载/${actor}",
                    oneOneFiveOfflineFolderId: "5193736",
                },
                hostAdapter: {
                    site: "javdb",
                    locateListItems: () => [],
                    readMovieInfo: () => ({ carNum: unverifiedCode, title: "Unverified Code", actress: "三上悠亜" }),
                },
                movie: null,
            });

            await extra.controller.submitResource({}, MAGNET_SSIS, extra.button);

            expect(extra.offline.ensureFolderPath).toHaveBeenCalledWith("one115", "云下载", expect.any(Object));
            expect(extra.offline.submitWithIntegration).toHaveBeenCalledWith("one115", MAGNET_SSIS, expect.objectContaining({
                expectedAccountId: "10086",
            }));
            expect(extra.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
                verified: false,
            }));
        }
    });

    it("collects actress-data and publish-time from real .jhs-fc2-workspace DOM container", async () => {
        const h = createHarness({
            settings: {
                enable115OfflineOrganize: true,
                oneOneFiveOfflineDirTemplate: "云下载/${actor}",
            },
            hostAdapter: {
                site: "javdb",
                locateListItems: () => [],
                readMovieInfo: () => null,
            },
            movie: null,
        });

        const realFc2Workspace = h.$(`<div class="jhs-fc2-workspace jhs-ui" data-jhs-car-num="SSIS-001">
            <span class="jhs-is-hidden" data-jhs-role="actress-data">三上悠亜</span>
            <span class="jhs-is-hidden" data-jhs-role="publish-time">2024/6/9</span>
            <button type="button" class="jhs-offline-btn" data-car-num="SSIS-001" data-title="属性标题" data-resource="${MAGNET_SSIS}">离线</button>
        </div>`).appendTo(h.dom.window.document.body);
        const btn = realFc2Workspace.find(".jhs-offline-btn");

        await h.controller.submitResource({}, MAGNET_SSIS, btn);

        expect(h.offline.ensureFolderPath).toHaveBeenCalledWith("one115", "云下载/三上悠亜", expect.any(Object));
        expect(h.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            meta: expect.objectContaining({
                actor: "三上悠亜",
                date: "2024-06-09",
                year: "2024",
            }),
        }));
    });

    it("prevents prefix folder collisions, skips enqueue on TASK_EXISTS/failure, and guards right-click messages", async () => {
        // 1. Prefix collision: SSIS-402 must NOT match SSIS-4020
        const prefixHarness = createHarness({
            hostAdapter: {
                site: "javdb",
                locateListItems: () => [],
                readMovieInfo: () => ({ carNum: "SSIS-402", title: "Exact Code" }),
            },
        });
        prefixHarness.offline.listDirectory.mockImplementation(async (_id, folderId) => {
            if (folderId === "888001") {
                return {
                    items: [
                        { folderId: "d_exact", name: "SSIS-402 备份", isFolder: true },
                        { folderId: "d_prefix", name: "SSIS-4020 干扰", isFolder: true },
                    ],
                    hasMore: false,
                    nextOffset: 2,
                    total: 2,
                    path: "/云下载",
                };
            }
            return { items: [{ fileId: "c1", name: "old.mp4", isFolder: false }], hasMore: false };
        });
        await prefixHarness.controller.submitResource({}, MAGNET_SSIS, prefixHarness.button);
        expect(prefixHarness.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            beforeFolderIds: [{ folderId: "d_exact", name: "SSIS-402 备份", code: "SSIS-402", childIds: ["c1"] }],
        }));

        // 2. TASK_EXISTS does not call organize.enqueue
        const existsHarness = createHarness();
        existsHarness.offline.submitWithIntegration.mockRejectedValueOnce(Object.assign(new Error("exists"), { code: "TASK_EXISTS" }));
        await existsHarness.controller.submitResource({}, MAGNET_SSIS, existsHarness.button);
        expect(existsHarness.organize.enqueue).not.toHaveBeenCalled();

        // 3. Right-click on pan123 or failed 115 submit must NOT show "已右键直推 115（跳过整理）"
        // Also verify button title hint is NOT written when enable115Offline is false even if enable115OfflineOrganize is true.
        const pan123Right = createHarness({
            settings: { enable115Offline: false, enable123Offline: true, offlineProviderMode: "123", enable115OfflineOrganize: true },
        });
        expect(pan123Right.button.attr("title")).toBeUndefined();
        pan123Right.button.trigger("mouseenter");
        expect(pan123Right.button.attr("title")).toBeUndefined();
        pan123Right.button.attr("data-resource", MAGNET_SSIS);
        pan123Right.button[0].dispatchEvent(new pan123Right.dom.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        await vi.waitFor(() => expect(pan123Right.offline.submitWithIntegration).toHaveBeenCalledOnce());
        expect(pan123Right.notifications.ok).toHaveBeenCalledWith("123 云盘 离线任务已创建");
        expect(pan123Right.notifications.ok).not.toHaveBeenCalledWith("已右键直推 115（跳过整理）");

        const failedRight = createHarness();
        failedRight.button.attr("data-resource", MAGNET_SSIS);
        failedRight.offline.submitWithIntegration.mockRejectedValueOnce(new Error("submit failed"));
        failedRight.button[0].dispatchEvent(new failedRight.dom.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        await vi.waitFor(() => expect(failedRight.notifications.error).toHaveBeenCalled());
        expect(failedRight.notifications.ok).not.toHaveBeenCalledWith("已右键直推 115（跳过整理）");
    });

    it("defers folder creation before submit: probes read-only deep-to-shallow, falls back to ancestor/fixed/root, passes pendingTargetDirPath, and creates 0 folders on failure/TASK_EXISTS", async () => {
        // 1. resolveExistingFolderPath normalizes leading/trailing slashes, rejects empty/invalid segments, and returns the 3 exact shapes
        const validator = createHarness();
        await expect(validator.controller.resolveExistingFolderPath("", "10086", () => true)).rejects.toThrow();
        await expect(validator.controller.resolveExistingFolderPath("/", "10086", () => true)).rejects.toThrow();
        await expect(validator.controller.resolveExistingFolderPath("云下载//三上悠亜", "10086", () => true)).rejects.toThrow();
        await expect(validator.controller.resolveExistingFolderPath("云下载/../三上悠亜", "10086", () => true)).rejects.toThrow();
        await expect(validator.controller.resolveExistingFolderPath("云下载/./三上悠亜", "10086", () => true)).rejects.toThrow();
        await expect(validator.controller.resolveExistingFolderPath("云下载/bad:name", "10086", () => true)).rejects.toThrow();

        validator.offline.ensureFolderPath.mockResolvedValueOnce({ folderId: "888001", path: "/云下载/三上悠亜", created: false, exists: true });
        await expect(validator.controller.resolveExistingFolderPath("/云下载/三上悠亜/", "10086", () => true)).resolves.toEqual({
            exists: true,
            targetFolderId: "888001",
            targetFolderPath: "/云下载/三上悠亜",
            pendingTargetDirPath: "",
        });

        validator.offline.ensureFolderPath
            .mockResolvedValueOnce({ folderId: null, path: "/云下载/三上悠亜", created: false, exists: false })
            .mockResolvedValueOnce({ folderId: "777001", path: "/云下载", created: false, exists: true });
        await expect(validator.controller.resolveExistingFolderPath("/云下载/三上悠亜/", "10086", () => true)).resolves.toEqual({
            exists: false,
            ancestorFolderId: "777001",
            ancestorFolderPath: "/云下载",
            pendingTargetDirPath: "云下载/三上悠亜",
        });

        validator.offline.ensureFolderPath.mockResolvedValue({ folderId: null, path: "/", created: false, exists: false });
        await expect(validator.controller.resolveExistingFolderPath("/云下载/三上悠亜/", "10086", () => true)).resolves.toEqual({
            exists: false,
            ancestorFolderId: "",
            ancestorFolderPath: "",
            pendingTargetDirPath: "云下载/三上悠亜",
        });

        // 1b. Fatal error raised mid-way during ancestor probe still aborts without falling back to Tier 3/4
        const midFatal = createHarness({
            settings: {
                enable115OfflineOrganize: true,
                oneOneFiveOfflineDirTemplate: "云下载/${actor}",
                oneOneFiveOfflineFolderId: "5193736",
            },
        });
        midFatal.offline.ensureFolderPath
            .mockResolvedValueOnce({ folderId: null, path: "/云下载/三上悠亜", created: false, exists: false })
            .mockRejectedValueOnce(Object.assign(new Error("rate limited"), { code: "RATE_LIMITED" }));
        await midFatal.controller.submitResource({}, MAGNET_SSIS, midFatal.button);
        expect(midFatal.offline.submitWithIntegration).not.toHaveBeenCalled();
        expect(midFatal.organize.enqueue).not.toHaveBeenCalled();

        // 1c. Invalid ActorFolders explicit path degrades non-fatally to Tier 3 with empty pendingTargetDirPath
        const badActorPath = createHarness({
            resolveActorFolderRoute: async () => ({ folderPath: "云下载/../非法" }),
            settings: {
                enable115OfflineOrganize: true,
                oneOneFiveOfflineDirTemplate: "云下载/${actor}",
                oneOneFiveOfflineFolderId: "5193736",
            },
        });
        await badActorPath.controller.submitResource({}, MAGNET_SSIS, badActorPath.button);
        expect(badActorPath.diagnostics.recordError).toHaveBeenCalledWith(expect.objectContaining({ source: "offline-actor-folder-ensure" }));
        expect(badActorPath.offline.submitWithIntegration).toHaveBeenCalledWith("one115", MAGNET_SSIS, expect.objectContaining({ folderId: "5193736" }));
        expect(badActorPath.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            targetFolderId: "5193736",
            pendingTargetDirPath: "",
        }));

        // 2. Target missing, intermediate ancestor exists: deep-to-shallow read-only probe, submit to ancestor, snapshot ancestor, enqueue with pendingTargetDirPath
        const ancestorHarness = createHarness({
            settings: {
                oneOneFiveOfflineDirTemplate: "/云下载/${actor}/",
                oneOneFiveOfflineFolderId: "5193736",
            },
        });
        const probeOrder = [];
        ancestorHarness.offline.ensureFolderPath.mockImplementation(async (_id, prefix, opts) => {
            probeOrder.push({ prefix, create: opts?.create, expectedAccountId: opts?.expectedAccountId });
            if (prefix === "云下载") {
                return { folderId: "777001", path: "/云下载", created: false, exists: true };
            }
            return { folderId: null, path: `/${prefix}`, created: false, exists: false };
        });
        ancestorHarness.offline.listDirectory.mockImplementation(async (_id, folderId) => {
            if (folderId === "777001") {
                return {
                    items: [{ fileId: "anc_f1", name: "existing-in-ancestor.mp4", isFolder: false }],
                    hasMore: false,
                    nextOffset: 1,
                    total: 1,
                    path: "/云下载",
                };
            }
            return { items: [], hasMore: false, path: "/" };
        });

        await ancestorHarness.controller.submitResource({}, MAGNET_SSIS, ancestorHarness.button);

        expect(probeOrder).toEqual([
            { prefix: "云下载/三上悠亜", create: false, expectedAccountId: "10086" },
            { prefix: "云下载", create: false, expectedAccountId: "10086" },
        ]);
        expect(ancestorHarness.offline.ensureFolderPath.mock.calls.some((call) => call[2]?.create === true)).toBe(false);
        expect(ancestorHarness.offline.listDirectory).toHaveBeenCalledWith("one115", "777001", expect.any(Object));
        expect(ancestorHarness.offline.submitWithIntegration).toHaveBeenCalledWith("one115", MAGNET_SSIS, expect.objectContaining({
            folderId: "777001",
            expectedAccountId: "10086",
        }));
        expect(ancestorHarness.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            targetFolderId: "777001",
            targetFolderPath: "/云下载",
            pendingTargetDirPath: "云下载/三上悠亜",
            beforeIds: ["anc_f1"],
        }));

        // 3a. Whole prefix missing -> falls back to Tier 3 fixed folderId, snapshots Tier 3, forwards pendingTargetDirPath
        const tier3Fallback = createHarness({
            settings: {
                oneOneFiveOfflineDirTemplate: "云下载/${maker}/${actor}",
                oneOneFiveOfflineFolderId: "5193736",
            },
        });
        tier3Fallback.offline.ensureFolderPath.mockResolvedValue({ folderId: null, path: "/", created: false, exists: false });
        tier3Fallback.offline.listDirectory.mockResolvedValueOnce({
            items: [{ fileId: "fixed_f1", name: "fixed.mp4", isFolder: false }],
            hasMore: false,
            path: "/离线固定目录",
        });

        await tier3Fallback.controller.submitResource({}, MAGNET_SSIS, tier3Fallback.button);

        expect(tier3Fallback.offline.ensureFolderPath.mock.calls.map((c) => c[1])).toEqual([
            "云下载/S1/三上悠亜",
            "云下载/S1",
            "云下载",
        ]);
        expect(tier3Fallback.offline.ensureFolderPath.mock.calls.some((call) => call[2]?.create === true)).toBe(false);
        expect(tier3Fallback.offline.listDirectory).toHaveBeenCalledWith("one115", "5193736", expect.any(Object));
        expect(tier3Fallback.offline.submitWithIntegration).toHaveBeenCalledWith("one115", MAGNET_SSIS, expect.objectContaining({
            folderId: "5193736",
        }));
        expect(tier3Fallback.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            targetFolderId: "5193736",
            targetFolderPath: "/离线固定目录",
            pendingTargetDirPath: "云下载/S1/三上悠亜",
            beforeIds: ["fixed_f1"],
        }));

        // 3b. Whole prefix missing and no fixed folderId -> falls back to Tier 4 root "0", snapshots "0", forwards pendingTargetDirPath
        const rootFallback = createHarness({
            settings: {
                oneOneFiveOfflineDirTemplate: "云下载/${actor}",
                oneOneFiveOfflineFolderId: "",
            },
        });
        rootFallback.offline.ensureFolderPath.mockResolvedValue({ folderId: null, path: "/", created: false, exists: false });
        rootFallback.offline.listDirectory.mockResolvedValueOnce({
            items: [{ fileId: "root_f1", name: "root.mp4", isFolder: false }],
            hasMore: false,
            path: "/",
        });

        await rootFallback.controller.submitResource({}, MAGNET_SSIS, rootFallback.button);

        expect(rootFallback.offline.ensureFolderPath.mock.calls.some((call) => call[2]?.create === true)).toBe(false);
        expect(rootFallback.offline.listDirectory).toHaveBeenCalledWith("one115", "0", expect.any(Object));
        expect(rootFallback.offline.submitWithIntegration.mock.calls[0][2]).not.toHaveProperty("folderId");
        expect(rootFallback.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            targetFolderId: "0",
            targetFolderPath: "/",
            pendingTargetDirPath: "云下载/三上悠亜",
            beforeIds: ["root_f1"],
        }));

        // 4. TASK_EXISTS (or 10008 / submit failure) -> 0 create:true calls and 0 enqueue calls even when target path does not exist
        for (const submitErr of [
            Object.assign(new Error("TASK_EXISTS"), { code: "TASK_EXISTS" }),
            Object.assign(new Error("离线任务已存在 (10008)"), { code: "10008" }),
            new Error("network reject"),
        ]) {
            const failHarness = createHarness({
                settings: {
                    oneOneFiveOfflineDirTemplate: "云下载/${actor}",
                    oneOneFiveOfflineFolderId: "5193736",
                },
            });
            failHarness.offline.ensureFolderPath.mockResolvedValue({ folderId: null, path: "/", created: false, exists: false });
            failHarness.offline.submitWithIntegration.mockRejectedValueOnce(submitErr);

            await failHarness.controller.submitResource({}, MAGNET_SSIS, failHarness.button);

            expect(failHarness.offline.ensureFolderPath.mock.calls.some((call) => call[2]?.create === true)).toBe(false);
            expect(failHarness.organize.enqueue).not.toHaveBeenCalled();
        }

        // 5. ActorFolders explicit path misses full path, hits ancestor, and non-fatal probe error falls back to Tier 3 keeping ActorFolders pendingTargetDirPath
        const actorAncestor = createHarness({
            resolveActorFolderRoute: async () => ({ folderPath: "/专属演员/三上悠亜/" }),
            settings: {
                enable115OfflineOrganize: true,
                oneOneFiveOfflineDirTemplate: "云下载/${actor}",
                oneOneFiveOfflineFolderId: "5193736",
            },
        });
        actorAncestor.offline.ensureFolderPath.mockImplementation(async (_id, prefix) => {
            if (prefix === "专属演员") return { folderId: "666001", path: "/专属演员", created: false, exists: true };
            return { folderId: null, path: `/${prefix}`, created: false, exists: false };
        });
        await actorAncestor.controller.submitResource({}, MAGNET_SSIS, actorAncestor.button);
        expect(actorAncestor.offline.submitWithIntegration).toHaveBeenCalledWith("one115", MAGNET_SSIS, expect.objectContaining({
            folderId: "666001",
            expectedAccountId: "10086",
        }));
        expect(actorAncestor.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            targetFolderId: "666001",
            targetFolderPath: "/专属演员",
            pendingTargetDirPath: "专属演员/三上悠亜",
        }));

        // 6. ActorFolders non-fatal probe error does not leak to Tier 2 dirTemplate; falls back to Tier 3 preserving ActorFolders pendingTargetDirPath
        const actorErrFallback = createHarness({
            resolveActorFolderRoute: async () => ({ folderPath: "专属演员/三上悠亜" }),
            settings: {
                enable115OfflineOrganize: true,
                oneOneFiveOfflineDirTemplate: "云下载/${actor}",
                oneOneFiveOfflineFolderId: "5193736",
            },
        });
        actorErrFallback.offline.ensureFolderPath.mockRejectedValueOnce(new Error("temporary probe error"));
        await actorErrFallback.controller.submitResource({}, MAGNET_SSIS, actorErrFallback.button);
        expect(actorErrFallback.diagnostics.recordError).toHaveBeenCalledWith(expect.objectContaining({ source: "offline-actor-folder-ensure" }));
        expect(actorErrFallback.offline.submitWithIntegration).toHaveBeenCalledWith("one115", MAGNET_SSIS, expect.objectContaining({
            folderId: "5193736",
        }));
        expect(actorErrFallback.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            targetFolderId: "5193736",
            pendingTargetDirPath: "专属演员/三上悠亜",
        }));
    });

    it("preserves original card title via data-jhs-original-title, captures translated titleZh, and forwards dirTemplate/pendingDirFromTemplate", async () => {
        const translation = {
            peekCached: vi.fn(async () => ""),
            translate: vi.fn(async () => "不应触发在线翻译"),
        };
        const h = createHarness({
            route: "list",
            translation,
            settings: {
                oneOneFiveOfflineDirTemplate: "云下载/${titlezh}",
                oneOneFiveRenameTemplate: "${code} ${titlezh} - ${title}",
            },
        });
        const card = h.$(`<div class="item" data-jhs-original-title="SSIS-001 原文タイトル" data-jhs-translation-key="k1">
            <a href="/v/ssis-001" title="SSIS-001 已翻译中文标题">
                <div class="video-title"><strong>SSIS-001</strong> SSIS-001 已翻译中文标题</div>
            </a>
            <button type="button" class="jhs-offline-btn" data-car-num="SSIS-001" data-title="SSIS-001 已翻译中文标题">离线</button>
        </div>`).appendTo(h.dom.window.document.body);
        h.hostAdapter.locateListItems = () => [card[0]];
        h.hostAdapter.readMovieInfo = () => null;
        h.movie.resolve.mockResolvedValueOnce({ carNum: "SSIS-001", movieId: "m-1", providerId: "javdb" });

        await h.controller.submitResource({}, MAGNET_SSIS, card.find(".jhs-offline-btn"));

        expect(translation.translate).not.toHaveBeenCalled();
        expect(h.offline.ensureFolderPath).toHaveBeenCalledWith("one115", "云下载/已翻译中文标题", expect.any(Object));
        expect(h.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            dirTemplate: "云下载/${titlezh}",
            pendingDirFromTemplate: false,
            meta: expect.objectContaining({
                title: "SSIS-001 原文タイトル",
                titleZh: "SSIS-001 已翻译中文标题",
            }),
        }));
    });

    it("ignores pending/error DOM title placeholders, resolves cached/on-demand titleZh, and renders titlezh dirTemplate", async () => {
        const translation = {
            peekCached: vi.fn(async () => ""),
            translate: vi.fn(async () => "SSIS-001 按需翻译中文"),
        };
        const h = createHarness({
            translation,
            settings: {
                oneOneFiveOfflineDirTemplate: "云下载/${titlezh}",
                oneOneFiveRenameTemplate: "${code} ${titlezh}",
            },
            hostAdapter: {
                site: "javdb",
                locateListItems: () => [],
                readMovieInfo: () => ({ carNum: "SSIS-001", title: "SSIS-001 日本語タイトル", actress: "三上悠亜" }),
            },
        });
        h.$(`<div class="translated-title" aria-busy="true">翻译中…</div><div class="translated-title is-error">翻译失败</div>`).appendTo(h.dom.window.document.body);

        await h.controller.submitResource({}, MAGNET_SSIS, h.button);

        expect(translation.peekCached).toHaveBeenCalledOnce();
        expect(translation.translate).toHaveBeenCalledOnce();
        expect(h.offline.ensureFolderPath).toHaveBeenCalledWith("one115", "云下载/按需翻译中文", expect.any(Object));
        expect(h.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            dirTemplate: "云下载/${titlezh}",
            meta: expect.objectContaining({
                title: "SSIS-001 日本語タイトル",
                titleZh: "SSIS-001 按需翻译中文",
            }),
        }));
    });

    it("does not block 115 submission on titlezh translation timeout and passes pendingDirFromTemplate for post-download retry", async () => {
        vi.useFakeTimers();
        try {
            const translation = {
                peekCached: vi.fn(async () => ""),
                translate: vi.fn(() => new Promise(() => {})),
            };
            const h = createHarness({
                translation,
                settings: {
                    oneOneFiveOfflineDirTemplate: "云下载/${titlezh}",
                    oneOneFiveOfflineFolderId: "5193736",
                    oneOneFiveRenameTemplate: "${code} ${titlezh}",
                },
                hostAdapter: {
                    site: "javdb",
                    locateListItems: () => [],
                    readMovieInfo: () => ({ carNum: "SSIS-001", title: "SSIS-001 日本語タイトル", actress: "三上悠亜" }),
                },
            });
            h.offline.ensureFolderPath.mockResolvedValue({ folderId: null, path: "/", created: false, exists: false });

            const pending = h.controller.submitResource({}, MAGNET_SSIS, h.button);
            await vi.waitFor(() => expect(translation.translate).toHaveBeenCalledOnce());
            await vi.advanceTimersByTimeAsync(5200);
            await pending;

            expect(h.offline.submitWithIntegration).toHaveBeenCalledOnce();
            expect(h.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
                targetFolderId: "5193736",
                pendingTargetDirPath: "云下载/日本語タイトル",
                dirTemplate: "云下载/${titlezh}",
                pendingDirFromTemplate: true,
                meta: expect.objectContaining({
                    title: "SSIS-001 日本語タイトル",
                    titleZh: "",
                }),
            }));
        } finally {
            vi.useRealTimers();
        }
    });

    it("supports ed2k:// offline submission, persists receipt, and emits receipt update event", async () => {
        const hash = "0123456789abcdef".repeat(2);
        const ed2kUrl = `ed2k://|file|SSIS-001.mp4|2147483648|${hash}|/`;
        const store = new Map();
        const receipts = {
            getRaw: vi.fn((key) => store.get(key) ?? null),
            read: vi.fn((key) => {
                const raw = store.get(key);
                return raw ? JSON.parse(raw) : null;
            }),
            prune: vi.fn(),
            write: vi.fn((key, state, attempt = {}) => {
                store.set(key, JSON.stringify({ ...attempt, state, at: Date.now() }));
            }),
            restore: vi.fn((key, prev) => {
                if (prev == null) store.delete(key);
                else store.set(key, prev);
            }),
        };
        const h = createHarness({ submissionReceipts: receipts });
        await h.controller.submitResource({}, ed2kUrl, h.button);

        expect(h.offline.submitWithIntegration).toHaveBeenCalledWith("one115", ed2kUrl, expect.any(Object));
        expect(h.state.appendOfflineHistory).toHaveBeenCalledWith(expect.objectContaining({
            resource: ed2kUrl,
            resourceType: "ed2k",
            status: "submitted",
        }));
        expect(receipts.write).toHaveBeenCalledWith(expect.stringMatching(/^jhs_offline_receipt_v1:/), "submitted", expect.any(Object));
        expect(h.events.emit).toHaveBeenCalledWith(
            "offline-receipt-updated",
            expect.objectContaining({
                resource: ed2kUrl,
                normalizedKey: `ed2k:${hash.toUpperCase()}`,
            }),
            expect.any(Object),
        );
    });

    it("does not invoke translation when templates do not reference titlezh", async () => {
        const translation = {
            peekCached: vi.fn(async () => "不应命中缓存"),
            translate: vi.fn(async () => "不应在线翻译"),
        };
        const h = createHarness({
            translation,
            settings: {
                oneOneFiveOfflineDirTemplate: "云下载/${actor}",
                oneOneFiveOfflineFolderTemplate: "${code}",
                oneOneFiveRenameTemplate: "${code} - ${title}",
            },
            hostAdapter: {
                site: "javdb",
                locateListItems: () => [],
                readMovieInfo: () => ({ carNum: "SSIS-001", title: "SSIS-001 日本語タイトル", actress: "三上悠亜" }),
            },
        });

        await h.controller.submitResource({}, MAGNET_SSIS, h.button);

        expect(translation.peekCached).not.toHaveBeenCalled();
        expect(translation.translate).not.toHaveBeenCalled();
        expect(h.offline.submitWithIntegration).toHaveBeenCalledOnce();
        expect(h.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            meta: expect.objectContaining({
                title: "SSIS-001 日本語タイトル",
                titleZh: "",
            }),
        }));
    });

    it("gracefully degrades when templates use titlezh but SERVICE.translation is null", async () => {
        const h = createHarness({
            translation: null,
            settings: {
                oneOneFiveOfflineDirTemplate: "云下载/${titlezh}",
                oneOneFiveRenameTemplate: "${code} ${titlezh}",
            },
            hostAdapter: {
                site: "javdb",
                locateListItems: () => [],
                readMovieInfo: () => ({ carNum: "SSIS-001", title: "SSIS-001 日本語タイトル", actress: "三上悠亜" }),
            },
        });

        await h.controller.submitResource({}, MAGNET_SSIS, h.button);

        expect(h.diagnostics.recordError).not.toHaveBeenCalled();
        expect(h.offline.submitWithIntegration).toHaveBeenCalledOnce();
        expect(h.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            dirTemplate: "云下载/${titlezh}",
            meta: expect.objectContaining({
                title: "SSIS-001 日本語タイトル",
                titleZh: "",
            }),
        }));
    });

    it("syncs 123AV summary, maker, and actress metadata back to jhsMovieContext without overwriting valid fields with sentinels or blanks", async () => {
        const dom = new JSDOM('<div id="host"></div>', { url: "https://javdb.com/tags/fc2?c10=1&jhs_source=123av" });
        const $ = jqueryFactory(dom.window);
        const prev$ = globalThis.$;
        globalThis.$ = $;
        const scope = new LifecycleScope("test:123av-context-sync");
        cleanups.push(() => {
            scope.dispose();
            globalThis.$ = prev$;
            dom.window.close();
        });

        const detailMock = vi.fn(async () => ({
            title: "123AV 详情真实标题",
            releaseDate: "2026-12-05",
            maker: "123AV 卖家",
            actors: [{ name: "123AV 演员", url: "https://123av.com/actress/1" }],
        }));
        const catalog = new Fc2CatalogController({
            document: dom.window.document,
            window: dom.window,
            site: "javdb",
            route: "list",
            hostAdapter: {},
            movie: { detail: detailMock, resolve: vi.fn(), people: vi.fn(), images: vi.fn() },
            ui: { jquery: $ },
            notifications: { error: vi.fn() },
            diagnostics: { recordError: vi.fn() },
            scope,
        });

        const videoInfo = await catalog.get123AvVideoInfo("FC2-1234567", "https://123av.com/v/fc2-1234567");
        expect(videoInfo).toMatchObject({
            title: "123AV 详情真实标题",
            publishDate: "2026-12-05",
            maker: "123AV 卖家",
            actors: [{ name: "123AV 演员", url: "https://123av.com/actress/1" }],
        });

        const shell = createFc2DetailShell({ carNum: "FC2-1234567", source: "123av", mode: "dialog" }).appendTo("#host");
        shell.find('[data-jhs-slot="summary"]').append('<div class="jhs-fc2-summary__body"><div data-jhs-role="summary-content"></div></div>');
        const context = createFc2DetailContext(shell, {
            carNum: "FC2-1234567",
            source: "123av",
            mode: "dialog",
            initialMovie: {
                title: "  无标题 ",
                coverUrl: "https://images.example.test/init-cover.jpg",
            },
        });
        expect(shell.data("jhsMovieContext").title).toBeUndefined();

        catalog.render123AvSummary(context, { title: "Loading...", publishDate: "2026-12-06" });
        expect(shell.data("jhsMovieContext").title).toBeUndefined();
        expect(shell.data("jhsMovieContext").releaseDate).toBe("2026-12-06");
        expect(shell.data("jhsMovieContext").coverUrl).toBe("https://images.example.test/init-cover.jpg");

        catalog.render123AvSummary(context, videoInfo);
        expect(shell.data("jhsMovieContext")).toMatchObject({
            carNum: "FC2-1234567",
            title: "123AV 详情真实标题",
            releaseDate: "2026-12-05",
            publishTime: "2026-12-05",
            maker: "123AV 卖家",
            coverUrl: "https://images.example.test/init-cover.jpg",
        });

        catalog.render123AvActress(context, {
            actors: [{ name: "FC2PPVDB 女优", url: "https://fc2ppvdb.com/actress/1" }],
            seller: { name: "FC2PPVDB 卖家", url: "https://fc2ppvdb.com/seller/1" },
        });
        const afterActress = shell.data("jhsMovieContext");
        expect(Object.isFrozen(afterActress)).toBe(true);
        expect(afterActress).toMatchObject({
            title: "123AV 详情真实标题",
            maker: "FC2PPVDB 卖家",
            actress: "FC2PPVDB 女优",
            coverUrl: "https://images.example.test/init-cover.jpg",
        });

        catalog.render123AvActress(context, { actors: [], seller: null });
        expect(shell.data("jhsMovieContext")).toMatchObject({
            title: "123AV 详情真实标题",
            maker: "FC2PPVDB 卖家",
            actress: "FC2PPVDB 女优",
        });
    });

    it("cleans sentinel titles and extracts initialMovie and seller/cover fallbacks from owned FC2 dialog DOM", async () => {
        const h = createHarness({
            settings: {
                enable115OfflineOrganize: true,
                oneOneFiveOfflineDirTemplate: "云下载",
                oneOneFiveOfflineFolderTemplate: "${code} ${title}",
                oneOneFiveRenameTemplate: "${code} [${maker}] ${title}",
            },
            hostAdapter: {
                site: "javdb",
                locateListItems: () => [],
                readMovieInfo: () => null,
            },
            movie: null,
        });

        for (const [sentinelTitle, sellerText] of [
            ["  无标题  ", "卖家：卖家工作室"],
            ["  LOADING... ", "賣家：繁體賣家"],
            ["加载中...", "片商：片商卖家"],
            ["加载中…", "卖家: 半角冒号卖家"],
        ]) {
            const ws = h.$(`<div class="jhs-fc2-workspace" data-jhs-car-num="FC2-PPV-7654321">
                <div class="jhs-fc2-preview" data-jhs-role="main-preview"><img src="https://cdn.example/fc2-cover.jpg"></div>
                <h1 class="jhs-fc2-title"><strong class="current-title">${sentinelTitle}</strong></h1>
                <div class="jhs-fc2-meta" data-jhs-role="seller">${sellerText}</div>
                <span class="jhs-is-hidden" data-jhs-role="publish-time">2026/12/09</span>
                <button type="button" class="jhs-offline-btn" data-car-num="FC2-PPV-7654321" data-title="${sentinelTitle}" data-resource="${MAGNET_FC2}">离线</button>
            </div>`).appendTo(h.dom.window.document.body);
            const btn = ws.find(".jhs-offline-btn");

            const metaNoInitial = h.controller.collectOrganizeMetadata({ carNum: "FC2-PPV-7654321", title: sentinelTitle }, btn);
            expect(metaNoInitial.title).toBe("");
            expect(metaNoInitial.maker).toBe(sellerText.replace(/^(?:卖家|賣家|片商)[:：]\s*/, ""));
            expect(metaNoInitial.date).toBe("2026-12-09");
            expect(metaNoInitial.coverUrl).toBe("https://cdn.example/fc2-cover.jpg");

            const metaFromInitial = h.controller.collectOrganizeMetadata({
                carNum: "FC2-PPV-7654321",
                title: sentinelTitle,
                initialMovie: {
                    title: "初始有效标题",
                    releaseDate: "2026-12-01",
                    coverUrl: "https://cdn.example/initial-cover.jpg",
                    maker: "初始卖家",
                },
            }, btn);
            expect(metaFromInitial).toMatchObject({
                title: "初始有效标题",
                date: "2026-12-01",
                coverUrl: "https://cdn.example/initial-cover.jpg",
                maker: "初始卖家",
            });
            ws.remove();
        }

        const domTitleWs = h.$(`<div class="jhs-fc2-workspace" data-jhs-car-num="FC2-PPV-7654321">
            <h1 class="jhs-fc2-title"><strong class="current-title">自绘 DOM 真实标题</strong></h1>
            <div class="jhs-fc2-meta" data-jhs-role="seller">賣家：DOM 卖家</div>
            <button type="button" class="jhs-offline-btn" data-car-num="FC2-PPV-7654321" data-title="无标题" data-resource="${MAGNET_FC2}">离线</button>
        </div>`).appendTo(h.dom.window.document.body);
        await h.controller.submitResource({}, MAGNET_FC2, domTitleWs.find(".jhs-offline-btn"));
        expect(h.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            carNum: "FC2-PPV-7654321",
            meta: expect.objectContaining({
                title: "自绘 DOM 真实标题",
                maker: "DOM 卖家",
            }),
        }));
    });

    it("enriches missing FC2 metadata via SERVICE.movie without overwriting page fields, and keeps zero requests for code-only templates", async () => {
        const enriched = createHarness({
            settings: {
                enable115OfflineOrganize: true,
                oneOneFiveOfflineDirTemplate: "云下载",
                oneOneFiveOfflineFolderTemplate: "${code} [${maker}] ${title}",
                oneOneFiveRenameTemplate: "${code}${suffix} ${title}",
            },
            hostAdapter: {
                site: "javdb",
                locateListItems: () => [],
                readMovieInfo: () => ({
                    carNum: "FC2-PPV-1234567",
                    title: "无标题",
                    actress: "页面保留素人",
                    publishTime: "2026-11-11",
                    maker: "",
                }),
            },
            movie: {
                resolve: vi.fn(async ({ carNum }) => ({ carNum, movieId: "fc2-m-1", providerId: "javdb" })),
                detail: vi.fn(async () => ({
                    carNum: "FC2-PPV-1234567",
                    movieId: "fc2-m-1",
                    providerId: "javdb",
                    title: "API 补全 FC2 标题",
                    actors: [{ id: "a2", name: "不应覆盖页面素人", gender: 0 }],
                    releaseDate: "2020-01-01",
                    maker: "API 补全卖家",
                    coverUrl: "https://cdn.example/fc2-api-cover.jpg",
                })),
            },
        });

        await enriched.controller.submitResource({}, MAGNET_FC2, enriched.button);

        expect(enriched.movie.resolve).toHaveBeenCalledWith({ carNum: "FC2-PPV-1234567" }, { scope: enriched.scope });
        expect(enriched.movie.detail).toHaveBeenCalledWith({ carNum: "FC2-PPV-1234567", movieId: "fc2-m-1", providerId: "javdb" }, { scope: enriched.scope });
        expect(enriched.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            meta: expect.objectContaining({
                code: "FC2-PPV-1234567",
                title: "API 补全 FC2 标题",
                maker: "API 补全卖家",
                actor: "页面保留素人",
                actors: ["页面保留素人"],
                date: "2026-11-11",
                coverUrl: "https://cdn.example/fc2-api-cover.jpg",
            }),
        }));

        const codeOnly = createHarness({
            settings: {
                enable115OfflineOrganize: true,
                oneOneFiveOfflineDirTemplate: "云下载",
                oneOneFiveOfflineFolderTemplate: "${code}${suffix}",
                oneOneFiveRenameTemplate: "${code}${suffix}",
            },
            hostAdapter: {
                site: "javdb",
                locateListItems: () => [],
                readMovieInfo: () => ({ carNum: "FC2-PPV-1234567", title: "无标题", actress: "", publishTime: "", maker: "" }),
            },
        });

        await codeOnly.controller.submitResource({}, MAGNET_FC2, codeOnly.button);
        expect(codeOnly.movie.resolve).not.toHaveBeenCalled();
        expect(codeOnly.movie.detail).not.toHaveBeenCalled();
    });

    it("marks snapshotTruncated on 2-page limit, snapshotFailed on listing error, and forwards taskName/infoHash on enqueue", async () => {
        const truncatedHarness = createHarness({
            settings: {
                enable115OfflineOrganize: true,
                oneOneFiveOfflineDirTemplate: "",
                oneOneFiveOfflineFolderId: "5193736",
            },
        });
        truncatedHarness.offline.listDirectory.mockImplementation(async (_id, _folderId, opts = {}) => {
            const offset = opts.offset ?? 0;
            return {
                items: [{ fileId: `f_${offset}`, name: `file_${offset}.mp4`, isFolder: false }],
                hasMore: true,
                nextOffset: offset + 1,
                total: 9999,
                path: "/云下载",
            };
        });
        truncatedHarness.offline.submitWithIntegration.mockResolvedValueOnce({
            success: true,
            taskId: "task-trunc-1",
            name: "SSIS-001 云端任务名",
            infoHash: "0123456789abcdef0123456789abcdef01234567",
        });

        await truncatedHarness.controller.submitResource({}, MAGNET_SSIS, truncatedHarness.button);

        expect(truncatedHarness.offline.listDirectory).toHaveBeenCalledTimes(2);
        expect(truncatedHarness.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            taskId: "task-trunc-1",
            taskName: "SSIS-001 云端任务名",
            infoHash: "0123456789abcdef0123456789abcdef01234567",
            beforeSnapshotTruncated: true,
            beforeSnapshotFailed: false,
        }));

        const failedHarness = createHarness({
            settings: {
                enable115OfflineOrganize: true,
                oneOneFiveOfflineDirTemplate: "",
                oneOneFiveOfflineFolderId: "5193736",
            },
        });
        failedHarness.offline.listDirectory.mockRejectedValueOnce(new Error("115 list timeout"));
        failedHarness.offline.submitWithIntegration.mockResolvedValueOnce({
            success: true,
            taskId: "task-fail-snap-1",
            name: "SSIS-001 失败快照任务",
        });

        const snapshot = await failedHarness.controller.captureBeforeOrganizeSnapshot("5193736", "SSIS-001", () => true);
        expect(snapshot).toEqual({
            beforeIds: [],
            beforeFolderIds: [],
            folderPath: "",
            snapshotTruncated: false,
            snapshotFailed: true,
        });

        failedHarness.offline.listDirectory.mockRejectedValueOnce(new Error("115 list timeout"));
        await failedHarness.controller.submitResource({}, MAGNET_SSIS, failedHarness.button);
        expect(failedHarness.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            taskId: "task-fail-snap-1",
            taskName: "SSIS-001 失败快照任务",
            beforeSnapshotTruncated: false,
            beforeSnapshotFailed: true,
        }));
    });

    it("retries transient directory read errors once, respects active() cancellation, and stops on duplicate page fingerprints", async () => {
        for (const transientCode of ["RATE_LIMITED", "TIMEOUT", "NETWORK_ERROR"]) {
            const retryOk = createHarness();
            retryOk.offline.listDirectory
                .mockRejectedValueOnce(Object.assign(new Error(`transient ${transientCode}`), { code: transientCode }))
                .mockResolvedValueOnce({
                    items: [{ fileId: "ok_1", name: "SSIS-001.mp4", isFolder: false }],
                    hasMore: false,
                    nextOffset: 1,
                    total: 1,
                    path: "/云下载",
                });

            const snap = await retryOk.controller.captureBeforeOrganizeSnapshot("5193736", "SSIS-001", () => true);
            expect(retryOk.offline.listDirectory).toHaveBeenCalledTimes(2);
            expect(snap).toEqual({
                beforeIds: ["ok_1"],
                beforeFolderIds: [],
                folderPath: "/云下载",
                snapshotTruncated: false,
                snapshotFailed: false,
            });
        }

        const retryExhausted = createHarness();
        retryExhausted.offline.listDirectory
            .mockRejectedValueOnce(Object.assign(new Error("rate limited 1"), { code: "RATE_LIMITED" }))
            .mockRejectedValueOnce(Object.assign(new Error("rate limited 2"), { code: "RATE_LIMITED" }));
        const exhaustedSnap = await retryExhausted.controller.captureBeforeOrganizeSnapshot("5193736", "SSIS-001", () => true);
        expect(retryExhausted.offline.listDirectory).toHaveBeenCalledTimes(2);
        expect(exhaustedSnap).toEqual({
            beforeIds: [],
            beforeFolderIds: [],
            folderPath: "",
            snapshotTruncated: false,
            snapshotFailed: true,
        });

        const nonTransient = createHarness();
        nonTransient.offline.listDirectory.mockRejectedValueOnce(Object.assign(new Error("auth required"), { code: "AUTH_REQUIRED" }));
        const authSnap = await nonTransient.controller.captureBeforeOrganizeSnapshot("5193736", "SSIS-001", () => true);
        expect(nonTransient.offline.listDirectory).toHaveBeenCalledTimes(1);
        expect(authSnap.snapshotFailed).toBe(true);

        const cancelled = createHarness();
        let isActive = true;
        cancelled.offline.listDirectory.mockImplementationOnce(async () => {
            isActive = false;
            throw Object.assign(new Error("temporary timeout"), { code: "TIMEOUT" });
        });
        await expect(cancelled.controller.listDirectoryPages("5193736", 2, () => isActive)).rejects.toMatchObject({ code: "ABORTED" });
        expect(cancelled.offline.listDirectory).toHaveBeenCalledTimes(1);

        const dupHarness = createHarness();
        dupHarness.offline.listDirectory.mockImplementation(async (_id, _folderId, opts = {}) => ({
            items: [{ fileId: "dup_1", name: "same.mp4", isFolder: false }],
            hasMore: true,
            nextOffset: (opts.offset ?? 0) + 1,
            total: 999,
            path: "/云下载",
        }));
        const dupPaged = await dupHarness.controller.listDirectoryPages("5193736", 5, () => true);
        expect(dupHarness.offline.listDirectory).toHaveBeenCalledTimes(2);
        expect(dupPaged.items).toHaveLength(1);
        expect(dupPaged.truncated).toBe(true);
    });

    it("does not retry TypeError, cancels retry backoff on active() flip or scope.dispose() without dangling timers, and keeps distinct pages", async () => {
        const typeErrorHarness = createHarness();
        typeErrorHarness.offline.listDirectory.mockRejectedValueOnce(new TypeError("115 目录分页信息无效"));
        const typeErrorSnap = await typeErrorHarness.controller.captureBeforeOrganizeSnapshot("5193736", "SSIS-001", () => true);
        expect(typeErrorHarness.offline.listDirectory).toHaveBeenCalledTimes(1);
        expect(typeErrorSnap).toEqual({
            beforeIds: [],
            beforeFolderIds: [],
            folderPath: "",
            snapshotTruncated: false,
            snapshotFailed: true,
        });

        const backoffActiveHarness = createHarness();
        const backoffActiveTimers = new Map();
        let nextTimerId = 100;
        const activeSetTimeoutSpy = vi.spyOn(backoffActiveHarness.controller.window, "setTimeout").mockImplementation((fn) => {
            const id = nextTimerId++;
            backoffActiveTimers.set(id, fn);
            return id;
        });
        const activeClearTimeoutSpy = vi.spyOn(backoffActiveHarness.controller.window, "clearTimeout").mockImplementation((id) => {
            backoffActiveTimers.delete(id);
        });
        const initialActiveCleanups = backoffActiveHarness.controller.scope.cleanups.size;
        let isBackoffActive = true;
        backoffActiveHarness.offline.listDirectory.mockRejectedValueOnce(Object.assign(new Error("timeout"), { code: "TIMEOUT" }));
        const activeFlipPromise = backoffActiveHarness.controller.listDirectoryPages("5193736", 2, () => isBackoffActive);
        await Promise.resolve();
        await Promise.resolve();
        expect(backoffActiveTimers.size).toBe(1);
        const [activeTimerId, activeTimerCb] = [...backoffActiveTimers.entries()][0];
        isBackoffActive = false;
        activeTimerCb();
        await expect(activeFlipPromise).rejects.toMatchObject({ code: "ABORTED" });
        expect(backoffActiveHarness.offline.listDirectory).toHaveBeenCalledTimes(1);
        expect(activeClearTimeoutSpy).toHaveBeenCalledWith(activeTimerId);
        expect(backoffActiveTimers.size).toBe(0);
        expect(backoffActiveHarness.controller.scope.cleanups.size).toBe(initialActiveCleanups);
        activeSetTimeoutSpy.mockRestore();
        activeClearTimeoutSpy.mockRestore();

        const backoffDisposeHarness = createHarness();
        const backoffDisposeTimers = new Map();
        const disposeSetTimeoutSpy = vi.spyOn(backoffDisposeHarness.controller.window, "setTimeout").mockImplementation((fn) => {
            const id = nextTimerId++;
            backoffDisposeTimers.set(id, fn);
            return id;
        });
        const disposeClearTimeoutSpy = vi.spyOn(backoffDisposeHarness.controller.window, "clearTimeout").mockImplementation((id) => {
            backoffDisposeTimers.delete(id);
        });
        backoffDisposeHarness.offline.listDirectory.mockRejectedValueOnce(Object.assign(new Error("rate limited"), { code: "RATE_LIMITED" }));
        const disposePromise = backoffDisposeHarness.controller.listDirectoryPages("5193736", 2, () => true);
        await Promise.resolve();
        await Promise.resolve();
        expect(backoffDisposeTimers.size).toBe(1);
        const [disposeTimerId] = [...backoffDisposeTimers.keys()];
        backoffDisposeHarness.controller.scope.dispose();
        await expect(disposePromise).rejects.toMatchObject({ code: "ABORTED" });
        expect(backoffDisposeHarness.offline.listDirectory).toHaveBeenCalledTimes(1);
        expect(disposeClearTimeoutSpy).toHaveBeenCalledWith(disposeTimerId);
        expect(backoffDisposeTimers.size).toBe(0);
        disposeSetTimeoutSpy.mockRestore();
        disposeClearTimeoutSpy.mockRestore();

        const distinctPagesHarness = createHarness();
        distinctPagesHarness.offline.listDirectory
            .mockResolvedValueOnce({
                items: [{ fileId: "p1_1", folderId: "5193736", name: "alpha.mp4", isFolder: false }],
                hasMore: true,
                nextOffset: 1,
                total: 2,
                path: "/云下载",
            })
            .mockResolvedValueOnce({
                items: [{ fileId: "p2_1", folderId: "5193736", name: "beta.mp4", isFolder: false }],
                hasMore: false,
                nextOffset: 2,
                total: 2,
                path: "/云下载",
            });
        const distinctPaged = await distinctPagesHarness.controller.listDirectoryPages("5193736", 2, () => true);
        expect(distinctPagesHarness.offline.listDirectory).toHaveBeenCalledTimes(2);
        expect(distinctPaged.items.map((item) => item.fileId)).toEqual(["p1_1", "p2_1"]);
        expect(distinctPaged.truncated).toBe(false);
    });

    it("does not treat distinct pages as duplicates when item names contain '/' and '|' that collide under raw concatenation", async () => {
        // Under raw `${fileId}/${folderId}/${name}` joined by `|`, both pages produce:
        // "f1/10/a|f2/10/b|f3/10/c"
        const page1 = [
            { fileId: "f1", folderId: "10", name: "a|f2/10/b", isFolder: false },
            { fileId: "f3", folderId: "10", name: "c", isFolder: false },
        ];
        const page2 = [
            { fileId: "f1", folderId: "10", name: "a", isFolder: false },
            { fileId: "f2", folderId: "10", name: "b|f3/10/c", isFolder: false },
        ];

        const finishedHarness = createHarness();
        finishedHarness.offline.listDirectory
            .mockResolvedValueOnce({
                items: page1,
                hasMore: true,
                nextOffset: 2,
                total: 4,
                path: "/云下载",
            })
            .mockResolvedValueOnce({
                items: page2,
                hasMore: false,
                nextOffset: 4,
                total: 4,
                path: "/云下载",
            });
        const finishedPaged = await finishedHarness.controller.listDirectoryPages("5193736", 2, () => true);
        expect(finishedHarness.offline.listDirectory).toHaveBeenCalledTimes(2);
        expect(finishedPaged.items).toEqual([...page1, ...page2]);
        expect(finishedPaged.truncated).toBe(false);

        const finishedSnapHarness = createHarness();
        finishedSnapHarness.offline.listDirectory
            .mockResolvedValueOnce({
                items: page1,
                hasMore: true,
                nextOffset: 2,
                total: 4,
                path: "/云下载",
            })
            .mockResolvedValueOnce({
                items: page2,
                hasMore: false,
                nextOffset: 4,
                total: 4,
                path: "/云下载",
            });
        const finishedSnap = await finishedSnapHarness.controller.captureBeforeOrganizeSnapshot("5193736", "SSIS-001", () => true);
        expect(finishedSnap).toEqual({
            beforeIds: ["f1", "f3", "f2"],
            beforeFolderIds: [],
            folderPath: "/云下载",
            snapshotTruncated: false,
            snapshotFailed: false,
        });

        const hasMoreHarness = createHarness();
        hasMoreHarness.offline.listDirectory
            .mockResolvedValueOnce({
                items: page1,
                hasMore: true,
                nextOffset: 2,
                total: 6,
                path: "/云下载",
            })
            .mockResolvedValueOnce({
                items: page2,
                hasMore: true,
                nextOffset: 4,
                total: 6,
                path: "/云下载",
            });
        const hasMoreSnap = await hasMoreHarness.controller.captureBeforeOrganizeSnapshot("5193736", "SSIS-001", () => true);
        expect(hasMoreHarness.offline.listDirectory).toHaveBeenCalledTimes(2);
        expect(hasMoreSnap).toEqual({
            beforeIds: ["f1", "f3", "f2"],
            beforeFolderIds: [],
            folderPath: "/云下载",
            snapshotTruncated: true,
            snapshotFailed: false,
        });
    });

    it("collects coverUrl, originalTitle, duration, score, and stills without network calls and enriches them only when template enrichment runs", async () => {
        const h = createHarness({
            settings: {
                enable115OfflineOrganize: true,
                oneOneFiveOfflineDirTemplate: "云下载",
                oneOneFiveOfflineFolderTemplate: "${code}${suffix}",
                oneOneFiveRenameTemplate: "${code}${suffix}",
            },
            hostAdapter: {
                site: "javdb",
                locateListItems: () => [],
                readMovieInfo: vi.fn(() => ({
                    carNum: "SSIS-001",
                    title: "SSIS-001 页面标题",
                    originalTitle: "SSIS-001 原題",
                    coverUrl: "https://cdn.example/host-cover.jpg",
                    duration: 120,
                    score: 4.4,
                    stills: [
                        "https://cdn.example/host-cover.jpg",
                        "https://cdn.example/still-1.jpg",
                        "https://cdn.example/still-1.jpg",
                    ],
                })),
            },
        });

        const collected = h.controller.collectOrganizeMetadata({
            carNum: "SSIS-001",
            originalTitle: "  无标题 ",
            duration: 0,
            score: "由312人評價",
            stills: [],
        }, h.button);
        expect(collected).toMatchObject({
            coverUrl: "https://cdn.example/host-cover.jpg",
            originalTitle: "SSIS-001 原題",
            duration: 120,
            score: 4.4,
            stills: ["https://cdn.example/still-1.jpg"],
        });
        expect(h.movie.resolve).not.toHaveBeenCalled();
        expect(h.movie.detail).not.toHaveBeenCalled();

        // Code/suffix-only template must keep 0 movie calls even when extra scrape fields are missing
        const codeOnly = createHarness({
            settings: {
                enable115OfflineOrganize: true,
                oneOneFiveOfflineDirTemplate: "云下载",
                oneOneFiveOfflineFolderTemplate: "${code}${suffix}",
                oneOneFiveRenameTemplate: "${code}${suffix}",
            },
            hostAdapter: {
                site: "javdb",
                locateListItems: () => [],
                readMovieInfo: () => ({ carNum: "SSIS-001", title: "仅标题", originalTitle: "", coverUrl: "", duration: null, score: null, stills: [] }),
            },
        });
        await codeOnly.controller.submitResource({}, MAGNET_SSIS, codeOnly.button);
        expect(codeOnly.movie.resolve).not.toHaveBeenCalled();
        expect(codeOnly.movie.detail).not.toHaveBeenCalled();

        // When template triggers on-demand enrichment, fill missing extended fields without overwriting page values
        const enriched = createHarness({
            settings: {
                enable115OfflineOrganize: true,
                oneOneFiveOfflineDirTemplate: "云下载/${maker}",
                oneOneFiveOfflineFolderTemplate: "${code}${suffix}",
                oneOneFiveRenameTemplate: "${code}${suffix}",
            },
            hostAdapter: {
                site: "javbus",
                locateListItems: () => [],
                readMovieInfo: () => ({
                    carNum: "SSIS-001",
                    title: "页面标题",
                    originalTitle: "页面已有原题",
                    coverUrl: "https://cdn.example/bus-cover.jpg",
                    duration: null,
                    score: null,
                    stills: [],
                    maker: "",
                }),
            },
            movie: {
                resolve: vi.fn(async ({ carNum }) => ({ carNum, movieId: "m-2", providerId: "javdb" })),
                detail: vi.fn(async () => ({
                    carNum: "SSIS-001",
                    movieId: "m-2",
                    providerId: "javdb",
                    maker: "S1",
                    originalTitle: "API 不应覆盖页面原题",
                    duration: 135,
                    score: 4.8,
                    imageUrls: ["https://cdn.example/bus-cover.jpg", "https://cdn.example/api-still-1.jpg", "https://cdn.example/api-still-2.jpg"],
                })),
            },
        });
        await enriched.controller.submitResource({}, MAGNET_SSIS, enriched.button);
        expect(enriched.movie.resolve).toHaveBeenCalledOnce();
        expect(enriched.movie.detail).toHaveBeenCalledOnce();
        expect(enriched.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            meta: expect.objectContaining({
                maker: "S1",
                originalTitle: "页面已有原题",
                coverUrl: "https://cdn.example/bus-cover.jpg",
                duration: 135,
                score: 4.8,
                stills: ["https://cdn.example/api-still-1.jpg", "https://cdn.example/api-still-2.jpg"],
            }),
        }));

        // Rejects loading sentinels, out-of-range scores, mismatched hostDetail carNum, and preserves existing duration/score/stills during enrichment
        const guarded = createHarness({
            settings: {
                enable115OfflineOrganize: true,
                oneOneFiveOfflineDirTemplate: "云下载/${maker}",
                oneOneFiveOfflineFolderTemplate: "${code}${suffix}",
                oneOneFiveRenameTemplate: "${code}${suffix}",
            },
            hostAdapter: {
                site: "javdb",
                locateListItems: () => [],
                readMovieInfo: () => ({
                    carNum: "OTHER-999",
                    originalTitle: "不应串台的详情原题",
                    coverUrl: "https://wrong.example/other.jpg",
                    duration: 99,
                    score: 4.9,
                    stills: ["https://wrong.example/other-still.jpg"],
                }),
            },
            movie: {
                resolve: vi.fn(async ({ carNum }) => ({ carNum, movieId: "m-3", providerId: "javdb" })),
                detail: vi.fn(async () => ({
                    carNum: "SSIS-001",
                    movieId: "m-3",
                    providerId: "javdb",
                    maker: "S1",
                    originalTitle: "loading...",
                    duration: 199,
                    score: 4.9,
                    imageUrls: ["https://cdn.example/api-only.jpg"],
                })),
            },
        });
        const guardedCollected = guarded.controller.collectOrganizeMetadata({
            carNum: "SSIS-001",
            title: "有效标题",
            originalTitle: "Loading...",
            duration: "118 分钟",
            score: 11,
            coverUrl: "https://cdn.example/page-cover.jpg",
            stills: [
                { url: "https://cdn.example/page-cover.jpg" },
                { large_url: "https://cdn.example/page-still.jpg" },
                { src: "https://cdn.example/page-still.jpg" },
            ],
        }, guarded.button);
        expect(guardedCollected).toMatchObject({
            originalTitle: "",
            duration: 118,
            score: null,
            coverUrl: "https://cdn.example/page-cover.jpg",
            stills: ["https://cdn.example/page-still.jpg"],
        });
        await guarded.controller.submitResource({}, MAGNET_SSIS, guarded.button, {
            carNum: "SSIS-001",
            title: "有效标题",
            originalTitle: "Loading...",
            duration: "118 分钟",
            score: 4.5,
            coverUrl: "https://cdn.example/page-cover.jpg",
            stills: [
                { url: "https://cdn.example/page-cover.jpg" },
                { large_url: "https://cdn.example/page-still.jpg" },
                { src: "https://cdn.example/page-still.jpg" },
            ],
        });
        expect(guarded.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({
            meta: expect.objectContaining({
                maker: "S1",
                originalTitle: "",
                duration: 118,
                score: 4.5,
                stills: ["https://cdn.example/page-still.jpg"],
            }),
        }));
    });
});

function createInteractiveDialog(dom, onOpen) {
    let nextId = 10;
    const entries = new Map();
    return {
        open: vi.fn((opts) => {
            const id = nextId++;
            const layerEl = dom.window.document.createElement("div");
            layerEl.className = "jhs-dialog";
            const rootEl = opts.content?.[0] ?? opts.content;
            if (rootEl) layerEl.append(rootEl);
            dom.window.document.body.append(layerEl);
            entries.set(id, { opts, layerEl });
            opts.success?.(layerEl, id);
            onOpen?.({ id, layerEl, rootEl, opts });
            return id;
        }),
        close: vi.fn((id) => {
            const entry = entries.get(id);
            if (!entry) return;
            entries.delete(id);
            entry.layerEl.remove();
            entry.opts.end?.();
        }),
    };
}

describe("actor routing and offline organize safeguards", () => {
    it("does not invoke actorFolders or open route dialog when enable115ActorFolderMatch is disabled", async () => {
        const actorFolders = { matchActors: vi.fn() };
        const dialog = { open: vi.fn(() => 1), close: vi.fn() };
        const h = createHarness({ actorFolders, dialog });
        await h.controller.submitResource({}, MAGNET_SSIS, h.button);
        expect(actorFolders.matchActors).not.toHaveBeenCalled();
        expect(dialog.open).not.toHaveBeenCalled();
        expect(h.offline.submitWithIntegration).toHaveBeenCalledOnce();
    });

    it("skips actor matching on right-click bypassOrganize even when enabled", async () => {
        const actorFolders = { matchActors: vi.fn() };
        const dialog = { open: vi.fn(() => 1), close: vi.fn() };
        const h = createHarness({
            settings: { enable115ActorFolderMatch: true, enable115ActorAutoSelect: false },
            actorFolders,
            dialog,
        });
        await h.controller.submitResource({}, MAGNET_SSIS, h.button, null, null, { bypassOrganize: true });
        expect(actorFolders.matchActors).not.toHaveBeenCalled();
        expect(dialog.open).not.toHaveBeenCalled();
        expect(h.offline.submitWithIntegration).toHaveBeenCalledOnce();
    });

    it("auto-selects strong actor match without opening route dialog when autoSelect is enabled", async () => {
        const actorFolders = {
            matchActors: vi.fn(async () => ({
                status: "matched",
                strong: true,
                matchedActor: "三上悠亜",
                mode: "global",
                candidates: [{ folderId: "777001", name: "三上悠亜", path: "/演员/三上悠亜", score: 100, level: "strong", actorName: "三上悠亜" }],
            })),
        };
        const dialog = { open: vi.fn(() => 1), close: vi.fn() };
        const h = createHarness({
            settings: {
                enable115ActorFolderMatch: true,
                enable115ActorAutoSelect: true,
                enable115ActorParseInfo: true,
                oneOneFiveActorOrder: "actor,manual,custom",
                oneOneFiveActorFolderRoot: "/演员",
                oneOneFiveActorAliases: "三上悠亜=Yua Mikami",
                oneOneFiveActorMaxResults: 8,
            },
            actorFolders,
            dialog,
        });
        await h.controller.submitResource({}, MAGNET_SSIS, h.button);
        expect(actorFolders.matchActors).toHaveBeenCalledWith(
            ["三上悠亜"],
            expect.objectContaining({
                rootPath: "/演员",
                aliasesText: "三上悠亜=Yua Mikami",
                maxResults: 8,
                parseDetailText: true,
                useWikiAliases: true,
                scope: h.scope,
            }),
        );
        expect(dialog.open).not.toHaveBeenCalled();
        expect(h.offline.submitWithIntegration).toHaveBeenCalledWith(
            "one115",
            MAGNET_SSIS,
            expect.objectContaining({ folderId: "777001" }),
        );
    });

    it("auto-selects existing custom dir when order puts custom first", async () => {
        const actorFolders = {
            matchActors: vi.fn(async () => ({
                status: "matched",
                strong: true,
                matchedActor: "三上悠亜",
                mode: "global",
                candidates: [{ folderId: "777001", name: "三上悠亜", path: "/演员/三上悠亜", score: 100, level: "strong", actorName: "三上悠亜" }],
            })),
        };
        const dialog = { open: vi.fn(() => 1), close: vi.fn() };
        const h = createHarness({
            settings: {
                enable115ActorFolderMatch: true,
                enable115ActorAutoSelect: true,
                oneOneFiveActorOrder: "custom,actor,manual",
                oneOneFiveActorCustomDir: "/自定目录/精选",
            },
            actorFolders,
            dialog,
            offline: {
                ensureFolderPath: vi.fn(async (_id, dirPath) => ({
                    exists: dirPath === "自定目录/精选",
                    folderId: dirPath === "自定目录/精选" ? "666001" : "",
                    path: `/${dirPath}`,
                })),
            },
        });
        await h.controller.submitResource({}, MAGNET_SSIS, h.button);
        expect(dialog.open).not.toHaveBeenCalled();
        expect(h.offline.submitWithIntegration).toHaveBeenCalledWith(
            "one115",
            MAGNET_SSIS,
            expect.objectContaining({ folderId: "666001" }),
        );
    });

    it("opens actor route dialog for weak match and supports cancel, actor select, and skip", async () => {
        const weakResult = {
            status: "matched",
            strong: false,
            matchedActor: "三上悠亜",
            mode: "global",
            candidates: [{ folderId: "777002", name: "三上悠亜合集", path: "/演员/三上悠亜合集", score: 70, level: "weak", actorName: "三上悠亜" }],
        };
        // cancel -> zero submit
        const cancelDom = createHarness({
            settings: { enable115ActorFolderMatch: true, enable115ActorAutoSelect: true },
            actorFolders: { matchActors: vi.fn(async () => weakResult) },
        });
        cancelDom.controller.dialog = createInteractiveDialog(cancelDom.dom, ({ rootEl }) => {
            queueMicrotask(() => rootEl.querySelector(".jhs-115-ar__cancel")?.click());
        });
        await cancelDom.controller.submitResource({}, MAGNET_SSIS, cancelDom.button);
        expect(cancelDom.offline.submitWithIntegration).not.toHaveBeenCalled();

        // select actor candidate -> Tier 1 actor-folder
        const pickDom = createHarness({
            settings: { enable115ActorFolderMatch: true, enable115ActorAutoSelect: false },
            actorFolders: { matchActors: vi.fn(async () => weakResult) },
        });
        pickDom.controller.dialog = createInteractiveDialog(pickDom.dom, ({ rootEl }) => {
            queueMicrotask(() => rootEl.querySelector(".jhs-115-ar__candidate")?.click());
        });
        await pickDom.controller.submitResource({}, MAGNET_SSIS, pickDom.button);
        expect(pickDom.offline.submitWithIntegration).toHaveBeenCalledWith(
            "one115",
            MAGNET_SSIS,
            expect.objectContaining({ folderId: "777002" }),
        );

        // skip -> fallback Tier 2 dir-template
        const skipDom = createHarness({
            settings: { enable115ActorFolderMatch: true, enable115ActorAutoSelect: false },
            actorFolders: { matchActors: vi.fn(async () => weakResult) },
        });
        skipDom.controller.dialog = createInteractiveDialog(skipDom.dom, ({ rootEl }) => {
            queueMicrotask(() => rootEl.querySelector(".jhs-115-ar__skip")?.click());
        });
        await skipDom.controller.submitResource({}, MAGNET_SSIS, skipDom.button);
        expect(skipDom.offline.submitWithIntegration).toHaveBeenCalledWith(
            "one115",
            MAGNET_SSIS,
            expect.objectContaining({ folderId: "888001" }),
        );
    });

    it("erratum 2: drops ancestor folder and falls back to Tier 3/4 when custom dir is missing and organize is off", async () => {
        const makeMissingCustomOffline = () => ({
            ensureFolderPath: vi.fn(async (_id, dirPath) => {
                if (dirPath === "演员/未建立") return { exists: false, folderId: "", path: "" };
                if (dirPath === "演员") return { exists: true, folderId: "555001", path: "/演员" };
                return { exists: false, folderId: "", path: "" };
            }),
            createFolder: vi.fn(),
        });

        // Tier 3 fixed folder fallback
        const t3 = createHarness({
            settings: {
                enable115OfflineOrganize: false,
                oneOneFiveOfflineFolderId: "5193736",
            },
            offline: makeMissingCustomOffline(),
            resolveActorFolderRoute: vi.fn(async () => ({ folderPath: "/演员/未建立" })),
        });
        await t3.controller.submitResource({}, MAGNET_SSIS, t3.button);
        expect(t3.offline.createFolder).not.toHaveBeenCalled();
        expect(t3.offline.submitWithIntegration).toHaveBeenCalledWith(
            "one115",
            MAGNET_SSIS,
            expect.objectContaining({ folderId: "5193736" }),
        );
        expect(t3.notifications.info).toHaveBeenCalledWith(expect.stringContaining("尚未创建"));

        // Tier 4 root fallback when fixed folder is empty
        const t4 = createHarness({
            settings: {
                enable115OfflineOrganize: false,
                oneOneFiveOfflineFolderId: "",
            },
            offline: makeMissingCustomOffline(),
            resolveActorFolderRoute: vi.fn(async () => ({ folderPath: "/演员/未建立" })),
        });
        await t4.controller.submitResource({}, MAGNET_SSIS, t4.button);
        expect(t4.offline.createFolder).not.toHaveBeenCalled();
        const t4CallOpts = t4.offline.submitWithIntegration.mock.calls[0][2];
        expect(t4CallOpts.folderId).toBeUndefined();
        expect(t4.notifications.info).toHaveBeenCalledWith(expect.stringContaining("尚未创建"));

        // With organize enabled, keeps existing ancestor + pendingTargetDirPath behavior
        const org = createHarness({
            settings: { enable115OfflineOrganize: true },
            offline: makeMissingCustomOffline(),
            resolveActorFolderRoute: vi.fn(async () => ({ folderPath: "/演员/未建立" })),
        });
        await org.controller.submitResource({}, MAGNET_SSIS, org.button);
        expect(org.offline.submitWithIntegration).toHaveBeenCalledWith(
            "one115",
            MAGNET_SSIS,
            expect.objectContaining({ folderId: "555001" }),
        );
        expect(org.organize.enqueue).toHaveBeenCalledWith(
            expect.objectContaining({
                targetFolderId: "555001",
                pendingTargetDirPath: "演员/未建立",
            }),
        );
    });

    it("erratum 3: enforces all four allowMissingCode guards", async () => {
        const actorFolders = { matchActors: vi.fn() };
        const actorHook = vi.fn();

        // Guard 1: without allowMissingCode and no movie info, still rejected
        const rejected = createHarness({
            hostAdapter: { site: "javdb", locateListItems: () => [], readMovieInfo: () => null, readMovieRef: () => null },
            actorFolders,
        });
        await rejected.controller.submitResource({}, MAGNET_SSIS, rejected.button);
        expect(rejected.offline.submitWithIntegration).not.toHaveBeenCalled();
        expect(rejected.notifications.error).toHaveBeenCalledWith("未识别影片，未提交离线任务");

        // Guard 2 & 4: allowMissingCode with no code skips actor hook, organize, template, writes carNum: null, never calls state.patch
        const bare = createHarness({
            settings: { enable115OfflineOrganize: true, enable115ActorFolderMatch: true, oneOneFiveOfflineFolderId: "5193736" },
            hostAdapter: { site: "javdb", locateListItems: () => [], readMovieInfo: () => null, readMovieRef: () => null },
            actorFolders,
            resolveActorFolderRoute: actorHook,
        });
        await bare.controller.submitResource({}, MAGNET_SSIS, bare.button, null, null, {
            allowMissingCode: true,
            actorFolderId: "999888",
            actorFolderPath: "/手动选夹",
        });
        expect(actorFolders.matchActors).not.toHaveBeenCalled();
        expect(actorHook).not.toHaveBeenCalled();
        expect(bare.organize.enqueue).not.toHaveBeenCalled();
        expect(bare.offline.submitWithIntegration).toHaveBeenCalledWith(
            "one115",
            MAGNET_SSIS,
            expect.objectContaining({ folderId: "999888" }),
        );
        expect(bare.state.appendOfflineHistory).toHaveBeenCalledWith(expect.objectContaining({ carNum: null }));
        expect(bare.state.patch).not.toHaveBeenCalled();

        // Guard 3: when a code is extracted from magnet dn or overridden, allowMissingCode does NOT exempt organize
        const withCode = createHarness({
            settings: { enable115OfflineOrganize: true, oneOneFiveOfflineDirTemplate: "云下载/${code}" },
            hostAdapter: { site: "javdb", locateListItems: () => [], readMovieInfo: () => null, readMovieRef: () => null },
        });
        const namedMagnet = `${MAGNET_SSIS}&dn=SSIS-001.mp4`;
        await withCode.controller.submitResource({}, namedMagnet, withCode.button, null, null, { allowMissingCode: true });
        expect(withCode.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({ carNum: "SSIS-001" }));
    });

    it("erratum 4: merges enable115ActorMergeFolder into flatten only when tier is actor-folder", async () => {
        // actor-folder tier -> flatten: true
        const actorHit = createHarness({
            settings: { enable115OfflineOrganize: true, enable115OfflineFlatten: false, enable115ActorMergeFolder: true },
            resolveActorFolderRoute: vi.fn(async () => ({ folderId: "777009", folderPath: "/演员/三上悠亜" })),
        });
        await actorHit.controller.submitResource({}, MAGNET_SSIS, actorHit.button);
        expect(actorHit.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({ flatten: true }));

        // dir-template tier -> flatten stays false
        const templateHit = createHarness({
            settings: { enable115OfflineOrganize: true, enable115OfflineFlatten: false, enable115ActorMergeFolder: true },
        });
        await templateHit.controller.submitResource({}, MAGNET_SSIS, templateHit.button);
        expect(templateHit.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({ flatten: false }));

        // fixed-folder tier -> flatten stays false
        const fixedHit = createHarness({
            settings: {
                enable115OfflineOrganize: true,
                enable115OfflineFlatten: false,
                enable115ActorMergeFolder: true,
                oneOneFiveOfflineDirTemplate: "",
                oneOneFiveOfflineFolderId: "5193736",
            },
        });
        await fixedHit.controller.submitResource({}, MAGNET_SSIS, fixedHit.button);
        expect(fixedHit.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({ flatten: false }));

        // root tier -> flatten stays false
        const rootHit = createHarness({
            settings: {
                enable115OfflineOrganize: true,
                enable115OfflineFlatten: false,
                enable115ActorMergeFolder: true,
                oneOneFiveOfflineDirTemplate: "",
                oneOneFiveOfflineFolderId: "",
            },
        });
        await rootHit.controller.submitResource({}, MAGNET_SSIS, rootHit.button);
        expect(rootHit.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({ targetFolderId: "0", flatten: false }));
    });

    it("skips probe115TargetPath without diagnostic noise for actorFolderId='0' and actorFolderPath='/'", async () => {
        const h = createHarness({
            settings: {
                enable115OfflineOrganize: false,
                oneOneFiveOfflineFolderId: "5193736",
            },
        });
        await h.controller.submitResource({}, MAGNET_SSIS, h.button, null, null, {
            actorFolderId: "0",
            actorFolderPath: "/",
        });
        expect(h.offline.ensureFolderPath).not.toHaveBeenCalled();
        expect(h.diagnostics.recordError).not.toHaveBeenCalled();
        expect(h.offline.submitWithIntegration).toHaveBeenCalledWith(
            "one115",
            MAGNET_SSIS,
            expect.objectContaining({ folderId: "5193736" }),
        );
    });

    it("auto-selects existing custom dir even when actors and detailText are empty", async () => {
        const actorFolders = { matchActors: vi.fn() };
        const dialog = { open: vi.fn(() => 1), close: vi.fn() };
        const h = createHarness({
            settings: {
                enable115OfflineOrganize: false,
                enable115ActorFolderMatch: true,
                enable115ActorAutoSelect: true,
                enable115ActorParseInfo: false,
                oneOneFiveActorOrder: "custom,actor,manual",
                oneOneFiveActorCustomDir: "/自定义/精选",
            },
            hostAdapter: {
                site: "javdb",
                locateListItems: () => [],
                readMovieInfo: () => ({ carNum: "SSIS-001", title: "", actress: "", actors: "" }),
            },
            actorFolders,
            dialog,
            offline: {
                ensureFolderPath: vi.fn(async (_id, dirPath) => ({
                    exists: dirPath === "自定义/精选",
                    folderId: dirPath === "自定义/精选" ? "666002" : "",
                    path: `/${dirPath}`,
                })),
            },
        });
        await h.controller.submitResource({}, MAGNET_SSIS, h.button);
        expect(actorFolders.matchActors).not.toHaveBeenCalled();
        expect(dialog.open).not.toHaveBeenCalled();
        expect(h.offline.submitWithIntegration).toHaveBeenCalledWith(
            "one115",
            MAGNET_SSIS,
            expect.objectContaining({ folderId: "666002" }),
        );
    });

    it("reuses customDirFolderId when choosing custom in actor route dialog (single read-only ensureFolderPath)", async () => {
        const ensureFolderPath = vi.fn(async (_id, dirPath) => ({
            exists: dirPath === "自定义/精选",
            folderId: dirPath === "自定义/精选" ? "666003" : "",
            path: `/${dirPath}`,
        }));
        const h = createHarness({
            settings: {
                enable115OfflineOrganize: false,
                enable115ActorFolderMatch: true,
                enable115ActorAutoSelect: false,
                oneOneFiveActorOrder: "custom,actor,manual",
                oneOneFiveActorCustomDir: "/自定义/精选",
            },
            actorFolders: {
                matchActors: vi.fn(async () => ({
                    status: "matched",
                    strong: false,
                    matchedActor: "三上悠亜",
                    candidates: [],
                })),
            },
            offline: { ensureFolderPath },
        });
        h.controller.dialog = createInteractiveDialog(h.dom, ({ rootEl }) => {
            queueMicrotask(() => rootEl.querySelector(".jhs-115-ar__custom-btn")?.click());
        });
        await h.controller.submitResource({}, MAGNET_SSIS, h.button);
        expect(ensureFolderPath).toHaveBeenCalledTimes(1);
        expect(h.offline.submitWithIntegration).toHaveBeenCalledWith(
            "one115",
            MAGNET_SSIS,
            expect.objectContaining({ folderId: "666003" }),
        );
    });

    it("falls back with notice and zero createFolder when custom dir is missing and has no ancestor", async () => {
        const createFolder = vi.fn();
        const h = createHarness({
            settings: {
                enable115OfflineOrganize: false,
                oneOneFiveOfflineFolderId: "5193736",
            },
            offline: {
                ensureFolderPath: vi.fn(async () => ({ exists: false, folderId: "", path: "" })),
                createFolder,
            },
            resolveActorFolderRoute: vi.fn(async () => ({ folderPath: "/不存在根/未建立" })),
        });
        await h.controller.submitResource({}, MAGNET_SSIS, h.button);
        expect(createFolder).not.toHaveBeenCalled();
        expect(h.notifications.info).toHaveBeenCalledWith(expect.stringContaining("尚未创建"));
        expect(h.offline.submitWithIntegration).toHaveBeenCalledWith(
            "one115",
            MAGNET_SSIS,
            expect.objectContaining({ folderId: "5193736" }),
        );
    });

    it.each(["truncated", "root-missing", "circuit-open"])("opens actor route dialog when matchActors returns status=%s", async (status) => {
        const h = createHarness({
            settings: { enable115ActorFolderMatch: true, enable115ActorAutoSelect: true },
            actorFolders: {
                matchActors: vi.fn(async () => ({
                    status,
                    strong: false,
                    matchedActor: "",
                    candidates: [],
                    ...(status === "truncated" ? { truncated: true } : {}),
                })),
            },
        });
        const dialogMock = createInteractiveDialog(h.dom, ({ rootEl }) => {
            queueMicrotask(() => rootEl.querySelector(".jhs-115-ar__cancel")?.click());
        });
        h.controller.dialog = dialogMock;
        await h.controller.submitResource({}, MAGNET_SSIS, h.button);
        expect(dialogMock.open).toHaveBeenCalledOnce();
        expect(h.offline.submitWithIntegration).not.toHaveBeenCalled();
    });

    it("blocks silent custom fallback and opens actor route dialog when autoSelect encounters root-invalid or pathUnverified", async () => {
        const makeCustomOffline = () => ({
            ensureFolderPath: vi.fn(async (_id, dirPath) => ({
                exists: dirPath === "自定目录/精选",
                folderId: dirPath === "自定目录/精选" ? "666010" : "",
                path: `/${dirPath}`,
            })),
        });

        const blockedCases = [
            {
                name: "root-invalid with custom first",
                order: "custom,actor,manual",
                matchResult: { status: "root-invalid", strong: false, matchedActor: "", candidates: [] },
                expectedText: "默认下载目录",
            },
            {
                name: "root-invalid with actor first",
                order: "actor,manual,custom",
                matchResult: { status: "root-invalid", strong: false, matchedActor: "", candidates: [] },
                expectedText: "设置 → 云盘 → 演员文件夹匹配",
            },
            {
                name: "empty + pathUnverified with custom first",
                order: "custom,actor,manual",
                matchResult: { status: "empty", strong: false, matchedActor: "", candidates: [], pathUnverified: true },
                expectedText: "未能核验",
            },
            {
                name: "matched + strong + pathUnverified with actor first",
                order: "actor,manual,custom",
                matchResult: {
                    status: "matched",
                    strong: true,
                    matchedActor: "三上悠亜",
                    pathUnverified: true,
                    candidates: [{ folderId: "777010", name: "三上悠亜", path: "/演员/三上悠亜", score: 100, strong: true }],
                },
                expectedText: "未能核验",
            },
        ];

        for (const testCase of blockedCases) {
            const h = createHarness({
                settings: {
                    enable115ActorFolderMatch: true,
                    enable115ActorAutoSelect: true,
                    oneOneFiveActorOrder: testCase.order,
                    oneOneFiveActorCustomDir: "/自定目录/精选",
                },
                actorFolders: { matchActors: vi.fn(async () => testCase.matchResult) },
                offline: makeCustomOffline(),
            });
            let capturedText = "";
            const dialogMock = createInteractiveDialog(h.dom, ({ rootEl }) => {
                capturedText = rootEl.textContent || "";
                queueMicrotask(() => rootEl.querySelector(".jhs-115-ar__cancel")?.click());
            });
            h.controller.dialog = dialogMock;
            await h.controller.submitResource({}, MAGNET_SSIS, h.button);
            expect(dialogMock.open, testCase.name).toHaveBeenCalledOnce();
            expect(capturedText, testCase.name).toContain(testCase.expectedText);
            expect(h.offline.submitWithIntegration, testCase.name).not.toHaveBeenCalled();
        }

        // Control: plain empty without pathUnverified under custom-first still auto-selects custom
        {
            const h = createHarness({
                settings: {
                    enable115ActorFolderMatch: true,
                    enable115ActorAutoSelect: true,
                    oneOneFiveActorOrder: "custom,actor,manual",
                    oneOneFiveActorCustomDir: "/自定目录/精选",
                },
                actorFolders: {
                    matchActors: vi.fn(async () => ({ status: "empty", strong: false, matchedActor: "", candidates: [] })),
                },
                offline: makeCustomOffline(),
            });
            const dialog = { open: vi.fn(() => 1), close: vi.fn() };
            h.controller.dialog = dialog;
            await h.controller.submitResource({}, MAGNET_SSIS, h.button);
            expect(dialog.open).not.toHaveBeenCalled();
            expect(h.offline.submitWithIntegration).toHaveBeenCalledWith(
                "one115",
                MAGNET_SSIS,
                expect.objectContaining({ folderId: "666010" }),
            );
        }
    });

    it("filters out ${actor}-${code}${suffix}-${title} work folder via real OneOneFiveActorFolderService and shows numeric filteredOut count in route dialog", async () => {
        const { OneOneFiveActorFolderService } = await import("../src/services/one-one-five-actor-folder-service.js");
        const workFolderName = "三上悠亜-SSIS-001-C-示例标题";
        const actorFolders = new OneOneFiveActorFolderService({
            offline: {
                getAccountIdentity: vi.fn(async () => ({ accountId: "10086" })),
                searchFolders: vi.fn(async () => ({
                    items: [{ folderId: "902", parentFolderId: "0", name: workFolderName }],
                    hasMore: false,
                })),
                ensureFolderPath: vi.fn(async () => ({ exists: false, folderId: "", path: "" })),
                listDirectory: vi.fn(async (_id, cid) => (
                    String(cid) === "5193736"
                        ? { path: "/默认下载", breadcrumbs: [{ folderId: "5193736", name: "默认下载" }] }
                        : { path: `/演员/${workFolderName}`, breadcrumbs: [{ folderId: String(cid), name: workFolderName }] }
                )),
            },
        });
        const h = createHarness({
            settings: {
                enable115ActorFolderMatch: true,
                enable115ActorAutoSelect: true,
                oneOneFiveActorOrder: "actor,manual,custom",
                oneOneFiveOfflineFolderId: "",
            },
            actorFolders,
        });
        let capturedText = "";
        const dialogMock = createInteractiveDialog(h.dom, ({ rootEl }) => {
            capturedText = rootEl.textContent || "";
            queueMicrotask(() => rootEl.querySelector(".jhs-115-ar__cancel")?.click());
        });
        h.controller.dialog = dialogMock;
        await h.controller.submitResource({}, MAGNET_SSIS, h.button);
        expect(dialogMock.open).toHaveBeenCalledOnce();
        expect(capturedText).toContain("已自动拦截 1 条");
        expect(capturedText).not.toContain(workFolderName);
        expect(h.offline.submitWithIntegration).not.toHaveBeenCalled();
    });

    it.each([
        "AUTH_REQUIRED",
        "LOGIN_REQUIRED",
        "TOKEN_EXPIRED",
        "TOKEN_MISSING",
        "PAN115_AUTH_REQUIRED",
        "SUBMISSION_ACCOUNT_CHANGED",
        "PAN115_ACCOUNT_MISMATCH",
        "SUBMISSION_ACCOUNT_UNVERIFIED",
        "ACCOUNT_MISMATCH",
        "ACCOUNT_UNVERIFIED",
    ])("treats dispatched %s without details as explicit AUTH_REQUIRED rejection instead of OUTCOME_UNKNOWN", async (authCode) => {
        const { JhsError, JHS_ERROR_CODES } = await import("../src/core/jhs-error.js");
        const h = createHarness({
            settings: { enable115OfflineOrganize: false },
        });
        h.offline.submitWithIntegration.mockImplementationOnce(async (_id, _url, opts) => {
            opts?.onMutationDispatch?.();
            if (JHS_ERROR_CODES.includes(authCode)) {
                throw new JhsError(authCode, `auth rejected: ${authCode}`, { source: "one115" });
            }
            throw Object.assign(new Error(`auth rejected: ${authCode}`), { code: authCode });
        });

        const result = await h.controller.submitResource({}, MAGNET_SSIS, h.button, null, null, { returnResult: true });

        expect(result).toMatchObject({ ok: false, status: "failed", code: "AUTH_REQUIRED" });
        expect(result.code).not.toBe("OUTCOME_UNKNOWN");
        expect(h.state.appendOfflineHistory).toHaveBeenCalledWith(expect.objectContaining({
            status: "failed",
            submissionOutcome: "failed",
            errorCode: authCode,
        }));
        expect(h.notifications.info).not.toHaveBeenCalledWith(expect.stringContaining("提交结果待确认"));
    });
});
