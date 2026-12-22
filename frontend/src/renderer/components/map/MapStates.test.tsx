import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { codemapClient, type CodemapOverview } from "../../lib/map/map-client";
import { MapOverview } from "./MapOverview";
import { MapShell } from "./MapShell";
import { MapBuildingState } from "./MapStates";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (k: string, opts?: Record<string, unknown>) => (opts ? `${k}:${JSON.stringify(opts)}` : k) }),
}));

const baseOverview: CodemapOverview = {
	projectId: "ao",
	projectName: "agent-orchestrator",
	checkout: "/tmp/ao",
	branch: "main",
	commit: "6334af5",
	status: "refreshing",
	builtAt: new Date().toISOString(),
	goPackages: 291,
	tsFiles: 1567,
	goImports: 1574,
	totalImports: 1574,
	languageCounts: [],
	routesCount: 672,
	tablesCount: 97,
	groupedByFolder: true,
	layers: [{ id: "services", name: "Services", color: "#f08cb0", order: 3 }],
	groups: [
		{
			id: "internal/service",
			label: "service",
			layer: "services",
			lines: 118979,
			files: 307,
			packages: 38,
			ruleGlob: "internal/service/**",
			ruleOrigin: "default",
			refreshing: true,
			changedFiles: 3,
		},
	],
	rollups: [],
	layerRollups: [],
	outside: [],
	unreadFolders: [{ path: ".github/scripts", language: "Python", files: 12, lines: 420 }],
	rules: [],
};

describe("MapStates", () => {
	it("renders first-build progress card", () => {
		render(
			<MapBuildingState
				projectName="agent-orchestrator"
				liveEvent={{ kind: "progress", projectId: "ao", phase: "ts", done: 1104, total: 1567 }}
			/>,
		);
		expect(screen.getByTestId("map-state-building")).toBeTruthy();
		expect(screen.getByText(/1104/)).toBeTruthy();
	});

	it("renders refreshing pill, unread hatched folder, and grouped-by-folder banner on Overview", () => {
		render(
			<MapOverview
				overview={baseOverview}
				selectedGroupId="internal/service"
				onSelectGroup={vi.fn()}
				onOpenGroup={vi.fn()}
			/>,
		);
		expect(screen.getByTestId("map-state-refreshing")).toBeTruthy();
		const unread = screen.getByTestId("map-state-unread");
		expect(unread).toBeTruthy();
		// Unread folders sit inside a canvas layer band below the active layers, not floating bottom-right.
		expect(unread.className).toContain("map-band");
		expect(screen.getByTestId("map-pan-layer").contains(unread)).toBe(true);
		expect(screen.getByTestId("map-state-grouped")).toBeTruthy();
		expect(screen.getByText(".github/scripts")).toBeTruthy();
	});

	it("renders explicit error view with Retry and Rebuild instead of MapBuildingState when overview fails", async () => {
		const overviewSpy = vi.spyOn(codemapClient, "overview").mockRejectedValueOnce(new Error("codemap build failed"));
		const eventsSpy = vi.spyOn(codemapClient, "subscribeEvents").mockReturnValue(() => undefined);
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		try {
			render(
				<QueryClientProvider client={qc}>
					<MapShell projectId="ao" mode="window" />
				</QueryClientProvider>,
			);
			await waitFor(() => expect(screen.getByTestId("map-state-error")).toBeTruthy());
			expect(screen.getByText("codemap build failed")).toBeTruthy();
			expect(screen.getByTestId("map-error-retry")).toBeTruthy();
			expect(screen.getByTestId("map-error-rebuild")).toBeTruthy();
			expect(screen.queryByTestId("map-state-building")).toBeNull();
		} finally {
			overviewSpy.mockRestore();
			eventsSpy.mockRestore();
		}
	});
});
