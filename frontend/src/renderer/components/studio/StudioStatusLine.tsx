// Fork addition (Crew). The Studio's first line: what the crew session is
// doing, in one sentence, and the one thing to do about it.
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { ListChecks, MessageSquare, Pause, Play, Plus, RotateCw } from "@/components/app-icons";
import { captainOf, membersById } from "../../lib/crew/crew-jobs";
import { type CrewNextStep, crewNextStep, type CrewRunFacts } from "../../lib/crew/crew-next-step";
import type { CrewJob, CrewMember } from "../../types/crew";
import { deriveCrewEditingSummary, normalizeCrewDoing } from "../crew/CrewPanel";
import { Button } from "../ui/button";

export interface StudioStatusActions {
	onStart: () => void;
	onReviewPlan: () => void;
	onAnswer: (memberId: string) => void;
	onResume: () => void;
	onRestart: (sessionIds: readonly string[]) => void;
	onPause: () => void;
}

type Tone = "attention" | "working" | "quiet";

interface Status {
	tone: Tone;
	lead: string;
	rest?: string;
	action?: { label: string; icon: typeof Play; onAction: () => void; quiet?: boolean };
}

function stepsDone(job: CrewJob, t: TFunction): string | undefined {
	return job.tasks.length > 0 ? t("studio.job.stepsSummary", { done: job.tasks.filter((task) => task.state === "done").length, total: job.tasks.length }) : undefined;
}

function statusOf(step: CrewNextStep, job: CrewJob, facts: CrewRunFacts, members: readonly CrewMember[], shellOn: boolean, actions: StudioStatusActions, t: TFunction): Status {
	const byId = membersById(members);
	const nameOf = (id: string) => byId.get(id)?.name ?? id;
	const pause = { label: t("crew.room.pause"), icon: Pause, onAction: actions.onPause, quiet: true };
	const join = (...parts: Array<string | undefined>) => parts.filter(Boolean).join(" · ") || undefined;
	switch (step) {
		case "approve":
			return { tone: "attention", lead: t("studio.status.planReady"), rest: t("crew.plan.noCode"), action: { label: t("shell.needsYou.reviewPlan"), icon: ListChecks, onAction: actions.onReviewPlan } };
		case "answer": {
			const [asker] = facts.asking;
			const question = job.seats.find((seat) => seat.memberId === asker)?.doing;
			return { tone: "attention", lead: t("studio.status.needsAnswer", { name: nameOf(asker) }), rest: normalizeCrewDoing(question, t, shellOn), action: { label: t("shell.needsYou.answer"), icon: MessageSquare, onAction: () => actions.onAnswer(asker) } };
		}
		case "budget":
			return {
				tone: "attention",
				lead: t("studio.status.stopped"),
				rest: t("crew.room.budgetPaused", { used: facts.budget?.used ?? 0, limit: facts.budget?.limit ?? 0 }),
				action: { label: t("crew.room.addBudgetAndResume"), icon: Play, onAction: actions.onResume },
			};
		case "resume":
			return { tone: "attention", lead: t("studio.status.paused"), rest: t("studio.status.onlyReplies"), action: { label: t("crew.room.resume"), icon: Play, onAction: actions.onResume } };
		case "restart":
			return {
				tone: "attention",
				lead: t("studio.status.stopped"),
				rest: t("crew.room.stoppedSeats", { count: facts.stoppedSessionIds.length }),
				action: { label: t("crew.room.resumeCrew"), icon: RotateCw, onAction: () => actions.onRestart(facts.stoppedSessionIds) },
			};
		case "continue": {
			const left = job.tasks.filter((task) => task.state !== "done").length;
			return {
				tone: "attention",
				lead: t("studio.status.stopped"),
				rest: join(job.pen ? t("crew.session.penHeld", { editor: nameOf(job.pen) }) : undefined, left > 0 ? t("studio.status.stepsLeft", { count: left }) : undefined),
				action: { label: t("crew.room.continueCrew"), icon: Play, onAction: actions.onResume },
			};
		}
		case "planning":
			return { tone: "working", lead: t("studio.status.planning", { name: captainOf(members)?.name ?? t("crew.panel.title") }), action: pause };
		case "working": {
			const editing = deriveCrewEditingSummary(job, byId, t, facts.working.some(({ editing: active }) => active));
			return { tone: "working", lead: t("studio.status.working", { count: facts.working.length }), rest: join(editing.editor ? editing.label : undefined, stepsDone(job, t)), action: pause };
		}
		case "closed":
			return {
				tone: "quiet",
				lead: job.phase === "cancelled" ? t("studio.status.cancelled") : t("studio.status.finished"),
				rest: stepsDone(job, t),
				action: { label: shellOn ? t("studio.startCrewSession") : t("studio.startJob"), icon: Plus, onAction: actions.onStart, quiet: shellOn },
			};
	}
}

export function StudioStatusLine({ job, facts, members, shellOn, busy, actions }: {
	job: CrewJob | undefined;
	facts: CrewRunFacts | undefined;
	members: readonly CrewMember[];
	shellOn: boolean;
	/** An action is on its way: its button waits. */
	busy: boolean;
	actions: StudioStatusActions;
}) {
	const { t } = useTranslation();
	const step = job && facts ? crewNextStep(job, facts) : undefined;
	const { tone, lead, rest, action }: Status = job && facts && step
		? statusOf(step, job, facts, members, shellOn, actions, t)
		: { tone: "quiet", lead: t("studio.noCrewSession"), action: { label: shellOn ? t("studio.startCrewSession") : t("studio.startJob"), icon: Plus, onAction: actions.onStart, quiet: shellOn } };
	return (
		<div className="studio-status flex min-w-0 items-center gap-2 text-control" data-testid="studio-status" data-step={step ?? "none"}>
			<span className="studio-status-light" data-tone={tone} aria-hidden="true" />
			<p role="status" className="flex min-w-0 items-baseline gap-2">
				<strong className="max-w-full shrink-0 truncate font-semibold text-foreground">{lead}</strong>
				{rest ? <span className="studio-status-rest min-w-0 truncate text-muted-foreground" title={rest}>{rest}</span> : null}
			</p>
			{action ? (
				<Button type="button" size="sm" className="shrink-0" variant={action.quiet ? "secondary" : "primary"} disabled={busy} data-testid="studio-status-action" onClick={action.onAction}>
					<action.icon className="size-icon-sm" aria-hidden="true" />
					<span>{action.label}</span>
				</Button>
			) : null}
		</div>
	);
}
