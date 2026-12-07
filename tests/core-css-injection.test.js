import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { injectCoreCss, syncCardMatchSlotReserve } from "../src/core/css-injection.js";

describe("core CSS registration", () => {
    it("unwraps attributed style elements without discarding the first typography rule", () => {
        const register = vi.fn();
        injectCoreCss({ register });
        const css = register.mock.calls.find(([id]) => id === "jhs-ui-primitives")[1];
        expect(css.trimStart()).toMatch(/^:where\(/);
        expect(css).not.toMatch(/<\/?style\b/i);
        expect(css).toContain("font-family: var(--jhs-font)");
    });

    it("declares card match slot tokens and zero-jump pre-reservation CSS scoped away from recommendations", () => {
        const register = vi.fn();
        injectCoreCss({ register });
        const themeCss = register.mock.calls.find(([id]) => id === "jhs-core-theme")[1];
        const primitivesCss = register.mock.calls.find(([id]) => id === "jhs-ui-primitives")[1];

        expect(themeCss).toContain("--jhs-card-match-slot-height: 22px;");
        expect(themeCss).toContain("--jhs-card-match-slot-gap-top: 6px;");
        expect(themeCss).toContain("--jhs-card-match-slot-gap-bottom: var(--jhs-space-1);");
        expect(themeCss).toContain("--jhs-card-match-slot-reserve: 32px;");

        expect(primitivesCss).toContain("flex-shrink: 0;");
        expect(primitivesCss).toContain("margin-top: var(--jhs-card-match-slot-gap-top);");
        expect(primitivesCss).toContain("margin-bottom: var(--jhs-card-match-slot-gap-bottom);");
        expect(primitivesCss).toContain("padding-inline: 0.4rem;");
        expect(primitivesCss).toContain(".masonry .jhs-card-match-slot { padding-inline: 0; }");
        expect(primitivesCss).toContain('html[data-jhs-card-match-slot="on"] :is([data-jhs-primary-list], .masonry) > .item .video-title');
        expect(primitivesCss).toContain('html[data-jhs-card-match-slot="on"] :is([data-jhs-primary-list], .masonry) > .item .jhs-card-match-slot + .video-title');
        expect(primitivesCss).not.toMatch(/data-jhs-card-match-slot[^\n]*data-jhs-native-recommendations/);
    });

    it("syncCardMatchSlotReserve toggles root attribute cleanly and tolerates missing documents", () => {
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>");
        const doc = dom.window.document;

        expect(syncCardMatchSlotReserve({ enable115Match: true }, doc)).toBe(true);
        expect(doc.documentElement.getAttribute("data-jhs-card-match-slot")).toBe("on");

        expect(syncCardMatchSlotReserve({ enable115Match: "yes" }, doc)).toBe(true);
        expect(doc.documentElement.getAttribute("data-jhs-card-match-slot")).toBe("on");

        expect(syncCardMatchSlotReserve({ enable115Match: false }, doc)).toBe(false);
        expect(doc.documentElement.hasAttribute("data-jhs-card-match-slot")).toBe(false);

        expect(syncCardMatchSlotReserve({ enable115Match: "no" }, doc)).toBe(false);
        expect(doc.documentElement.hasAttribute("data-jhs-card-match-slot")).toBe(false);

        expect(syncCardMatchSlotReserve(undefined, doc)).toBe(false);
        expect(syncCardMatchSlotReserve(null, doc)).toBe(false);
        expect(syncCardMatchSlotReserve({ enable115Match: "invalid" }, doc)).toBe(false);
        expect(syncCardMatchSlotReserve({ enable115Match: true }, null)).toBe(false);
    });

    it("registers JavDB and JavBus card alignment rules when respective hosts are active", async () => {
        for (const [hostFlags, expectedId, expectedSnippets] of [
            [
                { l: true, r: false },
                "jhs-host-javbus",
                [
                    "align-items:stretch;",
                    ".masonry .item { display:flex; flex-direction:column; height:100%!important;",
                    ".masonry .movie-box .photo-info { display:flex; flex-direction:column; flex:1 1 auto; }",
                    ".masonry .photo-info .jhs-cover-tools { margin-top:auto; }",
                    "box-sizing:content-box; display:-webkit-box!important; line-height:1.45; height:calc(3 * 1.45em);",
                    "@media (max-width:767px) { .masonry .video-title { height:auto; min-height:0; } }",
                ],
            ],
            [
                { l: false, r: true },
                "jhs-host-javdb",
                [
                    ":is([data-jhs-card-list],[data-jhs-primary-list],[data-jhs-native-recommendations]) { align-items:stretch; }",
                    ":is([data-jhs-card-list],[data-jhs-primary-list],[data-jhs-native-recommendations]) > .item { display:flex; flex-direction:column; height:100%; }",
                    ":is([data-jhs-card-list],[data-jhs-primary-list],[data-jhs-native-recommendations]) > .item > a:has(.video-title) { display:flex; flex-direction:column; flex:1 1 auto; }",
                    "box-sizing:content-box; overflow:hidden; overflow-wrap:anywhere; display:-webkit-box; line-height:1.45; height:calc(3 * 1.45em);",
                    "@media (max-width:767px) { :is([data-jhs-card-list],[data-jhs-primary-list]) .video-title { height:auto; min-height:0; } }",
                    ":is([data-jhs-card-list],[data-jhs-primary-list],[data-jhs-native-recommendations]) .tags { margin-top:auto;",
                ],
            ],
        ]) {
            vi.resetModules();
            vi.stubGlobal("window", { location: { href: hostFlags.l ? "https://www.javbus.com/" : "https://javdb.com/" } });
            vi.doMock("../src/core/constants.js", async (original) => ({ ...await original(), ...hostFlags }));
            try {
                const { injectCoreCss: injectHostCss } = await import("../src/core/css-injection.js");
                const register = vi.fn();
                injectHostCss({ register });
                const css = register.mock.calls.find(([id]) => id === expectedId)?.[1] ?? "";
                for (const snippet of expectedSnippets) expect(css).toContain(snippet);
            } finally {
                vi.unstubAllGlobals();
                vi.doUnmock("../src/core/constants.js");
                vi.resetModules();
            }
        }
    });
});
