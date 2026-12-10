// Fork addition (Crew). Routes daemon SSE `crew_updated` CDC events to
// TanStack Query cache invalidations so the desktop app updates live without
// tight 1.5s polling.

import type { QueryClient } from "@tanstack/react-query";
import { planDetailKey, planIdFor, PLANS_QUERY_ROOT } from "../plans/plans-keys";

export const CREW_EVENT_TYPE = "crew_updated";

const CREW_ROOT = ["crew"] as const;

type CrewEventPayload = {
	projectId?: unknown;
	jobId?: unknown;
	kind?: unknown;
};

type CrewEventFrame = {
	projectId?: unknown;
	payload?: CrewEventPayload;
};

/** Invalidates all crew query caches (used on SSE (re)open or malformed events). */
export function invalidateAllCrewCaches(queryClient: QueryClient): void {
	void queryClient.invalidateQueries({ queryKey: CREW_ROOT });
	void queryClient.invalidateQueries({ queryKey: PLANS_QUERY_ROOT });
}

/** Handles one SSE `crew_updated` frame and invalidates only the affected crew keys. */
export function handleCrewEvent(queryClient: QueryClient, event: Event): void {
	if (!("data" in event)) {
		invalidateAllCrewCaches(queryClient);
		return;
	}
	try {
		const decoded = JSON.parse(String((event as MessageEvent).data)) as CrewEventFrame;
		const payload = typeof decoded.payload === "object" && decoded.payload !== null ? decoded.payload : undefined;
		const rawProjectId = decoded.projectId ?? payload?.projectId;
		const projectId = typeof rawProjectId === "string" && rawProjectId ? rawProjectId : undefined;
		const jobId = typeof payload?.jobId === "string" && payload.jobId ? payload.jobId : undefined;
		const kind = typeof payload?.kind === "string" ? payload.kind : undefined;

		if (!projectId && !jobId) {
			invalidateAllCrewCaches(queryClient);
			return;
		}
		if (projectId) {
			void queryClient.invalidateQueries({ queryKey: [...CREW_ROOT, "status", projectId] });
			if (kind === "record") {
				void queryClient.invalidateQueries({ queryKey: [...CREW_ROOT, "records", projectId] });
			} else if (kind === "members") {
				void queryClient.invalidateQueries({ queryKey: [...CREW_ROOT, "members", projectId] });
			} else if (kind === "profile" || kind === "context") {
				void queryClient.invalidateQueries({ queryKey: [...CREW_ROOT, "profile", projectId] });
			} else if (kind === "memory") {
				void queryClient.invalidateQueries({ queryKey: [...CREW_ROOT, "memory", projectId] });
			} else {
				void queryClient.invalidateQueries({ queryKey: [...CREW_ROOT, "jobs", projectId] });
			}
		}
		if (jobId) {
			void queryClient.invalidateQueries({ queryKey: [...CREW_ROOT, "room", jobId] });
			void queryClient.invalidateQueries({ queryKey: [...PLANS_QUERY_ROOT, "list"] });
			void queryClient.invalidateQueries({ queryKey: planDetailKey(planIdFor("crew", jobId)) });
		}
	} catch {
		invalidateAllCrewCaches(queryClient);
	}
}
