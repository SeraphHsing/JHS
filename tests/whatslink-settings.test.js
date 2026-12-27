// @ts-check

import { describe, expect, it } from "vitest";
import { SettingsRegistry } from "../src/app/settings-registry.js";
import { registerDefaultSettings } from "../src/app/settings-catalog.js";
import { validateDescriptorSync } from "../src/app/settings-sync-validation.js";
import { CREDENTIAL_SETTING_KEYS, LOCAL_ONLY_SETTING_KEYS, selectPortableSettings } from "../src/core/migration.js";
import { SETTINGS_GROUPS } from "../src/ui/settings/setting-templates.js";

function createRegistry() {
    const registry = new SettingsRegistry();
    registerDefaultSettings(registry);
    return registry;
}

describe("enableWhatsLinkCheck setting registration", () => {
    it("registers enableWhatsLinkCheck immediately after magnetSortMode in the detail section", () => {
        const registry = createRegistry();
        const descriptor = registry.get("enableWhatsLinkCheck");
        expect(descriptor).not.toBeNull();
        expect(descriptor).toMatchObject({
            key: "enableWhatsLinkCheck",
            owner: "MagnetFeature",
            section: "detail",
            type: "boolean",
            defaultValue: false,
            effect: "live",
            surfaces: ["full"],
        });

        const detailKeys = registry
            .list({ surfaces: ["full"] })
            .filter((item) => item.section === "detail")
            .map((item) => item.key);
        const sortIndex = detailKeys.indexOf("magnetSortMode");
        const checkIndex = detailKeys.indexOf("enableWhatsLinkCheck");
        expect(sortIndex).toBeGreaterThanOrEqual(0);
        expect(checkIndex).toBe(sortIndex + 1);
    });

    it("documents anonymous minimal fingerprint submission to whatslink.info and default-off behavior", () => {
        const registry = createRegistry();
        const descriptor = registry.get("enableWhatsLinkCheck");
        expect(descriptor).not.toBeNull();
        expect(descriptor?.label).toContain("WhatsLink");
        expect(descriptor?.description).toContain("whatslink.info");
        expect(descriptor?.description).toContain("匿名");
        expect(descriptor?.description).toContain("最小");
        expect(descriptor?.description).toContain("指纹");
        expect(descriptor?.description).toContain("默认关闭");
    });

    it("normalizes boolean, string, nullish, and invalid values with false fallback", () => {
        const registry = createRegistry();
        const normalize = registry.normalizers().enableWhatsLinkCheck;
        expect(typeof normalize).toBe("function");
        expect(normalize(true)).toBe(true);
        expect(normalize(false)).toBe(false);
        expect(normalize("true")).toBe(true);
        expect(normalize("false")).toBe(false);
        expect(normalize("yes")).toBe(true);
        expect(normalize("no")).toBe(false);
        expect(normalize(1)).toBe(true);
        expect(normalize(0)).toBe(false);
        expect(normalize("1")).toBe(true);
        expect(normalize("0")).toBe(false);
        expect(normalize(undefined)).toBe(false);
        expect(normalize(null)).toBe(false);
        expect(normalize("invalid")).toBe(false);
        expect(normalize({})).toBe(false);
        expect(normalize([])).toBe(false);
        expect(normalize(Number.NaN)).toBe(false);
    });

    it("accepts only strict booleans during sync validation", () => {
        const registry = createRegistry();
        const descriptor = registry.get("enableWhatsLinkCheck");
        expect(descriptor).not.toBeNull();
        if (!descriptor) return;

        expect(typeof descriptor.validateSync).toBe("function");
        expect(descriptor.validateSync(true)).toBe(true);
        expect(descriptor.validateSync(false)).toBe(true);
        expect(validateDescriptorSync(descriptor, true)).toBe(true);
        expect(validateDescriptorSync(descriptor, false)).toBe(true);
        expect(registry.validateSync("enableWhatsLinkCheck", true)).toBe(true);
        expect(registry.validateSync("enableWhatsLinkCheck", false)).toBe(true);

        const rejectedValues = ["true", "false", "yes", "no", "1", "0", "", 1, 0, Number.NaN, {}, [], null, undefined];
        for (const value of rejectedValues) {
            expect(descriptor.validateSync(value)).toBe(false);
            expect(validateDescriptorSync(descriptor, value)).toBe(false);
            expect(() => registry.validateSync("enableWhatsLinkCheck", value)).toThrow(TypeError);
        }
    });

    it("stays in portable settings and preserves cloud 14-item lock, 8 groups, and enableMediaLibrary", () => {
        const registry = createRegistry();
        expect(LOCAL_ONLY_SETTING_KEYS).not.toContain("enableWhatsLinkCheck");
        expect(CREDENTIAL_SETTING_KEYS).not.toContain("enableWhatsLinkCheck");
        expect(selectPortableSettings({ enableWhatsLinkCheck: true, webDavPassword: "secret" })).toEqual({
            enableWhatsLinkCheck: true,
        });

        const cloudFullKeys = registry
            .list({ surfaces: ["full"] })
            .filter((item) => item.section === "cloud")
            .map((item) => item.key);
        expect(cloudFullKeys).toEqual([
            "enableSubtitle115Upload",
            "enable123Offline",
            "enable115Offline",
            "oneOneFiveOfflineFolderId",
            "oneOneFiveRenameTemplate",
            "offlineProviderMode",
            "enable115Match",
            "enable115LoginRedirect",
            "oneOneFiveConcurrency",
            "oneOneFiveCacheMinutes",
            "oneOneFiveSearchScope",
            "oneOneFivePlayerMode",
            "oneOneFiveSubtitleDefaultDir",
            "oneOneFiveSubtitleLangSuffix",
        ]);
        expect(cloudFullKeys).toHaveLength(14);
        expect(SETTINGS_GROUPS).toHaveLength(8);
        expect(registry.get("enableMediaLibrary")).toMatchObject({
            key: "enableMediaLibrary",
            owner: "MediaLibraryFeature",
            type: "boolean",
            defaultValue: false,
            effect: "live",
            surfaces: [],
        });
    });
});
