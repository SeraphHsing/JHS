import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fulfillHostFixtures, injectUserscriptRuntime } from "../harness/runtime.js";
import { injectRealLayer } from "../harness/real-layer.js";
import { clickSettingsCategory } from "../harness/settings-navigation.js";

test.beforeEach(({}, info) => {
    test.skip(!["desktop-wide", "mobile"].includes(info.project.name), "desktop-wide and mobile cover actor route and manual offline");
});

const ACCOUNT_ID = "10086";
const VALID_MAGNET = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567";
const VALID_ED2K = "ed2k://|file|SSIS-001.mp4|1073741824|0123456789abcdef0123456789abcdef|/";
const INVALID_ED2K = "ed2k://|server|127.0.0.1|4661|/";
const VALID_HEX = "fedcba9876543210fedcba9876543210fedcba98";
const VALID_BASE32 = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const BARE_MAGNET = "magnet:?xt=urn:btih:111122223333444455556666777788889999aaaa";

function buildDefaultMockState() {
    return {
        accountId: ACCOUNT_ID,
        nextCid: 9200,
        authExpiredOnSubmit: false,
        searchTruncated: false,
        searchResults: [
            { cid: "101", pid: "100", n: "精选三上悠亚合集", tp: 1700000000 },
        ],
        folders: {
            "0": {
                cid: "0",
                pid: "",
                name: "",
                children: [
                    { cid: "100", name: "演员库" },
                    { cid: "200", name: "自定义目录" },
                    { cid: "500", name: "云下载" },
                ],
            },
            "100": {
                cid: "100",
                pid: "0",
                name: "演员库",
                children: [
                    { cid: "101", name: "精选三上悠亚合集" },
                    { cid: "102", name: "桃乃木香奈" },
                ],
            },
            "101": { cid: "101", pid: "100", name: "精选三上悠亚合集", children: [] },
            "102": { cid: "102", pid: "100", name: "桃乃木香奈", children: [] },
            "200": { cid: "200", pid: "0", name: "自定义目录", children: [] },
            "500": { cid: "500", pid: "0", name: "云下载", children: [] },
        },
    };
}

async function routeDetailWithActor(context) {
    const rawHtml = await readFile(new URL("../fixtures/javdb-detail-interactions.html", import.meta.url), "utf8");
    const withActor = rawHtml.replace(
        '<div class="panel-block first-block"><span class="value">ABC-123</span></div>',
        '<div class="panel-block first-block"><span class="value">ABC-123</span></div><div class="panel-block"><strong>演員:</strong> <span class="value"><a href="/actors/mikami" class="actor-female">三上悠亚</a><strong class="symbol female">♀</strong></span></div>',
    );
    await context.route("https://javdb.com/v/**", (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: withActor }));
}

async function bootPage(page, context, { url = "https://javdb.com/v/test-actor", settingOverrides = {} } = {}) {
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.stack || error.message));
    page.on("console", (message) => {
        if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) {
            consoleErrors.push(message.text());
        }
    });

    await fulfillHostFixtures(context);
    if (url.includes("/v/")) await routeDetailWithActor(context);
    await page.goto(url, { waitUntil: "domcontentloaded" });

    await injectUserscriptRuntime(page, {
        beforeUserscriptInjection: async (targetPage) => {
            await injectRealLayer(targetPage);
            await targetPage.evaluate((mockState) => {
                const state = structuredClone(mockState);
                const logs = [];
                const submits = [];
                window.__jhsActorMock = { state, logs, submits };

                const ensurePathTrail = (cid) => {
                    const trail = [];
                    let cursor = String(cid || "0");
                    const guard = new Set();
                    while (cursor && cursor !== "0" && state.folders[cursor] && !guard.has(cursor)) {
                        guard.add(cursor);
                        const node = state.folders[cursor];
                        trail.unshift({ cid: node.cid, name: node.name });
                        cursor = String(node.pid || "0");
                    }
                    return [{ cid: "0", name: "根目录" }, ...trail];
                };

                const resolvePath = (rawPath) => {
                    const segments = String(rawPath || "").split("/").map((seg) => seg.trim()).filter(Boolean);
                    let currentCid = "0";
                    for (const segment of segments) {
                        const parent = state.folders[currentCid];
                        const match = parent?.children?.find((child) => child.name === segment);
                        if (!match) return null;
                        currentCid = match.cid;
                    }
                    return currentCid;
                };

                const respond = (options, payload, status = 200) => {
                    const text = JSON.stringify(payload);
                    queueMicrotask(() => {
                        options.onload?.({
                            status,
                            response: payload,
                            responseText: text,
                            responseHeaders: "content-type: application/json",
                        });
                    });
                    return { abort() { options.onabort?.(); } };
                };

                const previousGm = window.GM_xmlhttpRequest;
                window.GM_xmlhttpRequest = (options) => {
                    const method = String(options.method || "GET").toUpperCase();
                    const rawUrl = String(options.url || "");
                    const body = typeof options.data === "string" ? options.data : "";
                    const params = Object.fromEntries(new URLSearchParams(body).entries());
                    let parsedUrl;
                    try {
                        parsedUrl = new URL(rawUrl);
                    } catch {
                        return previousGm?.(options);
                    }

                    if (parsedUrl.hostname === "115.com" && parsedUrl.searchParams.get("ac") === "space") {
                        if (state.authExpiredOnSpace) {
                            return respond(options, { state: false, errno: 99, error: "请先登录" });
                        }
                        return respond(options, { state: true, uid: state.accountId, sign: "mock-sign", time: 1700000000 });
                    }

                    if (parsedUrl.hostname === "115.com" && parsedUrl.pathname === "/web/lixian/" && parsedUrl.searchParams.get("ac") === "add_task_url" && method === "POST") {
                        logs.push({ kind: "submit", url: rawUrl, params });
                        if (state.authExpiredOnSubmit) {
                            return respond(options, { state: false, errno: 99, error: "请先登录" });
                        }
                        submits.push(params);
                        return respond(options, { state: true, task_id: `task-${submits.length}` });
                    }

                    if (parsedUrl.hostname === "webapi.115.com" && parsedUrl.pathname === "/files/getid") {
                        const targetPath = parsedUrl.searchParams.get("path") || "";
                        const foundCid = resolvePath(targetPath);
                        logs.push({ kind: "getid", path: targetPath, foundCid });
                        return respond(options, foundCid ? { state: true, id: foundCid } : { state: false, error: "not found" });
                    }

                    if (parsedUrl.hostname === "webapi.115.com" && parsedUrl.pathname === "/files/search") {
                        const query = parsedUrl.searchParams.get("search_value") || "";
                        const offset = Number(parsedUrl.searchParams.get("offset") || 0);
                        const limit = Number(parsedUrl.searchParams.get("limit") || 50);
                        const cid = parsedUrl.searchParams.get("cid") || "";
                        logs.push({ kind: "search", query, offset, limit, cid });
                        if (state.searchTruncated) {
                            const filler = Array.from({ length: limit }, (_, idx) => ({
                                cid: String(8000 + offset + idx),
                                pid: cid || "100",
                                n: `无关目录_${offset + idx}`,
                                tp: 1700000000,
                            }));
                            return respond(options, { state: true, count: limit * 4, data: filler });
                        }
                        const filtered = (state.searchResults || []).filter((entry) => !cid || String(entry.pid) === cid);
                        return respond(options, { state: true, count: filtered.length, data: offset === 0 ? filtered : [] });
                    }

                    if (parsedUrl.hostname === "webapi.115.com" && parsedUrl.pathname === "/files") {
                        const cid = parsedUrl.searchParams.get("cid") || "0";
                        const offset = Math.max(0, Number(parsedUrl.searchParams.get("offset") || 0));
                        const limit = Math.max(1, Number(parsedUrl.searchParams.get("limit") || 100));
                        const node = state.folders[cid] || { cid, pid: "0", name: "", children: [] };
                        const slice = (node.children || []).slice(offset, offset + limit).map((child) => ({
                            cid: child.cid,
                            pid: cid,
                            n: child.name,
                            tp: 1700000000,
                        }));
                        return respond(options, {
                            state: true,
                            count: (node.children || []).length,
                            path: ensurePathTrail(cid),
                            data: slice,
                        });
                    }

                    if (parsedUrl.hostname === "en.wikipedia.org" || parsedUrl.hostname === "ja.wikipedia.org" || parsedUrl.hostname === "zh.wikipedia.org") {
                        if (parsedUrl.pathname.endsWith("/w/api.php")) {
                            return respond(options, { query: { pages: {} } });
                        }
                        const html = "<!doctype html><html><body></body></html>";
                        queueMicrotask(() => {
                            options.onload?.({
                                status: 404,
                                response: html,
                                responseText: html,
                                responseHeaders: "content-type: text/html; charset=utf-8",
                            });
                        });
                        return { abort() { options.onabort?.(); } };
                    }

                    return previousGm?.(options);
                };
            }, buildDefaultMockState());
        },
        settingOverrides: {
            themeMode: "light",
            autoPage: "no",
            enable115Offline: true,
            enable123Offline: false,
            offlineProviderMode: "115",
            enable115OfflineOrganize: false,
            enable115OfflineAutoOrganize: false,
            enable115ActorFolderMatch: false,
            enableLoadReview: "no",
            enableLoadRelated: "no",
            enableLoadPreviewVideo: "no",
            needClosePage: "no",
            magnetDisplayMode: "native-dialog",
            ...settingOverrides,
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

async function assertNoHorizontalOverflow(locator, label) {
    const overflow = await locator.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
    }));
    expect(overflow.scrollWidth, `${label} horizontal overflow`).toBeLessThanOrEqual(overflow.clientWidth + 1);
}

async function openActorSettingsDialog(page) {
    await page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").openSettingDialog());
    const dialog = page.locator(".layui-layer").filter({ has: page.locator("#saveBtn") });
    await expect(dialog.locator("#saveBtn")).toHaveAttribute("data-jhs-settings-ready", "true");
    await clickSettingsCategory(dialog.locator('.side-menu-item[data-panel="cloud-panel"]'));
    await expect(dialog.locator("#cloud-settings-catalog")).toBeVisible();
    return dialog;
}

async function openHistoryOfflineTab(page) {
    await page.evaluate(() => window.unsafeWindow.pluginManager.getBean("HistoryPlugin").openHistory());
    const historyDialog = page.locator(".layui-layer").filter({ has: page.locator("#historyViewTabs") });
    await expect(historyDialog).toBeVisible();
    await historyDialog.locator('[data-history-view="offline"]').click();
    return historyDialog;
}

test("cloud settings keeps 14 rows, 12 115 rows, 4 subdialog cards, and persists actor and web subdialog config including keyboard reorder", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers actor settings persistence");
    const { assertZeroErrors } = await bootPage(page, context, { url: "https://javdb.com/" });

    const dialog = await openActorSettingsDialog(page);
    await expect(dialog.locator("#cloud-settings-catalog .jhs-setting-row")).toHaveCount(14);
    const one115Group = dialog.locator('[data-jhs-cloud-group="115"]');
    await expect(one115Group.locator(".jhs-setting-row")).toHaveCount(12);
    const subdialogCards = one115Group.locator(".jhs-115-subdialog-card");
    await expect(subdialogCards).toHaveCount(4);
    await expect(one115Group.locator("[data-jhs-115-subdialog-card]")).toHaveCount(4);
    await expect(one115Group.locator('[data-jhs-115-subdialog="organize"]')).toBeVisible();
    await expect(one115Group.locator('[data-jhs-115-subdialog="scrape"]')).toBeVisible();
    await expect(one115Group.locator('[data-jhs-115-subdialog="actor"]')).toBeVisible();
    await expect(one115Group.locator('[data-jhs-115-subdialog="web"]')).toBeVisible();
    await expect(one115Group.locator('[data-jhs-115-subdialog-card="web"] .jhs-115-subdialog-card__title')).toHaveText("115 站内增强");

    await one115Group.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await expect(one115Group).toBeInViewport({ ratio: 1 });
    for (let index = 0; index < 4; index += 1) {
        await expect(subdialogCards.nth(index)).toBeInViewport({ ratio: 1 });
    }
    await expect(dialog.locator(".jhs-setting-footer")).toBeInViewport({ ratio: 1 });
    await expect(dialog.locator("#saveBtn")).toBeInViewport({ ratio: 1 });

    // Open UI-02(4) web enhancement subdialog and verify controls, save, and close
    await one115Group.locator('[data-jhs-115-subdialog="web"]').click();
    const webSubdialog = page.locator("[data-jhs-115-subdialog-shell]");
    await expect(webSubdialog).toBeVisible();
    await expect(page.locator("#jhs-115-web-subdialog-style")).toHaveCount(1);
    const webInfoMode = webSubdialog.locator('[data-jhs-web-field="oneOneFiveWebInfoMode"]');
    await expect(webInfoMode).toHaveValue("off");
    const webMenuMaster = webSubdialog.locator('[data-jhs-web-field="enable115WebContextMenu"]');
    await expect(webMenuMaster).not.toBeChecked();
    await expect(webSubdialog.locator('[data-jhs-web-field="enable115WebMenuMove"]')).toBeDisabled();
    await webInfoMode.selectOption("compact");
    await webMenuMaster.check();
    await expect(webSubdialog.locator('[data-jhs-web-field="enable115WebMenuMove"]')).toBeEnabled();
    await webSubdialog.locator('[data-jhs-web-field="enable115WebMenuMove"]').check();
    await webSubdialog.locator("[data-jhs-115-subdialog-apply]").click();
    await expect(webSubdialog).toHaveCount(0);
    await expect(dialog.locator("#saveBtn")).toHaveAttribute("data-jhs-dirty-count", /[1-9]/);
    await dialog.locator("#saveBtn").click();
    await expect.poll(() => page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").snapshot().oneOneFiveWebInfoMode)).toBe("compact");
    await expect.poll(() => page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").snapshot().enable115WebMenuMove)).toBe(true);

    const cloudMetrics = await one115Group.evaluate((group) => {
        const grid = group.querySelector(".jhs-cloud-115-grid");
        const firstSwitch = group.querySelector('[data-jhs-setting="enableSubtitle115Upload"] input[type="checkbox"]');
        const secondRow = group.querySelector('[data-jhs-setting="enable115Offline"]');
        return {
            groupHeight: group.getBoundingClientRect().height,
            columnGap: grid ? getComputedStyle(grid).columnGap : "",
            pairGap: firstSwitch && secondRow ? secondRow.getBoundingClientRect().left - firstSwitch.getBoundingClientRect().right : null,
        };
    });
    expect(Number.parseFloat(cloudMetrics.columnGap)).toBeGreaterThanOrEqual(24);

    // Open actor subdialog and inspect defaults
    await one115Group.locator('[data-jhs-115-subdialog="actor"]').click();
    const subdialog = page.locator("[data-jhs-115-subdialog-shell]");
    await expect(subdialog).toBeVisible();
    await expect(page.locator("#jhs-115-actor-subdialog-style")).toHaveCount(1);

    const masterSwitch = subdialog.locator('[data-jhs-actor-field="enable115ActorFolderMatch"]');
    await expect(masterSwitch).not.toBeChecked();
    await expect(subdialog.locator("[data-jhs-actor-disabled-hint]")).toBeVisible();

    const actorSwitchMetrics = await subdialog.evaluate((root) => {
        const switchKeys = [
            "enable115ActorFolderMatch",
            "enable115ActorAutoSelect",
            "enable115ActorMergeFolder",
            "enable115ActorParseInfo",
        ];
        const switches = switchKeys.map((key) => ({
            key,
            right: root.querySelector(`[data-jhs-actor-field="${key}"]`)?.getBoundingClientRect().right ?? null,
        }));
        const maxResultsRight = root.querySelector('[data-jhs-actor-field="oneOneFiveActorMaxResults"]')?.getBoundingClientRect().right ?? null;
        return { switches, maxResultsRight };
    });
    const desktopRights = actorSwitchMetrics.switches.map((item) => item.right);
    expect(Math.max(...desktopRights) - Math.min(...desktopRights)).toBeLessThanOrEqual(1);
    expect(Math.abs(desktopRights[0] - actorSwitchMetrics.maxResultsRight)).toBeLessThanOrEqual(1);

    await masterSwitch.check();
    await expect(subdialog.locator("[data-jhs-actor-disabled-hint]")).toBeHidden();
    const dirtyBar = subdialog.locator("[data-jhs-115-subdialog-dirty]");
    await expect(dirtyBar).toBeVisible();
    await page.evaluate(() => {
        window.__jhsActorMock.state.authExpiredOnSpace = true;
    });
    await subdialog.locator('[data-jhs-actor-pick="oneOneFiveActorCustomDir"]').click();
    const pickError = subdialog.locator("[data-jhs-actor-pick-error]");
    await expect(pickError).toBeVisible();
    const overlapMetrics = await subdialog.evaluate((root) => {
        const body = root.querySelector(".jhs-115-subdialog__body");
        const alertEl = root.querySelector("[data-jhs-actor-pick-error]");
        const dirtyEl = root.querySelector("[data-jhs-115-subdialog-dirty]");
        const alertRect = alertEl?.getBoundingClientRect();
        const dirtyRect = dirtyEl?.getBoundingClientRect();
        const rootRect = root.getBoundingClientRect();
        return {
            inScrollBody: Boolean(body?.contains(alertEl)),
            alertTop: alertRect?.top ?? null,
            alertBottom: alertRect?.bottom ?? null,
            dirtyTop: dirtyRect?.top ?? null,
            dirtyBottom: dirtyRect?.bottom ?? null,
            shellTop: rootRect.top,
            shellBottom: rootRect.bottom,
        };
    });
    expect(overlapMetrics.inScrollBody).toBe(false);
    expect(overlapMetrics.alertBottom).toBeLessThanOrEqual(overlapMetrics.dirtyTop + 0.5);
    expect(overlapMetrics.alertTop).toBeGreaterThanOrEqual(overlapMetrics.shellTop);
    expect(overlapMetrics.alertBottom).toBeLessThanOrEqual(overlapMetrics.shellBottom);
    await page.evaluate(() => {
        window.__jhsActorMock.state.authExpiredOnSpace = false;
    });
    await subdialog.locator('[data-jhs-actor-field="enable115ActorAutoSelect"]').check();
    await subdialog.locator('[data-jhs-actor-field="oneOneFiveActorFolderRoot"]').fill("/演员库");
    await subdialog.locator('[data-jhs-actor-field="oneOneFiveActorCustomDir"]').fill("/自定义目录");
    await subdialog.locator('[data-jhs-actor-field="oneOneFiveActorMaxResults"]').fill("8");

    // Keyboard reorder: move "manual" up above "actor"
    const moveUpManual = subdialog.locator('[data-jhs-actor-order-item="manual"][data-jhs-actor-order-move="up"]');
    await moveUpManual.focus();
    await page.keyboard.press("Enter");
    const rowsAfter = await subdialog.locator("[data-jhs-actor-order-row]").evaluateAll((els) => els.map((el) => el.getAttribute("data-jhs-actor-order-row")));
    expect(rowsAfter).toEqual(["manual", "actor", "custom"]);

    const aliasText = "# 常用映射\n三上悠亚 = Yua Mikami, 鬼头桃菜";
    await subdialog.locator('[data-jhs-actor-field="oneOneFiveActorAliases"]').fill(aliasText);

    await subdialog.locator("[data-jhs-115-subdialog-apply]").click();
    await expect(subdialog).toHaveCount(0);

    await dialog.locator("#saveBtn").click();
    await expect.poll(() => page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").snapshot().enable115ActorFolderMatch)).toBe(true);

    // Close and reopen to confirm persistence
    await page.evaluate(() => window.layer.closeAll());
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(".layui-layer-shade")).toHaveCount(0);
    const reopened = await openActorSettingsDialog(page);
    await reopened.locator('[data-jhs-115-subdialog="actor"]').click();
    const reopenedSub = page.locator("[data-jhs-115-subdialog-shell]");
    await expect(reopenedSub.locator('[data-jhs-actor-field="enable115ActorFolderMatch"]')).toBeChecked();
    await expect(reopenedSub.locator('[data-jhs-actor-field="enable115ActorAutoSelect"]')).toBeChecked();
    await expect(reopenedSub.locator('[data-jhs-actor-field="oneOneFiveActorFolderRoot"]')).toHaveValue("/演员库");
    await expect(reopenedSub.locator('[data-jhs-actor-field="oneOneFiveActorCustomDir"]')).toHaveValue("/自定义目录");
    await expect(reopenedSub.locator('[data-jhs-actor-field="oneOneFiveActorMaxResults"]')).toHaveValue("8");
    const persistedRows = await reopenedSub.locator("[data-jhs-actor-order-row]").evaluateAll((els) => els.map((el) => el.getAttribute("data-jhs-actor-order-row")));
    expect(persistedRows).toEqual(["manual", "actor", "custom"]);
    await expect(reopenedSub.locator('[data-jhs-actor-field="oneOneFiveActorAliases"]')).toHaveValue(aliasText);

    // Close actor subdialog and confirm UI-02(4) web subdialog echoes persisted values cleanly
    await reopenedSub.locator("[data-jhs-115-subdialog-cancel]").click();
    await expect(reopenedSub).toHaveCount(0);
    await reopened.locator('[data-jhs-115-subdialog="web"]').click();
    const reopenedWebSub = page.locator("[data-jhs-115-subdialog-shell]");
    await expect(reopenedWebSub).toBeVisible();
    await expect(reopenedWebSub.locator('[data-jhs-web-field="oneOneFiveWebInfoMode"]')).toHaveValue("compact");
    await expect(reopenedWebSub.locator('[data-jhs-web-field="enable115WebMenuMove"]')).toBeChecked();
    await reopenedWebSub.locator("[data-jhs-115-subdialog-cancel]").click();
    await expect(reopenedWebSub).toHaveCount(0);

    assertZeroErrors();
});

test("actor route dialog handles weak match, cancel, UI-08 picker, custom dir, skip, root-missing, truncated, and strong auto-select", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers actor routing workflows");
    const { assertZeroErrors } = await bootPage(page, context, {
        settingOverrides: {
            enable115ActorFolderMatch: true,
            enable115ActorAutoSelect: false,
            oneOneFiveActorFolderRoot: "/演员库",
            oneOneFiveActorCustomDir: "/自定义目录",
            oneOneFiveOfflineFolderId: "500",
            oneOneFiveActorOrder: "actor,manual,custom",
        },
    });

    const nativeOfflineBtn = page.locator(".jhs-offline-native").first();
    await expect(nativeOfflineBtn).toBeVisible();

    // 1. Weak match shows score pill and cancel submits nothing
    await nativeOfflineBtn.click();
    const routeDialog = page.locator(".jhs-115-actor-route-dialog");
    await expect(routeDialog).toBeVisible();
    await expect(page.locator("#jhs-115-actor-route-dialog-style")).toHaveCount(1);
    await expect(routeDialog.locator(".jhs-115-ar__score.is-weak")).toBeVisible();
    await routeDialog.locator(".jhs-115-ar__cancel").click();
    await expect(routeDialog).toHaveCount(0);
    expect(await page.evaluate(() => window.__jhsActorMock.submits.length)).toBe(0);

    // 2. Switch to UI-08 picker from route dialog and submit selected folder
    await nativeOfflineBtn.click();
    await expect(routeDialog).toBeVisible();
    await routeDialog.locator(".jhs-115-ar__manual-btn").click();
    const picker = page.locator(".jhs-115-folder-picker-dialog");
    await expect(picker).toBeVisible();
    await picker.locator(".jhs-115-fp__row-enter", { hasText: "演员库" }).click();
    await picker.locator(".jhs-115-fp__row-enter", { hasText: "桃乃木香奈" }).click();
    await picker.locator(".jhs-115-fp__confirm").click();
    await expect.poll(() => page.evaluate(() => window.__jhsActorMock.submits.length)).toBe(1);
    expect(await page.evaluate(() => window.__jhsActorMock.submits[0].wp_path_id)).toBe("102");
    await page.getByRole("dialog", { name: "提示" }).getByRole("button", { name: "取消" }).click();
    await expect(page.locator(".layui-layer")).toHaveCount(0);

    // 3. Reset receipt lock and test custom dir choice
    await page.evaluate(() => {
        const plugin = window.unsafeWindow.pluginManager.getBean("UnifiedOfflinePlugin");
        plugin._submittedResources?.clear?.();
        plugin.submissionReceipts = null;
        window.__jhsActorMock.submits.length = 0;
        window.jQuery(".jhs-offline-native").first().removeClass("loading").removeAttr("aria-busy aria-disabled");
    });
    await nativeOfflineBtn.click();
    await expect(routeDialog).toBeVisible();
    await routeDialog.locator(".jhs-115-ar__custom-btn").click();
    await expect.poll(() => page.evaluate(() => window.__jhsActorMock.submits.length)).toBe(1);
    expect(await page.evaluate(() => window.__jhsActorMock.submits[0].wp_path_id)).toBe("200");
    await page.getByRole("dialog", { name: "提示" }).getByRole("button", { name: "取消" }).click();
    await expect(page.locator(".layui-layer")).toHaveCount(0);

    // 4. Skip routing falls through to default folder (/云下载 -> 500)
    await page.evaluate(() => {
        const plugin = window.unsafeWindow.pluginManager.getBean("UnifiedOfflinePlugin");
        plugin._submittedResources?.clear?.();
        window.__jhsActorMock.submits.length = 0;
        window.jQuery(".jhs-offline-native").first().removeClass("loading").removeAttr("aria-busy aria-disabled");
    });
    await nativeOfflineBtn.click();
    await expect(routeDialog).toBeVisible();
    await routeDialog.locator(".jhs-115-ar__skip").click();
    await expect.poll(() => page.evaluate(() => window.__jhsActorMock.submits.length)).toBe(1);
    expect(await page.evaluate(() => window.__jhsActorMock.submits[0].wp_path_id)).toBe("500");
    await page.getByRole("dialog", { name: "提示" }).getByRole("button", { name: "取消" }).click();
    await expect(page.locator(".layui-layer")).toHaveCount(0);

    // 5. Truncated search warns user in route dialog
    await page.evaluate(() => {
        const plugin = window.unsafeWindow.pluginManager.getBean("UnifiedOfflinePlugin");
        plugin._submittedResources?.clear?.();
        plugin.actorFolders?.invalidateCache?.();
        window.__jhsActorMock.state.searchTruncated = true;
        window.jQuery(".jhs-offline-native").first().removeClass("loading").removeAttr("aria-busy aria-disabled");
    });
    await nativeOfflineBtn.click();
    await expect(routeDialog).toBeVisible();
    await expect(routeDialog.locator(".jhs-115-ar__banner.is-warning")).toContainText("未确认扫全");
    await routeDialog.locator(".jhs-115-ar__cancel").click();
    await expect(routeDialog).toHaveCount(0);

    // 6. Missing root warns user in route dialog
    await page.evaluate(async () => {
        const plugin = window.unsafeWindow.pluginManager.getBean("UnifiedOfflinePlugin");
        plugin.actorFolders?.invalidateCache?.();
        window.__jhsActorMock.state.searchTruncated = false;
        await plugin.getRuntimeService("settings").set("oneOneFiveActorFolderRoot", "/不存在目录");
    });
    await nativeOfflineBtn.click();
    await expect(routeDialog).toBeVisible();
    await expect(routeDialog.locator(".jhs-115-ar__banner.is-warning")).toContainText("不存在");
    await routeDialog.locator(".jhs-115-ar__cancel").click();
    await expect(routeDialog).toHaveCount(0);

    // 7. Strong match (>=88) + autoSelect bypasses dialog and submits straight to actor folder
    await page.evaluate(async () => {
        const plugin = window.unsafeWindow.pluginManager.getBean("UnifiedOfflinePlugin");
        plugin._submittedResources?.clear?.();
        plugin.actorFolders?.invalidateCache?.();
        window.__jhsActorMock.submits.length = 0;
        window.__jhsActorMock.state.searchResults = [{ cid: "101", pid: "100", n: "三上悠亚", tp: 1700000000 }];
        const settings = plugin.getRuntimeService("settings");
        await settings.set("oneOneFiveActorFolderRoot", "/演员库");
        await settings.set("enable115ActorAutoSelect", true);
    });
    await nativeOfflineBtn.click();
    await expect.poll(() => page.evaluate(() => window.__jhsActorMock.submits.length)).toBe(1);
    await expect(routeDialog).toHaveCount(0);
    expect(await page.evaluate(() => window.__jhsActorMock.submits[0].wp_path_id)).toBe("101");

    assertZeroErrors();
});

test("detail page manual offline button toggles live with enable115Offline", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers detail manual offline visibility toggle");
    const { assertZeroErrors } = await bootPage(page, context, {
        settingOverrides: {
            enable115Offline: true,
        },
    });

    const detailBtn = page.locator(".jhs-detail-extra-tools #manual115OfflineBtn");
    await expect(detailBtn).toBeVisible();
    await page.evaluate(async () => {
        await window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").set("enable115Offline", false);
    });
    await expect(detailBtn).toBeHidden();
    await page.evaluate(async () => {
        await window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").set("enable115Offline", true);
    });
    await expect(detailBtn).toBeVisible();

    assertZeroErrors();
});

test("manual offline history entry toggles live, validates mixed batch, stops on AUTH_REQUIRED, and keeps bare magnet carNum null", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers manual offline dialog and history entry");
    const { assertZeroErrors } = await bootPage(page, context, {
        settingOverrides: {
            enable115Offline: true,
        },
    });

    const detailBtn = page.locator(".jhs-detail-extra-tools #manual115OfflineBtn");
    await expect(detailBtn).toBeVisible();

    // History offline empty state entry toggles live
    const historyDialog = await openHistoryOfflineTab(page);
    const historyManualBtn = historyDialog.locator(".jhs-manual-offline-btn");
    await expect(historyManualBtn).toBeVisible();
    await expect(historyDialog.locator("[data-jhs-empty-offline-toolbar]")).toBeVisible();
    await page.evaluate(async () => {
        await window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").set("enable115Offline", false);
    });
    await expect(historyManualBtn).toBeHidden();
    await page.evaluate(async () => {
        await window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").set("enable115Offline", true);
    });
    await expect(historyManualBtn).toBeVisible();

    // From history panel on a detail page, submit a bare magnet without stealing ABC-123
    await historyManualBtn.click();
    const manualDialog = page.locator(".jhs-115-manual-offline-dialog");
    await expect(manualDialog).toBeVisible();
    await expect(page.locator("#jhs-115-manual-offline-dialog-style")).toHaveCount(1);

    await manualDialog.locator(".jhs-115-mo__textarea").fill(BARE_MAGNET);
    await expect(manualDialog.locator(".jhs-115-mo__count-pill.is-valid")).toContainText("有效 1");
    await manualDialog.locator(".jhs-115-mo__submit").click();
    await expect(manualDialog.locator(".jhs-115-mo__submit")).toHaveText("完成");
    await manualDialog.locator(".jhs-115-mo__submit").click();
    await expect(manualDialog).toHaveCount(0);

    // History now has a non-empty offline record and still exposes manual offline button; carNum must be null
    await expect(historyDialog.locator(".jhs-record-card")).toHaveCount(1);
    await expect(historyDialog.locator(".jhs-manual-offline-btn")).toBeVisible();
    await expect(historyDialog.locator("[data-jhs-empty-offline-toolbar]")).toHaveCount(0);
    const savedHistory = await page.evaluate(async () => {
        const plugin = window.unsafeWindow.pluginManager.getBean("UnifiedOfflinePlugin");
        return plugin.getRuntimeService("state").getOfflineHistory();
    });
    expect(savedHistory).toHaveLength(1);
    expect(savedHistory[0].carNum).toBeNull();

    // Close history dialog and test detail entry: mixed batch, invalid ed2k, UI-08 target, AUTH_REQUIRED stop-batch
    await page.evaluate(() => window.layer.closeAll());
    await expect(historyDialog).toHaveCount(0);
    await expect(page.locator(".layui-layer-shade")).toHaveCount(0);
    await detailBtn.click();
    await expect(manualDialog).toBeVisible();
    await expect.poll(() => manualDialog.evaluate((el) => getComputedStyle(el).transform)).toMatch(/^(?:none|matrix\(1, 0, 0, 1, 0, 0\))$/);
    const emptyPreview = manualDialog.locator(".jhs-115-mo__preview");
    await expect(emptyPreview).toBeHidden();
    const emptyMetrics = await manualDialog.evaluate((el) => ({
        height: el.getBoundingClientRect().height,
        previewHidden: el.querySelector(".jhs-115-mo__preview")?.hidden ?? null,
    }));
    expect(emptyMetrics.height).toBeLessThan(520);
    expect(emptyMetrics.previewHidden).toBe(true);

    const batch25 = Array.from({ length: 25 }, (_, i) =>
        `magnet:?xt=urn:btih:${String(i).padStart(40, "a")}&dn=SSIS-${String(i + 1).padStart(3, "0")}.mp4`
    ).join("\n");
    const textarea = manualDialog.locator(".jhs-115-mo__textarea");
    await textarea.fill(batch25);
    await expect(emptyPreview).toBeVisible();
    await expect(manualDialog.locator(".jhs-115-mo__row")).toHaveCount(25);
    await expect.poll(() => manualDialog.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(emptyMetrics.height + 80);
    const expandedMetrics = await manualDialog.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const body = el.querySelector(".jhs-115-mo__body");
        const footer = el.querySelector(".jhs-115-mo__footer");
        const footerRect = footer?.getBoundingClientRect();
        return {
            height: rect.height,
            top: rect.top,
            bottom: rect.bottom,
            viewportHeight: window.innerHeight,
            footerBottom: footerRect?.bottom ?? 0,
            bodyScrollH: body?.scrollHeight ?? 0,
            bodyClientH: body?.clientHeight ?? 0,
        };
    });
    expect(expandedMetrics.height).toBeGreaterThan(emptyMetrics.height + 80);
    expect(expandedMetrics.height).toBeLessThanOrEqual(700.5);
    expect(expandedMetrics.top).toBeGreaterThanOrEqual(0);
    expect(expandedMetrics.bottom).toBeLessThanOrEqual(expandedMetrics.viewportHeight);
    expect(expandedMetrics.footerBottom).toBeLessThanOrEqual(expandedMetrics.viewportHeight);
    expect(expandedMetrics.bodyScrollH).toBeGreaterThan(expandedMetrics.bodyClientH);

    await textarea.fill("");
    await expect(emptyPreview).toBeHidden();
    await expect.poll(() => manualDialog.evaluate((el, target) => Math.abs(el.getBoundingClientRect().height - target), emptyMetrics.height)).toBeLessThanOrEqual(2);

    // Only invalid ed2k disables submit button
    await manualDialog.locator(".jhs-115-mo__textarea").fill(INVALID_ED2K);
    await expect(manualDialog.locator(".jhs-115-mo__count-pill.is-invalid")).toContainText("非法 1");
    await expect(manualDialog.locator(".jhs-115-mo__row.is-invalid")).toBeVisible();
    await expect(manualDialog.locator(".jhs-115-mo__submit")).toBeDisabled();

    // Mixed valid magnet + ed2k + bare 40-hex + bare 32-base32 + invalid ed2k
    await manualDialog.locator(".jhs-115-mo__textarea").fill([
        VALID_MAGNET,
        VALID_ED2K,
        VALID_HEX,
        VALID_BASE32,
        INVALID_ED2K,
    ].join("\n"));
    await expect(manualDialog.locator(".jhs-115-mo__count-pill.is-valid")).toContainText("有效 4");
    await expect(manualDialog.locator(".jhs-115-mo__count-pill.is-invalid")).toContainText("非法 1");
    await expect(manualDialog.locator(".jhs-115-mo__submit")).toHaveText("推送离线 (4)");

    // Select target directory via UI-08 picker
    await manualDialog.locator(".jhs-115-mo__pick-folder").click();
    const picker = page.locator(".jhs-115-folder-picker-dialog");
    await expect(picker).toBeVisible();
    await picker.locator(".jhs-115-fp__row-enter", { hasText: "演员库" }).click();
    await picker.locator(".jhs-115-fp__confirm").click();
    await expect(manualDialog.locator(".jhs-115-mo__target-value")).toContainText("/演员库");

    // Simulate AUTH_REQUIRED on first submit and verify batch halts immediately
    await page.evaluate(() => {
        window.__jhsActorMock.state.authExpiredOnSubmit = true;
        window.__jhsActorMock.logs.length = 0;
    });
    await manualDialog.locator(".jhs-115-mo__submit").click();
    await expect(manualDialog.locator(".jhs-115-mo__submit")).toHaveText("完成");
    await expect(manualDialog.locator(".jhs-115-mo__status")).toContainText("授权已失效");
    await expect(manualDialog.locator(".jhs-115-mo__badge.is-failed")).toHaveCount(1);
    await expect(manualDialog.locator(".jhs-115-mo__badge.is-aborted")).toHaveCount(3);
    const submitAttempts = await page.evaluate(() => window.__jhsActorMock.logs.filter((entry) => entry.kind === "submit").length);
    expect(submitAttempts).toBe(1);

    assertZeroErrors();
});

async function assertTouchTargets(dialogLocator, selector, label) {
    const controls = dialogLocator.locator(selector);
    const count = await controls.count();
    expect(count).toBeGreaterThan(0);
    for (let index = 0; index < count; index += 1) {
        const btn = controls.nth(index);
        if (await btn.isVisible()) {
            await expect(btn, `${label} #${index} min-height`).toHaveCSS("min-height", "44px");
            const box = await btn.boundingBox();
            expect(box?.height ?? 0, `${label} #${index} height >= 44px`).toBeGreaterThanOrEqual(44);
        }
    }
}

test("mobile actor route dialog, manual offline dialog, and actor subdialog keep 44px touch targets and zero overflow", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "mobile project covers touch target and overflow checks");
    const { assertZeroErrors } = await bootPage(page, context, {
        settingOverrides: {
            enable115Offline: true,
            enable115ActorFolderMatch: true,
            enable115ActorAutoSelect: false,
            oneOneFiveActorFolderRoot: "/演员库",
            oneOneFiveActorCustomDir: "/自定义目录",
        },
    });

    // Mobile actor route dialog (checked first so duplicate style registration does not mask touch checks)
    const offlineBtn = page.locator(".jhs-offline-native").first();
    await expect(offlineBtn).toBeVisible();
    await offlineBtn.click();
    const routeDialog = page.locator(".jhs-115-actor-route-dialog");
    await expect(routeDialog).toBeVisible();
    await expect.poll(() => routeDialog.evaluate((el) => getComputedStyle(el).transform)).toMatch(/^(?:none|matrix\(1, 0, 0, 1, 0, 0\))$/);
    await assertNoHorizontalOverflow(routeDialog.locator(".jhs-115-actor-route"), "mobile actor route");
    await assertTouchTargets(routeDialog, "button.jhs-btn", "mobile route button");
    await routeDialog.locator(".jhs-115-ar__cancel").click();
    await expect(routeDialog).toHaveCount(0);
    await expect(page.locator(".layui-layer-shade")).toHaveCount(0);

    // Mobile manual offline dialog
    const detailBtn = page.locator(".jhs-detail-extra-tools #manual115OfflineBtn");
    await expect(detailBtn).toBeVisible();
    await detailBtn.click();
    const manualDialog = page.locator(".jhs-115-manual-offline-dialog");
    await expect(manualDialog).toBeVisible();
    await expect.poll(() => manualDialog.evaluate((el) => getComputedStyle(el).transform)).toMatch(/^(?:none|matrix\(1, 0, 0, 1, 0, 0\))$/);
    await assertNoHorizontalOverflow(manualDialog.locator(".jhs-115-manual-offline"), "mobile manual offline");
    await assertTouchTargets(manualDialog, "button.jhs-btn", "mobile manual button");
    const mobileEmptyPreview = manualDialog.locator(".jhs-115-mo__preview");
    await expect(mobileEmptyPreview).toBeHidden();
    const mobileEmptyMetrics = await manualDialog.evaluate((el) => ({
        height: el.getBoundingClientRect().height,
        previewHidden: el.querySelector(".jhs-115-mo__preview")?.hidden ?? null,
    }));
    expect(mobileEmptyMetrics.previewHidden).toBe(true);

    const mobileBatch25 = Array.from({ length: 25 }, (_, i) =>
        `magnet:?xt=urn:btih:${String(i).padStart(40, "a")}&dn=SSIS-${String(i + 1).padStart(3, "0")}.mp4`
    ).join("\n");
    const mobileTextarea = manualDialog.locator(".jhs-115-mo__textarea");
    await mobileTextarea.fill(mobileBatch25);
    await expect(mobileEmptyPreview).toBeVisible();
    await expect(manualDialog.locator(".jhs-115-mo__row")).toHaveCount(25);
    await expect.poll(() => manualDialog.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(mobileEmptyMetrics.height + 60);
    const mobileExpandedMetrics = await manualDialog.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const body = el.querySelector(".jhs-115-mo__body");
        const footer = el.querySelector(".jhs-115-mo__footer");
        const footerRect = footer?.getBoundingClientRect();
        return {
            height: rect.height,
            top: rect.top,
            bottom: rect.bottom,
            viewportHeight: window.innerHeight,
            footerBottom: footerRect?.bottom ?? 0,
            bodyScrollH: body?.scrollHeight ?? 0,
            bodyClientH: body?.clientHeight ?? 0,
        };
    });
    expect(mobileExpandedMetrics.height).toBeGreaterThan(mobileEmptyMetrics.height + 60);
    expect(mobileExpandedMetrics.height).toBeLessThanOrEqual(mobileExpandedMetrics.viewportHeight * 0.9 + 1);
    expect(mobileExpandedMetrics.top).toBeGreaterThanOrEqual(0);
    expect(mobileExpandedMetrics.bottom).toBeLessThanOrEqual(mobileExpandedMetrics.viewportHeight);
    expect(mobileExpandedMetrics.footerBottom).toBeLessThanOrEqual(mobileExpandedMetrics.viewportHeight);
    expect(mobileExpandedMetrics.bodyScrollH).toBeGreaterThan(mobileExpandedMetrics.bodyClientH);
    await assertNoHorizontalOverflow(manualDialog.locator(".jhs-115-manual-offline"), "mobile manual offline expanded");
    await assertTouchTargets(manualDialog, "button.jhs-btn", "mobile manual button expanded");

    await mobileTextarea.fill("");
    await expect(mobileEmptyPreview).toBeHidden();
    await expect.poll(() => manualDialog.evaluate((el, target) => Math.abs(el.getBoundingClientRect().height - target), mobileEmptyMetrics.height)).toBeLessThanOrEqual(2);

    await manualDialog.locator(".jhs-115-mo__cancel").click();
    await expect(manualDialog).toHaveCount(0);
    await expect(page.locator(".layui-layer-shade")).toHaveCount(0);

    // Mobile actor subdialog
    const settingsDialog = await openActorSettingsDialog(page);
    await settingsDialog.locator('[data-jhs-115-subdialog="actor"]').click();
    const actorSubdialog = page.locator("[data-jhs-115-subdialog-shell]");
    await expect(actorSubdialog).toBeVisible();
    await expect.poll(() => actorSubdialog.evaluate((el) => getComputedStyle(el.closest(".layui-layer") || el).transform)).toMatch(/^(?:none|matrix\(1, 0, 0, 1, 0, 0\))$/);
    await assertNoHorizontalOverflow(actorSubdialog, "mobile actor subdialog");
    await assertTouchTargets(actorSubdialog, "button.jhs-btn", "mobile actor subdialog button");
    const mobileActorMetrics = await actorSubdialog.evaluate((root) => {
        const switchKeys = [
            "enable115ActorFolderMatch",
            "enable115ActorAutoSelect",
            "enable115ActorMergeFolder",
            "enable115ActorParseInfo",
        ];
        const switches = switchKeys.map((key) => ({
            key,
            right: root.querySelector(`[data-jhs-actor-field="${key}"]`)?.getBoundingClientRect().right ?? null,
        }));
        const maxResultsRight = root.querySelector('[data-jhs-actor-field="oneOneFiveActorMaxResults"]')?.getBoundingClientRect().right ?? null;
        return { switches, maxResultsRight };
    });
    const mobileRights = mobileActorMetrics.switches.map((item) => item.right);
    expect(Math.max(...mobileRights) - Math.min(...mobileRights)).toBeLessThanOrEqual(1);
    expect(Math.abs(mobileRights[0] - mobileActorMetrics.maxResultsRight)).toBeLessThanOrEqual(1);

    assertZeroErrors();
});

test("opening manual offline dialog before actor routing does not crash on duplicate folder picker style id", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "mobile verifies cross-feature style registration order");
    const { assertZeroErrors } = await bootPage(page, context, {
        settingOverrides: {
            enable115Offline: true,
            enable115ActorFolderMatch: true,
            enable115ActorAutoSelect: false,
            oneOneFiveActorFolderRoot: "/演员库",
            oneOneFiveActorCustomDir: "/自定义目录",
        },
    });

    await page.locator(".jhs-detail-extra-tools #manual115OfflineBtn").click();
    const manualDialog = page.locator(".jhs-115-manual-offline-dialog");
    await expect(manualDialog).toBeVisible();
    await manualDialog.locator(".jhs-115-mo__cancel").click();
    await expect(manualDialog).toHaveCount(0);
    await expect(page.locator(".layui-layer-shade")).toHaveCount(0);

    await page.locator(".jhs-offline-native").first().click();
    const routeDialog = page.locator(".jhs-115-actor-route-dialog");
    await expect(routeDialog).toBeVisible();
    await routeDialog.locator(".jhs-115-ar__cancel").click();
    await expect(routeDialog).toHaveCount(0);

    assertZeroErrors();
});
