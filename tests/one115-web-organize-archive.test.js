// @ts-check
import vm from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import {
    ONE115_WEB_SETTINGS_KEY,
    One115WebSettingsBridge,
} from "../src/services/one-one-five-web-settings-bridge.js";
import {
    ONE115_ORG_MODES,
    ONE115_WEB_TEMPLATE_ORG_STYLE_ID,
    ONE115_WEB_TEMPLATE_ORG_STYLES,
    ensureOne115TemplateOrgStyles,
    executeMoveWithVerify,
    isAccountOrAuthError,
    normalizeOrgOrder,
    open115TemplateOrganizeDialog,
    planTemplateOrganize,
} from "../src/features/one115-web/template-organize-dialog.js";
import {
    ONE115_SMART_ACTOR_PREFS_KEY,
    ONE115_WEB_SMART_ARCHIVE_STYLE_ID,
    ONE115_WEB_SMART_ARCHIVE_STYLES,
    classifyActorMatchTier,
    ensureOne115SmartArchiveStyles,
    open115SmartActorArchiveDialog,
    readSmartActorPrefs,
    writeSmartActorPrefs,
} from "../src/features/one115-web/smart-actor-archive-dialog.js";

/** @param {Record<string, any>} [initial] */
function createMemoryStorage(initial = {}) {
    /** @type {Map<string, any>} */
    const store = new Map(Object.entries(initial));
    return {
        store,
        getValue: vi.fn((key, fallback = undefined) => (store.has(key) ? store.get(key) : fallback)),
        setValue: vi.fn((key, value) => { store.set(key, value); }),
        removeValue: vi.fn((key) => { store.delete(key); }),
    };
}

/** @param {string} [html] */
function createTestDom(html = "<!doctype html><html><head></head><body></body></html>") {
    return new JSDOM(html, { url: "https://115.com/storage/allfiles?cid=100" });
}

/** @param {number} [ms] */
async function flushMicrotasks(ms = 0) {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, ms));
    await Promise.resolve();
}

/** @param {string} accountId @param {Record<string, any[]>} dirs @param {(...args: any[]) => Promise<any>} [moveImpl] */
function createOfflineStub(accountId, dirs, moveImpl) {
    const defaultMove = async (integrationId, ids, targetCid) => {
        void integrationId;
        for (const id of ids) {
            for (const list of Object.values(dirs)) {
                const idx = list.findIndex((item) => (item.isFolder ? item.folderId : item.fileId) === String(id));
                if (idx >= 0) {
                    const [moved] = list.splice(idx, 1);
                    if (!dirs[targetCid]) dirs[targetCid] = [];
                    dirs[targetCid].push({ ...moved, ...(moved.isFolder ? {} : { folderId: targetCid }) });
                }
            }
        }
        return { success: true, moved: ids.length };
    };
    return {
        getAccountIdentity: vi.fn(async () => ({ accountId })),
        listDirectory: vi.fn(async (integrationId, folderId) => {
            void integrationId;
            return { items: [...(dirs[String(folderId)] || [])], hasMore: false, nextOffset: (dirs[String(folderId)] || []).length };
        }),
        moveItems: vi.fn(moveImpl || defaultMove),
        createFolder: vi.fn(async (integrationId, name, parentFolderId) => {
            void integrationId;
            const folderId = `9${Math.floor(Math.random() * 89999 + 10000)}`;
            if (!dirs[parentFolderId]) dirs[parentFolderId] = [];
            dirs[parentFolderId].push({ fileId: "", folderId, name, isFolder: true });
            return { success: true, folderId, name, parentFolderId };
        }),
        deleteFiles: vi.fn(async (integrationId, ids) => {
            void integrationId;
            const idSet = new Set((ids || []).map(String));
            for (const list of Object.values(dirs)) {
                for (let i = list.length - 1; i >= 0; i -= 1) {
                    const entry = list[i];
                    const eid = String(entry.isFolder ? entry.folderId : entry.fileId);
                    if (idSet.has(eid)) list.splice(i, 1);
                }
            }
            return { success: true, deleted: idSet.size, batches: 1 };
        }),
        renameFile: vi.fn(async () => ({ success: true })),
    };
}

/** @type {Array<() => void>} */
const cleanups = [];
afterEach(() => {
    while (cleanups.length) {
        const fn = cleanups.pop();
        try { fn?.(); } catch { /* ignore test teardown error */ }
    }
    vi.restoreAllMocks();
});

describe("template-organize-dialog: 5 模式规划与 strip 回退修复", () => {
    it("当 bridge 的 oneOneFiveOrgOrder 为空数组 [] 或缺项时自动归一完整 5 项默认合法顺序", () => {
        expect(normalizeOrgOrder([])).toEqual([...ONE115_ORG_MODES]);
        expect(normalizeOrgOrder(["custom", "strip", "invalid", "strip"])).toEqual([
            "custom",
            "strip",
            "original",
            "code",
            "actor",
        ]);
        expect(normalizeOrgOrder(null)).toEqual([...ONE115_ORG_MODES]);
    });

    it("strip 模式无法剥离外壳时按优先级回退下一模式并标注「回退到 xxx」", () => {
        const items = [
            {
                id: "101",
                fileId: "101",
                folderId: "10",
                isFolder: false,
                name: "ABC-123.mp4",
                parentFolderId: "10",
                size: 2048 * 1024 * 1024,
            },
            {
                id: "202",
                fileId: "",
                folderId: "202",
                isFolder: true,
                name: "ABC-456-shell",
                parentFolderId: "10",
                tree: {
                    folderId: "202",
                    name: "ABC-456-shell",
                    isFolder: true,
                    entries: [
                        { fileId: "2021", name: "ABC-456.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                        { fileId: "2022", name: "promo.txt", isFolder: false, size: 1024 },
                    ],
                },
            },
            {
                id: "303",
                fileId: "",
                folderId: "303",
                isFolder: true,
                name: "FC2-PPV-1234567",
                parentFolderId: "10",
                tree: {
                    folderId: "303",
                    name: "FC2-PPV-1234567",
                    isFolder: true,
                    entries: [
                        { fileId: "3031", name: "FC2-PPV-1234567-cd1.mp4", isFolder: false, size: 800 * 1024 * 1024 },
                        { fileId: "3032", name: "FC2-PPV-1234567-cd2.mp4", isFolder: false, size: 800 * 1024 * 1024 },
                    ],
                },
            },
        ];

        const plan = planTemplateOrganize(items, {
            order: ["strip", "actor", "code", "custom", "original"],
            actorDetect: true,
            keepCode: true,
            targetDir: "/待整理",
            targetFolderId: "999",
            minSizeMb: 150,
            verified: true,
            actorMatchesByItemId: {
                "303": { matchedActor: "三上悠亚", strong: true, candidates: [{ folderId: "555", name: "三上悠亚", path: "/演员/三上悠亚", score: 100 }] },
            },
        });

        expect(plan[0].requestedMode).toBe("strip");
        expect(plan[0].mode).toBe("code");
        expect(plan[0].fallbackFrom).toBe("strip");
        expect(plan[0].sourceLabel).toBe("回退到 按番号建夹");
        expect(plan[0].code).toBe("ABC-123");

        expect(plan[1].requestedMode).toBe("strip");
        expect(plan[1].mode).toBe("strip");
        expect(plan[1].fallbackFrom).toBe("");
        expect(plan[1].planTree?.flattenPlan?.enabled).toBe(true);
        expect(plan[1].planTree?.junk?.some((item) => item.name === "promo.txt")).toBe(true);

        expect(plan[2].requestedMode).toBe("strip");
        expect(plan[2].mode).toBe("actor");
        expect(plan[2].fallbackFrom).toBe("strip");
        expect(plan[2].sourceLabel).toBe("回退到 按演员归类");
        expect(plan[2].targetFolderId).toBe("555");
    });

    it("弹窗内联 ▲/▼ 调整 oneOneFiveOrgOrder 同步持久化到桥且预览渲染「回退到 xxx」", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const storage = createMemoryStorage();
        const bridge = new One115WebSettingsBridge({ storage });
        const openFolderPicker = vi.fn(async () => ({
            folderId: "777",
            name: "自定义目标",
            path: "/自定义目标",
            trail: [{ cid: "777", name: "自定义目标" }],
        }));
        const offline = createOfflineStub("1001", { "10": [] });
        const scrape = { scrapeTarget: vi.fn(async () => ({ ok: true })) };

        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            openFolderPicker,
            scrape,
            accountId: "1001",
            currentFolderId: "10",
            items: [
                {
                    id: "101",
                    fileId: "101",
                    folderId: "10",
                    isFolder: false,
                    name: "SSIS-001.mp4",
                    parentFolderId: "10",
                },
            ],
        });
        cleanups.push(() => handle.close());

        expect(handle.getOrder()).toEqual([...ONE115_ORG_MODES]);

        /** @type {HTMLButtonElement} */ (
            handle.root.querySelector('[data-jhs-org-move-up="strip"]')
        ).click();
        expect(handle.getOrder()).toEqual(["original", "strip", "code", "actor", "custom"]);
        expect(storage.store.get(ONE115_WEB_SETTINGS_KEY).writable.oneOneFiveOrgOrder).toEqual([
            "original",
            "strip",
            "code",
            "actor",
            "custom",
        ]);

        /** @type {HTMLButtonElement} */ (
            handle.root.querySelector('[data-jhs-org-move-up="strip"]')
        ).click();
        expect(handle.getOrder()[0]).toBe("strip");
        expect(handle.root.textContent).toContain("回退到 原位置");

        /** @type {HTMLButtonElement} */ (
            handle.root.querySelector("[data-jhs-org-pick-dir]")
        ).click();
        await flushMicrotasks();
        expect(openFolderPicker).toHaveBeenCalledTimes(1);
        expect(storage.store.get(ONE115_WEB_SETTINGS_KEY).writable.oneOneFiveOrgTargetDir).toBe("/自定义目标");
    });

    it("执行阶段支持可选补刮元数据（零 Javxy）且透传 expectedAccountId", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const storage = createMemoryStorage();
        const bridge = new One115WebSettingsBridge({ storage });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["code", "original", "strip", "actor", "custom"],
            enable115OrgKeepCode: true,
        });
        const dirs = {
            "10": [{ fileId: "501", folderId: "10", name: "MIDV-001.mp4", isFolder: false }],
        };
        const offline = createOfflineStub("acct-1", dirs);
        const scrape = { scrapeTarget: vi.fn(async () => ({ ok: true })) };

        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            scrape,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{ id: "501", fileId: "501", folderId: "10", isFolder: false, name: "MIDV-001.mp4", parentFolderId: "10" }],
        });
        cleanups.push(() => handle.close());

        const scrapeCheckbox = /** @type {HTMLInputElement} */ (
            handle.root.querySelector("[data-jhs-org-enable-scrape]")
        );
        scrapeCheckbox.checked = true;
        scrapeCheckbox.dispatchEvent(new dom.window.Event("change"));

        const result = await handle.runExecution();
        expect(result.succeeded.length).toBe(1);
        expect(offline.createFolder).toHaveBeenCalledWith("one115", "MIDV-001", "10", expect.objectContaining({ expectedAccountId: "acct-1" }));
        expect(offline.moveItems).toHaveBeenCalledWith("one115", ["501"], expect.any(String), expect.objectContaining({ expectedAccountId: "acct-1" }));
        expect(offline.moveItems.mock.calls[0][3].retryCount).toBeUndefined();
        expect(scrape.scrapeTarget).toHaveBeenCalledTimes(1);
    });

    it("strip 执行阶段先删垃圾、移出保留项、回查确认后删除空外壳夹", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const storage = createMemoryStorage();
        const bridge = new One115WebSettingsBridge({ storage });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["strip", "original", "code", "actor", "custom"],
        });
        const dirs = {
            "10": [{ fileId: "", folderId: "202", name: "ABC-456-shell", isFolder: true }],
            "202": [
                { fileId: "2021", folderId: "202", name: "ABC-456.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                { fileId: "2022", folderId: "202", name: "promo.txt", isFolder: false, size: 1024 },
            ],
        };
        const offline = createOfflineStub("acct-1", dirs);
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{
                id: "202",
                fileId: "",
                folderId: "202",
                isFolder: true,
                name: "ABC-456-shell",
                parentFolderId: "10",
                tree: {
                    folderId: "202",
                    name: "ABC-456-shell",
                    isFolder: true,
                    entries: [
                        { fileId: "2021", name: "ABC-456.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                        { fileId: "2022", name: "promo.txt", isFolder: false, size: 1024 },
                    ],
                },
            }],
        });
        cleanups.push(() => handle.close());
        const result = await handle.runExecution();
        expect(result.succeeded).toHaveLength(1);
        expect(offline.deleteFiles).toHaveBeenCalledWith("one115", ["2022"], expect.objectContaining({ expectedAccountId: "acct-1" }));
        expect(offline.moveItems).toHaveBeenCalledWith("one115", ["2021"], "10", expect.objectContaining({ expectedAccountId: "acct-1" }));
        expect(offline.listDirectory).toHaveBeenCalledWith("one115", "202", expect.anything());
        expect(offline.deleteFiles).toHaveBeenCalledWith("one115", ["202"], expect.objectContaining({ expectedAccountId: "acct-1" }));
    });
});

describe("executeMoveWithVerify: 双目录回查与最多单次退避自动补试", () => {
    it("moveItems 超时但双目录回查确认已在目标落地时直接标成功不重发", async () => {
        const dirs = {
            "10": [{ fileId: "11", folderId: "10", name: "IPX-001.mp4", isFolder: false }],
            "20": [],
        };
        const offline = createOfflineStub("u1", dirs, async () => {
            const [item] = dirs["10"].splice(0, 1);
            dirs["20"].push({ ...item, folderId: "20" });
            throw Object.assign(new Error("timeout"), { code: "TIMEOUT" });
        });
        const res = await executeMoveWithVerify(
            [{ itemId: "11", name: "IPX-001.mp4", isFolder: false, sourceFolderId: "10", targetFolderId: "20" }],
            { offline, accountId: "u1", sleep: async () => {} },
        );

        expect(res.succeeded).toHaveLength(1);
        expect(res.failed).toHaveLength(0);
        expect(offline.moveItems).toHaveBeenCalledTimes(1);
        expect(offline.moveItems.mock.calls[0][3].retryCount).toBeUndefined();
        expect(offline.listDirectory).toHaveBeenCalledWith("one115", "10", expect.anything());
        expect(offline.listDirectory).toHaveBeenCalledWith("one115", "20", expect.anything());
    });

    it("确认未落地且属瞬态错误（RATE_LIMITED/TIMEOUT/NETWORK_ERROR）时最多自动补试 1 次", async () => {
        let attempts = 0;
        const dirs = {
            "10": [{ fileId: "12", folderId: "10", name: "IPX-002.mp4", isFolder: false }],
            "20": [],
        };
        const offline = createOfflineStub("u1", dirs, async () => {
            attempts += 1;
            throw Object.assign(new Error("<Message>secret-msg</Message> rate limited"), { code: "RATE_LIMITED" });
        });
        const res = await executeMoveWithVerify(
            [{ itemId: "12", name: "IPX-002.mp4", isFolder: false, sourceFolderId: "10", targetFolderId: "20" }],
            { offline, accountId: "u1", sleep: async () => {} },
        );

        expect(attempts).toBe(2);
        expect(res.failed).toHaveLength(1);
        expect(res.failed[0].error).not.toContain("secret-msg");
        expect(res.failed[0].error).toContain("[REDACTED]");
    });

    it("文件夹移动回查按 folderId 而非空 fileId 识别落地", async () => {
        const dirs = {
            "10": [{ fileId: "", folderId: "888", name: "某演员目录", isFolder: true }],
            "20": [],
        };
        const offline = createOfflineStub("u1", dirs, async () => {
            const [item] = dirs["10"].splice(0, 1);
            dirs["20"].push(item);
            throw Object.assign(new Error("network reset"), { code: "NETWORK_ERROR" });
        });
        const res = await executeMoveWithVerify(
            [{ itemId: "888", name: "某演员目录", isFolder: true, sourceFolderId: "10", targetFolderId: "20" }],
            { offline, accountId: "u1", sleep: async () => {} },
        );
        expect(res.succeeded).toHaveLength(1);
        expect(offline.moveItems).toHaveBeenCalledTimes(1);
    });

    it("支持 AbortController 中止后续批次", async () => {
        const ac = new AbortController();
        const dirs = {
            "10": [
                { fileId: "s1", folderId: "10", name: "A.mp4", isFolder: false },
                { fileId: "s2", folderId: "10", name: "B.mp4", isFolder: false },
            ],
            "20": [],
        };
        const offline = createOfflineStub("u1", dirs, async (id, ids, targetCid) => {
            void id;
            const [item] = dirs["10"].splice(0, 1);
            dirs[targetCid].push({ ...item, folderId: targetCid });
            ac.abort();
            return { success: true, moved: ids.length };
        });
        const res = await executeMoveWithVerify(
            [
                { itemId: "s1", name: "A.mp4", isFolder: false, sourceFolderId: "10", targetFolderId: "20" },
                { itemId: "s2", name: "B.mp4", isFolder: false, sourceFolderId: "10", targetFolderId: "20" },
            ],
            { offline, accountId: "u1", signal: ac.signal, sleep: async () => {} },
        );
        expect(res.succeeded.map((x) => x.itemId)).toEqual(["s1"]);
        expect(res.stoppedReason).toBe("aborted");
        expect(offline.moveItems).toHaveBeenCalledTimes(1);
    });
});

describe("smart-actor-archive-dialog: 偏好双 fail-closed、分级预览、中止与防切号", () => {
    it("jhs_one115_smart_actor_prefs_v1 白名单过滤禁存隐私字段，且 version>1 / 损坏 JSON 读/写双 fail-closed", () => {
        const storage = createMemoryStorage();
        const saved = writeSmartActorPrefs(storage, {
            multiActorPolicy: "skip",
            unmatchedPolicy: "custom",
            targetDirPath: "/待归档",
            targetFolderId: "321",
            fileId: "SECRET_FID",
            videoId: "SECRET_VID",
            pickCode: "SECRET_PC",
            fileNames: ["a.mp4"],
            directUrl: "https://example.com/secret",
            cookie: "UID=secret",
        });
        expect(saved.ok).toBe(true);
        expect(storage.store.get(ONE115_SMART_ACTOR_PREFS_KEY)).toEqual({
            version: 1,
            multiActorPolicy: "skip",
            unmatchedPolicy: "pending",
            targetDirPath: "/待归档",
            targetFolderId: "321",
        });

        const futureRecord = { version: 2, multiActorPolicy: "first" };
        const futureStorage = createMemoryStorage({ [ONE115_SMART_ACTOR_PREFS_KEY]: futureRecord });
        expect(readSmartActorPrefs(futureStorage).readonlyLocked).toBe(true);
        expect(writeSmartActorPrefs(futureStorage, { multiActorPolicy: "skip" })).toEqual({ ok: false, reason: "readonly-locked" });
        expect(futureStorage.store.get(ONE115_SMART_ACTOR_PREFS_KEY)).toBe(futureRecord);

        const noVerRecord = { multiActorPolicy: "first" };
        const noVerStorage = createMemoryStorage({ [ONE115_SMART_ACTOR_PREFS_KEY]: noVerRecord });
        expect(readSmartActorPrefs(noVerStorage).readonlyLocked).toBe(true);
        expect(writeSmartActorPrefs(noVerStorage, { unmatchedPolicy: "pending" }).ok).toBe(false);
        expect(noVerStorage.store.get(ONE115_SMART_ACTOR_PREFS_KEY)).toBe(noVerRecord);

        const corruptStorage = createMemoryStorage({ [ONE115_SMART_ACTOR_PREFS_KEY]: "{broken" });
        expect(readSmartActorPrefs(corruptStorage).readonlyLocked).toBe(true);
        expect(writeSmartActorPrefs(corruptStorage, { targetFolderId: "123" }).ok).toBe(false);
        expect(corruptStorage.store.get(ONE115_SMART_ACTOR_PREFS_KEY)).toBe("{broken");
    });

    it("兼容跨 realm 偏好对象并拒收 Date / Map / RegExp 非纯对象", () => {
        const serialized = new Map();
        const storage = {
            getValue: vi.fn((key, fallback) => {
                if (!serialized.has(key)) return fallback;
                return vm.runInNewContext(`(${serialized.get(key)})`);
            }),
            setValue: vi.fn((key, value) => {
                serialized.set(key, JSON.stringify(value));
            }),
        };
        const foreignPatch = vm.runInNewContext('({ multiActorPolicy: "skip", unmatchedPolicy: "custom", targetDirPath: "/归档", targetFolderId: "789" })');
        expect(writeSmartActorPrefs(storage, foreignPatch).ok).toBe(true);

        const loaded = readSmartActorPrefs(storage);
        expect(loaded.readonlyLocked).toBe(false);
        expect(loaded.prefs).toEqual({
            version: 1,
            multiActorPolicy: "skip",
            unmatchedPolicy: "pending",
            targetDirPath: "/归档",
            targetFolderId: "789",
        });

        for (const nonPlain of [
            Object.assign(new Date(), { version: 1, multiActorPolicy: "skip" }),
            Object.assign(new Map(), { version: 1, multiActorPolicy: "skip" }),
            Object.assign(/abc/, { version: 1, multiActorPolicy: "skip" }),
        ]) {
            const badStorage = createMemoryStorage({ [ONE115_SMART_ACTOR_PREFS_KEY]: nonPlain });
            expect(readSmartActorPrefs(badStorage).readonlyLocked).toBe(true);
            expect(writeSmartActorPrefs(badStorage, { multiActorPolicy: "first" })).toEqual({ ok: false, reason: "readonly-locked" });
            expect(badStorage.store.get(ONE115_SMART_ACTOR_PREFS_KEY)).toBe(nonPlain);
        }

        // Passing non-plain objects as partial patch must be ignored without altering saved prefs
        for (const nonPlain of [Object.assign(new Date(), { multiActorPolicy: "manual" }), Object.assign(new Map(), { multiActorPolicy: "manual" }), Object.assign(/abc/, { multiActorPolicy: "manual" })]) {
            const res = writeSmartActorPrefs(storage, /** @type {any} */ (nonPlain));
            expect(res.ok).toBe(true);
            expect(res.prefs?.multiActorPolicy).toBe("skip");
        }
    });

    it("正确区分强匹配 >=88 / 弱匹配 >=70 && <88 / 未匹配 <70", () => {
        expect(classifyActorMatchTier({ candidates: [{ score: 88 }], strong: true })).toBe("strong");
        expect(classifyActorMatchTier({ candidates: [{ score: 100 }], strong: true })).toBe("strong");
        expect(classifyActorMatchTier({ candidates: [{ score: 74 }], strong: false })).toBe("weak");
        expect(classifyActorMatchTier({ candidates: [{ score: 70 }], strong: false })).toBe("weak");
        expect(classifyActorMatchTier({ candidates: [{ score: 58 }], strong: false })).toBe("unmatched");
        expect(classifyActorMatchTier({ candidates: [], strong: false })).toBe("unmatched");
    });

    it("逐行复选框跳过、遇切号立即停止并支持人工「重试未完成项」", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const storage = createMemoryStorage();
        let shouldFailSecond = true;
        let switchAccountOnRetry = false;
        const dirs = {
            "10": [
                { fileId: "a1", folderId: "10", name: "SSIS-101.mp4", isFolder: false },
                { fileId: "a2", folderId: "10", name: "SSIS-102.mp4", isFolder: false },
                { fileId: "a3", folderId: "10", name: "SSIS-103.mp4", isFolder: false },
            ],
            "500": [],
            "600": [],
        };
        const offline = createOfflineStub("acct-a", dirs, async (integrationId, ids, targetCid) => {
            void integrationId;
            if (switchAccountOnRetry) {
                throw Object.assign(new Error("账号已切换"), { code: "SUBMISSION_ACCOUNT_CHANGED" });
            }
            if (shouldFailSecond && ids.includes("a3")) {
                throw Object.assign(new Error("bad target"), { code: "UNSUPPORTED" });
            }
            for (const id of ids) {
                const idx = dirs["10"].findIndex((x) => x.fileId === id);
                if (idx >= 0) {
                    const [m] = dirs["10"].splice(idx, 1);
                    dirs[targetCid].push({ ...m, folderId: targetCid });
                }
            }
            return { success: true, moved: ids.length };
        });
        const actorFolders = {
            matchActors: vi.fn(async (actors) => {
                if (actors[0] === "强匹配演员") {
                    return { status: "matched", strong: true, matchedActor: "强匹配演员", candidates: [{ folderId: "500", name: "强匹配演员", path: "/演员/强匹配演员", score: 100 }] };
                }
                if (actors[0] === "弱匹配演员") {
                    return { status: "matched", strong: false, matchedActor: "弱匹配演员", candidates: [{ folderId: "600", name: "弱匹配演员", path: "/演员/弱匹配演员", score: 74 }] };
                }
                return { status: "empty", strong: false, matchedActor: "", candidates: [] };
            }),
        };
        const metaResolver = vi.fn(async (code) => {
            if (code === "SSIS-101") return { actors: ["强匹配演员"] };
            if (code === "SSIS-102") return { actors: ["弱匹配演员"] };
            if (code === "SSIS-103") return { actors: ["强匹配演员"] };
            return { actors: [] };
        });

        const handle = await open115SmartActorArchiveDialog({
            document: dom.window.document,
            offline,
            actorFolders,
            storage,
            metaResolver,
            accountId: "acct-a",
            sleep: async () => {},
            items: [
                { id: "a1", fileId: "a1", folderId: "10", isFolder: false, name: "SSIS-101.mp4", parentFolderId: "10" },
                { id: "a2", fileId: "a2", folderId: "10", isFolder: false, name: "SSIS-102.mp4", parentFolderId: "10" },
                { id: "a3", fileId: "a3", folderId: "10", isFolder: false, name: "SSIS-103.mp4", parentFolderId: "10" },
            ],
        });
        cleanups.push(() => handle.close());

        const cb1 = /** @type {HTMLInputElement} */ (handle.root.querySelector('[data-jhs-archive-check="a1"]'));
        const cb2 = /** @type {HTMLInputElement} */ (handle.root.querySelector('[data-jhs-archive-check="a2"]'));
        const cb3 = /** @type {HTMLInputElement} */ (handle.root.querySelector('[data-jhs-archive-check="a3"]'));
        expect(cb1.checked).toBe(true);
        expect(cb2.checked).toBe(false);
        expect(cb3.checked).toBe(true);

        cb1.checked = false;
        cb1.dispatchEvent(new dom.window.Event("change"));

        const firstRun = await handle.runExecution();
        expect(firstRun.succeeded).toHaveLength(0);
        expect(firstRun.failed.map((f) => f.itemId)).toEqual(["a3"]);

        shouldFailSecond = false;
        const retryBtn = /** @type {HTMLButtonElement} */ (handle.root.querySelector("[data-jhs-archive-retry]"));
        expect(retryBtn.hidden).toBe(false);
        const retryRun = await handle.retryFailed();
        expect(retryRun.succeeded.map((s) => s.itemId)).toEqual(["a3"]);
        expect(retryBtn.hidden).toBe(true);

        cb1.checked = true;
        cb1.dispatchEvent(new dom.window.Event("change"));
        switchAccountOnRetry = true;
        const accountRun = await handle.runExecution();
        expect(accountRun.stoppedReason).toBe("account-changed");
        expect(handle.root.textContent).toContain("账号已切换");
    });

    it("零 innerHTML XSS 防护与幂等样式注入", () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const doc = dom.window.document;

        expect(ONE115_WEB_TEMPLATE_ORG_STYLES.length).toBeGreaterThan(0);
        expect(ONE115_WEB_SMART_ARCHIVE_STYLES.length).toBeGreaterThan(0);
        ensureOne115TemplateOrgStyles(doc);
        ensureOne115TemplateOrgStyles(doc);
        ensureOne115SmartArchiveStyles(doc);
        ensureOne115SmartArchiveStyles(doc);
        expect(doc.querySelectorAll(`#${ONE115_WEB_TEMPLATE_ORG_STYLE_ID}`).length).toBe(1);
        expect(doc.querySelectorAll(`#${ONE115_WEB_SMART_ARCHIVE_STYLE_ID}`).length).toBe(1);

        const storage = createMemoryStorage();
        const bridge = new One115WebSettingsBridge({ storage });
        const xssName = '<img src=x onerror="window.__xss=1">ABC-999.mp4';
        const orgHandle = open115TemplateOrganizeDialog({
            document: doc,
            offline: createOfflineStub("1", { "10": [] }),
            settingsBridge: bridge,
            items: [{ id: "x1", fileId: "x1", folderId: "10", isFolder: false, name: xssName, parentFolderId: "10" }],
        });
        cleanups.push(() => orgHandle.close());
        expect(orgHandle.root.querySelector("img")).toBeNull();
        expect(orgHandle.root.textContent).toContain(xssName);
    });
});

describe("organize and archive edge-case regressions", () => {
    it("strip 遇到 truncated 或 cleanupBlocked 树必须回退，执行时外壳夹非空绝不删夹", async () => {
        // cleanupBlocked 树（只有垃圾没有保留项）必须回退
        const blockedPlan = planTemplateOrganize([
            {
                id: "b1",
                fileId: "",
                folderId: "b1",
                isFolder: true,
                name: "junk-only",
                parentFolderId: "10",
                tree: {
                    folderId: "b1",
                    name: "junk-only",
                    isFolder: true,
                    entries: [{ fileId: "j1", name: "promo.txt", isFolder: false, size: 100 }],
                },
            },
        ], { order: ["strip", "code", "original"] });
        expect(blockedPlan[0].mode).toBe("original");
        expect(blockedPlan[0].fallbackFrom).toBe("strip");
        expect(blockedPlan[0].sourceLabel).toBe("回退到 原位置");

        // truncated 树（子目录超深度上限）必须拒绝 strip 并回退
        const truncatedPlan = planTemplateOrganize([
            {
                id: "t1",
                fileId: "",
                folderId: "t1",
                isFolder: true,
                name: "ABC-777",
                parentFolderId: "10",
                tree: {
                    folderId: "t1",
                    name: "ABC-777",
                    isFolder: true,
                    entries: [
                        {
                            folderId: "d1",
                            name: "d1",
                            isFolder: true,
                            entries: [
                                {
                                    folderId: "d2",
                                    name: "d2",
                                    isFolder: true,
                                    entries: [
                                        {
                                            folderId: "d3",
                                            name: "d3",
                                            isFolder: true,
                                            entries: [
                                                {
                                                    folderId: "d4",
                                                    name: "d4",
                                                    isFolder: true,
                                                    entries: [
                                                        {
                                                            folderId: "d5",
                                                            name: "d5",
                                                            isFolder: true,
                                                            entries: [{ fileId: "v5", name: "ABC-777.mp4", isFolder: false, size: 2048 * 1024 * 1024 }],
                                                        },
                                                    ],
                                                },
                                            ],
                                        },
                                    ],
                                },
                            ],
                        },
                    ],
                },
            },
        ], { order: ["strip", "code", "original"], verified: true });
        expect(truncatedPlan[0].mode).toBe("code");
        expect(truncatedPlan[0].fallbackFrom).toBe("strip");
        expect(truncatedPlan[0].sourceLabel).toBe("回退到 按番号建夹");

        // 执行阶段：外壳夹移动后仍有残留文件 -> 必须保留外壳夹绝不调用 deleteFiles([202])
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const storage = createMemoryStorage();
        const bridge = new One115WebSettingsBridge({ storage });
        bridge.patchWritable({ oneOneFiveOrgOrder: ["strip", "original", "code", "actor", "custom"] });
        const dirs = {
            "10": [{ fileId: "", folderId: "202", name: "ABC-456-shell", isFolder: true }],
            "202": [
                { fileId: "2021", folderId: "202", name: "ABC-456.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                { fileId: "9999", folderId: "202", name: "concurrent-new.mp4", isFolder: false, size: 900 * 1024 * 1024 },
            ],
        };
        const offline = createOfflineStub("acct-1", dirs);
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{
                id: "202",
                fileId: "",
                folderId: "202",
                isFolder: true,
                name: "ABC-456-shell",
                parentFolderId: "10",
                tree: {
                    folderId: "202",
                    name: "ABC-456-shell",
                    isFolder: true,
                    entries: [
                        { fileId: "2021", name: "ABC-456.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                    ],
                },
            }],
        });
        cleanups.push(() => handle.close());
        const res = await handle.runExecution();
        expect(offline.listDirectory).toHaveBeenCalledWith("one115", "202", expect.anything());
        const deletedIds = offline.deleteFiles.mock.calls.flatMap((call) => call[1]);
        expect(deletedIds).not.toContain("202");
        expect(res.failed).toHaveLength(1);
    });

    it("custom 模式桥内已有 oneOneFiveOrgTargetDir 时先只读 ensureFolderPath 解析，缺失则报错", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const storage = createMemoryStorage();
        const bridge = new One115WebSettingsBridge({ storage });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["custom", "original", "code", "strip", "actor"],
            oneOneFiveOrgTargetDir: "/已配置目标",
        });
        const dirs = { "10": [{ fileId: "c1", folderId: "10", name: "ABC-101.mp4", isFolder: false }], "777": [] };
        const offline = {
            ...createOfflineStub("acct-1", dirs),
            ensureFolderPath: vi.fn(async () => ({ exists: true, folderId: "777", path: "/已配置目标", created: false })),
        };
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{ id: "c1", fileId: "c1", folderId: "10", isFolder: false, name: "ABC-101.mp4", parentFolderId: "10" }],
        });
        cleanups.push(() => handle.close());
        const okRes = await handle.runExecution();
        expect(offline.ensureFolderPath).toHaveBeenCalledWith(
            "one115",
            "/已配置目标",
            expect.objectContaining({ create: false, expectedAccountId: "acct-1" }),
        );
        expect(okRes.succeeded).toHaveLength(1);
        expect(offline.moveItems).toHaveBeenCalledWith("one115", ["c1"], "777", expect.anything());

        // 目录不存在时给出明确中文提示并保留失败可重试
        const offlineMissing = {
            ...createOfflineStub("acct-1", dirs),
            ensureFolderPath: vi.fn(async () => ({ exists: false, folderId: null, path: "/不存在", created: false })),
        };
        const bridge2 = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        bridge2.patchWritable({
            oneOneFiveOrgOrder: ["custom", "original", "code", "strip", "actor"],
            oneOneFiveOrgTargetDir: "/不存在",
        });
        const h2 = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline: offlineMissing,
            settingsBridge: bridge2,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{ id: "c2", fileId: "c2", folderId: "10", isFolder: false, name: "ABC-102.mp4", parentFolderId: "10" }],
        });
        cleanups.push(() => h2.close());
        const failRes = await h2.runExecution();
        expect(failRes.failed).toHaveLength(1);
        expect(failRes.failed[0].error).toContain("未找到已配置的自定义目录");
    });

    it("目标目录超过 1000 项分页截断或后轮目标读失败时严禁自动补试", async () => {
        // 截断场景：10 页每页返回 hasMore=true
        const offlineTrunc = createOfflineStub("u1", {}, async () => {
            throw Object.assign(new Error("timeout"), { code: "TIMEOUT" });
        });
        offlineTrunc.listDirectory = vi.fn(async (integrationId, folderId, opts = {}) => {
            void integrationId;
            if (String(folderId) === "10") {
                return { items: [{ fileId: "f1", folderId: "10", isFolder: false }], hasMore: false, nextOffset: 1 };
            }
            const start = Number(opts.offset || 0);
            const items = Array.from({ length: 100 }, (_, i) => ({ fileId: `other-${start + i}`, folderId: "20", isFolder: false }));
            return { items, hasMore: true, nextOffset: start + 100 };
        });
        const r1 = await executeMoveWithVerify(
            [{ itemId: "f1", name: "F1.mp4", isFolder: false, sourceFolderId: "10", targetFolderId: "20" }],
            { offline: offlineTrunc, accountId: "u1", sleep: async () => {} },
        );
        expect(offlineTrunc.moveItems).toHaveBeenCalledTimes(1);
        expect(r1.failed).toHaveLength(1);

        // 后轮目标目录读失败场景：第 1 轮未落地，第 2~4 轮目标读报错 -> 禁止依据陈旧 confirmedUnlanded 补试
        let dstCalls = 0;
        const offlineFlaky = createOfflineStub("u1", {}, async () => {
            throw Object.assign(new Error("network reset"), { code: "NETWORK_ERROR" });
        });
        offlineFlaky.listDirectory = vi.fn(async (integrationId, folderId) => {
            void integrationId;
            if (String(folderId) === "10") {
                return { items: [{ fileId: "f2", folderId: "10", isFolder: false }], hasMore: false, nextOffset: 1 };
            }
            dstCalls += 1;
            if (dstCalls === 1) return { items: [], hasMore: false, nextOffset: 0 };
            throw Object.assign(new Error("dst read failed"), { code: "NETWORK_ERROR" });
        });
        const r2 = await executeMoveWithVerify(
            [{ itemId: "f2", name: "F2.mp4", isFolder: false, sourceFolderId: "10", targetFolderId: "20" }],
            { offline: offlineFlaky, accountId: "u1", sleep: async () => {} },
        );
        expect(offlineFlaky.moveItems).toHaveBeenCalledTimes(1);
        expect(r2.failed).toHaveLength(1);
    });

    it("文件夹缺 parentFolderId 时两弹窗均使用 currentFolderId 作为源目录回查", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const storage = createMemoryStorage();
        const bridge = new One115WebSettingsBridge({ storage });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["actor", "original", "code", "strip", "custom"],
            enable115OrgActorDetect: true,
        });
        const dirs = { "10": [{ fileId: "", folderId: "888", name: "SSIS-002", isFolder: true }], "555": [] };
        const offline = createOfflineStub("u1", dirs, async () => {
            const [moved] = dirs["10"].splice(0, 1);
            dirs["555"].push(moved);
            throw Object.assign(new Error("timeout"), { code: "TIMEOUT" });
        });
        const torgHandle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "u1",
            currentFolderId: "10",
            sleep: async () => {},
            actorMatchesByItemId: {
                "888": { strong: true, matchedActor: "某演员", candidates: [{ folderId: "555", name: "某演员", path: "/某演员", score: 100 }] },
            },
            items: [{ fileId: "", folderId: "888", name: "SSIS-002", isFolder: true }],
        });
        cleanups.push(() => torgHandle.close());
        const tRes = await torgHandle.runExecution();
        expect(tRes.succeeded).toHaveLength(1);
        expect(offline.listDirectory).toHaveBeenCalledWith("one115", "10", expect.anything());
        expect(offline.listDirectory).not.toHaveBeenCalledWith("one115", "888", expect.anything());

        // 智能演员归档同理
        const dirs2 = { "10": [{ fileId: "", folderId: "889", name: "SSIS-003", isFolder: true }], "556": [] };
        const offline2 = createOfflineStub("u1", dirs2, async () => {
            const [moved] = dirs2["10"].splice(0, 1);
            dirs2["556"].push(moved);
            throw Object.assign(new Error("timeout"), { code: "TIMEOUT" });
        });
        const actorFolders = {
            matchActors: vi.fn(async () => ({
                status: "matched",
                strong: true,
                matchedActor: "演员乙",
                candidates: [{ folderId: "556", name: "演员乙", path: "/演员乙", score: 100, ancestorIds: [] }],
            })),
        };
        const sHandle = await open115SmartActorArchiveDialog({
            document: dom.window.document,
            offline: offline2,
            actorFolders,
            storage: createMemoryStorage(),
            accountId: "u1",
            currentFolderId: "10",
            sleep: async () => {},
            metaResolver: async () => ({ actors: ["演员乙"] }),
            items: [{ fileId: "", folderId: "889", name: "SSIS-003", isFolder: true }],
        });
        cleanups.push(() => sHandle.close());
        const sRes = await sHandle.runExecution();
        expect(sRes.succeeded).toHaveLength(1);
        expect(offline2.listDirectory).toHaveBeenCalledWith("one115", "10", expect.anything());
        expect(offline2.listDirectory).not.toHaveBeenCalledWith("one115", "889", expect.anything());
    });

    it("优先走 styles.register 注册器，纯 DOM 回退使用引用计数防双作用域误删", () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const doc = dom.window.document;
        const stylesRegistrar = { register: vi.fn() };
        const h1 = open115TemplateOrganizeDialog({
            document: doc,
            offline: createOfflineStub("u1", { "10": [] }),
            styles: stylesRegistrar,
            items: [],
        });
        cleanups.push(() => h1.close());
        expect(stylesRegistrar.register).toHaveBeenCalledWith(ONE115_WEB_TEMPLATE_ORG_STYLE_ID, ONE115_WEB_TEMPLATE_ORG_STYLES);

        // 纯 DOM 双作用域引用计数：先关一个不能拆掉第二个的 <style>
        const c1 = ensureOne115TemplateOrgStyles(doc);
        const c2 = ensureOne115TemplateOrgStyles(doc);
        expect(doc.querySelectorAll(`#${ONE115_WEB_TEMPLATE_ORG_STYLE_ID}`).length).toBe(1);
        c1();
        expect(doc.querySelectorAll(`#${ONE115_WEB_TEMPLATE_ORG_STYLE_ID}`).length).toBe(1);
        c2();
        expect(doc.querySelectorAll(`#${ONE115_WEB_TEMPLATE_ORG_STYLE_ID}`).length).toBe(0);

        const s1 = ensureOne115SmartArchiveStyles(doc);
        const s2 = ensureOne115SmartArchiveStyles(doc);
        expect(doc.querySelectorAll(`#${ONE115_WEB_SMART_ARCHIVE_STYLE_ID}`).length).toBe(1);
        s1();
        expect(doc.querySelectorAll(`#${ONE115_WEB_SMART_ARCHIVE_STYLE_ID}`).length).toBe(1);
        s2();
        expect(doc.querySelectorAll(`#${ONE115_WEB_SMART_ARCHIVE_STYLE_ID}`).length).toBe(0);
    });

    it("可选补刮在 actor/custom 传 isSharedDir:true 与 movieRef，文件夹仅传真实视频名", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["actor", "original", "code", "strip", "custom"],
            enable115OrgActorDetect: true,
        });
        const dirs = {
            "10": [{ fileId: "", folderId: "300", name: "SSIS-001", isFolder: true }],
            "300": [{ fileId: "3001", folderId: "300", name: "SSIS-001-real.mp4", isFolder: false }],
            "555": [],
        };
        const offline = createOfflineStub("acct-1", dirs);
        const scrape = { scrapeTarget: vi.fn(async () => ({ ok: true })) };
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            scrape,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            actorMatchesByItemId: {
                "300": { strong: true, matchedActor: "三上悠亚", candidates: [{ folderId: "555", name: "三上悠亚", path: "/演员/三上悠亚", score: 100 }] },
            },
            items: [{
                fileId: "",
                folderId: "300",
                name: "SSIS-001",
                isFolder: true,
                parentFolderId: "10",
                meta: { movieId: "m-1", url: "https://javdb.example/v/m-1" },
            }],
        });
        cleanups.push(() => handle.close());
        const scrapeCheckbox = /** @type {HTMLInputElement} */ (handle.root.querySelector("[data-jhs-org-enable-scrape]"));
        scrapeCheckbox.checked = true;
        scrapeCheckbox.dispatchEvent(new dom.window.Event("change"));
        await handle.runExecution();

        expect(scrape.scrapeTarget).toHaveBeenCalledTimes(1);
        expect(scrape.scrapeTarget).toHaveBeenCalledWith(expect.objectContaining({
            isSharedDir: true,
            movieRef: { carNum: "SSIS-001", movieId: "m-1", url: "https://javdb.example/v/m-1" },
            videoNames: ["SSIS-001-real.mp4"],
        }));
    });

    it("matchActors 告警与参数透传、下拉往返联动、非法 ID 保留、抛错清理样式", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const doc = dom.window.document;

        // 非法 targetFolderId 保留既有合法值
        const prefStorage = createMemoryStorage();
        writeSmartActorPrefs(prefStorage, { targetFolderId: "12345", targetDirPath: "/演员" });
        const kept = writeSmartActorPrefs(prefStorage, { targetFolderId: "bad-id" });
        expect(kept.ok).toBe(true);
        expect(readSmartActorPrefs(prefStorage).prefs.targetFolderId).toBe("12345");

        // buildRows 抛错清理样式
        const badActors = { matchActors: vi.fn(async () => ({ status: "empty", candidates: [] })) };
        await expect(open115SmartActorArchiveDialog({
            document: doc,
            offline: createOfflineStub("u1", {}),
            actorFolders: badActors,
            metaResolver: async () => { throw Object.assign(new Error("账号已切换"), { code: "SUBMISSION_ACCOUNT_CHANGED" }); },
            items: [{ fileId: "x1", folderId: "10", name: "SSIS-888.mp4", isFolder: false }],
        })).rejects.toThrow("账号已切换");
        expect(doc.querySelectorAll(`#${ONE115_WEB_SMART_ARCHIVE_STYLE_ID}`).length).toBe(0);

        // matchActors 返回 status:"error" 时顶部展示告警并透传 rootPath / aliasesText
        const errActors = {
            matchActors: vi.fn(async () => ({
                status: "error",
                strong: false,
                matchedActor: "",
                candidates: [],
                error: "115 账号已切换，已中止演员目录匹配",
            })),
        };
        const errHandle = await open115SmartActorArchiveDialog({
            document: doc,
            offline: createOfflineStub("u1", {}),
            actorFolders: errActors,
            rootPath: "/女优",
            aliasesText: "A=B",
            items: [{ fileId: "e1", folderId: "10", name: "SSIS-777.mp4", isFolder: false, actors: ["A"] }],
        });
        cleanups.push(() => errHandle.close());
        expect(errActors.matchActors).toHaveBeenCalledWith(["A"], expect.objectContaining({ rootPath: "/女优", aliasesText: "A=B" }));
        expect(errHandle.root.textContent).toContain("账号已切换");

        // 下拉往返联动与 skip 态选目录不强覆写未匹配行
        const actorFolders2 = {
            matchActors: vi.fn(async () => ({
                status: "matched",
                strong: true,
                matchedActor: "演员甲",
                candidates: [{ folderId: "500", name: "演员甲", path: "/演员甲", score: 100 }],
            })),
        };
        const sHandle = await open115SmartActorArchiveDialog({
            document: doc,
            offline: createOfflineStub("u1", { "10": [] }),
            actorFolders: actorFolders2,
            storage: createMemoryStorage(),
            openFolderPicker: vi.fn(async () => ({
                folderId: "999",
                name: "手选",
                path: "/手选",
                trail: [{ cid: "999", name: "手选" }],
            })),
            items: [
                { fileId: "m1", folderId: "10", name: "SSIS-201.mp4", isFolder: false, actors: ["演员甲", "演员乙"] },
                { fileId: "u1", folderId: "10", name: "NO-MATCH.mp4", isFolder: false, actors: [] },
            ],
        });
        cleanups.push(() => sHandle.close());
        const multiSel = /** @type {HTMLSelectElement} */ (sHandle.root.querySelector("[data-jhs-archive-multi-policy]"));
        const unmatchedSel = /** @type {HTMLSelectElement} */ (sHandle.root.querySelector("[data-jhs-archive-unmatched-policy]"));
        multiSel.value = "skip";
        multiSel.dispatchEvent(new dom.window.Event("change"));
        expect(sHandle.getPlan().find((r) => r.itemId === "m1")?.checked).toBe(false);
        multiSel.value = "first";
        multiSel.dispatchEvent(new dom.window.Event("change"));
        expect(sHandle.getPlan().find((r) => r.itemId === "m1")?.checked).toBe(true);

        unmatchedSel.value = "skip";
        unmatchedSel.dispatchEvent(new dom.window.Event("change"));
        /** @type {HTMLButtonElement} */ (sHandle.root.querySelector("[data-jhs-archive-pick-dir]")).click();
        await flushMicrotasks();
        expect(sHandle.getPlan().find((r) => r.itemId === "u1")?.targetFolderId).toBe("");
        unmatchedSel.value = "pending";
        unmatchedSel.dispatchEvent(new dom.window.Event("change"));
        expect(sHandle.getPlan().find((r) => r.itemId === "u1")?.targetFolderId).toBe("999");
    });

    it("LOGIN_REQUIRED 识别为 auth-required，且执行后不重跑已成功项、close 单次关闭", async () => {
        expect(isAccountOrAuthError(Object.assign(new Error("login"), { code: "LOGIN_REQUIRED" }))).toBe("auth-required");

        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["actor", "original", "code", "strip", "custom"],
            enable115OrgActorDetect: true,
        });
        const dirs = { "10": [{ fileId: "ok1", folderId: "10", name: "SSIS-900.mp4", isFolder: false }], "555": [] };
        const offline = createOfflineStub("acct-1", dirs);
        const dialogMock = { open: vi.fn(() => 42), close: vi.fn() };
        const fakeJq = (el) => ({ jquery: "test", 0: el, closest: () => null });
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            dialog: dialogMock,
            jquery: fakeJq,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            actorMatchesByItemId: {
                ok1: { strong: true, matchedActor: "A", candidates: [{ folderId: "555", name: "A", path: "/A", score: 100 }] },
            },
            items: [{ id: "ok1", fileId: "ok1", folderId: "10", isFolder: false, name: "SSIS-900.mp4", parentFolderId: "10" }],
        });
        await handle.runExecution();
        expect(offline.moveItems).toHaveBeenCalledTimes(1);
        // 再次运行不应重跑已成功项
        await handle.runExecution();
        expect(offline.moveItems).toHaveBeenCalledTimes(1);

        handle.close();
        expect(dialogMock.close).toHaveBeenCalledTimes(1);
    });

    it("pre-mounts root hidden with type:1 for real Layer 1.0.9 and removes root on close in both dialogs", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        const offline = createOfflineStub("acct-1", { "10": [{ fileId: "f1", folderId: "10", name: "SSIS-001.mp4", isFolder: false }] });
        const fakeJq = (el) => ({ jquery: "test", 0: el, closest: () => null });

        /** @type {Array<{ opts: any, connectedAtOpen: boolean, displayAtOpen: string }>} */
        const orgOpens = [];
        const orgDialog = {
            open: vi.fn((opts) => {
                const el = opts.content?.[0] ?? opts.content;
                orgOpens.push({ opts, connectedAtOpen: Boolean(el?.isConnected), displayAtOpen: el?.style?.display || "" });
                opts.success?.(el, 101);
                return 101;
            }),
            close: vi.fn(),
        };
        const orgHandle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            dialog: orgDialog,
            jquery: fakeJq,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{ id: "f1", fileId: "f1", folderId: "10", isFolder: false, name: "SSIS-001.mp4", parentFolderId: "10" }],
        });
        expect(orgOpens).toHaveLength(1);
        expect(orgOpens[0].opts.type).toBe(1);
        expect(orgOpens[0].connectedAtOpen).toBe(true);
        expect(orgOpens[0].displayAtOpen).toBe("none");
        expect(orgHandle.root.style.display).toBe("");
        orgHandle.close();
        expect(orgHandle.root.isConnected).toBe(false);

        /** @type {Array<{ opts: any, connectedAtOpen: boolean, displayAtOpen: string }>} */
        const actorOpens = [];
        const actorDialog = {
            open: vi.fn((opts) => {
                const el = opts.content?.[0] ?? opts.content;
                actorOpens.push({ opts, connectedAtOpen: Boolean(el?.isConnected), displayAtOpen: el?.style?.display || "" });
                opts.success?.(el, 102);
                return 102;
            }),
            close: vi.fn(),
        };
        const actorHandle = await open115SmartActorArchiveDialog({
            document: dom.window.document,
            offline,
            actorFolders: { matchActors: async () => ({ ok: true, candidates: [] }) },
            settingsBridge: bridge,
            dialog: actorDialog,
            jquery: fakeJq,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{ id: "f1", fileId: "f1", folderId: "10", isFolder: false, name: "SSIS-001.mp4", parentFolderId: "10", actors: ["三上悠亚"] }],
        });
        expect(actorOpens).toHaveLength(1);
        expect(actorOpens[0].opts.type).toBe(1);
        expect(actorOpens[0].connectedAtOpen).toBe(true);
        expect(actorOpens[0].displayAtOpen).toBe("none");
        expect(actorHandle.root.style.display).toBe("");
        actorHandle.close();
        expect(actorHandle.root.isConnected).toBe(false);
    });

    it("cleans up pre-mounted root and skips dialog.close(null) when dialog.open returns null in both dialogs", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        const offline = createOfflineStub("acct-1", { "10": [{ fileId: "f1", folderId: "10", name: "SSIS-001.mp4", isFolder: false }] });
        const fakeJq = (el) => ({ jquery: "test", 0: el, closest: () => null });

        const orgDialog = { open: vi.fn(() => null), close: vi.fn() };
        const orgHandle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            dialog: orgDialog,
            jquery: fakeJq,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{ id: "f1", fileId: "f1", folderId: "10", isFolder: false, name: "SSIS-001.mp4", parentFolderId: "10" }],
        });
        expect(orgHandle.root.isConnected).toBe(false);
        orgHandle.close();
        expect(orgDialog.close).not.toHaveBeenCalled();

        const actorDialog = { open: vi.fn(() => null), close: vi.fn() };
        const actorHandle = await open115SmartActorArchiveDialog({
            document: dom.window.document,
            offline,
            actorFolders: { matchActors: async () => ({ ok: true, candidates: [] }) },
            settingsBridge: bridge,
            dialog: actorDialog,
            jquery: fakeJq,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{ id: "f1", fileId: "f1", folderId: "10", isFolder: false, name: "SSIS-001.mp4", parentFolderId: "10", actors: ["三上悠亚"] }],
        });
        expect(actorHandle.root.isConnected).toBe(false);
        actorHandle.close();
        expect(actorDialog.close).not.toHaveBeenCalled();
    });

    it("兼容迁移旧值 custom 为 pending 且不置 readonlyLocked，下拉仅保留两项", async () => {
        const legacyStorage = createMemoryStorage({
            [ONE115_SMART_ACTOR_PREFS_KEY]: {
                version: 1,
                multiActorPolicy: "first",
                unmatchedPolicy: "custom",
                targetDirPath: "/待整理",
                targetFolderId: "456",
            },
        });
        const loaded = readSmartActorPrefs(legacyStorage);
        expect(loaded.readonlyLocked).toBe(false);
        expect(loaded.prefs.unmatchedPolicy).toBe("pending");

        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const handle = await open115SmartActorArchiveDialog({
            document: dom.window.document,
            offline: createOfflineStub("acct-1", { "10": [] }),
            actorFolders: { matchActors: vi.fn(async () => ({ status: "empty", candidates: [] })) },
            storage: legacyStorage,
            accountId: "acct-1",
            items: [],
        });
        cleanups.push(() => handle.close());
        const opts = [...handle.root.querySelectorAll("[data-jhs-archive-unmatched-policy] option")].map((el) => ({
            value: /** @type {HTMLOptionElement} */ (el).value,
            text: el.textContent,
        }));
        expect(opts).toEqual([
            { value: "pending", text: "移至指定目录" },
            { value: "skip", text: "跳过" },
        ]);
        expect(handle.root.querySelector(".jhs-115-sarch__title")).toBeNull();
    });

    it("evaluateRootFolder 三态（SUBMISSION_ACCOUNT_CHANGED / AUTH_REQUIRED / AbortError）拒开弹窗并清理样式", async () => {
        const fatalErrors = [
            Object.assign(new Error("账号已切换"), { code: "SUBMISSION_ACCOUNT_CHANGED" }),
            Object.assign(new Error("需要登录"), { code: "AUTH_REQUIRED" }),
            Object.assign(new Error("aborted"), { name: "AbortError", code: "ABORTED" }),
        ];
        for (const err of fatalErrors) {
            const scenarios = [
                {
                    name: "ensureFolderPath",
                    offline: {
                        ...createOfflineStub("acct-1", {}),
                        ensureFolderPath: vi.fn(async () => { throw err; }),
                    },
                    actorFolders: { matchActors: vi.fn(async () => ({ status: "empty", candidates: [] })) },
                    defaultDownloadFolderId: "",
                },
                {
                    name: "dlMeta.resolveFolderMeta",
                    offline: {
                        ...createOfflineStub("acct-1", {}),
                        ensureFolderPath: vi.fn(async () => ({ exists: true, folderId: "200", path: "/演员库" })),
                    },
                    actorFolders: {
                        matchActors: vi.fn(async () => ({ status: "empty", candidates: [] })),
                        resolveFolderMeta: vi.fn(async (fid) => {
                            if (String(fid) === "888") throw err;
                            return { path: "/演员库", ancestorIds: [], hasValidBreadcrumbs: true };
                        }),
                    },
                    defaultDownloadFolderId: "888",
                },
                {
                    name: "dlMeta.listDirectory",
                    offline: {
                        ...createOfflineStub("acct-1", {}),
                        ensureFolderPath: vi.fn(async () => ({ exists: true, folderId: "200", path: "/演员库" })),
                        listDirectory: vi.fn(async (_id, fid) => {
                            if (String(fid) === "888") throw err;
                            return { items: [], hasMore: false, nextOffset: 0, path: "/演员库", breadcrumbs: [{ folderId: "200", name: "演员库" }] };
                        }),
                    },
                    actorFolders: { matchActors: vi.fn(async () => ({ status: "empty", candidates: [] })) },
                    defaultDownloadFolderId: "888",
                },
                {
                    name: "rootMeta.resolveFolderMeta",
                    offline: {
                        ...createOfflineStub("acct-1", {}),
                        ensureFolderPath: vi.fn(async () => ({ exists: true, folderId: "200", path: "/演员库" })),
                    },
                    actorFolders: {
                        matchActors: vi.fn(async () => ({ status: "empty", candidates: [] })),
                        resolveFolderMeta: vi.fn(async (fid) => {
                            if (String(fid) === "200") throw err;
                            return { path: "/下载", ancestorIds: [], hasValidBreadcrumbs: true };
                        }),
                    },
                    defaultDownloadFolderId: "",
                },
                {
                    name: "rootMeta.listDirectory",
                    offline: {
                        ...createOfflineStub("acct-1", {}),
                        ensureFolderPath: vi.fn(async () => ({ exists: true, folderId: "200", path: "/演员库" })),
                        listDirectory: vi.fn(async (_id, fid) => {
                            if (String(fid) === "200") throw err;
                            return { items: [], hasMore: false, nextOffset: 0, path: "/下载", breadcrumbs: [{ folderId: "888", name: "下载" }] };
                        }),
                    },
                    actorFolders: { matchActors: vi.fn(async () => ({ status: "empty", candidates: [] })) },
                    defaultDownloadFolderId: "",
                },
            ];
            for (const s of scenarios) {
                const dom = createTestDom();
                cleanups.push(() => dom.window.close());
                const doc = dom.window.document;
                await expect(open115SmartActorArchiveDialog({
                    document: doc,
                    offline: s.offline,
                    actorFolders: s.actorFolders,
                    accountId: "acct-1",
                    defaultDownloadFolderId: s.defaultDownloadFolderId,
                    rootPath: "/演员库",
                    items: [],
                }), `${s.name} / ${err.code}`).rejects.toThrow();
                expect(doc.querySelectorAll(`#${ONE115_WEB_SMART_ARCHIVE_STYLE_ID}`).length, `${s.name} style cleanup`).toBe(0);
                expect(doc.querySelector(".jhs-115-sarch"), `${s.name} root absent`).toBeNull();
            }
        }
    });

    it("ensureFolderPath 缺方法或抛非鉴权错均降级为 rootUnverified 而非 root-missing", async () => {
        // 缺 ensureFolderPath
        const dom1 = createTestDom();
        cleanups.push(() => dom1.window.close());
        const h1 = await open115SmartActorArchiveDialog({
            document: dom1.window.document,
            offline: createOfflineStub("acct-1", {}),
            actorFolders: { matchActors: vi.fn(async () => ({ status: "empty", candidates: [] })) },
            accountId: "acct-1",
            rootPath: "/演员库",
            items: [],
        });
        cleanups.push(() => h1.close());
        const banners1 = h1.root.querySelector(".jhs-115-sarch__banners")?.textContent || "";
        expect(banners1).toContain("未能核验");
        expect(banners1).not.toContain("不存在");

        // 抛非鉴权错
        const dom2 = createTestDom();
        cleanups.push(() => dom2.window.close());
        const offline2 = {
            ...createOfflineStub("acct-1", {}),
            ensureFolderPath: vi.fn(async () => { throw Object.assign(new Error("timeout"), { code: "TIMEOUT" }); }),
        };
        const h2 = await open115SmartActorArchiveDialog({
            document: dom2.window.document,
            offline: offline2,
            actorFolders: { matchActors: vi.fn(async () => ({ status: "empty", candidates: [] })) },
            accountId: "acct-1",
            rootPath: "/演员库",
            items: [],
        });
        cleanups.push(() => h2.close());
        const banners2 = h2.root.querySelector(".jhs-115-sarch__banners")?.textContent || "";
        expect(banners2).toContain("未能核验");
        expect(banners2).not.toContain("不存在");
    });

    it("最小依赖（无 resolveFolderMeta）+ 生产 listDirectory 成功推导 defaultParent，且无演员+嵌套根+空下载目录同样核验", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const offline = {
            ...createOfflineStub("acct-1", { "200": [] }),
            ensureFolderPath: vi.fn(async () => ({ exists: true, folderId: "200", path: "/媒体/演员库" })),
            listDirectory: vi.fn(async (integrationId, folderId) => {
                void integrationId;
                if (String(folderId) === "200") {
                    return {
                        items: [],
                        hasMore: false,
                        nextOffset: 0,
                        path: "/媒体/演员库",
                        breadcrumbs: [
                            { folderId: "100", name: "媒体" },
                            { folderId: "200", name: "演员库" },
                        ],
                    };
                }
                return { items: [], hasMore: false, nextOffset: 0 };
            }),
        };
        const matchActors = vi.fn(async () => ({ status: "empty", candidates: [] }));
        const h = await open115SmartActorArchiveDialog({
            document: dom.window.document,
            offline,
            actorFolders: { matchActors },
            accountId: "acct-1",
            rootPath: "/媒体/演员库",
            defaultDownloadFolderId: "",
            items: [{ fileId: "f0", folderId: "10", name: "NO-ACTOR.mp4", isFolder: false, actors: [] }],
        });
        cleanups.push(() => h.close());
        expect(matchActors).not.toHaveBeenCalled();
        expect(offline.ensureFolderPath).toHaveBeenCalledWith(
            "one115",
            "/媒体/演员库",
            expect.objectContaining({ create: false, expectedAccountId: "acct-1" }),
        );
        expect(offline.listDirectory).toHaveBeenCalledWith("one115", "200", expect.objectContaining({ offset: 0, limit: 1 }));
        const banners = h.root.querySelector(".jhs-115-sarch__banners")?.textContent || "";
        expect(banners).not.toContain("未能核验");
        expect(banners).not.toContain("不存在");
        expect(banners).not.toContain("默认下载目录");
    });

    it("空 trail 且补查 listDirectory 失败时拒绝变更/回退 fail-closed，且当前目录子目录可选、选回自身拦截", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const storage = createMemoryStorage();
        const offline = {
            ...createOfflineStub("acct-1", { "10": [] }),
            listDirectory: vi.fn(async () => ({ items: [], hasMore: false, nextOffset: 0, breadcrumbs: [] })),
        };
        let pickResult = { folderId: "10", name: "当前目录", path: "/当前目录", trail: [{ cid: "10", name: "当前目录" }] };
        let capturedDisallow = /** @type {any[]} */ ([]);
        const h = await open115SmartActorArchiveDialog({
            document: dom.window.document,
            offline,
            actorFolders: { matchActors: vi.fn(async () => ({ status: "empty", candidates: [] })) },
            storage,
            accountId: "acct-1",
            currentFolderId: "10",
            defaultDownloadFolderId: "888",
            openFolderPicker: vi.fn(async (opts) => {
                capturedDisallow = [...(opts.disallowIds || [])];
                return pickResult;
            }),
            items: [{ fileId: "", folderId: "20", name: "SSIS-001", isFolder: true, actors: [] }],
        });
        cleanups.push(() => h.close());

        // 顶部选目录：disallowIds 不含 currentFolderId "10"，但含文件夹自身 "20" 与下载目录 "888"
        /** @type {HTMLButtonElement} */ (h.root.querySelector("[data-jhs-archive-pick-dir]")).click();
        await flushMicrotasks();
        expect(capturedDisallow).toContain("20");
        expect(capturedDisallow).toContain("888");
        expect(capturedDisallow).not.toContain("10");
        expect(h.root.textContent).toContain("不能移入当前目录");
        expect(readSmartActorPrefs(storage).prefs.targetFolderId).toBe("");

        // 空 trail 且补查失败 -> fail-closed 拒绝保存
        pickResult = { folderId: "999", name: "未核验", path: "/未核验", trail: [] };
        /** @type {HTMLButtonElement} */ (h.root.querySelector("[data-jhs-archive-pick-dir]")).click();
        await flushMicrotasks();
        expect(readSmartActorPrefs(storage).prefs.targetFolderId).toBe("");
        expect(h.root.textContent).toContain("祖先");

        // 选择当前目录的子目录（合法 trail 含 "10"）-> 允许保存
        pickResult = { folderId: "11", name: "子目录", path: "/当前目录/子目录", trail: [{ cid: "10", name: "当前目录" }, { cid: "11", name: "子目录" }] };
        /** @type {HTMLButtonElement} */ (h.root.querySelector("[data-jhs-archive-pick-dir]")).click();
        await flushMicrotasks();
        expect(readSmartActorPrefs(storage).prefs.targetFolderId).toBe("11");
        expect(storage.store.get(ONE115_SMART_ACTOR_PREFS_KEY)).not.toHaveProperty("targetDirAncestorIds");
    });

    it("文件 ID 不入排除集、8 类横幅纯数值不泄路径、点击前往主站设置调用 openInTab", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const openInTab = vi.fn();
        const matchActors = vi.fn(async () => ({
            status: "truncated",
            truncated: true,
            pathUnverified: true,
            filteredOut: { selfOrExcluded: 1, codeFolder: 2, downloadFolder: 1, unverified: 0, total: 4 },
            candidates: [],
        }));
        const h = await open115SmartActorArchiveDialog({
            document: dom.window.document,
            offline: createOfflineStub("acct-1", { "10": [] }),
            actorFolders: { matchActors },
            accountId: "acct-1",
            currentFolderId: "10",
            actorMatchEnabled: false,
            defaultDownloadFolderId: "888",
            rootPath: "",
            openInTab,
            mainSiteUrl: "https://javdb.com/",
            items: [
                { fileId: "file-999", folderId: "10", isFolder: false, name: "SSIS-500.mp4", actors: ["三上悠亚"] },
            ],
        });
        cleanups.push(() => h.close());
        expect(matchActors).toHaveBeenCalledWith(["三上悠亚"], expect.objectContaining({
            accountId: "acct-1",
            defaultDownloadFolderId: "888",
            excludeFolderIds: ["10"],
            excludeSubtreeRootIds: [],
            excludeCodeFolders: true,
            strictExclude: true,
            useWikiAliases: true,
        }));
        const banners = h.root.querySelector(".jhs-115-sarch__banners")?.textContent || "";
        expect(banners).toContain("未开启");
        expect(banners).toContain("未配置演员目录根路径");
        expect(banners).toContain("截断");
        expect(banners).toContain("未能核验");
        expect(banners).toContain("4");
        expect(banners).toContain("尚未选择目标目录");
        expect(banners).not.toContain("SSIS-500");

        /** @type {HTMLButtonElement} */ (h.root.querySelector("[data-jhs-archive-open-settings]")).click();
        expect(openInTab).toHaveBeenCalledWith("https://javdb.com/", expect.objectContaining({ active: true }));
    });

    it("默认勾选与状态文案覆盖未匹配单/多演员、无演员、跳过策略、无默认父目录、手选回退及强匹配多演员门控", async () => {
        // 未匹配单演员默认 checked=true；multiActorPolicy=skip 时未匹配多演员默认 checked=false 且禁用
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const storage = createMemoryStorage({
            [ONE115_SMART_ACTOR_PREFS_KEY]: {
                version: 1,
                multiActorPolicy: "skip",
                unmatchedPolicy: "pending",
                targetDirPath: "",
                targetFolderId: "",
            },
        });
        const actorFolders = {
            matchActors: vi.fn(async (actors) => {
                if (actors[0] === "强演员") {
                    return {
                        status: "matched",
                        strong: true,
                        matchedActor: "强演员",
                        candidates: [{ folderId: "500", name: "强演员", path: "/演员/强演员", score: 100, ancestorIds: [] }],
                    };
                }
                return { status: "empty", strong: false, matchedActor: "", candidates: [] };
            }),
        };
        const h = await open115SmartActorArchiveDialog({
            document: dom.window.document,
            offline: createOfflineStub("acct-1", { "10": [] }),
            actorFolders,
            storage,
            accountId: "acct-1",
            currentFolderId: "10",
            items: [
                { fileId: "s1", folderId: "10", isFolder: false, name: "SSIS-001.mp4", actors: ["单演员"] },
                { fileId: "m-un", folderId: "10", isFolder: false, name: "SSIS-002.mp4", actors: ["演员A", "演员B"] },
                { fileId: "no-act", folderId: "10", isFolder: false, name: "NO-ACT.mp4", actors: [] },
                { fileId: "m-strong", folderId: "10", isFolder: false, name: "SSIS-003.mp4", actors: ["强演员", "副演员"] },
            ],
        });
        cleanups.push(() => h.close());

        const cbSingle = /** @type {HTMLInputElement} */ (h.root.querySelector('[data-jhs-archive-check="s1"]'));
        const cbMultiUn = /** @type {HTMLInputElement} */ (h.root.querySelector('[data-jhs-archive-check="m-un"]'));
        const cbNoAct = /** @type {HTMLInputElement} */ (h.root.querySelector('[data-jhs-archive-check="no-act"]'));
        const cbMultiStrong = /** @type {HTMLInputElement} */ (h.root.querySelector('[data-jhs-archive-check="m-strong"]'));

        // 未匹配单演员默认勾选且可用，multiActorPolicy=skip 时未匹配多演员不勾选且禁用
        expect(cbSingle.checked).toBe(true);
        expect(cbSingle.disabled).toBe(false);
        expect(cbMultiUn.checked).toBe(false);
        expect(cbMultiUn.disabled).toBe(true);
        // 无演员未匹配行不勾选且禁用
        expect(cbNoAct.checked).toBe(false);
        expect(cbNoAct.disabled).toBe(true);
        // 强匹配多演员行在 skip 策略下默认不勾选
        expect(cbMultiStrong.checked).toBe(false);
        expect(h.getPlan().find((r) => r.itemId === "m-strong")?.statusText).toBe("多演员默认跳过，可勾选归档");

        // 强匹配多演员行在 manual 策略下默认不勾选
        const multiSel = /** @type {HTMLSelectElement} */ (h.root.querySelector("[data-jhs-archive-multi-policy]"));
        multiSel.value = "manual";
        multiSel.dispatchEvent(new dom.window.Event("change"));
        expect(h.getPlan().find((r) => r.itemId === "m-strong")?.checked).toBe(false);
        expect(h.getPlan().find((r) => r.itemId === "m-strong")?.statusText).toBe("多演员待人工勾选");

        // 强匹配多演员行在 first 策略下默认勾选
        multiSel.value = "first";
        multiSel.dispatchEvent(new dom.window.Event("change"));
        expect(h.getPlan().find((r) => r.itemId === "m-strong")?.checked).toBe(true);
        expect(h.getPlan().find((r) => r.itemId === "m-strong")?.statusText).toBe("待归档");

        // 手动点「回退未匹配」置 checked=false 且同步刷新第 4 分支未勾选文案
        /** @type {HTMLButtonElement} */ (h.root.querySelector('[data-jhs-archive-reset="m-strong"]')).click();
        const afterReset = h.getPlan().find((r) => r.itemId === "m-strong");
        expect(afterReset?.checked).toBe(false);
        expect(afterReset?.tier).toBe("unmatched");
        expect(afterReset?.manualOverride).toBe(false);
        expect(afterReset?.statusText).toBe("未匹配（未勾选），勾选后开始归档时询问新建演员目录");
        const mStrongRowStatus = h.root.querySelector('[data-jhs-archive-row="m-strong"] td:last-child')?.textContent || "";
        expect(mStrongRowStatus).toBe("未匹配（未勾选），勾选后开始归档时询问新建演员目录");

        // unmatchedPolicy=skip 下含演员未匹配行仍默认 checked=true、statusText 无矛盾、点取消零写入
        const unmatchedSel = /** @type {HTMLSelectElement} */ (h.root.querySelector("[data-jhs-archive-unmatched-policy]"));
        unmatchedSel.value = "skip";
        unmatchedSel.dispatchEvent(new dom.window.Event("change"));
        const singleAfterSkip = h.getPlan().find((r) => r.itemId === "s1");
        expect(singleAfterSkip?.checked).toBe(true);
        expect(singleAfterSkip?.statusText).toBe("未匹配（默认勾选），开始归档时询问新建或跳过");

        // defaultParent===null 点开始归档仍弹出建夹窗且提交禁至选父目录；取消零写入
        const runPromise = h.runExecution();
        await flushMicrotasks();
        const createDialog = dom.window.document.querySelector('[data-jhs-create-dialog="true"]');
        expect(createDialog).not.toBeNull();
        const confirmBtn = /** @type {HTMLButtonElement} */ (createDialog?.querySelector('[data-jhs-create-confirm="true"]'));
        expect(confirmBtn.disabled).toBe(true);
        /** @type {HTMLButtonElement} */ (createDialog?.querySelector('[data-jhs-create-cancel="true"]')).click();
        await runPromise;
        expect(h.getPlan().find((r) => r.itemId === "s1")?.checked).toBe(true);
        expect(h.root.textContent).toContain("已取消新建演员目录，未执行归档");
    });

    it("同批 A 行建夹失败 + B 行移动失败合并 lastFailedRows，重试 A 重进建夹窗、B 直走移动", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const dirs = {
            "10": [
                { fileId: "a1", folderId: "10", name: "SSIS-111.mp4", isFolder: false },
                { fileId: "b1", folderId: "10", name: "SSIS-222.mp4", isFolder: false },
            ],
            "200": [],
            "500": [],
        };
        let failCreate = true;
        let failMove = true;
        const offline = {
            ...createOfflineStub("acct-1", dirs, async (integrationId, ids, targetCid) => {
                void integrationId;
                if (failMove && ids.includes("b1")) {
                    throw Object.assign(new Error("move boom"), { code: "UNSUPPORTED" });
                }
                for (const id of ids) {
                    const idx = dirs["10"].findIndex((x) => x.fileId === id);
                    if (idx >= 0) {
                        const [m] = dirs["10"].splice(idx, 1);
                        dirs[targetCid] = dirs[targetCid] || [];
                        dirs[targetCid].push({ ...m, folderId: targetCid });
                    }
                }
                return { success: true, moved: ids.length };
            }),
            ensureFolderPath: vi.fn(async () => ({ exists: true, folderId: "200", path: "/演员库" })),
            listDirectory: vi.fn(async (integrationId, folderId) => {
                void integrationId;
                if (String(folderId) === "200") {
                    return { items: [...dirs["200"]], hasMore: false, nextOffset: dirs["200"].length, path: "/演员库", breadcrumbs: [{ folderId: "200", name: "演员库" }] };
                }
                return { items: [...(dirs[String(folderId)] || [])], hasMore: false, nextOffset: (dirs[String(folderId)] || []).length };
            }),
            createFolder: vi.fn(async (integrationId, name, parentFolderId) => {
                void integrationId;
                if (failCreate) throw Object.assign(new Error("create boom"), { code: "UNSUPPORTED" });
                const fid = "701";
                dirs[parentFolderId].push({ fileId: "", folderId: fid, name, isFolder: true });
                return { success: true, folderId: fid, name, parentFolderId };
            }),
        };
        const invalidateCache = vi.fn();
        const actorFolders = {
            invalidateCache,
            matchActors: vi.fn(async (actors) => {
                if (actors[0] === "已匹配B") {
                    return { status: "matched", strong: true, matchedActor: "已匹配B", candidates: [{ folderId: "500", name: "已匹配B", path: "/演员库/已匹配B", score: 100, ancestorIds: ["200"] }] };
                }
                return { status: "empty", strong: false, matchedActor: "", candidates: [] };
            }),
        };
        const h = await open115SmartActorArchiveDialog({
            document: dom.window.document,
            offline,
            actorFolders,
            storage: createMemoryStorage(),
            accountId: "acct-1",
            currentFolderId: "10",
            rootPath: "/演员库",
            sleep: async () => {},
            items: [
                { fileId: "a1", folderId: "10", isFolder: false, name: "SSIS-111.mp4", actors: ["缺失A"] },
                { fileId: "b1", folderId: "10", isFolder: false, name: "SSIS-222.mp4", actors: ["已匹配B"] },
            ],
        });
        cleanups.push(() => h.close());

        // 第 1 轮：A 建夹失败 + B 移动失败
        const run1 = h.runExecution();
        await flushMicrotasks();
        /** @type {HTMLButtonElement} */ (dom.window.document.querySelector('[data-jhs-create-confirm="true"]')).click();
        await run1;

        const retryBtn = /** @type {HTMLButtonElement} */ (h.root.querySelector("[data-jhs-archive-retry]"));
        expect(retryBtn.hidden).toBe(false);
        expect(h.getPlan().find((r) => r.itemId === "a1")?.checked).toBe(true);
        expect(h.getPlan().find((r) => r.itemId === "a1")?.manualOverride).toBeFalsy();

        // 第 2 轮重试：B 成功、A 仍建夹失败 -> 重试按钮保持可见
        failMove = false;
        const run2 = h.retryFailed();
        await flushMicrotasks();
        const createDialog2 = dom.window.document.querySelector('[data-jhs-create-dialog="true"]');
        expect(createDialog2).not.toBeNull();
        /** @type {HTMLButtonElement} */ (createDialog2?.querySelector('[data-jhs-create-confirm="true"]')).click();
        await run2;
        expect(retryBtn.hidden).toBe(false);
        expect(offline.moveItems).toHaveBeenCalledTimes(2);

        // 第 3 轮重试：A 建夹并移动成功 -> invalidateCache 调用一次
        failCreate = false;
        const run3 = h.retryFailed();
        await flushMicrotasks();
        /** @type {HTMLButtonElement} */ (dom.window.document.querySelector('[data-jhs-create-confirm="true"]')).click();
        await run3;
        expect(retryBtn.hidden).toBe(true);
        expect(invalidateCache).toHaveBeenCalledWith("acct-1");
    });

    it("fallbackItemIds 回填置 manualOverride=true 后移动失败，重试不再弹出建夹窗", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const storage = createMemoryStorage({
            [ONE115_SMART_ACTOR_PREFS_KEY]: {
                version: 1,
                multiActorPolicy: "first",
                unmatchedPolicy: "pending",
                targetDirPath: "/待整理",
                targetFolderId: "800",
            },
        });
        let failMove = true;
        const dirs = { "10": [{ fileId: "fb1", folderId: "10", name: "SSIS-333.mp4", isFolder: false }], "200": [], "800": [] };
        const offline = {
            ...createOfflineStub("acct-1", dirs, async () => {
                if (failMove) throw Object.assign(new Error("move err"), { code: "UNSUPPORTED" });
                dirs["800"].push(dirs["10"].pop());
                return { success: true, moved: 1 };
            }),
            ensureFolderPath: vi.fn(async () => ({ exists: true, folderId: "200", path: "/演员库" })),
            listDirectory: vi.fn(async (integrationId, folderId) => {
                void integrationId;
                const fid = String(folderId);
                return {
                    items: [...(dirs[fid] || [])],
                    hasMore: false,
                    nextOffset: (dirs[fid] || []).length,
                    path: fid === "200" ? "/演员库" : (fid === "800" ? "/待整理" : "/"),
                    breadcrumbs: [{ folderId: fid, name: fid }],
                };
            }),
        };
        const h = await open115SmartActorArchiveDialog({
            document: dom.window.document,
            offline,
            actorFolders: { matchActors: vi.fn(async () => ({ status: "empty", candidates: [] })) },
            storage,
            accountId: "acct-1",
            currentFolderId: "10",
            rootPath: "/演员库",
            sleep: async () => {},
            items: [{ fileId: "fb1", folderId: "10", isFolder: false, name: "SSIS-333.mp4", actors: ["演员X"] }],
        });
        cleanups.push(() => h.close());

        const run1 = h.runExecution();
        await flushMicrotasks();
        const actionSel = /** @type {HTMLSelectElement} */ (dom.window.document.querySelector('[data-jhs-create-action="fb1"]'));
        actionSel.value = "fallback";
        actionSel.dispatchEvent(new dom.window.Event("change"));
        /** @type {HTMLButtonElement} */ (dom.window.document.querySelector('[data-jhs-create-confirm="true"]')).click();
        await run1;

        const rowAfterFallback = h.getPlan().find((r) => r.itemId === "fb1");
        expect(rowAfterFallback?.manualOverride).toBe(true);
        expect(rowAfterFallback?.matchedActor).toBe("");
        expect(rowAfterFallback?.targetFolderId).toBe("800");

        // 重试不应再弹建夹窗
        failMove = false;
        const run2 = h.retryFailed();
        await flushMicrotasks();
        expect(dom.window.document.querySelector('[data-jhs-create-dialog="true"]')).toBeNull();
        await run2;
        expect(h.root.querySelector("[data-jhs-archive-retry]").hidden).toBe(true);
    });

    it("同目录复用 30 条不调用 invalidateCache", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const dirs = {
            "10": Array.from({ length: 30 }, (_, i) => ({ fileId: `f${i}`, folderId: "10", name: `SSIS-${i + 1}.mp4`, isFolder: false })),
            "200": [{ fileId: "", folderId: "777", name: "同名演员", isFolder: true }],
            "777": [],
        };
        const offline = {
            ...createOfflineStub("acct-1", dirs),
            ensureFolderPath: vi.fn(async () => ({ exists: true, folderId: "200", path: "/演员库" })),
            listDirectory: vi.fn(async (integrationId, folderId) => {
                void integrationId;
                const fid = String(folderId);
                return {
                    items: [...(dirs[fid] || [])],
                    hasMore: false,
                    nextOffset: (dirs[fid] || []).length,
                    path: fid === "200" ? "/演员库" : "/",
                    breadcrumbs: [{ folderId: fid, name: fid }],
                };
            }),
        };
        const invalidateCache = vi.fn();
        const h = await open115SmartActorArchiveDialog({
            document: dom.window.document,
            offline,
            actorFolders: {
                invalidateCache,
                matchActors: vi.fn(async () => ({ status: "empty", candidates: [] })),
            },
            storage: createMemoryStorage(),
            accountId: "acct-1",
            currentFolderId: "10",
            rootPath: "/演员库",
            sleep: async () => {},
            items: dirs["10"].map((d) => ({ ...d, actors: ["同名演员"] })),
        });
        cleanups.push(() => h.close());
        const run = h.runExecution();
        await flushMicrotasks();
        /** @type {HTMLButtonElement} */ (dom.window.document.querySelector('[data-jhs-create-confirm="true"]')).click();
        const res = await run;
        expect(res.succeeded).toHaveLength(30);
        expect(offline.createFolder).not.toHaveBeenCalled();
        expect(invalidateCache).not.toHaveBeenCalled();
    });

    it("多候选下拉原子切换、文件夹缺祖先链执行前扫描阻断、行内改选排除自身但放行当前目录子目录", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const offline = {
            ...createOfflineStub("acct-1", { "10": [], "501": [], "502": [] }),
            listDirectory: vi.fn(async () => ({ items: [], hasMore: false, nextOffset: 0, breadcrumbs: [] })),
        };
        const actorFolders = {
            matchActors: vi.fn(async () => ({
                status: "matched",
                strong: true,
                matchedActor: "演员甲",
                candidates: [
                    { folderId: "501", name: "演员甲", path: "/演员/演员甲", score: 100 }, // 故意缺 ancestorIds -> null
                    { folderId: "502", name: "演员乙", path: "/演员/演员乙", score: 90, ancestorIds: ["200"] },
                ],
            })),
        };
        let capturedRowDisallow = /** @type {any[]} */ ([]);
        const h = await open115SmartActorArchiveDialog({
            document: dom.window.document,
            offline,
            actorFolders,
            storage: createMemoryStorage(),
            accountId: "acct-1",
            currentFolderId: "10",
            defaultDownloadFolderId: "888",
            sleep: async () => {},
            openFolderPicker: vi.fn(async (opts) => {
                capturedRowDisallow = [...(opts.disallowIds || [])];
                return { folderId: "10", name: "当前目录", path: "/当前目录", trail: [{ cid: "10", name: "当前目录" }] };
            }),
            items: [{ id: "fld-1", folderId: "30", name: "SSIS-900", isFolder: true, actors: ["演员甲"] }],
        });
        cleanups.push(() => h.close());

        // 1. 行内「改选…」disallowIds 含自身 "fld-1" 与下载目录 "888"，不含 currentFolderId "10"；选回自身报错不改行
        /** @type {HTMLButtonElement} */ (h.root.querySelector('[data-jhs-archive-pick="fld-1"]')).click();
        await flushMicrotasks();
        expect(capturedRowDisallow).toContain("fld-1");
        expect(capturedRowDisallow).toContain("888");
        expect(capturedRowDisallow).not.toContain("10");
        expect(h.root.textContent).toContain("不能移入当前目录");
        expect(h.getPlan()[0].targetFolderId).toBe("501");

        // 2. 文件夹行 targetAncestorIds === null 且补查 listDirectory 失败 -> 执行前扫描阻断，不调用 moveItems
        const blocked = await h.runExecution();
        expect(blocked.failed).toHaveLength(1);
        expect(blocked.failed[0].code).toBe("ANCESTOR_UNVERIFIED");
        expect(offline.moveItems).not.toHaveBeenCalled();

        // 3. 多候选下拉切换至有 ancestorIds 的 502 -> 原子更新并置 manualOverride=true
        const candSel = /** @type {HTMLSelectElement} */ (h.root.querySelector('[data-jhs-archive-candidate="fld-1"]'));
        expect(candSel).not.toBeNull();
        candSel.value = "502";
        candSel.dispatchEvent(new dom.window.Event("change"));
        const switched = h.getPlan()[0];
        expect(switched.targetFolderId).toBe("502");
        expect(switched.targetAncestorIds).toEqual(["200"]);
        expect(switched.manualOverride).toBe(true);
        expect(switched.matchedActor).toBe("演员乙");
    });

    it("filteredOut.total 仅接受严格安全正整数，拒绝小数、字符串、布尔与数组", async () => {
        for (const badTotal of [0, -1, Number.NaN, 0.5, "2", true, [2]]) {
            const dom = createTestDom();
            cleanups.push(() => dom.window.close());
            const h = await open115SmartActorArchiveDialog({
                document: dom.window.document,
                offline: createOfflineStub("acct-1", { "10": [] }),
                actorFolders: {
                    matchActors: vi.fn(async () => ({
                        status: "empty",
                        candidates: [],
                        filteredOut: { selfOrExcluded: 0, codeFolder: 0, downloadFolder: 0, unverified: 0, total: badTotal },
                    })),
                },
                accountId: "acct-1",
                items: [{ fileId: "f1", folderId: "10", isFolder: false, name: "SSIS-001.mp4", actors: ["演员甲"] }],
            });
            cleanups.push(() => h.close());
            const banners = h.root.querySelector(".jhs-115-sarch__banners")?.textContent || "";
            expect(banners, `bad total ${String(badTotal)}`).not.toContain("已自动排除");
        }

        const domOk = createTestDom();
        cleanups.push(() => domOk.window.close());
        const hOk = await open115SmartActorArchiveDialog({
            document: domOk.window.document,
            offline: createOfflineStub("acct-1", { "10": [] }),
            actorFolders: {
                matchActors: vi.fn(async () => ({
                    status: "empty",
                    candidates: [],
                    filteredOut: { selfOrExcluded: 1, codeFolder: 1, downloadFolder: 0, unverified: 0, total: 2 },
                })),
            },
            accountId: "acct-1",
            items: [{ fileId: "f2", folderId: "10", isFolder: false, name: "SSIS-002.mp4", actors: ["演员甲"] }],
        });
        cleanups.push(() => hOk.close());
        expect(hOk.root.querySelector(".jhs-115-sarch__banners")?.textContent || "").toContain("已自动排除 2 个");
    });

    it("evaluateRootFolder 仅对 / 开头绝对路径执行下载目录前缀冲突判定", async () => {
        // 场景 A：rootMeta 无效且 ensureRes.path 为相对路径 "actors"，对比 dlMeta.path = "/actors" -> rootUnverified 而非 root-invalid
        const domA = createTestDom();
        cleanups.push(() => domA.window.close());
        const offlineA = {
            ...createOfflineStub("acct-1", {}),
            ensureFolderPath: vi.fn(async () => ({ exists: true, folderId: "200", path: "actors" })),
            listDirectory: vi.fn(async (_id, folderId) => {
                if (String(folderId) === "888") {
                    return { items: [], hasMore: false, nextOffset: 0, path: "/actors", breadcrumbs: [{ folderId: "888", name: "actors" }] };
                }
                return { items: [], hasMore: false, nextOffset: 0, path: "", breadcrumbs: [] };
            }),
        };
        const hA = await open115SmartActorArchiveDialog({
            document: domA.window.document,
            offline: offlineA,
            actorFolders: { matchActors: vi.fn(async () => ({ status: "empty", candidates: [] })) },
            accountId: "acct-1",
            defaultDownloadFolderId: "888",
            rootPath: "actors",
            items: [],
        });
        cleanups.push(() => hA.close());
        const bannersA = hA.root.querySelector(".jhs-115-sarch__banners")?.textContent || "";
        expect(bannersA).toContain("未能核验");
        expect(bannersA).not.toContain("默认下载目录下或与其冲突");

        // 场景 B：rootMeta.path 为合法绝对路径 "/演员库"，但 ensureRes.path 为相对路径 "云下载/sub" -> 不误报 root-invalid
        const domB = createTestDom();
        cleanups.push(() => domB.window.close());
        const offlineB = {
            ...createOfflineStub("acct-1", {}),
            ensureFolderPath: vi.fn(async () => ({ exists: true, folderId: "201", path: "云下载/sub" })),
            listDirectory: vi.fn(async (_id, folderId) => {
                if (String(folderId) === "201") {
                    return { items: [], hasMore: false, nextOffset: 0, path: "/演员库", breadcrumbs: [{ folderId: "201", name: "演员库" }] };
                }
                return { items: [], hasMore: false, nextOffset: 0, path: "", breadcrumbs: [] };
            }),
        };
        const hB = await open115SmartActorArchiveDialog({
            document: domB.window.document,
            offline: offlineB,
            actorFolders: { matchActors: vi.fn(async () => ({ status: "empty", candidates: [] })) },
            accountId: "acct-1",
            rootPath: "/演员库",
            items: [{ fileId: "f-b", folderId: "10", isFolder: false, name: "SSIS-555.mp4", actors: ["演员丙"] }],
        });
        cleanups.push(() => hB.close());
        const bannersB = hB.root.querySelector(".jhs-115-sarch__banners")?.textContent || "";
        expect(bannersB).not.toContain("默认下载目录下或与其冲突");
        expect(bannersB).not.toContain("未能核验");

        // 断言场景 B 传递给建夹弹窗的 defaultParent.path 为 "/演员库"，而非相对路径 "云下载/sub"
        const runB = hB.runExecution();
        await flushMicrotasks();
        const createDialogB = domB.window.document.querySelector('[data-jhs-create-dialog="true"]');
        expect(createDialogB).not.toBeNull();
        const parentTextB = createDialogB?.querySelector('[data-jhs-create-default-parent="true"]')?.textContent || "";
        expect(parentTextB).toContain("/演员库");
        expect(parentTextB).not.toContain("云下载/sub");
        /** @type {HTMLButtonElement} */ (createDialogB?.querySelector('[data-jhs-create-cancel="true"]')).click();
        await runB;
    });

    it("顶部 pickDirBtn 在 currentFolderId 与所选 folderId 均无效时拒绝误报不能移入当前目录", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const storage = createMemoryStorage();
        const offline = {
            ...createOfflineStub("acct-1", {}),
            listDirectory: vi.fn(async () => ({ items: [], hasMore: false, nextOffset: 0, breadcrumbs: [] })),
        };
        const h = await open115SmartActorArchiveDialog({
            document: dom.window.document,
            offline,
            actorFolders: { matchActors: vi.fn(async () => ({ status: "empty", candidates: [] })) },
            storage,
            accountId: "acct-1",
            currentFolderId: "",
            openFolderPicker: vi.fn(async () => ({
                folderId: "bad-id",
                name: "非法目录",
                path: "/非法目录",
                trail: [],
            })),
            items: [],
        });
        cleanups.push(() => h.close());
        /** @type {HTMLButtonElement} */ (h.root.querySelector("[data-jhs-archive-pick-dir]")).click();
        await flushMicrotasks();
        const statusText = h.root.querySelector(".jhs-115-sarch__status")?.textContent || "";
        expect(statusText).toBe("无法核验所选目录祖先关系，已拒绝保存");
        expect(statusText).not.toContain("不能移入当前目录");
        expect(readSmartActorPrefs(storage).prefs.targetFolderId).toBe("");
    });

    it("手动取消与恢复勾选可新建未匹配行时状态文案同步刷新，取消勾选后开始归档不弹建夹窗", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const storage = createMemoryStorage({
            [ONE115_SMART_ACTOR_PREFS_KEY]: {
                version: 1,
                multiActorPolicy: "first",
                unmatchedPolicy: "pending",
                targetDirPath: "/待整理",
                targetFolderId: "800",
            },
        });
        const h = await open115SmartActorArchiveDialog({
            document: dom.window.document,
            offline: createOfflineStub("acct-1", { "10": [] }),
            actorFolders: { matchActors: vi.fn(async () => ({ status: "empty", candidates: [] })) },
            storage,
            accountId: "acct-1",
            items: [{ fileId: "u-toggle", folderId: "10", isFolder: false, name: "SSIS-601.mp4", actors: ["演员丁"] }],
        });
        cleanups.push(() => h.close());

        const getStatusDom = () => h.root.querySelector('[data-jhs-archive-row="u-toggle"] td:last-child')?.textContent || "";
        const getCheckbox = () => /** @type {HTMLInputElement} */ (h.root.querySelector('[data-jhs-archive-check="u-toggle"]'));

        // 有目标目录：勾选 -> 未勾选 -> 再次勾选
        expect(getCheckbox().checked).toBe(true);
        expect(getStatusDom()).toBe("未匹配（默认勾选），开始归档时询问新建或改走未匹配");

        getCheckbox().checked = false;
        getCheckbox().dispatchEvent(new dom.window.Event("change"));
        expect(h.getPlan()[0].checked).toBe(false);
        expect(h.getPlan()[0].statusText).toBe("未匹配（未勾选），勾选后开始归档时询问新建或改走未匹配");
        expect(getStatusDom()).toBe("未匹配（未勾选），勾选后开始归档时询问新建或改走未匹配");

        // 取消勾选状态下点「开始归档」不弹建夹窗
        const runUnchecked = h.runExecution();
        await flushMicrotasks();
        expect(dom.window.document.querySelector('[data-jhs-create-dialog="true"]')).toBeNull();
        await runUnchecked;

        getCheckbox().checked = true;
        getCheckbox().dispatchEvent(new dom.window.Event("change"));
        expect(h.getPlan()[0].statusText).toBe("未匹配（默认勾选），开始归档时询问新建或改走未匹配");
        expect(getStatusDom()).toBe("未匹配（默认勾选），开始归档时询问新建或改走未匹配");

        // skip 策略：勾选 -> 未勾选
        const unmatchedSel = /** @type {HTMLSelectElement} */ (h.root.querySelector("[data-jhs-archive-unmatched-policy]"));
        unmatchedSel.value = "skip";
        unmatchedSel.dispatchEvent(new dom.window.Event("change"));
        expect(getStatusDom()).toBe("未匹配（默认勾选），开始归档时询问新建或跳过");
        getCheckbox().checked = false;
        getCheckbox().dispatchEvent(new dom.window.Event("change"));
        expect(getStatusDom()).toBe("未匹配（未勾选），勾选后开始归档时询问新建或跳过");
    });

    it("多候选下拉切换保持原勾选态，覆盖默认未勾选与默认已勾选的强匹配单演员行", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const offline = createOfflineStub("acct-1", {
            "10": [
                { fileId: "w-1", folderId: "10", isFolder: false, name: "SSIS-700.mp4" },
                { fileId: "m-1", folderId: "10", isFolder: false, name: "SSIS-800.mp4" },
                { fileId: "s-1", folderId: "10", isFolder: false, name: "SSIS-901.mp4" },
            ],
            "701": [],
            "702": [],
            "801": [],
            "802": [],
            "901": [],
            "902": [],
        });
        const storage = createMemoryStorage({
            [ONE115_SMART_ACTOR_PREFS_KEY]: {
                version: 1,
                multiActorPolicy: "skip",
                unmatchedPolicy: "pending",
                targetDirPath: "",
                targetFolderId: "",
            },
        });
        const actorFolders = {
            matchActors: vi.fn(async (actors) => {
                if (actors[0] === "弱演员") {
                    return {
                        status: "matched",
                        strong: false,
                        matchedActor: "弱演员",
                        candidates: [
                            { folderId: "701", name: "弱演员甲", path: "/演员/弱演员甲", score: 74, ancestorIds: [] },
                            { folderId: "702", name: "弱演员乙", path: "/演员/弱演员乙", score: 72, ancestorIds: [] },
                        ],
                    };
                }
                if (actors[0] === "强单演员") {
                    return {
                        status: "matched",
                        strong: true,
                        matchedActor: "强单演员",
                        candidates: [
                            { folderId: "901", name: "强单演员甲", path: "/演员/强单演员甲", score: 100, ancestorIds: [] },
                            { folderId: "902", name: "强单演员乙", path: "/演员/强单演员乙", score: 92, ancestorIds: [] },
                        ],
                    };
                }
                return {
                    status: "matched",
                    strong: true,
                    matchedActor: "强演员",
                    candidates: [
                        { folderId: "801", name: "强演员甲", path: "/演员/强演员甲", score: 100, ancestorIds: [] },
                        { folderId: "802", name: "强演员乙", path: "/演员/强演员乙", score: 92, ancestorIds: [] },
                    ],
                };
            }),
        };
        const h = await open115SmartActorArchiveDialog({
            document: dom.window.document,
            offline,
            actorFolders,
            storage,
            accountId: "acct-1",
            sleep: async () => {},
            items: [
                { fileId: "w-1", folderId: "10", isFolder: false, name: "SSIS-700.mp4", actors: ["弱演员"] },
                { fileId: "m-1", folderId: "10", isFolder: false, name: "SSIS-800.mp4", actors: ["强演员", "副演员"] },
                { fileId: "s-1", folderId: "10", isFolder: false, name: "SSIS-901.mp4", actors: ["强单演员"] },
            ],
        });
        cleanups.push(() => h.close());

        // 弱匹配行默认未勾选，切换候选下拉后仍未勾选
        const wSel = /** @type {HTMLSelectElement} */ (h.root.querySelector('[data-jhs-archive-candidate="w-1"]'));
        wSel.value = "702";
        wSel.dispatchEvent(new dom.window.Event("change"));
        const wRow = h.getPlan().find((r) => r.itemId === "w-1");
        expect(wRow?.checked).toBe(false);
        expect(wRow?.targetFolderId).toBe("702");
        expect(wRow?.manualOverride).toBe(true);
        expect(wRow?.statusText).toBe("弱匹配，建议人工核对");

        // 强匹配多演员行在 skip 下默认未勾选，切换候选下拉后仍未勾选
        const mSelSkip = /** @type {HTMLSelectElement} */ (h.root.querySelector('[data-jhs-archive-candidate="m-1"]'));
        mSelSkip.value = "802";
        mSelSkip.dispatchEvent(new dom.window.Event("change"));
        const mRowSkip = h.getPlan().find((r) => r.itemId === "m-1");
        expect(mRowSkip?.checked).toBe(false);
        expect(mRowSkip?.targetFolderId).toBe("802");
        expect(mRowSkip?.manualOverride).toBe(true);
        expect(mRowSkip?.statusText).toBe("多演员默认跳过，可勾选归档");

        // manual 策略下切换也不自动勾选
        const multiSel = /** @type {HTMLSelectElement} */ (h.root.querySelector("[data-jhs-archive-multi-policy]"));
        multiSel.value = "manual";
        multiSel.dispatchEvent(new dom.window.Event("change"));
        const mSelManual = /** @type {HTMLSelectElement} */ (h.root.querySelector('[data-jhs-archive-candidate="m-1"]'));
        mSelManual.value = "801";
        mSelManual.dispatchEvent(new dom.window.Event("change"));
        expect(h.getPlan().find((r) => r.itemId === "m-1")?.checked).toBe(false);

        // 强匹配单演员行默认已勾选，切换至另一强候选后仍保持 checked=true 与“待归档”
        const sSel = /** @type {HTMLSelectElement} */ (h.root.querySelector('[data-jhs-archive-candidate="s-1"]'));
        expect(/** @type {HTMLInputElement} */ (h.root.querySelector('[data-jhs-archive-check="s-1"]')).checked).toBe(true);
        sSel.value = "902";
        sSel.dispatchEvent(new dom.window.Event("change"));
        const sRow = h.getPlan().find((r) => r.itemId === "s-1");
        const sCheckbox = /** @type {HTMLInputElement} */ (h.root.querySelector('[data-jhs-archive-check="s-1"]'));
        expect(sRow?.checked).toBe(true);
        expect(sCheckbox.checked).toBe(true);
        expect(sRow?.targetFolderId).toBe("902");
        expect(sRow?.manualOverride).toBe(true);
        expect(sRow?.statusText).toBe("待归档");
        expect(h.root.querySelector('[data-jhs-archive-row="s-1"] td:last-child')?.textContent).toBe("待归档");

        // 开始归档仅移动已勾选的 s-1 至新选候选目录 902，其余未勾选行零移动
        await h.runExecution();
        expect(offline.moveItems).toHaveBeenCalledTimes(1);
        expect(offline.moveItems).toHaveBeenCalledWith("one115", ["s-1"], "902", expect.anything());
    });
});

describe("template-organize-dialog: 同番号建夹复用、大目录查重、底栏固定与引导", () => {
    it("同批 4 条同番号仅建夹 1 次并全部移入同一目录", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["code", "original", "strip", "actor", "custom"],
            enable115OrgKeepCode: true,
        });
        const dirs = {
            "10": [
                { fileId: "m1", folderId: "10", name: "SSIS-001-cd1.mp4", isFolder: false },
                { fileId: "m2", folderId: "10", name: "SSIS-001-cd2.mp4", isFolder: false },
                { fileId: "m3", folderId: "10", name: "ssis-001-cd3.mp4", isFolder: false },
                { fileId: "m4", folderId: "10", name: "SSIS-001-cd4.mp4", isFolder: false },
            ],
        };
        const offline = {
            ...createOfflineStub("acct-1", dirs),
            searchFolders: vi.fn(async () => ({ items: [], hasMore: false, nextOffset: 0, total: 0 })),
        };
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [
                { id: "m1", fileId: "m1", folderId: "10", isFolder: false, name: "SSIS-001-cd1.mp4", code: "SSIS-001", parentFolderId: "10" },
                { id: "m2", fileId: "m2", folderId: "10", isFolder: false, name: "SSIS-001-cd2.mp4", code: "SSIS-001", parentFolderId: "10" },
                { id: "m3", fileId: "m3", folderId: "10", isFolder: false, name: "ssis-001-cd3.mp4", code: "ssis-001", parentFolderId: "10" },
                { id: "m4", fileId: "m4", folderId: "10", isFolder: false, name: "SSIS-001-cd4.mp4", code: "SSIS-001", parentFolderId: "10" },
            ],
        });
        cleanups.push(() => handle.close());

        const res = await handle.runExecution();
        expect(res.succeeded).toHaveLength(4);
        expect(res.failed).toHaveLength(0);
        expect(offline.searchFolders).toHaveBeenCalledTimes(1);
        expect(offline.searchFolders).toHaveBeenCalledWith(
            "one115",
            "SSIS-001",
            expect.objectContaining({ cid: "10", offset: 0, limit: 100 }),
        );
        expect(offline.createFolder).toHaveBeenCalledTimes(1);
        const targetIds = new Set(offline.moveItems.mock.calls.map((call) => call[2]));
        expect(targetIds.size).toBe(1);
    });

    it("优先使用 searchFolders 按父目录复检复用已有同名番号夹并忽略其他父目录同名夹", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["code", "original", "strip", "actor", "custom"],
            enable115OrgKeepCode: true,
        });
        const dirs = {
            "10": [{ fileId: "s1", folderId: "10", name: "MIDV-123.mp4", isFolder: false }],
            "888": [],
        };
        const offline = {
            ...createOfflineStub("acct-1", dirs),
            searchFolders: vi.fn(async () => ({
                items: [
                    { folderId: "777", parentFolderId: "99", name: "MIDV-123" },
                    { folderId: "888", parentFolderId: "10", name: "midv-123" },
                ],
                hasMore: false,
                nextOffset: 2,
                total: 2,
            })),
        };
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{ id: "s1", fileId: "s1", folderId: "10", isFolder: false, name: "MIDV-123.mp4", parentFolderId: "10" }],
        });
        cleanups.push(() => handle.close());

        const res = await handle.runExecution();
        expect(res.succeeded).toHaveLength(1);
        expect(offline.createFolder).not.toHaveBeenCalled();
        expect(offline.moveItems).toHaveBeenCalledWith("one115", ["s1"], "888", expect.anything());
    });

    it("无 searchFolders 的替身下退化调用 listDirectory，忽略同名文件并直接复用已有同名夹", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["code", "original", "strip", "actor", "custom"],
            enable115OrgKeepCode: true,
        });
        const dirs = {
            "10": [
                { fileId: "f1", folderId: "10", name: "ABW-200.mp4", isFolder: false },
                { fileId: "f2", folderId: "10", name: "ABW-200", isFolder: false },
                { fileId: "", folderId: "555", name: "abw-200", isFolder: true },
            ],
            "555": [],
        };
        const offline = createOfflineStub("acct-1", dirs);
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{ id: "f1", fileId: "f1", folderId: "10", isFolder: false, name: "ABW-200.mp4", parentFolderId: "10" }],
        });
        cleanups.push(() => handle.close());

        const res = await handle.runExecution();
        expect(res.succeeded).toHaveLength(1);
        expect(offline.listDirectory).toHaveBeenCalledWith("one115", "10", expect.objectContaining({ offset: 0, limit: 100 }));
        expect(offline.createFolder).not.toHaveBeenCalled();
        expect(offline.moveItems).toHaveBeenCalledWith("one115", ["f1"], "555", expect.anything());
    });

    it("大目录截断下限制查重最多 2 页，建夹报已存在冲突后回查复用唯一同名夹", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["code", "original", "strip", "actor", "custom"],
            enable115OrgKeepCode: true,
        });
        const dirs = {
            "10": [{ fileId: "b1", folderId: "10", name: "SSNI-266.mp4", isFolder: false }],
            "666": [],
        };
        let searchCount = 0;
        const offline = {
            ...createOfflineStub("acct-1", dirs),
            searchFolders: vi.fn(async (integrationId, keyword, opts) => {
                void integrationId;
                void keyword;
                searchCount += 1;
                if (searchCount <= 2) {
                    return {
                        items: Array.from({ length: 100 }, (_, i) => ({
                            folderId: `10${searchCount}${i}`,
                            parentFolderId: "10",
                            name: `OTHER-${searchCount}-${i}`,
                        })),
                        hasMore: true,
                        nextOffset: Number(opts?.offset || 0) + 100,
                        total: 8606,
                    };
                }
                return {
                    items: [{ folderId: "666", parentFolderId: "10", name: "SSNI-266" }],
                    hasMore: false,
                    nextOffset: 1,
                    total: 1,
                };
            }),
            createFolder: vi.fn(async () => {
                const err = Object.assign(new Error("该目录名称已存在。"), { code: "TASK_EXISTS" });
                throw err;
            }),
        };
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{ id: "b1", fileId: "b1", folderId: "10", isFolder: false, name: "SSNI-266.mp4", parentFolderId: "10" }],
        });
        cleanups.push(() => handle.close());

        const res = await handle.runExecution();
        expect(res.succeeded).toHaveLength(1);
        expect(res.failed).toHaveLength(0);
        expect(offline.searchFolders).toHaveBeenCalledTimes(3);
        expect(offline.createFolder).toHaveBeenCalledTimes(1);
        expect(offline.moveItems).toHaveBeenCalledWith("one115", ["b1"], "666", expect.anything());
    });

    it("大目录截断且冲突回查仍无法确认时保留原报错并在行状态与底栏明示核对引导", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["code", "original", "strip", "actor", "custom"],
            enable115OrgKeepCode: true,
        });
        const dirs = {
            "10": [{ fileId: "b2", folderId: "10", name: "STARS-100.mp4", isFolder: false }],
        };
        const offline = {
            ...createOfflineStub("acct-1", dirs),
            searchFolders: vi.fn(async (integrationId, keyword, opts) => {
                void integrationId;
                void keyword;
                const offset = Number(opts?.offset || 0);
                return {
                    items: Array.from({ length: 100 }, (_, i) => ({
                        folderId: `20${offset}${i}`,
                        parentFolderId: "10",
                        name: `OTHER-${offset}-${i}`,
                    })),
                    hasMore: true,
                    nextOffset: offset + 100,
                    total: 8606,
                };
            }),
            createFolder: vi.fn(async () => {
                const err = Object.assign(new Error("该目录名称已存在。"), { code: "TASK_EXISTS" });
                throw err;
            }),
        };
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{ id: "b2", fileId: "b2", folderId: "10", isFolder: false, name: "STARS-100.mp4", parentFolderId: "10" }],
        });
        cleanups.push(() => handle.close());

        const res = await handle.runExecution();
        expect(res.succeeded).toHaveLength(0);
        expect(res.failed).toHaveLength(1);
        expect(offline.searchFolders).toHaveBeenCalledTimes(3);
        expect(offline.createFolder).toHaveBeenCalledTimes(1);
        const guidance = "目录项数较多，无法确认是否已有同名目录，请前往目标目录核对";
        expect(res.failed[0].error).toContain("该目录名称已存在。");
        expect(res.failed[0].error).toContain(guidance);
        const rowText = handle.root.querySelector('[data-jhs-org-row="b2"]')?.textContent || "";
        const statusText = handle.root.querySelector(".jhs-115-torg__status")?.textContent || "";
        expect(rowText).toContain(guidance);
        expect(statusText).toContain(guidance);
    });

    it("弹窗传字面量 ui:{body:table}、固定底栏且模式优先级包入默认折叠 details", () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        const offline = createOfflineStub("acct-1", { "10": [] });
        const fakeJq = (el) => ({ jquery: "test", 0: el, closest: () => null });
        const uiService = {
            getDialogArea: vi.fn(() => ["900px", "680px"]),
            extraInternalFlag: "must-not-spread",
        };
        /** @type {any[]} */
        const opens = [];
        const dialogMock = {
            open: vi.fn((opts) => {
                opens.push(opts);
                opts.success?.(opts.content[0], 7);
                return 7;
            }),
            close: vi.fn(),
        };

        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            dialog: dialogMock,
            ui: uiService,
            jquery: fakeJq,
            accountId: "acct-1",
            currentFolderId: "10",
            items: [],
        });
        cleanups.push(() => handle.close());

        expect(opens).toHaveLength(1);
        expect(opens[0].ui.body).toBe("table");
        expect(opens[0].ui.extraInternalFlag).toBeUndefined();

        const details = handle.root.querySelector("details");
        expect(details).not.toBeNull();
        expect(details?.hasAttribute("open")).toBe(false);
        expect(details?.querySelector("summary")?.textContent).toContain("模式优先级");

        expect(handle.root.style.height).toBe("100%");
        expect(handle.root.style.minHeight).toBe("0");
        expect(handle.root.style.overflow).toBe("hidden");
        const body = /** @type {HTMLElement | null} */ (handle.root.querySelector(".jhs-115-torg__body"));
        const status = /** @type {HTMLElement | null} */ (handle.root.querySelector(".jhs-115-torg__status"));
        const footer = /** @type {HTMLElement | null} */ (handle.root.querySelector(".jhs-115-torg__footer"));
        expect(body?.style.flex).toBe("1 1 auto");
        expect(body?.style.minHeight).toBe("0");
        expect(body?.style.overflowY).toBe("auto");
        expect(status?.style.flex).toBe("0 0 auto");
        expect(footer?.style.flex).toBe("0 0 auto");
    });

    it("明示自定义目录未选、缺番号/缺演员回退原因与失败重试指引", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["code", "actor", "custom", "original", "strip"],
            enable115OrgActorDetect: true,
        });
        const openFolderPicker = vi.fn(async () => ({
            folderId: "900",
            name: "整理目标",
            path: "/整理目标",
        }));
        const offline = {
            ...createOfflineStub("acct-1", {
                "10": [
                    { fileId: "n1", folderId: "10", name: "无番号视频.mp4", isFolder: false },
                ],
            }),
            searchFolders: vi.fn(async () => {
                throw new Error("目标目录读取异常");
            }),
        };

        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            openFolderPicker,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [
                { id: "n1", fileId: "n1", folderId: "10", isFolder: false, name: "无番号视频.mp4", parentFolderId: "10" },
                { id: "n2", fileId: "n2", folderId: "10", isFolder: false, name: "SSIS-777.mp4", parentFolderId: "10" },
            ],
        });
        cleanups.push(() => handle.close());

        const customHint = /** @type {HTMLElement | null} */ (handle.root.querySelector("[data-jhs-org-custom-dir-hint]"));
        expect(customHint).not.toBeNull();
        expect(customHint?.hidden).toBe(false);
        expect(customHint?.textContent).toContain("已启用「自定义目录」，请先点击选择目标目录，否则将自动回退");

        const noCodeRowText = handle.root.querySelector('[data-jhs-org-row="n1"]')?.textContent || "";
        expect(noCodeRowText).toContain("未识别到番号，已回退原位置");

        // 切换为 actor 优先且无强匹配演员目录
        bridge.patchWritable({ oneOneFiveOrgOrder: ["actor", "original", "code", "custom", "strip"] });
        const handleActor = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{ id: "a1", fileId: "a1", folderId: "10", isFolder: false, name: "SSIS-778.mp4", parentFolderId: "10" }],
        });
        cleanups.push(() => handleActor.close());
        const actorRowText = handleActor.root.querySelector('[data-jhs-org-row="a1"]')?.textContent || "";
        expect(actorRowText).toContain("未匹配演员目录，已回退");

        // 选目录后标红提示消失
        /** @type {HTMLButtonElement} */ (handle.root.querySelector("[data-jhs-org-pick-dir]")).click();
        await flushMicrotasks();
        expect(customHint?.hidden).toBe(true);

        // 普通失败时底栏汇总失败原因与重试指引
        const failRes = await handle.runExecution();
        expect(failRes.failed).toHaveLength(1);
        const retryBtn = /** @type {HTMLButtonElement | null} */ (handle.root.querySelector("[data-jhs-org-retry]"));
        expect(retryBtn?.textContent).toBe("重试失败项");
        const statusText = handle.root.querySelector(".jhs-115-torg__status")?.textContent || "";
        expect(statusText).toContain("目标目录读取异常");
        expect(statusText).toContain("点击「重试失败项」或重新选择目标目录");
    });

    it("非截断冲突回查区分空结果、回查异常与多重同名且不误报目录项数较多", async () => {
        const makeHandle = (offline, itemId, code) => {
            const dom = createTestDom();
            cleanups.push(() => dom.window.close());
            const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
            bridge.patchWritable({
                oneOneFiveOrgOrder: ["code", "original", "strip", "actor", "custom"],
                enable115OrgKeepCode: true,
            });
            const handle = open115TemplateOrganizeDialog({
                document: dom.window.document,
                offline,
                settingsBridge: bridge,
                accountId: "acct-1",
                currentFolderId: "10",
                sleep: async () => {},
                items: [{ id: itemId, fileId: itemId, folderId: "10", isFolder: false, name: `${code}.mp4`, code, parentFolderId: "10" }],
            });
            cleanups.push(() => handle.close());
            return handle;
        };

        // 1. 非截断冲突且回查为空
        let calls1 = 0;
        const offlineEmpty = {
            ...createOfflineStub("acct-1", { "10": [{ fileId: "e1", folderId: "10", name: "AAA-101.mp4", isFolder: false }] }),
            searchFolders: vi.fn(async () => {
                calls1 += 1;
                return { items: [], hasMore: false, nextOffset: 0, total: 0 };
            }),
            createFolder: vi.fn(async () => { throw Object.assign(new Error("该目录名称已存在。"), { code: "TASK_EXISTS" }); }),
        };
        const h1 = makeHandle(offlineEmpty, "e1", "AAA-101");
        const r1 = await h1.runExecution();
        expect(calls1).toBe(2);
        expect(r1.failed[0].truncatedConflict).toBeUndefined();
        expect(r1.failed[0].error).toContain("该目录名称已存在。");
        expect(r1.failed[0].error).not.toContain("目录项数较多");
        expect(h1.root.querySelector(".jhs-115-torg__status")?.textContent || "").not.toContain("目录项数较多");

        // 2. 非截断冲突且回查抛异常
        let calls2 = 0;
        const offlineErr = {
            ...createOfflineStub("acct-1", { "10": [{ fileId: "e2", folderId: "10", name: "AAA-102.mp4", isFolder: false }] }),
            searchFolders: vi.fn(async () => {
                calls2 += 1;
                if (calls2 === 1) return { items: [], hasMore: false, nextOffset: 0, total: 0 };
                throw Object.assign(new Error("502 Bad Gateway"), { code: "NETWORK_ERROR" });
            }),
            createFolder: vi.fn(async () => { throw Object.assign(new Error("该目录名称已存在。"), { code: "TASK_EXISTS" }); }),
        };
        const h2 = makeHandle(offlineErr, "e2", "AAA-102");
        const r2 = await h2.runExecution();
        expect(r2.failed[0].truncatedConflict).toBeUndefined();
        expect(r2.failed[0].error).toContain("502 Bad Gateway");
        expect(r2.failed[0].error).not.toContain("目录项数较多");
        expect(h2.root.querySelector(".jhs-115-torg__status")?.textContent || "").toContain("502 Bad Gateway");

        // 3. 冲突回查命中多重同名目录
        let calls3 = 0;
        const offlineAmbRecheck = {
            ...createOfflineStub("acct-1", { "10": [{ fileId: "e3", folderId: "10", name: "AAA-103.mp4", isFolder: false }] }),
            searchFolders: vi.fn(async () => {
                calls3 += 1;
                if (calls3 === 1) return { items: [], hasMore: false, nextOffset: 0, total: 0 };
                return {
                    items: [
                        { folderId: "501", parentFolderId: "10", name: "AAA-103" },
                        { folderId: "502", parentFolderId: "10", name: "aaa-103" },
                    ],
                    hasMore: false,
                    nextOffset: 2,
                    total: 2,
                };
            }),
            createFolder: vi.fn(async () => { throw Object.assign(new Error("该目录名称已存在。"), { code: "TASK_EXISTS" }); }),
        };
        const h3 = makeHandle(offlineAmbRecheck, "e3", "AAA-103");
        const r3 = await h3.runExecution();
        expect(r3.failed[0].truncatedConflict).toBeUndefined();
        expect(r3.failed[0].ambiguousConflict).toBe(true);
        expect(r3.failed[0].error).toContain("多个同名目录");
        expect(h3.root.querySelector(".jhs-115-torg__status")?.textContent || "").toContain("多个同名目录");
        expect(h3.root.querySelector(".jhs-115-torg__status")?.textContent || "").not.toContain("目录项数较多");
    });

    it("初查命中多个同名目录时拒绝复用且底栏汇总与多重同名提示一致（支持混合截断冲突）", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["code", "original", "strip", "actor", "custom"],
            enable115OrgKeepCode: true,
        });
        const offline = {
            ...createOfflineStub("acct-1", {
                "10": [
                    { fileId: "m1", folderId: "10", name: "DUP-101.mp4", isFolder: false },
                    { fileId: "m2", folderId: "10", name: "TRC-102.mp4", isFolder: false },
                ],
            }),
            searchFolders: vi.fn(async (integrationId, keyword, opts) => {
                void integrationId;
                if (keyword === "DUP-101") {
                    return {
                        items: [
                            { folderId: "901", parentFolderId: "10", name: "DUP-101" },
                            { folderId: "902", parentFolderId: "10", name: "dup-101" },
                        ],
                        hasMore: false,
                        nextOffset: 2,
                        total: 2,
                    };
                }
                const offset = Number(opts?.offset || 0);
                return {
                    items: Array.from({ length: 100 }, (_, i) => ({
                        folderId: `30${offset}${i}`,
                        parentFolderId: "10",
                        name: `OTHER-${offset}-${i}`,
                    })),
                    hasMore: true,
                    nextOffset: offset + 100,
                    total: 8606,
                };
            }),
            createFolder: vi.fn(async () => { throw Object.assign(new Error("该目录名称已存在。"), { code: "TASK_EXISTS" }); }),
        };
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [
                { id: "m1", fileId: "m1", folderId: "10", isFolder: false, name: "DUP-101.mp4", code: "DUP-101", parentFolderId: "10" },
                { id: "m2", fileId: "m2", folderId: "10", isFolder: false, name: "TRC-102.mp4", code: "TRC-102", parentFolderId: "10" },
            ],
        });
        cleanups.push(() => handle.close());

        const res = await handle.runExecution();
        expect(res.failed).toHaveLength(2);
        expect(res.failed[0].ambiguousConflict).toBe(true);
        expect(res.failed[0].truncatedConflict).toBeUndefined();
        expect(res.failed[1].truncatedConflict).toBe(true);
        expect(offline.createFolder).toHaveBeenCalledTimes(1);
        const statusText = handle.root.querySelector(".jhs-115-torg__status")?.textContent || "";
        expect(statusText).toContain("多个同名目录");
        expect(statusText).toContain("目录项数较多");
    });

    it("查重第 1 页挂起期间中止后不再发起第 2 页查重或 createFolder", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["code", "original", "strip", "actor", "custom"],
            enable115OrgKeepCode: true,
        });
        /** @type {(() => void) | null} */
        let releasePage1 = null;
        /** @type {Array<AbortSignal | undefined>} */
        const seenSignals = [];
        const offline = {
            ...createOfflineStub("acct-1", {
                "10": [{ fileId: "ab1", folderId: "10", name: "ABT-001.mp4", isFolder: false }],
            }),
            searchFolders: vi.fn(async (integrationId, keyword, opts) => {
                void integrationId;
                void keyword;
                seenSignals.push(opts?.signal);
                await new Promise((resolve) => {
                    releasePage1 = () => resolve(undefined);
                });
                return {
                    items: Array.from({ length: 100 }, (_, i) => ({
                        folderId: `40${i}`,
                        parentFolderId: "10",
                        name: `OTHER-${i}`,
                    })),
                    hasMore: true,
                    nextOffset: 100,
                    total: 8606,
                };
            }),
        };
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{ id: "ab1", fileId: "ab1", folderId: "10", isFolder: false, name: "ABT-001.mp4", code: "ABT-001", parentFolderId: "10" }],
        });
        cleanups.push(() => handle.close());

        const execPromise = handle.runExecution();
        await flushMicrotasks();
        handle.abort();
        expect(seenSignals[0]?.aborted).toBe(true);
        releasePage1?.();
        const res = await execPromise;

        expect(res.stoppedReason).toBe("aborted");
        expect(offline.searchFolders).toHaveBeenCalledTimes(1);
        expect(offline.createFolder).not.toHaveBeenCalled();
    });

    it("actor-detect-disabled 提示开启演员识别开关而非误报未匹配演员目录", () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["actor", "original", "code", "custom", "strip"],
            enable115OrgActorDetect: false,
        });
        const offline = createOfflineStub("acct-1", { "10": [] });
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            items: [{ id: "ad1", fileId: "ad1", folderId: "10", isFolder: false, name: "SSIS-888.mp4", parentFolderId: "10" }],
        });
        cleanups.push(() => handle.close());

        const rowText = handle.root.querySelector('[data-jhs-org-row="ad1"]')?.textContent || "";
        expect(rowText).toContain("未开启「启用演员文件夹识别」，已回退");
        expect(rowText).not.toContain("未匹配演员目录");
    });

    it("退化 listDirectory 命中多个同名目录时拒绝复用且底栏汇总与行状态一致", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["code", "original", "strip", "actor", "custom"],
            enable115OrgKeepCode: true,
        });
        const dirs = {
            "10": [
                { fileId: "lf1", folderId: "10", name: "ABP-501.mp4", isFolder: false },
                { fileId: "lf2", folderId: "10", name: "ABP-501", isFolder: false },
                { fileId: "", folderId: "ld1", name: "ABP-501", isFolder: true },
                { fileId: "", folderId: "ld2", name: "abp-501", isFolder: true },
            ],
        };
        const offline = createOfflineStub("acct-1", dirs);
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{ id: "lf1", fileId: "lf1", folderId: "10", isFolder: false, name: "ABP-501.mp4", code: "ABP-501", parentFolderId: "10" }],
        });
        cleanups.push(() => handle.close());

        const res = await handle.runExecution();
        expect(res.succeeded).toHaveLength(0);
        expect(res.failed).toHaveLength(1);
        expect(res.failed[0].ambiguousConflict).toBe(true);
        expect(res.failed[0].truncatedConflict).toBeUndefined();
        expect(offline.createFolder).not.toHaveBeenCalled();
        const msg = "目标目录存在多个同名目录，无法确认复用目标，请前往目标目录核对";
        expect(handle.root.querySelector('[data-jhs-org-row="lf1"]')?.textContent || "").toContain(msg);
        expect(handle.root.querySelector(".jhs-115-torg__status")?.textContent || "").toContain(msg);
        expect(handle.root.querySelector(".jhs-115-torg__status")?.textContent || "").not.toContain("目录项数较多");
    });

    it("createFolder 非冲突错误零回查、不传 retryCount 并透传 expectedAccountId 与 scope", async () => {
        const cases = [
            { code: "RATE_LIMITED", message: "触发频控", expectedStop: "" },
            { code: "AUTH_REQUIRED", message: "登录失效", expectedStop: "auth-required" },
            { code: "NETWORK_ERROR", message: "网络断开", expectedStop: "" },
        ];
        for (const spec of cases) {
            const dom = createTestDom();
            cleanups.push(() => dom.window.close());
            const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
            bridge.patchWritable({
                oneOneFiveOrgOrder: ["code", "original", "strip", "actor", "custom"],
                enable115OrgKeepCode: true,
            });
            /** @type {any} */
            let capturedCtx = null;
            const offline = {
                ...createOfflineStub("acct-1", { "10": [] }),
                searchFolders: vi.fn(async () => ({ items: [], hasMore: false, nextOffset: 0, total: 0 })),
                createFolder: vi.fn(async (integrationId, name, pid, ctx) => {
                    void integrationId;
                    void name;
                    void pid;
                    capturedCtx = ctx;
                    throw Object.assign(new Error(spec.message), { code: spec.code });
                }),
            };
            const handle = open115TemplateOrganizeDialog({
                document: dom.window.document,
                offline,
                settingsBridge: bridge,
                accountId: "acct-1",
                currentFolderId: "10",
                sleep: async () => {},
                items: [{ id: `nc-${spec.code}`, fileId: `nc-${spec.code}`, folderId: "10", isFolder: false, name: "NC-001.mp4", code: "NC-001", parentFolderId: "10" }],
            });
            cleanups.push(() => handle.close());

            const res = await handle.runExecution();
            expect(offline.searchFolders).toHaveBeenCalledTimes(1);
            expect(offline.createFolder).toHaveBeenCalledTimes(1);
            expect("retryCount" in (capturedCtx || {})).toBe(false);
            expect(capturedCtx?.expectedAccountId).toBe("acct-1");
            expect(capturedCtx?.scope).toBeTruthy();
            expect(res.stoppedReason).toBe(spec.expectedStop);
            expect(res.failed).toHaveLength(1);
            expect(res.failed[0].error).toContain(spec.message);
            expect(res.failed[0].truncatedConflict).toBeUndefined();
            expect(res.failed[0].ambiguousConflict).toBeUndefined();
        }
    });

    it("codeFolderCache 按 sourceFolderId 隔离，且部分失败后重试新建缓存不复用失败目录", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["code", "original", "strip", "actor", "custom"],
            enable115OrgKeepCode: true,
        });
        /** @type {string[]} */
        const searchKeys = [];
        /** @type {string[]} */
        const createdIds = [];
        let failOnce = true;
        /** @type {Record<string, any[]>} */
        const dirs = { "10": [], "20": [] };
        const offline = {
            ...createOfflineStub("acct-1", dirs, async (integrationId, ids, targetCid) => {
                void integrationId;
                if (failOnce && ids.includes("ci-2")) {
                    failOnce = false;
                    throw Object.assign(new Error("目标移动失败"), { code: "UNSUPPORTED" });
                }
                if (!dirs[targetCid]) dirs[targetCid] = [];
                for (const id of ids) dirs[targetCid].push({ fileId: id, folderId: targetCid, name: id, isFolder: false });
                return { success: true, moved: ids.length };
            }),
            searchFolders: vi.fn(async (integrationId, keyword, opts) => {
                void integrationId;
                searchKeys.push(`${opts?.cid}:${keyword}`);
                return { items: [], hasMore: false, nextOffset: 0, total: 0 };
            }),
            createFolder: vi.fn(async (integrationId, name, pid) => {
                void integrationId;
                void name;
                const folderId = `${pid}00${createdIds.length + 1}`;
                createdIds.push(folderId);
                dirs[folderId] = [];
                return { folderId };
            }),
        };
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [
                { id: "ci-1", fileId: "ci-1", folderId: "10", isFolder: false, name: "ISO-001-a.mp4", code: "ISO-001", parentFolderId: "10" },
                { id: "ci-2", fileId: "ci-2", folderId: "20", isFolder: false, name: "iso-001-b.mp4", code: "iso-001", parentFolderId: "20" },
                { id: "ci-3", fileId: "ci-3", folderId: "10", isFolder: false, name: "iso-001-c.mp4", code: "iso-001", parentFolderId: "10" },
            ],
        });
        cleanups.push(() => handle.close());

        const firstRun = await handle.runExecution();
        expect(firstRun.succeeded).toHaveLength(2);
        expect(firstRun.failed).toHaveLength(1);
        expect(searchKeys).toEqual(["10:ISO-001", "20:iso-001"]);
        expect(createdIds).toEqual(["10001", "20002"]);

        const retryBtn = /** @type {HTMLButtonElement | null} */ (handle.root.querySelector("[data-jhs-org-retry]"));
        expect(retryBtn?.hidden).toBe(false);
        retryBtn?.click();
        await flushMicrotasks();

        expect(searchKeys).toEqual(["10:ISO-001", "20:iso-001", "20:iso-001"]);
        expect(createdIds).toEqual(["10001", "20002", "20003"]);
        expect(retryBtn?.hidden).toBe(true);
    });

    it("details 展开后 ▲/▼ 调序同步持久化，缺番号回退非 original 显示诚实提示", () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["code", "custom", "original", "actor", "strip"],
            oneOneFiveOrgTargetDir: "/目标",
            enable115OrgKeepCode: true,
        });
        const offline = createOfflineStub("acct-1", { "10": [] });
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            items: [{ id: "no-1", fileId: "no-1", folderId: "10", isFolder: false, name: "无番号.mp4", parentFolderId: "10" }],
        });
        cleanups.push(() => handle.close());

        const rowText = handle.root.querySelector('[data-jhs-org-row="no-1"]')?.textContent || "";
        expect(rowText).toContain("未识别到番号，已回退");
        expect(rowText).not.toContain("已回退原位置");

        const details = handle.root.querySelector("details");
        expect(details?.hasAttribute("open")).toBe(false);
        details?.setAttribute("open", "");
        /** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-move-down="code"]'))?.click();
        expect(handle.getOrder().slice(0, 2)).toEqual(["custom", "code"]);
        expect(bridge.getMergedSnapshot().oneOneFiveOrgOrder.slice(0, 2)).toEqual(["custom", "code"]);
        expect(details?.hasAttribute("open")).toBe(true);

        /** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-move-up="code"]'))?.click();
        expect(handle.getOrder().slice(0, 2)).toEqual(["code", "custom"]);
        expect(bridge.getMergedSnapshot().oneOneFiveOrgOrder.slice(0, 2)).toEqual(["code", "custom"]);
    });

    it("单条查重尊重 AbortSignal 在 abort 时 reject 时报已中止而非普通失败重试", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["code", "original", "strip", "actor", "custom"],
            enable115OrgKeepCode: true,
        });
        const offline = {
            ...createOfflineStub("acct-1", {
                "10": [{ fileId: "ab-rej-1", folderId: "10", name: "ABT-999.mp4", isFolder: false }],
            }),
            searchFolders: vi.fn((integrationId, keyword, opts) => {
                void integrationId;
                void keyword;
                return new Promise((resolve, reject) => {
                    void resolve;
                    const onAbort = () => reject(Object.assign(new Error("请求已取消"), { code: "ABORTED" }));
                    if (opts?.signal?.aborted) {
                        onAbort();
                        return;
                    }
                    opts?.signal?.addEventListener?.("abort", onAbort, { once: true });
                });
            }),
        };
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{ id: "ab-rej-1", fileId: "ab-rej-1", folderId: "10", isFolder: false, name: "ABT-999.mp4", code: "ABT-999", parentFolderId: "10" }],
        });
        cleanups.push(() => handle.close());

        const execPromise = handle.runExecution();
        await flushMicrotasks();
        handle.abort();
        const res = await execPromise;

        expect(offline.searchFolders).toHaveBeenCalledTimes(1);
        expect(offline.createFolder).not.toHaveBeenCalled();
        expect(res.stoppedReason).toBe("aborted");
        expect(res.stopMessage).toBe("已中止剩余整理任务");
        expect(res.failed).toHaveLength(1);
        expect(res.failed[0].error).toBe("已中止剩余整理任务");
        const statusText = handle.root.querySelector(".jhs-115-torg__status")?.textContent || "";
        expect(statusText).toBe("已中止剩余整理任务");
        expect(statusText).not.toContain("重试失败项");
    });
});

describe("template-organize-dialog: strip 模式自动规范改名与失败补跑", () => {
    /** @param {{ id: string, name: string, code: string, entries: any[], parentFolderId?: string }} spec */
    const makeStripFolderItem = ({ id, name, code, entries, parentFolderId = "10" }) => ({
        id,
        fileId: "",
        folderId: id,
        isFolder: true,
        name,
        code,
        parentFolderId,
        meta: { code, title: "示例标题" },
        tree: {
            folderId: id,
            name,
            isFolder: true,
            entries,
        },
    });

    /** @param {string} [renameTemplate] */
    const makeStripBridge = (renameTemplate = "${code}${suffix}") => {
        const bridge = new One115WebSettingsBridge({
            storage: createMemoryStorage(),
            defaults: { projection: { oneOneFiveRenameTemplate: renameTemplate } },
        });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["strip", "original", "code", "actor", "custom"],
        });
        return bridge;
    };

    it("全量成功时预览标注含待改名与非 strip 提示，执行后按 fid 顺序改名并更新状态", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = makeStripBridge("${code}${suffix}");
        const dirs = {
            "10": [{ fileId: "", folderId: "301", name: "SSIS-101-shell", isFolder: true }],
            "301": [
                { fileId: "3011", folderId: "301", name: "SSIS-101_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                { fileId: "3012", folderId: "301", name: "SSIS-101_B.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                { fileId: "3013", folderId: "301", name: "promo.txt", isFolder: false, size: 1024 },
                { fileId: "3014", folderId: "301", name: "readme.nfo", isFolder: false, size: 512 },
            ],
        };
        const offline = createOfflineStub("acct-1", dirs);
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [makeStripFolderItem({
                id: "301",
                name: "SSIS-101-shell",
                code: "SSIS-101",
                entries: [
                    { fileId: "3011", name: "SSIS-101_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                    { fileId: "3012", name: "SSIS-101_B.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                    { fileId: "3013", name: "promo.txt", isFolder: false, size: 1024 },
                    { fileId: "3014", name: "readme.nfo", isFolder: false, size: 512 },
                ],
            })],
        });
        cleanups.push(() => handle.close());

        const configText = handle.root.querySelector(".jhs-115-torg__controls")?.textContent || "";
        expect(configText).toContain("文件改名仅作用于『去外壳删空夹』模式并读取主站『重命名模板』");
        expect(configText).toContain("其他模式如需改名请使用右键『规范改名对比』");

        const initialRowText = handle.root.querySelector('[data-jhs-org-row="301"]')?.textContent || "";
        expect(initialRowText).toContain("待执行（含待改名 2 项）");

        const res = await handle.runExecution();
        expect(res.succeeded).toHaveLength(1);
        expect(res.failed).toHaveLength(0);
        expect(offline.deleteFiles).toHaveBeenNthCalledWith(1, "one115", ["3013", "3014"], expect.objectContaining({ expectedAccountId: "acct-1" }));
        expect(offline.moveItems).toHaveBeenCalledWith("one115", ["3011"], "10", expect.objectContaining({ expectedAccountId: "acct-1" }));
        expect(offline.moveItems).toHaveBeenCalledWith("one115", ["3012"], "10", expect.objectContaining({ expectedAccountId: "acct-1" }));
        expect(offline.deleteFiles).toHaveBeenNthCalledWith(2, "one115", ["301"], expect.objectContaining({ expectedAccountId: "acct-1" }));
        expect(offline.renameFile).toHaveBeenCalledTimes(2);
        expect(offline.renameFile.mock.calls.map((c) => [c[0], c[1], c[2]])).toEqual([
            ["one115", "3011", "SSIS-101-cd1.mp4"],
            ["one115", "3012", "SSIS-101-cd2.mp4"],
        ]);
        expect(offline.renameFile.mock.calls[0][3]).toEqual(expect.objectContaining({ expectedAccountId: "acct-1" }));
        expect(offline.renameFile.mock.calls[0][3].scope).toBeTruthy();

        const finalRowText = handle.root.querySelector('[data-jhs-org-row="301"]')?.textContent || "";
        expect(finalRowText).toContain("已去外壳删空夹并改名 2 项");
    });

    it("移动失败时不执行改名", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = makeStripBridge("${code}${suffix}");
        const dirs = {
            "10": [{ fileId: "", folderId: "302", name: "SSIS-102-shell", isFolder: true }],
            "302": [
                { fileId: "3021", folderId: "302", name: "SSIS-102_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
            ],
        };
        const offline = createOfflineStub("acct-1", dirs, async () => {
            throw Object.assign(new Error("移动被拒绝"), { code: "OPERATION_FAILED" });
        });
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [makeStripFolderItem({
                id: "302",
                name: "SSIS-102-shell",
                code: "SSIS-102",
                entries: [
                    { fileId: "3021", name: "SSIS-102_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                ],
            })],
        });
        cleanups.push(() => handle.close());

        const res = await handle.runExecution();
        expect(res.succeeded).toHaveLength(0);
        expect(res.failed).toHaveLength(1);
        expect(offline.renameFile).not.toHaveBeenCalled();
    });

    it("单条改名失败不中断后续条目，且点击重试跳过 deleteFiles 与 moveItems 仅补跑失败项", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = makeStripBridge("${code}${suffix}");
        const dirs = {
            "10": [
                { fileId: "", folderId: "303", name: "SSIS-103-shell", isFolder: true },
                { fileId: "", folderId: "304", name: "SSIS-104-shell", isFolder: true },
            ],
            "303": [
                { fileId: "3031", folderId: "303", name: "SSIS-103_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                { fileId: "3032", folderId: "303", name: "SSIS-103_B.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
            ],
            "304": [
                { fileId: "3041", folderId: "304", name: "SSIS-104_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
            ],
        };
        let failFirstAttempt = true;
        const offline = createOfflineStub("acct-1", dirs);
        offline.renameFile = vi.fn(async (_integrationId, fid) => {
            if (fid === "3032" && failFirstAttempt) {
                failFirstAttempt = false;
                throw Object.assign(new Error("接口限流"), { code: "RATE_LIMITED" });
            }
            return { success: true };
        });

        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [
                makeStripFolderItem({
                    id: "303",
                    name: "SSIS-103-shell",
                    code: "SSIS-103",
                    entries: [
                        { fileId: "3031", name: "SSIS-103_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                        { fileId: "3032", name: "SSIS-103_B.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                    ],
                }),
                makeStripFolderItem({
                    id: "304",
                    name: "SSIS-104-shell",
                    code: "SSIS-104",
                    entries: [
                        { fileId: "3041", name: "SSIS-104_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                    ],
                }),
            ],
        });
        cleanups.push(() => handle.close());

        const firstRes = await handle.runExecution();
        expect(firstRes.succeeded.map((it) => it.itemId)).toEqual(["304"]);
        expect(firstRes.failed.map((it) => it.itemId)).toEqual(["303"]);
        expect(offline.renameFile.mock.calls.map((c) => c[1])).toEqual(["3031", "3032", "3041"]);
        expect(handle.root.querySelector('[data-jhs-org-row="303"]')?.textContent).toContain("1 项文件改名失败（点击重试仅补改名）");
        const retryBtn = /** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-retry="true"]'));
        expect(retryBtn?.hidden).toBe(false);

        const deleteCallsBeforeRetry = offline.deleteFiles.mock.calls.length;
        const moveCallsBeforeRetry = offline.moveItems.mock.calls.length;
        const retryRes = await handle.retryFailed();
        expect(retryRes.succeeded.map((it) => it.itemId)).toEqual(["303"]);
        expect(retryRes.failed).toHaveLength(0);
        expect(offline.deleteFiles.mock.calls.length).toBe(deleteCallsBeforeRetry);
        expect(offline.moveItems.mock.calls.length).toBe(moveCallsBeforeRetry);
        expect(offline.renameFile.mock.calls.map((c) => c[1])).toEqual(["3031", "3032", "3041", "3032"]);
        expect(handle.root.querySelector('[data-jhs-org-row="303"]')?.textContent).toContain("已去外壳删空夹并改名 2 项");
    });

    it("待改名项缺少 fileId/fid/id 时显式记失败而非静默成功", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = makeStripBridge("${code}${suffix}");
        const dirs = {
            "10": [{ fileId: "", folderId: "305", name: "SSIS-105-shell", isFolder: true }],
            "305": [],
        };
        const offline = createOfflineStub("acct-1", dirs);
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [makeStripFolderItem({
                id: "305",
                name: "SSIS-105-shell",
                code: "SSIS-105",
                entries: [
                    { name: "SSIS-105_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                ],
            })],
        });
        cleanups.push(() => handle.close());

        const res = await handle.runExecution();
        expect(res.succeeded).toHaveLength(0);
        expect(res.failed).toHaveLength(1);
        expect(offline.renameFile).not.toHaveBeenCalled();
        expect(handle.root.querySelector('[data-jhs-org-row="305"]')?.textContent).toContain("1 项文件改名失败（点击重试仅补改名）");
        const retryBtn = /** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-retry="true"]'));
        expect(retryBtn?.hidden).toBe(false);
    });

    it.each([
        { label: "切号", code: "SUBMISSION_ACCOUNT_CHANGED", message: "账号变了", expectedReason: "account-changed", expectedStop: "115 账号已切换，已立即停止后续整理", expectedPendingHint: "未开始（已停止），点击重试继续" },
        { label: "LOGIN_REQUIRED", code: "LOGIN_REQUIRED", message: "请先登录", expectedReason: "auth-required", expectedStop: "115 登录态已失效，已立即停止后续整理", expectedPendingHint: "未开始（已停止），点击重试继续" },
        { label: "AUTH_REQUIRED", code: "AUTH_REQUIRED", message: "鉴权失效", expectedReason: "auth-required", expectedStop: "115 登录态已失效，已立即停止后续整理", expectedPendingHint: "未开始（已停止），点击重试继续" },
        { label: "AbortError", code: "ABORTED", name: "AbortError", message: "已取消", expectedReason: "aborted", expectedStop: "已中止剩余整理任务", expectedPendingHint: "未开始（已中止），点击重试继续" },
    ])("改名遇到 $label 立即停止并保持重试按钮可见，点击重试跳过已完成步骤仅补跑剩余改名", async ({ code, name, message, expectedReason, expectedStop, expectedPendingHint }) => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = makeStripBridge("${code}${suffix}");
        const dirs = {
            "10": [
                { fileId: "", folderId: "306", name: "SSIS-106-shell", isFolder: true },
                { fileId: "", folderId: "307", name: "SSIS-107-shell", isFolder: true },
            ],
            "306": [
                { fileId: "3061", folderId: "306", name: "SSIS-106_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                { fileId: "3062", folderId: "306", name: "SSIS-106_B.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
            ],
            "307": [
                { fileId: "3071", folderId: "307", name: "SSIS-107_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
            ],
        };
        let triggerStop = true;
        const offline = createOfflineStub("acct-1", dirs);
        offline.renameFile = vi.fn(async (_integrationId, fid) => {
            if (fid === "3061" && triggerStop) {
                triggerStop = false;
                throw Object.assign(new Error(message), { code, ...(name ? { name } : {}) });
            }
            return { success: true };
        });

        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [
                makeStripFolderItem({
                    id: "306",
                    name: "SSIS-106-shell",
                    code: "SSIS-106",
                    entries: [
                        { fileId: "3061", name: "SSIS-106_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                        { fileId: "3062", name: "SSIS-106_B.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                    ],
                }),
                makeStripFolderItem({
                    id: "307",
                    name: "SSIS-107-shell",
                    code: "SSIS-107",
                    entries: [
                        { fileId: "3071", name: "SSIS-107_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                    ],
                }),
            ],
        });
        cleanups.push(() => handle.close());

        const firstRes = await handle.runExecution();
        expect(firstRes.stoppedReason).toBe(expectedReason);
        expect(firstRes.stopMessage).toBe(expectedStop);
        expect(firstRes.failed.map((it) => it.itemId)).toEqual(["306", "307"]);
        expect(handle.root.querySelector('[data-jhs-org-row="307"]')?.textContent).toContain(expectedPendingHint);
        const retryBtn = /** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-retry="true"]'));
        expect(retryBtn?.hidden).toBe(false);

        const deleteCallsFor306 = offline.deleteFiles.mock.calls.filter((c) => c[1].includes("306")).length;
        const moveCallsFor306 = offline.moveItems.mock.calls.filter((c) => c[1].includes("3061")).length;
        expect(deleteCallsFor306).toBe(1);
        expect(moveCallsFor306).toBe(1);

        const retryRes = await handle.retryFailed();
        expect(retryRes.stoppedReason).toBe("");
        expect(retryRes.succeeded.map((it) => it.itemId)).toEqual(["306", "307"]);
        expect(offline.deleteFiles.mock.calls.filter((c) => c[1].includes("306")).length).toBe(1);
        expect(offline.moveItems.mock.calls.filter((c) => c[1].includes("3061")).length).toBe(1);
        expect(offline.renameFile.mock.calls.map((c) => c[1])).toEqual(["3061", "3061", "3062", "3071"]);
        expect(handle.root.querySelector('[data-jhs-org-row="306"]')?.textContent).toContain("已去外壳删空夹并改名 2 项");
        expect(handle.root.querySelector('[data-jhs-org-row="307"]')?.textContent).toContain("已去外壳删空夹并改名 1 项");
    });

    it("缺少 offline.renameFile 接口时显式提示并保留待补改名状态", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = makeStripBridge("${code}${suffix}");
        const dirs = {
            "10": [{ fileId: "", folderId: "308", name: "SSIS-108-shell", isFolder: true }],
            "308": [
                { fileId: "3081", folderId: "308", name: "SSIS-108_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
            ],
        };
        const offline = /** @type {any} */ (createOfflineStub("acct-1", dirs));
        delete offline.renameFile;
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [makeStripFolderItem({
                id: "308",
                name: "SSIS-108-shell",
                code: "SSIS-108",
                entries: [
                    { fileId: "3081", name: "SSIS-108_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                ],
            })],
        });
        cleanups.push(() => handle.close());

        const res = await handle.runExecution();
        expect(res.succeeded).toHaveLength(0);
        expect(res.failed).toHaveLength(1);
        expect(res.failed[0].error).toBe("当前环境不支持文件改名接口，已完成去外壳移动但未执行改名");
        expect(handle.root.querySelector('[data-jhs-org-row="308"]')?.textContent).toContain("当前环境不支持文件改名接口，已完成去外壳移动但未执行改名");
        expect(/** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-retry="true"]'))?.hidden).toBe(false);
    });

    it("original 与 code 模式不进入 strip 改名块、不触发 renameFile 且保持各自既有状态", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({
            storage: createMemoryStorage(),
            defaults: { projection: { oneOneFiveRenameTemplate: "${code}${suffix}" } },
        });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["code", "original", "strip", "actor", "custom"],
            enable115OrgKeepCode: true,
        });
        const dirs = {
            "10": [
                { fileId: "401", folderId: "10", name: "SSIS-201_A.mp4", isFolder: false },
                { fileId: "402", folderId: "10", name: "无番号杂项.mp4", isFolder: false },
            ],
        };
        const offline = createOfflineStub("acct-1", dirs);
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [
                { id: "401", fileId: "401", folderId: "10", isFolder: false, name: "SSIS-201_A.mp4", code: "SSIS-201", parentFolderId: "10" },
                { id: "402", fileId: "402", folderId: "10", isFolder: false, name: "无番号杂项.mp4", parentFolderId: "10" },
            ],
        });
        cleanups.push(() => handle.close());

        expect(handle.root.querySelector('[data-jhs-org-row="401"]')?.textContent).not.toContain("含待改名");
        expect(handle.root.querySelector('[data-jhs-org-row="402"]')?.textContent).not.toContain("含待改名");

        const res = await handle.runExecution();
        expect(res.succeeded).toHaveLength(2);
        expect(res.failed).toHaveLength(0);
        expect(offline.renameFile).not.toHaveBeenCalled();
        expect(handle.root.querySelector('[data-jhs-org-row="401"]')?.textContent).toContain("已完成");
        expect(handle.root.querySelector('[data-jhs-org-row="402"]')?.textContent).toContain("保持原位置");
    });

    it("预览仅统计实际需要改名的非文件夹文件（跳过同名与未知项）", () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = makeStripBridge("${code}${suffix}");
        const offline = createOfflineStub("acct-1", { "10": [] });
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            items: [makeStripFolderItem({
                id: "309",
                name: "SSIS-109-shell",
                code: "SSIS-109",
                entries: [
                    { fileId: "3091", name: "SSIS-109.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                    { fileId: "3092", name: "SSIS-109_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                    { fileId: "3093", name: "unknown-note.bin", isFolder: false, size: 1500 * 1024 * 1024 },
                ],
            })],
        });
        cleanups.push(() => handle.close());

        const rowText = handle.root.querySelector('[data-jhs-org-row="309"]')?.textContent || "";
        expect(rowText).toContain("待执行（含待改名 1 项）");
    });

    it("扁平文件夹条目结合默认空模板会按需懒加载目录树并执行规范改名", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({
            storage: createMemoryStorage(),
            defaults: { projection: { oneOneFiveRenameTemplate: "" } },
        });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["strip", "original", "code", "actor", "custom"],
        });
        const dirs = {
            "10": [{ fileId: "", folderId: "501", name: "SSIS-501-shell", isFolder: true }],
            "501": [
                { fileId: "5011", folderId: "501", name: "SSIS-501_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                { fileId: "5012", folderId: "501", name: "SSIS-501_B.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                { fileId: "5013", folderId: "501", name: "promo.txt", isFolder: false, size: 512 },
            ],
        };
        const offline = createOfflineStub("acct-1", dirs);
        const handle = /** @type {any} */ (open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{
                id: "501",
                fileId: "",
                folderId: "501",
                parentFolderId: "10",
                name: "SSIS-501-shell",
                isFolder: true,
                ext: "",
            }],
        }));
        cleanups.push(() => handle.close());

        await handle.waitForTreeLoads();
        expect(offline.listDirectory).toHaveBeenCalledWith("one115", "501", expect.objectContaining({ offset: 0, limit: 100 }));
        const previewRow = handle.root.querySelector('[data-jhs-org-row="501"]')?.textContent || "";
        expect(previewRow).toContain("待执行（含待改名 2 项）");

        const res = await handle.runExecution();
        expect(res.succeeded).toHaveLength(1);
        expect(res.failed).toHaveLength(0);
        expect(offline.deleteFiles).toHaveBeenNthCalledWith(1, "one115", ["5013"], expect.objectContaining({ expectedAccountId: "acct-1" }));
        expect(offline.moveItems).toHaveBeenCalledWith("one115", ["5011"], "10", expect.objectContaining({ expectedAccountId: "acct-1" }));
        expect(offline.moveItems).toHaveBeenCalledWith("one115", ["5012"], "10", expect.objectContaining({ expectedAccountId: "acct-1" }));
        expect(offline.deleteFiles).toHaveBeenNthCalledWith(2, "one115", ["501"], expect.objectContaining({ expectedAccountId: "acct-1" }));
        expect(offline.renameFile.mock.calls.map((c) => [c[0], c[1], c[2]])).toEqual([
            ["one115", "5011", "SSIS-501-cd1.mp4"],
            ["one115", "5012", "SSIS-501-cd2.mp4"],
        ]);
        expect(handle.root.querySelector('[data-jhs-org-row="501"]')?.textContent).toContain("已去外壳删空夹并改名 2 项");
    });

    it("元数据缺失与渲染为空时在警告栏、预览及终态如实提示且不误报无关项", async () => {
        // 1. 无 meta + ${actor}-${code}${suffix}-${title}
        {
            const dom = createTestDom();
            cleanups.push(() => dom.window.close());
            const bridge = makeStripBridge("${actor}-${code}${suffix}-${title}");
            const dirs = {
                "10": [{ fileId: "", folderId: "511", name: "SSIS-511-shell", isFolder: true }],
                "511": [{ fileId: "5111", folderId: "511", name: "SSIS-511_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 }],
            };
            const offline = createOfflineStub("acct-1", dirs);
            const handle = open115TemplateOrganizeDialog({
                document: dom.window.document,
                offline,
                settingsBridge: bridge,
                accountId: "acct-1",
                currentFolderId: "10",
                sleep: async () => {},
                items: [{
                    id: "511",
                    fileId: "",
                    folderId: "511",
                    isFolder: true,
                    name: "SSIS-511-shell",
                    code: "SSIS-511",
                    parentFolderId: "10",
                    tree: {
                        folderId: "511",
                        name: "SSIS-511-shell",
                        isFolder: true,
                        entries: [{ fileId: "5111", name: "SSIS-511_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 }],
                    },
                }],
            });
            cleanups.push(() => handle.close());
            const warn = /** @type {HTMLElement | null} */ (handle.root.querySelector('[data-jhs-org-meta-warning="true"]'));
            expect(warn?.hidden).toBe(false);
            expect(warn?.textContent).toContain("title、actor");
            const previewText = handle.root.querySelector('[data-jhs-org-row="511"]')?.textContent || "";
            expect(previewText).toContain("缺 title、actor 将留空");
            await handle.runExecution();
            const finalText = handle.root.querySelector('[data-jhs-org-row="511"]')?.textContent || "";
            expect(finalText).toContain("（缺 title、actor 已留空，完整命名请用右键「规范改名对比」）");
        }

        // 2. 部分 meta（缺 actor）
        {
            const dom = createTestDom();
            cleanups.push(() => dom.window.close());
            const bridge = makeStripBridge("${actor}-${code}${suffix}-${title}");
            const dirs = {
                "10": [{ fileId: "", folderId: "512", name: "SSIS-512-shell", isFolder: true }],
                "512": [{ fileId: "5121", folderId: "512", name: "SSIS-512_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 }],
            };
            const offline = createOfflineStub("acct-1", dirs);
            const handle = open115TemplateOrganizeDialog({
                document: dom.window.document,
                offline,
                settingsBridge: bridge,
                accountId: "acct-1",
                currentFolderId: "10",
                sleep: async () => {},
                items: [{
                    id: "512",
                    fileId: "",
                    folderId: "512",
                    isFolder: true,
                    name: "SSIS-512-shell",
                    code: "SSIS-512",
                    parentFolderId: "10",
                    meta: { code: "SSIS-512", title: "标题乙" },
                    tree: {
                        folderId: "512",
                        name: "SSIS-512-shell",
                        isFolder: true,
                        entries: [{ fileId: "5121", name: "SSIS-512_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 }],
                    },
                }],
            });
            cleanups.push(() => handle.close());
            const warn = /** @type {HTMLElement | null} */ (handle.root.querySelector('[data-jhs-org-meta-warning="true"]'));
            expect(warn?.hidden).toBe(false);
            expect(warn?.textContent).toContain("actor");
            expect(warn?.textContent).not.toContain("title");
            expect(handle.root.querySelector('[data-jhs-org-row="512"]')?.textContent).toContain("缺 actor 将留空");
            await handle.runExecution();
            expect(handle.root.querySelector('[data-jhs-org-row="512"]')?.textContent).toContain("（缺 actor 已留空，完整命名请用右键「规范改名对比」）");
        }

        // 3. 无 meta + ${titlezh} -> 渲染为空跳过
        {
            const dom = createTestDom();
            cleanups.push(() => dom.window.close());
            const bridge = makeStripBridge("${titlezh}");
            const dirs = {
                "10": [{ fileId: "", folderId: "513", name: "SSIS-513-shell", isFolder: true }],
                "513": [{ fileId: "5131", folderId: "513", name: "SSIS-513_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 }],
            };
            const offline = createOfflineStub("acct-1", dirs);
            const handle = open115TemplateOrganizeDialog({
                document: dom.window.document,
                offline,
                settingsBridge: bridge,
                accountId: "acct-1",
                currentFolderId: "10",
                sleep: async () => {},
                items: [{
                    id: "513",
                    fileId: "",
                    folderId: "513",
                    isFolder: true,
                    name: "SSIS-513-shell",
                    code: "SSIS-513",
                    parentFolderId: "10",
                    tree: {
                        folderId: "513",
                        name: "SSIS-513-shell",
                        isFolder: true,
                        entries: [{ fileId: "5131", name: "SSIS-513_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 }],
                    },
                }],
            });
            cleanups.push(() => handle.close());
            expect(handle.root.querySelector('[data-jhs-org-row="513"]')?.textContent).toContain("1 项缺元数据渲染为空将跳过");
            await handle.runExecution();
            expect(offline.renameFile).not.toHaveBeenCalled();
            expect(handle.root.querySelector('[data-jhs-org-row="513"]')?.textContent).toContain("已去外壳删空夹（1 项缺元数据渲染为空未改名，请用右键「规范改名对比」补全）");
        }

        // 4. titleZh 为空回退小写 titlezh；两者均空则 empty-target 且 missingMetaVars 为 ["titlezh"]
        {
            const dom = createTestDom();
            cleanups.push(() => dom.window.close());
            const bridge = makeStripBridge("${actor}-${titlezh}");
            const offline = createOfflineStub("acct-1", {
                "10": [{ fileId: "", folderId: "514", name: "SSIS-105-shell", isFolder: true }],
                "514": [{ fileId: "5141", folderId: "514", name: "SSIS-105_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 }],
            });
            const handle = open115TemplateOrganizeDialog({
                document: dom.window.document,
                offline,
                settingsBridge: bridge,
                accountId: "acct-1",
                currentFolderId: "10",
                sleep: async () => {},
                items: [{
                    id: "514",
                    fileId: "",
                    folderId: "514",
                    isFolder: true,
                    name: "SSIS-105-shell",
                    code: "SSIS-105",
                    parentFolderId: "10",
                    meta: { code: "SSIS-105", actor: "演员甲", title: "", titleZh: "", titlezh: "中文译名" },
                    tree: {
                        folderId: "514",
                        name: "SSIS-105-shell",
                        isFolder: true,
                        entries: [{ fileId: "5141", name: "SSIS-105_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 }],
                    },
                }],
            });
            cleanups.push(() => handle.close());
            expect(/** @type {HTMLElement | null} */ (handle.root.querySelector('[data-jhs-org-meta-warning="true"]'))?.hidden).toBe(true);
            await handle.runExecution();
            expect(offline.renameFile).toHaveBeenCalledWith("one115", "5141", "演员甲-中文译名.mp4", expect.anything());
        }
        {
            const dom = createTestDom();
            cleanups.push(() => dom.window.close());
            const bridge = makeStripBridge("${titlezh}");
            const offline = createOfflineStub("acct-1", {
                "10": [{ fileId: "", folderId: "515", name: "SSIS-105-shell", isFolder: true }],
                "515": [{ fileId: "5151", folderId: "515", name: "SSIS-105_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 }],
            });
            const handle = open115TemplateOrganizeDialog({
                document: dom.window.document,
                offline,
                settingsBridge: bridge,
                accountId: "acct-1",
                currentFolderId: "10",
                sleep: async () => {},
                items: [{
                    id: "515",
                    fileId: "",
                    folderId: "515",
                    isFolder: true,
                    name: "SSIS-105-shell",
                    code: "SSIS-105",
                    parentFolderId: "10",
                    meta: { code: "SSIS-105", title: "", titleZh: "", titlezh: "" },
                    tree: {
                        folderId: "515",
                        name: "SSIS-105-shell",
                        isFolder: true,
                        entries: [{ fileId: "5151", name: "SSIS-105_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 }],
                    },
                }],
            });
            cleanups.push(() => handle.close());
            const warn = /** @type {HTMLElement | null} */ (handle.root.querySelector('[data-jhs-org-meta-warning="true"]'));
            expect(warn?.hidden).toBe(false);
            expect(warn?.textContent).toContain("（titlezh）");
            expect(handle.getPlan()[0].planTree.renames[0].reason).toBe("empty-target");
        }

        // 5. FC2 别名码与哨兵码保留元数据且不误报警
        {
            const dom = createTestDom();
            cleanups.push(() => dom.window.close());
            const bridge = makeStripBridge("${actor}-${code}${suffix}-${title}");
            const offline = createOfflineStub("acct-1", {
                "10": [
                    { fileId: "", folderId: "516", name: "FC2-123-shell", isFolder: true },
                    { fileId: "", folderId: "517", name: "SSIS-105-shell", isFolder: true },
                ],
                "516": [{ fileId: "5161", folderId: "516", name: "FC2-123_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 }],
                "517": [{ fileId: "5171", folderId: "517", name: "SSIS-105_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 }],
            });
            const handle = open115TemplateOrganizeDialog({
                document: dom.window.document,
                offline,
                settingsBridge: bridge,
                accountId: "acct-1",
                currentFolderId: "10",
                sleep: async () => {},
                items: [
                    {
                        id: "516",
                        fileId: "",
                        folderId: "516",
                        isFolder: true,
                        name: "FC2-123-shell",
                        code: "FC2-123",
                        parentFolderId: "10",
                        meta: { code: "FC2-123", title: "标题", actor: "演员甲" },
                        tree: {
                            folderId: "516",
                            name: "FC2-123-shell",
                            isFolder: true,
                            entries: [{ fileId: "5161", name: "FC2-123_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 }],
                        },
                    },
                    {
                        id: "517",
                        fileId: "",
                        folderId: "517",
                        isFolder: true,
                        name: "SSIS-105-shell",
                        code: "SSIS-105",
                        parentFolderId: "10",
                        meta: { code: "未知", title: "标题", actor: "演员甲" },
                        tree: {
                            folderId: "517",
                            name: "SSIS-105-shell",
                            isFolder: true,
                            entries: [{ fileId: "5171", name: "SSIS-105_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 }],
                        },
                    },
                ],
            });
            cleanups.push(() => handle.close());
            expect(/** @type {HTMLElement | null} */ (handle.root.querySelector('[data-jhs-org-meta-warning="true"]'))?.hidden).toBe(true);
            await handle.runExecution();
            expect(offline.renameFile).toHaveBeenCalledWith("one115", "5161", "演员甲-FC2-PPV-123-cd1-标题.mp4", expect.anything());
            expect(offline.renameFile).toHaveBeenCalledWith("one115", "5171", "演员甲-SSIS-105-cd1-标题.mp4", expect.anything());
        }

        // 6. 无 meta 空文件夹与无 code 的 unverified 视频不误报缺失
        {
            const dom = createTestDom();
            cleanups.push(() => dom.window.close());
            const bridge = makeStripBridge("${actor}-${code}${suffix}-${title}");
            const offline = createOfflineStub("acct-1", { "10": [] });
            const handle = open115TemplateOrganizeDialog({
                document: dom.window.document,
                offline,
                settingsBridge: bridge,
                accountId: "acct-1",
                currentFolderId: "10",
                items: [
                    {
                        id: "518",
                        fileId: "",
                        folderId: "518",
                        isFolder: true,
                        name: "SSIS-518-empty",
                        code: "SSIS-518",
                        parentFolderId: "10",
                        tree: { folderId: "518", name: "SSIS-518-empty", isFolder: true, entries: [] },
                    },
                    {
                        id: "519",
                        fileId: "",
                        folderId: "519",
                        isFolder: true,
                        name: "SSIS-519-unverified",
                        code: "SSIS-519",
                        parentFolderId: "10",
                        meta: { title: "标题", actor: "演员甲" },
                        tree: {
                            folderId: "519",
                            name: "SSIS-519-unverified",
                            isFolder: true,
                            entries: [{ fileId: "5191", name: "无番号视频.mp4", isFolder: false, size: 1500 * 1024 * 1024 }],
                        },
                    },
                ],
            });
            cleanups.push(() => handle.close());
            expect(/** @type {HTMLElement | null} */ (handle.root.querySelector('[data-jhs-org-meta-warning="true"]'))?.hidden).toBe(true);
            expect(handle.root.querySelector('[data-jhs-org-row="518"]')?.textContent).not.toContain("缺 ");
            expect(handle.root.querySelector('[data-jhs-org-row="519"]')?.textContent).not.toContain("缺 ");
        }
    });

    it("默认非 strip 顺序零请求、重排不重复请求、单文件回退文案准确", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["original", "strip", "code", "actor", "custom"],
        });
        const offline = createOfflineStub("acct-1", {
            "520": [{ fileId: "5201", folderId: "520", name: "SSIS-520.mp4", isFolder: false, size: 1500 * 1024 * 1024 }],
        });
        const handle = /** @type {any} */ (open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            items: [
                { id: "520", fileId: "", folderId: "520", parentFolderId: "10", name: "SSIS-520-shell", isFolder: true, ext: "" },
                { id: "521", fileId: "521", folderId: "10", parentFolderId: "10", name: "SSIS-521.mp4", isFolder: false, ext: "mp4" },
            ],
        }));
        cleanups.push(() => handle.close());

        expect(offline.listDirectory).not.toHaveBeenCalled();
        /** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-move-up="strip"]'))?.click();
        await handle.waitForTreeLoads();
        expect(offline.listDirectory).toHaveBeenCalledTimes(1);
        expect(handle.root.querySelector('[data-jhs-org-row="521"]')?.textContent).toContain("仅文件夹支持去外壳删空夹，已回退");
        expect(handle.root.querySelector('[data-jhs-org-row="521"]')?.textContent).not.toContain("当前目录不满足去外壳条件");

        // 重排回 original 再移回 strip 不重复请求已缓存目录
        /** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-move-down="strip"]'))?.click();
        /** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-move-up="strip"]'))?.click();
        await handle.waitForTreeLoads();
        expect(offline.listDirectory).toHaveBeenCalledTimes(1);
    });

    it("目录树读取遇超限、环检测、限流、切号、鉴权与缺接口时均 fail-closed 且不误删空夹", async () => {
        const cases = [
            {
                label: "max-depth",
                setup: () => createOfflineStub("acct-1", {}),
                overrideList: (/** @type {any} */ offline) => {
                    offline.listDirectory = vi.fn(async (_id, cid) => ({
                        items: [{ fileId: "", folderId: `${cid}-d`, name: `sub-${cid}`, isFolder: true }],
                        hasMore: false,
                        nextOffset: 1,
                    }));
                },
                expectedText: "超过最大递归深度 4 层",
            },
            {
                label: "max-folders",
                setup: () => createOfflineStub("acct-1", {}),
                overrideList: (/** @type {any} */ offline) => {
                    offline.listDirectory = vi.fn(async (_id, cid) => ({
                        items: cid === "601"
                            ? Array.from({ length: 41 }, (_, i) => ({ fileId: "", folderId: `sub-${i}`, name: `d-${i}`, isFolder: true }))
                            : [],
                        hasMore: false,
                        nextOffset: 0,
                    }));
                },
                expectedText: "超过最大子目录扫描数 40 个",
            },
            {
                label: "max-pages",
                setup: () => createOfflineStub("acct-1", {}),
                overrideList: (/** @type {any} */ offline) => {
                    offline.listDirectory = vi.fn(async (_id, _cid, opts) => ({
                        items: [{ fileId: `f-${opts?.offset ?? 0}`, folderId: "601", name: `v-${opts?.offset ?? 0}.mp4`, isFolder: false, size: 100 }],
                        hasMore: true,
                        nextOffset: (opts?.offset ?? 0) + 1,
                    }));
                },
                expectedText: "单目录超过 500 项或分页异常",
            },
            {
                label: "max-entries",
                setup: () => createOfflineStub("acct-1", {}),
                overrideList: (/** @type {any} */ offline) => {
                    let seq = 0;
                    offline.listDirectory = vi.fn(async (_id, cid) => {
                        if (cid === "601") {
                            return {
                                items: Array.from({ length: 16 }, (_, i) => ({ fileId: "", folderId: `e-${i}`, name: `e-${i}`, isFolder: true })),
                                hasMore: false,
                                nextOffset: 16,
                            };
                        }
                        return {
                            items: Array.from({ length: 100 }, (_, i) => {
                                seq += 1;
                                return { fileId: `ef-${seq}`, folderId: cid, name: `v-${seq}-${i}.mp4`, isFolder: false, size: 100 };
                            }),
                            hasMore: false,
                            nextOffset: 100,
                        };
                    });
                },
                expectedText: "单文件夹累计超过 1500 项",
            },
            {
                label: "cycle-detected",
                setup: () => createOfflineStub("acct-1", {}),
                overrideList: (/** @type {any} */ offline) => {
                    offline.listDirectory = vi.fn(async () => ({
                        items: [{ fileId: "", folderId: "601", name: "self", isFolder: true }],
                        hasMore: false,
                        nextOffset: 1,
                    }));
                },
                expectedText: "检测到重复子目录引用",
            },
            {
                label: "rate-limited",
                setup: () => createOfflineStub("acct-1", {}),
                overrideList: (/** @type {any} */ offline) => {
                    offline.listDirectory = vi.fn(async () => {
                        throw Object.assign(new Error("限流"), { code: "RATE_LIMITED" });
                    });
                },
                expectedText: "读取目录触发限流",
            },
            {
                label: "account-changed",
                setup: () => createOfflineStub("acct-1", {}),
                overrideList: (/** @type {any} */ offline) => {
                    offline.listDirectory = vi.fn(async () => {
                        throw Object.assign(new Error("切号"), { code: "SUBMISSION_ACCOUNT_CHANGED" });
                    });
                },
                expectedText: "115 账号已切换，已立即停止读取目录",
            },
            {
                label: "auth-required",
                setup: () => createOfflineStub("acct-1", {}),
                overrideList: (/** @type {any} */ offline) => {
                    offline.listDirectory = vi.fn(async () => {
                        throw Object.assign(new Error("失效"), { code: "LOGIN_REQUIRED" });
                    });
                },
                expectedText: "115 登录态已失效，已立即停止读取目录",
            },
            {
                label: "missing-listDirectory",
                setup: () => createOfflineStub("acct-1", {}),
                overrideList: (/** @type {any} */ offline) => {
                    delete offline.listDirectory;
                },
                expectedText: "当前环境缺少目录读取接口",
            },
        ];

        for (const tc of cases) {
            const dom = createTestDom();
            cleanups.push(() => dom.window.close());
            const bridge = makeStripBridge();
            const offline = tc.setup();
            tc.overrideList(offline);
            const handle = /** @type {any} */ (open115TemplateOrganizeDialog({
                document: dom.window.document,
                offline,
                settingsBridge: bridge,
                accountId: "acct-1",
                currentFolderId: "10",
                items: [{ id: "601", fileId: "", folderId: "601", parentFolderId: "10", name: "SSIS-601-shell", isFolder: true, ext: "" }],
            }));
            cleanups.push(() => handle.close());
            await handle.waitForTreeLoads();
            expect(handle.root.querySelector('[data-jhs-org-row="601"]')?.textContent, tc.label).toContain(tc.expectedText);
            await handle.runExecution();
            expect(offline.deleteFiles, tc.label).not.toHaveBeenCalled();
            expect(offline.renameFile, tc.label).not.toHaveBeenCalled();
        }
    });

    it("树加载中止后抑制自动重拉，移出/移回 strip 按钮与状态严格同步，点击重试恢复", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = makeStripBridge();
        /** @type {Array<() => void>} */
        const releases = [];
        let callCount = 0;
        const offline = createOfflineStub("acct-1", {});
        offline.listDirectory = vi.fn(async (_id, cid) => {
            callCount += 1;
            if (callCount <= 2) {
                await new Promise((resolve) => {
                    releases.push(() => resolve(undefined));
                });
                return {
                    items: [{ fileId: `${cid}1`, folderId: cid, name: `SSIS-${cid}.mp4`, isFolder: false, size: 1500 * 1024 * 1024 }],
                    hasMore: false,
                    nextOffset: 1,
                };
            }
            return {
                items: [{ fileId: `${cid}1`, folderId: cid, name: `SSIS-${cid}.mp4`, isFolder: false, size: 1500 * 1024 * 1024 }],
                hasMore: false,
                nextOffset: 1,
            };
        });

        const handle = /** @type {any} */ (open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            items: [
                { id: "701", fileId: "", folderId: "701", parentFolderId: "10", name: "SSIS-701-shell", isFolder: true, ext: "" },
                { id: "702", fileId: "", folderId: "702", parentFolderId: "10", name: "SSIS-702-shell", isFolder: true, ext: "" },
                { id: "703", fileId: "", folderId: "703", parentFolderId: "10", name: "SSIS-703-shell", isFolder: true, ext: "" },
            ],
        }));
        cleanups.push(() => handle.close());

        await flushMicrotasks();
        const abortBtn = /** @type {HTMLButtonElement | null} */ (Array.from(handle.root.querySelectorAll("button")).find((b) => b.textContent === "中止") || null);
        expect(abortBtn?.hidden).toBe(false);
        abortBtn?.click();
        for (const release of releases) release();
        await handle.waitForTreeLoads();

        const callsAfterAbort = callCount;
        expect(callsAfterAbort).toBe(2);
        const statusEl = handle.root.querySelector(".jhs-115-torg__status");
        expect(statusEl?.textContent).toBe("已中止读取目录内容，可点击「重试加载目录」继续");
        const reloadBtn = /** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-reload-trees="true"]'));
        expect(reloadBtn?.hidden).toBe(false);

        // 将 strip 移出生效位（下移到 original 后）
        /** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-move-down="strip"]'))?.click();
        expect(reloadBtn?.hidden).toBe(true);
        expect(statusEl?.textContent).toBe("");
        // 程序直调隐藏按钮时重置文案且不发请求
        reloadBtn?.click();
        expect(statusEl?.textContent).toBe("当前模式无需读取目录内容");
        expect(callCount).toBe(callsAfterAbort);

        // 移回 strip 首位仍保持中止抑制不发请求，但重试按钮复现
        /** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-move-up="strip"]'))?.click();
        await handle.waitForTreeLoads();
        expect(callCount).toBe(callsAfterAbort);
        expect(reloadBtn?.hidden).toBe(false);

        // 显式点击重试加载目录后恢复拉取
        reloadBtn?.click();
        await handle.waitForTreeLoads();
        expect(callCount).toBeGreaterThan(callsAfterAbort);
        expect(reloadBtn?.hidden).toBe(true);
    });

    it("多轮部分改名失败累计总数且待补改名期间锁定控件防脱节", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = makeStripBridge("${code}${suffix}");
        const dirs = {
            "10": [{ fileId: "", folderId: "801", name: "SSIS-801-shell", isFolder: true }],
            "801": [
                { fileId: "8011", folderId: "801", name: "SSIS-801_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                { fileId: "8012", folderId: "801", name: "SSIS-801_B.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                { fileId: "8013", folderId: "801", name: "SSIS-801_C.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
            ],
        };
        const offline = createOfflineStub("acct-1", dirs);
        let round = 0;
        offline.renameFile = vi.fn(async (_id, fid) => {
            if (round === 0 && (fid === "8012" || fid === "8013")) {
                throw Object.assign(new Error("临时失败"), { code: "RATE_LIMITED" });
            }
            if (round === 1 && fid === "8013") {
                throw Object.assign(new Error("再次失败"), { code: "RATE_LIMITED" });
            }
            return { success: true };
        });

        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [makeStripFolderItem({
                id: "801",
                name: "SSIS-801-shell",
                code: "SSIS-801",
                entries: [
                    { fileId: "8011", name: "SSIS-801_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                    { fileId: "8012", name: "SSIS-801_B.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                    { fileId: "8013", name: "SSIS-801_C.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                ],
            })],
        });
        cleanups.push(() => handle.close());

        const r1 = await handle.runExecution();
        expect(r1.failed).toHaveLength(1);
        const lockHint = /** @type {HTMLElement | null} */ (handle.root.querySelector('[data-jhs-org-pending-lock-hint="true"]'));
        expect(lockHint?.hidden).toBe(false);
        expect(/** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-run="true"]'))?.disabled).toBe(true);
        expect(/** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-pick-dir="true"]'))?.disabled).toBe(true);
        expect(/** @type {HTMLInputElement | null} */ (handle.root.querySelector('[data-jhs-org-actor-detect="true"]'))?.disabled).toBe(true);
        expect(/** @type {HTMLInputElement | null} */ (handle.root.querySelector('[data-jhs-org-keep-code="true"]'))?.disabled).toBe(true);
        expect(/** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-move-down="strip"]'))?.disabled).toBe(true);

        // 绕过按钮禁用直接调用 runExecution 仍强制走 strip 补跑，绝不覆盖为「保持原位置」
        round = 1;
        const r2 = await handle.runExecution();
        expect(r2.failed).toHaveLength(1);
        expect(handle.root.querySelector('[data-jhs-org-row="801"]')?.textContent).not.toContain("保持原位置");
        expect(handle.root.querySelector('[data-jhs-org-row="801"]')?.textContent).toContain("1 项文件改名失败");

        round = 2;
        const r3 = await handle.retryFailed();
        expect(r3.succeeded).toHaveLength(1);
        expect(r3.failed).toHaveLength(0);
        expect(handle.root.querySelector('[data-jhs-org-row="801"]')?.textContent).toContain("已去外壳删空夹并改名 3 项");
        expect(lockHint?.hidden).toBe(true);
        expect(/** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-run="true"]'))?.disabled).toBe(false);
        expect(/** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-pick-dir="true"]'))?.disabled).toBe(false);
        expect(/** @type {HTMLInputElement | null} */ (handle.root.querySelector('[data-jhs-org-actor-detect="true"]'))?.disabled).toBe(false);
        expect(/** @type {HTMLInputElement | null} */ (handle.root.querySelector('[data-jhs-org-keep-code="true"]'))?.disabled).toBe(false);
    });

    it("并发读取目录首项抛出外部 AbortError 时立即停止派发剩余条目且保持中止提示", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = makeStripBridge();
        /** @type {string[]} */
        const requested = [];
        let releaseSecond = () => {};
        const offline = createOfflineStub("acct-1", {});
        offline.listDirectory = vi.fn(async (_id, cid) => {
            requested.push(String(cid));
            if (cid === "911") {
                throw Object.assign(new Error("外部取消"), { name: "AbortError", code: "ABORTED" });
            }
            if (cid === "912") {
                await new Promise((resolve) => {
                    releaseSecond = () => resolve(undefined);
                });
                return {
                    items: [{ fileId: "9121", folderId: "912", name: "SSIS-912.mp4", isFolder: false, size: 1500 * 1024 * 1024 }],
                    hasMore: false,
                    nextOffset: 1,
                };
            }
            return { items: [], hasMore: false, nextOffset: 0 };
        });

        const handle = /** @type {any} */ (open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            items: [
                { id: "911", fileId: "", folderId: "911", parentFolderId: "10", name: "SSIS-911-shell", isFolder: true, ext: "" },
                { id: "912", fileId: "", folderId: "912", parentFolderId: "10", name: "SSIS-912-shell", isFolder: true, ext: "" },
                { id: "913", fileId: "", folderId: "913", parentFolderId: "10", name: "SSIS-913-shell", isFolder: true, ext: "" },
            ],
        }));
        cleanups.push(() => handle.close());

        await flushMicrotasks();
        releaseSecond();
        await handle.waitForTreeLoads();

        expect(requested).toEqual(["911", "912"]);
        expect(requested).not.toContain("913");
        const statusText = handle.root.querySelector(".jhs-115-torg__status")?.textContent || "";
        expect(statusText).toBe("已中止读取目录内容，可点击「重试加载目录」继续");
        expect(statusText).not.toContain("已加载");
        const reloadBtn = /** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-reload-trees="true"]'));
        expect(reloadBtn?.hidden).toBe(false);
    });

    it("限流与熔断横幅移出 strip 自动清屏，而切号与鉴权失效全局停批告警仍保留", async () => {
        for (const tc of [
            { label: "RATE_LIMITED", code: "RATE_LIMITED", message: "请求过快", shouldClear: true, expectedBefore: "请求过快" },
            { label: "CIRCUIT_OPEN", code: "CIRCUIT_OPEN", message: "通道冷却中", shouldClear: true, expectedBefore: "通道冷却中" },
            { label: "SUBMISSION_ACCOUNT_CHANGED", code: "SUBMISSION_ACCOUNT_CHANGED", message: "账号变化", shouldClear: false, expectedBefore: "115 账号已切换，已立即停止读取目录" },
            { label: "LOGIN_REQUIRED", code: "LOGIN_REQUIRED", message: "未登录", shouldClear: false, expectedBefore: "115 登录态已失效，已立即停止读取目录" },
        ]) {
            const dom = createTestDom();
            cleanups.push(() => dom.window.close());
            const bridge = makeStripBridge();
            const offline = createOfflineStub("acct-1", {});
            offline.listDirectory = vi.fn(async () => {
                throw Object.assign(new Error(tc.message), { code: tc.code });
            });
            const handle = /** @type {any} */ (open115TemplateOrganizeDialog({
                document: dom.window.document,
                offline,
                settingsBridge: bridge,
                accountId: "acct-1",
                currentFolderId: "10",
                items: [{ id: "921", fileId: "", folderId: "921", parentFolderId: "10", name: "SSIS-921-shell", isFolder: true, ext: "" }],
            }));
            cleanups.push(() => handle.close());
            await handle.waitForTreeLoads();

            const statusEl = handle.root.querySelector(".jhs-115-torg__status");
            expect(statusEl?.textContent, tc.label).toBe(tc.expectedBefore);
            expect(statusEl?.textContent, tc.label).not.toContain("重试加载目录");
            const reloadBtn = /** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-reload-trees="true"]'));
            expect(reloadBtn?.hidden, tc.label).toBe(false);

            /** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-move-down="strip"]'))?.click();
            expect(reloadBtn?.hidden, tc.label).toBe(true);
            if (tc.shouldClear) {
                expect(statusEl?.textContent, tc.label).toBe("");
            } else {
                expect(statusEl?.textContent, tc.label).toBe(tc.expectedBefore);
            }
        }
    });

    it("目录读取失败后已回退完成原位置的条目隐藏重试加载按钮且直调点击零重发", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = makeStripBridge();
        let listCalls = 0;
        const offline = createOfflineStub("acct-1", {});
        offline.listDirectory = vi.fn(async () => {
            listCalls += 1;
            throw Object.assign(new Error("网络断开"), { code: "NETWORK_ERROR" });
        });
        const handle = /** @type {any} */ (open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            items: [{ id: "931", fileId: "", folderId: "931", parentFolderId: "10", name: "SSIS-931-shell", isFolder: true, ext: "" }],
        }));
        cleanups.push(() => handle.close());
        await handle.waitForTreeLoads();

        const reloadBtn = /** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-reload-trees="true"]'));
        expect(listCalls).toBe(1);
        expect(reloadBtn?.hidden).toBe(false);

        const execRes = await handle.runExecution();
        expect(execRes.succeeded).toHaveLength(1);
        expect(handle.root.querySelector('[data-jhs-org-row="931"]')?.textContent).toContain("保持原位置");
        expect(reloadBtn?.hidden).toBe(true);

        // 程序直调隐藏按钮不重发请求且保持当前模式提示
        reloadBtn?.click();
        await handle.waitForTreeLoads();
        expect(listCalls).toBe(1);
        expect(handle.root.querySelector(".jhs-115-torg__status")?.textContent).toBe("当前模式无需读取目录内容");

        // 重排回 strip 也不应自动重发已完成条目的目录读取
        /** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-move-down="strip"]'))?.click();
        /** @type {HTMLButtonElement | null} */ (handle.root.querySelector('[data-jhs-org-move-up="strip"]'))?.click();
        await handle.waitForTreeLoads();
        expect(listCalls).toBe(1);
        expect(reloadBtn?.hidden).toBe(true);
    });

    it("strip 模式在空 accountId 下前置阻断，零删改零移动且提示确认账号", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = makeStripBridge("${code}${suffix}");
        const dirs = {
            "10": [{ fileId: "", folderId: "941", name: "SSIS-941-shell", isFolder: true }],
            "941": [
                { fileId: "9411", folderId: "941", name: "SSIS-941.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                { fileId: "9412", folderId: "941", name: "promo.txt", isFolder: false, size: 1024 },
            ],
        };
        const offline = createOfflineStub("", dirs);
        offline.deleteFiles = vi.fn(async () => ({ success: true }));
        offline.moveItems = vi.fn(async () => ({ success: true }));
        offline.renameFile = vi.fn(async () => ({ success: true }));
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "",
            currentFolderId: "10",
            sleep: async () => {},
            items: [makeStripFolderItem({
                id: "941",
                name: "SSIS-941-shell",
                code: "SSIS-941",
                entries: [
                    { fileId: "9411", name: "SSIS-941.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                    { fileId: "9412", name: "promo.txt", isFolder: false, size: 1024 },
                ],
            })],
        });
        cleanups.push(() => handle.close());

        const res = await handle.runExecution();
        expect(offline.deleteFiles).not.toHaveBeenCalled();
        expect(offline.moveItems).not.toHaveBeenCalled();
        expect(offline.renameFile).not.toHaveBeenCalled();
        expect(res.stoppedReason).toBe("auth-required");
        expect(res.stopMessage).toContain("未能确认 115 账号，请登录或刷新后重试");
        expect(res.failed).toHaveLength(1);
        expect(res.failed[0].error).toContain("未能确认 115 账号，请登录或刷新后重试");
        expect(handle.root.querySelector(".jhs-115-torg__status")?.textContent).toContain("未能确认 115 账号，请登录或刷新后重试");
        expect(handle.root.querySelector('[data-jhs-org-row="941"]')?.textContent).toContain("未能确认 115 账号，请登录或刷新后重试");
    });

    it("code 模式在空白 accountId 下前置阻断，零建夹零移动且提示确认账号", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = new One115WebSettingsBridge({ storage: createMemoryStorage() });
        bridge.patchWritable({
            oneOneFiveOrgOrder: ["code", "original", "strip", "actor", "custom"],
            enable115OrgKeepCode: true,
        });
        const offline = createOfflineStub("", { "10": [] });
        offline.createFolder = vi.fn(async () => ({ folderId: "9510" }));
        offline.moveItems = vi.fn(async () => ({ success: true }));
        const handle = open115TemplateOrganizeDialog({
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "   ",
            currentFolderId: "10",
            sleep: async () => {},
            items: [{ id: "951", fileId: "951", folderId: "10", parentFolderId: "10", name: "XYZ-951.mp4", isFolder: false, code: "XYZ-951" }],
        });
        cleanups.push(() => handle.close());

        const res = await handle.runExecution();
        expect(offline.createFolder).not.toHaveBeenCalled();
        expect(offline.moveItems).not.toHaveBeenCalled();
        expect(res.stoppedReason).toBe("auth-required");
        expect(res.stopMessage).toContain("未能确认 115 账号，请登录或刷新后重试");
        expect(res.failed).toHaveLength(1);
        expect(res.failed[0].error).toContain("未能确认 115 账号，请登录或刷新后重试");
        expect(handle.root.querySelector(".jhs-115-torg__status")?.textContent).toContain("未能确认 115 账号，请登录或刷新后重试");
        expect(handle.root.querySelector('[data-jhs-org-row="951"]')?.textContent).toContain("未能确认 115 账号，请登录或刷新后重试");
    });

    it("重试待补改名阶段 accountId 变空时零改名调用并保留 pending 状态，恢复账号后可继续补齐", async () => {
        const dom = createTestDom();
        cleanups.push(() => dom.window.close());
        const bridge = makeStripBridge("${code}${suffix}");
        const dirs = {
            "10": [{ fileId: "", folderId: "961", name: "SSIS-961-shell", isFolder: true }],
            "961": [
                { fileId: "9611", folderId: "961", name: "SSIS-961_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                { fileId: "9612", folderId: "961", name: "SSIS-961_B.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
            ],
        };
        const offline = createOfflineStub("acct-1", dirs);
        let failOnce = true;
        offline.renameFile = vi.fn(async (_id, fid) => {
            if (failOnce && fid === "9612") {
                failOnce = false;
                throw Object.assign(new Error("临时限流"), { code: "RATE_LIMITED" });
            }
            return { success: true };
        });
        const dialogOptions = {
            document: dom.window.document,
            offline,
            settingsBridge: bridge,
            accountId: "acct-1",
            currentFolderId: "10",
            sleep: async () => {},
            items: [makeStripFolderItem({
                id: "961",
                name: "SSIS-961-shell",
                code: "SSIS-961",
                entries: [
                    { fileId: "9611", name: "SSIS-961_A.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                    { fileId: "9612", name: "SSIS-961_B.mp4", isFolder: false, size: 1500 * 1024 * 1024 },
                ],
            })],
        };
        const handle = open115TemplateOrganizeDialog(dialogOptions);
        cleanups.push(() => handle.close());

        const firstRes = await handle.runExecution();
        expect(firstRes.failed).toHaveLength(1);
        const renameCountAfterFirst = offline.renameFile.mock.calls.length;
        const lockHint = /** @type {HTMLElement | null} */ (handle.root.querySelector('[data-jhs-org-pending-lock-hint="true"]'));
        expect(lockHint?.hidden).toBe(false);

        // 重试前账号变空 -> 零新增 renameFile 调用且保留 pending 锁
        dialogOptions.accountId = "";
        const blockedRetry = await handle.retryFailed();
        expect(offline.renameFile).toHaveBeenCalledTimes(renameCountAfterFirst);
        expect(blockedRetry.stoppedReason).toBe("auth-required");
        expect(blockedRetry.stopMessage).toContain("未能确认 115 账号，请登录或刷新后重试");
        expect(blockedRetry.failed).toHaveLength(1);
        expect(lockHint?.hidden).toBe(false);
        expect(handle.root.querySelector(".jhs-115-torg__status")?.textContent).toContain("未能确认 115 账号，请登录或刷新后重试");

        // 恢复账号后继续补齐剩余改名
        dialogOptions.accountId = "acct-1";
        const recoveredRetry = await handle.retryFailed();
        expect(recoveredRetry.succeeded).toHaveLength(1);
        expect(recoveredRetry.failed).toHaveLength(0);
        expect(lockHint?.hidden).toBe(true);
        expect(handle.root.querySelector('[data-jhs-org-row="961"]')?.textContent).toContain("已去外壳删空夹并改名 2 项");
    });
});
