// @vitest-environment node
import { describe, expect, it } from "vitest";
import { viewOf } from "./spec-random.testkit";
import { deriveRuleTitle, linksForFeature, searchSpecs, splitRuleText, tokenizeSpecText, type SpecFeatureView } from "./spec-view";

function view(id: string, title: string, body: string): SpecFeatureView {
	return viewOf(`---\nid: ${id}\ntitle: ${title}\nstatus: building\nowner: pm\n---\n${body}`);
}

describe("splitRuleText", () => {
	it("separates the text, the gap, the test note and the files", () => {
		expect(splitRuleText("Lists bottles. Known gap, PRIVACY: names leak. Code-only: needs a device. `lib/a.dart`, `test/a_test.dart`")).toEqual({
			body: "Lists bottles.",
			gap: "names leak.",
			gapKind: "PRIVACY",
			testNote: "needs a device.",
			files: [
				{ path: "lib/a.dart", test: false },
				{ path: "test/a_test.dart", test: true },
			],
		});
	});

	it("leaves code that is not a file in the text", () => {
		const parts = splitRuleText("The list is sorted by `created at`");
		expect(parts.body).toBe("The list is sorted by `created at`");
		expect(parts.files).toEqual([]);
	});

	it("does not mistake a source file named test_* for a test", () => {
		expect(splitRuleText("Shows results. `lib/test_result_screen.dart`").files).toEqual([{ path: "lib/test_result_screen.dart", test: false }]);
	});
});

describe("deriveRuleTitle", () => {
	it("falls back to the id when a rule holds only files", () => {
		expect(deriveRuleTitle(splitRuleText("`a/b.ts`"), "R-3")).toBe("R-3");
	});

	it("shortens one endless word", () => {
		const title = deriveRuleTitle(splitRuleText("x".repeat(400)), "R-1");
		expect(title.endsWith("…")).toBe(true);
		expect(title.length).toBeLessThanOrEqual(65);
	});
});

describe("buildFeatureView", () => {
	it("shows every rule exactly once, whatever the outline says", () => {
		const v = view("F-1", "One", "## Requirements\n- R-1 a\n- R-2 b\n- R-3 c\n\n## Outline\n- First\n  - R-1 Named\n- Second\n  - R-1 Again\n  - R-99 Missing\n  - R-2\n");
		expect(v.parts.map((p) => [p.name, p.rules.map((r) => r.id)])).toEqual([
			["First", ["R-1"]],
			["Second", ["R-2"]],
			[null, ["R-3"]],
		]);
	});

	it("keeps sections it does not know and flows it cannot draw", () => {
		const v = view("F-1", "One", "## Requirements\n- R-1 a\n\n## Flow\n```mermaid\nsequenceDiagram\n  A->>B: hi\n```\n\n## Rollout\nSlowly.\n");
		expect(v.flow).toBeNull();
		expect(v.flowSource).toContain("sequenceDiagram");
		expect(v.folds).toEqual([expect.objectContaining({ heading: "Rollout" })]);
	});
});

describe("references", () => {
	const a = view("F-1", "Bottle", "## Requirements\n- R-1 Feeds F-2 R-1 and F-9 R-1, see R-2\n- R-2 Second rule\n");
	const b = view("F-2", "Hydration", "## Requirements\n- R-1 Water becomes entries\n");
	const views = new Map([a, b].map((v) => [v.id, v]));

	it("shows names for known numbers and leaves unknown ones as written", () => {
		const tokens = tokenizeSpecText(a.rules[0]!.body, a, views);
		expect(tokens.map((t) => (t.kind === "link" ? `[${t.label}]` : t.text)).join("")).toBe("Feeds [Hydration › Water becomes entries] and F-9 R-1, see [Second rule]");
	});

	it("links both ways and finds rules by text", () => {
		expect(linksForFeature("F-2", views)).toEqual([expect.objectContaining({ featureId: "F-1", in: [a.rules[0]], out: [] })]);
		expect([...searchSpecs([a, b], "water")]).toEqual([["F-2", [b.rules[0]]]]);
	});
});
