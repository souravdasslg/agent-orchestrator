// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { viewOf } from "./spec-random.testkit";
import { firstSentence, linksForFeature, readingTime, searchSpecs, shortLabel, splitRuleText, tokenizeSpecText, type SpecFeatureView } from "./spec-view";

function view(id: string, title: string, body: string): SpecFeatureView {
	return viewOf(`---\nid: ${id}\ntitle: ${title}\nstatus: building\nowner: pm\n---\n${body}`);
}

describe("splitRuleText", () => {
	it("separates the text, the gap, the test note and the files", () => {
		expect(splitRuleText("Lists bottles. Known gap, PRIVACY: names leak. Code-only: needs a device. `lib/a.dart`, `test/a_test.dart`")).toEqual({
			body: "Lists bottles.",
			exceptions: [],
			gap: "names leak.",
			gapKind: "PRIVACY",
			testNote: "needs a device.",
			files: [
				{ path: "lib/a.dart", test: false },
				{ path: "test/a_test.dart", test: true },
			],
		});
	});

	it("lists the exceptions under a rule", () => {
		const parts = splitRuleText("Moves the end too.\n- When cancelled: sends nothing\n- Not on Sundays\nKnown gap: no undo\n`lib/a.dart`");
		expect(parts).toMatchObject({
			body: "Moves the end too.",
			exceptions: [
				{ when: "When cancelled", then: "sends nothing" },
				{ when: "", then: "Not on Sundays" },
			],
			gap: "no undo",
			files: [{ path: "lib/a.dart" }],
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

describe("the short version", () => {
	const file = path.resolve(import.meta.dirname, "../../../../../backend/internal/specs/testdata/short.json");
	const samples = JSON.parse(readFileSync(file, "utf8")) as Array<{
		name: string;
		content: string;
		summary: string;
		parts: Array<{ heading: string; rules: Array<{ id: string; text: string }> }>;
	}>;

	it.each(samples)("reads the same as in the daemon: $name", ({ content, summary, parts }) => {
		const v = viewOf(content);
		const plain = (text: string) => text.replace(/\.$/, "");
		expect(v.summary).toBe(summary);
		expect(v.parts.map((p) => ({ heading: [p.name, p.caption].filter(Boolean).join(": "), rules: p.rules.map((r) => ({ id: r.id, text: plain(r.title) })) }))).toEqual(
			parts.map((p) => ({ heading: p.heading, rules: p.rules.map((r) => ({ id: r.id, text: plain(r.text).replace(/^./, (c) => c.toUpperCase()) })) })),
		);
	});

	it("shortens only the names of links", () => {
		const sentence = "Reminders are sent every two hours while the window is open, on the phone and on the watch";
		expect(firstSentence(`${sentence}. More.`)).toBe(sentence);
		expect(shortLabel(sentence)).toBe("Reminders are sent every two hours while the window is open, on…");
	});

	it("takes longer to read with more detail", () => {
		const v = viewOf(samples[0]!.content);
		const [short, normal, full] = (["short", "normal", "full"] as const).map((d) => readingTime(v, d));
		expect(short).toBeLessThan(normal!);
		expect(normal).toBeLessThan(full!);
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
