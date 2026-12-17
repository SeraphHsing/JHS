import { expect, test } from "@playwright/test";
import { assertNoHorizontalOverflow, fulfillHostFixtures, injectUserscriptRuntime } from "../harness/runtime.js";

test.beforeEach(({}, info) => test.skip(!info.title.includes("progressively") && !["desktop-wide", "mobile"].includes(info.project.name), "desktop and narrow-screen magnet coverage"));

const BUILT_IN_OVERRIDE = (sourcesDisabled) => JSON.stringify([
  { id: "u9a9", enabled: !sourcesDisabled },
  { id: "sukebei", enabled: !sourcesDisabled },
  { id: "u3c3", enabled: false },
  { id: "sokitty", enabled: false },
  { id: "javdb", enabled: false },
  { id: "btsow", enabled: false },
  { id: "omagnet", enabled: false },
]);

const DEFAULT_NATIVE_ITEM = {
  hash: "9".repeat(40),
  title: "FC2-1234567 站内原版 1080p",
  hasHdTag: true,
  sizeMb: 1200,
  fileCount: 1,
  createdAt: "2026-12-09",
};

async function boot(page, context, {
  mode = "page",
  disabled = false,
  sourcesDisabled = false,
  theme = "light",
  displayMode = "native-replace",
  nativeItems = [DEFAULT_NATIVE_ITEM],
} = {}) {
  await fulfillHostFixtures(context);
  await page.goto(mode === "page"
    ? "https://javdb.com/users/collection_codes?movieId=fixture-id&carNum=FC2-1234567&url=https%3A%2F%2Fjavdb.com%2Fv%2Ffixture-id&source=fc2"
    : "https://javdb.com/search_advanced?type=3");
  await injectUserscriptRuntime(page, {
    disabledPlugins: disabled ? ["MagnetHubPlugin"] : [],
    settingOverrides: {
      themeMode: theme,
      enableLoadReview: "no",
      enableLoadRelated: "no",
      enableLoadScreenShot: "no",
      enableLoadOtherSite: "no",
      magnetDisplayMode: displayMode,
      nativeMagnetDefaultTab: "native",
      magnetBuiltInSources: BUILT_IN_OVERRIDE(sourcesDisabled),
    },
    beforeUserscriptInjection: async (hostPage) => {
      await hostPage.evaluate(() => {
        window.__magnetProbe = { requests: [], fail: {}, pending: false, pendingSources: {}, releases: [], completed: 0, copies: 0, titleTags: {} };
        const baseGm = window.GM_xmlhttpRequest;
        window.GM_xmlhttpRequest = (options) => {
          const url = String(options.url || "");
          const isSukebei = url.startsWith("https://sukebei.nyaa.si/");
          const isU9a9 = url.startsWith("https://u9a9.com/");
          if (!isSukebei && !isU9a9) return baseGm(options);
          const id = isSukebei ? "sukebei" : "u9a9";
          const parsed = new URL(url);
          const keyword = parsed.searchParams.get("q") || parsed.searchParams.get("search") || "";
          const probe = window.__magnetProbe;
          probe.requests.push({ id, keyword });
          let aborted = false;
          const run = async () => {
            if (probe.pending || probe.pendingSources[id]) {
              await new Promise((resolve) => probe.releases.push(resolve));
            }
            probe.completed++;
            if (aborted) return;
            if (probe.fail[id]) {
              probe.fail[id]--;
              const errBody = "<html><title>Just a moment...</title><div>Cloudflare cf-chl-</div></html>";
              options.onload?.({ status: 403, response: errBody, responseText: errBody, responseHeaders: "content-type: text/html; charset=utf-8" });
              return;
            }
            const hash = (id === "sukebei" ? "1" : "2").repeat(40);
            const tag = probe.titleTags[id] ? ` ${probe.titleTags[id]}` : "";
            const size = id === "sukebei" ? "1.50 GB" : "2.10 GB";
            const viewPath = id === "sukebei" ? "/view/101" : "/view/202";
            const body = `<table class="torrent-list"><tbody><tr>
              <td></td>
              <td><a href="${viewPath}">FC2 ${keyword} ${id} fixture${tag}</a></td>
              <td><a href="magnet:?xt=urn:btih:${hash}">magnet</a></td>
              <td>${size}</td><td>2026-12-10</td><td>12</td><td>2</td>
            </tr></tbody></table>`;
            options.onload?.({ status: 200, response: body, responseText: body, responseHeaders: "content-type: text/html; charset=utf-8" });
          };
          void run();
          return { abort() { aborted = true; options.onabort?.(); } };
        };
      });
    },
  });
  if (mode === "page") await expect(page.locator('.jhs-fc2-workspace[data-jhs-fc2-mode="page"]')).toBeVisible();
  await page.evaluate(async ({ mode, nativeItems }) => {
    const fc2 = window.unsafeWindow.pluginManager.getBean("Fc2Plugin");
    const magnetService = fc2.getRuntimeService("magnet");
    magnetService.sourceCache?.clear?.();
    magnetService.listNative = async () => nativeItems;
    fc2.getRuntimeService("clipboard").copyText = async () => { window.__magnetProbe.copies++; return true; };

    if (mode === "page") {
      const workspace = window.jQuery(".jhs-fc2-workspace"), owned = workspace.data("jhsFc2Context");
      await fc2.fetchAndRenderNativeMagnets(owned, "fixture-id");
    } else {
      fc2.loadNativeDetail = async (owned) => fc2.fetchAndRenderNativeMagnets(owned, "fixture-id");
      fc2.openFc2Dialog("fixture-id", "FC2-1234567", "https://javdb.com/v/fixture-id", { source: "fc2" });
    }
  }, { mode, nativeItems });
  const root = page.locator(`.jhs-fc2-workspace[data-jhs-fc2-mode="${mode === "page" ? "page" : "dialog"}"]`).last();
  await expect(root.locator(displayMode === "native-dialog" ? '[data-jhs-role="native-magnets"]' : ".jhs-magnet-ws")).toBeVisible();
  return root;
}

async function assertMagnetCardGeometry(pane, page, projectName) {
  const row = pane.locator(".magnet-result").first();
  await expect(row).toBeVisible();
  const metrics = await row.evaluate((node) => {
    const rowRect = node.getBoundingClientRect();
    const titleRect = node.querySelector(".magnet-title").getBoundingClientRect();
    const copyRect = node.querySelector(".magnet-copy").getBoundingClientRect();
    const btnHeights = [...node.querySelectorAll(".magnet-copy .jhs-btn")]
      .filter((btn) => getComputedStyle(btn).display !== "none" && !btn.hidden)
      .map((btn) => btn.getBoundingClientRect().height);
    return {
      rowRect: { left: rowRect.left, right: rowRect.right },
      titleRect: { bottom: titleRect.bottom },
      copyRect: { top: copyRect.top, right: copyRect.right },
      btnHeights,
      overflow: node.scrollWidth - node.clientWidth,
    };
  });
  expect(metrics.btnHeights.length).toBeGreaterThanOrEqual(2);
  const baseH = metrics.btnHeights[0];
  for (const h of metrics.btnHeights) {
    expect(Math.abs(h - baseH)).toBeLessThanOrEqual(1);
  }
  expect(metrics.overflow).toBeLessThanOrEqual(1);
  if (projectName === "desktop-wide") {
    expect(metrics.copyRect.top).toBeGreaterThanOrEqual(metrics.titleRect.bottom - 2);
    expect(metrics.copyRect.right).toBeGreaterThanOrEqual(metrics.rowRect.right - 24);
  } else {
    await assertNoHorizontalOverflow(page);
  }
}

for (const mode of ["page", "dialog"]) {
  test(`FC2 ${mode} shortcut is lazy, queries all enabled sources and preserves preference`, async ({ page, context }, info) => {
    const root = await boot(page, context, { mode });
    await expect(root.locator('.jhs-magnet-ws [data-tab="native"]')).toContainText("站内磁力 (1)");
    await expect(root.locator('.jhs-magnet-ws [data-tab="native"]')).toHaveAttribute("aria-selected", "true");
    expect(await page.evaluate(() => window.__magnetProbe.requests)).toEqual([]);

    const shortcut = root.locator('[data-jhs-action="magnet-hub"]');
    await shortcut.focus();
    await shortcut.press("Enter");
    const aggPane = root.locator(".jhs-magnet-ws__agg-pane");
    await expect(root.locator('.jhs-magnet-ws [data-tab="aggregate"]')).toHaveAttribute("aria-selected", "true");
    await expect(aggPane.locator(".magnet-result")).toHaveCount(3);
    await expect(root.locator('[data-role="source-picker-trigger"]')).toHaveText("站点 2/7");

    await root.locator('[data-role="default-tab-select"]').selectOption("aggregate", { force: true });
    await expect.poll(() => page.evaluate(() => window.unsafeWindow.pluginManager.getBean("Fc2Plugin").getRuntimeService("settings").snapshot().nativeMagnetDefaultTab)).toBe("aggregate");

    const reqs = await page.evaluate(() => window.__magnetProbe.requests);
    expect(reqs).toHaveLength(2);
    expect(reqs).toEqual(expect.arrayContaining([
      { id: "sukebei", keyword: "FC2-PPV-1234567" },
      { id: "u9a9", keyword: "FC2-PPV-1234567" },
    ]));

    await root.locator('.jhs-magnet-source-chip[data-source-id="sukebei"]').click();
    await expect(aggPane.locator(".magnet-result")).toHaveCount(1);
    await aggPane.locator(".copy-btn").click();
    expect(await page.evaluate(() => window.__magnetProbe.copies)).toBe(1);
    await root.locator('[data-jhs-section="resources"]').screenshot({ path: info.outputPath(`fc2-${mode}-magnets.png`) });
    const bounds = await aggPane.evaluate((node) => ({ client: node.clientWidth, scroll: node.scrollWidth }));
    expect(bounds.scroll).toBeLessThanOrEqual(bounds.client + 1);
  });
}

test("FC2 missing JavDB association still offers external search", async ({ page, context }) => {
  const root = await boot(page, context);
  await page.evaluate(async () => {
    const fc2 = window.unsafeWindow.pluginManager.getBean("Fc2Plugin");
    fc2.getRuntimeService("magnet").seedNativeRows?.("FC2-1234567", []);
    const owned = window.jQuery(".jhs-fc2-workspace").data("jhsFc2Context");
    await fc2.fetchAndRenderNativeMagnets(owned, null);
  });
  await expect(root.locator('[data-jhs-role="native-magnets"]')).toContainText("JavDB 暂无对应影片");
  await expect(root.locator('.jhs-magnet-ws [data-tab="aggregate"]')).toHaveAttribute("aria-selected", "true");
  await expect(root.locator(".jhs-magnet-ws__agg-pane .magnet-result")).toHaveCount(2);
});

test("FC2 disabled Feature and disabled sources show settings guidance without requests", async ({ page, context }) => {
  const disabled = await boot(page, context, { disabled: true, displayMode: "native-dialog", nativeItems: [] });
  await expect(disabled.getByRole("button", { name: "搜索第三方磁力", exact: true })).toHaveCount(0);
  await expect(disabled).toContainText("第三方磁力搜索已关闭，请在设置中开启");

  const root = await boot(page, context, { sourcesDisabled: true, nativeItems: [] });
  await expect(root.locator('.jhs-magnet-ws [data-tab="native"]')).toHaveAttribute("aria-selected", "true");
  await expect(root.locator('[data-jhs-role="native-magnets"]')).toContainText("暂无站内磁力");
  await root.locator('.jhs-magnet-ws [data-tab="aggregate"]').click();
  await expect(root.locator(".jhs-magnet-ws__agg-pane")).toContainText("未找到匹配磁力资源");
  expect(await page.evaluate(() => window.__magnetProbe.requests)).toEqual([]);
});

test("FC2 aggregate keeps results and retries only the failed source", async ({ page, context }) => {
  const root = await boot(page, context);
  await page.evaluate(async () => {
    window.__magnetProbe.fail.sukebei = 1;
    const owned = window.jQuery(".jhs-fc2-workspace").data("jhsFc2Context");
    await window.unsafeWindow.pluginManager.getBean("Fc2Plugin").fetchAndRenderNativeMagnets(owned, "fixture-id");
  });
  await expect(root.locator('.jhs-magnet-ws [data-tab="aggregate"]')).toBeVisible();
  await root.locator('.jhs-magnet-ws [data-tab="aggregate"]').click();
  await expect(root.locator(".jhs-magnet-ws__agg-pane .magnet-result")).toHaveCount(2);
  await expect(root.locator(".jhs-magnet-ws__source-errors")).toContainText("Sukebei");
  await root.locator('[data-action="retry-failed"]').click();
  await expect(root.locator(".jhs-magnet-ws__agg-pane .magnet-result")).toHaveCount(3);
  expect(await page.evaluate(() => window.__magnetProbe.requests.map((item) => item.id))).toEqual(["u9a9", "sukebei", "sukebei"]);
});

test("FC2 rapid source switching ignores old aggregate results", async ({ page, context }) => {
  const root = await boot(page, context);
  await page.evaluate(() => { window.__magnetProbe.pending = true; });
  await root.locator('.jhs-magnet-ws [data-tab="aggregate"]').click();
  await expect.poll(() => page.evaluate(() => window.__magnetProbe.requests.length)).toBe(2);
  await expect(root.locator(".jhs-magnet-ws")).toBeVisible();
  await page.evaluate(() => { window.__magnetProbe.pending = false; });
  await root.locator('[data-role="source-picker-trigger"]').click();
  await root.locator('[data-role="source-picker-menu"] input[value="sukebei"]').uncheck();
  await expect(root.locator(".jhs-magnet-ws__agg-pane .magnet-result")).toHaveCount(2);
  await expect(root.locator(".jhs-magnet-ws__agg-pane")).toContainText("u9a9 fixture");
  await expect(root.locator(".jhs-magnet-ws__agg-pane")).not.toContainText("sukebei fixture");
  await page.evaluate(() => window.__magnetProbe.releases.splice(0).forEach((resolve) => resolve()));
  await expect.poll(() => page.evaluate(() => window.__magnetProbe.completed)).toBe(3);
  await expect(root.locator(".jhs-magnet-ws__agg-pane .magnet-result")).toHaveCount(2);
  await expect(root.locator(".jhs-magnet-ws__agg-pane")).toContainText("u9a9 fixture");
  await expect(root.locator(".jhs-magnet-ws__agg-pane")).not.toContainText("sukebei fixture");
});

test("FC2 closed dialog ignores late results and another dialog remains independent", async ({ page, context }) => {
  const first = await boot(page, context, { mode: "dialog" });
  await page.evaluate(() => { window.__magnetProbe.pending = true; });
  await first.locator('.jhs-magnet-ws [data-tab="aggregate"]').click();
  await expect.poll(() => page.evaluate(() => window.__magnetProbe.requests.length)).toBe(2);
  await expect(first.locator(".jhs-magnet-ws")).toBeVisible();
  await page.evaluate(() => {
    const workspace = window.jQuery('.jhs-fc2-workspace[data-jhs-fc2-mode="dialog"]').last();
    window.__closedMagnetWs = workspace.find(".jhs-magnet-ws")[0];
    window.layer.close(workspace.data("jhsFc2Context").layerIndex);
    window.__closedMagnetHtml = window.__closedMagnetWs.innerHTML;
    window.__magnetProbe.pending = false;
    const fc2 = window.unsafeWindow.pluginManager.getBean("Fc2Plugin");
    fc2.getRuntimeService("magnet").listNative = async () => [];
    fc2.openFc2Dialog("fixture-id", "FC2-7654321", "https://javdb.com/v/fixture-id", { source: "fc2" });
  });
  const second = page.locator('.jhs-fc2-workspace[data-jhs-fc2-mode="dialog"]').last();
  await second.locator('.jhs-magnet-ws [data-tab="aggregate"]').click();
  await expect(second.locator(".jhs-magnet-ws__agg-pane .magnet-result")).toHaveCount(2);
  await page.evaluate(() => window.__magnetProbe.releases.splice(0).forEach((resolve) => resolve()));
  await expect.poll(() => page.evaluate(() => window.__magnetProbe.completed)).toBe(4);
  expect(await page.evaluate(() => window.__closedMagnetWs.querySelectorAll(".jhs-magnet-ws__agg-pane .magnet-result").length)).toBe(0);
  expect(await page.evaluate(() => window.__closedMagnetWs.innerHTML === window.__closedMagnetHtml)).toBe(true);
  await expect(second.locator(".jhs-magnet-ws__agg-pane .magnet-result").first()).toContainText("7654321");
});

for (const theme of ["light", "dark"]) test(`FC2 magnet results appear progressively and preserve focused actions and filters ${theme}`, async ({ page, context }, info) => {
  const root = await boot(page, context, { theme });
  await page.evaluate(() => {
    window.__magnetProbe.pendingSources.u9a9 = true;
    window.__magnetProbe.titleTags = { sukebei: "4K 中字", u9a9: "1080p" };
  });
  await root.locator('.jhs-magnet-ws [data-tab="aggregate"]').click();
  const aggPane = root.locator(".jhs-magnet-ws__agg-pane");
  await expect(aggPane.locator(".magnet-result")).toHaveCount(2);
  await expect(root.locator('.jhs-magnet-source-chip[data-source-id="u9a9"]')).toContainText("U9A9 查询中");
  const copy = aggPane.locator(".copy-btn").first();
  await copy.focus();
  await page.evaluate(() => {
    window.__magnetProbe.pendingSources.u9a9 = false;
    window.__magnetProbe.releases.splice(0).forEach((resolve) => resolve());
  });
  await expect(aggPane.locator(".magnet-result")).toHaveCount(3);
  await expect(copy).toBeFocused();
  await assertMagnetCardGeometry(aggPane, page, info.project.name);

  await root.locator('.jhs-magnet-ws__filter-bar [data-filter="4k"]').click();
  await expect(aggPane.locator(".magnet-result")).toHaveCount(1);
  await root.locator('.jhs-magnet-ws__sort-bar [data-sort-group="size"]').click();
  await expect(root.locator('.jhs-magnet-ws__filter-bar [data-filter="4k"]')).toHaveAttribute("aria-pressed", "true");
  await root.locator('[data-jhs-section="resources"]').screenshot({ path: info.outputPath("progressive-magnets.png") });
});
