// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { JavDbHostAdapter } from "../src/platform/hosts/javdb-host-adapter.js";
import { JavBusHostAdapter } from "../src/platform/hosts/javbus-host-adapter.js";
import { createJavDbAdapter } from "../src/integrations/javdb/manifest.js";

afterEach(() => {
    document.body.innerHTML = "";
});

describe("JavDB host metadata fields (maker / series / tags)", () => {
    it("parses traditional labels, deduplicates tags, and preserves existing fields", () => {
        document.body.innerHTML = `
            <div class="video-detail">
                <div class="column-video-info">
                    <a title="複製番號" data-clipboard-text="SSIS-001">SSIS-001</a>
                    <h1>SSIS-001 测试标题</h1>
                </div>
                <div class="movie-panel-info">
                    <div class="panel-block"><strong>日期:</strong><span class="value">2025-05-12</span></div>
                    <div class="panel-block"><strong>製作商:</strong><span class="value"><a href="/makers/s1">  S1 NO.1 STYLE </a></span></div>
                    <div class="panel-block"><strong>發行商:</strong><span class="value"><a href="/publishers/dmm">DMM</a></span></div>
                    <div class="panel-block"><strong>系列:</strong><span class="value"><a href="/series/s1"> 交織的體液 </a></span></div>
                    <div class="panel-block">
                        <strong>類別:</strong>
                        <span class="value">
                            <a href="/tags?c7=1">  巨乳 </a>
                            <a href="/tags?c7=2">單體作品</a>
                            <a href="/tags?c7=1">巨乳</a>
                            <a href="/tags?c7=3">   </a>
                        </span>
                    </div>
                    <div class="panel-block">
                        <strong>演員：</strong>
                        <span class="value">
                            <a class="actor-female" href="/actors/a1">三上悠亜</a>
                            <a class="actor-male" href="/actors/b1">しみけん</a>
                        </span>
                    </div>
                </div>
            </div>
        `;

        const info = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abc")).readMovieInfo();
        expect(info).toMatchObject({
            carNum: "SSIS-001",
            site: "javdb",
            url: "https://javdb.com/v/abc",
            title: "SSIS-001 测试标题",
            actress: "三上悠亜",
            actors: "しみけん",
            publishTime: "2025-05-12",
            maker: "S1 NO.1 STYLE",
            series: "交織的體液",
            tags: ["巨乳", "單體作品"],
        });
        expect(Object.isFrozen(info)).toBe(true);
        expect(Object.isFrozen(info?.tags)).toBe(true);
        expect(JSON.parse(JSON.stringify(info))).toEqual(info);
    });

    it("supports simplified labels, plain-text tags, and publisher fallback when maker is absent", () => {
        document.body.innerHTML = `
            <div class="video-detail">
                <div class="video-id">IPX-100</div>
                <h2 class="title">IPX-100 简体标题</h2>
                <div class="panel-block"><strong>发行商：</strong><span class="value">IdeaPocket</span></div>
                <div class="panel-block"><strong>系列：</strong><span class="value">专属系列</span></div>
                <div class="panel-block"><strong>标签：</strong><span class="value">中文字幕,  高清 , 中文字幕、 </span></div>
            </div>
        `;

        const info = new JavDbHostAdapter(document, new URL("https://javdb.com/v/ipx100")).readMovieInfo();
        expect(info).toMatchObject({
            carNum: "IPX-100",
            title: "IPX-100 简体标题",
            maker: "IdeaPocket",
            series: "专属系列",
            tags: ["中文字幕", "高清"],
        });
    });

    it("prefers maker over publisher regardless of DOM order and defaults missing fields", () => {
        document.body.innerHTML = `
            <div class="video-detail">
                <div class="video-id">ABP-999</div>
                <div class="panel-block"><strong>發行商:</strong><span class="value">Fallback Publisher</span></div>
                <div class="panel-block"><strong>片商:</strong><span class="value">Prestige</span></div>
            </div>
        `;

        const withBoth = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abp999")).readMovieInfo();
        expect(withBoth).toMatchObject({
            carNum: "ABP-999",
            maker: "Prestige",
            series: "",
            tags: [],
        });

        document.body.innerHTML = `<div class="video-detail"><div class="video-id">ABP-001</div></div>`;
        const minimal = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abp001")).readMovieInfo();
        expect(minimal).toMatchObject({
            carNum: "ABP-001",
            title: "",
            actress: "",
            actors: "",
            publishTime: "",
            maker: "",
            series: "",
            tags: [],
        });
    });

    it("ignores panel blocks inside recommendation lists and handles .label blocks without .value", () => {
        document.body.innerHTML = `
            <div class="video-detail">
                <div class="video-id">ABP-777</div>
                <div class="movie-list">
                    <div class="panel-block"><strong>片商:</strong><span class="value">Wrong List Maker</span></div>
                    <div class="panel-block"><strong>類別:</strong><span class="value"><a href="/tags?c7=99">Wrong Tag</a></span></div>
                </div>
                <div class="panel-block"><span class="label">制作商：</span> Direct Maker </div>
                <div class="panel-block"><span class="label">系列:</span> Direct Series </div>
                <div class="panel-block"><span class="label">标签:</span>   </div>
            </div>
        `;

        const info = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abp777")).readMovieInfo();
        expect(info).toMatchObject({
            carNum: "ABP-777",
            maker: "Direct Maker",
            series: "Direct Series",
            tags: [],
        });
    });

    it("maps FC2 賣家 and 卖家 to maker while keeping 片商 priority over 賣家", () => {
        document.body.innerHTML = `
            <div class="video-detail">
                <div class="video-id">FC2-5020631</div>
                <div class="panel-block"><strong>賣家:</strong><span class="value"><a href="/makers/seller1">  FC2 Seller A </a></span></div>
            </div>
        `;
        const withTraditionalSeller = new JavDbHostAdapter(document, new URL("https://javdb.com/v/fc2a")).readMovieInfo();
        expect(withTraditionalSeller).toMatchObject({
            carNum: "FC2-5020631",
            maker: "FC2 Seller A",
        });

        document.body.innerHTML = `
            <div class="video-detail">
                <div class="video-id">FC2-5020632</div>
                <div class="panel-block"><strong>卖家：</strong><span class="value">FC2 Seller B</span></div>
            </div>
        `;
        const withSimplifiedSeller = new JavDbHostAdapter(document, new URL("https://javdb.com/v/fc2b")).readMovieInfo();
        expect(withSimplifiedSeller).toMatchObject({
            carNum: "FC2-5020632",
            maker: "FC2 Seller B",
        });

        document.body.innerHTML = `
            <div class="video-detail">
                <div class="video-id">FC2-5020633</div>
                <div class="panel-block"><strong>賣家:</strong><span class="value">Fallback Seller</span></div>
                <div class="panel-block"><strong>片商:</strong><span class="value">Primary Maker</span></div>
            </div>
        `;
        const withBoth = new JavDbHostAdapter(document, new URL("https://javdb.com/v/fc2c")).readMovieInfo();
        expect(withBoth).toMatchObject({
            carNum: "FC2-5020633",
            maker: "Primary Maker",
        });
    });

    it("prefers .current-title, parses 發行日期/发行日期, and prevents recommendation cards from polluting title or date", () => {
        document.body.innerHTML = `
            <div class="video-detail">
                <div class="column-video-info">
                    <a title="複製番號" data-clipboard-text="FC2-5020631">FC2-5020631</a>
                    <h2 class="title is-4">
                        <strong>FC2-PPV-5020631</strong>
                        <strong class="current-title">FC2 原生详情标题</strong>
                    </h2>
                </div>
                <div class="movie-panel-info">
                    <div class="panel-block"><strong>發行日期:</strong><span class="value">2026-03-18</span></div>
                    <div class="panel-block"><strong>賣家:</strong><span class="value">測試賣家</span></div>
                </div>
                <div class="movie-list">
                    <div class="item">
                        <a href="/v/rec1">
                            <div class="video-title"><strong>SSIS-999</strong> 底部推荐污染标题</div>
                            <div class="panel-block"><strong>日期:</strong><span class="value">1999-01-01</span></div>
                        </a>
                    </div>
                </div>
            </div>
        `;
        const nativeFc2 = new JavDbHostAdapter(document, new URL("https://javdb.com/v/fc2main")).readMovieInfo();
        expect(nativeFc2).toMatchObject({
            carNum: "FC2-5020631",
            title: "FC2 原生详情标题",
            publishTime: "2026-03-18",
            maker: "測試賣家",
        });

        document.body.innerHTML = `
            <div class="video-detail">
                <div class="video-id">FC2-4985073</div>
                <div class="panel-block"><span class="label">发行日期：</span> 2026-04-02 </div>
                <div class="movie-list">
                    <div class="item">
                        <div class="current-title">推荐列表里的current-title</div>
                        <div class="video-title">推荐列表里的video-title</div>
                        <div class="panel-block"><strong>日期:</strong><span class="value">2000-01-01</span></div>
                    </div>
                </div>
            </div>
        `;
        const withoutDetailTitle = new JavDbHostAdapter(document, new URL("https://javdb.com/v/fc2notitle")).readMovieInfo();
        expect(withoutDetailTitle).toMatchObject({
            carNum: "FC2-4985073",
            title: "",
            publishTime: "2026-04-02",
        });
    });

    it("excludes .masonry and standalone .item nodes for title, legacy 日期: nodes, and 賣家 without .value", () => {
        document.body.innerHTML = `
            <div class="video-detail">
                <div class="video-id">FC2-5020999</div>
                <div class="masonry">
                    <div class="current-title">瀑布流污染标题</div>
                    <div><strong>日期:</strong><span class="value">2001-01-01</span></div>
                    <div class="panel-block"><strong>賣家:</strong><span class="value">瀑布流污染卖家</span></div>
                </div>
                <div class="item">
                    <h2 class="title">独立item污染标题</h2>
                    <div><strong>日期:</strong><span class="value">2002-02-02</span></div>
                </div>
                <div class="column-video-info">
                    <strong class="current-title">   </strong>
                    <h2 class="title">主详情回退标题</h2>
                </div>
                <div class="panel-block"><span class="label">賣家：</span> 独立无value卖家 </div>
                <div><strong>日期:</strong><span class="value">2026-04-10</span></div>
            </div>
        `;

        const info = new JavDbHostAdapter(document, new URL("https://javdb.com/v/fc2isolated")).readMovieInfo();
        expect(info).toMatchObject({
            carNum: "FC2-5020999",
            title: "主详情回退标题",
            publishTime: "2026-04-10",
            maker: "独立无value卖家",
        });
    });

    it("extracts coverUrl, originalTitle, duration, score, and deduplicated stills while blocking recommendation noise", () => {
        document.body.innerHTML = `
            <div class="video-detail">
                <div class="column-video-cover">
                    <img class="video-cover" data-src="https://img.example/rhe951l4q/covers/ssis001.jpg" src="/placeholder.jpg">
                </div>
                <div class="column-video-info">
                    <a title="複製番號" data-clipboard-text="SSIS-001">SSIS-001</a>
                    <h2 class="title is-4">
                        <strong class="current-title">SSIS-001 中文译名</strong>
                    </h2>
                    <div class="origin-title">  SSIS-001 原題タイトル  </div>
                </div>
                <div class="movie-panel-info">
                    <div class="panel-block"><strong>時長:</strong><span class="value">125 分鐘</span></div>
                    <div class="panel-block"><strong>評分:</strong><span class="value">4.35分, 由312人評價</span></div>
                </div>
                <div class="tile-images preview-images">
                    <a class="tile-item" href="https://img.example/rhe951l4q/covers/ssis001.jpg"><img src="/t0.jpg"></a>
                    <a class="tile-item" href="/samples/s1.jpg"><img src="/t1.jpg"></a>
                    <a class="tile-item" href="https://cdn.example/s2.jpg"><img src="/t2.jpg"></a>
                    <a class="tile-item" href="https://cdn.example/s2.jpg"><img src="/t2dup.jpg"></a>
                    <a class="tile-item" href="https://javdb.com/v/other"><img src="/nav.jpg"></a>
                    <a class="preview-video-container" href="https://cdn.example/video-poster.jpg"><img src="/vp.jpg"></a>
                    <span class="screen-container"><a class="tile-item" href="https://ad.example/ad.jpg"><img src="/ad.jpg"></a></span>
                </div>
                <div class="movie-list">
                    <div class="item">
                        <img class="video-cover" src="https://wrong.example/list-cover.jpg">
                        <div class="origin-title">推荐区污染原题</div>
                        <div class="panel-block"><strong>時長:</strong><span class="value">999 分鐘</span></div>
                        <div class="panel-block"><strong>評分:</strong><span class="value">1.1分</span></div>
                        <div class="tile-images"><a class="tile-item" href="https://wrong.example/list-still.jpg"><img src="/w.jpg"></a></div>
                    </div>
                </div>
                <div class="masonry">
                    <div class="origin-title">瀑布流污染原题</div>
                    <div class="tile-images"><a class="tile-item" href="https://wrong.example/masonry-still.jpg"><img src="/m.jpg"></a></div>
                </div>
            </div>
        `;

        const info = new JavDbHostAdapter(document, new URL("https://javdb.com/v/ssis001")).readMovieInfo();
        expect(info).toMatchObject({
            carNum: "SSIS-001",
            title: "SSIS-001 中文译名",
            originalTitle: "SSIS-001 原題タイトル",
            coverUrl: "https://c0.jdbstatic.com/covers/ssis001.jpg",
            duration: 125,
            score: 4.35,
            stills: [
                "https://javdb.com/samples/s1.jpg",
                "https://cdn.example/s2.jpg",
            ],
        });
        expect(Object.isFrozen(info)).toBe(true);
        expect(Object.isFrozen(info?.stills)).toBe(true);
        expect(JSON.parse(JSON.stringify(info))).toEqual(info);
    });

    it("normalizes missing or unparseable duration/score to null, avoids misparsing counts/dates, and supports preview img fallback", () => {
        document.body.innerHTML = `
            <div class="video-detail">
                <div class="video-id">ABP-555</div>
                <div class="origin-title">   </div>
                <div class="panel-block"><strong>时长:</strong><span class="value">未知</span></div>
                <div class="panel-block"><strong>评分:</strong><span class="value">由 312 人評價</span></div>
                <div class="preview-images">
                    <img data-src="https://cdn.example/fallback-1.jpg" src="/loading.gif">
                    <img src="javascript:alert(1)">
                    <img src="/relative-2.jpg">
                </div>
                <div class="tile-images tile-small">
                    <a class="tile-item" href="/v/rec99"><span class="video-number">REC-99</span><img src="/rec99.jpg"></a>
                </div>
            </div>
        `;
        const infoA = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abp555")).readMovieInfo();
        expect(infoA).toMatchObject({
            carNum: "ABP-555",
            coverUrl: "",
            originalTitle: "",
            duration: null,
            score: null,
            stills: ["https://cdn.example/fallback-1.jpg", "https://javdb.com/relative-2.jpg"],
        });
        expect(JSON.parse(JSON.stringify(infoA))).toEqual(infoA);

        document.body.innerHTML = `
            <div class="video-detail">
                <div class="video-id">ABP-556</div>
                <div class="panel-block"><strong>評分:</strong><span class="value">2025-05-12</span></div>
                <div class="panel-block"><strong>時長:</strong><span class="value">0 分钟</span></div>
            </div>
        `;
        const infoB = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abp556")).readMovieInfo();
        expect(infoB).toMatchObject({
            coverUrl: "",
            originalTitle: "",
            duration: null,
            score: null,
            stills: [],
        });
        expect(JSON.parse(JSON.stringify(infoB))).toEqual(infoB);
    });

    it("blocks leading recommendation blocks before detail root and handles score format variants and bounds", () => {
        document.body.innerHTML = `
            <div class="movie-list">
                <div class="item">
                    <img class="video-cover" src="https://wrong.example/leading-cover.jpg">
                    <div class="origin-title">前置推荐原题</div>
                    <div class="panel-block"><strong>時長:</strong><span class="value">99 分钟</span></div>
                    <div class="panel-block"><strong>評分:</strong><span class="value">9.9分</span></div>
                    <div class="tile-images"><a class="tile-item" href="https://wrong.example/leading-still.jpg"><img src="/w.jpg"></a></div>
                </div>
            </div>
            <div class="masonry">
                <div class="origin-title">前置瀑布流原题</div>
                <div class="tile-images"><a class="tile-item" href="https://wrong.example/leading-masonry.jpg"><img src="/m.jpg"></a></div>
            </div>
            <div class="video-detail">
                <div class="video-id">ABP-557</div>
                <div class="panel-block"><strong>評分:</strong><span class="value">4.35 / 5</span></div>
                <div class="panel-block"><strong>類別:</strong><span class="value"><a href="/tags/1">单体</a><a href="/tags/1">单体</a></span></div>
            </div>
        `;
        const infoSlash = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abp557")).readMovieInfo();
        expect(infoSlash).toMatchObject({
            carNum: "ABP-557",
            coverUrl: "",
            originalTitle: "",
            duration: null,
            score: 4.35,
            tags: ["单体"],
            stills: [],
        });
        expect(Object.isFrozen(infoSlash?.tags)).toBe(true);
        expect(Object.isFrozen(infoSlash?.stills)).toBe(true);

        document.body.innerHTML = `
            <div class="video-detail">
                <div class="video-id">ABP-558</div>
                <div class="panel-block"><strong>評分:</strong><span class="value">4.6 (120人評價)</span></div>
            </div>
        `;
        expect(new JavDbHostAdapter(document, new URL("https://javdb.com/v/abp558")).readMovieInfo()?.score).toBe(4.6);

        document.body.innerHTML = `
            <div class="video-detail">
                <div class="video-id">ABP-559</div>
                <div class="panel-block"><strong>評分:</strong><span class="value">10.5分</span></div>
            </div>
        `;
        expect(new JavDbHostAdapter(document, new URL("https://javdb.com/v/abp559")).readMovieInfo()?.score).toBeNull();
    });

    it("rejects date/HH:MM:SS duration, handles space-separated ratings vs MM/DD/YYYY dates, and filters placeholder images", () => {
        document.body.innerHTML = `
            <div class="video-detail">
                <div class="video-id">ABP-560</div>
                <div class="column-video-cover">
                    <img class="video-cover" src="/assets/placeholder.png">
                </div>
                <div class="panel-block"><strong>時長:</strong><span class="value">2025-05-12</span></div>
                <div class="panel-block"><strong>評分:</strong><span class="value">4.35 312人評價</span></div>
                <div class="preview-images">
                    <img src="/loading.gif">
                    <img src="/assets/placeholder.png">
                    <img src="/images/spinner.svg">
                    <img data-src="https://cdn.example/real-still.jpg" src="/blank.png">
                </div>
            </div>
        `;
        const infoA = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abp560")).readMovieInfo();
        expect(infoA).toMatchObject({
            coverUrl: "",
            duration: null,
            score: 4.35,
            stills: ["https://cdn.example/real-still.jpg"],
        });

        document.body.innerHTML = `
            <div class="video-detail">
                <div class="video-id">ABP-561</div>
                <div class="panel-block"><strong>时长:</strong><span class="value">01:45:00</span></div>
                <div class="panel-block"><strong>评分:</strong><span class="value">05/12/2025</span></div>
            </div>
        `;
        const infoB = new JavDbHostAdapter(document, new URL("https://javdb.com/v/abp561")).readMovieInfo();
        expect(infoB).toMatchObject({
            duration: null,
            score: null,
        });
    });
});

describe("JavBus host metadata fields (maker / series / tags)", () => {
    it("parses .info p metadata including next-paragraph .genre a tags without leaking actor links", () => {
        document.body.innerHTML = `
            <main class="container">
                <h3>START-001 标题样本</h3>
                <div class="row movie">
                    <div class="info">
                        <p><span class="header">識別碼:</span> <span style="color:#CC0000;">START-001</span></p>
                        <p><span class="header">發行日期:</span> 2025-04-01</p>
                        <p><span class="header">製作商:</span> <a href="/maker/sod">SOD Create</a></p>
                        <p><span class="header">發行商:</span> <a href="/studio/sod-label">SOD</a></p>
                        <p><span class="header">系列:</span> <a href="/series/star">STAR系列</a></p>
                        <p class="header">類別:</p>
                        <p>
                            <span class="genre"><label><input type="checkbox"><a href="/genre/1"> 劇情 </a></label></span>
                            <span class="genre"><label><input type="checkbox"><a href="/genre/2">巨乳</a></label></span>
                            <span class="genre"><label><input type="checkbox"><a href="/genre/1">劇情</a></label></span>
                            <span class="genre"><label><input type="checkbox"><a href="/genre/3">   </a></label></span>
                        </p>
                        <p class="header">演員</p>
                        <p>
                            <span class="genre" onmouseover="star_1"><a href="/star/a1">紗倉まな</a></span>
                        </p>
                    </div>
                </div>
            </main>
        `;

        const info = new JavBusHostAdapter(document, new URL("https://www.javbus.com/START-001")).readMovieInfo();
        expect(info).toMatchObject({
            carNum: "START-001",
            site: "javbus",
            url: "https://www.javbus.com/START-001",
            title: "START-001 标题样本",
            actress: "紗倉まな",
            actors: "",
            publishTime: "2025-04-01",
            maker: "SOD Create",
            series: "STAR系列",
            tags: ["劇情", "巨乳"],
        });
        expect(Object.isFrozen(info)).toBe(true);
        expect(Object.isFrozen(info?.tags)).toBe(true);
    });

    it("supports inline tags, publisher fallback, and defaults for missing fields", () => {
        document.body.innerHTML = `
            <main class="container">
                <h3>MIDV-002 简体样本</h3>
                <div class="info">
                    <p><span class="header">识别码:</span> MIDV-002</p>
                    <p><span class="header">发行商:</span> <a href="/studio/moodyz">MOODYZ</a></p>
                    <p><span class="header">类别:</span> <span class="genre"><a href="/genre/10">单体</a></span> <span class="genre"><a href="/genre/11"> 校园 </a></span></p>
                </div>
            </main>
        `;

        const fallbackInfo = new JavBusHostAdapter(document, new URL("https://www.javbus.com/MIDV-002")).readMovieInfo();
        expect(fallbackInfo).toMatchObject({
            carNum: "MIDV-002",
            title: "MIDV-002 简体样本",
            maker: "MOODYZ",
            series: "",
            tags: ["单体", "校园"],
        });

        document.body.innerHTML = `
            <main class="container">
                <h3>MIDV-003 空字段</h3>
                <div class="info">
                    <p><span class="header">識別碼:</span> MIDV-003</p>
                </div>
            </main>
        `;
        const minimalInfo = new JavBusHostAdapter(document, new URL("https://www.javbus.com/MIDV-003")).readMovieInfo();
        expect(minimalInfo).toMatchObject({
            carNum: "MIDV-003",
            title: "MIDV-003 空字段",
            actress: "",
            actors: "",
            publishTime: "",
            maker: "",
            series: "",
            tags: [],
        });
    });

    it("prefers maker over publisher regardless of order, reads split header paragraphs, and blocks actor leakage when tags are empty", () => {
        document.body.innerHTML = `
            <main class="container">
                <h3>SONE-009 倒序与无标签样本</h3>
                <div class="info">
                    <p><span class="header">識別碼:</span> SONE-009</p>
                    <p><span class="header">發行商:</span> <a href="/studio/dmm">DMM Label</a></p>
                    <p class="header">製作商:</p>
                    <p><a href="/maker/s1">S1 NO.1 STYLE</a></p>
                    <p class="header">類別:</p>
                    <p><span class="genre" onmouseover="star_2"><a href="/star/b2">河北彩花</a></span></p>
                </div>
            </main>
        `;

        const info = new JavBusHostAdapter(document, new URL("https://www.javbus.com/SONE-009")).readMovieInfo();
        expect(info).toMatchObject({
            carNum: "SONE-009",
            maker: "S1 NO.1 STYLE",
            series: "",
            tags: [],
        });
    });

    it("extracts normalized coverUrl and deduplicated stills via readJavBusDetailImageSequence while keeping freeze and JSON round-trip", () => {
        document.body.innerHTML = `
            <main class="container">
                <h3>SONE-010 封面与剧照样本</h3>
                <div class="row movie">
                    <div class="screencap">
                        <a class="bigImage" href="/pics/cover/sone010.jpg">
                            <img data-src="/pics/cover/sone010_b.jpg" src="/pics/thumb/sone010.jpg">
                        </a>
                    </div>
                    <div class="info">
                        <p><span class="header">識別碼:</span> SONE-010</p>
                    </div>
                </div>
                <div id="sample-waterfall">
                    <a class="sample-box" href="https://www.javbus.com/pics/cover/sone010_b.jpg"><img src="/t0.jpg"></a>
                    <a class="sample-box" href="https://www.prestige-av.com/images/corner/goods/s1/sample1.jpg"><img src="/t1.jpg"></a>
                    <a class="sample-box" href="/pics/sample/sone010_2.jpg"><img src="/t2.jpg"></a>
                    <a class="sample-box" href="/pics/sample/sone010_2.jpg"><img src="/t2dup.jpg"></a>
                    <div class="screen-container"><a class="sample-box" href="https://ad.example/ad.jpg"><img src="/ad.jpg"></a></div>
                </div>
            </main>
        `;
        const info = new JavBusHostAdapter(document, new URL("https://www.javbus.com/SONE-010")).readMovieInfo();
        expect(info).toMatchObject({
            carNum: "SONE-010",
            coverUrl: "https://www.javbus.com/pics/cover/sone010_b.jpg",
            stills: [
                "https://image.mgstage.com/images/s1/sample1.jpg",
                "https://www.javbus.com/pics/sample/sone010_2.jpg",
            ],
        });
        expect(Object.isFrozen(info)).toBe(true);
        expect(Object.isFrozen(info?.stills)).toBe(true);
        expect(JSON.parse(JSON.stringify(info))).toEqual(info);

        document.body.innerHTML = `
            <main class="container">
                <h3>SONE-011 无图样本</h3>
                <div class="row movie"><div class="info"><p><span class="header">識別碼:</span> SONE-011</p></div></div>
            </main>
        `;
        const minimal = new JavBusHostAdapter(document, new URL("https://www.javbus.com/SONE-011")).readMovieInfo();
        expect(minimal).toMatchObject({ coverUrl: "", stills: [] });
        expect(JSON.parse(JSON.stringify(minimal))).toEqual(minimal);
    });

    it("excludes hash-anchor self URLs and placeholder images from stills while preserving valid sample image fallbacks", () => {
        document.body.innerHTML = `
            <main class="container">
                <h3>SONE-012 锚点与占位图样本</h3>
                <div class="row movie">
                    <div class="screencap">
                        <a class="bigImage"><img src="/loading.gif"></a>
                    </div>
                    <div class="info">
                        <p><span class="header">識別碼:</span> SONE-012</p>
                    </div>
                </div>
                <div id="sample-waterfall">
                    <a class="sample-box" href="#"><img src="/loading.gif"></a>
                    <a class="sample-box" href="#"><img src="/assets/placeholder.png"></a>
                    <a class="sample-box" href="/SONE-012#tab"><img src="/images/spinner.gif"></a>
                    <a class="sample-box" href="#"><img data-src="https://www.javbus.com/pics/sample/sone012_1.jpg" src="/loading.gif"></a>
                    <a class="sample-box" href="https://www.javbus.com/pics/sample/sone012_2.jpg"><img src="/t2.jpg"></a>
                </div>
            </main>
        `;
        const info = new JavBusHostAdapter(document, new URL("https://www.javbus.com/SONE-012")).readMovieInfo();
        expect(info).toMatchObject({
            carNum: "SONE-012",
            coverUrl: "",
            stills: [
                "https://www.javbus.com/pics/sample/sone012_1.jpg",
                "https://www.javbus.com/pics/sample/sone012_2.jpg",
            ],
        });
        expect(JSON.parse(JSON.stringify(info))).toEqual(info);
    });
});

describe("JavDB integration getDetail metadata fields (maker / series / tags)", () => {
    it("extracts maker_name, series_name, and object tags while keeping existing detail fields", async () => {
        const request = vi.fn(async () => ({
            data: {
                data: {
                    movie: {
                        id: 42,
                        number: "SONE-001",
                        title: "SONE-001 Display",
                        origin_title: "SONE-001 Origin",
                        cover_url: "https://old/rhe951l4q/cover.jpg",
                        actors: [{ id: 7, name: "女優甲", gender: 0 }],
                        duration: 120,
                        score: 4.5,
                        release_date: "2026-01-15",
                        watched_count: 99,
                        preview_images: [{ large_url: "https://old/rhe951l4q/p1.jpg" }],
                        maker_name: "  S1 NO.1 STYLE ",
                        series_name: " 新人NO.1STYLE ",
                        tags: [{ id: 1, name: " 巨乳 " }, { id: 2, name: "單體作品" }, { id: 3, name: "巨乳" }, { id: 4, name: " " }],
                    },
                },
            },
        }));

        const detail = await createJavDbAdapter({ request }, () => "sig").getDetail({ movieId: "42" });
        expect(detail).toMatchObject({
            movieId: "42",
            carNum: "SONE-001",
            title: "SONE-001 Display",
            originalTitle: "SONE-001 Origin",
            coverUrl: "https://c0.jdbstatic.com/cover.jpg",
            actors: [{ id: "7", name: "女優甲", gender: 0 }],
            duration: 120,
            score: 4.5,
            releaseDate: "2026-01-15",
            watchedCount: 99,
            imageUrls: ["https://c0.jdbstatic.com/p1.jpg"],
            providerId: "javdb",
            maker: "S1 NO.1 STYLE",
            series: "新人NO.1STYLE",
            tags: ["巨乳", "單體作品"],
        });
        expect(Object.isFrozen(detail)).toBe(true);
        expect(Object.isFrozen(detail.tags)).toBe(true);
    });

    it("supports nested maker/series objects, string-array tags, and missing/non-array defaults", async () => {
        const request = vi.fn()
            .mockResolvedValueOnce({
                data: {
                    data: {
                        movie: {
                            id: "m-nested",
                            number: "ABP-200",
                            title: "ABP-200",
                            maker_name: "   ",
                            maker: { name: " Prestige " },
                            series: { name: " 絶対的鉄板少女 " },
                            tags: [" 痴女 ", "痴女", "", null, "美少女"],
                        },
                    },
                },
            })
            .mockResolvedValueOnce({
                data: {
                    data: {
                        movie: {
                            id: "m-empty",
                            number: "ABP-201",
                            title: "ABP-201",
                            maker: null,
                            series: null,
                            tags: "not-an-array",
                        },
                    },
                },
            });

        const adapter = createJavDbAdapter({ request }, () => "sig");
        await expect(adapter.getDetail({ movieId: "m-nested" })).resolves.toMatchObject({
            carNum: "ABP-200",
            maker: "Prestige",
            series: "絶対的鉄板少女",
            tags: ["痴女", "美少女"],
        });
        await expect(adapter.getDetail({ movieId: "m-empty" })).resolves.toMatchObject({
            carNum: "ABP-201",
            maker: "",
            series: "",
            tags: [],
        });
    });

    it("falls back to string maker/series and filters malformed or duplicate whitespace tags", async () => {
        const request = vi.fn(async () => ({
            data: {
                data: {
                    movie: {
                        id: "m-string",
                        number: "ABP-202",
                        title: "ABP-202",
                        maker: "  Prestige Direct  ",
                        series: "  Special Series  ",
                        tags: [{}, 123, undefined, "  中文字幕   高清 ", { name: "中文字幕\n高清" }, "单体"],
                    },
                },
            },
        }));

        const detail = await createJavDbAdapter({ request }, () => "sig").getDetail({ movieId: "m-string" });
        expect(detail).toMatchObject({
            carNum: "ABP-202",
            maker: "Prestige Direct",
            series: "Special Series",
            tags: ["中文字幕 高清", "单体"],
        });
    });
});
