// Fork addition (Crew). The 420px right selection panel in Studio when a crew
// job is selected: header, command card (Open the room, Call a member menu,
// Open PR when present, confirmed Cancel job), and Plan / Room / Code tabs.

import { type InspectorView } from "@aoagents/product-ui";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCallCrewMember, useCancelCrewJob, useCrewRoom } from "../../hooks/useCrew";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { aoBridge } from "../../lib/bridge";
import { isOpenJob, membersOnJob, stepAssignee } from "../../lib/crew/crew-jobs";
import { formatTimeTerse } from "../../lib/format-time";
import { shellEnabled } from "../../lib/shell/shell-flag";
import { cn } from "../../lib/utils";
import type { CrewJob, CrewMember } from "../../types/crew";
import { SpinningIcon } from "../app-icons";
import { ConfirmDialog } from "../ConfirmDialog";
import { CrewFace } from "../crew/CrewFace";
import { SessionFileExplorer } from "../SessionFileExplorer";
import { SessionInspector } from "../SessionInspector";
import { ShellIcons } from "../shell/shell-icons";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu";

type JobPanelTab = "plan" | "room" | "code";

export interface StudioJobPanelProps {
	projectId: string;
	job: CrewJob;
	members: readonly CrewMember[];
	mode: "main" | "window";
	shellOn?: boolean;
	overlay?: boolean;
	callMenuOpen?: boolean;
	onCallMenuOpenChange?: (open: boolean) => void;
	onClose: () => void;
	onOpenRoom: (jobId?: string) => void;
	onOpenSession?: (sessionId: string) => void;
}

export function StudioJobPanel({
	projectId,
	job,
	members,
	mode,
	shellOn = shellEnabled(),
	overlay = false,
	callMenuOpen = false,
	onCallMenuOpenChange,
	onClose,
	onOpenRoom,
	onOpenSession,
}: StudioJobPanelProps) {
	const { t } = useTranslation();
	const [tab, setTab] = useState<JobPanelTab>("plan");
	const [inspectorView, setInspectorView] = useState<InspectorView>("summary");
	const [filesSplit, setFilesSplit] = useState(false);
	const [confirmCancel, setConfirmCancel] = useState(false);

	const callMember = useCallCrewMember();
	const cancelJob = useCancelCrewJob();
	const roomMessages = useCrewRoom(job.id).data ?? [];
	const workspaces = useWorkspaceQuery().data ?? [];
	const ownerSession = useMemo(() => {
		if (!job.ownerSessionId) return undefined;
		return workspaces.find((w) => w.id === projectId)?.sessions.find((s) => s.id === job.ownerSessionId);
	}, [job.ownerSessionId, projectId, workspaces]);

	const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
	const open = isOpenJob(job);

	// Standby or unseated members available to call onto the job.
	const callableMembers = useMemo(() => {
		const active = membersOnJob(job, members);
		return members.filter((m) => !active.includes(m));
	}, [job, members]);

	const penHolder = job.pen ? byId.get(job.pen) : undefined;
	const nextWriter = useMemo(() => {
		if (!job.pen) return undefined;
		return job.seats
			.filter((s) => !s.standby && s.memberId !== job.pen)
			.map((s) => byId.get(s.memberId))
			.find((m) => m?.access === "writes");
	}, [job.pen, job.seats, byId]);

	const steps = job.plan?.steps ?? [];
	const doneTasks = job.tasks.filter((tk) => tk.state === "done").length;
	const totalSteps = Math.max(steps.length, job.tasks.length);
	const age = formatTimeTerse(job.createdAt);

	const openSessionLabel = shellOn ? t("studio.openCrewSession") : t("studio.openRoom", "Open the room");
	const cancelLabel = shellOn ? t("studio.session.cancel") : t("studio.job.cancel", "Cancel job");

	return (
		<aside
			aria-label={job.title}
			data-testid="studio-job-panel"
			data-studio-selected-job={job.id}
			className={cn(
				"studio-panel relative flex w-[420px] max-w-full shrink-0 flex-col border-l border-border bg-[var(--shell-surface-raised,var(--card))] [contain:layout_paint_style]",
				overlay && "absolute bottom-0 right-0 top-0 z-20 shadow-2xl",
			)}
		>
			<div className="studio-panel-head flex items-center gap-[11px] border-b border-border px-4 pb-3 pt-3.5">
				<span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[var(--shell-card)] text-[var(--shell-row-text)]">
					<ShellIcons.MessagesSquare size={18} />
				</span>
				<div className="min-w-0 flex-1">
					<div className="studio-panel-title truncate text-subtitle font-semibold text-foreground">{job.title}</div>
					<div className="studio-panel-sub mt-0.5 flex items-center gap-1.5 truncate text-xs font-[450] text-muted-foreground">
						{job.phase === "running" ? (
							<SpinningIcon icon={ShellIcons.LoaderCircle} className="size-icon-xs shrink-0 animate-spin text-[var(--color-status-working)] motion-reduce:animate-none" />
						) : null}
						<span>
							{totalSteps > 0
								? t("studio.job.stepsSummary", {
										done: doneTasks,
										total: totalSteps,
										defaultValue: "{{done}} of {{total}} steps done",
									})
								: job.phase}
						</span>
						<span className="shell-tabular shrink-0">{`· ${age}`}</span>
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

			{/* Job command card: Open crew session, Call a member (menu), Open PR (when exists), Cancel (confirmed). */}
			<div className="studio-cmd-grid grid grid-cols-2 gap-1.5 border-b border-border px-4 py-3" data-testid="studio-job-command-card">
				<button
					type="button"
					onClick={() => onOpenRoom(job.id)}
					className="studio-cmd-btn flex h-8 items-center gap-2 rounded-md bg-[var(--shell-card)] px-2.5 text-control font-medium text-[var(--shell-row-text)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-accent hover:text-foreground"
				>
					<ShellIcons.MessagesSquare size={14} className="shrink-0 text-muted-foreground" />
					<span className="min-w-0 flex-1 truncate text-left">{openSessionLabel}</span>
					<kbd className="studio-cmd-key text-caption text-[var(--shell-faint)]">R</kbd>
				</button>

				{open && callableMembers.length > 0 ? (
					<DropdownMenu open={callMenuOpen} onOpenChange={onCallMenuOpenChange}>
						<DropdownMenuTrigger asChild>
							<button
								type="button"
								data-testid="studio-job-call-member"
								disabled={callMember.isPending}
								className="studio-cmd-btn flex h-8 items-center gap-2 rounded-md bg-[var(--shell-card)] px-2.5 text-control font-medium text-[var(--shell-row-text)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-accent hover:text-foreground disabled:opacity-50"
							>
								<ShellIcons.AtSign size={14} className="shrink-0 text-muted-foreground" />
								<span className="min-w-0 flex-1 truncate text-left">{t("studio.job.callMember", "Call a member")}</span>
								<kbd className="studio-cmd-key text-caption text-[var(--shell-faint)]">C</kbd>
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end">
							{callableMembers.map((m) => (
								<DropdownMenuItem
									key={m.id}
									onSelect={() => callMember.mutate({ jobId: job.id, memberId: m.id })}
									className="flex items-center gap-2"
								>
									<CrewFace member={m} size="xs" />
									<span>{m.name}</span>
								</DropdownMenuItem>
							))}
						</DropdownMenuContent>
					</DropdownMenu>
				) : null}

				{job.prUrl ? (
					<button
						type="button"
						onClick={() => void aoBridge.app.openExternal(job.prUrl!)}
						className="studio-cmd-btn flex h-8 items-center gap-2 rounded-md bg-[var(--shell-card)] px-2.5 text-control font-medium text-[var(--shell-row-text)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-accent hover:text-foreground"
					>
						<ShellIcons.GitPullRequest size={14} className="shrink-0 text-muted-foreground" />
						<span className="min-w-0 flex-1 truncate text-left">{t("studio.job.openPR", "Open PR")}</span>
						<kbd className="studio-cmd-key text-caption text-[var(--shell-faint)]">G</kbd>
					</button>
				) : null}

				{open ? (
					<button
						type="button"
						disabled={cancelJob.isPending}
						data-danger="true"
						onClick={() => setConfirmCancel(true)}
						className="studio-cmd-btn flex h-8 items-center gap-2 rounded-md bg-[var(--shell-card)] px-2.5 text-control font-medium text-destructive shadow-[inset_0_0_0_1px_var(--border)] hover:bg-destructive/15 disabled:opacity-50"
					>
						<ShellIcons.CircleX size={14} className="shrink-0 text-destructive" />
						<span className="min-w-0 flex-1 truncate text-left">{cancelLabel}</span>
					</button>
				) : null}
			</div>

			<div
				role="tablist"
				aria-label={shellOn ? t("studio.session.tabsAria") : t("studio.job.tabsAria", "Job views")}
				className="studio-panel-tabs flex gap-1 border-b border-border px-3 pt-2"
			>
				{(
					[
						["plan", t("studio.job.planTab", "Plan"), <ShellIcons.ListChecks key="ic" size={13} />],
						["room", shellOn ? t("studio.panel.crewSessionTab") : t("studio.panel.roomTab", "Room"), <ShellIcons.MessagesSquare key="ic" size={13} />],
						["code", t("studio.panel.codeTab", "Code"), <ShellIcons.Code key="ic" size={13} />],
					] as const
				).map(([id, label, icon]) => (
					<button
						key={id}
						type="button"
						role="tab"
						aria-selected={tab === id}
						data-testid={`studio-job-tab-${id}`}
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

			{tab === "plan" ? (
				<div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3" data-testid="studio-job-plan">
					{job.tasks.length > 0 ? (
						<div className="flex gap-[3px]">
							{job.tasks.map((tk) => (
								<span
									key={tk.id}
									className={cn(
										"h-1 flex-1 rounded-xs",
										tk.state === "done"
											? "bg-muted-foreground"
											: tk.state === "in_progress"
												? "bg-[var(--color-status-working)]"
												: "bg-[var(--shell-meter-track)]",
									)}
								/>
							))}
						</div>
					) : null}

					<div className="flex flex-col gap-1">
						{(job.tasks.length > 0
							? job.tasks.map((tk) => ({
									id: tk.id,
									title: tk.title,
									owner: tk.assigneeId ? byId.get(tk.assigneeId) : undefined,
									state: tk.state,
								}))
							: steps.map((step, idx) => {
									const ownerId = stepAssignee(job, step);
									return {
										id: `step-${idx}`,
										title: step,
										owner: ownerId ? byId.get(ownerId) : undefined,
										state: "pending" as const,
									};
								})
						).map((row) => (
							<div key={row.id} className="flex min-h-[30px] items-center gap-2.5 text-control">
								{row.owner ? <CrewFace member={row.owner} size="xs" /> : null}
								<span
									className={cn(
										"min-w-0 flex-1 truncate",
										row.state === "done" ? "text-[var(--shell-faint)] line-through" : "text-[var(--shell-row-text)]",
									)}
								>
									{row.title}
								</span>
								{row.state === "in_progress" ? (
									<SpinningIcon icon={ShellIcons.LoaderCircle} className="size-3 shrink-0 animate-spin text-[var(--color-status-working)] motion-reduce:animate-none" />
								) : row.state === "done" ? (
									<ShellIcons.Check size={12} className="shrink-0 text-muted-foreground" />
								) : (
									<span className="size-[7px] shrink-0 rounded-full border-[1.3px] border-[var(--shell-faint)]" />
								)}
							</div>
						))}
					</div>

					{penHolder ? (
						<div className="mt-1 flex flex-col gap-1">
							<span className="text-xs text-muted-foreground">
								{shellOn ? t("studio.session.editing") : t("studio.job.pen", "Pen")}
							</span>
							<div className="flex h-[30px] items-center gap-2.5 text-control">
								<CrewFace member={penHolder} size="xs" />
								<span className="flex-1 text-[var(--shell-row-text)]">{penHolder.name}</span>
								{nextWriter ? (
									<span className="text-xs text-[var(--shell-faint)]">
										{t("studio.job.nextWriter", { name: nextWriter.name, defaultValue: "{{name}} next" })}
									</span>
								) : null}
							</div>
						</div>
					) : null}

					<div className="mt-1 flex flex-col gap-1">
						<span className="text-xs text-muted-foreground">{t("crew.panel.branch", "Branch")}</span>
						<div className="flex h-[30px] items-center gap-2 text-xs">
							<ShellIcons.GitBranch size={13} className="shrink-0 text-[var(--shell-faint)]" />
							<span className="min-w-0 flex-1 truncate font-mono text-[var(--shell-row-text)]">{job.branch}</span>
						</div>
					</div>
				</div>
			) : null}

			{tab === "room" ? (
				<div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3" data-testid="studio-job-room">
					{roomMessages.length === 0 ? (
						<p className="text-control text-[var(--shell-faint)]">
							{shellOn ? t("studio.panel.noCrewMessages") : t("crew.room.none", "No room messages yet.")}
						</p>
					) : (
						roomMessages.map((msg) => {
							const author = msg.author.kind === "member" ? byId.get(msg.author.memberId) : undefined;
							return (
								<div key={msg.id} className="flex flex-col gap-1">
									<div className="flex items-center gap-1.5 text-xs text-muted-foreground">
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
						})
					)}
				</div>
			) : null}

			{tab === "code" ? (
				<div className="flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="studio-job-code">
					{ownerSession ? (
						<SessionInspector
							session={ownerSession}
							view={inspectorView}
							onViewChange={(next) => {
								if (mode === "window" && next === "browser") {
									onOpenSession?.(ownerSession.id);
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
						<div className="flex flex-col gap-2 px-4 py-3 text-control text-[var(--shell-faint)]">
							<div className="flex items-center gap-1.5 font-mono text-xs text-[var(--shell-row-text)]">
								<ShellIcons.GitBranch size={12} className="text-[var(--shell-faint)]" />
								<span>{job.branch}</span>
							</div>
							<p>
								{shellOn
									? t("studio.panel.codeNoCrewSession")
									: t("studio.panel.codeNoSession", "Diffs, files, and checks appear here once the member's session runs on the job checkout.")}
							</p>
						</div>
					)}
				</div>
			) : null}

			<ConfirmDialog
				open={confirmCancel}
				onOpenChange={setConfirmCancel}
				title={t("studio.job.cancelConfirmTitle", { title: job.title, defaultValue: "Cancel {{title}}?" })}
				description={
					shellOn
						? t("studio.session.cancelConfirmBody")
						: t("studio.job.cancelConfirmBody", "Stops the crew on this job and releases the pen.")
				}
				confirmLabel={cancelLabel}
				destructive
				onConfirm={() => {
					setConfirmCancel(false);
					cancelJob.mutate({ jobId: job.id }, { onSuccess: onClose });
				}}
			/>
		</aside>
	);
}
