import { expect, test } from "@playwright/test";
import { fulfillHostFixtures, injectUserscriptRuntime } from "../harness/runtime.js";

test("vendor styles are injected inline after the userscript's synchronous evaluation stack", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-wide", "one deterministic browser covers the bootstrap stack boundary");
  await fulfillHostFixtures(context);
  await page.goto("https://javdb.com/v/test-id", { waitUntil: "domcontentloaded" });
  await injectUserscriptRuntime(page, {
    beforeUserscriptInjection: async (hostPage) => {
      await hostPage.evaluate(() => {
        window.__jhsVendorStyleStack = [];
        window.__jhsVendorLinks = [];
        const appendChild = document.head.appendChild;
        document.head.appendChild = function(node) {
          if (node instanceof HTMLStyleElement && node.id === "jhs-vendor-styles") {
            window.__jhsVendorStyleStack.push({
              id: node.id,
              currentScript: document.currentScript?.tagName ?? null,
              textContent: node.textContent || "",
            });
          } else if (node instanceof HTMLLinkElement && node.href.includes("cdn.jsdelivr.net/npm/")) {
            window.__jhsVendorLinks.push({ href: node.href, rel: node.rel });
          }
          return appendChild.call(this, node);
        };
      });
    },
  });
  const { styles, links, layerRuleIssues, layerLoadBg } = await page.evaluate(() => {
    const styleEl = document.getElementById("jhs-vendor-styles");
    const rules = styleEl instanceof HTMLStyleElement && styleEl.sheet ? [...styleEl.sheet.cssRules] : [];
    const targetPattern = /(?:^|[\s,])\.(?:layui-layer-(?:load|ico|iconext|ico16|loading[12]))(?=$|[\s,:])|\.layui-layer-loading\s+\.layui-layer-content(?=$|[\s,])/;
    const issues = [];
    let loadBg = null;
    for (const rule of rules) {
      if (!(rule instanceof CSSStyleRule)) continue;
      if (targetPattern.test(rule.selectorText)) {
        if (rule.style.backgroundImage === "none" || rule.style.background === "none") {
          issues.push({ selector: rule.selectorText, cssText: rule.cssText });
        }
      }
      if (rule.selectorText === ".layui-layer-load") {
        loadBg = { backgroundColor: rule.style.backgroundColor, backgroundImage: rule.style.backgroundImage };
      }
    }
    return {
      styles: window.__jhsVendorStyleStack,
      links: window.__jhsVendorLinks,
      layerRuleIssues: issues,
      layerLoadBg: loadBg,
    };
  });

  expect(links).toHaveLength(0);
  expect(styles).toHaveLength(1);
  expect(styles[0].id).toBe("jhs-vendor-styles");
  expect(styles[0].currentScript).toBeNull();

  const css = styles[0].textContent;
  for (const selector of [".layui-layer", ".toastify", ".viewer-container", ".tabulator"]) {
    expect(css).toContain(selector);
  }
  expect(css).not.toMatch(/url\(\s*['"]?(?:loading-|icon)/i);
  expect(css).not.toMatch(/url\((?!\s*['"]?(?:data:|#|https?:\/\/))/i);
  expect(layerRuleIssues).toEqual([]);
  expect(layerLoadBg).toEqual({ backgroundColor: "rgb(238, 238, 238)", backgroundImage: "" });
});
