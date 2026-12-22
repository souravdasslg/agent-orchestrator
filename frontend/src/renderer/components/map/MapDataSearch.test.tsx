import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CodemapDataView, CodemapOverview } from "../../lib/map/map-client";
import { isMacPlatform } from "../../lib/platform";
import { useUiStore } from "../../stores/ui-store";
import { MapData } from "./MapData";
import { MapSearch } from "./MapSearch";
import { MapShell } from "./MapShell";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (k: string, opts?: Record<string, unknown>) => (opts ? `${k}:${JSON.stringify(opts)}` : k) }),
}));

vi.mock("../../lib/map/map-hooks", () => ({
	useCodemapOverview: () => ({
		data: {
			projectId: "ao-demo",
			projectName: "ao-demo",
			checkout: "/repos/ao-demo",
			branch: "main",
			commit: "7ef53d3",
			status: "ready",
			goPackages: 10,
			tsFiles: 20,
			goImports: 30,
			totalImports: 30,
			languageCounts: [],
			routesCount: 12,
			tablesCount: 4,
			groupedByFolder: false,
			layers: [{ id: "services", name: "Services", color: "#f08cb0", order: 3 }],
			groups: [{ id: "internal/service", label: "service", layer: "services", lines: 12000, files: 12, packages: 3, ruleGlob: "internal/service/**", ruleOrigin: "default" }],
			rollups: [],
			layerRollups: [],
			outside: [],
			unreadFolders: [],
			rules: [],
		},
		isLoading: false,
		isError: false,
		isFetching: false,
		error: null,
		refetch: vi.fn(),
	}),
	useCodemapGroup: () => ({
		data: {
			groupId: "internal/service",
			layer: "services",
			ruleGlob: "internal/service/**",
			above: [],
			below: [],
			upwardEvidence: [],
			packages: [],
		},
		error: null,
	}),
	useCodemapNode: () => ({
		data: {
			node: {
				id: "sym:service:Run",
				kind: "symbol",
				name: "Run",
				path: "internal/service/run.go",
				lineStart: 10,
				lineEnd: 20,
				precision: "resolved",
				source: "go",
				pkg: "internal/service",
				groupId: "internal/service",
				layer: "services",
			},
			lines: 10,
			callers: [],
			calls: [],
			writes: [],
			reads: [],
			snippet: [],
		},
		error: null,
	}),
	useCodemapData: () => ({ data: undefined, error: null }),
	useCodemapTrace: () => ({ data: undefined, error: null }),
	useCodemapChanges: () => ({ data: undefined, error: null }),
	useCodemapCrewOverlay: () => ({ data: undefined, error: null }),
	useCodemapUpdateRules: () => ({ mutate: vi.fn() }),
	useCodemapRebuild: () => ({ mutate: vi.fn(), isPending: false }),
	useCodemapLiveEvents: () => null,
	useCodemapSearch: (_pid: string, q: string) => ({
		data: q.includes("crew")
			? {
					query: q,
					hits: [
						{ nodeId: "table:crew_jobs", kind: "table", name: "crew_jobs", path: "migrations/crew.sql", lineStart: 32, pkg: "migrations", groupId: "internal/storage", layer: "storage", rank: -1 },
						{ nodeId: "query:UpdateCrewJobApproval", kind: "query", name: "UpdateCrewJobApproval", path: "queries/crew_jobs.sql", lineStart: 59, pkg: "queries", groupId: "internal/storage", layer: "storage", rank: -0.5 },
					],
				}
			: { query: q, hits: [] },
		isFetching: false,
	}),
}));

afterEach(() => {
	delete window.aoMap;
	useUiStore.setState({ isCommandPaletteOpen: false });
});

const ov: CodemapOverview = {
	projectId: "ao",
	projectName: "agent-orchestrator",
	checkout: "/tmp/ao",
	branch: "main",
	commit: "6334af5",
	status: "ready",
	goPackages: 291,
	tsFiles: 1567,
	goImports: 1574,
	totalImports: 1574,
	languageCounts: [],
	routesCount: 672,
	tablesCount: 97,
	groupedByFolder: false,
	layers: [],
	groups: [],
	rollups: [],
	layerRollups: [],
	outside: [],
	unreadFolders: [],
	rules: [],
};

const dataView: CodemapDataView = {
	tables: [
		{
			id: "table:crew_jobs",
			name: "crew_jobs",
			filePath: "backend/internal/storage/sqlite/migrations/crew_jobs.sql",
			line: 32,
			columns: ["id", "project_id", "phase", "approved_at"],
			addedColumns: 2,
			readCount: 2,
			writeCount: 8,
			routes: [],
			queries: [
				{
					id: "query:UpdateCrewJobApproval",
					name: "UpdateCrewJobApproval",
					verb: "UPDATE",
					isWrite: true,
					table: "crew_jobs",
					filePath: "backend/internal/storage/sqlite/queries/crew_jobs.sql",
					line: 59,
					storeCaller: "Store.ApproveCrewJob",
					storeFile: "backend/internal/storage/sqlite/store/crew_jobs_store.go",
					storeLine: 244,
				},
			],
		},
	],
};

describe("MapData and MapSearch", () => {
	it("renders SQL tables, queries, store callers, and triggers trace/schema actions", async () => {
		const user = userEvent.setup();
		const onTrace = vi.fn();
		const onOpen = vi.fn();
		render(<MapData overview={ov} dataView={dataView} onTraceFrom={onTrace} onOpenFile={onOpen} />);
		expect(screen.getByTestId("map-table-crew_jobs")).toBeTruthy();
		expect(screen.getByTestId("map-query-UpdateCrewJobApproval")).toBeTruthy();

		await user.click(screen.getByTestId("map-trace-write-btn"));
		expect(onTrace).toHaveBeenCalledWith("table:crew_jobs");
		await user.click(screen.getByTestId("map-open-schema-btn"));
		expect(onOpen).toHaveBeenCalledWith("backend/internal/storage/sqlite/migrations/crew_jobs.sql", 32);
	});

	it("supports keyboard navigation and Enter/Tab actions in Map search", async () => {
		const user = userEvent.setup();
		const onShow = vi.fn();
		const onTrace = vi.fn();
		const qc = new QueryClient();
		render(
			<QueryClientProvider client={qc}>
				<MapSearch
					projectId="ao"
					open
					onClose={vi.fn()}
					onShowHit={onShow}
					onOpenHit={vi.fn()}
					onTraceHit={onTrace}
				/>
			</QueryClientProvider>,
		);

		const input = screen.getByTestId("map-search-input");
		await user.type(input, "crew");
		expect(screen.getByTestId("map-search-hit-table:crew_jobs")).toBeTruthy();
		await user.keyboard("{ArrowDown}{Enter}");
		expect(onShow).toHaveBeenCalledWith(expect.objectContaining({ nodeId: "query:UpdateCrewJobApproval" }));
	});

	it("paginates large table lists in chunks of 50 instead of rendering all at once", async () => {
		const user = userEvent.setup();
		const manyTables = Array.from({ length: 120 }, (_, i) => ({
			id: `table:tbl_${i}`,
			name: `tbl_${i}`,
			filePath: `migrations/${i}.sql`,
			line: 1,
			columns: ["id"],
			addedColumns: 0,
			readCount: 1,
			writeCount: 1,
			routes: [],
			queries: [],
		}));
		render(<MapData overview={ov} dataView={{ tables: manyTables }} onTraceFrom={vi.fn()} onOpenFile={vi.fn()} />);
		expect(screen.getAllByTestId(/^map-table-/)).toHaveLength(7);
		await user.click(screen.getByText(/map\.data\.moreTables/));
		expect(screen.getAllByTestId(/^map-table-/)).toHaveLength(57);
		await user.click(screen.getByText(/map\.data\.moreTables/));
		expect(screen.getAllByTestId(/^map-table-/)).toHaveLength(107);
	});
});

describe("MapShell shortcuts, pop-out, and Escape layering", () => {
	function renderMapShell(props: Partial<Parameters<typeof MapShell>[0]> = {}) {
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const onExit = vi.fn();
		render(
			<QueryClientProvider client={qc}>
				<MapShell projectId="ao-demo" mode="main" embeddedInShell onExit={onExit} {...props} />
			</QueryClientProvider>,
		);
		return { onExit };
	}

	it("opens Map search on Cmd/Ctrl+F and leaves Cmd/Ctrl+K free for the Command bar", () => {
		renderMapShell();
		const mod = isMacPlatform() ? { metaKey: true } : { ctrlKey: true };
		const trigger = screen.getByTestId("map-search-trigger");
		expect(trigger.textContent).toContain(isMacPlatform() ? "⌘F" : "Ctrl+F");
		expect(trigger.textContent).not.toContain("⌘K");

		fireEvent.keyDown(window, { key: "k", ...mod });
		expect(screen.queryByTestId("map-search-dialog")).toBeNull();

		fireEvent.keyDown(window, { key: "f", ...mod });
		expect(screen.getByTestId("map-search-dialog")).toBeTruthy();

		// Pressing 2 while search is open must not toggle Tilt underneath.
		fireEvent.keyDown(window, { key: "2" });
		expect(screen.queryByTestId("map-holo-canvas")).toBeNull();

		// Escape closes search first without exiting.
		fireEvent.keyDown(window, { key: "Escape" });
		expect(screen.queryByTestId("map-search-dialog")).toBeNull();
	});

	it("does not steal Cmd/Ctrl+F while a managed overlay such as Command bar is open", () => {
		renderMapShell();
		const mod = isMacPlatform() ? { metaKey: true } : { ctrlKey: true };
		useUiStore.setState({ isCommandPaletteOpen: true });
		fireEvent.keyDown(window, { key: "f", ...mod });
		expect(screen.queryByTestId("map-search-dialog")).toBeNull();
	});

	it("hides duplicate project pill and Exit when embedded, and keeps the main window on Map after Pop out", () => {
		const popOut = vi.fn(async () => undefined);
		window.aoMap = {
			popOut,
			dockBack: vi.fn(async () => undefined),
			focus: vi.fn(async () => undefined),
			setKeepOnTop: vi.fn(async () => undefined),
			state: vi.fn(async () => ({ projectId: null, keepOnTop: false })),
			onChange: vi.fn(() => () => undefined),
			onDockedBack: vi.fn(() => () => undefined),
			openFile: vi.fn(async () => undefined),
			openRoom: vi.fn(async () => undefined),
			onShowRoom: vi.fn(() => () => undefined),
		};
		const { onExit } = renderMapShell({ embeddedInShell: true });
		expect(screen.queryByTestId("map-project-pill")).toBeNull();
		expect(screen.queryByTestId("map-exit")).toBeNull();

		fireEvent.click(screen.getByTestId("map-pop-out"));
		expect(popOut).toHaveBeenCalledWith("ao-demo");
		expect(onExit).not.toHaveBeenCalled();
	});

	it("keeps project pill, Exit, and Pop-out return-to-board when shell is off", () => {
		const popOut = vi.fn(async () => undefined);
		window.aoMap = {
			popOut,
			dockBack: vi.fn(async () => undefined),
			focus: vi.fn(async () => undefined),
			setKeepOnTop: vi.fn(async () => undefined),
			state: vi.fn(async () => ({ projectId: null, keepOnTop: false })),
			onChange: vi.fn(() => () => undefined),
			onDockedBack: vi.fn(() => () => undefined),
			openFile: vi.fn(async () => undefined),
			openRoom: vi.fn(async () => undefined),
			onShowRoom: vi.fn(() => () => undefined),
		};
		const { onExit } = renderMapShell({ embeddedInShell: false });
		expect(screen.getByTestId("map-project-pill")).toBeTruthy();
		expect(screen.getByTestId("map-exit")).toBeTruthy();

		fireEvent.click(screen.getByTestId("map-pop-out"));
		expect(popOut).toHaveBeenCalledWith("ao-demo");
		expect(onExit).toHaveBeenCalledOnce();
	});

	it("steps Escape out of focus, then drilled packages, then exits Map", () => {
		const { onExit } = renderMapShell({ initialNode: "sym:service:Run" });
		expect(screen.getByTestId("map-focus-canvas")).toBeTruthy();

		fireEvent.keyDown(window, { key: "Escape" });
		expect(screen.queryByTestId("map-focus-canvas")).toBeNull();
		expect(screen.getByTestId("map-overview-canvas")).toBeTruthy();
		expect(onExit).not.toHaveBeenCalled();

		// Drill into group packages, Escape returns to overview, second Escape navigates back.
		fireEvent.doubleClick(screen.getByTestId("map-group-internal/service"));
		expect(screen.getByTestId("map-packages-canvas")).toBeTruthy();

		fireEvent.keyDown(window, { key: "Escape" });
		expect(screen.queryByTestId("map-packages-canvas")).toBeNull();
		expect(screen.getByTestId("map-overview-canvas")).toBeTruthy();
		expect(onExit).not.toHaveBeenCalled();

		fireEvent.keyDown(window, { key: "Escape" });
		expect(onExit).toHaveBeenCalledOnce();
	});
});
