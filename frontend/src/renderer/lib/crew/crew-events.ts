// Fork addition (Crew). Routes daemon SSE `crew_updated` CDC events to
// TanStack Query cache invalidations so the desktop app updates live without
// tight 1.5s polling.

import type { QueryClient } from "@tanstack/react-query";
import { idOnlySessionUpdate } from "../../../../../packages/shared/chat/conversation-refresh";
import type { CrewJob } from "../../types/crew";

export const CREW_EVENT_TYPE = "crew_updated";

const CREW_ROOT = ["crew"] as const;

type CrewEventPayload = {
	projectId?: unknown;
	jobId?: unknown;
	kind?: unknown;
	conversationId?: unknown;
	reviewId?: unknown;
	shellTerminalHandleId?: unknown;
};

type CrewEventFrame = {
	projectId?: unknown;
	sessionId?: unknown;
	payload?: CrewEventPayload;
};

const CREW_INVALIDATE_WINDOW_MS = 150;
/** A read still under way this long after an event is taken for hung: requests to the daemon have no deadline. */
const CREW_READ_WAIT_MS = 10_000;

type CrewBatchState = {
	lastFlushAt: number;
	timer: ReturnType<typeof setTimeout> | undefined;
	pending: Map<string, { queryKey: readonly unknown[]; since: number }>;
};

const batchByClient = new WeakMap<QueryClient, CrewBatchState>();

function getBatchState(queryClient: QueryClient): CrewBatchState {
	let state = batchByClient.get(queryClient);
	if (!state) {
		state = { lastFlushAt: Number.NEGATIVE_INFINITY, timer: undefined, pending: new Map() };
		batchByClient.set(queryClient, state);
	}
	return state;
}

function flushBatch(queryClient: QueryClient, state: CrewBatchState): void {
	state.timer = undefined;
	state.lastFlushAt = Date.now();
	for (const [id, { queryKey, since }] of [...state.pending]) {
		// The read under way may be older than the event, and dropping it for a new one each time would starve a slow read.
		// One that failed and waits to try again is replaced at once.
		const reading = queryClient.isFetching({ queryKey, predicate: (query) => query.state.fetchFailureCount === 0 }) > 0;
		if (reading && Date.now() - since < CREW_READ_WAIT_MS) continue;
		state.pending.delete(id);
		void queryClient.invalidateQueries({ queryKey });
	}
	if (state.pending.size > 0) state.timer = setTimeout(() => flushBatch(queryClient, state), CREW_INVALIDATE_WINDOW_MS);
}

function enqueueCrewInvalidation(queryClient: QueryClient, keys: ReadonlyArray<readonly unknown[]>): void {
	if (keys.length === 0) return;
	const state = getBatchState(queryClient);
	for (const key of keys) {
		const id = JSON.stringify(key);
		if (!state.pending.has(id)) state.pending.set(id, { queryKey: key, since: Date.now() });
	}
	if (state.timer !== undefined) return;
	const elapsed = Date.now() - state.lastFlushAt;
	if (elapsed < 0 || elapsed >= CREW_INVALIDATE_WINDOW_MS) {
		flushBatch(queryClient, state);
		return;
	}
	state.timer = setTimeout(() => flushBatch(queryClient, state), CREW_INVALIDATE_WINDOW_MS - elapsed);
}

/** A session update about its chat, terminal or review, or one that only names the session. */
function changesNoSeat(payload: CrewEventPayload | undefined): boolean {
	if (!payload) return false;
	if (typeof payload.conversationId === "string" || typeof payload.shellTerminalHandleId === "string" || typeof payload.reviewId === "string") {
		return true;
	}
	return Object.keys(payload).length > 0 && idOnlySessionUpdate(payload);
}

/** Invalidates all crew query caches (used on SSE (re)open or malformed events). */
export function invalidateAllCrewCaches(queryClient: QueryClient): void {
	const state = getBatchState(queryClient);
	if (state.timer !== undefined) {
		clearTimeout(state.timer);
		state.timer = undefined;
	}
	state.pending.clear();
	state.lastFlushAt = Date.now();
	void queryClient.invalidateQueries({ queryKey: CREW_ROOT });
}

/** The projects whose cached job list has a job that passes `test`. */
export function crewProjectsWith(queryClient: QueryClient, test: (job: CrewJob) => boolean): string[] {
	const lists = queryClient.getQueriesData<CrewJob[]>({ queryKey: [...CREW_ROOT, "jobs"] });
	return [...new Set(lists.flatMap(([queryKey, jobs]) => (typeof queryKey[2] === "string" && queryKey[2] && Array.isArray(jobs) && jobs.some(test) ? [queryKey[2]] : [])))];
}

/**
 * When a `session_updated` SSE event arrives for a session that is a seat of a
 * cached crew job, refreshes that project's crew jobs and status queries so
 * member states stay live without waiting for the safety poll.
 */
export function handleCrewSessionUpdated(queryClient: QueryClient, event: Event): void {
	if (!("data" in event)) return;
	let sessionId: string | undefined;
	let payload: CrewEventPayload | undefined;
	try {
		const decoded = JSON.parse(String((event as MessageEvent).data)) as CrewEventFrame & { type?: unknown };
		if (event.type && event.type !== "session_updated" && decoded.type !== "session_updated") return;
		if (!event.type && decoded.type !== "session_updated") return;
		if (typeof decoded.sessionId === "string" && decoded.sessionId) {
			sessionId = decoded.sessionId;
		}
		if (typeof decoded.payload === "object" && decoded.payload !== null) {
			payload = decoded.payload;
		}
	} catch {
		return;
	}
	if (!sessionId || changesNoSeat(payload) || typeof queryClient.getQueriesData !== "function") return;
	const projectIds = crewProjectsWith(queryClient, (job) => job.seats?.some((seat) => seat.sessionId === sessionId));
	enqueueCrewInvalidation(queryClient, projectIds.flatMap((projectId) => [[...CREW_ROOT, "jobs", projectId], [...CREW_ROOT, "status", projectId]]));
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
		const keys: Array<readonly unknown[]> = [];
		if (projectId) {
			keys.push([...CREW_ROOT, "status", projectId]);
			if (kind === "record") {
				keys.push([...CREW_ROOT, "records", projectId]);
			} else if (kind === "members") {
				keys.push([...CREW_ROOT, "members", projectId]);
			} else if (kind === "profile" || kind === "context") {
				keys.push([...CREW_ROOT, "profile", projectId]);
			} else if (kind === "memory") {
				keys.push([...CREW_ROOT, "memory", projectId]);
			} else {
				keys.push([...CREW_ROOT, "jobs", projectId]);
			}
		}
		if (jobId) {
			keys.push([...CREW_ROOT, "room", jobId]);
		}
		enqueueCrewInvalidation(queryClient, keys);
	} catch {
		invalidateAllCrewCaches(queryClient);
	}
}
