// Fork addition (Shell). Board lane labels and adapter aligning the Your turn
// lane strictly with the unified Needs you selector while keeping other lanes
// where the daemon places them.

import { toKanbanColumn } from "@aoagents/product-ui";
import type { TFunction } from "i18next";
import type { MessageKey } from "../../i18n";
import type { CrewJob } from "../../types/crew";
import type { KanbanColumn, WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { isOpenJob } from "../crew/crew-jobs";
import { boardKanbanColumnOrder, getKanbanColumnView, type KanbanColumnView } from "../session-presentation";
import { withoutCrewSeatSessions } from "./crew-sidebar";
import { isAgentFixingMergeConflict, needsYouForProject, selectNeedsYou } from "./needs-you";

export interface BoardCrewCardsInput {
	jobs: readonly CrewJob[];
	sessions: readonly WorkspaceSession[];
}

export const SHELL_BOARD_LANE_LABEL_KEYS: Readonly<Record<Exclude<KanbanColumn, "archive">, MessageKey>> = {
	building: "shell.board.laneWorking",
	validating: "shell.board.laneChecking",
	needs_review: "shell.board.laneYourTurn",
	ready: "shell.board.laneReadyToMerge",
};

export function crewBoardCardId(jobId: string): string {
	return `crew-job:${jobId}`;
}

export function isFakeAgentActive(): boolean {
	return typeof window !== "undefined" && Boolean((window as { __aoFakeAgent?: unknown }).__aoFakeAgent);
}

export function getShellBoardColumns(t: TFunction): KanbanColumnView[] {
	return boardKanbanColumnOrder.map((column) => {
		const base = getKanbanColumnView(column, t);
		const labelKey = SHELL_BOARD_LANE_LABEL_KEYS[column as Exclude<KanbanColumn, "archive">];
		return labelKey ? { ...base, label: t(labelKey) } : base;
	});
}

function hasMergeConflict(session: WorkspaceSession): boolean {
	return (
		session.displayStatus === "Merge conflicts" ||
		session.branchState?.conflicts === true ||
		(session.prs ?? []).some((pr) => pr.state === "open" && pr.mergeability === "conflicting")
	);
}

function nonNeedsYouFallbackLane(session: WorkspaceSession): Exclude<KanbanColumn, "needs_review" | "archive"> {
	const display = session.displayStatus;
	const scmStatus = session.scmStatus ?? session.status;
	if (
		display === "Approved" ||
		display === "Mergeable" ||
		display === "Merged" ||
		display === "Closed without merge" ||
		(!display && (scmStatus === "approved" || scmStatus === "mergeable" || scmStatus === "merged"))
	) {
		return "ready";
	}
	if (hasMergeConflict(session) && isAgentFixingMergeConflict(session)) {
		return "building";
	}
	if (
		display === "CI failing" ||
		display === "Fixing CI failures" ||
		display === "Changes requested" ||
		display === "Addressing comments" ||
		display === "Draft" ||
		display === "Waiting on base PR" ||
		scmStatus === "ci_failed" ||
		scmStatus === "changes_requested" ||
		scmStatus === "draft" ||
		scmStatus === "review_pending" ||
		scmStatus === "pr_open"
	) {
		return "validating";
	}
	if (isAgentFixingMergeConflict(session)) {
		return "building";
	}
	const hasLivePr = (session.prs ?? []).some((pr) => pr.state === "open" || pr.state === "draft");
	return hasLivePr ? "validating" : "building";
}

export interface AdaptShellBoardSessionsInput {
	workspaces: readonly WorkspaceSummary[];
	projectId?: string;
	activeSessions: readonly WorkspaceSession[];
	crewCards: BoardCrewCardsInput;
	demoWorkspaceId?: string;
	demoSessions?: readonly WorkspaceSession[];
}

export function resolveShellShowProjectEmpty({
	projectId,
	isLoaded,
	hasProjects,
	activeCount,
	crewCount,
}: {
	projectId?: string;
	isLoaded: boolean;
	hasProjects: boolean;
	activeCount: number;
	crewCount: number;
}): boolean {
	return projectId !== undefined && isLoaded && hasProjects && activeCount === 0 && crewCount === 0;
}

export function adaptShellBoardSessions({
	workspaces,
	projectId,
	activeSessions,
	crewCards,
	demoWorkspaceId,
	demoSessions,
}: AdaptShellBoardSessionsInput): WorkspaceSession[] {
	const resolvedWorkspaces = demoSessions && demoWorkspaceId
		? workspaces.map((ws) => (ws.id === demoWorkspaceId ? { ...ws, sessions: [...demoSessions] } : ws))
		: workspaces;

	const crewJobsByProject: Record<string, CrewJob[]> = {};
	const openJobs: CrewJob[] = [];
	for (const job of crewCards.jobs) {
		(crewJobsByProject[job.projectId] ??= []).push(job);
		if (!job.archivedAt && isOpenJob(job)) {
			openJobs.push(job);
		}
	}

	const needsYouItems = projectId
		? needsYouForProject(resolvedWorkspaces, projectId, crewJobsByProject)
		: selectNeedsYou(resolvedWorkspaces, crewJobsByProject);

	const needsYouSessionKeys = new Set<string>();
	const needsYouCrewCardIds = new Set<string>();
	for (const item of needsYouItems) {
		if (item.jobId) {
			needsYouCrewCardIds.add(crewBoardCardId(item.jobId));
		} else if (item.sessionId) {
			needsYouSessionKeys.add(`${item.hostId ?? ""}:${item.sessionId}`);
		}
	}

	const hostByWorkspaceId = new Map<string, string>();
	if (needsYouSessionKeys.size > 0) {
		for (const ws of resolvedWorkspaces) {
			if (ws.hostId) hostByWorkspaceId.set(ws.id, ws.hostId);
		}
	}

	const dedupedActive = withoutCrewSeatSessions(activeSessions, openJobs);
	const combined = crewCards.sessions.length > 0 ? [...crewCards.sessions, ...dedupedActive] : dedupedActive;

	return combined.map((session) => {
		const isNeedsYou =
			needsYouCrewCardIds.has(session.id) ||
			(needsYouSessionKeys.size > 0 &&
				needsYouSessionKeys.has(`${session.hostId ?? hostByWorkspaceId.get(session.workspaceId) ?? ""}:${session.id}`));

		if (isNeedsYou) {
			return session.kanbanColumn === "needs_review"
				? session
				: { ...session, kanbanColumn: "needs_review" as const };
		}

		if (session.status === "no_signal" || session.displayStatus === "No signal") {
			return session.kanbanColumn === "building" ? session : { ...session, kanbanColumn: "building" as const };
		}

		const currentColumn = toKanbanColumn(session.kanbanColumn, session.status);
		if (currentColumn !== "needs_review") {
			return session;
		}
		return {
			...session,
			kanbanColumn: nonNeedsYouFallbackLane(session),
		};
	});
}
