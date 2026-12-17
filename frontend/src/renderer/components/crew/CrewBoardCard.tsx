// Fork addition (Crew). One board card per open crew job, drawn with the
// board's own card (product-ui SessionCardView): the job's faces where an agent
// avatar sits, its one branch, and the board's needs-you tint while the plan
// waits for the user's yes. A plan waiting for a yes goes in In review, as a
// session waiting on a person does; a job at work goes in Building. The card
// keeps the board's own status colours and only words them for the crew.
import { SessionCardView, type BoardPullRequestLabels, type KanbanColumn } from "@aoagents/product-ui";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { GitBranch } from "@/components/app-icons";
import { useArchiveCrewJob, useCrewJobs, useCrewMembers, useRenameCrewJob } from "../../hooks/useCrew";
import { isOpenJob, membersOnJob } from "../../lib/crew/crew-jobs";
import { useCrewClient } from "../../lib/crew/crew-client";
import { crewAvailable, whenCrew } from "../../lib/crew/crew-scope";
import { formatTimeCompact } from "../../lib/format-time";
import { crewBoardCardId } from "../../lib/shell/board-lanes";
import { isCrewSeatWaitingForInput } from "../../lib/shell/needs-you";
import { shellEnabled } from "../../lib/shell/shell-flag";
import { useUiStore } from "../../stores/ui-store";
import type { CrewJob, CrewMember } from "../../types/crew";
import type { SessionStatus, WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { ConfirmDialog } from "../ConfirmDialog";
import { ProductExternalLink } from "../ProductExternalLink";
import { Input } from "../ui/input";
import type { PlanSummary } from "../../lib/plans/plans-types";
import { PlanCardGlance } from "../plans/PlanCardGlance";
import { CrewFaceStack } from "./CrewFace";
import { CrewJobContextMenu } from "./CrewJobMenu";

export interface CrewBoardCards {
	/** Open crew jobs represented on this board. */
	jobs: readonly CrewJob[];
	/** One board entry per open job, for the board's lanes. */
	sessions: WorkspaceSession[];
	/** The card for a crew entry; null for anything else. */
	render: (session: WorkspaceSession) => ReactNode | null;
}

const NONE: CrewBoardCards = { jobs: [], sessions: [], render: () => null };
const MAX_JOB_TITLE_LEN = 80;

function hasSeatWaitingForInput(job: CrewJob): boolean {
	if (job.phase !== "running" && job.phase !== "planning") return false;
	return job.seats.some((seat) => isCrewSeatWaitingForInput(job, seat));
}

/** The board's own fields for a job: its lane and status, read by the lanes and by the card alike. */
function cardFields(job: CrewJob, shellOn: boolean) {
	const waiting = job.phase === "awaiting_approval" || (shellOn && hasSeatWaitingForInput(job));
	return {
		id: crewBoardCardId(job.id),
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
	const shellOn = shellEnabled();
	const runsJobs = useCrewClient().jobs !== undefined;
	const enabled = runsJobs && Boolean(projectId) && !hostId && crewAvailable(workspace);
	const jobs = useCrewJobs(projectId ?? "", enabled);
	const members = useCrewMembers(projectId ?? "", enabled);
	return useMemo(() => {
		if (!enabled || !workspace) return NONE;
		const open = (jobs.data ?? []).filter(isOpenJob);
		if (open.length === 0) return NONE;
		const crew = members.data ?? [];
		const byCardId = new Map<string, CrewJob>();
		const sessions: WorkspaceSession[] = [];
		for (const job of open) {
			const fields = cardFields(job, shellOn);
			byCardId.set(fields.id, job);
			sessions.push({
				...fields,
				workspaceId: workspace.id,
				workspaceName: workspace.name,
				kind: "worker",
				mode: "chat",
				runtimeConnected: false,
				prs: [],
			});
		}
		return {
			jobs: open,
			sessions,
			render: (session) => {
				const job = byCardId.get(session.id);
				return job ? <CrewBoardCard job={job} members={crew} plan={boardPlans?.get(session.id)} /> : null;
			},
		};
	}, [enabled, jobs.data, members.data, workspace, boardPlans, shellOn]);
}

/** The project's open crew jobs as board cards; empty when crews are off, the board is not a local project's, or its engine runs no jobs. */
export const useCrewBoardCards: typeof useCrewBoardCardsLive = whenCrew(useCrewBoardCardsLive, () => NONE);

/** The board's sessions with the crew's cards first; the same list while there are none. */
export function withCrewCards(cards: CrewBoardCards, sessions: WorkspaceSession[]): WorkspaceSession[] {
	return cards.sessions.length > 0 ? [...cards.sessions, ...sessions] : sessions;
}

function ShellCrewBoardCardMenu({
	job,
	onOpenRoom,
	children,
}: {
	job: CrewJob;
	onOpenRoom: () => void;
	children: ReactNode;
}) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const renameJob = useRenameCrewJob();
	const archiveJob = useArchiveCrewJob();
	const showGlobalToast = useUiStore((s) => s.showGlobalToast);
	const [renameOpen, setRenameOpen] = useState(false);
	const [draft, setDraft] = useState(job.title);
	const inputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (!renameOpen) return;
		const frame = requestAnimationFrame(() => inputRef.current?.select());
		return () => cancelAnimationFrame(frame);
	}, [renameOpen]);

	const openCrewPage = useCallback(() => {
		void navigate({ to: "/projects/$projectId/crew/manage", params: { projectId: job.projectId } });
	}, [job.projectId, navigate]);

	const startRename = useCallback(() => {
		setDraft(job.title);
		setRenameOpen(true);
	}, [job.title]);

	const archive = useCallback(() => {
		void archiveJob.mutateAsync({ jobId: job.id, archived: true }).catch((err: unknown) => {
			const code = (err as { code?: string } | undefined)?.code;
			const msg =
				code === "CREW_JOB_OPEN"
					? t("crew.sidebar.archiveRefused")
					: err instanceof Error
						? err.message
						: t("crew.sidebar.archiveRefused");
			showGlobalToast(msg, "error");
		});
	}, [archiveJob, job.id, showGlobalToast, t]);

	const actions = useMemo(
		() => ({ openRoom: onOpenRoom, openCrewPage, startRename, archive }),
		[archive, onOpenRoom, openCrewPage, startRename],
	);

	const trimmed = draft.trim();
	const saveRename = () => {
		setRenameOpen(false);
		if (!trimmed || trimmed === job.title) return;
		void renameJob.mutateAsync({ jobId: job.id, title: trimmed }).catch(() => undefined);
	};

	return (
		<>
			<CrewJobContextMenu job={job} actions={actions}>
				{children}
			</CrewJobContextMenu>
			<ConfirmDialog
				confirmDisabled={!trimmed}
				confirmLabel={t("crew.sidebar.rename")}
				description={null}
				onConfirm={saveRename}
				onOpenChange={setRenameOpen}
				open={renameOpen}
				title={t("crew.sidebar.renameJob", { title: job.title })}
			>
				<Input
					aria-label={t("crew.sidebar.renameJob", { title: job.title })}
					maxLength={MAX_JOB_TITLE_LEN}
					onChange={(event) => setDraft(event.target.value)}
					onKeyDown={(event) => {
						if (event.key !== "Enter" || event.nativeEvent.isComposing || !trimmed) return;
						event.preventDefault();
						saveRename();
					}}
					ref={inputRef}
					value={draft}
				/>
			</ConfirmDialog>
		</>
	);
}

export function CrewBoardCard({ job, members, plan }: { job: CrewJob; members: readonly CrewMember[]; plan?: PlanSummary }) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const shellOn = shellEnabled();
	const seatWaiting = shellOn && hasSeatWaitingForInput(job);
	const penHolder = job.pen ? members.find((member) => member.id === job.pen) : undefined;
	const openRoom = useCallback(() => {
		void navigate({ to: "/projects/$projectId/crew", params: { projectId: job.projectId }, search: { job: job.id } });
	}, [job.id, job.projectId, navigate]);
	const card = (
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
				onOpen={openRoom}
				renderAvatar={() => <CrewFaceStack members={membersOnJob(job, members)} ringClassName="ring-transparent" />}
				session={{
					...cardFields(job, shellOn),
					...(job.prUrl ? { prs: [{ number: job.prNumber ?? 0, state: "open" as const, title: job.title, url: job.prUrl }] } : {}),
					// The card's own status words, in the slot that replaces the board's
					// phrase; a custom presentation would turn the needs-you tint off.
					prMix: { lead: statusWords(job, penHolder?.name, shellOn, seatWaiting, t), detail: "" },
				}}
			/>
		</div>
	);
	return shellOn ? <ShellCrewBoardCardMenu job={job} onOpenRoom={openRoom}>{card}</ShellCrewBoardCardMenu> : card;
}

function statusWords(
	job: CrewJob,
	penHolder: string | undefined,
	shellOn: boolean,
	seatWaiting: boolean,
	t: TFunction,
): string {
	if (job.phase === "awaiting_approval") {
		return shellOn ? t("shell.session.statusPlanNeedsYes") : t("crew.plan.waitingForYes");
	}
	if (seatWaiting) {
		return t("shell.session.statusNeedsYou");
	}
	if (penHolder) {
		return shellOn ? t("shell.board.crewEditing", { name: penHolder }) : t("crew.board.editing", { name: penHolder });
	}
	return t("crew.state.working");
}

/** A crew card shows no PRs yet; the board's own words for them. */
function prLabels(t: TFunction): BoardPullRequestLabels {
	return {
		short: t("pr.short"),
		states: { closed: t("pr.state.closed"), draft: t("pr.state.draft"), merged: t("pr.state.merged"), open: t("pr.state.open") },
	};
}
