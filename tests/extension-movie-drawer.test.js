import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { ExtensionMovieDrawer } from "../src/app/extension/movie-drawer.js";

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
