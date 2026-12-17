// Fork addition (Crew). The Crew tab in a crew room's side panel: who is on the
// job and what each is doing (the one holding the pen is "Editing"), the shared
// task list, and the job's one branch in the checkout the crew shares.
import { InspectorSection } from "@aoagents/product-ui";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { GitBranch, Pencil } from "@/components/app-icons";
import { membersOnJob } from "../../lib/crew/crew-jobs";
import { cn } from "../../lib/utils";
import type { CrewJob, CrewMember, CrewSeat, CrewSeatState, CrewTask, CrewTaskState } from "../../types/crew";
import { CrewFace } from "./CrewFace";
import { CrewStateGlyph } from "./CrewStateGlyph";

const TASK_GLYPH: Record<CrewTaskState, CrewSeatState> = { pending: "idle", in_progress: "working", done: "done" };

function seatSubline(
	seat: CrewSeat,
	editing: boolean,
	byId: Map<string, CrewMember>,
	t: TFunction,
): string | undefined {
	let base = seat.doing;
	if (seat.waiting) {
		switch (seat.waiting.kind) {
			case "approval":
				base = t("crew.wait.approval");
				break;
			case "input":
				base = t("crew.wait.input");
				break;
			case "pen": {
				const holder = seat.waiting.afterMemberId ? byId.get(seat.waiting.afterMemberId)?.name ?? seat.waiting.afterMemberId : "";
				base = t("crew.wait.pen", { name: holder });
				break;
			}
			case "standby":
				base = t("crew.wait.standby");
				break;
			case "start":
				base = t("crew.wait.start");
				break;
		}
	}
	return editing ? [t("crew.panel.editing"), base].filter(Boolean).join(" · ") : base;
}

export function CrewPanel({
	job,
	members,
	selectedMemberId,
	onOpenCrewPage,
}: {
	job: CrewJob;
	members: readonly CrewMember[];
	selectedMemberId?: string;
	onOpenCrewPage?: () => void;
}) {
	const { t } = useTranslation();
	const byId = new Map(members.map((member) => [member.id, member]));
	const seats = job.seats.flatMap((seat) => {
		const member = byId.get(seat.memberId);
		return member ? [{ seat, member }] : [];
	});
	const onJob = membersOnJob(job, members).length;
	const groupedTasks: Array<{ key: CrewTaskState; label: string; items: CrewTask[] }> = (
		[
			{ key: "in_progress" as const, label: t("crew.panel.tasksDoing", "Doing"), items: job.tasks.filter((tk) => tk.state === "in_progress") },
			{ key: "pending" as const, label: t("crew.panel.tasksTodo", "To do"), items: job.tasks.filter((tk) => tk.state === "pending") },
			{ key: "done" as const, label: t("crew.panel.tasksDone", "Done"), items: job.tasks.filter((tk) => tk.state === "done") },
		]
	).filter((g) => g.items.length > 0);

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
					{seats.map(({ seat, member }) => {
						const editing = job.pen === member.id;
						const selected = selectedMemberId === member.id;
						const doing = seatSubline(seat, editing, byId, t);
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
								<CrewStateGlyph state={seat.state} />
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
												<CrewStateGlyph state={TASK_GLYPH[task.state]} />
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
