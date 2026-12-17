// Fork addition (Crew). A crew job's room, drawn on the app's own session
// screen: the session tab strip with the job as its tab, the real chat
// (ChatWorkspace) fed the room as a conversation, and the side panel rail with
// a Crew tab beside the usual four. Browser preview only for now.
import { useNavigate } from "@tanstack/react-router";
import { type CSSProperties, useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { SessionInspectorShellView, inspectorEmptyClass, type InspectorTab, type InspectorView } from "@aoagents/product-ui";
import { ArrowRight, Check, CheckWaves, Folder, List, Users } from "@/components/app-icons";
import { useSessionShortcut } from "../../hooks/useAppShortcut";
import { useApproveCrewPlan, useCrewMembers, useCrewRoom, usePostToCrewRoom } from "../../hooks/useCrew";
import { useSidebarChromeClearanceRef } from "../../hooks/useSidebarChromeGeometry";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { mentionText, type ComposerMention } from "../../lib/cloud-mentions";
import { captainOf, membersOnJob } from "../../lib/crew/crew-jobs";
import { inspectorMaxWidthCss } from "../../lib/inspector-width";
import { isLinuxPlatform, isMacPlatform } from "../../lib/platform";
import { formatTimeCompact } from "../../lib/format-time";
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
import { SessionFileExplorer } from "../SessionFileExplorer";
import { SessionInspector } from "../SessionInspector";
import { SessionInspectorRail, inspectorSizing } from "../SessionInspectorRail";
import { CrewSessionHeader } from "../shell/SessionHeader";
import { CrewFace, CrewFaceStack } from "./CrewFace";
import { type CrewMessageDecorator, CrewMessageSlot } from "./CrewMessageSlot";
import { CrewPanel } from "./CrewPanel";
import { CrewPlanDock } from "./CrewPlanDock";
import { crewRoomId, crewRoomSnapshot } from "./crew-room-snapshot";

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
	const post = usePostToCrewRoom(job.id);
	const splitRef = useRef<HTMLDivElement>(null);
	const [view, setView] = useState<InspectorView>("crew");
	const [filesSplit, setFilesSplit] = useState(false);
	const shellOn = shellEnabled();
	const [inspectorOpen, setInspectorOpen] = useState(true);
	useSessionShortcut("toggle-inspector", () => setInspectorOpen((open) => !open), shellOn);
	const workspaces = useWorkspaceQuery();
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
	const messages = useMemo(() => room.data ?? [], [room.data]);
	const snapshot = useMemo(() => crewRoomSnapshot(job.id, job.title, messages, crew), [crew, job.id, job.title, messages]);
	const onJob = useMemo(() => membersOnJob({ seats: job.seats }, crew), [crew, job.seats]);
	const captain = captainOf(crew);
	const selectedMember = useMemo(
		() => (selectedMemberId ? crew.find((member) => member.id === selectedMemberId) : undefined),
		[crew, selectedMemberId],
	);
	const decorate = useMessageDecorator(messages, crew);

	// The composer's chips already read "@Name" in the text; their ids tell the engine whom to wake.
	const send = useCallback(async (text: string, _attachments?: unknown, _clientMessageId?: string, _excerpts?: unknown, _files?: unknown, _display?: string, mentions?: ComposerMention[]) => {
		await post.mutateAsync({ text, mentions: mentions?.map((mention) => mention.id) });
	}, [post]);

	const mentionSource = useMemo<ComposerMentionSource>(() => ({
		onQuery: () => undefined,
		candidates: { people: crew.map((member) => ({ userId: member.id, name: member.name, present: true, inSession: true })), teams: [] },
		workspaceName: projectName,
	}), [crew, projectName]);

	const tabs = useMemo<InspectorTab[]>(() => [
		{ id: "crew", icon: <Users aria-hidden="true" />, label: t("crew.panel.title") },
		{ id: "summary", icon: <List aria-hidden="true" />, label: t("inspector.summary") },
		{ id: "files", icon: <Folder aria-hidden="true" />, label: t("inspector.files") },
		{ id: "reviews", icon: <CheckWaves aria-hidden="true" />, label: t("inspector.reviewTab") },
		{ id: "browser", icon: <BrowserIcon aria-hidden="true" />, label: t("inspector.browser") },
	], [t]);
	const notYet = <p className={cn(inspectorEmptyClass, "px-4 py-3")}>{t("crew.panel.notYet")}</p>;
	const crewPanel = (
		<CrewPanel
			job={job}
			members={crew}
			selectedMemberId={selectedMemberId}
			onOpenCrewPage={() => void navigate({ to: "/projects/$projectId/crew/manage", params: { projectId: job.projectId } })}
		/>
	);

	const approveError = useMemo(() => {
		if (!approve.error) return undefined;
		const code = (approve.error as { code?: string }).code;
		if (code === "CREW_APPROVAL_USER_ONLY") return t("crew.plan.restartDaemon");
		const message = approve.error instanceof Error ? approve.error.message : String(approve.error);
		return t("crew.plan.approveError", { message });
	}, [approve.error, t]);

	const postError = useMemo(() => {
		if (!post.error) return undefined;
		const message = post.error instanceof Error ? post.error.message : String(post.error);
		return t("crew.room.postError", { message });
	}, [post.error, t]);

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
						{shellOn ? null : (
						<SessionTabsTopbar
							clearanceClassName={cn(isMac && "session-topbar-titlebar-clearance-mac", !isSidebarOpen && isLinux && "session-topbar-titlebar-clearance-linux")}
							clearanceRef={clearanceRef}
							hideActions
							tabs={
								<div data-tab-strip="" className="flex h-full min-w-0 items-stretch">
									<div aria-label={t("crew.room.tabsAria")} className="flex items-stretch" role="tablist">
										<SessionTabSlot>
											<SessionPaneTab
												// The tab's icon slot holds one icon, as a session tab shows its one agent: the job's lead.
												icon={captain ? <CrewFace member={captain} size="xs" /> : undefined}
												isActive={!selectedMember}
												label={job.title}
												onSelect={
													selectedMember
														? () =>
																void navigate({
																	to: "/projects/$projectId/crew",
																	params: { projectId: job.projectId },
																	search: { job: job.id },
																})
														: undefined
												}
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
								uiSessionId={crewRoomId(job.id)}
								sessionRole="worker"
								sessionTitle={job.title}
								hideHeader
								welcomePrompts={false}
								parkUnsentSends={false}
								busy={post.isPending}
								onSend={send}
								composerMentions={mentionSource}
								composerPlaceholder={t("crew.room.placeholder")}
								emptyComposerPlaceholder={t("crew.room.placeholder")}
								attachmentsRefusal={t("crew.room.noFiles")}
								connectorDock={dock}
								draftSettings={<CrewChip members={onJob} />}
							/>
						</CrewMessageSlot.Provider>
					</div>
				</div>
				<SessionInspectorRail isOpen={shellOn ? inspectorOpen : true} sessionKey={crewRoomId(job.id)} settledClosed={shellOn && !inspectorOpen} sizing={ROOM_SIZING} splitRef={splitRef}>
					{ownerSession ? (
						<SessionInspector
							crewView={crewPanel}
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
								ariaLabel={t("inspector.aria")}
								browserPoppedOut={false}
								browserView={notYet}
								crewView={crewPanel}
								filesView={notYet}
								onViewChange={setView}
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

/** The composer's bottom-left chip: who the room's messages go to. */
function CrewChip({ members }: { members: readonly CrewMember[] }) {
	const { t } = useTranslation();
	return (
		<span className={cn("inline-flex items-center", TRIGGER_CLASS, "gap-1.5 px-2 text-foreground")} data-testid="crew-composer-chip">
			<CrewFaceStack members={members} max={4} ringClassName="ring-surface" />
			{t("crew.room.chip")}
		</span>
	);
}

/**
 * Face and name above each member's message; under it, where the pen went
 * (a handoff) or that the user approved the plan it laid out.
 */
function useMessageDecorator(messages: readonly CrewRoomMessage[], members: readonly CrewMember[]): CrewMessageDecorator {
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
								<ArrowRight aria-hidden="true" className="size-icon-xs" />
								{t("crew.room.handedTo")}
								<CrewFace member={handoffTo} size="xs" />
								<span className="text-foreground">{handoffTo.name}</span>
							</p>
						) : null}
						{approval ? (
							<p className="flex items-center gap-2 text-control text-muted-foreground" data-crew-approval="">
								<Check aria-hidden="true" className="size-icon-xs text-success" />
								{t("crew.room.approved")}
								<CrewTime at={approval.createdAt} />
							</p>
						) : null}
					</div>
				) : undefined,
			};
		};
	}, [members, messages, t]);
}

/** A message's time, moved on once a minute so "just now" ages in a quiet room; only the label redraws. */
function CrewTime({ at }: { at: string }) {
	const now = useNow(60_000);
	return <time className="text-xs text-passive" dateTime={at}>{formatTimeCompact(at, { now })}</time>;
}
