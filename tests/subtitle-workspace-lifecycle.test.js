// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import jquery from "jquery";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { SubtitleWorkspaceController } from "../src/features/detail/subtitle-workspace-controller.js";
import { SubtitleUploadController } from "../src/features/detail/subtitle-upload-controller.js";

afterEach(() => document.body.replaceChildren());
const record = { providerId: "xunlei", name: "ABC-123 <img src=x onerror=alert(1)>", extension: "srt", language: "zh", url: "https://subtitle.example/test.srt" };
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function harness() {
    let nextId = 0;
    const dialogs = new Map(), scope = new LifecycleScope("feature"), trigger = document.createElement("button");
    document.body.append(trigger); trigger.focus();
    const dialog = {
        open: vi.fn(options => {
            const id = ++nextId, root = document.createElement("section");
            root.append(options.content[0]); document.body.append(root);
            dialogs.set(id, { root, options }); options.success?.(root, id); return id;
        }),
        close: vi.fn(id => { const item = dialogs.get(id); if (!item) return; dialogs.delete(id); item.root.remove(); item.options.end?.(); }),
    };
    const ui = { jquery, getResponsiveArea: x => x, setupEscClose: vi.fn() };
    const subtitle = {
        searchAll: vi.fn(async (_movie, options) => options.onSource({ providerId: "xunlei", status: "success", records: [record] })),
        fetchAsset: vi.fn(async () => ({ bytes: new ArrayBuffer(4), text: "字幕 <b>literal</b>", extension: "srt", size: 4 })),
    };
    return { scope, trigger, dialog, dialogs, ui, subtitle };
}

it("retains result nodes and focus as sources settle and renders all provider text literally", async () => {
    const h = harness(); let deliver;
    h.subtitle.searchAll.mockImplementation(async (_movie, options) => { deliver = options.onSource; options.onSource({ providerId: "xunlei", status: "success", records: [record] }); });
    const controller = new SubtitleWorkspaceController({ ...h, document });
    const session = controller.open({ carNum: "ABC-123", trigger: h.trigger });
    expect(controller.open({ carNum: "ABC-123", trigger: h.trigger })).toBe(session);
    expect(h.dialog.open).toHaveBeenCalledOnce();
    await flush();
    const row = session.root.querySelector("article"), preview = [...row.querySelectorAll("button")].find(x => x.textContent === "预览");
    expect(row.querySelector("img")).toBeNull();
    preview.focus();
    deliver({ providerId: "subtitlecat", status: "success", records: [{ ...record, providerId: "subtitlecat", url: "https://subtitlecat.com/test.srt" }] });
    expect(session.root.querySelector("article")).toBe(row);
    expect(document.activeElement).toBe(preview);
    preview.click(); await flush();
    expect(session.root.querySelector("pre").textContent).toBe("字幕 <b>literal</b>");
    expect(session.root.querySelector("pre b")).toBeNull();
    session.close();
    expect(h.dialogs.size).toBe(0); expect(document.activeElement).toBe(h.trigger);
    expect(document.querySelector(".jhs-subtitles")).toBeNull();
    h.scope.dispose();
});

it("cancels late preview consumers on owner removal and feature disposal", async () => {
    const h = harness(); let complete;
    h.subtitle.fetchAsset.mockImplementation(() => new Promise(resolve => { complete = resolve; }));
    const controller = new SubtitleWorkspaceController({ ...h, document });
    const owner = document.createElement("div"); document.body.append(owner);
    const session = controller.open({ carNum: "ABC-123", owner });
    await flush(); session.root.querySelector("article button").click(); await flush();
    const consumerScope = h.subtitle.fetchAsset.mock.calls[0][2].scope;
    owner.remove(); await flush();
    expect(consumerScope.disposed).toBe(true);
    complete({ text: "late", extension: "srt" }); await flush();
    expect(h.dialogs.size).toBe(0);
    expect(session.root.querySelector("pre").textContent).toBe("");
    h.scope.dispose();
    expect(h.scope.snapshot().listeners).toBe(0);
});

it("exposes recovery without downloading the source again", async () => {
    const h = harness();
    const uploads = {
        currentAccount: vi.fn(async () => ({ accountId: "1" })),
        records: vi.fn(async () => [{ key: "pending", state: "pending", folderId: "10", filename: "ABC-123.zh.srt" }]),
        reconcile: vi.fn(async record => ({ ...record, state: "success", message: "已核实上传完成" })),
    };
    const uploader = new SubtitleUploadController({ ...h, document, uploads });
    await uploader.openRecords({ movie: { carNum: "ABC-123" }, scope: h.scope, trigger: h.trigger });
    await flush();
    expect(document.body.textContent).toContain("已核实上传完成");
    expect(h.subtitle.fetchAsset).not.toHaveBeenCalled();
    expect(uploads.records).toHaveBeenCalledWith({ accountId: "1", carNum: "ABC-123" });
    h.scope.dispose();
    expect(document.querySelector(".jhs-subtitles")).toBeNull();
});
it("explicit re-search refreshes providers and cancels the previous search consumer", async () => {
    const h = harness(), controller = new SubtitleWorkspaceController({ ...h, document });
    const session = controller.open({ carNum: "ABC-123" });
    await flush();
    const first = h.subtitle.searchAll.mock.calls[0][1];
    expect(first.refreshCache).toBe(false);
    [...session.root.querySelectorAll("button")].find(button => button.textContent === "重新搜索").click();
    await flush();
    expect(first.scope.disposed).toBe(true);
    expect(h.subtitle.searchAll.mock.calls[1][1].refreshCache).toBe(true);
    session.close(); h.scope.dispose();
});

it("preselects a single subtitle directory and retries a known failure while keeping successful directories locked", async () => {
    const h = harness(), settings = Object.assign(new EventTarget(), { snapshot: () => ({ enable115Match: true }) });
    const first = { accountId: "1", folderId: "10", name: "ABC-123.mp4" };
    const second = { accountId: "1", folderId: "20", name: "ABC-123.mkv" };
    const matching = { matchMovie: vi.fn().mockResolvedValueOnce({ matches: [first], complete: false, continuation: "next" })
        .mockResolvedValueOnce({ matches: [first, second], complete: true }) };
    let finish;
    const uploads = { availability: () => null, submit: vi.fn().mockResolvedValueOnce({ state: "failed", message: "上传失败" })
        .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
        .mockResolvedValueOnce({ state: "success", message: "已核实上传完成" }) };
    const uploader = new SubtitleUploadController({ ...h, document, settings, matching, uploads });
    await uploader.open({ movie: { carNum: "ABC-123" }, filename: "ABC-123.srt", asset: { extension: "srt", bytes: new ArrayBuffer(4) }, scope: h.scope, trigger: h.trigger });
    const root = document.querySelector(".jhs-subtitles"), button = text => [...root.querySelectorAll("button")].find(node => node.textContent === text);
    await flush();
    const upload = button("上传至所选目录");
    const targets = () => [...root.querySelectorAll('input[type="checkbox"]')];
    expect(targets()[0].checked).toBe(true);
    expect(upload.disabled).toBe(false);
    upload.click();
    await flush();
    expect(upload.disabled).toBe(false);
    expect(root.textContent).toContain("ABC-123.mp4");
    expect(root.textContent).not.toContain("目录 10");
    expect(root.textContent).toContain("本次提交已结算，0 个成功，1 个失败，可重试");
    button("继续加载匹配目录").click();
    await flush();
    targets()[1].click();
    upload.click();
    expect(button("核对待确认记录").disabled).toBe(true);
    expect(button("匹配选中视频文件名").disabled).toBe(true);
    finish({ state: "success", message: "已核实上传完成" });
    await flush();
    expect(uploads.submit.mock.calls.map(([input]) => input.folderId)).toEqual(["10", "10", "20"]);
    expect(root.textContent).toContain("本次提交已结算，全部 2 个目录上传成功");
    expect(targets().every(target => target.disabled && !target.checked)).toBe(true);
    expect(upload.disabled).toBe(true);
    h.scope.dispose();
});

it("collapses preview from the shell close button and rejects a later preview response", async () => {
    const h = harness(), controller = new SubtitleWorkspaceController({ ...h, document });
    const session = controller.open({ carNum: "ABC-123" });
    const shell = h.dialogs.get(1).root, close = document.createElement("button");
    shell.prepend(close);
    const closeOnEscape = vi.fn();
    document.addEventListener("keydown", closeOnEscape, { once: true });
    await flush();
    const preview = session.root.querySelector('[data-subtitle-action="preview"]');
    preview.click();
    await flush();
    expect(session.root.querySelector("pre").hidden).toBe(false);
    let resolve;
    h.subtitle.fetchAsset.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    preview.click();
    close.focus();
    close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(closeOnEscape).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(close);
    expect(session.root.querySelector("pre").hidden).toBe(true);
    resolve({ text: "迟到字幕", extension: "srt" });
    await flush();
    expect(session.root.querySelector("pre").textContent).toBe("");
    close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(closeOnEscape).toHaveBeenCalledOnce();
    session.close();
    h.scope.dispose();
});

it("forwards lockedMatch from SubtitleWorkspaceController to upload", async () => {
    const h = harness();
    const upload = vi.fn(async () => {});
    const lockedMatch = { accountId: "1", folderId: "10", name: "ABC-123-UC.mp4", folderPath: "/AV/10" };
    const controller = new SubtitleWorkspaceController({ ...h, document, upload });
    const session = controller.open({ carNum: "ABC-123", lockedMatch });
    await flush();
    session.root.querySelector('[data-subtitle-action="upload"]').click();
    await flush();
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({
        lockedMatch,
        movie: expect.objectContaining({ carNum: "ABC-123", lockedMatch }),
    }));
    session.close();
    h.scope.dispose();
});

it("enforces the 2x2 gate for disabled 115 matching with or without a default directory", async () => {
    const h = harness();
    const matching = { matchMovie: vi.fn() };
    const uploads = { availability: () => null, submit: vi.fn(async () => ({ state: "success", message: "已核实上传完成", folderId: "99" })) };
    const noDirSettings = Object.assign(new EventTarget(), { snapshot: () => ({ enable115Match: false, oneOneFiveSubtitleDefaultDir: "" }) });
    const blockedUploader = new SubtitleUploadController({ ...h, document, settings: noDirSettings, matching, uploads });
    await expect(blockedUploader.open({ movie: { carNum: "ABC-123" }, filename: "ABC-123.srt", asset: { extension: "srt", bytes: new ArrayBuffer(4) }, scope: h.scope, trigger: h.trigger })).rejects.toThrow("云盘");
    expect(matching.matchMovie).not.toHaveBeenCalled();

    const dirSettings = Object.assign(new EventTarget(), { snapshot: () => ({ enable115Match: false, oneOneFiveSubtitleDefaultDir: "/字幕默认/", oneOneFiveSubtitleLangSuffix: ".chs" }) });
    const fallbackUploader = new SubtitleUploadController({ ...h, document, settings: dirSettings, matching, uploads });
    await fallbackUploader.open({ movie: { carNum: "ABC-123" }, filename: "ABC-123.zh.srt", asset: { extension: "srt", bytes: new ArrayBuffer(4) }, scope: h.scope, trigger: h.trigger });
    await flush();
    expect(matching.matchMovie).not.toHaveBeenCalled();
    const root = document.querySelector(".jhs-subtitles");
    expect(root.textContent).toContain("/字幕默认");
    expect(root.textContent).toContain("ABC-123.chs.srt");
    [...root.querySelectorAll("button")].find(b => b.textContent === "上传至所选目录").click();
    await flush();
    expect(uploads.submit).toHaveBeenCalledWith(expect.objectContaining({
        folderId: "",
        folderPath: "/字幕默认",
        filename: "ABC-123.chs.srt",
    }), expect.anything());
    h.scope.dispose();
});

it("aligns multiple directories independently, switches multi-video candidates, applies suffix/conflict, and locks controls while busy", async () => {
    const h = harness();
    const settings = Object.assign(new EventTarget(), { snapshot: () => ({ enable115Match: true, oneOneFiveSubtitleLangSuffix: ".chs" }) });
    const matches = [
        { accountId: "1", folderId: "10", name: "ABC-123-trailer.mp4", size: 10 * 1024 * 1024, fileId: "v1" },
        { accountId: "1", folderId: "10", name: "ABC-123-C.mp4", size: 2 * 1024 ** 3, fileId: "v2" },
        { accountId: "1", folderId: "20", name: "ABC-123-4K.mkv", size: 4 * 1024 ** 3, fileId: "v3" },
    ];
    const matching = { matchMovie: vi.fn(async () => ({ matches, complete: true, continuation: null })) };
    let resolveSubmit;
    const uploads = {
        availability: () => null,
        inspectTargets: vi.fn(async () => ({
            "10": { folderPath: "/AV/目录A", hasExternalSubtitle: true, hasHardSubtitle: true },
            "20": { folderPath: "/AV/目录B", hasExternalSubtitle: false, hasHardSubtitle: false },
        })),
        submit: vi.fn()
            .mockImplementationOnce(() => new Promise(resolve => { resolveSubmit = resolve; }))
            .mockResolvedValueOnce({ state: "success", message: "已核实上传完成", folderId: "20" }),
    };
    const uploader = new SubtitleUploadController({ ...h, document, settings, matching, uploads });
    await uploader.open({ movie: { carNum: "ABC-123" }, filename: "ABC-123.zh.srt", asset: { extension: "srt", bytes: new ArrayBuffer(4) }, scope: h.scope, trigger: h.trigger });
    await flush();
    const root = document.querySelector(".jhs-subtitles");
    expect(root.textContent).toContain("/AV/目录A");
    expect(root.textContent).toContain("已有外挂字幕");
    expect(root.textContent).toContain("硬字幕版");

    const checkboxes = [...root.querySelectorAll('input[type="checkbox"]')];
    expect(checkboxes).toHaveLength(2);
    checkboxes.forEach(cb => { if (!cb.checked) cb.click(); });

    const videoSelect = root.querySelector('select[aria-label*="目标视频"]');
    expect(videoSelect).not.toBeNull();
    videoSelect.value = "v1";
    videoSelect.dispatchEvent(new Event("change", { bubbles: true }));
    expect(root.textContent).toContain("ABC-123-trailer.chs.srt");

    const conflictSelect = root.querySelector('select[aria-label="同名冲突处理"]');
    conflictSelect.value = "overwrite";
    conflictSelect.dispatchEvent(new Event("change", { bubbles: true }));

    const uploadBtn = [...root.querySelectorAll("button")].find(b => b.textContent === "上传至所选目录");
    uploadBtn.click();
    expect(root.querySelector('select[aria-label="语言后缀"]').disabled).toBe(true);
    expect(conflictSelect.disabled).toBe(true);
    expect(videoSelect.disabled).toBe(true);
    expect(root.querySelector('[role="switch"]').disabled).toBe(true);

    resolveSubmit({ state: "success", message: "已核实上传完成", folderId: "10" });
    await flush();
    expect(uploads.submit.mock.calls.map(([arg]) => [arg.folderId, arg.filename, arg.conflictMode])).toEqual([
        ["10", "ABC-123-trailer.chs.srt", "overwrite"],
        ["20", "ABC-123-4K.chs.srt", "overwrite"],
    ]);
    h.scope.dispose();
});

it("switches to unified custom filename on manual input and supports lockedMatch banner", async () => {
    const h = harness();
    const settings = Object.assign(new EventTarget(), { snapshot: () => ({ enable115Match: true }) });
    const matching = { matchMovie: vi.fn() };
    const uploads = {
        availability: () => null,
        inspectTargets: vi.fn(async () => ({ "10": { folderPath: "/AV/锁定", hasExternalSubtitle: false, hasHardSubtitle: false } })),
        submit: vi.fn(async () => ({ state: "success", message: "已核实上传完成", folderId: "10" })),
    };
    const uploader = new SubtitleUploadController({ ...h, document, settings, matching, uploads });
    await uploader.open({
        movie: { carNum: "ABC-123" },
        lockedMatch: { accountId: "1", folderId: "10", name: "ABC-123-RAW.mp4", fileId: "v9" },
        filename: "ABC-123.zh.srt",
        asset: { extension: "srt", bytes: new ArrayBuffer(4) },
        scope: h.scope,
        trigger: h.trigger,
    });
    await flush();
    expect(matching.matchMovie).not.toHaveBeenCalled();
    const root = document.querySelector(".jhs-subtitles");
    expect(root.textContent).toContain("已锁定目标视频");
    expect(root.textContent).toContain("ABC-123-RAW.mp4");
    const input = root.querySelector("input.jhs-field");
    input.value = "ManualName.srt";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(root.querySelector('[role="switch"]').getAttribute("aria-checked")).toBe("false");
    [...root.querySelectorAll("button")].find(b => b.textContent === "上传至所选目录").click();
    await flush();
    expect(uploads.submit).toHaveBeenCalledWith(expect.objectContaining({ filename: "ManualName.srt" }), expect.anything());
    h.scope.dispose();
});

it("blocks reconcile on version > 2 records and allows retrying failed cleanup", async () => {
    const h = harness();
    const uploads = {
        currentAccount: vi.fn(async () => ({ accountId: "1" })),
        records: vi.fn(async () => [
            { key: "k3", version: 3, state: "pending", folderId: "10", filename: "ABC-123.srt" },
            { key: "k2", version: 2, state: "pending", cleanupState: "failed", folderId: "20", filename: "ABC-123.chs.srt", message: "清理旧同名文件失败" },
        ]),
        reconcile: vi.fn()
            .mockResolvedValueOnce({ key: "k2", version: 2, state: "pending", cleanupState: "failed", folderId: "20", filename: "ABC-123.chs.srt", message: "清理旧同名文件失败" })
            .mockResolvedValueOnce({ key: "k2", version: 2, state: "success", cleanupState: "done", folderId: "20", filename: "ABC-123.chs.srt", message: "已核实上传完成并清理旧同名文件" }),
    };
    const uploader = new SubtitleUploadController({ ...h, document, uploads });
    await uploader.openRecords({ movie: { carNum: "ABC-123" }, scope: h.scope, trigger: h.trigger });
    await flush();
    expect(uploads.reconcile).toHaveBeenCalledTimes(1);
    expect(uploads.reconcile.mock.calls[0][0].key).toBe("k2");
    expect(document.body.textContent).toContain("升级脚本");
    const retryBtn = [...document.querySelectorAll(".jhs-subtitles button")].find(b => b.textContent === "重试删旧");
    expect(retryBtn).toBeDefined();
    retryBtn.click();
    await flush();
    expect(uploads.reconcile).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).toContain("已核实上传完成并清理旧同名文件");
    h.scope.dispose();
});

it("enforces remaining 2x2 gate branches when 115 matching is enabled with empty or matched results", async () => {
    const h = harness();
    const emptyMatching = { matchMovie: vi.fn(async () => ({ matches: [], complete: true, continuation: null })) };
    const uploads = { availability: () => null, submit: vi.fn(async () => ({ state: "success", message: "已核实上传完成", folderId: "99" })) };

    const enabledNoFallback = Object.assign(new EventTarget(), { snapshot: () => ({ enable115Match: true, oneOneFiveSubtitleDefaultDir: "" }) });
    const uploaderNoFallback = new SubtitleUploadController({ ...h, document, settings: enabledNoFallback, matching: emptyMatching, uploads });
    await uploaderNoFallback.open({ movie: { carNum: "ABC-123" }, filename: "ABC-123.srt", asset: { extension: "srt", bytes: new ArrayBuffer(4) }, scope: h.scope, trigger: h.trigger });
    await flush();
    expect(emptyMatching.matchMovie).toHaveBeenCalledTimes(1);
    const rootA = document.querySelector(".jhs-subtitles");
    expect(rootA.textContent).toContain("未匹配到 115 作品目录，且未配置字幕默认目录");
    expect([...rootA.querySelectorAll("button")].find(b => b.textContent === "上传至所选目录").disabled).toBe(true);
    h.scope.dispose();
    document.body.replaceChildren();

    const scopeB = new LifecycleScope("feature-b");
    const enabledWithFallback = Object.assign(new EventTarget(), { snapshot: () => ({ enable115Match: true, oneOneFiveSubtitleDefaultDir: "/字幕兜底", oneOneFiveSubtitleLangSuffix: ".cht" }) });
    const uploaderWithFallback = new SubtitleUploadController({ ...h, scope: scopeB, document, settings: enabledWithFallback, matching: emptyMatching, uploads });
    await uploaderWithFallback.open({ movie: { carNum: "ABC-123" }, filename: "ABC-123.srt", asset: { extension: "srt", bytes: new ArrayBuffer(4) }, scope: scopeB, trigger: h.trigger });
    await flush();
    expect(emptyMatching.matchMovie).toHaveBeenCalledTimes(2);
    const rootB = document.querySelector(".jhs-subtitles");
    expect(rootB.textContent).toContain("/字幕兜底");
    expect(rootB.textContent).toContain("ABC-123.cht.srt");
    [...rootB.querySelectorAll("button")].find(b => b.textContent === "上传至所选目录").click();
    await flush();
    expect(uploads.submit).toHaveBeenCalledWith(expect.objectContaining({ folderId: "", folderPath: "/字幕兜底", filename: "ABC-123.cht.srt" }), expect.anything());
    scopeB.dispose();
    document.body.replaceChildren();

    const scopeC = new LifecycleScope("feature-c");
    const hitMatching = { matchMovie: vi.fn(async () => ({ matches: [{ accountId: "1", folderId: "10", name: "ABC-123-C.mp4", fileId: "v1" }], complete: true, continuation: null })) };
    const uploaderHit = new SubtitleUploadController({ ...h, scope: scopeC, document, settings: enabledWithFallback, matching: hitMatching, uploads });
    await uploaderHit.open({ movie: { carNum: "ABC-123" }, filename: "ABC-123.srt", asset: { extension: "srt", bytes: new ArrayBuffer(4) }, scope: scopeC, trigger: h.trigger });
    await flush();
    const rootC = document.querySelector(".jhs-subtitles");
    expect(rootC.textContent).toContain("ABC-123-C.cht.srt");
    expect(rootC.textContent).not.toContain("/字幕兜底");
    scopeC.dispose();
});

it("toggles auto-align switch round-trip, updates custom name on language change, and refreshes lockedMatch banner path", async () => {
    const h = harness();
    const settings = Object.assign(new EventTarget(), { snapshot: () => ({ enable115Match: true }) });
    const matching = { matchMovie: vi.fn() };
    const uploads = {
        availability: () => null,
        inspectTargets: vi.fn(async () => ({ "10": { folderPath: "/AV/已解析路径", hasExternalSubtitle: true, hasHardSubtitle: false } })),
        submit: vi.fn(async () => ({ state: "success", message: "已核实上传完成", folderId: "10" })),
    };
    const uploader = new SubtitleUploadController({ ...h, document, settings, matching, uploads });
    await uploader.open({
        movie: { carNum: "ABC-123" },
        lockedMatch: { accountId: "1", folderId: "10", name: "ABC-123-RAW.mp4", fileId: "v9" },
        filename: "ABC-123.srt",
        asset: { extension: "srt", bytes: new ArrayBuffer(4) },
        scope: h.scope,
        trigger: h.trigger,
    });
    await flush();
    const root = document.querySelector(".jhs-subtitles");
    expect(root.textContent).toContain("目标目录：/AV/已解析路径");
    expect(root.textContent).toContain("已有外挂字幕");

    const input = root.querySelector("input.jhs-field");
    input.value = "UnifiedCustom.srt";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const langSelect = root.querySelector('select[aria-label="语言后缀"]');
    langSelect.value = ".jpn";
    langSelect.dispatchEvent(new Event("change", { bubbles: true }));
    expect(input.value).toBe("UnifiedCustom.jpn.srt");

    const toggle = root.querySelector('[role="switch"]');
    toggle.click();
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(root.textContent).toContain("落盘文件名：ABC-123-RAW.jpn.srt");
    h.scope.dispose();
});

it("forwards carNum to inspectTargets and guards shade close via ui.canShadeClose while upload dialog is busy", async () => {
    const h = harness();
    const settings = Object.assign(new EventTarget(), { snapshot: () => ({ enable115Match: true }) });
    let resolveMatch;
    const matching = {
        matchMovie: vi.fn(() => new Promise(resolve => { resolveMatch = resolve; })),
    };
    let resolveSubmit;
    const uploads = {
        availability: () => null,
        inspectTargets: vi.fn(async () => ({ "10": { folderPath: "/AV/10", hasExternalSubtitle: true, hasHardSubtitle: false } })),
        submit: vi.fn(() => new Promise(resolve => { resolveSubmit = resolve; })),
    };
    const uploader = new SubtitleUploadController({ ...h, document, settings, matching, uploads });
    await uploader.open({ movie: { carNum: "ABC-123" }, filename: "ABC-123.srt", asset: { extension: "srt", bytes: new ArrayBuffer(4) }, scope: h.scope, trigger: h.trigger });

    const openOptions = h.dialog.open.mock.calls[0][0];
    expect(typeof openOptions.ui?.canShadeClose).toBe("function");
    expect(openOptions.ui.canShadeClose()).toBe(false);

    resolveMatch({ matches: [{ accountId: "1", folderId: "10", name: "ABC-123.mp4", fileId: "v1" }], complete: true, continuation: null });
    await flush();
    expect(uploads.inspectTargets).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ carNum: "ABC-123" }));
    expect(openOptions.ui.canShadeClose()).toBe(true);

    const root = document.querySelector(".jhs-subtitles");
    const uploadBtn = [...root.querySelectorAll("button")].find(b => b.textContent === "上传至所选目录");
    uploadBtn.click();
    expect(openOptions.ui.canShadeClose()).toBe(false);

    resolveSubmit({ state: "success", message: "已核实上传完成", folderId: "10" });
    await flush();
    expect(openOptions.ui.canShadeClose()).toBe(true);
    h.scope.dispose();
});

it("forwards carNum on lockedMatch inspection and guards openRecords shade close while reconciling", async () => {
    const h = harness();
    const settings = Object.assign(new EventTarget(), { snapshot: () => ({ enable115Match: false, oneOneFiveSubtitleDefaultDir: "/默认" }) });
    const matching = { matchMovie: vi.fn() };
    let resolveReconcile;
    const uploads = {
        availability: () => null,
        inspectTargets: vi.fn(async () => ({ "10": { folderPath: "/AV/10", hasExternalSubtitle: false, hasHardSubtitle: false } })),
        currentAccount: vi.fn(async () => ({ accountId: "1" })),
        records: vi.fn(async () => [{ key: "k1", version: 2, state: "pending", folderId: "10", filename: "ABC-123.srt" }]),
        reconcile: vi.fn(() => new Promise(resolve => { resolveReconcile = resolve; })),
    };
    const uploader = new SubtitleUploadController({ ...h, document, settings, matching, uploads });
    await uploader.open({
        movie: { carNum: "ABC-123" },
        lockedMatch: { accountId: "1", folderId: "10", name: "ABC-123.mp4", fileId: "v1" },
        filename: "ABC-123.srt",
        asset: { extension: "srt", bytes: new ArrayBuffer(4) },
        scope: h.scope,
        trigger: h.trigger,
    });
    await flush();
    expect(matching.matchMovie).not.toHaveBeenCalled();
    expect(uploads.inspectTargets).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ carNum: "ABC-123" }));

    await uploader.openRecords({ movie: { carNum: "ABC-123" }, scope: h.scope, trigger: h.trigger });
    const recordsDialogOptions = h.dialog.open.mock.calls[1][0];
    expect(typeof recordsDialogOptions.ui?.canShadeClose).toBe("function");
    expect(recordsDialogOptions.ui.canShadeClose()).toBe(false);
    await flush();
    expect(uploads.reconcile).toHaveBeenCalledTimes(1);
    expect(recordsDialogOptions.ui.canShadeClose()).toBe(false);
    resolveReconcile({ key: "k1", version: 2, state: "success", folderId: "10", filename: "ABC-123.srt", message: "已核实上传完成" });
    await flush();
    expect(recordsDialogOptions.ui.canShadeClose()).toBe(true);
    h.scope.dispose();
});

it("guards shade close via ui.canShadeClose during openRecords retry/recheck and open recover actions", async () => {
    const h = harness();
    const settings = Object.assign(new EventTarget(), { snapshot: () => ({ enable115Match: false, oneOneFiveSubtitleDefaultDir: "/默认" }) });
    let resolveRetry, resolveRecheck, resolveRecover;
    const uploads = {
        availability: () => null,
        currentAccount: vi.fn(async () => ({ accountId: "1" })),
        records: vi.fn(async () => [
            { key: "k-fail", version: 2, state: "pending", cleanupState: "failed", folderId: "20", filename: "ABC-123.srt", message: "清理旧同名文件失败" },
        ]),
        reconcile: vi.fn()
            .mockResolvedValueOnce({ key: "k-fail", version: 2, state: "pending", cleanupState: "failed", folderId: "20", filename: "ABC-123.srt", message: "清理旧同名文件失败" })
            .mockImplementationOnce(() => new Promise(resolve => { resolveRetry = resolve; }))
            .mockImplementationOnce(() => new Promise(resolve => { resolveRecheck = resolve; }))
            .mockImplementationOnce(() => new Promise(resolve => { resolveRecover = resolve; })),
    };
    const uploader = new SubtitleUploadController({ ...h, document, settings, matching: { matchMovie: vi.fn() }, uploads });

    await uploader.openRecords({ movie: { carNum: "ABC-123" }, scope: h.scope, trigger: h.trigger });
    const recordsOptions = h.dialog.open.mock.calls[0][0];
    await flush();
    expect(recordsOptions.ui.canShadeClose()).toBe(true);

    const retryBtn = [...document.querySelectorAll(".jhs-subtitles button")].find(b => b.textContent === "重试删旧");
    retryBtn.click();
    expect(recordsOptions.ui.canShadeClose()).toBe(false);
    resolveRetry({ key: "k-fail", version: 2, state: "pending", cleanupState: "failed", folderId: "20", filename: "ABC-123.srt", message: "清理旧同名文件失败" });
    await flush();
    expect(recordsOptions.ui.canShadeClose()).toBe(true);

    const recheckBtn = [...document.querySelectorAll(".jhs-subtitles button")].find(b => b.textContent === "重新核对");
    recheckBtn.click();
    expect(recordsOptions.ui.canShadeClose()).toBe(false);
    await flush();
    resolveRecheck({ key: "k-fail", version: 2, state: "success", cleanupState: "done", folderId: "20", filename: "ABC-123.srt", message: "已核实上传完成并清理旧同名文件" });
    await flush();
    expect(recordsOptions.ui.canShadeClose()).toBe(true);

    h.dialog.close(1);
    document.body.replaceChildren();

    await uploader.open({ movie: { carNum: "ABC-123" }, filename: "ABC-123.srt", asset: { extension: "srt", bytes: new ArrayBuffer(4) }, scope: h.scope, trigger: h.trigger });
    const uploadOptions = h.dialog.open.mock.calls[1][0];
    await flush();
    expect(uploadOptions.ui.canShadeClose()).toBe(true);

    const recoverBtn = [...document.querySelectorAll(".jhs-subtitles button")].find(b => b.textContent === "核对待确认记录");
    recoverBtn.click();
    expect(uploadOptions.ui.canShadeClose()).toBe(false);
    await flush();
    resolveRecover({ key: "k-fail", version: 2, state: "success", cleanupState: "done", folderId: "20", filename: "ABC-123.srt", message: "已核实上传完成并清理旧同名文件" });
    await flush();
    expect(uploadOptions.ui.canShadeClose()).toBe(true);
    h.scope.dispose();
});

it("never exposes 19-digit folderId in upload rows, locked banner, settlement lines, or retry/recover records", async () => {
    const longFolderId = "3344556677889900112";
    const secondFolderId = "9988776655443322110";
    const h = harness();
    const settings = Object.assign(new EventTarget(), { snapshot: () => ({ enable115Match: true }) });
    const matching = {
        matchMovie: vi.fn(async () => ({
            matches: [{ accountId: "1", folderId: longFolderId, name: "ABC-123.mp4", fileId: "v1" }],
            complete: true,
            continuation: null,
        })),
        resolveFolderPaths: vi.fn(async (ids) => {
            const map = {
                [longFolderId]: "/AV/反查目录A",
                [secondFolderId]: "/AV/反查目录B",
            };
            return Object.fromEntries(ids.filter(id => map[id]).map(id => [id, map[id]]));
        }),
    };
    const uploads = {
        availability: () => null,
        inspectTargets: vi.fn(async () => ({})),
        currentAccount: vi.fn(async () => ({ accountId: "1" })),
        records: vi.fn(async () => [
            { key: "r1", version: 2, state: "pending", folderId: longFolderId, filename: "ABC-123.srt", message: "待确认" },
            { key: "r2", version: 2, state: "pending", cleanupState: "failed", folderId: secondFolderId, filename: "ABC-123.chs.srt", message: "清理失败" },
            { key: "r3", version: 2, state: "success", folderId: "1122334455667788990", filename: "ABC-123.eng.srt", message: "已核实上传完成" },
        ]),
        reconcile: vi.fn(async record => {
            if (record.key === "r1") return { ...record, state: "success", folderPath: "/AV/核实目录A", message: "已核实上传完成" };
            if (record.key === "r2" && !record.retried) {
                record.retried = true;
                return { ...record, state: "pending", cleanupState: "failed", message: "仍待删旧" };
            }
            return { ...record, state: "success", cleanupState: "done", folderPath: "/AV/重试后路径B", message: "已核实上传完成并清理旧同名文件" };
        }),
        submit: vi.fn(async () => ({ state: "success", folderId: longFolderId, folderPath: "/AV/直传结算目录", message: "已核实上传完成" })),
    };

    const uploader = new SubtitleUploadController({ ...h, document, settings, matching, uploads });
    await uploader.open({
        movie: { carNum: "ABC-123" },
        lockedMatch: { accountId: "1", folderId: longFolderId, name: "ABC-123.mp4", fileId: "v1" },
        filename: "ABC-123.srt",
        asset: { extension: "srt", bytes: new ArrayBuffer(4) },
        scope: h.scope,
        trigger: h.trigger,
    });
    await flush();
    const uploadRoot = document.querySelector(".jhs-subtitles");
    expect(uploadRoot.textContent).toContain("路径暂不可用");
    expect(uploadRoot.textContent).not.toContain(longFolderId);

    [...uploadRoot.querySelectorAll("button")].find(b => b.textContent === "上传至所选目录").click();
    await flush();
    expect(uploadRoot.textContent).toContain("目录 /AV/直传结算目录 · 已核实上传完成");
    expect(uploadRoot.textContent).toContain("/AV/直传结算目录");
    expect(uploadRoot.textContent).not.toContain(longFolderId);

    [...uploadRoot.querySelectorAll("button")].find(b => b.textContent === "核对待确认记录").click();
    await flush();
    expect(matching.resolveFolderPaths).toHaveBeenCalledWith([longFolderId, secondFolderId], expect.any(Object));
    expect(uploadRoot.textContent).toContain("目录 /AV/核实目录A · ABC-123.srt · 已核实上传完成");
    expect(uploadRoot.textContent).toContain("目录 /AV/反查目录B · ABC-123.chs.srt · 仍待删旧");
    expect(uploadRoot.textContent).not.toContain(longFolderId);
    expect(uploadRoot.textContent).not.toContain(secondFolderId);

    h.dialog.close(1);
    document.body.replaceChildren();

    // Verify openRecords resolves missing folderPath, degrades to UNAVAILABLE_PATH_LABEL, and updates on retry
    matching.resolveFolderPaths.mockResolvedValueOnce({ [longFolderId]: "/AV/记录反查A" });
    await uploader.openRecords({ movie: { carNum: "ABC-123" }, scope: h.scope, trigger: h.trigger });
    await flush();
    const recordsRoot = document.querySelector(".jhs-subtitles");
    expect(recordsRoot.textContent).toContain("目录 /AV/核实目录A · ABC-123.srt");
    expect(recordsRoot.textContent).toContain("目录 路径暂不可用 · ABC-123.eng.srt");
    expect(recordsRoot.textContent).not.toContain(longFolderId);
    expect(recordsRoot.textContent).not.toContain(secondFolderId);
    expect(recordsRoot.textContent).not.toContain("1122334455667788990");

    const retryBtn = [...recordsRoot.querySelectorAll("button")].find(b => b.textContent === "重试删旧");
    retryBtn.click();
    await flush();
    expect(recordsRoot.textContent).toContain("目录 /AV/重试后路径B · ABC-123.chs.srt · 已核实上传完成并清理旧同名文件");

    h.dialog.close(2);
    document.body.replaceChildren();

    // Non-abort/non-auth errors degrade gracefully; abort/auth errors propagate
    matching.resolveFolderPaths.mockRejectedValueOnce(new Error("transient network failure"));
    await uploader.openRecords({ movie: { carNum: "ABC-123" }, scope: h.scope, trigger: h.trigger });
    await flush();
    expect(document.querySelector(".jhs-subtitles").textContent).toContain("当前账号上传记录已读取");
    expect(document.querySelector(".jhs-subtitles").textContent).not.toContain(secondFolderId);

    h.dialog.close(3);
    document.body.replaceChildren();

    matching.resolveFolderPaths.mockRejectedValueOnce(Object.assign(new Error("115 登录态失效"), { code: "AUTH_REQUIRED" }));
    await uploader.openRecords({ movie: { carNum: "ABC-123" }, scope: h.scope, trigger: h.trigger });
    await flush();
    expect(document.querySelector(".jhs-subtitles").textContent).toContain("115 登录态失效");
    expect(document.querySelector(".jhs-subtitles").textContent).not.toContain("当前账号上传记录已读取");

    h.dialog.close(4);
    document.body.replaceChildren();

    matching.resolveFolderPaths.mockRejectedValueOnce(Object.assign(new Error("用户取消"), { name: "AbortError" }));
    await uploader.openRecords({ movie: { carNum: "ABC-123" }, scope: h.scope, trigger: h.trigger });
    await flush();
    expect(document.querySelector(".jhs-subtitles").textContent).toContain("用户取消");
    expect(document.querySelector(".jhs-subtitles").textContent).not.toContain("当前账号上传记录已读取");

    h.dialog.close(5);
    document.body.replaceChildren();

    // Retry cleanup retains resolved folderPath even when reconcile response omits folderPath
    const retryUploads = {
        ...uploads,
        records: vi.fn(async () => [
            { key: "r-keep", version: 2, state: "pending", cleanupState: "failed", folderId: secondFolderId, filename: "ABC-123.chs.srt", message: "清理失败" },
        ]),
        reconcile: vi.fn()
            .mockResolvedValueOnce({ key: "r-keep", version: 2, state: "pending", cleanupState: "failed", folderId: secondFolderId, filename: "ABC-123.chs.srt", message: "仍待删旧" })
            .mockResolvedValueOnce({ key: "r-keep", version: 2, state: "success", cleanupState: "done", folderId: secondFolderId, filename: "ABC-123.chs.srt", message: "已清理旧文件" }),
    };
    matching.resolveFolderPaths.mockResolvedValueOnce({ [secondFolderId]: "/AV/反查保留目录B" });
    const retryUploader = new SubtitleUploadController({ ...h, document, settings, matching, uploads: retryUploads });
    await retryUploader.openRecords({ movie: { carNum: "ABC-123" }, scope: h.scope, trigger: h.trigger });
    await flush();
    const retryRoot = document.querySelector(".jhs-subtitles");
    expect(retryRoot.textContent).toContain("目录 /AV/反查保留目录B · ABC-123.chs.srt · 仍待删旧");
    [...retryRoot.querySelectorAll("button")].find(b => b.textContent === "重试删旧").click();
    await flush();
    expect(retryRoot.textContent).toContain("目录 /AV/反查保留目录B · ABC-123.chs.srt · 已清理旧文件");
    expect(retryRoot.textContent).not.toContain(secondFolderId);

    h.scope.dispose();
});

it("formats bare 40-char hex hash subtitle names with sequential labels in unified workspace and filter", async () => {
    const hashA = "a".repeat(40);
    const hashB = "b".repeat(40);
    const h = harness();
    h.subtitle.searchAll.mockImplementation(async (_movie, options) => {
        options.onSource({
            providerId: "xunlei",
            status: "success",
            records: [
                { providerId: "xunlei", name: hashA, extension: "srt", language: "zh", url: "https://subtitle.example/1.srt" },
                { providerId: "xunlei", name: "ABC-123 官方字幕", extension: "ass", language: "zh", url: "https://subtitle.example/2.ass" },
            ],
        });
        options.onSource({
            providerId: "subtitlecat",
            status: "success",
            records: [
                { providerId: "subtitlecat", name: `[简体] ${hashB}.chs.srt`, extension: "srt", language: "zh", url: "https://subtitlecat.com/3.srt" },
            ],
        });
    });
    const controller = new SubtitleWorkspaceController({ ...h, document });
    const session = controller.open({ carNum: "ABC-123", trigger: h.trigger });
    await flush();

    const titles = [...session.root.querySelectorAll("article strong")].map(el => el.textContent);
    expect(titles).toEqual(["ABC-123 字幕 #1", "ABC-123 官方字幕", "ABC-123 字幕 #2"]);
    expect(session.root.textContent).not.toContain(hashA);
    expect(session.root.textContent).not.toContain(hashB);

    const filterInput = session.root.querySelector('input[type="search"]');
    filterInput.value = "#2";
    filterInput.dispatchEvent(new Event("input", { bubbles: true }));
    expect([...session.root.querySelectorAll("article")].filter(el => !el.hidden).map(el => el.querySelector("strong").textContent)).toEqual(["ABC-123 字幕 #2"]);

    filterInput.value = hashA;
    filterInput.dispatchEvent(new Event("input", { bubbles: true }));
    expect([...session.root.querySelectorAll("article")].filter(el => !el.hidden)).toHaveLength(0);

    filterInput.value = "";
    filterInput.dispatchEvent(new Event("input", { bubbles: true }));
    [...session.root.querySelectorAll("button")].find(b => b.textContent === "SubtitleCat").click();
    expect([...session.root.querySelectorAll("article")].filter(el => !el.hidden).map(el => el.querySelector("strong").textContent)).toEqual(["ABC-123 字幕 #2"]);
    [...session.root.querySelectorAll("button")].find(b => b.textContent === "全部来源").click();
    expect([...session.root.querySelectorAll("article")].filter(el => !el.hidden).map(el => el.querySelector("strong").textContent)).toEqual(["ABC-123 字幕 #1", "ABC-123 官方字幕", "ABC-123 字幕 #2"]);

    session.close();
    h.scope.dispose();
});
