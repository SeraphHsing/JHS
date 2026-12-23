import { expect, it, vi } from "vitest";
import { ONE115_ASSET_EXTENSIONS, assert115UploadTarget, list115Directory, upload115Asset, upload115Subtitle } from "../../src/integrations/one115/file-transfers.js";

const target = "https://bucket.oss-cn-shenzhen.aliyuncs.com/";
const init = { host: target, object: "files/fixed-object", policy: "temporary-policy", accessid: "temporary-access", signature: "temporary-signature", callback: "temporary-callback" };
const file = { accountId: "1", folderId: "10", filename: "ABC-123.zh.srt", bytes: new TextEncoder().encode("fixture").buffer };

it("uses 115 initialization then the exact returned OSS target with one-use signatures", async () => {
    const request = vi.fn().mockResolvedValueOnce({ data: init }).mockResolvedValueOnce({ data: { state: true, data: { file_id: "55" } }, finalUrl: target });
    const identity = vi.fn(async () => ({ accountId: "1" })), dispatch = vi.fn();
    expect(await upload115Subtitle({ request }, identity, file, { onMutationDispatch: dispatch })).toEqual({ success: true, fileId: "55" });
    expect(identity).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0][0]).toMatchObject({
        method: "POST",
        retryCount: 0,
        url: "https://uplb.115.com/3.0/sampleinitupload.php",
        headers: {
            Accept: "application/json, text/plain, */*",
            Referer: "https://115.com/",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        requestOptions: { anonymous: false },
    });
    expect(new URLSearchParams(request.mock.calls[0][0].body).get("target")).toBe("U_1_10");
    const upload = request.mock.calls[1][0];
    expect(upload).toMatchObject({ url: target, retryCount: 0, onDispatch: dispatch, requestOptions: { anonymous: true, redirect: "error" }, urlPolicy: { expectedUrl: target } });
    expect(upload.headers).toBeUndefined();
    expect(upload.body.get("key")).toBe(init.object);
    expect(upload.body.get("file").name).toBe(file.filename);
});

it.each(["http://bucket.oss-cn-shenzhen.aliyuncs.com/", "https://evil.example/", "https://bucket.oss-cn-shenzhen.aliyuncs.com/path", "https://user:pass@bucket.oss-cn-shenzhen.aliyuncs.com/", "https://bucket.oss-cn-shenzhen.aliyuncs.com/?token=x", "https://aliyuncs.com/"])("rejects untrusted upload targets %s", value => expect(() => assert115UploadTarget(value)).toThrow());

it("does not send signatures to an invalid target or after an account change", async () => {
    const request = vi.fn(async () => ({ data: { ...init, host: "https://evil.example" } }));
    await expect(upload115Subtitle({ request }, async () => ({ accountId: "1" }), file)).rejects.toThrow("上传目标");
    expect(request).toHaveBeenCalledOnce();
    request.mockClear().mockResolvedValue({ data: init });
    const identity = vi.fn().mockResolvedValueOnce({ accountId: "1" }).mockResolvedValueOnce({ accountId: "2" });
    await expect(upload115Subtitle({ request }, identity, file)).rejects.toThrow("账号已切换");
    expect(request).toHaveBeenCalledOnce();
});

it("reads unfiltered directory files including subtitles, folder entries, hashes, breadcrumbs and pickCode", async () => {
    const request = vi.fn(async () => ({
        data: {
            state: true,
            count: 2,
            path: [{ cid: 0, name: "根目录" }, { cid: "10", name: "电影" }],
            data: [{ n: "ABC-123.srt", fid: "55", s: 120, sha: "ABCD", pc: "pick-55" }, { n: "folder", cid: "99" }],
        },
    }));
    expect(await list115Directory({ request }, "10")).toMatchObject({
        hasMore: false,
        path: "/电影",
        breadcrumbs: [{ folderId: "10", name: "电影" }],
        items: [
            { fileId: "55", sha1: "abcd", pickCode: "pick-55", isFolder: false },
            { folderId: "99", pickCode: "", isFolder: true },
        ],
    });
    expect(request.mock.calls[0][0]).toMatchObject({
        headers: { Accept: "application/json, text/plain, */*", Referer: "https://115.com/" },
        responseType: "text",
        requestOptions: { anonymous: false },
    });
    expect(new URL(request.mock.calls[0][0].url).searchParams.has("type")).toBe(false);
    expect(Object.fromEntries(new URL(request.mock.calls[0][0].url).searchParams.entries())).toMatchObject({
        cid: "10",
        offset: "0",
        limit: "100",
        show_dir: "1",
        format: "json",
        aid: "1",
        o: "user_ptime",
        asc: "0",
        natsort: "1",
        record_open_time: "1",
    });

    const emptyPathRequest = vi.fn(async () => ({
        data: { state: true, count: 0, path: [{ cid: 0, name: "根目录" }], data: [] },
    }));
    await expect(list115Directory({ request: emptyPathRequest }, "10")).resolves.toMatchObject({ path: "", breadcrumbs: [] });
    await expect(list115Directory({ request: emptyPathRequest }, "0")).resolves.toMatchObject({ path: "/", breadcrumbs: [] });
});

it("uploads whitelisted assets via OSS with minimal contract and enforces strict rapid-upload criteria", async () => {
    const ossRequest = vi.fn()
        .mockResolvedValueOnce({ data: init })
        .mockResolvedValueOnce({ data: { state: true, data: { file_id: "77" } }, finalUrl: target });
    const identity = vi.fn(async () => ({ accountId: "1" }));
    const nfoFile = { accountId: "1", folderId: "10", filename: "ABC-123.nfo", bytes: new TextEncoder().encode("<movie/>").buffer };
    const ossResult = await upload115Asset({ request: ossRequest }, identity, nfoFile);
    expect(ossResult).toEqual({ success: true, fileId: "77" });
    expect("rapid" in ossResult).toBe(false);
    expect("needsVerify" in ossResult).toBe(false);

    const rapidRequest = vi.fn().mockResolvedValueOnce({ data: { state: 1, status: 2, file_id: "88" } });
    const rapidDispatch = vi.fn();
    const jpgFile = { accountId: "1", folderId: "10", filename: "poster.jpg", bytes: new Uint8Array([0xff, 0xd8, 0xff]).buffer };
    await expect(upload115Asset({ request: rapidRequest }, identity, jpgFile, { onMutationDispatch: rapidDispatch })).resolves.toEqual({
        success: true,
        fileId: "88",
        rapid: true,
        needsVerify: true,
    });
    expect(rapidDispatch).toHaveBeenCalledOnce();

    for (const ambiguous of [
        { state: true },
        { state: true, status: 2 },
        { state: true, status: 2, file_id: "   " },
        { state: true, status: 1, file_id: "88" },
        { state: true, status: "1", file_id: "88" },
        { state: 1, status: 0, file_id: "88" },
        { state: false, status: 2, file_id: "88" },
        { state: 0, status: 2, file_id: "88" },
        { state: true, status: 2, data: {} },
    ]) {
        const badRapid = vi.fn().mockResolvedValueOnce({ data: ambiguous });
        await expect(upload115Asset({ request: badRapid }, identity, jpgFile)).rejects.toThrow();
    }

    const rapidBoolRequest = vi.fn().mockResolvedValueOnce({ data: { state: true, status: 2, fid: "89" } });
    await expect(upload115Asset({ request: rapidBoolRequest }, identity, jpgFile)).resolves.toEqual({
        success: true,
        fileId: "89",
        rapid: true,
        needsVerify: true,
    });
});

it("allows all 10 whitelisted asset extensions and exact 5 MiB boundary, while rejecting empty buffers", async () => {
    expect(ONE115_ASSET_EXTENSIONS).toEqual(["srt", "ass", "ssa", "vtt", "sub", "nfo", "jpg", "jpeg", "png", "webp"]);
    const identity = vi.fn(async () => ({ accountId: "1" }));
    for (const ext of ONE115_ASSET_EXTENSIONS) {
        const request = vi.fn()
            .mockResolvedValueOnce({ data: init })
            .mockResolvedValueOnce({ data: { state: true, data: { file_id: `id-${ext}` } }, finalUrl: target });
        const result = await upload115Asset({ request }, identity, {
            accountId: "1",
            folderId: "10",
            filename: `ABC-123.${ext}`,
            bytes: new Uint8Array([1, 2, 3]).buffer,
        });
        expect(result).toEqual({ success: true, fileId: `id-${ext}` });
        expect("rapid" in result).toBe(false);
    }

    const exact5MiB = new ArrayBuffer(5 * 1024 * 1024);
    const maxRequest = vi.fn()
        .mockResolvedValueOnce({ data: init })
        .mockResolvedValueOnce({ data: { state: true, data: { file_id: "max-id" } }, finalUrl: target });
    await expect(upload115Asset({ request: maxRequest }, identity, {
        accountId: "1",
        folderId: "10",
        filename: "poster.png",
        bytes: exact5MiB,
    })).resolves.toEqual({ success: true, fileId: "max-id" });

    const rootDirRequest = vi.fn(async () => ({ data: { state: true, count: 0, data: [] } }));
    await expect(list115Directory({ request: rootDirRequest }, "0")).resolves.toMatchObject({ path: "/", breadcrumbs: [] });

    await expect(upload115Asset({ request: vi.fn() }, identity, {
        accountId: "1",
        folderId: "10",
        filename: "empty.nfo",
        bytes: new ArrayBuffer(0),
    })).rejects.toThrow("115 上传文件无效");
});

it("rejects non-whitelisted asset extensions, invalid filenames and payloads over 5 MiB", async () => {
    const request = vi.fn();
    const identity = vi.fn(async () => ({ accountId: "1" }));
    const smallBytes = new Uint8Array([1, 2, 3]).buffer;

    for (const filename of ["video.mp4", "evil.exe", "notes.txt", "page.html", "bad/name.jpg", "bad:name.png", "bad..webp", ".nfo"]) {
        await expect(upload115Asset({ request }, identity, { accountId: "1", folderId: "10", filename, bytes: smallBytes })).rejects.toThrow("115 上传文件无效");
    }
    const oversized = new ArrayBuffer(5 * 1024 * 1024 + 1);
    await expect(upload115Asset({ request }, identity, { accountId: "1", folderId: "10", filename: "fanart.webp", bytes: oversized })).rejects.toThrow("115 上传文件无效");
    expect(request).not.toHaveBeenCalled();
});

it("uses responseType text for Step 1 and Step 2 and sets acceptableStatuses [403] only on OSS POST", async () => {
    const ossTarget = "https://fhnfile.oss-cn-shenzhen.aliyuncs.com/";
    const ossInit = { ...init, host: ossTarget };
    const request = vi.fn()
        .mockResolvedValueOnce({ status: 200, data: JSON.stringify(ossInit) })
        .mockResolvedValueOnce({ status: 200, data: JSON.stringify({ state: true, data: { file_id: "900" } }), finalUrl: ossTarget });
    const identity = vi.fn(async () => ({ accountId: "1" }));
    const dispatch = vi.fn();

    await expect(upload115Asset({ request }, identity, file, { onMutationDispatch: dispatch })).resolves.toEqual({ success: true, fileId: "900" });

    const step1 = request.mock.calls[0][0];
    expect(step1.responseType).toBe("text");
    expect(step1.acceptableStatuses).toBeUndefined();
    expect(step1.retryCount).toBe(0);

    const step2 = request.mock.calls[1][0];
    expect(step2).toMatchObject({
        url: ossTarget,
        responseType: "text",
        acceptableStatuses: [403],
        retryCount: 0,
        onDispatch: dispatch,
        requestOptions: { anonymous: true, fetch: true, redirect: "error" },
    });
    expect(step2.headers).toBeUndefined();
    expect([...step2.body.keys()]).toEqual(["name", "key", "policy", "OSSAccessKeyId", "callback", "signature", "success_action_status", "file"]);
});

it("rejects null, empty, whitespace, or boolean directory count and attaches optional createTime only when non-empty", async () => {
    for (const badCount of [null, undefined, "", "   ", "\t\n", false, true]) {
        const request = vi.fn(async () => ({
            data: { state: true, count: badCount, data: [] },
        }));
        await expect(list115Directory({ request }, "10")).rejects.toThrow("115 目录分页信息无效");
    }

    const request = vi.fn(async () => ({
        data: {
            state: true,
            count: 7,
            data: [
                { fid: "1", n: "a.mp4", t: 1734850000 },
                { fid: "2", n: "b.mp4", create_time: "1734850100" },
                { fid: "3", n: "c.mp4", t: "", create_time: null },
                { fid: "4", n: "d.mp4" },
                { fid: "5", n: "e.mp4", tp: "1797928911", te: "1797929446", t: "2026-12-22 16:36" },
                { fid: "6", n: "f.mp4", tp: "0", te: "1797929446", t: "2026-12-22" },
                { fid: "7", n: "g.mp4", tp: "0", t: "0", create_time: "0" },
            ],
        },
    }));
    const result = await list115Directory({ request }, "10");
    expect(result.items[0].createTime).toBe("1734850000");
    expect(result.items[1].createTime).toBe("1734850100");
    expect("createTime" in result.items[2]).toBe(false);
    expect("createTime" in result.items[3]).toBe(false);
    expect(result.items[4].createTime).toBe("1797928911");
    expect(result.items[5].createTime).toBe("1797929446");
    expect("createTime" in result.items[6]).toBe(false);

    const stringCountRequest = vi.fn(async () => ({
        data: {
            state: true,
            count: "2060",
            data: [{ fid: "10", n: "video.mp4" }],
        },
    }));
    await expect(list115Directory({ request: stringCountRequest }, "10")).resolves.toMatchObject({
        total: 2060,
        nextOffset: 1,
        hasMore: true,
    });
});
