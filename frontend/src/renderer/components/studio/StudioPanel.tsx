// Fork addition (Crew). The Studio's one side panel: the crew's chat, plan and
// changes, or, with a member picked, that member's own live chat.
import { type ReactNode, type RefObject, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, CircleStop, Paintbrush, Pencil, SquareArrowOutUpRight, UserPlus } from "@/components/app-icons";
import { usePostToCrewRoom } from "../../hooks/useCrew";
import { useCrewJobPlan } from "../../hooks/usePlans";
import { crewMemberMessages, isOpenJob, nextWriterFor } from "../../lib/crew/crew-jobs";
import { formatCrewSeatModel } from "../../lib/crew/crew-model-label";
import type { CrewMark } from "../../lib/crew/crew-next-step";
import type { CrewJob, CrewMember, CrewRoomMessage } from "../../types/crew";
import type { WorkspaceSession } from "../../types/workspace";
import { SessionChatSurface } from "../chat/SessionChatSurface";
import { CrewFace } from "../crew/CrewFace";
import { CrewLiveContext, type CrewLiveContextValue, useCrewComposerRoute } from "../crew/CrewLiveContext";
import { CrewModelLabel } from "../crew/CrewModelLabel";
import { CrewTeamChatPanel } from "../crew/CrewTeamChatPanel";
import { useCrewMentionSource } from "../crew/useCrewMentionSource";
import type { CrewTeamChatView } from "../crew/useCrewTeamChat";
import { PlanInspectorTab } from "../plans/PlanInspectorTab";
import { SessionFileExplorer } from "../SessionFileExplorer";
import { Button } from "../ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { StudioLookEditor } from "./StudioLookEditor";

export type StudioTab = "chat" | "plan" | "changes";

function Note({ children }: { children: ReactNode }) {
	return <p className="px-4 py-6 text-center text-control text-muted-foreground">{children}</p>;
}

function IconAction({ label, pressed, onClick, children, testId }: { label: string; pressed?: boolean; onClick: () => void; children: ReactNode; testId?: string }) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button type="button" size="icon-sm" variant="quiet" aria-label={label} aria-pressed={pressed} data-testid={testId} onClick={onClick}>{children}</Button>
			</TooltipTrigger>
			<TooltipContent side="bottom">{label}</TooltipContent>
		</Tooltip>
	);
}

/** What was typed in the crew's chat and to each member, kept while the panel shows something else. */
export type StudioChatViews = Map<string, RefObject<CrewTeamChatView>>;

function chatViewFor(views: StudioChatViews, key: string): RefObject<CrewTeamChatView> {
	const view = views.get(key) ?? { current: {} };
	views.set(key, view);
	return view;
}

export function StudioSessionPanel({ job, members, projectName, messages, ownerSession, changedFiles, tab, onTabChange, onSelectMember, onOpenPlan, planDock, views }: {
	job: CrewJob | undefined;
	members: readonly CrewMember[];
	projectName: string;
	messages: readonly CrewRoomMessage[];
	/** The session holding the crew's checkout. */
	ownerSession: WorkspaceSession | undefined;
	changedFiles: number | undefined;
	tab: StudioTab;
	onTabChange: (tab: StudioTab) => void;
	onSelectMember: (memberId: string) => void;
	onOpenPlan?: (planId: string) => void;
	/** The plan waiting for a yes, in place of the plain plan. */
	planDock?: ReactNode;
	views: StudioChatViews;
}) {
	const { t } = useTranslation();
	const [split, setSplit] = useState(false);
	const done = job?.tasks.filter((task) => task.state === "done").length ?? 0;
	return (
		<Tabs value={tab} onValueChange={(next) => onTabChange(next as StudioTab)} className="flex h-full min-h-0 flex-col">
			<div className="flex shrink-0 items-center border-b border-border px-3 py-2">
				<TabsList variant="segmented" aria-label={t("studio.session.tabsAria")}>
					<TabsTrigger value="chat" data-testid="studio-tab-chat">{t("crew.teamChat.tab")}</TabsTrigger>
					<TabsTrigger value="plan" data-testid="studio-tab-plan">
						{t("studio.job.planTab")}
						{job && job.tasks.length > 0 ? <span className="tabular-nums text-muted-foreground">{done}/{job.tasks.length}</span> : null}
					</TabsTrigger>
					<TabsTrigger value="changes" data-testid="studio-tab-changes">
						{t("quickDetails.changes")}
						{changedFiles ? <span className="tabular-nums text-muted-foreground">{changedFiles}</span> : null}
					</TabsTrigger>
				</TabsList>
			</div>
			<TabsContent value="chat" className="min-h-0 overflow-hidden data-[state=inactive]:hidden" data-testid="studio-chat">
				{job ? (
					<CrewTeamChatPanel key={job.id} jobId={job.id} messages={messages} members={members} onSelectMember={onSelectMember} view={chatViewFor(views, job.id)} closed={!isOpenJob(job)} />
				) : (
					<Note>{t("crew.teamChat.empty")}</Note>
				)}
			</TabsContent>
			<TabsContent value="plan" className="studio-plan min-h-0 overflow-y-auto data-[state=inactive]:hidden" data-testid="studio-plan">
				{planDock ?? (job ? <StudioPlan job={job} members={members} projectName={projectName} onOpenPlan={onOpenPlan} /> : <Note>{t("studio.planLater")}</Note>)}
			</TabsContent>
			<TabsContent value="changes" className="min-h-0 overflow-hidden data-[state=inactive]:hidden" data-testid="studio-changes">
				{ownerSession ? (
					<SessionFileExplorer key={ownerSession.id} checkedOutBranch={ownerSession.branch} onSplitChange={setSplit} session={ownerSession} sessionId={ownerSession.id} split={split} />
				) : (
					<Note>{t("crew.session.panelNotYet")}</Note>
				)}
			</TabsContent>
		</Tabs>
	);
}

function StudioPlan({ job, members, projectName, onOpenPlan }: { job: CrewJob; members: readonly CrewMember[]; projectName: string; onOpenPlan?: (planId: string) => void }) {
	const { t } = useTranslation();
	const plan = useCrewJobPlan(job, members, projectName);
	return plan ? <PlanInspectorTab plan={plan} pausedAt={job.pausedAt} onOpenInPlans={onOpenPlan} /> : <Note>{t("studio.planLater")}</Note>;
}

export function StudioMemberPanel({ projectId, projectName, job, member, members, mark, doing, messages, session, onBack, onSelectMember, onOpenSession, onOpenChanges, onShowBrowser, onCall, onStop, onHandOver, busy, views }: {
	projectId: string;
	projectName: string;
	job: CrewJob | undefined;
	member: CrewMember;
	members: readonly CrewMember[];
	mark: CrewMark;
	doing: string;
	messages: readonly CrewRoomMessage[];
	/** The member's own session, once they are at work. */
	session: WorkspaceSession | undefined;
	onBack: () => void;
	onSelectMember: (memberId: string) => void;
	onOpenSession?: () => void;
	onOpenChanges: () => void;
	onShowBrowser: () => void;
	onCall: () => void;
	onStop: () => void;
	onHandOver: (toMemberId: string) => void;
	busy: boolean;
	views: StudioChatViews;
}) {
	const { t } = useTranslation();
	const [editingLook, setEditingLook] = useState(false);
	const seat = job?.seats.find((each) => each.memberId === member.id);
	const running = job?.phase === "running" && !job.pausedAt;
	const model = seat ? formatCrewSeatModel(seat, member, t) : undefined;
	const writer = !running || !job ? undefined : job.pen === member.id ? nextWriterFor(job, member.id, members) : member.access === "writes" && seat && !seat.standby && !seat.splitBranch ? member : undefined;
	const canCall = running && mark === "off";
	const own = useMemo(() => crewMemberMessages(messages, member.id), [member.id, messages]);
	return (
		<div className="flex h-full min-h-0 flex-col" data-testid="studio-member-panel" data-studio-selected={member.id}>
			<div className="flex shrink-0 items-center gap-2 px-2 pb-1.5 pt-2">
				<IconAction label={t("studio.panel.back")} testId="studio-member-back" onClick={onBack}><ArrowLeft className="size-icon-md" aria-hidden="true" /></IconAction>
				<CrewFace member={member} size="md" />
				<div className="min-w-0 flex-1">
					<h2 className="truncate text-sm font-semibold text-foreground">{member.name}</h2>
					<p className="truncate text-xs text-muted-foreground" title={doing}>{doing}</p>
				</div>
				<IconAction label={t("studio.look.edit", { name: member.name })} pressed={editingLook} testId="studio-look-toggle" onClick={() => setEditingLook((open) => !open)}><Paintbrush className="size-icon-md" aria-hidden="true" /></IconAction>
				{onOpenSession ? <IconAction label={t("studio.panel.openSession")} testId="studio-open-session" onClick={onOpenSession}><SquareArrowOutUpRight className="size-icon-md" aria-hidden="true" /></IconAction> : null}
			</div>
			<div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 pb-2.5 empty:hidden">
				{canCall ? (
					<Button type="button" size="sm" variant="primary" disabled={busy} data-testid="studio-call" onClick={onCall}>
						<UserPlus className="size-icon-sm" aria-hidden="true" />
						<span>{t("crew.session.callMember", { name: member.name })}</span>
					</Button>
				) : null}
				{mark === "working" && session ? (
					<Button type="button" size="sm" variant="secondary" data-testid="studio-stop" onClick={onStop}>
						<CircleStop className="size-icon-sm" aria-hidden="true" />
						<span>{t("studio.cmd.stopTurn")}</span>
					</Button>
				) : null}
				{writer ? (
					<Button type="button" size="sm" variant="secondary" disabled={busy} data-testid="studio-hand-over" onClick={() => onHandOver(writer.id)}>
						<Pencil className="size-icon-sm" aria-hidden="true" />
						<span>{t("crew.session.handOverTo", { name: writer.name })}</span>
					</Button>
				) : null}
				{model ? (
					<p className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground" title={model.label}>
						<CrewModelLabel harness={model.harness} label={model.label} />
					</p>
				) : null}
			</div>
			{editingLook ? <StudioLookEditor projectId={projectId} member={member} members={members} /> : null}
			<div className="min-h-0 flex-1" data-testid="studio-member-chat">
				{session && job ? (
					<MemberLiveChat key={session.id} job={job} member={member} members={members} projectName={projectName} session={session} onSelectMember={onSelectMember} onOpenChanges={onOpenChanges} onShowBrowser={onShowBrowser} />
				) : job && mark !== "off" ? (
					<CrewTeamChatPanel key={`${job.id}:${member.id}`} jobId={job.id} messages={own} members={members} onSelectMember={onSelectMember} view={chatViewFor(views, `${job.id}:${member.id}`)} closed={!isOpenJob(job)} to={member} />
				) : (
					<Note>{canCall ? t("crew.session.standbyNotice", { name: member.name }) : t("studio.panel.notOnSession", { name: member.name })}</Note>
				)}
			</div>
		</div>
	);
}

/** The member's own chat, whose composer also reaches anyone it names. */
function MemberLiveChat({ job, member, members, projectName, session, onSelectMember, onOpenChanges, onShowBrowser }: {
	job: CrewJob;
	member: CrewMember;
	members: readonly CrewMember[];
	projectName: string;
	session: WorkspaceSession;
	onSelectMember: (memberId: string) => void;
	onOpenChanges: () => void;
	onShowBrowser: () => void;
}) {
	const { mutateAsync: post } = usePostToCrewRoom(job.id);
	const crewMentions = useCrewMentionSource(job, members, projectName);
	const route = useCrewComposerRoute(members, member, post);
	const context = useMemo<CrewLiveContextValue>(() => ({
		members,
		onSelectMember,
		crewMentions,
		...route,
		onOpenFiles: onOpenChanges,
		browserSlot: null,
		onShowBrowser: (show) => {
			if (show) onShowBrowser();
		},
	}), [crewMentions, members, onOpenChanges, onSelectMember, onShowBrowser, route]);
	return (
		<CrewLiveContext.Provider value={context}>
			<SessionChatSurface session={session} daemonReady />
		</CrewLiveContext.Provider>
	);
}
