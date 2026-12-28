import { clickSettingsCategory } from "../harness/settings-navigation.js";
import { expect, test } from "@playwright/test";
import { fulfillHostFixtures, injectUserscriptRuntime } from "../harness/runtime.js";

async function openFc2DialogFixture(context, page, settingOverrides = {}, beforeUserscriptInjection) {
  await fulfillHostFixtures(context);
  await page.goto("https://javdb.com/search_advanced?type=3", { waitUntil: "domcontentloaded" });
  await injectUserscriptRuntime(page, {
    settingOverrides,
    beforeUserscriptInjection: async (hostPage) => {
      await hostPage.evaluate(() => {
        const card = document.querySelector(".movie-list .item");
        card?.setAttribute("data-jhs-fc2-source", "fc2");
        card?.querySelector("a")?.setAttribute("href", "https://fc2ppvdb.com/articles/4959150");
      });
      await beforeUserscriptInjection?.(hostPage);
    },
  });
  await page.evaluate(() => {
    const fc2 = window.unsafeWindow.pluginManager.getBean("Fc2Plugin");
    fc2.resolveMovieIdForRecord = async () => "fixture-movie-id";
    fc2.resolveFc2Source = async () => "fc2";
  });
  const primary = page.locator('.movie-list .item a[data-jhs-fc2-primary="true"]');
  await expect(primary).toBeVisible();
  await primary.click();
  const dialog = page.locator('.layui-layer').filter({ has: page.locator('.jhs-fc2-dialog-host') }).first();
  await expect(dialog.locator(".jhs-fc2-workspace")).toBeVisible();
  return dialog;
}

test("FC2 list dialog gets the Feature-managed shared magnet hub", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-wide", "one deterministic project covers the list-owned FC2 magnet surface");
  const dialog = await openFc2DialogFixture(context, page, {
    enableLoadReview: "no",
    enableLoadOtherSite: "no",
    enableLoadScreenShot: "no",
  });
  await expect(dialog.locator(".jhs-magnet-ws")).toBeVisible();
  await dialog.locator('[data-jhs-action="magnet-hub"]').click();
  await expect(dialog.locator('.jhs-magnet-ws [data-tab="aggregate"]')).toHaveAttribute("aria-selected", "true");
  await expect(dialog.locator(".jhs-magnet-ws__agg-pane")).toBeVisible();
});

test("FC2 dialog offline marking keeps movie identity across surfaces", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-wide", "one deterministic project covers the cross-surface offline workflow");
  await fulfillHostFixtures(context);
  await page.goto("https://javdb.com/rankings/playback?p=daily&t=high_score", { waitUntil: "domcontentloaded" });
  await injectUserscriptRuntime(page, {
    settingOverrides: { enableLoadReview: "no", enableLoadOtherSite: "no", enableLoadScreenShot: "no" },
    beforeUserscriptInjection: async (hostPage) => {
      await hostPage.evaluate(() => {
        const card = document.querySelector("#native-fc2") || [...document.querySelectorAll(".movie-list .item")].find((item) => item.textContent?.includes("FC2-PPV-4959150"));
        card?.setAttribute("data-jhs-fc2-source", "fc2");
        card?.querySelector("a")?.setAttribute("href", "https://fc2ppvdb.com/articles/4959150");
      });
    },
    rankingMovies: [
      { id: "hot-fixture-fc2", number: "FC2-PPV-4959150", origin_title: "Hot FC2", release_date: "2026-08-28", cover_url: "https://c0.jdbstatic.com/covers/fc2.jpg", has_cnsub: false, magnets_count: 1, new_magnets: false },
      { id: "hot-fixture-underlying", number: "ABC-001", origin_title: "Underlying fixture", release_date: "2026-08-27", cover_url: "https://c0.jdbstatic.com/covers/fixture.jpg", has_cnsub: false, magnets_count: 0, new_magnets: false },
    ],
  });
  await page.evaluate(async () => {
    await window.stateService.patch("ABC-001", { downloaded: false }, { type: "fixture-seed", record: { carNum: "ABC-001", url: "/v/abc-001", names: "" } });
    const fc2 = window.unsafeWindow.pluginManager.getBean("Fc2Plugin");
    fc2.resolveMovieIdForRecord = async () => null;
    fc2.resolveFc2Source = async () => "fc2";
    const card = document.querySelector(".movie-list .item");
    const secondary = document.createElement("div");
    secondary.className = "item";
    secondary.innerHTML = '<a href="/v/abc-001"><div class="cover"><img src="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'2\' height=\'3\'/%3E"></div><div class="video-title"><strong>ABC-001</strong></div></a>';
    card?.parentElement?.append(secondary);
  });
  const fc2Card = page.locator('.movie-list .item').filter({ hasText: "FC2-PPV-4959150" });
  await expect(fc2Card.locator('a[data-jhs-fc2-primary="true"]')).toBeVisible();
  await fc2Card.locator('a[data-jhs-fc2-primary="true"]').click();
  const dialog = page.locator('.layui-layer').filter({ has: page.locator('.jhs-fc2-dialog-host') }).first();
  await expect(dialog.locator(".jhs-fc2-workspace")).toBeVisible();
  await dialog.locator('[data-jhs-slot="resources"]').evaluate((root) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "jhs-offline-btn";
    button.dataset.resource = "magnet:?xt=urn:btih:fc2-fixture";
    button.textContent = "离线";
    root.append(button);
  });
  await page.evaluate(() => {
    const offline = window.unsafeWindow.pluginManager.getBean("UnifiedOfflinePlugin");
    offline.registry = {
      getCandidates: async () => [{ provider: { id: "fixture", name: "Fixture", isEnabled: async () => true, submit: async (_resource, info) => { window.__offlineContext = info; } }, availability: { authState: "ready" } }],
      updateAvailability() {},
    };
  });
  await dialog.locator(".jhs-offline-btn").click();
  await expect.poll(() => page.evaluate(() => window.__offlineContext?.carNum)).toBe("FC2-PPV-4959150");
  await page.getByRole("button", { name: "标记已下载", exact: true }).click();
  await expect.poll(() => page.evaluate(async () => (await window.stateService.getState("FC2-PPV-4959150"))?.stateFlags?.downloaded)).toBe(true);
  await expect.poll(() => page.evaluate(async () => Boolean((await window.stateService.getState("ABC-001"))?.stateFlags?.downloaded))).toBe(false);
  await expect(dialog).toHaveCount(0);
});

test("FC2 magnet result offline action preserves the dialog movie identity", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-wide", "one deterministic project covers the full FC2 magnet-to-offline path");
  const dialog = await openFc2DialogFixture(context, page, {
    enableLoadReview: "no",
    enableLoadOtherSite: "no",
    enableLoadScreenShot: "no",
    magnetBuiltInSources: JSON.stringify([
      { id: "u9a9", enabled: true },
      { id: "sukebei", enabled: false },
      { id: "u3c3", enabled: false },
      { id: "sokitty", enabled: false },
      { id: "javdb", enabled: false },
      { id: "btsow", enabled: false },
      { id: "omagnet", enabled: false },
    ]),
  }, async (hostPage) => {
    await hostPage.evaluate(() => {
      const baseGm = window.GM_xmlhttpRequest;
      window.GM_xmlhttpRequest = (options) => {
        const url = String(options.url || "");
        if (url.startsWith("https://u9a9.com/")) {
          const body = `<table class="torrent-list"><tbody><tr>
            <td></td>
            <td><a href="/view/1">FC2-PPV-4959150 FC2 fixture magnet</a></td>
            <td><a href="magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567">magnet</a></td>
            <td>1.00 GB</td><td>2026-12-10</td><td>10</td><td>1</td>
          </tr></tbody></table>`;
          queueMicrotask(() => options.onload?.({ status: 200, response: body, responseText: body, responseHeaders: "content-type: text/html; charset=utf-8" }));
          return { abort() {} };
        }
        return baseGm(options);
      };
    });
  });
  await page.evaluate(async () => {
    await window.stateService.patch("ABC-001", { downloaded: false }, { type: "fixture-seed", record: { carNum: "ABC-001", url: "/v/abc-001", names: "" } });
    const fc2 = window.unsafeWindow.pluginManager.getBean("Fc2Plugin");
    fc2.getRuntimeService("magnet").sourceCache?.clear?.();
    const offline = window.unsafeWindow.pluginManager.getBean("UnifiedOfflinePlugin");
    offline.registry = {
      getCandidates: async () => [{ provider: { id: "fixture", name: "Fixture", isEnabled: async () => true, submit: async (_resource, info) => { window.__hubOfflineContext = info; } }, availability: { authState: "ready" } }],
      updateAvailability() {},
    };
  });
  await dialog.locator('[data-jhs-action="magnet-hub"]').click();
  const resultButton = dialog.locator(".jhs-magnet-ws__agg-pane .magnet-result .jhs-offline-btn");
  await expect(resultButton).toBeVisible();
  await resultButton.click();
  await expect.poll(() => page.evaluate(() => window.__hubOfflineContext?.carNum)).toBe("FC2-PPV-4959150");
  await page.getByRole("button", { name: "标记已下载", exact: true }).click();
  await expect.poll(() => page.evaluate(async () => (await window.stateService.getState("FC2-PPV-4959150"))?.stateFlags?.downloaded)).toBe(true);
  await expect.poll(() => page.evaluate(async () => Boolean((await window.stateService.getState("ABC-001"))?.stateFlags?.downloaded))).toBe(false);
});

test("FC2 aggregate magnet search excludes magnets from the underlying page", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-wide", "one deterministic project covers aggregate magnet ownership");
  const dialog = await openFc2DialogFixture(context, page, {
    enableLoadReview: "no",
    enableLoadOtherSite: "no",
    enableLoadScreenShot: "no",
    magnetBuiltInSources: JSON.stringify([
      { id: "u9a9", enabled: true },
      { id: "sukebei", enabled: false },
      { id: "u3c3", enabled: false },
      { id: "sokitty", enabled: false },
      { id: "javdb", enabled: false },
      { id: "btsow", enabled: false },
      { id: "omagnet", enabled: false },
    ]),
  }, async (hostPage) => {
    await hostPage.evaluate(() => {
      const baseGm = window.GM_xmlhttpRequest;
      window.GM_xmlhttpRequest = (options) => {
        const url = String(options.url || "");
        if (url.startsWith("https://u9a9.com/")) {
          const body = `<table class="torrent-list"><tbody><tr>
            <td></td>
            <td><a href="/view/2">FC2-PPV-4959150 FC2 movie magnet</a></td>
            <td><a href="magnet:?xt=urn:btih:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb">magnet</a></td>
            <td>1.00 GB</td><td>2026-12-10</td><td>8</td><td>1</td>
          </tr></tbody></table>`;
          queueMicrotask(() => options.onload?.({ status: 200, response: body, responseText: body, responseHeaders: "content-type: text/html; charset=utf-8" }));
          return { abort() {} };
        }
        return baseGm(options);
      };
    });
  });
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    link.textContent = "Underlying movie magnet";
    document.body.append(link);
    window.unsafeWindow.pluginManager.getBean("Fc2Plugin").getRuntimeService("magnet").sourceCache?.clear?.();
  });
  await dialog.locator('[data-jhs-action="magnet-hub"]').click();
  await expect(dialog.locator(".jhs-magnet-ws")).toBeVisible();
  await expect(dialog.locator(".jhs-magnet-ws__agg-pane .magnet-result")).toHaveCount(1);
  await expect(dialog.locator(".jhs-magnet-ws__agg-pane .magnet-result")).toContainText("FC2 movie magnet");
  await expect(dialog.locator(".jhs-magnet-ws__agg-pane .magnet-result")).not.toContainText("Underlying movie magnet");
});

test("NewVideo hover preview follows its owning dialog and is destroyed on close", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-wide", "one deterministic project covers overlay ownership");
  await fulfillHostFixtures(context);
  await page.goto("https://javdb.com/", { waitUntil: "domcontentloaded" });
  await injectUserscriptRuntime(page);
  // Activate the deferred Feature through its real entry before customizing it.
  await page.locator("#newVideoBtn").click();
  await expect(page.locator(".newVideoToolBox")).toBeVisible();
  await page.evaluate(() => window.layer.closeAll());
  await expect(page.locator(".layui-layer")).toHaveCount(0);
  await page.evaluate(async () => {
      await window.__jhsBrowserDiagnostics.activateFeature("new-video");
    const plugin = window.__jhsBrowserDiagnostics.features.newVideo;
    window.__jhsBrowserDiagnostics.detailServices.storage.setLocal("jhs_newVideoViewMode", "list");
    plugin.reloadNewVideoWorkspaceData = async function() {
      this.nvFlatListCache = [{ carNum: "ABC-001", title: "Preview fixture", actressName: "Fixture Actress", publishTime: "2026-09-01", coverUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=", flags: {}, decisionState: "pending" }];
      this.nvJavDbUrl = "https://javdb.com";
      this.nvRenderPage(this.nvRenderGeneration);
    };
    void plugin.openDialog();
  });
  const cover = page.locator(".newVideoToolBox .nv-cover-img");
  // The fixture uses a tiny data URI; dispatch the real delegated boundary
  // event directly so image decoding/viewport visibility cannot mask preview
  // ownership and cleanup behavior.
  await cover.evaluate((image) => {
    image.classList.remove("jhs-is-hidden");
    image.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, cancelable: true, clientX: 80, clientY: 120 }));
  });
  await expect.poll(() => page.evaluate(() => document.querySelector(".image-hover-preview")?.classList.contains("active") === true)).toBe(true);
  const ordering = await page.evaluate(() => {
    const preview = document.querySelector(".image-hover-preview");
    const dialog = [...document.querySelectorAll(".layui-layer")].find((element) => element.querySelector(".newVideoToolBox"));
    const viewer = Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue("--jhs-z-viewer"), 10);
    const loading = Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue("--jhs-z-loading"), 10);
    return { preview: Number.parseInt(preview?.style.zIndex || "0", 10), dialog: Number.parseInt(dialog?.style.zIndex || "0", 10), viewer, loading };
  });
  expect(ordering.preview).toBeGreaterThan(ordering.dialog);
  expect(ordering.preview).toBeLessThan(ordering.viewer);
  expect(ordering.preview).toBeLessThan(ordering.loading);
  await page.evaluate(() => window.layer.closeAll());
  await expect(page.locator(".image-hover-preview")).toHaveCount(0);
});

test("FC2 dialog favorite action targets the FC2 context", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-wide", "one deterministic project covers FC2 state actions");
  const dialog = await openFc2DialogFixture(context, page, { enableLoadReview: "no", enableLoadOtherSite: "no", enableLoadScreenShot: "no" });
  await page.evaluate(() => window.stateService.patch("ABC-001", { favorite: false }, { type: "fixture-seed", record: { carNum: "ABC-001", url: "/v/abc-001", names: "" } }));
  await dialog.locator("#favoriteBtn").click();
  await expect.poll(() => page.evaluate(async () => (await window.stateService.getState("FC2-PPV-4959150"))?.stateFlags?.favorite)).toBe(true);
  await expect.poll(() => page.evaluate(async () => (await window.stateService.getState("ABC-001"))?.stateFlags?.favorite)).toBe(false);
  await expect(dialog).toHaveCount(0);
});

test("FC2 dialog watched action targets the FC2 context", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-wide", "one deterministic project covers FC2 state actions");
  const dialog = await openFc2DialogFixture(context, page, { enableLoadReview: "no", enableLoadOtherSite: "no", enableLoadScreenShot: "no" });
  await page.evaluate(() => window.stateService.patch("ABC-001", { watched: false }, { type: "fixture-seed", record: { carNum: "ABC-001", url: "/v/abc-001", names: "" } }));
  await dialog.locator("#hasWatchBtn").click();
  await expect.poll(() => page.evaluate(async () => (await window.stateService.getState("FC2-PPV-4959150"))?.stateFlags?.watched)).toBe(true);
  await expect.poll(() => page.evaluate(async () => (await window.stateService.getState("ABC-001"))?.stateFlags?.watched)).toBe(false);
  await expect(dialog).toHaveCount(0);
});

test("NewVideo dialog close removes its owned preview instance", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-wide", "one deterministic project covers NewVideo cleanup");
  await fulfillHostFixtures(context);
  await page.goto("https://javdb.com/", { waitUntil: "domcontentloaded" });
  await injectUserscriptRuntime(page);
  await page.evaluate(async () => {
      await window.__jhsBrowserDiagnostics.activateFeature("new-video");
    const plugin = window.__jhsBrowserDiagnostics.features.newVideo;
    plugin.reloadNewVideoWorkspaceData = async function() {
      this.nvFlatListCache = [{ carNum: "ABC-001", title: "Cleanup fixture", actressName: "Fixture Actress", publishTime: "2026-09-01", coverUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=", flags: {}, decisionState: "pending" }];
      this.nvJavDbUrl = "https://javdb.com";
      this.nvRenderPage(this.nvRenderGeneration);
    };
    void plugin.openDialog();
  });
  await expect(page.locator(".newVideoToolBox .nv-cover-img")).toHaveCount(1);
  await page.evaluate(() => window.layer.closeAll());
  await expect(page.locator(".newVideoToolBox")).toHaveCount(0);
  await expect(page.locator(".image-hover-preview")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.imageHoverPreviewObj?.destroyed ?? true)).toBe(true);
});

test("cloud settings dependency status belongs only to the 115 sibling section", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-wide", "one deterministic project covers cloud dependency state");
  const dialog = await (async () => {
    await fulfillHostFixtures(context);
    await page.goto("https://javdb.com/", { waitUntil: "domcontentloaded" });
    await injectUserscriptRuntime(page);
    await page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").openSettingDialog());
    const root = page.locator(".layui-layer");
    await expect(root.locator("#saveBtn")).toHaveAttribute("data-jhs-settings-ready", "true");
    await clickSettingsCategory(root.locator('.side-menu-item[data-panel="cloud-panel"]'));
    return root;
  })();
  await expect(dialog.locator("#one-one-five-state")).toBeVisible();
  await expect(dialog.locator("#check-one-one-five-login")).toBeVisible();
  await expect(dialog.locator("#cloud-settings-catalog .jhs-setting-row")).toHaveCount(14);
  const one115 = dialog.locator('[data-jhs-cloud-group="115"]');
  await expect(one115.locator(".jhs-setting-row")).toHaveCount(12);
  await expect(one115.locator("#one-one-five-state")).toHaveCount(1);
  await expect(one115.locator("#oneOneFiveOfflineFolderId")).toBeVisible();
  await expect(one115.locator("#oneOneFiveRenameTemplate")).toBeVisible();
  await expect(one115.locator('[data-jhs-setting="oneOneFiveSearchScope"] .jhs-select-trigger')).toBeVisible();
  await expect(one115.locator('[data-jhs-setting="oneOneFivePlayerMode"] .jhs-select-trigger')).toBeVisible();
  await expect(one115.locator("#oneOneFiveSubtitleDefaultDir")).toBeVisible();
  await expect(one115.locator('[data-jhs-setting="oneOneFiveSubtitleLangSuffix"] .jhs-select-trigger')).toBeVisible();
  await one115.evaluate(node => node.scrollIntoView({ block: "center" }));
  await expect(one115).toBeInViewport({ ratio: 1 });
  await expect(dialog.locator('[data-jhs-cloud-group="123"] #enable123Offline')).toHaveCount(1);
  await expect(dialog.locator('[data-jhs-cloud-group="general"] #offlineProviderMode')).toHaveCount(1);
});

test("cloud settings save and reopen retains the canonical provider value", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-wide", "one deterministic project covers settings persistence");
  await fulfillHostFixtures(context);
  await page.goto("https://javdb.com/", { waitUntil: "domcontentloaded" });
  await injectUserscriptRuntime(page);
  const openCloud = async () => {
    await page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").openSettingDialog());
    const root = page.locator(".layui-layer");
    await expect(root.locator("#saveBtn")).toHaveAttribute("data-jhs-settings-ready", "true");
    await clickSettingsCategory(root.locator('.side-menu-item[data-panel="cloud-panel"]'));
    await expect(root.locator("#cloud-settings-catalog")).toBeVisible();
    return root;
  };
  let dialog = await openCloud();
  await dialog.locator("#offlineProviderMode").selectOption("115", { force: true });
  await dialog.locator("#saveBtn").click();
  await expect.poll(() => page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").snapshot().offlineProviderMode)).toBe("115");
  await page.evaluate(() => window.layer.closeAll());
  dialog = await openCloud();
  await expect(dialog.locator("#offlineProviderMode")).toHaveValue("115");
});

test("cloud settings reject invalid numeric input by persisting the normalized fallback", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-wide", "one deterministic project covers settings normalization");
  await fulfillHostFixtures(context);
  await page.goto("https://javdb.com/", { waitUntil: "domcontentloaded" });
  await injectUserscriptRuntime(page, { settingOverrides: { oneOneFiveCacheMinutes: 30 } });
  await page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").openSettingDialog());
  const dialog = page.locator(".layui-layer");
  await expect(dialog.locator("#saveBtn")).toHaveAttribute("data-jhs-settings-ready", "true");
  await clickSettingsCategory(dialog.locator('.side-menu-item[data-panel="cloud-panel"]'));
  await expect(dialog.locator("#oneOneFiveCacheMinutes")).toHaveValue("30");
  await dialog.locator("#oneOneFiveCacheMinutes").evaluate((input) => {
    input.value = "";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await dialog.locator("#saveBtn").click();
  await expect.poll(() => page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").snapshot().oneOneFiveCacheMinutes)).toBe(60);
  await expect(dialog.locator("#oneOneFiveCacheMinutes")).toHaveValue("60");
});

test("cloud settings retain the draft and committed value when saving fails", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-wide", "one deterministic project covers cloud settings rollback");
  await fulfillHostFixtures(context);
  await page.goto("https://javdb.com/", { waitUntil: "domcontentloaded" });
  await injectUserscriptRuntime(page);
  await page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").openSettingDialog());
  const dialog = page.locator(".layui-layer");
  await expect(dialog.locator("#saveBtn")).toHaveAttribute("data-jhs-settings-ready", "true");
  await clickSettingsCategory(dialog.locator('.side-menu-item[data-panel="cloud-panel"]'));
  const input = dialog.locator("#oneOneFiveConcurrency");
  await expect(input).toHaveValue("6");
  await page.evaluate(() => {
    const settings = window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings");
    settings.update = () => Promise.reject(new Error("synthetic storage failure"));
  });
  await input.fill("8");
  await input.dispatchEvent("change");
  await dialog.locator("#saveBtn").click();
  await expect(input).toHaveValue("8");
  await expect(dialog.locator("#settings-draft-status")).toContainText("未保存");
  await expect.poll(() => page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").snapshot().oneOneFiveConcurrency ?? 6)).toBe(6);
  await page.evaluate(() => window.layer.closeAll());
  await page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").openSettingDialog());
  await expect(dialog.locator("#saveBtn")).toHaveAttribute("data-jhs-settings-ready", "true");
  await clickSettingsCategory(dialog.locator('.side-menu-item[data-panel="cloud-panel"]'));
  await expect(dialog.locator("#oneOneFiveConcurrency")).toHaveValue("6");
});

test("115 cloud field validation blocks invalid subtitle dir and subdialog Esc/draft sync leaves main settings intact", async ({ context, page }, testInfo) => {
  test.skip(!["desktop-wide", "mobile"].includes(testInfo.project.name), "desktop and mobile cover layout and subdialog workflow");
  await fulfillHostFixtures(context);
  await page.goto("https://javdb.com/", { waitUntil: "domcontentloaded" });
  await injectUserscriptRuntime(page);
  await page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").openSettingDialog("cloud-panel"));
  const dialog = page.locator(".layui-layer").filter({ has: page.locator("#saveBtn") });
  await expect(dialog.locator("#saveBtn")).toHaveAttribute("data-jhs-settings-ready", "true");
  const one115 = dialog.locator('[data-jhs-cloud-group="115"]');
  if (testInfo.project.name === "desktop-wide") {
    await one115.evaluate(node => node.scrollIntoView({ block: "center" }));
    await expect(one115).toBeInViewport({ ratio: 1 });
  } else {
    const overflow = await dialog.locator(".jhs-setting-body").evaluate(node => node.scrollWidth > node.clientWidth + 1);
    expect(overflow).toBe(false);
    for (const selector of [
      "#check-one-one-five-login",
      "#oneOneFiveSubtitleDefaultDir",
      '[data-jhs-setting="oneOneFiveSearchScope"] .jhs-select-trigger',
      '[data-jhs-setting="oneOneFivePlayerMode"] .jhs-select-trigger',
      '[data-jhs-setting="oneOneFiveSubtitleLangSuffix"] .jhs-select-trigger',
    ]) {
      const box = await one115.locator(selector).boundingBox();
      expect(box?.height ?? 0, `${selector} mobile touch height >= 44px`).toBeGreaterThanOrEqual(44);
    }
  }
  const dirInput = dialog.locator("#oneOneFiveSubtitleDefaultDir");
  await dirInput.fill("../forbidden");
  await dialog.locator("#saveBtn").click();
  await expect(dirInput).toHaveAttribute("aria-invalid", "true");
  await expect(dirInput).toBeFocused();
  await expect(dialog.locator("#jhs-cloud-error-oneOneFiveSubtitleDefaultDir")).toBeVisible();
  await dirInput.fill("/字幕/中字");
  await dirInput.press("Tab");
  await expect(dirInput).not.toHaveAttribute("aria-invalid", "true");

  // Exercise nested subdialog shell inside the live full-settings dialog (Esc only closes subdialog + restores trigger focus, cancel discards, validation blocks, apply updates draft only until save).
  await page.evaluate(() => {
    const plugin = window.unsafeWindow.pluginManager.getBean("SettingPlugin");
    const root = plugin._settingsDialog.root;
    root.data("jhsOne115SubdialogEntries", [{
      id: "demo-115-advanced",
      title: "高级配置测试",
      keys: ["oneOneFiveSubtitleDefaultDir"],
      summary: (snap) => snap.oneOneFiveSubtitleDefaultDir || "未设置",
      renderBody: ({ document: doc, body, draft }) => {
        const input = doc.createElement("input");
        input.type = "text";
        input.className = "jhs-field";
        input.setAttribute("data-test-sub-dir", "");
        input.value = draft.oneOneFiveSubtitleDefaultDir || "";
        input.addEventListener("input", () => { draft.oneOneFiveSubtitleDefaultDir = input.value; });
        body.append(input);
        return {
          validate: (d) => String(d.oneOneFiveSubtitleDefaultDir || "").includes("..")
            ? { valid: false, message: "目录不能包含 ..", field: input }
            : null,
        };
      },
    }]);
    plugin._cloudSettingBinding.dispose();
    plugin._cloudSettingBinding = null;
    root.find("#cloud-settings-catalog").empty();
    plugin.renderCloudSettings(root, plugin.fullResources.getCloudSettings());
  });
  const subBtn = dialog.locator('[data-jhs-115-subdialog="demo-115-advanced"]');
  if (testInfo.project.name === "mobile") {
    await subBtn.scrollIntoViewIfNeeded();
    const subBtnBox = await subBtn.boundingBox();
    expect(subBtnBox?.height ?? 0, "subdialog trigger mobile touch height >= 44px").toBeGreaterThanOrEqual(44);
    const mobileOverflow = await dialog.locator(".jhs-setting-body").evaluate(node => node.scrollWidth > node.clientWidth + 1);
    expect(mobileOverflow).toBe(false);
  }
  await subBtn.focus();
  await subBtn.click();
  const subShell = page.locator('[data-jhs-115-subdialog-shell]');
  await expect(subShell).toBeVisible();
  if (testInfo.project.name === "mobile") {
    const subOverflow = await subShell.locator(".jhs-115-subdialog__body").evaluate(node => node.scrollWidth > node.clientWidth + 1);
    expect(subOverflow).toBe(false);
    for (const btnSelector of ["[data-jhs-115-subdialog-cancel]", "[data-jhs-115-subdialog-apply]"]) {
      const btnBox = await subShell.locator(btnSelector).boundingBox();
      expect(btnBox?.height ?? 0, `${btnSelector} mobile touch height >= 44px`).toBeGreaterThanOrEqual(44);
    }
  }
  await subShell.locator("[data-test-sub-dir]").fill("../sub-invalid");
  await expect(subShell.locator('[role="alert"]')).toContainText("目录不能包含 ..");
  await subShell.locator("[data-jhs-115-subdialog-apply]").click();
  await expect(subShell).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(subShell).toHaveCount(0);
  await expect(dialog.locator("#saveBtn")).toBeVisible();
  await expect(subBtn).toBeFocused();
  await expect(dialog.locator("#oneOneFiveSubtitleDefaultDir")).toHaveValue("/字幕/中字");

  await subBtn.click();
  await expect(subShell).toBeVisible();
  await subShell.locator("[data-test-sub-dir]").fill("/将被取消的草稿");
  await subShell.locator("[data-jhs-115-subdialog-cancel]").click();
  await expect(subShell).toHaveCount(0);
  await expect(dialog.locator("#oneOneFiveSubtitleDefaultDir")).toHaveValue("/字幕/中字");

  await subBtn.click();
  await expect(subShell).toBeVisible();
  await subShell.locator("[data-test-sub-dir]").fill("/草稿同步目录");
  await subShell.locator("[data-jhs-115-subdialog-apply]").click();
  await expect(subShell).toHaveCount(0);
  await expect(dialog.locator("#oneOneFiveSubtitleDefaultDir")).toHaveValue("/草稿同步目录");
  await expect(dialog.locator("#discardSettingsBtn")).toBeVisible();
  await dialog.locator("#saveBtn").click();
  await expect.poll(() => page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").snapshot().oneOneFiveSubtitleDefaultDir)).toBe("/草稿同步目录");
});
