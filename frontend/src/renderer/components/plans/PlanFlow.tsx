// Fork addition (Plans). DAG flowchart renderer for Claude Code task lists
// laid out in columns by topological depth from blockedBy edges, with SVG bezier
// connectors and graceful fallback to a plain list on cycles or missing IDs.

import { useMemo } from "react";
import { CornerDownRight, GitFork } from "../app-icons";
import { useTranslation } from "react-i18next";
import { formatStepDuration } from "../../lib/plans/plans-duration";
import type { PlanEdge, PlanTimedStep } from "../../lib/plans/plans-types";
import { PlanChain } from "./PlanChain";
import { PlanDoneCircle, PlanSpinner } from "./PlanGlyphs";

const NODE_W = 192;
const NODE_H = 96;
const COL_STEP = 222;
const ROW_STEP = 150;
const PAD_LEFT = 28;
const PAD_TOP = 64;

export interface PlanFlowProps {
	steps: PlanTimedStep[];
	edges?: PlanEdge[];
	cycleDetected?: boolean;
	graphNote?: string;
	selectedIndex?: number | null;
	onSelectStep?: (step: PlanTimedStep) => void;
	nowMs: number;
}

interface PositionedNode {
	step: PlanTimedStep;
	id: string;
	col: number;
	x: number;
	y: number;
	inCount: number;
	parents: string[];
}

export function layoutTaskFlow(steps: PlanTimedStep[], edges: PlanEdge[]): {
	nodes: PositionedNode[];
	byId: Map<string, PositionedNode>;
	width: number;
	height: number;
	parallelCol: { col: number; x: number; y: number } | null;
	joinNode: PositionedNode | null;
} {
	const ids = steps.map((s) => s.taskId || String(s.index));
	const stepById = new Map<string, PlanTimedStep>();
	const parentsMap = new Map<string, string[]>();
	const childrenMap = new Map<string, string[]>();

	for (let i = 0; i < steps.length; i++) {
		stepById.set(ids[i], steps[i]);
		parentsMap.set(ids[i], []);
		childrenMap.set(ids[i], []);
	}
	for (const e of edges) {
		if (!stepById.has(e.fromId) || !stepById.has(e.toId)) continue;
		parentsMap.get(e.toId)?.push(e.fromId);
		childrenMap.get(e.fromId)?.push(e.toId);
	}

	// Longest-path depth per node (DAG guaranteed when cycleDetected is false).
	const depth = new Map<string, number>();
	const computeDepth = (id: string, visiting: Set<string>): number => {
		const cached = depth.get(id);
		if (cached !== undefined) return cached;
		if (visiting.has(id)) return 0;
		visiting.add(id);
		let maxParent = -1;
		for (const p of parentsMap.get(id) ?? []) {
			maxParent = Math.max(maxParent, computeDepth(p, visiting));
		}
		visiting.delete(id);
		const d = maxParent + 1;
		depth.set(id, d);
		return d;
	};
	for (const id of ids) {
		computeDepth(id, new Set());
	}

	const cols = new Map<number, string[]>();
	let maxCol = 0;
	let maxColHeight = 1;
	for (const id of ids) {
		const c = depth.get(id) ?? 0;
		maxCol = Math.max(maxCol, c);
		const arr = cols.get(c) ?? [];
		arr.push(id);
		cols.set(c, arr);
		maxColHeight = Math.max(maxColHeight, arr.length);
	}

	const totalInnerH = (maxColHeight - 1) * ROW_STEP + NODE_H;
	const nodes: PositionedNode[] = [];
	const byId = new Map<string, PositionedNode>();

	let parallelCol: { col: number; x: number; y: number } | null = null;
	let joinNode: PositionedNode | null = null;

	for (let c = 0; c <= maxCol; c++) {
		const colIds = cols.get(c) ?? [];
		const colH = (colIds.length - 1) * ROW_STEP + NODE_H;
		const offsetY = Math.round((totalInnerH - colH) / 2);
		const x = PAD_LEFT + c * COL_STEP;

		let runningInCol = 0;
		for (let r = 0; r < colIds.length; r++) {
			const id = colIds[r];
			const step = stepById.get(id)!;
			if (step.status === "in_progress") runningInCol++;
			const parents = parentsMap.get(id) ?? [];
			const node: PositionedNode = {
				step,
				id,
				col: c,
				x,
				y: PAD_TOP + offsetY + r * ROW_STEP,
				inCount: parents.length,
				parents,
			};
			nodes.push(node);
			byId.set(id, node);
			if (!joinNode && parents.length >= 2) {
				joinNode = node;
			}
		}
		if (!parallelCol && runningInCol >= 2) {
			parallelCol = { col: c, x: x + 2, y: PAD_TOP + offsetY - 30 };
		}
	}

	const width = PAD_LEFT * 2 + maxCol * COL_STEP + NODE_W;
	const height = PAD_TOP + totalInnerH + 40;
	return { nodes, byId, width, height, parallelCol, joinNode };
}

export function PlanFlow({
	steps,
	edges = [],
	cycleDetected = false,
	graphNote,
	selectedIndex,
	onSelectStep,
	nowMs,
}: PlanFlowProps) {
	const { t } = useTranslation();

	const shouldFallback = cycleDetected || Boolean(graphNote) || edges.length === 0;

	const layout = useMemo(
		() => (shouldFallback ? null : layoutTaskFlow(steps, edges)),
		[shouldFallback, steps, edges],
	);

	if (shouldFallback || !layout) {
		const noteText =
			graphNote === "cycle"
				? t("plans.flow.cycleNote")
				: graphNote === "missing_dep"
					? t("plans.flow.missingDepNote")
					: graphNote || cycleDetected
						? t("plans.flow.fallbackNote")
						: "";
		return (
			<div data-testid="plan-flow-fallback">
				{noteText ? (
					<div className="plans-changed-banner">
						<span>{noteText}</span>
					</div>
				) : null}
				<PlanChain
					steps={steps}
					selectedIndex={selectedIndex}
					onSelectStep={onSelectStep}
					nowMs={nowMs}
				/>
			</div>
		);
	}

	return (
		<div className="plans-flow-wrap" data-testid="plan-flow">
			<div className="relative" style={{ width: layout.width, height: layout.height }}>
				<svg
					className="pointer-events-none absolute left-0 top-0"
					width={layout.width}
					height={layout.height}
					aria-hidden="true"
				>
					{edges.map((edge) => {
						const from = layout.byId.get(edge.fromId);
						const to = layout.byId.get(edge.toId);
						if (!from || !to) return null;
						const x1 = from.x + NODE_W;
						const y1 = from.y + NODE_H / 2;
						const x2 = to.x - 2;
						const y2 = to.y + NODE_H / 2;
						const mx = Math.round((x1 + x2) / 2);

						const isDone = from.step.status === "completed";
						const isActive = from.step.status === "in_progress";
						const stroke = isActive
							? "rgba(96, 165, 250, 0.7)"
							: isDone
								? "var(--plans-edge-done)"
								: "var(--plans-edge-pending)";
						const dash = isDone ? undefined : "4 4";

						return (
							<g key={`${edge.fromId}->${edge.toId}`}>
								<path
									d={`M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`}
									fill="none"
									stroke={stroke}
									strokeWidth="1.6"
									strokeDasharray={dash}
								/>
								<path
									d={`M${x2 - 6} ${y2 - 4} L${x2} ${y2} L${x2 - 6} ${y2 + 4}`}
									fill="none"
									stroke={stroke}
									strokeWidth="1.6"
								/>
							</g>
						);
					})}
				</svg>

				{layout.parallelCol ? (
					<div
						className="absolute flex items-center gap-1.5 text-[11.5px]"
						style={{ left: layout.parallelCol.x, top: layout.parallelCol.y, color: "var(--plans-text-muted)" }}
						data-testid="plan-flow-parallel-label"
					>
						<GitFork aria-hidden="true" size={12} strokeWidth={2.4} />
						<span>{t("plans.flow.parallel")}</span>
					</div>
				) : null}

				{layout.joinNode ? (
					<div
						className="absolute flex items-center gap-1.5 text-[11.5px]"
						style={{ left: layout.joinNode.x + 2, top: layout.joinNode.y - 30, color: "var(--plans-text-muted)" }}
						data-testid="plan-flow-join-label"
					>
						<CornerDownRight aria-hidden="true" size={12} strokeWidth={2.4} />
						<span>
							{t("plans.flow.waitsFor", {
								ids: layout.joinNode.parents.map((p) => `#${p}`).join(" and "),
							})}
						</span>
					</div>
				) : null}

				{layout.nodes.map((node) => {
					const { step } = node;
					const duration = formatStepDuration(step.startedAt, step.endedAt, nowMs);
					const isSelected = selectedIndex === step.index;
					return (
						<button
							key={node.id}
							type="button"
							className="plans-flow-node"
							data-testid={`plan-flow-node-${node.id}`}
							data-status={step.status}
							data-selected={isSelected ? "true" : undefined}
							style={{ left: node.x, top: node.y }}
							onClick={() => onSelectStep?.(step)}
						>
							<div className="flex items-center gap-1.5 text-[11px]" style={{ color: "var(--plans-text-faint)" }}>
								<span className="inline-grid place-items-center" aria-hidden="true">
									{step.status === "completed" ? (
										<PlanDoneCircle size="sm" />
									) : step.status === "in_progress" ? (
										<PlanSpinner size={13} strokeWidth={2.4} />
									) : (
										<span className="plans-pending-ring" data-size="sm" />
									)}
								</span>
								<span>#{node.id}</span>
								{duration ? <span className="plans-num ml-auto">{duration}</span> : null}
							</div>
							<div
								className="mt-2 text-[13px] leading-[1.35]"
								style={{
									fontWeight: step.status === "in_progress" ? 500 : 450,
									color: step.status === "completed" ? "var(--plans-text-muted)" : "var(--plans-text)",
								}}
							>
								{step.text}
							</div>
							{step.status === "in_progress" && step.activeForm ? (
								<div className="mt-1.5 text-[11.5px] font-[450]" style={{ color: "var(--plans-working-text)" }}>
									{step.activeForm}
								</div>
							) : null}
						</button>
					);
				})}
			</div>

			<div
				className="mt-3 max-w-[820px] pl-7 text-[12px] font-[450] leading-[1.5]"
				style={{ color: "var(--plans-text-faint)" }}
			>
				{t("plans.flow.legend")}
			</div>
		</div>
	);
}
