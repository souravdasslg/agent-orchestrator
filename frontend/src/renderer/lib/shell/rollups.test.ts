// @vitest-environment node
// Fork addition (Shell): unit tests for sidebar counts, Needs you ordering, and Running rollups.

import { describe, expect, it } from "vitest";
import type { CrewJob } from "../../types/crew";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import {
	buildNeedsYouList,
	buildRunningList,
	projectCounts,
	sidebarNeedsYouCount,
	visibleProjectSessions,
} from "./rollups";

function makeSession(overrides: Partial<WorkspaceSession> & { id: string }): WorkspaceSession {
	return {
		projectId: "proj-a",
		title: overrides.id,
		status: "idle",
		branch: "main",
		createdAt: "2026-12-09T09:00:00Z",
		updatedAt: "2026-12-09T10:00:00Z",
		prs: [],
		...overrides,
	} as WorkspaceSession;
}

function makeWorkspace(overrides: Partial<WorkspaceSummary> & { id: string; name: string }): WorkspaceSummary {
	return {
		path: `/tmp/${overrides.id}`,
		sessions: [],
		...overrides,
	} as WorkspaceSummary;
}

function makeCrewJob(overrides: Partial<CrewJob> & { id: string; projectId: string }): CrewJob {
	return {
		title: overrides.id,
		input: { text: "task", links: [] },
		phase: "running",
		seats: [],
		tasks: [],
		branch: "crew/test",
		latestSequence: 1,
		createdAt: "2026-12-09T09:00:00Z",
		updatedAt: "2026-12-09T10:00:00Z",
		...overrides,
	};
}

describe("shell rollups", () => {
	it("filters out orchestrator, bot, and terminated sessions for normal projects", () => {
		const ws = makeWorkspace({
			id: "a",
			name: "ao-demo",
			sessions: [
				makeSession({ id: "orch", kind: "orchestrator" }),
				makeSession({ id: "bot-1", botId: "b1" }),
				makeSession({ id: "term", isTerminated: true }),
				makeSession({ id: "worker-1" }),
			],
		});
		expect(visibleProjectSessions(ws).map((s) => s.id)).toEqual(["worker-1"]);
	});

	it("computes per-project needsYou (unified rule) and working counts", () => {
		const ws = makeWorkspace({
			id: "a",
			name: "ao-demo",
			sessions: [
				makeSession({ id: "s-input", status: "needs_input", displayStatus: "Needs input" }),
				makeSession({ id: "s-ci-off", status: "ci_failed", displayStatus: "CI failing", autoInjectCI: false }),
				makeSession({ id: "s-ci-on", status: "ci_failed", displayStatus: "CI failing", autoInjectCI: true }),
				makeSession({ id: "s-review", kanbanColumn: "needs_review", displayStatus: "Awaiting review" }),
				makeSession({ id: "s-work", activity: { state: "active" } as WorkspaceSession["activity"] }),
				makeSession({ id: "s-idle" }),
			],
		});
		const jobs: CrewJob[] = [
			makeCrewJob({ id: "j-plan", projectId: "a", phase: "awaiting_approval" }),
			makeCrewJob({ id: "j-done", projectId: "a", phase: "done" }),
		];

		expect(projectCounts(ws, jobs)).toEqual({ needsYou: 4, working: 1 });
	});

	it("orders Needs you as crew plans -> input -> attention -> review (newest first within each group) and includes review in sidebar count", () => {
		const ws = makeWorkspace({
			id: "a",
			name: "ao-demo",
			sessions: [
				makeSession({ id: "rev-1", title: "PR review", kanbanColumn: "needs_review", displayStatus: "In review", updatedAt: "2026-12-09T10:09:00Z" }),
				makeSession({ id: "att-old", title: "Merge conflicts", displayStatus: "Merge conflicts", updatedAt: "2026-12-09T10:01:00Z" }),
				makeSession({ id: "att-new", title: "CI failing", displayStatus: "CI failing", autoInjectCI: false, updatedAt: "2026-12-09T10:05:00Z" }),
				makeSession({ id: "inp-old", title: "Old question", status: "needs_input", updatedAt: "2026-12-09T10:02:00Z" }),
				makeSession({ id: "inp-new", title: "New question", status: "needs_input", updatedAt: "2026-12-09T10:06:00Z" }),
			],
		});
		const jobs: CrewJob[] = [
			makeCrewJob({ id: "plan-old", projectId: "a", title: "Old plan", phase: "awaiting_approval", updatedAt: "2026-12-09T10:03:00Z" }),
			makeCrewJob({ id: "plan-new", projectId: "a", title: "New plan", phase: "awaiting_approval", updatedAt: "2026-12-09T10:07:00Z" }),
		];

		const items = buildNeedsYouList([ws], { a: jobs });
		expect(items.map((i) => i.id)).toEqual([
			"crew-plan:plan-new",
			"crew-plan:plan-old",
			"session:inp-new",
			"session:inp-old",
			"session:att-new",
			"session:att-old",
			"session:rev-1",
		]);
		expect(items[0].action).toBe("review_plan");
		expect(items[2].action).toBe("answer");
		expect(items[4].action).toBe("open");
		expect(items[4].reasonKey).toBe("ciFailing");
		expect(items[5].reasonKey).toBe("mergeConflicts");
		expect(sidebarNeedsYouCount(items)).toBe(7);
	});

	it("builds Running list with active crew jobs and working sessions, deduplicating crew seat sessions", () => {
		const ws = makeWorkspace({
			id: "a",
			name: "ao-demo",
			sessions: [
				makeSession({
					id: "seat-sess",
					title: "Builder seat",
					activity: { state: "active" } as WorkspaceSession["activity"],
					lastInteractionAt: "2026-12-09T10:08:00Z",
				}),
				makeSession({
					id: "standalone-work",
					title: "Rewrite docs",
					provider: "codex",
					activity: { state: "active" } as WorkspaceSession["activity"],
					lastInteractionAt: "2026-12-09T10:04:00Z",
				}),
			],
		});
		const jobs: CrewJob[] = [
			makeCrewJob({
				id: "j-run",
				projectId: "a",
				title: "Dark mode",
				phase: "running",
				pen: "builder",
				seats: [{ memberId: "builder", sessionId: "seat-sess", state: "working" }],
				updatedAt: "2026-12-09T10:09:00Z",
			}),
		];

		const running = buildRunningList([ws], { a: jobs });
		expect(running.map((r) => r.id)).toEqual(["crew-job:j-run", "session:standalone-work"]);
		expect(running[0].kind).toBe("crew_job");
		expect(running[1].kind).toBe("session");
		expect(running[1].provider).toBe("codex");
	});
});
