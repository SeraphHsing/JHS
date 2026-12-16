import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { assertNoHorizontalOverflow, fulfillHostFixtures, injectUserscriptRuntime } from "../harness/runtime.js";
import { injectRealLayer } from "../harness/real-layer.js";

test.beforeEach(({}, testInfo) => {
  test.skip(!["desktop-wide", "mobile"].includes(testInfo.project.name), "桌面端与移动端真实 Chrome 双端验证");
});

const HASH_NATIVE_MAG = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const HASH_ED2K = "0123456789abcdef0123456789abcdef";
const ED2K_URI = `ed2k://|file|ABC-123.mp4|2147483648|${HASH_ED2K}|/`;
const HASH_EXT_MULTI = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const HASH_EXT_U3C3 = "cccccccccccccccccccccccccccccccccccccccc";

function buildMagnetDetailHtml() {
  return readFile(new URL("../fixtures/javdb-detail-interactions.html", import.meta.url), "utf8").then((html) =>
    html.replace(
      /<div id="magnets-content">[\s\S]*?<\/div><\/div><\/div><\/section>/,
      `<div id="magnets-content">
        <div class="item columns is-desktop">
          <div class="magnet-name column is-four-fifths">
            <a href="magnet:?xt=urn:btih:${HASH_NATIVE_MAG}"><span class="name">ABC-123 4K 中文</span><span class="tag">字幕</span><span class="tag">高清</span></a>
            <div class="meta">6.40 GB, 3 个文件</div>
          </div>
          <div class="buttons column"><button class="button is-small copy-to-clipboard" data-clipboard-text="magnet:?xt=urn:btih:${HASH_NATIVE_MAG}">复制</button></div>
          <div class="date column">2026-12-10</div>
        </div>
        <div class="item columns is-desktop">
          <div class="magnet-name column is-four-fifths">
            <a href="${EDK_PLACEHOLDER}"><span class="name">ABC-123.mp4</span></a>
            <div class="meta">1 个文件</div>
          </div>
          <div class="buttons column"><button class="button is-small copy-to-clipboard" data-clipboard-text="${EDK_PLACEHOLDER}">复制</button></div>
          <div class="date column">2026-11-20</div>
        </div>
      </div></div></section>`,
    ).replaceAll(EDK_PLACEHOLDER, ED2K_URI),
  );
}
const EDK_PLACEHOLDER = "__JHS_ED2K_URI__";

function installMockTorrentSources(hostPage, { receiptDigestHex }) {
  return hostPage.evaluate(({ digestHex, hashMulti, hashU3c3 }) => {
    window.localStorage.setItem(
      `jhs_offline_receipt_v1:${digestHex}`,
      JSON.stringify({ state: "submitted", at: Date.now(), providerId: "115" }),
    );
    let u3c3SearchCount = 0;
    const baseGmRequest = window.GM_xmlhttpRequest;
    window.GM_xmlhttpRequest = (options) => {
      const url = String(options.url || "");
      const deliver = (status, responseText) => {
        window.__jhsBrowserDiagnostics.requests.push({ method: options.method || "GET", url });
        let aborted = false;
        queueMicrotask(() => {
          if (aborted) return;
          options.onload?.({
            status,
            response: responseText,
            responseText,
            responseHeaders: "content-type: text/html; charset=utf-8",
          });
        });
        return { abort() { aborted = true; options.onabort?.(); } };
      };

      if (url.startsWith("https://u9a9.com/")) {
        return deliver(200, `
          <table class="torrent-list"><tbody>
            <tr>
              <td></td>
              <td><a href="/view/101">ABC-123 4K 聚合优选</a></td>
              <td><a href="magnet:?xt=urn:btih:${hashMulti}">magnet</a></td>
              <td>5.80 GB</td><td>2026-12-12</td><td>42</td><td>3</td>
            </tr>
          </tbody></table>
        `);
      }
      if (url.startsWith("https://w1.sokitty.me/")) {
        return deliver(200, `
          <div class="panel search-panel">
            <h3 class="panel-title"><a class="list-title" href="/bt/${hashMulti}">ABC-123 4K 聚合优选</a></h3>
            <div class="panel-footer"><span class="info-item">5.80 GB</span><span class="info-item">2026-12-12</span></div>
          </div>
        `);
      }
      if (url.startsWith("https://sukebei.nyaa.si/")) {
        return deliver(200, `<table class="torrent-list"><tbody></tbody></table><div>No results</div>`);
      }
      if (url.startsWith("https://u3c3.com/")) {
        if (!url.includes("search=")) {
          return deliver(200, `<html><script>function search21(){var tok="tok257";return tok;}</script></html>`);
        }
        u3c3SearchCount += 1;
        if (u3c3SearchCount === 1) {
          return deliver(403, `<html><title>Just a moment...</title><div>Cloudflare cf-chl-</div></html>`);
        }
        return deliver(200, `
          <table class="torrent-list"><tbody>
            <tr class="default">
              <td></td>
              <td><a href="/view/303">ABC-123 1080P 中字 U3C3</a></td>
              <td><a href="magnet:?xt=urn:btih:${hashU3c3}">magnet</a></td>
              <td>3.20 GB</td><td>2026-12-13</td><td>18</td><td>2</td>
            </tr>
          </tbody></table>
        `);
      }
      return deliver(200, "<html><body></body></html>");
    };
  }, { digestHex: receiptDigestHex, hashMulti: HASH_EXT_MULTI, hashU3c3: HASH_EXT_U3C3 });
}

function trackErrors(page) {
  const consoleErrors = [];
  const pageErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !msg.text().includes("ERR_BLOCKED_BY_CLIENT")) consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));
  return { consoleErrors, pageErrors };
}

test("default native-replace dual tabs: zero initial requests, ed2k & offline receipt, lazy aggregate, chip filter, retry-failed only, and mode restore", async ({ page, context }) => {
  const { consoleErrors, pageErrors } = trackErrors(page);

  await fulfillHostFixtures(context);
  const html = await buildMagnetDetailHtml();
  await context.route("https://javdb.com/v/**", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: html }));

  const receiptDigestHex = createHash("sha256").update(ED2K_URI).digest("hex");
  await page.goto("https://javdb.com/v/test-agg");
  await injectUserscriptRuntime(page, {
    hostStyles: true,
    settingOverrides: {
      enableLoadReview: "no",
      enableLoadRelatedList: "no",
      enableLoadOtherSite: "no",
      enableLoadPreviewVideo: "no",
      enableMagnetsFilter: "no",
      magnetDisplayMode: "native-replace",
      nativeMagnetDefaultTab: "native",
    },
    beforeUserscriptInjection: (hostPage) => installMockTorrentSources(hostPage, { receiptDigestHex }),
  });

  // 1. Default native-replace hides native #magnets-content and renders dual tabs with zero external requests
  await expect(page.locator("#magnets-content")).toBeHidden();
  const ws = page.locator("[data-jhs-native-magnet-workspace]");
  await expect(ws).toBeVisible();
  await expect(ws.locator('[data-tab="native"]')).toHaveAttribute("aria-selected", "true");
  await expect(ws.locator('[data-tab="native"]')).toContainText("站内磁力 (2)");
  expect(await page.evaluate(() => window.__jhsBrowserDiagnostics.requests)).toEqual([]);

  // 2. Native tab shows ED2K badge and persisted "已离线" receipt badge
  const nativePane = ws.locator(".jhs-magnet-ws__native-pane");
  await expect(nativePane.locator(".magnet-result")).toHaveCount(2);
  await expect(nativePane).toContainText("ED2K");
  await expect(nativePane.locator(".jhs-magnet-receipt")).toContainText("已离线");
  await assertNoHorizontalOverflow(page);

  // 3. Switch to aggregate tab -> lazy loads sources, shows multi-source merge & U3C3 CF_BLOCKED error
  await ws.locator('[data-tab="aggregate"]').click();
  const aggPane = ws.locator(".jhs-magnet-ws__agg-pane");
  await expect(aggPane.locator(".magnet-result")).toHaveCount(3);
  await expect(aggPane).toContainText("多站 2");
  await expect(aggPane.locator(".jhs-magnet-ws__source-errors")).toContainText("U3C3");
  await expect(aggPane.locator(".jhs-magnet-ws__source-errors")).toContainText("CF_BLOCKED");
  await assertNoHorizontalOverflow(page);

  // 4. Local source chip instant filter (zero new requests)
  const requestsBeforeChip = await page.evaluate(() => window.__jhsBrowserDiagnostics.requests.length);
  await aggPane.locator('.jhs-magnet-source-chip[data-source-id="sukebei"]').click();
  await expect(aggPane.locator(".magnet-result")).toHaveCount(0);
  await aggPane.locator('.jhs-magnet-source-chip[data-source-id="sukebei"]').click();
  await expect(aggPane.locator(".magnet-result")).toHaveCount(3);
  expect(await page.evaluate(() => window.__jhsBrowserDiagnostics.requests.length)).toBe(requestsBeforeChip);

  // 5. Retry failed sources only -> only U3C3 re-queries and succeeds
  const requestsBeforeRetry = await page.evaluate(() => window.__jhsBrowserDiagnostics.requests.length);
  await aggPane.locator('[data-action="retry-failed"]').click();
  await expect(aggPane.locator(".magnet-result")).toHaveCount(4);
  await expect(aggPane.locator(".jhs-magnet-ws__source-errors")).toBeHidden();
  const newRequests = await page.evaluate((from) => window.__jhsBrowserDiagnostics.requests.slice(from).map((r) => r.url), requestsBeforeRetry);
  expect(newRequests.length).toBeGreaterThanOrEqual(1);
  expect(newRequests.every((url) => url.startsWith("https://u3c3.com/"))).toBe(true);

  // 6. Live switch to native-dialog restores host table and lets MagnetFilterController take over
  await page.evaluate(async () => {
    await window.settingsService.set("magnetDisplayMode", "native-dialog");
    await window.settingsService.set("enableMagnetsFilter", "yes");
  });
  await expect(ws).toHaveCount(0);
  await expect(page.locator("#magnets-content")).toBeVisible();
  await expect(page.locator("#magnets-content .jhs-magnet-score")).toHaveCount(2);
  await expect(page.locator("#magnets-content .jhs-magnet-score").first()).toContainText("高");

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("yields to third-party magnet assistant and delegates #magnetSearchBtn via magnet.open", async ({ page, context }) => {
  const { consoleErrors, pageErrors } = trackErrors(page);

  await fulfillHostFixtures(context);
  const html = await buildMagnetDetailHtml();
  await context.route("https://javdb.com/v/**", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: html }));

  const receiptDigestHex = createHash("sha256").update(ED2K_URI).digest("hex");
  await page.goto("https://javdb.com/v/test-assistant");
  await injectUserscriptRuntime(page, {
    hostStyles: true,
    beforeUserscriptInjection: async (hostPage) => {
      await injectRealLayer(hostPage);
      await installMockTorrentSources(hostPage, { receiptDigestHex });
    },
    settingOverrides: {
      enableLoadReview: "no",
      enableLoadRelatedList: "no",
      enableLoadOtherSite: "no",
      enableLoadPreviewVideo: "no",
      enableMagnetsFilter: "no",
      magnetDisplayMode: "native-replace",
    },
  });

  const ws = page.locator("[data-jhs-native-magnet-workspace]");
  await expect(page.locator("#magnets-content")).toBeHidden();

  // Dynamic injection of third-party magnet assistant restores host table so buttons are not obscured
  await page.evaluate(() => {
    const group = document.createElement("div");
    group.className = "mag-btn-group";
    group.setAttribute("data-mag-assistant", "1");
    group.innerHTML = '<button type="button">助手按钮</button>';
    document.querySelector("#magnets-content")?.append(group);
  });
  await expect(ws).toHaveAttribute("data-jhs-assistant-yield", "true");
  await expect(page.locator("#magnets-content")).toBeVisible();
  await expect(page.locator('.mag-btn-group[data-mag-assistant="1"]')).toBeVisible();

  // #magnetSearchBtn delegates to magnet.open command dialog
  await page.locator("#magnetSearchBtn").click();
  await expect(page.locator(".jhs-magnet-dialog .magnet-container")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".jhs-magnet-dialog")).toHaveCount(0);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
