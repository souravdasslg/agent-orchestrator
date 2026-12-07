// Fork addition (Crew). A crew job's room, drawn on the app's own session
// screen: the session tab strip with the job as its tab, the real chat
// (ChatWorkspace) fed the room as a conversation, and the side panel rail with
// a Crew tab beside the usual four. Browser preview only for now.
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { SessionInspectorShellView, inspectorEmptyClass, type InspectorTab, type InspectorView } from "@aoagents/product-ui";
import { ArrowRight, Check, CheckWaves, Folder, List, Users } from "@/components/app-icons";
import { useApproveCrewPlan, useCrewMembers, useCrewRoom, usePostToCrewRoom } from "../../hooks/useCrew";
import { useSidebarChromeClearanceRef } from "../../hooks/useSidebarChromeGeometry";
import { inspectorMaxWidthCss } from "../../lib/inspector-width";
import { isLinuxPlatform, isMacPlatform } from "../../lib/platform";
import { formatTimeCompact } from "../../lib/format-time";
import { cn } from "../../lib/utils";
import { sidebarOccupiesLayout, useUiStore } from "../../stores/ui-store";
import type { CrewJob, CrewMember, CrewRoomMessage } from "../../types/crew";
import { SessionPaneTab, SessionTabSlot } from "../CenterPane";
import { ChatWorkspace } from "../chat/ChatWorkspace";
import type { ComposerMention } from "../../lib/cloud-mentions";
import type { ComposerMentionSource } from "../chat/ChatComposer";
import { BrowserIcon } from "../icons";
import { SessionTabsTopbar } from "../PageTopbar";
import { SessionInspectorRail, inspectorSizing } from "../SessionInspectorRail";
import { GHOST_PILL_CLASS } from "../ui/button";
import { CrewFace, CrewFaceStack } from "./CrewFace";
import { type CrewMessageDecorator, CrewMessageSlot } from "./CrewMessageSlot";
import { CrewPanel } from "./CrewPanel";
import { CrewPlanDock } from "./CrewPlanDock";
import { crewRoomId, crewRoomSnapshot } from "./crew-room-snapshot";

const isMac = isMacPlatform();
const isLinux = isLinuxPlatform();
const ROOM_SIZING = inspectorSizing("summary");

export function CrewRoom({ job, projectName }: { job: CrewJob; projectName: string }) {
	const { t } = useTranslation();
	const members = useCrewMembers(job.projectId);
	const room = useCrewRoom(job.id);
	const approve = useApproveCrewPlan();
	const post = usePostToCrewRoom(job.id);
	const splitRef = useRef<HTMLDivElement>(null);
	const [view, setView] = useState<InspectorView>("subagents");
	const isSidebarOpen = useUiStore(sidebarOccupiesLayout);
	const clearanceRef = useSidebarChromeClearanceRef<HTMLDivElement>(isMac);

	const crew = useMemo(() => members.data ?? [], [members.data]);
	const messages = useMemo(() => room.data ?? [], [room.data]);
	const snapshot = useMemo(() => crewRoomSnapshot(job, messages, crew), [crew, job, messages]);
	const onJob = useMemo(() => crew.filter((member) => job.seats.some((seat) => seat.memberId === member.id && !seat.standby)), [crew, job.seats]);
	const captain = crew.find((member) => member.role === "captain");
	const decorate = useMessageDecorator(messages, crew);

	const send = useCallback(async (text: string, _attachments?: unknown, _clientMessageId?: string, _excerpts?: unknown, _files?: unknown, _display?: string, mentions?: ComposerMention[]) => {
		await post.mutateAsync(withMentions(text, mentions ?? [], crew));
	}, [crew, post]);

	const mentionSource = useMemo<ComposerMentionSource>(() => ({
		onQuery: () => undefined,
		candidates: { people: crew.map((member) => ({ userId: member.id, name: member.name, present: true, inSession: true })), teams: [] },
		workspaceName: projectName,
	}), [crew, projectName]);

	const tabs = useMemo<InspectorTab[]>(() => [
		{ id: "subagents", icon: <Users aria-hidden="true" />, label: t("crew.panel.title") },
		{ id: "summary", icon: <List aria-hidden="true" />, label: t("inspector.summary") },
		{ id: "files", icon: <Folder aria-hidden="true" />, label: t("inspector.files") },
		{ id: "reviews", icon: <CheckWaves aria-hidden="true" />, label: t("inspector.reviewTab") },
		{ id: "browser", icon: <BrowserIcon aria-hidden="true" />, label: t("inspector.browser") },
	], [t]);
	const notYet = <p className={cn(inspectorEmptyClass, "px-4 py-3")}>{t("crew.panel.notYet")}</p>;

	const dock = job.phase === "awaiting_approval" && captain ? (
		<CrewPlanDock
			captainName={captain.name}
			approving={approve.isPending}
			onApprove={() => approve.mutate(job.id)}
			onChange={(text) => post.mutateAsync(`@${captain.name} ${text}`)}
		/>
	) : undefined;

	return (
		<div className="relative flex h-full min-h-0 flex-col bg-background text-foreground" data-testid="crew-room" data-crew-job={job.id}>
			<div
				className="session-split relative flex min-h-0 flex-1 overflow-hidden"
				data-workspace-mode={ROOM_SIZING.mode}
				ref={splitRef}
				style={{ "--session-inspector-max-width": inspectorMaxWidthCss(ROOM_SIZING.maxPercent, ROOM_SIZING.chatMinWidth) } as CSSProperties}
			>
				<div className="relative isolate flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-panel="">
					<div className="relative flex h-full min-h-0 flex-col">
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
												isActive
												label={job.title}
												title={job.title}
											/>
										</SessionTabSlot>
									</div>
								</div>
							}
						/>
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
				<SessionInspectorRail isOpen sessionKey={crewRoomId(job.id)} settledClosed={false} sizing={ROOM_SIZING} splitRef={splitRef}>
					<div className="session-inspector contents">
						<SessionInspectorShellView
							activeView={view}
							ariaLabel={t("inspector.aria")}
							browserPoppedOut={false}
							browserView={notYet}
							filesView={notYet}
							onViewChange={setView}
							reviewsView={notYet}
							subagentsView={<CrewPanel job={job} members={crew} />}
							summaryView={notYet}
							tabs={tabs}
						/>
					</div>
				</SessionInspectorRail>
			</div>
		</div>
	);
}

/** The composer's bottom-left chip: who the room's messages go to. */
function CrewChip({ members }: { members: readonly CrewMember[] }) {
	const { t } = useTranslation();
	return (
		<span className={cn("inline-flex h-7 items-center gap-1.5 rounded-lg bg-transparent px-2 text-label! leading-4 text-foreground", GHOST_PILL_CLASS)} data-testid="crew-composer-chip">
			<CrewFaceStack members={members} size="xs" max={4} ringClassName="ring-surface" />
			{t("crew.room.chip")}
		</span>
	);
}

/**
 * Face and name above each member's message; under it, where the pen went
 * (a handoff) or that the user approved the plan that message laid out.
 */
function useMessageDecorator(messages: readonly CrewRoomMessage[], members: readonly CrewMember[]): CrewMessageDecorator {
	const { t } = useTranslation();
	const now = useMinuteClock();
	return useMemo(() => {
		const byId = new Map(members.map((member) => [member.id, member]));
		const posts = new Map(messages.map((message) => [message.id, message]));
		const approvedAfter = new Map<string, CrewRoomMessage>();
		let lastMember: string | undefined;
		for (const message of messages) {
			if (message.kind === "approval" && lastMember) approvedAfter.set(lastMember, message);
			else if (message.author.kind === "member") lastMember = message.id;
		}
		return (messageId) => {
			const message = posts.get(messageId);
			if (!message || message.author.kind !== "member") return undefined;
			const author = byId.get(message.author.memberId);
			if (!author) return undefined;
			const handoffTo = message.handoff ? byId.get(message.handoff.toId) : undefined;
			const approval = approvedAfter.get(messageId);
			const calledIn = author.role === "captain" && message.kind === "post" && message.mentions.length > 0 ? message.mentions.length : 0;
			return {
				header: (
					<p className="mb-1 mt-3 flex items-center gap-2 text-control text-muted-foreground" data-crew-author={author.id}>
						<CrewFace member={author} size="xs" />
						<span className="font-medium text-foreground">{author.name}</span>
						{calledIn > 0 ? <span>{t("crew.room.calledIn", { n: calledIn })}</span> : null}
						<time className="text-xs text-passive" dateTime={message.createdAt}>{formatTimeCompact(message.createdAt, { now })}</time>
					</p>
				),
				footer: handoffTo || approval ? (
					<div className="mt-1 flex flex-col gap-1.5" data-crew-footer="">
						{handoffTo ? (
							<p className="flex items-center gap-1.5 text-xs text-muted-foreground" data-crew-handoff={handoffTo.id}>
								<ArrowRight aria-hidden="true" className="size-3" />
								{t("crew.room.handedTo")}
								<CrewFace member={handoffTo} size="xs" />
								<span className="text-foreground">{handoffTo.name}</span>
							</p>
						) : null}
						{approval ? (
							<p className="flex items-center gap-2 text-control text-muted-foreground" data-crew-approval="">
								<Check aria-hidden="true" className="size-3 text-success" />
								{t("crew.room.approved")}
								<time className="text-xs text-passive" dateTime={approval.createdAt}>{formatTimeCompact(approval.createdAt, { now })}</time>
							</p>
						) : null}
					</div>
				) : undefined,
			};
		};
	}, [members, messages, now, t]);
}

/** The time, moved on once a minute, so "just now" ages in a quiet room. */
function useMinuteClock(): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = window.setInterval(() => setNow(Date.now()), 60_000);
		return () => window.clearInterval(timer);
	}, []);
	return now;
}

/** A mention chip's member, written into the text as "@Name" if the text does not already say so. */
function withMentions(text: string, mentions: readonly ComposerMention[], members: readonly CrewMember[]): string {
	const names = mentions.flatMap((mention) => {
		const member = members.find((item) => item.id === mention.id);
		return member && !text.toLowerCase().includes(`@${member.name.toLowerCase()}`) ? [`@${member.name}`] : [];
	});
	return names.length > 0 ? `${names.join(" ")} ${text}` : text;
}
