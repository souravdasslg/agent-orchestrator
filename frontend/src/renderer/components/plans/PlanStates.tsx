// Fork addition (Plans). State banners and empty view matching the approved
// plans-states board: No plan yet, Waiting for your yes, Finished, and Changed mid-run.

import { History, ListChecks } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { PlanDetail } from "../../lib/plans/plans-types";
import { PlanDoneCircle, PlanMiniBar, sourceLabel } from "./PlanGlyphs";

export function PlanEmptyState({
	plan,
	onOpenSession,
}: {
	plan: PlanDetail;
	onOpenSession?: (projectId: string, sessionId: string) => void;
}) {
	const { t } = useTranslation();
	const agent = sourceLabel(plan.source, plan.harness, t);

	return (
		<div className="mx-auto mt-16 w-[360px] text-center" data-testid="plan-state-empty">
			<div className="grid place-items-center" style={{ color: "var(--plans-text-faint)" }}>
				<ListChecks aria-hidden="true" size={28} strokeWidth={1.3} />
			</div>
			<div className="mt-3 text-[13.5px] font-medium" style={{ color: "var(--plans-text)" }}>
				{t("plans.state.noPlanTitle")}
			</div>
			<div className="mt-1.5 text-[12.5px] font-[450] leading-[1.45]" style={{ color: "var(--plans-text-muted)" }}>
				{t("plans.state.noPlanBody", { agent })}
			</div>
			{plan.source === "session" && plan.projectId && plan.sessionId && onOpenSession ? (
				<div className="mt-3.5 flex justify-center">
					<button
						type="button"
						className="plans-btn"
						data-testid="plan-empty-open-session"
						onClick={() => onOpenSession(plan.projectId ?? "", plan.sessionId ?? "")}
					>
						{t("plans.action.openSession")}
					</button>
				</div>
			) : null}
		</div>
	);
}

export function PlanWaitingBanner({
	plan,
	approving = false,
	onApproveCrew,
	onChangeCrewPlan,
	onOpenSession,
}: {
	plan: PlanDetail;
	approving?: boolean;
	onApproveCrew?: () => void;
	onChangeCrewPlan?: () => void;
	onOpenSession?: () => void;
}) {
	const { t } = useTranslation();

	return (
		<div data-testid="plan-state-waiting">
			<div className="plans-waiting-banner">
				<span className="plans-qm" aria-hidden="true">
					?
				</span>
				<span>
					{plan.source === "crew" ? t("plans.state.waitingBanner") : t("plans.state.waitingSessionBanner")}
				</span>
				<span className="ml-auto flex items-center gap-1.5">
					{plan.source === "crew" ? (
						<>
							{onChangeCrewPlan ? (
								<button
									type="button"
									className="plans-btn"
									data-size="xs"
									data-testid="plans-change-plan"
									onClick={onChangeCrewPlan}
								>
									{t("plans.action.changePlan")}
								</button>
							) : null}
							{onApproveCrew ? (
								<button
									type="button"
									className="plans-btn"
									data-variant="accent"
									data-size="xs"
									data-testid="plans-approve-plan"
									disabled={approving}
									onClick={onApproveCrew}
								>
									{t("plans.action.approvePlan")}
								</button>
							) : null}
						</>
					) : onOpenSession ? (
						<button
							type="button"
							className="plans-btn"
							data-variant="accent"
							data-size="xs"
							data-testid="plans-waiting-open-session"
							onClick={onOpenSession}
						>
							{t("plans.action.openSession")}
						</button>
					) : null}
				</span>
			</div>
			{plan.source === "session" && plan.proposalText ? (
				<div className="mx-7 mt-3">
					<div className="plans-note whitespace-pre-wrap" data-testid="plan-proposal-text">
						{plan.proposalText}
					</div>
				</div>
			) : null}
		</div>
	);
}

export function PlanFinishedBanner({ plan }: { plan: PlanDetail }) {
	const { t } = useTranslation();
	if (plan.total <= 0) return null;

	return (
		<div className="plans-finished-banner" data-testid="plan-state-finished">
			<PlanDoneCircle />
			<span>{t("plans.state.allDone", { total: plan.total })}</span>
			<div className="ml-auto w-[160px]">
				<PlanMiniBar states={plan.stepStates} className="!mt-0" />
			</div>
		</div>
	);
}

export function PlanChangedBanner({ plan }: { plan: PlanDetail }) {
	const { t } = useTranslation();
	const revs = plan.revisions ?? [];
	const latest = revs[revs.length - 1];
	const added = latest?.added ?? plan.steps?.filter((s) => s.isNew).length ?? 0;
	const dropped = latest?.dropped ?? plan.steps?.filter((s) => s.dropped).length ?? 0;

	if (added === 0 && dropped === 0) return null;
	const currRev = latest?.revision ?? plan.revision;
	const prevRev = Math.max(1, currRev - 1);

	return (
		<div className="plans-changed-banner" data-testid="plan-state-changed">
			<History aria-hidden="true" size={13} strokeWidth={2.4} style={{ color: "var(--plans-text-muted)" }} />
			<span>{t("plans.state.changedMidRun")}</span>
			{added > 0 ? <span className="plans-plus">+{added}</span> : null}
			{dropped > 0 ? <span style={{ color: "var(--plans-text-faint)" }}>−{dropped}</span> : null}
			<span className="plans-num ml-auto" style={{ color: "var(--plans-text-faint)" }}>
				{t("plans.state.revRange", { prev: prevRev, curr: currRev })}
			</span>
		</div>
	);
}
