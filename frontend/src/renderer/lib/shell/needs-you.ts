// Fork addition (Shell). Single source of truth for the Needs you selector.

import type { TraySessionEntry } from "../../../shared/tray";
import type { CrewJob, CrewSeat } from "../../types/crew";
import {
	isOrchestratorSession,
	sortedWorkerSessions,
	type WorkspaceSession,
	type WorkspaceSummary,
} from "../../types/workspace";
import { withoutBotSessions } from "../bots";
import { getSessionRowMarker, isSessionRowWorking } from "../session-presentation";
import { isArchivedSession } from "../standalone-archive";

export type NeedsYouGroup = "crew_plan" | "input" | "attention" | "review";

export type NeedsYouAction = "review_plan" | "answer" | "open";

export type NeedsYouReasonKey =
	| "planWaiting"
	| "askedQuestion"
	| "ciFailing"
	| "mergeConflicts"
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

export interface SessionNeedsYouMatch {
	group: Exclude<NeedsYouGroup, "crew_plan">;
	action: Exclude<NeedsYouAction, "review_plan">;
	reasonKey: Exclude<NeedsYouReasonKey, "planWaiting">;
}

export interface NeedsYouCursor {
	sessionId?: string;
	hostId?: string;
	jobId?: string;
}

const GROUP_PRIORITY: Record<NeedsYouGroup, number> = {
	crew_plan: 0,
	input: 1,
	attention: 2,
	review: 3,
};

const CREW_TRAY_SESSION_PREFIX = "crew-job:";

export function visibleProjectSessions(workspace: WorkspaceSummary): WorkspaceSession[] {
	const sessions = workspace.sessions ?? [];
	const base = workspace.shared
		? [...sessions].sort((a, b) => Number(isOrchestratorSession(b)) - Number(isOrchestratorSession(a)))
		: sortedWorkerSessions(sessions);
	return withoutBotSessions(base).filter((session) => session.isTerminated !== true);
}

/** Builder default: a working agent is treated as already handling a merge conflict. */
export function isAgentFixingMergeConflict(session: WorkspaceSession): boolean {
	if (isSessionRowWorking(session)) return true;
	return session.activity == null && session.status === "working";
}

function hasSessionMergeConflict(session: WorkspaceSession): boolean {
	return (
		session.displayStatus === "Merge conflicts" ||
		session.branchState?.conflicts === true ||
		(session.prs ?? []).some((pr) => pr.state === "open" && pr.mergeability === "conflicting")
	);
}

export function classifySessionNeedsYou(session: WorkspaceSession): SessionNeedsYouMatch | null {
	const sectionStatus = session.scmStatus ?? session.status;
	const display = session.displayStatus;

	if (
		isArchivedSession(session) ||
		sectionStatus === "terminated" ||
		display === "Terminated" ||
		display === "Closed without merge"
	) {
		return null;
	}

	const marker = getSessionRowMarker(session);
	if (marker === "input") {
		return { group: "input", action: "answer", reasonKey: "askedQuestion" };
	}

	const isSettledPr = display === "Merged" || (!display && sectionStatus === "merged");
	const isCiFailing =
		display === "CI failing" ||
		(!display && (session.status === "ci_failed" || session.scmStatus === "ci_failed"));
	if (isCiFailing && session.autoInjectCI === false) {
		return { group: "attention", action: "open", reasonKey: "ciFailing" };
	}

	if (!isSettledPr && hasSessionMergeConflict(session)) {
		if (!isAgentFixingMergeConflict(session)) {
			return { group: "attention", action: "open", reasonKey: "mergeConflicts" };
		}
		return null;
	}

	if (
		isCiFailing ||
		display === "Fixing CI failures" ||
		display === "Changes requested" ||
		display === "Addressing comments" ||
		(!display && (session.status === "changes_requested" || session.scmStatus === "changes_requested"))
	) {
		return null;
	}

	if (marker === "review") {
		return { group: "review", action: "open", reasonKey: "needsReview" };
	}

	return null;
}

export function isSessionNeedingYou(session: WorkspaceSession): boolean {
	return classifySessionNeedsYou(session) !== null;
}

export function isCrewSeatWaitingForInput(job: CrewJob, seat: CrewSeat): boolean {
	if (seat.standby) return false;
	if (seat.waiting?.kind === "input") return true;
	return !seat.waiting && seat.state === "waiting" && job.phase === "running";
}

export function parseTimestampMs(ts: string | undefined): number {
	if (!ts) return 0;
	const ms = Date.parse(ts);
	return Number.isFinite(ms) ? ms : 0;
}

export function sessionTimestamp(session: WorkspaceSession): string {
	return session.lastInteractionAt ?? session.lastUserMessageAt ?? session.updatedAt ?? session.createdAt ?? "";
}

export function selectNeedsYou(
	workspaces: readonly WorkspaceSummary[],
	crewJobsByProject: Readonly<Record<string, readonly CrewJob[]>> = {},
): NeedsYouItem[] {
	const items: NeedsYouItem[] = [];

	for (const workspace of workspaces) {
		const claimedSessionIds = new Set<string>();
		const jobs = workspace.hostId ? [] : (crewJobsByProject[workspace.id] ?? []);

		for (const job of jobs) {
			if (job.archivedAt) continue;
			if (job.phase === "awaiting_approval") {
				const ts = job.updatedAt || job.createdAt;
				for (const seat of job.seats) {
					if (seat.sessionId && seat.waiting?.kind === "approval") {
						claimedSessionIds.add(seat.sessionId);
					}
				}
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
				for (const seat of job.seats) {
					if (!isCrewSeatWaitingForInput(job, seat)) continue;
					if (seat.sessionId) claimedSessionIds.add(seat.sessionId);
					const ts = job.updatedAt || job.createdAt;
					items.push({
						id: `crew-input:${job.id}:${seat.memberId}`,
						group: "input",
						action: "answer",
						reasonKey: "askedQuestion",
						title: job.title,
						projectId: workspace.id,
						projectName: workspace.name,
						jobId: job.id,
						sessionId: seat.sessionId,
						memberIds: [seat.memberId],
						timestamp: ts,
						sortMs: parseTimestampMs(ts),
					});
				}
			}
		}

		for (const session of visibleProjectSessions(workspace)) {
			if (claimedSessionIds.has(session.id)) continue;
			const match = classifySessionNeedsYou(session);
			if (!match) continue;
			const ts = sessionTimestamp(session);
			const hostId = session.hostId ?? workspace.hostId;
			items.push({
				id: hostId ? `session:${hostId}:${session.id}` : `session:${session.id}`,
				group: match.group,
				action: match.action,
				reasonKey: match.reasonKey,
				title: session.title || session.id,
				projectId: workspace.id,
				projectName: workspace.name,
				sessionId: session.id,
				hostId,
				timestamp: ts,
				sortMs: parseTimestampMs(ts),
			});
		}
	}

	items.sort((a, b) => {
		const groupDiff = GROUP_PRIORITY[a.group] - GROUP_PRIORITY[b.group];
		if (groupDiff !== 0) return groupDiff;
		const timeDiff = b.sortMs - a.sortMs;
		if (timeDiff !== 0) return timeDiff;
		return a.id.localeCompare(b.id);
	});
	return items;
}

export function needsYouCount(
	workspaces: readonly WorkspaceSummary[],
	crewJobsByProject: Readonly<Record<string, readonly CrewJob[]>> = {},
): number {
	return selectNeedsYou(workspaces, crewJobsByProject).length;
}

export function needsYouForProject(
	workspaces: readonly WorkspaceSummary[],
	projectId: string,
	crewJobsByProject: Readonly<Record<string, readonly CrewJob[]>> = {},
): NeedsYouItem[] {
	const matching = workspaces.filter((w) => w.id === projectId);
	if (matching.length === 0) return [];
	return selectNeedsYou(matching, crewJobsByProject);
}

export function encodeCrewTraySessionId(jobId: string): string {
	return `${CREW_TRAY_SESSION_PREFIX}${jobId}`;
}

export function decodeCrewTraySessionId(sessionId: string): string | null {
	return sessionId.startsWith(CREW_TRAY_SESSION_PREFIX)
		? sessionId.slice(CREW_TRAY_SESSION_PREFIX.length) || null
		: null;
}

export function needsYouToTraySessions(items: readonly NeedsYouItem[]): TraySessionEntry[] {
	const entries: TraySessionEntry[] = [];
	for (const item of items) {
		const sessionId =
			item.action === "review_plan" && item.jobId
				? encodeCrewTraySessionId(item.jobId)
				: item.sessionId ?? (item.jobId ? encodeCrewTraySessionId(item.jobId) : undefined);
		if (!sessionId) continue;
		entries.push({
			projectId: item.projectId,
			projectName: item.projectName,
			sessionId,
			title: item.title,
			zone: "action",
		});
	}
	return entries;
}

function matchesNeedsYouCursor(item: NeedsYouItem, current: NeedsYouCursor): boolean {
	if (current.jobId && item.jobId === current.jobId && (!current.sessionId || item.sessionId === current.sessionId)) {
		return true;
	}
	if (current.sessionId && item.sessionId === current.sessionId && (item.hostId ?? "") === (current.hostId ?? "")) {
		return true;
	}
	return false;
}

export function stepNeedsYouItem(
	items: readonly NeedsYouItem[],
	current: NeedsYouCursor,
	direction: -1 | 1,
): NeedsYouItem | undefined {
	if (items.length === 0) return undefined;
	const currentIndex = items.findIndex((item) => matchesNeedsYouCursor(item, current));
	if (currentIndex === -1) {
		return direction === 1 ? items[0] : items[items.length - 1];
	}
	if (items.length === 1) return undefined;
	const nextIndex = (((currentIndex + direction) % items.length) + items.length) % items.length;
	return items[nextIndex];
}
