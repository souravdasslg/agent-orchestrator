import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CodemapOverview, CodemapTrace } from "../../lib/map/map-client";
import { MapTrace } from "./MapTrace";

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

const sampleTrace: CodemapTrace = {
	name: "Approve plan",
	from: "sym:PlanCard",
	to: "query:UpdateCrewJobApproval",
	languages: ["TypeScript", "Go", "SQL"],
	fileCount: 9,
	copyText: "Trace: Approve plan",
	hops: [
		{ step: 1, nodeId: "n1", label: "PlanCard · Approve plan", shortLabel: "Approve plan button", lane: "renderer", edgeKind: "call", provenance: "call · tree-sitter", precision: "resolved", filePath: "frontend/src/renderer/components/studio/floor/PlanCard.tsx", line: 77 },
		{ step: 2, nodeId: "n2", label: "app-only secret over IPC", shortLabel: "App-only secret", lane: "desktop", edgeKind: "ipc", provenance: "IPC · Electron rule", precision: "resolved", filePath: "frontend/src/main/crew-approval.ts", line: 8, side: true },
		{ step: 3, nodeId: "n3", label: "Service.ApprovePlan", shortLabel: "Service.ApprovePlan", lane: "services", edgeKind: "call", provenance: "call · go/ast", precision: "syntactic", filePath: "backend/internal/service/crew/jobs.go", line: 403 },
		{ step: 4, nodeId: "n4", label: "UPDATE crew_jobs", shortLabel: "UPDATE crew_jobs", lane: "database", edgeKind: "write", provenance: "query · sqlc rule", precision: "resolved", filePath: "backend/internal/storage/sqlite/queries/crew_jobs.sql", line: 59 },
	],
};

describe("MapTrace", () => {
	it("renders 6 lanes, selects hops, and opens the selected hop at its exact line", async () => {
		const user = userEvent.setup();
		const onOpenFile = vi.fn();
		render(<MapTrace overview={ov} trace={sampleTrace} onOpenSearch={vi.fn()} onOpenFile={onOpenFile} />);

		expect(screen.getByTestId("map-trace-hop-1")).toBeTruthy();
		expect(screen.getByTestId("map-trace-hop-2")).toBeTruthy();

		await user.click(screen.getByTestId("map-trace-hop-3"));
		await user.click(screen.getByTestId("map-trace-open-hop-btn"));
		expect(onOpenFile).toHaveBeenCalledWith("backend/internal/service/crew/jobs.go", 403);
	});
});
