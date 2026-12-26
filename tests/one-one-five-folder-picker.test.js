// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JhsError } from "../src/core/jhs-error.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { buildThemeCss } from "../src/core/theme.js";
import {
    ONE115_FOLDER_PINS_STORAGE_KEY,
    OneOneFiveFolderPinsService,
} from "../src/services/one-one-five-folder-pins-service.js";
import {
    ONE115_FOLDER_PICKER_STYLE_ID,
    ONE115_FOLDER_PICKER_STYLES,
    open115FolderPicker,
} from "../src/ui/detail/one115-folder-picker.js";

function createMemoryStorage(initial = {}) {
    const store = new Map(Object.entries(initial));
    return {
        get: vi.fn((key, fallback) => (store.has(key) ? store.get(key) : fallback)),
        set: vi.fn((key, value) => {
            store.set(key, value);
        }),
        raw: store,
    };
}

function createDialogHarness(doc) {
    let seq = 0;
    /** @type {Map<number, { layer: HTMLElement, options: Record<string, any> }>} */
    const layers = new Map();
    /** @type {Map<number, { requestClose?: (() => unknown) | null }>} */
    const escHandlers = new Map();

    const dialog = {
        open: vi.fn((options) => {
            const id = ++seq;
            const layer = doc.createElement("div");
            layer.id = `layui-layer${id}`;
            layer.className = "layui-layer";
            const content = options.content?.jquery ? options.content[0] : options.content;
            if (content) layer.append(content);
            doc.body.append(layer);
            layers.set(id, { layer, options });
            options.success?.(layer, id);
            return id;
        }),
        close: vi.fn((id) => {
            const entry = layers.get(id);
            if (!entry) return;
            layers.delete(id);
            entry.layer.remove();
            entry.options.end?.();
        }),
    };

    const ui = {
        getDialogArea: vi.fn(() => ["640px", "600px"]),
        setupEscClose: vi.fn((id, opts) => {
            escHandlers.set(id, opts || {});
        }),
        releaseEscClose: vi.fn((id) => {
            escHandlers.delete(id);
        }),
        triggerEsc(id = seq) {
            const handler = escHandlers.get(id);
            return handler?.requestClose?.();
        },
        hasEsc(id = seq) {
            return escHandlers.has(id);
        },
    };

    return { dialog, ui, layers };
}

function createDeferred() {
    /** @type {(value: any) => void} */
    let resolveDeferred;
    /** @type {(reason?: any) => void} */
    let rejectDeferred;
    const promise = new Promise((resolveFn, rejectFn) => {
        resolveDeferred = resolveFn;
        rejectDeferred = rejectFn;
    });
    return { promise, resolve: resolveDeferred, reject: rejectDeferred };
}

async function flushUi() {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolveFn) => setTimeout(resolveFn, 0));
}

function createOfflineMock(overrides = {}) {
    return {
        listDirectory: vi.fn(async () => ({
            items: [],
            nextOffset: 0,
            hasMore: false,
            total: 0,
            path: "/",
            breadcrumbs: [],
        })),
        createFolder: vi.fn(async (_provider, name, parentFolderId) => ({
            success: true,
            folderId: "9001",
            name,
            parentFolderId,
        })),
        renameFile: vi.fn(async () => ({ success: true })),
        ...overrides,
    };
}

function queryRoot() {
    const root = document.querySelector(".jhs-115-folder-picker");
    if (!root) throw new Error("folder picker root not mounted");
    return root;
}

describe("one115-folder-picker", () => {
    afterEach(() => {
        document.body.replaceChildren();
        document.getElementById(ONE115_FOLDER_PICKER_STYLE_ID)?.remove();
        vi.restoreAllMocks();
    });

    it("exports pure CSS styles using declared --jhs-* tokens, no bare z-index, and mobile touch targets", () => {
        expect(typeof ONE115_FOLDER_PICKER_STYLES).toBe("string");
        expect(ONE115_FOLDER_PICKER_STYLES.length).toBeGreaterThan(100);
        expect(ONE115_FOLDER_PICKER_STYLES).not.toMatch(/<\/?style\b/i);
        expect(ONE115_FOLDER_PICKER_STYLES).not.toMatch(/z-index\s*:\s*-?\d+/i);
        expect(ONE115_FOLDER_PICKER_STYLES).not.toMatch(/#[0-9a-f]{3,8}\b/i);
        expect(ONE115_FOLDER_PICKER_STYLES).not.toMatch(/\brgba?\s*\(/i);
        expect(ONE115_FOLDER_PICKER_STYLES).toMatch(/var\(--jhs-touch-target\)/);
        expect(ONE115_FOLDER_PICKER_STYLES).toMatch(/@media\s*\(max-width:\s*767px\)/);

        const themeCss = buildThemeCss();
        const declaredTokens = new Set([...themeCss.matchAll(/(--jhs-[a-z0-9-]+)\s*:/gi)].map((m) => m[1]));
        const usedTokens = [...ONE115_FOLDER_PICKER_STYLES.matchAll(/var\((--jhs-[a-z0-9-]+)/gi)].map((m) => m[1]);
        expect(usedTokens.length).toBeGreaterThan(0);
        for (const token of usedTokens) {
            expect(declaredTokens.has(token), `undeclared CSS token: ${token}`).toBe(true);
        }

        const source = readFileSync(resolve(process.cwd(), "src/ui/detail/one115-folder-picker.js"), "utf8");
        expect(source).not.toMatch(/\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b|\.html\s*\(/);
        expect(source).not.toMatch(/\.style\.[a-zA-Z]+\s*=/);
    });

    it("browses folders only, navigates breadcrumbs, and resolves selected folder while restoring focus", async () => {
        const trigger = document.createElement("button");
        trigger.textContent = "打开选择器";
        document.body.append(trigger);
        trigger.focus();

        const { dialog, ui } = createDialogHarness(document);
        const offline = createOfflineMock({
            listDirectory: vi.fn(async (_provider, cid) => {
                if (cid === "0") {
                    return {
                        items: [
                            { folderId: "10", name: "电影", isFolder: true, fileId: "" },
                            { folderId: "0", name: "notes.txt", isFolder: false, fileId: "99" },
                        ],
                        nextOffset: 2,
                        hasMore: false,
                        total: 2,
                        path: "/",
                        breadcrumbs: [],
                    };
                }
                if (cid === "10") {
                    return {
                        items: [{ folderId: "20", name: "动作片", isFolder: true, fileId: "" }],
                        nextOffset: 1,
                        hasMore: false,
                        total: 1,
                        path: "/电影",
                        breadcrumbs: [{ folderId: "10", name: "电影" }],
                    };
                }
                return {
                    items: [],
                    nextOffset: 0,
                    hasMore: false,
                    total: 0,
                    path: "/电影/动作片",
                    breadcrumbs: [
                        { folderId: "10", name: "电影" },
                        { folderId: "20", name: "动作片" },
                    ],
                };
            }),
        });

        const pickerPromise = open115FolderPicker({
            document,
            dialog,
            ui,
            offline,
            trigger,
            title: "选择归档目录",
        });
        await flushUi();

        const root = queryRoot();
        expect(root.querySelectorAll(".jhs-115-fp__row").length).toBe(1);
        expect(root.textContent).not.toContain("notes.txt");
        expect(root.textContent).toContain("115 根目录");

        const selectBtn = /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__confirm"));
        expect(selectBtn.disabled).toBe(true);
        expect(root.querySelector(".jhs-115-fp__disabled-reason")?.textContent).toMatch(/根目录/);

        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__row-enter")).click();
        await flushUi();
        expect(selectBtn.disabled).toBe(false);
        expect(root.querySelectorAll(".jhs-115-fp__crumb").length).toBe(2);

        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__row-enter")).click();
        await flushUi();
        expect(root.querySelectorAll(".jhs-115-fp__crumb").length).toBe(3);

        // 回跳到「电影」
        const crumbs = root.querySelectorAll(".jhs-115-fp__crumb");
        /** @type {HTMLButtonElement} */ (crumbs[1]).click();
        await flushUi();
        expect(root.querySelectorAll(".jhs-115-fp__crumb").length).toBe(2);

        selectBtn.click();
        const result = await pickerPromise;
        expect(result).toEqual({
            folderId: "10",
            name: "电影",
            path: "/电影",
            trail: [{ cid: "10", name: "电影" }],
        });
        expect(document.activeElement).toBe(trigger);
        expect(ui.hasEsc()).toBe(false);
    });

    it("disables selection for root and disallowIds (Set and numeric array, direct and descendant)", async () => {
        const { dialog, ui } = createDialogHarness(document);
        const offline = createOfflineMock({
            listDirectory: vi.fn(async (_provider, cid) => {
                if (cid === "0") {
                    return {
                        items: [
                            { folderId: "100", name: "禁止目录", isFolder: true, fileId: "" },
                            { folderId: "200", name: "正常目录", isFolder: true, fileId: "" },
                        ],
                        nextOffset: 2,
                        hasMore: false,
                        total: 2,
                        path: "/",
                        breadcrumbs: [],
                    };
                }
                if (cid === "100") {
                    return {
                        items: [{ folderId: "101", name: "子目录", isFolder: true, fileId: "" }],
                        nextOffset: 1,
                        hasMore: false,
                        total: 1,
                        path: "/禁止目录",
                        breadcrumbs: [{ folderId: "100", name: "禁止目录" }],
                    };
                }
                if (cid === "200") {
                    return {
                        items: [],
                        nextOffset: 0,
                        hasMore: false,
                        total: 0,
                        path: "/正常目录",
                        breadcrumbs: [{ folderId: "200", name: "正常目录" }],
                    };
                }
                return {
                    items: [],
                    nextOffset: 0,
                    hasMore: false,
                    total: 0,
                    path: "/禁止目录/子目录",
                    breadcrumbs: [
                        { folderId: "100", name: "禁止目录" },
                        { folderId: "101", name: "子目录" },
                    ],
                };
            }),
        });

        const pickerPromise = open115FolderPicker({
            document,
            dialog,
            ui,
            offline,
            disallowIds: new Set(["100"]),
        });
        await flushUi();

        const root = queryRoot();
        const selectBtn = /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__confirm"));
        const reason = () => root.querySelector(".jhs-115-fp__disabled-reason");

        expect(selectBtn.disabled).toBe(true);

        // 进入禁选目录自身
        const enters = root.querySelectorAll(".jhs-115-fp__row-enter");
        /** @type {HTMLButtonElement} */ (enters[0]).click();
        await flushUi();
        expect(selectBtn.disabled).toBe(true);
        expect(reason()?.textContent).toMatch(/禁|自身|子目录/);

        // 进入禁选目录的子目录
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__row-enter")).click();
        await flushUi();
        expect(selectBtn.disabled).toBe(true);
        expect(reason()?.textContent).toMatch(/禁|子目录/);

        // 回到根目录进入正常目录
        /** @type {HTMLButtonElement} */ (root.querySelectorAll(".jhs-115-fp__crumb")[0]).click();
        await flushUi();
        /** @type {HTMLButtonElement} */ (root.querySelectorAll(".jhs-115-fp__row-enter")[1]).click();
        await flushUi();
        expect(selectBtn.disabled).toBe(false);
        expect(reason()?.hasAttribute("hidden")).toBe(true);

        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__cancel")).click();
        expect(await pickerPromise).toBeNull();

        // 数字数组形式 disallowIds: [100]
        const numericPickerPromise = open115FolderPicker({
            document,
            dialog,
            ui,
            offline,
            disallowIds: [100],
            initialCid: "100",
            initialTrail: [{ cid: "100", name: "禁止目录" }],
        });
        await flushUi();
        const numericRoot = queryRoot();
        expect(/** @type {HTMLButtonElement} */ (numericRoot.querySelector(".jhs-115-fp__confirm")).disabled).toBe(true);
        expect(numericRoot.querySelector(".jhs-115-fp__disabled-reason")?.textContent).toMatch(/禁|禁止/);
        /** @type {HTMLButtonElement} */ (numericRoot.querySelector(".jhs-115-fp__cancel")).click();
        expect(await numericPickerPromise).toBeNull();
    });

    it("supports pins bar (jump, unpin without bubbling, limit-reached and unsupported-version messages)", async () => {
        const storage = createMemoryStorage();
        const folderPins = new OneOneFiveFolderPinsService({ storage });
        await folderPins.pin("acc-1", {
            cid: "300",
            name: "常用目录",
            path: "/归档/常用目录",
            trail: [
                { cid: "299", name: "归档" },
                { cid: "300", name: "常用目录" },
            ],
        });

        const { dialog, ui } = createDialogHarness(document);
        const offline = createOfflineMock({
            listDirectory: vi.fn(async (_provider, cid) => ({
                items: cid === "0" ? [{ folderId: "400", name: "新夹", isFolder: true, fileId: "" }] : [],
                nextOffset: cid === "0" ? 1 : 0,
                hasMore: false,
                total: cid === "0" ? 1 : 0,
                path: cid === "300" ? "/归档/常用目录" : cid === "400" ? "/新夹" : "/",
                breadcrumbs:
                    cid === "300"
                        ? [
                              { folderId: "299", name: "归档" },
                              { folderId: "300", name: "常用目录" },
                          ]
                        : cid === "400"
                          ? [{ folderId: "400", name: "新夹" }]
                          : [],
            })),
        });

        const pickerPromise = open115FolderPicker({
            document,
            dialog,
            ui,
            offline,
            folderPins,
            accountId: "acc-1",
            allowPin: true,
        });
        await flushUi();

        const root = queryRoot();
        const pinBtn = /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__pin-toggle"));
        expect(pinBtn.disabled).toBe(true); // 根目录禁用

        // 点击胶囊直达常用目录并恢复 trail
        const jumpBtn = /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__pin-jump"));
        jumpBtn.click();
        await flushUi();
        expect(offline.listDirectory).toHaveBeenLastCalledWith("one115", "300", expect.objectContaining({ offset: 0, limit: 100 }));
        expect(root.querySelectorAll(".jhs-115-fp__crumb").length).toBe(3);
        expect(pinBtn.disabled).toBe(false);
        expect(pinBtn.textContent).toContain("已钉选");

        // 点击 × 移除不冒泡触发跳转，并在挂起期间禁用操作按钮
        const callsBeforeUnpin = offline.listDirectory.mock.calls.length;
        const unpinDeferred = createDeferred();
        const origUnpin = folderPins.unpin.bind(folderPins);
        vi.spyOn(folderPins, "unpin").mockImplementationOnce(async (acc, cid) => {
            await unpinDeferred.promise;
            return origUnpin(acc, cid);
        });
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__pin-remove")).click();
        expect(pinBtn.disabled).toBe(true);
        expect(/** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__confirm")).disabled).toBe(true);
        unpinDeferred.resolve(undefined);
        await flushUi();
        expect(offline.listDirectory.mock.calls.length).toBe(callsBeforeUnpin);
        expect(root.querySelectorAll(".jhs-115-fp__pin-chip").length).toBe(0);
        expect(pinBtn.textContent).toContain("钉选当前");
        expect(pinBtn.disabled).toBe(false);
        expect(/** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__confirm")).disabled).toBe(false);

        // 塞满 10 条后点击钉选当前，提示 limit-reached
        for (let i = 1; i <= 10; i += 1) {
            await folderPins.pin("acc-1", {
                cid: String(500 + i),
                name: `夹${i}`,
                path: `/夹${i}`,
                trail: [{ cid: String(500 + i), name: `夹${i}` }],
            });
        }
        pinBtn.click();
        await flushUi();
        expect(root.querySelector(".jhs-115-fp__status")?.textContent).toMatch(/上限|10/);

        // 高版本数据 fail-closed 提示 unsupported-version
        const unsupportedStorage = createMemoryStorage({
            [ONE115_FOLDER_PINS_STORAGE_KEY]: { version: 2, accounts: {} },
        });
        const v2Pins = new OneOneFiveFolderPinsService({ storage: unsupportedStorage });
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__cancel")).click();
        await pickerPromise;

        const picker2 = open115FolderPicker({
            document,
            dialog,
            ui,
            offline,
            folderPins: v2Pins,
            accountId: "acc-1",
            initialCid: "400",
            initialTrail: [{ cid: "400", name: "新夹" }],
        });
        await flushUi();
        const root2 = queryRoot();
        /** @type {HTMLButtonElement} */ (root2.querySelector(".jhs-115-fp__pin-toggle")).click();
        await flushUi();
        expect(root2.querySelector(".jhs-115-fp__status")?.textContent).toMatch(/版本|不支持/);
        expect(unsupportedStorage.set).not.toHaveBeenCalled();

        /** @type {HTMLButtonElement} */ (root2.querySelector(".jhs-115-fp__cancel")).click();
        await picker2;
    });

    it("hides pins section when allowPin is false", async () => {
        const folderPins = new OneOneFiveFolderPinsService({ storage: createMemoryStorage() });
        const { dialog, ui } = createDialogHarness(document);
        const offline = createOfflineMock();

        const pickerPromise = open115FolderPicker({
            document,
            dialog,
            ui,
            offline,
            folderPins,
            accountId: "acc-1",
            allowPin: false,
        });
        await flushUi();
        const root = queryRoot();
        expect(root.querySelector(".jhs-115-fp__pins")).toBeNull();
        expect(root.querySelector(".jhs-115-fp__pin-toggle")).toBeNull();
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__cancel")).click();
        await pickerPromise;
    });

    it("filters current level locally without extra requests and paginates with raw offset", async () => {
        const page2Deferred = createDeferred();
        const { dialog, ui } = createDialogHarness(document);
        const offline = createOfflineMock({
            listDirectory: vi.fn((_provider, _cid, opts) => {
                if (opts.offset === 0) {
                    return Promise.resolve({
                        items: [
                            { folderId: "1", name: "Alpha", isFolder: true, fileId: "" },
                            { folderId: "0", name: "video.mp4", isFolder: false, fileId: "99" },
                        ],
                        nextOffset: 2,
                        hasMore: true,
                        total: 3,
                        path: "/",
                        breadcrumbs: [],
                    });
                }
                return page2Deferred.promise;
            }),
        });

        const pickerPromise = open115FolderPicker({ document, dialog, ui, offline });
        await flushUi();

        const root = queryRoot();
        expect(root.querySelectorAll(".jhs-115-fp__row").length).toBe(1);
        const loadMoreBtn = /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__load-more"));
        expect(loadMoreBtn.hidden).toBe(false);

        // 纯本地即时搜索
        const searchInput = /** @type {HTMLInputElement} */ (root.querySelector(".jhs-115-fp__search"));
        searchInput.value = "alp";
        searchInput.dispatchEvent(new Event("input", { bubbles: true }));
        expect(root.querySelectorAll(".jhs-115-fp__row").length).toBe(1);
        searchInput.value = "zzz";
        searchInput.dispatchEvent(new Event("input", { bubbles: true }));
        expect(root.querySelectorAll(".jhs-115-fp__row").length).toBe(0);
        expect(offline.listDirectory).toHaveBeenCalledTimes(1);

        // 清空搜索后点加载更多，验证防重提与原始 offset
        searchInput.value = "";
        searchInput.dispatchEvent(new Event("input", { bubbles: true }));
        loadMoreBtn.click();
        loadMoreBtn.click();
        expect(loadMoreBtn.disabled).toBe(true);
        expect(offline.listDirectory).toHaveBeenCalledTimes(2);
        expect(offline.listDirectory).toHaveBeenLastCalledWith("one115", "0", expect.objectContaining({ offset: 2, limit: 100 }));

        page2Deferred.resolve({
            items: [{ folderId: "2", name: "Beta", isFolder: true, fileId: "" }],
            nextOffset: 3,
            hasMore: false,
            total: 3,
            path: "/",
            breadcrumbs: [],
        });
        await flushUi();
        expect(root.querySelectorAll(".jhs-115-fp__row").length).toBe(2);
        expect(loadMoreBtn.hidden).toBe(true);

        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__cancel")).click();
        await pickerPromise;
    });

    it("supports inline rename with validation, early-exit unchanged, non-throwing failure, pin label sync, and sanitized errors", async () => {
        const callerScope = new LifecycleScope("fp-test-rename");
        const storage = createMemoryStorage();
        const folderPins = new OneOneFiveFolderPinsService({ storage });
        await folderPins.pin("acc-9", { cid: "60", name: "其它夹", path: "/其它夹", trail: [{ cid: "60", name: "其它夹" }] });
        await folderPins.pin("acc-9", { cid: "50", name: "旧名", path: "/旧名", trail: [{ cid: "50", name: "旧名" }] });

        const { dialog, ui } = createDialogHarness(document);
        let renameMode = "throw";
        /** @type {LifecycleScope | undefined} */
        let receivedRenameScope;
        const offline = createOfflineMock({
            listDirectory: vi.fn(async () => ({
                items: [{ folderId: "50", name: "旧名", isFolder: true, fileId: "" }],
                nextOffset: 1,
                hasMore: false,
                total: 1,
                path: "/",
                breadcrumbs: [],
            })),
            renameFile: vi.fn(async (_provider, _id, _next, opts) => {
                receivedRenameScope = opts?.scope;
                if (renameMode === "throw") {
                    throw new JhsError("RATE_LIMITED", "请求过快 https://webapi.115.com/secret?token=abc");
                }
                if (renameMode === "false") {
                    return { success: false };
                }
                return { success: true };
            }),
        });

        const pickerPromise = open115FolderPicker({
            document,
            dialog,
            ui,
            offline,
            folderPins,
            accountId: "acc-9",
            scope: callerScope,
        });
        await flushUi();

        const root = queryRoot();
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__row-rename")).click();
        const input = /** @type {HTMLInputElement} */ (root.querySelector(".jhs-115-fp__inline-input"));
        const confirmBtn = /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__inline-confirm"));

        // 非法名称全量拦截（空、.、..、\、/、:）
        for (const badName of ["   ", ".", "..", "a\\b", "a/b", "a:b"]) {
            input.value = badName;
            confirmBtn.click();
            await flushUi();
            expect(offline.renameFile, `should reject ${JSON.stringify(badName)}`).not.toHaveBeenCalled();
            expect(root.querySelector(".jhs-115-fp__status")?.classList.contains("is-error")).toBe(true);
        }

        // 未改名（含仅首尾空格）早退 0 次请求
        input.value = "  旧名  ";
        confirmBtn.click();
        await flushUi();
        expect(offline.renameFile).not.toHaveBeenCalled();
        expect(root.querySelector(".jhs-115-fp__inline-form")).toBeNull();

        // 重新打开内联改名测试抛错与非抛出失败
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__row-rename")).click();
        const input2 = /** @type {HTMLInputElement} */ (root.querySelector(".jhs-115-fp__inline-input"));
        const confirmBtn2 = /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__inline-confirm"));

        input2.value = "新名";
        confirmBtn2.click();
        await flushUi();
        expect(offline.renameFile).toHaveBeenCalledWith("one115", "50", "新名", {
            scope: expect.any(LifecycleScope),
            expectedAccountId: "acc-9",
        });
        expect(receivedRenameScope).not.toBe(callerScope);
        const statusText = root.querySelector(".jhs-115-fp__status")?.textContent || "";
        expect(statusText).not.toContain("https://");
        expect(statusText).not.toContain("token=");
        expect(statusText).toMatch(/频繁|失败/);
        expect(input2.value).toBe("新名");
        expect(root.querySelector(".jhs-115-fp__inline-form")).not.toBeNull();

        // 非抛出 { success: false } 也必须视为失败并保留输入与表单
        renameMode = "false";
        confirmBtn2.click();
        await flushUi();
        expect(root.querySelector(".jhs-115-fp__status")?.classList.contains("is-error")).toBe(true);
        expect(root.querySelector(".jhs-115-fp__status")?.textContent).toBe("重命名失败，请稍后重试");
        expect(input2.value).toBe("新名");
        expect(root.querySelector(".jhs-115-fp__inline-form")).not.toBeNull();

        // 成功后原地刷新名称，并同步更新内存中同 cid 钉选胶囊显示名且保持原顺序
        renameMode = "ok";
        confirmBtn2.click();
        await flushUi();
        expect(root.querySelector(".jhs-115-fp__row-enter")?.textContent).toBe("新名");
        expect(root.querySelector(".jhs-115-fp__inline-form")).toBeNull();
        const pinLabels = [...root.querySelectorAll(".jhs-115-fp__pin-jump")].map((el) => el.textContent);
        expect(pinLabels).toEqual(["新名", "其它夹"]);
        expect(root.querySelector(".jhs-115-fp__pin-jump")?.getAttribute("title")).toBe("/新名");

        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__cancel")).click();
        await pickerPromise;
        expect(receivedRenameScope?.disposed).toBe(true);
        expect(callerScope.disposed).toBe(false);
        callerScope.dispose();
    });

    it("creates folder only on explicit inline confirm using 4-arg createFolder and handles non-throwing failures", async () => {
        const callerScope = new LifecycleScope("fp-test-create");
        const { dialog, ui } = createDialogHarness(document);
        let createMode = "false";
        /** @type {LifecycleScope | undefined} */
        let receivedCreateScope;
        const offline = createOfflineMock({
            listDirectory: vi.fn(async (_provider, cid) => ({
                items: cid === "0" ? [{ folderId: "10", name: "父夹", isFolder: true, fileId: "" }] : [],
                nextOffset: cid === "0" ? 1 : 0,
                hasMore: false,
                total: cid === "0" ? 1 : 0,
                path: cid === "10" ? "/父夹" : "/",
                breadcrumbs: cid === "10" ? [{ folderId: "10", name: "父夹" }] : [],
            })),
            createFolder: vi.fn(async (_provider, name, parentFolderId, opts) => {
                receivedCreateScope = opts?.scope;
                if (createMode === "false") return { success: false, folderId: "777", name, parentFolderId };
                if (createMode === "missing-id") return { success: true, folderId: "", name, parentFolderId };
                if (createMode === "throw") throw new Error("access_token=secret123");
                return { success: true, folderId: "777", name, parentFolderId };
            }),
        });

        const pickerPromise = open115FolderPicker({
            document,
            dialog,
            ui,
            offline,
            accountId: "acc-2",
            scope: callerScope,
            initialCid: "10",
            initialTrail: [{ cid: "10", name: "父夹" }],
        });
        await flushUi();
        expect(offline.createFolder).not.toHaveBeenCalled();

        const root = queryRoot();
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__new-folder")).click();
        const input = /** @type {HTMLInputElement} */ (root.querySelector(".jhs-115-fp__create-input"));
        const confirmBtn = /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__create-confirm"));

        input.value = "   ";
        confirmBtn.click();
        await flushUi();
        expect(offline.createFolder).not.toHaveBeenCalled();

        // 非抛出 { success: false } 保留表单、输入并展示错误态
        input.value = "新建子夹";
        confirmBtn.click();
        await flushUi();
        expect(root.querySelector(".jhs-115-fp__create-form")?.hasAttribute("hidden")).toBe(false);
        expect(input.value).toBe("新建子夹");
        expect(root.querySelector(".jhs-115-fp__status")?.classList.contains("is-error")).toBe(true);
        expect(root.querySelector(".jhs-115-fp__status")?.textContent).toBe("新建文件夹失败，请稍后重试");

        // 缺少有效 folderId 同样视为失败
        createMode = "missing-id";
        confirmBtn.click();
        await flushUi();
        expect(root.querySelector(".jhs-115-fp__create-form")?.hasAttribute("hidden")).toBe(false);
        expect(input.value).toBe("新建子夹");
        expect(root.querySelector(".jhs-115-fp__status")?.classList.contains("is-error")).toBe(true);

        // 抛错包含敏感凭据时脱敏为固定中文 fallback 并保留输入
        createMode = "throw";
        confirmBtn.click();
        await flushUi();
        expect(root.querySelector(".jhs-115-fp__create-form")?.hasAttribute("hidden")).toBe(false);
        expect(input.value).toBe("新建子夹");
        expect(root.querySelector(".jhs-115-fp__status")?.textContent).toBe("新建文件夹失败，请稍后重试");

        // 成功路径
        createMode = "ok";
        confirmBtn.click();
        await flushUi();

        expect(offline.createFolder).toHaveBeenCalledWith("one115", "新建子夹", "10", {
            scope: expect.any(LifecycleScope),
            expectedAccountId: "acc-2",
        });
        expect(receivedCreateScope).not.toBe(callerScope);
        expect(root.querySelector(".jhs-115-fp__create-form")?.hasAttribute("hidden")).toBe(true);
        expect(root.querySelector(".jhs-115-fp__row-enter")?.textContent).toBe("新建子夹");

        // 点击新创建的文件夹可直接进入并选中
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__row-enter")).click();
        await flushUi();
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__confirm")).click();
        expect(await pickerPromise).toEqual({
            folderId: "777",
            name: "新建子夹",
            path: "/父夹/新建子夹",
            trail: [
                { cid: "10", name: "父夹" },
                { cid: "777", name: "新建子夹" },
            ],
        });
        expect(receivedCreateScope?.disposed).toBe(true);
        expect(callerScope.disposed).toBe(false);
        callerScope.dispose();
    });

    it("prioritizes Escape to exit inline forms before closing dialog and restores trigger focus", async () => {
        const trigger = document.createElement("button");
        document.body.append(trigger);
        trigger.focus();

        const { dialog, ui } = createDialogHarness(document);
        const offline = createOfflineMock({
            listDirectory: vi.fn(async () => ({
                items: [{ folderId: "1", name: "文件夹A", isFolder: true, fileId: "" }],
                nextOffset: 1,
                hasMore: false,
                total: 1,
                path: "/",
                breadcrumbs: [],
            })),
        });

        const pickerPromise = open115FolderPicker({ document, dialog, ui, offline, trigger });
        await flushUi();
        const root = queryRoot();

        // 新建表单打开时按 Esc（键盘事件）
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__new-folder")).click();
        expect(root.querySelector(".jhs-115-fp__create-form")?.hasAttribute("hidden")).toBe(false);
        root.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        expect(root.querySelector(".jhs-115-fp__create-form")?.hasAttribute("hidden")).toBe(true);
        expect(dialog.close).not.toHaveBeenCalled();

        // 改名表单打开时经 ui.setupEscClose 回调触发 Esc
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__row-rename")).click();
        expect(root.querySelector(".jhs-115-fp__inline-form")).not.toBeNull();
        expect(ui.triggerEsc()).toBe(false);
        expect(root.querySelector(".jhs-115-fp__inline-form")).toBeNull();
        expect(dialog.close).not.toHaveBeenCalled();

        // 无内联表单时按 Esc 关闭弹窗并返回 null
        ui.triggerEsc();
        expect(await pickerPromise).toBeNull();
        expect(dialog.close).toHaveBeenCalledTimes(1);
        expect(document.activeElement).toBe(trigger);
    });

    it("ignores stale out-of-order directory responses during rapid navigation", async () => {
        const dirADeferred = createDeferred();
        const dirBDeferred = createDeferred();
        const { dialog, ui } = createDialogHarness(document);
        const offline = createOfflineMock({
            listDirectory: vi.fn((_provider, cid) => {
                if (cid === "0") {
                    return Promise.resolve({
                        items: [
                            { folderId: "11", name: "目录A", isFolder: true, fileId: "" },
                            { folderId: "22", name: "目录B", isFolder: true, fileId: "" },
                        ],
                        nextOffset: 2,
                        hasMore: false,
                        total: 2,
                        path: "/",
                        breadcrumbs: [],
                    });
                }
                if (cid === "11") return dirADeferred.promise;
                return dirBDeferred.promise;
            }),
        });

        const storage = createMemoryStorage();
        const folderPins = new OneOneFiveFolderPinsService({ storage });
        await folderPins.pin("acc-1", { cid: "11", name: "目录A", path: "/目录A", trail: [{ cid: "11", name: "目录A" }] });
        await folderPins.pin("acc-1", { cid: "22", name: "目录B", path: "/目录B", trail: [{ cid: "22", name: "目录B" }] });

        const pickerPromise = open115FolderPicker({
            document,
            dialog,
            ui,
            offline,
            folderPins,
            accountId: "acc-1",
        });
        await flushUi();
        const root2 = queryRoot();
        const pinJumps = root2.querySelectorAll(".jhs-115-fp__pin-jump");
        // pin() 倒序置顶：索引 0 为目录B，索引 1 为目录A；先点 A 再点 B
        /** @type {HTMLButtonElement} */ (pinJumps[1]).click();
        /** @type {HTMLButtonElement} */ (pinJumps[0]).click();

        // B 先返回
        dirBDeferred.resolve({
            items: [{ folderId: "220", name: "B专属子夹", isFolder: true, fileId: "" }],
            nextOffset: 1,
            hasMore: false,
            total: 1,
            path: "/目录B",
            breadcrumbs: [{ folderId: "22", name: "目录B" }],
        });
        await flushUi();
        expect(root2.textContent).toContain("B专属子夹");

        // A 后返回，必须被丢弃
        dirADeferred.resolve({
            items: [{ folderId: "110", name: "A过期子夹", isFolder: true, fileId: "" }],
            nextOffset: 1,
            hasMore: false,
            total: 1,
            path: "/目录A",
            breadcrumbs: [{ folderId: "11", name: "目录A" }],
        });
        await flushUi();
        expect(root2.textContent).toContain("B专属子夹");
        expect(root2.textContent).not.toContain("A过期子夹");

        /** @type {HTMLButtonElement} */ (root2.querySelector(".jhs-115-fp__cancel")).click();
        await pickerPromise;
    });

    it("aborts in-flight child scope requests when closing picker while parentScope remains alive", async () => {
        const parentScope = new LifecycleScope("fp-alive-parent");
        const initialCleanups = parentScope.cleanups.size;
        const deferred = createDeferred();
        /** @type {LifecycleScope | undefined} */
        let requestScope;
        const { dialog, ui } = createDialogHarness(document);
        const offline = createOfflineMock({
            listDirectory: vi.fn((_provider, _cid, opts) => {
                requestScope = opts?.scope;
                return deferred.promise;
            }),
        });

        const pickerPromise = open115FolderPicker({
            document,
            dialog,
            ui,
            offline,
            scope: parentScope,
        });
        await Promise.resolve();
        expect(requestScope).toBeDefined();
        expect(requestScope).not.toBe(parentScope);
        expect(requestScope?.disposed).toBe(false);

        const root = queryRoot();
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__cancel")).click();
        expect(await pickerPromise).toBeNull();
        expect(requestScope?.disposed).toBe(true);
        expect(requestScope?.signal.aborted).toBe(true);
        expect(parentScope.disposed).toBe(false);
        expect(parentScope.cleanups.size).toBe(initialCleanups);

        deferred.resolve({ items: [], nextOffset: 0, hasMore: false, total: 0, path: "/", breadcrumbs: [] });
        await flushUi();
        parentScope.dispose();
    });

    it("redacts all unknown error messages to safe Chinese fallback", async () => {
        const { dialog, ui } = createDialogHarness(document);
        const sensitiveErrors = [
            new Error("access_token=secret123"),
            new Error("Bearer eyJhbGciOiJIUzI1NiJ9.aaa.bbb"),
            new Error("api_key=sk-1234567890"),
            "raw_non_error_secret=xyz",
        ];

        for (const err of sensitiveErrors) {
            const offline = createOfflineMock({
                listDirectory: vi.fn(async () => { throw err; }),
            });
            const pickerPromise = open115FolderPicker({ document, dialog, ui, offline });
            await flushUi();
            const root = queryRoot();
            const status = root.querySelector(".jhs-115-fp__status");
            expect(status?.classList.contains("is-error")).toBe(true);
            expect(status?.textContent).toBe("目录读取失败，请稍后重试");
            expect(status?.textContent).not.toMatch(/access_token|secret|Bearer|eyJ|api_key|sk-|raw_non_error/i);
            /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__cancel")).click();
            await pickerPromise;
        }
    });

    it("restores breadcrumbs from response when initialCid is given without initialTrail and closes when parent scope disposes", async () => {
        const callerScope = new LifecycleScope("fp-parent-dispose");
        const { dialog, ui } = createDialogHarness(document);
        const offline = createOfflineMock({
            listDirectory: vi.fn(async () => ({
                items: [],
                nextOffset: 0,
                hasMore: false,
                total: 0,
                path: "/一级/二级",
                breadcrumbs: [
                    { folderId: "1", name: "一级" },
                    { folderId: "2", name: "二级" },
                ],
            })),
        });

        const pickerPromise = open115FolderPicker({
            document,
            dialog,
            ui,
            offline,
            initialCid: "2",
            scope: callerScope,
        });
        await flushUi();
        const root = queryRoot();
        expect(root.querySelectorAll(".jhs-115-fp__crumb").length).toBe(3);
        expect(root.querySelector(".jhs-115-fp__breadcrumbs")?.textContent).toContain("二级");

        callerScope.dispose();
        expect(await pickerPromise).toBeNull();
        expect(dialog.close).toHaveBeenCalledTimes(1);
    });

    it("keeps newly created folder when delayed initial listDirectory resolves without it and deduplicates when included", async () => {
        // 子场景 A1：延迟列表不含新建 folderId -> 新行保留且不重复
        const listDeferredA1 = createDeferred();
        const { dialog, ui } = createDialogHarness(document);
        const offlineA1 = createOfflineMock({
            listDirectory: vi.fn(() => listDeferredA1.promise),
            createFolder: vi.fn(async (_provider, name, parentFolderId) => ({
                success: true,
                folderId: "888",
                name,
                parentFolderId,
            })),
        });

        const pickerA1 = open115FolderPicker({ document, dialog, ui, offline: offlineA1, initialCid: "10", initialTrail: [{ cid: "10", name: "父夹" }] });
        await Promise.resolve();
        const rootA1 = queryRoot();

        /** @type {HTMLButtonElement} */ (rootA1.querySelector(".jhs-115-fp__new-folder")).click();
        const inputA1 = /** @type {HTMLInputElement} */ (rootA1.querySelector(".jhs-115-fp__create-input"));
        inputA1.value = "先建夹";
        /** @type {HTMLButtonElement} */ (rootA1.querySelector(".jhs-115-fp__create-confirm")).click();
        await flushUi();
        expect([...rootA1.querySelectorAll(".jhs-115-fp__row-enter")].map((el) => el.textContent)).toEqual(["先建夹"]);

        listDeferredA1.resolve({
            items: [{ folderId: "101", name: "旧列表夹", isFolder: true, fileId: "" }],
            nextOffset: 1,
            hasMore: false,
            total: 1,
            path: "/父夹",
            breadcrumbs: [{ folderId: "10", name: "父夹" }],
        });
        await flushUi();
        const namesA1 = [...rootA1.querySelectorAll(".jhs-115-fp__row-enter")].map((el) => el.textContent);
        expect(namesA1).toContain("先建夹");
        expect(namesA1).toContain("旧列表夹");
        expect(namesA1.filter((n) => n === "先建夹")).toHaveLength(1);
        /** @type {HTMLButtonElement} */ (rootA1.querySelector(".jhs-115-fp__cancel")).click();
        await pickerA1;

        // 子场景 A2：延迟列表已含新建 folderId -> 仅渲染一次不重复
        const listDeferredA2 = createDeferred();
        const offlineA2 = createOfflineMock({
            listDirectory: vi.fn(() => listDeferredA2.promise),
            createFolder: vi.fn(async (_provider, name, parentFolderId) => ({
                success: true,
                folderId: "888",
                name,
                parentFolderId,
            })),
        });

        const pickerA2 = open115FolderPicker({ document, dialog, ui, offline: offlineA2, initialCid: "10", initialTrail: [{ cid: "10", name: "父夹" }] });
        await Promise.resolve();
        const rootA2 = queryRoot();

        /** @type {HTMLButtonElement} */ (rootA2.querySelector(".jhs-115-fp__new-folder")).click();
        const inputA2 = /** @type {HTMLInputElement} */ (rootA2.querySelector(".jhs-115-fp__create-input"));
        inputA2.value = "先建夹";
        /** @type {HTMLButtonElement} */ (rootA2.querySelector(".jhs-115-fp__create-confirm")).click();
        await flushUi();

        listDeferredA2.resolve({
            items: [
                { folderId: "888", name: "先建夹", isFolder: true, fileId: "" },
                { folderId: "102", name: "另一夹", isFolder: true, fileId: "" },
            ],
            nextOffset: 2,
            hasMore: false,
            total: 2,
            path: "/父夹",
            breadcrumbs: [{ folderId: "10", name: "父夹" }],
        });
        await flushUi();
        const namesA2 = [...rootA2.querySelectorAll(".jhs-115-fp__row-enter")].map((el) => el.textContent);
        expect(namesA2.filter((n) => n === "先建夹")).toHaveLength(1);
        expect(namesA2).toContain("另一夹");
        /** @type {HTMLButtonElement} */ (rootA2.querySelector(".jhs-115-fp__cancel")).click();
        await pickerA2;
    });

    it("does not inject stale createFolder result or status into another directory after navigating away mid-flight", async () => {
        const createDeferredResult = createDeferred();
        const { dialog, ui } = createDialogHarness(document);
        const offline = createOfflineMock({
            listDirectory: vi.fn(async (_provider, cid) => {
                if (cid === "0") {
                    return {
                        items: [{ folderId: "20", name: "根目录子夹", isFolder: true, fileId: "" }],
                        nextOffset: 1,
                        hasMore: false,
                        total: 1,
                        path: "/",
                        breadcrumbs: [],
                    };
                }
                return {
                    items: [{ folderId: "101", name: "原目录子夹", isFolder: true, fileId: "" }],
                    nextOffset: 1,
                    hasMore: false,
                    total: 1,
                    path: "/原目录",
                    breadcrumbs: [{ folderId: "10", name: "原目录" }],
                };
            }),
            createFolder: vi.fn(() => createDeferredResult.promise),
        });

        const pickerPromise = open115FolderPicker({
            document,
            dialog,
            ui,
            offline,
            initialCid: "10",
            initialTrail: [{ cid: "10", name: "原目录" }],
        });
        await flushUi();
        const root = queryRoot();

        // 在原目录 10 发起建夹（挂起）
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__new-folder")).click();
        const input = /** @type {HTMLInputElement} */ (root.querySelector(".jhs-115-fp__create-input"));
        input.value = "属于10的新夹";
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__create-confirm")).click();
        await Promise.resolve();
        expect(offline.createFolder).toHaveBeenCalledWith("one115", "属于10的新夹", "10", expect.any(Object));

        // 飞行中点击面包屑切回根目录
        /** @type {HTMLButtonElement} */ (root.querySelectorAll(".jhs-115-fp__crumb")[0]).click();
        await flushUi();
        expect([...root.querySelectorAll(".jhs-115-fp__row-enter")].map((el) => el.textContent)).toEqual(["根目录子夹"]);

        // 原建夹请求随后返回成功
        createDeferredResult.resolve({
            success: true,
            folderId: "999",
            name: "属于10的新夹",
            parentFolderId: "10",
        });
        await flushUi();

        const namesInRoot = [...root.querySelectorAll(".jhs-115-fp__row-enter")].map((el) => el.textContent);
        expect(namesInRoot).toEqual(["根目录子夹"]);
        expect(namesInRoot).not.toContain("属于10的新夹");
        expect(root.querySelector(".jhs-115-fp__status")?.textContent || "").not.toContain("已创建文件夹");

        // 新目录交互未卡死在 mutating
        expect(/** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__new-folder")).disabled).toBe(false);
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__row-enter")).click();
        await flushUi();
        expect(/** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__confirm")).disabled).toBe(false);

        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__cancel")).click();
        await pickerPromise;
    });

    it("does not leak stale renameFolder status after navigating away while still syncing matching pin label", async () => {
        const renameDeferred = createDeferred();
        const storage = createMemoryStorage();
        const folderPins = new OneOneFiveFolderPinsService({ storage });
        await folderPins.pin("acc-1", { cid: "101", name: "旧夹名", path: "/原目录/旧夹名", trail: [{ cid: "10", name: "原目录" }, { cid: "101", name: "旧夹名" }] });
        const { dialog, ui } = createDialogHarness(document);
        const offline = createOfflineMock({
            listDirectory: vi.fn(async (_provider, cid) => {
                if (cid === "0") {
                    return {
                        items: [{ folderId: "20", name: "其它夹", isFolder: true, fileId: "" }],
                        nextOffset: 1,
                        hasMore: false,
                        total: 1,
                        path: "/",
                        breadcrumbs: [],
                    };
                }
                return {
                    items: [{ folderId: "101", name: "旧夹名", isFolder: true, fileId: "" }],
                    nextOffset: 1,
                    hasMore: false,
                    total: 1,
                    path: "/原目录",
                    breadcrumbs: [{ folderId: "10", name: "原目录" }],
                };
            }),
            renameFile: vi.fn(() => renameDeferred.promise),
        });

        const pickerPromise = open115FolderPicker({
            document,
            dialog,
            ui,
            offline,
            folderPins,
            accountId: "acc-1",
            initialCid: "10",
            initialTrail: [{ cid: "10", name: "原目录" }],
        });
        await flushUi();
        const root = queryRoot();

        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__row-rename")).click();
        const input = /** @type {HTMLInputElement} */ (root.querySelector(".jhs-115-fp__inline-input"));
        input.value = "新夹名";
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__inline-confirm")).click();
        await Promise.resolve();

        // 挂起期间移除钉选按钮与新建按钮也被禁用
        expect(/** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__new-folder")).disabled).toBe(true);
        expect(/** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__pin-remove")).disabled).toBe(true);

        // 飞行中切回根目录
        /** @type {HTMLButtonElement} */ (root.querySelectorAll(".jhs-115-fp__crumb")[0]).click();
        await flushUi();

        renameDeferred.resolve({ success: true });
        await flushUi();

        expect(root.querySelector(".jhs-115-fp__status")?.textContent || "").not.toContain("已重命名为");
        expect(root.querySelector(".jhs-115-fp__pin-jump")?.textContent).toBe("新夹名");
        expect(/** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__new-folder")).disabled).toBe(false);
        expect(/** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__pin-remove")).disabled).toBe(false);

        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__cancel")).click();
        await pickerPromise;
    });

    it("keeps renamed name when folder created before slow listDirectory is renamed in place and old list returns without it", async () => {
        const listDeferred = createDeferred();
        const { dialog, ui } = createDialogHarness(document);
        const offline = createOfflineMock({
            listDirectory: vi.fn(() => listDeferred.promise),
            createFolder: vi.fn(async (_provider, name, parentFolderId) => ({
                success: true,
                folderId: "888",
                name,
                parentFolderId,
            })),
            renameFile: vi.fn(async () => ({ success: true })),
        });

        const pickerPromise = open115FolderPicker({
            document,
            dialog,
            ui,
            offline,
            initialCid: "10",
            initialTrail: [{ cid: "10", name: "父夹" }],
        });
        await Promise.resolve();
        const root = queryRoot();

        // 慢列表未回时先新建 888「初名」
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__new-folder")).click();
        const createInput = /** @type {HTMLInputElement} */ (root.querySelector(".jhs-115-fp__create-input"));
        createInput.value = "初名";
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__create-confirm")).click();
        await flushUi();
        expect([...root.querySelectorAll(".jhs-115-fp__row-enter")].map((el) => el.textContent)).toEqual(["初名"]);

        // 慢列表仍未回时同层原地改名为「改名后」
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__row-rename")).click();
        const renameInput = /** @type {HTMLInputElement} */ (root.querySelector(".jhs-115-fp__inline-input"));
        renameInput.value = "改名后";
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__inline-confirm")).click();
        await flushUi();
        expect([...root.querySelectorAll(".jhs-115-fp__row-enter")].map((el) => el.textContent)).toEqual(["改名后"]);

        // 旧列表返回不含 888 的页
        listDeferred.resolve({
            items: [{ folderId: "101", name: "旧列表夹", isFolder: true, fileId: "" }],
            nextOffset: 1,
            hasMore: false,
            total: 1,
            path: "/父夹",
            breadcrumbs: [{ folderId: "10", name: "父夹" }],
        });
        await flushUi();

        const names = [...root.querySelectorAll(".jhs-115-fp__row-enter")].map((el) => el.textContent);
        expect(names.filter((n) => n === "改名后")).toHaveLength(1);
        expect(names).not.toContain("初名");
        expect(names).toContain("旧列表夹");

        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__cancel")).click();
        await pickerPromise;
    });

    it("does not leak pin success status into root directory after navigating away mid-flight while still updating pins bar", async () => {
        const pinDeferred = createDeferred();
        const storage = createMemoryStorage();
        const baseService = new OneOneFiveFolderPinsService({ storage });
        const folderPins = {
            list: vi.fn((accountId) => baseService.list(accountId)),
            pin: vi.fn((accountId, item) => {
                void baseService.pin(accountId, item);
                return pinDeferred.promise;
            }),
            unpin: vi.fn((accountId, cid) => baseService.unpin(accountId, cid)),
        };
        const { dialog, ui } = createDialogHarness(document);
        const offline = createOfflineMock({
            listDirectory: vi.fn(async (_provider, cid) => {
                if (cid === "0") {
                    return {
                        items: [{ folderId: "20", name: "根目录子夹", isFolder: true, fileId: "" }],
                        nextOffset: 1,
                        hasMore: false,
                        total: 1,
                        path: "/",
                        breadcrumbs: [],
                    };
                }
                return {
                    items: [{ folderId: "101", name: "目录10子夹", isFolder: true, fileId: "" }],
                    nextOffset: 1,
                    hasMore: false,
                    total: 1,
                    path: "/目录10",
                    breadcrumbs: [{ folderId: "10", name: "目录10" }],
                };
            }),
        });

        const pickerPromise = open115FolderPicker({
            document,
            dialog,
            ui,
            offline,
            folderPins,
            accountId: "acc-1",
            initialCid: "10",
            initialTrail: [{ cid: "10", name: "目录10" }],
        });
        await flushUi();
        const root = queryRoot();

        // 在目录 10 点击「☆ 钉选当前」（挂起）
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__pin-toggle")).click();
        await Promise.resolve();
        expect(folderPins.pin).toHaveBeenCalledTimes(1);

        // 飞行中点击面包屑切回根目录
        /** @type {HTMLButtonElement} */ (root.querySelectorAll(".jhs-115-fp__crumb")[0]).click();
        await flushUi();

        const statusEl = /** @type {HTMLElement} */ (root.querySelector(".jhs-115-fp__status"));
        expect(statusEl.hidden).toBe(true);
        expect(statusEl.textContent).toBe("");

        // pin() 随后返回成功
        pinDeferred.resolve({
            ok: true,
            items: [{ cid: "10", name: "目录10", path: "/目录10", trail: [{ cid: "10", name: "目录10" }] }],
        });
        await flushUi();

        // 钉选胶囊已正确新增目录 10，但根目录状态栏保持隐藏/空文案，且交互未卡死
        expect([...root.querySelectorAll(".jhs-115-fp__pin-jump")].map((el) => el.textContent)).toEqual(["目录10"]);
        expect(statusEl.hidden).toBe(true);
        expect(statusEl.textContent).toBe("");
        expect(/** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__new-folder")).disabled).toBe(false);
        expect(/** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__pin-remove")).disabled).toBe(false);

        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-fp__cancel")).click();
        await pickerPromise;
    });

    it("injects picker styles idempotently on open", async () => {
        expect(document.getElementById(ONE115_FOLDER_PICKER_STYLE_ID)).toBeNull();

        const openAndCancel = async () => {
            const { dialog, ui } = createDialogHarness(document);
            const offline = createOfflineMock({
                listDirectory: vi.fn(async () => ({ items: [], hasMore: false })),
            });
            const promise = open115FolderPicker({ document, dialog, ui, offline });
            await flushUi();
            /** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-fp__cancel")).click();
            await promise;
        };

        await openAndCancel();
        const injected = document.getElementById(ONE115_FOLDER_PICKER_STYLE_ID);
        expect(injected).not.toBeNull();
        expect(injected?.tagName).toBe("STYLE");
        expect(injected?.textContent).toBe(ONE115_FOLDER_PICKER_STYLES);

        await openAndCancel();
        expect(document.querySelectorAll(`#${ONE115_FOLDER_PICKER_STYLE_ID}`)).toHaveLength(1);
    });
});
