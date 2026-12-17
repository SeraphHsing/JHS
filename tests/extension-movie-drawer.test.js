import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { ExtensionMovieDrawer } from "../src/app/extension/movie-drawer.js";
import { readDetailSnapshot } from "../src/app/extension/content.js";
import { JavDbHostAdapter } from "../src/platform/hosts/javdb-host-adapter.js";
import { MagnetService } from "../src/services/magnet-service.js";
import { canonicalSubmissionResource } from "../src/core/magnet-model.js";

vi.mock("../src/app/extension/vendors.js", () => ({}));

const HASH_40 = "3C7D5212B1213003FC527F1B8F4FA5042BCB013E";
const HASH_32 = "5514340836cc7b1d2b9be59cd898969f";
const SRT_TEXT = "1\n00:00:01,000 --> 00:00:02,000\n测试字幕内容\n";
const SRT_BYTES = new TextEncoder().encode(SRT_TEXT).buffer;

/** Build a minimal JSDOM + ExtensionMovieDrawer harness with mocked services. */
function setupDrawer({ searchRecords, fetchAssetImpl } = {}) {
    const dom = new JSDOM('<!doctype html><html><body><div id="drawer-root"></div></body></html>', {
        url: "https://javdb.com/",
    });
    const prevDocument = globalThis.document;
    const prevWindow = globalThis.window;
    const prevHTMLElement = globalThis.HTMLElement;
    const prevBlob = globalThis.Blob;
    const prevDOMException = globalThis.DOMException;
    const prevCreateObjectURL = URL.createObjectURL;
    const prevRevokeObjectURL = URL.revokeObjectURL;

    globalThis.document = dom.window.document;
    globalThis.window = dom.window;
    globalThis.HTMLElement = dom.window.HTMLElement;
    globalThis.Blob = dom.window.Blob;
    if (!globalThis.DOMException) globalThis.DOMException = dom.window.DOMException;

    let blobSeq = 0;
    /** @type {Array<{url: string, blob: Blob}>} */
    const createdBlobs = [];
    const revokedUrls = [];
    URL.createObjectURL = vi.fn((blob) => {
        const url = `blob:https://javdb.com/mock-${++blobSeq}`;
        createdBlobs.push({ url, blob });
        return url;
    });
    URL.revokeObjectURL = vi.fn((url) => {
        revokedUrls.push(url);
    });

    /** @type {Array<{href: string, download: string, connectedDuringClick: boolean}>} */
    const clickedDownloads = [];
    const origClick = dom.window.HTMLAnchorElement.prototype.click;
    dom.window.HTMLAnchorElement.prototype.click = function mockClick() {
        clickedDownloads.push({
            href: this.getAttribute("href") || "",
            download: this.getAttribute("download") || "",
            connectedDuringClick: this.isConnected,
        });
    };

    const statusMessages = [];
    const fetchAsset = vi.fn(fetchAssetImpl || (async () => ({
        bytes: SRT_BYTES.slice(0),
        text: SRT_TEXT,
        encoding: "utf-8",
        extension: "srt",
        size: SRT_BYTES.byteLength,
    })));
    const searchAll = vi.fn(async () => [{
        providerId: "xunlei",
        status: "success",
        records: searchRecords || [],
    }]);

    const context = {
        services: {
            settings: { snapshot: () => ({}) },
            movie: {
                externalSiteOrigin: () => "https://javdb.com",
                resolve: async () => null,
            },
            screenshot: { resolve: async () => [] },
            subtitle: { searchAll, fetchAsset },
            clipboard: { copyText: vi.fn() },
        },
    };
    const client = {
        call: vi.fn(async (method) => {
            if (method === "state.getState") return null;
            if (method === "state.getPersonalRatings") return {};
            return null;
        }),
    };
    const container = dom.window.document.getElementById("drawer-root");
    const drawer = new ExtensionMovieDrawer({
        container,
        client,
        context,
        onStatus: (msg) => statusMessages.push(msg),
    });

    const cleanup = () => {
        drawer.close();
        dom.window.HTMLAnchorElement.prototype.click = origClick;
        dom.window.close();
        globalThis.document = prevDocument;
        globalThis.window = prevWindow;
        globalThis.HTMLElement = prevHTMLElement;
        globalThis.Blob = prevBlob;
        globalThis.DOMException = prevDOMException;
        URL.createObjectURL = prevCreateObjectURL;
        URL.revokeObjectURL = prevRevokeObjectURL;
    };

    return {
        dom,
        container,
        drawer,
        searchAll,
        fetchAsset,
        statusMessages,
        createdBlobs,
        revokedUrls,
        clickedDownloads,
        cleanup,
    };
}

async function openSubtitlesTab(harness, carNum = "SSIS-698") {
    await harness.drawer.open({ carNum, title: "Demo Title" });
    const tabs = [...harness.container.querySelectorAll(".jhs-segmented__item")];
    const extraTab = tabs.find((btn) => btn.dataset.tab === "extra");
    expect(extraTab).toBeTruthy();
    extraTab.click();

    const loadSubBtn = [...harness.container.querySelectorAll("button")].find((btn) => btn.textContent === "检索字幕");
    expect(loadSubBtn).toBeTruthy();
    loadSubBtn.click();
    await vi.waitFor(() => {
        expect(harness.container.querySelectorAll(".jhs-ext-sub-row").length).toBeGreaterThan(0);
    });
}

describe("ExtensionMovieDrawer subtitles", () => {
    /** @type {ReturnType<typeof setupDrawer> | null} */
    let activeHarness = null;

    beforeEach(() => {
        vi.useRealTimers();
    });

    afterEach(() => {
        activeHarness?.cleanup();
        activeHarness = null;
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("masks bare hash subtitle titles sequentially and exposes zero direct CDN links", async () => {
        const records = [
            {
                providerId: "xunlei",
                title: `${HASH_40}.srt`,
                extension: "srt",
                language: "zh",
                url: `https://subtitle.v.geilijiasu.com/${HASH_40}.srt`,
            },
            {
                providerId: "subtitlecat",
                title: "SSIS-698 中文字幕.ass",
                extension: "ass",
                language: "zh",
                url: "https://subtitle.example/readable.ass",
            },
            {
                providerId: "xunlei",
                name: `[简体]${HASH_32}.vtt`,
                extension: "vtt",
                language: "ja",
                url: `https://subtitle.v.geilijiasu.com/${HASH_32}.vtt`,
            },
            {
                providerId: "xunlei",
                title: "   ",
                extension: "srt",
                language: "en",
                url: "https://subtitle.example/untitled.srt",
            },
        ];
        activeHarness = setupDrawer({ searchRecords: records });
        await openSubtitlesTab(activeHarness, "SSIS-698");

        const rows = [...activeHarness.container.querySelectorAll(".jhs-ext-sub-row")];
        expect(rows).toHaveLength(4);

        const titles = rows.map((row) => row.querySelector("span")?.textContent);
        expect(titles).toEqual([
            "SSIS-698 字幕 #1",
            "SSIS-698 中文字幕.ass",
            "SSIS-698 字幕 #2",
            "SSIS-698 字幕 #3",
        ]);

        // Preserve metadata badges
        const badges = rows.map((row) => row.querySelector(".jhs-badge")?.textContent);
        expect(badges).toEqual(["SRT", "ASS", "VTT", "SRT"]);

        // Ensure zero direct <a href> links or leaked bare hashes anywhere in the subtitle results DOM
        const resultsEl = activeHarness.container.querySelector(".jhs-ext-extra-results");
        expect(resultsEl.querySelectorAll("a")).toHaveLength(0);
        expect(resultsEl.innerHTML).not.toMatch(/[0-9a-f]{32,64}/i);
        expect(resultsEl.innerHTML).not.toContain("geilijiasu.com");
        for (const row of rows) {
            const btn = row.querySelector("button");
            expect(btn).toBeTruthy();
            expect(btn.type).toBe("button");
            expect(btn.textContent).toBe("下载");
            for (const node of [row, ...row.querySelectorAll("*")]) {
                expect(node.getAttribute("href")).toBeNull();
                expect(node.getAttribute("title")).toBeNull();
            }
        }
    });

    it("downloads via fetchAsset + Blob with safe filename, prevents re-entry, and revokes ObjectURL on timeout or close", async () => {
        vi.useFakeTimers();
        let resolveAsset;
        const firstPending = new Promise((resolve) => { resolveAsset = resolve; });
        const subRecord = {
            providerId: "xunlei",
            title: `${HASH_40}.srt`,
            extension: "srt",
            language: "zh",
            url: `https://subtitle.v.geilijiasu.com/${HASH_40}.srt`,
        };
        activeHarness = setupDrawer({
            searchRecords: [subRecord],
            fetchAssetImpl: () => firstPending,
        });
        await openSubtitlesTab(activeHarness, "SSIS-698");

        const downloadBtn = activeHarness.container.querySelector(".jhs-ext-sub-row button");
        downloadBtn.click();
        // Busy state + re-entry guard
        expect(downloadBtn.disabled).toBe(true);
        expect(downloadBtn.textContent).toBe("下载中…");
        downloadBtn.click();
        expect(activeHarness.fetchAsset).toHaveBeenCalledTimes(1);
        expect(activeHarness.fetchAsset).toHaveBeenCalledWith(
            "xunlei",
            subRecord,
            expect.objectContaining({ scope: activeHarness.drawer.openScope }),
        );

        resolveAsset({
            bytes: SRT_BYTES.slice(0),
            text: SRT_TEXT,
            encoding: "utf-8",
            extension: "srt",
            size: SRT_BYTES.byteLength,
        });
        await vi.waitFor(() => {
            expect(activeHarness.clickedDownloads).toHaveLength(1);
        });

        expect(activeHarness.clickedDownloads[0]).toMatchObject({
            download: "SSIS-698.zh.srt",
            connectedDuringClick: true,
        });
        expect(activeHarness.clickedDownloads[0].href).toMatch(/^blob:/);
        expect(activeHarness.container.querySelector(".jhs-ext-sub-row a")).toBeNull();
        expect(downloadBtn.disabled).toBe(false);
        expect(downloadBtn.textContent).toBe("下载");
        expect(activeHarness.revokedUrls).toHaveLength(0);

        // Advance timer by 10_000 ms to verify delayed ObjectURL revocation
        vi.advanceTimersByTime(10_000);
        expect(activeHarness.revokedUrls).toEqual([activeHarness.createdBlobs[0].url]);

        // Verify scope disposal also revokes immediately without double-revoking later
        activeHarness.fetchAsset.mockResolvedValueOnce({
            bytes: SRT_BYTES.slice(0),
            text: SRT_TEXT,
            encoding: "utf-8",
            extension: "srt",
            size: SRT_BYTES.byteLength,
        });
        downloadBtn.click();
        await vi.waitFor(() => {
            expect(activeHarness.clickedDownloads).toHaveLength(2);
        });
        expect(activeHarness.revokedUrls).toHaveLength(1);
        activeHarness.drawer.close();
        expect(activeHarness.revokedUrls).toEqual([
            activeHarness.createdBlobs[0].url,
            activeHarness.createdBlobs[1].url,
        ]);
        vi.advanceTimersByTime(10_000);
        expect(activeHarness.revokedUrls).toHaveLength(2);
    });

    it("parses raw { data, responseHeaders } asset payloads via parseSubtitleAsset and rejects HTML error pages", async () => {
        const subRecord = {
            title: `${HASH_40}.srt`,
            extension: "srt",
            url: `https://subtitle.v.geilijiasu.com/${HASH_40}.srt`,
        };
        activeHarness = setupDrawer({
            searchRecords: [subRecord],
            fetchAssetImpl: async () => ({
                data: SRT_BYTES.slice(0),
                responseHeaders: "Content-Type: text/plain; charset=utf-8",
            }),
        });
        await openSubtitlesTab(activeHarness, "SSIS-698");

        const downloadBtn = activeHarness.container.querySelector(".jhs-ext-sub-row button");
        downloadBtn.click();
        await vi.waitFor(() => {
            expect(activeHarness.clickedDownloads).toHaveLength(1);
        });
        expect(activeHarness.clickedDownloads[0].download).toBe("SSIS-698.sub.srt");

        // HTML payload must fail validation and trigger Chinese error notice without leaking URL
        activeHarness.fetchAsset.mockResolvedValueOnce({
            data: new TextEncoder().encode("<html><body>403 Forbidden</body></html>").buffer,
            responseHeaders: "Content-Type: text/html",
        });
        downloadBtn.click();
        await vi.waitFor(() => {
            expect(activeHarness.statusMessages.length).toBeGreaterThanOrEqual(1);
        });
        expect(activeHarness.clickedDownloads).toHaveLength(1);
        expect(activeHarness.statusMessages.at(-1)).toMatch(/下载|错误页面|字幕/);
        expect(activeHarness.statusMessages.at(-1)).not.toContain(HASH_40);
        expect(activeHarness.statusMessages.at(-1)).not.toContain("geilijiasu.com");
    });

    it("scrubs URLs/hashes from download error messages and exits safely when scope is disposed mid-flight", async () => {
        const subRecord = {
            providerId: "xunlei",
            title: `${HASH_40}.srt`,
            extension: "srt",
            language: "zh",
            url: `https://subtitle.v.geilijiasu.com/${HASH_40}.srt`,
        };
        let rejectFirst;
        let resolveSecond;
        activeHarness = setupDrawer({
            searchRecords: [subRecord],
            fetchAssetImpl: vi
                .fn()
                .mockImplementationOnce(() => new Promise((_, reject) => { rejectFirst = reject; }))
                .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; })),
        });
        await openSubtitlesTab(activeHarness, "SSIS-698");

        const downloadBtn = activeHarness.container.querySelector(".jhs-ext-sub-row button");
        downloadBtn.click();
        rejectFirst(new Error(`Network error fetching https://subtitle.v.geilijiasu.com/${HASH_40}.srt`));
        await vi.waitFor(() => {
            expect(downloadBtn.disabled).toBe(false);
        });
        const errorMsg = activeHarness.statusMessages.at(-1);
        expect(errorMsg).toBeTruthy();
        expect(errorMsg).not.toContain("geilijiasu.com");
        expect(errorMsg).not.toContain(HASH_40);
        expect(errorMsg).toMatch(/字幕|下载失败/);

        // Now trigger second download and dispose drawer mid-flight
        downloadBtn.click();
        expect(downloadBtn.disabled).toBe(true);
        activeHarness.drawer.close();
        resolveSecond({
            bytes: SRT_BYTES.slice(0),
            text: SRT_TEXT,
            encoding: "utf-8",
            extension: "srt",
            size: SRT_BYTES.byteLength,
        });
        await Promise.resolve();
        await Promise.resolve();
        expect(activeHarness.clickedDownloads).toHaveLength(0);
        expect(activeHarness.createdBlobs).toHaveLength(0);
        expect(downloadBtn.disabled).toBe(true);
    });

    it("resets hash sequence on refresh and tab switches without leaking hashes in any attribute", async () => {
        const records = [
            {
                providerId: "xunlei",
                title: `${HASH_40}.srt`,
                extension: "srt",
                language: "zh",
                url: `https://subtitle.v.geilijiasu.com/${HASH_40}.srt`,
            },
            {
                providerId: "subtitlecat",
                title: "正常字幕.ass",
                extension: "ass",
                language: "zh",
                url: "https://subtitle.example/normal.ass",
            },
            {
                providerId: "xunlei",
                title: `${HASH_32}.srt`,
                extension: "srt",
                url: "",
            },
        ];
        activeHarness = setupDrawer({ searchRecords: records });
        await openSubtitlesTab(activeHarness, "SSIS-698");

        const readTitles = () => [...activeHarness.container.querySelectorAll(".jhs-ext-sub-row")]
            .map((row) => row.querySelector("span")?.textContent);

        expect(readTitles()).toEqual([
            "SSIS-698 字幕 #1",
            "正常字幕.ass",
            "SSIS-698 字幕 #2",
        ]);
        const rows = [...activeHarness.container.querySelectorAll(".jhs-ext-sub-row")];
        expect(rows[2].querySelector("button")).toBeNull();

        // Switch away to magnets tab and back to extra tab: numbering remains stable
        const tabs = [...activeHarness.container.querySelectorAll(".jhs-segmented__item")];
        tabs.find((btn) => btn.dataset.tab === "magnets").click();
        tabs.find((btn) => btn.dataset.tab === "extra").click();
        expect(readTitles()).toEqual([
            "SSIS-698 字幕 #1",
            "正常字幕.ass",
            "SSIS-698 字幕 #2",
        ]);

        // Trigger refresh button: hashSeq resets cleanly back to #1
        const refreshBtn = [...activeHarness.container.querySelectorAll("button")].find((btn) => btn.textContent === "刷新字幕");
        expect(refreshBtn).toBeTruthy();
        refreshBtn.click();
        await vi.waitFor(() => {
            expect(activeHarness.searchAll).toHaveBeenCalledTimes(2);
        });
        expect(readTitles()).toEqual([
            "SSIS-698 字幕 #1",
            "正常字幕.ass",
            "SSIS-698 字幕 #2",
        ]);

        const resultsEl = activeHarness.container.querySelector(".jhs-ext-extra-results");
        for (const node of [resultsEl, ...resultsEl.querySelectorAll("*")]) {
            for (const attr of node.attributes) {
                expect(attr.value).not.toMatch(/[0-9a-f]{32,64}/i);
                expect(attr.value).not.toContain("geilijiasu.com");
            }
        }
    });

    it("falls back safely when asset.extension is missing and ignores AbortError silently", async () => {
        const records = [
            {
                providerId: "xunlei",
                title: `${HASH_40}.ass`,
                extension: "ass",
                url: `https://subtitle.v.geilijiasu.com/${HASH_40}.ass`,
            },
            {
                providerId: "xunlei",
                title: `${HASH_32}`,
                url: `https://subtitle.v.geilijiasu.com/${HASH_32}.srt`,
            },
        ];
        activeHarness = setupDrawer({
            searchRecords: records,
            fetchAssetImpl: vi
                .fn()
                .mockResolvedValueOnce({ bytes: SRT_BYTES.slice(0), text: SRT_TEXT })
                .mockResolvedValueOnce({ bytes: SRT_BYTES.slice(0), text: SRT_TEXT })
                .mockRejectedValueOnce(new DOMException("Aborted", "AbortError")),
        });
        await openSubtitlesTab(activeHarness, "SSIS-698");

        const buttons = [...activeHarness.container.querySelectorAll(".jhs-ext-sub-row button")];
        expect(buttons).toHaveLength(2);

        // 1) asset.extension missing -> fallback to sub.extension ("ass") and language fallback ("sub")
        buttons[0].click();
        await vi.waitFor(() => {
            expect(activeHarness.clickedDownloads).toHaveLength(1);
        });
        expect(activeHarness.clickedDownloads[0].download).toBe("SSIS-698.sub.ass");

        // 2) both asset.extension and sub.extension missing -> fallback to "srt"
        buttons[1].click();
        await vi.waitFor(() => {
            expect(activeHarness.clickedDownloads).toHaveLength(2);
        });
        expect(activeHarness.clickedDownloads[1].download).toBe("SSIS-698.sub.srt");

        // 3) AbortError -> silent ignore, no error status emitted, button restored
        const statusCountBeforeAbort = activeHarness.statusMessages.length;
        buttons[0].click();
        await vi.waitFor(() => {
            expect(buttons[0].disabled).toBe(false);
        });
        expect(activeHarness.statusMessages).toHaveLength(statusCountBeforeAbort);
    });
});

describe("extension content readDetailSnapshot", () => {
    it("extracts both magnet and ed2k rows with fileCount, size, date, and subtitle/hd tags", async () => {
        const dom = new JSDOM(`<!doctype html><html><body>
            <div class="video-detail">
                <div class="columns">
                    <div class="column-video-cover"><img class="video-cover" src="https://img.example/cover.jpg"></div>
                    <div data-controller="magnet-sort">
                        <div id="magnets-content">
                            <div class="item">
                                <div class="magnet-name">
                                    <a href="magnet:?xt=urn:btih:${HASH_40}">
                                        <span class="name">SSIS-698 4K 中字</span>
                                        <span class="tag is-warning">字幕</span>
                                        <span class="tag is-info">高清</span>
                                    </a>
                                    <div class="meta">6.20 GB, 4 个文件</div>
                                </div>
                                <div class="date">2026-12-11</div>
                                <div class="buttons">
                                    <button class="copy-to-clipboard" data-clipboard-text="magnet:?xt=urn:btih:${HASH_40}">复制</button>
                                </div>
                            </div>
                            <div class="item">
                                <div class="magnet-name">
                                    <a href="ed2k://|file|SSIS-698.mp4|2147483648|${HASH_32}|/">
                                        <span class="name">SSIS-698.mp4</span>
                                    </a>
                                    <div class="meta">1 个文件</div>
                                </div>
                                <div class="date">2026-12-10</div>
                                <div class="buttons">
                                    <button class="copy-to-clipboard" data-clipboard-text="ed2k://|file|SSIS-698.mp4|2147483648|${HASH_32}|/">复制</button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </body></html>`, { url: "https://javdb.com/v/demo1" });

        const prevDoc = globalThis.document;
        const prevWin = globalThis.window;
        const prevLoc = globalThis.location;
        globalThis.document = dom.window.document;
        globalThis.window = dom.window;
        globalThis.location = dom.window.location;
        try {
            const baseHost = new JavDbHostAdapter(dom.window.document, dom.window.location);
            const host = {
                document: dom.window.document,
                readMovieInfo: () => ({ carNum: "SSIS-698", title: "SSIS-698 Demo", publishTime: "2026-12-10" }),
                getDetailResourceBoundary: () => baseHost.getDetailResourceBoundary(),
            };
            const snap = readDetailSnapshot(host, "javdb");
            expect(snap).not.toBeNull();
            expect(snap.magnets).toHaveLength(2);
            expect(snap.magnets[0]).toMatchObject({
                protocol: "magnet",
                resource: `magnet:?xt=urn:btih:${HASH_40}`,
                title: "SSIS-698 4K 中字",
                sizeText: "6.20 GB",
                fileCount: 4,
                date: "2026-12-11",
                hasSubtitleTag: true,
                hasHdTag: true,
            });
            expect(snap.magnets[1]).toMatchObject({
                protocol: "ed2k",
                resource: `ed2k://|file|SSIS-698.mp4|2147483648|${HASH_32}|/`,
                title: "SSIS-698.mp4",
                sizeBytes: 2147483648,
                fileCount: 1,
                date: "2026-12-10",
                hasSubtitleTag: false,
                hasHdTag: false,
            });
        } finally {
            dom.window.close();
            globalThis.document = prevDoc;
            globalThis.window = prevWin;
            globalThis.location = prevLoc;
        }
    });

    it("extracts JavBus #magnet-table magnet and ed2k rows with tags, size, fileCount, and date", () => {
        const dom = new JSDOM(`<!doctype html><html><body>
            <div class="container">
                <div class="movie">
                    <div class="screencap"><img src="https://img.example/bus-cover.jpg"></div>
                </div>
                <table id="magnet-table">
                    <tr>
                        <td>
                            <a href="magnet:?xt=urn:btih:${HASH_40}">SSIS-698 4K 字幕</a>
                            <a class="btn btn-mini">字幕</a>
                            <a class="btn btn-mini">高清</a>
                        </td>
                        <td>5.50 GB, 3 个文件</td>
                        <td>2026-12-12</td>
                    </tr>
                    <tr>
                        <td>
                            <a href="ed2k://|file|SSIS-698-bus.mp4|1073741824|${HASH_32}|/">SSIS-698-bus.mp4</a>
                        </td>
                        <td>1.00 GiB, 1 个文件</td>
                        <td>2026-12-09</td>
                    </tr>
                </table>
            </div>
        </body></html>`, { url: "https://www.javbus.com/SSIS-698" });

        const prevDoc = globalThis.document;
        const prevWin = globalThis.window;
        const prevLoc = globalThis.location;
        globalThis.document = dom.window.document;
        globalThis.window = dom.window;
        globalThis.location = dom.window.location;
        try {
            const host = {
                document: dom.window.document,
                readMovieInfo: () => ({ carNum: "SSIS-698", title: "JavBus Demo", publishTime: "2026-12-09" }),
                getDetailResourceBoundary: () => ({
                    site: "javbus",
                    resourceRoot: dom.window.document.querySelector("#magnet-table"),
                    rows: () => [...dom.window.document.querySelectorAll("#magnet-table tr")],
                    getResource: (row) => row.querySelector("td a")?.getAttribute("href") || "",
                    getTitleTarget: (row) => row.querySelector("td:first-child a:first-child"),
                    hasSubtitleTag: (row) => [...row.querySelectorAll("td:first-child a")].slice(1).some((a) => a.textContent?.includes("字幕")),
                }),
            };
            const snap = readDetailSnapshot(host, "javbus");
            expect(snap).not.toBeNull();
            expect(snap.magnets).toHaveLength(2);
            expect(snap.magnets[0]).toMatchObject({
                protocol: "magnet",
                resource: `magnet:?xt=urn:btih:${HASH_40}`,
                title: "SSIS-698 4K 字幕",
                sizeText: "5.50 GB",
                fileCount: 3,
                date: "2026-12-12",
                hasSubtitleTag: true,
                hasHdTag: true,
                sourceKey: "native-javbus",
            });
            expect(snap.magnets[1]).toMatchObject({
                protocol: "ed2k",
                resource: `ed2k://|file|SSIS-698-bus.mp4|1073741824|${HASH_32}|/`,
                title: "SSIS-698-bus.mp4",
                sizeText: "1.00 GiB",
                fileCount: 1,
                date: "2026-12-09",
                hasSubtitleTag: false,
                hasHdTag: false,
                sourceKey: "native-javbus",
            });
        } finally {
            dom.window.close();
            globalThis.document = prevDoc;
            globalThis.window = prevWin;
            globalThis.location = prevLoc;
        }
    });
});

describe("ExtensionMovieDrawer unified MagnetService integration", () => {
    /** @type {ReturnType<typeof setupDrawer> | null} */
    let activeHarness = null;

    afterEach(() => {
        activeHarness?.cleanup();
        activeHarness = null;
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    function setupUnifiedDrawer({ settingsData = {}, searchHandler, javdbSearchHandler, receiptsMap = new Map(), receiptReadImpl } = {}) {
        const harness = setupDrawer();
        const savedSettings = { ...settingsData };
        const settings = {
            snapshot: () => ({ ...savedSettings }),
            set: vi.fn(async (key, value) => {
                savedSettings[key] = value;
            }),
        };
        const sources = [
            { id: "javdb", name: "JavDB", enabled: true, priority: 15, baseUrl: "https://javdb.com" },
            { id: "u9a9", name: "U9A9", enabled: true, priority: 20, baseUrl: "https://u9a9.com" },
            { id: "u3c3", name: "U3C3", enabled: true, priority: 30, baseUrl: "https://u3c3.com" },
            { id: "btsow", name: "BTSOW", enabled: false, priority: 50, baseUrl: "https://so2.btsow.top" },
        ];
        const torrentAdapter = {
            getSources: () => sources.filter((s) => s.id !== "javdb"),
            targetUrl: (id, kw) => `https://${id}.example/search?q=${encodeURIComponent(kw)}`,
            search: vi.fn(async (id, kw, opts) => (searchHandler ? searchHandler(id, kw, opts) : [])),
            searchCustomSource: vi.fn(async (cfg, kw, opts) => (searchHandler ? searchHandler(`custom:${cfg.id}`, kw, opts) : [])),
        };
        const javdbAdapter = {
            searchMagnets: vi.fn(async (ref, opts) => (javdbSearchHandler ? javdbSearchHandler(ref, opts) : [])),
        };
        const integrations = {
            list: (cap) => (cap === "magnet.search" ? [{ id: "torrent-sources" }] : cap === "movie.magnets" ? [{ id: "javdb" }] : []),
            getAdapter: (id) => (id === "torrent-sources" ? torrentAdapter : id === "javdb" ? javdbAdapter : null),
        };
        const magnetService = new MagnetService(integrations, { settings });
        const submitWithIntegration = vi.fn(async () => ({ ok: true }));
        const clientCall = vi.fn(async (method, args) => {
            if (method === "state.getState") return null;
            if (method === "state.getPersonalRatings") return {};
            if (method === "receipts.read") {
                if (receiptReadImpl) return receiptReadImpl(args[0], args[1]);
                return receiptsMap.get(args[0]) ?? null;
            }
            if (method === "receipts.getRaw") return receiptsMap.get(args[0]) ? JSON.stringify(receiptsMap.get(args[0])) : null;
            if (method === "receipts.write") {
                receiptsMap.set(args[0], { state: args[1], ...args[2], at: Date.now() });
                return null;
            }
            return null;
        });

        const context = {
            services: {
                settings,
                styles: {
                    register: vi.fn((id, css) => {
                        const style = harness.dom.window.document.createElement("style");
                        style.id = id;
                        style.textContent = css;
                        harness.dom.window.document.head.append(style);
                        return () => style.remove();
                    }),
                },
                movie: {
                    externalSiteOrigin: () => "https://javdb.com",
                    resolve: async () => null,
                },
                screenshot: { resolve: async () => [] },
                subtitle: { searchAll: async () => [], fetchAsset: async () => null },
                clipboard: { copyText: vi.fn(async () => true) },
                magnet: magnetService,
                offline: { submitWithIntegration },
                pan123Credential: { getStoredToken: async () => "token-123" },
                diagnostics: { recordError: vi.fn() },
            },
        };
        const drawer = new ExtensionMovieDrawer({
            container: harness.container,
            client: { call: clientCall },
            context,
            mode: "inline",
            onStatus: (msg) => harness.statusMessages.push(msg),
        });
        harness.drawer.close();
        harness.drawer = drawer;
        return { harness, drawer, magnetService, torrentAdapter, javdbAdapter, settings, clientCall, submitWithIntegration, receiptsMap };
    }

    it("uses unified MagnetWorkspace (compact), dual-protocol dedupe beyond 64 chars, 100-pt score, 7 sorts, folded filters, local source filter, and retryFailed", async () => {
        const hashHex = "a".repeat(40);
        const hashBase32 = "VK".repeat(16);
        const longPrefix = "dn=very-long-release-title-exceeding-64-chars-to-verify-hash-dedupe";
        const ed2k = `ed2k://|file|SSIS-698.mp4|2147483648|${HASH_32}|/`;
        let u3c3Count = 0;

        const setup = setupUnifiedDrawer({
            settingsData: {
                magnetTagRules: [{ enabled: true, pattern: "精选组", name: "高质量组", weight: 5 }],
                magnetFilterRules: [{ enabled: true, pattern: "BAD_AD", action: "hide", target: "title" }],
                customMagnetSources: [{ id: "mycustom", name: "自建源", searchUrlTemplate: "https://custom.example/s?q={keyword}", enabled: true }],
            },
            javdbSearchHandler: async () => [
                {
                    title: "SSIS-698 4K 中字 精选组",
                    magnet: `magnet:?${longPrefix}&xt=urn:btih:${hashHex.toUpperCase()}`,
                    size: "6.40 GB",
                    seeders: 45,
                    date: "2026-12-12",
                    files: ["video.mp4", "sub.srt"],
                },
            ],
            searchHandler: async (id) => {
                if (id === "u9a9") {
                    return [
                        {
                            title: "SSIS-698 4K 中字 [promo.xyz]",
                            magnet: `magnet:?${longPrefix}&xt=urn:btih:${hashBase32}`,
                            size: "6.4 GB",
                            seeders: 50,
                            date: "2026-12-12",
                        },
                        {
                            title: "SSIS-698 1080P 无码 BAD_AD",
                            magnet: `magnet:?xt=urn:btih:${"b".repeat(40)}`,
                            size: "2.0 GB",
                            seeders: 5,
                            date: "2026-12-01",
                        },
                    ];
                }
                if (id === "u3c3") {
                    u3c3Count++;
                    if (u3c3Count === 1) {
                        const err = new Error("Cloudflare 拦截");
                        err.code = "CF_BLOCKED";
                        throw err;
                    }
                    return [
                        {
                            title: "SSIS-698 1080P 无码",
                            magnet: `magnet:?xt=urn:btih:${"c".repeat(40)}`,
                            size: "3.2 GB",
                            seeders: 20,
                            date: "2026-12-11",
                        },
                    ];
                }
                if (id === "custom:mycustom") {
                    return [
                        {
                            title: "SSIS-698 自建高码",
                            magnet: `magnet:?xt=urn:btih:${"d".repeat(40)}`,
                            size: "8.0 GB",
                            seeders: 10,
                            date: "2026-12-09",
                        },
                    ];
                }
                return [];
            },
        });
        activeHarness = setup.harness;

        await setup.drawer.open({
            carNum: "SSIS-698",
            title: "SSIS-698 Demo",
            magnets: [
                {
                    protocol: "ed2k",
                    resource: ed2k,
                    magnet: ed2k,
                    title: "SSIS-698 1080P 中字",
                    size: "2.00 GiB",
                    sizeBytes: 2147483648,
                    fileCount: 1,
                    date: "2026-12-08",
                    hasSubtitleTag: true,
                    hasHdTag: true,
                    sourceKey: "native-javdb",
                    sourceLabel: "JavDB 本站",
                },
            ],
        });

        await vi.waitFor(() => {
            expect(setup.harness.container.querySelectorAll(".magnet-result").length).toBe(3);
        });

        // Compact workspace + compact results + folded filter details + source picker collapsed
        const wsEl = setup.harness.container.querySelector(".jhs-magnet-ws");
        expect(wsEl?.classList.contains("jhs-magnet-ws--compact")).toBe(true);
        expect(setup.harness.container.querySelector(".jhs-magnet-view--compact")).not.toBeNull();
        const fold = setup.harness.container.querySelector("details.jhs-magnet-ws__filters-fold");
        expect(fold).not.toBeNull();
        expect(fold?.open).toBe(false);
        const pickerMenu = setup.harness.container.querySelector('[data-role="source-picker-menu"]');
        expect(pickerMenu?.hidden).toBe(true);
        setup.harness.container.querySelector('[data-role="source-picker-trigger"]').click();
        expect(pickerMenu?.hidden).toBe(false);

        // 5-segment sort capsule (covers all 7 sort modes) + persistence
        const sortBtns = [...setup.harness.container.querySelectorAll(".jhs-magnet-ws__sort-bar button[data-sort]")];
        expect(sortBtns.map((b) => b.getAttribute("data-sort"))).toEqual([
            "quality", "sources", "seeders", "date-desc", "size-desc",
        ]);
        const dateBtn = sortBtns.find((b) => b.getAttribute("data-sort-group") === "date");
        dateBtn.click();
        expect(setup.settings.set).toHaveBeenLastCalledWith("magnetSortMode", "date-desc");
        dateBtn.click();
        expect(dateBtn.getAttribute("data-sort")).toBe("date-asc");
        expect(setup.settings.set).toHaveBeenLastCalledWith("magnetSortMode", "date-asc");
        const sizeBtn = sortBtns.find((b) => b.getAttribute("data-sort-group") === "size");
        sizeBtn.click();
        expect(setup.settings.set).toHaveBeenLastCalledWith("magnetSortMode", "size-desc");
        sizeBtn.click();
        expect(sizeBtn.getAttribute("data-sort")).toBe("size-asc");
        expect(setup.settings.set).toHaveBeenLastCalledWith("magnetSortMode", "size-asc");
        sortBtns.find((b) => b.getAttribute("data-sort") === "sources").click();
        expect(setup.settings.set).toHaveBeenCalledWith("magnetSortMode", "sources");

        // All 6 filter chips + keyword input present
        const filterChips = [...setup.harness.container.querySelectorAll(".jhs-magnet-ws__filter-bar button[data-filter]")];
        expect(filterChips.map((b) => b.getAttribute("data-filter"))).toEqual([
            "subtitle", "4k", "1080p", "uncensored", "multisource", "has-files",
        ]);
        expect(setup.harness.container.querySelector('[data-role="keyword-filter"]')).not.toBeNull();

        // Dual protocol: magnet deduped (JavDB + U9A9 merged -> 多站 2 + custom tag 高质量组) & ed2k badge + disabled 123 button
        const rows = [...setup.harness.container.querySelectorAll(".magnet-result")];
        const multiRow = rows.find((r) => r.textContent.includes("多站 2"));
        expect(multiRow).toBeTruthy();
        expect(multiRow.textContent).toContain("高质量组");
        expect(multiRow.querySelector(".magnet-score")?.getAttribute("title")).toContain("做种");
        const ed2kRow = rows.find((r) => r.querySelector(".jhs-magnet-badges")?.textContent.includes("ED2K"));
        expect(ed2kRow).toBeTruthy();
        expect(ed2kRow.querySelector('.jhs-offline-btn[data-provider="123"]').disabled).toBe(true);

        // Local source chip filter triggers zero extra requests
        const searchCallsBefore = setup.torrentAdapter.search.mock.calls.length;
        const customChip = setup.harness.container.querySelector('.jhs-magnet-source-chip[data-source-id="custom:mycustom"]');
        customChip.click();
        expect(setup.harness.container.querySelectorAll(".magnet-result")).toHaveLength(1);
        expect(setup.torrentAdapter.search.mock.calls.length).toBe(searchCallsBefore);
        customChip.click();
        expect(setup.harness.container.querySelectorAll(".magnet-result")).toHaveLength(3);

        // Filter chip "multisource"
        filterChips.find((b) => b.getAttribute("data-filter") === "multisource").click();
        expect(setup.harness.container.querySelectorAll(".magnet-result")).toHaveLength(1);
        filterChips.find((b) => b.getAttribute("data-filter") === "multisource").click();
        expect(setup.harness.container.querySelectorAll(".magnet-result")).toHaveLength(3);

        // Retry failed source (u3c3)
        const retryBtn = setup.harness.container.querySelector('[data-action="retry-failed"]');
        expect(retryBtn.disabled).toBe(false);
        retryBtn.click();
        await vi.waitFor(() => {
            expect(setup.harness.container.querySelectorAll(".magnet-result").length).toBe(4);
        });
        // Verify unified styles registered on drawer scope
        expect(setup.harness.dom.window.document.getElementById("jhs-ext-magnet-results")).not.toBeNull();
        expect(setup.harness.dom.window.document.getElementById("jhs-ext-magnet-workspace")).not.toBeNull();

        // Toggle hidden filtered rule items
        const toggleHiddenBtn = setup.harness.container.querySelector('[data-action="toggle-hidden"]');
        toggleHiddenBtn.click();
        expect(setup.harness.container.querySelectorAll(".magnet-result")).toHaveLength(5);
        expect(setup.harness.container.textContent).toContain("BAD_AD");
        toggleHiddenBtn.click();
        expect(setup.harness.container.querySelectorAll(".magnet-result")).toHaveLength(4);
    });

    it("queries submissionReceipts for magnet & ed2k, displays persistent receipt badge, and degrades gracefully on error", async () => {
        const hash = "f".repeat(40);
        const magnetWithDn = `magnet:?xt=urn:btih:${hash}&dn=SSIS-698`;
        const ed2k = `ed2k://|file|SSIS-698.mp4|2147483648|${HASH_32}|/`;

        async function shaKey(resource) {
            const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalSubmissionResource(resource)));
            const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
            return `jhs_offline_receipt_v1:${hex}`;
        }

        const preSubmittedKey = await shaKey(ed2k);
        const receiptsMap = new Map([[preSubmittedKey, { state: "submitted", providerId: "115", at: Date.now() }]]);
        const setup = setupUnifiedDrawer({
            receiptsMap,
            javdbSearchHandler: async () => [
                { title: "SSIS-698 MAGNET", magnet: magnetWithDn, size: "4.0 GB", seeders: 10 },
            ],
        });
        activeHarness = setup.harness;

        await setup.drawer.open({
            carNum: "SSIS-698",
            magnets: [{ protocol: "ed2k", resource: ed2k, magnet: ed2k, title: "SSIS-698.mp4", sourceKey: "native-javdb" }],
        });

        await vi.waitFor(() => {
            const ed2kRow = [...setup.harness.container.querySelectorAll(".magnet-result")].find((r) => r.textContent.includes("ED2K"));
            expect(ed2kRow?.querySelector(".jhs-magnet-receipt")?.textContent).toBe("已离线");
        });

        // Submit magnet via 115 offline -> writes canonical receipt and lights up badge
        const magnetRow = [...setup.harness.container.querySelectorAll(".magnet-result")].find((r) => r.textContent.includes("SSIS-698 MAGNET"));
        expect(magnetRow?.querySelector(".jhs-magnet-receipt")).toBeNull();
        magnetRow.querySelector('.jhs-offline-btn[data-provider="115"]').click();
        await vi.waitFor(() => {
            expect(setup.submitWithIntegration).toHaveBeenCalledTimes(1);
            expect(magnetRow.querySelector(".jhs-magnet-receipt")?.textContent).toBe("已离线");
        });
        expect(receiptsMap.get(await shaKey(magnetWithDn))?.state).toBe("submitted");

        // Graceful degradation when receipts.read rejects
        const failSetup = setupUnifiedDrawer({
            receiptReadImpl: async () => { throw new Error("IPC unavailable"); },
            javdbSearchHandler: async () => [{ title: "SSIS-698 SAFE", magnet: magnetWithDn, size: "4.0 GB" }],
        });
        await failSetup.drawer.open({ carNum: "SSIS-698" });
        await vi.waitFor(() => {
            expect(failSetup.harness.container.querySelectorAll(".magnet-result").length).toBe(1);
        });
        failSetup.harness.cleanup();
    });

    it("disposes previous workspace, removes registered styles, and aborts in-flight requests when switching movies or closing", async () => {
        /** @type {AbortSignal[]} */
        const signals = [];
        /** @type {Array<(items: any[]) => void>} */
        const resolvers = [];
        const setup = setupUnifiedDrawer({
            javdbSearchHandler: (_ref, opts) => new Promise((resolve) => {
                signals.push(opts.signal);
                resolvers.push(resolve);
            }),
        });
        activeHarness = setup.harness;

        await setup.drawer.open({ carNum: "SSIS-698", title: "First" });
        expect(signals).toHaveLength(1);
        expect(signals[0].aborted).toBe(false);
        expect(setup.harness.dom.window.document.getElementById("jhs-ext-magnet-workspace")).not.toBeNull();

        // Switch to another movie before first request settles
        await setup.drawer.open({ carNum: "ABP-123", title: "Second" });
        expect(signals[0].aborted).toBe(true);
        expect(signals).toHaveLength(2);
        expect(signals[1].aborted).toBe(false);

        // Late resolution of first movie must not pollute second movie
        resolvers[0]([{ title: "STALE SSIS-698", magnet: `magnet:?xt=urn:btih:${"1".repeat(40)}` }]);
        await Promise.resolve();
        await Promise.resolve();
        expect(setup.harness.container.textContent).not.toContain("STALE SSIS-698");

        // Close drawer -> aborts second request, disposes workspace, and cleans styles
        setup.drawer.close();
        expect(signals[1].aborted).toBe(true);
        expect(setup.drawer.isOpen()).toBe(false);
        expect(setup.harness.container.querySelector(".jhs-magnet-ws")).toBeNull();
        expect(setup.harness.dom.window.document.getElementById("jhs-ext-magnet-workspace")).toBeNull();
        expect(setup.harness.dom.window.document.getElementById("jhs-ext-magnet-results")).toBeNull();
    });

    it("handles keyword filtering, clipboard copy, ED2K 115 submission, and fallback MagnetService pre-render", async () => {
        const ed2k = `ed2k://|file|SSIS-698-fallback.mp4|2147483648|${HASH_32}|/`;
        const magnet = `magnet:?xt=urn:btih:${"e".repeat(40)}`;
        const setup = setupUnifiedDrawer({
            javdbSearchHandler: async () => [
                { title: "SSIS-698 ALPHA", magnet, size: "4.5 GB", seeders: 25 },
            ],
        });
        activeHarness = setup.harness;

        await setup.drawer.open({
            carNum: "SSIS-698",
            magnets: [
                { protocol: "ed2k", resource: ed2k, magnet: ed2k, title: "SSIS-698 BETA ED2K", size: "2.00 GiB", sourceKey: "native-javdb" },
            ],
        });

        await vi.waitFor(() => {
            expect(setup.harness.container.querySelectorAll(".magnet-result")).toHaveLength(2);
        });

        // Keyword filter filters locally without extra network calls
        const searchCountBefore = setup.javdbAdapter.searchMagnets.mock.calls.length;
        const keywordInput = setup.harness.container.querySelector('[data-role="keyword-filter"]');
        keywordInput.value = "ALPHA";
        keywordInput.dispatchEvent(new setup.harness.dom.window.Event("input", { bubbles: true }));
        expect(setup.harness.container.querySelectorAll(".magnet-result")).toHaveLength(1);
        expect(setup.javdbAdapter.searchMagnets.mock.calls.length).toBe(searchCountBefore);

        // Copy magnet link delegates to clipboard service
        const copyBtn = setup.harness.container.querySelector(".copy-btn");
        copyBtn.click();
        await vi.waitFor(() => {
            expect(setup.harness.container.textContent).toContain("已复制");
        });

        // Clear keyword filter and submit ED2K via 115 offline
        keywordInput.value = "";
        keywordInput.dispatchEvent(new setup.harness.dom.window.Event("input", { bubbles: true }));
        const ed2kRow = [...setup.harness.container.querySelectorAll(".magnet-result")].find((r) => r.textContent.includes("BETA ED2K"));
        expect(ed2kRow).toBeTruthy();
        ed2kRow.querySelector('.jhs-offline-btn[data-provider="115"]').click();
        await vi.waitFor(() => {
            expect(setup.submitWithIntegration).toHaveBeenCalledWith("one115", ed2k, expect.objectContaining({ scope: setup.drawer.openScope }));
            expect(ed2kRow.querySelector(".jhs-magnet-receipt")?.textContent).toBe("已离线");
        });
    });
});
