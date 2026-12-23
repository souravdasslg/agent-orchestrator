// Fork addition (Plans). Sample Plans engine for browser preview and canvas
// checks, with invented fixtures shaped like the seven approved boards and a
// steppable clock exposed at window.__aoPlansFake.

import { AoError } from "../../../../../packages/shared/telemetry/ao-error";
import { onPreviewCrewPlanApproved } from "../crew/preview-approval-bus";
import type { PlanChangeEvent, PlanDetail, PlanMemberFace, PlanSummary, StepEvidenceResponse } from "./plans-types";
import { buildFixtureStepEvidence, buildStructuredCsvExportPlan } from "./structured-plan-fixtures";

const FACE_CAPTAIN: PlanMemberFace = { id: "captain", name: "Captain", role: "captain", look: "violet.conductor" };
const FACE_DESIGNER: PlanMemberFace = { id: "designer", name: "Designer", role: "member", look: "rose.beret" };
const FACE_BUILDER: PlanMemberFace = { id: "builder", name: "Builder", role: "member", look: "amber.goggles" };
const FACE_QA: PlanMemberFace = { id: "qa", name: "QA", role: "member", look: "teal.loupe" };
const FACE_REVIEWER: PlanMemberFace = { id: "reviewer", name: "Reviewer", role: "member", look: "green.visor" };
const FACE_PM: PlanMemberFace = { id: "pm", name: "PM", role: "member", look: "gold.glasses" };

export type PlansFakeScenario = "default" | "empty" | "states";

function isoAt(baseMs: number, offsetSec: number): string {
	return new Date(baseMs + offsetSec * 1000).toISOString();
}

function buildDefaultPlans(baseMs: number): PlanDetail[] {
	// Anchor at 14:32:28 local-style offset for clean readable timestamps.
	const start = baseMs - (6 * 60 + 38) * 1000; // 6m 38s ago
	const crewStart = baseMs - (7 * 60 + 32) * 1000; // 7m 32s ago
	const handoffAt = crewStart + (3 * 60 + 20) * 1000;

	return [
		// 1. Waiting for you (Crew job, matching crew-fake's seeded "job-1" on ao-demo)
		{
			id: "crew.job-1",
			source: "crew",
			title: "Dark mode for the editor",
			projectId: "ao-demo",
			projectName: "ao-demo",
			jobId: "job-1",
			state: "waiting",
			current: "",
			done: 0,
			total: 4,
			startedAt: isoAt(baseMs, -120),
			updatedAt: isoAt(baseMs, -120),
			faces: [FACE_CAPTAIN, FACE_PM],
			stepStates: ["pending", "pending", "pending", "pending"],
			explanation: "Plan from Captain",
			proposalText: "Read the design frame, implement the dark tokens, verify contrast, and review before PR.",
			steps: [
				{ index: 1, text: "Read the Figma frame and post the dark palette", status: "pending", owner: FACE_DESIGNER, addedAtRevision: 1 },
				{ index: 2, text: "Add a Dark theme setting and the editor colours", status: "pending", owner: FACE_BUILDER, addedAtRevision: 1 },
				{ index: 3, text: "Check contrast and both themes", status: "pending", owner: FACE_QA, addedAtRevision: 1 },
				{ index: 4, text: "Read the branch before the PR", status: "pending", owner: FACE_REVIEWER, standbyNote: "Reviewer is called last", addedAtRevision: 1 },
			],
			revision: 1,
			revisions: [{ revision: 1, recordedAt: isoAt(baseMs, -120), stepCount: 4, added: 0, dropped: 0 }],
		},
		// 2. Running: AO session (Claude) — primary board reference
		{
			id: "session.ao-demo-1",
			source: "session",
			title: "Dark mode toggle",
			projectId: "ao-demo",
			projectName: "ao-demo",
			sessionId: "ao-demo-1",
			harness: "claude-code",
			state: "running",
			current: "Switch the editor colours with the theme",
			done: 3,
			total: 7,
			startedAt: new Date(start).toISOString(),
			updatedAt: isoAt(baseMs, -40),
			stepStates: ["completed", "completed", "completed", "in_progress", "pending", "pending", "pending"],
			explanation: "Keeping the light theme as the default. Dark follows the system setting until you pick one.",
			steps: [
				{ index: 1, text: "Read the theme code in src/theme", status: "completed", startedAt: isoAt(start, 0), endedAt: isoAt(start, 48), addedAtRevision: 1 },
				{ index: 2, text: "Add a dark palette to tokens.css", status: "completed", startedAt: isoAt(start, 48), endedAt: isoAt(start, 178), addedAtRevision: 1 },
				{ index: 3, text: "Add the Appearance setting", status: "completed", startedAt: isoAt(start, 178), endedAt: isoAt(start, 273), addedAtRevision: 1 },
				{ index: 4, text: "Switch the editor colours with the theme", status: "in_progress", startedAt: isoAt(start, 273), endedAt: null, addedAtRevision: 1 },
				{ index: 5, text: "Update the snapshot tests", status: "pending", addedAtRevision: 2, isNew: false },
				{ index: 6, text: "Run typecheck and the test suite", status: "pending", addedAtRevision: 2, isNew: false },
				{ index: 7, text: "Write the PR summary", status: "pending", addedAtRevision: 1 },
			],
			revision: 3,
			revisions: [
				{ revision: 1, recordedAt: isoAt(start, 0), stepCount: 5, added: 0, dropped: 0 },
				{ revision: 2, recordedAt: isoAt(start, 120), stepCount: 7, added: 2, dropped: 0 },
				{ revision: 3, recordedAt: isoAt(start, 273), stepCount: 7, added: 0, dropped: 0, completedSteps: [3] },
			],
		},
		// 3. Running: Crew job (Export CSV)
		{
			id: "crew.export-csv",
			source: "crew",
			title: "Export CSV from reports",
			projectId: "ao-demo",
			projectName: "ao-demo",
			jobId: "export-csv",
			state: "running",
			current: "Add the CSV writer and the Export button",
			done: 1,
			total: 5,
			startedAt: new Date(crewStart).toISOString(),
			updatedAt: isoAt(baseMs, -15),
			approvedAt: new Date(crewStart).toISOString(),
			faces: [FACE_CAPTAIN, FACE_BUILDER, FACE_QA, FACE_REVIEWER],
			pen: { id: "builder", name: "Builder", look: FACE_BUILDER.look, since: new Date(handoffAt).toISOString() },
			stepStates: ["completed", "in_progress", "pending", "pending", "pending"],
			steps: [
				{ index: 1, text: "Read the reports page and agree the CSV columns", status: "completed", owner: FACE_CAPTAIN, startedAt: isoAt(crewStart, 0), endedAt: isoAt(crewStart, 200), addedAtRevision: 1 },
				{ index: 2, text: "Add the CSV writer and the Export button", status: "in_progress", owner: FACE_BUILDER, nextOwner: FACE_QA, penHolder: true, startedAt: isoAt(crewStart, 200), endedAt: null, addedAtRevision: 1 },
				{ index: 3, text: "Test the export with empty and large reports", status: "pending", owner: FACE_QA, addedAtRevision: 1 },
				{ index: 4, text: "Read the branch before the PR", status: "pending", owner: FACE_REVIEWER, standbyNote: "Reviewer is called last", addedAtRevision: 1 },
				{ index: 5, text: "Open the PR from crew/export-csv", status: "pending", owner: FACE_CAPTAIN, addedAtRevision: 1 },
			],
			handoffs: [
				{ afterStepIndex: 1, from: FACE_CAPTAIN, to: FACE_BUILDER, at: new Date(handoffAt).toISOString(), note: "Columns agreed." },
			],
			roomNote: {
				author: FACE_BUILDER,
				text: "Writer is in reports/export.ts. Adding the button next, then @QA.",
				at: isoAt(baseMs, -35),
			},
			revision: 2,
			revisions: [
				{ revision: 1, recordedAt: new Date(crewStart).toISOString(), stepCount: 5, added: 0, dropped: 0 },
				{ revision: 2, recordedAt: new Date(handoffAt).toISOString(), stepCount: 5, added: 0, dropped: 0, completedSteps: [1] },
			],
		},
		// 3a. The crew members' own plans inside the Export CSV job
		{
			id: "session.ao-demo-builder",
			source: "session",
			title: "Builder",
			projectId: "ao-demo",
			projectName: "ao-demo",
			sessionId: "ao-demo-builder",
			jobId: "export-csv",
			member: FACE_BUILDER,
			harness: "claude-code",
			state: "running",
			current: "Add the Export button to the toolbar",
			next: "Show progress while the file is made",
			done: 5,
			total: 8,
			startedAt: isoAt(crewStart, 200),
			updatedAt: isoAt(baseMs, -90),
			lastActiveAt: isoAt(baseMs, -5),
			stepStates: ["completed", "completed", "completed", "completed", "completed", "in_progress", "pending", "pending"],
			steps: [
				{ index: 1, text: "Read src/reports and the column notes", status: "completed", addedAtRevision: 1 },
				{ index: 2, text: "Write the CSV writer", status: "completed", addedAtRevision: 1 },
				{ index: 3, text: "Quote fields that hold commas or line breaks", status: "completed", addedAtRevision: 1 },
				{ index: 4, text: "Stream large reports instead of building one string", status: "completed", addedAtRevision: 1 },
				{ index: 5, text: "Cover the writer with tests", status: "completed", addedAtRevision: 1 },
				{ index: 6, text: "Add the Export button to the toolbar", status: "in_progress", startedAt: isoAt(baseMs, -90), endedAt: null, addedAtRevision: 1 },
				{ index: 7, text: "Show progress while the file is made", status: "pending", addedAtRevision: 1 },
				{ index: 8, text: "Hand over to QA with the test reports", status: "pending", addedAtRevision: 1 },
			],
			revision: 1,
		},
		{
			id: "session.ao-demo-captain",
			source: "session",
			title: "Captain",
			projectId: "ao-demo",
			projectName: "ao-demo",
			sessionId: "ao-demo-captain",
			jobId: "export-csv",
			member: FACE_CAPTAIN,
			harness: "claude-code",
			state: "finished",
			done: 3,
			total: 3,
			startedAt: isoAt(crewStart, 0),
			updatedAt: isoAt(crewStart, 200),
			lastActiveAt: isoAt(crewStart, 210),
			stepStates: ["completed", "completed", "completed"],
			steps: [
				{ index: 1, text: "Read the reports page", status: "completed", addedAtRevision: 1 },
				{ index: 2, text: "Agree the columns with the PM", status: "completed", addedAtRevision: 1 },
				{ index: 3, text: "Hand over to Builder", status: "completed", addedAtRevision: 1 },
			],
			revision: 1,
		},
		// 3b. Stopped with steps left
		{
			id: "session.ao-demo-5",
			source: "session",
			title: "Faster search in the sidebar",
			projectId: "ao-demo",
			projectName: "ao-demo",
			sessionId: "ao-demo-5",
			harness: "claude-code",
			state: "idle",
			next: "Measure it with 5,000 sessions",
			done: 2,
			total: 4,
			startedAt: isoAt(baseMs, -23 * 3600),
			updatedAt: isoAt(baseMs, -22 * 3600),
			lastActiveAt: isoAt(baseMs, -22 * 3600),
			stepStates: ["completed", "completed", "pending", "pending"],
			steps: [
				{ index: 1, text: "Find what makes typing slow", status: "completed", addedAtRevision: 1 },
				{ index: 2, text: "Index titles once instead of on every key", status: "completed", addedAtRevision: 1 },
				{ index: 3, text: "Measure it with 5,000 sessions", status: "pending", addedAtRevision: 1 },
				{ index: 4, text: "Write the PR summary", status: "pending", addedAtRevision: 1 },
			],
			revision: 1,
		},
		// 4. Running: Changed mid-run (Codex session)
		{
			id: "session.docs-site-1",
			source: "session",
			title: "Rewrite the API reference",
			projectId: "docs-site",
			projectName: "docs-site",
			sessionId: "docs-site-1",
			harness: "codex",
			state: "running",
			current: "Generate examples from the OpenAPI file",
			done: 2,
			total: 4,
			startedAt: isoAt(baseMs, -575),
			updatedAt: isoAt(baseMs, -30),
			stepStates: ["completed", "completed", "in_progress", "pending"],
			steps: [
				{ index: 1, text: "List the public endpoints", status: "completed", startedAt: isoAt(baseMs, -575), endedAt: isoAt(baseMs, -435), addedAtRevision: 1 },
				{ index: 2, text: "Draft the auth section", status: "completed", startedAt: isoAt(baseMs, -435), endedAt: isoAt(baseMs, -70), addedAtRevision: 1 },
				{ index: 3, text: "Generate examples from the OpenAPI file", status: "in_progress", startedAt: isoAt(baseMs, -70), endedAt: null, addedAtRevision: 4, isNew: true },
				{ index: 4, text: "Write each endpoint by hand", status: "dropped", addedAtRevision: 1, droppedAtRevision: 4, dropped: true },
				{ index: 5, text: "Check every link", status: "pending", addedAtRevision: 1 },
			],
			revision: 4,
			revisions: [
				{ revision: 1, recordedAt: isoAt(baseMs, -575), stepCount: 4, added: 0, dropped: 0 },
				{ revision: 2, recordedAt: isoAt(baseMs, -435), stepCount: 4, added: 0, dropped: 0, completedSteps: [1] },
				{ revision: 3, recordedAt: isoAt(baseMs, -120), stepCount: 4, added: 0, dropped: 0, completedSteps: [2] },
				{ revision: 4, recordedAt: isoAt(baseMs, -30), stepCount: 4, added: 1, dropped: 1 },
			],
		},
		// 5. Running: Claude Code plan file (100% invented fixture, never copied from real plans)
		{
			id: "cplan.release-checklist",
			source: "claude_plan",
			title: "Release v2 checkout flow",
			filePath: "~/.claude/plans/release-v2-checkout.md",
			state: "running",
			current: "Add coupon validation edge cases",
			done: 3,
			total: 12,
			updatedAt: isoAt(baseMs, -180),
			stepStates: ["completed", "completed", "pending", "completed", "pending", "pending", "pending", "pending", "pending", "pending", "pending", "pending"],
			stages: [
				{
					title: "Stage A",
					subtitle: "cart and pricing rules",
					done: 2,
					total: 3,
					items: [
						{ index: 1, text: "Audit tax calculation for multi-currency carts", fullText: "Audit tax calculation for multi-currency carts and verify rounding rules across EUR and JPY", checked: true },
						{ index: 2, text: "Add tiered shipping thresholds to checkout store", fullText: "Add tiered shipping thresholds to checkout store with unit coverage", checked: true },
						{ index: 3, text: "Add coupon validation edge cases", fullText: "Add coupon validation edge cases for expired codes and minimum basket totals", checked: false, next: true },
					],
				},
				{
					title: "Stage B",
					subtitle: "payment step and receipts",
					done: 1,
					total: 4,
					items: [
						{ index: 4, text: "Wire idempotency keys on submit", fullText: "Wire idempotency keys on submit so double-clicks never charge twice", checked: true },
						{ index: 5, text: "Render itemized receipt preview", fullText: "Render itemized receipt preview with tax breakdown", checked: false },
						{ index: 6, text: "Handle declined card retry inline", fullText: "Handle declined card retry inline without clearing shipping address", checked: false },
						{ index: 7, text: "Add printable order summary view", fullText: "Add printable order summary view", checked: false },
					],
				},
				{
					title: "Stage C",
					subtitle: "verification and metrics",
					done: 0,
					total: 3,
					items: [
						{ index: 8, text: "Run checkout integration suite", fullText: "Run checkout integration suite against sandbox gateway", checked: false },
						{ index: 9, text: "Check keyboard navigation on mobile widths", fullText: "Check keyboard navigation on mobile widths", checked: false },
						{ index: 10, text: "Verify conversion event schema", fullText: "Verify conversion event schema in staging", checked: false },
					],
				},
				{
					title: "Stage D",
					subtitle: "staged rollout",
					done: 0,
					total: 2,
					items: [
						{ index: 11, text: "Enable for 10% traffic slice", fullText: "Enable for 10% traffic slice and watch error rates", checked: false },
						{ index: 12, text: "Promote to 100% and archive legacy flow", fullText: "Promote to 100% and archive legacy flow", checked: false },
					],
				},
			],
			revision: 1,
		},
		// 6. Running: Claude Code task list (flowchart with parallel nodes and join)
		{
			id: "ctasks.workspace-build",
			source: "claude_tasks",
			title: "Workspace build (7 tasks)",
			projectName: "workspace-build",
			state: "running",
			current: "Writing the cache routes…",
			done: 2,
			total: 7,
			startedAt: isoAt(baseMs, -(3 * 3600 + 6 * 60)),
			updatedAt: isoAt(baseMs, -12),
			stepStates: ["completed", "completed", "in_progress", "in_progress", "pending", "pending", "pending"],
			steps: [
				{ index: 1, taskId: "1", text: "Fix live event delivery and stream reconnect", status: "completed", startedAt: isoAt(baseMs, -6600), endedAt: isoAt(baseMs, -4320), addedAtRevision: 1 },
				{ index: 2, taskId: "2", text: "Tokens and icons", status: "completed", startedAt: isoAt(baseMs, -7200), endedAt: isoAt(baseMs, -4080), addedAtRevision: 1 },
				{ index: 3, taskId: "3", text: "Cache management engine", activeForm: "Writing the cache routes…", status: "in_progress", startedAt: isoAt(baseMs, -4320), endedAt: null, addedAtRevision: 1 },
				{ index: 4, taskId: "4", text: "Sidebar and Home", activeForm: "Building the project rows…", status: "in_progress", startedAt: isoAt(baseMs, -2640), endedAt: null, addedAtRevision: 1 },
				{ index: 5, taskId: "5", text: "Detail views and overview page", status: "pending", addedAtRevision: 1 },
				{ index: 6, taskId: "6", text: "Workspace pop-out window", status: "pending", addedAtRevision: 1 },
				{ index: 7, taskId: "7", text: "Verification and report", status: "pending", addedAtRevision: 1 },
			],
			edges: [
				{ fromId: "1", toId: "3" },
				{ fromId: "2", toId: "4" },
				{ fromId: "3", toId: "5" },
				{ fromId: "4", toId: "5" },
				{ fromId: "5", toId: "6" },
				{ fromId: "6", toId: "7" },
			],
			revision: 1,
		},
		// 7. Finished today: Codex session
		{
			id: "session.ao-demo-4",
			source: "session",
			title: "Bump React to 19.2",
			projectId: "ao-demo",
			projectName: "ao-demo",
			sessionId: "ao-demo-4",
			harness: "codex",
			state: "finished",
			current: "",
			done: 6,
			total: 6,
			startedAt: isoAt(baseMs, -1084 - 9000),
			updatedAt: isoAt(baseMs, -9000),
			stepStates: ["completed", "completed", "completed", "completed", "completed", "completed"],
			steps: [
				{ index: 1, text: "Read the React 19.2 notes", status: "completed", startedAt: isoAt(baseMs, -10084), endedAt: isoAt(baseMs, -10012), addedAtRevision: 1 },
				{ index: 2, text: "Bump react and react-dom", status: "completed", startedAt: isoAt(baseMs, -10012), endedAt: isoAt(baseMs, -9972), addedAtRevision: 1 },
				{ index: 3, text: "Fix the two type errors", status: "completed", startedAt: isoAt(baseMs, -9972), endedAt: isoAt(baseMs, -9677), addedAtRevision: 1 },
				{ index: 4, text: "Run the test suite", status: "completed", startedAt: isoAt(baseMs, -9677), endedAt: isoAt(baseMs, -9227), addedAtRevision: 1 },
				{ index: 5, text: "Update the lockfile check", status: "completed", startedAt: isoAt(baseMs, -9227), endedAt: isoAt(baseMs, -9106), addedAtRevision: 1 },
				{ index: 6, text: "Write the PR summary", status: "completed", startedAt: isoAt(baseMs, -9106), endedAt: isoAt(baseMs, -9000), addedAtRevision: 1 },
			],
			revision: 6,
			revisions: [{ revision: 1, recordedAt: isoAt(baseMs, -10084), stepCount: 6, added: 0, dropped: 0 }],
		},
		// 8. Finished today: Claude session
		{
			id: "session.notes-app-1",
			source: "session",
			title: "Add a 404 page",
			projectId: "notes-app",
			projectName: "notes-app",
			sessionId: "notes-app-1",
			harness: "claude-code",
			state: "finished",
			current: "",
			done: 4,
			total: 4,
			startedAt: isoAt(baseMs, -540 - 3600),
			updatedAt: isoAt(baseMs, -3600),
			stepStates: ["completed", "completed", "completed", "completed"],
			steps: [
				{ index: 1, text: "Add NotFound route component", status: "completed", startedAt: isoAt(baseMs, -4140), endedAt: isoAt(baseMs, -4020), addedAtRevision: 1 },
				{ index: 2, text: "Wire catch-all fallback in router", status: "completed", startedAt: isoAt(baseMs, -4020), endedAt: isoAt(baseMs, -3900), addedAtRevision: 1 },
				{ index: 3, text: "Add dark and light styles", status: "completed", startedAt: isoAt(baseMs, -3900), endedAt: isoAt(baseMs, -3720), addedAtRevision: 1 },
				{ index: 4, text: "Verify with router tests", status: "completed", startedAt: isoAt(baseMs, -3720), endedAt: isoAt(baseMs, -3600), addedAtRevision: 1 },
			],
			revision: 4,
			revisions: [{ revision: 1, recordedAt: isoAt(baseMs, -4140), stepCount: 4, added: 0, dropped: 0 }],
		},
		// 9. Older Claude Code plan (>24h, hidden unless older=1)
		{
			id: "cplan.older-migration",
			source: "claude_plan",
			title: "Archive old telemetry tables",
			filePath: "~/.claude/plans/archive-old-telemetry.md",
			state: "idle",
			current: "Verify backup checksums",
			done: 1,
			total: 2,
			updatedAt: isoAt(baseMs, -48 * 3600),
			older: true,
			stepStates: ["completed", "pending"],
			stages: [
				{
					title: "Migration",
					done: 1,
					total: 2,
					items: [
						{ index: 1, text: "Snapshot legacy tables", fullText: "Snapshot legacy tables", checked: true },
						{ index: 2, text: "Verify backup checksums", fullText: "Verify backup checksums", checked: false, next: true },
					],
				},
			],
			revision: 1,
		},
		// 10. Idle session with no plan yet (accessible directly by ID for state testing)
		{
			id: "session.ao-demo-idle",
			source: "session",
			title: "Bump React to 19.2",
			projectId: "ao-demo",
			projectName: "ao-demo",
			sessionId: "ao-demo-idle",
			harness: "codex",
			state: "idle",
			done: 0,
			total: 0,
			startedAt: isoAt(baseMs, -720),
			updatedAt: isoAt(baseMs, -720),
			steps: [],
			revision: 0,
		},
	];
}

function toSummary(d: PlanDetail): PlanSummary {
	const {
		approvedAt: _approvedAt,
		edges: _edges,
		explanation: _explanation,
		graphNote: _graphNote,
		handoffs: _handoffs,
		proposalText: _proposalText,
		revision: _revision,
		revisions: _revisions,
		roomNote: _roomNote,
		stages: _stages,
		steps: _steps,
		...summary
	} = d;
	return summary;
}

function recomputePlan(plan: PlanDetail): void {
	if (!plan.steps) return;
	const active = plan.steps.filter((s) => !s.dropped);
	plan.total = active.length;
	plan.done = active.filter((s) => s.status === "completed").length;
	plan.stepStates = active.map((s) => s.status);
	const running = active.find((s) => s.status === "in_progress");
	plan.current = running ? running.activeForm || running.text : "";
}

export class PlansFake {
	private readonly clock: () => number;
	private scenario: PlansFakeScenario = "default";
	private plans: Map<string, PlanDetail>;
	private listeners = new Set<(ev: PlanChangeEvent) => void>();

	constructor(clock: () => number = () => Date.now()) {
		this.clock = clock;
		this.plans = new Map();
		this.reset();
	}

	now(): number {
		return this.clock();
	}

	reset(): void {
		this.plans.clear();
		if (this.scenario !== "empty") {
			for (const p of buildDefaultPlans(this.clock())) {
				this.plans.set(p.id, structuredClone(p));
			}
		}
		this.emit("");
	}

	loadPlans(details: readonly PlanDetail[]): void {
		this.plans.clear();
		for (const p of details) {
			this.plans.set(p.id, structuredClone(p));
		}
		this.emit("");
	}

	upsertPlan(detail: PlanDetail): void {
		this.plans.set(detail.id, structuredClone(detail));
		this.emit(detail.id);
	}

	setScenario(scenario: PlansFakeScenario): void {
		this.scenario = scenario;
		this.reset();
	}

	async list(opts?: { projectId?: string; older?: boolean; source?: "ao" | "all" }): Promise<PlanSummary[]> {
		const out: PlanSummary[] = [];
		for (const p of this.plans.values()) {
			if (p.id === "session.ao-demo-idle" && this.scenario !== "states") continue;
			if (p.older && !opts?.older) continue;
			if (opts?.source === "ao" && p.source !== "session" && p.source !== "crew") continue;
			if (opts?.projectId && p.projectId !== opts.projectId) continue;
			out.push(structuredClone(toSummary(p)));
		}
		return out;
	}

	async get(planId: string): Promise<PlanDetail> {
		const found = this.plans.get(planId);
		if (!found) {
			throw new AoError("PLAN_NOT_FOUND", `Unknown plan "${planId}"`);
		}
		return structuredClone(found);
	}

	async getStepEvidence(planId: string, stepId: string): Promise<StepEvidenceResponse> {
		return buildFixtureStepEvidence(planId, stepId, this.clock());
	}

	async approveStructuredPlan(planId: string): Promise<void> {
		const plan = this.plans.get(planId);
		if (!plan?.structuredPlan) return;
		const now = new Date(this.clock()).toISOString();
		plan.structuredPlan.state = "running";
		plan.structuredPlan.approvedRevision = plan.structuredPlan.revision;
		plan.structuredPlan.approvedAt = now;
		plan.structuredPlan.pendingChangeRevision = 0;
		plan.pendingChangePlan = undefined;
		plan.pendingChange = false;
		plan.state = "running";
		plan.approvedAt = now;
		plan.updatedAt = now;
		const first = plan.structuredPlan.steps[0];
		if (first && first.state === "pending") {
			first.state = "running";
			first.startedAt = now;
		}
		this.emit(planId);
	}

	async decideStructuredCheck(planId: string, checkId: string, decision: "accept" | "tick"): Promise<void> {
		const plan = this.plans.get(planId);
		if (!plan?.structuredPlan) return;
		const now = new Date(this.clock()).toISOString();
		for (const step of plan.structuredPlan.steps) {
			for (const ck of step.checks) {
				if (ck.id !== checkId) continue;
				ck.state = decision === "accept" ? "accepted" : "checked";
				ck.decidedBy = "user";
				ck.decidedAt = now;
			}
		}
		this.recomputeStructured(plan, now);
		this.emit(planId);
	}

	async sendBackStructuredStep(planId: string, stepId: string, note?: string): Promise<void> {
		const plan = this.plans.get(planId);
		if (!plan?.structuredPlan) return;
		const now = new Date(this.clock()).toISOString();
		for (const step of plan.structuredPlan.steps) {
			if (step.id !== stepId) continue;
			step.state = "running";
			step.tries += 1;
			if (note) step.note = note;
			for (const ck of step.checks) {
				if (ck.state === "failed") ck.state = "pending";
			}
		}
		this.recomputeStructured(plan, now);
		this.emit(planId);
	}

	loadStructuredShowcase(): void {
		const baseMs = this.clock();
		this.loadPlans([
			buildStructuredCsvExportPlan("waiting", { baseMs }),
			buildStructuredCsvExportPlan("running", { baseMs }),
			buildStructuredCsvExportPlan("failed", { baseMs }),
			buildStructuredCsvExportPlan("finished", { baseMs }),
		]);
	}

	private recomputeStructured(plan: PlanDetail, now: string): void {
		const sp = plan.structuredPlan;
		if (!sp) return;
		const failedIds = new Set<string>();
		for (const st of sp.steps) {
			const hasFailed = st.checks.some((c) => c.state === "failed");
			const allClosed = st.checks.length > 0 && st.checks.every((c) => c.state === "checked" || c.state === "accepted");
			const anyAccepted = st.checks.some((c) => c.state === "accepted");
			if (hasFailed) {
				st.state = "failed";
				failedIds.add(st.id);
			} else if (allClosed) {
				st.state = anyAccepted ? "accepted" : "checked";
				st.checkedAt = st.checkedAt ?? now;
			}
		}
		for (const st of sp.steps) {
			if (st.state === "blocked" && !st.needs.some((n) => failedIds.has(n))) {
				st.state = "pending";
			} else if (st.state === "pending" && st.needs.some((n) => failedIds.has(n))) {
				st.state = "blocked";
			}
		}
		const done = sp.steps.filter((s) => s.state === "checked" || s.state === "accepted").length;
		const failedStep = sp.steps.find((s) => s.state === "failed");
		plan.done = done;
		plan.total = sp.steps.length;
		plan.hasFailedGate = Boolean(failedStep);
		plan.failedStepId = failedStep?.id;
		plan.failedStepPos = failedStep ? failedStep.position + 1 : undefined;
		plan.failedChecks = sp.steps.reduce((acc, s) => acc + s.checks.filter((c) => c.state === "failed").length, 0);
		if (done === sp.steps.length && sp.steps.length > 0) {
			sp.state = "finished";
			plan.state = "finished";
		} else if (sp.state !== "proposed") {
			sp.state = "running";
			plan.state = "running";
		}
		plan.updatedAt = now;
	}

	subscribe(listener: (ev: PlanChangeEvent) => void, _opts?: { source?: "ao" | "all" }): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	isStreamConnected(): boolean {
		return true;
	}

	async approveCrewPlan(jobId: string): Promise<void> {
		const id = jobId.startsWith("crew.") ? jobId : `crew.${jobId}`;
		const plan = this.plans.get(id);
		if (!plan || plan.source !== "crew" || plan.state !== "waiting") return;
		const nowIso = new Date(this.clock()).toISOString();
		plan.state = "running";
		plan.approvedAt = nowIso;
		plan.updatedAt = nowIso;
		if (plan.steps && plan.steps.length > 0) {
			plan.steps[0].status = "in_progress";
			plan.steps[0].startedAt = nowIso;
			recomputePlan(plan);
		}
		this.emit(id);
	}

	/** Completes the current step of the given plan using the real wall clock (never faster than real time). */
	step(planId = "session.ao-demo-1"): PlanDetail | null {
		const nowIso = new Date(this.clock()).toISOString();
		const plan = this.plans.get(planId);
		if (!plan || !plan.steps) {
			this.emit("");
			return null;
		}
		const activeIdx = plan.steps.findIndex((s) => s.status === "in_progress");
		if (activeIdx >= 0) {
			plan.steps[activeIdx].status = "completed";
			plan.steps[activeIdx].endedAt = nowIso;
			const nextPending = plan.steps.findIndex((s, i) => i > activeIdx && s.status === "pending");
			if (nextPending >= 0) {
				plan.steps[nextPending].status = "in_progress";
				plan.steps[nextPending].startedAt = nowIso;
				plan.steps[nextPending].endedAt = null;
			} else {
				plan.state = "finished";
			}
			recomputePlan(plan);
			plan.updatedAt = nowIso;
			plan.revision += 1;
			plan.revisions = [
				...(plan.revisions ?? []),
				{
					revision: plan.revision,
					recordedAt: nowIso,
					stepCount: plan.total,
					added: 0,
					dropped: 0,
					completedSteps: [plan.steps[activeIdx].index],
				},
			];
		}
		this.emit(planId);
		return structuredClone(plan);
	}

	private emit(planId: string): void {
		for (const listener of this.listeners) {
			listener({ planId });
		}
	}
}

let singletonFake: PlansFake | null = null;

export function getSharedPlansFake(): PlansFake {
	if (!singletonFake) {
		singletonFake = new PlansFake();
		onPreviewCrewPlanApproved((jobId) => {
			void singletonFake?.approveCrewPlan(jobId);
		});
		if (typeof window !== "undefined") {
			(window as unknown as { __aoPlansFake?: PlansFake }).__aoPlansFake = singletonFake;
		}
	}
	return singletonFake;
}
