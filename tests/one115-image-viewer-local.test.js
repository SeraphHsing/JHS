// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { createImageViewer } from "../src/core/image-viewer.js";
import { createObjectUrlPool } from "../src/core/object-url-pool.js";
import { openLocalViewerWithBlobPool } from "../src/features/one115-web/info-card-controller.js";

const cleanups = [];
afterEach(() => {
    while (cleanups.length) cleanups.pop()();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
});

function setupViewerEnv({ parentShowImageViewer = null } = {}) {
    const instances = [];
    class ViewerMock {
        constructor(host, options) {
            this.host = host;
            this.options = options;
            this.viewer = document.createElement("div");
            this.viewer.className = "viewer-container jhs-image-viewer";
            this.canvas = document.createElement("div");
            this.footer = document.createElement("div");
            this.viewer.append(this.canvas, this.footer);
            this.viewerData = { width: 1000, height: 800 };
            this.imageData = { width: 500, height: 400, naturalWidth: 500, naturalHeight: 400 };
            this.viewed = true;
            this.isShown = true;
            this.index = options.initialViewIndex || 0;
            this.zoomTo = vi.fn();
            this.moveTo = vi.fn();
            this.zoom = vi.fn();
            this.move = vi.fn();
            this.prev = vi.fn();
            this.next = vi.fn();
            this.destroy = vi.fn(() => { this.viewer.remove(); });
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
    if (fakeParent) {
        vi.stubGlobal("unsafeWindow", { parent: fakeParent });
    } else {
        vi.stubGlobal("unsafeWindow", { parent: window });
    }

    const scope = new LifecycleScope("test:image-viewer-local");
    cleanups.push(() => scope.dispose());
    const showImageViewer = createImageViewer(scope);
    return { showImageViewer, instances, scope };
}

describe("image-viewer preferLocalDocument", () => {
    it("delegates to parent.showImageViewer by default for backward compatibility", () => {
        const parentShow = vi.fn(() => ({ close: vi.fn() }));
        const { showImageViewer, instances } = setupViewerEnv({ parentShowImageViewer: parentShow });

        const result = showImageViewer("https://example.test/cover.jpg", "cover");

        expect(parentShow).toHaveBeenCalledOnce();
        expect(parentShow).toHaveBeenCalledWith("https://example.test/cover.jpg", "cover", {});
        expect(instances).toHaveLength(0);
        expect(result).toBeDefined();
    });

    it("delegates to parent.showImageViewer when preferLocalDocument is explicitly false", () => {
        const parentShow = vi.fn(() => ({ close: vi.fn() }));
        const { showImageViewer, instances } = setupViewerEnv({ parentShowImageViewer: parentShow });

        showImageViewer("https://example.test/cover.jpg", "cover", { preferLocalDocument: false });

        expect(parentShow).toHaveBeenCalledOnce();
        expect(instances).toHaveLength(0);
    });

    it("stays in the local document and skips parent delegation when preferLocalDocument is true", () => {
        const parentShow = vi.fn(() => ({ close: vi.fn() }));
        const { showImageViewer, instances } = setupViewerEnv({ parentShowImageViewer: parentShow });

        const session = showImageViewer("blob:https://115.com/local-1", "cover", { preferLocalDocument: true });

        expect(parentShow).not.toHaveBeenCalled();
        expect(instances).toHaveLength(1);
        expect(session).toBeTruthy();
        expect(typeof session.close).toBe("function");

        const hostImg = document.querySelector(".jhs-image-viewer-source img");
        expect(hostImg?.getAttribute("data-jhs-viewer-source")).toBe("blob:https://115.com/local-1");

        session.close();
        expect(document.querySelector(".jhs-image-viewer-source")).toBeNull();
    });

    it("returns a closable session that works cleanly with pool retain/release wrapping", () => {
        const revoked = [];
        const pool = createObjectUrlPool({
            createObjectURL: () => "blob:https://115.com/retained-1",
            revokeObjectURL: (url) => revoked.push(url),
        });
        const { showImageViewer } = setupViewerEnv({ parentShowImageViewer: vi.fn() });

        const url = pool.register(new Blob(["img"], { type: "image/jpeg" }), "cover:ABC-123");
        pool.retain(url);
        expect(pool.getRefCount(url)).toBe(2);

        const session = showImageViewer(url, "ABC-123", { preferLocalDocument: true });
        expect(session).toBeTruthy();

        // Simulate card unmount while viewer is still open
        pool.release(url);
        expect(pool.getRefCount(url)).toBe(1);
        expect(revoked).toEqual([]);

        // Wrap session.close to release after native close finishes
        const originalClose = session.close.bind(session);
        let closed = false;
        session.close = (restoreFocus) => {
            try {
                return originalClose(restoreFocus);
            } finally {
                if (!closed) {
                    closed = true;
                    pool.release(url);
                }
            }
        };

        session.close();
        expect(pool.getRefCount(url)).toBe(0);
        expect(revoked).toEqual([url]);
    });

    it("releases retained blob refs immediately when openImageViewer throws or returns null", () => {
        const revoked = [];
        const pool = createObjectUrlPool({
            createObjectURL: () => "blob:https://115.com/fail-1",
            revokeObjectURL: (url) => revoked.push(url),
        });
        const url = pool.register(new Blob(["img"], { type: "image/jpeg" }), "cover:FAIL-1");
        expect(pool.getRefCount(url)).toBe(1);

        expect(() => openLocalViewerWithBlobPool({
            openImageViewer: () => { throw new Error("viewer boom"); },
            urlPool: pool,
            images: [{ url, alt: "FAIL-1" }],
        })).toThrow("viewer boom");
        expect(pool.getRefCount(url)).toBe(1);
        expect(revoked).toEqual([]);

        const emptySession = openLocalViewerWithBlobPool({
            openImageViewer: () => null,
            urlPool: pool,
            images: [{ url, alt: "FAIL-1" }],
        });
        expect(emptySession).toBeNull();
        expect(pool.getRefCount(url)).toBe(1);
        expect(revoked).toEqual([]);

        pool.release(url);
        expect(pool.getRefCount(url)).toBe(0);
        expect(revoked).toEqual([url]);
    });
});
