// @vitest-environment node
import { describe, expect, it } from "vitest";
import { flowLaneGeometry, parseSpecFlow } from "./spec-flow";

const flow = (lines: string) => parseSpecFlow(`\`\`\`mermaid\nflowchart LR\n${lines}\n\`\`\``);

describe("parseSpecFlow", () => {
	it("reads lanes, rules, problem branches and options", () => {
		const parsed = flow(`subgraph Pairing
a["Intro (R-3)"] --> b["Connect (R-8, R-14)"]
b -.->|no signal| c["Failed"]
end
subgraph daily["Every day"]
s["Settings"] --> x["Find"] & y["Help"]
end`)!;
		expect(parsed.lanes.map((l) => l.name)).toEqual(["Pairing", "Every day"]);
		const [pairing, daily] = parsed.lanes;
		expect(pairing!.nodes.map((n) => [n.label, n.rules, n.problem, n.col, n.row])).toEqual([
			["Intro", ["R-3"], false, 0, 0],
			["Connect", ["R-8", "R-14"], false, 1, 0],
			["Failed", [], true, 1, 1],
		]);
		expect(pairing!.nodes[2]!.note).toBe("no signal");
		expect(daily!.edges.map((e) => e.kind)).toEqual(["fan", "fan"]);
	});

	it.each([
		["another diagram type", "```mermaid\nsequenceDiagram\n  A->>B: hi\n```"],
		["a line between lanes", "flowchart LR\nsubgraph A\na\nend\nsubgraph B\nb\nend\na --> b"],
		["syntax it does not know", "flowchart LR\na o--o b"],
		["an unclosed label", 'flowchart LR\na["open --> b'],
		["nothing at all", ""],
	])("leaves %s to the generic renderer", (_name, body) => {
		expect(parseSpecFlow(body)).toBeNull();
	});
});

describe("flowLaneGeometry", () => {
	const awkward = `n0 --> n1 --> n2 --> n3 --> n4 --> n5 --> n6 --> n7 --> n8 --> n9 --> n10
n10 --> n3
n1 --> n4
n2 -.-> p1 --> p2
n2 -.-> p3
n2 -.-> p4 --> n6`;

	it.each([0, 300, 1040, 3000])("never stacks two steps on each other at %ipx", (width) => {
		const lane = flow(awkward)!.lanes[0]!;
		const shape = flowLaneGeometry(lane, width);
		const boxes = [...shape.boxes.values()];
		expect(boxes).toHaveLength(15);
		for (const a of boxes) {
			expect(a.x + a.w).toBeLessThanOrEqual(shape.width + 0.01);
			expect(a.y + a.h).toBeLessThanOrEqual(shape.height);
			for (const b of boxes) {
				if (a === b) continue;
				expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
			}
		}
	});
});
