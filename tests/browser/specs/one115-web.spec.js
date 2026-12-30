import { test, expect } from "@playwright/test";
import { injectUserscriptRuntime } from "../harness/runtime.js";
import { injectRealLayer } from "../harness/real-layer.js";
import { ONE115_FOLDER_PICKER_STYLES } from "../../../src/ui/detail/one115-folder-picker.js";
import { formatRateLimitNotice } from "../../../src/features/one115-web/info-card-controller.js";
import { ONE115_WEB_SMART_ARCHIVE_STYLES } from "../../../src/features/one115-web/smart-actor-archive-dialog.js";

test.beforeEach(({}, info) => {
    test.skip(!["desktop-wide", "mobile"].includes(info.project.name), "desktop-wide and mobile cover 115.com web enhancements");
});

const ONE115_URL = "https://115.com/storage/allfiles?cid=0&mode=wangpan";
const SETTINGS_KEY = "jhs_one115_web_settings_v1";
const PUBLIC_META_CACHE_KEY = "jhs_one15_public_meta_cache_v1";
const COVER_URL = "https://pics.jhs-fixture.example/abc-123-cover.png";
const STILL_URL = "https://pics.jhs-fixture.example/abc-123-still-1.png";
const SAMPLE_CODE = "ABC-123";
const HOST_RESET_CSS = String.raw`button:not(#\#):not(#\#):not(#\#) { cursor: pointer; background-color: #0000; border: none; padding: 0; }`;

// Valid 2x2 opaque PNG bytes (decodable in real Chrome with naturalWidth > 0).
const TINY_PNG_BASE64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR4nGP4z8DAwMDAxMDAwMDAAQABAwEB3mJ0UQAAAABJRU5ErkJggg==";

function buildModern115Html() {
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>115生活 - 全部文件</title>
<style>
  ${HOST_RESET_CSS}
  body { margin: 0; font-family: system-ui, sans-serif; }
  .hidden { display: none; }
  .relative { position: relative; }
  .flex { display: flex; }
  .items-center { align-items: center; }
  .justify-between { justify-content: space-between; }
  .space-x-2\.5 > :not([hidden]) ~ :not([hidden]) { margin-left: 10px; }
  .file-list-wrap { display: block; width: 100%; }
  .file-list-item { box-sizing: border-box; }
  [data-netdisk-list-row="true"] { display: flex; align-items: center; gap: 8px; padding: 8px 16px; min-height: 44px; }
  [data-netdisk-toolbar="true"] { display: flex; align-items: center; justify-content: space-between; width: 100%; padding: 8px 16px; box-sizing: border-box; }
  .toolbar-group { display: flex; align-items: center; gap: 8px; }
  [data-netdisk-toolbar="true"] .relative > button:not(#n1):not(#n2):not(#n3) { box-sizing: border-box; display: inline-flex; align-items: center; height: 32px; padding: 0 12px; }
  [data-jhs-mock-context-menu="true"] button[data-menu-action]:not(#m1):not(#m2):not(#m3) { box-sizing: border-box; display: flex; align-items: center; gap: 12px; width: 100%; min-height: 28px; padding: 6px 12px; font-family: system-ui, sans-serif; font-size: 13px; text-align: left; white-space: nowrap; }
  [data-jhs-mock-context-menu="true"] button[data-menu-action] svg { flex: none; width: 16px; height: 16px; }
</style>
</head>
<body>
<div id="app">
  <div class="toolbar-shell" style="position:relative;">
    <div class="absolute top-0 left-0 right-0 bg-white z-10 hidden" data-multiselect-overlay="true"></div>
    <div data-netdisk-toolbar="true" class="flex items-center justify-between w-full pl-6 pr-5">
      <div class="toolbar-group flex items-center space-x-2.5">
        <div class="relative">
          <button type="button" data-netdisk-upload-trigger="true">上传</button>
        </div>
        <div class="relative">
          <button type="button">+ 新建</button>
        </div>
      </div>
      <div class="toolbar-group flex items-center space-x-2.5">
        <button type="button" data-netdisk-view="list" class="bg-[#EEF0FF]"><i class="icon-file-model ifm-list blue"></i></button>
        <button type="button" data-netdisk-view="grid"><i class="icon-file-model ifm-thumb"></i></button>
        <button type="button" class="netdisk-pane-layout-trigger">分栏</button>
      </div>
    </div>
  </div>
  <div data-netdisk-breadcrumb="true">
    <div data-netdisk-shortcuts="true"></div>
    <nav><span>全部文件</span></nav>
  </div>
  <div data-netdisk-keyboard="true" class="flex-1 min-h-0 overflow-y-auto" id="netdisk-view-host">
    <div class="file-list-wrap" data-netdisk-keyboard="true" data-netdisk-list-selectable="true">
      <div class="file-list-item" data-file-id="9000000000000000001" data-index="0">
        <div class="group relative cursor-pointer transition-colors file-list-item">
          <div data-netdisk-list-row="true" class="flex items-center">
            <div class="drag-handle"></div>
            <label class="checkbox-area sel-label"><input type="checkbox" /></label>
            <div class="flex-shrink-0 w-10"><img class="w-8 h-8 object-contain" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32'/%3E" alt="" /></div>
            <div class="flex-1 min-w-0 px-4 pl-2">
              <div class="flex flex-col justify-center">
                <div data-netdisk-name-line="true">
                  <div class="file-name-responsive" title="ABC-123.mp4"><span>ABC-123.mp4</span></div>
                </div>
              </div>
            </div>
            <div data-netdisk-size="true">2.1 GB</div>
            <div data-netdisk-type="true">视频</div>
            <div data-netdisk-time="true">2026-12-27</div>
          </div>
          <div class="hidden group-hover:flex absolute left-0 right-0" data-hover-ops="true">
            <div class="flex items-center bg-white">
              <div data-menu-action="download"><button type="button" class="group/operation-button">下载</button></div>
              <div data-menu-action="share"><button type="button" class="group/operation-button">分享</button></div>
              <div data-menu-action="move"><button type="button" class="group/operation-button">移动</button></div>
              <div data-menu-action="rename"><button type="button" class="group/operation-button">重命名</button></div>
              <div data-menu-action="top"><button type="button" class="group/operation-button">置顶</button></div>
              <div data-menu-action="star"><button type="button" class="group/operation-button">星标</button></div>
              <div data-menu-action="delete"><button type="button" class="group/operation-button">删除</button></div>
            </div>
          </div>
        </div>
      </div>
      <div class="file-list-item" data-file-id="9000000000000000002" data-index="1">
        <div class="group relative cursor-pointer transition-colors file-list-item" data-netdisk-folder-cid="9000000000000000002">
          <div data-netdisk-list-row="true" class="flex items-center">
            <div class="drag-handle"></div>
            <label class="checkbox-area sel-label"><input type="checkbox" /></label>
            <div class="flex-shrink-0 w-10"><img class="w-8 h-8 object-contain" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32'/%3E" alt="" /></div>
            <div class="flex-1 min-w-0 px-4 pl-2">
              <div class="flex flex-col justify-center">
                <div data-netdisk-name-line="true">
                  <div class="file-name-responsive" title="三上悠亚"><span>三上悠亚</span></div>
                </div>
              </div>
            </div>
            <div data-netdisk-size="true">-</div>
            <div data-netdisk-type="true">文件夹</div>
            <div data-netdisk-time="true">2026-12-27</div>
          </div>
          <div class="hidden group-hover:flex absolute left-0 right-0" data-hover-ops="true">
            <div class="flex items-center bg-white">
              <div data-menu-action="move"><button type="button" class="group/operation-button">移动</button></div>
              <div data-menu-action="rename"><button type="button" class="group/operation-button">重命名</button></div>
              <div data-menu-action="delete"><button type="button" class="group/operation-button">删除</button></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</div>
</body>
</html>`;
}

function buildSettingsBridgeSeed(writableOverrides = {}, projectionOverrides = {}) {
    return {
        version: 1,
        epoch: 0,
        seq: 1,
        writerId: "main-site-seed",
        updatedAt: 1735257600000,
        writable: {
            oneOneFiveWebInfoMode: "off",
            oneOneFiveWebInfoTarget: "all",
            oneOneFiveWebCoverWidth: 180,
            oneOneFiveWebStillsWidth: 160,
            enable115WebActressAvatar: false,
            enable115WebCoverHover: false,
            enable115WebContextMenu: false,
            enable115WebMenuMove: false,
            enable115WebMenuOrganize: false,
            enable115WebMenuSmartActor: false,
            enable115WebMenuRename: false,
            enable115WebMenuSubtitle: false,
            enable115WebMenuCover: false,
            enable115WebMenuJump: false,
            enable115WebMenuActions: false,
            enable115WebMoveTouchFolder: false,
            oneOneFiveOrgTargetDir: "",
            enable115OrgActorDetect: false,
            enable115OrgKeepCode: false,
            oneOneFiveOrgOrder: "code,actor,original",
            ...writableOverrides,
        },
        projection: {
            themeMode: "light",
            oneOneFiveRenameTemplate: "${code}-clean${suffix}",
            oneOneFiveOfflineMinSizeMb: 0,
            oneOneFiveSubtitleLangSuffix: ".zh",
            oneOneFivePlayerMode: "potplayer",
            enable115ActorMergeFolder: false,
            oneOneFiveActorFolderRoot: "/演员库",
            oneOneFiveActorAliases: "",
            enableSubtitle115Upload: false,
            ...projectionOverrides,
        },
    };
}

function buildPublicMetaCacheSeed() {
    return {
        version: 1,
        entries: {
            [SAMPLE_CODE]: {
                miss: false,
                source: "javbus",
                updatedAt: Date.now(),
                lastAccessAt: Date.now(),
                meta: {
                    code: SAMPLE_CODE,
                    title: "现代列表测试作品",
                    titleZh: "现代列表测试作品中文名",
                    coverUrl: COVER_URL,
                    date: "2026-12-27",
                    duration: "120 分钟",
                    director: "测试导演",
                    maker: "测试片商",
                    series: "测试系列",
                    actors: ["三上悠亚"],
                    tags: ["单体作品", "高清"],
                    sampleImages: [
                        { thumb: STILL_URL, url: STILL_URL },
                    ],
                },
            },
        },
    };
}

async function boot115Page(page, context, { settingsSeed = null, cacheSeed = null, realFeedback = false, initialHtml = null, translateText = null, rateLimitMeta = null, failCoverUrls = [], mock115Api = false, mock115Directories = null } = {}) {
    const pageErrors = [];
    const consoleErrors = [];
    const abortedUrls = new Set();
    page.on("pageerror", (error) => pageErrors.push(error.stack || error.message));
    page.on("console", (message) => {
        if (message.type() !== "error") return;
        const text = message.text();
        const locUrl = message.location()?.url || "";
        const isExpectedFixtureAbort =
            text.includes("ERR_BLOCKED_BY_CLIENT")
            && Boolean(locUrl)
            && abortedUrls.has(locUrl);
        if (!isExpectedFixtureAbort) {
            consoleErrors.push(locUrl ? `${text} (${locUrl})` : text);
        }
    });

    await context.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.isNavigationRequest() && url.hostname === "115.com") {
            return route.fulfill({
                status: 200,
                contentType: "text/html; charset=utf-8",
                body: initialHtml ?? buildModern115Html(),
            });
        }
        if (url.hostname === "pics.jhs-fixture.example" && !failCoverUrls.includes(request.url())) {
            return route.fulfill({
                status: 200,
                contentType: "image/png",
                body: Buffer.from(TINY_PNG_BASE64, "base64"),
            });
        }
        abortedUrls.add(request.url());
        return route.abort("blockedbyclient");
    });

    await page.goto(ONE115_URL, { waitUntil: "domcontentloaded" });

    await injectUserscriptRuntime(page, {
        realFeedback,
        preserveStorage: true,
        beforeUserscriptInjection: async (targetPage) => {
            await injectRealLayer(targetPage);
            await targetPage.evaluate(
                ({ settingsKey, settingsSeed, cacheKey, cacheSeed, pngBase64, translateText, rateLimitMeta, failCoverUrls, mock115Api, mock115Directories }) => {
                    const listeners = new Map();
                    let nextListenerId = 1;
                    const mockDirs = mock115Directories ? JSON.parse(JSON.stringify(mock115Directories)) : null;

                    window.__jhs115Test = {
                        gmSetCalls: [],
                        openInTabCalls: [],
                        clipboardWrites: [],
                        imageRequests: [],
                        gmRequests: [],
                        apiCalls: [],
                        emitRemoteGm(key, nextValue) {
                            const storageKey = `__jhs_fixture_gm_${key}`;
                            const rawOld = window.localStorage.getItem(storageKey);
                            const oldValue = rawOld === null ? undefined : JSON.parse(rawOld);
                            if (nextValue === null || nextValue === undefined) {
                                window.localStorage.removeItem(storageKey);
                            } else {
                                window.localStorage.setItem(storageKey, JSON.stringify(nextValue));
                            }
                            for (const entry of listeners.values()) {
                                if (entry.key === key) {
                                    entry.cb(key, oldValue, nextValue, true);
                                }
                            }
                        },
                    };

                    if (settingsSeed !== null) {
                        window.localStorage.setItem(`__jhs_fixture_gm_${settingsKey}`, JSON.stringify(settingsSeed));
                    }
                    if (cacheSeed !== null) {
                        window.localStorage.setItem(`__jhs_fixture_gm_${cacheKey}`, JSON.stringify(cacheSeed));
                    }

                    const origSetValue = window.GM_setValue;
                    window.GM_setValue = (key, value) => {
                        window.__jhs115Test.gmSetCalls.push({ key, value, at: Date.now() });
                        return origSetValue(key, value);
                    };

                    window.GM_addValueChangeListener = (key, cb) => {
                        const id = nextListenerId++;
                        listeners.set(id, { key, cb });
                        return id;
                    };
                    window.GM_removeValueChangeListener = (id) => {
                        listeners.delete(id);
                    };

                    window.GM_openInTab = (url, opts) => {
                        window.__jhs115Test.openInTabCalls.push({ url, opts });
                        return { close() {} };
                    };

                    window.GM_setClipboard = (text) => {
                        window.__jhs115Test.clipboardWrites.push(String(text));
                    };

                    const binary = atob(pngBase64);
                    const pngBytes = new Uint8Array(binary.length);
                    for (let i = 0; i < binary.length; i += 1) pngBytes[i] = binary.charCodeAt(i);

                    const previousGmXhr = window.GM_xmlhttpRequest;
                    window.GM_xmlhttpRequest = (options) => {
                        const rawUrl = String(options.url || "");
                        window.__jhs115Test.gmRequests.push({
                            url: rawUrl,
                            method: options.method || "GET",
                            responseType: options.responseType || "text",
                            anonymous: Boolean(options.anonymous),
                            headers: options.headers || null,
                        });
                        if (rawUrl.startsWith("https://pics.jhs-fixture.example/")) {
                            window.__jhs115Test.imageRequests.push({ url: rawUrl, responseType: options.responseType });
                            if (failCoverUrls.includes(rawUrl)) {
                                queueMicrotask(() => {
                                    options.onload?.({
                                        status: 403,
                                        finalUrl: rawUrl,
                                        response: new ArrayBuffer(0),
                                        responseHeaders: "content-type: text/html\r\ncontent-length: 0",
                                    });
                                });
                                return { abort() { options.onabort?.(); } };
                            }
                            queueMicrotask(() => {
                                options.onload?.({
                                    status: 200,
                                    finalUrl: rawUrl,
                                    response: pngBytes.buffer.slice(0),
                                    responseHeaders: "content-type: image/png\r\ncontent-length: " + pngBytes.byteLength,
                                });
                            });
                            return { abort() { options.onabort?.(); } };
                        }
                        if (translateText && rawUrl.startsWith("https://translate-pa.googleapis.com/v1/translate")) {
                            const body = JSON.stringify({ translation: translateText });
                            queueMicrotask(() => {
                                options.onload?.({
                                    status: 200,
                                    finalUrl: rawUrl,
                                    responseText: body,
                                    response: options.responseType === "json" ? { translation: translateText } : body,
                                    responseHeaders: "content-type: application/json; charset=utf-8",
                                });
                            });
                            return { abort() { options.onabort?.(); } };
                        }
                        if (rateLimitMeta && (rawUrl.includes("jdforrepam.com") || rawUrl.includes("javdb.com") || rawUrl.includes("javbus.com"))) {
                            const retryHeader = rateLimitMeta.retryAfterSeconds
                                ? `retry-after: ${rateLimitMeta.retryAfterSeconds}\r\n`
                                : "";
                            queueMicrotask(() => {
                                options.onload?.({
                                    status: 429,
                                    finalUrl: rawUrl,
                                    responseText: "Too Many Requests",
                                    response: null,
                                    responseHeaders: `${retryHeader}content-type: text/plain`,
                                });
                            });
                            return { abort() { options.onabort?.(); } };
                        }
                        if (mock115Api) {
                            const reqBody = typeof options.data === "string"
                                ? options.data
                                : (typeof options.body === "string" ? options.body : "");
                            if (rawUrl.includes("webapi.115.com/")) {
                                window.__jhs115Test.apiCalls.push({
                                    url: rawUrl,
                                    method: options.method || "GET",
                                    body: reqBody,
                                });
                            }
                            const replyJson = (data) => {
                                queueMicrotask(() => {
                                    options.onload?.({
                                        status: 200,
                                        finalUrl: rawUrl,
                                        response: data,
                                        responseText: JSON.stringify(data),
                                        responseHeaders: "content-type: application/json",
                                    });
                                });
                                return { abort() { options.onabort?.(); } };
                            };
                            if (rawUrl.includes("ct=offline&ac=space")) {
                                return replyJson({ state: true, sign: "fixture-sign", uid: 123456 });
                            }
                            if (rawUrl.startsWith("https://webapi.115.com/files/getid")) {
                                return replyJson({ state: true, id: "200" });
                            }
                            if (rawUrl.startsWith("https://webapi.115.com/files/search")) {
                                return replyJson({ state: true, count: 0, data: [] });
                            }
                            if (mockDirs && rawUrl.startsWith("https://webapi.115.com/files/move")) {
                                const params = new URLSearchParams(reqBody);
                                const targetPid = params.get("pid") || "0";
                                const moveIds = new Set();
                                for (const [k, v] of params.entries()) {
                                    if (/^fid\[\d+\]$/.test(k) && v) moveIds.add(v);
                                }
                                if (!mockDirs[targetPid]) mockDirs[targetPid] = [];
                                for (const [cid, list] of Object.entries(mockDirs)) {
                                    if (!Array.isArray(list)) continue;
                                    const kept = [];
                                    for (const entry of list) {
                                        const eid = String(entry.fid || entry.cid || "");
                                        if (moveIds.has(eid)) {
                                            mockDirs[targetPid].push({ ...entry, pid: targetPid });
                                        } else {
                                            kept.push(entry);
                                        }
                                    }
                                    mockDirs[cid] = kept;
                                }
                                return replyJson({ state: true });
                            }
                            if (mockDirs && rawUrl.startsWith("https://webapi.115.com/rb/delete")) {
                                const params = new URLSearchParams(reqBody);
                                const delIds = new Set();
                                for (const [k, v] of params.entries()) {
                                    if (/^fid\[\d+\]$/.test(k) && v) delIds.add(v);
                                }
                                for (const [cid, list] of Object.entries(mockDirs)) {
                                    if (!Array.isArray(list)) continue;
                                    mockDirs[cid] = list.filter((entry) => !delIds.has(String(entry.fid || entry.cid || "")));
                                }
                                for (const id of delIds) delete mockDirs[id];
                                return replyJson({ state: true });
                            }
                            if (mockDirs && rawUrl.startsWith("https://webapi.115.com/files/edit")) {
                                const params = new URLSearchParams(reqBody);
                                const fid = params.get("fid") || "";
                                const nextName = params.get("file_name") || "";
                                for (const list of Object.values(mockDirs)) {
                                    if (!Array.isArray(list)) continue;
                                    for (const entry of list) {
                                        if (String(entry.fid || entry.cid || "") === fid) {
                                            entry.n = nextName;
                                        }
                                    }
                                }
                                return replyJson({ state: true });
                            }
                            if (rawUrl.startsWith("https://webapi.115.com/files")) {
                                if (mockDirs) {
                                    const reqUrl = new URL(rawUrl);
                                    const cid = reqUrl.searchParams.get("cid") || "0";
                                    const items = Array.isArray(mockDirs[cid]) ? mockDirs[cid] : [];
                                    return replyJson({
                                        state: true,
                                        count: items.length,
                                        data: items,
                                        path: cid === "0"
                                            ? [{ cid: "0", name: "根目录" }]
                                            : [{ cid: "0", name: "根目录" }, { cid, name: `目录-${cid}` }],
                                    });
                                }
                                return replyJson({
                                    state: true,
                                    count: 0,
                                    data: [],
                                    path: [
                                        { cid: "0", name: "根目录" },
                                        { cid: "200", name: "演员库" },
                                    ],
                                });
                            }
                        }
                        return previousGmXhr?.(options);
                    };
                },
                {
                    settingsKey: SETTINGS_KEY,
                    settingsSeed,
                    cacheKey: PUBLIC_META_CACHE_KEY,
                    cacheSeed,
                    pngBase64: TINY_PNG_BASE64,
                    translateText,
                    rateLimitMeta,
                    failCoverUrls,
                    mock115Api,
                    mock115Directories,
                },
            );
        },
    });

    return {
        assertZeroErrors: () => {
            expect(pageErrors).toEqual([]);
            expect(consoleErrors).toEqual([]);
        },
    };
}

async function openMockContextMenu(page, rowIndex = 0) {
    await page.evaluate((idx) => {
        const row = document.querySelectorAll('.file-list-item[data-file-id] [data-netdisk-list-row="true"]')[idx];
        row?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        document.querySelector('[data-jhs-mock-context-menu="true"]')?.remove();
        const menu = document.createElement("div");
        menu.className = "fixed bg-white rounded-lg shadow-xl border border-gray-200 py-2";
        menu.setAttribute("data-jhs-mock-context-menu", "true");
        for (const [action, label] of [["open", "打开"], ["rename", "重命名"], ["delete", "删除"]]) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.setAttribute("data-menu-action", action);
            btn.innerHTML = `<svg width="16" height="16" aria-hidden="true"></svg><span>${label}</span>`;
            menu.append(btn);
        }
        document.body.append(menu);
    }, rowIndex);
}

async function computeContrast(locator) {
    return locator.evaluate((el) => {
        const parseRgba = (color) => {
            const match = String(color || "").match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
            if (!match) return null;
            return {
                r: Number(match[1]),
                g: Number(match[2]),
                b: Number(match[3]),
                a: match[4] === undefined ? 1 : Number(match[4]),
            };
        };
        const luminance = ({ r, g, b }) => {
            const chan = (c) => {
                const s = c / 255;
                return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
            };
            return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
        };
        const effectiveBg = (node) => {
            let cur = node;
            while (cur && cur.nodeType === 1) {
                const parsed = parseRgba(getComputedStyle(cur).backgroundColor);
                if (parsed && parsed.a > 0.01) return parsed;
                cur = cur.parentElement;
            }
            return { r: 255, g: 255, b: 255, a: 1 };
        };
        const style = getComputedStyle(el);
        const fg = parseRgba(style.color);
        const bg = parseRgba(style.backgroundColor);
        const bgEffective = bg && bg.a > 0.01 ? bg : effectiveBg(el);
        if (!fg || !bgEffective) return { ratio: 0, bgAlpha: bg?.a ?? 0, fg: style.color, bg: style.backgroundColor };
        const l1 = luminance(fg);
        const l2 = luminance(bgEffective);
        const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        return { ratio, bgAlpha: bg?.a ?? 0, fg: style.color, bg: style.backgroundColor };
    });
}

async function assertHostResetActive(page) {
    const probe = await page.evaluate(() => {
        const btn = document.createElement("button");
        btn.id = "reset-probe";
        btn.type = "button";
        btn.textContent = "probe";
        document.body.append(btn);
        const s = getComputedStyle(btn);
        const result = {
            borderTopWidth: s.borderTopWidth,
            paddingLeft: s.paddingLeft,
            backgroundColor: s.backgroundColor,
        };
        btn.remove();
        return result;
    });
    expect(probe.borderTopWidth, "host reset borderTopWidth").toBe("0px");
    expect(probe.paddingLeft, "host reset paddingLeft").toBe("0px");
    expect(probe.backgroundColor, "host reset backgroundColor").toBe("rgba(0, 0, 0, 0)");
    await expect(page.locator("[data-jhs-host]")).toHaveCount(0);
}

async function resolveTokenColors(page, tokenNames) {
    return page.evaluate((names) => {
        const out = {};
        const probe = document.createElement("div");
        probe.style.cssText = "position:fixed;top:-9999px;left:-9999px;pointer-events:none;";
        document.body.append(probe);
        for (const name of names) {
            probe.style.backgroundColor = `var(${name})`;
            out[name] = getComputedStyle(probe).backgroundColor;
        }
        probe.remove();
        return out;
    }, tokenNames);
}

async function readButtonStyles(locator) {
    return locator.evaluate((el) => {
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return {
            borderTopWidth: s.borderTopWidth,
            borderTopStyle: s.borderTopStyle,
            borderTopColor: s.borderTopColor,
            borderLeftWidth: s.borderLeftWidth,
            backgroundColor: s.backgroundColor,
            color: s.color,
            paddingLeft: s.paddingLeft,
            paddingTop: s.paddingTop,
            gap: s.gap,
            whiteSpace: s.whiteSpace,
            cursor: s.cursor,
            fontSize: s.fontSize,
            minHeight: s.minHeight,
            boxShadow: s.boxShadow,
            opacity: s.opacity,
            justifyContent: s.justifyContent,
            textAlign: s.textAlign,
            height: r.height,
        };
    });
}

async function triggerFocusVisible(page, locator) {
    await locator.scrollIntoViewIfNeeded();
    await page.keyboard.press("Shift");
    await locator.focus();
    await expect.poll(() => locator.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
}

async function withActivePress(page, locator, assertFn) {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    expect(box, "active target bounding box").not.toBeNull();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    try {
        await expect.poll(() => locator.evaluate((el) => el.matches(":active"))).toBe(true);
        await assertFn();
    } finally {
        await page.mouse.up();
    }
}

async function assertNoHorizontalOverflow(locator, label) {
    const dims = await locator.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(dims.scrollWidth, `${label} horizontal overflow`).toBeLessThanOrEqual(dims.clientWidth + 1);
}

test("default conservative off state injects zero info cards and zero context menu items on L1 SPA", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide checks default off state");
    const { assertZeroErrors } = await boot115Page(page, context, {
        settingsSeed: buildSettingsBridgeSeed(),
        cacheSeed: buildPublicMetaCacheSeed(),
    });

    await expect(page.locator("[data-jhs-115-quick-trigger='true']")).toBeVisible();
    await expect(page.locator(".jhs-115-info-card")).toHaveCount(0);

    await openMockContextMenu(page, 0);
    await expect(page.locator("[data-jhs-mock-context-menu='true'] [data-jhs-context-menu]")).toHaveCount(0);
    await expect(page.locator("[data-hover-ops='true'] [data-jhs-context-menu]")).toHaveCount(0);

    assertZeroErrors();
});

test("L1 anti-double-scan, 4-mode info cards, blob lightbox, and light/dark theme contrast", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers info card modes, lightbox, and themes");
    const { assertZeroErrors } = await boot115Page(page, context, {
        realFeedback: true,
        settingsSeed: buildSettingsBridgeSeed(
            {
                oneOneFiveWebInfoMode: "full",
                oneOneFiveWebInfoTarget: "all",
                enable115WebContextMenu: true,
                enable115WebMenuMove: true,
                enable115WebMenuRename: true,
                enable115WebMenuSubtitle: true,
                enable115WebMenuCover: true,
            },
            { themeMode: "light" },
        ),
        cacheSeed: buildPublicMetaCacheSeed(),
    });

    // Double-nested .file-list-item exists (4 nodes), yet only 2 real outer rows carry [data-file-id].
    await expect(page.locator(".file-list-item")).toHaveCount(4);
    await expect(page.locator(".file-list-item[data-file-id]")).toHaveCount(2);

    // Only 1 info card renders for the video row with a recognized code (zero duplicate mount).
    const card = page.locator(".jhs-115-info-card");
    await expect(card).toHaveCount(1);
    await expect(card).toHaveAttribute("data-mode", "full");
    await expect(card.locator(".jhs-115-info-card__title")).toHaveText("现代列表测试作品中文名");
    await expect(card.locator(".jhs-115-info-card__meta")).toContainText("2026-12-27");
    await expect(card.locator(".jhs-115-info-card__actors")).toContainText("三上悠亚");

    // Verify anti-hotlink image was fetched as arraybuffer and converted to blob: URL without breaking.
    const coverImg = card.locator(".jhs-115-info-card__cover img");
    await expect(coverImg).toBeVisible();
    await expect(coverImg).toHaveAttribute("src", /^blob:/);
    await expect.poll(() => coverImg.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);

    // Verify click-to-copy code badge.
    const codeBtn = card.locator(".jhs-115-info-card__code");
    await codeBtn.click();
    await expect(codeBtn).toHaveAttribute("data-copied", "true");
    await expect.poll(() => page.evaluate(() => window.__jhs115Test.clipboardWrites)).toContain(SAMPLE_CODE);

    // Open native local lightbox (preferLocalDocument: true) and verify blob renders cleanly.
    await coverImg.click();
    const viewerImg = page.locator(".viewer-canvas img");
    await expect(viewerImg).toBeVisible();
    await expect(viewerImg).toHaveAttribute("src", /^blob:/);
    await expect.poll(() => viewerImg.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
    await page.keyboard.press("Escape");
    await expect(page.locator(".viewer-container.viewer-in")).toHaveCount(0);
    // Closing the lightbox must not prematurely revoke the card cover blob URL.
    await expect(coverImg).toHaveAttribute("src", /^blob:/);
    const coverHealthy = await coverImg.evaluate((img) => img.complete && img.naturalWidth > 0);
    expect(coverHealthy, "cover blob image remains intact after closing lightbox").toBe(true);

    // Switch through compact and standard modes via remote GM update.
    await page.evaluate(
        ({ key, seed }) => window.__jhs115Test.emitRemoteGm(key, seed),
        {
            key: SETTINGS_KEY,
            seed: buildSettingsBridgeSeed({ oneOneFiveWebInfoMode: "compact", enable115WebContextMenu: true, enable115WebMenuMove: true }, { themeMode: "light" }),
        },
    );
    await expect(card).toHaveAttribute("data-mode", "compact");
    await expect(card.locator(".jhs-115-info-card__meta")).toHaveCount(0);

    await page.evaluate(
        ({ key, seed }) => window.__jhs115Test.emitRemoteGm(key, seed),
        {
            key: SETTINGS_KEY,
            seed: buildSettingsBridgeSeed({ oneOneFiveWebInfoMode: "standard", enable115WebContextMenu: true, enable115WebMenuMove: true }, { themeMode: "light" }),
        },
    );
    await expect(card).toHaveAttribute("data-mode", "standard");
    await expect(card.locator(".jhs-115-info-card__meta")).toHaveCount(1);
    await expect(card.locator(".jhs-115-info-card__stills")).toHaveCount(0);

    // Light & dark theme contrast and overflow checks across card, popover, and context menu.
    await page.locator("[data-jhs-115-quick-trigger='true']").click();
    const popover = page.locator("[data-jhs-115-quick-popover='true']");
    await expect(popover).toBeVisible();
    await openMockContextMenu(page, 0);
    const menuGroup = page.locator("[data-jhs-mock-context-menu='true'] [data-jhs-context-menu]");
    await expect(menuGroup).toBeVisible();

    for (const theme of ["light", "dark"]) {
        await page.evaluate(
            ({ key, seed }) => window.__jhs115Test.emitRemoteGm(key, seed),
            {
                key: SETTINGS_KEY,
                seed: buildSettingsBridgeSeed(
                    {
                        oneOneFiveWebInfoMode: "standard",
                        enable115WebContextMenu: true,
                        enable115WebMenuMove: true,
                    },
                    { themeMode: theme },
                ),
            },
        );
        await expect(page.locator("html")).toHaveAttribute("data-jhs-theme", theme);

        for (const [label, loc] of [
            [`card-${theme}`, card],
            [`popover-${theme}`, popover],
            [`menu-${theme}`, page.locator("[data-jhs-mock-context-menu='true'] [data-jhs-menu-id='move']")],
        ]) {
            const c = await computeContrast(loc);
            expect(c.ratio, `${label} contrast (${c.fg} on ${c.bg})`).toBeGreaterThanOrEqual(4.5);
        }
        const cardBg = await computeContrast(card);
        const popoverBg = await computeContrast(popover);
        expect(cardBg.bgAlpha, `card-${theme} opaque background`).toBeGreaterThan(0.9);
        expect(popoverBg.bgAlpha, `popover-${theme} opaque background`).toBeGreaterThan(0.9);
        await assertNoHorizontalOverflow(card, `card-${theme}`);
        await assertNoHorizontalOverflow(popover, `popover-${theme}`);
    }

    assertZeroErrors();
});

test("grid view 3-safety-net unmounts all enhancements and switching back to list remounts them", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers grid/list transitions");
    const { assertZeroErrors } = await boot115Page(page, context, {
        settingsSeed: buildSettingsBridgeSeed({
            oneOneFiveWebInfoMode: "compact",
            enable115WebContextMenu: true,
            enable115WebMenuMove: true,
        }),
        cacheSeed: buildPublicMetaCacheSeed(),
    });

    // Capture clean SPA list HTML stripped of any JHS nodes/blob URLs before toggling grid -> list.
    const cleanListHtml = await page.evaluate(() => {
        const clone = document.getElementById("netdisk-view-host").cloneNode(true);
        for (const el of clone.querySelectorAll(".jhs-115-info-card, .jhs-115-potplayer-btn, .jhs-115-avatar-group, [data-jhs-context-menu]")) {
            el.remove();
        }
        return clone.innerHTML;
    });

    await expect(page.locator(".jhs-115-info-card")).toHaveCount(1);
    await expect(page.locator(".jhs-115-potplayer-btn")).toHaveCount(1);
    await openMockContextMenu(page, 0);
    await expect(page.locator("[data-jhs-mock-context-menu='true'] [data-jhs-context-menu]")).toHaveCount(1);

    // Switch to grid view: activate grid icon, remove .file-list-wrap, render .file-grid-item.
    await page.evaluate(() => {
        const host = document.getElementById("netdisk-view-host");
        document.querySelector('button[data-netdisk-view="list"] .ifm-list')?.classList.remove("blue");
        document.querySelector('button[data-netdisk-view="grid"] .ifm-thumb')?.classList.add("blue");
        host.innerHTML = '<div class="file-grid-item" data-file-id="9000000000000000001" data-index="0"><span>ABC-123.mp4</span></div>';
    });

    await expect(page.locator(".jhs-115-info-card")).toHaveCount(0);
    await expect(page.locator(".jhs-115-potplayer-btn")).toHaveCount(0);
    await expect(page.locator("[data-jhs-context-menu]")).toHaveCount(0);

    // Switch back to modern list view and confirm automatic remount.
    await page.evaluate((listHtml) => {
        const host = document.getElementById("netdisk-view-host");
        document.querySelector('button[data-netdisk-view="grid"] .ifm-thumb')?.classList.remove("blue");
        document.querySelector('button[data-netdisk-view="list"] .ifm-list')?.classList.add("blue");
        host.innerHTML = listHtml;
    }, cleanListHtml);

    await expect(page.locator(".jhs-115-info-card")).toHaveCount(1);
    await expect(page.locator(".jhs-115-potplayer-btn")).toHaveCount(1);

    // Independent safety-net check: standalone .file-grid-item (without .ifm-thumb.blue) still unmounts and remounts cleanly.
    await page.evaluate(() => {
        const marker = document.createElement("div");
        marker.className = "file-grid-item";
        marker.setAttribute("data-jhs-standalone-grid-marker", "true");
        document.getElementById("netdisk-view-host")?.append(marker);
    });
    await expect(page.locator(".jhs-115-info-card")).toHaveCount(0);
    await expect(page.locator(".jhs-115-potplayer-btn")).toHaveCount(0);
    await page.evaluate(() => {
        document.querySelector('[data-jhs-standalone-grid-marker="true"]')?.remove();
    });
    await expect(page.locator(".jhs-115-info-card")).toHaveCount(1);
    await expect(page.locator(".jhs-115-potplayer-btn")).toHaveCount(1);

    assertZeroErrors();
});

test("320px quick popover syncs bidirectionally, throttles sliders, and opens main site safely via GM_openInTab", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers quick popover interactions");
    const { assertZeroErrors } = await boot115Page(page, context, {
        settingsSeed: buildSettingsBridgeSeed({ oneOneFiveWebInfoMode: "off" }),
        cacheSeed: buildPublicMetaCacheSeed(),
    });
    await assertHostResetActive(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const originalViewport = page.viewportSize();
    await page.setViewportSize({ width: 1280, height: 800 });
    try {
        const tokens = await resolveTokenColors(page, ["--jhs-accent", "--jhs-accent-tint"]);
        await page.locator("[data-jhs-115-quick-trigger='true']").click();
        const popover = page.locator("[data-jhs-115-quick-popover='true']");
        await expect(popover).toBeVisible();
        const box = await popover.boundingBox();
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(318);
        expect(box?.width ?? 0).toBeLessThanOrEqual(322);

        const metrics = await popover.evaluate((el) => {
            const s = getComputedStyle(el);
            const switchInput = el.querySelector('input.jhs-switch[role="switch"]');
            const switchLabel = switchInput?.closest("label.jhs-115-popover__row");
            const checkInput = el.querySelector("input.jhs-checkbox");
            const checkLabel = checkInput?.closest("label.jhs-115-popover__check");
            return {
                scrollHeight: el.scrollHeight,
                clientHeight: el.clientHeight,
                maxHeight: parseFloat(s.maxHeight),
                hasSwitch: Boolean(switchInput && switchLabel),
                switchRowMinHeight: switchLabel ? getComputedStyle(switchLabel).minHeight : "",
                hasCheck: Boolean(checkInput && checkLabel),
                checkRowMinHeight: checkLabel ? getComputedStyle(checkLabel).minHeight : "",
            };
        });
        expect(metrics.scrollHeight, "popover must not overflow vertically at 1280x800").toBeLessThanOrEqual(metrics.clientHeight);
        expect(metrics.maxHeight, "popover max-height limit").toBeLessThanOrEqual(640);
        expect(metrics.hasSwitch, "top-level switch input inside popover row label").toBe(true);
        expect(metrics.switchRowMinHeight).toBe("26px");
        expect(metrics.hasCheck, "compact child checkbox inside popover check label").toBe(true);
        expect(metrics.checkRowMinHeight).toBe("26px");

        // Toggle info mode on from popover -> list updates & GM key persisted.
        await popover.locator('[data-setting-key="oneOneFiveWebInfoMode"]').selectOption("compact");
        await expect(page.locator(".jhs-115-info-card")).toHaveCount(1);
        await expect(page.locator(".jhs-115-info-card")).toHaveAttribute("data-mode", "compact");

        // Rapid consecutive slider input events: UI output updates immediately, GM settings writes are throttled (>=200ms).
        const sliderResult = await page.evaluate((settingsKey) => {
            const beforeCalls = window.__jhs115Test.gmSetCalls.filter((c) => c.key === settingsKey);
            const startedAt = Date.now();
            const slider = document.querySelector('[data-jhs-115-quick-popover="true"] [data-setting-key="oneOneFiveWebCoverWidth"]');
            for (const v of [200, 220, 240, 260, 280]) {
                slider.value = String(v);
                slider.dispatchEvent(new Event("input", { bubbles: true }));
            }
            const immediate = window.__jhs115Test.gmSetCalls.filter((c) => c.key === settingsKey).length;
            const output = document.querySelector('[data-jhs-115-quick-popover="true"] [data-output-for="oneOneFiveWebCoverWidth"]')?.textContent || "";
            return { before: beforeCalls.length, immediate, output, startedAt };
        }, SETTINGS_KEY);
        expect(sliderResult.output).toBe("280px");
        expect(sliderResult.immediate - sliderResult.before, "rapid slider inputs must not write GM synchronously per event").toBe(0);

        // Wait past throttle window -> single throttled write occurs; change event commits immediately.
        await expect.poll(
            () => page.evaluate((settingsKey) => window.__jhs115Test.gmSetCalls.filter((c) => c.key === settingsKey).length, SETTINGS_KEY),
            { timeout: 1500 },
        ).toBe(sliderResult.before + 1);
        const throttledCall = await page.evaluate((settingsKey) => {
            const calls = window.__jhs115Test.gmSetCalls.filter((c) => c.key === settingsKey);
            return calls[calls.length - 1] ?? null;
        }, SETTINGS_KEY);
        expect(throttledCall?.at - sliderResult.startedAt, "throttled GM write should wait >= 180ms").toBeGreaterThanOrEqual(180);
        const throttledValue = await page.evaluate(
            (key) => JSON.parse(window.localStorage.getItem(`__jhs_fixture_gm_${key}`)).writable.oneOneFiveWebCoverWidth,
            SETTINGS_KEY,
        );
        expect(throttledValue).toBe(280);

        await page.evaluate(() => {
            const slider = document.querySelector('[data-jhs-115-quick-popover="true"] [data-setting-key="oneOneFiveWebCoverWidth"]');
            slider.value = "300";
            slider.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await expect.poll(() =>
            page.evaluate((key) => JSON.parse(window.localStorage.getItem(`__jhs_fixture_gm_${key}`)).writable.oneOneFiveWebCoverWidth, SETTINGS_KEY),
        ).toBe(300);

        // Decision #4: safe external navigation via GM_openInTab, never invoking openSettingsUi.
        const fullSettingsBtn = popover.locator('[data-jhs-open-main-settings="true"]');
        await expect(fullSettingsBtn).toHaveText("前往主站打开完整设置");
        const linkBase = await readButtonStyles(fullSettingsBtn);
        expect(linkBase.justifyContent).toBe("center");
        expect(linkBase.textAlign).toBe("center");

        await fullSettingsBtn.hover();
        await expect.poll(async () => {
            const s = await readButtonStyles(fullSettingsBtn);
            return { border: s.borderTopColor, bg: s.backgroundColor };
        }).toEqual({ border: tokens["--jhs-accent"], bg: tokens["--jhs-accent-tint"] });

        await page.mouse.move(0, 0);
        await triggerFocusVisible(page, fullSettingsBtn);
        await expect.poll(async () => {
            const s = await readButtonStyles(fullSettingsBtn);
            return { border: s.borderTopColor, bg: s.backgroundColor };
        }).toEqual({ border: tokens["--jhs-accent"], bg: tokens["--jhs-accent-tint"] });

        await fullSettingsBtn.click();
        const openCalls = await page.evaluate(() => window.__jhs115Test.openInTabCalls);
        expect(openCalls.length).toBe(1);
        expect(openCalls[0].url).toBe("https://javdb.com/");
        await expect(page.locator(".jhs-setting-dialog")).toHaveCount(0);
        await expect(page.locator("#saveBtn")).toHaveCount(0);

        assertZeroErrors();
    } finally {
        if (originalViewport) await page.setViewportSize(originalViewport);
    }
});

test("1+8 context menu isolates fixed overlay from hover bar, toggles dynamic assets group, and opens rename compare dialog", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers context menu and workflow dialog");
    const { assertZeroErrors } = await boot115Page(page, context, {
        settingsSeed: buildSettingsBridgeSeed({
            enable115WebContextMenu: true,
            enable115WebMenuMove: true,
            enable115WebMenuRename: true,
            enable115WebMenuSubtitle: false,
            enable115WebMenuCover: false,
        }),
        cacheSeed: buildPublicMetaCacheSeed(),
    });

    await openMockContextMenu(page, 0);
    const menuOverlay = page.locator("[data-jhs-mock-context-menu='true']");
    await expect(menuOverlay.locator("[data-jhs-context-menu]")).toHaveCount(1);
    await expect(menuOverlay.locator('[data-jhs-menu-id="move"]')).toBeVisible();
    await expect(menuOverlay.locator('[data-jhs-menu-id="rename"]')).toBeVisible();
    // Assets parent group stays hidden when both subtitle & cover are off.
    await expect(menuOverlay.locator('[data-jhs-menu-group="assets"]')).toHaveCount(0);
    // Hover action bars MUST remain completely untouched.
    await expect(page.locator("[data-hover-ops='true'] [data-jhs-context-menu]")).toHaveCount(0);

    // Enable subtitle -> assets parent group appears dynamically.
    await page.evaluate(
        ({ key, seed }) => window.__jhs115Test.emitRemoteGm(key, seed),
        {
            key: SETTINGS_KEY,
            seed: buildSettingsBridgeSeed({
                enable115WebContextMenu: true,
                enable115WebMenuMove: true,
                enable115WebMenuRename: true,
                enable115WebMenuSubtitle: true,
                enable115WebMenuCover: false,
            }),
        },
    );
    await expect(menuOverlay.locator('[data-jhs-menu-group="assets"]')).toBeVisible();
    await expect(menuOverlay.locator('[data-jhs-menu-id="subtitle"]')).toBeVisible();

    // Open rename compare dialog from injected menu item and verify safe DOM render + cancel close.
    await menuOverlay.locator('[data-jhs-menu-id="rename"]').click();
    const renameDialog = page.locator(".jhs-115-rename-compare");
    await expect(renameDialog).toBeVisible();
    await expect(renameDialog.locator(".jhs-115-rename-compare__before")).toContainText("ABC-123.mp4");
    await expect(renameDialog.locator(".jhs-115-rename-compare__after")).toContainText("ABC-123-clean.mp4");
    await renameDialog.locator('[data-action="cancel"]').click();
    await expect(renameDialog).toHaveCount(0);
    await expect(page.locator(".layui-layer-shade")).toHaveCount(0);
    await expect(page.locator(".layui-layer")).toHaveCount(0);

    // Turn master switch off -> all injected menu items vanish immediately.
    await openMockContextMenu(page, 0);
    await expect(page.locator("[data-jhs-mock-context-menu='true'] [data-jhs-context-menu]")).toHaveCount(1);
    await page.evaluate(
        ({ key, seed }) => window.__jhs115Test.emitRemoteGm(key, seed),
        {
            key: SETTINGS_KEY,
            seed: buildSettingsBridgeSeed({
                enable115WebContextMenu: false,
                enable115WebMenuMove: true,
                enable115WebMenuRename: true,
                enable115WebMenuSubtitle: true,
            }),
        },
    );
    await expect(page.locator("[data-jhs-context-menu]")).toHaveCount(0);

    assertZeroErrors();
});

test("delayed toolbar mount, full toolbar replacement, grid/list and SPA route switches preserve clickable topbar entry", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers delayed topbar mounting and remounting");
    const emptyShellHtml = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>115生活 - 全部文件</title>
<style>
  ${HOST_RESET_CSS}
  body { margin: 0; font-family: system-ui, sans-serif; }
  .hidden { display: none; }
  .relative { position: relative; }
  [data-netdisk-toolbar="true"] { display: flex; align-items: center; justify-content: space-between; width: 100%; padding: 8px 16px; box-sizing: border-box; }
  .toolbar-group { display: flex; align-items: center; gap: 8px; }
  [data-netdisk-toolbar="true"] .relative > button:not(#n1):not(#n2):not(#n3) { box-sizing: border-box; display: inline-flex; align-items: center; height: 32px; padding: 0 12px; }
</style>
</head>
<body><div id="app"></div></body>
</html>`;

    const { assertZeroErrors } = await boot115Page(page, context, {
        initialHtml: emptyShellHtml,
        settingsSeed: buildSettingsBridgeSeed({ oneOneFiveWebInfoMode: "off" }),
        cacheSeed: buildPublicMetaCacheSeed(),
    });
    await assertHostResetActive(page);

    await expect(page.locator(".jhs-115-topbar-btn")).toHaveCount(0);

    // Inject modern toolbar asynchronously after userscript boot.
    await page.evaluate(() => {
        const app = document.getElementById("app");
        app.innerHTML = `
            <div class="toolbar-shell">
                <div data-netdisk-toolbar="true">
                    <div class="toolbar-group">
                        <div class="relative">
                            <button type="button" data-netdisk-upload-trigger="true">上传</button>
                        </div>
                        <div class="relative">
                            <button type="button">+ 新建</button>
                        </div>
                    </div>
                    <div class="toolbar-group">
                        <button type="button" data-netdisk-view="list"><i class="icon-file-model ifm-list blue"></i></button>
                        <button type="button" data-netdisk-view="grid"><i class="icon-file-model ifm-thumb"></i></button>
                    </div>
                </div>
            </div>
            <div id="netdisk-view-host">
                <div class="file-list-wrap" data-netdisk-keyboard="true" data-netdisk-list-selectable="true"></div>
            </div>
        `;
    });

    const trigger = page.locator(".jhs-115-topbar-btn");
    await expect(trigger).toHaveCount(1);
    await expect(trigger).toBeVisible();

    // Replace the entire toolbar subtree (simulating React remount).
    await page.evaluate(() => {
        const shell = document.querySelector(".toolbar-shell");
        const nextToolbar = document.createElement("div");
        nextToolbar.setAttribute("data-netdisk-toolbar", "true");
        nextToolbar.innerHTML = `
            <div class="toolbar-group" data-remounted="true">
                <div class="relative">
                    <button type="button" data-netdisk-upload-trigger="true">上传</button>
                </div>
                <div class="relative">
                    <button type="button">+ 新建</button>
                </div>
            </div>
            <div class="toolbar-group">
                <button type="button" data-netdisk-view="list"><i class="icon-file-model ifm-list blue"></i></button>
                <button type="button" data-netdisk-view="grid"><i class="icon-file-model ifm-thumb"></i></button>
            </div>
        `;
        shell.replaceChildren(nextToolbar);
    });

    await expect(page.locator(".jhs-115-topbar-btn")).toHaveCount(1);
    await expect(page.locator('[data-remounted="true"] > .jhs-115-topbar-btn')).toHaveCount(1);
    expect(await page.locator(".jhs-115-topbar-btn").evaluate((btn) => btn.closest(".relative") === null)).toBe(true);

    // Toggle grid -> list and navigate SPA routes via popstate / hashchange.
    await page.evaluate(() => {
        document.querySelector('button[data-netdisk-view="list"] .ifm-list')?.classList.remove("blue");
        document.querySelector('button[data-netdisk-view="grid"] .ifm-thumb')?.classList.add("blue");
        window.history.pushState({}, "", "/storage/clouddownload");
        window.dispatchEvent(new Event("popstate"));
        window.history.replaceState({}, "", "/storage/clouddownload#tab=done");
        window.dispatchEvent(new Event("hashchange"));
    });

    await expect(page.locator(".jhs-115-topbar-btn")).toHaveCount(1);

    await page.evaluate(() => {
        document.querySelector('button[data-netdisk-view="grid"] .ifm-thumb')?.classList.remove("blue");
        document.querySelector('button[data-netdisk-view="list"] .ifm-list')?.classList.add("blue");
        window.history.pushState({}, "", "/storage/allfiles?cid=0&mode=wangpan");
        window.dispatchEvent(new Event("popstate"));
    });

    await expect(page.locator(".jhs-115-topbar-btn")).toHaveCount(1);
    await trigger.click();
    await expect(page.locator("[data-jhs-115-quick-popover='true']")).toBeVisible();

    assertZeroErrors();
});

test("mobile viewport (<768px) automatically unloads all 115.com list enhancements with zero residual DOM", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "mobile project verifies responsive auto-unload");
    const { assertZeroErrors } = await boot115Page(page, context, {
        settingsSeed: buildSettingsBridgeSeed({
            oneOneFiveWebInfoMode: "full",
            enable115WebActressAvatar: true,
            enable115WebCoverHover: true,
            enable115WebContextMenu: true,
            enable115WebMenuMove: true,
            enable115WebMenuRename: true,
            enable115WebMenuSubtitle: true,
            enable115WebMenuCover: true,
        }),
        cacheSeed: buildPublicMetaCacheSeed(),
    });
    await assertHostResetActive(page);

    await openMockContextMenu(page, 0);
    await expect(page.locator(".jhs-115-info-card")).toHaveCount(0);
    await expect(page.locator(".jhs-115-potplayer-btn")).toHaveCount(0);
    await expect(page.locator(".jhs-115-avatar-group")).toHaveCount(0);
    await expect(page.locator("[data-jhs-context-menu]")).toHaveCount(0);

    assertZeroErrors();
});

test("desktop topbar, context menu, and interactive states survive host button reset without host attribute", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers full geometry and interactive state matrix");
    const { assertZeroErrors } = await boot115Page(page, context, {
        realFeedback: true,
        settingsSeed: buildSettingsBridgeSeed({
            oneOneFiveWebInfoMode: "standard",
            oneOneFiveWebInfoTarget: "all",
            enable115WebContextMenu: true,
            enable115WebMenuMove: true,
            enable115WebMenuRename: true,
            enable115WebMenuSubtitle: true,
        }),
        cacheSeed: buildPublicMetaCacheSeed(),
    });
    await assertHostResetActive(page);
    await page.emulateMedia({ reducedMotion: "reduce" });

    const tokens = await resolveTokenColors(page, [
        "--jhs-accent",
        "--jhs-accent-hover",
        "--jhs-accent-tint",
        "--jhs-accent-text-on",
        "--jhs-border",
        "--jhs-surface",
        "--jhs-surface-2",
        "--jhs-surface-hover",
        "--jhs-text",
        "--jhs-text-muted",
        "--jhs-success",
        "--jhs-success-tint",
        "--jhs-danger-tint",
        "--jhs-danger-text",
        "--jhs-overlay",
    ]);

    // 1. Topbar button mount, vertical alignment, dimensions, and hover/focus-visible states.
    const topbarBtn = page.locator(".jhs-115-topbar-btn");
    await expect(topbarBtn).toBeVisible();
    const topbarGeometry = await page.evaluate(() => {
        const jhsBtn = document.querySelector(".jhs-115-topbar-btn");
        const uploadBtn = document.querySelector('button[data-netdisk-upload-trigger="true"]');
        const uploadWrapper = uploadBtn?.closest(".relative") ?? null;
        const jhsRect = jhsBtn?.getBoundingClientRect() ?? null;
        const uploadRect = uploadBtn?.getBoundingClientRect() ?? null;
        const s = jhsBtn ? getComputedStyle(jhsBtn) : null;
        return {
            sameParent: Boolean(jhsBtn && uploadWrapper && jhsBtn.parentElement === uploadWrapper.parentElement),
            outsideRelative: Boolean(jhsBtn && jhsBtn.closest(".relative") === null),
            centerDelta: jhsRect && uploadRect
                ? Math.abs((jhsRect.top + jhsRect.height / 2) - (uploadRect.top + uploadRect.height / 2))
                : Number.POSITIVE_INFINITY,
            height: jhsRect?.height ?? 0,
            borderTopWidth: s?.borderTopWidth ?? "",
            borderTopStyle: s?.borderTopStyle ?? "",
            backgroundColor: s?.backgroundColor ?? "",
            paddingLeft: s?.paddingLeft ?? "",
        };
    });
    expect(topbarGeometry.sameParent, "topbar button shares horizontal group parent with upload wrapper").toBe(true);
    expect(topbarGeometry.outsideRelative, "topbar button sits outside .relative wrapper").toBe(true);
    expect(topbarGeometry.centerDelta, "topbar vertical center delta <= 2px").toBeLessThanOrEqual(2);
    expect(Math.abs(topbarGeometry.height - 32), "topbar height 32px +- 1px").toBeLessThanOrEqual(1);
    expect(topbarGeometry.borderTopWidth).not.toBe("0px");
    expect(topbarGeometry.borderTopStyle).not.toBe("none");
    expect(topbarGeometry.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    expect(topbarGeometry.paddingLeft).not.toBe("0px");

    await topbarBtn.hover();
    await expect.poll(async () => {
        const s = await readButtonStyles(topbarBtn);
        return { border: s.borderTopColor, bg: s.backgroundColor, color: s.color };
    }).toEqual({ border: tokens["--jhs-accent"], bg: tokens["--jhs-accent-tint"], color: tokens["--jhs-accent"] });

    await page.mouse.move(0, 0);
    await triggerFocusVisible(page, topbarBtn);
    await expect.poll(async () => {
        const s = await readButtonStyles(topbarBtn);
        return { border: s.borderTopColor, bg: s.backgroundColor, color: s.color };
    }).toEqual({ border: tokens["--jhs-accent"], bg: tokens["--jhs-accent-tint"], color: tokens["--jhs-accent"] });

    // 2. Context menu item alignment, label offset vs native item, hover/focus-visible, and group header isolation.
    await openMockContextMenu(page, 0);
    const menuOverlay = page.locator("[data-jhs-mock-context-menu='true']");
    const menuItem = menuOverlay.locator('button.jhs-115-menu-item[data-jhs-menu-id="move"]');
    await expect(menuItem).toBeVisible();
    const menuHeader = menuOverlay.locator("div.jhs-115-menu-item.jhs-115-menu-item--header").first();
    await expect(menuHeader).toBeVisible();

    const menuMetrics = await page.evaluate(() => {
        const item = document.querySelector('[data-jhs-mock-context-menu="true"] button.jhs-115-menu-item[data-jhs-menu-id="move"]');
        const itemLabel = item?.querySelector(".jhs-115-menu-item__label");
        const nativeDeleteLabel = document.querySelector('[data-jhs-mock-context-menu="true"] button[data-menu-action="delete"] span');
        const header = document.querySelector('[data-jhs-mock-context-menu="true"] div.jhs-115-menu-item.jhs-115-menu-item--header');
        const itemStyle = item ? getComputedStyle(item) : null;
        const headerStyle = header ? getComputedStyle(header) : null;
        return {
            svgCount: item?.querySelectorAll("svg").length ?? 0,
            paddingLeft: itemStyle?.paddingLeft ?? "",
            gap: itemStyle?.gap ?? "",
            whiteSpace: itemStyle?.whiteSpace ?? "",
            itemFontSize: itemStyle?.fontSize ?? "",
            labelLeftDelta: itemLabel && nativeDeleteLabel
                ? Math.abs(itemLabel.getBoundingClientRect().left - nativeDeleteLabel.getBoundingClientRect().left)
                : Number.POSITIVE_INFINITY,
            headerPaddingLeft: headerStyle?.paddingLeft ?? "",
            headerFontSize: headerStyle?.fontSize ?? "",
            headerCursor: headerStyle?.cursor ?? "",
        };
    });
    expect(menuMetrics.svgCount).toBe(1);
    expect(menuMetrics.paddingLeft).toBe("12px");
    expect(menuMetrics.gap).toBe("12px");
    expect(menuMetrics.whiteSpace).toBe("nowrap");
    expect(menuMetrics.labelLeftDelta, "menu item label aligns with native delete span <= 2px").toBeLessThanOrEqual(2);
    expect(menuMetrics.headerPaddingLeft).toBe("12px");
    expect(menuMetrics.headerFontSize).toBe(menuMetrics.itemFontSize);
    expect(menuMetrics.headerCursor).toBe("default");

    await menuItem.hover();
    await expect.poll(async () => (await readButtonStyles(menuItem)).backgroundColor).toBe(tokens["--jhs-surface-hover"]);
    await page.mouse.move(0, 0);
    await triggerFocusVisible(page, menuItem);
    await expect.poll(async () => (await readButtonStyles(menuItem)).backgroundColor).toBe(tokens["--jhs-surface-hover"]);

    await menuHeader.hover();
    expect((await readButtonStyles(menuHeader)).backgroundColor).not.toBe(tokens["--jhs-surface-hover"]);
    await menuOverlay.evaluate((el) => el.remove());

    // 3. Real rendered info card code badge (:hover, :focus-visible, copied success state).
    const codeBtn = page.locator(".jhs-115-info-card__code");
    await expect(codeBtn).toBeVisible();
    await codeBtn.hover();
    await expect.poll(async () => {
        const s = await readButtonStyles(codeBtn);
        return { border: s.borderTopColor, bg: s.backgroundColor };
    }).toEqual({ border: tokens["--jhs-accent"], bg: tokens["--jhs-surface-hover"] });
    await page.mouse.move(0, 0);
    await triggerFocusVisible(page, codeBtn);
    await expect.poll(async () => {
        const s = await readButtonStyles(codeBtn);
        return { border: s.borderTopColor, bg: s.backgroundColor };
    }).toEqual({ border: tokens["--jhs-accent"], bg: tokens["--jhs-surface-hover"] });
    await codeBtn.click();
    await expect(codeBtn).toHaveAttribute("data-copied", "true");
    await expect.poll(async () => {
        const s = await readButtonStyles(codeBtn);
        return { bg: s.backgroundColor, border: s.borderTopColor, color: s.color };
    }).toEqual({ bg: tokens["--jhs-success-tint"], border: tokens["--jhs-success"], color: tokens["--jhs-success"] });

    // 4. Real rendered PotPlayer button (:hover, :focus-visible, aria-busy cursor).
    const firstHoverOps = page.locator('.file-list-item[data-file-id="9000000000000000001"] [data-hover-ops="true"]');
    await firstHoverOps.evaluate((el) => {
        el.classList.remove("hidden");
        el.style.display = "flex";
    });
    const potBtn = page.locator(".jhs-115-potplayer-btn");
    try {
        await expect(potBtn).toBeVisible();
        await expect(potBtn).toHaveAttribute("data-jhs-potplayer-host", "inner");
        await potBtn.hover();
        await expect.poll(async () => {
            const s = await readButtonStyles(potBtn);
            return { border: s.borderTopColor, bg: s.backgroundColor };
        }).toEqual({ border: tokens["--jhs-border"], bg: tokens["--jhs-accent-tint"] });
        await page.mouse.move(0, 0);
        await triggerFocusVisible(page, potBtn);
        await expect.poll(async () => {
            const s = await readButtonStyles(potBtn);
            return { border: s.borderTopColor, bg: s.backgroundColor };
        }).toEqual({ border: tokens["--jhs-border"], bg: tokens["--jhs-accent-tint"] });
        await potBtn.evaluate((el) => el.setAttribute("aria-busy", "true"));
        expect((await readButtonStyles(potBtn)).cursor).toBe("progress");
    } finally {
        await firstHoverOps.evaluate((el) => {
            el.style.display = "";
            el.classList.add("hidden");
        });
    }

    // 5. Reachable variant, pressed/selected, logger, folder picker, image viewer, and toast probes.
    await page.evaluate((folderPickerCss) => {
        if (!document.getElementById("jhs-115-folder-picker-style")) {
            const style = document.createElement("style");
            style.id = "jhs-115-folder-picker-style";
            style.textContent = folderPickerCss;
            document.head.append(style);
        }
        const host = document.createElement("div");
        host.id = "jhs-reset-audit-probes";
        host.innerHTML = `
            <div class="jhs-115-folder-picker jhs-ui" style="position:fixed;top:56px;left:16px;width:680px;height:auto;z-index:9999999;">
                <div class="jhs-115-fp__header">
                    <div class="jhs-115-fp__breadcrumbs">
                        <button type="button" class="jhs-115-fp__crumb" id="probe-crumb">根目录</button>
                        <button type="button" class="jhs-115-fp__crumb" id="probe-crumb-current" aria-current="page">当前目录</button>
                    </div>
                    <button type="button" class="jhs-btn jhs-btn--secondary jhs-btn--sm jhs-115-fp__pin-toggle" id="probe-pin-toggle" aria-pressed="true">已钉选</button>
                </div>
                <div class="jhs-115-fp__pins">
                    <span class="jhs-115-fp__pin-chip">
                        <button type="button" class="jhs-115-fp__pin-jump" id="probe-pin-jump">常用目录</button>
                        <button type="button" class="jhs-115-fp__pin-remove" id="probe-pin-remove">×</button>
                    </span>
                </div>
                <div class="jhs-115-fp__body">
                    <div class="jhs-115-fp__row">
                        <button type="button" class="jhs-115-fp__row-enter" id="probe-row-enter">子目录</button>
                    </div>
                    <div style="display:flex;gap:8px;align-items:center;">
                        <button type="button" class="jhs-btn jhs-btn--primary" id="probe-btn-primary">主操作</button>
                        <button type="button" class="jhs-btn jhs-btn--secondary" id="probe-btn-secondary">次操作</button>
                        <button type="button" class="jhs-btn jhs-btn--ghost" id="probe-btn-ghost">幽灵</button>
                        <button type="button" class="jhs-btn jhs-btn--secondary jhs-btn--sm" id="probe-btn-sm">小按钮</button>
                    </div>
                </div>
            </div>
            <div class="jhs-subtitles jhs-ui" style="position:fixed;top:300px;left:16px;z-index:9999999;">
                <button type="button" class="jhs-btn jhs-btn--secondary" id="probe-subtitle-pressed" aria-pressed="true">字幕已选中</button>
            </div>
            <div class="jhs-115-move-retry jhs-ui" style="position:fixed;top:350px;left:16px;z-index:9999999;">
                <button type="button" class="jhs-btn jhs-btn--primary" id="probe-move-retry-busy" aria-busy="true" disabled>重试中</button>
            </div>
            <div class="console-logger-container" style="right:16px;bottom:16px;">
                <button type="button" class="console-logger-toggle" id="probe-logger-toggle">日志</button>
                <div class="console-logger-window" style="height:auto;width:280px;">
                    <div class="console-logger-filters">
                        <button type="button" class="console-logger-filter" id="probe-logger-filter">警告</button>
                        <button type="button" class="console-logger-filter active" id="probe-logger-filter-active">全部</button>
                    </div>
                </div>
            </div>
            <div class="jhs-image-viewer" style="position:fixed;top:430px;left:16px;width:180px;height:64px;z-index:9999999;">
                <button type="button" class="jhs-btn jhs-image-viewer-close" id="probe-viewer-close">×</button>
                <button type="button" class="jhs-btn jhs-image-viewer-nav jhs-image-viewer-prev" id="probe-viewer-prev" disabled>&lt;</button>
            </div>
            <div class="toastify jhs-toast jhs-toast--error" style="position:fixed;top:510px;left:16px;z-index:9999999;">
                <span class="jhs-toast__message">提示消息</span>
                <button type="button" class="toast-close" id="probe-toast-close">×</button>
            </div>
        `;
        document.body.append(host);
    }, ONE115_FOLDER_PICKER_STYLES);

    try {
        // Button variants & sm padding.
        const primary = await readButtonStyles(page.locator("#probe-btn-primary"));
        expect(primary.borderTopColor).toBe(tokens["--jhs-accent"]);
        expect(primary.backgroundColor).toBe(tokens["--jhs-accent"]);
        expect(primary.color).toBe(tokens["--jhs-accent-text-on"]);

        const secondaryBtn = page.locator("#probe-btn-secondary");
        const secondaryBase = await readButtonStyles(secondaryBtn);
        expect(secondaryBase.borderTopColor).toBe(tokens["--jhs-border"]);
        expect(secondaryBase.backgroundColor).toBe(tokens["--jhs-surface"]);
        expect(secondaryBase.color).toBe(tokens["--jhs-text"]);
        await secondaryBtn.hover();
        await expect.poll(async () => {
            const s = await readButtonStyles(secondaryBtn);
            return { border: s.borderTopColor, bg: s.backgroundColor, color: s.color };
        }).toEqual({ border: tokens["--jhs-accent"], bg: tokens["--jhs-surface-2"], color: tokens["--jhs-accent"] });

        const ghostBtn = page.locator("#probe-btn-ghost");
        const ghostBase = await readButtonStyles(ghostBtn);
        expect(ghostBase.borderTopColor).toBe("rgba(0, 0, 0, 0)");
        expect(ghostBase.backgroundColor).toBe("rgba(0, 0, 0, 0)");
        expect(ghostBase.color).toBe(tokens["--jhs-text-muted"]);
        await ghostBtn.hover();
        await expect.poll(async () => {
            const s = await readButtonStyles(ghostBtn);
            return { border: s.borderTopColor, bg: s.backgroundColor, color: s.color };
        }).toEqual({ border: "rgba(0, 0, 0, 0)", bg: tokens["--jhs-surface-2"], color: tokens["--jhs-text"] });

        expect((await readButtonStyles(page.locator("#probe-btn-sm"))).paddingLeft).toBe("8px");

        // Selected aria-pressed="true" states (.jhs-subtitles and .jhs-115-fp__pin-toggle).
        for (const selector of ["#probe-subtitle-pressed", "#probe-pin-toggle"]) {
            const s = await readButtonStyles(page.locator(selector));
            expect(s.borderTopColor, `${selector} border`).toBe(tokens["--jhs-accent"]);
            expect(s.backgroundColor, `${selector} background`).toBe(tokens["--jhs-accent-tint"]);
            expect(s.color, `${selector} color`).toBe(tokens["--jhs-accent"]);
        }

        // Active pressed states (.jhs-btn:active and .toast-close:active).
        await withActivePress(page, secondaryBtn, async () => {
            await expect.poll(async () => {
                const s = await readButtonStyles(secondaryBtn);
                return { bg: s.backgroundColor, hasShadow: s.boxShadow !== "none" };
            }).toEqual({ bg: tokens["--jhs-surface-hover"], hasShadow: true });
        });
        await withActivePress(page, page.locator("#probe-btn-primary"), async () => {
            const primaryBtn = page.locator("#probe-btn-primary");
            await expect.poll(async () => {
                const s = await readButtonStyles(primaryBtn);
                return { bg: s.backgroundColor, hasShadow: s.boxShadow !== "none" };
            }).toEqual({ bg: tokens["--jhs-accent-hover"], hasShadow: true });
        });

        // Move retry busy disabled cursor.
        expect((await readButtonStyles(page.locator("#probe-move-retry-busy"))).cursor).toBe("progress");

        // Logger toggle & filter states.
        const loggerToggle = page.locator("#probe-logger-toggle");
        await loggerToggle.hover();
        await expect.poll(async () => {
            const s = await readButtonStyles(loggerToggle);
            return { border: s.borderTopColor, bg: s.backgroundColor };
        }).toEqual({ border: tokens["--jhs-accent"], bg: tokens["--jhs-accent-hover"] });
        await withActivePress(page, loggerToggle, async () => {
            await expect.poll(async () => {
                const s = await readButtonStyles(loggerToggle);
                return { bg: s.backgroundColor, hasShadow: s.boxShadow !== "none" };
            }).toEqual({ bg: tokens["--jhs-accent-hover"], hasShadow: true });
        });

        const loggerFilter = page.locator("#probe-logger-filter");
        await loggerFilter.hover();
        await expect.poll(async () => {
            const s = await readButtonStyles(loggerFilter);
            return { border: s.borderTopColor, bg: s.backgroundColor };
        }).toEqual({ border: tokens["--jhs-accent"], bg: tokens["--jhs-surface-2"] });
        const loggerFilterActive = await readButtonStyles(page.locator("#probe-logger-filter-active"));
        expect(loggerFilterActive.borderTopColor).toBe(tokens["--jhs-accent"]);
        expect(loggerFilterActive.backgroundColor).toBe(tokens["--jhs-accent-tint"]);
        await withActivePress(page, loggerFilter, async () => {
            await expect.poll(async () => {
                const s = await readButtonStyles(loggerFilter);
                return { bg: s.backgroundColor, hasShadow: s.boxShadow !== "none" };
            }).toEqual({ bg: tokens["--jhs-surface-hover"], hasShadow: true });
        });

        // Folder picker 4 non-.jhs-btn buttons.
        const crumbBtn = page.locator("#probe-crumb");
        expect((await readButtonStyles(crumbBtn)).paddingLeft).toBe("8px");
        await crumbBtn.hover();
        await expect.poll(async () => {
            const s = await readButtonStyles(crumbBtn);
            return { bg: s.backgroundColor, border: s.borderTopColor };
        }).toEqual({ bg: tokens["--jhs-surface-hover"], border: tokens["--jhs-border"] });
        expect((await readButtonStyles(page.locator("#probe-crumb-current"))).color).toBe(tokens["--jhs-text"]);

        const pinJump = page.locator("#probe-pin-jump");
        expect((await readButtonStyles(pinJump)).paddingLeft).toBe("8px");
        await pinJump.hover();
        await expect.poll(async () => {
            const s = await readButtonStyles(pinJump);
            return { bg: s.backgroundColor, color: s.color };
        }).toEqual({ bg: tokens["--jhs-surface-hover"], color: tokens["--jhs-accent"] });

        const pinRemove = page.locator("#probe-pin-remove");
        expect((await readButtonStyles(pinRemove)).borderLeftWidth).toBe("1px");
        await pinRemove.hover();
        await expect.poll(async () => {
            const s = await readButtonStyles(pinRemove);
            return { bg: s.backgroundColor, color: s.color };
        }).toEqual({ bg: tokens["--jhs-danger-tint"], color: tokens["--jhs-danger-text"] });

        const rowEnter = page.locator("#probe-row-enter");
        expect((await readButtonStyles(rowEnter)).paddingLeft).toBe("8px");
        await rowEnter.hover();
        await expect.poll(async () => (await readButtonStyles(rowEnter)).color).toBe(tokens["--jhs-accent"]);

        // Image viewer close/nav padding and disabled state.
        const viewerClose = await readButtonStyles(page.locator("#probe-viewer-close"));
        expect(viewerClose.paddingLeft).toBe("0px");
        expect(viewerClose.paddingTop).toBe("0px");
        const viewerPrev = await readButtonStyles(page.locator("#probe-viewer-prev"));
        expect(viewerPrev.paddingLeft).toBe("0px");
        expect(viewerPrev.cursor).toBe("default");
        expect(viewerPrev.opacity).toBe("0.45");
        expect(viewerPrev.backgroundColor).toBe(tokens["--jhs-overlay"]);

        // Toast close hover and active states.
        const toastClose = page.locator("#probe-toast-close");
        const toastBaseBg = (await readButtonStyles(toastClose)).backgroundColor;
        await toastClose.hover();
        await expect.poll(async () => (await readButtonStyles(toastClose)).backgroundColor).not.toBe(toastBaseBg);
        await withActivePress(page, toastClose, async () => {
            await expect.poll(async () => {
                const s = await readButtonStyles(toastClose);
                return { bg: s.backgroundColor, hasShadow: s.boxShadow !== "none" };
            }).toEqual({ bg: tokens["--jhs-surface-hover"], hasShadow: true });
        });
    } finally {
        await page.locator("#jhs-reset-audit-probes").evaluate((el) => el.remove());
    }

    assertZeroErrors();
});

test("mobile shared feedback UI probes keep reset-safe hover, active, and disabled states", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "mobile project verifies shared UI probes without desktop list");
    const { assertZeroErrors } = await boot115Page(page, context, {
        realFeedback: true,
        settingsSeed: buildSettingsBridgeSeed(),
        cacheSeed: buildPublicMetaCacheSeed(),
    });
    await assertHostResetActive(page);
    await page.emulateMedia({ reducedMotion: "reduce" });

    const tokens = await resolveTokenColors(page, [
        "--jhs-accent",
        "--jhs-accent-tint",
        "--jhs-surface-2",
        "--jhs-surface-hover",
        "--jhs-overlay",
    ]);

    await page.evaluate(() => {
        const host = document.createElement("div");
        host.id = "jhs-mobile-ui-probes";
        host.innerHTML = `
            <div class="toastify jhs-toast jhs-toast--error" style="position:fixed;top:16px;left:16px;z-index:9999999;">
                <span class="jhs-toast__message">提示消息</span>
                <button type="button" class="toast-close" id="mobile-toast-close">×</button>
            </div>
            <div class="console-logger-container" style="right:16px;bottom:16px;">
                <div class="console-logger-window" style="height:auto;width:300px;">
                    <div class="console-logger-filters">
                        <button type="button" class="console-logger-filter" id="mobile-logger-filter">警告</button>
                        <button type="button" class="console-logger-filter active" id="mobile-logger-filter-active">全部</button>
                    </div>
                </div>
            </div>
            <div class="jhs-image-viewer" style="position:fixed;top:120px;left:16px;width:180px;height:64px;z-index:9999999;">
                <button type="button" class="jhs-btn jhs-image-viewer-close" id="mobile-viewer-close">×</button>
                <button type="button" class="jhs-btn jhs-image-viewer-nav jhs-image-viewer-prev" id="mobile-viewer-prev" disabled>&lt;</button>
            </div>
        `;
        document.body.append(host);
    });

    try {
        const toastClose = page.locator("#mobile-toast-close");
        const toastBaseBg = (await readButtonStyles(toastClose)).backgroundColor;
        await toastClose.hover();
        await expect.poll(async () => (await readButtonStyles(toastClose)).backgroundColor).not.toBe(toastBaseBg);
        await withActivePress(page, toastClose, async () => {
            await expect.poll(async () => {
                const s = await readButtonStyles(toastClose);
                return { bg: s.backgroundColor, hasShadow: s.boxShadow !== "none" };
            }).toEqual({ bg: tokens["--jhs-surface-hover"], hasShadow: true });
        });

        const loggerFilter = page.locator("#mobile-logger-filter");
        await loggerFilter.hover();
        await expect.poll(async () => {
            const s = await readButtonStyles(loggerFilter);
            return { border: s.borderTopColor, bg: s.backgroundColor };
        }).toEqual({ border: tokens["--jhs-accent"], bg: tokens["--jhs-surface-2"] });
        const activeFilter = await readButtonStyles(page.locator("#mobile-logger-filter-active"));
        expect(activeFilter.borderTopColor).toBe(tokens["--jhs-accent"]);
        expect(activeFilter.backgroundColor).toBe(tokens["--jhs-accent-tint"]);
        await withActivePress(page, loggerFilter, async () => {
            await expect.poll(async () => {
                const s = await readButtonStyles(loggerFilter);
                return { bg: s.backgroundColor, hasShadow: s.boxShadow !== "none" };
            }).toEqual({ bg: tokens["--jhs-surface-hover"], hasShadow: true });
        });

        const viewerClose = await readButtonStyles(page.locator("#mobile-viewer-close"));
        expect(viewerClose.paddingLeft).toBe("0px");
        expect(viewerClose.paddingTop).toBe("0px");
        const viewerPrev = await readButtonStyles(page.locator("#mobile-viewer-prev"));
        expect(viewerPrev.paddingLeft).toBe("0px");
        expect(viewerPrev.cursor).toBe("default");
        expect(viewerPrev.opacity).toBe("0.45");
        expect(viewerPrev.backgroundColor).toBe(tokens["--jhs-overlay"]);
    } finally {
        await page.locator("#jhs-mobile-ui-probes").evaluate((el) => el.remove());
    }

    assertZeroErrors();
});

function buildCustomModern115Html(rows) {
    const itemsHtml = rows.map((row, idx) => `
      <div class="file-list-item" data-file-id="${row.fileId}" data-index="${idx}">
        <div class="group relative cursor-pointer transition-colors file-list-item"${row.isFolder ? ` data-netdisk-folder-cid="${row.fileId}"` : ""}>
          <div data-netdisk-list-row="true" class="flex items-center">
            <div class="drag-handle"></div>
            <label class="checkbox-area sel-label"><input type="checkbox" /></label>
            <div class="flex-shrink-0 w-10"><img class="w-8 h-8 object-contain" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32'/%3E" alt="" /></div>
            <div class="flex-1 min-w-0 px-4 pl-2">
              <div class="flex flex-col justify-center">
                <div data-netdisk-name-line="true">
                  <div class="file-name-responsive" title="${row.name}"><span>${row.name}</span></div>
                </div>
              </div>
            </div>
            <div data-netdisk-size="true">${row.isFolder ? "-" : "2.1 GB"}</div>
            <div data-netdisk-type="true">${row.isFolder ? "文件夹" : "视频"}</div>
            <div data-netdisk-time="true">2026-12-30</div>
          </div>
          <div class="hidden group-hover:flex absolute left-0 right-0" data-hover-ops="true">
            <div class="flex items-center bg-white">
              <div data-menu-action="download"><button type="button" class="group/operation-button">下载</button></div>
              <div data-menu-action="rename"><button type="button" class="group/operation-button">重命名</button></div>
              <div data-menu-action="delete"><button type="button" class="group/operation-button">删除</button></div>
            </div>
          </div>
        </div>
      </div>`).join("");
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>115生活 - 全部文件</title>
<style>
  ${HOST_RESET_CSS}
  body { margin: 0; font-family: system-ui, sans-serif; }
  .hidden { display: none; }
  .relative { position: relative; }
  .flex { display: flex; }
  .items-center { align-items: center; }
  .justify-between { justify-content: space-between; }
  .file-list-wrap { display: block; width: 100%; }
  .file-list-item { box-sizing: border-box; }
  [data-netdisk-list-row="true"] { display: flex; align-items: center; gap: 8px; padding: 8px 16px; min-height: 44px; }
  [data-netdisk-toolbar="true"] { display: flex; align-items: center; justify-content: space-between; width: 100%; padding: 8px 16px; box-sizing: border-box; }
  .toolbar-group { display: flex; align-items: center; gap: 8px; }
  [data-netdisk-toolbar="true"] .relative > button:not(#n1):not(#n2):not(#n3) { box-sizing: border-box; display: inline-flex; align-items: center; height: 32px; padding: 0 12px; }
  [data-jhs-mock-context-menu="true"] button[data-menu-action]:not(#m1):not(#m2):not(#m3) { box-sizing: border-box; display: flex; align-items: center; gap: 12px; width: 100%; min-height: 28px; padding: 6px 12px; font-family: system-ui, sans-serif; font-size: 13px; text-align: left; white-space: nowrap; }
  [data-jhs-mock-context-menu="true"] button[data-menu-action] svg { flex: none; width: 16px; height: 16px; }
</style>
</head>
<body>
<div id="app">
  <div class="toolbar-shell" style="position:relative;">
    <div data-netdisk-toolbar="true" class="flex items-center justify-between w-full">
      <div class="toolbar-group flex items-center">
        <div class="relative"><button type="button" data-netdisk-upload-trigger="true">上传</button></div>
        <div class="relative"><button type="button">+ 新建</button></div>
      </div>
      <div class="toolbar-group flex items-center">
        <button type="button" data-netdisk-view="list"><i class="icon-file-model ifm-list blue"></i></button>
        <button type="button" data-netdisk-view="grid"><i class="icon-file-model ifm-thumb"></i></button>
      </div>
    </div>
  </div>
  <div data-netdisk-keyboard="true" id="netdisk-view-host">
    <div class="file-list-wrap" data-netdisk-keyboard="true" data-netdisk-list-selectable="true">${itemsHtml}</div>
  </div>
</div>
</body>
</html>`;
}

test("info card renders single column without cover, full-width stills grid, and zero requests for non-target filenames", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers info card layout and strict code filtering");
    const noCoverCode = "DEF-456";
    const cacheSeed = buildPublicMetaCacheSeed();
    cacheSeed.entries[noCoverCode] = {
        miss: false,
        source: "javbus",
        updatedAt: Date.now(),
        lastAccessAt: Date.now(),
        meta: {
            code: noCoverCode,
            title: "无封面单列测试作品",
            coverUrl: "",
            date: "2026-12-30",
            duration: "90 分钟",
            actors: ["测试演员"],
            tags: ["高清"],
            sampleImages: [],
        },
    };
    const { assertZeroErrors } = await boot115Page(page, context, {
        initialHtml: buildCustomModern115Html([
            { fileId: "9000000000000000011", name: "ABC-123.mp4" },
            { fileId: "9000000000000000012", name: "DEF-456.mp4" },
            { fileId: "9000000000000000013", name: "Dune.2021.2160p.HDR10.BluRay.REMUX.HEVC.mkv" },
            { fileId: "9000000000000000014", name: "emby-ailg-115-4.9(1).mp4" },
        ]),
        settingsSeed: buildSettingsBridgeSeed({ oneOneFiveWebInfoMode: "full", oneOneFiveWebInfoTarget: "all" }),
        cacheSeed,
    });

    const cards = page.locator(".jhs-115-info-card");
    await expect(cards).toHaveCount(2);

    const coverCard = cards.filter({ hasText: SAMPLE_CODE });
    await expect(coverCard).toHaveAttribute("data-has-cover", "true");
    const stillsLayout = await coverCard.locator(".jhs-115-info-card__stills").evaluate((el) => {
        const s = getComputedStyle(el);
        return {
            parentIsCard: el.parentElement?.classList.contains("jhs-115-info-card") ?? false,
            gridColumn: s.gridColumn,
            gridColumnStart: s.gridColumnStart,
            gridColumnEnd: s.gridColumnEnd,
        };
    });
    expect(stillsLayout.parentIsCard).toBe(true);
    expect(stillsLayout.gridColumnStart).toBe("1");
    expect(stillsLayout.gridColumnEnd).toBe("-1");

    const noCoverCard = cards.filter({ hasText: noCoverCode });
    await expect(noCoverCard).toHaveAttribute("data-has-cover", "false");
    const noCoverColumns = await noCoverCard.evaluate((el) => {
        const s = getComputedStyle(el);
        return s.gridTemplateColumns.trim().split(/\s+/).length;
    });
    expect(noCoverColumns).toBe(1);

    const metaRequests = await page.evaluate(() =>
        window.__jhs115Test.gmRequests.filter((req) =>
            req.url.includes("javdb.com") || req.url.includes("jdforrepam.com") || req.url.includes("javbus.com"),
        ),
    );
    const nonTargetRequests = metaRequests.filter((req) =>
        /Dune|HDR10|REMUX|HEVC|emby|ailg/i.test(req.url),
    );
    expect(nonTargetRequests).toEqual([]);
    for (const req of metaRequests) {
        expect(req.url, "only the no-cover DEF-456 row may issue a javdb cover fallback").toContain(noCoverCode);
    }

    assertZeroErrors();
});

test("info card displays translated Chinese title with original title attribute in full and compact modes", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers title translation via google-translate gm-xhr");
    const originalTitle = "テスト作品のオリジナルタイトル";
    const translatedTitle = "测试作品中文译文标题";
    const cacheSeed = {
        version: 1,
        entries: {
            [SAMPLE_CODE]: {
                miss: false,
                source: "javbus",
                updatedAt: Date.now(),
                lastAccessAt: Date.now(),
                meta: {
                    code: SAMPLE_CODE,
                    title: originalTitle,
                    coverUrl: COVER_URL,
                    date: "2026-12-30",
                    actors: ["三上悠亚"],
                    tags: ["单体作品"],
                    sampleImages: [{ thumb: STILL_URL, url: STILL_URL }],
                },
            },
        },
    };
    const { assertZeroErrors } = await boot115Page(page, context, {
        settingsSeed: buildSettingsBridgeSeed(
            { oneOneFiveWebInfoMode: "full", oneOneFiveWebInfoTarget: "all" },
            { translateTitle: true },
        ),
        cacheSeed,
        translateText: translatedTitle,
    });

    const card = page.locator(".jhs-115-info-card");
    const titleEl = card.locator(".jhs-115-info-card__title");
    await expect(titleEl).toHaveText(translatedTitle);
    await expect(titleEl).toHaveAttribute("title", originalTitle);
    await expect(titleEl).toHaveAttribute("data-jhs-translated", "true");

    await page.evaluate(
        ({ key, seed }) => window.__jhs115Test.emitRemoteGm(key, seed),
        {
            key: SETTINGS_KEY,
            seed: buildSettingsBridgeSeed(
                { oneOneFiveWebInfoMode: "compact", oneOneFiveWebInfoTarget: "all" },
                { translateTitle: true },
            ),
        },
    );
    await expect(card).toHaveAttribute("data-mode", "compact");
    await expect(titleEl).toHaveText(translatedTitle);
    await expect(titleEl).toHaveAttribute("title", originalTitle);

    const translateRequests = await page.evaluate(() =>
        window.__jhs115Test.gmRequests.filter((req) => req.url.includes("translate-pa.googleapis.com")),
    );
    expect(translateRequests.length).toBeGreaterThanOrEqual(1);

    assertZeroErrors();
});

test("rate-limit 429 shows cooldown notice without misleading skip wording and formats skip-only branch", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers rate-limit notice branches");
    const { assertZeroErrors } = await boot115Page(page, context, {
        realFeedback: true,
        settingsSeed: buildSettingsBridgeSeed({ oneOneFiveWebInfoMode: "compact", oneOneFiveWebInfoTarget: "all" }),
        cacheSeed: { version: 1, entries: {} },
        rateLimitMeta: { retryAfterSeconds: 15 },
    });

    const toast = page.locator(".toastify.jhs-toast");
    await expect(toast).toContainText("已自动暂停并冷却约 15 秒");
    await expect(toast).not.toContainText("已跳过当前条目");

    const skipNotice = formatRateLimitNotice({ domain: "javdb.com", remainingSeconds: 0 });
    expect(skipNotice).toContain("已跳过当前条目的该源请求");
    expect(skipNotice).not.toContain("冷却约");
    expect(skipNotice).not.toContain("0 秒");

    assertZeroErrors();
});

test("template organize dialog keeps footer visible at 1280x768 with scrollable body and collapsed mode priority", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers 768p template organize dialog layout");
    const { assertZeroErrors } = await boot115Page(page, context, {
        realFeedback: true,
        mock115Api: true,
        settingsSeed: buildSettingsBridgeSeed({
            enable115WebContextMenu: true,
            enable115WebMenuOrganize: true,
        }),
        cacheSeed: buildPublicMetaCacheSeed(),
    });
    const originalViewport = page.viewportSize();
    await page.setViewportSize({ width: 1280, height: 768 });
    try {
        await openMockContextMenu(page, 0);
        await page.locator('[data-jhs-mock-context-menu="true"] [data-jhs-menu-id="organize"]').click();

        const dialog = page.locator(".jhs-115-torg");
        await expect(dialog).toBeVisible();

        const orderDetails = dialog.locator(".jhs-115-torg__order-details");
        await expect(orderDetails).toHaveCount(1);
        await expect(orderDetails).not.toHaveAttribute("open", /.*/);

        const bodyEl = dialog.locator(".jhs-115-torg__body");
        const bodyOverflow = await bodyEl.evaluate((el) => getComputedStyle(el).overflowY);
        expect(bodyOverflow).toBe("auto");

        const footer = dialog.locator(".jhs-115-torg__footer");
        await expect(footer).toBeVisible();
        const footerBox = await footer.boundingBox();
        expect(footerBox).not.toBeNull();
        expect(footerBox.y).toBeGreaterThanOrEqual(0);
        expect(footerBox.y + footerBox.height).toBeLessThanOrEqual(768);

        await orderDetails.locator("summary").click();
        await expect(orderDetails).toHaveAttribute("open", "");
        const expandedFooterBox = await footer.boundingBox();
        expect(expandedFooterBox).not.toBeNull();
        expect(expandedFooterBox.y + expandedFooterBox.height).toBeLessThanOrEqual(768);

        await footer.locator("button", { hasText: "关闭" }).click();
        await expect(dialog).toHaveCount(0);

        assertZeroErrors();
    } finally {
        if (originalViewport) await page.setViewportSize(originalViewport);
    }
});

test("inline PotPlayer mounts inside native hover action bar with play icon and label", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers inline PotPlayer inner bar integration");
    const { assertZeroErrors } = await boot115Page(page, context, {
        settingsSeed: buildSettingsBridgeSeed({ oneOneFiveWebInfoMode: "off" }),
        cacheSeed: buildPublicMetaCacheSeed(),
    });

    const potBtn = page.locator(".jhs-115-potplayer-btn");
    await expect(potBtn).toHaveCount(1);
    await expect(potBtn).toHaveAttribute("data-jhs-potplayer-host", "inner");
    await expect(potBtn.locator('svg[data-jhs-icon="play"]')).toHaveCount(1);
    await expect(potBtn).toContainText("PotPlayer");

    const isInsideInnerBar = await potBtn.evaluate((btn) =>
        Boolean(btn.parentElement?.matches('[data-hover-ops="true"] > div.flex.items-center.bg-white') && btn.parentElement.firstElementChild === btn),
    );
    expect(isInsideInnerBar).toBe(true);

    assertZeroErrors();
});

test("smart actor archive dialog keeps UI fixes, banners, and batch create cancel flow", async ({ page, context }, testInfo) => {
    const { assertZeroErrors } = await boot115Page(page, context, {
        realFeedback: true,
        mock115Api: true,
        settingsSeed: buildSettingsBridgeSeed(
            {
                enable115WebContextMenu: true,
                enable115WebMenuSmartActor: true,
            },
            {
                enable115ActorFolderMatch: false,
                oneOneFiveActorFolderRoot: "/演员库",
                oneOneFiveOfflineFolderId: "",
                oneOneFiveActorAliases: "",
            },
        ),
        cacheSeed: buildPublicMetaCacheSeed(),
    });
    await assertHostResetActive(page);
    await page.emulateMedia({ reducedMotion: "reduce" });

    if (testInfo.project.name === "mobile") {
        // Mobile viewport (<768px) intentionally unloads the desktop list context menu; probe stylesheet geometry directly.
        const mobileProbe = await page.evaluate((cssText) => {
            const style = document.createElement("style");
            style.textContent = cssText;
            document.head.append(style);
            const host = document.createElement("div");
            host.className = "jhs-115-sarch jhs-ui";
            const sel = document.createElement("select");
            const opt = document.createElement("option");
            opt.value = "pending";
            opt.textContent = "移至指定目录";
            sel.append(opt);
            const table = document.createElement("table");
            table.className = "jhs-115-sarch__table";
            const tr = document.createElement("tr");
            const td = document.createElement("td");
            td.className = "jhs-115-sarch__code";
            td.textContent = "ABC-123";
            tr.append(td);
            table.append(tr);
            host.append(sel, table);
            document.body.append(host);
            const sStyle = getComputedStyle(sel);
            const cStyle = getComputedStyle(td);
            const res = {
                paddingRight: parseFloat(sStyle.paddingRight),
                minWidth: parseFloat(sStyle.minWidth),
                minHeight: parseFloat(sStyle.minHeight),
                codeWhiteSpace: cStyle.whiteSpace,
            };
            host.remove();
            style.remove();
            return res;
        }, ONE115_WEB_SMART_ARCHIVE_STYLES);
        expect(mobileProbe.paddingRight).toBeGreaterThanOrEqual(24);
        expect(mobileProbe.minWidth).toBeGreaterThanOrEqual(100);
        expect(mobileProbe.minHeight).toBeGreaterThanOrEqual(44);
        expect(mobileProbe.codeWhiteSpace).toBe("nowrap");
        assertZeroErrors();
        return;
    }

    await openMockContextMenu(page, 0);
    const smartActorItem = page.locator('[data-jhs-menu-id="smartActor"]');
    await expect(smartActorItem).toBeVisible();
    await smartActorItem.click();

    const archiveDialog = page.locator(".jhs-115-sarch");
    await expect(archiveDialog).toBeVisible();

    // No duplicate <h3> title inside dialog body
    await expect(archiveDialog.locator("h3.jhs-115-sarch__title")).toHaveCount(0);

    // <select> has right padding & minimum width; code cell does not wrap
    const geometry = await archiveDialog.evaluate((root) => {
        const select = root.querySelector("select");
        const codeCell = root.querySelector(".jhs-115-sarch__code");
        const sStyle = select ? getComputedStyle(select) : null;
        const cStyle = codeCell ? getComputedStyle(codeCell) : null;
        return {
            selectPaddingRight: sStyle ? parseFloat(sStyle.paddingRight) : 0,
            selectMinWidth: sStyle ? parseFloat(sStyle.minWidth) : 0,
            codeWhiteSpace: cStyle ? cStyle.whiteSpace : "",
        };
    });
    expect(geometry.selectPaddingRight).toBeGreaterThanOrEqual(24);
    expect(geometry.selectMinWidth).toBeGreaterThanOrEqual(100);
    expect(geometry.codeWhiteSpace).toBe("nowrap");

    // Unmatched policy dropdown keeps only pending & skip
    const unmatchedOptions = await archiveDialog.locator("[data-jhs-archive-unmatched-policy] option").evaluateAll((els) =>
        els.map((el) => ({ value: el.value, text: el.textContent })),
    );
    expect(unmatchedOptions).toEqual([
        { value: "pending", text: "移至指定目录" },
        { value: "skip", text: "跳过" },
    ]);

    // Banner for disabled actor folder match opens main site settings via GM_openInTab
    const banners = archiveDialog.locator(".jhs-115-sarch__banners");
    await expect(banners).toContainText("未开启");
    await archiveDialog.locator("[data-jhs-archive-open-settings]").click();
    const openCalls = await page.evaluate(() => window.__jhs115Test.openInTabCalls);
    expect(openCalls.length).toBeGreaterThanOrEqual(1);
    expect(openCalls[openCalls.length - 1].url).toBe("https://javdb.com/");

    // Default-checked unmatched actor row triggers batch create dialog; cancel preserves state with zero writes
    const rowCheck = archiveDialog.locator('[data-jhs-archive-check="9000000000000000001"]');
    await expect(rowCheck).toBeChecked();
    await archiveDialog.locator("[data-jhs-archive-run]").click();

    const createDialog = page.locator('[data-jhs-create-dialog="true"]');
    await expect(createDialog).toBeVisible();
    await createDialog.locator('[data-jhs-create-cancel="true"]').click();
    await expect(createDialog).toHaveCount(0);
    await expect(rowCheck).toBeChecked();
    await expect(archiveDialog.locator(".jhs-115-sarch__status")).toContainText("已取消新建演员目录，未执行归档");

    assertZeroErrors();
});

test("quick settings popover switches stay grid right-aligned and survive host checkbox reset with forced-colors probes", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers quick popover switch alignment and forced-colors states");
    const { assertZeroErrors } = await boot115Page(page, context, {
        settingsSeed: buildSettingsBridgeSeed({
            enable115WebContextMenu: true,
        }),
        cacheSeed: buildPublicMetaCacheSeed(),
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.evaluate(() => {
        const style = document.createElement("style");
        style.id = "mock-host-checkbox-reset";
        style.textContent = 'input[type="checkbox"] { padding: 0; margin: 0; }';
        document.head.append(style);
    });

    await page.locator("[data-jhs-115-quick-trigger='true']").click();
    const popover = page.locator("[data-jhs-115-quick-popover='true']");
    await expect(popover).toBeVisible();

    const tokens = await resolveTokenColors(page, [
        "--jhs-accent",
        "--jhs-accent-hover",
        "--jhs-accent-text-on",
        "--jhs-border",
        "--jhs-text-muted",
        "--jhs-disabled-bg",
        "--jhs-disabled-text",
    ]);

    const layout = await popover.evaluate((root) => {
        const switchInputs = [...root.querySelectorAll('input.jhs-switch.mini-switch[role="switch"]')];
        const switchRows = switchInputs.map((input) => {
            const label = input.closest("label.jhs-115-popover__row");
            const rect = input.getBoundingClientRect();
            const s = getComputedStyle(input);
            return {
                display: label ? getComputedStyle(label).display : "",
                right: rect.right,
                padding: s.padding,
                margin: s.margin,
            };
        });
        const checkLabels = [...root.querySelectorAll("label.jhs-115-popover__check")];
        const checkStates = checkLabels.map((label) => {
            const s = getComputedStyle(label);
            return {
                display: s.display,
                gridTemplateColumns: s.gridTemplateColumns,
                matchesSwitchRow: label.matches("label.jhs-115-popover__row:has(> :is(.jhs-switch, .mini-switch))"),
            };
        });
        let declaredCheckDisplay = "";
        for (const sheet of document.styleSheets) {
            try {
                for (const rule of sheet.cssRules || []) {
                    if (rule.selectorText === ".jhs-115-popover__check") {
                        declaredCheckDisplay = rule.style?.display || "";
                    }
                }
            } catch {}
        }
        return { switchRows, checkStates, declaredCheckDisplay };
    });

    expect(layout.switchRows).toHaveLength(4);
    for (const row of layout.switchRows) {
        expect(row.display).toBe("grid");
        expect(row.padding).toBe("2px");
        expect(row.margin).toBe("0px");
    }
    const maxRight = Math.max(...layout.switchRows.map((r) => r.right));
    const minRight = Math.min(...layout.switchRows.map((r) => r.right));
    expect(maxRight - minRight, "4 top-level switches share right edge within 1px").toBeLessThanOrEqual(1);

    expect(layout.declaredCheckDisplay).toBe("inline-flex");
    expect(layout.checkStates).toHaveLength(8);
    for (const state of layout.checkStates) {
        // Parent .jhs-115-popover__menu-grid is display:grid, blockifying inline-flex to flex per CSS Display spec.
        expect(state.display).toBe("flex");
        expect(state.gridTemplateColumns).toBe("none");
        expect(state.matchesSwitchRow).toBe(false);
    }

    const switchEl = popover.locator('input.jhs-switch[data-setting-key="enable115WebActressAvatar"]');
    const readSwitchState = () => switchEl.evaluate((el) => {
        const s = getComputedStyle(el);
        const k = getComputedStyle(el, "::before");
        return {
            padding: s.padding,
            margin: s.margin,
            cursor: s.cursor,
            border: s.borderTopColor,
            bg: s.backgroundColor,
            knobBg: k.backgroundColor,
            knobBorder: k.borderTopColor,
            knobBorderStyle: k.borderTopStyle,
            transform: k.transform,
            outlineStyle: s.outlineStyle,
            outlineWidth: s.outlineWidth,
        };
    });

    // Unchecked base -> checked knob position -> hover -> focus-visible -> disabled.
    await switchEl.evaluate((el) => { el.checked = false; el.disabled = false; el.blur(); });
    await page.mouse.move(0, 0);
    const offBase = await readSwitchState();
    expect(offBase.cursor).toBe("pointer");
    expect(offBase.padding).toBe("2px");
    expect(offBase.margin).toBe("0px");
    await switchEl.hover();
    await expect.poll(async () => (await readSwitchState()).border).toBe(tokens["--jhs-text-muted"]);

    await switchEl.evaluate((el) => { el.checked = true; el.blur(); });
    await page.mouse.move(0, 0);
    const onBase = await readSwitchState();
    expect(onBase.transform).toBe("matrix(1, 0, 0, 1, 18, 0)");
    expect(onBase.bg).toBe(tokens["--jhs-accent"]);
    expect(onBase.knobBg).toBe(tokens["--jhs-accent-text-on"]);
    await switchEl.hover();
    await expect.poll(async () => (await readSwitchState()).bg).toBe(tokens["--jhs-accent-hover"]);

    await page.mouse.move(0, 0);
    await triggerFocusVisible(page, switchEl);
    await expect.poll(async () => {
        const s = await readSwitchState();
        return { outlineStyle: s.outlineStyle, outlineWidth: s.outlineWidth, border: s.border };
    }).toEqual({ outlineStyle: "solid", outlineWidth: "2px", border: tokens["--jhs-accent"] });

    await switchEl.evaluate((el) => { el.disabled = true; el.blur(); });
    const disabledState = await readSwitchState();
    expect(disabledState.cursor).toBe("not-allowed");
    expect(disabledState.border).toBe(tokens["--jhs-border"]);
    expect(disabledState.bg).toBe(tokens["--jhs-disabled-bg"]);
    expect(disabledState.knobBg).toBe(tokens["--jhs-disabled-text"]);

    // Forced-colors active system color probes.
    await page.emulateMedia({ forcedColors: "active" });
    const sysColors = await page.evaluate(() => {
        const resolve = (prop, value) => {
            const probeEl = document.createElement("span");
            probeEl.style.setProperty(prop, value);
            probeEl.style.position = "fixed";
            probeEl.style.pointerEvents = "none";
            document.body.append(probeEl);
            const computed = getComputedStyle(probeEl).getPropertyValue(prop);
            probeEl.remove();
            return computed;
        };
        return {
            canvas: resolve("background-color", "Canvas"),
            buttonText: resolve("color", "ButtonText"),
            highlight: resolve("color", "Highlight"),
            grayText: resolve("color", "GrayText"),
        };
    });

    await switchEl.evaluate((el) => { el.disabled = false; el.checked = false; el.blur(); });
    await page.mouse.move(0, 0);
    expect(await readSwitchState()).toMatchObject({
        padding: "2px",
        margin: "0px",
        border: sysColors.buttonText,
        bg: sysColors.canvas,
        knobBg: sysColors.buttonText,
        knobBorder: sysColors.buttonText,
        knobBorderStyle: "solid",
    });
    await switchEl.hover();
    await expect.poll(async () => (await readSwitchState()).border).toBe(sysColors.highlight);

    await switchEl.evaluate((el) => { el.checked = true; el.blur(); });
    await page.mouse.move(0, 0);
    expect(await readSwitchState()).toMatchObject({
        border: sysColors.highlight,
        bg: sysColors.canvas,
        knobBg: sysColors.highlight,
        knobBorder: sysColors.highlight,
        knobBorderStyle: "solid",
    });
    await switchEl.hover();
    await expect.poll(async () => (await readSwitchState()).border).toBe(sysColors.highlight);

    await switchEl.evaluate((el) => { el.disabled = true; el.blur(); });
    await page.mouse.move(0, 0);
    expect(await readSwitchState()).toMatchObject({
        border: sysColors.grayText,
        bg: sysColors.canvas,
        knobBg: sysColors.grayText,
        knobBorder: sysColors.grayText,
        knobBorderStyle: "solid",
    });

    assertZeroErrors();
});

test("template organize strip mode auto-loads flat folder tree, falls back to default template, and renames via files/edit", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-wide", "desktop-wide covers end-to-end strip tree lazy-load and rename");
    const folderId = "9000000000000000099";
    const { assertZeroErrors } = await boot115Page(page, context, {
        realFeedback: true,
        mock115Api: true,
        mock115Directories: {
            "0": [{ cid: folderId, pid: "0", n: "SSIS-105" }],
            [folderId]: [
                { fid: "9000000000000000101", pid: folderId, n: "SSIS-105-A.mp4", s: 2 * 1024 * 1024 * 1024 },
                { fid: "9000000000000000102", pid: folderId, n: "SSIS-105-B.mp4", s: 2 * 1024 * 1024 * 1024 },
            ],
        },
        initialHtml: buildCustomModern115Html([
            { fileId: folderId, name: "SSIS-105", isFolder: true },
        ]),
        settingsSeed: buildSettingsBridgeSeed(
            {
                enable115WebContextMenu: true,
                enable115WebMenuOrganize: true,
                oneOneFiveOrgOrder: ["original", "code", "strip", "actor", "custom"],
            },
            {
                oneOneFiveRenameTemplate: "${actor}-${code}${suffix}",
            },
        ),
        cacheSeed: { version: 1, entries: {} },
    });

    // Check explicit warning banner when template uses missing metadata variables (e.g. ${actor}).
    await openMockContextMenu(page, 0);
    await page.locator('[data-jhs-mock-context-menu="true"] [data-jhs-menu-id="organize"]').click();
    const warnDialog = page.locator(".jhs-115-torg");
    await expect(warnDialog).toBeVisible();
    await warnDialog.locator(".jhs-115-torg__order-details summary").click();
    await warnDialog.locator('[data-jhs-org-move-up="strip"]').click();
    await warnDialog.locator('[data-jhs-org-move-up="strip"]').click();
    await expect(warnDialog.locator('[data-jhs-org-meta-warning="true"]')).toBeVisible();
    await expect(warnDialog.locator('[data-jhs-org-meta-warning="true"]')).toContainText("actor");
    await warnDialog.locator(".jhs-115-torg__footer button", { hasText: "关闭" }).click();
    await expect(warnDialog).toHaveCount(0);

    // Switch back to empty template to verify default ${code}${suffix} fallback and end-to-end rename.
    await page.evaluate(
        ({ key, seed }) => {
            const raw = window.localStorage.getItem(`__jhs_fixture_gm_${key}`);
            const currentSeq = raw ? (JSON.parse(raw).seq || 0) : 0;
            window.__jhs115Test.emitRemoteGm(key, { ...seed, seq: currentSeq + 1 });
        },
        {
            key: SETTINGS_KEY,
            seed: buildSettingsBridgeSeed(
                {
                    enable115WebContextMenu: true,
                    enable115WebMenuOrganize: true,
                    oneOneFiveOrgOrder: ["strip", "original", "code", "actor", "custom"],
                },
                {
                    oneOneFiveRenameTemplate: "",
                },
            ),
        },
    );

    await openMockContextMenu(page, 0);
    await page.locator('[data-jhs-mock-context-menu="true"] [data-jhs-menu-id="organize"]').click();

    const dialog = page.locator(".jhs-115-torg");
    await expect(dialog).toBeVisible();

    const row = dialog.locator(`[data-jhs-org-row="${folderId}"]`);
    await expect(row).toContainText("待执行（含待改名 2 项）");

    const listCalls = await page.evaluate((cid) =>
        window.__jhs115Test.apiCalls.filter((c) => c.url.includes("webapi.115.com/files?") && c.url.includes(`cid=${cid}`)),
    folderId);
    expect(listCalls.length).toBeGreaterThanOrEqual(1);

    await dialog.locator('[data-jhs-org-run="true"]').click();
    await expect(row).toContainText("已去外壳删空夹并改名 2 项");

    const renameCalls = await page.evaluate(() =>
        window.__jhs115Test.apiCalls.filter((c) => c.url.startsWith("https://webapi.115.com/files/edit")),
    );
    const renamedFiles = renameCalls
        .map((c) => new URLSearchParams(c.body).get("file_name"))
        .sort();
    expect(renamedFiles).toEqual(["SSIS-105-cd1.mp4", "SSIS-105-cd2.mp4"]);

    await dialog.locator(".jhs-115-torg__footer button", { hasText: "关闭" }).click();
    await expect(dialog).toHaveCount(0);

    assertZeroErrors();
});
