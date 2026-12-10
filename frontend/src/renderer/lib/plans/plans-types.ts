// Fork addition (Plans). Semantic frontend types matching generated schema.ts.
import type { components } from "../../../api/schema";

export type PlanSource = "session" | "crew" | "claude_plan" | "claude_tasks";
export type PlanSourceScope = "ao" | "all";
export type PlanState = "waiting" | "running" | "finished" | "idle";
export type PlanStepStatus = "pending" | "in_progress" | "completed" | "dropped";

export type PlanMemberFace = components["schemas"]["PlanMemberFace"];
export type PlanStepOwner = components["schemas"]["PlanStepOwner"];
export type PlanPenHolder = components["schemas"]["PlanPenHolder"];
export type PlanHandoff = components["schemas"]["PlanHandoff"];
export type PlanStageItem = components["schemas"]["PlanStageItem"];
export type PlanStage = components["schemas"]["PlanStage"];
export type PlanEdge = components["schemas"]["PlanEdge"];
export type PlanRoomNote = components["schemas"]["PlanRoomNote"];
export type PlanRevisionSummary = components["schemas"]["PlanRevisionSummary"];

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
