// @vitest-environment node
import { describe, expect, it } from "vitest";
import { computeDagLayout, computeRunGraphLayout } from "./run-graph-layout";

describe("run-graph dagre layout", () => {
	it("places dependent steps left-to-right and parallel siblings in the same column", () => {
		const layout = computeRunGraphLayout([
			{ id: "step-1", needs: [] },
			{ id: "step-2", needs: ["step-1"] },
			{ id: "step-3", needs: ["step-1"] },
			{ id: "step-4", needs: ["step-2"] },
			{ id: "step-5", needs: ["step-3", "step-4"] },
			{ id: "step-6", needs: ["step-5"] },
		]);

		expect(layout.nodes).toHaveLength(6);
		expect(layout.edges).toHaveLength(6);

		const byId = new Map(layout.nodes.map((n) => [n.id, n]));
		const s1 = byId.get("step-1")!;
		const s2 = byId.get("step-2")!;
		const s3 = byId.get("step-3")!;
		const s4 = byId.get("step-4")!;
		const s5 = byId.get("step-5")!;
		const s6 = byId.get("step-6")!;

		expect(s1.x).toBeLessThan(s2.x);
		expect(s1.x).toBeLessThan(s3.x);
		expect(s2.y).not.toBe(s3.y);
		expect(s2.x).toBeLessThan(s4.x);
		expect(s3.x).toBeLessThan(s5.x);
		expect(s4.x).toBeLessThan(s5.x);
		expect(s5.x).toBeLessThan(s6.x);

		// No two nodes overlap.
		for (let i = 0; i < layout.nodes.length; i += 1) {
			for (let j = i + 1; j < layout.nodes.length; j += 1) {
				const a = layout.nodes[i]!;
				const b = layout.nodes[j]!;
				const overlaps =
					a.x < b.x + b.width &&
					a.x + a.width > b.x &&
					a.y < b.y + b.height &&
					a.y + a.height > b.y;
				expect(overlaps).toBe(false);
			}
		}

		for (const edge of layout.edges) {
			expect(edge.path.startsWith("M")).toBe(true);
			expect(edge.path).toContain("C");
		}
	});

	it("handles empty inputs and ignores unknown edge endpoints cleanly", () => {
		expect(computeDagLayout([], [])).toEqual({ width: 48, height: 72, nodes: [], edges: [] });

		const single = computeDagLayout([{ id: "only" }], [{ from: "missing", to: "only" }, { from: "only", to: "only" }]);
		expect(single.nodes).toHaveLength(1);
		expect(single.edges).toHaveLength(0);
	});
});
