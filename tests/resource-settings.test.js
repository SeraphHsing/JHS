import { BUILT_IN_MAGNET_SOURCES, ResourceSettingsService, buildCustomMagnetSource, parseBooleanSetting, validateRule } from "../src/services/resource-settings-service.js";
import { SettingsService } from "../src/services/settings-service.js";
import { SettingsRegistry } from "../src/app/settings-registry.js";
import { registerDefaultSettings } from "../src/app/settings-catalog.js";
import { FullSettingsSession } from "../src/ui/settings/full-settings-session.js";
import { openOne115Subdialog } from "../src/ui/settings/one115-subdialogs.js";
import { OneOneFiveMatchService } from "../src/services/one-one-five-match-service.js";
import { SettingPlugin } from "../src/features/settings/settings-controller.js";
import { checkOneOneFiveLogin, loadResourceSettings, openRuleDialog, openSourceDialog, renderCloudSettings, renderResourceSettings, syncOneOneFiveLoginState, testSource } from "../src/features/settings/resource-settings-controller.js";
import * as templates from "../src/ui/settings/setting-templates.js";
import { JhsError } from "../src/core/jhs-error.js";
import { initializeRuntimeConstants } from "../src/core/constants.js";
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
        await instance.saveCloudSettings({ enable123Offline: false, enable115Offline: false, enable115Match: false, enable115LoginRedirect: false, providerMode, concurrency: 6, cacheMinutes: 60 });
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
    it("reads old cloud settings with default concurrency 6 and preserves optional 115 values on a legacy save", async () => {
        const { instance, values } = await load();
        expect(instance.getCloudSettings()).toMatchObject({
            concurrency: 6,
            oneOneFiveOfflineFolderId: "",
            oneOneFiveRenameTemplate: "",
            oneOneFiveSearchScope: "list-video-detail-all",
            oneOneFivePlayerMode: "official",
            oneOneFiveSubtitleDefaultDir: "",
            oneOneFiveSubtitleLangSuffix: "",
            enable115ActorFolderMatch: false,
            oneOneFiveActorFolderRoot: "",
            oneOneFiveActorCustomDir: "",
            enable115ActorAutoSelect: false,
            enable115ActorMergeFolder: false,
            oneOneFiveActorMaxResults: 6,
            enable115ActorParseInfo: true,
            oneOneFiveActorAliases: "",
            oneOneFiveActorOrder: "actor,manual,custom",
        });
        await expect(instance.saveCloudSetting("oneOneFiveOfflineFolderId", "1.2")).rejects.toThrow("115 离线目录 ID");
        await expect(instance.saveCloudSetting("oneOneFiveSubtitleDefaultDir", "../secret")).rejects.toThrow("115 字幕默认目录");
        await expect(instance.saveCloudSetting("oneOneFiveSubtitleDefaultDir", "bad\u0000dir")).rejects.toThrow("115 字幕默认目录");
        await expect(instance.saveCloudSetting("oneOneFiveSubtitleDefaultDir", `/${"a".repeat(240)}`)).rejects.toThrow("240");
        await expect(instance.saveCloudSetting("oneOneFiveSearchScope", "invalid-scope")).resolves.toBe("list-video-detail-all");
        await expect(instance.saveCloudSetting("oneOneFiveSearchScope", "")).resolves.toBe("list-video-detail-all");
        await expect(instance.saveCloudSetting("oneOneFiveSearchScope", null)).resolves.toBe("list-video-detail-all");
        await expect(instance.saveCloudSetting("oneOneFiveSearchScope", undefined)).resolves.toBe("list-video-detail-all");
        await expect(instance.saveCloudSetting("oneOneFiveConcurrency", "invalid")).resolves.toBe(6);
        await expect(instance.saveCloudSetting("oneOneFiveConcurrency", 0)).resolves.toBe(1);
        await expect(instance.saveCloudSetting("oneOneFiveConcurrency", 99)).resolves.toBe(10);
        await instance.saveCloudSettings({
            oneOneFiveOfflineFolderId: " 0012 ",
            oneOneFiveRenameTemplate: " ${code}-${title} ",
            oneOneFiveSearchScope: "all",
            oneOneFivePlayerMode: "potplayer",
            oneOneFiveSubtitleDefaultDir: " 字幕/中字 ",
            oneOneFiveSubtitleLangSuffix: ".CHS",
        });
        await instance.saveCloudSettings({ enable115Offline: true });
        expect(values.get("oneOneFiveOfflineFolderId")).toBe("0012");
        expect(values.get("oneOneFiveRenameTemplate")).toBe("${code}-${title}");
        expect(values.get("oneOneFiveSearchScope")).toBe("all");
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
        const { instance, storage } = await load({ enable115Match: "false", oneOneFiveConcurrency: 6 });
        await instance.saveCloudSetting("enable115Match", true);
        expect(storage.set).toHaveBeenCalledExactlyOnceWith("setting", { enable115Match: true, oneOneFiveConcurrency: 6 });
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
    it("renders 14 cloud rows, attaches aria-describedby validation feedback and exposes the organize subdialog entry", async () => {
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
            expect(root.find("#cloud-settings-catalog .jhs-setting-row")).toHaveLength(14);
            expect(root.find('[data-jhs-cloud-group="115"] .jhs-setting-row')).toHaveLength(12);
            expect(root.find("#oneOneFiveConcurrency").val()).toBe("6");
            const searchScopeRow = root.find('[data-jhs-setting="oneOneFiveSearchScope"]');
            expect(searchScopeRow.attr("data-jhs-setting-effect")).toBe("live");
            expect(searchScopeRow.find(".jhs-setting-row__label").text()).toBe("115 搜索范围");
            expect(root.find("#oneOneFiveSearchScope option").toArray().map(node => ({ value: node.value, label: node.textContent }))).toEqual([
                { value: "list-video-detail-all", label: "列表仅搜视频（极速，详情全量）" },
                { value: "all", label: "列表和详情都全量搜" },
            ]);
            expect(root.find("#oneOneFiveSearchScope").val()).toBe("list-video-detail-all");
            root.find("#oneOneFiveSearchScope").val("all").trigger("change");
            expect(session.snapshot().oneOneFiveSearchScope).toBe("all");
            expect(root.find('[data-jhs-cloud-group="115"] .jhs-cloud-115-grid')).toHaveLength(1);
            expect(root.find('[data-jhs-115-subdialogs]').prop("hidden")).toBe(false);
            expect(root.find('[data-jhs-115-subdialog="organize"]')).toHaveLength(1);
            expect(root.find('[data-jhs-115-subdialog-summary="organize"]').text()).toBe("未开启");
            expect(root.find('[data-jhs-115-subdialog="scrape"]')).toHaveLength(1);
            expect(root.find('[data-jhs-115-subdialog-summary="scrape"]').text()).toBe("未开启");

            // Empty custom entry list keeps the subdialog host hidden.
            root.data("jhsOne115SubdialogEntries", []);
            owner._cloudSettingBinding.dispose();
            owner._cloudSettingBinding = null;
            root.find("#cloud-settings-catalog").empty();
            renderCloudSettings(owner, root, instance.getCloudSettings());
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
            expect(shell4.querySelector("[data-jhs-115-subdialog-footer-hint]")).toBeNull();

            const hintedHandle = openOne115Subdialog({
                document: dom.window.document,
                dialog,
                ui: owner.utils,
                jquery: $,
                session,
                title: "带底栏提示弹窗",
                trigger,
                footerHint: "点击「应用到草稿」后，还需点击外层「保存」才会同步到 115",
                renderBody: () => {},
            });
            expect(hintedHandle?.getDialogId()).toBeGreaterThan(0);
            const shell5 = dom.window.document.querySelector('[data-jhs-115-subdialog-shell]');
            const hintNode = shell5.querySelector("[data-jhs-115-subdialog-footer-hint]");
            expect(hintNode).toBeTruthy();
            expect(hintNode.tagName).not.toBe("BUTTON");
            expect(hintNode.textContent).toBe("点击「应用到草稿」后，还需点击外层「保存」才会同步到 115");
            expect([...shell5.querySelectorAll(".jhs-115-subdialog__footer button")].map((b) => b.textContent)).toEqual(["取消", "应用到草稿"]);
            shell5.querySelector('[data-jhs-115-subdialog-cancel]').click();
            session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });
});

describe("115 auth sync, auto-probe and dialog busy shade guards", () => {
    function setupDom() {
        const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: "https://javdb.com/" });
        const $ = jquery(dom.window);
        vi.stubGlobal("$", $);
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);
        vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
        initializeRuntimeConstants(new URL("https://javdb.com/"));
        return { dom, $ };
    }

    async function createPluginHarness(dom, $, { withMatch = true, offlineImpl = {} } = {}) {
        const { settings, instance } = await load();
        const registry = new SettingsRegistry();
        registerDefaultSettings(registry);
        dom.window.document.body.innerHTML = templates.buildSettingDialogHtml("appearance-panel", [], registry);
        const root = $(dom.window.document.body);
        templates.injectResourceSourcesPanel($, root);
        const session = new FullSettingsSession(settings);
        const resources = new ResourceSettingsService(session);
        const offline = {
            getAccountIdentity: vi.fn(async () => ({ accountId: "12345" })),
            checkAccount: vi.fn(async () => ({ authenticated: true, accountId: "12345" })),
            ...offlineImpl,
        };
        const match = withMatch ? new OneOneFiveMatchService(offline) : null;
        const events = { on: vi.fn(() => () => {}), emit: vi.fn(async () => {}) };
        const notifications = { ok: vi.fn(), info: vi.fn(), error: vi.fn() };
        const plugin = new SettingPlugin({
            runtimeServices: {
                settings,
                settingsRegistry: registry,
                resourceSettings: instance,
                offline,
                magnet: { getBuiltInSources: () => [] },
                host: {},
                movie: {},
                storage: {},
                diagnostics: { recordError: vi.fn() },
            },
            one115Match: match,
            jquery: $,
            utilities: { isMobileMode: () => false, q: vi.fn() },
            notifications,
            logger: { warn: vi.fn(), error: vi.fn(), debug: vi.fn(), log: vi.fn(), lowZIndex: vi.fn() },
            events,
            domUi: {},
            document: dom.window.document,
            window: dom.window,
            site: "javdb",
            route: "list",
        });
        plugin._settingTemplates = templates;
        plugin._settingPanels = {
            renderSnapshotPanel: vi.fn(),
            renderDataHealthPanel: vi.fn(),
            renderPluginMgmtPanel: vi.fn(),
            renderNetworkPanel: vi.fn(),
        };
        plugin._settingsDialog = { panel: "appearance-panel", root, id: 1, generation: 1, scope: { disposed: false, addCleanup: vi.fn(() => () => {}) }, formReady: true, resourcesReady: true, session, resources };
        plugin._settingsDialogGeneration = 1;
        root.data("jhsSettingsGeneration", 1);
        root.data("jhsActiveSettingGroup", "appearance-panel");
        return { plugin, root, session, offline, match, events, notifications };
    }

    it("renders tri-state in-memory auth synchronously without probing on non-cloud panels", async () => {
        const { dom, $ } = setupDom();
        try {
            const { plugin, root, session, offline, match } = await createPluginHarness(dom, $);
            await loadResourceSettings(plugin, root, 1);
            expect(offline.getAccountIdentity).not.toHaveBeenCalled();
            expect(root.find("#one-one-five-state").text()).toBe("未知");
            expect(root.find("#one-one-five-state").hasClass("jhs-badge--neutral")).toBe(true);

            await match.probeAccountStatus();
            expect(offline.getAccountIdentity).toHaveBeenCalledTimes(1);
            syncOneOneFiveLoginState(plugin, root, { autoProbe: false });
            expect(root.find("#one-one-five-state").text()).toBe("已登录");
            expect(root.find("#one-one-five-state").hasClass("jhs-badge--success")).toBe(true);

            match.tripAuthCircuit({ force: true });
            renderCloudSettings(plugin, root, plugin.fullResources.getCloudSettings());
            expect(root.find("#one-one-five-state").text()).toBe("登录已失效");
            expect(root.find("#one-one-five-state").hasClass("jhs-badge--danger")).toBe(true);
            expect(offline.getAccountIdentity).toHaveBeenCalledTimes(1);
            session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });

    it("auto-probes once on entering cloud-panel when unknown, emits one115.auth.updated, and skips probe when already known", async () => {
        const { dom, $ } = setupDom();
        try {
            let resolveIdentity;
            const getAccountIdentity = vi.fn(() => new Promise(resolve => { resolveIdentity = resolve; }));
            const { plugin, root, session, events } = await createPluginHarness(dom, $, { offlineImpl: { getAccountIdentity } });
            await loadResourceSettings(plugin, root, 1);
            expect(getAccountIdentity).not.toHaveBeenCalled();

            plugin.activateSettingPanel(root, "cloud-panel");
            expect(getAccountIdentity).toHaveBeenCalledTimes(1);
            expect(root.find("#one-one-five-state").text()).toBe("检测中");
            expect(root.find("#check-one-one-five-login").prop("disabled")).toBe(true);

            // Re-syncing or clicking while in-flight stays single-flight
            plugin.syncOneOneFiveLoginState(root, { autoProbe: true });
            root.find("#check-one-one-five-login").trigger("click");
            expect(getAccountIdentity).toHaveBeenCalledTimes(1);

            resolveIdentity({ accountId: "12345" });
            await vi.waitFor(() => expect(root.find("#one-one-five-state").text()).toBe("已登录"));
            expect(root.find("#check-one-one-five-login").prop("disabled")).toBe(false);
            expect(events.emit).toHaveBeenCalledWith("one115.auth.updated", { authenticated: true, accountId: "12345" });

            // Re-entering cloud-panel with cached authenticated state sends zero requests
            plugin.activateSettingPanel(root, "appearance-panel");
            plugin.activateSettingPanel(root, "cloud-panel");
            expect(root.find("#one-one-five-state").text()).toBe("已登录");
            expect(getAccountIdentity).toHaveBeenCalledTimes(1);
            session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });

    it("triggers auto-probe when loadResourceSettings finishes directly on cloud-panel and handles transient errors silently", async () => {
        const { dom, $ } = setupDom();
        try {
            const getAccountIdentity = vi.fn(async () => { throw new JhsError("NETWORK_ERROR", "offline"); });
            const { plugin, root, session, notifications, events } = await createPluginHarness(dom, $, { offlineImpl: { getAccountIdentity } });
            root.data("jhsActiveSettingGroup", "cloud-panel");
            await loadResourceSettings(plugin, root, 1);
            await vi.waitFor(() => expect(root.find("#check-one-one-five-login").prop("disabled")).toBe(false));
            expect(getAccountIdentity).toHaveBeenCalledTimes(1);
            expect(root.find("#one-one-five-state").text()).toBe("未知");
            expect(notifications.error).not.toHaveBeenCalled();
            expect(events.emit).not.toHaveBeenCalled();
            session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });

    it("recovers expired circuit on manual force check and falls back to offline.checkAccount when one115Match is absent", async () => {
        const { dom, $ } = setupDom();
        try {
            const getAccountIdentity = vi.fn(async () => ({ accountId: "9988" }));
            const { plugin, root, session, match, events } = await createPluginHarness(dom, $, { offlineImpl: { getAccountIdentity } });
            match.tripAuthCircuit({ force: true });
            await loadResourceSettings(plugin, root, 1);
            plugin.activateSettingPanel(root, "cloud-panel");
            expect(root.find("#one-one-five-state").text()).toBe("登录已失效");
            expect(getAccountIdentity).not.toHaveBeenCalled();

            root.find("#check-one-one-five-login").trigger("click");
            await vi.waitFor(() => expect(root.find("#one-one-five-state").text()).toBe("已登录"));
            expect(getAccountIdentity).toHaveBeenCalledTimes(1);
            expect(match.getKnownAuthState().status).toBe("authenticated");
            expect(events.emit).toHaveBeenCalledWith("one115.auth.updated", { authenticated: true, accountId: "9988" });
            session.dispose();

            const checkAccount = vi.fn(async () => ({ authenticated: false, accountId: "" }));
            const fallback = await createPluginHarness(dom, $, { withMatch: false, offlineImpl: { checkAccount } });
            await loadResourceSettings(fallback.plugin, fallback.root, 1);
            await checkOneOneFiveLogin(fallback.plugin, fallback.root, { auto: false, force: true });
            expect(checkAccount).toHaveBeenCalledWith("one115", { scope: expect.any(Object) });
            expect(fallback.root.find("#one-one-five-state").text()).toBe("未登录");
            expect(fallback.events.emit).toHaveBeenCalledWith("one115.auth.updated", { authenticated: false, accountId: "" });
            fallback.session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });

    it("aborts in-flight probe when switching away from cloud-panel and shows error feedback on manual transient failure", async () => {
        const { dom, $ } = setupDom();
        try {
            let resolveIdentity;
            let capturedScope;
            const getAccountIdentity = vi.fn((_provider, { scope }) => {
                capturedScope = scope;
                return new Promise(resolve => { resolveIdentity = resolve; });
            });
            const { plugin, root, session, events, notifications, match } = await createPluginHarness(dom, $, { offlineImpl: { getAccountIdentity } });
            await loadResourceSettings(plugin, root, 1);

            plugin.activateSettingPanel(root, "cloud-panel");
            expect(root.find("#one-one-five-state").text()).toBe("检测中");
            expect(root.find("#check-one-one-five-login").prop("disabled")).toBe(true);

            plugin.activateSettingPanel(root, "appearance-panel");
            expect(capturedScope.disposed).toBe(true);
            expect(root.find("#check-one-one-five-login").prop("disabled")).toBe(false);
            expect(root.find("#one-one-five-state").text()).toBe("未知");

            resolveIdentity({ accountId: "12345" });
            await Promise.resolve();
            expect(match.getKnownAuthState().status).toBe("unknown");
            expect(events.emit).not.toHaveBeenCalled();

            // Manual transient error shows error badge and notification
            getAccountIdentity.mockRejectedValueOnce(new JhsError("NETWORK_ERROR", "offline"));
            plugin.activateSettingPanel(root, "cloud-panel");
            await vi.waitFor(() => expect(root.find("#check-one-one-five-login").prop("disabled")).toBe(false));
            getAccountIdentity.mockRejectedValueOnce(new JhsError("NETWORK_ERROR", "offline"));
            await checkOneOneFiveLogin(plugin, root, { auto: false, force: true });
            expect(root.find("#one-one-five-state").text()).toBe("检测失败");
            expect(notifications.error).toHaveBeenCalledTimes(1);
            session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });

    it("blocks shade closing on source and rule dialogs while saving is in progress", async () => {
        const { dom, $ } = setupDom();
        try {
            let resolveSave;
            const opened = [];
            const dialog = {
                open: vi.fn((opts) => { opened.push(opts); return opened.length; }),
                close: vi.fn(),
            };
            const updateArray = vi.fn(() => new Promise(resolve => { resolveSave = resolve; }));
            const owner = {
                jquery: $,
                document: dom.window.document,
                fullResources: {
                    updateArray,
                    getMagnetSources: () => [],
                    getArray: async () => [],
                },
                getRuntimeService: (name) => name === "dialog" ? dialog : null,
                _settingsDialog: { scope: { addCleanup: vi.fn(() => () => {}) } },
                resourceState: { custom: [], tags: [], filters: [], builtIn: [], screenshot: { mode: "auto", providers: [] } },
                renderResourceSettings: vi.fn(),
                renderRules: vi.fn(),
                logger: { error: vi.fn() },
                notifications: { error: vi.fn() },
            };
            const root = $("<div></div>").appendTo(dom.window.document.body);

            openSourceDialog(owner, null, root);
            const sourceOpts = opened[0];
            expect(typeof sourceOpts.ui?.canShadeClose).toBe("function");
            expect(sourceOpts.ui.canShadeClose()).toBe(true);
            sourceOpts.content.find('[name="name"]').val("新来源");
            sourceOpts.content.find('[name="searchUrlTemplate"]').val("https://example.test/s?q={keyword}");
            sourceOpts.content.find('[name="targetUrlTemplate"]').val("https://example.test/t/{keyword}");
            const sourceSave = sourceOpts.btn2(1);
            expect(sourceOpts.ui.canShadeClose()).toBe(false);
            resolveSave();
            await sourceSave;
            expect(sourceOpts.ui.canShadeClose()).toBe(true);

            openRuleDialog(owner, "tag", null, root);
            const ruleOpts = opened[1];
            expect(typeof ruleOpts.ui?.canShadeClose).toBe("function");
            expect(ruleOpts.ui.canShadeClose()).toBe(true);
            ruleOpts.content.find('[name="name"]').val("新标签");
            ruleOpts.content.find('[name="pattern"]').val("4K");
            const ruleSave = ruleOpts.btn2(2);
            expect(ruleOpts.ui.canShadeClose()).toBe(false);
            resolveSave();
            await ruleSave;
            expect(ruleOpts.ui.canShadeClose()).toBe(true);
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });
});

describe("built-in magnet sources upgrade and mirror validation", () => {
    it("registers all 9 source ids and defaults 5 fast sources enabled with btsow/omagnet disabled", async () => {
        const { MAGNET_SOURCE_IDS, BUILT_IN_EXTERNAL_MAGNET_SOURCES, DEFAULT_BUILT_IN_MAGNET_BASE_URLS } = await import("../src/services/magnet-source-registry.js");
        expect(MAGNET_SOURCE_IDS).toEqual(["native-javdb", "native-javbus", "javdb", "u9a9", "u3c3", "sukebei", "btsow", "sokitty", "omagnet"]);
        expect(BUILT_IN_EXTERNAL_MAGNET_SOURCES.filter(s => s.enabled).map(s => s.id)).toEqual(["javdb", "u9a9", "u3c3", "sukebei", "sokitty"]);
        expect(BUILT_IN_EXTERNAL_MAGNET_SOURCES.filter(s => !s.enabled).map(s => s.id)).toEqual(["btsow", "omagnet"]);
        expect(DEFAULT_BUILT_IN_MAGNET_BASE_URLS).toMatchObject({
            javdb: "https://javdb.com",
            btsow: "https://so2.btsow.top",
            sokitty: "https://w1.sokitty.me",
            omagnet: "https://xn--mag-zna.net",
        });
    });

    it("smoothly upgrades legacy 4-source persistence without losing switches, custom sources, or rules", async () => {
        const legacyBuiltIn = [
            { id: "u9a9", enabled: false, priority: 25, baseUrl: "https://mirror.u9a9.example" },
            { id: "u3c3", enabled: true, priority: 30 },
            { id: "sukebei", enabled: true, priority: 40 },
            { id: "btsow", enabled: true, priority: 50 },
        ];
        const customSource = buildCustomMagnetSource(form);
        const tagRule = { id: "t1", name: "中字", type: "contains", pattern: "中字", enabled: true, weight: 10 };
        const filterRule = { id: "f1", name: "广告", type: "contains", pattern: "广告", enabled: true, action: "hide" };
        const { instance } = await load({
            magnetBuiltInSources: JSON.stringify(legacyBuiltIn),
            customMagnetSources: JSON.stringify([customSource]),
            magnetTagRules: JSON.stringify([tagRule]),
            magnetFilterRules: JSON.stringify([filterRule]),
        });

        const builtIn = instance.getBuiltInSources();
        expect(builtIn.find(s => s.id === "u9a9")).toMatchObject({ enabled: false, priority: 25, baseUrl: "https://mirror.u9a9.example" });
        expect(builtIn.find(s => s.id === "btsow")).toMatchObject({ enabled: true, priority: 50 });
        expect(builtIn.find(s => s.id === "javdb")).toMatchObject({ enabled: true, baseUrl: "https://javdb.com" });
        expect(builtIn.find(s => s.id === "sokitty")).toMatchObject({ enabled: true, baseUrl: "https://w1.sokitty.me" });
        expect(builtIn.find(s => s.id === "omagnet")).toMatchObject({ enabled: false, baseUrl: "https://xn--mag-zna.net" });
        expect(instance.getMagnetSources()).toEqual([customSource]);
        expect(instance.getMagnetTagRules()).toEqual([tagRule]);
        expect(instance.getMagnetFilterRules()).toEqual([filterRule]);
    });

    it("validates public HTTPS mirror baseUrl overrides and supports restoring defaults", async () => {
        const { instance } = await load();
        await expect(instance.saveBuiltInSourceBaseUrl("sokitty", "http://w1.sokitty.me")).rejects.toThrow();
        await expect(instance.saveBuiltInSourceBaseUrl("sokitty", "https://127.0.0.1")).rejects.toThrow();
        await expect(instance.saveBuiltInSourceBaseUrl("sokitty", "https://localhost:8443")).rejects.toThrow();
        await expect(instance.saveBuiltInSourceBaseUrl("sokitty", "https://[::1]")).rejects.toThrow();
        await expect(instance.saveBuiltInSourceBaseUrl("sokitty", "https://user:pass@mirror.sokitty.example")).rejects.toThrow();

        const updated = await instance.saveBuiltInSourceBaseUrl("sokitty", "https://mirror.sokitty.example/path?x=1");
        expect(updated.find(s => s.id === "sokitty")).toMatchObject({ baseUrl: "https://mirror.sokitty.example" });

        const reset = await instance.resetBuiltInSourceBaseUrl("sokitty");
        expect(reset.find(s => s.id === "sokitty")).toMatchObject({ baseUrl: "https://w1.sokitty.me" });

        await expect(instance.saveBuiltInSourceBaseUrl("sokitty", "https://192.168.1.10")).rejects.toThrow();
        await instance.saveBuiltInSourceBaseUrl("sokitty", "https://mirror.sokitty.example");
        const cleared = await instance.saveBuiltInSourceBaseUrl("sokitty", "   ");
        expect(cleared.find(s => s.id === "sokitty")).toMatchObject({ baseUrl: "https://w1.sokitty.me" });

        const allResolved = instance.getResolvedBuiltInSources({ includeNative: true });
        expect(allResolved).toHaveLength(9);
        expect(allResolved.map(s => s.id).slice(0, 2)).toEqual(["native-javdb", "native-javbus"]);
    });
});

describe("built-in magnet sources UI, mirror editing and real parse probing", () => {
    function setupDom() {
        const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: "https://javdb.com/" });
        const $ = jquery(dom.window);
        vi.stubGlobal("$", $);
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);
        vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
        initializeRuntimeConstants(new URL("https://javdb.com/"));
        return { dom, $ };
    }

    async function createResourceUiHarness(dom, $, { initialSettings = {}, magnetImpl = {} } = {}) {
        const { settings, values, instance } = await load(initialSettings);
        const registry = new SettingsRegistry();
        registerDefaultSettings(registry);
        dom.window.document.body.innerHTML = templates.buildSettingDialogHtml("resources-panel", [], registry);
        const root = $(dom.window.document.body);
        templates.injectResourceSourcesPanel($, root);
        const session = new FullSettingsSession(settings);
        const resources = new ResourceSettingsService(session);
        const notifications = { ok: vi.fn(), info: vi.fn(), error: vi.fn() };
        const magnet = {
            getBuiltInSources: () => [],
            testSource: vi.fn(async () => ({ ok: true, status: 200, itemCount: 2, durationMs: 42, warning: "", error: "" })),
            ...magnetImpl,
        };
        const plugin = new SettingPlugin({
            runtimeServices: {
                settings,
                settingsRegistry: registry,
                resourceSettings: instance,
                offline: { getAccountIdentity: vi.fn(async () => ({ accountId: "" })), checkAccount: vi.fn(async () => ({ authenticated: false })) },
                magnet,
                host: {},
                movie: {},
                storage: {},
                diagnostics: { recordError: vi.fn() },
                scope: () => ({ disposed: false, addCleanup: vi.fn(() => () => {}) }),
            },
            jquery: $,
            utilities: { isMobileMode: () => false, q: vi.fn() },
            notifications,
            logger: { warn: vi.fn(), error: vi.fn(), debug: vi.fn(), log: vi.fn(), lowZIndex: vi.fn() },
            events: { on: vi.fn(() => () => {}), emit: vi.fn(async () => {}) },
            domUi: {},
            document: dom.window.document,
            window: dom.window,
            site: "javdb",
            route: "list",
        });
        plugin._settingsDialog = {
            panel: "resources-panel",
            root,
            id: 1,
            generation: 1,
            scope: { disposed: false, addCleanup: vi.fn(() => () => {}) },
            formReady: true,
            resourcesReady: true,
            session,
            resources,
        };
        plugin._settingsDialogGeneration = 1;
        root.data("jhsSettingsGeneration", 1);
        root.data("jhsActiveSettingGroup", "resources-panel");
        return { plugin, root, session, resources, notifications, values, magnet };
    }

    it("renders all 7 built-in external sources with default enablement/slow labels, edits/validates baseUrl, and resets to default", async () => {
        const { dom, $ } = setupDom();
        try {
            const { plugin, root, session, resources, notifications } = await createResourceUiHarness(dom, $);
            await loadResourceSettings(plugin, root, 1);

            const cards = root.find("#builtin-magnet-source-list .jhs-resource-card");
            expect(cards).toHaveLength(9);

            const renderedIds = cards.toArray().map(el => el.getAttribute("data-source-id"));
            expect(renderedIds).toEqual(expect.arrayContaining([
                "native-javdb", "native-javbus",
                "javdb", "u9a9", "u3c3", "sukebei", "sokitty", "btsow", "omagnet",
            ]));

            // Native sources stay host-page without mirror editor; external sources expose mirror baseUrl + reset
            expect(root.find('[data-source-id="native-javdb"] .jhs-source-baseurl')).toHaveLength(0);
            expect(root.find('[data-source-id="native-javbus"] .jhs-source-baseurl')).toHaveLength(0);
            for (const id of ["javdb", "u9a9", "u3c3", "sukebei", "sokitty", "btsow", "omagnet"]) {
                const card = root.find(`[data-source-id="${id}"]`);
                expect(card.find(".jhs-source-baseurl")).toHaveLength(1);
                expect(card.find(".jhs-source-baseurl-reset")).toHaveLength(1);
            }

            // Default enablement & slow indicator
            expect(root.find('[data-source-id="javdb"]').text()).toContain("默认开启");
            expect(root.find('[data-source-id="btsow"]').text()).toContain("默认关闭");
            const omagnetText = root.find('[data-source-id="omagnet"]').text();
            expect(omagnetText).toContain("默认关闭");
            expect(omagnetText).toContain("慢源");
            expect(root.find('[data-source-id="btsow"] .jhs-source-toggle').prop("checked")).toBe(false);
            expect(root.find('[data-source-id="omagnet"] .jhs-source-toggle').prop("checked")).toBe(false);
            expect(root.find('[data-source-id="sokitty"] .jhs-source-toggle').prop("checked")).toBe(true);

            // No static inline styles or numeric z-index in rendered HTML
            const html = root.find("#builtin-magnet-source-list").html();
            expect(html).not.toMatch(/\sstyle\s*=/i);

            // Valid mirror baseUrl save updates service & domain metadata
            const sokittyCard = root.find('[data-source-id="sokitty"]');
            const sokittyInput = sokittyCard.find(".jhs-source-baseurl");
            expect(sokittyInput.val()).toBe("https://w1.sokitty.me");
            sokittyInput.val("https://mirror.sokitty.example/sub?q=1").trigger("change");
            await vi.waitFor(() => {
                expect(resources.getResolvedBuiltInSources().find(s => s.id === "sokitty")?.baseUrl).toBe("https://mirror.sokitty.example");
                expect(sokittyInput.val()).toBe("https://mirror.sokitty.example");
            });
            expect(sokittyCard.find(".jhs-source-meta").text()).toContain("mirror.sokitty.example");
            expect(sokittyInput.attr("aria-invalid")).toBeUndefined();

            // Invalid mirror URL shows clear error and preserves stored value
            sokittyInput.val("http://127.0.0.1:8080");
            sokittyCard.find(".jhs-source-baseurl-save").trigger("click");
            await vi.waitFor(() => {
                expect(sokittyInput.attr("aria-invalid")).toBe("true");
            });
            expect(sokittyCard.find(".jhs-source-baseurl-error").prop("hidden")).toBe(false);
            expect(sokittyCard.find(".jhs-source-baseurl-error").text().trim().length).toBeGreaterThan(0);
            expect(notifications.error).toHaveBeenCalled();
            expect(resources.getResolvedBuiltInSources().find(s => s.id === "sokitty")?.baseUrl).toBe("https://mirror.sokitty.example");

            // Reset restores factory default URL and clears error state
            sokittyCard.find(".jhs-source-baseurl-reset").trigger("click");
            await vi.waitFor(() => {
                expect(resources.getResolvedBuiltInSources().find(s => s.id === "sokitty")?.baseUrl).toBe("https://w1.sokitty.me");
                expect(sokittyInput.val()).toBe("https://w1.sokitty.me");
            });
            expect(sokittyInput.attr("aria-invalid")).toBeUndefined();
            expect(sokittyCard.find(".jhs-source-baseurl-error").prop("hidden")).toBe(true);
            expect(sokittyCard.find(".jhs-source-meta").text()).toContain("w1.sokitty.me");

            session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });

    it("upgrades magnet source test button to MagnetService.testSource with 3 feedback states, error sanitization, and custom source support", async () => {
        const { dom, $ } = setupDom();
        try {
            const customSource = buildCustomMagnetSource(form);
            const testSourceMock = vi.fn();
            const { plugin, root, session } = await createResourceUiHarness(dom, $, {
                initialSettings: { customMagnetSources: JSON.stringify([customSource]) },
                magnetImpl: { testSource: testSourceMock },
            });
            await loadResourceSettings(plugin, root, 1);

            const sokittyCard = root.find('[data-source-id="sokitty"]');
            const sokittyBtn = sokittyCard.find(".jhs-source-test");

            // 1) Success with hits
            testSourceMock.mockResolvedValueOnce({ ok: true, status: 200, itemCount: 5, durationMs: 123, warning: "", error: "" });
            sokittyBtn.trigger("click");
            await vi.waitFor(() => {
                expect(sokittyBtn.prop("disabled")).toBe(false);
                expect(sokittyCard.find(".jhs-source-test-state").attr("data-test-state")).toBe("ok");
            });
            expect(testSourceMock).toHaveBeenCalledWith(
                expect.objectContaining({ id: "sokitty", baseUrl: "https://w1.sokitty.me" }),
                expect.objectContaining({ scope: expect.objectContaining({ signal: expect.any(Object) }) }),
            );
            const okBadge = sokittyCard.find(".jhs-source-test-state");
            expect(okBadge.hasClass("jhs-badge--success")).toBe(true);
            expect(okBadge.text()).toContain("HTTP 200");
            expect(okBadge.text()).toContain("解析 5 条");
            expect(okBadge.text()).toContain("123ms");

            // 2) HTTP 200 connected but 0 parsed items -> warning distinct from failure
            testSourceMock.mockResolvedValueOnce({ ok: true, status: 200, itemCount: 0, durationMs: 89, warning: "HTTP 200 连通，但解析到 0 条结果", error: "" });
            sokittyBtn.trigger("click");
            await vi.waitFor(() => {
                expect(sokittyBtn.prop("disabled")).toBe(false);
                expect(sokittyCard.find(".jhs-source-test-state").attr("data-test-state")).toBe("warning");
            });
            const warnBadge = sokittyCard.find(".jhs-source-test-state");
            expect(warnBadge.hasClass("jhs-badge--watch")).toBe(true);
            expect(warnBadge.text()).toContain("HTTP 200 连通，但解析到 0 条");
            expect(warnBadge.text()).toContain("89ms");

            // 3) Failures with errorCode & sanitization
            for (const [payload, expectedTokens] of [
                [{ ok: false, status: 0, itemCount: 0, durationMs: 210, errorCode: "CF_BLOCKED", error: "被 Cloudflare 拦截" }, ["CF_BLOCKED", "Cloudflare", "210ms"]],
                [{ ok: false, status: 0, itemCount: 0, durationMs: 5000, errorCode: "TIMEOUT", error: "请求超时" }, ["TIMEOUT", "5000ms"]],
                [{ ok: false, status: 429, itemCount: 0, durationMs: 65, errorCode: "HTTP_429", error: "HTTP 429 请求限流" }, ["HTTP 429", "65ms"]],
                [{ ok: false, status: 401, itemCount: 0, durationMs: 95, errorCode: "LOGIN_REQUIRED", error: "需要登录" }, ["LOGIN_REQUIRED", "95ms"]],
                [{ ok: false, status: 0, itemCount: 0, durationMs: 40, errorCode: "ERROR", error: "请求 https://user:secret@mirror.example/search?token=abc 失败" }, ["https://mirror.example", "40ms"]],
            ]) {
                testSourceMock.mockResolvedValueOnce(payload);
                sokittyBtn.trigger("click");
                await vi.waitFor(() => {
                    expect(sokittyBtn.prop("disabled")).toBe(false);
                    expect(sokittyCard.find(".jhs-source-test-state").attr("data-test-state")).toBe("error");
                });
                const errBadge = sokittyCard.find(".jhs-source-test-state");
                expect(errBadge.hasClass("jhs-badge--danger")).toBe(true);
                for (const token of expectedTokens) {
                    expect(errBadge.text()).toContain(token);
                }
                expect(errBadge.text()).not.toContain("secret");
                expect(errBadge.text()).not.toContain("token=abc");
            }

            // 4) Custom magnet source uses MagnetService.testSource too
            testSourceMock.mockResolvedValueOnce({ ok: true, status: 200, itemCount: 3, durationMs: 55, warning: "", error: "" });
            const customCard = root.find("#custom-magnet-source-list .jhs-resource-card").first();
            const customBtn = customCard.find(".jhs-source-test");
            customBtn.trigger("click");
            await vi.waitFor(() => {
                expect(customBtn.prop("disabled")).toBe(false);
                expect(customCard.find(".jhs-source-test-state").attr("data-test-state")).toBe("ok");
            });
            expect(testSourceMock).toHaveBeenLastCalledWith(
                expect.objectContaining({ id: customSource.id, searchUrlTemplate: customSource.searchUrlTemplate }),
                expect.objectContaining({ scope: expect.any(Object) }),
            );
            expect(customCard.find(".jhs-source-test-state").text()).toContain("解析 3 条");

            session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });

    it("guards source test button against re-entrancy while loading and reliably restores state on finish or error", async () => {
        const { dom, $ } = setupDom();
        try {
            let resolveProbe;
            let capturedScope;
            const testSourceMock = vi.fn((_cfg, opts) => {
                capturedScope = opts.scope;
                return new Promise((resolve) => { resolveProbe = resolve; });
            });
            const { plugin, root, session } = await createResourceUiHarness(dom, $, {
                magnetImpl: { testSource: testSourceMock },
            });
            await loadResourceSettings(plugin, root, 1);

            const u9a9Card = root.find('[data-source-id="u9a9"]');
            const btn = u9a9Card.find(".jhs-source-test");

            // Click twice rapidly before first probe resolves
            btn.trigger("click");
            expect(btn.prop("disabled")).toBe(true);
            expect(btn.attr("aria-busy")).toBe("true");
            expect(btn.text()).toBe("测试中…");
            expect(u9a9Card.find(".jhs-source-test-state").text()).toContain("检测中");

            btn.trigger("click");
            await testSource(plugin, btn[0], "https://u9a9.com", { kind: "magnet", source: { id: "u9a9", baseUrl: "https://u9a9.com" } });
            await vi.waitFor(() => expect(testSourceMock).toHaveBeenCalledTimes(1));

            resolveProbe({ ok: true, status: 200, itemCount: 1, durationMs: 30, warning: "", error: "" });
            await vi.waitFor(() => expect(btn.prop("disabled")).toBe(false));
            expect(btn.attr("aria-busy")).toBeUndefined();
            expect(btn.text()).toBe("测试");
            expect(u9a9Card.find(".jhs-source-test-state").attr("data-test-state")).toBe("ok");

            // Rejecting probe still restores button reliably
            testSourceMock.mockRejectedValueOnce(new Error("boom https://user:pw@bad.example/x?k=1"));
            btn.trigger("click");
            await vi.waitFor(() => expect(btn.prop("disabled")).toBe(false));
            expect(btn.attr("aria-busy")).toBeUndefined();
            expect(btn.text()).toBe("测试");
            expect(u9a9Card.find(".jhs-source-test-state").attr("data-test-state")).toBe("error");
            expect(u9a9Card.find(".jhs-source-test-state").text()).not.toContain("pw@");

            // Re-rendering aborts in-flight probe cleanly
            let resolveStale;
            testSourceMock.mockImplementationOnce((_cfg, opts) => {
                capturedScope = opts.scope;
                return new Promise((resolve) => { resolveStale = resolve; });
            });
            btn.trigger("click");
            await vi.waitFor(() => expect(capturedScope).toBeDefined());
            renderResourceSettings(plugin, root);
            expect(capturedScope.disposed).toBe(true);
            resolveStale({ ok: true, status: 200, itemCount: 1, durationMs: 10, warning: "", error: "" });
            await vi.waitFor(() => expect(plugin._resourceTestScopes.size).toBe(0));

            session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });

    it("keeps factory default badges after toggling, supports Enter/empty mirror save, clears error on input, and persists toggle/priority", async () => {
        const { dom, $ } = setupDom();
        try {
            const { plugin, root, session, resources } = await createResourceUiHarness(dom, $, {
                initialSettings: {
                    magnetBuiltInSources: JSON.stringify([{ id: "btsow", enabled: true, priority: 50 }]),
                },
            });
            await loadResourceSettings(plugin, root, 1);

            // Persisted enabled=true on btsow still retains factory "默认关闭" hint
            const btsowCard = root.find('[data-source-id="btsow"]');
            expect(btsowCard.find(".jhs-source-toggle").prop("checked")).toBe(true);
            expect(btsowCard.text()).toContain("默认关闭");

            // Slow source meta explicitly annotates multi-step slow scraping
            const omagnetCard = root.find('[data-source-id="omagnet"]');
            expect(omagnetCard.find(".jhs-source-meta").text()).toContain("多步抓取较慢");

            // Built-in rendered markup contains zero static inline styles or z-index declarations
            const renderedHtml = root.find("#builtin-magnet-source-list").html();
            expect(renderedHtml).not.toMatch(/\sstyle\s*=/i);
            expect(renderedHtml).not.toMatch(/z-index\s*:/i);

            // Invalid mirror -> input clears error -> Enter saves valid mirror -> empty string resets default
            const sokittyCard = root.find('[data-source-id="sokitty"]');
            const sokittyInput = sokittyCard.find(".jhs-source-baseurl");
            sokittyInput.val("https://localhost:8443");
            sokittyCard.find(".jhs-source-baseurl-save").trigger("click");
            await vi.waitFor(() => expect(sokittyInput.attr("aria-invalid")).toBe("true"));
            expect(sokittyCard.find(".jhs-source-baseurl-error").prop("hidden")).toBe(false);

            sokittyInput.val("https://alt.sokitty.example").trigger("input");
            expect(sokittyInput.attr("aria-invalid")).toBeUndefined();
            expect(sokittyCard.find(".jhs-source-baseurl-error").prop("hidden")).toBe(true);

            const enterEvent = $.Event("keydown", { key: "Enter" });
            sokittyInput.trigger(enterEvent);
            await vi.waitFor(() => {
                expect(resources.getResolvedBuiltInSources().find(s => s.id === "sokitty")?.baseUrl).toBe("https://alt.sokitty.example");
                expect(sokittyCard.find(".jhs-source-meta").text()).toContain("alt.sokitty.example");
            });

            sokittyInput.val("").trigger("change");
            await vi.waitFor(() => {
                expect(resources.getResolvedBuiltInSources().find(s => s.id === "sokitty")?.baseUrl).toBe("https://w1.sokitty.me");
                expect(sokittyInput.val()).toBe("https://w1.sokitty.me");
            });

            // Toggle and priority persistence (with invalid priority rollback)
            const javdbCard = root.find('[data-source-id="javdb"]');
            javdbCard.find(".jhs-source-toggle").prop("checked", false).trigger("change");
            await vi.waitFor(() => {
                expect(resources.getResolvedBuiltInSources().find(s => s.id === "javdb")?.enabled).toBe(false);
            });
            const priorityInput = javdbCard.find(".jhs-source-priority");
            priorityInput.val("0").trigger("change");
            expect(priorityInput.val()).toBe("15");
            priorityInput.val("5").trigger("change");
            await vi.waitFor(() => {
                expect(resources.getResolvedBuiltInSources().find(s => s.id === "javdb")?.priority).toBe(5);
            });

            session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });

    it("passes unsaved draft baseUrl to MagnetService.testSource, sanitizes warning title, and keeps screenshot tests on http.request", async () => {
        const { dom, $ } = setupDom();
        try {
            const testSourceMock = vi.fn();
            const httpRequest = vi.fn(async () => ({ status: 200, data: "ok" }));
            const { plugin, root, session } = await createResourceUiHarness(dom, $, {
                magnetImpl: { testSource: testSourceMock },
            });
            plugin.runtimeServices.http = { request: httpRequest };
            await loadResourceSettings(plugin, root, 1);

            const sokittyCard = root.find('[data-source-id="sokitty"]');
            const sokittyInput = sokittyCard.find(".jhs-source-baseurl");
            const sokittyBtn = sokittyCard.find(".jhs-source-test");

            // Unsaved draft mirror URL is forwarded into testSource
            sokittyInput.val("https://draft.sokitty.example");
            testSourceMock.mockResolvedValueOnce({
                ok: true,
                status: 200,
                itemCount: 2,
                durationMs: 25,
                warning: "镜像延迟 https://u:pw@a.example/s?t=1",
                error: "",
            });
            sokittyBtn.trigger("click");
            await vi.waitFor(() => expect(sokittyCard.find(".jhs-source-test-state").attr("data-test-state")).toBe("ok"));
            expect(testSourceMock).toHaveBeenCalledWith(
                expect.objectContaining({ id: "sokitty", baseUrl: "https://draft.sokitty.example" }),
                expect.objectContaining({ baseUrl: "https://draft.sokitty.example", scope: expect.any(Object) }),
            );
            expect(sokittyCard.find(".jhs-source-test-state").attr("title")).toBe("镜像延迟 https://a.example");

            // Empty warning string still falls back to clear 0-item warning text
            testSourceMock.mockResolvedValueOnce({ ok: true, status: 200, itemCount: 0, durationMs: 18, warning: "", error: "" });
            sokittyBtn.trigger("click");
            await vi.waitFor(() => expect(sokittyCard.find(".jhs-source-test-state").attr("data-test-state")).toBe("warning"));
            expect(sokittyCard.find(".jhs-source-test-state").text()).toBe("HTTP 200 连通，但解析到 0 条 · 18ms");

            // Screenshot source test button stays on http.request rather than MagnetService.testSource
            const screenshotCard = root.find("#screenshot-source-list .jhs-resource-card").first();
            const screenshotBtn = screenshotCard.find(".jhs-source-test");
            if (screenshotBtn.length) {
                const callsBefore = testSourceMock.mock.calls.length;
                screenshotBtn.trigger("click");
                await vi.waitFor(() => expect(httpRequest).toHaveBeenCalledTimes(1));
                expect(testSourceMock).toHaveBeenCalledTimes(callsBefore);
                expect(screenshotCard.find(".jhs-source-test-state").text()).toContain("HTTP 200");
            }

            session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });

    it("integrates with real MagnetService.testSource for parse hits, zero-item warning, and invalid draft rejection", async () => {
        const { MagnetService } = await import("../src/services/magnet-service.js");
        const { ExternalUrlPolicy } = await import("../src/services/external-url-policy.js");
        const { dom, $ } = setupDom();
        try {
            const probeSource = vi.fn()
                .mockResolvedValueOnce({ ok: true, status: 200, itemCount: 2, durationMs: 31, warning: "", error: "" })
                .mockResolvedValueOnce({ ok: true, status: 200, itemCount: 0, durationMs: 22, warning: "", error: "" });
            const integrations = {
                list: vi.fn((cap) => cap === "magnet.search" ? [{ id: "torrent-sources" }] : []),
                getAdapter: vi.fn((id) => id === "torrent-sources" ? { getSources: () => [], probeSource } : null),
            };
            const { settings } = await load();
            const realMagnet = new MagnetService(integrations, { settings, urlPolicy: new ExternalUrlPolicy() });
            const { plugin, root, session } = await createResourceUiHarness(dom, $, {
                magnetImpl: {
                    getBuiltInSources: () => realMagnet.getBuiltInSources(),
                    testSource: (cfg, opts) => realMagnet.testSource(cfg, opts),
                },
            });
            await loadResourceSettings(plugin, root, 1);

            const sokittyCard = root.find('[data-source-id="sokitty"]');
            const sokittyBtn = sokittyCard.find(".jhs-source-test");

            sokittyBtn.trigger("click");
            await vi.waitFor(() => expect(sokittyCard.find(".jhs-source-test-state").attr("data-test-state")).toBe("ok"));
            expect(sokittyCard.find(".jhs-source-test-state").text()).toBe("正常（HTTP 200 · 解析 2 条 · 31ms）");

            sokittyBtn.trigger("click");
            await vi.waitFor(() => expect(sokittyCard.find(".jhs-source-test-state").attr("data-test-state")).toBe("warning"));
            expect(sokittyCard.find(".jhs-source-test-state").text()).toBe("HTTP 200 连通，但解析到 0 条结果 · 22ms");

            // Invalid draft baseUrl is rejected by real MagnetService.testSource before issuing adapter probe
            sokittyCard.find(".jhs-source-baseurl").val("http://192.168.1.5");
            sokittyBtn.trigger("click");
            await vi.waitFor(() => expect(sokittyCard.find(".jhs-source-test-state").attr("data-test-state")).toBe("error"));
            expect(sokittyBtn.prop("disabled")).toBe(false);
            expect(probeSource).toHaveBeenCalledTimes(2);

            session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });
});
