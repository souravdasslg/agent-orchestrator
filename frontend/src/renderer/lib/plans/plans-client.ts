// Fork addition (Plans). PlansClient interface, daemon HTTP + SSE client,
// engine selection (sample in browser preview / dev override, daemon in app),
// and React context.

import { createContext, useContext } from "react";
import type { components } from "../../../api/schema";
import { apiClient } from "../api-client";
import { apiErrorException } from "../api-error-exception";
import { usesPreviewWorkspaceData } from "../preview-mode";
import { sharedPlansEventStream } from "./plans-events";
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
	list(opts?: { projectId?: string; older?: boolean; source?: PlanSourceScope; signal?: AbortSignal }): Promise<PlanSummary[]>;
	get(planId: string, opts?: { signal?: AbortSignal }): Promise<PlanDetail>;
	subscribe(listener: (ev: PlanChangeEvent) => void, opts?: { source?: PlanSourceScope }): () => void;
	isStreamConnected?(): boolean;
}

export function plansEngineFor({ preview, dev, asked }: { preview: boolean; dev: boolean; asked: string | null }): "sample" | "daemon" {
	return preview || (dev && asked === "sample") ? "sample" : "daemon";
}

const PLAN_SOURCES = ["session", "crew", "claude_plan", "claude_tasks"] as const satisfies readonly PlanSource[];
const PLAN_STATES = ["waiting", "running", "finished", "idle"] as const satisfies readonly PlanState[];
const PLAN_STEP_STATUSES = ["pending", "in_progress", "completed", "dropped"] as const satisfies readonly PlanStepStatus[];

function oneOf<T extends string>(raw: string, allowed: readonly T[], fallback: T): T {
	return (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

function mapSummary(raw: components["schemas"]["PlanSummary"]): PlanSummary {
	return {
		...raw,
		source: oneOf(raw.source, PLAN_SOURCES, "session"),
		state: oneOf(raw.state, PLAN_STATES, "idle"),
		stepStates: raw.stepStates?.map((s) => oneOf(s, PLAN_STEP_STATUSES, "pending")),
	};
}

function mapDetail(raw: components["schemas"]["PlanDetailResponse"]): PlanDetail {
	return {
		...raw,
		source: oneOf(raw.source, PLAN_SOURCES, "session"),
		state: oneOf(raw.state, PLAN_STATES, "idle"),
		stepStates: raw.stepStates?.map((s) => oneOf(s, PLAN_STEP_STATUSES, "pending")),
		steps: raw.steps?.map((s) => ({ ...s, status: oneOf(s.status, PLAN_STEP_STATUSES, "pending") })),
	};
}

export const daemonPlansClient: PlansClient = {
	async list(opts) {
		const { data, error } = await apiClient.GET("/api/v1/plans", {
			params: {
				query: {
					...(opts?.projectId ? { project: opts.projectId } : {}),
					...(opts?.older ? { older: "1" } : {}),
					...(opts?.source ? { source: opts.source } : {}),
				},
			},
			signal: opts?.signal,
		});
		if (error || !data) {
			throw apiErrorException(error);
		}
		return (data.plans ?? []).map(mapSummary);
	},
	async get(planId, opts) {
		const { data, error } = await apiClient.GET("/api/v1/plans/{planId}", {
			params: { path: { planId } },
			signal: opts?.signal,
		});
		if (error || !data) {
			throw apiErrorException(error);
		}
		return mapDetail(data);
	},
	subscribe(listener, opts) {
		return sharedPlansEventStream.subscribe(listener, opts);
	},
	isStreamConnected() {
		return sharedPlansEventStream.isConnected();
	},
};

// Lazy-load the sample fixtures so desktop daemon builds don't eagerly load preview data.
let previewFakePromise: Promise<PlansClient> | null = null;
function loadPreviewPlansFake(): Promise<PlansClient> {
	if (!previewFakePromise) {
		previewFakePromise = import("./plans-fake").then((mod) => mod.getSharedPlansFake());
	}
	return previewFakePromise;
}

export const previewPlansClient: PlansClient = {
	async list(opts) {
		return (await loadPreviewPlansFake()).list(opts);
	},
	async get(planId, opts) {
		return (await loadPreviewPlansFake()).get(planId, opts);
	},
	subscribe(listener, opts) {
		let disposed = false;
		let innerUnsub: (() => void) | undefined;
		void loadPreviewPlansFake().then((fake) => {
			if (disposed) return;
			innerUnsub = fake.subscribe(listener, opts);
		});
		return () => {
			disposed = true;
			innerUnsub?.();
		};
	},
	isStreamConnected() {
		return true;
	},
};

/** The app's Plans engine, chosen once at load (same rule as crew-client.ts). */
export const appPlansClient: PlansClient =
	plansEngineFor({
		preview: usesPreviewWorkspaceData,
		dev: Boolean(import.meta.env.DEV),
		asked: readPlansEnginePref(),
	}) === "sample"
		? previewPlansClient
		: daemonPlansClient;

export function defaultPlansClient(): PlansClient {
	return appPlansClient;
}

export const PlansClientContext = createContext<PlansClient | null>(null);

export function usePlansClient(): PlansClient {
	const ctx = useContext(PlansClientContext);
	return ctx ?? defaultPlansClient();
}
