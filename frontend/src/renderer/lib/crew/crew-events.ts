// Fork addition (Crew). Routes daemon SSE `crew_updated` CDC events to
// TanStack Query cache invalidations so the desktop app updates live without
// tight 1.5s polling.

import type { QueryClient } from "@tanstack/react-query";
import type { CrewJob } from "../../types/crew";

export const CREW_EVENT_TYPE = "crew_updated";

const CREW_ROOT = ["crew"] as const;

type CrewEventPayload = {
	projectId?: unknown;
	jobId?: unknown;
	kind?: unknown;
};

type CrewEventFrame = {
	projectId?: unknown;
	sessionId?: unknown;
	payload?: CrewEventPayload;
};

/** Invalidates all crew query caches (used on SSE (re)open or malformed events). */
export function invalidateAllCrewCaches(queryClient: QueryClient): void {
	void queryClient.invalidateQueries({ queryKey: CREW_ROOT });
}

/**
 * When a `session_updated` SSE event arrives for a session that is a seat of a
 * cached crew job, refreshes that project's crew jobs and status queries so
 * member states stay live without waiting for the safety poll.
 */
export function handleCrewSessionUpdated(queryClient: QueryClient, event: Event): void {
	if (!("data" in event)) return;
	let sessionId: string | undefined;
	try {
		const decoded = JSON.parse(String((event as MessageEvent).data)) as CrewEventFrame & { type?: unknown };
		if (event.type && event.type !== "session_updated" && decoded.type !== "session_updated") return;
		if (!event.type && decoded.type !== "session_updated") return;
		if (typeof decoded.sessionId === "string" && decoded.sessionId) {
			sessionId = decoded.sessionId;
		}
	} catch {
		return;
	}
	if (!sessionId || typeof queryClient.getQueriesData !== "function") return;
	const entries = queryClient.getQueriesData<CrewJob[]>({ queryKey: [...CREW_ROOT, "jobs"] });
	const projectIds = new Set<string>();
	for (const [queryKey, jobs] of entries) {
		if (!Array.isArray(jobs)) continue;
		const matches = jobs.some((job) => job.seats?.some((seat) => seat.sessionId === sessionId));
		if (!matches) continue;
		const projectId = typeof queryKey[2] === "string" ? queryKey[2] : undefined;
		if (projectId) projectIds.add(projectId);
	}
	for (const projectId of projectIds) {
		void queryClient.invalidateQueries({ queryKey: [...CREW_ROOT, "jobs", projectId] });
		void queryClient.invalidateQueries({ queryKey: [...CREW_ROOT, "status", projectId] });
	}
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
		}
	} catch {
		invalidateAllCrewCaches(queryClient);
	}
}
