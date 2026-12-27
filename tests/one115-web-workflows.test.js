// @ts-check
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import {
    MOVE_BATCH_SIZE,
    MOVE_VERIFY_BACKOFF_MS,
    moveBatchWithDualDirVerify,
    runOne15MoveWorkflow,
    validateMoveTarget,
} from "../src/features/one115-web/move-workflow.js";
import {
    ONE115_WEB_RENAME_DIALOG_STYLES,
    ONE115_WEB_RENAME_DIALOG_STYLE_ID,
    RENAME_COMPARE_FILENAME,
    buildRenameComparePlan,
    buildRenameCompareTxtBlob,
    buildRenameCompareTxtContent,
    copyRenameCompareText,
    ensureOne15WebRenameDialogStyles,
    executeRenamePlan,
    exportRenameCompareTxt,
    renderRenameCompareDialogContent,
} from "../src/features/one115-web/rename-compare-dialog.js";
import {
    buildExternalJumpUrls,
    buildJavtrailersFallbackUrl,
    openSafeExternalUrl,
    openSubtitleWorkflowForRow,
    promptCarNumForAction,
    runScreenshotsActionForRow,
    runTrailerActionForRow,
    uploadCompanionCoverForRow,
} from "../src/features/one115-web/asset-and-jump-actions.js";

/** @param {Record<string, Array<{fileId?: string, folderId?: string, name: string, isFolder?: boolean}>>} dirs */
function createInMemoryListDirectory(dirs) {
    return vi.fn(async (_provider, folderId, options = {}) => {
        const list = dirs[String(folderId)] ?? [];
        const offset = Math.max(0, Number(options.offset || 0));
        const limit = Math.max(1, Number(options.limit || 100));
        const slice = list.slice(offset, offset + limit);
        const nextOffset = offset + slice.length;
        return {
            items: slice.map((item) => ({
                fileId: item.isFolder ? "" : String(item.fileId || ""),
                folderId: item.isFolder ? String(item.folderId || "") : String(folderId),
                name: item.name,
                isFolder: Boolean(item.isFolder),
            })),
            nextOffset,
            hasMore: nextOffset < list.length,
            total: list.length,
        };
    });
}

describe("one115-web move-workflow", () => {
    it("blocks moving into same parent, itself, or descendant folder without writing", async () => {
        const offline = { moveItems: vi.fn(), listDirectory: vi.fn() };
        const items = [{ fileId: "10", folderId: "", parentFolderId: "100", isFolder: false, name: "a.mp4" }];
        const folderItems = [{ fileId: "", folderId: "200", parentFolderId: "100", isFolder: true, name: "Sub" }];

        expect(validateMoveTarget({ items, sourceFolderId: "100", targetFolderId: "100" }).ok).toBe(false);
        expect(validateMoveTarget({ items: folderItems, sourceFolderId: "100", targetFolderId: "200" }).ok).toBe(false);
        expect(validateMoveTarget({
            items: folderItems,
            sourceFolderId: "100",
            targetFolderId: "300",
            targetAncestorIds: ["0", "100", "200"],
        }).ok).toBe(false);

        const blocked = await runOne15MoveWorkflow({
            items: folderItems,
            sourceFolderId: "100",
            targetFolderId: "300",
            targetAncestorIds: ["0", "100", "200"],
            offline,
            expectedAccountId: "999",
        });
        expect(blocked.status).toBe("blocked");
        expect(blocked.message).toMatch(/子文件夹/);
        expect(offline.moveItems).not.toHaveBeenCalled();
    });

    it("batches moves in chunks of 20 and leaves retryCount unset (underlying retryCount: 0)", async () => {
        const items = Array.from({ length: 45 }, (_, i) => ({
            fileId: String(i + 1),
            folderId: "",
            parentFolderId: "100",
            isFolder: false,
            name: `SSIS-${String(i + 1).padStart(3, "0")}.mp4`,
        }));
        const offline = {
            moveItems: vi.fn(async (_provider, ids) => ({ success: true, moved: ids.length })),
            listDirectory: vi.fn(),
            createFolder: vi.fn(),
            deleteFiles: vi.fn(),
        };

        const result = await runOne15MoveWorkflow({
            items,
            sourceFolderId: "100",
            targetFolderId: "500",
            offline,
            expectedAccountId: "acc-1",
        });

        expect(MOVE_BATCH_SIZE).toBe(20);
        expect(result.status).toBe("completed");
        expect(result.succeeded).toHaveLength(45);
        expect(result.unresolved).toHaveLength(0);
        expect(result.touched).toBe(false);
        expect(offline.moveItems).toHaveBeenCalledTimes(3);
        expect(offline.moveItems.mock.calls.map((call) => call[1].length)).toEqual([20, 20, 5]);
        for (const call of offline.moveItems.mock.calls) {
            expect(call[2]).toBe("500");
            expect(call[3].expectedAccountId).toBe("acc-1");
            expect(call[3].retryCount).toBeUndefined();
        }
        expect(offline.createFolder).not.toHaveBeenCalled();
        expect(offline.deleteFiles).not.toHaveBeenCalled();
    });

    it("marks failed move as succeeded when dual-dir verification confirms items landed in target", async () => {
        const items = [
            { fileId: "1", parentFolderId: "100", isFolder: false, name: "A.mp4" },
            { fileId: "2", parentFolderId: "100", isFolder: false, name: "B.mp4" },
        ];
        const sleep = vi.fn(async () => {});
        const offline = {
            moveItems: vi.fn(async () => {
                throw Object.assign(new Error("Request timeout <Message>secret</Message>"), { code: "TIMEOUT" });
            }),
            listDirectory: createInMemoryListDirectory({
                100: [],
                500: [
                    { fileId: "1", name: "A.mp4" },
                    { fileId: "2", name: "B.mp4" },
                ],
            }),
        };

        const res = await moveBatchWithDualDirVerify({
            offline,
            items,
            sourceFolderId: "100",
            targetFolderId: "500",
            expectedAccountId: "acc-1",
            sleep,
        });

        expect(res.succeeded.map((i) => i.fileId)).toEqual(["1", "2"]);
        expect(res.unresolved).toHaveLength(0);
        expect(res.autoRetried).toBe(false);
        expect(res.attempts).toBe(1);
        expect(offline.moveItems).toHaveBeenCalledTimes(1);
        // Both source and target were queried
        const queriedDirs = new Set(offline.listDirectory.mock.calls.map((c) => c[1]));
        expect(queriedDirs).toEqual(new Set(["100", "500"]));
    });

    it("never treats disappearance from source alone as success when target does not contain item", async () => {
        const items = [{ fileId: "1", parentFolderId: "100", isFolder: false, name: "Ghost.mp4" }];
        const sleep = vi.fn(async () => {});
        const offline = {
            moveItems: vi.fn(async () => {
                throw Object.assign(new Error("Network down"), { code: "NETWORK_ERROR" });
            }),
            listDirectory: createInMemoryListDirectory({
                100: [],
                500: [],
            }),
        };

        const res = await moveBatchWithDualDirVerify({
            offline,
            items,
            sourceFolderId: "100",
            targetFolderId: "500",
            expectedAccountId: "acc-1",
            sleep,
        });

        expect(res.succeeded).toHaveLength(0);
        expect(res.unresolved).toHaveLength(1);
        expect(res.autoRetried).toBe(true);
        // 1 initial + at most 1 auto retry
        expect(offline.moveItems).toHaveBeenCalledTimes(2);
        expect(MOVE_VERIFY_BACKOFF_MS).toEqual([0, 800, 1600, 3200]);
    });

    it("auto-retries at most once for transient error on only unlanded subset and supports manual retryUnresolved", async () => {
        const items = [
            { fileId: "1", parentFolderId: "100", isFolder: false, name: "A.mp4" },
            { fileId: "2", parentFolderId: "100", isFolder: false, name: "B.mp4" },
        ];
        const dirs = {
            100: [{ fileId: "2", name: "B.mp4" }],
            500: [{ fileId: "1", name: "A.mp4" }],
        };
        const sleep = vi.fn(async () => {});
        let callCount = 0;
        const offline = {
            moveItems: vi.fn(async (_p, ids) => {
                callCount += 1;
                if (callCount <= 2) {
                    throw Object.assign(new Error("Rate limited <SignatureProvided>sig</SignatureProvided>"), { code: "RATE_LIMITED" });
                }
                dirs[100] = [];
                dirs[500].push({ fileId: "2", name: "B.mp4" });
                return { success: true, moved: ids.length };
            }),
            listDirectory: createInMemoryListDirectory(dirs),
        };

        const firstRun = await runOne15MoveWorkflow({
            items,
            sourceFolderId: "100",
            targetFolderId: "500",
            offline,
            expectedAccountId: "acc-1",
            sleep,
        });

        expect(firstRun.status).toBe("partial");
        expect(firstRun.succeeded.map((i) => i.fileId)).toEqual(["1"]);
        expect(firstRun.unresolved.map((i) => i.fileId)).toEqual(["2"]);
        expect(offline.moveItems).toHaveBeenCalledTimes(2);
        expect(offline.moveItems.mock.calls[1][1]).toEqual(["2"]);
        expect(firstRun.warnings.join(" ")).not.toContain("sig");
        expect(firstRun.warnings.join(" ")).toContain("[REDACTED]");

        expect(typeof firstRun.retryUnresolved).toBe("function");
        const secondRun = await firstRun.retryUnresolved();
        expect(secondRun.status).toBe("completed");
        expect(secondRun.succeeded.map((i) => i.fileId)).toEqual(["2"]);
        expect(secondRun.unresolved).toHaveLength(0);
        expect(offline.moveItems).toHaveBeenCalledTimes(3);
        expect(offline.moveItems.mock.calls[2][1]).toEqual(["2"]);
    });

    it("does not auto-retry non-transient errors (AUTH_REQUIRED / ACCOUNT_MISMATCH)", async () => {
        const items = [{ fileId: "1", parentFolderId: "100", isFolder: false, name: "A.mp4" }];
        const sleep = vi.fn(async () => {});
        const offline = {
            moveItems: vi.fn(async () => {
                throw Object.assign(new Error("账号已切换"), { code: "ACCOUNT_MISMATCH" });
            }),
            listDirectory: createInMemoryListDirectory({
                100: [{ fileId: "1", name: "A.mp4" }],
                500: [],
            }),
        };

        const res = await runOne15MoveWorkflow({
            items,
            sourceFolderId: "100",
            targetFolderId: "500",
            offline,
            expectedAccountId: "acc-1",
            sleep,
        });

        expect(res.status).toBe("failed");
        expect(res.autoRetriedBatches).toBe(0);
        expect(res.unresolved).toHaveLength(1);
        expect(offline.moveItems).toHaveBeenCalledTimes(1);
    });

    it("stops subsequent batches and skips auto-retry on PAN115_ACCOUNT_MISMATCH", async () => {
        const items = Array.from({ length: 25 }, (_, i) => ({
            fileId: String(i + 1),
            parentFolderId: "100",
            isFolder: false,
            name: `SSIS-${String(i + 1).padStart(3, "0")}.mp4`,
        }));
        const sleep = vi.fn(async () => {});
        const offline = {
            moveItems: vi.fn(async () => {
                throw Object.assign(new Error("115 账号已切换"), { code: "PAN115_ACCOUNT_MISMATCH" });
            }),
            listDirectory: createInMemoryListDirectory({
                100: items.map((item) => ({ fileId: item.fileId, name: item.name })),
                500: [],
            }),
        };

        const res = await runOne15MoveWorkflow({
            items,
            sourceFolderId: "100",
            targetFolderId: "500",
            offline,
            expectedAccountId: "acc-1",
            sleep,
        });

        expect(res.status).toBe("failed");
        expect(res.autoRetriedBatches).toBe(0);
        expect(res.unresolved).toHaveLength(25);
        expect(offline.moveItems).toHaveBeenCalledTimes(1);
    });

    it("does not auto-retry when target directory listing is truncated (complete === false)", async () => {
        const items = [{ fileId: "999", parentFolderId: "100", isFolder: false, name: "Trunc.mp4" }];
        const sleep = vi.fn(async () => {});
        const offline = {
            moveItems: vi.fn(async () => {
                throw Object.assign(new Error("timeout"), { code: "TIMEOUT" });
            }),
            listDirectory: vi.fn(async (_provider, folderId, options = {}) => {
                if (String(folderId) === "100") {
                    return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                }
                const offset = Number(options.offset || 0);
                return {
                    items: [{ fileId: String(1000 + offset), folderId: "500", name: "other.mp4", isFolder: false }],
                    nextOffset: offset + 1,
                    hasMore: true,
                    total: 99999,
                };
            }),
        };

        const res = await moveBatchWithDualDirVerify({
            offline,
            items,
            sourceFolderId: "100",
            targetFolderId: "500",
            expectedAccountId: "acc-1",
            sleep,
        });

        expect(res.succeeded).toHaveLength(0);
        expect(res.unresolved).toHaveLength(1);
        expect(res.autoRetried).toBe(false);
        expect(res.attempts).toBe(1);
        expect(offline.moveItems).toHaveBeenCalledTimes(1);
    });

    it("does not reuse stale targetVerified from an earlier backoff round when latest target check fails", async () => {
        const items = [{ fileId: "1", parentFolderId: "100", isFolder: false, name: "Flaky.mp4" }];
        const sleep = vi.fn(async () => {});
        let targetCalls = 0;
        const offline = {
            moveItems: vi.fn(async () => {
                throw Object.assign(new Error("network down"), { code: "NETWORK_ERROR" });
            }),
            listDirectory: vi.fn(async (_provider, folderId) => {
                if (String(folderId) === "100") {
                    return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                }
                targetCalls += 1;
                if (targetCalls === 1) {
                    return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                }
                throw new Error("503 on retry");
            }),
        };

        const res = await moveBatchWithDualDirVerify({
            offline,
            items,
            sourceFolderId: "100",
            targetFolderId: "500",
            expectedAccountId: "acc-1",
            sleep,
        });

        expect(res.succeeded).toHaveLength(0);
        expect(res.unresolved).toHaveLength(1);
        expect(res.autoRetried).toBe(false);
        expect(res.attempts).toBe(1);
        expect(offline.moveItems).toHaveBeenCalledTimes(1);
    });

    it("returns readable failure when default open115FolderPicker lacks document or dialog", async () => {
        const offline = { moveItems: vi.fn(), listDirectory: vi.fn() };
        const res = await runOne15MoveWorkflow({
            items: [{ fileId: "1", parentFolderId: "100", isFolder: false, name: "A.mp4" }],
            sourceFolderId: "100",
            offline,
            folderPickerOptions: {},
        });

        expect(res.status).toBe("failed");
        expect(res.message).toMatch(/document|dialog/);
        expect(offline.moveItems).not.toHaveBeenCalled();
    });

    it("touches target folder only when enable115WebMoveTouchFolder is explicitly true and ignores touch failure", async () => {
        const items = [{ fileId: "1", parentFolderId: "100", isFolder: false, name: "A.mp4" }];
        const offline = {
            moveItems: vi.fn(async () => ({ success: true, moved: 1 })),
            listDirectory: vi.fn(),
            createFolder: vi.fn(async () => ({ success: true, folderId: "999" })),
            deleteFiles: vi.fn(async () => {
                throw new Error("delete temp failed");
            }),
        };

        const result = await runOne15MoveWorkflow({
            items,
            sourceFolderId: "100",
            targetFolderId: "500",
            offline,
            settings: { enable115WebMoveTouchFolder: true },
            expectedAccountId: "acc-1",
        });

        expect(result.status).toBe("completed");
        expect(result.succeeded).toHaveLength(1);
        expect(offline.createFolder).toHaveBeenCalledTimes(1);
        expect(offline.createFolder.mock.calls[0][0]).toBe("one115");
        expect(offline.createFolder.mock.calls[0][2]).toBe("500");
        expect(offline.deleteFiles).toHaveBeenCalledWith("one115", ["999"], expect.objectContaining({ expectedAccountId: "acc-1" }));
        expect(result.touched).toBe(false);
        expect(result.warnings.length).toBeGreaterThan(0);
    });

    it("cancels cleanly when folder picker returns null", async () => {
        const offline = { moveItems: vi.fn(), listDirectory: vi.fn() };
        const res = await runOne15MoveWorkflow({
            items: [{ fileId: "1", parentFolderId: "100", isFolder: false, name: "A.mp4" }],
            sourceFolderId: "100",
            offline,
            openFolderPicker: vi.fn(async () => null),
        });
        expect(res.status).toBe("cancelled");
        expect(offline.moveItems).not.toHaveBeenCalled();
    });
});

describe("one115-web rename-compare-dialog", () => {
    /** @type {JSDOM} */
    let dom;

    beforeEach(() => {
        dom = new JSDOM("<!doctype html><html><head></head><body></body></html>");
    });

    afterEach(() => {
        dom.window.close();
    });

    it("builds 20-variable rename preview with deduping and zero write side effects", () => {
        const plan = buildRenameComparePlan(
            [
                { fileId: "1", name: "ssis-001-C.mp4", isFolder: false },
                { fileId: "2", name: "ssis-001-c.mp4", isFolder: false },
                { fileId: "3", name: "vacation_clip.mp4", isFolder: false },
            ],
            {
                template: "${code}${suffix}-${titlezh}",
                metaByCode: {
                    "SSIS-001": { titleZh: "中文标题", title: "EN", actors: ["演员A"], date: "2026-01-02" },
                },
            },
        );

        expect(plan.entries).toHaveLength(3);
        expect(plan.entries[0].code).toBe("SSIS-001");
        expect(plan.entries[0].targetName).toBe("SSIS-001-C-中文标题.01.mp4");
        expect(plan.entries[1].targetName).toBe("SSIS-001-C-中文标题.02.mp4");
        expect(plan.entries[2].skipped).toBe(true);
        expect(plan.changedCount).toBe(2);
        expect(plan.skippedCount).toBe(1);
    });

    it("renames folders as whole segments without stripping extension-like endings", () => {
        const plan = buildRenameComparePlan(
            [{ folderId: "200", name: "SSIS-001.mp4", isFolder: true }],
            { template: "${code}" },
        );
        expect(plan.entries[0].skipped).toBe(false);
        expect(plan.entries[0].targetName).toBe("SSIS-001");
        expect(plan.entries[0].rename).toBe(true);
    });

    it("injects styles idempotently and adheres to style token rules", () => {
        ensureOne15WebRenameDialogStyles(dom.window.document);
        ensureOne15WebRenameDialogStyles(dom.window.document);
        const nodes = dom.window.document.querySelectorAll(`#${ONE115_WEB_RENAME_DIALOG_STYLE_ID}`);
        expect(nodes).toHaveLength(1);
        expect(ONE115_WEB_RENAME_DIALOG_STYLES).not.toMatch(/z-index\s*:\s*\d/i);
        expect(ONE115_WEB_RENAME_DIALOG_STYLES).not.toMatch(/\sstyle\s*=/i);
    });

    it("renders compare dialog purely with textContent and resists XSS payloads", () => {
        const xssName = "<img src=x onerror=\"alert(1)\">SSIS-123.mp4";
        const { entries } = buildRenameComparePlan([{ fileId: "1", name: xssName, isFolder: false }], {
            template: "${code}",
        });
        const root = renderRenameCompareDialogContent({
            document: dom.window.document,
            entries,
        });
        expect(root.querySelector("img")).toBeNull();
        expect(root.innerHTML).not.toContain("<img");
        expect(root.textContent).toContain(xssName);
        expect(root.textContent).toContain("复制对比");
        expect(root.textContent).toContain("导出 TXT");
    });

    it("shows failure message instead of exported when onExport returns ok: false", () => {
        const { entries } = buildRenameComparePlan([{ fileId: "1", name: "abc-001.mp4", isFolder: false }], {
            template: "${code}",
        });
        const root = renderRenameCompareDialogContent({
            document: dom.window.document,
            entries,
            onExport: () => ({ ok: false, message: "导出被取消" }),
        });
        const exportBtn = /** @type {HTMLButtonElement} */ (root.querySelector('[data-action="export"]'));
        exportBtn.click();
        const status = root.querySelector('[role="status"]');
        expect(status?.textContent).not.toContain("已导出");
        expect(status?.textContent).toContain("导出被取消");
    });

    it("copies comparison text and exports UTF-8 BOM Rename_Compare.txt with revokeObjectURL", async () => {
        const { entries } = buildRenameComparePlan([{ fileId: "1", name: "abc-001.mp4", isFolder: false }], {
            template: "${code}",
        });
        const writeText = vi.fn(async () => {});
        const copied = await copyRenameCompareText(entries, { clipboard: { writeText } });
        expect(copied.ok).toBe(true);
        expect(writeText).toHaveBeenCalledWith(expect.stringContaining("abc-001.mp4 → ABC-001.mp4"));

        const bomContent = buildRenameCompareTxtContent(entries);
        expect(bomContent.startsWith("\uFEFF")).toBe(true);

        const blob = buildRenameCompareTxtBlob(entries);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
        expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes)).toBe(bomContent);

        const createObjectURL = vi.fn(() => "blob:test-rename-txt");
        const revokeObjectURL = vi.fn();
        const clickSpy = vi.spyOn(dom.window.HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
        const exported = exportRenameCompareTxt(entries, {
            document: dom.window.document,
            URL: { createObjectURL, revokeObjectURL },
        });
        expect(exported.filename).toBe(RENAME_COMPARE_FILENAME);
        expect(RENAME_COMPARE_FILENAME).toBe("Rename_Compare.txt");
        expect(createObjectURL).toHaveBeenCalledTimes(1);
        expect(clickSpy).toHaveBeenCalledTimes(1);
        expect(revokeObjectURL).toHaveBeenCalledWith("blob:test-rename-txt");
        clickSpy.mockRestore();
    });

    it("executes rename plan with expectedAccountId, abort support, and XML redaction", async () => {
        const { entries } = buildRenameComparePlan([
            { fileId: "1", name: "abc-001.mp4", isFolder: false },
            { fileId: "2", name: "abc-002.mp4", isFolder: false },
        ], { template: "${code}" });
        const offline = {
            renameFile: vi.fn(async (_p, fileId) => {
                if (fileId === "2") throw new Error("fail <OSSAccessKeyId>AKIA123</OSSAccessKeyId>");
                return { success: true };
            }),
        };
        const result = await executeRenamePlan({
            entries,
            offline,
            expectedAccountId: "acc-7",
        });
        expect(offline.renameFile).toHaveBeenCalledWith("one115", "1", "ABC-001.mp4", expect.objectContaining({ expectedAccountId: "acc-7" }));
        expect(result.succeeded).toHaveLength(1);
        expect(result.failed).toHaveLength(1);
        expect(result.failed[0].error).not.toContain("AKIA123");
        expect(result.failed[0].error).toContain("[REDACTED]");
    });
});

describe("one115-web asset-and-jump-actions", () => {
    it("prompts for carNum when missing without calling renameFile and passes one115 to getAccountIdentity", async () => {
        const getAccountIdentity = vi.fn(async (integrationId, _context) => {
            if (typeof integrationId !== "string") throw new TypeError(`adapter id not string: ${typeof integrationId}`);
            return { accountId: "u1" };
        });
        const offline = { renameFile: vi.fn(), getAccountIdentity };
        const executeCommand = vi.fn(async () => ({ ok: true }));
        const promptCarNum = vi.fn(async () => "IPX-177");

        const res = await openSubtitleWorkflowForRow({
            row: { fileId: "11", name: "no_code_video.mp4", parentFolderId: "888" },
            offline,
            executeCommand,
            promptCarNum,
        });

        expect(promptCarNum).toHaveBeenCalledTimes(1);
        expect(getAccountIdentity).toHaveBeenCalledWith("one115", expect.objectContaining({ scope: undefined }));
        expect(offline.renameFile).not.toHaveBeenCalled();
        expect(res.ok).toBe(true);
        expect(executeCommand).toHaveBeenCalledWith("subtitle.open", {
            carNum: "IPX-177",
            lockedMatch: { folderId: "888", name: "no_code_video.mp4", accountId: "u1" },
        });
    });

    it("refuses subtitle.open when folderId is missing and falls back to currentCid when available", async () => {
        const executeCommand = vi.fn(async () => ({ ok: true }));
        const missing = await openSubtitleWorkflowForRow({
            row: { fileId: "11", name: "IPX-177.mp4", parentFolderId: "" },
            currentCid: "",
            accountId: "u1",
            executeCommand,
        });
        expect(missing.ok).toBe(false);
        expect(executeCommand).not.toHaveBeenCalled();

        const fallback = await openSubtitleWorkflowForRow({
            row: { fileId: "11", name: "IPX-177.mp4", parentFolderId: "" },
            currentCid: "321",
            accountId: "u1",
            executeCommand,
        });
        expect(fallback.ok).toBe(true);
        expect(executeCommand).toHaveBeenCalledWith("subtitle.open", {
            carNum: "IPX-177",
            lockedMatch: { folderId: "321", name: "IPX-177.mp4", accountId: "u1" },
        });
    });

    it("renders prompt input dialog stating search-only without modifying filenames", async () => {
        const dom = new JSDOM("<!doctype html><html><body></body></html>");
        const promise = promptCarNumForAction({
            document: dom.window.document,
            title: "输入番号",
            message: "无法自动识别番号",
        });
        const dialog = dom.window.document.querySelector(".jhs-115-carnum-prompt");
        expect(dialog).not.toBeNull();
        expect(dialog?.textContent).toContain("仅用于本次搜索与查询");
        expect(dialog?.textContent).toContain("不会修改 115 文件名");
        const input = /** @type {HTMLInputElement} */ (dialog?.querySelector("input"));
        input.value = "MIDV-001";
        const confirmBtn = /** @type {HTMLButtonElement} */ (dialog?.querySelector('[data-action="confirm"]'));
        confirmBtn.click();
        expect(await promise).toBe("MIDV-001");
        dom.window.close();
    });

    it("resolves missing pickCode on demand before calling uploadCompanionCover", async () => {
        const resolveRowPickCode = vi.fn(async () => ({ ok: true, pickCode: "pc_abc" }));
        const uploadCompanionCover = vi.fn(async () => ({ status: "uploaded", fileId: "cov-1", filename: "SSIS-001.jpg", warnings: [] }));

        const okRes = await uploadCompanionCoverForRow({
            row: { fileId: "1", name: "SSIS-001.mp4", parentFolderId: "500" },
            accountId: "acc-1",
            resolveRowPickCode,
            scrape: { uploadCompanionCover },
        });
        expect(okRes.ok).toBe(true);
        expect(resolveRowPickCode).toHaveBeenCalledTimes(1);
        expect(uploadCompanionCover).toHaveBeenCalledWith(
            expect.objectContaining({ folderId: "500", name: "SSIS-001.mp4", pickCode: "pc_abc", accountId: "acc-1" }),
            expect.objectContaining({ carNum: "SSIS-001", accountId: "acc-1" }),
        );

        const failRes = await uploadCompanionCoverForRow({
            row: { fileId: "2", name: "SSIS-002.mp4", parentFolderId: "500" },
            accountId: "acc-1",
            resolveRowPickCode: vi.fn(async () => ({ ok: false, reason: "scan-limit-exceeded", message: "未在前 10 页定位到该文件" })),
            scrape: { uploadCompanionCover },
        });
        expect(failRes.ok).toBe(false);
        expect(failRes.message).toContain("前 10 页");

        const skippedRes = await uploadCompanionCoverForRow({
            row: { fileId: "3", name: "SSIS-003.mp4", parentFolderId: "500", pickCode: "pc_skip" },
            accountId: "acc-1",
            scrape: {
                uploadCompanionCover: vi.fn(async () => ({
                    status: "skipped",
                    fileId: "",
                    filename: "SSIS-003.jpg",
                    warnings: ["未获取到公共封面"],
                })),
            },
        });
        expect(skippedRes.ok).toBe(false);
        expect(skippedRes.reason).toBe("skipped");
        expect(skippedRes.message).toContain("未获取到公共封面");
    });

    it("builds safe HTTPS external jump URLs with encodeURIComponent and opens via GM_openInTab", () => {
        const urls = buildExternalJumpUrls("SSIS 001/test", {
            javdbOrigin: "http://evil.example.com",
            javbusOrigin: "https://www.javbus.com",
        });
        expect(urls.find((u) => u.id === "javdb")?.url).toBe("https://javdb.com/search?q=SSIS%20001%2Ftest&f=all");
        expect(urls.find((u) => u.id === "javbus")?.url).toBe("https://www.javbus.com/SSIS%20001%2Ftest");
        expect(buildJavtrailersFallbackUrl("SSIS 001")).toBe("https://javtrailers.com/search/SSIS%20001");

        const openInTab = vi.fn();
        expect(openSafeExternalUrl("javascript:alert(1)", { openInTab }).ok).toBe(false);
        expect(openInTab).not.toHaveBeenCalled();
        expect(openSafeExternalUrl("https://javtrailers.com/search/SSIS-001", { openInTab }).ok).toBe(true);
        expect(openInTab).toHaveBeenCalledWith("https://javtrailers.com/search/SSIS-001", { active: true, insert: true });
    });

    it("uses dmm.getPreviewForMovie directly and falls back to javtrailers external link on failure", async () => {
        const dmmOk = { getPreviewForMovie: vi.fn(async () => ({ sources: [{ url: "https://cc3001.dmm.co.jp/a.mp4" }], pageUrl: "https://www.dmm.co.jp/a" })) };
        const okRes = await runTrailerActionForRow({
            row: { name: "SSIS-001.mp4" },
            dmm: dmmOk,
        });
        expect(okRes.ok).toBe(true);
        expect(okRes.mode).toBe("direct");

        const notify = vi.fn();
        const dmmFail = {
            getPreviewForMovie: vi.fn(async () => {
                throw Object.assign(new Error("Region blocked <Message>geo</Message>"), { code: "REGION_BLOCKED" });
            }),
        };
        const failRes = await runTrailerActionForRow({
            row: { name: "SSIS-001.mp4" },
            dmm: dmmFail,
            notify,
        });
        expect(failRes.ok).toBe(false);
        expect(failRes.mode).toBe("fallback");
        expect(failRes.fallbackUrl).toBe("https://javtrailers.com/search/SSIS-001");
        expect(notify).toHaveBeenCalled();

        const emptyObjRes = await runTrailerActionForRow({
            row: { name: "SSIS-002.mp4" },
            dmm: { getPreviewForMovie: vi.fn(async () => ({ sources: {}, pageUrl: "https://www.dmm.co.jp/b" })) },
            notify,
        });
        expect(emptyObjRes.ok).toBe(false);
        expect(emptyObjRes.mode).toBe("fallback");
        expect(emptyObjRes.fallbackUrl).toBe("https://javtrailers.com/search/SSIS-002");
    });

    it("resolves screenshots and opens image viewer with firstUrl + options.images + preferLocalDocument: true", async () => {
        const urls = ["https://javstore.net/1.jpg", "https://javstore.net/2.jpg"];
        const screenshotService = {
            resolve: vi.fn(async () => urls),
        };
        const openImageViewer = vi.fn((source, options) => {
            if (typeof source !== "string" || !Array.isArray(options?.images) || !options.images.length) return undefined;
            return { close: vi.fn() };
        });
        const res = await runScreenshotsActionForRow({
            row: { name: "SSIS-001.mp4" },
            screenshotService,
            openImageViewer,
        });
        expect(res.ok).toBe(true);
        expect(screenshotService.resolve).toHaveBeenCalledWith({ carNum: "SSIS-001" }, expect.any(Object));
        expect(openImageViewer).toHaveBeenCalledWith(
            "https://javstore.net/1.jpg",
            expect.objectContaining({ images: urls, preferLocalDocument: true }),
        );

        const missingSessionRes = await runScreenshotsActionForRow({
            row: { name: "SSIS-002.mp4" },
            screenshotService,
            openImageViewer: vi.fn(() => undefined),
        });
        expect(missingSessionRes.ok).toBe(false);
    });
});
