// Fork addition (Crew). Expandable crew job rows for the sidebar: each job sits
// as its own row with chevron, two overlapping 16px faces, title (with shimmer
// while automatic naming runs), and live status glyph or age; expanding opens a
// tree of its members with faces and live session-backed states.
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Pause, Pencil, SpinningIcon } from "@/components/app-icons";
import { useArchiveCrewJob, useRenameCrewJob } from "../../hooks/useCrew";
import { crewRunState, isOpenJob, seatLastActivityAt } from "../../lib/crew/crew-jobs";
import { formatTimeTerse } from "../../lib/format-time";
import { getSessionRowIndicator } from "../../lib/session-presentation";
import {
	getCrewJobExpandSnapshot,
	isCrewJobExpanded,
	subscribeCrewJobExpand,
	writeCrewJobExpanded,
} from "../../lib/shell/crew-sidebar";
import { cn } from "../../lib/utils";
import type { NeedsYouReasonKey } from "../../lib/shell/needs-you";
import { useUiStore } from "../../stores/ui-store";
import type { CrewJob, CrewMember, CrewSeat } from "../../types/crew";
import type { WorkspaceSession } from "../../types/workspace";
import { NAV_ROW_HIGHLIGHT_HOST_CLASS, NavRowHighlight } from "../NavRowHighlight";
import { ShellIcons } from "../shell/shell-icons";
import { CrewFace } from "./CrewFace";
import { CrewJobContextMenu, CrewJobHoverMenu, CrewJobRenameInput } from "./CrewJobMenu";
import "./crew.css";

const FALLBACK_LOOK = "violet.conductor";

const SERVER_EXPAND_MAP: Readonly<Record<string, boolean>> = Object.freeze({});

function useCrewExpandMap(): Readonly<Record<string, boolean>> {
	return useSyncExternalStore(
		subscribeCrewJobExpand,
		getCrewJobExpandSnapshot,
		() => SERVER_EXPAND_MAP,
	);
}

function useActiveCrewRoom(projectId: string): {
	onRoom: boolean;
	jobId: string | null;
	memberId: string | null;
	routeSessionId: string | null;
} {
	return useRouterState({
		select: (state) => {
			const pathname = state.location.pathname;
			const sessionPrefix = `/projects/${projectId}/sessions/`;
			const routeSessionId = pathname.startsWith(sessionPrefix) ? pathname.slice(sessionPrefix.length).split("/")[0] || null : null;
			const onRoom = pathname === `/projects/${projectId}/crew`;
			if (!onRoom) return { onRoom: false, jobId: null, memberId: null, routeSessionId };
			const search = state.location.search as { job?: unknown; member?: unknown } | undefined;
			const searchJob = search && typeof search.job === "string" && search.job ? search.job : null;
			const searchMember = search && typeof search.member === "string" && search.member ? search.member : null;
			if (searchJob && searchMember) {
				return { onRoom: true, jobId: searchJob, memberId: searchMember, routeSessionId };
			}
			const raw = typeof state.location.searchStr === "string" ? state.location.searchStr : "";
			if (!raw) return { onRoom: true, jobId: searchJob, memberId: searchMember, routeSessionId };
			const params = new URLSearchParams(raw.startsWith("?") ? raw.slice(1) : raw);
			return {
				onRoom: true,
				jobId: searchJob ?? params.get("job"),
				memberId: searchMember ?? params.get("member"),
				routeSessionId,
			};
		},
	});
}

function memberForSeat(seat: CrewSeat, membersById: ReadonlyMap<string, CrewMember>): Pick<CrewMember, "look" | "name"> {
	const found = membersById.get(seat.memberId);
	if (found) return found;
	return { look: FALLBACK_LOOK, name: seat.memberId };
}

type SeatVisualState = "editing" | "input" | "working" | "next" | "done" | "standby" | "failed" | "paused" | "idle";

export function deriveMemberSidebarState(
	job: CrewJob,
	seat: CrewSeat,
	liveSession: WorkspaceSession | undefined,
): SeatVisualState {
	const liveIndicator = liveSession ? getSessionRowIndicator(liveSession) : undefined;
	const hasSession = Boolean(seat.sessionId && !seat.standby);
	const isWorking = liveIndicator !== undefined ? liveIndicator === "working" : seat.state === "working";
	const isWaitingOnYou = liveIndicator !== undefined ? liveIndicator === "input" : seat.waiting?.kind === "input";
	const isFailed = liveSession ? liveSession.status === "exited" || liveSession.isTerminated === true : seat.state === "failed";

	const run = crewRunState(job, isWorking);

	if (isWaitingOnYou) return "input";
	if (run === "stillRunning") return "working";
	if (run === "active" && job.pen === seat.memberId && (isWorking || seat.state === "working")) return "editing";
	if (isWorking) return "working";
	if (seat.standby && !hasSession) return "standby";
	if (seat.waiting?.kind === "pen") return "next";
	if (seat.state === "done") return "done";
	if (isFailed) return "failed";
	if (run === "paused") return "paused";
	return "idle";
}

function deriveJobSidebarGlyph(
	job: CrewJob,
	sessionsById: ReadonlyMap<string, WorkspaceSession>,
	needsYouReason?: NeedsYouReasonKey,
): "input" | "paused" | "working" | "failed" | "age" {
	if (needsYouReason) return "input";
	if (!isOpenJob(job)) return "age";
	if (job.phase === "awaiting_approval") return "input";
	if (job.pausedAt) return "paused";
	let anyWorking = false;
	let anyFailed = false;
	for (const seat of job.seats) {
		const live = seat.sessionId ? sessionsById.get(seat.sessionId) : undefined;
		const st = deriveMemberSidebarState(job, seat, live);
		if (st === "input") return "input";
		if (st === "editing" || st === "working") anyWorking = true;
		if (st === "failed") anyFailed = true;
	}
	if (anyWorking) return "working";
	if (anyFailed) return "failed";
	return "age";
}

export interface CrewJobRowProps {
	job: CrewJob;
	members: readonly CrewMember[];
	sessionsById: ReadonlyMap<string, WorkspaceSession>;
	activeSessionId?: string;
	isFirstOpenJob?: boolean;
	needsYouReason?: NeedsYouReasonKey;
}

export function CrewJobRow({
	job,
	members,
	sessionsById,
	activeSessionId,
	isFirstOpenJob = false,
	needsYouReason,
}: CrewJobRowProps) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const expandMap = useCrewExpandMap();
	const roomRoute = useActiveCrewRoom(job.projectId);
	const effectiveActiveSessionId = activeSessionId ?? roomRoute.routeSessionId ?? undefined;
	const renameJob = useRenameCrewJob();
	const archiveJob = useArchiveCrewJob();
	const showGlobalToast = useUiStore((s) => s.showGlobalToast);
	const [renaming, setRenaming] = useState(false);
	const [renameDraft, setRenameDraft] = useState(job.title);
	const expanded = isCrewJobExpanded(job, expandMap);
	const open = isOpenJob(job);
	const matchesThisJob = roomRoute.onRoom && (roomRoute.jobId === job.id || (!roomRoute.jobId && isFirstOpenJob));
	const isRoomActive = matchesThisJob && !roomRoute.memberId;
	const isNaming = job.titleSource === "pending";

	const membersById = useMemo(() => {
		const map = new Map<string, CrewMember>();
		for (const member of members) map.set(member.id, member);
		return map;
	}, [members]);

	const faceMembers = useMemo(() => {
		const primary = job.seats.filter((s) => !s.standby);
		const source = primary.length > 0 ? primary : job.seats;
		return source.slice(0, 2).map((seat) => ({
			key: seat.memberId,
			member: memberForSeat(seat, membersById),
		}));
	}, [job.seats, membersById]);

	const jobGlyph = deriveJobSidebarGlyph(job, sessionsById, needsYouReason);
	const age = formatTimeTerse(job.updatedAt || job.createdAt);

	const openRoom = useCallback(() => {
		void navigate({ to: "/projects/$projectId/crew", params: { projectId: job.projectId }, search: { job: job.id } });
	}, [job.id, job.projectId, navigate]);

	const openMemberInRoom = useCallback(
		(memberId: string) => {
			void navigate({
				to: "/projects/$projectId/crew",
				params: { projectId: job.projectId },
				search: { job: job.id, member: memberId },
			});
		},
		[job.id, job.projectId, navigate],
	);

	const openCrewPage = useCallback(() => {
		void navigate({ to: "/projects/$projectId/crew/manage", params: { projectId: job.projectId } });
	}, [job.projectId, navigate]);

	const startRename = useCallback(() => {
		setRenameDraft(job.title);
		setRenaming(true);
	}, [job.title]);

	const cancelRename = useCallback(() => {
		setRenaming(false);
		setRenameDraft(job.title);
	}, [job.title]);

	const commitRename = useCallback(() => {
		const trimmed = renameDraft.trim();
		setRenaming(false);
		if (!trimmed || trimmed === job.title) return;
		void renameJob.mutateAsync({ jobId: job.id, title: trimmed }).catch(() => undefined);
	}, [job.id, job.title, renameDraft, renameJob]);

	const handleArchive = useCallback(() => {
		void archiveJob.mutateAsync({ jobId: job.id, archived: true }).catch((err: unknown) => {
			const code = (err as { code?: string } | undefined)?.code;
			const msg =
				code === "CREW_JOB_OPEN"
					? t("crew.sidebar.archiveRefused", "Finish or cancel this job before archiving it.")
					: err instanceof Error
						? err.message
						: t("crew.sidebar.archiveRefused", "Finish or cancel this job before archiving it.");
			showGlobalToast(msg, "error");
		});
	}, [archiveJob, job.id, showGlobalToast, t]);

	const menuActions = useMemo(
		() => ({ openRoom, openCrewPage, startRename, archive: handleArchive }),
		[openRoom, openCrewPage, startRename, handleArchive],
	);

	const toggleExpanded = useCallback(
		(e: React.MouseEvent) => {
			e.stopPropagation();
			writeCrewJobExpanded(job.id, !expanded);
		},
		[expanded, job.id],
	);

	const rowInner = (
		<div
			className={cn(
				"group/crewjob relative mx-2 flex h-[30px] w-[calc(100%-16px)] items-center rounded-md",
				isRoomActive && "bg-[var(--color-interactive-active)]",
			)}
			data-crew-job-row={job.id}
			data-session-row={job.id}
			data-crew-job-phase={job.phase}
			data-crew-job-expanded={expanded ? "true" : "false"}
			data-active={isRoomActive ? "true" : undefined}
		>
			{!isRoomActive ? <NavRowHighlight /> : null}
			<button
				type="button"
				aria-label={expanded ? t("crew.sidebar.collapseJob", { title: job.title, defaultValue: "Collapse {{title}}" }) : t("crew.sidebar.expandJob", { title: job.title, defaultValue: "Expand {{title}}" })}
				aria-expanded={expanded}
				data-crew-job-chevron={job.id}
				onClick={toggleExpanded}
				className="relative z-[2] ml-[6px] grid size-[12px] shrink-0 place-items-center text-[var(--shell-faint)] hover:text-foreground"
			>
				<ChevronRight
					strokeWidth={2.6}
					aria-hidden="true"
					className={cn("size-icon-xs transition-transform duration-150 motion-reduce:transition-none", expanded && "rotate-90")}
				/>
			</button>

			{renaming ? (
				<div className="relative z-[2] ml-[6px] flex min-w-0 flex-1 items-center gap-[6px] pr-2">
					<span className={cn("crew-job-faces", !open && "opacity-55")} aria-hidden="true">
						{faceMembers.map(({ key, member }) => (
							<span key={key}>
								<CrewFace member={member} size="xs" />
							</span>
						))}
					</span>
					<CrewJobRenameInput
						title={job.title}
						draft={renameDraft}
						onDraftChange={setRenameDraft}
						onCommit={commitRename}
						onCancel={cancelRename}
					/>
				</div>
			) : (
				<button
					type="button"
					aria-current={isRoomActive ? "page" : undefined}
					data-crew-job-open={job.id}
					onClick={openRoom}
					className={cn(
						NAV_ROW_HIGHLIGHT_HOST_CLASS,
						"relative z-[1] flex h-full min-w-0 flex-1 items-center gap-[6px] rounded-md pl-[6px] pr-2 text-left text-control font-medium leading-none transition-none select-none",
						open ? "text-foreground" : "text-muted-foreground",
					)}
				>
					<span className={cn("crew-job-faces", !open && "opacity-55")} aria-hidden="true">
						{faceMembers.map(({ key, member }) => (
							<span key={key}>
								<CrewFace member={member} size="xs" />
							</span>
						))}
					</span>

					<span className="flex min-w-0 flex-1 items-center">
						<span className={cn("min-w-0 truncate", isNaming && "font-[450] text-muted-foreground")}>{job.title}</span>
						{isNaming ? <span className="crew-naming-shimmer shrink-0" data-crew-naming-shimmer="" aria-hidden="true" /> : null}
					</span>

					<span
						className="shell-tabular flex shrink-0 items-center gap-[5px] text-caption text-[var(--shell-faint)] group-hover/crewjob:opacity-0 group-focus-within/crewjob:opacity-0"
						data-crew-job-end={job.id}
					>
						{jobGlyph === "input" ? (
							<span className="text-control font-bold leading-none text-[var(--color-status-in-review)]" data-crew-job-glyph="input">?</span>
						) : jobGlyph === "paused" ? (
							<Pause aria-hidden="true" className="size-icon-xs text-muted-foreground" data-crew-job-glyph="paused" />
						) : jobGlyph === "failed" ? (
							<span className="text-control font-bold leading-none text-destructive" data-crew-job-glyph="failed">!</span>
						) : jobGlyph === "working" ? (
							<SpinningIcon icon={ShellIcons.LoaderCircle} className="size-icon-xs animate-spin text-[var(--color-status-working)] motion-reduce:animate-none" data-crew-job-glyph="working" />
						) : (
							<span data-crew-job-age="">{age}</span>
						)}
					</span>
				</button>
			)}

			{!renaming ? (
				<div className="absolute right-1 z-[3] flex items-center opacity-0 group-hover/crewjob:opacity-100 group-focus-within/crewjob:opacity-100">
					<CrewJobHoverMenu job={job} isCurrentCrewSession={isRoomActive} actions={menuActions} />
				</div>
			) : null}
		</div>
	);

	return (
		<div className="relative" data-crew-job-group={job.id}>
			<CrewJobContextMenu job={job} isCurrentCrewSession={isRoomActive} actions={menuActions}>
				{rowInner}
			</CrewJobContextMenu>

			{expanded && job.seats.length > 0 ? (
				<div className="relative" data-crew-job-members={job.id}>
					<span
						aria-hidden="true"
						className="pointer-events-none absolute bottom-[6px] left-[19px] top-0 w-px bg-[var(--crew-tree-line)]"
					/>
					{job.seats.map((seat) => {
						const member = memberForSeat(seat, membersById);
						const hasSession = Boolean(seat.sessionId && !seat.standby);
						const liveSession = hasSession && seat.sessionId ? sessionsById.get(seat.sessionId) : undefined;
						const visualState = deriveMemberSidebarState(job, seat, liveSession);
						const memberActive = Boolean(
							(matchesThisJob && roomRoute.memberId === seat.memberId) ||
								(hasSession && effectiveActiveSessionId && seat.sessionId === effectiveActiveSessionId),
						);
						const dimmed = visualState === "idle" || visualState === "paused" || visualState === "standby";

						const seatAge = visualState === "idle" ? formatTimeTerse(seatLastActivityAt(seat, liveSession)) : "";
						const holdsPenIdle = visualState === "idle" && job.pen === seat.memberId;

						const handleMemberClick = () => {
							openMemberInRoom(seat.memberId);
						};

						return (
							<div
								key={seat.memberId}
								className={cn(
									"relative mx-2 flex h-[26px] w-[calc(100%-16px)] items-center rounded-md",
									memberActive && "bg-[var(--color-interactive-active)]",
								)}
								data-crew-member-row={`${job.id}:${seat.memberId}`}
								data-crew-member-state={visualState}
								data-active={memberActive ? "true" : undefined}
							>
								<button
									type="button"
									aria-current={memberActive ? "page" : undefined}
									onClick={handleMemberClick}
									className={cn(
										NAV_ROW_HIGHLIGHT_HOST_CLASS,
										"relative flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pl-[33px] pr-2 text-left text-control font-[450] leading-none transition-none select-none",
										memberActive
											? "text-foreground"
											: dimmed
												? "text-muted-foreground"
												: "text-[var(--shell-row-text,var(--foreground))]",
									)}
								>
									{!memberActive ? <NavRowHighlight /> : null}
									<span className={cn("relative z-[1] inline-flex shrink-0", visualState === "standby" && "opacity-65")}>
										<CrewFace member={member} size="xs" />
									</span>
									<span className="relative z-[1] min-w-0 flex-1 truncate">{member.name}</span>
									<span
										className="relative z-[1] flex shrink-0 items-center gap-[5px] text-caption text-[var(--shell-faint)]"
										data-crew-member-status={visualState}
									>
										{visualState === "editing" ? (
											<>
												<ShellIcons.Pencil size={12} aria-hidden="true" className="text-[var(--color-status-in-review)]" data-crew-pen-icon="" />
												<SpinningIcon icon={ShellIcons.LoaderCircle} className="size-icon-xs animate-spin text-[var(--color-status-working)] motion-reduce:animate-none" data-crew-spinner="" />
											</>
										) : visualState === "input" ? (
											<span className="text-control font-bold leading-none text-[var(--color-status-in-review)]">?</span>
										) : visualState === "working" ? (
											<SpinningIcon icon={ShellIcons.LoaderCircle} className="size-icon-xs animate-spin text-[var(--color-status-working)] motion-reduce:animate-none" data-crew-spinner="" />
										) : visualState === "next" ? (
											<span>{t("crew.sidebar.next", "Next")}</span>
										) : visualState === "done" ? (
											<ShellIcons.Check size={12} aria-hidden="true" className="text-muted-foreground" data-crew-done-icon="" />
										) : visualState === "standby" ? (
											<span>{t("crew.sidebar.calledLast", "Called last")}</span>
										) : visualState === "failed" ? (
											<span className="text-control font-bold leading-none text-destructive" data-crew-failed-icon="">!</span>
										) : visualState === "paused" ? (
											<Pause aria-hidden="true" className="size-icon-xs text-muted-foreground" data-crew-paused-icon="" />
										) : holdsPenIdle || seatAge ? (
											<>
												{holdsPenIdle ? <Pencil aria-hidden="true" className="size-icon-xs text-muted-foreground" data-crew-pen-idle="" /> : null}
												{seatAge ? <span data-crew-member-age="">{seatAge}</span> : null}
											</>
										) : null}
									</span>
								</button>
							</div>
						);
					})}
				</div>
			) : null}
		</div>
	);
}

export function CrewJobRows({
	jobs,
	members,
	sessionsById,
	activeSessionId,
	firstOpenJobId,
}: {
	jobs: readonly CrewJob[];
	members: readonly CrewMember[];
	sessionsById: ReadonlyMap<string, WorkspaceSession>;
	activeSessionId?: string;
	firstOpenJobId?: string;
}) {
	if (jobs.length === 0) return null;
	return (
		<>
			{jobs.map((job) => (
				<CrewJobRow
					key={job.id}
					job={job}
					members={members}
					sessionsById={sessionsById}
					activeSessionId={activeSessionId}
					isFirstOpenJob={firstOpenJobId === job.id}
				/>
			))}
		</>
	);
}
