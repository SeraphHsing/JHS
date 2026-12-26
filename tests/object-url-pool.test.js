import { describe, expect, it, vi } from "vitest";
import { createObjectUrlPool } from "../src/core/object-url-pool.js";

describe("createObjectUrlPool", () => {
    it("reuses existing object URL and increments refcount when registering the same key", () => {
        let counter = 0;
        const createObjectURL = vi.fn(() => `blob:test-${++counter}`);
        const revokeObjectURL = vi.fn();
        const pool = createObjectUrlPool({ createObjectURL, revokeObjectURL });
        const blob = new Blob(["abc"], { type: "image/jpeg" });

        const first = pool.register(blob, "cover:SONE-248");
        const second = pool.register(blob, "cover:SONE-248");

        expect(first).toBe("blob:test-1");
        expect(second).toBe("blob:test-1");
        expect(createObjectURL).toHaveBeenCalledTimes(1);
        expect(pool.size()).toBe(1);
        expect(pool.getRefCount("cover:SONE-248")).toBe(2);
        expect(pool.getRefCount("blob:test-1")).toBe(2);

        pool.release("cover:SONE-248");
        expect(revokeObjectURL).not.toHaveBeenCalled();
        expect(pool.getRefCount("blob:test-1")).toBe(1);

        pool.release("blob:test-1");
        expect(revokeObjectURL).toHaveBeenCalledTimes(1);
        expect(revokeObjectURL).toHaveBeenCalledWith("blob:test-1");
        expect(pool.size()).toBe(0);
        expect(pool.getRefCount("cover:SONE-248")).toBe(0);
    });

    it("keeps blob URL alive while lightbox holds a retained ref after card unmounts", () => {
        const createObjectURL = vi.fn(() => "blob:cover-1");
        const revokeObjectURL = vi.fn();
        const pool = createObjectUrlPool({ createObjectURL, revokeObjectURL });

        const url = pool.register(new Blob(["img"], { type: "image/png" }), "cover:ABC-123");
        const retained = pool.retain(url);
        expect(retained).toBe("blob:cover-1");
        expect(pool.getRefCount(url)).toBe(2);

        // Card unmounts and releases its own reference while lightbox is still open.
        expect(pool.release("cover:ABC-123")).toBe(false);
        expect(revokeObjectURL).not.toHaveBeenCalled();
        expect(pool.size()).toBe(1);
        expect(pool.getRefCount(url)).toBe(1);

        // Lightbox closes and releases the final reference.
        expect(pool.release(url)).toBe(true);
        expect(revokeObjectURL).toHaveBeenCalledOnce();
        expect(revokeObjectURL).toHaveBeenCalledWith("blob:cover-1");
        expect(pool.size()).toBe(0);
    });

    it("supports auto-generated keys when registering without an explicit key", () => {
        let counter = 0;
        const createObjectURL = vi.fn(() => `blob:auto-${++counter}`);
        const revokeObjectURL = vi.fn();
        const pool = createObjectUrlPool({ createObjectURL, revokeObjectURL });

        const first = pool.register(new Blob(["1"]));
        const second = pool.register(new Blob(["2"]));
        expect(first).not.toBe(second);
        expect(pool.size()).toBe(2);

        pool.release(first);
        expect(revokeObjectURL).toHaveBeenCalledWith("blob:auto-1");
        expect(pool.size()).toBe(1);
    });

    it("releases all entries idempotently and continues even when revokeObjectURL throws", () => {
        let counter = 0;
        const createObjectURL = vi.fn(() => `blob:item-${++counter}`);
        const revokeObjectURL = vi.fn((url) => {
            if (url === "blob:item-1") throw new Error("revoke failed");
        });
        const onError = vi.fn();
        const pool = createObjectUrlPool({ createObjectURL, revokeObjectURL, onError });

        pool.register(new Blob(["1"]), "k1");
        pool.register(new Blob(["2"]), "k2");
        pool.retain("k2");

        expect(pool.releaseAll()).toBe(2);
        expect(revokeObjectURL).toHaveBeenCalledTimes(2);
        expect(revokeObjectURL).toHaveBeenCalledWith("blob:item-1");
        expect(revokeObjectURL).toHaveBeenCalledWith("blob:item-2");
        expect(onError).toHaveBeenCalledOnce();
        expect(pool.size()).toBe(0);

        expect(pool.releaseAll()).toBe(0);
        expect(revokeObjectURL).toHaveBeenCalledTimes(2);
    });

    it("handles missing APIs, invalid inputs, and duplicate releases safely", () => {
        const poolWithoutApi = createObjectUrlPool({ createObjectURL: undefined, revokeObjectURL: undefined });
        const hasGlobalCreate = typeof globalThis.URL?.createObjectURL === "function";
        const poolExplicitNull = createObjectUrlPool({
            createObjectURL: /** @type {any} */ (null),
            revokeObjectURL: /** @type {any} */ (null),
        });
        expect(poolExplicitNull.register(new Blob(["x"]), "k")).toBe("");
        expect(poolExplicitNull.retain("missing")).toBeNull();
        expect(poolExplicitNull.release("missing")).toBe(false);
        expect(poolExplicitNull.getRefCount("missing")).toBe(0);
        expect(poolExplicitNull.releaseAll()).toBe(0);
        expect(poolWithoutApi.size()).toBe(0);
        if (!hasGlobalCreate) {
            expect(poolWithoutApi.register(new Blob(["x"]), "k")).toBe("");
        }

        const createObjectURL = vi.fn(() => "blob:once");
        const revokeObjectURL = vi.fn();
        const pool = createObjectUrlPool({ createObjectURL, revokeObjectURL });
        expect(pool.register(null, "empty")).toBe("");
        expect(createObjectURL).not.toHaveBeenCalled();

        const url = pool.register(new Blob(["ok"]), "ok");
        expect(pool.release(url)).toBe(true);
        expect(pool.release(url)).toBe(false);
        expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    });
});
