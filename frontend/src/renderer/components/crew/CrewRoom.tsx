// Fork addition (Crew). A crew session view: unified crew session header,
// real chat surface (with optional member-scoped chat via ?member=), plan
// approval dock, live working indicator, and Details panel (Crew, Plan,
// Summary, Files, Checks, More).
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type CSSProperties, type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	SessionInspectorShellView,
	inspectorEmptyClass,
	type InspectorLauncherItem,
	type InspectorPanel,
	type InspectorTab,
	type InspectorView,
} from "@aoagents/product-ui";
import {
	ArrowLeft,
	ArrowRight,
	Check,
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
	useSeatSession,
} from "../../hooks/useCrew";
import { usePlan } from "../../hooks/usePlans";
import { useSidebarChromeClearanceRef } from "../../hooks/useSidebarChromeGeometry";
import { useWorkspaceQuery, workspaceQueryKey } from "../../hooks/useWorkspaceQuery";
import { apiErrorMessage } from "../../lib/api-client";
import { mentionText, type ComposerMention } from "../../lib/cloud-mentions";
import { captainOf, crewJobPlanDetail, crewMemberMessages, crewRunState, isOpenJob, isSeatWorking, membersOnJob, seatLastActivityAt } from "../../lib/crew/crew-jobs";
import { mentionsIn } from "../../lib/crew/crew-match";
import { formatCrewSeatModel } from "../../lib/crew/crew-model-label";
import { inspectorMaxWidthCss } from "../../lib/inspector-width";
import { isLinuxPlatform, isMacPlatform } from "../../lib/platform";
import { formatTimeCompact, formatTimeTerse } from "../../lib/format-time";
import { plansEnabled } from "../../lib/plans/plans-flag";
import { planIdFor } from "../../lib/plans/plans-keys";
import { writeLastProjectTab } from "../../lib/shell/project-tabs";
import { sessionsByIdFrom } from "../../lib/shell/sessions-by-id";
import { shellEnabled } from "../../lib/shell/shell-flag";
import { cn } from "../../lib/utils";
import { sidebarOccupiesLayout, useUiStore } from "../../stores/ui-store";
import type { CrewJob, CrewMember, CrewRoomMessage } from "../../types/crew";
import { SessionPaneTab, SessionTabSlot } from "../CenterPane";
import { useNow } from "../approvals/ApprovalPrompt";
import { ChatWorkspace } from "../chat/ChatWorkspace";
import type { ComposerMentionSource } from "../chat/ChatComposer";
import { TRIGGER_CLASS } from "../chat/TurnSettingsBar";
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
import { AgentAvatar } from "../AgentAvatar";
import { Button } from "../ui/button";
import { CrewFace, CrewFaceStack } from "./CrewFace";
import { CrewLiveContext, type CrewLiveContextValue } from "./CrewLiveContext";
import { type CrewMessageDecorator, CrewMessageSlot } from "./CrewMessageSlot";
import { CrewPanel, formatCrewSeatSubline, normalizeCrewDoing } from "./CrewPanel";
import { CrewPlanDock } from "./CrewPlanDock";
import { crewStartMentionSuggestions } from "./CrewStartStrip";
import { CrewTeamChatPanel } from "./CrewTeamChatPanel";
import { crewRoomId, crewRoomSnapshot } from "./crew-room-snapshot";
import "./crew-session.css";

const isMac = isMacPlatform();
const isLinux = isLinuxPlatform();
const ROOM_SIZING = inspectorSizing("summary");

function CrewRoomBanner({
	testId,
	actionTestId,
	actionLabel,
	icon: Icon,
	variant,
	disabled,
	onAction,
	children,
}: {
	testId: string;
	actionTestId: string;
	actionLabel: string;
	icon: typeof Play;
	variant: "primary" | "secondary";
	disabled: boolean;
	onAction: () => void;
	children: ReactNode;
}) {
	return (
		<div
			className="mb-2 flex items-center justify-between gap-2 rounded-md border border-border bg-secondary px-3 py-1.5 text-xs text-foreground"
			data-testid={testId}
			role="status"
		>
			<span className="min-w-0 truncate text-muted-foreground">{children}</span>
			<Button type="button" size="sm" variant={variant} data-testid={actionTestId} disabled={disabled} onClick={onAction}>
				<Icon className="size-icon-xs" aria-hidden="true" />
				<span>{actionLabel}</span>
			</Button>
		</div>
	);
}

export function CrewRoom({
	job,
	projectName,
	selectedMemberId,
}: {
	job: CrewJob;
	projectName: string;
	selectedMemberId?: string;
}) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const members = useCrewMembers(job.projectId);
	const room = useCrewRoom(job.id);
	const approve = useApproveCrewPlan();
	const callMember = useCallCrewMember();
	const post = usePostToCrewRoom(job.id);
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
	const workspaces = useWorkspaceQuery({ enabled: Boolean(job.ownerSessionId) || job.seats.some((s) => Boolean(s.sessionId)) });
	const sessionsById = useMemo(() => sessionsByIdFrom(workspaces.data ?? []), [workspaces.data]);
	const ownerSession = useMemo(
		() => (job.ownerSessionId ? sessionsById.get(job.ownerSessionId) : undefined),
		[job.ownerSessionId, sessionsById],
	);
	const isSidebarOpen = useUiStore(sidebarOccupiesLayout);
	const clearanceRef = useSidebarChromeClearanceRef<HTMLDivElement>(isMac);

	const crew = useMemo(() => members.data ?? [], [members.data]);
	const crewById = useMemo(() => new Map(crew.map((member) => [member.id, member])), [crew]);
	const messages = useMemo(() => room.data ?? [], [room.data]);
	const onJob = useMemo(() => membersOnJob({ seats: job.seats }, crew), [crew, job.seats]);
	const captain = captainOf(crew);
	const selectedMember = useMemo(
		() => (selectedMemberId ? crewById.get(selectedMemberId) : undefined),
		[crewById, selectedMemberId],
	);
	const selectedSeat = useMemo(
		() => (selectedMember ? job.seats.find((seat) => seat.memberId === selectedMember.id) : undefined),
		[job.seats, selectedMember],
	);
	const selectedLiveSession = useSeatSession(selectedSeat, job.projectId);
	// Default focus when no ?member= is set: pen holder with a live session, else Captain, else first live seat.
	const defaultLiveSeat = useMemo(() => {
		const liveFor = (memberId: string | undefined) => {
			if (!memberId) return undefined;
			const seat = job.seats.find((s) => s.memberId === memberId && s.sessionId);
			if (!seat?.sessionId) return undefined;
			const live = sessionsById.get(seat.sessionId);
			return live ? { seat, live } : undefined;
		};
		const fromPen = liveFor(job.pen);
		if (fromPen) return fromPen;
		const fromCaptain = liveFor(captain?.id);
		if (fromCaptain) return fromCaptain;
		for (const seat of job.seats) {
			if (!seat.sessionId) continue;
			const live = sessionsById.get(seat.sessionId);
			if (live) return { seat, live };
		}
		return undefined;
	}, [captain?.id, job.pen, job.seats, sessionsById]);
	const focusedSeat = selectedMember ? selectedSeat : defaultLiveSeat?.seat;
	const focusedMember = selectedMember ?? (focusedSeat ? crewById.get(focusedSeat.memberId) : undefined);
	const focusedLiveSession = selectedMember ? selectedLiveSession : defaultLiveSeat?.live;
	const visibleMessages = useMemo(
		() => (selectedMember ? crewMemberMessages(messages, selectedMember.id) : messages),
		[messages, selectedMember],
	);
	const snapshot = useMemo(
		() => crewRoomSnapshot(job.id, job.title, visibleMessages, crew),
		[crew, job.id, job.title, visibleMessages],
	);
	const planStepCount = job.plan?.steps.length ?? 0;
	const decorate = useMessageDecorator(messages, crew, shellOn, planStepCount);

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
		async (
			text: string,
			_attachments?: unknown,
			_clientMessageId?: string,
			_excerpts?: unknown,
			_files?: unknown,
			_display?: string,
			mentions?: ComposerMention[],
		) => {
			const mentionIds = new Set(mentions?.map((mention) => mention.id) ?? []);
			let outgoingText = text;
			if (selectedMember) {
				mentionIds.add(selectedMember.id);
				const tag = mentionText(selectedMember);
				if (!outgoingText.toLowerCase().includes(tag.toLowerCase())) {
					outgoingText = `${tag} ${outgoingText}`;
				}
			}
			await post.mutateAsync({ text: outgoingText, mentions: [...mentionIds] });
		},
		[post, selectedMember],
	);

	const seatedMemberIds = useMemo(
		() => new Set(job.seats.filter((seat) => !seat.standby).map((seat) => seat.memberId)),
		[job.seats],
	);

	const mentionSource = useMemo<ComposerMentionSource>(() => ({
		onQuery: () => undefined,
		candidates: { people: crew.map((member) => ({ userId: member.id, name: member.name, present: true, inSession: true })), teams: [] },
		workspaceName: projectName,
		customSuggestions: (query: string) =>
			crewStartMentionSuggestions(crew, seatedMemberIds, query, {
				section: t("crew.panel.title", "Crew"),
				alreadyIn: t("crew.start.alreadyIn", "already in"),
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

	const isOpen = isOpenJob(job);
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
			badges: {},
			t,
		});
	}, [shellOn, t, tabs, view]);

	const launcherTabs = useMemo<InspectorLauncherItem[]>(
		() =>
			tabs.map((tab) => ({
				id: tab.id,
				icon: tab.icon,
				label: detailsPanelLabel(tab.id as InspectorPanel, tab.label, t),
				isOpen: true,
			})),
		[t, tabs],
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

	const postError = useMemo(() => {
		if (!post.error) return undefined;
		const message = apiErrorMessage(post.error);
		return t("crew.room.postError", { message });
	}, [post.error, t]);

	const teamChatPanel = (
		<CrewTeamChatPanel
			messages={messages}
			members={crew}
			onSelectMember={selectMember}
			onPost={(text, mentions) => post.mutateAsync({ text, mentions })}
			posting={post.isPending}
			postError={postError}
		/>
	);

	const crewPanel = (
		<CrewPanel
			job={job}
			members={crew}
			projectName={projectName}
			selectedMemberId={focusedMember?.id ?? selectedMemberId}
			onSelectMember={selectMember}
			onOpenCrewPage={openCrewTab}
			onHandoff={shellOn ? (toMemberId) => handoff.mutate({ jobId: job.id, toMemberId }) : undefined}
			handoffPending={handoff.isPending}
			onResumeSeat={(sessionId) => void resumeSeats([sessionId])}
			resumingSessionIds={resumingSessionIds}
			sessionsById={sessionsById}
			teamChat={teamChatPanel}
			teamChatCount={messages.length}
		/>
	);

	const approveError = useMemo(() => {
		if (!approve.error) return undefined;
		const code = (approve.error as { code?: string }).code;
		if (code === "CREW_APPROVAL_USER_ONLY") {
			return shellOn ? t("crew.session.restartBackgroundService") : t("crew.plan.restartDaemon");
		}
		const message = apiErrorMessage(approve.error);
		return t("crew.plan.approveError", { message });
	}, [approve.error, shellOn, t]);

	const actionError = useMemo(() => {
		if (resumeError) return resumeError;
		const err = pauseJob.error ?? resumeJob.error ?? handoff.error ?? callMember.error;
		if (!err) return undefined;
		return apiErrorMessage(err);
	}, [callMember.error, handoff.error, pauseJob.error, resumeError, resumeJob.error]);

	const workingSeats = useMemo(() => {
		if (job.phase !== "planning" && job.phase !== "running") return [];
		return job.seats.flatMap((seat) => {
			if (seat.standby) return [];
			const live = seat.sessionId ? sessionsById.get(seat.sessionId) : undefined;
			if (!isSeatWorking(seat, live)) return [];
			const member = crewById.get(seat.memberId);
			if (!member) return [];
			const doing = normalizeCrewDoing(seat.doing, t, shellOn) || live?.displayStatus;
			return [{ member, live, doing, editing: job.pen === seat.memberId }];
		});
	}, [crewById, job.pen, job.phase, job.seats, sessionsById, shellOn, t]);

	const latestSeatActivityAt = useMemo(() => {
		let newestMs = 0;
		let newestRaw: string | undefined;
		for (const seat of job.seats) {
			if (seat.standby) continue;
			const live = seat.sessionId ? sessionsById.get(seat.sessionId) : undefined;
			const raw = seatLastActivityAt(seat, live);
			if (!raw) continue;
			const ms = Date.parse(raw);
			if (Number.isFinite(ms) && ms > newestMs) {
				newestMs = ms;
				newestRaw = raw;
			}
		}
		return newestRaw;
	}, [job.seats, sessionsById]);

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

	const penQueueItems = job.penQueue ?? [];
	const penQueueBanner = penQueueItems.length > 0 ? (
		<div
			className="mb-2 flex items-center gap-2 rounded-md border border-border bg-secondary px-3 py-1.5 text-xs text-muted-foreground"
			data-testid="crew-pen-queue-banner"
			role="status"
		>
			<span className="min-w-0 flex-1 truncate">
				{t("crew.room.penQueued", {
					count: penQueueItems.length,
					members: [...new Set(penQueueItems.map((item) => crewById.get(item.memberId)?.name ?? item.memberId))].join(", "),
					defaultValue: "{{count}} queued turn waiting for pen: {{members}}",
				})}
			</span>
		</div>
	) : null;

	const budgetBanner = !selectedMember && isBudgetPaused ? (
		<CrewRoomBanner
			testId="crew-budget-banner"
			actionTestId="crew-budget-resume"
			actionLabel={t("crew.room.addBudgetAndResume", "Add +50 & resume")}
			icon={Play}
			variant="primary"
			disabled={resumeJob.isPending}
			onAction={() => resumeJob.mutate(job.id)}
		>
			{blockedNames.length > 0
				? t("crew.room.budgetPausedMembers", {
						used: job.agentMsgCount ?? 0,
						limit: agentMsgBudget,
						members: blockedNames.join(", "),
						defaultValue: "Agent budget reached ({{used}}/{{limit}}) · {{members}} paused.",
					})
				: t("crew.room.budgetPaused", {
						used: job.agentMsgCount ?? 0,
						limit: agentMsgBudget,
						defaultValue: "Agent budget reached ({{used}}/{{limit}}). Resume to add +50 messages.",
					})}
		</CrewRoomBanner>
	) : null;

	const pausedBanner = !selectedMember && isOpen && job.pausedAt ? (
		<CrewRoomBanner
			testId="crew-paused-banner"
			actionTestId="crew-paused-resume"
			actionLabel={t("crew.room.resume", "Resume")}
			icon={Play}
			variant="primary"
			disabled={resumeJob.isPending}
			onAction={() => resumeJob.mutate(job.id)}
		>
			{t("crew.room.pausedNotice", "Crew is paused · Only a member you message replies. Click Resume to continue.")}
		</CrewRoomBanner>
	) : null;

	const stoppedBanner = !selectedMember && !job.pausedAt && resumableSeatSessions.length > 0 ? (
		<CrewRoomBanner
			testId="crew-resume-banner"
			actionTestId="crew-resume-all"
			actionLabel={t("crew.room.resumeCrew", "Resume crew")}
			icon={RotateCw}
			variant="secondary"
			disabled={resumableSeatSessions.some((id) => resumingSessionIds.has(id))}
			onAction={() => void resumeSeats(resumableSeatSessions)}
		>
			{t("crew.room.stoppedSeats", {
				count: resumableSeatSessions.length,
				defaultValue: "{{count}} crew member stopped. Resume to continue.",
			})}
		</CrewRoomBanner>
	) : null;

	const penMemberName = job.pen ? crewById.get(job.pen)?.name ?? job.pen : undefined;
	const latestIdleAge = latestSeatActivityAt ? formatTimeTerse(latestSeatActivityAt) : "";
	const idleContinueBanner = !selectedMember && job.phase === "running" && !job.pausedAt && !isBudgetPaused && resumableSeatSessions.length === 0 && workingSeats.length === 0 ? (
		<CrewRoomBanner
			testId="crew-idle-banner"
			actionTestId="crew-idle-continue"
			actionLabel={t("crew.room.continueCrew", "Continue crew")}
			icon={Play}
			variant="secondary"
			disabled={resumeJob.isPending}
			onAction={() => resumeJob.mutate(job.id)}
		>
			{penMemberName && latestIdleAge
				? t("crew.room.idleWithPenAndAge", {
						age: latestIdleAge,
						pen: penMemberName,
						defaultValue: "No crew members are active (last activity {{age}}) · {{pen}} holds the pen",
					})
				: penMemberName
					? t("crew.room.idleWithPen", {
							pen: penMemberName,
							defaultValue: "No crew members are active right now · {{pen}} holds the pen",
						})
					: t("crew.room.idleGeneric", "No crew members are active right now")}
		</CrewRoomBanner>
	) : null;

	const workingStrip = !selectedMember && workingSeats.length > 0 ? (
		<div
			className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-border bg-secondary px-3 py-1.5 text-xs"
			data-testid="crew-working-indicator"
			role="status"
		>
			<div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
				{workingSeats.map(({ member, doing, editing }) => (
					<Button
						key={member.id}
						type="button"
						size="sm"
						variant="secondary"
						data-testid={`crew-active-seat-${member.id}`}
						onClick={() => selectMember(member.id)}
					>
						<SpinningIcon icon={LoaderCircle} className="size-icon-xs animate-spin motion-reduce:animate-none" aria-hidden="true" />
						<CrewFace member={member} size="xs" />
						<span>{member.name}</span>
						{job.pausedAt ? (
							<span className="text-muted-foreground">({t("crew.state.stillRunning")})</span>
						) : editing ? (
							<span className="text-muted-foreground">({t("crew.panel.editing", "Editing")})</span>
						) : null}
						{doing ? <span className="max-w-48 truncate text-muted-foreground">· {doing}</span> : null}
					</Button>
				))}
			</div>
			<Button
				type="button"
				size="sm"
				variant="secondary"
				data-testid="crew-strip-pause"
				disabled={pauseJob.isPending}
				onClick={() => pauseJob.mutate(job.id)}
			>
				<Pause className="size-icon-xs" aria-hidden="true" />
				<span>{t("crew.room.pause", "Pause")}</span>
			</Button>
		</div>
	) : null;

	const roomErrorBanner = postError ?? actionError;

	const dock = job.phase === "awaiting_approval" && captain ? (
		<CrewPlanDock
			captainName={captain.name}
			captain={captain}
			job={job}
			members={crew}
			approving={approve.isPending}
			error={approveError ?? roomErrorBanner}
			onApprove={() => approve.mutate(job.id)}
			onChange={(text) => post.mutateAsync({ text: `${mentionText(captain)} ${text}`, mentions: [captain.id] })}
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

	const activeBarMember = focusedMember ?? selectedMember;
	const activeBarSeat = focusedSeat ?? selectedSeat;
	const activeBarLiveSession = focusedLiveSession ?? selectedLiveSession;

	const selectedMemberStatus = useMemo(() => {
		if (!activeBarMember) return undefined;
		if (activeBarSeat) {
			const sub = formatCrewSeatSubline(activeBarSeat, job.pen === activeBarMember.id, crewById, t, shellOn, crewRunState(job, isSeatWorking(activeBarSeat, activeBarLiveSession)));
			if (sub) return sub;
		}
		if (activeBarLiveSession?.displayStatus) return activeBarLiveSession.displayStatus;
		return t("crew.session.memberSelectedHint", { name: activeBarMember.name });
	}, [activeBarLiveSession, activeBarMember, activeBarSeat, crewById, job, shellOn, t]);

	const selectedMemberModel = useMemo(
		() => (activeBarMember ? formatCrewSeatModel(activeBarSeat, activeBarMember, t) : undefined),
		[activeBarMember, activeBarSeat, t],
	);

	const onCrewSend = useCallback(
		async (text: string, mentions?: ComposerMention[]): Promise<boolean> => {
			const mentionIds = new Set<string>([
				...(mentions?.map((m) => m.id) ?? []),
				...mentionsIn(text, crew),
			]);
			const hasExplicitMentions = mentionIds.size > 0 || /(?:^|\s)@all(?:\b|$)/i.test(text);
			if (hasExplicitMentions) {
				await post.mutateAsync({ text, mentions: [...mentionIds] });
				return true;
			}
			// Route direct sends for a non-pen shared-checkout writer through the crew room so they wait in the pen queue.
			if (
				activeBarMember &&
				activeBarSeat &&
				job.phase === "running" &&
				activeBarMember.access === "writes" &&
				!activeBarSeat.splitBranch &&
				job.pen &&
				job.pen !== activeBarMember.id
			) {
				const tag = mentionText(activeBarMember);
				const outgoingText = text.toLowerCase().includes(tag.toLowerCase()) ? text : `${tag} ${text}`;
				await post.mutateAsync({ text: outgoingText, mentions: [activeBarMember.id] });
				return true;
			}
			return false;
		},
		[activeBarMember, activeBarSeat, crew, job.pen, job.phase, post],
	);

	const crewLiveContext = useMemo<CrewLiveContextValue>(
		() => ({
			job,
			members: crew,
			roomMessages: messages,
			activeMemberId: activeBarMember?.id,
			onSelectMember: selectMember,
			crewDock: dock,
			crewMentions: mentionSource,
			onCrewSend,
			onOpenFiles: () => {
				setView("files");
				setInspectorOpen(true);
			},
			embeddedInCrewRoom: true,
		}),
		[activeBarMember?.id, crew, dock, job, mentionSource, messages, onCrewSend, selectMember],
	);

	const switcherMembers = useMemo(
		() =>
			job.seats.flatMap((seat) => {
				const member = crewById.get(seat.memberId);
				return member ? [{ seat, member }] : [];
			}),
		[crewById, job.seats],
	);

	const composerPlaceholder = selectedMember
		? t("crew.session.messageMemberPlaceholder", { name: selectedMember.name })
		: t("crew.room.placeholder");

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
					onPause={isOpen ? () => pauseJob.mutate(job.id) : undefined}
					onResume={isOpen ? () => resumeJob.mutate(job.id) : undefined}
					pausePending={pauseJob.isPending}
					resumePending={resumeJob.isPending}
					seatsWorking={workingSeats.length > 0}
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
							activeBarMember && (selectedMember || focusedLiveSession) ? (
								<div
									className="bhq-crew-member-bar flex-wrap"
									data-testid="crew-member-chat-bar"
									data-crew-selected-member={activeBarMember.id}
								>
									<CrewFace member={activeBarMember} size="sm" />
									<div className="min-w-0 flex-1">
										<div className="flex min-w-0 items-center gap-2">
											<p className="truncate text-control font-medium text-foreground">{activeBarMember.name}</p>
											{selectedMemberModel ? (
												<span
													className="inline-flex min-w-0 items-center gap-1 truncate text-caption text-muted-foreground"
													data-testid="crew-member-model"
													title={selectedMemberModel.label}
												>
													{selectedMemberModel.harness ? (
														<AgentAvatar
															provider={selectedMemberModel.harness as Parameters<typeof AgentAvatar>[0]["provider"]}
															className="size-icon-xs shrink-0"
															decorative
														/>
													) : null}
													<span className="truncate">{selectedMemberModel.label}</span>
												</span>
											) : null}
										</div>
										{selectedMemberStatus ? (
											<p className="truncate text-xs text-muted-foreground">{selectedMemberStatus}</p>
										) : null}
									</div>
									{switcherMembers.length > 1 ? (
										<div
											className="flex items-center gap-1"
											role="group"
											aria-label={t("crew.session.memberSwitcherAria", "Switch crew member")}
											data-testid="crew-member-switcher"
										>
											{switcherMembers.map(({ seat, member }) => {
												const isFocused = activeBarMember.id === member.id;
												const holdsPen = job.pen === member.id;
												return (
													<Button
														key={member.id}
														type="button"
														size="sm"
														variant={isFocused ? "primary" : "secondary"}
														aria-pressed={isFocused}
														data-testid={`crew-switch-${member.id}`}
														onClick={() => selectMember(member.id)}
													>
														<CrewFace member={member} size="xs" />
														<span>{member.name}</span>
														{holdsPen ? <Pencil className="size-icon-xs" aria-hidden="true" /> : null}
														{seat.standby && !seat.sessionId ? (
															<span className="sr-only">{t("crew.sidebar.calledLast")}</span>
														) : null}
													</Button>
												);
											})}
										</div>
									) : null}
									{activeBarSeat?.state === "failed" && activeBarSeat.sessionId ? (
										<Button
											type="button"
											size="sm"
											variant="secondary"
											data-testid="crew-member-resume"
											disabled={resumingSessionIds.has(activeBarSeat.sessionId)}
											onClick={() => void resumeSeats([activeBarSeat.sessionId as string])}
										>
											<RotateCw className="size-icon-xs" aria-hidden="true" />
											<span>{t("inspector.resumeAgent", "Resume agent")}</span>
										</Button>
									) : null}
									{job.phase === "running" && activeBarSeat?.standby ? (
										<Button
											type="button"
											size="sm"
											variant="secondary"
											data-testid="crew-member-call"
											disabled={callMember.isPending}
											onClick={() => callMember.mutate({ jobId: job.id, memberId: activeBarMember.id })}
										>
											<span>{t("crew.session.callMember", { name: activeBarMember.name })}</span>
										</Button>
									) : null}
									{selectedMember ? (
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
						{focusedLiveSession ? (
							<CrewLiveContext.Provider value={crewLiveContext}>
								<div className="relative flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="crew-member-live-session">
									<SessionView key={focusedLiveSession.id} sessionId={focusedLiveSession.id} projectId={job.projectId} />
								</div>
							</CrewLiveContext.Provider>
						) : (
							<CrewMessageSlot.Provider value={decorate}>
								<ChatWorkspace
									snapshot={snapshot}
									uiSessionId={selectedMember ? `${crewRoomId(job.id)}:${selectedMember.id}` : crewRoomId(job.id)}
									sessionRole="worker"
									sessionTitle={selectedMember ? selectedMember.name : job.title}
									hideHeader
									welcomeHeading={selectedMember ? t("crew.session.memberNoMessages", { name: selectedMember.name }) : undefined}
									welcomePrompts={false}
									parkUnsentSends={false}
									busy={post.isPending}
									onSend={send}
									composerMentions={mentionSource}
									composerPlaceholder={composerPlaceholder}
									emptyComposerPlaceholder={composerPlaceholder}
									attachmentsRefusal={t("crew.room.noFiles")}
									connectorDock={dock}
									draftSettings={<CrewChip members={onJob} targetMember={selectedMember} />}
								/>
							</CrewMessageSlot.Provider>
						)}
					</div>
				</div>
				<SessionInspectorRail isOpen={shellOn ? inspectorOpen : true} sessionKey={crewRoomId(job.id)} settledClosed={shellOn && !inspectorOpen} sizing={ROOM_SIZING} splitRef={splitRef}>
					{ownerSession ? (
						<SessionInspector
							crewView={crewPanel}
							planView={planView}
							filesView={
								view === "files" ? (
									<SessionFileExplorer
										checkedOutBranch={ownerSession.branch}
										onSplitChange={setFilesSplit}
										session={ownerSession}
										sessionId={ownerSession.id}
										split={filesSplit}
									/>
								) : null
							}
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
								browserView={notYet}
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
								filesView={notYet}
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

/** The composer's bottom-left chip: who the message goes to (the crew or one selected member). */
function CrewChip({ members, targetMember }: { members: readonly CrewMember[]; targetMember?: CrewMember }) {
	const { t } = useTranslation();
	return (
		<span
			className={cn("inline-flex items-center", TRIGGER_CLASS, "gap-1.5 px-2 text-foreground")}
			data-testid="crew-composer-chip"
			data-crew-target={targetMember?.id ?? "crew"}
		>
			{targetMember ? (
				<>
					<CrewFace member={targetMember} size="xs" />
					<span>{targetMember.name}</span>
				</>
			) : (
				<>
					<CrewFaceStack members={members} max={4} ringClassName="ring-surface" />
					<span>{t("crew.room.chip")}</span>
				</>
			)}
		</span>
	);
}

/**
 * Face and name above each member's message; under it, where editing was handed
 * over or that the user approved the plan it laid out.
 */
function useMessageDecorator(
	messages: readonly CrewRoomMessage[],
	members: readonly CrewMember[],
	shellOn: boolean,
	planStepCount: number,
): CrewMessageDecorator {
	const { t } = useTranslation();
	return useMemo(() => {
		const byId = new Map(members.map((member) => [member.id, member]));
		const posts = new Map(messages.map((message) => [message.id, message]));
		// An approval is drawn under the plan it approved: the last plan before it.
		const approvals = new Map<string, CrewRoomMessage>();
		let plan: string | undefined;
		for (const message of messages) {
			if (message.kind === "plan") plan = message.id;
			else if (message.kind === "approval" && plan) approvals.set(plan, message);
		}
		return (messageId) => {
			const message = posts.get(messageId);
			if (!message || message.author.kind !== "member") return undefined;
			const author = byId.get(message.author.memberId);
			if (!author) return undefined;
			const handoffTo = message.handoff ? byId.get(message.handoff.toId) : undefined;
			const approval = approvals.get(messageId);
			const calledIn = author.role === "captain" && message.kind === "post" ? message.mentions.length : 0;
			return {
				header: (
					<p className="mb-1 mt-3 flex items-center gap-2 text-control text-muted-foreground" data-crew-author={author.id}>
						<CrewFace member={author} size="xs" />
						<span className="font-medium text-foreground">{author.name}</span>
						{calledIn > 0 ? <span>{t("crew.room.calledIn", { n: calledIn })}</span> : null}
						<CrewTime at={message.createdAt} />
					</p>
				),
				footer: handoffTo || approval ? (
					<div className="mt-1 flex flex-col gap-1.5" data-crew-footer="">
						{handoffTo ? (
							<p className="flex items-center gap-1.5 text-xs text-muted-foreground" data-crew-handoff={handoffTo.id}>
								{shellOn ? (
									<>
										<Pencil aria-hidden="true" className="size-icon-xs text-primary" />
										<span>{t("crew.session.handedOverTo", { from: author.name })}</span>
										<CrewFace member={handoffTo} size="xs" />
										<span className="font-medium text-foreground">{handoffTo.name}</span>
									</>
								) : (
									<>
										<ArrowRight aria-hidden="true" className="size-icon-xs" />
										{t("crew.room.handedTo")}
										<CrewFace member={handoffTo} size="xs" />
										<span className="text-foreground">{handoffTo.name}</span>
									</>
								)}
							</p>
						) : null}
						{approval ? (
							<p className="flex items-center gap-2 text-control text-muted-foreground" data-crew-approval="">
								<Check aria-hidden="true" className="size-icon-xs text-success" />
								{shellOn && planStepCount > 0
									? t("crew.session.approvedWithSteps", { count: planStepCount })
									: t("crew.room.approved")}
								<CrewTime at={approval.createdAt} />
							</p>
						) : null}
					</div>
				) : undefined,
			};
		};
	}, [members, messages, planStepCount, shellOn, t]);
}

/** A message's time, moved on once a minute so "just now" ages in a quiet room; only the label redraws. */
function CrewTime({ at }: { at: string }) {
	const now = useNow(60_000);
	return <time className="text-xs text-passive" dateTime={at}>{formatTimeCompact(at, { now })}</time>;
}
