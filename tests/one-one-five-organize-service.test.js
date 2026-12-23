import { describe, expect, it, vi, afterEach } from "vitest";
import { JSDOM } from "jsdom";
import { createAppContext } from "../src/app/create-app-context.js";
import { SERVICE } from "../src/contracts/tokens.js";
import { PORTABLE_DATA_KEYS } from "../src/core/migration.js";
import {
    ONE115_ORGANIZE_JOB_STATUS,
    ONE115_ORGANIZE_JOBS_KEY,
    ONE115_ORGANIZE_LEADER_KEY,
    ONE115_ORGANIZE_SCHEMA_VERSION,
    OneOneFiveOrganizeService,
} from "../src/services/one-one-five-organize-service.js";

function createMemoryStorage(initialValues = {}) {
    const values = new Map(Object.entries(initialValues));
    const listeners = new Map();
    let seq = 1;
    const emit = (key, oldValue, newValue, remote = false) => {
        for (const [id, entry] of listeners.entries()) {
            if (entry.key === key) {
                entry.callback(key, oldValue, newValue, remote, id);
            }
        }
    };
    return {
        values,
        listeners,
        getValue(key, fallback) {
            return values.has(key) ? structuredClone(values.get(key)) : fallback;
        },
        setValue(key, value) {
            const oldValue = values.has(key) ? structuredClone(values.get(key)) : undefined;
            values.set(key, structuredClone(value));
            emit(key, oldValue, structuredClone(value), false);
        },
        removeValue(key) {
            const oldValue = values.has(key) ? structuredClone(values.get(key)) : undefined;
            values.delete(key);
            emit(key, oldValue, undefined, false);
        },
        listenValue(key, callback) {
            const id = `listener-${seq++}`;
            listeners.set(id, { key, callback });
            return id;
        },
        unlistenValue(id) {
            listeners.delete(id);
        },
        triggerRemote(key, newValue) {
            const oldValue = values.has(key) ? structuredClone(values.get(key)) : undefined;
            if (newValue === undefined) values.delete(key);
            else values.set(key, structuredClone(newValue));
            emit(key, oldValue, structuredClone(newValue), true);
        },
    };
}

function createSharedLockManager() {
    const chains = new Map();
    return {
        async request(name, optionsOrCallback, maybeCallback) {
            const callback = typeof optionsOrCallback === "function" ? optionsOrCallback : maybeCallback;
            const prev = chains.get(name) || Promise.resolve();
            let release = () => {};
            const current = new Promise((resolve) => {
                release = resolve;
            });
            const tail = prev.then(() => current);
            chains.set(name, tail);
            await prev;
            try {
                return await callback({ name });
            } finally {
                release();
                if (chains.get(name) === tail) chains.delete(name);
            }
        },
    };
}

function createFastTimers() {
    return {
        setTimeout: (fn, ms) => globalThis.setTimeout(fn, Math.min(ms, 20)),
        clearTimeout: (id) => globalThis.clearTimeout(id),
        setInterval: (fn, ms) => globalThis.setInterval(fn, Math.min(ms, 20)),
        clearInterval: (id) => globalThis.clearInterval(id),
    };
}

function createServiceHarness(overrides = {}) {
    const storage = overrides.storage ?? createMemoryStorage(overrides.initialValues);
    const locks = "locks" in overrides ? overrides.locks : createSharedLockManager();
    let currentTime = overrides.initialNow ?? 100_000;
    const now = overrides.now ?? (() => currentTime);
    const advanceNow = (delta) => { currentTime += delta; };
    const settings = overrides.settings ?? {
        snapshot: () => ({
            enable115OfflineAutoOrganize: false,
            enable115OfflineFlatten: false,
            oneOneFiveOfflineMinSizeMb: 150,
            oneOneFiveRenameTemplate: "${code}${suffix}",
            oneOneFiveOfflineFolderTemplate: "${code}${suffix}",
        }),
    };
    const offline = {
        getAccountIdentity: vi.fn(async () => ({ accountId: "acc-1" })),
        listTasks: vi.fn(async () => ({ page: 1, total: 0, items: [] })),
        listDirectory: vi.fn(async () => ({ items: [], nextOffset: 0, hasMore: false, total: 0, path: "/云下载", breadcrumbs: [] })),
        deleteFiles: vi.fn(async () => ({ success: true, deleted: 0, batches: 1 })),
        renameFile: vi.fn(async () => ({ success: true })),
        moveItems: vi.fn(async () => ({ success: true, moved: 0 })),
        ensureFolderPath: vi.fn(async (provider, path) => ({ folderId: "900", path, created: true, exists: true })),
        createFolder: vi.fn(async (provider, name, pid) => ({ success: true, folderId: "900", name, parentFolderId: pid })),
        getFolderUrl: vi.fn((provider, folderId) => `https://115.com/?cid=${folderId}&offset=0&mode=wangpan`),
        ...overrides.offline,
    };
    const onMovieMutated = overrides.onMovieMutated ?? vi.fn();
    const service = new OneOneFiveOrganizeService({
        offline,
        storage,
        settings,
        locks,
        onMovieMutated,
        origin: overrides.origin ?? "https://javdb.com",
        now,
        timers: overrides.timers ?? createFastTimers(),
        pollBackoffMs: overrides.pollBackoffMs ?? [1, 2],
        pollTimeoutMs: overrides.pollTimeoutMs ?? 5_000,
        settleIntervalMs: overrides.settleIntervalMs ?? 1,
        settleTimeoutMs: overrides.settleTimeoutMs ?? 1_000,
        foldPollIntervalMs: overrides.foldPollIntervalMs ?? 1,
        flattenDelayMs: overrides.flattenDelayMs ?? 1,
        flattenRetryDelayMs: overrides.flattenRetryDelayMs ?? 1,
        flattenEmptyCheckIntervalMs: overrides.flattenEmptyCheckIntervalMs ?? 1,
        leaderTtlMs: overrides.leaderTtlMs ?? 500,
        leaderRenewIntervalMs: overrides.leaderRenewIntervalMs ?? 100,
        leaderSettleMs: overrides.leaderSettleMs ?? 5,
        ...overrides.serviceOptions,
    });
    return { service, storage, offline, locks, settings, onMovieMutated, advanceNow };
}

async function waitUntil(predicate, timeoutMs = 1500) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (predicate()) return;
        await new Promise((resolve) => globalThis.setTimeout(resolve, 5));
    }
    throw new Error("Timed out waiting for condition");
}

const activeServices = [];
afterEach(() => {
    while (activeServices.length) {
        activeServices.pop()?.dispose();
    }
});

describe("OneOneFiveOrganizeService", () => {
    describe("persistence, multi-account isolation & schema fail-closed", () => {
        it("never puts organize storage keys into PORTABLE_DATA_KEYS", () => {
            expect(PORTABLE_DATA_KEYS).not.toContain(ONE115_ORGANIZE_JOBS_KEY);
            expect(PORTABLE_DATA_KEYS).not.toContain(ONE115_ORGANIZE_LEADER_KEY);
            expect(ONE115_ORGANIZE_SCHEMA_VERSION).toBe(1);
        });

        it("persists jobs, restores across instances, and strictly isolates by accountId", async () => {
            const storage = createMemoryStorage();
            const h1 = createServiceHarness({ storage, locks: null });
            activeServices.push(h1.service);

            const j1 = await h1.service.enqueue({ accountId: "acc-1", carNum: "SSIS-001", targetFolderId: "100" });
            const j2 = await h1.service.enqueue({ accountId: "acc-2", carNum: "ABP-002", targetFolderId: "200" });

            expect(j1.accountId).toBe("acc-1");
            expect(j2.accountId).toBe("acc-2");
            expect(h1.service.getJobs({ accountId: "acc-1" }).map(j => j.carNum)).toEqual(["SSIS-001"]);
            expect(h1.service.getJobs({ accountId: "acc-2" }).map(j => j.carNum)).toEqual(["ABP-002"]);
            expect(h1.service.getJobs({ accountId: "" })).toEqual([]);

            const raw = storage.getValue(ONE115_ORGANIZE_JOBS_KEY);
            expect(raw.version).toBe(1);
            expect(raw.jobs).toHaveLength(2);

            const h2 = createServiceHarness({ storage, locks: null });
            activeServices.push(h2.service);
            expect(h2.service.getJobs({ accountId: "acc-1" })).toHaveLength(1);
            expect(h2.service.getJobs({ accountId: "acc-2" })).toHaveLength(1);
        });

        it("fails closed without overwriting storage when persisted schema version > 1", async () => {
            const futureEnvelope = {
                version: 2,
                updatedAt: 999_999,
                jobs: [{ id: "future-job", accountId: "acc-1", carNum: "SSIS-001", status: "Done" }],
            };
            const storage = createMemoryStorage({ [ONE115_ORGANIZE_JOBS_KEY]: futureEnvelope });
            const { service } = createServiceHarness({ storage });
            activeServices.push(service);

            await expect(service.enqueue({ accountId: "acc-1", carNum: "SSIS-002", targetFolderId: "100" }))
                .rejects.toThrow(/高版本|version/i);
            expect(storage.getValue(ONE115_ORGANIZE_JOBS_KEY)).toEqual(futureEnvelope);
        });
    });

    describe("state machine full flow & polling status compatibility", () => {
        it("advances Queued -> Polling -> Settling -> PlanReady -> Executing -> Done with numeric & string task statuses", async () => {
            let pollCount = 0;
            let folderFiles = [
                { fileId: "f1", name: "SSIS-001-C.mp4", size: 2_000_000_000, isFolder: false },
                { fileId: "f2", name: "最新地址.txt", size: 100, isFolder: false },
            ];
            const h = createServiceHarness({
                settings: {
                    snapshot: () => ({
                        enable115OfflineAutoOrganize: true,
                        enable115OfflineFlatten: false,
                        oneOneFiveOfflineMinSizeMb: 150,
                        oneOneFiveRenameTemplate: "${code}${suffix}",
                        oneOneFiveOfflineFolderTemplate: "${code}${suffix}",
                    }),
                },
                offline: {
                    listTasks: vi.fn(async () => {
                        pollCount += 1;
                        if (pollCount === 1) return { page: 1, total: 1, items: [{ id: "abc123", name: "SSIS-001", status: "下载中" }] };
                        return { page: 1, total: 1, items: [{ id: "abc123", name: "SSIS-001", status: 11 }] };
                    }),
                    listDirectory: vi.fn(async (p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: [{ folderId: "200", name: "raw-ssis-001", isFolder: true, size: 0 }],
                                nextOffset: 1, hasMore: false, total: 1, path: "/云下载", breadcrumbs: [],
                            };
                        }
                        if (folderId === "200") {
                            return {
                                items: folderFiles,
                                nextOffset: folderFiles.length, hasMore: false, total: folderFiles.length,
                                path: "/云下载/raw-ssis-001", breadcrumbs: [],
                            };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                    deleteFiles: vi.fn(async () => {
                        folderFiles = folderFiles.filter(f => f.fileId !== "f2");
                        return { success: true, deleted: 1, batches: 1 };
                    }),
                },
            });
            activeServices.push(h.service);

            const statuses = [];
            const unsubscribe = h.service.subscribe(() => {
                const job = h.service.getJobs({ accountId: "acc-1" })[0];
                if (job && statuses[statuses.length - 1] !== job.status) {
                    statuses.push(job.status);
                }
            });

            const enqueued = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-001",
                resourceUrl: "magnet:?xt=urn:btih:ABC123",
                targetFolderId: "100",
                beforeIds: [],
            });

            await waitUntil(() => h.service.getJob(enqueued.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Done);
            unsubscribe();

            const done = h.service.getJob(enqueued.id);
            expect(done.status).toBe("Done");
            expect(statuses).toContain("Polling");
            expect(statuses).toContain("Settling");
            expect(statuses).toContain("PlanReady");
            expect(statuses).toContain("Executing");
            expect(h.offline.deleteFiles).toHaveBeenCalledWith("one115", ["f2"], expect.objectContaining({ expectedAccountId: "acc-1" }));
            expect(h.offline.renameFile).toHaveBeenCalledWith("one115", "200", "SSIS-001-C", expect.objectContaining({ expectedAccountId: "acc-1" }));
            expect(h.onMovieMutated).toHaveBeenCalledWith(expect.objectContaining({ carNum: "SSIS-001", accountId: "acc-1" }));
        });

        it("marks Failed when listTasks reports -1, 3, 9, or '失败'", async () => {
            for (const failStatus of ["失败", -1, 3, 9]) {
                const h = createServiceHarness({
                    offline: {
                        listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h1", name: "SSIS-001", status: failStatus }] })),
                    },
                });
                activeServices.push(h.service);
                const job = await h.service.enqueue({
                    accountId: "acc-1",
                    carNum: "SSIS-001",
                    taskId: "h1",
                    targetFolderId: "100",
                    beforeIds: [],
                });
                await waitUntil(() => h.service.getJob(job.id)?.status === "Failed");
                expect(h.service.getJob(job.id).status).toBe("Failed");
            }
        });

        it("marks TimedOut with folder link preserved when polling exceeds timeout, and falls back to directory diff for instant cloud hits", async () => {
            let fakeTime = 100_000;
            const hTimeout = createServiceHarness({
                pollTimeoutMs: 10,
                pollBackoffMs: [5],
                now: () => fakeTime,
                offline: {
                    listTasks: vi.fn(async () => {
                        fakeTime += 20;
                        return { page: 1, total: 0, items: [] };
                    }),
                },
            });
            activeServices.push(hTimeout.service);
            const tJob = await hTimeout.service.enqueue({ accountId: "acc-1", carNum: "SSIS-001", targetFolderId: "100", beforeIds: [] });
            await waitUntil(() => hTimeout.service.getJob(tJob.id)?.status === "TimedOut");
            expect(hTimeout.service.getFolderUrl("100")).toContain("cid=100");

            const hInstant = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 0, items: [] })),
                    listDirectory: vi.fn(async (p, folderId) => {
                        if (folderId === "100") {
                            return { items: [{ folderId: "201", name: "SSIS-009", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return { items: [{ fileId: "f1", name: "SSIS-009.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                    }),
                },
            });
            activeServices.push(hInstant.service);
            const iJob = await hInstant.service.enqueue({ accountId: "acc-1", carNum: "SSIS-009", targetFolderId: "100", beforeIds: [] });
            await waitUntil(() => hInstant.service.getJob(iJob.id)?.status === "PlanReady");
            expect(hInstant.service.getJob(iJob.id).kind).toBe("folder");
        });

        it("proceeds from Settling after 15s timeout even if size keeps changing", async () => {
            let size = 1000;
            let tick = 100_000;
            const h = createServiceHarness({
                now: () => tick,
                settleTimeoutMs: 100,
                settleIntervalMs: 1,
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h1", status: 2 }] })),
                    listDirectory: vi.fn(async (p, folderId) => {
                        if (folderId === "100") {
                            return { items: [{ folderId: "200", name: "SSIS-010", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        size += 500;
                        tick += 60;
                        return { items: [{ fileId: "f1", name: "SSIS-010.mp4", size, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                    }),
                },
            });
            activeServices.push(h.service);
            const job = await h.service.enqueue({ accountId: "acc-1", carNum: "SSIS-010", taskId: "h1", targetFolderId: "100", beforeIds: [] });
            await waitUntil(() => h.service.getJob(job.id)?.status === "PlanReady");
            expect(h.service.getJob(job.id).warnings.length).toBeGreaterThan(0);
        });
    });

    describe("result target resolution modes", () => {
        it("folds a single flat file into a created folder when flatten=false and folderTemplate is set", async () => {
            let movedIntoFolder = false;
            const h = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h1", status: "完成" }] })),
                    listDirectory: vi.fn(async (p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: movedIntoFolder
                                    ? [{ folderId: "901", name: "SSIS-020", isFolder: true, size: 0 }]
                                    : [{ fileId: "f20", name: "ssis020.mp4", size: 2_000_000_000, isFolder: false }],
                                nextOffset: 1, hasMore: false, total: 1, path: "/云下载", breadcrumbs: [],
                            };
                        }
                        if (folderId === "901") {
                            return {
                                items: movedIntoFolder ? [{ fileId: "f20", name: "ssis020.mp4", size: 2_000_000_000, isFolder: false }] : [],
                                nextOffset: movedIntoFolder ? 1 : 0, hasMore: false, total: movedIntoFolder ? 1 : 0,
                            };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                    ensureFolderPath: vi.fn(async (p, path) => ({ folderId: "901", path, created: true, exists: true })),
                    moveItems: vi.fn(async () => {
                        movedIntoFolder = true;
                        return { success: true, moved: 1 };
                    }),
                },
            });
            activeServices.push(h.service);
            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-020",
                taskId: "h1",
                targetFolderId: "100",
                targetFolderPath: "/云下载",
                beforeIds: [],
                flatten: false,
                folderTemplate: "${code}",
            });
            await waitUntil(() => h.service.getJob(job.id)?.status === "PlanReady");
            const ready = h.service.getJob(job.id);
            expect(ready.kind).toBe("folder");
            expect(ready.resultFolderId).toBe("901");
            expect(h.offline.ensureFolderPath).toHaveBeenCalledWith("one115", "/云下载/SSIS-020", expect.objectContaining({ create: true, expectedAccountId: "acc-1" }));
            expect(h.offline.moveItems).toHaveBeenCalledWith("one115", ["f20"], "901", expect.objectContaining({ conflictPolicy: "keep_both", expectedAccountId: "acc-1" }));
        });

        it("keeps flat mode when flatten=true without scanning unrelated sibling files in parent folder", async () => {
            const h = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h1", status: 2 }] })),
                    listDirectory: vi.fn(async () => ({
                        items: [
                            { fileId: "old-1", name: "OTHER-999.mp4", size: 1000, isFolder: false },
                            { fileId: "old-junk", name: "最新地址.txt", size: 10, isFolder: false },
                            { fileId: "f21", name: "SSIS-021.mp4", size: 2_000_000_000, isFolder: false },
                        ],
                        nextOffset: 3, hasMore: false, total: 3,
                    })),
                },
            });
            activeServices.push(h.service);
            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-021",
                taskId: "h1",
                targetFolderId: "100",
                beforeIds: ["old-1", "old-junk"],
                flatten: true,
                autoOrganize: true,
            });
            await waitUntil(() => h.service.getJob(job.id)?.status === "Done");
            expect(h.service.getJob(job.id).kind).toBe("flat");
            expect(h.offline.deleteFiles).not.toHaveBeenCalled();
            expect(h.offline.moveItems).not.toHaveBeenCalled();
        });

        it("handles merged mode into existing same-code folder without touching baseline files or flattening folder", async () => {
            const h = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h1", status: "完成" }] })),
                    listDirectory: vi.fn(async (p, folderId) => {
                        if (folderId === "100") {
                            return { items: [{ folderId: "300", name: "SSIS-030", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        if (folderId === "300") {
                            return {
                                items: [
                                    { fileId: "old-txt", name: "最新地址.txt", size: 100, isFolder: false },
                                    { fileId: "old-vid", name: "SSIS-030.mp4", size: 1_500_000_000, isFolder: false },
                                    { fileId: "new-sub", name: "SSIS-030.srt", size: 50_000, isFolder: false },
                                    { fileId: "new-junk", name: "扫码 下载.url", size: 100, isFolder: false },
                                ],
                                nextOffset: 4, hasMore: false, total: 4,
                            };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(h.service);
            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-030",
                taskId: "h1",
                targetFolderId: "100",
                beforeIds: ["300"],
                beforeFolderIds: [{ folderId: "300", name: "SSIS-030", code: "SSIS-030", childIds: ["old-txt", "old-vid"] }],
                flatten: true,
                autoOrganize: true,
            });
            await waitUntil(() => h.service.getJob(job.id)?.status === "Done");
            const done = h.service.getJob(job.id);
            expect(done.kind).toBe("merged");
            expect(done.plan.flattenPlan.enabled).toBe(false);
            expect(h.offline.deleteFiles).toHaveBeenCalledTimes(1);
            expect(h.offline.deleteFiles).toHaveBeenCalledWith("one115", ["new-junk"], expect.anything());
            expect(h.offline.moveItems).not.toHaveBeenCalled();
        });

        it("blocks with ambiguous when multiple unrelated new items appear in target folder", async () => {
            const h = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h1", status: 2 }] })),
                    listDirectory: vi.fn(async () => ({
                        items: [
                            { fileId: "n1", name: "a.mp4", size: 1000, isFolder: false },
                            { fileId: "n2", name: "b.mp4", size: 1000, isFolder: false },
                        ],
                        nextOffset: 2, hasMore: false, total: 2,
                    })),
                },
            });
            activeServices.push(h.service);
            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-040",
                taskId: "h1",
                targetFolderId: "100",
                beforeIds: [],
                autoOrganize: true,
            });
            await waitUntil(() => h.service.getJob(job.id)?.status === "Blocked");
            expect(h.service.getJob(job.id).blockReason).toBe("ambiguous");
            expect(h.offline.deleteFiles).not.toHaveBeenCalled();
        });
    });

    describe("execution & safety rails", () => {
        it("skips listing known junk folders and enforces cleanupBlocked safety lock on both auto and manual cleanup", async () => {
            const listCalls = [];
            const h = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h1", status: 2 }] })),
                    listDirectory: vi.fn(async (p, folderId) => {
                        listCalls.push(folderId);
                        if (folderId === "100") {
                            return { items: [{ folderId: "200", name: "SSIS-050", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        if (folderId === "200") {
                            return {
                                items: [
                                    { folderId: "201", name: "#論壇文宣", isFolder: true, size: 0 },
                                    { fileId: "j1", name: "最新地址.txt", size: 50, isFolder: false },
                                ],
                                nextOffset: 2, hasMore: false, total: 2,
                            };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(h.service);
            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-050",
                taskId: "h1",
                targetFolderId: "100",
                beforeIds: [],
                autoOrganize: true,
            });
            await waitUntil(() => h.service.getJob(job.id)?.status === "PlanReady");
            expect(listCalls).not.toContain("201");
            expect(h.service.getJob(job.id).plan.cleanupBlocked).toBe(true);
            expect(h.offline.deleteFiles).not.toHaveBeenCalled();
            await expect(h.service.runCleanup(job.id)).rejects.toThrow(/安全锁/);
            expect(h.offline.deleteFiles).not.toHaveBeenCalled();
        });

        it("batches deleteFiles by 60, falls back to per-item delete on batch error, and never traverses item.entries/children", async () => {
            const junkItems = Array.from({ length: 65 }, (_, i) => ({
                fileId: `junk-${i + 1}`,
                name: `最新地址-${i + 1}.txt`,
                size: 50,
                isFolder: false,
                ...(i === 0 ? { entries: [{ fileId: "trap-entry", isFolder: false }], children: [{ fileId: "trap-child", isFolder: false }] } : {}),
            }));
            const deleteCalls = [];
            const h = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h1", status: 2 }] })),
                    listDirectory: vi.fn(async (p, folderId) => {
                        if (folderId === "100") {
                            return { items: [{ folderId: "200", name: "SSIS-060", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return {
                            items: [{ fileId: "keep-1", name: "SSIS-060.mp4", size: 2_000_000_000, isFolder: false }, ...junkItems],
                            nextOffset: 66, hasMore: false, total: 66,
                        };
                    }),
                    deleteFiles: vi.fn(async (p, ids) => {
                        deleteCalls.push([...ids]);
                        if (ids.length === 5) throw new Error("batch rejected");
                        if (ids.length === 1 && ids[0] === "junk-63") throw new Error("single rejected");
                        return { success: true, deleted: ids.length, batches: 1 };
                    }),
                },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-060",
                taskId: "h1",
                targetFolderId: "100",
                beforeIds: [],
                autoOrganize: false,
            });
            await waitUntil(() => h.service.getJob(job.id)?.status === "PlanReady");
            expect(h.service.getJob(job.id).plan.junk[0].entries).toBeDefined();

            await h.service.runCleanup(job.id);
            const allDeleted = deleteCalls.flat();
            expect(deleteCalls[0]).toHaveLength(60);
            expect(deleteCalls[1]).toHaveLength(5);
            expect(deleteCalls.slice(2).map(c => c[0])).toEqual(["junk-61", "junk-62", "junk-63", "junk-64", "junk-65"]);
            expect(allDeleted).not.toContain("trap-entry");
            expect(allDeleted).not.toContain("trap-child");
            expect(h.onMovieMutated).toHaveBeenCalledWith(expect.objectContaining({ carNum: "SSIS-060", accountId: "acc-1" }));
        });

        it("renames kept files before renaming the outer result folder, and supports runSingleRename", async () => {
            const callOrder = [];
            const h = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h1", status: 2 }] })),
                    listDirectory: vi.fn(async (p, folderId) => {
                        if (folderId === "100") {
                            return { items: [{ folderId: "200", name: "raw-folder-name", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return {
                            items: [
                                { fileId: "v1", name: "www.promo.com-SSIS-070-C.mp4", size: 2_000_000_000, isFolder: false },
                                { fileId: "s1", name: "www.promo.com-SSIS-070.srt", size: 50_000, isFolder: false },
                            ],
                            nextOffset: 2, hasMore: false, total: 2,
                        };
                    }),
                    renameFile: vi.fn(async (p, id, nextName) => {
                        callOrder.push([id, nextName]);
                        return { success: true };
                    }),
                },
            });
            activeServices.push(h.service);
            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-070",
                taskId: "h1",
                targetFolderId: "100",
                beforeIds: [],
                autoOrganize: true,
                renameTemplate: "${code}${suffix}",
                folderTemplate: "${code}",
            });
            await waitUntil(() => h.service.getJob(job.id)?.status === "Done");
            expect(callOrder.length).toBe(3);
            expect(callOrder[0][0]).toBe("v1");
            expect(callOrder[1][0]).toBe("s1");
            expect(callOrder[2]).toEqual(["200", "SSIS-070"]);

            await h.service.runSingleRename(job.id, "v1", "SSIS-070-custom.mp4");
            expect(callOrder[3]).toEqual(["v1", "SSIS-070-custom.mp4"]);
        });

        it("runs flatten sequentially with keep_both files, merge folders, 4 move retries, and only deletes confirmed empty source folder", async () => {
            let folder200Items = [
                { fileId: "v1", name: "SSIS-080.mp4", size: 2_000_000_000, isFolder: false },
                { folderId: "sub1", name: "特典", isFolder: true, size: 0 },
            ];
            let folder200SubItems = [{ fileId: "extra-1", name: "特典.mp4", size: 300_000_000, isFolder: false }];
            let moveAttemptsForV1 = 0;
            let folder201Items = [{ fileId: "v2", name: "SSIS-081.mp4", size: 2_000_000_000, isFolder: false }];
            let emptyPollFor201 = 0;
            const moveEvents = [];

            const h = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({
                        page: 1,
                        total: 2,
                        items: [{ id: "h1", status: 2 }, { id: "h2", status: 2 }],
                    })),
                    listDirectory: vi.fn(async (p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: [
                                    { folderId: "200", name: "SSIS-080", isFolder: true, size: 0 },
                                    { folderId: "201", name: "SSIS-081", isFolder: true, size: 0 },
                                ],
                                nextOffset: 2, hasMore: false, total: 2,
                            };
                        }
                        if (folderId === "200") return { items: folder200Items, nextOffset: folder200Items.length, hasMore: false, total: folder200Items.length };
                        if (folderId === "sub1") return { items: folder200SubItems, nextOffset: 1, hasMore: false, total: 1 };
                        if (folderId === "201") {
                            emptyPollFor201 += 1;
                            return { items: folder201Items, nextOffset: folder201Items.length, hasMore: false, total: folder201Items.length };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                    moveItems: vi.fn(async (p, ids, targetPid, opts) => {
                        moveEvents.push({ ids, targetPid, conflictPolicy: opts.conflictPolicy });
                        if (ids.includes("v1")) {
                            moveAttemptsForV1 += 1;
                            if (moveAttemptsForV1 <= 2) throw new Error("temporary 115 busy");
                            folder200Items = folder200Items.filter(i => i.fileId !== "v1");
                        }
                        if (ids.includes("sub1")) {
                            folder200Items = folder200Items.filter(i => i.folderId !== "sub1");
                        }
                        // For job 2 (folder 201), intentionally keep one leftover item so it is NOT deleted!
                        return { success: true, moved: ids.length };
                    }),
                },
            });
            activeServices.push(h.service);

            const j1 = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-080",
                taskId: "h1",
                targetFolderId: "100",
                beforeIds: ["201"],
                flatten: true,
                autoOrganize: false,
            });
            const j2 = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-081",
                taskId: "h2",
                targetFolderId: "100",
                beforeIds: ["200"],
                flatten: true,
                autoOrganize: false,
            });
            await waitUntil(() => h.service.getJob(j1.id)?.status === "PlanReady" && h.service.getJob(j2.id)?.status === "PlanReady");

            await Promise.all([h.service.runRename(j1.id), h.service.runRename(j2.id)]);
            expect(moveAttemptsForV1).toBe(3);
            expect(moveEvents).toContainEqual({ ids: ["v1"], targetPid: "100", conflictPolicy: "keep_both" });
            expect(moveEvents).toContainEqual({ ids: ["sub1"], targetPid: "100", conflictPolicy: "merge" });
            expect(h.offline.deleteFiles).toHaveBeenCalledWith("one115", ["200"], expect.objectContaining({ expectedAccountId: "acc-1" }));
            // Folder 201 remained non-empty across 6 checks, so it must NOT be deleted.
            expect(h.offline.deleteFiles).not.toHaveBeenCalledWith("one115", ["201"], expect.anything());
            expect(emptyPollFor201).toBeGreaterThanOrEqual(6);
        });
    });

    describe("two-level cross-tab relay, account switch guard & dispose cleanup", () => {
        it("pauses automatic jobs with web-locks-unavailable when navigator.locks is missing", async () => {
            const h = createServiceHarness({ locks: null });
            activeServices.push(h.service);
            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-090",
                targetFolderId: "100",
            });
            expect(job.status).toBe("Blocked");
            expect(job.blockReason).toBe("web-locks-unavailable");
            expect(h.offline.listTasks).not.toHaveBeenCalled();
        });

        it("takes over immediately in a second same-origin instance when the first releases its Web Lock", async () => {
            const storage = createMemoryStorage();
            const locks = createSharedLockManager();
            let releaseFirstHold = () => {};
            const firstHoldGate = new Promise((resolve) => { releaseFirstHold = resolve; });

            const h1 = createServiceHarness({
                storage,
                locks,
                origin: "https://javdb.com",
                offline: {
                    listTasks: vi.fn(async () => {
                        await firstHoldGate;
                        return { page: 1, total: 0, items: [] };
                    }),
                },
            });
            const h2 = createServiceHarness({
                storage,
                locks,
                origin: "https://javdb.com",
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h1", status: 2 }] })),
                    listDirectory: vi.fn(async (p, folderId) => {
                        if (folderId === "100") {
                            return { items: [{ folderId: "200", name: "SSIS-091", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return { items: [{ fileId: "f1", name: "SSIS-091.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                    }),
                },
            });
            activeServices.push(h1.service, h2.service);

            const job = await h1.service.enqueue({ accountId: "acc-1", carNum: "SSIS-091", taskId: "h1", targetFolderId: "100", beforeIds: [] });
            await waitUntil(() => h1.offline.listTasks.mock.calls.length > 0);

            h2.service.start();
            // Simulate tab 1 closing/disposing and releasing its Web Lock + GM lease.
            h1.service.dispose();
            releaseFirstHold();

            await waitUntil(() => h2.service.getJob(job.id)?.status === "PlanReady");
            expect(h2.service.getJob(job.id).resultFolderId).toBe("200");
        });

        it("arbitrates 300ms cross-origin lease race so only the winner executes writes, and takes over after lease expiration", async () => {
            const storage = createMemoryStorage({
                [ONE115_ORGANIZE_LEADER_KEY]: {
                    ownerId: "dead-origin:999",
                    origin: "https://javbus.com",
                    expiresAt: 99_000, // Already expired relative to initialNow=100_000
                    updatedAt: 80_000,
                },
                [ONE115_ORGANIZE_JOBS_KEY]: {
                    version: 1,
                    updatedAt: 99_000,
                    jobs: [{
                        id: "job-race-1",
                        accountId: "acc-1",
                        carNum: "SSIS-092",
                        taskId: "h1",
                        targetFolderId: "100",
                        beforeIds: [],
                        status: "Queued",
                        autoOrganize: true,
                    }],
                },
            });
            const makeOffline = () => ({
                listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h1", status: 2 }] })),
                listDirectory: vi.fn(async (p, folderId) => {
                    if (folderId === "100") return { items: [{ folderId: "200", name: "SSIS-092", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                    return {
                        items: [
                            { fileId: "v1", name: "SSIS-092.mp4", size: 2_000_000_000, isFolder: false },
                            { fileId: "j1", name: "最新地址.txt", size: 10, isFolder: false },
                        ],
                        nextOffset: 2, hasMore: false, total: 2,
                    };
                }),
            });
            const hA = createServiceHarness({
                storage,
                locks: createSharedLockManager(),
                origin: "https://javdb.com",
                serviceOptions: { leaderSettleMs: 30 },
                offline: makeOffline(),
            });
            const hB = createServiceHarness({
                storage,
                locks: createSharedLockManager(),
                origin: "https://javbus.com",
                serviceOptions: { leaderSettleMs: 30 },
                offline: makeOffline(),
            });
            activeServices.push(hA.service, hB.service);

            // Simulate two different origins reading the expired lease before replication settles, so both write claims and settle-read arbitrates the winner.
            const origGetValue = storage.getValue.bind(storage);
            let initialExpiredReads = 0;
            storage.getValue = (key, fallback) => {
                if (key === ONE115_ORGANIZE_LEADER_KEY && initialExpiredReads < 2) {
                    initialExpiredReads += 1;
                    return { ownerId: "dead-origin:999", origin: "https://javbus.com", expiresAt: 99_000, updatedAt: 80_000 };
                }
                return origGetValue(key, fallback);
            };

            hA.service.start();
            hB.service.start();

            await waitUntil(() => hB.service.getJob("job-race-1")?.status === "Done");
            const aDeletes = hA.offline.deleteFiles.mock.calls.length;
            const bDeletes = hB.offline.deleteFiles.mock.calls.length;
            expect(aDeletes + bDeletes).toBe(1);
            expect(bDeletes).toBe(1);
            expect(aDeletes).toBe(0);
        });

        it("halts immediately with account-mismatch when account changes before write or PAN115_ACCOUNT_MISMATCH is thrown", async () => {
            let liveAccount = "acc-1";
            const h1 = createServiceHarness({
                offline: {
                    getAccountIdentity: vi.fn(async () => ({ accountId: liveAccount })),
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h1", status: 2 }] })),
                    listDirectory: vi.fn(async (p, folderId) => {
                        if (folderId === "100") return { items: [{ folderId: "200", name: "SSIS-093", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        liveAccount = "acc-2";
                        return {
                            items: [
                                { fileId: "v1", name: "SSIS-093.mp4", size: 2_000_000_000, isFolder: false },
                                { fileId: "j1", name: "最新地址.txt", size: 10, isFolder: false },
                            ],
                            nextOffset: 2, hasMore: false, total: 2,
                        };
                    }),
                },
            });
            activeServices.push(h1.service);
            const j1 = await h1.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-093",
                taskId: "h1",
                targetFolderId: "100",
                beforeIds: [],
                autoOrganize: true,
            });
            await waitUntil(() => h1.service.getJob(j1.id)?.status === "Blocked");
            expect(h1.service.getJob(j1.id).blockReason).toBe("account-mismatch");
            expect(h1.offline.deleteFiles).not.toHaveBeenCalled();

            // Also verify direct PAN115_ACCOUNT_MISMATCH error from adapter blocks writes.
            const h2 = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h2", status: 2 }] })),
                    listDirectory: vi.fn(async (p, folderId) => {
                        if (folderId === "100") return { items: [{ folderId: "200", name: "SSIS-094", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        return {
                            items: [
                                { fileId: "v1", name: "SSIS-094.mp4", size: 2_000_000_000, isFolder: false },
                                { fileId: "j1", name: "最新地址.txt", size: 10, isFolder: false },
                            ],
                            nextOffset: 2, hasMore: false, total: 2,
                        };
                    }),
                    deleteFiles: vi.fn(async () => {
                        throw Object.assign(new Error("account mismatch"), { code: "PAN115_ACCOUNT_MISMATCH" });
                    }),
                },
            });
            activeServices.push(h2.service);
            const j2 = await h2.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-094",
                taskId: "h2",
                targetFolderId: "100",
                beforeIds: [],
                autoOrganize: true,
            });
            await waitUntil(() => h2.service.getJob(j2.id)?.status === "Blocked");
            expect(h2.service.getJob(j2.id).blockReason).toBe("account-mismatch");
            expect(h2.offline.renameFile).not.toHaveBeenCalled();
        });

        it("clears listeners, timers, and leader lease cleanly on dispose()", async () => {
            const storage = createMemoryStorage();
            const h = createServiceHarness({ storage });
            h.service.start();
            expect(storage.listeners.size).toBe(2);
            await h.service.enqueue({ accountId: "acc-1", carNum: "SSIS-095", targetFolderId: "100", beforeIds: [] });
            await waitUntil(() => Boolean(storage.getValue(ONE115_ORGANIZE_LEADER_KEY)));
            h.service.dispose();
            expect(storage.listeners.size).toBe(0);
            expect(storage.getValue(ONE115_ORGANIZE_LEADER_KEY)).toBeUndefined();
        });
    });

    describe("app context wiring & retry/dismiss helpers", () => {
        it("supports retryJob and dismissJob", async () => {
            const h = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h1", status: "失败" }] })),
                },
            });
            activeServices.push(h.service);
            const job = await h.service.enqueue({ accountId: "acc-1", carNum: "SSIS-098", taskId: "h1", targetFolderId: "100", beforeIds: [] });
            await waitUntil(() => h.service.getJob(job.id)?.status === "Failed");

            h.offline.listTasks.mockResolvedValue({ page: 1, total: 1, items: [{ id: "h1", status: "完成" }] });
            h.offline.listDirectory.mockImplementation(async (p, folderId) => {
                if (folderId === "100") return { items: [{ folderId: "200", name: "SSIS-098", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                return { items: [{ fileId: "v1", name: "SSIS-098.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
            });

            await h.service.retryJob(job.id);
            await waitUntil(() => h.service.getJob(job.id)?.status === "PlanReady");
            expect(await h.service.dismissJob(job.id)).toBe(true);
            expect(h.service.getJob(job.id)).toBeNull();
        });

        it("wires OneOneFiveOrganizeService into createAppContext without eager network calls or leaked timers", () => {
            const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://javdb.com/" });
            dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
            const previous = { window: globalThis.window, document: globalThis.document, localStorage: globalThis.localStorage };
            globalThis.window = dom.window;
            globalThis.document = dom.window.document;
            globalThis.localStorage = dom.window.localStorage;
            try {
                const storage = {
                    port: {},
                    get: vi.fn(async () => null),
                    set: vi.fn(async () => {}),
                    remove: vi.fn(async () => {}),
                    keys: vi.fn(async () => []),
                    getLocal: () => null,
                    setLocal: () => {},
                    removeLocal: () => {},
                    getValue: vi.fn(() => undefined),
                    setValue: vi.fn(),
                    removeValue: vi.fn(),
                    listValues: () => [],
                    listenValue: vi.fn(() => "l1"),
                    unlistenValue: vi.fn(),
                };
                const gmRequest = vi.fn();
                const ctx = createAppContext({
                    gmRequest,
                    storage,
                    localStorage: dom.window.localStorage,
                    layer: { open: () => 1, close: () => {} },
                    createFeedback: () => ({ clog: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} } }),
                });
                const offlineSvc = ctx.container.resolveDeclared([SERVICE.offline])[SERVICE.offline];
                expect(offlineSvc.organize).toBeInstanceOf(OneOneFiveOrganizeService);
                expect(ctx.services.one115Organize).toBe(offlineSvc.organize);
                expect(offlineSvc.organize.scrape).toBe(ctx.services.one115Scrape);
                expect(offlineSvc.scrape).toBe(ctx.services.one115Scrape);
                expect(offlineSvc.organize.diagnostics).toBe(ctx.services.diagnostics);
                expect(gmRequest).not.toHaveBeenCalled();

                const spy = vi.spyOn(ctx.services.one115Match, "invalidateMovies");
                offlineSvc.organize.notifyMovieMutated({ carNum: "SSIS-100", accountId: "acc-1", jobId: "j1" });
                expect(spy).toHaveBeenCalledWith(["SSIS-100"]);
                ctx.rootScope.dispose();
                expect(offlineSvc.organize.disposed).toBe(true);
            } finally {
                globalThis.window = previous.window;
                globalThis.document = previous.document;
                globalThis.localStorage = previous.localStorage;
            }
        });
    });

    describe("audit edge cases: schema fail-closed, tree limits, credential stripping, reentrancy & lease preemption", () => {
        it("rejects all write entrypoints on schema version > 1 and preserves active jobs during terminal trimming", async () => {
            const futureEnvelope = {
                version: 2,
                updatedAt: 999_999,
                jobs: [{ id: "future-job", accountId: "acc-1", carNum: "SSIS-001", status: "PlanReady" }],
            };
            const futureStorage = createMemoryStorage({ [ONE115_ORGANIZE_JOBS_KEY]: futureEnvelope });
            const futureHarness = createServiceHarness({ storage: futureStorage });
            activeServices.push(futureHarness.service);

            await expect(futureHarness.service.rescanJob("future-job")).rejects.toThrow(/高版本|version/i);
            await expect(futureHarness.service.runCleanup("future-job")).rejects.toThrow(/高版本|version/i);
            await expect(futureHarness.service.runRename("future-job")).rejects.toThrow(/高版本|version/i);
            await expect(futureHarness.service.runSingleRename("future-job", "f1", "SSIS-001.mp4")).rejects.toThrow(/高版本|version/i);
            await expect(futureHarness.service.retryJob("future-job")).rejects.toThrow(/高版本|version/i);
            await expect(futureHarness.service.dismissJob("future-job")).rejects.toThrow(/高版本|version/i);
            expect(futureStorage.getValue(ONE115_ORGANIZE_JOBS_KEY)).toEqual(futureEnvelope);

            // Terminal trimming (max 50 terminal) must never drop active jobs.
            const seededJobs = [
                { id: "active-1", accountId: "acc-1", carNum: "SSIS-777", status: "PlanReady", createdAt: 1, updatedAt: 1 },
                ...Array.from({ length: 55 }, (_, i) => ({
                    id: `done-${i + 1}`,
                    accountId: "acc-1",
                    carNum: `ABP-${100 + i}`,
                    status: "Done",
                    createdAt: 100 + i,
                    updatedAt: 100 + i,
                })),
            ];
            const trimStorage = createMemoryStorage({
                [ONE115_ORGANIZE_JOBS_KEY]: { version: 1, updatedAt: 1000, jobs: seededJobs },
            });
            const trimHarness = createServiceHarness({ storage: trimStorage, locks: null });
            activeServices.push(trimHarness.service);
            await trimHarness.service.enqueue({ accountId: "acc-2", carNum: "IPX-001", targetFolderId: "100" });

            const persisted = trimStorage.getValue(ONE115_ORGANIZE_JOBS_KEY);
            expect(persisted.jobs.some(j => j.id === "active-1")).toBe(true);
            expect(persisted.jobs.filter(j => ["Done", "TimedOut", "Blocked", "Failed"].includes(j.status))).toHaveLength(50);
            expect(persisted.jobs.filter(j => j.status === "Done")).toHaveLength(49);
        });

        it("strips sensitive credential keys from job.meta before initial persistence in enqueue", async () => {
            const storage = createMemoryStorage();
            const h = createServiceHarness({ storage, locks: null });
            activeServices.push(h.service);

            const enqueued = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-501",
                targetFolderId: "100",
                meta: {
                    title: "Safe Title",
                    cookie: "UID=secret",
                    cookies: ["secret"],
                    token: "bearer-secret",
                    pickCode: "pc-secret",
                    pickcode: "pc-secret-2",
                },
            });

            expect(enqueued.meta).toEqual({ title: "Safe Title" });
            const rawJob = storage.getValue(ONE115_ORGANIZE_JOBS_KEY).jobs[0];
            expect(rawJob.meta).toEqual({ title: "Safe Title" });
        });

        it("paginates listDirectory via hasMore/nextOffset and enforces maxDepth=4 without listing deeper folders", async () => {
            const listedFolders = [];
            const h = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h1", status: 2 }] })),
                    listDirectory: vi.fn(async (p, folderId, opts) => {
                        listedFolders.push(`${folderId}@${opts.offset}`);
                        if (folderId === "100") {
                            if (opts.offset === 0) {
                                return { items: [{ fileId: "old-a", name: "old.mp4", isFolder: false }], nextOffset: 1, hasMore: true, total: 2 };
                            }
                            return { items: [{ folderId: "d0", name: "SSIS-502", isFolder: true }], nextOffset: 2, hasMore: false, total: 2 };
                        }
                        if (folderId === "d0") return { items: [{ folderId: "d1", name: "sub1", isFolder: true }], nextOffset: 1, hasMore: false, total: 1 };
                        if (folderId === "d1") return { items: [{ folderId: "d2", name: "sub2", isFolder: true }], nextOffset: 1, hasMore: false, total: 1 };
                        if (folderId === "d2") return { items: [{ folderId: "d3", name: "sub3", isFolder: true }], nextOffset: 1, hasMore: false, total: 1 };
                        if (folderId === "d3") return { items: [{ folderId: "d4", name: "sub4", isFolder: true }], nextOffset: 1, hasMore: false, total: 1 };
                        if (folderId === "d4") return { items: [{ folderId: "d5", name: "sub5", isFolder: true }], nextOffset: 1, hasMore: false, total: 1 };
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-502",
                taskId: "h1",
                targetFolderId: "100",
                beforeIds: ["old-a"],
            });
            await waitUntil(() => h.service.getJob(job.id)?.status === "PlanReady");
            expect(listedFolders).toContain("100@0");
            expect(listedFolders).toContain("100@1");
            expect(listedFolders).toContain("d4@0");
            expect(listedFolders).not.toContain("d5@0");
            expect(h.service.getJob(job.id).plan.stats.maxDepthReached).toBe(true);
        });

        it("does not rename the outer result folder when any kept file rename fails", async () => {
            const renamedIds = [];
            const h = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h1", status: 2 }] })),
                    listDirectory: vi.fn(async (p, folderId) => {
                        if (folderId === "100") {
                            return { items: [{ folderId: "200", name: "raw-ssis-503", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return {
                            items: [
                                { fileId: "v1", name: "promo-SSIS-503.mp4", size: 2_000_000_000, isFolder: false },
                                { fileId: "s1", name: "promo-SSIS-503.srt", size: 50_000, isFolder: false },
                            ],
                            nextOffset: 2, hasMore: false, total: 2,
                        };
                    }),
                    renameFile: vi.fn(async (p, id) => {
                        renamedIds.push(id);
                        if (id === "s1") throw new Error("rename failed");
                        return { success: true };
                    }),
                },
            });
            activeServices.push(h.service);
            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-503",
                taskId: "h1",
                targetFolderId: "100",
                beforeIds: [],
                autoOrganize: true,
                renameTemplate: "${code}${suffix}",
                folderTemplate: "${code}",
            });
            await waitUntil(() => h.service.getJob(job.id)?.status === "Done");
            expect(renamedIds).toEqual(["v1", "s1"]);
            expect(renamedIds).not.toContain("200");
        });

        it("rejects manual cleanup/rename/singleRename when job is currently Executing", async () => {
            const storage = createMemoryStorage({
                [ONE115_ORGANIZE_JOBS_KEY]: {
                    version: 1,
                    updatedAt: 1000,
                    jobs: [{
                        id: "exec-job-1",
                        accountId: "acc-1",
                        carNum: "SSIS-504",
                        targetFolderId: "100",
                        resultFolderId: "200",
                        kind: "folder",
                        status: "Executing",
                        plan: { kind: "folder", keeps: [], junk: [{ fileId: "j1", name: "ad.txt", isFolder: false }], cleanupBlocked: false, flattenPlan: { enabled: false, moves: [] }, renames: [] },
                    }],
                },
            });
            const h = createServiceHarness({
                storage,
                offline: {
                    listDirectory: vi.fn(async () => ({
                        items: [
                            { fileId: "v1", name: "SSIS-504.mp4", size: 2_000_000_000, isFolder: false },
                            { fileId: "j1", name: "最新地址.txt", size: 50, isFolder: false },
                        ],
                        nextOffset: 2, hasMore: false, total: 2,
                    })),
                },
            });
            activeServices.push(h.service);

            await expect(h.service.runCleanup("exec-job-1")).rejects.toThrow(/正在执行|Executing|冲突/i);
            await expect(h.service.runRename("exec-job-1")).rejects.toThrow(/正在执行|Executing|冲突/i);
            await expect(h.service.runSingleRename("exec-job-1", "v1", "SSIS-504-new.mp4")).rejects.toThrow(/正在执行|Executing|冲突/i);
            expect(h.offline.deleteFiles).not.toHaveBeenCalled();
            expect(h.offline.renameFile).not.toHaveBeenCalled();
        });

        it("stops processing, stops mutating shared jobs storage, and yields lock without spinning when leader lease is preempted mid-execution", async () => {
            const storage = createMemoryStorage();
            let setValueWritesAfterPreempt = 0;
            let postPreemptLoopHits = 0;
            let preempted = false;
            const origSetValue = storage.setValue.bind(storage);
            storage.setValue = (key, value) => {
                if (preempted && key === ONE115_ORGANIZE_JOBS_KEY) {
                    setValueWritesAfterPreempt += 1;
                }
                return origSetValue(key, value);
            };

            const h = createServiceHarness({
                storage,
                offline: {
                    getAccountIdentity: vi.fn(async () => {
                        if (preempted) {
                            postPreemptLoopHits += 1;
                            // Circuit-breaker to prevent starving the Vitest event loop when the service spins on LEADERSHIP_LOST.
                            if (postPreemptLoopHits >= 5) {
                                h.service.dispose();
                            }
                        }
                        return { accountId: "acc-1" };
                    }),
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h1", status: 2 }] })),
                    listDirectory: vi.fn(async (p, folderId) => {
                        if (folderId === "100") return { items: [{ folderId: "200", name: "SSIS-505", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        return {
                            items: [
                                { fileId: "v1", name: "promo-SSIS-505.mp4", size: 2_000_000_000, isFolder: false },
                                { fileId: "j1", name: "最新地址.txt", size: 10, isFolder: false },
                            ],
                            nextOffset: 2, hasMore: false, total: 2,
                        };
                    }),
                    deleteFiles: vi.fn(async () => {
                        // Simulate another cross-origin tab preempting the GM leader lease right before next write.
                        preempted = true;
                        origSetValue(ONE115_ORGANIZE_LEADER_KEY, {
                            ownerId: "other-origin:winner",
                            origin: "https://javbus.com",
                            expiresAt: 999_999,
                            updatedAt: 100_000,
                        });
                        return { success: true, deleted: 1, batches: 1 };
                    }),
                },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-505",
                taskId: "h1",
                targetFolderId: "100",
                beforeIds: [],
                autoOrganize: true,
            });

            await waitUntil(() => preempted);
            await new Promise((resolve) => globalThis.setTimeout(resolve, 60));

            // Must not keep spinning in processPendingJobs or overwriting shared jobs storage after losing leadership.
            expect(h.offline.renameFile).not.toHaveBeenCalled();
            expect(postPreemptLoopHits).toBeLessThanOrEqual(1);
            expect(setValueWritesAfterPreempt).toBe(0);
            expect(h.service.getJob(job.id)?.status).toBe("Executing");
        });

        it("blocks manual actions in Queued/Polling/Settling, preserves terminal status on cleanupBlocked, and syncs flat resultItemName on runSingleRename", async () => {
            const storage = createMemoryStorage({
                [ONE115_ORGANIZE_JOBS_KEY]: {
                    version: 1,
                    updatedAt: 1000,
                    jobs: [
                        { id: "polling-job", accountId: "acc-1", carNum: "SSIS-506", targetFolderId: "100", status: "Polling" },
                        {
                            id: "done-job",
                            accountId: "acc-1",
                            carNum: "SSIS-507",
                            targetFolderId: "100",
                            resultFolderId: "200",
                            kind: "folder",
                            status: "Done",
                            finishedAt: 2000,
                            plan: { kind: "folder", keeps: [], junk: [], cleanupBlocked: false, flattenPlan: { enabled: false, moves: [] }, renames: [] },
                        },
                        {
                            id: "flat-job",
                            accountId: "acc-1",
                            carNum: "SSIS-508",
                            targetFolderId: "100",
                            resultItemId: "f-flat",
                            resultItemName: "raw-SSIS-508.mp4",
                            kind: "flat",
                            status: "PlanReady",
                            plan: {
                                kind: "flat",
                                keeps: [{ fileId: "f-flat", name: "raw-SSIS-508.mp4", isFolder: false }],
                                junk: [],
                                cleanupBlocked: false,
                                flattenPlan: { enabled: false, moves: [] },
                                renames: [{ fileId: "f-flat", originalName: "raw-SSIS-508.mp4", targetName: "SSIS-508.mp4", rename: true }],
                            },
                        },
                    ],
                },
            });
            const h = createServiceHarness({
                storage,
                offline: {
                    listDirectory: vi.fn(async () => ({
                        items: [{ fileId: "j1", name: "最新地址.txt", size: 10, isFolder: false }],
                        nextOffset: 1, hasMore: false, total: 1,
                    })),
                },
            });
            activeServices.push(h.service);

            await expect(h.service.rescanJob("polling-job")).rejects.toThrow(/准备中|Polling|并发/i);
            await expect(h.service.runCleanup("polling-job")).rejects.toThrow(/准备中|Polling|并发/i);
            await expect(h.service.runRename("polling-job")).rejects.toThrow(/准备中|Polling|并发/i);
            await expect(h.service.runSingleRename("polling-job", "f1", "next.mp4")).rejects.toThrow(/准备中|Polling|并发/i);

            await expect(h.service.runCleanup("done-job")).rejects.toThrow(/安全锁/);
            expect(h.service.getJob("done-job")?.status).toBe("Done");
            expect(h.service.getJob("done-job")?.finishedAt).toBe(2000);

            const updatedFlat = await h.service.runSingleRename("flat-job", "f-flat", "SSIS-508-custom.mp4");
            expect(updatedFlat?.resultItemName).toBe("SSIS-508-custom.mp4");
        });

        it("skips/rejects queued mutateJobs writes after dispose()", async () => {
            const storage = createMemoryStorage();
            const h = createServiceHarness({ storage, locks: null });
            activeServices.push(h.service);

            await h.service.enqueue({ accountId: "acc-1", carNum: "SSIS-509", targetFolderId: "100" });
            const writesBeforeDispose = storage.getValue(ONE115_ORGANIZE_JOBS_KEY).jobs.length;

            // Chain a slow write followed by another queued write, then dispose before the queued write executes.
            const first = h.service.mutateJobs((jobs) => jobs);
            h.service.dispose();
            const second = h.service.mutateJobs((jobs) => [{ id: "ghost-job", accountId: "acc-1", carNum: "GHOST-1" }, ...jobs]);

            await Promise.allSettled([first, second]);
            await expect(second).rejects.toThrow(/已释放/);
            expect(storage.getValue(ONE115_ORGANIZE_JOBS_KEY).jobs).toHaveLength(writesBeforeDispose);
        });

        it("supports empty childIds baseline in merged mode and avoids flat fallback when fold move leaves source unconfirmed", async () => {
            // 1. merged mode with empty beforeFolderIds childIds: [] baseline
            const hMerged = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h1", status: 2 }] })),
                    listDirectory: vi.fn(async (p, folderId) => {
                        if (folderId === "100") return { items: [{ folderId: "300", name: "SSIS-510", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        if (folderId === "300") {
                            return { items: [{ fileId: "new-v1", name: "SSIS-510.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(hMerged.service);
            const mergedJob = await hMerged.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-510",
                taskId: "h1",
                targetFolderId: "100",
                beforeIds: ["300"],
                beforeFolderIds: [{ folderId: "300", name: "SSIS-510", code: "SSIS-510", childIds: [] }],
            });
            await waitUntil(() => hMerged.service.getJob(mergedJob.id)?.status === "PlanReady");
            expect(hMerged.service.getJob(mergedJob.id)?.kind).toBe("merged");
            expect(hMerged.service.getJob(mergedJob.id)?.mergedNewIds).toEqual(["new-v1"]);

            // 2. tryFoldFlatResult where moveItems removes item from source but 3 fold polls never observe it in new folder
            let movedOutOfSource = false;
            const warnSpy = vi.fn();
            const hFold = createServiceHarness({
                serviceOptions: { logger: { warn: warnSpy, error: vi.fn(), debug: vi.fn() } },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h2", status: 2 }] })),
                    listDirectory: vi.fn(async (p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: movedOutOfSource ? [] : [{ fileId: "f-fold", name: "SSIS-511.mp4", size: 2_000_000_000, isFolder: false }],
                                nextOffset: movedOutOfSource ? 0 : 1,
                                hasMore: false,
                                total: movedOutOfSource ? 0 : 1,
                                path: "/云下载",
                            };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                    ensureFolderPath: vi.fn(async (p, path) => ({ folderId: "902", path, created: true, exists: true })),
                    moveItems: vi.fn(async () => {
                        movedOutOfSource = true;
                        return { success: true, moved: 1 };
                    }),
                },
            });
            activeServices.push(hFold.service);
            const foldJob = await hFold.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-511",
                taskId: "h2",
                targetFolderId: "100",
                targetFolderPath: "/云下载",
                beforeIds: [],
                flatten: false,
                folderTemplate: "${code}",
            });
            await waitUntil(() => hFold.service.getJob(foldJob.id)?.status === "Blocked");
            const blockedFold = hFold.service.getJob(foldJob.id);
            expect(blockedFold?.blockReason).toBe("fold-unconfirmed");
            expect(blockedFold?.kind).toBe("folder");
            expect(blockedFold?.resultFolderId).toBe("902");
            expect(blockedFold?.warnings.length).toBeGreaterThan(0);
            expect(warnSpy).toHaveBeenCalled();
        });

        it("recursively strips pickCode/pickcode/cookie/cookies/token from listDirectory, fc2Layout, and plan snapshots (including getJob/getJobs) and drops entries/children on flat plan items", async () => {
            const sensitiveKeySet = new Set(["cookie", "cookies", "token", "pickcode"]);
            const collectSensitiveKeys = (value, path = "$", hits = []) => {
                if (!value || typeof value !== "object") return hits;
                if (Array.isArray(value)) {
                    value.forEach((item, index) => collectSensitiveKeys(item, `${path}[${index}]`, hits));
                    return hits;
                }
                for (const [key, val] of Object.entries(value)) {
                    if (sensitiveKeySet.has(key.toLowerCase())) {
                        hits.push(`${path}.${key}`);
                    }
                    collectSensitiveKeys(val, `${path}.${key}`, hits);
                }
                return hits;
            };

            const storage = createMemoryStorage();
            const h = createServiceHarness({
                storage,
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "h-sec", status: 2 }] })),
                    listDirectory: vi.fn(async (p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: [
                                    {
                                        folderId: "200",
                                        name: "SSIS-520",
                                        isFolder: true,
                                        size: 0,
                                        pickCode: "pc-root",
                                        cookie: "c-root",
                                        token: "t-root",
                                    },
                                ],
                                nextOffset: 1,
                                hasMore: false,
                                total: 1,
                            };
                        }
                        if (folderId === "200") {
                            return {
                                items: [
                                    {
                                        fileId: "f-video",
                                        name: "promo-SSIS-520.mp4",
                                        size: 2_000_000_000,
                                        isFolder: false,
                                        pickCode: "pc-video-upper",
                                        pickcode: "pc-video-lower",
                                        cookie: "UID=video-secret",
                                        cookies: ["video-cookie-arr"],
                                        token: "tok-video-secret",
                                    },
                                    {
                                        fileId: "f-junk",
                                        name: "最新地址.txt",
                                        size: 64,
                                        isFolder: false,
                                        pickCode: "pc-junk",
                                        token: "tok-junk",
                                    },
                                    {
                                        folderId: "201",
                                        name: "宣传文本",
                                        isFolder: true,
                                        size: 0,
                                        pickCode: "pc-junk-folder",
                                        cookie: "c-junk-folder",
                                    },
                                    {
                                        folderId: "202",
                                        name: "extras",
                                        isFolder: true,
                                        size: 0,
                                        pickCode: "pc-sub-folder",
                                        cookies: ["sub-folder-cookie"],
                                    },
                                ],
                                nextOffset: 4,
                                hasMore: false,
                                total: 4,
                            };
                        }
                        if (folderId === "202") {
                            return {
                                items: [
                                    {
                                        fileId: "f-sub",
                                        name: "SSIS-520.srt",
                                        size: 12_000,
                                        isFolder: false,
                                        pickCode: "pc-sub-file",
                                        pickcode: "pc-sub-file-lower",
                                        token: "tok-sub-file",
                                    },
                                ],
                                nextOffset: 1,
                                hasMore: false,
                                total: 1,
                            };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-520",
                taskId: "h-sec",
                targetFolderId: "100",
                beforeIds: [],
                flatten: true,
                autoOrganize: false,
                meta: {
                    title: "Safe Title",
                    nested: {
                        pickCode: "pc-meta",
                        cookie: "c-meta",
                        token: "t-meta",
                    },
                },
                fc2Layout: {
                    mode: "folder",
                    folderName: "FC2-520",
                    pickCode: "pc-fc2",
                    pickcode: "pc-fc2-lower",
                    cookie: "c-fc2",
                    cookies: ["fc2-cookie"],
                    token: "t-fc2",
                    nested: {
                        token: "t-fc2-nested",
                        pickCode: "pc-fc2-nested",
                    },
                },
            });

            await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);

            const persistedEnvelope = storage.getValue(ONE115_ORGANIZE_JOBS_KEY);
            const persistedJson = JSON.stringify(persistedEnvelope);
            const snapshotJob = h.service.getJob(job.id);
            const snapshotJobs = h.service.getJobs({ accountId: "acc-1" });

            expect(collectSensitiveKeys(persistedEnvelope)).toEqual([]);
            expect(collectSensitiveKeys(snapshotJob)).toEqual([]);
            expect(collectSensitiveKeys(snapshotJobs)).toEqual([]);
            expect(persistedJson).not.toMatch(/pickcode|cookie|cookies|token/i);
            expect(persistedJson).not.toContain("pc-video-upper");
            expect(persistedJson).not.toContain("tok-video-secret");
            expect(persistedJson).not.toContain("pc-fc2");
            expect(persistedJson).not.toContain("t-fc2-nested");

            // Ensure flat plan items do not retain nested entries/children tree references.
            for (const targetJob of [persistedEnvelope.jobs[0], snapshotJob, snapshotJobs[0]]) {
                const plan = targetJob.plan;
                expect(plan.keeps.length).toBeGreaterThanOrEqual(2);
                expect(plan.junk.length).toBeGreaterThanOrEqual(2);
                expect(plan.renames.length).toBeGreaterThanOrEqual(1);
                expect(plan.flattenPlan.moves.length).toBeGreaterThanOrEqual(2);
                for (const list of [plan.keeps, plan.junk, plan.renames, plan.flattenPlan.moves]) {
                    for (const entry of list) {
                        expect(entry).not.toHaveProperty("entries");
                        expect(entry).not.toHaveProperty("children");
                    }
                }
                expect(targetJob.fc2Layout).toEqual({
                    mode: "folder",
                    folderName: "FC2-520",
                    nested: {},
                });
            }

            // Also verify pre-existing legacy storage data containing sensitive keys in plan/fc2Layout is sanitized on read.
            storage.setValue(ONE115_ORGANIZE_JOBS_KEY, {
                version: ONE115_ORGANIZE_SCHEMA_VERSION,
                updatedAt: 200_000,
                jobs: [
                    {
                        id: "legacy-polluted",
                        accountId: "acc-1",
                        carNum: "SSIS-521",
                        targetFolderId: "100",
                        status: "PlanReady",
                        fc2Layout: { mode: "flat", pickCode: "legacy-pc", nested: { token: "legacy-tok" } },
                        plan: {
                            kind: "folder",
                            keeps: [{ folderId: "k1", name: "SSIS-521-sub", isFolder: true, pickCode: "legacy-k-pc", entries: [{ fileId: "x" }] }],
                            junk: [{ folderId: "j1", name: "宣传文本", isFolder: true, cookie: "legacy-c", children: [{ fileId: "y" }] }],
                            cleanupBlocked: false,
                            cleanupBlockReason: "",
                            flattenPlan: { enabled: true, moves: [{ folderId: "k1", name: "SSIS-521-sub", isFolder: true, token: "legacy-m-tok", entries: [] }] },
                            renames: [{ fileId: "k1", originalName: "raw.mp4", targetName: "SSIS-521.mp4", rename: true, pickcode: "legacy-r-pc" }],
                        },
                    },
                ],
            });
            const legacyJob = h.service.getJob("legacy-polluted");
            const legacyJobs = h.service.getJobs({ accountId: "acc-1" });
            expect(collectSensitiveKeys(legacyJob)).toEqual([]);
            expect(collectSensitiveKeys(legacyJobs)).toEqual([]);
            expect(legacyJob.plan.keeps[0]).not.toHaveProperty("entries");
            expect(legacyJob.plan.junk[0]).not.toHaveProperty("children");
            expect(legacyJob.plan.flattenPlan.moves[0]).not.toHaveProperty("entries");
        });
    });

    describe("post-landing auto-relocate (pendingTargetDirPath)", () => {
        it("relocates folder, flat (fold into work folder & flatten direct move), and merged (only mergedNewIds) to pendingTargetDirPath in manual mode and stops at PlanReady", async () => {
            // 1. folder mode in manual mode (enable115OfflineAutoOrganize: false)
            let folderRelocated = false;
            const hFolder = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-folder", status: 2 }] })),
                    ensureFolderPath: vi.fn(async (_p, path) => ({ folderId: "950", path: `/${path.replace(/^\/+/, "")}`, created: true, exists: true })),
                    moveItems: vi.fn(async (_p, ids, targetId) => {
                        if (ids.includes("200") && targetId === "950") folderRelocated = true;
                        return { success: true, moved: ids.length };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: folderRelocated ? [] : [{ folderId: "200", name: "SSIS-601", isFolder: true, size: 0 }],
                                nextOffset: 1,
                                hasMore: false,
                                total: folderRelocated ? 0 : 1,
                            };
                        }
                        if (folderId === "950") {
                            return {
                                items: folderRelocated ? [{ folderId: "200", name: "SSIS-601", isFolder: true, size: 0 }] : [],
                                nextOffset: 1,
                                hasMore: false,
                                total: folderRelocated ? 1 : 0,
                            };
                        }
                        if (folderId === "200") {
                            return {
                                items: [{ fileId: "v-601", name: "SSIS-601.mp4", size: 2_000_000_000, isFolder: false }],
                                nextOffset: 1,
                                hasMore: false,
                                total: 1,
                            };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(hFolder.service);

            const jFolder = await hFolder.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-601",
                taskId: "t-folder",
                targetFolderId: "100",
                targetFolderPath: "/云下载",
                pendingTargetDirPath: " /番号库/2026/ ",
                beforeIds: [],
            });
            expect(jFolder.pendingTargetDirPath).toBe("番号库/2026");

            await waitUntil(() => hFolder.service.getJob(jFolder.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            const doneFolder = hFolder.service.getJob(jFolder.id);
            expect(doneFolder?.targetFolderId).toBe("950");
            expect(doneFolder?.targetFolderPath).toBe("/番号库/2026");
            expect(doneFolder?.pendingTargetDirPath).toBe("");
            expect(doneFolder?.kind).toBe("folder");
            expect(doneFolder?.resultFolderId).toBe("200");
            expect(hFolder.offline.ensureFolderPath).toHaveBeenCalledWith(
                "one115",
                "番号库/2026",
                expect.objectContaining({ create: true, expectedAccountId: "acc-1" }),
            );
            expect(hFolder.offline.moveItems).toHaveBeenCalledWith(
                "one115",
                ["200"],
                "950",
                expect.objectContaining({ expectedAccountId: "acc-1", conflictPolicy: "keep_both" }),
            );
            expect(hFolder.offline.deleteFiles).not.toHaveBeenCalled();
            expect(hFolder.offline.renameFile).not.toHaveBeenCalled();

            // 2. flat mode (flatten=false & folderTemplate set): skips folding in old dir and creates work folder directly under destPath
            let flatMovedToWork = false;
            const hFlatFold = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-flat-1", status: 2 }] })),
                    ensureFolderPath: vi.fn(async (_p, path) => {
                        const clean = path.replace(/^\/+/, "");
                        if (clean === "番号库/2026") return { folderId: "951", path: "/番号库/2026", created: true, exists: true };
                        if (clean === "番号库/2026/SSIS-602") return { folderId: "952", path: "/番号库/2026/SSIS-602", created: true, exists: true };
                        return { folderId: "959", path, created: true, exists: true };
                    }),
                    moveItems: vi.fn(async (_p, ids, targetId) => {
                        if (ids.includes("f-602") && targetId === "952") flatMovedToWork = true;
                        return { success: true, moved: ids.length };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: flatMovedToWork ? [] : [{ fileId: "f-602", name: "SSIS-602.mp4", size: 2_000_000_000, isFolder: false }],
                                nextOffset: 1,
                                hasMore: false,
                                total: flatMovedToWork ? 0 : 1,
                            };
                        }
                        if (folderId === "952") {
                            return {
                                items: flatMovedToWork ? [{ fileId: "f-602", name: "SSIS-602.mp4", size: 2_000_000_000, isFolder: false }] : [],
                                nextOffset: 1,
                                hasMore: false,
                                total: flatMovedToWork ? 1 : 0,
                            };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(hFlatFold.service);

            const jFlatFold = await hFlatFold.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-602",
                taskId: "t-flat-1",
                targetFolderId: "100",
                targetFolderPath: "/云下载",
                pendingTargetDirPath: "/番号库/2026/",
                beforeIds: [],
                flatten: false,
                folderTemplate: "${code}",
            });

            await waitUntil(() => hFlatFold.service.getJob(jFlatFold.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            const doneFlatFold = hFlatFold.service.getJob(jFlatFold.id);
            expect(doneFlatFold?.targetFolderId).toBe("951");
            expect(doneFlatFold?.targetFolderPath).toBe("/番号库/2026");
            expect(doneFlatFold?.pendingTargetDirPath).toBe("");
            expect(doneFlatFold?.kind).toBe("folder");
            expect(doneFlatFold?.resultFolderId).toBe("952");
            expect(doneFlatFold?.resultFolderName).toBe("SSIS-602");
            // Never created a work folder under the old /云下载 directory
            expect(hFlatFold.offline.ensureFolderPath).not.toHaveBeenCalledWith("one115", expect.stringContaining("/云下载/"), expect.anything());
            expect(hFlatFold.offline.moveItems).toHaveBeenCalledTimes(1);
            expect(hFlatFold.offline.moveItems).toHaveBeenCalledWith("one115", ["f-602"], "952", expect.objectContaining({ conflictPolicy: "keep_both" }));

            // 3. flat mode (flatten=true): moves file directly into destFolderId and stays flat
            let flatMovedDirect = false;
            const hFlatDirect = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-flat-2", status: 2 }] })),
                    ensureFolderPath: vi.fn(async (_p, path) => ({ folderId: "953", path: `/${path.replace(/^\/+/, "")}`, created: true, exists: true })),
                    moveItems: vi.fn(async (_p, ids, targetId) => {
                        if (ids.includes("f-603") && targetId === "953") flatMovedDirect = true;
                        return { success: true, moved: ids.length };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: flatMovedDirect ? [] : [{ fileId: "f-603", name: "SSIS-603.mp4", size: 2_000_000_000, isFolder: false }],
                                nextOffset: 1,
                                hasMore: false,
                                total: flatMovedDirect ? 0 : 1,
                            };
                        }
                        if (folderId === "953") {
                            return {
                                items: flatMovedDirect ? [{ fileId: "f-603", name: "SSIS-603.mp4", size: 2_000_000_000, isFolder: false }] : [],
                                nextOffset: 1,
                                hasMore: false,
                                total: flatMovedDirect ? 1 : 0,
                            };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(hFlatDirect.service);

            const jFlatDirect = await hFlatDirect.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-603",
                taskId: "t-flat-2",
                targetFolderId: "100",
                pendingTargetDirPath: "番号库/平铺",
                beforeIds: [],
                flatten: true,
            });
            await waitUntil(() => hFlatDirect.service.getJob(jFlatDirect.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            const doneFlatDirect = hFlatDirect.service.getJob(jFlatDirect.id);
            expect(doneFlatDirect?.kind).toBe("flat");
            expect(doneFlatDirect?.targetFolderId).toBe("953");
            expect(doneFlatDirect?.pendingTargetDirPath).toBe("");
            expect(hFlatDirect.offline.moveItems).toHaveBeenCalledWith("one115", ["f-603"], "953", expect.objectContaining({ conflictPolicy: "keep_both" }));

            // 4. merged mode: moves only mergedNewIds, never moves old folder 300
            let mergedMoved = false;
            const hMerged = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-merged", status: 2 }] })),
                    ensureFolderPath: vi.fn(async (_p, path) => {
                        const clean = path.replace(/^\/+/, "");
                        if (clean === "番号库/2026") return { folderId: "960", path: "/番号库/2026", created: true, exists: true };
                        if (clean === "番号库/2026/SSIS-604") return { folderId: "961", path: "/番号库/2026/SSIS-604", created: true, exists: true };
                        return { folderId: "969", path, created: true, exists: true };
                    }),
                    moveItems: vi.fn(async (_p, ids, targetId) => {
                        if (targetId === "961" && ids.includes("new-604")) mergedMoved = true;
                        return { success: true, moved: ids.length };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return { items: [{ folderId: "300", name: "SSIS-604", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        if (folderId === "300") {
                            const items = [{ fileId: "old-existing", name: "old.mp4", size: 1_500_000_000, isFolder: false }];
                            if (!mergedMoved) items.push({ fileId: "new-604", name: "SSIS-604.mp4", size: 2_000_000_000, isFolder: false });
                            return { items, nextOffset: items.length, hasMore: false, total: items.length };
                        }
                        if (folderId === "961") {
                            return {
                                items: mergedMoved ? [{ fileId: "new-604", name: "SSIS-604.mp4", size: 2_000_000_000, isFolder: false }] : [],
                                nextOffset: 1,
                                hasMore: false,
                                total: mergedMoved ? 1 : 0,
                            };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(hMerged.service);

            const jMerged = await hMerged.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-604",
                taskId: "t-merged",
                targetFolderId: "100",
                pendingTargetDirPath: "番号库/2026",
                beforeIds: ["300"],
                beforeFolderIds: [{ folderId: "300", name: "SSIS-604", code: "SSIS-604", childIds: ["old-existing"] }],
                flatten: false,
                folderTemplate: "${code}",
            });

            await waitUntil(() => hMerged.service.getJob(jMerged.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            const doneMerged = hMerged.service.getJob(jMerged.id);
            expect(doneMerged?.kind).toBe("folder");
            expect(doneMerged?.targetFolderId).toBe("960");
            expect(doneMerged?.resultFolderId).toBe("961");
            expect(doneMerged?.mergedNewIds).toEqual([]);
            expect(doneMerged?.pendingTargetDirPath).toBe("");
            expect(hMerged.offline.moveItems).toHaveBeenCalledWith("one115", ["new-604"], "961", expect.objectContaining({ conflictPolicy: "keep_both" }));
            // Must never move old folder 300 or old-existing
            for (const call of hMerged.offline.moveItems.mock.calls) {
                expect(call[1]).not.toContain("300");
                expect(call[1]).not.toContain("old-existing");
            }
        });

        it("blocks with relocate-unconfirmed and clears pendingTargetDirPath when item left source but polling timed out (safe retry without double-move), and marks Failed preserving pendingTargetDirPath when still in source", async () => {
            // 1. Left source -> Blocked (relocate-unconfirmed) -> retry verifies in dest without calling moveItems again
            let leftSource = false;
            let visibleInDest = false;
            const hUnconfirmed = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-unconf", status: 2 }] })),
                    ensureFolderPath: vi.fn(async (_p, path) => ({ folderId: "970", path: `/${path.replace(/^\/+/, "")}`, created: true, exists: true })),
                    moveItems: vi.fn(async () => {
                        leftSource = true;
                        return { success: true, moved: 1 };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: leftSource ? [] : [{ folderId: "210", name: "SSIS-610", isFolder: true, size: 0 }],
                                nextOffset: 1,
                                hasMore: false,
                                total: leftSource ? 0 : 1,
                            };
                        }
                        if (folderId === "970") {
                            return {
                                items: visibleInDest ? [{ folderId: "210", name: "SSIS-610", isFolder: true, size: 0 }] : [],
                                nextOffset: 1,
                                hasMore: false,
                                total: visibleInDest ? 1 : 0,
                            };
                        }
                        if (folderId === "210") {
                            return {
                                items: [{ fileId: "v-610", name: "SSIS-610.mp4", size: 2_000_000_000, isFolder: false }],
                                nextOffset: 1,
                                hasMore: false,
                                total: 1,
                            };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(hUnconfirmed.service);

            const jUnconf = await hUnconfirmed.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-610",
                taskId: "t-unconf",
                targetFolderId: "100",
                pendingTargetDirPath: "番号库/待确认",
                beforeIds: [],
            });
            await waitUntil(() => hUnconfirmed.service.getJob(jUnconf.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Blocked);
            const blocked = hUnconfirmed.service.getJob(jUnconf.id);
            expect(blocked?.blockReason).toBe("relocate-unconfirmed");
            expect(blocked?.targetFolderId).toBe("970");
            expect(blocked?.targetFolderPath).toBe("/番号库/待确认");
            expect(blocked?.pendingTargetDirPath).toBe("");
            expect(hUnconfirmed.offline.moveItems).toHaveBeenCalledTimes(1);

            // Retry after destination visibility catches up: should recover to PlanReady without calling moveItems again
            visibleInDest = true;
            await hUnconfirmed.service.retryJob(jUnconf.id);
            await waitUntil(() => hUnconfirmed.service.getJob(jUnconf.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(hUnconfirmed.offline.moveItems).toHaveBeenCalledTimes(1);

            // 2. Still in source -> Failed, keeps pendingTargetDirPath for retry
            let moveEffective = false;
            const hStill = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-still", status: 2 }] })),
                    ensureFolderPath: vi.fn(async (_p, path) => ({ folderId: "971", path: `/${path.replace(/^\/+/, "")}`, created: true, exists: true })),
                    moveItems: vi.fn(async () => {
                        return { success: true, moved: moveEffective ? 1 : 0 };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: moveEffective ? [] : [{ folderId: "211", name: "SSIS-611", isFolder: true, size: 0 }],
                                nextOffset: 1,
                                hasMore: false,
                                total: moveEffective ? 0 : 1,
                            };
                        }
                        if (folderId === "971") {
                            return {
                                items: moveEffective ? [{ folderId: "211", name: "SSIS-611", isFolder: true, size: 0 }] : [],
                                nextOffset: 1,
                                hasMore: false,
                                total: moveEffective ? 1 : 0,
                            };
                        }
                        if (folderId === "211") {
                            return {
                                items: [{ fileId: "v-611", name: "SSIS-611.mp4", size: 2_000_000_000, isFolder: false }],
                                nextOffset: 1,
                                hasMore: false,
                                total: 1,
                            };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(hStill.service);

            const jStill = await hStill.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-611",
                taskId: "t-still",
                targetFolderId: "100",
                pendingTargetDirPath: "番号库/重试区",
                beforeIds: [],
            });
            await waitUntil(() => hStill.service.getJob(jStill.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Failed);
            const failedJob = hStill.service.getJob(jStill.id);
            expect(failedJob?.pendingTargetDirPath).toBe("番号库/重试区");
            expect(failedJob?.targetFolderId).toBe("100");

            moveEffective = true;
            await hStill.service.retryJob(jStill.id);
            await waitUntil(() => hStill.service.getJob(jStill.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(hStill.service.getJob(jStill.id)?.targetFolderId).toBe("971");
            expect(hStill.service.getJob(jStill.id)?.pendingTargetDirPath).toBe("");
        });
    });

    describe("transient read retry & sanitized diagnostic reporting", () => {
        it("retries transient PARSE_ERROR/RATE_LIMITED on listTasks and listAllDirectory up to 2 times, never retries AUTH_REQUIRED, and reports redacted diagnostic summary on failure", async () => {
            // 1. Transient failures recover within 2 retries (max 3 attempts total)
            let taskAttempts = 0;
            let dirAttempts = 0;
            const hRecover = createServiceHarness({
                serviceOptions: {
                    transientRetryDelaysMs: [1, 2],
                },
                offline: {
                    listTasks: vi.fn(async () => {
                        taskAttempts += 1;
                        if (taskAttempts === 1) {
                            throw Object.assign(new Error("115 请求触发频控"), { code: "RATE_LIMITED" });
                        }
                        if (taskAttempts === 2) {
                            throw Object.assign(new Error("115 返回异常响应"), {
                                code: "PARSE_ERROR",
                                details: { status: 200, contentType: "text/html", bodyLength: 320, snippet: "<html>busy</html>" },
                            });
                        }
                        return { page: 1, total: 1, items: [{ id: "t-retry", status: 2 }] };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            dirAttempts += 1;
                            if (dirAttempts <= 2) {
                                throw Object.assign(new Error("115 返回异常响应"), {
                                    code: "PARSE_ERROR",
                                    details: { status: 502, contentType: "text/html", bodyLength: 100, snippet: "Bad Gateway" },
                                });
                            }
                            return { items: [{ folderId: "220", name: "SSIS-700", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return { items: [{ fileId: "v-700", name: "SSIS-700.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                    }),
                },
            });
            activeServices.push(hRecover.service);

            const jRecover = await hRecover.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-700",
                taskId: "t-retry",
                targetFolderId: "100",
                beforeIds: [],
            });
            await waitUntil(() => hRecover.service.getJob(jRecover.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(taskAttempts).toBe(3);
            expect(dirAttempts).toBe(3);

            // 2. AUTH_REQUIRED must never be retried
            let authAttempts = 0;
            const hAuth = createServiceHarness({
                serviceOptions: {
                    transientRetryDelaysMs: [1, 2],
                },
                offline: {
                    listTasks: vi.fn(async () => {
                        authAttempts += 1;
                        throw Object.assign(new Error("115 未登录或登录态已失效"), { code: "AUTH_REQUIRED" });
                    }),
                },
            });
            activeServices.push(hAuth.service);
            const jAuth = await hAuth.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-701",
                taskId: "t-auth",
                targetFolderId: "100",
                beforeIds: [],
            });
            await waitUntil(() => hAuth.service.getJob(jAuth.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Failed);
            expect(authAttempts).toBe(1);

            // 3. Exhausted retries attach redacted diagnostic tail to job.errorMessage & diagnostics.recordError without leaking Cookie/Token/pickCode
            const diagnostics = { recordError: vi.fn() };
            let exhaustedCalls = 0;
            const secretLongSnippet = "<html>   cookie=SECRET_COOKIE_VAL   token=SECRET_TOKEN_VAL   pickCode=SECRET_PICKCODE_VAL   very_long_diagnostic_suffix_exceeding_sixty_four_characters_1234567890</html>";
            const hFail = createServiceHarness({
                serviceOptions: {
                    diagnostics,
                    transientRetryDelaysMs: [1, 2],
                },
                offline: {
                    listTasks: vi.fn(async () => {
                        exhaustedCalls += 1;
                        throw Object.assign(new Error("115 返回异常响应"), {
                            code: "PARSE_ERROR",
                            details: {
                                status: 200,
                                contentType: "text/html",
                                bodyLength: 2048,
                                snippet: secretLongSnippet,
                                cookie: "TOP_LEVEL_COOKIE",
                                token: "TOP_LEVEL_TOKEN",
                                pickCode: "TOP_LEVEL_PICKCODE",
                            },
                        });
                    }),
                },
            });
            activeServices.push(hFail.service);

            const jFail = await hFail.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-702",
                taskId: "t-fail",
                targetFolderId: "100",
                beforeIds: [],
            });
            await waitUntil(() => hFail.service.getJob(jFail.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Failed);
            expect(exhaustedCalls).toBe(3);

            const failed = hFail.service.getJob(jFail.id);
            expect(failed?.errorMessage).toContain("115 返回异常响应");
            expect(failed?.errorMessage).toContain("[HTTP 200 · text/html · len=2048 · ");
            expect(failed?.errorMessage).toContain("[REDACTED]");
            expect(failed?.errorMessage).not.toContain("SECRET_COOKIE_VAL");
            expect(failed?.errorMessage).not.toContain("SECRET_TOKEN_VAL");
            expect(failed?.errorMessage).not.toContain("SECRET_PICKCODE_VAL");
            expect(failed?.errorMessage).not.toContain("TOP_LEVEL_");

            expect(diagnostics.recordError).toHaveBeenCalledTimes(1);
            const diagPayload = diagnostics.recordError.mock.calls[0][0];
            expect(diagPayload).toEqual(expect.objectContaining({
                source: "115-organize",
                featureId: "external-bridge",
                code: "PARSE_ERROR",
            }));
            expect(diagPayload.message).toBe(failed?.errorMessage);
            const diagJson = JSON.stringify(diagPayload);
            expect(diagJson).not.toContain("SECRET_COOKIE_VAL");
            expect(diagJson).not.toContain("SECRET_TOKEN_VAL");
            expect(diagJson).not.toContain("SECRET_PICKCODE_VAL");
            expect(diagJson).not.toContain("TOP_LEVEL_COOKIE");
            expect(diagJson).not.toContain("TOP_LEVEL_TOKEN");
            expect(diagJson).not.toContain("TOP_LEVEL_PICKCODE");
        });

        it("supports merged flatten direct move (single file -> flat, multi-item safe) and skips move when destFolderId equals targetFolderId", async () => {
            // 1. merged + flatten=true with 1 new file -> switches to flat in destFolderId
            let singleMoved = false;
            const hSingleMerged = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tm-1", status: 2 }] })),
                    ensureFolderPath: vi.fn(async (_p, path) => ({ folderId: "980", path: `/${path.replace(/^\/+/, "")}`, created: true, exists: true })),
                    moveItems: vi.fn(async (_p, ids, targetId) => {
                        if (targetId === "980" && ids.includes("new-m1")) singleMoved = true;
                        return { success: true, moved: ids.length };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return { items: [{ folderId: "310", name: "SSIS-620", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        if (folderId === "310") {
                            const items = [{ fileId: "old-m1", name: "old.mp4", size: 1_000_000_000, isFolder: false }];
                            if (!singleMoved) items.push({ fileId: "new-m1", name: "SSIS-620.mp4", size: 2_000_000_000, isFolder: false });
                            return { items, nextOffset: items.length, hasMore: false, total: items.length };
                        }
                        if (folderId === "980") {
                            return {
                                items: singleMoved ? [{ fileId: "new-m1", name: "SSIS-620.mp4", size: 2_000_000_000, isFolder: false }] : [],
                                nextOffset: 1,
                                hasMore: false,
                                total: singleMoved ? 1 : 0,
                            };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(hSingleMerged.service);
            const jSingle = await hSingleMerged.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-620",
                taskId: "tm-1",
                targetFolderId: "100",
                pendingTargetDirPath: "番号库/平铺归位",
                beforeIds: ["310"],
                beforeFolderIds: [{ folderId: "310", name: "SSIS-620", code: "SSIS-620", childIds: ["old-m1"] }],
                flatten: true,
            });
            await waitUntil(() => hSingleMerged.service.getJob(jSingle.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            const doneSingle = hSingleMerged.service.getJob(jSingle.id);
            expect(doneSingle?.kind).toBe("flat");
            expect(doneSingle?.resultItemId).toBe("new-m1");
            expect(doneSingle?.targetFolderId).toBe("980");
            expect(doneSingle?.mergedNewIds).toEqual([]);
            expect(doneSingle?.pendingTargetDirPath).toBe("");

            // 2. destFolderId === targetFolderId -> skips moveItems and clears pendingTargetDirPath
            const hSameDir = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tm-same", status: 2 }] })),
                    ensureFolderPath: vi.fn(async () => ({ folderId: "100", path: "/云下载", created: false, exists: true })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") return { items: [{ folderId: "320", name: "SSIS-621", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        return { items: [{ fileId: "v-621", name: "SSIS-621.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                    }),
                },
            });
            activeServices.push(hSameDir.service);
            const jSame = await hSameDir.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-621",
                taskId: "tm-same",
                targetFolderId: "100",
                pendingTargetDirPath: "/云下载/",
                beforeIds: [],
            });
            await waitUntil(() => hSameDir.service.getJob(jSame.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(hSameDir.offline.moveItems).not.toHaveBeenCalled();
            expect(hSameDir.service.getJob(jSame.id)?.pendingTargetDirPath).toBe("");

            // 3. Legacy persisted schema v1 job without pendingTargetDirPath defaults to "" cleanly
            const storage = createMemoryStorage({
                [ONE115_ORGANIZE_JOBS_KEY]: {
                    version: ONE115_ORGANIZE_SCHEMA_VERSION,
                    updatedAt: 100_000,
                    jobs: [{ id: "legacy-v1", accountId: "acc-1", carNum: "SSIS-622", targetFolderId: "100", status: "PlanReady" }],
                },
            });
            const hLegacy = createServiceHarness({ storage, locks: null });
            activeServices.push(hLegacy.service);
            expect(hLegacy.service.getJob("legacy-v1")?.pendingTargetDirPath).toBe("");
        });

        it("creates work subfolder and moves flat single file into it when pendingTargetDirPath resolves to same destFolderId as targetFolderId with flatten=false and folderTemplate", async () => {
            let movedToWorkFolder = false;
            const hSameDirFlatFold = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-same-flat-fold", status: 2 }] })),
                    ensureFolderPath: vi.fn(async (_p, path) => {
                        const clean = path.replace(/^\/+/, "");
                        if (clean === "云下载") return { folderId: "100", path: "/云下载", created: false, exists: true };
                        if (clean === "云下载/SSIS-623") return { folderId: "321", path: "/云下载/SSIS-623", created: true, exists: true };
                        return { folderId: "999", path: `/${clean}`, created: true, exists: true };
                    }),
                    moveItems: vi.fn(async (_p, ids, targetId) => {
                        if (ids.includes("f-623") && targetId === "321") movedToWorkFolder = true;
                        return { success: true, moved: ids.length };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: movedToWorkFolder ? [] : [{ fileId: "f-623", name: "SSIS-623.mp4", size: 2_000_000_000, isFolder: false }],
                                nextOffset: 1,
                                hasMore: false,
                                total: movedToWorkFolder ? 0 : 1,
                            };
                        }
                        if (folderId === "321") {
                            return {
                                items: movedToWorkFolder ? [{ fileId: "f-623", name: "SSIS-623.mp4", size: 2_000_000_000, isFolder: false }] : [],
                                nextOffset: 1,
                                hasMore: false,
                                total: movedToWorkFolder ? 1 : 0,
                            };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(hSameDirFlatFold.service);

            const job = await hSameDirFlatFold.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-623",
                taskId: "t-same-flat-fold",
                targetFolderId: "100",
                targetFolderPath: "/云下载",
                pendingTargetDirPath: "/云下载/",
                beforeIds: [],
                flatten: false,
                folderTemplate: "${code}",
            });

            await waitUntil(() => hSameDirFlatFold.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            const done = hSameDirFlatFold.service.getJob(job.id);
            expect(hSameDirFlatFold.offline.ensureFolderPath).toHaveBeenCalledWith(
                "one115",
                "/云下载/SSIS-623",
                expect.objectContaining({ create: true, expectedAccountId: "acc-1" }),
            );
            expect(hSameDirFlatFold.offline.moveItems).toHaveBeenCalledTimes(1);
            expect(hSameDirFlatFold.offline.moveItems).toHaveBeenCalledWith(
                "one115",
                ["f-623"],
                "321",
                expect.objectContaining({ conflictPolicy: "keep_both" }),
            );
            expect(done?.kind).toBe("folder");
            expect(done?.targetFolderId).toBe("100");
            expect(done?.targetFolderPath).toBe("/云下载");
            expect(done?.resultFolderId).toBe("321");
            expect(done?.resultFolderName).toBe("SSIS-623");
            expect(done?.pendingTargetDirPath).toBe("");
        });
    });

    describe("${titlezh} fallback translation & pending dir recomputation", () => {
        it("skips peekCached and translate when no active template references ${titlezh}", async () => {
            const translation = {
                peekCached: vi.fn(async () => "不应触发"),
                translate: vi.fn(async () => "不应触发"),
            };
            const h = createServiceHarness({
                serviceOptions: { translation },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tz-1", status: 2 }] })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") return { items: [{ folderId: "200", name: "SSIS-700", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        return { items: [{ fileId: "v-700", name: "SSIS-700.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                    }),
                },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-700",
                taskId: "tz-1",
                targetFolderId: "100",
                beforeIds: [],
                renameTemplate: "${code}${suffix}",
                folderTemplate: "${code}",
                dirTemplate: "片库/${actor}",
                meta: { code: "SSIS-700", title: "日本語タイトル" },
            });

            await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(translation.peekCached).not.toHaveBeenCalled();
            expect(translation.translate).not.toHaveBeenCalled();
        });

        it("skips translation when job.meta.titleZh already exists", async () => {
            const translation = {
                peekCached: vi.fn(async () => "其他译文"),
                translate: vi.fn(async () => "其他译文"),
            };
            const h = createServiceHarness({
                serviceOptions: { translation },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tz-2", status: 2 }] })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") return { items: [{ folderId: "200", name: "SSIS-701", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        return { items: [{ fileId: "v-701", name: "SSIS-701.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                    }),
                },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-701",
                taskId: "tz-2",
                targetFolderId: "100",
                beforeIds: [],
                renameTemplate: "${code} ${titlezh}",
                folderTemplate: "${code} ${titlezh}",
                meta: { code: "SSIS-701", title: "日本語タイトル", titleZh: "已有中文标题" },
            });

            await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(translation.peekCached).not.toHaveBeenCalled();
            expect(translation.translate).not.toHaveBeenCalled();
            const ready = h.service.getJob(job.id);
            expect(ready?.folderTargetName).toBe("SSIS-701 已有中文标题");
            expect(ready?.plan?.renames?.[0]?.targetName).toBe("SSIS-701 已有中文标题.mp4");
        });

        it("skips translation when original title is already Chinese without kana", async () => {
            const translation = {
                peekCached: vi.fn(async () => "不应触发"),
                translate: vi.fn(async () => "不应触发"),
            };
            const h = createServiceHarness({
                serviceOptions: { translation },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tz-3", status: 2 }] })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") return { items: [{ folderId: "200", name: "SSIS-702", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        return { items: [{ fileId: "v-702", name: "SSIS-702.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                    }),
                },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-702",
                taskId: "tz-3",
                targetFolderId: "100",
                beforeIds: [],
                renameTemplate: "${code} ${titlezh}",
                folderTemplate: "${code} ${titlezh}",
                meta: { code: "SSIS-702", title: "中文原标题测试" },
            });

            await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(translation.peekCached).not.toHaveBeenCalled();
            expect(translation.translate).not.toHaveBeenCalled();
            const ready = h.service.getJob(job.id);
            expect(ready?.folderTargetName).toBe("SSIS-702 中文原标题测试");
            expect(ready?.plan?.renames?.[0]?.targetName).toBe("SSIS-702 中文原标题测试.mp4");
        });

        it("uses peekCached result without calling translate when cache hits", async () => {
            const translation = {
                peekCached: vi.fn(async () => "缓存命中的中文标题"),
                translate: vi.fn(async () => "不应走网络"),
            };
            const h = createServiceHarness({
                serviceOptions: { translation },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tz-4", status: 2 }] })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") return { items: [{ folderId: "200", name: "SSIS-703", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        return { items: [{ fileId: "v-703", name: "SSIS-703.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                    }),
                },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-703",
                taskId: "tz-4",
                targetFolderId: "100",
                beforeIds: [],
                renameTemplate: "${code} ${titlezh}",
                folderTemplate: "${code} ${titlezh}",
                meta: { code: "SSIS-703", title: "日本語のタイトル" },
            });

            await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(translation.peekCached).toHaveBeenCalledTimes(1);
            expect(translation.peekCached).toHaveBeenCalledWith(
                "日本語のタイトル",
                expect.objectContaining({ sourceLanguage: "ja", targetLanguage: "zh-CN", cacheAlias: "SSIS-703" }),
            );
            expect(translation.translate).not.toHaveBeenCalled();
            const ready = h.service.getJob(job.id);
            expect(ready?.meta?.titleZh).toBe("缓存命中的中文标题");
            expect(ready?.folderTargetName).toBe("SSIS-703 缓存命中的中文标题");
            expect(ready?.plan?.renames?.[0]?.targetName).toBe("SSIS-703 缓存命中的中文标题.mp4");
        });

        it("translates on cache miss, persists meta.titleZh, and recomputes pendingTargetDirPath when pendingDirFromTemplate is true", async () => {
            let movedToDest = false;
            const ensuredPaths = [];
            const translation = {
                peekCached: vi.fn(async () => null),
                translate: vi.fn(async () => "补翻得到的中文标题"),
            };
            const h = createServiceHarness({
                serviceOptions: { translation },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tz-5", status: 2 }] })),
                    ensureFolderPath: vi.fn(async (_p, path) => {
                        ensuredPaths.push(path);
                        return { folderId: "950", path: `/${path.replace(/^\/+/, "")}`, created: true, exists: true };
                    }),
                    moveItems: vi.fn(async (_p, ids, targetId) => {
                        if (targetId === "950" && ids.includes("200")) movedToDest = true;
                        return { success: true, moved: ids.length };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: movedToDest ? [] : [{ folderId: "200", name: "SSIS-704", isFolder: true, size: 0 }],
                                nextOffset: 1,
                                hasMore: false,
                                total: movedToDest ? 0 : 1,
                            };
                        }
                        if (folderId === "950") {
                            return {
                                items: movedToDest ? [{ folderId: "200", name: "SSIS-704", isFolder: true, size: 0 }] : [],
                                nextOffset: 1,
                                hasMore: false,
                                total: movedToDest ? 1 : 0,
                            };
                        }
                        if (folderId === "200") {
                            return { items: [{ fileId: "v-704", name: "SSIS-704.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-704",
                taskId: "tz-5",
                targetFolderId: "100",
                pendingTargetDirPath: "片库/SSIS-704 日本語のタイトル",
                dirTemplate: "片库/${code} ${titlezh}",
                pendingDirFromTemplate: true,
                beforeIds: [],
                renameTemplate: "${code} ${titlezh}",
                folderTemplate: "${code} ${titlezh}",
                meta: { code: "SSIS-704", title: "日本語のタイトル" },
            });

            await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(translation.peekCached).toHaveBeenCalledTimes(1);
            expect(translation.translate).toHaveBeenCalledTimes(1);
            expect(ensuredPaths).toEqual(["片库/SSIS-704 补翻得到的中文标题"]);
            const ready = h.service.getJob(job.id);
            expect(ready?.meta?.titleZh).toBe("补翻得到的中文标题");
            expect(ready?.pendingTargetDirPath).toBe("");
            expect(ready?.folderTargetName).toBe("SSIS-704 补翻得到的中文标题");
            expect(ready?.plan?.renames?.[0]?.targetName).toBe("SSIS-704 补翻得到的中文标题.mp4");
        });

        it("never overwrites pendingTargetDirPath when pendingDirFromTemplate is false", async () => {
            let movedToDest = false;
            const ensuredPaths = [];
            const translation = {
                peekCached: vi.fn(async () => null),
                translate: vi.fn(async () => "译文标题"),
            };
            const h = createServiceHarness({
                serviceOptions: { translation },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tz-6", status: 2 }] })),
                    ensureFolderPath: vi.fn(async (_p, path) => {
                        ensuredPaths.push(path);
                        return { folderId: "951", path: `/${path.replace(/^\/+/, "")}`, created: true, exists: true };
                    }),
                    moveItems: vi.fn(async (_p, ids, targetId) => {
                        if (targetId === "951" && ids.includes("200")) movedToDest = true;
                        return { success: true, moved: ids.length };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: movedToDest ? [] : [{ folderId: "200", name: "SSIS-705", isFolder: true, size: 0 }],
                                nextOffset: 1,
                                hasMore: false,
                                total: movedToDest ? 0 : 1,
                            };
                        }
                        if (folderId === "951") {
                            return {
                                items: movedToDest ? [{ folderId: "200", name: "SSIS-705", isFolder: true, size: 0 }] : [],
                                nextOffset: 1,
                                hasMore: false,
                                total: movedToDest ? 1 : 0,
                            };
                        }
                        if (folderId === "200") {
                            return { items: [{ fileId: "v-705", name: "SSIS-705.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-705",
                taskId: "tz-6",
                targetFolderId: "100",
                pendingTargetDirPath: "演员目录/三上悠亚",
                dirTemplate: "片库/${code} ${titlezh}",
                pendingDirFromTemplate: false,
                beforeIds: [],
                renameTemplate: "${code} ${titlezh}",
                folderTemplate: "${code} ${titlezh}",
                meta: { code: "SSIS-705", title: "日本語のタイトル" },
            });

            await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(ensuredPaths).toEqual(["演员目录/三上悠亚"]);
            const ready = h.service.getJob(job.id);
            expect(ready?.meta?.titleZh).toBe("译文标题");
            expect(ready?.folderTargetName).toBe("SSIS-705 译文标题");
            expect(ready?.plan?.renames?.[0]?.targetName).toBe("SSIS-705 译文标题.mp4");
        });

        it("falls back silently to original title without leaking timers or secrets on translation timeout or error", async () => {
            const activeTimers = new Set();
            const trackedTimers = {
                setTimeout: (fn, ms) => {
                    const id = globalThis.setTimeout(() => {
                        activeTimers.delete(id);
                        fn();
                    }, Math.min(ms, 20));
                    activeTimers.add(id);
                    return id;
                },
                clearTimeout: (id) => {
                    activeTimers.delete(id);
                    globalThis.clearTimeout(id);
                },
                setInterval: (fn, ms) => globalThis.setInterval(fn, Math.min(ms, 20)),
                clearInterval: (id) => globalThis.clearInterval(id),
            };
            const warnLogs = [];
            const logger = { warn: vi.fn((...args) => warnLogs.push(args)) };

            // 1. Timeout path
            let childScopeOnTimeout = null;
            const hTimeout = createServiceHarness({
                timers: trackedTimers,
                serviceOptions: {
                    logger,
                    titleZhTimeoutMs: 15,
                    translation: {
                        peekCached: vi.fn(async () => null),
                        translate: vi.fn((_text, opts) => {
                            childScopeOnTimeout = opts.scope;
                            return new Promise(() => {});
                        }),
                    },
                },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tz-7", status: 2 }] })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") return { items: [{ folderId: "200", name: "SSIS-706", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        return { items: [{ fileId: "v-706", name: "SSIS-706.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                    }),
                },
            });
            activeServices.push(hTimeout.service);

            const jTimeout = await hTimeout.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-706",
                taskId: "tz-7",
                targetFolderId: "100",
                beforeIds: [],
                renameTemplate: "${code} ${titlezh}",
                folderTemplate: "${code} ${titlezh}",
                meta: { code: "SSIS-706", title: "日本語の原題" },
            });

            await waitUntil(() => hTimeout.service.getJob(jTimeout.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(childScopeOnTimeout?.disposed).toBe(true);
            expect(activeTimers.size).toBe(0);
            const timeoutReady = hTimeout.service.getJob(jTimeout.id);
            expect(timeoutReady?.meta?.titleZh).toBeUndefined();
            expect(timeoutReady?.folderTargetName).toBe("SSIS-706 日本語の原題");
            expect(timeoutReady?.plan?.renames?.[0]?.targetName).toBe("SSIS-706 日本語の原題.mp4");

            // 2. Error path with sensitive query/token in error message
            const hError = createServiceHarness({
                timers: trackedTimers,
                serviceOptions: {
                    logger,
                    titleZhTimeoutMs: 500,
                    translation: {
                        peekCached: vi.fn(async () => null),
                        translate: vi.fn(async () => {
                            throw new Error("https://api.example.com/v1?token=SECRET_XYZ Bearer SECRET_BEARER");
                        }),
                    },
                },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tz-8", status: 2 }] })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") return { items: [{ folderId: "200", name: "SSIS-707", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        return { items: [{ fileId: "v-707", name: "SSIS-707.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                    }),
                },
            });
            activeServices.push(hError.service);

            const jError = await hError.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-707",
                taskId: "tz-8",
                targetFolderId: "100",
                beforeIds: [],
                renameTemplate: "${code} ${titlezh}",
                meta: { code: "SSIS-707", title: "日本語のエラー原題" },
            });

            await waitUntil(() => hError.service.getJob(jError.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(activeTimers.size).toBe(0);
            const errorReady = hError.service.getJob(jError.id);
            expect(errorReady?.plan?.renames?.[0]?.targetName).toBe("SSIS-707 日本語のエラー原題.mp4");
            const serializedLogs = JSON.stringify(warnLogs);
            expect(serializedLogs).not.toContain("SECRET_XYZ");
            expect(serializedLogs).not.toContain("SECRET_BEARER");
        });

        it("disposes child translate scope when parent scope is cancelled mid-flight", async () => {
            let capturedChildScope = null;
            let resolveStarted;
            const translateStarted = new Promise((resolve) => { resolveStarted = resolve; });
            let abortObserved = false;
            const h = createServiceHarness({
                serviceOptions: {
                    titleZhTimeoutMs: 5000,
                    translation: {
                        peekCached: vi.fn(async () => null),
                        translate: vi.fn((_text, opts) => {
                            capturedChildScope = opts.scope;
                            resolveStarted();
                            return new Promise((_resolve, reject) => {
                                opts.scope.signal.addEventListener("abort", () => {
                                    abortObserved = true;
                                    reject(Object.assign(new Error("aborted"), { name: "AbortError", code: "ABORTED" }));
                                }, { once: true });
                            });
                        }),
                    },
                },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tz-9", status: 2 }] })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") return { items: [{ folderId: "200", name: "SSIS-708", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        return { items: [{ fileId: "v-708", name: "SSIS-708.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                    }),
                },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-708",
                taskId: "tz-9",
                targetFolderId: "100",
                beforeIds: [],
                renameTemplate: "${code} ${titlezh}",
                meta: { code: "SSIS-708", title: "日本語タイトル" },
            });

            await translateStarted;
            expect(capturedChildScope).toBeTruthy();
            expect(capturedChildScope.disposed).toBe(false);

            const parentScope = h.service.runnerScope;
            expect(capturedChildScope).not.toBe(parentScope);

            h.service.dispose();
            expect(parentScope?.disposed).toBe(true);
            expect(capturedChildScope.disposed).toBe(true);
            expect(capturedChildScope.signal.aborted).toBe(true);
            expect(abortObserved).toBe(true);
            expect(h.service.getJob(job.id)?.meta?.titleZh).toBeUndefined();
        });

        it("preserves backward compatibility for legacy jobs without dirTemplate/pendingDirFromTemplate and supports rescanJob", async () => {
            const storage = createMemoryStorage({
                [ONE115_ORGANIZE_JOBS_KEY]: {
                    version: ONE115_ORGANIZE_SCHEMA_VERSION,
                    updatedAt: 100_000,
                    jobs: [{
                        id: "legacy-tz",
                        accountId: "acc-1",
                        carNum: "SSIS-709",
                        targetFolderId: "100",
                        kind: "folder",
                        resultFolderId: "200",
                        resultFolderName: "SSIS-709",
                        status: ONE115_ORGANIZE_JOB_STATUS.PlanReady,
                        renameTemplate: "${code} ${titlezh}",
                        meta: { code: "SSIS-709", title: "日本語タイトル" },
                    }],
                },
            });
            const translation = {
                peekCached: vi.fn(async () => "重扫补翻标题"),
                translate: vi.fn(async () => "不应请求"),
            };
            const h = createServiceHarness({
                storage,
                serviceOptions: { translation },
                offline: {
                    listDirectory: vi.fn(async () => ({
                        items: [{ fileId: "v-709", name: "SSIS-709.mp4", size: 2_000_000_000, isFolder: false }],
                        nextOffset: 1,
                        hasMore: false,
                        total: 1,
                    })),
                },
            });
            activeServices.push(h.service);

            const initial = h.service.getJob("legacy-tz");
            expect(initial?.dirTemplate).toBe("");
            expect(initial?.pendingDirFromTemplate).toBe(false);

            const rescanned = await h.service.rescanJob("legacy-tz");
            expect(translation.peekCached).toHaveBeenCalledTimes(1);
            expect(translation.translate).not.toHaveBeenCalled();
            expect(rescanned?.meta?.titleZh).toBe("重扫补翻标题");
            expect(rescanned?.plan?.renames?.[0]?.targetName).toBe("SSIS-709 重扫补翻标题.mp4");
        });

        it("stays backward-compatible when translation option is omitted", async () => {
            let movedToDest = false;
            const ensuredPaths = [];
            const h = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tz-10", status: 2 }] })),
                    ensureFolderPath: vi.fn(async (_p, path) => {
                        ensuredPaths.push(path);
                        return { folderId: "952", path: `/${path.replace(/^\/+/, "")}`, created: true, exists: true };
                    }),
                    moveItems: vi.fn(async (_p, ids, targetId) => {
                        if (targetId === "952" && ids.includes("200")) movedToDest = true;
                        return { success: true, moved: ids.length };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: movedToDest ? [] : [{ folderId: "200", name: "SSIS-710", isFolder: true, size: 0 }],
                                nextOffset: 1,
                                hasMore: false,
                                total: movedToDest ? 0 : 1,
                            };
                        }
                        if (folderId === "952") {
                            return {
                                items: movedToDest ? [{ folderId: "200", name: "SSIS-710", isFolder: true, size: 0 }] : [],
                                nextOffset: 1,
                                hasMore: false,
                                total: movedToDest ? 1 : 0,
                            };
                        }
                        if (folderId === "200") {
                            return { items: [{ fileId: "v-710", name: "SSIS-710.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-710",
                taskId: "tz-10",
                targetFolderId: "100",
                pendingTargetDirPath: "片库/SSIS-710 日本語タイトル",
                dirTemplate: "片库/${code} ${titlezh}",
                pendingDirFromTemplate: true,
                beforeIds: [],
                renameTemplate: "${code} ${titlezh}",
                folderTemplate: "${code} ${titlezh}",
                meta: { code: "SSIS-710", title: "日本語タイトル" },
            });

            await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(ensuredPaths).toEqual(["片库/SSIS-710 日本語タイトル"]);
            const ready = h.service.getJob(job.id);
            expect(ready?.meta?.titleZh).toBeUndefined();
            expect(ready?.folderTargetName).toBe("SSIS-710 日本語タイトル");
            expect(ready?.plan?.renames?.[0]?.targetName).toBe("SSIS-710 日本語タイトル.mp4");
        });

        it("triggers translation from global settings template even when job.meta.titleZh is whitespace-only", async () => {
            const translation = {
                peekCached: vi.fn(async () => "全局模板补翻标题"),
                translate: vi.fn(async () => "不应请求"),
            };
            const h = createServiceHarness({
                settings: {
                    snapshot: () => ({
                        enable115OfflineAutoOrganize: false,
                        enable115OfflineFlatten: false,
                        oneOneFiveOfflineMinSizeMb: 150,
                        oneOneFiveRenameTemplate: "${code} ${titlezh}",
                        oneOneFiveOfflineFolderTemplate: "${code}",
                    }),
                },
                serviceOptions: { translation },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tz-11", status: 2 }] })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") return { items: [{ folderId: "200", name: "SSIS-711", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        return { items: [{ fileId: "v-711", name: "SSIS-711.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                    }),
                },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-711",
                taskId: "tz-11",
                targetFolderId: "100",
                beforeIds: [],
                meta: { code: "SSIS-711", title: "日本語のタイトル", titleZh: "   " },
            });

            await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(translation.peekCached).toHaveBeenCalledTimes(1);
            expect(translation.translate).not.toHaveBeenCalled();
            const ready = h.service.getJob(job.id);
            expect(ready?.meta?.titleZh).toBe("全局模板补翻标题");
            expect(ready?.plan?.renames?.[0]?.targetName).toBe("SSIS-711 全局模板补翻标题.mp4");
        });

        it("keeps pendingTargetDirPath untouched when pendingDirFromTemplate is true but dirTemplate omits ${titlezh}", async () => {
            let movedToDest = false;
            const ensuredPaths = [];
            const translation = {
                peekCached: vi.fn(async () => null),
                translate: vi.fn(async () => "不改目录的译文"),
            };
            const h = createServiceHarness({
                serviceOptions: { translation },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tz-12", status: 2 }] })),
                    ensureFolderPath: vi.fn(async (_p, path) => {
                        ensuredPaths.push(path);
                        return { folderId: "953", path: `/${path.replace(/^\/+/, "")}`, created: true, exists: true };
                    }),
                    moveItems: vi.fn(async (_p, ids, targetId) => {
                        if (targetId === "953" && ids.includes("200")) movedToDest = true;
                        return { success: true, moved: ids.length };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: movedToDest ? [] : [{ folderId: "200", name: "SSIS-712", isFolder: true, size: 0 }],
                                nextOffset: 1,
                                hasMore: false,
                                total: movedToDest ? 0 : 1,
                            };
                        }
                        if (folderId === "953") {
                            return {
                                items: movedToDest ? [{ folderId: "200", name: "SSIS-712", isFolder: true, size: 0 }] : [],
                                nextOffset: 1,
                                hasMore: false,
                                total: movedToDest ? 1 : 0,
                            };
                        }
                        if (folderId === "200") {
                            return { items: [{ fileId: "v-712", name: "SSIS-712.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-712",
                taskId: "tz-12",
                targetFolderId: "100",
                pendingTargetDirPath: "片库/桥本有菜",
                dirTemplate: "片库/${actor}",
                pendingDirFromTemplate: true,
                beforeIds: [],
                renameTemplate: "${code} ${titlezh}",
                folderTemplate: "${code}",
                meta: { code: "SSIS-712", actor: "桥本有菜", title: "日本語のタイトル" },
            });

            await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(ensuredPaths).toEqual(["片库/桥本有菜"]);
            const ready = h.service.getJob(job.id);
            expect(ready?.meta?.titleZh).toBe("不改目录的译文");
            expect(ready?.plan?.renames?.[0]?.targetName).toBe("SSIS-712 不改目录的译文.mp4");
        });

        it("runs ensureJobTitleZh before relocatePendingTarget so flat deferred folder creation uses translated titleZh", async () => {
            let fileLocation = "100";
            const ensuredPaths = [];
            const callOrder = [];
            const translation = {
                peekCached: vi.fn(async () => {
                    callOrder.push("peekCached");
                    return null;
                }),
                translate: vi.fn(async () => {
                    callOrder.push("translate");
                    return "扁平延迟建夹中文标题";
                }),
            };
            const h = createServiceHarness({
                serviceOptions: { translation },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tz-13", status: 2 }] })),
                    ensureFolderPath: vi.fn(async (_p, path) => {
                        callOrder.push(`ensureFolderPath:${path}`);
                        ensuredPaths.push(path);
                        if (path === "片库/扁平延迟建夹中文标题") {
                            return { folderId: "960", path: `/${path}`, created: true, exists: true };
                        }
                        return { folderId: "961", path: `/${path.replace(/^\/+/, "")}`, created: true, exists: true };
                    }),
                    moveItems: vi.fn(async (_p, ids, targetId) => {
                        if (targetId === "961" && ids.includes("f-713")) fileLocation = "961";
                        return { success: true, moved: ids.length };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: fileLocation === "100" ? [{ fileId: "f-713", name: "SSIS-713.mp4", size: 2_000_000_000, isFolder: false }] : [],
                                nextOffset: 1,
                                hasMore: false,
                                total: fileLocation === "100" ? 1 : 0,
                            };
                        }
                        if (folderId === "961") {
                            return {
                                items: fileLocation === "961" ? [{ fileId: "f-713", name: "SSIS-713.mp4", size: 2_000_000_000, isFolder: false }] : [],
                                nextOffset: 1,
                                hasMore: false,
                                total: fileLocation === "961" ? 1 : 0,
                            };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-713",
                taskId: "tz-13",
                targetFolderId: "100",
                pendingTargetDirPath: "片库/日本語タイトル",
                dirTemplate: "片库/${titlezh}",
                pendingDirFromTemplate: true,
                beforeIds: [],
                renameTemplate: "${code} ${titlezh}",
                folderTemplate: "${code} ${titlezh}",
                meta: { code: "SSIS-713", title: "日本語タイトル" },
            });

            await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(callOrder.indexOf("translate")).toBeLessThan(callOrder.indexOf("ensureFolderPath:片库/扁平延迟建夹中文标题"));
            expect(ensuredPaths).toEqual([
                "片库/扁平延迟建夹中文标题",
                "/片库/扁平延迟建夹中文标题/SSIS-713 扁平延迟建夹中文标题",
            ]);
            const ready = h.service.getJob(job.id);
            expect(ready?.kind).toBe("folder");
            expect(ready?.resultFolderId).toBe("961");
            expect(ready?.resultFolderName).toBe("SSIS-713 扁平延迟建夹中文标题");
            expect(ready?.plan?.renames?.[0]?.targetName).toBe("SSIS-713 扁平延迟建夹中文标题.mp4");
        });

        it("falls back cleanly on blank translation and completes pending relocate on timeout without disposing parent scope", async () => {
            const activeTimers = new Set();
            const trackedTimers = {
                setTimeout: (fn, ms) => {
                    const id = globalThis.setTimeout(() => {
                        activeTimers.delete(id);
                        fn();
                    }, Math.min(ms, 20));
                    activeTimers.add(id);
                    return id;
                },
                clearTimeout: (id) => {
                    activeTimers.delete(id);
                    globalThis.clearTimeout(id);
                },
                setInterval: (fn, ms) => globalThis.setInterval(fn, Math.min(ms, 20)),
                clearInterval: (id) => globalThis.clearInterval(id),
            };

            // 1. Blank translation result
            const hBlank = createServiceHarness({
                timers: trackedTimers,
                serviceOptions: {
                    translation: {
                        peekCached: vi.fn(async () => null),
                        translate: vi.fn(async () => "   \n  "),
                    },
                },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tz-14", status: 2 }] })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") return { items: [{ folderId: "200", name: "SSIS-714", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        return { items: [{ fileId: "v-714", name: "SSIS-714.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                    }),
                },
            });
            activeServices.push(hBlank.service);

            const jBlank = await hBlank.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-714",
                taskId: "tz-14",
                targetFolderId: "100",
                beforeIds: [],
                renameTemplate: "${code} ${titlezh}",
                meta: { code: "SSIS-714", title: "日本語の空白戻り" },
            });

            await waitUntil(() => hBlank.service.getJob(jBlank.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(hBlank.service.getJob(jBlank.id)?.meta?.titleZh).toBeUndefined();
            expect(hBlank.service.getJob(jBlank.id)?.plan?.renames?.[0]?.targetName).toBe("SSIS-714 日本語の空白戻り.mp4");

            // 2. Timeout with pendingTargetDirPath: parent scope remains active and relocate still lands
            let movedToDest = false;
            const ensuredPaths = [];
            let childScope = null;
            let parentScopeDuringRelocate = null;
            const hTimeoutRelocate = createServiceHarness({
                timers: trackedTimers,
                serviceOptions: {
                    titleZhTimeoutMs: 15,
                    translation: {
                        peekCached: vi.fn(async () => null),
                        translate: vi.fn((_text, opts) => {
                            childScope = opts.scope;
                            return new Promise(() => {});
                        }),
                    },
                },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tz-15", status: 2 }] })),
                    ensureFolderPath: vi.fn(async (_p, path) => {
                        parentScopeDuringRelocate = hTimeoutRelocate.service.runnerScope;
                        ensuredPaths.push(path);
                        return { folderId: "970", path: `/${path.replace(/^\/+/, "")}`, created: true, exists: true };
                    }),
                    moveItems: vi.fn(async (_p, ids, targetId) => {
                        if (targetId === "970" && ids.includes("200")) movedToDest = true;
                        return { success: true, moved: ids.length };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: movedToDest ? [] : [{ folderId: "200", name: "SSIS-715", isFolder: true, size: 0 }],
                                nextOffset: 1,
                                hasMore: false,
                                total: movedToDest ? 0 : 1,
                            };
                        }
                        if (folderId === "970") {
                            return {
                                items: movedToDest ? [{ folderId: "200", name: "SSIS-715", isFolder: true, size: 0 }] : [],
                                nextOffset: 1,
                                hasMore: false,
                                total: movedToDest ? 1 : 0,
                            };
                        }
                        if (folderId === "200") {
                            return { items: [{ fileId: "v-715", name: "SSIS-715.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(hTimeoutRelocate.service);

            const jTimeoutRelocate = await hTimeoutRelocate.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-715",
                taskId: "tz-15",
                targetFolderId: "100",
                pendingTargetDirPath: "片库/SSIS-715 日本語の原題",
                dirTemplate: "片库/${code} ${titlezh}",
                pendingDirFromTemplate: true,
                beforeIds: [],
                renameTemplate: "${code} ${titlezh}",
                folderTemplate: "${code} ${titlezh}",
                meta: { code: "SSIS-715", title: "日本語の原題" },
            });

            await waitUntil(() => hTimeoutRelocate.service.getJob(jTimeoutRelocate.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(childScope?.disposed).toBe(true);
            expect(parentScopeDuringRelocate).toBeTruthy();
            expect(parentScopeDuringRelocate).not.toBe(childScope);
            expect(activeTimers.size).toBe(0);
            expect(ensuredPaths).toEqual(["片库/SSIS-715 日本語の原題"]);
            const ready = hTimeoutRelocate.service.getJob(jTimeoutRelocate.id);
            expect(ready?.pendingTargetDirPath).toBe("");
            expect(ready?.folderTargetName).toBe("SSIS-715 日本語の原題");
            expect(ready?.plan?.renames?.[0]?.targetName).toBe("SSIS-715 日本語の原題.mp4");
        });
    });

    describe("PR 2.5-R2 C2.5.R13: FIFO scheduling, safe claiming, flat-bundle, FC2 outer folder & manual target API", () => {
        it("persists extended job fields with schema version 1, strips credentials, and caps ambiguousCandidates at 50", async () => {
            const storage = createMemoryStorage();
            const h = createServiceHarness({ storage, locks: null });
            activeServices.push(h.service);

            const tooManyCandidates = Array.from({ length: 65 }, (_, index) => ({
                id: `cand-${index + 1}`,
                name: `item-${index + 1}.mp4`,
                isFolder: false,
                size: 1000 + index,
                isNew: index % 2 === 0,
                hint: "misc",
                cookie: "secret-cookie",
                pickCode: "secret-pc",
                nested: { token: "secret-tok" },
            }));

            storage.setValue(ONE115_ORGANIZE_JOBS_KEY, {
                version: ONE115_ORGANIZE_SCHEMA_VERSION,
                updatedAt: 1000,
                jobs: [{
                    id: "legacy-ext-1",
                    accountId: "acc-1",
                    carNum: "SSIS-800",
                    taskName: "SSIS-800-Task",
                    beforeSnapshotTruncated: true,
                    beforeSnapshotFailed: false,
                    kind: "flat-bundle",
                    bundleItemIds: ["b1", "b2", "b1"],
                    ambiguousCandidates: tooManyCandidates,
                    status: ONE115_ORGANIZE_JOB_STATUS.Blocked,
                    blockReason: "ambiguous",
                }],
            });

            const loaded = h.service.getJob("legacy-ext-1");
            expect(loaded?.taskName).toBe("SSIS-800-Task");
            expect(loaded?.beforeSnapshotTruncated).toBe(true);
            expect(loaded?.beforeSnapshotFailed).toBe(false);
            expect(loaded?.kind).toBe("flat-bundle");
            expect(loaded?.bundleItemIds).toEqual(["b1", "b2"]);
            expect(loaded?.ambiguousCandidates).toHaveLength(50);
            expect(JSON.stringify(loaded?.ambiguousCandidates)).not.toContain("secret-");

            const enqueued = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-801",
                taskName: "SSIS-801-Raw",
                beforeSnapshotTruncated: true,
                beforeSnapshotFailed: true,
                targetFolderId: "100",
                beforeIds: [],
            });
            expect(enqueued.taskName).toBe("SSIS-801-Raw");
            expect(enqueued.beforeSnapshotTruncated).toBe(true);
            expect(enqueued.beforeSnapshotFailed).toBe(true);
            expect(enqueued.bundleItemIds).toEqual([]);
            expect(enqueued.ambiguousCandidates).toEqual([]);
        });

        it("enqueues jobs in FIFO order and prioritizes ready cloud tasks over slower in-progress head tasks across paged listTasks", async () => {
            const storage = createMemoryStorage();
            const hSeed = createServiceHarness({ storage, locks: null });
            activeServices.push(hSeed.service);
            await hSeed.service.enqueue({ accountId: "acc-1", carNum: "SSIS-810", taskId: "t-slow", targetFolderId: "100" });
            await hSeed.service.enqueue({ accountId: "acc-1", carNum: "SSIS-811", taskId: "t-fast", targetFolderId: "100" });
            expect(hSeed.service.getJobs({ accountId: "acc-1" }).map((j) => j.carNum)).toEqual(["SSIS-810", "SSIS-811"]);

            let slowReady = false;
            const listTaskPages = [];
            const completionOrder = [];
            const h = createServiceHarness({
                pollBackoffMs: [30, 30],
                offline: {
                    listTasks: vi.fn(async (_p, opts) => {
                        const page = opts?.page ?? 1;
                        listTaskPages.push(page);
                        if (page === 1) {
                            return {
                                page: 1,
                                total: 2,
                                items: [{ id: "t-slow", name: "SSIS-810-slow", status: slowReady ? "完成" : "下载中" }],
                            };
                        }
                        if (page === 2) {
                            return {
                                page: 2,
                                total: 2,
                                items: [{ id: "t-fast", name: "SSIS-811-fast", status: "完成" }],
                            };
                        }
                        return { page, total: 2, items: [] };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: [
                                    { folderId: "211", name: "raw-ssis-811", isFolder: true, size: 0 },
                                    ...(slowReady ? [{ folderId: "210", name: "raw-ssis-810", isFolder: true, size: 0 }] : []),
                                ],
                                nextOffset: 2,
                                hasMore: false,
                                total: 2,
                            };
                        }
                        if (folderId === "211") {
                            return { items: [{ fileId: "f-811", name: "SSIS-811.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        if (folderId === "210") {
                            return { items: [{ fileId: "f-810", name: "SSIS-810.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
                onMovieMutated: vi.fn((info) => {
                    completionOrder.push(info.carNum);
                }),
            });
            activeServices.push(h.service);

            const jSlow = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-810",
                taskId: "t-slow",
                taskName: "raw-ssis-810",
                targetFolderId: "100",
                beforeIds: [],
                autoOrganize: true,
            });
            const jFast = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-811",
                taskId: "t-fast",
                taskName: "raw-ssis-811",
                targetFolderId: "100",
                beforeIds: [],
                autoOrganize: true,
            });

            await waitUntil(() => h.service.getJob(jFast.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Done);
            expect(h.service.getJob(jFast.id)?.taskName).toBe("SSIS-811-fast");
            expect(h.service.getJob(jSlow.id)?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Polling);
            expect(h.service.getJob(jSlow.id)?.taskName).toBe("SSIS-810-slow");
            expect(listTaskPages).toContain(2);

            slowReady = true;
            await waitUntil(() => h.service.getJob(jSlow.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Done);
            expect(completionOrder[0]).toBe("SSIS-811");
            expect(completionOrder[1]).toBe("SSIS-810");
        });

        it("prevents premature polling exit when !matchedTask but an active sibling exists in the same targetFolderId", async () => {
            let job2Finished = false;
            const h = createServiceHarness({
                pollBackoffMs: [5, 5],
                offline: {
                    listTasks: vi.fn(async () => ({
                        page: 1,
                        total: 1,
                        items: [{ id: "t-other", name: "SSIS-821", status: job2Finished ? "完成" : "下载中" }],
                    })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: [
                                    { folderId: "221", name: "SSIS-821", isFolder: true, size: 0 },
                                    ...(job2Finished ? [{ folderId: "220", name: "SSIS-820", isFolder: true, size: 0 }] : []),
                                ],
                                nextOffset: 2,
                                hasMore: false,
                                total: 2,
                            };
                        }
                        if (folderId === "221") {
                            return { items: [{ fileId: "f-821", name: "SSIS-821.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        if (folderId === "220") {
                            return { items: [{ fileId: "f-820", name: "SSIS-820.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(h.service);

            // j1 is not yet listed in listTasks, while j2 is Polling in the same folder and already dropped SSIS-821 folder.
            const j1 = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-820",
                taskId: "t-missing",
                targetFolderId: "100",
                beforeIds: [],
            });
            const j2 = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-821",
                taskId: "t-other",
                targetFolderId: "100",
                beforeIds: [],
            });

            // Wait one polling cycle; j1 must stay Polling (must NOT exit early on SSIS-821 folder).
            await new Promise((r) => globalThis.setTimeout(r, 30));
            expect(h.service.getJob(j1.id)?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Polling);

            job2Finished = true;
            await waitUntil(() => (
                h.service.getJob(j1.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady
                && h.service.getJob(j2.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady
            ));
            expect(h.service.getJob(j1.id)?.resultFolderId).toBe("220");
            expect(h.service.getJob(j2.id)?.resultFolderId).toBe("221");
        });

        it("blocks with before-snapshot-truncated and stores ambiguousCandidates with isNew false when before snapshot is truncated", async () => {
            const h = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({
                        page: 1,
                        total: 1,
                        items: [{ id: "t-trunc", name: "SSIS-830", status: "完成" }],
                    })),
                    listDirectory: vi.fn(async () => ({
                        items: [
                            { folderId: "230", name: "SSIS-830", isFolder: true, size: 0 },
                            { folderId: "231", name: "OLD-999", isFolder: true, size: 0 },
                        ],
                        nextOffset: 2,
                        hasMore: false,
                        total: 2,
                    })),
                },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-830",
                taskId: "t-trunc",
                targetFolderId: "100",
                beforeIds: [],
                beforeSnapshotTruncated: true,
            });

            await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Blocked);
            const blocked = h.service.getJob(job.id);
            expect(blocked?.blockReason).toBe("before-snapshot-truncated");
            expect(blocked?.errorMessage).toBe("目录条目过多导致提交前快照截断，请手动确认目标目录或文件");
            expect(blocked?.ambiguousCandidates).toEqual([
                expect.objectContaining({ id: "230", name: "SSIS-830", isFolder: true, hint: "match-folder", isNew: false }),
                expect.objectContaining({ id: "231", name: "OLD-999", isFolder: true, hint: "other-code", isNew: false }),
            ]);
        });

        it("claims concurrent flat single files and 6-digit uncensored alias folders in the same targetFolderId without false ambiguous", async () => {
            // 1. Concurrent flat single files (112726-001 & 052226-001)
            const rootItems = [
                { fileId: "old-0", name: "existing.mp4", isFolder: false, size: 1_000_000_000 },
                { fileId: "f1", name: "112726-001.mp4", isFolder: false, size: 2_000_000_000 },
                { fileId: "f2", name: "052226-001.mp4", isFolder: false, size: 2_000_000_000 },
            ];
            const folderContents = new Map();
            let folderSeq = 500;
            const hFlat = createServiceHarness({
                settings: {
                    snapshot: () => ({
                        enable115OfflineAutoOrganize: true,
                        enable115OfflineFlatten: false,
                        oneOneFiveOfflineMinSizeMb: 150,
                        oneOneFiveOfflineFolderTemplate: "${code}${suffix}",
                        oneOneFiveRenameTemplate: "${code}${suffix}",
                    }),
                },
                offline: {
                    listTasks: vi.fn(async () => ({
                        page: 1,
                        total: 2,
                        items: [{ id: "h1", status: "完成" }, { id: "h2", status: "完成" }],
                    })),
                    ensureFolderPath: vi.fn(async (_p, path) => {
                        const fid = String(++folderSeq);
                        const name = path.split("/").filter(Boolean).pop() || path;
                        rootItems.push({ folderId: fid, name, isFolder: true, size: 0 });
                        folderContents.set(fid, []);
                        return { folderId: fid, path, created: true, exists: true };
                    }),
                    moveItems: vi.fn(async (_p, ids, targetId) => {
                        const moved = [];
                        for (let i = rootItems.length - 1; i >= 0; i--) {
                            if (ids.includes(rootItems[i].fileId)) {
                                moved.push(...rootItems.splice(i, 1));
                            }
                        }
                        const dest = folderContents.get(targetId) || [];
                        dest.push(...moved);
                        folderContents.set(targetId, dest);
                        return { success: true, moved: moved.length };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return { items: [...rootItems], nextOffset: rootItems.length, hasMore: false, total: rootItems.length, path: "/云下载" };
                        }
                        const sub = folderContents.get(folderId) || [];
                        return { items: [...sub], nextOffset: sub.length, hasMore: false, total: sub.length };
                    }),
                },
            });
            activeServices.push(hFlat.service);

            const j1 = await hFlat.service.enqueue({
                accountId: "acc-1",
                carNum: "112726-001",
                taskId: "h1",
                targetFolderId: "100",
                targetFolderPath: "/云下载",
                beforeIds: ["old-0"],
                meta: { code: "112726-001" },
            });
            const j2 = await hFlat.service.enqueue({
                accountId: "acc-1",
                carNum: "052226-001",
                taskId: "h2",
                targetFolderId: "100",
                targetFolderPath: "/云下载",
                beforeIds: ["old-0"],
                meta: { code: "052226-001" },
            });

            await waitUntil(() => (
                hFlat.service.getJob(j1.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Done
                && hFlat.service.getJob(j2.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Done
            ));
            expect(hFlat.service.getJob(j1.id)?.resultFolderName).toBe("112726-001");
            expect(hFlat.service.getJob(j2.id)?.resultFolderName).toBe("052226-001");

            // 2. Concurrent 6-digit uncensored alias folders (caribbeancom-112726-001 & 1pondo-052226_001)
            const hFolders = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({
                        page: 1,
                        total: 2,
                        items: [{ id: "f-h1", status: "完成" }, { id: "f-h2", status: "完成" }],
                    })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: [
                                    { folderId: "d1", name: "caribbeancom-112726-001", isFolder: true, size: 0 },
                                    { folderId: "d2", name: "1pondo-052226_001", isFolder: true, size: 0 },
                                ],
                                nextOffset: 2,
                                hasMore: false,
                                total: 2,
                            };
                        }
                        if (folderId === "d1") return { items: [{ fileId: "v1", name: "112726-001.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                        if (folderId === "d2") return { items: [{ fileId: "v2", name: "052226_001.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(hFolders.service);

            const jf1 = await hFolders.service.enqueue({ accountId: "acc-1", carNum: "112726-001", taskId: "f-h1", targetFolderId: "100", beforeIds: [] });
            const jf2 = await hFolders.service.enqueue({ accountId: "acc-1", carNum: "052226-001", taskId: "f-h2", targetFolderId: "100", beforeIds: [] });
            await waitUntil(() => (
                hFolders.service.getJob(jf1.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady
                && hFolders.service.getJob(jf2.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady
            ));
            expect(hFolders.service.getJob(jf1.id)?.resultFolderId).toBe("d1");
            expect(hFolders.service.getJob(jf2.id)?.resultFolderId).toBe("d2");
        });

        it("bundles single-job flat multi-file torrents via tryFoldFlatBundle when flatten=false, and supports in-place flat-bundle cleanup/rename when flatten=true", async () => {
            // Case A: fold flat-bundle into new work folder
            let bundleItems = [
                { fileId: "old-0", name: "unrelated.mp4", isFolder: false, size: 1_000_000_000 },
                { fileId: "b-vid", name: "112726-001.mp4", isFolder: false, size: 2_000_000_000 },
                { fileId: "b-img", name: "cover.jpg", isFolder: false, size: 200_000 },
                { fileId: "b-txt", name: "最新地址.txt", isFolder: false, size: 120 },
            ];
            let foldedItems = [];
            const hFold = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tb-1", status: 2 }] })),
                    ensureFolderPath: vi.fn(async (_p, path) => ({ folderId: "950", path, created: true, exists: true })),
                    moveItems: vi.fn(async (_p, ids, targetId) => {
                        if (targetId === "950") {
                            for (const id of ids) {
                                const idx = bundleItems.findIndex((item) => item.fileId === id);
                                if (idx >= 0) foldedItems.push(...bundleItems.splice(idx, 1));
                            }
                        }
                        return { success: true, moved: ids.length };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") return { items: [...bundleItems], nextOffset: bundleItems.length, hasMore: false, total: bundleItems.length, path: "/云下载" };
                        if (folderId === "950") return { items: [...foldedItems], nextOffset: foldedItems.length, hasMore: false, total: foldedItems.length, path: "/云下载/112726-001-Carib" };
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                    deleteFiles: vi.fn(async (_p, ids) => {
                        foldedItems = foldedItems.filter((item) => !ids.includes(item.fileId));
                        return { success: true, deleted: ids.length, batches: 1 };
                    }),
                },
            });
            activeServices.push(hFold.service);

            const jFold = await hFold.service.enqueue({
                accountId: "acc-1",
                carNum: "112726-001",
                taskId: "tb-1",
                targetFolderId: "100",
                targetFolderPath: "/云下载",
                beforeIds: ["old-0"],
                flatten: false,
                autoOrganize: true,
                folderTemplate: "${code}${suffix}",
                renameTemplate: "${code}${suffix}",
                meta: { code: "112726-001-Carib" },
            });
            await waitUntil(() => hFold.service.getJob(jFold.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Done);
            expect(hFold.service.getJob(jFold.id)?.kind).toBe("folder");
            expect(hFold.offline.moveItems).toHaveBeenCalledWith(
                "one115",
                expect.arrayContaining(["b-vid", "b-img", "b-txt"]),
                "950",
                expect.anything(),
            );
            expect(hFold.offline.deleteFiles).toHaveBeenCalledWith("one115", ["b-txt"], expect.anything());
            expect(bundleItems.map((i) => i.fileId)).toEqual(["old-0"]);

            // Case B: flatten=true keeps flat-bundle in place, only cleans/renames bundleItemIds, never touches old-0
            let flatRoot = [
                { fileId: "old-0", name: "最新地址.txt", isFolder: false, size: 100 },
                { fileId: "fb-vid", name: "ssis-840-C.mp4", isFolder: false, size: 2_000_000_000 },
                { fileId: "fb-junk", name: "扫码 下载.url", isFolder: false, size: 50 },
            ];
            const hFlatBundle = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tb-2", status: 2 }] })),
                    listDirectory: vi.fn(async () => ({ items: [...flatRoot], nextOffset: flatRoot.length, hasMore: false, total: flatRoot.length, path: "/云下载" })),
                    deleteFiles: vi.fn(async (_p, ids) => {
                        flatRoot = flatRoot.filter((item) => !ids.includes(item.fileId));
                        return { success: true, deleted: ids.length, batches: 1 };
                    }),
                },
            });
            activeServices.push(hFlatBundle.service);

            const jFlatBundle = await hFlatBundle.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-840",
                taskId: "tb-2",
                targetFolderId: "100",
                beforeIds: ["old-0"],
                flatten: true,
                autoOrganize: true,
                renameTemplate: "${code}${suffix}",
            });
            await waitUntil(() => hFlatBundle.service.getJob(jFlatBundle.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Done);
            const doneFlatBundle = hFlatBundle.service.getJob(jFlatBundle.id);
            expect(doneFlatBundle?.kind).toBe("flat-bundle");
            expect(hFlatBundle.offline.deleteFiles).toHaveBeenCalledWith("one115", ["fb-junk"], expect.anything());
            expect(hFlatBundle.offline.renameFile).toHaveBeenCalledWith("one115", "fb-vid", "SSIS-840-C.mp4", expect.anything());
            expect(hFlatBundle.offline.moveItems).not.toHaveBeenCalled();
            expect(flatRoot.some((i) => i.fileId === "old-0")).toBe(true);
        });

        it("blocks with ambiguous when concurrent siblings exist alongside unattributed nameless misc files", async () => {
            const h = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({
                        page: 1,
                        total: 2,
                        items: [
                            { id: "c1", status: "完成" },
                            { id: "c2", status: "下载中" },
                        ],
                    })),
                    listDirectory: vi.fn(async () => ({
                        items: [
                            { fileId: "f1", name: "SSIS-850.mp4", isFolder: false, size: 2_000_000_000 },
                            { fileId: "u1", name: "最新地址.txt", isFolder: false, size: 100 },
                        ],
                        nextOffset: 2,
                        hasMore: false,
                        total: 2,
                    })),
                },
            });
            activeServices.push(h.service);

            const j1 = await h.service.enqueue({ accountId: "acc-1", carNum: "SSIS-850", taskId: "c1", targetFolderId: "100", beforeIds: [] });
            await h.service.enqueue({ accountId: "acc-1", carNum: "SSIS-851", taskId: "c2", targetFolderId: "100", beforeIds: [] });

            await waitUntil(() => h.service.getJob(j1.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Blocked);
            const blocked = h.service.getJob(j1.id);
            expect(blocked?.blockReason).toBe("ambiguous");
            expect(blocked?.ambiguousCandidates).toEqual(expect.arrayContaining([
                expect.objectContaining({ id: "f1", hint: "match-file", isNew: true }),
                expect.objectContaining({ id: "u1", hint: "misc", isNew: true }),
            ]));
            expect(h.offline.deleteFiles).not.toHaveBeenCalled();
            expect(h.offline.moveItems).not.toHaveBeenCalled();
        });

        it("delegates outer folder naming to resolve115OuterFolderName for multi-video FC2 with title/suffix and preserves -CD fallback without title", async () => {
            const h = createServiceHarness({
                settings: {
                    snapshot: () => ({
                        enable115OfflineAutoOrganize: true,
                        enable115OfflineFlatten: true,
                        oneOneFiveOfflineMinSizeMb: 150,
                        oneOneFiveOfflineFolderTemplate: "${actor}-${code}${suffix}-${title}",
                        oneOneFiveRenameTemplate: "${code}${suffix}",
                    }),
                },
                offline: {
                    listTasks: vi.fn(async () => ({
                        page: 1,
                        total: 2,
                        items: [{ id: "fc-1", status: 2 }, { id: "fc-2", status: 2 }],
                    })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: [
                                    { folderId: "401", name: "raw-fc2-1", isFolder: true, size: 0 },
                                    { folderId: "402", name: "raw-fc2-2", isFolder: true, size: 0 },
                                ],
                                nextOffset: 2,
                                hasMore: false,
                                total: 2,
                            };
                        }
                        if (folderId === "401") {
                            return {
                                items: [
                                    { fileId: "v401-1", name: "fc2-ppv-5020631-C-main.mp4", size: 2_000_000_000, isFolder: false },
                                    { fileId: "v401-2", name: "fc2-ppv-5020631-C-bonus.mp4", size: 1_800_000_000, isFolder: false },
                                ],
                                nextOffset: 2,
                                hasMore: false,
                                total: 2,
                            };
                        }
                        if (folderId === "402") {
                            return {
                                items: [
                                    { fileId: "v402-1", name: "fc2-ppv-5020632-main.mp4", size: 2_000_000_000, isFolder: false },
                                    { fileId: "v402-2", name: "fc2-ppv-5020632-bonus.mp4", size: 1_800_000_000, isFolder: false },
                                ],
                                nextOffset: 2,
                                hasMore: false,
                                total: 2,
                            };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(h.service);

            const jWithTitle = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "FC2-5020631",
                taskId: "fc-1",
                taskName: "raw-fc2-1",
                targetFolderId: "100",
                beforeIds: [],
                meta: { code: "FC2-PPV-5020631", title: "多视频実測タイトル" },
            });
            const jSentinelTitle = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "FC2-5020632",
                taskId: "fc-2",
                taskName: "raw-fc2-2",
                targetFolderId: "100",
                beforeIds: [],
                meta: { code: "FC2-PPV-5020632", title: "无标题" },
            });

            await waitUntil(() => (
                h.service.getJob(jWithTitle.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Done
                && h.service.getJob(jSentinelTitle.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Done
            ));
            const doneWithTitle = h.service.getJob(jWithTitle.id);
            const doneSentinel = h.service.getJob(jSentinelTitle.id);

            expect(doneWithTitle?.resultFolderName).toBe("FC2-PPV-5020631-C-多视频実測タイトル");
            expect(doneWithTitle?.plan?.flattenPlan?.enabled).toBe(false);
            expect(doneWithTitle?.plan?.flattenPlan?.reason).toBe("fc2-cd-folder");
            expect(h.offline.renameFile).toHaveBeenCalledWith("one115", "v401-1", "FC2-PPV-5020631-C.01.mp4", expect.anything());
            expect(h.offline.renameFile).toHaveBeenCalledWith("one115", "v401-2", "FC2-PPV-5020631-C.02.mp4", expect.anything());

            expect(doneSentinel?.resultFolderName).toBe("FC2-PPV-5020632-CD");
            expect(doneSentinel?.plan?.flattenPlan?.reason).toBe("fc2-cd-folder");
        });

        it("supports listManualTargetCandidates, selectManualTarget (single folder / multi-file flat-bundle), and retryJob recovery", async () => {
            let dirEntries = [
                { fileId: "old-1", name: "existing.mp4", isFolder: false, size: 1_000_000_000 },
                { folderId: "cand-dir-1", name: "Mystery Folder", isFolder: true, size: 0 },
                { folderId: "cand-dir-2", name: "OTHER-100", isFolder: true, size: 0 },
                { fileId: "cand-f1", name: "mystery-main.mp4", isFolder: false, size: 2_000_000_000 },
                { fileId: "cand-f2", name: "mystery.srt", isFolder: false, size: 40_000 },
                { fileId: "cand-junk", name: "最新地址.txt", isFolder: false, size: 100 },
            ];
            let subDirEntries = [
                { fileId: "sub-v1", name: "SSIS-860.mp4", isFolder: false, size: 2_000_000_000 },
            ];
            let foldedDirEntries = [];
            const h = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({
                        page: 1,
                        total: 3,
                        items: [
                            { id: "tm-manual", status: 2 },
                            { id: "tm-manual-2", status: 2 },
                            { id: "tm-manual-3", status: 2 },
                        ],
                    })),
                    ensureFolderPath: vi.fn(async (_p, path) => ({ folderId: "960", path, created: true, exists: true })),
                    moveItems: vi.fn(async (_p, ids, targetId) => {
                        if (targetId === "960") {
                            for (const id of ids) {
                                const idx = dirEntries.findIndex((item) => (item.fileId || item.folderId) === id);
                                if (idx >= 0) foldedDirEntries.push(...dirEntries.splice(idx, 1));
                            }
                        }
                        return { success: true, moved: ids.length };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") return { items: [...dirEntries], nextOffset: dirEntries.length, hasMore: false, total: dirEntries.length, path: "/云下载" };
                        if (folderId === "cand-dir-1" || folderId === "cand-dir-3") return { items: [...subDirEntries], nextOffset: subDirEntries.length, hasMore: false, total: subDirEntries.length };
                        if (folderId === "960") return { items: [...foldedDirEntries], nextOffset: foldedDirEntries.length, hasMore: false, total: foldedDirEntries.length };
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(h.service);

            // 1. Trigger Blocked (ambiguous)
            const j1 = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-860",
                taskId: "tm-manual",
                targetFolderId: "100",
                targetFolderPath: "/云下载",
                beforeIds: ["old-1"],
            });
            await waitUntil(() => h.service.getJob(j1.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Blocked);

            // 2. listManualTargetCandidates refreshes and annotates isNew / hint
            const listed = await h.service.listManualTargetCandidates(j1.id);
            expect(listed.find((c) => c.id === "old-1")).toMatchObject({ isNew: false, hint: "misc" });
            expect(listed.find((c) => c.id === "cand-dir-2")).toMatchObject({ isNew: true, hint: "other-code" });

            // 3. Reject invalid selections
            await expect(h.service.selectManualTarget(j1.id, { itemIds: [] })).rejects.toThrow();
            await expect(h.service.selectManualTarget(j1.id, { itemIds: ["cand-dir-1", "cand-dir-2"] })).rejects.toThrow();
            await expect(h.service.selectManualTarget(j1.id, { itemIds: ["non-existent-id"] })).rejects.toThrow();

            // 4. Pick single folder -> Settling -> PlanReady
            const pickedFolder = await h.service.selectManualTarget(j1.id, { itemIds: ["cand-dir-1"] });
            expect(pickedFolder?.kind).toBe("folder");
            expect(pickedFolder?.resultFolderId).toBe("cand-dir-1");
            expect(pickedFolder?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Settling);
            expect(pickedFolder?.ambiguousCandidates).toEqual([]);
            await waitUntil(() => h.service.getJob(j1.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);

            // 5. Second job blocked -> pick multiple files (flat-bundle) -> auto folds & plans
            const j2 = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-861",
                taskId: "tm-manual-2",
                targetFolderId: "100",
                targetFolderPath: "/云下载",
                beforeIds: ["old-1"],
                folderTemplate: "${code}",
                flatten: false,
            });
            await waitUntil(() => h.service.getJob(j2.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Blocked);

            const pickedBundle = await h.service.selectManualTarget(j2.id, { itemIds: ["cand-f1", "cand-f2", "cand-junk"] });
            expect(pickedBundle?.kind).toBe("flat-bundle");
            expect(pickedBundle?.bundleItemIds).toEqual(["cand-f1", "cand-f2", "cand-junk"]);
            expect(pickedBundle?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Settling);

            await waitUntil(() => h.service.getJob(j2.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(h.service.getJob(j2.id)?.kind).toBe("folder");
            expect(h.service.getJob(j2.id)?.plan?.junk?.map((i) => i.fileId)).toEqual(["cand-junk"]);

            // 6. retryJob clears ambiguousCandidates & wakes runner to recover after external cleanup
            dirEntries = [
                ...dirEntries,
                { folderId: "cand-dir-extra", name: "EXTRA-200", isFolder: true, size: 0 },
            ];
            const j3 = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-862",
                taskId: "tm-manual-3",
                targetFolderId: "100",
                beforeIds: ["old-1"],
            });
            await waitUntil(() => h.service.getJob(j3.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Blocked);
            expect(h.service.getJob(j3.id)?.ambiguousCandidates?.length).toBeGreaterThan(0);

            dirEntries = [
                { fileId: "old-1", name: "existing.mp4", isFolder: false, size: 1_000_000_000 },
                { folderId: "cand-dir-3", name: "SSIS-862", isFolder: true, size: 0 },
            ];
            subDirEntries = [{ fileId: "sub-v2", name: "SSIS-862.mp4", isFolder: false, size: 2_000_000_000 }];
            const retried = await h.service.retryJob(j3.id);
            expect(retried?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Queued);
            expect(retried?.ambiguousCandidates).toEqual([]);
            expect(retried?.blockReason).toBe("");
            await waitUntil(() => h.service.getJob(j3.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
        });

        it("enforces cleanupBlocked safety lock on flat-bundle and relocates flat-bundle under pendingTargetDirPath", async () => {
            // 1. cleanupBlocked safety lock blocks deletion on flat-bundle with only junk items after manual pick
            let lockRoot = [
                { fileId: "old-1", name: "other.mp4", isFolder: false, size: 2_000_000_000 },
                { fileId: "j-a", name: "最新地址.txt", isFolder: false, size: 50 },
                { fileId: "j-b", name: "扫码 下载.url", isFolder: false, size: 50 },
            ];
            const hLock = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tb-lock", status: 2 }] })),
                    listDirectory: vi.fn(async () => ({ items: [...lockRoot], nextOffset: lockRoot.length, hasMore: false, total: lockRoot.length, path: "/云下载" })),
                },
            });
            activeServices.push(hLock.service);

            const jLock = await hLock.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-870",
                taskId: "tb-lock",
                targetFolderId: "100",
                beforeIds: ["old-1"],
                flatten: true,
                autoOrganize: true,
            });
            await waitUntil(() => hLock.service.getJob(jLock.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Blocked);
            await hLock.service.selectManualTarget(jLock.id, { itemIds: ["j-a", "j-b"] });
            await waitUntil(() => hLock.service.getJob(jLock.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(hLock.service.getJob(jLock.id)?.kind).toBe("flat-bundle");
            expect(hLock.service.getJob(jLock.id)?.plan?.cleanupBlocked).toBe(true);
            await expect(hLock.service.runCleanup(jLock.id)).rejects.toThrow(/清理安全锁/);
            expect(hLock.offline.deleteFiles).not.toHaveBeenCalled();

            // 2. pendingTargetDirPath relocates flat-bundle into created work folder under deferred destination
            let rootFiles = [
                { fileId: "rel-vid", name: "SSIS-871-C.mp4", isFolder: false, size: 2_000_000_000 },
                { fileId: "rel-txt", name: "最新地址.txt", isFolder: false, size: 60 },
            ];
            let workFiles = [];
            const ensuredPaths = [];
            const hRelocate = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tb-rel", status: 2 }] })),
                    ensureFolderPath: vi.fn(async (_p, path) => {
                        ensuredPaths.push(path);
                        if (path === "片库/SSIS-871") return { folderId: "980", path: `/${path}`, created: true, exists: true };
                        return { folderId: "981", path: `/${path.replace(/^\/+/, "")}`, created: true, exists: true };
                    }),
                    moveItems: vi.fn(async (_p, ids, targetId) => {
                        if (targetId === "981") {
                            for (const id of ids) {
                                const idx = rootFiles.findIndex((entry) => entry.fileId === id);
                                if (idx >= 0) workFiles.push(...rootFiles.splice(idx, 1));
                            }
                        }
                        return { success: true, moved: ids.length };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") return { items: [...rootFiles], nextOffset: rootFiles.length, hasMore: false, total: rootFiles.length, path: "/云下载" };
                        if (folderId === "981") return { items: [...workFiles], nextOffset: workFiles.length, hasMore: false, total: workFiles.length, path: "/片库/SSIS-871/SSIS-871-C" };
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                    deleteFiles: vi.fn(async (_p, ids) => {
                        workFiles = workFiles.filter((entry) => !ids.includes(entry.fileId));
                        return { success: true, deleted: ids.length, batches: 1 };
                    }),
                },
            });
            activeServices.push(hRelocate.service);

            const jRel = await hRelocate.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-871",
                taskId: "tb-rel",
                targetFolderId: "100",
                pendingTargetDirPath: "片库/SSIS-871",
                beforeIds: [],
                flatten: false,
                autoOrganize: true,
                folderTemplate: "${code}${suffix}",
                renameTemplate: "${code}${suffix}",
            });
            await waitUntil(() => hRelocate.service.getJob(jRel.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Done);
            expect(ensuredPaths).toEqual(["片库/SSIS-871", "/片库/SSIS-871/SSIS-871-C"]);
            expect(hRelocate.service.getJob(jRel.id)?.kind).toBe("folder");
            expect(hRelocate.service.getJob(jRel.id)?.resultFolderId).toBe("981");
            expect(hRelocate.offline.deleteFiles).toHaveBeenCalledWith("one115", ["rel-txt"], expect.anything());
        });

        it("serves trailing cloud-Failed tasks without head-of-line blocking and keeps pollState in memory only", async () => {
            let slowDone = false;
            const h = createServiceHarness({
                pollBackoffMs: [30, 30],
                offline: {
                    listTasks: vi.fn(async () => ({
                        page: 1,
                        total: 2,
                        items: [
                            { id: "t-head", name: "SSIS-881-head", status: slowDone ? "完成" : "下载中" },
                            { id: "t-fail", name: "SSIS-882-fail", status: "失败" },
                        ],
                    })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: slowDone ? [{ folderId: "281", name: "SSIS-881", isFolder: true, size: 0 }] : [],
                                nextOffset: slowDone ? 1 : 0,
                                hasMore: false,
                                total: slowDone ? 1 : 0,
                            };
                        }
                        if (folderId === "281") {
                            return { items: [{ fileId: "f-281", name: "SSIS-881.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(h.service);

            const jHead = await h.service.enqueue({ accountId: "acc-1", carNum: "SSIS-881", taskId: "t-head", targetFolderId: "100", beforeIds: [] });
            const jFail = await h.service.enqueue({ accountId: "acc-1", carNum: "SSIS-882", taskId: "t-fail", targetFolderId: "100", beforeIds: [] });

            await waitUntil(() => h.service.getJob(jFail.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Failed);
            expect(h.service.getJob(jHead.id)?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Polling);

            const persistedJson = JSON.stringify(h.storage.getValue(ONE115_ORGANIZE_JOBS_KEY));
            expect(persistedJson).not.toContain("nextPollAt");
            expect(persistedJson).not.toContain("pollState");

            slowDone = true;
            await waitUntil(() => h.service.getJob(jHead.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
        });

        it("handles beforeSnapshotFailed conservatively unless a unique matching folder is locked", async () => {
            const hBlocked = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-bf-1", status: "完成" }] })),
                    listDirectory: vi.fn(async () => ({
                        items: [
                            { folderId: "301", name: "SSIS-883", isFolder: true, size: 0 },
                            { fileId: "302", name: "legacy-old.mp4", isFolder: false, size: 2_000_000_000 },
                        ],
                        nextOffset: 2,
                        hasMore: false,
                        total: 2,
                    })),
                },
            });
            activeServices.push(hBlocked.service);

            const jBlocked = await hBlocked.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-883",
                taskId: "t-bf-1",
                targetFolderId: "100",
                beforeIds: [],
                beforeSnapshotFailed: true,
            });
            await waitUntil(() => hBlocked.service.getJob(jBlocked.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Blocked);
            expect(hBlocked.service.getJob(jBlocked.id)?.blockReason).toBe("before-snapshot-failed");
            expect(hBlocked.service.getJob(jBlocked.id)?.errorMessage).toBe("提交前目录快照读取失败，请手动确认目标目录或文件");
            expect(hBlocked.service.getJob(jBlocked.id)?.ambiguousCandidates?.length).toBe(2);
            expect(hBlocked.service.getJob(jBlocked.id)?.ambiguousCandidates?.every((c) => c.isNew === false)).toBe(true);

            const nowSec = String(Math.floor(Date.now() / 1000));
            const hUnique = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-bf-2", status: "完成" }] })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return { items: [{ folderId: "303", name: "SSIS-884", isFolder: true, size: 0, createTime: nowSec }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        if (folderId === "303") {
                            return { items: [{ fileId: "v-303", name: "SSIS-884.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(hUnique.service);

            const jUnique = await hUnique.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-884",
                taskId: "t-bf-2",
                targetFolderId: "100",
                beforeIds: [],
                beforeSnapshotFailed: true,
            });
            await waitUntil(() => hUnique.service.getJob(jUnique.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(hUnique.service.getJob(jUnique.id)?.resultFolderId).toBe("303");
        });

        it("blocks unattributed nameless large video on single job and relocates concurrent pendingTargetDirPath siblings independently", async () => {
            // Case A: single job with unattributed large nameless video -> Blocked (ambiguous)
            const hVideoGuard = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tv-1", status: "完成" }] })),
                    listDirectory: vi.fn(async () => ({
                        items: [
                            { fileId: "mv-1", name: "SSIS-885.mp4", isFolder: false, size: 2_000_000_000 },
                            { fileId: "mv-2", name: "bonus-hd.mp4", isFolder: false, size: 2_000_000_000 },
                        ],
                        nextOffset: 2,
                        hasMore: false,
                        total: 2,
                    })),
                },
            });
            activeServices.push(hVideoGuard.service);

            const jGuard = await hVideoGuard.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-885",
                taskId: "tv-1",
                targetFolderId: "100",
                beforeIds: [],
            });
            await waitUntil(() => hVideoGuard.service.getJob(jGuard.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Blocked);
            expect(hVideoGuard.service.getJob(jGuard.id)?.blockReason).toBe("ambiguous");
            expect(hVideoGuard.offline.moveItems).not.toHaveBeenCalled();

            // Case B: concurrent pendingTargetDirPath fallback to shared ancestor folder relocates both cleanly
            const ancestorItems = [
                { folderId: "d-886", name: "caribbeancom-112726-001", isFolder: true, size: 0 },
                { folderId: "d-887", name: "1pondo-052226_001", isFolder: true, size: 0 },
            ];
            const destMap = new Map([["886", []], ["887", []]]);
            const hReloc = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({
                        page: 1,
                        total: 2,
                        items: [{ id: "tr-1", status: 2 }, { id: "tr-2", status: 2 }],
                    })),
                    ensureFolderPath: vi.fn(async (_p, path) => {
                        if (path.includes("112726-001")) return { folderId: "886", path: `/${path}`, created: true, exists: true };
                        return { folderId: "887", path: `/${path}`, created: true, exists: true };
                    }),
                    moveItems: vi.fn(async (_p, ids, targetId) => {
                        for (const id of ids) {
                            const idx = ancestorItems.findIndex((item) => item.folderId === id);
                            if (idx >= 0) destMap.get(targetId)?.push(...ancestorItems.splice(idx, 1));
                        }
                        return { success: true, moved: ids.length };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") return { items: [...ancestorItems], nextOffset: ancestorItems.length, hasMore: false, total: ancestorItems.length, path: "/云下载" };
                        if (folderId === "886" || folderId === "887") {
                            const list = destMap.get(folderId) || [];
                            return { items: [...list], nextOffset: list.length, hasMore: false, total: list.length };
                        }
                        if (folderId === "d-886") return { items: [{ fileId: "v-886", name: "112726-001.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                        if (folderId === "d-887") return { items: [{ fileId: "v-887", name: "052226_001.mp4", size: 2_000_000_000, isFolder: false }], nextOffset: 1, hasMore: false, total: 1 };
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(hReloc.service);

            const jr1 = await hReloc.service.enqueue({
                accountId: "acc-1",
                carNum: "112726-001",
                taskId: "tr-1",
                targetFolderId: "100",
                pendingTargetDirPath: "片库/112726-001",
                beforeIds: [],
                autoOrganize: true,
            });
            const jr2 = await hReloc.service.enqueue({
                accountId: "acc-1",
                carNum: "052226-001",
                taskId: "tr-2",
                targetFolderId: "100",
                pendingTargetDirPath: "片库/052226-001",
                beforeIds: [],
                autoOrganize: true,
            });
            await waitUntil(() => (
                hReloc.service.getJob(jr1.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Done
                && hReloc.service.getJob(jr2.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Done
            ));
            expect(hReloc.service.getJob(jr1.id)?.targetFolderId).toBe("886");
            expect(hReloc.service.getJob(jr2.id)?.targetFolderId).toBe("887");
        });

        it("rejects mixed folder+file selection and clears block state when selecting a single flat file via selectManualTarget", async () => {
            const rootItems = [
                { folderId: "mix-dir", name: "Mystery", isFolder: true, size: 0 },
                { fileId: "mix-file", name: "SSIS-888.mp4", isFolder: false, size: 2_000_000_000 },
                { fileId: "mix-junk", name: "ad.txt", isFolder: false, size: 50 },
            ];
            let foldedItems = [];
            const h = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "tm-single", status: 2 }] })),
                    ensureFolderPath: vi.fn(async (_p, path) => ({ folderId: "990", path, created: true, exists: true })),
                    moveItems: vi.fn(async (_p, ids, targetId) => {
                        if (targetId === "990") {
                            for (const id of ids) {
                                const idx = rootItems.findIndex((item) => item.fileId === id);
                                if (idx >= 0) foldedItems.push(...rootItems.splice(idx, 1));
                            }
                        }
                        return { success: true, moved: ids.length };
                    }),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") return { items: [...rootItems], nextOffset: rootItems.length, hasMore: false, total: rootItems.length, path: "/云下载" };
                        if (folderId === "990") return { items: [...foldedItems], nextOffset: foldedItems.length, hasMore: false, total: foldedItems.length, path: "/云下载/SSIS-888" };
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-888",
                taskId: "tm-single",
                targetFolderId: "100",
                targetFolderPath: "/云下载",
                beforeIds: [],
                folderTemplate: "${code}",
                flatten: false,
            });
            await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Blocked);

            await expect(h.service.selectManualTarget(job.id, { itemIds: ["mix-dir", "mix-file"] })).rejects.toThrow(/仅允许单选 1 个目录/);

            const picked = await h.service.selectManualTarget(job.id, { itemIds: ["mix-file"] });
            expect(picked?.kind).toBe("folder");
            expect(picked?.resultFolderId).toBe("990");
            expect(picked?.blockReason).toBe("");
            expect(picked?.errorMessage).toBe("");
            expect(picked?.ambiguousCandidates).toEqual([]);
            expect(picked?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Settling);

            await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
        });

        it("requires high-confidence match for beforeFolderIds delta when active sibling exists in same targetFolderId", async () => {
            let subDirItems = [
                { fileId: "old-sub-1", name: "existing-preview.mp4", isFolder: false, size: 100_000_000 },
                { fileId: "noise-1", name: "readme.txt", isFolder: false, size: 120 },
                { fileId: "noise-2", name: "promo.mp4", isFolder: false, size: 80_000_000 },
            ];
            let siblingReady = false;
            const h = createServiceHarness({
                pollBackoffMs: [5, 5],
                offline: {
                    listTasks: vi.fn(async () => ({
                        page: 1,
                        total: 1,
                        items: [{ id: "t-sib", name: "SSIS-891", status: siblingReady ? "完成" : "下载中" }],
                    })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: [
                                    { folderId: "289", name: "SSIS-890", isFolder: true, size: 0 },
                                    ...(siblingReady ? [{ folderId: "291", name: "SSIS-891", isFolder: true, size: 0 }] : []),
                                ],
                                nextOffset: 2,
                                hasMore: false,
                                total: 2,
                            };
                        }
                        if (folderId === "289") {
                            return { items: [...subDirItems], nextOffset: subDirItems.length, hasMore: false, total: subDirItems.length };
                        }
                        if (folderId === "291") {
                            return { items: [{ fileId: "f-891", name: "SSIS-891.mp4", isFolder: false, size: 2_000_000_000 }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(h.service);

            const j1 = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-890",
                taskId: "t-missing-890",
                taskName: "SSIS-890-custom.mp4",
                targetFolderId: "100",
                beforeIds: ["289"],
                beforeFolderIds: [{ folderId: "289", name: "SSIS-890", code: "SSIS-890", childIds: ["old-sub-1"] }],
            });
            await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-891",
                taskId: "t-sib",
                targetFolderId: "100",
                beforeIds: ["289"],
            });

            // Only nameless noise items added in beforeFolderIds: must remain Polling while sibling is active.
            await new Promise((r) => globalThis.setTimeout(r, 30));
            expect(h.service.getJob(j1.id)?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Polling);

            // Once a high-confidence matching item lands inside beforeFolderIds, polling should advance to PlanReady (merged) even while sibling is still active.
            subDirItems = [
                ...subDirItems,
                { fileId: "real-890", name: "SSIS-890.mp4", isFolder: false, size: 2_000_000_000 },
            ];
            await waitUntil(() => h.service.getJob(j1.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(h.service.getJob(j1.id)?.kind).toBe("merged");

            siblingReady = true;
            await waitUntil(() => h.service.getJob(j1.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
        });
    });

    describe("auto-scrape on completion & manual runScrape", () => {
        it("triggers auto-scrape before Done in runExecutionStage when enable115OfflineScrape is enabled", async () => {
            const scrapeTarget = vi.fn(async () => ({
                status: "done", uploadedCount: 4, skippedCount: 0, warnings: [], updatedAt: 200_000,
            }));
            const h = createServiceHarness({
                settings: {
                    snapshot: () => ({
                        enable115OfflineAutoOrganize: true,
                        enable115OfflineScrape: true,
                        enable115OfflineFlatten: false,
                        oneOneFiveOfflineMinSizeMb: 150,
                        oneOneFiveRenameTemplate: "${code}",
                        oneOneFiveOfflineFolderTemplate: "${code}",
                    }),
                },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-500", name: "SSIS-500", status: "完成" }] })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") return { items: [{ folderId: "500", name: "SSIS-500", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        if (folderId === "500") return { items: [{ fileId: "f-500", name: "SSIS-500.mp4", isFolder: false, size: 2_000_000_000 }], nextOffset: 1, hasMore: false, total: 1 };
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
                serviceOptions: { scrape: { scrapeTarget } },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({ accountId: "acc-1", carNum: "SSIS-500", taskId: "t-500", targetFolderId: "100", verified: true });
            await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Done);

            expect(scrapeTarget).toHaveBeenCalledTimes(1);
            expect(scrapeTarget).toHaveBeenCalledWith(expect.objectContaining({
                targetFolderId: "500",
                videoNames: ["SSIS-500.mp4"],
                isSharedDir: false,
                flattened: false,
                verified: true,
                conflictMode: "skip",
                forceRefreshMeta: false,
            }));
            expect(h.service.getJob(job.id)?.scrape).toEqual({
                status: "done", uploadedCount: 4, skippedCount: 0, warnings: [], updatedAt: 200_000,
            });
        });

        it("sanitizes and persists job.scrape summary without leaking raw URLs or credentials", async () => {
            const storage = createMemoryStorage();
            const h1 = createServiceHarness({ storage, locks: null });
            activeServices.push(h1.service);

            const job = await h1.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-501",
                targetFolderId: "100",
                scrape: {
                    status: "partial",
                    uploadedCount: 3.9,
                    skippedCount: -2,
                    warnings: [
                        "下载失败 https://cdn.example.com/poster.jpg?token=secret123",
                        "   ",
                        "auth cookie=abc123 failed",
                    ],
                    updatedAt: 123_456,
                },
            });
            expect(job.scrape).toEqual({
                status: "partial",
                uploadedCount: 3,
                skippedCount: 0,
                warnings: [
                    "下载失败 [URL]",
                    "auth cookie=[REDACTED] failed",
                ],
                updatedAt: 123_456,
            });
            expect(job.scrape.warnings.join(" ")).not.toContain("secret123");
            expect(job.scrape.warnings.join(" ")).not.toContain("https://cdn.example.com");

            const invalidJob = await h1.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-502",
                targetFolderId: "100",
                scrape: { status: "unknown-state", uploadedCount: 1 },
            });
            expect(invalidJob.scrape).toBeNull();

            const h2 = createServiceHarness({ storage, locks: null });
            activeServices.push(h2.service);
            expect(h2.service.getJob(job.id)?.scrape?.status).toBe("partial");
            expect(h2.service.getJob(invalidJob.id)?.scrape).toBeNull();
        });

        it("skips auto-scrape when enable115OfflineScrape is disabled", async () => {
            const scrapeTarget = vi.fn(async () => ({
                status: "done", uploadedCount: 3, skippedCount: 0, warnings: [], updatedAt: 200_000,
            }));
            const h = createServiceHarness({
                settings: {
                    snapshot: () => ({
                        enable115OfflineAutoOrganize: true,
                        enable115OfflineScrape: false,
                        enable115OfflineFlatten: false,
                        oneOneFiveOfflineMinSizeMb: 150,
                        oneOneFiveRenameTemplate: "${code}${suffix}",
                        oneOneFiveOfflineFolderTemplate: "${code}${suffix}",
                    }),
                },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-503", name: "SSIS-503", status: "完成" }] })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") return { items: [{ folderId: "503", name: "SSIS-503", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                        if (folderId === "503") return { items: [{ fileId: "f-503", name: "SSIS-503.mp4", isFolder: false, size: 2_000_000_000 }], nextOffset: 1, hasMore: false, total: 1 };
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
                serviceOptions: { scrape: { scrapeTarget } },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({ accountId: "acc-1", carNum: "SSIS-503", taskId: "t-503", targetFolderId: "100" });
            await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Done);

            expect(scrapeTarget).not.toHaveBeenCalled();
            expect(h.service.getJob(job.id)?.scrape).toBeNull();
        });

        it("resolves targetFolderId, videoNames, isSharedDir, and flattened across all job.kind branches", async () => {
            const scrapeTarget = vi.fn(async () => ({
                status: "done", uploadedCount: 4, skippedCount: 0, warnings: [], updatedAt: 200_000,
            }));
            const dirMap = new Map([
                ["f-folder", [{ fileId: "v1", name: "SSIS-601.mp4", isFolder: false, size: 2e9 }, { fileId: "n1", name: "note.txt", isFolder: false, size: 10 }]],
                ["f-fc2", [{ fileId: "v2a", name: "FC2-PPV-123456-cd1.mp4", isFolder: false, size: 1e9 }, { fileId: "v2b", name: "FC2-PPV-123456-cd2.mkv", isFolder: false, size: 1e9 }]],
                ["f-merged", [{ fileId: "v3", name: "SSIS-603.mp4", isFolder: false, size: 2e9 }, { fileId: "p3", name: "poster.jpg", isFolder: false, size: 1000 }]],
                ["shared-root", [
                    { fileId: "v-flat-move", name: "SSIS-604 (1).mp4", isFolder: false, size: 2e9 },
                    { fileId: "v-flat-single", name: "SSIS-605-C.mp4", isFolder: false, size: 2e9 },
                    { fileId: "v-bundle-1", name: "FC2-PPV-606-part1.mp4", isFolder: false, size: 1e9 },
                    { fileId: "v-bundle-2", name: "FC2-PPV-606-part2.mp4", isFolder: false, size: 1e9 },
                    { fileId: "v-bundle-sub", name: "FC2-PPV-606.srt", isFolder: false, size: 500 },
                    { fileId: "v-other", name: "OTHER-999.mp4", isFolder: false, size: 2e9 },
                ]],
            ]);
            const storage = createMemoryStorage({
                [ONE115_ORGANIZE_JOBS_KEY]: {
                    version: 1,
                    updatedAt: 100_000,
                    jobs: [
                        { id: "j-folder", accountId: "acc-1", carNum: "SSIS-601", targetFolderId: "100", status: "Done", kind: "folder", resultFolderId: "f-folder", verified: true, meta: { code: "SSIS-601" } },
                        { id: "j-fc2", accountId: "acc-1", carNum: "FC2-PPV-123456", targetFolderId: "100", status: "Done", kind: "fc2-cd", resultFolderId: "f-fc2", verified: true, meta: { code: "FC2-PPV-123456" } },
                        { id: "j-merged", accountId: "acc-1", carNum: "SSIS-603", targetFolderId: "100", status: "Done", kind: "merged", resultFolderId: "f-merged", verified: true, meta: { code: "SSIS-603" } },
                        {
                            id: "j-flatten",
                            accountId: "acc-1",
                            carNum: "SSIS-604",
                            targetFolderId: "shared-root",
                            status: "Done",
                            kind: "folder",
                            resultFolderId: "old-src",
                            verified: true,
                            meta: { code: "SSIS-604" },
                            plan: {
                                flattenPlan: { enabled: true, moves: [{ fileId: "v-flat-move", name: "SSIS-604.mp4", isFolder: false }] },
                                renames: [{ fileId: "v-flat-move", originalName: "SSIS-604.mp4", targetName: "SSIS-604.mp4", rename: false }],
                            },
                        },
                        { id: "j-flat", accountId: "acc-1", carNum: "SSIS-605", targetFolderId: "shared-root", status: "Done", kind: "flat", resultItemId: "v-flat-single", verified: true, meta: { code: "SSIS-605" } },
                        { id: "j-bundle", accountId: "acc-1", carNum: "FC2-PPV-606", targetFolderId: "shared-root", status: "Done", kind: "flat-bundle", bundleItemIds: ["v-bundle-1", "v-bundle-2", "v-bundle-sub"], verified: true, meta: { code: "FC2-PPV-606" } },
                    ],
                },
            });
            const h = createServiceHarness({
                storage,
                settings: { snapshot: () => ({ enable115OfflineScrape: false }) },
                offline: {
                    listDirectory: vi.fn(async (_p, folderId) => {
                        const items = dirMap.get(folderId) || [];
                        return { items, nextOffset: items.length, hasMore: false, total: items.length };
                    }),
                },
                serviceOptions: { scrape: { scrapeTarget } },
            });
            activeServices.push(h.service);

            for (const id of ["j-folder", "j-fc2", "j-merged", "j-flatten", "j-flat", "j-bundle"]) {
                const updated = await h.service.runScrape(id);
                expect(updated?.scrape?.status).toBe("done");
            }

            expect(scrapeTarget).toHaveBeenCalledTimes(6);
            expect(scrapeTarget.mock.calls[0][0]).toMatchObject({ targetFolderId: "f-folder", isSharedDir: false, flattened: false, videoNames: ["SSIS-601.mp4"], conflictMode: "overwrite", forceRefreshMeta: true });
            expect(scrapeTarget.mock.calls[1][0]).toMatchObject({ targetFolderId: "f-fc2", isSharedDir: false, flattened: false, videoNames: ["FC2-PPV-123456-cd1.mp4", "FC2-PPV-123456-cd2.mkv"] });
            expect(scrapeTarget.mock.calls[2][0]).toMatchObject({ targetFolderId: "f-merged", isSharedDir: false, flattened: false, videoNames: ["SSIS-603.mp4"] });
            expect(scrapeTarget.mock.calls[3][0]).toMatchObject({ targetFolderId: "shared-root", isSharedDir: true, flattened: true, videoNames: ["SSIS-604 (1).mp4"] });
            expect(scrapeTarget.mock.calls[4][0]).toMatchObject({ targetFolderId: "shared-root", isSharedDir: true, flattened: false, videoNames: ["SSIS-605-C.mp4"] });
            expect(scrapeTarget.mock.calls[5][0]).toMatchObject({ targetFolderId: "shared-root", isSharedDir: true, flattened: false, videoNames: ["FC2-PPV-606-part1.mp4", "FC2-PPV-606-part2.mp4"] });
            expect(h.onMovieMutated).toHaveBeenCalledTimes(6);
        });

        it("skips scraping when listAllDirectory pagination is incomplete", async () => {
            const scrapeTarget = vi.fn();
            const storage = createMemoryStorage({
                [ONE115_ORGANIZE_JOBS_KEY]: {
                    version: 1,
                    updatedAt: 100_000,
                    jobs: [{ id: "j-trunc", accountId: "acc-1", carNum: "SSIS-610", targetFolderId: "100", status: "Done", kind: "folder", resultFolderId: "f-trunc", verified: true, meta: { code: "SSIS-610" } }],
                },
            });
            const h = createServiceHarness({
                storage,
                offline: {
                    listDirectory: vi.fn(async () => ({
                        items: [{ fileId: "dup-1", name: "SSIS-610.mp4", isFolder: false, size: 2e9 }],
                        hasMore: true,
                        nextOffset: 0,
                        total: 200,
                    })),
                },
                serviceOptions: { scrape: { scrapeTarget } },
            });
            activeServices.push(h.service);

            const dir = await h.service.withExclusiveLeadership((scope) => h.service.listAllDirectory("f-trunc", scope));
            expect(dir.complete).toBe(false);

            const updated = await h.service.runScrape("j-trunc");
            expect(scrapeTarget).not.toHaveBeenCalled();
            expect(updated?.scrape?.status).toBe("skipped");
            expect(updated?.scrape?.warnings.join(" ")).toContain("分页");
        });

        it("triggers auto-scrape before marking Done in runCleanup and runRename, and degrades non-fatal failures", async () => {
            const scrapeTarget = vi.fn()
                .mockRejectedValueOnce(new Error("fetch failed https://img.example.com/a.jpg?token=xyz"))
                .mockResolvedValueOnce({ status: "done", uploadedCount: 2, skippedCount: 0, warnings: [], updatedAt: 200_000 });

            const storage = createMemoryStorage({
                [ONE115_ORGANIZE_JOBS_KEY]: {
                    version: 1,
                    updatedAt: 100_000,
                    jobs: [
                        { id: "j-clean", accountId: "acc-1", carNum: "SSIS-701", targetFolderId: "100", status: "PlanReady", kind: "folder", resultFolderId: "f-701", resultFolderName: "SSIS-701", verified: true, meta: { code: "SSIS-701" }, plan: { junk: [{ fileId: "j1", name: "ad.txt", isFolder: false }], renames: [] } },
                        { id: "j-rename", accountId: "acc-1", carNum: "SSIS-702", targetFolderId: "100", status: "PlanReady", kind: "folder", resultFolderId: "f-702", resultFolderName: "SSIS-702", verified: true, meta: { code: "SSIS-702" }, plan: { junk: [], renames: [{ fileId: "r2", originalName: "raw.mp4", targetName: "SSIS-702.mp4", rename: true }] } },
                    ],
                },
            });
            const h = createServiceHarness({
                storage,
                settings: {
                    snapshot: () => ({
                        enable115OfflineAutoOrganize: false,
                        enable115OfflineScrape: true,
                        enable115OfflineFlatten: false,
                        oneOneFiveOfflineMinSizeMb: 150,
                        oneOneFiveRenameTemplate: "${code}",
                        oneOneFiveOfflineFolderTemplate: "${code}",
                    }),
                },
                offline: {
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "f-701") return { items: [{ fileId: "v701", name: "SSIS-701.mp4", isFolder: false, size: 2e9 }, { fileId: "j1", name: "ad.txt", isFolder: false, size: 10 }], nextOffset: 2, hasMore: false, total: 2 };
                        if (folderId === "f-702") return { items: [{ fileId: "r2", name: "SSIS-702.mp4", isFolder: false, size: 2e9 }], nextOffset: 1, hasMore: false, total: 1 };
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
                serviceOptions: { scrape: { scrapeTarget } },
            });
            activeServices.push(h.service);

            const cleaned = await h.service.runCleanup("j-clean");
            expect(cleaned?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Done);
            expect(cleaned?.scrape?.status).toBe("failed");
            expect(cleaned?.scrape?.warnings.join(" ")).not.toContain("token=xyz");
            expect(cleaned?.scrape?.warnings.join(" ")).not.toContain("https://img.example.com");

            const renamed = await h.service.runRename("j-rename");
            expect(renamed?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Done);
            expect(renamed?.scrape?.status).toBe("done");
            expect(scrapeTarget).toHaveBeenCalledTimes(2);
            expect(scrapeTarget.mock.calls[0][0].conflictMode).toBe("skip");
            expect(scrapeTarget.mock.calls[1][0].conflictMode).toBe("skip");
        });

        it("propagates fatal errors from scrapeTarget without marking job Done and enforces runScrape guards", async () => {
            const scrapeTarget = vi.fn(async () => {
                throw Object.assign(new Error("115 账号已切换"), { code: "PAN115_ACCOUNT_MISMATCH" });
            });
            const storage = createMemoryStorage({
                [ONE115_ORGANIZE_JOBS_KEY]: {
                    version: 1,
                    updatedAt: 100_000,
                    jobs: [
                        { id: "j-fatal", accountId: "acc-1", carNum: "SSIS-801", targetFolderId: "100", status: "PlanReady", kind: "folder", resultFolderId: "f-801", resultFolderName: "SSIS-801", verified: true, meta: { code: "SSIS-801" }, plan: { junk: [], renames: [] } },
                        { id: "j-not-done", accountId: "acc-1", carNum: "SSIS-802", targetFolderId: "100", status: "PlanReady", kind: "folder", resultFolderId: "f-802", verified: true, meta: { code: "SSIS-802" } },
                        { id: "j-no-target", accountId: "acc-1", carNum: "SSIS-803", targetFolderId: "", status: "Done", kind: "folder", resultFolderId: "", verified: true, meta: { code: "SSIS-803" } },
                    ],
                },
            });
            const h = createServiceHarness({
                storage,
                settings: {
                    snapshot: () => ({
                        enable115OfflineAutoOrganize: false,
                        enable115OfflineScrape: true,
                        enable115OfflineFlatten: false,
                        oneOneFiveOfflineMinSizeMb: 150,
                        oneOneFiveRenameTemplate: "${code}",
                        oneOneFiveOfflineFolderTemplate: "${code}",
                    }),
                },
                offline: {
                    listDirectory: vi.fn(async () => ({ items: [{ fileId: "v801", name: "SSIS-801.mp4", isFolder: false, size: 2e9 }], nextOffset: 1, hasMore: false, total: 1 })),
                },
                serviceOptions: { scrape: { scrapeTarget } },
            });
            activeServices.push(h.service);

            await expect(h.service.runRename("j-fatal")).rejects.toThrow(/账号/);
            expect(h.service.getJob("j-fatal")?.status).not.toBe(ONE115_ORGANIZE_JOB_STATUS.Done);

            await expect(h.service.runScrape("j-not-done")).rejects.toThrow(/Done|已完成/);
            await expect(h.service.runScrape("j-no-target")).rejects.toThrow(/目标/);
        });

        it("passes verified=false to scrapeTarget safely on unverified jobs", async () => {
            const scrapeTarget = vi.fn(async () => ({
                status: "skipped", uploadedCount: 0, skippedCount: 0, warnings: ["来源未核验"], updatedAt: 200_000,
            }));
            const storage = createMemoryStorage({
                [ONE115_ORGANIZE_JOBS_KEY]: {
                    version: 1,
                    updatedAt: 100_000,
                    jobs: [
                        { id: "j-unverified", accountId: "acc-1", carNum: "SSIS-810", targetFolderId: "100", status: "Done", kind: "folder", resultFolderId: "f-810", verified: false, meta: { code: "SSIS-810" } },
                    ],
                },
            });
            const h = createServiceHarness({
                storage,
                serviceOptions: { scrape: { scrapeTarget } },
            });
            activeServices.push(h.service);

            const updated = await h.service.runScrape("j-unverified");
            expect(scrapeTarget).toHaveBeenCalledWith(expect.objectContaining({
                targetFolderId: "f-810",
                verified: false,
                isSharedDir: false,
                flattened: false,
            }));
            expect(updated?.scrape?.status).toBe("skipped");
        });

        it("keeps Done status and existing scrape summary when manual runScrape hits account mismatch, and propagates fatal codes", async () => {
            const existingScrape = { status: "done", uploadedCount: 2, skippedCount: 0, warnings: [], updatedAt: 150_000 };
            const fatalCases = [
                { code: "PAN115_ACCOUNT_MISMATCH", message: "115 账号已切换" },
                { code: "SUBMISSION_ACCOUNT_CHANGED", message: "提交账号已变更" },
                { code: "AUTH_REQUIRED", message: "需要重新登录" },
                { code: "RATE_LIMITED", message: "请求过于频繁" },
                { code: "LEADERSHIP_LOST", message: "已失去领导权" },
                { code: "ABORTED", message: "操作已取消" },
            ];
            for (const fatal of fatalCases) {
                const storage = createMemoryStorage({
                    [ONE115_ORGANIZE_JOBS_KEY]: {
                        version: 1,
                        updatedAt: 100_000,
                        jobs: [
                            { id: "j-done-fatal", accountId: "acc-1", carNum: "SSIS-820", targetFolderId: "100", status: "Done", kind: "folder", resultFolderId: "f-820", verified: true, meta: { code: "SSIS-820" }, scrape: existingScrape },
                        ],
                    },
                });
                const scrapeTarget = vi.fn(async () => {
                    throw Object.assign(new Error(fatal.message), { code: fatal.code });
                });
                const h = createServiceHarness({
                    storage,
                    offline: {
                        listDirectory: vi.fn(async () => ({ items: [{ fileId: "v820", name: "SSIS-820.mp4", isFolder: false, size: 2e9 }], nextOffset: 1, hasMore: false, total: 1 })),
                    },
                    serviceOptions: { scrape: { scrapeTarget } },
                });
                activeServices.push(h.service);

                await expect(h.service.runScrape("j-done-fatal")).rejects.toThrow();
                const after = h.service.getJob("j-done-fatal");
                expect(after?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Done);
                expect(after?.scrape).toEqual(existingScrape);
            }
        });

        it("falls back to flattenPlan.moves when plan.renames is empty", async () => {
            const scrapeTarget = vi.fn(async () => ({
                status: "done", uploadedCount: 2, skippedCount: 0, warnings: [], updatedAt: 200_000,
            }));
            const storage = createMemoryStorage({
                [ONE115_ORGANIZE_JOBS_KEY]: {
                    version: 1,
                    updatedAt: 100_000,
                    jobs: [
                        {
                            id: "j-moves-fallback",
                            accountId: "acc-1",
                            carNum: "SSIS-830",
                            targetFolderId: "shared-root",
                            status: "Done",
                            kind: "folder",
                            resultFolderId: "old-src",
                            verified: true,
                            meta: { code: "SSIS-830" },
                            plan: {
                                flattenPlan: {
                                    enabled: true,
                                    moves: [
                                        { fileId: "m-vid", name: "SSIS-830.mp4", isFolder: false },
                                        { fileId: "m-sub", name: "SSIS-830.srt", isFolder: false },
                                        { fileId: "m-dir", name: "subs", isFolder: true },
                                    ],
                                },
                                renames: [],
                            },
                        },
                    ],
                },
            });
            const h = createServiceHarness({
                storage,
                offline: {
                    listDirectory: vi.fn(async () => ({
                        items: [
                            { fileId: "m-vid", name: "SSIS-830 (1).mp4", isFolder: false, size: 2e9 },
                            { fileId: "m-other", name: "OTHER-111.mp4", isFolder: false, size: 2e9 },
                        ],
                        nextOffset: 2,
                        hasMore: false,
                        total: 2,
                    })),
                },
                serviceOptions: { scrape: { scrapeTarget } },
            });
            activeServices.push(h.service);

            const updated = await h.service.runScrape("j-moves-fallback");
            expect(updated?.scrape?.status).toBe("done");
            expect(scrapeTarget).toHaveBeenCalledWith(expect.objectContaining({
                targetFolderId: "shared-root",
                isSharedDir: true,
                flattened: true,
                videoNames: ["SSIS-830 (1).mp4"],
            }));
        });

        it("preserves existing job.scrape when auto-scrape is disabled, redacts multi-protocol URLs, and clamps Infinity counts to 0", async () => {
            const existingScrape = { status: "partial", uploadedCount: 1, skippedCount: 0, warnings: ["旧警告"], updatedAt: 111_111 };
            const scrapeTarget = vi.fn();
            const storage = createMemoryStorage({
                [ONE115_ORGANIZE_JOBS_KEY]: {
                    version: 1,
                    updatedAt: 100_000,
                    jobs: [
                        {
                            id: "j-keep-scrape",
                            accountId: "acc-1",
                            carNum: "SSIS-840",
                            targetFolderId: "100",
                            status: "PlanReady",
                            kind: "folder",
                            resultFolderId: "f-840",
                            resultFolderName: "SSIS-840",
                            verified: true,
                            meta: { code: "SSIS-840" },
                            scrape: existingScrape,
                            plan: { junk: [], renames: [{ fileId: "v840", originalName: "raw.mp4", targetName: "SSIS-840.mp4", rename: true }] },
                        },
                    ],
                },
            });
            const h = createServiceHarness({
                storage,
                settings: {
                    snapshot: () => ({
                        enable115OfflineAutoOrganize: false,
                        enable115OfflineScrape: false,
                        enable115OfflineFlatten: false,
                        oneOneFiveOfflineMinSizeMb: 150,
                        oneOneFiveRenameTemplate: "${code}",
                        oneOneFiveOfflineFolderTemplate: "${code}",
                    }),
                },
                offline: {
                    listDirectory: vi.fn(async () => ({ items: [{ fileId: "v840", name: "SSIS-840.mp4", isFolder: false, size: 2e9 }], nextOffset: 1, hasMore: false, total: 1 })),
                },
                serviceOptions: { scrape: { scrapeTarget } },
            });
            activeServices.push(h.service);

            const done = await h.service.runRename("j-keep-scrape");
            expect(scrapeTarget).not.toHaveBeenCalled();
            expect(done?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Done);
            expect(done?.scrape).toEqual(existingScrape);

            const sanitized = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-841",
                targetFolderId: "100",
                scrape: {
                    status: "failed",
                    uploadedCount: Infinity,
                    skippedCount: -Infinity,
                    warnings: [
                        "ftp 失败 ftp://user:pass@host/file.jpg",
                        "ftps 失败 ftps://user:pass@host/file.jpg",
                        "file 失败 file:///etc/passwd",
                        "data 失败 data://text/plain,secret",
                        "data 无斜杠 data:image/jpeg;base64,AAAA",
                        "blob 失败 blob://origin/id",
                        "blob 无斜杠 blob:https://origin/uuid-1",
                        "Basic dXNlcjpwYXNz",
                        "authorization: Basic dXNlcjpwYXNz",
                        "保留斜杠 1 // 2",
                    ],
                    updatedAt: 222_222,
                },
            });
            expect(sanitized.scrape).toEqual({
                status: "failed",
                uploadedCount: 0,
                skippedCount: 0,
                warnings: [
                    "ftp 失败 [URL]",
                    "ftps 失败 [URL]",
                    "file 失败 [URL]",
                    "data 失败 [URL]",
                    "data 无斜杠 [URL]",
                    "blob 失败 [URL]",
                    "blob 无斜杠 [URL]",
                    "Basic [REDACTED]",
                    "authorization:[REDACTED] [REDACTED]",
                    "保留斜杠 1 // 2",
                ],
                updatedAt: 222_222,
            });
        });

        it("degrades RATE_LIMITED and non-mismatch AUTH_REQUIRED to Done on auto-scrape paths while propagating account/abort/leadership errors", async () => {
            const degradeCases = [
                { mode: "execution", code: "RATE_LIMITED", message: "请求过于频繁" },
                { mode: "rename", code: "RATE_LIMITED", message: "请求过于频繁" },
                { mode: "execution", code: "AUTH_REQUIRED", message: "需要重新登录" },
                { mode: "rename", code: "AUTH_REQUIRED", message: "需要重新登录" },
            ];
            for (const item of degradeCases) {
                const scrapeTarget = vi.fn(async () => {
                    throw Object.assign(new Error(item.message), { code: item.code });
                });
                const initialJobs = item.mode === "rename"
                    ? [{
                        id: "j-degrade",
                        accountId: "acc-1",
                        carNum: "SSIS-850",
                        targetFolderId: "100",
                        status: "PlanReady",
                        kind: "folder",
                        resultFolderId: "f-850",
                        resultFolderName: "SSIS-850",
                        verified: true,
                        meta: { code: "SSIS-850" },
                        plan: { junk: [], renames: [{ fileId: "v850", originalName: "raw.mp4", targetName: "SSIS-850.mp4", rename: true }] },
                    }]
                    : [];
                const storage = createMemoryStorage(initialJobs.length ? {
                    [ONE115_ORGANIZE_JOBS_KEY]: { version: 1, updatedAt: 100_000, jobs: initialJobs },
                } : {});
                const h = createServiceHarness({
                    storage,
                    settings: {
                        snapshot: () => ({
                            enable115OfflineAutoOrganize: item.mode === "execution",
                            enable115OfflineScrape: true,
                            enable115OfflineFlatten: false,
                            oneOneFiveOfflineMinSizeMb: 150,
                            oneOneFiveRenameTemplate: "${code}",
                            oneOneFiveOfflineFolderTemplate: "${code}",
                        }),
                    },
                    offline: {
                        listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-850", name: "SSIS-850", status: "完成" }] })),
                        listDirectory: vi.fn(async (_p, folderId) => {
                            if (folderId === "100") return { items: [{ folderId: "f-850", name: "SSIS-850", isFolder: true, size: 0 }], nextOffset: 1, hasMore: false, total: 1 };
                            return { items: [{ fileId: "v850", name: "SSIS-850.mp4", isFolder: false, size: 2e9 }], nextOffset: 1, hasMore: false, total: 1 };
                        }),
                    },
                    serviceOptions: { scrape: { scrapeTarget } },
                });
                activeServices.push(h.service);

                let finalJob;
                if (item.mode === "rename") {
                    finalJob = await h.service.runRename("j-degrade");
                } else {
                    const enqueued = await h.service.enqueue({ accountId: "acc-1", carNum: "SSIS-850", taskId: "t-850", targetFolderId: "100", verified: true });
                    await waitUntil(() => {
                        const j = h.service.getJob(enqueued.id);
                        return Boolean(j && ["Done", "Failed", "Blocked", "TimedOut"].includes(j.status));
                    });
                    finalJob = h.service.getJob(enqueued.id);
                }

                expect(scrapeTarget).toHaveBeenCalledTimes(1);
                expect(finalJob?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Done);
                expect(finalJob?.scrape?.status).toBe("failed");
                expect(h.service.hasScrapeTarget(finalJob)).toBe(true);
            }

            const propagateCases = [
                { code: "AUTH_REQUIRED", message: "未检测到有效的 115 登录账号" },
                { code: "ABORTED", message: "操作已取消" },
                { code: "LEADERSHIP_LOST", message: "当前标签页已失去整理领导权" },
            ];
            for (const fatal of propagateCases) {
                const storage = createMemoryStorage({
                    [ONE115_ORGANIZE_JOBS_KEY]: {
                        version: 1,
                        updatedAt: 100_000,
                        jobs: [{
                            id: "j-auto-fatal",
                            accountId: "acc-1",
                            carNum: "SSIS-851",
                            targetFolderId: "100",
                            status: "PlanReady",
                            kind: "folder",
                            resultFolderId: "f-851",
                            resultFolderName: "SSIS-851",
                            verified: true,
                            meta: { code: "SSIS-851" },
                            plan: { junk: [], renames: [] },
                        }],
                    },
                });
                const scrapeTarget = vi.fn(async () => {
                    throw Object.assign(new Error(fatal.message), { code: fatal.code });
                });
                const h = createServiceHarness({
                    storage,
                    settings: {
                        snapshot: () => ({
                            enable115OfflineAutoOrganize: false,
                            enable115OfflineScrape: true,
                            enable115OfflineFlatten: false,
                            oneOneFiveOfflineMinSizeMb: 150,
                            oneOneFiveRenameTemplate: "${code}",
                            oneOneFiveOfflineFolderTemplate: "${code}",
                        }),
                    },
                    offline: {
                        listDirectory: vi.fn(async () => ({ items: [{ fileId: "v851", name: "SSIS-851.mp4", isFolder: false, size: 2e9 }], nextOffset: 1, hasMore: false, total: 1 })),
                    },
                    serviceOptions: { scrape: { scrapeTarget } },
                });
                activeServices.push(h.service);

                await expect(h.service.runRename("j-auto-fatal")).rejects.toThrow();
                expect(h.service.getJob("j-auto-fatal")?.status).not.toBe(ONE115_ORGANIZE_JOB_STATUS.Done);
            }
        });
    });

    describe("PR 3-R1 large directory window, idempotency, picker priority, and scrape diagnostics", () => {
        it("deduplicates active/blocked jobs by accountId + infoHash/taskId/normalized resourceUrl while keeping distinct AVSA-472 magnets", async () => {
            const h = createServiceHarness({ locks: null });
            activeServices.push(h.service);

            const j1 = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "AVSA-472",
                infoHash: "1111111111111111111111111111111111111111",
                resourceUrl: "magnet:?xt=urn:btih:1111111111111111111111111111111111111111&dn=first&tr=udp://a",
                targetFolderId: "100",
            });
            const j1Dup = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "AVSA-472",
                resourceUrl: "  magnet:?xt=urn:btih:1111111111111111111111111111111111111111&dn=other&tr=udp://b  ",
                targetFolderId: "100",
            });
            expect(j1Dup.id).toBe(j1.id);

            const j2 = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "AVSA-472",
                infoHash: "2222222222222222222222222222222222222222",
                resourceUrl: "magnet:?xt=urn:btih:2222222222222222222222222222222222222222&dn=second",
                targetFolderId: "100",
            });
            expect(j2.id).not.toBe(j1.id);
            expect(h.service.getJobs({ accountId: "acc-1" })).toHaveLength(2);

            const jOtherAcc = await h.service.enqueue({
                accountId: "acc-2",
                carNum: "AVSA-472",
                infoHash: "1111111111111111111111111111111111111111",
                targetFolderId: "100",
            });
            expect(jOtherAcc.id).not.toBe(j1.id);

            const jTask1 = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-900",
                taskId: "task-abc",
                targetFolderId: "100",
            });
            const jTaskDup = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-900",
                taskId: "TASK-ABC",
                targetFolderId: "100",
            });
            expect(jTaskDup.id).toBe(jTask1.id);

            const jEd2k1 = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-901",
                resourceUrl: "ed2k://|file|a.mp4|1024|ABCDEF0123456789ABCDEF0123456789|/",
                targetFolderId: "100",
            });
            const jEd2kDup = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-901",
                resourceUrl: "  ed2k://|file|b.mp4|1024|abcdef0123456789abcdef0123456789|h=xyz|/  ",
                targetFolderId: "100",
            });
            expect(jEd2kDup.id).toBe(jEd2k1.id);

            // Terminal Done job allows re-submission of the same magnet.
            const storage = createMemoryStorage({
                [ONE115_ORGANIZE_JOBS_KEY]: {
                    version: ONE115_ORGANIZE_SCHEMA_VERSION,
                    updatedAt: 1000,
                    jobs: [{
                        id: "done-1",
                        accountId: "acc-1",
                        carNum: "AVSA-472",
                        infoHash: "3333333333333333333333333333333333333333",
                        status: ONE115_ORGANIZE_JOB_STATUS.Done,
                        targetFolderId: "100",
                    }],
                },
            });
            const hResubmit = createServiceHarness({ storage, locks: null });
            activeServices.push(hResubmit.service);
            const jAfterDone = await hResubmit.service.enqueue({
                accountId: "acc-1",
                carNum: "AVSA-472",
                infoHash: "3333333333333333333333333333333333333333",
                targetFolderId: "100",
            });
            expect(jAfterDone.id).not.toBe("done-1");
        });

        it("resolves 8606-item directory via 2-page window + searchFilePage with numeric cid under strict 3-gate guard", async () => {
            const total = 8606;
            const nowMs = 1_800_000_000_000;
            const nowSec = String(Math.floor(nowMs / 1000));
            const oldSec = String(Math.floor((nowMs - 300_000) / 1000));
            const listCalls = [];
            const searchCalls = [];

            const make8606Dir = () => async (_p, folderId, opts = {}) => {
                listCalls.push({ folderId, offset: opts.offset || 0, limit: opts.limit || 100 });
                if (folderId === "100") {
                    const offset = opts.offset || 0;
                    const limit = opts.limit || 100;
                    const end = Math.min(total, offset + limit);
                    const items = [];
                    for (let i = offset; i < end; i++) {
                        items.push({ folderId: `svr-${i}`, name: `3dsvr-${i}`, isFolder: true, size: 0, createTime: oldSec });
                    }
                    return { items, nextOffset: end, hasMore: end < total, total, path: "/云下载" };
                }
                if (folderId === "f-avsa-ok") {
                    return { items: [{ fileId: "v-avsa", name: "AVSA-472.mp4", isFolder: false, size: 2_500_000_000 }], nextOffset: 1, hasMore: false, total: 1 };
                }
                return { items: [], nextOffset: 0, hasMore: false, total: 0 };
            };

            // Case 1: Fresh exact taskName match from searchFilePage (filtered locally from foreign folder) auto-claims in <= 2 list pages.
            const hClaim = createServiceHarness({
                serviceOptions: { now: () => nowMs },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-8606-1", name: "AVSA-472-exact-pack", status: "完成" }] })),
                    listDirectory: vi.fn(make8606Dir()),
                    searchFilePage: vi.fn(async (provider, keyword, opts = {}) => {
                        searchCalls.push({ provider, keyword, opts });
                        return {
                            folders: [
                                { folderId: "f-foreign", parentFolderId: "999", name: "AVSA-472-exact-pack", createTime: nowSec, isFolder: true },
                                { folderId: "f-avsa-ok", parentFolderId: "100", name: "AVSA-472-exact-pack", createTime: nowSec, isFolder: true },
                            ],
                            items: [
                                { fileId: "v-foreign", folderId: "999", name: "AVSA-472.mp4", size: 2_000_000_000, createTime: nowSec },
                            ],
                            subtitles: [],
                            hasMore: false,
                        };
                    }),
                },
            });
            activeServices.push(hClaim.service);

            const jClaim = await hClaim.service.enqueue({
                accountId: "acc-1",
                carNum: "AVSA-472",
                taskId: "t-8606-1",
                taskName: "AVSA-472-exact-pack",
                targetFolderId: "100",
                beforeIds: [],
                beforeSnapshotTruncated: true,
            });
            await waitUntil(() => hClaim.service.getJob(jClaim.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(hClaim.service.getJob(jClaim.id)?.resultFolderId).toBe("f-avsa-ok");
            expect(listCalls.filter((c) => c.folderId === "100")).toHaveLength(2);
            expect(searchCalls.length).toBeGreaterThanOrEqual(1);
            for (const call of searchCalls) {
                expect(call.provider).toBe("one115");
                expect(call.opts.cid).toBe("100");
                expect(call.opts.limit).toBe(50);
            }

            // Case 2: Missing createTime or stale createTime MUST block and surface search candidates on top.
            for (const [label, createTime] of [["missing", undefined], ["stale", oldSec]]) {
                const hGuard = createServiceHarness({
                    serviceOptions: { now: () => nowMs },
                    offline: {
                        listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: `t-guard-${label}`, name: "AVSA-472-guard", status: "完成" }] })),
                        listDirectory: vi.fn(make8606Dir()),
                        searchFilePage: vi.fn(async () => ({
                            folders: [{ folderId: `f-guard-${label}`, parentFolderId: "100", name: "AVSA-472-guard", ...(createTime ? { createTime } : {}), isFolder: true }],
                            items: [],
                            subtitles: [],
                            hasMore: false,
                        })),
                    },
                });
                activeServices.push(hGuard.service);
                const jGuard = await hGuard.service.enqueue({
                    accountId: "acc-1",
                    carNum: "AVSA-472",
                    taskId: `t-guard-${label}`,
                    taskName: "AVSA-472-guard",
                    targetFolderId: "100",
                    beforeIds: [],
                    beforeSnapshotTruncated: true,
                });
                await waitUntil(() => hGuard.service.getJob(jGuard.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Blocked);
                const blocked = hGuard.service.getJob(jGuard.id);
                expect(blocked?.blockReason).toBe("before-snapshot-truncated");
                expect(blocked?.ambiguousCandidates[0]).toMatchObject({ id: `f-guard-${label}`, hint: "match-folder", isNew: false });
            }

            // Case 3: Competing legacy before-snapshot-incomplete sibling in same dir blocks auto-claim.
            const storageCompete = createMemoryStorage({
                [ONE115_ORGANIZE_JOBS_KEY]: {
                    version: ONE115_ORGANIZE_SCHEMA_VERSION,
                    updatedAt: nowMs - 1000,
                    jobs: [{
                        id: "legacy-incomplete-sibling",
                        accountId: "acc-1",
                        carNum: "AVSA-472",
                        infoHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                        targetFolderId: "100",
                        status: ONE115_ORGANIZE_JOB_STATUS.Blocked,
                        blockReason: "before-snapshot-incomplete",
                    }],
                },
            });
            const hCompete = createServiceHarness({
                storage: storageCompete,
                serviceOptions: { now: () => nowMs },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-comp-2", name: "AVSA-472-second", status: "完成" }] })),
                    listDirectory: vi.fn(make8606Dir()),
                    searchFilePage: vi.fn(async () => ({
                        folders: [{ folderId: "f-avsa-comp", parentFolderId: "100", name: "AVSA-472-second", createTime: nowSec, isFolder: true }],
                        items: [],
                        subtitles: [],
                        hasMore: false,
                    })),
                },
            });
            activeServices.push(hCompete.service);
            const jComp = await hCompete.service.enqueue({
                accountId: "acc-1",
                carNum: "AVSA-472",
                infoHash: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
                taskId: "t-comp-2",
                taskName: "AVSA-472-second",
                targetFolderId: "100",
                beforeIds: [],
                beforeSnapshotTruncated: true,
            });
            await waitUntil(() => hCompete.service.getJob(jComp.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Blocked);
            expect(hCompete.service.getJob(jComp.id)?.blockReason).toBe("before-snapshot-truncated");
            expect(hCompete.service.getJob(jComp.id)?.ambiguousCandidates[0]).toMatchObject({ id: "f-avsa-comp", hint: "match-folder", isNew: false });
        });

        it("ranks manual candidates by match bucket first (rank115Candidates inside match-file), merges search in picker/selectManualTarget, and heals on retryJob", async () => {
            const h = createServiceHarness({
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-pick", name: "AVSA-472", status: "完成" }] })),
                    listDirectory: vi.fn(async (_p, folderId, opts = {}) => {
                        if (folderId === "100") {
                            const offset = opts.offset || 0;
                            const limit = opts.limit || 100;
                            const items = [];
                            for (let i = offset; i < offset + limit; i++) {
                                items.push({ folderId: `svr-${i}`, name: `3dsvr-${1998 - i}`, isFolder: true, size: 0 });
                            }
                            return { items, nextOffset: offset + limit, hasMore: true, total: 8606, path: "/云下载" };
                        }
                        if (folderId === "f-pick-avsa") {
                            return { items: [{ fileId: "v-1", name: "AVSA-472.mp4", isFolder: false, size: 3_000_000_000 }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                    searchFilePage: vi.fn(async () => ({
                        folders: [{ folderId: "f-pick-avsa", parentFolderId: "100", name: "AVSA-472", isFolder: true }],
                        items: [
                            { fileId: "f-trailer", folderId: "100", name: "AVSA-472-trailer.mp4", size: 90_000_000 },
                            { fileId: "f-main", folderId: "100", name: "AVSA-472.mp4", size: 4_000_000_000 },
                        ],
                        subtitles: [],
                        hasMore: false,
                    })),
                },
            });
            activeServices.push(h.service);

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "AVSA-472",
                taskId: "t-pick",
                targetFolderId: "100",
                beforeIds: ["f-pick-avsa", "f-main", "f-trailer"],
                beforeSnapshotTruncated: true,
            });
            await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Blocked);

            // Direct buildManualCandidates ordering: match-folder > match-file (ranked by main > trailer) > misc > other-code
            const builtIncomplete = h.service.buildManualCandidates(
                [
                    { folderId: "o1", name: "3dsvr-1998", isFolder: true, size: 0 },
                    { fileId: "m1", name: "notes.txt", isFolder: false, size: 10 },
                    { fileId: "f-trailer", name: "AVSA-472-trailer.mp4", isFolder: false, size: 90_000_000 },
                    { fileId: "f-main", name: "AVSA-472.mp4", isFolder: false, size: 4_000_000_000 },
                    { folderId: "d-match", name: "AVSA-472", isFolder: true, size: 0 },
                ],
                new Set(["d-match", "f-main", "f-trailer"]),
                job,
                "AVSA-472",
                { snapshotIncomplete: true },
            );
            expect(builtIncomplete.map((c) => c.id)).toEqual(["d-match", "f-main", "f-trailer", "m1", "o1"]);
            expect(builtIncomplete.every((c) => c.isNew === false)).toBe(true);

            // listManualTargetCandidates keeps AVSA-472 ahead of 50 3dsvr-* entries.
            const listed = await h.service.listManualTargetCandidates(job.id);
            expect(listed).toHaveLength(50);
            expect(listed.slice(0, 3).map((c) => c.id)).toEqual(["f-pick-avsa", "f-main", "f-trailer"]);
            expect(listed.every((c) => c.isNew === false)).toBe(true);

            // selectManualTarget finds ID missing from 2-page window via searchDirectoryCandidates without scanning 50 pages.
            await expect(h.service.selectManualTarget(job.id, { itemIds: ["missing-id"] })).rejects.toMatchObject({ code: "MANUAL_TARGET_NOT_FOUND" });
            const picked = await h.service.selectManualTarget(job.id, { itemIds: ["f-pick-avsa"] });
            expect(picked?.resultFolderId).toBe("f-pick-avsa");
            expect(picked?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Settling);
            await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);

            // retryJob clears stale ambiguousCandidates / error fields / finishedAt and re-enters windowed + search resolution.
            const nowMs = Date.now();
            let searchReturnsFresh = false;
            const hRetry = createServiceHarness({
                serviceOptions: { now: () => nowMs },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-retry-win", name: "AVSA-472-heal", status: "完成" }] })),
                    listDirectory: vi.fn(async (_p, folderId, opts = {}) => {
                        if (folderId === "100") {
                            const offset = opts.offset || 0;
                            const limit = opts.limit || 100;
                            const items = [];
                            for (let i = offset; i < offset + limit; i++) {
                                items.push({ folderId: `old-${i}`, name: `3dsvr-${i}`, isFolder: true, size: 0 });
                            }
                            return { items, nextOffset: offset + limit, hasMore: true, total: 8606, path: "/云下载" };
                        }
                        if (folderId === "f-heal") {
                            return { items: [{ fileId: "v-heal", name: "AVSA-472.mp4", isFolder: false, size: 3_000_000_000 }], nextOffset: 1, hasMore: false, total: 1 };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                    searchFilePage: vi.fn(async () => ({
                        folders: searchReturnsFresh
                            ? [{ folderId: "f-heal", parentFolderId: "100", name: "AVSA-472-heal", createTime: String(Math.floor(nowMs / 1000)), isFolder: true }]
                            : [],
                        items: [],
                        subtitles: [],
                        hasMore: false,
                    })),
                },
            });
            activeServices.push(hRetry.service);
            const jRetry = await hRetry.service.enqueue({
                accountId: "acc-1",
                carNum: "AVSA-472",
                taskId: "t-retry-win",
                taskName: "AVSA-472-heal",
                targetFolderId: "100",
                beforeIds: [],
                beforeSnapshotTruncated: true,
            });
            await waitUntil(() => hRetry.service.getJob(jRetry.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Blocked);
            expect(hRetry.service.getJob(jRetry.id)?.blockReason).toBe("before-snapshot-truncated");
            searchReturnsFresh = true;
            const retried = await hRetry.service.retryJob(jRetry.id);
            expect(retried?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Queued);
            expect(retried?.ambiguousCandidates).toEqual([]);
            expect(retried?.blockReason).toBe("");
            expect(retried?.finishedAt).toBeNull();
            await waitUntil(() => hRetry.service.getJob(jRetry.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(hRetry.service.getJob(jRetry.id)?.resultFolderId).toBe("f-heal");
        });

        it("formats redacted OSS 403 details and preserves error.scrapeSummary on non-propagating scrape failures", async () => {
            const ossError = Object.assign(new Error("OSS 签名校验失败（HTTP 403） <StringToSign>SECRET_STS</StringToSign> <SignatureProvided>SIG</SignatureProvided> <OSSAccessKeyId>AKID</OSSAccessKeyId> <Message>raw msg</Message> Basic dXNlcjpwYXNz ?OSSAccessKeyId=AK&Signature=SIG&Expires=999"), {
                code: "OPERATION_FAILED",
                details: {
                    status: 403,
                    domain: "fhnfile.oss-cn-shenzhen.aliyuncs.com",
                    step: "upload-oss",
                    ossCode: "SignatureDoesNotMatch",
                    ossRequestId: "REQ-1234-ABCD",
                    responseClass: "xml",
                },
                scrapeSummary: Object.freeze({
                    status: "partial",
                    uploadedCount: 2,
                    skippedCount: 1,
                    warnings: Object.freeze([
                        "movie.nfo 上传超时（TIMEOUT）",
                        "poster.jpg OSS 403 Basic dXNlcjpwYXNz https://example.com/p?Signature=SIG&OSSAccessKeyId=AK",
                    ]),
                    updatedAt: 1_700_000_000_000,
                }),
            });

            const h = createServiceHarness({
                settings: { snapshot: () => ({ enable115OfflineScrape: true }) },
                offline: {
                    listDirectory: vi.fn(async () => ({ items: [{ fileId: "v-1", name: "JQJ-020.mp4", isFolder: false, size: 2e9 }], nextOffset: 1, hasMore: false, total: 1 })),
                },
                serviceOptions: {
                    scrape: {
                        scrapeTarget: vi.fn(async () => { throw ossError; }),
                    },
                },
            });
            activeServices.push(h.service);

            const summaryText = h.service.formatOrganizeFailureSummary(ossError);
            expect(summaryText).toContain("upload-oss");
            expect(summaryText).toContain("fhnfile.oss-cn-shenzhen.aliyuncs.com");
            expect(summaryText).toContain("HTTP 403");
            expect(summaryText).toContain("SignatureDoesNotMatch");
            expect(summaryText).toContain("req=REQ-1234-ABCD");
            expect(summaryText).toContain("xml");
            expect(summaryText).not.toContain("SECRET_STS");
            expect(summaryText).not.toContain("dXNlcjpwYXNz");
            expect(summaryText).not.toContain("Signature=SIG");
            expect(summaryText).not.toContain("raw msg");

            const job = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "JQJ-020",
                targetFolderId: "100",
            });
            await h.service.updateJob(job.id, (draft) => {
                draft.kind = "folder";
                draft.resultFolderId = "f-jqj";
                draft.resultFolderName = "JQJ-020";
            });
            const readyJob = h.service.getJob(job.id);
            expect(readyJob).toBeTruthy();
            const scrapeOut = await h.service.withExclusiveLeadership((scope) => h.service.runScrapeForJob(readyJob, scope));
            expect(scrapeOut).toMatchObject({
                status: "partial",
                uploadedCount: 2,
                skippedCount: 1,
                updatedAt: 1_700_000_000_000,
            });
            expect(scrapeOut?.warnings[0]).toContain("TIMEOUT");
            expect(scrapeOut?.warnings[1]).not.toContain("dXNlcjpwYXNz");
            expect(scrapeOut?.warnings[1]).not.toContain("Signature=SIG");
        });

        it("redacts attributed, unclosed, mixed-case, and self-closing XML tags linearly without ReDoS", () => {
            const h = createServiceHarness({ locks: null });
            activeServices.push(h.service);

            const cases = [
                ['<Message attr="x">XMLATTR</Message>', "XMLATTR", "<Message>[REDACTED]</Message>"],
                ['<StringToSign xmlns="x">ATTR_STS</StringToSign>', "ATTR_STS", "<StringToSign>[REDACTED]</StringToSign>"],
                ["<STRINGTOSIGN foo=1>RAW</STRINGTOSIGN>", "RAW", "<StringToSign>[REDACTED]</StringToSign>"],
                ['<Message attr="a>b">GTSEC</Message>', "GTSEC", "<Message>[REDACTED]</Message>"],
                ["<Message>XMLUNCLOSED", "XMLUNCLOSED", "<Message>[REDACTED]</Message>"],
                ["<stringtosign>MIXED_UNCLOSED", "MIXED_UNCLOSED", "<StringToSign>[REDACTED]</StringToSign>"],
                ["err <Message>part1 <Message>part2", "part1", "err <Message>[REDACTED]</Message>"],
                ['<Message attr="unclosed', "unclosed", "<Message>[REDACTED]</Message>"],
                ['<OSSAccessKeyId id="AKSECRET"/>', "AKSECRET", "<OSSAccessKeyId>[REDACTED]</OSSAccessKeyId>"],
                ['<AWSAccessKeyId>AWS_SECRET</AWSAccessKeyId>', "AWS_SECRET", "<AWSAccessKeyId>[REDACTED]</AWSAccessKeyId>"],
                ['<AWSAccessKeyId id="AWS_ATTR"/>', "AWS_ATTR", "<AWSAccessKeyId>[REDACTED]</AWSAccessKeyId>"],
                ['<Message id="M_SELF"/>', "M_SELF", "<Message>[REDACTED]</Message>"],
                ['<StringToSignBytes>KEEP_ME</StringToSignBytes>', null, "<StringToSignBytes>KEEP_ME</StringToSignBytes>"],
            ];

            for (const [input, secret, expected] of cases) {
                const out = h.service.formatOrganizeFailureSummary(new Error(input));
                expect(out).toBe(expected);
                if (secret) expect(out).not.toContain(secret);
            }

            // Ensure repeated unclosed tags complete linearly without catastrophic backtracking.
            for (const payload of ["<Message>".repeat(4000), "<Message>a".repeat(4000), "<Message>".repeat(20000)]) {
                const start = performance.now();
                const out = h.service.formatOrganizeFailureSummary(new Error(payload));
                const elapsedMs = performance.now() - start;
                expect(out).toBe("<Message>[REDACTED]</Message>");
                expect(elapsedMs).toBeLessThan(500);
            }
        });

        it("whitelists numeric HTTP status codes in formatOrganizeFailureSummary", () => {
            const h = createServiceHarness({ locks: null });
            activeServices.push(h.service);

            const polluted = Object.assign(new Error("OSS 上传被拒绝"), {
                details: {
                    step: "upload-oss",
                    domain: "example.oss.aliyuncs.com",
                    status: "403 <Message>LEAKED_UNCLOSED",
                    ossCode: "AccessDenied",
                    responseClass: "xml",
                },
            });
            const outPolluted = h.service.formatOrganizeFailureSummary(polluted);
            expect(outPolluted).not.toContain("LEAKED_UNCLOSED");
            expect(outPolluted).not.toContain("HTTP 403");
            expect(outPolluted).toContain("AccessDenied");

            const pollutedLegacy = Object.assign(new Error("解析失败"), {
                details: {
                    status: "502 <Message>BAD_STATUS",
                    contentType: "text/html",
                    bodyLength: 12,
                },
            });
            const outLegacy = h.service.formatOrganizeFailureSummary(pollutedLegacy);
            expect(outLegacy).not.toContain("BAD_STATUS");
            expect(outLegacy).toContain("[HTTP ? · text/html · len=12]");

            const validNum = Object.assign(new Error("OSS 拒绝"), {
                details: { step: "upload-oss", status: 403, responseClass: "xml" },
            });
            expect(h.service.formatOrganizeFailureSummary(validNum)).toContain("HTTP 403");

            const validStr = Object.assign(new Error("OSS 拒绝"), {
                details: { step: "upload-oss", status: " 503 ", responseClass: "xml" },
            });
            expect(h.service.formatOrganizeFailureSummary(validStr)).toContain("HTTP 503");

            const invalidRange = Object.assign(new Error("OSS 拒绝"), {
                details: { step: "upload-oss", status: 999, responseClass: "xml" },
            });
            expect(h.service.formatOrganizeFailureSummary(invalidRange)).not.toContain("HTTP 999");
        });

        it("blocks large-directory auto-claim when job.createdAt is missing, zero, or NaN", async () => {
            const old2020Sec = String(Math.floor(Date.UTC(2020, 0, 1) / 1000));
            for (const badCreatedAt of [0, undefined, NaN]) {
                const storage = createMemoryStorage({
                    [ONE115_ORGANIZE_JOBS_KEY]: {
                        version: ONE115_ORGANIZE_SCHEMA_VERSION,
                        updatedAt: 1000,
                        jobs: [{
                            id: `bad-ts-${String(badCreatedAt)}`,
                            accountId: "acc-1",
                            carNum: "AVSA-472",
                            taskId: `t-bad-ts-${String(badCreatedAt)}`,
                            taskName: "AVSA-472-old",
                            targetFolderId: "100",
                            beforeIds: [],
                            beforeSnapshotTruncated: true,
                            status: ONE115_ORGANIZE_JOB_STATUS.Queued,
                            ...(badCreatedAt !== undefined ? { createdAt: badCreatedAt } : {}),
                        }],
                    },
                });
                const h = createServiceHarness({
                    storage,
                    offline: {
                        listTasks: vi.fn(async () => ({
                            page: 1,
                            total: 1,
                            items: [{ id: `t-bad-ts-${String(badCreatedAt)}`, name: "AVSA-472-old", status: "完成" }],
                        })),
                        listDirectory: vi.fn(async () => ({
                            items: [{ folderId: "old-2020", name: "AVSA-472-old", isFolder: true, size: 0, createTime: old2020Sec }],
                            nextOffset: 1,
                            hasMore: true,
                            total: 8606,
                        })),
                        searchFilePage: vi.fn(async () => ({
                            folders: [{ folderId: "old-2020", parentFolderId: "100", name: "AVSA-472-old", createTime: old2020Sec, isFolder: true }],
                            items: [],
                            subtitles: [],
                            hasMore: false,
                        })),
                    },
                });
                activeServices.push(h.service);

                const jobId = `bad-ts-${String(badCreatedAt)}`;
                h.service.start();
                await waitUntil(() => h.service.getJob(jobId)?.status === ONE115_ORGANIZE_JOB_STATUS.Blocked);
                const blocked = h.service.getJob(jobId);
                expect(blocked?.blockReason).toBe("before-snapshot-truncated");
                expect(blocked?.ambiguousCandidates[0]).toMatchObject({ id: "old-2020", hint: "match-folder", isNew: false });
            }
        });

        it("normalizes RFC 4648 base32 btih to hex, rejects overlong 42-char hex, and handles ed2k without trailing pipe", async () => {
            const h = createServiceHarness({ locks: null });
            activeServices.push(h.service);

            // Independent RFC 4648 test vectors:
            // hex 0102030405060708090a0b0c0d0e0f1011121314 <-> base32 AEBAGBAFAYDQQCIKBMGA2DQPCAIREEYU
            const jBase32 = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "AVSA-472",
                resourceUrl: "magnet:?xt=urn:btih:AEBAGBAFAYDQQCIKBMGA2DQPCAIREEYU&dn=base32",
                targetFolderId: "100",
            });
            expect(jBase32.infoHash).toBe("0102030405060708090a0b0c0d0e0f1011121314");

            const jHexDup = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "AVSA-472",
                resourceUrl: "magnet:?xt=urn:btih:0102030405060708090a0b0c0d0e0f1011121314&tr=udp://tracker",
                targetFolderId: "100",
            });
            expect(jHexDup.id).toBe(jBase32.id);

            // Overlong 42-char hex must not be truncated to collide with valid 40-char hash.
            const jOverlong = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "AVSA-472",
                resourceUrl: "magnet:?xt=urn:btih:0102030405060708090a0b0c0d0e0f1011121314ff&dn=overlong",
                targetFolderId: "100",
            });
            expect(jOverlong.infoHash).toBe("");
            expect(jOverlong.id).not.toBe(jBase32.id);

            // ed2k without trailing pipe deduplicates with trailing-pipe form and normalizes case.
            const jEd2kNoPipe = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-902",
                resourceUrl: "ed2k://|file|a.mp4|2048|ABCDEF0123456789ABCDEF0123456789",
                targetFolderId: "100",
            });
            const jEd2kWithPipe = await h.service.enqueue({
                accountId: "acc-1",
                carNum: "SSIS-902",
                resourceUrl: "ed2k://|file|renamed.mp4|2048|abcdef0123456789abcdef0123456789|/",
                targetFolderId: "100",
            });
            expect(jEd2kWithPipe.id).toBe(jEd2kNoPipe.id);
        });

        it("blocks auto-claim when competing sibling is blocked with before-snapshot-truncated or before-snapshot-failed", async () => {
            const nowMs = 1_800_000_000_000;
            const nowSec = String(Math.floor(nowMs / 1000));
            for (const siblingReason of ["before-snapshot-truncated", "before-snapshot-failed"]) {
                const storage = createMemoryStorage({
                    [ONE115_ORGANIZE_JOBS_KEY]: {
                        version: ONE115_ORGANIZE_SCHEMA_VERSION,
                        updatedAt: nowMs - 1000,
                        jobs: [{
                            id: `sib-${siblingReason}`,
                            accountId: "acc-1",
                            carNum: "AVSA-472",
                            infoHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                            targetFolderId: "100",
                            status: ONE115_ORGANIZE_JOB_STATUS.Blocked,
                            blockReason: siblingReason,
                        }],
                    },
                });
                const h = createServiceHarness({
                    storage,
                    serviceOptions: { now: () => nowMs },
                    offline: {
                        listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: `t-sib-${siblingReason}`, name: "AVSA-472-exact", status: "完成" }] })),
                        listDirectory: vi.fn(async () => ({
                            items: [{ folderId: "f-exact", name: "AVSA-472-exact", isFolder: true, size: 0, createTime: nowSec }],
                            nextOffset: 1,
                            hasMore: true,
                            total: 8606,
                        })),
                        searchFilePage: vi.fn(async () => ({
                            folders: [{ folderId: "f-exact", parentFolderId: "100", name: "AVSA-472-exact", createTime: nowSec, isFolder: true }],
                            items: [],
                            subtitles: [],
                            hasMore: false,
                        })),
                    },
                });
                activeServices.push(h.service);

                const job = await h.service.enqueue({
                    accountId: "acc-1",
                    carNum: "AVSA-472",
                    infoHash: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
                    taskId: `t-sib-${siblingReason}`,
                    taskName: "AVSA-472-exact",
                    targetFolderId: "100",
                    beforeIds: [],
                    beforeSnapshotTruncated: siblingReason === "before-snapshot-truncated",
                    beforeSnapshotFailed: siblingReason === "before-snapshot-failed",
                });
                await waitUntil(() => h.service.getJob(job.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Blocked);
                expect(h.service.getJob(job.id)?.blockReason).toBe(siblingReason);
                expect(h.service.getJob(job.id)?.ambiguousCandidates[0]).toMatchObject({ id: "f-exact", hint: "match-folder", isNew: false });
            }
        });

        it("excludes IDs already claimed by same-directory siblings from large-directory auto-claim", async () => {
            const nowMs = 1_800_000_000_000;
            const nowSec = String(Math.floor(nowMs / 1000));

            const runScenario = async ({ sibling, secondTaskName, folders, items = [] }) => {
                const storage = createMemoryStorage({
                    [ONE115_ORGANIZE_JOBS_KEY]: {
                        version: ONE115_ORGANIZE_SCHEMA_VERSION,
                        updatedAt: nowMs - 1000,
                        jobs: [sibling],
                    },
                });
                const h = createServiceHarness({
                    storage,
                    serviceOptions: { now: () => nowMs },
                    offline: {
                        listTasks: vi.fn(async () => ({
                            page: 1,
                            total: 1,
                            items: [{ id: "t-second", name: secondTaskName, status: "完成" }],
                        })),
                        listDirectory: vi.fn(async (_p, folderId) => {
                            if (folderId === "100") {
                                return {
                                    items: [...folders, ...items],
                                    nextOffset: folders.length + items.length,
                                    hasMore: true,
                                    total: 8606,
                                };
                            }
                            if (folderId === "f-b") {
                                return {
                                    items: [{ fileId: "v-b", name: "AVSA-472.mp4", isFolder: false, size: 2_500_000_000 }],
                                    nextOffset: 1,
                                    hasMore: false,
                                    total: 1,
                                };
                            }
                            return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                        }),
                        searchFilePage: vi.fn(async () => ({
                            folders,
                            items,
                            subtitles: [],
                            hasMore: false,
                        })),
                    },
                });
                activeServices.push(h.service);
                const job = await h.service.enqueue({
                    accountId: "acc-1",
                    carNum: "AVSA-472",
                    infoHash: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
                    taskId: "t-second",
                    taskName: secondTaskName,
                    targetFolderId: "100",
                    beforeIds: [],
                    beforeSnapshotTruncated: true,
                });
                await waitUntil(() => {
                    const status = h.service.getJob(job.id)?.status;
                    return status === ONE115_ORGANIZE_JOB_STATUS.Blocked || status === ONE115_ORGANIZE_JOB_STATUS.PlanReady;
                });
                return h.service.getJob(job.id);
            };

            const folderA = { folderId: "f-a", parentFolderId: "100", name: "AVSA-472", isFolder: true, size: 0, createTime: nowSec };
            const folderB = { folderId: "f-b", parentFolderId: "100", name: "AVSA-472-other", isFolder: true, size: 0, createTime: nowSec };

            // 1. Sibling already Done/PlanReady/Settling holding resultFolderId "f-a"; second taskName differs -> Blocked (must not steal f-a).
            for (const sibStatus of [ONE115_ORGANIZE_JOB_STATUS.Done, ONE115_ORGANIZE_JOB_STATUS.PlanReady, ONE115_ORGANIZE_JOB_STATUS.Settling]) {
                const job = await runScenario({
                    sibling: {
                        id: `sib-folder-${sibStatus}`,
                        accountId: "acc-1",
                        carNum: "AVSA-472",
                        infoHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                        taskName: "AVSA-472",
                        targetFolderId: "100",
                        status: sibStatus,
                        kind: "folder",
                        resultFolderId: "f-a",
                        resultFolderName: "AVSA-472",
                    },
                    secondTaskName: "AVSA-472-other",
                    folders: [folderA],
                });
                expect(job?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Blocked);
                expect(job?.blockReason).toBe("before-snapshot-truncated");
                expect(job?.resultFolderId).toBe("");
            }

            // 2. Both taskName strictly equal "AVSA-472" and only "f-a" exists -> Blocked (exactNameHits must not steal f-a).
            const exactSameBlocked = await runScenario({
                sibling: {
                    id: "sib-exact-folder",
                    accountId: "acc-1",
                    carNum: "AVSA-472",
                    infoHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                    taskName: "AVSA-472",
                    targetFolderId: "100",
                    status: ONE115_ORGANIZE_JOB_STATUS.Done,
                    kind: "folder",
                    resultFolderId: "f-a",
                    resultFolderName: "AVSA-472",
                },
                secondTaskName: "AVSA-472",
                folders: [folderA],
            });
            expect(exactSameBlocked?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Blocked);
            expect(exactSameBlocked?.resultFolderId).toBe("");

            // 3. Positive control: unclaimed fresh "f-b" alongside claimed "f-a" -> claims "f-b".
            const claimedB = await runScenario({
                sibling: {
                    id: "sib-claimed-a",
                    accountId: "acc-1",
                    carNum: "AVSA-472",
                    infoHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                    taskName: "AVSA-472",
                    targetFolderId: "100",
                    status: ONE115_ORGANIZE_JOB_STATUS.Done,
                    kind: "folder",
                    resultFolderId: "f-a",
                    resultFolderName: "AVSA-472",
                },
                secondTaskName: "AVSA-472-other",
                folders: [folderA, folderB],
            });
            expect(claimedB?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(claimedB?.resultFolderId).toBe("f-b");

            // 4. Sibling holding resultItemId / bundleItemIds must not be stolen by second exactNameHits.
            const fileA = { fileId: "file-a", folderId: "100", name: "AVSA-472.mp4", isFolder: false, size: 2_500_000_000, createTime: nowSec };
            const singleItemBlocked = await runScenario({
                sibling: {
                    id: "sib-single-file",
                    accountId: "acc-1",
                    carNum: "AVSA-472",
                    infoHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                    taskName: "AVSA-472.mp4",
                    targetFolderId: "100",
                    status: ONE115_ORGANIZE_JOB_STATUS.Done,
                    kind: "flat",
                    resultItemId: "file-a",
                    resultItemName: "AVSA-472.mp4",
                },
                secondTaskName: "AVSA-472.mp4",
                folders: [],
                items: [fileA],
            });
            expect(singleItemBlocked?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Blocked);
            expect(singleItemBlocked?.resultItemId).toBe("");

            const bundleItemBlocked = await runScenario({
                sibling: {
                    id: "sib-bundle-file",
                    accountId: "acc-1",
                    carNum: "AVSA-472",
                    infoHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                    taskName: "AVSA-472.mp4",
                    targetFolderId: "100",
                    status: ONE115_ORGANIZE_JOB_STATUS.PlanReady,
                    kind: "flat-bundle",
                    bundleItemIds: ["file-a"],
                },
                secondTaskName: "AVSA-472.mp4",
                folders: [],
                items: [fileA],
            });
            expect(bundleItemBlocked?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Blocked);
            expect(bundleItemBlocked?.resultItemId).toBe("");
        });

        it("enforces fail-closed timestamp parsing in large-directory auto-claim", async () => {
            const runTimestampCase = async ({ nowMs, createTime, suffix }) => {
                const h = createServiceHarness({
                    serviceOptions: { now: () => nowMs },
                    offline: {
                        listTasks: vi.fn(async () => ({
                            page: 1,
                            total: 1,
                            items: [{ id: `t-ts-${suffix}`, name: `AVSA-472-${suffix}`, status: "完成" }],
                        })),
                        listDirectory: vi.fn(async (_p, folderId) => {
                            if (folderId === "100") {
                                return {
                                    items: [{ folderId: `old-${suffix}`, name: "3dsvr-0", isFolder: true, size: 0, createTime: "1000" }],
                                    nextOffset: 1,
                                    hasMore: true,
                                    total: 8606,
                                };
                            }
                            if (folderId === `f-${suffix}`) {
                                return {
                                    items: [{ fileId: `v-${suffix}`, name: "AVSA-472.mp4", isFolder: false, size: 2_500_000_000 }],
                                    nextOffset: 1,
                                    hasMore: false,
                                    total: 1,
                                };
                            }
                            return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                        }),
                        searchFilePage: vi.fn(async () => ({
                            folders: [{ folderId: `f-${suffix}`, parentFolderId: "100", name: `AVSA-472-${suffix}`, createTime, isFolder: true }],
                            items: [],
                            subtitles: [],
                            hasMore: false,
                        })),
                    },
                });
                activeServices.push(h.service);
                const job = await h.service.enqueue({
                    accountId: "acc-1",
                    carNum: "AVSA-472",
                    taskId: `t-ts-${suffix}`,
                    taskName: `AVSA-472-${suffix}`,
                    targetFolderId: "100",
                    beforeIds: [],
                    beforeSnapshotTruncated: true,
                });
                await waitUntil(() => {
                    const status = h.service.getJob(job.id)?.status;
                    return status === ONE115_ORGANIZE_JOB_STATUS.Blocked || status === ONE115_ORGANIZE_JOB_STATUS.PlanReady;
                });
                return h.service.getJob(job.id);
            };

            // Reject date-only string, timezone-less datetime string, negative sentinel, and zero sentinel.
            const rejectedCases = [
                { suffix: "date-only", nowMs: Date.UTC(2026, 11, 22, 0, 1, 0), createTime: "2026-12-22" },
                { suffix: "local-dt", nowMs: new Date(2026, 11, 22, 16, 36, 10).getTime(), createTime: "2026-12-22 16:36" },
                { suffix: "negative", nowMs: 1_800_000_000_000, createTime: "-1" },
                { suffix: "zero-pad", nowMs: 1_800_000_000_000, createTime: "0000000000" },
            ];
            for (const c of rejectedCases) {
                const job = await runTimestampCase(c);
                expect(job?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Blocked);
                expect(job?.blockReason).toBe("before-snapshot-truncated");
            }

            // Accept explicit-timezone ISO-8601 and Unix seconds/milliseconds (numeric & string).
            const baseIsoMs = Date.UTC(2026, 11, 22, 8, 36, 0);
            const acceptedCases = [
                { suffix: "iso-z", nowMs: baseIsoMs + 10_000, createTime: "2026-12-22T08:36:00Z" },
                { suffix: "iso-offset", nowMs: baseIsoMs + 10_000, createTime: "2026-12-22T16:36+08:00" },
                { suffix: "unix-sec-num", nowMs: 1_800_000_000_000, createTime: 1_799_999_990 },
                { suffix: "unix-ms-str", nowMs: 1_800_000_000_000, createTime: "1799999990000" },
            ];
            for (const c of acceptedCases) {
                const job = await runTimestampCase(c);
                expect(job?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.PlanReady);
                expect(job?.resultFolderId).toBe(`f-${c.suffix}`);
            }
        });

        it("passes numeric cid only for numeric targetFolderId and keeps local parentFolderId/folderId filtering", async () => {
            const searchCalls = [];
            const h = createServiceHarness({
                offline: {
                    searchFilePage: vi.fn(async (provider, keyword, opts = {}) => {
                        searchCalls.push({ provider, keyword, opts });
                        return {
                            folders: [
                                { folderId: "f-foreign", parentFolderId: "999", name: "AVSA-472", isFolder: true },
                                { folderId: "f-num-ok", parentFolderId: "100", name: "AVSA-472", isFolder: true },
                                { folderId: "f-alpha-ok", parentFolderId: "dir-alpha", name: "AVSA-472", isFolder: true },
                            ],
                            items: [
                                { fileId: "v-foreign", folderId: "999", name: "AVSA-472.mp4", size: 2_000_000_000 },
                                { fileId: "v-num-ok", folderId: "100", name: "AVSA-472.mp4", size: 2_000_000_000 },
                            ],
                            subtitles: [],
                            hasMore: false,
                        };
                    }),
                },
            });
            activeServices.push(h.service);

            const numericHits = await h.service.withExclusiveLeadership((scope) => h.service.searchDirectoryCandidates(
                { id: "j-num", targetFolderId: "100", taskName: "AVSA-472" },
                "AVSA-472",
                scope,
            ));
            expect(searchCalls[0].provider).toBe("one115");
            expect(searchCalls[0].opts.cid).toBe("100");
            expect(numericHits.map((x) => (x.isFolder ? x.folderId : x.fileId))).toEqual(["f-num-ok", "v-num-ok"]);

            searchCalls.length = 0;
            const alphaHits = await h.service.withExclusiveLeadership((scope) => h.service.searchDirectoryCandidates(
                { id: "j-alpha", targetFolderId: "dir-alpha", taskName: "AVSA-472" },
                "AVSA-472",
                scope,
            ));
            expect(searchCalls[0].provider).toBe("one115");
            expect(searchCalls[0].opts).not.toHaveProperty("cid");
            expect(alphaHits.map((x) => (x.isFolder ? x.folderId : x.fileId))).toEqual(["f-alpha-ok"]);
        });

        it("avoids pagination fingerprint collisions when filenames contain slash and pipe characters", async () => {
            const page0 = [{ fileId: "1", folderId: "2", name: "a|b/c/d" }];
            const page1 = [
                { fileId: "1", folderId: "2", name: "a" },
                { fileId: "b", folderId: "c", name: "d" },
            ];
            const h = createServiceHarness({
                offline: {
                    listDirectory: vi.fn(async (_p, _folderId, opts = {}) => {
                        if ((opts.offset || 0) === 0) {
                            return { items: page0, nextOffset: 1, hasMore: true, total: 3, path: "/云下载" };
                        }
                        return { items: page1, nextOffset: 3, hasMore: false, total: 3, path: "/云下载" };
                    }),
                },
            });
            activeServices.push(h.service);

            const res = await h.service.withExclusiveLeadership((scope) => h.service.listDirectoryPages("100", 5, scope));
            expect(res.complete).toBe(true);
            expect(res.items).toHaveLength(3);
            expect(res.items.map((item) => item.name)).toEqual(["a|b/c/d", "a", "d"]);
        });

        it("splits claimedRootIds and claimedMergedChildIds in full-snapshot resolution without killing shared merged folders", async () => {
            const nowMs = 1_800_000_000_000;

            // 1. Full snapshot: sibling (non-merged) holds f-a; second AVSA-472 magnet must not steal f-a.
            const storageFullRoot = createMemoryStorage({
                [ONE115_ORGANIZE_JOBS_KEY]: {
                    version: ONE115_ORGANIZE_SCHEMA_VERSION,
                    updatedAt: nowMs - 1000,
                    jobs: [{
                        id: "sib-full-folder",
                        accountId: "acc-1",
                        carNum: "AVSA-472",
                        infoHash: "1111111111111111111111111111111111111111",
                        taskName: "AVSA-472",
                        targetFolderId: "100",
                        status: ONE115_ORGANIZE_JOB_STATUS.PlanReady,
                        kind: "folder",
                        resultFolderId: "f-a",
                        resultFolderName: "AVSA-472",
                    }],
                },
            });
            const hFullRoot = createServiceHarness({
                storage: storageFullRoot,
                serviceOptions: { now: () => nowMs },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-2", name: "AVSA-472", status: "完成" }] })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: [{ folderId: "f-a", name: "AVSA-472", isFolder: true, size: 0 }],
                                nextOffset: 1,
                                hasMore: false,
                                total: 1,
                            };
                        }
                        if (folderId === "f-a") {
                            return {
                                items: [{ fileId: "v-a", name: "AVSA-472.mp4", isFolder: false, size: 2_500_000_000 }],
                                nextOffset: 1,
                                hasMore: false,
                                total: 1,
                            };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(hFullRoot.service);
            const jFullRoot = await hFullRoot.service.enqueue({
                accountId: "acc-1",
                carNum: "AVSA-472",
                infoHash: "2222222222222222222222222222222222222222",
                taskId: "t-2",
                taskName: "AVSA-472",
                targetFolderId: "100",
                beforeIds: [],
            });
            await waitUntil(() => {
                const status = hFullRoot.service.getJob(jFullRoot.id)?.status;
                return status === ONE115_ORGANIZE_JOB_STATUS.Blocked || status === ONE115_ORGANIZE_JOB_STATUS.PlanReady;
            });
            expect(hFullRoot.service.getJob(jFullRoot.id)?.status).toBe(ONE115_ORGANIZE_JOB_STATUS.Blocked);
            expect(hFullRoot.service.getJob(jFullRoot.id)?.blockReason).toBe("result-not-found");
            expect(hFullRoot.service.getJob(jFullRoot.id)?.resultFolderId).toBe("");

            // 1b. Positive control in full snapshot: when f-a (claimed) and f-b (unclaimed) coexist for two AVSA-472 magnets, second job claims f-b.
            const hFullClaimB = createServiceHarness({
                storage: createMemoryStorage({
                    [ONE115_ORGANIZE_JOBS_KEY]: {
                        version: ONE115_ORGANIZE_SCHEMA_VERSION,
                        updatedAt: nowMs - 1000,
                        jobs: [{
                            id: "sib-full-folder-a",
                            accountId: "acc-1",
                            carNum: "AVSA-472",
                            infoHash: "1111111111111111111111111111111111111111",
                            taskName: "AVSA-472",
                            targetFolderId: "100",
                            status: ONE115_ORGANIZE_JOB_STATUS.PlanReady,
                            kind: "folder",
                            resultFolderId: "f-a",
                            resultFolderName: "AVSA-472",
                        }],
                    },
                }),
                serviceOptions: { now: () => nowMs },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-2b", name: "AVSA-472-alt", status: "完成" }] })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: [
                                    { folderId: "f-a", name: "AVSA-472", isFolder: true, size: 0 },
                                    { folderId: "f-b", name: "AVSA-472-alt", isFolder: true, size: 0 },
                                ],
                                nextOffset: 2,
                                hasMore: false,
                                total: 2,
                            };
                        }
                        if (folderId === "f-b") {
                            return {
                                items: [{ fileId: "v-b", name: "AVSA-472.mp4", isFolder: false, size: 2_500_000_000 }],
                                nextOffset: 1,
                                hasMore: false,
                                total: 1,
                            };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });
            activeServices.push(hFullClaimB.service);
            const jFullClaimB = await hFullClaimB.service.enqueue({
                accountId: "acc-1",
                carNum: "AVSA-472",
                infoHash: "6666666666666666666666666666666666666666",
                taskId: "t-2b",
                taskName: "AVSA-472-alt",
                targetFolderId: "100",
                beforeIds: [],
            });
            await waitUntil(() => hFullClaimB.service.getJob(jFullClaimB.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(hFullClaimB.service.getJob(jFullClaimB.id)?.resultFolderId).toBe("f-b");

            // 2. Merged sibling in shared folder: excludes sibling's mergedNewIds while still allowing another job to claim its own new file in the same shared folder.
            const makeMergedHarness = (subItems) => createServiceHarness({
                storage: createMemoryStorage({
                    [ONE115_ORGANIZE_JOBS_KEY]: {
                        version: ONE115_ORGANIZE_SCHEMA_VERSION,
                        updatedAt: nowMs - 1000,
                        jobs: [{
                            id: "sib-merged-1",
                            accountId: "acc-1",
                            carNum: "AVSA-472",
                            infoHash: "3333333333333333333333333333333333333333",
                            taskName: "AVSA-472-part1",
                            targetFolderId: "100",
                            status: ONE115_ORGANIZE_JOB_STATUS.PlanReady,
                            kind: "merged",
                            resultFolderId: "f-shared",
                            resultFolderName: "AVSA-472",
                            mergedNewIds: ["child-sib-1"],
                        }],
                    },
                }),
                serviceOptions: { now: () => nowMs },
                offline: {
                    listTasks: vi.fn(async () => ({ page: 1, total: 1, items: [{ id: "t-m2", name: "AVSA-472-part2", status: "完成" }] })),
                    listDirectory: vi.fn(async (_p, folderId) => {
                        if (folderId === "100") {
                            return {
                                items: [{ folderId: "f-shared", name: "AVSA-472", isFolder: true, size: 0 }],
                                nextOffset: 1,
                                hasMore: false,
                                total: 1,
                            };
                        }
                        if (folderId === "f-shared") {
                            return { items: subItems, nextOffset: subItems.length, hasMore: false, total: subItems.length };
                        }
                        return { items: [], nextOffset: 0, hasMore: false, total: 0 };
                    }),
                },
            });

            // 2a: Only sibling's child-sib-1 exists -> must NOT double-claim child-sib-1.
            const hMergedNoNew = makeMergedHarness([
                { fileId: "base-1", name: "AVSA-472-base.mp4", isFolder: false, size: 2_000_000_000 },
                { fileId: "child-sib-1", name: "AVSA-472-cd1.mp4", isFolder: false, size: 2_000_000_000 },
            ]);
            activeServices.push(hMergedNoNew.service);
            const jMergedNoNew = await hMergedNoNew.service.enqueue({
                accountId: "acc-1",
                carNum: "AVSA-472",
                infoHash: "4444444444444444444444444444444444444444",
                taskId: "t-m2",
                taskName: "AVSA-472-part2",
                targetFolderId: "100",
                beforeIds: ["f-shared"],
                beforeFolderIds: [{ folderId: "f-shared", name: "AVSA-472", code: "AVSA-472", childIds: ["base-1"] }],
            });
            await waitUntil(() => hMergedNoNew.service.getJob(jMergedNoNew.id)?.status === ONE115_ORGANIZE_JOB_STATUS.Blocked);
            expect(hMergedNoNew.service.getJob(jMergedNoNew.id)?.blockReason).toBe("result-not-found");

            // 2b: Both child-sib-1 and new child-own-2 exist -> claims shared folder f-shared with only mergedNewIds: ["child-own-2"].
            const hMergedWithOwn = makeMergedHarness([
                { fileId: "base-1", name: "AVSA-472-base.mp4", isFolder: false, size: 2_000_000_000 },
                { fileId: "child-sib-1", name: "AVSA-472-cd1.mp4", isFolder: false, size: 2_000_000_000 },
                { fileId: "child-own-2", name: "AVSA-472-cd2.mp4", isFolder: false, size: 2_000_000_000 },
            ]);
            activeServices.push(hMergedWithOwn.service);
            const jMergedOwn = await hMergedWithOwn.service.enqueue({
                accountId: "acc-1",
                carNum: "AVSA-472",
                infoHash: "5555555555555555555555555555555555555555",
                taskId: "t-m2",
                taskName: "AVSA-472-part2",
                targetFolderId: "100",
                beforeIds: ["f-shared"],
                beforeFolderIds: [{ folderId: "f-shared", name: "AVSA-472", code: "AVSA-472", childIds: ["base-1"] }],
            });
            await waitUntil(() => hMergedWithOwn.service.getJob(jMergedOwn.id)?.status === ONE115_ORGANIZE_JOB_STATUS.PlanReady);
            expect(hMergedWithOwn.service.getJob(jMergedOwn.id)?.kind).toBe("merged");
            expect(hMergedWithOwn.service.getJob(jMergedOwn.id)?.resultFolderId).toBe("f-shared");
            expect(hMergedWithOwn.service.getJob(jMergedOwn.id)?.mergedNewIds).toEqual(["child-own-2"]);
        });
    });
});
