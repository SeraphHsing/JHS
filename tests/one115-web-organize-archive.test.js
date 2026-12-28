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
