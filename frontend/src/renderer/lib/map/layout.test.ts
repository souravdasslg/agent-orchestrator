// @vitest-environment node
import { describe, expect, it } from "vitest";
import { computeHoloLayout, computeOverviewLayout, formatLineCount, selectDefaultGroup } from "./layout";

const sampleLayers = [
	{ id: "renderer", name: "Renderer", color: "#5cc8e8", order: 0 },
	{ id: "entry", name: "Entry points", color: "#62cf9c", order: 2 },
	{ id: "services", name: "Services", color: "#f08cb0", order: 3 },
	{ id: "core", name: "Core", color: "#c9ced6", order: 6 },
];

const sampleGroups = [
	{ id: "api", label: "api client", layer: "renderer", lines: 43250, files: 4, packages: 1, ruleGlob: "api/**", ruleOrigin: "default" },
	{ id: "internal/httpd", label: "httpd", layer: "entry", lines: 41828, files: 80, packages: 6, ruleGlob: "internal/httpd/**", ruleOrigin: "default" },
	{ id: "internal/service", label: "service", layer: "services", lines: 118979, files: 307, packages: 38, ruleGlob: "internal/service/**", ruleOrigin: "default" },
	{ id: "internal/domain", label: "domain", layer: "core", lines: 11300, files: 40, packages: 1, ruleGlob: "internal/domain/**", ruleOrigin: "default" },
];

const sampleRollups = [
	{ scope: "group", fromId: "internal/service", toId: "internal/httpd", kind: "import", count: 24, upward: true },
	{ scope: "group", fromId: "internal/service", toId: "internal/domain", kind: "import", count: 29, upward: false },
	{ scope: "group", fromId: "api", toId: "internal/httpd", kind: "http", count: 672, upward: false },
];

describe("map layout", () => {
	it("formats line counts compactly", () => {
		expect(formatLineCount(196312)).toBe("196.3k");
		expect(formatLineCount(44000)).toBe("44k");
		expect(formatLineCount(210)).toBe("210");
	});

	it("places layers in order and colors upward rollups red", () => {
		const layout = computeOverviewLayout(sampleLayers, sampleGroups, sampleRollups, "internal/service");
		expect(layout.bands).toHaveLength(4);
		expect(layout.blocks).toHaveLength(4);
		const upward = layout.edges.find((e) => e.rollup.upward);
		expect(upward?.color).toBe("#ff6b6b");
		expect(upward?.highlighted).toBe(true);
		const http = layout.edges.find((e) => e.rollup.kind === "http");
		expect(http?.dashed).toBe(true);
	});

	it("projects 2.5D plates and beams for the selected group", () => {
		const holo = computeHoloLayout(sampleLayers, sampleGroups, sampleRollups, "internal/service", 8);
		expect(holo.plates).toHaveLength(4);
		expect(holo.nodes).toHaveLength(4);
		expect(holo.beams.some((b) => b.color === "#ff6b6b")).toBe(true);
	});

	it("deduplicates and caps SVG rollup edges on large repos without overflowing the stack", () => {
		const manyGroups = Array.from({ length: 450 }, (_, i) => {
			const layer = sampleLayers[i % sampleLayers.length]!.id;
			return {
				id: `mod-${layer}-${i}`,
				label: `mod_${i}`,
				layer,
				lines: 500 + ((i * 37) % 15000),
				files: 10,
				packages: 4,
				ruleGlob: `mod-${layer}-${i}/**`,
				ruleOrigin: "default" as const,
			};
		});
		const top = sampleLayers.flatMap((l) =>
			manyGroups.filter((g) => g.layer === l.id).sort((a, b) => b.lines - a.lines).slice(0, 6),
		);
		const manyRollups = Array.from({ length: 5000 }, (_, i) => {
			const a = top[i % top.length]!;
			const b = top[(i * 7 + 1) % top.length]!;
			return {
				scope: "group",
				fromId: a.id,
				toId: b.id === a.id ? top[(i + 1) % top.length]!.id : b.id,
				kind: "import",
				count: 1 + (i % 25),
				upward: i % 13 === 0,
			};
		});
		const layout = computeOverviewLayout(sampleLayers, manyGroups, manyRollups, top[0]!.id);
		expect(layout.edges.length).toBeGreaterThan(0);
		expect(layout.edges.length).toBeLessThanOrEqual(160);
	});

	it("hides empty layer bands in 2D and 2.5D when groups are present", () => {
		const sevenLayers = [
			{ id: "renderer", name: "Renderer", color: "#5cc8e8", order: 0 },
			{ id: "desktop", name: "Desktop", color: "#a993f5", order: 1 },
			{ id: "entry", name: "Entry points", color: "#62cf9c", order: 2 },
			{ id: "services", name: "Services", color: "#f08cb0", order: 3 },
			{ id: "adapters", name: "Adapters", color: "#d9bb8c", order: 4 },
			{ id: "storage", name: "Storage", color: "#8eabd2", order: 5 },
			{ id: "core", name: "Core", color: "#c9ced6", order: 6 },
		];
		const mobileGroups = [
			{ id: "lib/features", label: "features", layer: "renderer", lines: 8200, files: 34, packages: 5, ruleGlob: "**/features/**", ruleOrigin: "default" as const },
			{ id: "lib/services", label: "services", layer: "services", lines: 3400, files: 12, packages: 2, ruleGlob: "**/services/**", ruleOrigin: "default" as const },
			{ id: "lib/core", label: "core", layer: "core", lines: 1900, files: 9, packages: 2, ruleGlob: "**/core/**", ruleOrigin: "default" as const },
		];
		const ov = computeOverviewLayout(sevenLayers, mobileGroups, [], "lib/features");
		expect(ov.bands.map((b) => b.layer.id)).toEqual(["renderer", "services", "core"]);
		const holo = computeHoloLayout(sevenLayers, mobileGroups, [], "lib/features", 0);
		expect(holo.plates.map((p) => p.layer.id)).toEqual(["renderer", "services", "core"]);
	});

	it("selects the largest visible group as default regardless of repo naming", () => {
		expect(selectDefaultGroup([])).toBeNull();
		expect(
			selectDefaultGroup([
				{ id: "lib/core", label: "core", layer: "core", lines: 1200, files: 5, packages: 1, ruleGlob: "lib/core/**", ruleOrigin: "default" },
				{ id: "lib/features", label: "features", layer: "renderer", lines: 9800, files: 40, packages: 4, ruleGlob: "lib/features/**", ruleOrigin: "default" },
				{ id: "lib/data", label: "data", layer: "storage", lines: 3400, files: 12, packages: 2, ruleGlob: "lib/data/**", ruleOrigin: "default" },
			]),
		).toBe("lib/features");
	});
});
