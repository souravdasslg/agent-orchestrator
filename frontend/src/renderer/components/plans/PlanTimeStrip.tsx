// Fork addition (Plans). Proportional per-step duration strip + start/elapsed axis.

import { useTranslation } from "react-i18next";
import { formatClockHHMM, formatPlanDurationMs, stepDurationSeconds } from "../../lib/plans/plans-duration";
import type { PlanTimedStep } from "../../lib/plans/plans-types";

export interface PlanTimeStripProps {
	steps: PlanTimedStep[];
	startedAt?: string | null;
	nowMs: number;
	compact?: boolean;
}

export function PlanTimeStrip({ steps, startedAt, nowMs, compact = false }: PlanTimeStripProps) {
	const { t } = useTranslation();
	const activeSteps = steps.filter((s) => !s.dropped);
	if (activeSteps.length === 0) return null;

	const weights = activeSteps.map((s) => {
		if (s.status === "pending") return 60;
		const sec = stepDurationSeconds(s.startedAt, s.endedAt, nowMs);
		return Math.max(30, sec);
	});
	const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
	const totalElapsedMs = activeSteps.reduce((acc, s) => {
		if (s.status === "pending") return acc;
		return acc + stepDurationSeconds(s.startedAt, s.endedAt, nowMs) * 1000;
	}, 0);

	const startLabel = formatClockHHMM(startedAt ?? activeSteps[0]?.startedAt);

	return (
		<div data-testid="plan-time-strip">
			<div className="plans-strip" data-compact={compact ? "true" : undefined}>
				{activeSteps.map((step, idx) => {
					const weight = weights[idx];
					const share = weight / totalWeight;
					const sec = stepDurationSeconds(step.startedAt, step.endedAt, nowMs);
					const showLabel = !compact && step.status !== "pending" && share >= 0.14 && sec > 0;
					return (
						<div
							key={`${step.index}-${step.text}`}
							className="plans-strip-seg"
							data-status={step.status}
							style={{ flex: weight }}
						>
							{showLabel ? (
								<span className="plans-strip-label">
									{step.index} · {formatPlanDurationMs(sec * 1000)}
								</span>
							) : null}
						</div>
					);
				})}
			</div>
			{!compact ? (
				<div className="plans-axis">
					<span>{startLabel ? t("plans.strip.startedAt", { time: startLabel }) : ""}</span>
					<span>{totalElapsedMs > 0 ? t("plans.strip.soFar", { duration: formatPlanDurationMs(totalElapsedMs) }) : ""}</span>
				</div>
			) : null}
		</div>
	);
}
