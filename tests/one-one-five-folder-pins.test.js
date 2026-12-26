import { describe, expect, it, vi } from "vitest";
import {
    MAX_ONE115_FOLDER_PINS,
    ONE115_FOLDER_PINS_STORAGE_KEY,
    ONE115_FOLDER_PINS_VERSION,
    OneOneFiveFolderPinsService,
} from "../src/services/one-one-five-folder-pins-service.js";

function createMemoryStorage(initial = undefined, { asyncMode = false } = {}) {
    const store = new Map();
    if (initial !== undefined) store.set(ONE115_FOLDER_PINS_STORAGE_KEY, initial);
    const get = vi.fn((key, fallback = null) => {
        const value = store.has(key) ? structuredClone(store.get(key)) : fallback;
        return asyncMode ? Promise.resolve(value) : value;
    });
    const set = vi.fn((key, value) => {
        store.set(key, structuredClone(value));
        return asyncMode ? Promise.resolve() : undefined;
    });
    return {
        get,
        set,
        raw: () => (store.has(ONE115_FOLDER_PINS_STORAGE_KEY) ? structuredClone(store.get(ONE115_FOLDER_PINS_STORAGE_KEY)) : undefined),
    };
}

describe("OneOneFiveFolderPinsService", () => {
    it("exposes expected key, version, and limit constants", () => {
        expect(ONE115_FOLDER_PINS_STORAGE_KEY).toBe("jhs_one115_folder_pins_v1");
        expect(ONE115_FOLDER_PINS_VERSION).toBe(1);
        expect(MAX_ONE115_FOLDER_PINS).toBe(10);
    });

    it("pins, lists, checks, deduplicates to top, and unpins per account with deep copies", async () => {
        const storage = createMemoryStorage(undefined, { asyncMode: true });
        const service = new OneOneFiveFolderPinsService({ storage });

        expect(await service.list("acc-a")).toEqual([]);
        expect(await service.isPinned("acc-a", "1001")).toBe(false);

        const first = await service.pin("acc-a", {
            cid: "1001",
            name: "演员目录",
            path: "演员目录",
            trail: [{ cid: "0", name: "根目录" }, { cid: "1001", name: "演员目录" }],
        });
        expect(first.ok).toBe(true);
        if (first.ok) {
            first.items[0].name = "PIN_RESULT_MUTATED";
            first.items[0].trail.push({ cid: "9999", name: "突变" });
        }
        expect(await service.isPinned("acc-a", "1001")).toBe(true);
        expect(await service.isPinned("acc-b", "1001")).toBe(false);
        expect((await service.list("acc-a"))[0].name).toBe("演员目录");

        await service.pin("acc-a", { cid: "1002", name: "合集", path: "/合集" });
        await service.pin("acc-b", { cid: "1001", name: "B号目录", path: "/B号目录" });

        // Re-pinning an existing cid updates metadata and moves it to the front without duplicating.
        const repinned = await service.pin("acc-a", { cid: "1001", name: "演员重命名", path: "/库/演员重命名" });
        expect(repinned.ok).toBe(true);
        const listA = await service.list("acc-a");
        expect(listA.map((item) => item.cid)).toEqual(["1001", "1002"]);
        expect(listA[0]).toMatchObject({ cid: "1001", name: "演员重命名", path: "/库/演员重命名" });

        // Mutating the returned array or entry must not affect stored state.
        listA[0].name = "MUTATED";
        listA[0].trail.push({ cid: "9999", name: "污染" });
        listA.push({ cid: "8888", name: "污染", path: "/污染", trail: [] });
        const freshA = await service.list("acc-a");
        expect(freshA).toHaveLength(2);
        expect(freshA[0].name).toBe("演员重命名");
        expect(freshA[0].trail).toEqual([{ cid: "1001", name: "演员重命名" }]);

        // Account isolation and mutation isolation on unpin.
        const unpinned = await service.unpin("acc-a", "1001");
        expect(unpinned.ok).toBe(true);
        if (unpinned.ok) {
            unpinned.items[0].name = "UNPIN_RESULT_MUTATED";
            unpinned.items[0].trail.push({ cid: "7777", name: "突变" });
        }
        expect((await service.list("acc-a"))[0].name).toBe("合集");
        expect(await service.isPinned("acc-a", "1001")).toBe(false);
        expect(await service.isPinned("acc-b", "1001")).toBe(true);
        expect((await service.list("acc-b"))[0].name).toBe("B号目录");

        // Unpinning the last entry removes the empty account key from storage.
        const unpinnedLast = await service.unpin("acc-a", "1002");
        expect(unpinnedLast).toMatchObject({ ok: true, removed: true, items: [] });
        expect(Object.hasOwn(storage.raw().accounts, "acc-a")).toBe(false);
        expect(Object.hasOwn(storage.raw().accounts, "acc-b")).toBe(true);
    });

    it("supports synchronous storage adapters", async () => {
        const storage = createMemoryStorage(undefined, { asyncMode: false });
        const service = new OneOneFiveFolderPinsService({ storage });

        const pinned = await service.pin("acc-sync", { cid: "2001", name: "同步目录", path: "/同步目录" });
        expect(pinned.ok).toBe(true);
        expect(await service.list("acc-sync")).toEqual([
            {
                cid: "2001",
                name: "同步目录",
                path: "/同步目录",
                trail: [{ cid: "2001", name: "同步目录" }],
            },
        ]);
    });

    it("rejects invalid accounts, zero/leading-zero/non-numeric cids, and empty names", async () => {
        const storage = createMemoryStorage();
        const service = new OneOneFiveFolderPinsService({ storage });

        expect(await service.list("")).toEqual([]);
        expect(await service.isPinned("", "1001")).toBe(false);
        expect(await service.pin("", { cid: "1001", name: "目录" })).toEqual({ ok: false, reason: "invalid-account" });

        for (const badCid of ["0", "00", "000", "0123", "abc", "-1", ""]) {
            expect(await service.pin("acc-a", { cid: badCid, name: "非法ID" }), `pin bad cid=${badCid}`).toEqual({
                ok: false,
                reason: "invalid-entry",
            });
            expect(await service.unpin("acc-a", badCid), `unpin bad cid=${badCid}`).toEqual({
                ok: false,
                reason: "invalid-cid",
            });
            expect(await service.isPinned("acc-a", badCid), `isPinned bad cid=${badCid}`).toBe(false);
        }

        expect(await service.pin("acc-a", { cid: "1234", name: "   " })).toEqual({ ok: false, reason: "invalid-entry" });
        expect(storage.set).not.toHaveBeenCalled();
    });

    it("enforces max 10 pins per account by rejecting new entries while allowing updates to existing cids", async () => {
        const storage = createMemoryStorage();
        const service = new OneOneFiveFolderPinsService({ storage });

        for (let i = 1; i <= MAX_ONE115_FOLDER_PINS; i++) {
            const result = await service.pin("acc-limit", { cid: String(1000 + i), name: `目录${i}`, path: `/目录${i}` });
            expect(result.ok).toBe(true);
        }

        // 11th distinct cid is rejected without dropping any existing pin.
        const overflow = await service.pin("acc-limit", { cid: "9999", name: "超限目录", path: "/超限目录" });
        expect(overflow).toMatchObject({ ok: false, reason: "limit-reached", max: MAX_ONE115_FOLDER_PINS });
        const list = await service.list("acc-limit");
        expect(list).toHaveLength(MAX_ONE115_FOLDER_PINS);
        expect(list.some((item) => item.cid === "9999")).toBe(false);

        // Updating an already-pinned cid still succeeds and moves it to the front.
        const updateExisting = await service.pin("acc-limit", { cid: "1001", name: "目录1-更新", path: "/目录1-更新" });
        expect(updateExisting.ok).toBe(true);
        const updatedList = await service.list("acc-limit");
        expect(updatedList).toHaveLength(MAX_ONE115_FOLDER_PINS);
        expect(updatedList[0]).toMatchObject({ cid: "1001", name: "目录1-更新" });

        // Another account has its own independent 10-pin quota.
        expect((await service.pin("acc-other", { cid: "9999", name: "另一号", path: "/另一号" })).ok).toBe(true);
    });

    it("truncates back to max 10 entries when repinning an existing cid in oversized storage", async () => {
        const oversizedEntries = Array.from({ length: 12 }, (_, idx) => ({
            cid: String(3001 + idx),
            name: `预置${idx + 1}`,
            path: `/预置${idx + 1}`,
            trail: [{ cid: String(3001 + idx), name: `预置${idx + 1}` }],
        }));
        const storage = createMemoryStorage({
            version: 1,
            accounts: { "acc-big": oversizedEntries },
        });
        const service = new OneOneFiveFolderPinsService({ storage });

        const result = await service.pin("acc-big", { cid: "3012", name: "预置12-置顶", path: "/预置12-置顶" });
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.items).toHaveLength(MAX_ONE115_FOLDER_PINS);
            expect(result.items[0]).toMatchObject({ cid: "3012", name: "预置12-置顶" });
        }
        const persisted = storage.raw().accounts["acc-big"];
        expect(persisted).toHaveLength(MAX_ONE115_FOLDER_PINS);
        expect(persisted[0]).toMatchObject({ cid: "3012", name: "预置12-置顶" });
    });

    it.each([2, "2", 1.5, "2.0-beta", "abc"])(
        "fails closed on unsupported schema version %p without overwriting storage",
        async (badVersion) => {
            const futurePayload = {
                version: badVersion,
                accounts: {
                    "acc-a": [{ cid: "777", name: "未来数据", path: "/未来数据", trail: [] }],
                },
            };
            const storage = createMemoryStorage(futurePayload);
            const logger = { warn: vi.fn() };
            const service = new OneOneFiveFolderPinsService({ storage, logger });

            expect(await service.list("acc-a")).toEqual([]);
            expect(await service.isPinned("acc-a", "777")).toBe(false);
            expect(await service.pin("acc-a", { cid: "123", name: "新目录", path: "/新目录" })).toEqual({
                ok: false,
                reason: "unsupported-version",
            });
            expect(await service.unpin("acc-a", "777")).toEqual({
                ok: false,
                reason: "unsupported-version",
            });
            expect(storage.set).not.toHaveBeenCalled();
            expect(storage.raw()).toEqual(futurePayload);
            expect(logger.warn).toHaveBeenCalled();
        },
    );

    it("returns empty array safely when stored payload is corrupted non-JSON or non-object", async () => {
        for (const corrupted of ["{not-valid-json", 42, ["unexpected-array"], null, undefined]) {
            const storage = createMemoryStorage(corrupted);
            const service = new OneOneFiveFolderPinsService({ storage });

            expect(await service.list("acc-a")).toEqual([]);
            expect(await service.isPinned("acc-a", "1001")).toBe(false);
            const recovered = await service.pin("acc-a", { cid: "1001", name: "恢复", path: "/恢复" });
            expect(recovered.ok).toBe(true);
            expect(await service.list("acc-a")).toHaveLength(1);
        }
    });
});
