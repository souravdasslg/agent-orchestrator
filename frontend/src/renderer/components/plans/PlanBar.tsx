// Fork addition (Plans): a plan as one row of blocks. The step it is on is opened up, so it can be read.
import { useTranslation } from "react-i18next";
import { currentStepIndex, type PlanAsk } from "../../lib/plans/plan-board";
import type { PlanSummary } from "../../lib/plans/plans-types";
import { cn } from "../../lib/utils";
import { Pressable } from "../ui/pressable";
import { LiveStepDuration, PlanFace } from "./PlanGlyphs";
import "./plan-board.css";

export function PlanBar({
	plan,
	ask,
	startedAt,
	expanded,
	onToggle,
}: {
	plan: PlanSummary;
	ask?: PlanAsk;
	/** When the step it is on began, if known. */
	startedAt?: string | null;
	expanded?: boolean;
	onToggle?: () => void;
}) {
	const { t } = useTranslation();
	const states = plan.stepStates ?? [];
	const live = plan.state === "running" && !ask;
	const at = plan.state === "finished" ? -1 : currentStepIndex(states);
	const text = ask === "approve" ? t("plans.board.readAndSayYes") : (plan.current || plan.next || "");
	const started = states.some((s) => s !== "pending");
	const name = plan.member?.name ?? plan.title;
	const label = live ? (
		startedAt ? <LiveStepDuration startedAt={startedAt} /> : t("plans.board.working")
	) : ask === "answer" ? (
		t("plans.board.waitingAnswer")
	) : ask ? null : started ? (
		t("plans.board.stoppedHere")
	) : (
		t("plans.board.notStarted")
	);

	const bar = (
		<span className="pb-bar" data-live={live} data-ask={ask} data-idle={!started && !ask} data-finished={plan.state === "finished"}>
			{states.map((status, i) =>
				i === at ? (
					<span key={i} className="pb-seg-open">
						<b>{text}</b>
						{label ? <em>{label}</em> : null}
					</span>
				) : (
					<i key={i} data-status={status} />
				),
			)}
		</span>
	);

	return (
		<div className={cn("pb-row", plan.member && "pb-row-member")} data-finished={plan.state === "finished"} data-testid={`plan-bar-${plan.id}`}>
			{plan.member ? (
				<span className="pb-who">
					<PlanFace look={plan.member.look} size="sm" className="pb-face" />
					<span>{plan.member.name}</span>
				</span>
			) : null}
			{onToggle ? (
				<Pressable
					className="pb-bar-button"
					aria-expanded={expanded}
					aria-label={t(plan.state === "finished" || !text ? "plans.board.barDone" : "plans.board.barNow", { name, done: plan.done, total: plan.total, step: text })}
					onClick={onToggle}
				>
					{bar}
				</Pressable>
			) : (
				bar
			)}
			<span className="pb-count">
				{plan.done}/{plan.total}
			</span>
		</div>
	);
}
