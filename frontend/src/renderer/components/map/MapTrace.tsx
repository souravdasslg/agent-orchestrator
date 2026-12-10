// Fork addition (Map): 6-lane end-to-end request trace view matching map-trace.html.
import { Copy, ExternalLink, Play, Route as RouteIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { CodemapOverview, CodemapTrace, CodemapTraceHop } from "../../lib/map/map-client";
import { formatRelativeAge, layerColor } from "../../lib/map/layout";

export interface MapTraceProps {
	overview: CodemapOverview;
	trace: CodemapTrace;
	onOpenSearch: () => void;
	onOpenFile: (filePath: string, line?: number) => void;
}

const TRACE_LANES = [
	{ id: "renderer", labelKey: "map.layers.renderer", color: "#5cc8e8" },
	{ id: "desktop", labelKey: "map.layers.desktop", color: "#a993f5" },
	{ id: "entry", labelKey: "map.layers.entry", color: "#62cf9c" },
	{ id: "services", labelKey: "map.layers.services", color: "#f08cb0" },
	{ id: "storage", labelKey: "map.layers.storage", color: "#8eabd2" },
	{ id: "database", labelKey: "map.layers.database", color: "#8eabd2" },
] as const;

const LANE_LEFT_START = 14;
const LANE_WIDTH = 167.3333;
const LANE_GAP = 8;
const CARD_WIDTH = 153.3333;
const CARD_HEIGHT = 62;

function laneIndexOf(lane: string): number {
	const idx = TRACE_LANES.findIndex((l) => l.id === lane);
	return idx >= 0 ? idx : 3;
}

function laneLeft(idx: number): number {
	return LANE_LEFT_START + idx * (LANE_WIDTH + LANE_GAP);
}

export function MapTrace({ overview, trace, onOpenSearch, onOpenFile }: MapTraceProps) {
	const { t } = useTranslation();
	const hops = trace.hops ?? [];
	const [selectedStep, setSelectedStep] = useState<number>(hops[Math.min(6, Math.max(0, hops.length - 1))]?.step ?? 1);
	const [copied, setCopied] = useState(false);

	const activeHop = hops.find((h) => h.step === selectedStep) ?? hops[0];
	const mainHops = hops.filter((h) => !h.side);
	const sideHops = hops.filter((h) => h.side);

	// Position each main hop along its lane vertically in step order.
	const mainBoxes = mainHops.map((h, idx) => {
		const li = laneIndexOf(h.lane);
		const left = laneLeft(li) + 11;
		const top = 112 + idx * 76;
		return {
			hop: h,
			laneIdx: li,
			color: TRACE_LANES[li].color,
			left,
			top,
			cx: left + CARD_WIDTH / 2,
			cy: top + CARD_HEIGHT / 2,
		};
	});

	const sideBoxes = sideHops.map((h, idx) => {
		const li = laneIndexOf(h.lane);
		const left = laneLeft(li) + 11;
		const top = 416 + idx * 76;
		// Anchor side IPC hop to the last renderer hop.
		const anchor = [...mainBoxes].reverse().find((b) => b.hop.lane === "renderer") ?? mainBoxes[0];
		return {
			hop: h,
			color: TRACE_LANES[li].color,
			left,
			top,
			cx: left + CARD_WIDTH / 2,
			cy: top + CARD_HEIGHT / 2,
			anchor,
		};
	});

	const handleCopy = () => {
		const text =
			trace.copyText ||
			hops.map((h) => `${h.step}. ${h.filePath}:${h.line} — ${h.label} (${h.provenance})`).join("\n");
		if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
			void navigator.clipboard.writeText(text).catch(() => undefined);
		} else if (window.ao?.clipboard?.writeText) {
			void window.ao.clipboard.writeText(text).catch(() => undefined);
		}
		setCopied(true);
		setTimeout(() => setCopied(false), 1500);
	};

	const branchRef =
		overview.branch && overview.commit
			? `${overview.branch} · ${overview.commit}`
			: overview.branch || overview.commit || "";

	const renderHopCard = (
		h: CodemapTraceHop,
		left: number,
		top: number,
		color: string,
	) => {
		const isSel = h.step === activeHop?.step;
		return (
			<button
				key={`hop-card-${h.step}`}
				type="button"
				data-testid={`map-trace-hop-${h.step}`}
				onClick={() => setSelectedStep(h.step)}
				onDoubleClick={() => onOpenFile(h.filePath, h.line)}
				style={{
					position: "absolute",
					left,
					top,
					width: CARD_WIDTH,
					height: CARD_HEIGHT,
					borderRadius: 8,
					border: `1px solid ${isSel ? color : `${color}80`}`,
					background: isSel ? `${color}30` : `${color}16`,
					boxShadow: isSel ? `0 0 0 1px ${color}, 0 0 20px -4px ${color}` : undefined,
					padding: "10px 11px",
					display: "flex",
					flexDirection: "column",
					gap: 7,
					textAlign: "left",
					cursor: "pointer",
				}}
			>
				<b style={{ fontSize: 12.5, fontWeight: 600, color: "var(--map-text-canvas-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
					{h.shortLabel || h.label}
				</b>
				<code style={{ font: "500 10.5px/1.2 var(--font-family-mono, ui-monospace, Menlo, monospace)", color: "var(--map-text-canvas-secondary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
					{h.filePath.replace(/^(frontend\/src\/renderer\/|frontend\/src\/|backend\/internal\/)/, "")}:{h.line}
				</code>
			</button>
		);
	};

	return (
		<>
			<div className="map-canvas" data-testid="map-trace-canvas">
				{/* Header subtitle */}
				<div style={{ position: "absolute", left: 16, top: 18, display: "flex", alignItems: "center", gap: 10, fontSize: 13, color: "var(--map-text-canvas-secondary)" }}>
					<RouteIcon size={15} strokeWidth={2.24} aria-hidden="true" />
					<b style={{ color: "var(--map-text-canvas-primary)", fontWeight: 600 }}>{trace.name || t("map.trace.heading")}</b>
					<span>{t("map.trace.subtitle")}</span>
					<span style={{ marginLeft: 8, color: "var(--map-text-canvas-dim)" }}>{t("map.trace.everyHopLinks")}</span>
				</div>

				{/* 6 Lane columns */}
				{TRACE_LANES.map((lane, idx) => (
					<div
						key={lane.id}
						data-trace-lane={lane.id}
						style={{
							position: "absolute",
							left: laneLeft(idx),
							top: 62,
							width: LANE_WIDTH,
							bottom: 44,
							borderRadius: 10,
							background: "var(--map-bg-lane)",
							border: "1px solid var(--map-border-band)",
						}}
					>
						<div style={{ position: "absolute", left: 12, top: 12, display: "flex", alignItems: "center", gap: 7, fontSize: 12, fontWeight: 600, color: "var(--map-text-canvas-primary)" }}>
							<i style={{ width: 8, height: 8, borderRadius: 2, display: "block", background: lane.color }} />
							{t(lane.labelKey)}
						</div>
					</div>
				))}

				{/* SVG arrows */}
				<svg className="map-lines" width={1080} height={852} viewBox="0 0 1080 852" aria-hidden="true">
					{mainBoxes.slice(0, -1).map((from, idx) => {
						const to = mainBoxes[idx + 1];
						const x1 = from.cx;
						const y1 = from.top + CARD_HEIGHT;
						const x2 = to.cx;
						const y2 = to.top - 4;
						const isHttp = to.hop.edgeKind === "http" || (from.hop.lane === "renderer" && to.hop.lane === "entry");
						const isSql = to.hop.lane === "database";
						const isSyntactic = to.hop.precision === "syntactic";
						const stroke = isHttp ? "#62cf9c" : isSql ? "#8eabd2" : "var(--map-call-line)";
						const dash = isHttp ? "5 4" : isSyntactic ? "4 3" : undefined;
						return (
							<g key={`arrow-${from.hop.step}-${to.hop.step}`}>
								<path
									d={`M${x1} ${y1} C${x1} ${y1 + 20} ${x2} ${y2 - 16} ${x2} ${y2}`}
									fill="none"
									stroke={stroke}
									strokeWidth={2}
									strokeDasharray={dash}
									strokeOpacity={0.85}
								/>
								<path
									d={`M${x2 - 4} ${y2 - 4} L${x2} ${y2 + 2} L${x2 + 4} ${y2 - 4}`}
									fill="none"
									stroke={stroke}
									strokeWidth={2}
									strokeOpacity={0.85}
								/>
							</g>
						);
					})}

					{sideBoxes.map((sb) => {
						if (!sb.anchor) return null;
						const x1 = sb.left;
						const y1 = sb.cy;
						const x2 = sb.anchor.left + CARD_WIDTH + 4;
						const y2 = sb.anchor.cy;
						return (
							<g key={`ipc-side-${sb.hop.step}`}>
								<path
									d={`M${x1} ${y1} C${x1 - 40} ${y1} ${x2 + 36} ${y2} ${x2} ${y2}`}
									fill="none"
									stroke="#a993f5"
									strokeWidth={2}
									strokeDasharray="1 4"
									strokeLinecap="round"
								/>
							</g>
						);
					})}
				</svg>

				{/* Hop cards */}
				{mainBoxes.map((b) => renderHopCard(b.hop, b.left, b.top, b.color))}
				{sideBoxes.map((b) => renderHopCard(b.hop, b.left, b.top, b.color))}

				{hops.length === 0 ? (
					<div style={{ position: "absolute", left: "50%", top: "45%", transform: "translate(-50%, -50%)", color: "var(--map-text-canvas-secondary)", fontSize: 13 }}>
						{t("map.trace.empty")}
					</div>
				) : null}

				<footer className="map-status">
					<span>
						{t("map.overview.factsFrom")} <b>{branchRef}</b>
					</span>
					<span className="map-num">
						<b>{overview.goPackages.toLocaleString()}</b> {t("map.overview.goPackages")}
					</span>
					<span className="map-num">
						<b>{overview.tsFiles.toLocaleString()}</b> {t("map.overview.tsFiles")}
					</span>
					<span className="map-num">
						<b>{overview.goImports.toLocaleString()}</b> {t("map.overview.goImports")}
					</span>
					<span>{t("map.overview.refreshedAgo", { age: formatRelativeAge(overview.builtAt) })}</span>
					<span className="map-sp" />
					<span className="lg">
						<i style={{ background: "var(--map-call-line)" }} />
						{t("map.trace.legendCall")}
					</span>
					<span className="lg">
						<i style={{ background: "repeating-linear-gradient(90deg, #62cf9c 0 4px, transparent 4px 7px)" }} />
						{t("map.overview.legendHttp")}
					</span>
					<span className="lg">
						<i style={{ background: "repeating-linear-gradient(90deg, #a993f5 0 2px, transparent 2px 5px)" }} />
						{t("map.trace.legendIpc")}
					</span>
					<span className="lg">
						<i style={{ background: "#8eabd2" }} />
						{t("map.trace.legendSql")}
					</span>
				</footer>
			</div>

			{/* Right Inspector */}
			<aside className="map-insp" data-testid="map-trace-inspector">
				<div style={{ fontSize: 11.5, color: "var(--map-text-dim)" }}>{t("map.trace.heading")}</div>
				<h2 style={{ marginTop: 6 }}>{trace.name || t("map.trace.heading")}</h2>
				<div className="meta">
					{hops.length} {t("map.trace.hops").toLowerCase()} · {trace.fileCount} {t("map.packages.files").toLowerCase()}
					{(trace.languages ?? []).length > 0 ? ` · ${(trace.languages ?? []).join(", ")}` : ""}
				</div>

				<div className="map-chip">
					<Play size={12} strokeWidth={2.6} aria-hidden="true" />
					<span>{t("map.trace.from")}</span>
					<code>{hops[0]?.label || trace.from}</code>
					<button type="button" className="ch" data-testid="map-trace-change-btn" onClick={onOpenSearch}>
						{t("map.actions.change")}
					</button>
				</div>

				<div className="map-sec">
					{t("map.trace.hops")}
					<span>{t("map.trace.howKnown")}</span>
				</div>
				{hops.map((h) => {
					const isSel = h.step === activeHop?.step;
					const shortPath = h.filePath.replace(/^(frontend\/src\/renderer\/|frontend\/src\/|backend\/internal\/)/, "");
					return (
						<button
							key={`insp-hop-${h.step}`}
							type="button"
							className="map-ev"
							style={
								isSel
									? {
											background: `${layerColor(h.lane)}18`,
											margin: "0 -8px",
											padding: "6px 8px",
											borderRadius: 6,
											width: "calc(100% + 16px)",
										}
									: undefined
							}
							onClick={() => setSelectedStep(h.step)}
							onDoubleClick={() => onOpenFile(h.filePath, h.line)}
						>
							<code>
								{h.step}. {shortPath}:{h.line}
							</code>
							<span>{h.provenance}</span>
						</button>
					);
				})}

				<div className="map-btns">
					{activeHop ? (
						<button
							type="button"
							className="map-btn"
							data-testid="map-trace-open-hop-btn"
							onClick={() => onOpenFile(activeHop.filePath, activeHop.line)}
						>
							<ExternalLink size={13} strokeWidth={2.4} aria-hidden="true" />
							{t("map.actions.openHop", { step: activeHop.step })}
						</button>
					) : null}
					<button type="button" className="map-btn" data-testid="map-trace-copy-btn" onClick={handleCopy}>
						<Copy size={13} strokeWidth={2.4} aria-hidden="true" />
						{copied ? t("map.actions.copied") : t("map.actions.copyAsText")}
					</button>
				</div>
			</aside>
		</>
	);
}
