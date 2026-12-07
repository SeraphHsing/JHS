import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { assertNoHorizontalOverflow, fulfillHostFixtures, injectUserscriptRuntime } from "../harness/runtime.js";

const javdbAppCss = await readFile(new URL("../fixtures/javdb-app-11569924.css", import.meta.url), "utf8");
const javdbRecommendationThemeCss = await readFile(new URL("../fixtures/javdb-recommendation-theme-overrides.css", import.meta.url), "utf8");
const javdbMultiFixture = await readFile(new URL("../fixtures/javdb-home-multiple-lists.html", import.meta.url), "utf8");
const javdbDetailMediaFixture = await readFile(new URL("../fixtures/javdb-detail-native-media.html", import.meta.url), "utf8");
const javdbDetailTilesFixture = await readFile(new URL("../fixtures/javdb-detail-native-tiles.html", import.meta.url), "utf8");

function attachErrorCollectors(page) {
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.stack || error.message));
    page.on("console", (message) => {
        if (message.type() !== "error") return;
        const text = message.text();
        if (text.includes("ERR_BLOCKED_BY_CLIENT")) return;
        consoleErrors.push(text);
    });
    return () => {
        expect(pageErrors).toEqual([]);
        expect(consoleErrors).toEqual([]);
    };
}

function buildJavDbCardHtml({ code, title, tags = [], score = "4.5分, 由120人評價", meta = "2026-12-07", siblingTags = false, hiddenEmptyTags = false }) {
    const tagHtml = tags.map((tag) => `<span class="tag is-info">${tag}</span>`).join("");
    const tagsBlock = hiddenEmptyTags && tags.length === 0
        ? `<div class="tags" style="display:none"></div>`
        : `<div class="tags has-addons">${tagHtml}</div>`;
    if (siblingTags) {
        return `
        <div class="item">
            <a href="/v/${code.toLowerCase()}" title="${title}">
                <div class="cover">
                    <img src="https://c0.jdbstatic.com/thumbs/top-fixture.jpg" alt="${code}">
                </div>
                <div class="video-title"><strong>${code}</strong> ${title}</div>
                <div class="score"><span class="value">${score}</span></div>
                <div class="meta">${meta}</div>
            </a>
            ${tagsBlock}
        </div>`;
    }
    return `
        <div class="item">
            <a class="box" href="/v/${code.toLowerCase()}" title="${title}">
                <div class="cover">
                    <img src="https://c0.jdbstatic.com/thumbs/top-fixture.jpg" alt="${code}">
                </div>
                <div class="video-title"><strong>${code}</strong> ${title}</div>
                <div class="score"><span class="value">${score}</span></div>
                <div class="meta">${meta}</div>
                ${tagsBlock}
            </a>
        </div>`;
}

function spread(values) {
    return Math.max(...values) - Math.min(...values);
}

for (const theme of ["light", "dark"]) {
    for (const vertical of ["yes", "no"]) {
        test(`JavDB cards align across 1/2/3/4-line titles without clipping (${theme}, vertical=${vertical})`, async ({ page, context }, info) => {
            test.skip(!["desktop-wide", "mobile"].includes(info.project.name), "covers desktop-wide and mobile viewports");
            const assertZeroErrors = attachErrorCollectors(page);
            await fulfillHostFixtures(context);
            await page.goto("https://javdb.com/");
            await page.addStyleTag({ content: javdbAppCss });
            await page.evaluate((cardsHtml) => {
                const list = document.querySelector(".movie-list");
                list.className = "movie-list h cols-4";
                list.innerHTML = cardsHtml;
            }, [
                buildJavDbCardHtml({ code: "ALN-101", title: "短标题", tags: [] }),
                buildJavDbCardHtml({ code: "ALN-102", title: "两行中文标题对齐测试卡片示例展示多一点宽度换行到第二行", tags: ["含磁力"] }),
                buildJavDbCardHtml({
                    code: "ALN-103",
                    title: "三行中文标题对齐含 gypq 字符确保刚好三行不裁字",
                    tags: ["含磁力", "中文字幕"],
                }),
                buildJavDbCardHtml({
                    code: "ALN-104",
                    title: "四行超长标题截断测试卡片这里故意写非常多非常多的中文内容让它在桌面四列网格中必定超过三行并触发省略号截断但整卡外框和元信息依然与同行卡片完全对齐",
                    tags: [],
                }),
            ].join(""));

            await injectUserscriptRuntime(page, {
                hostStyles: true,
                settingOverrides: {
                    themeMode: theme,
                    enableVerticalModel: vertical,
                    containerColumns: 4,
                    enable115Match: false,
                    autoPage: "no",
                    enableLoadReview: "no",
                    enableLoadRelated: "no",
                    enableLoadPreviewVideo: "no",
                    defaultQuickFilterTab: "all",
                },
            });
            await page.waitForFunction(() => document.querySelectorAll(".movie-list .item .jhs-cover-tools").length === 4);

            const metrics = await page.evaluate(() => {
                const cards = [...document.querySelectorAll(".movie-list > .item")];
                return cards.map((card) => {
                    const box = card.querySelector("a.box");
                    const title = card.querySelector(".video-title");
                    const score = card.querySelector(".score");
                    const meta = card.querySelector(".meta");
                    const tags = card.querySelector(".tags");
                    const titleStyle = getComputedStyle(title);
                    const padY = parseFloat(titleStyle.paddingTop) + parseFloat(titleStyle.paddingBottom);
                    return {
                        itemBottom: card.getBoundingClientRect().bottom,
                        itemHeight: card.getBoundingClientRect().height,
                        boxBottom: box.getBoundingClientRect().bottom,
                        boxHeight: box.getBoundingClientRect().height,
                        titleHeight: title.getBoundingClientRect().height,
                        titleContentHeight: title.clientHeight - padY,
                        titleClientHeight: title.clientHeight,
                        titleScrollHeight: title.scrollHeight,
                        titleLineHeight: parseFloat(titleStyle.lineHeight),
                        scoreTop: score.getBoundingClientRect().top,
                        metaTop: meta.getBoundingClientRect().top,
                        tagsTop: tags.getBoundingClientRect().top,
                        tagsBottom: tags.getBoundingClientRect().bottom,
                    };
                });
            });

            if (info.project.name === "desktop-wide") {
                expect(spread(metrics.map((m) => m.itemBottom))).toBeLessThanOrEqual(1);
                expect(spread(metrics.map((m) => m.boxBottom))).toBeLessThanOrEqual(1);
                expect(spread(metrics.map((m) => m.titleHeight))).toBeLessThanOrEqual(1);
                expect(spread(metrics.map((m) => m.scoreTop))).toBeLessThanOrEqual(1);
                expect(spread(metrics.map((m) => m.metaTop))).toBeLessThanOrEqual(1);
                // .tags uses margin-top: auto so bottoms align across cards even when one card wraps tags onto 2 rows
                expect(spread(metrics.map((m) => m.tagsBottom))).toBeLessThanOrEqual(1);
                // Cards without wrapping native tags (cards 1 and 4) also share identical top positions
                expect(spread([metrics[0].tagsTop, metrics[3].tagsTop])).toBeLessThanOrEqual(1);

                // 3rd card has a 3-line title: must not be clipped by box-sizing
                expect(metrics[2].titleScrollHeight).toBeLessThanOrEqual(metrics[2].titleClientHeight + 1);
                expect(Math.abs(metrics[2].titleContentHeight - metrics[2].titleLineHeight * 3)).toBeLessThanOrEqual(1.5);
                // 4th card exceeds 3 lines and is clamped while matching row height
                expect(metrics[3].titleScrollHeight).toBeGreaterThan(metrics[3].titleClientHeight + 2);
            } else {
                // Single-column mobile list restores adaptive auto title height
                expect(metrics[0].titleHeight).toBeLessThan(metrics[2].titleHeight - 1);
                await assertNoHorizontalOverflow(page);
            }
            assertZeroErrors();
        });
    }

    test(`JavBus masonry cards align across 1/2/3-line titles (${theme})`, async ({ page, context }, info) => {
        test.skip(!["desktop-wide", "mobile"].includes(info.project.name), "covers desktop-wide and mobile viewports");
        const assertZeroErrors = attachErrorCollectors(page);
        await fulfillHostFixtures(context);
        await page.goto("https://www.javbus.com/");
        await page.evaluate(() => {
            const masonry = document.querySelector(".masonry");
            const titles = [
                "短标题",
                "两行中文标题对齐测试 JavBus 卡片示例",
                "三行中文标题对齐验证 JavBus 卡片包含完整中文与 gypq 字符确保不被裁字",
                "四行超长标题截断测试 JavBus 卡片故意写满超过三行文本内容测试截断效果与整卡底边高度是否对齐一致",
            ];
            masonry.innerHTML = titles.map((title, idx) => `
                <div class="item movie-box">
                    <a href="/BUS-10${idx + 1}">
                        <div class="photo-frame">
                            <img src="https://c0.jdbstatic.com/thumbs/top-fixture.jpg" title="${title}" alt="">
                        </div>
                        <div class="photo-info">
                            <span>${title}<br><date>BUS-10${idx + 1}</date> / <date>2026-12-07</date></span>
                        </div>
                    </a>
                </div>`).join("");
        });
        await injectUserscriptRuntime(page, {
            hostStyles: true,
            settingOverrides: {
                themeMode: theme,
                enableVerticalModel: "yes",
                containerColumns: 4,
                enable115Match: false,
                autoPage: "no",
                enableLoadPreviewVideo: "no",
                enableLoadScreenShot: "no",
            },
        });
        await page.waitForFunction(() => document.querySelectorAll(".masonry .item .jhs-cover-tools").length === 4);

        const metrics = await page.evaluate(() => {
            return [...document.querySelectorAll(".masonry > .item")].map((card) => {
                const title = card.querySelector(".video-title");
                const tools = card.querySelector(".jhs-cover-tools");
                return {
                    itemBottom: card.getBoundingClientRect().bottom,
                    titleHeight: title.getBoundingClientRect().height,
                    titleClientHeight: title.clientHeight,
                    titleScrollHeight: title.scrollHeight,
                    toolsTop: tools.getBoundingClientRect().top,
                };
            });
        });

        if (info.project.name === "desktop-wide") {
            expect(spread(metrics.map((m) => m.itemBottom))).toBeLessThanOrEqual(1);
            expect(spread(metrics.map((m) => m.titleHeight))).toBeLessThanOrEqual(1);
            expect(spread(metrics.map((m) => m.toolsTop))).toBeLessThanOrEqual(1);
            expect(metrics[2].titleScrollHeight).toBeLessThanOrEqual(metrics[2].titleClientHeight + 1);
        } else {
            expect(metrics[0].titleHeight).toBeLessThan(metrics[2].titleHeight - 1);
            await assertNoHorizontalOverflow(page);
        }
        assertZeroErrors();
    });
}

test("enable115Match=false leaves no slot reserve and recommendations/secondary lists stay unpadded", async ({ page, context }, info) => {
    test.skip(info.project.name !== "desktop-wide", "deterministic desktop scope isolation check");
    const assertZeroErrors = attachErrorCollectors(page);
    await fulfillHostFixtures(context);
    await context.route("https://javdb.com/", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: javdbMultiFixture }));
    await context.route("https://javdb.com/v/**", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: javdbDetailMediaFixture }));
    await context.route("https://images.example.test/**", (route) => route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#63768c"/></svg>',
    }));

    // 1. Multi-list page with enable115Match=false
    await page.goto("https://javdb.com/");
    await injectUserscriptRuntime(page, {
        hostStyles: true,
        settingOverrides: { enable115Match: false, autoPage: "no", enableLoadReview: "no", enableLoadRelated: "no", enableLoadScreenShot: "no", enableLoadPreviewVideo: "no", defaultQuickFilterTab: "all" },
    });
    await expect(page.locator("html[data-jhs-card-match-slot]")).toHaveCount(0);
    await expect(page.locator(".jhs-card-match-slot")).toHaveCount(0);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("#results .video-title")).marginTop)).toBe("0px");
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("#weekly .video-title")).marginTop)).toBe("0px");

    // 2. Detail page with enable115Match=true must never reserve space or mount slots inside [data-jhs-native-recommendations]
    await page.goto("https://javdb.com/v/rec-isolation");
    await injectUserscriptRuntime(page, {
        hostStyles: true,
        settingOverrides: { enable115Match: true, enableLoadReview: "no", enableLoadRelated: "no", enableLoadScreenShot: "no", enableLoadPreviewVideo: "no" },
    });
    await page.waitForFunction(() => Boolean(window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin")));
    await expect(page.locator("html")).toHaveAttribute("data-jhs-card-match-slot", "on");
    await expect(page.locator("[data-jhs-native-recommendations] .jhs-card-match-slot")).toHaveCount(0);
    const recMarginTop = await page.evaluate(() => getComputedStyle(document.querySelector("[data-jhs-native-recommendations] .video-title")).marginTop);
    expect(parseFloat(recMarginTop)).toBeLessThanOrEqual(8.5);
    assertZeroErrors();
});

test("JavDB first-frame pre-reserve stays zero-jump through slot mount, badge render, auto-pagination, and live toggle", async ({ page, context }, info) => {
    test.skip(!["desktop-wide", "mobile"].includes(info.project.name), "covers desktop-wide and mobile viewports");
    const assertZeroErrors = attachErrorCollectors(page);
    await fulfillHostFixtures(context);

    const buildPageHtml = (pageNum) => {
        const items = [
            buildJavDbCardHtml({ code: `ZJP-${pageNum}01`, title: "零跳动测试单行短标题", tags: ["含磁力"] }),
            buildJavDbCardHtml({ code: `ZJP-${pageNum}02`, title: "零跳动测试两行中文标题验证首帧坐标稳定性", tags: [] }),
        ].join("");
        const nextLink = pageNum === 1 ? '<div class="pagination"><a class="pagination-next" href="/?page=2">下一页</a></div>' : "";
        return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>JavDB Zero Jump Page ${pageNum}</title></head><body><nav id="navbar-menu-user" style="display:none"><div class="navbar-end"></div></nav><nav class="main-tabs"></nav><main class="container"><section><div class="container"><div class="movie-list h cols-4">${items}</div>${nextLink}</div></section></main></body></html>`;
    };

    await context.route((url) => url.origin === "https://javdb.com" && url.pathname === "/", async (route) => {
        const pageParam = new URL(route.request().url()).searchParams.get("page") || "1";
        await route.fulfill({ contentType: "text/html; charset=utf-8", body: buildPageHtml(Number(pageParam)) });
    });

    await page.goto("https://javdb.com/");
    await page.addStyleTag({ content: javdbAppCss });

    // Gate idle work so we observe the exact first-ready frame BEFORE OneOneFiveMatchPlugin activates
    await injectUserscriptRuntime(page, {
        hostStyles: true,
        beforeUserscriptInjection: async (hostPage) => {
            await hostPage.evaluate(() => {
                window.__heldIdleCallbacks = [];
                window.requestIdleCallback = (cb) => {
                    window.__heldIdleCallbacks.push(cb);
                    return window.__heldIdleCallbacks.length;
                };
            });
        },
        settingOverrides: {
            enable115Match: true,
            enableClog: "no",
            autoPage: "no",
            containerColumns: 4,
            enableLoadReview: "no",
            enableLoadRelated: "no",
            enableLoadPreviewVideo: "no",
            defaultQuickFilterTab: "all",
        },
    });

    // Stage 1: First frame (before OneOneFiveMatchPlugin mounts slots)
    await expect(page.locator("html")).toHaveAttribute("data-jhs-card-match-slot", "on");
    await expect(page.locator(".jhs-card-match-slot")).toHaveCount(0);
    const frame0 = await page.evaluate(() => {
        return [...document.querySelectorAll("[data-jhs-primary-list] > .item")].map((item) => {
            const title = item.querySelector(".video-title");
            const cover = item.querySelector(".cover");
            return {
                code: title.querySelector("strong").textContent,
                gapFromCover: title.getBoundingClientRect().top - cover.getBoundingClientRect().bottom,
                titleRelY: title.getBoundingClientRect().y - item.getBoundingClientRect().top,
                itemHeight: item.getBoundingClientRect().height,
            };
        });
    });
    expect(frame0).toHaveLength(2);
    for (const card of frame0) {
        expect(Math.abs(card.gapFromCover - 32)).toBeLessThanOrEqual(0.5);
    }

    // Prepare mock offline search deferred promise so we also capture mounted empty slot BEFORE badge arrives
    await page.evaluate(() => {
        window.__resolveSearch = null;
        window.__flushIdle = () => {
            const list = window.__heldIdleCallbacks.splice(0);
            for (const cb of list) cb({ didTimeout: false, timeRemaining: () => 50 });
        };
    });

    // Release idle callbacks and intercept offline search before it resolves
    await page.evaluate(() => {
        window.__flushIdle();
    });
    await page.waitForFunction(() => Boolean(window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin")));

    // Wait for OneOneFiveMatchController to be ready; replace offline before/on first mount or observe immediate slot mount
    // Note: searchFilePage runs after microtasks / IntersectionObserver; wrap offline immediately
    await page.evaluate(() => {
        const controller = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        const offline = controller.getRuntimeService("offline");
        offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offline.searchFilePage = (_provider, query) => new Promise((resolve) => {
            window.__pendingResolvers ||= [];
            window.__pendingResolvers.push({ query: String(query || ""), resolve });
        });
        offline.getPlayUrl = (_provider, match) => `https://115.com/?fixture=${match.fileId}`;
    });

    // Stage 2: Slot mounted (before match badge arrives)
    await expect(page.locator(".jhs-card-match-slot")).toHaveCount(2);
    const slotStage = await page.evaluate(() => {
        return [...document.querySelectorAll("[data-jhs-primary-list] > .item")].map((item) => {
            const cover = item.querySelector(".cover");
            const slot = item.querySelector(".jhs-card-match-slot");
            const title = item.querySelector(".video-title");
            const slotRect = slot.getBoundingClientRect();
            const titleRect = title.getBoundingClientRect();
            const slotPadLeft = parseFloat(getComputedStyle(slot).paddingLeft);
            const titlePadLeft = parseFloat(getComputedStyle(title).paddingLeft);
            return {
                slotHeight: slotRect.height,
                topGapFromCover: slotRect.top - cover.getBoundingClientRect().bottom,
                gapFromCover: titleRect.top - cover.getBoundingClientRect().bottom,
                leftEdgeDelta: Math.abs((slotRect.left + slotPadLeft) - (titleRect.left + titlePadLeft)),
                titleRelY: titleRect.y - item.getBoundingClientRect().top,
                itemHeight: item.getBoundingClientRect().height,
            };
        });
    });

    for (let i = 0; i < frame0.length; i++) {
        expect(slotStage[i].slotHeight).toBeCloseTo(22, 0.5);
        expect(slotStage[i].topGapFromCover).toBeGreaterThanOrEqual(5);
        expect(slotStage[i].leftEdgeDelta).toBeLessThanOrEqual(1);
        expect(Math.abs(slotStage[i].gapFromCover - frame0[i].gapFromCover)).toBeLessThanOrEqual(0.5);
        if (info.project.name === "desktop-wide") {
            expect(Math.abs(slotStage[i].titleRelY - frame0[i].titleRelY)).toBeLessThanOrEqual(0.5);
            expect(Math.abs(slotStage[i].itemHeight - frame0[i].itemHeight)).toBeLessThanOrEqual(0.5);
        }
    }

    // Stage 3: Resolve match results so badges render
    await expect.poll(async () => {
        await page.evaluate(() => {
            const resolvers = (window.__pendingResolvers || []).splice(0);
            for (const { query, resolve } of resolvers) {
                resolve({
                    items: query.includes("ZJP-101")
                        ? [{ name: "ZJP-101-4K-C.mp4", fileId: "f1", videoId: "v1", folderId: "10", hasSubtitle: true }]
                        : [],
                    hasMore: false,
                    nextOffset: 1,
                });
            }
        });
        return page.locator(".jhs-card-match-slot .jhs-115-badge").count();
    }).toBe(1);
    const badgeStage = await page.evaluate(() => {
        const item = document.querySelector("[data-jhs-primary-list] > .item");
        const badge = item.querySelector(".jhs-115-badge");
        const title = item.querySelector(".video-title");
        const titlePadLeft = parseFloat(getComputedStyle(title).paddingLeft);
        return {
            badgeLeftDelta: Math.abs(badge.getBoundingClientRect().left - (title.getBoundingClientRect().left + titlePadLeft)),
            slotHeight: item.querySelector(".jhs-card-match-slot").getBoundingClientRect().height,
            items: [...document.querySelectorAll("[data-jhs-primary-list] > .item")].map((node) => ({
                gapFromCover: node.querySelector(".video-title").getBoundingClientRect().top - node.querySelector(".cover").getBoundingClientRect().bottom,
                titleRelY: node.querySelector(".video-title").getBoundingClientRect().y - node.getBoundingClientRect().top,
                itemHeight: node.getBoundingClientRect().height,
            })),
        };
    });
    expect(badgeStage.slotHeight).toBeCloseTo(22, 0.5);
    expect(badgeStage.badgeLeftDelta).toBeLessThanOrEqual(1);
    for (let i = 0; i < frame0.length; i++) {
        expect(Math.abs(badgeStage.items[i].gapFromCover - frame0[i].gapFromCover)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(badgeStage.items[i].titleRelY - slotStage[i].titleRelY)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(badgeStage.items[i].itemHeight - slotStage[i].itemHeight)).toBeLessThanOrEqual(0.5);
        if (info.project.name === "desktop-wide") {
            expect(Math.abs(badgeStage.items[i].titleRelY - frame0[i].titleRelY)).toBeLessThanOrEqual(0.5);
            expect(Math.abs(badgeStage.items[i].itemHeight - frame0[i].itemHeight)).toBeLessThanOrEqual(0.5);
        }
    }

    // Stage 4: Trigger real auto-pagination to append page-2 cards and capture pre-slot vs post-badge coordinates
    await page.evaluate(async () => {
        const plugin = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        window.__page2Initial = [];
        const origRegister = plugin.registerCards.bind(plugin);
        plugin.registerCards = (items) => {
            for (const node of items) {
                if (node?.nodeType === 1 && !node.querySelector(".jhs-card-match-slot")) {
                    const title = node.querySelector(".video-title");
                    if (title) {
                        window.__page2Initial.push({
                            code: title.querySelector("strong")?.textContent,
                            titleRelY: title.getBoundingClientRect().y - node.getBoundingClientRect().top,
                            itemHeight: node.getBoundingClientRect().height,
                        });
                    }
                }
            }
            return origRegister(items);
        };
        await plugin.getRuntimeService("settings").set("autoPage", "yes");
        window.scrollTo(0, document.body.scrollHeight);
        window.dispatchEvent(new Event("scroll"));
    });
    await expect(page.locator("[data-jhs-primary-list] > .item .jhs-card-match-slot")).toHaveCount(4);
    await expect.poll(async () => {
        await page.evaluate(() => {
            const resolvers = (window.__pendingResolvers || []).splice(0);
            for (const { query, resolve } of resolvers) {
                resolve({
                    items: query.includes("ZJP-201")
                        ? [{ name: "ZJP-201-C.mp4", fileId: "f2", videoId: "v2", folderId: "10" }]
                        : [],
                    hasMore: false,
                    nextOffset: 1,
                });
            }
        });
        return page.locator(".jhs-card-match-slot .jhs-115-badge").count();
    }).toBe(2);

    const page2Comparison = await page.evaluate(() => {
        const page2Nodes = [...document.querySelectorAll("[data-jhs-primary-list] > .item")].slice(2);
        return page2Nodes.map((node, idx) => ({
            initial: window.__page2Initial[idx],
            titleRelY: node.querySelector(".video-title").getBoundingClientRect().y - node.getBoundingClientRect().top,
            itemHeight: node.getBoundingClientRect().height,
        }));
    });
    expect(page2Comparison).toHaveLength(2);
    for (const pair of page2Comparison) {
        expect(pair.initial).toBeTruthy();
        expect(Math.abs(pair.titleRelY - pair.initial.titleRelY)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(pair.itemHeight - pair.initial.itemHeight)).toBeLessThanOrEqual(0.5);
    }

    // Stage 5: Live toggle off and on
    await page.evaluate(async () => {
        await window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin").getRuntimeService("settings").set("enable115Match", false);
    });
    await expect(page.locator("html[data-jhs-card-match-slot]")).toHaveCount(0);
    await expect(page.locator(".jhs-card-match-slot")).toHaveCount(0);

    await page.evaluate(async () => {
        await window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin").getRuntimeService("settings").set("enable115Match", true);
    });
    await expect(page.locator("html")).toHaveAttribute("data-jhs-card-match-slot", "on");
    await expect(page.locator(".jhs-card-match-slot")).toHaveCount(4);

    if (info.project.name === "mobile") await assertNoHorizontalOverflow(page);
    assertZeroErrors();
});

test("JavBus first-frame pre-reserve stays zero-jump before and after 115 slot mount", async ({ page, context }, info) => {
    test.skip(info.project.name !== "desktop-wide", "deterministic JavBus slot reserve verification");
    const assertZeroErrors = attachErrorCollectors(page);
    await fulfillHostFixtures(context);
    await page.goto("https://www.javbus.com/");
    await page.evaluate(() => {
        const masonry = document.querySelector(".masonry");
        masonry.innerHTML = `
            <div class="item movie-box">
                <a href="/ZJP-301">
                    <div class="photo-frame"><img src="https://c0.jdbstatic.com/thumbs/top-fixture.jpg" title="JavBus 零跳动测试短标题" alt=""></div>
                    <div class="photo-info"><span>JavBus 零跳动测试短标题<br><date>ZJP-301</date> / <date>2026-12-07</date></span></div>
                </a>
            </div>`;
    });

    await injectUserscriptRuntime(page, {
        hostStyles: true,
        beforeUserscriptInjection: async (hostPage) => {
            await hostPage.evaluate(() => {
                window.__heldIdleCallbacks = [];
                window.requestIdleCallback = (cb) => {
                    window.__heldIdleCallbacks.push(cb);
                    return window.__heldIdleCallbacks.length;
                };
            });
        },
        settingOverrides: {
            enable115Match: true,
            enableClog: "no",
            autoPage: "no",
            containerColumns: 4,
            enableLoadPreviewVideo: "no",
            enableLoadScreenShot: "no",
        },
    });

    await expect(page.locator("html")).toHaveAttribute("data-jhs-card-match-slot", "on");
    await expect(page.locator(".jhs-card-match-slot")).toHaveCount(0);
    const frame0 = await page.evaluate(() => {
        const card = document.querySelector(".masonry > .item");
        const title = card.querySelector(".video-title");
        return {
            titleRelY: title.getBoundingClientRect().y - card.getBoundingClientRect().top,
            titleLeft: title.getBoundingClientRect().left,
            itemHeight: card.getBoundingClientRect().height,
        };
    });

    await page.evaluate(() => {
        for (const cb of window.__heldIdleCallbacks.splice(0)) cb({ didTimeout: false, timeRemaining: () => 50 });
    });
    await page.waitForFunction(() => Boolean(window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin")));
    await page.evaluate(() => {
        const controller = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        const offline = controller.getRuntimeService("offline");
        offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offline.searchFilePage = async () => ({
            items: [{ name: "ZJP-301-C.mp4", fileId: "b1", videoId: "bv1", folderId: "10" }],
            hasMore: false,
            nextOffset: 1,
        });
        offline.getPlayUrl = (_provider, match) => `https://115.com/?fixture=${match.fileId}`;
    });

    await expect(page.locator(".masonry .jhs-card-match-slot .jhs-115-badge")).toHaveCount(1);
    const after = await page.evaluate(() => {
        const card = document.querySelector(".masonry > .item");
        const slot = card.querySelector(".jhs-card-match-slot");
        const badge = slot.querySelector(".jhs-115-badge");
        const title = card.querySelector(".video-title");
        return {
            slotHeight: slot.getBoundingClientRect().height,
            badgeLeft: badge.getBoundingClientRect().left,
            titleRelY: title.getBoundingClientRect().y - card.getBoundingClientRect().top,
            titleLeft: title.getBoundingClientRect().left,
            itemHeight: card.getBoundingClientRect().height,
        };
    });

    expect(after.slotHeight).toBeCloseTo(22, 0.5);
    expect(Math.abs(after.badgeLeft - after.titleLeft)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.titleRelY - frame0.titleRelY)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(after.itemHeight - frame0.itemHeight)).toBeLessThanOrEqual(0.5);
    assertZeroErrors();
});

test("JavDB sibling .tags fixture aligns cards and keeps style=display:none empty .tags hidden", async ({ page, context }, info) => {
    test.skip(!["desktop-wide", "mobile"].includes(info.project.name), "covers desktop-wide and mobile viewports");
    const assertZeroErrors = attachErrorCollectors(page);
    await fulfillHostFixtures(context);
    await page.goto("https://javdb.com/");
    await page.addStyleTag({ content: javdbAppCss });
    await page.evaluate((cardsHtml) => {
        const list = document.querySelector(".movie-list");
        list.className = "movie-list h cols-4";
        list.innerHTML = cardsHtml;
    }, [
        buildJavDbCardHtml({ code: "SIB-101", title: "短标题", tags: [], siblingTags: true, hiddenEmptyTags: true }),
        buildJavDbCardHtml({ code: "SIB-102", title: "两行中文标题对齐测试夹具兄弟标签结构示例", tags: ["含磁力"], siblingTags: true }),
        buildJavDbCardHtml({
            code: "SIB-103",
            title: "三行中文标题对齐含 gypq 字符确保刚好三行不裁字兄弟标签结构验证",
            tags: ["含磁力", "中文字幕"],
            siblingTags: true,
        }),
        buildJavDbCardHtml({
            code: "SIB-104",
            title: "四行超长标题截断测试卡片夹具结构故意写非常多内容确保超过三行被省略号截断且与同行底边对齐",
            tags: [],
            siblingTags: true,
            hiddenEmptyTags: true,
        }),
    ].join(""));

    await injectUserscriptRuntime(page, {
        hostStyles: true,
        settingOverrides: {
            themeMode: "dark",
            enableVerticalModel: "yes",
            containerColumns: 4,
            enable115Match: false,
            autoPage: "no",
            enableLoadReview: "no",
            enableLoadRelated: "no",
            enableLoadPreviewVideo: "no",
            defaultQuickFilterTab: "all",
        },
    });
    await page.waitForFunction(() => document.querySelectorAll(".movie-list .item .jhs-cover-tools").length === 4);

    const metrics = await page.evaluate(() => {
        return [...document.querySelectorAll(".movie-list > .item")].map((card) => {
            const title = card.querySelector(".video-title");
            const score = card.querySelector(".score");
            const meta = card.querySelector(".meta");
            const tags = card.querySelector(".tags");
            const tagsStyle = getComputedStyle(tags);
            return {
                itemBottom: card.getBoundingClientRect().bottom,
                titleHeight: title.getBoundingClientRect().height,
                titleClientHeight: title.clientHeight,
                titleScrollHeight: title.scrollHeight,
                scoreTop: score.getBoundingClientRect().top,
                metaTop: meta.getBoundingClientRect().top,
                tagsDisplay: tagsStyle.display,
                tagsHeight: tags.getBoundingClientRect().height,
                tagsBottom: tags.getBoundingClientRect().bottom,
            };
        });
    });

    expect(metrics[0].tagsDisplay).toBe("none");
    expect(metrics[0].tagsHeight).toBe(0);
    expect(metrics[3].tagsDisplay).toBe("none");
    expect(metrics[3].tagsHeight).toBe(0);

    if (info.project.name === "desktop-wide") {
        expect(spread(metrics.map((m) => m.itemBottom))).toBeLessThanOrEqual(1);
        expect(spread(metrics.map((m) => m.titleHeight))).toBeLessThanOrEqual(1);
        expect(spread(metrics.map((m) => m.scoreTop))).toBeLessThanOrEqual(1);
        expect(spread(metrics.map((m) => m.metaTop))).toBeLessThanOrEqual(1);
        expect(spread([metrics[1].tagsBottom, metrics[2].tagsBottom])).toBeLessThanOrEqual(1);
        expect(metrics[2].titleScrollHeight).toBeLessThanOrEqual(metrics[2].titleClientHeight + 1);
    } else {
        expect(metrics[0].titleHeight).toBeLessThan(metrics[2].titleHeight - 1);
        await assertNoHorizontalOverflow(page);
    }
    assertZeroErrors();
});

test("JavDB first-frame pre-reserve stays zero-jump with enableVerticalModel=yes and dark theme", async ({ page, context }, info) => {
    test.skip(!["desktop-wide", "mobile"].includes(info.project.name), "covers desktop-wide and mobile viewports");
    const assertZeroErrors = attachErrorCollectors(page);
    await fulfillHostFixtures(context);
    await page.goto("https://javdb.com/");
    await page.addStyleTag({ content: javdbAppCss });
    await page.evaluate((cardsHtml) => {
        const list = document.querySelector(".movie-list");
        list.className = "movie-list h cols-4";
        list.innerHTML = cardsHtml;
    }, [
        buildJavDbCardHtml({ code: "VRT-101", title: "短标题", tags: [], hiddenEmptyTags: true }),
        buildJavDbCardHtml({ code: "VRT-102", title: "三行中文标题对齐与竖版零跳动预占位验证含 gypq 字符", tags: ["含磁力"] }),
    ].join(""));

    await injectUserscriptRuntime(page, {
        hostStyles: true,
        beforeUserscriptInjection: async (hostPage) => {
            await hostPage.evaluate(() => {
                window.__heldIdleCallbacks = [];
                window.requestIdleCallback = (cb) => {
                    window.__heldIdleCallbacks.push(cb);
                    return window.__heldIdleCallbacks.length;
                };
            });
        },
        settingOverrides: {
            themeMode: "dark",
            enableVerticalModel: "yes",
            enable115Match: true,
            enableClog: "no",
            autoPage: "no",
            containerColumns: 4,
            enableLoadReview: "no",
            enableLoadRelated: "no",
            enableLoadPreviewVideo: "no",
            defaultQuickFilterTab: "all",
        },
    });

    await expect(page.locator("html")).toHaveAttribute("data-jhs-card-match-slot", "on");
    await expect(page.locator(".jhs-card-match-slot")).toHaveCount(0);
    const frame0 = await page.evaluate(() => [...document.querySelectorAll("[data-jhs-primary-list] > .item")].map((item) => {
        const cover = item.querySelector(".cover");
        const title = item.querySelector(".video-title");
        return {
            gapFromCover: title.getBoundingClientRect().top - cover.getBoundingClientRect().bottom,
            titleRelY: title.getBoundingClientRect().y - item.getBoundingClientRect().top,
            itemHeight: item.getBoundingClientRect().height,
        };
    }));
    for (const card of frame0) {
        expect(Math.abs(card.gapFromCover - 32)).toBeLessThanOrEqual(0.5);
    }

    await page.evaluate(() => {
        for (const cb of window.__heldIdleCallbacks.splice(0)) cb({ didTimeout: false, timeRemaining: () => 50 });
    });
    await page.waitForFunction(() => Boolean(window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin")));
    await page.evaluate(() => {
        const controller = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        const offline = controller.getRuntimeService("offline");
        offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offline.searchFilePage = (_p, query) => new Promise((resolve) => {
            window.__vrtResolvers ||= [];
            window.__vrtResolvers.push({ query: String(query || ""), resolve });
        });
        offline.getPlayUrl = (_p, match) => `https://115.com/?fixture=${match.fileId}`;
    });

    await expect(page.locator(".jhs-card-match-slot")).toHaveCount(2);
    const slotStage = await page.evaluate(() => [...document.querySelectorAll("[data-jhs-primary-list] > .item")].map((item) => {
        const cover = item.querySelector(".cover");
        const slot = item.querySelector(".jhs-card-match-slot");
        const title = item.querySelector(".video-title");
        const slotRect = slot.getBoundingClientRect();
        const titleRect = title.getBoundingClientRect();
        const slotPadLeft = parseFloat(getComputedStyle(slot).paddingLeft);
        const titlePadLeft = parseFloat(getComputedStyle(title).paddingLeft);
        return {
            slotHeight: slotRect.height,
            topGapFromCover: slotRect.top - cover.getBoundingClientRect().bottom,
            gapFromCover: titleRect.top - cover.getBoundingClientRect().bottom,
            leftEdgeDelta: Math.abs((slotRect.left + slotPadLeft) - (titleRect.left + titlePadLeft)),
            titleRelY: titleRect.y - item.getBoundingClientRect().top,
            itemHeight: item.getBoundingClientRect().height,
        };
    }));

    await expect.poll(async () => {
        await page.evaluate(() => {
            for (const { query, resolve } of (window.__vrtResolvers || []).splice(0)) {
                resolve({
                    items: query.includes("VRT-102")
                        ? [{ name: "VRT-102-C.mp4", fileId: "vf2", videoId: "vv2", folderId: "10", hasSubtitle: true }]
                        : [],
                    hasMore: false,
                    nextOffset: 1,
                });
            }
        });
        return page.locator(".jhs-card-match-slot .jhs-115-badge").count();
    }).toBe(1);

    const after = await page.evaluate(() => [...document.querySelectorAll("[data-jhs-primary-list] > .item")].map((item) => {
        const cover = item.querySelector(".cover");
        const slot = item.querySelector(".jhs-card-match-slot");
        const title = item.querySelector(".video-title");
        const slotRect = slot.getBoundingClientRect();
        const titleRect = title.getBoundingClientRect();
        const slotPadLeft = parseFloat(getComputedStyle(slot).paddingLeft);
        const titlePadLeft = parseFloat(getComputedStyle(title).paddingLeft);
        return {
            slotHeight: slotRect.height,
            topGapFromCover: slotRect.top - cover.getBoundingClientRect().bottom,
            gapFromCover: titleRect.top - cover.getBoundingClientRect().bottom,
            leftEdgeDelta: Math.abs((slotRect.left + slotPadLeft) - (titleRect.left + titlePadLeft)),
            titleRelY: titleRect.y - item.getBoundingClientRect().top,
            itemHeight: item.getBoundingClientRect().height,
            tagsDisplay: getComputedStyle(item.querySelector(".tags")).display,
        };
    }));

    expect(after[0].tagsDisplay).toBe("none");
    for (let i = 0; i < frame0.length; i++) {
        expect(slotStage[i].slotHeight).toBeCloseTo(22, 0.5);
        expect(slotStage[i].topGapFromCover).toBeGreaterThanOrEqual(5);
        expect(slotStage[i].leftEdgeDelta).toBeLessThanOrEqual(1);
        expect(Math.abs(slotStage[i].gapFromCover - frame0[i].gapFromCover)).toBeLessThanOrEqual(0.5);
        expect(after[i].slotHeight).toBeCloseTo(22, 0.5);
        expect(after[i].topGapFromCover).toBeGreaterThanOrEqual(5);
        expect(after[i].leftEdgeDelta).toBeLessThanOrEqual(1);
        expect(Math.abs(after[i].gapFromCover - frame0[i].gapFromCover)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(after[i].titleRelY - slotStage[i].titleRelY)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(after[i].itemHeight - slotStage[i].itemHeight)).toBeLessThanOrEqual(0.5);
        if (info.project.name === "desktop-wide") {
            expect(Math.abs(slotStage[i].titleRelY - frame0[i].titleRelY)).toBeLessThanOrEqual(0.5);
            expect(Math.abs(slotStage[i].itemHeight - frame0[i].itemHeight)).toBeLessThanOrEqual(0.5);
            expect(Math.abs(after[i].titleRelY - frame0[i].titleRelY)).toBeLessThanOrEqual(0.5);
            expect(Math.abs(after[i].itemHeight - frame0[i].itemHeight)).toBeLessThanOrEqual(0.5);
        }
    }
    if (info.project.name === "mobile") await assertNoHorizontalOverflow(page);
    assertZeroErrors();
});

test("JavBus multi-card masonry aligns across enableVerticalModel=no and enable115Match=true zero-jump", async ({ page, context }, info) => {
    test.skip(info.project.name !== "desktop-wide", "deterministic desktop JavBus multi-card slot verification");
    const assertZeroErrors = attachErrorCollectors(page);
    await fulfillHostFixtures(context);
    await page.goto("https://www.javbus.com/");
    await page.evaluate(() => {
        const masonry = document.querySelector(".masonry");
        const titles = [
            "短标题",
            "两行中文标题对齐测试 JavBus 卡片示例",
            "三行中文标题对齐验证 JavBus 卡片包含完整中文与 gypq 字符确保不被裁字",
        ];
        masonry.innerHTML = titles.map((title, idx) => `
            <div class="item movie-box">
                <a href="/BUS-20${idx + 1}">
                    <div class="photo-frame">
                        <img src="https://c0.jdbstatic.com/thumbs/top-fixture.jpg" title="${title}" alt="">
                    </div>
                    <div class="photo-info">
                        <span>${title}<br><date>BUS-20${idx + 1}</date> / <date>2026-12-07</date></span>
                    </div>
                </a>
            </div>`).join("");
    });

    await injectUserscriptRuntime(page, {
        hostStyles: true,
        beforeUserscriptInjection: async (hostPage) => {
            await hostPage.evaluate(() => {
                window.__heldIdleCallbacks = [];
                window.requestIdleCallback = (cb) => {
                    window.__heldIdleCallbacks.push(cb);
                    return window.__heldIdleCallbacks.length;
                };
            });
        },
        settingOverrides: {
            themeMode: "dark",
            enableVerticalModel: "no",
            containerColumns: 4,
            enable115Match: true,
            enableClog: "no",
            autoPage: "no",
            enableLoadPreviewVideo: "no",
            enableLoadScreenShot: "no",
        },
    });
    await page.waitForFunction(() => document.querySelectorAll(".masonry .item .jhs-cover-tools").length === 3);

    const frame0 = await page.evaluate(() => [...document.querySelectorAll(".masonry > .item")].map((card) => {
        const title = card.querySelector(".video-title");
        return {
            itemBottom: card.getBoundingClientRect().bottom,
            titleRelY: title.getBoundingClientRect().y - card.getBoundingClientRect().top,
            itemHeight: card.getBoundingClientRect().height,
        };
    }));
    expect(spread(frame0.map((m) => m.itemBottom))).toBeLessThanOrEqual(1);

    await page.evaluate(() => {
        for (const cb of window.__heldIdleCallbacks.splice(0)) cb({ didTimeout: false, timeRemaining: () => 50 });
    });
    await page.waitForFunction(() => Boolean(window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin")));
    await page.evaluate(() => {
        const controller = window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin");
        const offline = controller.getRuntimeService("offline");
        offline.getAccountIdentity = async () => ({ accountId: "fixture-account" });
        offline.searchFilePage = async (_p, query) => ({
            items: String(query || "").includes("BUS-202")
                ? [{ name: "BUS-202-C.mp4", fileId: "bb2", videoId: "bv2", folderId: "10" }]
                : [],
            hasMore: false,
            nextOffset: 1,
        });
        offline.getPlayUrl = (_p, match) => `https://115.com/?fixture=${match.fileId}`;
    });

    await expect(page.locator(".masonry .jhs-card-match-slot")).toHaveCount(3);
    await expect(page.locator(".masonry .jhs-card-match-slot .jhs-115-badge")).toHaveCount(1);
    const after = await page.evaluate(() => [...document.querySelectorAll(".masonry > .item")].map((card) => {
        const slot = card.querySelector(".jhs-card-match-slot");
        const title = card.querySelector(".video-title");
        const tools = card.querySelector(".jhs-cover-tools");
        return {
            itemBottom: card.getBoundingClientRect().bottom,
            slotHeight: slot.getBoundingClientRect().height,
            slotLeftDelta: Math.abs(slot.getBoundingClientRect().left - title.getBoundingClientRect().left),
            titleRelY: title.getBoundingClientRect().y - card.getBoundingClientRect().top,
            itemHeight: card.getBoundingClientRect().height,
            toolsTop: tools.getBoundingClientRect().top,
        };
    }));

    expect(spread(after.map((m) => m.itemBottom))).toBeLessThanOrEqual(1);
    expect(spread(after.map((m) => m.toolsTop))).toBeLessThanOrEqual(1);
    for (let i = 0; i < frame0.length; i++) {
        expect(after[i].slotHeight).toBeCloseTo(22, 0.5);
        expect(after[i].slotLeftDelta).toBeLessThanOrEqual(1);
        expect(Math.abs(after[i].titleRelY - frame0[i].titleRelY)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(after[i].itemHeight - frame0[i].itemHeight)).toBeLessThanOrEqual(0.5);
    }
    assertZeroErrors();
});

for (const kind of ["item", "tile-item"]) {
    test(`detail [data-jhs-native-recommendations] ${kind} cards align across mixed 1/2/3-line titles without clipping`, async ({ page, context }, info) => {
        test.skip(!["desktop-wide", "mobile"].includes(info.project.name), "covers desktop-wide (5 cols) and mobile (2 cols)");
        const assertZeroErrors = attachErrorCollectors(page);
        await fulfillHostFixtures(context);

        const recCssBody = `${javdbAppCss}\n${javdbRecommendationThemeCss}`;
        await context.route("https://javdb.com/packs/css/app-11569924.css", (route) => route.fulfill({
            contentType: "text/css; charset=utf-8",
            body: recCssBody,
        }));
        await context.route("https://images.example.test/**", (route) => route.fulfill({
            contentType: "image/svg+xml",
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#63768c"/></svg>',
        }));

        const baseHtml = kind === "item"
            ? javdbDetailMediaFixture
            : javdbDetailTilesFixture.replace('<html lang="zh-CN"', '<html data-theme="dark" lang="zh-CN"');
        await context.route("https://javdb.com/v/**", (route) => route.fulfill({
            contentType: "text/html; charset=utf-8",
            body: baseHtml,
        }));

        const isDesktop = info.project.name === "desktop-wide";
        await page.goto(`https://javdb.com/v/rec-align-${kind}`);
        if (kind === "item") {
            await page.addStyleTag({ content: recCssBody });
            await page.evaluate((desktop) => {
                const list = document.querySelector(".native-recommendations .movie-list");
                const threeLineSuffixA = desktop
                    ? " 三行中文推荐卡片长标题验证含 gypq 字符确保桌面五列刚好三行"
                    : " 三行中文标题验证含 gypq 字符刚好三行";
                const threeLineSuffixB = desktop
                    ? " 第二组三行中文推荐长标题 gypq 字符确认对齐且绝不被裁切"
                    : " 第二组三行中文 gypq 字符对齐不裁切";
                const specs = [
                    { code: "REC-101", suffix: "" },
                    { code: "REC-102", suffix: threeLineSuffixA },
                    { code: "REC-103", suffix: " 两行短标题" },
                    { code: "REC-104", suffix: threeLineSuffixB },
                    { code: "REC-105", suffix: "" },
                    { code: "REC-106", suffix: " 两行对照标题" },
                ];
                list.innerHTML = specs.map(({ code, suffix }) => `
                    <div class="item">
                        <a href="/v/${code.toLowerCase()}">
                            <div class="cover"><img src="https://images.example.test/cover-0.svg" alt="${code}"></div>
                            <div class="video-title"><strong>${code}</strong>${suffix}</div>
                            <div class="meta">2026-12-07</div>
                            <div class="score"><span class="value">4.5</span> <span class="count">120 人评价</span></div>
                        </a>
                    </div>`).join("");
            }, isDesktop);
        } else {
            await page.evaluate((desktop) => {
                const list = document.querySelector(".tile-images.tile-small");
                const twoLineA = desktop
                    ? "两行中文推荐瓷砖标题对齐验证示例文字内容补足宽度"
                    : "两行中文推荐瓷砖标题对齐验证示例";
                const twoLineB = desktop
                    ? "两行中文瓷砖对照标题宽度验证示例文字补足两行"
                    : "两行瓷砖对照标题宽度验证示例文字";
                const threeLineA = desktop
                    ? "三行中文推荐瓷砖长标题含 gypq 字符确保在桌面五列网格宽度下稳稳折满三行高度并且不被垂直裁切"
                    : "三行中文推荐瓷砖标题含 gypq 字符确保在移动端刚好三行不裁切";
                const threeLineB = desktop
                    ? "第二张三行推荐瓷砖长标题含 gypq 字符确认桌面五列网格宽度下稳稳折满三行并保持完整展示"
                    : "第二张三行推荐瓷砖标题含 gypq 字符确保移动端刚好折满三行";
                const specs = [
                    { code: "TILE-101", title: "短标题" },
                    { code: "TILE-102", title: threeLineA },
                    { code: "TILE-103", title: twoLineA },
                    { code: "TILE-104", title: threeLineB },
                    { code: "TILE-105", title: "单行瓷砖" },
                    { code: "TILE-106", title: twoLineB },
                ];
                list.innerHTML = specs.map(({ code, title }) => `
                    <a class="tile-item" href="/v/${code.toLowerCase()}" title="${title}">
                        <img src="https://images.example.test/1.svg" alt="${code}">
                        <div class="video-number">${code}</div>
                        <div class="video-title">${title}</div>
                    </a>`).join("");
            }, isDesktop);
        }

        await injectUserscriptRuntime(page, {
            hostStyles: false,
            settingOverrides: {
                themeMode: "dark",
                containerColumns: 5,
                enable115Match: true,
                enableLoadReview: "no",
                enableLoadRelated: "no",
                enableLoadScreenShot: "no",
                enableLoadPreviewVideo: "no",
            },
        });

        await page.waitForFunction(() => Boolean(window.unsafeWindow.pluginManager.getBean("OneOneFiveMatchPlugin")));
        await expect(page.locator("[data-jhs-native-recommendations]").first()).toBeVisible();
        await expect(page.locator("[data-jhs-native-recommendations] .jhs-card-match-slot")).toHaveCount(0);

        const expectedCardSelector = kind === "item" ? ":scope > .item" : ":scope > a.tile-item";
        const expectedLines = [1, 3, 2, 3, 1, 2];

        const result = await page.evaluate(({ cardSelector }) => {
            const root = document.querySelector("[data-jhs-native-recommendations]");
            const cards = [...root.querySelectorAll(cardSelector)];
            const columns = getComputedStyle(root).gridTemplateColumns.split(" ").filter(Boolean).length;
            const measureActualLines = (el) => {
                const range = document.createRange();
                range.selectNodeContents(el);
                const tops = [];
                for (const rect of range.getClientRects()) {
                    if (rect.width < 0.5 || rect.height < 0.5) continue;
                    if (!tops.some((top) => Math.abs(top - rect.top) <= 2)) tops.push(rect.top);
                }
                return tops.length;
            };
            const items = cards.map((card) => {
                const cardRect = card.getBoundingClientRect();
                const title = card.querySelector(".video-title");
                const titleRect = title.getBoundingClientRect();
                const titleStyle = getComputedStyle(title);
                const padY = parseFloat(titleStyle.paddingTop) + parseFloat(titleStyle.paddingBottom);
                return {
                    top: Math.round(cardRect.top),
                    height: cardRect.height,
                    bottom: cardRect.bottom,
                    titleHeight: titleRect.height,
                    titleContentHeight: title.clientHeight - padY,
                    titleClientHeight: title.clientHeight,
                    titleScrollHeight: title.scrollHeight,
                    titleLineHeight: parseFloat(titleStyle.lineHeight),
                    actualLines: measureActualLines(title),
                };
            });
            return { columns, items };
        }, { cardSelector: expectedCardSelector });

        const expectedCols = info.project.name === "desktop-wide" ? 5 : 2;
        expect(result.columns).toBe(expectedCols);
        expect(result.items).toHaveLength(6);

        // Verify each fixture title actually renders at 1 / 2 / 3 lines and 3-line titles are never clipped
        result.items.forEach((item, idx) => {
            expect(item.actualLines).toBe(expectedLines[idx]);
            if (expectedLines[idx] === 3) {
                expect(item.titleScrollHeight).toBeLessThanOrEqual(item.titleClientHeight + 1);
                expect(Math.abs(item.titleContentHeight - item.titleLineHeight * 3)).toBeLessThanOrEqual(1.5);
            }
        });

        // Group cards by visual row and assert same-row card height, bottom edge, and .video-title height align within 1px
        const rows = [];
        for (const item of result.items) {
            const row = rows.find((group) => Math.abs(group[0].top - item.top) <= 2);
            if (row) row.push(item);
            else rows.push([item]);
        }
        const multiCardRows = rows.filter((row) => row.length >= 2);
        expect(multiCardRows.length).toBeGreaterThanOrEqual(info.project.name === "desktop-wide" ? 1 : 3);
        for (const row of multiCardRows) {
            expect(spread(row.map((c) => c.height))).toBeLessThanOrEqual(1);
            expect(spread(row.map((c) => c.bottom))).toBeLessThanOrEqual(1);
            expect(spread(row.map((c) => c.titleHeight))).toBeLessThanOrEqual(1);
        }

        if (info.project.name === "mobile") await assertNoHorizontalOverflow(page);
        assertZeroErrors();
    });
}
