import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { SNAPSHOTS_KEY } from "../src/core/portable-snapshots.js";
import { PortableBackupService } from "../src/services/portable-backup-service.js";
import { StorageMutationCoordinator } from "../src/core/storage-mutation-coordinator.js";
import {
    ONE115_SMART_ACTOR_PREFS_KEY,
    ONE115_WEB_READONLY_PROJECTION_KEYS,
    ONE115_WEB_SETTINGS_KEY,
    ONE115_WEB_SETTINGS_VERSION,
    ONE115_WEB_WRITABLE_KEYS,
    One115WebSettingsBridge,
    createReadonlySettingsProxy,
    extractRemoteWritablePatch,
} from "../src/services/one-one-five-web-settings-bridge.js";

function createGmBus(initial = {}) {
    const store = new Map(Object.entries(initial));
    const listeners = new Map();
    let nextId = 1;
    const emit = (key, oldVal, newVal, remote = true) => {
        for (const cb of [...(listeners.get(key)?.values() ?? [])]) {
            cb(key, structuredClone(oldVal), structuredClone(newVal), remote);
        }
    };
    const storage = {
        store,
        emit,
        getValue: vi.fn((key, fallback) => (store.has(key) ? structuredClone(store.get(key)) : fallback)),
        setValue: vi.fn((key, value) => {
            const oldVal = store.get(key);
            store.set(key, structuredClone(value));
            emit(key, oldVal, value, false);
        }),
        removeValue: vi.fn((key) => {
            const oldVal = store.get(key);
            store.delete(key);
            emit(key, oldVal, undefined, false);
        }),
        listenValue: vi.fn((key, cb) => {
            const id = nextId++;
            if (!listeners.has(key)) listeners.set(key, new Map());
            listeners.get(key).set(id, cb);
            return id;
        }),
        unlistenValue: vi.fn((id) => {
            for (const map of listeners.values()) map.delete(id);
        }),
    };
    return storage;
}

describe("One115WebSettingsBridge", () => {
    it("exports exact key names and physically separates 20 writable and 9 projection keys", () => {
        expect(ONE115_WEB_SETTINGS_KEY).toBe("jhs_one115_web_settings_v1");
        expect(ONE115_SMART_ACTOR_PREFS_KEY).toBe("jhs_one115_smart_actor_prefs_v1");
        expect(ONE115_WEB_SETTINGS_VERSION).toBe(1);
        expect(ONE115_WEB_WRITABLE_KEYS).toHaveLength(20);
        expect(ONE115_WEB_READONLY_PROJECTION_KEYS).toHaveLength(9);

        const writableSet = new Set(ONE115_WEB_WRITABLE_KEYS);
        for (const key of ONE115_WEB_READONLY_PROJECTION_KEYS) {
            expect(writableSet.has(key)).toBe(false);
        }
        expect(ONE115_WEB_READONLY_PROJECTION_KEYS).toContain("enableSubtitle115Upload");
        expect(ONE115_WEB_READONLY_PROJECTION_KEYS).toContain("themeMode");
        expect(ONE115_WEB_WRITABLE_KEYS).toContain("oneOneFiveOrgOrder");
    });

    it("drops all projection fields in extractRemoteWritablePatch", () => {
        const patch = extractRemoteWritablePatch({
            version: 1,
            writable: {
                enable115WebContextMenu: true,
                themeMode: "dark",
                oneOneFiveRenameTemplate: "HACKED",
                enableSubtitle115Upload: false,
            },
            projection: {
                themeMode: "dark",
                oneOneFivePlayerMode: "potplayer",
            },
        });
        expect(patch).toEqual({ enable115WebContextMenu: true });
    });

    it.each([
        ["null", null],
        ["array", []],
    ])("returns empty object when extractRemoteWritablePatch receives malformed writable (%s)", (_label, writable) => {
        expect(extractRemoteWritablePatch({
            version: 1,
            writable,
            oneOneFiveWebCoverWidth: 260,
            enable115WebContextMenu: true,
        })).toEqual({});
    });

    it.each([
        ["higher version", { version: 2, epoch: 1, seq: 1, writable: { enable115WebContextMenu: true }, projection: { themeMode: "dark" } }],
        ["missing version", { epoch: 0, seq: 1, writable: { enable115WebContextMenu: true }, projection: {} }],
        ["non-integer version", { version: "1", epoch: 0, seq: 0, writable: {}, projection: {} }],
        ["array root", []],
        ["corrupt string", "{bad"],
    ])("fails closed on read and write for %s", (_label, raw) => {
        const storage = createGmBus({ [ONE115_WEB_SETTINGS_KEY]: raw });
        const bridge = new One115WebSettingsBridge({ storage, writerId: "w1" });

        const snap = bridge.read();
        expect(bridge.readonlyLocked).toBe(true);
        expect(snap.readonlyLocked).toBe(true);
        expect(snap.writable.enable115WebContextMenu).toBe(false);
        expect(snap.projection.enableSubtitle115Upload).toBe(false);

        expect(bridge.patchWritable({ enable115WebContextMenu: true })).toEqual({ ok: false, reason: "readonly-locked" });
        expect(bridge.projectFromMain({ themeMode: "dark" })).toEqual({ ok: false, reason: "readonly-locked" });
        expect(storage.setValue).not.toHaveBeenCalled();
        expect(storage.store.get(ONE115_WEB_SETTINGS_KEY)).toEqual(raw);
    });

    it("logs safe status (invalid or unsupported) when locking read-only", () => {
        const cases = [
            ["corrupt JSON string", "{bad", "invalid"],
            ["array root", [], "invalid"],
            ["primitive root", 42, "invalid"],
            ["higher version 99", { version: 99, epoch: 1, seq: 1, writable: {}, projection: {} }, "unsupported"],
        ];
        for (const [_label, raw, expectedStatus] of cases) {
            const warn = vi.fn();
            const storage = createGmBus({ [ONE115_WEB_SETTINGS_KEY]: raw });
            const bridge = new One115WebSettingsBridge({ storage, writerId: "w1", logger: { warn } });
            expect(bridge.read().readonlyLocked).toBe(true);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(String(warn.mock.calls[0][0])).toContain(expectedStatus);
        }
    });

    it("reads and writes cross-realm plain objects without locking and increments seq on subsequent saves", () => {
        const serialized = new Map();
        const storage = {
            getValue: vi.fn((key, fallback) => {
                if (!serialized.has(key)) return fallback;
                return vm.runInNewContext(`(${serialized.get(key)})`);
            }),
            setValue: vi.fn((key, value) => {
                serialized.set(key, JSON.stringify(value));
            }),
        };
        const bridge = new One115WebSettingsBridge({ storage, writerId: "w1", now: () => 1000 });

        // Cold-start first write produces epoch: 0, seq: 0 and reloads cross-realm object cleanly
        const first = bridge.projectFromMain({ themeMode: "dark", enable115WebContextMenu: false });
        expect(first).toMatchObject({ ok: true, epoch: 0, seq: 0, noop: false });
        expect(bridge.readonlyLocked).toBe(false);

        // Second save must read cross-realm object and increment seq 0 -> 1
        const second = bridge.projectFromMain(
            { themeMode: "dark", enable115WebContextMenu: true },
            { changedNames: ["enable115WebContextMenu"] },
        );
        expect(second).toMatchObject({ ok: true, epoch: 0, seq: 1, noop: false });
        expect(bridge.readonlyLocked).toBe(false);

        // Direct read and patchWritable also stay unlocked across realms
        const snap = bridge.read();
        expect(bridge.readonlyLocked).toBe(false);
        expect(snap.readonlyLocked).toBeFalsy();
        expect(snap.epoch).toBe(0);
        expect(snap.seq).toBe(1);
        expect(snap.writable.enable115WebContextMenu).toBe(true);

        const patched = bridge.patchWritable({ enable115WebActressAvatar: true });
        expect(patched).toMatchObject({ ok: true, epoch: 0, seq: 2, noop: false });
        expect(bridge.read().writable.enable115WebActressAvatar).toBe(true);

        const foreignRecord = vm.runInNewContext('({ version: 1, writable: { enable115WebCoverHover: true, themeMode: "light" }, projection: { themeMode: "light" } })');
        expect(extractRemoteWritablePatch(foreignRecord)).toEqual({ enable115WebCoverHover: true });
    });

    it("fills missing fields in memory for valid v1 without rewriting storage", () => {
        const raw = { version: 1, epoch: 0, seq: 2, writerId: "other", updatedAt: 100, writable: { enable115WebContextMenu: true }, projection: { themeMode: "dark" } };
        const storage = createGmBus({ [ONE115_WEB_SETTINGS_KEY]: raw });
        const bridge = new One115WebSettingsBridge({ storage, writerId: "w1" });

        const merged = bridge.getMergedSnapshot();
        expect(merged.enable115WebContextMenu).toBe(true);
        expect(merged.themeMode).toBe("dark");
        expect(merged.enable115WebMenuMove).toBe(false);
        expect(storage.setValue).not.toHaveBeenCalled();
    });

    it("merges concurrent same-epoch writes field-by-field and retries up to 3 times", () => {
        const storage = createGmBus();
        const main = new One115WebSettingsBridge({ storage, writerId: "main", now: () => 100 });
        main.projectFromMain({ themeMode: "dark", enable115WebContextMenu: false, enable115WebCoverHover: false });

        // Simulate a concurrent write landing right during the first setValue attempt.
        let intercept = true;
        const originalSet = storage.setValue.getMockImplementation();
        storage.setValue.mockImplementation((key, value) => {
            if (intercept) {
                intercept = false;
                storage.store.set(key, {
                    ...value,
                    writerId: "tab-b",
                    seq: 1,
                    writable: { ...value.writable, enable115WebContextMenu: false, enable115WebCoverHover: true },
                });
                return;
            }
            originalSet(key, value);
        });

        const web = new One115WebSettingsBridge({ storage, writerId: "web-a", now: () => 50 });
        const res = web.patchWritable({ enable115WebContextMenu: true }, { expectedEpoch: 0, expectedSeq: 0 });
        expect(res.ok).toBe(true);
        expect(res.attempts).toBe(2);
        expect(res.epoch).toBe(0);
        expect(res.seq).toBe(2);
        expect(res.writable.enable115WebContextMenu).toBe(true);
        expect(res.writable.enable115WebCoverHover).toBe(true);
        expect(res.projection.themeMode).toBe("dark");
    });

    it("stops after 3 CAS retries and preserves the remote winner", () => {
        const storage = createGmBus();
        const main = new One115WebSettingsBridge({ storage, writerId: "main", now: () => 10 });
        main.projectFromMain({ themeMode: "dark", enable115WebCoverHover: false });
        storage.setValue.mockClear();

        let remoteSeq = 1;
        storage.setValue.mockImplementation((key, value) => {
            storage.store.set(key, {
                ...value,
                writerId: "tab-b",
                seq: remoteSeq++,
                writable: { ...value.writable, enable115WebCoverHover: true, enable115WebContextMenu: false },
            });
        });

        const web = new One115WebSettingsBridge({ storage, writerId: "web-a", now: () => 99999 });
        const res = web.patchWritable({ enable115WebContextMenu: true }, { expectedEpoch: 0, expectedSeq: 0 });
        expect(res.ok).toBe(false);
        expect(res.reason).toBe("conflict");
        expect(storage.setValue).toHaveBeenCalledTimes(3);
        expect(storage.store.get(ONE115_WEB_SETTINGS_KEY).writable.enable115WebCoverHover).toBe(true);
        expect(storage.store.get(ONE115_WEB_SETTINGS_KEY).writable.enable115WebContextMenu).toBe(false);
    });

    it("throws STALE_EPOCH when remote epoch exceeds expectedEpoch", () => {
        const storage = createGmBus();
        const main = new One115WebSettingsBridge({ storage, writerId: "main", now: () => 10 });
        main.projectFromMain({ themeMode: "light" });
        main.projectFromMain({ themeMode: "dark", enable115WebContextMenu: false }, { bumpEpoch: true });

        const web = new One115WebSettingsBridge({ storage, writerId: "web-a", now: () => 20 });
        expect(() => web.patchWritable({ enable115WebContextMenu: true }, { expectedEpoch: 0, expectedSeq: 0 }))
            .toThrowError(expect.objectContaining({ code: "STALE_EPOCH" }));
    });

    it("keeps epoch on regular projectFromMain and suppresses forward write during remote apply", () => {
        const storage = createGmBus();
        const main = new One115WebSettingsBridge({ storage, writerId: "main", now: () => 10 });
        main.projectFromMain({ themeMode: "light", enable115WebContextMenu: false });
        const first = main.read();
        expect(first.epoch).toBe(0);

        main.projectFromMain({ themeMode: "dark", enable115WebContextMenu: true }, { changedNames: ["themeMode"] });
        const second = main.read();
        expect(second.epoch).toBe(0);
        expect(second.seq).toBe(1);
        expect(second.projection.themeMode).toBe("dark");
        expect(second.writable.enable115WebContextMenu).toBe(false);

        const setCount = storage.setValue.mock.calls.length;
        main.withRemoteApplySuppressed(() => {
            expect(main.isApplyingRemote()).toBe(true);
            const suppressed = main.projectFromMain({ themeMode: "light" }, { changedNames: ["themeMode"] });
            expect(suppressed).toEqual({ ok: true, suppressed: true });
        });
        expect(main.isApplyingRemote()).toBe(false);
        expect(storage.setValue).toHaveBeenCalledTimes(setCount);
    });

    it("filters self-echoes, ignores no-diff updates, and clears cache on null listener payload", () => {
        const storage = createGmBus();
        const bridge = new One115WebSettingsBridge({ storage, writerId: "self", now: () => 10 });
        const scope = new LifecycleScope("test-scope");
        const handler = vi.fn();
        bridge.subscribe(handler, scope);

        bridge.projectFromMain({ themeMode: "dark", enable115WebContextMenu: true });
        expect(handler).not.toHaveBeenCalled();

        // Wrong key ignored
        storage.emit("other_key", null, { version: 1, writerId: "other", writable: {}, projection: {} }, true);
        expect(handler).not.toHaveBeenCalled();

        // Same field values from another writer ignored
        const current = storage.store.get(ONE115_WEB_SETTINGS_KEY);
        storage.emit(ONE115_WEB_SETTINGS_KEY, current, { ...current, writerId: "other", seq: 99, updatedAt: 999 }, true);
        expect(handler).not.toHaveBeenCalled();

        // Actual remote change triggers once
        const changed = { ...current, writerId: "other", seq: 100, writable: { ...current.writable, enable115WebMenuMove: true } };
        storage.store.set(ONE115_WEB_SETTINGS_KEY, changed);
        storage.emit(ONE115_WEB_SETTINGS_KEY, current, changed, true);
        expect(handler).toHaveBeenCalledTimes(1);
        expect(bridge.getMergedSnapshot().enable115WebMenuMove).toBe(true);

        // Deleted key resets to conservative defaults
        storage.store.delete(ONE115_WEB_SETTINGS_KEY);
        storage.emit(ONE115_WEB_SETTINGS_KEY, changed, null, true);
        expect(handler).toHaveBeenCalledTimes(2);
        expect(handler.mock.calls[1][0].cleared).toBe(true);
        expect(bridge.getMergedSnapshot().enable115WebContextMenu).toBe(false);
        expect(bridge.getMergedSnapshot().enable115WebMenuMove).toBe(false);

        scope.dispose();
        expect(storage.unlistenValue).toHaveBeenCalledOnce();
    });

    it("provides createReadonlySettingsProxy implementing snapshot and EventTarget listeners", () => {
        const storage = createGmBus();
        const bridge = new One115WebSettingsBridge({ storage, writerId: "web", now: () => 10 });
        const proxy = createReadonlySettingsProxy(bridge);
        const scope = new LifecycleScope("proxy-scope");
        const onChange = vi.fn();

        scope.listen(proxy, "settings.changed", onChange);
        expect(proxy.snapshot().enableSubtitle115Upload).toBe(false);

        const next = {
            version: 1,
            epoch: 0,
            seq: 1,
            writerId: "main",
            updatedAt: 20,
            writable: {},
            projection: { enableSubtitle115Upload: true, oneOneFiveSubtitleLangSuffix: ".zh" },
        };
        storage.store.set(ONE115_WEB_SETTINGS_KEY, next);
        storage.emit(ONE115_WEB_SETTINGS_KEY, null, next, true);

        expect(proxy.snapshot().enableSubtitle115Upload).toBe(true);
        expect(proxy.snapshot().oneOneFiveSubtitleLangSuffix).toBe(".zh");
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange.mock.calls[0][0].detail.names).toContain("enableSubtitle115Upload");

        scope.dispose();
        const next2 = { ...next, seq: 2, projection: { ...next.projection, enableSubtitle115Upload: false } };
        storage.store.set(ONE115_WEB_SETTINGS_KEY, next2);
        storage.emit(ONE115_WEB_SETTINGS_KEY, next, next2, true);
        expect(onChange).toHaveBeenCalledTimes(1);
    });

    it("invokes PortableBackupService onAfterImport hook after settings.refresh succeeds", async () => {
        const db = new Map([["data_version", 1], ["setting", { themeMode: "light" }]]);
        const storage = {
            get: async (key) => (db.has(key) ? structuredClone(db.get(key)) : null),
            set: async (key, val) => { db.set(key, structuredClone(val)); },
            keys: async () => [...db.keys()],
            readAtomicSnapshot: async (keys) => Object.fromEntries(keys.map((k) => [k, db.has(k) ? { exists: true, value: structuredClone(db.get(k)) } : { exists: false }])),
            commitAtomicBatch: async (batch) => {
                for (const [k, v] of Object.entries(batch.puts)) db.set(k, structuredClone(v));
                for (const k of batch.deletes) db.delete(k);
            },
        };
        const settings = { refresh: vi.fn(async () => ({ themeMode: "dark" })) };
        const onAfterImport = vi.fn();
        const eventBus = { emit: vi.fn() };
        const backup = new PortableBackupService({
            storage,
            coordinator: new StorageMutationCoordinator({ lockManager: null }),
            settings,
            onAfterImport,
            eventBus,
        });

        await backup.importDataWithGuard({ data_version: 1, setting: { themeMode: "dark" } });
        expect(settings.refresh).toHaveBeenCalledOnce();
        expect(onAfterImport).toHaveBeenCalledOnce();
        expect(onAfterImport.mock.calls[0][0].snapshot).toEqual({ themeMode: "dark" });
        expect(eventBus.emit).toHaveBeenCalledWith("backup.imported", expect.objectContaining({ snapshot: { themeMode: "dark" } }));

        // Refresh failure must not invoke onAfterImport
        settings.refresh.mockRejectedValueOnce(new Error("refresh boom"));
        onAfterImport.mockClear();
        eventBus.emit.mockClear();
        await backup.importDataWithGuard({ data_version: 1, setting: { themeMode: "light" } });
        expect(onAfterImport).not.toHaveBeenCalled();
        expect(eventBus.emit).not.toHaveBeenCalled();
    });

    it("wins CAS merge by (epoch, seq) even when local clock rolls back behind remote updatedAt", () => {
        const storage = createGmBus({
            [ONE115_WEB_SETTINGS_KEY]: {
                version: 1,
                epoch: 1,
                seq: 4,
                writerId: "tab-a",
                updatedAt: 40000,
                writable: { oneOneFiveWebCoverWidth: 260, enable115WebActressAvatar: false },
                projection: { themeMode: "dark" },
            },
        });
        const tabB = new One115WebSettingsBridge({ storage, writerId: "tab-b", now: () => 1000 });
        const res = tabB.patchWritable({ enable115WebActressAvatar: true }, { expectedEpoch: 1, expectedSeq: 3 });

        expect(res.ok).toBe(true);
        expect(res.merged).toBe(true);
        expect(res.epoch).toBe(1);
        expect(res.seq).toBe(5);
        expect(res.writable.oneOneFiveWebCoverWidth).toBe(260);
        expect(res.writable.enable115WebActressAvatar).toBe(true);
        expect(res.projection.themeMode).toBe("dark");
        expect(storage.store.get(ONE115_WEB_SETTINGS_KEY).updatedAt).toBe(1000);
    });

    it("skips onAfterImport and backup.imported when settings service is absent", async () => {
        const db = new Map([["data_version", 1], ["setting", { themeMode: "light" }]]);
        const storage = {
            get: async (key) => (db.has(key) ? structuredClone(db.get(key)) : null),
            set: async (key, val) => { db.set(key, structuredClone(val)); },
            keys: async () => [...db.keys()],
            readAtomicSnapshot: async (keys) => Object.fromEntries(keys.map((k) => [k, db.has(k) ? { exists: true, value: structuredClone(db.get(k)) } : { exists: false }])),
            commitAtomicBatch: async (batch) => {
                for (const [k, v] of Object.entries(batch.puts)) db.set(k, structuredClone(v));
                for (const k of batch.deletes) db.delete(k);
            },
        };
        const onAfterImport = vi.fn();
        const eventBus = { emit: vi.fn() };
        const backup = new PortableBackupService({
            storage,
            coordinator: new StorageMutationCoordinator({ lockManager: null }),
            onAfterImport,
            eventBus,
        });

        await backup.importDataWithGuard({ data_version: 1, setting: { themeMode: "dark" } });
        expect(onAfterImport).not.toHaveBeenCalled();
        expect(eventBus.emit).not.toHaveBeenCalled();
    });

    it("isolates throwing onAfterImport during restoreSnapshot without failing restore", async () => {
        const snapshot = {
            id: "snap-1",
            name: "测试快照",
            source: "manual",
            time: "2026-12-27 07:00",
            createdAt: 1000,
            itemCount: 1,
            data: { data_version: 1, setting: { themeMode: "dark" } },
        };
        const db = new Map([["data_version", 1], ["setting", { themeMode: "light" }], [SNAPSHOTS_KEY, [snapshot]]]);
        const storage = {
            get: async (key) => (db.has(key) ? structuredClone(db.get(key)) : null),
            set: async (key, val) => { db.set(key, structuredClone(val)); },
            keys: async () => [...db.keys()],
            readAtomicSnapshot: async (keys) => Object.fromEntries(keys.map((k) => [k, db.has(k) ? { exists: true, value: structuredClone(db.get(k)) } : { exists: false }])),
            commitAtomicBatch: async (batch) => {
                for (const [k, v] of Object.entries(batch.puts)) db.set(k, structuredClone(v));
                for (const k of batch.deletes) db.delete(k);
            },
        };
        const settings = { refresh: vi.fn(async () => ({ themeMode: "dark" })) };
        const onAfterImport = vi.fn(() => { throw new Error("hook boom"); });
        const eventBus = { emit: vi.fn() };
        const logger = { log: vi.fn(), warn: vi.fn() };
        const backup = new PortableBackupService({
            storage,
            coordinator: new StorageMutationCoordinator({ lockManager: null }),
            settings,
            onAfterImport,
            eventBus,
            logger,
        });

        const restored = await backup.restoreSnapshot("snap-1");
        expect(restored.id).toBe("snap-1");
        expect(db.get("setting")).toEqual({ themeMode: "dark" });
        expect(onAfterImport).toHaveBeenCalledOnce();
        expect(eventBus.emit).toHaveBeenCalledWith("backup.imported", expect.objectContaining({ snapshot: { themeMode: "dark" }, snapshotSource: "auto-restore" }));
        expect(logger.warn).toHaveBeenCalled();
    });

    it("notifies local subscribers synchronously with remote=false on effective patchWritable and avoids main-site ping-pong", () => {
        const storage = createGmBus();
        const web = new One115WebSettingsBridge({ storage, writerId: "web-1", now: () => 100 });
        const webHandler = vi.fn();
        web.subscribe(webHandler);

        const first = web.patchWritable({ enable115WebCoverHover: true, oneOneFiveWebInfoMode: "full" });
        expect(first.ok).toBe(true);
        expect(first.noop).toBe(false);
        expect(webHandler).toHaveBeenCalledTimes(1);
        expect(webHandler.mock.calls[0][0]).toMatchObject({
            cleared: false,
            readonlyLocked: false,
            remote: false,
            epoch: 0,
            seq: 0,
            writable: expect.objectContaining({
                enable115WebCoverHover: true,
                oneOneFiveWebInfoMode: "full",
            }),
        });
        expect(webHandler.mock.calls[0][0].changedNames).toEqual(
            expect.arrayContaining(["enable115WebCoverHover", "oneOneFiveWebInfoMode"]),
        );

        // No-op patch must not trigger subscriber notification
        const noopResult = web.patchWritable({ enable115WebCoverHover: true, oneOneFiveWebInfoMode: "full" });
        expect(noopResult.ok).toBe(true);
        expect(noopResult.noop).toBe(true);
        expect(webHandler).toHaveBeenCalledTimes(1);

        // Cross-origin main instance receives remote=true once and never echoes back into web
        const main = new One115WebSettingsBridge({ storage, writerId: "main-1", now: () => 101 });
        const mainProject = vi.fn();
        main.subscribe((event) => {
            if (!event.remote || event.cleared || event.readonlyLocked) return;
            mainProject(event);
        });
        storage.emit(ONE115_WEB_SETTINGS_KEY, undefined, storage.store.get(ONE115_WEB_SETTINGS_KEY), true);
        expect(mainProject).toHaveBeenCalledTimes(1);
        expect(webHandler).toHaveBeenCalledTimes(1);

        // Same-instance listener watching remote=true must ignore its own patchWritable (remote=false)
        const localMainRemoteHandler = vi.fn();
        main.subscribe((event) => {
            if (!event.remote) return;
            localMainRemoteHandler(event);
        });
        const localMainPatch = main.patchWritable({ enable115WebContextMenu: true });
        expect(localMainPatch.ok).toBe(true);
        expect(localMainPatch.noop).toBe(false);
        expect(localMainRemoteHandler).not.toHaveBeenCalled();

        // STALE_EPOCH failure must not notify subscribers
        storage.store.set(ONE115_WEB_SETTINGS_KEY, {
            ...storage.store.get(ONE115_WEB_SETTINGS_KEY),
            epoch: 5,
            seq: 0,
            writerId: "other-writer",
        });
        const callsBeforeError = webHandler.mock.calls.length;
        expect(() => web.patchWritable({ enable115WebMenuMove: true }, { expectedEpoch: 0 })).toThrow();
        expect(webHandler).toHaveBeenCalledTimes(callsBeforeError);

        // readonly-locked failure must not notify subscribers
        storage.store.set(ONE115_WEB_SETTINGS_KEY, {
            version: 99,
            epoch: 9,
            seq: 0,
            writerId: "future",
            writable: {},
            projection: {},
        });
        expect(web.patchWritable({ enable115WebMenuOrganize: true })).toEqual({ ok: false, reason: "readonly-locked" });
        expect(webHandler).toHaveBeenCalledTimes(callsBeforeError);
    });

    it("includes concurrently merged fields in changedNames on CAS retry and ignores stale out-of-order remote events", () => {
        const storage = createGmBus();
        const seed = new One115WebSettingsBridge({ storage, writerId: "seed", now: () => 10 });
        seed.projectFromMain({ enable115WebContextMenu: false, enable115WebCoverHover: false });

        const web = new One115WebSettingsBridge({ storage, writerId: "web-1", now: () => 20 });
        // Prime local cache to seq:0 with both flags false
        expect(web.read().seq).toBe(0);
        const events = [];
        web.subscribe((event) => events.push(event));

        const baseSetValue = storage.setValue.getMockImplementation();
        let intercepted = false;
        storage.setValue.mockImplementation((key, value) => {
            if (!intercepted && key === ONE115_WEB_SETTINGS_KEY) {
                intercepted = true;
                // Concurrent remote writer lands seq:1 with enable115WebContextMenu:true while Attempt 1 writes
                const remoteWinner = {
                    ...structuredClone(value),
                    epoch: 0,
                    seq: 1,
                    writerId: "peer-1",
                    writable: {
                        ...value.writable,
                        enable115WebContextMenu: true,
                        enable115WebCoverHover: false,
                    },
                };
                storage.store.set(key, remoteWinner);
                return;
            }
            baseSetValue(key, value);
        });

        const result = web.patchWritable({ enable115WebCoverHover: true });
        expect(result.ok).toBe(true);
        expect(result.merged).toBe(true);
        expect(result.seq).toBe(2);
        expect(events).toHaveLength(1);
        expect(events[0].remote).toBe(false);
        expect(events[0].seq).toBe(2);
        expect(events[0].changedNames).toEqual(
            expect.arrayContaining(["enable115WebContextMenu", "enable115WebCoverHover"]),
        );
        expect(events[0].writable.enable115WebContextMenu).toBe(true);
        expect(events[0].writable.enable115WebCoverHover).toBe(true);

        // Delayed out-of-order seq:1 remote broadcast carrying stale hover:false must be dropped
        const staleRecord = {
            ...structuredClone(storage.store.get(ONE115_WEB_SETTINGS_KEY)),
            epoch: 0,
            seq: 1,
            writerId: "peer-1",
            writable: {
                ...storage.store.get(ONE115_WEB_SETTINGS_KEY).writable,
                enable115WebContextMenu: true,
                enable115WebCoverHover: false,
            },
        };
        storage.emit(ONE115_WEB_SETTINGS_KEY, undefined, staleRecord, true);
        expect(events).toHaveLength(1);
        expect(web.getMergedSnapshot().enable115WebContextMenu).toBe(true);
        expect(web.getMergedSnapshot().enable115WebCoverHover).toBe(true);
    });
});
