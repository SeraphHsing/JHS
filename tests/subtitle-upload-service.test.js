import { expect, it, vi } from "vitest";
import { OneOneFiveMatchService } from "../src/services/one-one-five-match-service.js";
import { normalizeFolderPath, RECORD_VERSION, resolveTargets, SubtitleUploadService } from "../src/services/subtitle-upload-service.js";

const bytes = new TextEncoder().encode("1\n00:00:01,000 --> 00:00:02,000\n字幕\n").buffer;
const file = { carNum: "ABC-123", accountId: "1", folderId: "10", filename: "ABC-123.zh.srt", bytes };

function harness() {
    const values = new Map(), queues = new Map();
    const storage = {
        getValue: vi.fn(async key => structuredClone(values.get(key))),
        setValue: vi.fn(async (key, value) => values.set(key, structuredClone(value))),
        listValues: async () => [...values.keys()],
    };
    const locks = { request: (key, run) => {
        const task = (queues.get(key) || Promise.resolve()).then(run);
        queues.set(key, task.catch(() => {})); return task;
    } };
    const offline = {
        getAccountIdentity: vi.fn(async () => ({ accountId: "1" })),
        listDirectory: vi.fn(async () => ({ items: [], hasMore: false, nextOffset: 0 })),
        uploadSubtitle: vi.fn(async (_provider, _file, options) => { options.onMutationDispatch(); return { fileId: "55" }; }),
        ensureFolderPath: vi.fn(async (provider, path, opts) => ({ folderId: "99", path, created: Boolean(opts?.create), exists: true })),
        deleteFiles: vi.fn(async (_provider, ids) => ({ success: true, deleted: ids.length, batches: 1 })),
    };
    const matching = { clear: vi.fn(), resolveFolderPaths: vi.fn(async (ids) => Object.fromEntries(ids.map(id => [id, `/AV/${id}`]))) };
    const events = { emit: vi.fn() };
    const service = new SubtitleUploadService({ offline, storage, matching, events, locks });
    return { service, offline, storage, values, matching, events };
}

it("persists intent before all requests and confirms uploaded files against remote evidence", async () => {
    const h = harness();
    h.offline.listDirectory.mockImplementation(async () => {
        expect(h.storage.setValue).toHaveBeenCalled();
        return { items: h.offline.uploadSubtitle.mock.calls.length ? [{ name: file.filename, size: bytes.byteLength, fileId: "55" }] : [], hasMore: false };
    });
    h.offline.uploadSubtitle.mockImplementation(async (_provider, _file, options) => {
        expect([...h.values.values()][0].state).toBe("dispatching");
        options.onMutationDispatch(); return { fileId: "55" };
    });
    expect(await h.service.submit(file)).toMatchObject({ state: "success", fileId: "55" });
    expect(h.matching.clear).toHaveBeenCalledOnce();
    expect(h.events.emit).toHaveBeenCalledWith("subtitle.uploaded", expect.objectContaining({ folderId: "10" }));
    expect(JSON.stringify([...h.values.values()])).not.toMatch(/signature|policy|bytes/);
});

it("does not dispatch or even read remote directories after a failed prewrite", async () => {
    const h = harness(); h.storage.setValue.mockRejectedValue(new Error("disk full"));
    await expect(h.service.submit(file)).rejects.toThrow("disk full");
    expect(h.offline.listDirectory).not.toHaveBeenCalled();
    expect(h.offline.uploadSubtitle).not.toHaveBeenCalled();
});

it("skips same-name files by default and refuses incomplete directories", async () => {
    const h = harness();
    h.offline.listDirectory.mockResolvedValue({ items: [{ name: file.filename, size: bytes.byteLength }], hasMore: false });
    expect(await h.service.submit(file)).toMatchObject({ state: "skipped" });
    expect(h.offline.uploadSubtitle).not.toHaveBeenCalled();
    h.offline.listDirectory.mockImplementation(async (_id, _folder, options) => ({ items: [{ name: `${options.offset}.mp4`, fileId: String(options.offset) }], hasMore: true, nextOffset: options.offset + 100 }));
    expect(await h.service.submit({ ...file, filename: "ABC-123.en.srt" })).toMatchObject({ state: "failed", message: expect.stringContaining("未完整") });
    expect(h.offline.uploadSubtitle).not.toHaveBeenCalled();
});

it("retains ambiguous uploads across service recreation and never replays a lost response", async () => {
    const h = harness();
    h.offline.uploadSubtitle.mockImplementation(async (_id, _file, options) => { options.onMutationDispatch(); throw new Error("response lost"); });
    const first = await h.service.submit(file);
    expect(first).toMatchObject({ state: "pending" });
    const restarted = new SubtitleUploadService(h.service.options);
    expect(await restarted.submit(file)).toMatchObject({ state: "pending", message: expect.stringContaining("未重复") });
    expect(h.offline.uploadSubtitle).toHaveBeenCalledOnce();
    h.offline.listDirectory.mockResolvedValue({ items: [{ name: file.filename, size: bytes.byteLength, fileId: "55", sha1: first.sha1 }], hasMore: false });
    expect(await restarted.reconcile(first)).toMatchObject({ state: "success" });
    expect(h.offline.uploadSubtitle).toHaveBeenCalledOnce();
});

it("leaves same-size evidence unconfirmed without a matching hash or acknowledged file id", async () => {
    const h = harness(), first = await h.service.submit(file);
    expect(first.state).toBe("pending");
    h.offline.listDirectory.mockResolvedValue({ items: [{ name: file.filename, size: bytes.byteLength, fileId: "other" }], hasMore: false });
    expect(await h.service.reconcile(first)).toMatchObject({ state: "pending" });
    expect(h.offline.uploadSubtitle).toHaveBeenCalledOnce();
});

it("binds intents to the account and serializes simultaneous consumers", async () => {
    const h = harness();
    await Promise.all([h.service.submit(file), h.service.submit(file)]);
    expect(h.offline.uploadSubtitle).toHaveBeenCalledOnce();
    h.offline.getAccountIdentity.mockResolvedValue({ accountId: "2" });
    await expect(h.service.submit(file)).rejects.toThrow("账号已切换");
    expect(h.offline.uploadSubtitle).toHaveBeenCalledOnce();
    expect(await h.service.records({ accountId: "2" })).toEqual([]);
});

it("separates directory outcomes and fails closed without cross-tab exclusion", async () => {
    const h = harness();
    h.offline.uploadSubtitle.mockImplementation(async (_provider, target, options) => {
        if (target.folderId === "20") throw new Error("init failed");
        options.onMutationDispatch(); return { fileId: "55" };
    });
    const first = await h.service.submit(file), second = await h.service.submit({ ...file, folderId: "20" });
    expect(first.state).toBe("pending"); expect(second.state).toBe("failed");
    expect(await h.service.records()).toHaveLength(2);
    const unavailable = new SubtitleUploadService({ ...h.service.options, locks: null });
    await expect(unavailable.submit(file)).rejects.toThrow("跨标签互斥");
});

it("rejects remote evidence when the account changes during directory enumeration", async () => {
    const h = harness();
    h.offline.getAccountIdentity.mockResolvedValueOnce({ accountId: "1" }).mockResolvedValue({ accountId: "2" });
    await expect(h.service.submit(file)).rejects.toThrow("账号已切换");
    expect(h.offline.uploadSubtitle).not.toHaveBeenCalled();
});

it("resolves locked matches, multi-video directories ranked by main feature, and read-only default fallback dirs", () => {
    const matches = [
        { accountId: "1", folderId: "10", name: "ABC-123-trailer.mp4", size: 20 * 1024 * 1024, fileId: "v1" },
        { accountId: "1", folderId: "10", name: "ABC-123-C.mp4", size: 2 * 1024 ** 3, fileId: "v2" },
        { accountId: "1", folderId: "20", name: "ABC-123-4K.mkv", size: 4 * 1024 ** 3, fileId: "v3" },
    ];
    const grouped = resolveTargets({ carNum: "ABC-123", matches, defaultDir: "/字幕", extension: "srt", langSuffix: ".chs" });
    expect(grouped).toHaveLength(2);
    expect(grouped[0].videos.map(v => v.fileId)).toEqual(["v2", "v1"]);
    expect(grouped[0].selectedVideo.fileId).toBe("v2");
    expect(grouped[0].suggestedFilename).toBe("ABC-123-C.chs.srt");
    expect(grouped[1].suggestedFilename).toBe("ABC-123-4K.chs.srt");

    const locked = resolveTargets({ carNum: "ABC-123", matches, lockedMatch: matches[0], extension: "ass", langSuffix: ".jpn" });
    expect(locked).toHaveLength(1);
    expect(locked[0]).toMatchObject({ locked: true, folderId: "10", suggestedFilename: "ABC-123-trailer.jpn.ass" });

    const fallback = resolveTargets({ carNum: "ABC-123", matches: [], defaultDir: "字幕/中字/", fallbackName: "ABC-123.zh.srt", extension: "srt", langSuffix: "" });
    expect(fallback).toEqual([expect.objectContaining({
        folderId: "",
        folderPath: "/字幕/中字",
        isFallbackDir: true,
        suggestedFilename: "ABC-123.zh.srt",
    })]);
});

it("resolves folder paths for all unique directories while limiting heavy directory scans to 6", async () => {
    const h = harness();
    h.offline.listDirectory.mockImplementation(async (_provider, folderId) => {
        if (folderId === "10") return { items: [{ fileId: "s1", name: "ABC-123.chs.srt", isFolder: false }], hasMore: false };
        return { items: [], hasMore: false };
    });
    const targets = Array.from({ length: 7 }, (_, i) => ({
        accountId: "1",
        folderId: String((i + 1) * 10),
        videos: [{ name: i === 1 || i === 6 ? "ABC-123-C.mp4" : "ABC-123.mp4" }],
    }));
    const info = await h.service.inspectTargets([
        ...targets,
        { accountId: "1", folderId: "10", videos: [] },
    ]);
    expect(h.matching.resolveFolderPaths).toHaveBeenCalledWith(["10", "20", "30", "40", "50", "60", "70"], expect.any(Object));
    expect(Object.keys(info)).toHaveLength(7);
    expect(h.offline.listDirectory).toHaveBeenCalledTimes(6);
    expect(info["10"]).toEqual({ folderPath: "/AV/10", hasExternalSubtitle: true, hasHardSubtitle: false });
    expect(info["20"]).toEqual({ folderPath: "/AV/20", hasExternalSubtitle: false, hasHardSubtitle: true });
    expect(info["70"]).toEqual({ folderPath: "/AV/70", hasExternalSubtitle: false, hasHardSubtitle: true });
});

it("creates default directory lazily inside folder-level lock before writing transaction and uploading", async () => {
    const h = harness();
    h.offline.listDirectory.mockImplementation(async () => ({
        items: h.offline.uploadSubtitle.mock.calls.length ? [{ name: "ABC-123.chs.srt", size: bytes.byteLength, fileId: "77" }] : [],
        hasMore: false,
    }));
    h.offline.uploadSubtitle.mockImplementation(async (_p, target, opts) => {
        expect(target.folderId).toBe("99");
        opts.onMutationDispatch();
        return { fileId: "77" };
    });
    const result = await h.service.submit({ carNum: "ABC-123", accountId: "1", folderId: "", folderPath: "/字幕/默认/", filename: "ABC-123.chs.srt", bytes });
    expect(h.offline.ensureFolderPath).toHaveBeenCalledWith("one115", "/字幕/默认", expect.objectContaining({ create: true, expectedAccountId: "1" }));
    expect(result).toMatchObject({ version: RECORD_VERSION, state: "success", folderId: "99", fileId: "77" });
});

it("supports keep-both conflict mode by picking a unique numbered filename", async () => {
    const h = harness();
    let uploadedName = "";
    h.offline.listDirectory.mockImplementation(async () => ({
        items: [
            { fileId: "old-1", name: "ABC-123.zh.srt", size: 99, sha1: "old" },
            ...(uploadedName ? [{ fileId: "new-2", name: uploadedName, size: bytes.byteLength }] : []),
        ],
        hasMore: false,
    }));
    h.offline.uploadSubtitle.mockImplementation(async (_p, target, opts) => {
        uploadedName = target.filename;
        opts.onMutationDispatch();
        return { fileId: "new-2" };
    });
    const result = await h.service.submit({ ...file, conflictMode: "keep-both" });
    expect(uploadedName).toBe("ABC-123.zh (1).srt");
    expect(result).toMatchObject({ state: "success", filename: "ABC-123.zh (1).srt", fileId: "new-2" });
});

it("overwrites existing same-name files only after landing new file via SHA-1 and supports crash-safe delete recovery", async () => {
    const h = harness();
    const sha1 = [...new Uint8Array(await crypto.subtle.digest("SHA-1", bytes))].map(b => b.toString(16).padStart(2, "0")).join("");
    let landed = false;
    h.offline.listDirectory.mockImplementation(async () => ({
        items: [
            { fileId: "old-1", name: file.filename, size: 12, sha1: "0000" },
            ...(landed ? [{ fileId: "new-2", name: file.filename, size: bytes.byteLength, sha1 }] : []),
        ],
        hasMore: false,
    }));
    h.offline.uploadSubtitle.mockImplementation(async (_p, _t, opts) => {
        landed = true;
        opts.onMutationDispatch();
        return { fileId: "new-2" };
    });
    h.offline.deleteFiles.mockRejectedValueOnce(new Error("recycle failed"));

    const pending = await h.service.submit({ ...file, conflictMode: "overwrite" });
    expect(pending).toMatchObject({ version: RECORD_VERSION, state: "pending", cleanupState: "failed", replaceFileIds: ["old-1"], fileId: "new-2" });
    expect(h.offline.deleteFiles).toHaveBeenCalledWith("one115", ["old-1"], expect.objectContaining({ expectedAccountId: "1" }));

    const recovered = await h.service.reconcile(pending);
    expect(h.offline.uploadSubtitle).toHaveBeenCalledOnce();
    expect(h.offline.deleteFiles).toHaveBeenCalledTimes(2);
    expect(recovered).toMatchObject({ version: RECORD_VERSION, state: "success", cleanupState: "done", replaceFileIds: [], fileId: "new-2" });
});

it("never deletes old files in overwrite mode when new landing cannot be verified, and rejects overwrite on non-terminal records", async () => {
    const h = harness();
    h.offline.listDirectory.mockResolvedValue({ items: [{ fileId: "old-1", name: file.filename, size: 12, sha1: "0000" }], hasMore: false });
    h.offline.uploadSubtitle.mockImplementation(async (_p, _t, opts) => { opts.onMutationDispatch(); return { fileId: "new-2" }; });

    const uncertain = await h.service.submit({ ...file, conflictMode: "overwrite" });
    expect(uncertain).toMatchObject({ state: "pending", replaceFileIds: ["old-1"] });
    expect(h.offline.deleteFiles).not.toHaveBeenCalled();

    const otherBytes = new TextEncoder().encode("1\n00:00:01,000 --> 00:00:02,000\n新字幕\n").buffer;
    await expect(h.service.submit({ ...file, bytes: otherBytes, conflictMode: "overwrite" })).rejects.toThrow("未完成");
});

it("maintains v1 record compatibility and fails closed on version > 2 records", async () => {
    const h = harness();
    const first = await h.service.submit(file);
    const v1 = { ...first, version: 1, state: "pending" };
    await h.storage.setValue(first.key, v1);
    const sha1 = first.sha1;
    h.offline.listDirectory.mockResolvedValue({ items: [{ fileId: "55", name: file.filename, size: bytes.byteLength, sha1 }], hasMore: false });
    expect(await h.service.reconcile(v1)).toMatchObject({ version: 1, state: "success" });

    const future = { ...first, version: 3, state: "pending" };
    await h.storage.setValue(first.key, future);
    expect(await h.service.records()).toEqual([expect.objectContaining({ version: 3 })]);
    await expect(h.service.reconcile(future)).rejects.toThrow("高版本");
    await expect(h.service.submit(file)).rejects.toThrow("高版本");
});

it("normalizes folder paths safely and skips invalid fallback/locked targets", () => {
    expect(normalizeFolderPath(" \\AV\\字幕\\ ")).toBe("/AV/字幕");
    expect(normalizeFolderPath("/")).toBe("/");
    expect(normalizeFolderPath("/AV/../etc")).toBe("");
    expect(normalizeFolderPath("./local")).toBe("");
    expect(normalizeFolderPath("")).toBe("");

    expect(resolveTargets({ carNum: "ABC-123", matches: [], defaultDir: "../escape" })).toEqual([]);
    expect(resolveTargets({ carNum: "ABC-123", matches: [], lockedMatch: { name: "ABC-123.mp4" }, defaultDir: "/字幕" })).toEqual([
        expect.objectContaining({ isFallbackDir: true, folderPath: "/字幕", locked: false }),
    ]);
});

it("inspects paginated directories using breadcrumb fallback and propagates auth/abort errors", async () => {
    const h = harness();
    h.matching.resolveFolderPaths.mockRejectedValueOnce(new Error("cache miss"));
    h.offline.listDirectory.mockImplementation(async (_p, folderId, opts) => {
        if (folderId === "10" && opts.offset === 0) {
            return {
                breadcrumbs: [{ name: "根目录" }, { name: "影片" }, { name: "ABC-123" }],
                items: [{ fileId: "v1", name: "ABC-123.mp4", isFolder: false }],
                hasMore: true,
                nextOffset: 100,
            };
        }
        return {
            items: [
                { fileId: "v2", name: "ABC-123_中字.mkv", isFolder: false },
                { fileId: "s2", name: "ABC-123.ass", isFolder: false },
            ],
            hasMore: false,
        };
    });
    const info = await h.service.inspectTargets([
        { isFallbackDir: true, folderId: "", folderPath: "/默认" },
        { folderId: "not-a-number" },
        { accountId: "1", folderId: "10", videos: [{ name: "ABC-123.mp4" }] },
    ]);
    expect(Object.keys(info)).toEqual(["10"]);
    expect(info["10"]).toEqual({ folderPath: "/根目录/影片/ABC-123", hasExternalSubtitle: true, hasHardSubtitle: true });

    const authErr = Object.assign(new Error("需要重新登录"), { code: "AUTH_REQUIRED" });
    h.matching.resolveFolderPaths.mockRejectedValueOnce(authErr);
    await expect(h.service.inspectTargets([{ folderId: "10", videos: [] }])).rejects.toThrow("需要重新登录");
});

it("serializes concurrent lazy folder creation via folder lock and rejects invalid folder/account", async () => {
    const h = harness();
    let inFlight = 0, maxInFlight = 0;
    h.offline.ensureFolderPath.mockImplementation(async (_p, path) => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise(resolve => setTimeout(resolve, 10));
        inFlight--;
        return { folderId: "99", path, created: true };
    });
    h.offline.listDirectory.mockImplementation(async () => ({
        items: h.offline.uploadSubtitle.mock.calls.map(([, target], idx) => ({ name: target.filename, size: bytes.byteLength, fileId: `f-${idx}` })),
        hasMore: false,
    }));
    const [r1, r2] = await Promise.all([
        h.service.submit({ carNum: "ABC-123", accountId: "1", folderId: "", folderPath: "/字幕/并发", filename: "ABC-123.chs.srt", bytes }),
        h.service.submit({ carNum: "ABC-123", accountId: "1", folderId: "", folderPath: "/字幕/并发/", filename: "ABC-123.cht.srt", bytes }),
    ]);
    expect(maxInFlight).toBe(1);
    expect(r1.folderId).toBe("99");
    expect(r2.folderId).toBe("99");

    await expect(h.service.submit({ carNum: "ABC-123", accountId: "2", folderId: "", folderPath: "/字幕/错号", filename: "ABC-123.srt", bytes })).rejects.toThrow("账号已切换");
    h.offline.ensureFolderPath.mockResolvedValueOnce({ folderId: "invalid", path: "/字幕/坏目录" });
    await expect(h.service.submit({ carNum: "ABC-123", accountId: "1", folderId: "", folderPath: "/字幕/坏目录", filename: "ABC-123.srt", bytes })).rejects.toThrow("未能创建或定位");
});

it("collects multi-page same-name files in overwrite mode, upgrades v1 records, and guards delete on account switch", async () => {
    const h = harness();
    const sha1 = [...new Uint8Array(await crypto.subtle.digest("SHA-1", bytes))].map(b => b.toString(16).padStart(2, "0")).join("");
    let uploaded = false;
    h.offline.listDirectory.mockImplementation(async (_p, _folderId, opts) => {
        if (opts.offset === 0) {
            return {
                items: [{ fileId: "old-p1", name: file.filename, size: 10, sha1: "1111" }],
                hasMore: true,
                nextOffset: 100,
            };
        }
        return {
            items: [
                { fileId: "old-p2", name: file.filename, size: 12, sha1: "2222" },
                ...(uploaded ? [{ fileId: "new-p2", name: file.filename, size: bytes.byteLength, sha1 }] : []),
            ],
            hasMore: false,
        };
    });
    h.offline.uploadSubtitle.mockImplementation(async (_p, _t, opts) => {
        uploaded = true;
        opts.onMutationDispatch();
        return { fileId: "new-p2" };
    });

    const first = await h.service.submit({ ...file, conflictMode: "skip" });
    expect(first.state).toBe("skipped");
    await h.storage.setValue(first.key, { ...first, version: 1, state: "skipped" });

    const upgraded = await h.service.submit({ ...file, conflictMode: "overwrite" });
    expect(upgraded).toMatchObject({ version: RECORD_VERSION, state: "success", fileId: "new-p2", cleanupState: "done", replaceFileIds: [] });
    expect(h.offline.deleteFiles).toHaveBeenCalledWith("one115", ["old-p1", "old-p2"], expect.objectContaining({ expectedAccountId: "1" }));

    h.offline.getAccountIdentity.mockResolvedValueOnce({ accountId: "2" });
    await expect(h.service.settleAfterLanding({ ...upgraded, replaceFileIds: ["old-x"], cleanupState: "pending" }, "new-p2")).rejects.toThrow("账号已切换");
    expect(h.offline.deleteFiles).toHaveBeenCalledTimes(1);
});

it("writes inspectTargets external subtitle hits back to matching memory cache only and emits one115.subtitles.updated", async () => {
    const openSpy = vi.fn(() => { throw new Error("unexpected indexedDB access"); });
    vi.stubGlobal("indexedDB", { open: openSpy });
    try {
        const h = harness();
        const matching = new OneOneFiveMatchService(h.offline);
        matching.accountId = "1";
        const recordFolderSpy = vi.spyOn(matching, "recordFolderSubtitleState");
        const recordCarSpy = vi.spyOn(matching, "recordCarSubtitleState");
        const service = new SubtitleUploadService({ offline: h.offline, storage: h.storage, matching, events: h.events, locks: h.service.locks });

        h.offline.listDirectory.mockImplementation(async (_provider, folderId) => {
            if (folderId === "10") return { items: [{ fileId: "s1", name: "chs.ass", isFolder: false }], hasMore: false };
            if (folderId === "20") return { items: [{ fileId: "s2", name: "ABC-123.zh.srt", isFolder: false }], hasMore: false };
            return { items: [{ fileId: "v3", name: "ABC-123.mp4", isFolder: false }], hasMore: false };
        });

        await service.inspectTargets([
            { accountId: "1", folderId: "10", carNum: "abc-123", videos: [] },
            { accountId: "1", folderId: "20", videos: [] },
            { accountId: "1", folderId: "30", videos: [] },
        ], { carNum: "abc-123" });

        expect(recordFolderSpy).toHaveBeenCalledWith("1", "10", true);
        expect(recordFolderSpy).toHaveBeenCalledWith("1", "20", true);
        expect(recordFolderSpy).toHaveBeenCalledWith("1", "30", false);
        expect(recordCarSpy).toHaveBeenCalledWith("1", "ABC-123", true);
        expect(recordCarSpy).not.toHaveBeenCalledWith("1", "ABC-123", false);
        expect(matching.hasSessionExternalSubtitle([{ accountId: "1", folderId: "10" }])).toBe(true);
        expect(matching.hasSessionExternalSubtitle([{ accountId: "1", folderId: "20" }])).toBe(true);
        expect(matching.hasSessionExternalSubtitle([{ accountId: "1", folderId: "30" }])).toBe(false);
        expect(matching.hasSessionExternalSubtitle([], "ABC-123")).toBe(true);
        expect(h.events.emit).toHaveBeenCalledTimes(1);
        expect(h.events.emit).toHaveBeenCalledWith("one115.subtitles.updated", {
            accountId: "1",
            folderIds: ["10", "20"],
            carNums: ["ABC-123"],
        });
        expect(h.storage.setValue).not.toHaveBeenCalled();
        expect(openSpy).not.toHaveBeenCalled();
    } finally {
        vi.unstubAllGlobals();
    }
});

it("records false only on complete subtitle-free inspection and preserves prior true when truncated or failed", async () => {
    const h = harness();
    const matching = new OneOneFiveMatchService(h.offline);
    matching.accountId = "1";
    const recordFolderSpy = vi.spyOn(matching, "recordFolderSubtitleState");
    const service = new SubtitleUploadService({ offline: h.offline, storage: h.storage, matching, events: h.events, locks: h.service.locks });

    for (const folderId of ["10", "20", "30", "40"]) matching.recordFolderSubtitleState("1", folderId, true);

    h.offline.listDirectory.mockImplementation(async (_provider, folderId, opts) => {
        if (folderId === "10") return { items: [], hasMore: false };
        if (folderId === "20") return { items: [], hasMore: true, nextOffset: opts.offset };
        if (folderId === "30") return { items: [], hasMore: true, nextOffset: opts.offset + 100 };
        if (folderId === "40") throw new Error("network timeout");
        if (folderId === "50") {
            if (opts.offset === 0) return { items: [{ fileId: "s5", name: "chs.srt", isFolder: false }], hasMore: true, nextOffset: 100 };
            throw new Error("page 2 failed");
        }
        return { items: [], hasMore: false };
    });

    await service.inspectTargets([
        { accountId: "1", folderId: "10", videos: [] },
        { accountId: "1", folderId: "20", videos: [] },
        { accountId: "1", folderId: "30", videos: [] },
        { accountId: "1", folderId: "40", videos: [] },
        { accountId: "1", folderId: "50", videos: [] },
    ], { carNum: "XYZ-789" });

    expect(recordFolderSpy).toHaveBeenCalledWith("1", "10", false);
    expect(recordFolderSpy).not.toHaveBeenCalledWith("1", "20", false);
    expect(recordFolderSpy).not.toHaveBeenCalledWith("1", "30", false);
    expect(recordFolderSpy).not.toHaveBeenCalledWith("1", "40", false);
    expect(recordFolderSpy).toHaveBeenCalledWith("1", "50", true);
    expect(matching.hasSessionExternalSubtitle([{ accountId: "1", folderId: "10" }])).toBe(false);
    expect(matching.hasSessionExternalSubtitle([{ accountId: "1", folderId: "20" }])).toBe(true);
    expect(matching.hasSessionExternalSubtitle([{ accountId: "1", folderId: "30" }])).toBe(true);
    expect(matching.hasSessionExternalSubtitle([{ accountId: "1", folderId: "40" }])).toBe(true);
    expect(matching.hasSessionExternalSubtitle([{ accountId: "1", folderId: "50" }])).toBe(true);
    expect(h.events.emit).toHaveBeenCalledWith("one115.subtitles.updated", {
        accountId: "1",
        folderIds: ["10", "50"],
        carNums: ["XYZ-789"],
    });
});

it("updates memory subtitle cache and emits one115.subtitles.updated on upload finish without breaking subtitle.uploaded", async () => {
    const h = harness();
    const matching = new OneOneFiveMatchService(h.offline);
    matching.accountId = "1";
    matching.recordFolderSubtitleState("1", "77", true);
    matching.recordCarSubtitleState("1", "OLD-777", true);
    matching.folderPathCache.set("1:77", "/AV/77");
    const clearSpy = vi.spyOn(matching, "clear");
    const service = new SubtitleUploadService({ offline: h.offline, storage: h.storage, matching, events: h.events, locks: h.service.locks });
    h.offline.listDirectory.mockImplementation(async () => ({
        items: h.offline.uploadSubtitle.mock.calls.length ? [{ name: file.filename, size: bytes.byteLength, fileId: "55" }] : [],
        hasMore: false,
    }));

    const result = await service.submit({ ...file, carNum: "abc-123" });
    expect(result).toMatchObject({ state: "success", fileId: "55" });
    expect(clearSpy).not.toHaveBeenCalled();
    expect(matching.hasSessionExternalSubtitle([{ accountId: "1", folderId: "10" }])).toBe(true);
    expect(matching.hasSessionExternalSubtitle([], "ABC-123")).toBe(true);
    expect(matching.hasSessionExternalSubtitle([{ accountId: "1", folderId: "77" }])).toBe(true);
    expect(matching.hasSessionExternalSubtitle([], "OLD-777")).toBe(true);
    expect(matching.folderPathCache.get("1:77")).toBe("/AV/77");
    expect(h.events.emit).toHaveBeenNthCalledWith(1, "subtitle.uploaded", { carNum: "abc-123", folderId: "10", accountId: "1" });
    expect(h.events.emit).toHaveBeenNthCalledWith(2, "one115.subtitles.updated", {
        accountId: "1",
        folderIds: ["10"],
        carNums: ["ABC-123"],
    });
});

it("recognizes .ssa/.vtt/.sub external subtitles, avoids emitting when nothing changes, and preserves writeback on lazy default-dir and multi-dir uploads", async () => {
    const h = harness();
    const matching = new OneOneFiveMatchService(h.offline);
    matching.accountId = "1";
    const service = new SubtitleUploadService({ offline: h.offline, storage: h.storage, matching, events: h.events, locks: h.service.locks });

    // Clean initial scan with no external subtitles should record false without emitting.
    h.offline.listDirectory.mockResolvedValue({ items: [{ fileId: "v1", name: "NO-SUB.mp4", isFolder: false }], hasMore: false });
    await service.inspectTargets([{ accountId: "1", folderId: "40", videos: [] }], { carNum: "NO-SUB-01" });
    expect(matching.hasSessionExternalSubtitle([{ accountId: "1", folderId: "40" }], "NO-SUB-01")).toBe(false);
    expect(h.events.emit).not.toHaveBeenCalled();

    // .ssa / .vtt / .sub (including non-carNum filenames) should all count as external subtitles.
    h.offline.listDirectory.mockImplementation(async (_provider, folderId) => {
        if (folderId === "41") return { items: [{ fileId: "s1", name: "jpn.ssa", isFolder: false }], hasMore: false };
        if (folderId === "42") return { items: [{ fileId: "s2", name: "eng.vtt", isFolder: false }], hasMore: false };
        if (folderId === "43") return { items: [{ fileId: "s3", name: "chs.sub", isFolder: false }], hasMore: false };
        return { items: [], hasMore: false };
    });
    const inspected = await service.inspectTargets([
        { accountId: "1", folderId: "41", videos: [] },
        { accountId: "1", folderId: "42", videos: [] },
        { accountId: "1", folderId: "43", videos: [] },
    ], { carNum: "sub-002" });
    expect(inspected["41"].hasExternalSubtitle).toBe(true);
    expect(inspected["42"].hasExternalSubtitle).toBe(true);
    expect(inspected["43"].hasExternalSubtitle).toBe(true);
    expect(h.events.emit).toHaveBeenCalledWith("one115.subtitles.updated", {
        accountId: "1",
        folderIds: ["41", "42", "43"],
        carNums: ["SUB-002"],
    });

    // Lazy default-dir creation + multi-directory consecutive uploads write back each folderId after matching.clear().
    h.events.emit.mockClear();
    const uploadedByFolder = new Map();
    h.offline.ensureFolderPath.mockResolvedValueOnce({ folderId: "99", path: "/字幕/默认", created: true });
    h.offline.uploadSubtitle.mockImplementation(async (_provider, target, opts) => {
        uploadedByFolder.set(target.folderId, { name: target.filename, size: bytes.byteLength, fileId: `fid-${target.folderId}` });
        opts.onMutationDispatch();
        return { fileId: `fid-${target.folderId}` };
    });
    h.offline.listDirectory.mockImplementation(async (_provider, folderId) => ({
        items: uploadedByFolder.has(folderId) ? [uploadedByFolder.get(folderId)] : [],
        hasMore: false,
    }));

    const lazyResult = await service.submit({
        carNum: "def-777",
        accountId: "1",
        folderId: "",
        folderPath: "/字幕/默认/",
        filename: "DEF-777.zh.srt",
        bytes,
    });
    const extraResult = await service.submit({
        carNum: "def-777",
        accountId: "1",
        folderId: "88",
        filename: "DEF-777.zh.srt",
        bytes,
    });
    expect(lazyResult).toMatchObject({ state: "success", folderId: "99", fileId: "fid-99" });
    expect(extraResult).toMatchObject({ state: "success", folderId: "88", fileId: "fid-88" });
    expect(matching.hasSessionExternalSubtitle([{ accountId: "1", folderId: "99" }])).toBe(true);
    expect(matching.hasSessionExternalSubtitle([{ accountId: "1", folderId: "88" }])).toBe(true);
    expect(matching.hasSessionExternalSubtitle([], "DEF-777")).toBe(true);
    expect(h.events.emit).toHaveBeenCalledWith("one115.subtitles.updated", {
        accountId: "1",
        folderIds: ["99"],
        carNums: ["DEF-777"],
    });
    expect(h.events.emit).toHaveBeenCalledWith("one115.subtitles.updated", {
        accountId: "1",
        folderIds: ["88"],
        carNums: ["DEF-777"],
    });
});

it("persists normalized folderPath for matched and lazy default directories while omitting blank paths", async () => {
    const h = harness();
    const uploadedByFolder = new Map();
    h.offline.uploadSubtitle.mockImplementation(async (_p, target, opts) => {
        const fileId = `fid-${target.folderId}`;
        uploadedByFolder.set(target.folderId, { name: target.filename, size: bytes.byteLength, fileId });
        opts.onMutationDispatch();
        return { fileId };
    });
    h.offline.listDirectory.mockImplementation(async (_p, folderId) => ({
        items: uploadedByFolder.has(folderId) ? [uploadedByFolder.get(folderId)] : [],
        hasMore: false,
    }));

    const matchedResult = await h.service.submit({ ...file, folderPath: " AV//10/ " });
    expect(matchedResult).toMatchObject({ state: "success", folderId: "10", folderPath: "/AV/10", fileId: "fid-10" });
    expect(h.values.get(matchedResult.key)).toMatchObject({ folderPath: "/AV/10" });

    h.offline.ensureFolderPath.mockResolvedValueOnce({ folderId: "99", path: "/字幕默认", created: true });
    const lazyResult = await h.service.submit({
        carNum: "ABC-123",
        accountId: "1",
        folderId: "",
        folderPath: " 字幕默认// ",
        filename: "ABC-123.chs.srt",
        bytes,
    });
    expect(lazyResult).toMatchObject({ state: "success", folderId: "99", folderPath: "/字幕默认", fileId: "fid-99" });
    expect(h.values.get(lazyResult.key)).toMatchObject({ folderPath: "/字幕默认" });

    const blankPathResult = await h.service.submit({ ...file, folderId: "11", folderPath: "   " });
    expect(blankPathResult).toMatchObject({ state: "success", folderId: "11", fileId: "fid-11" });
    expect(blankPathResult.folderPath).toBeUndefined();
    expect("folderPath" in h.values.get(blankPathResult.key)).toBe(false);
});

it("backfills missing folderPath from directory path or breadcrumbs on inspect and reconcile for legacy v1/v2 records", async () => {
    const h = harness();
    const first = await h.service.submit(file);
    const legacyV1 = { ...first, version: 1, state: "pending" };
    delete legacyV1.folderPath;
    await h.storage.setValue(first.key, legacyV1);

    h.offline.listDirectory.mockResolvedValueOnce({
        path: " AV/历史//目录 ",
        items: [{ fileId: "55", name: file.filename, size: bytes.byteLength, sha1: first.sha1 }],
        hasMore: false,
    });
    const reconciledV1 = await h.service.reconcile(legacyV1);
    expect(reconciledV1).toMatchObject({ version: 1, state: "success", folderPath: "/AV/历史/目录" });
    expect(h.values.get(first.key)).toMatchObject({ version: 1, folderPath: "/AV/历史/目录" });

    const second = await h.service.submit({ ...file, folderId: "20" });
    const legacyV2 = { ...second, version: 2, state: "pending" };
    delete legacyV2.folderPath;
    await h.storage.setValue(second.key, legacyV2);

    h.offline.listDirectory.mockResolvedValueOnce({
        breadcrumbs: [{ name: "根目录" }, { name: "影片" }, { name: "ABC-123" }],
        items: [],
        hasMore: false,
    });
    const reconciledV2 = await h.service.reconcile(legacyV2);
    expect(reconciledV2).toMatchObject({ version: 2, state: "pending", folderPath: "/根目录/影片/ABC-123" });
    expect(h.values.get(second.key)).toMatchObject({ folderPath: "/根目录/影片/ABC-123" });
});

it("supplements missing folderPath when reusing existing terminal records and preserves folderPath across keep-both redirect", async () => {
    const h = harness();
    let uploaded10 = false;
    let uploaded20 = false;
    h.offline.uploadSubtitle.mockImplementation(async (_p, target, opts) => {
        opts.onMutationDispatch();
        if (target.folderId === "10") {
            uploaded10 = true;
            return { fileId: "55" };
        }
        uploaded20 = true;
        return { fileId: "new-2" };
    });
    h.offline.listDirectory.mockImplementation(async (_p, folderId) => {
        if (folderId === "10") {
            return {
                items: uploaded10 ? [{ name: file.filename, size: bytes.byteLength, fileId: "55" }] : [],
                hasMore: false,
            };
        }
        return {
            items: [
                { fileId: "old-1", name: file.filename, size: 99, sha1: "old" },
                ...(uploaded20 ? [{ fileId: "new-2", name: "ABC-123.zh (1).srt", size: bytes.byteLength }] : []),
            ],
            hasMore: false,
        };
    });

    const terminal = await h.service.submit(file);
    expect(terminal).toMatchObject({ state: "success", fileId: "55" });
    expect(terminal.folderPath).toBeUndefined();

    const reused = await h.service.submit({ ...file, folderPath: "/AV/补齐目录" });
    expect(reused).toMatchObject({ state: "success", fileId: "55", folderPath: "/AV/补齐目录" });
    expect(h.values.get(terminal.key)).toMatchObject({ folderPath: "/AV/补齐目录" });
    expect(h.offline.uploadSubtitle).toHaveBeenCalledTimes(1);

    const redirected = await h.service.submit({ ...file, folderId: "20", folderPath: "/AV/20/", conflictMode: "keep-both" });
    expect(redirected).toMatchObject({ state: "success", filename: "ABC-123.zh (1).srt", folderId: "20", folderPath: "/AV/20" });
    expect(h.values.get(redirected.key)).toMatchObject({ folderPath: "/AV/20" });
    const records = await h.service.records({ carNum: "ABC-123" });
    const skippedOrigin = records.find(item => item.filename === file.filename && item.folderId === "20");
    expect(skippedOrigin).toMatchObject({ state: "skipped", folderPath: "/AV/20" });
});

it("handles 8+ mixed targets without overwriting existing or root paths, cleans empty breadcrumbs, and rethrows AbortError/ABORTED", async () => {
    const h = harness();
    h.matching.resolveFolderPaths.mockResolvedValueOnce({
        "10": "//AV///10/",
        "20": "/",
        "70": "//AV///70/",
    });
    h.offline.listDirectory.mockImplementation(async (_provider, folderId) => {
        if (folderId === "10") return { path: "/SHOULD/NOT/OVERWRITE", breadcrumbs: [{ name: "Ignored" }], items: [], hasMore: false };
        if (folderId === "20") return { path: "/SHOULD/NOT/OVERWRITE_ROOT", items: [], hasMore: false };
        if (folderId === "30") return { path: " AV//30/ ", items: [], hasMore: false };
        if (folderId === "40") return { breadcrumbs: [{ name: "根目录" }, { name: "" }, { name: "  " }, { name: "SSIS-698" }], items: [], hasMore: false };
        if (folderId === "50") return { breadcrumbs: [{ name: "" }, { name: "  " }], items: [], hasMore: false };
        return { items: [], hasMore: false };
    });

    const summary = await h.service.inspectTargets([
        { isFallbackDir: true, folderId: "", folderPath: "/默认" },
        { folderId: "bad-id", videos: [] },
        { accountId: "1", folderId: "10", videos: [] },
        { accountId: "1", folderId: "20", videos: [] },
        { accountId: "1", folderId: "30", videos: [] },
        { accountId: "1", folderId: "40", videos: [] },
        { accountId: "1", folderId: "50", videos: [] },
        { accountId: "1", folderId: "60", folderPath: " AV//60/ ", videos: [] },
        { accountId: "1", folderId: "70", folderPath: "/FALLBACK/70", videos: [] },
        { accountId: "1", folderId: "80", folderPath: " AV//80/ ", videos: [{ name: "ABC-123-C.mp4" }] },
        { accountId: "1", folderId: "10", videos: [] },
    ]);

    expect(h.matching.resolveFolderPaths).toHaveBeenCalledWith(["10", "20", "30", "40", "50", "60", "70", "80"], expect.any(Object));
    expect(h.offline.listDirectory).toHaveBeenCalledTimes(6);
    expect(Object.keys(summary)).toEqual(["10", "20", "30", "40", "50", "60", "70", "80"]);
    expect(summary["10"].folderPath).toBe("/AV/10");
    expect(summary["20"].folderPath).toBe("/");
    expect(summary["30"].folderPath).toBe("/AV/30");
    expect(summary["40"].folderPath).toBe("/根目录/SSIS-698");
    expect(summary["50"].folderPath).toBe("");
    expect(summary["60"].folderPath).toBe("/AV/60");
    expect(summary["70"].folderPath).toBe("/AV/70");
    expect(summary["80"]).toEqual({ folderPath: "/AV/80", hasExternalSubtitle: false, hasHardSubtitle: true });

    const abortErr = Object.assign(new Error("aborted"), { name: "AbortError" });
    h.matching.resolveFolderPaths.mockRejectedValueOnce(abortErr);
    await expect(h.service.inspectTargets([{ folderId: "10", videos: [] }])).rejects.toThrow("aborted");

    const codeAbortedErr = Object.assign(new Error("cancelled"), { code: "ABORTED" });
    h.matching.resolveFolderPaths.mockRejectedValueOnce(codeAbortedErr);
    await expect(h.service.inspectTargets([{ folderId: "10", videos: [] }])).rejects.toThrow("cancelled");
});

it("preserves root '/' folderPath across submit/reconcile, omits empty folderPath on save, and supplements pending recovery records", async () => {
    expect(normalizeFolderPath("//AV///SSIS-698/")).toBe("/AV/SSIS-698");
    const h = harness();

    // 1. Root path "/" is treated as non-empty and never overwritten or stripped on save/inspect/reconcile.
    h.offline.uploadSubtitle.mockImplementationOnce(async (_p, _t, opts) => { opts.onMutationDispatch(); return { fileId: "root-f" }; });
    const rootPending = await h.service.submit({ ...file, folderId: "0", folderPath: "/" });
    expect(rootPending).toMatchObject({ state: "pending", folderId: "0", folderPath: "/" });
    h.offline.listDirectory.mockResolvedValueOnce({
        path: "/IGNORED",
        items: [{ fileId: "root-f", name: file.filename, size: bytes.byteLength, sha1: rootPending.sha1 }],
        hasMore: false,
    });
    const rootDone = await h.service.reconcile(rootPending);
    expect(rootDone).toMatchObject({ state: "success", folderId: "0", folderPath: "/" });

    // 2. Legacy record without folderPath and no remote path never persists folderPath: "".
    const blankPending = await h.service.submit({ ...file, folderId: "30", folderPath: "   " });
    expect("folderPath" in h.values.get(blankPending.key)).toBe(false);
    await h.service.save({ ...blankPending, folderPath: "" }, "pending", "无路径保持缺省");
    expect("folderPath" in h.values.get(blankPending.key)).toBe(false);
    const blankReconciled = await h.service.reconcile(blankPending);
    expect("folderPath" in blankReconciled).toBe(false);
    expect("folderPath" in h.values.get(blankPending.key)).toBe(false);

    // 3. Re-submitting an existing pending recovery record supplements missing folderPath without re-uploading.
    const uploadCallsBefore = h.offline.uploadSubtitle.mock.calls.length;
    const recoveredViaSubmit = await h.service.submit({ ...file, folderId: "30", folderPath: " AV//恢复目录/ " });
    expect(h.offline.uploadSubtitle).toHaveBeenCalledTimes(uploadCallsBefore);
    expect(recoveredViaSubmit).toMatchObject({ state: "pending", folderId: "30", folderPath: "/AV/恢复目录" });
    expect(h.values.get(blankPending.key)).toMatchObject({ folderPath: "/AV/恢复目录" });

    // 4. All storage keys remain jhs_subtitle_upload_v1_* with RECORD_VERSION = 2 and zero leaked tokens/paths.
    for (const key of h.values.keys()) expect(key).toMatch(/^jhs_subtitle_upload_v1_/);
    const list = await h.service.records();
    expect(list.length).toBe(2);
    expect(JSON.stringify(list)).not.toMatch(/pickCode|pick_code|signature|policy/);
});
