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
    createRenameCompareDialogController,
    ensureOne15WebRenameDialogStyles,
    executeRenamePlan,
    exportRenameCompareTxt,
    formatRenameCompareText,
    renderRenameCompareDialogContent,
} from "../src/features/one115-web/rename-compare-dialog.js";
import { DependencyContainer } from "../src/app/dependency-container.js";
import one115WebManifest from "../src/features/one115-web/manifest.js";
import { PORT, REGISTRY, SERVICE } from "../src/contracts/tokens.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { createOne115HostAdapter } from "../src/platform/hosts/one115-host-adapter.js";
import {
    ONE115_WEB_SETTINGS_KEY,
    One115WebSettingsBridge,
} from "../src/services/one-one-five-web-settings-bridge.js";
import { ONE115_PUBLIC_META_CACHE_KEY } from "../src/features/one115-web/public-meta-loader.js";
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

    it("enforces mutually exclusive settings-bridge notices and independent meta/cache notices", () => {
        const items = [{ fileId: "1", name: "SSIS-001.mp4", isFolder: false }];

        const lockedPlan = buildRenameComparePlan(items, {
            template: "",
            templateMeta: {
                rawTemplate: "",
                bridgeReadonlyLocked: true,
                bridgeNeverSynced: true,
                metaCacheReadonlyLocked: true,
            },
        });
        expect(lockedPlan.notices.map((n) => n.code)).toContain("bridge-readonly-locked");
        expect(lockedPlan.notices.map((n) => n.code)).not.toContain("bridge-never-synced");
        expect(lockedPlan.notices.map((n) => n.code)).not.toContain("template-empty-default");
        expect(lockedPlan.notices.find((n) => n.code === "bridge-readonly-locked")?.level).toBe("error");
        expect(lockedPlan.notices.map((n) => n.code)).toContain("meta-cache-readonly-locked");

        const unsyncedPlan = buildRenameComparePlan(items, {
            template: "",
            templateMeta: {
                rawTemplate: "",
                bridgeReadonlyLocked: false,
                bridgeNeverSynced: true,
            },
        });
        expect(unsyncedPlan.notices.map((n) => n.code)).toContain("bridge-never-synced");
        expect(unsyncedPlan.notices.map((n) => n.code)).not.toContain("template-empty-default");

        const emptyTplPlan = buildRenameComparePlan(items, {
            template: "   ",
            templateMeta: {
                rawTemplate: "   ",
                bridgeReadonlyLocked: false,
                bridgeNeverSynced: false,
            },
        });
        expect(emptyTplPlan.effectiveTemplate).toBe("${code}${suffix}");
        expect(emptyTplPlan.notices.map((n) => n.code)).toContain("template-empty-default");
    });

    it("separates fetchable missing, partial missing, empty-target, unverified, and auto-busy notices", () => {
        const busyPlan = buildRenameComparePlan(
            [
                { fileId: "1", name: "SSIS-001.mp4", isFolder: false },
                { fileId: "2", name: "SSIS-002.mp4", isFolder: false },
                { fileId: "3", name: "random_clip.mp4", isFolder: false },
            ],
            {
                template: "${title}",
                metaByCode: {
                    "SSIS-002": { actors: ["演员A"] },
                },
                parentFolderName: "杂项目录",
                templateMeta: {
                    rawTemplate: "${title}",
                    autoBusyText: "正在自动拉取元数据…",
                },
            },
        );
        expect(busyPlan.fetchableMissingCodes).toEqual(["SSIS-001"]);
        expect(busyPlan.partialMissingCount).toBe(1);
        expect(busyPlan.partialMissingVars).toEqual(["title"]);
        expect(busyPlan.entries[0].skipped).toBe(true);
        expect(busyPlan.entries[0].reason).toBe("empty-target");
        expect(busyPlan.entries[2].skipped).toBe(true);
        expect(busyPlan.entries[2].reason).toBe("unverified");
        const busyCodes = busyPlan.notices.map((n) => n.code);
        expect(busyCodes).toContain("auto-busy");
        expect(busyCodes).not.toContain("meta-fetchable-missing");
        expect(busyCodes).toContain("meta-partial-missing");
        expect(busyCodes).toContain("skipped-empty-target");
        expect(busyCodes).toContain("skipped-unverified");
        expect(busyPlan.notices.find((n) => n.code === "skipped-unverified")?.text).toContain("杂项目录");
        expect(formatRenameCompareText(busyPlan.entries)).toContain("SSIS-001.mp4 （跳过：模板渲染为空，缺所需变量）");
        expect(formatRenameCompareText(busyPlan.entries)).toContain("random_clip.mp4 （跳过：未识别番号）");

        const idlePlan = buildRenameComparePlan(
            [{ fileId: "1", name: "SSIS-001.mp4", isFolder: false }],
            { template: "${title}", metaByCode: {} },
        );
        expect(idlePlan.notices.map((n) => n.code)).toContain("meta-fetchable-missing");
        expect(idlePlan.notices.map((n) => n.code)).not.toContain("auto-busy");
    });

    it("borrows unique parent folder code for pure numeric video parts and reports lookup states", () => {
        const borrowed = buildRenameComparePlan(
            [
                { fileId: "1", name: "1.mp4", isFolder: false },
                { fileId: "2", name: "02.mkv", isFolder: false },
            ],
            {
                template: "${code}${suffix}-${title}",
                parentFolderName: "SSIS-001 收藏",
                parentFolderLookupStatus: "ok",
                metaByCode: { "SSIS-001": { title: "Title" } },
            },
        );
        expect(borrowed.borrowedParentCount).toBe(2);
        expect(borrowed.fetchableMissingCodes).toEqual([]);
        expect(borrowed.entries[0]).toMatchObject({
            code: "SSIS-001",
            borrowedFromParent: true,
            borrowedParentCode: "SSIS-001",
            skipped: false,
        });
        expect(borrowed.entries[0].targetName).toBe("SSIS-001-cd1-Title.mp4");
        expect(borrowed.entries[1].targetName).toBe("SSIS-001-cd2-Title.mkv");
        expect(borrowed.notices.map((n) => n.code)).toContain("parent-code-borrowed");

        const missingMeta = buildRenameComparePlan(
            [{ fileId: "1", name: "1.mp4", isFolder: false }],
            {
                template: "${code}-${titlezh}",
                parentFolderName: "SSIS-001",
                parentFolderLookupStatus: "ok",
                metaByCode: {},
            },
        );
        expect(missingMeta.fetchableMissingCodes).toEqual(["SSIS-001"]);
        expect(missingMeta.usesTitleZh).toBe(true);

        const multiCode = buildRenameComparePlan(
            [{ fileId: "1", name: "1.mp4", isFolder: false }],
            {
                template: "${code}",
                parentFolderName: "SSIS-001 ABP-123",
                parentFolderLookupStatus: "ok",
            },
        );
        expect(multiCode.borrowedParentCount).toBe(0);
        expect(multiCode.entries[0].skipped).toBe(true);
        expect(multiCode.notices.find((n) => n.code === "skipped-unverified")?.text).toContain("SSIS-001 ABP-123");

        for (const rejectedParent of [
            "Some.Movie.2021.1080p.BluRay.x264-GROUP",
            "Photoshop.2024.v25.1.0",
        ]) {
            const rejectedPlan = buildRenameComparePlan(
                [{ fileId: "1", name: "1.mp4", isFolder: false }],
                {
                    template: "${code}${suffix}",
                    parentFolderName: rejectedParent,
                    parentFolderLookupStatus: "ok",
                },
            );
            expect(rejectedPlan.borrowedParentCount, rejectedParent).toBe(0);
            expect(rejectedPlan.entries[0].skipped, rejectedParent).toBe(true);
            expect(rejectedPlan.entries[0].targetName, rejectedParent).not.toMatch(/^(?:MOVIE|PHOTOSHOP)-202[14]-cd1\.mp4$/i);
            expect(rejectedPlan.notices.map((n) => n.code), rejectedParent).not.toContain("parent-code-borrowed");
        }

        const failedLookup = buildRenameComparePlan(
            [{ fileId: "1", name: "1.mp4", isFolder: false }],
            { parentFolderLookupStatus: "failed" },
        );
        expect(failedLookup.notices.map((n) => n.code)).toContain("parent-dir-lookup-failed");

        const emptyLookup = buildRenameComparePlan(
            [{ fileId: "1", name: "1.mp4", isFolder: false }],
            { parentFolderLookupStatus: "empty" },
        );
        expect(emptyLookup.notices.map((n) => n.code)).toContain("parent-dir-lookup-empty");
    });

    it("disambiguates A/B/C alpha discs via visible sibling names and preserves index order during dedupe", () => {
        const disambiguated = buildRenameComparePlan(
            [
                { fileId: "2", name: "EBVR-016-B.mp4", parentFolderId: "42", isFolder: false },
                { fileId: "3", name: "EBVR-016-C.mp4", parentFolderId: "42", isFolder: false },
            ],
            {
                template: "${code}${suffix}",
                siblingNamesByFolderId: {
                    42: ["EBVR-016-A.mp4", "EBVR-016-B.mp4", "EBVR-016-C.mp4"],
                },
            },
        );
        expect(disambiguated.entries[0].targetName).toBe("EBVR-016-cd2.mp4");
        expect(disambiguated.entries[1].targetName).toBe("EBVR-016-cd3.mp4");
        expect(disambiguated.entries[1].alphaDiscDisambiguated).toBe(true);
        expect(disambiguated.notices.map((n) => n.code)).toContain("alpha-disc-disambiguated");

        const dedupeOrder = buildRenameComparePlan(
            [
                { fileId: "0", name: "notes.mp4", isFolder: false },
                { fileId: "2", name: "ssis-001-C.mp4", isFolder: false },
                { fileId: "3", name: "ssis-001-c.mp4", isFolder: false },
            ],
            { template: "${code}${suffix}" },
        );
        expect(dedupeOrder.entries.map((e) => e.id)).toEqual(["0", "2", "3"]);
        expect(dedupeOrder.dedupedCount).toBe(2);
        expect(dedupeOrder.entries[1].deduped).toBe(true);
        expect(dedupeOrder.entries[2].deduped).toBe(true);
        expect(dedupeOrder.notices.map((n) => n.code)).toContain("dedupe-collision");
    });

    it("tracks translatableMissingCodes only for non-Chinese titles lacking titleZh", () => {
        const plan = buildRenameComparePlan(
            [
                { fileId: "1", name: "SSIS-001.mp4", isFolder: false },
                { fileId: "2", name: "SSIS-002.mp4", isFolder: false },
                { fileId: "3", name: "SSIS-003.mp4", isFolder: false },
                { fileId: "4", name: "SSIS-004.mp4", isFolder: false },
            ],
            {
                template: "${code}-${titlezh}-${year}",
                metaByCode: {
                    "SSIS-001": { title: "こんにちは世界", date: "2026-05-01" },
                    "SSIS-002": { title: "中文标题", date: "2026-05-01" },
                    "SSIS-003": { title: "こんにちは", titleZh: "你好", date: "2026-05-01" },
                    "SSIS-004": { title: "hello world", titlezh: "世界你好", date: "2026-05-01" },
                },
            },
        );
        expect(plan.usesTitleZh).toBe(true);
        expect(plan.translatableMissingCodes).toEqual(["SSIS-001"]);
        expect(plan.partialMissingCount).toBe(0);
    });

    it("controller preserves user deselection across updates, auto-selects newly resolved empty-target rows, and handles fetch errors safely", async () => {
        const initialPlan = buildRenameComparePlan(
            [
                { fileId: "1", name: "ssis-001.mp4", isFolder: false },
                { fileId: "2", name: "ssis-002.mp4", isFolder: false },
            ],
            {
                template: "${title}",
                metaByCode: {
                    "SSIS-001": { title: "Alpha" },
                },
            },
        );
        expect(initialPlan.entries[0].rename).toBe(true);
        expect(initialPlan.entries[1].skipped).toBe(true);
        expect(initialPlan.entries[1].reason).toBe("empty-target");

        /** @type {((ctx?: { onProgress?: (text: string) => void }) => Promise<any>)} */
        const onFetchMeta = vi.fn(async ({ onProgress } = {}) => {
            onProgress?.("进度 1/1");
            return {
                plan: buildRenameComparePlan(
                    [
                        { fileId: "1", name: "ssis-001.mp4", isFolder: false },
                        { fileId: "2", name: "ssis-002.mp4", isFolder: false },
                    ],
                    {
                        template: "${title}",
                        metaByCode: {
                            "SSIS-001": { title: "Alpha" },
                            "SSIS-002": { title: "Beta" },
                        },
                    },
                ),
                summaryText: "已补全 1 项元数据",
            };
        });
        const onConfirm = vi.fn();
        const scope = new LifecycleScope("dialog-test");
        const controller = createRenameCompareDialogController({
            document: dom.window.document,
            plan: initialPlan,
            scope,
            autoFetchOnOpen: true,
            onFetchMeta,
            onConfirm,
        });
        dom.window.document.body.append(controller.root);

        // User unchecks first row before refresh
        const firstCheckbox = /** @type {HTMLInputElement} */ (controller.root.querySelectorAll('input[type="checkbox"]')[0]);
        expect(firstCheckbox.checked).toBe(true);
        firstCheckbox.checked = false;
        firstCheckbox.dispatchEvent(new dom.window.Event("change"));

        await controller.triggerAutoFetch();
        expect(onFetchMeta).toHaveBeenCalledTimes(1);
        const checkboxesAfter = controller.root.querySelectorAll('input[type="checkbox"]');
        expect(/** @type {HTMLInputElement} */ (checkboxesAfter[0]).checked).toBe(false);
        expect(/** @type {HTMLInputElement} */ (checkboxesAfter[1]).checked).toBe(true);
        expect(/** @type {HTMLInputElement} */ (checkboxesAfter[1]).disabled).toBe(false);
        expect(controller.root.querySelector('[role="status"]')?.textContent).toBe("已补全 1 项元数据");

        // Trigger confirm -> only row 2 selected
        /** @type {HTMLButtonElement} */ (controller.root.querySelector('[data-action="confirm"]')).click();
        expect(onConfirm).toHaveBeenCalledWith([expect.objectContaining({ fileId: "2", targetName: "Beta.mp4" })]);

        // No pending work -> triggerAutoFetch skips onFetchMeta
        await controller.triggerAutoFetch();
        expect(onFetchMeta).toHaveBeenCalledTimes(1);

        // Render XSS notice safely via textContent
        controller.update(buildRenameComparePlan(
            [{ fileId: "1", name: "SSIS-001.mp4", isFolder: false }],
            {
                template: "${code}",
                templateMeta: {
                    fetchStatusNotice: { level: "warning", code: "xss", text: "<script>alert(1)</script>提示" },
                },
            },
        ));
        expect(controller.root.querySelector("script")).toBeNull();
        expect(controller.root.querySelector(".jhs-115-rename-compare__notice.is-warning")?.textContent).toBe("<script>alert(1)</script>提示");

        // Error path redacts sensitive XML tags into role=alert
        const failCtrl = createRenameCompareDialogController({
            document: dom.window.document,
            plan: initialPlan,
            scope,
            autoFetchOnOpen: true,
            onFetchMeta: vi.fn(async () => {
                throw new Error("boom <OSSAccessKeyId>SECRET</OSSAccessKeyId>");
            }),
        });
        dom.window.document.body.append(failCtrl.root);
        await failCtrl.triggerAutoFetch();
        const alertEl = failCtrl.root.querySelector('[role="alert"]');
        expect(alertEl?.hasAttribute("hidden")).toBe(false);
        expect(alertEl?.textContent).not.toContain("SECRET");
        expect(alertEl?.textContent).toContain("[REDACTED]");

        scope.dispose();
    });

    it("falls back from empty titleZh to lowercase titlezh without partial-missing or redundant translation", () => {
        const plan = buildRenameComparePlan(
            [{ fileId: "1", name: "SSIS-001.mp4", isFolder: false }],
            {
                template: "${code}-${titlezh}",
                metaByCode: {
                    "SSIS-001": { title: "こんにちは世界", titleZh: "", titlezh: "已有小写译文" },
                },
            },
        );
        expect(plan.entries[0].targetName).toBe("SSIS-001-已有小写译文.mp4");
        expect(plan.entries[0].missingMetaVars).toEqual([]);
        expect(plan.partialMissingCount).toBe(0);
        expect(plan.translatableMissingCodes).toEqual([]);
        expect(plan.notices.map((n) => n.code)).not.toContain("meta-partial-missing");
    });

    it("distinguishes skipped-unverified notice when parent folder code was borrowed by numeric parts", () => {
        const plan = buildRenameComparePlan(
            [
                { fileId: "1", name: "1.mp4", isFolder: false },
                { fileId: "2", name: "random_clip.mp4", isFolder: false },
            ],
            {
                template: "${code}${suffix}",
                parentFolderName: "SSIS-001",
                parentFolderLookupStatus: "ok",
            },
        );
        const codes = plan.notices.map((n) => n.code);
        expect(codes).toContain("parent-code-borrowed");
        expect(codes).toContain("skipped-unverified");
        const unverifiedText = plan.notices.find((n) => n.code === "skipped-unverified")?.text ?? "";
        expect(unverifiedText).not.toContain("无唯一番号可供借用");
        expect(unverifiedText).toContain("仅纯数字分片支持借用当前目录番号「SSIS-001」");
    });

    it("resets fetch button aria-busy and label when aborted while root remains connected, keeping it disabled", async () => {
        const initialPlan = buildRenameComparePlan(
            [{ fileId: "1", name: "SSIS-001.mp4", isFolder: false }],
            { template: "${code}-${title}", metaByCode: {} },
        );
        const abortCases = [
            {
                name: "stoppedReason-aborted",
                run: async () => ({ plan: initialPlan, stoppedReason: "aborted" }),
            },
            {
                name: "throws-AbortError",
                run: async () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); },
            },
        ];
        for (const testCase of abortCases) {
            const scope = new LifecycleScope(`abort-ui-${testCase.name}`);
            /** @type {(v?: any) => void} */
            let resolveFetch = () => {};
            /** @type {(e: any) => void} */
            let rejectFetch = () => {};
            const ctrl = createRenameCompareDialogController({
                document: dom.window.document,
                plan: initialPlan,
                scope,
                autoFetchOnOpen: true,
                onFetchMeta: () => new Promise((resolve, reject) => {
                    resolveFetch = resolve;
                    rejectFetch = reject;
                }),
            });
            dom.window.document.body.append(ctrl.root);
            const btn = /** @type {HTMLButtonElement} */ (ctrl.root.querySelector('[data-action="fetch-meta"]'));
            const pending = ctrl.triggerAutoFetch();
            expect(btn.getAttribute("aria-busy")).toBe("true");
            scope.dispose();
            if (testCase.name === "stoppedReason-aborted") {
                resolveFetch({ plan: initialPlan, stoppedReason: "aborted" });
            } else {
                rejectFetch(Object.assign(new Error("aborted"), { name: "AbortError" }));
            }
            await pending;
            expect(ctrl.root.isConnected, testCase.name).toBe(true);
            expect(btn.getAttribute("aria-busy"), testCase.name).toBe("false");
            expect(btn.textContent, testCase.name).toBe("重新拉取 / 重试补全");
            expect(btn.disabled, testCase.name).toBe(true);
            ctrl.root.remove();
        }
    });

    it("treats code-only or unsanitizable titles as partial-missing without scheduling translation or prompting retry", () => {
        // 1. meta.title === code with ${title}
        const titlePlan = buildRenameComparePlan(
            [{ fileId: "1", name: "SSIS-001.mp4", isFolder: false }],
            { template: "${title}", metaByCode: { "SSIS-001": { code: "SSIS-001", title: "SSIS-001" } } },
        );
        expect(titlePlan.entries[0].skipped).toBe(true);
        expect(titlePlan.entries[0].reason).toBe("empty-target");
        expect(titlePlan.entries[0].missingMetaVars).toEqual(["title"]);
        expect(titlePlan.partialMissingCount).toBe(1);
        expect(titlePlan.fetchableMissingCodes).toEqual([]);
        expect(titlePlan.translatableMissingCodes).toEqual([]);
        expect(titlePlan.notices.map((n) => n.code)).toContain("meta-partial-missing");
        const titleEmptyNotice = titlePlan.notices.find((n) => n.code === "skipped-empty-target")?.text ?? "";
        expect(titleEmptyNotice).not.toContain("重试补全");

        const titleCtrl = createRenameCompareDialogController({
            document: dom.window.document,
            plan: titlePlan,
            onFetchMeta: vi.fn(async () => ({ plan: titlePlan })),
        });
        const retryBtn = /** @type {HTMLButtonElement} */ (titleCtrl.root.querySelector('[data-action="fetch-meta"]'));
        expect(retryBtn.disabled).toBe(true);

        // 2. meta.title === code and stripped/sanitized empties with ${titlezh}
        const codeOnlyZh = buildRenameComparePlan(
            [{ fileId: "1", name: "SSIS-001.mp4", isFolder: false }],
            { template: "${titlezh}", metaByCode: { "SSIS-001": { code: "SSIS-001", title: "SSIS-001" } } },
        );
        expect(codeOnlyZh.entries[0].missingMetaVars).toEqual(["titlezh"]);
        expect(codeOnlyZh.partialMissingCount).toBe(1);
        expect(codeOnlyZh.translatableMissingCodes).toEqual([]);
        expect(codeOnlyZh.notices.find((n) => n.code === "skipped-empty-target")?.text ?? "").not.toContain("重试补全");

        const symbolsOnly = buildRenameComparePlan(
            [{ fileId: "1", name: "SSIS-001.mp4", isFolder: false }],
            { template: "${title}", metaByCode: { "SSIS-001": { title: ":::" } } },
        );
        expect(symbolsOnly.entries[0].missingMetaVars).toEqual(["title"]);
        expect(symbolsOnly.partialMissingCount).toBe(1);
        expect(symbolsOnly.translatableMissingCodes).toEqual([]);

        const strippedPrefixZh = buildRenameComparePlan(
            [{ fileId: "1", name: "SSIS-001.mp4", isFolder: false }],
            { template: "${titlezh}", metaByCode: { "SSIS-001": { title: "SSIS-001 日本語タイトル", titleZh: "SSIS-001" } } },
        );
        expect(strippedPrefixZh.translatableMissingCodes).toEqual(["SSIS-001"]);

        const codeOnlyWithValidZh = buildRenameComparePlan(
            [{ fileId: "1", name: "SSIS-001.mp4", isFolder: false }],
            { template: "${titlezh}", metaByCode: { "SSIS-001": { title: "SSIS-001", titleZh: "中文标题" } } },
        );
        expect(codeOnlyWithValidZh.entries[0].targetName).toBe("中文标题.mp4");
        expect(codeOnlyWithValidZh.entries[0].missingMetaVars).toEqual([]);
        expect(codeOnlyWithValidZh.partialMissingCount).toBe(0);
        expect(codeOnlyWithValidZh.translatableMissingCodes).toEqual([]);
    });
});

describe("one115-web manifest rename auto-fetch, translation guard, and parent borrowing", () => {
    /** @param {Array<{ fileId: string, name: string, selected?: boolean, folderCid?: string }>} rows */
    function setupRenameDom(rows, url = "https://115.com/?cid=42") {
        const dom = new JSDOM(`<!doctype html><html><head></head><body>
            <div data-netdisk-toolbar="true">
                <button type="button" data-netdisk-view="list"><i class="icon-file-model ifm-list blue"></i></button>
            </div>
            <div class="file-list-wrap" data-netdisk-keyboard="true" data-netdisk-list-selectable="true">
                ${rows.map((r, idx) => `
                <div class="file-list-item" data-file-id="${r.folderCid ? "" : r.fileId}" data-index="${idx}">
                    <div class="group relative file-list-item"${r.folderCid ? ` data-netdisk-folder-cid="${r.folderCid}"` : ""}>
                        <div data-netdisk-list-row="true">
                            <div class="checkbox-area sel-label"><input type="checkbox"${r.selected !== false ? " checked" : ""} /></div>
                            <div data-netdisk-name-line="true"><div class="file-name-responsive" title="${r.name}"><span>${r.name}</span></div></div>
                        </div>
                    </div>
                </div>`).join("")}
            </div>
        </body></html>`, { url });
        const menu = dom.window.document.createElement("div");
        menu.className = "fixed bg-white rounded-lg shadow-xl border py-2";
        const renameBtn = dom.window.document.createElement("button");
        renameBtn.type = "button";
        renameBtn.setAttribute("data-menu-action", "rename");
        renameBtn.textContent = "rename";
        menu.append(renameBtn);
        dom.window.document.body.append(menu);
        return { dom, menu };
    }

    /** @param {{ template?: string, epoch?: number, seq?: number, readonlyLocked?: boolean, storageInitial?: Record<string, any> }} [opts] */
    function createRenameStorageAndBridge(opts = {}) {
        const store = new Map(Object.entries(opts.storageInitial ?? {}));
        if (opts.readonlyLocked) {
            store.set(ONE115_WEB_SETTINGS_KEY, { version: 999, epoch: 1, seq: 1, writable: {}, projection: {} });
        } else if (opts.epoch !== 0 || opts.seq !== 0) {
            store.set(ONE115_WEB_SETTINGS_KEY, {
                version: 1,
                epoch: opts.epoch ?? 1,
                seq: opts.seq ?? 1,
                writerId: "main-origin",
                updatedAt: 1000,
                writable: {
                    enable115WebContextMenu: true,
                    enable115WebMenuRename: true,
                },
                projection: {
                    oneOneFiveRenameTemplate: opts.template ?? "${code}${suffix}",
                },
            });
        }
        const storage = {
            store,
            getValue: vi.fn((key, fallback = undefined) => (store.has(key) ? structuredClone(store.get(key)) : fallback)),
            setValue: vi.fn((key, value) => { store.set(key, structuredClone(value)); }),
            removeValue: vi.fn((key) => { store.delete(key); }),
            listenValue: vi.fn(() => 1),
            unlistenValue: vi.fn(),
        };
        const bridge = new One115WebSettingsBridge({
            storage,
            defaults: opts.epoch === 0 && opts.seq === 0
                ? {
                    writable: {
                        enable115WebContextMenu: true,
                        enable115WebMenuRename: true,
                    },
                }
                : undefined,
        });
        if (opts.readonlyLocked) {
            bridge.read = vi.fn(() => ({
                version: 1,
                epoch: 1,
                seq: 1,
                writerId: "main-origin",
                updatedAt: 1000,
                readonlyLocked: true,
                writable: {
                    enable115WebContextMenu: true,
                    enable115WebMenuRename: true,
                },
                projection: {
                    oneOneFiveRenameTemplate: "",
                },
            }));
            bridge.getMergedSnapshot = vi.fn(() => ({
                enable115WebContextMenu: true,
                enable115WebMenuRename: true,
                oneOneFiveRenameTemplate: "",
            }));
        }
        return { storage, bridge };
    }

    /** @param {{ dom: JSDOM, bridge: any, storage: any, listDirectory?: any, getMovie?: any, javbusGetDetail?: any, translation?: any }} params */
    async function activateAndOpenRename({ dom, bridge, storage, listDirectory, getMovie, javbusGetDetail, translation }) {
        const doc = dom.window.document;
        const win = dom.window;
        const prevMutationObserver = globalThis.MutationObserver;
        const prevRequestAnimationFrame = globalThis.requestAnimationFrame;
        const prevCancelAnimationFrame = globalThis.cancelAnimationFrame;
        globalThis.MutationObserver = win.MutationObserver;
        if (typeof globalThis.requestAnimationFrame !== "function") {
            globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
        }
        if (typeof globalThis.cancelAnimationFrame !== "function") {
            globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
        }
        /** @type {any} */
        let openedOpts = null;
        /** @type {Promise<void>} */
        let settled = Promise.resolve();
        const dialog = {
            open: vi.fn((opts) => {
                openedOpts = opts;
                settled = Promise.resolve().then(() => opts.success?.());
                return 1;
            }),
            close: vi.fn(() => {
                openedOpts?.end?.();
            }),
            confirm: vi.fn(),
        };
        const scope = new LifecycleScope("manifest-rename-integration");
        scope.addCleanup(() => {
            if (prevMutationObserver === undefined) delete /** @type {any} */ (globalThis).MutationObserver;
            else globalThis.MutationObserver = prevMutationObserver;
            if (prevRequestAnimationFrame === undefined) delete /** @type {any} */ (globalThis).requestAnimationFrame;
            else globalThis.requestAnimationFrame = prevRequestAnimationFrame;
            if (prevCancelAnimationFrame === undefined) delete /** @type {any} */ (globalThis).cancelAnimationFrame;
            else globalThis.cancelAnimationFrame = prevCancelAnimationFrame;
        });
        const deps = {
            [PORT.host]: createOne115HostAdapter(doc, win),
            [PORT.style]: { register: vi.fn(() => () => {}) },
            [SERVICE.offline]: {
                api: {
                    listDirectory: listDirectory ?? vi.fn(async () => ({ items: [], breadcrumbs: [] })),
                    renameFile: vi.fn(async () => ({ success: true })),
                },
                match: { accountId: "acc-1", resolvePlayAction: vi.fn(async () => ({ ok: false })) },
                scrape: { uploadCompanionCover: vi.fn(async () => ({ status: "skipped" })) },
                actorFolders: { matchActors: vi.fn(async () => ({ matches: [] })) },
                folderPins: { list: vi.fn(() => []) },
                webSummary: { getMovie: getMovie ?? vi.fn(() => null), getAvatar: vi.fn(() => null) },
                webSettingsBridge: bridge,
            },
            [SERVICE.storage]: storage,
            [SERVICE.http]: { request: vi.fn(async () => ({ data: null })) },
            [SERVICE.domUi]: { openImageViewer: vi.fn(() => null), isMobileMode: () => false },
            [SERVICE.dialog]: dialog,
            [SERVICE.notifications]: { info: vi.fn(), ok: vi.fn(), error: vi.fn() },
            [SERVICE.clipboard]: { copyText: vi.fn(async () => true), writeRaw: vi.fn(async () => true) },
            [SERVICE.screenshot]: { resolve: vi.fn(async () => []) },
            [SERVICE.clog]: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
            [SERVICE.translation]: translation ?? null,
            [REGISTRY.integration]: {
                getAdapter: vi.fn((id) => (id === "javbus" && javbusGetDetail ? { getDetail: javbusGetDetail } : null)),
            },
        };
        const handle = await one115WebManifest.activate(deps, {
            scope,
            site: "one115",
            route: "other",
            executeCommand: vi.fn(async () => ({ ok: true })),
        });
        const flush = async (ticks = 12) => {
            await settled;
            for (let i = 0; i < ticks; i += 1) {
                await new Promise((resolve) => setTimeout(resolve, 0));
            }
        };
        return {
            handle,
            scope,
            dialog,
            deps,
            getRoot: () => /** @type {HTMLElement | null} */ (openedOpts?.content ?? null),
            getOpenedOpts: () => openedOpts,
            flush,
        };
    }

    it("never calls listDirectory for coded files and borrows parent code on first frame from peekMetadata without flashing missing", async () => {
        // 1. Coded file -> zero listDirectory
        const coded = setupRenameDom([{ fileId: "1", name: "ABC-123.mp4" }]);
        const codedBridge = createRenameStorageAndBridge({ template: "${code}${suffix}" });
        const listDirCoded = vi.fn(async () => ({ breadcrumbs: [{ cid: "42", name: "SHOULD-001" }] }));
        const codedCtx = await activateAndOpenRename({
            dom: coded.dom,
            bridge: codedBridge.bridge,
            storage: codedBridge.storage,
            listDirectory: listDirCoded,
        });
        coded.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new coded.dom.window.MouseEvent("click", { bubbles: true }));
        await codedCtx.flush(3);
        expect(listDirCoded).not.toHaveBeenCalled();
        codedCtx.handle.dispose();
        codedCtx.scope.dispose();
        coded.dom.window.close();

        // 2. Pure numeric part with cached parent code -> single listDirectory + first-frame peekMetadata prefill, zero source fetch
        const part = setupRenameDom([{ fileId: "2", name: "1.mp4" }], "https://115.com/?cid=42");
        const partBridge = createRenameStorageAndBridge({
            template: "${code}${suffix}-${title}",
            storageInitial: {
                [ONE115_PUBLIC_META_CACHE_KEY]: {
                    version: 1,
                    entries: {
                        "SSIS-001": {
                            source: "javbus",
                            miss: false,
                            updatedAt: Date.now(),
                            lastAccessAt: Date.now(),
                            meta: { carNum: "SSIS-001", title: "CachedTitle" },
                        },
                    },
                },
            },
        });
        const listDirPart = vi.fn(async () => ({ breadcrumbs: [{ cid: "0", name: "根目录" }, { cid: "42", name: "SSIS-001" }] }));
        const javbusGetDetail = vi.fn(async () => ({ title: "RemoteTitle" }));
        const partCtx = await activateAndOpenRename({
            dom: part.dom,
            bridge: partBridge.bridge,
            storage: partBridge.storage,
            listDirectory: listDirPart,
            javbusGetDetail,
        });
        part.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new part.dom.window.MouseEvent("click", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(listDirPart).toHaveBeenCalledTimes(1);
        expect(listDirPart).toHaveBeenCalledWith("one115", "42", expect.objectContaining({ offset: 0, limit: 1, scope: expect.any(Object) }));
        const firstFrameText = partCtx.getRoot()?.textContent ?? "";
        expect(firstFrameText).toContain("SSIS-001-cd1-CachedTitle.mp4");
        expect(firstFrameText).not.toContain("本地暂无缓存已暂留空回退");
        await partCtx.flush(3);
        expect(javbusGetDetail).not.toHaveBeenCalled();
        partCtx.handle.dispose();
        partCtx.scope.dispose();
        part.dom.window.close();
    });

    it("distinguishes listDirectory failed, empty breadcrumbs, and non-unique parent folder names", async () => {
        const cases = [
            {
                name: "failed",
                listDirectory: vi.fn(async () => { throw new Error("network down"); }),
                expectedText: "读取当前目录名称失败",
            },
            {
                name: "empty",
                listDirectory: vi.fn(async () => ({ breadcrumbs: [] })),
                expectedText: "未获取到当前目录名称",
            },
            {
                name: "non-unique",
                listDirectory: vi.fn(async () => ({ breadcrumbs: [{ cid: "42", name: "SSIS-001 ABP-123" }] })),
                expectedText: "无唯一番号可供借用",
            },
        ];
        for (const testCase of cases) {
            const { dom, menu } = setupRenameDom([{ fileId: "1", name: "1.mp4" }], "https://115.com/?cid=42");
            const { storage, bridge } = createRenameStorageAndBridge({ template: "${code}" });
            const ctx = await activateAndOpenRename({ dom, bridge, storage, listDirectory: testCase.listDirectory });
            menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
            await ctx.flush(3);
            expect(ctx.getRoot()?.textContent, testCase.name).toContain(testCase.expectedText);
            ctx.handle.dispose();
            ctx.scope.dispose();
            dom.window.close();
        }
    });

    it("limits auto metadata fetch concurrency to 2, stops dispatching on rate limit, and reports partial/not-found notices", async () => {
        const rows = ["SSIS-001.mp4", "SSIS-002.mp4", "SSIS-003.mp4", "SSIS-004.mp4", "SSIS-005.mp4"]
            .map((name, idx) => ({ fileId: String(idx + 1), name }));
        const { dom, menu } = setupRenameDom(rows);
        const { storage, bridge } = createRenameStorageAndBridge({ template: "${title}" });

        let active = 0;
        let maxActive = 0;
        /** @type {string[]} */
        const requested = [];
        const javbusGetDetail = vi.fn(async ({ carNum }) => {
            requested.push(carNum);
            active += 1;
            maxActive = Math.max(maxActive, active);
            await new Promise((resolve) => setTimeout(resolve, carNum === "SSIS-001" ? 460 : 20));
            active -= 1;
            if (carNum === "SSIS-002") throw Object.assign(new Error("429"), { code: "RATE_LIMITED" });
            return { title: `T-${carNum}` };
        });

        const ctx = await activateAndOpenRename({ dom, bridge, storage, javbusGetDetail });
        menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
        for (let i = 0; i < 125; i += 1) {
            await new Promise((resolve) => setTimeout(resolve, 20));
            if (ctx.getRoot()?.textContent?.includes("元数据触发公共源限流/冷却")) break;
        }
        expect(maxActive).toBe(2);
        expect(requested.length).toBeLessThan(5);
        expect(ctx.getRoot()?.textContent).toContain("元数据触发公共源限流/冷却");
        ctx.handle.dispose();
        ctx.scope.dispose();
        dom.window.close();

        // partial error + not found
        const errDom = setupRenameDom([
            { fileId: "1", name: "SSIS-010.mp4" },
            { fileId: "2", name: "SSIS-011.mp4" },
        ]);
        const errBridge = createRenameStorageAndBridge({ template: "${code}-${title}" });
        const errCtx = await activateAndOpenRename({
            dom: errDom.dom,
            bridge: errBridge.bridge,
            storage: errBridge.storage,
            javbusGetDetail: vi.fn(async ({ carNum }) => {
                if (carNum === "SSIS-010") throw Object.assign(new Error("timeout"), { code: "TIMEOUT" });
                return null;
            }),
        });
        errDom.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new errDom.dom.window.MouseEvent("click", { bubbles: true }));
        await errCtx.flush(6);
        for (let i = 0; i < 100; i += 1) {
            if (errCtx.getRoot()?.textContent?.includes("有 1 项元数据请求失败/超时")) break;
            await new Promise((resolve) => setTimeout(resolve, 20));
        }
        expect(errCtx.getRoot()?.textContent).toContain("有 1 项元数据请求失败/超时");
        errCtx.handle.dispose();
        errCtx.scope.dispose();
        errDom.dom.window.close();

        const nfDom = setupRenameDom([{ fileId: "1", name: "SSIS-012.mp4" }]);
        const nfBridge = createRenameStorageAndBridge({ template: "${code}-${title}" });
        const nfCtx = await activateAndOpenRename({
            dom: nfDom.dom,
            bridge: nfBridge.bridge,
            storage: nfBridge.storage,
            javbusGetDetail: vi.fn(async () => null),
        });
        nfDom.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new nfDom.dom.window.MouseEvent("click", { bubbles: true }));
        await nfCtx.flush(6);
        expect(nfCtx.getRoot()?.textContent).toContain("公共源未收录");
        nfCtx.handle.dispose();
        nfCtx.scope.dispose();
        nfDom.dom.window.close();
    });

    it("gates automatic titlezh translation on googleOnly === true and reuses peekCached without calling translate", async () => {
        // 1. googleOnly !== true -> never call translate and show channel unavailable notice
        const blocked = setupRenameDom([{ fileId: "1", name: "SSIS-001.mp4" }]);
        const blockedBridge = createRenameStorageAndBridge({ template: "${code}-${titlezh}" });
        const blockedTranslate = vi.fn(async () => "不应被调用");
        const blockedCtx = await activateAndOpenRename({
            dom: blocked.dom,
            bridge: blockedBridge.bridge,
            storage: blockedBridge.storage,
            getMovie: (code) => (code === "SSIS-001" ? { title: "こんにちは世界" } : null),
            translation: {
                googleOnly: false,
                peekCached: vi.fn(async () => ""),
                translate: blockedTranslate,
            },
        });
        blocked.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new blocked.dom.window.MouseEvent("click", { bubbles: true }));
        await blockedCtx.flush(6);
        expect(blockedTranslate).not.toHaveBeenCalled();
        expect(blockedCtx.getRoot()?.textContent).toContain("中文标题自动翻译通道尚未就绪");
        blockedCtx.handle.dispose();
        blockedCtx.scope.dispose();
        blocked.dom.window.close();

        // 2. peekCached hit -> zero translate() call
        const cached = setupRenameDom([{ fileId: "1", name: "SSIS-002.mp4" }]);
        const cachedBridge = createRenameStorageAndBridge({ template: "${code}-${titlezh}" });
        const cachedTranslate = vi.fn(async () => "不应被调用");
        const cachedCtx = await activateAndOpenRename({
            dom: cached.dom,
            bridge: cachedBridge.bridge,
            storage: cachedBridge.storage,
            getMovie: (code) => (code === "SSIS-002" ? { title: "こんにちは世界" } : null),
            translation: {
                googleOnly: true,
                peekCached: vi.fn(async () => "你好世界"),
                translate: cachedTranslate,
            },
        });
        cached.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new cached.dom.window.MouseEvent("click", { bubbles: true }));
        await cachedCtx.flush(6);
        expect(cachedTranslate).not.toHaveBeenCalled();
        expect(cachedCtx.getRoot()?.textContent).toContain("SSIS-002-你好世界.mp4");
        cachedCtx.handle.dispose();
        cachedCtx.scope.dispose();
        cached.dom.window.close();

        // 3. googleOnly === true -> bounded concurrency 2 and rate-limit stop
        const live = setupRenameDom([
            { fileId: "1", name: "SSIS-021.mp4" },
            { fileId: "2", name: "SSIS-022.mp4" },
            { fileId: "3", name: "SSIS-023.mp4" },
            { fileId: "4", name: "SSIS-024.mp4" },
        ]);
        const liveBridge = createRenameStorageAndBridge({ template: "${code}-${titlezh}" });
        let txActive = 0;
        let txMax = 0;
        /** @type {string[]} */
        const txSeen = [];
        const liveCtx = await activateAndOpenRename({
            dom: live.dom,
            bridge: liveBridge.bridge,
            storage: liveBridge.storage,
            getMovie: (code) => ({ title: `日本語タイトル${code}` }),
            translation: {
                googleOnly: true,
                peekCached: vi.fn(async () => ""),
                translate: vi.fn(async (_text, opts) => {
                    txSeen.push(opts.cacheAlias);
                    txActive += 1;
                    txMax = Math.max(txMax, txActive);
                    await new Promise((resolve) => setTimeout(resolve, 15));
                    txActive -= 1;
                    if (opts.cacheAlias === "SSIS-022") {
                        throw Object.assign(new Error("limit"), { code: "RATE_LIMITED" });
                    }
                    return `译文${opts.cacheAlias}`;
                }),
            },
        });
        live.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new live.dom.window.MouseEvent("click", { bubbles: true }));
        for (let i = 0; i < 40; i += 1) {
            await new Promise((resolve) => setTimeout(resolve, 5));
            if (liveCtx.getRoot()?.textContent?.includes("中文标题翻译触发限流/冷却")) break;
        }
        expect(txMax).toBe(2);
        expect(txSeen.length).toBeLessThan(4);
        expect(liveCtx.getRoot()?.textContent).toContain("中文标题翻译触发限流/冷却");
        liveCtx.handle.dispose();
        liveCtx.scope.dispose();
        live.dom.window.close();
    });

    it("pauses remaining translations and shows rate-limit notice on padded lowercase rate_limited code", async () => {
        const padded = setupRenameDom([
            { fileId: "1", name: "SSIS-041.mp4" },
            { fileId: "2", name: "SSIS-042.mp4" },
            { fileId: "3", name: "SSIS-043.mp4" },
            { fileId: "4", name: "SSIS-044.mp4" },
        ]);
        const paddedBridge = createRenameStorageAndBridge({ template: "${code}-${titlezh}" });
        /** @type {string[]} */
        const seen = [];
        const ctx = await activateAndOpenRename({
            dom: padded.dom,
            bridge: paddedBridge.bridge,
            storage: paddedBridge.storage,
            getMovie: (code) => ({ title: `日本語タイトル${code}` }),
            translation: {
                googleOnly: true,
                peekCached: vi.fn(async () => ""),
                translate: vi.fn(async (_text, opts) => {
                    seen.push(opts.cacheAlias);
                    await new Promise((resolve) => setTimeout(resolve, 15));
                    if (opts.cacheAlias === "SSIS-042") {
                        throw Object.assign(new Error("limit"), { code: "  rate_limited  " });
                    }
                    return `译文${opts.cacheAlias}`;
                }),
            },
        });
        padded.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new padded.dom.window.MouseEvent("click", { bubbles: true }));
        for (let i = 0; i < 40; i += 1) {
            await new Promise((resolve) => setTimeout(resolve, 5));
            const txt = ctx.getRoot()?.textContent ?? "";
            if (txt.includes("中文标题翻译触发限流/冷却") || txt.includes("中文标题翻译失败")) break;
        }
        expect(seen.length).toBeLessThan(4);
        expect(ctx.getRoot()?.textContent).toContain("中文标题翻译触发限流/冷却");
        ctx.handle.dispose();
        ctx.scope.dispose();
        padded.dom.window.close();
    });

    it("passes bridge readonlyLocked / never-synced states and disambiguates B/C selection via visible A row", async () => {
        const { dom, menu } = setupRenameDom([
            { fileId: "1", name: "EBVR-016-A.mp4", selected: false },
            { fileId: "2", name: "EBVR-016-B.mp4", selected: true },
            { fileId: "3", name: "EBVR-016-C.mp4", selected: true },
        ]);
        const { storage, bridge } = createRenameStorageAndBridge({ readonlyLocked: true });
        const ctx = await activateAndOpenRename({ dom, bridge, storage });
        menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
        await ctx.flush(3);
        const text = ctx.getRoot()?.textContent ?? "";
        expect(text).toContain("配置同步已进入只读保护态");
        expect(text).toContain("EBVR-016-cd2.mp4");
        expect(text).toContain("EBVR-016-cd3.mp4");
        expect(text).toContain("已参考当前页面可见的同目录文件完成 A/B/C 分碟消歧");
        ctx.handle.dispose();
        ctx.scope.dispose();
        dom.window.close();

        // never-synced bridge state (epoch === 0 && seq === 0) via real manifest menu path
        const ns = setupRenameDom([{ fileId: "1", name: "SSIS-001.mp4", selected: true }]);
        const nsBridge = createRenameStorageAndBridge({ epoch: 0, seq: 0 });
        const nsCtx = await activateAndOpenRename({ dom: ns.dom, bridge: nsBridge.bridge, storage: nsBridge.storage });
        ns.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new ns.dom.window.MouseEvent("click", { bubbles: true }));
        await nsCtx.flush(3);
        const nsText = nsCtx.getRoot()?.textContent ?? "";
        expect(nsText).toContain("尚未检测到主站同步的重命名模板配置");
        expect(nsText).not.toContain("主站「重命名模板」留空");
        nsCtx.handle.dispose();
        nsCtx.scope.dispose();
        ns.dom.window.close();
    });

    it("does not abort Step A metadata refresh when translationService.peekCached throws and still propagates AbortError", async () => {
        const { dom, menu } = setupRenameDom([{ fileId: "1", name: "SSIS-001.mp4" }]);
        const { storage, bridge } = createRenameStorageAndBridge({ template: "${code}-${titlezh}" });
        const ctx = await activateAndOpenRename({
            dom,
            bridge,
            storage,
            javbusGetDetail: vi.fn(async () => ({ title: "日本語タイトル" })),
            translation: {
                googleOnly: false,
                peekCached: vi.fn(async () => { throw new Error("IDB corrupted"); }),
                translate: vi.fn(async () => "不应被调用"),
            },
        });
        menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
        await ctx.flush(8);
        const root = ctx.getRoot();
        expect(root?.textContent).toContain("SSIS-001-日本語タイトル.mp4");
        expect(root?.textContent).toContain("中文标题自动翻译通道尚未就绪");
        expect(root?.querySelector('[role="alert"]')?.hasAttribute("hidden")).toBe(true);
        ctx.handle.dispose();
        ctx.scope.dispose();
        dom.window.close();

        // AbortError thrown by peekCached cancels silently without alert
        const abortSetup = setupRenameDom([{ fileId: "1", name: "SSIS-002.mp4" }]);
        const abortBridge = createRenameStorageAndBridge({ template: "${code}-${titlezh}" });
        const abortCtx = await activateAndOpenRename({
            dom: abortSetup.dom,
            bridge: abortBridge.bridge,
            storage: abortBridge.storage,
            javbusGetDetail: vi.fn(async () => ({ title: "日本語タイトル" })),
            translation: {
                googleOnly: true,
                peekCached: vi.fn(async () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); }),
                translate: vi.fn(async () => "不应被调用"),
            },
        });
        abortSetup.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new abortSetup.dom.window.MouseEvent("click", { bubbles: true }));
        await abortCtx.flush(6);
        expect(abortCtx.getRoot()?.querySelector('[role="alert"]')?.hasAttribute("hidden")).toBe(true);
        expect(abortCtx.deps[SERVICE.notifications].error).not.toHaveBeenCalled();
        abortCtx.handle.dispose();
        abortCtx.scope.dispose();
        abortSetup.dom.window.close();
    });

    it("skips listDirectory at root cid=0 and for folders named like numeric parts, and guards mixed collisions and non-video siblings", async () => {
        // 1. Root cid="0" with 1.mp4
        const rootCase = setupRenameDom([{ fileId: "1", name: "1.mp4" }], "https://115.com/?cid=0");
        const rootBridge = createRenameStorageAndBridge({ template: "${code}${suffix}" });
        const rootListDir = vi.fn(async () => ({ breadcrumbs: [{ cid: "0", name: "SSIS-001" }] }));
        const rootCtx = await activateAndOpenRename({ dom: rootCase.dom, bridge: rootBridge.bridge, storage: rootBridge.storage, listDirectory: rootListDir });
        rootCase.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new rootCase.dom.window.MouseEvent("click", { bubbles: true }));
        await rootCtx.flush(3);
        expect(rootListDir).not.toHaveBeenCalled();
        rootCtx.handle.dispose();
        rootCtx.scope.dispose();
        rootCase.dom.window.close();

        // 2. Folder named "1.mp4"
        const folderCase = setupRenameDom([{ fileId: "", folderCid: "900", name: "1.mp4" }], "https://115.com/?cid=42");
        const folderBridge = createRenameStorageAndBridge({ template: "${code}${suffix}" });
        const folderListDir = vi.fn(async () => ({ breadcrumbs: [{ cid: "42", name: "SSIS-001" }] }));
        const folderCtx = await activateAndOpenRename({ dom: folderCase.dom, bridge: folderBridge.bridge, storage: folderBridge.storage, listDirectory: folderListDir });
        folderCase.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new folderCase.dom.window.MouseEvent("click", { bubbles: true }));
        await folderCtx.flush(3);
        expect(folderListDir).not.toHaveBeenCalled();
        folderCtx.handle.dispose();
        folderCtx.scope.dispose();
        folderCase.dom.window.close();

        // 3. Mixed numeric part + coded file + unselected existing collision
        const mixed = setupRenameDom([
            { fileId: "1", name: "1.mp4", selected: true },
            { fileId: "2", name: "SSIS-001-A.mp4", selected: true },
            { fileId: "3", name: "SSIS-001-cd1.mp4", selected: false },
        ], "https://115.com/?cid=42");
        const mixedBridge = createRenameStorageAndBridge({ template: "${code}${suffix}" });
        const mixedCtx = await activateAndOpenRename({
            dom: mixed.dom,
            bridge: mixedBridge.bridge,
            storage: mixedBridge.storage,
            listDirectory: vi.fn(async () => ({ breadcrumbs: [{ cid: "42", name: "SSIS-001" }] })),
        });
        mixed.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new mixed.dom.window.MouseEvent("click", { bubbles: true }));
        await mixedCtx.flush(3);
        const mixedText = mixedCtx.getRoot()?.textContent ?? "";
        expect(mixedText).toContain("SSIS-001-cd1.01.mp4");
        expect(mixedText).toContain("SSIS-001-cd1.02.mp4");
        mixedCtx.handle.dispose();
        mixedCtx.scope.dispose();
        mixed.dom.window.close();

        // 4. Non-video siblings (.srt / .jpg) do not pollute alpha disc disambiguation
        const nonVideoPlan = buildRenameComparePlan(
            [{ fileId: "1", name: "EBVR-016-C.mp4", parentFolderId: "42", isFolder: false }],
            {
                template: "${code}${suffix}",
                siblingNamesByFolderId: {
                    42: ["EBVR-016-A.srt", "EBVR-016-B.jpg", "EBVR-016-C.mp4"],
                },
            },
        );
        expect(nonVideoPlan.entries[0].targetName).toBe("EBVR-016-C.mp4");
        expect(nonVideoPlan.entries[0].alphaDiscDisambiguated).toBe(false);
        expect(nonVideoPlan.notices.map((n) => n.code)).not.toContain("alpha-disc-disambiguated");
    });

    it("skips translation for already-Chinese titles, cancels silently on translate AbortError, and preserves completed results on partial translate failure", async () => {
        // 1. Already Chinese title skips translate()
        const zh = setupRenameDom([{ fileId: "1", name: "SSIS-001.mp4" }]);
        const zhBridge = createRenameStorageAndBridge({ template: "${code}-${titlezh}" });
        const zhTranslate = vi.fn(async () => "不应被调用");
        const zhCtx = await activateAndOpenRename({
            dom: zh.dom,
            bridge: zhBridge.bridge,
            storage: zhBridge.storage,
            getMovie: () => ({ title: "中文原标题无需翻译" }),
            translation: { googleOnly: true, peekCached: vi.fn(async () => ""), translate: zhTranslate },
        });
        zh.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new zh.dom.window.MouseEvent("click", { bubbles: true }));
        await zhCtx.flush(5);
        expect(zhTranslate).not.toHaveBeenCalled();
        expect(zhCtx.getRoot()?.textContent).toContain("SSIS-001-中文原标题无需翻译.mp4");
        zhCtx.handle.dispose();
        zhCtx.scope.dispose();
        zh.dom.window.close();

        // 2. translate() throws AbortError -> silent cancellation
        const ab = setupRenameDom([{ fileId: "1", name: "SSIS-002.mp4" }]);
        const abBridge = createRenameStorageAndBridge({ template: "${code}-${titlezh}" });
        const abCtx = await activateAndOpenRename({
            dom: ab.dom,
            bridge: abBridge.bridge,
            storage: abBridge.storage,
            getMovie: () => ({ title: "日本語タイトル" }),
            translation: {
                googleOnly: true,
                peekCached: vi.fn(async () => ""),
                translate: vi.fn(async () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); }),
            },
        });
        ab.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new ab.dom.window.MouseEvent("click", { bubbles: true }));
        await abCtx.flush(5);
        expect(abCtx.getRoot()?.querySelector('[role="alert"]')?.hasAttribute("hidden")).toBe(true);
        expect(abCtx.deps[SERVICE.notifications].error).not.toHaveBeenCalled();
        abCtx.handle.dispose();
        abCtx.scope.dispose();
        ab.dom.window.close();

        // 3. Partial translate failure preserves fetched metadata and succeeded translation
        const pf = setupRenameDom([
            { fileId: "1", name: "SSIS-031.mp4" },
            { fileId: "2", name: "SSIS-032.mp4" },
        ]);
        const pfBridge = createRenameStorageAndBridge({ template: "${code}-${titlezh}" });
        const pfCtx = await activateAndOpenRename({
            dom: pf.dom,
            bridge: pfBridge.bridge,
            storage: pfBridge.storage,
            javbusGetDetail: vi.fn(async ({ carNum }) => ({ title: `日本語タイトル${carNum}` })),
            translation: {
                googleOnly: true,
                peekCached: vi.fn(async () => ""),
                translate: vi.fn(async (_text, opts) => {
                    if (opts.cacheAlias === "SSIS-032") throw new Error("translate failed");
                    return "已翻译标题";
                }),
            },
        });
        pf.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new pf.dom.window.MouseEvent("click", { bubbles: true }));
        await pfCtx.flush(8);
        for (let i = 0; i < 100; i += 1) {
            if (pfCtx.getRoot()?.textContent?.includes("有 1 项中文标题翻译失败")) break;
            await new Promise((resolve) => setTimeout(resolve, 20));
        }
        const pfText = pfCtx.getRoot()?.textContent ?? "";
        expect(pfText).toContain("SSIS-031-已翻译标题.mp4");
        expect(pfText).toContain("SSIS-032-日本語タイトル.mp4");
        expect(pfText).toContain("有 1 项中文标题翻译失败");
        pfCtx.handle.dispose();
        pfCtx.scope.dispose();
        pf.dom.window.close();
    });

    it("never translates code-only metadata titles via manifest and deduplicates against unselected folders without polluting alpha-disc disambiguation", async () => {
        // 1. meta.title === code -> translate() must not be called
        const codeOnly = setupRenameDom([{ fileId: "1", name: "SSIS-001.mp4" }]);
        const codeOnlyBridge = createRenameStorageAndBridge({ template: "${titlezh}" });
        const translateSpy = vi.fn(async () => "不应被调用");
        const codeOnlyCtx = await activateAndOpenRename({
            dom: codeOnly.dom,
            bridge: codeOnlyBridge.bridge,
            storage: codeOnlyBridge.storage,
            getMovie: () => ({ title: "SSIS-001" }),
            translation: { googleOnly: true, peekCached: vi.fn(async () => ""), translate: translateSpy },
        });
        codeOnly.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new codeOnly.dom.window.MouseEvent("click", { bubbles: true }));
        await codeOnlyCtx.flush(5);
        expect(translateSpy).not.toHaveBeenCalled();
        const codeOnlyNoticesText = codeOnlyCtx.getRoot()?.querySelector(".jhs-115-rename-compare__notices")?.textContent ?? "";
        expect(codeOnlyNoticesText).toContain("请在主站完善影片信息或调整「重命名模板」");
        expect(codeOnlyNoticesText).not.toContain("重试补全");
        const codeOnlyBtn = /** @type {HTMLButtonElement | null} */ (codeOnlyCtx.getRoot()?.querySelector('[data-action="fetch-meta"]'));
        expect(codeOnlyBtn?.disabled).toBe(true);
        codeOnlyCtx.handle.dispose();
        codeOnlyCtx.scope.dispose();
        codeOnly.dom.window.close();

        // 2. Unselected folder "SSIS-002" + selected folder "SSIS-002.mp4" -> dedupe-collision .01
        const folderDup = setupRenameDom([
            { fileId: "", folderCid: "200", name: "SSIS-002", selected: false },
            { fileId: "", folderCid: "201", name: "SSIS-002.mp4", selected: true },
        ]);
        const folderDupBridge = createRenameStorageAndBridge({ template: "${code}" });
        const folderDupCtx = await activateAndOpenRename({
            dom: folderDup.dom,
            bridge: folderDupBridge.bridge,
            storage: folderDupBridge.storage,
        });
        folderDup.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new folderDup.dom.window.MouseEvent("click", { bubbles: true }));
        await folderDupCtx.flush(3);
        const folderDupText = folderDupCtx.getRoot()?.textContent ?? "";
        expect(folderDupText).toContain("SSIS-002.01");
        expect(folderDupText).toContain("冲突退化");
        folderDupCtx.handle.dispose();
        folderDupCtx.scope.dispose();
        folderDup.dom.window.close();

        // 3. Unselected folder "SSIS-002" + selected extensionless file "SSIS-002" -> dedupe-collision .01, and unselected folder does not pollute A/B/C disambiguation
        const extlessDup = setupRenameDom([
            { fileId: "", folderCid: "200", name: "SSIS-002", selected: false },
            { fileId: "1", name: "SSIS-002", selected: true },
            { fileId: "", folderCid: "202", name: "EBVR-016-A.mp4", selected: false },
            { fileId: "2", name: "EBVR-016-C.mp4", selected: true },
        ]);
        const extlessBridge = createRenameStorageAndBridge({ template: "${code}${suffix}" });
        const extlessCtx = await activateAndOpenRename({
            dom: extlessDup.dom,
            bridge: extlessBridge.bridge,
            storage: extlessBridge.storage,
        });
        extlessDup.menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new extlessDup.dom.window.MouseEvent("click", { bubbles: true }));
        await extlessCtx.flush(3);
        const extlessText = extlessCtx.getRoot()?.textContent ?? "";
        expect(extlessText).toContain("→ SSIS-002.01");
        expect(extlessText).toContain("→ EBVR-016-C.mp4");
        expect(extlessText).not.toContain("已参考当前页面可见的同目录文件完成 A/B/C 分碟消歧");
        extlessCtx.handle.dispose();
        extlessCtx.scope.dispose();
        extlessDup.dom.window.close();
    });

    it("aborts in-flight fetch cleanly when dialog closes without unhandled error", async () => {
        const { dom, menu } = setupRenameDom([{ fileId: "1", name: "SSIS-099.mp4" }]);
        const { storage, bridge } = createRenameStorageAndBridge({ template: "${code}-${title}" });
        /** @type {(v: any) => void} */
        let resolveFetch = () => {};
        const javbusGetDetail = vi.fn(() => new Promise((resolve) => { resolveFetch = resolve; }));
        const ctx = await activateAndOpenRename({ dom, bridge, storage, javbusGetDetail });
        menu.querySelector('[data-jhs-menu-id="rename"]')?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 0));
        // Close dialog while request is in flight
        ctx.dialog.close(1);
        resolveFetch({ title: "LateTitle" });
        await ctx.flush(4);
        expect(ctx.deps[SERVICE.notifications].error).not.toHaveBeenCalled();
        ctx.handle.dispose();
        ctx.scope.dispose();
        dom.window.close();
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

    it("resolves one115-web manifest requires through DependencyContainer without duplicate tokens", () => {
        const container = new DependencyContainer();
        const uniqueTokens = new Set(one115WebManifest.requires);
        for (const token of uniqueTokens) {
            container.register(token, {});
        }
        expect(one115WebManifest.requires).toHaveLength(13);
        expect(uniqueTokens.size).toBe(one115WebManifest.requires.length);
        const resolved = container.resolveDeclared(
            one115WebManifest.requires,
            one115WebManifest.optionalRequires ?? [],
        );
        expect(Object.getOwnPropertySymbols(resolved)).toHaveLength(13);
    });
});
