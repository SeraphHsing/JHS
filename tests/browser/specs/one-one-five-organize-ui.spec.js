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
