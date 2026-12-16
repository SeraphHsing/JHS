import { describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import jquery from "jquery";
import { JHS_Z_INDEX, buildThemeCss } from "../src/core/theme.js";
import { SettingsRegistry } from "../src/app/settings-registry.js";
import { registerDefaultSettings } from "../src/app/settings-catalog.js";
import { SettingsService } from "../src/services/settings-service.js";
import { ResourceSettingsService, normalizeCloudSetting } from "../src/services/resource-settings-service.js";
import { FullSettingsSession } from "../src/ui/settings/full-settings-session.js";
import { getRegisteredOne15SubdialogEntries } from "../src/ui/settings/one115-subdialogs.js";
import { ensureOne15OrganizeSubdialogRegistered } from "../src/ui/settings/one115-organize-subdialog.js";
import { renderCloudSettings } from "../src/features/settings/resource-settings-controller.js";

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

describe("theme floatingPanel z-index token", () => {
    it("defines floatingPanel strictly below layer and emits symmetric CSS token", () => {
        expect(Number.isSafeInteger(JHS_Z_INDEX.floatingPanel)).toBe(true);
        expect(JHS_Z_INDEX.floatingPanel).toBe(999_990_000);
        expect(JHS_Z_INDEX.floatingPanel).toBeGreaterThan(JHS_Z_INDEX.sheet);
        expect(JHS_Z_INDEX.floatingPanel).toBeLessThan(JHS_Z_INDEX.layer);

        const css = buildThemeCss();
        expect(css).toContain(`--jhs-z-floating-panel: ${JHS_Z_INDEX.floatingPanel};`);
    });
});

describe("115 offline organize settings catalog and sync validation", () => {
    const ORGANIZE_KEYS = [
        "enable115OfflineOrganize",
        "enable115OfflineAutoOrganize",
        "oneOneFiveOfflineDirTemplate",
        "oneOneFiveOfflineFolderTemplate",
        "enable115OfflineFlatten",
        "oneOneFiveOfflineMinSizeMb",
    ];

    it("registers 6 new hidden-surface organize settings and keeps full cloud catalog at 14 rows", () => {
        const registry = new SettingsRegistry();
        registerDefaultSettings(registry);

        const fullCloud = registry.list({ surfaces: ["full"] }).filter((d) => d.section === "cloud");
        expect(fullCloud).toHaveLength(14);
        const full115 = fullCloud.filter((d) => d.key !== "offlineProviderMode" && d.key !== "enable123Offline");
        expect(full115).toHaveLength(12);

        for (const key of ORGANIZE_KEYS) {
            const descriptor = registry.get(key);
            expect(descriptor, `${key} should be registered`).toBeTruthy();
            expect(descriptor.surfaces).toEqual([]);
            expect(typeof descriptor.normalize).toBe("function");
            expect(typeof descriptor.validateSync).toBe("function");
        }

        expect(registry.get("enable115OfflineOrganize").defaultValue).toBe(false);
        expect(registry.get("enable115OfflineAutoOrganize").defaultValue).toBe(false);
        expect(registry.get("oneOneFiveOfflineDirTemplate").defaultValue).toBe("云下载/${actor}");
        expect(registry.get("oneOneFiveOfflineFolderTemplate").defaultValue).toBe("${code}${suffix}");
        expect(registry.get("enable115OfflineFlatten").defaultValue).toBe(false);
        expect(registry.get("oneOneFiveOfflineMinSizeMb")).toMatchObject({
            type: "number",
            defaultValue: 150,
            min: 0,
            max: 100000,
            step: 1,
        });

        const renameDescriptor = registry.get("oneOneFiveRenameTemplate");
        expect(renameDescriptor.surfaces).toEqual(["full"]);
        expect(renameDescriptor.defaultValue).toBe("");
        for (const variable of [
            "${code}", "${prefix}", "${c}", "${crack}", "${ltx}", "${leak}",
            "${vr}", "${res}", "${fps}", "${disc}", "${tags}", "${suffix}",
            "${title}", "${titlezh}", "${actor}", "${actors}", "${maker}", "${series}", "${date}", "${year}",
        ]) {
            expect(renameDescriptor.description).toContain(variable);
        }
        expect(renameDescriptor.description).toContain("原标题");
        expect(renameDescriptor.description).toContain("中文标题");
    });

    it("normalizes and validates organize templates, booleans, and minSizeMb boundaries", () => {
        const registry = new SettingsRegistry();
        registerDefaultSettings(registry);
        const normalizers = registry.normalizers();

        expect(normalizers.enable115OfflineOrganize("true")).toBe(true);
        expect(normalizers.enable115OfflineOrganize("no")).toBe(false);
        expect(normalizers.enable115OfflineAutoOrganize("yes")).toBe(true);
        expect(normalizers.enable115OfflineFlatten("false")).toBe(false);
        expect(normalizers.oneOneFiveOfflineDirTemplate("  云下载/${actor}/${year}  ")).toBe("云下载/${actor}/${year}");
        expect(normalizers.oneOneFiveOfflineFolderTemplate("  ${code}${suffix}  ")).toBe("${code}${suffix}");
        expect(normalizers.oneOneFiveOfflineMinSizeMb(0)).toBe(0);
        expect(normalizers.oneOneFiveOfflineMinSizeMb("0")).toBe(0);
        expect(normalizers.oneOneFiveOfflineMinSizeMb("")).toBe(150);
        expect(normalizers.oneOneFiveOfflineMinSizeMb(null)).toBe(150);
        expect(normalizers.oneOneFiveOfflineMinSizeMb(Number.NaN)).toBe(150);
        expect(normalizers.oneOneFiveOfflineMinSizeMb(-10)).toBe(0);
        expect(normalizers.oneOneFiveOfflineMinSizeMb(200000)).toBe(100000);
        expect(normalizers.oneOneFiveOfflineMinSizeMb(149.6)).toBe(150);

        for (const boolKey of ["enable115OfflineOrganize", "enable115OfflineAutoOrganize", "enable115OfflineFlatten"]) {
            expect(registry.validateSync(boolKey, true)).toBe(true);
            expect(registry.validateSync(boolKey, false)).toBe(true);
            expect(() => registry.validateSync(boolKey, "invalid")).toThrow(boolKey);
            expect(() => registry.validateSync(boolKey, 123)).toThrow(boolKey);
        }

        expect(registry.validateSync("oneOneFiveOfflineDirTemplate", "云下载/${actor}")).toBe(true);
        expect(registry.validateSync("oneOneFiveOfflineDirTemplate", "/云下载/${maker}/${code}")).toBe(true);
        expect(registry.validateSync("oneOneFiveOfflineDirTemplate", "")).toBe(true);
        for (const badDir of ["../escape", "云下载/../x", "云下载\\actor", "bad:dir", "bad*dir", "bad?dir", 'bad"dir', "bad<dir>", "bad|dir", "bad\u0000dir", "bad\u0007dir", "a".repeat(241), "/", ".", 123]) {
            expect(() => registry.validateSync("oneOneFiveOfflineDirTemplate", badDir)).toThrow("oneOneFiveOfflineDirTemplate");
        }

        expect(registry.validateSync("oneOneFiveOfflineFolderTemplate", "${code}${suffix}")).toBe(true);
        expect(registry.validateSync("oneOneFiveOfflineFolderTemplate", "")).toBe(true);
        for (const badFolder of ["a/b", "/root", "../up", "a..b", "a\\b", "a:b", "a*b", "a?b", 'a"b', "a<b", "a>b", "a|b", "bad\u0001", "a".repeat(241), ".", 42]) {
            expect(() => registry.validateSync("oneOneFiveOfflineFolderTemplate", badFolder)).toThrow("oneOneFiveOfflineFolderTemplate");
        }

        expect(registry.validateSync("oneOneFiveOfflineMinSizeMb", 0)).toBe(true);
        expect(registry.validateSync("oneOneFiveOfflineMinSizeMb", 150)).toBe(true);
        expect(registry.validateSync("oneOneFiveOfflineMinSizeMb", 100000)).toBe(true);
        for (const badSize of [-1, 100001, 12.5, Number.NaN, Infinity, "150", null, undefined, false]) {
            expect(() => registry.validateSync("oneOneFiveOfflineMinSizeMb", badSize)).toThrow("oneOneFiveOfflineMinSizeMb");
        }
    });

    it("integrates all 6 organize settings cleanly with ResourceSettingsService", async () => {
        const { resources, values } = await loadService();
        expect(resources.getCloudSettings()).toMatchObject({
            enable115OfflineOrganize: false,
            enable115OfflineAutoOrganize: false,
            oneOneFiveOfflineDirTemplate: "云下载/${actor}",
            oneOneFiveOfflineFolderTemplate: "${code}${suffix}",
            enable115OfflineFlatten: false,
            oneOneFiveOfflineMinSizeMb: 150,
            oneOneFiveRenameTemplate: "",
        });

        await resources.saveCloudSettings({
            enable115OfflineOrganize: true,
            enable115OfflineAutoOrganize: true,
            oneOneFiveOfflineDirTemplate: " /归档/${maker}/${actor} ",
            oneOneFiveOfflineFolderTemplate: " ${code} - ${title} ",
            enable115OfflineFlatten: true,
            oneOneFiveOfflineMinSizeMb: 0,
            oneOneFiveRenameTemplate: " ${code}${suffix} ",
        });
        await resources.saveCloudSettings({ enable115Offline: true });

        expect(values.get("enable115OfflineOrganize")).toBe(true);
        expect(values.get("enable115OfflineAutoOrganize")).toBe(true);
        expect(values.get("oneOneFiveOfflineDirTemplate")).toBe("/归档/${maker}/${actor}");
        expect(values.get("oneOneFiveOfflineFolderTemplate")).toBe("${code} - ${title}");
        expect(values.get("enable115OfflineFlatten")).toBe(true);
        expect(values.get("oneOneFiveOfflineMinSizeMb")).toBe(0);
        expect(values.get("oneOneFiveRenameTemplate")).toBe("${code}${suffix}");

        expect(() => normalizeCloudSetting("oneOneFiveOfflineFolderTemplate", "a/b")).toThrow("115");
    });
});

describe("115 offline organize subdialog UI-02(1)", () => {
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

    it("keeps module import pure, registers idempotently, and handles draft apply/cancel/validation/sync", async () => {
        // Importing the module alone must not register entries or touch DOM.
        expect(getRegisteredOne15SubdialogEntries().some((entry) => entry.id === "organize")).toBe(false);

        const first = ensureOne15OrganizeSubdialogRegistered();
        const second = ensureOne15OrganizeSubdialogRegistered();
        expect(first.id).toBe("organize");
        expect(second).toBe(first);
        expect(getRegisteredOne15SubdialogEntries().filter((entry) => entry.id === "organize")).toHaveLength(1);

        const { settings, storage, resources } = await loadService({
            oneOneFiveRenameTemplate: "${code}",
        });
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
            const defaults = Object.fromEntries(
                registry.list().filter((d) => d.defaultValue !== undefined).map((d) => [d.key, d.defaultValue]),
            );
            const session = new FullSettingsSession(settings, defaults);
            const { dialog } = createLayerHarness(dom.window.document);
            const setupEscClose = vi.fn();
            const releaseEscClose = vi.fn();
            const owner = {
                jquery: $,
                document: dom.window.document,
                utils: { setupEscClose, releaseEscClose, getDialogArea: () => ["720px", "700px"] },
                fullSettings: session,
                fullResources: resources,
                _settingsDialog: { session, scope: null },
                getRuntimeService: (name) => (name === "settingsRegistry" ? registry : name === "dialog" ? dialog : null),
                notifications: { error: vi.fn() },
                checkOneOneFiveLogin: vi.fn(),
            };

            renderCloudSettings(owner, root, resources.getCloudSettings());
            const entryHost = root.find("[data-jhs-115-subdialogs]");
            expect(entryHost.prop("hidden")).toBe(false);
            expect(root.find('[data-jhs-115-subdialog-summary="organize"]').text()).toBe("未开启");
            const trigger = root.find('[data-jhs-115-subdialog="organize"]')[0];
            expect(trigger).toBeTruthy();

            // 1) Open subdialog: sub-controls disabled when master switch is off
            trigger.focus();
            trigger.click();
            const shell = dom.window.document.querySelector("[data-jhs-115-subdialog-shell]");
            expect(shell).toBeTruthy();
            const masterToggle = shell.querySelector('[data-jhs-organize-field="enable115OfflineOrganize"]');
            const autoToggle = shell.querySelector('[data-jhs-organize-field="enable115OfflineAutoOrganize"]');
            const dirInput = shell.querySelector('[data-jhs-organize-field="oneOneFiveOfflineDirTemplate"]');
            const folderInput = shell.querySelector('[data-jhs-organize-field="oneOneFiveOfflineFolderTemplate"]');
            const flattenToggle = shell.querySelector('[data-jhs-organize-field="enable115OfflineFlatten"]');
            const minSizeInput = shell.querySelector('[data-jhs-organize-field="oneOneFiveOfflineMinSizeMb"]');
            const renameInput = shell.querySelector('[data-jhs-organize-field="oneOneFiveRenameTemplate"]');
            const dirtyBadge = shell.querySelector("[data-jhs-115-subdialog-dirty]");

            expect(masterToggle.checked).toBe(false);
            expect(autoToggle.disabled).toBe(true);
            expect(dirInput.disabled).toBe(true);
            expect(folderInput.disabled).toBe(true);
            expect(flattenToggle.disabled).toBe(true);
            expect(minSizeInput.disabled).toBe(true);
            expect(renameInput.disabled).toBe(false);
            expect(renameInput.value).toBe("${code}");
            expect(dirtyBadge.hidden).toBe(true);

            // Enable master toggle -> child controls unlock
            masterToggle.checked = true;
            masterToggle.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            expect(autoToggle.disabled).toBe(false);
            expect(dirInput.disabled).toBe(false);
            expect(folderInput.disabled).toBe(false);
            expect(flattenToggle.disabled).toBe(false);
            expect(minSizeInput.disabled).toBe(false);
            expect(dirtyBadge.hidden).toBe(false);

            // Enable flatten -> folder template disabled with hint
            flattenToggle.checked = true;
            flattenToggle.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            expect(folderInput.disabled).toBe(true);
            expect(shell.querySelector("[data-jhs-organize-flatten-hint]").hidden).toBe(false);
            flattenToggle.checked = false;
            flattenToggle.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            expect(folderInput.disabled).toBe(false);

            // Invalid folder template blocks apply and focuses field
            folderInput.value = "a/b";
            folderInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            expect(shell.querySelector('[role="alert"]').textContent).toContain("/");
            shell.querySelector("[data-jhs-115-subdialog-apply]").click();
            expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(1);
            expect(dom.window.document.activeElement).toBe(folderInput);

            // Cancel discards changes and restores focus
            shell.querySelector("[data-jhs-115-subdialog-cancel]").click();
            expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(0);
            expect(session.snapshot().enable115OfflineOrganize).toBe(false);
            expect(root.find("#oneOneFiveRenameTemplate").val()).toBe("${code}");
            expect(dom.window.document.activeElement).toBe(trigger);

            // 2) Reopen -> edit all 7 valid fields -> apply updates draft + main form rename input + summary
            trigger.click();
            const shell2 = dom.window.document.querySelector("[data-jhs-115-subdialog-shell]");
            const m2 = shell2.querySelector('[data-jhs-organize-field="enable115OfflineOrganize"]');
            const a2 = shell2.querySelector('[data-jhs-organize-field="enable115OfflineAutoOrganize"]');
            const d2 = shell2.querySelector('[data-jhs-organize-field="oneOneFiveOfflineDirTemplate"]');
            const f2 = shell2.querySelector('[data-jhs-organize-field="oneOneFiveOfflineFolderTemplate"]');
            const s2 = shell2.querySelector('[data-jhs-organize-field="oneOneFiveOfflineMinSizeMb"]');
            const r2 = shell2.querySelector('[data-jhs-organize-field="oneOneFiveRenameTemplate"]');

            m2.checked = true;
            m2.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            a2.checked = true;
            a2.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            d2.value = " 云下载/${maker}/${actor} ";
            d2.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            f2.value = "${code} ${title}";
            f2.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            s2.value = "0";
            s2.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            r2.value = "${code} ${actor}${suffix}";
            r2.dispatchEvent(new dom.window.Event("input", { bubbles: true }));

            shell2.querySelector("[data-jhs-115-subdialog-apply]").click();
            await vi.waitFor(() => expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(0));

            expect(session.snapshot()).toMatchObject({
                enable115OfflineOrganize: true,
                enable115OfflineAutoOrganize: true,
                oneOneFiveOfflineDirTemplate: "云下载/${maker}/${actor}",
                oneOneFiveOfflineFolderTemplate: "${code} ${title}",
                enable115OfflineFlatten: false,
                oneOneFiveOfflineMinSizeMb: 0,
                oneOneFiveRenameTemplate: "${code} ${actor}${suffix}",
            });
            expect(root.find("#oneOneFiveRenameTemplate").val()).toBe("${code} ${actor}${suffix}");
            expect(root.find('[data-jhs-115-subdialog-summary="organize"]').text()).toBe("已开启 · 自动");
            expect(storage.set).not.toHaveBeenCalled();

            session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });

    it("supports 20 variable chips with disabled-field fallback, live preview updates, blocks invalid minSizeMb, stays XSS-safe, and rolls back on Esc/discard", async () => {
        ensureOne15OrganizeSubdialogRegistered();
        const { settings, storage, resources } = await loadService({
            enable115OfflineOrganize: false,
            oneOneFiveRenameTemplate: "${code}",
        });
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
            const defaults = Object.fromEntries(
                registry.list().filter((d) => d.defaultValue !== undefined).map((d) => [d.key, d.defaultValue]),
            );
            const session = new FullSettingsSession(settings, defaults);
            const { dialog } = createLayerHarness(dom.window.document);
            const owner = {
                jquery: $,
                document: dom.window.document,
                utils: { setupEscClose: vi.fn(), releaseEscClose: vi.fn(), getDialogArea: () => ["720px", "700px"] },
                fullSettings: session,
                fullResources: resources,
                _settingsDialog: { session, scope: null },
                getRuntimeService: (name) => (name === "settingsRegistry" ? registry : name === "dialog" ? dialog : null),
                notifications: { error: vi.fn() },
                checkOneOneFiveLogin: vi.fn(),
            };

            renderCloudSettings(owner, root, resources.getCloudSettings());
            const trigger = root.find('[data-jhs-115-subdialog="organize"]')[0];
            trigger.focus();
            trigger.click();

            const shell = dom.window.document.querySelector("[data-jhs-115-subdialog-shell]");
            const chips = [...shell.querySelectorAll(".jhs-115-organize-var-chip")];
            expect(chips).toHaveLength(20);
            expect(chips.map((c) => c.querySelector("code")?.textContent)).toEqual([
                "${code}", "${prefix}", "${c}", "${crack}", "${ltx}", "${leak}",
                "${vr}", "${res}", "${fps}", "${disc}", "${tags}", "${suffix}",
                "${title}", "${titlezh}", "${actor}", "${actors}", "${maker}", "${series}", "${date}", "${year}",
            ]);
            expect(chips[12].querySelector("span")?.textContent).toBe("原标题");
            expect(chips[13].querySelector("span")?.textContent).toBe("中文标题");

            const masterToggle = shell.querySelector('[data-jhs-organize-field="enable115OfflineOrganize"]');
            const flattenToggle = shell.querySelector('[data-jhs-organize-field="enable115OfflineFlatten"]');
            const dirInput = shell.querySelector('[data-jhs-organize-field="oneOneFiveOfflineDirTemplate"]');
            const folderInput = shell.querySelector('[data-jhs-organize-field="oneOneFiveOfflineFolderTemplate"]');
            const renameInput = shell.querySelector('[data-jhs-organize-field="oneOneFiveRenameTemplate"]');
            const previewDir = shell.querySelector('[data-jhs-organize-preview="dir"]');
            const previewFolder = shell.querySelector('[data-jhs-organize-preview="folder"]');
            const previewFile = shell.querySelector('[data-jhs-organize-preview="file"]');
            expect(previewDir).toBeTruthy();
            expect(previewFolder).toBeTruthy();
            expect(previewFile).toBeTruthy();
            expect(previewFolder.textContent).toBe("START-657-C-4K");
            expect(previewFile.textContent).toBe("START-657.mp4");

            masterToggle.checked = true;
            masterToggle.dispatchEvent(new dom.window.Event("change", { bubbles: true }));

            // Insert into focused dirInput at selection range
            dirInput.value = "归档/";
            dirInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            dirInput.focus();
            dirInput.setSelectionRange(3, 3);
            chips[14].click(); // ${actor}
            expect(dirInput.value).toBe("归档/${actor}");
            expect(previewDir.textContent).toContain("归档/");

            // Insert ${titlezh} into renameInput and check live preview updates
            renameInput.focus();
            renameInput.value = "${code} ";
            renameInput.setSelectionRange(8, 8);
            chips[13].click(); // ${titlezh}
            expect(renameInput.value).toBe("${code} ${titlezh}");
            expect(previewFile.textContent).toBe("START-657 秘密加班课程.mp4");
            expect(previewFile.textContent).not.toContain("START-657-C-4K.mp4");

            // Update folderInput and verify live folder preview
            folderInput.value = "${code} ${titlezh}";
            folderInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            expect(previewFolder.textContent).toMatch(/^START-657 .+/);

            // Focus folderInput then disable it via flatten -> chip click falls back to renameInput
            renameInput.value = "${code}";
            renameInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            folderInput.focus();
            flattenToggle.checked = true;
            flattenToggle.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            expect(folderInput.disabled).toBe(true);
            expect(previewFolder.textContent).toContain("不建外层夹");
            chips[11].click(); // ${suffix}
            expect(renameInput.value).toBe("${code}${suffix}");
            expect(previewFile.textContent).toBe("START-657-C-4K.mp4");

            // Apply after chip clicks must preserve chip-inserted template values in draft
            shell.querySelector("[data-jhs-115-subdialog-apply]").click();
            await vi.waitFor(() => expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(0));
            expect(session.snapshot().oneOneFiveOfflineDirTemplate).toBe("归档/${actor}");
            expect(session.snapshot().oneOneFiveRenameTemplate).toBe("${code}${suffix}");

            // Reopen to verify invalid minSizeMb inputs block apply and Esc discards edits
            session.discard();
            root.data("jhsOne115SubdialogRefresh")?.(session.snapshot());
            trigger.focus();
            trigger.click();
            const shellMid = dom.window.document.querySelector("[data-jhs-115-subdialog-shell]");
            const mMid = shellMid.querySelector('[data-jhs-organize-field="enable115OfflineOrganize"]');
            const minSizeInput = shellMid.querySelector('[data-jhs-organize-field="oneOneFiveOfflineMinSizeMb"]');
            mMid.checked = true;
            mMid.dispatchEvent(new dom.window.Event("change", { bubbles: true }));

            // Invalid minSizeMb inputs block apply and keep subdialog open
            for (const badSize of ["", "-1", "12.5", "100001"]) {
                minSizeInput.value = badSize;
                minSizeInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
                shellMid.querySelector("[data-jhs-115-subdialog-apply]").click();
                expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(1);
                expect(shellMid.querySelector('[role="alert"]').textContent.trim().length).toBeGreaterThan(0);
            }

            // Esc closes subdialog without touching session draft
            shellMid.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(0);
            expect(session.snapshot().enable115OfflineOrganize).toBe(false);
            expect(session.snapshot().oneOneFiveRenameTemplate).toBe("${code}");
            expect(dom.window.document.activeElement).toBe(trigger);

            // Reopen with XSS payload -> stays plain text without injecting DOM nodes, and discard() rolls everything back
            trigger.click();
            const shell2 = dom.window.document.querySelector("[data-jhs-115-subdialog-shell]");
            const m2 = shell2.querySelector('[data-jhs-organize-field="enable115OfflineOrganize"]');
            const r2 = shell2.querySelector('[data-jhs-organize-field="oneOneFiveRenameTemplate"]');
            m2.checked = true;
            m2.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            const xssPayload = '<img src=x onerror="alert(1)">${code}';
            r2.value = xssPayload;
            r2.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            expect(shell2.querySelectorAll("img, script")).toHaveLength(0);

            shell2.querySelector("[data-jhs-115-subdialog-apply]").click();
            await vi.waitFor(() => expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(0));
            expect(root.find("#oneOneFiveRenameTemplate").val()).toBe(xssPayload);
            expect(root.find("#oneOneFiveRenameTemplate").find("img, script")).toHaveLength(0);

            session.discard();
            root.data("jhsOne115SubdialogRefresh")?.(session.snapshot());
            expect(session.snapshot().enable115OfflineOrganize).toBe(false);
            expect(session.snapshot().oneOneFiveRenameTemplate).toBe("${code}");
            expect(root.find("#oneOneFiveRenameTemplate").val()).toBe("${code}");
            expect(root.find('[data-jhs-115-subdialog-summary="organize"]').text()).toBe("未开启");
            expect(storage.set).not.toHaveBeenCalled();

            session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });
});
