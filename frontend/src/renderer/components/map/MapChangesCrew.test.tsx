import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CodemapChanges, CodemapCrewOverlay, CodemapOverview } from "../../lib/map/map-client";
import { MapChanges } from "./MapChanges";
import { MapCrew } from "./MapCrew";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (k: string, opts?: Record<string, unknown>) => (opts ? `${k}:${JSON.stringify(opts)}` : k) }),
}));

const ov: CodemapOverview = {
	projectId: "ao",
	projectName: "agent-orchestrator",
	checkout: "/tmp/ao",
	branch: "shell-crew-studio",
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
	layers: [
		{ id: "renderer", name: "Renderer", color: "#5cc8e8", order: 0 },
		{ id: "services", name: "Services", color: "#f08cb0", order: 3 },
	],
	groups: [
		{ id: "renderer/components", label: "components", layer: "renderer", lines: 196312, files: 100, packages: 10, ruleGlob: "renderer/**", ruleOrigin: "default" },
		{ id: "internal/service", label: "service", layer: "services", lines: 118979, files: 307, packages: 38, ruleGlob: "internal/service/**", ruleOrigin: "default" },
	],
	rollups: [],
	layerRollups: [],
	outside: [],
	unreadFolders: [],
	rules: [],
};

const changesData: CodemapChanges = {
	branch: "shell-crew-studio",
	base: "main",
	commitsAhead: 35,
	filesChanged: 146,
	totalAdded: 16521,
	totalDeleted: 620,
	worktreeName: "ao-codemap",
	changedGroups: [{ groupId: "renderer/components", label: "components", layer: "renderer", files: 20, added: 9938, deleted: 10, total: 9948 }],
	blastRadiusGroups: ["internal/service"],
	blastRadiusPackages: ["internal/service/crew"],
	changedPackages: ["renderer/components"],
	files: [{ path: "frontend/src/renderer/components/App.tsx", groupId: "renderer/components", pkg: "renderer/components", layer: "renderer", added: 10, deleted: 2, total: 12 }],
	testCommands: ["cd frontend && npm run typecheck"],
};

const crewData: CodemapCrewOverlay = {
	jobId: "job-1",
	title: "Dark mode for the editor",
	branch: "crew/dark-mode",
	phase: "running",
	penMemberId: "builder",
	penMemberName: "Builder",
	durationMinutes: 31,
	totalFiles: 14,
	attributed: true,
	members: [
		{ memberId: "designer", name: "Designer", role: "member", status: "done", files: ["frontend/src/renderer/components/Palette.ts"], groups: ["renderer/components"] },
		{ memberId: "builder", name: "Builder", role: "member", status: "editing", files: ["backend/internal/service/theme.go"], groups: ["internal/service"], activeFile: "backend/internal/service/theme.go" },
	],
	timeline: [
		{ memberId: "designer", name: "Designer", startMin: 0, endMin: 9, files: ["frontend/src/renderer/components/Palette.ts"], groups: ["renderer/components"] },
		{ memberId: "builder", name: "Builder", startMin: 9, endMin: 31, files: ["backend/internal/service/theme.go"], groups: ["internal/service"] },
	],
};

describe("MapChanges and MapCrew", () => {
	it("marks changed and blast-radius groups and toggles test commands", async () => {
		const user = userEvent.setup();
		render(<MapChanges overview={ov} changes={changesData} onOpenFile={vi.fn()} />);

		expect(screen.getByTestId("map-changes-group-renderer/components").getAttribute("data-change-state")).toBe("changed");
		expect(screen.getByTestId("map-changes-group-internal/service").getAttribute("data-change-state")).toBe("blast");
		expect(screen.getByTestId("map-blast-warning")).toBeTruthy();

		await user.click(screen.getByTestId("map-tests-to-run-btn"));
		expect(screen.getByText("cd frontend && npm run typecheck")).toBeTruthy();
	});

	it("scrubs the crew pen timeline to hide later members' marks", () => {
		render(<MapCrew overview={ov} crew={crewData} onShowDiff={vi.fn()} onOpenRoom={vi.fn()} onOpenFile={vi.fn()} />);

		// At 31 min both groups are touched
		expect(screen.getByTestId("map-crew-group-renderer/components").getAttribute("data-touched")).toBe("true");
		expect(screen.getByTestId("map-crew-group-internal/service").getAttribute("data-touched")).toBe("true");

		// Scrub back to minute 4 (only Designer had the pen)
		fireEvent.change(screen.getByTestId("map-crew-range"), { target: { value: "4" } });
		expect(screen.getByTestId("map-crew-group-renderer/components").getAttribute("data-touched")).toBe("true");
		expect(screen.getByTestId("map-crew-group-internal/service").getAttribute("data-touched")).toBe("false");
	});
});
