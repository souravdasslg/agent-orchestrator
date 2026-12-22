import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CodemapOverview } from "../../lib/map/map-client";
import { MapHolo } from "./MapHolo";
import { MapInspector } from "./MapInspector";
import { MapOverview } from "./MapOverview";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (k: string, opts?: Record<string, unknown>) => (opts ? `${k}:${JSON.stringify(opts)}` : k) }),
}));

const sampleOverview: CodemapOverview = {
	projectId: "ao",
	projectName: "agent-orchestrator",
	checkout: "/tmp/ao",
	branch: "main",
	commit: "6334af5",
	status: "ready",
	builtAt: new Date().toISOString(),
	goPackages: 291,
	tsFiles: 1567,
	goImports: 1574,
	totalImports: 1574,
	languageCounts: [],
	routesCount: 672,
	tablesCount: 97,
	groupedByFolder: false,
	layers: [
		{ id: "entry", name: "Entry points", color: "#62cf9c", order: 2 },
		{ id: "services", name: "Services", color: "#f08cb0", order: 3 },
	],
	groups: [
		{ id: "internal/httpd", label: "httpd", layer: "entry", lines: 41828, files: 80, packages: 6, ruleGlob: "internal/httpd/**", ruleOrigin: "default" },
		{ id: "internal/service", label: "service", layer: "services", lines: 118979, files: 307, packages: 38, ruleGlob: "internal/service/**", ruleOrigin: "default" },
	],
	rollups: [
		{ scope: "group", fromId: "internal/service", toId: "internal/httpd", kind: "import", count: 24, upward: true },
	],
	layerRollups: [],
	outside: [{ id: "outside:sqlite", name: "SQLite", detail: "modernc.org/sqlite", fromGroups: ["internal/service"] }],
	unreadFolders: [],
	rules: [],
};

describe("MapOverview, MapInspector, and MapHolo", () => {
	it("renders overview blocks, inspector upward warning, and layer change menu", async () => {
		const user = userEvent.setup();
		const onSelect = vi.fn();
		const onOpen = vi.fn();
		const onChangeLayer = vi.fn();

		render(
			<>
				<MapOverview overview={sampleOverview} selectedGroupId="internal/service" onSelectGroup={onSelect} onOpenGroup={onOpen} />
				<MapInspector
					overview={sampleOverview}
					selectedGroupId="internal/service"
					onChangeLayer={onChangeLayer}
					onOpenPackages={onOpen}
					onOpenFile={vi.fn()}
				/>
			</>,
		);

		expect(screen.getByTestId("map-group-internal/service")).toBeTruthy();
		expect(screen.getByTestId("map-upward-warning")).toBeTruthy();

		await user.click(screen.getByTestId("map-change-layer-btn"));
		await user.click(screen.getByTestId("map-layer-option-entry"));
		expect(onChangeLayer).toHaveBeenCalledWith("internal/service", "internal/service/**", "entry");
	});

	it("opens monorepo group dirPath in editor when populated", async () => {
		const user = userEvent.setup();
		const onOpenFile = vi.fn();
		const monoOverview: CodemapOverview = {
			...sampleOverview,
			groups: [
				{
					...sampleOverview.groups![1]!,
					dirPath: "backend/internal/service",
				},
			],
		};
		render(
			<MapInspector
				overview={monoOverview}
				selectedGroupId="internal/service"
				onChangeLayer={vi.fn()}
				onOpenPackages={vi.fn()}
				onOpenFile={onOpenFile}
			/>,
		);
		await user.click(screen.getByTestId("map-open-editor-btn"));
		expect(onOpenFile).toHaveBeenCalledWith("backend/internal/service");
	});

	it("renders 2.5D holo view with plates and nodes and flattens to 2D on click", async () => {
		const user = userEvent.setup();
		const onFlatten = vi.fn();
		const { container } = render(
			<MapHolo overview={sampleOverview} selectedGroupId="internal/service" onSelectGroup={vi.fn()} onFlatten={onFlatten} />,
		);
		expect(screen.getByTestId("map-holo-canvas")).toBeTruthy();
		expect(container.querySelectorAll("svg path").length).toBeGreaterThanOrEqual(2);
		expect(container.querySelectorAll("svg ellipse")).toHaveLength(2);
		await user.click(screen.getByTestId("map-holo-flatten"));
		expect(onFlatten).toHaveBeenCalledTimes(1);
	});

	it("closes the inspector layer menu on Escape and preserves custom user rule globs", async () => {
		const user = userEvent.setup();
		const onChangeLayer = vi.fn();
		const customOverview: CodemapOverview = {
			...sampleOverview,
			groups: [
				{
					...sampleOverview.groups[1]!,
					ruleGlob: "custom/service-pattern/**",
					ruleOrigin: "user",
				},
			],
		};
		render(
			<MapInspector
				overview={customOverview}
				selectedGroupId="internal/service"
				onChangeLayer={onChangeLayer}
				onOpenPackages={vi.fn()}
				onOpenFile={vi.fn()}
			/>,
		);
		await user.click(screen.getByTestId("map-change-layer-btn"));
		expect(screen.getByTestId("map-layer-menu")).toBeTruthy();
		await user.keyboard("{Escape}");
		expect(screen.queryByTestId("map-layer-menu")).toBeNull();

		await user.click(screen.getByTestId("map-change-layer-btn"));
		await user.click(screen.getByTestId("map-layer-option-entry"));
		expect(onChangeLayer).toHaveBeenCalledWith("internal/service", "custom/service-pattern/**", "entry");
	});

	it("scopes map light theme overrides to html[data-theme='light'] so dark mode never gets light tokens", () => {
		const css = readFileSync(resolve(import.meta.dirname, "map.css"), "utf8");
		expect(css).not.toContain("html:not(.dark)");
		expect(css).toContain('html[data-theme="light"] .map-root');
		for (const token of [
			"--map-bg-canvas",
			"--map-bg-chrome",
			"--map-border-card",
			"--map-border-unread",
			"--map-bg-unread-hatch",
			"--map-changed-border",
			"--map-bg-scrim",
		]) {
			expect(css).toContain(token);
		}
	});

	it("supports free mouse-drag panning, wheel panning, and ctrl+wheel zoom with reset", () => {
		render(<MapOverview overview={sampleOverview} selectedGroupId="internal/service" onSelectGroup={vi.fn()} onOpenGroup={vi.fn()} />);
		const canvas = screen.getByTestId("map-overview-canvas");
		const panLayer = screen.getByTestId("map-pan-layer");
		expect(panLayer.getAttribute("data-pan-x")).toBe("0");
		expect(panLayer.getAttribute("data-pan-y")).toBe("0");
		expect(panLayer.getAttribute("data-zoom")).toBe("1");

		// Drag pan by (+120, +60)
		fireEvent.pointerDown(canvas, { clientX: 200, clientY: 200, button: 0, pointerId: 1 });
		fireEvent.pointerMove(canvas, { clientX: 320, clientY: 260, pointerId: 1 });
		fireEvent.pointerUp(canvas, { clientX: 320, clientY: 260, pointerId: 1 });
		expect(Number(panLayer.getAttribute("data-pan-x"))).toBe(120);
		expect(Number(panLayer.getAttribute("data-pan-y"))).toBe(60);

		// Trackpad/wheel pan
		fireEvent.wheel(canvas, { deltaX: 40, deltaY: 30 });
		expect(Number(panLayer.getAttribute("data-pan-x"))).toBe(80);
		expect(Number(panLayer.getAttribute("data-pan-y"))).toBe(30);

		// Ctrl+wheel zoom in
		fireEvent.wheel(canvas, { deltaY: -100, ctrlKey: true, clientX: 400, clientY: 300 });
		expect(Number(panLayer.getAttribute("data-zoom"))).toBeGreaterThan(1);

		// Fit/reset returns to default origin and scale
		fireEvent.click(screen.getByTestId("map-zoom-reset"));
		expect(panLayer.getAttribute("data-pan-x")).toBe("0");
		expect(panLayer.getAttribute("data-pan-y")).toBe("0");
		expect(panLayer.getAttribute("data-zoom")).toBe("1");
	});

	it("renders actual project language counts in the status bar instead of 0 Go / 0 TS on non-Go/TS repos", () => {
		const nonGoOverview: CodemapOverview = {
			...sampleOverview,
			goPackages: 0,
			tsFiles: 0,
			goImports: 0,
			totalImports: 42,
			languageCounts: [{ language: "swift", files: 38, packages: 4, imports: 42 }],
			layers: [{ id: "core", name: "Core", color: "#c9ced6", order: 6 }],
			groups: [{ id: "Sources/LanternCore", label: "LanternCore", layer: "core", lines: 4200, files: 38, packages: 4, ruleGlob: "**/core/**", ruleOrigin: "default" }],
			rollups: [],
			outside: [],
		} as CodemapOverview;
		render(<MapOverview overview={nonGoOverview} selectedGroupId="Sources/LanternCore" onSelectGroup={vi.fn()} onOpenGroup={vi.fn()} />);
		const status = screen.getByTestId("map-status-bar");
		expect(status.textContent).not.toContain("map.overview.goPackages");
		expect(status.textContent).not.toContain("map.overview.tsFiles");
		expect(status.textContent).toContain("38");
		expect(status.textContent).toContain("Swift");
		expect(status.textContent).toContain("42");
	});
});
