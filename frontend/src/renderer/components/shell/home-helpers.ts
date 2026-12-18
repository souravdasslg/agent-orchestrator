// Fork addition (Shell). Pure formatting and view-model helpers for Home.

import type { PlanSummary } from "../../lib/plans/plans-types";
import type { NeedsYouItem, NeedsYouReasonKey } from "../../lib/shell/needs-you";

export type HomeGreetingKey =
	| "shell.home.greetingMorning"
	| "shell.home.greetingAfternoon"
	| "shell.home.greetingEvening";

export type HomeNeedsYouActionKey =
	| "shell.home.reviewPlan"
	| "shell.home.openPlan"
	| "shell.home.answer"
	| "shell.home.fixChecks"
	| "shell.home.reviewChanges"
	| "shell.home.open";

export type HomeNeedsYouReasonLabelKey =
	| "shell.home.reasonPlanWaiting"
	| "shell.home.reasonCheckFailed"
	| "shell.home.reasonAskedQuestion"
	| "shell.home.reasonCiFailing"
	| "shell.home.reasonMergeConflicts"
	| "shell.home.reasonNeedsReview";

export type HomeStepSegment = "done" | "current" | "pending";

export interface RunningPlanProgress {
	current: number;
	total: number;
	segments: readonly HomeStepSegment[];
}

const MAX_VISIBLE_STEP_SEGMENTS = 10;

export function homeGreetingKey(date: Date = new Date()): HomeGreetingKey {
	const hour = date.getHours();
	if (hour >= 5 && hour < 12) return "shell.home.greetingMorning";
	if (hour >= 12 && hour < 17) return "shell.home.greetingAfternoon";
	return "shell.home.greetingEvening";
}

export function needsYouReasonLabelKey(key: NeedsYouReasonKey): HomeNeedsYouReasonLabelKey {
	switch (key) {
		case "planWaiting":
			return "shell.home.reasonPlanWaiting";
		case "checkFailed":
			return "shell.home.reasonCheckFailed";
		case "askedQuestion":
			return "shell.home.reasonAskedQuestion";
		case "ciFailing":
			return "shell.home.reasonCiFailing";
		case "mergeConflicts":
			return "shell.home.reasonMergeConflicts";
		case "needsReview":
			return "shell.home.reasonNeedsReview";
	}
}

export function needsYouActionLabelKey(item: Pick<NeedsYouItem, "reasonKey">): HomeNeedsYouActionKey {
	switch (item.reasonKey) {
		case "planWaiting":
			return "shell.home.reviewPlan";
		case "checkFailed":
			return "shell.home.openPlan";
		case "askedQuestion":
			return "shell.home.answer";
		case "ciFailing":
			return "shell.home.fixChecks";
		case "needsReview":
			return "shell.home.reviewChanges";
		case "mergeConflicts":
			return "shell.home.open";
	}
}

export function indexActivePlansByRunningId(plans: readonly PlanSummary[]): Map<string, PlanSummary> {
	const map = new Map<string, PlanSummary>();
	for (const plan of plans) {
		if (plan.older || plan.total <= 0) continue;
		if (plan.source === "session" && plan.sessionId) {
			if (!map.has(`session:${plan.sessionId}`)) map.set(`session:${plan.sessionId}`, plan);
		} else if (plan.source === "crew" && plan.jobId) {
			if (!map.has(`crew-job:${plan.jobId}`)) map.set(`crew-job:${plan.jobId}`, plan);
		}
	}
	return map;
}

export function runningPlanProgress(plan: PlanSummary | undefined): RunningPlanProgress | null {
	if (!plan || plan.total <= 0) return null;

	const activeStates = (plan.stepStates ?? []).filter((state) => state !== "dropped");
	const total = activeStates.length > 0 ? activeStates.length : plan.total;
	if (total <= 0) return null;

	const segments: HomeStepSegment[] = [];
	let current = 1;

	if (activeStates.length > 0) {
		const inProgressIndex = activeStates.findIndex((state) => state === "in_progress");
		const completedCount = activeStates.filter((state) => state === "completed").length;
		if (inProgressIndex >= 0) {
			current = inProgressIndex + 1;
		} else if (completedCount < total) {
			current = completedCount + 1;
		} else {
			current = total;
		}
		for (const state of activeStates.slice(0, MAX_VISIBLE_STEP_SEGMENTS)) {
			if (state === "completed") segments.push("done");
			else if (state === "in_progress") segments.push("current");
			else segments.push("pending");
		}
	} else {
		const done = Math.max(0, Math.min(total, plan.done));
		current = done < total ? done + 1 : total;
		const visibleTotal = Math.min(total, MAX_VISIBLE_STEP_SEGMENTS);
		const scaledDone = total > visibleTotal ? Math.round((done / total) * visibleTotal) : done;
		const currentIndex = done < total ? Math.min(visibleTotal - 1, scaledDone) : -1;
		for (let i = 0; i < visibleTotal; i += 1) {
			if (i < scaledDone) segments.push("done");
			else if (i === currentIndex) segments.push("current");
			else segments.push("pending");
		}
	}

	return { current, total, segments };
}
