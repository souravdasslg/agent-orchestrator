// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { CrewJob } from "../../types/crew";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import {
	availableProjectTabs,
	lastProjectTabTarget,
	projectHeaderCounts,
	projectTabRoute,
	projectTabShortcutId,
	readLastProjectTab,
	resolveLastProjectTab,
	writeLastProjectTab,
} from "./project-tabs";

function memoryStore(initial: Record<string, string> = {}) {
	const data = new Map(Object.entries(initial));
	return {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => {
			data.set(key, value);
		},
	};
}

function makeSession(overrides: Partial<WorkspaceSession> = {}): WorkspaceSession {
	return {
		id: "sess-1",
		workspaceId: "ao-demo",
		workspaceName: "ao-demo",
		title: "Fix login redirect",
		provider: "claude-code",
		kind: "worker",
		mode: "chat",
		branch: "fix/login-redirect",
		status: "idle",
		updatedAt: "2026-12-10T10:00:00Z",
		prs: [],
		...overrides,
	};
}

function makeWorkspace(overrides: Partial<WorkspaceSummary> = {}): WorkspaceSummary {
	return {
		id: "ao-demo",
		name: "ao-demo",
		path: "/repos/ao-demo",
		kind: "single_repo",
		type: "main",
		sessions: [],
		...overrides,
	};
}

describe("project-tabs", () => {
	it("maps every project tab to its shortcut and route", () => {
		expect(projectTabShortcutId("board")).toBe("project-tab-board");
		expect(projectTabShortcutId("map")).toBe("project-tab-map");
		expect(projectTabShortcutId("studio")).toBe("project-tab-studio");
		expect(projectTabShortcutId("crew")).toBe("project-tab-crew");
		expect(projectTabShortcutId("specs")).toBe("project-tab-specs");
		expect(projectTabShortcutId("settings")).toBe("project-tab-settings");

		expect(projectTabRoute("board", "ao-demo")).toEqual({ to: "/projects/$projectId", params: { projectId: "ao-demo" } });
		expect(projectTabRoute("map", "ao-demo")).toEqual({ to: "/projects/$projectId/map", params: { projectId: "ao-demo" } });
		expect(projectTabRoute("studio", "ao-demo")).toEqual({ to: "/projects/$projectId/studio", params: { projectId: "ao-demo" } });
		expect(projectTabRoute("crew", "ao-demo")).toEqual({ to: "/projects/$projectId/crew/manage", params: { projectId: "ao-demo" } });
		expect(projectTabRoute("specs", "ao-demo")).toEqual({ to: "/projects/$projectId/specs", params: { projectId: "ao-demo" } });
		expect(projectTabRoute("settings", "ao-demo")).toEqual({ to: "/projects/$projectId/settings", params: { projectId: "ao-demo" } });
	});

	it("shows Map, Studio, and Crew only when crew is enabled and available for the project", () => {
		const local = makeWorkspace();
		expect(availableProjectTabs(local, { crewOn: true })).toEqual(["board", "map", "studio", "crew", "specs", "settings"]);
		expect(availableProjectTabs(local, { crewOn: true, studioAvailable: false })).toEqual(["board", "map", "crew", "specs", "settings"]);
		expect(availableProjectTabs(local, { crewOn: false })).toEqual(["board", "specs", "settings"]);

		const cloud = makeWorkspace({ kind: "cloud" });
		expect(availableProjectTabs(cloud, { crewOn: true })).toEqual(["board", "settings"]);

		const remote = makeWorkspace({ hostId: "remote-1" });
		expect(availableProjectTabs(remote, { crewOn: true })).toEqual(["board", "settings"]);
	});

	it("remembers the last tab per project and falls back to board when unavailable or corrupted", () => {
		const store = memoryStore();
		expect(readLastProjectTab("ao-demo", store)).toBe("board");

		writeLastProjectTab("ao-demo", "map", store);
		writeLastProjectTab("docs-site", "settings", store);
		expect(readLastProjectTab("ao-demo", store)).toBe("map");
		expect(readLastProjectTab("docs-site", store)).toBe("settings");

		expect(resolveLastProjectTab("ao-demo", ["board", "map", "settings"], store)).toBe("map");
		expect(resolveLastProjectTab("ao-demo", ["board", "settings"], store)).toBe("board");
		expect(lastProjectTabTarget("ao-demo", ["board", "map", "settings"], store)).toEqual({
			to: "/projects/$projectId/map",
			params: { projectId: "ao-demo" },
		});

		const broken = memoryStore({ "ao.project.last-tab": "{not-json" });
		expect(readLastProjectTab("ao-demo", broken)).toBe("board");
	});

	it("computes project readout counts from visible sessions, working count, and unified Needs you", () => {
		const workspace = makeWorkspace({
			sessions: [
				makeSession({ id: "s-run", status: "working", activity: { state: "active", lastActivityAt: "2026-12-10T10:00:00Z" } }),
				makeSession({ id: "s-ask", status: "needs_input", activity: { state: "waiting_input", lastActivityAt: "2026-12-10T10:00:00Z" } }),
				makeSession({ id: "s-ci-off", status: "ci_failed", displayStatus: "CI failing", autoInjectCI: false }),
				makeSession({ id: "s-ci-on", status: "ci_failed", displayStatus: "CI failing", autoInjectCI: true }),
				makeSession({ id: "s-changes", status: "changes_requested", displayStatus: "Changes requested" }),
				makeSession({ id: "s-approved", status: "approved", displayStatus: "Approved", kanbanColumn: "ready" }),
				makeSession({ id: "s-terminated", status: "terminated", isTerminated: true }),
			],
		});
		const crewJobs: CrewJob[] = [
			{
				id: "job-1",
				projectId: "ao-demo",
				title: "Dark mode for the editor",
				input: { text: "Add dark mode", links: [] },
				branch: "crew/dark-mode",
				latestSequence: 1,
				phase: "awaiting_approval",
				seats: [{ memberId: "captain", state: "waiting", waiting: { kind: "approval" } }],
				tasks: [],
				createdAt: "2026-12-10T10:00:00Z",
				updatedAt: "2026-12-10T10:01:00Z",
			},
		];

		expect(projectHeaderCounts(workspace, crewJobs)).toEqual({
			sessions: 6,
			running: 1,
			needsYou: 3,
		});
		expect(projectHeaderCounts(undefined)).toEqual({ sessions: 0, running: 0, needsYou: 0 });
	});
});
