// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { buildThemeCss } from "../src/core/theme.js";
import {
    ONE115_MANUAL_OFFLINE_DIALOG_STYLE_ID,
    ONE115_MANUAL_OFFLINE_DIALOG_STYLES,
    open115ManualOfflineDialog,
} from "../src/ui/detail/one115-manual-offline-dialog.js";

const VALID_HEX = "0123456789abcdef0123456789abcdef01234567";
const VALID_BASE32 = "MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U";
const VALID_MAGNET_WITH_CODE = "magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&dn=SSIS-123.mp4";
const VALID_ED2K = "ed2k://|file|ABC-999.mp4|1024|0123456789abcdef0123456789abcdef|/";
const INVALID_ED2K = "ed2k://|server|1.2.3.4|4661|/";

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
        getDialogArea: vi.fn(() => ["680px", "640px"]),
        setupEscClose: vi.fn((id, opts) => {
            escHandlers.set(id, opts || {});
        }),
        releaseEscClose: vi.fn((id) => {
            escHandlers.delete(id);
        }),
        triggerEsc(id = seq) {
            return escHandlers.get(id)?.requestClose?.();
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

function queryRoot() {
    const root = document.querySelector(".jhs-115-manual-offline");
    if (!root) throw new Error("manual offline dialog root not mounted");
    return root;
}

describe("one115-manual-offline-dialog", () => {
    afterEach(() => {
        document.body.replaceChildren();
        document.getElementById(ONE115_MANUAL_OFFLINE_DIALOG_STYLE_ID)?.remove();
        vi.restoreAllMocks();
    });

    it("exports safe styles with declared --jhs-* tokens, reuses core parser and .jhs-textarea, and avoids unsafe DOM APIs", () => {
        expect(ONE115_MANUAL_OFFLINE_DIALOG_STYLE_ID).toBe("jhs-115-manual-offline-dialog-style");
        expect(ONE115_MANUAL_OFFLINE_DIALOG_STYLES).not.toMatch(/<\/?style\b/i);
        expect(ONE115_MANUAL_OFFLINE_DIALOG_STYLES).not.toMatch(/z-index\s*:\s*-?\d+/i);
        expect(ONE115_MANUAL_OFFLINE_DIALOG_STYLES).not.toMatch(/#[0-9a-f]{3,8}\b/i);
        expect(ONE115_MANUAL_OFFLINE_DIALOG_STYLES).not.toMatch(/\brgba?\s*\(/i);
        expect(ONE115_MANUAL_OFFLINE_DIALOG_STYLES).not.toMatch(/\bhsla?\s*\(/i);
        expect(ONE115_MANUAL_OFFLINE_DIALOG_STYLES).toMatch(/var\(--jhs-touch-target\)/);
        expect(ONE115_MANUAL_OFFLINE_DIALOG_STYLES).toMatch(/@media\s*\(max-width:\s*767px\)/);

        const themeCss = buildThemeCss();
        const declaredTokens = new Set([...themeCss.matchAll(/(--jhs-[a-z0-9-]+)\s*:/gi)].map((m) => m[1]));
        const usedTokens = [...ONE115_MANUAL_OFFLINE_DIALOG_STYLES.matchAll(/var\((--jhs-[a-z0-9-]+)/gi)].map((m) => m[1]);
        expect(usedTokens.length).toBeGreaterThan(0);
        for (const token of usedTokens) {
            expect(declaredTokens.has(token), `undeclared CSS token: ${token}`).toBe(true);
        }

        const source = readFileSync(resolve(process.cwd(), "src/ui/detail/one115-manual-offline-dialog.js"), "utf8");
        expect(source).toContain("one-one-five-manual-offline.js");
        expect(source).toContain("parseManualOfflineBatch");
        expect(source).not.toMatch(/\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b|\.html\s*\(/);
        expect(source).not.toMatch(/\.style\.[a-zA-Z]+\s*=/);
        expect(source).not.toMatch(/setAttribute\(\s*["']style["']/);
        expect(source).not.toMatch(/urn:btih/i);
        expect(source).not.toMatch(/decodeBase32/i);
    });

    it("supports target folder picking, actor recommendation adoption, clearing back to default, and disabling pick when omitted", async () => {
        const harness1 = createDialogHarness(document);
        const pickFolder = vi.fn(async () => ({
            folderId: "555",
            name: "已选目录",
            path: "/归档/已选目录",
            trail: [{ cid: "555", name: "已选目录" }],
        }));

        const p1 = open115ManualOfflineDialog({
            document,
            dialog: harness1.dialog,
            ui: harness1.ui,
            actorRecommendation: { folderId: "200", name: "三上悠亜", path: "/演员/三上悠亜" },
            pickFolder,
        });
        const root1 = queryRoot();
        expect(root1.querySelector(".jhs-115-mo__target-value")?.textContent).toBe("默认目录");

        const adoptBtn = /** @type {HTMLButtonElement} */ (root1.querySelector(".jhs-115-mo__adopt-rec"));
        expect(adoptBtn).not.toBeNull();
        adoptBtn.click();
        expect(root1.querySelector(".jhs-115-mo__target-value")?.textContent).toBe("/演员/三上悠亜");

        const pickBtn = /** @type {HTMLButtonElement} */ (root1.querySelector(".jhs-115-mo__pick-folder"));
        pickBtn.click();
        await flushUi();
        expect(pickFolder).toHaveBeenCalledTimes(1);
        expect(pickFolder.mock.calls[0][0].initialCid).toBe("200");
        expect(root1.querySelector(".jhs-115-mo__target-value")?.textContent).toBe("/归档/已选目录");

        const clearBtn = /** @type {HTMLButtonElement} */ (root1.querySelector(".jhs-115-mo__clear-target"));
        clearBtn.click();
        expect(root1.querySelector(".jhs-115-mo__target-value")?.textContent).toBe("默认目录");

        /** @type {HTMLButtonElement} */ (root1.querySelector(".jhs-115-mo__cancel")).click();
        expect(await p1).toBeNull();

        const harness2 = createDialogHarness(document);
        const p2 = open115ManualOfflineDialog({
            document,
            dialog: harness2.dialog,
            ui: harness2.ui,
        });
        expect(/** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-mo__pick-folder")).disabled).toBe(true);
        /** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-mo__cancel")).click();
        expect(await p2).toBeNull();
    });

    it("parses all 4 formats, deduplicates, flags invalid ed2k, disables empty submit, and links code label via for/id", async () => {
        const { dialog, ui } = createDialogHarness(document);
        const promise = open115ManualOfflineDialog({
            document,
            dialog,
            ui,
            initialText: `${INVALID_ED2K}\nnot-a-link`,
        });

        const root = queryRoot();
        const textarea = /** @type {HTMLTextAreaElement} */ (root.querySelector(".jhs-115-mo__textarea"));
        expect(textarea.classList.contains("jhs-field")).toBe(true);
        expect(textarea.classList.contains("jhs-textarea")).toBe(true);

        const codeInput = /** @type {HTMLInputElement} */ (root.querySelector(".jhs-115-mo__code-input"));
        expect(codeInput.id).toBeTruthy();
        expect(root.querySelector(`label[for="${codeInput.id}"]`)).not.toBeNull();

        const submitBtn = /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-mo__submit"));
        expect(submitBtn.disabled).toBe(true);
        expect(submitBtn.textContent).toBe("推送离线 (0)");
        expect(root.querySelector(".jhs-115-mo__counts")?.textContent).toContain("非法 2");
        expect(root.querySelector(".jhs-115-mo__preview")?.textContent).toContain("ed2k://|file|");

        textarea.value = [
            VALID_MAGNET_WITH_CODE,
            VALID_MAGNET_WITH_CODE.replace("a".repeat(40), "A".repeat(40)),
            VALID_ED2K,
            VALID_HEX,
            VALID_BASE32,
            INVALID_ED2K,
            "# 注释行",
        ].join("\n");
        textarea.dispatchEvent(new Event("input", { bubbles: true }));

        expect(root.querySelector(".jhs-115-mo__counts")?.textContent).toContain("有效 4");
        expect(root.querySelector(".jhs-115-mo__counts")?.textContent).toContain("重复 1");
        expect(root.querySelector(".jhs-115-mo__counts")?.textContent).toContain("非法 1");
        expect(root.textContent).toContain("仅推送有效项");
        expect(submitBtn.disabled).toBe(false);
        expect(submitBtn.textContent).toBe("推送离线 (4)");

        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-mo__cancel")).click();
        expect(await promise).toBeNull();
    });

    it("handles clipboard paste success, graceful failure fallback with focus, and code inference", async () => {
        const readClipboard = vi
            .fn()
            .mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"))
            .mockResolvedValueOnce(VALID_MAGNET_WITH_CODE);

        const { dialog, ui } = createDialogHarness(document);
        const promise = open115ManualOfflineDialog({
            document,
            dialog,
            ui,
            readClipboard,
            movieContext: { carNum: "FALLBACK-001" },
        });

        const root = queryRoot();
        const pasteBtn = /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-mo__paste"));
        const detectBtn = /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-mo__detect-code"));
        const textarea = /** @type {HTMLTextAreaElement} */ (root.querySelector(".jhs-115-mo__textarea"));
        const codeInput = /** @type {HTMLInputElement} */ (root.querySelector(".jhs-115-mo__code-input"));

        // 剪贴板拒绝：不中断，给出指定提示并聚焦文本框
        pasteBtn.click();
        await flushUi();
        expect(root.textContent).toContain("无法读取剪贴板，请直接 Ctrl+V 粘贴到文本框");
        expect(document.activeElement).toBe(textarea);

        // 无链接时识别番号回退 movieContext.carNum
        detectBtn.click();
        expect(codeInput.value).toBe("FALLBACK-001");

        // 剪贴板成功：填入并识别出链接中的番号
        pasteBtn.click();
        await flushUi();
        expect(textarea.value).toContain(VALID_MAGNET_WITH_CODE);
        detectBtn.click();
        expect(codeInput.value).toBe("SSIS-123");

        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-mo__cancel")).click();
        expect(await promise).toBeNull();
    });

    it("submits valid items strictly sequentially, locks controls, skips invalid lines, and returns summary on done", async () => {
        const order = [];
        let activeCount = 0;
        let maxConcurrent = 0;
        const firstGate = createDeferred();

        const submitItem = vi.fn(async (item, ctx) => {
            activeCount += 1;
            maxConcurrent = Math.max(maxConcurrent, activeCount);
            order.push({ key: item.canonicalKey, index: ctx.index, allowMissingCode: ctx.allowMissingCode, target: ctx.target });
            if (ctx.index === 0) await firstGate.promise;
            activeCount -= 1;
            if (ctx.index === 0) return { status: "ok" };
            if (ctx.index === 1) return { status: "skipped", skipped: true };
            throw Object.assign(new Error("raw-secret-url"), { code: "TIMEOUT" });
        });

        const { dialog, ui } = createDialogHarness(document);
        const promise = open115ManualOfflineDialog({
            document,
            dialog,
            ui,
            initialTarget: { folderId: "300", name: "默认夹", path: "/默认夹" },
            initialText: `${VALID_MAGNET_WITH_CODE}\n${VALID_HEX}\n${INVALID_ED2K}\n${VALID_BASE32}`,
            submitItem,
        });

        const root = queryRoot();
        const submitBtn = /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-mo__submit"));
        const textarea = /** @type {HTMLTextAreaElement} */ (root.querySelector(".jhs-115-mo__textarea"));
        const codeInput = /** @type {HTMLInputElement} */ (root.querySelector(".jhs-115-mo__code-input"));

        submitBtn.click();
        // 防重提
        submitBtn.click();
        expect(submitItem).toHaveBeenCalledTimes(1);
        expect(textarea.disabled).toBe(true);
        expect(codeInput.disabled).toBe(true);
        expect(submitBtn.disabled).toBe(true);
        expect(root.querySelector(".jhs-115-mo__cancel")?.textContent).toBe("停止推送");

        firstGate.resolve(undefined);
        await flushUi();
        await flushUi();

        expect(maxConcurrent).toBe(1);
        expect(submitItem).toHaveBeenCalledTimes(3);
        expect(order.map((item) => item.index)).toEqual([0, 1, 2]);
        expect(order.every((item) => item.allowMissingCode === true)).toBe(true);
        expect(root.textContent).not.toContain("raw-secret-url");
        expect(root.textContent).toContain("云盘响应超时");

        // 完成后保持弹窗可见，按钮切为「完成」
        expect(submitBtn.disabled).toBe(false);
        expect(submitBtn.textContent).toBe("完成");
        submitBtn.click();

        const result = await promise;
        expect(result).toMatchObject({
            submitted: 3,
            succeeded: 1,
            skipped: 1,
            failed: 1,
            aborted: 0,
            target: { folderId: "300", name: "默认夹", path: "/默认夹" },
        });
        expect(result?.results).toHaveLength(3);
    });

    it("aborts remaining batch immediately on AUTH_REQUIRED, LOGIN_REQUIRED, or RATE_LIMITED", async () => {
        for (const code of ["AUTH_REQUIRED", "LOGIN_REQUIRED", "RATE_LIMITED"]) {
            const submitItem = vi.fn(async (_item, ctx) => {
                if (ctx.index === 0) return { success: true };
                throw Object.assign(new Error("leaked_secret"), { code });
            });
            const harness = createDialogHarness(document);
            const promise = open115ManualOfflineDialog({
                document,
                dialog: harness.dialog,
                ui: harness.ui,
                initialText: `${VALID_MAGNET_WITH_CODE}\n${VALID_HEX}\n${VALID_BASE32}`,
                submitItem,
            });
            const root = queryRoot();
            const submitBtn = /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-mo__submit"));
            submitBtn.click();
            await flushUi();

            expect(submitItem).toHaveBeenCalledTimes(2);
            expect(root.textContent).not.toContain("leaked_secret");
            expect(root.textContent).toContain("已中止");
            submitBtn.click();
            const result = await promise;
            expect(result).toMatchObject({
                submitted: 3,
                succeeded: 1,
                skipped: 0,
                failed: 1,
                aborted: 1,
            });
        }
    });

    it("stops in-flight batch on Stop button or parentScope dispose without leaking cleanups or rejecting", async () => {
        const parentScope = new LifecycleScope("parent-mo");
        const hang = createDeferred();
        /** @type {AbortSignal | null} */
        let seenSignal = null;
        const submitItem = vi.fn(async (_item, ctx) => {
            seenSignal = ctx.scope.signal;
            await hang.promise;
            return { success: true };
        });

        const harness1 = createDialogHarness(document);
        const p1 = open115ManualOfflineDialog({
            document,
            dialog: harness1.dialog,
            ui: harness1.ui,
            scope: parentScope,
            initialText: `${VALID_MAGNET_WITH_CODE}\n${VALID_HEX}`,
            submitItem,
        });
        expect(parentScope.cleanups.size).toBe(1);

        const root1 = queryRoot();
        /** @type {HTMLButtonElement} */ (root1.querySelector(".jhs-115-mo__submit")).click();
        await flushUi();
        /** @type {HTMLButtonElement} */ (root1.querySelector(".jhs-115-mo__cancel")).click();
        await flushUi();

        expect(seenSignal?.aborted).toBe(true);
        expect(root1.textContent).toContain("已中止");
        /** @type {HTMLButtonElement} */ (root1.querySelector(".jhs-115-mo__submit")).click();
        const r1 = await p1;
        expect(r1?.aborted).toBe(2);
        expect(parentScope.cleanups.size).toBe(0);

        // 关窗前销毁 parentScope：返回 null 且无残留 cleanup
        const harness2 = createDialogHarness(document);
        const p2 = open115ManualOfflineDialog({
            document,
            dialog: harness2.dialog,
            ui: harness2.ui,
            scope: parentScope,
        });
        expect(parentScope.cleanups.size).toBe(1);
        parentScope.dispose();
        expect(await p2).toBeNull();
        expect(harness2.ui.hasEsc()).toBe(false);
    });

    it("treats status=failed and bare fatal error codes as failures and strips unknown error codes from results", async () => {
        const submitItem1 = vi.fn(async (_item, ctx) => {
            if (ctx.index === 0) return { status: "failed", code: "TIMEOUT" };
            if (ctx.index === 1) throw Object.assign(new Error("secret_body"), { code: "access_token=code_secret" });
            return { success: true };
        });
        const harness1 = createDialogHarness(document);
        const p1 = open115ManualOfflineDialog({
            document,
            dialog: harness1.dialog,
            ui: harness1.ui,
            initialText: `${VALID_MAGNET_WITH_CODE}\n${VALID_HEX}\n${VALID_BASE32}`,
            submitItem: submitItem1,
        });
        const root1 = queryRoot();
        const btn1 = /** @type {HTMLButtonElement} */ (root1.querySelector(".jhs-115-mo__submit"));
        btn1.click();
        await flushUi();
        btn1.click();
        const r1 = await p1;
        expect(r1).toMatchObject({ submitted: 3, succeeded: 1, skipped: 0, failed: 2, aborted: 0 });
        expect(r1?.results[0].code).toBe("TIMEOUT");
        expect(r1?.results[1].code).toBe("");
        expect(JSON.stringify(r1)).not.toContain("code_secret");

        const submitItem2 = vi.fn(async (_item, ctx) => {
            if (ctx.index === 0) return { code: "RATE_LIMITED" };
            return { success: true };
        });
        const harness2 = createDialogHarness(document);
        const p2 = open115ManualOfflineDialog({
            document,
            dialog: harness2.dialog,
            ui: harness2.ui,
            initialText: `${VALID_MAGNET_WITH_CODE}\n${VALID_HEX}`,
            submitItem: submitItem2,
        });
        const root2 = queryRoot();
        const btn2 = /** @type {HTMLButtonElement} */ (root2.querySelector(".jhs-115-mo__submit"));
        btn2.click();
        await flushUi();
        expect(submitItem2).toHaveBeenCalledTimes(1);
        btn2.click();
        const r2 = await p2;
        expect(r2).toMatchObject({ submitted: 2, succeeded: 0, skipped: 0, failed: 1, aborted: 1 });
        expect(r2?.results[0].code).toBe("RATE_LIMITED");
    });

    it("locks submit and form controls while pickFolder is pending, aborts child scope on close, and restores after cancel", async () => {
        const pickGate1 = createDeferred();
        const pickFolder1 = vi.fn(() => pickGate1.promise);
        const harness1 = createDialogHarness(document);
        const p1 = open115ManualOfflineDialog({
            document,
            dialog: harness1.dialog,
            ui: harness1.ui,
            initialText: VALID_MAGNET_WITH_CODE,
            pickFolder: pickFolder1,
            submitItem: vi.fn(async () => ({ success: true })),
        });
        const root1 = queryRoot();
        const pickBtn = /** @type {HTMLButtonElement} */ (root1.querySelector(".jhs-115-mo__pick-folder"));
        const submitBtn = /** @type {HTMLButtonElement} */ (root1.querySelector(".jhs-115-mo__submit"));
        const textarea = /** @type {HTMLTextAreaElement} */ (root1.querySelector(".jhs-115-mo__textarea"));
        const codeInput = /** @type {HTMLInputElement} */ (root1.querySelector(".jhs-115-mo__code-input"));
        const pasteBtn = /** @type {HTMLButtonElement} */ (root1.querySelector(".jhs-115-mo__paste"));
        const detectBtn = /** @type {HTMLButtonElement} */ (root1.querySelector(".jhs-115-mo__detect-code"));

        pickBtn.click();
        expect(submitBtn.disabled).toBe(true);
        expect(textarea.disabled).toBe(true);
        expect(codeInput.disabled).toBe(true);
        expect(pasteBtn.disabled).toBe(true);
        expect(detectBtn.disabled).toBe(true);

        pickGate1.resolve(null);
        await flushUi();
        expect(submitBtn.disabled).toBe(false);
        expect(textarea.disabled).toBe(false);
        expect(codeInput.disabled).toBe(false);
        expect(pasteBtn.disabled).toBe(false);
        expect(detectBtn.disabled).toBe(false);
        /** @type {HTMLButtonElement} */ (root1.querySelector(".jhs-115-mo__cancel")).click();
        expect(await p1).toBeNull();

        const pickGate2 = createDeferred();
        /** @type {AbortSignal | null} */
        let pickerSignal = null;
        const harness2 = createDialogHarness(document);
        const p2 = open115ManualOfflineDialog({
            document,
            dialog: harness2.dialog,
            ui: harness2.ui,
            pickFolder: vi.fn((ctx) => {
                pickerSignal = ctx.scope.signal;
                return pickGate2.promise;
            }),
        });
        /** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-mo__pick-folder")).click();
        harness2.ui.triggerEsc();
        expect(await p2).toBeNull();
        expect(pickerSignal?.aborted).toBe(true);
        pickGate2.resolve({ folderId: "777", name: "晚到" });
        await flushUi();
    });

    it("falls back gracefully when navigator.clipboard is missing, overrides existing code on detect, and aborts on Esc during submit", async () => {
        const origClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
        try {
            const hang = createDeferred();
            /** @type {AbortSignal | null} */
            let submitSignal = null;
            const { dialog, ui } = createDialogHarness(document);
            const promise = open115ManualOfflineDialog({
                document,
                dialog,
                ui,
                initialText: VALID_MAGNET_WITH_CODE,
                submitItem: vi.fn(async (_item, ctx) => {
                    submitSignal = ctx.scope.signal;
                    await hang.promise;
                    return { success: true };
                }),
            });
            const root = queryRoot();
            const textarea = /** @type {HTMLTextAreaElement} */ (root.querySelector(".jhs-115-mo__textarea"));
            const codeInput = /** @type {HTMLInputElement} */ (root.querySelector(".jhs-115-mo__code-input"));

            /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-mo__paste")).click();
            await flushUi();
            expect(root.textContent).toContain("无法读取剪贴板，请直接 Ctrl+V 粘贴到文本框");
            expect(document.activeElement).toBe(textarea);

            codeInput.value = "OLD-999";
            codeInput.dispatchEvent(new Event("input", { bubbles: true }));
            /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-mo__detect-code")).click();
            expect(codeInput.value).toBe("SSIS-123");

            /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-mo__submit")).click();
            expect(submitSignal?.aborted).toBe(false);
            ui.triggerEsc();
            const result = await promise;
            expect(submitSignal?.aborted).toBe(true);
            expect(result?.submitted).toBe(1);
            expect(result?.succeeded).toBe(0);
            expect(result?.aborted).toBe(1);
            expect(result?.results[0].state).toBe("aborted");
        } finally {
            if (origClipboard) Object.defineProperty(navigator, "clipboard", origClipboard);
            else Reflect.deleteProperty(navigator, "clipboard");
        }
    });

    it.each([
        { name: "Esc", close: (ctx) => ctx.harness.ui.triggerEsc() },
        { name: "parentScope.dispose()", close: (ctx) => ctx.parentScope.dispose() },
        { name: "layer cancel", close: (ctx) => ctx.harness.layers.get(1)?.options.cancel?.() },
    ])("marks in-flight and queued items aborted synchronously when closing via $name", async ({ close }) => {
        const parentScope = new LifecycleScope("parent-mo-abort");
        const hang = createDeferred();
        /** @type {AbortSignal | null} */
        let secondSignal = null;
        const submitItem = vi.fn(async (_item, ctx) => {
            if (ctx.index === 0) return { success: true };
            secondSignal = ctx.scope.signal;
            await hang.promise;
            return { success: true };
        });

        const harness = createDialogHarness(document);
        const promise = open115ManualOfflineDialog({
            document,
            dialog: harness.dialog,
            ui: harness.ui,
            scope: parentScope,
            initialText: `${VALID_MAGNET_WITH_CODE}\n${VALID_HEX}\n${VALID_BASE32}`,
            submitItem,
        });

        const root = queryRoot();
        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-mo__submit")).click();
        await flushUi();

        expect(submitItem).toHaveBeenCalledTimes(2);
        expect(secondSignal?.aborted).toBe(false);

        close({ harness, parentScope });
        const result = await promise;

        expect(secondSignal?.aborted).toBe(true);
        expect(submitItem).toHaveBeenCalledTimes(2);
        expect(result).toMatchObject({
            submitted: 3,
            succeeded: 1,
            skipped: 0,
            failed: 0,
            aborted: 2,
        });
        expect(result?.results.map((r) => r.state)).toEqual(["succeeded", "aborted", "aborted"]);
        expect(parentScope.cleanups.size).toBe(0);
    });

    it("injects manual offline dialog styles idempotently on open", async () => {
        expect(document.getElementById(ONE115_MANUAL_OFFLINE_DIALOG_STYLE_ID)).toBeNull();

        const openAndCancel = async () => {
            const harness = createDialogHarness(document);
            const promise = open115ManualOfflineDialog({
                document,
                dialog: harness.dialog,
                ui: harness.ui,
            });
            /** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-mo__cancel")).click();
            await promise;
        };

        await openAndCancel();
        const injected = document.getElementById(ONE115_MANUAL_OFFLINE_DIALOG_STYLE_ID);
        expect(injected).not.toBeNull();
        expect(injected?.tagName).toBe("STYLE");
        expect(injected?.textContent).toBe(ONE115_MANUAL_OFFLINE_DIALOG_STYLES);

        await openAndCancel();
        expect(document.querySelectorAll(`#${ONE115_MANUAL_OFFLINE_DIALOG_STYLE_ID}`)).toHaveLength(1);
    });

    it("collapses empty preview container and opens with auto form height capped by viewport", async () => {
        expect(ONE115_MANUAL_OFFLINE_DIALOG_STYLES).toMatch(/\.jhs-115-mo__preview\[hidden\]\s*\{[^}]*display:\s*none;/);
        expect(ONE115_MANUAL_OFFLINE_DIALOG_STYLES).toMatch(/\.jhs-dialog\.jhs-115-manual-offline-dialog\s*\{[^}]*max-height:\s*min\(700px,\s*calc\(100dvh\s*-\s*48px\)\)\s*!important;/);
        expect(ONE115_MANUAL_OFFLINE_DIALOG_STYLES).toMatch(/\.jhs-dialog\.jhs-115-manual-offline-dialog\s*>\s*\.layui-layer-content\s*\{[^}]*height:\s*auto\s*!important;[^}]*min-height:\s*0;/);

        const harness = createDialogHarness(document);
        const origSuccessLayer = document.createElement("div");
        origSuccessLayer.id = "layui-layer1";
        origSuccessLayer.className = "layui-layer";
        const contentWrapper = document.createElement("div");
        contentWrapper.className = "layui-layer-content";
        contentWrapper.style.height = "348px";
        harness.dialog.open.mockImplementationOnce((options) => {
            const content = options.content?.jquery ? options.content[0] : options.content;
            if (content) contentWrapper.append(content);
            origSuccessLayer.append(contentWrapper);
            document.body.append(origSuccessLayer);
            harness.layers.set(1, { layer: origSuccessLayer, options });
            options.success?.(origSuccessLayer, 1);
            return 1;
        });

        const promise = open115ManualOfflineDialog({
            document,
            dialog: harness.dialog,
            ui: harness.ui,
        });
        expect(harness.ui.getDialogArea).toHaveBeenCalledWith("form");
        const openOpts = harness.dialog.open.mock.calls[0][0];
        expect(openOpts.ui?.size).toBe("form");
        expect(contentWrapper.style.height).toBe("");

        const root = queryRoot();
        const preview = /** @type {HTMLElement} */ (root.querySelector(".jhs-115-mo__preview"));
        const textarea = /** @type {HTMLTextAreaElement} */ (root.querySelector(".jhs-115-mo__textarea"));
        expect(preview.hidden).toBe(true);

        textarea.value = Array.from({ length: 25 }, (_, i) =>
            `magnet:?xt=urn:btih:${String(i).padStart(40, "a")}&dn=SSIS-${String(i + 1).padStart(3, "0")}.mp4`
        ).join("\n");
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
        expect(preview.hidden).toBe(false);
        expect(preview.querySelectorAll(".jhs-115-mo__row")).toHaveLength(25);

        textarea.value = "";
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
        expect(preview.hidden).toBe(true);

        /** @type {HTMLButtonElement} */ (root.querySelector(".jhs-115-mo__cancel")).click();
        await promise;
    });
});
