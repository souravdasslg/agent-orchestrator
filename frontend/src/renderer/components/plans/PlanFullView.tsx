// Fork addition (Plans). One plan in full: its steps with times or its graph, approval, checks and revisions.
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PlansNavTarget } from "../../../shared/plans-window";
import { useApproveCrewPlan, useCrewJobPausedAt } from "../../hooks/useCrew";
import { usePlan } from "../../hooks/usePlans";
import { useClockNowMs } from "../../lib/format-time";
import { boardSteps, hasStepGraph } from "../../lib/plans/plan-board";
import { formatClock, formatShortAge, planStoppedAt } from "../../lib/plans/plans-duration";
import type { PlanStageItem, PlanTimedStep } from "../../lib/plans/plans-types";
import { PlanChain } from "./PlanChain";
import { PlanDetail } from "./PlanDetail";
import { PlanFlow } from "./PlanFlow";
import { LivePlanElapsed, PlanFaces, PlanSourcePill } from "./PlanGlyphs";
import { PlanLanes } from "./PlanLanes";
import { PlanChangedBanner, PlanEmptyState, PlanFinishedBanner, PlanWaitingBanner } from "./PlanStates";
import { PlanSteps } from "./PlanSteps";
import { PlanTimeStrip } from "./PlanTimeStrip";
import { RunGraphView } from "./RunGraph";

export function PlanFullView({
	planId,
	initialStepId,
	onOpenTarget,
}: {
	planId: string;
	initialStepId?: string;
	onOpenTarget?: (target: PlansNavTarget) => void;
}) {
	const { t } = useTranslation();
	const [selectedStepIdx, setSelectedStepIdx] = useState<number | null>(null);
	const [selectedStageItem, setSelectedStageItem] = useState<PlanStageItem | null>(null);
	const detail = usePlan(planId, { enabled: true, source: "all" }).data;
	const stoppedAt = planStoppedAt(detail, useCrewJobPausedAt(detail));
	const stoppedMs = stoppedAt ? Date.parse(stoppedAt) : undefined;
	const listNowMs = useClockNowMs(true, 60_000);
	const approveMutation = useApproveCrewPlan();

	const selectedStep: PlanTimedStep | null = useMemo(() => {
		if (!detail?.steps || detail.steps.length === 0) return null;
		if (selectedStepIdx !== null) {
			const exact = detail.steps.find((s) => s.index === selectedStepIdx);
			if (exact) return exact;
		}
		return detail.steps.find((s) => s.status === "in_progress") ?? detail.steps[0] ?? null;
	}, [detail, selectedStepIdx]);

	const showDetailPanel = Boolean(
		detail &&
			!(detail.state === "idle" && (detail.steps?.length ?? 0) === 0 && detail.source === "session") &&
			((detail.source !== "claude_plan" && detail.source !== "claude_tasks") ||
				(detail.source === "claude_plan" && selectedStageItem !== null) ||
				(detail.source === "claude_tasks" && selectedStepIdx !== null)),
	);

	const parallelRunningCount = useMemo(
		() => detail?.steps?.filter((s) => s.status === "in_progress").length ?? 0,
		[detail],
	);

	return (
		<>
			<div className="plans-canvas" data-testid="plans-canvas">
				{detail ? (
					<>
						<div className="plans-canvas-hd">
							<div className="plans-canvas-t2">
							{detail.source === "crew" && detail.faces && detail.faces.length > 0 ? <PlanFaces faces={detail.faces} size={22} max={6} /> : null}
								<PlanSourcePill source={detail.source} harness={detail.harness} />
								{detail.source === "claude_plan" ? (
									<>
										{detail.filePath ? (
											<span className="font-mono text-xs" style={{ color: "var(--plans-text-muted)" }}>
												{detail.filePath}
											</span>
										) : null}
										<span>·</span>
										<span>{t("plans.meta.tickedOfTotal", { done: detail.done, total: detail.total })}</span>
										<span>·</span>
										<span>{t("plans.meta.readOnlyPlanFile")}</span>
									</>
								) : detail.source === "claude_tasks" ? (
									<>
										<span>{t("plans.meta.taskListMeta", { done: detail.done, total: detail.total })}</span>
										{parallelRunningCount >= 2 ? (
											<>
												<span>·</span>
												<span>{t("plans.meta.runningParallel", { count: parallelRunningCount })}</span>
											</>
										) : null}
										<LivePlanElapsed steps={detail.steps} nowMs={stoppedMs} prefix=" · " />
									</>
								) : (
									<>
										{detail.projectName ? <span>{detail.projectName}</span> : null}
										{detail.total > 0 ? (
											<>
												<span>·</span>
												<span>{t("plans.meta.doneOfTotal", { done: detail.done, total: detail.total })}</span>
											</>
										) : null}
										<LivePlanElapsed steps={detail.steps} nowMs={stoppedMs} prefix=" · " />
										{detail.source === "crew" && detail.approvedAt ? (
											<>
												<span>·</span>
												<span>{t("plans.meta.approvedAt", { time: formatClock(detail.approvedAt) })}</span>
											</>
										) : detail.state === "finished" && detail.updatedAt ? (
											<>
												<span>·</span>
												<span>{t("plans.meta.finishedAt", { time: formatClock(detail.updatedAt) })}</span>
											</>
										) : detail.updatedAt ? (
											<>
												<span>·</span>
												<span>{t("plans.meta.revisedAgo", { age: formatShortAge(detail.updatedAt, listNowMs) })}</span>
											</>
										) : null}
									</>
								)}
							</div>
						</div>

						{detail.structuredPlan ? (
							<RunGraphView
								detail={detail}
								initialStepId={initialStepId}
								stoppedAt={stoppedAt}
								onOpenTarget={onOpenTarget}
							/>
						) : detail.source === "claude_plan" ? (
							<PlanLanes
								stages={detail.stages ?? []}
								selectedIndex={selectedStageItem?.index ?? null}
								onSelectItem={(item) =>
									setSelectedStageItem((prev) => (prev?.index === item.index ? null : item))
								}
							/>
						) : detail.source === "claude_tasks" && !hasStepGraph(detail) ? (
							<div className="pb-root">
								<PlanSteps steps={boardSteps(detail)} live={detail.state === "running"} />
							</div>
						) : detail.source === "claude_tasks" ? (
							<PlanFlow
								steps={detail.steps ?? []}
								edges={detail.edges}
								graphNote={detail.graphNote}
								nowMs={stoppedMs}
								paused={Boolean(stoppedAt)}
								selectedIndex={selectedStepIdx}
								onSelectStep={(s) =>
									setSelectedStepIdx((prev) => (prev === s.index ? null : s.index))
								}
							/>
						) : (
							<>
								{detail.state === "waiting" ? (
									<PlanWaitingBanner
										plan={detail}
										approving={approveMutation.isPending}
										onApproveCrew={
											detail.source === "crew" && detail.jobId
												? () => approveMutation.mutate(detail.jobId!)
												: undefined
										}
										onChangeCrewPlan={
											detail.source === "crew" && detail.jobId && detail.projectId && onOpenTarget
												? () => onOpenTarget({ kind: "room", projectId: detail.projectId!, jobId: detail.jobId! })
												: undefined
										}
										onOpenSession={
											detail.source === "session" && detail.sessionId && detail.projectId && onOpenTarget
												? () => onOpenTarget({ kind: "session", projectId: detail.projectId!, sessionId: detail.sessionId! })
												: undefined
										}
									/>
								) : null}

								{detail.state === "finished" ? <PlanFinishedBanner plan={detail} /> : null}

								{detail.state === "running" ? <PlanChangedBanner plan={detail} /> : null}

								{detail.state === "idle" && (detail.steps?.length ?? 0) === 0 ? (
									<PlanEmptyState
										plan={detail}
										onOpenSession={
											onOpenTarget
												? (projectId, sessionId) => onOpenTarget({ kind: "session", projectId, sessionId })
												: undefined
										}
									/>
								) : (
									<>
										{detail.steps && detail.steps.length > 0 && detail.state === "running" ? (
											<PlanTimeStrip
												steps={detail.steps}
												startedAt={detail.startedAt}
												nowMs={stoppedMs}
											/>
										) : null}

										{detail.steps && detail.steps.length > 0 ? (
											<PlanChain
												steps={detail.steps}
												handoffs={detail.handoffs}
												nowMs={stoppedMs}
												paused={Boolean(stoppedAt)}
												selectedIndex={selectedStep?.index ?? null}
												onSelectStep={(s) => setSelectedStepIdx(s.index)}
											/>
										) : null}
									</>
								)}
							</>
						)}
					</>
				) : null}
			</div>

			{showDetailPanel && detail && !detail.structuredPlan ? (
				<PlanDetail
					plan={detail}
					selectedStep={selectedStep}
					selectedStageItem={selectedStageItem}
					nowMs={stoppedMs}
					onOpenTarget={onOpenTarget}
				/>
			) : null}
		</>
	);
}
