// Fork addition (Specs): builds spec views for tests, by hand or from a seed, so a failing seed can be replayed.
import { parseSpecMarkdown } from "./spec-parse";
import { buildFeatureView, type SpecFeatureView } from "./spec-view";

export function viewOf(markdown: string, area = "a"): SpecFeatureView {
	const parsed = parseSpecMarkdown(markdown);
	if (!parsed.ok) throw parsed.error;
	const { id, title, status, requirements } = parsed.doc;
	const path = `specs/features/${area}/${id}.md`;
	return buildFeatureView({ featureId: id, path, area, slug: id, title, status, needs: [], replaces: [], requirements, fileHash: "", version: 1, updatedAt: "" }, parsed.doc);
}

export function seededRandom(seed: number) {
	let a = seed >>> 0;
	const next = () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const int = (max: number) => Math.floor(next() * max);
	return { chance: (p: number) => next() < p, int, pick: <T>(list: readonly T[]) => list[int(list.length)]! };
}

type Random = ReturnType<typeof seededRandom>;

const WORDS = [
	"bottle", "a", "Export", "the", "report", "Known gap", "Known gaps (iOS):", "Code-only", "Code-only.", "gap:", "()", "(R-1)", "F-1", "F-2 R-1", "F-999", "R-3", "D-4",
	"`lib/a.dart`", "`lib/a.dart`,", "`test/a_test.dart`", "`created at`", "`", "``", "**bold**", "[link](x)", "<img src=x onerror=alert(1)>", "</div>", "{{count}}", "$t(x)",
	"👩‍👩‍👧‍👦", "日本語の長い文章", "مرحبا بالعالم", "e\u0301", "\u200b", "—", "...", ":", ";", "\"", "'", "\\", "|", "-->", "1.", "#", "%%", "NaN", "null", "Straßenbahnhaltestellenhäuschen".repeat(4),
];
const words = (r: Random, max: number) => Array.from({ length: r.int(max) + 1 }, () => r.pick(WORDS)).join(" ");

export function randomFlow(r: Random): string {
	const count = r.int(25) + 1;
	const label = () => words(r, 4).replace(/["\n]/g, "");
	const lines = Array.from({ length: count }, (_, i) => `n${i}["${label()}${r.chance(0.6) ? ` (R-${r.int(9) + 1}, R-${r.int(9) + 1})` : ""}"]${r.chance(0.1) ? ":::problem" : ""}`);
	for (let i = r.int(count * 2); i > 0; i -= 1) {
		const node = () => `n${r.int(count)}`;
		lines.push(`${node()} ${r.pick(["-->", "-.->", "-->|note|", "-. note .->", "==>"])} ${node()}${r.chance(0.2) ? ` & ${node()}` : ""}`);
	}
	if (r.chance(0.4)) lines.unshift(`subgraph lane["${label()}"]`), lines.push("end");
	if (r.chance(0.15)) lines.splice(r.int(lines.length), 0, r.pick(["o--o", "end", "subgraph", "a -->", "click n0 x", "n0[", "--> n1", "((", words(r, 5)]));
	return `\`\`\`mermaid\nflowchart LR\n${lines.join("\n")}\n\`\`\``;
}

export function randomSpec(r: Random, id: string): string {
	const rules = Array.from({ length: r.chance(0.1) ? 0 : r.int(r.chance(0.1) ? 150 : 14) + 1 }, (_, i) => `- R-${i + 1} x ${words(r, r.chance(0.2) ? 120 : 14)}`);
	const section = (heading: string, body: string, p: number) => (r.chance(p) ? `\n## ${heading}\n${body}\n` : "");
	const outline = Array.from({ length: r.int(12) }, () => `${" ".repeat(r.int(4) * 2)}- ${r.chance(0.7) ? `R-${r.int(18) + 1} ` : ""}${words(r, 6)}`).join("\n");
	return `---\nid: ${id}\ntitle: ${JSON.stringify(`T ${words(r, 8)}`)}\nstatus: ${r.pick(["idea", "planned", "building", "shipped", "changed", "retired"])}\nowner: pm\n---\n## Why\nx ${words(r, 40)}\n${section("Summary", words(r, 40), 0.5)}\n## Requirements\n${rules.join("\n")}\n${section("Outline", outline, 0.7)}${section("Flow", randomFlow(r), 0.7)}${section("Scope", words(r, 60), 0.4)}${section("Zz Other", words(r, 60), 0.3)}`;
}
