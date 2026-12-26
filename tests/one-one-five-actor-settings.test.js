import { describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import jquery from "jquery";
import { readFile } from "node:fs/promises";
import { SettingsRegistry } from "../src/app/settings-registry.js";
import { registerDefaultSettings } from "../src/app/settings-catalog.js";
import { SettingsService } from "../src/services/settings-service.js";
import { ResourceSettingsService, normalizeCloudSetting } from "../src/services/resource-settings-service.js";
import { FullSettingsSession } from "../src/ui/settings/full-settings-session.js";
import { createOne115SubdialogEntriesHost, openOne115Subdialog } from "../src/ui/settings/one115-subdialogs.js";
import {
    ONE115_ACTOR_SETTING_KEYS,
    ONE115_ACTOR_SUBDIALOG_ID,
    ONE115_ACTOR_SUBDIALOG_STYLES,
    ensureOne15ActorSubdialogRegistered,
    formatOne15ActorSummary,
} from "../src/ui/settings/one115-actor-subdialog.js";

const ACTOR_KEYS = [
    "enable115ActorFolderMatch",
    "oneOneFiveActorFolderRoot",
    "oneOneFiveActorCustomDir",
    "enable115ActorAutoSelect",
    "enable115ActorMergeFolder",
    "oneOneFiveActorMaxResults",
    "enable115ActorParseInfo",
    "oneOneFiveActorAliases",
    "oneOneFiveActorOrder",
];

async function loadService(initial = {}) {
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
    return { settings, storage, values, resources: new ResourceSettingsService(settings) };
}

describe("115 actor folder match settings catalog and sync validation", () => {
    it("registers 9 hidden-surface actor settings without expanding the 14-row cloud catalog", () => {
        const registry = new SettingsRegistry();
        registerDefaultSettings(registry);

        const fullCloud = registry.list({ surfaces: ["full"] }).filter((d) => d.section === "cloud");
        expect(fullCloud).toHaveLength(14);
        const full115 = fullCloud.filter((d) => d.key !== "offlineProviderMode" && d.key !== "enable123Offline");
        expect(full115).toHaveLength(12);

        for (const key of ACTOR_KEYS) {
            const descriptor = registry.get(key);
            expect(descriptor, `${key} should be registered`).toBeTruthy();
            expect(descriptor.section).toBe("cloud");
            expect(descriptor.surfaces).toEqual([]);
            expect(descriptor.effect).toBe("live");
            expect(typeof descriptor.normalize).toBe("function");
            expect(typeof descriptor.validateSync).toBe("function");
        }

        expect(registry.get("enable115ActorFolderMatch").defaultValue).toBe(false);
        expect(registry.get("oneOneFiveActorFolderRoot").defaultValue).toBe("");
        expect(registry.get("oneOneFiveActorCustomDir").defaultValue).toBe("");
        expect(registry.get("enable115ActorAutoSelect").defaultValue).toBe(false);
        expect(registry.get("enable115ActorMergeFolder").defaultValue).toBe(false);
        expect(registry.get("oneOneFiveActorMaxResults")).toMatchObject({
            type: "number",
            defaultValue: 6,
            min: 1,
            max: 20,
            step: 1,
            integer: true,
        });
        expect(registry.get("enable115ActorParseInfo").defaultValue).toBe(true);
        expect(registry.get("oneOneFiveActorAliases").defaultValue).toBe("");
        expect(registry.get("oneOneFiveActorOrder").defaultValue).toBe("actor,manual,custom");
    });

    it("normalizes actor booleans, paths, max results, multiline aliases and order", () => {
        const registry = new SettingsRegistry();
        registerDefaultSettings(registry);
        const normalizers = registry.normalizers();

        expect(normalizers.enable115ActorFolderMatch("true")).toBe(true);
        expect(normalizers.enable115ActorFolderMatch("no")).toBe(false);
        expect(normalizers.enable115ActorAutoSelect("yes")).toBe(true);
        expect(normalizers.enable115ActorAutoSelect(null)).toBe(false);
        expect(normalizers.enable115ActorMergeFolder("1")).toBe(true);
        expect(normalizers.enable115ActorMergeFolder(undefined)).toBe(false);
        expect(normalizers.enable115ActorParseInfo(null)).toBe(true);
        expect(normalizers.enable115ActorParseInfo("false")).toBe(false);
        expect(normalizers.enable115ActorParseInfo("invalid")).toBe(true);

        expect(normalizers.oneOneFiveActorFolderRoot(" /演员/收藏 ")).toBe("/演员/收藏");
        expect(normalizers.oneOneFiveActorFolderRoot("")).toBe("");
        expect(normalizers.oneOneFiveActorCustomDir(" 自定义/合集 ")).toBe("自定义/合集");
        expect(normalizers.oneOneFiveActorCustomDir(null)).toBe("");

        expect(normalizers.oneOneFiveActorMaxResults(6)).toBe(6);
        expect(normalizers.oneOneFiveActorMaxResults("12")).toBe(12);
        expect(normalizers.oneOneFiveActorMaxResults(0)).toBe(1);
        expect(normalizers.oneOneFiveActorMaxResults(-1)).toBe(1);
        expect(normalizers.oneOneFiveActorMaxResults(99)).toBe(20);
        expect(normalizers.oneOneFiveActorMaxResults(Infinity)).toBe(6);
        expect(normalizers.oneOneFiveActorMaxResults(-Infinity)).toBe(6);
        expect(normalizers.oneOneFiveActorMaxResults("abc")).toBe(6);
        expect(normalizers.oneOneFiveActorMaxResults("")).toBe(6);
        expect(normalizers.oneOneFiveActorMaxResults(null)).toBe(6);
        expect(normalizers.oneOneFiveActorMaxResults(false)).toBe(6);

        expect(normalizers.oneOneFiveActorAliases("# 注释\r\n主名 = 别名1, 别名2\n甲\t乙")).toBe("# 注释\r\n主名 = 别名1, 别名2\n甲\t乙");
        expect(normalizers.oneOneFiveActorAliases(null)).toBe("");
        expect(normalizers.oneOneFiveActorOrder(" manual , custom , actor ")).toBe("manual,custom,actor");
        expect(normalizers.oneOneFiveActorOrder(null)).toBe("actor,manual,custom");
    });

    it("rejects invalid paths, control chars, oversized aliases, out-of-range max results and malformed orders", () => {
        const registry = new SettingsRegistry();
        registerDefaultSettings(registry);

        expect(registry.validateSync("oneOneFiveActorFolderRoot", "")).toBe(true);
        expect(registry.validateSync("oneOneFiveActorFolderRoot", "/演员/日本")).toBe(true);
        expect(() => registry.validateSync("oneOneFiveActorFolderRoot", "../secret")).toThrow("115 演员目录根路径");
        expect(() => registry.validateSync("oneOneFiveActorCustomDir", "bad\\dir")).toThrow("115 演员自定义目录");
        expect(() => registry.validateSync("oneOneFiveActorCustomDir", "bad\u0000dir")).toThrow("115 演员自定义目录");

        expect(registry.validateSync("oneOneFiveActorMaxResults", 1)).toBe(true);
        expect(registry.validateSync("oneOneFiveActorMaxResults", 20)).toBe(true);
        for (const badMax of [-1, 0, 21, 6.5, "6", "abc", Infinity, -Infinity, null, NaN]) {
            expect(() => registry.validateSync("oneOneFiveActorMaxResults", badMax)).toThrow("oneOneFiveActorMaxResults");
        }

        expect(registry.validateSync("oneOneFiveActorAliases", "")).toBe(true);
        expect(registry.validateSync("oneOneFiveActorAliases", "# 注释\r\n三上悠亜 = 三上悠亚, Yua Mikami\t")).toBe(true);
        expect(registry.validateSync("oneOneFiveActorAliases", "a".repeat(16000))).toBe(true);
        expect(() => registry.validateSync("oneOneFiveActorAliases", "bad\u0000alias")).toThrow("115 演员自定义别名");
        expect(() => registry.validateSync("oneOneFiveActorAliases", "bad\u0007alias")).toThrow("115 演员自定义别名");
        expect(() => registry.validateSync("oneOneFiveActorAliases", "bad\u001balias")).toThrow("115 演员自定义别名");
        expect(() => registry.validateSync("oneOneFiveActorAliases", "bad\u007falias")).toThrow("115 演员自定义别名");
        expect(() => registry.validateSync("oneOneFiveActorAliases", "a".repeat(16001))).toThrow("16000");

        for (const validOrder of [
            "actor,manual,custom",
            "actor,custom,manual",
            "manual,actor,custom",
            "manual,custom,actor",
            "custom,actor,manual",
            "custom,manual,actor",
        ]) {
            expect(registry.validateSync("oneOneFiveActorOrder", validOrder)).toBe(true);
        }
        expect(registry.validateSync("oneOneFiveActorOrder", "custom, actor, manual")).toBe(true);
        for (const badOrder of ["", "actor,manual", "actor,actor,custom", "actor,manual,other", "actor,manual,custom,extra", "Actor,manual,custom", "ACTOR,MANUAL,CUSTOM", 123]) {
            expect(() => registry.validateSync("oneOneFiveActorOrder", badOrder)).toThrow("oneOneFiveActorOrder");
        }

        expect(() => normalizeCloudSetting("oneOneFiveActorAliases", 123)).toThrow(TypeError);
        expect(() => normalizeCloudSetting("oneOneFiveActorOrder", "actor,manual")).toThrow(TypeError);
    });

    it("reads defaults safely and saves only provided actor keys in ResourceSettingsService", async () => {
        const { resources, values } = await loadService({
            oneOneFiveActorFolderRoot: "../corrupt",
            oneOneFiveActorAliases: "bad\u0000text",
            oneOneFiveActorOrder: "bad,order",
        });

        expect(resources.getCloudSettings()).toMatchObject({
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

        await resources.saveCloudSettings({
            enable115ActorFolderMatch: true,
            oneOneFiveActorFolderRoot: " /演员库 ",
            oneOneFiveActorCustomDir: " /自定义 ",
            enable115ActorAutoSelect: true,
            enable115ActorMergeFolder: true,
            oneOneFiveActorMaxResults: 10,
            enable115ActorParseInfo: false,
            oneOneFiveActorAliases: "# 别名\r\n甲 = 乙",
            oneOneFiveActorOrder: " custom , actor , manual ",
        });
        await resources.saveCloudSettings({ enable115Offline: true });

        expect(values.get("enable115ActorFolderMatch")).toBe(true);
        expect(values.get("oneOneFiveActorFolderRoot")).toBe("/演员库");
        expect(values.get("oneOneFiveActorCustomDir")).toBe("/自定义");
        expect(values.get("enable115ActorAutoSelect")).toBe(true);
        expect(values.get("enable115ActorMergeFolder")).toBe(true);
        expect(values.get("oneOneFiveActorMaxResults")).toBe(10);
        expect(values.get("enable115ActorParseInfo")).toBe(false);
        expect(values.get("oneOneFiveActorAliases")).toBe("# 别名\r\n甲 = 乙");
        expect(values.get("oneOneFiveActorOrder")).toBe("custom,actor,manual");
    });
});

function createLayerHarness(doc) {
    let activeLayerId = 0;
    const layers = new Map();
    const dialog = {
        open: vi.fn((opts) => {
            const id = ++activeLayerId;
            const box = doc.createElement("div");
            box.id = `layui-layer${id}`;
            const contentEl = opts.content?.jquery ? opts.content[0] : opts.content;
            box.append(contentEl);
            doc.body.append(box);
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
    return { dialog, layers };
}

describe("115 actor folder match subdialog", () => {
    it("exports contract constants, safe token-only styles, and idempotent registration", async () => {
        expect(ONE115_ACTOR_SUBDIALOG_ID).toBe("actor");
        expect(ONE115_ACTOR_SETTING_KEYS).toEqual(ACTOR_KEYS);
        expect(ONE115_ACTOR_SUBDIALOG_STYLES).toContain("--jhs-touch-target");
        expect(ONE115_ACTOR_SUBDIALOG_STYLES).toContain(".jhs-115-actor-path-group .jhs-field");
        expect(ONE115_ACTOR_SUBDIALOG_STYLES).toMatch(/@media\s*\(max-width:\s*767px\)\s*,\s*\(pointer:\s*coarse\)/);
        expect(ONE115_ACTOR_SUBDIALOG_STYLES).not.toMatch(/z-index\s*:/i);
        expect(ONE115_ACTOR_SUBDIALOG_STYLES).not.toMatch(/#[0-9a-f]{3,8}\b/i);

        const source = await readFile("src/ui/settings/one115-actor-subdialog.js", "utf8");
        expect(source.startsWith("// @ts-check")).toBe(true);
        expect(source).not.toMatch(/innerHTML\s*=|\.html\s*\(/);
        expect(source).not.toMatch(/\bstyle\s*=\s*["']/i);
        expect(source).not.toMatch(/from\s+["'][^"']*services\//);

        const first = ensureOne15ActorSubdialogRegistered();
        const second = ensureOne15ActorSubdialogRegistered();
        expect(first.id).toBe("actor");
        expect(second).toBe(first);

        expect(formatOne15ActorSummary({ enable115ActorFolderMatch: false })).toBe("未开启");
        expect(formatOne15ActorSummary({
            enable115ActorFolderMatch: true,
            oneOneFiveActorFolderRoot: "",
            oneOneFiveActorOrder: "actor,manual,custom",
        })).toContain("全盘");
        expect(formatOne15ActorSummary({
            enable115ActorFolderMatch: true,
            oneOneFiveActorFolderRoot: "/演员",
            oneOneFiveActorOrder: "manual,actor,custom",
        })).toContain("根目录");
    });

    it("disables folder picker buttons safely when pickFolder is omitted and invokes injected callback", async () => {
        const { settings } = await loadService({
            enable115ActorFolderMatch: true,
            oneOneFiveActorFolderRoot: "/旧根",
            oneOneFiveActorCustomDir: "/旧自定义",
        });
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        const $ = jquery(dom.window);
        vi.stubGlobal("$", $);
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);
        vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
        try {
            const { dialog } = createLayerHarness(dom.window.document);
            const session = new FullSettingsSession(settings);

            // Without pickFolder callback
            const entryDisabled = ensureOne15ActorSubdialogRegistered({ pickFolder: null });
            const handle1 = openOne115Subdialog({
                document: dom.window.document,
                dialog,
                jquery: $,
                session,
                title: entryDisabled.dialogTitle,
                keys: entryDisabled.keys,
                renderBody: entryDisabled.renderBody,
            });
            const shell1 = dom.window.document.querySelector('[data-jhs-115-subdialog-shell]');
            expect(shell1.querySelector('[data-jhs-actor-pick="oneOneFiveActorFolderRoot"]').disabled).toBe(true);
            expect(shell1.querySelector('[data-jhs-actor-pick="oneOneFiveActorCustomDir"]').disabled).toBe(true);
            handle1.close();

            // With pickFolder callback injected later on the same idempotent entry
            const pickFolder = vi.fn()
                .mockResolvedValueOnce({ path: "/新演员根" })
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce("/新自定义");
            const entryLive = ensureOne15ActorSubdialogRegistered({ pickFolder });
            const handle2 = openOne115Subdialog({
                document: dom.window.document,
                dialog,
                jquery: $,
                session,
                title: entryLive.dialogTitle,
                keys: entryLive.keys,
                renderBody: entryLive.renderBody,
            });
            const shell2 = dom.window.document.querySelector('[data-jhs-115-subdialog-shell]');
            const rootBtn = shell2.querySelector('[data-jhs-actor-pick="oneOneFiveActorFolderRoot"]');
            const customBtn = shell2.querySelector('[data-jhs-actor-pick="oneOneFiveActorCustomDir"]');
            expect(rootBtn.disabled).toBe(false);
            expect(customBtn.disabled).toBe(false);

            rootBtn.click();
            await vi.waitFor(() => {
                expect(shell2.querySelector('[data-jhs-actor-field="oneOneFiveActorFolderRoot"]').value).toBe("/新演员根");
            });
            expect(pickFolder).toHaveBeenCalledWith({
                field: "oneOneFiveActorFolderRoot",
                currentPath: "/旧根",
                trigger: rootBtn,
            });
            expect(shell2.querySelector('[data-jhs-115-subdialog-dirty]').hidden).toBe(false);

            // Returning null keeps previous value intact
            customBtn.click();
            await vi.waitFor(() => expect(pickFolder).toHaveBeenCalledTimes(2));
            expect(shell2.querySelector('[data-jhs-actor-field="oneOneFiveActorCustomDir"]').value).toBe("/旧自定义");

            // Returning plain string updates input
            customBtn.click();
            await vi.waitFor(() => {
                expect(shell2.querySelector('[data-jhs-actor-field="oneOneFiveActorCustomDir"]').value).toBe("/新自定义");
            });
            handle2.close();
            session.dispose();
        } finally {
            ensureOne15ActorSubdialogRegistered({ pickFolder: null });
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });

    it("supports keyboard-accessible priority reordering, textarea aliases, validation and draft apply/cancel", async () => {
        const { settings, storage } = await loadService({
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
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        const $ = jquery(dom.window);
        vi.stubGlobal("$", $);
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);
        vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
        try {
            const { dialog } = createLayerHarness(dom.window.document);
            const session = new FullSettingsSession(settings);
            const entry = ensureOne15ActorSubdialogRegistered({ pickFolder: null });
            const host = createOne115SubdialogEntriesHost({
                document: dom.window.document,
                entries: [entry],
                getSnapshot: () => session.snapshot(),
                onOpenEntry: (target, trigger) => openOne115Subdialog({
                    document: dom.window.document,
                    dialog,
                    jquery: $,
                    session,
                    title: target.dialogTitle,
                    trigger,
                    keys: target.keys,
                    renderBody: target.renderBody,
                    onApplied: () => host.sync(session.snapshot()),
                }),
            });
            dom.window.document.body.append(host.root);
            const trigger = host.root.querySelector('[data-jhs-115-subdialog="actor"]');
            expect(host.root.querySelector('[data-jhs-115-subdialog-summary="actor"]').textContent).toBe("未开启");

            // 1) Open -> mutate -> cancel leaves session untouched
            trigger.click();
            const shell1 = dom.window.document.querySelector('[data-jhs-115-subdialog-shell]');
            const master1 = shell1.querySelector('[data-jhs-actor-field="enable115ActorFolderMatch"]');
            master1.checked = true;
            master1.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            shell1.querySelector('[data-jhs-115-subdialog-cancel]').click();
            expect(session.snapshot().enable115ActorFolderMatch).toBe(false);

            // 2) Open -> verify controls, reorder priority, validate errors, then apply valid draft
            trigger.click();
            const shell2 = dom.window.document.querySelector('[data-jhs-115-subdialog-shell]');
            const textarea = shell2.querySelector('[data-jhs-actor-field="oneOneFiveActorAliases"]');
            expect(textarea.tagName).toBe("TEXTAREA");
            expect(textarea.classList.contains("jhs-field")).toBe(true);
            expect(textarea.classList.contains("jhs-textarea")).toBe(true);
            expect(textarea.getAttribute("rows")).toBe("4");
            expect(textarea.placeholder).toContain("#");
            expect(textarea.placeholder).toContain("=");

            // Initial order button disabled bounds
            const readOrder = () => [...shell2.querySelectorAll("[data-jhs-actor-order-row]")].map((el) => el.getAttribute("data-jhs-actor-order-row"));
            expect(readOrder()).toEqual(["actor", "manual", "custom"]);
            expect(shell2.querySelector('[data-jhs-actor-order-item="actor"][data-jhs-actor-order-move="up"]').disabled).toBe(true);
            expect(shell2.querySelector('[data-jhs-actor-order-item="custom"][data-jhs-actor-order-move="down"]').disabled).toBe(true);

            // Move "manual" up -> manual, actor, custom
            const manualUp = shell2.querySelector('[data-jhs-actor-order-item="manual"][data-jhs-actor-order-move="up"]');
            expect(manualUp.getAttribute("aria-label")).toContain("手动选择目录");
            manualUp.click();
            expect(readOrder()).toEqual(["manual", "actor", "custom"]);
            expect(shell2.querySelector('[data-jhs-actor-order-item="manual"][data-jhs-actor-order-move="up"]').disabled).toBe(true);
            expect(shell2.querySelector('[data-jhs-actor-order-item="actor"][data-jhs-actor-order-move="up"]').disabled).toBe(false);
            expect(shell2.querySelector('[data-jhs-actor-order-item="manual"][data-jhs-actor-order-move="down"]').getAttribute("aria-label")).toContain("第 1 项");
            expect(shell2.querySelector('[data-jhs-115-subdialog-dirty]').hidden).toBe(false);

            // Validation blocks invalid root path, out-of-range max results, and control char in aliases
            const rootInput = shell2.querySelector('[data-jhs-actor-field="oneOneFiveActorFolderRoot"]');
            const maxInput = shell2.querySelector('[data-jhs-actor-field="oneOneFiveActorMaxResults"]');
            const applyBtn = shell2.querySelector('[data-jhs-115-subdialog-apply]');
            const errorEl = shell2.querySelector('[role="alert"]');

            rootInput.value = "../bad";
            rootInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            applyBtn.click();
            expect(errorEl.textContent).toContain("路径");
            expect(dom.window.document.activeElement).toBe(rootInput);

            rootInput.value = "/演员库";
            rootInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            maxInput.value = "25";
            maxInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            applyBtn.click();
            expect(errorEl.textContent).toContain("20");
            expect(dom.window.document.activeElement).toBe(maxInput);

            maxInput.value = "8";
            maxInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            textarea.value = "bad\u0000line";
            textarea.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            applyBtn.click();
            expect(errorEl.textContent).toContain("控制字符");
            expect(dom.window.document.activeElement).toBe(textarea);

            // Fix fields and enable switches -> apply writes only to session draft
            textarea.value = "# 备注\r\n三上悠亜 = 三上悠亚, Yua Mikami";
            textarea.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            const master2 = shell2.querySelector('[data-jhs-actor-field="enable115ActorFolderMatch"]');
            const auto2 = shell2.querySelector('[data-jhs-actor-field="enable115ActorAutoSelect"]');
            const merge2 = shell2.querySelector('[data-jhs-actor-field="enable115ActorMergeFolder"]');
            const parse2 = shell2.querySelector('[data-jhs-actor-field="enable115ActorParseInfo"]');
            master2.checked = true;
            master2.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            auto2.checked = true;
            auto2.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            merge2.checked = true;
            merge2.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            parse2.checked = false;
            parse2.dispatchEvent(new dom.window.Event("change", { bubbles: true }));

            applyBtn.click();
            await vi.waitFor(() => expect(dom.window.document.querySelectorAll('[data-jhs-115-subdialog-shell]')).toHaveLength(0));
            expect(storage.set).not.toHaveBeenCalled();
            expect(session.snapshot()).toMatchObject({
                enable115ActorFolderMatch: true,
                oneOneFiveActorFolderRoot: "/演员库",
                oneOneFiveActorCustomDir: "",
                enable115ActorAutoSelect: true,
                enable115ActorMergeFolder: true,
                oneOneFiveActorMaxResults: 8,
                enable115ActorParseInfo: false,
                oneOneFiveActorOrder: "manual,actor,custom",
            });
            expect(session.snapshot().oneOneFiveActorAliases).toContain("三上悠亜 = 三上悠亚, Yua Mikami");
            expect(host.root.querySelector('[data-jhs-115-subdialog-summary="actor"]').textContent).toContain("根目录");
            session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });

    it("normalizes corrupted order draft to visible default on save, links stacked labels by id, and recovers from pickFolder errors", async () => {
        const { settings } = await loadService({
            enable115ActorFolderMatch: true,
            oneOneFiveActorFolderRoot: "/根",
            oneOneFiveActorCustomDir: "/自定",
            oneOneFiveActorOrder: "bad,order",
        });
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.com/" });
        const $ = jquery(dom.window);
        vi.stubGlobal("$", $);
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", dom.window.document);
        vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
        try {
            const { dialog } = createLayerHarness(dom.window.document);
            const session = new FullSettingsSession(settings);
            const pickFolder = vi.fn().mockRejectedValueOnce(new Error("网络异常"));
            const entry = ensureOne15ActorSubdialogRegistered({ pickFolder });
            openOne115Subdialog({
                document: dom.window.document,
                dialog,
                jquery: $,
                session,
                title: entry.dialogTitle,
                keys: entry.keys,
                renderBody: entry.renderBody,
            });
            const shell = dom.window.document.querySelector('[data-jhs-115-subdialog-shell]');

            // 1) Stacked form fields have explicit matching <label for="..."> and unique ids
            const seenIds = new Set();
            for (const key of ["oneOneFiveActorFolderRoot", "oneOneFiveActorCustomDir", "oneOneFiveActorAliases"]) {
                const row = shell.querySelector(`[data-jhs-actor-row="${key}"]`);
                const control = shell.querySelector(`[data-jhs-actor-field="${key}"]`);
                const label = row.querySelector("label.jhs-115-actor-row__label");
                expect(control.id, `${key} control should have id`).toBeTruthy();
                expect(seenIds.has(control.id)).toBe(false);
                seenIds.add(control.id);
                expect(label, `${key} row should use <label>`).toBeTruthy();
                expect(label.getAttribute("for")).toBe(control.id);
            }

            // 2) pickFolder rejection shows Chinese message, sits outside scroll body above dirty bar, and re-enables the button
            const master = shell.querySelector('[data-jhs-actor-field="enable115ActorFolderMatch"]');
            master.checked = false;
            master.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            const dirtyBanner = shell.querySelector("[data-jhs-115-subdialog-dirty]");
            expect(dirtyBanner.hidden).toBe(false);

            const rootPickBtn = shell.querySelector('[data-jhs-actor-pick="oneOneFiveActorFolderRoot"]');
            rootPickBtn.click();
            const pickError = shell.querySelector("[data-jhs-actor-pick-error]");
            await vi.waitFor(() => {
                expect(pickError.hidden).toBe(false);
                expect(rootPickBtn.disabled).toBe(false);
            });
            expect(pickError.textContent).toContain("选择目录失败");
            expect(pickError.textContent).toContain("网络异常");
            const subBody = shell.querySelector(".jhs-115-subdialog__body");
            expect(subBody.contains(pickError)).toBe(false);
            expect(pickError.parentElement).toBe(shell);
            expect(Boolean(pickError.compareDocumentPosition(dirtyBanner) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

            // 3) Corrupted initial order displays fallback notice and applies default directly without blocking
            const readOrder = () => [...shell.querySelectorAll("[data-jhs-actor-order-row]")].map((el) => el.getAttribute("data-jhs-actor-order-row"));
            expect(readOrder()).toEqual(["actor", "manual", "custom"]);
            const orderHint = shell.querySelector("[data-jhs-actor-order-hint]");
            expect(orderHint.hidden).toBe(false);
            expect(orderHint.textContent).toContain("已回退默认顺序");

            shell.querySelector('[data-jhs-115-subdialog-apply]').click();
            await vi.waitFor(() => expect(dom.window.document.querySelectorAll('[data-jhs-115-subdialog-shell]')).toHaveLength(0));
            expect(session.snapshot().oneOneFiveActorOrder).toBe("actor,manual,custom");
            session.dispose();
        } finally {
            ensureOne15ActorSubdialogRegistered({ pickFolder: null });
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });

    it("hides host-mounted .jhs-btn[hidden] buttons and keeps 3-column desktop subdialog grid with mobile fallback", async () => {
        const { buildUiPrimitivesCss } = await import("../src/core/ui-primitives-styles.js");
        const { ONE115_SUBDIALOG_STYLES } = await import("../src/ui/settings/one115-subdialogs.js");

        const primitivesCss = buildUiPrimitivesCss();
        expect(primitivesCss).toMatch(/\.jhs-btn\[hidden\]\s*\{[^}]*display\s*:\s*none\s*!important/);

        const desktopGridMatch = ONE115_SUBDIALOG_STYLES.match(/\.jhs-115-subdialog-grid\s*\{([^}]*)\}/);
        expect(desktopGridMatch?.[1] || "").toContain("repeat(3, minmax(0, 1fr))");
        const mobileBlock = ONE115_SUBDIALOG_STYLES.slice(ONE115_SUBDIALOG_STYLES.indexOf("@media"));
        expect(mobileBlock).toContain(".jhs-115-subdialog-grid");
        expect(mobileBlock).toContain("grid-template-columns: minmax(0, 1fr);");
        expect(mobileBlock).toContain("min-height: var(--jhs-touch-target);");
    });

    it("overrides global checkbox label inline-flex rule so actor switch rows stay full-width right-aligned grids on desktop and mobile", () => {
        expect(ONE115_ACTOR_SUBDIALOG_STYLES).toMatch(/\.jhs-115-actor-form\s+label\.jhs-115-actor-row:has\([^)]*\)[^{]*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto;/);
        expect(ONE115_ACTOR_SUBDIALOG_STYLES).toMatch(/\.jhs-115-actor-row\s*>\s*\.jhs-switch[^{]*\{[^}]*margin:\s*0;/);
        expect(ONE115_ACTOR_SUBDIALOG_STYLES).toMatch(/\.jhs-115-actor-hint--footer\s*\{[^}]*flex:\s*0\s+0\s+auto;/);
        const actorMobileBlock = ONE115_ACTOR_SUBDIALOG_STYLES.slice(ONE115_ACTOR_SUBDIALOG_STYLES.indexOf("@media"));
        expect(actorMobileBlock).toMatch(/\.jhs-115-actor-form\s+label\.jhs-115-actor-row:has\([^)]*\)[^{]*\{[^}]*min-height:\s*var\(--jhs-touch-target\);/);
    });

    it("prevents subdialog banners from flex shrinking and separates error banner from pick error", async () => {
        const { ONE115_SUBDIALOG_STYLES } = await import("../src/ui/settings/one115-subdialogs.js");
        expect(ONE115_SUBDIALOG_STYLES).toMatch(/\.jhs-115-subdialog__error\s*\{[^}]*flex:\s*0\s+0\s+auto;[^}]*margin:\s*0\s+0\s+var\(--jhs-space-2\);/);
        expect(ONE115_SUBDIALOG_STYLES).toMatch(/\.jhs-115-subdialog__dirty\s*\{[^}]*flex:\s*0\s+0\s+auto;/);
    });
});
