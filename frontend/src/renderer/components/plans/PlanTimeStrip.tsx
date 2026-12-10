// Fork addition (Plans). Proportional per-step duration strip + start/elapsed axis.
// Parses step timestamps once with useMemo and ticks on the 1s clock ONLY while a
// step is actively in progress.

import { memo, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useClockNowMs } from "../../lib/format-time";
import { formatClockHHMM, formatPlanDurationMs } from "../../lib/plans/plans-duration";
import type { PlanTimedStep } from "../../lib/plans/plans-types";

export interface PlanTimeStripProps {
	steps: PlanTimedStep[];
	startedAt?: string | null;
	nowMs?: number;
	compact?: boolean;
}

export const PlanTimeStrip = memo(function PlanTimeStrip({
	steps,
	startedAt,
	nowMs,
	compact = false,
}: PlanTimeStripProps) {
	const { t } = useTranslation();

	const parsed = useMemo(() => {
		const active = steps
			.filter((s) => !s.dropped)
			.map((step) => ({
				step,
				startMs: step.startedAt ? Date.parse(step.startedAt) : Number.NaN,
				endMs: step.endedAt ? Date.parse(step.endedAt) : Number.NaN,
			}));
		const hasLive = active.some((a) => Number.isFinite(a.startMs) && !a.step.endedAt);
		const startLabel = formatClockHHMM(startedAt ?? active[0]?.step.startedAt);
		return { active, hasLive, startLabel };
	}, [steps, startedAt]);

	const tickNow = useClockNowMs(parsed.hasLive && nowMs === undefined, 1_000);
	const curNow = nowMs ?? tickNow;

	if (parsed.active.length === 0) return null;

	const secs = parsed.active.map(({ step, startMs, endMs }) => {
		if (step.status === "pending" || !Number.isFinite(startMs)) return 0;
		const end = step.endedAt ? endMs : curNow;
		if (!Number.isFinite(end) || end <= startMs) return 0;
		return Math.max(1, Math.floor((end - startMs) / 1000));
	});
	const weights = parsed.active.map(({ step }, i) => (step.status === "pending" ? 60 : Math.max(30, secs[i])));
	const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
	const totalElapsedMs = secs.reduce((acc, sec, i) => (parsed.active[i].step.status === "pending" ? acc : acc + sec * 1000), 0);

	return (
		<div data-testid="plan-time-strip">
			<div className="plans-strip" data-compact={compact ? "true" : undefined}>
				{parsed.active.map(({ step }, idx) => {
					const weight = weights[idx];
					const share = weight / totalWeight;
					const sec = secs[idx];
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
					<span>{parsed.startLabel ? t("plans.strip.startedAt", { time: parsed.startLabel }) : ""}</span>
					<span>{totalElapsedMs > 0 ? t("plans.strip.soFar", { duration: formatPlanDurationMs(totalElapsedMs) }) : ""}</span>
				</div>
			) : null}
		</div>
	);
});
