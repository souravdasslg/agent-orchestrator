// Fork addition (Specs): interactive dagre feature graph (part_of, needs, replaces, recheck).
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, FileText, RefreshCw } from "../app-icons";
import { computeDagLayout, type DagEdgeInput } from "../../lib/plans/run-graph-layout";
import { hasFeatureRecheck } from "../../lib/specs/spec-recheck";
import type { SpecTreeEntry } from "../../lib/specs/specs-types";
import { BridgePanel } from "../fork/BridgePanel";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";

interface TypedEdge extends DagEdgeInput {
	kind: "part_of" | "needs" | "replaces";
	recheck: boolean;
}

export function SpecGraphView({
	features,
	selectedFeatureId,
	onSelectFeature,
	onOpenFeature,
	onDismissRecheck,
}: {
	features: readonly SpecTreeEntry[];
	selectedFeatureId: string | null;
	onSelectFeature: (featureId: string) => void;
	onOpenFeature: (feature: SpecTreeEntry) => void;
	onDismissRecheck: (featureId: string) => void;
}) {
	const { t } = useTranslation();

	const byId = useMemo(() => new Map(features.map((f) => [f.featureId, f])), [features]);

	const { layout, edgeMeta } = useMemo(() => {
		const nodes = features.map((f) => ({ id: f.featureId }));
		const edges: TypedEdge[] = [];
		const meta = new Map<string, TypedEdge>();

		for (const f of features) {
			if (f.partOf && byId.has(f.partOf)) {
				const edge: TypedEdge = { key: `${f.featureId}->${f.partOf}:part_of`, from: f.partOf, to: f.featureId, kind: "part_of", recheck: false };
				edges.push(edge);
				meta.set(edge.key!, edge);
			}
			for (const dep of f.needs) {
				if (!byId.has(dep)) continue;
				const edge: TypedEdge = {
					key: `${f.featureId}->${dep}:needs`,
					from: dep,
					to: f.featureId,
					kind: "needs",
					recheck: Boolean(f.recheckReason),
				};
				edges.push(edge);
				meta.set(edge.key!, edge);
			}
			for (const rep of f.replaces) {
				if (!byId.has(rep)) continue;
				const edge: TypedEdge = { key: `${f.featureId}->${rep}:replaces`, from: rep, to: f.featureId, kind: "replaces", recheck: false };
				edges.push(edge);
				meta.set(edge.key!, edge);
			}
		}

		const laid = computeDagLayout(nodes, edges, {
			rankdir: "LR",
			nodeWidth: 196,
			nodeHeight: 62,
			nodesep: 38,
			ranksep: 68,
			paddingX: 28,
			paddingY: 28,
		});
		return { layout: laid, edgeMeta: meta };
	}, [byId, features]);

	const selected = (selectedFeatureId ? byId.get(selectedFeatureId) : undefined) ?? features[0] ?? null;
	const stageRef = useRef<HTMLDivElement | null>(null);
	const [stageWidth, setStageWidth] = useState(0);

	useEffect(() => {
		const el = stageRef.current;
		if (!el) return;
		const measure = () => setStageWidth(el.clientWidth);
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	}, []);

	const scale = stageWidth > 0 && layout.width > 0 ? Math.min(1, Math.max(0.55, (stageWidth - 24) / layout.width)) : 1;

	return (
		<div className="sp-graph-grid" data-testid="specs-graph-view">
			<BridgePanel tone="default" className="flex min-h-0 flex-col overflow-hidden">
				<div className="sp-graph-stage" ref={stageRef}>
					<div style={{ width: layout.width * scale, height: layout.height * scale }}>
						<div
							className="relative"
							style={{
								width: layout.width,
								height: layout.height,
								transform: scale < 1 ? `scale(${scale})` : undefined,
								transformOrigin: "0 0",
							}}
						>
						<svg width={layout.width} height={layout.height} className="absolute left-0 top-0" aria-hidden="true">
							{layout.edges.map((edge) => {
								const meta = edgeMeta.get(edge.key);
								return (
									<path
										key={edge.key}
										className="sp-graph-edge"
										data-kind={meta?.kind ?? "needs"}
										data-recheck={meta?.recheck ? "true" : "false"}
										d={edge.path}
									/>
								);
							})}
						</svg>

						{layout.nodes.map((node) => {
							const feat = byId.get(node.id);
							if (!feat) return null;
							const isSelected = selected?.featureId === feat.featureId;
							const needsRecheck = hasFeatureRecheck(feat);
							return (
								<button
									key={feat.featureId}
									type="button"
									className="sp-graph-node"
									data-status={feat.status}
									data-recheck={needsRecheck ? "true" : "false"}
									data-selected={isSelected ? "true" : "false"}
									data-testid={`spec-graph-node-${feat.featureId}`}
									style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
									onClick={() => onSelectFeature(feat.featureId)}
								>
									<div className="flex items-center gap-1.5 min-w-0">
										<span className="font-mono text-caption font-semibold text-[var(--bhq-accent,#5f9dff)] shrink-0">
											{feat.featureId}
										</span>
										<span className="truncate text-xs font-medium text-foreground">{feat.title}</span>
									</div>
									<div className="flex items-center gap-1.5">
										<span className="sp-dot" data-status={needsRecheck ? "recheck" : feat.status} />
										<span className="font-mono text-caption text-muted-foreground">
											{needsRecheck ? t("specs.status.recheck") : feat.status}
										</span>
										{feat.recheckReason ? (
											<span className="ml-auto font-mono text-caption text-[var(--bhq-warn,#f0a640)]">
												{feat.recheckReason}
											</span>
										) : null}
									</div>
								</button>
							);
						})}
						</div>
					</div>
				</div>

				<div className="flex items-center gap-4 border-t border-border px-4 py-2.5 font-mono text-caption text-muted-foreground flex-wrap">
					<span>{t("specs.graph.legendPartOf")}</span>
					<span>{t("specs.graph.legendNeeds")}</span>
					<span>{t("specs.graph.legendReplaces")}</span>
					<span className="text-[var(--bhq-warn,#f0a640)]">{t("specs.graph.legendRecheck")}</span>
				</div>
			</BridgePanel>

			{selected ? (
				<BridgePanel tone="default" className="overflow-y-auto" data-testid="spec-graph-side">
					<div className="flex flex-col gap-3 p-4">
						<div className="flex items-center gap-2">
							<span className="font-mono text-xs font-semibold text-[var(--bhq-accent,#5f9dff)]">
								{selected.featureId}
							</span>
							<h3 className="text-subtitle font-normal text-foreground">{selected.title}</h3>
						</div>
						<div className="flex items-center gap-2">
							<Badge variant="outline">{selected.status}</Badge>
							{hasFeatureRecheck(selected) ? (
								<Badge variant="outline">{t("specs.status.recheck")}</Badge>
							) : null}
						</div>

						{selected.requirements.length > 0 ? (
							<div className="border-t border-border pt-3">
								<div className="mb-2 font-mono text-caption text-muted-foreground">
									{t("specs.detail.doneWhen")}
								</div>
								{selected.requirements.map((req) => {
									const st = selected.requirementStates?.find((rs) => rs.requirementId === req.id);
									return (
										<div key={req.id} className="flex items-start gap-2 py-1 text-xs text-foreground">
											{st?.state === "checked" ? (
												<Check className="size-icon-xs mt-0.5 shrink-0 text-[var(--bhq-ok,#3fc08c)]" aria-hidden="true" />
											) : st?.state === "recheck" ? (
												<AlertTriangle className="size-icon-xs mt-0.5 shrink-0 text-[var(--bhq-warn,#f0a640)]" aria-hidden="true" />
											) : (
												<span className="sp-dot mt-1.5" data-status="planned" />
											)}
											<span className="font-mono text-caption text-muted-foreground shrink-0">{req.id}</span>
											<span className="flex-1">{req.text}</span>
										</div>
									);
								})}
							</div>
						) : null}

						{selected.recheckReason ? (
							<div className="flex flex-col gap-2 border-t border-border pt-3" data-testid="spec-recheck-card">
								<div className="flex items-center gap-1.5 font-mono text-caption text-[var(--bhq-warn,#f0a640)]">
									<AlertTriangle className="size-icon-xs" aria-hidden="true" />
									<span>{t("specs.recheck.heading")}</span>
								</div>
								<p className="text-xs text-muted-foreground">{selected.recheckReason}</p>
								<Button
									type="button"
									variant="secondary"
									size="sm"
									data-testid="spec-dismiss-recheck"
									onClick={() => onDismissRecheck(selected.featureId)}
								>
									<RefreshCw className="size-icon-sm" aria-hidden="true" />
									<span>{t("specs.recheck.dismiss")}</span>
								</Button>
							</div>
						) : null}

						<Button
							type="button"
							variant="primary"
							size="sm"
							data-testid="spec-graph-open-feature"
							onClick={() => onOpenFeature(selected)}
						>
							<FileText className="size-icon-sm" aria-hidden="true" />
							<span>{t("specs.graph.openFeature", { id: selected.featureId })}</span>
						</Button>
					</div>
				</BridgePanel>
			) : null}
		</div>
	);
}
