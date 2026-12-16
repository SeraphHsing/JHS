// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { DetailPageActionsController } from "../src/features/detail/detail-page-actions-controller.js";
import { parseXunleiSubtitles } from "../src/integrations/xunlei/parser.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";

afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ""; });

it("gives the subtitle table writable rows without changing frozen integration records", async () => {
    const results = parseXunleiSubtitles({ data: [{ name: "Chinese subtitle", ext: "srt", url: "https://subtitle.example/test.srt" }] });
    const original = { ...results[0] }, close = vi.fn(), open = vi.fn();
    const table = vi.fn(function (_target, options) { this.options = options; this.destroy = vi.fn(); });
    vi.stubGlobal("Tabulator", table);
    const controller = new DetailPageActionsController({
        hostAdapter: { document }, scope: new LifecycleScope("subtitle-test"), dialog: { open }, subtitle: { search: vi.fn(async () => results) },
        ui: { loading: () => ({ close }), getResponsiveArea: area => area, setupEscClose: vi.fn() },
        notifications: { error: vi.fn() }, diagnostics: { recordError: vi.fn() },
    });

    await controller.searchXunLeiSubtitle("ABC-123");
    const root = document.createElement("div"); root.innerHTML = open.mock.calls[0][0].content;
    open.mock.calls[0][0].success(root, 1);
    const rows = table.mock.calls[0][1].data;

    expect(rows).toEqual(results);
    expect(rows).not.toBe(results);
    expect(rows[0]).not.toBe(results[0]);
    rows[0].name = "Table-local name";
    expect(rows[0].name).toBe("Table-local name");
    expect(results[0]).toEqual(original);
    expect(Object.isFrozen(results)).toBe(true);
    expect(Object.isFrozen(results[0])).toBe(true);
    expect(close).toHaveBeenCalledOnce();
});

it("formats bare 40-char hex hash names safely in columns[0].formatter and applies language-aware download filenames", async () => {
    const hashA = "a".repeat(40);
    const hashB = "b".repeat(40);
    const results = parseXunleiSubtitles({
        data: [
            { name: `[简体] ${hashA}.chs.srt`, ext: "srt", language: "zh", url: "https://subtitle.example/1.srt" },
            { name: hashB, ext: "srt", url: "https://subtitle.example/2.srt" },
            { name: "ABC-123 <script>alert(1)</script>", ext: "ass", url: "https://subtitle.example/3.ass" },
        ],
    });
    const open = vi.fn(), downloadUi = vi.fn();
    const table = vi.fn(function (_target, options) { this.options = options; this.destroy = vi.fn(); });
    vi.stubGlobal("Tabulator", table);
    const scope = new LifecycleScope("subtitle-hash-test");
    const controller = new DetailPageActionsController({
        hostAdapter: { document },
        scope,
        dialog: { open, close: vi.fn() },
        subtitle: { search: vi.fn(async () => results), download: vi.fn(async () => "subtitle body") },
        ui: { loading: () => ({ close: vi.fn() }), getResponsiveArea: area => area, setupEscClose: vi.fn(), download: downloadUi },
        notifications: { error: vi.fn() },
        diagnostics: { recordError: vi.fn() },
    });

    await controller.searchXunLeiSubtitle("ABC-123");
    const root = document.createElement("div");
    root.innerHTML = open.mock.calls[0][0].content;
    open.mock.calls[0][0].success(root, 1);

    const options = table.mock.calls[0][1];
    expect(options.data).toEqual(results);
    const nameColumn = options.columns[0];
    const actionColumn = options.columns[2];
    expect(typeof nameColumn.formatter).toBe("function");

    const renderedTitles = options.data.map(row => nameColumn.formatter({ getData: () => row, getValue: () => row.name }));
    expect(renderedTitles[0]).toBe("ABC-123 字幕 #1");
    expect(renderedTitles[1]).toBe("ABC-123 字幕 #2");
    expect(renderedTitles[2]).toBe("ABC-123 &lt;script&gt;alert(1)&lt;/script&gt;");
    expect(renderedTitles.join("\n")).not.toContain(hashA);
    expect(renderedTitles.join("\n")).not.toContain(hashB);

    const renderActionCell = (row) => {
        const cellEl = document.createElement("div");
        const callbacks = [];
        cellEl.innerHTML = actionColumn.formatter({ getData: () => row, getElement: () => cellEl }, {}, cb => callbacks.push(cb));
        callbacks.forEach(cb => cb());
        return cellEl;
    };

    const firstCell = renderActionCell(options.data[0]);
    firstCell.querySelector(".subtitle-download-btn").click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(downloadUi).toHaveBeenLastCalledWith("subtitle body", "ABC-123.zh.srt");

    const secondCell = renderActionCell(options.data[1]);
    secondCell.querySelector(".subtitle-download-btn").click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(downloadUi).toHaveBeenLastCalledWith("subtitle body", "ABC-123.srt");

    scope.dispose();
});
