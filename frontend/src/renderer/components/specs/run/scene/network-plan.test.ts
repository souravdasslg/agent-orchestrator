import { describe, expect, it } from "vitest";
import { cellShape } from "./cells";
import { NetworkPlan } from "./network-plan";

const paths = Array.from({ length: 200 }, (_, i) => `src/part${i % 9}/file${i}.ts`);
const grow = () => {
	const plan = new NetworkPlan();
	for (const path of paths) plan.add(path);
	return plan.neurons;
};

describe("NetworkPlan", () => {
	it("gives the same network for the same files", () => {
		expect(grow()).toEqual(grow());
	});

	it("joins every neuron to one that was there before it, inside the ball", () => {
		for (const [i, neuron] of grow().entries()) {
			if (i > 0) expect(neuron.joins.length).toBeGreaterThan(0);
			for (const join of neuron.joins) expect(join).toBeLessThan(i);
			expect(Math.hypot(...neuron.at)).toBeLessThan(1.7);
		}
	});
});

describe("cellShape", () => {
	it("makes a closed surface with its roots on it", () => {
		const { geometry, roots } = cellShape(0.53, 7);
		const at = geometry.getAttribute("position");
		const index = geometry.getIndex()!;
		const edges = new Set<string>();
		for (let i = 0; i < index.count; i += 3) {
			const t = [index.getX(i), index.getX(i + 1), index.getX(i + 2)] as const;
			for (const [a, b] of [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]]) edges.add(`${a}-${b}`);
		}
		const open = [...edges].filter((e) => !edges.has(e.split("-").reverse().join("-")));
		expect(open).toEqual([]);
		expect(roots.length).toBeGreaterThan(3);
		for (const root of roots) {
			let least = 9;
			for (let i = 0; i < at.count; i += 1) least = Math.min(least, Math.hypot(at.getX(i) - root.at.x, at.getY(i) - root.at.y, at.getZ(i) - root.at.z));
			expect(least).toBeLessThan(root.radius * 1.6);
		}
	});
});
