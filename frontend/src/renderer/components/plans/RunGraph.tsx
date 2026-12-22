// Fork addition (Plans): Look A interactive run graph, features bar, banners, and step detail panel.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	Check,
	CheckCheck,
	CircleDashed,
	CircleX,
	FilePen,
	FileText,
	GitCommitHorizontal,
	GitPullRequest,
	Info,
	Layers,
	Maximize2,
	MessageSquare,
	Pause,
	ScanSearch,
	ShieldCheck,
	Terminal,
	Undo2,
	X,
	ZoomIn,
	ZoomOut,
} from "../app-icons";
import { planDetailKey, PLANS_QUERY_ROOT } from "../../hooks/usePlans";
import { apiErrorMessage } from "../../lib/api-client";
import { boundsOf, type Camera, fitCamera, zoomAt, zoomTo } from "../../lib/canvas-camera";
import { formatPlanDurationMs } from "../../lib/plans/plans-duration";
import { usePlansClient } from "../../lib/plans/plans-client";
import type {
	PlanDetail,
	PlanMemberFace,
	StepEvidenceItem,
	StructuredPlan,
	StructuredPlanCheck,
	StructuredPlanStep,
} from "../../lib/plans/plans-types";
import type { PlansNavTarget } from "../../../shared/plans-window";
import { computeRunGraphLayout } from "../../lib/plans/run-graph-layout";
import { useSpecsClient } from "../../lib/specs/specs-client";
import { BridgePanel } from "../fork/BridgePanel";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { PlanFace, PlanSpinner, useVisibleNowMs } from "./PlanGlyphs";
import "./run-graph.css";

function isCheckedState(state: string): boolean {
	return state === "checked" || state === "accepted";
}

function stepEdgeState(from: StructuredPlanStep, to: StructuredPlanStep, planProposed: boolean, paused: boolean): string {
	if (planProposed) return "plan";
	if (from.state === "failed") return "fail";
	if (to.state === "running" || to.state === "ran") return paused ? "wait" : "live";
	if (isCheckedState(from.state) && to.state !== "pending") return "done";
	return "wait";
}

function StepStateGlyph({ state, planProposed, paused }: { state: StructuredPlanStep["state"]; planProposed?: boolean; paused?: boolean }) {
	if (planProposed) {
		return <span className="plans-pending-ring" data-size="sm" aria-hidden="true" />;
	}
	switch (state) {
		case "checked":
		case "accepted":
			return <CheckCheck className="size-icon-sm shrink-0 text-[var(--bhq-ok,#3fc08c)]" aria-hidden="true" />;
		case "ran":
			return <Check className="size-icon-sm shrink-0 text-[var(--bhq-accent,#5f9dff)]" aria-hidden="true" />;
		case "running":
			return paused ? (
				<Pause className="size-icon-sm shrink-0 text-muted-foreground" aria-hidden="true" />
			) : (
				<PlanSpinner size={14} />
			);
		case "failed":
			return <CircleX className="size-icon-sm shrink-0 text-[var(--bhq-hot,#ef6461)]" aria-hidden="true" />;
		case "blocked":
			return <CircleDashed className="size-icon-sm shrink-0 text-[var(--bhq-warn,#f0a640)]" aria-hidden="true" />;
		default:
			return <span className="plans-pending-ring" data-size="sm" aria-hidden="true" />;
	}
}

function formatStepDuration(step: StructuredPlanStep, nowMs: number): string {
	if (!step.startedAt) return "";
	const start = Date.parse(step.startedAt);
	if (!Number.isFinite(start)) return "";
	const endRaw = step.checkedAt ?? step.ranAt;
	if (endRaw) {
		const end = Date.parse(endRaw);
		if (Number.isFinite(end) && end >= start) return formatPlanDurationMs(end - start);
	}
	return `${formatPlanDurationMs(Math.max(0, nowMs - start))} · now`;
}

function checkTally(step: StructuredPlanStep, planProposed: boolean): { text: string; tone: "ok" | "hot" | "muted" } {
	const total = step.checks.length;
	if (planProposed) {
		return { text: `${total} ${total === 1 ? "check" : "checks"}`, tone: "muted" };
	}
	const failed = step.checks.filter((c) => c.state === "failed").length;
	const passed = step.checks.filter((c) => isCheckedState(c.state)).length;
	if (failed > 0) return { text: `${failed} failed`, tone: "hot" };
	if (passed === total && total > 0) return { text: `${passed}/${total}`, tone: "ok" };
	return { text: `${passed}/${total}`, tone: "muted" };
}

export function RunGraphCanvas({
	plan,
	faces,
	selectedStepId,
	onSelectStep,
	focusStepId,
	compact = false,
	paused = false,
	stoppedAt,
}: {
	plan: StructuredPlan;
	faces?: readonly PlanMemberFace[];
	selectedStepId: string | null;
	onSelectStep?: (stepId: string) => void;
	focusStepId?: string | null;
	compact?: boolean;
	paused?: boolean;
	stoppedAt?: string;
}) {
	const { t } = useTranslation();
	const planProposed = plan.state === "proposed";
	const hasRunning = plan.steps.some((s) => s.state === "running" || s.state === "ran");
	const tickNowMs = useVisibleNowMs(hasRunning && !compact && !stoppedAt);
	const nowMs = stoppedAt ? Date.parse(stoppedAt) : tickNowMs;

	const layout = useMemo(() => computeRunGraphLayout(plan.steps, { compact }), [plan.steps, compact]);
	const stepById = useMemo(() => new Map(plan.steps.map((s) => [s.id, s])), [plan.steps]);
	const faceById = useMemo(() => new Map((faces ?? []).map((f) => [f.id, f])), [faces]);
	const changedFeatures = useMemo(
		() => new Set(plan.features.filter((f) => f.relation === "changes").map((f) => f.featureId)),
		[plan.features],
	);

	const wrapRef = useRef<HTMLDivElement>(null);
	const [camera, setCamera] = useState<Camera>({ x: 16, y: 16, zoom: 1 });
	const cameraRef = useRef(camera);
	cameraRef.current = camera;
	const fittedPlanIdRef = useRef<string | null>(null);
	const [panning, setPanning] = useState(false);
	const panOriginRef = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);

	const fitToBounds = useCallback(() => {
		const el = wrapRef.current;
		if (!el || layout.nodes.length === 0) return;
		const bounds = boundsOf(layout.nodes);
		if (!bounds) return;
		const fitted = fitCamera(bounds, { width: el.clientWidth, height: el.clientHeight }, 1, compact ? 16 : 28);
		setCamera(fitted);
	}, [compact, layout.nodes]);

	const jumpToStep = useCallback(
		(stepId: string) => {
			const el = wrapRef.current;
			const node = layout.nodes.find((n) => n.id === stepId);
			if (!el || !node) return;
			const nextZoom = Math.max(cameraRef.current.zoom, 0.9);
			setCamera({
				zoom: nextZoom,
				x: el.clientWidth / 2 - (node.x + node.width / 2) * nextZoom,
				y: el.clientHeight / 2 - (node.y + node.height / 2) * nextZoom,
			});
		},
		[layout.nodes],
	);

	useEffect(() => {
		if (fittedPlanIdRef.current === plan.id) return;
		fittedPlanIdRef.current = plan.id;
		fitToBounds();
	}, [fitToBounds, plan.id]);

	useEffect(() => {
		if (focusStepId) jumpToStep(focusStepId);
	}, [focusStepId, jumpToStep]);

	const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
		if ((e.target as HTMLElement).closest("button, [data-rg-no-pan]")) return;
		e.currentTarget.setPointerCapture(e.pointerId);
		panOriginRef.current = { x: e.clientX, y: e.clientY, cx: camera.x, cy: camera.y };
		setPanning(true);
	};

	const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
		const origin = panOriginRef.current;
		if (!origin) return;
		setCamera((prev) => ({
			...prev,
			x: origin.cx + (e.clientX - origin.x),
			y: origin.cy + (e.clientY - origin.y),
		}));
	};

	const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
		if (panOriginRef.current) {
			panOriginRef.current = null;
			setPanning(false);
			try {
				e.currentTarget.releasePointerCapture(e.pointerId);
			} catch {
				// Ignore release failures when pointer left viewport.
			}
		}
	};

	const onWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
		if (!e.ctrlKey && !e.metaKey) return;
		e.preventDefault();
		const rect = e.currentTarget.getBoundingClientRect();
		const anchor = { x: e.clientX - rect.left, y: e.clientY - rect.top };
		const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
		setCamera((prev) => zoomAt(prev, factor, anchor));
	};

	const zoomBy = (factor: number) => {
		const el = wrapRef.current;
		const anchor = el ? { x: el.clientWidth / 2, y: el.clientHeight / 2 } : { x: 200, y: 120 };
		setCamera((prev) => zoomTo(prev, Math.min(2.2, Math.max(0.35, prev.zoom * factor)), anchor));
	};

	const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
		if ((e.target as HTMLElement).closest("button, input, textarea")) return;
		const panStep = 40;
		switch (e.key) {
			case "ArrowLeft":
				e.preventDefault();
				setCamera((prev) => ({ ...prev, x: prev.x + panStep }));
				break;
			case "ArrowRight":
				e.preventDefault();
				setCamera((prev) => ({ ...prev, x: prev.x - panStep }));
				break;
			case "ArrowUp":
				e.preventDefault();
				setCamera((prev) => ({ ...prev, y: prev.y + panStep }));
				break;
			case "ArrowDown":
				e.preventDefault();
				setCamera((prev) => ({ ...prev, y: prev.y - panStep }));
				break;
			case "+":
			case "=":
				e.preventDefault();
				zoomBy(1.15);
				break;
			case "-":
				e.preventDefault();
				zoomBy(1 / 1.15);
				break;
			case "0":
				e.preventDefault();
				fitToBounds();
				break;
		}
	};

	return (
		<div
			ref={wrapRef}
			tabIndex={compact ? undefined : 0}
			className="rg-canvas-wrap"
			data-compact={compact ? "true" : "false"}
			data-panning={panning ? "true" : "false"}
			data-testid={compact ? "run-graph-compact" : "run-graph-canvas"}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
			onWheel={onWheel}
			onKeyDown={onKeyDown}
		>
			<div
				className="rg-canvas-stage"
				style={{
					width: layout.width,
					height: layout.height,
					transform: `translate3d(${camera.x}px, ${camera.y}px, 0) scale(${camera.zoom})`,
				}}
			>
				<svg width={layout.width} height={layout.height} aria-hidden="true">
					{layout.edges.map((edge) => {
						const fromStep = stepById.get(edge.from);
						const toStep = stepById.get(edge.to);
						const edgeState =
							fromStep && toStep ? stepEdgeState(fromStep, toStep, planProposed, paused) : "wait";
						return (
							<path
								key={edge.key}
								className="rg-edge"
								data-state={edgeState}
								d={edge.path}
							/>
						);
					})}
				</svg>

				{layout.nodes.map((node) => {
					const step = stepById.get(node.id);
					if (!step) return null;
					const face = step.owner ? faceById.get(step.owner) : undefined;
					const tally = checkTally(step, planProposed);
					const dur = compact ? "" : formatStepDuration(step, nowMs);
					const isSelected = selectedStepId === step.id;

					return (
						<button
							key={step.id}
							type="button"
							className="rg-node"
							data-state={planProposed ? "proposed" : step.state}
							data-selected={isSelected ? "true" : "false"}
							data-testid={`run-graph-node-${step.id}`}
							style={{
								left: node.x,
								top: node.y,
								width: node.width,
								height: node.height,
							}}
							onClick={() => onSelectStep?.(step.id)}
						>
							{!compact ? (
								<span className="rg-node-badges">
									{step.requirements.length === 0 ? (
										<span className="rg-rbadge" data-muted="true">
											{t("plans.run.wholePlan")}
										</span>
									) : (
										step.requirements.slice(0, 2).map((ref) => {
											const [fid, rid] = ref.split(/\s+/);
											const isChanged = Boolean(fid && changedFeatures.has(fid));
											return (
												<span key={ref} className="rg-rbadge" data-changed={isChanged ? "true" : "false"}>
													{isChanged ? `${fid} ${rid ?? ""}`.trim() : (rid ?? ref)}
												</span>
											);
										})
									)}
								</span>
							) : null}

							<div className="flex items-center gap-1.5 min-w-0">
								<StepStateGlyph state={step.state} planProposed={planProposed} paused={paused} />
								<span className="font-mono text-caption text-muted-foreground shrink-0">
									{step.position + 1}
								</span>
								<span className="truncate text-xs font-medium text-foreground">{step.title}</span>
							</div>

							<div className="flex items-center gap-1.5 min-w-0">
								{face ? <PlanFace look={face.look} size="xs" /> : null}
								<span
									className={
										tally.tone === "hot"
											? "font-mono text-caption text-[var(--bhq-hot,#ef6461)]"
											: tally.tone === "ok"
												? "font-mono text-caption text-[var(--bhq-ok,#3fc08c)]"
												: "font-mono text-caption text-muted-foreground"
									}
								>
									{tally.text}
								</span>
								<span className="flex-1" />
								{dur ? <span className="font-mono text-caption text-passive">{dur}</span> : null}
							</div>
						</button>
					);
				})}
			</div>

			{!compact ? (
				<div className="rg-canvas-controls" data-rg-no-pan="true">
					<Button
						type="button"
						variant="quiet"
						size="icon-xs"
						aria-label={t("plans.run.zoomOut")}
						onClick={() => zoomBy(1 / 1.2)}
					>
						<ZoomOut className="size-icon-xs" aria-hidden="true" />
					</Button>
					<Button
						type="button"
						variant="quiet"
						size="icon-xs"
						aria-label={t("plans.run.zoomIn")}
						onClick={() => zoomBy(1.2)}
					>
						<ZoomIn className="size-icon-xs" aria-hidden="true" />
					</Button>
					<Button
						type="button"
						variant="quiet"
						size="icon-xs"
						aria-label={t("plans.run.fitGraph")}
						onClick={fitToBounds}
					>
						<Maximize2 className="size-icon-xs" aria-hidden="true" />
					</Button>
				</div>
			) : null}
		</div>
	);
}

function EvidenceIcon({ item, paused }: { item: StepEvidenceItem; paused: boolean }) {
	if (item.status === "run" && !paused) return <PlanSpinner size={12} />;
	if (item.kind === "check") {
		return item.status === "fail" ? (
			<CircleX className="size-icon-sm shrink-0 text-[var(--bhq-hot,#ef6461)]" aria-hidden="true" />
		) : (
			<ShieldCheck className="size-icon-sm shrink-0 text-[var(--bhq-ok,#3fc08c)]" aria-hidden="true" />
		);
	}
	if (item.kind === "command") {
		return <Terminal className="size-icon-sm shrink-0 text-muted-foreground" aria-hidden="true" />;
	}
	if (item.kind === "file") {
		return <FilePen className="size-icon-sm shrink-0 text-muted-foreground" aria-hidden="true" />;
	}
	return <GitCommitHorizontal className="size-icon-sm shrink-0 text-muted-foreground" aria-hidden="true" />;
}

function CheckStateIndicators({
	check,
	onDecide,
	busy,
}: {
	check: StructuredPlanCheck;
	onDecide: (decision: "accept" | "tick") => void;
	busy: boolean;
}) {
	const { t } = useTranslation();
	const ran =
		check.state === "ran" ||
		check.state === "checked" ||
		check.state === "failed" ||
		check.state === "accepted" ||
		Boolean(check.evidence?.startedAt || check.evidence?.activityId);
	const checked = isCheckedState(check.state);
	const failed = check.state === "failed";

	return (
		<div className="flex items-center gap-3 flex-wrap">
			{check.proof ? (
				<span className="inline-flex items-center gap-1 font-mono text-caption text-muted-foreground">
					<Terminal className="size-icon-xs shrink-0" aria-hidden="true" />
					<span>{check.proof}</span>
				</span>
			) : null}
			<span className="flex-1" />
			<span
				className={
					ran
						? "inline-flex items-center gap-1 font-mono text-caption text-[var(--bhq-accent,#5f9dff)]"
						: "inline-flex items-center gap-1 font-mono text-caption text-passive"
				}
				data-check-ran={ran ? "true" : "false"}
			>
				{ran ? <Check className="size-icon-xs" aria-hidden="true" /> : <span className="plans-pending-ring" data-size="sm" />}
				<span>{t("plans.run.stateRan")}</span>
			</span>
			<span
				className={
					checked
						? "inline-flex items-center gap-1 font-mono text-caption text-[var(--bhq-ok,#3fc08c)]"
						: failed
							? "inline-flex items-center gap-1 font-mono text-caption text-[var(--bhq-hot,#ef6461)]"
							: "inline-flex items-center gap-1 font-mono text-caption text-passive"
				}
				data-check-checked={checked ? "true" : "false"}
			>
				{checked ? (
					<CheckCheck className="size-icon-xs" aria-hidden="true" />
				) : failed ? (
					<X className="size-icon-xs" aria-hidden="true" />
				) : (
					<span className="plans-pending-ring" data-size="sm" />
				)}
				<span>{failed ? t("plans.run.stateFailed") : t("plans.run.stateChecked")}</span>
			</span>
			{check.kind === "manual" && !checked ? (
				<Button
					type="button"
					variant="secondary"
					size="xs"
					disabled={busy}
					data-testid={`check-tick-${check.id}`}
					onClick={() => onDecide("tick")}
				>
					{t("plans.run.tickCheck")}
				</Button>
			) : null}
			{failed ? (
				<Button
					type="button"
					variant="quiet"
					size="xs"
					disabled={busy}
					data-testid={`check-accept-${check.id}`}
					onClick={() => onDecide("accept")}
				>
					{t("plans.run.acceptAnyway")}
				</Button>
			) : null}
		</div>
	);
}

export function RunGraphView({
	detail,
	initialStepId,
	onOpenTarget,
	stoppedAt,
}: {
	detail: PlanDetail;
	initialStepId?: string;
	stoppedAt?: string;
	onOpenTarget?: (target: PlansNavTarget) => void;
}) {
	const { t } = useTranslation();
	const client = usePlansClient();
	const queryClient = useQueryClient();
	const plan = detail.structuredPlan!;

	const defaultStepId = useMemo(() => {
		if (initialStepId && plan.steps.some((s) => s.id === initialStepId)) return initialStepId;
		if (plan.state === "proposed") return null;
		const failed = plan.steps.find((s) => s.state === "failed");
		if (failed) return failed.id;
		const running = plan.steps.find((s) => s.state === "running" || s.state === "ran");
		if (running) return running.id;
		return plan.steps[plan.steps.length - 1]?.id ?? null;
	}, [initialStepId, plan.state, plan.steps]);

	const [selectedStepId, setSelectedStepId] = useState<string | null>(defaultStepId);
	const [showReviewPanel, setShowReviewPanel] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);
	const defaultStepIdRef = useRef(defaultStepId);
	defaultStepIdRef.current = defaultStepId;

	useEffect(() => {
		setSelectedStepId(defaultStepIdRef.current);
		setShowReviewPanel(false);
		setActionError(null);
	}, [plan.id, initialStepId]);

	const selectedStep = useMemo(
		() => (selectedStepId ? plan.steps.find((s) => s.id === selectedStepId) ?? null : null),
		[plan.steps, selectedStepId],
	);

	const evidenceQuery = useQuery({
		queryKey: [...PLANS_QUERY_ROOT, "evidence", detail.id, selectedStep?.id ?? ""],
		queryFn: ({ signal }) =>
			client.getStepEvidence
				? client.getStepEvidence(detail.id, selectedStep!.id, { signal })
				: Promise.resolve({ planId: detail.id, stepId: selectedStep!.id, costNanos: 0, inputTokens: 0, outputTokens: 0, items: [] }),
		enabled: Boolean(selectedStep && plan.state !== "proposed"),
		staleTime: 10_000,
	});

	const invalidate = () => {
		void queryClient.invalidateQueries({ queryKey: planDetailKey(detail.id) });
		void queryClient.invalidateQueries({ queryKey: PLANS_QUERY_ROOT });
	};

	const actionCallbacks = {
		onSuccess: () => {
			setActionError(null);
			invalidate();
		},
		onError: (err: unknown) => setActionError(apiErrorMessage(err)),
	};

	const approveMutation = useMutation({
		mutationFn: async () => {
			if (client.approveStructuredPlan) await client.approveStructuredPlan(detail.id);
		},
		...actionCallbacks,
	});

	const decideMutation = useMutation({
		mutationFn: async ({ checkId, decision }: { checkId: string; decision: "accept" | "tick" }) => {
			if (client.decideStructuredCheck) await client.decideStructuredCheck(detail.id, checkId, decision);
		},
		...actionCallbacks,
	});

	const sendBackMutation = useMutation({
		mutationFn: async ({ stepId, note }: { stepId: string; note?: string }) => {
			if (client.sendBackStructuredStep) await client.sendBackStructuredStep(detail.id, stepId, note);
		},
		...actionCallbacks,
	});

	const failedStep = useMemo(() => plan.steps.find((s) => s.state === "failed") ?? null, [plan.steps]);
	const firstFailedCheck = useMemo(
		() => failedStep?.checks.find((c) => c.state === "failed") ?? null,
		[failedStep],
	);

	const counts = useMemo(() => {
		let checked = 0;
		let running = 0;
		let failed = 0;
		let todo = 0;
		for (const st of plan.steps) {
			if (isCheckedState(st.state)) checked += 1;
			else if (st.state === "running" || st.state === "ran") running += 1;
			else if (st.state === "failed") failed += 1;
			else todo += 1;
		}
		return { checked, running, failed, todo };
	}, [plan.steps]);

	const specsClient = useSpecsClient();
	const draftFeature = useMemo(() => plan.features.find((f) => f.relation === "adds" && f.draft), [plan.features]);
	const parsedDraftQuery = useQuery({
		queryKey: ["specs", "parse-draft", draftFeature?.featureId ?? "", draftFeature?.draft ?? ""],
		queryFn: ({ signal }) => specsClient.parseMarkdown!(draftFeature!.draft ?? "", signal),
		enabled: Boolean(draftFeature?.draft && specsClient.parseMarkdown),
		staleTime: Number.POSITIVE_INFINITY,
	});
	const parsedDraft = parsedDraftQuery.data?.doc ?? null;

	const faceById = useMemo(() => new Map((detail.faces ?? []).map((f) => [f.id, f])), [detail.faces]);
	const stepNumberById = useMemo(() => new Map(plan.steps.map((s) => [s.id, s.position + 1])), [plan.steps]);

	return (
		<div className="rg-root" data-testid="run-graph-view" data-plan-state={plan.state}>
			{/* Segmented progress bar */}
			<div className="rg-pbar" data-testid="run-graph-progress">
				<div className="rg-seg" aria-hidden="true">
					{plan.steps.map((st) => (
						<i key={st.id} data-state={plan.state === "proposed" ? "proposed" : st.state} />
					))}
				</div>
				<div className="rg-summary">
					{plan.state === "proposed" ? (
						<b data-tone="warn">{t("plans.run.waitingForYes")}</b>
					) : (
						<>
							{counts.checked > 0 ? <b data-tone="ok">{t("plans.run.countChecked", { count: counts.checked })}</b> : null}
							{counts.running > 0 ? <b data-tone="accent">{t("plans.run.countRunning", { count: counts.running })}</b> : null}
							{counts.failed > 0 ? <b data-tone="hot">{t("plans.run.countFailed", { count: counts.failed })}</b> : null}
							{counts.todo > 0 ? <b>{t("plans.run.countTodo", { count: counts.todo })}</b> : null}
						</>
					)}
				</div>
			</div>

			{/* Features bar */}
			{plan.features.length > 0 ? (
				<div className="rg-fbar" data-testid="run-graph-features-bar">
					<span className="rg-fbar-label">
						<Layers className="size-icon-xs" aria-hidden="true" />
						<span>{t("plans.run.featuresLabel")}</span>
					</span>
					{plan.features.map((feat) => {
						const reqComplete = new Map<string, boolean>();
						for (const st of plan.steps) {
							const stepDone = isCheckedState(st.state);
							for (const ref of [...st.requirements, ...st.checks.map((ck) => ck.requirement)]) {
								if (ref?.startsWith(`${feat.featureId} `)) {
									reqComplete.set(ref, (reqComplete.get(ref) ?? true) && stepDone);
								}
							}
						}
						const reqEntries = [...reqComplete.entries()];
						const checkedCount = reqEntries.filter(([, done]) => done).length;
						return (
							<span key={feat.featureId} className="rg-fpill" data-relation={feat.relation}>
								<span className="font-mono text-caption text-muted-foreground">
									{feat.relation === "adds" ? t("plans.run.relationAdds") : t("plans.run.relationChanges")}
								</span>
								<span className="rg-fid">{feat.featureId}</span>
								{feat.relation === "adds" && plan.state === "proposed" ? (
									<Badge variant="outline">{t("plans.run.newSpecDraft")}</Badge>
								) : null}
								{reqEntries.length > 0 && plan.state !== "proposed" ? (
									<>
										<span className="rg-req-strip" aria-hidden="true">
											{reqEntries.map(([ref, done]) => (
												<i key={ref} data-state={done ? "checked" : "pending"} />
											))}
										</span>
										<span className="font-mono text-caption text-muted-foreground">
											{t("plans.run.requirementsProgress", { checked: checkedCount, total: reqEntries.length })}
										</span>
									</>
								) : null}
							</span>
						);
					})}
				</div>
			) : null}

			{actionError ? (
				<div
					role="alert"
					data-testid="run-graph-action-error"
					className="rounded-sm border border-[var(--bhq-hot,#ef6461)] px-3 py-2 text-xs text-foreground"
				>
					{actionError}
				</div>
			) : null}

			{/* Banners */}
			{plan.state === "proposed" ? (
				<div className="rg-banner" data-tone="amber" data-testid="run-graph-waiting-banner">
					<FileText className="size-icon-lg shrink-0 text-[var(--bhq-warn,#f0a640)]" aria-hidden="true" />
					<div className="rg-banner-text">
						<strong className="text-sm font-medium text-foreground">{t("plans.run.waitingBannerTitle")}</strong>
						<span className="text-xs text-muted-foreground">
							{t("plans.run.waitingBannerBody", { steps: plan.steps.length, features: plan.features.length })}
						</span>
					</div>
					<div className="rg-banner-actions">
						{detail.projectId && detail.jobId && onOpenTarget ? (
							<Button
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => onOpenTarget({ kind: "room", projectId: detail.projectId!, jobId: detail.jobId! })}
							>
								<MessageSquare className="size-icon-sm" aria-hidden="true" />
								<span>{t("plans.run.changePlan")}</span>
							</Button>
						) : null}
						<Button
							type="button"
							variant="primary"
							size="sm"
							disabled={approveMutation.isPending}
							data-testid="run-graph-approve"
							onClick={() => approveMutation.mutate()}
						>
							<Check className="size-icon-sm" aria-hidden="true" />
							<span>
								{draftFeature ? t("plans.run.approvePlanAndSpec") : t("plans.run.approvePlan")}
							</span>
						</Button>
					</div>
				</div>
			) : null}

			{detail.pendingChangePlan ? (
				<div className="rg-banner" data-tone="amber" data-testid="run-graph-pending-change-banner">
					<Info className="size-icon-lg shrink-0 text-[var(--bhq-warn,#f0a640)]" aria-hidden="true" />
					<div className="rg-banner-text">
						<strong className="text-sm font-medium text-foreground">{t("plans.run.changeProposedTitle")}</strong>
						<span className="text-xs text-muted-foreground">{detail.pendingChangePlan.title}</span>
					</div>
					<div className="rg-banner-actions">
						<Button
							type="button"
							variant="primary"
							size="sm"
							disabled={approveMutation.isPending}
							data-testid="run-graph-approve-change"
							onClick={() => approveMutation.mutate()}
						>
							{t("plans.run.approveChange")}
						</Button>
					</div>
				</div>
			) : null}

			{failedStep && firstFailedCheck ? (
				<div className="rg-banner" data-tone="hot" data-testid="run-graph-failed-banner">
					<CircleX className="size-icon-lg shrink-0 text-[var(--bhq-hot,#ef6461)]" aria-hidden="true" />
					<div className="rg-banner-text">
						<strong className="text-sm font-medium text-foreground">
							{t("plans.run.failedBannerTitle", { step: failedStep.position + 1 })}
						</strong>
						<span className="text-xs text-muted-foreground">
							{firstFailedCheck.text}
							{firstFailedCheck.evidence?.reportedValue ? ` · ${firstFailedCheck.evidence.reportedValue}` : ""}
							{firstFailedCheck.limit ? ` · limit ${firstFailedCheck.limit}` : ""}
						</span>
					</div>
					<div className="rg-banner-actions">
						<Button
							type="button"
							variant="quiet"
							size="sm"
							disabled={decideMutation.isPending}
							data-testid="run-graph-accept-anyway"
							onClick={() => decideMutation.mutate({ checkId: firstFailedCheck.id, decision: "accept" })}
						>
							{t("plans.run.acceptAnyway")}
						</Button>
						{detail.projectId && detail.sessionId && onOpenTarget ? (
							<Button
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => onOpenTarget({ kind: "session", projectId: detail.projectId!, sessionId: detail.sessionId! })}
							>
								<Terminal className="size-icon-sm" aria-hidden="true" />
								<span>{t("plans.run.openOwnerChat")}</span>
							</Button>
						) : null}
						<Button
							type="button"
							variant="primary"
							size="sm"
							disabled={sendBackMutation.isPending}
							data-testid="run-graph-send-back"
							onClick={() => sendBackMutation.mutate({ stepId: failedStep.id })}
						>
							<Undo2 className="size-icon-sm" aria-hidden="true" />
							<span>{t("plans.run.sendBack")}</span>
						</Button>
					</div>
				</div>
			) : null}

			{plan.state === "finished" ? (
				<div className="rg-banner" data-tone="ok" data-testid="run-graph-finished-banner">
					<CheckCheck className="size-icon-lg shrink-0 text-[var(--bhq-ok,#3fc08c)]" aria-hidden="true" />
					<div className="rg-banner-text">
						<strong className="text-sm font-medium text-foreground">
							{t("plans.run.finishedBannerTitle", { count: plan.steps.length })}
						</strong>
						<span className="text-xs text-muted-foreground">
							{detail.latestReview?.summary || t("plans.run.finishedBannerBody")}
						</span>
					</div>
					<div className="rg-banner-actions">
						{detail.latestReview ? (
							<Button
								type="button"
								variant="secondary"
								size="sm"
								data-testid="run-graph-read-review"
								onClick={() => setShowReviewPanel((prev) => !prev)}
							>
								<ScanSearch className="size-icon-sm" aria-hidden="true" />
								<span>{t("plans.run.readReview")}</span>
							</Button>
						) : null}
						{detail.projectId && detail.sessionId && onOpenTarget ? (
							<Button
								type="button"
								variant="primary"
								size="sm"
								onClick={() => onOpenTarget({ kind: "session", projectId: detail.projectId!, sessionId: detail.sessionId! })}
							>
								<GitPullRequest className="size-icon-sm" aria-hidden="true" />
								<span>{t("plans.run.openSession")}</span>
							</Button>
						) : null}
					</div>
				</div>
			) : null}

			{/* Graph */}
			<RunGraphCanvas
				plan={plan}
				faces={detail.faces}
				selectedStepId={selectedStepId}
				focusStepId={initialStepId}
				paused={Boolean(stoppedAt)}
				stoppedAt={stoppedAt}
				onSelectStep={(stepId) => {
					setShowReviewPanel(false);
					setSelectedStepId((prev) => (prev === stepId && plan.state === "proposed" ? null : stepId));
				}}
			/>

			{/* Detail Panel: drafted spec while waiting (no step selected), review panel, or picked step */}
			{showReviewPanel && detail.latestReview ? (
				<BridgePanel tone="default" data-testid="run-graph-review-panel">
					<div className="flex flex-col gap-3 p-4">
						<div className="flex items-center gap-2">
							<ScanSearch className="size-icon-md text-[var(--bhq-ok,#3fc08c)]" aria-hidden="true" />
							<h3 className="text-sm font-medium text-foreground">{t("plans.run.reviewerPassTitle")}</h3>
							<Badge variant="outline">{detail.latestReview.verdict}</Badge>
						</div>
						{detail.latestReview.summary ? (
							<p className="text-xs text-muted-foreground">{detail.latestReview.summary}</p>
						) : null}
						{detail.latestReview.notes.length > 0 ? (
							<div className="flex flex-col gap-2">
								{detail.latestReview.notes.map((note, idx) => (
									<div key={idx} className="rg-ev-row">
										<Info className="size-icon-sm shrink-0 text-[var(--bhq-warn,#f0a640)]" aria-hidden="true" />
										<Badge variant="outline">{note.kind}</Badge>
										<span className="text-xs text-foreground">{note.text}</span>
									</div>
								))}
							</div>
						) : null}
					</div>
				</BridgePanel>
			) : plan.state === "proposed" && !selectedStep && draftFeature ? (
				<BridgePanel tone="default" data-testid="run-graph-draft-spec-panel">
					<div className="flex flex-col gap-4 p-4">
						<div className="flex items-center gap-2 flex-wrap">
							<FilePen className="size-icon-md text-[var(--bhq-warn,#f0a640)]" aria-hidden="true" />
							<span className="rg-fid">{parsedDraft?.id ?? draftFeature.featureId}</span>
							<h3 className="text-subtitle font-normal text-foreground">{parsedDraft?.title ?? plan.title}</h3>
							<Badge variant="outline">{t("plans.run.newSpecDraft")}</Badge>
							<span className="flex-1" />
							{draftFeature.path ? (
								<span className="font-mono text-caption text-muted-foreground">{draftFeature.path}</span>
							) : null}
						</div>
						<div className="rg-detail-grid">
							<div>
								<div className="rg-col-title">{t("plans.run.draftWhy")}</div>
								<p className="text-xs text-foreground leading-relaxed">{parsedDraft?.why || plan.why}</p>
							</div>
							<div>
								<div className="rg-col-title">{t("plans.run.draftRequirements")}</div>
								{(parsedDraft?.requirements ?? []).map((req) => (
									<div key={req.id} className="rg-ev-row">
										<span className="rg-fid">{req.id}</span>
										<span className="flex-1 text-xs text-foreground">{req.text}</span>
									</div>
								))}
							</div>
							<div>
								<div className="rg-col-title">{t("plans.run.withYourYes")}</div>
								<div className="rg-kv">
									<span className="text-muted-foreground">{parsedDraft?.id ?? draftFeature.featureId}</span>
									<span className="text-foreground">{t("plans.run.writtenToSpecs")}</span>
								</div>
								<div className="rg-kv">
									<span className="text-muted-foreground">{t("plans.run.planLabel")}</span>
									<span className="text-foreground">{t("plans.run.startsOnApprove")}</span>
								</div>
							</div>
						</div>
					</div>
				</BridgePanel>
			) : selectedStep ? (
				<BridgePanel tone="default" data-testid="run-graph-step-detail">
					<div className="flex flex-col gap-4 p-4">
						<div className="flex items-center gap-2 flex-wrap">
							<StepStateGlyph state={selectedStep.state} planProposed={plan.state === "proposed"} paused={Boolean(stoppedAt)} />
							<span className="font-mono text-xs text-muted-foreground">
								{t("plans.run.stepNumber", { n: selectedStep.position + 1 })}
							</span>
							<h3 className="text-subtitle font-normal text-foreground">{selectedStep.title}</h3>
							<span className="flex-1" />
							{selectedStep.requirements.length > 0 ? (
								<span className="font-mono text-caption text-muted-foreground">
									{t("plans.run.delivers", { refs: selectedStep.requirements.join(", ") })}
								</span>
							) : null}
						</div>

						<div className="rg-detail-grid">
							{/* Done when checks */}
							<div>
								<div className="rg-col-title">{t("plans.run.doneWhen")}</div>
								{selectedStep.checks.map((ck) => (
									<div key={ck.id} className="rg-check-row" data-testid={`run-graph-check-${ck.id}`}>
										<div className="flex items-center gap-2">
											{ck.requirement ? <span className="rg-fid">{ck.requirement.split(/\s+/)[1] ?? ck.requirement}</span> : null}
											<span className="flex-1 text-xs text-foreground">{ck.text}</span>
											{ck.evidence?.reportedValue ? (
												<span
													className={
														ck.state === "failed"
															? "font-mono text-caption text-[var(--bhq-hot,#ef6461)]"
															: "font-mono text-caption text-muted-foreground"
													}
												>
													{ck.evidence.reportedValue}
													{ck.limit ? ` · limit ${ck.limit}` : ""}
												</span>
											) : null}
										</div>
										<CheckStateIndicators
											check={ck}
											busy={decideMutation.isPending}
											onDecide={(decision) => decideMutation.mutate({ checkId: ck.id, decision })}
										/>
									</div>
								))}
							</div>

							{/* What it did (evidence) */}
							<div>
								<div className="rg-col-title">{t("plans.run.whatItDid")}</div>
								{plan.state === "proposed" ? (
									<p className="text-xs text-muted-foreground">{t("plans.run.noEvidenceYet")}</p>
								) : (evidenceQuery.data?.items.length ?? 0) === 0 ? (
									<p className="text-xs text-muted-foreground">{t("plans.run.noEvidenceYet")}</p>
								) : (
									evidenceQuery.data!.items.slice(0, 8).map((item, idx) => (
										<div key={idx} className="rg-ev-row">
											<EvidenceIcon item={item} paused={Boolean(stoppedAt)} />
											<span className="flex-1 truncate text-xs text-foreground">{item.title}</span>
											{item.subtitle ? (
												<span className="font-mono text-caption text-muted-foreground shrink-0">
													{item.subtitle}
												</span>
											) : null}
										</div>
									))
								)}
							</div>

							{/* Step metadata */}
							<div>
								<div className="rg-col-title">{t("plans.run.stepMeta")}</div>
								<div className="rg-kv">
									<span className="text-muted-foreground">{t("plans.run.metaOwner")}</span>
									<span className="inline-flex items-center gap-1.5 text-foreground">
										{selectedStep.owner && faceById.get(selectedStep.owner) ? (
											<PlanFace look={faceById.get(selectedStep.owner)!.look} size="xs" />
										) : null}
										<span>{faceById.get(selectedStep.owner ?? "")?.name ?? selectedStep.owner ?? "—"}</span>
									</span>
								</div>
								<div className="rg-kv">
									<span className="text-muted-foreground">{t("plans.run.metaNeeds")}</span>
									<span className="font-mono text-caption text-foreground">
										{selectedStep.needs.length > 0
											? selectedStep.needs.map((id) => `#${stepNumberById.get(id) ?? id}`).join(", ")
											: t("plans.run.needsNone")}
									</span>
								</div>
								<div className="rg-kv">
									<span className="text-muted-foreground">{t("plans.run.metaState")}</span>
									<span className="text-foreground">{plan.state === "proposed" ? "proposed" : selectedStep.state}</span>
								</div>
								{selectedStep.timeFromFirstActivity ? (
									<div className="rg-kv">
										<span className="text-muted-foreground">{t("plans.run.metaTime")}</span>
										<span className="text-caption text-muted-foreground">{t("plans.run.timeFromFirstActivity")}</span>
									</div>
								) : null}
								<div className="rg-kv">
									<span className="text-muted-foreground">{t("plans.run.metaTries")}</span>
									<span className="font-mono text-caption text-foreground">{selectedStep.tries}</span>
								</div>
							</div>
						</div>
					</div>
				</BridgePanel>
			) : null}
		</div>
	);
}
