// Fork addition (Plans). Session inspector Plan tab showing the session's
// summary line, compact time strip, compact chain, and "Open in Plans" link.
// Shown only while the session has a plan and the plans switch is enabled.

import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PictureInPicture2 } from "../app-icons";
import { usePlan } from "../../hooks/usePlans";
import { formatPlanDurationMs, planElapsedMs, planStoppedAt } from "../../lib/plans/plans-duration";
import { plansEnabled } from "../../lib/plans/plans-flag";
import { planIdFor } from "../../lib/plans/plans-keys";
import type { PlanDetail } from "../../lib/plans/plans-types";
import { PlanChain } from "./PlanChain";
import { useVisibleNowMs } from "./PlanGlyphs";
import { PlanTimeStrip } from "./PlanTimeStrip";
import { RunGraphCanvas } from "./RunGraph";
import "./plans.css";

export function PlanInspectorTab({
	plan,
	pausedAt,
	onOpenInPlans,
}: {
	plan: PlanDetail;
	pausedAt?: string;
	onOpenInPlans?: (planId: string) => void;
}) {
	const { t } = useTranslation();
	const hasRunning = Boolean(plan.steps?.some((s) => s.status === "in_progress"));
	const stoppedAt = planStoppedAt(plan, pausedAt);
	const tickNowMs = useVisibleNowMs(hasRunning && !stoppedAt);
	const nowMs = stoppedAt ? Date.parse(stoppedAt) : tickNowMs;

	const totalElapsedMs = useMemo(() => planElapsedMs(plan.steps, nowMs), [plan.steps, nowMs]);

	return (
		<div className="flex h-full min-h-0 flex-col overflow-y-auto pt-4" data-testid="plan-inspector-tab">
			<div
				className="flex items-center justify-between px-4 text-control"
				style={{ color: "var(--plans-text-muted)" }}
				data-testid="plan-inspector-summary"
			>
				<span className="plans-num">
					{t("plans.meta.doneOfTotal", { done: plan.done, total: plan.total })}
					{totalElapsedMs > 0 ? ` · ${formatPlanDurationMs(totalElapsedMs)}` : ""}
				</span>
				{plan.revision > 0 ? (
					<span className="plans-num">{t("plans.meta.revisionNumber", { revision: plan.revision })}</span>
				) : null}
			</div>

			{plan.structuredPlan ? (
				<div className="px-3 py-2">
					<RunGraphCanvas
						plan={plan.structuredPlan}
						faces={plan.faces}
						selectedStepId={null}
						onSelectStep={() => onOpenInPlans?.(plan.id)}
						compact
						paused={Boolean(stoppedAt)}
					/>
				</div>
			) : plan.steps && plan.steps.length > 0 ? (
				<>
					<PlanTimeStrip steps={plan.steps} startedAt={plan.startedAt} nowMs={nowMs} compact />
					<PlanChain steps={plan.steps} handoffs={plan.handoffs} nowMs={nowMs} paused={Boolean(stoppedAt)} compact />
				</>
			) : null}

			{onOpenInPlans ? (
				<div className="px-4 pb-4 pt-1">
					<button
						type="button"
						className="inline-flex items-center gap-1.5 bg-transparent border-0 p-0 text-xs hover:underline"
						style={{ color: "var(--plans-text-faint)" }}
						data-testid="plan-inspector-open-plans"
						onClick={() => onOpenInPlans(plan.id)}
					>
						<PictureInPicture2 aria-hidden="true" size={12} strokeWidth={2.4} />
						<span>{t("plans.action.openInPlans")}</span>
					</button>
				</div>
			) : null}
		</div>
	);
}

/**
 * Returns the Plan tab element for a local session that has a plan when
 * plansEnabled() is on; returns undefined otherwise so the tab stays hidden.
 */
export function useSessionPlanView(sessionId: string | undefined): ReactNode | undefined {
	const enabled = plansEnabled() && Boolean(sessionId);
	const navigate = useNavigate();
	const planId = sessionId ? planIdFor("session", sessionId) : undefined;
	const query = usePlan(planId, { enabled, source: "ao" });

	return useMemo(() => {
		if (!enabled || !query.data) return undefined;
		const plan = query.data;
		if (plan.state === "idle" && (plan.steps?.length ?? 0) === 0) return undefined;
		return (
			<PlanInspectorTab
				plan={plan}
				onOpenInPlans={(id) => void navigate({ to: "/plans", search: { plan: id } })}
			/>
		);
	}, [enabled, query.data, navigate]);
}
