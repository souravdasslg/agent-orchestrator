// Fork addition (Plans): a whole plan in words: what is done, where the work is now, and what comes next.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check } from "../app-icons";
import type { BoardStep, PlanAsk } from "../../lib/plans/plan-board";
import type { PlanStepStatus } from "../../lib/plans/plans-types";
import { Pressable } from "../ui/pressable";
import { LiveStepDuration, PlanFace } from "./PlanGlyphs";
import "./plan-board.css";

const TWO_COLUMNS_FROM = 9;
const MOST_DONE = 40;

export function PlanStrip({ states, live }: { states: readonly PlanStepStatus[]; live: boolean }) {
	return (
		<div className="pb-strip" data-live={live} aria-hidden="true">
			{states.map((status, i) => (
				<i key={i} data-status={status} />
			))}
		</div>
	);
}

export function PlanSteps({
	steps,
	live,
	ask,
	proposal,
}: {
	steps: readonly BoardStep[];
	/** An agent is working on it right now. */
	live: boolean;
	ask?: PlanAsk;
	/** The plan as the agent wrote it, for one that has no steps yet. */
	proposal?: string;
}) {
	const { t } = useTranslation();
	const [known] = useState(() => new Map(steps.map((step) => [step.key, step.status])));
	const [openKey, setOpenKey] = useState<string | null>(null);
	const [allDone, setAllDone] = useState(false);

	const done = steps.filter((s) => s.status === "completed");
	const now = steps.filter((s) => s.status === "in_progress");
	const next = steps.filter((s) => s.status === "pending");
	const approving = ask === "approve";
	const hidden = allDone ? 0 : Math.max(0, done.length - MOST_DONE);
	const finished = done.length > 0 && now.length === 0 && next.length === 0;
	const stopped = !live && !ask && now.length > 0;

	const status = (step: BoardStep) => {
		if (ask === "answer") return t("plans.board.waitingAnswer");
		if (step.failed) return t("plans.board.checkFailed");
		if (!live) return null;
		return step.startedAt ? (
			<LiveStepDuration startedAt={step.startedAt} format={(duration) => t("plans.board.workingFor", { duration })} />
		) : (
			t("plans.board.working")
		);
	};
	const idle = finished
		? t("plans.board.finished")
		: live
			? t("plans.board.noStepMarked")
			: done.length > 0
				? t("plans.board.notWorking")
				: t("plans.board.notStarted");

	return (
		<div className="pb-zones" data-long={done.length >= TWO_COLUMNS_FROM} data-live={live} data-ask={ask} data-testid="plan-steps">
			<section>
				<h4>{t("plans.board.done")}</h4>
				{hidden > 0 ? (
					<Pressable className="pb-more" onClick={() => setAllDone(true)}>
						{t("plans.board.showEarlier", { count: hidden })}
					</Pressable>
				) : null}
				{done.length > 0 ? (
					<ol className="pb-done">
						{done.slice(hidden).map((step) => (
							<li key={step.key} data-fresh={known.get(step.key) !== "completed"}>
								<Pressable
									className="pb-done-step"
									data-open={openKey === step.key}
									aria-expanded={openKey === step.key}
									onClick={() => setOpenKey(openKey === step.key ? null : step.key)}
								>
									<Check className="size-icon-xs" aria-hidden="true" />
									<span>{step.text}</span>
								</Pressable>
							</li>
						))}
					</ol>
				) : (
					<p className="pb-none">{t("plans.board.nothingYet")}</p>
				)}
			</section>

			<section className="pb-now">
				<h4>{stopped ? t("plans.board.stoppedAt") : t("plans.board.now")}</h4>
				{approving ? (
					<div className="pb-card">
						<p>{t("plans.board.readAndSayYes")}</p>
						<small>{t("plans.board.waitingYes")}</small>
					</div>
				) : now.length > 0 ? (
					now.map((step) => {
						const line = status(step);
						return (
							<div key={step.key} className="pb-card" data-enter={known.get(step.key) !== "in_progress"} data-testid="plan-now">
								<p>{step.text}</p>
								{line || step.owner ? (
									<small>
										{step.owner ? (
											<>
												<PlanFace look={step.owner.look} size="xs" className="pb-face" />
												<span>{step.owner.name}</span>
											</>
										) : null}
										{line}
									</small>
								) : null}
							</div>
						);
					})
				) : ask === "answer" ? (
					<div className="pb-card">
						<p>{t("plans.board.waitingAnswer")}</p>
					</div>
				) : (
					<p className="pb-none">{idle}</p>
				)}
			</section>

			<section>
				<h4>{t("plans.board.next")}</h4>
				{next.length > 0 ? (
					<ol className="pb-next">
						{next.map((step) => (
							<li key={step.key}>{step.text}</li>
						))}
					</ol>
				) : proposal ? (
					<p className="pb-proposal">{proposal}</p>
				) : (
					<p className="pb-none">{finished || steps.length === 0 ? "" : t("plans.board.nothingAfter")}</p>
				)}
			</section>
		</div>
	);
}
