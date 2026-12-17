import { webcrypto } from "node:crypto";
import { JSDOM } from "jsdom";
import jqueryFactory from "jquery";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MagnetHubController } from "../src/features/external-bridge/magnet-hub-controller.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { MagnetResultsView } from "../src/ui/detail/magnet-results.js";

const windows = [];
const scopes = [];
afterEach(() => {
    scopes.splice(0).forEach((scope) => scope.dispose());
    windows.splice(0).forEach((window) => window.close());
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const magnet = (title = "FC2-1234567 sample", hash = "1".repeat(40)) => ({
    title,
    magnet: `magnet:?xt=urn:btih:${hash}`,
    source: "sukebei",
    seeders: 3,
});
const ed2k = (title = "FC2-1234567 ed2k", hash = "a".repeat(32), sizeBytes = 1024 ** 3) => ({
    title,
    magnet: `ed2k://|file|${encodeURIComponent(title)}.mp4|${sizeBytes}|${hash}|/`,
    source: "javdb",
});

function deferred() {
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    return { promise, resolve };
}

function setup(searches, { remembered, filters = [], settings = null, submissionReceipts = null, events = null } = {}) {
    const dom = new JSDOM('<main id="movie"></main>', { url: "https://javdb.com/" });
    Object.defineProperty(dom.window, "crypto", { value: webcrypto });
    dom.window.TextEncoder = TextEncoder;
    windows.push(dom.window);
    vi.stubGlobal("document", dom.window.document);
    const $ = jqueryFactory(dom.window);
    const setLocal = vi.fn();
    const clipboard = { copyText: vi.fn(async () => true) };
    const sources = Object.entries(searches).map(([id]) => ({
        id,
        name: id === "sukebei" ? "Sukebei" : id.toUpperCase(),
        enabled: true,
        baseUrl: `https://${id}.example`,
    }));
    const scope = new LifecycleScope("magnet-test");
    scopes.push(scope);
    const controller = new MagnetHubController({
        storage: { getLocal: () => remembered, setLocal },
        http: {},
        scope,
        site: "other",
        jquery: $,
        clipboard,
        settings,
        submissionReceipts,
        events,
        resourceSettings: {
            getBuiltInSources: async () => [],
            getMagnetSources: async () => [],
            getMagnetTagRules: async () => [],
            getMagnetFilterRules: async () => filters,
        },
        magnet: {
            getBuiltInSources: () => sources,
            searchSource: (id, keyword, ctx) => searches[id](keyword, ctx),
            getSourceTargetUrl: (id, keyword) => `https://${id}.example/?q=${keyword}`,
        },
        diagnostics: { recordError: vi.fn() },
        document: dom.window.document,
        window: dom.window,
    });
    const root = $("#movie");
    const open = async (options = {}) => {
        const hub = await controller.createMagnetHub({ movieContext: { carNum: "FC2-1234567" }, root }, options);
        root.append(hub);
        return hub;
    };
    return { $, dom, root, controller, open, setLocal, clipboard };
}

const settled = async (hub) => {
    const ws = hub.data("jhsMagnetWorkspace");
    if (ws) await ws.whenReady();
};

describe("magnet source results and recovery", () => {
    it("keeps successful results, names failures and retries only failed sources", async () => {
        const success = vi.fn(async () => [magnet()]);
        const failed = vi.fn()
            .mockRejectedValueOnce(new Error("offline"))
            .mockResolvedValue([magnet("duplicate"), magnet("second", "2".repeat(40))]);
        const { open } = setup({ u9a9: success, sukebei: failed });
        const hub = await open();
        await settled(hub);

        expect(hub.find(".magnet-result")).toHaveLength(1);
        expect(hub.find('[data-action="toggle-hidden"]').prop("hidden")).toBe(true);
        expect(hub.find('[data-action="retry-failed"]').prop("hidden")).toBe(false);
        expect(hub.find(".jhs-magnet-ws__source-errors").text()).toContain("Sukebei");
        hub.find('[data-action="retry-failed"]').trigger("click");
        await settled(hub);

        expect(success).toHaveBeenCalledOnce();
        expect(failed).toHaveBeenCalledTimes(2);
        expect(hub.find(".magnet-result")).toHaveLength(2);
        expect(hub.find(".jhs-magnet-ws__source-errors").prop("hidden")).toBe(true);
        expect(hub.find('[data-action="retry-failed"]').prop("hidden")).toBe(true);
    });

    it("distinguishes complete failure from partial empty results", async () => {
        const failed = async () => { throw new Error("offline"); };
        const complete = await setup({ sukebei: failed, u9a9: failed }).open();
        await settled(complete);
        expect(complete.find(".jhs-magnet-ws__source-errors").text()).toContain("Sukebei");
        expect(complete.find(".jhs-magnet-ws__source-errors").text()).toContain("U9A9");
        expect(complete.find(".jhs-magnet-ws__stats").text()).toContain("0 条");
        expect(complete.find(".jhs-magnet-ws__stats").text()).toContain("2/2 站");

        const partial = await setup({ sukebei: failed, u9a9: async () => [] }).open();
        await settled(partial);
        expect(partial.find(".jhs-magnet-ws__source-errors").text()).toContain("Sukebei");
        expect(partial.find('.jhs-magnet-source-chip[data-source-id="sukebei"]')).toHaveLength(1);
        // Q3: zero-result source chip is hidden while still available in source picker
        expect(partial.find('.jhs-magnet-source-chip[data-source-id="u9a9"]')).toHaveLength(0);
        expect(partial.find('[data-role="source-picker-menu"] input[value="u9a9"]')).toHaveLength(1);
    });

    it("shows empty and rule-filtered states separately and allows revealing filtered rows", async () => {
        const empty = await setup({ sukebei: async () => [] }).open();
        await settled(empty);
        expect(empty.text()).toContain("未找到匹配磁力资源");
        expect(empty.find(".jhs-magnet-ws__source-errors").prop("hidden")).toBe(true);
        expect(empty.find('[data-action="toggle-hidden"]').prop("hidden")).toBe(true);

        const filtered = await setup(
            { sukebei: async () => [magnet()] },
            { filters: [{ enabled: true, pattern: "sample", action: "hide", target: "title" }] },
        ).open();
        await settled(filtered);
        expect(filtered.find(".magnet-result")).toHaveLength(0);
        expect(filtered.find('[data-action="toggle-hidden"]').prop("hidden")).toBe(false);
        expect(filtered.find('[data-action="toggle-hidden"]').text()).toContain("显示被过滤项 (1)");
        filtered.find('[data-action="toggle-hidden"]').trigger("click");
        expect(filtered.find(".magnet-result")).toHaveLength(1);
    });

    it("retries a single failed source and retains the source preference", async () => {
        const search = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue([magnet()]);
        const { open, setLocal } = setup({ sukebei: search }, { remembered: "sukebei" });
        const hub = await open();
        await settled(hub);

        expect(hub.find('[data-action="retry-failed"]').prop("disabled")).toBe(false);
        hub.find('[data-action="retry-failed"]').trigger("click");
        await settled(hub);
        expect(hub.find(".magnet-result")).toHaveLength(1);
        expect(setLocal).not.toHaveBeenCalled();
    });

    it("opens all external sources from the shortcut without saving a new preference or repeating a pending query", async () => {
        const wait = deferred();
        const search = vi.fn(() => wait.promise);
        const { open, setLocal } = setup({ sukebei: search }, { remembered: "sukebei" });
        const hub = await open({ initialEngineId: "all", requireExternal: true });

        hub.data("jhsOpenExternalMagnets")();
        hub.data("jhsOpenExternalMagnets")();
        expect(search).toHaveBeenCalledOnce();
        expect(setLocal).not.toHaveBeenCalled();
        wait.resolve([]);
        await settled(hub);
    });

    it("reports disabled external sources without requesting native-only results", async () => {
        const native = vi.fn(async () => []);
        const { open } = setup({ "native-test": native });
        const hub = await open({ initialEngineId: "all", requireExternal: true });
        expect(hub.text()).toContain("第三方磁力来源未启用");
        expect(native).not.toHaveBeenCalled();
    });

    it("shows disabled-source guidance even when a native-only panel was already opened", async () => {
        const native = vi.fn(async () => []);
        const { open } = setup({ "native-test": native });
        const hub = await open();
        await settled(hub);
        const callsBefore = native.mock.calls.length;
        expect(callsBefore).toBeGreaterThanOrEqual(1);
        hub.data("jhsOpenExternalMagnets")();
        expect(hub.text()).toContain("第三方磁力来源未启用");
        expect(native).toHaveBeenCalledTimes(callsBefore);
    });

    it("does not duplicate a failed-source retry while it is pending", async () => {
        const wait = deferred();
        const search = vi.fn().mockRejectedValueOnce(new Error("offline")).mockImplementation(() => wait.promise);
        const { open } = setup({ sukebei: search });
        const hub = await open();
        await settled(hub);

        const retry = hub.find('[data-action="retry-failed"]');
        retry.trigger("click");
        retry.trigger("click");
        expect(search).toHaveBeenCalledTimes(2);
        wait.resolve([magnet()]);
        await settled(hub);
        expect(hub.find(".magnet-result")).toHaveLength(1);
    });

    it("ignores responses after source selection changes and after the owner closes", async () => {
        const old = deferred();
        const { dom, open } = setup(
            { sukebei: () => old.promise, u9a9: async () => [magnet("new selection")] },
            { remembered: "sukebei" },
        );
        const hub = await open();
        const sukebeiBox = hub.find('[data-role="source-picker-menu"] input[value="sukebei"]')[0];
        const u9a9Box = hub.find('[data-role="source-picker-menu"] input[value="u9a9"]')[0];
        sukebeiBox.checked = false;
        sukebeiBox.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
        u9a9Box.checked = true;
        u9a9Box.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
        await settled(hub);
        old.resolve([magnet("stale selection")]);
        await Promise.resolve();
        await Promise.resolve();
        expect(hub.text()).toContain("new selection");
        expect(hub.text()).not.toContain("stale selection");

        const late = deferred();
        let active = true;
        const closing = await setup({ sukebei: () => late.promise }).open({ isActive: () => active });
        const before = closing.html();
        active = false;
        late.resolve([magnet("closed")]);
        await vi.waitFor(() => expect(closing.html()).toBe(before));
        await new Promise((done) => setTimeout(done, 10));
        expect(closing.html()).toBe(before);
    });

    it("keeps sort and filter state across source changes and refreshes", async () => {
        const search = vi.fn(async () => [magnet("4K Sample")]);
        const { open } = setup({ sukebei: search, u9a9: async () => [] }, { remembered: "sukebei" });
        const hub = await open();
        await settled(hub);

        hub.find('[data-sort="date-desc"]').trigger("click");
        hub.find('[data-filter="4k"]').trigger("click");
        hub.find('[data-role="source-picker-menu"] input[value="u9a9"]').prop("checked", true).trigger("change");
        await settled(hub);

        expect(hub.find('[data-sort="date-desc"]').attr("aria-pressed")).toBe("true");
        expect(hub.find('[data-filter="4k"]').attr("aria-pressed")).toBe("true");
        expect(hub.find(".magnet-result")).toHaveLength(1);

        hub.find('[data-sort-group="date"]').trigger("click");
        expect(hub.find('[data-sort="date-asc"]').attr("aria-pressed")).toBe("true");
        expect(hub.find('[data-sort-group="date"]').text()).toBe("日期 ↑");
    });

    it("keeps independent reports for multiple panels", async () => {
        const first = deferred();
        const second = deferred();
        const search = vi.fn().mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
        const { open } = setup({ sukebei: search });
        const a = await open();
        const b = await open();
        second.resolve([magnet("second panel")]);
        await settled(b);
        first.resolve([]);
        await settled(a);
        expect(a.text()).toContain("未找到匹配磁力资源");
        expect(b.text()).toContain("second panel");
    });

    it("binds copy actions once across repeated MagnetResultsView updates", async () => {
        vi.useFakeTimers();
        const { $, dom, root, clipboard } = setup({ sukebei: async () => [] });
        const panel = $("<div></div>").appendTo(root);
        const view = new MagnetResultsView(panel, $, {
            onCopy: (rec) => clipboard.copyText("磁力链接", rec.magnet),
        });
        for (let i = 0; i < 3; i++) view.update([magnet()], true);
        const button = panel.find(".copy-btn");
        const label = button.text();
        button[0].dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
        await Promise.resolve();
        expect(clipboard.copyText).toHaveBeenCalledOnce();
        expect(button.text()).toBe("已复制");
        await vi.advanceTimersByTimeAsync(1900);
        expect(button.text()).toBe(label);
        button[0].dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
        await Promise.resolve();
        expect(clipboard.copyText).toHaveBeenCalledTimes(2);
        view.dispose();
        expect(vi.getTimerCount()).toBe(0);
    });

    it("supports ed2k:// badges/copy, persists magnetHubSelectedEngine & magnetSortMode, and displays submissionReceipts badges", async () => {
        const ed2kItem = ed2k("FC2-1234567 中文版", "b".repeat(32));
        const store = new Map();
        const digestBuf = await webcrypto.subtle.digest("SHA-256", new TextEncoder().encode(ed2kItem.magnet));
        const hex = Array.from(new Uint8Array(digestBuf), (b) => b.toString(16).padStart(2, "0")).join("");
        store.set(`jhs_offline_receipt_v1:${hex}`, JSON.stringify({ state: "submitted", at: Date.now() }));

        const settingsTarget = new EventTarget();
        const settingsState = { magnetSortMode: "quality", magnetHubSelectedEngine: "javdb" };
        const settings = Object.assign(settingsTarget, {
            snapshot: () => ({ ...settingsState }),
            set: vi.fn(async (k, v) => { settingsState[k] = v; }),
        });
        const events = {
            listeners: new Map(),
            on(type, fn) {
                if (!this.listeners.has(type)) this.listeners.set(type, new Set());
                this.listeners.get(type).add(fn);
                return () => this.listeners.get(type)?.delete(fn);
            },
            emit(type, payload) {
                for (const fn of this.listeners.get(type) ?? []) fn(payload);
            },
        };
        const submissionReceipts = {
            read: vi.fn(async (key) => (store.has(key) ? JSON.parse(store.get(key)) : null)),
        };

        const { dom, open, clipboard } = setup(
            { javdb: async () => [ed2kItem], u9a9: async () => [magnet("U9A9 magnet")] },
            { settings, submissionReceipts, events },
        );
        const hub = await open();
        await settled(hub);

        await vi.waitFor(() => expect(hub.find(".jhs-magnet-receipt").text()).toContain("已离线"));
        expect(hub.find(".magnet-result").text()).toContain("ED2K");

        hub.find(".copy-btn")[0].dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
        await Promise.resolve();
        expect(clipboard.copyText).toHaveBeenCalledWith("磁力链接", ed2kItem.magnet);

        hub.find('[data-sort="sources"]').trigger("click");
        expect(settings.set).toHaveBeenCalledWith("magnetSortMode", "sources");

        const u9a9Input = hub.find('[data-role="source-picker-menu"] input[value="u9a9"]')[0];
        u9a9Input.checked = true;
        u9a9Input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
        await settled(hub);
        expect(settings.set).toHaveBeenCalledWith("magnetHubSelectedEngine", "all");

        const secondMagnet = magnet("U9A9 magnet");
        events.emit("offline-receipt-updated", {
            resource: secondMagnet.magnet,
            normalizedKey: `btih:${"1".repeat(40)}`,
        });
        await vi.waitFor(() => expect(hub.find(".jhs-magnet-receipt")).toHaveLength(2));
    });
});

describe("progressive magnet results", () => {
    it("renders a fast source before the slow source completes and retains focused actions", async () => {
        const slow = deferred();
        const { open } = setup({ u9a9: async () => [magnet("fast")], sukebei: () => slow.promise });
        const hub = await open();
        await vi.waitFor(() => expect(hub.find(".magnet-result")).toHaveLength(1));
        expect(hub.data("jhsMagnetWorkspace").queryPending).toBe(true);
        expect(hub.find('.jhs-magnet-source-chip[data-source-id="sukebei"]').text()).toContain("Sukebei 查询中");
        const button = hub.find(".copy-btn")[0];
        button.focus();
        slow.resolve([magnet("slow", "2".repeat(40))]);
        await settled(hub);
        expect(hub.find(".magnet-result")).toHaveLength(2);
        expect(hub.find(".copy-btn")[0]).toBe(button);
        expect(document.activeElement).toBe(button);
        expect(hub.find('.jhs-magnet-source-chip[data-source-id="sukebei"]').text()).toContain("Sukebei 1");
    });

    it("preserves filters during progressive updates and retry", async () => {
        const slow = deferred();
        const { open } = setup({ u9a9: async () => [magnet("4K fast")], sukebei: () => slow.promise });
        const hub = await open();
        await vi.waitFor(() => expect(hub.find(".magnet-result")).toHaveLength(1));
        hub.find('[data-filter="4k"]').trigger("click");
        slow.resolve([magnet("1080p slow", "2".repeat(40))]);
        await settled(hub);
        expect(hub.find(".magnet-result")).toHaveLength(1);
        expect(hub.find('[data-filter="4k"]').attr("aria-pressed")).toBe("true");
    });

    it("aborts the previous query scope when changing sources", async () => {
        const slow = deferred();
        const { dom, open } = setup(
            { sukebei: (_kw, ctx) => { slow.scope = ctx.scope; return slow.promise; }, u9a9: async () => [] },
            { remembered: "sukebei" },
        );
        const hub = await open();
        await vi.waitFor(() => expect(slow.scope).toBeDefined());
        const firstScope = slow.scope;
        const sukebeiInput = hub.find('[data-role="source-picker-menu"] input[value="sukebei"]')[0];
        const u9a9Input = hub.find('[data-role="source-picker-menu"] input[value="u9a9"]')[0];
        sukebeiInput.checked = false;
        sukebeiInput.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
        u9a9Input.checked = true;
        u9a9Input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
        await settled(hub);
        expect(firstScope.disposed).toBe(true);
        slow.resolve([magnet("late")]);
        await new Promise((done) => setTimeout(done, 10));
        expect(hub.text()).not.toContain("late");
    });
});

it("toggles offline actions in existing magnet rows without refreshing results or filters", async () => {
    const source = vi.fn(async () => [magnet()]);
    const owner = new LifecycleScope("magnet-dialog");
    const settings = new EventTarget();
    scopes.push(owner);
    const { controller, open } = setup({ sukebei: source }, { settings });
    const cloud = { enable123Offline: false, enable115Offline: false };
    controller.resourceSettings.getCloudSettings = () => cloud;
    const send = (key) => settings.dispatchEvent(new CustomEvent("settings.changed", { detail: { names: [key] } }));

    const hub = await open({ scope: owner });
    await settled(hub);
    const button = hub.find(".jhs-offline-btn")[0];
    expect(button.hidden).toBe(true);

    cloud.enable115Offline = true;
    send("enable115Offline");
    expect(button.hidden).toBe(false);

    cloud.enable123Offline = true;
    cloud.enable115Offline = false;
    send("enable123Offline");
    expect(button.hidden).toBe(false);

    cloud.enable123Offline = false;
    send("enable123Offline");
    expect(button.hidden).toBe(true);

    owner.dispose();
    cloud.enable115Offline = true;
    send("enable115Offline");
    expect(button.hidden).toBe(true);
    expect(source).toHaveBeenCalledOnce();
});

it("silently degrades when submissionReceipts.read rejects without blocking results", async () => {
    const submissionReceipts = {
        read: vi.fn(async () => { throw new Error("storage unavailable"); }),
    };
    const { controller, open } = setup({ sukebei: async () => [magnet("Safe Result")] }, { submissionReceipts });
    const hub = await open();
    await settled(hub);

    await vi.waitFor(() => expect(submissionReceipts.read).toHaveBeenCalled());
    expect(hub.find(".magnet-result")).toHaveLength(1);
    expect(hub.find(".jhs-magnet-receipt")).toHaveLength(0);
    expect(controller.diagnostics.recordError).not.toHaveBeenCalled();
});
