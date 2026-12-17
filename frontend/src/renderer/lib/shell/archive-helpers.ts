// Fork addition (Shell). Filtering, grouping, and metadata helpers for the
// full-page Archive surface.

import { agentLabel } from "../agent-options";
import { withoutBotSessions } from "../bots";
import { sessionBranchPresentation } from "../session-branch";
import { isArchivedSession } from "../standalone-archive";
import {
	CLOUD_PROJECT_KIND,
	isScratchpadWorkspace,
	ownScratchpadWorkspaces,
	STANDALONE_WORKSPACE_ID,
	workerSessions,
	type PullRequestFacts,
	type WorkspaceSession,
	type WorkspaceSummary,
} from "../../types/workspace";
import { forkHidesCloud } from "./shell-flags";

const DAY_MS = 86_400_000;

export type ArchiveTimeGroupId = "today" | "thisWeek" | "older";

export type ArchiveOutcomeKind = "merged" | "closed" | "terminated";

export interface ArchiveScopeProject {
	id: string;
	name: string;
	count: number;
}

export interface ArchiveTimeGroup {
	id: ArchiveTimeGroupId;
	sessions: WorkspaceSession[];
}

export interface ArchiveCollection {
	allSessions: WorkspaceSession[];
	scopedSessions: WorkspaceSession[];
	projects: ArchiveScopeProject[];
	quickCount: number;
	totalCount: number;
	activeProject: WorkspaceSummary | undefined;
}

function newestFirst(left: WorkspaceSession, right: WorkspaceSession): number {
	return right.updatedAt.localeCompare(left.updatedAt);
}

export function visibleLocalWorkspaces(workspaces: readonly WorkspaceSummary[]): WorkspaceSummary[] {
	const hideCloud = forkHidesCloud();
	return workspaces.filter(
		(workspace) => !workspace.hostId && !(hideCloud && workspace.kind === CLOUD_PROJECT_KIND),
	);
}

function archivedSessionsInWorkspace(workspace: WorkspaceSummary): WorkspaceSession[] {
	return withoutBotSessions(workerSessions(workspace.sessions)).filter(isArchivedSession);
}

export function collectArchiveData(
	workspaces: readonly WorkspaceSummary[],
	scopeProjectId?: string,
): ArchiveCollection {
	const visibleWorkspaces = visibleLocalWorkspaces(workspaces);
	const regularProjects = visibleWorkspaces.filter(
		(workspace) => workspace.id !== STANDALONE_WORKSPACE_ID && !isScratchpadWorkspace(workspace),
	);
	const quickSessions = withoutBotSessions(
		workerSessions(ownScratchpadWorkspaces(visibleWorkspaces).flatMap((workspace) => workspace.sessions)),
	)
		.filter(isArchivedSession)
		.sort(newestFirst);

	const projects: ArchiveScopeProject[] = regularProjects.map((workspace) => ({
		id: workspace.id,
		name: workspace.name,
		count: archivedSessionsInWorkspace(workspace).length,
	}));

	const allSessions = visibleWorkspaces
		.flatMap((workspace) => archivedSessionsInWorkspace(workspace))
		.sort(newestFirst);

	let scopedSessions: WorkspaceSession[];
	if (!scopeProjectId) {
		scopedSessions = allSessions;
	} else if (scopeProjectId === STANDALONE_WORKSPACE_ID) {
		scopedSessions = quickSessions;
	} else {
		const target = regularProjects.find((workspace) => workspace.id === scopeProjectId);
		scopedSessions = target ? archivedSessionsInWorkspace(target).sort(newestFirst) : [];
	}

	return {
		allSessions,
		scopedSessions,
		projects,
		quickCount: quickSessions.length,
		totalCount: allSessions.length,
		activeProject: regularProjects.find((workspace) => workspace.id === scopeProjectId),
	};
}

export function archiveOutcome(session: WorkspaceSession): {
	kind: ArchiveOutcomeKind;
	pr?: PullRequestFacts;
} {
	const prs = session.prs ?? [];
	const merged = prs.find((pr) => pr.state === "merged");
	if (merged) return { kind: "merged", pr: merged };
	const closed = prs.find((pr) => pr.state === "closed");
	if (closed) return { kind: "closed", pr: closed };
	if (session.status === "merged") return { kind: "merged", pr: prs[0] };
	return { kind: "terminated", pr: prs[0] };
}

export function archiveSearchText(session: WorkspaceSession): string {
	const outcome = archiveOutcome(session);
	return [
		session.title,
		sessionBranchPresentation(session).branch,
		session.workspaceName,
		agentLabel(session.provider),
		session.provider,
		outcome.kind,
		...(session.prs ?? []).map((pr) => `#${pr.number}`),
	]
		.filter(Boolean)
		.join("\n")
		.toLowerCase();
}

export function filterArchivedSessions(sessions: readonly WorkspaceSession[], query: string): WorkspaceSession[] {
	const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
	if (tokens.length === 0) return [...sessions];
	return sessions.filter((session) => {
		const haystack = archiveSearchText(session);
		return tokens.every((token) => haystack.includes(token));
	});
}

export function groupArchivedByRecency(
	sessions: readonly WorkspaceSession[],
	nowMs: number = Date.now(),
): ArchiveTimeGroup[] {
	const startOfToday = new Date(nowMs);
	startOfToday.setHours(0, 0, 0, 0);
	const todayCutoff = startOfToday.getTime();
	const weekCutoff = todayCutoff - 6 * DAY_MS;

	const today: WorkspaceSession[] = [];
	const thisWeek: WorkspaceSession[] = [];
	const older: WorkspaceSession[] = [];

	for (const session of sessions) {
		const updatedMs = Date.parse(session.updatedAt);
		if (Number.isFinite(updatedMs) && updatedMs >= todayCutoff) {
			today.push(session);
		} else if (Number.isFinite(updatedMs) && updatedMs >= weekCutoff) {
			thisWeek.push(session);
		} else {
			older.push(session);
		}
	}

	const groups: ArchiveTimeGroup[] = [];
	if (today.length > 0) groups.push({ id: "today", sessions: today });
	if (thisWeek.length > 0) groups.push({ id: "thisWeek", sessions: thisWeek });
	if (older.length > 0) groups.push({ id: "older", sessions: older });
	return groups;
}

export function formatArchiveAge(isoDate: string | null | undefined, nowMs: number = Date.now()): string {
	if (!isoDate) return "";
	const timestamp = Date.parse(isoDate);
	if (!Number.isFinite(timestamp)) return "";
	const diffMinutes = Math.max(0, Math.floor((nowMs - timestamp) / 60_000));
	if (diffMinutes < 1) return "now";
	if (diffMinutes < 60) return `${diffMinutes}m`;
	const diffHours = Math.floor(diffMinutes / 60);
	if (diffHours < 24) return `${diffHours}h`;
	const diffDays = Math.floor(diffHours / 24);
	if (diffDays < 7) return `${diffDays}d`;
	return `${Math.floor(diffDays / 7)}w`;
}
