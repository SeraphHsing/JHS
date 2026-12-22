import { test, expect } from "@playwright/test";
import { fulfillHostFixtures, injectUserscriptRuntime } from "../harness/runtime.js";
import { injectRealLayer } from "../harness/real-layer.js";

async function bootOrganizePage(page, context, { theme = "light", jobs = [], realLayer = false } = {}) {
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.stack || error.message));
    page.on("console", (message) => {
        if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) {
            consoleErrors.push(message.text());
        }
    });

    await fulfillHostFixtures(context);
    await page.goto("https://javdb.com/", { waitUntil: "domcontentloaded" });

    await page.evaluate((initialJobs) => {
        if (initialJobs.length) {
            window.localStorage.setItem(
                "__jhs_fixture_gm_jhs_one115_organize_jobs_v1",
                JSON.stringify({ version: 1, updatedAt: Date.now(), jobs: initialJobs }),
            );
        }
    }, jobs);

    await injectUserscriptRuntime(page, {
        beforeUserscriptInjection: realLayer ? injectRealLayer : undefined,
        settingOverrides: {
            themeMode: theme,
            autoPage: "no",
            enable115OfflineOrganize: false,
            enable115OfflineAutoOrganize: false,
            enableLoadReview: "no",
            enableLoadRelated: "no",
            enableLoadPreviewVideo: "no",
        },
    });

    await page.waitForFunction(() => Boolean(window.__jhsBrowserDiagnostics?.bootstrapPhases?.["first-ready"]));
    await page.waitForFunction(() => Boolean(window.unsafeWindow?.pluginManager?.getBean("UnifiedOfflinePlugin")));

    return {
        assertZeroErrors: () => {
            expect(pageErrors).toEqual([]);
            expect(consoleErrors).toEqual([]);
        },
    };
}

function createSampleJobs() {
    return [
        {
            id: "job-locked",
            accountId: "fixture-account",
            carNum: "SSIS-900",
            resourceUrl: "magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            taskId: "t-lock",
            infoHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            targetFolderId: "5193736",
            targetFolderPath: "/云下载",
            beforeIds: [],
            beforeFolderIds: [],
            status: "PlanReady",
            blockReason: "",
            errorMessage: "",
            kind: "folder",
            resultFolderId: "9001",
            resultFolderName: "SSIS-900",
            resultItemId: "",
            resultItemName: "",
            mergedNewIds: [],
            meta: { metaSource: "javdb" },
            verified: true,
            fc2Layout: null,
            plan: {
                kind: "folder",
                keeps: [],
                junk: [
                    { fileId: "j-1", name: "promo.mp4", path: "promo.mp4", reason: "too-small", isFolder: false },
                ],
                cleanupBlocked: true,
                cleanupBlockReason: "cleanup-would-empty-target",
                flattenPlan: { enabled: false, moves: [] },
                stats: { keepCount: 0, junkCount: 1 },
                renames: [],
            },
            folderTargetName: "",
            warnings: [],
            createdAt: 1000,
            updatedAt: 1000,
            startedAt: 1000,
            finishedAt: null,
        },
        {
            id: "job-ready",
            accountId: "fixture-account",
            carNum: "START-657",
            resourceUrl: "magnet:?xt=urn:btih:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            taskId: "t-ready",
            infoHash: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            targetFolderId: "5193736",
            targetFolderPath: "/云下载",
            beforeIds: [],
            beforeFolderIds: [],
            status: "PlanReady",
            blockReason: "",
            errorMessage: "",
            kind: "folder",
            resultFolderId: "9002",
            resultFolderName: "START-657",
            resultItemId: "",
            resultItemName: "",
            mergedNewIds: [],
            meta: { metaSource: "javdb" },
            verified: true,
            fc2Layout: null,
            plan: {
                kind: "folder",
                keeps: [{ fileId: "f-main", name: "start_657.mp4", isFolder: false }],
                junk: [{ fileId: "j-ad", name: "最新地址.txt", path: "最新地址.txt", reason: "ad-keyword", isFolder: false }],
                cleanupBlocked: false,
                cleanupBlockReason: "",
                flattenPlan: { enabled: false, moves: [] },
                stats: { keepCount: 1, junkCount: 1 },
                renames: [
                    {
                        fileId: "f-main",
                        originalName: "start_657.mp4",
                        targetName: "START-657-C.mp4",
                        rename: true,
                        skipped: false,
                        reason: "keep",
                    },
                ],
            },
            folderTargetName: "",
            warnings: [],
            createdAt: 1001,
            updatedAt: 1001,
            startedAt: 1001,
            finishedAt: null,
        },
    ];
}

test("desktop organize panel: bottom-left bounds, collapse/expand, safety lock, inline single rename, theme switch, and cloud-115 viewport fit", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers desktop organize panel");
    const { assertZeroErrors } = await bootOrganizePage(page, context, {
        theme: "light",
        jobs: createSampleJobs(),
        realLayer: false,
    });

    await page.evaluate(() => {
        window.__singleRenameCalls = [];
        const offlinePlugin = window.unsafeWindow.pluginManager.getBean("UnifiedOfflinePlugin");
        offlinePlugin.offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offlinePlugin.offline.renameFile = async (provider, fileId, targetName, opts) => {
            window.__singleRenameCalls.push({ provider, fileId, targetName, accountId: opts?.expectedAccountId });
            return { success: true };
        };
    });

    const panel = page.locator("[data-jhs-115-org-panel]");
    const desktopBox = panel.locator(".jhs-115-org-panel__desktop");
    await expect(desktopBox).toBeVisible();

    const box = await desktopBox.boundingBox();
    expect(box).not.toBeNull();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x).toBeLessThanOrEqual(40);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1440);
    expect(box.y + box.height).toBeLessThanOrEqual(900);
    expect(box.y + box.height).toBeGreaterThanOrEqual(800);

    // Safety lock banner and disabled cleanup button
    const lockedCard = panel.locator('[data-jhs-115-org-job="job-locked"]');
    await expect(lockedCard.locator("[data-jhs-115-org-lock]")).toContainText("清理安全锁");
    await expect(lockedCard.locator('[data-jhs-115-org-action="cleanup"]')).toBeDisabled();

    // Collapse / expand toggle
    await panel.locator("[data-jhs-115-org-collapse]").click();
    await expect(desktopBox).toBeHidden();
    const desktopPill = panel.locator('[data-jhs-115-org-pill="desktop"]');
    await expect(desktopPill).toBeVisible();
    await desktopPill.click();
    await expect(desktopBox).toBeVisible();

    // Inline single rename flow
    const readyCard = panel.locator('[data-jhs-115-org-job="job-ready"]');
    await readyCard.locator('[data-jhs-115-org-renames] summary').click();
    await readyCard.locator('[data-jhs-115-org-single-rename="f-main"]').click();
    const renameInput = readyCard.locator("[data-jhs-115-org-rename-input]");
    await expect(renameInput).toBeVisible();
    await renameInput.fill("invalid/name.mp4");
    await readyCard.locator("[data-jhs-115-org-rename-confirm]").click();
    await expect(readyCard.locator("[data-jhs-115-org-rename-error]")).toContainText("不能包含");

    await renameInput.fill("START-657-4K.mp4");
    await readyCard.locator("[data-jhs-115-org-rename-confirm]").click();
    await expect(readyCard.locator("[data-jhs-115-org-renames] ins")).toHaveText("START-657-4K.mp4");
    const calls = await page.evaluate(() => window.__singleRenameCalls);
    expect(calls).toEqual([
        { provider: "one115", fileId: "f-main", targetName: "START-657-4K.mp4", accountId: "fixture-account" },
    ]);

    // Theme switch dark -> light keeps panel visible
    await page.evaluate(async () => {
        await window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").set("themeMode", "dark");
    });
    await expect(page.locator("html")).toHaveAttribute("data-jhs-theme", "dark");
    await expect(desktopBox).toBeVisible();

    // Close panel, enqueue a new active job, and verify automatic wake-up
    await panel.locator("[data-jhs-115-org-close]").click();
    await expect(panel).toHaveCount(0);
    await page.evaluate(async () => {
        const offlinePlugin = window.unsafeWindow.pluginManager.getBean("UnifiedOfflinePlugin");
        await offlinePlugin.organize.enqueue({
            id: "job-wakeup",
            accountId: "fixture-account",
            carNum: "ABP-999",
            resourceUrl: "magnet:?xt=urn:btih:cccccccccccccccccccccccccccccccccccccccc",
            taskId: "t-wake",
            targetFolderId: "5193736",
            targetFolderPath: "/云下载",
            meta: { metaSource: "javdb" },
        });
    });
    await expect(panel).toHaveCount(1);
    await expect(desktopBox).toBeVisible();
    await expect(panel.locator('[data-jhs-115-org-job="job-wakeup"]')).toBeVisible();

    // Verify settings cloud-115 section stays fully in single viewport
    await page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").openSettingDialog("cloud-panel"));
    const dialog = page.locator(".layui-layer").filter({ has: page.locator("#saveBtn") });
    await expect(dialog.locator("#saveBtn")).toHaveAttribute("data-jhs-settings-ready", "true");
    const one115 = dialog.locator('[data-jhs-cloud-group="115"]');
    await one115.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await expect(one115).toBeInViewport({ ratio: 1 });

    assertZeroErrors();
});

test("mobile organize panel: compact bottom-left pill avoids FAB, opens drawer without horizontal overflow, and keeps 44px touch targets", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "mobile project covers compact pill and drawer");
    const { assertZeroErrors } = await bootOrganizePage(page, context, {
        theme: "light",
        jobs: createSampleJobs(),
        realLayer: true,
    });

    const panel = page.locator("[data-jhs-115-org-panel]");
    await expect(panel.locator(".jhs-115-org-panel__desktop")).toBeHidden();
    const mobilePill = panel.locator('[data-jhs-115-org-pill="mobile"]');
    await expect(mobilePill).toBeVisible();

    const fab = page.locator("#jhs-fab");
    await expect(fab).toBeVisible();

    const pillBox = await mobilePill.boundingBox();
    const fabBox = await fab.boundingBox();
    expect(pillBox).not.toBeNull();
    expect(fabBox).not.toBeNull();
    expect(pillBox.height).toBeGreaterThanOrEqual(44);
    expect(pillBox.x).toBeGreaterThanOrEqual(0);
    expect(pillBox.x + pillBox.width).toBeLessThanOrEqual(390);
    // Strict non-overlap with right-bottom FAB
    const overlapsHorizontally = pillBox.x < fabBox.x + fabBox.width && pillBox.x + pillBox.width > fabBox.x;
    const overlapsVertically = pillBox.y < fabBox.y + fabBox.height && pillBox.y + pillBox.height > fabBox.y;
    expect(overlapsHorizontally && overlapsVertically).toBe(false);

    // Open mobile drawer
    await mobilePill.click();
    const drawer = page.locator("[data-jhs-115-org-drawer]");
    await expect(drawer).toBeVisible();
    await expect(drawer.locator('[data-jhs-115-org-job="job-locked"] [data-jhs-115-org-lock]')).toContainText("清理安全锁");

    const hasHorizontalOverflow = await drawer.evaluate((node) => node.scrollWidth > node.clientWidth + 1);
    expect(hasHorizontalOverflow).toBe(false);

    const actionButtons = drawer.locator("button.jhs-btn, a.jhs-btn");
    const count = await actionButtons.count();
    expect(count).toBeGreaterThan(0);
    for (let index = 0; index < count; index += 1) {
        const btn = actionButtons.nth(index);
        if (await btn.isVisible()) {
            const btnBox = await btn.boundingBox();
            expect(btnBox?.height ?? 0, `drawer button #${index} touch height >= 44px`).toBeGreaterThanOrEqual(44);
        }
    }

    // Close mobile drawer and verify clean reset with no orphan nodes before reopening
    await page.locator(".jhs-115-org-drawer-dialog .layui-layer-close").click();
    await expect(drawer).toHaveCount(0);
    await expect(page.locator(".jhs-115-org-drawer-dialog")).toHaveCount(0);

    await mobilePill.click();
    await expect(drawer).toHaveCount(1);
    await expect(drawer).toBeVisible();
    await expect(drawer.locator('[data-jhs-115-org-job="job-ready"]')).toContainText("START-657");
    const reopenedOverflow = await drawer.evaluate((node) => node.scrollWidth > node.clientWidth + 1);
    expect(reopenedOverflow).toBe(false);
    const reopenedCount = await actionButtons.count();
    expect(reopenedCount).toBe(count);
    for (let index = 0; index < reopenedCount; index += 1) {
        const btn = actionButtons.nth(index);
        if (await btn.isVisible()) {
            const btnBox = await btn.boundingBox();
            expect(btnBox?.height ?? 0, `reopened drawer button #${index} touch height >= 44px`).toBeGreaterThanOrEqual(44);
        }
    }

    assertZeroErrors();
});

test("organize subdialog exposes ${titlezh} chip, inserts into focused field, and updates live example preview", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers organize subdialog chips and preview");
    const { assertZeroErrors } = await bootOrganizePage(page, context, {
        theme: "light",
        jobs: [],
        realLayer: true,
    });

    await page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").openSettingDialog("cloud-panel"));
    const dialog = page.locator(".layui-layer").filter({ has: page.locator("#saveBtn") });
    await expect(dialog.locator("#saveBtn")).toHaveAttribute("data-jhs-settings-ready", "true");

    await dialog.locator('[data-jhs-115-subdialog="organize"]').click();
    const subdialog = page.locator("[data-jhs-115-subdialog-shell]");
    await expect(subdialog).toBeVisible();

    const chips = subdialog.locator(".jhs-115-organize-var-chip");
    await expect(chips).toHaveCount(20);
    await expect(chips.nth(12)).toContainText("${title}");
    await expect(chips.nth(12)).toContainText("原标题");
    await expect(chips.nth(13)).toContainText("${titlezh}");
    await expect(chips.nth(13)).toContainText("中文标题");

    const renameField = subdialog.locator('[data-jhs-organize-field="oneOneFiveRenameTemplate"]');
    await renameField.click();
    await renameField.fill("${code} ");
    await chips.nth(13).click();
    await expect(renameField).toHaveValue("${code} ${titlezh}");
    await expect(subdialog.locator('[data-jhs-organize-preview="file"]')).toHaveText("START-657 秘密加班课程.mp4");

    await subdialog.locator("[data-jhs-115-subdialog-apply]").click();
    await expect(subdialog).toHaveCount(0);
    await expect(dialog.locator("#oneOneFiveRenameTemplate")).toHaveValue("${code} ${titlezh}");
    assertZeroErrors();
});

function createBlockedJobForPicker() {
    return {
        id: "job-blocked-pick",
        accountId: "fixture-account",
        carNum: "112726-001",
        resourceUrl: "magnet:?xt=urn:btih:dddddddddddddddddddddddddddddddddddddddd",
        taskId: "t-blocked",
        infoHash: "dddddddddddddddddddddddddddddddddddddddd",
        targetFolderId: "5193736",
        targetFolderPath: "/云下载",
        beforeIds: ["old-0"],
        beforeFolderIds: [],
        status: "Blocked",
        blockReason: "ambiguous",
        errorMessage: "目标目录出现多项新增结果，已安全跳过整理",
        kind: "",
        resultFolderId: "",
        resultFolderName: "",
        resultItemId: "",
        resultItemName: "",
        mergedNewIds: [],
        ambiguousCandidates: [
            {
                id: "dir-match",
                name: "caribbeancom-112726-001-very-long-folder-name-without-spaces-to-test-wrapping",
                isFolder: true,
                size: 0,
                isNew: true,
                hint: "match-folder",
            },
            {
                id: "file-main",
                name: "112726-001-super-long-filename-without-breaks-1080p-uncensored.mp4",
                isFolder: false,
                size: 2_684_354_560,
                isNew: true,
                hint: "match-file",
            },
            {
                id: "file-sub",
                name: "112726-001.chs.srt",
                isFolder: false,
                size: 48_128,
                isNew: true,
                hint: "misc",
            },
            {
                id: "file-other",
                name: "ABP-999.mp4",
                isFolder: false,
                size: 1_073_741_824,
                isNew: true,
                hint: "other-code",
            },
            {
                id: "file-cjk-long",
                name: "第一會所新片@SIS001@(SOD)(3DSVR-0395)お姉さんの高級ランジェリーに魅せられて…超长多行标题测试_本庄鈴_1.mp4",
                isFolder: false,
                size: 3_221_225_472,
                isNew: true,
                hint: "other-code",
            },
            {
                id: "file-extra-1",
                name: "3dsvr-1967-very-long-candidate-row-for-scroll-overflow-verification-part1.mp4",
                isFolder: false,
                size: 1_610_612_736,
                isNew: true,
                hint: "other-code",
            },
            {
                id: "file-extra-2",
                name: "3dsvr-1955-very-long-candidate-row-for-scroll-overflow-verification-part2.mp4",
                isFolder: false,
                size: 1_288_490_188,
                isNew: true,
                hint: "other-code",
            },
        ],
        meta: { metaSource: "page", code: "112726-001" },
        verified: true,
        fc2Layout: null,
        plan: null,
        folderTargetName: "",
        warnings: [],
        createdAt: 1002,
        updatedAt: 1002,
        startedAt: 1002,
        finishedAt: 1003,
    };
}

/** @param {import("@playwright/test").Locator} picker @param {{ expectMobileTouch?: boolean }} [options] */
async function assertPickerGeometry(picker, { expectMobileTouch = false } = {}) {
    const metrics = await picker.evaluate((pickerEl) => {
        const list = pickerEl.querySelector(".jhs-115-org-picker__list");
        const rows = [...pickerEl.querySelectorAll(".jhs-115-org-picker__item")];
        const items = rows.map((row) => {
            const style = getComputedStyle(row);
            const rowRect = row.getBoundingClientRect();
            const body = row.querySelector(".jhs-115-org-picker__body");
            const meta = row.querySelector(".jhs-115-org-picker__meta");
            const check = row.querySelector('input[type="checkbox"]');
            const bodyRect = body?.getBoundingClientRect();
            const metaRect = meta?.getBoundingClientRect();
            const checkRect = check?.getBoundingClientRect();
            return {
                id: row.getAttribute("data-jhs-115-org-picker-item") || "",
                display: style.display,
                marginBottom: style.marginBottom,
                scrollHeight: row.scrollHeight,
                clientHeight: row.clientHeight,
                rowTop: rowRect.top,
                rowBottom: rowRect.bottom,
                rowHeight: rowRect.height,
                bodyTop: bodyRect?.top ?? 0,
                bodyBottom: bodyRect?.bottom ?? 0,
                metaTop: metaRect?.top ?? 0,
                metaBottom: metaRect?.bottom ?? 0,
                checkWidth: checkRect?.width ?? 0,
            };
        });
        return {
            listScrollHeight: list?.scrollHeight ?? 0,
            listClientHeight: list?.clientHeight ?? 0,
            items,
        };
    });

    expect(metrics.items.length).toBeGreaterThanOrEqual(6);
    expect(metrics.listScrollHeight, "picker list scrolls instead of compressing rows").toBeGreaterThan(metrics.listClientHeight);

    for (let i = 0; i < metrics.items.length; i += 1) {
        const item = metrics.items[i];
        expect(item.display, `${item.id} display`).toBe("grid");
        expect(item.marginBottom, `${item.id} marginBottom`).toBe("0px");
        expect(item.scrollHeight, `${item.id} scrollHeight <= clientHeight + 1`).toBeLessThanOrEqual(item.clientHeight + 1);
        expect(item.bodyTop, `${item.id} bodyTop inside row`).toBeGreaterThanOrEqual(item.rowTop - 0.5);
        expect(item.bodyBottom, `${item.id} bodyBottom inside row`).toBeLessThanOrEqual(item.rowBottom + 0.5);
        expect(item.metaTop, `${item.id} metaTop inside row`).toBeGreaterThanOrEqual(item.rowTop - 0.5);
        expect(item.metaBottom, `${item.id} metaBottom inside row`).toBeLessThanOrEqual(item.rowBottom + 0.5);
        expect(item.checkWidth, `${item.id} checkbox width >= 17`).toBeGreaterThanOrEqual(17);
        if (expectMobileTouch) {
            expect(item.rowHeight, `${item.id} mobile row height >= 44`).toBeGreaterThanOrEqual(44);
        }
        if (i > 0) {
            const prev = metrics.items[i - 1];
            const prevContentBottom = Math.max(prev.bodyBottom, prev.metaBottom);
            const nextContentTop = Math.min(item.bodyTop, item.metaTop);
            expect(
                prevContentBottom,
                `${prev.id} content bottom <= ${item.id} content top + 0.5`,
            ).toBeLessThanOrEqual(nextContentTop + 0.5);
        }
    }
}

test("desktop organize panel: inline manual target picker toggles selection, refreshes candidates, submits cleanly without overflow", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers desktop inline picker");
    const { assertZeroErrors } = await bootOrganizePage(page, context, {
        theme: "light",
        jobs: [createBlockedJobForPicker()],
        realLayer: false,
    });

    await page.evaluate(() => {
        window.__pickerListCalls = 0;
        const offlinePlugin = window.unsafeWindow.pluginManager.getBean("UnifiedOfflinePlugin");
        offlinePlugin.offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offlinePlugin.offline.listDirectory = async (_provider, folderId) => {
            if (folderId === "5193736") {
                window.__pickerListCalls += 1;
                return {
                    path: "/云下载",
                    hasMore: false,
                    items: [
                        {
                            folderId: "dir-match",
                            name: "caribbeancom-112726-001-very-long-folder-name-without-spaces-to-test-wrapping",
                            isFolder: true,
                            size: 0,
                        },
                        {
                            fileId: "file-main",
                            name: "112726-001-super-long-filename-without-breaks-1080p-uncensored.mp4",
                            isFolder: false,
                            size: 2_684_354_560,
                        },
                        {
                            fileId: "file-sub",
                            name: "112726-001.chs.srt",
                            isFolder: false,
                            size: 48_128,
                        },
                        {
                            fileId: "file-refreshed-nfo",
                            name: "112726-001.nfo",
                            isFolder: false,
                            size: 1024,
                        },
                        {
                            fileId: "file-cjk-long",
                            name: "第一會所新片@SIS001@(SOD)(3DSVR-0395)お姉さんの高級ランジェリーに魅せられて…超长多行标题测试_本庄鈴_1.mp4",
                            isFolder: false,
                            size: 3_221_225_472,
                        },
                        {
                            fileId: "file-extra-1",
                            name: "3dsvr-1967-very-long-candidate-row-for-scroll-overflow-verification-part1.mp4",
                            isFolder: false,
                            size: 1_610_612_736,
                        },
                        {
                            fileId: "file-extra-2",
                            name: "3dsvr-1955-very-long-candidate-row-for-scroll-overflow-verification-part2.mp4",
                            isFolder: false,
                            size: 1_288_490_188,
                        },
                    ],
                };
            }
            if (folderId === "dir-match") {
                return {
                    path: "/云下载/caribbeancom-112726-001",
                    hasMore: false,
                    items: [{ fileId: "inner-1", name: "112726-001.mp4", isFolder: false, size: 2_684_354_560 }],
                };
            }
            return { path: "/", hasMore: false, items: [] };
        };
    });

    const panel = page.locator("[data-jhs-115-org-panel]");
    const desktopBox = panel.locator(".jhs-115-org-panel__desktop");
    const card = panel.locator('[data-jhs-115-org-job="job-blocked-pick"]');
    const pickBtn = card.locator('[data-jhs-115-org-action="pick-target"]');
    await expect(pickBtn).toHaveText("手动选定目录/文件");
    await pickBtn.click();

    const picker = card.locator(".jhs-115-org-picker");
    await expect(picker).toBeVisible();

    const confirmBtn = picker.locator("[data-jhs-115-org-picker-confirm]");
    await expect(confirmBtn).toBeDisabled();

    // Verify no horizontal overflow inside desktop panel and body
    const hasOverflow = await desktopBox.evaluate((node) => node.scrollWidth > node.clientWidth + 1);
    expect(hasOverflow).toBe(false);
    const bodyOverflow = await panel.locator(".jhs-115-org-panel__body").evaluate((node) => node.scrollWidth > node.clientWidth + 1);
    expect(bodyOverflow).toBe(false);

    // Simulate Bootstrap label { margin-bottom: 5px; } and assert all 7 geometry invariants
    await page.evaluate(() => {
        const style = document.createElement("style");
        style.id = "jhs-test-bootstrap-label";
        style.textContent = "label { margin-bottom: 5px; }";
        document.head.append(style);
    });
    await assertPickerGeometry(picker);
    await page.evaluate(() => document.getElementById("jhs-test-bootstrap-label")?.remove());

    // Preset multi-file selection, then mutually exclusive folder click
    await picker.locator('[data-jhs-115-org-picker-preset="match-misc"]').click();
    await expect(picker.locator('[data-jhs-115-org-picker-item="file-main"] input[type="checkbox"]')).toBeChecked();
    await expect(picker.locator('[data-jhs-115-org-picker-item="file-sub"] input[type="checkbox"]')).toBeChecked();
    await expect(confirmBtn).toBeEnabled();

    await picker.locator('[data-jhs-115-org-picker-item="dir-match"]').click();
    await expect(picker.locator('[data-jhs-115-org-picker-item="dir-match"] input[type="checkbox"]')).toBeChecked();
    await expect(picker.locator('[data-jhs-115-org-picker-item="file-main"] input[type="checkbox"]')).not.toBeChecked();

    // Refresh directory loads latest entry while preserving valid selection
    await picker.locator("[data-jhs-115-org-picker-refresh]").click();
    await expect(picker.locator('[data-jhs-115-org-picker-item="file-refreshed-nfo"]')).toBeVisible();
    await expect(picker.locator('[data-jhs-115-org-picker-item="dir-match"] input[type="checkbox"]')).toBeChecked();
    const listCallsAfterRefresh = await page.evaluate(() => window.__pickerListCalls);
    expect(listCallsAfterRefresh).toBeGreaterThanOrEqual(1);

    // Submit selected folder and confirm Blocked transitions cleanly
    await confirmBtn.click();
    await expect(picker).toHaveCount(0);
    await expect(card.locator("[data-jhs-115-org-status]")).not.toHaveAttribute("data-jhs-115-org-status", "Blocked");
    assertZeroErrors();
});

test("mobile organize drawer: inline manual target picker keeps 44px touch targets, zero overflow, and completes selection", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "mobile project covers drawer inline picker");
    const { assertZeroErrors } = await bootOrganizePage(page, context, {
        theme: "dark",
        jobs: [createBlockedJobForPicker()],
        realLayer: true,
    });

    await page.evaluate(() => {
        const offlinePlugin = window.unsafeWindow.pluginManager.getBean("UnifiedOfflinePlugin");
        offlinePlugin.offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offlinePlugin.offline.listDirectory = async (_provider, folderId) => {
            if (folderId === "5193736") {
                return {
                    path: "/云下载",
                    hasMore: false,
                    items: [
                        {
                            folderId: "dir-match",
                            name: "caribbeancom-112726-001-very-long-folder-name-without-spaces-to-test-wrapping",
                            isFolder: true,
                            size: 0,
                        },
                        {
                            fileId: "file-main",
                            name: "112726-001-super-long-filename-without-breaks-1080p-uncensored.mp4",
                            isFolder: false,
                            size: 2_684_354_560,
                        },
                        {
                            fileId: "file-sub",
                            name: "112726-001.chs.srt",
                            isFolder: false,
                            size: 48_128,
                        },
                        {
                            fileId: "file-cjk-long",
                            name: "第一會所新片@SIS001@(SOD)(3DSVR-0395)お姉さんの高級ランジェリーに魅せられて…超长多行标题测试_本庄鈴_1.mp4",
                            isFolder: false,
                            size: 3_221_225_472,
                        },
                        {
                            fileId: "file-extra-1",
                            name: "3dsvr-1967-very-long-candidate-row-for-scroll-overflow-verification-part1.mp4",
                            isFolder: false,
                            size: 1_610_612_736,
                        },
                        {
                            fileId: "file-extra-2",
                            name: "3dsvr-1955-very-long-candidate-row-for-scroll-overflow-verification-part2.mp4",
                            isFolder: false,
                            size: 1_288_490_188,
                        },
                    ],
                };
            }
            return { path: "/云下载/caribbeancom-112726-001", hasMore: false, items: [] };
        };
    });

    await page.locator('[data-jhs-115-org-pill="mobile"]').click();
    const drawer = page.locator("[data-jhs-115-org-drawer]");
    await expect(drawer).toBeVisible();

    const card = drawer.locator('[data-jhs-115-org-job="job-blocked-pick"]');
    await card.locator('[data-jhs-115-org-action="pick-target"]').click();
    const picker = card.locator(".jhs-115-org-picker");
    await expect(picker).toBeVisible();

    // Zero horizontal overflow in mobile drawer
    const drawerOverflow = await drawer.evaluate((node) => node.scrollWidth > node.clientWidth + 1);
    expect(drawerOverflow).toBe(false);

    // Simulate Bootstrap label { margin-bottom: 5px; } and assert all 7 geometry invariants on mobile
    await page.evaluate(() => {
        const style = document.createElement("style");
        style.id = "jhs-test-bootstrap-label";
        style.textContent = "label { margin-bottom: 5px; }";
        document.head.append(style);
    });
    await assertPickerGeometry(picker, { expectMobileTouch: true });
    await page.evaluate(() => document.getElementById("jhs-test-bootstrap-label")?.remove());

    // Every visible touch target (buttons and candidate rows) meets >= 44px
    const touchTargets = picker.locator("button.jhs-btn, .jhs-115-org-picker__item");
    const count = await touchTargets.count();
    expect(count).toBeGreaterThan(0);
    for (let index = 0; index < count; index += 1) {
        const el = touchTargets.nth(index);
        if (await el.isVisible()) {
            const box = await el.boundingBox();
            expect(box?.height ?? 0, `mobile picker target #${index} >= 44px`).toBeGreaterThanOrEqual(44);
        }
    }

    // Refresh, toggle file selection, confirm selection
    await picker.locator("[data-jhs-115-org-picker-refresh]").click();
    await picker.locator('[data-jhs-115-org-picker-preset="match-misc"]').click();
    await expect(picker.locator('[data-jhs-115-org-picker-item="file-main"] input[type="checkbox"]')).toBeChecked();
    await expect(picker.locator('[data-jhs-115-org-picker-item="file-sub"] input[type="checkbox"]')).toBeChecked();

    await picker.locator("[data-jhs-115-org-picker-confirm]").click();
    await expect(picker).toHaveCount(0);
    await expect(card.locator("[data-jhs-115-org-status]")).not.toHaveAttribute("data-jhs-115-org-status", "Blocked");

    const postSubmitOverflow = await drawer.evaluate((node) => node.scrollWidth > node.clientWidth + 1);
    expect(postSubmitOverflow).toBe(false);
    assertZeroErrors();
});

function createScrapeSampleJobs() {
    const base = {
        accountId: "fixture-account",
        resourceUrl: "magnet:?xt=urn:btih:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
        infoHash: "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
        targetFolderId: "5193736",
        targetFolderPath: "/云下载",
        beforeIds: [],
        beforeFolderIds: [],
        blockReason: "",
        errorMessage: "",
        resultFolderName: "",
        resultItemId: "",
        resultItemName: "",
        mergedNewIds: [],
        meta: { metaSource: "javdb" },
        verified: true,
        fc2Layout: null,
        plan: null,
        folderTargetName: "",
        warnings: [],
        finishedAt: 2005,
    };
    return [
        {
            ...base,
            id: "job-scrape-done",
            carNum: "START-651",
            taskId: "t-scrape-done",
            status: "Done",
            kind: "folder",
            resultFolderId: "9101",
            resultFolderName: "START-651",
            scrape: { status: "done", uploadedCount: 4, skippedCount: 0, warnings: [], updatedAt: 2000 },
            createdAt: 2000,
            updatedAt: 2000,
            startedAt: 2000,
        },
        {
            ...base,
            id: "job-scrape-partial",
            carNum: "START-657",
            taskId: "t-scrape-partial",
            status: "Done",
            kind: "folder",
            resultFolderId: "9102",
            resultFolderName: "START-657",
            scrape: {
                status: "partial",
                uploadedCount: 2,
                skippedCount: 1,
                warnings: ["剧照下载失败，已跳过 ([URL])"],
                updatedAt: 2001,
            },
            createdAt: 2001,
            updatedAt: 2001,
            startedAt: 2001,
        },
        {
            ...base,
            id: "job-scrape-failed",
            carNum: "SSIS-888",
            taskId: "t-scrape-failed",
            status: "Done",
            kind: "folder",
            resultFolderId: "9103",
            resultFolderName: "SSIS-888",
            scrape: {
                status: "failed",
                uploadedCount: 0,
                skippedCount: 0,
                warnings: ["未找到可用的公共封面地址"],
                updatedAt: 2002,
            },
            createdAt: 2002,
            updatedAt: 2002,
            startedAt: 2002,
        },
        {
            ...base,
            id: "job-failed-no-scrape",
            carNum: "ABP-404",
            taskId: "t-failed",
            status: "Failed",
            kind: "folder",
            resultFolderId: "9104",
            errorMessage: "离线下载失败",
            createdAt: 2003,
            updatedAt: 2003,
            startedAt: 2003,
        },
        {
            ...base,
            id: "job-blocked-no-scrape",
            carNum: "ABP-405",
            taskId: "t-blocked-ns",
            status: "Blocked",
            blockReason: "ambiguous",
            kind: "",
            resultFolderId: "",
            createdAt: 2004,
            updatedAt: 2004,
            startedAt: 2004,
        },
        {
            ...base,
            id: "job-done-no-target",
            carNum: "ABP-406",
            taskId: "t-done-nt",
            status: "Done",
            kind: "folder",
            resultFolderId: "",
            createdAt: 2005,
            updatedAt: 2005,
            startedAt: 2005,
        },
    ];
}

test("scrape subdialog keeps 14 cloud rows, validates 1..15 integer limit, skips disabled validation, applies draft only, and Esc restores focus", async ({ page, context }, testInfo) => {
    test.skip(!["desktop-wide", "mobile"].includes(testInfo.project.name), "desktop and mobile cover scrape subdialog");
    const isMobile = testInfo.project.name === "mobile";
    const { assertZeroErrors } = await bootOrganizePage(page, context, {
        theme: "light",
        jobs: [],
        realLayer: true,
    });

    await page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").openSettingDialog("cloud-panel"));
    const dialog = page.locator(".layui-layer").filter({ has: page.locator("#saveBtn") });
    await expect(dialog.locator("#saveBtn")).toHaveAttribute("data-jhs-settings-ready", "true");

    // 4 new scrape setting keys stay surfaces: [], so main catalog stays at 14 rows.
    await expect(dialog.locator("#cloud-settings-catalog .jhs-setting-row")).toHaveCount(14);

    const scrapeCard = dialog.locator(".jhs-115-subdialog-card").filter({ has: page.locator('[data-jhs-115-subdialog="scrape"]') });
    const scrapeTrigger = dialog.locator('[data-jhs-115-subdialog="scrape"]');
    await expect(scrapeTrigger).toBeVisible();
    await expect(scrapeCard.locator(".jhs-115-subdialog-card__summary")).toHaveText("未开启");
    if (isMobile) {
        await scrapeTrigger.scrollIntoViewIfNeeded();
        const triggerBox = await scrapeTrigger.boundingBox();
        expect(triggerBox?.height ?? 0, "scrape subdialog trigger height >= 44px").toBeGreaterThanOrEqual(44);
        const bodyOverflow = await dialog.locator(".jhs-setting-body").evaluate((node) => node.scrollWidth > node.clientWidth + 1);
        expect(bodyOverflow).toBe(false);
    }

    // Disabled state skips limit validation and applies cleanly to draft.
    await scrapeTrigger.focus();
    await scrapeTrigger.click();
    const subdialog = page.locator("[data-jhs-115-subdialog-shell]");
    await expect(subdialog).toBeVisible();
    const scrapeSwitch = subdialog.locator('[data-jhs-scrape-field="enable115OfflineScrape"]');
    const thumbSwitch = subdialog.locator('[data-jhs-scrape-field="enable115ScrapeThumb"]');
    const extrafanartSwitch = subdialog.locator('[data-jhs-scrape-field="enable115ScrapeExtrafanart"]');
    const limitInput = subdialog.locator('[data-jhs-scrape-field="oneOneFiveScrapeExtrafanartLimit"]');
    await expect(scrapeSwitch).not.toBeChecked();
    await expect(thumbSwitch).toBeDisabled();
    await expect(extrafanartSwitch).toBeDisabled();
    await expect(limitInput).toBeDisabled();
    await subdialog.locator("[data-jhs-115-subdialog-apply]").click();
    await expect(subdialog).toHaveCount(0);

    // Reopen, enable scrape & extrafanart, verify 1..15 integer validation rejects 0, 16, and decimals.
    await scrapeTrigger.focus();
    await scrapeTrigger.click();
    await expect(subdialog).toBeVisible();
    if (isMobile) {
        const subOverflow = await subdialog.locator(".jhs-115-subdialog__body").evaluate((node) => node.scrollWidth > node.clientWidth + 1);
        expect(subOverflow).toBe(false);
        for (const selector of ["[data-jhs-115-subdialog-cancel]", "[data-jhs-115-subdialog-apply]"]) {
            // Wait for real layer-1.0.9 open scale animation to settle before measuring rendered height.
            await expect.poll(async () => (await subdialog.locator(selector).boundingBox())?.height ?? 0, {
                message: `${selector} height >= 44px`,
            }).toBeGreaterThanOrEqual(44);
        }
    }

    await scrapeSwitch.check();
    await expect(thumbSwitch).toBeEnabled();
    await expect(extrafanartSwitch).toBeEnabled();
    await expect(limitInput).toBeDisabled();

    await extrafanartSwitch.check();
    await expect(limitInput).toBeEnabled();
    const alertBanner = subdialog.locator(".jhs-115-subdialog__error");
    const applyBtn = subdialog.locator("[data-jhs-115-subdialog-apply]");

    for (const invalidValue of ["0", "16", "3.5"]) {
        await limitInput.fill(invalidValue);
        await applyBtn.click();
        await expect(subdialog).toHaveCount(1);
        await expect(alertBanner).toBeVisible();
        await expect(alertBanner).not.toHaveText("");
    }

    const persistedBeforeApply = await page.evaluate(() => (
        window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").snapshot().enable115OfflineScrape
    ));

    // Valid integer applies to draft only (underlying persisted setting remains unchanged).
    await limitInput.fill("9");
    await expect(alertBanner).toBeEmpty();
    await applyBtn.click();
    await expect(subdialog).toHaveCount(0);
    await expect(scrapeCard.locator(".jhs-115-subdialog-card__summary")).toHaveText("已开启 · 含缩略图 · 剧照 9 张");
    await expect(dialog.locator("#discardSettingsBtn")).toBeVisible();
    const persistedAfterApply = await page.evaluate(() => (
        window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").snapshot().enable115OfflineScrape
    ));
    expect(persistedAfterApply).toBe(persistedBeforeApply);
    expect(persistedAfterApply).not.toBe(true);

    // Reopen, mutate without applying, and press Escape: closes only subdialog, restores focus, discards edits.
    await scrapeTrigger.focus();
    await scrapeTrigger.click();
    await expect(subdialog).toBeVisible();
    await limitInput.fill("12");
    await page.keyboard.press("Escape");
    await expect(subdialog).toHaveCount(0);
    await expect(dialog.locator("#saveBtn")).toBeVisible();
    await expect(scrapeTrigger).toBeFocused();
    await expect(scrapeCard.locator(".jhs-115-subdialog-card__summary")).toHaveText("已开启 · 含缩略图 · 剧照 9 张");

    assertZeroErrors();
});

test("desktop organize panel: renders scrape summaries, runs overwrite re-scrape with busy lock, and hides action on invalid jobs", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers scrape summary and re-scrape action");
    const { assertZeroErrors } = await bootOrganizePage(page, context, {
        theme: "light",
        jobs: createScrapeSampleJobs(),
        realLayer: false,
    });

    await page.evaluate(() => {
        window.__scrapeCalls = [];
        const offlinePlugin = window.unsafeWindow.pluginManager.getBean("UnifiedOfflinePlugin");
        offlinePlugin.offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offlinePlugin.offline.listDirectory = async (_provider, folderId) => ({
            path: `/云下载/${folderId}`,
            hasMore: false,
            items: [{ fileId: `v-${folderId}`, name: "START-657.mp4", isFolder: false }],
        });
        offlinePlugin.organize.scrape = {
            scrapeTarget: (input) => new Promise((resolve) => {
                window.__scrapeCalls.push({
                    targetFolderId: input.targetFolderId,
                    conflictMode: input.conflictMode,
                    videoNames: input.videoNames,
                    isSharedDir: input.isSharedDir,
                });
                window.__resolveScrape = () => resolve({
                    status: "done",
                    uploadedCount: 5,
                    skippedCount: 0,
                    warnings: [],
                    updatedAt: Date.now(),
                });
            }),
        };
    });

    const panel = page.locator("[data-jhs-115-org-panel]");
    const doneCard = panel.locator('[data-jhs-115-org-job="job-scrape-done"]');
    const partialCard = panel.locator('[data-jhs-115-org-job="job-scrape-partial"]');
    const failedScrapeCard = panel.locator('[data-jhs-115-org-job="job-scrape-failed"]');

    await expect(doneCard.locator(".jhs-115-org-scrape")).toHaveAttribute("data-jhs-115-org-scrape", "done");
    await expect(doneCard.locator(".jhs-115-org-scrape__summary")).toHaveText("刮削完成 4 项");
    await expect(partialCard.locator(".jhs-115-org-scrape")).toHaveAttribute("data-jhs-115-org-scrape", "partial");
    await expect(partialCard.locator(".jhs-115-org-scrape__summary")).toHaveText("刮削部分完成 2 项（跳过 1）");
    await expect(partialCard.locator(".jhs-115-org-scrape__warnings li")).toHaveText(["剧照下载失败，已跳过 ([URL])"]);
    await expect(failedScrapeCard.locator(".jhs-115-org-scrape")).toHaveAttribute("data-jhs-115-org-scrape", "failed");
    await expect(failedScrapeCard.locator(".jhs-115-org-scrape__summary")).toHaveText("刮削失败");
    await expect(failedScrapeCard.locator(".jhs-115-org-scrape__warnings li")).toHaveText(["未找到可用的公共封面地址"]);

    // Failed, Blocked, and no-target Done jobs must not show re-scrape button.
    for (const jobId of ["job-failed-no-scrape", "job-blocked-no-scrape", "job-done-no-target"]) {
        const card = panel.locator(`[data-jhs-115-org-job="${jobId}"]`);
        await expect(card).toBeVisible();
        await expect(card.locator('[data-jhs-115-org-action="scrape"]')).toHaveCount(0);
        await expect(card.locator(".jhs-115-org-scrape")).toHaveCount(0);
    }

    // Trigger overwrite re-scrape, verify busy lock, then resolve and confirm updated summary.
    const scrapeBtn = partialCard.locator('[data-jhs-115-org-action="scrape"]');
    await expect(scrapeBtn).toHaveText("重新补刮");
    await scrapeBtn.click();
    await expect(scrapeBtn).toBeDisabled();
    await expect(scrapeBtn).toHaveAttribute("aria-busy", "true");
    await page.waitForFunction(() => typeof window.__resolveScrape === "function");
    expect(await page.evaluate(() => window.__scrapeCalls)).toEqual([
        { targetFolderId: "9102", conflictMode: "overwrite", videoNames: ["START-657.mp4"], isSharedDir: false },
    ]);

    await page.evaluate(() => window.__resolveScrape());
    await expect(partialCard.locator(".jhs-115-org-scrape")).toHaveAttribute("data-jhs-115-org-scrape", "done");
    await expect(partialCard.locator(".jhs-115-org-scrape__summary")).toHaveText("刮削完成 5 项");
    await expect(partialCard.locator(".jhs-115-org-scrape__warnings")).toHaveCount(0);
    await expect(scrapeBtn).toBeEnabled();
    await expect(scrapeBtn).not.toHaveAttribute("aria-busy", "true");

    assertZeroErrors();
});

test("mobile organize drawer: scrape summary and re-scrape button meet 44px touch height with zero overflow", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "mobile project covers drawer scrape summary and touch height");
    const { assertZeroErrors } = await bootOrganizePage(page, context, {
        theme: "light",
        jobs: createScrapeSampleJobs(),
        realLayer: true,
    });

    await page.evaluate(() => {
        const offlinePlugin = window.unsafeWindow.pluginManager.getBean("UnifiedOfflinePlugin");
        offlinePlugin.offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offlinePlugin.offline.listDirectory = async (_provider, folderId) => ({
            path: `/云下载/${folderId}`,
            hasMore: false,
            items: [{ fileId: `v-${folderId}`, name: "START-657.mp4", isFolder: false }],
        });
        offlinePlugin.organize.scrape = {
            scrapeTarget: () => new Promise((resolve) => {
                window.__resolveMobileScrape = () => resolve({
                    status: "done",
                    uploadedCount: 3,
                    skippedCount: 0,
                    warnings: [],
                    updatedAt: Date.now(),
                });
            }),
        };
    });

    await page.locator('[data-jhs-115-org-pill="mobile"]').click();
    const drawer = page.locator("[data-jhs-115-org-drawer]");
    await expect(drawer).toBeVisible();

    const partialCard = drawer.locator('[data-jhs-115-org-job="job-scrape-partial"]');
    await expect(partialCard.locator(".jhs-115-org-scrape")).toBeVisible();
    for (const jobId of ["job-failed-no-scrape", "job-blocked-no-scrape", "job-done-no-target"]) {
        await expect(drawer.locator(`[data-jhs-115-org-job="${jobId}"] [data-jhs-115-org-action="scrape"]`)).toHaveCount(0);
    }

    const overflow = await drawer.evaluate((node) => node.scrollWidth > node.clientWidth + 1);
    expect(overflow).toBe(false);

    const scrapeButtons = drawer.locator('[data-jhs-115-org-action="scrape"]');
    const btnCount = await scrapeButtons.count();
    expect(btnCount).toBe(3);
    for (let index = 0; index < btnCount; index += 1) {
        const btn = scrapeButtons.nth(index);
        await btn.scrollIntoViewIfNeeded();
        const box = await btn.boundingBox();
        expect(box?.height ?? 0, `mobile scrape button #${index} height >= 44px`).toBeGreaterThanOrEqual(44);
    }

    const targetBtn = partialCard.locator('[data-jhs-115-org-action="scrape"]');
    await targetBtn.click();
    await expect(targetBtn).toBeDisabled();
    await expect(targetBtn).toHaveAttribute("aria-busy", "true");
    await page.waitForFunction(() => typeof window.__resolveMobileScrape === "function");
    await page.evaluate(() => window.__resolveMobileScrape());
    await expect(partialCard.locator(".jhs-115-org-scrape__summary")).toHaveText("刮削完成 3 项");
    await expect(targetBtn).toBeEnabled();

    const postOverflow = await drawer.evaluate((node) => node.scrollWidth > node.clientWidth + 1);
    expect(postOverflow).toBe(false);
    assertZeroErrors();
});
