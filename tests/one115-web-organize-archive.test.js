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
            unmatchedPolicy: "custom",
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
            unmatchedPolicy: "custom",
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
                candidates: [{ folderId: "556", name: "演员乙", path: "/演员乙", score: 100 }],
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
            openFolderPicker: vi.fn(async () => ({ folderId: "999", name: "手选", path: "/手选", trail: [] })),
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
        unmatchedSel.value = "custom";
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
                const folderId = `cf-${pid}-${createdIds.length + 1}`;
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
        expect(createdIds).toEqual(["cf-10-1", "cf-20-2"]);

        const retryBtn = /** @type {HTMLButtonElement | null} */ (handle.root.querySelector("[data-jhs-org-retry]"));
        expect(retryBtn?.hidden).toBe(false);
        retryBtn?.click();
        await flushMicrotasks();

        expect(searchKeys).toEqual(["10:ISO-001", "20:iso-001", "20:iso-001"]);
        expect(createdIds).toEqual(["cf-10-1", "cf-20-2", "cf-20-3"]);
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
