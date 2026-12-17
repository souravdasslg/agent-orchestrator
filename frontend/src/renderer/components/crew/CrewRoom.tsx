// Fork addition (Crew). A crew session view: unified crew session header,
// real chat surface (with optional member-scoped chat via ?member=), plan
// approval dock, live working indicator, and Details panel (Crew, Plan,
// Summary, Files, Checks, More).
import { useNavigate } from "@tanstack/react-router";
import { type CSSProperties, useCallback, useMemo, useRef, useState } from "react";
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
	Pencil,
	SpinningIcon,
	Users,
} from "@/components/app-icons";
import { useSessionShortcut } from "../../hooks/useAppShortcut";
import {
	useApproveCrewPlan,
	useCallCrewMember,
	useCrewHandoff,
	useCrewMembers,
	useCrewRoom,
	usePostToCrewRoom,
	useSeatSession,
} from "../../hooks/useCrew";
import { usePlan } from "../../hooks/usePlans";
import { useSidebarChromeClearanceRef } from "../../hooks/useSidebarChromeGeometry";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { mentionText, type ComposerMention } from "../../lib/cloud-mentions";
import { captainOf, crewJobPlanDetail, crewMemberMessages, membersOnJob } from "../../lib/crew/crew-jobs";
import { inspectorMaxWidthCss } from "../../lib/inspector-width";
import { isLinuxPlatform, isMacPlatform } from "../../lib/platform";
import { formatTimeCompact } from "../../lib/format-time";
import { plansEnabled } from "../../lib/plans/plans-flag";
import { planIdFor } from "../../lib/plans/plans-keys";
import { writeLastProjectTab } from "../../lib/shell/project-tabs";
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
import { DetailsTabStrip } from "../shell/details/DetailsTabStrip";
import { buildDetailsTabs, detailsPanelLabel } from "../shell/details/details-tabs";
import { CrewSessionHeader } from "../shell/SessionHeader";
import { Button } from "../ui/button";
import { CrewFace, CrewFaceStack } from "./CrewFace";
import { type CrewMessageDecorator, CrewMessageSlot } from "./CrewMessageSlot";
import { CrewPanel, formatCrewSeatSubline, normalizeCrewDoing } from "./CrewPanel";
import { CrewPlanDock } from "./CrewPlanDock";
import { crewRoomId, crewRoomSnapshot } from "./crew-room-snapshot";
import "./crew-session.css";

const isMac = isMacPlatform();
const isLinux = isLinuxPlatform();
const ROOM_SIZING = inspectorSizing("summary");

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
	const members = useCrewMembers(job.projectId);
	const room = useCrewRoom(job.id);
	const approve = useApproveCrewPlan();
	const callMember = useCallCrewMember();
	const post = usePostToCrewRoom(job.id);
	const handoff = useCrewHandoff();
	const splitRef = useRef<HTMLDivElement>(null);
	const [view, setView] = useState<InspectorView>("crew");
	const [tabMenuOpen, setTabMenuOpen] = useState(false);
	const [filesSplit, setFilesSplit] = useState(false);
	const shellOn = shellEnabled();
	const [inspectorOpen, setInspectorOpen] = useState(true);
	useSessionShortcut("toggle-inspector", () => setInspectorOpen((open) => !open), shellOn);
	const workspaces = useWorkspaceQuery({ enabled: Boolean(job.ownerSessionId) });
	const ownerSession = useMemo(() => {
		if (!job.ownerSessionId) return undefined;
		for (const ws of workspaces.data ?? []) {
			const match = ws.sessions.find((s) => s.id === job.ownerSessionId);
			if (match) return match;
		}
		return undefined;
	}, [job.ownerSessionId, workspaces.data]);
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
					onOpenInPlans={(id) => void navigate({ to: "/plans", search: { plan: id } })}
				/>
			) : undefined,
		[navigate, resolvedPlan],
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

	const mentionSource = useMemo<ComposerMentionSource>(() => ({
		onQuery: () => undefined,
		candidates: { people: crew.map((member) => ({ userId: member.id, name: member.name, present: true, inSession: true })), teams: [] },
		workspaceName: projectName,
	}), [crew, projectName]);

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

	const crewPanel = (
		<CrewPanel
			job={job}
			members={crew}
			projectName={projectName}
			selectedMemberId={selectedMemberId}
			onSelectMember={selectMember}
			onOpenCrewPage={openCrewTab}
			onHandoff={shellOn ? (toMemberId) => handoff.mutate({ jobId: job.id, toMemberId }) : undefined}
			handoffPending={handoff.isPending}
		/>
	);

	const approveError = useMemo(() => {
		if (!approve.error) return undefined;
		const code = (approve.error as { code?: string }).code;
		if (code === "CREW_APPROVAL_USER_ONLY") {
			return shellOn ? t("crew.session.restartBackgroundService") : t("crew.plan.restartDaemon");
		}
		const message = approve.error instanceof Error ? approve.error.message : String(approve.error);
		return t("crew.plan.approveError", { message });
	}, [approve.error, shellOn, t]);

	const postError = useMemo(() => {
		if (!post.error) return undefined;
		const message = post.error instanceof Error ? post.error.message : String(post.error);
		return t("crew.room.postError", { message });
	}, [post.error, t]);

	const activeWorking = useMemo(() => {
		if (!shellOn || job.phase !== "running") return undefined;
		const editorSeat = job.pen ? job.seats.find((seat) => seat.memberId === job.pen && seat.state === "working") : undefined;
		const seat = editorSeat ?? job.seats.find((item) => !item.standby && item.state === "working" && item.doing);
		if (!seat) return undefined;
		const member = crewById.get(seat.memberId);
		if (!member) return undefined;
		return { member, doing: normalizeCrewDoing(seat.doing, t, true) };
	}, [crewById, job.pen, job.phase, job.seats, shellOn, t]);

	const dock = job.phase === "awaiting_approval" && captain ? (
		<CrewPlanDock
			captainName={captain.name}
			captain={captain}
			job={job}
			members={crew}
			approving={approve.isPending}
			error={approveError}
			onApprove={() => approve.mutate(job.id)}
			onChange={(text) => post.mutateAsync({ text: `${mentionText(captain)} ${text}`, mentions: [captain.id] })}
		/>
	) : postError ? (
		<p role="alert" className="mb-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">{postError}</p>
	) : activeWorking ? (
		<div className="bhq-crew-working" data-testid="crew-working-indicator" role="status">
			<SpinningIcon icon={LoaderCircle} className="size-icon-xs animate-spin motion-reduce:animate-none" aria-hidden="true" />
			<span>{activeWorking.member.name}</span>
			{activeWorking.doing ? <span className="bhq-crew-working-note">{activeWorking.doing}</span> : null}
		</div>
	) : undefined;

	const selectedMemberStatus = useMemo(() => {
		if (!selectedMember) return undefined;
		if (selectedSeat) {
			const sub = formatCrewSeatSubline(selectedSeat, job.pen === selectedMember.id, crewById, t, shellOn);
			if (sub) return sub;
		}
		if (selectedLiveSession?.displayStatus) return selectedLiveSession.displayStatus;
		return t("crew.session.memberSelectedHint", { name: selectedMember.name });
	}, [crewById, job.pen, selectedLiveSession?.displayStatus, selectedMember, selectedSeat, shellOn, t]);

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
							selectedMember ? (
								<div
									className="bhq-crew-member-bar"
									data-testid="crew-member-chat-bar"
									data-crew-selected-member={selectedMember.id}
								>
									<CrewFace member={selectedMember} size="sm" />
									<div className="min-w-0 flex-1">
										<p className="truncate text-control font-medium text-foreground">{selectedMember.name}</p>
										{selectedMemberStatus ? (
											<p className="truncate text-xs text-muted-foreground">{selectedMemberStatus}</p>
										) : null}
									</div>
									{job.phase === "running" && selectedSeat?.standby ? (
										<Button
											type="button"
											size="sm"
											variant="secondary"
											data-testid="crew-member-call"
											disabled={callMember.isPending}
											onClick={() => callMember.mutate({ jobId: job.id, memberId: selectedMember.id })}
										>
											<span>{t("crew.session.callMember", { name: selectedMember.name })}</span>
										</Button>
									) : null}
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
