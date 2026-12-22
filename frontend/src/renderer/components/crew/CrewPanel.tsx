// Fork addition (Crew). The Crew tab in a crew session's Details panel:
// Members (clickable to open each member's chat), Editing status with Hand over,
// grouped Tasks (Doing / To do / Done), and the shared checkout branch.
import { InspectorSection } from "@aoagents/product-ui";
import type { TFunction } from "i18next";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, GitBranch, MessageSquare, Pause, Pencil, Users } from "@/components/app-icons";
import { formatTimeTerse } from "../../lib/format-time";
import { type CrewRunState, crewRunState, isSeatWorking, membersOnJob, nextEditorMemberId } from "../../lib/crew/crew-jobs";
import { formatCrewSeatModel } from "../../lib/crew/crew-model-label";
import { shellEnabled } from "../../lib/shell/shell-flag";
import { cn } from "../../lib/utils";
import type { CrewJob, CrewMember, CrewSeat, CrewSeatState, CrewTask, CrewTaskState } from "../../types/crew";
import type { WorkspaceSession } from "../../types/workspace";
import { AgentAvatar } from "../AgentAvatar";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { CrewFace } from "./CrewFace";
import { CrewStateGlyph } from "./CrewStateGlyph";
import "./crew-session.css";

const TASK_GLYPH: Record<CrewTaskState, CrewSeatState> = { pending: "idle", in_progress: "working", done: "done" };

function taskGlyph(job: Pick<CrewJob, "phase" | "pausedAt">, state: CrewTaskState): CrewSeatState | "paused" {
	if (state !== "in_progress") return TASK_GLYPH[state];
	const run = crewRunState(job, false);
	return run === "active" ? "working" : run === "closed" ? "idle" : "paused";
}

function seatGlyph(seat: CrewSeat, run: CrewRunState): CrewSeatState | "paused" {
	if (run === "stillRunning") return "working";
	return run === "paused" && (seat.state === "idle" || seat.state === "working") ? "paused" : seat.state;
}

export interface CrewEditingSummary {
	active: boolean;
	editor?: CrewMember;
	next?: CrewMember;
	label: string;
}

/** Formats the active editor and next queued writer for the Crew panel's Editing bar. */
export function deriveCrewEditingSummary(
	job: Pick<CrewJob, "phase" | "pausedAt" | "pen" | "seats">,
	members: readonly CrewMember[],
	t: TFunction,
	membersById?: ReadonlyMap<string, CrewMember>,
	editorWorking = job.seats.some((seat) => seat.memberId === job.pen && seat.state === "working"),
): CrewEditingSummary {
	if (job.phase === "awaiting_approval" || job.phase === "planning") {
		return { active: false, label: t("crew.wait.start") };
	}
	const byId = membersById ?? new Map(members.map((member) => [member.id, member]));
	const editor = job.pen ? byId.get(job.pen) : undefined;
	if (!editor) {
		return { active: false, label: t("crew.session.editingNone") };
	}
	const run = crewRunState(job, editorWorking);
	if (run === "closed") {
		return { active: false, label: t("crew.session.editingNone") };
	}
	if (run === "paused") {
		return { active: false, editor, label: t("crew.session.editingPaused", { editor: editor.name }) };
	}
	const nextId = nextEditorMemberId(job);
	const next = nextId ? byId.get(nextId) : undefined;
	if (next && next.id !== editor.id) {
		return {
			active: true,
			editor,
			next,
			label: t("crew.session.editingWithNext", { editor: editor.name, next: next.name }),
		};
	}
	return {
		active: true,
		editor,
		label: t("crew.session.editingAlone", { editor: editor.name }),
	};
}

export function normalizeCrewDoing(doing: string | undefined, t: TFunction, shellOn: boolean): string | undefined {
	if (!doing) return undefined;
	if (shellOn && doing.trim() === "Watching the room") {
		return t("crew.session.watching");
	}
	return doing;
}

export function formatCrewSeatSubline(
	seat: CrewSeat,
	editing: boolean,
	byId: Map<string, CrewMember>,
	t: TFunction,
	shellOn: boolean,
	run: CrewRunState = "active",
): string | undefined {
	let base = normalizeCrewDoing(seat.doing, t, shellOn);
	if (seat.waiting) {
		switch (seat.waiting.kind) {
			case "approval":
				base = shellOn ? t("crew.session.waitApproval") : t("crew.wait.approval");
				break;
			case "input":
				base = shellOn ? t("crew.session.waitInput") : t("crew.wait.input");
				break;
			case "pen": {
				const holder = seat.waiting.afterMemberId ? byId.get(seat.waiting.afterMemberId)?.name ?? seat.waiting.afterMemberId : "";
				base = t("crew.wait.pen", { name: holder });
				break;
			}
			case "standby":
				base = shellOn ? t("crew.sidebar.calledLast") : t("crew.wait.standby");
				break;
			case "start":
				base = t("crew.wait.start");
				break;
		}
	} else if (shellOn && seat.standby) {
		base = t("crew.sidebar.calledLast");
	} else if (seat.state === "failed") {
		base = base || t("crew.session.stopped", "Stopped");
	} else if (seat.state === "idle" && !base && seat.lastActivityAt) {
		const idleAge = formatTimeTerse(seat.lastActivityAt);
		if (idleAge) base = t("crew.session.idleAge", { age: idleAge, defaultValue: "Idle · {{age}}" });
	} else if (shellOn && seat.state === "done") {
		base = base ? t("crew.session.doneWithNote", { note: base }) : t("crew.state.done");
	}
	if (run === "stillRunning") return [t("crew.state.stillRunning"), base].filter(Boolean).join(" · ");
	if (run === "paused" && !seat.waiting && !seat.standby && (seat.state === "idle" || seat.state === "working")) {
		return t("crew.state.paused");
	}
	return editing && run === "active" ? [t("crew.panel.editing"), base].filter(Boolean).join(" · ") : base;
}

export function CrewPanel({
	job,
	members,
	projectName,
	selectedMemberId,
	onSelectMember,
	onOpenCrewPage,
	onHandoff,
	handoffPending = false,
	onResumeSeat,
	resumingSessionIds,
	sessionsById,
	teamChat,
	teamChatCount = 0,
}: {
	job: CrewJob;
	members: readonly CrewMember[];
	projectName?: string;
	selectedMemberId?: string;
	onSelectMember?: (memberId: string) => void;
	onOpenCrewPage?: () => void;
	onHandoff?: (toMemberId: string) => void;
	handoffPending?: boolean;
	onResumeSeat?: (sessionId: string) => void;
	resumingSessionIds?: ReadonlySet<string>;
	sessionsById?: ReadonlyMap<string, WorkspaceSession>;
	teamChat?: ReactNode;
	teamChatCount?: number;
}) {
	const { t } = useTranslation();
	const shellOn = shellEnabled();
	const [panelTab, setPanelTab] = useState<"crew" | "team">("crew");
	const byId = new Map(members.map((member) => [member.id, member]));
	const seats = job.seats.flatMap((seat) => {
		const member = byId.get(seat.memberId);
		if (!member) return [];
		const live = seat.sessionId ? sessionsById?.get(seat.sessionId) : undefined;
		return [{ seat, member, run: crewRunState(job, isSeatWorking(seat, live)) }];
	});
	const onJob = membersOnJob(job, members).length;
	const doingTasks: CrewTask[] = [];
	const todoTasks: CrewTask[] = [];
	const doneTasksList: CrewTask[] = [];
	for (const task of job.tasks) {
		if (task.state === "in_progress") doingTasks.push(task);
		else if (task.state === "pending") todoTasks.push(task);
		else doneTasksList.push(task);
	}
	const groupedTasks: Array<{ key: CrewTaskState; label: string; items: CrewTask[] }> = (
		[
			{ key: "in_progress" as const, label: t("crew.panel.tasksDoing", "Doing"), items: doingTasks },
			{ key: "pending" as const, label: t("crew.panel.tasksTodo", "To do"), items: todoTasks },
			{ key: "done" as const, label: t("crew.panel.tasksDone", "Done"), items: doneTasksList },
		]
	).filter((g) => g.items.length > 0);

	if (shellOn) {
		const editingSummary = deriveCrewEditingSummary(
			job,
			members,
			t,
			byId,
			seats.some(({ member, run }) => member.id === job.pen && (run === "active" || run === "stillRunning")),
		);
		const doneTasks = doneTasksList.length;
		const handoffTargets =
			job.phase === "running" && onHandoff
				? seats
						.filter(({ member }) => member.access === "writes" && member.id !== job.pen)
						.map(({ member }) => member)
				: [];

		return (
			<div className="flex h-full min-h-0 flex-col" data-testid="crew-panel">
				{teamChat ? (
					<div
						className="flex shrink-0 items-center gap-1 border-b border-border px-3 py-2"
						role="tablist"
						aria-label={t("crew.panel.sectionsAria", "Crew panel view")}
					>
						<Button
							type="button"
							size="sm"
							variant={panelTab === "crew" ? "primary" : "secondary"}
							role="tab"
							aria-selected={panelTab === "crew"}
							data-testid="crew-panel-tab-crew"
							onClick={() => setPanelTab("crew")}
						>
							<Users className="size-icon-xs" aria-hidden="true" />
							<span>{t("crew.panel.title")}</span>
						</Button>
						<Button
							type="button"
							size="sm"
							variant={panelTab === "team" ? "primary" : "secondary"}
							role="tab"
							aria-selected={panelTab === "team"}
							data-testid="crew-panel-tab-team-chat"
							onClick={() => setPanelTab("team")}
						>
							<MessageSquare className="size-icon-xs" aria-hidden="true" />
							<span>{t("crew.teamChat.tab", "Team chat")}</span>
							{teamChatCount > 0 ? (
								<span className="font-mono text-caption tabular-nums">{teamChatCount}</span>
							) : null}
						</Button>
					</div>
				) : null}
				{teamChat && panelTab === "team" ? (
					<div className="min-h-0 flex-1 overflow-hidden">{teamChat}</div>
				) : (
			<div className="bhq-crew-panel min-h-0 flex-1 overflow-y-auto">
				<section aria-label={t("crew.session.members")}>
					<div className="bhq-crew-section-head">
						<span>
							{t("crew.session.members")}
							<span className="bhq-crew-section-count">{seats.length}</span>
						</span>
						{onOpenCrewPage ? (
							<button
								type="button"
								className="bhq-crew-tab-link"
								data-testid="crew-panel-open-crew-tab"
								aria-label={t("crew.session.openCrewTabAria", { project: projectName ?? job.projectId })}
								onClick={onOpenCrewPage}
							>
								<span>{projectName ?? job.projectId}</span>
								<ChevronRight className="size-icon-xs" aria-hidden="true" />
								<span>{t("shell.project.tabCrew")}</span>
							</button>
						) : null}
					</div>
					<ul className="m-0 flex list-none flex-col p-0">
						{seats.map(({ seat, member, run }) => {
							const editing = job.pen === member.id && (run === "active" || run === "stillRunning");
							const selected = selectedMemberId === member.id;
							const doing = formatCrewSeatSubline(seat, editing, byId, t, true, run);
							const modelInfo = formatCrewSeatModel(seat, member, t);
							const resumeSessionId = seat.state === "failed" && onResumeSeat ? seat.sessionId : undefined;
							return (
								<li key={member.id} className="flex items-center gap-1">
									<button
										type="button"
										className="bhq-crew-member-row min-w-0 flex-1"
										data-crew-seat={member.id}
										data-crew-editing={editing || undefined}
										data-selected={selected ? "true" : undefined}
										aria-current={selected ? "true" : undefined}
										aria-label={t("crew.session.openMemberChat", { name: member.name })}
										onClick={() => onSelectMember?.(member.id)}
									>
										<CrewFace member={member} size="md" />
										<div className="min-w-0 flex-1">
											<p
												className={cn(
													"truncate text-control font-medium leading-snug",
													seat.standby ? "text-muted-foreground" : "text-foreground",
												)}
											>
												{member.name}
											</p>
											{doing ? (
												<p className="bhq-crew-member-sub truncate">
													{editing ? <Pencil className="size-icon-xs shrink-0" aria-hidden="true" /> : null}
													<span className="truncate">{doing}</span>
												</p>
											) : null}
											<p
												className="flex items-center gap-1 truncate text-caption text-passive"
												data-testid={`crew-seat-model-${member.id}`}
												title={modelInfo.label}
											>
												{modelInfo.harness ? (
													<AgentAvatar
														provider={modelInfo.harness as WorkspaceSession["provider"]}
														className="size-icon-xs shrink-0"
														decorative
													/>
												) : null}
												<span className="truncate">{modelInfo.label}</span>
											</p>
										</div>
										<CrewStateGlyph state={seatGlyph(seat, run)} />
										<ChevronRight className="size-icon-sm shrink-0 text-passive" aria-hidden="true" />
									</button>
									{resumeSessionId ? (
										<Button
											type="button"
											size="sm"
											variant="secondary"
											data-testid={`crew-seat-resume-${member.id}`}
											disabled={resumingSessionIds?.has(resumeSessionId)}
											onClick={() => onResumeSeat?.(resumeSessionId)}
										>
											{t("chat.usageLimit.resume", "Resume")}
										</Button>
									) : null}
								</li>
							);
						})}
					</ul>
				</section>

				<section aria-label={t("crew.panel.editing")} data-testid="crew-editing-section">
					<div className="bhq-crew-section-head">
						<span>{t("crew.panel.editing")}</span>
					</div>
					<div
						className="bhq-crew-editing-bar"
						data-active={editingSummary.active ? "true" : "false"}
						data-testid="crew-editing-bar"
					>
						{job.pausedAt && editingSummary.editor && !editingSummary.active ? (
							<Pause className="size-icon-xs shrink-0" aria-hidden="true" />
						) : (
							<Pencil className="size-icon-xs shrink-0" aria-hidden="true" />
						)}
						{editingSummary.editor ? <CrewFace member={editingSummary.editor} size="xs" /> : null}
						<span className="min-w-0 flex-1 truncate">{editingSummary.label}</span>
						{handoffTargets.length > 0 && onHandoff ? (
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<Button
										type="button"
										size="sm"
										variant="secondary"
										disabled={handoffPending}
										data-testid="crew-handoff-trigger"
									>
										{t("crew.session.handOver")}
									</Button>
								</DropdownMenuTrigger>
								<DropdownMenuContent align="end" side="bottom">
									{handoffTargets.map((target) => (
										<DropdownMenuItem
											key={target.id}
											data-testid={`crew-handoff-to-${target.id}`}
											onSelect={() => onHandoff(target.id)}
										>
											<CrewFace member={target} size="xs" />
											<span>{t("crew.session.handOverTo", { name: target.name })}</span>
										</DropdownMenuItem>
									))}
								</DropdownMenuContent>
							</DropdownMenu>
						) : null}
					</div>
				</section>

				<section aria-label={t("crew.panel.tasks")} data-testid="crew-tasks-section">
					<div className="bhq-crew-section-head">
						<span>{t("crew.panel.tasks")}</span>
						{job.tasks.length > 0 ? (
							<span className="bhq-crew-section-count" data-testid="crew-tasks-progress">
								{t("crew.session.tasksOfTotal", { done: doneTasks, total: job.tasks.length })}
							</span>
						) : null}
					</div>
					{job.tasks.length === 0 ? (
						<div>
							<div className="bhq-crew-task-tally">
								<span>
									{t("crew.panel.tasksTodo")} <strong>0</strong>
								</span>
								<span>
									{t("crew.panel.tasksDoing")} <strong>0</strong>
								</span>
								<span>
									{t("crew.panel.tasksDone")} <strong>0</strong>
								</span>
							</div>
							<p className="mt-2 text-xs text-muted-foreground">{t("crew.panel.tasksLater")}</p>
						</div>
					) : (
						<div className="flex flex-col gap-1">
							{groupedTasks.map((group) => (
								<div key={group.key}>
									<p className="bhq-crew-task-group-head" data-group={group.key}>
										{group.label} {group.items.length}
									</p>
									<ul className="m-0 flex list-none flex-col p-0">
										{group.items.map((task) => {
											const owner = task.assigneeId ? byId.get(task.assigneeId) : undefined;
											return (
												<li
													key={task.id}
													className="flex min-h-[28px] items-center gap-2 py-1"
													data-crew-task={task.state}
												>
													<CrewStateGlyph state={taskGlyph(job, task.state)} />
													<span
														className={cn(
															"min-w-0 flex-1 truncate text-control",
															task.state === "done"
																? "text-passive line-through"
																: task.state === "in_progress"
																	? "text-foreground"
																	: "text-muted-foreground",
														)}
													>
														{task.title}
													</span>
													{owner ? <CrewFace member={owner} size="xs" /> : null}
												</li>
											);
										})}
									</ul>
								</div>
							))}
						</div>
					)}
				</section>

				{job.branch ? (
					<section aria-label={t("crew.panel.branch")}>
						<div className="bhq-crew-section-head">
							<span>{t("crew.panel.branch")}</span>
						</div>
						<p className="bhq-crew-branch-plate" data-testid="crew-panel-branch">
							<GitBranch aria-hidden="true" className="size-icon-xs shrink-0 text-muted-foreground" />
							<span className="truncate">{job.branch}</span>
						</p>
					</section>
				) : null}
			</div>
				)}
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-2 px-1.5 pt-1" data-testid="crew-panel">
			{onOpenCrewPage ? (
				<div className="flex justify-end px-1.5 pt-0.5">
					<button
						type="button"
						onClick={onOpenCrewPage}
						className="text-xs text-[var(--shell-faint,var(--color-text-passive))] hover:text-foreground"
					>
						{t("crew.panel.crewPage", "Crew page")}
					</button>
				</div>
			) : null}
			<InspectorSection title={t("crew.panel.title")} meta={t("crew.panel.onJob", { n: onJob })} surface={false}>
				<ul className="flex flex-col divide-y divide-border">
					{seats.map(({ seat, member, run }) => {
						const editing = job.pen === member.id && (run === "active" || run === "stillRunning");
						const selected = selectedMemberId === member.id;
						const doing = formatCrewSeatSubline(seat, editing, byId, t, false, run);
						return (
							<li
								key={member.id}
								className={cn(
									"flex min-h-[44px] items-center gap-2.5 px-1 py-1.5",
									seat.standby && "opacity-55",
									selected && "rounded-md bg-[var(--color-interactive-active)]",
								)}
								data-crew-seat={member.id}
								data-crew-editing={editing || undefined}
								data-selected={selected ? "true" : undefined}
							>
								<CrewFace member={member} size="sm" />
								<div className="min-w-0 flex-1">
									<p className="truncate text-control font-medium leading-snug text-foreground">{member.name}</p>
									{doing ? (
										<p className="flex items-center gap-1 truncate text-xs leading-snug text-muted-foreground">
											{editing ? <Pencil className="size-icon-xs shrink-0 text-[var(--color-status-in-review)]" aria-hidden="true" /> : null}
											<span className="truncate">{doing}</span>
										</p>
									) : null}
								</div>
								<CrewStateGlyph state={seatGlyph(seat, run)} />
							</li>
						);
					})}
				</ul>
			</InspectorSection>
			<InspectorSection title={t("crew.panel.tasks")} surface={false}>
				{job.tasks.length === 0 ? <p className="px-1 py-1 text-xs text-passive">{t("crew.panel.tasksLater")}</p> : (
					<div className="flex flex-col gap-2">
						{groupedTasks.map((group) => (
							<div key={group.key}>
								<p className="px-1 pb-0.5 text-xs text-[var(--shell-faint,var(--color-text-passive))]">{group.label}</p>
								<ul className="flex flex-col divide-y divide-border">
									{group.items.map((task) => {
										const owner = task.assigneeId ? byId.get(task.assigneeId) : undefined;
										return (
											<li key={task.id} className="flex min-h-[30px] items-center gap-2.5 px-1 py-1" data-crew-task={task.state}>
												<CrewStateGlyph state={taskGlyph(job, task.state)} />
												<span className={cn("min-w-0 flex-1 truncate text-control", task.state === "done" ? "text-[var(--shell-faint,var(--color-text-passive))] line-through" : "text-[var(--shell-row-text,var(--foreground))]")}>{task.title}</span>
												{owner ? <CrewFace member={owner} size="xs" /> : null}
											</li>
										);
									})}
								</ul>
							</div>
						))}
					</div>
				)}
			</InspectorSection>
			<InspectorSection title={t("crew.panel.branch")} surface={false}>
				<p className="flex items-center gap-1.5 px-1 py-1 font-mono text-xs text-muted-foreground">
					<GitBranch aria-hidden="true" className="size-icon-xs shrink-0" />
					<span className="truncate">{job.branch}</span>
				</p>
			</InspectorSection>
		</div>
	);
}
