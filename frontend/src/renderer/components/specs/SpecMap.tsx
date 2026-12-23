// Fork addition (Specs): every feature on one map, grouped by area, with the links of the picked one.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { areaLabel, mapColumns, mapLinkPath } from "../../lib/specs/spec-map";
import { linkStrength, linksForFeature, type SpecFeatureView } from "../../lib/specs/spec-view";
import { BridgePanel } from "../fork/BridgePanel";
import { Button } from "../ui/button";
import { Pressable } from "../ui/pressable";
import { GapMark, RecheckBanner, RecheckDot, SpecStatusDot, SpecStatusLabel } from "./SpecStatus";
import type { OpenSpec } from "./SpecText";

const LINK_RULES = 8;
/** More lines than this read as a wall, so only the strongest are drawn. The side panel still lists every link. */
const LINKS_DRAWN = 24;

export function SpecMap({
	views,
	pickedId,
	tracksTests,
	dismissing,
	onPick,
	onOpen,
	onDismissRecheck,
}: {
	views: ReadonlyMap<string, SpecFeatureView>;
	pickedId: string | null;
	tracksTests: boolean;
	dismissing: boolean;
	onPick: (id: string | null) => void;
	onOpen: OpenSpec;
	onDismissRecheck: (featureId: string) => void;
}) {
	const { t } = useTranslation();
	const canvasRef = useRef<HTMLDivElement | null>(null);
	const [paths, setPaths] = useState<Array<{ id: string; d: string; width: number }>>([]);
	const list = useMemo(() => [...views.values()], [views]);
	const columns = useMemo(() => mapColumns(list), [list]);
	const picked = pickedId ? (views.get(pickedId) ?? null) : null;
	const links = useMemo(() => (picked ? linksForFeature(picked.id, views) : []), [picked, views]);
	const linked = useMemo(() => new Set(links.map((l) => l.featureId)), [links]);
	const statuses = useMemo(() => [...new Set(list.map((v) => v.status))], [list]);

	const draw = useCallback(() => {
		const canvas = canvasRef.current;
		if (!canvas || !picked) return setPaths([]);
		const cards = new Map([...canvas.querySelectorAll<HTMLElement>("[data-feature]")].map((el) => [el.dataset.feature, el]));
		const base = canvas.getBoundingClientRect();
		const box = (id: string) => {
			const r = cards.get(id)?.getBoundingClientRect();
			return r ? { left: r.left - base.left, right: r.right - base.left, y: r.top - base.top + r.height / 2 } : null;
		};
		const a = box(picked.id);
		if (!a) return setPaths([]);
		setPaths(
			links.slice(0, LINKS_DRAWN).flatMap((link) => {
				const z = box(link.featureId);
				return z ? [{ id: link.featureId, d: mapLinkPath(a, z), width: Math.min(5, 1 + linkStrength(link) / 3) }] : [];
			}),
		);
	}, [links, picked]);

	useLayoutEffect(() => {
		draw();
		if (typeof ResizeObserver === "undefined" || !canvasRef.current) return;
		const observer = new ResizeObserver(draw);
		observer.observe(canvasRef.current);
		return () => observer.disconnect();
	}, [draw]);

	return (
		<div className="sp-map" data-testid="specs-graph-view">
			<BridgePanel className="sp-panel" faceClassName="sp-scroll sp-map-face">
				<div ref={canvasRef} className="sp-map-canvas" style={{ gridTemplateColumns: columns.map((c) => `minmax(0, ${c.cardsPerRow > 1 ? 2.1 : 1}fr)`).join(" ") }}>
					<svg aria-hidden="true">
						{paths.map((p) => (
							<path key={p.id} className="sp-map-link" d={p.d} strokeWidth={p.width} />
						))}
					</svg>
					{columns.map(({ areas, cardsPerRow }, col) => (
						<div key={col} className="sp-map-col">
							{areas.map(({ area, views: inArea }) => (
								<section key={area} className="sp-zone" data-wide={cardsPerRow > 1 && inArea.length > 1}>
									<h3 title={areaLabel(area)}>{areaLabel(area)}</h3>
									<div className="sp-zone-cards">
										{inArea.map((view) => {
											const role = !picked ? "plain" : view.id === picked.id ? "picked" : linked.has(view.id) ? "linked" : "off";
											return (
												<Pressable
													key={view.id}
													className="sp-card"
													data-feature={view.id}
													data-role={role}
													aria-pressed={role === "picked"}
													data-testid={`spec-graph-node-${view.id}`}
													title={view.title}
													onClick={() => onPick(role === "picked" ? null : view.id)}
												>
													<b>
														<SpecStatusDot status={view.status} />
														<span className="sp-card-title">{view.title}</span>
														{view.needsRecheck ? <RecheckDot /> : null}
													</b>
													<span className="sp-card-facts">
														<span>{t("specs.count.rules", { count: view.rules.length })}</span>
														{view.gapCount > 0 ? (
															<span>
																<GapMark />
																{t("specs.map.gaps", { count: view.gapCount })}
															</span>
														) : null}
													</span>
													{tracksTests ? (
														<span className="sp-share" title={t("specs.map.testShareOf", { tested: view.testedCount, total: view.rules.length })}>
															<i style={{ width: view.rules.length ? `${(100 * view.testedCount) / view.rules.length}%` : 0 }} />
														</span>
													) : null}
												</Pressable>
											);
										})}
									</div>
								</section>
							))}
						</div>
					))}
				</div>
				<div className="sp-legend">
					{statuses.map((status) => (
						<span key={status}>
							<SpecStatusLabel status={status} />
						</span>
					))}
					{list.some((v) => v.gapCount > 0) ? (
						<span>
							<GapMark />
							{t("specs.filter.gaps")}
						</span>
					) : null}
					{tracksTests ? (
						<span>
							<i className="sp-legend-bar" />
							{t("specs.map.testShare")}
						</span>
					) : null}
					<span className="sp-legend-hint">{links.length > LINKS_DRAWN ? t("specs.map.strongest", { count: LINKS_DRAWN }) : t("specs.map.hint")}</span>
				</div>
			</BridgePanel>

			<BridgePanel className="sp-panel" faceClassName="sp-scroll sp-map-side" data-testid="spec-graph-side">
				{picked ? (
					<>
						<h2>{picked.title}</h2>
						{picked.summary ? <p className="sp-map-summary">{picked.summary}</p> : null}
						<Button type="button" variant="primary" className="sp-map-open" data-testid="spec-graph-open-feature" onClick={() => onOpen(picked.id)}>
							<span className="truncate">{t("specs.map.open", { title: picked.title })}</span>
						</Button>
						{picked.entry.recheckReason ? (
							<RecheckBanner reason={picked.entry.recheckReason} dismissing={dismissing} onDismiss={() => onDismissRecheck(picked.id)} />
						) : null}
						<h4>{t("specs.map.connected", { count: links.length })}</h4>
						{links.map((link, i) => {
							const rules = [
								...link.out.map((rule) => ({ featureId: picked.id, rule })),
								...link.in.map((rule) => ({ featureId: link.featureId, rule })),
							];
							const title = views.get(link.featureId)!.title;
							return (
								<details key={`${picked.id}-${link.featureId}`} open={i === 0}>
									<summary>
										{title} {rules.length > 0 ? <span className="sp-mono">{rules.length}</span> : null}
									</summary>
									{rules.slice(0, LINK_RULES).map(({ featureId, rule }) => (
										<Pressable key={`${featureId} ${rule.id}`} className="sp-tr sp-link-rule" onClick={() => onOpen(featureId, rule.id)}>
											{rule.title}
										</Pressable>
									))}
									{rules.length > LINK_RULES ? <p className="sp-more">{t("specs.tree.moreHits", { count: rules.length - LINK_RULES })}</p> : null}
									{link.declared ? (
										<Pressable className="sp-tr sp-link-rule" onClick={() => onOpen(link.featureId)}>
											{t("specs.map.open", { title })}
										</Pressable>
									) : null}
								</details>
							);
						})}
					</>
				) : (
					<p className="sp-more">{t("specs.map.empty")}</p>
				)}
			</BridgePanel>
		</div>
	);
}
