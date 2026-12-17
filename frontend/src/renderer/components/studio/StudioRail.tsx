// Fork addition (Crew). The Studio workspace left rail (260px resizable, folding
// to a 48px icon strip below 1280px): Needs you, Conversations (each open job's
// room + members with state marks), Idle, and hover-to-locate on the floor.

import { memo } from "react";
import { useTranslation } from "react-i18next";
import { isOpenJob } from "../../lib/crew/crew-jobs";
import { formatTimeTerse } from "../../lib/format-time";
import { shellEnabled } from "../../lib/shell/shell-flag";
import type { StudioSelection } from "../../lib/studio/studio-selection";
import { cn } from "../../lib/utils";
import type { CrewJob, CrewMember } from "../../types/crew";
import { SpinningIcon } from "../app-icons";
import { CrewFace } from "../crew/CrewFace";
import { ShellIcons } from "../shell/shell-icons";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

export interface StudioNeedsYouItem {
	id: string;
	kind: "plan" | "question" | "session";
	jobId?: string;
	memberId?: string;
	sessionId?: string;
	title: string;
	timestamp: string;
}

export interface StudioRailProps {
	jobs: readonly CrewJob[];
	members: readonly CrewMember[];
	needsYou: readonly StudioNeedsYouItem[];
	selection: StudioSelection | null;
	narrow: boolean;
	width: number;
	shellOn?: boolean;
	onSelect: (selection: StudioSelection) => void;
	onSelectNeedsYou: (item: StudioNeedsYouItem) => void;
	onLocate: (memberId: string | null) => void;
}

export const StudioRail = memo(function StudioRail({
	jobs,
	members,
	needsYou,
	selection,
	narrow,
	width,
	shellOn = shellEnabled(),
	onSelect,
	onSelectNeedsYou,
	onLocate,
}: StudioRailProps) {
	const { t } = useTranslation();
	const byId = new Map(members.map((m) => [m.id, m]));
	const openJobs = jobs.filter(isOpenJob);
	const seatedMemberIds = new Set(
		openJobs.flatMap((j) => j.seats.filter((s) => !s.standby).map((s) => s.memberId)),
	);
	const idleMembers = members.filter((m) => !seatedMemberIds.has(m.id));
	const waitingMemberIds = new Set(needsYou.filter((n) => n.kind === "question" && n.memberId).map((n) => n.memberId!));
	const railAria = shellOn ? t("studio.rail.ariaCrewSessions") : t("studio.rail.aria", "Studio conversations");

	if (narrow) {
		const primaryJob = openJobs[0];
		return (
			<aside
				aria-label={railAria}
				data-testid="studio-narrow-strip"
				className="studio-rail flex w-[48px] shrink-0 flex-col items-center gap-1 border-r border-border bg-sidebar pt-2.5 [contain:layout_paint_style]"
			>
				{primaryJob ? (
					<Tooltip>
						<TooltipTrigger asChild>
							<button
								type="button"
								aria-label={primaryJob.title}
								data-active={selection?.kind === "job" && selection.jobId === primaryJob.id ? "true" : undefined}
								onClick={() => onSelect({ kind: "job", jobId: primaryJob.id })}
								className={cn(
									"studio-rail-row relative grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-[var(--color-interactive-hover)] hover:text-foreground",
									selection?.kind === "job" && selection.jobId === primaryJob.id && "bg-[var(--color-interactive-active)] text-foreground",
								)}
							>
								<ShellIcons.MessagesSquare size={16} />
								<span className="absolute right-1 top-1 size-[7px] rounded-full bg-[var(--color-status-working)] shadow-[0_0_0_2px_var(--sidebar)]" />
							</button>
						</TooltipTrigger>
						<TooltipContent side="right">{primaryJob.title}</TooltipContent>
					</Tooltip>
				) : null}

				{members.map((member) => {
					const seat = openJobs.flatMap((j) => j.seats.map((s) => ({ job: j, seat: s }))).find((x) => x.seat.memberId === member.id);
					const active = selection?.kind === "member" && selection.memberId === member.id;
					const waiting = waitingMemberIds.has(member.id) || seat?.seat.state === "waiting";
					const working = seat?.seat.state === "working";
					return (
						<Tooltip key={member.id}>
							<TooltipTrigger asChild>
								<button
									type="button"
									aria-label={member.name}
									data-active={active ? "true" : undefined}
									onClick={() => onSelect({ kind: "member", memberId: member.id, jobId: seat?.job.id })}
									onMouseEnter={() => onLocate(member.id)}
									onMouseLeave={() => onLocate(null)}
									className={cn(
										"studio-rail-row relative grid size-8 place-items-center rounded-md hover:bg-[var(--color-interactive-hover)]",
										active && "bg-[var(--color-interactive-active)]",
									)}
								>
									<CrewFace member={member} size="sm" />
									{waiting ? (
										<span className="absolute right-1 top-1 size-[7px] rounded-full bg-[var(--color-status-in-review)] shadow-[0_0_0_2px_var(--sidebar)]" />
									) : working ? (
										<span className="absolute right-1 top-1 size-[7px] rounded-full bg-[var(--color-status-working)] shadow-[0_0_0_2px_var(--sidebar)]" />
									) : null}
								</button>
							</TooltipTrigger>
							<TooltipContent side="right">{member.name}</TooltipContent>
						</Tooltip>
					);
				})}
			</aside>
		);
	}

	return (
		<aside
			aria-label={railAria}
			data-testid="studio-rail"
			style={{ width }}
			className="studio-rail flex shrink-0 flex-col overflow-y-auto border-r border-border bg-sidebar py-2.5 [contain:layout_paint_style]"
		>
			{needsYou.length > 0 ? (
				<div className="mb-3" data-testid="studio-rail-needs-you">
					<div className="studio-rail-heading mx-3.5 mb-1 flex h-6 items-center justify-between text-xs text-muted-foreground">
						<span>{t("shell.home.needsYou", "Needs you")}</span>
						<span className="shell-tabular font-semibold text-[var(--color-status-in-review)]">{needsYou.length}</span>
					</div>
					{needsYou.map((item) => {
						const member = item.memberId ? byId.get(item.memberId) : undefined;
						const active =
							(item.kind === "question" && Boolean(item.memberId) && selection?.kind === "member" && selection.memberId === item.memberId) ||
							(item.kind === "plan" && Boolean(item.jobId) && selection?.kind === "job" && selection.jobId === item.jobId);
						return (
							<button
								key={item.id}
								type="button"
								data-active={active ? "true" : undefined}
								onClick={() => onSelectNeedsYou(item)}
								onMouseEnter={() => {
									if (item.memberId) onLocate(item.memberId);
								}}
								onMouseLeave={() => onLocate(null)}
								className={cn(
									"studio-rail-row mx-1.5 flex h-8 w-[calc(100%-12px)] items-center gap-[9px] rounded-md px-2 text-left text-control text-[var(--shell-row-text)] hover:bg-[var(--color-interactive-hover)]",
									active && "bg-[var(--color-interactive-active)] text-foreground",
								)}
							>
								{member ? <CrewFace member={member} size="xs" /> : null}
								<span className="min-w-0 flex-1 truncate">{item.title}</span>
								<span className="shell-tabular shrink-0 text-xs text-[var(--shell-faint)]">
									{item.timestamp ? formatTimeTerse(item.timestamp) : ""}
								</span>
							</button>
						);
					})}
				</div>
			) : null}

			<div className="studio-rail-heading mx-3.5 mb-1 flex h-6 items-center justify-between text-xs text-muted-foreground">
				<span>{shellOn ? t("studio.rail.crewSessions") : t("studio.rail.conversations", "Conversations")}</span>
			</div>

			{openJobs.length === 0 ? (
				<p className="px-3.5 py-1.5 text-xs text-[var(--shell-faint)]">
					{shellOn ? t("studio.rail.noCrewSessions") : t("studio.rail.noOpenJobs", "No open jobs right now.")}
				</p>
			) : (
				openJobs.map((job) => {
					const jobActive = selection?.kind === "job" && selection.jobId === job.id;
					const jobSeats = job.seats.filter((s) => !s.standby);
					return (
						<div key={job.id} className="mb-1">
							<button
								type="button"
								data-studio-rail-job={job.id}
								data-active={jobActive ? "true" : undefined}
								onClick={() => onSelect({ kind: "job", jobId: job.id })}
								className={cn(
									"studio-rail-row mx-1.5 flex h-8 w-[calc(100%-12px)] items-center gap-[9px] rounded-md px-2 text-left text-control font-medium text-foreground hover:bg-[var(--color-interactive-hover)]",
									jobActive && "bg-[var(--color-interactive-active)]",
								)}
							>
								<ShellIcons.MessagesSquare size={15} className="shrink-0 text-muted-foreground" />
								<span className="min-w-0 flex-1 truncate">{job.title}</span>
								<span className="shrink-0 text-xs text-[var(--shell-faint)]">
									{job.phase === "planning"
										? t("studio.planning", "Planning")
										: job.phase === "awaiting_approval"
											? t("studio.planReady", "Plan ready")
											: ""}
								</span>
							</button>

							{jobSeats.map((seat) => {
								const member = byId.get(seat.memberId);
								if (!member) return null;
								const memberActive =
									selection?.kind === "member" &&
									selection.memberId === member.id &&
									(!selection.jobId || selection.jobId === job.id);
								const holdsPen = job.pen === member.id;
								const waiting = seat.state === "waiting" || seat.waiting?.kind === "input" || waitingMemberIds.has(member.id);
								return (
									<button
										key={`${job.id}-${member.id}`}
										type="button"
										data-studio-rail-member={member.id}
										data-active={memberActive ? "true" : undefined}
										onClick={() => onSelect({ kind: "member", memberId: member.id, jobId: job.id })}
										onMouseEnter={() => onLocate(member.id)}
										onMouseLeave={() => onLocate(null)}
										className={cn(
											"studio-rail-row mx-1.5 flex h-[30px] w-[calc(100%-12px)] items-center gap-[9px] rounded-md pl-[26px] pr-2 text-left text-control text-[var(--shell-row-text)] hover:bg-[var(--color-interactive-hover)]",
											memberActive && "bg-[var(--color-interactive-active)] text-foreground",
										)}
									>
										<CrewFace member={member} size="xs" />
										<span className="min-w-0 flex-1 truncate">{member.name}</span>
										{waiting ? (
											<span className="text-control font-bold leading-none text-[var(--color-status-in-review)]">?</span>
										) : holdsPen ? (
											<ShellIcons.Pencil size={12} className="studio-pen-icon shrink-0 text-[var(--color-status-working)]" />
										) : seat.state === "working" ? (
											<SpinningIcon icon={ShellIcons.LoaderCircle} className="size-icon-xs shrink-0 will-change-transform animate-spin text-[var(--color-status-working)] motion-reduce:animate-none" />
										) : seat.state === "done" ? (
											<span className="text-xs text-[var(--shell-faint)]">{t("crew.panel.tasksDone", "Done")}</span>
										) : null}
									</button>
								);
							})}
						</div>
					);
				})
			)}

			{idleMembers.length > 0 ? (
				<div className="mt-3">
					<div className="studio-rail-heading mx-3.5 mb-1 flex h-6 items-center justify-between text-xs text-muted-foreground">
						<span>{t("studio.rail.idle", "Idle")}</span>
						<span className="shell-tabular text-[var(--shell-faint)]">{idleMembers.length}</span>
					</div>
					{idleMembers.map((member) => {
						const active = selection?.kind === "member" && selection.memberId === member.id;
						const standbyJob = openJobs.find((j) => j.seats.some((s) => s.memberId === member.id && s.standby));
						return (
							<button
								key={member.id}
								type="button"
								data-studio-rail-member={member.id}
								data-active={active ? "true" : undefined}
								onClick={() => onSelect({ kind: "member", memberId: member.id, jobId: standbyJob?.id })}
								onMouseEnter={() => onLocate(member.id)}
								onMouseLeave={() => onLocate(null)}
								className={cn(
									"studio-rail-row mx-1.5 flex h-8 w-[calc(100%-12px)] items-center gap-[9px] rounded-md px-2 text-left text-control text-muted-foreground hover:bg-[var(--color-interactive-hover)]",
									active && "bg-[var(--color-interactive-active)] text-foreground",
								)}
							>
								<CrewFace member={member} size="xs" />
								<span className="min-w-0 flex-1 truncate">{member.name}</span>
								{standbyJob ? (
									<span className="shrink-0 text-xs text-[var(--shell-faint)]">{t("studio.calledLast", "Called last")}</span>
								) : null}
							</button>
						);
					})}
				</div>
			) : null}
		</aside>
	);
});
