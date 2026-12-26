import { describe, expect, it } from "vitest";
import {
    normalizeManualOfflineLine,
    parseManualOfflineBatch,
} from "../src/core/one-one-five-manual-offline.js";

// Valid 40-hex hash and its exact RFC 4648 base32 representation (20 bytes -> 32 base32 chars).
const SAMPLE_HEX_40 = "0123456789abcdef0123456789abcdef01234567";
const SAMPLE_BASE32_32 = "AERUKZ4JVPG66AJDIVTYTK6N54ASGRLH";
const SAMPLE_ED2K_HASH = "0123456789abcdef0123456789abcdef";

describe("normalizeManualOfflineLine", () => {
    it("normalizes standard magnet URI and extracts movie code from dn", () => {
        const raw = `  magnet:?xt=urn:btih:${SAMPLE_HEX_40.toUpperCase()}&dn=SSIS-123%20%E4%B8%AD%E6%96%87.mp4&tr=udp%3A%2F%2Ftracker.example%3A80  `;
        const result = normalizeManualOfflineLine(raw);

        expect(result).toEqual({
            valid: true,
            raw: raw.trim(),
            protocol: "magnet",
            resource: `magnet:?xt=urn:btih:${SAMPLE_HEX_40}`,
            canonicalKey: `btih:${SAMPLE_HEX_40}`,
            displayName: "SSIS-123 中文.mp4",
            extractedCode: "SSIS-123",
            error: "",
        });
    });

    it("normalizes magnet URI with 32-char base32 btih to lowercase 40-hex", () => {
        const raw = `magnet:?xt=urn:btih:${SAMPLE_BASE32_32.toLowerCase()}&dn=IPX-555.mp4`;
        const result = normalizeManualOfflineLine(raw);

        expect(result.valid).toBe(true);
        expect(result.protocol).toBe("magnet");
        expect(result.resource).toBe(`magnet:?xt=urn:btih:${SAMPLE_HEX_40}`);
        expect(result.canonicalKey).toBe(`btih:${SAMPLE_HEX_40}`);
        expect(result.displayName).toBe("IPX-555.mp4");
        expect(result.extractedCode).toBe("IPX-555");
    });

    it("normalizes bare 40-hex and bare 32-base32 InfoHashes via magnet-model", () => {
        const hexResult = normalizeManualOfflineLine(SAMPLE_HEX_40.toUpperCase());
        expect(hexResult).toEqual({
            valid: true,
            raw: SAMPLE_HEX_40.toUpperCase(),
            protocol: "magnet",
            resource: `magnet:?xt=urn:btih:${SAMPLE_HEX_40}`,
            canonicalKey: `btih:${SAMPLE_HEX_40}`,
            displayName: "",
            extractedCode: "",
            error: "",
        });

        const base32Result = normalizeManualOfflineLine(SAMPLE_BASE32_32);
        expect(base32Result).toEqual({
            valid: true,
            raw: SAMPLE_BASE32_32,
            protocol: "magnet",
            resource: `magnet:?xt=urn:btih:${SAMPLE_HEX_40}`,
            canonicalKey: `btih:${SAMPLE_HEX_40}`,
            displayName: "",
            extractedCode: "",
            error: "",
        });
    });

    it("does not misidentify code-like substrings inside bare hashes or dn hashes", () => {
        // Contains "ABC1234567" and "DEF987654" patterns that extractLocal115Code would match if not stripped.
        const trickyHex = "abc1234567abcdef0123456789def98765432100";
        expect(normalizeManualOfflineLine(trickyHex).extractedCode).toBe("");

        // 32-char base32 hashes containing "ABC" / "AB" followed by digits.
        const trickyBase32 = "ABC234567AB234567ABCDEFG234567AB";
        expect(normalizeManualOfflineLine(trickyBase32).valid).toBe(true);
        expect(normalizeManualOfflineLine(trickyBase32).extractedCode).toBe("");
        expect(normalizeManualOfflineLine(`magnet:?xt=urn:btih:${trickyBase32}`).extractedCode).toBe("");

        const magnetWithHashInDn = `magnet:?xt=urn:btih:${trickyHex}&dn=urn:btih:${trickyHex}%20${trickyBase32}`;
        expect(normalizeManualOfflineLine(magnetWithHashInDn).extractedCode).toBe("");

        const magnetWithRealCodeAndHash = `magnet:?xt=urn:btih:${trickyHex}&dn=[${trickyHex}]%20ABP-987.mp4`;
        expect(normalizeManualOfflineLine(magnetWithRealCodeAndHash).extractedCode).toBe("ABP-987");
    });

    it("accepts valid ed2k file links with optional extra fields and extracts code", () => {
        const raw = `ed2k://|file|STARS-456%20HD.mp4|2048000|${SAMPLE_ED2K_HASH}|h=ABCDEF123456|/`;
        const result = normalizeManualOfflineLine(raw);

        expect(result).toEqual({
            valid: true,
            raw,
            protocol: "ed2k",
            resource: raw,
            canonicalKey: `ed2k:${SAMPLE_ED2K_HASH.toUpperCase()}`,
            displayName: "STARS-456 HD.mp4",
            extractedCode: "STARS-456",
            error: "",
        });
    });

    it("rejects non-file ed2k links, zero-size/incomplete ed2k links, invalid hash lengths, and unsupported protocols", () => {
        const invalidInputs = [
            "",
            "   ",
            "javascript:alert(1)",
            "http://example.com/file.mp4",
            "https://example.com/file.mp4",
            "ftp://example.com/file.mp4",
            "thunder://QUFodHRwOi8vZXhhbXBsZS5jb21aWg==",
            "random text",
            "magnet:?dn=missing-xt",
            SAMPLE_BASE32_32.slice(0, 31),
            `${SAMPLE_BASE32_32}A`,
            SAMPLE_HEX_40.slice(0, 39),
            `${SAMPLE_HEX_40}0`,
            "ed2k://|server|127.0.0.1|4661|/",
            "ed2k://|serverlist|http://example.com/server.met|/",
            `ed2k://|file||1234|${SAMPLE_ED2K_HASH}|/`,
            `ed2k://|file|SSIS-123.mp4|0|${SAMPLE_ED2K_HASH}|/`,
            `ed2k://|file|SSIS-123.mp4|00|${SAMPLE_ED2K_HASH}|/`,
            `ed2k://|file|SSIS-123.mp4|not-a-number|${SAMPLE_ED2K_HASH}|/`,
            "ed2k://|file|SSIS-123.mp4|1234|SHORT|",
            `ed2k://|file|SSIS-123.mp4|1234|${SAMPLE_ED2K_HASH}`,
            `ed2k://|file|SSIS-123.mp4|1234|${SAMPLE_ED2K_HASH}|`,
        ];

        for (const input of invalidInputs) {
            const result = normalizeManualOfflineLine(input);
            expect(result.valid, `expected invalid for: ${input}`).toBe(false);
            expect(result.protocol).toBe("");
            expect(result.error.length).toBeGreaterThan(0);
        }
    });
});

describe("parseManualOfflineBatch", () => {
    it("ignores blanks and comments, deduplicates by canonicalKey, and infers single consistent code", () => {
        const input = [
            "# comment line",
            "",
            `magnet:?xt=urn:btih:${SAMPLE_HEX_40}&dn=SSIS-100.mp4`,
            SAMPLE_HEX_40.toUpperCase(),
            SAMPLE_BASE32_32,
            `ed2k://|file|SSIS-100.HD.mp4|1024|${SAMPLE_ED2K_HASH}|/`,
            `ed2k://|file|SSIS-100.alt.mp4|2048|${SAMPLE_ED2K_HASH.toUpperCase()}|/`,
            "ed2k://|server|1.2.3.4|4661|/",
            "   # indented comment",
        ].join("\r\n");

        const batch = parseManualOfflineBatch(input);

        expect(batch.validCount).toBe(2);
        expect(batch.invalidCount).toBe(1);
        expect(batch.duplicateCount).toBe(3);
        expect(batch.validItems.map((item) => item.canonicalKey)).toEqual([
            `btih:${SAMPLE_HEX_40}`,
            `ed2k:${SAMPLE_ED2K_HASH.toUpperCase()}`,
        ]);
        expect(batch.invalidItems).toHaveLength(1);
        expect(batch.inferredCode).toBe("SSIS-100");
        expect(batch.items).toHaveLength(6);
    });

    it("enriches first kept bare-hash entry with displayName and inferredCode from later duplicate", () => {
        const input = [
            SAMPLE_HEX_40.toUpperCase(),
            `magnet:?xt=urn:btih:${SAMPLE_HEX_40}&dn=MIDV-777%201080P.mp4`,
        ].join("\n");

        const batch = parseManualOfflineBatch(input);

        expect(batch.validCount).toBe(1);
        expect(batch.invalidCount).toBe(0);
        expect(batch.duplicateCount).toBe(1);
        expect(batch.inferredCode).toBe("MIDV-777");
        expect(batch.validItems[0]).toMatchObject({
            canonicalKey: `btih:${SAMPLE_HEX_40}`,
            displayName: "MIDV-777 1080P.mp4",
            extractedCode: "MIDV-777",
        });
        expect(batch.items[1].duplicate).toBe(true);
    });

    it("returns empty inferredCode when multiple distinct codes exist and honors codeOverride", () => {
        const hash2 = "fedcba9876543210fedcba9876543210fedcba98";
        const input = [
            `magnet:?xt=urn:btih:${SAMPLE_HEX_40}&dn=AAA-001.mp4`,
            `magnet:?xt=urn:btih:${hash2}&dn=BBB-002.mp4`,
        ].join("\n");

        const withoutOverride = parseManualOfflineBatch(input);
        expect(withoutOverride.validCount).toBe(2);
        expect(withoutOverride.inferredCode).toBe("");

        const withOverride = parseManualOfflineBatch(input, { codeOverride: "  ccc-300 " });
        expect(withOverride.validCount).toBe(2);
        expect(withOverride.inferredCode).toBe("ccc-300");
        expect(withOverride.validItems[0].extractedCode).toBe("AAA-001");
        expect(withOverride.validItems[1].extractedCode).toBe("BBB-002");
    });

    it("handles empty input cleanly", () => {
        expect(parseManualOfflineBatch("")).toEqual({
            items: [],
            validItems: [],
            invalidItems: [],
            validCount: 0,
            invalidCount: 0,
            duplicateCount: 0,
            inferredCode: "",
        });
    });
});
