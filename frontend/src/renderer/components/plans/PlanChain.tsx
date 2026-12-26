// Fork addition (Plans). Vertical step chain with status markers, connectors,
// crew owner faces & handoff lines, New/dropped badges, and selection state.

import { Fragment, memo, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { formatClock } from "../../lib/plans/plans-duration";
import type { PlanHandoff, PlanTimedStep } from "../../lib/plans/plans-types";
import { LiveStepDuration, PlanFace, PlanPenIcon, PlanStepMark } from "./PlanGlyphs";

export interface PlanChainProps {
	steps: PlanTimedStep[];
	handoffs?: PlanHandoff[];
	selectedIndex?: number | null;
	onSelectStep?: (step: PlanTimedStep) => void;
	/** When the plan's clocks stopped, if they did. */
	stoppedAt?: string;
	compact?: boolean;
}

export const PlanChain = memo(function PlanChain({
	steps,
	handoffs,
	selectedIndex,
	onSelectStep,
	stoppedAt,
	compact = false,
}: PlanChainProps) {
	const { t } = useTranslation();
	const nowMs = stoppedAt ? Date.parse(stoppedAt) : undefined;

	const handoffAfter = useMemo(() => {
		const map = new Map<number, PlanHandoff>();
		for (const h of handoffs ?? []) {
			map.set(h.afterStepIndex, h);
		}
		return map;
	}, [handoffs]);

	return (
		<div className="plans-chain" data-compact={compact ? "true" : undefined} data-testid="plan-chain">
			{steps.map((step, idx) => {
				const isLast = idx === steps.length - 1;
				const isSelected = selectedIndex === step.index;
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
							data-standby={step.standbyNote ? "true" : undefined}
							onClick={() => onSelectStep?.(step)}
						>
							{!compact ? <span className="plans-node-no">{step.index}</span> : null}
							<span className="plans-node-mk">
								<PlanStepMark status={step.status} paused={Boolean(stoppedAt)} />
							</span>
							{step.owner ? <PlanFace look={step.owner.look} size="sm" /> : null}
							<span className={step.dropped ? "plans-node-tx plans-node-dropped" : "plans-node-tx"}>
								<span>{step.text}</span>
								{step.isNew ? <span className="plans-tag-new">{t("plans.step.newTag")}</span> : null}
								{step.penHolder && step.owner ? (
									<span className="plans-node-sub">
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
							<span className="plans-node-tm">
								{step.status === "in_progress" ? (
									<LiveStepDuration
										startedAt={step.startedAt}
										endedAt={step.endedAt}
										nowMs={nowMs}
										format={(d) => t("plans.step.now", { duration: d })}
									/>
								) : step.status === "completed" ? (
									<LiveStepDuration startedAt={step.startedAt} endedAt={step.endedAt} nowMs={nowMs} />
								) : null}
							</span>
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
											<PlanFace look={handoff.from.look} size="xs" />
										</span>
										<span>
											{t("plans.step.handoff", {
												from: handoff.from.name,
												to: handoff.to.name,
												time: formatClock(handoff.at),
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
});
