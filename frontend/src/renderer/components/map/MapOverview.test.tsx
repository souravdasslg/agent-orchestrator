import { render, screen } from "@testing-library/react";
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

	it("renders 2.5D holo view and flattens to 2D on click", async () => {
		const user = userEvent.setup();
		const onFlatten = vi.fn();
		render(<MapHolo overview={sampleOverview} selectedGroupId="internal/service" onSelectGroup={vi.fn()} onFlatten={onFlatten} />);
		await user.click(screen.getByTestId("map-holo-flatten"));
		expect(onFlatten).toHaveBeenCalledTimes(1);
	});
});
