// @ts-check
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import jqueryFactory from "jquery";
import { MagnetResultsView } from "../src/ui/detail/magnet-results.js";
import { createMagnetWorkspace } from "../src/ui/detail/magnet-workspace.js";
import { MagnetService } from "../src/services/magnet-service.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";

afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
});

/**
 * @param {string} title
 * @param {string} hashChar
 * @param {Record<string, any>} [extra]
 */
function makeMagnetRecord(title, hashChar, extra = {}) {
    const hash = hashChar.repeat(40);
    return {
        key: `btih:${hash}`,
        protocol: "magnet",
        infoHash: hash.toUpperCase(),
        magnet: `magnet:?xt=urn:btih:${hash}`,
        title,
        size: "4.0 GB",
        seeders: 10,
        date: "2026-12-10",
        ...extra,
    };
}

/**
 * @param {(id: string, kw: string, opts: any) => Promise<any[]>} [searchHandler]
 */
function createMockMagnetService(searchHandler) {
    const sources = [
        { id: "javdb", name: "JavDB", enabled: true, priority: 15, baseUrl: "https://javdb.com" },
        { id: "u9a9", name: "U9A9", enabled: true, priority: 20, baseUrl: "https://u9a9.com" },
    ];
    const torrentAdapter = {
        getSources: () => sources.filter((src) => src.id !== "javdb"),
        targetUrl: (/** @type {string} */ id, /** @type {string} */ kw) => `https://${id}.example/search?q=${encodeURIComponent(kw)}`,
        search: vi.fn(async (/** @type {string} */ id, /** @type {string} */ kw, /** @type {any} */ opts) => {
            if (searchHandler) return searchHandler(id, kw, opts);
            return [];
        }),
    };
    const javdbAdapter = {
        searchMagnets: vi.fn(async () => []),
    };
    const integrations = {
        list: (/** @type {string} */ cap) => (cap === "magnet.search" ? [{ id: "torrent-sources" }] : cap === "movie.magnets" ? [{ id: "javdb" }] : []),
        getAdapter: (/** @type {string} */ id) => (id === "torrent-sources" ? torrentAdapter : id === "javdb" ? javdbAdapter : null),
    };
    return {
        service: new MagnetService(/** @type {any} */ (integrations), {
            settings: {
                snapshot: () => ({
                    magnetFilterRules: [],
                    magnetTagRules: [],
                    magnetSortMode: "quality",
                }),
            },
        }),
        torrentAdapter,
        javdbAdapter,
    };
}

describe("MagnetResultsView.refreshExtraActions", () => {
    it("inserts, updates idempotently, and clears extra slots in place without rebuilding rows or losing state", () => {
        const container = document.createElement("div");
        document.body.append(container);

        let enabled = false;
        /** @type {Array<{ record: any, slot: HTMLElement, ctx: any }>} */
        const calls = [];
        const view = new MagnetResultsView(container, jqueryFactory, {
            showControls: false,
            renderExtraActions: (/** @type {any} */ record, /** @type {HTMLElement} */ extraSlot, /** @type {any} */ ctx) => {
                calls.push({ record, slot: extraSlot, ctx });
                if (!enabled) return;
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "jhs-btn jhs-btn--ghost jhs-btn--sm test-extra-btn";
                btn.textContent = "验车";
                extraSlot.append(btn);
            },
        });

        const recA = makeMagnetRecord("ITEM-A 4K", "a", {
            sources: [
                { sourceKey: "u9a9", label: "U9A9", size: "4.0 GB" },
                { sourceKey: "u3c3", label: "U3C3", size: "4.0 GB" },
            ],
            sourceCount: 2,
        });
        const recB = makeMagnetRecord("ITEM-B 1080P", "b");

        view.update([recA, recB], true);

        const initialRows = [...container.querySelectorAll(".magnet-result")];
        expect(initialRows).toHaveLength(2);
        expect(container.querySelectorAll(".test-extra-btn")).toHaveLength(0);

        const detailsEl = /** @type {HTMLDetailsElement} */ (initialRows[0].querySelector("details.jhs-magnet-sources"));
        detailsEl.open = true;
        container.scrollTop = 42;
        const copyBtn = /** @type {HTMLButtonElement} */ (initialRows[0].querySelector(".copy-btn"));
        copyBtn.focus();

        // 热开启：原地插入按钮，行节点与状态保持不变
        calls.length = 0;
        enabled = true;
        view.refreshExtraActions();

        const rowsAfterEnable = [...container.querySelectorAll(".magnet-result")];
        expect(rowsAfterEnable).toHaveLength(2);
        expect(rowsAfterEnable[0]).toBe(initialRows[0]);
        expect(rowsAfterEnable[1]).toBe(initialRows[1]);
        expect(container.querySelectorAll(".test-extra-btn")).toHaveLength(2);
        expect(detailsEl.open).toBe(true);
        expect(container.scrollTop).toBe(42);
        expect(document.activeElement).toBe(copyBtn);
        expect(calls).toHaveLength(2);
        expect(calls[0].slot.classList.contains("jhs-magnet-extra-slot")).toBe(true);
        expect(calls[0].ctx).toEqual({
            row: initialRows[0],
            view,
            actionRow: initialRows[0].querySelector(".magnet-copy"),
        });

        // 重复调用幂等，不产生重复按钮
        view.refreshExtraActions();
        expect(container.querySelectorAll(".test-extra-btn")).toHaveLength(2);
        expect(rowsAfterEnable[0].querySelectorAll(".test-extra-btn")).toHaveLength(1);

        // 热关闭：清空槽位无残留，行节点仍不变
        enabled = false;
        view.refreshExtraActions();
        expect(container.querySelectorAll(".test-extra-btn")).toHaveLength(0);
        expect(container.querySelectorAll(".jhs-magnet-extra-slot")[0].childNodes).toHaveLength(0);
        expect(container.querySelectorAll(".magnet-result")[0]).toBe(initialRows[0]);

        view.dispose();
    });

    it("refreshes only surviving rows after updates and is safe when renderExtraActions is omitted or view is disposed", () => {
        const container = document.createElement("div");
        document.body.append(container);

        /** @type {string[]} */
        const visited = [];
        const withCallback = new MagnetResultsView(container, jqueryFactory, {
            showControls: false,
            renderExtraActions: (/** @type {any} */ record) => {
                visited.push(record.title);
            },
        });

        const recA = makeMagnetRecord("SURVIVE-A", "1");
        const recB = makeMagnetRecord("REMOVED-B", "2");
        withCallback.update([recA, recB], true);

        // 更新后移除 recB，仅保留 recA
        withCallback.update([recA], true);
        visited.length = 0;
        withCallback.refreshExtraActions();
        expect(visited).toEqual(["SURVIVE-A"]);

        // 销毁后调用无副作用且不触发回调
        visited.length = 0;
        withCallback.dispose();
        expect(() => withCallback.refreshExtraActions()).not.toThrow();
        expect(visited).toEqual([]);

        // 未传 renderExtraActions 时安全清空槽位且不抛错
        const plainContainer = document.createElement("div");
        document.body.append(plainContainer);
        const withoutCallback = new MagnetResultsView(plainContainer, jqueryFactory, {
            showControls: false,
        });
        withoutCallback.update([recA], true);
        const slot = /** @type {HTMLElement} */ (plainContainer.querySelector(".jhs-magnet-extra-slot"));
        slot.append(document.createElement("span"));
        expect(() => withoutCallback.refreshExtraActions()).not.toThrow();
        expect(slot.childNodes).toHaveLength(0);
        withoutCallback.dispose();
    });
});

describe("MagnetWorkspace.refreshExtraActions", () => {
    it("hot-refreshes both native and aggregate tabs without rebuilding rows or refetching sources", async () => {
        let enabled = false;
        const { service, torrentAdapter } = createMockMagnetService(async (id) => {
            if (id === "u9a9") return [makeMagnetRecord("AGG-ITEM 4K", "c")];
            return [];
        });
        const aggSpy = vi.spyOn(service, "aggregate");
        const container = document.createElement("div");
        document.body.append(container);
        const scope = new LifecycleScope("ws-extra-refresh-tabs");

        const ws = createMagnetWorkspace({
            container,
            scope,
            magnetService: service,
            carNum: "EXTRA-001",
            mode: "tabs",
            defaultTab: "native",
            nativeItems: [makeMagnetRecord("NATIVE-ITEM 1080P", "d", { sourceKey: "native-javdb" })],
            renderExtraActions: (/** @type {any} */ record, /** @type {HTMLElement} */ extraSlot) => {
                if (!enabled) return;
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "jhs-btn jhs-btn--ghost jhs-btn--sm test-ws-extra-btn";
                btn.setAttribute("data-title", record.title);
                btn.textContent = "验车";
                extraSlot.append(btn);
            },
        });

        // 切至聚合页签触发首次加载
        const aggTab = /** @type {HTMLButtonElement} */ (container.querySelector('[data-tab="aggregate"]'));
        const nativeTab = /** @type {HTMLButtonElement} */ (container.querySelector('[data-tab="native"]'));
        aggTab.click();
        await ws.whenReady();

        expect(aggSpy).toHaveBeenCalledTimes(1);
        const searchCallsAfterLoad = torrentAdapter.search.mock.calls.length;

        const nativeRowsBefore = [...container.querySelectorAll(".jhs-magnet-ws__native-pane .magnet-result")];
        const aggRowsBefore = [...container.querySelectorAll(".jhs-magnet-ws__agg-pane .magnet-result")];
        expect(nativeRowsBefore).toHaveLength(1);
        expect(aggRowsBefore).toHaveLength(2);
        expect(container.querySelectorAll(".test-ws-extra-btn")).toHaveLength(0);

        // 停留在聚合页签热开启：两个页签所有存活行同时挂载按钮，行节点不变，零新增请求
        enabled = true;
        ws.refreshExtraActions();

        expect(container.querySelectorAll(".jhs-magnet-ws__agg-pane .test-ws-extra-btn")).toHaveLength(aggRowsBefore.length);
        expect(container.querySelectorAll(".jhs-magnet-ws__native-pane .test-ws-extra-btn")).toHaveLength(nativeRowsBefore.length);
        const aggRowsAfter = [...container.querySelectorAll(".jhs-magnet-ws__agg-pane .magnet-result")];
        const nativeRowsAfter = [...container.querySelectorAll(".jhs-magnet-ws__native-pane .magnet-result")];
        expect(aggRowsAfter.length).toBe(aggRowsBefore.length);
        expect(nativeRowsAfter.length).toBe(nativeRowsBefore.length);
        aggRowsAfter.forEach((row, idx) => expect(row).toBe(aggRowsBefore[idx]));
        nativeRowsAfter.forEach((row, idx) => expect(row).toBe(nativeRowsBefore[idx]));
        expect(aggSpy).toHaveBeenCalledTimes(1);
        expect(torrentAdapter.search.mock.calls.length).toBe(searchCallsAfterLoad);

        // 切回站内页签立即可见且零重拉
        nativeTab.click();
        expect(nativeRowsBefore[0].querySelector(".test-ws-extra-btn")?.getAttribute("data-title")).toBe("NATIVE-ITEM 1080P");
        expect(aggSpy).toHaveBeenCalledTimes(1);

        // 热关闭：两个页签同时卸载，零残留、零新增请求
        enabled = false;
        ws.refreshExtraActions();
        expect(container.querySelectorAll(".test-ws-extra-btn")).toHaveLength(0);
        expect(aggSpy).toHaveBeenCalledTimes(1);
        expect(torrentAdapter.search.mock.calls.length).toBe(searchCallsAfterLoad);

        scope.dispose();
        expect(() => ws.refreshExtraActions()).not.toThrow();
    });

    it("works safely in aggregate-only mode where nativeView is absent", async () => {
        let enabled = false;
        const { service, torrentAdapter } = createMockMagnetService(async (id) => {
            if (id === "u9a9") return [makeMagnetRecord("ONLY-AGG", "e")];
            return [];
        });
        const container = document.createElement("div");
        document.body.append(container);

        const ws = createMagnetWorkspace({
            container,
            magnetService: service,
            carNum: "ONLY-001",
            mode: "aggregate-only",
            renderExtraActions: (/** @type {any} */ _record, /** @type {HTMLElement} */ extraSlot) => {
                if (!enabled) return;
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "test-only-extra-btn";
                btn.textContent = "验车";
                extraSlot.append(btn);
            },
        });

        await ws.whenReady();
        const searchCalls = torrentAdapter.search.mock.calls.length;
        expect(container.querySelectorAll(".test-only-extra-btn")).toHaveLength(0);

        enabled = true;
        ws.refreshExtraActions();
        expect(container.querySelectorAll(".test-only-extra-btn")).toHaveLength(1);
        expect(torrentAdapter.search.mock.calls.length).toBe(searchCalls);

        ws.dispose();
    });
});
