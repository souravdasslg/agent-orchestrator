// @vitest-environment node
import { describe, expect, it } from "vitest";
import { flowLaneGeometry, parseSpecFlow } from "./spec-flow";
import { mapColumns } from "./spec-map";
import { randomFlow, randomSpec, seededRandom, viewOf } from "./spec-random.testkit";
import { linksForFeature, searchSpecs, tokenizeSpecText, type SpecFeatureView } from "./spec-view";

const letters = (s: string) => [...s.replace(/[^\p{L}\p{N}]/gu, "")].sort().join("");

function randomProject(seed: number): Map<string, SpecFeatureView> {
	const r = seededRandom(seed);
	const views = new Map<string, SpecFeatureView>();
	for (let i = r.int(8) + 1; i > 0; i -= 1) {
		const view = viewOf(randomSpec(r, `F-${i}`), `area-${r.int(5)}`);
		views.set(view.id, view);
	}
	return views;
}

describe("random specs", () => {
	it("never loses or repeats a rule or a word of one", () => {
		for (let seed = 1; seed <= 400; seed += 1) {
			const views = randomProject(seed);
			for (const view of views.values()) {
				const shown = view.parts.flatMap((p) => p.rules.map((r) => r.id)).sort();
				expect(shown, `seed ${seed}`).toEqual(view.entry.requirements.map((r) => r.id).sort());
				expect(new Set(view.parts.map((p) => p.id)).size, `seed ${seed}`).toBe(view.parts.length);
				const texts = new Map(view.entry.requirements.map((r) => [r.id, r.text]));
				for (const rule of view.rules) {
					expect(rule.title, `seed ${seed} ${rule.id}`).toBeTruthy();
					const kept = `${rule.body} ${rule.gap} ${rule.gapKind} ${rule.testNote} ${rule.files.map((f) => f.path).join(" ")}`;
					const words = texts.get(rule.id)!.replace(/Known gaps?|Code-only/g, " ").match(/[\p{L}\p{N}]+/gu) ?? [];
					expect(words.filter((word) => !kept.includes(word)), `seed ${seed} ${rule.id}`).toEqual([]);
					const tokens = tokenizeSpecText(rule.body, view, views);
					const plain = tokens.map((t) => (t.kind === "link" ? `${t.featureId}${t.ruleId ?? ""}` : t.text)).join("");
					if (!tokens.some((t) => t.kind === "link" && t.featureId === view.id)) expect(letters(plain), `seed ${seed} ${rule.id}`).toBe(letters(rule.body));
				}
				for (const link of linksForFeature(view.id, views)) {
					const back = linksForFeature(link.featureId, views).find((l) => l.featureId === view.id);
					expect(back?.in.length, `seed ${seed}`).toBe(link.out.length);
				}
			}
			const placed = mapColumns([...views.values()]).flatMap((c) => c.areas.flatMap((a) => a.views.map((v) => v.id)));
			expect(placed.sort(), `seed ${seed}`).toEqual([...views.keys()].sort());
			searchSpecs([...views.values()], seededRandom(seed).pick(["(", "\\", "gap", "日", " "]));
		}
	});

	it("draws or declines any flow, without stacking steps", () => {
		let drawn = 0;
		for (let seed = 1; seed <= 3000; seed += 1) {
			const r = seededRandom(seed);
			const flow = parseSpecFlow(randomFlow(r));
			if (!flow) continue;
			drawn += 1;
			for (const lane of flow.lanes) {
				const shape = flowLaneGeometry(lane, r.int(2400));
				expect(new Set(lane.nodes.map((n) => `${n.col} ${n.row}`)).size, `seed ${seed}`).toBe(lane.nodes.length);
				expect(shape.paths.every((p) => !/NaN|undefined|Infinity/.test(p.d)), `seed ${seed}`).toBe(true);
				expect([...shape.boxes.values()].every((b) => b.x >= 0 && b.y >= 0 && b.x + b.w <= shape.width + 0.01 && b.y + b.h <= shape.height), `seed ${seed}`).toBe(true);
			}
		}
		expect(drawn).toBeGreaterThan(1500);
	});
});
