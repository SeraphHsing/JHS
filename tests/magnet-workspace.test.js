// @vitest-environment jsdom

import { describe, expect, it, vi, afterEach } from "vitest";
import jqueryFactory from "jquery";
import { extractNativeMagnetRows, getDetailResourceAdapter } from "../src/ui/detail/detail-resource-adapter.js";
import { JavDbHostAdapter } from "../src/platform/hosts/javdb-host-adapter.js";
import { JavBusHostAdapter } from "../src/platform/hosts/javbus-host-adapter.js";

afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
    vi.restoreAllMocks();
});

describe("detail-resource-adapter native magnet & ed2k extraction", () => {
    it("extracts magnet and ed2k rows from JavDB DOM with tags, fileCount, size, date and original title", () => {
        const hash = "a".repeat(40);
        const ed2kHash = "0123456789abcdef0123456789abcdef";
        const ed2k = `ed2k://|file|SSIS-001.mp4|2147483648|${ed2kHash}|/`;
        document.body.innerHTML = `
            <div class="video-detail">
                <div class="columns">
                    <div data-controller="magnet-sort">
                        <div id="magnets-content">
                            <div class="item">
                                <div class="magnet-name">
                                    <a href="magnet:?xt=urn:btih:${hash}">
                                        <span class="name">[jav.promo] SSIS-001 4K 中文</span>
                                        <span class="tag">字幕</span>
                                        <span class="tag">高清</span>
                                        <span class="tag">站内精选</span>
                                    </a>
                                    <div class="meta">4.50 GB, 3 个文件</div>
                                </div>
                                <div class="date">2026-12-01</div>
                                <div class="buttons">
                                    <button class="copy-to-clipboard" data-clipboard-text="magnet:?xt=urn:btih:${hash}">复制</button>
                                </div>
                            </div>
                            <div class="item">
                                <div class="magnet-name">
                                    <a href="${ed2k}">
                                        <span class="name">SSIS-001.mp4</span>
                                    </a>
                                    <div class="meta">1 个文件</div>
                                </div>
                                <div class="date">2026-11-20</div>
                                <div class="buttons">
                                    <button class="copy-to-clipboard" data-clipboard-text="${ed2k}">复制</button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;

        const hostAdapter = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc"));
        const adapter = getDetailResourceAdapter(hostAdapter, { jquery: jqueryFactory, isDetailPage: true });
        expect(adapter).not.toBeNull();
        expect(adapter.getResource(adapter.rows()[1])).toBe(ed2k);

        const rows = extractNativeMagnetRows(document, { site: "javdb" });
        expect(rows).toHaveLength(2);
        expect(rows[0]).toMatchObject({
            protocol: "magnet",
            title: "[jav.promo] SSIS-001 4K 中文",
            size: "4.50 GB",
            fileCount: 3,
            date: "2026-12-01",
            hasSubtitleTag: true,
            hasHdTag: true,
            sourceKey: "native-javdb",
            sourceLabel: "JavDB 本站",
        });
        expect(rows[0].tags).toContain("站内精选");
        expect(rows[1]).toMatchObject({
            protocol: "ed2k",
            magnet: ed2k,
            title: "SSIS-001.mp4",
            sizeBytes: 2147483648,
            fileCount: 1,
            date: "2026-11-20",
            hasSubtitleTag: false,
            hasHdTag: false,
            sourceKey: "native-javdb",
        });
    });

    it("extracts magnet and ed2k rows from JavBus #magnet-table without duplicating across cells", () => {
        const hash = "b".repeat(40);
        const ed2k = `ed2k://|file|ABP-123.mkv|1073741824|fedcba9876543210fedcba9876543210|/`;
        document.body.innerHTML = `
            <div class="container">
                <table id="magnet-table">
                    <tbody>
                        <tr>
                            <td>
                                <a href="magnet:?xt=urn:btih:${hash}">ABP-123-UC</a>
                                <a class="btn btn-mini-primary">高清</a>
                                <a class="btn btn-mini-warning">字幕</a>
                            </td>
                            <td><a href="magnet:?xt=urn:btih:${hash}">5.2 GB</a></td>
                            <td><a href="magnet:?xt=urn:btih:${hash}">2026-10-15</a></td>
                        </tr>
                        <tr>
                            <td><a href="${ed2k}">ABP-123.mkv</a></td>
                            <td><a href="${ed2k}">1.00 GiB</a></td>
                            <td><a href="${ed2k}">2026-10-10</a></td>
                        </tr>
                    </tbody>
                </table>
            </div>
        `;

        const hostAdapter = new JavBusHostAdapter(document, new URL("https://www.javbus.com/ABP-123"));
        const adapter = getDetailResourceAdapter(hostAdapter, { jquery: jqueryFactory, isDetailPage: true });
        expect(adapter).not.toBeNull();
        expect(adapter.extractNativeRows()).toHaveLength(2);

        const rows = extractNativeMagnetRows(document, { site: "javbus" });
        expect(rows).toHaveLength(2);
        expect(rows[0]).toMatchObject({
            protocol: "magnet",
            title: "ABP-123-UC",
            size: "5.2 GB",
            date: "2026-10-15",
            hasSubtitleTag: true,
            hasHdTag: true,
            sourceKey: "native-javbus",
            sourceLabel: "JavBus 本站",
        });
        expect(rows[1]).toMatchObject({
            protocol: "ed2k",
            magnet: ed2k,
            title: "ABP-123.mkv",
            size: "1.00 GiB",
            sizeBytes: 1073741824,
            date: "2026-10-10",
            sourceKey: "native-javbus",
        });
    });

    it("auto-detects JavBus #magnet-table without site option, skips header rows, and distinguishes seeders 0 vs null on JavDB", () => {
        const hash = "e".repeat(40);
        document.body.innerHTML = `
            <table id="magnet-table">
                <thead><tr><th>名称</th><th>大小</th><th>日期</th></tr></thead>
                <tbody>
                    <tr>
                        <td><a href="magnet:?xt=urn:btih:${hash}">AUTO-BUS</a></td>
                        <td>2.5 GiB</td>
                        <td>2026-12-01</td>
                    </tr>
                </tbody>
            </table>
            <div id="magnets-content">
                <div class="item">
                    <div class="magnet-name"><a href="magnet:?xt=urn:btih:${"f".repeat(40)}"><span class="name">SEED-ZERO</span></a></div>
                    <span class="seeders">0</span>
                </div>
                <div class="item">
                    <div class="magnet-name"><a href="magnet:?xt=urn:btih:${"9".repeat(40)}"><span class="name">SEED-NULL</span></a></div>
                </div>
            </div>
        `;
        const busRows = extractNativeMagnetRows(document.querySelector("#magnet-table"));
        expect(busRows).toHaveLength(1);
        expect(busRows[0]).toMatchObject({ sourceKey: "native-javbus", title: "AUTO-BUS", size: "2.5 GiB", date: "2026-12-01" });

        const dbRows = extractNativeMagnetRows(document.querySelector("#magnets-content"), { site: "javdb" });
        expect(dbRows).toHaveLength(2);
        expect(dbRows[0].seeders).toBe(0);
        expect(dbRows[1].seeders).toBeNull();
    });
});

import { MagnetResultsView, selectMagnetResults } from "../src/ui/detail/magnet-results.js";

describe("MagnetResultsView & selectMagnetResults", () => {
    it("renders protocol/quality/multi-source badges, promo-stripped title, score breakdown, source details, receipt badge and extra action slot", () => {
        const container = document.createElement("div");
        document.body.append(container);
        const hash = "c".repeat(40);
        const ed2k = `ed2k://|file|TEST-001.mp4|1073741824|0123456789abcdef0123456789abcdef|/`;
        const extraCalls = [];
        const onOffline = vi.fn();

        const view = new MagnetResultsView(container, jqueryFactory, {
            showControls: false,
            compact: true,
            splitOfflineButtons: true,
            isSubmitted: (rec) => rec.infoHash === hash.toUpperCase() || rec.key === `btih:${hash}`,
            renderExtraActions: (record, actionRow) => {
                extraCalls.push(record.title);
                if (record.protocol === "magnet") {
                    const btn = document.createElement("button");
                    btn.type = "button";
                    btn.className = "jhs-btn jhs-btn--ghost jhs-btn--sm test-whatslink-btn";
                    btn.textContent = "验车";
                    actionRow.append(btn);
                }
            },
            onOffline,
        });

        const records = [
            {
                key: `btih:${hash}`,
                protocol: "magnet",
                infoHash: hash.toUpperCase(),
                magnet: `magnet:?xt=urn:btih:${hash}`,
                title: "TEST-001 4K 中字 破解 [promo.xyz]",
                size: "6.40 GB",
                sizeBytes: 6_871_947_673,
                fileCount: 4,
                fileCountSource: "JavDB",
                seeders: null,
                date: "2026-12-10",
                tags: ["精选"],
                sources: [
                    { sourceKey: "javdb", label: "JavDB", size: "6.40 GB", date: "2026-12-10", files: ["a", "b", "c", "d"], src: "https://javdb.com/v/x" },
                    { sourceKey: "u9a9", label: "U9A9", size: "6.4 GB", date: "2026-12-10", src: "https://u9a9.com/item/1" },
                ],
                sourceCount: 2,
            },
            {
                key: "ed2k:0123456789ABCDEF0123456789ABCDEF",
                protocol: "ed2k",
                magnet: ed2k,
                title: "TEST-001 1080P 中字",
                size: "1.00 GiB",
                sizeBytes: 1073741824,
                seeders: 0,
                date: "2026-11-01",
                sources: [{ sourceKey: "native-javdb", label: "JavDB 本站" }],
                sourceCount: 1,
            },
        ];

        view.update(records, true);
        expect(view.element.classList.contains("jhs-magnet-view--compact")).toBe(true);

        const rows = container.querySelectorAll(".magnet-result");
        expect(rows).toHaveLength(2);

        const first = rows[0];
        expect(first.querySelector(".magnet-title a").textContent).toBe("TEST-001 4K 中字 破解");
        expect(first.querySelector(".magnet-title a").getAttribute("title")).toBe("TEST-001 4K 中字 破解 [promo.xyz]");
        expect(first.querySelector(".magnet-result__body > .magnet-result__meta")).not.toBeNull();
        expect(first.querySelector(".magnet-result__body > .magnet-copy")).not.toBeNull();
        expect(first.querySelector(".magnet-copy .copy-btn").classList.contains("jhs-btn--sm")).toBe(true);
        expect(first.querySelector(".magnet-score").getAttribute("title")).toContain("15/35");
        expect(first.querySelector(".magnet-score").getAttribute("title")).toContain("未知基准");
        expect(first.querySelector(".magnet-score").getAttribute("title")).toContain("25/25");
        expect(first.querySelector(".magnet-score").getAttribute("title")).toContain("20/20");
        expect(first.querySelector(".magnet-score").getAttribute("title")).toContain("5/5");
        expect(container.querySelector(".magnet-query-status").hidden).toBe(true);

        const badgesText = first.querySelector(".jhs-magnet-badges").textContent;
        expect(badgesText).toContain("4K");
        expect(badgesText).toContain("中字");
        expect(badgesText).toContain("破解");
        expect(badgesText).toContain("多站 2");

        const infoText = first.querySelector(".magnet-info").textContent;
        expect(infoText).toContain("6.40 GB");
        expect(infoText).toContain("4 个文件");
        expect(infoText).toContain("JavDB");
        expect(infoText).not.toContain("做种");

        const details = first.querySelector("details.jhs-magnet-sources");
        expect(details).not.toBeNull();
        expect(details.hidden).toBe(false);
        expect(details.textContent).toContain("JavDB");
        expect(details.textContent).toContain("U9A9");
        const extLinks = [...details.querySelectorAll("a[href]")];
        expect(extLinks.every(a => a.getAttribute("rel") === "noopener noreferrer")).toBe(true);

        expect(first.querySelector(".jhs-magnet-receipt").textContent).toContain("已离线");
        expect(first.querySelector(".magnet-tags").textContent).toContain("精选");
        expect(first.querySelector(".test-whatslink-btn")).not.toBeNull();

        // Left-click (organize) and right-click (direct push) offline callback pass-through
        const offline115 = first.querySelector('.jhs-offline-btn[data-provider="115"]');
        offline115.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        expect(onOffline).toHaveBeenLastCalledWith(expect.objectContaining({ magnet: `magnet:?xt=urn:btih:${hash}` }), expect.objectContaining({ provider: "115", bypassOrganize: false }));
        offline115.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        expect(onOffline).toHaveBeenLastCalledWith(expect.objectContaining({ magnet: `magnet:?xt=urn:btih:${hash}` }), expect.objectContaining({ provider: "115", bypassOrganize: true }));

        const second = rows[1];
        expect(second.querySelector("details.jhs-magnet-sources").hidden).toBe(true);
        expect(second.querySelector(".jhs-magnet-badges").textContent).toContain("ED2K");
        expect(second.querySelector(".jhs-magnet-badges").textContent).toContain("1080P");
        expect(second.querySelector(".magnet-info").textContent).toContain("死种");
        expect(second.querySelector(".magnet-score").getAttribute("title")).toContain("3/35");
        expect(second.querySelector(".test-whatslink-btn")).toBeNull();
        expect(second.querySelector('.jhs-offline-btn[data-provider="123"]').disabled).toBe(true);
        expect(extraCalls).toHaveLength(2);
    });

    it("unifies jhs-btn--sm on single offline button and toggles single/multi-source details on row updates", () => {
        const container = document.createElement("div");
        document.body.append(container);
        const hash = "a".repeat(40);
        const view = new MagnetResultsView(container, jqueryFactory, {
            showControls: false,
        });
        view.update([{
            key: `btih:${hash}`,
            title: "SINGLE-001",
            magnet: `magnet:?xt=urn:btih:${hash}`,
            sources: [{ sourceKey: "u9a9", label: "U9A9", src: "https://u9a9.com/item/1", files: ["a.mp4"] }],
        }], true);
        const offlineBtn = container.querySelector(".jhs-offline-btn");
        expect(offlineBtn.classList.contains("jhs-btn--sm")).toBe(true);
        const details = container.querySelector("details.jhs-magnet-sources");
        expect(details.hidden).toBe(true);

        // Same row updated with >=2 sources reveals details; dropping back to 1 hides and clears them
        view.update([{
            key: `btih:${hash}`,
            title: "SINGLE-001",
            magnet: `magnet:?xt=urn:btih:${hash}`,
            sources: [
                { sourceKey: "u9a9", label: "U9A9", src: "https://u9a9.com/item/1" },
                { sourceKey: "u3c3", label: "U3C3", src: "https://u3c3.com/item/2" },
            ],
        }], true);
        expect(details.hidden).toBe(false);
        expect(details.querySelector("summary").textContent).toBe("来源明细 (2)");
        expect(details.querySelectorAll(".jhs-magnet-sources__item")).toHaveLength(2);

        view.update([{
            key: `btih:${hash}`,
            title: "SINGLE-001",
            magnet: `magnet:?xt=urn:btih:${hash}`,
            sources: [{ sourceKey: "u9a9", label: "U9A9" }],
        }], true);
        expect(details.hidden).toBe(true);
        expect(details.querySelectorAll(".jhs-magnet-sources__item")).toHaveLength(0);
        view.dispose();
    });

    it("supports all 7 sort modes and multi-dimension filters in selectMagnetResults", () => {
        const base = [
            { title: "A 1080P 中字", sizeBytes: 2e9, seeders: 10, date: "2026-10-01", sourceCount: 1, files: ["a.mp4"], _score: { total: 60 } },
            { title: "B 4K", sizeBytes: 5e9, seeders: 30, date: "2026-12-01", sourceCount: 3, files: [], _score: { total: 80 } },
            { title: "C 无码", sizeBytes: 1e9, seeders: null, date: "2026-08-01", sourceCount: 2, files: ["c1.mp4", "c2.mp4"], _score: { total: 50 } },
        ];
        expect(selectMagnetResults(base, "sources").map(r => r.title[0])).toEqual(["B", "C", "A"]);
        expect(selectMagnetResults(base, "date-desc").map(r => r.title[0])).toEqual(["B", "A", "C"]);
        expect(selectMagnetResults(base, "date-asc").map(r => r.title[0])).toEqual(["C", "A", "B"]);
        expect(selectMagnetResults(base, "size-desc").map(r => r.title[0])).toEqual(["B", "A", "C"]);
        expect(selectMagnetResults(base, "size-asc").map(r => r.title[0])).toEqual(["C", "A", "B"]);
        expect(selectMagnetResults(base, "seeders").map(r => r.title[0])).toEqual(["B", "A", "C"]);
        expect(selectMagnetResults(base, "quality", ["1080p", "has-files"]).map(r => r.title[0])).toEqual(["A"]);
        expect(selectMagnetResults(base, "quality", ["multisource"]).map(r => r.title[0])).toEqual(["B", "C"]);
    });

    it("supports receiptSet offline badge, setOfflineEnabled provider gating, and onCopy timer cleanup on dispose", async () => {
        vi.useFakeTimers();
        const container = document.createElement("div");
        document.body.append(container);
        const hash = "d".repeat(40);
        const magnetUri = `magnet:?xt=urn:btih:${hash}&dn=TEST`;
        const onCopy = vi.fn(async () => true);

        const view = new MagnetResultsView(container, jqueryFactory, {
            showControls: false,
            showOffline115: true,
            showOffline123: false,
            receiptSet: new Set([`btih:${hash}`]),
            onCopy,
        });

        view.update([{ title: "RECEIPT-ITEM", magnet: magnetUri }]);
        expect(container.querySelector(".jhs-magnet-receipt").textContent).toBe("已离线");

        const btn115 = container.querySelector('.jhs-offline-btn[data-provider="115"]');
        const btn123 = container.querySelector('.jhs-offline-btn[data-provider="123"]');
        expect(btn115.hidden).toBe(false);
        expect(btn123.hidden).toBe(true);

        view.setOfflineEnabled(false);
        expect(btn115.hidden).toBe(true);
        view.setOfflineEnabled(true);
        expect(btn115.hidden).toBe(false);

        const copyBtn = container.querySelector(".copy-btn");
        copyBtn.click();
        await Promise.resolve();
        expect(onCopy).toHaveBeenCalledTimes(1);
        expect(copyBtn.textContent).toBe("已复制");

        view.dispose();
        expect(vi.getTimerCount()).toBe(0);
        expect(container.querySelector(".jhs-magnet-view")).toBeNull();
    });
});

import { MagnetWorkspace, createMagnetWorkspace } from "../src/ui/detail/magnet-workspace.js";
import { MagnetService } from "../src/services/magnet-service.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";

function createMockMagnetService(handlers = {}) {
    const sources = [
        { id: "javdb", name: "JavDB", enabled: true, priority: 15, baseUrl: "https://javdb.com" },
        { id: "u9a9", name: "U9A9", enabled: true, priority: 20, baseUrl: "https://u9a9.com" },
        { id: "u3c3", name: "U3C3", enabled: true, priority: 30, baseUrl: "https://u3c3.com" },
        { id: "sukebei", name: "Sukebei", enabled: true, priority: 40, baseUrl: "https://sukebei.nyaa.si" },
        { id: "sokitty", name: "SoKitty", enabled: true, priority: 45, baseUrl: "https://w1.sokitty.me" },
        { id: "btsow", name: "BTSOW", enabled: false, priority: 50, baseUrl: "https://so2.btsow.top" },
        { id: "omagnet", name: "ØMagnet", enabled: false, priority: 60, baseUrl: "https://xn--mag-zna.net", slow: true },
    ];
    const torrentAdapter = {
        getSources: () => sources.filter(s => s.id !== "javdb"),
        targetUrl: (id, kw) => `https://${id}.example/search?q=${encodeURIComponent(kw)}`,
        search: vi.fn(async (id, kw, opts) => {
            if (handlers.search) return handlers.search(id, kw, opts);
            return [];
        }),
    };
    const javdbAdapter = {
        searchMagnets: vi.fn(async (ref, opts) => {
            if (handlers.javdbSearch) return handlers.javdbSearch(ref, opts);
            return [];
        }),
    };
    const integrations = {
        list: (cap) => cap === "magnet.search" ? [{ id: "torrent-sources" }] : cap === "movie.magnets" ? [{ id: "javdb" }] : [],
        getAdapter: (id) => id === "torrent-sources" ? torrentAdapter : id === "javdb" ? javdbAdapter : null,
    };
    return {
        service: new MagnetService(integrations, {
            settings: {
                snapshot: () => ({
                    magnetFilterRules: handlers.filterRules ?? [],
                    magnetTagRules: handlers.tagRules ?? [],
                    magnetSortMode: handlers.magnetSortMode ?? "quality",
                }),
            },
        }),
        torrentAdapter,
        javdbAdapter,
    };
}

describe("MagnetWorkspace", () => {
    it("renders aggregate controls, source picker (including BTSOW/OMagnet), instant local source chip filter, error reason, and retries failed sources only", async () => {
        const hash1 = "1".repeat(40);
        const hash2 = "2".repeat(40);
        const hash3 = "3".repeat(40);
        let u3c3Attempts = 0;
        const { service, torrentAdapter } = createMockMagnetService({
            search: async (id) => {
                if (id === "u9a9") {
                    return [{ title: "ABC-123 4K 中字", magnet: `magnet:?xt=urn:btih:${hash1}`, size: "6.0 GB", seeders: 40, date: "2026-12-12" }];
                }
                if (id === "sukebei") {
                    return [
                        { title: "ABC-123 4K 中字", magnet: `magnet:?xt=urn:btih:${hash1}`, size: "6.0 GB", seeders: 45, date: "2026-12-12" },
                        { title: "ABC-123 1080P", magnet: `magnet:?xt=urn:btih:${hash2}`, size: "3.0 GB", seeders: 12, date: "2026-12-10" },
                    ];
                }
                if (id === "u3c3") {
                    u3c3Attempts++;
                    if (u3c3Attempts === 1) {
                        const err = new Error("Cloudflare 拦截");
                        err.code = "CF_BLOCKED";
                        throw err;
                    }
                    return [{ title: "ABC-123 1080P 中字", magnet: `magnet:?xt=urn:btih:${hash3}`, size: "4.0 GB", seeders: 20, date: "2026-12-13", files: ["video.mp4"] }];
                }
                if (id === "btsow") {
                    return [{ title: "ABC-123 BTSOW", magnet: `magnet:?xt=urn:btih:${hash2}`, size: "3.0 GB", date: "2026-12-10" }];
                }
                return [];
            },
        });

        const container = document.createElement("div");
        document.body.append(container);
        const onSortChange = vi.fn();

        const ws = createMagnetWorkspace({
            container,
            magnetService: service,
            carNum: "ABC-123",
            mode: "aggregate-only",
            onSortChange,
        });

        await ws.whenReady();

        // Sticky light-surface 2-row header & compact stats
        const header = container.querySelector(".jhs-magnet-ws__header");
        expect(header).not.toBeNull();
        expect(header.querySelector(".jhs-magnet-ws__toolbar")).not.toBeNull();
        expect(header.querySelector(".jhs-magnet-ws__secondary")).not.toBeNull();
        const stats = container.querySelector(".jhs-magnet-ws__stats").textContent;
        expect(stats).toContain("2 条");
        expect(stats).toContain("5/5 站");
        expect(container.querySelector('[data-action="toggle-hidden"]').hidden).toBe(true);
        expect(container.querySelector('[data-action="retry-failed"]').hidden).toBe(false);

        // Zero-result source chip (sokitty) is hidden while active/failed sources render
        expect(container.querySelector('.jhs-magnet-source-chip[data-source-id="sokitty"]')).toBeNull();
        expect(container.querySelector('.jhs-magnet-source-chip[data-source-id="u9a9"]')).not.toBeNull();
        expect(container.querySelector('.jhs-magnet-source-chip[data-source-id="u3c3"]')).not.toBeNull();

        // Error bar for U3C3 with direct link
        const errorBox = container.querySelector(".jhs-magnet-ws__source-errors");
        expect(errorBox.textContent).toContain("U3C3");
        expect(errorBox.textContent).toContain("CF_BLOCKED");
        const directLink = errorBox.querySelector("a[href]");
        expect(directLink.getAttribute("rel")).toBe("noopener noreferrer");

        // Local source chip filter -> zero extra network requests
        const callsBeforeChip = torrentAdapter.search.mock.calls.length;
        const u9a9Chip = container.querySelector('.jhs-magnet-source-chip[data-source-id="u9a9"]');
        u9a9Chip.click();
        expect(u9a9Chip.getAttribute("aria-pressed")).toBe("true");
        expect(container.querySelectorAll(".magnet-result")).toHaveLength(1);
        expect(torrentAdapter.search.mock.calls.length).toBe(callsBeforeChip);

        // Click again to restore all
        u9a9Chip.click();
        expect(container.querySelectorAll(".magnet-result")).toHaveLength(2);

        // 5-segment sort capsule + date/size direction toggle on repeat clicks
        expect(container.querySelectorAll(".jhs-magnet-ws__sort-bar button[data-sort]")).toHaveLength(5);
        container.querySelector('button[data-sort="sources"]').click();
        expect(onSortChange).toHaveBeenCalledWith("sources");
        const dateBtn = container.querySelector('button[data-sort-group="date"]');
        dateBtn.click();
        expect(onSortChange).toHaveBeenLastCalledWith("date-desc");
        expect(dateBtn.textContent).toBe("日期 ↓");
        expect(dateBtn.getAttribute("data-sort")).toBe("date-desc");
        dateBtn.click();
        expect(onSortChange).toHaveBeenLastCalledWith("date-asc");
        expect(dateBtn.textContent).toBe("日期 ↑");
        expect(dateBtn.getAttribute("data-sort")).toBe("date-asc");
        const sizeBtn = container.querySelector('button[data-sort-group="size"]');
        sizeBtn.click();
        expect(onSortChange).toHaveBeenLastCalledWith("size-desc");
        sizeBtn.click();
        expect(onSortChange).toHaveBeenLastCalledWith("size-asc");
        expect(sizeBtn.textContent).toBe("大小 ↑");

        // Keyword + filter chip filtering
        const kwInput = container.querySelector('[data-role="keyword-filter"]');
        kwInput.value = "1080P";
        kwInput.dispatchEvent(new Event("input", { bubbles: true }));
        expect(container.querySelectorAll(".magnet-result")).toHaveLength(1);
        kwInput.value = "";
        kwInput.dispatchEvent(new Event("input", { bubbles: true }));
        expect(container.querySelectorAll(".magnet-result")).toHaveLength(2);

        // Retry failed sources only (only u3c3 runs) & button hides once no failures remain
        const retrySpy = vi.spyOn(service, "retryFailedSources");
        container.querySelector('[data-action="retry-failed"]').click();
        await ws.whenReady();
        expect(retrySpy).toHaveBeenCalledTimes(1);
        expect(container.querySelectorAll(".magnet-result")).toHaveLength(3);
        expect(container.querySelector(".jhs-magnet-ws__source-errors").hidden).toBe(true);
        expect(container.querySelector('[data-action="retry-failed"]').hidden).toBe(true);

        // Site picker includes default-off BTSOW & slow OMagnet; checking BTSOW triggers query
        const pickerTrigger = container.querySelector('[data-role="source-picker-trigger"]');
        expect(pickerTrigger.textContent).toContain("站点 5/7");
        pickerTrigger.click();
        const btsowCheckbox = container.querySelector('[data-role="source-picker-menu"] input[value="btsow"]');
        const omagnetCheckbox = container.querySelector('[data-role="source-picker-menu"] input[value="omagnet"]');
        expect(btsowCheckbox.checked).toBe(false);
        expect(omagnetCheckbox.checked).toBe(false);
        expect(container.querySelector('[data-role="source-picker-menu"]').textContent).toContain("ØMagnet");

        btsowCheckbox.checked = true;
        btsowCheckbox.dispatchEvent(new Event("change", { bubbles: true }));
        await ws.whenReady();
        expect(pickerTrigger.textContent).toContain("站点 6/7");
        expect(torrentAdapter.search.mock.calls.some(args => args[0] === "btsow")).toBe(true);
        ws.dispose();
    });

    it("lazy-loads aggregate in tabs mode, auto-switches when native is empty, persists default tab, and supports native filter restore", async () => {
        const hashNativeHi = "a".repeat(40);
        const hashNativeLo = "b".repeat(40);
        const hashExt = "c".repeat(40);
        const { service, torrentAdapter } = createMockMagnetService({
            search: async (id) => id === "u9a9"
                ? [{ title: "DEF-456 4K", magnet: `magnet:?xt=urn:btih:${hashExt}`, seeders: 20 }]
                : [],
        });
        const aggSpy = vi.spyOn(service, "aggregate");
        const onDefaultTabChange = vi.fn();

        const container1 = document.createElement("div");
        document.body.append(container1);
        const ws1 = new MagnetWorkspace({
            container: container1,
            magnetService: service,
            carNum: "DEF-456",
            mode: "tabs",
            defaultTab: "native",
            hideLowQuality: true,
            onDefaultTabChange,
            nativeItems: [
                { title: "DEF-456 4K 中字", magnet: `magnet:?xt=urn:btih:${hashNativeHi}`, hasSubtitleTag: true, sourceKey: "native-javdb" },
                { title: "DEF-456 SD", magnet: `magnet:?xt=urn:btih:${hashNativeLo}`, sourceKey: "native-javdb" },
            ],
        });

        await ws1.whenReady();
        // Zero external requests when default tab is native and nativeItems > 0
        expect(aggSpy).not.toHaveBeenCalled();
        expect(torrentAdapter.search).not.toHaveBeenCalled();
        // Native low quality filtered out, 1 high-quality item visible + restore button
        expect(container1.querySelectorAll(".magnet-result")).toHaveLength(1);
        const restoreBtn = container1.querySelector('[data-action="restore-native"]');
        expect(restoreBtn).not.toBeNull();
        restoreBtn.click();
        expect(container1.querySelectorAll(".magnet-result")).toHaveLength(2);

        // Default tab dropdown persistence
        const defaultSelect = container1.querySelector('[data-role="default-tab-select"]');
        defaultSelect.value = "aggregate";
        defaultSelect.dispatchEvent(new Event("change", { bubbles: true }));
        expect(onDefaultTabChange).toHaveBeenCalledWith("aggregate");

        // Switch to aggregate tab lazily triggers aggregate
        container1.querySelector('[data-tab="aggregate"]').click();
        await ws1.whenReady();
        expect(aggSpy).toHaveBeenCalledTimes(1);
        expect(container1.textContent).toContain("DEF-456 4K");
        ws1.dispose();

        // Empty native rows auto-switch to aggregate tab
        aggSpy.mockClear();
        const container2 = document.createElement("div");
        document.body.append(container2);
        const ws2 = new MagnetWorkspace({
            container: container2,
            magnetService: service,
            carNum: "DEF-456",
            mode: "tabs",
            defaultTab: "native",
            nativeItems: [],
        });
        await ws2.whenReady();
        expect(aggSpy).toHaveBeenCalledTimes(1);
        expect(container2.querySelector('[data-tab="aggregate"]').getAttribute("aria-selected")).toBe("true");
        ws2.dispose();
    });

    it("supports patchMetadata with rAF coalescing, showHidden toggle, and safe dispose without late DOM writes", async () => {
        const hash = "d".repeat(40);
        let resolveSlow;
        const slowPromise = new Promise(done => { resolveSlow = done; });
        const { service } = createMockMagnetService({
            filterRules: [{ enabled: true, pattern: "BADTAG", action: "hide", target: "title" }],
            search: async (id) => {
                if (id === "u9a9") {
                    return [
                        { title: "GHI-789 normal", magnet: `magnet:?xt=urn:btih:${hash}`, size: "1.0 GB", seeders: 10 },
                        { title: "GHI-789 BADTAG", magnet: `magnet:?xt=urn:btih:${"e".repeat(40)}`, size: "1.0 GB", seeders: 10 },
                    ];
                }
                if (id === "u3c3") return slowPromise;
                return [];
            },
        });

        const container = document.createElement("div");
        document.body.append(container);
        const scope = new LifecycleScope("ws-dispose-test");
        const ws = createMagnetWorkspace({
            container,
            scope,
            magnetService: service,
            carNum: "GHI-789",
            mode: "aggregate-only",
        });

        // Wait for fast source u9a9 to arrive via onUpdate while u3c3 is still pending
        await vi.waitFor(() => expect(container.querySelectorAll(".magnet-result")).toHaveLength(1));

        // Toggle showHidden to reveal rule-hidden item
        const toggleHidden = container.querySelector('[data-action="toggle-hidden"]');
        expect(toggleHidden.textContent).toContain("1");
        toggleHidden.click();
        expect(container.querySelectorAll(".magnet-result")).toHaveLength(2);
        toggleHidden.click();
        expect(container.querySelectorAll(".magnet-result")).toHaveLength(1);

        // patchMetadata calls magnetService.patchResultMetadata and updates view via rAF
        const patchSpy = vi.spyOn(service, "patchResultMetadata");
        ws.patchMetadata(`btih:${hash}`, { files: ["main.mp4", "sub.ass"], sizeBytes: 4_000_000_000, size: "3.73 GiB" });
        expect(patchSpy).toHaveBeenCalledTimes(1);
        await vi.waitFor(() => expect(container.querySelector(".magnet-info").textContent).toContain("2 个文件"));
        expect(container.querySelector(".magnet-info").textContent).toContain("3.73 GiB");

        // Dispose cancels pending rAF & aborts in-flight query; late resolution does not write DOM
        const cancelSpy = vi.spyOn(window, "cancelAnimationFrame");
        ws.patchMetadata(`btih:${hash}`, { size: "9.99 GiB" });
        ws.dispose();
        expect(cancelSpy).toHaveBeenCalled();

        const snapshotHtml = container.innerHTML;
        resolveSlow([{ title: "LATE_ITEM", magnet: `magnet:?xt=urn:btih:${"f".repeat(40)}` }]);
        await new Promise(r => setTimeout(r, 20));
        expect(container.innerHTML).toBe(snapshotHtml);
        expect(container.textContent).not.toContain("LATE_ITEM");
    });

    it("supports compact collapsible filters, defaultTab aggregate, setHideLowQuality, and rAF coalescing on burst updates", async () => {
        const rafQueue = [];
        const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
            rafQueue.push(cb);
            return rafQueue.length;
        });

        let resolvePending;
        const pendingPromise = new Promise(done => { resolvePending = done; });
        const hash1 = "1".repeat(40);
        const hash2 = "2".repeat(40);
        const { service } = createMockMagnetService({
            search: async (id) => {
                if (id === "u9a9") return [{ title: "JKL-111 4K", magnet: `magnet:?xt=urn:btih:${hash1}`, seeders: 25 }];
                if (id === "u3c3") return [{ title: "JKL-111 1080P", magnet: `magnet:?xt=urn:btih:${hash2}`, seeders: 15 }];
                if (id === "sukebei") return pendingPromise;
                return [];
            },
        });

        const container = document.createElement("div");
        document.body.append(container);
        const ws = createMagnetWorkspace({
            container,
            magnetService: service,
            carNum: "JKL-111",
            mode: "tabs",
            defaultTab: "aggregate",
            compact: true,
            nativeItems: [
                { title: "JKL-111 4K 中字", magnet: `magnet:?xt=urn:btih:${"8".repeat(40)}`, sourceKey: "native-javdb" },
                { title: "JKL-111 SD", magnet: `magnet:?xt=urn:btih:${"9".repeat(40)}`, sourceKey: "native-javdb" },
            ],
        });

        expect(ws.root.classList.contains("jhs-magnet-ws--compact")).toBe(true);
        expect(container.querySelector("details.jhs-magnet-ws__filters-fold")).not.toBeNull();
        expect(container.querySelector('[data-tab="aggregate"]').getAttribute("aria-selected")).toBe("true");

        // Rapid burst updates from u9a9 + u3c3 + sokitty coalesce into 1 rAF call
        await vi.waitFor(() => expect(rafQueue.length).toBe(1));
        expect(rafSpy).toHaveBeenCalledTimes(1);
        rafQueue.shift()(16);
        expect(container.querySelectorAll(".magnet-result").length).toBeGreaterThanOrEqual(2);

        resolvePending([]);
        await ws.whenReady();

        // Native tab setHideLowQuality toggle (scoped to native pane)
        ws.setActiveTab("native");
        ws.setHideLowQuality(true);
        expect(container.querySelectorAll(".jhs-magnet-ws__native-pane .magnet-result")).toHaveLength(1);
        ws.dispose();
    });

    it("handles filter chip toggles, refreshCache, tab lazy-load idempotency, enableMagnetsFilter callback, immutable patchMetadata, and CIRCUIT_OPEN/timeout reasons", async () => {
        const hash1 = "1".repeat(40);
        const hash2 = "2".repeat(40);
        const hash3 = "3".repeat(40);
        const { service, torrentAdapter } = createMockMagnetService({
            search: async (id) => {
                if (id === "u9a9") {
                    return [
                        { title: "MNO-222 4K 中字", magnet: `magnet:?xt=urn:btih:${hash1}`, size: "7.0 GB", files: ["a.mp4"], seeders: 30 },
                        { title: "MNO-222 无码", magnet: `magnet:?xt=urn:btih:${hash2}`, size: "3.0 GB", seeders: 10 },
                    ];
                }
                if (id === "u3c3") {
                    const err = new Error("熔断冷却中");
                    err.code = "CIRCUIT_OPEN";
                    err.remainingSeconds = 42;
                    throw err;
                }
                if (id === "sukebei") {
                    const err = new Error("Request timeout");
                    err.code = "TIMEOUT";
                    throw err;
                }
                return [];
            },
        });
        const aggSpy = vi.spyOn(service, "aggregate");
        const onFilterLowQualityToggle = vi.fn();
        const parentScope = new LifecycleScope("parent-ws-scope");

        const container = document.createElement("div");
        document.body.append(container);
        const ws = createMagnetWorkspace({
            container,
            scope: parentScope,
            magnetService: service,
            carNum: "MNO-222",
            mode: "tabs",
            defaultTab: "native",
            enableMagnetsFilter: "yes",
            onFilterLowQualityToggle,
            nativeItems: [
                { title: "MNO-222 4K 中字", magnet: `magnet:?xt=urn:btih:${hash3}`, sourceKey: "native-javdb" },
                { title: "MNO-222 SD", magnet: `magnet:?xt=urn:btih:${"4".repeat(40)}`, sourceKey: "native-javdb" },
            ],
        });

        // enableMagnetsFilter="yes" filters native low-quality and notifies onFilterLowQualityToggle(false) upon restore
        expect(container.querySelectorAll(".jhs-magnet-ws__native-pane .magnet-result")).toHaveLength(1);
        container.querySelector('[data-action="restore-native"]').click();
        expect(container.querySelectorAll(".jhs-magnet-ws__native-pane .magnet-result")).toHaveLength(2);
        expect(onFilterLowQualityToggle).toHaveBeenCalledWith(false);

        // Switching aggregate -> native -> aggregate lazy-loads only once
        container.querySelector('[data-tab="aggregate"]').click();
        await ws.whenReady();
        expect(aggSpy).toHaveBeenCalledTimes(1);
        container.querySelector('[data-tab="native"]').click();
        container.querySelector('[data-tab="aggregate"]').click();
        await ws.whenReady();
        expect(aggSpy).toHaveBeenCalledTimes(1);

        // CIRCUIT_OPEN (42s) & timeout status/error visualization
        const errorsText = container.querySelector(".jhs-magnet-ws__source-errors").textContent;
        expect(errorsText).toContain("CIRCUIT_OPEN (42s)");
        expect(errorsText).toContain("Sukebei：TIMEOUT");
        expect(container.querySelector('.jhs-magnet-source-chip[data-source-id="sukebei"]').textContent).toContain("超时");

        // All 6 filter chips work locally with zero extra search requests
        const callsBeforeFilter = torrentAdapter.search.mock.calls.length;
        const filter4k = container.querySelector('button[data-filter="4k"]');
        const filterHasFiles = container.querySelector('button[data-filter="has-files"]');
        filter4k.click();
        filterHasFiles.click();
        expect(filter4k.getAttribute("aria-pressed")).toBe("true");
        expect(container.querySelectorAll(".jhs-magnet-ws__agg-pane .magnet-result")).toHaveLength(1);
        expect(torrentAdapter.search.mock.calls.length).toBe(callsBeforeFilter);
        filter4k.click();
        filterHasFiles.click();
        expect(container.querySelectorAll(".jhs-magnet-ws__agg-pane .magnet-result")).toHaveLength(4);

        // Site picker Escape closes menu and returns focus to trigger
        const pickerTrigger = container.querySelector('[data-role="source-picker-trigger"]');
        pickerTrigger.click();
        expect(container.querySelector('[data-role="source-picker-menu"]').hidden).toBe(false);
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        expect(container.querySelector('[data-role="source-picker-menu"]').hidden).toBe(true);

        // Refresh button calls aggregate with refreshCache: true
        container.querySelector('[data-action="refresh"]').click();
        await ws.whenReady();
        expect(aggSpy).toHaveBeenCalledTimes(2);
        expect(aggSpy.mock.calls[1][1]).toMatchObject({ refreshCache: true });

        // Immutable patchMetadata returns new snapshot without mutating previous snapshot
        const prevSnap = ws.snapshot;
        const nextSnap = ws.patchMetadata(`btih:${hash2}`, { files: ["uncensored.mp4"], fileCount: 1 });
        expect(nextSnap).not.toBe(prevSnap);
        expect(prevSnap.items.find((item) => item.key === `btih:${hash2}`)?.files).toEqual([]);

        // Disposing parent LifecycleScope disposes workspace and blocks further patchMetadata
        parentScope.dispose();
        expect(ws.disposed).toBe(true);
        expect(ws.patchMetadata(`btih:${hash1}`, { size: "9.99 GB" })).toBeNull();
    });

    it("preserves patchMetadata across in-flight onUpdate, finalSnap, and retryFailedSources, and isolates across carNum switches", async () => {
        const hashTarget = "7".repeat(40);
        const hashSecond = "8".repeat(40);
        let resolveWave2;
        let resolveSlow;
        const wave2Promise = new Promise(done => { resolveWave2 = done; });
        const slowPromise = new Promise(done => { resolveSlow = done; });
        let u3c3Count = 0;

        const { service } = createMockMagnetService({
            search: async (id, keyword) => {
                if (keyword === "NEW-999") {
                    if (id === "u9a9") {
                        return [{ title: "NEW-999 fresh", magnet: `magnet:?xt=urn:btih:${hashTarget}`, size: "1.5 GB", seeders: 10 }];
                    }
                    return [];
                }
                if (id === "u9a9") {
                    return [{ title: "PQR-333 target", magnet: `magnet:?xt=urn:btih:${hashTarget}`, size: "1.0 GB", seeders: 20 }];
                }
                if (id === "sokitty") return wave2Promise;
                if (id === "sukebei") return slowPromise;
                if (id === "u3c3") {
                    u3c3Count++;
                    if (u3c3Count === 1) throw Object.assign(new Error("timeout"), { code: "TIMEOUT" });
                    return [{ title: "PQR-333 retry hit", magnet: `magnet:?xt=urn:btih:${hashSecond}`, size: "2.0 GB", seeders: 15 }];
                }
                return [];
            },
        });

        const container = document.createElement("div");
        document.body.append(container);
        const ws = createMagnetWorkspace({
            container,
            magnetService: service,
            carNum: "PQR-333",
            mode: "aggregate-only",
        });

        // 1. First onUpdate arrives while sokitty/sukebei are still pending
        await vi.waitFor(() => expect(container.querySelectorAll(".magnet-result")).toHaveLength(1));

        // Apply patchMetadata while query is still in flight (supports numeric files count + sizeBytes)
        ws.patchMetadata(`btih:${hashTarget}`, { files: 2, sizeBytes: 4_000_000_000, size: "3.73 GiB" });
        await vi.waitFor(() => expect(container.querySelector(".magnet-info").textContent).toContain("2 个文件"));
        expect(container.querySelector(".magnet-info").textContent).toContain("3.73 GiB");

        // 2. Second in-flight onUpdate arrives; patched fields must survive
        resolveWave2([{ title: "PQR-333 second", magnet: `magnet:?xt=urn:btih:${hashSecond}`, size: "2.0 GB", seeders: 5 }]);
        await vi.waitFor(() => expect(container.querySelectorAll(".magnet-result")).toHaveLength(2));
        const findTargetRow = () => [...container.querySelectorAll(".magnet-result")].find(r => r.textContent.includes("PQR-333 target"));
        expect(findTargetRow().querySelector(".magnet-info").textContent).toContain("2 个文件");
        expect(findTargetRow().querySelector(".magnet-info").textContent).toContain("3.73 GiB");

        // 3. Slow source resolves and finalSnap lands; patched fields must still survive
        resolveSlow([]);
        await ws.whenReady();
        expect(findTargetRow().querySelector(".magnet-info").textContent).toContain("2 个文件");
        expect(findTargetRow().querySelector(".magnet-info").textContent).toContain("3.73 GiB");

        // 4. retryFailedSources completes; existing patch must survive
        container.querySelector('[data-action="retry-failed"]').click();
        await ws.whenReady();
        expect(findTargetRow().querySelector(".magnet-info").textContent).toContain("2 个文件");
        expect(findTargetRow().querySelector(".magnet-info").textContent).toContain("3.73 GiB");

        // 5. Switching to a new carNum resets patch table so old patches do not leak even for matching hash
        await ws.loadAggregate({ carNum: "NEW-999", keyword: "NEW-999" });
        const newRowInfo = container.querySelector(".magnet-info").textContent;
        expect(newRowInfo).toContain("1.5 GB");
        expect(newRowInfo).not.toContain("2 个文件");
        expect(newRowInfo).not.toContain("3.73 GiB");
        ws.dispose();
    });

    it("manages async nativeState lifecycle (loading -> empty auto-switch, error/auth-required stay on native) and clears dead source filter", async () => {
        const hashExt = "c".repeat(40);
        let u9a9ReturnsEmpty = false;
        const { service } = createMockMagnetService({
            search: async (id) => {
                if (id === "u9a9" && !u9a9ReturnsEmpty) {
                    return [{ title: "ASYNC-001 4K", magnet: `magnet:?xt=urn:btih:${hashExt}`, seeders: 20 }];
                }
                return [];
            },
        });
        const aggSpy = vi.spyOn(service, "aggregate");

        // 1. loading -> stays on native tab, aggregate tab manually clickable; ready with 0 items auto-switches
        const c1 = document.createElement("div");
        document.body.append(c1);
        const ws1 = createMagnetWorkspace({
            container: c1,
            magnetService: service,
            carNum: "ASYNC-001",
            mode: "tabs",
            defaultTab: "native",
            nativeState: { status: "loading", message: "正在抓取站内磁力" },
            nativeItems: [],
        });
        expect(ws1.activeTab).toBe("native");
        expect(c1.querySelector('[data-jhs-role="native-magnets"]')).not.toBeNull();
        expect(c1.querySelector(".jhs-magnet-ws__native-state").hidden).toBe(false);
        expect(c1.querySelector(".jhs-magnet-ws__native-state").textContent).toContain("正在加载站内磁力");
        expect(c1.querySelector('[data-tab="aggregate"]').disabled).toBe(false);
        expect(aggSpy).not.toHaveBeenCalled();

        ws1.setNativeItems([], { status: "ready" });
        await ws1.whenReady();
        expect(c1.querySelector('[data-tab="native"]').textContent).toBe("站内磁力 (0)");
        expect(ws1.activeTab).toBe("aggregate");
        expect(aggSpy).toHaveBeenCalledTimes(1);

        // If activeSourceFilter's source drops to 0 results on refresh, activeSourceFilter auto-clears to avoid deadlock
        c1.querySelector('.jhs-magnet-source-chip[data-source-id="u9a9"]').click();
        expect(ws1.activeSourceFilter).toBe("u9a9");
        u9a9ReturnsEmpty = true;
        await ws1.loadAggregate({ refreshCache: true });
        expect(ws1.activeSourceFilter).toBe("");
        expect(c1.querySelector('.jhs-magnet-source-chip[data-source-id="u9a9"]')).toBeNull();
        ws1.dispose();

        // 2. Manual tab click during loading prevents later auto-switch override
        aggSpy.mockClear();
        u9a9ReturnsEmpty = false;
        const c2 = document.createElement("div");
        document.body.append(c2);
        const ws2 = createMagnetWorkspace({
            container: c2,
            magnetService: service,
            carNum: "ASYNC-002",
            mode: "tabs",
            nativeState: { status: "loading" },
            nativeItems: [],
        });
        c2.querySelector('[data-tab="aggregate"]').click();
        await ws2.whenReady();
        c2.querySelector('[data-tab="native"]').click();
        expect(ws2.activeTab).toBe("native");
        ws2.setNativeItems([], { status: "ready" });
        expect(ws2.activeTab).toBe("native");
        ws2.dispose();

        // 3. error & auth-required never auto-switch away, show reason + action button, and allow manual switch to aggregate
        aggSpy.mockClear();
        const retryNative = vi.fn();
        const loginJavdb = vi.fn();
        const c3 = document.createElement("div");
        document.body.append(c3);
        const ws3 = createMagnetWorkspace({
            container: c3,
            magnetService: service,
            carNum: "ASYNC-003",
            mode: "tabs",
            sortMode: "date-asc",
            nativeState: { status: "error", message: "HTTP 502", actionLabel: "重试", onAction: retryNative },
            nativeItems: [],
        });
        expect(ws3.activeTab).toBe("native");
        expect(aggSpy).not.toHaveBeenCalled();
        expect(c3.querySelector(".jhs-magnet-ws__native-state").textContent).toContain("HTTP 502");
        expect(c3.querySelector('button[data-sort-group="date"]').textContent).toBe("日期 ↑");
        expect(c3.querySelector('button[data-sort-group="date"]').getAttribute("aria-pressed")).toBe("true");
        c3.querySelector('[data-action="native-state-action"]').click();
        expect(retryNative).toHaveBeenCalledTimes(1);

        ws3.setNativeState({ status: "auth-required", message: "请先登录账号", actionLabel: "登录 JavDB", onAction: loginJavdb });
        expect(ws3.activeTab).toBe("native");
        expect(c3.querySelector(".jhs-magnet-ws__native-state").textContent).toContain("请先登录账号");
        c3.querySelector('[data-action="native-state-action"]').click();
        expect(loginJavdb).toHaveBeenCalledTimes(1);

        c3.querySelector('[data-tab="aggregate"]').click();
        await ws3.whenReady();
        expect(ws3.activeTab).toBe("aggregate");
        expect(aggSpy).toHaveBeenCalledTimes(1);
        ws3.dispose();

        // 4. Legacy sortMode "date" & "size-asc" echo on 5-segment sort capsule, and autoSwitchOnEmpty: false stays on native
        aggSpy.mockClear();
        const c4 = document.createElement("div");
        document.body.append(c4);
        const ws4 = createMagnetWorkspace({
            container: c4,
            magnetService: service,
            carNum: "ASYNC-004",
            mode: "tabs",
            sortMode: "date",
            nativeState: { status: "loading" },
            nativeItems: [],
        });
        const legacyDateBtn = c4.querySelector('button[data-sort-group="date"]');
        expect(legacyDateBtn.textContent).toBe("日期 ↓");
        expect(legacyDateBtn.getAttribute("data-sort")).toBe("date-desc");
        expect(legacyDateBtn.getAttribute("aria-pressed")).toBe("true");
        legacyDateBtn.click();
        expect(ws4.sortMode).toBe("date-asc");
        expect(legacyDateBtn.textContent).toBe("日期 ↑");

        ws4.sortMode = "size-asc";
        const sizeBtn = c4.querySelector('button[data-sort-group="size"]');
        expect(sizeBtn.textContent).toBe("大小 ↑");
        expect(sizeBtn.getAttribute("aria-pressed")).toBe("true");

        ws4.setNativeItems([], { status: "ready", autoSwitchOnEmpty: false });
        expect(ws4.activeTab).toBe("native");
        expect(aggSpy).not.toHaveBeenCalled();
        ws4.dispose();
    });

    it("clears stale native rows when hiding for error/loading states and ignores detached or disposed native renders", () => {
        const { service } = createMockMagnetService();
        const container = document.createElement("div");
        const ws = createMagnetWorkspace({
            container,
            magnetService: service,
            carNum: "GUARD-001",
            mode: "tabs",
            defaultTab: "native",
            hideLowQuality: true,
            nativeItems: [
                { title: "GUARD-001 4K 中文", magnet: `magnet:?xt=urn:btih:${"1".repeat(40)}`, size: "6.0 GB", seeders: 20, tags: ["高清", "字幕"] },
                { title: "GUARD-001", magnet: `magnet:?xt=urn:btih:${"2".repeat(40)}`, size: "1.0 GB", seeders: 1 },
            ],
        });

        expect(ws.nativeFilterBar.hidden).toBe(false);
        expect(ws.nativeHost.hidden).toBe(false);
        expect(ws.nativeHost.querySelectorAll(".magnet-result")).toHaveLength(1);

        // Transitioning to error with empty items clears stale rows and hides both filter bar and host
        ws.setNativeItems([], { status: "error", message: "HTTP 502" });
        expect(ws.nativeHost.hidden).toBe(true);
        expect(ws.nativeFilterBar.hidden).toBe(true);
        expect(ws.nativeHost.querySelectorAll(".magnet-result")).toHaveLength(0);

        // Restoring items re-renders, and transitioning to loading with empty items clears stale rows again
        ws.setNativeItems([
            { title: "GUARD-001 4K 中文", magnet: `magnet:?xt=urn:btih:${"1".repeat(40)}`, size: "6.0 GB", seeders: 20, tags: ["高清", "字幕"] },
        ], { status: "ready" });
        expect(ws.nativeHost.hidden).toBe(false);
        expect(ws.nativeHost.querySelectorAll(".magnet-result")).toHaveLength(1);

        ws.setNativeItems([], { status: "loading" });
        expect(ws.nativeHost.hidden).toBe(true);
        expect(ws.nativeFilterBar.hidden).toBe(true);
        expect(ws.nativeHost.querySelectorAll(".magnet-result")).toHaveLength(0);

        // Detached nativeHost must not throw or rewrite stale view
        ws.nativeHost.remove();
        const detachedHtml = ws.nativeHost.innerHTML;
        ws.nativeItems = [
            { title: "GUARD-001 DETACHED", magnet: `magnet:?xt=urn:btih:${"3".repeat(40)}`, size: "2.0 GB", seeders: 5 },
        ];
        ws.nativeState = { status: "ready" };
        expect(() => ws._renderNative()).not.toThrow();
        expect(ws.nativeHost.innerHTML).toBe(detachedHtml);
        ws.dispose();

        // Disposed workspace _renderNative must be a no-op
        const root = document.createElement("div");
        const ws2 = createMagnetWorkspace({
            container: root,
            magnetService: service,
            carNum: "GUARD-002",
            mode: "tabs",
            defaultTab: "native",
            nativeItems: [
                { title: "GUARD-002 initial", magnet: `magnet:?xt=urn:btih:${"4".repeat(40)}`, size: "1.5 GB", seeders: 3 },
            ],
        });
        ws2.dispose();
        const disposedHtml = ws2.nativeHost.innerHTML;
        ws2.nativeItems = [
            { title: "GUARD-002 AFTER_DISPOSE", magnet: `magnet:?xt=urn:btih:${"5".repeat(40)}`, size: "3.0 GB", seeders: 8 },
        ];
        expect(() => ws2._renderNative()).not.toThrow();
        expect(ws2.nativeHost.innerHTML).toBe(disposedHtml);
    });
});


