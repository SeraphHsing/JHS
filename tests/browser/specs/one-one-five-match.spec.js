import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
import { fulfillHostFixtures, injectUserscriptRuntime } from "../harness/runtime.js";

const fixture = JSON.parse(await readFile(new URL("../../fixtures/integrations/one115/mixed-matches.json", import.meta.url), "utf8"));
const candidates = fixture.data.filter(item => /\.(mp4|mkv)$/i.test(item.n)).map(item => ({ name: item.n, fileId: item.fid, videoId: item.pc, folderId: "10" }));

async function boot(page, context, route, names = candidates, realLayer = false, extraRuntimeOptions = {}) {
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", error => pageErrors.push(error.stack || error.message));
    page.on("console", message => {
        if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) consoleErrors.push(message.text());
    });
    await fulfillHostFixtures(context);
    // Keep the real HostAdapter parsing paths, with the issue's movie identity in the fixture DOM.
    await page.goto(route === "detail" ? "https://javdb.com/v/test-id" : "https://javdb.com/");
    await page.evaluate(route => {
        const node = document.querySelector(route === "detail" ? ".movie-panel-info .first-block .value" : ".video-title strong");
        if (!node) throw new Error("Missing fixture movie identity");
        node.textContent = "START-657";
        if (route === "detail") {
            const copiedIdentity = document.querySelector('.column-video-info [data-clipboard-text]');
            copiedIdentity.setAttribute("data-clipboard-text", "START-657");
            copiedIdentity.textContent = "START-657";
            document.querySelector(".column-video-info h1").textContent = "START-657 Browser Fixture";
            const panel = document.createElement("div");
            panel.className = "panel-block";
            panel.innerHTML = '<strong>番号:</strong><span class="value">START-657</span>';
            document.querySelector(".column-video-info").append(panel);
        }
    }, route);
    await injectUserscriptRuntime(page, {
        beforeUserscriptInjection: realLayer ? host => host.addScriptTag({ path: fileURLToPath(new URL("../fixtures/layer-runtime/layer-1.0.9.min.js", import.meta.url)) }) : undefined,
        settingOverrides: { enable115Match: false, enableLoadReview: "no", enableLoadRelated: "no", enableLoadPreviewVideo: "no", defaultQuickFilterTab: "all" },
        ...extraRuntimeOptions,
    });
    await page.waitForFunction(() => window.__jhsBrowserDiagnostics.bootstrapPhases["first-ready"]);
    await page.waitForFunction(() => Boolean(window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin")));
    await page.evaluate(async names => {
        const controller = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        window.matchCalls = 0;
        const offline = controller.getRuntimeService("offline");
        offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offline.searchFilePage = async () => { window.matchCalls++; return { items: names, hasMore: false, nextOffset: names.length }; };
        offline.getPlayUrl = (_provider, match) => `https://115.com/?fixture=${match.fileId}`;
        await controller.getRuntimeService("settings").set("enable115Match", true);
    }, names);
    return {
        assertZeroErrors: () => {
            expect(pageErrors).toEqual([]);
            expect(consoleErrors).toEqual([]);
        },
    };
}

for (const theme of ["light", "dark"]) {
    test(`115 exact detail matching excludes neighbours (${theme})`, async ({ page, context }, info) => {
        const { assertZeroErrors } = await boot(page, context, "detail", candidates, true);
        await page.evaluate(theme => {
            window.singleRenameCalls = [];
            window.singleDeleteCalls = [];
            const owner = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
            owner.getRuntimeService("settings").set("themeMode", theme);
            window.__dirFiles10 = new Map([
                ["correct-c", { fileId: "correct-c", name: "start_657-C.mp4", isFolder: false }],
                ["sub-c", { fileId: "sub-c", name: "start_657-C.srt", isFolder: false }],
            ]);
            owner.offline.listDirectory = async (_id, cid) => ({
                items: [...window.__dirFiles10.values()].map(item => ({ ...item })),
                hasMore: false,
                path: `/媒体库/${cid || "root"}`,
            });
            owner.offline.renameFile = async (provider, fileId, name, options) => {
                window.singleRenameCalls.push({ provider, fileId, name, accountId: options.expectedAccountId });
                const entry = window.__dirFiles10.get(fileId);
                if (entry) entry.name = name;
                return { success: true };
            };
            owner.offline.deleteFiles = async (provider, fileIds, options) => {
                window.singleDeleteCalls.push({ provider, fileIds, accountId: options.expectedAccountId });
                return { success: true, deleted: fileIds.length, batches: 1 };
            };
        }, theme);
        const block = page.locator(".jhs-115-match");
        const bar = block.locator(".jhs-115-detail-bar");
        await expect(bar).toBeVisible();
        await expect(bar.locator(".jhs-115-detail-badge")).toHaveText("115 ×2");
        await expect(bar.locator(".jhs-115-detail-play")).toHaveText("播放");
        await expect(bar.locator(".jhs-115-manage-all")).toHaveText("管理全部 (2)");
        await expect(block).not.toContainText("START-651");

        // Q20 A compact detail bar layout & mobile 44px touch target check
        const barOverflow = await bar.evaluate(node => node.scrollWidth > node.clientWidth + 1);
        expect(barOverflow).toBe(false);
        if (info.project.name === "mobile") {
            const playBox = await bar.locator(".jhs-115-detail-play").boundingBox();
            const manageBox = await bar.locator(".jhs-115-manage-all").boundingBox();
            expect(playBox.height).toBeGreaterThanOrEqual(44);
            expect(manageBox.height).toBeGreaterThanOrEqual(44);
        } else {
            const leftBox = await bar.locator(".jhs-115-detail-bar__left").boundingBox();
            const actionsBox = await bar.locator(".jhs-115-detail-bar__actions").boundingBox();
            expect(Math.abs((leftBox.y + leftBox.height / 2) - (actionsBox.y + actionsBox.height / 2))).toBeLessThan(12);
        }
        await bar.screenshot({ path: info.outputPath(`115-detail-${theme}.png`) });

        // Right-click on Q20 A detail bar opens UI-03 chooser, Escape closes it
        await bar.locator(".jhs-115-detail-badge").click({ button: "right" });
        const chooserFromCtx = page.getByRole("dialog", { name: "START-657 的 115 匹配 (2)" });
        await expect(chooserFromCtx).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(chooserFromCtx).toHaveCount(0);

        await bar.locator(".jhs-115-manage-all").click();
        const chooser = page.getByRole("dialog", { name: "START-657 的 115 匹配 (2)" });
        await expect(chooser).toBeVisible();
        await expect(chooser.locator(".jhs-115-chooser__row")).toHaveCount(2);
        await expect(chooser.locator(".jhs-115-chooser__row .jhs-115-match-filename")).toHaveText(["start_657-C.mp4", "START657-CD2.mkv"]);
        await expect(chooser).not.toContainText("START-651");

        // Split play dropdown lists 3 players with default marker, Esc closes popover first
        await chooser.locator(".jhs-115-split-caret").first().click();
        await expect(page.locator('.jhs-owned-popover [role="menuitem"]')).toHaveCount(3);
        await page.keyboard.press("Escape");
        await expect(page.locator(".jhs-owned-popover")).toHaveCount(0);
        await expect(chooser).toBeVisible();

        // [显示路径] expands directory breadcrumbs
        await chooser.getByRole("button", { name: "显示路径" }).click();
        await expect(chooser.locator(".jhs-115-chooser__path").first()).toContainText("/媒体库/");

        // Mobile viewport has zero horizontal overflow and >=44px action buttons
        const overflow = await chooser.evaluate(node => node.scrollWidth > node.clientWidth + 1);
        expect(overflow).toBe(false);
        if (info.project.name === "mobile") {
            const delBox = await chooser.locator(".jhs-115-chooser__delete").first().boundingBox();
            expect(delBox.height).toBeGreaterThanOrEqual(44);
        }

        // Single-row [改名] syncs sibling subtitle
        await chooser.locator(".jhs-115-chooser__rename").first().click();
        const renameDlg = page.getByRole("dialog", { name: "重命名 115 文件" });
        await expect(renameDlg).toBeVisible();
        await expect(renameDlg).toContainText("1 个同名字幕/封面");
        await renameDlg.locator("input").fill("START-657-C.mp4");
        await renameDlg.getByRole("button", { name: "确认改名" }).click();
        await expect(chooser.locator(".jhs-115-chooser__row .jhs-115-match-filename").first()).toHaveText("START-657-C.mp4");
        expect(await page.evaluate(() => window.singleRenameCalls)).toEqual([
            { provider: "one115", fileId: "correct-c", name: "START-657-C.mp4", accountId: "fixture-account" },
            { provider: "one115", fileId: "sub-c", name: "START-657-C.srt", accountId: "fixture-account" },
        ]);

        // Single-layer delete confirm includes default-checked sibling checkbox, Esc closes confirm only
        await chooser.locator(".jhs-115-chooser__delete").first().click();
        const confirm = page.getByRole("dialog", { name: "移入回收站" });
        await expect(confirm).toBeVisible();
        await expect(confirm.getByRole("checkbox")).toBeChecked();
        await expect(confirm).toContainText("同时移入回收站：1 个同名字幕/封面");
        await page.keyboard.press("Escape");
        await expect(confirm).toHaveCount(0);
        await expect(chooser).toBeVisible();

        // Confirm deletion moves video + sibling to recycle bin and updates chooser & detail bar
        await chooser.locator(".jhs-115-chooser__delete").first().click();
        const confirmAgain = page.getByRole("dialog", { name: "移入回收站" });
        await confirmAgain.getByRole("button", { name: "移入回收站" }).click();
        await expect(chooser.locator(".jhs-115-chooser__row")).toHaveCount(1);
        await expect(bar.locator(".jhs-115-manage-all")).toHaveText("管理全部 (1)");
        expect(await page.evaluate(() => window.singleDeleteCalls)).toEqual([
            { provider: "one115", fileIds: ["correct-c", "sub-c"], accountId: "fixture-account" },
        ]);
        await chooser.screenshot({ path: info.outputPath(`115-chooser-${theme}.png`) });
        assertZeroErrors();
    });
}

test("115 desktop PotPlayer failure shows 1-click official fallback toast", async ({ page, context }, info) => {
    test.skip(info.project.name !== "desktop-wide", "desktop-only PotPlayer fallback flow");
    const { assertZeroErrors } = await boot(page, context, "detail", [{ name: "start_657-C.mp4", fileId: "correct-c", videoId: "pick-c", folderId: "10" }], true, {
        realFeedback: true,
        settingOverrides: {
            enable115Match: false,
            oneOneFivePlayerMode: "potplayer",
            mobileMode: "off",
            enableLoadReview: "no",
            enableLoadRelated: "no",
            enableLoadPreviewVideo: "no",
            defaultQuickFilterTab: "all",
        },
    });
    await page.evaluate(() => {
        window.openedPlayUrls = [];
        window.open = (url, target, features) => {
            window.openedPlayUrls.push({ url, target, features });
            return null;
        };
        const owner = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        owner.offline.getDirectUrl = async () => { throw new Error("proapi changed"); };
    });
    const playBtn = page.locator(".jhs-115-detail-play");
    await expect(playBtn).toBeVisible();
    await playBtn.click();
    const fallbackBtn = page.locator(".toastify").getByRole("button", { name: "改用 115 官方网页播放" });
    await expect(fallbackBtn).toBeVisible();
    await fallbackBtn.click();
    expect(await page.evaluate(() => window.openedPlayUrls)).toEqual([
        { url: "https://115.com/?fixture=correct-c", target: "_blank", features: "noopener,noreferrer" },
    ]);
    assertZeroErrors();
});

test("115 list slot renders compact neutral badge with version and subtitle tags and opens UI-03 chooser", async ({ page, context }, info) => {
    await boot(page, context, "list", candidates, true);
    const slot = page.locator(".jhs-card-match-slot").first();
    await expect(slot).toBeVisible();
    const slotBox = await slot.boundingBox();
    expect(slotBox.height).toBeCloseTo(22, 1);

    const badge = slot.locator(".jhs-115-badge");
    await expect(badge.locator(".jhs-115-badge__label")).toHaveText("115 ×2");
    await expect(badge.locator(".jhs-115-badge__tag")).toHaveText(["C"]);
    await expect(badge.locator(".jhs-115-badge__sub")).toHaveText("字幕");
    await badge.click();

    const chooser = page.getByRole("dialog", { name: "START-657 的 115 匹配 (2)" });
    await expect(chooser).toBeVisible();
    await expect(chooser.locator(".jhs-115-chooser__row .jhs-115-match-filename")).toHaveText(["start_657-C.mp4", "START657-CD2.mkv"]);
    await expect(chooser).not.toContainText("START-651");
    expect(page.url()).toBe("https://javdb.com/");
    await slot.screenshot({ path: info.outputPath("115-list-slot.png") });
});

test("115 unmatched list card keeps fixed 22px slot cleanly blank without buttons", async ({ page, context }) => {
    await boot(page, context, "list", candidates.slice(0, 5), true);
    const slot = page.locator(".jhs-card-match-slot").first();
    await expect(slot).toBeVisible();
    await expect(page.locator('.item[data-jhs115-state="matched"]')).toHaveCount(1);
    await expect(slot.locator(".jhs-115-badge")).toHaveCount(0);
    const slotBox = await slot.boundingBox();
    expect(slotBox.height).toBeCloseTo(22, 1);
    expect(page.url()).toBe("https://javdb.com/");
});

test("115 single-match list badge right-click opens UI-03 chooser without triggering coverContextMenu", async ({ page, context }) => {
    await boot(page, context, "list", [{ name: "start_657-C.mp4", fileId: "correct-c", videoId: "pick-c", folderId: "10" }], true);
    const badge = page.locator(".jhs-card-match-slot .jhs-115-badge").first();
    await expect(badge.locator(".jhs-115-badge__label")).toHaveText("115");
    await badge.click({ button: "right" });
    const chooser = page.getByRole("dialog", { name: "START-657 的 115 匹配 (1)" });
    await expect(chooser).toBeVisible();
    await expect(page.locator(".layui-layer-dialog")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(chooser).toHaveCount(0);
});

for (const theme of ["light", "dark"]) {
    test(`115 list 4-state filter updates visibility, dispatches event, and avoids mobile overflow (${theme})`, async ({ page, context }, info) => {
        const { assertZeroErrors } = await boot(page, context, "list", candidates, true, {
            settingOverrides: {
                enable115Match: false,
                themeMode: theme,
                autoPage: "no",
                enableLoadReview: "no",
                enableLoadRelated: "no",
                enableLoadPreviewVideo: "no",
                defaultQuickFilterTab: "all",
            },
        });
        await page.evaluate(async () => {
            document.querySelector(".pagination-next")?.remove();
            window.__jhsVisibilityEvents = 0;
            document.addEventListener("jhs-card-visibility-changed", () => { window.__jhsVisibilityEvents++; });
            const listRoot = document.querySelector(".movie-list");
            for (const code of ["MISS-101", "MISS-102"]) {
                const card = document.createElement("div");
                card.className = "item";
                card.innerHTML = `<a href="/v/${code.toLowerCase()}"><div class="video-title"><strong>${code}</strong> Unmatched Fixture</div></a>`;
                listRoot.append(card);
            }
            const plugin = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
            const offline = plugin.getRuntimeService("offline");
            const origSearch = offline.searchFilePage;
            offline.searchFilePage = async (_p, kw, opts) => kw.includes("657")
                ? origSearch(_p, kw, opts)
                : { items: [], hasMore: false, nextOffset: 0 };
            plugin.match.clear();
            await plugin.configureMatching();
        });

        if (info.project.name === "mobile") {
            await page.locator("#jhs-fab").click();
            await page.locator('.jhs-fab-menu [data-action="quickFilter"]').click();
            await expect(page.locator(".jhs-mobile-filter-menu")).toBeVisible();
        } else {
            await page.locator(".jhs-quick-filter__toggle").click();
            await expect(page.locator(".jhs-quick-filter__menu")).toBeVisible();
        }

        const filter = page.getByRole("group", { name: "115 匹配筛选" });
        await expect(filter).toBeVisible();
        if (info.project.name === "mobile") {
            const overflow = await page.locator(".jhs-mobile-filter-menu").evaluate(node => node.scrollWidth > node.clientWidth + 1);
            expect(overflow).toBe(false);
            const firstFilterBox = await filter.getByRole("button", { name: "115 已有" }).boundingBox();
            expect(firstFilterBox.height).toBeGreaterThanOrEqual(44);
        }

        await filter.getByRole("button", { name: "115 已有" }).click();
        await expect(page.locator(".movie-list .item:not([data-jhs-115-filtered])")).toHaveCount(1);
        expect(await page.evaluate(() => window.__jhsVisibilityEvents)).toBeGreaterThan(0);

        await filter.getByRole("button", { name: "115 未匹配" }).click();
        await expect(page.locator(".movie-list .item:not([data-jhs-115-filtered])")).toHaveCount(2);

        await filter.getByRole("button", { name: "全部" }).click();
        await expect(page.locator(".movie-list .item:not([data-jhs-115-filtered])")).toHaveCount(3);
        assertZeroErrors();
    });
}

for (const theme of ["light", "dark"]) test(`115 batch rename preselects eligible files and retains disc and quality suffixes ${theme}`, async ({ page, context }, info) => {
    await boot(page, context, "detail", [{ name: "start00657-3-4K-C.mp4", fileId: "rename-one" }, { name: "START657-CD2.mkv", fileId: "rename-two" }], true);
    await page.evaluate(theme => window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin").getRuntimeService("settings").set("themeMode", theme), theme);
    await expect(page.locator(".jhs-115-manage-all")).toHaveText("管理全部 (2)");
    await page.evaluate(() => {
        window.renameCalls = [];
        const owner = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        owner.offline.renameFile = async (provider, fileId, name, options) => { window.renameCalls.push({ provider, fileId, name, accountId: options.expectedAccountId }); return { success: true }; };
    });
    await page.locator(".jhs-115-manage-all").click();
    const chooser = page.getByRole("dialog", { name: "START-657 的 115 匹配 (2)" });
    const trigger = chooser.getByRole("button", { name: "批量重命名" });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "START-657 115 重命名预览" });
    await expect(dialog).toContainText("→ START-657-3-4K-C.mp4");
    await expect(dialog).toContainText("→ START-657-CD2.mkv");
    const checkboxes = dialog.getByRole("checkbox");
    await expect(checkboxes.first()).toBeChecked();
    await expect(checkboxes.last()).toBeChecked();
    await checkboxes.last().uncheck();
    await checkboxes.first().uncheck();
    await expect(dialog.getByRole("button", { name: "确认重命名所选文件" })).toBeDisabled();
    expect(await page.evaluate(() => window.renameCalls)).toEqual([]);
    await checkboxes.first().check();
    await dialog.getByRole("button", { name: "确认重命名所选文件" }).click();
    await expect(dialog).toContainText("成功 1 · 失败 0 · 未开始 0");
    expect(await page.evaluate(() => window.renameCalls)).toEqual([{ provider: "one115", fileId: "rename-one", name: "START-657-3-4K-C.mp4", accountId: "fixture-account" }]);
    await dialog.screenshot({ path: info.outputPath("rename-preview.png") });
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
});

test("115 incomplete matching exposes continuation and retains earlier matches", async ({ page, context }) => {
    await boot(page, context, "detail");
    await page.evaluate(async () => {
        const owner = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        const first = { name: "START-657-C.mp4", fileId: "one", videoId: "pick-one", size: 1024, accountId: "1" };
        const second = { ...first, name: "START-657-CD2.mkv", fileId: "two", videoId: "pick-two" };
        owner.match.matchMovie = async (_movie, options) => ({ matches: options.continuation ? [first, second] : [first], complete: Boolean(options.continuation), continuation: options.continuation ? null : { offset: 1000 } });
        await owner.configureMatching();
    });
    await expect(page.locator(".jhs-115-detail-badge")).toHaveText("115");
    await expect(page.locator(".jhs-115-manage-all")).toHaveText("管理全部 (1)");
    await page.getByRole("button", { name: "结果未完整 · 继续加载" }).click();
    await expect(page.locator(".jhs-115-detail-badge")).toHaveText("115 ×2");
    await expect(page.locator(".jhs-115-manage-all")).toHaveText("管理全部 (2)");
    await expect(page.getByRole("button", { name: "结果未完整 · 继续加载" })).toHaveCount(0);
    await expect(page.locator(".jhs-115-detail-play")).toBeFocused();
});

test("115 saves cloud settings as a draft and previews the custom filename", async ({ page, context }, info) => {
    test.skip(info.project.name !== "desktop-wide", "one project covers the 115 settings and preview flow");
    await boot(page, context, "detail", [{ name: "start00657-3-4K-C.mp4", fileId: "rename-one" }], true);
    const template = "${code}/${title}${suffix}";
    await page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").openSettingDialog("cloud-panel"));
    await expect(page.locator("#saveBtn")).toHaveAttribute("data-jhs-settings-ready", "true");
    const folder = page.locator("#oneOneFiveOfflineFolderId"), rename = page.locator("#oneOneFiveRenameTemplate");
    await folder.fill("12/34");
    await rename.fill(template);
    await page.locator("#saveBtn").click();
    await expect(folder).toBeFocused();
    expect(await folder.evaluate(input => input.validity.patternMismatch)).toBe(true);
    await folder.fill("001234");
    await page.locator("#saveBtn").click();
    await expect.poll(() => page.evaluate(() => {
        const settings = window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").snapshot();
        return [settings.oneOneFiveOfflineFolderId, settings.oneOneFiveRenameTemplate];
    })).toEqual(["001234", template]);
    await page.keyboard.press("Escape");
    await page.locator(".jhs-115-manage-all").click();
    await page.getByRole("button", { name: "批量重命名" }).click();
    const preview = page.getByRole("dialog", { name: "START-657 115 重命名预览" });
    await expect(preview).toContainText("→ START-657START-657 Browser Fixture-3-4K-C.mp4");
    await preview.screenshot({ path: info.outputPath("rename-template.png") });
});

test("115 disabled leaves zero card slots, 170px narrow cards keep C/破解/4K/字幕 visible on one 22px row, and 120px prioritizes 4K", async ({ page, context }, info) => {
    test.skip(info.project.name !== "desktop-wide", "deterministic narrow container and disabled baseline check");
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", error => pageErrors.push(error.stack || error.message));
    page.on("console", message => {
        if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) consoleErrors.push(message.text());
    });
    await fulfillHostFixtures(context);
    await page.goto("https://javdb.com/");
    await injectUserscriptRuntime(page, {
        settingOverrides: { enable115Match: false, enableMediaLibraryMatch: false, autoPage: "no" },
    });
    await page.waitForFunction(() => window.__jhsBrowserDiagnostics.bootstrapPhases["first-ready"]);
    await page.waitForFunction(() => Boolean(window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin")));
    await expect(page.locator(".jhs-card-match-slot")).toHaveCount(0);

    await page.evaluate(async () => {
        const node = document.querySelector(".video-title strong");
        node.textContent = "START-657";
        const controller = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        const offline = controller.getRuntimeService("offline");
        offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offline.searchFilePage = async () => ({
            items: [
                { name: "START-657-4K-UC.mp4", fileId: "c1", videoId: "p1", folderId: "10" },
                { name: "START-657-CD2.mp4", fileId: "c2", videoId: "p2", folderId: "10" },
            ],
            subtitles: [{ name: "START-657.srt", fileId: "s1", folderId: "10" }],
            hasMore: false,
            nextOffset: 2,
        });
        await controller.getRuntimeService("settings").set("enable115Match", true);
    });
    await expect(page.locator(".jhs-card-match-slot .jhs-115-badge")).toHaveCount(1);

    // 170px narrow card (typical 5-6 column desktop card) renders 115 ×2 + C + 破解 + 4K + 字幕 on one 22px row without overflow
    const widthStyle = await page.addStyleTag({ content: ".movie-list .item { width: 170px !important; max-width: 170px !important; }" });
    const slot = page.locator(".jhs-card-match-slot").first();
    const badge = slot.locator(".jhs-115-badge");
    await expect(badge.locator(".jhs-115-badge__label")).toHaveText("115 ×2");
    await expect(badge.locator('[data-jhs-115-tag="C"]')).toBeVisible();
    await expect(badge.locator('[data-jhs-115-tag="破解"]')).toBeVisible();
    await expect(badge.locator('[data-jhs-115-tag="4K"]')).toBeVisible();
    await expect(badge.locator(".jhs-115-badge__sub")).toBeVisible();
    const metrics170 = await slot.evaluate((el) => {
        const btn = el.querySelector(".jhs-115-badge");
        return {
            slotOverflow: el.scrollWidth > el.clientWidth + 1,
            badgeOverflow: btn ? btn.scrollWidth > btn.clientWidth + 1 : true,
            tops: [...el.querySelectorAll(".jhs-115-badge__label,.jhs-115-badge__tag,.jhs-115-badge__sub")].map(n => n.getBoundingClientRect().top),
        };
    });
    expect(metrics170.slotOverflow).toBe(false);
    expect(metrics170.badgeOverflow).toBe(false);
    expect(Math.max(...metrics170.tops) - Math.min(...metrics170.tops)).toBeLessThanOrEqual(2);
    const box170 = await slot.boundingBox();
    expect(box170.height).toBeCloseTo(22, 1);
    await slot.screenshot({ path: info.outputPath("115-narrow-slot-170px.png") });

    // 120px extreme ultra-narrow container preserves 4K and primary/subtitle tags while hiding other secondary tags
    await widthStyle.evaluate((el) => { el.textContent = ".movie-list .item { width: 120px !important; max-width: 120px !important; }"; });
    await expect(badge.locator('[data-jhs-115-tag="C"]')).toBeVisible();
    await expect(badge.locator('[data-jhs-115-tag="破解"]')).toBeHidden();
    await expect(badge.locator('[data-jhs-115-tag="4K"]')).toBeVisible();
    await expect(badge.locator(".jhs-115-badge__sub")).toBeVisible();
    const box120 = await slot.boundingBox();
    expect(box120.height).toBeCloseTo(22, 1);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
});

test("115 list slot renders soft offline badge for active jhs_extension_offline_tasks_v1 without matches", async ({ page, context }, info) => {
    test.skip(info.project.name !== "desktop-wide", "deterministic offline badge state reuse check");
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", error => pageErrors.push(error.stack || error.message));
    page.on("console", message => {
        if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) consoleErrors.push(message.text());
    });
    await fulfillHostFixtures(context);
    await page.goto("https://javdb.com/");
    await page.evaluate(() => {
        document.querySelector(".video-title strong").textContent = "OFF-777";
    });
    await injectUserscriptRuntime(page, {
        settingOverrides: { enable115Match: false, autoPage: "no" },
    });
    await page.waitForFunction(() => window.__jhsBrowserDiagnostics.bootstrapPhases["first-ready"]);
    await page.waitForFunction(() => Boolean(window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin")));
    await page.evaluate(async () => {
        const controller = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        const offline = controller.getRuntimeService("offline");
        offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offline.searchFilePage = async () => ({ items: [], hasMore: false, nextOffset: 0 });
        controller.offlineTasks = {
            read: async () => ({ one115: { enabled: true, items: [{ id: "o1", name: "OFF-777.mp4", status: 0 }] } }),
        };
        await controller.getRuntimeService("settings").set("enable115Match", true);
    });
    const offlineBadge = page.locator(".jhs-card-match-slot .jhs-115-badge--offline").first();
    await expect(offlineBadge).toBeVisible();
    await expect(offlineBadge).toHaveText("115 离线中");
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
});

test("115 concurrent AUTH_REQUIRED deduplicates toast, keeps card slots blank, and recheck lifts auth circuit", async ({ page, context }, info) => {
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", error => pageErrors.push(error.stack || error.message));
    page.on("console", message => {
        if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) consoleErrors.push(message.text());
    });
    await fulfillHostFixtures(context);
    await page.goto("https://javdb.com/");
    await page.evaluate(() => {
        document.querySelector(".pagination-next")?.remove();
        document.querySelector(".video-title strong").textContent = "AUTH-100";
        const listRoot = document.querySelector(".movie-list");
        for (const code of ["AUTH-101", "AUTH-102", "AUTH-103", "AUTH-104"]) {
            const card = document.createElement("div");
            card.className = "item";
            card.innerHTML = `<a href="/v/${code.toLowerCase()}"><div class="video-title"><strong>${code}</strong> Auth Fixture</div></a>`;
            listRoot.append(card);
        }
    });
    await injectUserscriptRuntime(page, {
        realFeedback: true,
        settingOverrides: { enable115Match: false, autoPage: "no", enableLoadReview: "no", enableLoadRelated: "no", enableLoadPreviewVideo: "no", defaultQuickFilterTab: "all" },
    });
    await page.waitForFunction(() => window.__jhsBrowserDiagnostics.bootstrapPhases["first-ready"]);
    await page.waitForFunction(() => Boolean(window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin")));

    await page.evaluate(async () => {
        const controller = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        const offline = controller.getRuntimeService("offline");
        window.__jhsIdentityCalls = 0;
        window.__jhsAuthOk = false;
        offline.getAccountIdentity = async () => {
            window.__jhsIdentityCalls += 1;
            if (!window.__jhsAuthOk) {
                throw Object.assign(new Error("请先登录 115"), { code: "AUTH_REQUIRED" });
            }
            return { accountId: "fixture-account" };
        };
        offline.searchFilePage = async (_p, kw) => ({
            items: [{ name: `${kw}-C.mp4`, fileId: `fid-${kw}`, videoId: `pc-${kw}`, folderId: "10" }],
            hasMore: false,
            nextOffset: 1,
        });
        offline.getPlayUrl = (_p, match) => `https://115.com/?fixture=${match.fileId}`;
        await controller.getRuntimeService("settings").set("enable115Match", true);
    });

    await expect(page.locator('.item[data-jhs115-state="auth-paused"]')).toHaveCount(5);
    expect(await page.evaluate(() => window.__jhsIdentityCalls)).toBe(1);
    const toast = page.locator(".toastify.jhs-toast--error");
    await expect(toast).toHaveCount(1);
    await expect(toast.getByRole("link", { name: "前往登录 115" })).toHaveAttribute("href", "https://115.com/");
    await expect(toast.getByRole("button", { name: "重新检测" })).toBeVisible();
    await expect(page.locator(".jhs-card-match-slot .jhs-115-badge--error")).toHaveCount(0);

    if (info.project.name === "mobile") {
        await page.locator("#jhs-fab").click();
        await page.locator('.jhs-fab-menu [data-action="quickFilter"]').click();
        await expect(page.locator(".jhs-mobile-filter-menu")).toBeVisible();
    } else {
        await page.locator(".jhs-quick-filter__toggle").click();
        await expect(page.locator(".jhs-quick-filter__menu")).toBeVisible();
    }

    const filterStatus = page.locator(".jhs-115-filter__status");
    await expect(filterStatus).toContainText("115 未登录已暂停");
    const filterRecheck = filterStatus.getByRole("button", { name: "重新检测" });
    await expect(filterRecheck).toBeVisible();

    await page.evaluate(() => { window.__jhsAuthOk = true; });
    await filterRecheck.click();

    await expect(page.locator('.item[data-jhs115-state="matched"]')).toHaveCount(5);
    await expect(page.locator(".jhs-card-match-slot .jhs-115-badge")).toHaveCount(5);
    await expect(filterStatus).toHaveText("");
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
});

test("115 single card ordinary NETWORK_ERROR still renders error retry badge", async ({ page, context }) => {
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", error => pageErrors.push(error.stack || error.message));
    page.on("console", message => {
        if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) consoleErrors.push(message.text());
    });
    await fulfillHostFixtures(context);
    await page.goto("https://javdb.com/");
    await page.evaluate(() => {
        document.querySelector(".pagination-next")?.remove();
        document.querySelector(".video-title strong").textContent = "NET-500";
    });
    await injectUserscriptRuntime(page, {
        settingOverrides: { enable115Match: false, autoPage: "no" },
    });
    await page.waitForFunction(() => window.__jhsBrowserDiagnostics.bootstrapPhases["first-ready"]);
    await page.waitForFunction(() => Boolean(window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin")));

    await page.evaluate(async () => {
        const controller = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        const offline = controller.getRuntimeService("offline");
        window.__netFailOnce = true;
        offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offline.searchFilePage = async (_p, kw) => {
            if (window.__netFailOnce) {
                window.__netFailOnce = false;
                throw Object.assign(new Error("network timeout"), { code: "NETWORK_ERROR" });
            }
            return {
                items: [{ name: `${kw}.mp4`, fileId: "net-1", videoId: "pc-net-1", folderId: "10" }],
                hasMore: false,
                nextOffset: 1,
            };
        };
        offline.getPlayUrl = (_p, match) => `https://115.com/?fixture=${match.fileId}`;
        await controller.getRuntimeService("settings").set("enable115Match", true);
    });

    const retryBtn = page.locator(".jhs-card-match-slot .jhs-115-badge--error");
    await expect(retryBtn).toBeVisible();
    await expect(retryBtn).toHaveText("失败·重试");
    await retryBtn.click();
    await expect(page.locator('.item[data-jhs115-state="matched"]')).toHaveCount(1);
    await expect(page.locator(".jhs-card-match-slot .jhs-115-badge")).toHaveText(/115/);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
});

test("115 lights subtitle badge on initial .srt search and re-renders in place on one115.subtitles.updated", async ({ page, context }) => {
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", error => pageErrors.push(error.stack || error.message));
    page.on("console", message => {
        if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) consoleErrors.push(message.text());
    });
    await fulfillHostFixtures(context);
    await page.goto("https://javdb.com/");
    await page.evaluate(() => {
        document.querySelector(".pagination-next")?.remove();
        document.querySelector(".video-title strong").textContent = "ABC-101";
        const listRoot = document.querySelector(".movie-list");
        const second = document.createElement("div");
        second.className = "item";
        second.innerHTML = '<a href="/v/abc-102"><div class="video-title"><strong>ABC-102</strong> Second Fixture</div></a>';
        listRoot.append(second);
    });
    await injectUserscriptRuntime(page, {
        settingOverrides: { enable115Match: false, oneOneFiveSearchScope: "all", autoPage: "no", enableLoadReview: "no", enableLoadRelated: "no", enableLoadPreviewVideo: "no", defaultQuickFilterTab: "all" },
    });
    await page.waitForFunction(() => window.__jhsBrowserDiagnostics.bootstrapPhases["first-ready"]);
    await page.waitForFunction(() => Boolean(window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin")));

    await page.evaluate(async () => {
        const controller = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        const offline = controller.getRuntimeService("offline");
        window.__subSearchCalls = 0;
        offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offline.searchFilePage = async (_p, kw) => {
            window.__subSearchCalls += 1;
            if (kw === "ABC-101") {
                return {
                    items: [{ name: "ABC-101-4K.mp4", fileId: "v101", videoId: "pc101", folderId: "10" }],
                    subtitles: [{ name: "ABC-101.srt", fileId: "s101", folderId: "99" }],
                    hasMore: false,
                    nextOffset: 1,
                };
            }
            return {
                items: [{ name: "ABC-102-4K.mp4", fileId: "v102", videoId: "pc102", folderId: "20" }],
                subtitles: [],
                hasMore: false,
                nextOffset: 1,
            };
        };
        offline.getPlayUrl = (_p, match) => `https://115.com/?fixture=${match.fileId}`;
        await controller.getRuntimeService("settings").set("enable115Match", true);
    });

    const cards = page.locator(".movie-list .item");
    await expect(cards.nth(0).locator(".jhs-115-badge__sub")).toHaveText("字幕");
    await expect(cards.nth(1).locator(".jhs-115-badge")).toBeVisible();
    await expect(cards.nth(1).locator(".jhs-115-badge__sub")).toHaveCount(0);

    const callsBeforeEvent = await page.evaluate(() => window.__subSearchCalls);
    await page.evaluate(() => {
        const controller = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        controller.match.recordFolderSubtitleState("fixture-account", "20", true);
        controller.events.emit("one115.subtitles.updated", {
            accountId: "fixture-account",
            folderIds: ["20"],
            carNums: ["ABC-102"],
        });
    });

    await expect(cards.nth(1).locator(".jhs-115-badge__sub")).toHaveText("字幕");
    expect(await page.evaluate(() => window.__subSearchCalls)).toBe(callsBeforeEvent);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
});

test("115 badge tooltip dismisses cleanly on chooser open/close and during slot re-render", async ({ page, context }, info) => {
    test.skip(info.project.name !== "desktop-wide", "desktop pointer hover tooltip lifecycle");
    const { assertZeroErrors } = await boot(page, context, "list", [
        { name: "START-657-4K.mp4", fileId: "v1", videoId: "pc1", folderId: "10" },
    ], true, {
        settingOverrides: {
            enable115Match: false,
            autoPage: "no",
            enableLoadReview: "no",
            enableLoadRelated: "no",
            enableLoadPreviewVideo: "no",
            defaultQuickFilterTab: "all",
        },
    });
    const badge = page.locator(".jhs-card-match-slot .jhs-115-badge").first();
    await expect(badge).toBeVisible();

    // Hovering activates tooltip; in-place slot re-render synchronously clears the old tooltip without leaving an orphan
    await badge.hover();
    const activeTooltip = page.locator(".js-tooltip.is-active");
    await expect(activeTooltip).toHaveCount(1);
    await expect(activeTooltip).not.toContainText("字幕");
    const clearedSynchronously = await page.evaluate(() => {
        window.__openedPlayUrls = [];
        window.open = (url) => { window.__openedPlayUrls.push(url); return null; };
        const controller = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        controller.match.recordCarSubtitleState("fixture-account", "START-657", true);
        controller.events.emit("one115.subtitles.updated", {
            accountId: "fixture-account",
            folderIds: ["10"],
            carNums: ["START-657"],
        });
        return document.querySelector(".js-tooltip.is-active") === null;
    });
    expect(clearedSynchronously).toBe(true);
    await expect(badge.locator(".jhs-115-badge__sub")).toHaveText("字幕");
    await page.mouse.move(0, 0);
    await expect(activeTooltip).toHaveCount(0);

    // Hover -> left-click dismisses tooltip immediately
    await badge.hover();
    await expect(activeTooltip).toHaveCount(1);
    await badge.click();
    await expect(activeTooltip).toHaveCount(0);
    expect(await page.evaluate(() => window.__openedPlayUrls)).toEqual(["https://115.com/?fixture=v1"]);
    await page.mouse.move(0, 0);

    // Hover -> right-click opens chooser -> Escape returns focus -> moving pointer away leaves zero tooltips
    await badge.hover();
    await expect(activeTooltip).toHaveCount(1);
    await badge.click({ button: "right" });
    await expect(activeTooltip).toHaveCount(0);
    const chooser = page.getByRole("dialog", { name: "START-657 的 115 匹配 (1)" });
    await expect(chooser).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(chooser).toHaveCount(0);
    await page.mouse.move(0, 0);
    await expect(activeTooltip).toHaveCount(0);
    assertZeroErrors();
});

test("115 chooser closes on shade click when idle while delete confirm keeps shadeClose disabled", async ({ page, context }) => {
    const { assertZeroErrors } = await boot(page, context, "detail", candidates, true);
    await page.evaluate(() => {
        const owner = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        owner.offline.listDirectory = async (_id, cid) => ({
            items: [{ fileId: "correct-c", name: "start_657-C.mp4", isFolder: false }],
            hasMore: false,
            path: `/媒体库/${cid || "root"}`,
        });
        owner.offline.renameFile = () => new Promise((resolve) => {
            window.__releaseBrowserBatchRename = () => resolve({ success: true });
        });
    });
    const manageBtn = page.locator(".jhs-115-manage-all");
    await expect(manageBtn).toBeVisible();

    // Tier 1: idle chooser closes on shade click at (4, 4)
    await manageBtn.click();
    const chooser = page.getByRole("dialog", { name: "START-657 的 115 匹配 (2)" });
    await expect(chooser).toBeVisible();
    await page.mouse.click(4, 4);
    await expect(chooser).toHaveCount(0);

    // Tier 2: single rename closes via cancel guard on idle shade click; batch rename blocks shade click while running
    await manageBtn.click();
    await expect(chooser).toBeVisible();
    await chooser.locator(".jhs-115-chooser__rename").first().click();
    const singleRename = page.getByRole("dialog", { name: "重命名 115 文件" });
    await expect(singleRename).toBeVisible();
    await page.mouse.click(4, 4);
    await expect(singleRename).toHaveCount(0);
    await expect(chooser).toBeVisible();

    await chooser.getByRole("button", { name: "批量重命名" }).click();
    const batchRename = page.getByRole("dialog", { name: "START-657 115 重命名预览" });
    await expect(batchRename).toBeVisible();
    await batchRename.getByRole("checkbox").last().uncheck();
    await batchRename.getByRole("button", { name: "确认重命名所选文件" }).click();
    await page.waitForFunction(() => typeof window.__releaseBrowserBatchRename === "function");
    await page.mouse.click(4, 4);
    await expect(batchRename).toBeVisible();
    await page.evaluate(() => window.__releaseBrowserBatchRename());
    await expect(batchRename.getByRole("status")).toContainText("成功");
    await page.mouse.click(4, 4);
    await expect(batchRename).toHaveCount(0);
    await expect(chooser).toBeVisible();

    // Tier 3: delete confirmation ignores shade click at (4, 4)
    await chooser.locator(".jhs-115-chooser__delete").first().click();
    const confirm = page.getByRole("dialog", { name: "移入回收站" });
    await expect(confirm).toBeVisible();
    await page.mouse.click(4, 4);
    await expect(confirm).toBeVisible();
    await expect(chooser).toBeVisible();
    await confirm.getByRole("button", { name: "取消" }).click();
    await expect(confirm).toHaveCount(0);
    await expect(chooser).toBeVisible();
    assertZeroErrors();
});

test("115 matches watermarked filenames, compact date codes, and lazy folder fallback end-to-end with clickable playback", async ({ page, context }) => {
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", error => pageErrors.push(error.stack || error.message));
    page.on("console", message => {
        if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) consoleErrors.push(message.text());
    });
    await fulfillHostFixtures(context);
    await page.goto("https://javdb.com/");
    await page.evaluate(() => {
        document.querySelector(".pagination-next")?.remove();
        document.querySelector(".video-title strong").textContent = "FAYS-019";
        const listRoot = document.querySelector(".movie-list");
        for (const [id, code] of [["jur-941", "JUR-941"], ["eyan-090", "EYAN-090"], ["dir-505", "DIR-505"]]) {
            const card = document.createElement("div");
            card.className = "item";
            card.innerHTML = `<a href="/v/${id}"><div class="video-title"><strong>${code}</strong> Fixture</div></a>`;
            listRoot.append(card);
        }
    });
    await injectUserscriptRuntime(page, {
        settingOverrides: { enable115Match: false, oneOneFiveSearchScope: "all", autoPage: "no", enableLoadReview: "no", enableLoadRelated: "no", enableLoadPreviewVideo: "no", defaultQuickFilterTab: "all" },
    });
    await page.waitForFunction(() => window.__jhsBrowserDiagnostics.bootstrapPhases["first-ready"]);
    await page.waitForFunction(() => Boolean(window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin")));

    await page.evaluate(async () => {
        window.__openedFallbackUrls = [];
        window.open = (url) => { window.__openedFallbackUrls.push(url); return null; };
        const controller = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        const offline = controller.getRuntimeService("offline");
        offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offline.searchFilePage = async (_p, kw) => {
            if (kw === "FAYS-019") {
                return {
                    items: [{ name: "4k688.com@FAYS-019.mp4", fileId: "v-fays", videoId: "pc-fays", folderId: "11", size: 2 * 1024 ** 3 }],
                    subtitles: [{ name: "4k688.com@FAYS-019.zh.ass", fileId: "s-fays", folderId: "11" }],
                    folders: [],
                    hasMore: false,
                    nextOffset: 1,
                    scanned: 2,
                };
            }
            if (kw === "JUR-941") {
                return {
                    items: [{ name: "4k2.me@jur-941.mp4", fileId: "v-jur", videoId: "pc-jur", folderId: "12", size: 2 * 1024 ** 3 }],
                    subtitles: [],
                    folders: [],
                    hasMore: false,
                    nextOffset: 1,
                    scanned: 1,
                };
            }
            if (kw === "EYAN-090") {
                return {
                    items: [{ name: "0628eyan090FHD.mp4", fileId: "v-eyan", videoId: "pc-eyan", folderId: "13", size: 2 * 1024 ** 3 }],
                    subtitles: [],
                    folders: [],
                    hasMore: false,
                    nextOffset: 1,
                    scanned: 1,
                };
            }
            if (kw === "DIR-505") {
                return {
                    items: [],
                    subtitles: [],
                    folders: [{ folderId: "505", name: "4k688.com@DIR-505", isFolder: true }],
                    hasMore: false,
                    nextOffset: 1,
                    scanned: 1,
                };
            }
            return { items: [], subtitles: [], folders: [], hasMore: false, nextOffset: 0, scanned: 0 };
        };
        offline.listDirectory = async (_p, folderId) => {
            if (folderId === "505") {
                return {
                    items: [
                        { fileId: "ad-505", folderId: "505", pickCode: "pc-ad", name: "18+游戏大全.mp4", size: 500 * 1024 * 1024, isFolder: false },
                        { fileId: "v-505", folderId: "505", pickCode: "pc-dir-505", name: "正片.mp4", size: 2 * 1024 ** 3, isFolder: false },
                        { fileId: "s-505", folderId: "505", name: "01.srt", size: 1024, isFolder: false },
                    ],
                    hasMore: false,
                };
            }
            return { items: [], hasMore: false };
        };
        await controller.getRuntimeService("settings").set("enable115Match", true);
    });

    const cards = page.locator(".movie-list .item");
    await expect(cards.nth(0).locator(".jhs-115-badge__label")).toHaveText("115");
    await expect(cards.nth(0).locator(".jhs-115-badge__tag")).toHaveCount(0);
    await expect(cards.nth(0).locator(".jhs-115-badge__sub")).toHaveText("字幕");

    await expect(cards.nth(1).locator(".jhs-115-badge__label")).toHaveText("115");
    await expect(cards.nth(1).locator(".jhs-115-badge__tag")).toHaveCount(0);

    await expect(cards.nth(2).locator(".jhs-115-badge__label")).toHaveText("115");
    await expect(cards.nth(2).locator(".jhs-115-badge__tag")).toHaveCount(0);

    const dirBadge = cards.nth(3).locator(".jhs-115-badge");
    await expect(dirBadge.locator(".jhs-115-badge__label")).toHaveText("115");
    await expect(dirBadge.locator(".jhs-115-badge__sub")).toHaveText("字幕");
    await dirBadge.click();
    expect(await page.evaluate(() => window.__openedFallbackUrls)).toEqual([
        "https://115vod.com/?pickcode=pc-dir-505&share_id=0",
    ]);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
});

test("115 list restores sessionStorage summary on reload with zero search calls and hydrates on demand", async ({ page, context }) => {
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", error => pageErrors.push(error.stack || error.message));
    page.on("console", message => {
        if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) consoleErrors.push(message.text());
    });
    await fulfillHostFixtures(context);
    await page.goto("https://javdb.com/");
    await page.evaluate(() => {
        document.querySelector(".pagination-next")?.remove();
        document.querySelector(".video-title strong").textContent = "SES-901";
    });
    await injectUserscriptRuntime(page, {
        beforeUserscriptInjection: host => host.addScriptTag({ path: fileURLToPath(new URL("../fixtures/layer-runtime/layer-1.0.9.min.js", import.meta.url)) }),
        settingOverrides: { enable115Match: false, autoPage: "no", enableLoadReview: "no", enableLoadRelated: "no", enableLoadPreviewVideo: "no", defaultQuickFilterTab: "all" },
    });
    await page.waitForFunction(() => window.__jhsBrowserDiagnostics.bootstrapPhases["first-ready"]);
    await page.waitForFunction(() => Boolean(window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin")));

    await page.evaluate(async () => {
        window.__firstMediaTypes = [];
        const controller = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        const offline = controller.getRuntimeService("offline");
        offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offline.searchFilePage = async (_p, kw, opts) => {
            window.__firstMediaTypes.push({ kw, mediaType: opts?.mediaType || "all" });
            return {
                items: [{ name: "SES-901-4K-C.mp4", fileId: "f-ses-901", videoId: "pc-ses-901", folderId: "10", size: 2 * 1024 ** 3 }],
                hasMore: false,
                nextOffset: 1,
            };
        };
        await controller.getRuntimeService("settings").set("enable115Match", true);
    });
    await expect(page.locator(".jhs-card-match-slot .jhs-115-badge")).toHaveCount(1);
    expect(await page.evaluate(() => window.__firstMediaTypes)).toEqual([{ kw: "SES-901", mediaType: "video" }]);

    // Reload page preserving same-tab sessionStorage
    await page.reload();
    await page.evaluate(() => {
        document.querySelector(".pagination-next")?.remove();
        document.querySelector(".video-title strong").textContent = "SES-901";
    });
    await injectUserscriptRuntime(page, {
        beforeUserscriptInjection: host => host.addScriptTag({ path: fileURLToPath(new URL("../fixtures/layer-runtime/layer-1.0.9.min.js", import.meta.url)) }),
        settingOverrides: { enable115Match: false, autoPage: "no", enableLoadReview: "no", enableLoadRelated: "no", enableLoadPreviewVideo: "no", defaultQuickFilterTab: "all" },
    });
    await page.waitForFunction(() => window.__jhsBrowserDiagnostics.bootstrapPhases["first-ready"]);
    await page.waitForFunction(() => Boolean(window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin")));

    await page.evaluate(async () => {
        window.__reloadSearchCalls = [];
        const controller = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        const offline = controller.getRuntimeService("offline");
        offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offline.searchFilePage = async (_p, kw, opts) => {
            window.__reloadSearchCalls.push({ kw, mediaType: opts?.mediaType || "all" });
            return {
                items: [{ name: "SES-901-4K-C.mp4", fileId: "f-ses-901", videoId: "pc-ses-901", folderId: "10", size: 2 * 1024 ** 3 }],
                hasMore: false,
                nextOffset: 1,
            };
        };
        await controller.getRuntimeService("settings").set("enable115Match", true);
    });

    const badge = page.locator(".jhs-card-match-slot .jhs-115-badge").first();
    await expect(badge).toBeVisible();
    await expect(badge.locator('[data-jhs-115-tag="C"]')).toHaveText("C");
    await expect(badge.locator('[data-jhs-115-tag="4K"]')).toHaveText("4K");
    await expect(badge.locator(".jhs-115-badge__sub")).toHaveText("字幕");
    expect(await page.evaluate(() => window.__reloadSearchCalls)).toEqual([]);

    // Contextmenu hydrates full match details on demand (videoOnly: false -> mediaType: "all") and opens chooser
    await badge.click({ button: "right" });
    const chooser = page.getByRole("dialog", { name: "SES-901 的 115 匹配 (1)" });
    await expect(chooser).toBeVisible();
    await expect(chooser.locator(".jhs-115-match-filename")).toHaveText("SES-901-4K-C.mp4");
    expect(await page.evaluate(() => window.__reloadSearchCalls)).toEqual([{ kw: "SES-901", mediaType: "all" }]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
});

test("115 viewport-first pool prioritizes visible cards over offscreen downloaded cards and brakes cleanly on RATE_LIMITED", async ({ page, context }, info) => {
    test.skip(info.project.name !== "desktop-wide", "deterministic viewport geometry and transient brake check");
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", error => pageErrors.push(error.stack || error.message));
    page.on("console", message => {
        if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) consoleErrors.push(message.text());
    });
    await fulfillHostFixtures(context);
    await page.goto("https://javdb.com/");
    await page.evaluate(() => {
        document.querySelector(".pagination-next")?.remove();
        const listRoot = document.querySelector(".movie-list");
        const firstCard = listRoot.querySelector(".item");
        firstCard.querySelector(".video-title strong").textContent = "VIS-101";
        firstCard.style.cssText = "position:fixed;top:120px;left:20px;width:180px;height:180px;";
        const visDown = document.createElement("div");
        visDown.className = "item";
        visDown.setAttribute("data-jhs-flags", JSON.stringify({ downloaded: true }));
        visDown.style.cssText = "position:fixed;top:120px;left:240px;width:180px;height:180px;";
        visDown.innerHTML = '<a href="/v/vis-102"><div class="video-title"><strong>VIS-102</strong> Vis Down</div></a>';
        const offDown = document.createElement("div");
        offDown.className = "item";
        offDown.setAttribute("data-jhs-flags", JSON.stringify({ downloaded: true }));
        offDown.style.cssText = "margin-top:2400px;width:180px;height:180px;";
        offDown.innerHTML = '<a href="/v/off-103"><div class="video-title"><strong>OFF-103</strong> Off Down</div></a>';
        listRoot.prepend(offDown);
        listRoot.append(visDown);
    });
    await injectUserscriptRuntime(page, {
        realFeedback: true,
        settingOverrides: { enable115Match: false, oneOneFiveConcurrency: 1, autoPage: "no", enableLoadReview: "no", enableLoadRelated: "no", enableLoadPreviewVideo: "no", defaultQuickFilterTab: "all" },
    });
    await page.waitForFunction(() => window.__jhsBrowserDiagnostics.bootstrapPhases["first-ready"]);
    await page.waitForFunction(() => Boolean(window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin")));

    await page.evaluate(async () => {
        const controller = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        const offline = controller.getRuntimeService("offline");
        window.__order = [];
        window.__rateLimit = true;
        offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offline.searchFilePage = async (_p, kw) => {
            window.__order.push(kw);
            if (window.__rateLimit) {
                throw Object.assign(new Error("429 too fast"), { code: "RATE_LIMITED" });
            }
            return {
                items: [{ name: `${kw}.mp4`, fileId: `f-${kw}`, videoId: `pc-${kw}`, folderId: "10" }],
                hasMore: false,
                nextOffset: 1,
            };
        };
        await controller.getRuntimeService("settings").set("enable115Match", true);
        // Set downloaded flags after runtime startup so host item sync cannot overwrite them
        const cards = [...document.querySelectorAll(".movie-list .item")];
        for (const card of cards) {
            const code = card.querySelector(".video-title strong")?.textContent?.trim();
            if (code === "VIS-102" || code === "OFF-103") {
                card.setAttribute("data-jhs-flags", JSON.stringify({ downloaded: true }));
            }
        }
        // Enqueue all 3 cards into the global scheduler simultaneously
        const scope = controller.lifecycleScope;
        for (const card of cards) controller.listQueue.add(card);
        void controller.drainListQueue(scope);
    });

    // Visible downloaded card (VIS-102) ran first and tripped RATE_LIMITED; remaining queued cards did not fire or show error badges
    await expect(page.locator('.item .jhs-115-badge--error')).toHaveCount(1);
    expect(await page.evaluate(() => window.__order)).toEqual(["VIS-102"]);
    await expect(page.locator(".toastify.jhs-toast--error")).toHaveCount(0);
    const infoToast = page.locator(".toastify.jhs-toast--info");
    await expect(infoToast).toHaveCount(1);
    const resumeBtn = infoToast.getByRole("button", { name: "恢复检查" });
    await expect(resumeBtn).toBeVisible();

    await page.evaluate(() => { window.__rateLimit = false; });
    await resumeBtn.click();

    await expect(page.locator('.item[data-jhs115-state="matched"]')).toHaveCount(3);
    // After resume, failed VIS-102 retries first (visible+down), then VIS-101 (visible) ahead of OFF-103 (offscreen+down)
    expect(await page.evaluate(() => window.__order)).toEqual(["VIS-102", "VIS-102", "VIS-101", "OFF-103"]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
});

test("115 list rename preserves card metadata, validates input/Enter, skips 2nd listDirectory, syncs sibling cards, and guards batch conflicts", async ({ page, context }, info) => {
    test.skip(info.project.name !== "desktop-wide", "comprehensive desktop E2E rename pipeline check");
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", error => pageErrors.push(error.stack || error.message));
    page.on("console", message => {
        if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) consoleErrors.push(message.text());
    });
    await fulfillHostFixtures(context);
    await page.goto("https://javdb.com/");
    await page.evaluate(() => {
        document.querySelector(".pagination-next")?.remove();
        const firstCard = document.querySelector(".movie-list .item");
        firstCard.innerHTML = '<a href="/v/abc123" title="Card Title"><div class="video-title"><strong>ABC-123</strong> Card Title</div></a><div class="tags"><a href="/actors/a1">ActorOne</a></div>';
        const twinCard = document.createElement("div");
        twinCard.className = "item";
        twinCard.innerHTML = '<a href="/v/abc123-twin" title="Card Title"><div class="video-title"><strong>ABC-123</strong> Card Title</div></a>';
        document.querySelector(".movie-list").append(twinCard);
    });
    await injectUserscriptRuntime(page, {
        realFeedback: true,
        beforeUserscriptInjection: host => host.addScriptTag({ path: fileURLToPath(new URL("../fixtures/layer-runtime/layer-1.0.9.min.js", import.meta.url)) }),
        settingOverrides: {
            enable115Match: false,
            oneOneFiveRenameTemplate: "${code} ${title} ${actors}${suffix}",
            autoPage: "no",
            enableLoadReview: "no",
            enableLoadRelated: "no",
            enableLoadPreviewVideo: "no",
            defaultQuickFilterTab: "all",
        },
    });
    await page.waitForFunction(() => window.__jhsBrowserDiagnostics.bootstrapPhases["first-ready"]);
    await page.waitForFunction(() => Boolean(window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin")));

    await page.evaluate(async () => {
        window.__listDirCalls = 0;
        window.__renameCalls = [];
        const controller = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        const offline = controller.getRuntimeService("offline");
        offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offline.searchFilePage = async () => ({
            items: [
                { name: "ABC-123 raw.mp4", fileId: "v1", videoId: "pc1", folderId: "10", size: 3 * 1024 ** 3 },
                { name: "ABC-123 alt.mp4", fileId: "v2", videoId: "pc2", folderId: "10", size: 2 * 1024 ** 3 },
                { name: "ABC-123 extra.mp4", fileId: "v3", videoId: "pc3", folderId: "10", size: 1024 ** 3 },
            ],
            hasMore: false,
            nextOffset: 3,
        });
        offline.listDirectory = async () => {
            window.__listDirCalls += 1;
            return {
                items: [
                    { fileId: "v1", name: "ABC-123 raw.mp4", isFolder: false },
                    { fileId: "s1", name: "ABC-123 raw.srt", isFolder: false },
                ],
                hasMore: false,
            };
        };
        offline.renameFile = async (_p, fileId, name) => {
            window.__renameCalls.push({ fileId, name });
            if (fileId === "s1") throw new Error("subtitle locked");
            return { success: true };
        };
        await controller.getRuntimeService("settings").set("enable115Match", true);
    });

    const badges = page.locator(".jhs-card-match-slot .jhs-115-badge");
    await expect(badges).toHaveCount(2);
    await badges.first().click();

    const chooser = page.getByRole("dialog", { name: "ABC-123 的 115 匹配 (3)" });
    await expect(chooser).toBeVisible();

    // Open single rename -> retains list card title & actor, validates illegal chars & submits on Enter without 2nd listDirectory
    await chooser.locator(".jhs-115-chooser__rename").first().click();
    const singleDlg = page.getByRole("dialog", { name: "重命名 115 文件" });
    const input = singleDlg.locator("input");
    await expect(input).toHaveValue("ABC-123 Card Title ActorOne.mp4");
    await input.fill("invalid/name.mp4");
    await input.press("Enter");
    await expect(singleDlg.getByRole("alert")).toBeVisible();
    await expect(input).toBeFocused();
    expect(await page.evaluate(() => window.__renameCalls)).toEqual([]);

    await input.fill("ABC-123 Card Title ActorOne.mp4");
    await input.press("Enter");
    await expect(singleDlg).toHaveCount(0);
    await expect(page.locator(".toastify.jhs-toast--error")).toContainText("同名字幕/封面改名失败");
    expect(await page.evaluate(() => window.__listDirCalls)).toBe(1);
    expect(await page.evaluate(() => window.__renameCalls)).toEqual([
        { fileId: "v1", name: "ABC-123 Card Title ActorOne.mp4" },
        { fileId: "s1", name: "ABC-123 Card Title ActorOne.srt" },
    ]);
    // Twin list card badge tooltip updates synchronously
    await expect(badges.nth(1)).toHaveAttribute("title", /ABC-123 Card Title ActorOne\.mp4/);

    // Batch rename detects duplicate target filenames among v2 & v3 and requires unchecking duplicate before submit
    await chooser.getByRole("button", { name: "批量重命名" }).click();
    const preview = page.getByRole("dialog", { name: "ABC-123 115 重命名预览" });
    await expect(preview).toBeVisible();
    await expect(preview).toContainText("存在重名冲突");
    const submitBtn = preview.getByRole("button", { name: "确认重命名所选文件" });
    await expect(submitBtn).toBeDisabled();
    await preview.getByRole("checkbox").nth(1).uncheck();
    await expect(submitBtn).toBeEnabled();
    await preview.locator(".layui-layer-close").click();
    await expect(preview).toHaveCount(0);

    // FC2 "无标题" placeholder is filtered out
    const fc2Meta = await page.evaluate(() => {
        const controller = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        const fc2 = document.createElement("div");
        fc2.className = "jhs-fc2-workspace";
        fc2.innerHTML = '<div class="jhs-fc2-title"><strong class="current-title">无标题</strong></div><span class="jhs-fc2-actor">Fc2Star</span><button class="t"></button>';
        return controller.getRenameOptions(fc2.querySelector(".t"));
    });
    expect(fc2Meta).toEqual({
        template: "${code} ${title} ${actors}${suffix}",
        title: "",
        actors: "Fc2Star",
    });

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
});

test("115 match chooser single rename resolves ${titlezh} on demand with busy state and DI translation service", async ({ page, context }, info) => {
    test.skip(info.project.name !== "desktop-wide", "desktop-wide covers 115 match ${titlezh} on-demand translation E2E");
    const { assertZeroErrors } = await boot(page, context, "detail", [
        { name: "start_657-C.mp4", fileId: "tz-c", videoId: "pick-tz", folderId: "10" },
    ], true);

    const hasInjectedTranslation = await page.evaluate(async () => {
        window.__tzRenameCalls = [];
        const owner = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        const hasTranslation = Boolean(owner.translation);
        document.querySelector(".column-video-info h1").textContent = "START-657 秘密の残業レッスン";
        document.querySelectorAll(".translated-title").forEach((n) => n.remove());
        owner.translation = {
            peekCached: async () => null,
            translate: () => new Promise((resolve) => {
                window.__resolveTzTranslate = resolve;
            }),
        };
        owner.offline.listDirectory = async () => ({ items: [{ fileId: "tz-c", name: "start_657-C.mp4", isFolder: false }], hasMore: false });
        owner.offline.renameFile = async (provider, fileId, name) => {
            window.__tzRenameCalls.push({ provider, fileId, name });
            return { success: true };
        };
        await owner.getRuntimeService("settings").set("oneOneFiveRenameTemplate", "${code} ${titlezh}${suffix}");
        return hasTranslation;
    });
    expect(hasInjectedTranslation).toBe(true);

    await page.locator(".jhs-115-manage-all").click();
    const chooser = page.getByRole("dialog", { name: "START-657 的 115 匹配 (1)" });
    await expect(chooser).toBeVisible();

    const renameBtn = chooser.locator(".jhs-115-chooser__rename").first();
    await renameBtn.click();
    await expect(renameBtn).toBeDisabled();
    await expect(renameBtn).toHaveAttribute("aria-busy", "true");
    await page.waitForFunction(() => typeof window.__resolveTzTranslate === "function");
    await page.evaluate(() => window.__resolveTzTranslate("秘密加班课程"));

    const renameDlg = page.getByRole("dialog", { name: "重命名 115 文件" });
    await expect(renameDlg).toBeVisible();
    await expect(renameBtn).toBeEnabled();
    await expect(renameDlg.locator("input")).toHaveValue("START-657 秘密加班课程-C.mp4");
    await renameDlg.getByRole("button", { name: "确认改名" }).click();
    await expect(chooser.locator(".jhs-115-match-filename").first()).toHaveText("START-657 秘密加班课程-C.mp4");
    expect(await page.evaluate(() => window.__tzRenameCalls)).toEqual([
        { provider: "one115", fileId: "tz-c", name: "START-657 秘密加班课程-C.mp4" },
    ]);
    assertZeroErrors();
});

test("115 chooser companion cover: toolbar order, single-fetch batch overwrite, single-row mutex, disabled targets, and mobile >=44px", async ({ page, context }, info) => {
    test.skip(!["desktop-wide", "mobile"].includes(info.project.name), "desktop and mobile cover chooser companion cover");
    const isMobile = info.project.name === "mobile";
    const coverUrl = "https://c0.jdbstatic.com/covers/start-657.jpg";

    const mixedMatches = [
        { name: "start_657-C.mp4", fileId: "cov-1", videoId: "pc-1", folderId: "10" },
        { name: "START657-CD2.mkv", fileId: "cov-2", videoId: "pc-2", folderId: "10" },
        { name: "START657-NO-DIR.mp4", fileId: "cov-3", videoId: "pc-3", folderId: "" },
        { name: "START657-NO-FID.mp4", fileId: "", videoId: "pc-4", folderId: "10" },
    ];

    await page.route(coverUrl, async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "image/svg+xml",
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="#2b6cb0"/></svg>',
        });
    });

    const { assertZeroErrors } = await boot(page, context, "detail", mixedMatches, true, {
        beforeUserscriptInjection: async (host) => {
            await host.addScriptTag({ path: fileURLToPath(new URL("../fixtures/layer-runtime/layer-1.0.9.min.js", import.meta.url)) });
            await host.evaluate((url) => {
                const img = document.querySelector(".column-video-cover img");
                if (img) img.setAttribute("src", url);

                const canvas = document.createElement("canvas");
                canvas.width = 80;
                canvas.height = 40;
                const ctx = canvas.getContext("2d");
                ctx.fillStyle = "#2b6cb0";
                ctx.fillRect(0, 0, 80, 40);
                const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
                const binary = atob(dataUrl.split(",")[1]);
                const bytes = new Uint8Array(binary.length);
                for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
                window.__fixtureCoverBytes = bytes.buffer;
                window.__coverFetchCalls = [];

                const origGm = window.GM_xmlhttpRequest;
                window.GM_xmlhttpRequest = (options) => {
                    if (String(options?.url || "") === url) {
                        window.__coverFetchCalls.push({ url: String(options.url), responseType: options.responseType || "" });
                        let aborted = false;
                        queueMicrotask(() => {
                            if (aborted) return;
                            const copy = window.__fixtureCoverBytes.slice(0);
                            options.onload?.({
                                status: 200,
                                response: copy,
                                responseText: "",
                                responseHeaders: "content-type: image/jpeg",
                                finalUrl: url,
                            });
                        });
                        return { abort() { aborted = true; options.onabort?.(); } };
                    }
                    return origGm(options);
                };
            }, coverUrl);
        },
    });

    await page.evaluate(() => {
        const owner = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        window.__coverOps = [];
        window.__coverUploads = [];
        window.__coverDeletes = [];
        window.__coverRenameCalls = [];
        window.__holdSingleUpload = false;
        let uploadSeq = 0;

        window.__dirItems10 = [
            { fileId: "cov-1", name: "start_657-C.mp4", isFolder: false, size: 1024 },
            { fileId: "cov-2", name: "START657-CD2.mkv", isFolder: false, size: 2048 },
            { fileId: "old-cov-1", name: "start_657-C.jpg", isFolder: false, size: 111, sha1: "0000000000000000000000000000000000000001" },
            { fileId: "old-cov-2", name: "START657-CD2.jpg", isFolder: false, size: 222, sha1: "0000000000000000000000000000000000000002" },
        ];

        owner.offline.listDirectory = async () => {
            window.__coverOps.push("list");
            return { items: window.__dirItems10.map((item) => ({ ...item })), hasMore: false, path: "/媒体库/10" };
        };
        owner.offline.uploadAsset = async (_provider, file, options) => {
            const execute = () => {
                uploadSeq += 1;
                const newId = `new-cov-${uploadSeq}`;
                window.__coverOps.push(`upload:${file.filename}:${newId}`);
                window.__coverUploads.push({
                    filename: file.filename,
                    folderId: file.folderId,
                    byteLength: file.bytes.byteLength,
                    accountId: options?.expectedAccountId,
                });
                window.__dirItems10.push({
                    fileId: newId,
                    name: file.filename,
                    isFolder: false,
                    size: file.bytes.byteLength,
                });
                return { fileId: newId, rapid: false };
            };
            if (window.__holdSingleUpload) {
                return new Promise((resolve) => {
                    window.__releaseSingleUpload = () => resolve(execute());
                });
            }
            return execute();
        };
        owner.offline.deleteFiles = async (_provider, fileIds) => {
            window.__coverOps.push(`delete:${fileIds.join(",")}`);
            window.__coverDeletes.push([...fileIds]);
            window.__dirItems10 = window.__dirItems10.filter((item) => !fileIds.includes(item.fileId));
            return { success: true, deleted: fileIds.length, batches: 1 };
        };
        owner.offline.renameFile = async (_provider, fileId, name) => {
            window.__coverRenameCalls.push({ fileId, name });
            return { success: true };
        };
    });

    await page.locator(".jhs-115-manage-all").click();
    const chooser = page.getByRole("dialog", { name: "START-657 的 115 匹配 (4)" });
    await expect(chooser).toBeVisible();

    // Verify toolbar order keeps 批量重命名 at nth-child(3) and appends 批量封面.
    await expect(chooser.locator(".jhs-115-chooser__toolbar > button:nth-child(3)")).toHaveText("批量重命名");
    const batchCoverBtn = chooser.locator(".jhs-115-chooser__batch-cover");
    await expect(batchCoverBtn).toBeVisible();
    await expect(batchCoverBtn).toHaveText("批量封面");

    // Rows missing fileId or folderId must disable [封面].
    const rowCov1 = chooser.locator('.jhs-115-chooser__row[data-jhs115-file-id="cov-1"]');
    const rowCov2 = chooser.locator('.jhs-115-chooser__row[data-jhs115-file-id="cov-2"]');
    const rowNoDir = chooser.locator('.jhs-115-chooser__row[data-jhs115-file-id="cov-3"]');
    const rowNoFid = chooser.locator('.jhs-115-chooser__row[data-jhs115-file-id=""]');
    await expect(rowCov1.locator(".jhs-115-chooser__cover")).toBeEnabled();
    await expect(rowCov2.locator(".jhs-115-chooser__cover")).toBeEnabled();
    await expect(rowNoDir.locator(".jhs-115-chooser__cover")).toBeDisabled();
    await expect(rowNoFid.locator(".jhs-115-chooser__cover")).toBeDisabled();

    // Both desktop-wide and mobile must keep zero horizontal overflow; mobile also verifies settled >=44px touch targets.
    const overflow = await chooser.evaluate((node) => node.scrollWidth > node.clientWidth);
    expect(overflow, "chooser horizontal overflow").toBe(false);
    if (isMobile) {
        for (const selector of [".jhs-115-chooser__toolbar .jhs-btn", ".jhs-115-chooser__actions .jhs-btn"]) {
            const buttons = chooser.locator(selector);
            const count = await buttons.count();
            expect(count).toBeGreaterThan(0);
            for (let i = 0; i < count; i += 1) {
                const btn = buttons.nth(i);
                if (await btn.isVisible()) {
                    // Wait for real layer-1.0.9 open scale animation to settle before measuring rendered height.
                    await expect.poll(async () => (await btn.boundingBox())?.height ?? 0, {
                        message: `${selector} #${i} height >= 44px`,
                    }).toBeGreaterThanOrEqual(44);
                }
            }
        }
    }

    // Batch cover fetches the public cover exactly once, blocks reentry/close while busy, and uploads landscape bytes as-is (verify before delete).
    await page.evaluate(() => { window.__holdSingleUpload = true; });
    await batchCoverBtn.click();
    await expect(batchCoverBtn).toBeDisabled();
    await expect(batchCoverBtn).toHaveAttribute("aria-busy", "true");
    await expect(rowCov1.locator(".jhs-115-chooser__cover")).toBeDisabled();
    await expect(rowCov1.locator(".jhs-115-chooser__rename")).toBeDisabled();
    await expect(rowCov1.locator(".jhs-115-chooser__delete")).toBeDisabled();
    await chooser.locator(".jhs-115-chooser__batch-cover").dispatchEvent("click");
    await page.keyboard.press("Escape");
    await expect(chooser).toBeVisible();
    await page.waitForFunction(() => typeof window.__releaseSingleUpload === "function");
    await page.evaluate(() => {
        window.__holdSingleUpload = false;
        window.__releaseSingleUpload();
        window.__releaseSingleUpload = undefined;
    });
    await expect(chooser.locator(".jhs-115-chooser__status")).toContainText("批量封面完成：上传 2");
    await expect(batchCoverBtn).toBeEnabled();
    await expect(batchCoverBtn).not.toHaveAttribute("aria-busy", "true");

    const fetchCalls = await page.evaluate(() => window.__coverFetchCalls);
    expect(fetchCalls).toEqual([{ url: coverUrl, responseType: "arraybuffer" }]);

    const fixtureByteLen = await page.evaluate(() => window.__fixtureCoverBytes.byteLength);
    const uploads = await page.evaluate(() => window.__coverUploads);
    expect(uploads).toEqual([
        { filename: "start_657-C.jpg", folderId: "10", byteLength: fixtureByteLen, accountId: "fixture-account" },
        { filename: "START657-CD2.jpg", folderId: "10", byteLength: fixtureByteLen, accountId: "fixture-account" },
    ]);

    const deletes = await page.evaluate(() => window.__coverDeletes);
    expect(deletes).toEqual([["old-cov-1"], ["old-cov-2"]]);

    const ops = await page.evaluate(() => window.__coverOps);
    const firstUploadIdx = ops.findIndex((entry) => entry.startsWith("upload:start_657-C.jpg:"));
    const firstDeleteIdx = ops.indexOf("delete:old-cov-1");
    expect(firstUploadIdx).toBeGreaterThanOrEqual(0);
    expect(firstDeleteIdx).toBeGreaterThan(firstUploadIdx);
    expect(ops.slice(firstUploadIdx + 1, firstDeleteIdx)).toContain("list");

    // Single-row cover upload sets row busy mutex blocking concurrent rename/delete/batch cover.
    await page.evaluate(() => { window.__holdSingleUpload = true; });
    const singleCoverBtn = rowCov1.locator(".jhs-115-chooser__cover");
    await singleCoverBtn.click();
    await expect(rowCov1).toHaveAttribute("aria-busy", "true");
    await expect(singleCoverBtn).toBeDisabled();
    await expect(rowCov1.locator(".jhs-115-chooser__rename")).toBeDisabled();
    await expect(rowCov1.locator(".jhs-115-chooser__delete")).toBeDisabled();
    await page.waitForFunction(() => typeof window.__releaseSingleUpload === "function");
    const fetchCountBeforeBlockedBatch = await page.evaluate(() => window.__coverFetchCalls.length);
    await batchCoverBtn.click();
    await expect(chooser.locator(".jhs-115-chooser__status")).toContainText("当前有文件操作进行中，请稍后再试");
    await expect(chooser).toBeVisible();
    expect(await page.evaluate(() => window.__coverFetchCalls.length)).toBe(fetchCountBeforeBlockedBatch);
    await page.evaluate(() => {
        window.__holdSingleUpload = false;
        window.__releaseSingleUpload();
        window.__releaseSingleUpload = undefined;
    });

    await expect(rowCov1).not.toHaveAttribute("aria-busy", "true");
    await expect(singleCoverBtn).toBeEnabled();
    await expect(rowCov1.locator(".jhs-115-chooser__rename")).toBeEnabled();
    await expect(rowCov1.locator(".jhs-115-chooser__delete")).toBeEnabled();
    await expect(chooser.locator(".jhs-115-chooser__status")).toContainText("伴生封面已上传：start_657-C.jpg");
    expect(await page.evaluate(() => window.__coverRenameCalls)).toEqual([]);
    assertZeroErrors();
});

test("115 chooser companion cover: missing public cover shows sanitized notice without credentials or raw URL", async ({ page, context }, info) => {
    test.skip(info.project.name !== "desktop-wide", "desktop-wide covers sanitized missing cover message");
    const { assertZeroErrors } = await boot(page, context, "detail", [
        { name: "start_657-C.mp4", fileId: "cov-miss-1", videoId: "pm-1", folderId: "10" },
    ], true);

    await page.evaluate(() => {
        const owner = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        window.__missUploads = 0;
        window.__missDeletes = 0;
        owner.offline.listDirectory = async () => ({ items: [{ fileId: "cov-miss-1", name: "start_657-C.mp4", isFolder: false }], hasMore: false });
        owner.offline.uploadAsset = async () => { window.__missUploads += 1; return { fileId: "bad" }; };
        owner.offline.deleteFiles = async () => { window.__missDeletes += 1; return { success: true }; };
        owner.scrape.fetchPublicCoverBytes = async () => ({
            bytes: null,
            mimeType: null,
            ext: null,
            sourceUrl: "",
            code: "START-657",
            meta: {},
            warnings: ["拉取失败 https://secret.example.com/cover.jpg?token=SUPER_SECRET&sid=ABC123 Bearer TOP_SECRET_KEY"],
        });
    });

    await page.locator(".jhs-115-manage-all").click();
    const chooser = page.getByRole("dialog", { name: "START-657 的 115 匹配 (1)" });
    await expect(chooser).toBeVisible();

    const status = chooser.locator(".jhs-115-chooser__status");
    await chooser.locator(".jhs-115-chooser__batch-cover").click();
    await expect(status).toBeVisible();
    await expect(status).toContainText("未获取到可用公共封面");
    const batchText = await status.textContent();
    expect(batchText).not.toContain("SUPER_SECRET");
    expect(batchText).not.toContain("TOP_SECRET_KEY");
    expect(batchText).not.toContain("secret.example.com");
    expect(batchText).not.toContain("https://");
    expect(batchText).toContain("[URL]");
    expect(batchText).toContain("[REDACTED]");

    await chooser.locator(".jhs-115-chooser__cover").first().click();
    await expect(status).toContainText("已跳过伴生封面 start_657-C.jpg");
    const singleText = await status.textContent();
    expect(singleText).not.toContain("SUPER_SECRET");
    expect(singleText).not.toContain("TOP_SECRET_KEY");
    expect(singleText).not.toContain("secret.example.com");
    expect(singleText).not.toContain("https://");
    expect(singleText).toContain("[URL]");
    expect(singleText).toContain("[REDACTED]");

    expect(await page.evaluate(() => ({ uploads: window.__missUploads, deletes: window.__missDeletes }))).toEqual({ uploads: 0, deletes: 0 });
    assertZeroErrors();
});
