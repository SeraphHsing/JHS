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
            expect(h.offline.renameFile).toHaveBeenCalledWith("one115", "200", "SSIS-001", expect.objectContaining({ expectedAccountId: "acc-1" }));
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
});
