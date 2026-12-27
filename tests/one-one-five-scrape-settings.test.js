import { describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import jquery from "jquery";
import { SettingsRegistry } from "../src/app/settings-registry.js";
import { registerDefaultSettings } from "../src/app/settings-catalog.js";
import { SettingsService } from "../src/services/settings-service.js";
import { ResourceSettingsService, normalizeCloudSetting } from "../src/services/resource-settings-service.js";
import { FullSettingsSession } from "../src/ui/settings/full-settings-session.js";
import { validateDescriptorSync } from "../src/app/settings-sync-validation.js";
import { emptySyncModel, projectSyncData, validateSyncState, versionSyncDiff } from "../src/core/webdav-sync-model.js";
import { getRegisteredOne15SubdialogEntries } from "../src/ui/settings/one115-subdialogs.js";
import {
    ONE115_SCRAPE_SUBDIALOG_STYLES,
    ensureOne15ScrapeSubdialogRegistered,
    formatOne15ScrapeSummary,
} from "../src/ui/settings/one115-scrape-subdialog.js";
import { renderCloudSettings } from "../src/features/settings/resource-settings-controller.js";
import { prebuildStyles } from "../scripts/prebuild-styles.mjs";
import { collectStaticResources } from "../scripts/pack-static-resources.mjs";
import { readFile } from "node:fs/promises";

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

describe("115 scrape package settings catalog and sync validation", () => {
    const SCRAPE_KEYS = [
        "enable115OfflineScrape",
        "enable115ScrapeThumb",
        "enable115ScrapeExtrafanart",
        "oneOneFiveScrapeExtrafanartLimit",
    ];

    it("registers 4 hidden-surface scrape settings without expanding the 14-row cloud catalog", () => {
        const registry = new SettingsRegistry();
        registerDefaultSettings(registry);

        const fullCloud = registry.list({ surfaces: ["full"] }).filter((d) => d.section === "cloud");
        expect(fullCloud).toHaveLength(14);
        const full115 = fullCloud.filter((d) => d.key !== "offlineProviderMode" && d.key !== "enable123Offline");
        expect(full115).toHaveLength(12);

        for (const key of SCRAPE_KEYS) {
            const descriptor = registry.get(key);
            expect(descriptor, `${key} should be registered`).toBeTruthy();
            expect(descriptor.section).toBe("cloud");
            expect(descriptor.surfaces).toEqual([]);
            expect(typeof descriptor.normalize).toBe("function");
            expect(typeof descriptor.validateSync).toBe("function");
        }

        expect(registry.get("enable115OfflineScrape").defaultValue).toBe(false);
        expect(registry.get("enable115ScrapeThumb").defaultValue).toBe(true);
        expect(registry.get("enable115ScrapeExtrafanart").defaultValue).toBe(false);
        expect(registry.get("oneOneFiveScrapeExtrafanartLimit")).toMatchObject({
            type: "number",
            defaultValue: 6,
            min: 1,
            max: 15,
            step: 1,
            integer: true,
        });
    });

    it("normalizes and validates scrape booleans and extrafanart limit bounds (1..15)", () => {
        const registry = new SettingsRegistry();
        registerDefaultSettings(registry);
        const normalizers = registry.normalizers();

        expect(normalizers.enable115OfflineScrape("true")).toBe(true);
        expect(normalizers.enable115OfflineScrape("no")).toBe(false);
        expect(normalizers.enable115ScrapeThumb(null)).toBe(true);
        expect(normalizers.enable115ScrapeThumb("false")).toBe(false);
        expect(normalizers.enable115ScrapeThumb("invalid")).toBe(true);
        expect(normalizers.enable115ScrapeExtrafanart("yes")).toBe(true);
        expect(normalizers.enable115ScrapeExtrafanart(null)).toBe(false);

        expect(normalizers.oneOneFiveScrapeExtrafanartLimit(6)).toBe(6);
        expect(normalizers.oneOneFiveScrapeExtrafanartLimit("10")).toBe(10);
        expect(normalizers.oneOneFiveScrapeExtrafanartLimit(0)).toBe(1);
        expect(normalizers.oneOneFiveScrapeExtrafanartLimit(-5)).toBe(1);
        expect(normalizers.oneOneFiveScrapeExtrafanartLimit(20)).toBe(15);
        expect(normalizers.oneOneFiveScrapeExtrafanartLimit("")).toBe(6);
        expect(normalizers.oneOneFiveScrapeExtrafanartLimit(null)).toBe(6);
        expect(normalizers.oneOneFiveScrapeExtrafanartLimit(Number.NaN)).toBe(6);
        expect(normalizers.oneOneFiveScrapeExtrafanartLimit(7.6)).toBe(8);

        for (const boolKey of ["enable115OfflineScrape", "enable115ScrapeThumb", "enable115ScrapeExtrafanart"]) {
            expect(registry.validateSync(boolKey, true)).toBe(true);
            expect(registry.validateSync(boolKey, false)).toBe(true);
            expect(() => registry.validateSync(boolKey, "invalid")).toThrow(boolKey);
            expect(() => registry.validateSync(boolKey, 1)).toThrow(boolKey);
        }

        expect(registry.validateSync("oneOneFiveScrapeExtrafanartLimit", 1)).toBe(true);
        expect(registry.validateSync("oneOneFiveScrapeExtrafanartLimit", 6)).toBe(true);
        expect(registry.validateSync("oneOneFiveScrapeExtrafanartLimit", 15)).toBe(true);
        for (const badLimit of [0, -1, 16, 2.5, Number.NaN, Infinity, "6", null, undefined, false]) {
            expect(() => registry.validateSync("oneOneFiveScrapeExtrafanartLimit", badLimit)).toThrow("oneOneFiveScrapeExtrafanartLimit");
        }
    });

    it("integrates all 4 scrape settings with ResourceSettingsService", async () => {
        const { resources, values } = await loadService();
        expect(resources.getCloudSettings()).toMatchObject({
            enable115OfflineScrape: false,
            enable115ScrapeThumb: true,
            enable115ScrapeExtrafanart: false,
            oneOneFiveScrapeExtrafanartLimit: 6,
        });

        await resources.saveCloudSettings({
            enable115OfflineScrape: true,
            enable115ScrapeThumb: false,
            enable115ScrapeExtrafanart: true,
            oneOneFiveScrapeExtrafanartLimit: 12,
        });
        await resources.saveCloudSettings({ enable115Offline: true });

        expect(values.get("enable115OfflineScrape")).toBe(true);
        expect(values.get("enable115ScrapeThumb")).toBe(false);
        expect(values.get("enable115ScrapeExtrafanart")).toBe(true);
        expect(values.get("oneOneFiveScrapeExtrafanartLimit")).toBe(12);
        expect(normalizeCloudSetting("enable115ScrapeThumb", undefined)).toBe(true);
        expect(normalizeCloudSetting("oneOneFiveScrapeExtrafanartLimit", 99)).toBe(15);

        const registry = new SettingsRegistry();
        registerDefaultSettings(registry);
        const validateSetting = (key, value) => registry.validateSync(key, value);
        expect(validateDescriptorSync(registry.get("enable115OfflineScrape"), true)).toBe(true);
        expect(validateDescriptorSync(registry.get("enable115ScrapeThumb"), false)).toBe(true);
        expect(validateDescriptorSync(registry.get("enable115ScrapeExtrafanart"), true)).toBe(true);
        expect(validateDescriptorSync(registry.get("oneOneFiveScrapeExtrafanartLimit"), 1)).toBe(true);
        expect(validateDescriptorSync(registry.get("oneOneFiveScrapeExtrafanartLimit"), 15)).toBe(true);
        expect(validateDescriptorSync(registry.get("oneOneFiveScrapeExtrafanartLimit"), 3.5)).toBe(false);

        const validSyncState = versionSyncDiff(emptySyncModel(), {}, projectSyncData({
            setting: {
                enable115OfflineScrape: true,
                enable115ScrapeThumb: false,
                enable115ScrapeExtrafanart: true,
                oneOneFiveScrapeExtrafanartLimit: 15,
            },
        }), [1, "11111111-1111-4111-8111-111111111111"]).model;
        expect(validateSyncState(validSyncState, validateSetting)).toBe(validSyncState);

        const invalidSyncState = versionSyncDiff(emptySyncModel(), {}, projectSyncData({
            setting: { oneOneFiveScrapeExtrafanartLimit: 16 },
        }), [1, "11111111-1111-4111-8111-111111111111"]).model;
        expect(() => validateSyncState(invalidSyncState, validateSetting)).toThrow("oneOneFiveScrapeExtrafanartLimit");
    });
});

describe("115 scrape package subdialog UI-02(2)", () => {
    it("formats card summaries accurately across enabled and optional flags", () => {
        expect(formatOne15ScrapeSummary({})).toBe("未开启");
        expect(formatOne15ScrapeSummary({ enable115OfflineScrape: false, enable115ScrapeThumb: true })).toBe("未开启");
        expect(formatOne15ScrapeSummary({
            enable115OfflineScrape: true,
            enable115ScrapeThumb: false,
            enable115ScrapeExtrafanart: false,
        })).toBe("已开启 · 标准包");
        expect(formatOne15ScrapeSummary({
            enable115OfflineScrape: true,
            enable115ScrapeThumb: true,
            enable115ScrapeExtrafanart: false,
        })).toBe("已开启 · 含缩略图");
        expect(formatOne15ScrapeSummary({
            enable115OfflineScrape: true,
            enable115ScrapeThumb: false,
            enable115ScrapeExtrafanart: true,
            oneOneFiveScrapeExtrafanartLimit: 8,
        })).toBe("已开启 · 剧照 8 张");
        expect(formatOne15ScrapeSummary({
            enable115OfflineScrape: true,
            enable115ScrapeThumb: true,
            enable115ScrapeExtrafanart: true,
            oneOneFiveScrapeExtrafanartLimit: 6,
        })).toBe("已开启 · 含缩略图 · 剧照 6 张");
    });

    it("keeps import pure, registers idempotently alongside organize card, enforces cascading disable/validation, and syncs draft", async () => {
        // Importing alone must not register entries or mutate DOM.
        expect(getRegisteredOne15SubdialogEntries().some((entry) => entry.id === "scrape")).toBe(false);

        const first = ensureOne15ScrapeSubdialogRegistered();
        const second = ensureOne15ScrapeSubdialogRegistered();
        expect(first.id).toBe("scrape");
        expect(first.title).toBe("媒体库刮削包");
        expect(first.dialogTitle).toBe("115 媒体库刮削包配置");
        expect(second).toBe(first);
        expect(getRegisteredOne15SubdialogEntries().filter((entry) => entry.id === "scrape")).toHaveLength(1);

        const { settings, storage, resources } = await loadService({
            enable115OfflineOrganize: false,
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
            expect(root.find("#cloud-settings-catalog .jhs-setting-row")).toHaveLength(14);
            expect(root.find('[data-jhs-cloud-group="115"] .jhs-setting-row')).toHaveLength(12);
            expect(root.find('[data-jhs-115-subdialog]')).toHaveLength(4);
            expect(root.find('[data-jhs-115-subdialog="organize"]')).toHaveLength(1);
            expect(root.find('[data-jhs-115-subdialog="scrape"]')).toHaveLength(1);
            expect(root.find('[data-jhs-115-subdialog="actor"]')).toHaveLength(1);
            expect(root.find('[data-jhs-115-subdialog="web"]')).toHaveLength(1);
            expect(root.find('[data-jhs-115-subdialog-summary="scrape"]').text()).toBe("未开启");

            const trigger = root.find('[data-jhs-115-subdialog="scrape"]')[0];
            trigger.focus();
            trigger.click();

            const shell = dom.window.document.querySelector("[data-jhs-115-subdialog-shell]");
            expect(shell).toBeTruthy();

            const scrapeToggle = shell.querySelector('[data-jhs-scrape-field="enable115OfflineScrape"]');
            const thumbToggle = shell.querySelector('[data-jhs-scrape-field="enable115ScrapeThumb"]');
            const extrafanartToggle = shell.querySelector('[data-jhs-scrape-field="enable115ScrapeExtrafanart"]');
            const limitInput = shell.querySelector('[data-jhs-scrape-field="oneOneFiveScrapeExtrafanartLimit"]');
            const thumbRow = shell.querySelector('[data-jhs-scrape-row="enable115ScrapeThumb"]');
            const extrafanartRow = shell.querySelector('[data-jhs-scrape-row="enable115ScrapeExtrafanart"]');
            const limitRow = shell.querySelector('[data-jhs-scrape-row="oneOneFiveScrapeExtrafanartLimit"]');
            const organizeHint = shell.querySelector("[data-jhs-scrape-organize-hint]");
            const notice = shell.querySelector("[data-jhs-scrape-notice]");

            // Organize disabled -> show gentle hint; explain media-library readonly & flatten rules
            expect(organizeHint.hidden).toBe(false);
            expect(organizeHint.textContent).toContain("需同时开启离线整理后自动刮削才会生效");
            expect(notice.textContent).toContain("media-library");
            expect(notice.textContent).toContain("纯只读");
            expect(notice.textContent).toContain("视频并入离线目录");
            expect(notice.textContent).toContain("<视频基名>");
            expect(notice.textContent).toContain("extrafanart");

            // Master switch off -> 3 child controls disabled
            expect(scrapeToggle.checked).toBe(false);
            expect(thumbToggle.checked).toBe(true);
            expect(extrafanartToggle.checked).toBe(false);
            expect(limitInput.value).toBe("6");
            expect(thumbToggle.disabled).toBe(true);
            expect(extrafanartToggle.disabled).toBe(true);
            expect(limitInput.disabled).toBe(true);
            expect(thumbRow.classList.contains("is-disabled")).toBe(true);
            expect(extrafanartRow.classList.contains("is-disabled")).toBe(true);
            expect(limitRow.classList.contains("is-disabled")).toBe(true);

            // Enable master switch -> thumb & extrafanart unlock, limit stays disabled while extrafanart is off
            scrapeToggle.checked = true;
            scrapeToggle.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            expect(thumbToggle.disabled).toBe(false);
            expect(extrafanartToggle.disabled).toBe(false);
            expect(thumbRow.classList.contains("is-disabled")).toBe(false);
            expect(extrafanartRow.classList.contains("is-disabled")).toBe(false);
            expect(limitInput.disabled).toBe(true);
            expect(limitRow.classList.contains("is-disabled")).toBe(true);

            // Enable extrafanart -> limit unlocks
            extrafanartToggle.checked = true;
            extrafanartToggle.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            expect(limitInput.disabled).toBe(false);
            expect(limitRow.classList.contains("is-disabled")).toBe(false);

            // Invalid integer / out-of-range inputs block apply and show role="alert" message
            for (const badValue of ["", "0", "16", "2.5", "6.0", "abc"]) {
                limitInput.value = badValue;
                limitInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
                shell.querySelector("[data-jhs-115-subdialog-apply]").click();
                expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(1);
                expect(shell.querySelector('[role="alert"]').textContent.trim().length).toBeGreaterThan(0);
                expect(dom.window.document.activeElement).toBe(limitInput);
            }

            // Esc closes only subdialog without touching session draft and restores focus
            shell.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(0);
            expect(session.snapshot().enable115OfflineScrape).toBe(false);
            expect(session.snapshot().oneOneFiveScrapeExtrafanartLimit).toBe(6);
            expect(dom.window.document.activeElement).toBe(trigger);

            // Reopen with organize enabled -> hint hidden -> apply valid changes to draft
            await session.patch({ enable115OfflineOrganize: true });
            trigger.click();
            const shell2 = dom.window.document.querySelector("[data-jhs-115-subdialog-shell]");
            expect(shell2.querySelector("[data-jhs-scrape-organize-hint]").hidden).toBe(true);

            const s2 = shell2.querySelector('[data-jhs-scrape-field="enable115OfflineScrape"]');
            const t2 = shell2.querySelector('[data-jhs-scrape-field="enable115ScrapeThumb"]');
            const e2 = shell2.querySelector('[data-jhs-scrape-field="enable115ScrapeExtrafanart"]');
            const l2 = shell2.querySelector('[data-jhs-scrape-field="oneOneFiveScrapeExtrafanartLimit"]');
            s2.checked = true;
            s2.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            t2.checked = true;
            t2.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            e2.checked = true;
            e2.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            l2.value = "9";
            l2.dispatchEvent(new dom.window.Event("input", { bubbles: true }));

            shell2.querySelector("[data-jhs-115-subdialog-apply]").click();
            await vi.waitFor(() => expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(0));

            expect(session.snapshot()).toMatchObject({
                enable115OfflineScrape: true,
                enable115ScrapeThumb: true,
                enable115ScrapeExtrafanart: true,
                oneOneFiveScrapeExtrafanartLimit: 9,
            });
            expect(root.find('[data-jhs-115-subdialog-summary="scrape"]').text()).toBe("已开启 · 含缩略图 · 剧照 9 张");
            expect(storage.set).not.toHaveBeenCalled();

            session.discard();
            root.data("jhsOne115SubdialogRefresh")?.(session.snapshot());
            expect(root.find('[data-jhs-115-subdialog-summary="scrape"]').text()).toBe("未开启");

            // Cancel button must also leave draft untouched and restore focus to trigger
            trigger.focus();
            trigger.click();
            const shellCancel = dom.window.document.querySelector("[data-jhs-115-subdialog-shell]");
            const sc = shellCancel.querySelector('[data-jhs-scrape-field="enable115OfflineScrape"]');
            sc.checked = true;
            sc.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            shellCancel.querySelector("[data-jhs-115-subdialog-cancel]").click();
            expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(0);
            expect(session.snapshot().enable115OfflineScrape).toBe(false);
            expect(dom.window.document.activeElement).toBe(trigger);

            // Boundary values (1 and 15) and standard package summary ("已开启 · 标准包") apply cleanly
            trigger.click();
            const shellBounds = dom.window.document.querySelector("[data-jhs-115-subdialog-shell]");
            const sb = shellBounds.querySelector('[data-jhs-scrape-field="enable115OfflineScrape"]');
            const tb = shellBounds.querySelector('[data-jhs-scrape-field="enable115ScrapeThumb"]');
            const eb = shellBounds.querySelector('[data-jhs-scrape-field="enable115ScrapeExtrafanart"]');
            const lb = shellBounds.querySelector('[data-jhs-scrape-field="oneOneFiveScrapeExtrafanartLimit"]');
            sb.checked = true;
            sb.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            tb.checked = false;
            tb.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            eb.checked = true;
            eb.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            lb.value = "1";
            lb.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            shellBounds.querySelector("[data-jhs-115-subdialog-apply]").click();
            await vi.waitFor(() => expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(0));
            expect(session.snapshot()).toMatchObject({
                enable115OfflineScrape: true,
                enable115ScrapeThumb: false,
                enable115ScrapeExtrafanart: true,
                oneOneFiveScrapeExtrafanartLimit: 1,
            });

            trigger.click();
            const shellStd = dom.window.document.querySelector("[data-jhs-115-subdialog-shell]");
            const es = shellStd.querySelector('[data-jhs-scrape-field="enable115ScrapeExtrafanart"]');
            const ls = shellStd.querySelector('[data-jhs-scrape-field="oneOneFiveScrapeExtrafanartLimit"]');
            expect(ls.value).toBe("1");
            ls.value = "15";
            ls.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            es.checked = false;
            es.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            shellStd.querySelector("[data-jhs-115-subdialog-apply]").click();
            await vi.waitFor(() => expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(0));
            expect(session.snapshot()).toMatchObject({
                enable115OfflineScrape: true,
                enable115ScrapeThumb: false,
                enable115ScrapeExtrafanart: false,
                oneOneFiveScrapeExtrafanartLimit: 15,
            });
            expect(root.find('[data-jhs-115-subdialog-summary="scrape"]').text()).toBe("已开启 · 标准包");
            expect(storage.set).not.toHaveBeenCalled();

            session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });

    it("skips limitInput validation when disabled via extrafanart/master switch and re-blocks if re-enabled with stale invalid text", async () => {
        ensureOne15ScrapeSubdialogRegistered();
        const { settings, resources } = await loadService({
            enable115OfflineOrganize: true,
            enable115OfflineScrape: true,
            enable115ScrapeThumb: true,
            enable115ScrapeExtrafanart: true,
            oneOneFiveScrapeExtrafanartLimit: 8,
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
            const trigger = root.find('[data-jhs-115-subdialog="scrape"]')[0];

            // (a1) Type invalid "0" then turn off extrafanart switch -> old alert clears and Apply succeeds
            trigger.click();
            const shell1 = dom.window.document.querySelector("[data-jhs-115-subdialog-shell]");
            const extrafanart1 = shell1.querySelector('[data-jhs-scrape-field="enable115ScrapeExtrafanart"]');
            const limit1 = shell1.querySelector('[data-jhs-scrape-field="oneOneFiveScrapeExtrafanartLimit"]');
            limit1.value = "0";
            limit1.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            shell1.querySelector("[data-jhs-115-subdialog-apply]").click();
            expect(shell1.querySelector('[role="alert"]').textContent.trim().length).toBeGreaterThan(0);

            extrafanart1.checked = false;
            extrafanart1.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            expect(limit1.disabled).toBe(true);
            expect(shell1.querySelector('[role="alert"]').textContent.trim()).toBe("");
            shell1.querySelector("[data-jhs-115-subdialog-apply]").click();
            await vi.waitFor(() => expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(0));
            expect(session.snapshot()).toMatchObject({
                enable115OfflineScrape: true,
                enable115ScrapeExtrafanart: false,
                oneOneFiveScrapeExtrafanartLimit: 8,
            });

            // (a2) Reopen, turn on extrafanart, type invalid "2.5", then turn off master switch -> Apply succeeds
            trigger.click();
            const shell2 = dom.window.document.querySelector("[data-jhs-115-subdialog-shell]");
            const master2 = shell2.querySelector('[data-jhs-scrape-field="enable115OfflineScrape"]');
            const extrafanart2 = shell2.querySelector('[data-jhs-scrape-field="enable115ScrapeExtrafanart"]');
            const limit2 = shell2.querySelector('[data-jhs-scrape-field="oneOneFiveScrapeExtrafanartLimit"]');
            extrafanart2.checked = true;
            extrafanart2.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            limit2.value = "2.5";
            limit2.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            master2.checked = false;
            master2.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            expect(limit2.disabled).toBe(true);
            expect(shell2.querySelector('[role="alert"]').textContent.trim()).toBe("");

            // (b) Re-enable master switch without clearing stale "2.5" -> Apply is blocked with role="alert"
            master2.checked = true;
            master2.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            expect(limit2.disabled).toBe(false);
            shell2.querySelector("[data-jhs-115-subdialog-apply]").click();
            expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(1);
            expect(shell2.querySelector('[role="alert"]').textContent.trim().length).toBeGreaterThan(0);
            expect(dom.window.document.activeElement).toBe(limit2);

            // Turn master switch off again -> Apply succeeds cleanly
            master2.checked = false;
            master2.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
            expect(shell2.querySelector('[role="alert"]').textContent.trim()).toBe("");
            shell2.querySelector("[data-jhs-115-subdialog-apply]").click();
            await vi.waitFor(() => expect(dom.window.document.querySelectorAll("[data-jhs-115-subdialog-shell]")).toHaveLength(0));
            expect(session.snapshot()).toMatchObject({
                enable115OfflineScrape: false,
                oneOneFiveScrapeExtrafanartLimit: 8,
            });

            session.dispose();
        } finally {
            vi.unstubAllGlobals();
            dom.window.close();
        }
    });

    it("registers static styles and display copy with prebuildStyles and pack-static-resources without inline styles", async () => {
        expect(ONE115_SCRAPE_SUBDIALOG_STYLES).toContain("--jhs-touch-target");
        expect(ONE115_SCRAPE_SUBDIALOG_STYLES).toMatch(/@media[\s\S]*\.jhs-115-scrape-row[\s\S]*min-height:\s*var\(--jhs-touch-target\)/);
        expect(ONE115_SCRAPE_SUBDIALOG_STYLES).toMatch(/@media[\s\S]*\.jhs-115-scrape-row__number[\s\S]*min-height:\s*var\(--jhs-touch-target\)/);
        expect(ONE115_SCRAPE_SUBDIALOG_STYLES).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
        expect(ONE115_SCRAPE_SUBDIALOG_STYLES).not.toMatch(/\sstyle\s*=/);

        const source = await readFile(new URL("../src/ui/settings/one115-scrape-subdialog.js", import.meta.url), "utf8");
        expect(source).not.toMatch(/\sstyle\s*=\s*["'`]/);

        const prebuilt = await prebuildStyles("src/ui/settings/one115-scrape-subdialog.js", source);
        expect(prebuilt.length).toBeLessThan(source.length);

        const resources = collectStaticResources("src/ui/settings/one115-scrape-subdialog.js", source);
        expect(resources.size).toBeGreaterThan(0);
    });
});
