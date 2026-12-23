// Fork addition (Crew). The Studio: one crew session as a place to work from.
// A line on top says what is happening and what to do about it, the 3D room
// shows who is where, the crew stands along the bottom, and the side panel
// holds the conversation, the plan and the changes.
import { useRouter } from "@tanstack/react-router";
import { type CSSProperties, lazy, type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ChevronDown, CircleX, Ellipsis, GitPullRequest, LogOut, PanelBottomClose, PanelRight, PictureInPicture2, Pin, Users } from "@/components/app-icons";
import {
	useApproveCrewPlan,
	useCallCrewMember,
	useCancelCrewJob,
	useCrewHandoff,
	useCrewJobs,
	useCrewMembers,
	useCrewRoom,
	usePauseCrewJob,
	usePostToCrewRoom,
	useResumeCrewJob,
	useResumeCrewSeats,
} from "../../hooks/useCrew";
import { useResizable } from "../../hooks/useResizable";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { apiErrorCode, apiErrorMessage } from "../../lib/api-client";
import { aoBridge } from "../../lib/bridge";
import { mentionText } from "../../lib/cloud-mentions";
import { captainOf, crewSeatActivity, isOpenJob, jobToOpen, membersById, membersOnJob, resolveStepOwnerId } from "../../lib/crew/crew-jobs";
import { crewNextStep, crewRunFacts } from "../../lib/crew/crew-next-step";
import { crewAvailable } from "../../lib/crew/crew-scope";
import { useClockNowMs } from "../../lib/format-time";
import { clientForSessionHost } from "../../lib/host-clients";
import { isMacPlatform } from "../../lib/platform";
import { type NeedsYouItem, selectNeedsYou } from "../../lib/shell/needs-you";
import { isEditableElement, isManagedOverlayOpen, usePageEscape } from "../../lib/shell/page-escape";
import { sessionsByIdFrom } from "../../lib/shell/sessions-by-id";
import { shellEnabled } from "../../lib/shell/shell-flag";
import { buildRoom, type RoomPerson } from "../../lib/studio/room-model";
import { studioBridge, useStudioWindow } from "../../lib/studio/studio-window";
import { cn } from "../../lib/utils";
import type { CrewJob, CrewMember } from "../../types/crew";
import { ConfirmDialog } from "../ConfirmDialog";
import { CrewFaceStack } from "../crew/CrewFace";
import { formatCrewSeatSubline } from "../crew/CrewPanel";
import { CrewPlanDock, useCrewPlanChange } from "../crew/CrewPlanDock";
import { ResizeHandle } from "../ResizeHandle";
import "../shell/shell.css";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { ShortcutCaps } from "../ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import type { RoomPick } from "./room3d/room";
import type { RoomWords } from "./room3d/screens";
import type { RoomStage } from "./room3d/stage";
import { StudioCrewRow } from "./StudioCrewRow";
import { type StudioChatViews, StudioMemberPanel, StudioSessionPanel, type StudioTab } from "./StudioPanel";
import type { StudioTag } from "./StudioRoom";
import { StudioStatusLine } from "./StudioStatusLine";
import { useSessionChanges } from "./useSessionChanges";
import "./studio.css";

const StudioRoom = lazy(() => import("./StudioRoom"));

type StudioMode = "main" | "window";

const NO_JOBS: CrewJob[] = [];
const NO_MEMBERS: CrewMember[] = [];
const PANEL = { default: 380, min: 320, max: 760, roomMin: 420 };

/** The macOS traffic lights sit over the bar, as over a full-screen artifact (SessionArtifactsView). */
const MAC_HEADER_CLASS = "min-h-traffic-light-clearance pl-(--size-titlebar-cluster-left) [html[data-native-fullscreen]_&]:min-h-9 [html[data-native-fullscreen]_&]:pl-1";
const dragStyle = isMacPlatform() ? ({ WebkitAppRegion: "drag" } as CSSProperties) : undefined;
const noDragStyle = isMacPlatform() ? ({ WebkitAppRegion: "no-drag" } as CSSProperties) : undefined;

export interface StudioScreenProps {
	projectId: string;
	mode: StudioMode;
	embeddedInShell?: boolean;
	/** In the main window: back to the board. */
	onExit?: () => void;
	/** The crew session's own page; from the Studio window it opens in the main window. */
	onOpenRoom: (jobId?: string) => void;
	/** Opens a member's own session, or its Browser tab, in the main window. */
	onOpenSession?: (sessionId: string, tab?: "chat" | "browser") => void;
	/** The start screen with Crew on. */
	onStartJob: () => void;
	onSwitchProject: (projectId: string) => void;
	onOpenPlan?: (planId: string) => void;
}

export function StudioScreen({ projectId, mode, embeddedInShell = false, onExit, onOpenRoom, onOpenSession, onStartJob, onSwitchProject, onOpenPlan }: StudioScreenProps) {
	const { t } = useTranslation();
	const workspaces = useWorkspaceQuery().data;
	const jobs = useCrewJobs(projectId).data ?? NO_JOBS;
	const members = useCrewMembers(projectId).data ?? NO_MEMBERS;
	const [pickedJobId, setPickedJobId] = useState<string>();
	const [selectedId, setSelectedId] = useState<string>();
	const [pickedTab, setTab] = useState<StudioTab>();
	const [panelOpen, setPanelOpen] = useState(true);
	const [confirmCancel, setConfirmCancel] = useState(false);
	const [needsIndex, setNeedsIndex] = useState(0);
	const stageRef = useRef<RoomStage | null>(null);
	const bodyRef = useRef<HTMLDivElement>(null);
	const panelRef = useRef<HTMLElement>(null);
	const [chatViews] = useState<StudioChatViews>(() => new Map());
	const now = useClockNowMs(true, 60_000);
	const shellOn = embeddedInShell || shellEnabled();

	const job = jobs.find((each) => each.id === pickedJobId) ?? jobToOpen(jobs);
	const messages = useCrewRoom(job?.id ?? "").data;
	const approve = useApproveCrewPlan();
	const post = usePostToCrewRoom(job?.id ?? "");
	const handoff = useCrewHandoff();
	const callMember = useCallCrewMember();
	const cancelJob = useCancelCrewJob();
	const pauseJob = usePauseCrewJob();
	const resumeJob = useResumeCrewJob();
	const { resumeSeats, resumingSessionIds, resumeError } = useResumeCrewSeats();
	const planChange = useCrewPlanChange();

	const workspace = workspaces?.find((each) => each.id === projectId);
	const projectName = workspace?.name ?? projectId;
	const sessionsById = useMemo(() => sessionsByIdFrom(workspaces ?? []), [workspaces]);
	const ownerSession = job?.ownerSessionId ? sessionsById.get(job.ownerSessionId) : undefined;
	const changes = useSessionChanges(ownerSession?.id);
	const byId = membersById(members);
	const captain = captainOf(members);

	const activity = useMemo(() => (job ? crewSeatActivity(job, sessionsById) : []), [job, sessionsById]);
	const facts = useMemo(() => (job ? crewRunFacts(job, activity) : undefined), [activity, job]);
	const elsewhere = useMemo(() => {
		const busy = new Map<string, string>();
		for (const other of jobs) {
			if (other.id === job?.id || !isOpenJob(other)) continue;
			for (const { seat, working } of crewSeatActivity(other, sessionsById)) if (working && !seat.standby) busy.set(seat.memberId, other.title);
		}
		return busy;
	}, [job?.id, jobs, sessionsById]);
	const model = useMemo(() => buildRoom(job, members, activity, elsewhere), [activity, elsewhere, job, members]);

	const tags = useMemo<StudioTag[]>(() => {
		const doingOf = ({ memberId, mark, elsewhere: other }: RoomPerson): string => {
			if (mark === "off") return other ? t("studio.elsewhere", { title: other }) : t("studio.notCalledIn");
			const seat = activity.find((each) => each.seat.memberId === memberId);
			return (seat && formatCrewSeatSubline(seat.seat, seat.editing, byId, t, shellOn, seat.run, now)) || t(mark === "next" ? "crew.sidebar.next" : `crew.state.${mark}`);
		};
		return model.people.map((person) => ({
			memberId: person.memberId,
			name: byId.get(person.memberId)?.name ?? person.memberId,
			mark: person.mark,
			doing: doingOf(person),
			holdsPen: person.holdsPen,
		}));
	}, [activity, byId, model.people, now, shellOn, t]);

	const step = job && facts ? crewNextStep(job, facts) : undefined;
	const needsUser = step === "approve" ? 1 : (facts?.asking.length ?? 0);
	const words = useMemo<RoomWords>(() => {
		const waiting = job?.phase === "awaiting_approval";
		return {
			title: projectName,
			columns: { todo: t("crew.panel.tasksTodo"), doing: t("crew.panel.tasksDoing"), done: t("crew.panel.tasksDone") },
			more: (count) => t("studio.more", { count }),
			plan: t("studio.job.planTab"),
			planState: !job?.plan ? "" : waiting ? t("crew.state.waiting") : job.plan.approvedAt ? t("studio.approved") : "",
			planTone: waiting ? "waiting" : "ready",
			planSteps: (job?.plan?.steps ?? []).map((text) => ({ text, ownerId: resolveStepOwnerId(job, text, members) })),
			monitor: {
				lead: needsUser > 0 ? t("studio.monitorAsk", { count: needsUser }) : changes?.files ? t("quickDetails.changes") : t("quickDetails.noChanges"),
				tone: needsUser > 0 ? "waiting" : "ready",
				...(changes?.files ? { additions: `+${changes.additions}`, deletions: `−${changes.deletions}`, files: t("quickDetails.filesChanged", { count: changes.files }) } : {}),
			},
		};
	}, [changes, job, members, needsUser, projectName, t]);
	const roomView = useMemo(() => ({ members, model, words, selectedId }), [members, model, selectedId, words]);

	const selectedMember = selectedId ? byId.get(selectedId) : undefined;
	const selectedTag = tags.find((each) => each.memberId === selectedId);
	const selectedSeat = activity.find((each) => each.seat.memberId === selectedId);
	const selectedSession = selectedSeat?.seat.standby ? undefined : selectedSeat?.live;

	const selectMember = useCallback((memberId: string) => {
		setSelectedId(memberId);
		setPanelOpen(true);
		stageRef.current?.focus(memberId);
	}, []);
	const letGo = useCallback(() => {
		setSelectedId(undefined);
		stageRef.current?.home();
	}, []);
	const openTab = useCallback((next: StudioTab, place?: "board" | "plan" | "changes") => {
		setSelectedId(undefined);
		setTab(next);
		setPanelOpen(true);
		if (place) stageRef.current?.lookAt(place);
	}, []);
	const toggleMember = (memberId: string) => (memberId === selectedId ? letGo() : selectMember(memberId));
	const pick = (picked: RoomPick) => {
		if (picked.kind === "member") selectMember(picked.memberId);
		else openTab(picked.kind === "changes" ? "changes" : "plan", picked.kind);
	};
	const showJob = (jobId: string) => {
		setPickedJobId(jobId);
		setSelectedId(undefined);
		stageRef.current?.home();
	};

	const actions = [approve, handoff, callMember, cancelJob, pauseJob, resumeJob];
	// A new action takes away what an earlier one left on screen.
	const act = (action: () => void) => {
		for (const each of [...actions, post]) if (each.isError) each.reset();
		action();
	};
	const failure = [handoff, callMember, cancelJob, pauseJob, resumeJob].find((each) => each.error)?.error;
	const error = failure ? apiErrorMessage(failure) : resumeError;
	const approveError = approve.error
		? apiErrorCode(approve.error) === "CREW_APPROVAL_USER_ONLY"
			? t(shellOn ? "crew.session.restartBackgroundService" : "crew.plan.restartDaemon")
			: t("crew.plan.approveError", { message: apiErrorMessage(approve.error) })
		: post.error
			? t("crew.room.postError", { message: apiErrorMessage(post.error) })
			: undefined;

	const stopTurn = (sessionId: string, hostId: string | undefined) => {
		void clientForSessionHost(hostId).POST("/api/v1/sessions/{sessionId}/conversation/interrupt", { params: { path: { sessionId } } }).catch(() => undefined);
	};

	const needsYou = useMemo(() => (workspace ? selectNeedsYou([workspace], { [projectId]: jobs }) : selectNeedsYou([{ id: projectId, name: projectId, path: "", sessions: [] }], { [projectId]: jobs })), [jobs, projectId, workspace]);
	// The status line already says what this session needs.
	const needsYouElsewhere = needsYou.filter((item) => item.jobId !== job?.id || !job);
	const openNext = () => {
		const item: NeedsYouItem | undefined = needsYouElsewhere[needsIndex % needsYouElsewhere.length];
		if (!item) return;
		setNeedsIndex(needsIndex + 1);
		if (item.jobId) showJob(item.jobId);
		else if (item.sessionId) onOpenSession?.(item.sessionId);
	};

	const router = useRouter({ warn: false });
	usePageEscape({
		enabled: mode === "main" || Boolean(selectedId),
		onDismissLayer: () => {
			if (!selectedId) return false;
			letGo();
			return true;
		},
		onNavigateBack: mode === "main" ? (embeddedInShell && router ? undefined : onExit) : () => undefined,
	});

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isEditableElement(event.target) || isManagedOverlayOpen()) return;
			// The same keys move through the panel's tabs and lists while focus is in there.
			if (event.target instanceof Element && event.target !== document.body && (!event.target.closest("[data-studio-mode]") || panelRef.current?.contains(event.target))) return;
			const stage = stageRef.current;
			const step = (by: number) => {
				if (members.length === 0) return;
				const from = members.findIndex((member) => member.id === selectedId);
				selectMember(members[(from + by + members.length) % members.length].id);
			};
			const keys: Record<string, () => void> = {
				ArrowLeft: () => stage?.turn(-0.4),
				ArrowRight: () => stage?.turn(0.4),
				ArrowUp: () => stage?.tilt(-0.18),
				ArrowDown: () => stage?.tilt(0.18),
				"+": () => stage?.zoom(0.78),
				"=": () => stage?.zoom(0.78),
				"-": () => stage?.zoom(1.28),
				"0": letGo,
				"[": () => step(selectedId ? -1 : 0),
				"]": () => step(1),
			};
			if (!Object.hasOwn(keys, event.key)) return;
			event.preventDefault();
			keys[event.key]();
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [letGo, members, selectMember, selectedId]);

	const { onPointerDown, onDoubleClick } = useResizable({
		cssVar: "--studio-panel-width",
		getCssTargets: useCallback(() => [panelRef.current], []),
		storageKey: "ao.studio.panelWidth",
		defaultWidth: PANEL.default,
		min: PANEL.min,
		max: useCallback(() => Math.max(PANEL.min, Math.min(PANEL.max, (bodyRef.current?.clientWidth || PANEL.max * 2) - PANEL.roomMin)), []),
		edge: "left",
		reclampOnWindowResize: true,
	});

	const planDock = job?.phase === "awaiting_approval" && captain ? (
		<div className="p-3">
			<CrewPlanDock
				captainName={captain.name}
				captain={captain}
				job={job}
				members={members}
				approving={approve.isPending}
				error={approveError}
				change={planChange}
				onApprove={() => act(() => approve.mutate(job.id, {
					onSuccess: () => {
						setTab("chat");
						stageRef.current?.home();
					},
				}))}
				onChange={(text, clientMessageId) => post.mutateAsync({ text: `${mentionText(captain)} ${text}`, mentions: [captain.id], clientMessageId })}
			/>
		</div>
	) : undefined;

	const overlayMain = mode === "main" && !embeddedInShell;
	const screen = (
		<div
			className={cn(
				"flex flex-col bg-background outline-none",
				overlayMain ? "fixed inset-0 z-overlay" : embeddedInShell ? "relative min-h-0 flex-1 overflow-hidden" : "relative h-screen",
			)}
			role={overlayMain ? "dialog" : "main"}
			aria-modal={overlayMain ? true : undefined}
			aria-label={t("studio.title")}
			data-page-escape-root=""
			data-testid="studio"
			data-studio-mode={mode}
			data-studio-embedded={embeddedInShell || undefined}
		>
			<header className={cn("studio-bar flex shrink-0 items-center gap-2.5 border-b border-border px-3.5", !embeddedInShell && isMacPlatform() && MAC_HEADER_CLASS)} style={embeddedInShell ? undefined : dragStyle}>
				<div className="flex min-w-0 shrink-0 items-center gap-1.5" style={noDragStyle}>
					{embeddedInShell ? null : <ProjectSwitcher projectId={projectId} members={members} onSwitch={onSwitchProject} />}
					{jobs.length > 0 || embeddedInShell ? <SessionSwitcher jobs={jobs} active={job} members={members} onSwitch={showJob} /> : null}
				</div>
				<div className="flex min-w-0 flex-1 items-center" style={noDragStyle}>
					<StudioStatusLine
						job={job}
						facts={facts}
						members={members}
						shellOn={shellOn}
						busy={pauseJob.isPending || resumeJob.isPending || resumingSessionIds.size > 0}
						actions={{
							onStart: onStartJob,
							onReviewPlan: () => openTab("plan", "plan"),
							onAnswer: selectMember,
							onResume: () => job && act(() => resumeJob.mutate(job.id)),
							onRestart: (sessionIds) => act(() => void resumeSeats(sessionIds)),
							onPause: () => job && act(() => pauseJob.mutate(job.id)),
						}}
					/>
				</div>
				<div className="workspace-topbar-actions flex shrink-0 items-center gap-1" style={noDragStyle}>
					{needsYouElsewhere.length > 0 ? (
						<Button type="button" size="sm" variant="secondary" data-testid="studio-needs-you-pill" onClick={openNext}>
							<span className="studio-needs-mark" aria-hidden="true">?</span>
							<span>{t("studio.needsYouPill", { count: needsYou.length })}</span>
						</Button>
					) : null}
					{job ? (
						<IconAction label={t(shellOn ? "studio.openCrewSession" : "studio.openRoom")} testId="studio-open-crew-session" onClick={() => onOpenRoom(job.id)}>
							<Users className="size-icon-md" aria-hidden="true" />
						</IconAction>
					) : null}
					{mode === "main" ? <MainWindowActions projectId={projectId} onExit={onExit} embeddedInShell={embeddedInShell} /> : <StudioWindowActions />}
					<IconAction label={t("studio.panel.toggle")} pressed={panelOpen} testId="studio-panel-toggle" onClick={() => setPanelOpen(!panelOpen)}>
						<PanelRight className="size-icon-md" aria-hidden="true" />
					</IconAction>
					{job && (job.prUrl || isOpenJob(job)) ? (
						<DropdownMenu>
							<DropdownMenuTrigger asChild>
								<Button type="button" size="icon-sm" variant="quiet" aria-label={t("studio.sessionMenu")} data-testid="studio-session-menu"><Ellipsis className="size-icon-md" aria-hidden="true" /></Button>
							</DropdownMenuTrigger>
							<DropdownMenuContent align="end">
								{job.prUrl ? (
									<DropdownMenuItem onSelect={() => void aoBridge.app.openExternal(job.prUrl ?? "")}>
										<GitPullRequest className="size-icon-sm" aria-hidden="true" />
										<span>{t("studio.job.openPR")}</span>
									</DropdownMenuItem>
								) : null}
								{isOpenJob(job) ? (
									<DropdownMenuItem variant="destructive" onSelect={() => setConfirmCancel(true)}>
										<CircleX className="size-icon-sm" aria-hidden="true" />
										<span>{t(shellOn ? "studio.session.cancel" : "studio.job.cancel")}</span>
									</DropdownMenuItem>
								) : null}
							</DropdownMenuContent>
						</DropdownMenu>
					) : null}
				</div>
			</header>
			{error ? <p role="alert" className="shrink-0 border-b border-border px-4 py-2 text-xs text-destructive" data-testid="studio-error">{error}</p> : null}

			<div ref={bodyRef} className="studio-body relative flex min-h-0 flex-1 overflow-hidden">
				<section aria-label={t("studio.view.room")} className="studio-stage relative min-w-0 flex-1 overflow-hidden">
					<Suspense fallback={null}>
						<StudioRoom view={roomView} tags={tags} jobId={job?.id} messages={messages} stageRef={stageRef} onPick={pick} onWholeRoom={letGo} />
					</Suspense>
					<StudioCrewRow members={members} tags={tags} selectedId={selectedId} onSelect={toggleMember} />
				</section>
				{panelOpen ? (
					<aside ref={panelRef} aria-label={selectedMember?.name ?? t("studio.session.tabsAria")} className="studio-panel relative shrink-0 border-l border-border" data-testid="studio-panel">
						<ResizeHandle side="left" edge={() => panelRef.current} onPointerDown={onPointerDown} onDoubleClick={onDoubleClick} />
						{selectedMember && selectedTag ? (
							<StudioMemberPanel
								key={selectedMember.id}
								projectId={projectId}
								projectName={projectName}
								job={job}
								member={selectedMember}
								members={members}
								mark={selectedTag.mark}
								doing={selectedTag.doing}
								messages={messages ?? []}
								session={selectedSession}
								onBack={letGo}
								onSelectMember={selectMember}
								onOpenSession={selectedSession && onOpenSession ? () => onOpenSession(selectedSession.id) : undefined}
								onOpenChanges={() => openTab("changes", "changes")}
								onShowBrowser={() => selectedSession && onOpenSession?.(selectedSession.id, "browser")}
								onCall={() => job && act(() => callMember.mutate({ jobId: job.id, memberId: selectedMember.id }))}
								onStop={() => selectedSession && stopTurn(selectedSession.id, selectedSession.hostId)}
								onHandOver={(toMemberId) => job && act(() => handoff.mutate({ jobId: job.id, toMemberId }))}
								busy={handoff.isPending || callMember.isPending}
								views={chatViews}
							/>
						) : (
							<StudioSessionPanel
								job={job}
								members={members}
								projectName={projectName}
								messages={messages ?? []}
								ownerSession={ownerSession}
								changedFiles={changes?.files}
								tab={pickedTab ?? (planDock ? "plan" : "chat")}
								onTabChange={setTab}
								onSelectMember={selectMember}
								onOpenPlan={onOpenPlan}
								planDock={planDock}
								views={chatViews}
							/>
						)}
					</aside>
				) : null}
			</div>

			{job ? (
				<ConfirmDialog
					open={confirmCancel}
					onOpenChange={setConfirmCancel}
					title={t("studio.job.cancelConfirmTitle", { title: job.title })}
					description={t(shellOn ? "studio.session.cancelConfirmBody" : "studio.job.cancelConfirmBody")}
					confirmLabel={t(shellOn ? "studio.session.cancel" : "studio.job.cancel")}
					destructive
					onConfirm={() => {
						setConfirmCancel(false);
						act(() => cancelJob.mutate({ jobId: job.id }));
					}}
				/>
			) : null}
		</div>
	);
	return overlayMain ? createPortal(screen, document.body) : screen;
}

function IconAction({ label, pressed, onClick, children, testId }: { label: string; pressed?: boolean; onClick: () => void; children: ReactNode; testId?: string }) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button type="button" size="icon-sm" variant="quiet" aria-label={label} aria-pressed={pressed} data-testid={testId} onClick={onClick}>
					{children}
				</Button>
			</TooltipTrigger>
			<TooltipContent side="bottom">{label}</TooltipContent>
		</Tooltip>
	);
}

/** The main window's part of the bar: Pop out (desktop app only), and Exit when Studio covers the window. */
function MainWindowActions({ projectId, onExit, embeddedInShell }: { projectId: string; onExit?: () => void; embeddedInShell: boolean }) {
	const { t } = useTranslation();
	const bridge = studioBridge();
	return (
		<>
			{bridge ? (
				<IconAction
					label={t("studio.popOut")}
					testId="studio-pop-out"
					onClick={() => {
						const opened = bridge.popOut(projectId);
						if (!embeddedInShell) void opened.then(() => onExit?.(), () => undefined);
					}}
				>
					<PictureInPicture2 className="size-icon-md" aria-hidden="true" />
				</IconAction>
			) : null}
			{embeddedInShell ? null : (
				<Button type="button" size="sm" variant="quiet" onClick={onExit}>
					<LogOut className="size-icon-md" aria-hidden="true" />
					<span>{t("studio.exit")}</span>
					<ShortcutCaps keys={["esc"]} />
				</Button>
			)}
		</>
	);
}

/** The Studio window's part of the bar: Keep on top, then Dock back. */
function StudioWindowActions() {
	const { t } = useTranslation();
	const bridge = studioBridge();
	const { keepOnTop } = useStudioWindow();
	if (!bridge) return null;
	return (
		<>
			<IconAction label={t("studio.keepOnTop")} pressed={keepOnTop} onClick={() => void bridge.setKeepOnTop(!keepOnTop)}>
				<Pin className="size-icon-md" aria-hidden="true" />
			</IconAction>
			<IconAction label={t("studio.dockBack")} onClick={() => void bridge.dockBack()}>
				<PanelBottomClose className="size-icon-md" aria-hidden="true" />
			</IconAction>
		</>
	);
}

function SessionSwitcher({ jobs, active, members, onSwitch }: { jobs: readonly CrewJob[]; active: CrewJob | undefined; members: readonly CrewMember[]; onSwitch: (jobId: string) => void }) {
	const { t } = useTranslation();
	const seated = active ? membersOnJob(active, members) : [];
	const faces = <CrewFaceStack members={seated.length > 0 ? seated : members} max={3} />;
	if (!active) return null;
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button type="button" size="sm" variant="secondary" data-testid="studio-crew-session-switcher" aria-label={t("studio.switchCrewSession", { title: active.title })}>
					{faces}
					<span className="studio-session-title truncate font-medium">{active.title}</span>
					<ChevronDown className="size-icon-sm text-muted-foreground" aria-hidden="true" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start">
				<DropdownMenuRadioGroup value={active.id} onValueChange={onSwitch}>
					{jobs.map((each) => <DropdownMenuRadioItem key={each.id} value={each.id}>{each.title}</DropdownMenuRadioItem>)}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

function ProjectSwitcher({ projectId, members, onSwitch }: { projectId: string; members: readonly CrewMember[]; onSwitch: (projectId: string) => void }) {
	const { t } = useTranslation();
	const projects = (useWorkspaceQuery().data ?? []).filter(crewAvailable);
	const name = projects.find((project) => project.id === projectId)?.name ?? projectId;
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button type="button" size="sm" variant="secondary" aria-label={t("studio.switchProject", { name })}>
					<CrewFaceStack members={members} max={3} />
					<span className="studio-session-title truncate font-medium">{name}</span>
					<ChevronDown className="size-icon-sm text-muted-foreground" aria-hidden="true" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start">
				<DropdownMenuRadioGroup value={projectId} onValueChange={(id) => id !== projectId && onSwitch(id)}>
					{projects.map((project) => <DropdownMenuRadioItem key={project.id} value={project.id}>{project.name}</DropdownMenuRadioItem>)}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
