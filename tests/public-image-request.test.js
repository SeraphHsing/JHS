import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPublicImageHeaders, isJavBusImageHost } from "../src/core/public-image-request.js";

describe("public-image-request module purity", () => {
    it("declares @ts-check on the first line and avoids DOM, I/O, and userscript globals", () => {
        const source = readFileSync(new URL("../src/core/public-image-request.js", import.meta.url), "utf8");
        expect(source.split(/\r?\n/, 1)[0]).toBe("// @ts-check");
        expect(source).not.toMatch(/\b(?:window|document|fetch|XMLHttpRequest|localStorage|sessionStorage|GM_[A-Za-z0-9_]+)\b/);
    });
});

describe("isJavBusImageHost", () => {
    it("matches exact domain and subdomains case-insensitively and ignores a trailing dot", () => {
        expect(isJavBusImageHost("javbus.com")).toBe(true);
        expect(isJavBusImageHost("www.javbus.com")).toBe(true);
        expect(isJavBusImageHost("cdn.javbus.com")).toBe(true);
        expect(isJavBusImageHost("sub.cdn.javbus.com")).toBe(true);
        expect(isJavBusImageHost("PICS.JAVBUS.COM")).toBe(true);
        expect(isJavBusImageHost("www.javbus.com.")).toBe(true);
        expect(isJavBusImageHost(" javbus.com. ")).toBe(true);
    });

    it("rejects spoofed suffixes, userinfo tricks, leading dots, empty strings, non-strings, and unrelated hosts", () => {
        expect(isJavBusImageHost("eviljavbus.com")).toBe(false);
        expect(isJavBusImageHost("javbus.com.evil.com")).toBe(false);
        expect(isJavBusImageHost("javbus.com@evil.com")).toBe(false);
        expect(isJavBusImageHost("www.evil-javbus.com")).toBe(false);
        expect(isJavBusImageHost(".javbus.com")).toBe(false);
        expect(isJavBusImageHost("a..javbus.com")).toBe(false);
        expect(isJavBusImageHost("www.javbus.com..")).toBe(false);
        expect(isJavBusImageHost("javbus.com..")).toBe(false);
        expect(isJavBusImageHost(".javbus.com.")).toBe(false);
        expect(isJavBusImageHost("a..javbus.com.")).toBe(false);
        expect(isJavBusImageHost("javdb.com")).toBe(false);
        expect(isJavBusImageHost("")).toBe(false);
        expect(isJavBusImageHost("   ")).toBe(false);
        for (const nonString of [null, undefined, 123, {}, [], true]) {
            expect(() => isJavBusImageHost(/** @type {any} */ (nonString))).not.toThrow();
            expect(isJavBusImageHost(/** @type {any} */ (nonString))).toBe(false);
        }
    });
});

describe("buildPublicImageHeaders", () => {
    it("returns frozen Referer with mandatory trailing slash and Accept for https JavBus images", () => {
        const headers = buildPublicImageHeaders("https://www.javbus.com/pics/cover/abc_b.jpg");
        expect(headers).toEqual({
            Referer: "https://www.javbus.com/",
            Accept: "image/avif,image/webp,image/*,*/*;q=0.8",
        });
        expect(Object.keys(headers ?? {})).toEqual(["Referer", "Accept"]);
        expect(headers?.Referer).toBe("https://www.javbus.com/");
        expect(headers?.Referer.endsWith("/")).toBe(true);
        expect(Object.isFrozen(headers)).toBe(true);
        expect(headers?.Cookie).toBeUndefined();

        const subHeaders = buildPublicImageHeaders("https://cdn.javbus.com/cover/xyz.jpg");
        expect(subHeaders?.Referer).toBe("https://www.javbus.com/");
        expect(subHeaders).toBe(headers);

        const trailingDotHeaders = buildPublicImageHeaders("https://www.javbus.com./pics/cover/xyz.jpg");
        expect(trailingDotHeaders?.Referer).toBe("https://www.javbus.com/");

        const pathColonHeaders = buildPublicImageHeaders("https://www.javbus.com/pics/cover/abc:1.jpg?a=1:2");
        expect(pathColonHeaders?.Referer).toBe("https://www.javbus.com/");
    });

    it("returns undefined without throwing for spoofed hosts, homographs, non-https schemes, other domains, and invalid or non-string inputs", () => {
        const rejectedInputs = [
            "https://eviljavbus.com/pics/cover/abc.jpg",
            "https://javbus.com.evil.com/pics/cover/abc.jpg",
            "https://javbus.com@evil.com/pics/cover/abc.jpg",
            "https://evil.com\\@www.javbus.com/pics/cover/abc.jpg",
            "https://www.javbus.com\\@evil.com/pics/cover/a.jpg",
            "https://www.javbus.com\t/a.jpg",
            "https://www.javbus.com:8443/pics/cover/abc_b.jpg",
            "https://www.javbus.com:80/pics/cover/abc_b.jpg",
            "https://www.javbus.com:443/pics/cover/abc_b.jpg",
            "https://user:pass@www.javbus.com/pics/cover/abc_b.jpg",
            "https://user@www.javbus.com/pics/cover/abc_b.jpg",
            "https://:pass@www.javbus.com/pics/cover/abc_b.jpg",
            "https://www.javbus.com../pics/cover/abc_b.jpg",
            "https://www.j\u0430vbus.com/pics/cover/abc.jpg",
            "https://www.javbus.com\u0000.evil.com/pics/cover/abc.jpg",
            "https://javdb.com/pics/cover/abc.jpg",
            "http://www.javbus.com/pics/cover/abc.jpg",
            "ftp://www.javbus.com/pics/cover/abc.jpg",
            "javascript:alert(1)",
            "data:image/png;base64,abc",
            "//www.javbus.com/pics/cover/abc.jpg",
            "https://[invalid",
            "not-a-url",
            "",
            "   ",
            null,
            undefined,
            123,
            {},
            [],
        ];
        for (const input of rejectedInputs) {
            expect(() => buildPublicImageHeaders(/** @type {any} */ (input))).not.toThrow();
            expect(buildPublicImageHeaders(/** @type {any} */ (input)), String(input)).toBeUndefined();
        }
    });
});
