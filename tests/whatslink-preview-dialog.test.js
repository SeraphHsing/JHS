// @ts-check
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { BrowserStyleAdapter } from "../src/platform/browser/browser-style-adapter.js";
import {
    classifyWhatsLinkError,
    parseWhatsLinkResponse,
    sanitizeWhatsLinkInput,
} from "../src/core/whatslink-protocol.js";
import {
    WHATSLINK_PREVIEW_STYLES,
    acquireWhatsLinkPreviewStyles,
    createWhatsLinkActionButton,
    createWhatsLinkPreviewController,
} from "../src/ui/detail/whatslink-preview-dialog.js";

const fixturesDir = join(import.meta.dirname, "fixtures", "integrations", "whatslink");
const sampleScreenshotsOk = JSON.parse(readFileSync(join(fixturesDir, "screenshots-ok.json"), "utf8"));
const sampleMetaOnly = JSON.parse(readFileSync(join(fixturesDir, "ed2k-meta-only.json"), "utf8"));
const sampleUnindexed = JSON.parse(readFileSync(join(fixturesDir, "unindexed-unknown.json"), "utf8"));

const SAMPLE_MAGNET_A = "magnet:?xt=urn:btih:dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c&dn=Big+Buck+Bunny";
const SAMPLE_MAGNET_B = "magnet:?xt=urn:btih:0000000000000000000000000000000000000000";
const SAMPLE_ED2K_C = "ed2k://|file|test.mp4|1024|00000000000000000000000000000000|/";

/** @template T */
function createDeferred() {
    /** @type {(value: T) => void} */
    let resolve = () => {};
    /** @type {(reason?: unknown) => void} */
    let reject = () => {};
    const promise = new Promise((res, rej) => {
        resolve = /** @type {(value: T) => void} */ (res);
        reject = rej;
    });
    return { promise, resolve, reject };
}

/**
 * Create a Layer-like dialog test double capturing options and mount state at open time.
 * @param {{ nextId?: number | null }} [config]
 */
function createDialogMock({ nextId = 101 } = {}) {
    let seq = typeof nextId === "number" ? nextId : 0;
    /** @type {Array<{ id: number | null, options: Record<string, any>, mountedAtOpen: boolean, pendingClassAtOpen: boolean }>} */
    const opens = [];
    /** @type {Array<number | null | undefined>} */
    const closes = [];
    /** @type {Map<number, Record<string, any>>} */
    const active = new Map();

    const dialog = {
        /** @param {Record<string, any>} options */
        open(options) {
            const rawContent = options.content;
            const node = rawContent && typeof rawContent === "object" && "0" in rawContent ? rawContent[0] : rawContent;
            const mountedAtOpen = Boolean(node && document.body.contains(node));
            const pendingClassAtOpen = Boolean(node?.classList?.contains("jhs-whatslink-root--pending"));
            const id = nextId === null ? null : seq++;
            opens.push({ id, options, mountedAtOpen, pendingClassAtOpen });
            if (typeof id === "number") {
                active.set(id, options);
            }
            return id;
        },
        /** @param {number | null | undefined} id */
        close(id) {
            closes.push(id);
            if (typeof id === "number") {
                active.delete(id);
            }
        },
        /** @param {number} index */
        triggerSuccess(index = opens.length - 1) {
            const entry = opens[index];
            if (!entry || typeof entry.id !== "number") return;
            entry.options.success?.(entry.options.content, entry.id);
        },
        /** @param {number} index */
        triggerEnd(index = opens.length - 1) {
            const entry = opens[index];
            if (!entry) return;
            if (typeof entry.id === "number") active.delete(entry.id);
            entry.options.end?.();
        },
    };

    return { dialog, opens, closes, active };
}

/** @type {Array<() => void>} */
const cleanups = [];

afterEach(() => {
    while (cleanups.length) {
        cleanups.pop()?.();
    }
    vi.restoreAllMocks();
    document.head.innerHTML = "";
    document.body.innerHTML = "";
});

describe("WHATSLINK_PREVIEW_STYLES & acquireWhatsLinkPreviewStyles (PG-1)", () => {
    it("declares only design tokens without raw hex colors, numeric z-index, or missing responsive rules", () => {
        expect(WHATSLINK_PREVIEW_STYLES).toContain(".jhs-whatslink-root--pending");
        expect(WHATSLINK_PREVIEW_STYLES).toContain("overflow-wrap: anywhere");
        expect(WHATSLINK_PREVIEW_STYLES).toContain("@media (max-width: 767px)");
        expect(WHATSLINK_PREVIEW_STYLES).toContain("var(--jhs-touch-target)");
        expect(WHATSLINK_PREVIEW_STYLES).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
        expect(WHATSLINK_PREVIEW_STYLES).not.toMatch(/\bz-index\s*:\s*[-+]?(?:\d|\.\d)/i);
    });

    it("overrides magnet workspace button height on mobile with higher specificity, height: auto, and token min-height", () => {
        const mediaMatch = WHATSLINK_PREVIEW_STYLES.match(/@media\s*\(max-width:\s*767px\)\s*\{([\s\S]*)\}\s*$/);
        expect(mediaMatch).not.toBeNull();
        const mobileBlock = (mediaMatch?.[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "");
        const desktopBlock = WHATSLINK_PREVIEW_STYLES.slice(0, mediaMatch?.index ?? 0).replace(/\/\*[\s\S]*?\*\//g, "");

        const touchRuleMatch = mobileBlock.match(/([^{}]+)\{([^{}]*--jhs-touch-target[^{}]*)\}/);
        expect(touchRuleMatch).not.toBeNull();
        const selectors = (touchRuleMatch?.[1] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
        const declarations = touchRuleMatch?.[2] ?? "";

        expect(selectors).toContain(".jhs-magnet-view .magnet-copy .jhs-btn.jhs-whatslink-btn");
        expect(selectors).toContain(".jhs-whatslink-btn");
        expect(selectors).toContain(".jhs-whatslink-root .jhs-btn");
        expect(declarations).toMatch(/\bheight\s*:\s*auto\s*;/);
        expect(declarations).toMatch(/\bmin-height\s*:\s*var\(--jhs-touch-target\)\s*;/);
        expect(declarations).not.toMatch(/!important/i);
        expect(declarations).not.toMatch(/\b(?:min-)?height\s*:\s*\d+(?:\.\d+)?px\b/i);
        expect(desktopBlock).not.toContain(".jhs-magnet-view .magnet-copy .jhs-btn.jhs-whatslink-btn");
        expect(desktopBlock).not.toContain("var(--jhs-touch-target)");
    });

    it("ref-counts registrations on BrowserStyleAdapter, ignores duplicate release calls, and re-registers after reaching zero", () => {
        const adapter = new BrowserStyleAdapter(document);
        const registerSpy = vi.spyOn(adapter, "register");

        const r1 = acquireWhatsLinkPreviewStyles(adapter, document);
        const r2 = acquireWhatsLinkPreviewStyles(adapter, document);
        const r3 = acquireWhatsLinkPreviewStyles(adapter, document);
        const r4 = acquireWhatsLinkPreviewStyles(adapter, document);

        expect(registerSpy).toHaveBeenCalledTimes(1);
        expect(registerSpy).toHaveBeenCalledWith("jhs-whatslink-preview-ui", WHATSLINK_PREVIEW_STYLES);
        expect(document.getElementById("jhs-whatslink-preview-ui")).not.toBeNull();

        r1();
        r1();
        r1();
        expect(document.getElementById("jhs-whatslink-preview-ui")).not.toBeNull();

        r2();
        r3();
        expect(document.getElementById("jhs-whatslink-preview-ui")).not.toBeNull();

        r4();
        expect(document.getElementById("jhs-whatslink-preview-ui")).toBeNull();

        const r5 = acquireWhatsLinkPreviewStyles(adapter, document);
        expect(registerSpy).toHaveBeenCalledTimes(2);
        expect(document.getElementById("jhs-whatslink-preview-ui")).not.toBeNull();
        r5();
        expect(document.getElementById("jhs-whatslink-preview-ui")).toBeNull();
    });

    it("returns a safe no-op release function when styles adapter is missing", () => {
        const release = acquireWhatsLinkPreviewStyles(undefined, document);
        expect(() => release()).not.toThrow();
    });

    it("does not poison ref-count when the first styles.register call throws, allowing later recovery", () => {
        const adapter = new BrowserStyleAdapter(document);
        const registerSpy = vi.spyOn(adapter, "register")
            .mockImplementationOnce(() => {
                throw new Error("inject failed");
            });

        expect(() => acquireWhatsLinkPreviewStyles(adapter, document)).toThrow("inject failed");
        expect(document.getElementById("jhs-whatslink-preview-ui")).toBeNull();

        const release = acquireWhatsLinkPreviewStyles(adapter, document);
        expect(registerSpy).toHaveBeenCalledTimes(2);
        expect(document.getElementById("jhs-whatslink-preview-ui")).not.toBeNull();
        release();
        expect(document.getElementById("jhs-whatslink-preview-ui")).toBeNull();
    });
});

describe("createWhatsLinkActionButton", () => {
    it("creates a pure JHS button for valid magnet/ed2k links and stops propagation on click", () => {
        const onPreview = vi.fn();
        const button = createWhatsLinkActionButton(SAMPLE_MAGNET_A, { compact: true, onPreview, doc: document });
        expect(button).not.toBeNull();
        if (!button) return;

        expect(button.tagName).toBe("BUTTON");
        expect(button.type).toBe("button");
        expect(button.textContent).toBe("验车");
        expect(button.dataset.jhsWhatslinkBtn).toBe("1");
        expect(button.classList.contains("jhs-btn")).toBe(true);
        expect(button.classList.contains("jhs-btn--ghost")).toBe(true);
        expect(button.classList.contains("jhs-btn--sm")).toBe(true);
        expect(button.classList.contains("jhs-whatslink-btn")).toBe(true);
        expect(button.className).not.toMatch(/\b(button|is-info|is-small|is-primary)\b/);
        expect(button.getAttribute("aria-label")).toBeTruthy();
        expect(button.title).toBeTruthy();

        const wrapper = document.createElement("div");
        const wrapperClick = vi.fn();
        wrapper.addEventListener("click", wrapperClick);
        wrapper.appendChild(button);
        document.body.appendChild(wrapper);

        button.click();
        expect(onPreview).toHaveBeenCalledTimes(1);
        expect(onPreview).toHaveBeenCalledWith(SAMPLE_MAGNET_A, { trigger: button });
        expect(wrapperClick).not.toHaveBeenCalled();

        const ed2kBtn = createWhatsLinkActionButton(SAMPLE_ED2K_C, { doc: document });
        expect(ed2kBtn).not.toBeNull();
    });

    it("returns null for unsupported protocols", () => {
        expect(createWhatsLinkActionButton("https://example.com/file.mp4", { doc: document })).toBeNull();
        expect(createWhatsLinkActionButton("javascript:alert(1)", { doc: document })).toBeNull();
        expect(createWhatsLinkActionButton("", { doc: document })).toBeNull();
    });
});

describe("createWhatsLinkPreviewController: PG-2 dialog shell & lifecycle", () => {
    it("opens via openOwnedDialog with sm size, pending class mounted to body, child scope isolation, and removes pending class on success", async () => {
        const parentScope = new LifecycleScope("parent-feature");
        cleanups.push(() => parentScope.dispose());
        const { dialog, opens } = createDialogMock();
        const deferred = createDeferred();
        const whatslink = { preview: vi.fn(() => deferred.promise) };
        const openImageViewer = vi.fn();

        const controller = createWhatsLinkPreviewController({
            whatslink,
            dialog,
            openImageViewer,
            scope: parentScope,
            document,
            window,
        });

        const openPromise = controller.open(SAMPLE_MAGNET_A);
        expect(opens).toHaveLength(1);
        expect(opens[0].mountedAtOpen).toBe(true);
        expect(opens[0].pendingClassAtOpen).toBe(true);
        expect(opens[0].options.type).toBe(1);
        expect(opens[0].options.title).toBe("WhatsLink 验车预览");
        expect(opens[0].options.scrollbar).toBe(false);
        expect(opens[0].options.ui).toMatchObject({ size: "sm", body: "scroll" });

        const root = /** @type {HTMLElement} */ (opens[0].options.content);
        expect(root.classList.contains("jhs-whatslink-root--pending")).toBe(true);
        dialog.triggerSuccess(0);
        expect(root.classList.contains("jhs-whatslink-root--pending")).toBe(false);

        expect(root.textContent).toContain("正在获取验车预览");
        expect(root.textContent).toContain("whatslink.info");
        expect(root.textContent).toContain("取消");

        const signal = whatslink.preview.mock.calls[0][1].signal;
        const cancelBtn = [...root.querySelectorAll("button")].find(btn => btn.textContent?.includes("取消"));
        expect(cancelBtn).toBeDefined();
        cancelBtn?.click();

        expect(signal.aborted).toBe(true);
        expect(parentScope.disposed).toBe(false);
        deferred.reject(classifyWhatsLinkError({ name: "AbortError" }));
        await openPromise;
    });

    it("cleans up root and dialogScope without calling dialog.close(null) when dialog.open returns null", async () => {
        const parentScope = new LifecycleScope("parent-null-open");
        cleanups.push(() => parentScope.dispose());
        const { dialog, closes } = createDialogMock({ nextId: null });
        const whatslink = { preview: vi.fn() };

        const controller = createWhatsLinkPreviewController({
            whatslink,
            dialog,
            openImageViewer: vi.fn(),
            scope: parentScope,
            document,
            window,
        });

        await controller.open(SAMPLE_MAGNET_A);
        expect(closes).not.toContain(null);
        expect(document.querySelector(".jhs-whatslink-root")).toBeNull();
        expect(whatslink.preview).not.toHaveBeenCalled();
        expect(parentScope.disposed).toBe(false);
    });

    it("aborts active request when Layer end fires", async () => {
        const parentScope = new LifecycleScope("parent-end-abort");
        cleanups.push(() => parentScope.dispose());
        const { dialog } = createDialogMock();
        const deferred = createDeferred();
        const whatslink = { preview: vi.fn(() => deferred.promise) };

        const controller = createWhatsLinkPreviewController({
            whatslink,
            dialog,
            openImageViewer: vi.fn(),
            scope: parentScope,
            document,
            window,
        });

        const openPromise = controller.open(SAMPLE_MAGNET_A);
        const signal = whatslink.preview.mock.calls[0][1].signal;
        expect(signal.aborted).toBe(false);

        dialog.triggerEnd(0);
        expect(signal.aborted).toBe(true);
        expect(parentScope.disposed).toBe(false);

        deferred.reject(classifyWhatsLinkError({ name: "AbortError" }));
        await openPromise;
    });
});

describe("createWhatsLinkPreviewController: three-state flow & race protection", () => {
    it("transitions silently to openImageViewer on L1 sample A screenshots without aborting", async () => {
        const parentScope = new LifecycleScope("parent-screenshots");
        cleanups.push(() => parentScope.dispose());
        const sanitized = sanitizeWhatsLinkInput(SAMPLE_MAGNET_A);
        if (!sanitized.ok) throw new Error("expected valid magnet");
        const parsedResult = parseWhatsLinkResponse(sampleScreenshotsOk, sanitized);
        expect(parsedResult.status).toBe("screenshots");
        expect(parsedResult.screenshots).toHaveLength(5);

        const trigger = document.createElement("button");
        document.body.appendChild(trigger);
        const { dialog, closes } = createDialogMock();
        const openImageViewer = vi.fn();
        const whatslink = { preview: vi.fn(async () => ({ result: parsedResult, cached: false })) };

        const controller = createWhatsLinkPreviewController({
            whatslink,
            dialog,
            openImageViewer,
            scope: parentScope,
            document,
            window,
        });

        await controller.open(SAMPLE_MAGNET_A, { trigger, titleHint: "Fallback Title" });

        const signal = whatslink.preview.mock.calls[0][1].signal;
        expect(signal.aborted).toBe(false);
        expect(closes).toEqual([101]);
        expect(openImageViewer).toHaveBeenCalledTimes(1);

        const expectedUrls = sampleScreenshotsOk.screenshots.map((/** @type {{ screenshot: string }} */ s) => s.screenshot);
        expect(openImageViewer).toHaveBeenCalledWith(
            expectedUrls,
            "Big Buck Bunny",
            expect.objectContaining({
                images: expectedUrls,
                imageKind: "photo",
                referrerPolicy: "no-referrer",
                trigger,
                scope: parentScope,
                metaBar: {
                    title: "Big Buck Bunny",
                    items: ["3 个文件", "263.64 MB", "文件夹"],
                },
            }),
        );
        expect(parentScope.disposed).toBe(false);
    });

    it("renders meta-only card using textContent without injecting HTML tags from malicious name", async () => {
        const parentScope = new LifecycleScope("parent-meta-only");
        cleanups.push(() => parentScope.dispose());
        const sanitized = sanitizeWhatsLinkInput(SAMPLE_ED2K_C);
        if (!sanitized.ok) throw new Error("expected valid ed2k");
        const xssName = '<img src=x onerror=alert(1)>';
        const parsedResult = parseWhatsLinkResponse({ ...sampleMetaOnly, name: xssName }, sanitized);

        const { dialog, opens } = createDialogMock();
        const controller = createWhatsLinkPreviewController({
            whatslink: { preview: vi.fn(async () => ({ result: parsedResult, cached: false })) },
            dialog,
            openImageViewer: vi.fn(),
            scope: parentScope,
            document,
            window,
        });

        await controller.open(SAMPLE_ED2K_C);
        const root = /** @type {HTMLElement} */ (opens[0].options.content);
        expect(root.textContent).toContain("未返回预览截图");
        expect(root.textContent).toContain(xssName);
        expect(root.textContent).toContain("1 个文件");
        expect(root.textContent).toContain("1.00 KB");
        expect(root.textContent).toContain("视频");
        expect(root.querySelectorAll("img")).toHaveLength(0);
    });

    it("renders unindexed card with 8-char shortHash for L1 sample B", async () => {
        const parentScope = new LifecycleScope("parent-unindexed");
        cleanups.push(() => parentScope.dispose());
        const sanitized = sanitizeWhatsLinkInput(SAMPLE_MAGNET_B);
        if (!sanitized.ok) throw new Error("expected valid magnet");
        const parsedResult = parseWhatsLinkResponse(sampleUnindexed, sanitized);

        const { dialog, opens } = createDialogMock();
        const controller = createWhatsLinkPreviewController({
            whatslink: { preview: vi.fn(async () => ({ result: parsedResult, cached: false })) },
            dialog,
            openImageViewer: vi.fn(),
            scope: parentScope,
            document,
            window,
        });

        await controller.open(SAMPLE_MAGNET_B);
        const root = /** @type {HTMLElement} */ (opens[0].options.content);
        expect(root.textContent).toContain("暂未收录该资源");
        expect(root.textContent).toContain("00000000");
        expect([...root.querySelectorAll("button")].some(btn => btn.textContent?.includes("关闭"))).toBe(true);
    });

    it("renders retryable error cards for 5xx and CIRCUIT_OPEN, and retries in place with a fresh AbortController and forceRefresh: true", async () => {
        const parentScope = new LifecycleScope("parent-retry");
        cleanups.push(() => parentScope.dispose());
        const sanitized = sanitizeWhatsLinkInput(SAMPLE_ED2K_C);
        if (!sanitized.ok) throw new Error("expected valid ed2k");
        const okResult = parseWhatsLinkResponse(sampleMetaOnly, sanitized);

        const circuitError = classifyWhatsLinkError({ code: "CIRCUIT_OPEN", details: { remainingSeconds: 42 } });
        const preview = vi.fn()
            .mockRejectedValueOnce(circuitError)
            .mockResolvedValueOnce({ result: okResult, cached: false });

        const { dialog, opens } = createDialogMock();
        const controller = createWhatsLinkPreviewController({
            whatslink: { preview },
            dialog,
            openImageViewer: vi.fn(),
            scope: parentScope,
            document,
            window,
        });

        await controller.open(SAMPLE_ED2K_C);
        expect(opens).toHaveLength(1);
        const root = /** @type {HTMLElement} */ (opens[0].options.content);
        expect(root.textContent).toContain("42 秒");

        const firstSignal = preview.mock.calls[0][1].signal;
        const retryBtn = [...root.querySelectorAll("button")].find(btn => btn.textContent?.includes("重试"));
        expect(retryBtn).toBeDefined();
        retryBtn?.click();

        await vi.waitFor(() => {
            expect(root.textContent).toContain("未返回预览截图");
        });

        expect(opens).toHaveLength(1);
        expect(preview).toHaveBeenCalledTimes(2);
        const retryOptions = preview.mock.calls[1][1];
        expect(retryOptions.forceRefresh).toBe(true);
        expect(retryOptions.signal).not.toBe(firstSignal);
        expect(retryOptions.signal.aborted).toBe(false);
        expect(retryOptions.scope).toBe(preview.mock.calls[0][1].scope);
    });

    it("hides retry button for non-retryable INVALID_LINK error", async () => {
        const parentScope = new LifecycleScope("parent-invalid-link");
        cleanups.push(() => parentScope.dispose());
        const { dialog, opens } = createDialogMock();
        const controller = createWhatsLinkPreviewController({
            whatslink: { preview: vi.fn().mockRejectedValue(classifyWhatsLinkError({ details: { status: 400 } })) },
            dialog,
            openImageViewer: vi.fn(),
            scope: parentScope,
            document,
            window,
        });

        await controller.open(SAMPLE_ED2K_C);
        const root = /** @type {HTMLElement} */ (opens[0].options.content);
        expect(root.textContent).toContain("仅支持有效");
        expect([...root.querySelectorAll("button")].some(btn => btn.textContent?.includes("重试"))).toBe(false);
    });

    it("aborts the first request and drops its late response when open() is called twice rapidly", async () => {
        const parentScope = new LifecycleScope("parent-race");
        cleanups.push(() => parentScope.dispose());
        const firstDeferred = createDeferred();
        const secondDeferred = createDeferred();
        const sanitizedA = sanitizeWhatsLinkInput(SAMPLE_MAGNET_A);
        const sanitizedB = sanitizeWhatsLinkInput(SAMPLE_MAGNET_B);
        if (!sanitizedA.ok || !sanitizedB.ok) throw new Error("expected valid magnets");
        const resultA = parseWhatsLinkResponse(sampleScreenshotsOk, sanitizedA);
        const resultB = parseWhatsLinkResponse(sampleUnindexed, sanitizedB);

        const preview = vi.fn()
            .mockImplementationOnce(() => firstDeferred.promise)
            .mockImplementationOnce(() => secondDeferred.promise);

        const { dialog, opens } = createDialogMock();
        const openImageViewer = vi.fn();
        const controller = createWhatsLinkPreviewController({
            whatslink: { preview },
            dialog,
            openImageViewer,
            scope: parentScope,
            document,
            window,
        });

        const p1 = controller.open(SAMPLE_MAGNET_A);
        const signal1 = preview.mock.calls[0][1].signal;
        const p2 = controller.open(SAMPLE_MAGNET_B);
        const signal2 = preview.mock.calls[1][1].signal;

        expect(signal1.aborted).toBe(true);
        expect(signal2.aborted).toBe(false);

        secondDeferred.resolve({ result: resultB, cached: false });
        await p2;

        firstDeferred.resolve({ result: resultA, cached: false });
        await p1;

        expect(openImageViewer).not.toHaveBeenCalled();
        const activeRoot = /** @type {HTMLElement} */ (opens[1].options.content);
        expect(activeRoot.textContent).toContain("暂未收录该资源");
    });

    it("aborts in-flight requests immediately when parentScope is disposed", async () => {
        const parentScope = new LifecycleScope("parent-dispose");
        const deferred = createDeferred();
        const preview = vi.fn(() => deferred.promise);
        const { dialog } = createDialogMock();

        const controller = createWhatsLinkPreviewController({
            whatslink: { preview },
            dialog,
            openImageViewer: vi.fn(),
            scope: parentScope,
            document,
            window,
        });

        const p = controller.open(SAMPLE_MAGNET_A);
        const signal = preview.mock.calls[0][1].signal;
        expect(signal.aborted).toBe(false);

        parentScope.dispose();
        expect(signal.aborted).toBe(true);

        deferred.reject(classifyWhatsLinkError({ name: "AbortError" }));
        await p;
    });

    it("rejects open() instead of silently swallowing when openImageViewer throws (P2-1)", async () => {
        const parentScope = new LifecycleScope("parent-viewer-throw");
        cleanups.push(() => parentScope.dispose());
        const sanitized = sanitizeWhatsLinkInput(SAMPLE_MAGNET_A);
        if (!sanitized.ok) throw new Error("expected valid magnet");
        const parsedResult = parseWhatsLinkResponse(sampleScreenshotsOk, sanitized);

        const { dialog } = createDialogMock();
        const controller = createWhatsLinkPreviewController({
            whatslink: { preview: vi.fn(async () => ({ result: parsedResult, cached: false })) },
            dialog,
            openImageViewer: vi.fn(() => {
                throw new Error("viewer init boom");
            }),
            scope: parentScope,
            document,
            window,
        });

        await expect(controller.open(SAMPLE_MAGNET_A)).rejects.toThrow("viewer init boom");
        expect(document.querySelector(".jhs-whatslink-root")).toBeNull();
        expect(parentScope.disposed).toBe(false);
        expect(parentScope.cleanups.size).toBe(1);
    });

    it("awaits openImageViewer so async rejections propagate via open() with zero unhandledRejection (P2-1)", async () => {
        const parentScope = new LifecycleScope("parent-viewer-async-reject");
        cleanups.push(() => parentScope.dispose());
        const sanitized = sanitizeWhatsLinkInput(SAMPLE_MAGNET_A);
        if (!sanitized.ok) throw new Error("expected valid magnet");
        const parsedResult = parseWhatsLinkResponse(sampleScreenshotsOk, sanitized);

        /** @type {unknown[]} */
        const unhandled = [];
        const onUnhandled = (/** @type {unknown} */ reason) => {
            unhandled.push(reason);
        };
        process.on("unhandledRejection", onUnhandled);
        cleanups.push(() => process.off("unhandledRejection", onUnhandled));

        const { dialog } = createDialogMock();
        const controller = createWhatsLinkPreviewController({
            whatslink: { preview: vi.fn(async () => ({ result: parsedResult, cached: false })) },
            dialog,
            openImageViewer: vi.fn(async () => {
                throw new Error("async viewer boom");
            }),
            scope: parentScope,
            document,
            window,
        });

        await expect(controller.open(SAMPLE_MAGNET_A)).rejects.toThrow("async viewer boom");
        await Promise.resolve();
        expect(unhandled).toHaveLength(0);
        expect(document.querySelector(".jhs-whatslink-root")).toBeNull();
        expect(parentScope.disposed).toBe(false);
        expect(parentScope.cleanups.size).toBe(1);
    });

    it("returns a rejected promise and cleans up without dialog.close(null) when dialog.open throws (P3-1)", async () => {
        const parentScope = new LifecycleScope("parent-dialog-open-throw");
        cleanups.push(() => parentScope.dispose());
        const closes = /** @type {Array<number | null | undefined>} */ ([]);
        const dialog = {
            open: vi.fn(() => {
                throw new Error("layer open boom");
            }),
            close: vi.fn((/** @type {number | null | undefined} */ id) => {
                closes.push(id);
            }),
        };
        const whatslink = { preview: vi.fn() };

        const controller = createWhatsLinkPreviewController({
            whatslink,
            dialog,
            openImageViewer: vi.fn(),
            scope: parentScope,
            document,
            window,
        });

        /** @type {Promise<void>} */
        let openPromise;
        expect(() => {
            openPromise = controller.open(SAMPLE_MAGNET_A);
        }).not.toThrow();
        await expect(openPromise).rejects.toThrow("layer open boom");
        expect(closes).toHaveLength(0);
        expect(document.querySelector(".jhs-whatslink-root")).toBeNull();
        expect(whatslink.preview).not.toHaveBeenCalled();
        expect(parentScope.cleanups.size).toBe(1);
    });

    it("does not accumulate parentScope cleanups across 20 consecutive open/close cycles", async () => {
        const parentScope = new LifecycleScope("parent-20-cycles");
        cleanups.push(() => parentScope.dispose());
        const { dialog, opens } = createDialogMock();
        const whatslink = {
            preview: vi.fn(async () => ({
                result: {
                    status: "unindexed",
                    indexed: false,
                    protocol: "magnet",
                    cacheKey: "btih:0000000000000000000000000000000000000000",
                    shortHash: "00000000",
                    type: "UNKNOWN",
                    fileType: "",
                    fileTypeLabel: "未知类型",
                    name: "",
                    size: 0,
                    count: 0,
                    screenshots: [],
                },
                cached: false,
            })),
        };

        const controller = createWhatsLinkPreviewController({
            whatslink,
            dialog,
            openImageViewer: vi.fn(),
            scope: parentScope,
            document,
            window,
        });

        const baselineCleanups = parentScope.cleanups.size;
        for (let i = 0; i < 20; i += 1) {
            await controller.open(SAMPLE_MAGNET_B);
            if (i % 2 === 0) {
                const root = /** @type {HTMLElement} */ (opens[i].options.content);
                const closeBtn = [...root.querySelectorAll("button")].find(btn => btn.textContent?.includes("关闭"));
                expect(closeBtn).toBeDefined();
                closeBtn?.click();
            } else {
                dialog.triggerEnd(i);
            }
            expect(parentScope.cleanups.size).toBe(baselineCleanups);
            expect(document.querySelector(".jhs-whatslink-root")).toBeNull();
        }
    });

    it("uses real default createImageViewer when openImageViewer is omitted without duplicating parentScope cleanups (P3-3)", async () => {
        const parentScope = new LifecycleScope("parent-default-viewer");
        cleanups.push(() => parentScope.dispose());
        const sanitized = sanitizeWhatsLinkInput(SAMPLE_MAGNET_A);
        if (!sanitized.ok) throw new Error("expected valid magnet");
        const parsedResult = parseWhatsLinkResponse(sampleScreenshotsOk, sanitized);

        /** @type {Array<{ urls: string[], policies: Array<string | null>, metaTitle: string | null, metaDetails: string | null }>} */
        const viewerCalls = [];
        class ViewerMock {
            /** @param {HTMLElement} host @param {any} options */
            constructor(host, options) {
                this.host = host;
                this.viewer = document.createElement("div");
                this.viewer.className = "viewer-container jhs-image-viewer";
                this.canvas = document.createElement("div");
                this.footer = document.createElement("div");
                this.viewer.append(this.canvas, this.footer);
                this.viewerData = { width: 1200, height: 800 };
                this.imageData = { width: 640, height: 360, naturalWidth: 640, naturalHeight: 360 };
                this.viewed = true;
                this.isShown = true;
                this.index = options.initialViewIndex || 0;
                this.zoomTo = vi.fn();
                this.moveTo = vi.fn();
                this.zoom = vi.fn();
                this.move = vi.fn();
                this.prev = vi.fn();
                this.next = vi.fn();
                this.destroy = vi.fn(() => {
                    this.viewer.remove();
                });
                this.show = vi.fn(() => {
                    document.body.append(this.viewer);
                    options.ready?.();
                    options.shown?.();
                    const imgs = [...host.querySelectorAll("img")];
                    viewerCalls.push({
                        urls: imgs.map(img => img.getAttribute("data-jhs-viewer-source") || ""),
                        policies: imgs.map(img => img.getAttribute("referrerpolicy")),
                        metaTitle: this.footer.querySelector(".jhs-image-viewer-meta__title")?.textContent ?? null,
                        metaDetails: this.footer.querySelector(".jhs-image-viewer-meta__details")?.textContent ?? null,
                    });
                });
            }
        }
        vi.stubGlobal("Viewer", ViewerMock);
        cleanups.push(() => vi.unstubAllGlobals());

        const { dialog } = createDialogMock();
        const controller = createWhatsLinkPreviewController({
            whatslink: { preview: vi.fn(async () => ({ result: parsedResult, cached: false })) },
            dialog,
            scope: parentScope,
            document,
            window,
        });

        const baselineCleanups = parentScope.cleanups.size;
        await controller.open(SAMPLE_MAGNET_A);

        expect(viewerCalls).toHaveLength(1);
        expect(viewerCalls[0].urls).toEqual(sampleScreenshotsOk.screenshots.map((/** @type {{ screenshot: string }} */ s) => s.screenshot));
        expect(viewerCalls[0].policies).toEqual(["no-referrer", "no-referrer", "no-referrer", "no-referrer", "no-referrer"]);
        expect(viewerCalls[0].metaTitle).toBe("Big Buck Bunny");
        expect(viewerCalls[0].metaDetails).toBe("3 个文件 · 263.64 MB · 文件夹");
        // Only one runtime cleanup registered on parentScope (not duplicated as releaseRuntime + releaseOwner).
        expect(parentScope.cleanups.size).toBe(baselineCleanups + 1);
    });

    it("preserves openOwnedDialog 200ms close delay for jquery-wrapped Layer content (P3-2)", async () => {
        vi.useFakeTimers();
        cleanups.push(() => vi.useRealTimers());

        const parentScope = new LifecycleScope("parent-layer-delay");
        cleanups.push(() => parentScope.dispose());
        /** @type {HTMLElement | null} */
        let layerEl = null;
        const dialog = {
            /** @param {Record<string, any>} options */
            open(options) {
                const id = 777;
                layerEl = document.createElement("div");
                layerEl.id = `layui-layer${id}`;
                const node = options.content[0];
                layerEl.appendChild(node);
                document.body.appendChild(layerEl);
                return id;
            },
            close: vi.fn(),
        };
        const jquery = (/** @type {HTMLElement} */ node) => ({ 0: node, jquery: "3.7.1", length: 1 });
        const deferred = createDeferred();
        const controller = createWhatsLinkPreviewController({
            whatslink: { preview: vi.fn(() => deferred.promise) },
            dialog,
            jquery,
            openImageViewer: vi.fn(),
            scope: parentScope,
            document,
            window,
        });

        const openPromise = controller.open(SAMPLE_MAGNET_A);
        const root = /** @type {HTMLElement} */ (document.querySelector(".jhs-whatslink-root"));
        const cancelBtn = [...root.querySelectorAll("button")].find(btn => btn.textContent?.includes("取消"));
        cancelBtn?.click();

        expect(dialog.close).toHaveBeenCalledWith(777);
        expect(document.body.contains(root)).toBe(true);

        vi.advanceTimersByTime(200);
        expect(document.querySelector(".jhs-whatslink-root")).toBeNull();
        expect(document.getElementById("layui-layer777")).toBeNull();

        deferred.reject(classifyWhatsLinkError({ name: "AbortError" }));
        await openPromise;
    });
});
