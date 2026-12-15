import { expect, it, vi } from "vitest";
import { JhsError } from "../../src/core/jhs-error.js";
import { list115Directory, upload115Asset } from "../../src/integrations/one115/file-transfers.js";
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

it("classifies <400 anomalous 115 payloads and attaches sanitized PARSE_ERROR details", async () => {
    const adapter = createOne115Adapter({
        request: vi.fn()
            .mockResolvedValueOnce({ status: 200, data: '<script>window.location.href="https://passport.115.com/?goto=https://115.com"</script>' })
            .mockResolvedValueOnce({ status: 200, data: '<script>location.replace("/login?goto=1")</script>' })
            .mockResolvedValueOnce({ status: 200, data: '<script>initCaptcha("https://captchaapi.115.com/v1")</script>' })
            .mockResolvedValueOnce({ status: 200, data: "<!doctype html><html><title>安全验证</title><script>captcha()</script></html>" })
            .mockResolvedValueOnce({ status: 200, data: "操作太频繁，触发风控" })
            .mockResolvedValueOnce({ status: 200, responseHeaders: "Content-Type: text/plain; charset=utf-8", data: "   \n\t " })
            .mockResolvedValueOnce({ status: 0, data: null, responseText: "" })
            .mockResolvedValueOnce({
                status: 200,
                responseHeaders: "content-type: application/json; charset=utf-8",
                data: '{"state":true,"url":"https://115.com/api?uid=12345&token=secret_tok_999","cookie":"UID=999; SEID=xyz_secret_123","broken":',
            })
            .mockResolvedValueOnce({
                status: 200,
                responseHeaders: "content-type: text/html; charset=utf-8",
                data: "<div>plain unexpected error token=abc123456</div>",
            }),
    }, { searchMinIntervalMs: 0 });

    await expect(adapter.searchFilePage("A")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(adapter.searchFilePage("B")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(adapter.searchFilePage("C")).rejects.toMatchObject({ code: "RATE_LIMITED" });
    await expect(adapter.searchFilePage("D")).rejects.toMatchObject({ code: "RATE_LIMITED" });
    await expect(adapter.searchFilePage("E")).rejects.toMatchObject({ code: "RATE_LIMITED" });

    await expect(adapter.searchFilePage("F")).rejects.toMatchObject({
        code: "PARSE_ERROR",
        message: "115 返回异常响应",
        details: { status: 200, contentType: "text/plain", bodyLength: 6, snippet: "" },
    });
    await expect(adapter.searchFilePage("G")).rejects.toMatchObject({
        code: "PARSE_ERROR",
        details: { status: 0, contentType: "", bodyLength: 0, snippet: "" },
    });

    const truncatedErr = await adapter.searchFilePage("H").catch(e => e);
    expect(truncatedErr).toMatchObject({
        code: "PARSE_ERROR",
        details: { status: 200, contentType: "application/json" },
    });
    expect(truncatedErr.details.bodyLength).toBeGreaterThan(50);
    expect(truncatedErr.details.snippet.length).toBeLessThanOrEqual(120);
    expect(truncatedErr.details.snippet).not.toMatch(/secret_tok_999|xyz_secret_123|uid=12345/);

    const plainErr = await adapter.searchFilePage("I").catch(e => e);
    expect(plainErr).toMatchObject({
        code: "PARSE_ERROR",
        details: { status: 200, contentType: "text/html" },
    });
    expect(plainErr.details.snippet).not.toContain("abc123456");

    // Ensure searchFolders, lookupFolderIdByPath, listTasks, and submit share safe response parsing,
    // and searchFilePage retains payload error_msg / msg and errno 911 classification.
    const sharedAdapter = createOne115Adapter({
        request: vi.fn()
            .mockResolvedValueOnce({ status: 200, data: { state: false, errno: 911, msg: "查询过于频繁" } })
            .mockResolvedValueOnce({ status: 200, data: '<script>location.href="https://passport.115.com/"</script>' })
            .mockResolvedValueOnce({ status: 200, data: "<!doctype html><html><title>安全验证</title></html>" })
            .mockResolvedValueOnce({ status: 200, data: "broken-text" })
            .mockResolvedValueOnce({ status: 200, data: { sign: "s", uid: 1 } })
            .mockResolvedValueOnce({ status: 200, data: "too many requests" }),
    }, { searchMinIntervalMs: 0 });

    await expect(sharedAdapter.searchFilePage("Q")).rejects.toMatchObject({ code: "RATE_LIMITED", message: "查询过于频繁" });
    await expect(sharedAdapter.searchFolders("目录")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(sharedAdapter.ensureFolderPath("/云下载")).rejects.toMatchObject({ code: "RATE_LIMITED" });
    await expect(sharedAdapter.listTasks()).rejects.toMatchObject({ code: "PARSE_ERROR" });
    await expect(sharedAdapter.submit("magnet:?xt=urn:btih:abc")).rejects.toMatchObject({ code: "RATE_LIMITED" });
});

it("validates renameFile inputs and handles server error variants safely", async () => {
    const request = vi.fn();
    const adapter = createOne115Adapter({ request });

    for (const [fid, name] of [["", "a.mp4"], ["0", "a.mp4"], ["abc", "a.mp4"], ["1", "   "], ["1", "bad/name.mp4"], ["1", 'a"b.mp4']]) {
        await expect(adapter.renameFile(fid, name)).rejects.toMatchObject({ code: "UNSUPPORTED" });
    }
    expect(request).not.toHaveBeenCalled();

    const responseAdapter = createOne115Adapter({
        request: vi.fn()
            .mockResolvedValueOnce({ status: 200, data: '<script>location.href="https://passport.115.com/?goto=1"</script>' })
            .mockResolvedValueOnce({ status: 429, data: {} })
            .mockResolvedValueOnce({ status: 503, data: {} })
            .mockResolvedValueOnce({ status: 200, data: "{truncated" })
            .mockResolvedValueOnce({ status: 200, data: { state: false, errNo: 990001 } })
            .mockResolvedValueOnce({ status: 200, data: { state: false, errno: 911, msg: "重命名频繁" } })
            .mockResolvedValueOnce({ status: 200, data: { state: false, msg: "目标已存在同名文件" } })
            .mockResolvedValueOnce({ status: 200, data: { state: false, msg: "文件名长度超限" } })
            .mockResolvedValueOnce({ status: 200, data: {} }),
    });

    await expect(responseAdapter.renameFile("1", "a.mp4")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(responseAdapter.renameFile("1", "a.mp4")).rejects.toMatchObject({ code: "RATE_LIMITED" });
    await expect(responseAdapter.renameFile("1", "a.mp4")).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    await expect(responseAdapter.renameFile("1", "a.mp4")).rejects.toMatchObject({ code: "PARSE_ERROR" });
    await expect(responseAdapter.renameFile("1", "a.mp4")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(responseAdapter.renameFile("1", "a.mp4")).rejects.toMatchObject({ code: "RATE_LIMITED", message: "重命名频繁" });
    await expect(responseAdapter.renameFile("1", "a.mp4")).rejects.toMatchObject({ code: "TASK_EXISTS", message: "目标已存在同名文件" });
    await expect(responseAdapter.renameFile("1", "a.mp4")).rejects.toMatchObject({ code: "OPERATION_FAILED", message: "文件名长度超限" });
    await expect(responseAdapter.renameFile("1", "a.mp4")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });

    // { state: false, errno: 0 } must never be treated as success, and error_msg/error priority + object headers redaction
    const edgeAdapter = createOne115Adapter({
        request: vi.fn()
            .mockResolvedValueOnce({ status: 200, data: { state: false, errno: 0, msg: "重命名失败" } })
            .mockResolvedValueOnce({ status: 200, data: { state: false, error_msg: "优先错误", error: "次级错误", msg: "兜底错误" } })
            .mockResolvedValueOnce({ status: 200, data: { state: false, error: "次级错误", msg: "兜底错误" } })
            .mockResolvedValueOnce({ status: 200, data: { state: true, errno: 911, error_msg: "触发风控限制" } })
            .mockResolvedValueOnce({ status: 200, data: { state: true, errNo: 990001 } })
            .mockResolvedValueOnce({
                status: 200,
                responseHeaders: { "Content-Type": "text/plain; charset=utf-8" },
                data: undefined,
                responseText: 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig; Set-Cookie: sid=s123; secret="top_secret_val"; sign="sig_val',
            }),
    });

    await expect(edgeAdapter.renameFile("1", "a.mp4")).rejects.toMatchObject({ code: "OPERATION_FAILED", message: "重命名失败" });
    await expect(edgeAdapter.renameFile("1", "a.mp4")).rejects.toMatchObject({ code: "OPERATION_FAILED", message: "优先错误" });
    await expect(edgeAdapter.renameFile("1", "a.mp4")).rejects.toMatchObject({ code: "OPERATION_FAILED", message: "次级错误" });
    await expect(edgeAdapter.renameFile("1", "a.mp4")).rejects.toMatchObject({ code: "RATE_LIMITED", message: "触发风控限制" });
    await expect(edgeAdapter.renameFile("1", "a.mp4")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });

    const redactedFallbackErr = await edgeAdapter.renameFile("1", "a.mp4").catch(e => e);
    expect(redactedFallbackErr).toMatchObject({
        code: "PARSE_ERROR",
        details: { status: 200, contentType: "text/plain" },
    });
    expect(redactedFallbackErr.details.snippet.length).toBeLessThanOrEqual(120);
    expect(redactedFallbackErr.details.snippet).not.toMatch(/eyJhbGciOiJIUzI1NiJ9|s123|top_secret_val|sig_val/);
});

it("classifies generic HTML server error pages as PARSE_ERROR while preserving real login HTML as AUTH_REQUIRED", async () => {
    const adapter = createOne115Adapter({
        request: vi.fn()
            .mockResolvedValueOnce({
                status: 200,
                responseHeaders: "Content-Type: text/html; charset=utf-8",
                data: "<!doctype html><html><head><title>502 Bad Gateway</title></head><body><h1>Error</h1></body></html>",
            })
            .mockResolvedValueOnce({
                status: 200,
                responseHeaders: "Content-Type: text/html; charset=utf-8",
                data: "<html><body><h1>500 Internal Server Error</h1><p>upstream unavailable</p></body></html>",
            })
            .mockResolvedValueOnce({
                status: 200,
                data: '<form action="/login" method="post"><input type="password" name="pwd"></form>',
            })
            .mockResolvedValueOnce({
                status: 200,
                data: "<!doctype html><html><body><div>请先登录 115</div></body></html>",
            }),
    }, { searchMinIntervalMs: 0 });

    await expect(adapter.searchFilePage("502")).rejects.toMatchObject({
        code: "PARSE_ERROR",
        details: { status: 200, contentType: "text/html" },
    });
    await expect(adapter.searchFilePage("500")).rejects.toMatchObject({
        code: "PARSE_ERROR",
        details: { status: 200, contentType: "text/html" },
    });
    await expect(adapter.searchFilePage("form-login")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(adapter.searchFilePage("text-login")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
});

it("propagates RATE_LIMITED on errno 911 or rate-limit text across identity, folder, task, submit, and searchFolders", async () => {
    const identity911 = createOne115Adapter({
        request: vi.fn(async () => ({ status: 200, data: { state: false, errno: 911, msg: "操作频繁" } })),
    });
    await expect(identity911.getAccountIdentity()).rejects.toMatchObject({ code: "RATE_LIMITED", message: "操作频繁" });
    await expect(identity911.checkAccount()).rejects.toMatchObject({ code: "RATE_LIMITED" });

    const identityTextRateLimit = createOne115Adapter({
        request: vi.fn()
            .mockResolvedValueOnce({ status: 200, data: { sign: "only-sign" } })
            .mockResolvedValueOnce({ status: 200, data: { state: false, error_msg: "请求过于频繁，触发风控" } }),
    });
    await expect(identityTextRateLimit.getAccountIdentity()).rejects.toMatchObject({ code: "RATE_LIMITED" });

    const entryAdapter = createOne115Adapter({
        request: vi.fn()
            .mockResolvedValueOnce({ status: 200, data: { state: false, errno: 911, msg: "目录查询频繁" } })
            .mockResolvedValueOnce({ status: 200, data: { state: false, errNo: 911, msg: "任务列表频繁" } })
            .mockResolvedValueOnce({ status: 200, data: { state: false, errno: 911, msg: "离线空间频控" } })
            .mockResolvedValueOnce({ status: 200, data: { sign: "s", uid: 1 } })
            .mockResolvedValueOnce({ status: 200, data: { errno: 911, msg: "提交频繁" } })
            .mockResolvedValueOnce({ status: 200, data: { state: false, errno: 911, msg: "目录搜索频繁" } })
            .mockResolvedValueOnce({ status: 200, data: { state: false, error_msg: "关键词包含非法参数" } }),
    });

    await expect(entryAdapter.ensureFolderPath("/云下载/演员A")).rejects.toMatchObject({ code: "RATE_LIMITED", message: "目录查询频繁" });
    await expect(entryAdapter.listTasks()).rejects.toMatchObject({ code: "RATE_LIMITED", message: "任务列表频繁" });
    await expect(entryAdapter.submit("magnet:?xt=urn:btih:abc")).rejects.toMatchObject({ code: "RATE_LIMITED", message: "离线空间频控" });
    await expect(entryAdapter.submit("magnet:?xt=urn:btih:abc")).rejects.toMatchObject({ code: "RATE_LIMITED", message: "提交频繁" });
    await expect(entryAdapter.searchFolders("目录")).rejects.toMatchObject({ code: "RATE_LIMITED", message: "目录搜索频繁" });
    await expect(entryAdapter.searchFolders("目录")).rejects.toMatchObject({ code: "OPERATION_FAILED", message: "关键词包含非法参数" });
});

it("classifies 10008 across errNo, errno, and errcode as TASK_EXISTS", () => {
    expect(classify115OfflineError("", { errno: 10008 })).toBe("TASK_EXISTS");
    expect(classify115OfflineError("", { errNo: "10008" })).toBe("TASK_EXISTS");
    expect(classify115OfflineError("离线任务提交失败", { errcode: 10008 })).toBe("TASK_EXISTS");
    expect(classify115OfflineError("", { errcode: "10008" })).toBe("TASK_EXISTS");
});

it("classifies malformed, prefixed, HTML login, and rate-limited responses in list115Directory without SyntaxError", async () => {
    const request = vi.fn()
        .mockResolvedValueOnce({
            status: 200,
            responseHeaders: "Content-Type: text/plain; charset=utf-8",
            data: '200 OK {"state":true,"pickCode":"pc_secret_123","token":"tok_abc"}',
        })
        .mockResolvedValueOnce({
            status: 200,
            responseHeaders: "content-type: text/html; charset=utf-8",
            data: '{"data":null}<html>blocked</html>',
        })
        .mockResolvedValueOnce({
            status: 200,
            data: '<script>window.location.href="https://passport.115.com/?goto=https://115.com"</script>',
        })
        .mockResolvedValueOnce({
            status: 200,
            data: JSON.stringify({ state: false, errno: 911, msg: "目录列表频控" }),
        })
        .mockResolvedValueOnce({
            status: 200,
            data: JSON.stringify({ state: false, errNo: 990001, msg: "登录过期" }),
        })
        .mockResolvedValueOnce({
            status: 200,
            data: "操作太频繁，触发风控",
        });

    const prefixedErr = await list115Directory({ request }, "10").catch(e => e);
    expect(prefixedErr).toBeInstanceOf(JhsError);
    expect(prefixedErr).not.toBeInstanceOf(SyntaxError);
    expect(prefixedErr).toMatchObject({
        code: "PARSE_ERROR",
        details: { status: 200, contentType: "text/plain" },
    });
    expect(prefixedErr.details.bodyLength).toBeGreaterThan(20);
    expect(prefixedErr.details.snippet).not.toMatch(/pc_secret_123|tok_abc/);

    const suffixErr = await list115Directory({ request }, "10").catch(e => e);
    expect(suffixErr).toBeInstanceOf(JhsError);
    expect(suffixErr).toMatchObject({
        code: "PARSE_ERROR",
        details: { status: 200, contentType: "text/html", bodyLength: 33 },
    });

    await expect(list115Directory({ request }, "10")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(list115Directory({ request }, "10")).rejects.toMatchObject({ code: "RATE_LIMITED", retryable: true, message: "目录列表频控" });
    await expect(list115Directory({ request }, "10")).rejects.toMatchObject({ code: "AUTH_REQUIRED", message: "登录过期" });
    await expect(list115Directory({ request }, "10")).rejects.toMatchObject({ code: "RATE_LIMITED", retryable: true });
});

it("classifies malformed, HTML, and rate-limited responses in upload115Asset without SyntaxError", async () => {
    const identity = vi.fn(async () => ({ accountId: "1" }));
    const file = { accountId: "1", folderId: "10", filename: "poster.jpg", bytes: new Uint8Array([1, 2, 3]).buffer };
    const initTarget = "https://bucket.oss-cn-shenzhen.aliyuncs.com/";
    const validInit = {
        host: initTarget,
        object: "files/fixed-object",
        policy: "temporary-policy",
        accessid: "temporary-access",
        signature: "temporary-signature",
        callback: "temporary-callback",
    };

    const request = vi.fn()
        // 1. init returns prefixed non-JSON
        .mockResolvedValueOnce({ status: 200, responseHeaders: "Content-Type: text/plain", data: '200 OK {"state":true}' })
        // 2. init returns HTML login page
        .mockResolvedValueOnce({ status: 200, data: "<!doctype html><html><title>登录 115</title></html>" })
        // 3. init returns 911 payload
        .mockResolvedValueOnce({ status: 200, data: JSON.stringify({ state: false, errno: 911, msg: "上传频繁" }) })
        // 4. init succeeds as JSON string, OSS returns truncated HTML/non-JSON
        .mockResolvedValueOnce({ status: 200, data: JSON.stringify(validInit) })
        .mockResolvedValueOnce({ status: 200, responseHeaders: "Content-Type: text/html", data: "<html>502 Bad Gateway</html>", finalUrl: initTarget })
        // 5. init succeeds as JSON string, OSS returns JSON string
        .mockResolvedValueOnce({ status: 200, data: JSON.stringify(validInit) })
        .mockResolvedValueOnce({ status: 200, data: JSON.stringify({ state: true, data: { file_id: "901" } }), finalUrl: initTarget });

    const initParseErr = await upload115Asset({ request }, identity, file).catch(e => e);
    expect(initParseErr).toBeInstanceOf(JhsError);
    expect(initParseErr).not.toBeInstanceOf(SyntaxError);
    expect(initParseErr).toMatchObject({ code: "PARSE_ERROR", details: { status: 200, contentType: "text/plain" } });

    await expect(upload115Asset({ request }, identity, file)).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(upload115Asset({ request }, identity, file)).rejects.toMatchObject({ code: "RATE_LIMITED", retryable: true, message: "上传频繁" });

    const ossParseErr = await upload115Asset({ request }, identity, file).catch(e => e);
    expect(ossParseErr).toBeInstanceOf(JhsError);
    expect(ossParseErr).not.toBeInstanceOf(SyntaxError);
    expect(ossParseErr).toMatchObject({ code: "PARSE_ERROR", details: { status: 200, contentType: "text/html" } });

    await expect(upload115Asset({ request }, identity, file)).resolves.toEqual({ success: true, fileId: "901" });
});
