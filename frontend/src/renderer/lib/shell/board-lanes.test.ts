// @vitest-environment node
// Fork addition (Shell): unit tests for the shell board lane labels and Needs you lane adapter.

import { toKanbanColumn } from "@aoagents/product-ui";
import { describe, expect, it } from "vitest";
import { createFullAppI18n } from "../../i18n/all-messages";
import type { CrewJob } from "../../types/crew";
import type { PullRequestFacts, WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { adaptShellBoardSessions, getShellBoardColumns, type BoardCrewCardsInput } from "./board-lanes";
import { needsYouForProject } from "./needs-you";

function makeSession(overrides: Partial<WorkspaceSession> & { id: string }): WorkspaceSession {
	return {
		workspaceId: "ao-demo",
		workspaceName: "ao-demo",
		title: overrides.id,
		provider: "claude-code",
		kind: "worker",
		mode: "chat",
		branch: `feat/${overrides.id}`,
		status: "idle",
		updatedAt: "2026-12-10T10:00:00Z",
		prs: [],
		...overrides,
	};
}

function makePR(overrides: Partial<PullRequestFacts> = {}): PullRequestFacts {
	return {
		url: "https://github.com/example/ao-demo/pull/200",
		number: 200,
		state: "open",
		ci: "passing",
		review: "review_required",
		mergeability: "mergeable",
		reviewComments: false,
		updatedAt: "2026-12-10T10:00:00Z",
		...overrides,
	};
}

function makeCrewJob(overrides: Partial<CrewJob> & { id: string }): CrewJob {
	return {
		projectId: "ao-demo",
		title: overrides.id,
		input: { text: "task", links: [] },
		phase: "running",
		seats: [],
		tasks: [],
		branch: `crew/${overrides.id}`,
		latestSequence: 1,
		createdAt: "2026-12-10T09:00:00Z",
		updatedAt: "2026-12-10T10:00:00Z",
		...overrides,
	};
}

function makeCrewCards(jobs: readonly CrewJob[]): BoardCrewCardsInput {
	return {
		jobs,
		sessions: jobs.map((job) => ({
			id: `crew-job:${job.id}`,
			workspaceId: job.projectId,
			workspaceName: job.projectId,
			title: job.title,
			branch: job.branch,
			kanbanColumn: job.phase === "awaiting_approval" ? "needs_review" : "building",
			status: job.phase === "awaiting_approval" ? "needs_input" : "working",
			provider: "claude-code",
			kind: "worker",
			mode: "chat",
			runtimeConnected: false,
			updatedAt: job.updatedAt,
			prs: [],
		})),
	};
}

function laneMap(sessions: readonly WorkspaceSession[]): Record<string, string[]> {
	const result: Record<string, string[]> = {
		building: [],
		validating: [],
		needs_review: [],
		ready: [],
	};
	for (const session of sessions) {
		const col = toKanbanColumn(session.kanbanColumn, session.status);
		if (result[col]) result[col].push(session.id);
	}
	return result;
}

describe("getShellBoardColumns", () => {
	it("returns Working, Checking, Your turn, and Ready to merge in delivery order", () => {
		const i18n = createFullAppI18n("en");
		const columns = getShellBoardColumns(i18n.t);
		expect(columns.map((c) => [c.column, c.label])).toEqual([
			["building", "Working"],
			["validating", "Checking"],
			["needs_review", "Your turn"],
			["ready", "Ready to merge"],
		]);
	});
});

describe("adaptShellBoardSessions", () => {
	it("puts every unified Needs you item into Your turn and excludes non-qualifying items", () => {
		const sessions: WorkspaceSession[] = [
			// Working lane
			makeSession({ id: "s-work", status: "working", kanbanColumn: "building", activity: { state: "active", lastActivityAt: "2026-12-10T10:00:00Z" } }),
			makeSession({ id: "s-no-signal", status: "no_signal", displayStatus: "No signal", kanbanColumn: "building" }),
			makeSession({ id: "s-exited-no-pr", status: "exited", displayStatus: "Exited", kanbanColumn: "building" }),
			// Checking lane
			makeSession({ id: "s-review-sched", status: "review_pending", displayStatus: "Review scheduled", kanbanColumn: "validating" }),
			makeSession({ id: "s-ci-autofix-on", status: "ci_failed", displayStatus: "CI failing", kanbanColumn: "needs_review", autoInjectCI: true }),
			makeSession({ id: "s-ci-autofix-default", status: "ci_failed", displayStatus: "CI failing", kanbanColumn: "needs_review" }),
			makeSession({ id: "s-changes-req", status: "changes_requested", displayStatus: "Changes requested", kanbanColumn: "needs_review" }),
			makeSession({ id: "s-addressing", status: "working", displayStatus: "Addressing comments", kanbanColumn: "needs_review" }),
			makeSession({ id: "s-draft-in-rev", status: "draft", displayStatus: "Draft", kanbanColumn: "needs_review" }),
			makeSession({ id: "s-base-pr", status: "pr_open", displayStatus: "Waiting on base PR", kanbanColumn: "needs_review" }),
			// Merge conflict actively fixed by agent -> Working (excluded from Your turn)
			makeSession({
				id: "s-conflict-active",
				status: "working",
				displayStatus: "Merge conflicts",
				kanbanColumn: "needs_review",
				activity: { state: "active", lastActivityAt: "2026-12-10T10:00:00Z" },
			}),
			// Qualifying Needs you items (even when daemon put them in building or validating)
			makeSession({
				id: "s-question-building",
				status: "working",
				kanbanColumn: "building",
				activity: { state: "waiting_input", lastActivityAt: "2026-12-10T10:00:00Z" },
			}),
			makeSession({
				id: "s-blocked-validating",
				status: "working",
				displayStatus: "Blocked",
				kanbanColumn: "validating",
				activity: { state: "blocked", lastActivityAt: "2026-12-10T10:00:00Z" },
			}),
			makeSession({
				id: "s-ci-autofix-off",
				status: "ci_failed",
				displayStatus: "CI failing",
				kanbanColumn: "validating",
				autoInjectCI: false,
			}),
			makeSession({
				id: "s-conflict-idle",
				status: "pr_open",
				displayStatus: "Merge conflicts",
				kanbanColumn: "validating",
				activity: { state: "idle", lastActivityAt: "2026-12-10T10:00:00Z" },
			}),
			makeSession({
				id: "s-branch-conflict-idle",
				status: "idle",
				kanbanColumn: "building",
				branchState: { commits: 1, unpushed: 0, behind: 1, conflicts: true },
				activity: { state: "idle", lastActivityAt: "2026-12-10T10:00:00Z" },
			}),
			makeSession({
				id: "s-pr-conflict-idle",
				status: "pr_open",
				kanbanColumn: "validating",
				prs: [makePR({ mergeability: "conflicting" })],
				activity: { state: "idle", lastActivityAt: "2026-12-10T10:00:00Z" },
			}),
			makeSession({
				id: "s-awaiting-review",
				status: "review_pending",
				displayStatus: "Awaiting review",
				kanbanColumn: "needs_review",
			}),
			makeSession({
				id: "s-review-failed",
				status: "pr_open",
				displayStatus: "Review failed",
				kanbanColumn: "validating",
			}),
			// Ready to merge lane
			makeSession({ id: "s-approved", status: "approved", displayStatus: "Approved", kanbanColumn: "ready" }),
			makeSession({ id: "s-mergeable", status: "mergeable", displayStatus: "Mergeable", kanbanColumn: "ready" }),
			makeSession({ id: "s-merged", status: "merged", displayStatus: "Merged", kanbanColumn: "ready" }),
			makeSession({ id: "s-closed", status: "exited", displayStatus: "Closed without merge", kanbanColumn: "needs_review" }),
		];

		const crewJobs: CrewJob[] = [
			makeCrewJob({
				id: "job-plan",
				title: "Dark mode for the editor",
				phase: "awaiting_approval",
				seats: [{ memberId: "captain", state: "waiting", waiting: { kind: "approval" } }],
			}),
			makeCrewJob({
				id: "job-input",
				title: "Payment webhook retries",
				phase: "running",
				seats: [{ memberId: "builder", state: "waiting", waiting: { kind: "input" } }],
			}),
			makeCrewJob({
				id: "job-working",
				title: "Search indexing",
				phase: "running",
				seats: [{ memberId: "builder", state: "working" }],
			}),
		];

		const workspace: WorkspaceSummary = {
			id: "ao-demo",
			name: "ao-demo",
			path: "/repos/ao-demo",
			kind: "single_repo",
			sessions,
		};

		const adapted = adaptShellBoardSessions({
			workspaces: [workspace],
			projectId: "ao-demo",
			activeSessions: sessions,
			crewCards: makeCrewCards(crewJobs),
		});

		const lanes = laneMap(adapted);
		const expectedNeedsYou = needsYouForProject([workspace], "ao-demo", { "ao-demo": crewJobs });

		expect(lanes.needs_review).toHaveLength(expectedNeedsYou.length);
		expect(lanes.needs_review).toEqual([
			"crew-job:job-plan",
			"crew-job:job-input",
			"s-question-building",
			"s-blocked-validating",
			"s-ci-autofix-off",
			"s-conflict-idle",
			"s-branch-conflict-idle",
			"s-pr-conflict-idle",
			"s-awaiting-review",
			"s-review-failed",
		]);
		expect(lanes.building).toEqual([
			"crew-job:job-working",
			"s-work",
			"s-no-signal",
			"s-exited-no-pr",
			"s-conflict-active",
		]);
		expect(lanes.validating).toEqual([
			"s-review-sched",
			"s-ci-autofix-on",
			"s-ci-autofix-default",
			"s-changes-req",
			"s-addressing",
			"s-draft-in-rev",
			"s-base-pr",
		]);
		expect(lanes.ready).toEqual([
			"s-approved",
			"s-mergeable",
			"s-merged",
			"s-closed",
		]);
	});

	it("deduplicates backing crew seat sessions so a crew card is never shown twice", () => {
		const seatSession = makeSession({
			id: "seat-builder",
			status: "needs_input",
			displayStatus: "Needs input",
			activity: { state: "waiting_input", lastActivityAt: "2026-12-10T10:00:00Z" },
		});
		const standaloneWorker = makeSession({
			id: "s-worker",
			status: "working",
			kanbanColumn: "building",
		});
		const job = makeCrewJob({
			id: "job-1",
			phase: "running",
			seats: [{ memberId: "builder", sessionId: "seat-builder", state: "waiting", waiting: { kind: "input" } }],
		});
		const workspace: WorkspaceSummary = {
			id: "ao-demo",
			name: "ao-demo",
			path: "/repos/ao-demo",
			kind: "single_repo",
			sessions: [seatSession, standaloneWorker],
		};

		const adapted = adaptShellBoardSessions({
			workspaces: [workspace],
			projectId: "ao-demo",
			activeSessions: [seatSession, standaloneWorker],
			crewCards: makeCrewCards([job]),
		});

		const lanes = laneMap(adapted);
		expect(lanes.needs_review).toEqual(["crew-job:job-1"]);
		expect(lanes.building).toEqual(["s-worker"]);
		expect(adapted.find((s) => s.id === "seat-builder")).toBeUndefined();
	});

	it("keeps a live merge-conflict session with an active agent in Working even when scmStatus is pr_open or review_pending", () => {
		const conflictActivePrOpen = makeSession({
			id: "s-pr-conf-work",
			status: "working",
			scmStatus: "pr_open",
			displayStatus: "Merge conflicts",
			kanbanColumn: "needs_review",
			prs: [makePR({ mergeability: "conflicting" })],
			activity: { state: "active", lastActivityAt: "2026-12-10T10:00:00Z" },
		});
		const conflictActiveReviewPending = makeSession({
			id: "s-review-conf-work",
			status: "working",
			scmStatus: "review_pending",
			displayStatus: "Merge conflicts",
			kanbanColumn: "needs_review",
			prs: [makePR({ mergeability: "conflicting" })],
			activity: { state: "active", lastActivityAt: "2026-12-10T10:00:00Z" },
		});
		const workspace: WorkspaceSummary = {
			id: "ao-demo",
			name: "ao-demo",
			path: "/repos/ao-demo",
			kind: "single_repo",
			sessions: [conflictActivePrOpen, conflictActiveReviewPending],
		};

		const adapted = adaptShellBoardSessions({
			workspaces: [workspace],
			projectId: "ao-demo",
			activeSessions: [conflictActivePrOpen, conflictActiveReviewPending],
			crewCards: makeCrewCards([]),
		});

		expect(laneMap(adapted).building).toEqual(["s-pr-conf-work", "s-review-conf-work"]);
		expect(laneMap(adapted).validating).toEqual([]);
		expect(laneMap(adapted).needs_review).toEqual([]);
	});
});
