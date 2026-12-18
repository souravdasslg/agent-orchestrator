// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
	type SpecDoc,
	type SpecErrorCode,
	featureFilePath,
	formatSpecMarkdown,
	nextFeatureId,
	nextRequirementId,
	parseFeatureId,
	parseRequirementId,
	parseSpecMarkdown,
	slugifySpecName,
	validateFeaturePath,
} from "./spec-parse";

interface ContractManifest {
	valid: Array<{ file: string; expected: SpecDoc }>;
	invalid: Array<{ file: string; code: SpecErrorCode }>;
}

const TESTDATA_DIR = path.resolve(process.cwd(), "../backend/internal/specs/testdata");
const contract = JSON.parse(readFileSync(path.join(TESTDATA_DIR, "contract.json"), "utf8")) as ContractManifest;

describe("spec markdown parser contract", () => {
	for (const tc of contract.valid) {
		it(`parses and round-trips ${tc.file}`, () => {
			const raw = readFileSync(path.join(TESTDATA_DIR, tc.file), "utf8");
			const result = parseSpecMarkdown(raw);
			expect(result.ok).toBe(true);
			if (!result.ok) return;
			expect(result.doc).toEqual(tc.expected);

			const formatted = formatSpecMarkdown(result.doc);
			const reparsed = parseSpecMarkdown(formatted);
			expect(reparsed.ok).toBe(true);
			if (!reparsed.ok) return;
			expect(reparsed.doc).toEqual(result.doc);
			expect(formatSpecMarkdown(reparsed.doc)).toBe(formatted);
		});
	}

	for (const tc of contract.invalid) {
		it(`rejects ${tc.file} with ${tc.code}`, () => {
			const raw = readFileSync(path.join(TESTDATA_DIR, tc.file), "utf8");
			const result = parseSpecMarkdown(raw);
			expect(result.ok).toBe(false);
			if (result.ok) return;
			expect(result.error.code).toBe(tc.code);
		});
	}
});

describe("spec id and path helpers", () => {
	it("parses and increments feature and requirement ids", () => {
		expect(parseFeatureId("F-12")).toBe(12);
		expect(parseFeatureId("F-0")).toBeNull();
		expect(parseFeatureId("F-01")).toBeNull();
		expect(parseFeatureId("R-1")).toBeNull();

		expect(parseRequirementId("R-7")).toBe(7);
		expect(parseRequirementId("R-0")).toBeNull();

		expect(nextFeatureId(12)).toBe("F-13");
		expect(nextFeatureId(0)).toBe("F-1");
		expect(nextRequirementId(3)).toBe("R-4");
		expect(nextRequirementId(-2)).toBe("R-1");
	});

	it("validates canonical feature spec paths", () => {
		expect(slugifySpecName("CSV Export!")).toBe("csv-export");
		expect(slugifySpecName("   ")).toBe("feature");
		expect(featureFilePath("reports", "csv-export")).toBe("specs/features/reports/csv-export.md");

		expect(validateFeaturePath("specs/features/reports/csv-export.md")).toEqual({
			ok: true,
			area: "reports",
			slug: "csv-export",
		});

		for (const bad of [
			"",
			"/specs/features/reports/csv-export.md",
			"specs/features/../reports/csv-export.md",
			"docs/features/reports/csv-export.md",
			"specs/features/Reports/csv-export.md",
			"specs/features/reports/csv-export.txt",
		]) {
			const res = validateFeaturePath(bad);
			expect(res.ok).toBe(false);
			if (!res.ok) expect(res.error.code).toBe("SPEC_PATH_INVALID");
		}
	});
});
