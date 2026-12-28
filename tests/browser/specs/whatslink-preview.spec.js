import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { assertNoHorizontalOverflow, fulfillHostFixtures, injectUserscriptRuntime } from "../harness/runtime.js";
import { injectRealLayer } from "../harness/real-layer.js";

test.beforeEach(({}, info) => {
    test.skip(
        !["desktop-wide", "mobile"].includes(info.project.name),
        "desktop-wide (1440x900) and mobile (390x844) cover WhatsLink preview E2E",
    );
});

const DETAIL_URL = "https://javdb.com/v/whatslink-fixture";
const FC2_OWNED_URL = "https://javdb.com/users/collection_codes?movieId=fixture-id&carNum=FC2-1234567&url=https%3A%2F%2Fjavdb.com%2Fv%2Ffixture-id&source=fc2";
const PRIVACY_NOTICE = "仅向 whatslink.info 匿名提交最小磁力指纹（不含文件名与 Tracker）";

// L1 sample A (Big Buck Bunny) exact BTIH and its computed 32-char Base32 encoding.
const BBB_HASH = "dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c";
const BBB_BASE32 = "3WBFL3G4PSSV7MF37AJSHWDQMLNR63I4";
const ZERO_HASH = "0000000000000000000000000000000000000000";
const ED2K_HASH = "00000000000000000000000000000000";
const ED2K_SAMPLE = `ed2k://|file|test.mp4|1024|${ED2K_HASH}|/`;
const BBB_MINIMAL = `magnet:?xt=urn:btih:${BBB_HASH}`;
const BBB_NOISY = `magnet:?xt=urn:btih:${BBB_HASH}&dn=SECRET_NAME&tr=https%3A%2F%2Ftracker.secret%2Fannounce%3Fpasskey%3Dxyz`;
const BBB_BASE32_NOISY = `magnet:?xt=urn:btih:${BBB_BASE32}&dn=SECRET_BASE32&tr=https%3A%2F%2Ftracker.secret%2Fb32%3Fpasskey%3Dabc`;
const ZERO_MAGNET = `magnet:?xt=urn:btih:${ZERO_HASH}`;

// L1 sample A screenshot URLs (exact host and hashes).
const SAMPLE_A_SHOTS = [
    "https://whatslink.link/image/befdcf1bc84697c2e2e17cd0c1d29ad2",
    "https://whatslink.link/image/21d9bfc7fc6da4b1619bc2689e538812",
    "https://whatslink.link/image/48dfb7ef5a4e9dfb072eca75efcafa94",
    "https://whatslink.link/image/e76e75d4e161a1d0061a53a66a31ffa9",
    "https://whatslink.link/image/c4e0624521cb13960f760eee13aac5f6",
];

// Valid 2x2 opaque PNG bytes so real Chrome decodes naturalWidth > 0.
const TINY_PNG_BYTES = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR4nGP4z8DAwMDAxMDAwMDAAQABAwEB3mJ0UQAAAABJRU5ErkJggg==",
    "base64",
);

const SAMPLE_A_PAYLOAD = (name = "Big Buck Bunny") => ({
    error: "",
    type: "FOLDER",
    file_type: "folder",
    name,
    size: 276445467,
    count: 3,
    screenshots: SAMPLE_A_SHOTS.map((screenshot) => ({ time: 0, screenshot })),
});

const SAMPLE_B_PAYLOAD = {
    error: "",
    type: "UNKNOWN",
    file_type: "",
    name: ZERO_HASH,
    size: 0,
    count: 1,
    screenshots: null,
};

const SAMPLE_C_PAYLOAD = {
    error: "",
    type: "FILE",
    file_type: "video",
    name: "test.mp4",
    size: 1024,
    count: 1,
    screenshots: null,
};

function escapeAttr(value) {
    return String(value)
        .replaceAll("&", "&amp;")
        .replaceAll('"', "&quot;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;");
}

function buildMagnetRowsHtml(rows) {
    return rows.map(({ label, href, meta = "263.64 MB, 3 个文件", date = "2026-12-27" }) => {
        const escapedHref = escapeAttr(href);
        const escapedLabel = escapeAttr(label);
        return `<div class="item columns is-desktop">
  <div class="magnet-name column is-four-fifths"><a href="${escapedHref}"><span class="name">${escapedLabel}</span></a><div class="meta">${escapeAttr(meta)}</div></div>
  <div class="buttons column"><button class="button is-small copy-to-clipboard" data-clipboard-text="${escapedHref}">复制</button><a class="button is-small" href="${escapedHref}">下载</a></div>
  <div class="date column">${escapeAttr(date)}</div>
</div>`;
    }).join("\n");
}

async function buildDetailHtml(rows) {
    const base = await readFile(new URL("../fixtures/javdb-detail-native-media.html", import.meta.url), "utf8");
    const replacement = `<div id="magnets-content">\n${buildMagnetRowsHtml(rows)}\n</div>`;
    return base.replace(/<div id="magnets-content">[\s\S]*?<\/div><\/div><\/section>/, `${replacement}</div></section>`);
}

function attachErrorGuards(page) {
    const pageErrors = [];
    const consoleErrors = [];
    const dialogs = [];
    page.on("pageerror", (error) => pageErrors.push(error.stack || error.message));
    page.on("console", (message) => {
        if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) {
            consoleErrors.push(message.text());
        }
    });
    page.on("dialog", async (dialog) => {
        dialogs.push(`${dialog.type()}: ${dialog.message()}`);
        await dialog.dismiss();
    });
    return () => {
        expect(pageErrors, `unexpected pageerror: ${pageErrors.join("\n")}`).toEqual([]);
        expect(consoleErrors, `unexpected console.error: ${consoleErrors.join("\n")}`).toEqual([]);
        expect(dialogs, `unexpected browser dialog (possible XSS): ${dialogs.join("\n")}`).toEqual([]);
    };
}

/**
 * Override GM_xmlhttpRequest before userscript evaluation so WhatsLinkService
 * and HttpService capture real anonymous/redirect options and abort signals.
 */
async function installWhatsLinkGmMock(page, { detailHtml = "" } = {}) {
    await page.evaluate(({ html }) => {
        const baseGm = window.GM_xmlhttpRequest;
        const state = {
            requests: [],
            pending: [],
            mode: "payload",
            defaultPayload: null,
            nextResponses: [],
            detailHtml: html,
        };
        window.__jhsWhatsLinkMock = state;

        window.GM_xmlhttpRequest = (options = {}) => {
            const url = String(options.url || "");
            if (url.includes("whatslink.info/api/v1/link")) {
                const record = {
                    url,
                    method: String(options.method || "GET"),
                    anonymous: options.anonymous,
                    redirect: options.redirect,
                    aborted: false,
                };
                state.requests.push(record);
                let finished = false;
                const finish = (fn) => {
                    if (finished || record.aborted) return;
                    finished = true;
                    fn();
                };
                const entry = {
                    record,
                    respondJson(status, payload) {
                        finish(() => options.onload?.({
                            status,
                            response: payload,
                            responseText: JSON.stringify(payload),
                            responseHeaders: "content-type: application/json; charset=utf-8",
                            finalUrl: url,
                        }));
                    },
                    failNetwork(err = "fixture network failure") {
                        finish(() => options.onerror?.({ error: err }));
                    },
                };
                if (state.mode === "hang") {
                    state.pending.push(entry);
                } else {
                    const queued = state.nextResponses.length ? state.nextResponses.shift() : null;
                    queueMicrotask(() => {
                        if (queued) {
                            if (queued.type === "hang") {
                                state.pending.push(entry);
                            } else if (queued.type === "error") {
                                entry.failNetwork(queued.message);
                            } else {
                                entry.respondJson(queued.status ?? 200, queued.payload);
                            }
                            return;
                        }
                        if (state.defaultPayload) {
                            entry.respondJson(200, state.defaultPayload);
                        } else {
                            entry.respondJson(503, { error: "unconfigured mock" });
                        }
                    });
                }
                return {
                    abort() {
                        if (finished) return;
                        record.aborted = true;
                        finished = true;
                        options.onabort?.();
                    },
                };
            }
            if (state.detailHtml && url.includes("/api/v1/movies/fixture-id/magnets")) {
                const payload = {
                    success: 1,
                    data: {
                        magnets: [
                            {
                                id: "fc2-m1",
                                hash: "dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c",
                                name: "FC2-1234567.mp4",
                                size: 276445467,
                                file_count: 3,
                                cdate: "2026-12-27",
                                is_hd: true,
                                is_cnsub: false,
                            },
                        ],
                    },
                };
                queueMicrotask(() => options.onload?.({
                    status: 200,
                    response: payload,
                    responseText: JSON.stringify(payload),
                    responseHeaders: "content-type: application/json; charset=utf-8",
                    finalUrl: url,
                }));
                return { abort() {} };
            }
            if (state.detailHtml && url.includes("/api/v4/movies/fixture-id")) {
                const payload = {
                    success: 1,
                    data: {
                        movie: {
                            id: "fixture-id",
                            number: "FC2-1234567",
                            title: "FC2 Fixture Movie",
                            cover_url: "https://c0.jdbstatic.com/thumbs/top-fixture.jpg",
                            release_date: "2026-12-27",
                            preview_images: [],
                        },
                    },
                };
                queueMicrotask(() => options.onload?.({
                    status: 200,
                    response: payload,
                    responseText: JSON.stringify(payload),
                    responseHeaders: "content-type: application/json; charset=utf-8",
                    finalUrl: url,
                }));
                return { abort() {} };
            }
            if (state.detailHtml && url.includes("javdb.com/v/fixture-id")) {
                queueMicrotask(() => options.onload?.({
                    status: 200,
                    response: state.detailHtml,
                    responseText: state.detailHtml,
                    responseHeaders: "content-type: text/html; charset=utf-8",
                    finalUrl: url,
                }));
                return { abort() {} };
            }
            return baseGm(options);
        };
    }, { html: detailHtml });
}

async function routeScreenshotHost(context) {
    const imageRequests = [];
    await context.route("https://whatslink.link/image/*", async (route) => {
        const headers = await route.request().allHeaders();
        imageRequests.push({
            url: route.request().url(),
            method: route.request().method(),
            referer: headers.referer ?? null,
        });
        await route.fulfill({
            status: 200,
            contentType: "image/png",
            headers: { "access-control-allow-origin": "*" },
            body: TINY_PNG_BYTES,
        });
    });
    return imageRequests;
}

async function bootDetailPage(page, context, {
    rows,
    theme = "light",
    settingOverrides = {},
    registerScreenshotRoute = false,
} = {}) {
    await fulfillHostFixtures(context);
    const imageRequests = registerScreenshotRoute ? await routeScreenshotHost(context) : [];
    const html = await buildDetailHtml(rows);
    await context.route("https://javdb.com/v/**", (route) => route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: html,
    }));
    await page.goto(DETAIL_URL, { waitUntil: "domcontentloaded" });
    await injectUserscriptRuntime(page, {
        hostStyles: true,
        realFeedback: true,
        settingOverrides: {
            themeMode: theme,
            enableLoadScreenShot: "no",
            enableLoadPreviewVideo: "no",
            enableLoadReview: "no",
            enableLoadRelated: "no",
            enableLoadOtherSite: "no",
            enableLoadRelatedList: "no",
            ...settingOverrides,
        },
        beforeUserscriptInjection: async (hostPage) => {
            await injectRealLayer(hostPage);
            await installWhatsLinkGmMock(hostPage);
        },
    });
    return { imageRequests };
}

async function assertMinTouchTargets(locator, minHeight = 44) {
    const count = await locator.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i += 1) {
        // Use layout offsetHeight so Layer open scale animations (e.g. 0.975x) do not distort the real CSS height.
        const height = await locator.nth(i).evaluate((node) => {
            const rect = node.getBoundingClientRect();
            return rect.width > 0 ? node.offsetHeight : 0;
        });
        expect(height, `button #${i} should be visible`).toBeGreaterThan(0);
        expect(height, `button #${i} layout height`).toBeGreaterThanOrEqual(minHeight);
    }
}

async function assertDialogReadable(page, selector) {
    const metrics = await page.locator(selector).first().evaluate((node) => {
        const style = getComputedStyle(node);
        return {
            bg: style.backgroundColor,
            color: style.color,
            scrollWidth: node.scrollWidth,
            clientWidth: node.clientWidth,
        };
    });
    expect(metrics.bg).not.toBe("rgba(0, 0, 0, 0)");
    expect(metrics.bg).not.toBe("transparent");
    expect(metrics.bg).not.toBe(metrics.color);
    return metrics;
}

async function assertCompactCenteredDialog(page, info, stateLabel) {
    await expect(async () => {
        const metrics = await page.evaluate(() => {
            const layer = document.querySelector(".layui-layer");
            const root = layer?.querySelector(".jhs-whatslink-root");
            if (!layer || !root) return null;
            const layerRect = layer.getBoundingClientRect();
            const rootRect = root.getBoundingClientRect();
            return {
                viewportWidth: window.innerWidth,
                viewportHeight: window.innerHeight,
                layerWidth: layerRect.width,
                layerHeight: layerRect.height,
                extraBottomSpace: Math.max(0, layerRect.bottom - rootRect.bottom),
                centerOffsetY: Math.abs((layerRect.top + layerRect.height / 2) - window.innerHeight / 2),
                centerOffsetX: Math.abs((layerRect.left + layerRect.width / 2) - window.innerWidth / 2),
            };
        });
        expect(metrics, `${stateLabel}: dialog metrics missing`).not.toBeNull();
        if (!metrics) return;
        expect(metrics.extraBottomSpace, `${stateLabel}: trailing blank < 100px`).toBeLessThan(100);
        expect(metrics.centerOffsetY, `${stateLabel}: vertical center offset <= 40px`).toBeLessThanOrEqual(40);
        expect(metrics.centerOffsetX, `${stateLabel}: horizontal center offset <= 40px`).toBeLessThanOrEqual(40);
        if (info.project.name === "desktop-wide") {
            expect(metrics.layerWidth, `${stateLabel}: desktop width <= 481px`).toBeLessThanOrEqual(481);
            expect(metrics.layerWidth, `${stateLabel}: desktop width >= 400px`).toBeGreaterThanOrEqual(400);
            expect(metrics.layerHeight, `${stateLabel}: desktop dialog stays compact`).toBeLessThan(metrics.viewportHeight - 200);
        } else {
            expect(metrics.layerWidth, `${stateLabel}: mobile width fits viewport`).toBeLessThanOrEqual(metrics.viewportWidth - 14);
        }
    }).toPass({ timeout: 2000 });
}

test("default off leaves zero buttons and settings search live-toggles detail, native and FC2 entries", async ({ page, context }) => {
    const assertClean = attachErrorGuards(page);
    const rows = [
        { label: "ABC-123 Big Buck Bunny", href: BBB_NOISY },
        { label: "ABC-123 ED2K", href: ED2K_SAMPLE },
    ];
    await bootDetailPage(page, context, {
        rows,
        settingOverrides: { magnetDisplayMode: "native-replace" },
    });

    await expect(page.locator(".jhs-magnet-ws")).toBeVisible();
    await expect(page.locator(".jhs-whatslink-btn")).toHaveCount(0);

    // Aggregate magnet dialog also starts clean when disabled.
    await page.evaluate(async () => {
        await window.__jhsBrowserDiagnostics.executeCommand("magnet.open", {
            carNum: "ABC-123",
            nativeItems: [{ title: "ABC-123 Native", magnet: `magnet:?xt=urn:btih:dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c` }],
        });
    });
    const magnetDialog = page.locator(".layui-layer").filter({ has: page.locator(".jhs-magnet-ws") }).last();
    await expect(magnetDialog).toBeVisible();
    await expect(magnetDialog.locator(".jhs-whatslink-btn")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(magnetDialog).toHaveCount(0);

    // Settings search locates enableWhatsLinkCheck under detail section and toggles buttons live on save.
    await page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").openSettingDialog("appearance-panel"));
    const settingsDialog = page.locator(".layui-layer").filter({ has: page.locator("#saveBtn") });
    await expect(settingsDialog.locator("#saveBtn")).toHaveAttribute("data-jhs-settings-ready", "true");

    const searchInput = settingsDialog.locator("#jhs-settings-search");
    await searchInput.fill("WhatsLink");
    const toggle = settingsDialog.locator('#detail-settings [data-jhs-setting="enableWhatsLinkCheck"] input[type="checkbox"]');
    await expect(toggle).toBeVisible();
    await expect(toggle).not.toBeChecked();

    await searchInput.fill("验车");
    await expect(toggle).toBeVisible();

    await toggle.click();
    await expect(toggle).toBeChecked();
    await settingsDialog.locator("#saveBtn").click();
    await expect(settingsDialog.locator("#saveBtn")).toHaveAttribute("data-jhs-dirty-count", "0");
    await page.keyboard.press("Escape");
    await expect(settingsDialog).toHaveCount(0);

    await expect(page.locator(".jhs-magnet-ws .jhs-whatslink-btn").first()).toBeVisible();

    // Turning it off unmounts every button with zero residue.
    await page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").openSettingDialog("browse-panel"));
    const settingsDialog2 = page.locator(".layui-layer").filter({ has: page.locator("#saveBtn") });
    await expect(settingsDialog2.locator("#saveBtn")).toHaveAttribute("data-jhs-settings-ready", "true");
    await settingsDialog2.locator("#jhs-settings-search").fill("验车");
    const toggle2 = settingsDialog2.locator('[data-jhs-setting="enableWhatsLinkCheck"] input[type="checkbox"]');
    await expect(toggle2).toBeChecked();
    await toggle2.click();
    await settingsDialog2.locator("#saveBtn").click();
    await expect(settingsDialog2.locator("#saveBtn")).toHaveAttribute("data-jhs-dirty-count", "0");
    await page.keyboard.press("Escape");
    await expect(settingsDialog2).toHaveCount(0);
    await expect(page.locator(".jhs-whatslink-btn")).toHaveCount(0);

    // Native-dialog host row entry starts clean when disabled and mounts immediately when patched on.
    await page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").patch({
        magnetDisplayMode: "native-dialog",
        enableWhatsLinkCheck: false,
    }));
    await expect(page.locator("#magnets-content .jhs-whatslink-btn")).toHaveCount(0);
    await page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").patch({
        enableWhatsLinkCheck: true,
    }));
    await expect(page.locator("#magnets-content .jhs-whatslink-btn")).toHaveCount(2);

    // FC2 owned detail page starts clean when disabled.
    const fc2Page = await context.newPage();
    const assertFc2Clean = attachErrorGuards(fc2Page);
    const fc2DetailHtml = await buildDetailHtml([{ label: "FC2-1234567.mp4", href: BBB_NOISY }]);
    await fc2Page.goto(FC2_OWNED_URL, { waitUntil: "domcontentloaded" });
    await injectUserscriptRuntime(fc2Page, {
        hostStyles: true,
        realFeedback: true,
        settingOverrides: {
            enableLoadReview: "no",
            enableLoadRelated: "no",
            enableLoadScreenShot: "no",
            enableLoadPreviewVideo: "no",
            enableLoadOtherSite: "no",
            enableWhatsLinkCheck: false,
        },
        beforeUserscriptInjection: async (hostPage) => {
            await injectRealLayer(hostPage);
            await installWhatsLinkGmMock(hostPage, { detailHtml: fc2DetailHtml });
        },
    });
    await expect(fc2Page.locator(".jhs-fc2-workspace")).toBeVisible();
    await expect(fc2Page.locator(".jhs-fc2-workspace .jhs-magnet-ws .magnet-result").first()).toBeVisible();
    await expect(fc2Page.locator(".jhs-fc2-workspace .jhs-whatslink-btn")).toHaveCount(0);
    await fc2Page.evaluate(() => window.unsafeWindow.pluginManager.getBean("SettingPlugin").getRuntimeService("settings").patch({
        enableWhatsLinkCheck: true,
    }));
    await expect(fc2Page.locator(".jhs-fc2-workspace .jhs-whatslink-btn")).toHaveCount(1);
    await fc2Page.close();

    assertFc2Clean();
    assertClean();
});

test("sanitizes noisy 40-hex, 32-base32 and ED2K links with anonymous transport options", async ({ page, context }) => {
    const assertClean = attachErrorGuards(page);
    const rows = [
        { label: "Noisy 40-hex", href: BBB_NOISY },
        { label: "Noisy Base32", href: BBB_BASE32_NOISY },
        { label: "Valid ED2K", href: ED2K_SAMPLE },
        { label: "Unsupported HTTP", href: "https://example.com/not-supported" },
    ];
    await bootDetailPage(page, context, {
        rows,
        settingOverrides: { magnetDisplayMode: "native-replace", enableWhatsLinkCheck: true },
    });
    await page.evaluate((payload) => {
        window.__jhsWhatsLinkMock.defaultPayload = payload;
    }, SAMPLE_C_PAYLOAD);

    // Same BTIH (40-hex & base32) deduplicates to 1 row + 1 ED2K row; unsupported HTTP yields no button.
    const buttons = page.locator(".jhs-magnet-ws .jhs-whatslink-btn");
    await expect(buttons).toHaveCount(2);

    for (let i = 0; i < 2; i += 1) {
        await buttons.nth(i).click();
        await expect(page.locator(".jhs-whatslink-meta")).toBeVisible();
        await page.locator(".jhs-whatslink-actions button", { hasText: "关闭" }).click();
        await expect(page.locator(".jhs-whatslink-root")).toHaveCount(0);
    }

    const requests = await page.evaluate(() => window.__jhsWhatsLinkMock.requests);
    expect(requests.length).toBe(2);

    // Verify all distinct outbound queries (magnet + ed2k) via uncached distinct checks.
    const firstQuery = new URL(requests[0].url).searchParams.get("url");
    const ed2kQuery = new URL(requests[1].url).searchParams.get("url");
    expect(firstQuery).toBe(BBB_MINIMAL);
    expect(ed2kQuery).toBe(ED2K_SAMPLE);
    for (const req of requests) {
        expect(req.url).not.toContain("SECRET_NAME");
        expect(req.url).not.toContain("SECRET_BASE32");
        expect(req.url).not.toContain("dn=");
        expect(req.url).not.toContain("tr=");
        expect(req.url).not.toContain("passkey");
        expect(req.anonymous).toBe(true);
        expect(req.redirect).toBe("error");
    }

    // Clear cache indirectly by verifying base32 in a fresh request path.
    const freshPage = await context.newPage();
    const assertFreshClean = attachErrorGuards(freshPage);
    await bootDetailPage(freshPage, context, {
        rows: [{ label: "Base32 Only", href: BBB_BASE32_NOISY }],
        settingOverrides: { magnetDisplayMode: "native-replace", enableWhatsLinkCheck: true },
    });
    await freshPage.evaluate((payload) => {
        window.__jhsWhatsLinkMock.defaultPayload = payload;
    }, SAMPLE_C_PAYLOAD);
    await freshPage.locator(".jhs-magnet-ws .jhs-whatslink-btn").first().click();
    await expect(freshPage.locator(".jhs-whatslink-meta")).toBeVisible();
    const base32Requests = await freshPage.evaluate(() => window.__jhsWhatsLinkMock.requests);
    expect(base32Requests).toHaveLength(1);
    expect(new URL(base32Requests[0].url).searchParams.get("url")).toBe(BBB_MINIMAL);
    expect(base32Requests[0].anonymous).toBe(true);
    expect(base32Requests[0].redirect).toBe("error");
    await freshPage.close();

    assertFreshClean();
    assertClean();
});

test("loading dialog aborts request on cancel, close icon and Escape without orphan shade", async ({ page, context }, info) => {
    const assertClean = attachErrorGuards(page);
    await bootDetailPage(page, context, {
        rows: [{ label: "Pending Magnet", href: BBB_NOISY }],
        settingOverrides: { magnetDisplayMode: "native-replace", enableWhatsLinkCheck: true },
    });
    await page.evaluate(() => {
        window.__jhsWhatsLinkMock.mode = "hang";
    });

    const trigger = page.locator(".jhs-magnet-ws .jhs-whatslink-btn").first();
    await expect(trigger).toBeVisible();

    const closePaths = [
        async () => page.locator(".jhs-whatslink-actions button", { hasText: "取消" }).click(),
        async () => page.locator(".layui-layer-close").last().click(),
        async () => page.keyboard.press("Escape"),
    ];

    for (let i = 0; i < closePaths.length; i += 1) {
        await trigger.click();
        const root = page.locator(".jhs-whatslink-root");
        await expect(root).toBeVisible();
        await expect(root.locator(".jhs-whatslink-privacy")).toHaveText(PRIVACY_NOTICE);
        await expect.poll(() => page.evaluate(() => window.__jhsWhatsLinkMock.requests.length)).toBe(i + 1);

        if (i === 0 && info.project.name === "mobile") {
            const triggerHeight = await trigger.evaluate((node) => node.offsetHeight);
            expect.soft(triggerHeight, "mobile .jhs-magnet-ws .jhs-whatslink-btn layout height").toBeGreaterThanOrEqual(44);
            await assertMinTouchTargets(root.locator(".jhs-btn"), 44);
            await assertNoHorizontalOverflow(page);
        }

        await closePaths[i]();
        await expect(page.locator(".jhs-whatslink-root")).toHaveCount(0);
        await expect(page.locator(".layui-layer-shade")).toHaveCount(0);
        await expect(page.locator(".layui-layer")).toHaveCount(0);
        expect(await page.evaluate((idx) => window.__jhsWhatsLinkMock.requests[idx].aborted, i)).toBe(true);
    }

    assertClean();
});

for (const theme of ["light", "dark"]) {
    test(`screenshot response opens native viewer with zero Referer, XSS safety and 5-image navigation (${theme})`, async ({ page, context }, info) => {
        const assertClean = attachErrorGuards(page);
        const xssName = 'Big Buck Bunny <img src=x onerror="alert(1)">';
        const { imageRequests } = await bootDetailPage(page, context, {
            theme,
            rows: [{ label: "BBB Native Row", href: BBB_NOISY }],
            settingOverrides: { magnetDisplayMode: "native-dialog", enableWhatsLinkCheck: true },
            registerScreenshotRoute: true,
        });
        await page.evaluate((payload) => {
            window.__jhsWhatsLinkMock.defaultPayload = payload;
        }, SAMPLE_A_PAYLOAD(xssName));

        const trigger = page.locator("#magnets-content .jhs-whatslink-btn").first();
        await expect(trigger).toBeVisible();
        if (info.project.name === "mobile") {
            await assertMinTouchTargets(trigger, 44);
        }
        await trigger.click();

        const viewer = page.locator(".viewer-container");
        await expect(viewer).toBeVisible();
        await expect(page.locator(".jhs-whatslink-root")).toHaveCount(0);
        await expect(page.locator(".layui-layer-shade")).toHaveCount(0);
        await expect(viewer.locator(".jhs-image-viewer-count")).toHaveText("1 / 5");

        const meta = viewer.locator(".jhs-image-viewer-meta");
        await expect(meta).toBeVisible();
        await expect(meta.locator(".jhs-image-viewer-meta__title")).toHaveText(xssName);
        await expect(meta.locator("img")).toHaveCount(0);

        await expect.poll(() => viewer.locator(".viewer-canvas img").evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
        await expect.poll(() => imageRequests.length).toBeGreaterThanOrEqual(1);
        expect(imageRequests.every((req) => !req.referer)).toBe(true);

        const countBeforeNext = imageRequests.length;
        await viewer.getByRole("button", { name: "下一张", exact: true }).click();
        await expect(viewer.locator(".jhs-image-viewer-count")).toHaveText("2 / 5");
        await expect.poll(() => imageRequests.length).toBeGreaterThan(countBeforeNext);
        await expect.poll(() => viewer.locator(".viewer-canvas img").evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
        expect(imageRequests.every((req) => !req.referer)).toBe(true);
        expect(imageRequests.some((req) => req.url === SAMPLE_A_SHOTS[0])).toBe(true);
        expect(imageRequests.some((req) => req.url === SAMPLE_A_SHOTS[1])).toBe(true);

        await page.keyboard.press("Escape");
        await expect(viewer).toHaveCount(0);
        expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
        assertClean();
    });

    test(`meta-only, unindexed, 5xx, CIRCUIT_OPEN recovery and memory cache work cleanly (${theme})`, async ({ page, context }, info) => {
        const assertClean = attachErrorGuards(page);
        const rows = [
            { label: "ED2K Meta Only", href: ED2K_SAMPLE },
            { label: "Unindexed Magnet", href: ZERO_MAGNET },
            { label: "Error And Retry Magnet", href: BBB_NOISY },
        ];
        await bootDetailPage(page, context, {
            theme,
            rows,
            settingOverrides: {
                magnetDisplayMode: "native-replace",
                enableWhatsLinkCheck: true,
                circuitBreakerThreshold: 2,
            },
        });
        await page.evaluate(({ sampleC, sampleB }) => {
            window.__jhsWhatsLinkMock.nextResponses.push(
                { status: 200, payload: sampleC },
                { status: 200, payload: sampleB },
                { status: 503, payload: { error: "upstream unavailable 1" } },
                { status: 503, payload: { error: "upstream unavailable 2" } },
                { status: 200, payload: sampleC },
            );
        }, { sampleC: SAMPLE_C_PAYLOAD, sampleB: SAMPLE_B_PAYLOAD });

        const buttons = page.locator(".jhs-magnet-ws .jhs-whatslink-btn");
        await expect(buttons).toHaveCount(3);

        // 1. meta-only (ED2K) updates in-place within the same single layer.
        await buttons.nth(0).click();
        await expect(page.locator(".jhs-whatslink-meta")).toBeVisible();
        await expect(page.locator(".layui-layer")).toHaveCount(1);
        await expect(page.locator(".jhs-whatslink-meta")).toContainText("test.mp4");
        await expect(page.locator(".jhs-whatslink-meta")).toContainText("1.00 KB");
        await expect(page.locator(".jhs-whatslink-note")).toContainText("暂未提供该资源的预览截图");
        const metaMetrics = await assertDialogReadable(page, ".jhs-whatslink-root");
        expect(metaMetrics.scrollWidth).toBeLessThanOrEqual(metaMetrics.clientWidth + 1);
        await assertCompactCenteredDialog(page, info, `meta-only (${theme})`);
        if (info.project.name === "mobile") {
            await assertMinTouchTargets(page.locator(".jhs-whatslink-root .jhs-btn"), 44);
            await assertNoHorizontalOverflow(page);
        }
        await page.locator(".jhs-whatslink-actions button", { hasText: "关闭" }).click();
        await expect(page.locator(".jhs-whatslink-root")).toHaveCount(0);

        // 2. unindexed shows masked 8-char prefix.
        await buttons.nth(1).click();
        await expect(page.locator(".jhs-whatslink-card--unindexed")).toBeVisible();
        await expect(page.locator(".jhs-whatslink-hash")).toContainText("00000000");
        await assertCompactCenteredDialog(page, info, `unindexed (${theme})`);
        if (info.project.name === "mobile") {
            await assertMinTouchTargets(page.locator(".jhs-whatslink-root .jhs-btn"), 44);
            await assertNoHorizontalOverflow(page);
        }
        await page.locator(".jhs-whatslink-actions button", { hasText: "关闭" }).click();
        await expect(page.locator(".jhs-whatslink-root")).toHaveCount(0);

        // 3. Consecutive 503 responses return SERVER_ERROR and trip circuit breaker (min threshold=2).
        for (let attempt = 0; attempt < 2; attempt += 1) {
            await buttons.nth(2).click();
            await expect(page.locator(".jhs-whatslink-card--error")).toBeVisible();
            await expect(page.locator(".jhs-whatslink-card--error")).toContainText("WhatsLink 服务暂时不可用");
            await assertDialogReadable(page, ".jhs-whatslink-card--error");
            await assertCompactCenteredDialog(page, info, `error-${attempt + 1} (${theme})`);
            await page.locator(".jhs-whatslink-actions button", { hasText: "关闭" }).click();
            await expect(page.locator(".jhs-whatslink-root")).toHaveCount(0);
        }

        // 4. Subsequent click hits CIRCUIT_OPEN; clicking Retry resets breaker and recovers.
        await buttons.nth(2).click();
        await expect(page.locator(".jhs-whatslink-card--error")).toBeVisible();
        await expect(page.locator(".jhs-whatslink-card--error")).toContainText("熔断");
        await assertDialogReadable(page, ".jhs-whatslink-card--error");
        await assertCompactCenteredDialog(page, info, `circuit-open (${theme})`);
        if (info.project.name === "mobile") {
            await assertMinTouchTargets(page.locator(".jhs-whatslink-root .jhs-btn"), 44);
            await assertNoHorizontalOverflow(page);
        }
        const requestsBeforeRetry = await page.evaluate(() => window.__jhsWhatsLinkMock.requests.length);
        await page.locator(".jhs-whatslink-actions button", { hasText: "重试" }).click();
        await expect(page.locator(".jhs-whatslink-meta")).toBeVisible();
        await expect(page.locator(".jhs-whatslink-meta")).toContainText("test.mp4");
        await expect(page.locator(".layui-layer")).toHaveCount(1);
        await assertCompactCenteredDialog(page, info, `post-retry meta-only (${theme})`);
        const requestsAfterRetry = await page.evaluate(() => window.__jhsWhatsLinkMock.requests.length);
        expect(requestsAfterRetry).toBe(requestsBeforeRetry + 1);
        await page.locator(".jhs-whatslink-actions button", { hasText: "关闭" }).click();
        await expect(page.locator(".jhs-whatslink-root")).toHaveCount(0);

        // 5. Clicking the same magnet again hits in-memory cache (no new outbound request).
        await buttons.nth(2).click();
        await expect(page.locator(".jhs-whatslink-meta")).toBeVisible();
        const requestsAfterCacheHit = await page.evaluate(() => window.__jhsWhatsLinkMock.requests.length);
        expect(requestsAfterCacheHit).toBe(requestsAfterRetry);
        await page.locator(".jhs-whatslink-actions button", { hasText: "关闭" }).click();
        await expect(page.locator(".jhs-whatslink-root")).toHaveCount(0);

        assertClean();
    });
}
