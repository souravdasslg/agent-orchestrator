// Fork addition (Plans): structured plan fixtures matching the Look A and link boards ("Add CSV export" on ao-demo).
import type { PlanDetail, StepEvidenceResponse, StructuredPlan } from "./plans-types";

export type StructuredPlanMoment = "waiting" | "running" | "failed" | "finished";

const CSV_DRAFT_MD = `---
id: F-12
title: CSV export
status: planned
owner: pm
part_of: F-3
needs: [F-14]
---

## Why

People copy report tables into spreadsheets by hand, and big reports break the copy. One Export button gives them a file they can open anywhere.

## Requirements

- R-1 Any report exports as CSV with the columns in docs/csv-columns.md
- R-2 A 50k-row report exports in under 2 seconds
- R-3 An empty report exports the header row only

## Not in this feature

Excel files (see D-4). Scheduled exports belong to F-13.
`;

const CREW_FACES = [
	{ id: "captain", name: "Captain", role: "captain", look: "violet.conductor" },
	{ id: "builder", name: "Builder", role: "builder", look: "mint.engineer" },
	{ id: "designer", name: "Designer", role: "designer", look: "pink.designer" },
	{ id: "qa", name: "QA", role: "qa", look: "amber.tester" },
	{ id: "reviewer", name: "Reviewer", role: "reviewer", look: "blue.reviewer" },
];

function isoAt(baseMs: number, deltaMinutes: number): string {
	return new Date(baseMs + Math.round(deltaMinutes * 60_000)).toISOString();
}

export function buildStructuredCsvExportPlan(
	moment: StructuredPlanMoment,
	opts?: { id?: string; baseMs?: number },
): PlanDetail {
	const baseMs = opts?.baseMs ?? Date.parse("2026-12-18T14:37:00Z");
	const planId = opts?.id ?? `crew.csv-export-${moment}`;
	const nowMin = moment === "waiting" ? -2 : moment === "running" ? 14 : moment === "failed" ? 21 : 32;

	const s1Done = moment !== "waiting";
	const s2Done = moment !== "waiting";
	const s3Done = moment === "failed" || moment === "finished";
	const s3Run = moment === "running";
	const s4Run = moment === "running";
	const s4Fail = moment === "failed";
	const s4Done = moment === "finished";
	const s5Blocked = moment === "failed";
	const s5Done = moment === "finished";
	const s6Done = moment === "finished";

	const exit0 = 0;
	const exit1 = 1;

	const structured: StructuredPlan = {
		id: planId,
		projectId: "ao-demo",
		crewJobId: `csv-export-${moment}`,
		title: "Add CSV export",
		why: "People copy report tables into spreadsheets by hand, and big reports break the copy. One Export button gives them a file they can open anywhere.",
		state: moment === "waiting" ? "proposed" : moment === "finished" ? "finished" : "running",
		revision: moment === "waiting" ? 1 : 2,
		approvedRevision: moment === "waiting" ? 0 : 1,
		proposedBy: "captain",
		approvedAt: moment === "waiting" ? undefined : isoAt(baseMs, 0),
		finishedAt: moment === "finished" ? isoAt(baseMs, 32) : undefined,
		createdAt: isoAt(baseMs, -2),
		updatedAt: isoAt(baseMs, nowMin),
		features: [
			{
				planId,
				featureId: "F-12",
				position: 0,
				relation: "adds",
				draft: CSV_DRAFT_MD,
				area: "reports",
				slug: "csv-export",
				path: "specs/features/reports/csv-export.md",
			},
			{
				planId,
				featureId: "F-3",
				position: 1,
				relation: "changes",
				area: "reports",
				slug: "reports",
				path: "specs/features/reports/reports.md",
			},
		],
		steps: [
			{
				planId,
				id: "step-1",
				position: 0,
				title: "Agree the CSV columns",
				owner: "captain",
				needs: [],
				requirements: ["F-12 R-1"],
				state: s1Done ? "checked" : "pending",
				startedAt: s1Done ? isoAt(baseMs, 0) : undefined,
				ranAt: s1Done ? isoAt(baseMs, 2.2) : undefined,
				checkedAt: s1Done ? isoAt(baseMs, 2.2) : undefined,
				tries: 1,
				checks: [
					{
						id: `${planId}-c1`,
						planId,
						stepId: "step-1",
						position: 0,
						text: "Columns written to docs/csv-columns.md",
						requirement: "F-12 R-1",
						kind: "manual",
						state: s1Done ? "checked" : "pending",
						decidedBy: s1Done ? "user" : undefined,
						decidedAt: s1Done ? isoAt(baseMs, 2.2) : undefined,
					},
				],
			},
			{
				planId,
				id: "step-2",
				position: 1,
				title: "Write the CSV writer",
				owner: "builder",
				needs: ["step-1"],
				requirements: ["F-12 R-1"],
				state: s2Done ? "checked" : "pending",
				startedAt: s2Done ? isoAt(baseMs, 2.2) : undefined,
				ranAt: s2Done ? isoAt(baseMs, 6.3) : undefined,
				checkedAt: s2Done ? isoAt(baseMs, 6.3) : undefined,
				tries: 1,
				checks: [
					{
						id: `${planId}-c2`,
						planId,
						stepId: "step-2",
						position: 0,
						text: "npm test reports/export passes",
						requirement: "F-12 R-1",
						kind: "command",
						proof: "npm test reports/export",
						state: s2Done ? "checked" : "pending",
						evidence: s2Done ? { exitCode: exit0, source: "ao_plan_run", endedAt: isoAt(baseMs, 6.1) } : undefined,
					},
					{
						id: `${planId}-c3`,
						planId,
						stepId: "step-2",
						position: 1,
						text: "Typecheck clean",
						kind: "command",
						proof: "npm run typecheck",
						state: s2Done ? "checked" : "pending",
						evidence: s2Done ? { exitCode: exit0, source: "ao_plan_run", endedAt: isoAt(baseMs, 6.3) } : undefined,
					},
				],
			},
			{
				planId,
				id: "step-3",
				position: 2,
				title: "Add the Export button",
				owner: "designer",
				needs: ["step-1"],
				requirements: ["F-3 R-4"],
				state: s3Done ? "checked" : s3Run ? "running" : "pending",
				startedAt: s3Done || s3Run ? isoAt(baseMs, 2.6) : undefined,
				ranAt: s3Done ? isoAt(baseMs, 17.5) : undefined,
				checkedAt: s3Done ? isoAt(baseMs, 17.5) : undefined,
				tries: 1,
				checks: [
					{
						id: `${planId}-c4`,
						planId,
						stepId: "step-3",
						position: 0,
						text: "e2e export-button.spec passes",
						requirement: "F-3 R-4",
						kind: "command",
						proof: "npx playwright test export-button.spec",
						state: s3Done ? "checked" : "pending",
						evidence: s3Done ? { exitCode: exit0, source: "ao_plan_run", endedAt: isoAt(baseMs, 17.5) } : undefined,
					},
				],
			},
			{
				planId,
				id: "step-4",
				position: 3,
				title: "Stream big reports",
				owner: "builder",
				needs: ["step-2"],
				requirements: ["F-12 R-2"],
				state: s4Done ? "checked" : s4Fail ? "failed" : s4Run ? "running" : "pending",
				startedAt: s4Done || s4Fail || s4Run ? isoAt(baseMs, 6.3) : undefined,
				ranAt: s4Done ? isoAt(baseMs, 24.4) : s4Fail ? isoAt(baseMs, 20.1) : undefined,
				checkedAt: s4Done ? isoAt(baseMs, 24.4) : undefined,
				tries: s4Done ? 2 : 1,
				checks: [
					{
						id: `${planId}-c5`,
						planId,
						stepId: "step-4",
						position: 0,
						text: "50k-row report exports in under 2 s",
						requirement: "F-12 R-2",
						limit: "2 s",
						kind: "command",
						proof: "npm run bench:export",
						state: s4Done ? "checked" : s4Fail ? "failed" : s4Run ? "ran" : "pending",
						evidence: s4Fail
							? { exitCode: exit1, reportedValue: "5.8 s", source: "ao_plan_run", endedAt: isoAt(baseMs, 20.1) }
							: s4Done
								? { exitCode: exit0, reportedValue: "1.4 s", source: "ao_plan_run", endedAt: isoAt(baseMs, 24.4) }
								: s4Run
									? { source: "activity", note: "running" }
									: undefined,
					},
					{
						id: `${planId}-c6`,
						planId,
						stepId: "step-4",
						position: 1,
						text: "Memory stays under 200 MB",
						limit: "200 MB",
						kind: "command",
						proof: "npm run bench:memory",
						state: s4Done || s4Fail ? "checked" : s4Run ? "ran" : "pending",
						evidence:
							s4Done || s4Fail
								? { exitCode: exit0, reportedValue: "146 MB", source: "ao_plan_run", endedAt: isoAt(baseMs, 19.9) }
								: undefined,
					},
				],
			},
			{
				planId,
				id: "step-5",
				position: 4,
				title: "Test empty and huge reports",
				owner: "qa",
				needs: ["step-3", "step-4"],
				requirements: ["F-12 R-2", "F-12 R-3"],
				state: s5Done ? "checked" : s5Blocked ? "blocked" : "pending",
				startedAt: s5Done ? isoAt(baseMs, 24.4) : undefined,
				ranAt: s5Done ? isoAt(baseMs, 28.9) : undefined,
				checkedAt: s5Done ? isoAt(baseMs, 28.9) : undefined,
				tries: 1,
				checks: [
					{
						id: `${planId}-c7`,
						planId,
						stepId: "step-5",
						position: 0,
						text: "export.spec: empty report",
						requirement: "F-12 R-3",
						kind: "command",
						proof: "npm test export.spec -- -g empty",
						state: s5Done ? "checked" : "pending",
					},
					{
						id: `${planId}-c8`,
						planId,
						stepId: "step-5",
						position: 1,
						text: "export.spec: 50k rows",
						requirement: "F-12 R-2",
						kind: "command",
						proof: "npm test export.spec -- -g 50k",
						state: s5Done ? "checked" : "pending",
					},
				],
			},
			{
				planId,
				id: "step-6",
				position: 5,
				title: "Review and open the PR",
				owner: "reviewer",
				needs: ["step-5"],
				requirements: [],
				state: s6Done ? "checked" : "pending",
				startedAt: s6Done ? isoAt(baseMs, 28.9) : undefined,
				ranAt: s6Done ? isoAt(baseMs, 32) : undefined,
				checkedAt: s6Done ? isoAt(baseMs, 32) : undefined,
				tries: 1,
				checks: [
					{
						id: `${planId}-c9`,
						planId,
						stepId: "step-6",
						position: 0,
						text: "Reviewer: matches the approved plan",
						kind: "review",
						state: s6Done ? "checked" : "pending",
					},
					{
						id: `${planId}-c10`,
						planId,
						stepId: "step-6",
						position: 1,
						text: "CI green on the PR",
						kind: "ci",
						proof: "ci/build-and-test",
						state: s6Done ? "checked" : "pending",
					},
				],
			},
		],
	};

	const doneCount = structured.steps.filter((s) => s.state === "checked" || s.state === "accepted").length;
	const failedStep = structured.steps.find((s) => s.state === "failed");

	return {
		id: planId,
		source: "crew",
		title: structured.title,
		projectId: "ao-demo",
		projectName: "ao-demo",
		jobId: structured.crewJobId,
		state: moment === "waiting" ? "waiting" : moment === "finished" ? "finished" : "running",
		current: failedStep?.title ?? structured.steps.find((s) => s.state === "running")?.title ?? "",
		done: doneCount,
		total: structured.steps.length,
		startedAt: moment === "waiting" ? undefined : isoAt(baseMs, 0),
		updatedAt: isoAt(baseMs, nowMin),
		faces: CREW_FACES,
		structured: true,
		hasFailedGate: Boolean(failedStep),
		failedChecks: failedStep ? failedStep.checks.filter((c) => c.state === "failed").length : 0,
		failedStepId: failedStep?.id,
		failedStepPos: failedStep ? failedStep.position + 1 : undefined,
		explanation: structured.why,
		approvedAt: structured.approvedAt,
		revision: structured.revision,
		structuredPlan: structured,
		latestReview:
			moment === "finished"
				? {
						id: `prev-${planId}`,
						planId,
						approvedRevision: 1,
						harness: "claude-code",
						status: "completed",
						verdict: "matches",
						summary: "6 of 6 steps do what the plan said; 10 of 10 checks pass on the final branch.",
						notes: [
							{
								kind: "extra",
								text: "Not in the plan: a progress toast while exporting",
								stepId: "step-3",
							},
						],
						createdAt: isoAt(baseMs, 31),
						endedAt: isoAt(baseMs, 32),
					}
				: undefined,
	};
}

export function buildFixtureStepEvidence(planId: string, stepId: string, baseMs = Date.parse("2026-12-18T14:37:00Z")): StepEvidenceResponse {
	if (stepId === "step-4" && planId.includes("failed")) {
		return {
			planId,
			stepId,
			costNanos: 1_310_000_000,
			inputTokens: 18_400,
			outputTokens: 3_100,
			startedAt: isoAt(baseMs, 6.3),
			endedAt: isoAt(baseMs, 20.1),
			items: [
				{ kind: "check", title: "Check: 50k-row report exports in under 2 s", subtitle: "5.8 s · limit 2 s", status: "fail", timestamp: isoAt(baseMs, 20.1), exitCode: 1 },
				{ kind: "command", title: "npm run bench:export -- --rows 50000", subtitle: "exit 1 · 5.8 s", status: "fail", timestamp: isoAt(baseMs, 20.0), command: "npm run bench:export -- --rows 50000", exitCode: 1 },
				{ kind: "check", title: "Check: memory stays under 200 MB", subtitle: "146 MB", status: "pass", timestamp: isoAt(baseMs, 19.9), exitCode: 0 },
				{ kind: "command", title: "npm run bench:memory -- --rows 50000", subtitle: "exit 0 · 146 MB", status: "pass", timestamp: isoAt(baseMs, 19.8), command: "npm run bench:memory -- --rows 50000", exitCode: 0 },
				{ kind: "file", title: "reports/stream.ts", subtitle: "+131 −20", timestamp: isoAt(baseMs, 19.2), path: "reports/stream.ts", additions: 131, deletions: 20 },
				{ kind: "commit", title: "2c7d0aa Flush the stream after each chunk", timestamp: isoAt(baseMs, 19.0), commitSha: "2c7d0aa" },
			],
		};
	}
	if (stepId === "step-4") {
		return {
			planId,
			stepId,
			costNanos: 840_000_000,
			inputTokens: 12_100,
			outputTokens: 2_200,
			startedAt: isoAt(baseMs, 6.3),
			endedAt: isoAt(baseMs, 14),
			items: [
				{ kind: "command", title: "npm run bench:export -- --rows 50000", subtitle: "running · 0:41", status: "run", timestamp: isoAt(baseMs, 13.8), command: "npm run bench:export -- --rows 50000" },
				{ kind: "file", title: "reports/stream.ts", subtitle: "+84 −12", timestamp: isoAt(baseMs, 12.5), path: "reports/stream.ts", additions: 84, deletions: 12 },
				{ kind: "file", title: "reports/export.ts", subtitle: "+9 −3", timestamp: isoAt(baseMs, 12.3), path: "reports/export.ts", additions: 9, deletions: 3 },
				{ kind: "commit", title: "9b1e0c4 Stream rows in chunks of 1,000", timestamp: isoAt(baseMs, 12.0), commitSha: "9b1e0c4" },
			],
		};
	}
	return {
		planId,
		stepId,
		costNanos: 220_000_000,
		inputTokens: 4_200,
		outputTokens: 900,
		items: [],
	};
}
