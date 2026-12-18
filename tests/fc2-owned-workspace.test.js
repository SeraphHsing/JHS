import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { createImageViewer } from "../src/core/image-viewer.js";
import { bindJavDbWantService, getJavDbWantWatchState, markJavDbWantWatch } from "../src/core/javdb-api.js";
import { createFc2DetailShell, createFc2DetailContext } from "../src/ui/detail/fc2-detail-workspace.js";
import { JavDbWantService } from "../src/services/javdb-want-service.js";
import { JSDOM } from "jsdom";
import jqueryFactory from "jquery";
import { afterEach, describe, expect, it, vi } from "vitest";
import javdbManifest, { createJavDbAdapter } from "../src/integrations/javdb/manifest.js";
import { createIntegrationRequestFacade } from "../src/app/integration-registry.js";
import { HttpService } from "../src/services/http-service.js";
import { ExternalUrlPolicy } from "../src/services/external-url-policy.js";
import { CacheService } from "../src/services/cache-service.js";
import { assessMagnetQuality } from "../src/core/magnet-quality.js";
import { Fc2WorkspaceService as Fc2Plugin } from "../src/features/detail/fc2-workspace-service.js";
import { Fc2WorkspaceService } from "../src/features/detail/fc2-workspace-service.js";

const cleanup = [];
afterEach(() => {
    for (const release of cleanup.splice(0).reverse()) release();
    vi.unstubAllGlobals();
});

function loadWorkspace() {
    const dom = new JSDOM('<main id="host"></main>', { url: "https://javdb.com/users/collection_codes" });
    const $ = jqueryFactory(dom.window);
    vi.stubGlobal("$", $);
    cleanup.push(() => dom.window.close());
    return { $, dom };
}

function loadResolver(responseFactory) {
    const requests = [], get = vi.fn(responseFactory), port = { request: async options => {
        requests.push(options);
        return { status: 200, data: await get(options), finalUrl: options.url };
    } };
    const http = new HttpService(port, new ExternalUrlPolicy(), { cache: new CacheService() });
    const adapter = createJavDbAdapter(createIntegrationRequestFacade(http, javdbManifest), () => "signature");
    return { resolveId: carNum => adapter.resolveMovie({ carNum }).then(value => value?.movieId || null), get, requests };
}

function loadWantApi({ encryptedToken = "encrypted", response = { success: 1 } } = {}) {
    const request = vi.fn(async () => ({ data: response }));
    const invalidate = vi.fn(async () => {});
    const service = new JavDbWantService({
        credential: { get: async () => encryptedToken ? "token:" + encryptedToken : "", remove() {} },
        sign: () => "fixture-signature", http: { request }, invalidate,
    });
    cleanup.push(bindJavDbWantService(service), () => service.dispose());
    return { markWant: markJavDbWantWatch, getWantState: getJavDbWantWatchState, request, invalidate };
}

function loadImageViewer() {
    const dom = new JSDOM('<div id="gallery"><img src="a.jpg"><img src="b.jpg"></div>'), $ = jqueryFactory(dom.window), instances = [];
    class ViewerMock {
        constructor(host, options) { this.host = host, this.options = options, this.viewerData = { width: 1000, height: 800 }, this.imageData = { width: 400, height: 200, naturalWidth: 400, naturalHeight: 200 }, this.viewed = true, this.footer = dom.window.document.createElement("div"), this.zoomTo = vi.fn(), this.moveTo = vi.fn(), this.resize = vi.fn(), this.prev = vi.fn(), this.next = vi.fn(), this.destroy = vi.fn(), instances.push(this); }
        show() {}
        destroy() {}
    }
    for (const [key, value] of Object.entries({
        window: dom.window, document: dom.window.document, $,
        Viewer: ViewerMock, MutationObserver: dom.window.MutationObserver,
    })) vi.stubGlobal(key, value);
    const scope = new LifecycleScope("viewer-test");
    dom.window.showImageViewer = createImageViewer(scope);
    cleanup.push(() => { scope.dispose(); dom.window.close(); });
    return { dom, instances, scope };
}

describe("FC2 owned detail workspace", () => {
    it("preserves the current native magnet result when an older request fails late", async () => {
        const { $, dom } = loadWorkspace(), root = $('<div><div data-jhs-role="native-magnets"></div></div>').appendTo("#host");
        let rejectOld;
        const listNative = vi.fn().mockImplementationOnce(() => new Promise((_, reject) => { rejectOld = reject; })).mockResolvedValueOnce([]);
        const scope = new LifecycleScope("fc2-magnet-request"), service = new Fc2WorkspaceService({ runtimeServices: { magnet: { listNative }, scope: () => Promise.resolve(scope) } });
        cleanup.push(() => scope.dispose());
        const context = { root, movieId: "movie-1", isAlive: () => root[0].isConnected, namespace: ".fixture" };
        const pending = service.fetchAndRenderNativeMagnets(context);
        await service.fetchAndRenderNativeMagnets(context);
        rejectOld(new Error("earlier request failed"));
        await pending;
        expect(listNative).toHaveBeenCalledTimes(2);
        expect(dom.window.document.querySelector('[data-jhs-role="native-magnets"]').textContent).toContain("暂无站内磁力");
        expect(root.text()).not.toContain("站内磁力加载失败");
    });

    it("ensures the lazy 123AV adapter before loading a 123AV detail workspace", async () => {
        const adapter = {
            resolveMovieId: vi.fn(async () => "movie-1"),
            loadDetail: vi.fn(async () => {}),
        };
        const ensureFc2Catalog = vi.fn(async () => adapter);
        const service = new Fc2WorkspaceService({ runtimeServices: { ensureFc2Catalog } });
        vi.spyOn(service, "configureJavDbWantButton").mockResolvedValue(undefined);
        vi.spyOn(service, "mountPanels").mockResolvedValue(undefined);
        vi.spyOn(service, "fetchAndRenderNativeMagnets").mockResolvedValue(undefined);
        vi.spyOn(service, "applyFc2Translation").mockResolvedValue(undefined);
        const context = { isAlive: () => true, carNum: "FC2-123", url: "https://www.123av.com/videos/123" };

        await service.load123AvDetail(context);
        await Promise.resolve();

        expect(ensureFc2Catalog).toHaveBeenCalledOnce();
        expect(adapter.resolveMovieId).toHaveBeenCalledWith("FC2-123");
        expect(adapter.loadDetail).toHaveBeenCalledWith(context, context.url);
        expect(service.fetchAndRenderNativeMagnets).toHaveBeenCalledWith(context, "movie-1");
    });

    it("never builds a private FC2 URL without a resolved movie id", async () => {
        const openPage = vi.fn();
        const plugin = new Fc2Plugin({ runtimeServices: { ui: { openPage } } });
        expect(() => plugin.createFc2PageUrl(null, "FC2-123", "/v/abc")).toThrow("movieId");
        await plugin.openFc2Page(null, "FC2-123", "/v/abc", { newTab: true });
        expect(openPage).toHaveBeenCalledWith("/v/abc", "FC2-123", true, { newTab: true });
        vi.unstubAllGlobals();
    });
    it("uses an HTML dialog host and destroys the mounted workspace when the dialog closes", () => {
        const { $, dom } = loadWorkspace();
        let options;
        const dialog = { open: vi.fn(value => {
            options = value;
            expect(typeof value.content).toBe("string");
            const layer = $("<div></div>").html(value.content).appendTo("#host");
            value.success(layer[0], 4);
            return 4;
        }) };
        const setupEscClose = vi.fn(), service = new Fc2WorkspaceService({ runtimeServices: { dialog, ui: { setupEscClose } } });
        const destroy = vi.fn();
        const mount = vi.spyOn(service, "mountFc2Detail").mockReturnValue({ destroy });
        const url = "https://javdb.com/v/synthetic";
        expect(service.openFc2Dialog("test-id", "FC2-100", url, { source: "123av" })).toBe(4);
        expect(mount.mock.calls[0][0][0]).toBe(dom.window.document.querySelector(".jhs-fc2-dialog-host"));
        expect(mount.mock.calls[0][1]).toMatchObject({ movieId: "test-id", carNum: "FC2-100", url, source: "123av", mode: "dialog" });
        expect(setupEscClose).toHaveBeenCalledWith(4);
        options.end();
        expect(destroy).toHaveBeenCalledOnce();
    });

    it("restores the FC2 third-party slot when its Feature adapter attaches after page startup", () => {
        const dom = new JSDOM('<main id="host"><div class="jhs-fc2-workspace"><div data-jhs-slot="resources"><section class="jhs-fc2-resource-group"><div data-jhs-role="native-magnets"></div></section><section class="jhs-fc2-resource-group"><div data-jhs-role="magnet-hub"></div></section></div></div></main>', { url: "https://javdb.com/users/collection_codes" });
        const $ = jqueryFactory(dom.window), workspace = $(dom.window.document.querySelector(".jhs-fc2-workspace")), resources = workspace.find('[data-jhs-slot="resources"]');
        const context = { root: workspace, isAlive: () => true, getSlot: () => resources, otherSiteGeneration: 0 };
        workspace.data("jhsFc2Context", context);
        const adapter = {};
        let externalSites = adapter;
        const plugin = new Fc2Plugin({ readExternalSites: () => externalSites });
        const mount = vi.spyOn(plugin, "mountFc2OtherSites").mockImplementation(() => {});
        vi.stubGlobal("$", $);
        try {
            plugin.refreshExternalSites();
            const sitesGroup = resources.find('[data-jhs-role="other-sites"]').closest(".jhs-fc2-resource-group");
            expect(sitesGroup).toHaveLength(1);
            expect(sitesGroup.next().find('[data-jhs-role="magnet-hub"]')).toHaveLength(1);
            expect(mount).toHaveBeenCalledOnce();
            expect(mount.mock.calls[0][0]).toBe(context);
            expect(mount.mock.calls[0][1][0]).toBe(sitesGroup[0]);
            expect(mount.mock.calls[0][2]).toBe(adapter);

            externalSites = null;
            plugin.refreshExternalSites();
            expect(resources.find('[data-jhs-role="other-sites"]')).toHaveLength(0);
            expect(context.otherSiteGeneration).toBe(1);
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });

    it("opens the selected gallery image with navigation and centers it in both axes", () => {
        const { dom, instances, scope } = loadImageViewer(), gallery = dom.window.document.querySelector("#gallery"), selected = gallery.querySelectorAll("img")[1];
        dom.window.showImageViewer(selected, "", { galleryRoot: gallery, imageKind: "photo" });
        const viewer = instances[0];
        expect(viewer.host.querySelectorAll("img")).toHaveLength(2);
        expect(viewer.options.initialViewIndex).toBe(1);
        expect(viewer.options.zoomOnWheel).toBe(true);
        expect(viewer.options.slideOnTouch).toBe(true);
        expect(viewer.options.loop).toBe(false);
        viewer.options.viewed();
        expect(viewer.zoomTo).toHaveBeenCalledWith(2.5);
        expect(viewer.moveTo).toHaveBeenCalledWith(0, 150);
        scope.dispose(); dom.window.close();
    });

    it("replaces an opening viewer and ignores its late callbacks", () => {
        const {dom,instances,scope}=loadImageViewer(), images=dom.window.document.querySelectorAll("img");
        dom.window.showImageViewer(images[0]);
        dom.window.showImageViewer(images[1]);
        expect(instances[0].destroy).toHaveBeenCalledOnce();
        instances[0].options.viewed(); instances[0].options.hidden();
        expect(instances[0].zoomTo).not.toHaveBeenCalled();
        expect(instances[1].destroy).not.toHaveBeenCalled();
        expect(dom.window.document.body.style.overflow).toBe("hidden");
        scope.dispose();
        expect(instances[1].destroy).toHaveBeenCalledOnce();
        expect(dom.window.document.body.style.overflow).toBe("");
        dom.window.close();
    });

    it("contains FC2 previews in their owner and shares screenshots without eager full image loading", () => {
        const { dom, instances, scope } = loadImageViewer(), document = dom.window.document;
        document.body.innerHTML = '<div class="layui-layer"><div class="layui-layer-content"><div class="jhs-fc2-workspace"><div data-jhs-slot="gallery"><div id="gallery"><img src="https://example.test/a.jpg"><img src="https://example.test/b.jpg"></div><button><img id="sheet" src="https://example.test/sheet.jpg"></button></div></div></div></div>';
        const selected = document.querySelector("#sheet"), workspace = document.querySelector(".jhs-fc2-workspace");
        dom.window.showImageViewer(selected, "", {imageKind:"contact-sheet"});
        const viewer = instances[0];
        expect(viewer.host.parentElement).toBe(document.body);
        expect(viewer.options.inline).not.toBe(true);
        expect(viewer.options.initialViewIndex).toBe(0);
        expect(viewer.options.slideOnTouch).toBe(false);
        expect(viewer.options.url).toBe("data-jhs-viewer-source");
        expect([...viewer.host.querySelectorAll("img")].map(image => image.getAttribute(viewer.options.url))).toEqual(["https://example.test/sheet.jpg"]);
        expect([...viewer.host.querySelectorAll("img")].every(image => image.src.startsWith("data:image/"))).toBe(true);
        expect(workspace.inert).toBe(true);
        viewer.options.viewed();
        expect(viewer.zoomTo).toHaveBeenCalledWith(2.5);
        scope.dispose();
        expect(document.querySelector(".jhs-image-viewer-host")).toBeNull();
        expect(document.querySelector(".jhs-image-viewer-owner")).toBeNull();
        expect(workspace.inert).toBeFalsy();
        dom.window.close();
    });

    it("releases per-viewer subscriptions on repeated close and preserves unrelated scroll styles", () => {
        const {dom,instances,scope}=loadImageViewer();
        dom.window.document.body.style.overflow="clip";
        for(let i=0;i<5;i++) {
            dom.window.showImageViewer("https://example.test/image.png");
             instances[i].options.hidden();
            expect(scope.cleanups.size).toBe(0);
            expect(dom.window.document.querySelectorAll(".temporary-container")).toHaveLength(0);
            expect(dom.window.document.body.style.overflow).toBe("clip");
        }
        scope.dispose(); dom.window.close();
    });

    it("exposes a frozen list-navigation capability without exposing the plugin instance", async () => {
        const openPage = vi.fn();
        const plugin = new Fc2Plugin({ runtimeServices: { ui: { openPage } } });
        Object.assign(plugin, {
            resolveMovieIdForRecord: vi.fn(async () => "movie-id"),
            resolveFc2Source: vi.fn(async () => "123av"),
            openFc2Page: vi.fn(async () => true),
            openFc2Dialog: vi.fn(),
        });
        const capability = plugin.getListNavigationCapability();
        expect(Object.isFrozen(capability)).toBe(true);
        await expect(capability.resolveMovieIdForRecord("FC2-123", "/v/fc2")).resolves.toBe("movie-id");
        await expect(capability.resolveFc2Source({ url: "/v/fc2" })).resolves.toBe("123av");
        await capability.openFc2Page("movie-id", "FC2-123", "/v/fc2", { newTab: true }, { source: "123av" });
        capability.openFc2Dialog("movie-id", "FC2-123", "/v/fc2", { source: "123av" });
        expect(plugin.resolveMovieIdForRecord).toHaveBeenCalledWith("FC2-123", "/v/fc2");
        expect(plugin.openFc2Page).toHaveBeenCalledWith("movie-id", "FC2-123", "/v/fc2", { newTab: true }, { source: "123av" });
        expect(plugin.openFc2Dialog).toHaveBeenCalledWith("movie-id", "FC2-123", "/v/fc2", { source: "123av" });

        const event = { button: 1 };
        capability.openNativeFallback("/v/fc2", "FC2-123", { event, newTab: true });
        expect(openPage).toHaveBeenCalledWith("/v/fc2", "FC2-123", true, { event, newTab: true });
        vi.unstubAllGlobals();
    });

    it("assesses explicit HD and subtitle tags even when the title has no marker", () => {
        const assessed = assessMagnetQuality({ title: "FC2-123", hasHdTag: true, hasSubtitleTag: true, seeders: 0 });
        expect(assessed.highQuality).toBe(true), expect(assessed.subtitle).toBe(true), expect(assessed.score.resolution).toBe(20), expect(assessed.score.subtitle).toBe(20);
    });

    it("creates fixed slots in display order and keeps two contexts isolated", () => {
        const { $ } = loadWorkspace(), host = $("#host"), firstShell = createFc2DetailShell({ carNum: "fc2-123", source: "fc2", mode: "page" }).appendTo(host), secondShell = createFc2DetailShell({ carNum: "fc2-456", source: "123av", mode: "dialog" }).appendTo(host);
        const first = createFc2DetailContext(firstShell, { carNum: "FC2-123" }), second = createFc2DetailContext(secondShell, { carNum: "FC2-456" });
        expect(firstShell.find("[data-jhs-section]").map(((index, node) => $(node).attr("data-jhs-section"))).get()).toEqual([ "summary", "gallery", "resources", "reviews", "related" ]);
        first.getSlot("gallery").append("<span>first</span>"), second.getSlot("gallery").append("<span>second</span>");
        expect(first.getSlot("gallery").text()).toBe("first"), expect(second.getSlot("gallery").text()).toBe("second");
    });

    it("disconnects owned lifecycle resources and rejects commits after destroy", () => {
        const { $ } = loadWorkspace(), shell = createFc2DetailShell({ carNum: "FC2-123" }).appendTo($("#host")), detail = createFc2DetailContext(shell), observer = { disconnect: vi.fn() };
        detail.addObserver(observer), expect(detail.isAlive()).toBe(true), detail.destroy();
        expect(detail.isAlive()).toBe(false), expect(observer.disconnect).toHaveBeenCalledOnce();
    });

    it("promotes valid initialMovie metadata onto jhsMovieContext and filters sentinel titles", () => {
        const { $ } = loadWorkspace();
        const shell = createFc2DetailShell({ carNum: "FC2-777", source: "123av", mode: "dialog" }).appendTo("#host");
        const detail = createFc2DetailContext(shell, {
            carNum: "FC2-777",
            url: "https://123av.com/v/fc2-777",
            source: "123av",
            mode: "dialog",
            initialMovie: {
                title: "  来自列表的有效标题  ",
                releaseDate: "2026-12-01",
                coverUrl: "https://images.example.test/fc2-777.jpg",
                maker: "测试卖家A",
                actress: "测试演员A",
            },
        });
        const stored = shell.data("jhsMovieContext");
        expect(Object.isFrozen(stored)).toBe(true);
        expect(stored).toMatchObject({
            carNum: "FC2-777",
            title: "来自列表的有效标题",
            releaseDate: "2026-12-01",
            coverUrl: "https://images.example.test/fc2-777.jpg",
            maker: "测试卖家A",
            actress: "测试演员A",
        });

        const sentinelShell = createFc2DetailShell({ carNum: "FC2-778", source: "123av", mode: "dialog" }).appendTo("#host");
        const sentinelContext = createFc2DetailContext(sentinelShell, {
            carNum: "FC2-778",
            mode: "dialog",
            initialMovie: { title: "  Loading...  ", releaseDate: "2026-12-02" },
        });
        expect(sentinelShell.data("jhsMovieContext").title).toBeUndefined();
        expect(sentinelContext.movieContext.title).toBeUndefined();
        expect(sentinelShell.data("jhsMovieContext").releaseDate).toBe("2026-12-02");
    });

    it("syncs renderSummary metadata and seller element without overwriting valid fields with sentinels or blanks", () => {
        const { $ } = loadWorkspace();
        const shell = createFc2DetailShell({ carNum: "FC2-888", source: "fc2", mode: "dialog" }).appendTo("#host");
        shell.find('[data-jhs-slot="summary"]').append('<div data-jhs-role="summary-content"></div>');
        const context = createFc2DetailContext(shell, {
            carNum: "FC2-888",
            mode: "dialog",
            initialMovie: { title: "  无标题 ", coverUrl: "https://images.example.test/initial.jpg" },
        });
        expect(shell.data("jhsMovieContext").title).toBeUndefined();

        const service = new Fc2WorkspaceService();
        service.renderSummary(context, { title: "加载中…", releaseDate: "" });
        expect(shell.data("jhsMovieContext").title).toBeUndefined();
        expect(shell.find('[data-jhs-role="seller"]')).toHaveLength(0);

        service.renderSummary(context, {
            title: "  异步真实标题  ",
            releaseDate: "2026-12-10",
            maker: "卖家工作室",
            coverUrl: "https://images.example.test/async-cover.jpg",
            imageUrls: ["https://images.example.test/shot-1.jpg"],
            actors: [{ id: "10", name: "素人女优", gender: 0 }],
        });
        const synced = shell.data("jhsMovieContext");
        expect(Object.isFrozen(synced)).toBe(true);
        expect(context.movieContext).toBe(synced);
        expect(synced).toMatchObject({
            carNum: "FC2-888",
            title: "异步真实标题",
            releaseDate: "2026-12-10",
            maker: "卖家工作室",
            coverUrl: "https://images.example.test/async-cover.jpg",
            imageUrls: ["https://images.example.test/shot-1.jpg"],
        });
        expect(synced.actors).toEqual([{ id: "10", name: "素人女优", gender: 0 }]);
        expect(shell.find('[data-jhs-role="seller"]').text()).toContain("卖家工作室");

        service.renderSummary(context, {
            title: "无标题",
            releaseDate: "",
            maker: "",
            coverUrl: null,
            imageUrls: [],
            actors: [],
        });
        const preserved = shell.data("jhsMovieContext");
        expect(preserved).toMatchObject({
            title: "异步真实标题",
            releaseDate: "2026-12-10",
            maker: "卖家工作室",
            coverUrl: "https://images.example.test/async-cover.jpg",
            imageUrls: ["https://images.example.test/shot-1.jpg"],
        });
        expect(preserved.actors).toEqual([{ id: "10", name: "素人女优", gender: 0 }]);
        expect(shell.find('[data-jhs-role="seller"]').text()).toContain("卖家工作室");
    });

    it("syncs magnetWorkspace.movieContext, derives actress/releaseDate aliases, and ignores case-insensitive sentinels", () => {
        const { $ } = loadWorkspace();
        const shell = createFc2DetailShell({ carNum: "FC2-999", source: "123av", mode: "dialog" }).appendTo("#host");
        shell.find('[data-jhs-slot="summary"]').append('<div data-jhs-role="summary-content"></div>');
        const context = createFc2DetailContext(shell, {
            carNum: "FC2-999",
            mode: "dialog",
            initialMovie: {
                title: "  LOADING...  ",
                cover: "https://images.example.test/cover-alias.jpg",
                publishTime: "2026-12-12",
                actors: [
                    { id: "1", name: "男优甲", gender: 1 },
                    { id: "2", name: "女优乙", gender: 0 },
                ],
            },
        });
        expect(context.movieContext.title).toBeUndefined();
        expect(context.movieContext.coverUrl).toBe("https://images.example.test/cover-alias.jpg");
        expect(context.movieContext.releaseDate).toBe("2026-12-12");
        expect(context.movieContext.publishTime).toBe("2026-12-12");
        expect(context.movieContext.actress).toBe("女优乙");

        const activeMagnetWorkspace = { disposed: false, movieContext: null };
        context.magnetWorkspace = activeMagnetWorkspace;
        const service = new Fc2WorkspaceService();
        service.renderSummary(context, { title: " 加载中... " });
        expect(context.movieContext.title).toBeUndefined();
        expect(activeMagnetWorkspace.movieContext).toBe(context.movieContext);

        service.renderSummary(context, { title: "正式影片标题" });
        expect(activeMagnetWorkspace.movieContext.title).toBe("正式影片标题");
        expect(shell.find(".jhs-fc2-title .current-title").text()).toBe("正式影片标题");

        const disposedMagnetWorkspace = { disposed: true, movieContext: "stale" };
        context.magnetWorkspace = disposedMagnetWorkspace;
        service.renderSummary(context, { title: "无标题", releaseDate: "" });
        expect(disposedMagnetWorkspace.movieContext).toBe("stale");
        expect(shell.find(".jhs-fc2-title .current-title").text()).toBe("正式影片标题");
        expect(shell.find('[data-jhs-role="publish-time"]').text()).toBe("2026-12-12");
    });
});

describe("JavDB exact movie resolver", () => {
    it("deduplicates concurrent requests and only accepts an exact normalized number", async () => {
        let release;
        const pending = new Promise(resolve => (release = resolve)), loaded = loadResolver(() => pending);
        const first = loaded.resolveId("FC2-123"), second = loaded.resolveId("fc2-123");
        release({ data: { movies: [ { id: "wrong", number: "FC2-1234" }, { id: "right", number: "FC2-123" } ] } });
        await expect(Promise.all([ first, second ])).resolves.toEqual([ "right", "right" ]), expect(loaded.get).toHaveBeenCalledOnce();
        expect(loaded.requests).toHaveLength(1);
        expect(loaded.requests[0]).toMatchObject({ providerId: "javdb", cacheScope: "public", ttlMs: 7 * 864e5 });
    });

    it("uses a short negative cache value but does not convert network errors into misses", async () => {
        const miss = loadResolver(async () => ({ data: { movies: [ { id: "near", number: "FC2-999" } ] } }));
        await expect(miss.resolveId("FC2-123")).resolves.toBeNull(), expect(miss.get).toHaveBeenCalledOnce();
        const failed = loadResolver(async () => { throw new Error("network"); });
        await expect(failed.resolveId("FC2-123")).rejects.toThrow("network"), expect(failed.get).toHaveBeenCalledOnce();
    });
});

describe("JavDB native want action", () => {
    it("reads an existing authenticated want-watch state before enabling the action", async () => {
        const api = loadWantApi({ response: { data: { movies: [ { id: "movie-123" } ] } } });
        await expect(api.getWantState("movie-123")).resolves.toBe(true);
        expect(api.request).toHaveBeenCalledWith(expect.objectContaining({
            method: "GET", url: expect.stringContaining("/v2/users/review_movies?status=want_watch"),
            headers: expect.objectContaining({ authorization: "Bearer token:encrypted" }),
        }), expect.any(LifecycleScope));
    });

    it("submits want_watch to the JavDB account and invalidates cached details", async () => {
        const api = loadWantApi();
        await expect(api.markWant("movie-123")).resolves.toEqual({ success: 1 });
        expect(api.request).toHaveBeenCalledOnce();
        const [{ method, url, body, headers }] = api.request.mock.calls[0];
        expect(method).toBe("POST"), expect(url).toBe("https://jdforrepam.com/api/v1/movies/movie-123/reviews");
        expect(body).toContain('name="status"\r\n\r\nwant_watch'), expect(body).toContain('name="score"\r\n\r\n0'), expect(headers.authorization).toBe("Bearer token:encrypted");
        expect(api.invalidate).toHaveBeenCalledWith("movie-123");
    });

    it("requires login before sending the native want action", async () => {
        const api = loadWantApi({ encryptedToken: "" });
        await expect(api.markWant("movie-123")).rejects.toMatchObject({ code: "LOGIN_REQUIRED" });
        expect(api.request).not.toHaveBeenCalled();
    });
});

it("clears a third-party site's error as soon as retry starts", async () => {
    const { $ } = loadWorkspace();
    const root = $('<main><section><div data-jhs-role="other-sites"></div></section></main>').appendTo("#host");
    const group = root.find("section");
    const service = new Fc2WorkspaceService({ runtimeServices: { settings: { snapshot: () => ({}) } } });
    const loadOtherSite = vi.fn().mockRejectedValueOnce(new Error("offline")).mockImplementationOnce(async (_code, _carNum, { target }) => {
        expect(target.find(".jhs-fc2-state")).toHaveLength(0);
        return $("<a>站点入口</a>").appendTo(target);
    });
    const context = { root, carNum: "FC2-1234567", isAlive: () => root[0].isConnected };
    cleanup.push(() => context.otherSitesScope?.dispose());
    service.mountFc2OtherSites(context, group, { loadOtherSite });
    await vi.waitFor(() => expect(group.find(".jhs-fc2-state").text()).toContain("第三方站点加载失败"));
    group.find(".jhs-fc2-state button").trigger("click");
    await vi.waitFor(() => expect(group.find("a").text()).toBe("站点入口"));
    expect(group.find(".jhs-fc2-state")).toHaveLength(0);
});

it("keeps existing native magnet rows and updates offline actions when either provider changes", async () => {
    const { $, dom } = loadWorkspace(), scope = new LifecycleScope("fc2:offline");
    const shell = createFc2DetailShell({ carNum: "FC2-123" }).appendTo("#host");
    const context = createFc2DetailContext(shell, { carNum: "FC2-123" });
    context.movieId = "abc";
    context.getSlot("resources").append('<div data-jhs-role="native-magnets"></div>');
    const values = { enable123Offline: true, enable115Offline: false, magnetDisplayMode: "native-dialog" };
    const settings = Object.assign(new dom.window.EventTarget(), { snapshot: () => values });
    const listNative = vi.fn(async () => [{ hash: "a".repeat(40), title: "磁力" }]);
    const service = new Fc2WorkspaceService({ runtimeServices: { settings, magnet: { listNative, assess: assessMagnetQuality }, scope: () => Promise.resolve(scope) } });
    cleanup.push(() => { context.destroy(); scope.dispose(); });
    service.bindFc2FeatureLifecycle(context);
    await service.fetchAndRenderNativeMagnets(context);
    const action = shell.find('[data-jhs-offline-owner="fc2"]')[0];
    const send = (...names) => settings.dispatchEvent(new dom.window.CustomEvent("settings.changed", { detail: { names } }));
    expect(action.hidden).toBe(false);
    values.enable123Offline = false;
    send("enable123Offline");
    expect(action.hidden).toBe(true);
    values.enable115Offline = true;
    send("enable115Offline");
    expect(action.hidden).toBe(false);
    expect(listNative).toHaveBeenCalledOnce();
});

describe("FC2 dual-tab MagnetWorkspace, slot order, and UpgradeRequired fallback", () => {
    function createDualTabEnv(overrides = {}) {
        const { $, dom } = loadWorkspace();
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);
        const scope = new LifecycleScope("fc2-dual-tab");
        const values = {
            magnetDisplayMode: "native-replace",
            nativeMagnetDefaultTab: "native",
            magnetSortMode: "quality",
            enableMagnetsFilter: "no",
            enable123Offline: true,
            enable115Offline: false,
            enableLoadScreenShot: "no",
            enableLoadOtherSite: "no",
            translateTitle: "no",
            ...(overrides.settingsValues || {}),
        };
        const settings = Object.assign(new dom.window.EventTarget(), {
            snapshot: () => values,
            set: vi.fn(async (k, v) => { values[k] = v; }),
        });
        const events = {
            on: vi.fn(() => () => {}),
        };
        const builtInSources = overrides.builtInSources ?? [{ id: "u9a9", name: "U9A9", enabled: true }];
        const aggregate = overrides.aggregate ?? vi.fn(async () => ({
            keyword: "FC2-PPV-123",
            items: [{ title: "FC2-123 U9A9", magnet: "magnet:?xt=urn:btih:" + "b".repeat(40), sourceKey: "u9a9", sourceLabel: "U9A9" }],
            allItems: [{ title: "FC2-123 U9A9", magnet: "magnet:?xt=urn:btih:" + "b".repeat(40), sourceKey: "u9a9", sourceLabel: "U9A9" }],
            completedCount: 1,
            totalCount: 1,
            hiddenCount: 0,
            sourceStates: { u9a9: { id: "u9a9", name: "U9A9", status: "ok", count: 1 } },
            done: true,
        }));
        const magnet = {
            listNative: overrides.listNative ?? vi.fn(async () => []),
            assess: assessMagnetQuality,
            applyRules: (items) => items,
            seedNativeRows: vi.fn(),
            getResolvedBuiltInSources: () => builtInSources,
            aggregate,
            retryFailedSources: vi.fn(async (snap) => snap),
        };
        const logger = { warn: vi.fn(), error: vi.fn(), info: vi.fn() };
        const runtimeServices = {
            settings,
            magnet,
            movie: {
                detail: vi.fn(async () => ({ title: "FC2 Fixture", carNum: "FC2-123", imageUrls: [] })),
                sourceUrls: () => [],
            },
            review: overrides.review ?? { list: vi.fn(async () => []) },
            related: overrides.related ?? { list: vi.fn(async () => []) },
            keywordRules: { getReviewKeywords: async () => [] },
            translation: { enabled: false },
            state: { getState: vi.fn(async () => ({})), patch: vi.fn(async () => ({})), subscribe: vi.fn(() => () => {}) },
            events,
            ui: { jquery: $, openImageViewer: vi.fn(), setupEscClose: vi.fn(), formatDate: (v) => String(v || "") },
            clipboard: { copyText: vi.fn(async () => true) },
            notifications: { error: vi.fn(), ok: vi.fn(), info: vi.fn() },
            screenshot: { isEnabled: () => false },
            offline: overrides.offline ?? null,
            scope: () => Promise.resolve(scope),
            logger,
        };
        if (overrides.omitMagnet) delete runtimeServices.magnet;
        const service = new Fc2WorkspaceService({
            runtimeServices,
            readMagnetHub: overrides.readMagnetHub ?? (() => null),
            readExternalSites: overrides.readExternalSites ?? (() => null),
        });
        cleanup.push(() => scope.dispose());
        return { $, dom, scope, values, settings, magnet, aggregate, logger, service };
    }

    it("mounts dual-tab MagnetWorkspace by default, keeps non-empty native items on native tab, and applies offline receipts", async () => {
        const hash = "a".repeat(40);
        const receiptRead = vi.fn(async () => ({ state: "submitted", at: Date.now() }));
        const listNative = vi.fn(async () => [{ hash, title: "FC2-123 4K 中字", hasHdTag: true, hasSubtitleTag: true, sizeMb: 2048, fileCount: 2, createdAt: "2026-12-10" }]);
        const env = createDualTabEnv({
            listNative,
            offline: { receipts: { read: receiptRead } },
        });
        const context = env.service.mountFc2Detail(env.$("#host"), { movieId: "movie-1", carNum: "FC2-123", url: "https://javdb.com/v/movie-1", source: "fc2", mode: "page" });
        cleanup.push(() => context.destroy());

        await vi.waitFor(() => expect(context.root.find('.jhs-magnet-ws [data-tab="native"]').text()).toContain("站内磁力 (1)"));
        expect(context.root.find(".jhs-magnet-ws")).toHaveLength(1);
        expect(context.root.find('[data-jhs-role="native-magnets"]')).toHaveLength(1);
        expect(context.root.find('[data-jhs-action="magnet-hub"]')).toHaveLength(1);
        expect(context.root.find('.jhs-magnet-ws [data-tab="native"]').attr("aria-selected")).toBe("true");
        expect(env.aggregate).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(context.root.find(".jhs-magnet-receipt").text()).toContain("已离线"));

        // Clicking [data-jhs-action="magnet-hub"] switches to aggregate tab and lazy-loads
        context.root.find('[data-jhs-action="magnet-hub"]').trigger("click");
        await vi.waitFor(() => expect(env.aggregate).toHaveBeenCalledOnce());
        expect(context.root.find('.jhs-magnet-ws [data-tab="aggregate"]').attr("aria-selected")).toBe("true");
    });

    it("auto-switches to aggregate tab when native magnets are empty", async () => {
        const env = createDualTabEnv({ listNative: vi.fn(async () => []) });
        const context = env.service.mountFc2Detail(env.$("#host"), { movieId: "movie-1", carNum: "FC2-123", url: "https://javdb.com/v/movie-1", source: "fc2", mode: "page" });
        cleanup.push(() => context.destroy());

        await vi.waitFor(() => expect(env.aggregate).toHaveBeenCalledOnce());
        expect(context.root.find('.jhs-magnet-ws [data-tab="aggregate"]').attr("aria-selected")).toBe("true");
        expect(context.root.find(".jhs-magnet-ws__agg-pane .magnet-result")).toHaveLength(1);
    });

    it("stays on native tab with reason and retry on native failure while allowing manual switch to aggregate", async () => {
        const listNative = vi.fn()
            .mockRejectedValueOnce(new Error("上游网关 502"))
            .mockResolvedValueOnce([{ hash: "c".repeat(40), title: "FC2-123 重试成功", sizeMb: 1024 }]);
        const env = createDualTabEnv({ listNative });
        const context = env.service.mountFc2Detail(env.$("#host"), { movieId: "movie-1", carNum: "FC2-123", url: "https://javdb.com/v/movie-1", source: "fc2", mode: "page" });
        cleanup.push(() => context.destroy());

        await vi.waitFor(() => expect(context.root.find('[data-jhs-role="native-magnets"]').text()).toContain("站内磁力加载失败"));
        expect(context.root.find('[data-jhs-role="native-magnets"]').text()).toContain("上游网关 502");
        expect(context.root.find('.jhs-magnet-ws [data-tab="native"]').attr("aria-selected")).toBe("true");
        expect(env.aggregate).not.toHaveBeenCalled();

        // Can manually switch to aggregate tab anytime
        context.root.find('.jhs-magnet-ws [data-tab="aggregate"]').trigger("click");
        await vi.waitFor(() => expect(env.aggregate).toHaveBeenCalledOnce());

        // Switch back to native and click retry
        context.root.find('.jhs-magnet-ws [data-tab="native"]').trigger("click");
        context.root.find('[data-jhs-role="native-magnets"] [data-action="native-state-action"]').trigger("click");
        await vi.waitFor(() => expect(context.root.find('.jhs-magnet-ws [data-tab="native"]').text()).toContain("站内磁力 (1)"));
    });

    it("stays on native tab with login action on AUTH_REQUIRED and allows manual switch to aggregate", async () => {
        const listNative = vi.fn(async () => { throw Object.assign(new Error("请登录"), { code: "AUTH_REQUIRED" }); });
        const env = createDualTabEnv({ listNative });
        const context = env.service.mountFc2Detail(env.$("#host"), { movieId: "movie-1", carNum: "FC2-123", url: "https://javdb.com/v/movie-1", source: "fc2", mode: "page" });
        cleanup.push(() => context.destroy());

        await vi.waitFor(() => expect(context.root.find('[data-jhs-role="native-magnets"]').text()).toContain("站内磁力需要登录"));
        expect(context.root.find('[data-jhs-role="native-magnets"] [data-action="native-state-action"]').text()).toBe("登录 JavDB");
        expect(context.root.find('.jhs-magnet-ws [data-tab="native"]').attr("aria-selected")).toBe("true");
        expect(env.aggregate).not.toHaveBeenCalled();

        context.root.find('.jhs-magnet-ws [data-tab="aggregate"]').trigger("click");
        await vi.waitFor(() => expect(env.aggregate).toHaveBeenCalledOnce());
    });

    it("supports live settings updates and falls back to native-dialog mode when magnetDisplayMode switches", async () => {
        const hash = "d".repeat(40);
        const env = createDualTabEnv({
            listNative: vi.fn(async () => [{ hash, title: "FC2-123 磁力", sizeMb: 1024 }]),
            readMagnetHub: () => ({ createMagnetHub: vi.fn() }),
        });
        const context = env.service.mountFc2Detail(env.$("#host"), { movieId: "movie-1", carNum: "FC2-123", url: "https://javdb.com/v/movie-1", source: "fc2", mode: "page" });

        await vi.waitFor(() => expect(context.root.find(".jhs-magnet-ws")).toHaveLength(1));
        const send = (...names) => env.settings.dispatchEvent(new env.dom.window.CustomEvent("settings.changed", { detail: { names } }));

        env.values.magnetSortMode = "size-desc";
        send("magnetSortMode");
        expect(context.magnetWorkspace.sortMode).toBe("size-desc");

        env.values.enable123Offline = false;
        env.values.enable115Offline = false;
        send("enable123Offline");
        expect(context.root.find(".jhs-magnet-ws .jhs-offline-btn").prop("hidden")).toBe(true);

        env.values.magnetDisplayMode = "native-dialog";
        send("magnetDisplayMode");
        await vi.waitFor(() => expect(context.root.find(".jhs-fc2-magnet-item")).toHaveLength(1));
        expect(context.root.find(".jhs-magnet-ws")).toHaveLength(0);
        expect(context.root.find('[data-jhs-role="magnet-hub"]')).toHaveLength(1);

        const observerCount = context.observers.size;
        env.values.magnetDisplayMode = "native-replace";
        send("magnetDisplayMode");
        await vi.waitFor(() => expect(context.root.find(".jhs-magnet-ws")).toHaveLength(1));
        expect(context.observers.size).toBe(observerCount);

        context.destroy();
        expect(context.magnetWorkspace).toBeNull();
    });

    it("falls back safely to classic single-column mode without throwing when runtimeServices.magnet is missing", async () => {
        const env = createDualTabEnv({
            omitMagnet: true,
            settingsValues: { magnetDisplayMode: "native-replace" },
        });
        const context = env.service.mountFc2Detail(env.$("#host"), { movieId: null, carNum: "FC2-123", url: "https://javdb.com/v/movie-1", source: "fc2", mode: "page" });
        cleanup.push(() => context.destroy());

        expect(context.magnetWorkspace).toBeNull();
        expect(context.root.find(".jhs-magnet-ws")).toHaveLength(0);
        expect(context.root.find('[data-jhs-role="magnet-workspace"]')).toHaveLength(0);
        expect(context.root.find('[data-jhs-role="native-magnets"]')).toHaveLength(1);
        expect(context.root.find('[data-jhs-role="native-magnets"]').closest(".jhs-fc2-resource-group").find("h3").text()).toBe("站内磁力");
        await vi.waitFor(() => expect(context.root.find('[data-jhs-role="native-magnets"]').text()).toContain("JavDB 暂无对应影片"));
        expect(env.logger.error).not.toHaveBeenCalled();
    });

    it("places refreshed third-party sites inside .jhs-fc2-resource-stack before .jhs-115-match", () => {
        const { $, dom } = loadWorkspace();
        const workspace = $('<div class="jhs-fc2-workspace"><div data-jhs-slot="resources"><div class="jhs-fc2-resource-stack"><section class="jhs-fc2-resource-group"><div data-jhs-role="magnet-workspace"></div></section><div class="panel-block jhs-115-match">115 匹配</div></div></div></div>').appendTo("#host");
        const resources = workspace.find('[data-jhs-slot="resources"]');
        const context = { root: workspace, isAlive: () => true, getSlot: () => resources, otherSiteGeneration: 0 };
        workspace.data("jhsFc2Context", context);
        const plugin = new Fc2Plugin({ readExternalSites: () => ({ loadOtherSite: vi.fn() }) });
        vi.spyOn(plugin, "mountFc2OtherSites").mockImplementation(() => {});

        plugin.refreshExternalSites();

        const stack = resources.find(".jhs-fc2-resource-stack");
        expect(stack).toHaveLength(1);
        expect(resources.children(".jhs-fc2-resource-group")).toHaveLength(0);
        const children = stack.children().toArray();
        expect(children).toHaveLength(3);
        expect(children[0].querySelector('[data-jhs-role="magnet-workspace"]')).not.toBeNull();
        expect(children[1].querySelector('[data-jhs-role="other-sites"]')).not.toBeNull();
        expect(children[2].classList.contains("jhs-115-match")).toBe(true);
        expect(dom.window.document.querySelector(".jhs-fc2-resource-group + .jhs-fc2-resource-group")).toBe(children[1]);
    });

    it("silently degrades reviews and related panels on UpgradeRequired without error logs", async () => {
        const upgradeError = Object.assign(new Error("UpgradeRequired"), { details: { reason: "UPGRADE_REQUIRED" } });
        const env = createDualTabEnv({
            settingsValues: { enableLoadReview: "yes", enableLoadRelated: "yes" },
            review: { list: vi.fn(async () => { throw upgradeError; }) },
            related: { list: vi.fn(async () => { throw upgradeError; }) },
        });
        const context = env.service.mountFc2Detail(env.$("#host"), { movieId: "movie-1", carNum: "FC2-123", url: "https://javdb.com/v/movie-1", source: "fc2", mode: "page" });
        cleanup.push(() => context.destroy());

        await vi.waitFor(() => {
            expect(context.getSlot("reviews").text()).toContain("暂无评论");
            expect(context.getSlot("related").text()).toContain("暂无清单");
        });
        expect(context.getSlot("reviews").text()).not.toContain("获取评论失败");
        expect(context.getSlot("related").text()).not.toContain("获取清单失败");
        expect(env.logger.error).not.toHaveBeenCalled();
    });
});
