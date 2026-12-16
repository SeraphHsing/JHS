import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { fulfillHostFixtures, injectUserscriptRuntime } from "../harness/runtime.js";

const subtitleText = "1\n00:00:01,000 --> 00:00:02,000\n字幕 <b>literal text</b>\n";
const fixture = {};
for (const name of ["search", "detail"]) fixture[name] = (await readFile(new URL(`../../fixtures/integrations/subtitlecat/${name}.html`, import.meta.url), "utf8")).replaceAll("SSIS-001", "ABC-123").replaceAll("ssis-001", "abc-123");

async function boot(page, context, theme, options = {}) {
    const { upload = false, settingOverrides = {} } = typeof options === "boolean" ? { upload: options } : options;
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
        if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) errors.push(message.text());
    });
    await fulfillHostFixtures(context);
    const html = await readFile(new URL("../fixtures/javdb-detail-interactions.html", import.meta.url), "utf8");
    await context.route("https://javdb.com/v/**", route => route.fulfill({ contentType: "text/html", body: html }));
    await page.goto("https://javdb.com/v/test-id");
    await injectUserscriptRuntime(page, {
        hostStyles: true, realFeedback: true,
        settingOverrides: {
            themeMode: theme,
            enable115Match: upload ? "yes" : "no",
            enableLoadPreviewVideo: "no",
            enableLoadScreenShot: "no",
            enableLoadReview: "no",
            enableLoadOtherSite: "no",
            enableLoadRelatedList: "no",
            ...settingOverrides,
        },
        beforeUserscriptInjection: async host => {
            await host.addScriptTag({ path: fileURLToPath(new URL("../fixtures/layer-runtime/layer-1.0.9.min.js", import.meta.url)) });
            await host.evaluate(async ({ fixture, subtitleText }) => {
                const original = window.GM_xmlhttpRequest, bytes = new TextEncoder().encode(subtitleText).buffer;
                const sha = [...new Uint8Array(await crypto.subtle.digest("SHA-1", bytes))].map(byte => byte.toString(16).padStart(2, "0")).join("");
                window.subtitleCalls = [];
                window.search115Calls = [];
                window.created115Folders = [];
                window.deleted115Files = [];
                window.subtitleUploads = [];
                window.directoryReads = [];
                window.subtitleRemote = {
                    "10": [{ fid: "10010", n: "ABC-123-C.chs.srt", s: 10, sha: "0000000000000000000000000000000000000000" }],
                };
                window.subtitleRejections = [];
                window.addEventListener("unhandledrejection", event => window.subtitleRejections.push(String(event.reason)));
                window.GM_xmlhttpRequest = options => {
                    const url = new URL(options.url);
                    if (!["api-shoulei-ssl.xunlei.com", "subtitle.example", "www.subtitlecat.com", "webapi.115.com", "115.com", "uplb.115.com", "bucket.oss-cn-shenzhen.aliyuncs.com"].includes(url.hostname)) return original(options);
                    window.subtitleCalls.push(url.href);
                    let aborted = false;
                    queueMicrotask(() => {
                        if (aborted) return;
                        let data;
                        if (url.hostname === "api-shoulei-ssl.xunlei.com") data = { data: [{ name: "ABC-123 中文字幕", ext: "srt", language: "zh", url: "https://subtitle.example/ABC-123.srt" }] };
                        else if (url.hostname === "subtitle.example" || url.pathname.endsWith(".srt")) data = bytes.slice(0);
                        else if (url.hostname === "www.subtitlecat.com") data = url.pathname === "/index.php" ? fixture.search : fixture.detail;
                        else if (url.hostname === "115.com") data = { uid: 1, sign: "fixture-sign" };
                        else if (url.pathname === "/files/search") {
                            window.search115Calls.push(url.searchParams.toString());
                            if (url.searchParams.get("type") === "0") {
                                data = { state: true, count: 0, data: [] };
                            } else {
                                data = {
                                    state: true,
                                    count: 3,
                                    data: [
                                        { n: "ABC-123-trailer.mp4", fid: "video-10-tp", pid: "10", pc: "pick-10-tp", s: 10 * 1024 * 1024 },
                                        { n: "ABC-123-C.mp4", fid: "video-10", pid: "10", pc: "pick-10", s: 2 * 1024 ** 3 },
                                        { n: "ABC-123-4K.mkv", fid: "video-20", pid: "20", pc: "pick-20", s: 4 * 1024 ** 3 },
                                    ],
                                };
                            }
                        } else if (url.pathname === "/files/add") {
                            const body = new URLSearchParams(options.data);
                            const name = body.get("cname");
                            window.created115Folders.push({ pid: body.get("pid"), name });
                            data = { state: true, cid: "99", cname: name };
                        } else if (url.pathname === "/rb/delete") {
                            const body = new URLSearchParams(options.data);
                            const deleted = [];
                            for (const [k, v] of body.entries()) {
                                if (k.startsWith("fid[")) deleted.push(v);
                            }
                            window.deleted115Files.push(...deleted);
                            for (const folder of Object.keys(window.subtitleRemote)) {
                                window.subtitleRemote[folder] = window.subtitleRemote[folder].filter(item => !deleted.includes(item.fid));
                            }
                            data = { state: true };
                        } else if (url.pathname === "/files") {
                            const folder = url.searchParams.get("cid");
                            window.directoryReads.push(folder);
                            const files = window.subtitleRemote[folder] || [];
                            const path = folder === "10"
                                ? [{ cid: "0", name: "根目录" }, { cid: "5", name: "AV" }, { cid: "10", name: "AV目录A" }]
                                : folder === "20"
                                    ? [{ cid: "0", name: "根目录" }, { cid: "5", name: "AV" }, { cid: "20", name: "AV目录B" }]
                                    : [{ cid: "0", name: "根目录" }, { cid: folder, name: "字幕默认" }];
                            data = { state: true, count: files.length, path, data: files };
                        } else if (url.hostname === "uplb.115.com") {
                            const folder = new URLSearchParams(options.data).get("target").slice(4);
                            data = { host: "https://bucket.oss-cn-shenzhen.aliyuncs.com/", object: `files/${folder}`, policy: "fixture-policy", accessid: "fixture-access", callback: "fixture-callback", signature: "fixture-signature" };
                        } else if (url.hostname === "bucket.oss-cn-shenzhen.aliyuncs.com") {
                            const folder = options.data.get("key").split("/").pop(), name = options.data.get("name");
                            window.subtitleUploads.push({ folder, name });
                            window.subtitleRemote[folder] = [...(window.subtitleRemote[folder] || []), { fid: `sub-${folder}`, n: name, s: bytes.byteLength, sha }];
                            if (folder === "20") return options.onerror?.({ error: "response lost after server accepted file" });
                            data = { state: true, file_id: `sub-${folder}` };
                        } else data = { state: true, data: [] };
                        options.onload?.({ status: 200, response: data, responseText: typeof data === "string" ? data : "", finalUrl: url.href, responseHeaders: `content-type: ${data instanceof ArrayBuffer ? "application/octet-stream" : typeof data === "string" ? "text/html" : "application/json"}` });
                    });
                    return { abort() { aborted = true; options.onabort?.(); } };
                };
            }, { fixture, subtitleText });
        },
    });
    await page.evaluate(() => {
        const owner = window.unsafeWindow.pluginManager.getBean("DetailPageButtonPlugin");
        const open = owner.openSubtitles;
        owner.openSubtitles = async (...args) => { try { return await open(...args); } catch (error) { console.error("SUBTITLE_WORKSPACE_ERROR", error.stack); throw error; } };
    });
    await page.locator("#xunLeiSubtitleBtn").click();
    const workspace = page.locator(".jhs-subtitles").first();
    await expect(workspace.locator(".jhs-subtitles__row")).toHaveCount(4);
    return { workspace, errors };
}

for (const theme of ["light", "dark"]) test(`unified subtitle search filters preview and original-byte download ${theme}`, async ({ page, context }, info) => {
    const { workspace, errors } = await boot(page, context, theme);
    await workspace.getByRole("button", { name: "SubtitleCat", exact: true }).click();
    await expect(workspace.locator(".jhs-subtitles__row:visible")).toHaveCount(3);
    await workspace.getByLabel("语言筛选").fill("en");
    await expect(workspace.locator(".jhs-subtitles__row:visible")).toHaveCount(1);
    await workspace.getByLabel("语言筛选").fill("xx-no-match");
    await expect(workspace.getByText("当前筛选无字幕结果")).toBeVisible();
    await workspace.getByRole("button", { name: "清除筛选", exact: true }).click();
    await expect(workspace.getByLabel("语言筛选")).toHaveValue("");
    await workspace.getByRole("button", { name: "迅雷", exact: true }).click();
    const row = workspace.locator(".jhs-subtitles__row:visible").first();
    await row.getByRole("button", { name: "预览", exact: true }).click();
    await expect(workspace.getByLabel("字幕预览")).toContainText("字幕 <b>literal text</b>");
    await expect(workspace.getByLabel("字幕预览").locator("b")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(workspace).toBeVisible();
    await expect(workspace.getByLabel("字幕预览")).toBeHidden();
    await expect(row.getByRole("button", { name: "预览", exact: true })).toBeFocused();
    await row.getByRole("button", { name: "预览", exact: true }).click();
    const pending = page.waitForEvent("download");
    await row.getByRole("button", { name: "下载", exact: true }).click();
    const download = await pending;
    expect(download.suggestedFilename()).toBe("ABC-123.zh.srt");
    const stream = await download.createReadStream(), chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    expect(Buffer.concat(chunks).toString("utf8")).toBe(subtitleText);
    expect(await page.evaluate(() => window.subtitleCalls.filter(url => url === "https://subtitle.example/ABC-123.srt").length)).toBe(1);
    await workspace.screenshot({ path: info.outputPath(`subtitle-workspace-${theme}.png`) });
    await page.keyboard.press("Escape");
    await expect(workspace.getByLabel("字幕预览")).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(workspace).toHaveCount(0);
    await expect(page.locator("#xunLeiSubtitleBtn")).toBeFocused();
    expect(await page.evaluate(() => window.subtitleRejections)).toEqual([]);
    expect(errors).toEqual([]);
});

for (const theme of ["light", "dark"]) test(`115 subtitle upload aligns per directory, supports overwrite cleanup, and reconciles without replay ${theme}`, async ({ page, context }, info) => {
    const { workspace, errors } = await boot(page, context, theme, true);
    await workspace.getByRole("button", { name: "迅雷", exact: true }).click();
    await workspace.locator(".jhs-subtitles__row:visible").getByRole("button", { name: "上传至 115" }).click();
    const dialog = page.getByRole("dialog", { name: "字幕上传 ABC-123" });
    await expect(dialog.getByRole("checkbox")).toHaveCount(2);
    const row20 = dialog.locator(".jhs-subtitles__row", { hasText: "/AV/AV目录B" });
    const row10 = dialog.locator(".jhs-subtitles__row", { hasText: "/AV/AV目录A" });
    await expect(row20).toContainText("/AV/AV目录B");
    await expect(row20.locator(".jhs-badge", { hasText: "已有外挂字幕" })).toBeHidden();
    await expect(row20.locator(".jhs-badge", { hasText: "硬字幕版" })).toBeHidden();
    await expect(row10).toContainText("/AV/AV目录A");
    await expect(row10.locator(".jhs-badge", { hasText: "已有外挂字幕" })).toBeVisible();
    await expect(row10.locator(".jhs-badge", { hasText: "硬字幕版" })).toBeVisible();
    await expect(dialog).not.toContainText("目录 10");
    await expect(dialog).not.toContainText("目录 20");

    for (const checkbox of await dialog.getByRole("checkbox").all()) await checkbox.check();
    await expect(dialog).toContainText("已选 2 个目录 · 按各自视频自动对齐（首项 ABC-123-4K.srt）");

    // Switch multi-video candidate in folder 10 and verify preview updates, then switch back
    const videoCombo = dialog.getByRole("combobox", { name: "/AV/AV目录A 目标视频" });
    await expect(videoCombo).toBeVisible();
    await videoCombo.click();
    await page.getByRole("option", { name: /ABC-123-trailer\.mp4/ }).click();
    await expect(row10).toContainText("落盘文件名：ABC-123-trailer.srt");
    await videoCombo.click();
    await page.getByRole("option", { name: /ABC-123-C\.mp4/ }).click();
    await expect(row10).toContainText("落盘文件名：ABC-123-C.srt");

    // Switch language suffix and verify per-directory previews update together
    const langCombo = dialog.getByRole("combobox", { name: "语言后缀" });
    await langCombo.click();
    await page.getByRole("option", { name: /\.chs（简体中文）/ }).click();
    await expect(dialog).toContainText("已选 2 个目录 · 按各自视频自动对齐（首项 ABC-123-4K.chs.srt）");
    await expect(row10).toContainText("落盘文件名：ABC-123-C.chs.srt");
    await expect(row20).toContainText("落盘文件名：ABC-123-4K.chs.srt");

    const dialogOverflow = await dialog.evaluate(node => node.scrollWidth > node.clientWidth + 1);
    expect(dialogOverflow).toBe(false);
    if (info.project.name === "mobile") {
        for (const locator of [videoCombo, langCombo, dialog.getByRole("combobox", { name: "同名冲突处理" }), dialog.getByRole("button", { name: "上传至所选目录", exact: true })]) {
            const box = await locator.boundingBox();
            expect(box.height).toBeGreaterThanOrEqual(44);
        }
    }

    await dialog.getByRole("combobox", { name: "同名冲突处理" }).click();
    await page.getByRole("option", { name: /覆盖旧同名/ }).click();
    await dialog.getByRole("button", { name: "上传至所选目录", exact: true }).click();
    await expect(dialog).toContainText("已核实上传完成并清理旧同名文件");
    await expect(dialog).toContainText("上传结果不明");
    await expect(dialog).toContainText("本次提交已结算");
    await expect(dialog).not.toContainText("目录 10");
    await expect(dialog).not.toContainText("目录 20");
    await expect(dialog.getByLabel("最终字幕文件名")).toBeEnabled();
    await expect(dialog.getByRole("checkbox", { name: /\/AV\/AV目录A.*已完成/ })).toBeDisabled();
    expect(await page.evaluate(() => window.subtitleUploads)).toEqual([
        { folder: "20", name: "ABC-123-4K.chs.srt" },
        { folder: "10", name: "ABC-123-C.chs.srt" },
    ]);
    expect(await page.evaluate(() => window.deleted115Files)).toEqual(["10010"]);

    await dialog.getByRole("button", { name: "核对待确认记录" }).click();
    await expect(dialog).toContainText("待确认记录核对完成");
    expect(await page.evaluate(() => window.subtitleUploads)).toHaveLength(2);
    await dialog.screenshot({ path: info.outputPath("subtitle-upload.png") });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(workspace.getByRole("button", { name: "上传至 115" }).first()).toBeFocused();
    await workspace.getByRole("button", { name: "上传记录", exact: true }).click();
    const records = page.getByRole("dialog", { name: "字幕上传记录 ABC-123" });
    await expect(records).toContainText("当前账号上传记录已读取");
    await expect(records).toContainText("已核实上传完成");
    await expect(records).not.toContainText("目录 10");
    await expect(records).not.toContainText("目录 20");
    await expect(records).not.toContainText("目录 99");
    expect(await page.evaluate(() => window.subtitleUploads)).toHaveLength(2);
    await page.keyboard.press("Escape");
    await expect(workspace.getByRole("button", { name: "上传记录", exact: true })).toBeFocused();
    expect(errors).toEqual([]);
});

test("115 subtitle upload creates default dir lazily without searching 115 files when matching is disabled", async ({ page, context }) => {
    const { workspace, errors } = await boot(page, context, "light", {
        upload: false,
        settingOverrides: {
            enable115Match: "no",
            oneOneFiveSubtitleDefaultDir: "/字幕默认",
            oneOneFiveSubtitleLangSuffix: ".chs",
        },
    });
    await workspace.getByRole("button", { name: "迅雷", exact: true }).click();
    await workspace.locator(".jhs-subtitles__row:visible").getByRole("button", { name: "上传至 115" }).click();
    const dialog = page.getByRole("dialog", { name: "字幕上传 ABC-123" });
    await expect(dialog).toContainText("延迟创建并直传至：/字幕默认");
    await expect(dialog).toContainText("ABC-123.chs.srt");
    expect(await page.evaluate(() => window.search115Calls)).toEqual([]);
    expect(await page.evaluate(() => window.created115Folders)).toEqual([]);

    await dialog.getByRole("button", { name: "上传至所选目录", exact: true }).click();
    await expect(dialog).toContainText("全部 1 个目录上传成功");
    await expect(dialog).not.toContainText("目录 99");
    expect(await page.evaluate(() => window.search115Calls)).toEqual([]);
    expect(await page.evaluate(() => window.created115Folders)).toEqual([{ pid: "0", name: "字幕默认" }]);
    expect(await page.evaluate(() => window.subtitleUploads)).toEqual([{ folder: "99", name: "ABC-123.chs.srt" }]);
    expect(errors).toEqual([]);
});

test("115 subtitle upload supports lockedMatch banner without searching and blocks version > 2 records", async ({ page, context }, info) => {
    const { workspace, errors } = await boot(page, context, "dark", true);
    await page.evaluate(async () => {
        const keyBytes = new TextEncoder().encode(JSON.stringify(["1", "10", "ABC-123-future.srt"])).buffer;
        const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-1", keyBytes))].map(b => b.toString(16).padStart(2, "0")).join("");
        const key = `jhs_subtitle_upload_v1_${hash}`;
        window.GM_setValue(key, {
            version: 3,
            key,
            carNum: "ABC-123",
            accountId: "1",
            folderId: "10",
            filename: "ABC-123-future.srt",
            state: "pending",
            message: "待升级",
            updatedAt: Date.now() + 10_000,
        });
    });

    await workspace.getByRole("button", { name: "上传记录", exact: true }).click();
    const recordsDialog = page.getByRole("dialog", { name: "字幕上传记录 ABC-123" });
    await expect(recordsDialog).toContainText("检测到高版本上传记录（v3），请升级脚本后再核对");
    await expect(recordsDialog).not.toContainText("目录 10");
    expect(await page.evaluate(() => window.directoryReads)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(recordsDialog).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(workspace).toHaveCount(0);

    // Trigger lockedMatch mode through runtime command just like chooser row [字幕]
    await expect(page.getByText("115 ×3")).toBeVisible();
    await page.evaluate(async () => {
        window.search115Calls = [];
        const plugin = window.unsafeWindow.pluginManager.getBean("DetailPageButtonPlugin");
        const lockedMatch = { accountId: "1", folderId: "10", name: "ABC-123-trailer.mp4", folderPath: "/AV/AV目录A", fileId: "video-10-tp" };
        await plugin.openSubtitles({ carNum: "ABC-123", lockedMatch });
    });
    const lockedWorkspace = page.locator(".jhs-subtitles").first();
    await expect(lockedWorkspace.locator(".jhs-subtitles__row")).toHaveCount(4);
    await lockedWorkspace.getByRole("button", { name: "迅雷", exact: true }).click();
    await lockedWorkspace.locator(".jhs-subtitles__row:visible").getByRole("button", { name: "上传至 115" }).click();

    const uploadDialog = page.getByRole("dialog", { name: "字幕上传 ABC-123" });
    await expect(uploadDialog).toContainText("已锁定目标视频：ABC-123-trailer.mp4");
    await expect(uploadDialog).toContainText("目标目录：/AV/AV目录A");
    await expect(uploadDialog).toContainText("落盘文件名：ABC-123-trailer.srt");
    expect(await page.evaluate(() => window.search115Calls)).toEqual([]);
    const viewportOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    expect(viewportOverflow).toBe(false);
    await uploadDialog.screenshot({ path: info.outputPath("subtitle-upload-locked.png") });
    expect(errors).toEqual([]);
});

test("unified subtitle workspace hides bare 40-char hex hash names", async ({ page, context }) => {
    const hashA = "a".repeat(40);
    const hashB = "b".repeat(40);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
        if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) errors.push(message.text());
    });
    await fulfillHostFixtures(context);
    const html = await readFile(new URL("../fixtures/javdb-detail-interactions.html", import.meta.url), "utf8");
    await context.route("https://javdb.com/v/**", route => route.fulfill({ contentType: "text/html", body: html }));
    await page.goto("https://javdb.com/v/test-id");
    await injectUserscriptRuntime(page, {
        hostStyles: true,
        realFeedback: true,
        settingOverrides: {
            themeMode: "light",
            enable115Match: "no",
            enableLoadPreviewVideo: "no",
            enableLoadScreenShot: "no",
            enableLoadReview: "no",
            enableLoadOtherSite: "no",
            enableLoadRelatedList: "no",
        },
        beforeUserscriptInjection: async host => {
            await host.addScriptTag({ path: fileURLToPath(new URL("../fixtures/layer-runtime/layer-1.0.9.min.js", import.meta.url)) });
            await host.evaluate(({ hashA, hashB, subtitleText }) => {
                const original = window.GM_xmlhttpRequest;
                const bytes = new TextEncoder().encode(subtitleText).buffer;
                window.GM_xmlhttpRequest = options => {
                    const url = new URL(options.url);
                    if (!["api-shoulei-ssl.xunlei.com", "subtitle.example", "www.subtitlecat.com"].includes(url.hostname)) return original(options);
                    queueMicrotask(() => {
                        let data;
                        if (url.hostname === "api-shoulei-ssl.xunlei.com") {
                            data = {
                                data: [
                                    { name: hashA, ext: "srt", language: "zh", url: "https://subtitle.example/hash-a.srt" },
                                    { name: `[简体] ${hashB}.chs.srt`, ext: "srt", url: "https://subtitle.example/hash-b.srt" },
                                ],
                            };
                        } else if (url.hostname === "subtitle.example") {
                            data = bytes.slice(0);
                        } else {
                            data = "<html><body></body></html>";
                        }
                        options.onload?.({
                            status: 200,
                            response: data,
                            responseText: typeof data === "string" ? data : "",
                            finalUrl: url.href,
                            responseHeaders: `content-type: ${data instanceof ArrayBuffer ? "application/octet-stream" : typeof data === "string" ? "text/html" : "application/json"}`,
                        });
                    });
                    return { abort() {} };
                };
            }, { hashA, hashB, subtitleText });
        },
    });
    await page.locator("#xunLeiSubtitleBtn").click();
    const workspace = page.locator(".jhs-subtitles").first();
    await expect(workspace.locator(".jhs-subtitles__row")).toHaveCount(2);
    await expect(workspace).toContainText("ABC-123 字幕 #1");
    await expect(workspace).toContainText("ABC-123 字幕 #2");
    await expect(workspace).not.toContainText(hashA);
    await expect(workspace).not.toContainText(hashB);
    expect(errors).toEqual([]);
});
