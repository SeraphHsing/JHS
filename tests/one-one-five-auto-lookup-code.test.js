import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
    ONE115_VIDEO_EXTENSIONS,
    extractAutoLookup115Code,
    extractLocal115Code,
} from "../src/core/one-one-five-organize-rules.js";
import fixture from "./fixtures/one115-auto-lookup-samples.json";

const RULES_SOURCE_PATH = path.resolve(process.cwd(), "src/core/one-one-five-organize-rules.js");

function readDeclaredNonCodePrefixes() {
    const source = fs.readFileSync(RULES_SOURCE_PATH, "utf8");
    const match = source.match(/const NON_CODE_PREFIXES = new Set\(\[([\s\S]*?)\]\);/);
    if (!match) throw new Error("NON_CODE_PREFIXES declaration not found");
    return [...match[1].matchAll(/"([^"]+)"/g)].map((item) => item[1]);
}

describe("extractAutoLookup115Code", () => {
    const grouped = new Map();
    for (const sample of fixture.samples) {
        const list = grouped.get(sample.category) ?? [];
        list.push(sample);
        grouped.set(sample.category, list);
    }

    for (const [category, list] of grouped.entries()) {
        it(`matches all expected outcomes for category: ${category}`, () => {
            const failures = [];
            for (const sample of list) {
                const options = sample.isFolder === undefined ? undefined : { isFolder: sample.isFolder };
                const actual = options
                    ? extractAutoLookup115Code(sample.input, options)
                    : extractAutoLookup115Code(sample.input);
                if (actual !== sample.expected) {
                    failures.push(`${JSON.stringify(sample.input)} (isFolder=${Boolean(sample.isFolder)}): expected ${JSON.stringify(sample.expected)}, got ${JSON.stringify(actual)}`);
                }
            }
            expect(failures).toEqual([]);
        });
    }

    it("covers all 104 NON_CODE_PREFIXES tokens without modifying the shared set", () => {
        const realTokens = readDeclaredNonCodePrefixes();
        const { includedMediaTech, excludedOnly } = fixture.nonCodePrefixClassification;
        const fixtureTokens = [...includedMediaTech, ...excludedOnly];

        expect(realTokens).toHaveLength(104);
        expect(new Set(realTokens).size).toBe(104);
        expect(includedMediaTech).toHaveLength(44);
        expect(excludedOnly).toHaveLength(60);
        expect(new Set(fixtureTokens)).toEqual(new Set(realTokens));

        const includedFailures = includedMediaTech
            .map((token) => ({ token, actual: extractAutoLookup115Code(`Movie 2024 ${token}.mkv`) }))
            .filter((entry) => entry.actual !== "");
        expect(includedFailures).toEqual([]);

        const excludedFailures = excludedOnly
            .map((token) => ({ token, actual: extractAutoLookup115Code(`Movie 2024 ${token}.mkv`) }))
            .filter((entry) => entry.actual === "");
        expect(excludedFailures).toEqual([]);

        const afterTokens = readDeclaredNonCodePrefixes();
        expect(afterTokens).toEqual(realTokens);
    });

    it("accepts all 13 shared ONE115_VIDEO_EXTENSIONS", () => {
        expect(ONE115_VIDEO_EXTENSIONS).toHaveLength(13);
        const failures = ONE115_VIDEO_EXTENSIONS
            .map((ext) => ({ ext, actual: extractAutoLookup115Code(`SSIS-001.${ext}`) }))
            .filter((entry) => entry.actual !== "SSIS-001");
        expect(failures).toEqual([]);
    });

    it("keeps branded six-digit year chains aligned with extractLocal115Code", () => {
        const brandedSamples = fixture.samples.filter((item) => item.category === "branded_six_digit_year_chains");
        expect(brandedSamples.length).toBeGreaterThanOrEqual(7);
        for (const sample of brandedSamples) {
            expect(extractAutoLookup115Code(sample.input, { isFolder: Boolean(sample.isFolder) }))
                .toBe(extractLocal115Code(sample.input));
        }
    });

    it("preserves permissive extractLocal115Code contract for contrasted samples", () => {
        const contrasted = fixture.samples.filter((item) => Object.prototype.hasOwnProperty.call(item, "localExpected"));
        expect(contrasted.length).toBeGreaterThanOrEqual(10);
        const failures = [];
        for (const sample of contrasted) {
            const actual = extractLocal115Code(sample.input);
            if (actual !== sample.localExpected) {
                failures.push(`${JSON.stringify(sample.input)}: expected ${JSON.stringify(sample.localExpected)}, got ${JSON.stringify(actual)}`);
            }
        }
        expect(failures).toEqual([]);
    });

    it("handles pathological long inputs without catastrophic backtracking", () => {
        // Warm up regex compilation before measuring.
        extractAutoLookup115Code("SSIS-001.mp4");
        for (const perfCase of fixture.performanceCases) {
            const input = `${perfCase.prefix ?? ""}${perfCase.repeatChar.repeat(perfCase.repeatCount)}${perfCase.suffix ?? ""}`;
            const start = performance.now();
            const result = extractAutoLookup115Code(input, { isFolder: perfCase.isFolder });
            const elapsedMs = performance.now() - start;
            expect(result).toBe("");
            expect(elapsedMs).toBeLessThan(100);
        }
    });
});
