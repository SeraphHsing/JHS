import { expect, it, vi } from "vitest";
import { JhsError } from "../../src/core/jhs-error.js";
import { classify115OfflineError, createOne115Adapter, normalize115SearchEntries, normalize115SearchResults } from "../../src/integrations/one115/manifest.js";

it("rejects malformed 115 search responses", () => {
    expect(() => normalize115SearchResults({ state: true })).toThrow(/搜索响应无效/);
    expect(() => normalize115SearchEntries({ state: true })).toThrow(/搜索响应无效/);
});

it("ignores malformed, directory, or non-subtitle entries when normalizing search entries", () => {
    const result = normalize115SearchEntries({
        data: [
            null,
            "invalid",
            { fid: "", n: "ABC-123.srt" },
            { fid: "0", cid: "10", n: "ABC-123.ass" },
            { fid: "11", n: "ABC-123.nfo" },
            { fid: "12", n: "ABC-123.SRT" },
            { fid: "13", pid: 0, file_name: "ABC-123.vtt", size: "bad", create_time: 12345 },
        ],
    });
    expect(result.videos).toEqual([]);
    expect(result.subtitles).toEqual([
        { folderId: "", fileId: "12", name: "ABC-123.SRT", size: 0, createTime: "", isSubtitle: true },
        { folderId: "0", fileId: "13", name: "ABC-123.vtt", size: 0, createTime: "12345", isSubtitle: true },
    ]);
});

it("normalizes duplicate and login-required offline responses", async () => {
    for (const [message, code] of [["该任务已存在", "TASK_EXISTS"], ["请先登录", "AUTH_REQUIRED"]]) {
        const request = vi.fn()
            .mockResolvedValueOnce({ data: { sign: "s", time: "t", uid: 1 } })
            .mockResolvedValueOnce({ data: { state: false, error_msg: message } });
        await expect(createOne115Adapter({ request }).submit("magnet:?xt=urn:btih:abc")).rejects.toMatchObject({ code });
    }
});

it.each([{}, [], "ok", { task_id: "unconfirmed" }, { state: null }])("rejects an unconfirmed 115 offline response %j", async payload => {
    const request = vi.fn()
        .mockResolvedValueOnce({ data: { sign: "s", time: "t", uid: 1 } })
        .mockResolvedValueOnce({ data: JSON.stringify(payload) });
    await expect(createOne115Adapter({ request }).submit("magnet:?xt=urn:btih:abc")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    expect(request).toHaveBeenCalledTimes(2);
});

it("rejects an unconfirmed identity and a rename bound to another account", async () => {
    const missing = createOne115Adapter({ request: async () => ({ data: { sign: "fixture" } }) });
    await expect(missing.getAccountIdentity()).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    const request = vi.fn(async () => ({ data: { sign: "fixture", uid: 2 } }));
    await expect(createOne115Adapter({ request }).renameFile("1", "ABC-123.mp4", { expectedAccountId: "1" })).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls.every(([options]) => options.method === "GET")).toBe(true);
});

it("stops a bound offline submit if 115's final signing response belongs to another account", async () => {
    const request = vi.fn(async () => ({ data: { sign: "fixture", uid: 2 } }));
    const onMutationDispatch = vi.fn();
    await expect(createOne115Adapter({ request }).submit("magnet:?xt=urn:btih:abc", { expectedAccountId: "1", onMutationDispatch }))
        .rejects.toMatchObject({ code: "SUBMISSION_ACCOUNT_CHANGED" });
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][0].method).toBe("GET");
    expect(onMutationDispatch).not.toHaveBeenCalled();
});

it("rejects account switches with SUBMISSION_ACCOUNT_CHANGED on write and folder operations", async () => {
    const request = vi.fn(async () => ({ data: { sign: "fixture", uid: 2 } }));
    const adapter = createOne115Adapter({ request });
    const onMutationDispatch = vi.fn();

    await expect(adapter.deleteFiles(["10"], { expectedAccountId: "1", onMutationDispatch })).rejects.toMatchObject({ code: "SUBMISSION_ACCOUNT_CHANGED" });
    await expect(adapter.moveItems(["10"], "20", { expectedAccountId: "1", onMutationDispatch })).rejects.toMatchObject({ code: "SUBMISSION_ACCOUNT_CHANGED" });
    await expect(adapter.createFolder("新目录", "0", { expectedAccountId: "1", onMutationDispatch })).rejects.toMatchObject({ code: "SUBMISSION_ACCOUNT_CHANGED" });
    await expect(adapter.ensureFolderPath("/云下载/新目录", { create: true, expectedAccountId: "1", onMutationDispatch })).rejects.toMatchObject({ code: "SUBMISSION_ACCOUNT_CHANGED" });
    expect(onMutationDispatch).not.toHaveBeenCalled();
    expect(request.mock.calls.every(([options]) => options.method === "GET")).toBe(true);
});

it("rejects mid-flight account switch before ensureFolderPath creates a folder or before a subsequent delete batch", async () => {
    const folderDispatch = vi.fn();
    let spaceCalls = 0;
    const folderRequest = vi.fn(async (options) => {
        if (options.url.includes("ct=offline&ac=space")) {
            spaceCalls += 1;
            return { data: { sign: "s", uid: spaceCalls === 1 ? 1 : 2 } };
        }
        if (options.url.includes("/files/getid")) {
            const path = new URL(options.url).searchParams.get("path");
            if (path === "/云下载") return { data: { state: true, id: "10" } };
            return { data: { state: false, id: 0 } };
        }
        throw new Error(`Unexpected request: ${options.url}`);
    });
    const folderAdapter = createOne115Adapter({ request: folderRequest });
    await expect(folderAdapter.ensureFolderPath("/云下载/新目录", {
        create: true,
        expectedAccountId: "1",
        onMutationDispatch: folderDispatch,
    })).rejects.toMatchObject({ code: "SUBMISSION_ACCOUNT_CHANGED" });
    expect(folderRequest.mock.calls.some(([options]) => options.url.includes("/files/add"))).toBe(false);
    expect(folderDispatch).not.toHaveBeenCalled();

    let multiSpaceCalls = 0;
    const multiFolderRequest = vi.fn(async (options) => {
        if (options.url.includes("ct=offline&ac=space")) {
            multiSpaceCalls += 1;
            return { data: { sign: "s", uid: multiSpaceCalls <= 2 ? 1 : 2 } };
        }
        if (options.url.includes("/files/getid")) return { data: { state: false, id: 0 } };
        if (options.url === "https://webapi.115.com/files/add") return { data: { state: true, cid: "101" } };
        throw new Error(`Unexpected request: ${options.url}`);
    });
    const multiFolderAdapter = createOne115Adapter({ request: multiFolderRequest });
    await expect(multiFolderAdapter.ensureFolderPath("/一级/二级", {
        create: true,
        expectedAccountId: "1",
    })).rejects.toMatchObject({ code: "SUBMISSION_ACCOUNT_CHANGED" });
    expect(multiFolderRequest.mock.calls.filter(([options]) => options.url === "https://webapi.115.com/files/add")).toHaveLength(1);

    let deleteSpaceCalls = 0;
    const deleteIds = Array.from({ length: 65 }, (_, index) => String(index + 1));
    const deleteRequest = vi.fn(async (options) => {
        if (options.url.includes("ct=offline&ac=space")) {
            deleteSpaceCalls += 1;
            return { data: { sign: "s", uid: deleteSpaceCalls === 1 ? 1 : 2 } };
        }
        if (options.url === "https://webapi.115.com/rb/delete") return { data: { state: true } };
        throw new Error(`Unexpected request: ${options.url}`);
    });
    const deleteAdapter = createOne115Adapter({ request: deleteRequest });
    await expect(deleteAdapter.deleteFiles(deleteIds, { expectedAccountId: "1" })).rejects.toMatchObject({ code: "SUBMISSION_ACCOUNT_CHANGED" });
    expect(deleteRequest.mock.calls.filter(([options]) => options.url === "https://webapi.115.com/rb/delete")).toHaveLength(1);
});

it.each([
    { state: 0, msg: "请先登录" },
    { state: false, msg: "请先登录" },
])("throws AUTH_REQUIRED instead of masking login failure as missing folder for %j", async (payload) => {
    const request = vi.fn(async (options) => {
        if (options.url.includes("/files/getid")) return { data: payload };
        throw new Error(`Unexpected request: ${options.url}`);
    });
    await expect(createOne115Adapter({ request }).ensureFolderPath("/云下载/演员A")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
});

it("rejects malformed parameters and server payloads on new operations", async () => {
    const request = vi.fn(async (options) => {
        if (options.url === "https://webapi.115.com/files/add") return { data: { state: true } };
        if (options.url.includes("/files/search")) return { data: { state: true } };
        if (options.url.startsWith("https://proapi.115.com/app/chrome/downurl")) {
            return { data: { state: true, data: "encrypted" } };
        }
        return { data: { state: false, error_msg: "操作失败" } };
    });
    const adapter = createOne115Adapter({ request });

    await expect(adapter.deleteFiles(["abc"])).rejects.toMatchObject({ code: "UNSUPPORTED" });
    await expect(adapter.moveItems(["10"], "bad-pid")).rejects.toMatchObject({ code: "UNSUPPORTED" });
    await expect(adapter.createFolder("bad/name", "0")).rejects.toMatchObject({ code: "UNSUPPORTED" });
    await expect(adapter.ensureFolderPath("/云下载/../etc")).rejects.toMatchObject({ code: "UNSUPPORTED" });
    await expect(adapter.searchFolders("   ")).rejects.toMatchObject({ code: "UNSUPPORTED" });
    await expect(adapter.getDirectUrl({ videoId: "bad pick" })).rejects.toMatchObject({ code: "UNSUPPORTED" });

    await expect(adapter.createFolder("合法目录", "0")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    await expect(adapter.searchFolders("测试")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    await expect(adapter.getDirectUrl({ videoId: "pick1" }, {
        md5: () => "0123456789abcdef0123456789abcdef",
        decodePayload: () => JSON.stringify({ "1": { url: { url: "javascript:alert(1)" } } }),
    })).rejects.toMatchObject({ code: "INVALID_RESPONSE" });

    await expect(adapter.deleteFiles(["0"])).rejects.toMatchObject({ code: "UNSUPPORTED" });
    await expect(adapter.moveItems(["0"], "20")).rejects.toMatchObject({ code: "UNSUPPORTED" });
    await expect(adapter.createFolder("..", "0")).rejects.toMatchObject({ code: "UNSUPPORTED" });
    await expect(adapter.createFolder("合法目录", "bad-pid")).rejects.toMatchObject({ code: "UNSUPPORTED" });
    await expect(adapter.deleteFiles(["10"])).rejects.toMatchObject({ code: "OPERATION_FAILED" });
    await expect(adapter.moveItems(["10"], "20")).rejects.toMatchObject({ code: "OPERATION_FAILED" });
});

it("rejects account switch on uploadAsset without hitting uplb or OSS", async () => {
    const request = vi.fn(async () => ({ data: { sign: "s", uid: 2 } }));
    const adapter = createOne115Adapter({ request });
    const onMutationDispatch = vi.fn();

    await expect(adapter.uploadAsset({
        accountId: "1",
        folderId: "10",
        filename: "poster.jpg",
        bytes: new Uint8Array([1, 2, 3]).buffer,
    }, { expectedAccountId: "2", onMutationDispatch })).rejects.toMatchObject({ code: "SUBMISSION_ACCOUNT_CHANGED" });

    await expect(adapter.uploadAsset({
        accountId: "1",
        folderId: "10",
        filename: "poster.jpg",
        bytes: new Uint8Array([1, 2, 3]).buffer,
    }, { expectedAccountId: "1", onMutationDispatch })).rejects.toMatchObject({ code: "SUBMISSION_ACCOUNT_CHANGED" });

    expect(onMutationDispatch).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0].method).toBe("GET");
});

it("normalizes AUTH_REQUIRED mutation errors and validates searchFolders pagination boundaries", async () => {
    const authFailAdapter = createOne115Adapter({
        request: vi.fn(async () => ({ data: { state: false, error_msg: "请先登录 115" } })),
    });
    await expect(authFailAdapter.deleteFiles(["10"])).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(authFailAdapter.moveItems(["10"], "20")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(authFailAdapter.createFolder("新目录", "0")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });

    const overflowAdapter = createOne115Adapter({
        request: vi.fn(async () => ({ data: { count: 10, data: [{ n: "A", cid: "1" }, { n: "B", cid: "2" }] } })),
    });
    await expect(overflowAdapter.searchFolders("目录", { limit: 1 })).rejects.toMatchObject({ code: "INVALID_RESPONSE" });

    const stalledAdapter = createOne115Adapter({
        request: vi.fn(async () => ({ data: { count: 5, data: [] } })),
    });
    await expect(stalledAdapter.searchFolders("目录", { offset: 0, limit: 10 })).rejects.toMatchObject({ code: "INVALID_RESPONSE" });

    const filteredAdapter = createOne115Adapter({
        request: vi.fn(async () => ({
            data: {
                count: 3,
                data: [
                    { n: "有效目录", cid: "30", pid: "0" },
                    { n: "普通文件.mp4", cid: "31", fid: "99" },
                    { n: "无效ID目录", cid: "bad-id" },
                ],
            },
        })),
    });
    await expect(filteredAdapter.searchFolders("目录")).resolves.toMatchObject({
        items: [{ folderId: "30", parentFolderId: "0", name: "有效目录" }],
        hasMore: false,
    });
});

it("classifies 115 auth error codes/redirects as AUTH_REQUIRED and never turns transient errors into AUTH_REQUIRED", async () => {
    expect(classify115OfflineError("", { errNo: 99 })).toBe("AUTH_REQUIRED");
    expect(classify115OfflineError("", { errno: 990001 })).toBe("AUTH_REQUIRED");
    expect(classify115OfflineError("errNo: 990002")).toBe("AUTH_REQUIRED");

    const allAuthFailed = createOne115Adapter({
        request: vi.fn(async (options) => {
            if (options.url.includes("ct=offline&ac=space")) return { data: { state: false, errNo: 990001 } };
            if (options.url === "https://my.115.com/?ct=ajax&ac=nav") return { status: 401, data: { state: false } };
            return { finalUrl: "https://passport.115.com/?goto=https%3A%2F%2F115.com", data: "<html>login</html>" };
        }),
    });
    await expect(allAuthFailed.getAccountIdentity()).rejects.toMatchObject({ code: "AUTH_REQUIRED" });

    for (const transient of [
        new JhsError("NETWORK_ERROR", "offline", { source: "one115" }),
        new JhsError("TIMEOUT", "timed out", { source: "one115" }),
        new JhsError("ABORTED", "aborted", { source: "one115" }),
        new JhsError("RATE_LIMITED", "http 429", { source: "one115", details: { status: 429 } }),
        new JhsError("CIRCUIT_OPEN", "open", { source: "one115" }),
        new JhsError("NETWORK_ERROR", "HTTP 502", { source: "one115", details: { status: 502 } }),
    ]) {
        const transientRequest = vi.fn().mockRejectedValueOnce(transient);
        const adapter = createOne115Adapter({ request: transientRequest });
        await expect(adapter.getAccountIdentity()).rejects.toBe(transient);
        expect(transientRequest).toHaveBeenCalledTimes(1);
    }

    const searchAuthAdapter = createOne115Adapter({
        request: vi.fn()
            .mockResolvedValueOnce({ data: { state: false, errNo: 990001 } })
            .mockResolvedValueOnce({ data: { state: false, errno: 99 } })
            .mockResolvedValueOnce({ finalUrl: "https://passport.115.com/", data: "<html>login</html>" })
            .mockResolvedValueOnce({ status: 429, data: {} })
            .mockResolvedValueOnce({ status: 502, data: {} })
            .mockResolvedValueOnce({ data: { count: 10, data: [{ fid: "1", n: "A.mp4" }, { fid: "2", n: "B.mp4" }] } })
            .mockResolvedValueOnce({ data: { count: 5, data: [] } }),
    });
    await expect(searchAuthAdapter.searchFilePage("ABC-123")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(searchAuthAdapter.searchFilePage("ABC-123")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(searchAuthAdapter.searchFilePage("ABC-123")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(searchAuthAdapter.searchFilePage("ABC-123")).rejects.toMatchObject({ code: "RATE_LIMITED" });
    await expect(searchAuthAdapter.searchFilePage("ABC-123")).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    await expect(searchAuthAdapter.searchFilePage("ABC-123", { limit: 1 })).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    await expect(searchAuthAdapter.searchFilePage("ABC-123", { offset: 0, limit: 10 })).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
