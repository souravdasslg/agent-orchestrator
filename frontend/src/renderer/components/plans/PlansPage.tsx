// Fork addition (Plans). The Plans page: header with counts & Pop out,
// grouped left list, center chain with time strip, and right step details.

import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PanelBottomClose, PictureInPicture2, Pin } from "@/components/app-icons";
import { dragStyle, noDragStyle, topbarTitleClass } from "../PageTopbar";
import { BridgeHorizon } from "../fork/BridgeHorizon";
import { Button } from "../ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import type { PlansNavTarget } from "../../../shared/plans-window";
import { useApproveCrewPlan, useCrewJobPausedAt } from "../../hooks/useCrew";
import { usePlan, usePlans } from "../../hooks/usePlans";
import { useClockNowMs } from "../../lib/format-time";
import { formatClock, formatShortAge, planStoppedAt } from "../../lib/plans/plans-duration";
import type { PlanStageItem, PlanTimedStep } from "../../lib/plans/plans-types";
import { PlanChain } from "./PlanChain";
import { PlanDetail } from "./PlanDetail";
import { PlanFlow } from "./PlanFlow";
import { LivePlanElapsed, PlanFaces, PlanSourcePill, planDisplayTitle } from "./PlanGlyphs";
import { PlanLanes } from "./PlanLanes";
import { PlanList } from "./PlanList";
import { PlanChangedBanner, PlanEmptyState, PlanFinishedBanner, PlanWaitingBanner } from "./PlanStates";
import { PlanTimeStrip } from "./PlanTimeStrip";
import { RunGraphView } from "./RunGraph";
import "./plans.css";

const ALL_PROJECTS_VALUE = "__all__";

export interface PlansProjectOption {
	id: string;
	name: string;
}

export interface PlansPageProps {
	initialPlanId?: string;
	initialStepId?: string;
	projectId?: string;
	projects?: readonly PlansProjectOption[];
	mode?: "main" | "popout";
	keepOnTop?: boolean;
	onProjectChange?: (projectId: string | undefined) => void;
	onToggleKeepOnTop?: () => void;
	onPopOut?: (planId?: string) => void;
	onDockBack?: (planId?: string) => void;
	onOpenTarget?: (target: PlansNavTarget) => void;
}

export function PlansPage({
	initialPlanId,
	initialStepId,
	projectId,
	projects,
	mode = "main",
	keepOnTop = false,
	onProjectChange,
	onToggleKeepOnTop,
	onPopOut,
	onDockBack,
	onOpenTarget,
}: PlansPageProps) {
	const { t } = useTranslation();
	const [showOlder, setShowOlder] = useState(false);
	const [selectedProjectId, setSelectedProjectId] = useState<string | undefined>(projectId);
	const [knownProjects, setKnownProjects] = useState<readonly PlansProjectOption[]>([]);
	const [pickedId, setPickedId] = useState<string | undefined>(initialPlanId);
	const [selectedStepIdx, setSelectedStepIdx] = useState<number | null>(null);
	const [selectedStageItem, setSelectedStageItem] = useState<PlanStageItem | null>(null);

	useEffect(() => {
		setSelectedProjectId(projectId);
	}, [projectId]);

	const listQuery = usePlans(selectedProjectId, { older: showOlder, enabled: true, source: "all" });
	const plans = listQuery.data ?? [];

	useEffect(() => {
		if (plans.length === 0) return;
		setKnownProjects((prev) => {
			const byId = new Map(prev.map((item) => [item.id, item.name]));
			let changed = false;
			for (const plan of plans) {
				if (plan.projectId && !byId.has(plan.projectId)) {
					byId.set(plan.projectId, plan.projectName || plan.projectId);
					changed = true;
				}
			}
			return changed ? [...byId.entries()].map(([id, name]) => ({ id, name })) : prev;
		});
	}, [plans]);

	const projectOptions = useMemo(() => {
		const byId = new Map<string, string>();
		for (const item of projects ?? []) byId.set(item.id, item.name);
		for (const item of knownProjects) {
			if (!byId.has(item.id)) byId.set(item.id, item.name);
		}
		if (selectedProjectId && !byId.has(selectedProjectId)) {
			byId.set(selectedProjectId, selectedProjectId);
		}
		return [...byId.entries()]
			.map(([id, name]) => ({ id, name }))
			.sort((a, b) => a.name.localeCompare(b.name));
	}, [projects, knownProjects, selectedProjectId]);

	const handleProjectSelect = (value: string) => {
		const next = value === ALL_PROJECTS_VALUE ? undefined : value;
		setSelectedProjectId(next);
		setPickedId(undefined);
		setSelectedStepIdx(null);
		setSelectedStageItem(null);
		onProjectChange?.(next);
	};

	const selectedId = useMemo(() => {
		if (pickedId && plans.some((p) => p.id === pickedId)) return pickedId;
		if (initialPlanId && plans.some((p) => p.id === initialPlanId)) return initialPlanId;
		const firstRunning = plans.find((p) => !p.older && p.state === "running");
		return firstRunning?.id ?? plans[0]?.id;
	}, [pickedId, initialPlanId, plans]);

	const detailQuery = usePlan(selectedId, { enabled: Boolean(selectedId), source: "all" });
	const detail = detailQuery.data;
	const stoppedAt = planStoppedAt(detail, useCrewJobPausedAt(detail));
	const stoppedMs = stoppedAt ? Date.parse(stoppedAt) : undefined;

	// Sync initialPlanId when navigating directly to a specific plan.
	useEffect(() => {
		if (initialPlanId) {
			setPickedId(initialPlanId);
			setSelectedStepIdx(null);
			setSelectedStageItem(null);
		}
	}, [initialPlanId]);

	// Minute-level clock for list ages and "Revised Xm ago"; live 1s ticks are
	// isolated inside memoized LiveStepDuration / LivePlanElapsed / PlanTimeStrip leaves.
	const listNowMs = useClockNowMs(plans.length > 0, 60_000);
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
			<BridgeHorizon />
			{mode === "main" ? (
				<header className="plans-main-header" data-testid="plans-header">
					<h1 className="plans-main-title">{t("plans.title")}</h1>
					<span className="plans-header-status" data-bhq-readout="" data-testid="plans-header-status">
						{headerStatus}
					</span>
					<span className="flex-1" />
					<div className="flex items-center gap-2">
						{projectOptions.length > 0 ? (
							<Select
								value={selectedProjectId ?? ALL_PROJECTS_VALUE}
								onValueChange={handleProjectSelect}
							>
								<SelectTrigger
									aria-label={t("plans.header.projectFilter")}
									className="w-[160px]"
									data-testid="plans-project-filter"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent align="end">
									<SelectItem value={ALL_PROJECTS_VALUE}>{t("plans.header.allProjects")}</SelectItem>
									{projectOptions.map((option) => (
										<SelectItem key={option.id} value={option.id}>
											{option.name}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						) : null}
						{onPopOut ? (
							<Button
								type="button"
								size="sm"
								variant="secondary"
								data-testid="plans-pop-out"
								onClick={() => onPopOut(selectedId)}
							>
								<PictureInPicture2 className="size-icon-sm" aria-hidden="true" />
								<span>{t("studio.popOut")}</span>
							</Button>
						) : null}
					</div>
				</header>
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
					nowMs={listNowMs}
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
			</div>
		</div>
	);
}
