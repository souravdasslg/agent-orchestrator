// Fork addition (Shell). Pure helpers for rendering crew jobs as expandable
// trees in the sidebar, removing seat sessions from the flat list, ordering
// open jobs on top and closed jobs by age, and remembering per-job expand state.

import { isOpenJob } from "../crew/crew-jobs";
import { isSessionRowWorking } from "../session-presentation";
import type { CrewJob } from "../../types/crew";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import {
	needsYouForProject,
	parseTimestampMs,
	sessionTimestamp,
	visibleProjectSessions,
	type NeedsYouReasonKey,
} from "./needs-you";
import type { ProjectCounts } from "./rollups";

export const CREW_JOB_EXPAND_KEY = "ao.sidebar.crew-jobs";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): StorageLike | undefined {
	try {
		return typeof window !== "undefined" ? window.localStorage : undefined;
	} catch {
		return undefined;
	}
}

/** Every sessionId belonging to any seat of any listed job (archived jobs included). */
export function crewSeatSessionIds(jobs: readonly CrewJob[]): Set<string> {
	const ids = new Set<string>();
	for (const job of jobs) {
		for (const seat of job.seats) {
			if (seat.sessionId) ids.add(seat.sessionId);
		}
	}
	return ids;
}

/** Drops crew job seat sessions from a project's flat session list. */
export function withoutCrewSeatSessions(
	sessions: readonly WorkspaceSession[],
	jobs: readonly CrewJob[],
): WorkspaceSession[] {
	if (jobs.length === 0) return [...sessions];
	const seats = crewSeatSessionIds(jobs);
	if (seats.size === 0) return [...sessions];
	return sessions.filter((session) => !seats.has(session.id));
}

/**
 * Splits a project's crew jobs for the sidebar:
 * - archived jobs are excluded;
 * - open jobs (planning, awaiting_approval, running) sit on top, newest first;
 * - closed jobs (done, cancelled) drop into the session list by last change age.
 */
export function partitionSidebarCrewJobs(jobs: readonly CrewJob[]): {
	openJobs: CrewJob[];
	closedJobs: CrewJob[];
} {
	const openJobs: CrewJob[] = [];
	const closedJobs: CrewJob[] = [];
	for (const job of jobs) {
		if (job.archivedAt) continue;
		if (isOpenJob(job)) openJobs.push(job);
		else closedJobs.push(job);
	}
	openJobs.sort((a, b) => parseTimestampMs(b.createdAt) - parseTimestampMs(a.createdAt) || b.id.localeCompare(a.id));
	closedJobs.sort(
		(a, b) => parseTimestampMs(b.updatedAt || b.createdAt) - parseTimestampMs(a.updatedAt || a.createdAt) || b.id.localeCompare(a.id),
	);
	return { openJobs, closedJobs };
}

export type ProjectListEntry =
	| { kind: "session"; session: WorkspaceSession; needsYouReason?: NeedsYouReasonKey }
	| { kind: "crew_job"; job: CrewJob; needsYouReason?: NeedsYouReasonKey };

function sessionTimeMs(session: WorkspaceSession): number {
	return parseTimestampMs(sessionTimestamp(session));
}

/**
 * Interleaves closed crew jobs with ordinary sessions by age (newest first),
 * keeping pinned sessions at the top ahead of unpinned items.
 */
export function mergeClosedJobsWithSessions(
	sessions: readonly WorkspaceSession[],
	closedJobs: readonly CrewJob[],
): ProjectListEntry[] {
	if (closedJobs.length === 0) {
		return sessions.map((session) => ({ kind: "session", session }));
	}
	const pinned: ProjectListEntry[] = [];
	const unpinned: Array<{ entry: ProjectListEntry; sortMs: number }> = [];
	for (const session of sessions) {
		if (session.isPinned) {
			pinned.push({ kind: "session", session });
		} else {
			unpinned.push({ entry: { kind: "session", session }, sortMs: sessionTimeMs(session) });
		}
	}
	for (const job of closedJobs) {
		unpinned.push({
			entry: { kind: "crew_job", job },
			sortMs: parseTimestampMs(job.updatedAt || job.createdAt),
		});
	}
	unpinned.sort((a, b) => b.sortMs - a.sortMs);
	return [...pinned, ...unpinned.map((item) => item.entry)];
}

export interface OrderedProjectSidebarEntries {
	entries: ProjectListEntry[];
	counts: ProjectCounts;
	needsYouEntryCount: number;
	firstOpenJobId: string | undefined;
	sessionsInOrder: WorkspaceSession[];
}

/**
 * Orders a project's live sidebar entries into three groups and computes its
 * Needs you / working counts in a single pass:
 * 1. Needs you entries in the unified selector's exact order, with reason keys;
 * 2. Running entries (remaining open crew sessions, then working sessions);
 * 3. Remaining live sessions and closed unarchived crew sessions (pinned first, then recency).
 */
export function orderProjectSidebarEntries(
	workspace: WorkspaceSummary,
	crewJobs: readonly CrewJob[] = [],
): OrderedProjectSidebarEntries {
	const allVisibleSessions = visibleProjectSessions(workspace);
	let working = 0;
	for (const session of allVisibleSessions) {
		if (isSessionRowWorking(session)) working += 1;
	}
	const visibleSessions = withoutCrewSeatSessions(allVisibleSessions, crewJobs);
	const { openJobs, closedJobs } = partitionSidebarCrewJobs(crewJobs);

	const jobsById = new Map<string, CrewJob>();
	for (const job of openJobs) jobsById.set(job.id, job);
	for (const job of closedJobs) jobsById.set(job.id, job);

	const sessionsById = new Map<string, WorkspaceSession>();
	for (const session of visibleSessions) sessionsById.set(session.id, session);

	const crewJobsByProject = crewJobs.length > 0 ? { [workspace.id]: crewJobs } : undefined;
	const needsYouItems = needsYouForProject([workspace], workspace.id, crewJobsByProject);

	const emittedJobs = new Set<string>();
	const emittedSessions = new Set<string>();
	const needsEntries: ProjectListEntry[] = [];

	for (const item of needsYouItems) {
		if (item.jobId && jobsById.has(item.jobId)) {
			if (emittedJobs.has(item.jobId)) continue;
			emittedJobs.add(item.jobId);
			needsEntries.push({
				kind: "crew_job",
				job: jobsById.get(item.jobId)!,
				needsYouReason: item.reasonKey,
			});
			continue;
		}
		if (item.sessionId && sessionsById.has(item.sessionId)) {
			if (emittedSessions.has(item.sessionId)) continue;
			emittedSessions.add(item.sessionId);
			needsEntries.push({
				kind: "session",
				session: sessionsById.get(item.sessionId)!,
				needsYouReason: item.reasonKey,
			});
		}
	}

	const runningEntries: ProjectListEntry[] = [];
	for (const job of openJobs) {
		if (emittedJobs.has(job.id)) continue;
		emittedJobs.add(job.id);
		runningEntries.push({ kind: "crew_job", job });
	}
	const workingSessions = visibleSessions
		.filter((session) => !emittedSessions.has(session.id) && isSessionRowWorking(session))
		.sort((a, b) => Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned)) || sessionTimeMs(b) - sessionTimeMs(a));
	for (const session of workingSessions) {
		emittedSessions.add(session.id);
		runningEntries.push({ kind: "session", session });
	}

	const remainingSessions = visibleSessions.filter((session) => !emittedSessions.has(session.id));
	const remainingClosedJobs = closedJobs.filter((job) => !emittedJobs.has(job.id));
	const recentEntries = mergeClosedJobsWithSessions(remainingSessions, remainingClosedJobs);

	const entries = [...needsEntries, ...runningEntries, ...recentEntries];
	const sessionsInOrder: WorkspaceSession[] = [];
	for (const entry of entries) {
		if (entry.kind === "session") sessionsInOrder.push(entry.session);
	}

	return {
		entries,
		counts: { needsYou: needsYouItems.length, working },
		needsYouEntryCount: needsEntries.length,
		firstOpenJobId: openJobs[0]?.id,
		sessionsInOrder,
	};
}

/** Reads the user's saved per-job expand/collapse choices from localStorage. */
export function readCrewJobExpandMap(storage: StorageLike | undefined = defaultStorage()): Record<string, boolean> {
	if (!storage) return {};
	try {
		const raw = storage.getItem(CREW_JOB_EXPAND_KEY);
		if (!raw) return {};
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
		const out: Record<string, boolean> = {};
		for (const [key, val] of Object.entries(parsed)) {
			if (typeof val === "boolean") out[key] = val;
		}
		return out;
	} catch {
		return {};
	}
}

const expandListeners = new Set<() => void>();
const EMPTY_EXPAND_MAP: Readonly<Record<string, boolean>> = Object.freeze({});
let cachedRawExpand: string | null | undefined;
let cachedExpandMap: Readonly<Record<string, boolean>> = EMPTY_EXPAND_MAP;

export function getCrewJobExpandSnapshot(
	storage: StorageLike | undefined = defaultStorage(),
): Readonly<Record<string, boolean>> {
	if (!storage) return EMPTY_EXPAND_MAP;
	try {
		const raw = storage.getItem(CREW_JOB_EXPAND_KEY);
		if (raw === cachedRawExpand) return cachedExpandMap;
		cachedRawExpand = raw;
		cachedExpandMap = raw ? readCrewJobExpandMap(storage) : EMPTY_EXPAND_MAP;
		return cachedExpandMap;
	} catch {
		return EMPTY_EXPAND_MAP;
	}
}

export function subscribeCrewJobExpand(listener: () => void): () => void {
	expandListeners.add(listener);
	const onStorage = (event: StorageEvent) => {
		if (event.key === null || event.key === CREW_JOB_EXPAND_KEY) {
			cachedRawExpand = undefined;
			listener();
		}
	};
	if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
	return () => {
		expandListeners.delete(listener);
		if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
	};
}

/** Saves one job's expand/collapse choice in localStorage and notifies listeners. */
export function writeCrewJobExpanded(
	jobId: string,
	expanded: boolean,
	storage: StorageLike | undefined = defaultStorage(),
): Record<string, boolean> {
	const next = { ...readCrewJobExpandMap(storage), [jobId]: expanded };
	const serialized = JSON.stringify(next);
	if (storage) {
		try {
			storage.setItem(CREW_JOB_EXPAND_KEY, serialized);
		} catch {
			// Quota or privacy mode: ignore persistence error.
		}
	}
	if (storage === defaultStorage()) {
		cachedRawExpand = serialized;
		cachedExpandMap = next;
	}
	for (const listener of expandListeners) listener();
	return next;
}

/** With no saved choice: open while the job is open, closed once done or cancelled. */
export function isCrewJobExpanded(job: Pick<CrewJob, "id" | "phase">, savedMap: Readonly<Record<string, boolean>>): boolean {
	if (Object.prototype.hasOwnProperty.call(savedMap, job.id)) {
		return Boolean(savedMap[job.id]);
	}
	return isOpenJob(job);
}
