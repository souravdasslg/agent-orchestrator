// Fork addition (Plans). The Plans page: header with counts & Pop out,
// grouped left list, center chain with time strip, and right step details.

import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PanelBottomClose, PictureInPicture2, Pin } from "../app-icons";
import { dragStyle, noDragStyle, PageTopbar, topbarTitleClass } from "../PageTopbar";
import { Button } from "../ui/button";
import { useApproveCrewPlan } from "../../hooks/useCrew";
import { usePlan, usePlans } from "../../hooks/usePlans";
import { formatClockHHMM, formatPlanDurationMs, formatShortAge, stepDurationSeconds } from "../../lib/plans/plans-duration";
import type { PlanStageItem, PlanTimedStep } from "../../lib/plans/plans-types";
import { dismissHoverCards } from "../ui/hover-card";
import { PlanChain } from "./PlanChain";
import { PlanDetail } from "./PlanDetail";
import { PlanFlow } from "./PlanFlow";
import { PlanFaces, PlanSourcePill, planDisplayTitle, useVisibleNowMs } from "./PlanGlyphs";
import { PlanLanes } from "./PlanLanes";
import { PlanList } from "./PlanList";
import { PlanChangedBanner, PlanEmptyState, PlanFinishedBanner, PlanWaitingBanner } from "./PlanStates";
import { PlanTimeStrip } from "./PlanTimeStrip";
import "./plans.css";

/**
 * Handles Escape on the Plans page: ignores events already handled or originating
 * inside typing fields/menus/dialogs; closes an open hover card without leaving
 * the page; otherwise invokes onLeave.
 */
export function handlePlansEscapeKey(event: KeyboardEvent, onLeave: () => void): void {
	if (event.key !== "Escape" || event.defaultPrevented) return;
	const target = event.target instanceof HTMLElement ? event.target : null;
	if (target) {
		const tag = target.tagName;
		if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable) return;
		if (target.closest("[role='menu'], [role='listbox'], [role='dialog']")) return;
	}
	if (typeof document !== "undefined") {
		if (document.querySelector("[data-slot='hover-card-content'][data-state='open']")) {
			event.preventDefault();
			dismissHoverCards();
			return;
		}
		if (
			document.querySelector(
				"[data-slot='popover-content'][data-state='open'], [data-slot='dropdown-menu-content'][data-state='open'], [role='menu'][data-state='open'], [role='dialog'][data-state='open']",
			)
		) {
			return;
		}
	}
	event.preventDefault();
	onLeave();
}

export interface PlansPageProps {
	initialPlanId?: string;
	projectId?: string;
	mode?: "main" | "popout";
	keepOnTop?: boolean;
	onToggleKeepOnTop?: () => void;
	onPopOut?: (planId?: string) => void;
	onDockBack?: (planId?: string) => void;
	onOpenSession?: (projectId: string, sessionId: string) => void;
	onOpenBoard?: (projectId: string) => void;
	onOpenRoom?: (projectId: string, jobId: string) => void;
	onOpenStudio?: (projectId: string) => void;
}

export function PlansPage({
	initialPlanId,
	projectId,
	mode = "main",
	keepOnTop = false,
	onToggleKeepOnTop,
	onPopOut,
	onDockBack,
	onOpenSession,
	onOpenBoard,
	onOpenRoom,
	onOpenStudio,
}: PlansPageProps) {
	const { t } = useTranslation();
	const [showOlder, setShowOlder] = useState(false);
	const [pickedId, setPickedId] = useState<string | undefined>(initialPlanId);
	const [selectedStepIdx, setSelectedStepIdx] = useState<number | null>(null);
	const [selectedStageItem, setSelectedStageItem] = useState<PlanStageItem | null>(null);

	const listQuery = usePlans(projectId, { older: showOlder, enabled: true, source: "all" });
	const plans = listQuery.data ?? [];

	const selectedId = useMemo(() => {
		if (pickedId && plans.some((p) => p.id === pickedId)) return pickedId;
		if (initialPlanId && plans.some((p) => p.id === initialPlanId)) return initialPlanId;
		const firstRunning = plans.find((p) => !p.older && p.state === "running");
		return firstRunning?.id ?? plans[0]?.id;
	}, [pickedId, initialPlanId, plans]);

	const detailQuery = usePlan(selectedId, { enabled: Boolean(selectedId), source: "all" });
	const detail = detailQuery.data;

	// Sync initialPlanId when navigating directly to a specific plan.
	useEffect(() => {
		if (initialPlanId) {
			setPickedId(initialPlanId);
			setSelectedStepIdx(null);
			setSelectedStageItem(null);
		}
	}, [initialPlanId]);

	const hasActiveRunning = useMemo(
		() => Boolean(detail?.steps?.some((s) => s.status === "in_progress")) || plans.some((p) => p.state === "running"),
		[detail, plans],
	);
	const nowMs = useVisibleNowMs(hasActiveRunning);
	const approveMutation = useApproveCrewPlan();

	const activePlans = plans.filter((p) => !p.older);
	const runningCount = activePlans.filter((p) => p.state === "running").length;
	const waitingCount = activePlans.filter((p) => p.state === "waiting").length;

	const headerStatus = useMemo(() => {
		if (runningCount > 0 && waitingCount > 0) {
			return t("plans.header.runningAndWaiting", { running: runningCount, waiting: waitingCount });
		}
		if (runningCount > 0) return t("plans.header.running", { count: runningCount });
		if (waitingCount > 0) return t("plans.header.waiting", { count: waitingCount });
		return t("plans.header.noneRunning");
	}, [runningCount, waitingCount, t]);

	const selectedStep: PlanTimedStep | null = useMemo(() => {
		if (!detail?.steps || detail.steps.length === 0) return null;
		if (selectedStepIdx !== null) {
			const exact = detail.steps.find((s) => s.index === selectedStepIdx);
			if (exact) return exact;
		}
		return detail.steps.find((s) => s.status === "in_progress") ?? detail.steps[0] ?? null;
	}, [detail, selectedStepIdx]);

	const handleSelectPlan = (id: string) => {
		setPickedId(id);
		setSelectedStepIdx(null);
		setSelectedStageItem(null);
	};

	const totalElapsedMs = useMemo(() => {
		if (!detail?.steps) return 0;
		return detail.steps.reduce((acc, s) => {
			if (s.dropped || s.status === "pending") return acc;
			return acc + stepDurationSeconds(s.startedAt, s.endedAt, nowMs) * 1000;
		}, 0);
	}, [detail, nowMs]);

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
		<div className="plans-root" data-testid="plans-page">
			{mode === "main" ? (
				<PageTopbar
					className="border-b border-border"
					lead={
						<span className="flex items-center gap-2.5">
							<span className={topbarTitleClass}>{t("plans.title")}</span>
							<span className="plans-header-status" data-testid="plans-header-status">
								{headerStatus}
							</span>
						</span>
					}
					actions={
						onPopOut ? (
							<Button
								type="button"
								size="sm"
								variant="quiet"
								data-testid="plans-pop-out"
								onClick={() => onPopOut(selectedId)}
							>
								<PictureInPicture2 className="size-icon-md" aria-hidden="true" />
								<span>{t("studio.popOut")}</span>
							</Button>
						) : undefined
					}
				/>
			) : (
				<header className="plans-header" data-mode="popout" style={dragStyle}>
					<span className={topbarTitleClass}>{t("plans.title")}</span>
					<span className="plans-header-status" data-testid="plans-header-status">
						{headerStatus}
					</span>
					<span className="flex-1" />
					<div className="flex items-center gap-1" style={noDragStyle}>
						{onToggleKeepOnTop ? (
							<Button
								type="button"
								size="icon-sm"
								variant="quiet"
								aria-label={t("studio.keepOnTop")}
								aria-pressed={keepOnTop}
								title={t("studio.keepOnTop")}
								data-active={keepOnTop ? "true" : undefined}
								data-testid="plans-keep-on-top"
								onClick={onToggleKeepOnTop}
							>
								<Pin className="size-icon-md" aria-hidden="true" />
							</Button>
						) : null}
						{onDockBack ? (
							<>
								<span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
								<Button
									type="button"
									size="sm"
									variant="quiet"
									data-testid="plans-dock-back"
									onClick={() => onDockBack(selectedId)}
								>
									<PanelBottomClose className="size-icon-md" aria-hidden="true" />
									<span>{t("studio.dockBack")}</span>
								</Button>
							</>
						) : null}
					</div>
				</header>
			)}

			<div className="plans-body">
				<PlanList
					plans={plans}
					selectedId={selectedId}
					onSelect={handleSelectPlan}
					showOlder={showOlder}
					onToggleOlder={() => setShowOlder((v) => !v)}
					nowMs={nowMs}
				/>

				<div className="plans-canvas" data-testid="plans-canvas">
					{detail ? (
						<>
							<div className="plans-canvas-hd">
								<div className="plans-canvas-t1">
									{detail.source === "crew" && detail.faces && detail.faces.length > 0 ? (
										<PlanFaces faces={detail.faces} size={22} max={4} />
									) : null}
									<span>{planDisplayTitle(detail, t)}</span>
								</div>
								<div className="plans-canvas-t2">
									<PlanSourcePill source={detail.source} harness={detail.harness} />
									{detail.source === "claude_plan" ? (
										<>
											{detail.filePath ? (
												<span className="font-mono text-[11.5px]" style={{ color: "var(--plans-text-muted)" }}>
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
											{totalElapsedMs > 0 ? (
												<>
													<span>·</span>
													<span className="plans-num">{formatPlanDurationMs(totalElapsedMs)}</span>
												</>
											) : null}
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
											{totalElapsedMs > 0 ? (
												<>
													<span>·</span>
													<span className="plans-num">{formatPlanDurationMs(totalElapsedMs)}</span>
												</>
											) : null}
											{detail.source === "crew" && detail.approvedAt ? (
												<>
													<span>·</span>
													<span>{t("plans.meta.approvedAt", { time: formatClockHHMM(detail.approvedAt) })}</span>
												</>
											) : detail.state === "finished" && detail.updatedAt ? (
												<>
													<span>·</span>
													<span>{t("plans.meta.finishedAt", { time: formatClockHHMM(detail.updatedAt) })}</span>
												</>
											) : detail.updatedAt ? (
												<>
													<span>·</span>
													<span>{t("plans.meta.revisedAgo", { age: formatShortAge(detail.updatedAt, nowMs) })}</span>
												</>
											) : null}
										</>
									)}
								</div>
							</div>

							{detail.source === "claude_plan" ? (
								<PlanLanes
									stages={detail.stages ?? []}
									selectedIndex={selectedStageItem?.index ?? null}
									onSelectItem={(item) =>
										setSelectedStageItem((prev) => (prev?.index === item.index ? null : item))
									}
								/>
							) : detail.source === "claude_tasks" ? (
								<PlanFlow
									steps={detail.steps ?? []}
									edges={detail.edges}
									cycleDetected={detail.cycleDetected}
									graphNote={detail.graphNote}
									selectedIndex={selectedStepIdx}
									onSelectStep={(s) =>
										setSelectedStepIdx((prev) => (prev === s.index ? null : s.index))
									}
									nowMs={nowMs}
								/>
							) : (
								<>
									{detail.state === "waiting" ? (
										<PlanWaitingBanner
											plan={detail}
											approving={approveMutation.isPending}
											onApproveCrew={
												detail.source === "crew" && detail.jobId
													? () => approveMutation.mutate(detail.jobId ?? "")
													: undefined
											}
											onChangeCrewPlan={
												detail.source === "crew" && detail.jobId && detail.projectId && onOpenRoom
													? () => onOpenRoom(detail.projectId ?? "", detail.jobId ?? "")
													: undefined
											}
											onOpenSession={
												detail.source === "session" && detail.sessionId && detail.projectId && onOpenSession
													? () => onOpenSession(detail.projectId ?? "", detail.sessionId ?? "")
													: undefined
											}
										/>
									) : null}

									{detail.state === "finished" ? <PlanFinishedBanner plan={detail} /> : null}

									{detail.state === "running" ? <PlanChangedBanner plan={detail} /> : null}

									{detail.state === "idle" && (detail.steps?.length ?? 0) === 0 ? (
										<PlanEmptyState plan={detail} onOpenSession={onOpenSession} />
									) : (
										<>
											{detail.steps && detail.steps.length > 0 && detail.state === "running" ? (
												<PlanTimeStrip
													steps={detail.steps}
													startedAt={detail.startedAt}
													nowMs={nowMs}
												/>
											) : null}

											{detail.steps && detail.steps.length > 0 ? (
												<PlanChain
													steps={detail.steps}
													handoffs={detail.handoffs}
													selectedIndex={selectedStep?.index ?? null}
													onSelectStep={(s) => setSelectedStepIdx(s.index)}
													nowMs={nowMs}
												/>
											) : null}
										</>
									)}
								</>
							)}
						</>
					) : null}
				</div>

				{showDetailPanel && detail ? (
					<PlanDetail
						plan={detail}
						selectedStep={selectedStep}
						selectedStageItem={selectedStageItem}
						nowMs={nowMs}
						onOpenSession={onOpenSession}
						onOpenBoard={onOpenBoard}
						onOpenRoom={onOpenRoom}
						onOpenStudio={onOpenStudio}
					/>
				) : null}
			</div>
		</div>
	);
}
