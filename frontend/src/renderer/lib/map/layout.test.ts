// @vitest-environment node
import { describe, expect, it } from "vitest";
import { computeHoloLayout, computeOverviewLayout, formatLineCount } from "./layout";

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
});
