import { expect, test } from "@playwright/test";
import { assertNoHorizontalOverflow, fulfillHostFixtures, injectUserscriptRuntime } from "../harness/runtime.js";
import { injectRealLayer } from "../harness/real-layer.js";

test.beforeEach(({}, info) => test.skip(
    !["desktop-wide", "mobile"].includes(info.project.name),
    "desktop-wide and mobile cover native FC2 and 123AV dual-path flows",
));

const SVG_DATA_URI = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='200'%3E%3Crect width='300' height='200' fill='%23344a5f'/%3E%3C/svg%3E";
const HASH_A = "0123456789abcdef0123456789abcdef01234567";
const HASH_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function attachErrorGuards(page) {
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.stack || error.message));
    page.on("console", (message) => {
        if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) {
            consoleErrors.push(message.text());
        }
    });
    return () => {
        expect(pageErrors, `unexpected pageerror: ${pageErrors.join("\n")}`).toEqual([]);
        expect(consoleErrors, `unexpected console.error: ${consoleErrors.join("\n")}`).toEqual([]);
    };
}

function createFc2ListHtml(cardsHtml) {
    return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>JavDB FC2 List Fixture</title>
  <style>
    .movie-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 12px; padding: 12px; }
    .movie-list .item { min-width: 0; border: 1px solid #d7dce3; border-radius: 6px; overflow: hidden; }
    .movie-list .cover img { display: block; width: 100%; height: auto; }
  </style>
</head>
<body>
  <nav id="navbar-menu-hero"><a href="/tags/fc2">FC2</a></nav>
  <main class="container">
    <section>
      <div class="container">
        <div class="movie-list">${cardsHtml}</div>
      </div>
    </section>
  </main>
</body>
</html>`;
}

function createNativeFc2DetailHtml({
    carNum = "FC2-PPV-4959150",
    title = "原生精选标题",
    seller = "TestMakerSeller",
    publishDate = "2026-08-25",
    magnetHash = HASH_A,
} = {}) {
    return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${carNum} ${title}</title>
</head>
<body>
  <main class="container px-3">
    <div class="video-detail">
      <h2 class="title is-4">
        <strong>${carNum}</strong>
        <strong class="current-title">${title}</strong>
      </h2>
      <div class="video-meta-panel">
        <div class="columns">
          <div class="column column-video-cover">
            <img src="${SVG_DATA_URI}" alt="${carNum}">
          </div>
          <div class="column column-video-info">
            <nav class="panel movie-panel-info">
              <div class="panel-block first-block">
                <strong>番號:</strong>
                <span class="value"><a data-clipboard-text="${carNum}" title="複製番號">${carNum}</a></span>
              </div>
              <div class="panel-block">
                <strong>日期:</strong>
                <span class="value">${publishDate}</span>
              </div>
              <div class="panel-block">
                <strong>賣家:</strong>
                <span class="value"><a href="/makers/seller-fixture">${seller}</a></span>
              </div>
            </nav>
          </div>
        </div>
      </div>
      <div class="tabs"><ul><li class="is-active"><a>磁力資源</a></li></ul></div>
      <div class="columns">
        <div class="column">
          <section id="magnets-content">
            <div class="item columns is-desktop">
              <div class="magnet-name column is-four-fifths">
                <a href="magnet:?xt=urn:btih:${magnetHash}" title="${carNum}.mp4">
                  <span class="name">${carNum}.mp4</span>
                  <div class="tags"><span class="tag is-warning is-small">高清</span></div>
                  <div class="meta">1.40 GB, 1 個文件</div>
                </a>
              </div>
              <div class="date column"><span class="time">${publishDate}</span></div>
            </div>
          </section>
        </div>
      </div>
      <section id="reviews"></section>
      <section class="message video-panel">
        <div class="message-header">猜你喜歡</div>
        <div class="movie-list">
          <div class="item">
            <a href="/v/interference-999" title="干扰推荐标题">
              <div class="video-title"><strong>SSIS-999</strong> <span class="current-title">干扰推荐标题</span></div>
            </a>
            <div class="panel-block"><strong>賣家:</strong><span class="value">InterferenceSeller</span></div>
          </div>
        </div>
      </section>
    </div>
  </main>
</body>
</html>`;
}

function install115MockScript(page, { hash = HASH_A, taskName = "FC2-PPV-4959150.mp4" } = {}) {
    return page.evaluate(({ hash, taskName }) => {
        window.__one115Requests = [];
        const baseGm = window.GM_xmlhttpRequest;
        window.GM_xmlhttpRequest = (options) => {
            const url = String(options.url || "");
            let parsed;
            try {
                parsed = new URL(url);
            } catch {
                return baseGm(options);
            }
            const host = parsed.hostname;
            if (!["115.com", "webapi.115.com", "lixian.115.com", "my.115.com"].includes(host)) {
                return baseGm(options);
            }
            window.__one115Requests.push({ method: options.method || "GET", url, body: options.data || "" });
            let payload = { state: true };
            if (host === "115.com" && parsed.searchParams.get("ac") === "space") {
                payload = { state: true, sign: "fixture-sign", time: 1700000000, uid: "10086" };
            } else if (host === "115.com" && parsed.searchParams.get("ac") === "add_task_url") {
                payload = { state: true, info_hash: hash, task_id: "task-115-fixture", name: taskName };
            } else if (host === "webapi.115.com" && parsed.pathname === "/files") {
                payload = {
                    state: true,
                    count: 0,
                    data: [],
                    path: [{ cid: "0", name: "根目录" }, { cid: "5193736", name: "云下载" }],
                };
            } else if (host === "lixian.115.com") {
                payload = {
                    state: true,
                    total: 1,
                    tasks: [{ info_hash: hash, name: taskName, status: 1, percentDone: 50 }],
                };
            }
            const text = JSON.stringify(payload);
            queueMicrotask(() => options.onload?.({
                status: 200,
                response: options.responseType === "text" ? text : payload,
                responseText: text,
                finalUrl: url,
                responseHeaders: "content-type: application/json",
            }));
            return { abort() {} };
        };
    }, { hash, taskName });
}

function installExternalFc2MockScript(page, { hash = HASH_B } = {}) {
    return page.evaluate((magnetHash) => {
        const prevGm = window.GM_xmlhttpRequest;
        window.GM_xmlhttpRequest = (options) => {
            const url = String(options.url || "");
            let parsed;
            try {
                parsed = new URL(url);
            } catch {
                return prevGm(options);
            }
            let body = "";
            let contentType = "text/html; charset=utf-8";
            if (parsed.hostname === "123av.com") {
                body = `<!doctype html><html><body>
                  <h1 class="watch__title">FC2-PPV-4959151 - 123AV 真实作品标题</h1>
                  <div>发布日期 2026-09-01</div>
                </body></html>`;
            } else if (parsed.hostname === "fc2ppvdb.com") {
                body = `<!doctype html><html><body>
                  <div>女優：<a href="https://fc2ppvdb.com/actresses/1">测试女优</a></div>
                  <div>販売者：<a href="https://fc2ppvdb.com/writers/1">123AV真实卖家</a></div>
                </body></html>`;
            } else if (parsed.hostname === "adult.contents.fc2.com") {
                body = "<!doctype html><html><body></body></html>";
            } else if (parsed.hostname === "u9a9.com") {
                body = `<table class="torrent-list"><tbody><tr>
                  <td></td>
                  <td><a href="/view/1">FC2-PPV-4959151 123AV 磁力</a></td>
                  <td><a href="magnet:?xt=urn:btih:${magnetHash}">magnet</a></td>
                  <td>1.50 GB</td><td>2026-09-01</td><td>5</td><td>1</td>
                </tr></tbody></table>`;
            } else if (parsed.hostname === "jdforrepam.com") {
                contentType = "application/json";
                body = JSON.stringify({ success: 1, data: { movies: [], magnets: [] } });
            } else if (parsed.hostname === "javdb.com" && parsed.pathname === "/search") {
                body = '<!doctype html><html><body><div class="movie-list"></div></body></html>';
            } else if (parsed.hostname === "javdb.com" && parsed.pathname.startsWith("/api/")) {
                contentType = "application/json";
                body = JSON.stringify({ success: 1, data: { movies: [], magnets: [] } });
            } else {
                return prevGm(options);
            }
            const isJson = contentType === "application/json" && options.responseType !== "text";
            queueMicrotask(() => options.onload?.({
                status: 200,
                response: isJson ? JSON.parse(body) : body,
                responseText: body,
                finalUrl: url,
                responseHeaders: `content-type: ${contentType}`,
            }));
            return { abort() {} };
        };
    }, hash);
}

test("1. JavDB /tags/fc2 native /v/<id> card bypasses FC2 dialog protection and opens native page via ListNavigationController", async ({ context, page }) => {
    const assertZeroErrors = attachErrorGuards(page);
    await fulfillHostFixtures(context);
    await context.route("https://javdb.com/tags/fc2**", (route) => route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: createFc2ListHtml(`
          <div class="item">
            <a href="/v/fc2-native-1" title="原生 FC2 标题">
              <div class="cover"><img src="${SVG_DATA_URI}" alt="FC2 native cover"></div>
              <div class="video-title"><strong>FC2-PPV-4959150</strong> 原生 FC2 标题</div>
              <div class="meta">2026-08-25</div>
            </a>
            <div class="tags"><a href="/tags/fc2">FC2</a></div>
          </div>
        `),
    }));
    await context.route("https://javdb.com/v/fc2-native-1**", (route) => route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: createNativeFc2DetailHtml({ title: "原生 FC2 详情标题" }),
    }));

    await page.goto("https://javdb.com/tags/fc2", { waitUntil: "domcontentloaded" });
    await injectUserscriptRuntime(page, {
        settingOverrides: {
            enableLoadReview: "no",
            enableLoadRelated: "no",
            enableLoadPreviewVideo: "no",
            enableLoadOtherSite: "no",
            autoPage: "no",
        },
        beforeUserscriptInjection: async (hostPage) => {
            await injectRealLayer(hostPage);
            await hostPage.evaluate(() => {
                window.__openedTabs = [];
                window.GM_openInTab = (url) => {
                    window.__openedTabs.push(String(url));
                    return { close() {} };
                };
            });
        },
    });

    await expect.poll(() => page.evaluate(() => window.isListPage)).toBe(true);
    await expect.poll(() => page.evaluate(() => window.unsafeWindow.pluginManager.getBean("ListPagePlugin")?.managedByFeature === true)).toBe(true);

    const card = page.locator(".movie-list .item").first();
    await expect(card).toBeVisible();
    await expect(card).not.toHaveAttribute("data-jhs-fc2-protected", "true");
    await expect(card.locator('a[data-jhs-fc2-primary="true"]')).toHaveCount(0);

    // Left click delegates through ListView -> ListNavigationController -> native iframe detail
    await card.locator(".video-title").click();
    const detailLayer = page.locator(".layui-layer-iframe");
    await expect(detailLayer).toBeVisible();
    await expect(detailLayer.locator("iframe")).toHaveAttribute("src", /https:\/\/javdb\.com\/v\/fc2-native-1/);
    await expect(page.locator(".jhs-fc2-workspace")).toHaveCount(0);

    await detailLayer.getByRole("button", { name: "关闭弹窗" }).click();
    await expect(detailLayer).toHaveCount(0);

    // Ctrl+Click opens native /v/<id> in a new tab
    await card.locator(".video-title").click({ modifiers: ["Control"] });
    await expect.poll(() => page.evaluate(() => window.__openedTabs.length)).toBe(1);
    const ctrlUrl = new URL(await page.evaluate(() => window.__openedTabs[0]));
    expect(ctrlUrl.origin + ctrlUrl.pathname).toBe("https://javdb.com/v/fc2-native-1");
    expect(ctrlUrl.searchParams.get("jhsCarNum")).toBe("FC2-PPV-4959150");
    await expect(page.locator(".jhs-fc2-workspace")).toHaveCount(0);

    // Middle click (auxclick button 1) also opens native /v/<id> directly
    await card.locator("img").dispatchEvent("auxclick", { bubbles: true, cancelable: true, button: 1 });
    await expect.poll(() => page.evaluate(() => window.__openedTabs.length)).toBe(2);
    const middleUrl = new URL(await page.evaluate(() => window.__openedTabs[1]));
    expect(middleUrl.origin + middleUrl.pathname).toBe("https://javdb.com/v/fc2-native-1");
    expect(middleUrl.searchParams.get("jhsCarNum")).toBe("FC2-PPV-4959150");
    await expect(page.locator(".jhs-fc2-workspace")).toHaveCount(0);

    await assertNoHorizontalOverflow(page);
    assertZeroErrors();
});

test("2. JavDB native /v/<id> FC2 detail extracts seller maker, resists recommendation interference, mounts NativeMagnetWorkspaceController, and enqueues 115 organize without IndexedDB auth leak", async ({ context, page }) => {
    const assertZeroErrors = attachErrorGuards(page);
    await fulfillHostFixtures(context);
    await context.route("https://javdb.com/v/fc2-native-4959150**", (route) => route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: createNativeFc2DetailHtml({
            carNum: "FC2-PPV-4959150",
            title: "原生卖家纯正标题",
            seller: "TestMakerSeller",
            publishDate: "2026-08-25",
            magnetHash: HASH_A,
        }),
    }));

    await page.goto("https://javdb.com/v/fc2-native-4959150", { waitUntil: "domcontentloaded" });
    await injectUserscriptRuntime(page, {
        hostStyles: true,
        settingOverrides: {
            enableLoadReview: "no",
            enableLoadRelated: "no",
            enableLoadPreviewVideo: "no",
            enableLoadOtherSite: "no",
            enableLoadScreenShot: "no",
            translateTitle: "no",
            needClosePage: "no",
            enable123Offline: false,
            enable115Offline: true,
            offlineProviderMode: "115",
            enable115OfflineOrganize: true,
            enable115OfflineAutoOrganize: false,
            oneOneFiveOfflineFolderId: "5193736",
            oneOneFiveOfflineDirTemplate: "",
            oneOneFiveOfflineFolderTemplate: "${code} [${maker}] ${title}",
            nativeMagnetDefaultTab: "native",
        },
        beforeUserscriptInjection: async (hostPage) => {
            await install115MockScript(hostPage, { hash: HASH_A, taskName: "FC2-PPV-4959150.mp4" });
        },
    });

    const metadata = await page.evaluate(() => {
        const offlinePlugin = window.unsafeWindow.pluginManager.getBean("UnifiedOfflinePlugin");
        const wsHost = document.querySelector('[data-jhs-native-magnet-workspace="true"]');
        return {
            hostInfo: offlinePlugin?.hostAdapter?.readMovieInfo?.() ?? null,
            wsContext: wsHost?.__jhsMovieContext ?? null,
        };
    });
    expect(metadata.hostInfo).toMatchObject({
        carNum: "FC2-PPV-4959150",
        title: "原生卖家纯正标题",
        maker: "TestMakerSeller",
        publishTime: "2026-08-25",
    });
    expect(metadata.wsContext).toMatchObject({
        carNum: "FC2-PPV-4959150",
        title: "原生卖家纯正标题",
        maker: "TestMakerSeller",
    });

    const magnetWs = page.locator('[data-jhs-native-magnet-workspace="true"] .jhs-magnet-ws');
    await expect(magnetWs).toBeVisible();
    await expect(magnetWs.locator('[data-tab="native"]')).toContainText("站内磁力 (1)");

    const offlineBtn = magnetWs.locator(".jhs-offline-btn").first();
    await expect(offlineBtn).toBeVisible();
    await offlineBtn.click();

    await expect.poll(() => page.evaluate(() => {
        const raw = window.localStorage.getItem("__jhs_fixture_gm_jhs_one115_organize_jobs_v1");
        return raw ? JSON.parse(raw).jobs?.length ?? 0 : 0;
    })).toBe(1);

    const organizePayload = await page.evaluate(() => JSON.parse(window.localStorage.getItem("__jhs_fixture_gm_jhs_one115_organize_jobs_v1")));
    expect(organizePayload.jobs[0]).toMatchObject({
        carNum: "FC2-PPV-4959150",
        meta: expect.objectContaining({
            code: "FC2-PPV-4959150",
            title: "原生卖家纯正标题",
            maker: "TestMakerSeller",
        }),
    });

    const one115Urls = await page.evaluate(() => window.__one115Requests.map((req) => req.url));
    expect(one115Urls.some((url) => url.includes("ac=add_task_url"))).toBe(true);

    // ADR-007: 115 auth/session state and organize queue must never leak into IndexedDB
    const idbCheck = await page.evaluate(async () => {
        const forage = window.localforage.createInstance({
            driver: window.localforage.INDEXEDDB,
            name: "JAV-JHS",
            version: 1,
            storeName: "appData",
        });
        const keys = await forage.keys();
        const entries = [];
        for (const key of keys) {
            const val = await forage.getItem(key);
            entries.push({ key, serialized: JSON.stringify(val) });
        }
        return { keys, entries };
    });
    expect(idbCheck.keys).not.toContain("jhs_one115_organize_jobs_v1");
    for (const entry of idbCheck.entries) {
        expect(entry.serialized).not.toContain("fixture-sign");
        expect(entry.serialized).not.toContain("10086");
        expect(entry.serialized).not.toContain("one115");
    }

    await assertNoHorizontalOverflow(page);
    assertZeroErrors();
});

test("3. 123av card opens owned .jhs-fc2-workspace, renders seller into jhsMovieContext, and enqueues 115 organize with real title and maker", async ({ context, page }) => {
    const assertZeroErrors = attachErrorGuards(page);
    await fulfillHostFixtures(context);
    await context.route("https://javdb.com/tags/fc2**", (route) => route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: createFc2ListHtml(`
          <div class="item" data-jhs-fc2-source="123av">
            <a href="https://123av.com/cn/v/fc2-ppv-4959151" title="123AV 列表初始标题">
              <div class="cover"><img src="${SVG_DATA_URI}" alt="123AV FC2 cover"></div>
              <div class="video-title"><strong>FC2-PPV-4959151</strong> 123AV 列表初始标题</div>
              <div class="meta">2026-09-01</div>
            </a>
          </div>
        `),
    }));

    await page.goto("https://javdb.com/tags/fc2", { waitUntil: "domcontentloaded" });
    await injectUserscriptRuntime(page, {
        hostStyles: true,
        settingOverrides: {
            enableLoadReview: "no",
            enableLoadRelated: "no",
            enableLoadOtherSite: "no",
            enableLoadScreenShot: "no",
            translateTitle: "no",
            needClosePage: "no",
            autoPage: "no",
            enable123Offline: false,
            enable115Offline: true,
            offlineProviderMode: "115",
            enable115OfflineOrganize: true,
            enable115OfflineAutoOrganize: false,
            oneOneFiveOfflineFolderId: "5193736",
            oneOneFiveOfflineDirTemplate: "",
            oneOneFiveOfflineFolderTemplate: "${code} [${maker}] ${title}",
            nativeMagnetDefaultTab: "native",
            magnetBuiltInSources: JSON.stringify([
                { id: "u9a9", enabled: true },
                { id: "sukebei", enabled: false },
                { id: "u3c3", enabled: false },
                { id: "sokitty", enabled: false },
                { id: "javdb", enabled: false },
                { id: "btsow", enabled: false },
                { id: "omagnet", enabled: false },
            ]),
        },
        beforeUserscriptInjection: async (hostPage) => {
            await injectRealLayer(hostPage);
            await install115MockScript(hostPage, { hash: HASH_B, taskName: "FC2-PPV-4959151.mp4" });
            await installExternalFc2MockScript(hostPage, { hash: HASH_B });
        },
    });

    const primaryLink = page.locator('.movie-list .item[data-jhs-fc2-source="123av"] a[data-jhs-fc2-primary="true"]');
    await expect(primaryLink).toBeVisible();
    await primaryLink.click();

    const workspace = page.locator('.jhs-fc2-workspace[data-jhs-fc2-mode="dialog"]');
    await expect(workspace).toBeVisible();
    await expect(workspace.locator('[data-jhs-role="summary-content"] .jhs-fc2-title')).toContainText("123AV 真实作品标题");
    await expect(workspace.locator('[data-jhs-role="seller"]')).toContainText("卖家：123AV真实卖家");

    await expect.poll(() => page.evaluate(() => {
        const ctx = window.jQuery(".jhs-fc2-workspace").data("jhsMovieContext");
        return { title: ctx?.title || "", maker: ctx?.maker || "" };
    })).toEqual({
        title: "123AV 真实作品标题",
        maker: "123AV真实卖家",
    });

    await workspace.locator('[data-jhs-action="magnet-hub"]').click();
    const offlineBtn = workspace.locator(".jhs-magnet-ws__agg-pane .magnet-result .jhs-offline-btn").first();
    await expect(offlineBtn).toBeVisible();
    await offlineBtn.click();

    await expect.poll(() => page.evaluate(() => {
        const raw = window.localStorage.getItem("__jhs_fixture_gm_jhs_one115_organize_jobs_v1");
        return raw ? JSON.parse(raw).jobs?.length ?? 0 : 0;
    })).toBe(1);

    const organizePayload = await page.evaluate(() => JSON.parse(window.localStorage.getItem("__jhs_fixture_gm_jhs_one115_organize_jobs_v1")));
    expect(organizePayload.jobs[0]).toMatchObject({
        carNum: "FC2-PPV-4959151",
        meta: expect.objectContaining({
            code: "FC2-PPV-4959151",
            title: "123AV 真实作品标题",
            maker: "123AV真实卖家",
        }),
    });
    expect(organizePayload.jobs[0].meta.title).not.toBe("无标题");

    await assertNoHorizontalOverflow(page);
    assertZeroErrors();
});

test("4. History dialog routes native JavDB FC2 and 123av/non-native FC2 properly across JavDB and JavBus", async ({ context, page }) => {
    const assertZeroErrors = attachErrorGuards(page);
    await fulfillHostFixtures(context);

    const badRequests = [];
    context.on("request", (request) => {
        const reqUrl = request.url();
        if (reqUrl.includes("javbus.com/users/collection_codes") || reqUrl.includes("javbus.com/v/")) {
            badRequests.push(reqUrl);
        }
    });

    await context.route("https://javdb.com/v/fc2-native-1**", (route) => route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: createNativeFc2DetailHtml({ title: "历史直达原生详情" }),
    }));

    // Part A: JavDB site history routing
    await page.goto("https://javdb.com/", { waitUntil: "domcontentloaded" });
    await injectUserscriptRuntime(page, {
        settingOverrides: {
            enableLoadReview: "no",
            enableLoadRelated: "no",
            enableLoadOtherSite: "no",
            enableLoadScreenShot: "no",
            autoPage: "no",
        },
        beforeUserscriptInjection: async (hostPage) => {
            await injectRealLayer(hostPage);
            await installExternalFc2MockScript(hostPage, { hash: HASH_B });
        },
    });

    await page.evaluate(() => {
        window.__fc2DialogCalls = [];
        const fc2 = window.unsafeWindow.pluginManager.getBean("Fc2Plugin");
        const origOpenDialog = fc2.openFc2Dialog.bind(fc2);
        fc2.openFc2Dialog = (movieId, carNum, url, opts) => {
            window.__fc2DialogCalls.push({ movieId, carNum, url, source: opts?.source || "" });
            return origOpenDialog(movieId, carNum, url, opts);
        };
        fc2.resolveMovieIdForRecord = async () => null;
        window.__jhsBrowserDiagnostics.features.history.repository.list = async () => [
            {
                carNum: "FC2-4959150",
                url: "https://javdb.com/v/fc2-native-1",
                names: "",
                stateFlags: { downloaded: true },
                createdAt: "2026-09-18",
                updatedAt: "2026-09-18",
            },
            {
                carNum: "FC2-4959151",
                url: "https://123av.com/cn/v/fc2-ppv-4959151",
                fc2Source: "123av",
                names: "",
                stateFlags: { downloaded: true },
                createdAt: "2026-09-18",
                updatedAt: "2026-09-18",
            },
        ];
    });

    await page.evaluate(() => window.__jhsBrowserDiagnostics.executeCommand("library.history.open"));
    const javdbHistory = page.locator(".jhs-history-dialog");
    await expect(javdbHistory).toBeVisible();

    const nativeBtn = javdbHistory.locator('.action-btns[data-car-num="FC2-4959150"] .history-detailBtn');
    await expect(nativeBtn).toBeVisible();
    await nativeBtn.click();
    const nativeDetailLayer = page.locator(".layui-layer-iframe");
    await expect(nativeDetailLayer.locator("iframe")).toHaveAttribute("src", /https:\/\/javdb\.com\/v\/fc2-native-1/);
    expect(await page.evaluate(() => window.__fc2DialogCalls)).toEqual([]);
    await nativeDetailLayer.getByRole("button", { name: "关闭弹窗" }).click();
    await expect(nativeDetailLayer).toHaveCount(0);

    const av123Btn = javdbHistory.locator('.action-btns[data-car-num="FC2-4959151"] .history-detailBtn');
    await av123Btn.click();
    await expect.poll(() => page.evaluate(() => window.__fc2DialogCalls.length)).toBe(1);
    expect(await page.evaluate(() => window.__fc2DialogCalls[0])).toMatchObject({
        carNum: "FC2-4959151",
        source: "123av",
    });
    const ownedDialog = page.locator('.jhs-fc2-workspace[data-jhs-fc2-mode="dialog"]');
    await expect(ownedDialog).toBeVisible();
    await expect(ownedDialog.locator('[data-jhs-role="summary-content"] .jhs-fc2-title')).toContainText("123AV 真实作品标题");

    // Part B: JavBus site history routing
    await page.goto("https://www.javbus.com/", { waitUntil: "domcontentloaded" });
    await injectUserscriptRuntime(page, {
        settingOverrides: {
            enableLoadReview: "no",
            enableLoadRelated: "no",
            enableLoadOtherSite: "no",
            enableLoadScreenShot: "no",
            autoPage: "no",
        },
        beforeUserscriptInjection: async (hostPage) => {
            await injectRealLayer(hostPage);
            await hostPage.evaluate(() => {
                window.__busOpenedUrls = [];
                window.open = (url, target, features) => {
                    window.__busOpenedUrls.push({ url: String(url), target, features });
                    return null;
                };
            });
        },
    });

    await page.evaluate(() => {
        window.__jhsBrowserDiagnostics.features.history.repository.list = async () => [
            {
                carNum: "FC2-4959150",
                url: "https://javdb.com/v/fc2-native-1",
                names: "",
                stateFlags: { downloaded: true },
                createdAt: "2026-09-18",
                updatedAt: "2026-09-18",
            },
            {
                carNum: "FC2-4959152",
                url: "/v/fc2-native-2",
                names: "",
                stateFlags: { downloaded: true },
                createdAt: "2026-09-18",
                updatedAt: "2026-09-18",
            },
            {
                carNum: "FC2-4959151",
                url: "https://123av.com/cn/v/fc2-ppv-4959151",
                fc2Source: "123av",
                names: "",
                stateFlags: { downloaded: true },
                createdAt: "2026-09-18",
                updatedAt: "2026-09-18",
            },
            {
                carNum: "FC2-4959153",
                url: "",
                names: "",
                stateFlags: { downloaded: true },
                createdAt: "2026-09-18",
                updatedAt: "2026-09-18",
            },
        ];
    });

    await page.evaluate(() => window.__jhsBrowserDiagnostics.executeCommand("library.history.open"));
    const javbusHistory = page.locator(".jhs-history-dialog");
    await expect(javbusHistory).toBeVisible();

    for (const code of ["FC2-4959150", "FC2-4959152", "FC2-4959151", "FC2-4959153"]) {
        const btn = javbusHistory.locator(`.action-btns[data-car-num="${code}"] .history-detailBtn`);
        await expect(btn).toBeVisible();
        await btn.click();
    }

    await expect.poll(() => page.evaluate(() => window.__busOpenedUrls.length)).toBe(4);
    const opened = await page.evaluate(() => window.__busOpenedUrls);
    expect(opened.map((entry) => entry.url)).toEqual([
        "https://javdb.com/v/fc2-native-1",
        "https://javdb.com/v/fc2-native-2",
        "https://123av.com/cn/v/fc2-ppv-4959151",
        "https://www.javbus.com/search/FC2-4959153",
    ]);
    for (const entry of opened) {
        expect(entry.url).not.toContain("/users/collection_codes");
        expect(entry.url).not.toContain("javbus.com/v/");
        expect(entry.target).toBe("_blank");
        expect(entry.features).toBe("noopener,noreferrer");
    }
    await expect(page.locator(".layui-layer-iframe")).toHaveCount(0);
    expect(badRequests).toEqual([]);

    assertZeroErrors();
});
