import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CodemapGroupPackages, CodemapNodeFocus, CodemapOverview } from "../../lib/map/map-client";
import { MapFocus } from "./MapFocus";
import { MapPackages } from "./MapPackages";
import { MapErrorBoundary } from "./MapShell";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (k: string, opts?: Record<string, unknown>) => (opts ? `${k}:${JSON.stringify(opts)}` : k) }),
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
	layers: [{ id: "services", name: "Services", color: "#f08cb0", order: 3 }],
	groups: [],
	rollups: [],
	layerRollups: [],
	outside: [],
	unreadFolders: [],
	rules: [],
};

const groupData: CodemapGroupPackages = {
	groupId: "internal/service",
	layer: "services",
	ruleGlob: "internal/service/**",
	above: ["internal/httpd/controllers"],
	below: ["internal/domain", "internal/httpd/apierr"],
	upwardEvidence: [],
	packages: [
		{
			id: "pkg:internal/service/crew",
			name: "crew",
			pkg: "internal/service/crew",
			lines: 2440,
			files: 2,
			fileList: [{ path: "backend/internal/service/crew/jobs.go", name: "jobs.go", lines: 730 }],
			imports: ["internal/domain", "internal/httpd/apierr"],
			importedBy: ["internal/httpd/controllers"],
			upward: ["internal/httpd/apierr"],
		},
	],
};

const focusData: CodemapNodeFocus = {
	node: {
		id: "sym:internal/service/crew:Service.ApprovePlan",
		kind: "symbol",
		name: "Service.ApprovePlan",
		path: "backend/internal/service/crew/jobs.go",
		lineStart: 403,
		lineEnd: 472,
		precision: "resolved",
		source: "go",
		pkg: "internal/service/crew",
		groupId: "internal/service",
		layer: "services",
	},
	lines: 70,
	callers: [
		{
			nodeId: "sym:internal/httpd/controllers:CrewController.approvePlan",
			name: "approvePlan handler",
			path: "backend/internal/httpd/controllers/crew_jobs.go",
			line: 154,
			layer: "entry",
			groupId: "internal/httpd",
			pkg: "internal/httpd/controllers",
			kind: "call",
			precision: "resolved",
			evidence: [],
		},
	],
	calls: [
		{
			nodeId: "sym:internal/storage/sqlite/store:Store.ApproveCrewJob",
			name: "ApproveCrewJob",
			path: "backend/internal/storage/sqlite/store/crew_jobs_store.go",
			line: 244,
			layer: "storage",
			groupId: "internal/storage",
			pkg: "internal/storage/sqlite/store",
			kind: "call",
			precision: "syntactic",
			evidence: [],
		},
	],
	writes: [
		{
			id: "query:UpdateCrewJobApproval",
			name: "UpdateCrewJobApproval",
			verb: "UPDATE",
			isWrite: true,
			table: "crew_jobs",
			filePath: "backend/internal/storage/sqlite/queries/crew_jobs.sql",
			line: 59,
		},
	],
	reads: [],
	snippet: [{ line: 403, text: "func (s *Service) ApprovePlan(...) {" }],
};

describe("MapPackages and MapFocus", () => {
	it("drills into packages and opens focus from Focus on a symbol", async () => {
		const user = userEvent.setup();
		const onFocus = vi.fn();
		render(
			<MapPackages
				overview={ov}
				groupData={groupData}
				onBackToOverview={vi.fn()}
				onFocusNode={onFocus}
				onOpenFile={vi.fn()}
			/>,
		);
		expect(screen.getByTestId("map-pkg-crew")).toBeTruthy();
		await user.click(screen.getByTestId("map-focus-symbol-btn"));
		expect(onFocus).toHaveBeenCalledWith("file:backend/internal/service/crew/jobs.go");
	});

	it("renders Focus card, snippet, trace button, and opens at line", async () => {
		const user = userEvent.setup();
		const onTrace = vi.fn();
		const onOpenFile = vi.fn();
		render(
			<MapFocus
				overview={ov}
				focus={focusData}
				onBackToOverview={vi.fn()}
				onBackToGroup={vi.fn()}
				onFocusNode={vi.fn()}
				onTraceFrom={onTrace}
				onOpenFile={onOpenFile}
			/>,
		);
		expect(screen.getByTestId("map-focus-center-card")).toBeTruthy();
		await user.click(screen.getByTestId("map-trace-from-focus-btn"));
		expect(onTrace).toHaveBeenCalledWith("sym:internal/service/crew:Service.ApprovePlan");
		await user.click(screen.getByTestId("map-open-at-line-btn"));
		expect(onOpenFile).toHaveBeenCalledWith("backend/internal/service/crew/jobs.go", 403);
	});

	it("paginates large package lists beyond 80 cards and reveals more on demand", async () => {
		const user = userEvent.setup();
		const bigGroup: CodemapGroupPackages = {
			...groupData,
			packages: Array.from({ length: 150 }, (_, i) => ({
				id: `pkg:mod/p_${i}`,
				name: `p_${i}`,
				pkg: `mod/p_${i}`,
				lines: 100 + i * 10,
				files: 2,
				fileList: [{ path: `mod/p_${i}/a.go`, name: "a.go", lines: 100 }],
				imports: [],
				importedBy: [],
				upward: [],
			})),
		};
		render(
			<MapPackages
				overview={ov}
				groupData={bigGroup}
				onBackToOverview={vi.fn()}
				onFocusNode={vi.fn()}
				onOpenFile={vi.fn()}
			/>,
		);
		expect(screen.getAllByTestId(/^map-pkg-/)).toHaveLength(80);
		await user.click(screen.getByTestId("map-packages-show-more"));
		expect(screen.getAllByTestId(/^map-pkg-/)).toHaveLength(150);
	});

	it("catches render crashes inside MapErrorBoundary and recovers on reset", async () => {
		const user = userEvent.setup();
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		let shouldThrow = true;
		function Boom() {
			if (shouldThrow) throw new Error("boom");
			return <div data-testid="map-recovered">ok</div>;
		}
		const onReset = vi.fn(() => {
			shouldThrow = false;
		});
		render(
			<MapErrorBoundary onReset={onReset}>
				<Boom />
			</MapErrorBoundary>,
		);
		expect(screen.getByTestId("map-error-boundary")).toBeTruthy();
		await user.click(screen.getByTestId("map-error-reset"));
		expect(onReset).toHaveBeenCalledTimes(1);
		expect(screen.getByTestId("map-recovered")).toBeTruthy();
		spy.mockRestore();
	});
});
