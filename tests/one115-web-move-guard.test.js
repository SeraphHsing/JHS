// @ts-check
import { describe, expect, it, vi } from "vitest";
import { executeMoveWithVerify } from "../src/features/one115-web/template-organize-dialog.js";

/** @returns {{ moveItems: ReturnType<typeof vi.fn>, listDirectory: ReturnType<typeof vi.fn> }} */
function createOfflineMock() {
    return {
        moveItems: vi.fn(async () => ({ success: true, moved: 1 })),
        listDirectory: vi.fn(async () => ({ items: [], hasMore: false, nextOffset: 0 })),
    };
}

describe("executeMoveWithVerify: 账号校验、祖先链核验与防自移动护栏", () => {
    it.each(["", "   ", undefined])("accountId 为 %j 时零写请求并返回 auth-required 与逐任务 AUTH_REQUIRED", async (accountId) => {
        const offline = createOfflineMock();
        const tasks = [
            { itemId: "101", name: "A.mp4", isFolder: false, sourceFolderId: "10", targetFolderId: "20" },
            { itemId: "202", name: "DirB", isFolder: true, sourceFolderId: "10", targetFolderId: "30" },
        ];

        const res = await executeMoveWithVerify(tasks, {
            offline,
            accountId,
            sleep: async () => {},
        });

        expect(offline.moveItems).not.toHaveBeenCalled();
        expect(offline.listDirectory).not.toHaveBeenCalled();
        expect(res.succeeded).toEqual([]);
        expect(res.stoppedReason).toBe("auth-required");
        expect(res.stopMessage).toBe("未能确认 115 账号，请登录或刷新后重试");
        expect(res.failed).toEqual(tasks.map((task) => ({
            ...task,
            code: "AUTH_REQUIRED",
            error: "未能确认 115 账号，请登录或刷新后重试",
        })));
    });

    it("文件夹任务启用 requireTargetAncestors 且 targetAncestorIds 非数组时零写请求记录 ANCESTOR_UNVERIFIED", async () => {
        const offline = createOfflineMock();
        const onProgress = vi.fn();
        const res = await executeMoveWithVerify([
            {
                itemId: "301",
                name: "Dir-Null",
                isFolder: true,
                sourceFolderId: "10",
                targetFolderId: "20",
                requireTargetAncestors: true,
                targetAncestorIds: /** @type {any} */ (null),
            },
            {
                itemId: "302",
                name: "Dir-Undef",
                isFolder: true,
                sourceFolderId: "10",
                targetFolderId: "20",
                requireTargetAncestors: true,
            },
            {
                itemId: "303",
                name: "Dir-Ok",
                isFolder: true,
                sourceFolderId: "10",
                targetFolderId: "20",
                requireTargetAncestors: true,
                targetAncestorIds: ["9"],
            },
        ], { offline, accountId: "u1", sleep: async () => {}, onProgress });

        expect(res.stoppedReason).toBe("");
        expect(res.failed).toHaveLength(2);
        expect(res.failed.map((item) => [item.itemId, item.code])).toEqual([
            ["301", "ANCESTOR_UNVERIFIED"],
            ["302", "ANCESTOR_UNVERIFIED"],
        ]);
        expect(res.failed[0].error.length).toBeGreaterThan(0);
        expect(res.failed[1].error.length).toBeGreaterThan(0);
        expect(res.succeeded.map((item) => item.itemId)).toEqual(["303"]);
        expect(offline.moveItems).toHaveBeenCalledTimes(1);
        expect(offline.moveItems).toHaveBeenCalledWith(
            "one115",
            ["303"],
            "20",
            expect.objectContaining({ expectedAccountId: "u1", folderIds: ["303"] }),
        );
        expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ index: 0, status: "failed" }));
        expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ index: 1, status: "failed" }));
        expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ index: 2, status: "succeeded" }));
    });

    it("零写请求拦截自移动、同父目录原地移动与移入自身子孙目录", async () => {
        const offline = createOfflineMock();
        const res = await executeMoveWithVerify([
            { itemId: "200", name: "Self", isFolder: true, sourceFolderId: "10", targetFolderId: "200", targetAncestorIds: [] },
            { itemId: "201", name: "SameParent", isFolder: false, sourceFolderId: "10", targetFolderId: "10" },
            { itemId: "202", name: "Descendant", isFolder: true, sourceFolderId: "10", targetFolderId: "500", targetAncestorIds: ["99", "202", "400"] },
        ], { offline, accountId: "u1", sleep: async () => {} });

        expect(offline.moveItems).not.toHaveBeenCalled();
        expect(offline.listDirectory).not.toHaveBeenCalled();
        expect(res.succeeded).toEqual([]);
        expect(res.stoppedReason).toBe("");
        expect(res.failed.map((item) => [item.itemId, item.code])).toEqual([
            ["200", "self"],
            ["201", "same-parent"],
            ["202", "descendant"],
        ]);
        for (const failedItem of res.failed) {
            expect(failedItem.error.length).toBeGreaterThan(0);
        }
    });

    it("文件任务不传 folderIds，且文件 ID 与目标目录 ID 同号时不误拦合法移动", async () => {
        const offline = createOfflineMock();
        const res = await executeMoveWithVerify([
            { itemId: "20", name: "same-num.mp4", isFolder: false, sourceFolderId: "10", targetFolderId: "20" },
        ], { offline, accountId: "u1", sleep: async () => {} });

        expect(res.stoppedReason).toBe("");
        expect(res.failed).toEqual([]);
        expect(res.succeeded).toHaveLength(1);
        expect(offline.moveItems).toHaveBeenCalledTimes(1);
        const callArgs = offline.moveItems.mock.calls[0];
        expect(callArgs.slice(0, 3)).toEqual(["one115", ["20"], "20"]);
        expect(callArgs[3].expectedAccountId).toBe("u1");
        expect("folderIds" in callArgs[3]).toBe(false);
    });

    it("文件夹任务传 folderIds，且未传 requireTargetAncestors 时保持既有兼容放行", async () => {
        const offline = createOfflineMock();
        const res = await executeMoveWithVerify([
            { itemId: "888", name: "LegacyFolder", isFolder: true, sourceFolderId: "10", targetFolderId: "20" },
        ], { offline, accountId: "u1", sleep: async () => {} });

        expect(res.stoppedReason).toBe("");
        expect(res.failed).toEqual([]);
        expect(res.succeeded).toHaveLength(1);
        expect(offline.moveItems).toHaveBeenCalledTimes(1);
        expect(offline.moveItems).toHaveBeenCalledWith(
            "one115",
            ["888"],
            "20",
            { expectedAccountId: "u1", folderIds: ["888"] },
        );
    });

    it("规范化前导零与双零 ID 后零写请求拦截自移动与子孙移动，不误伤同号文件移动", async () => {
        const offline = createOfflineMock();
        const blocked = await executeMoveWithVerify([
            {
                itemId: "020",
                name: "SelfLeadingZero",
                isFolder: true,
                sourceFolderId: "10",
                targetFolderId: "20",
                requireTargetAncestors: true,
                targetAncestorIds: [],
            },
            {
                itemId: "20",
                name: "DescendantLeadingZero",
                isFolder: true,
                sourceFolderId: "10",
                targetFolderId: "50",
                requireTargetAncestors: true,
                targetAncestorIds: ["020"],
            },
            {
                itemId: "00",
                name: "SelfDoubleZero",
                isFolder: true,
                sourceFolderId: "10",
                targetFolderId: "0",
                requireTargetAncestors: true,
                targetAncestorIds: [],
            },
        ], { offline, accountId: "u1", sleep: async () => {} });

        expect(offline.moveItems).not.toHaveBeenCalled();
        expect(blocked.succeeded).toEqual([]);
        expect(blocked.stoppedReason).toBe("");
        expect(blocked.failed.map((item) => [item.itemId, item.code])).toEqual([
            ["020", "self"],
            ["20", "descendant"],
            ["00", "self"],
        ]);

        const allowed = await executeMoveWithVerify([
            {
                itemId: "020",
                name: "same-num-file.mp4",
                isFolder: false,
                sourceFolderId: "10",
                targetFolderId: "20",
            },
        ], { offline, accountId: "u1", sleep: async () => {} });
        expect(allowed.failed).toEqual([]);
        expect(allowed.succeeded).toHaveLength(1);
        expect(offline.moveItems).toHaveBeenCalledTimes(1);
        expect(offline.moveItems).toHaveBeenCalledWith(
            "one115",
            ["020"],
            "20",
            { expectedAccountId: "u1" },
        );
    });
});
