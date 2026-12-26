// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { buildThemeCss } from "../src/core/theme.js";
import {
    ONE115_ACTOR_ROUTE_DIALOG_STYLE_ID,
    ONE115_ACTOR_ROUTE_DIALOG_STYLES,
    open115ActorRouteDialog,
} from "../src/ui/detail/one115-actor-route-dialog.js";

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
        getDialogArea: vi.fn(() => ["560px", "540px"]),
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
    const root = document.querySelector(".jhs-115-actor-route");
    if (!root) throw new Error("actor route dialog root not mounted");
    return root;
}

describe("one115-actor-route-dialog", () => {
    afterEach(() => {
        document.body.replaceChildren();
        document.getElementById(ONE115_ACTOR_ROUTE_DIALOG_STYLE_ID)?.remove();
        vi.restoreAllMocks();
    });

    it("exports safe styles with declared --jhs-* tokens, no bare z-index/colors, and mobile drawer rules", () => {
        expect(ONE115_ACTOR_ROUTE_DIALOG_STYLE_ID).toBe("jhs-115-actor-route-dialog-style");
        expect(ONE115_ACTOR_ROUTE_DIALOG_STYLES).not.toMatch(/<\/?style\b/i);
        expect(ONE115_ACTOR_ROUTE_DIALOG_STYLES).not.toMatch(/z-index\s*:\s*-?\d+/i);
        expect(ONE115_ACTOR_ROUTE_DIALOG_STYLES).not.toMatch(/#[0-9a-f]{3,8}\b/i);
        expect(ONE115_ACTOR_ROUTE_DIALOG_STYLES).not.toMatch(/\brgba?\s*\(/i);
        expect(ONE115_ACTOR_ROUTE_DIALOG_STYLES).not.toMatch(/\bhsla?\s*\(/i);
        expect(ONE115_ACTOR_ROUTE_DIALOG_STYLES).toMatch(/var\(--jhs-touch-target\)/);
        expect(ONE115_ACTOR_ROUTE_DIALOG_STYLES).toMatch(/@media\s*\(max-width:\s*767px\)/);

        const themeCss = buildThemeCss();
        const declaredTokens = new Set([...themeCss.matchAll(/(--jhs-[a-z0-9-]+)\s*:/gi)].map((m) => m[1]));
        const usedTokens = [...ONE115_ACTOR_ROUTE_DIALOG_STYLES.matchAll(/var\((--jhs-[a-z0-9-]+)/gi)].map((m) => m[1]);
        expect(usedTokens.length).toBeGreaterThan(0);
        for (const token of usedTokens) {
            expect(declaredTokens.has(token), `undeclared CSS token: ${token}`).toBe(true);
        }

        const source = readFileSync(resolve(process.cwd(), "src/ui/detail/one115-actor-route-dialog.js"), "utf8");
        expect(source).not.toMatch(/\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b|\.html\s*\(/);
        expect(source).not.toMatch(/\.style\.[a-zA-Z]+\s*=/);
        expect(source).not.toMatch(/setAttribute\(\s*["']style["']/);
    });

    it("renders sections in configured order and falls back to default order for invalid input", async () => {
        const harness1 = createDialogHarness(document);
        const promise1 = open115ActorRouteDialog({
            document,
            dialog: harness1.dialog,
            ui: harness1.ui,
            order: "custom,manual,actor",
            customDir: "/自定义",
        });
        const sections1 = [...queryRoot().querySelectorAll("[data-route-section]")].map((el) =>
            el.getAttribute("data-route-section"),
        );
        expect(sections1).toEqual(["custom", "manual", "actor"]);
        /** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-ar__cancel")).click();
        expect(await promise1).toBeNull();

        const harness2 = createDialogHarness(document);
        const promise2 = open115ActorRouteDialog({
            document,
            dialog: harness2.dialog,
            ui: harness2.ui,
            order: "custom,custom,invalid",
        });
        const sections2 = [...queryRoot().querySelectorAll("[data-route-section]")].map((el) =>
            el.getAttribute("data-route-section"),
        );
        expect(sections2).toEqual(["actor", "manual", "custom"]);
        /** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-ar__cancel")).click();
        expect(await promise2).toBeNull();
    });

    it("shows exact score pills, weak-match guidance, and resolves selected actor candidate", async () => {
        const { dialog, ui } = createDialogHarness(document);
        const trigger = document.createElement("button");
        document.body.append(trigger);
        trigger.focus();

        const promise = open115ActorRouteDialog({
            document,
            dialog,
            ui,
            trigger,
            matchResult: {
                status: "matched",
                strong: false,
                matchedActor: "三上悠亜",
                mode: "root",
                candidates: [
                    { folderId: "101", name: "三上悠亜", path: "/演员/三上悠亜", score: 100, level: "strong" },
                    { folderId: "102", name: "三上悠亜精选", path: "/演员/三上悠亜精选", score: 88, level: "strong" },
                    { folderId: "103", name: "悠亜", path: "/演员/悠亜", score: 74, level: "weak" },
                    { folderId: "104", name: "精选-悠亜合集", path: "/演员/精选-悠亜合集", score: 70, level: "weak" },
                    { folderId: "105", name: "三上", path: "/演员/三上", score: 58, level: "weak" },
                ],
            },
        });

        const root = queryRoot();
        expect(root.textContent).toContain("弱匹配，建议核对");
        const pills = [...root.querySelectorAll(".jhs-115-ar__score")].map((el) => el.textContent?.trim());
        expect(pills).toEqual(["精确 100", "强 88", "弱 74", "弱 70", "弱 58"]);
        expect(root.querySelectorAll(".jhs-115-ar__score.is-strong").length).toBe(2);
        expect(root.querySelectorAll(".jhs-115-ar__score.is-weak").length).toBe(3);

        const rows = root.querySelectorAll(".jhs-115-ar__candidate");
        expect(rows[2].textContent).toContain("/演员/悠亜");
        expect(rows[2].textContent).toContain("三上悠亜");
        /** @type {HTMLButtonElement} */ (rows[2]).click();

        expect(await promise).toEqual({
            action: "actor",
            folderId: "103",
            name: "悠亜",
            path: "/演员/悠亜",
            score: 74,
            strong: false,
            actorName: "三上悠亜",
        });
        expect(document.activeElement).toBe(trigger);
        expect(ui.hasEsc()).toBe(false);
    });

    it("renders required locked banners for truncated, root-missing, circuit-open, and sanitized error states", async () => {
        const cases = [
            {
                matchResult: { status: "truncated", truncated: true, strong: false, candidates: [] },
                expected: "根目录未确认扫全，请手动选择",
                forbidden: "",
            },
            {
                matchResult: { status: "matched", truncated: true, strong: false, candidates: [{ folderId: "1", name: "A", score: 70 }] },
                expected: "根目录未确认扫全，请手动选择",
                forbidden: "",
            },
            {
                matchResult: { status: "root-missing", strong: false, candidates: [] },
                expected: "根目录不存在",
                forbidden: "",
            },
            {
                matchResult: { status: "circuit-open", strong: false, candidates: [] },
                expected: "熔断",
                forbidden: "",
            },
            {
                matchResult: {
                    status: "error",
                    strong: false,
                    candidates: [],
                    error: "https://webapi.115.com/secret?cookie=leaked_token_123",
                },
                expected: "检索失败",
                forbidden: "leaked_token_123",
            },
        ];

        for (const testCase of cases) {
            const harness = createDialogHarness(document);
            const promise = open115ActorRouteDialog({
                document,
                dialog: harness.dialog,
                ui: harness.ui,
                matchResult: testCase.matchResult,
            });
            const text = queryRoot().textContent || "";
            expect(text).toContain(testCase.expected);
            if (testCase.forbidden) {
                expect(text).not.toContain(testCase.forbidden);
            }
            /** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-ar__cancel")).click();
            await promise;
        }
    });

    it("supports manual folder picking with re-entrancy guard, cancel staying open, and safe error handling", async () => {
        const deferred = createDeferred();
        const pickFolder = vi
            .fn()
            .mockImplementationOnce(() => deferred.promise)
            .mockRejectedValueOnce(Object.assign(new Error("token=secret_xyz"), { code: "UNKNOWN_ERR" }))
            .mockResolvedValueOnce({ folderId: "888", name: "手选夹", path: "/手选夹", trail: [{ cid: "888", name: "手选夹" }] });

        const { dialog, ui } = createDialogHarness(document);
        const promise = open115ActorRouteDialog({
            document,
            dialog,
            ui,
            initialCid: "42",
            pickFolder,
        });

        const manualBtn = /** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-ar__manual-btn"));
        manualBtn.click();
        manualBtn.click();
        expect(pickFolder).toHaveBeenCalledTimes(1);
        expect(manualBtn.disabled).toBe(true);
        expect(manualBtn.getAttribute("aria-busy")).toBe("true");
        expect(pickFolder.mock.calls[0][0].initialCid).toBe("42");

        // 取消选夹：留在路由窗
        deferred.resolve(null);
        await flushUi();
        expect(document.querySelector(".jhs-115-actor-route")).not.toBeNull();
        expect(manualBtn.disabled).toBe(false);

        // 选夹抛错：安全脱敏并恢复按钮
        manualBtn.click();
        await flushUi();
        expect(queryRoot().textContent).not.toContain("secret_xyz");
        expect(queryRoot().querySelector(".jhs-115-ar__manual-error")?.textContent).toBeTruthy();
        expect(manualBtn.disabled).toBe(false);

        // 选中有效目录：关闭并返回 manual
        manualBtn.click();
        expect(await promise).toEqual({
            action: "manual",
            folderId: "888",
            name: "手选夹",
            path: "/手选夹",
            trail: [{ cid: "888", name: "手选夹" }],
        });
    });

    it("disables manual button when pickFolder is omitted and handles custom dir and skip actions", async () => {
        const harness1 = createDialogHarness(document);
        const p1 = open115ActorRouteDialog({
            document,
            dialog: harness1.dialog,
            ui: harness1.ui,
            customDir: "/我的演员库/精选",
            customDirExists: false,
            organizeEnabled: false,
        });
        const manualBtn = /** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-ar__manual-btn"));
        expect(manualBtn.disabled).toBe(true);
        expect(queryRoot().textContent).toContain("目标目录尚未创建，未开启自动整理时将回退默认目录");
        /** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-ar__custom-btn")).click();
        expect(await p1).toEqual({ action: "custom", path: "/我的演员库/精选" });

        const harness2 = createDialogHarness(document);
        const p2 = open115ActorRouteDialog({
            document,
            dialog: harness2.dialog,
            ui: harness2.ui,
            customDir: "",
        });
        expect(queryRoot().querySelector(".jhs-115-ar__custom-btn")).toBeNull();
        /** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-ar__skip")).click();
        expect(await p2).toEqual({ action: "skip" });
    });

    it("closes on Esc and parentScope dispose without leaking parent cleanups", async () => {
        const parentScope = new LifecycleScope("parent-test");
        const { dialog, ui } = createDialogHarness(document);
        const p1 = open115ActorRouteDialog({
            document,
            dialog,
            ui,
            scope: parentScope,
        });
        expect(parentScope.cleanups.size).toBe(1);
        ui.triggerEsc();
        expect(await p1).toBeNull();
        expect(parentScope.cleanups.size).toBe(0);
        expect(ui.hasEsc()).toBe(false);

        const p2 = open115ActorRouteDialog({
            document,
            dialog,
            ui,
            scope: parentScope,
        });
        expect(parentScope.cleanups.size).toBe(1);
        parentScope.dispose();
        expect(await p2).toBeNull();
        expect(document.querySelector(".jhs-115-actor-route")).toBeNull();
    });

    it("maps whitelisted error codes from matchResult.error and redacts sensitive substrings", async () => {
        const harness1 = createDialogHarness(document);
        const p1 = open115ActorRouteDialog({
            document,
            dialog: harness1.dialog,
            ui: harness1.ui,
            matchResult: { status: "error", error: "AUTH_REQUIRED", candidates: [] },
        });
        expect(queryRoot().textContent).toContain("云盘授权已失效，请重新登录");
        /** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-ar__cancel")).click();
        await p1;

        for (const secret of ["access_token=tok_1", "Bearer bearer_2", "api_key=key_3"]) {
            const harness2 = createDialogHarness(document);
            const p2 = open115ActorRouteDialog({
                document,
                dialog: harness2.dialog,
                ui: harness2.ui,
                matchResult: { status: "error", error: `request failed ${secret}`, candidates: [] },
                pickFolder: vi.fn().mockRejectedValue(new Error(`boom ${secret}`)),
            });
            const manualBtn = /** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-ar__manual-btn"));
            manualBtn.click();
            await flushUi();
            expect(queryRoot().textContent).not.toContain(secret);
            expect(queryRoot().textContent).toContain("演员目录检索失败");
            /** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-ar__cancel")).click();
            await p2;
        }
    });

    it("shows weak-match hint when matchResult.strong is omitted and all candidates score below 88", async () => {
        const { dialog, ui } = createDialogHarness(document);
        const promise = open115ActorRouteDialog({
            document,
            dialog,
            ui,
            matchResult: {
                status: "matched",
                candidates: [
                    { folderId: "201", name: "悠亜", score: 74 },
                    { folderId: "202", name: "三上", score: 58 },
                ],
            },
        });
        expect(queryRoot().textContent).toContain("弱匹配，建议核对");
        /** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-ar__cancel")).click();
        expect(await promise).toBeNull();
    });

    it("handles Esc, cancel close, and parentScope dispose while pickFolder is pending with zero leaks", async () => {
        for (const mode of ["esc", "cancel", "parent-dispose"]) {
            const parentScope = new LifecycleScope(`parent-${mode}`);
            const deferred = createDeferred();
            /** @type {AbortSignal | null} */
            let pickerSignal = null;
            const pickFolder = vi.fn(async (ctx) => {
                pickerSignal = ctx.scope.signal;
                return deferred.promise;
            });
            const harness = createDialogHarness(document);
            const promise = open115ActorRouteDialog({
                document,
                dialog: harness.dialog,
                ui: harness.ui,
                scope: parentScope,
                pickFolder,
            });
            const manualBtn = /** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-ar__manual-btn"));
            manualBtn.click();
            expect(pickerSignal?.aborted).toBe(false);
            expect(parentScope.cleanups.size).toBe(1);

            if (mode === "esc") harness.ui.triggerEsc();
            else if (mode === "cancel") /** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-ar__cancel")).click();
            else parentScope.dispose();

            expect(await promise).toBeNull();
            expect(pickerSignal?.aborted).toBe(true);
            expect(parentScope.cleanups.size).toBe(0);
            expect(harness.ui.hasEsc()).toBe(false);

            if (mode === "cancel") deferred.reject(new Error("late_reject_token=secret"));
            else deferred.resolve({ folderId: "999", name: "晚到目录", path: "/晚到目录" });
            await flushUi();
            expect(document.querySelector(".jhs-115-actor-route")).toBeNull();
        }
    });

    it("injects actor route dialog styles idempotently on open", async () => {
        expect(document.getElementById(ONE115_ACTOR_ROUTE_DIALOG_STYLE_ID)).toBeNull();

        const openAndCancel = async () => {
            const harness = createDialogHarness(document);
            const promise = open115ActorRouteDialog({
                document,
                dialog: harness.dialog,
                ui: harness.ui,
            });
            /** @type {HTMLButtonElement} */ (queryRoot().querySelector(".jhs-115-ar__cancel")).click();
            await promise;
        };

        await openAndCancel();
        const injected = document.getElementById(ONE115_ACTOR_ROUTE_DIALOG_STYLE_ID);
        expect(injected).not.toBeNull();
        expect(injected?.tagName).toBe("STYLE");
        expect(injected?.textContent).toBe(ONE115_ACTOR_ROUTE_DIALOG_STYLES);

        await openAndCancel();
        expect(document.querySelectorAll(`#${ONE115_ACTOR_ROUTE_DIALOG_STYLE_ID}`)).toHaveLength(1);
    });
});
