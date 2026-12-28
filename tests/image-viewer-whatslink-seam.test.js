// @ts-check
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { createImageViewer } from "../src/core/image-viewer.js";
import { buildFeedbackCss } from "../src/core/feedback-styles.js";

/** @type {Array<() => void>} */
const cleanups = [];

afterEach(() => {
    while (cleanups.length) {
        const fn = cleanups.pop();
        fn?.();
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
});

/** @param {{ parentShowImageViewer?: Function | null, footerHeight?: number, onConstruct?: (host: HTMLElement, options: any) => void }} [config] */
function setupViewerEnv({ parentShowImageViewer = null, footerHeight = 96, onConstruct } = {}) {
    /** @type {any[]} */
    const instances = [];
    /** @type {number[]} */
    const footerReads = [];

    class ViewerMock {
        /** @param {HTMLElement} host @param {any} options */
        constructor(host, options) {
            onConstruct?.(host, options);
            this.host = host;
            this.options = options;
            this.viewer = document.createElement("div");
            this.viewer.className = "viewer-container jhs-image-viewer";
            this.canvas = document.createElement("div");
            this.footer = document.createElement("div");
            Object.defineProperty(this.footer, "offsetHeight", {
                configurable: true,
                get() {
                    const hasMeta = Boolean(this.querySelector("[data-jhs-viewer-meta]"));
                    const value = hasMeta ? footerHeight : 48;
                    footerReads.push(value);
                    return value;
                },
            });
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
            });
            instances.push(this);
        }
    }

    const fakeParent = parentShowImageViewer ? { showImageViewer: parentShowImageViewer } : null;
    const origParentDescriptor = Object.getOwnPropertyDescriptor(window, "parent");
    if (fakeParent) {
        Object.defineProperty(window, "parent", { configurable: true, value: fakeParent });
        cleanups.push(() => {
            if (origParentDescriptor) Object.defineProperty(window, "parent", origParentDescriptor);
        });
    }

    vi.stubGlobal("Viewer", ViewerMock);
    vi.stubGlobal("unsafeWindow", { parent: fakeParent || window });

    const scope = new LifecycleScope("test:image-viewer-whatslink-seam");
    cleanups.push(() => scope.dispose());
    const showImageViewer = createImageViewer(scope);
    return { showImageViewer, instances, footerReads, scope };
}

describe("image-viewer WhatsLink seam: referrerPolicy", () => {
    it("sets referrerpolicy on source images before data-jhs-viewer-source and before new Viewer, keeping navbar false and autoplay disabled", () => {
        /** @type {Array<{ name: string, value: string }>} */
        const attrOrder = [];
        const origSetAttribute = Element.prototype.setAttribute;
        vi.spyOn(Element.prototype, "setAttribute").mockImplementation(/** @this {Element} */ function (name, value) {
            if (this instanceof HTMLImageElement && (name === "referrerpolicy" || name === "data-jhs-viewer-source")) {
                attrOrder.push({ name, value });
            }
            return origSetAttribute.call(this, name, value);
        });

        /** @type {Array<string | null>} */
        let policiesAtConstruct = [];
        /** @type {Array<string>} */
        let propsAtConstruct = [];
        /** @type {any} */
        let viewerOptions = null;

        const { showImageViewer } = setupViewerEnv({
            onConstruct(host, options) {
                const imgs = [...host.querySelectorAll("img")];
                policiesAtConstruct = imgs.map(img => img.getAttribute("referrerpolicy"));
                propsAtConstruct = imgs.map(img => img.referrerPolicy);
                viewerOptions = options;
            },
        });

        const session = showImageViewer("https://whatslink.link/image/1", "shot-1", {
            images: [
                { url: "https://whatslink.link/image/1", alt: "shot-1" },
                { url: "https://whatslink.link/image/2", alt: "shot-2", referrerPolicy: "strict-origin" },
            ],
            referrerPolicy: "no-referrer",
        });

        expect(policiesAtConstruct).toEqual(["no-referrer", "strict-origin"]);
        expect(propsAtConstruct).toEqual(["no-referrer", "strict-origin"]);
        expect(attrOrder).toEqual([
            { name: "referrerpolicy", value: "no-referrer" },
            { name: "data-jhs-viewer-source", value: "https://whatslink.link/image/1" },
            { name: "referrerpolicy", value: "strict-origin" },
            { name: "data-jhs-viewer-source", value: "https://whatslink.link/image/2" },
        ]);
        expect(viewerOptions.navbar).toBe(false);
        expect(viewerOptions.play).toBeUndefined();
        expect(viewerOptions.interval).toBeUndefined();

        session?.close(false);
    });

    it("does not add referrerpolicy attribute when neither item nor options specifies it", () => {
        /** @type {Array<boolean>} */
        let hasAttr = [];
        const { showImageViewer } = setupViewerEnv({
            onConstruct(host) {
                hasAttr = [...host.querySelectorAll("img")].map(img => img.hasAttribute("referrerpolicy"));
            },
        });

        const session = showImageViewer("https://example.test/cover.jpg", "cover", {
            referrerPolicy: "",
        });

        expect(hasAttr).toEqual([false]);
        session?.close(false);
    });

    it("falls back to options.referrerPolicy when item.referrerPolicy is blank or non-string", () => {
        /** @type {Array<string | null>} */
        let policiesAtConstruct = [];
        /** @type {Array<string>} */
        let propsAtConstruct = [];
        const { showImageViewer } = setupViewerEnv({
            onConstruct(host) {
                const imgs = [...host.querySelectorAll("img")];
                policiesAtConstruct = imgs.map(img => img.getAttribute("referrerpolicy"));
                propsAtConstruct = imgs.map(img => img.referrerPolicy);
            },
        });

        const session = showImageViewer("https://whatslink.link/image/1", "shot-1", {
            images: [
                { url: "https://whatslink.link/image/1", alt: "blank", referrerPolicy: "   " },
                { url: "https://whatslink.link/image/2", alt: "num", referrerPolicy: 123 },
                { url: "https://whatslink.link/image/3", alt: "bool", referrerPolicy: true },
                { url: "https://whatslink.link/image/4", alt: "obj", referrerPolicy: {} },
            ],
            referrerPolicy: "no-referrer",
        });

        expect(policiesAtConstruct).toEqual(["no-referrer", "no-referrer", "no-referrer", "no-referrer"]);
        expect(propsAtConstruct).toEqual(["no-referrer", "no-referrer", "no-referrer", "no-referrer"]);
        session?.close(false);
    });

    it("trims whitespace from item and options referrerPolicy before setting attribute and property", () => {
        /** @type {Array<string | null>} */
        let policiesAtConstruct = [];
        /** @type {Array<string>} */
        let propsAtConstruct = [];
        const { showImageViewer } = setupViewerEnv({
            onConstruct(host) {
                const imgs = [...host.querySelectorAll("img")];
                policiesAtConstruct = imgs.map(img => img.getAttribute("referrerpolicy"));
                propsAtConstruct = imgs.map(img => img.referrerPolicy);
            },
        });

        const session = showImageViewer("https://whatslink.link/image/1", "shot-1", {
            images: [
                { url: "https://whatslink.link/image/1", alt: "item-trim", referrerPolicy: "  strict-origin  " },
                { url: "https://whatslink.link/image/2", alt: "fallback-trim", referrerPolicy: "  " },
            ],
            referrerPolicy: "  no-referrer  ",
        });

        expect(policiesAtConstruct).toEqual(["strict-origin", "no-referrer"]);
        expect(propsAtConstruct).toEqual(["strict-origin", "no-referrer"]);
        session?.close(false);
    });

    it("omits referrerpolicy when both item and options values are whitespace-only or non-string", () => {
        const cases = [
            { item: "   ", option: "   " },
            { item: 123, option: {} },
            { item: true, option: 456 },
            { item: {}, option: null },
        ];

        for (const entry of cases) {
            /** @type {Array<boolean>} */
            let hasAttr = [];
            const { showImageViewer } = setupViewerEnv({
                onConstruct(host) {
                    hasAttr = [...host.querySelectorAll("img")].map(img => img.hasAttribute("referrerpolicy"));
                },
            });

            const session = showImageViewer("https://example.test/cover.jpg", "cover", {
                images: [{ url: "https://example.test/cover.jpg", alt: "cover", referrerPolicy: entry.item }],
                referrerPolicy: entry.option,
            });

            expect(hasAttr).toEqual([false]);
            session?.close(false);
        }
    });
});

describe("image-viewer WhatsLink seam: metaBar", () => {
    it("renders string metaBar as plain text before toolbar and updates canvas bottom offset", () => {
        const { showImageViewer, instances, footerReads } = setupViewerEnv({ footerHeight: 112 });

        const session = showImageViewer("https://whatslink.link/image/1", "shot-1", {
            metaBar: "  Big Buck Bunny  ",
        });

        const viewer = instances[0];
        const meta = viewer.footer.querySelector("[data-jhs-viewer-meta]");
        const toolbar = viewer.footer.querySelector(".jhs-image-viewer-toolbar");
        expect(meta).not.toBeNull();
        expect(toolbar).not.toBeNull();
        expect(meta.compareDocumentPosition(toolbar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

        const titleNode = meta.querySelector(".jhs-image-viewer-meta__title");
        expect(titleNode?.textContent).toBe("Big Buck Bunny");
        expect(titleNode?.getAttribute("title")).toBe("Big Buck Bunny");
        expect(meta.querySelector(".jhs-image-viewer-meta__details")).toBeNull();
        expect(footerReads).toContain(112);
        expect(viewer.canvas.style.bottom).toBe("112px");

        session?.close(false);
    });

    it("renders object metaBar with XSS payload strictly as textContent without injected elements", () => {
        const payload = "<img src=x onerror=alert(1)> <script>alert(2)</script>";
        const detailPayload = "<svg onload=alert(3)> 263.64 MB";
        const { showImageViewer, instances } = setupViewerEnv({ footerHeight: 120 });

        const session = showImageViewer("https://whatslink.link/image/1", "shot-1", {
            metaBar: {
                title: payload,
                items: ["3 个文件", "  ", "", detailPayload, "文件夹"],
            },
        });

        const viewer = instances[0];
        const meta = viewer.footer.querySelector("[data-jhs-viewer-meta]");
        expect(meta).not.toBeNull();
        expect(meta.querySelectorAll("img, script, svg")).toHaveLength(0);

        const titleNode = meta.querySelector(".jhs-image-viewer-meta__title");
        const detailsNode = meta.querySelector(".jhs-image-viewer-meta__details");
        expect(titleNode?.textContent).toBe(payload);
        expect(titleNode?.getAttribute("title")).toBe(payload);
        expect(detailsNode?.textContent).toBe(`3 个文件 · ${detailPayload} · 文件夹`);
        expect(viewer.canvas.style.bottom).toBe("120px");

        session?.close(false);
    });

    it("omits [data-jhs-viewer-meta] when metaBar is omitted or empty", () => {
        const emptyInputs = [
            undefined,
            null,
            "",
            "   ",
            {},
            { title: "   ", items: ["", "   "] },
        ];

        for (const metaBar of emptyInputs) {
            const { showImageViewer, instances } = setupViewerEnv();
            const session = showImageViewer("https://example.test/cover.jpg", "cover", { metaBar });
            const viewer = instances[0];
            expect(viewer.footer.querySelector("[data-jhs-viewer-meta]")).toBeNull();
            expect(viewer.footer.firstElementChild?.className).toBe("jhs-image-viewer-toolbar");
            expect(viewer.canvas.style.bottom).toBe("48px");
            session?.close(false);
        }
    });

    it("remains compatible with preferLocalDocument when referrerPolicy and metaBar are both supplied", () => {
        const parentShow = vi.fn();
        /** @type {string | null} */
        let policyAtConstruct = null;
        const { showImageViewer, instances } = setupViewerEnv({
            parentShowImageViewer: parentShow,
            footerHeight: 108,
            onConstruct(host) {
                policyAtConstruct = host.querySelector("img")?.getAttribute("referrerpolicy") ?? null;
            },
        });

        const session = showImageViewer("blob:https://115.com/local-1", "local", {
            preferLocalDocument: true,
            referrerPolicy: "no-referrer",
            metaBar: { title: "本地预览", items: ["1 个文件"] },
        });

        expect(parentShow).not.toHaveBeenCalled();
        expect(policyAtConstruct).toBe("no-referrer");
        expect(instances[0].footer.querySelector(".jhs-image-viewer-meta__title")?.textContent).toBe("本地预览");
        expect(instances[0].canvas.style.bottom).toBe("108px");

        session?.close(false);
    });
});

describe("feedback-styles metaBar rules", () => {
    it("declares token-only responsive styles for .jhs-image-viewer-meta*", () => {
        const css = buildFeedbackCss();
        expect(css).toContain(".jhs-image-viewer-meta");
        expect(css).toContain(".jhs-image-viewer-meta__title");
        expect(css).toContain(".jhs-image-viewer-meta__details");
        expect(css).toMatch(/@media\s*\(max-width:767px\)[\s\S]*\.jhs-image-viewer-meta__title[\s\S]*white-space:normal/);
        expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
        expect(css).not.toMatch(/\bz-index\s*:\s*[-+]?\d/i);
    });
});
