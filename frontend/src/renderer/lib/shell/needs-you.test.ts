// @vitest-environment node
// Fork addition (Shell): unit tests for the unified Needs you selector, per-project
// filtering, tray projection, and attention-shortcut stepping.

import { describe, expect, it } from "vitest";
import type { CrewJob } from "../../types/crew";
import type { PullRequestFacts, WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import {
	classifySessionNeedsYou,
	decodeCrewTraySessionId,
	decodePlanGateTraySessionId,
	encodeCrewTraySessionId,
	encodePlanGateTraySessionId,
	isAgentFixingMergeConflict,
	isSessionNeedingYou,
	needsYouCount,
	needsYouForProject,
	needsYouToTraySessions,
	selectNeedsYou,
	stepNeedsYouItem,
} from "./needs-you";

function makeSession(overrides: Partial<WorkspaceSession> & { id: string }): WorkspaceSession {
	return {
		workspaceId: "ao-demo",
		workspaceName: "ao-demo",
		title: overrides.id,
		provider: "codex",
		kind: "worker",
		status: "idle",
		branch: `feat/${overrides.id}`,
		createdAt: "2026-12-09T09:00:00Z",
		updatedAt: "2026-12-09T10:00:00Z",
		prs: [],
		...overrides,
	};
}

function makePR(overrides: Partial<PullRequestFacts> = {}): PullRequestFacts {
	return {
		url: "https://github.com/example/ao-demo/pull/12",
		number: 12,
		state: "open",
		ci: "passing",
		review: "review_required",
		mergeability: "mergeable",
		reviewComments: false,
		updatedAt: "2026-12-09T10:00:00Z",
		...overrides,
	};
}

function makeWorkspace(overrides: Partial<WorkspaceSummary> & { id: string; name: string }): WorkspaceSummary {
	return {
		path: `/repos/${overrides.id}`,
		sessions: [],
		...overrides,
	};
}

function makeCrewJob(overrides: Partial<CrewJob> & { id: string; projectId: string }): CrewJob {
	return {
		title: overrides.id,
		input: { text: "task", links: [] },
		phase: "running",
		seats: [],
		tasks: [],
		branch: `crew/${overrides.id}`,
		latestSequence: 1,
		createdAt: "2026-12-09T09:00:00Z",
		updatedAt: "2026-12-09T10:00:00Z",
		...overrides,
	};
}

describe("classifySessionNeedsYou", () => {
	it.each([
		[
			"question via needs_input status",
			makeSession({ id: "s-q1", status: "needs_input", displayStatus: "Needs input" }),
			{ group: "input", action: "answer", reasonKey: "askedQuestion" },
		],
		[
			"question via waiting_input activity",
			makeSession({ id: "s-q2", status: "working", activity: { state: "waiting_input", lastActivityAt: "2026-12-09T10:00:00Z" } }),
			{ group: "input", action: "answer", reasonKey: "askedQuestion" },
		],
		[
			"permission approval via blocked activity",
			makeSession({ id: "s-q3", status: "working", displayStatus: "Blocked", activity: { state: "blocked", lastActivityAt: "2026-12-09T10:00:00Z" } }),
			{ group: "input", action: "answer", reasonKey: "askedQuestion" },
		],
		[
			"CI failing with auto-fix explicitly off",
			makeSession({ id: "s-ci-off", status: "ci_failed", displayStatus: "CI failing", kanbanColumn: "needs_review", autoInjectCI: false }),
			{ group: "attention", action: "open", reasonKey: "ciFailing" },
		],
		[
			"older daemon ci_failed without displayStatus and auto-fix off",
			makeSession({ id: "s-ci-legacy", status: "ci_failed", autoInjectCI: false }),
			{ group: "attention", action: "open", reasonKey: "ciFailing" },
		],
		[
			"merge conflict with idle agent",
			makeSession({ id: "s-conf-idle", displayStatus: "Merge conflicts", kanbanColumn: "needs_review", activity: { state: "idle", lastActivityAt: "2026-12-09T10:00:00Z" } }),
			{ group: "attention", action: "open", reasonKey: "mergeConflicts" },
		],
		[
			"merge conflict with exited agent",
			makeSession({ id: "s-conf-exit", status: "exited", displayStatus: "Merge conflicts", activity: { state: "exited", lastActivityAt: "2026-12-09T10:00:00Z" } }),
			{ group: "attention", action: "open", reasonKey: "mergeConflicts" },
		],
		[
			"branchState.conflicts with idle agent",
			makeSession({
				id: "s-branch-conf",
				status: "idle",
				branchState: { commits: 2, unpushed: 0, behind: 1, conflicts: true },
				activity: { state: "idle", lastActivityAt: "2026-12-09T10:00:00Z" },
			}),
			{ group: "attention", action: "open", reasonKey: "mergeConflicts" },
		],
		[
			"open PR with conflicting mergeability and idle agent",
			makeSession({
				id: "s-pr-conf",
				status: "pr_open",
				prs: [makePR({ mergeability: "conflicting" })],
				activity: { state: "idle", lastActivityAt: "2026-12-09T10:00:00Z" },
			}),
			{ group: "attention", action: "open", reasonKey: "mergeConflicts" },
		],
		[
			"CI failing with auto-fix on still surfaces an unfixed merge conflict",
			makeSession({
				id: "s-ci-on-conf",
				status: "ci_failed",
				displayStatus: "CI failing",
				autoInjectCI: true,
				branchState: { commits: 1, unpushed: 0, behind: 1, conflicts: true },
				activity: { state: "idle", lastActivityAt: "2026-12-09T10:00:00Z" },
			}),
			{ group: "attention", action: "open", reasonKey: "mergeConflicts" },
		],
		[
			"PR awaiting human review",
			makeSession({ id: "s-review", status: "review_pending", kanbanColumn: "needs_review", displayStatus: "Awaiting review" }),
			{ group: "review", action: "open", reasonKey: "needsReview" },
		],
		[
			"built-in review failed in validating lane",
			makeSession({ id: "s-rev-fail", status: "pr_open", kanbanColumn: "validating", displayStatus: "Review failed" }),
			{ group: "review", action: "open", reasonKey: "needsReview" },
		],
	])("includes %s", (_label, session, expected) => {
		expect(classifySessionNeedsYou(session)).toEqual(expected);
		expect(isSessionNeedingYou(session)).toBe(true);
	});

	it.each([
		[
			"CI failing with auto-fix on",
			makeSession({ id: "ex-ci-on", status: "ci_failed", displayStatus: "CI failing", kanbanColumn: "needs_review", autoInjectCI: true }),
		],
		[
			"CI failing with autoInjectCI omitted (defaults to on)",
			makeSession({ id: "ex-ci-default", status: "ci_failed", displayStatus: "CI failing", kanbanColumn: "needs_review" }),
		],
		[
			"agent actively fixing CI failures",
			makeSession({ id: "ex-fixing-ci", status: "working", displayStatus: "Fixing CI failures", kanbanColumn: "validating", autoInjectCI: false }),
		],
		[
			"merge conflict with active working agent",
			makeSession({
				id: "ex-conf-active",
				status: "working",
				displayStatus: "Merge conflicts",
				kanbanColumn: "needs_review",
				activity: { state: "active", lastActivityAt: "2026-12-09T10:00:00Z" },
			}),
		],
		[
			"branchState.conflicts while provisioning",
			makeSession({
				id: "ex-conf-prov",
				provisionState: "provisioning",
				branchState: { commits: 1, unpushed: 0, behind: 1, conflicts: true },
			}),
		],
		[
			"merge conflict with working status when activity is omitted",
			makeSession({
				id: "ex-conf-working-status",
				status: "working",
				displayStatus: "Merge conflicts",
			}),
		],
		[
			"changes requested",
			makeSession({ id: "ex-changes-req", status: "changes_requested", displayStatus: "Changes requested", kanbanColumn: "needs_review" }),
		],
		[
			"legacy changes_requested without displayStatus",
			makeSession({ id: "ex-changes-legacy", status: "changes_requested" }),
		],
		[
			"agent addressing review comments",
			makeSession({ id: "ex-addressing", status: "working", displayStatus: "Addressing comments", kanbanColumn: "needs_review" }),
		],
		[
			"approved PR in ready lane",
			makeSession({ id: "ex-approved", status: "approved", displayStatus: "Approved", kanbanColumn: "ready" }),
		],
		[
			"mergeable PR in ready lane",
			makeSession({ id: "ex-mergeable", status: "mergeable", displayStatus: "Mergeable", kanbanColumn: "ready" }),
		],
		[
			"merged PR even with stale branch conflicts",
			makeSession({
				id: "ex-merged",
				status: "merged",
				displayStatus: "Merged",
				kanbanColumn: "ready",
				branchState: { commits: 1, unpushed: 0, behind: 2, conflicts: true },
			}),
		],
		[
			"closed without merge",
			makeSession({ id: "ex-closed", status: "exited", displayStatus: "Closed without merge", kanbanColumn: "ready" }),
		],
		[
			"draft PR in needs_review",
			makeSession({ id: "ex-draft", status: "draft", displayStatus: "Draft", kanbanColumn: "needs_review" }),
		],
		[
			"stacked PR waiting on base PR",
			makeSession({ id: "ex-base-pr", status: "pr_open", displayStatus: "Waiting on base PR", kanbanColumn: "needs_review" }),
		],
		[
			"terminated session",
			makeSession({ id: "ex-term", status: "needs_input", displayStatus: "Needs input", isTerminated: true }),
		],
		[
			"archived session",
			makeSession({ id: "ex-archive", status: "needs_input", kanbanColumn: "archive" }),
		],
		[
			"ordinary idle session",
			makeSession({ id: "ex-idle", status: "idle", displayStatus: "Idle", kanbanColumn: "building" }),
		],
	])("excludes %s", (_label, session) => {
		expect(classifySessionNeedsYou(session)).toBeNull();
		expect(isSessionNeedingYou(session)).toBe(false);
	});

	it("reports whether an agent is fixing a merge conflict", () => {
		expect(isAgentFixingMergeConflict(makeSession({ id: "a", activity: { state: "active", lastActivityAt: "" } }))).toBe(true);
		expect(isAgentFixingMergeConflict(makeSession({ id: "b", provisionState: "provisioning" }))).toBe(true);
		expect(isAgentFixingMergeConflict(makeSession({ id: "c", status: "working" }))).toBe(true);
		expect(isAgentFixingMergeConflict(makeSession({ id: "d", status: "working", activity: { state: "idle", lastActivityAt: "" } }))).toBe(false);
		expect(isAgentFixingMergeConflict(makeSession({ id: "e", status: "exited", activity: { state: "exited", lastActivityAt: "" } }))).toBe(false);
	});
});

describe("selectNeedsYou, needsYouCount, and needsYouForProject", () => {
	it("orders crew plans -> input -> attention -> review, newest first, and excludes non-qualifying items", () => {
		const demo = makeWorkspace({
			id: "ao-demo",
			name: "ao-demo",
			sessions: [
				makeSession({ id: "s-rev", title: "Review auth PR", kanbanColumn: "needs_review", displayStatus: "Awaiting review", updatedAt: "2026-12-09T10:09:00Z" }),
				makeSession({ id: "s-conf", title: "Rebase billing", displayStatus: "Merge conflicts", updatedAt: "2026-12-09T10:01:00Z", activity: { state: "idle", lastActivityAt: "2026-12-09T10:01:00Z" } }),
				makeSession({ id: "s-ci-off", title: "Fix flaky tests", displayStatus: "CI failing", autoInjectCI: false, updatedAt: "2026-12-09T10:05:00Z" }),
				makeSession({ id: "s-ci-on", title: "Auto-fixing CI", displayStatus: "CI failing", autoInjectCI: true, updatedAt: "2026-12-09T10:08:00Z" }),
				makeSession({ id: "s-conf-work", title: "Agent fixing conflict", displayStatus: "Merge conflicts", activity: { state: "active", lastActivityAt: "2026-12-09T10:08:00Z" } }),
				makeSession({ id: "s-changes", title: "Changes requested PR", displayStatus: "Changes requested", kanbanColumn: "needs_review" }),
				makeSession({ id: "s-approved", title: "Approved PR", status: "approved", displayStatus: "Approved", kanbanColumn: "ready" }),
				makeSession({ id: "s-q-old", title: "Old question", status: "needs_input", updatedAt: "2026-12-09T10:02:00Z" }),
				makeSession({ id: "s-q-new", title: "New question", status: "needs_input", updatedAt: "2026-12-09T10:06:00Z" }),
				makeSession({ id: "orch", kind: "orchestrator", status: "needs_input" }),
				makeSession({ id: "bot-s", botId: "bot-1", status: "needs_input" }),
			],
		});
		const docs = makeWorkspace({
			id: "docs-site",
			name: "docs-site",
			sessions: [
				makeSession({ id: "s-docs-rev", workspaceId: "docs-site", workspaceName: "docs-site", title: "Docs PR", kanbanColumn: "needs_review", displayStatus: "Awaiting review", updatedAt: "2026-12-09T10:10:00Z" }),
			],
		});
		const jobsByProject: Record<string, CrewJob[]> = {
			"ao-demo": [
				makeCrewJob({ id: "plan-old", projectId: "ao-demo", title: "Old crew plan", phase: "awaiting_approval", updatedAt: "2026-12-09T10:03:00Z" }),
				makeCrewJob({ id: "plan-new", projectId: "ao-demo", title: "New crew plan", phase: "awaiting_approval", updatedAt: "2026-12-09T10:07:00Z" }),
				makeCrewJob({ id: "plan-archived", projectId: "ao-demo", title: "Archived plan", phase: "awaiting_approval", archivedAt: "2026-12-09T10:08:00Z" }),
				makeCrewJob({
					id: "job-done",
					projectId: "ao-demo",
					title: "Done job",
					phase: "done",
					seats: [{ memberId: "builder", state: "waiting", waiting: { kind: "input" } }],
				}),
			],
		};

		const items = selectNeedsYou([demo, docs], jobsByProject);
		expect(items.map((i) => i.id)).toEqual([
			"crew-plan:plan-new",
			"crew-plan:plan-old",
			"session:s-q-new",
			"session:s-q-old",
			"session:s-ci-off",
			"session:s-conf",
			"session:s-docs-rev",
			"session:s-rev",
		]);
		expect(items.map((i) => i.reasonKey)).toEqual([
			"planWaiting",
			"planWaiting",
			"askedQuestion",
			"askedQuestion",
			"ciFailing",
			"mergeConflicts",
			"needsReview",
			"needsReview",
		]);
		expect(needsYouCount([demo, docs], jobsByProject)).toBe(8);
		expect(needsYouForProject([demo, docs], "ao-demo", jobsByProject).map((i) => i.id)).toEqual([
			"crew-plan:plan-new",
			"crew-plan:plan-old",
			"session:s-q-new",
			"session:s-q-old",
			"session:s-ci-off",
			"session:s-conf",
			"session:s-rev",
		]);
		expect(needsYouForProject([demo, docs], "docs-site", jobsByProject).map((i) => i.id)).toEqual([
			"session:s-docs-rev",
		]);
		expect(needsYouForProject([demo, docs], "unknown-project", jobsByProject)).toEqual([]);
	});

	it("includes every waiting crew seat, skips pen/start/standby waits, and deduplicates backing seat sessions", () => {
		const demo = makeWorkspace({
			id: "ao-demo",
			name: "ao-demo",
			sessions: [
				makeSession({ id: "seat-des", status: "needs_input", displayStatus: "Needs input" }),
				makeSession({ id: "seat-cap", status: "needs_input", displayStatus: "Needs input" }),
				makeSession({ id: "other-s", status: "needs_input", displayStatus: "Needs input" }),
			],
		});
		const jobs: CrewJob[] = [
			makeCrewJob({
				id: "job-plan",
				projectId: "ao-demo",
				title: "Checkout redesign",
				phase: "awaiting_approval",
				seats: [{ memberId: "captain", sessionId: "seat-cap", state: "waiting", waiting: { kind: "approval" } }],
			}),
			makeCrewJob({
				id: "job-run",
				projectId: "ao-demo",
				title: "Mobile checkout",
				phase: "running",
				seats: [
					{ memberId: "designer", sessionId: "seat-des", state: "waiting", waiting: { kind: "input" } },
					{ memberId: "qa", state: "waiting" },
					{ memberId: "builder", state: "idle", waiting: { kind: "pen", afterMemberId: "designer" } },
					{ memberId: "reviewer", state: "idle", standby: true, waiting: { kind: "input" } },
				],
			}),
		];

		const items = selectNeedsYou([demo], { "ao-demo": jobs });
		expect(items.map((i) => i.id)).toEqual([
			"crew-plan:job-plan",
			"crew-input:job-run:designer",
			"crew-input:job-run:qa",
			"session:other-s",
		]);
	});

	it("includes standalone quick sessions and does not attach local crew jobs to remote workspaces", () => {
		const standalone = makeWorkspace({
			id: "__standalone__",
			name: "Quick sessions",
			kind: "standalone",
			sessions: [makeSession({ id: "quick-1", workspaceId: "__standalone__", status: "needs_input" })],
		});
		const remote = makeWorkspace({
			id: "ao-demo",
			name: "ao-demo",
			hostId: "host-1",
			sessions: [makeSession({ id: "rem-1", hostId: "host-1", status: "needs_input" })],
		});
		const localJobs = {
			"ao-demo": [makeCrewJob({ id: "local-plan", projectId: "ao-demo", phase: "awaiting_approval" })],
		};

		const items = selectNeedsYou([standalone, remote], localJobs);
		expect(items.map((i) => i.id)).toEqual(["session:host-1:rem-1", "session:quick-1"]);
	});
});

describe("needsYouToTraySessions and crew tray session encoding", () => {
	it("maps all Needs you items into action-zone tray entries and encodes crew plans", () => {
		const demo = makeWorkspace({
			id: "ao-demo",
			name: "ao-demo",
			sessions: [
				makeSession({ id: "s-q", title: "Clarify API", status: "needs_input", updatedAt: "2026-12-09T10:02:00Z" }),
				makeSession({ id: "s-rev", title: "PR ready for review", kanbanColumn: "needs_review", displayStatus: "Awaiting review", updatedAt: "2026-12-09T10:01:00Z" }),
				makeSession({ id: "s-merge", title: "Approved PR", status: "mergeable", displayStatus: "Mergeable", kanbanColumn: "ready" }),
			],
		});
		const jobs = {
			"ao-demo": [makeCrewJob({ id: "j-plan", projectId: "ao-demo", title: "Theme refresh", phase: "awaiting_approval", updatedAt: "2026-12-09T10:03:00Z" })],
		};

		const items = selectNeedsYou([demo], jobs);
		const trayEntries = needsYouToTraySessions(items);
		expect(trayEntries).toEqual([
			{ projectId: "ao-demo", projectName: "ao-demo", sessionId: encodeCrewTraySessionId("j-plan"), title: "Theme refresh", zone: "action" },
			{ projectId: "ao-demo", projectName: "ao-demo", sessionId: "s-q", title: "Clarify API", zone: "action" },
			{ projectId: "ao-demo", projectName: "ao-demo", sessionId: "s-rev", title: "PR ready for review", zone: "action" },
		]);
		expect(decodeCrewTraySessionId(trayEntries[0].sessionId)).toBe("j-plan");
		expect(decodeCrewTraySessionId("s-q")).toBeNull();
		expect(decodeCrewTraySessionId("crew-job:")).toBeNull();
	});
});

describe("stepNeedsYouItem", () => {
	const demo = makeWorkspace({
		id: "ao-demo",
		name: "ao-demo",
		sessions: [
			makeSession({ id: "s-q", status: "needs_input", updatedAt: "2026-12-09T10:02:00Z" }),
			makeSession({ id: "s-rev", kanbanColumn: "needs_review", displayStatus: "Awaiting review", updatedAt: "2026-12-09T10:01:00Z" }),
		],
	});
	const items = selectNeedsYou([demo], {
		"ao-demo": [makeCrewJob({ id: "j-plan", projectId: "ao-demo", phase: "awaiting_approval", updatedAt: "2026-12-09T10:03:00Z" })],
	});

	it("returns undefined for an empty list or when on the sole Needs you item", () => {
		expect(stepNeedsYouItem([], {}, 1)).toBeUndefined();
		expect(stepNeedsYouItem([items[0]], { jobId: "j-plan" }, 1)).toBeUndefined();
		expect(stepNeedsYouItem([items[1]], { sessionId: "s-q" }, -1)).toBeUndefined();
	});

	it("starts at first item going forward and last item going backward when off-item", () => {
		expect(stepNeedsYouItem(items, {}, 1)?.id).toBe("crew-plan:j-plan");
		expect(stepNeedsYouItem(items, {}, -1)?.id).toBe("session:s-rev");
	});

	it("wraps cleanly forward and backward across crew jobs and sessions", () => {
		expect(stepNeedsYouItem(items, { jobId: "j-plan" }, 1)?.id).toBe("session:s-q");
		expect(stepNeedsYouItem(items, { sessionId: "s-q" }, 1)?.id).toBe("session:s-rev");
		expect(stepNeedsYouItem(items, { sessionId: "s-rev" }, 1)?.id).toBe("crew-plan:j-plan");
		expect(stepNeedsYouItem(items, { jobId: "j-plan" }, -1)?.id).toBe("session:s-rev");
	});
});

describe("plan_gate items in Needs you", () => {
	it("surfaces plans with failed checks and maps them cleanly to tray entries", () => {
		const demo = makeWorkspace({ id: "ao-demo", name: "ao-demo", sessions: [] });
		const items = selectNeedsYou(
			[demo],
			{},
			[
				{
					id: "crew.job-csv",
					source: "crew",
					title: "Add CSV export",
					projectId: "ao-demo",
					state: "running",
					done: 3,
					total: 6,
					updatedAt: "2026-12-18T14:58:00Z",
					structured: true,
					hasFailedGate: true,
					failedChecks: 1,
					failedStepId: "step-4",
					failedStepPos: 4,
				},
				{
					id: "session.healthy",
					source: "session",
					title: "Healthy plan",
					projectId: "ao-demo",
					state: "running",
					done: 1,
					total: 2,
					structured: true,
					hasFailedGate: false,
				},
			],
		);

		expect(items).toHaveLength(1);
		expect(items[0]).toMatchObject({
			id: "plan-gate:crew.job-csv",
			group: "plan_gate",
			reasonKey: "checkFailed",
			title: "Step 4 can't close · Add CSV export",
			planId: "crew.job-csv",
			stepId: "step-4",
			stepPos: 4,
		});

		const tray = needsYouToTraySessions(items);
		expect(tray).toHaveLength(1);
		expect(tray[0]?.sessionId).toBe(encodePlanGateTraySessionId("crew.job-csv", "step-4"));
		expect(decodePlanGateTraySessionId(tray[0]?.sessionId ?? "")).toEqual({
			planId: "crew.job-csv",
			stepId: "step-4",
		});
	});

	it("steps cleanly past a plan_gate sharing sessionId or jobId without looping", () => {
		const demo = makeWorkspace({
			id: "ao-demo",
			name: "ao-demo",
			sessions: [makeSession({ id: "s-1", status: "needs_input", updatedAt: "2026-12-18T14:57:00Z" })],
		});
		const items = selectNeedsYou(
			[demo],
			{},
			[
				{
					id: "session.s-1",
					source: "session",
					title: "CSV plan",
					projectId: "ao-demo",
					sessionId: "s-1",
					state: "running",
					done: 1,
					total: 2,
					updatedAt: "2026-12-18T14:58:00Z",
					structured: true,
					hasFailedGate: true,
					failedChecks: 1,
					failedStepId: "step-2",
					failedStepPos: 2,
				},
			],
		);
		expect(items.map((i) => i.id)).toEqual(["plan-gate:session.s-1", "session:s-1"]);
		expect(stepNeedsYouItem(items, { planId: "session.s-1" }, 1)?.id).toBe("session:s-1");
		expect(stepNeedsYouItem(items, { sessionId: "s-1" }, 1)?.id).toBe("plan-gate:session.s-1");
	});
});
