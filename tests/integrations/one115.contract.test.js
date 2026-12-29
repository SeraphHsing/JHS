import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { ONE115_VIDEO_EXTENSIONS } from "../../src/core/one-one-five-file-identity.js";
import { createPan123Adapter } from "../../src/integrations/pan123/manifest.js";
import { OfflineService } from "../../src/services/offline-service.js";
import one115Manifest, { classify115OfflineError, createOne115Adapter, normalize115SearchEntries, normalize115SearchResults } from "../../src/integrations/one115/manifest.js";

const fixture = JSON.parse(readFileSync(join(import.meta.dirname, "../fixtures/integrations/one115/search.json"), "utf8"));

it("preserves numeric root directory identities for subtitle destinations", () => {
    expect(normalize115SearchResults({ data: [{ fid: "1", pid: 0, n: "ABC-123.mp4" }] })[0].folderId).toBe("0");
    expect(normalize115SearchResults({ data: [{ fid: "1", cid: 0, n: "ABC-123.mp4" }] })[0].folderId).toBe("0");
});

it("recognizes all 13 ONE115_VIDEO_EXTENSIONS and excludes non-video entries", () => {
    const extensions = ["mp4", "mkv", "avi", "mov", "flv", "wmv", "ts", "m2ts", "m4v", "rmvb", "webm", "mpg", "mpeg"];
    expect(ONE115_VIDEO_EXTENSIONS).toEqual(extensions);
    expect(one115Manifest.capabilities).toEqual(expect.arrayContaining([
        "file.delete", "file.move", "file.directUrl", "folder.create", "folder.resolve", "folder.search", "offline.list",
    ]));
    expect(one115Manifest.cachePolicy["file.directUrl"]).toBe("none");
    const payload = {
        data: [
            ...extensions.map((ext, index) => ({ fid: String(index + 1), pid: "10", pc: `pc-${index + 1}`, n: `ABC-123.${ext}` })),
            { fid: "99", pid: "10", pc: "pc-99", n: "ABC-123.srt" },
            { fid: "100", pid: "10", pc: "pc-100", n: "ABC-123.jpg" },
        ],
    };
    const results = normalize115SearchResults(payload);
    expect(results).toHaveLength(13);
    expect(results.map(item => item.name)).toEqual(extensions.map(ext => `ABC-123.${ext}`));
});

it("normalizes 115 file search contracts and play/folder URLs", async () => {
    expect(normalize115SearchResults(fixture)).toEqual([{
        folderId: "", fileId: "1", videoId: "pick-1", name: "FC2-123.mp4", size: 1073741824, createTime: "2026-08-24", isVideo: true,
    }]);
    const request = vi.fn(async options => ({ data: fixture, finalUrl: options.url })), adapter = createOne115Adapter({ request });
    await expect(adapter.searchFiles("123", { scope: "scope", ttlMs: 60000 })).resolves.toHaveLength(1);
    expect(request.mock.calls[0][0]).toMatchObject({
        providerId: "one115",
        urlPolicy: { trustClass: "builtin-public", hosts: ["115.com"] },
        headers: { Accept: "application/json, text/plain, */*", Referer: "https://115.com/" },
        requestOptions: { anonymous: false },
    });
    expect(request.mock.calls[0][0].url).toContain("search_value=123");
    expect(adapter.getPlayUrl({ videoId: "pick-1" })).toBe("https://115vod.com/?pickcode=pick-1&share_id=0");
    expect(adapter.getPlayUrl({ videoId: "pick-1" }, "official")).toBe("https://115vod.com/?pickcode=pick-1&share_id=0");
    expect(adapter.getPlayUrl({ videoId: "pick-1", folderId: "20" }, "115master")).toBe("https://115.com/web/lixian/master/video/?cid=20&pick_code=pick-1");
    expect(adapter.getPlayUrl({ videoId: "pick-1" }, "115master")).toBe("https://115.com/web/lixian/master/video/?pick_code=pick-1");
    expect(adapter.getFolderUrl("0")).toBe("https://115.com/?cid=0&offset=0&mode=wangpan");
    expect(adapter.getFolderUrl("20")).toBe("https://115.com/?cid=20&offset=0&mode=wangpan");
    expect(adapter.getFolderUrl("")).toBeNull();
});

it("normalizes 115 account, offline and rename operations", async () => {
    const request = vi.fn()
        .mockResolvedValueOnce({ data: { sign: "s", uid: 1 } })
        .mockResolvedValueOnce({ data: { sign: "s", time: "t", uid: 1 } })
        .mockResolvedValueOnce({ data: JSON.stringify({ state: true, task_id: "task" }) })
        .mockResolvedValueOnce({ data: { state: true } });
    const adapter = createOne115Adapter({ request });
    await expect(adapter.checkAccount()).resolves.toEqual({ authenticated: true, accountId: "1" });
    await expect(adapter.submit("magnet:?xt=urn:btih:abc", { folderId: "001234567890123456789" })).resolves.toEqual({ success: true, taskId: "task" });
    await expect(adapter.renameFile("1", "ABC-1.mkv")).resolves.toEqual({ success: true });
    expect(request.mock.calls[2][0]).toMatchObject({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" } });
    expect(new URLSearchParams(request.mock.calls[2][0].body).get("wp_path_id")).toBe("001234567890123456789");
    expect(request.mock.calls[3][0].body).toContain("file_name=ABC-1.mkv");
});

it("classifies normalized 115 offline failures", () => {
    expect(classify115OfflineError("请先登录")).toBe("AUTH_REQUIRED");
    expect(classify115OfflineError("任务已存在")).toBe("TASK_EXISTS");
    expect(classify115OfflineError("任务创建失败")).toBe("OPERATION_FAILED");
    expect(classify115OfflineError("", { errno: 911 })).toBe("RATE_LIMITED");
    expect(classify115OfflineError("", { errNo: 911 })).toBe("RATE_LIMITED");
    expect(classify115OfflineError("请求过于频繁")).toBe("RATE_LIMITED");
    expect(classify115OfflineError("rate limit exceeded")).toBe("RATE_LIMITED");
    expect(classify115OfflineError("Too Many Requests")).toBe("RATE_LIMITED");
    expect(classify115OfflineError("触发安全验证，请完成行为验证")).toBe("RATE_LIMITED");
});

it("exposes pagination metadata using all raw entries and confirms the account identity", async () => {
    const request = vi.fn().mockResolvedValueOnce({ data: { sign: "fixture", uid: 12 } }).mockResolvedValueOnce({ data: { count: 3, data: [{ n: "ABC-123.mp4", fid: "1" }, { n: "notes.txt", fid: "2" }] } });
    const adapter = createOne115Adapter({ request });
    await expect(adapter.getAccountIdentity()).resolves.toEqual({ accountId: "12" });
    await expect(adapter.searchFilePage("ABC-123", { limit: 2 })).resolves.toMatchObject({ nextOffset: 2, hasMore: true, total: 3, scanned: 2, items: [{ name: "ABC-123.mp4" }], subtitles: [] });
    expect(new URL(request.mock.calls[1][0].url).searchParams.has("type")).toBe(false);
});

it("searches all types by default, splits videos and subtitles, and supports mediaType=video fallback", async () => {
    const request = vi.fn(async (options) => {
        if (options.url.includes("/files/search")) {
            return {
                data: {
                    count: 4,
                    data: [
                        { fid: "1", pid: "10", pc: "pick-1", n: "ABC-123.mp4", s: 2048, t: "2026-01-01" },
                        { fid: "2", pid: "11", n: "ABC-123.chs.srt", s: 4096, t: "2026-01-02" },
                        { fid: "0", pid: "12", cid: "12", n: "ABC-123.srt" },
                        { fid: "3", pid: "10", n: "ABC-123.jpg" },
                    ],
                },
            };
        }
        return { data: { state: true } };
    });
    const adapter = createOne115Adapter({ request });

    const normalized = normalize115SearchEntries({
        data: [
            { fid: "1", pid: "10", pc: "pick-1", n: "ABC-123.mp4", s: 2048, t: "2026-01-01" },
            { fid: "2", pid: "11", n: "ABC-123.chs.srt", s: 4096, t: "2026-01-02" },
            { fid: "0", pid: "12", cid: "12", n: "ABC-123.srt" },
            { fid: "", pid: "12", cid: "22", n: "ABC-123.mp4", t: "2026-01-03" },
            { fid: "0", pid: "0", cid: "0", n: "ROOT.mp4" },
            { fid: "", pid: "12", cid: "bad-id", n: "INVALID.mp4" },
            { fid: "0", pid: "12", cid: "33", n: "   " },
            { fid: "3", pid: "10", n: "ABC-123.jpg" },
        ],
    });
    expect(normalized.videos).toHaveLength(1);
    expect(normalized.subtitles).toEqual([
        { folderId: "11", fileId: "2", name: "ABC-123.chs.srt", size: 4096, createTime: "2026-01-02", isSubtitle: true },
    ]);
    expect(normalized.folders).toEqual([
        { folderId: "12", parentFolderId: "12", name: "ABC-123.srt", createTime: "", isFolder: true },
        { folderId: "22", parentFolderId: "12", name: "ABC-123.mp4", createTime: "2026-01-03", isFolder: true },
    ]);
    expect(normalize115SearchResults({ data: [{ fid: "1", pid: "10", n: "ABC-123.mp4" }, { fid: "2", pid: "11", n: "ABC-123.srt" }] })).toHaveLength(1);

    const allPage = await adapter.searchFilePage("ABC-123");
    expect(new URL(request.mock.calls[0][0].url).searchParams.has("type")).toBe(false);
    expect(allPage.items).toHaveLength(1);
    expect(allPage.subtitles).toHaveLength(1);
    expect(allPage.folders).toEqual([
        { folderId: "12", parentFolderId: "12", name: "ABC-123.srt", createTime: "", isFolder: true },
    ]);
    expect(allPage.scanned).toBe(4);

    await adapter.searchFilePage("ABC-123", { mediaType: "video" });
    expect(new URL(request.mock.calls[1][0].url).searchParams.get("type")).toBe("4");
});

it("resolves checkAccount via 3-tier getAccountIdentity even with empty downpath, distinguishes auth failures from transient errors", async () => {
    const fallbackRequest = vi.fn(async (options) => {
        if (options.url.includes("/offine/downpath")) return { data: { state: true, data: [] } };
        if (options.url.includes("ct=offline&ac=space")) return { data: { sign: "only-sign" } };
        if (options.url === "https://my.115.com/?ct=ajax&ac=nav") return { data: { state: true, data: { user_id: 77001 } } };
        throw new Error(`Unexpected url: ${options.url}`);
    });
    const fallbackAdapter = createOne115Adapter({ request: fallbackRequest });
    await expect(fallbackAdapter.checkAccount()).resolves.toEqual({ authenticated: true, accountId: "77001" });
    expect(fallbackRequest.mock.calls.some(([opt]) => opt.url.includes("downpath"))).toBe(false);

    const unauthAdapter = createOne115Adapter({
        request: vi.fn(async () => ({ data: { state: false, errNo: 990001 } })),
    });
    await expect(unauthAdapter.checkAccount()).resolves.toEqual({ authenticated: false, accountId: "" });

    const tier3Adapter = createOne115Adapter({
        request: vi.fn(async (options) => {
            if (options.url.includes("ct=offline&ac=space")) return { status: 401, data: { state: false } };
            if (options.url === "https://my.115.com/?ct=ajax&ac=nav") return { data: { state: false } };
            if (options.url === "https://webapi.115.com/files/index_info") return { data: { state: true, data: { uid: "99003" } } };
            throw new Error(`Unexpected url: ${options.url}`);
        }),
    });
    await expect(tier3Adapter.checkAccount()).resolves.toEqual({ authenticated: true, accountId: "99003" });

    for (const transient of [
        Object.assign(new Error("offline"), { code: "NETWORK_ERROR" }),
        Object.assign(new Error("timeout"), { code: "TIMEOUT" }),
        Object.assign(new Error("rate limited"), { code: "RATE_LIMITED" }),
        Object.assign(new Error("aborted"), { code: "ABORTED" }),
        Object.assign(new Error("circuit open"), { code: "CIRCUIT_OPEN" }),
    ]) {
        const transientAdapter = createOne115Adapter({
            request: vi.fn().mockRejectedValueOnce(transient),
        });
        await expect(transientAdapter.checkAccount()).rejects.toBe(transient);
    }
});

it("soft-deletes files in batches of 60 and moves items with conflict policies", async () => {
    const ids = Array.from({ length: 65 }, (_, index) => String(index + 1));
    const request = vi.fn(async (options) => {
        if (options.url.includes("ct=offline&ac=space")) return { data: { sign: "s", uid: 1 } };
        return { data: { state: true } };
    });
    const adapter = createOne115Adapter({ request });

    await expect(adapter.deleteFiles(ids, { expectedAccountId: "1" })).resolves.toEqual({ success: true, deleted: 65, batches: 2 });
    const deleteCalls = request.mock.calls.filter(([options]) => options.url === "https://webapi.115.com/rb/delete");
    expect(deleteCalls).toHaveLength(2);
    expect(deleteCalls[0][0]).toMatchObject({ method: "POST", retryCount: 0, capability: "file.delete" });
    const batch1 = new URLSearchParams(deleteCalls[0][0].body);
    const batch2 = new URLSearchParams(deleteCalls[1][0].body);
    expect(batch1.get("fid[0]")).toBe("1");
    expect(batch1.get("fid[59]")).toBe("60");
    expect(batch1.has("fid[60]")).toBe(false);
    expect(batch1.get("ignore_warn")).toBe("1");
    expect(batch2.get("fid[0]")).toBe("61");
    expect(batch2.get("fid[4]")).toBe("65");

    await expect(adapter.moveItems(["101", "102"], "20", {
        expectedAccountId: "1",
        conflictPolicy: { "101": "merge", "102": "keep_both" },
    })).resolves.toEqual({ success: true, moved: 2 });
    const moveCall = request.mock.calls.find(([options]) => options.url === "https://webapi.115.com/files/move");
    expect(moveCall[0]).toMatchObject({ method: "POST", retryCount: 0, capability: "file.move" });
    const moveBody = new URLSearchParams(moveCall[0].body);
    expect(moveBody.get("pid")).toBe("20");
    expect(moveBody.get("fid[0]")).toBe("101");
    expect(moveBody.get("fid[1]")).toBe("102");
    expect(JSON.parse(moveBody.get("conflict_policy"))).toEqual({ "101": { action: "merge" }, "102": { action: "keep_both" } });
});

it("keeps ensureFolderPath read-only by default and creates missing segments only when create is true", async () => {
    const readOnlyRequest = vi.fn(async (options) => {
        if (options.url.includes("ct=offline&ac=space")) return { data: { sign: "s", uid: 1 } };
        if (options.url.includes("/files/getid")) return { data: { state: false, id: 0 } };
        throw new Error(`Unexpected request: ${options.url}`);
    });
    const readOnlyAdapter = createOne115Adapter({ request: readOnlyRequest });
    await expect(readOnlyAdapter.ensureFolderPath("/云下载/演员A", { expectedAccountId: "1" })).resolves.toEqual({
        folderId: null,
        path: "/云下载/演员A",
        created: false,
        exists: false,
    });
    expect(readOnlyRequest.mock.calls.some(([options]) => options.url.includes("/files/add"))).toBe(false);

    const createRequest = vi.fn(async (options) => {
        if (options.url.includes("ct=offline&ac=space")) return { data: { sign: "s", uid: 1 } };
        if (options.url.includes("/files/getid")) {
            const path = new URL(options.url).searchParams.get("path");
            if (path === "/云下载") return { data: { state: true, id: "10" } };
            return { data: { state: false, id: 0 } };
        }
        if (options.url === "https://webapi.115.com/files/add") {
            return { data: { state: true, cid: "20" } };
        }
        throw new Error(`Unexpected request: ${options.url}`);
    });
    const createAdapter = createOne115Adapter({ request: createRequest });
    await expect(createAdapter.ensureFolderPath("云下载/演员A", { create: true, expectedAccountId: "1" })).resolves.toEqual({
        folderId: "20",
        path: "/云下载/演员A",
        created: true,
        exists: true,
    });
    const addCall = createRequest.mock.calls.find(([options]) => options.url === "https://webapi.115.com/files/add");
    expect(addCall[0]).toMatchObject({ method: "POST", retryCount: 0, capability: "folder.create" });
    expect(new URLSearchParams(addCall[0].body).get("cname")).toBe("演员A");
    expect(new URLSearchParams(addCall[0].body).get("pid")).toBe("10");
    const getIdPaths = createRequest.mock.calls
        .filter(([options]) => options.url.includes("/files/getid"))
        .map(([options]) => new URL(options.url).searchParams.get("path"));
    expect(getIdPaths).toEqual(["/云下载/演员A", "/云下载"]);

    const singleLevelCalls = [];
    const singleLevelAdapter = createOne115Adapter({
        request: vi.fn(async (options) => {
            singleLevelCalls.push(options);
            if (options.url.includes("ct=offline&ac=space")) return { data: { sign: "s", uid: 1 } };
            if (options.url.includes("/files/getid")) return { data: { state: false, id: 0 } };
            if (options.url === "https://webapi.115.com/files/add") return { data: { state: true, cid: "31" } };
            throw new Error(`Unexpected request: ${options.url}`);
        }),
    });
    await expect(singleLevelAdapter.ensureFolderPath("/单层目录", { create: true, expectedAccountId: "1" })).resolves.toEqual({
        folderId: "31", path: "/单层目录", created: true, exists: true,
    });
    expect(singleLevelCalls.filter((opt) => opt.url.includes("/files/getid")).map((opt) => new URL(opt.url).searchParams.get("path"))).toEqual(["/单层目录"]);
    expect(singleLevelCalls.filter((opt) => opt.url === "https://webapi.115.com/files/add")).toHaveLength(1);

    const existingCalls = [];
    const existingAdapter = createOne115Adapter({
        request: vi.fn(async (options) => {
            existingCalls.push(options);
            if (options.url.includes("ct=offline&ac=space")) return { data: { sign: "s", uid: 1 } };
            if (options.url.includes("/files/getid")) return { data: { state: true, id: "42" } };
            throw new Error(`Unexpected request: ${options.url}`);
        }),
    });
    await expect(existingAdapter.ensureFolderPath("/已存在/目录", { create: true, expectedAccountId: "1" })).resolves.toEqual({
        folderId: "42", path: "/已存在/目录", created: false, exists: true,
    });
    expect(existingCalls.filter((opt) => opt.url.includes("/files/getid")).map((opt) => new URL(opt.url).searchParams.get("path"))).toEqual(["/已存在/目录"]);
    expect(existingCalls.some((opt) => opt.url === "https://webapi.115.com/files/add")).toBe(false);
});

it("searches folders with type=0, fetches direct urls, and forwards new methods through OfflineService", async () => {
    const request = vi.fn(async (options) => {
        if (options.url.includes("/files/search")) {
            return {
                data: {
                    count: 2,
                    data: [
                        { n: "三上悠亚", cid: "30", pid: "10", t: "2026-01-01" },
                        { n: "ABC-123.mp4", fid: "99", pid: "30", pc: "pick-99" },
                    ],
                },
            };
        }
        if (options.url.startsWith("https://proapi.115.com/app/chrome/downurl")) {
            return { data: { state: true, data: "encrypted" } };
        }
        return { data: { state: true } };
    });
    const adapter = createOne115Adapter({ request });
    const integrations = { getAdapter: (id) => (id === "one115" ? adapter : {}) };
    const offline = new OfflineService(integrations);

    const folders = await offline.searchFolders("one115", "三上", { limit: 20 });
    expect(new URL(request.mock.calls[0][0].url).searchParams.get("type")).toBe("0");
    expect(folders.items).toEqual([
        { folderId: "30", parentFolderId: "10", name: "三上悠亚", createTime: "2026-01-01" },
    ]);

    const md5 = (input) => createHash("md5").update(String(input)).digest("hex");
    const direct = await offline.getDirectUrl("one115", { videoId: "pick99" }, {
        md5,
        timestampSec: 1733539200,
        decodePayload: () => JSON.stringify({ "99": { url: { url: "https://cdn.115.com/direct.mp4" } } }),
    });
    expect(direct).toBe("https://cdn.115.com/direct.mp4");
    expect(offline.getPlayUrl("one115", { videoId: "pick99" }, "115master")).toBe("https://115.com/web/lixian/master/video/?pick_code=pick99");
    expect(offline.getPlayUrl("one115", {})).toBeNull();
    expect(offline.getFolderUrl("one115", "30")).toBe("https://115.com/?cid=30&offset=0&mode=wangpan");
    expect(offline.getFolderUrl("one115", "bad-cid")).toBeNull();
});

it("handles delete/move/createFolder/ensureFolderPath edge cases and forwards all new methods via OfflineService while keeping pan123 compatible", async () => {
    const calls = [];
    let createdSeq = 100;
    const request = vi.fn(async (options) => {
        calls.push(options);
        if (options.url.includes("ct=offline&ac=space")) return { data: { sign: "s", uid: 1 } };
        if (options.url.includes("ct=lixian&ac=task_lists")) return { data: { state: true, total: 1, tasks: [{ info_hash: "h1", name: "t1", status: 2, percentDone: 100 }] } };
        if (options.url.includes("/files/getid")) return { data: { state: false, id: 0 } };
        if (options.url === "https://webapi.115.com/files/add") {
            createdSeq += 1;
            return { data: { state: true, cid: String(createdSeq) } };
        }
        if (options.url.startsWith("https://webapi.115.com/files?")) {
            return { data: { state: true, count: 0, path: [{ cid: 0, name: "根目录" }], data: [] } };
        }
        if (options.url === "https://uplb.115.com/3.0/sampleinitupload.php") {
            return { data: { state: 1, status: 2, file_id: "rapid-1" } };
        }
        return { data: { state: true } };
    });

    const one115Adapter = createOne115Adapter({ request });
    const pan123Adapter = createPan123Adapter({
        request: async () => ({
            status: 200,
            data: { code: 0, data: { total: 1, list: [{ task_id: 7, name: "demo", status: 2, progress: 100 }] } },
        }),
    });
    const offline = new OfflineService({
        getAdapter: (id) => (id === "one115" ? one115Adapter : pan123Adapter),
    });

    await expect(offline.deleteFiles("one115", [], { expectedAccountId: "1" })).resolves.toEqual({ success: true, deleted: 0, batches: 0 });
    expect(calls.some((opt) => opt.url === "https://webapi.115.com/rb/delete")).toBe(false);

    const exact60 = Array.from({ length: 60 }, (_, idx) => String(idx + 1));
    await expect(offline.deleteFiles("one115", exact60, { expectedAccountId: "1" })).resolves.toEqual({ success: true, deleted: 60, batches: 1 });
    await expect(offline.deleteFiles("one115", Array.from({ length: 121 }, (_, idx) => String(idx + 1)))).resolves.toEqual({ success: true, deleted: 121, batches: 3 });

    await expect(offline.moveItems("one115", [], "20")).resolves.toEqual({ success: true, moved: 0 });
    await expect(offline.moveItems("one115", ["11"], "20", { conflictPolicy: "keep_both" })).resolves.toEqual({ success: true, moved: 1 });
    const moveCall = calls.find((opt) => opt.url === "https://webapi.115.com/files/move");
    expect(JSON.parse(new URLSearchParams(moveCall.body).get("conflict_policy"))).toEqual({ "11": { action: "keep_both" } });

    await expect(offline.createFolder("one115", "一级目录", undefined, { expectedAccountId: "1" })).resolves.toMatchObject({
        success: true, folderId: "101", name: "一级目录", parentFolderId: "0",
    });
    await expect(offline.ensureFolderPath("one115", "/")).resolves.toEqual({ folderId: "0", path: "/", created: false, exists: true });
    await expect(offline.ensureFolderPath("one115", "/A/B/C", { create: true, expectedAccountId: "1" })).resolves.toEqual({
        folderId: "104", path: "/A/B/C", created: true, exists: true,
    });
    const createCalls = calls.filter((opt) => opt.url === "https://webapi.115.com/files/add").slice(-3);
    expect(createCalls.map((opt) => [new URLSearchParams(opt.body).get("pid"), new URLSearchParams(opt.body).get("cname")])).toEqual([
        ["0", "A"], ["102", "B"], ["103", "C"],
    ]);
    const multiCreateGetIdPaths = calls
        .slice(calls.findIndex((opt) => opt.url.includes("/files/getid") && opt.url.includes("%2FA%2FB%2FC")))
        .filter((opt) => opt.url.includes("/files/getid"))
        .map((opt) => new URL(opt.url).searchParams.get("path"));
    expect(multiCreateGetIdPaths).toEqual(["/A/B/C", "/A", "/A/B", "/A/B/C"]);

    await expect(offline.uploadAsset("one115", {
        folderId: "10", filename: "cover.jpg", bytes: new Uint8Array([1, 2]).buffer,
    }, { expectedAccountId: "1" })).resolves.toEqual({ success: true, fileId: "rapid-1", rapid: true, needsVerify: true });
    await expect(offline.listDirectory("one115", "0")).resolves.toMatchObject({ path: "/", items: [] });
    await expect(offline.listTasks("one115")).resolves.toMatchObject({ total: 1, items: [{ id: "h1" }] });
    await expect(offline.listTasks("pan123", { token: "secret" })).resolves.toMatchObject({ total: 1, items: [{ id: "7", name: "demo" }] });
    expect(offline.getPlayUrl("pan123", { videoId: "x" })).toBeNull();
    expect(offline.getFolderUrl("pan123", "1")).toBeNull();
    expect(() => offline.deleteFiles("pan123", ["1"])).toThrow(/does not support file deletion/);
    expect(() => offline.moveItems("pan123", ["1"], "2")).toThrow(/does not support moving items/);
    expect(() => offline.ensureFolderPath("pan123", "/a")).toThrow(/does not support folder resolution/);
    expect(() => offline.createFolder("pan123", "a")).toThrow(/does not support folder creation/);
    expect(() => offline.uploadAsset("pan123", {})).toThrow(/does not support asset upload/);
    expect(() => offline.searchFolders("pan123", "a")).toThrow(/does not support folder search/);
    expect(() => offline.getDirectUrl("pan123", "x")).toThrow(/does not support direct URL resolution/);
});

it("falls back through my.115.com nav and webapi index_info for account identity and submit uid resolution", async () => {
    const navRequest = vi.fn(async (options) => {
        if (options.url.includes("ct=offline&ac=space")) return { data: "<!doctype html><html><title>登录 115</title></html>", finalUrl: "https://115.com/?goto=https%3A%2F%2F115.com" };
        if (options.url === "https://my.115.com/?ct=ajax&ac=nav") return { data: { state: true, data: { user_id: 42001 } } };
        throw new Error(`Unexpected url: ${options.url}`);
    });
    const navAdapter = createOne115Adapter({ request: navRequest });
    await expect(navAdapter.getAccountIdentity()).resolves.toEqual({ accountId: "42001" });
    expect(navRequest.mock.calls.map(([opt]) => new URL(opt.url).hostname)).toEqual(["115.com", "my.115.com"]);

    const indexRequest = vi.fn(async (options) => {
        if (options.url.includes("ct=offline&ac=space")) return { data: { sign: "only-sign" } };
        if (options.url === "https://my.115.com/?ct=ajax&ac=nav") return { data: { state: false } };
        if (options.url === "https://webapi.115.com/files/index_info") return { data: { state: true, data: { user_id: "88002" } } };
        if (options.url.includes("ac=add_task_url")) return { data: { state: true, task_id: "t-88" } };
        throw new Error(`Unexpected url: ${options.url}`);
    });
    const indexAdapter = createOne115Adapter({ request: indexRequest });
    await expect(indexAdapter.submit("magnet:?xt=urn:btih:abc", { expectedAccountId: "88002" })).resolves.toEqual({ success: true, taskId: "t-88" });
    const submitCall = indexRequest.mock.calls.find(([opt]) => opt.url.includes("ac=add_task_url"));
    expect(new URLSearchParams(submitCall[0].body).get("uid")).toBe("88002");

    const mismatchAdapter = createOne115Adapter({
        request: vi.fn(async (options) => {
            if (options.url.includes("ct=offline&ac=space")) return { data: { sign: "only-sign" } };
            if (options.url === "https://my.115.com/?ct=ajax&ac=nav") return { data: { state: true, data: { user_id: "999" } } };
            throw new Error(`Unexpected url: ${options.url}`);
        }),
    });
    await expect(mismatchAdapter.submit("magnet:?xt=urn:btih:abc", { expectedAccountId: "88002" })).rejects.toMatchObject({ code: "SUBMISSION_ACCOUNT_CHANGED" });

    // passport.115.com without ?goto= still falls back through nav, and listTasks carries default 115 web headers + non-anonymous credentials
    const passportRequest = vi.fn(async (options) => {
        if (options.url.includes("ct=offline&ac=space")) return { finalUrl: "https://passport.115.com/", data: { sign: "s" } };
        if (options.url === "https://my.115.com/?ct=ajax&ac=nav") return { data: { state: true, data: { uid: "55001" } } };
        if (options.url.includes("ac=task_lists")) return { data: { state: true, total: 0, tasks: [] } };
        throw new Error(`Unexpected url: ${options.url}`);
    });
    const passportAdapter = createOne115Adapter({ request: passportRequest });
    await expect(passportAdapter.getAccountIdentity()).resolves.toEqual({ accountId: "55001" });
    await expect(passportAdapter.listTasks()).resolves.toEqual({ page: 1, total: 0, items: [] });
    expect(passportRequest.mock.calls[2][0]).toMatchObject({
        headers: { Accept: "application/json, text/plain, */*", Referer: "https://115.com/" },
        requestOptions: { anonymous: false },
    });

    // submit() never sends uid="undefined" when space has sign but all identity steps lack numeric uid
    const noUidRequest = vi.fn(async (options) => {
        if (options.url.includes("ct=offline&ac=space")) return { data: { sign: "only-sign" } };
        if (options.url === "https://my.115.com/?ct=ajax&ac=nav") return { data: { state: true, data: { user_id: "0" } } };
        if (options.url === "https://webapi.115.com/files/index_info") return { data: { state: true, data: {} } };
        throw new Error(`Unexpected url: ${options.url}`);
    });
    const noUidAdapter = createOne115Adapter({ request: noUidRequest });
    await expect(noUidAdapter.submit("magnet:?xt=urn:btih:abc")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    expect(noUidRequest.mock.calls.some(([opt]) => opt.url.includes("ac=add_task_url"))).toBe(false);
});

it("hardens searchFilePage timeout, retryCount=0, pacing throttle, abort handling, and offset>0 EOF", async () => {
    vi.useFakeTimers();
    try {
        vi.setSystemTime(new Date("2026-12-09T00:00:00.000Z"));
        const dispatchedAt = [];
        const request = vi.fn(async (options) => {
            dispatchedAt.push(Date.now());
            if (options.url.includes("offset=50")) {
                return { status: 200, data: { count: 100, data: [] } };
            }
            return { status: 200, data: { count: 1, data: [{ fid: "1", n: "ABC-1.mp4" }] } };
        });
        const adapter = createOne115Adapter({ request });

        await expect(adapter.searchFilePage("ABC-1")).resolves.toMatchObject({ items: [{ fileId: "1" }], hasMore: false });
        expect(request.mock.calls[0][0]).toMatchObject({ timeout: 15_000, retryCount: 0 });

        const secondPromise = adapter.searchFilePage("ABC-1", { offset: 50, limit: 50 });
        await vi.advanceTimersByTimeAsync(79);
        expect(request).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        await expect(secondPromise).resolves.toEqual({
            items: [],
            subtitles: [],
            folders: [],
            total: 100,
            nextOffset: 50,
            hasMore: false,
            scanned: 0,
        });
        expect(dispatchedAt[1] - dispatchedAt[0]).toBeGreaterThanOrEqual(80);

        // Middle queued search aborted while waiting does not block subsequent searches and keeps pacing
        const middleController = new AbortController();
        const secondBatch = adapter.searchFilePage("ABC-2");
        const abortedMiddle = adapter.searchFilePage("ABC-3", { scope: { signal: middleController.signal } });
        const fourthBatch = adapter.searchFilePage("ABC-4");
        middleController.abort();
        await expect(abortedMiddle).rejects.toMatchObject({ code: "ABORTED" });
        await vi.advanceTimersByTimeAsync(80);
        await expect(secondBatch).resolves.toMatchObject({ items: [{ fileId: "1" }] });
        await vi.advanceTimersByTimeAsync(80);
        await expect(fourthBatch).resolves.toMatchObject({ items: [{ fileId: "1" }] });
        expect(dispatchedAt[3] - dispatchedAt[2]).toBeGreaterThanOrEqual(80);
        expect(request).toHaveBeenCalledTimes(4);

        const unthrottledRequest = vi.fn(async () => ({ status: 200, data: { count: 0, data: [] } }));
        const unthrottled = createOne115Adapter({ request: unthrottledRequest }, { searchMinIntervalMs: 0 });
        await Promise.all([
            unthrottled.searchFilePage("A"),
            unthrottled.searchFilePage("B"),
        ]);
        expect(unthrottledRequest).toHaveBeenCalledTimes(2);
    } finally {
        vi.useRealTimers();
    }
});

it("hardens renameFile headers, retryCount, dispatch hook, skipAccountCheck, and success variants", async () => {
    const onMutationDispatch = vi.fn();
    const onDispatchFallback = vi.fn();
    const request = vi.fn()
        .mockResolvedValueOnce({ status: 200, data: JSON.stringify({ state: true, errno: 0 }) })
        .mockResolvedValueOnce({ status: 200, data: { errno: 0 } })
        .mockResolvedValueOnce({ status: 200, data: { success: true } })
        .mockResolvedValueOnce({ status: 200, data: { state: 1 } });
    const adapter = createOne115Adapter({ request });

    await expect(adapter.renameFile("12", "  ABC-12.mp4  ", {
        expectedAccountId: "9",
        skipAccountCheck: true,
        onMutationDispatch,
    })).resolves.toEqual({ success: true });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toMatchObject({
        method: "POST",
        retryCount: 0,
        onDispatch: onMutationDispatch,
        headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
    });
    expect(new URLSearchParams(request.mock.calls[0][0].body).get("fid")).toBe("12");
    expect(new URLSearchParams(request.mock.calls[0][0].body).get("file_name")).toBe("ABC-12.mp4");

    await expect(adapter.renameFile(13, "ABC-13.mp4", { onDispatch: onDispatchFallback })).resolves.toEqual({ success: true });
    expect(request.mock.calls[1][0].onDispatch).toBe(onDispatchFallback);
    await expect(adapter.renameFile("14", "ABC-14.mp4")).resolves.toEqual({ success: true });
    await expect(adapter.renameFile("15", "ABC-15.mp4")).resolves.toEqual({ success: true });
});

it("converges searchFolders offset>0 empty page safely to hasMore=false", async () => {
    const adapter = createOne115Adapter({
        request: vi.fn(async () => ({
            status: 200,
            data: { count: 100, data: [] },
        })),
    });
    await expect(adapter.searchFolders("目录", { offset: 50, limit: 50 })).resolves.toEqual({
        items: [],
        total: 100,
        nextOffset: 50,
        hasMore: false,
        scanned: 0,
    });
});

it("prefers exact Unix tp/te timestamps over formatted t/create_time in search entries and searchFolders", async () => {
    const entries = normalize115SearchEntries({
        data: [
            { fid: "1", pid: "10", pc: "pc-1", n: "A.mp4", tp: "1797928911", te: "1797929446", t: "2026-12-22 16:36" },
            { fid: "2", pid: "10", n: "A.srt", tp: "0", te: " 1797929446 ", t: "2026-12-22" },
            { fid: "0", pid: "10", cid: "20", n: "DIR-A", tp: "", te: "1797929500", t: "2026-12-22" },
            { fid: "3", pid: "10", n: "B.srt", tp: "0", te: "0", t: "0", create_time: "0" },
        ],
    });
    expect(entries.videos[0].createTime).toBe("1797928911");
    expect(entries.subtitles[0].createTime).toBe("1797929446");
    expect(entries.folders[0].createTime).toBe("1797929500");
    expect(entries.subtitles[1].createTime).toBe("");

    const adapter = createOne115Adapter({
        request: vi.fn(async () => ({
            status: 200,
            data: {
                count: 2,
                data: [
                    { cid: "30", pid: "10", n: "F1", tp: "1797928911", te: "1797929446", t: "2026-12-22 16:36" },
                    { cid: "31", pid: "10", n: "F2", tp: "0", t: "2026-12-22", create_time: "1734850100" },
                ],
            },
        })),
    });
    const folders = await adapter.searchFolders("F");
    expect(folders.items.map((item) => item.createTime)).toEqual(["1797928911", "1734850100"]);
});

it("forwards only valid numeric cid options in searchFilePage", async () => {
    const request = vi.fn(async () => ({ status: 200, data: { count: 0, data: [] } }));
    const adapter = createOne115Adapter({ request }, { searchMinIntervalMs: 0 });

    await adapter.searchFilePage("ABC-1", { cid: "12345" });
    await adapter.searchFilePage("ABC-1", { cid: " 123 " });
    await adapter.searchFilePage("ABC-1", { cid: 67890 });
    await adapter.searchFilePage("ABC-1", { cid: 0 });
    for (const invalidCid of ["", "   ", "abc", "-1", "12.5", 12.5, undefined, null]) {
        await adapter.searchFilePage("ABC-1", { cid: invalidCid });
    }
    await adapter.searchFolders("F", { cid: "12345" });

    const cids = request.mock.calls.map(([options]) => new URL(options.url).searchParams.get("cid"));
    expect(cids).toEqual(["12345", "123", "67890", "0", null, null, null, null, null, null, null, null, "12345"]);
});

it("hardens searchFolders cid forwarding, timeout, retryCount=0, pacing throttle, and parentFolderId retention", async () => {
    vi.useFakeTimers();
    try {
        vi.setSystemTime(new Date("2026-12-26T00:00:00.000Z"));
        const dispatchedAt = [];
        const request = vi.fn(async (options) => {
            dispatchedAt.push(Date.now());
            return {
                status: 200,
                data: {
                    count: 2,
                    data: [
                        { cid: "301", pid: "12345", n: "三上悠亜", tp: "1797928911" },
                        { cid: "302", pid: "99999", n: "三上悠亜-wrong-parent", tp: "1797928912" },
                    ],
                },
            };
        });
        const adapter = createOne115Adapter({ request });

        const first = await adapter.searchFolders("三上", { cid: "12345" });
        const firstUrl = new URL(request.mock.calls[0][0].url);
        expect(firstUrl.searchParams.get("cid")).toBe("12345");
        expect(firstUrl.searchParams.get("type")).toBe("0");
        expect(request.mock.calls[0][0]).toMatchObject({
            capability: "folder.search",
            timeout: 15_000,
            retryCount: 0,
        });
        expect(first.items).toEqual([
            { folderId: "301", parentFolderId: "12345", name: "三上悠亜", createTime: "1797928911" },
            { folderId: "302", parentFolderId: "99999", name: "三上悠亜-wrong-parent", createTime: "1797928912" },
        ]);

        // Second search must wait for the 80ms pacing slot shared with searchFilePage
        const secondPromise = adapter.searchFolders("三上", { cid: "abc" });
        await vi.advanceTimersByTimeAsync(79);
        expect(request).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        await secondPromise;
        expect(new URL(request.mock.calls[1][0].url).searchParams.get("cid")).toBeNull();
        expect(dispatchedAt[1] - dispatchedAt[0]).toBeGreaterThanOrEqual(80);

        // Blank, whitespace, and non-numeric cid values are omitted
        for (const invalidCid of ["", "   ", "-1", "12.5", null, undefined]) {
            const p = adapter.searchFolders("三上", { cid: invalidCid });
            await vi.advanceTimersByTimeAsync(80);
            await p;
        }
        const invalidCidParams = request.mock.calls.slice(2).map(([options]) => new URL(options.url).searchParams.get("cid"));
        expect(invalidCidParams).toEqual([null, null, null, null, null, null]);

        // Valid numeric variants ("0", number, trimmed string) are forwarded verbatim
        const validInputs = ["0", 12345, " 123 "];
        for (const cid of validInputs) {
            const p = adapter.searchFolders("三上", { cid });
            await vi.advanceTimersByTimeAsync(80);
            await p;
        }
        const validCidParams = request.mock.calls.slice(8).map(([options]) => new URL(options.url).searchParams.get("cid"));
        expect(validCidParams).toEqual(["0", "12345", "123"]);
    } finally {
        vi.useRealTimers();
    }
});

it("blocks self-move only when folderIds explicitly contains target pid and keeps same-number file moves working", async () => {
    const request = vi.fn(async (options) => {
        if (options.url.includes("ct=offline&ac=space")) return { data: { sign: "s", uid: 1 } };
        if (options.url === "https://webapi.115.com/files/move") return { data: { state: true } };
        throw new Error(`Unexpected request: ${options.url}`);
    });
    const adapter = createOne115Adapter({ request });

    await expect(adapter.moveItems(["20"], "20", {
        expectedAccountId: "1",
        folderIds: [" 20 "],
    })).rejects.toMatchObject({
        code: "UNSUPPORTED",
        message: "不能将文件夹移入自身",
    });
    await expect(adapter.moveItems(["20"], "20", {
        expectedAccountId: "1",
        folderIds: ["0"],
    })).rejects.toMatchObject({
        code: "UNSUPPORTED",
    });
    expect(request).not.toHaveBeenCalled();

    await expect(adapter.moveItems(["20"], "20", {
        expectedAccountId: "1",
    })).resolves.toEqual({ success: true, moved: 1 });
    await expect(adapter.moveItems(["30"], "20", {
        expectedAccountId: "1",
        folderIds: ["30"],
    })).resolves.toEqual({ success: true, moved: 1 });

    const moveCalls = request.mock.calls.filter(([options]) => options.url === "https://webapi.115.com/files/move");
    expect(moveCalls).toHaveLength(2);
    expect(moveCalls[0][0]).toMatchObject({ method: "POST", retryCount: 0, capability: "file.move" });
    expect(new URLSearchParams(moveCalls[0][0].body).get("fid[0]")).toBe("20");
    expect(new URLSearchParams(moveCalls[0][0].body).get("pid")).toBe("20");
});

it("blocks leading-zero and double-zero folder self-moves with zero network requests", async () => {
    const gmRequest = vi.fn(async (options) => {
        if (options.url.includes("ct=offline&ac=space")) return { data: { sign: "s", uid: 1 } };
        if (options.url === "https://webapi.115.com/files/move") return { data: { state: true } };
        throw new Error(`Unexpected request: ${options.url}`);
    });
    const adapter = createOne115Adapter({ request: gmRequest });

    await expect(adapter.moveItems(["20"], "020", {
        expectedAccountId: "1",
        folderIds: ["20"],
    })).rejects.toMatchObject({ code: "UNSUPPORTED", message: "不能将文件夹移入自身" });
    await expect(adapter.moveItems(["020"], "20", {
        expectedAccountId: "1",
        folderIds: ["020"],
    })).rejects.toMatchObject({ code: "UNSUPPORTED", message: "不能将文件夹移入自身" });
    await expect(adapter.moveItems(["00"], "0", {
        expectedAccountId: "1",
        folderIds: ["00"],
    })).rejects.toMatchObject({ code: "UNSUPPORTED", message: "不能将文件夹移入自身" });
    await expect(adapter.moveItems(["20"], "0", {
        expectedAccountId: "1",
        folderIds: [/** @type {any} */ (20n)],
    })).rejects.toMatchObject({ code: "UNSUPPORTED", message: "115 移动条目 ID 无效" });
    await expect(adapter.moveItems(["20"], "30", {
        expectedAccountId: "1",
        folderIds: ["00"],
    })).rejects.toMatchObject({ code: "UNSUPPORTED", message: "115 移动条目 ID 无效" });
    await expect(adapter.moveItems(["20"], "30", {
        expectedAccountId: "1",
        folderIds: ["000"],
    })).rejects.toMatchObject({ code: "UNSUPPORTED", message: "115 移动条目 ID 无效" });
    await expect(adapter.moveItems(["00"], "20", {
        expectedAccountId: "1",
        folderIds: ["00"],
    })).rejects.toMatchObject({ code: "UNSUPPORTED", message: "115 移动条目 ID 无效" });
    await expect(adapter.moveItems(["00"], "20")).rejects.toMatchObject({
        code: "UNSUPPORTED",
        message: "115 移动条目 ID 无效",
    });

    expect(gmRequest).not.toHaveBeenCalled();
});
