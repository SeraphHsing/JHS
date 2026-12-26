// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { join } from "node:path";
import jquery from "jquery";
import { describe, expect, it, vi } from "vitest";
import manifest, { createJavBusAdapter } from "../../src/integrations/javbus/manifest.js";
import { createIntegrationRequestFacade } from "../../src/app/integration-registry.js";
import { parseJavBusMovieDetail, parseJavBusMovieRef } from "../../src/integrations/javbus/parser.js";
import { JavBusHostAdapter } from "../../src/platform/hosts/javbus-host-adapter.js";
import { CacheService } from "../../src/services/cache-service.js";
import { ExternalUrlPolicy } from "../../src/services/external-url-policy.js";
import { HttpService } from "../../src/services/http-service.js";

const fixture = readFileSync(join(import.meta.dirname, "../fixtures/integrations/javbus/detail.html"), "utf8");
const richFixture = readFileSync(join(import.meta.dirname, "../fixtures/integrations/javbus/detail-rich.html"), "utf8");

describe("javbus normalized contract", () => {
    it("returns a MovieRef from the fixture", () => {
        document.documentElement.innerHTML = fixture;
        expect(parseJavBusMovieRef(jquery(window), "https://www.javbus.com/ABC-123")).toEqual({ carNum: "ABC-123", url: "https://www.javbus.com/ABC-123" });
    });

    it("normalizes remote detail and cover contracts", () => {
        expect(parseJavBusMovieDetail(fixture, "https://www.javbus.com/ABC-123")).toMatchObject({
            carNum: "ABC-123", title: "ABC-123 Fixture title", coverUrl: "https://www.javbus.com/covers/abc-123.jpg", providerId: "javbus",
            stills: [{ url: "https://image.mgstage.com/images/sample.jpg", thumbnail: "https://www.javbus.com/thumbs/sample.jpg" }],
            actors: [],
            date: "",
            director: "",
            duration: "",
            maker: "",
            series: "",
            tags: [],
            genres: [],
            sampleImages: [{ url: "https://image.mgstage.com/images/sample.jpg", thumbnail: "https://www.javbus.com/thumbs/sample.jpg" }],
        });
    });

    it("parses full public detail metadata from detail-rich.html and stays consistent with host adapter", () => {
        const detailUrl = "https://www.javbus.com/SONE-248";
        const detail = parseJavBusMovieDetail(richFixture, detailUrl);
        expect(detail).toMatchObject({
            carNum: "SONE-248",
            url: detailUrl,
            title: "SONE-248 Sample Rich Detail Title",
            coverUrl: "https://www.javbus.com/pics/cover/sone248_b.jpg",
            providerId: "javbus",
            actors: ["架空女優A", "架空女優B"],
            date: "2026-08-14",
            director: "サンプル監督",
            duration: "120分鐘",
            maker: "S1 NO.1 STYLE",
            publisher: "S1 Label",
            series: "新人NO.1STYLE",
            tags: ["單體作品", "高清", "中文字幕"],
            genres: ["單體作品", "高清", "中文字幕"],
            stills: [
                { url: "https://image.mgstage.com/images/s1/sone248_1.jpg", thumbnail: "https://www.javbus.com/thumbs/sone248_1.jpg" },
                { url: "https://www.javbus.com/pics/sample/sone248_2.jpg", thumbnail: "https://www.javbus.com/thumbs/sone248_2.jpg" },
            ],
            sampleImages: [
                { url: "https://image.mgstage.com/images/s1/sone248_1.jpg", thumbnail: "https://www.javbus.com/thumbs/sone248_1.jpg" },
                { url: "https://www.javbus.com/pics/sample/sone248_2.jpg", thumbnail: "https://www.javbus.com/thumbs/sone248_2.jpg" },
            ],
        });
        expect(Object.isFrozen(detail)).toBe(true);
        expect(Object.isFrozen(detail.actors)).toBe(true);
        expect(Object.isFrozen(detail.tags)).toBe(true);
        expect(Object.isFrozen(detail.sampleImages)).toBe(true);

        const parsedDoc = new DOMParser().parseFromString(richFixture, "text/html");
        const hostInfo = new JavBusHostAdapter(parsedDoc, new URL(detailUrl)).readMovieInfo();
        expect(hostInfo).toMatchObject({
            carNum: "SONE-248",
            title: "SONE-248 Sample Rich Detail Title",
            coverUrl: "https://www.javbus.com/pics/cover/sone248_b.jpg",
            actress: "架空女優A 架空女優B",
            actors: "",
            publishTime: "2026-08-14",
            maker: "S1 NO.1 STYLE",
            series: "新人NO.1STYLE",
            tags: ["單體作品", "高清", "中文字幕"],
            stills: [
                "https://image.mgstage.com/images/s1/sone248_1.jpg",
                "https://www.javbus.com/pics/sample/sone248_2.jpg",
            ],
        });
    });

    it("deduplicates concurrent detail and image consumers", async () => {
        const request = vi.fn(async options => ({ status: 200, data: fixture, finalUrl: options.url }));
        const http = new HttpService({ request }, new ExternalUrlPolicy(), { cache: new CacheService() });
        const adapter = createJavBusAdapter(createIntegrationRequestFacade(http, manifest));
        const [detail, images] = await Promise.all([
            adapter.getDetail({ carNum: "ABC-123" }), adapter.getImages({ carNum: "ABC-123" }),
        ]);
        expect(detail.title).toBe("ABC-123 Fixture title");
        expect(images).toEqual([{ url: "https://www.javbus.com/covers/abc-123.jpg", providerId: "javbus" }]);
        expect(request).toHaveBeenCalledOnce();
    });
});
