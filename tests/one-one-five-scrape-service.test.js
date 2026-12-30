import { describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { createAppContext } from "../src/app/create-app-context.js";
import { SERVICE } from "../src/contracts/tokens.js";
import { JhsError } from "../src/core/jhs-error.js";
import { createJavBusAdapter } from "../src/integrations/javbus/manifest.js";
import { ExternalUrlPolicy } from "../src/services/external-url-policy.js";
import { OfflineService } from "../src/services/offline-service.js";
import { OneOneFiveScrapeService } from "../src/services/one-one-five-scrape-service.js";

function makeJpegBytes(extra = [1, 2, 3, 4]) {
    return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...extra]).buffer;
}

function makePngBytes(extra = [1, 2, 3, 4]) {
    return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...extra]).buffer;
}

function makeWebpBytes(extra = [1, 2, 3, 4]) {
    return new Uint8Array([
        0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00,
        0x57, 0x45, 0x42, 0x50, ...extra,
    ]).buffer;
}

async function computeSha1(bytes) {
    const digest = await crypto.subtle.digest("SHA-1", bytes);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

describe("OneOneFiveScrapeService", () => {
    describe("resolvePublicScrapeBundle", () => {
        it("skips public lookups when initialMeta already has usable metadata, coverUrl, and cached titleZh", async () => {
            const movie = {
                resolve: vi.fn(),
                detail: vi.fn(),
                people: vi.fn(),
                images: vi.fn(),
                catalog: vi.fn(),
            };
            const translation = {
                peekCached: vi.fn(async () => "中文缓存译名"),
            };
            const service = new OneOneFiveScrapeService({
                http: { request: vi.fn() },
                offline: {},
                movie,
                translation,
            });

            const bundle = await service.resolvePublicScrapeBundle(
                { carNum: "SSIS-001" },
                {
                    title: "Original Japanese Title",
                    coverUrl: "http://pics.example.com/ssis001.jpg",
                    stills: ["https://pics.example.com/ssis001.jpg", "https://pics.example.com/s1.jpg"],
                },
                { scope: { assertActive() {} } },
            );

            expect(movie.resolve).not.toHaveBeenCalled();
            expect(movie.detail).not.toHaveBeenCalled();
            expect(translation.peekCached).toHaveBeenCalledWith("Original Japanese Title", expect.any(Object));
            expect(bundle.code).toBe("SSIS-001");
            expect(bundle.meta.titleZh).toBe("中文缓存译名");
            expect(bundle.coverUrl).toBe("https://pics.example.com/ssis001.jpg");
            expect(bundle.stills).toEqual(["https://pics.example.com/s1.jpg"]);
        });

        it("filters sentinel titles, placeholder/private image URLs, and enriches missing regular fields via JavDB then JavBus", async () => {
            const movie = {
                resolve: vi.fn(async (ref) => {
                    if (ref.providerId === "javdb") return { carNum: "ABF-012", movieId: "jdb-12", providerId: "javdb" };
                    return null;
                }),
                detail: vi.fn(async (ref) => {
                    if (ref.providerId === "javdb") {
                        return {
                            movieId: "jdb-12",
                            carNum: "ABF-012",
                            title: "JavDB 标题",
                            originalTitle: "ABF-012 原标题",
                            coverUrl: "https://c0.jdbstatic.com/covers/abf012.jpg",
                            actors: [{ id: "a1", name: "Actor A" }],
                            maker: "Prestige",
                            series: "Series X",
                            tags: ["Tag1", "Tag2"],
                            releaseDate: "2025-02-10",
                            duration: 120,
                            score: 4.5,
                            imageUrls: [],
                        };
                    }
                    if (ref.providerId === "javbus") {
                        return {
                            carNum: "ABF-012",
                            title: "JavBus Fallback",
                            coverUrl: "https://www.javbus.com/pics/cover/abf012.jpg",
                            stills: [
                                { url: "https://www.javbus.com/pics/sample/1.jpg" },
                                { url: "https://127.0.0.1/private.jpg" },
                                { url: "https://c0.jdbstatic.com/covers/abf012.jpg" },
                            ],
                        };
                    }
                    return null;
                }),
            };
            const service = new OneOneFiveScrapeService({
                http: { request: vi.fn() },
                offline: {},
                movie,
                settings: { snapshot: () => ({ enable115ScrapeExtrafanart: true }) },
            });

            const bundle = await service.resolvePublicScrapeBundle(
                { carNum: "abf012" },
                {
                    title: "无标题",
                    coverUrl: "https://c0.jdbstatic.com/images/placeholder.jpg",
                    stills: ["http://192.168.1.5/leak.jpg"],
                },
                { scope: { assertActive() {} } },
            );

            expect(movie.resolve).toHaveBeenCalledTimes(1);
            expect(movie.detail).toHaveBeenCalledWith(expect.objectContaining({ movieId: "jdb-12", providerId: "javdb" }), expect.any(Object));
            expect(movie.detail).toHaveBeenCalledWith(expect.objectContaining({ carNum: "ABF-012", providerId: "javbus" }), expect.any(Object));
            expect(bundle.meta.title).toBe("JavDB 标题");
            expect(bundle.meta.actors).toEqual(["Actor A"]);
            expect(bundle.coverUrl).toBe("https://c0.jdbstatic.com/covers/abf012.jpg");
            expect(bundle.stills).toEqual(["https://www.javbus.com/pics/sample/1.jpg"]);
        });

        it("enriches FC2 metadata across javdb, fc2ppvdb, fc2content, and av123 without throwing when one provider fails", async () => {
            const movie = {
                resolve: vi.fn(async () => null),
                detail: vi.fn(async (ref) => {
                    if (ref.providerId === "fc2ppvdb") throw new Error("fc2ppvdb timeout");
                    if (ref.providerId === "av123") return { carNum: "FC2-1234567", title: "AV123 FC2 Title", releaseDate: "2025-05-01" };
                    return null;
                }),
                people: vi.fn(async () => ({
                    actors: [{ name: "素人A" }],
                    seller: { name: "SellerStudio" },
                })),
                images: vi.fn(async () => [
                    { url: "https://adult.contents.fc2.com/sample1.jpg" },
                    { url: "https://adult.contents.fc2.com/sample2.jpg" },
                ]),
                catalog: vi.fn(async () => ({
                    items: [{ carNum: "FC2-1234567", imageUrl: "http://cdn.123av.com/cover.jpg" }],
                })),
            };
            const service = new OneOneFiveScrapeService({
                http: { request: vi.fn() },
                offline: {},
                movie,
            });

            const bundle = await service.resolvePublicScrapeBundle(
                { carNum: "FC2-PPV-1234567" },
                {},
                { scope: { assertActive() {} } },
            );

            expect(bundle.code).toBe("FC2-PPV-1234567");
            expect(bundle.meta.title).toBe("AV123 FC2 Title");
            expect(bundle.meta.date).toBe("2025-05-01");
            expect(bundle.meta.maker).toBe("SellerStudio");
            expect(bundle.meta.actors).toEqual(["素人A"]);
            expect(bundle.coverUrl).toBe("https://cdn.123av.com/cover.jpg");
            expect(bundle.stills).toEqual([
                "https://adult.contents.fc2.com/sample1.jpg",
                "https://adult.contents.fc2.com/sample2.jpg",
            ]);
            expect(bundle.warnings.length).toBeGreaterThan(0);
        });

        it("propagates AbortError instead of swallowing cancellation", async () => {
            const abortErr = Object.assign(new Error("aborted"), { name: "AbortError", code: "ABORTED" });
            const service = new OneOneFiveScrapeService({
                http: { request: vi.fn() },
                offline: {},
                movie: { resolve: vi.fn(async () => { throw abortErr; }) },
            });
            await expect(service.resolvePublicScrapeBundle({ carNum: "SSIS-009" })).rejects.toThrow("aborted");
        });

        it("isolates resolve movieRef calls without movieId from cross-origin URL and mirror fields", async () => {
            const resolve = vi.fn(async () => null);
            const detail = vi.fn(async () => null);
            const service = new OneOneFiveScrapeService({
                http: { request: vi.fn() },
                offline: {},
                movie: { resolve, detail },
            });
            const pollutedRef = {
                carNum: "SSIS-698",
                url: "https://javdb.com/v/jdb-698",
                detailUrl: "https://javdb.com/v/jdb-698",
                baseUrl: "https://mirror.example",
                origin: "https://mirror.example",
            };

            await service.resolvePublicScrapeBundle(pollutedRef, {}, {
                scope: { assertActive() {} },
                forceRefresh: true,
            });

            expect(resolve).toHaveBeenCalledTimes(2);
            expect(resolve.mock.calls[0][0]).toEqual({ carNum: "SSIS-698", providerId: "javdb" });
            expect(resolve.mock.calls[1][0]).toEqual({ carNum: "SSIS-698" });
            for (const call of resolve.mock.calls) {
                for (const key of ["url", "detailUrl", "baseUrl", "origin", "movieId"]) {
                    expect(call[0]).not.toHaveProperty(key);
                }
            }
        });

        it("isolates javdb and javbus detail movieRef calls when movieId and cross-origin fields are present", async () => {
            const resolve = vi.fn(async () => null);
            const detail = vi.fn(async () => null);
            const service = new OneOneFiveScrapeService({
                http: { request: vi.fn() },
                offline: {},
                movie: { resolve, detail },
            });
            const pollutedRef = {
                carNum: "SSIS-698",
                movieId: "jdb-698",
                url: "https://javdb.com/v/jdb-698",
                detailUrl: "https://javdb.com/v/jdb-698",
                baseUrl: "https://mirror.example",
                origin: "https://mirror.example",
            };

            await service.resolvePublicScrapeBundle(pollutedRef, {}, {
                scope: { assertActive() {} },
                forceRefresh: true,
            });

            const javdbCall = detail.mock.calls.find((call) => call[0]?.providerId === "javdb");
            const javbusCall = detail.mock.calls.find((call) => call[0]?.providerId === "javbus");
            expect(javdbCall).toBeDefined();
            expect(javdbCall[0]).toEqual({ carNum: "SSIS-698", providerId: "javdb", movieId: "jdb-698" });
            expect(javbusCall).toBeDefined();
            expect(javbusCall[0]).toEqual({ carNum: "SSIS-698", providerId: "javbus" });
            for (const key of ["url", "detailUrl", "baseUrl", "origin", "movieId"]) {
                expect(javbusCall[0]).not.toHaveProperty(key);
            }
        });

        it("uses canonical JavBus URL through real createJavBusAdapter and ExternalUrlPolicy when movieRef carries JavDB url", async () => {
            const javbusDocument = new JSDOM(`<!doctype html>
<html>
<body>
<main class="container">
    <h3>SSIS-698 JavBus Title</h3>
    <div class="row movie">
        <div class="screencap">
            <a class="bigImage" href="/pics/cover/ssis698.jpg">
                <img src="/pics/cover/ssis698.jpg" alt="SSIS-698">
            </a>
        </div>
        <div class="info">
            <p><span class="header">識別碼:</span> SSIS-698</p>
            <p><span class="header">發行日期:</span> 2026-08-14</p>
            <p><span class="header">製作商:</span> <a href="/maker/s1">S1 NO.1 STYLE</a></p>
            <p class="header">類別:</p>
            <p><span class="genre"><a href="/genre/1">單體作品</a></span></p>
            <p class="header">演員</p>
            <p><span class="genre" onmouseover="star_1"><a href="/star/a1">Sample Actor</a></span></p>
        </div>
    </div>
    <div id="magnet-table"></div>
    <div id="sample-waterfall">
        <a class="sample-box" href="/pics/sample/ssis698_1.jpg">
            <img src="/pics/sample/ssis698_1_s.jpg" alt="SSIS-698 sample 1">
        </a>
    </div>
</main>
</body>
</html>`, { url: "https://www.javbus.com/SSIS-698" }).window.document;
            const urlPolicy = new ExternalUrlPolicy();
            const http = {
                request: vi.fn(async (options) => {
                    urlPolicy.assertAllowed(options.url, options.urlPolicy);
                    return { data: javbusDocument, finalUrl: options.url };
                }),
            };
            const javbusAdapter = createJavBusAdapter(http);
            const movie = {
                resolve: vi.fn(async () => null),
                detail: vi.fn(async (ref, opts) => {
                    if (ref.providerId === "javbus") return javbusAdapter.getDetail(ref, opts);
                    return null;
                }),
            };
            const service = new OneOneFiveScrapeService({
                http: { request: vi.fn() },
                offline: {},
                movie,
                settings: { snapshot: () => ({ enable115ScrapeExtrafanart: true }) },
            });

            const bundle = await service.resolvePublicScrapeBundle(
                {
                    carNum: "SSIS-698",
                    movieId: "jdb-698",
                    url: "https://javdb.com/v/jdb-698",
                    detailUrl: "https://javdb.com/v/jdb-698",
                    baseUrl: "https://mirror.example",
                    origin: "https://mirror.example",
                },
                {},
                { scope: { assertActive() {} }, forceRefresh: true },
            );

            expect(http.request).toHaveBeenCalledTimes(1);
            const requestedUrl = new URL(http.request.mock.calls[0][0].url);
            expect(requestedUrl.hostname).toBe("www.javbus.com");
            expect(requestedUrl.pathname).toContain("SSIS-698");
            expect(bundle.warnings).toEqual([]);
            expect(bundle.warnings.join("\n")).not.toContain("地址不在 Integration manifest 允许范围");
            expect(bundle.meta.title).toBe("SSIS-698 JavBus Title");
            expect(bundle.coverUrl).toBe("https://www.javbus.com/pics/cover/ssis698.jpg");
            expect(bundle.stills).toEqual(["https://www.javbus.com/pics/sample/ssis698_1.jpg"]);
        });
    });

    describe("fetchPublicImageBytes & Canvas portrait crop", () => {
        it("enforces public HTTPS, anonymous arraybuffer, 5 MiB cap, non-HTML content-type, and magic bytes", async () => {
            const jpeg = makeJpegBytes();
            const png = makePngBytes();
            const webp = makeWebpBytes();
            const http = {
                request: vi.fn(async (opts) => {
                    if (opts.url.includes("html")) return { data: new TextEncoder().encode("<html></html>").buffer, responseHeaders: "content-type: text/html" };
                    if (opts.url.includes("badmagic")) return { data: new Uint8Array([0x00, 0x01, 0x02, 0x03]).buffer, responseHeaders: "content-type: image/jpeg" };
                    if (opts.url.includes("too-big")) return { data: new ArrayBuffer(5 * 1024 * 1024 + 1), responseHeaders: "content-type: image/jpeg" };
                    if (opts.url.includes("png")) return { data: png, responseHeaders: "content-type: image/png" };
                    if (opts.url.includes("webp")) return { data: webp, responseHeaders: "content-type: image/webp" };
                    return { data: new Uint8Array(jpeg), responseHeaders: "content-type: image/jpeg" };
                }),
            };
            const service = new OneOneFiveScrapeService({ http, offline: {}, movie: {} });

            const priv = await service.fetchPublicImageBytes("http://127.0.0.1/secret.jpg");
            expect(priv.ok).toBe(false);
            expect(http.request).not.toHaveBeenCalled();

            const okJpg = await service.fetchPublicImageBytes("http://cdn.example.com/a.jpg");
            expect(okJpg.ok).toBe(true);
            if (okJpg.ok) {
                expect(okJpg.url).toBe("https://cdn.example.com/a.jpg");
                expect(okJpg.mimeType).toBe("image/jpeg");
                expect(okJpg.bytes).toBeInstanceOf(ArrayBuffer);
            }
            expect(http.request).toHaveBeenCalledWith(expect.objectContaining({
                method: "GET",
                url: "https://cdn.example.com/a.jpg",
                responseType: "arraybuffer",
                cacheScope: "none",
                maxResponseBytes: 5 * 1024 * 1024,
                requestOptions: { anonymous: true },
                urlPolicy: { trustClass: "custom-public" },
            }), undefined);

            const okPng = await service.fetchPublicImageBytes("https://cdn.example.com/png.png");
            expect(okPng.ok).toBe(true);
            const okWebp = await service.fetchPublicImageBytes("https://cdn.example.com/webp.webp");
            expect(okWebp.ok).toBe(true);

            expect((await service.fetchPublicImageBytes("https://cdn.example.com/html.jpg")).ok).toBe(false);
            expect((await service.fetchPublicImageBytes("https://cdn.example.com/badmagic.jpg")).ok).toBe(false);
            expect((await service.fetchPublicImageBytes("https://cdn.example.com/too-big.jpg")).ok).toBe(false);
        });

        it("attaches trailing-slash Referer header only for javbus hosts while keeping anonymous transport", async () => {
            const jpeg = makeJpegBytes();
            const http = {
                request: vi.fn(async () => ({ data: new Uint8Array(jpeg), responseHeaders: "content-type: image/jpeg" })),
            };
            const service = new OneOneFiveScrapeService({ http, offline: {}, movie: {} });

            const javbusRes = await service.fetchPublicImageBytes("https://www.javbus.com/pics/cover/abc_b.jpg");
            expect(javbusRes.ok).toBe(true);
            const javbusReq = http.request.mock.calls[0][0];
            expect(javbusReq.requestOptions).toEqual({ anonymous: true });
            expect(javbusReq.headers?.Referer).toBe("https://www.javbus.com/");

            const otherRes = await service.fetchPublicImageBytes("https://cdn.example.com/cover/xyz.jpg");
            expect(otherRes.ok).toBe(true);
            const otherReq = http.request.mock.calls[1][0];
            expect(otherReq.requestOptions).toEqual({ anonymous: true });
            expect("headers" in otherReq).toBe(false);
            expect(otherReq.headers?.Referer).toBeUndefined();
        });

        it("uses Canvas 3:4.26 right-aligned for regular, centered for FC2, passthrough for portrait, and revokes objectURL", async () => {
            const origCreate = globalThis.URL.createObjectURL;
            const origRevoke = globalThis.URL.revokeObjectURL;
            const origImage = globalThis.Image;
            const origCreateBitmap = globalThis.createImageBitmap;
            const origOffscreen = globalThis.OffscreenCanvas;

            const drawCalls = [];
            const revokeSpy = vi.fn();
            let imageDims = { width: 800, height: 538 };
            let nextBlobBytes = makeJpegBytes([9, 9, 9]);

            globalThis.createImageBitmap = undefined;
            globalThis.OffscreenCanvas = undefined;
            globalThis.URL.createObjectURL = vi.fn(() => "blob:mock-1");
            globalThis.URL.revokeObjectURL = revokeSpy;
            globalThis.Image = class MockImage {
                constructor() {
                    this.naturalWidth = imageDims.width;
                    this.naturalHeight = imageDims.height;
                    this.onload = null;
                    this.onerror = null;
                }
                set src(_val) {
                    queueMicrotask(() => this.onload?.());
                }
            };

            const mockDoc = {
                createElement: vi.fn((tag) => {
                    if (tag !== "canvas") return null;
                    return {
                        width: 0,
                        height: 0,
                        getContext: () => ({
                            drawImage: (...args) => drawCalls.push(args),
                        }),
                        toBlob: (cb, _type, quality) => {
                            const buf = typeof nextBlobBytes === "function" ? nextBlobBytes(quality) : nextBlobBytes;
                            cb({ arrayBuffer: async () => buf });
                        },
                    };
                }),
            };

            try {
                const service = new OneOneFiveScrapeService({ http: {}, offline: {}, movie: {}, document: mockDoc });
                const srcJpeg = makeJpegBytes([1, 2]);

                // Regular landscape 800x538 -> sw = round(538 * 3 / 4.26) = 379, sx = 800 - 379 = 421
                const reg = await service.prepareImageAsset({ bytes: srcJpeg, mimeType: "image/jpeg", code: "SSIS-001", portrait: true });
                expect(reg.cropped).toBe(true);
                expect(drawCalls.at(-1).slice(1, 5)).toEqual([421, 0, 379, 538]);
                expect(revokeSpy).toHaveBeenCalledWith("blob:mock-1");

                // FC2 landscape 800x538 -> centered sx = round((800 - 379) / 2) = 211
                const fc2 = await service.prepareImageAsset({ bytes: srcJpeg, mimeType: "image/jpeg", code: "FC2-PPV-123456", portrait: true });
                expect(fc2.cropped).toBe(true);
                expect(drawCalls.at(-1).slice(1, 5)).toEqual([211, 0, 379, 538]);

                // Portrait passthrough -> no Canvas drawImage
                const callsBefore = drawCalls.length;
                imageDims = { width: 400, height: 600 };
                const portraitRes = await service.prepareImageAsset({ bytes: srcJpeg, mimeType: "image/jpeg", code: "SSIS-001", portrait: true });
                expect(portraitRes.cropped).toBe(false);
                expect(portraitRes.bytes).toBe(srcJpeg);
                expect(drawCalls.length).toBe(callsBefore);

                // > 5 MiB at quality 0.92 retries at 0.82
                imageDims = { width: 800, height: 538 };
                const qualities = [];
                nextBlobBytes = (q) => {
                    qualities.push(q);
                    return q > 0.9 ? new ArrayBuffer(5 * 1024 * 1024 + 10) : makeJpegBytes([7, 7]);
                };
                const retried = await service.prepareImageAsset({ bytes: srcJpeg, mimeType: "image/jpeg", code: "SSIS-002", portrait: true });
                expect(qualities).toEqual([0.92, 0.82]);
                expect(retried.cropped).toBe(true);
            } finally {
                globalThis.URL.createObjectURL = origCreate;
                globalThis.URL.revokeObjectURL = origRevoke;
                globalThis.Image = origImage;
                globalThis.createImageBitmap = origCreateBitmap;
                globalThis.OffscreenCanvas = origOffscreen;
            }
        });

        it("supports injected cropPortraitPoster and gracefully falls back when Canvas is unavailable", async () => {
            const origCreate = globalThis.URL.createObjectURL;
            const origImage = globalThis.Image;
            const origCreateBitmap = globalThis.createImageBitmap;
            globalThis.createImageBitmap = undefined;
            globalThis.URL.createObjectURL = undefined;
            globalThis.Image = undefined;

            try {
                const rawJpg = makeJpegBytes([1, 2]);
                const croppedBytes = makeJpegBytes([9, 8, 7]);
                const cropStub = vi.fn(async () => ({ bytes: croppedBytes, mimeType: "image/jpeg", cropped: true }));

                const withStub = new OneOneFiveScrapeService({ http: {}, offline: {}, movie: {}, cropPortraitPoster: cropStub });
                const stubRes = await withStub.prepareImageAsset({ bytes: rawJpg, mimeType: "image/jpeg", code: "SSIS-100", portrait: true });
                expect(cropStub).toHaveBeenCalledTimes(1);
                expect(stubRes.bytes).toBe(croppedBytes);
                expect(stubRes.cropped).toBe(true);

                const noCanvas = new OneOneFiveScrapeService({ http: {}, offline: {}, movie: {}, document: null });
                const warnings = [];
                const fallbackRes = await noCanvas.prepareImageAsset({ bytes: rawJpg, mimeType: "image/jpeg", code: "SSIS-100", portrait: true, warnings });
                expect(fallbackRes.bytes).toBe(rawJpg);
                expect(fallbackRes.cropped).toBe(false);
                expect(warnings.length).toBeGreaterThan(0);
            } finally {
                globalThis.URL.createObjectURL = origCreate;
                globalThis.Image = origImage;
                globalThis.createImageBitmap = origCreateBitmap;
            }
        });
    });

    describe("uploadVerifiedAsset", () => {
        it("skips identical file by size + SHA-1 and skips existing different file when conflictMode is skip", async () => {
            const bytes = new TextEncoder().encode("<movie><title>T</title></movie>").buffer;
            const sha1 = await computeSha1(bytes);
            const offline = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async () => ({
                    items: [
                        { fileId: "f-same", name: "movie.nfo", size: bytes.byteLength, sha1, isFolder: false },
                        { fileId: "f-diff", name: "poster.jpg", size: 999, sha1: "0000", isFolder: false },
                    ],
                    hasMore: false,
                })),
                uploadAsset: vi.fn(),
                deleteFiles: vi.fn(),
            };
            const service = new OneOneFiveScrapeService({ http: {}, offline, movie: {} });

            const resSame = await service.uploadVerifiedAsset({ accountId: "1001", folderId: "200", filename: "movie.nfo", bytes });
            expect(resSame.status).toBe("skipped-identical");
            expect(resSame.fileId).toBe("f-same");
            expect(offline.uploadAsset).not.toHaveBeenCalled();

            const resDiff = await service.uploadVerifiedAsset({
                accountId: "1001",
                folderId: "200",
                filename: "poster.jpg",
                bytes: makeJpegBytes(),
                conflictMode: "skip",
            });
            expect(resDiff.status).toBe("skipped-exists");
            expect(offline.uploadAsset).not.toHaveBeenCalled();
            expect(offline.deleteFiles).not.toHaveBeenCalled();
        });

        it("verifies new upload landed in paged listDirectory before soft-deleting only old file IDs on overwrite", async () => {
            const newBytes = makeJpegBytes([5, 6, 7]);
            const newSha1 = await computeSha1(newBytes);
            const callOrder = [];
            let uploaded = false;
            const offline = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async (_id, _folderId, opts) => {
                    callOrder.push(`list:${opts.offset}`);
                    if (!uploaded) {
                        if (opts.offset === 0) {
                            return { items: [{ fileId: "old-1", name: "poster.jpg", size: 10, sha1: "aaaa", isFolder: false }], hasMore: true, nextOffset: 100 };
                        }
                        return { items: [{ fileId: "old-2", name: "poster.jpg", size: 11, sha1: "bbbb", isFolder: false }], hasMore: false };
                    }
                    return {
                        items: [
                            { fileId: "old-1", name: "poster.jpg", size: 10, sha1: "aaaa", isFolder: false },
                            { fileId: "new-99", name: "poster.jpg", size: newBytes.byteLength, sha1: newSha1, isFolder: false },
                        ],
                        hasMore: false,
                    };
                }),
                uploadAsset: vi.fn(async () => {
                    callOrder.push("upload");
                    uploaded = true;
                    return { success: true, fileId: "new-99" };
                }),
                deleteFiles: vi.fn(async (_id, ids) => {
                    callOrder.push(`delete:${ids.join(",")}`);
                    return { success: true };
                }),
            };
            const service = new OneOneFiveScrapeService({ http: {}, offline, movie: {} });

            const res = await service.uploadVerifiedAsset({
                accountId: "1001",
                folderId: "200",
                filename: "poster.jpg",
                bytes: newBytes,
                conflictMode: "overwrite",
            });

            expect(res.status).toBe("uploaded");
            expect(res.fileId).toBe("new-99");
            expect(callOrder).toEqual(["list:0", "list:100", "upload", "list:0", "delete:old-1,old-2"]);
        });

        it("never deletes old files if post-upload listDirectory cannot confirm landing, and propagates account change", async () => {
            const offlineNotLanded = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async () => ({
                    items: [{ fileId: "old-1", name: "poster.jpg", size: 10, sha1: "aaaa", isFolder: false }],
                    hasMore: false,
                })),
                uploadAsset: vi.fn(async () => ({ success: true, fileId: "missing-new" })),
                deleteFiles: vi.fn(),
            };
            const svc1 = new OneOneFiveScrapeService({ http: {}, offline: offlineNotLanded, movie: {} });
            await expect(svc1.uploadVerifiedAsset({
                accountId: "1001",
                folderId: "200",
                filename: "poster.jpg",
                bytes: makeJpegBytes([8]),
                conflictMode: "overwrite",
            })).rejects.toThrow(/核实落地/);
            expect(offlineNotLanded.deleteFiles).not.toHaveBeenCalled();

            const offlineSwitched = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "2002" })),
                listDirectory: vi.fn(),
                uploadAsset: vi.fn(),
                deleteFiles: vi.fn(),
            };
            const svc2 = new OneOneFiveScrapeService({ http: {}, offline: offlineSwitched, movie: {} });
            await expect(svc2.uploadVerifiedAsset({
                accountId: "1001",
                folderId: "200",
                filename: "poster.jpg",
                bytes: makeJpegBytes([8]),
            })).rejects.toMatchObject({ code: "SUBMISSION_ACCOUNT_CHANGED" });
        });

        it("keeps uploaded status with warning if deleteFiles fails non-fatally after landing confirmation", async () => {
            const newBytes = makeJpegBytes([4, 4]);
            const sha1 = await computeSha1(newBytes);
            let uploaded = false;
            const offline = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async () => ({
                    items: uploaded
                        ? [{ fileId: "new-1", name: "poster.jpg", size: newBytes.byteLength, sha1, isFolder: false }]
                        : [{ fileId: "old-1", name: "poster.jpg", size: 1, sha1: "xx", isFolder: false }],
                    hasMore: false,
                })),
                uploadAsset: vi.fn(async () => {
                    uploaded = true;
                    return { success: true, fileId: "new-1" };
                }),
                deleteFiles: vi.fn(async () => { throw new Error("recycle bin busy"); }),
            };
            const svc = new OneOneFiveScrapeService({ http: {}, offline, movie: {} });
            const res = await svc.uploadVerifiedAsset({
                accountId: "1001",
                folderId: "200",
                filename: "poster.jpg",
                bytes: newBytes,
                conflictMode: "overwrite",
            });
            expect(res.status).toBe("uploaded");
            expect(res.fileId).toBe("new-1");
            expect(res.warnings[0]).toContain("recycle bin busy");
        });
    });

    describe("scrapeTarget", () => {
        it("skips safely when verified is false or videoNames are empty", async () => {
            const offline = { getAccountIdentity: vi.fn(), listDirectory: vi.fn(), uploadAsset: vi.fn(), createFolder: vi.fn() };
            const service = new OneOneFiveScrapeService({ http: { request: vi.fn() }, offline, movie: {} });

            const unverified = await service.scrapeTarget({
                accountId: "1001",
                targetFolderId: "200",
                videoNames: ["SSIS-001.mp4"],
                verified: false,
            });
            expect(unverified.status).toBe("skipped");
            expect(unverified.uploadedCount).toBe(0);
            expect(Object.isFrozen(unverified)).toBe(true);
            expect(offline.uploadAsset).not.toHaveBeenCalled();

            const empty = await service.scrapeTarget({
                accountId: "1001",
                targetFolderId: "200",
                videoNames: ["poster.jpg"],
                verified: true,
            });
            expect(empty.status).toBe("skipped");
            expect(offline.uploadAsset).not.toHaveBeenCalled();
        });

        it("uploads movie.nfo, cropped poster, fanart, thumb, and extrafanart in standalone dir without creating empty extrafanart dir on failed stills", async () => {
            const jpeg = makeJpegBytes([1, 2, 3]);
            const croppedPoster = makeJpegBytes([9, 9, 9]);
            const folderFiles = new Map([["200", []], ["201", []]]);
            let seq = 1;

            const offline = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async (_id, folderId) => ({
                    items: folderFiles.get(folderId) ?? [],
                    hasMore: false,
                })),
                createFolder: vi.fn(async (integrationId, name, parentId, options) => {
                    expect(integrationId).toBe("one115");
                    expect(name).toBe("extrafanart");
                    expect(parentId).toBe("200");
                    expect(options?.expectedAccountId).toBe("1001");
                    return { success: true, folderId: "201", name };
                }),
                uploadAsset: vi.fn(async (_id, file) => {
                    const fileId = `f-${seq++}`;
                    const list = folderFiles.get(file.folderId) ?? [];
                    list.push({ fileId, name: file.filename, size: file.bytes.byteLength, sha1: await computeSha1(file.bytes), isFolder: false });
                    folderFiles.set(file.folderId, list);
                    return { success: true, fileId };
                }),
                deleteFiles: vi.fn(),
            };
            const http = {
                request: vi.fn(async (opts) => {
                    if (opts.url.includes("broken")) return { data: new TextEncoder().encode("<html>404</html>").buffer, responseHeaders: "content-type: text/html" };
                    return { data: jpeg, responseHeaders: "content-type: image/jpeg" };
                }),
            };
            const cropStub = vi.fn(async () => ({ bytes: croppedPoster, mimeType: "image/jpeg", cropped: true }));
            const service = new OneOneFiveScrapeService({ http, offline, movie: {}, cropPortraitPoster: cropStub });

            // Case A: extrafanart enabled but all stills fail -> NEVER create extrafanart folder
            const resNoStills = await service.scrapeTarget({
                accountId: "1001",
                targetFolderId: "200",
                videoNames: ["SSIS-001.mp4"],
                verified: true,
                movieRef: { carNum: "SSIS-001" },
                meta: { title: "Title", coverUrl: "https://img.example.com/cover.jpg", stills: ["https://img.example.com/broken.jpg"] },
                settings: { enableThumb: true, enableExtrafanart: true, extrafanartCount: 3 },
            });
            expect(offline.createFolder).not.toHaveBeenCalled();
            expect(resNoStills.status).toBe("partial");
            expect(resNoStills.uploadedCount).toBe(4); // movie.nfo, poster.jpg, fanart.jpg, thumb.jpg

            // Case B: valid stills exist -> creates extrafanart and uploads fanart1.jpg
            folderFiles.set("200", []);
            const resWithStills = await service.scrapeTarget({
                accountId: "1001",
                targetFolderId: "200",
                videoNames: ["SSIS-001.mp4"],
                verified: true,
                movieRef: { carNum: "SSIS-001" },
                meta: {
                    title: "Title",
                    coverUrl: "https://img.example.com/cover.jpg",
                    stills: ["https://img.example.com/s1.jpg"],
                },
                settings: { enableThumb: true, enableExtrafanart: true, extrafanartCount: 3 },
            });
            expect(offline.createFolder).toHaveBeenCalledTimes(1);
            expect(resWithStills.status).toBe("done");
            expect(resWithStills.uploadedCount).toBe(5);
            expect(folderFiles.get("201").map((i) => i.name)).toEqual(["fanart1.jpg"]);
        });

        it("uses companion naming in shared/flattened dir, reuses single image fetch across stems, and skips blank NFO", async () => {
            const jpeg = makeJpegBytes([2, 3, 4]);
            const croppedPoster = makeJpegBytes([8, 8]);
            const uploadedNames = [];
            const dirItems = [];
            let seq = 1;

            const offline = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async () => ({ items: dirItems, hasMore: false })),
                createFolder: vi.fn(),
                uploadAsset: vi.fn(async (_id, file) => {
                    uploadedNames.push(file.filename);
                    const fileId = `id-${seq++}`;
                    dirItems.push({ fileId, name: file.filename, size: file.bytes.byteLength, sha1: await computeSha1(file.bytes), isFolder: false });
                    return { success: true, fileId };
                }),
            };
            const http = {
                request: vi.fn(async () => ({ data: jpeg, responseHeaders: "content-type: image/jpeg" })),
            };
            const cropStub = vi.fn(async () => ({ bytes: croppedPoster, mimeType: "image/jpeg", cropped: true }));
            const service = new OneOneFiveScrapeService({ http, offline, movie: { resolve: vi.fn(), detail: vi.fn() }, cropPortraitPoster: cropStub });

            // Companion mode with 2 video stems sharing same movie -> cover fetched once, cropped once
            const companionRes = await service.scrapeTarget({
                accountId: "1001",
                targetFolderId: "300",
                videoNames: ["SSIS-001.cd1.mp4", "SSIS-001.cd2.mp4"],
                isSharedDir: true,
                verified: true,
                movieRef: { carNum: "SSIS-001" },
                meta: { title: "Shared Title", coverUrl: "https://img.example.com/c.jpg" },
                settings: { enableThumb: true, enableExtrafanart: true },
            });
            expect(companionRes.status).toBe("done");
            expect(http.request).toHaveBeenCalledTimes(1);
            expect(cropStub).toHaveBeenCalledTimes(1);
            expect(offline.createFolder).not.toHaveBeenCalled();
            expect(uploadedNames).toEqual([
                "SSIS-001.cd1.nfo",
                "SSIS-001.cd2.nfo",
                "SSIS-001.cd1-poster.jpg",
                "SSIS-001.cd2-poster.jpg",
                "SSIS-001.cd1-fanart.jpg",
                "SSIS-001.cd2-fanart.jpg",
                "SSIS-001.cd1-thumb.jpg",
                "SSIS-001.cd2-thumb.jpg",
            ]);

            // Insufficient metadata -> never writes blank NFO, uploads cover and marks partial
            uploadedNames.length = 0;
            dirItems.length = 0;
            const noNfoRes = await service.scrapeTarget({
                accountId: "1001",
                targetFolderId: "301",
                videoNames: ["SSIS-002.mp4"],
                verified: true,
                movieRef: { carNum: "SSIS-002" },
                meta: { title: "无标题", coverUrl: "https://img.example.com/c2.jpg" },
                settings: { enableThumb: false },
            });
            expect(uploadedNames).toEqual(["poster.jpg", "fanart.jpg"]);
            expect(noNfoRes.status).toBe("partial");
            expect(noNfoRes.warnings.some((w) => w.includes("NFO"))).toBe(true);
        });
    });

    describe("fetchPublicCoverBytes & uploadCompanionCover", () => {
        it("shares a single fetchPublicCoverBytes across batch uploadCompanionCover calls and overwrites verified", async () => {
            const jpeg = makeJpegBytes([3, 3]);
            const png = makePngBytes([4, 4]);
            const dirItems = [{ fileId: "old-cover", name: "SSIS-777.mp4".replace(".mp4", ".jpg"), size: 5, sha1: "old", isFolder: false }];
            let seq = 1;
            const offline = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async () => ({ items: dirItems, hasMore: false })),
                uploadAsset: vi.fn(async (_id, file) => {
                    const fileId = `cov-${seq++}`;
                    dirItems.push({ fileId, name: file.filename, size: file.bytes.byteLength, sha1: await computeSha1(file.bytes), isFolder: false });
                    return { success: true, fileId };
                }),
                deleteFiles: vi.fn(async () => ({ success: true })),
            };
            const http = {
                request: vi.fn(async (opts) => (
                    opts.url.includes("png")
                        ? { data: png, responseHeaders: "content-type: image/png" }
                        : { data: jpeg, responseHeaders: "content-type: image/jpeg" }
                )),
            };
            const service = new OneOneFiveScrapeService({ http, offline, movie: {} });

            const cover = await service.fetchPublicCoverBytes({
                carNum: "SSIS-777",
                meta: { coverUrl: "https://img.example.com/ssis777.jpg" },
            });
            expect(cover.bytes).toBeInstanceOf(ArrayBuffer);
            expect(http.request).toHaveBeenCalledTimes(1);

            const res1 = await service.uploadCompanionCover(
                { folderId: "400", accountId: "1001", name: "SSIS-777.mp4" },
                { carNum: "SSIS-777", preloadedCover: cover },
            );
            expect(res1.status).toBe("uploaded");
            expect(res1.filename).toBe("SSIS-777.jpg");
            expect(offline.deleteFiles).toHaveBeenCalledWith("one115", ["old-cover"], expect.objectContaining({ expectedAccountId: "1001" }));
            expect(http.request).toHaveBeenCalledTimes(1);

            // Non-JPEG without Canvas retains valid PNG bytes and emits warning
            const origBitmap = globalThis.createImageBitmap;
            const origUrl = globalThis.URL.createObjectURL;
            globalThis.createImageBitmap = undefined;
            globalThis.URL.createObjectURL = undefined;
            try {
                const resPng = await service.uploadCompanionCover(
                    { folderId: "401", accountId: "1001", name: "SSIS-778.mkv" },
                    { carNum: "SSIS-778", meta: { coverUrl: "https://img.example.com/ssis778.png" } },
                );
                expect(resPng.status).toBe("uploaded");
                expect(resPng.filename).toBe("SSIS-778.jpg");
                expect(resPng.warnings.length).toBeGreaterThan(0);
            } finally {
                globalThis.createImageBitmap = origBitmap;
                globalThis.URL.createObjectURL = origUrl;
            }
        });
    });

    describe("createAppContext registration", () => {
        it("wires OneOneFiveScrapeService into SERVICE.offline.scrape and services.one115Scrape without eager requests", () => {
            const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://javdb.com/" });
            dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
            const previous = { window: globalThis.window, document: globalThis.document, localStorage: globalThis.localStorage };
            globalThis.window = dom.window;
            globalThis.document = dom.window.document;
            globalThis.localStorage = dom.window.localStorage;
            try {
                const storage = {
                    port: {},
                    get: vi.fn(async () => null),
                    set: vi.fn(async () => {}),
                    remove: vi.fn(async () => {}),
                    keys: vi.fn(async () => []),
                    getLocal: () => null,
                    setLocal: () => {},
                    removeLocal: () => {},
                    getValue: vi.fn(() => undefined),
                    setValue: vi.fn(),
                    removeValue: vi.fn(),
                    listValues: () => [],
                    listenValue: vi.fn(() => "l1"),
                    unlistenValue: vi.fn(),
                };
                const gmRequest = vi.fn();
                const ctx = createAppContext({
                    gmRequest,
                    storage,
                    localStorage: dom.window.localStorage,
                    layer: { open: () => 1, close: () => {} },
                    createFeedback: () => ({ clog: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} } }),
                });
                const offlineSvc = ctx.container.resolveDeclared([SERVICE.offline])[SERVICE.offline];
                expect(offlineSvc.scrape).toBeInstanceOf(OneOneFiveScrapeService);
                expect(ctx.services.one115Scrape).toBe(offlineSvc.scrape);
                expect(gmRequest).not.toHaveBeenCalled();
                ctx.rootScope.dispose();
            } finally {
                globalThis.window = previous.window;
                globalThis.document = previous.document;
                globalThis.localStorage = previous.localStorage;
            }
        });
    });

    describe("scrape fallback, paging, and error boundary regressions", () => {
        it("does not retry generic movie.resolve when javdb resolve fails with AUTH_REQUIRED or RATE_LIMITED and falls back to javbus", async () => {
            for (const errCode of ["AUTH_REQUIRED", "RATE_LIMITED"]) {
                const movie = {
                    resolve: vi.fn(async () => {
                        throw Object.assign(new Error(`javdb ${errCode}`), { code: errCode });
                    }),
                    detail: vi.fn(async (ref) => {
                        if (ref.providerId === "javbus") {
                            return {
                                carNum: "SSIS-301",
                                title: "JavBus 标题",
                                coverUrl: "https://www.javbus.com/pics/cover/ssis301.jpg",
                            };
                        }
                        return null;
                    }),
                };
                const service = new OneOneFiveScrapeService({ http: { request: vi.fn() }, offline: {}, movie });
                const bundle = await service.resolvePublicScrapeBundle({ carNum: "SSIS-301" }, {}, { scope: { assertActive() {} } });

                expect(movie.resolve).toHaveBeenCalledTimes(1);
                expect(movie.resolve).toHaveBeenCalledWith(expect.objectContaining({ providerId: "javdb" }), expect.any(Object));
                expect(bundle.meta.title).toBe("JavBus 标题");
                expect(bundle.coverUrl).toBe("https://www.javbus.com/pics/cover/ssis301.jpg");
                expect(bundle.warnings.some((w) => w.includes("JavDB"))).toBe(true);
            }
        });

        it("blocks uploadVerifiedAsset and scrapeTarget safely when listDirectory paging is incomplete", async () => {
            const jpeg = makeJpegBytes([1, 2, 3]);
            // Case 1: uploadVerifiedAsset initial listing does not advance nextOffset
            const offlineIncompleteInit = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async () => ({
                    items: [{ fileId: "old-1", name: "other.mp4", size: 100, sha1: "aa", isFolder: false }],
                    hasMore: true,
                    nextOffset: 0,
                })),
                uploadAsset: vi.fn(),
                deleteFiles: vi.fn(),
            };
            const svc1 = new OneOneFiveScrapeService({ http: {}, offline: offlineIncompleteInit, movie: {} });
            await expect(svc1.uploadVerifiedAsset({
                accountId: "1001",
                folderId: "200",
                filename: "poster.jpg",
                bytes: jpeg,
                conflictMode: "overwrite",
            })).rejects.toMatchObject({ code: "INCOMPLETE_DIRECTORY" });
            expect(offlineIncompleteInit.uploadAsset).not.toHaveBeenCalled();
            expect(offlineIncompleteInit.deleteFiles).not.toHaveBeenCalled();

            // Case 2: uploadVerifiedAsset post-upload directory incomplete with duplicate fingerprint and no landed item
            let uploaded = false;
            let postCall = 0;
            const offlineIncompleteAfterMissing = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async (_id, _fid, opts) => {
                    if (!uploaded) {
                        return { items: [{ fileId: "old-1", name: "poster.jpg", size: 10, sha1: "aa", isFolder: false }], hasMore: false };
                    }
                    postCall += 1;
                    return {
                        items: [{ fileId: "old-1", name: "poster.jpg", size: 10, sha1: "aa", isFolder: false }],
                        hasMore: true,
                        nextOffset: opts.offset + 100,
                    };
                }),
                uploadAsset: vi.fn(async () => {
                    uploaded = true;
                    return { success: true, fileId: "new-missing" };
                }),
                deleteFiles: vi.fn(),
            };
            const svc2 = new OneOneFiveScrapeService({ http: {}, offline: offlineIncompleteAfterMissing, movie: {} });
            await expect(svc2.uploadVerifiedAsset({
                accountId: "1001",
                folderId: "200",
                filename: "poster.jpg",
                bytes: jpeg,
                conflictMode: "overwrite",
            })).rejects.toMatchObject({ code: "INCOMPLETE_DIRECTORY" });
            expect(postCall).toBe(2);
            expect(offlineIncompleteAfterMissing.deleteFiles).not.toHaveBeenCalled();

            // Case 3: uploadVerifiedAsset post-upload incomplete WITH landed item warns cleanly
            const landedSha1 = await computeSha1(jpeg);
            let landedUploaded = false;
            const offlineIncompleteWithLanded = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async (_id, _fid, opts) => {
                    if (!landedUploaded) {
                        return { items: [], hasMore: false };
                    }
                    return {
                        items: [{ fileId: "new-ok", name: "poster.jpg", size: jpeg.byteLength, sha1: landedSha1, isFolder: false }],
                        hasMore: true,
                        nextOffset: opts.offset,
                    };
                }),
                uploadAsset: vi.fn(async () => {
                    landedUploaded = true;
                    return { success: true, fileId: "new-ok" };
                }),
                deleteFiles: vi.fn(),
            };
            const svc3 = new OneOneFiveScrapeService({ http: {}, offline: offlineIncompleteWithLanded, movie: {} });
            const resLandedWarn = await svc3.uploadVerifiedAsset({
                accountId: "1001",
                folderId: "200",
                filename: "poster.jpg",
                bytes: jpeg,
            });
            expect(resLandedWarn.status).toBe("uploaded");
            expect(resLandedWarn.warnings.some((w) => w.includes("分页未完整"))).toBe(true);

            // Case 4: scrapeTarget skips blindly when targetFolderId listing is incomplete
            const offlineScrapeInitIncomplete = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async () => ({
                    items: [{ fileId: "v1", name: "SSIS-500.mp4", size: 1000, sha1: "vv", isFolder: false }],
                    hasMore: true,
                    nextOffset: 0,
                })),
                createFolder: vi.fn(),
                uploadAsset: vi.fn(),
            };
            const svc4 = new OneOneFiveScrapeService({ http: { request: vi.fn() }, offline: offlineScrapeInitIncomplete, movie: {} });
            const skippedScrape = await svc4.scrapeTarget({
                accountId: "1001",
                targetFolderId: "200",
                videoNames: ["SSIS-500.mp4"],
                movieRef: { carNum: "SSIS-500" },
                meta: { title: "Title", coverUrl: "https://img.example.com/c.jpg" },
                settings: { enableExtrafanart: true },
            });
            expect(skippedScrape.status).toBe("skipped");
            expect(skippedScrape.warnings.some((w) => w.includes("分页未完整"))).toBe(true);
            expect(offlineScrapeInitIncomplete.createFolder).not.toHaveBeenCalled();
            expect(offlineScrapeInitIncomplete.uploadAsset).not.toHaveBeenCalled();

            // Case 5: scrapeTarget skips extrafanart uploads when extrafanart folder listing is incomplete
            const uploadedNames = [];
            const rootItems = [{ fileId: "", folderId: "201", name: "extrafanart", isFolder: true }];
            const offlineExtrafanartIncomplete = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async (_id, folderId) => {
                    if (folderId === "201") {
                        return { items: [{ fileId: "ef-old", name: "fanart1.jpg", size: 1, sha1: "x", isFolder: false }], hasMore: true, nextOffset: 0 };
                    }
                    return { items: rootItems, hasMore: false };
                }),
                uploadAsset: vi.fn(async (_id, file) => {
                    uploadedNames.push(`${file.folderId}/${file.filename}`);
                    const fileId = `up-${uploadedNames.length}`;
                    rootItems.push({ fileId, name: file.filename, size: file.bytes.byteLength, sha1: await computeSha1(file.bytes), isFolder: false });
                    return { success: true, fileId };
                }),
            };
            const http = { request: vi.fn(async () => ({ data: jpeg, responseHeaders: "content-type: image/jpeg" })) };
            const svc5 = new OneOneFiveScrapeService({ http, offline: offlineExtrafanartIncomplete, movie: {} });
            const partialRes = await svc5.scrapeTarget({
                accountId: "1001",
                targetFolderId: "200",
                videoNames: ["SSIS-501.mp4"],
                movieRef: { carNum: "SSIS-501" },
                meta: { title: "Title", coverUrl: "https://img.example.com/c.jpg", stills: ["https://img.example.com/s1.jpg"] },
                settings: { enableThumb: false, enableExtrafanart: true },
            });
            expect(partialRes.status).toBe("partial");
            expect(partialRes.warnings.some((w) => w.includes("extrafanart"))).toBe(true);
            expect(uploadedNames.some((n) => n.startsWith("201/"))).toBe(false);
        });

        it("blocks trailing-dot localhost, credentials, IPv6 loopback/mapped hosts, application/json, 0-byte, and accepts exact 5 MiB", async () => {
            const exact5Mib = new ArrayBuffer(5 * 1024 * 1024);
            new Uint8Array(exact5Mib).set([0xff, 0xd8, 0xff, 0xe0]);
            const http = {
                request: vi.fn(async (opts) => {
                    if (opts.url.includes("json")) return { data: makeJpegBytes(), responseHeaders: "content-type: application/json" };
                    if (opts.url.includes("empty")) return { data: new ArrayBuffer(0), responseHeaders: "content-type: image/jpeg" };
                    if (opts.url.includes("neterr")) throw new Error("request failed for https://user:pass@cdn.example.com/a.jpg?token=sig123");
                    return { data: exact5Mib, responseHeaders: "content-type: image/jpeg" };
                }),
            };
            const service = new OneOneFiveScrapeService({ http, offline: {}, movie: {} });

            for (const blockedUrl of [
                "http://localhost./a.jpg",
                "https://sub.localhost./a.jpg",
                "https://user:pass@cdn.example.com/a.jpg?token=sig123",
                "http://[::1]/a.jpg",
                "http://[::ffff:127.0.0.1]/a.jpg",
            ]) {
                const res = await service.fetchPublicImageBytes(blockedUrl);
                expect(res.ok).toBe(false);
                if (!res.ok) {
                    expect(res.warning).not.toMatch(/user|pass|sig123|cdn\.example\.com|localhost/);
                }
            }
            expect(http.request).not.toHaveBeenCalled();

            const jsonRes = await service.fetchPublicImageBytes("https://cdn.example.com/json.jpg?token=sig123");
            expect(jsonRes.ok).toBe(false);
            if (!jsonRes.ok) expect(jsonRes.warning).not.toMatch(/sig123|cdn\.example\.com/);

            const emptyRes = await service.fetchPublicImageBytes("https://cdn.example.com/empty.jpg?token=sig123");
            expect(emptyRes.ok).toBe(false);
            if (!emptyRes.ok) expect(emptyRes.warning).not.toMatch(/sig123|cdn\.example\.com/);

            const errRes = await service.fetchPublicImageBytes("https://cdn.example.com/neterr.jpg?token=sig123");
            expect(errRes.ok).toBe(false);
            if (!errRes.ok) expect(errRes.warning).not.toMatch(/user|pass|sig123|cdn\.example\.com/);

            const maxOk = await service.fetchPublicImageBytes("https://cdn.example.com/exact5m.jpg");
            expect(maxOk.ok).toBe(true);
            if (maxOk.ok) {
                expect(maxOk.bytes.byteLength).toBe(5 * 1024 * 1024);
            }
        });

        it("blocks redirects to trailing-dot localhost finalUrl without leaking finalUrl in warning", async () => {
            const jpeg = makeJpegBytes([1, 2, 3]);
            for (const finalUrl of ["https://localhost./a.jpg", "https://sub.localhost./secret.jpg"]) {
                const http = {
                    request: vi.fn(async () => ({
                        data: jpeg,
                        finalUrl,
                        responseHeaders: "content-type: image/jpeg",
                    })),
                };
                const service = new OneOneFiveScrapeService({ http, offline: {}, movie: {} });
                const res = await service.fetchPublicImageBytes("https://cdn.example.com/cover.jpg");
                expect(res.ok).toBe(false);
                if (!res.ok) {
                    expect(res.warning).not.toContain("localhost");
                    expect(res.warning).not.toContain("secret");
                }
            }
        });

        it("never misidentifies a SHA-1-less same-size old file as landed when uploadAsset returns empty fileId", async () => {
            const newBytes = makeJpegBytes([7, 8, 9]);
            const offline = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async () => ({
                    items: [
                        { fileId: "old-1", name: "poster.jpg", size: newBytes.byteLength, sha1: "", isFolder: false },
                        { fileId: "old-2", name: "poster.jpg", size: 12, sha1: "deadbeef", isFolder: false },
                    ],
                    hasMore: false,
                })),
                uploadAsset: vi.fn(async () => ({ success: true, fileId: "" })),
                deleteFiles: vi.fn(),
            };
            const service = new OneOneFiveScrapeService({ http: {}, offline, movie: {} });

            await expect(service.uploadVerifiedAsset({
                accountId: "1001",
                folderId: "200",
                filename: "poster.jpg",
                bytes: newBytes,
                conflictMode: "overwrite",
            })).rejects.toThrow(/核实落地/);
            expect(offline.deleteFiles).not.toHaveBeenCalled();
        });

        it("never falls back to mismatched items[0] from av123 catalog", async () => {
            const movie = {
                resolve: vi.fn(async () => null),
                detail: vi.fn(async () => null),
                people: vi.fn(async () => ({ actors: [], seller: null })),
                images: vi.fn(async () => []),
                catalog: vi.fn(async () => ({
                    items: [{ carNum: "FC2-9999999", title: "Wrong Movie", imageUrl: "https://cdn.123av.com/wrong.jpg" }],
                })),
            };
            const service = new OneOneFiveScrapeService({ http: { request: vi.fn() }, offline: {}, movie });
            const bundle = await service.resolvePublicScrapeBundle({ carNum: "FC2-PPV-1234567" }, {}, { scope: { assertActive() {} } });

            expect(bundle.meta.title).toBe("");
            expect(bundle.coverUrl).toBe("");
        });

        it("caches stills[0] across thumb and extrafanart, avoids duplicate peekCached calls, and falls back to meta.code in uploadCompanionCover", async () => {
            const jpeg = makeJpegBytes([5, 5]);
            const still0 = makeJpegBytes([6, 6]);
            const httpCalls = [];
            const dirItems = [];
            let seq = 1;
            const offline = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async () => ({ items: dirItems, hasMore: false })),
                createFolder: vi.fn(async (integrationId, name, parentId, options) => {
                    expect(integrationId).toBe("one115");
                    expect(name).toBe("extrafanart");
                    expect(parentId).toBe("500");
                    expect(options?.expectedAccountId).toBe("1001");
                    return { success: true, folderId: "501", name: "extrafanart" };
                }),
                uploadAsset: vi.fn(async (_id, file) => {
                    const fileId = `id-${seq++}`;
                    dirItems.push({ fileId, name: file.filename, size: file.bytes.byteLength, sha1: await computeSha1(file.bytes), isFolder: false });
                    return { success: true, fileId };
                }),
                deleteFiles: vi.fn(),
            };
            const http = {
                request: vi.fn(async (opts) => {
                    httpCalls.push(opts.url);
                    return { data: opts.url.includes("s1") ? still0 : jpeg, responseHeaders: "content-type: image/jpeg" };
                }),
            };
            const translation = { peekCached: vi.fn(async () => null) };
            const movie = {
                resolve: vi.fn(async () => null),
                detail: vi.fn(async () => null),
            };
            const service = new OneOneFiveScrapeService({ http, offline, movie, translation });

            // 1. peekCached not called twice for the same title when enrichment returns nothing
            await service.resolvePublicScrapeBundle(
                { carNum: "SSIS-800" },
                { title: "Same Original Title" },
                { scope: { assertActive() {} } },
            );
            expect(translation.peekCached).toHaveBeenCalledTimes(1);

            // 2. thumb + extrafanart share stills[0] download (fetched only once)
            await service.scrapeTarget({
                accountId: "1001",
                targetFolderId: "500",
                videoNames: ["SSIS-800.mp4"],
                movieRef: { carNum: "SSIS-800" },
                meta: {
                    title: "Title",
                    coverUrl: "https://img.example.com/c.jpg",
                    stills: ["https://img.example.com/s1.jpg", "https://img.example.com/s2.jpg"],
                },
                settings: { enableThumb: true, enableExtrafanart: true, extrafanartCount: 2 },
            });
            expect(httpCalls.filter((u) => u === "https://img.example.com/s1.jpg")).toHaveLength(1);

            // 3. uploadCompanionCover falls back to meta.code when carNum and match.name stem are empty/missing
            const coverRes = await service.uploadCompanionCover(
                { folderId: "500", accountId: "1001", name: ".mp4" },
                { meta: { code: "ssis801", coverUrl: "https://img.example.com/c.jpg" } },
            );
            expect(coverRes.filename).toBe("SSIS-801.jpg");
        });
    });

    describe("scrape account precheck and asset guards", () => {
        it("skips redundant account precheck inside scrapeTarget while keeping public default and pre-delete verify", async () => {
            const bytes = makeJpegBytes([1, 2, 3]);
            const sha1 = await computeSha1(bytes);
            const oldItem = { fileId: "old-1", name: "poster.jpg", size: 5, sha1: "oldsha", isFolder: false };

            // 1. Public uploadVerifiedAsset keeps account precheck enabled by default
            const offlineDefault = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async () => ({ items: [], hasMore: false })),
                uploadAsset: vi.fn(async () => ({ success: true, fileId: "f-1" })),
                deleteFiles: vi.fn(),
            };
            const svcDefault = new OneOneFiveScrapeService({ http: {}, offline: offlineDefault, movie: {} });
            await expect(svcDefault.uploadVerifiedAsset({
                accountId: "1001",
                folderId: "200",
                filename: "poster.jpg",
                bytes,
                prelistedItems: [],
            })).rejects.toThrow(/核实落地/);
            expect(offlineDefault.getAccountIdentity).toHaveBeenCalledTimes(1);

            // 2. skipAccountPrecheck skips only the initial precheck; overwrite pre-delete verification still runs
            let uploaded = false;
            const offlineOverwrite = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async () => ({
                    items: uploaded
                        ? [oldItem, { fileId: "new-1", name: "poster.jpg", size: bytes.byteLength, sha1, isFolder: false }]
                        : [oldItem],
                    hasMore: false,
                })),
                uploadAsset: vi.fn(async () => {
                    uploaded = true;
                    return { success: true, fileId: "new-1" };
                }),
                deleteFiles: vi.fn(async () => ({ success: true })),
            };
            const svcOverwrite = new OneOneFiveScrapeService({ http: {}, offline: offlineOverwrite, movie: {} });
            const owRes = await svcOverwrite.uploadVerifiedAsset({
                accountId: "1001",
                folderId: "200",
                filename: "poster.jpg",
                bytes,
                conflictMode: "overwrite",
                prelistedItems: [oldItem],
                skipAccountPrecheck: true,
            });
            expect(owRes.status).toBe("uploaded");
            expect(offlineOverwrite.getAccountIdentity).toHaveBeenCalledTimes(1);
            expect(offlineOverwrite.deleteFiles).toHaveBeenCalledTimes(1);

            // 3. scrapeTarget checks account once upfront across multiple asset uploads (no per-asset redundancy)
            const dirItems = [];
            let seq = 1;
            const offlineBatch = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async () => ({ items: dirItems, hasMore: false })),
                uploadAsset: vi.fn(async (_id, file) => {
                    const fileId = `up-${seq++}`;
                    dirItems.push({ fileId, name: file.filename, size: file.bytes.byteLength, sha1: await computeSha1(file.bytes), isFolder: false });
                    return { success: true, fileId };
                }),
                deleteFiles: vi.fn(),
            };
            const http = { request: vi.fn(async () => ({ data: bytes, responseHeaders: "content-type: image/jpeg" })) };
            const cropStub = vi.fn(async () => ({ bytes, mimeType: "image/jpeg", cropped: true }));
            const svcBatch = new OneOneFiveScrapeService({ http, offline: offlineBatch, movie: {}, cropPortraitPoster: cropStub, assetUploadIntervalMs: 0 });
            const batchRes = await svcBatch.scrapeTarget({
                accountId: "1001",
                targetFolderId: "200",
                videoNames: ["SSIS-900.mp4"],
                movieRef: { carNum: "SSIS-900" },
                meta: { title: "Title", coverUrl: "https://img.example.com/cover.jpg" },
                settings: { enableThumb: true, enableExtrafanart: false },
            });
            expect(batchRes.status).toBe("done");
            expect(batchRes.uploadedCount).toBe(4);
            expect(offlineBatch.getAccountIdentity).toHaveBeenCalledTimes(1);
        });

        it("throttles consecutive scrapeTarget uploads with assetUploadIntervalMs and clears timer on abort", async () => {
            vi.useFakeTimers();
            const timerArmed = [];
            let onTimerArmed = null;
            const origSetTimeout = globalThis.setTimeout;
            const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout").mockImplementation((fn, delay, ...args) => {
                timerArmed.push(delay);
                const handle = origSetTimeout(fn, delay, ...args);
                onTimerArmed?.(delay);
                return handle;
            });
            const waitForTimerArmed = () => new Promise((resolve) => {
                onTimerArmed = (delay) => {
                    onTimerArmed = null;
                    resolve(delay);
                };
            });
            try {
                const bytes = makeJpegBytes([4, 5, 6]);
                const dirItems = [];
                let seq = 1;
                const uploadTimes = [];
                const cropStub = vi.fn(async () => ({ bytes, mimeType: "image/jpeg", cropped: true }));
                const offline = {
                    getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                    listDirectory: vi.fn(async () => ({ items: dirItems, hasMore: false })),
                    uploadAsset: vi.fn(async (_id, file) => {
                        uploadTimes.push({ name: file.filename, at: Date.now() });
                        const fileId = `t-${seq++}`;
                        dirItems.push({ fileId, name: file.filename, size: file.bytes.byteLength, sha1: await computeSha1(file.bytes), isFolder: false });
                        return { success: true, fileId };
                    }),
                };
                const http = { request: vi.fn(async () => ({ data: bytes, responseHeaders: "content-type: image/jpeg" })) };
                const svc = new OneOneFiveScrapeService({ http, offline, movie: {}, cropPortraitPoster: cropStub, assetUploadIntervalMs: 150 });

                const startAt = Date.now();
                const secondTimer = waitForTimerArmed();
                const promise = svc.scrapeTarget({
                    accountId: "1001",
                    targetFolderId: "200",
                    videoNames: ["SSIS-901.mp4"],
                    movieRef: { carNum: "SSIS-901" },
                    meta: { title: "Title", coverUrl: "https://img.example.com/cover.jpg" },
                    settings: { enableThumb: false, enableExtrafanart: false },
                });

                // First upload starts with zero delay and arms the 150ms timer before the second upload
                expect(await secondTimer).toBe(150);
                expect(uploadTimes).toHaveLength(1);
                expect(uploadTimes[0].at - startAt).toBe(0);

                await vi.advanceTimersByTimeAsync(149);
                expect(uploadTimes).toHaveLength(1);

                const thirdTimer = waitForTimerArmed();
                await vi.advanceTimersByTimeAsync(1);
                expect(await thirdTimer).toBe(150);
                expect(uploadTimes).toHaveLength(2);
                expect(uploadTimes[1].at - uploadTimes[0].at).toBe(150);

                await vi.advanceTimersByTimeAsync(150);
                const res = await promise;
                expect(res.uploadedCount).toBe(3);
                expect(uploadTimes[2].at - uploadTimes[1].at).toBe(150);
                expect(timerArmed).toEqual([150, 150]);

                // Abort while waiting on throttle timer clears timer immediately and attaches summary
                const controller = new AbortController();
                const abortDir = [];
                let abortSeq = 1;
                const offlineAbort = {
                    getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                    listDirectory: vi.fn(async () => ({ items: abortDir, hasMore: false })),
                    uploadAsset: vi.fn(async (_id, file) => {
                        const fileId = `a-${abortSeq++}`;
                        abortDir.push({ fileId, name: file.filename, size: file.bytes.byteLength, sha1: await computeSha1(file.bytes), isFolder: false });
                        return { success: true, fileId };
                    }),
                };
                const svcAbort = new OneOneFiveScrapeService({ http, offline: offlineAbort, movie: {}, cropPortraitPoster: cropStub, assetUploadIntervalMs: 500 });
                const abortTimer = waitForTimerArmed();
                const abortPromise = svcAbort.scrapeTarget({
                    accountId: "1001",
                    targetFolderId: "200",
                    videoNames: ["SSIS-902.mp4"],
                    movieRef: { carNum: "SSIS-902" },
                    meta: { title: "Title", coverUrl: "https://img.example.com/cover.jpg" },
                    settings: { enableThumb: false, enableExtrafanart: false },
                    scope: {
                        signal: controller.signal,
                        assertActive() {
                            if (controller.signal.aborted) throw controller.signal.reason;
                        },
                    },
                });
                const abortAssertion = expect(abortPromise).rejects.toMatchObject({
                    name: "AbortError",
                    scrapeSummary: {
                        status: "failed",
                        uploadedCount: 1,
                        skippedCount: 0,
                    },
                });
                expect(await abortTimer).toBe(500);
                expect(offlineAbort.uploadAsset).toHaveBeenCalledTimes(1);
                expect(vi.getTimerCount()).toBe(1);
                controller.abort(Object.assign(new Error("user cancelled"), { name: "AbortError", code: "ABORTED" }));
                expect(vi.getTimerCount()).toBe(0);
                await abortAssertion;
            } finally {
                setTimeoutSpy.mockRestore();
                vi.useRealTimers();
            }
        });

        it("short-circuits remaining uploads on OSS 403 while preserving prior TIMEOUT warning, counts, and strict whitelist redaction", async () => {
            const bytes = makeJpegBytes([7, 8, 9]);
            const oss403 = new JhsError("OPERATION_FAILED", "OSS 签名校验失败（HTTP 403）", {
                source: "one115",
                retryable: false,
                details: {
                    status: 403,
                    domain: "fhnfile.oss-cn-shenzhen.aliyuncs.com",
                    step: "upload-oss",
                    ossCode: "SignatureDoesNotMatch",
                    ossRequestId: "66A1-2B3C",
                    responseClass: "xml",
                    stringToSign: "SECRET_STRING_TO_SIGN",
                    signatureProvided: "SECRET_SIG",
                    ossAccessKeyId: "SECRET_AK",
                    rawMessage: "forbidden xml detail",
                },
            });

            // Case A: movie.nfo TIMEOUT -> poster.jpg OSS 403 -> status "failed", preserves both warnings, skips fanart/thumb/extrafanart
            const attemptedA = [];
            const offlineA = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async () => ({ items: [], hasMore: false })),
                createFolder: vi.fn(),
                uploadAsset: vi.fn(async (_id, file) => {
                    attemptedA.push(file.filename);
                    if (file.filename === "movie.nfo") {
                        throw new JhsError("TIMEOUT", "上传超时", { source: "one115", retryable: true });
                    }
                    throw oss403;
                }),
            };
            const http = { request: vi.fn(async () => ({ data: bytes, responseHeaders: "content-type: image/jpeg" })) };
            const svcA = new OneOneFiveScrapeService({ http, offline: offlineA, movie: {}, assetUploadIntervalMs: 0 });
            const resA = await svcA.scrapeTarget({
                accountId: "1001",
                targetFolderId: "200",
                videoNames: ["JQJ-020.mp4"],
                movieRef: { carNum: "JQJ-020" },
                meta: {
                    title: "Title",
                    coverUrl: "https://img.example.com/cover.jpg",
                    stills: ["https://img.example.com/s1.jpg"],
                },
                settings: { enableThumb: true, enableExtrafanart: true },
            });
            expect(attemptedA).toEqual(["movie.nfo", "poster.jpg"]);
            expect(offlineA.createFolder).not.toHaveBeenCalled();
            expect(resA.status).toBe("failed");
            expect(resA.uploadedCount).toBe(0);
            expect(resA.skippedCount).toBe(0);
            expect(resA.warnings.some((w) => w.includes("movie.nfo") && w.includes("上传超时"))).toBe(true);
            const ossWarn = resA.warnings.find((w) => w.includes("poster.jpg")) ?? "";
            expect(ossWarn).toContain("upload-oss");
            expect(ossWarn).toContain("fhnfile.oss-cn-shenzhen.aliyuncs.com");
            expect(ossWarn).toContain("HTTP 403");
            expect(ossWarn).toContain("SignatureDoesNotMatch");
            expect(ossWarn).toContain("req=66A1-2B3C");
            expect(ossWarn).toContain("xml");
            expect(ossWarn).not.toMatch(/SECRET_STRING_TO_SIGN|SECRET_SIG|SECRET_AK|forbidden xml detail/);

            // Case B: movie.nfo uploaded -> poster.jpg OSS 403 -> status "partial", preserves uploadedCount=1
            const dirB = [];
            const attemptedB = [];
            const offlineB = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async () => ({ items: dirB, hasMore: false })),
                createFolder: vi.fn(),
                uploadAsset: vi.fn(async (_id, file) => {
                    attemptedB.push(file.filename);
                    if (file.filename === "movie.nfo") {
                        dirB.push({ fileId: "nfo-1", name: file.filename, size: file.bytes.byteLength, sha1: await computeSha1(file.bytes), isFolder: false });
                        return { success: true, fileId: "nfo-1" };
                    }
                    throw oss403;
                }),
            };
            const svcB = new OneOneFiveScrapeService({ http, offline: offlineB, movie: {}, assetUploadIntervalMs: 0 });
            const resB = await svcB.scrapeTarget({
                accountId: "1001",
                targetFolderId: "200",
                videoNames: ["JQJ-021.mp4"],
                movieRef: { carNum: "JQJ-021" },
                meta: { title: "Title", coverUrl: "https://img.example.com/cover.jpg" },
                settings: { enableThumb: true, enableExtrafanart: true },
            });
            expect(attemptedB).toEqual(["movie.nfo", "poster.jpg"]);
            expect(offlineB.createFolder).not.toHaveBeenCalled();
            expect(resB.status).toBe("partial");
            expect(resB.uploadedCount).toBe(1);
            expect(resB.skippedCount).toBe(0);
            expect(resB.warnings.some((w) => w.includes("SignatureDoesNotMatch"))).toBe(true);

            // Case C: formatWarning strips malicious details and XML tag secrets
            const dirtyErr = new JhsError(
                "OPERATION_FAILED",
                "fail <StringToSign>LEAK1</StringToSign> <SignatureProvided>LEAK2</SignatureProvided> <OSSAccessKeyId>LEAK3</OSSAccessKeyId> <Message>LEAK4</Message>",
                {
                    details: {
                        step: "bad-step",
                        domain: "evil.com/path?sig=LEAK5",
                        status: 999,
                        ossCode: "Bad_Code!",
                        ossRequestId: "bad req id!",
                        responseClass: "script",
                    },
                },
            );
            const offlineC = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async () => ({ items: [], hasMore: false })),
                uploadAsset: vi.fn(async () => { throw dirtyErr; }),
            };
            const svcC = new OneOneFiveScrapeService({ http, offline: offlineC, movie: {}, assetUploadIntervalMs: 0 });
            const resC = await svcC.scrapeTarget({
                accountId: "1001",
                targetFolderId: "200",
                videoNames: ["JQJ-022.mp4"],
                movieRef: { carNum: "JQJ-022" },
                meta: { title: "Title" },
                settings: { enableThumb: false },
            });
            const joinedC = resC.warnings.join("\n");
            expect(joinedC).not.toMatch(/LEAK1|LEAK2|LEAK3|LEAK4|LEAK5|bad-step|Bad_Code|bad req id|script|999/);
        });

        it("attaches frozen scrapeSummary to propagated errors and wraps non-extensible errors without losing fields", async () => {
            const bytes = makeJpegBytes([2, 4, 6]);
            const http = { request: vi.fn(async () => ({ data: bytes, responseHeaders: "content-type: image/jpeg" })) };

            // Case 1: extensible error gets frozen scrapeSummary attached in place
            const authErr = new JhsError("AUTH_REQUIRED", "登录态失效", {
                source: "one115",
                retryable: false,
                details: { status: 401, step: "upload-init" },
            });
            const offlineAuth = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async () => ({ items: [], hasMore: false })),
                uploadAsset: vi.fn(async (_id, file) => {
                    if (file.filename === "movie.nfo") {
                        throw new JhsError("TIMEOUT", "NFO 超时", { source: "one115", retryable: true });
                    }
                    throw authErr;
                }),
            };
            const svcAuth = new OneOneFiveScrapeService({ http, offline: offlineAuth, movie: {}, assetUploadIntervalMs: 0 });
            let caughtAuth;
            try {
                await svcAuth.scrapeTarget({
                    accountId: "1001",
                    targetFolderId: "200",
                    videoNames: ["SSIS-903.mp4"],
                    movieRef: { carNum: "SSIS-903" },
                    meta: { title: "Title", coverUrl: "https://img.example.com/cover.jpg" },
                    settings: { enableThumb: false },
                });
            } catch (err) {
                caughtAuth = err;
            }
            expect(caughtAuth).toBe(authErr);
            expect(Object.isFrozen(caughtAuth.scrapeSummary)).toBe(true);
            expect(Object.isFrozen(caughtAuth.scrapeSummary.warnings)).toBe(true);
            expect(caughtAuth.scrapeSummary.status).toBe("failed");
            expect(caughtAuth.scrapeSummary.uploadedCount).toBe(0);
            expect(caughtAuth.scrapeSummary.skippedCount).toBe(0);
            expect(caughtAuth.scrapeSummary.warnings.some((w) => w.includes("movie.nfo") && w.includes("NFO 超时"))).toBe(true);
            expect(caughtAuth.scrapeSummary.warnings.some((w) => w.includes("poster.jpg") && w.includes("upload-init"))).toBe(true);

            // Case 2: non-extensible frozen error is wrapped while preserving code, retryable, details
            const dirItems = [];
            const frozenErr = Object.freeze(Object.assign(new Error("频控限制"), {
                name: "RateLimitError",
                code: "RATE_LIMITED",
                retryable: true,
                source: "one115",
                details: Object.freeze({ status: 429, step: "upload-oss" }),
            }));
            const offlineFrozen = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async () => ({ items: dirItems, hasMore: false })),
                uploadAsset: vi.fn(async (_id, file) => {
                    if (file.filename === "movie.nfo") {
                        dirItems.push({ fileId: "nfo-ok", name: file.filename, size: file.bytes.byteLength, sha1: await computeSha1(file.bytes), isFolder: false });
                        return { success: true, fileId: "nfo-ok" };
                    }
                    throw frozenErr;
                }),
            };
            const svcFrozen = new OneOneFiveScrapeService({ http, offline: offlineFrozen, movie: {}, assetUploadIntervalMs: 0 });
            let caughtFrozen;
            try {
                await svcFrozen.scrapeTarget({
                    accountId: "1001",
                    targetFolderId: "200",
                    videoNames: ["SSIS-904.mp4"],
                    movieRef: { carNum: "SSIS-904" },
                    meta: { title: "Title", coverUrl: "https://img.example.com/cover.jpg" },
                    settings: { enableThumb: false },
                });
            } catch (err) {
                caughtFrozen = err;
            }
            expect(caughtFrozen).toBeInstanceOf(Error);
            expect(caughtFrozen).not.toBe(frozenErr);
            expect(caughtFrozen.code).toBe("RATE_LIMITED");
            expect(caughtFrozen.retryable).toBe(true);
            expect(caughtFrozen.source).toBe("one115");
            expect(caughtFrozen.details).toEqual({ status: 429, step: "upload-oss" });
            expect(Object.isFrozen(caughtFrozen.scrapeSummary)).toBe(true);
            expect(caughtFrozen.scrapeSummary.status).toBe("failed");
            expect(caughtFrozen.scrapeSummary.uploadedCount).toBe(1);
            expect(caughtFrozen.scrapeSummary.skippedCount).toBe(0);
            expect(caughtFrozen.scrapeSummary.warnings.some((w) => w.includes("poster.jpg") && w.includes("upload-oss"))).toBe(true);
        });

        it("redacts Basic auth, relative OSS query secrets, attributed/unclosed XML tags linearly, and handles 2000 unclosed tags quickly", async () => {
            const runScrapeWithError = async (message) => {
                const offline = {
                    getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                    listDirectory: vi.fn(async () => ({ items: [], hasMore: false })),
                    uploadAsset: vi.fn(async () => {
                        throw new JhsError("OPERATION_FAILED", message, { source: "one115" });
                    }),
                };
                const svc = new OneOneFiveScrapeService({ http: {}, offline, movie: {}, assetUploadIntervalMs: 0 });
                const res = await svc.scrapeTarget({
                    accountId: "1001",
                    targetFolderId: "200",
                    videoNames: ["JQJ-030.mp4"],
                    movieRef: { carNum: "JQJ-030" },
                    meta: { title: "Title" },
                    settings: { enableThumb: false },
                });
                return res.warnings.join("\n");
            };

            const basicWarn = await runScrapeWithError("auth failed Basic dXNlcjpzZWNyZXQ=");
            expect(basicWarn).toContain("Basic [REDACTED]");
            expect(basicWarn).not.toContain("dXNlcjpzZWNyZXQ=");

            const queryWarn = await runScrapeWithError(
                "POST /upload?OSSAccessKeyId=AKSECRET&x-oss-security-token=TOKSECRET&policy=POLSECRET&Signature=SIGSECRET failed",
            );
            expect(queryWarn).not.toMatch(/AKSECRET|TOKSECRET|POLSECRET|SIGSECRET/);
            expect(queryWarn).toContain("OSSAccessKeyId=[REDACTED]");
            expect(queryWarn).toContain("x-oss-security-token=[REDACTED]");
            expect(queryWarn).toContain("policy=[REDACTED]");
            expect(queryWarn).toContain("Signature=[REDACTED]");

            const attrXmlWarn = await runScrapeWithError('oss <Message attr="x">XMLATTR</Message> tail');
            expect(attrXmlWarn).not.toContain("XMLATTR");
            expect(attrXmlWarn).toContain("tail");

            const unclosedXmlWarn = await runScrapeWithError("oss <Message>XMLUNCLOSED");
            expect(unclosedXmlWarn).not.toContain("XMLUNCLOSED");

            const manyUnclosed = "<Message>".repeat(2000) + "UNCLOSED_SECRET";
            const startMs = Date.now();
            const manyWarn = await runScrapeWithError(manyUnclosed);
            expect(Date.now() - startMs).toBeLessThan(500);
            expect(manyWarn).not.toContain("UNCLOSED_SECRET");

            const manyOpenNoClose = "<Message ".repeat(2000) + "OPEN_SECRET";
            const startOpenMs = Date.now();
            const manyOpenWarn = await runScrapeWithError(manyOpenNoClose);
            expect(Date.now() - startOpenMs).toBeLessThan(500);
            expect(manyOpenWarn).not.toContain("OPEN_SECRET");
        });

        it("redacts AWSAccessKeyId, self-closing attributed tags, and nested same-name XML tags while preserving non-target tags", async () => {
            const runScrapeWithError = async (message) => {
                const offline = {
                    getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                    listDirectory: vi.fn(async () => ({ items: [], hasMore: false })),
                    uploadAsset: vi.fn(async () => {
                        throw new JhsError("OPERATION_FAILED", message, { source: "one115" });
                    }),
                };
                const svc = new OneOneFiveScrapeService({ http: {}, offline, movie: {}, assetUploadIntervalMs: 0 });
                const res = await svc.scrapeTarget({
                    accountId: "1001",
                    targetFolderId: "200",
                    videoNames: ["JQJ-031.mp4"],
                    movieRef: { carNum: "JQJ-031" },
                    meta: { title: "Title" },
                    settings: { enableThumb: false },
                });
                return res.warnings.join("\n");
            };

            const awsWarn = await runScrapeWithError("<AWSAccessKeyId>SECRET</AWSAccessKeyId>");
            expect(awsWarn).toContain("<AWSAccessKeyId>[REDACTED]</AWSAccessKeyId>");
            expect(awsWarn).not.toContain("SECRET");

            const selfClosingWarn = await runScrapeWithError('<OSSAccessKeyId id="SECRET"/>');
            expect(selfClosingWarn).toContain("<OSSAccessKeyId>[REDACTED]</OSSAccessKeyId>");
            expect(selfClosingWarn).not.toContain("SECRET");

            const nonTargetWarn = await runScrapeWithError("<StringToSignBytes>KEEP</StringToSignBytes>");
            expect(nonTargetWarn).toContain("<StringToSignBytes>KEEP</StringToSignBytes>");

            const nestedWarn = await runScrapeWithError("<Message>outer<Message>inner</Message>SECRET_OUTER</Message>");
            expect(nestedWarn).toContain("<Message>[REDACTED]</Message>");
            expect(nestedWarn).not.toContain("SECRET_OUTER");
        });

        it("wraps non-AbortError signal.reason as ABORTED, defaults assetUploadIntervalMs to 150, and still verifies blank accountId", async () => {
            // 1. Blank accountId with skipAccountPrecheck: true still calls verifyAccount and rejects AUTH_REQUIRED
            const offlineBlank = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "" })),
                listDirectory: vi.fn(),
                uploadAsset: vi.fn(),
                deleteFiles: vi.fn(),
            };
            const svcBlank = new OneOneFiveScrapeService({ http: {}, offline: offlineBlank, movie: {} });
            await expect(svcBlank.uploadVerifiedAsset({
                accountId: "   ",
                folderId: "200",
                filename: "poster.jpg",
                bytes: makeJpegBytes([1]),
                prelistedItems: [],
                skipAccountPrecheck: true,
            })).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
            expect(offlineBlank.getAccountIdentity).toHaveBeenCalledTimes(1);
            expect(offlineBlank.uploadAsset).not.toHaveBeenCalled();

            // 2. Omitting assetUploadIntervalMs defaults to 150ms, and non-AbortError signal.reason aborts immediately as ABORTED
            vi.useFakeTimers();
            const timerArmed = [];
            let onTimerArmed = null;
            const origSetTimeout = globalThis.setTimeout;
            const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout").mockImplementation((fn, delay, ...args) => {
                timerArmed.push(delay);
                const handle = origSetTimeout(fn, delay, ...args);
                onTimerArmed?.(delay);
                return handle;
            });
            const waitForTimerArmed = () => new Promise((resolve) => {
                onTimerArmed = (delay) => {
                    onTimerArmed = null;
                    resolve(delay);
                };
            });
            try {
                const bytes = makeJpegBytes([3, 5, 7]);
                const dirItems = [];
                let seq = 1;
                const controller = new AbortController();
                const offline = {
                    getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                    listDirectory: vi.fn(async () => ({ items: dirItems, hasMore: false })),
                    uploadAsset: vi.fn(async (_id, file) => {
                        const fileId = `c-${seq++}`;
                        dirItems.push({ fileId, name: file.filename, size: file.bytes.byteLength, sha1: await computeSha1(file.bytes), isFolder: false });
                        return { success: true, fileId };
                    }),
                };
                const http = { request: vi.fn(async () => ({ data: bytes, responseHeaders: "content-type: image/jpeg" })) };
                const cropStub = vi.fn(async () => ({ bytes, mimeType: "image/jpeg", cropped: true }));
                const svcDefault = new OneOneFiveScrapeService({ http, offline, movie: {}, cropPortraitPoster: cropStub });

                const firstTimer = waitForTimerArmed();
                const promise = svcDefault.scrapeTarget({
                    accountId: "1001",
                    targetFolderId: "200",
                    videoNames: ["SSIS-905.mp4"],
                    movieRef: { carNum: "SSIS-905" },
                    meta: { title: "Title", coverUrl: "https://img.example.com/cover.jpg" },
                    settings: { enableThumb: false, enableExtrafanart: false },
                    scope: {
                        signal: controller.signal,
                        assertActive() {
                            if (controller.signal.aborted) throw controller.signal.reason;
                        },
                    },
                });
                const abortAssertion = expect(promise).rejects.toMatchObject({
                    code: "ABORTED",
                    scrapeSummary: {
                        status: "failed",
                        uploadedCount: 1,
                        skippedCount: 0,
                    },
                });
                expect(await firstTimer).toBe(150);
                expect(timerArmed).toEqual([150]);
                expect(offline.uploadAsset).toHaveBeenCalledTimes(1);
                controller.abort(new Error("custom-cancel"));
                expect(vi.getTimerCount()).toBe(0);
                await abortAssertion;
                expect(offline.uploadAsset).toHaveBeenCalledTimes(1);
            } finally {
                setTimeoutSpy.mockRestore();
                vi.useRealTimers();
            }
        });
    });

    describe("extrafanart createFolder and summary preservation", () => {
        it("creates extrafanart folder and uploads fanart1.jpg through real OfflineService integration contract", async () => {
            const jpeg = makeJpegBytes([1, 2, 3]);
            const croppedPoster = makeJpegBytes([9, 9, 9]);
            const folderFiles = new Map([["200", []], ["201", []]]);
            let seq = 1;

            const adapter = {
                getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                listDirectory: vi.fn(async (folderId) => ({
                    items: folderFiles.get(folderId) ?? [],
                    hasMore: false,
                })),
                createFolder: vi.fn(async (name, parentId, context) => {
                    expect(name).toBe("extrafanart");
                    expect(parentId).toBe("200");
                    expect(context?.expectedAccountId).toBe("1001");
                    return { success: true, folderId: "201", name };
                }),
                uploadAsset: vi.fn(async (file) => {
                    const fileId = `real-${seq++}`;
                    const list = folderFiles.get(file.folderId) ?? [];
                    list.push({
                        fileId,
                        name: file.filename,
                        size: file.bytes.byteLength,
                        sha1: await computeSha1(file.bytes),
                        isFolder: false,
                    });
                    folderFiles.set(file.folderId, list);
                    return { success: true, fileId };
                }),
                deleteFiles: vi.fn(),
            };
            const offline = new OfflineService({
                getAdapter(id) {
                    if (id !== "one115") throw new Error(`Unknown integration: ${id}`);
                    return adapter;
                },
            });
            const http = {
                request: vi.fn(async () => ({ data: jpeg, responseHeaders: "content-type: image/jpeg" })),
            };
            const cropStub = vi.fn(async () => ({ bytes: croppedPoster, mimeType: "image/jpeg", cropped: true }));
            const service = new OneOneFiveScrapeService({ http, offline, movie: {}, cropPortraitPoster: cropStub, assetUploadIntervalMs: 0 });

            const res = await service.scrapeTarget({
                accountId: "1001",
                targetFolderId: "200",
                videoNames: ["SSIS-001.mp4"],
                verified: true,
                movieRef: { carNum: "SSIS-001" },
                meta: {
                    title: "Title",
                    coverUrl: "https://img.example.com/cover.jpg",
                    stills: ["https://img.example.com/s1.jpg"],
                },
                settings: { enableThumb: true, enableExtrafanart: true, extrafanartCount: 3 },
            });

            expect(adapter.createFolder).toHaveBeenCalledTimes(1);
            expect(res.status).toBe("done");
            expect(res.uploadedCount).toBe(5);
            expect(folderFiles.get("201").map((i) => i.name)).toEqual(["fanart1.jpg"]);
        });

        it("preserves prior scrape summary and avoids duplicate warnings when Step 3 fails", async () => {
            const jpeg = makeJpegBytes([4, 5, 6]);
            const croppedPoster = makeJpegBytes([7, 8, 9]);
            const createBaseFixture = ({ getAccountIdentity, createFolder, listDirectory }) => {
                const folderFiles = new Map([["200", []], ["201", []]]);
                let seq = 1;
                const offline = {
                    getAccountIdentity: getAccountIdentity ?? vi.fn(async () => ({ accountId: "1001" })),
                    listDirectory: vi.fn(async (id, folderId, ctx) => {
                        if (listDirectory) return listDirectory(folderId, folderFiles, id, ctx);
                        return { items: folderFiles.get(folderId) ?? [], hasMore: false };
                    }),
                    createFolder,
                    uploadAsset: vi.fn(async (_id, file) => {
                        const fileId = `s-${seq++}`;
                        const list = folderFiles.get(file.folderId) ?? [];
                        list.push({
                            fileId,
                            name: file.filename,
                            size: file.bytes.byteLength,
                            sha1: await computeSha1(file.bytes),
                            isFolder: false,
                        });
                        folderFiles.set(file.folderId, list);
                        return { success: true, fileId };
                    }),
                    deleteFiles: vi.fn(),
                };
                const http = {
                    request: vi.fn(async (opts) => {
                        if (opts.url.includes("broken-cover")) {
                            return { data: new TextEncoder().encode("<html>404</html>").buffer, responseHeaders: "content-type: text/html" };
                        }
                        return { data: jpeg, responseHeaders: "content-type: image/jpeg" };
                    }),
                };
                const cropStub = vi.fn(async () => ({ bytes: croppedPoster, mimeType: "image/jpeg", cropped: true }));
                return new OneOneFiveScrapeService({ http, offline, movie: {}, cropPortraitPoster: cropStub, assetUploadIntervalMs: 0 });
            };
            const targetInput = {
                accountId: "1001",
                targetFolderId: "200",
                videoNames: ["SSIS-001.mp4"],
                verified: true,
                movieRef: { carNum: "SSIS-001" },
                meta: {
                    title: "Title",
                    coverUrl: "https://img.example.com/broken-cover.jpg",
                    stills: ["https://img.example.com/s1.jpg"],
                },
                settings: { enableThumb: true, enableExtrafanart: true, extrafanartCount: 3 },
            };

            // Non-fatal branch: createFolder throws ordinary Error -> partial with prior warning, no duplicate fallback warning
            const svcCreateBoom = createBaseFixture({
                createFolder: vi.fn(async () => {
                    throw new Error("boom");
                }),
            });
            const resCreateBoom = await svcCreateBoom.scrapeTarget(targetInput);
            expect(resCreateBoom.status).toBe("partial");
            expect(resCreateBoom.uploadedCount).toBe(4);
            expect(resCreateBoom.warnings.some((w) => !w.includes("extrafanart"))).toBe(true);
            expect(resCreateBoom.warnings.some((w) => w.includes("准备 extrafanart 目录失败") && w.includes("boom"))).toBe(true);
            expect(resCreateBoom.warnings.some((w) => w.includes("未能创建或定位 extrafanart 目录"))).toBe(false);

            // Non-fatal branch: listDirectory throws ordinary Error -> partial with prior warning, no duplicate fallback warning
            const svcListBoom = createBaseFixture({
                createFolder: vi.fn(async () => ({ success: true, folderId: "201", name: "extrafanart" })),
                listDirectory: (folderId, folderFiles) => {
                    if (folderId === "201") throw new Error("list boom");
                    return { items: folderFiles.get(folderId) ?? [], hasMore: false };
                },
            });
            const resListBoom = await svcListBoom.scrapeTarget(targetInput);
            expect(resListBoom.status).toBe("partial");
            expect(resListBoom.uploadedCount).toBe(4);
            expect(resListBoom.warnings.some((w) => !w.includes("extrafanart"))).toBe(true);
            expect(resListBoom.warnings.some((w) => w.includes("准备 extrafanart 目录失败") && w.includes("list boom"))).toBe(true);
            expect(resListBoom.warnings.some((w) => w.includes("未能创建或定位 extrafanart 目录"))).toBe(false);

            // Propagatable branch: createFolder throws AUTH_REQUIRED -> rethrows with frozen scrapeSummary
            const svcAuth = createBaseFixture({
                createFolder: vi.fn(async () => {
                    throw new JhsError("AUTH_REQUIRED", "登录态失效");
                }),
            });
            let authError = null;
            try {
                await svcAuth.scrapeTarget(targetInput);
            } catch (err) {
                authError = err;
            }
            expect(authError).toMatchObject({ code: "AUTH_REQUIRED" });
            expect(Object.isFrozen(authError.scrapeSummary)).toBe(true);
            expect(Object.isFrozen(authError.scrapeSummary.warnings)).toBe(true);
            expect(authError.scrapeSummary.status).toBe("failed");
            expect(authError.scrapeSummary.uploadedCount).toBe(4);
            expect(authError.scrapeSummary.warnings.some((w) => !w.includes("extrafanart"))).toBe(true);
            expect(authError.scrapeSummary.warnings.some((w) => w.includes("准备 extrafanart 目录失败"))).toBe(true);

            // Propagatable branch: Step 3 verifyAccount detects account switch -> rethrows with frozen scrapeSummary
            let idCalls = 0;
            const svcSwitched = createBaseFixture({
                getAccountIdentity: vi.fn(async () => {
                    idCalls += 1;
                    return { accountId: idCalls === 1 ? "1001" : "2002" };
                }),
                createFolder: vi.fn(),
            });
            let switchError = null;
            try {
                await svcSwitched.scrapeTarget(targetInput);
            } catch (err) {
                switchError = err;
            }
            expect(switchError).toMatchObject({ code: "SUBMISSION_ACCOUNT_CHANGED" });
            expect(Object.isFrozen(switchError.scrapeSummary)).toBe(true);
            expect(Object.isFrozen(switchError.scrapeSummary.warnings)).toBe(true);
            expect(switchError.scrapeSummary.status).toBe("failed");
            expect(switchError.scrapeSummary.uploadedCount).toBe(4);
            expect(switchError.scrapeSummary.warnings.some((w) => !w.includes("extrafanart"))).toBe(true);
            expect(switchError.scrapeSummary.warnings.some((w) => w.includes("准备 extrafanart 目录失败"))).toBe(true);
        });

        it("keeps Step 3 branches mutually exclusive for invalid folderId, incomplete pagination, existing folder errors, propagation codes, and redaction", async () => {
            const jpeg = makeJpegBytes([4, 5, 6]);
            const croppedPoster = makeJpegBytes([7, 8, 9]);
            const createFixture = ({ prelisted = [], getAccountIdentity, createFolder, listDirectory, uploadAsset } = {}) => {
                const folderFiles = new Map([["200", prelisted], ["201", []]]);
                let seq = 1;
                const offline = {
                    getAccountIdentity: getAccountIdentity ?? vi.fn(async () => ({ accountId: "1001" })),
                    listDirectory: vi.fn(async (id, folderId, ctx) => {
                        if (listDirectory) return listDirectory(folderId, folderFiles, id, ctx);
                        return { items: folderFiles.get(folderId) ?? [], hasMore: false };
                    }),
                    createFolder: createFolder ?? vi.fn(async () => ({ success: true, folderId: "201", name: "extrafanart" })),
                    uploadAsset: uploadAsset ?? vi.fn(async (_id, file) => {
                        const fileId = `e-${seq++}`;
                        const list = folderFiles.get(file.folderId) ?? [];
                        list.push({
                            fileId,
                            name: file.filename,
                            size: file.bytes.byteLength,
                            sha1: await computeSha1(file.bytes),
                            isFolder: false,
                        });
                        folderFiles.set(file.folderId, list);
                        return { success: true, fileId };
                    }),
                    deleteFiles: vi.fn(),
                };
                const http = {
                    request: vi.fn(async (opts) => {
                        if (opts.url.includes("broken")) {
                            return { data: new TextEncoder().encode("<html>404</html>").buffer, responseHeaders: "content-type: text/html" };
                        }
                        return { data: jpeg, responseHeaders: "content-type: image/jpeg" };
                    }),
                };
                const movie = { resolve: vi.fn(async () => null), detail: vi.fn(async () => null) };
                const cropStub = vi.fn(async () => ({ bytes: croppedPoster, mimeType: "image/jpeg", cropped: true }));
                return {
                    offline,
                    service: new OneOneFiveScrapeService({ http, offline, movie, cropPortraitPoster: cropStub, assetUploadIntervalMs: 0 }),
                };
            };
            const baseInput = {
                accountId: "1001",
                targetFolderId: "200",
                videoNames: ["SSIS-001.mp4"],
                verified: true,
                movieRef: { carNum: "SSIS-001" },
                meta: {
                    title: "Title",
                    coverUrl: "https://img.example.com/broken-cover.jpg",
                    stills: ["https://img.example.com/s1.jpg"],
                },
                settings: { enableThumb: true, enableExtrafanart: true, extrafanartCount: 3 },
            };

            // 1. Non-numeric folderId enters only the else branch
            const invalidFolder = createFixture({
                createFolder: vi.fn(async () => ({ success: true, folderId: "abc", name: "extrafanart" })),
            });
            const resInvalid = await invalidFolder.service.scrapeTarget(baseInput);
            expect(resInvalid.status).toBe("partial");
            expect(resInvalid.uploadedCount).toBe(4);
            expect(resInvalid.warnings.some((w) => w.includes("未能创建或定位 extrafanart 目录"))).toBe(true);
            expect(resInvalid.warnings.some((w) => w.includes("准备 extrafanart 目录失败"))).toBe(false);
            expect(invalidFolder.offline.listDirectory).not.toHaveBeenCalledWith("one115", "abc", expect.anything());

            // 2. Existing extrafanart folder skips second verifyAccount & createFolder, and catch still guards listAllDirectory throw
            const existingBoom = createFixture({
                prelisted: [{ folderId: "201", name: "extrafanart", isFolder: true }],
                listDirectory: (folderId, folderFiles) => {
                    if (folderId === "201") throw new Error("existing list boom");
                    return { items: folderFiles.get(folderId) ?? [], hasMore: false };
                },
            });
            const resExisting = await existingBoom.service.scrapeTarget(baseInput);
            expect(existingBoom.offline.getAccountIdentity).toHaveBeenCalledTimes(1);
            expect(existingBoom.offline.createFolder).not.toHaveBeenCalled();
            expect(resExisting.status).toBe("partial");
            expect(resExisting.uploadedCount).toBe(4);
            expect(resExisting.warnings.some((w) => w.includes("准备 extrafanart 目录失败") && w.includes("existing list boom"))).toBe(true);
            expect(resExisting.warnings.some((w) => w.includes("未能创建或定位 extrafanart 目录"))).toBe(false);

            // 3. Zero prior uploads/skips: incomplete pagination yields "skipped" (failedCount unchanged), non-fatal throw yields "failed"
            const zeroPriorInput = {
                accountId: "1001",
                targetFolderId: "200",
                videoNames: ["SSIS-001.mp4"],
                verified: true,
                movieRef: { carNum: "SSIS-001" },
                meta: {
                    title: "",
                    stills: ["https://img.example.com/broken-s0.jpg", "https://img.example.com/s1.jpg"],
                },
                settings: { enableThumb: false, enableExtrafanart: true, extrafanartCount: 3 },
            };
            const incompleteDir = createFixture({
                listDirectory: (folderId, folderFiles) => {
                    if (folderId === "201") {
                        return {
                            items: [{ fileId: "old-1", name: "existing.jpg", size: 1, isFolder: false }],
                            hasMore: true,
                            nextOffset: 0,
                        };
                    }
                    return { items: folderFiles.get(folderId) ?? [], hasMore: false };
                },
            });
            const resIncomplete = await incompleteDir.service.scrapeTarget(zeroPriorInput);
            expect(resIncomplete.status).toBe("skipped");
            expect(resIncomplete.uploadedCount).toBe(0);
            expect(resIncomplete.skippedCount).toBe(0);
            expect(resIncomplete.warnings.some((w) => w.includes("extrafanart 目录分页未完整，已跳过剧照上传"))).toBe(true);
            expect(incompleteDir.offline.uploadAsset).not.toHaveBeenCalled();

            const zeroPriorBoom = createFixture({
                createFolder: vi.fn(async () => {
                    throw new Error("zero prior boom");
                }),
            });
            const resZeroBoom = await zeroPriorBoom.service.scrapeTarget(zeroPriorInput);
            expect(resZeroBoom.status).toBe("failed");
            expect(resZeroBoom.uploadedCount).toBe(0);
            expect(resZeroBoom.skippedCount).toBe(0);
            expect(resZeroBoom.warnings.some((w) => w.includes("准备 extrafanart 目录失败") && w.includes("zero prior boom"))).toBe(true);
            expect(resZeroBoom.warnings.some((w) => w.includes("未能创建或定位 extrafanart 目录"))).toBe(false);

            // 4. RATE_LIMITED and ABORTED propagate with frozen scrapeSummary
            for (const code of ["RATE_LIMITED", "ABORTED"]) {
                const prop = createFixture({
                    createFolder: vi.fn(async () => {
                        throw new JhsError(code, `err ${code}`);
                    }),
                });
                let caught = null;
                try {
                    await prop.service.scrapeTarget(baseInput);
                } catch (err) {
                    caught = err;
                }
                expect(caught).toMatchObject({ code });
                expect(Object.isFrozen(caught.scrapeSummary)).toBe(true);
                expect(Object.isFrozen(caught.scrapeSummary.warnings)).toBe(true);
                expect(caught.scrapeSummary.status).toBe("failed");
                expect(caught.scrapeSummary.uploadedCount).toBe(4);
                expect(caught.scrapeSummary.warnings.some((w) => w.includes("准备 extrafanart 目录失败"))).toBe(true);
            }

            // 5. Sensitive XML tags, Bearer tokens, and signed URLs are redacted in Step 3 warnings
            const leak = createFixture({
                createFolder: vi.fn(async () => {
                    throw new Error(
                        "<OSSAccessKeyId>AKID-SECRET</OSSAccessKeyId> Bearer token-SECRET https://oss.example.com/p?x-oss-security-token=STS-SECRET",
                    );
                }),
            });
            const resLeak = await leak.service.scrapeTarget(baseInput);
            const prepWarning = resLeak.warnings.find((w) => w.includes("准备 extrafanart 目录失败")) ?? "";
            expect(prepWarning).toContain("准备 extrafanart 目录失败");
            expect(prepWarning).toContain("[REDACTED]");
            expect(prepWarning).toContain("[URL]");
            expect(prepWarning).not.toContain("AKID-SECRET");
            expect(prepWarning).not.toContain("token-SECRET");
            expect(prepWarning).not.toContain("STS-SECRET");
        });

        it("recovers extrafanart folder via a single read-only lookup on conflict and rejects ambiguous or non-conflict errors", async () => {
            const jpeg = makeJpegBytes([2, 4, 6]);
            const croppedPoster = makeJpegBytes([8, 8, 8]);
            const baseInput = {
                accountId: "1001",
                targetFolderId: "200",
                videoNames: ["SSIS-001.mp4"],
                verified: true,
                movieRef: { carNum: "SSIS-001" },
                meta: {
                    title: "Title",
                    coverUrl: "https://img.example.com/cover.jpg",
                    stills: ["https://img.example.com/s1.jpg"],
                },
                settings: { enableThumb: true, enableExtrafanart: true, extrafanartCount: 3 },
            };
            const makeService = ({ createFolder, searchFolders, listDirectoryExtra }) => {
                const folderFiles = new Map([["200", []], ["201", []]]);
                let seq = 1;
                const offline = {
                    getAccountIdentity: vi.fn(async () => ({ accountId: "1001" })),
                    ...(searchFolders ? { searchFolders } : {}),
                    listDirectory: vi.fn(async (_id, folderId, ctx) => {
                        if (listDirectoryExtra) {
                            const override = listDirectoryExtra(folderId, ctx);
                            if (override) return override;
                        }
                        return { items: folderFiles.get(folderId) ?? [], hasMore: false };
                    }),
                    createFolder,
                    uploadAsset: vi.fn(async (_id, file) => {
                        const fileId = `u-${seq++}`;
                        const list = folderFiles.get(file.folderId) ?? [];
                        list.push({
                            fileId,
                            name: file.filename,
                            size: file.bytes.byteLength,
                            sha1: await computeSha1(file.bytes),
                            isFolder: false,
                        });
                        folderFiles.set(file.folderId, list);
                        return { success: true, fileId };
                    }),
                    deleteFiles: vi.fn(),
                };
                const http = {
                    request: vi.fn(async () => ({ data: jpeg, responseHeaders: "content-type: image/jpeg" })),
                };
                const cropStub = vi.fn(async () => ({ bytes: croppedPoster, mimeType: "image/jpeg", cropped: true }));
                const service = new OneOneFiveScrapeService({ http, offline, movie: {}, cropPortraitPoster: cropStub, assetUploadIntervalMs: 0 });
                return { service, offline, folderFiles };
            };

            // 1. TASK_EXISTS conflict -> single searchFolders lookup filters by parentFolderId & name and reuses unique match
            const searchUnique = vi.fn(async () => ({
                items: [
                    { folderId: "999", parentFolderId: "888", name: "extrafanart" },
                    { folderId: "201", parentFolderId: "200", name: "extrafanart" },
                ],
                hasMore: false,
            }));
            const caseSearch = makeService({
                createFolder: vi.fn(async () => {
                    throw new JhsError("TASK_EXISTS", "该目录名称已存在。");
                }),
                searchFolders: searchUnique,
            });
            const resSearch = await caseSearch.service.scrapeTarget(baseInput);
            expect(searchUnique).toHaveBeenCalledTimes(1);
            expect(searchUnique).toHaveBeenCalledWith("one115", "extrafanart", expect.objectContaining({ cid: "200", offset: 0, limit: 100 }));
            expect(resSearch.status).toBe("done");
            expect(caseSearch.folderFiles.get("201").map((i) => i.name)).toEqual(["fanart1.jpg"]);

            // 2. Message-only conflict without searchFolders -> falls back to single listDirectory lookup checking isFolder === true
            let conflictThrown = false;
            let list200AfterConflict = 0;
            const caseListFallback = makeService({
                createFolder: vi.fn(async () => {
                    conflictThrown = true;
                    throw new Error("该目录名称已存在。");
                }),
                listDirectoryExtra: (folderId) => {
                    if (folderId === "200" && conflictThrown) {
                        list200AfterConflict += 1;
                        return {
                            items: [
                                { fileId: "700", folderId: "700", name: "extrafanart", isFolder: false },
                                { fileId: "", folderId: "201", name: "extrafanart", isFolder: true },
                            ],
                            hasMore: false,
                        };
                    }
                    return null;
                },
            });
            const resList = await caseListFallback.service.scrapeTarget(baseInput);
            expect(list200AfterConflict).toBe(1);
            expect(resList.status).toBe("done");
            expect(caseListFallback.folderFiles.get("201").map((i) => i.name)).toEqual(["fanart1.jpg"]);

            // 3. Multiple matching folders -> refuses reuse and keeps conflict warning
            const searchAmbiguous = vi.fn(async () => ({
                items: [
                    { folderId: "201", parentFolderId: "200", name: "extrafanart" },
                    { folderId: "202", parentFolderId: "200", name: "extrafanart" },
                ],
                hasMore: false,
            }));
            const caseAmbiguous = makeService({
                createFolder: vi.fn(async () => {
                    throw new JhsError("TASK_EXISTS", "该目录名称已存在。");
                }),
                searchFolders: searchAmbiguous,
            });
            const resAmbiguous = await caseAmbiguous.service.scrapeTarget(baseInput);
            expect(searchAmbiguous).toHaveBeenCalledTimes(1);
            expect(resAmbiguous.status).toBe("partial");
            expect(resAmbiguous.warnings.some((w) => w.includes("准备 extrafanart 目录失败") && w.includes("已存在"))).toBe(true);
            expect(caseAmbiguous.folderFiles.get("201")).toEqual([]);

            // 4. Non-conflict error -> zero lookup
            const searchNever = vi.fn();
            const caseNonConflict = makeService({
                createFolder: vi.fn(async () => {
                    throw new Error("boom");
                }),
                searchFolders: searchNever,
            });
            const resNonConflict = await caseNonConflict.service.scrapeTarget(baseInput);
            expect(searchNever).not.toHaveBeenCalled();
            expect(resNonConflict.status).toBe("partial");
            expect(resNonConflict.warnings.some((w) => w.includes("准备 extrafanart 目录失败") && w.includes("boom"))).toBe(true);

            // 5. Propagatable AUTH_REQUIRED even with conflict wording -> zero lookup and rethrows
            const searchAuthNever = vi.fn();
            const caseAuth = makeService({
                createFolder: vi.fn(async () => {
                    throw new JhsError("AUTH_REQUIRED", "该目录名称已存在。");
                }),
                searchFolders: searchAuthNever,
            });
            await expect(caseAuth.service.scrapeTarget(baseInput)).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
            expect(searchAuthNever).not.toHaveBeenCalled();

            // 6. Other propagatable errors (CIRCUIT_OPEN, SUBMISSION_ACCOUNT_CHANGED, RATE_LIMITED, ABORTED) with conflict wording -> zero lookup and rethrows
            for (const code of ["CIRCUIT_OPEN", "SUBMISSION_ACCOUNT_CHANGED", "RATE_LIMITED", "ABORTED"]) {
                const searchPropNever = vi.fn();
                const caseProp = makeService({
                    createFolder: vi.fn(async () => {
                        if (code === "SUBMISSION_ACCOUNT_CHANGED") {
                            throw Object.assign(new TypeError("该目录名称已存在。"), { code });
                        }
                        throw new JhsError(code, "该目录名称已存在。");
                    }),
                    searchFolders: searchPropNever,
                });
                await expect(caseProp.service.scrapeTarget(baseInput)).rejects.toMatchObject({ code });
                expect(searchPropNever).not.toHaveBeenCalled();
            }

            // 7. Lookup throwing CIRCUIT_OPEN or RATE_LIMITED propagates without swallowing into warnings
            for (const code of ["CIRCUIT_OPEN", "RATE_LIMITED"]) {
                const searchPropOnLookup = vi.fn(async () => {
                    throw new JhsError(code, `lookup ${code}`);
                });
                const caseLookupProp = makeService({
                    createFolder: vi.fn(async () => {
                        throw new JhsError("TASK_EXISTS", "该目录名称已存在。");
                    }),
                    searchFolders: searchPropOnLookup,
                });
                await expect(caseLookupProp.service.scrapeTarget(baseInput)).rejects.toMatchObject({ code });
                expect(searchPropOnLookup).toHaveBeenCalledTimes(1);
            }

            // 8. Lookup throwing NETWORK_ERROR records warning honestly without faking reuse or looping
            const searchNetErr = vi.fn(async () => {
                throw new JhsError("NETWORK_ERROR", "lookup network failure");
            });
            const caseLookupNet = makeService({
                createFolder: vi.fn(async () => {
                    throw new JhsError("TASK_EXISTS", "该目录名称已存在。");
                }),
                searchFolders: searchNetErr,
            });
            const resLookupNet = await caseLookupNet.service.scrapeTarget(baseInput);
            expect(searchNetErr).toHaveBeenCalledTimes(1);
            expect(resLookupNet.status).toBe("partial");
            expect(resLookupNet.warnings.some((w) => w.includes("准备 extrafanart 目录失败") && w.includes("lookup network failure"))).toBe(true);
            expect(caseLookupNet.folderFiles.get("201")).toEqual([]);

            // 9. searchFolders throwing unsupported TypeError falls back to single listDirectory lookup
            let unsupportedConflictThrown = false;
            let list200AfterUnsupported = 0;
            const searchUnsupported = vi.fn(async () => {
                throw new TypeError("Integration one115 does not support folder search");
            });
            const caseUnsupported = makeService({
                createFolder: vi.fn(async () => {
                    unsupportedConflictThrown = true;
                    throw new JhsError("TASK_EXISTS", "该目录名称已存在。");
                }),
                searchFolders: searchUnsupported,
                listDirectoryExtra: (folderId) => {
                    if (folderId === "200" && unsupportedConflictThrown) {
                        list200AfterUnsupported += 1;
                        return {
                            items: [{ fileId: "", folderId: "201", name: "extrafanart", isFolder: true }],
                            hasMore: false,
                        };
                    }
                    return null;
                },
            });
            const resUnsupported = await caseUnsupported.service.scrapeTarget(baseInput);
            expect(searchUnsupported).toHaveBeenCalledTimes(1);
            expect(list200AfterUnsupported).toBe(1);
            expect(resUnsupported.status).toBe("done");
            expect(caseUnsupported.folderFiles.get("201").map((i) => i.name)).toEqual(["fanart1.jpg"]);

            // 10. All-zero and leading-zero folderIds are strictly rejected
            for (const badId of ["00", "000", "0201"]) {
                const searchBadId = vi.fn(async () => ({
                    items: [{ folderId: badId, parentFolderId: "200", name: "extrafanart" }],
                    hasMore: false,
                }));
                const caseBadId = makeService({
                    createFolder: vi.fn(async () => {
                        throw new JhsError("TASK_EXISTS", "该目录名称已存在。");
                    }),
                    searchFolders: searchBadId,
                });
                const resBadId = await caseBadId.service.scrapeTarget(baseInput);
                expect(searchBadId).toHaveBeenCalledTimes(1);
                expect(resBadId.status).toBe("partial");
                expect(resBadId.warnings.some((w) => w.includes("准备 extrafanart 目录失败") && w.includes("已存在"))).toBe(true);
                expect(caseBadId.folderFiles.get(badId)).toBeUndefined();
                expect(caseBadId.offline.uploadAsset.mock.calls.some(([, file]) => file.folderId === badId)).toBe(false);
            }

            // 11. hasMore: true with miss on first page fails honestly after 1 lookup without looping
            const searchHasMoreMiss = vi.fn(async () => ({
                items: [{ folderId: "305", parentFolderId: "200", name: "other-dir" }],
                hasMore: true,
                nextOffset: 100,
            }));
            const caseHasMore = makeService({
                createFolder: vi.fn(async () => {
                    throw new JhsError("TASK_EXISTS", "该目录名称已存在。");
                }),
                searchFolders: searchHasMoreMiss,
            });
            const resHasMore = await caseHasMore.service.scrapeTarget(baseInput);
            expect(searchHasMoreMiss).toHaveBeenCalledTimes(1);
            expect(resHasMore.status).toBe("partial");
            expect(resHasMore.warnings.some((w) => w.includes("准备 extrafanart 目录失败") && w.includes("已存在"))).toBe(true);
            expect(caseHasMore.offline.uploadAsset.mock.calls.some(([, file]) => file.folderId === "305")).toBe(false);
        });
    });
});
