import { test, expect } from "@playwright/test";
import { injectUserscriptRuntime } from "../harness/runtime.js";
import { injectRealLayer } from "../harness/real-layer.js";

test.beforeEach(({}, info) => {
    test.skip(!["desktop-wide", "mobile"].includes(info.project.name), "desktop-wide and mobile cover 115.com web enhancements");
});

const ONE115_URL = "https://115.com/storage/allfiles?cid=0&mode=wangpan";
const SETTINGS_KEY = "jhs_one115_web_settings_v1";
const PUBLIC_META_CACHE_KEY = "jhs_one15_public_meta_cache_v1";
const COVER_URL = "https://pics.jhs-fixture.example/abc-123-cover.png";
const STILL_URL = "https://pics.jhs-fixture.example/abc-123-still-1.png";
const SAMPLE_CODE = "ABC-123";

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
  body { margin: 0; font-family: system-ui, sans-serif; }
  .hidden { display: none; }
  .file-list-wrap { display: block; width: 100%; }
  .file-list-item { box-sizing: border-box; }
  [data-netdisk-list-row="true"] { display: flex; align-items: center; gap: 8px; padding: 8px 16px; min-height: 44px; }
  [data-netdisk-toolbar="true"] { display: flex; align-items: center; justify-content: space-between; width: 100%; padding: 8px 16px; box-sizing: border-box; }
  .toolbar-group { display: flex; align-items: center; gap: 8px; }
</style>
</head>
<body>
<div id="app">
  <div class="toolbar-shell" style="position:relative;">
    <div class="absolute top-0 left-0 right-0 bg-white z-10 hidden" data-multiselect-overlay="true"></div>
    <div data-netdisk-toolbar="true" class="flex items-center justify-between w-full pl-6 pr-5">
      <div class="toolbar-group flex items-center space-x-2.5">
        <button type="button" data-netdisk-upload-trigger="true">上传</button>
        <button type="button">新建</button>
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

async function boot115Page(page, context, { settingsSeed = null, cacheSeed = null, realFeedback = false, initialHtml = null } = {}) {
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
                ({ settingsKey, settingsSeed, cacheKey, cacheSeed, pngBase64 }) => {
                    const listeners = new Map();
                    let nextListenerId = 1;

                    window.__jhs115Test = {
                        gmSetCalls: [],
                        openInTabCalls: [],
                        clipboardWrites: [],
                        imageRequests: [],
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
                        if (rawUrl.startsWith("https://pics.jhs-fixture.example/")) {
                            window.__jhs115Test.imageRequests.push({ url: rawUrl, responseType: options.responseType });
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
                        return previousGmXhr?.(options);
                    };
                },
                {
                    settingsKey: SETTINGS_KEY,
                    settingsSeed,
                    cacheKey: PUBLIC_META_CACHE_KEY,
                    cacheSeed,
                    pngBase64: TINY_PNG_BASE64,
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
            btn.textContent = label;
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

    await page.locator("[data-jhs-115-quick-trigger='true']").click();
    const popover = page.locator("[data-jhs-115-quick-popover='true']");
    await expect(popover).toBeVisible();
    const box = await popover.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(318);
    expect(box?.width ?? 0).toBeLessThanOrEqual(322);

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
    await fullSettingsBtn.click();
    const openCalls = await page.evaluate(() => window.__jhs115Test.openInTabCalls);
    expect(openCalls.length).toBe(1);
    expect(openCalls[0].url).toBe("https://javdb.com/");
    await expect(page.locator(".jhs-setting-dialog")).toHaveCount(0);
    await expect(page.locator("#saveBtn")).toHaveCount(0);

    assertZeroErrors();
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
  body { margin: 0; font-family: system-ui, sans-serif; }
  .hidden { display: none; }
  [data-netdisk-toolbar="true"] { display: flex; align-items: center; justify-content: space-between; width: 100%; padding: 8px 16px; box-sizing: border-box; }
  .toolbar-group { display: flex; align-items: center; gap: 8px; }
</style>
</head>
<body><div id="app"></div></body>
</html>`;

    const { assertZeroErrors } = await boot115Page(page, context, {
        initialHtml: emptyShellHtml,
        settingsSeed: buildSettingsBridgeSeed({ oneOneFiveWebInfoMode: "off" }),
        cacheSeed: buildPublicMetaCacheSeed(),
    });

    await expect(page.locator(".jhs-115-topbar-btn")).toHaveCount(0);

    // Inject modern toolbar asynchronously after userscript boot.
    await page.evaluate(() => {
        const app = document.getElementById("app");
        app.innerHTML = `
            <div class="toolbar-shell">
                <div data-netdisk-toolbar="true">
                    <div class="toolbar-group">
                        <button type="button" data-netdisk-upload-trigger="true">上传</button>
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
                <button type="button" data-netdisk-upload-trigger="true">上传</button>
            </div>
            <div class="toolbar-group">
                <button type="button" data-netdisk-view="list"><i class="icon-file-model ifm-list blue"></i></button>
                <button type="button" data-netdisk-view="grid"><i class="icon-file-model ifm-thumb"></i></button>
            </div>
        `;
        shell.replaceChildren(nextToolbar);
    });

    await expect(page.locator(".jhs-115-topbar-btn")).toHaveCount(1);
    await expect(page.locator('[data-remounted="true"] .jhs-115-topbar-btn')).toHaveCount(1);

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

    await openMockContextMenu(page, 0);
    await expect(page.locator(".jhs-115-info-card")).toHaveCount(0);
    await expect(page.locator(".jhs-115-potplayer-btn")).toHaveCount(0);
    await expect(page.locator(".jhs-115-avatar-group")).toHaveCount(0);
    await expect(page.locator("[data-jhs-context-menu]")).toHaveCount(0);

    assertZeroErrors();
});
