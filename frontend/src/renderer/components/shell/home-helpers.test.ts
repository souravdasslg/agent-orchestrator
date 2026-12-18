// @vitest-environment node
// Fork addition (Shell): unit tests for Home greeting, plan progress, and action helpers.

import { describe, expect, it } from "vitest";
import type { PlanSummary } from "../../lib/plans/plans-types";
import {
	homeGreetingKey,
	indexActivePlansByRunningId,
	needsYouActionLabelKey,
	needsYouReasonLabelKey,
	runningPlanProgress,
} from "./home-helpers";

function makePlan(overrides: Partial<PlanSummary> & { id: string }): PlanSummary {
	return {
		source: "session",
		title: overrides.id,
		state: "running",
		done: 0,
		total: 4,
		updatedAt: "2026-12-17T10:00:00Z",
		older: false,
		...overrides,
	} as PlanSummary;
}

describe("home helpers", () => {
	it("picks morning, afternoon, and evening greetings by local hour", () => {
		expect(homeGreetingKey(new Date(2026, 11, 17, 5, 0))).toBe("shell.home.greetingMorning");
		expect(homeGreetingKey(new Date(2026, 11, 17, 11, 59))).toBe("shell.home.greetingMorning");
		expect(homeGreetingKey(new Date(2026, 11, 17, 12, 0))).toBe("shell.home.greetingAfternoon");
		expect(homeGreetingKey(new Date(2026, 11, 17, 16, 59))).toBe("shell.home.greetingAfternoon");
		expect(homeGreetingKey(new Date(2026, 11, 17, 17, 0))).toBe("shell.home.greetingEvening");
		expect(homeGreetingKey(new Date(2026, 11, 17, 23, 0))).toBe("shell.home.greetingEvening");
		expect(homeGreetingKey(new Date(2026, 11, 17, 2, 0))).toBe("shell.home.greetingEvening");
	});

	it("maps every Needs you reason to its vocabulary reason and action key", () => {
		expect(needsYouReasonLabelKey("planWaiting")).toBe("shell.home.reasonPlanWaiting");
		expect(needsYouReasonLabelKey("checkFailed")).toBe("shell.home.reasonCheckFailed");
		expect(needsYouReasonLabelKey("askedQuestion")).toBe("shell.home.reasonAskedQuestion");
		expect(needsYouReasonLabelKey("ciFailing")).toBe("shell.home.reasonCiFailing");
		expect(needsYouReasonLabelKey("mergeConflicts")).toBe("shell.home.reasonMergeConflicts");
		expect(needsYouReasonLabelKey("needsReview")).toBe("shell.home.reasonNeedsReview");

		expect(needsYouActionLabelKey({ reasonKey: "planWaiting" })).toBe("shell.home.reviewPlan");
		expect(needsYouActionLabelKey({ reasonKey: "checkFailed" })).toBe("shell.home.openPlan");
		expect(needsYouActionLabelKey({ reasonKey: "askedQuestion" })).toBe("shell.home.answer");
		expect(needsYouActionLabelKey({ reasonKey: "ciFailing" })).toBe("shell.home.fixChecks");
		expect(needsYouActionLabelKey({ reasonKey: "needsReview" })).toBe("shell.home.reviewChanges");
		expect(needsYouActionLabelKey({ reasonKey: "mergeConflicts" })).toBe("shell.home.open");
	});

	it("indexes active session and crew plans while ignoring older or empty plans", () => {
		const map = indexActivePlansByRunningId([
			makePlan({ id: "p-old", sessionId: "s-1", older: true, total: 3 }),
			makePlan({ id: "p-empty", sessionId: "s-2", total: 0 }),
			makePlan({ id: "p-sess", sessionId: "s-1", total: 5 }),
			makePlan({ id: "p-crew", source: "crew", jobId: "j-1", total: 6 }),
			makePlan({ id: "p-file", source: "claude_plan", total: 4 }),
		]);
		expect(map.get("session:s-1")?.id).toBe("p-sess");
		expect(map.get("crew-job:j-1")?.id).toBe("p-crew");
		expect(map.has("session:s-2")).toBe(false);
		expect(map.size).toBe(2);
	});

	it("derives current step and bar segments from stepStates and falls back to done/total", () => {
		expect(runningPlanProgress(undefined)).toBeNull();
		expect(runningPlanProgress(makePlan({ id: "p-zero", total: 0 }))).toBeNull();

		expect(
			runningPlanProgress(
				makePlan({
					id: "p-steps",
					done: 2,
					total: 6,
					stepStates: ["completed", "dropped", "completed", "in_progress", "pending", "pending"],
				}),
			),
		).toEqual({
			current: 3,
			total: 5,
			segments: ["done", "done", "current", "pending", "pending"],
		});

		expect(
			runningPlanProgress(
				makePlan({
					id: "p-fallback",
					done: 1,
					total: 4,
					stepStates: undefined,
				}),
			),
		).toEqual({
			current: 2,
			total: 4,
			segments: ["done", "current", "pending", "pending"],
		});

		expect(
			runningPlanProgress(
				makePlan({
					id: "p-done",
					done: 3,
					total: 3,
					stepStates: ["completed", "completed", "completed"],
				}),
			),
		).toEqual({
			current: 3,
			total: 3,
			segments: ["done", "done", "done"],
		});
	});
});
