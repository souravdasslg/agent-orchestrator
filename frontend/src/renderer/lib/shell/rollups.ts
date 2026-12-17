// Fork addition (Shell). Pure rollups for sidebar project counts and the
// Running list across workspaces and crew jobs; Needs you delegates to needs-you.ts.

import type { CrewJob, CrewMember } from "../../types/crew";
import type { WorkspaceSummary } from "../../types/workspace";
import { isSessionRowWorking } from "../session-presentation";
import {
	needsYouForProject,
	parseTimestampMs,
	selectNeedsYou,
	sessionTimestamp,
	visibleProjectSessions,
	type NeedsYouAction,
	type NeedsYouGroup,
	type NeedsYouItem,
	type NeedsYouReasonKey,
} from "./needs-you";

export {
	selectNeedsYou as buildNeedsYouList,
	visibleProjectSessions,
	type NeedsYouAction,
	type NeedsYouGroup,
	type NeedsYouItem,
	type NeedsYouReasonKey,
};

export interface RunningItem {
	id: string;
	kind: "crew_job" | "session";
	title: string;
	projectId: string;
	projectName: string;
	provider?: string;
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

export function projectCounts(workspace: WorkspaceSummary, crewJobs: readonly CrewJob[] = []): ProjectCounts {
	const sessions = visibleProjectSessions(workspace);
	let working = 0;
	for (const session of sessions) {
		if (isSessionRowWorking(session)) {
			working += 1;
		}
	}
	const crewJobsByProject = crewJobs.length > 0 ? { [workspace.id]: crewJobs } : undefined;
	const needsYou = needsYouForProject([workspace], workspace.id, crewJobsByProject).length;
	return { needsYou, working };
}

export function sidebarNeedsYouCount(items: readonly NeedsYouItem[]): number {
	return items.length;
}

export function pullRequestsWaitingOnYouCount(items: readonly NeedsYouItem[]): number {
	let count = 0;
	for (const item of items) {
		if (item.reasonKey === "needsReview") count += 1;
	}
	return count;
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
				provider: session.provider,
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
