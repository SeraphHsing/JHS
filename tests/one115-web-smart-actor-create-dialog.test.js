// @ts-check
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import {
    MAX_SIBLING_SCAN_PAGES,
    ONE115_WEB_SMART_ACTOR_CREATE_STYLE_ID,
    ONE115_WEB_SMART_ACTOR_CREATE_STYLES,
    SIBLING_SCAN_PAGE_LIMIT,
    buildChildAncestorIds,
    createGroupKey,
    extractStrictAncestorsFromTrail,
    promptCreateActorFolders,
    resolveStrictAncestorsForTarget,
} from "../src/features/one115-web/smart-actor-create-dialog.js";

/** @type {JSDOM[]} */
const activeDoms = [];

/** @param {string} [html] */
function createTestDom(html = "<!doctype html><html><head></head><body></body></html>") {
    const dom = new JSDOM(html, { url: "https://115.com/storage/allfiles?cid=100" });
    activeDoms.push(dom);
    return dom;
}

/** @param {number} [ms] */
async function flushMicrotasks(ms = 0) {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, ms));
    await Promise.resolve();
}

/** @param {Document} doc */
function createMockJQuery(doc) {
    return (/** @type {HTMLElement} */ el) => ({
        jquery: "3.7.1",
        0: el,
        length: el ? 1 : 0,
        remove: () => el?.remove?.(),
        closest: (/** @type {string} */ selector) => doc.querySelector(selector),
    });
}

function createDialogHost() {
    let seq = 0;
    /** @type {Map<number, any>} */
    const opened = new Map();
    return {
        opened,
        open: vi.fn((options) => {
            seq += 1;
            const id = seq;
            opened.set(id, options);
            options.success?.(options.content?.[0] ?? null, id);
            return id;
        }),
        close: vi.fn((id) => {
            const options = opened.get(id);
            opened.delete(id);
            options?.end?.();
        }),
    };
}

/** @param {Record<string, any>} [overrides] */
function makeEntry(overrides = {}) {
    return {
        itemId: "501",
        item: { fileId: "501", name: "SSIS-001.mp4", isFolder: false },
        isFolder: false,
        actors: ["三上悠亚"],
        defaultActor: "三上悠亚",
        candidateActors: ["三上悠亚"],
        parentFolderId: "200",
        parentPath: "/演员库",
        parentStrictAncestorIds: ["10"],
        ...overrides,
    };
}

/** @param {Record<string, any>} [overrides] */
function makeOfflineMock(overrides = {}) {
    return {
        listDirectory: vi.fn(async () => ({
            items: [],
            hasMore: false,
            nextOffset: 0,
            breadcrumbs: [{ folderId: "10", name: "资料" }, { folderId: "200", name: "演员库" }],
        })),
        createFolder: vi.fn(async (_integrationId, name, parentFolderId) => ({
            success: true,
            folderId: `9${Math.floor(Math.random() * 89999 + 10000)}`,
            name,
            parentFolderId,
        })),
        ...overrides,
    };
}

/** @param {Document} doc @param {string} selector @param {string} value */
function setSelectValue(doc, selector, value) {
    const el = /** @type {HTMLSelectElement | null} */ (doc.querySelector(selector));
    expect(el).not.toBeNull();
    /** @type {HTMLSelectElement} */ (el).value = value;
    el?.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
}

afterEach(() => {
    while (activeDoms.length > 0) {
        activeDoms.pop()?.window?.close?.();
    }
});

describe("smart-actor-create-dialog 纯 helper 与常量契约", () => {
    it("导出分页扫描常量", () => {
        expect(MAX_SIBLING_SCAN_PAGES).toBe(10);
        expect(SIBLING_SCAN_PAGE_LIMIT).toBe(100);
    });

    it("extractStrictAncestorsFromTrail 支持顶级目录、{cid}/{folderId} 键并过滤 0 与自身去重保序", () => {
        expect(extractStrictAncestorsFromTrail([{ cid: "200", name: "演员库" }], "200")).toEqual([]);
        expect(extractStrictAncestorsFromTrail([{ folderId: "200", name: "演员库" }], 200)).toEqual([]);
        expect(
            extractStrictAncestorsFromTrail(
                [
                    { cid: "0", name: "根目录" },
                    { cid: "10", name: "资料" },
                    { folderId: "010", name: "资料" },
                    { cid: "20", name: "影视" },
                    { folderId: "200", name: "演员库" },
                ],
                "200",
            ),
        ).toEqual(["10", "20"]);
        expect(
            extractStrictAncestorsFromTrail(
                [{ cid: "00", name: "根" }, { cid: "0200", name: "演员库" }],
                "200",
            ),
        ).toEqual([]);
    });

    it("extractStrictAncestorsFromTrail 拒收全零、前导零全零、非数字、空 trail 及末项不匹配", () => {
        expect(extractStrictAncestorsFromTrail([{ cid: "0" }], "0")).toBeNull();
        expect(extractStrictAncestorsFromTrail([{ cid: "00" }], "00")).toBeNull();
        expect(extractStrictAncestorsFromTrail([{ cid: "000" }], "000")).toBeNull();
        expect(extractStrictAncestorsFromTrail([{ cid: "200" }], "abc")).toBeNull();
        expect(extractStrictAncestorsFromTrail([{ cid: "200" }], "-1")).toBeNull();
        expect(extractStrictAncestorsFromTrail([], "200")).toBeNull();
        expect(extractStrictAncestorsFromTrail(null, "200")).toBeNull();
        expect(extractStrictAncestorsFromTrail([{ cid: "10" }, { cid: "abc" }, { cid: "200" }], "200")).toBeNull();
        expect(extractStrictAncestorsFromTrail([{ cid: "", folderId: "200" }], "200")).toBeNull();
        expect(extractStrictAncestorsFromTrail([{ cid: "10" }, { cid: "199" }], "200")).toBeNull();
    });

    it("buildChildAncestorIds 校验正整数父目录与数组，过滤 0/00 并拒收脏元素", () => {
        expect(buildChildAncestorIds("200", [])).toEqual(["200"]);
        expect(buildChildAncestorIds("200", ["10", "20", "10"])).toEqual(["10", "20", "200"]);
        expect(buildChildAncestorIds("0200", ["0", "00", "010", "200"])).toEqual(["10", "200"]);
        expect(buildChildAncestorIds("0", [])).toBeNull();
        expect(buildChildAncestorIds("00", [])).toBeNull();
        expect(buildChildAncestorIds("abc", [])).toBeNull();
        expect(buildChildAncestorIds("200", ["10", "abc"])).toBeNull();
        expect(buildChildAncestorIds("200", ["10", -1])).toBeNull();
        expect(buildChildAncestorIds("200", ["10", 2n])).toBeNull();
        expect(buildChildAncestorIds("200", ["10", null])).toBeNull();
        expect(buildChildAncestorIds("200", null)).toBeNull();
        expect(buildChildAncestorIds("200", "10")).toBeNull();
    });

    it("createGroupKey 返回使用 NUL 分隔的复合键", () => {
        expect(createGroupKey("200", "三上悠亚")).toBe("200\0三上悠亚");
    });

    it("resolveStrictAncestorsForTarget 支持空 trail 回退 listDirectory 成功与失败阻断", async () => {
        const offlineOk = makeOfflineMock({
            listDirectory: vi.fn(async () => ({
                items: [],
                hasMore: false,
                breadcrumbs: [{ folderId: "0", name: "根" }, { folderId: "10", name: "资料" }, { folderId: "200", name: "演员库" }],
            })),
        });
        await expect(resolveStrictAncestorsForTarget("200", { offline: offlineOk, trail: [] })).resolves.toEqual(["10"]);
        expect(offlineOk.listDirectory).toHaveBeenCalledWith("one115", "200", { offset: 0, limit: 1, scope: null });

        const offlineBad = makeOfflineMock({
            listDirectory: vi.fn(async () => ({
                items: [],
                hasMore: false,
                breadcrumbs: [{ folderId: "0", name: "根" }],
            })),
        });
        await expect(resolveStrictAncestorsForTarget("200", { offline: offlineBad, trail: [] })).resolves.toBeNull();
    });
});

describe("promptCreateActorFolders 交互与防呆护栏", () => {
    it("空 accountId 立即抛错 fail-closed 且零调用", async () => {
        const dom = createTestDom();
        const offline = makeOfflineMock();
        const openFolderPicker = vi.fn();

        await expect(
            promptCreateActorFolders({
                document: dom.window.document,
                dialog: createDialogHost(),
                jquery: createMockJQuery(dom.window.document),
                offline,
                openFolderPicker,
                accountId: "   ",
                entries: [makeEntry()],
                multiActorPolicy: "first",
                defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
                defaultDownloadFolderId: "888",
                defaultDownloadPath: "/自定义下载",
                disallowFolderIds: ["888"],
            }),
        ).rejects.toThrow(/账号/);

        expect(offline.listDirectory).not.toHaveBeenCalled();
        expect(offline.createFolder).not.toHaveBeenCalled();
        expect(openFolderPicker).not.toHaveBeenCalled();
    });

    it("零 innerHTML 且经 ensureScopedStyle 注入并随关闭清理样式", async () => {
        const sourcePath = fileURLToPath(new URL("../src/features/one115-web/smart-actor-create-dialog.js", import.meta.url));
        const source = readFileSync(sourcePath, "utf8");
        expect(source).not.toMatch(/\.innerHTML\b/);
        expect(ONE115_WEB_SMART_ACTOR_CREATE_STYLES).toContain(":not(#jhs-g1):not(#jhs-g2):not(#jhs-g3)");
        expect(ONE115_WEB_SMART_ACTOR_CREATE_STYLES).toContain("--jhs-");
        expect(ONE115_WEB_SMART_ACTOR_CREATE_STYLES).toContain("padding-right");
        expect(ONE115_WEB_SMART_ACTOR_CREATE_STYLES).toContain("min-width");

        const dom = createTestDom();
        const doc = dom.window.document;
        const promise = promptCreateActorFolders({
            document: doc,
            dialog: createDialogHost(),
            jquery: createMockJQuery(doc),
            offline: makeOfflineMock(),
            accountId: "acc-1",
            entries: [makeEntry()],
            multiActorPolicy: "first",
            defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
            defaultDownloadFolderId: "888",
            defaultDownloadPath: "/自定义下载",
            disallowFolderIds: ["888"],
        });

        expect(doc.getElementById(ONE115_WEB_SMART_ACTOR_CREATE_STYLE_ID)).not.toBeNull();
        /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-cancel]")).click();
        const res = await promise;
        expect(res.cancelled).toBe(true);
        expect(doc.getElementById(ONE115_WEB_SMART_ACTOR_CREATE_STYLE_ID)).toBeNull();
    });

    it("defaultParent 为 null 时禁提交，改选合法父目录后方可提交", async () => {
        const dom = createTestDom();
        const doc = dom.window.document;
        const offline = makeOfflineMock({
            createFolder: vi.fn(async (_id, name, parentFolderId) => ({
                success: true,
                folderId: "301",
                name,
                parentFolderId,
            })),
        });
        const openFolderPicker = vi.fn(async () => ({
            folderId: "300",
            name: "新演员库",
            path: "/新演员库",
            trail: [{ cid: "0", name: "根" }, { cid: "300", name: "新演员库" }],
        }));

        const promise = promptCreateActorFolders({
            document: doc,
            dialog: createDialogHost(),
            jquery: createMockJQuery(doc),
            offline,
            openFolderPicker,
            accountId: "acc-1",
            entries: [
                makeEntry({
                    parentFolderId: "",
                    parentPath: "",
                    parentStrictAncestorIds: null,
                }),
            ],
            multiActorPolicy: "first",
            defaultParent: null,
            defaultDownloadFolderId: "888",
            defaultDownloadPath: "/自定义下载",
            disallowFolderIds: ["888"],
        });

        const confirmBtn = /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-confirm]"));
        expect(confirmBtn.disabled).toBe(true);

        /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-pick-default]")).click();
        await flushMicrotasks();

        expect(confirmBtn.disabled).toBe(false);
        confirmBtn.click();
        const res = await promise;

        expect(res.cancelled).toBe(false);
        expect(offline.createFolder).toHaveBeenCalledTimes(1);
        expect(offline.createFolder).toHaveBeenCalledWith(
            "one115",
            "三上悠亚",
            "300",
            expect.objectContaining({ expectedAccountId: "acc-1" }),
        );
        expect(res.resolvedByItemId.get("501")).toEqual({
            key: "300\0三上悠亚",
            actor: "三上悠亚",
            normActor: "三上悠亚",
            folderId: "301",
            path: "/新演员库/三上悠亚",
            ancestorIds: ["300"],
            reused: false,
        });
    });

    it("默认父目录命中默认下载目录或祖先链时禁提交直至改选合法父目录", async () => {
        const cases = [
            { parentFolderId: "888", parentPath: "/其他目录", parentStrictAncestorIds: ["10"] },
            { parentFolderId: "201", parentPath: "/云下载/演员", parentStrictAncestorIds: ["10"] },
            { parentFolderId: "202", parentPath: "/自定义下载/演员", parentStrictAncestorIds: ["10"] },
            { parentFolderId: "203", parentPath: "/普通目录/子目录", parentStrictAncestorIds: ["10", "888"] },
        ];
        for (const bad of cases) {
            const dom = createTestDom();
            const doc = dom.window.document;
            const promise = promptCreateActorFolders({
                document: doc,
                dialog: createDialogHost(),
                jquery: createMockJQuery(doc),
                offline: makeOfflineMock(),
                accountId: "acc-1",
                entries: [makeEntry(bad)],
                multiActorPolicy: "first",
                defaultParent: null,
                defaultDownloadFolderId: "888",
                defaultDownloadPath: "/自定义下载",
                disallowFolderIds: ["888"],
            });
            const confirmBtn = /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-confirm]"));
            expect(confirmBtn.disabled).toBe(true);
            /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-cancel]")).click();
            const res = await promise;
            expect(res.cancelled).toBe(true);
        }
    });

    it("待归档文件夹为祖先时拦截改选其子目录，空 trail 兜底失败同样阻断", async () => {
        const dom = createTestDom();
        const doc = dom.window.document;
        const offline = makeOfflineMock({
            listDirectory: vi.fn(async (_id, folderId) => {
                if (folderId === "777") {
                    return { items: [], hasMore: false, breadcrumbs: [{ folderId: "0", name: "根" }] };
                }
                return { items: [], hasMore: false, breadcrumbs: [{ folderId: "200", name: "演员库" }] };
            }),
        });
        const openFolderPicker = vi.fn()
            .mockResolvedValueOnce({
                folderId: "510",
                name: "待归档子目录",
                path: "/演员库/待归档/子目录",
                trail: [{ cid: "200" }, { cid: "500" }, { cid: "510" }],
            })
            .mockResolvedValueOnce({
                folderId: "777",
                name: "缺失祖先链目录",
                path: "/缺失祖先链目录",
                trail: [],
            })
            .mockResolvedValueOnce({
                folderId: "300",
                name: "合法目录",
                path: "/合法目录",
                trail: [{ cid: "300" }],
            });

        const promise = promptCreateActorFolders({
            document: doc,
            dialog: createDialogHost(),
            jquery: createMockJQuery(doc),
            offline,
            openFolderPicker,
            accountId: "acc-1",
            entries: [
                makeEntry({
                    itemId: "500",
                    isFolder: true,
                    item: { folderId: "500", name: "待归档文件夹", isFolder: true },
                    parentFolderId: "",
                    parentPath: "",
                    parentStrictAncestorIds: null,
                }),
            ],
            multiActorPolicy: "first",
            defaultParent: null,
            defaultDownloadFolderId: "888",
            defaultDownloadPath: "/自定义下载",
            disallowFolderIds: ["500", "888"],
        });

        const confirmBtn = /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-confirm]"));
        const pickRowBtn = /** @type {HTMLButtonElement} */ (doc.querySelector('[data-jhs-create-pick-row="500"]'));

        pickRowBtn.click();
        await flushMicrotasks();
        expect(confirmBtn.disabled).toBe(true);
        expect(doc.querySelector("[data-jhs-create-status]")?.textContent).toContain("待归档");

        pickRowBtn.click();
        await flushMicrotasks();
        expect(confirmBtn.disabled).toBe(true);
        expect(doc.querySelector("[data-jhs-create-status]")?.textContent).toContain("祖先");

        pickRowBtn.click();
        await flushMicrotasks();
        expect(confirmBtn.disabled).toBe(false);

        /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-cancel]")).click();
        const res = await promise;
        expect(res.cancelled).toBe(true);
    });

    it("分页探测第 2 页命中同名目录复用（reused: true）且不调用 createFolder", async () => {
        const dom = createTestDom();
        const doc = dom.window.document;
        const offline = makeOfflineMock({
            listDirectory: vi.fn(async (_id, _cid, opts) => {
                if (opts.offset === 0) {
                    return { items: [{ isFolder: true, folderId: "201", name: "其他演员" }], hasMore: true, nextOffset: 100 };
                }
                return { items: [{ isFolder: true, folderId: "299", name: "三上 悠亚" }], hasMore: false, nextOffset: 101 };
            }),
        });

        const promise = promptCreateActorFolders({
            document: doc,
            dialog: createDialogHost(),
            jquery: createMockJQuery(doc),
            offline,
            accountId: "acc-1",
            entries: [makeEntry()],
            multiActorPolicy: "first",
            defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
            defaultDownloadFolderId: "888",
            defaultDownloadPath: "/自定义下载",
            disallowFolderIds: ["888"],
        });

        /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-confirm]")).click();
        const res = await promise;

        expect(offline.listDirectory).toHaveBeenCalledTimes(2);
        expect(offline.createFolder).not.toHaveBeenCalled();
        expect(res.createdByKey.get("200\0三上悠亚")).toEqual({
            parentFolderId: "200",
            normActor: "三上悠亚",
            folderId: "299",
            path: "/演员库/三上 悠亚",
            ancestorIds: ["10", "200"],
            reused: true,
        });
        expect(res.resolvedByItemId.get("501")?.reused).toBe(true);
    });

    it("探测失败或超过 10 页上限 fail-closed 禁盲建并写入组内全部 errors", async () => {
        const domFail = createTestDom();
        const docFail = domFail.window.document;
        const offlineFail = makeOfflineMock({
            listDirectory: vi.fn(async () => { throw new Error("网络异常"); }),
        });
        const pFail = promptCreateActorFolders({
            document: docFail,
            dialog: createDialogHost(),
            jquery: createMockJQuery(docFail),
            offline: offlineFail,
            accountId: "acc-1",
            entries: [makeEntry({ itemId: "501" }), makeEntry({ itemId: "502" })],
            multiActorPolicy: "first",
            defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
            defaultDownloadFolderId: "888",
            defaultDownloadPath: "/自定义下载",
            disallowFolderIds: ["888"],
        });
        /** @type {HTMLButtonElement} */ (docFail.querySelector("[data-jhs-create-confirm]")).click();
        const resFail = await pFail;
        expect(offlineFail.createFolder).not.toHaveBeenCalled();
        expect(resFail.errors.get("501")).toContain("网络异常");
        expect(resFail.errors.get("502")).toContain("网络异常");

        const domOverflow = createTestDom();
        const docOverflow = domOverflow.window.document;
        const offlineOverflow = makeOfflineMock({
            listDirectory: vi.fn(async (_id, _cid, opts) => ({
                items: [{ isFolder: true, folderId: `40${opts.offset}`, name: `演员${opts.offset}` }],
                hasMore: true,
                nextOffset: opts.offset + 100,
            })),
        });
        const pOverflow = promptCreateActorFolders({
            document: docOverflow,
            dialog: createDialogHost(),
            jquery: createMockJQuery(docOverflow),
            offline: offlineOverflow,
            accountId: "acc-1",
            entries: [makeEntry({ itemId: "601" })],
            multiActorPolicy: "first",
            defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
            defaultDownloadFolderId: "888",
            defaultDownloadPath: "/自定义下载",
            disallowFolderIds: ["888"],
        });
        /** @type {HTMLButtonElement} */ (docOverflow.querySelector("[data-jhs-create-confirm]")).click();
        const resOverflow = await pOverflow;
        expect(offlineOverflow.listDirectory).toHaveBeenCalledTimes(MAX_SIBLING_SCAN_PAGES);
        expect(offlineOverflow.createFolder).not.toHaveBeenCalled();
        expect(resOverflow.errors.get("601")).toContain("10 页");
    });

    it("连续点击提交只建一次（单飞锁）", async () => {
        const dom = createTestDom();
        const doc = dom.window.document;
        /** @type {() => void} */
        let releaseCreate = () => {};
        const createGate = new Promise((resolve) => { releaseCreate = () => resolve(undefined); });
        const offline = makeOfflineMock({
            createFolder: vi.fn(async (_id, name, parentFolderId) => {
                await createGate;
                return { success: true, folderId: "901", name, parentFolderId };
            }),
        });

        const promise = promptCreateActorFolders({
            document: doc,
            dialog: createDialogHost(),
            jquery: createMockJQuery(doc),
            offline,
            accountId: "acc-1",
            entries: [makeEntry()],
            multiActorPolicy: "first",
            defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
            defaultDownloadFolderId: "888",
            defaultDownloadPath: "/自定义下载",
            disallowFolderIds: ["888"],
        });

        const confirmBtn = /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-confirm]"));
        confirmBtn.click();
        confirmBtn.click();
        confirmBtn.click();
        await flushMicrotasks();
        expect(confirmBtn.disabled).toBe(true);
        releaseCreate();
        const res = await promise;

        expect(offline.createFolder).toHaveBeenCalledTimes(1);
        expect(res.createdByKey.size).toBe(1);
    });

    it("同演员改选不同父目录按复合键独立建夹", async () => {
        const dom = createTestDom();
        const doc = dom.window.document;
        let nextId = 900;
        const offline = makeOfflineMock({
            createFolder: vi.fn(async (_id, name, parentFolderId) => {
                nextId += 1;
                return { success: true, folderId: String(nextId), name, parentFolderId };
            }),
        });
        const openFolderPicker = vi.fn(async () => ({
            folderId: "300",
            name: "第二演员库",
            path: "/第二演员库",
            trail: [{ cid: "300", name: "第二演员库" }],
        }));

        const promise = promptCreateActorFolders({
            document: doc,
            dialog: createDialogHost(),
            jquery: createMockJQuery(doc),
            offline,
            openFolderPicker,
            accountId: "acc-1",
            entries: [
                makeEntry({ itemId: "501" }),
                makeEntry({ itemId: "502" }),
            ],
            multiActorPolicy: "first",
            defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
            defaultDownloadFolderId: "888",
            defaultDownloadPath: "/自定义下载",
            disallowFolderIds: ["888"],
        });

        /** @type {HTMLButtonElement} */ (doc.querySelector('[data-jhs-create-pick-row="502"]')).click();
        await flushMicrotasks();
        /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-confirm]")).click();
        const res = await promise;

        expect(offline.createFolder).toHaveBeenCalledTimes(2);
        expect(res.createdByKey.has("200\0三上悠亚")).toBe(true);
        expect(res.createdByKey.has("300\0三上悠亚")).toBe(true);
        expect(res.resolvedByItemId.get("501")?.folderId).toBe("901");
        expect(res.resolvedByItemId.get("502")?.folderId).toBe("902");
        expect(res.resolvedByItemId.get("502")?.ancestorIds).toEqual(["300"]);
    });

    it("multiActorPolicy 三态与混合动作（新建 + 改走未匹配 + 跳过 + 组失败错误映射）", async () => {
        // skip 策略：多演员行不可新建
        const domSkip = createTestDom();
        const docSkip = domSkip.window.document;
        const offlineSkip = makeOfflineMock({
            createFolder: vi.fn(async (_id, name, parentFolderId) => ({
                success: true,
                folderId: "910",
                name,
                parentFolderId,
            })),
        });
        const pSkip = promptCreateActorFolders({
            document: docSkip,
            dialog: createDialogHost(),
            jquery: createMockJQuery(docSkip),
            offline: offlineSkip,
            accountId: "acc-1",
            entries: [
                makeEntry({
                    itemId: "701",
                    actors: ["演员甲", "演员乙"],
                    defaultActor: "演员甲",
                    candidateActors: ["演员甲", "演员乙"],
                }),
                makeEntry({ itemId: "702", actors: ["演员丙"], defaultActor: "演员丙", candidateActors: ["演员丙"] }),
            ],
            multiActorPolicy: "skip",
            defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
            defaultDownloadFolderId: "888",
            defaultDownloadPath: "/自定义下载",
            disallowFolderIds: ["888"],
        });
        const skipRowSelect = /** @type {HTMLSelectElement} */ (docSkip.querySelector('[data-jhs-create-action="701"]'));
        expect(skipRowSelect.value).toBe("skip");
        const createOpt = [...skipRowSelect.options].find((o) => o.value === "create");
        expect(createOpt?.disabled).toBe(true);
        /** @type {HTMLButtonElement} */ (docSkip.querySelector("[data-jhs-create-confirm]")).click();
        const resSkip = await pSkip;
        expect(resSkip.skippedItemIds.has("701")).toBe(true);
        expect(resSkip.resolvedByItemId.has("702")).toBe(true);
        expect(offlineSkip.createFolder).toHaveBeenCalledTimes(1);

        // manual 策略 + 混合动作 + 组失败错误映射
        const domMix = createTestDom();
        const docMix = domMix.window.document;
        const offlineMix = makeOfflineMock({
            createFolder: vi.fn(async (_id, name, parentFolderId) => {
                if (name === "失败演员") throw new Error("创建被拒");
                return { success: true, folderId: "920", name, parentFolderId };
            }),
        });
        const pMix = promptCreateActorFolders({
            document: docMix,
            dialog: createDialogHost(),
            jquery: createMockJQuery(docMix),
            offline: offlineMix,
            accountId: "acc-1",
            entries: [
                makeEntry({
                    itemId: "801",
                    actors: ["演员甲", "演员乙"],
                    defaultActor: "演员甲",
                    candidateActors: ["演员甲", "演员乙"],
                }),
                makeEntry({ itemId: "802", actors: ["改走演员"], defaultActor: "改走演员", candidateActors: ["改走演员"] }),
                makeEntry({ itemId: "803", actors: ["跳过演员"], defaultActor: "跳过演员", candidateActors: ["跳过演员"] }),
                makeEntry({ itemId: "804", actors: ["失败演员"], defaultActor: "失败演员", candidateActors: ["失败演员"] }),
                makeEntry({ itemId: "805", actors: ["失败演员"], defaultActor: "失败演员", candidateActors: ["失败演员"] }),
            ],
            multiActorPolicy: "manual",
            defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
            defaultDownloadFolderId: "888",
            defaultDownloadPath: "/自定义下载",
            disallowFolderIds: ["888"],
        });

        const confirmBtn = /** @type {HTMLButtonElement} */ (docMix.querySelector("[data-jhs-create-confirm]"));
        expect(confirmBtn.disabled).toBe(true);
        setSelectValue(docMix, '[data-jhs-create-actor="801"]', "演员乙");
        setSelectValue(docMix, '[data-jhs-create-action="802"]', "fallback");
        setSelectValue(docMix, '[data-jhs-create-action="803"]', "skip");
        expect(confirmBtn.disabled).toBe(false);

        confirmBtn.click();
        const resMix = await pMix;
        expect(resMix.cancelled).toBe(false);
        expect(resMix.resolvedByItemId.get("801")?.actor).toBe("演员乙");
        expect(resMix.fallbackItemIds.has("802")).toBe(true);
        expect(resMix.skippedItemIds.has("803")).toBe(true);
        expect(resMix.errors.get("804")).toContain("创建被拒");
        expect(resMix.errors.get("805")).toContain("创建被拒");

        // first 策略：默认选 defaultActor (actors[0])
        const domFirst = createTestDom();
        const docFirst = domFirst.window.document;
        const offlineFirst = makeOfflineMock({
            createFolder: vi.fn(async (_id, name, parentFolderId) => ({
                success: true,
                folderId: "930",
                name,
                parentFolderId,
            })),
        });
        const pFirst = promptCreateActorFolders({
            document: docFirst,
            dialog: createDialogHost(),
            jquery: createMockJQuery(docFirst),
            offline: offlineFirst,
            accountId: "acc-1",
            entries: [
                makeEntry({
                    itemId: "901",
                    actors: ["首演员", "次演员"],
                    defaultActor: "",
                    candidateActors: ["首演员", "次演员"],
                }),
            ],
            multiActorPolicy: "first",
            defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
            defaultDownloadFolderId: "888",
            defaultDownloadPath: "/自定义下载",
            disallowFolderIds: ["888"],
        });
        /** @type {HTMLButtonElement} */ (docFirst.querySelector("[data-jhs-create-confirm]")).click();
        const resFirst = await pFirst;
        expect(resFirst.resolvedByItemId.get("901")?.actor).toBe("首演员");
    });

    it("取消或作用域销毁返回 cancelled: true 且零写请求，关闭后摘除 parentScope cleanup", async () => {
        const dom = createTestDom();
        const doc = dom.window.document;
        const scope = new LifecycleScope("test-parent-scope");
        const offline = makeOfflineMock();

        for (let i = 0; i < 5; i += 1) {
            const p = promptCreateActorFolders({
                document: doc,
                dialog: createDialogHost(),
                jquery: createMockJQuery(doc),
                offline,
                accountId: "acc-1",
                entries: [makeEntry()],
                multiActorPolicy: "first",
                defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
                defaultDownloadFolderId: "888",
                defaultDownloadPath: "/自定义下载",
                disallowFolderIds: ["888"],
                scope,
            });
            /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-cancel]")).click();
            expect((await p).cancelled).toBe(true);
            expect(scope.cleanups.size).toBe(0);
        }

        const promise = promptCreateActorFolders({
            document: doc,
            dialog: createDialogHost(),
            jquery: createMockJQuery(doc),
            offline,
            accountId: "acc-1",
            entries: [makeEntry()],
            multiActorPolicy: "first",
            defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
            defaultDownloadFolderId: "888",
            defaultDownloadPath: "/自定义下载",
            disallowFolderIds: ["888"],
            scope,
        });

        scope.dispose();
        const res = await promise;
        expect(res.cancelled).toBe(true);
        expect(res.createdByKey.size).toBe(0);
        expect(res.resolvedByItemId.size).toBe(0);
        expect(scope.cleanups.size).toBe(0);
        expect(offline.listDirectory).not.toHaveBeenCalled();
        expect(offline.createFolder).not.toHaveBeenCalled();
    });

    it("parentScope.dispose 落在 listDirectory resolve 与 createFolder 之间时零写请求", async () => {
        const dom = createTestDom();
        const doc = dom.window.document;
        const scope = new LifecycleScope("race-parent-scope");
        /** @type {(val: any) => void} */
        let resolveList = () => {};
        const listPromise = new Promise((resolve) => { resolveList = resolve; });
        const offline = makeOfflineMock({
            listDirectory: vi.fn(() => listPromise),
        });

        const promise = promptCreateActorFolders({
            document: doc,
            dialog: createDialogHost(),
            jquery: createMockJQuery(doc),
            offline,
            accountId: "acc-1",
            entries: [makeEntry()],
            multiActorPolicy: "first",
            defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
            defaultDownloadFolderId: "888",
            defaultDownloadPath: "/自定义下载",
            disallowFolderIds: ["888"],
            scope,
        });

        /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-confirm]")).click();
        await flushMicrotasks();
        scope.dispose();
        const res = await promise;
        expect(res.cancelled).toBe(true);

        resolveList({ items: [], hasMore: false, nextOffset: 0 });
        await flushMicrotasks(10);
        expect(offline.createFolder).not.toHaveBeenCalled();
    });

    it("listDirectory 返回空或畸形结构时 fail-closed 禁盲建", async () => {
        const badPayloads = [undefined, null, {}, { items: "bad", hasMore: false }];
        for (const payload of badPayloads) {
            const dom = createTestDom();
            const doc = dom.window.document;
            const offline = makeOfflineMock({
                listDirectory: vi.fn(async () => payload),
            });
            const promise = promptCreateActorFolders({
                document: doc,
                dialog: createDialogHost(),
                jquery: createMockJQuery(doc),
                offline,
                accountId: "acc-1",
                entries: [makeEntry({ itemId: "501" })],
                multiActorPolicy: "first",
                defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
                defaultDownloadFolderId: "888",
                defaultDownloadPath: "/自定义下载",
                disallowFolderIds: ["888"],
            });
            /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-confirm]")).click();
            const res = await promise;
            expect(offline.createFolder).not.toHaveBeenCalled();
            expect(res.errors.get("501")).toContain("返回格式无效");
        }
    });

    it("含斜杠/反斜杠/保留名等非法演员目录名拦截禁止提交且 A/B 不复用 A B", async () => {
        const badNames = [" / \\ : * ? ", "三上/悠亚", "三上\\悠亚", "../evil", ".", "..", "A/B"];
        for (const name of badNames) {
            const dom = createTestDom();
            const doc = dom.window.document;
            const offline = makeOfflineMock({
                listDirectory: vi.fn(async () => ({
                    items: [{ isFolder: true, folderId: "777", name: "A B" }],
                    hasMore: false,
                    nextOffset: 1,
                })),
            });
            const promise = promptCreateActorFolders({
                document: doc,
                dialog: createDialogHost(),
                jquery: createMockJQuery(doc),
                offline,
                accountId: "acc-1",
                entries: [makeEntry({ actors: [name], defaultActor: name, candidateActors: [name] })],
                multiActorPolicy: "first",
                defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
                defaultDownloadFolderId: "888",
                defaultDownloadPath: "/自定义下载",
                disallowFolderIds: ["888"],
            });
            expect(/** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-confirm]")).disabled).toBe(true);
            expect(doc.querySelector("[data-jhs-create-status]")?.textContent).toContain("非法");
            /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-cancel]")).click();
            const res = await promise;
            expect(res.cancelled).toBe(true);
            expect(offline.listDirectory).not.toHaveBeenCalled();
            expect(offline.createFolder).not.toHaveBeenCalled();
        }
    });

    it("关闭或取消后将焦点归还 trigger", async () => {
        const dom = createTestDom();
        const doc = dom.window.document;
        const trigger = doc.createElement("button");
        trigger.textContent = "打开新建";
        doc.body.append(trigger);
        expect(doc.activeElement).not.toBe(trigger);

        const promise = promptCreateActorFolders({
            document: doc,
            dialog: createDialogHost(),
            jquery: createMockJQuery(doc),
            offline: makeOfflineMock(),
            accountId: "acc-1",
            entries: [makeEntry()],
            multiActorPolicy: "first",
            defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
            defaultDownloadFolderId: "888",
            defaultDownloadPath: "/自定义下载",
            disallowFolderIds: ["888"],
            trigger,
        });

        /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-cancel]")).click();
        await promise;
        await flushMicrotasks();
        expect(doc.activeElement).toBe(trigger);
    });

    it("createFolder 精确 4 参（含 scope）与返回值精确 6 键", async () => {
        const dom = createTestDom();
        const doc = dom.window.document;
        const offline = makeOfflineMock({
            createFolder: vi.fn(async (_id, name, parentFolderId) => ({
                success: true,
                folderId: "955",
                name,
                parentFolderId,
            })),
        });

        const promise = promptCreateActorFolders({
            document: doc,
            dialog: createDialogHost(),
            jquery: createMockJQuery(doc),
            offline,
            accountId: "acc-1",
            entries: [makeEntry()],
            multiActorPolicy: "first",
            defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
            defaultDownloadFolderId: "888",
            defaultDownloadPath: "/自定义下载",
            disallowFolderIds: ["888"],
        });

        /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-confirm]")).click();
        const res = await promise;

        expect(offline.createFolder).toHaveBeenCalledTimes(1);
        const callArgs = offline.createFolder.mock.calls[0];
        expect(callArgs).toHaveLength(4);
        expect(callArgs[0]).toBe("one115");
        expect(callArgs[1]).toBe("三上悠亚");
        expect(callArgs[2]).toBe("200");
        expect(callArgs[3]).toMatchObject({ expectedAccountId: "acc-1" });
        expect(callArgs[3].scope).toBeInstanceOf(LifecycleScope);

        expect(Object.keys(res).sort()).toEqual([
            "cancelled",
            "createdByKey",
            "errors",
            "fallbackItemIds",
            "resolvedByItemId",
            "skippedItemIds",
        ]);
    });

    it("遇 AUTH_REQUIRED 或 SUBMISSION_ACCOUNT_CHANGED 停止后续组并写入全部受影响 itemId 的 errors", async () => {
        for (const [code, msg] of [
            ["AUTH_REQUIRED", "登录态失效"],
            ["SUBMISSION_ACCOUNT_CHANGED", "账号已切换"],
        ]) {
            const dom = createTestDom();
            const doc = dom.window.document;
            const offline = makeOfflineMock({
                createFolder: vi.fn(async () => {
                    throw Object.assign(new Error(msg), { code });
                }),
            });

            const promise = promptCreateActorFolders({
                document: doc,
                dialog: createDialogHost(),
                jquery: createMockJQuery(doc),
                offline,
                accountId: "acc-1",
                entries: [
                    makeEntry({ itemId: "101", actors: ["演员甲"], defaultActor: "演员甲", candidateActors: ["演员甲"] }),
                    makeEntry({ itemId: "102", actors: ["演员甲"], defaultActor: "演员甲", candidateActors: ["演员甲"] }),
                    makeEntry({ itemId: "103", actors: ["演员乙"], defaultActor: "演员乙", candidateActors: ["演员乙"] }),
                ],
                multiActorPolicy: "first",
                defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
                defaultDownloadFolderId: "888",
                defaultDownloadPath: "/自定义下载",
                disallowFolderIds: ["888"],
            });

            /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-confirm]")).click();
            const res = await promise;

            expect(offline.createFolder).toHaveBeenCalledTimes(1);
            expect(offline.listDirectory).toHaveBeenCalledTimes(1);
            expect(res.errors.get("101")).toBe(msg);
            expect(res.errors.get("102")).toBe(msg);
            expect(res.errors.get("103")).toBe(msg);
        }
    });

    it("统一父目录拒绝下载目录与祖先", async () => {
        const domPickBad = createTestDom();
        const docPickBad = domPickBad.window.document;
        const openFolderPicker = vi.fn()
            .mockResolvedValueOnce({
                folderId: "888",
                name: "下载目录",
                path: "/下载目录",
                trail: [{ cid: "888" }],
            })
            .mockResolvedValueOnce({
                folderId: "300",
                name: "合法演员库",
                path: "/合法演员库",
                trail: [{ cid: "300" }],
            });
        const pPickBad = promptCreateActorFolders({
            document: docPickBad,
            dialog: createDialogHost(),
            jquery: createMockJQuery(docPickBad),
            offline: makeOfflineMock(),
            openFolderPicker,
            accountId: "acc-1",
            entries: [makeEntry({ parentFolderId: "", parentPath: "", parentStrictAncestorIds: null })],
            multiActorPolicy: "first",
            defaultParent: null,
            defaultDownloadFolderId: "888",
            defaultDownloadPath: "/自定义下载",
            disallowFolderIds: ["888"],
        });
        const pickDefaultBtn = /** @type {HTMLButtonElement} */ (docPickBad.querySelector("[data-jhs-create-pick-default]"));
        const confirmBtn = /** @type {HTMLButtonElement} */ (docPickBad.querySelector("[data-jhs-create-confirm]"));
        pickDefaultBtn.click();
        await flushMicrotasks();
        expect(confirmBtn.disabled).toBe(true);
        expect(docPickBad.querySelector("[data-jhs-create-status]")?.textContent).toContain("默认下载目录");

        pickDefaultBtn.click();
        await flushMicrotasks();
        expect(confirmBtn.disabled).toBe(false);
        /** @type {HTMLButtonElement} */ (docPickBad.querySelector("[data-jhs-create-cancel]")).click();
        expect((await pPickBad).cancelled).toBe(true);
    });

    it("同名探测命中待归档文件夹自身时 fail-closed 拒复用且零 createFolder", async () => {
        const dom = createTestDom();
        const doc = dom.window.document;
        const offline = makeOfflineMock({
            listDirectory: vi.fn(async () => ({
                items: [{ isFolder: true, folderId: "500", name: "三上悠亚" }],
                hasMore: false,
                nextOffset: 1,
            })),
        });

        const promise = promptCreateActorFolders({
            document: doc,
            dialog: createDialogHost(),
            jquery: createMockJQuery(doc),
            offline,
            accountId: "acc-1",
            entries: [
                makeEntry({
                    itemId: "500",
                    isFolder: true,
                    item: { folderId: "500", name: "三上悠亚", isFolder: true },
                    actors: ["三上悠亚"],
                    defaultActor: "三上悠亚",
                    candidateActors: ["三上悠亚"],
                }),
            ],
            multiActorPolicy: "first",
            defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
            defaultDownloadFolderId: "888",
            defaultDownloadPath: "/自定义下载",
            disallowFolderIds: ["500", "888"],
        });

        /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-confirm]")).click();
        const res = await promise;

        expect(offline.createFolder).not.toHaveBeenCalled();
        expect(res.createdByKey.size).toBe(0);
        expect(res.resolvedByItemId.size).toBe(0);
        expect(res.errors.get("500")).toContain("禁用目录");
    });

    it("同名探测命中另一待归档文件夹或默认下载目录 ID 时 fail-closed 拒复用且写入全组 errors", async () => {
        for (const hitId of ["509", "888"]) {
            const dom = createTestDom();
            const doc = dom.window.document;
            const offline = makeOfflineMock({
                listDirectory: vi.fn(async () => ({
                    items: [{ isFolder: true, folderId: hitId, name: "三上悠亚" }],
                    hasMore: false,
                    nextOffset: 1,
                })),
            });

            const promise = promptCreateActorFolders({
                document: doc,
                dialog: createDialogHost(),
                jquery: createMockJQuery(doc),
                offline,
                accountId: "acc-1",
                entries: [
                    makeEntry({
                        itemId: "501",
                        isFolder: false,
                        actors: ["三上悠亚"],
                        defaultActor: "三上悠亚",
                        candidateActors: ["三上悠亚"],
                    }),
                    makeEntry({
                        itemId: "502",
                        isFolder: false,
                        actors: ["三上悠亚"],
                        defaultActor: "三上悠亚",
                        candidateActors: ["三上悠亚"],
                    }),
                    makeEntry({
                        itemId: "509",
                        isFolder: true,
                        item: { folderId: "509", name: "无关文件夹", isFolder: true },
                        actors: ["其他演员"],
                        defaultActor: "其他演员",
                        candidateActors: ["其他演员"],
                    }),
                ],
                multiActorPolicy: "first",
                defaultParent: { folderId: "200", path: "/演员库", strictAncestorIds: ["10"] },
                defaultDownloadFolderId: "888",
                defaultDownloadPath: "/自定义下载",
                disallowFolderIds: ["888"],
            });

            // 避免无关文件夹行因其他原因影响当前组断言，将其跳过
            setSelectValue(doc, '[data-jhs-create-action="509"]', "skip");
            /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-confirm]")).click();
            const res = await promise;

            expect(offline.createFolder).not.toHaveBeenCalled();
            expect(res.createdByKey.size).toBe(0);
            expect(res.resolvedByItemId.size).toBe(0);
            expect(res.errors.get("501")).toContain("禁用目录");
            expect(res.errors.get("502")).toContain("禁用目录");
            expect(res.skippedItemIds.has("509")).toBe(true);
        }
    });

    it("默认父目录为待归档文件夹时，文件夹行改为 skip 或 fallback 仍拦截文件行 create，单行改选合法父目录后恢复可提交", async () => {
        for (const folderAction of ["skip", "fallback"]) {
            const dom = createTestDom();
            const doc = dom.window.document;
            const offline = makeOfflineMock({
                createFolder: vi.fn(async (_id, name, parentFolderId) => ({
                    success: true,
                    folderId: "999",
                    name,
                    parentFolderId,
                })),
            });
            const openFolderPicker = vi.fn(async () => ({
                folderId: "200",
                name: "演员库",
                path: "/演员库",
                trail: [{ cid: "10", name: "资料" }, { cid: "200", name: "演员库" }],
            }));

            const promise = promptCreateActorFolders({
                document: doc,
                dialog: createDialogHost(),
                jquery: createMockJQuery(doc),
                offline,
                openFolderPicker,
                accountId: "acc-1",
                entries: [
                    makeEntry({
                        itemId: "500",
                        isFolder: true,
                        item: { folderId: "500", name: "待归档夹", isFolder: true },
                        actors: ["演员甲"],
                        defaultActor: "演员甲",
                        candidateActors: ["演员甲"],
                        parentFolderId: "500",
                        parentPath: "/待归档夹",
                        parentStrictAncestorIds: ["10"],
                    }),
                    makeEntry({
                        itemId: "501",
                        isFolder: false,
                        item: { fileId: "501", name: "SSIS-001.mp4", isFolder: false },
                        actors: ["三上悠亚"],
                        defaultActor: "三上悠亚",
                        candidateActors: ["三上悠亚"],
                        parentFolderId: "500",
                        parentPath: "/待归档夹",
                        parentStrictAncestorIds: ["10"],
                    }),
                ],
                multiActorPolicy: "first",
                defaultParent: { folderId: "500", path: "/待归档夹", strictAncestorIds: ["10"] },
                defaultDownloadFolderId: "888",
                defaultDownloadPath: "/自定义下载",
                disallowFolderIds: ["500", "888"],
            });

            const defaultParentEl = doc.querySelector("[data-jhs-create-default-parent]");
            const rowErrEl = doc.querySelector('[data-jhs-create-row-error="501"]');
            const confirmBtn = /** @type {HTMLButtonElement} */ (doc.querySelector("[data-jhs-create-confirm]"));

            setSelectValue(doc, '[data-jhs-create-action="500"]', folderAction);

            expect(defaultParentEl?.classList.contains("jhs-115-sarch-create__parent-path--invalid")).toBe(true);
            expect(rowErrEl?.textContent).toContain("待归档文件夹");
            expect(confirmBtn.disabled).toBe(true);

            confirmBtn.click();
            await flushMicrotasks();
            expect(offline.createFolder).not.toHaveBeenCalled();

            /** @type {HTMLButtonElement} */ (doc.querySelector('[data-jhs-create-pick-row="501"]')).click();
            await flushMicrotasks();

            expect(confirmBtn.disabled).toBe(false);
            expect(rowErrEl?.textContent).toBe("");
            expect(doc.querySelector("[data-jhs-create-status]")?.textContent).toContain("独立父目录");

            confirmBtn.click();
            const res = await promise;

            expect(offline.createFolder).toHaveBeenCalledTimes(1);
            expect(offline.createFolder).toHaveBeenCalledWith(
                "one115",
                "三上悠亚",
                "200",
                expect.objectContaining({ expectedAccountId: "acc-1" }),
            );
            expect(res.resolvedByItemId.get("501")?.folderId).toBe("999");
            if (folderAction === "skip") {
                expect(res.skippedItemIds.has("500")).toBe(true);
            } else {
                expect(res.fallbackItemIds.has("500")).toBe(true);
            }
        }
    });
});
