import { expect, it, vi } from "vitest";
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

it("inspects up to 6 directories for readable paths, external subtitles, and hard-subtitle signals", async () => {
    const h = harness();
    h.offline.listDirectory.mockImplementation(async (_provider, folderId) => {
        if (folderId === "10") return { items: [{ fileId: "s1", name: "ABC-123.chs.srt", isFolder: false }], hasMore: false };
        return { items: [], hasMore: false };
    });
    const targets = Array.from({ length: 7 }, (_, i) => ({
        accountId: "1",
        folderId: String((i + 1) * 10),
        videos: [{ name: i === 1 ? "ABC-123-C.mp4" : "ABC-123.mp4" }],
    }));
    const info = await h.service.inspectTargets(targets);
    expect(Object.keys(info)).toHaveLength(6);
    expect(h.offline.listDirectory).toHaveBeenCalledTimes(6);
    expect(info["10"]).toEqual({ folderPath: "/AV/10", hasExternalSubtitle: true, hasHardSubtitle: false });
    expect(info["20"]).toEqual({ folderPath: "/AV/20", hasExternalSubtitle: false, hasHardSubtitle: true });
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
