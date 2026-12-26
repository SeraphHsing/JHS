import { test, expect } from "@playwright/test";
import { fulfillHostFixtures, injectUserscriptRuntime } from "../harness/runtime.js";
import { injectRealLayer } from "../harness/real-layer.js";
import { clickSettingsCategory } from "../harness/settings-navigation.js";

test.beforeEach(({}, info) => {
    test.skip(!["desktop-wide", "mobile"].includes(info.project.name), "desktop-wide and mobile cover folder picker");
});

const ACCOUNT_ID = "10086";
const PINS_STORAGE_KEY = "jhs_one115_folder_pins_v1";

function buildDefaultTree() {
    const pagedChildren = Array.from({ length: 102 }, (_, index) => {
        const seq = String(index + 1).padStart(3, "0");
        return { cid: String(5000 + index), name: `分页演员_${seq}` };
    });
    return {
        accountId: ACCOUNT_ID,
        nextCid: 9100,
        folders: {
            "0": {
                cid: "0",
                pid: "",
                name: "",
                children: [
                    { cid: "100", name: "演员库" },
                    { cid: "200", name: "待分类" },
                    { cid: "300", name: "分页目录" },
                ],
            },
            "100": {
                cid: "100",
                pid: "0",
                name: "演员库",
                children: [
                    { cid: "101", name: "三上悠亚" },
                    { cid: "102", name: "桃乃木香奈" },
                ],
            },
            "101": {
                cid: "101",
                pid: "100",
                name: "三上悠亚",
                children: [],
            },
            "102": {
                cid: "102",
                pid: "100",
                name: "桃乃木香奈",
                children: [],
            },
            "200": {
                cid: "200",
                pid: "0",
                name: "待分类",
                children: [],
            },
            "300": {
                cid: "300",
                pid: "0",
                name: "分页目录",
                children: pagedChildren,
            },
        },
    };
}

function buildSeededPins(count) {
    return {
        version: 1,
        accounts: {
            [ACCOUNT_ID]: Array.from({ length: count }, (_, index) => {
                const cid = String(7000 + index);
                const name = `常用_${index + 1}`;
                return { cid, name, path: `/${name}`, trail: [{ cid, name }] };
            }),
        },
    };
}

async function bootPickerPage(page, context, { theme = "light", initialPins = null, tree = buildDefaultTree() } = {}) {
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

    await injectUserscriptRuntime(page, {
        beforeUserscriptInjection: async (targetPage) => {
            if (initialPins) {
                await targetPage.evaluate(async ({ key, value }) => {
                    const forage = window.localforage.createInstance({ driver: window.localforage.INDEXEDDB, name: "JAV-JHS", version: 1, storeName: "appData" });
                    await forage.setItem(key, value);
                }, { key: PINS_STORAGE_KEY, value: initialPins });
            }
            await injectRealLayer(targetPage);
            await targetPage.evaluate((mockTree) => {
                const state = structuredClone(mockTree);
                const logs = [];
                window.__jhs115Mock = { state, logs };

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
                        logs.push({ method, url: rawUrl, kind: "space" });
                        return respond(options, { state: true, uid: state.accountId, sign: "mock-sign", time: 1700000000 });
                    }

                    if (parsedUrl.hostname === "webapi.115.com" && parsedUrl.pathname === "/files/getid") {
                        const targetPath = parsedUrl.searchParams.get("path") || "";
                        const foundCid = resolvePath(targetPath);
                        logs.push({ method, url: rawUrl, kind: "getid", path: targetPath, foundCid });
                        return respond(options, foundCid ? { state: true, id: foundCid } : { state: false, error: "not found" });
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
                        logs.push({ method, url: rawUrl, kind: "list", cid, offset, limit, returned: slice.length, total: (node.children || []).length });
                        return respond(options, {
                            state: true,
                            count: (node.children || []).length,
                            path: ensurePathTrail(cid),
                            data: slice,
                        });
                    }

                    if (parsedUrl.hostname === "webapi.115.com" && parsedUrl.pathname === "/files/add" && method === "POST") {
                        const cname = String(params.cname || "").trim();
                        const pid = String(params.pid || "0").trim() || "0";
                        const newCid = String(state.nextCid++);
                        state.folders[newCid] = { cid: newCid, pid, name: cname, children: [] };
                        if (!state.folders[pid]) state.folders[pid] = { cid: pid, pid: "0", name: "", children: [] };
                        state.folders[pid].children.unshift({ cid: newCid, name: cname });
                        logs.push({ method, url: rawUrl, kind: "create", cname, pid, cid: newCid });
                        return respond(options, { state: true, cid: newCid, cname });
                    }

                    if (parsedUrl.hostname === "webapi.115.com" && parsedUrl.pathname === "/files/edit" && method === "POST") {
                        const fid = String(params.fid || "").trim();
                        const fileName = String(params.file_name || "").trim();
                        const target = state.folders[fid];
                        if (target) {
                            target.name = fileName;
                            const parent = state.folders[target.pid];
                            const child = parent?.children?.find((entry) => entry.cid === fid);
                            if (child) child.name = fileName;
                        }
                        logs.push({ method, url: rawUrl, kind: "rename", fid, file_name: fileName });
                        return respond(options, { state: true });
                    }

                    return previousGm?.(options);
                };
            }, tree);
        },
        settingOverrides: {
            themeMode: theme,
            autoPage: "no",
            enable115Offline: true,
            enable115OfflineOrganize: false,
            enable115OfflineAutoOrganize: false,
            enableLoadReview: "no",
            enableLoadRelated: "no",
            enableLoadPreviewVideo: "no",
        },
    });

    await page.waitForFunction(() => Boolean(window.__jhsBrowserDiagnostics?.bootstrapPhases?.["first-ready"]));
    await page.waitForFunction(() => Boolean(window.unsafeWindow?.pluginManager?.getBean("SettingPlugin")));

    return {
        assertZeroErrors: () => {
            expect(pageErrors).toEqual([]);
            expect(consoleErrors).toEqual([]);
        },
    };
}

async function openActorSubdialog(page) {
    await page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").openSettingDialog());
    const settingsDialog = page.locator(".layui-layer").filter({ has: page.locator("#saveBtn") });
    await expect(settingsDialog.locator("#saveBtn")).toHaveAttribute("data-jhs-settings-ready", "true");
    await clickSettingsCategory(settingsDialog.locator('.side-menu-item[data-panel="cloud-panel"]'));
    await expect(settingsDialog.locator("#cloud-settings-catalog")).toBeVisible();
    await settingsDialog.locator('[data-jhs-115-subdialog="actor"]').click();
    const actorSubdialog = page.locator("[data-jhs-115-subdialog-shell]");
    await expect(actorSubdialog).toBeVisible();
    return actorSubdialog;
}

async function openFolderPickerFromActorSubdialog(page, actorSubdialog, field = "oneOneFiveActorFolderRoot") {
    await actorSubdialog.locator(`[data-jhs-actor-pick="${field}"]`).click();
    const pickerDialog = page.locator(".jhs-115-folder-picker-dialog");
    await expect(pickerDialog).toBeVisible();
    await expect(pickerDialog.locator(".jhs-115-folder-picker")).toBeVisible();
    return pickerDialog;
}

async function assertNoHorizontalOverflow(locator, label) {
    const overflow = await locator.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
    }));
    expect(overflow.scrollWidth, `${label} horizontal overflow`).toBeLessThanOrEqual(overflow.clientWidth + 1);
}

// Note: disallowIds is currently unused by production callers in src/ (covered in tests/one-one-five-folder-picker.test.js).
test("desktop folder picker: styles, dual theme, navigation, search, load more, pin limit, create/rename, Esc priority, and path writeback", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers full picker workflow");
    const { assertZeroErrors } = await bootPickerPage(page, context, {
        theme: "light",
        initialPins: buildSeededPins(9),
    });

    const actorSubdialog = await openActorSubdialog(page);
    const picker = await openFolderPickerFromActorSubdialog(page, actorSubdialog);

    // Style injected and styled (not bare DOM)
    await expect(page.locator("#jhs-115-folder-picker-style")).toHaveCount(1);
    const lightBg = await picker.locator(".jhs-115-folder-picker").evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(lightBg).not.toBe("rgba(0, 0, 0, 0)");
    await assertNoHorizontalOverflow(picker.locator(".jhs-115-folder-picker"), "desktop picker");

    // Root folder cannot be selected
    await expect(picker.locator(".jhs-115-fp__confirm")).toBeDisabled();
    await expect(picker.locator(".jhs-115-fp__disabled-reason")).toContainText("不能选择根目录");

    // Switch light -> dark and verify reactive theme change
    await page.evaluate(async () => {
        await window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").set("themeMode", "dark");
    });
    await expect(page.locator("html")).toHaveAttribute("data-jhs-theme", "dark");
    const darkBg = await picker.locator(".jhs-115-folder-picker").evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(darkBg).not.toBe(lightBg);

    // Navigate into paged folder, filter locally, then load more on demand
    await picker.locator(".jhs-115-fp__row-enter", { hasText: "分页目录" }).click();
    await expect(picker.locator(".jhs-115-fp__crumb").last()).toHaveText("分页目录");
    const loadMoreBtn = picker.locator(".jhs-115-fp__load-more");
    await expect(loadMoreBtn).toBeVisible();
    await expect(picker.locator(".jhs-115-fp__row")).toHaveCount(100);

    const searchInput = picker.locator(".jhs-115-fp__search");
    await searchInput.fill("分页演员_102");
    await expect(picker.locator(".jhs-115-fp__empty")).toContainText("无匹配结果");
    await loadMoreBtn.click();
    await expect(picker.locator(".jhs-115-fp__row")).toHaveCount(1);
    await expect(picker.locator(".jhs-115-fp__row-enter")).toHaveText("分页演员_102");
    await searchInput.fill("");
    await expect(picker.locator(".jhs-115-fp__row")).toHaveCount(102);

    // Verify load more sent offset=100 request
    const pagedRequests = await page.evaluate(() => window.__jhs115Mock.logs.filter((entry) => entry.kind === "list" && entry.cid === "300"));
    expect(pagedRequests.map((entry) => entry.offset)).toEqual([0, 100]);

    // Pin 10th item succeeds, attempting 11th shows max-10 feedback, unpin updates persisted GM store
    await expect(picker.locator(".jhs-115-fp__pin-chip")).toHaveCount(9);
    await picker.locator(".jhs-115-fp__pin-toggle").click();
    await expect(picker.locator(".jhs-115-fp__status")).toContainText("已钉选当前目录");
    await expect(picker.locator(".jhs-115-fp__pin-chip")).toHaveCount(10);

    // Breadcrumb jump back to root and enter 待分类 to hit pin cap
    await picker.locator(".jhs-115-fp__crumb").first().click();
    await expect(picker.locator(".jhs-115-fp__row-enter", { hasText: "待分类" })).toBeVisible();
    await picker.locator(".jhs-115-fp__row-enter", { hasText: "待分类" }).click();
    await expect(picker.locator(".jhs-115-fp__crumb").last()).toHaveText("待分类");
    await picker.locator(".jhs-115-fp__pin-toggle").click();
    await expect(picker.locator(".jhs-115-fp__status")).toContainText("10");
    await expect(picker.locator(".jhs-115-fp__pin-chip")).toHaveCount(10);

    // Unpin one chip and verify persistence
    await picker.locator('.jhs-115-fp__pin-remove[aria-label="移除钉选 常用_1"]').click();
    await expect(picker.locator(".jhs-115-fp__pin-chip")).toHaveCount(9);
    const storedPinCount = await page.evaluate(async (key) => {
        const forage = window.localforage.createInstance({ driver: window.localforage.INDEXEDDB, name: "JAV-JHS", version: 1, storeName: "appData" });
        const parsed = await forage.getItem(key);
        return parsed?.accounts?.["10086"]?.length ?? 0;
    }, PINS_STORAGE_KEY);
    expect(storedPinCount).toBe(9);

    // Return to root -> enter 演员库
    await picker.locator(".jhs-115-fp__crumb").first().click();
    await picker.locator(".jhs-115-fp__row-enter", { hasText: "演员库" }).click();
    await expect(picker.locator(".jhs-115-fp__row-enter", { hasText: "三上悠亚" })).toBeVisible();

    // Esc exits inline create form first without closing picker
    await picker.locator(".jhs-115-fp__new-folder").click();
    const createInput = picker.locator(".jhs-115-fp__create-input");
    await expect(createInput).toBeVisible();
    await createInput.fill("临时目录");
    await createInput.press("Escape");
    await expect(picker.locator(".jhs-115-fp__create-form")).toBeHidden();
    await expect(picker).toBeVisible();

    // In-place create sends POST /files/add with cname & pid and inserts folder immediately
    await picker.locator(".jhs-115-fp__new-folder").click();
    await createInput.fill("新演员夹");
    await picker.locator(".jhs-115-fp__create-confirm").click();
    await expect(picker.locator(".jhs-115-fp__status")).toContainText("已创建文件夹「新演员夹」");
    await expect(picker.locator(".jhs-115-fp__row-enter", { hasText: "新演员夹" })).toBeVisible();
    const createCalls = await page.evaluate(() => window.__jhs115Mock.logs.filter((entry) => entry.kind === "create"));
    expect(createCalls).toEqual([
        expect.objectContaining({ method: "POST", cname: "新演员夹", pid: "100" }),
    ]);

    // Esc exits inline rename form first without closing picker
    await picker.locator('.jhs-115-fp__row-rename[aria-label="重命名 新演员夹"]').click();
    const renameInput = picker.locator(".jhs-115-fp__inline-input");
    await expect(renameInput).toBeVisible();
    await renameInput.press("Escape");
    await expect(renameInput).toHaveCount(0);
    await expect(picker).toBeVisible();

    // In-place rename sends POST /files/edit and updates list row
    await picker.locator('.jhs-115-fp__row-rename[aria-label="重命名 新演员夹"]').click();
    await picker.locator(".jhs-115-fp__inline-input").fill("已改名演员");
    await picker.locator(".jhs-115-fp__inline-confirm").click();
    await expect(picker.locator(".jhs-115-fp__status")).toContainText("已重命名为「已改名演员」");
    await expect(picker.locator(".jhs-115-fp__row-enter", { hasText: "已改名演员" })).toBeVisible();
    const renameCalls = await page.evaluate(() => window.__jhs115Mock.logs.filter((entry) => entry.kind === "rename"));
    expect(renameCalls).toEqual([
        expect.objectContaining({ method: "POST", file_name: "已改名演员" }),
    ]);

    // Next Escape closes the picker dialog itself without closing actor subdialog
    await picker.locator(".jhs-115-fp__search").press("Escape");
    await expect(picker).toHaveCount(0);
    await expect(actorSubdialog).toBeVisible();

    // Reopen picker, enter /演员库/三上悠亚, confirm, and verify writeback
    const reopened = await openFolderPickerFromActorSubdialog(page, actorSubdialog);
    await reopened.locator(".jhs-115-fp__row-enter", { hasText: "演员库" }).click();
    await reopened.locator(".jhs-115-fp__row-enter", { hasText: "三上悠亚" }).click();
    await expect(reopened.locator(".jhs-115-fp__confirm")).toBeEnabled();
    await reopened.locator(".jhs-115-fp__confirm").click();
    await expect(reopened).toHaveCount(0);
    await expect(actorSubdialog.locator('[data-jhs-actor-field="oneOneFiveActorFolderRoot"]')).toHaveValue("/演员库/三上悠亚");

    assertZeroErrors();
});

test("mobile folder picker: zero horizontal overflow, 44px touch targets, theme support, and path writeback", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "mobile project covers touch target and layout assertions");
    const { assertZeroErrors } = await bootPickerPage(page, context, { theme: "light" });

    const actorSubdialog = await openActorSubdialog(page);
    const picker = await openFolderPickerFromActorSubdialog(page, actorSubdialog);
    await expect(page.locator("#jhs-115-folder-picker-style")).toHaveCount(1);
    await expect.poll(() => picker.evaluate((el) => getComputedStyle(el.closest(".layui-layer") || el).transform)).toMatch(/^(?:none|matrix\(1, 0, 0, 1, 0, 0\))$/);
    const lightBg = await picker.locator(".jhs-115-folder-picker").evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(lightBg).not.toBe("rgba(0, 0, 0, 0)");

    await picker.locator(".jhs-115-fp__row-enter", { hasText: "演员库" }).click();
    await expect(picker.locator(".jhs-115-fp__row-enter", { hasText: "三上悠亚" })).toBeVisible();
    await assertNoHorizontalOverflow(picker.locator(".jhs-115-folder-picker"), "mobile picker");

    const touchControls = picker.locator(".jhs-115-fp__row-enter, .jhs-115-fp__row-rename, .jhs-115-fp__new-folder, .jhs-115-fp__cancel, .jhs-115-fp__confirm, .jhs-115-fp__pin-toggle");
    const controlCount = await touchControls.count();
    expect(controlCount).toBeGreaterThan(0);
    for (let index = 0; index < controlCount; index += 1) {
        const control = touchControls.nth(index);
        if (await control.isVisible()) {
            const box = await control.boundingBox();
            expect(box?.height ?? 0, `mobile picker control #${index} height >= 44px`).toBeGreaterThanOrEqual(44);
        }
    }

    await page.evaluate(async () => {
        await window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").set("themeMode", "dark");
    });
    await expect(page.locator("html")).toHaveAttribute("data-jhs-theme", "dark");
    const darkBg = await picker.locator(".jhs-115-folder-picker").evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(darkBg).not.toBe("rgba(0, 0, 0, 0)");
    expect(darkBg).not.toBe(lightBg);
    await assertNoHorizontalOverflow(picker.locator(".jhs-115-folder-picker"), "mobile picker dark");

    await picker.locator(".jhs-115-fp__confirm").click();
    await expect(picker).toHaveCount(0);
    await expect(actorSubdialog.locator('[data-jhs-actor-field="oneOneFiveActorFolderRoot"]')).toHaveValue("/演员库");

    assertZeroErrors();
});
