// Fork addition (Plans): every piece of work once, with its whole plan, in the order the user needs it: what waits for them, what is being worked on, where the rest stopped.
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "../app-icons";
import type { PlansNavTarget } from "../../../shared/plans-window";
import { useApproveCrewPlan, useCrewJobPausedAt } from "../../hooks/useCrew";
import { usePlan } from "../../hooks/usePlans";
import { formatTimeCompact, useClockNowMs } from "../../lib/format-time";
import { boardSteps, type PlanBoardGroups, type PlanWork, readFoldedPlans, saveFoldedPlans } from "../../lib/plans/plan-board";
import type { PlanSummary } from "../../lib/plans/plans-types";
import { Button } from "../ui/button";
import { Pressable } from "../ui/pressable";
import { PlanBar } from "./PlanBar";
import { planDisplayTitle } from "./PlanGlyphs";
import { PlanSteps, PlanStrip } from "./PlanSteps";
import "./plan-board.css";

const FIRST_STOPPED = 8;

interface BoardActions {
	onOpenPlan: (planId: string) => void;
	onOpenTarget?: (target: PlansNavTarget) => void;
}

function MemberPlan({ plan }: { plan: PlanSummary }) {
	const [open, setOpen] = useState(false);
	const live = plan.state === "running";
	const detail = usePlan(plan.id, { enabled: open || live, source: "all" }).data;
	const steps = boardSteps(detail);
	return (
		<>
			<PlanBar
				plan={plan}
				startedAt={steps.find((s) => s.status === "in_progress")?.startedAt}
				expanded={open}
				onToggle={() => setOpen((v) => !v)}
			/>
			{open && detail ? (
				<div className="pb-member-steps">
					<PlanSteps steps={steps} live={live} />
				</div>
			) : null}
		</>
	);
}

function WorkActions({ work, onOpenPlan, onOpenTarget }: { work: PlanWork } & BoardActions) {
	const { t } = useTranslation();
	const approve = useApproveCrewPlan();
	const { plan, ask } = work;
	const { projectId, jobId, sessionId } = plan;
	const go =
		projectId && onOpenTarget
			? plan.source === "crew" && jobId
				? { label: t("plans.action.openRoom"), testId: "plans-open-room", open: () => onOpenTarget({ kind: "room", projectId, jobId }) }
				: sessionId
					? { label: t("plans.action.openSession"), testId: "plans-open-session", open: () => onOpenTarget({ kind: "session", projectId, sessionId }) }
					: null
			: null;

	if (ask === "check" || (ask === "approve" && plan.structured)) {
		return (
			<Button type="button" variant="primary" size="sm" data-testid={ask === "check" ? "plans-see-check" : "plans-read-approve"} onClick={() => onOpenPlan(plan.id)}>
				{ask === "check" ? t("plans.board.seeCheck") : t("plans.board.readAndApprove")}
			</Button>
		);
	}
	if (ask === "approve" && plan.source === "crew" && jobId) {
		return (
			<>
				{go ? (
					<Button type="button" variant="secondary" size="sm" data-testid="plans-change-plan" onClick={go.open}>
						{t("plans.action.changePlan")}
					</Button>
				) : null}
				<Button type="button" variant="primary" size="sm" data-testid="plans-approve-plan" disabled={approve.isPending} onClick={() => approve.mutate(jobId)}>
					{t("plans.action.approvePlan")}
				</Button>
			</>
		);
	}
	return go ? (
		<Button type="button" variant={ask ? "primary" : "secondary"} size="sm" data-testid={go.testId} onClick={go.open}>
			{go.label}
		</Button>
	) : null;
}

function useWorkWhen({ plan, ask }: PlanWork): string {
	const { t } = useTranslation();
	const now = useClockNowMs(true, 60_000);
	const pausedAt = useCrewJobPausedAt(plan);
	const ago = (iso?: string | null) => formatTimeCompact(iso, { now });
	if (ask) return t("plans.board.when.asked", { when: ago(plan.updatedAt) });
	if (plan.state === "finished") return t("plans.board.when.finished", { when: ago(plan.updatedAt) });
	if (plan.state === "running") return plan.startedAt ? t("plans.board.when.started", { when: ago(plan.startedAt) }) : "";
	if (pausedAt) return t("plans.board.when.paused", { when: ago(pausedAt) });
	if (!plan.lastActiveAt) return t("plans.board.when.changed", { when: ago(plan.updatedAt) });
	return t("plans.board.when.stopped", { when: ago(plan.lastActiveAt) });
}

function Work({ work, folded, onFold, ...actions }: { work: PlanWork; folded: boolean; onFold: () => void } & BoardActions) {
	const { t } = useTranslation();
	const { plan, members, ask } = work;
	const detail = usePlan(plan.id, { enabled: !folded, source: "all" }).data;
	const when = useWorkWhen(work);
	const steps = boardSteps(detail);
	const live = plan.state === "running" && !ask;
	const where =
		plan.source === "claude_plan" ? t("plans.list.planFile") : plan.source === "claude_tasks" ? t("plans.list.taskList") : plan.projectName;
	const crew = plan.source === "crew";

	return (
		<article className="pb-work" data-testid={`plan-work-${plan.id}`} data-state={plan.state}>
			<header className="pb-work-head">
				<Pressable
					className="pb-fold"
					aria-expanded={!folded}
					aria-label={folded ? t("plans.board.unfold", { title: plan.title }) : t("plans.board.fold", { title: plan.title })}
					data-testid={`plan-fold-${plan.id}`}
					onClick={onFold}
				>
					<ChevronRight className="size-icon-sm" aria-hidden="true" />
				</Pressable>
				<h3>
					<Pressable data-testid={`plan-row-${plan.id}`} title={t("plans.board.openFull")} onClick={() => actions.onOpenPlan(plan.id)}>
						{planDisplayTitle(plan, t)}
					</Pressable>
				</h3>
				<p>{[where, plan.readError ? t("plans.list.couldNotRead") : when].filter(Boolean).join(" · ")}</p>
				<div className="pb-actions">
					<WorkActions work={work} {...actions} />
				</div>
			</header>
			{folded ? (
				<PlanBar plan={plan} ask={ask} onToggle={onFold} expanded={false} />
			) : (
				<>
					<div className="pb-progress">
						{crew ? <b>{plan.state === "waiting" ? t("plans.board.proposedPlan") : t("plans.board.approvedPlan")}</b> : null}
						<span>{t("plans.meta.doneOfTotal", { done: plan.done, total: plan.total })}</span>
						<PlanStrip states={plan.stepStates ?? []} live={live} />
					</div>
					{detail ? <PlanSteps steps={steps} live={live} ask={ask} proposal={detail.proposalText} /> : <div className="pb-loading" />}
				</>
			)}
			{members.length > 0 && !folded ? (
				<section className="pb-members">
					<h4>{t("plans.board.whoIsOnIt")}</h4>
					{members.map((member) => (
						<MemberPlan key={member.id} plan={member} />
					))}
				</section>
			) : null}
		</article>
	);
}

function Group({ id, title, count, children }: { id: string; title: string; count: number; children: ReactNode }) {
	return (
		<section className="pb-group" data-testid={`plans-group-${id}`}>
			<h2>
				{title} <span>{count}</span>
			</h2>
			{children}
		</section>
	);
}

/** One quiet line at the bottom that opens a short list. */
function Tail({ id, label, children }: { id: string; label: string; children: ReactNode }) {
	const [open, setOpen] = useState(false);
	return (
		<section className="pb-tail" data-testid={`plans-group-${id}`}>
			<Pressable aria-expanded={open} data-testid={`plans-show-${id}`} onClick={() => setOpen((v) => !v)}>
				<ChevronRight className="size-icon-xs" aria-hidden="true" />
				{label}
			</Pressable>
			{open ? <div>{children}</div> : null}
		</section>
	);
}

export function PlanBoard({
	groups,
	loading,
	showOlder,
	onToggleOlder,
	...actions
}: {
	groups: PlanBoardGroups;
	loading: boolean;
	showOlder: boolean;
	onToggleOlder: () => void;
} & BoardActions) {
	const { t } = useTranslation();
	const [folded, setFolded] = useState(readFoldedPlans);
	const [allStopped, setAllStopped] = useState(false);
	const { needs, working, finished, files, older } = groups;
	const stopped = allStopped ? groups.stopped : groups.stopped.slice(0, FIRST_STOPPED);
	const moreStopped = groups.stopped.length - stopped.length;

	const toggle = (id: string) => {
		const next = new Set(folded);
		if (!next.delete(id)) next.add(id);
		setFolded(next);
		saveFoldedPlans(next);
	};
	const show = (work: PlanWork) => (
		<Work key={work.plan.id} work={work} folded={folded.has(work.plan.id)} onFold={() => toggle(work.plan.id)} {...actions} />
	);
	const line = (work: PlanWork) => (
		<div key={work.plan.id} className="pb-line">
			<Pressable data-testid={`plan-row-${work.plan.id}`} onClick={() => actions.onOpenPlan(work.plan.id)}>
				{planDisplayTitle(work.plan, t)}
			</Pressable>
			<PlanBar plan={work.plan} />
		</div>
	);

	return (
		<div className="pb-root" data-testid="plans-board">
			{needs.length + working.length + groups.stopped.length === 0 && !loading ? <p className="pb-empty">{t("plans.list.empty")}</p> : null}
			{needs.length > 0 ? (
				<Group id="waiting" title={t("plans.board.group.needs")} count={needs.length}>
					{needs.map(show)}
				</Group>
			) : null}
			{working.length > 0 ? (
				<Group id="running" title={t("plans.board.group.working")} count={working.length}>
					{working.map(show)}
				</Group>
			) : null}
			{stopped.length > 0 ? (
				<Group id="stopped" title={t("plans.board.group.stopped")} count={groups.stopped.length}>
					{stopped.map(show)}
					{moreStopped > 0 ? (
						<Pressable className="pb-more" onClick={() => setAllStopped(true)}>
							{t("plans.board.showMore", { count: moreStopped })}
						</Pressable>
					) : null}
				</Group>
			) : null}
			{finished.length > 0 ? (
				<Tail id="finished" label={t("plans.board.group.finished", { count: finished.length })}>
					{finished.map(line)}
				</Tail>
			) : null}
			{files.length > 0 ? (
				<Tail id="files" label={t("plans.board.group.files", { count: files.length })}>
					{files.map((plan) => (
						<div key={plan.id} className="pb-line">
							<Pressable data-testid={`plan-row-${plan.id}`} onClick={() => actions.onOpenPlan(plan.id)}>
								{planDisplayTitle(plan, t)}
							</Pressable>
						</div>
					))}
				</Tail>
			) : null}
			<section className="pb-tail">
				<Pressable aria-expanded={showOlder} data-testid="plans-show-older" onClick={onToggleOlder}>
					<ChevronRight className="size-icon-xs" aria-hidden="true" />
					{showOlder ? t("plans.list.hideOlder") : t("plans.list.showOlder")}
				</Pressable>
				{showOlder ? <div>{older.map(line)}</div> : null}
			</section>
		</div>
	);
}
