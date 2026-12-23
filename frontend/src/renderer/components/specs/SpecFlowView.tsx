// Fork addition (Specs): the feature's journey as lanes of clickable steps, or tiles of its parts when it has no journey.
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { flowLaneGeometry, type SpecFlow, type SpecFlowLane, type SpecFlowNode } from "../../lib/specs/spec-flow";
import type { SpecFeatureView } from "../../lib/specs/spec-view";
import { Pressable } from "../ui/pressable";
import { GapMark } from "./SpecStatus";

function useWidth() {
	const ref = useRef<HTMLDivElement | null>(null);
	const [width, setWidth] = useState(0);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		const read = () => setWidth(el.clientWidth);
		read();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(read);
		observer.observe(el);
		return () => observer.disconnect();
	}, []);
	return { ref, width };
}

export function SpecFlowView({
	flow,
	view,
	stepId,
	ruleId,
	onStep,
}: {
	flow: SpecFlow;
	view: SpecFeatureView;
	stepId: string | null;
	ruleId: string | null;
	onStep: (node: SpecFlowNode) => void;
}) {
	const { ref, width } = useWidth();
	return (
		<div className="sp-flow" data-testid="spec-flow">
			<div ref={ref}>
				{flow.lanes.map((lane, i) => (
					<Lane key={i} lane={lane} width={width} view={view} stepId={stepId} ruleId={ruleId} onStep={onStep} />
				))}
			</div>
		</div>
	);
}

function Lane({
	lane,
	width,
	view,
	stepId,
	ruleId,
	onStep,
}: {
	lane: SpecFlowLane;
	width: number;
	view: SpecFeatureView;
	stepId: string | null;
	ruleId: string | null;
	onStep: (node: SpecFlowNode) => void;
}) {
	const { t } = useTranslation();
	const arrow = useId();
	const shape = flowLaneGeometry(lane, width);
	return (
		<div className="sp-lane" style={{ width: shape.width }}>
			{lane.name ? <div className="sp-lane-name">{lane.name}</div> : null}
			<div className="sp-lane-canvas" style={{ height: shape.height }}>
				<svg aria-hidden="true">
					<defs>
						<marker id={arrow} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto">
							<path className="sp-arrow" d="M0 0L8 4L0 8z" />
						</marker>
					</defs>
					{shape.paths.map((p) => (
						<path key={p.key} className="sp-edge" data-kind={p.kind} d={p.d} markerEnd={`url(#${arrow})`} />
					))}
				</svg>
				{lane.nodes.map((node) => {
					const box = shape.boxes.get(node.id)!;
					const on = stepId ? stepId === node.id : Boolean(ruleId && node.rules.includes(ruleId));
					const gap = view.rules.some((r) => r.gap && node.rules.includes(r.id));
					return (
						<Pressable
							key={node.id}
							className="sp-node"
							data-problem={node.problem}
							data-on={on}
							aria-pressed={on}
							data-testid={`spec-step-${node.id}`}
							title={node.note ? `${node.label} (${node.note})` : node.label}
							style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
							onClick={() => onStep(node)}
						>
							<span className="sp-node-label">{node.label}</span>
							{gap ? <GapMark label={t("specs.flow.hasGap")} /> : null}
						</Pressable>
					);
				})}
			</div>
		</div>
	);
}

export function SpecPartTiles({ view, partId, onPart }: { view: SpecFeatureView; partId: string | null; onPart: (id: string) => void }) {
	const { t } = useTranslation();
	return (
		<div className="sp-tiles" data-testid="spec-part-tiles">
			{view.parts.map((p) => {
				const gaps = p.rules.filter((r) => r.gap).length;
				return (
					<Pressable key={p.id} className="sp-tile" data-on={partId === p.id} aria-pressed={partId === p.id} onClick={() => onPart(p.id)}>
						<b>{p.name ?? t("specs.tree.otherRules")}</b>
						<span className="sp-tag">
							{t("specs.count.rules", { count: p.rules.length })}
							{gaps > 0 ? (
								<>
									<GapMark label={t("specs.flow.hasGap")} /> {gaps}
								</>
							) : null}
						</span>
					</Pressable>
				);
			})}
		</div>
	);
}
