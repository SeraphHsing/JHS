// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import {
    MAX_PICKCODE_SCAN_PAGES,
    One115HostAdapter,
    createOne115HostAdapter,
} from "../src/platform/hosts/one115-host-adapter.js";

/** Build a minimal 115 modern SPA DOM matching the sanitized L1 sample. */
function buildModernSpaHtml({
    withGridActive = false,
    withGridItems = false,
    withListWrap = true,
    rows = [],
} = {}) {
    const listActive = withGridActive ? "" : " blue";
    const gridActive = withGridActive ? " blue" : "";
    const rowHtml = rows.map((row, index) => {
        const folderAttr = row.isFolder ? ` data-netdisk-folder-cid="${row.folderCid || row.fileId}"` : "";
        const iconSrc = row.isFolder ? "/icons/types/folder.svg" : "/icons/types/video.svg";
        const typeText = row.isFolder ? "文件夹" : "MP4";
        const checkedAttr = row.selected ? " checked" : "";
        return `
            <div class="file-list-item" data-file-id="${row.fileId}" data-index="${index}">
                <div class="group relative cursor-pointer transition-colors file-list-item"${folderAttr}>
                    <div data-netdisk-list-row="true" class="flex items-center">
                        <div class="drag-handle"></div>
                        <label class="checkbox-area sel-label"><input type="checkbox"${checkedAttr}></label>
                        <div class="flex-shrink-0 w-10"><img class="w-8 h-8 object-contain" src="${iconSrc}" alt=""></div>
                        <div class="flex-1 min-w-0 px-4 pl-2">
                            <div class="flex flex-col justify-center">
                                <div data-netdisk-name-line="true">
                                    <div class="file-name-responsive" title="${row.name}"><span>${row.name}</span></div>
                                </div>
                            </div>
                        </div>
                        <div data-netdisk-size="true">${row.size || "1.2 GB"}</div>
                        <div data-netdisk-type="true">${typeText}</div>
                        <div data-netdisk-time="true">2026-12-27</div>
                    </div>
                    <div class="hidden group-hover:flex absolute left-0 right-0">
                        <div class="flex items-center bg-white">
                            <div data-menu-action="download"><button class="group/operation-button" type="button">下载</button></div>
                            <div data-menu-action="move"><button class="group/operation-button" type="button">移动</button></div>
                            <div data-menu-action="rename"><button class="group/operation-button" type="button">重命名</button></div>
                            <div data-menu-action="delete"><button class="group/operation-button" type="button">删除</button></div>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }).join("");

    const listWrapHtml = withListWrap
        ? `<div class="file-list-wrap" data-netdisk-keyboard="true" data-netdisk-list-selectable="true">${rowHtml}</div>`
        : "";
    const gridHtml = withGridItems
        ? `<div class="file-grid-item" data-file-id="999001" data-index="0"></div>`
        : "";

    return `<!doctype html><html><body>
        <div class="relative">
            <div class="absolute top-0 left-0 right-0 bg-white z-10" data-multi-select-overlay="true"></div>
            <div data-netdisk-toolbar="true" class="flex items-center justify-between w-full pl-6 pr-5">
                <div class="flex items-center space-x-2.5" data-test-toolbar-left="true">
                    <button data-netdisk-upload-trigger="true" type="button">上传</button>
                    <button type="button">新建</button>
                </div>
                <div class="flex items-center space-x-2.5" data-test-toolbar-right="true">
                    <button data-netdisk-view="list" type="button"><i class="icon-file-model ifm-list${listActive}"></i></button>
                    <button data-netdisk-view="grid" type="button"><i class="icon-file-model ifm-thumb${gridActive}"></i></button>
                    <button class="netdisk-pane-layout-trigger" type="button">分栏</button>
                </div>
            </div>
        </div>
        <div data-netdisk-breadcrumb="true"><nav></nav></div>
        ${listWrapHtml}
        ${gridHtml}
    </body></html>`;
}

/** Build a classic L2 115 list page DOM. */
function buildClassicHtml() {
    return `<!doctype html><html><body>
        <div id="js_top_panel_box"><div class="left-tvf"><a class="button">上传</a></div></div>
        <ul id="js_data_list">
            <li rel="item" file_id="3001" file_type="1" title="ABC-123.mp4">
                <input type="checkbox">
                <span class="file-name-wrap"><a class="name" title="ABC-123.mp4">ABC-123.mp4</a></span>
                <div class="file-opr"><a href="javascript:;">下载</a></div>
            </li>
            <li rel="item" cate_id="4002" file_type="0" title="波多野结衣">
                <input type="checkbox">
                <span class="file-name-wrap"><a class="name" title="波多野结衣">波多野结衣</a></span>
                <div class="file-opr"><a href="javascript:;">打开</a></div>
            </li>
        </ul>
        <div id="js_float_content"><ul><li>原生菜单项</li></ul></div>
    </body></html>`;
}

function createWindowStub(url = "https://115.com/storage/allfiles?cid=12345&mode=wangpan", { innerWidth = 1440, coarse = false } = {}) {
    const target = new EventTarget();
    const location = new URL(url);
    return Object.assign(target, {
        location,
        innerWidth,
        matchMedia: (query) => ({
            matches: query.includes("pointer: coarse") ? coarse : false,
            media: query,
            addEventListener() {},
            removeEventListener() {},
        }),
    });
}

function flushMicrotasks() {
    return new Promise((resolve) => queueMicrotask(() => queueMicrotask(resolve)));
}

describe("One115HostAdapter", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("exports MAX_PICKCODE_SCAN_PAGES = 10 and factory helper", () => {
        expect(MAX_PICKCODE_SCAN_PAGES).toBe(10);
        const win = createWindowStub();
        const adapter = createOne115HostAdapter(document, win);
        expect(adapter).toBeInstanceOf(One115HostAdapter);
    });

    it("detects view mode strictly following the 5-step order without breaking classic L2", () => {
        // Step 1: explicit grid icon active beats modern list wrap
        document.body.innerHTML = buildModernSpaHtml({ withGridActive: true, withListWrap: true });
        expect(new One115HostAdapter(document, createWindowStub()).detectViewMode()).toBe("grid-or-unsupported");

        // Step 1: .file-grid-item / .list-thumb / [data-view="grid"]
        document.body.innerHTML = buildModernSpaHtml({ withGridItems: true, withListWrap: true });
        expect(new One115HostAdapter(document, createWindowStub()).detectViewMode()).toBe("grid-or-unsupported");

        document.body.innerHTML = `<div class="list-thumb"></div><ul id="js_data_list"><li rel="item"></li></ul>`;
        expect(new One115HostAdapter(document, createWindowStub()).detectViewMode()).toBe("grid-or-unsupported");

        // Step 1: narrow viewport (< 768px) or touch/coarse pointer
        document.body.innerHTML = buildModernSpaHtml({ withListWrap: true });
        expect(new One115HostAdapter(document, createWindowStub(undefined, { innerWidth: 767 })).detectViewMode()).toBe("grid-or-unsupported");
        expect(new One115HostAdapter(document, createWindowStub(undefined, { innerWidth: 1280, coarse: true })).detectViewMode()).toBe("grid-or-unsupported");

        // Step 2: /storage/clouddownload route
        document.body.innerHTML = `<div>cloud download page</div>`;
        expect(new One115HostAdapter(document, createWindowStub("https://115.com/storage/clouddownload")).detectViewMode()).toBe("cloud-download");

        // Step 3: modern list container
        document.body.innerHTML = buildModernSpaHtml({ withListWrap: true });
        const modernAdapter = new One115HostAdapter(document, createWindowStub("https://115.com/storage/allfiles?cid=0&mode=wangpan"));
        expect(modernAdapter.detectViewMode()).toBe("modern-list");
        expect(modernAdapter.isDesktopListActive()).toBe(true);

        // Step 4: classic L2 container works when .file-list-wrap is absent
        document.body.innerHTML = buildClassicHtml();
        const classicAdapter = new One115HostAdapter(document, createWindowStub("https://115.com/?cid=0&offset=0&mode=wangpan"));
        expect(classicAdapter.detectViewMode()).toBe("classic-list");
        expect(classicAdapter.isDesktopListActive()).toBe(true);

        // Step 5: neither modern nor classic container present
        document.body.innerHTML = `<div class="empty-shell"></div>`;
        expect(new One115HostAdapter(document, createWindowStub()).detectViewMode()).toBe("grid-or-unsupported");
    });

    it("validates getCurrentCid as digits only and defaults to '0'", () => {
        expect(new One115HostAdapter(document, createWindowStub("https://115.com/storage/allfiles?cid=9876543210&mode=wangpan")).getCurrentCid()).toBe("9876543210");
        expect(new One115HostAdapter(document, createWindowStub("https://115.com/storage/allfiles?cid=abc123")).getCurrentCid()).toBe("0");
        expect(new One115HostAdapter(document, createWindowStub("https://115.com/storage/allfiles")).getCurrentCid()).toBe("0");
    });

    it("lists modern SPA rows without double-scanning nested .file-list-item and distinguishes folders from files", () => {
        document.body.innerHTML = buildModernSpaHtml({
            rows: [
                { fileId: "100001", folderCid: "100001", name: "三上悠亚", isFolder: true, selected: false },
                { fileId: "200002", name: "SSIS-001.mp4", isFolder: false, selected: true },
            ],
        });
        expect(document.querySelectorAll(".file-list-item")).toHaveLength(4);

        const adapter = new One115HostAdapter(document, createWindowStub("https://115.com/storage/allfiles?cid=555&mode=wangpan"));
        const rows = adapter.listVisibleRows();
        expect(rows).toHaveLength(2);

        const [folderRow, fileRow] = rows;
        expect(folderRow.isFolder).toBe(true);
        expect(folderRow.fileId).toBe("100001");
        expect(folderRow.folderCid).toBe("100001");
        expect(folderRow.name).toBe("三上悠亚");
        expect(folderRow.parentFolderId).toBe("555");
        expect(folderRow.selected).toBe(false);
        expect(folderRow.iconSlotEl?.classList.contains("w-10")).toBe(true);
        expect("pickCode" in folderRow).toBe(false);

        expect(fileRow.isFolder).toBe(false);
        expect(fileRow.fileId).toBe("200002");
        expect(fileRow.folderCid).toBe("");
        expect(fileRow.name).toBe("SSIS-001.mp4");
        expect(fileRow.ext).toBe("mp4");
        expect(fileRow.selected).toBe(true);
        expect(fileRow.hoverOpsEl?.classList.contains("hidden")).toBe(true);
        expect(adapter.getSelectedRows()).toHaveLength(1);
        expect(adapter.getSelectedRows()[0].fileId).toBe("200002");
    });

    it("supports classic L2 list rows, context row memory, mounting and DOM mutations", () => {
        document.body.innerHTML = buildClassicHtml();
        const adapter = new One115HostAdapter(document, createWindowStub("https://115.com/?cid=888"));
        const rows = adapter.listVisibleRows();
        expect(rows).toHaveLength(2);
        expect(rows[0].isFolder).toBe(false);
        expect(rows[0].fileId).toBe("3001");
        expect(rows[1].isFolder).toBe(true);
        expect(rows[1].folderCid).toBe("4002");

        adapter.rememberContextRow(rows[0].nameEl);
        expect(adapter.getContextRows().map((r) => r.fileId)).toEqual(["3001"]);

        const btn = document.createElement("button");
        btn.textContent = "JHS";
        const cleanupTop = adapter.mountTopBarEntry(btn);
        expect(document.querySelector("#js_top_panel_box .left-tvf")?.contains(btn)).toBe(true);
        cleanupTop();
        expect(document.body.contains(btn)).toBe(false);

        const floatMenu = document.querySelector("#js_float_content");
        expect(adapter.findContextMenuRoot(floatMenu)).toBe(floatMenu);
    });

    it("mounts top bar entry in modern toolbar avoiding multi-select overlay", () => {
        document.body.innerHTML = buildModernSpaHtml({ rows: [] });
        const adapter = new One115HostAdapter(document, createWindowStub());
        const btn = document.createElement("button");
        btn.id = "jhs-entry";
        const cleanup = adapter.mountTopBarEntry(btn);

        const overlay = document.querySelector("[data-multi-select-overlay]");
        const leftGroup = document.querySelector("[data-test-toolbar-left]");
        expect(overlay?.contains(btn)).toBe(false);
        expect(leftGroup?.contains(btn)).toBe(true);
        cleanup();
        expect(document.getElementById("jhs-entry")).toBeNull();
    });

    it("mounts top bar entry in the horizontal button group when upload trigger is wrapped in a relative container", () => {
        document.body.innerHTML = `
            <div data-netdisk-toolbar="true" class="flex items-center justify-between w-full pl-6 pr-5">
                <div class="flex items-center space-x-2.5" data-test-toolbar-left="true">
                    <div class="relative" data-test-upload-wrapper="true">
                        <input type="file" class="hidden" multiple>
                        <button data-netdisk-upload-trigger="true" type="button">上传</button>
                        <input type="file" class="hidden" accept=".torrent">
                    </div>
                    <div class="relative" data-test-create-wrapper="true">
                        <button type="button">+ 新建</button>
                    </div>
                </div>
                <div class="flex items-center space-x-2.5" data-test-toolbar-right="true">
                    <button data-netdisk-view="list" type="button"></button>
                </div>
            </div>
        `;
        const adapter = new One115HostAdapter(document, createWindowStub());
        const btn = document.createElement("button");
        btn.id = "jhs-nested-entry";
        const cleanup = adapter.mountTopBarEntry(btn);

        const leftGroup = document.querySelector("[data-test-toolbar-left]");
        const uploadWrapper = document.querySelector("[data-test-upload-wrapper]");
        expect(btn.parentElement).toBe(leftGroup);
        expect(leftGroup?.contains(btn)).toBe(true);
        expect(uploadWrapper?.contains(btn)).toBe(false);
        expect(btn.closest(".relative")).toBeNull();
        cleanup();
        expect(document.getElementById("jhs-nested-entry")).toBeNull();
    });

    it("mounts top bar entry directly on toolbar when upload trigger is a direct child alongside other divs", () => {
        document.body.innerHTML = `
            <div data-netdisk-toolbar="true">
                <button data-netdisk-upload-trigger="true" type="button">上传</button>
                <div data-test-sibling-div="true"><span>其他控件</span></div>
            </div>
        `;
        const adapter = new One115HostAdapter(document, createWindowStub());
        const btn = document.createElement("button");
        btn.id = "jhs-direct-entry";
        const cleanup = adapter.mountTopBarEntry(btn);

        const toolbar = document.querySelector('[data-netdisk-toolbar="true"]');
        const siblingDiv = document.querySelector("[data-test-sibling-div]");
        expect(btn.parentElement).toBe(toolbar);
        expect(siblingDiv?.contains(btn)).toBe(false);
        cleanup();
        expect(document.getElementById("jhs-direct-entry")).toBeNull();
    });

    it("distinguishes context menu button[data-menu-action] from hover bar div[data-menu-action]", () => {
        document.body.innerHTML = buildModernSpaHtml({
            rows: [{ fileId: "200002", name: "SSIS-001.mp4", isFolder: false }],
        });
        const adapter = new One115HostAdapter(document, createWindowStub());
        const hoverBar = document.querySelector(".hidden");
        expect(adapter.findContextMenuRoot(hoverBar)).toBeNull();

        const menu = document.createElement("div");
        menu.className = "fixed bg-white rounded-lg shadow-xl border border-gray-200 py-2";
        const actionBtn = document.createElement("button");
        actionBtn.setAttribute("data-menu-action", "open");
        actionBtn.textContent = "打开";
        menu.append(actionBtn);
        document.body.append(menu);

        expect(adapter.findContextMenuRoot(menu)).toBe(menu);

        const onSelect = vi.fn();
        const cleanup = adapter.injectContextMenuItems({
            menuRoot: menu,
            items: [{ id: "rename", label: "规范改名 <script>alert(1)</script>" }],
            onSelect,
        });
        const injectedBtn = menu.querySelector('button[data-jhs-menu-id="rename"]');
        expect(injectedBtn).not.toBeNull();
        expect(injectedBtn?.textContent).toBe("规范改名 <script>alert(1)</script>");
        expect(menu.querySelector("script")).toBeNull();
        injectedBtn?.click();
        expect(onSelect).toHaveBeenCalledTimes(1);
        cleanup();
        expect(menu.querySelector("[data-jhs-context-menu]")).toBeNull();
    });

    it("inserts and cleans up info card, avatar, inline PotPlayer button and updates display name", () => {
        document.body.innerHTML = buildModernSpaHtml({
            rows: [{ fileId: "100001", folderCid: "100001", name: "旧名称.mp4", isFolder: false }],
        });
        const adapter = new One115HostAdapter(document, createWindowStub());
        const [row] = adapter.listVisibleRows();

        const card = document.createElement("div");
        card.textContent = "info";
        const cleanCard = adapter.insertRowInfoCard(row, card);
        expect(row.rowEl.querySelector("[data-jhs-115-info-card]")).toBe(card);
        cleanCard();
        expect(row.rowEl.querySelector("[data-jhs-115-info-card]")).toBeNull();

        const origImg = row.iconSlotEl.querySelector("img");
        const avatar = document.createElement("img");
        avatar.src = "blob:test-avatar";
        const cleanAvatar = adapter.insertRowAvatar(row, avatar);
        expect(row.iconSlotEl.querySelector("[data-jhs-115-avatar]")).toBe(avatar);
        expect(origImg.hidden).toBe(true);
        cleanAvatar();
        expect(origImg.hidden).toBe(false);
        expect(row.iconSlotEl.querySelector("[data-jhs-115-avatar]")).toBeNull();

        const playBtn = document.createElement("button");
        playBtn.textContent = "PotPlayer";
        const cleanPlay = adapter.insertInlinePotPlayer(row, playBtn);
        const innerOpsBar = row.hoverOpsEl.querySelector("div.flex.items-center.bg-white");
        expect(innerOpsBar).not.toBeNull();
        expect(innerOpsBar.firstElementChild).toBe(playBtn);
        expect(playBtn.getAttribute("data-jhs-potplayer-host")).toBe("inner");
        cleanPlay();
        expect(row.rowEl.querySelector("[data-jhs-115-potplayer]")).toBeNull();

        adapter.updateRowDisplayName(row, "新名称.mp4");
        expect(row.nameEl.getAttribute("title")).toBe("新名称.mp4");
        expect(row.nameEl.querySelector("span")?.textContent).toBe("新名称.mp4");
    });

    it("falls back to exact 文件夹 text on [data-netdisk-type] when [data-netdisk-folder-cid] is absent", () => {
        document.body.innerHTML = buildModernSpaHtml({
            rows: [
                { fileId: "200001", name: "目录A", isFolder: false },
                { fileId: "200002", name: "目录备份", isFolder: false },
                { fileId: "200003", name: "video.mp4", isFolder: false },
                { fileId: "200004", name: "真实带属性目录", folderCid: "900004", isFolder: true },
            ],
        });
        const typeNodes = document.querySelectorAll("[data-netdisk-type]");
        typeNodes[0].textContent = "  文件夹  ";
        typeNodes[1].textContent = "文件夹备份";
        typeNodes[2].textContent = "MP4";

        const adapter = new One115HostAdapter(document, createWindowStub());
        const rows = adapter.listVisibleRows();
        expect(rows[0].isFolder).toBe(true);
        expect(rows[0].ext).toBe("");
        expect(rows[1].isFolder).toBe(false);
        expect(rows[2].isFolder).toBe(false);
        expect(rows[2].ext).toBe("mp4");
        expect(rows[3].isFolder).toBe(true);
        expect(rows[3].folderCid).toBe("900004");
    });

    it("falls back to outer hoverOpsEl or nameLineEl with data-jhs-potplayer-host=outer when inner bar is missing", () => {
        document.body.innerHTML = buildModernSpaHtml({
            rows: [
                { fileId: "300001", name: "无内层操作条.mp4", isFolder: false },
                { fileId: "300002", name: "无悬浮操作条.mp4", isFolder: false },
            ],
        });
        const adapter = new One115HostAdapter(document, createWindowStub());
        const [rowWithoutInner, rowWithoutHover] = adapter.listVisibleRows();

        const innerBar = rowWithoutInner.hoverOpsEl.querySelector("div.flex.items-center.bg-white");
        innerBar.remove();
        const btnOuterHover = document.createElement("button");
        btnOuterHover.textContent = "PotPlayer";
        const cleanOuterHover = adapter.insertInlinePotPlayer(rowWithoutInner, btnOuterHover);
        expect(rowWithoutInner.hoverOpsEl.firstElementChild).toBe(btnOuterHover);
        expect(btnOuterHover.getAttribute("data-jhs-potplayer-host")).toBe("outer");
        cleanOuterHover();
        expect(rowWithoutInner.rowEl.querySelector("[data-jhs-115-potplayer]")).toBeNull();

        rowWithoutHover.hoverOpsEl.remove();
        const [reloadedRowWithoutHover] = adapter.listVisibleRows().slice(1);
        expect(reloadedRowWithoutHover.hoverOpsEl).toBeNull();
        const btnOuterName = document.createElement("button");
        btnOuterName.textContent = "PotPlayer";
        const cleanOuterName = adapter.insertInlinePotPlayer(reloadedRowWithoutHover, btnOuterName);
        expect(reloadedRowWithoutHover.nameLineEl.lastElementChild).toBe(btnOuterName);
        expect(btnOuterName.getAttribute("data-jhs-potplayer-host")).toBe("outer");
        cleanOuterName();
        expect(reloadedRowWithoutHover.rowEl.querySelector("[data-jhs-115-potplayer]")).toBeNull();
    });

    it("resolves pickCode across pages, maps folderId when fileId is empty, supports abort and scan-limit fallback", async () => {
        const win = createWindowStub("https://115.com/storage/allfiles?cid=777&mode=wangpan");
        const adapter = new One115HostAdapter(document, win);

        // Page 0 has a folder with normalized empty fileId and folderId set; page 1 has target file.
        const listDirectory = vi.fn(async (_provider, _cid, { offset }) => {
            if (offset === 0) {
                return {
                    items: [{ fileId: "", folderId: "folder-99", pickCode: "pc-folder-99", name: "某演员", isFolder: true }],
                    nextOffset: 100,
                    hasMore: true,
                    total: 200,
                };
            }
            return {
                items: [{ fileId: "file-200", folderId: "777", pickCode: "pc-file-200", name: "SSIS-200.mp4", isFolder: false }],
                nextOffset: 200,
                hasMore: false,
                total: 200,
            };
        });
        const scope = new LifecycleScope("pickcode-test");

        const fileRes = await adapter.resolveRowPickCode({ fileId: "file-200", folderCid: "", isFolder: false }, { offline: { listDirectory }, scope });
        expect(fileRes).toEqual({ ok: true, pickCode: "pc-file-200" });
        expect(listDirectory).toHaveBeenCalledTimes(2);

        // Subsequent lookup hits in-memory Map without extra API calls, including folder mapped by folderId.
        const folderRes = await adapter.resolveRowPickCode({ fileId: "folder-99", folderCid: "folder-99", isFolder: true }, { offline: { listDirectory }, scope });
        expect(folderRes).toEqual({ ok: true, pickCode: "pc-folder-99" });
        expect(listDirectory).toHaveBeenCalledTimes(2);

        // Exceeding MAX_PICKCODE_SCAN_PAGES returns the exact Chinese fallback message.
        win.location.href = "https://115.com/storage/allfiles?cid=888&mode=wangpan";
        const bigDir = vi.fn(async (_provider, _cid, { offset }) => ({
            items: [{ fileId: `f-${offset}`, folderId: "888", pickCode: `pc-${offset}`, name: "x.mp4", isFolder: false }],
            nextOffset: offset + 100,
            hasMore: true,
            total: 5000,
        }));
        const limited = await adapter.resolveRowPickCode({ fileId: "missing-file", isFolder: false }, { offline: { listDirectory: bigDir }, scope });
        expect(bigDir).toHaveBeenCalledTimes(MAX_PICKCODE_SCAN_PAGES);
        expect(limited).toEqual({
            ok: false,
            reason: "scan-limit-exceeded",
            message: "当前目录条目较多，未在前 10 页定位到该文件，已回退官方网页播放",
        });

        // Respects aborted scope signal.
        const abortedScope = new LifecycleScope("aborted-test");
        abortedScope.dispose();
        const neverCalled = vi.fn();
        win.location.href = "https://115.com/storage/allfiles?cid=999&mode=wangpan";
        const abortRes = await adapter.resolveRowPickCode({ fileId: "any", isFolder: false }, { offline: { listDirectory: neverCalled }, scope: abortedScope });
        expect(abortRes.ok).toBe(false);
        expect(abortRes.reason).toBe("aborted");
        expect(neverCalled).not.toHaveBeenCalled();
    });

    it("observes grid <-> list bidirectional switch and spa-top <-> shell-top frame role changes", async () => {
        document.body.innerHTML = buildModernSpaHtml({
            rows: [{ fileId: "1", name: "a.mp4", isFolder: false }],
        });
        const win = createWindowStub("https://115.com/storage/allfiles?cid=0&mode=wangpan");
        Object.defineProperty(win, "top", { value: win, configurable: true });
        Object.defineProperty(win, "frameElement", { value: null, configurable: true });

        const adapter = new One115HostAdapter(document, win);
        const scope = new LifecycleScope("observe-test");
        const viewEvents = [];
        const roleEvents = [];
        adapter.observeViewAndRows((evt) => viewEvents.push(evt), scope);
        adapter.observeFrameRoleChange((evt) => roleEvents.push(evt), scope);

        // Switch to grid: removes list wrap and renders grid item.
        document.body.innerHTML = buildModernSpaHtml({ withGridActive: true, withListWrap: false, withGridItems: true });
        await flushMicrotasks();
        expect(viewEvents.at(-1)?.mode).toBe("grid-or-unsupported");

        // Switch back to list: should trigger remount event.
        document.body.innerHTML = buildModernSpaHtml({ withGridActive: false, withListWrap: true, rows: [{ fileId: "2", name: "b.mp4", isFolder: false }] });
        await flushMicrotasks();
        expect(viewEvents.at(-1)?.mode).toBe("modern-list");

        // Dynamic spa-top -> shell-top -> spa-top.
        const iframe = document.createElement("iframe");
        iframe.setAttribute("rel", "wangpan");
        document.body.append(iframe);
        await flushMicrotasks();
        expect(roleEvents.at(-1)).toEqual({ previousRole: "spa-top", role: "shell-top" });

        iframe.remove();
        await flushMicrotasks();
        expect(roleEvents.at(-1)).toEqual({ previousRole: "shell-top", role: "spa-top" });

        scope.dispose();
    });

    it("does not cache pickCode when scope aborts during an in-flight listDirectory call", async () => {
        const win = createWindowStub("https://115.com/storage/allfiles?cid=1024&mode=wangpan");
        const adapter = new One115HostAdapter(document, win);
        const inflightScope = new LifecycleScope("inflight-abort-test");

        let resolvePage;
        const listDirectory = vi.fn(() => new Promise((resolve) => {
            resolvePage = resolve;
        }));

        const pending = adapter.resolveRowPickCode(
            { fileId: "target-1", isFolder: false },
            { offline: { listDirectory }, scope: inflightScope },
        );
        inflightScope.dispose();
        resolvePage({
            items: [{ fileId: "target-1", folderId: "1024", pickCode: "pc-target-1", name: "a.mp4", isFolder: false }],
            nextOffset: 100,
            hasMore: false,
            total: 1,
        });

        const aborted = await pending;
        expect(aborted).toEqual({ ok: false, reason: "aborted", message: "已取消定位" });

        // Confirm the aborted response did not pollute the in-memory cache.
        const freshScope = new LifecycleScope("fresh-after-abort");
        const retryList = vi.fn(async () => ({
            items: [{ fileId: "target-1", folderId: "1024", pickCode: "pc-target-1", name: "a.mp4", isFolder: false }],
            nextOffset: 100,
            hasMore: false,
            total: 1,
        }));
        const retried = await adapter.resolveRowPickCode(
            { fileId: "target-1", isFolder: false },
            { offline: { listDirectory: retryList }, scope: freshScope },
        );
        expect(retried).toEqual({ ok: true, pickCode: "pc-target-1" });
        expect(retryList).toHaveBeenCalledTimes(1);
    });

    it("observes class-only grid icon toggles without childList mutations", async () => {
        document.body.innerHTML = buildModernSpaHtml({
            rows: [{ fileId: "1", name: "a.mp4", isFolder: false }],
        });
        const win = createWindowStub("https://115.com/storage/allfiles?cid=0&mode=wangpan");
        const adapter = new One115HostAdapter(document, win);
        const scope = new LifecycleScope("class-toggle-test");
        const viewEvents = [];
        adapter.observeViewAndRows((evt) => viewEvents.push(evt), scope);

        const thumbIcon = document.querySelector('button[data-netdisk-view="grid"] i.ifm-thumb');
        thumbIcon.classList.add("blue");
        await flushMicrotasks();
        expect(viewEvents.at(-1)).toMatchObject({ mode: "grid-or-unsupported", modeChanged: true });

        thumbIcon.classList.remove("blue");
        await flushMicrotasks();
        expect(viewEvents.at(-1)).toMatchObject({ mode: "modern-list", modeChanged: true });

        scope.dispose();
    });

    it("mounts top bar entry asynchronously when toolbar appears later and logs miss only once", async () => {
        document.body.innerHTML = "";
        const debug = vi.fn();
        const win = createWindowStub("https://115.com/storage/allfiles?cid=0&mode=wangpan");
        const adapter = new One115HostAdapter(document, win, { logger: { debug } });
        const scope = new LifecycleScope("delayed-topbar-test");
        const btn = document.createElement("button");
        btn.className = "jhs-115-topbar-btn";
        btn.textContent = "JHS";

        adapter.mountTopBarEntry(btn, scope);
        expect(document.querySelectorAll(".jhs-115-topbar-btn")).toHaveLength(0);
        expect(debug).toHaveBeenCalledTimes(1);

        // Unrelated DOM churn while toolbar is still absent must not spam debug logs.
        document.body.append(document.createElement("div"));
        await flushMicrotasks();
        expect(document.querySelectorAll(".jhs-115-topbar-btn")).toHaveLength(0);
        expect(debug).toHaveBeenCalledTimes(1);

        // Modern toolbar arrives later via SPA render.
        document.body.innerHTML = buildModernSpaHtml({ rows: [] });
        await flushMicrotasks();
        const mounted = document.querySelectorAll(".jhs-115-topbar-btn");
        expect(mounted).toHaveLength(1);
        expect(document.querySelector("[data-test-toolbar-left]")?.contains(btn)).toBe(true);

        scope.dispose();
        expect(document.querySelectorAll(".jhs-115-topbar-btn")).toHaveLength(0);
    });

    it("remounts top bar entry without duplicates when modern toolbar is replaced as a whole", async () => {
        document.body.innerHTML = buildModernSpaHtml({ rows: [] });
        const win = createWindowStub("https://115.com/storage/allfiles?cid=0&mode=wangpan");
        const adapter = new One115HostAdapter(document, win);
        const scope = new LifecycleScope("remount-topbar-test");
        const btn = document.createElement("button");
        btn.className = "jhs-115-topbar-btn";

        adapter.mountTopBarEntry(btn, scope);
        expect(document.querySelector("[data-test-toolbar-left]")?.contains(btn)).toBe(true);

        // Replace toolbar subtree completely (simulating React re-render).
        const oldToolbar = document.querySelector('[data-netdisk-toolbar="true"]');
        oldToolbar?.remove();
        expect(btn.isConnected).toBe(false);

        const nextToolbar = document.createElement("div");
        nextToolbar.setAttribute("data-netdisk-toolbar", "true");
        const nextLeft = document.createElement("div");
        nextLeft.setAttribute("data-test-toolbar-left", "next");
        const uploadBtn = document.createElement("button");
        uploadBtn.setAttribute("data-netdisk-upload-trigger", "true");
        nextLeft.append(uploadBtn);
        nextToolbar.append(nextLeft);
        document.body.append(nextToolbar);

        await flushMicrotasks();
        expect(document.querySelectorAll(".jhs-115-topbar-btn")).toHaveLength(1);
        expect(nextLeft.contains(btn)).toBe(true);

        // Also heals on SPA route events (popstate / hashchange) when target exists.
        btn.remove();
        win.dispatchEvent(new Event("popstate"));
        await flushMicrotasks();
        expect(nextLeft.contains(btn)).toBe(true);

        btn.remove();
        win.dispatchEvent(new Event("hashchange"));
        await flushMicrotasks();
        expect(nextLeft.contains(btn)).toBe(true);

        scope.dispose();
    });

    it("falls back to direct child div, viewToggle parent before (list or grid), or toolbar itself", () => {
        document.body.innerHTML = `<div data-netdisk-toolbar="true"><div data-test-fallback-left="true"><span>左侧</span></div><div data-test-fallback-right="true"></div></div>`;
        const win = createWindowStub();
        const adapter = new One115HostAdapter(document, win);
        const btn = document.createElement("button");
        const cleanupDiv = adapter.mountTopBarEntry(btn);
        expect(document.querySelector("[data-test-fallback-left]")?.contains(btn)).toBe(true);
        expect(document.querySelector("[data-test-fallback-right]")?.contains(btn)).toBe(false);
        cleanupDiv();

        document.body.innerHTML = `<div data-netdisk-toolbar="true"><span><button data-netdisk-view="list" type="button">list</button></span></div>`;
        const cleanup1 = adapter.mountTopBarEntry(btn);
        const listToggle = document.querySelector('button[data-netdisk-view="list"]');
        expect(listToggle?.previousElementSibling).toBe(btn);
        cleanup1();

        document.body.innerHTML = `<div data-netdisk-toolbar="true"><span><button data-netdisk-view="grid" type="button">grid</button></span></div>`;
        const cleanupGrid = adapter.mountTopBarEntry(btn);
        const gridToggle = document.querySelector('button[data-netdisk-view="grid"]');
        expect(gridToggle?.previousElementSibling).toBe(btn);
        cleanupGrid();

        document.body.innerHTML = `<div data-netdisk-toolbar="true"></div>`;
        const cleanup2 = adapter.mountTopBarEntry(btn);
        expect(document.querySelector('[data-netdisk-toolbar="true"]')?.firstElementChild).toBe(btn);
        cleanup2();
    });

    it("mounts and remounts top bar entry asynchronously for classic toolbar replacement", async () => {
        document.body.innerHTML = "";
        const win = createWindowStub("https://115.com/?cid=0&offset=0&mode=wangpan");
        const adapter = new One115HostAdapter(document, win);
        const scope = new LifecycleScope("classic-remount-test");
        const btn = document.createElement("button");
        btn.className = "jhs-115-topbar-btn";

        adapter.mountTopBarEntry(btn, scope);
        expect(document.querySelectorAll(".jhs-115-topbar-btn")).toHaveLength(0);

        document.body.innerHTML = buildClassicHtml();
        await flushMicrotasks();
        expect(document.querySelectorAll(".jhs-115-topbar-btn")).toHaveLength(1);
        expect(document.querySelector("#js_top_panel_box .left-tvf")?.contains(btn)).toBe(true);

        const nextClassicPanel = document.createElement("div");
        nextClassicPanel.id = "js_top_panel_box";
        const nextClassicLeft = document.createElement("div");
        nextClassicLeft.className = "left-tvf";
        nextClassicPanel.append(nextClassicLeft);
        document.querySelector("#js_top_panel_box")?.replaceWith(nextClassicPanel);

        await flushMicrotasks();
        expect(document.querySelectorAll(".jhs-115-topbar-btn")).toHaveLength(1);
        expect(nextClassicLeft.contains(btn)).toBe(true);

        scope.dispose();
        expect(document.querySelectorAll(".jhs-115-topbar-btn")).toHaveLength(0);
    });

    it("cleanup is idempotent, disconnects observer once, unbinds route listeners once, and cancels queued remounts", async () => {
        document.body.innerHTML = "";
        const win = createWindowStub();
        const removeSpy = vi.spyOn(win, "removeEventListener");
        const disconnectSpy = vi.spyOn(MutationObserver.prototype, "disconnect");
        const adapter = new One115HostAdapter(document, win);
        const btn = document.createElement("button");
        btn.className = "jhs-115-topbar-btn";

        const cleanup = adapter.mountTopBarEntry(btn);
        // Queue a microtask via both DOM insertion and popstate, then dispose before flushing.
        document.body.innerHTML = buildModernSpaHtml({ rows: [] });
        win.dispatchEvent(new Event("popstate"));
        cleanup();
        cleanup();

        expect(disconnectSpy).toHaveBeenCalledTimes(1);
        expect(removeSpy).toHaveBeenCalledTimes(2);
        expect(removeSpy).toHaveBeenCalledWith("popstate", expect.any(Function));
        expect(removeSpy).toHaveBeenCalledWith("hashchange", expect.any(Function));

        await flushMicrotasks();
        expect(document.querySelectorAll(".jhs-115-topbar-btn")).toHaveLength(0);

        win.dispatchEvent(new Event("hashchange"));
        await flushMicrotasks();
        expect(document.querySelectorAll(".jhs-115-topbar-btn")).toHaveLength(0);
    });

    it("throws AbortError without mounting, observing, or listening when scope is already disposed", async () => {
        document.body.innerHTML = buildModernSpaHtml({ rows: [] });
        const win = createWindowStub();
        const addSpy = vi.spyOn(win, "addEventListener");
        const observeSpy = vi.spyOn(MutationObserver.prototype, "observe");
        const adapter = new One115HostAdapter(document, win);
        const disposedScope = new LifecycleScope("pre-disposed");
        disposedScope.dispose();
        const btn = document.createElement("button");
        btn.className = "jhs-115-topbar-btn";

        expect(() => adapter.mountTopBarEntry(btn, disposedScope)).toThrowError(
            expect.objectContaining({ name: "AbortError", message: expect.stringMatching(/disposed/) }),
        );
        expect(btn.isConnected).toBe(false);
        expect(document.querySelectorAll(".jhs-115-topbar-btn")).toHaveLength(0);
        expect(observeSpy).not.toHaveBeenCalled();
        expect(addSpy).not.toHaveBeenCalled();

        await flushMicrotasks();
        expect(document.querySelectorAll(".jhs-115-topbar-btn")).toHaveLength(0);
    });

    it("rolls back DOM, observer, and listeners if scope.addCleanup throws", () => {
        document.body.innerHTML = buildModernSpaHtml({ rows: [] });
        const win = createWindowStub();
        const removeSpy = vi.spyOn(win, "removeEventListener");
        const disconnectSpy = vi.spyOn(MutationObserver.prototype, "disconnect");
        const adapter = new One115HostAdapter(document, win);
        const failingScope = /** @type {any} */ ({
            addCleanup() {
                throw new Error("addCleanup failed");
            },
        });
        const btn = document.createElement("button");
        btn.className = "jhs-115-topbar-btn";

        expect(() => adapter.mountTopBarEntry(btn, failingScope)).toThrow("addCleanup failed");
        expect(btn.isConnected).toBe(false);
        expect(disconnectSpy).toHaveBeenCalledTimes(1);
        expect(removeSpy).toHaveBeenCalledWith("popstate", expect.any(Function));
        expect(removeSpy).toHaveBeenCalledWith("hashchange", expect.any(Function));
    });
});
