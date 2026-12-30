// Fork addition (Crew). The Studio: one crew session as a place to work from.
// A line on top says what is happening and what to do about it, the 3D room
// shows who is where, the crew stands along the bottom, and the side panel
// holds the conversation, the plan and the changes.
import { useRouter } from "@tanstack/react-router";
import { type CSSProperties, lazy, Suspense, useCallback, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ChevronDown, CircleX, Ellipsis, GitPullRequest, LogOut, PanelBottomClose, PanelRight, PictureInPicture2, Pin, Users } from "@/components/app-icons";
import {
	useCrewJobs,
	useCrewMembers,
	useCrewRoom,
	usePostToCrewRoom,
	useResumeCrewSeats,
} from "../../hooks/useCrew";
import { useCrewJobActions } from "../../hooks/useCrewJobActions";
import { useResizable } from "../../hooks/useResizable";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { apiErrorMessage } from "../../lib/api-client";
import { aoBridge } from "../../lib/bridge";
import { mentionText } from "../../lib/cloud-mentions";
import { captainOf, crewSeatActivity, isOpenJob, jobToOpen, memberName, membersById, membersOnJob, resolveStepOwnerId } from "../../lib/crew/crew-jobs";
import { crewNextStep, crewRunFacts } from "../../lib/crew/crew-next-step";
import { crewAvailable } from "../../lib/crew/crew-scope";
import { useClockNowMs } from "../../lib/format-time";
import { clientForSessionHost } from "../../lib/host-clients";
import { isMacPlatform } from "../../lib/platform";
import { type NeedsYouItem, selectNeedsYou } from "../../lib/shell/needs-you";
import { usePageEscape } from "../../lib/shell/page-escape";
import { sessionsByIdFrom } from "../../lib/shell/sessions-by-id";
import { shellEnabled } from "../../lib/shell/shell-flag";
import { opensOffice } from "../../lib/studio/office-choice";
import type { InReach, OfficeApp } from "../../lib/studio/office-things";
import { buildRoom, type RoomPerson } from "../../lib/studio/room-model";
import { studioBridge, useStudioWindow } from "../../lib/studio/studio-window";
import { takeTheLift } from "../../lib/studio/your-place";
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
import type { RoomPick } from "./room3d/room";
import type { RoomWords } from "./room3d/screens";
import type { StudioStage, Vantage } from "./studio-stage";
import { StudioCrewRow } from "./StudioCrewRow";
import { StudioIconAction } from "./StudioIconAction";
import { StudioLift } from "./StudioLift";
import { type StudioChatViews, StudioMemberPanel, StudioSessionPanel, type StudioTab } from "./StudioPanel";
import type { StudioTag } from "./StudioRoom";
import { StudioStatusLine } from "./StudioStatusLine";
import { useOfficeSettings } from "./useOfficeSettings";
import { useRoomKeys } from "./useRoomKeys";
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
	onOpenRoom: (jobId: string) => void;
	/** Opens a member's own session, or its Browser tab, in the main window. */
	onOpenSession?: (sessionId: string, tab?: "chat" | "browser") => void;
	/** The start screen with Crew on. */
	onStartJob: () => void;
	onSwitchProject: (projectId: string) => void;
	onOpenPlan?: (planId: string) => void;
	/** The project's other pages that have a place in the office. */
	onOpenPlace?: (place: StudioPlace) => void;
}

export type StudioPlace = Extract<OfficeApp, "specs" | "map" | "artifacts">;

export function StudioScreen({ projectId, mode, embeddedInShell = false, onExit, onOpenRoom, onOpenSession, onStartJob, onSwitchProject, onOpenPlan, onOpenPlace }: StudioScreenProps) {
	const { t } = useTranslation();
	const workspaces = useWorkspaceQuery().data;
	const jobs = useCrewJobs(projectId).data ?? NO_JOBS;
	const members = useCrewMembers(projectId).data ?? NO_MEMBERS;
	const [pickedJobId, setPickedJobId] = useState<string>();
	const [selectedId, setSelectedId] = useState<string>();
	const [pickedTab, setTab] = useState<StudioTab>();
	const [panelPicked, setPanelOpen] = useState<boolean>();
	const [confirmCancel, setConfirmCancel] = useState(false);
	const [needsIndex, setNeedsIndex] = useState(0);
	const [vantage, setVantage] = useState<Vantage | undefined>(() => (opensOffice() ? "inside" : undefined));
	const inside = vantage === "inside";
	// Inside, the office has the whole width until you ask for more.
	const panelOpen = panelPicked ?? !inside;
	const [liftOpen, setLiftOpen] = useState(false);
	const settings = useOfficeSettings();
	const stageRef = useRef<StudioStage | null>(null);
	const bodyRef = useRef<HTMLDivElement>(null);
	const panelRef = useRef<HTMLElement>(null);
	const [chatViews] = useState<StudioChatViews>(() => new Map());
	const now = useClockNowMs(true, 60_000);
	const shellOn = embeddedInShell || shellEnabled();

	const job = jobs.find((each) => each.id === pickedJobId) ?? jobToOpen(jobs);
	const messages = useCrewRoom(job?.id ?? "").data;
	const post = usePostToCrewRoom(job?.id ?? "");
	const actions = useCrewJobActions({
		jobId: job?.id ?? "",
		shellOn,
		clearOthers: () => {
			if (post.isError) post.reset();
		},
	});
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
			name: memberName(byId, person.memberId),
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
			point: { board: t("studio.point.board"), plan: t("studio.point.plan"), changes: t("studio.point.changes") },
			hint: t("studio.view.hint"),
		};
	}, [changes, job, members, needsUser, projectName, t]);
	const doing = useMemo(() => new Map(tags.map((tag) => [tag.memberId, tag.doing])), [tags]);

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
		if (inside) setPanelOpen(undefined);
		stageRef.current?.home();
	}, [inside]);
	const openTab = useCallback((next: StudioTab, place?: "board" | "plan" | "changes") => {
		setSelectedId(undefined);
		setTab(next);
		setPanelOpen(true);
		if (place) stageRef.current?.lookAt(place);
	}, []);
	const seeFrom = useCallback((next: Vantage | undefined) => {
		setVantage(next);
		if (next !== vantage) setPanelOpen(undefined);
	}, [vantage]);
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

	const floors = useMemo(() => (workspaces ?? []).filter(crewAvailable).map(({ id, name }) => ({ id, name })), [workspaces]);
	const toFloor = (id: string) => {
		setLiftOpen(false);
		if (id === projectId) return;
		takeTheLift();
		onSwitchProject(id);
	};
	const openApp = (app: OfficeApp) => {
		if (app === "board" || app === "plan" || app === "changes") openTab(app === "changes" ? "changes" : "plan", app);
		else if (app === "lift") setLiftOpen(true);
		else if (app !== "session") onOpenPlace?.(app);
		else if (job) onOpenRoom(job.id);
	};

	const apps = useMemo<OfficeApp[]>(() => [
		"board", "plan", "changes",
		...(onOpenPlace ? ["specs", "map", "artifacts"] as const : []),
		...(job ? ["session"] as const : []),
		...(floors.length > 1 ? ["lift"] as const : []),
	], [floors.length, job, onOpenPlace]);
	const roomView = useMemo(
		() => ({ members, model, words, selectedId, doing, apps, ...(job ? { job: { id: job.id, title: job.title, done: job.phase === "done" } } : {}) }),
		[apps, doing, job, members, model, selectedId, words],
	);
	const use = (used: InReach) => {
		if (used.kind === "member") selectMember(used.id);
		else if (used.kind === "app") openApp(used.id);
	};

	const error = actions.actionError ?? resumeError;
	const approveError = actions.approveError ?? (post.error ? t("crew.room.postError", { message: apiErrorMessage(post.error) }) : undefined);

	const stopTurn = (sessionId: string, hostId: string | undefined) => {
		void clientForSessionHost(hostId).POST("/api/v1/sessions/{sessionId}/conversation/interrupt", { params: { path: { sessionId } } }).catch(() => undefined);
	};

	const needsYou = useMemo(() => selectNeedsYou([workspace ?? { id: projectId, name: projectId, path: "", sessions: [] }], { [projectId]: jobs }), [jobs, projectId, workspace]);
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
		enabled: mode === "main" || Boolean(selectedId) || vantage !== undefined,
		onDismissLayer: () => {
			if (stageRef.current?.walk?.leave()) return true;
			if (selectedId || (inside && panelOpen)) letGo();
			else if (vantage === "above") stageRef.current?.walk?.start();
			else return false;
			return true;
		},
		onNavigateBack: mode === "main" ? (embeddedInShell && router ? undefined : onExit) : () => undefined,
	});

	const memberIds = useMemo(() => members.map(({ id }) => id), [members]);
	useRoomKeys({ within: "[data-studio-mode]", stageRef, panelRef, ids: memberIds, selectedId, onSelect: selectMember, onLetGo: letGo });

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
				approving={actions.approving}
				error={approveError}
				change={planChange}
				layout="panel"
				onApprove={() => actions.approve(() => {
					setTab("chat");
					letGo();
				})}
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
					{job ? <SessionSwitcher jobs={jobs} active={job} members={members} onSwitch={showJob} /> : null}
				</div>
				<div className="flex min-w-0 flex-1 items-center" style={noDragStyle}>
					<StudioStatusLine
						job={job}
						facts={facts}
						step={step}
						members={members}
						shellOn={shellOn}
						busy={actions.pausing || actions.resuming || resumingSessionIds.size > 0}
						actions={{
							onStart: onStartJob,
							onReviewPlan: () => openTab("plan", "plan"),
							onAnswer: selectMember,
							onResume: actions.resume,
							onRestart: (sessionIds) => {
								actions.clearErrors();
								void resumeSeats(sessionIds);
							},
							onPause: actions.pause,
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
						<StudioIconAction label={t(shellOn ? "studio.openCrewSession" : "studio.openRoom")} testId="studio-open-crew-session" onClick={() => onOpenRoom(job.id)}>
							<Users className="size-icon-md" aria-hidden="true" />
						</StudioIconAction>
					) : null}
					{mode === "main" ? <MainWindowActions projectId={projectId} onExit={onExit} embeddedInShell={embeddedInShell} /> : <StudioWindowActions />}
					<StudioIconAction label={t("studio.panel.toggle")} pressed={panelOpen} testId="studio-panel-toggle" onClick={() => setPanelOpen(!panelOpen)}>
						<PanelRight className="size-icon-md" aria-hidden="true" />
					</StudioIconAction>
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
						<StudioRoom view={roomView} tags={tags} jobId={job?.id} messages={messages} stageRef={stageRef} onPick={pick} onWholeRoom={letGo} office onVantage={seeFrom} settings={settings} onUse={use} />
					</Suspense>
					<StudioCrewRow members={members} tags={tags} selectedId={selectedId} onSelect={toggleMember} brief={inside} />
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
								onCall={() => actions.call(selectedMember.id)}
								onStop={() => selectedSession && stopTurn(selectedSession.id, selectedSession.hostId)}
								onHandOver={actions.handOff}
								busy={actions.handingOff || actions.calling}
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

			<StudioLift open={liftOpen} onOpenChange={setLiftOpen} projects={floors} projectId={projectId} onGo={toFloor} />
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
						actions.cancel();
					}}
				/>
			) : null}
		</div>
	);
	return overlayMain ? createPortal(screen, document.body) : screen;
}

/** The main window's part of the bar: Pop out (desktop app only), and Exit when Studio covers the window. */
function MainWindowActions({ projectId, onExit, embeddedInShell }: { projectId: string; onExit?: () => void; embeddedInShell: boolean }) {
	const { t } = useTranslation();
	const bridge = studioBridge();
	return (
		<>
			{bridge ? (
				<StudioIconAction
					label={t("studio.popOut")}
					testId="studio-pop-out"
					onClick={() => {
						const opened = bridge.popOut(projectId);
						if (!embeddedInShell) void opened.then(() => onExit?.(), () => undefined);
					}}
				>
					<PictureInPicture2 className="size-icon-md" aria-hidden="true" />
				</StudioIconAction>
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
			<StudioIconAction label={t("studio.keepOnTop")} pressed={keepOnTop} onClick={() => void bridge.setKeepOnTop(!keepOnTop)}>
				<Pin className="size-icon-md" aria-hidden="true" />
			</StudioIconAction>
			<StudioIconAction label={t("studio.dockBack")} onClick={() => void bridge.dockBack()}>
				<PanelBottomClose className="size-icon-md" aria-hidden="true" />
			</StudioIconAction>
		</>
	);
}

function SessionSwitcher({ jobs, active, members, onSwitch }: { jobs: readonly CrewJob[]; active: CrewJob; members: readonly CrewMember[]; onSwitch: (jobId: string) => void }) {
	const { t } = useTranslation();
	const seated = membersOnJob(active, members);
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button type="button" size="sm" variant="secondary" data-testid="studio-crew-session-switcher" aria-label={t("studio.switchCrewSession", { title: active.title })}>
					<CrewFaceStack members={seated.length > 0 ? seated : members} max={3} />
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
