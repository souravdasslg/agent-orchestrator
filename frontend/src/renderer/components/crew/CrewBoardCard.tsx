// Fork addition (Crew). One board card per open crew job, drawn with the
// board's own card (product-ui SessionCardView): the job's faces where an agent
// avatar sits, its one branch, and the board's needs-you tint while the plan
// waits for the user's yes. A plan waiting for a yes goes in In review, as a
// session waiting on a person does; a job at work goes in Building. The card
// keeps the board's own status colours and only words them for the crew.
import { SessionCardView, type BoardPullRequestLabels, type KanbanColumn } from "@aoagents/product-ui";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { GitBranch } from "@/components/app-icons";
import { useCrewJobs, useCrewMembers } from "../../hooks/useCrew";
import { isOpenJob, membersOnJob } from "../../lib/crew/crew-jobs";
import { useCrewClient } from "../../lib/crew/crew-client";
import { crewAvailable, whenCrew } from "../../lib/crew/crew-scope";
import { formatTimeCompact } from "../../lib/format-time";
import type { CrewJob, CrewMember } from "../../types/crew";
import type { SessionStatus, WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { ProductExternalLink } from "../ProductExternalLink";
import type { PlanSummary } from "../../lib/plans/plans-types";
import { PlanCardGlance } from "../plans/PlanCardGlance";
import { CrewFaceStack } from "./CrewFace";

export interface CrewBoardCards {
	/** One board entry per open job, for the board's lanes. */
	sessions: WorkspaceSession[];
	/** The card for a crew entry; null for anything else. */
	render: (session: WorkspaceSession) => ReactNode | null;
}

const NONE: CrewBoardCards = { sessions: [], render: () => null };

/** The board's own fields for a job: its lane and status, read by the lanes and by the card alike. */
function cardFields(job: CrewJob) {
	const waiting = job.phase === "awaiting_approval";
	return {
		id: `crew-job:${job.id}`,
		title: job.title,
		branch: job.branch,
		kanbanColumn: (waiting ? "needs_review" : "building") satisfies KanbanColumn,
		status: (waiting ? "needs_input" : "working") satisfies SessionStatus,
		provider: "claude-code",
		updatedAt: job.updatedAt,
	} as const;
}

function useCrewBoardCardsLive(
	projectId: string | undefined,
	hostId: string | undefined,
	workspace: WorkspaceSummary | undefined,
	boardPlans?: Map<string, PlanSummary>,
): CrewBoardCards {
	const runsJobs = useCrewClient().jobs !== undefined;
	const enabled = runsJobs && Boolean(projectId) && !hostId && crewAvailable(workspace);
	const jobs = useCrewJobs(projectId ?? "", enabled);
	const members = useCrewMembers(projectId ?? "", enabled);
	return useMemo(() => {
		if (!enabled || !workspace) return NONE;
		const open = (jobs.data ?? []).filter(isOpenJob);
		if (open.length === 0) return NONE;
		const crew = members.data ?? [];
		const byCardId = new Map<string, CrewJob>(open.map((job) => [cardFields(job).id, job]));
		return {
			sessions: open.map((job) => ({ ...cardFields(job), workspaceId: workspace.id, workspaceName: workspace.name, kind: "worker", mode: "chat", runtimeConnected: false, prs: [] })),
			render: (session) => {
				const job = byCardId.get(session.id);
				return job ? <CrewBoardCard job={job} members={crew} plan={boardPlans?.get(session.id)} /> : null;
			},
		};
	}, [enabled, jobs.data, members.data, workspace, boardPlans]);
}

/** The project's open crew jobs as board cards; empty when crews are off, the board is not a local project's, or its engine runs no jobs. */
export const useCrewBoardCards: typeof useCrewBoardCardsLive = whenCrew(useCrewBoardCardsLive, () => NONE);

/** The board's sessions with the crew's cards first; the same list while there are none. */
export function withCrewCards(cards: CrewBoardCards, sessions: WorkspaceSession[]): WorkspaceSession[] {
	return cards.sessions.length > 0 ? [...cards.sessions, ...sessions] : sessions;
}

export function CrewBoardCard({ job, members, plan }: { job: CrewJob; members: readonly CrewMember[]; plan?: PlanSummary }) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const penHolder = job.pen ? members.find((member) => member.id === job.pen) : undefined;
	return (
		<div data-crew-board-card={job.id}>
			<SessionCardView
				branchIcon={<GitBranch aria-hidden="true" className="size-icon-glyph shrink-0" />}
				externalLink={ProductExternalLink}
				footer={plan ? <PlanCardGlance plan={plan} /> : undefined}
				labels={{
					formatTime: formatTimeCompact,
					intakeIssue: (id) => t("shell.intakeIssue", { id }),
					pr: prLabels(t),
					updatedAt: (timestamp) => t("shell.lastMessageAt", { time: formatTimeCompact(timestamp) }),
				}}
				onOpen={() => void navigate({ to: "/projects/$projectId/crew", params: { projectId: job.projectId }, search: { job: job.id } })}
				renderAvatar={() => <CrewFaceStack members={membersOnJob(job, members)} ringClassName="ring-transparent" />}
				session={{
					...cardFields(job),
					...(job.prUrl ? { prs: [{ number: job.prNumber ?? 0, state: "open" as const, title: job.title, url: job.prUrl }] } : {}),
					// The card's own status words, in the slot that replaces the board's
					// phrase; a custom presentation would turn the needs-you tint off.
					prMix: { lead: statusWords(job, penHolder?.name, t), detail: "" },
				}}
			/>
		</div>
	);
}

function statusWords(job: CrewJob, penHolder: string | undefined, t: TFunction): string {
	if (job.phase === "awaiting_approval") return t("crew.plan.waitingForYes");
	return penHolder ? t("crew.board.editing", { name: penHolder }) : t("crew.state.working");
}

/** A crew card shows no PRs yet; the board's own words for them. */
function prLabels(t: TFunction): BoardPullRequestLabels {
	return {
		short: t("pr.short"),
		states: { closed: t("pr.state.closed"), draft: t("pr.state.draft"), merged: t("pr.state.merged"), open: t("pr.state.open") },
	};
}
