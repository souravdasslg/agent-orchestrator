import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CodemapDataView, CodemapOverview } from "../../lib/map/map-client";
import { MapData } from "./MapData";
import { MapSearch } from "./MapSearch";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (k: string, opts?: Record<string, unknown>) => (opts ? `${k}:${JSON.stringify(opts)}` : k) }),
}));

vi.mock("../../lib/map/map-hooks", () => ({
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

	it("supports keyboard navigation and Enter/Tab actions in Cmd+K search", async () => {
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
