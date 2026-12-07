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
import { crewUiEnabled } from "../../lib/crew/crew-flag";
import { formatTimeCompact } from "../../lib/format-time";
import type { CrewJob, CrewJobPhase, CrewMember } from "../../types/crew";
import type { SessionStatus, WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { ProductExternalLink } from "../ProductExternalLink";
import { CrewFaceStack } from "./CrewFace";
import { crewProjectEligible } from "./CrewSidebarRow";

const CARD_ID_PREFIX = "crew-job:";

const LANE: Partial<Record<CrewJobPhase, { column: KanbanColumn; status: SessionStatus }>> = {
	planning: { column: "building", status: "working" },
	awaiting_approval: { column: "needs_review", status: "needs_input" },
	running: { column: "building", status: "working" },
};

export interface CrewBoardCards {
	/** One board entry per open job, for the board's lanes. */
	sessions: WorkspaceSession[];
	/** The card for a crew entry; null for anything else. */
	render: (session: WorkspaceSession) => ReactNode | null;
}

const NONE: CrewBoardCards = { sessions: [], render: () => null };

/** The project's open crew jobs as board cards; empty when crews are off or the board is not a local project's. */
export function useCrewBoardCards(projectId: string | undefined, hostId: string | undefined, workspace: WorkspaceSummary | undefined): CrewBoardCards {
	const enabled = crewUiEnabled() && Boolean(projectId) && !hostId && workspace !== undefined && crewProjectEligible(workspace);
	const jobs = useCrewJobs(projectId ?? "", enabled);
	const members = useCrewMembers(projectId ?? "", enabled);
	return useMemo(() => {
		if (!enabled || !workspace) return NONE;
		const open = (jobs.data ?? []).filter((job) => LANE[job.phase]);
		if (open.length === 0) return NONE;
		const byCardId = new Map(open.map((job) => [CARD_ID_PREFIX + job.id, job]));
		const crew = members.data ?? [];
		return {
			sessions: open.map((job) => boardEntry(job, workspace)),
			render: (session) => {
				const job = byCardId.get(session.id);
				return job ? <CrewBoardCard job={job} members={crew} /> : null;
			},
		};
	}, [enabled, jobs.data, members.data, workspace]);
}

function boardEntry(job: CrewJob, workspace: WorkspaceSummary): WorkspaceSession {
	const lane = LANE[job.phase] ?? { column: "building", status: "working" };
	return {
		id: CARD_ID_PREFIX + job.id,
		workspaceId: workspace.id,
		workspaceName: workspace.name,
		title: job.title,
		provider: "claude-code",
		kind: "worker",
		mode: "chat",
		status: lane.status,
		kanbanColumn: lane.column,
		branch: job.branch,
		runtimeConnected: false,
		updatedAt: job.updatedAt,
		prs: [],
	};
}

export function CrewBoardCard({ job, members }: { job: CrewJob; members: readonly CrewMember[] }) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const lane = LANE[job.phase] ?? { column: "building" as const, status: "working" as const };
	const onJob = members.filter((member) => job.seats.some((seat) => seat.memberId === member.id && !seat.standby));
	const penHolder = job.pen ? members.find((member) => member.id === job.pen) : undefined;
	return (
		<div data-crew-board-card={job.id}>
			<SessionCardView
				branchIcon={<GitBranch aria-hidden="true" className="size-icon-2xs shrink-0" />}
				externalLink={ProductExternalLink}
				interactive
				labels={{
					formatTime: formatTimeCompact,
					intakeIssue: (id) => t("shell.intakeIssue", { id }),
					issue: (id) => t("shell.issueLink", { id }),
					pr: prLabels(t),
					updatedAt: (timestamp) => t("shell.lastMessageAt", { time: formatTimeCompact(timestamp) }),
				}}
				onOpen={() => void navigate({ to: "/projects/$projectId/crew", params: { projectId: job.projectId }, search: { job: job.id } })}
				renderAvatar={() => <CrewFaceStack members={onJob} size="xs" ringClassName="ring-transparent" />}
				session={{
					id: CARD_ID_PREFIX + job.id,
					title: job.title,
					branch: job.branch,
					kanbanColumn: lane.column,
					provider: "claude-code",
					status: lane.status,
					// The card's own status words, in the slot that replaces the board's
					// phrase; a custom presentation would turn the needs-you tint off.
					prMix: { lead: statusWords(job, penHolder?.name, t), detail: "" },
					updatedAt: job.updatedAt,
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
