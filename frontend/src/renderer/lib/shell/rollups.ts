// Fork addition (Shell). Pure rollups for sidebar project counts, the Needs you
// queue, and the Running list across workspaces and crew jobs.
// Fork exception to DESIGN.md: plain numeric counts in sidebar rows and live
// operational lists on Home (approved 9 Dec).

import type { CrewJob, CrewMember } from "../../types/crew";
import { isOrchestratorSession, sortedWorkerSessions, type WorkspaceSession, type WorkspaceSummary } from "../../types/workspace";
import { withoutBotSessions } from "../bots";
import { getSessionRowMarker, isSessionRowWorking, type SessionRowMarker } from "../session-presentation";

export type NeedsYouGroup = "crew_plan" | "input" | "attention" | "review";

export type NeedsYouAction = "review_plan" | "answer" | "open";

export type NeedsYouReasonKey =
	| "planWaiting"
	| "askedQuestion"
	| "ciFailing"
	| "mergeConflicts"
	| "changesRequested"
	| "needsReview";

export interface NeedsYouItem {
	id: string;
	group: NeedsYouGroup;
	action: NeedsYouAction;
	reasonKey: NeedsYouReasonKey;
	title: string;
	projectId: string;
	projectName: string;
	sessionId?: string;
	hostId?: string;
	jobId?: string;
	memberIds?: string[];
	timestamp: string;
	sortMs: number;
}

export interface RunningItem {
	id: string;
	kind: "crew_job" | "session";
	title: string;
	projectId: string;
	projectName: string;
	sessionId?: string;
	hostId?: string;
	jobId?: string;
	penMemberId?: string;
	penMemberName?: string;
	memberIds?: string[];
	timestamp: string;
	sortMs: number;
}

export interface ProjectCounts {
	needsYou: number;
	working: number;
}

const GROUP_PRIORITY: Record<NeedsYouGroup, number> = {
	crew_plan: 0,
	input: 1,
	attention: 2,
	review: 3,
};

/** Same session filtering as Sidebar's ProjectItem: drop orchestrators (except shared), bots, and terminated sessions. */
export function visibleProjectSessions(workspace: WorkspaceSummary): WorkspaceSession[] {
	const base = workspace.shared
		? [...workspace.sessions].sort((a, b) => Number(isOrchestratorSession(b)) - Number(isOrchestratorSession(a)))
		: sortedWorkerSessions(workspace.sessions);
	return withoutBotSessions(base).filter((session) => session.isTerminated !== true);
}

function isCrewJobWaitingOnUser(job: CrewJob): boolean {
	if (job.phase === "awaiting_approval") return true;
	if (job.phase === "done" || job.phase === "cancelled") return false;
	return job.seats.some((seat) => seat.waiting?.kind === "input");
}

/** Per-project plain figures: input + attention sessions + waiting crew jobs, and working sessions. */
export function projectCounts(workspace: WorkspaceSummary, crewJobs: readonly CrewJob[] = []): ProjectCounts {
	const sessions = visibleProjectSessions(workspace);
	let needsYou = 0;
	let working = 0;
	for (const session of sessions) {
		if (isSessionRowWorking(session)) {
			working += 1;
		}
		const marker = getSessionRowMarker(session);
		if (marker === "input" || marker === "attention") {
			needsYou += 1;
		}
	}
	for (const job of crewJobs) {
		if (job.archivedAt) continue;
		if (isCrewJobWaitingOnUser(job)) {
			needsYou += 1;
		}
	}
	return { needsYou, working };
}

function parseTimestampMs(ts: string | undefined): number {
	if (!ts) return 0;
	const ms = Date.parse(ts);
	return Number.isFinite(ms) ? ms : 0;
}

function sessionTimestamp(session: WorkspaceSession): string {
	return session.lastInteractionAt ?? session.lastUserMessageAt ?? session.updatedAt ?? session.createdAt;
}

function reasonForMarker(marker: SessionRowMarker, displayStatus?: string): NeedsYouReasonKey {
	if (marker === "input") return "askedQuestion";
	if (marker === "attention") {
		if (displayStatus === "CI failing") return "ciFailing";
		if (displayStatus === "Merge conflicts") return "mergeConflicts";
		if (displayStatus === "Changes requested") return "changesRequested";
		return "ciFailing";
	}
	return "needsReview";
}

/**
 * Builds the Needs you list for Home and the sidebar badge.
 * Order: crew plans -> input -> attention -> review; newest first within each group.
 */
export function buildNeedsYouList(
	workspaces: readonly WorkspaceSummary[],
	crewJobsByProject: Readonly<Record<string, readonly CrewJob[]>> = {},
): NeedsYouItem[] {
	const items: NeedsYouItem[] = [];

	for (const workspace of workspaces) {
		const jobs = crewJobsByProject[workspace.id] ?? [];
		for (const job of jobs) {
			if (job.archivedAt) continue;
			if (job.phase === "awaiting_approval") {
				const ts = job.updatedAt || job.createdAt;
				items.push({
					id: `crew-plan:${job.id}`,
					group: "crew_plan",
					action: "review_plan",
					reasonKey: "planWaiting",
					title: job.title,
					projectId: workspace.id,
					projectName: workspace.name,
					jobId: job.id,
					memberIds: job.seats.filter((s) => !s.standby).map((s) => s.memberId),
					timestamp: ts,
					sortMs: parseTimestampMs(ts),
				});
			} else if (job.phase === "planning" || job.phase === "running") {
				const waitingSeat = job.seats.find((s) => s.waiting?.kind === "input");
				if (waitingSeat) {
					const ts = job.updatedAt || job.createdAt;
					items.push({
						id: `crew-input:${job.id}:${waitingSeat.memberId}`,
						group: "input",
						action: "answer",
						reasonKey: "askedQuestion",
						title: job.title,
						projectId: workspace.id,
						projectName: workspace.name,
						jobId: job.id,
						sessionId: waitingSeat.sessionId,
						memberIds: [waitingSeat.memberId],
						timestamp: ts,
						sortMs: parseTimestampMs(ts),
					});
				}
			}
		}

		for (const session of visibleProjectSessions(workspace)) {
			const marker = getSessionRowMarker(session);
			if (marker !== "input" && marker !== "attention" && marker !== "review") continue;
			const ts = sessionTimestamp(session);
			items.push({
				id: `session:${session.id}`,
				group: marker,
				action: marker === "input" ? "answer" : "open",
				reasonKey: reasonForMarker(marker, session.displayStatus),
				title: session.title || session.id,
				projectId: workspace.id,
				projectName: workspace.name,
				sessionId: session.id,
				hostId: session.hostId,
				timestamp: ts,
				sortMs: parseTimestampMs(ts),
			});
		}
	}

	items.sort((a, b) => {
		const groupDiff = GROUP_PRIORITY[a.group] - GROUP_PRIORITY[b.group];
		if (groupDiff !== 0) return groupDiff;
		return b.sortMs - a.sortMs;
	});
	return items;
}

/** Sidebar Needs you count excludes review items (Home shows them, the count leaves them out). */
export function sidebarNeedsYouCount(items: readonly NeedsYouItem[]): number {
	return items.filter((item) => item.group !== "review").length;
}

/** Builds the Running list for Home: running crew jobs plus working sessions (deduplicating seat sessions). */
export function buildRunningList(
	workspaces: readonly WorkspaceSummary[],
	crewJobsByProject: Readonly<Record<string, readonly CrewJob[]>> = {},
	crewMembersByProject: Readonly<Record<string, readonly CrewMember[]>> = {},
): RunningItem[] {
	const items: RunningItem[] = [];
	const claimedSessionIds = new Set<string>();

	for (const workspace of workspaces) {
		const jobs = crewJobsByProject[workspace.id] ?? [];
		const members = crewMembersByProject[workspace.id] ?? [];
		for (const job of jobs) {
			if (job.archivedAt || job.phase !== "running") continue;
			for (const seat of job.seats) {
				if (seat.sessionId) claimedSessionIds.add(seat.sessionId);
			}
			const ts = job.updatedAt || job.createdAt;
			const penMember = job.pen ? members.find((m) => m.id === job.pen) : undefined;
			items.push({
				id: `crew-job:${job.id}`,
				kind: "crew_job",
				title: job.title,
				projectId: workspace.id,
				projectName: workspace.name,
				jobId: job.id,
				penMemberId: job.pen,
				penMemberName: penMember?.name,
				memberIds: job.seats.filter((s) => !s.standby).map((s) => s.memberId),
				timestamp: ts,
				sortMs: parseTimestampMs(ts),
			});
		}

		for (const session of visibleProjectSessions(workspace)) {
			if (!isSessionRowWorking(session)) continue;
			if (claimedSessionIds.has(session.id)) continue;
			const ts = sessionTimestamp(session);
			items.push({
				id: `session:${session.id}`,
				kind: "session",
				title: session.title || session.id,
				projectId: workspace.id,
				projectName: workspace.name,
				sessionId: session.id,
				hostId: session.hostId,
				timestamp: ts,
				sortMs: parseTimestampMs(ts),
			});
		}
	}

	items.sort((a, b) => b.sortMs - a.sortMs);
	return items;
}
