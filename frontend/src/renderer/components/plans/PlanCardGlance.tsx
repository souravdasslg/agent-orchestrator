// Fork addition (Plans). Board card glance: thin segmented bar + current step
// under the card title, with a HoverCard revealing the full compact chain.
// Reads from a single board-level usePlans(projectId) call, never one per card.

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCrewJobPausedAt } from "../../hooks/useCrew";
import { usePlan, usePlans } from "../../hooks/usePlans";
import { formatPlanDurationMs, planElapsedMs, planStoppedAt } from "../../lib/plans/plans-duration";
import { plansEnabled } from "../../lib/plans/plans-flag";
import type { PlanSummary } from "../../lib/plans/plans-types";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "../ui/hover-card";
import { PlanChain } from "./PlanChain";
import { PlanMiniBar, PlanPenIcon, useVisibleNowMs } from "./PlanGlyphs";
import "./plans.css";

const EMPTY_BOARD_PLANS = new Map<string, PlanSummary>();

/**
 * Fetches active plans once for a board (never per card) and indexes them by
 * board card session ID (`<sessionId>` for sessions, `crew-job:<jobId>` for crew jobs).
 */
export function useBoardPlansMap(projectId?: string, hostId?: string): Map<string, PlanSummary> {
	const enabled = plansEnabled() && !hostId;
	const query = usePlans(projectId, { enabled, source: "ao" });

	return useMemo(() => {
		if (!enabled || !query.data || query.data.length === 0) return EMPTY_BOARD_PLANS;
		const map = new Map<string, PlanSummary>();
		for (const plan of query.data) {
			if (plan.total <= 0) continue;
			if (plan.source === "session" && plan.sessionId) {
				map.set(plan.sessionId, plan);
			} else if (plan.source === "crew" && plan.jobId) {
				map.set(`crew-job:${plan.jobId}`, plan);
			}
		}
		return map;
	}, [enabled, query.data]);
}

function PlanCardHoverBody({ plan }: { plan: PlanSummary }) {
	const { t } = useTranslation();
	const detailQuery = usePlan(plan.id, { enabled: true, source: "ao" });
	const detail = detailQuery.data;
	const hasRunning = Boolean(detail?.steps?.some((s) => s.status === "in_progress"));
	const stoppedAt = planStoppedAt(detail, useCrewJobPausedAt(plan));
	const tickNowMs = useVisibleNowMs(hasRunning && !stoppedAt);
	const nowMs = stoppedAt ? Date.parse(stoppedAt) : tickNowMs;

	const totalElapsedMs = useMemo(() => planElapsedMs(detail?.steps, nowMs), [detail?.steps, nowMs]);

	const header =
		totalElapsedMs > 0
			? t("plans.card.hoverHeader", {
					done: detail?.done ?? plan.done,
					total: detail?.total ?? plan.total,
					duration: formatPlanDurationMs(totalElapsedMs),
				})
			: t("plans.card.hoverHeaderNoTime", {
					done: detail?.done ?? plan.done,
					total: detail?.total ?? plan.total,
				});

	return (
		<div
			className="plans-scope rounded-lg px-1 py-2.5"
			style={{
				width: 300,
				background: "var(--plans-surface-popover)",
				boxShadow: "0 12px 32px rgba(0, 0, 0, 0.5), 0 0 0 1px var(--plans-border-btn)",
			}}
			data-testid={`plan-card-hover-${plan.id}`}
		>
			<div className="px-3 pb-1 text-xs" style={{ color: "var(--plans-text-muted)" }}>
				{header}
			</div>
			{detail?.steps && detail.steps.length > 0 ? (
				<div className="max-h-[340px] overflow-y-auto">
					<PlanChain steps={detail.steps} handoffs={detail.handoffs} nowMs={nowMs} paused={Boolean(stoppedAt)} compact />
				</div>
			) : null}
		</div>
	);
}

export function PlanCardGlance({ plan }: { plan: PlanSummary }) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const [armed, setArmed] = useState(false);

	// Warm the detail cache as soon as the pointer enters or focus arrives so
	// the hover card opens on its final contents without layout shift.
	usePlan(plan.id, { enabled: armed || open });

	const stepLine =
		plan.state === "finished"
			? t("plans.card.allDone", { total: plan.total })
			: plan.source === "crew" && plan.pen && plan.current
				? t("plans.card.crewCurrent", { owner: plan.pen.name, step: plan.current })
				: plan.current || plan.next || t("plans.meta.doneOfTotal", { done: plan.done, total: plan.total });

	return (
		<HoverCard open={open} onOpenChange={setOpen}>
			<HoverCardTrigger asChild>
				<div
					className="plans-scope border-t border-border/50 px-3 pb-2.5 pt-2"
					data-testid={`plan-card-glance-${plan.id}`}
					onPointerEnter={() => setArmed(true)}
					onFocus={() => setArmed(true)}
					onClick={(e) => e.stopPropagation()}
				>
					<PlanMiniBar states={plan.stepStates} className="!mt-0" live={plan.state === "running"} />
					<div
						className="mt-[7px] flex items-center gap-1.5 text-xs font-[450]"
						style={{ color: "var(--plans-text-body)" }}
					>
						<span className="flex min-w-0 flex-1 items-center gap-1.5 truncate">
							{plan.source === "crew" && plan.pen ? <PlanPenIcon size={12} /> : null}
							<span className="truncate">{stepLine}</span>
						</span>
						<span
							className="plans-num shrink-0 text-xs"
							style={{ color: "var(--plans-text-faint)" }}
						>
							{plan.done}/{plan.total}
						</span>
					</div>
				</div>
			</HoverCardTrigger>
			<HoverCardContent side="right" align="start" className="w-auto border-0 bg-transparent p-0 shadow-none">
				<PlanCardHoverBody plan={plan} />
			</HoverCardContent>
		</HoverCard>
	);
}
