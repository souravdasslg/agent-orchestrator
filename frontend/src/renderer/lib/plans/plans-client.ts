// Fork addition (Plans). PlansClient interface, daemon HTTP + SSE client,
// engine selection (sample in browser preview / dev override, daemon in app),
// and React context.

import { createContext, useContext } from "react";
import type { components } from "../../../api/schema";
import { CREW_APPROVAL_HEADER } from "../../../shared/crew-approval";
import { apiClient } from "../api-client";
import { apiErrorException } from "../api-error-exception";
import { usesPreviewWorkspaceData } from "../preview-mode";
import { sharedPlansEventStream } from "./plans-events";
import { getSharedPlansFake } from "./plans-fake";
import { readPlansEnginePref } from "./plans-flag";
import type {
	PlanChangeEvent,
	PlanDetail,
	PlanSource,
	PlanSourceScope,
	PlanState,
	PlanStepStatus,
	PlanSummary,
} from "./plans-types";

export interface PlansClient {
	list(opts?: { projectId?: string; older?: boolean; source?: PlanSourceScope }): Promise<PlanSummary[]>;
	get(planId: string): Promise<PlanDetail>;
	subscribe(listener: (ev: PlanChangeEvent) => void, opts?: { source?: PlanSourceScope }): () => void;
	approveCrewPlan?(jobId: string, projectId: string): Promise<void>;
	readonly liveEvents?: boolean;
}

export function plansEngineFor(opts: { preview: boolean; dev: boolean; asked: string | null }): "sample" | "daemon" {
	if (opts.asked === "daemon") return "daemon";
	if (opts.preview) return "sample";
	if (opts.dev && opts.asked === "sample") return "sample";
	return "daemon";
}

function asSource(raw: string): PlanSource {
	if (raw === "session" || raw === "crew" || raw === "claude_plan" || raw === "claude_tasks") return raw;
	return "session";
}

function asState(raw: string): PlanState {
	if (raw === "waiting" || raw === "running" || raw === "finished" || raw === "idle") return raw;
	return "idle";
}

function asStepStatus(raw: string): PlanStepStatus {
	if (raw === "pending" || raw === "in_progress" || raw === "completed" || raw === "dropped") return raw;
	return "pending";
}

function mapSummary(raw: components["schemas"]["PlanSummary"]): PlanSummary {
	return {
		...raw,
		source: asSource(raw.source),
		state: asState(raw.state),
		stepStates: raw.stepStates?.map(asStepStatus),
	};
}

function mapDetail(raw: components["schemas"]["PlanDetailResponse"]): PlanDetail {
	return {
		...raw,
		source: asSource(raw.source),
		state: asState(raw.state),
		stepStates: raw.stepStates?.map(asStepStatus),
		steps: raw.steps?.map((s) => ({ ...s, status: asStepStatus(s.status) })),
	};
}

async function readApprovalSecret(): Promise<string | null> {
	if (typeof window === "undefined" || !window.aoCrewApproval) return null;
	try {
		return await window.aoCrewApproval.getSecret();
	} catch {
		return null;
	}
}

export const daemonPlansClient: PlansClient = {
	liveEvents: true,
	async list(opts) {
		const { data, error } = await apiClient.GET("/api/v1/plans", {
			params: {
				query: {
					...(opts?.projectId ? { project: opts.projectId } : {}),
					...(opts?.older ? { older: "1" } : {}),
					...(opts?.source ? { source: opts.source } : {}),
				},
			},
		});
		if (error || !data) {
			throw apiErrorException(error);
		}
		return (data.plans ?? []).map(mapSummary);
	},
	async get(planId) {
		const { data, error } = await apiClient.GET("/api/v1/plans/{planId}", {
			params: { path: { planId } },
		});
		if (error || !data) {
			throw apiErrorException(error);
		}
		return mapDetail(data);
	},
	subscribe(listener, opts) {
		return sharedPlansEventStream.subscribe(listener, opts);
	},
	async approveCrewPlan(jobId, projectId) {
		const secret = await readApprovalSecret();
		const headers = secret ? { [CREW_APPROVAL_HEADER]: secret } : undefined;
		const { error } = await apiClient.POST("/api/v1/projects/{id}/crew/jobs/{jobId}/approve", {
			params: { path: { id: projectId, jobId } },
			...(headers ? { headers } : {}),
		});
		if (error) {
			throw apiErrorException(error);
		}
	},
};

let cachedSampleClient: PlansClient | null = null;

export function createSamplePlansClient(): PlansClient {
	if (!cachedSampleClient) {
		const fake = getSharedPlansFake();
		cachedSampleClient = {
			liveEvents: false,
			list: (opts) => fake.list(opts),
			get: (planId) => fake.get(planId),
			subscribe: (listener) => fake.subscribe(listener),
			approveCrewPlan: (jobId) => fake.approveCrewPlan(jobId),
		};
	}
	return cachedSampleClient;
}

/** The app's default Plans engine, returning a stable singleton so hooks do not resubscribe on every render. */
export function defaultPlansClient(): PlansClient {
	const engine = plansEngineFor({
		preview: usesPreviewWorkspaceData,
		dev: Boolean(import.meta.env.DEV),
		asked: readPlansEnginePref(),
	});
	return engine === "sample" ? createSamplePlansClient() : daemonPlansClient;
}

export const PlansClientContext = createContext<PlansClient | null>(null);

export function usePlansClient(): PlansClient {
	const ctx = useContext(PlansClientContext);
	return ctx ?? defaultPlansClient();
}
