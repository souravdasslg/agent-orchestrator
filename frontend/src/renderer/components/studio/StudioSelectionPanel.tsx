// Fork addition (Crew). The 420px right selection panel in Studio when a crew
// member is selected: header, command card (valid actions only), and Chat / Code
// / Room tabs hosting upstream SessionChatSurface and SessionInspector when a
// live session exists.

import { type InspectorView } from "@aoagents/product-ui";
import { type FormEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	useApproveCrewPlan,
	useCallCrewMember,
	useCrewHandoff,
	useCrewRoom,
	usePostToCrewRoom,
	useSeatSession,
} from "../../hooks/useCrew";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { mentionText } from "../../lib/cloud-mentions";
import { crewMemberMessages } from "../../lib/crew/crew-jobs";
import { formatTimeTerse } from "../../lib/format-time";
import { shellEnabled } from "../../lib/shell/shell-flag";
import { cn } from "../../lib/utils";
import type { CrewJob, CrewMember, CrewSeat } from "../../types/crew";
import { SessionChatSurface } from "../chat/SessionChatSurface";
import { CrewFace } from "../crew/CrewFace";
import { SessionFileExplorer } from "../SessionFileExplorer";
import { SessionInspector } from "../SessionInspector";
import { ShellIcons } from "../shell/shell-icons";
import { buildMemberCommands, StudioCommandCard, useMemberCommandLabels } from "./StudioCommandCard";

export type MemberPanelTab = "chat" | "code" | "room";

export interface StudioSelectionPanelProps {
	projectId: string;
	member: CrewMember;
	members: readonly CrewMember[];
	job?: CrewJob;
	seat?: CrewSeat;
	mode: "main" | "window";
	shellOn?: boolean;
	overlay?: boolean;
	onClose: () => void;
	onMessageMember: (member: CrewMember) => void;
	onOpenInApp: (member: CrewMember, sessionId?: string, jobId?: string, tab?: "chat" | "browser") => void;
	onOpenRoom: (jobId?: string) => void;
	onStopTurn?: (sessionId: string) => void;
}

export function StudioSelectionPanel({
	projectId,
	member,
	members,
	job,
	seat,
	mode,
	shellOn = shellEnabled(),
	overlay = false,
	onClose,
	onMessageMember,
	onOpenInApp,
	onOpenRoom,
	onStopTurn,
}: StudioSelectionPanelProps) {
	const { t } = useTranslation();
	const [tab, setTab] = useState<MemberPanelTab>("chat");
	const [inspectorView, setInspectorView] = useState<InspectorView>("summary");
	const [filesSplit, setFilesSplit] = useState(false);
	const [replyDraft, setReplyDraft] = useState("");
	const cmdLabels = useMemberCommandLabels(shellOn);

	const seatSession = useSeatSession(seat, projectId);
	const workspaces = useWorkspaceQuery().data ?? [];
	const ownerSession = useMemo(() => {
		if (!job?.ownerSessionId) return seatSession;
		const ws = workspaces.find((w) => w.id === projectId);
		return ws?.sessions.find((s) => s.id === job.ownerSessionId) ?? seatSession;
	}, [job?.ownerSessionId, projectId, seatSession, workspaces]);

	const roomQuery = useCrewRoom(job?.id ?? "");
	const roomMessages = job ? (roomQuery.data ?? []) : [];
	const post = usePostToCrewRoom(job?.id ?? "");
	const approve = useApproveCrewPlan();
	const handoff = useCrewHandoff();
	const callMember = useCallCrewMember();

	const nextWriter = useMemo(() => {
		if (!job) return undefined;
		const candidates = job.seats
			.filter((s) => !s.standby && s.memberId !== member.id)
			.map((s) => ({ seat: s, member: members.find((m) => m.id === s.memberId) }))
			.filter((x): x is { seat: CrewSeat; member: CrewMember } => Boolean(x.member && x.member.access === "writes"));
		return (
			candidates.find((x) => x.seat.waiting?.kind === "pen")?.member ??
			candidates.find((x) => x.seat.state !== "done")?.member ??
			candidates[0]?.member
		);
	}, [job, member.id, members]);

	const commands = useMemo(
		() =>
			buildMemberCommands(
				{ member, job, seat, nextWriter },
				{
					onPassPen:
						job && nextWriter
							? () => handoff.mutate({ jobId: job.id, toMemberId: nextWriter.id })
							: undefined,
					onStopTurn:
						seat?.sessionId && onStopTurn
							? () => onStopTurn(seat.sessionId!)
							: undefined,
					onMessage: () => onMessageMember(member),
					onOpenInApp: () => onOpenInApp(member, seat?.sessionId, job?.id),
					onApprovePlan: job ? () => approve.mutate(job.id) : undefined,
					onChangePlan: job ? () => onOpenRoom(job.id) : undefined,
					onCallMember: job ? () => callMember.mutate({ jobId: job.id, memberId: member.id }) : undefined,
					approving: approve.isPending,
					busy: handoff.isPending || callMember.isPending,
				},
				cmdLabels,
			),
		[
			member,
			job,
			seat,
			nextWriter,
			handoff,
			onStopTurn,
			onMessageMember,
			onOpenInApp,
			approve,
			onOpenRoom,
			callMember,
			cmdLabels,
		],
	);

	const holdsPen = Boolean(job && job.pen === member.id);
	const statusText = holdsPen
		? t("crew.panel.editing", "Editing")
		: seat?.doing || (seat?.standby ? t("studio.calledLast", "Called last") : t("studio.rail.idle", "Idle"));
	const age = job?.updatedAt ? formatTimeTerse(job.updatedAt) : "";

	const submitReply = (event: FormEvent) => {
		event.preventDefault();
		const body = replyDraft.trim();
		if (!body || !job || post.isPending) return;
		const text = body.startsWith("@") ? body : `${mentionText(member)} ${body}`;
		post.mutate({ text, mentions: [member.id] }, { onSuccess: () => setReplyDraft("") });
	};

	const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
	const memberMessages = useMemo(
		() => crewMemberMessages(roomMessages, member.id),
		[roomMessages, member.id],
	);

	return (
		<aside
			aria-label={member.name}
			data-testid="studio-member-panel"
			data-studio-selected-member={member.id}
			className={cn(
				"studio-panel relative flex w-[420px] max-w-full shrink-0 flex-col border-l border-border bg-[var(--shell-surface-raised,var(--card))] [contain:layout_paint_style]",
				overlay && "absolute bottom-0 right-0 top-0 z-20 shadow-2xl",
			)}
		>
			<div className="studio-panel-head flex items-center gap-[11px] border-b border-border px-4 pb-3 pt-3.5">
				<CrewFace member={member} size="md" />
				<div className="min-w-0 flex-1">
					<div className="studio-panel-title truncate text-subtitle font-semibold text-foreground">{member.name}</div>
					<div className="studio-panel-sub mt-0.5 flex items-center gap-1.5 truncate text-xs font-[450] text-muted-foreground">
						{holdsPen ? <ShellIcons.Pencil size={12} className="studio-pen-icon shrink-0 text-[var(--color-status-working)]" /> : null}
						<span className={cn(holdsPen && "studio-editing-text text-[var(--shell-row-text)]")}>{statusText}</span>
						{job ? <span className="truncate">{`· ${job.title}`}</span> : null}
						{age ? <span className="shell-tabular shrink-0">{`· ${age}`}</span> : null}
					</div>
				</div>
				<button
					type="button"
					aria-label={t("common.close", "Close")}
					onClick={onClose}
					className="grid size-6 shrink-0 place-items-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
				>
					<ShellIcons.X size={16} />
				</button>
			</div>

			<StudioCommandCard items={commands} />

			{holdsPen && nextWriter ? (
				<div className="studio-next-writer flex items-center gap-2 border-b border-border px-4 py-2 text-xs text-muted-foreground" data-testid="studio-next-writer">
					<CrewFace member={nextWriter} size="xs" />
					<span>{t("studio.job.nextWriter", { name: nextWriter.name, defaultValue: "{{name}} next" })}</span>
				</div>
			) : null}

			<div role="tablist" aria-label={t("studio.panel.tabsAria", "Member views")} className="studio-panel-tabs flex gap-1 border-b border-border px-3 pt-2">
				{(
					[
						["chat", t("studio.panel.chatTab", "Chat"), <ShellIcons.MessageSquare key="ic" size={13} />],
						["code", t("studio.panel.codeTab", "Code"), <ShellIcons.Code key="ic" size={13} />],
						["room", shellOn ? t("studio.panel.crewSessionTab") : t("studio.panel.roomTab", "Room"), <ShellIcons.MessagesSquare key="ic" size={13} />],
					] as const
				).map(([id, label, icon]) => (
					<button
						key={id}
						type="button"
						role="tab"
						aria-selected={tab === id}
						data-testid={`studio-member-tab-${id}`}
						onClick={() => setTab(id)}
						className={cn(
							"studio-panel-tab -mb-px flex h-[30px] items-center gap-1.5 border-b-2 px-2.5 text-control transition-none",
							tab === id ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
						)}
					>
						{icon}
						<span>{label}</span>
					</button>
				))}
			</div>

			{tab === "chat" ? (
				<div className="flex min-h-0 flex-1 flex-col" data-testid="studio-member-chat">
					{seatSession ? (
						<div className="min-h-0 flex-1">
							<SessionChatSurface session={seatSession} daemonReady />
						</div>
					) : (
						<>
							<div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
								{memberMessages.length === 0 ? (
									<p className="text-control text-[var(--shell-faint)]">
										{t("studio.panel.noMessages", { name: member.name, defaultValue: "No messages from {{name}} yet." })}
									</p>
								) : (
									memberMessages.map((msg) => (
										<div key={msg.id} className="studio-msg flex flex-col gap-1">
											<span className="studio-msg-meta text-xs text-muted-foreground">
												{msg.author.kind === "user"
													? t("studio.you", "You")
													: msg.author.kind === "member"
														? byId.get(msg.author.memberId)?.name ?? msg.author.memberId
														: t("crew.panel.title", "Crew")}
												{msg.createdAt ? ` · ${formatTimeTerse(msg.createdAt)}` : ""}
											</span>
											<p className="text-control font-[450] leading-relaxed text-foreground">{msg.text}</p>
										</div>
									))
								)}
							</div>
							{job ? (
								<form onSubmit={submitReply} className="px-4 pb-3.5">
									<input
										aria-label={t("studio.panel.replyTo", { name: member.name, defaultValue: "Reply to {{name}}…" })}
										placeholder={t("studio.panel.replyTo", { name: member.name, defaultValue: "Reply to {{name}}…" })}
										value={replyDraft}
										onChange={(e) => setReplyDraft(e.target.value)}
										className="studio-reply-input shell-card h-9 w-full rounded-lg px-3 text-control text-foreground shadow-[inset_0_0_0_1px_var(--border)] outline-none placeholder:text-[var(--shell-faint)] focus:ring-1 focus:ring-foreground"
									/>
								</form>
							) : null}
						</>
					)}
				</div>
			) : null}

			{tab === "code" ? (
				<div className="flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="studio-member-code">
					{ownerSession ? (
						<SessionInspector
							session={ownerSession}
							view={inspectorView}
							onViewChange={(next) => {
								if (mode === "window" && next === "browser") {
									onOpenInApp(member, ownerSession.id, job?.id, "browser");
									return;
								}
								setInspectorView(next);
							}}
							filesView={
								inspectorView === "files" ? (
									<SessionFileExplorer
										checkedOutBranch={ownerSession.branch}
										onSplitChange={setFilesSplit}
										session={ownerSession}
										sessionId={ownerSession.id}
										split={filesSplit}
									/>
								) : null
							}
						/>
					) : (
						<div className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
							<div className="flex items-center gap-1.5 text-xs text-muted-foreground">
								<ShellIcons.GitBranch size={12} className="text-[var(--shell-faint)]" />
								<span className="font-mono text-[var(--shell-row-text)]">{job?.branch ?? "—"}</span>
							</div>
							{mode === "window" ? (
								<button
									type="button"
									onClick={() => onOpenInApp(member, seat?.sessionId, job?.id)}
									className="inline-flex h-7 w-fit items-center gap-1.5 rounded-md bg-[var(--shell-card)] px-2.5 text-xs text-muted-foreground hover:text-foreground"
								>
									<ShellIcons.Globe size={13} />
									<span>{t("studio.popout.browserMainWindow", "Browser opens in the main window")}</span>
									<ShellIcons.SquareArrowOutUpRight size={11} />
								</button>
							) : null}
							<p className="text-control text-[var(--shell-faint)]">
								{shellOn
									? t("studio.panel.codeNoCrewSession")
									: t("studio.panel.codeNoSession", "Diffs, files, and checks appear here once the member's session runs on the job checkout.")}
							</p>
						</div>
					)}
				</div>
			) : null}

			{tab === "room" ? (
				<div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3" data-testid="studio-member-room">
					{roomMessages.length === 0 ? (
						<p className="text-control text-[var(--shell-faint)]">
							{shellOn ? t("studio.panel.noCrewMessages") : t("crew.room.none", "No room messages yet.")}
						</p>
					) : (
						<div className="flex flex-col gap-3">
							{roomMessages.map((msg) => {
								const author = msg.author.kind === "member" ? byId.get(msg.author.memberId) : undefined;
								return (
									<div key={msg.id} className="studio-msg flex flex-col gap-1">
										<div className="studio-msg-meta flex items-center gap-1.5 text-xs text-muted-foreground">
											{author ? <CrewFace member={author} size="xs" /> : null}
											<span className="font-medium text-[var(--shell-row-text)]">
												{msg.author.kind === "user"
													? t("studio.you", "You")
													: author?.name ?? t("crew.panel.title", "Crew")}
											</span>
										</div>
										<p className="text-control font-[450] leading-relaxed text-foreground">{msg.text}</p>
									</div>
								);
							})}
						</div>
					)}
				</div>
			) : null}
		</aside>
	);
}
