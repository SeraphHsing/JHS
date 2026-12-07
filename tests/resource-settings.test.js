import { BUILT_IN_MAGNET_SOURCES, ResourceSettingsService, buildCustomMagnetSource, parseBooleanSetting, validateRule } from "../src/services/resource-settings-service.js";
import { SettingsService } from "../src/services/settings-service.js";
import { SettingsRegistry } from "../src/app/settings-registry.js";
import { registerDefaultSettings } from "../src/app/settings-catalog.js";
import { FullSettingsSession } from "../src/ui/settings/full-settings-session.js";
import { openOne115Subdialog } from "../src/ui/settings/one115-subdialogs.js";
import { renderCloudSettings, renderResourceSettings } from "../src/features/settings/resource-settings-controller.js";
import { JSDOM } from "jsdom";
import jquery from "jquery";
import { describe, expect, it, vi } from "vitest";

async function load(initial = {}) {
    const values = new Map(Object.entries(initial));
    const storage = {
        get: async () => Object.fromEntries(values),
        set: vi.fn(async (_key, snapshot) => {
            values.clear();
            for (const [key, value] of Object.entries(snapshot)) values.set(key, value);
        }),
    };
    const settings = new SettingsService(storage);
    await settings.load();
    return { settings, storage, values, instance: new ResourceSettingsService(settings) };
}
const form = { name: "我的来源", enabled: true, priority: 80, searchUrlTemplate: "https://example.com/search?q={keyword}", targetUrlTemplate: "https://example.com/search?q={keyword}", parserType: "json", resultsPath: "data.items", titlePath: "title", magnetPath: "magnet" };

describe("resource settings service", () => {
    it("builds custom source config and preserves id when edited", () => { const added = buildCustomMagnetSource(form); expect(added.parserType).toBe("json"); expect(added.resultsPath).toBe("data.items"); expect(buildCustomMagnetSource({ ...form, name: "编辑后" }, added).id).toBe(added.id); });
    it("rejects invalid source URL and invalid regex", () => { expect(() => buildCustomMagnetSource({ ...form, searchUrlTemplate: "http://bad.test/{keyword}" })).toThrow(); expect(() => validateRule({ name: "坏规则", type: "regex", pattern: "[" })).toThrow("正则表达式无效"); });
    it("adds edits and deletes tag and filter rules through compatible keys", async () => { const { instance, values } = await load(); const tag = { id: "t", name: "4K", type: "contains", pattern: "2160p", enabled: true, weight: 20 }, filter = { id: "f", name: "广告", type: "contains", pattern: "广告", enabled: true, action: "hide" }; await instance.saveMagnetTagRules([tag]); await instance.saveMagnetFilterRules([filter]); expect(JSON.parse(values.get("magnetTagRules"))[0].name).toBe("4K"); tag.weight = 10; await instance.saveMagnetTagRules([tag]); expect(JSON.parse(values.get("magnetTagRules"))[0].weight).toBe(10); await instance.saveMagnetFilterRules([]); expect(values.get("magnetFilterRules")).toBe("[]"); });
    it("built-in sources have no delete capability in their model", () => { expect(BUILT_IN_MAGNET_SOURCES.every(source => !("delete" in source))).toBe(true); });
    it.each([ "ask", "123", "115" ])("persists cloud switches and provider mode %s", async providerMode => {
        const { instance, values } = await load();
        await instance.saveCloudSettings({ enable123Offline: false, enable115Offline: false, enable115Match: false, enable115LoginRedirect: false, providerMode, concurrency: 4, cacheMinutes: 60 });
        expect(values.get("enable123Offline")).toBe(false);
        expect(values.get("enable115Offline")).toBe(false);
        expect(values.get("offlineProviderMode")).toBe(providerMode);
        expect((await instance.getCloudSettings()).providerMode).toBe(providerMode);
    });
    it("invalid advanced JSON cannot corrupt existing settings", async () => { const existing = JSON.stringify([{ id: "old" }]), { instance, values, storage } = await load({ customMagnetSources: existing }); await expect(instance.importConfig("{bad json")).rejects.toThrow("配置格式错误"); expect(values.get("customMagnetSources")).toBe(existing); expect(storage.set).not.toHaveBeenCalled(); });
});

describe("resource settings import", () => {
    it("keeps omitted advanced import fields", async () => { const { instance, values } = await load(); values.set("customMagnetSources", JSON.stringify([{ id: "keep" }])); await instance.importConfig(JSON.stringify({ magnetTagRules: [] })); expect(values.get("customMagnetSources")).toBe(JSON.stringify([{ id: "keep" }])); });
});

it("leaves built-in sources in place and deletes custom ones only after confirmation", async () => {
    const source = buildCustomMagnetSource(form);
    const { instance } = await load({ customMagnetSources: JSON.stringify([source]) });
    const dom = new JSDOM('<main><div id="builtin-magnet-source-list"></div><div id="custom-magnet-source-list"></div></main>');
    const $ = jquery(dom.window), root = $("main");
    vi.stubGlobal("document", dom.window.document);
    const confirm = vi.fn();
    const owner = {
        jquery: $, fullResources: instance, utils: { q: confirm },
        cancelResourceTests() {}, renderRules() {},
        _sourceRenderGeneration: 0, resourceState: { builtIn: BUILT_IN_MAGNET_SOURCES, custom: [source], screenshot: { providers: [] } },
        renderResourceSettings: node => renderResourceSettings(owner, node),
    };
    try {
        owner.renderResourceSettings(root);
        expect(root.find("#builtin-magnet-source-list .jhs-resource-card").length).toBeGreaterThan(0);
        expect(root.find("#builtin-magnet-source-list .jhs-source-delete")).toHaveLength(0);
        root.find("#custom-magnet-source-list .jhs-source-delete").trigger("click");
        expect(confirm).toHaveBeenCalledOnce();
        expect(instance.getMagnetSources()).toEqual([source]);
        const [, message, accept] = confirm.mock.calls[0];
        expect(message).toContain(source.name);
        await accept();
        expect(instance.getMagnetSources()).toEqual([]);
        expect(root.find("#custom-magnet-source-list .jhs-source-delete")).toHaveLength(0);
    } finally {
        vi.unstubAllGlobals();
        dom.window.close();
    }
});

describe("resource settings granular writes", () => {
    it("reads old cloud settings with empty defaults and preserves optional 115 values on a legacy save", async () => {
        const { instance, values } = await load();
        expect(instance.getCloudSettings()).toMatchObject({
            oneOneFiveOfflineFolderId: "",
            oneOneFiveRenameTemplate: "",
            oneOneFivePlayerMode: "official",
            oneOneFiveSubtitleDefaultDir: "",
            oneOneFiveSubtitleLangSuffix: "",
        });
        await expect(instance.saveCloudSetting("oneOneFiveOfflineFolderId", "1.2")).rejects.toThrow("115 离线目录 ID");
        await expect(instance.saveCloudSetting("oneOneFiveSubtitleDefaultDir", "../secret")).rejects.toThrow("115 字幕默认目录");
        await expect(instance.saveCloudSetting("oneOneFiveSubtitleDefaultDir", "bad\u0000dir")).rejects.toThrow("115 字幕默认目录");
        await expect(instance.saveCloudSetting("oneOneFiveSubtitleDefaultDir", `/${"a".repeat(240)}`)).rejects.toThrow("240");
        await instance.saveCloudSettings({
            oneOneFiveOfflineFolderId: " 0012 ",
            oneOneFiveRenameTemplate: " ${code}-${title} ",
            oneOneFivePlayerMode: "potplayer",
            oneOneFiveSubtitleDefaultDir: " 字幕/中字 ",
            oneOneFiveSubtitleLangSuffix: ".CHS",
        });
        await instance.saveCloudSettings({ enable115Offline: true });
        expect(values.get("oneOneFiveOfflineFolderId")).toBe("0012");
        expect(values.get("oneOneFiveRenameTemplate")).toBe("${code}-${title}");
        expect(values.get("oneOneFivePlayerMode")).toBe("potplayer");
        expect(values.get("oneOneFiveSubtitleDefaultDir")).toBe("字幕/中字");
        expect(values.get("oneOneFiveSubtitleLangSuffix")).toBe(".chs");
    });

    it("screenshot mode and providers can be saved independently", async () => {
        const { instance, values, storage } = await load({ screenshotMode: "auto" });
        await instance.saveScreenshotMode("manual");
        expect(values.get("screenshotMode")).toBe("manual");
        expect(storage.set).toHaveBeenLastCalledWith("setting", { screenshotMode: "manual" });
        await instance.saveScreenshotProviders([{ id: "x", enabled: true }]);
        expect(values.get("screenshotProviders")).toBe(JSON.stringify([{ id: "x", enabled: true }]));
        expect(values.get("screenshotMode")).toBe("manual");
    });

    it("cloud single-key write only touches the requested key", async () => {
        const { instance, storage } = await load({ enable115Match: "false", oneOneFiveConcurrency: 4 });
        await instance.saveCloudSetting("enable115Match", true);
        expect(storage.set).toHaveBeenCalledExactlyOnceWith("setting", { enable115Match: true, oneOneFiveConcurrency: 4 });
    });

    it("parses legacy boolean strings without Boolean('false')", async () => {
        expect(parseBooleanSetting("false", true)).toBe(false);
        expect(parseBooleanSetting("true", false)).toBe(true);
        expect(parseBooleanSetting("no", true)).toBe(false);
        expect(parseBooleanSetting(undefined, true)).toBe(true);
    });

    it("updates an array from the latest persisted settings under the settings lock", async () => {
        const { instance, values, storage } = await load({ customMagnetSources: JSON.stringify([{ id: "a", enabled: true }]) });
        const newer = { id: "b", enabled: true };
        values.set("customMagnetSources", JSON.stringify([{ id: "a", enabled: true }, newer]));
        await instance.updateArray("customMagnetSources", list => {
            list.find(item => item.id === "a").enabled = false;
            return list;
        });
        expect(JSON.parse(values.get("customMagnetSources"))).toEqual([{ id: "a", enabled: false }, newer]);
        expect(storage.set).toHaveBeenCalledOnce();
    });
});

describe("115 cloud layout, sync validation and subdialog draft shell", () => {
    it("renders 13 cloud rows, attaches aria-describedby validation feedback and hides empty subdialog host", async () => {
        const { settings, instance } = await load();
        const registry = new SettingsRegistry();
        registerDefaultSettings(registry);
        const dom = new JSDOM('<!doctype html><html><head></head><body><main><div id="cloud-settings-catalog"></div></main></body></html>', { url: "https://javdb.com/" });
        const $ = jquery(dom.window);
        const root = $("main");
        vi.stubGlobal("$", $);
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);
        vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
        try {
            const session = new FullSettingsSession(settings);
            const owner = {
                jquery: $,
                document: dom.window.document,
                fullSettings: session,
                fullResources: instance,
                _settingsDialog: { session, scope: null },
                getRuntimeService: (name) => name === "settingsRegistry" ? registry : null,
                notifications: { error: vi.fn() },
                checkOneOneFiveLogin: vi.fn(),
            };
            renderCloudSettings(owner, root, instance.getCloudSettings());
            expect(root.find("#cloud-settings-catalog .jhs-setting-row")).toHaveLength(13);
            expect(root.find('[data-jhs-cloud-group="115"] .jhs-setting-row')).toHaveLength(11);
            expect(root.find('[data-jhs-cloud-group="115"] .jhs-cloud-115-grid')).toHaveLength(1);
            expect(root.find('[data-jhs-115-subdialogs]').prop("hidden")).toBe(true);

            const dirInput = root.find("#oneOneFiveSubtitleDefaultDir")[0];
            expect(dirInput.getAttribute("aria-describedby")).toContain("jhs-cloud-error-oneOneFiveSubtitleDefaultDir");
            dirInput.value = "../bad";
            dirInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            expect(dirInput.getAttribute("aria-invalid")).toBe("true");
            expect(dirInput.checkValidity()).toBe(false);
            expect(root.find("#jhs-cloud-error-oneOneFiveSubtitleDefaultDir").prop("hidden")).toBe(false);

            dirInput.value = "/字幕/中字";
            dirInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            expect(dirInput.hasAttribute("aria-invalid")).toBe(false);
            expect(dirInput.checkValidity()).toBe(true);
            expect(root.find("#jhs-cloud-error-oneOneFiveSubtitleDefaultDir").prop("hidden")).toBe(true);
            session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });

    it("applies validated subdialog draft into FullSettingsSession, blocks invalid drafts, and restores focus on cancel or Esc", async () => {
        const { settings, storage, instance } = await load({ oneOneFiveSubtitleDefaultDir: "/初始" });
        const registry = new SettingsRegistry();
        registerDefaultSettings(registry);
        const dom = new JSDOM('<!doctype html><html><head></head><body><main><div id="cloud-settings-catalog"></div></main></body></html>', { url: "https://javdb.com/" });
        const $ = jquery(dom.window);
        const root = $("main");
        vi.stubGlobal("$", $);
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);
        vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
        try {
            const session = new FullSettingsSession(settings, { oneOneFiveSubtitleDefaultDir: "" });
            let activeLayerId = 0;
            const layers = new Map();
            const dialog = {
                open: vi.fn((opts) => {
                    const id = ++activeLayerId;
                    const box = dom.window.document.createElement("div");
                    box.id = `layui-layer${id}`;
                    const contentEl = opts.content?.jquery ? opts.content[0] : opts.content;
                    box.append(contentEl);
                    dom.window.document.body.append(box);
                    layers.set(id, { box, end: opts.end });
                    opts.success?.(box, id);
                    return id;
                }),
                close: vi.fn((id) => {
                    const layer = layers.get(id);
                    if (!layer) return;
                    layers.delete(id);
                    layer.box.remove();
                    layer.end?.();
                }),
            };
            const setupEscClose = vi.fn();
            const releaseEscClose = vi.fn();
            const entries = [{
                id: "subtitle-test",
                title: "字幕高级测试",
                keys: ["oneOneFiveSubtitleDefaultDir"],
                summary: (snap) => snap.oneOneFiveSubtitleDefaultDir || "未设置",
                renderBody: ({ document: doc, body, draft }) => {
                    const input = doc.createElement("input");
                    input.type = "text";
                    input.className = "jhs-field";
                    input.value = draft.oneOneFiveSubtitleDefaultDir || "";
                    input.addEventListener("input", () => { draft.oneOneFiveSubtitleDefaultDir = input.value; });
                    body.append(input);
                    return {
                        validate: (d) => String(d.oneOneFiveSubtitleDefaultDir || "").includes("..")
                            ? { valid: false, message: "目录不能包含 ..", field: input }
                            : null,
                    };
                },
            }];
            root.data("jhsOne115SubdialogEntries", entries);
            const owner = {
                jquery: $,
                document: dom.window.document,
                utils: { setupEscClose, releaseEscClose, getDialogArea: () => ["720px", "700px"] },
                fullSettings: session,
                fullResources: instance,
                _settingsDialog: { session, scope: null },
                getRuntimeService: (name) => name === "settingsRegistry" ? registry : name === "dialog" ? dialog : null,
                notifications: { error: vi.fn() },
                checkOneOneFiveLogin: vi.fn(),
            };
            renderCloudSettings(owner, root, instance.getCloudSettings());
            const trigger = root.find('[data-jhs-115-subdialog="subtitle-test"]')[0];
            expect(root.find('[data-jhs-115-subdialog-summary="subtitle-test"]').text()).toBe("/初始");

            // 1) Open -> invalid blocks apply -> Esc closes only subdialog and restores focus
            trigger.focus();
            trigger.click();
            expect(setupEscClose).toHaveBeenCalledTimes(1);
            const shell1 = dom.window.document.querySelector('[data-jhs-115-subdialog-shell]');
            const footerButtons1 = [...shell1.querySelectorAll(".jhs-115-subdialog__footer button")];
            expect(footerButtons1.map(b => b.textContent)).toEqual(["取消", "应用到草稿"]);

            const subInput1 = shell1.querySelector("input");
            subInput1.value = "../evil";
            subInput1.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            expect(shell1.querySelector('[role="alert"]').textContent).toBe("目录不能包含 ..");
            footerButtons1[1].click();
            // Blocked: still open, session untouched
            expect(dom.window.document.querySelectorAll('[data-jhs-115-subdialog-shell]')).toHaveLength(1);
            expect(session.snapshot().oneOneFiveSubtitleDefaultDir).toBe("/初始");
            expect(dom.window.document.activeElement).toBe(subInput1);

            shell1.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            expect(dom.window.document.querySelectorAll('[data-jhs-115-subdialog-shell]')).toHaveLength(0);
            expect(releaseEscClose).toHaveBeenCalledTimes(1);
            expect(session.snapshot().oneOneFiveSubtitleDefaultDir).toBe("/初始");
            expect(dom.window.document.activeElement).toBe(trigger);

            // 2) Open again -> cancel discards draft
            trigger.click();
            const shell2 = dom.window.document.querySelector('[data-jhs-115-subdialog-shell]');
            const subInput2 = shell2.querySelector("input");
            subInput2.value = "/草稿丢弃";
            subInput2.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            shell2.querySelector('[data-jhs-115-subdialog-cancel]').click();
            expect(session.snapshot().oneOneFiveSubtitleDefaultDir).toBe("/初始");

            // 3) Open again -> apply writes to session draft without persisting to storage
            trigger.click();
            const shell3 = dom.window.document.querySelector('[data-jhs-115-subdialog-shell]');
            const subInput3 = shell3.querySelector("input");
            subInput3.value = "/已应用草稿";
            subInput3.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            shell3.querySelector('[data-jhs-115-subdialog-apply]').click();
            await vi.waitFor(() => expect(dom.window.document.querySelectorAll('[data-jhs-115-subdialog-shell]')).toHaveLength(0));
            expect(session.snapshot().oneOneFiveSubtitleDefaultDir).toBe("/已应用草稿");
            expect(session.dirtyKeys()).toContain("oneOneFiveSubtitleDefaultDir");
            expect(storage.set).not.toHaveBeenCalled();
            expect(root.find('[data-jhs-115-subdialog-summary="subtitle-test"]').text()).toBe("/已应用草稿");
            expect(dom.window.document.activeElement).toBe(trigger);
            // Direct openOne115Subdialog diff mode without explicit keys
            const handle = openOne115Subdialog({
                document: dom.window.document,
                dialog,
                ui: owner.utils,
                jquery: $,
                session,
                title: "直开弹窗测试",
                trigger,
                renderBody: ({ document: doc, body, draft }) => {
                    const sel = doc.createElement("select");
                    sel.innerHTML = '<option value="official">115 官方</option><option value="potplayer">PotPlayer</option>';
                    sel.value = draft.oneOneFivePlayerMode || "official";
                    sel.addEventListener("change", () => { draft.oneOneFivePlayerMode = sel.value; });
                    body.append(sel);
                },
            });
            expect(handle?.getDialogId()).toBeGreaterThan(0);
            const shell4 = dom.window.document.querySelector('[data-jhs-115-subdialog-shell]');
            const sel4 = shell4.querySelector("select");
            sel4.value = "potplayer";
            sel4.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            shell4.querySelector('[data-jhs-115-subdialog-apply]').click();
            await vi.waitFor(() => expect(dom.window.document.querySelectorAll('[data-jhs-115-subdialog-shell]')).toHaveLength(0));
            expect(session.snapshot().oneOneFivePlayerMode).toBe("potplayer");
            session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });
});
