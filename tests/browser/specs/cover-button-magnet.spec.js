import { expect, test } from "@playwright/test";
import { injectRealLayer } from "../harness/real-layer.js";
import { fulfillHostFixtures, injectUserscriptRuntime } from "../harness/runtime.js";

function installMockBridges(page) {
  return page.evaluate(() => {
    const baseRequest = window.GM_xmlhttpRequest;
    window.GM_xmlhttpRequest = (options = {}) => {
      const url = String(options.url || "");
      if (url.includes("u9a9.com")) {
        const html = `<!doctype html><html><body><table class="torrent-list"><tbody><tr>
          <td>Video</td>
          <td><a href="/view/1" title="ABC-123 1080p 中文字幕">ABC-123 1080p 中文字幕</a></td>
          <td><a href="magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567">magnet</a></td>
          <td>2.4 GB</td><td>2026-08-25</td><td>12</td><td>1</td>
        </tr></tbody></table></body></html>`;
        queueMicrotask(() => options.onload?.({ status: 200, responseText: html, response: html, responseHeaders: "content-type: text/html" }));
        return { abort() {} };
      }
      if (url.includes("u3c3.com")) {
        const html = "<!doctype html><html><head><script>function search21(){var t=\"mock1234\";}</script></head><body><table class=\"torrent-list\"><tbody></tbody></table></body></html>";
        queueMicrotask(() => options.onload?.({ status: 200, responseText: html, response: html, responseHeaders: "content-type: text/html" }));
        return { abort() {} };
      }
      if (url.includes("nyaa.si") || url.includes("btsow")) {
        const html = "<!doctype html><html><body><table class=\"torrent-list\"><tbody></tbody></table></body></html>";
        queueMicrotask(() => options.onload?.({ status: 200, responseText: html, response: html, responseHeaders: "content-type: text/html" }));
        return { abort() {} };
      }
      if (url.includes("sokitty")) {
        const html = "<!doctype html><html><head><title>SoKitty 搜索结果</title></head><body></body></html>";
        queueMicrotask(() => options.onload?.({ status: 200, responseText: html, response: html, responseHeaders: "content-type: text/html" }));
        return { abort() {} };
      }
      if (url.includes("xn--mag-zna.net")) {
        const html = "<!doctype html><html><body><input name=\"q\" value=\"\"></body></html>";
        queueMicrotask(() => options.onload?.({ status: 200, responseText: html, response: html, responseHeaders: "content-type: text/html" }));
        return { abort() {} };
      }
      if (url.includes("jdforrepam.com")) {
        const payload = JSON.stringify({ success: 1, data: { movies: [] } });
        queueMicrotask(() => options.onload?.({ status: 200, responseText: payload, response: { success: 1, data: { movies: [] } }, responseHeaders: "content-type: application/json" }));
        return { abort() {} };
      }
      if (url.includes("javdb.com")) {
        const html = "<!doctype html><html><body><div class=\"movie-list\"></div></body></html>";
        queueMicrotask(() => options.onload?.({ status: 200, responseText: html, response: html, responseHeaders: "content-type: text/html" }));
        return { abort() {} };
      }
      if (url.includes("subtitlecat.com")) {
        const html = "<!doctype html><html><body><table class=\"sub-table\"><tbody></tbody></table></body></html>";
        queueMicrotask(() => options.onload?.({ status: 200, responseText: html, response: html, responseHeaders: "content-type: text/html" }));
        return { abort() {} };
      }
      if (url.includes("xunlei")) {
        const payload = JSON.stringify({ code: 0, data: [] });
        queueMicrotask(() => options.onload?.({ status: 200, responseText: payload, response: { code: 0, data: [] }, responseHeaders: "content-type: application/json" }));
        return { abort() {} };
      }
      return baseRequest(options);
    };
  });
}

function attachConsoleErrorCollector(page) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.stack || error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    // fulfillHostFixtures intentionally aborts external fixture subresources with ERR_BLOCKED_BY_CLIENT.
    if (text.includes("ERR_BLOCKED_BY_CLIENT")) return;
    errors.push(`console.error: ${text}`);
  });
  return errors;
}

async function readDiagnosticErrors(page) {
  return page.evaluate(() => window.__jhsBrowserDiagnostics?.diagnostics?.exportSnapshot?.()?.errors ?? []);
}

async function assertDialogMagnetUi(magnetDialog, projectName) {
  const header = magnetDialog.locator(".jhs-magnet-ws__header");
  await expect(header).toBeVisible();
  await expect(magnetDialog.locator(".jhs-magnet-ws__sort-bar button[data-sort]")).toHaveCount(5);

  const headerStyle = await header.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      position: style.position,
      top: style.top,
      display: style.display,
      backgroundColor: style.backgroundColor,
      borderTopWidth: style.borderTopWidth,
    };
  });
  expect(headerStyle.position).toBe("sticky");
  expect(headerStyle.top).toBe("0px");
  expect(headerStyle.display).toBe("grid");
  expect(headerStyle.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  expect(headerStyle.borderTopWidth).not.toBe("0px");

  const row = magnetDialog.locator(".magnet-result").first();
  await expect(row).toBeVisible();
  await expect(row.locator(".jhs-magnet-sources")).toBeHidden();

  const rowBox = await row.boundingBox();
  const titleBox = await row.locator(".magnet-title").boundingBox();
  const copyBox = await row.locator(".magnet-copy").boundingBox();
  expect(rowBox).not.toBeNull();
  expect(titleBox).not.toBeNull();
  expect(copyBox).not.toBeNull();

  if (projectName === "desktop-wide") {
    expect(copyBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 2);
    expect(copyBox.x + copyBox.width).toBeGreaterThanOrEqual(rowBox.x + rowBox.width - 24);
  }

  if (projectName === "mobile") {
    const overflow = await magnetDialog.evaluate((dialog) => {
      const container = dialog.querySelector(".magnet-container");
      return {
        dialogOverflow: dialog.scrollWidth > dialog.clientWidth + 1,
        containerOverflow: container ? container.scrollWidth > container.clientWidth + 1 : true,
        docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      };
    });
    expect(overflow).toEqual({
      dialogOverflow: false,
      containerOverflow: false,
      docOverflow: false,
    });
  }

  const buttons = row.locator(".magnet-copy .jhs-btn:visible");
  const btnCount = await buttons.count();
  expect(btnCount).toBeGreaterThanOrEqual(2);
  const boxes = [];
  for (let i = 0; i < btnCount; i++) {
    const box = await buttons.nth(i).boundingBox();
    expect(box).not.toBeNull();
    boxes.push(box);
  }
  const baseHeight = boxes[0].height;
  for (const box of boxes) {
    expect(Math.abs(box.height - baseHeight)).toBeLessThanOrEqual(1);
  }
}

for (const theme of ["light", "dark"]) {
  test(`JavDB list card renders magnet and subtitle buttons cleanly in ${theme} theme`, async ({ context, page }, testInfo) => {
    test.skip(!["desktop-wide", "mobile"].includes(testInfo.project.name), "covers desktop-wide and mobile viewports");
    const errors = attachConsoleErrorCollector(page);
    await fulfillHostFixtures(context);
    await page.goto("https://javdb.com/", { waitUntil: "domcontentloaded" });
    await injectUserscriptRuntime(page, {
      hostStyles: true,
      settingOverrides: {
        themeMode: theme,
        autoPage: "no",
        defaultQuickFilterTab: "all",
        enableLoadPreviewVideo: "no",
        enableLoadScreenShot: "no",
      },
    });
    await page.addStyleTag({ content: ".movie-list .item .tags { display: flex !important; flex-wrap: wrap; }" });

    const tools = page.locator(".movie-list .item .jhs-cover-tools").first();
    const magnetBtn = tools.locator(".magnetSvg");
    const subtitleBtn = tools.locator(".subtitleSvg");
    await expect(magnetBtn).toBeVisible();
    await expect(subtitleBtn).toBeVisible();
    await expect(magnetBtn.locator('svg[data-jhs-icon="magnet"]')).toHaveCount(1);
    await expect(subtitleBtn.locator('svg[data-jhs-icon="captions"]')).toHaveCount(1);

    const layout = await tools.evaluate((element) => {
      const children = [...element.children].map((node) => node.className);
      const magnetRect = element.querySelector(".magnetSvg").getBoundingClientRect();
      const subtitleRect = element.querySelector(".subtitleSvg").getBoundingClientRect();
      const toolsRect = element.getBoundingClientRect();
      const docOverflow = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
      const buttons = [...element.children].filter((node) => getComputedStyle(node).display !== "none");
      const outOfBounds = buttons.some((node) => {
        const rect = node.getBoundingClientRect();
        return rect.left < toolsRect.left - 1 || rect.right > toolsRect.right + 1;
      });
      return {
        firstThreeClasses: children.slice(0, 3),
        magnetHeight: magnetRect.height,
        subtitleHeight: subtitleRect.height,
        sameRowOnStart: Math.abs(magnetRect.top - subtitleRect.top) <= 1,
        docOverflow,
        outOfBounds,
      };
    });

    expect(layout.firstThreeClasses[0]).toContain("magnetSvg");
    expect(layout.firstThreeClasses[1]).toContain("subtitleSvg");
    expect(layout.firstThreeClasses[2]).toContain("screenSvg");
    expect(layout.sameRowOnStart).toBe(true);
    expect(layout.docOverflow).toBe(false);
    expect(layout.outOfBounds).toBe(false);
    if (testInfo.project.name === "mobile") {
      expect(layout.magnetHeight).toBeGreaterThanOrEqual(44);
      expect(layout.subtitleHeight).toBeGreaterThanOrEqual(44);
    }
    expect(errors).toEqual([]);
    expect(await readDiagnosticErrors(page)).toEqual([]);
  });

  test(`JavBus list card renders magnet and subtitle buttons cleanly in ${theme} theme`, async ({ context, page }, testInfo) => {
    test.skip(!["desktop-wide", "mobile"].includes(testInfo.project.name), "covers desktop-wide and mobile viewports");
    const errors = attachConsoleErrorCollector(page);
    await fulfillHostFixtures(context);
    await page.goto("https://www.javbus.com/", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      const anchor = document.querySelector("#waterfall .movie-box a, .masonry .movie-box a");
      if (!anchor) throw new Error("JavBus card anchor missing");
      const img = anchor.querySelector("img");
      anchor.innerHTML = "";
      const frame = document.createElement("div");
      frame.className = "photo-frame";
      if (img) frame.append(img);
      const info = document.createElement("div");
      info.className = "photo-info";
      info.innerHTML = "<span>JavBus Fixture Movie<br><date>ABC-123</date> / <date>2026-08-25</date></span>";
      anchor.append(frame, info);
    });
    await injectUserscriptRuntime(page, {
      hostStyles: true,
      settingOverrides: {
        themeMode: theme,
        autoPage: "no",
        defaultQuickFilterTab: "all",
        enableLoadPreviewVideo: "no",
        enableLoadScreenShot: "no",
      },
    });

    const tools = page.locator(".movie-box .photo-info .jhs-cover-tools").first();
    const magnetBtn = tools.locator(".magnetSvg");
    const subtitleBtn = tools.locator(".subtitleSvg");
    await expect(magnetBtn).toBeVisible();
    await expect(subtitleBtn).toBeVisible();

    const layout = await tools.evaluate((element) => {
      const magnetRect = element.querySelector(".magnetSvg").getBoundingClientRect();
      const subtitleRect = element.querySelector(".subtitleSvg").getBoundingClientRect();
      return {
        firstTwo: [...element.children].slice(0, 2).map((node) => node.className),
        magnetHeight: magnetRect.height,
        subtitleHeight: subtitleRect.height,
        docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      };
    });

    expect(layout.firstTwo[0]).toContain("magnetSvg");
    expect(layout.firstTwo[1]).toContain("subtitleSvg");
    expect(layout.docOverflow).toBe(false);
    if (testInfo.project.name === "mobile") {
      expect(layout.magnetHeight).toBeGreaterThanOrEqual(44);
      expect(layout.subtitleHeight).toBeGreaterThanOrEqual(44);
    }
    expect(errors).toEqual([]);
    expect(await readDiagnosticErrors(page)).toEqual([]);
  });
}

test("clicking JavBus list card magnet and subtitle buttons opens dialogs with movie context and restores focus on close", async ({ context, page }, testInfo) => {
  test.skip(!["desktop-wide", "mobile"].includes(testInfo.project.name), "covers desktop-wide and mobile JavBus interaction flows");
  const errors = attachConsoleErrorCollector(page);
  await fulfillHostFixtures(context);
  await page.goto("https://www.javbus.com/", { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    const anchor = document.querySelector("#waterfall .movie-box a, .masonry .movie-box a");
    if (!anchor) throw new Error("JavBus card anchor missing");
    const img = anchor.querySelector("img");
    anchor.innerHTML = "";
    const frame = document.createElement("div");
    frame.className = "photo-frame";
    if (img) frame.append(img);
    const info = document.createElement("div");
    info.className = "photo-info";
    info.innerHTML = "<span>JavBus Fixture Movie<br><date>ABC-123</date> / <date>2026-08-25</date></span>";
    anchor.append(frame, info);
  });
  await injectUserscriptRuntime(page, {
    hostStyles: true,
    beforeUserscriptInjection: async (targetPage) => {
      await injectRealLayer(targetPage);
      await installMockBridges(targetPage);
    },
    settingOverrides: {
      autoPage: "no",
      defaultQuickFilterTab: "all",
      enable123Offline: true,
      enableLoadPreviewVideo: "no",
      enableLoadScreenShot: "no",
      magnetBuiltInSources: JSON.stringify([
        { id: "u9a9", enabled: true },
        { id: "u3c3", enabled: false },
        { id: "sukebei", enabled: false },
        { id: "btsow", enabled: false },
      ]),
    },
  });

  const tools = page.locator(".movie-box .photo-info .jhs-cover-tools").first();
  const magnetBtn = tools.locator(".magnetSvg");
  const subtitleBtn = tools.locator(".subtitleSvg");

  await magnetBtn.focus();
  await magnetBtn.click();
  const magnetDialog = page.locator(".layui-layer .jhs-magnet-dialog");
  await expect(magnetDialog).toBeVisible();
  await expect(magnetDialog.locator(".magnet-container")).toBeVisible();
  await expect(magnetDialog.locator(".jhs-offline-btn")).toHaveCount(1);
  await expect(magnetDialog.locator('[data-engine="native-javbus"]')).toHaveCount(0);
  await assertDialogMagnetUi(magnetDialog, testInfo.project.name);

  const contextInfo = await magnetDialog.evaluate((root) => ({
    dialogCarNum: root.__jhsMovieContext?.carNum,
    dialogSurface: root.__jhsMovieContext?.surface,
    containerCarNum: root.querySelector(".magnet-container")?.__jhsMovieContext?.carNum,
    styleTagCount: document.querySelectorAll("#jhs-magnet-dialog-feature").length,
  }));
  expect(contextInfo).toEqual({
    dialogCarNum: "ABC-123",
    dialogSurface: "list-item",
    containerCarNum: "ABC-123",
    styleTagCount: 1,
  });

  await page.keyboard.press("Escape");
  await expect(magnetDialog).toHaveCount(0);
  await expect(magnetBtn).toBeFocused();

  await subtitleBtn.focus();
  await subtitleBtn.click();
  const subtitleDialog = page.locator(".layui-layer .jhs-subtitles");
  await expect(subtitleDialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(subtitleDialog).toHaveCount(0);
  await expect(subtitleBtn).toBeFocused();

  expect(errors).toEqual([]);
  expect(await readDiagnosticErrors(page)).toEqual([]);
});

test("clicking magnet and subtitle buttons opens dialogs with movie context and restores focus on close", async ({ context, page }, testInfo) => {
  test.skip(!["desktop-wide", "mobile"].includes(testInfo.project.name), "covers desktop-wide and mobile interaction flows");
  const errors = attachConsoleErrorCollector(page);
  await fulfillHostFixtures(context);
  await page.goto("https://javdb.com/", { waitUntil: "domcontentloaded" });
  await injectUserscriptRuntime(page, {
    hostStyles: true,
    beforeUserscriptInjection: async (targetPage) => {
      await injectRealLayer(targetPage);
      await installMockBridges(targetPage);
    },
    settingOverrides: {
      autoPage: "no",
      defaultQuickFilterTab: "all",
      enable123Offline: true,
      enableLoadPreviewVideo: "no",
      enableLoadScreenShot: "no",
      magnetBuiltInSources: JSON.stringify([
        { id: "u9a9", enabled: true },
        { id: "u3c3", enabled: false },
        { id: "sukebei", enabled: false },
        { id: "btsow", enabled: false },
      ]),
    },
  });
  await page.addStyleTag({ content: ".movie-list .item .tags { display: flex !important; flex-wrap: wrap; }" });

  const magnetBtn = page.locator(".movie-list .item .jhs-cover-tools .magnetSvg").first();
  const subtitleBtn = page.locator(".movie-list .item .jhs-cover-tools .subtitleSvg").first();

  await magnetBtn.focus();
  await magnetBtn.click();
  const magnetDialog = page.locator(".layui-layer .jhs-magnet-dialog");
  await expect(magnetDialog).toBeVisible();
  await expect(magnetDialog.locator(".magnet-container")).toBeVisible();
  await expect(magnetDialog.locator(".jhs-offline-btn")).toHaveCount(1);
  await expect(magnetDialog.locator('[data-engine="native-javdb"]')).toHaveCount(0);
  await assertDialogMagnetUi(magnetDialog, testInfo.project.name);

  const contextInfo = await magnetDialog.evaluate((root) => ({
    dialogCarNum: root.__jhsMovieContext?.carNum,
    dialogSurface: root.__jhsMovieContext?.surface,
    containerCarNum: root.querySelector(".magnet-container")?.__jhsMovieContext?.carNum,
    styleTagCount: document.querySelectorAll("#jhs-magnet-dialog-feature").length,
  }));
  expect(contextInfo).toEqual({
    dialogCarNum: "ABC-123",
    dialogSurface: "list-item",
    containerCarNum: "ABC-123",
    styleTagCount: 1,
  });

  await page.keyboard.press("Escape");
  await expect(magnetDialog).toHaveCount(0);
  await expect(magnetBtn).toBeFocused();

  await subtitleBtn.focus();
  await subtitleBtn.click();
  const subtitleDialog = page.locator(".layui-layer .jhs-subtitles");
  await expect(subtitleDialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(subtitleDialog).toHaveCount(0);
  await expect(subtitleBtn).toBeFocused();

  expect(errors).toEqual([]);
  expect(await readDiagnosticErrors(page)).toEqual([]);
});

test("card magnet and subtitle buttons respond live to setting switches and feature gating", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-wide", "one deterministic project verifies live setting toggles and feature gating");
  const errors = attachConsoleErrorCollector(page);
  await fulfillHostFixtures(context);
  await page.goto("https://javdb.com/", { waitUntil: "domcontentloaded" });
  await injectUserscriptRuntime(page, {
    hostStyles: true,
    settingOverrides: { autoPage: "no", defaultQuickFilterTab: "all", enableLoadPreviewVideo: "no" },
  });
  await page.addStyleTag({ content: ".movie-list .item .tags { display: flex !important; flex-wrap: wrap; }" });

  const magnetBtn = page.locator(".movie-list .item .jhs-cover-tools .magnetSvg").first();
  const subtitleBtn = page.locator(".movie-list .item .jhs-cover-tools .subtitleSvg").first();
  await expect(magnetBtn).toBeVisible();
  await expect(subtitleBtn).toBeVisible();

  await page.evaluate(async () => {
    const settings = window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings");
    await settings.set("enableMagnetSvg", "no");
    await settings.set("enableSubtitleSvg", "no");
  });
  await expect(magnetBtn).toBeHidden();
  await expect(subtitleBtn).toBeHidden();

  await page.evaluate(async () => {
    const settings = window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings");
    await settings.set("enableMagnetSvg", "yes");
    await settings.set("enableSubtitleSvg", "yes");
  });
  await expect(magnetBtn).toBeVisible();
  await expect(subtitleBtn).toBeVisible();
  expect(await readDiagnosticErrors(page)).toEqual([]);
  await page.close();

  const gatedPage = await context.newPage();
  const gatedErrors = attachConsoleErrorCollector(gatedPage);
  await gatedPage.goto("https://javdb.com/", { waitUntil: "domcontentloaded" });
  await injectUserscriptRuntime(gatedPage, {
    hostStyles: true,
    disabledPlugins: ["MagnetHubPlugin"],
    settingOverrides: { autoPage: "no", defaultQuickFilterTab: "all", enableLoadPreviewVideo: "no" },
  });
  await gatedPage.addStyleTag({ content: ".movie-list .item .tags { display: flex !important; flex-wrap: wrap; }" });
  await expect(gatedPage.locator(".movie-list .item .jhs-cover-tools .magnetSvg").first()).toBeHidden();
  await expect(gatedPage.locator(".movie-list .item .jhs-cover-tools .subtitleSvg").first()).toBeVisible();
  expect(await readDiagnosticErrors(gatedPage)).toEqual([]);
  await gatedPage.close();

  expect(errors).toEqual([]);
  expect(gatedErrors).toEqual([]);
});
