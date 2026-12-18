// Fork addition (Plans). Semantic frontend types matching generated schema.ts.
import type { components } from "../../../api/schema";

export type PlanSource = "session" | "crew" | "claude_plan" | "claude_tasks";
export type PlanSourceScope = "ao" | "all";
export type PlanState = "waiting" | "running" | "finished" | "idle";
export type PlanStepStatus = "pending" | "in_progress" | "completed" | "dropped";

export type PlanMemberFace = components["schemas"]["PlanMemberFace"];
export type PlanHandoff = components["schemas"]["PlanHandoff"];
export type PlanStageItem = components["schemas"]["PlanStageItem"];
export type PlanStage = components["schemas"]["PlanStage"];
export type PlanEdge = components["schemas"]["PlanEdge"];
export type PlanRevisionSummary = components["schemas"]["PlanRevisionSummary"];
export type StructuredPlan = components["schemas"]["StructuredPlan"];
export type StructuredPlanFeature = components["schemas"]["StructuredPlanFeature"];
export type StructuredPlanStep = components["schemas"]["StructuredPlanStep"];
export type StructuredPlanCheck = components["schemas"]["StructuredPlanCheck"];
export type StructuredPlanCheckEvidence = components["schemas"]["StructuredPlanCheckEvidence"];
export type StepEvidenceResponse = components["schemas"]["StepEvidenceResponse"];
export type StepEvidenceItem = components["schemas"]["StepEvidenceItem"];
export type PlanReviewRecord = components["schemas"]["PlanReviewRecord"];
export type PlanReviewNote = components["schemas"]["PlanReviewNote"];

export type PlanTimedStep = Omit<components["schemas"]["PlanTimedStep"], "status"> & {
	status: PlanStepStatus;
};

export type PlanSummary = Omit<components["schemas"]["PlanSummary"], "source" | "state" | "stepStates"> & {
	source: PlanSource;
	state: PlanState;
	stepStates?: PlanStepStatus[];
};

export type PlanDetail = Omit<
	components["schemas"]["PlanDetailResponse"],
	"source" | "state" | "stepStates" | "steps"
> & {
	source: PlanSource;
	state: PlanState;
	stepStates?: PlanStepStatus[];
	steps?: PlanTimedStep[];
};

export type PlanChangeEvent = {
	planId: string;
};
