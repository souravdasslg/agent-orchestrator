// Fork addition (Crew). A crew session: one member's live chat at a time, the crew's dock and the Details panel.
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { type CSSProperties, type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	getDisplayStatusLabel,
	SessionInspectorShellView,
	inspectorEmptyClass,
	type InspectorLauncherItem,
	type InspectorPanel,
	type InspectorTab,
	type InspectorView,
} from "@aoagents/product-ui";
import {
	ArrowLeft,
	CheckWaves,
	CircleCheck,
	Folder,
	List,
	ListChecks,
	LoaderCircle,
	Pause,
	Pencil,
	Play,
	RotateCw,
	SpinningIcon,
	Users,
} from "@/components/app-icons";
import { useSessionMenuAvailable } from "../../hooks/useAppMenuCommand";
import { useSessionShortcut } from "../../hooks/useAppShortcut";
import { resumeAgentOnOpen } from "../../hooks/useCanResumeAgent";
import {
	crewQueryRoot,
	useApproveCrewPlan,
	useCallCrewMember,
	useCrewHandoff,
	useCrewMembers,
	useCrewRoom,
	usePauseCrewJob,
	usePostToCrewRoom,
	useResumeCrewJob,
} from "../../hooks/useCrew";
import { usePlan } from "../../hooks/usePlans";
import { useSidebarChromeClearanceRef } from "../../hooks/useSidebarChromeGeometry";
import { useWorkspaceQuery, workspaceQueryKey } from "../../hooks/useWorkspaceQuery";
import { apiErrorMessage } from "../../lib/api-client";
import { mentionText, type ComposerMention } from "../../lib/cloud-mentions";
import { captainOf, crewJobPlanDetail, crewSeatActivity, isOpenJob, membersById, membersOnJob, seatLastActivityAt } from "../../lib/crew/crew-jobs";
import { addressedTo } from "../../lib/crew/crew-match";
import { formatCrewSeatModel } from "../../lib/crew/crew-model-label";
import { crewPostError } from "../../lib/crew/crew-room-route";
import { inspectorMaxWidthCss } from "../../lib/inspector-width";
import { isLinuxPlatform, isMacPlatform } from "../../lib/platform";
import { formatTimeCompact, useClockNowMs } from "../../lib/format-time";
import { plansEnabled } from "../../lib/plans/plans-flag";
import { planIdFor } from "../../lib/plans/plans-keys";
import { isCrewSeatWaitingForInput } from "../../lib/shell/needs-you";
import { writeLastProjectTab } from "../../lib/shell/project-tabs";
import { sessionsByIdFrom } from "../../lib/shell/sessions-by-id";
import { shellEnabled } from "../../lib/shell/shell-flag";
import { cn } from "../../lib/utils";
import { sidebarOccupiesLayout, useUiStore } from "../../stores/ui-store";
import type { CrewJob } from "../../types/crew";
import type { WorkspaceSession } from "../../types/workspace";
import { SessionPaneTab, SessionTabSlot } from "../CenterPane";
import type { ComposerMentionSource } from "../chat/ChatComposer";
import { BrowserIcon } from "../icons";
import { SessionTabsTopbar } from "../PageTopbar";
import { PlanInspectorTab } from "../plans/PlanInspectorTab";
import { SessionFileExplorer } from "../SessionFileExplorer";
import { SessionInspector } from "../SessionInspector";
import { SessionInspectorRail, inspectorSizing } from "../SessionInspectorRail";
import { SessionView } from "../SessionView";
import { DetailsTabStrip } from "../shell/details/DetailsTabStrip";
import { buildDetailsTabs, detailsPanelLabel } from "../shell/details/details-tabs";
import { CrewSessionHeader } from "../shell/SessionHeader";
import { Button } from "../ui/button";
import { CrewFace } from "./CrewFace";
import { CrewDockContext, CrewDraftMove, CrewLiveContext, type CrewLiveContextValue, useCrewComposerRoute } from "./CrewLiveContext";
import { CrewModelLabel } from "./CrewModelLabel";
import { CrewPanel, type CrewPanelTab, formatCrewSeatSubline, normalizeCrewDoing } from "./CrewPanel";
import { CrewPlanDock, useCrewPlanChange } from "./CrewPlanDock";
import { crewStartMentionSuggestions } from "./CrewStartStrip";
import { CrewRoomChat } from "./CrewRoomChat";
import { CrewTeamChatPanel } from "./CrewTeamChatPanel";
import { crewRoomChatId, crewRoomId } from "./crew-room-snapshot";
import type { CrewTeamChatView } from "./useCrewTeamChat";
import "./crew-session.css";

const isMac = isMacPlatform();
const isLinux = isLinuxPlatform();
const ROOM_SIZING = inspectorSizing("summary");

interface CrewBannerAction {
	testId: string;
	label: string;
	icon: typeof Play;
	primary?: boolean;
	disabled: boolean;
	onAction: () => void;
}

/** `announce` is what screen readers hear when the visible text changes too often to read out. */
function CrewRoomBanner({ testId, action, announce, children }: { testId: string; action?: CrewBannerAction; announce?: string; children: ReactNode }) {
	return (
		<div
			className="mb-2 flex items-center justify-between gap-2 rounded-md border border-border bg-secondary px-3 py-1.5 text-xs text-foreground"
			data-testid={testId}
		>
			{announce ? <p className="sr-only" role="status">{announce}</p> : null}
			<div className="min-w-0 flex-1 break-words text-muted-foreground" role={announce ? undefined : "status"}>{children}</div>
			{action ? (
				<Button type="button" size="sm" variant={action.primary ? "primary" : "secondary"} data-testid={action.testId} disabled={action.disabled} onClick={action.onAction}>
					<action.icon className="size-icon-xs" aria-hidden="true" />
					<span>{action.label}</span>
				</Button>
			) : null}
		</div>
	);
}

function statusLabel(session: WorkspaceSession | undefined, t: TFunction): string | undefined {
	return session?.displayStatus && getDisplayStatusLabel(session.displayStatus, (key, values) => (values ? t(key as never, values) : t(key as never)));
}

interface CrewRoomProps {
	job: CrewJob;
	projectName: string;
	selectedMemberId?: string;
}

/** Another job starts from fresh screen state; what is typed lives in the draft store. */
export function CrewRoom(props: CrewRoomProps) {
	return <CrewJobRoom key={props.job.id} {...props} />;
}

function CrewJobRoom({ job, projectName, selectedMemberId }: CrewRoomProps) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const members = useCrewMembers(job.projectId);
	const room = useCrewRoom(job.id);
	const approve = useApproveCrewPlan();
	const callMember = useCallCrewMember();
	const post = usePostToCrewRoom(job.id);
	const postToRoom = post.mutateAsync;
	// Apart from post: the composer shows its own failures, so the dock must not keep them.
	const { mutateAsync: postFromComposer } = usePostToCrewRoom(job.id);
	const planChange = useCrewPlanChange();
	const teamChatView = useRef<CrewTeamChatView>({});
	const [panelTab, setPanelTab] = useState<CrewPanelTab>("crew");
	const [browserSlot, setBrowserSlot] = useState<HTMLElement | null>(null);
	const [dockDrawn, setDockDrawn] = useState(false);
	const now = useClockNowMs(true, 60_000);
	const handoff = useCrewHandoff();
	const pauseJob = usePauseCrewJob();
	const resumeJob = useResumeCrewJob();
	const [resumingSessionIds, setResumingSessionIds] = useState<ReadonlySet<string>>(() => new Set());
	const [resumeError, setResumeError] = useState<string | undefined>(undefined);
	const splitRef = useRef<HTMLDivElement>(null);
	const [view, setView] = useState<InspectorView>("crew");
	const [tabMenuOpen, setTabMenuOpen] = useState(false);
	const [filesSplit, setFilesSplit] = useState(false);
	const shellOn = shellEnabled();
	const [inspectorOpen, setInspectorOpen] = useState(true);
	useSessionShortcut("toggle-inspector", () => setInspectorOpen((open) => !open), shellOn);
	useSessionMenuAvailable("toggle-inspector", shellOn);
	const workspaces = useWorkspaceQuery({ enabled: Boolean(job.ownerSessionId) || job.seats.some((s) => Boolean(s.sessionId)) });
	const sessionsById = useMemo(() => sessionsByIdFrom(workspaces.data ?? []), [workspaces.data]);
	const ownerSession = job.ownerSessionId ? sessionsById.get(job.ownerSessionId) : undefined;
	const isSidebarOpen = useUiStore(sidebarOccupiesLayout);
	const clearanceRef = useSidebarChromeClearanceRef<HTMLDivElement>(isMac);

	const crew = useMemo(() => members.data ?? [], [members.data]);
	const crewById = membersById(crew);
	const messages = useMemo(() => room.data ?? [], [room.data]);
	const onJob = useMemo(() => membersOnJob({ seats: job.seats }, crew), [crew, job.seats]);
	const captain = captainOf(crew);
	const selectedMember = selectedMemberId ? crewById.get(selectedMemberId) : undefined;
	const liveSeatOf = (memberId: string | undefined) => {
		const seat = memberId ? job.seats.find((item) => item.memberId === memberId) : undefined;
		return seat ? { seat, live: seat.sessionId ? sessionsById.get(seat.sessionId) : undefined } : undefined;
	};
	// The member opened first stays open while its session lasts, so a handoff never swaps the chat being read.
	const [openedId, setOpenedId] = useState<string>();
	const openedSeat = liveSeatOf(openedId);
	const defaultSeat = openedSeat?.live
		? openedSeat
		: [job.pen, captain?.id, ...job.seats.map((seat) => seat.memberId)].map(liveSeatOf).find((item) => item?.live);
	// The link's member counts before the roster loads, so no other chat opens first.
	const pickedSeat = liveSeatOf(selectedMemberId);
	const isPicked = Boolean(selectedMemberId && (pickedSeat || selectedMember || members.isPending));
	const focused = isPicked ? pickedSeat : defaultSeat;
	const focusedSeat = focused?.seat;
	const focusedLiveSession = focused?.live;
	const focusedMember = selectedMember ?? (focusedSeat ? crewById.get(focusedSeat.memberId) : undefined);
	if (focusedSeat && focusedLiveSession && openedId !== focusedSeat.memberId) {
		setOpenedId(focusedSeat.memberId);
	}
	const activity = useMemo(() => crewSeatActivity(job, sessionsById), [job, sessionsById]);
	const focusedActivity = activity.find(({ seat }) => seat.memberId === focusedSeat?.memberId);
	// Any new action takes away what an earlier one left on screen.
	const clearErrors = () => {
		for (const mutation of [post, approve, callMember, handoff, pauseJob, resumeJob]) if (mutation.isError) mutation.reset();
		setResumeError(undefined);
	};
	const act = (action: () => void) => () => {
		clearErrors();
		action();
	};
	const pause = act(() => pauseJob.mutate(job.id));
	const resume = act(() => resumeJob.mutate(job.id));
	const callIn = (memberId: string) => act(() => callMember.mutate({ jobId: job.id, memberId }));

	const focusedSessionId = shellOn ? focusedLiveSession?.id : undefined;
	const browserUnseen = useUiStore((state) => Boolean(focusedSessionId && state.inspectorSessions[focusedSessionId]?.browserUnseen));

	const isOpen = isOpenJob(job);
	const planQuery = usePlan(planIdFor("crew", job.id), {
		enabled: shellOn && plansEnabled(),
		source: "ao",
	});
	const resolvedPlan = useMemo(
		() => planQuery.data ?? (shellOn && job.plan ? crewJobPlanDetail(job, crew, projectName) : undefined),
		[crew, job, planQuery.data, projectName, shellOn],
	);
	const planView = useMemo(
		() =>
			resolvedPlan ? (
				<PlanInspectorTab
					plan={resolvedPlan}
					pausedAt={job.pausedAt}
					onOpenInPlans={(id) => void navigate({ to: "/plans", search: { plan: id } })}
				/>
			) : undefined,
		[job.pausedAt, navigate, resolvedPlan],
	);

	// The composer's chips already read "@Name" in the text; their ids tell the engine whom to wake.
	const send = useCallback(
		async (text: string, mentions: ComposerMention[] | undefined, clientMessageId: string) => {
			const mentionIds = new Set(mentions?.map((mention) => mention.id));
			if (selectedMember) mentionIds.add(selectedMember.id);
			try {
				await postToRoom({ text: selectedMember ? addressedTo(selectedMember, text, crew) : text, mentions: [...mentionIds], clientMessageId });
			} catch (error) {
				throw crewPostError(error, t);
			}
		},
		[crew, postToRoom, selectedMember, t],
	);

	const seatedIds = job.seats.filter((seat) => !seat.standby).map((seat) => seat.memberId).join("\n");
	const seatedMemberIds = useMemo(() => new Set(seatedIds.split("\n").filter(Boolean)), [seatedIds]);

	const mentionSource = useMemo<ComposerMentionSource>(() => ({
		onQuery: () => undefined,
		candidates: { people: crew.map((member) => ({ userId: member.id, name: member.name, present: true, inSession: true })), teams: [] },
		workspaceName: projectName,
		customSuggestions: (query: string) =>
			crewStartMentionSuggestions(crew, seatedMemberIds, query, {
				section: t("crew.panel.title"),
				alreadyIn: t("crew.start.alreadyIn"),
			}),
	}), [crew, projectName, seatedMemberIds, t]);

	const resumeSeats = useCallback(
		async (sessionIds: readonly string[]) => {
			const targets = [...new Set(sessionIds.filter(Boolean))];
			if (targets.length === 0) return;
			setResumeError(undefined);
			setResumingSessionIds((prev) => {
				const next = new Set(prev);
				for (const id of targets) next.add(id);
				return next;
			});
			try {
				const results = await Promise.allSettled(targets.map((sessionId) => resumeAgentOnOpen(sessionId)));
				await Promise.all([
					queryClient.invalidateQueries({ queryKey: [...crewQueryRoot, "jobs"] }),
					queryClient.invalidateQueries({ queryKey: [...crewQueryRoot, "status"] }),
					queryClient.invalidateQueries({ queryKey: workspaceQueryKey }),
				]);
				const failed = results.find((result) => result.status === "rejected");
				if (failed) setResumeError(apiErrorMessage(failed.reason));
			} finally {
				setResumingSessionIds((prev) => {
					const next = new Set(prev);
					for (const id of targets) next.delete(id);
					return next;
				});
			}
		},
		[queryClient],
	);

	const resumableSeatSessions = useMemo(
		() =>
			isOpen
				? job.seats
						.filter((seat) => !seat.standby && seat.state === "failed" && Boolean(seat.sessionId))
						.map((seat) => seat.sessionId as string)
				: [],
		[isOpen, job.seats],
	);

	const tabs = useMemo<InspectorTab[]>(() => [
		{ id: "crew", icon: <Users aria-hidden="true" />, label: t("crew.panel.title") },
		...(planView ? [{ id: "plan" as const, icon: <ListChecks aria-hidden="true" />, label: t("plans.tab.title") }] : []),
		{ id: "summary", icon: <List aria-hidden="true" />, label: t("inspector.summary") },
		{ id: "files", icon: <Folder aria-hidden="true" />, label: t("inspector.files") },
		...(shellOn ? [{ id: "checks" as const, icon: <CircleCheck aria-hidden="true" />, label: t("shell.details.tabs.checks") }] : []),
		{ id: "reviews", icon: <CheckWaves aria-hidden="true" />, label: t("inspector.reviewTab") },
		{ id: "browser", icon: <BrowserIcon aria-hidden="true" />, label: t("inspector.browser") },
	], [planView, shellOn, t]);

	const detailsTabs = useMemo(() => {
		if (!shellOn) return undefined;
		return buildDetailsTabs({
			availablePanels: tabs.map((tab) => ({ id: tab.id as InspectorPanel, fallbackLabel: tab.label })),
			openTabIds: [],
			activeView: view,
			hasCrew: true,
			hasFailingChecks: false,
			badges: { browser: browserUnseen },
			t,
		});
	}, [browserUnseen, shellOn, t, tabs, view]);

	const launcherTabs = useMemo<InspectorLauncherItem[]>(
		() =>
			tabs.map((tab) => ({
				id: tab.id,
				icon: tab.icon,
				label: detailsPanelLabel(tab.id as InspectorPanel, tab.label, t),
				isOpen: tab.id !== "browser" || view === "browser",
				badge: tab.id === "browser" && browserUnseen,
			})),
		[browserUnseen, t, tabs, view],
	);

	const openCrewTab = useCallback(() => {
		if (shellOn) writeLastProjectTab(job.projectId, "crew");
		void navigate({ to: "/projects/$projectId/crew/manage", params: { projectId: job.projectId } });
	}, [job.projectId, navigate, shellOn]);

	const selectMember = useCallback(
		(memberId: string) => {
			void navigate({
				to: "/projects/$projectId/crew",
				params: { projectId: job.projectId },
				search: { job: job.id, member: memberId },
			});
		},
		[job.id, job.projectId, navigate],
	);

	const clearSelectedMember = useCallback(() => {
		void navigate({
			to: "/projects/$projectId/crew",
			params: { projectId: job.projectId },
			search: { job: job.id },
		});
	}, [job.id, job.projectId, navigate]);

	const notYet = (
		<p className={cn(inspectorEmptyClass, "px-4 py-3")}>
			{shellOn ? t("crew.session.panelNotYet") : t("crew.panel.notYet")}
		</p>
	);

	const postError = post.error ? t("crew.room.postError", { message: apiErrorMessage(post.error) }) : undefined;

	const teamChatPanel = (
		<CrewTeamChatPanel
			jobId={job.id}
			messages={messages}
			members={crew}
			onSelectMember={selectMember}
			onSent={clearErrors}
			view={teamChatView}
			closed={!isOpen}
		/>
	);

	const crewPanel = (
		<CrewPanel
			job={job}
			members={crew}
			projectName={projectName}
			selectedMemberId={shellOn ? (focusedMember?.id ?? selectedMemberId) : selectedMemberId}
			onSelectMember={selectMember}
			onOpenCrewPage={openCrewTab}
			onHandoff={shellOn ? (toMemberId) => act(() => handoff.mutate({ jobId: job.id, toMemberId }))() : undefined}
			handoffPending={handoff.isPending}
			onResumeSeat={(sessionId) => act(() => void resumeSeats([sessionId]))()}
			resumingSessionIds={resumingSessionIds}
			sessionsById={sessionsById}
			teamChat={shellOn ? teamChatPanel : undefined}
			tab={panelTab}
			onTabChange={setPanelTab}
		/>
	);

	const approveErrorText = () => {
		if (!approve.error) return undefined;
		if ((approve.error as { code?: string }).code === "CREW_APPROVAL_USER_ONLY") {
			return shellOn ? t("crew.session.restartBackgroundService") : t("crew.plan.restartDaemon");
		}
		return t("crew.plan.approveError", { message: apiErrorMessage(approve.error) });
	};

	const actionFailure = pauseJob.error ?? resumeJob.error ?? handoff.error ?? callMember.error;
	const roomErrorBanner = postError ?? resumeError ?? (actionFailure ? apiErrorMessage(actionFailure) : undefined);

	const workingSeats = useMemo(() => {
		if (job.phase !== "planning" && job.phase !== "running") return [];
		return activity.flatMap(({ seat, live, working, editing, run }) => {
			const member = crewById.get(seat.memberId);
			if (seat.standby || !working || !member) return [];
			const doing = normalizeCrewDoing(seat.doing, t, shellOn) || statusLabel(live, t);
			return [{ member, doing, editing, stillRunning: run === "stillRunning" }];
		});
	}, [activity, crewById, job.phase, shellOn, t]);

	// Also counts a member the roster does not name, while it loads or after it failed.
	const seatsWorking = (job.phase === "planning" || job.phase === "running") && activity.some(({ seat, working }) => working && !seat.standby);

	const latestSeatActivityAt = useMemo(() => {
		let newestMs = 0;
		let newestRaw: string | undefined;
		for (const { seat, live } of activity) {
			if (seat.standby) continue;
			const raw = seatLastActivityAt(seat, live);
			if (!raw) continue;
			const ms = Date.parse(raw);
			if (Number.isFinite(ms) && ms > newestMs) {
				newestMs = ms;
				newestRaw = raw;
			}
		}
		return newestRaw;
	}, [activity]);

	const agentMsgBudget = job.agentMsgBudget ?? 0;
	const isBudgetPaused = Boolean(
		isOpen &&
			((agentMsgBudget > 0 && (job.agentMsgCount ?? 0) >= agentMsgBudget) ||
				(job.budgetBlocked && job.budgetBlocked.length > 0)),
	);
	const blockedNames = useMemo(
		() => (job.budgetBlocked ?? []).map((id) => crewById.get(id)?.name ?? id),
		[crewById, job.budgetBlocked],
	);

	const waitingForPen = [
		...(job.penQueue ?? []).map((item) => item.memberId),
		...job.seats.filter((seat) => seat.waiting?.kind === "pen" && !job.penQueue?.some((item) => item.memberId === seat.memberId)).map((seat) => seat.memberId),
	];
	const penQueueBanner = isOpen && waitingForPen.length > 0 ? (
		<CrewRoomBanner testId="crew-pen-queue-banner">
			{t("crew.room.penQueued", {
				count: waitingForPen.length,
				members: [...new Set(waitingForPen)].map((id) => crewById.get(id)?.name ?? id).join(", "),
			})}
		</CrewRoomBanner>
	) : null;

	const resumeAction = (testId: string, label: string, primary: boolean): CrewBannerAction => ({
		testId,
		label,
		icon: Play,
		primary,
		disabled: resumeJob.isPending,
		onAction: resume,
	});
	const budget = { used: job.agentMsgCount ?? 0, limit: agentMsgBudget };
	const budgetBanner = isBudgetPaused ? (
		<CrewRoomBanner testId="crew-budget-banner" action={resumeAction("crew-budget-resume", t("crew.room.addBudgetAndResume"), true)}>
			{blockedNames.length > 0
				? t("crew.room.budgetPausedMembers", { ...budget, members: blockedNames.join(", ") })
				: t("crew.room.budgetPaused", budget)}
		</CrewRoomBanner>
	) : null;

	const pausedBanner = isOpen && job.pausedAt && !isBudgetPaused ? (
		<CrewRoomBanner testId="crew-paused-banner" action={resumeAction("crew-paused-resume", t("crew.room.resume"), true)}>
			{t("crew.room.pausedNotice")}
		</CrewRoomBanner>
	) : null;

	const stoppedBanner = !job.pausedAt && resumableSeatSessions.length > 0 ? (
		<CrewRoomBanner
			testId="crew-resume-banner"
			action={{
				testId: "crew-resume-all",
				label: t("crew.room.resumeCrew"),
				icon: RotateCw,
				disabled: resumableSeatSessions.some((id) => resumingSessionIds.has(id)),
				onAction: act(() => void resumeSeats(resumableSeatSessions)),
			}}
		>
			{t("crew.room.stoppedSeats", { count: resumableSeatSessions.length })}
		</CrewRoomBanner>
	) : null;

	const penHolder = job.pen ? (crewById.get(job.pen)?.name ?? job.pen) : undefined;
	const idleNotice = penHolder ? t("crew.room.idleWithPen", { pen: penHolder }) : t("crew.room.idleGeneric");
	const needsAnswer = job.seats.some((seat) => isCrewSeatWaitingForInput(job, seat));
	const idleContinueBanner = job.phase === "running" && !job.pausedAt && !isBudgetPaused && !needsAnswer && resumableSeatSessions.length === 0 && !seatsWorking ? (
		<CrewRoomBanner testId="crew-idle-banner" announce={idleNotice} action={resumeAction("crew-idle-continue", t("crew.room.continueCrew"), false)}>
			{penHolder && latestSeatActivityAt
				? t("crew.room.idleWithPenAndAge", { pen: penHolder, age: formatTimeCompact(latestSeatActivityAt, { now }) })
				: idleNotice}
		</CrewRoomBanner>
	) : null;

	const workingStrip = workingSeats.length > 0 ? (
		<CrewRoomBanner
			testId="crew-working-indicator"
			announce={`${t(job.pausedAt ? "crew.state.stillRunning" : "crew.state.working")}: ${workingSeats.map(({ member }) => member.name).join(", ")}`}
			action={{ testId: "crew-strip-pause", label: t("crew.room.pause"), icon: Pause, disabled: pauseJob.isPending, onAction: pause }}
		>
			<div className="flex min-w-0 flex-wrap items-center gap-2">
				{workingSeats.map(({ member, doing, editing, stillRunning }) => (
					<Button key={member.id} type="button" size="sm" variant="secondary" data-testid={`crew-active-seat-${member.id}`} onClick={() => selectMember(member.id)}>
						<SpinningIcon icon={LoaderCircle} className="size-icon-xs animate-spin motion-reduce:animate-none" aria-hidden="true" />
						<CrewFace member={member} size="xs" />
						<span>{member.name}</span>
						{stillRunning || editing ? (
							<span className="text-muted-foreground">({stillRunning ? t("crew.state.stillRunning") : t("crew.panel.editing")})</span>
						) : null}
						{doing ? <span className="max-w-48 truncate text-muted-foreground">· {doing}</span> : null}
					</Button>
				))}
			</div>
		</CrewRoomBanner>
	) : null;

	const dock = job.phase === "awaiting_approval" && captain ? (
		<CrewPlanDock
			captainName={captain.name}
			captain={captain}
			job={job}
			members={crew}
			approving={approve.isPending}
			error={approveErrorText() ?? roomErrorBanner}
			change={planChange}
			onApprove={act(() => approve.mutate(job.id))}
			onChange={(text, clientMessageId) => postToRoom({ text: `${mentionText(captain)} ${text}`, mentions: [captain.id], clientMessageId })}
		/>
	) : roomErrorBanner || budgetBanner || pausedBanner || stoppedBanner || idleContinueBanner || penQueueBanner || workingStrip ? (
		<div className="flex flex-col">
			{roomErrorBanner ? (
				<p role="alert" className="mb-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">{roomErrorBanner}</p>
			) : null}
			{budgetBanner}
			{pausedBanner}
			{stoppedBanner}
			{idleContinueBanner}
			{penQueueBanner}
			{workingStrip}
		</div>
	) : undefined;

	const selectedMemberStatus = useMemo(() => {
		if (!focusedMember) return undefined;
		if (focusedActivity) {
			const { seat, editing, run } = focusedActivity;
			const sub = formatCrewSeatSubline(seat, editing, crewById, t, shellOn, run, now);
			if (sub) return sub;
		}
		return (
			statusLabel(focusedLiveSession, t) ||
			t("crew.session.memberSelectedHint", { name: focusedMember.name })
		);
	}, [focusedActivity, focusedLiveSession, focusedMember, crewById, now, shellOn, t]);

	const selectedMemberModel = useMemo(
		() => (focusedMember ? formatCrewSeatModel(focusedSeat, focusedMember, t) : undefined),
		[focusedMember, focusedSeat, t],
	);

	const composerRoute = useCrewComposerRoute(crew, focusedMember, postFromComposer);

	const browserOpen = inspectorOpen && view === "browser";
	const crewLiveContext = useMemo<CrewLiveContextValue>(
		() => ({
			members: crew,
			onSelectMember: selectMember,
			crewMentions: mentionSource,
			...composerRoute,
			onOpenFiles: () => {
				setView("files");
				setInspectorOpen(true);
			},
			browserSlot: browserOpen ? browserSlot : null,
			onShowBrowser: (show) => {
				if (show) setView("browser");
				setInspectorOpen(show);
			},
		}),
		[browserOpen, browserSlot, composerRoute, crew, mentionSource, selectMember],
	);

	const roomChatId = crewRoomChatId(job.id, selectedMemberId);
	const liveView = useMemo(
		() => (focusedSessionId ? <SessionView key={focusedSessionId} sessionId={focusedSessionId} projectId={job.projectId} /> : null),
		[focusedSessionId, job.projectId],
	);

	const switcherMembers = useMemo(
		() =>
			activity.flatMap(({ seat, editing }) => {
				const member = crewById.get(seat.memberId);
				return member ? [{ seat, member, editing }] : [];
			}),
		[activity, crewById],
	);

	const browserPanel = liveView ? <div key={focusedSessionId} ref={setBrowserSlot} className="flex h-full min-h-0 flex-col" role="tabpanel" data-testid="crew-browser-slot" /> : undefined;
	const filesSession = focusedLiveSession ?? ownerSession;
	const filesPanel = view === "files" && filesSession ? (
		<SessionFileExplorer
			key={filesSession.id}
			checkedOutBranch={filesSession.branch}
			onSplitChange={setFilesSplit}
			session={filesSession}
			sessionId={filesSession.id}
			split={filesSplit}
		/>
	) : undefined;

	return (
		<div
			className="relative flex h-full min-h-0 flex-col bg-background text-foreground"
			data-testid="crew-room"
			data-crew-job={job.id}
			data-selected-member={selectedMemberId || undefined}
		>
			{shellOn ? (
				<CrewSessionHeader
					job={job}
					projectName={projectName}
					members={onJob.length > 0 ? onJob : crew}
					ownerSession={ownerSession}
					inspectorOpen={inspectorOpen}
					onToggleInspector={() => setInspectorOpen((open) => !open)}
					onPause={isOpen ? pause : undefined}
					onResume={isOpen ? resume : undefined}
					pausePending={pauseJob.isPending}
					resumePending={resumeJob.isPending}
					seatsWorking={seatsWorking}
				/>
			) : null}
			<div
				className="session-split relative flex min-h-0 flex-1 overflow-hidden"
				data-workspace-mode={ROOM_SIZING.mode}
				ref={splitRef}
				style={{ "--session-inspector-max-width": inspectorMaxWidthCss(ROOM_SIZING.maxPercent, ROOM_SIZING.chatMinWidth) } as CSSProperties}
			>
				<div className="relative isolate flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-panel="">
					<div className="relative flex h-full min-h-0 flex-col">
						{shellOn ? (
							focusedMember ? (
								<div
									className="bhq-crew-member-bar flex-wrap"
									data-testid="crew-member-chat-bar"
									data-crew-selected-member={focusedMember.id}
								>
									<CrewFace member={focusedMember} size="sm" />
									<div className="min-w-0 flex-1">
										<div className="flex min-w-0 items-center gap-2">
											<p className="truncate text-control font-medium text-foreground">{focusedMember.name}</p>
											{selectedMemberModel ? (
												<span
													className="inline-flex min-w-0 items-center gap-1 truncate text-caption text-muted-foreground"
													data-testid="crew-member-model"
													title={selectedMemberModel.label}
												>
													<CrewModelLabel harness={selectedMemberModel.harness} label={selectedMemberModel.label} />
												</span>
											) : null}
										</div>
										{selectedMemberStatus ? (
											<p className="truncate text-xs text-muted-foreground">{selectedMemberStatus}</p>
										) : null}
									</div>
									{switcherMembers.length > 1 ? (
										<div
											className="flex flex-wrap items-center gap-1"
											role="group"
											aria-label={t("crew.session.memberSwitcherAria")}
											data-testid="crew-member-switcher"
										>
											{switcherMembers.map(({ seat, member, editing }) => {
												const isFocused = focusedMember.id === member.id;
												return (
													<Button
														key={member.id}
														type="button"
														size="sm"
														variant="quiet"
														aria-pressed={isFocused}
														data-testid={`crew-switch-${member.id}`}
														onClick={() => selectMember(member.id)}
													>
														<CrewFace member={member} size="xs" />
														<span>{member.name}</span>
														{editing ? (
															<>
																<Pencil className="size-icon-xs" aria-hidden="true" />
																<span className="sr-only">{t("crew.panel.editing")}</span>
															</>
														) : null}
														{seat.standby && !seat.sessionId ? (
															<span className="sr-only">{t("crew.sidebar.calledLast")}</span>
														) : null}
													</Button>
												);
											})}
										</div>
									) : null}
									{focusedSeat?.state === "failed" && focusedSeat.sessionId ? (
										<Button
											type="button"
											size="sm"
											variant="secondary"
											data-testid="crew-member-resume"
											disabled={resumingSessionIds.has(focusedSeat.sessionId)}
											onClick={act(() => void resumeSeats([focusedSeat.sessionId as string]))}
										>
											<RotateCw className="size-icon-xs" aria-hidden="true" />
											<span>{t("crew.room.resume")}</span>
										</Button>
									) : null}
									{job.phase === "running" && !job.pausedAt && focusedSeat?.standby ? (
										<Button
											type="button"
											size="sm"
											variant="secondary"
											data-testid="crew-member-call"
											disabled={callMember.isPending}
											onClick={callIn(focusedMember.id)}
										>
											<span>{t("crew.session.callMember", { name: focusedMember.name })}</span>
										</Button>
									) : null}
									{selectedMember && !liveView ? (
										<Button
											type="button"
											size="sm"
											variant="secondary"
											data-testid="crew-member-back-to-room"
											onClick={clearSelectedMember}
										>
											<ArrowLeft className="size-icon-xs" aria-hidden="true" />
											<span>{t("crew.session.backToCrewSession")}</span>
										</Button>
									) : null}
								</div>
							) : null
						) : (
							<SessionTabsTopbar
								clearanceClassName={cn(isMac && "session-topbar-titlebar-clearance-mac", !isSidebarOpen && isLinux && "session-topbar-titlebar-clearance-linux")}
								clearanceRef={clearanceRef}
								hideActions
								tabs={
									<div data-tab-strip="" className="flex h-full min-w-0 items-stretch">
										<div aria-label={t("crew.room.tabsAria")} className="flex items-stretch" role="tablist">
											<SessionTabSlot>
												<SessionPaneTab
													icon={captain ? <CrewFace member={captain} size="xs" /> : undefined}
													isActive={!selectedMember}
													label={job.title}
													onSelect={selectedMember ? clearSelectedMember : undefined}
													title={job.title}
												/>
											</SessionTabSlot>
											{selectedMember ? (
												<SessionTabSlot>
													<SessionPaneTab
														icon={<CrewFace member={selectedMember} size="xs" />}
														isActive
														label={selectedMember.name}
														tabKey={`member:${selectedMember.id}`}
														title={selectedMember.name}
													/>
												</SessionTabSlot>
											) : null}
										</div>
									</div>
								}
							/>
						)}
						{liveView ? (
							<CrewLiveContext.Provider value={crewLiveContext}>
								{focusedSessionId ? <CrewDraftMove key={`${roomChatId}>${focusedSessionId}`} from={roomChatId} toSessionId={focusedSessionId} /> : null}
								<CrewDockContext.Provider value={{ dock, onDrawn: setDockDrawn }}>
									<div className="relative flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="crew-member-live-session">
										{liveView}
									</div>
								</CrewDockContext.Provider>
								{dock && !dockDrawn ? (
									<div className="mx-auto w-full max-w-3xl shrink-0 px-4 pb-3" data-testid="crew-live-dock">{dock}</div>
								) : null}
							</CrewLiveContext.Provider>
						) : (
							<CrewRoomChat
								job={job}
								messages={messages}
								members={crew}
								onJob={onJob}
								selectedMember={selectedMember}
								shellOn={shellOn}
								mentionSource={mentionSource}
								busy={post.isPending}
								dock={dock}
								onSend={send}
							/>
						)}
					</div>
				</div>
				<SessionInspectorRail isOpen={shellOn ? inspectorOpen : true} sessionKey={crewRoomId(job.id)} settledClosed={shellOn && !inspectorOpen} sizing={ROOM_SIZING} splitRef={splitRef}>
					{ownerSession ? (
						<SessionInspector
							crewView={crewPanel}
							planView={planView}
							filesView={filesPanel}
							crewBrowser={browserPanel ? { view: browserPanel, unseen: browserUnseen } : undefined}
							onViewChange={setView}
							session={ownerSession}
							view={view}
						/>
					) : (
						<div className="session-inspector contents">
							<SessionInspectorShellView
								activeView={view}
								ariaLabel={shellOn ? t("shell.details.aria") : t("inspector.aria")}
								browserPoppedOut={false}
								browserView={browserPanel ?? notYet}
								checksView={shellOn ? notYet : undefined}
								crewView={crewPanel}
								customTopbar={
									detailsTabs ? (
										<DetailsTabStrip
											activeView={view}
											hasCrew
											isVisible={inspectorOpen}
											launcherTabs={launcherTabs}
											onOpenLauncherTab={(next) => {
												setView(next);
												setTabMenuOpen(false);
											}}
											onTabMenuOpenChange={setTabMenuOpen}
											onViewChange={setView}
											tabMenuOpen={tabMenuOpen}
											tabs={detailsTabs}
										/>
									) : undefined
								}
								filesView={filesPanel ?? notYet}
								onViewChange={setView}
								planView={planView}
								reviewsView={notYet}
								summaryView={notYet}
								tabs={tabs}
							/>
						</div>
					)}
				</SessionInspectorRail>
			</div>
		</div>
	);
}
