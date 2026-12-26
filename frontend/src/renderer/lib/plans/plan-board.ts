// Fork addition (Plans): turns the flat plan list into pieces of work, each shown once and with the agents that are on it.
import { readCrewPref, writeCrewPref } from "../crew/crew-prefs";
import type { NeedsYouItem } from "../shell/needs-you";
import type { PlanDetail, PlanStepStatus, PlanSummary, PlanTimedStep } from "./plans-types";

export type PlanAsk = "approve" | "answer" | "check";

export interface PlanWork {
	plan: PlanSummary;
	/** The crew members' own plans, for a crew job. */
	members: PlanSummary[];
	ask?: PlanAsk;
}

export interface PlanBoardGroups {
	needs: PlanWork[];
	working: PlanWork[];
	stopped: PlanWork[];
	finished: PlanSummary[];
	/** Plan files that hold text but no steps. */
	files: PlanSummary[];
	older: PlanSummary[];
}

const ASKS: Partial<Record<NeedsYouItem["group"], PlanAsk>> = { crew_plan: "approve", plan_gate: "check", input: "answer" };

function askFor(plan: PlanSummary, needsYou: readonly NeedsYouItem[]): PlanAsk | undefined {
	if (plan.state === "waiting") return "approve";
	const item = needsYou.find(
		(n) =>
			ASKS[n.group] &&
			(n.planId === plan.id || (plan.jobId ? n.jobId === plan.jobId : Boolean(plan.sessionId) && n.sessionId === plan.sessionId)),
	);
	if (item) return ASKS[item.group];
	return plan.hasFailedGate ? "check" : undefined;
}

const lastTouched = (plan: PlanSummary) => Date.parse(plan.lastActiveAt ?? plan.updatedAt ?? "") || 0;

export function groupPlans(plans: readonly PlanSummary[], needsYou: readonly NeedsYouItem[] = []): PlanBoardGroups {
	const jobs = new Set(plans.filter((p) => p.source === "crew" && p.jobId).map((p) => p.jobId));
	const membersByJob = new Map<string, PlanSummary[]>();
	const groups: PlanBoardGroups = { needs: [], working: [], stopped: [], finished: [], files: [], older: [] };

	for (const plan of plans) {
		if (!plan.member || !plan.jobId || !jobs.has(plan.jobId)) continue;
		membersByJob.set(plan.jobId, [...(membersByJob.get(plan.jobId) ?? []), plan]);
	}
	for (const plan of plans) {
		if (plan.member && jobs.has(plan.jobId)) continue;
		if (plan.source === "claude_plan" && plan.total === 0 && !plan.readError) {
			if (!plan.older) groups.files.push(plan);
			continue;
		}
		if (plan.older) {
			groups.older.push(plan);
			continue;
		}
		if (plan.state === "finished") {
			groups.finished.push(plan);
			continue;
		}
		const members = plan.source === "crew" && plan.jobId ? orderMembers(plan, membersByJob.get(plan.jobId) ?? []) : [];
		const work: PlanWork = { plan, members, ask: askFor(plan, needsYou) };
		if (work.ask) groups.needs.push(work);
		else if (plan.state === "running") groups.working.push(work);
		else groups.stopped.push(work);
	}
	groups.stopped.sort((a, b) => lastTouched(b.plan) - lastTouched(a.plan));
	return groups;
}

/** Working members first, then those with steps left, then those that are done. */
function orderMembers(job: PlanSummary, members: readonly PlanSummary[]): PlanSummary[] {
	const seat = new Map((job.faces ?? []).map((face, i) => [face.id, i]));
	const rank = (p: PlanSummary) => (p.state === "running" ? 0 : p.state === "finished" ? 2 : 1);
	return [...members].sort((a, b) => rank(a) - rank(b) || (seat.get(a.member?.id ?? "") ?? 99) - (seat.get(b.member?.id ?? "") ?? 99));
}

export interface BoardStep {
	key: string;
	text: string;
	status: Exclude<PlanStepStatus, "dropped">;
	startedAt?: string | null;
	owner?: PlanTimedStep["owner"];
	failed?: boolean;
}

/** Every step of a plan in one shape, whatever kind of plan it is. */
export function boardSteps(detail: PlanDetail | undefined): BoardStep[] {
	if (!detail) return [];
	if (detail.stages?.length) {
		return detail.stages.flatMap((stage) =>
			stage.items.map((item) => ({ key: `${item.index}`, text: item.text, status: item.checked ? ("completed" as const) : ("pending" as const) })),
		);
	}
	const failed = new Set(detail.structuredPlan?.steps.filter((s) => s.state === "failed").map((s) => s.id));
	return (detail.steps ?? []).flatMap((step) =>
		step.dropped || step.status === "dropped"
			? []
			: [
					{
						key: step.taskId || `${step.index}-${step.text}`,
						text: step.text,
						status: step.status,
						startedAt: step.startedAt,
						owner: step.owner,
						failed: Boolean(step.taskId && failed.has(step.taskId)),
					},
				],
	);
}

/** Whether the steps depend on each other enough for a graph to say more than a list. */
export function hasStepGraph(detail: Pick<PlanDetail, "edges" | "steps">): boolean {
	const edges = detail.edges?.length ?? 0;
	return edges >= 2 && edges * 4 >= (detail.steps?.length ?? 0);
}

/** The step to open in an agent's bar: the one in progress, else the first that is left. */
export function currentStepIndex(states: readonly PlanStepStatus[]): number {
	const now = states.indexOf("in_progress");
	return now >= 0 ? now : states.indexOf("pending");
}

const FOLDED_KEY = "ao.plans.folded";

export function readFoldedPlans(): ReadonlySet<string> {
	try {
		const saved: unknown = JSON.parse(readCrewPref(FOLDED_KEY) ?? "[]");
		return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : []);
	} catch {
		return new Set();
	}
}

export function saveFoldedPlans(ids: ReadonlySet<string>): void {
	writeCrewPref(FOLDED_KEY, JSON.stringify([...ids].slice(-100)));
}
