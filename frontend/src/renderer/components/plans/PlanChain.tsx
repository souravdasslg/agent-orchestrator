// Fork addition (Plans). Vertical step chain with status markers, connectors,
// crew owner faces & handoff lines, New/dropped badges, and selection state.

import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { formatClockHHMM, formatStepDuration } from "../../lib/plans/plans-duration";
import type { PlanHandoff, PlanTimedStep } from "../../lib/plans/plans-types";
import { CrewFace } from "../crew/CrewFace";
import { PlanDoneCircle, PlanPenIcon, PlanSpinner } from "./PlanGlyphs";

export interface PlanChainProps {
	steps: PlanTimedStep[];
	handoffs?: PlanHandoff[];
	selectedIndex?: number | null;
	onSelectStep?: (step: PlanTimedStep) => void;
	nowMs: number;
	compact?: boolean;
}

export function PlanChain({
	steps,
	handoffs,
	selectedIndex,
	onSelectStep,
	nowMs,
	compact = false,
}: PlanChainProps) {
	const { t } = useTranslation();

	const handoffAfter = new Map<number, PlanHandoff>();
	for (const h of handoffs ?? []) {
		handoffAfter.set(h.afterStepIndex, h);
	}

	return (
		<div className="plans-chain" data-compact={compact ? "true" : undefined} data-testid="plan-chain">
			{steps.map((step, idx) => {
				const isLast = idx === steps.length - 1;
				const isSelected = selectedIndex === step.index;
				const duration = formatStepDuration(step.startedAt, step.endedAt, nowMs);
				const timeDisplay =
					step.status === "in_progress" && duration
						? t("plans.step.now", { duration })
						: step.status === "completed"
							? duration
							: "";
				const handoff = !compact ? handoffAfter.get(step.index) : undefined;
				const connKind =
					step.status === "in_progress"
						? "current"
						: step.status === "completed"
							? "done"
							: "pending";

				return (
					<Fragment key={`${step.index}-${step.text}`}>
						<button
							type="button"
							className="plans-node"
							data-testid={`plan-step-${step.index}`}
							data-status={step.status}
							data-selected={isSelected ? "true" : undefined}
							onClick={() => onSelectStep?.(step)}
						>
							{!compact ? <span className="plans-node-no">{step.index}</span> : null}
							<span className="plans-node-mk">
								{step.status === "completed" ? (
									<PlanDoneCircle />
								) : step.status === "in_progress" ? (
									<PlanSpinner size={18} strokeWidth={2} />
								) : (
									<span className="plans-pending-ring" aria-hidden="true" />
								)}
							</span>
							{step.owner ? (
								<span className="inline-flex shrink-0 overflow-hidden rounded-full" aria-hidden="true">
									<CrewFace member={{ look: step.owner.look ?? "violet.conductor" }} size="sm" />
								</span>
							) : null}
							<span className={step.dropped ? "plans-node-tx plans-node-dropped" : "plans-node-tx"}>
								<span>{step.text}</span>
								{step.isNew ? <span className="plans-tag-new">{t("plans.step.newTag")}</span> : null}
								{step.penHolder && step.owner ? (
									<span className="plans-node-sub block">
										<PlanPenIcon size={12} />
										<span>
											{step.nextOwner
												? t("plans.step.penHoldsNext", { owner: step.owner.name, next: step.nextOwner.name })
												: t("plans.step.penHolds", { owner: step.owner.name })}
										</span>
									</span>
								) : null}
								{step.standbyNote && step.owner ? (
									<span className="plans-node-sub-faint">
										{t("plans.step.standbyReviewer", { name: step.owner.name })}
									</span>
								) : null}
							</span>
							<span className="plans-node-tm">{timeDisplay}</span>
						</button>

						{!isLast ? (
							<div
								className="plans-conn"
								data-kind={connKind}
								data-handoff={handoff ? "true" : undefined}
							>
								{handoff ? (
									<span className="plans-conn-label" data-testid="plan-handoff-label">
										<span className="inline-flex shrink-0 overflow-hidden rounded-full" style={{ width: 14, height: 14 }}>
											<CrewFace member={{ look: handoff.from.look ?? "violet.conductor" }} size="xs" />
										</span>
										<span>
											{t("plans.step.handoff", {
												from: handoff.from.name,
												to: handoff.to.name,
												time: formatClockHHMM(handoff.at),
											})}
										</span>
									</span>
								) : null}
							</div>
						) : null}
					</Fragment>
				);
			})}
		</div>
	);
}
