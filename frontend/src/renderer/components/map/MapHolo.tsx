// Fork addition (Map): 2.5D stacked layer plate view matching map-holo.html.
// Uses CSS/SVG 2.5D isometric projection with flat upright labels and glowing vertical beams.
import { Square } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CodemapOverview } from "../../lib/map/map-client";
import { computeHoloLayout, formatRelativeAge } from "../../lib/map/layout";

const KEY_HINT_FLATTEN = "2";

export interface MapHoloProps {
	overview: CodemapOverview;
	selectedGroupId: string | null;
	onSelectGroup: (groupId: string) => void;
	onFlatten: () => void;
}

export function MapHolo({ overview, selectedGroupId, onSelectGroup, onFlatten }: MapHoloProps) {
	const { t } = useTranslation();
	const [yaw, setYaw] = useState(0);
	const dragRef = useRef<{ startX: number; startYaw: number } | null>(null);

	const layers = overview.layers ?? [];
	const groups = overview.groups ?? [];
	const rollups = overview.rollups ?? [];
	const activeGroupId = selectedGroupId ?? groups.find((g) => g.id === "internal/service")?.id ?? groups[0]?.id ?? null;

	const holo = useMemo(
		() => computeHoloLayout(layers, groups, rollups, activeGroupId, yaw),
		[layers, groups, rollups, activeGroupId, yaw],
	);

	const branchRef =
		overview.branch && overview.commit
			? `${overview.branch} · ${overview.commit}`
			: overview.branch || overview.commit || "";

	return (
		<div
			className="map-canvas"
			data-testid="map-holo-canvas"
			style={{ cursor: dragRef.current ? "grabbing" : "grab" }}
			onPointerDown={(e) => {
				if ((e.target as HTMLElement).closest("button")) return;
				dragRef.current = { startX: e.clientX, startYaw: yaw };
			}}
			onPointerMove={(e) => {
				if (!dragRef.current) return;
				const dx = e.clientX - dragRef.current.startX;
				setYaw(Math.max(-24, Math.min(24, dragRef.current.startYaw + dx * 0.12)));
			}}
			onPointerUp={() => {
				dragRef.current = null;
			}}
			onPointerLeave={() => {
				dragRef.current = null;
			}}
		>
			<div style={{ position: "absolute", left: 16, top: 18, fontSize: 12.5, color: "var(--map-text-canvas-dim)" }}>
				{t("map.holo.caption")}
			</div>

			<div style={{ position: "absolute", right: 16, top: 16, display: "flex", gap: 8, zIndex: 3 }}>
				<button
					type="button"
					className="map-btn"
					data-testid="map-holo-flatten"
					style={{ background: "rgba(160,190,220,0.08)" }}
					onClick={onFlatten}
				>
					<Square size={13} strokeWidth={2.4} aria-hidden="true" />
					{t("map.actions.flatten")}
					<span className="map-kbd">{KEY_HINT_FLATTEN}</span>
				</button>
			</div>

			<svg className="map-lines" width={1080} height={852} viewBox="0 0 1080 852" style={{ pointerEvents: "auto" }}>
				<defs>
					<filter id="map-holo-glow" x="-50%" y="-50%" width="200%" height="200%">
						<feGaussianBlur stdDeviation="4" result="b" />
						<feMerge>
							<feMergeNode in="b" />
							<feMergeNode in="SourceGraphic" />
						</feMerge>
					</filter>
				</defs>

				{/* Layer plates */}
				{holo.plates.map((p) => (
					<path
						key={p.layer.id}
						d={p.pathD}
						fill={p.layer.color}
						fillOpacity={p.selected ? 0.13 : 0.06}
						stroke={p.layer.color}
						strokeOpacity={p.selected ? 0.7 : 0.3}
						strokeWidth={1}
					/>
				))}

				{/* Vertical beams connecting selected group */}
				{holo.beams.map((b, idx) => (
					<path
						key={`${b.rollup.fromId}-${b.rollup.toId}-${idx}`}
						d={b.d}
						fill="none"
						stroke={b.color}
						strokeWidth={b.strokeWidth}
						strokeOpacity={0.85}
						filter="url(#map-holo-glow)"
					/>
				))}

				{/* Group ellipses */}
				{holo.nodes.map((n) => (
					<ellipse
						key={n.group.id}
						cx={n.cx}
						cy={n.cy}
						rx={n.rx}
						ry={n.ry}
						fill={n.color}
						fillOpacity={n.selected ? 0.9 : n.active ? 0.55 : 0.22}
						stroke={n.color}
						strokeOpacity={n.active ? 0.9 : 0.35}
						filter={n.active ? "url(#map-holo-glow)" : undefined}
						style={{ cursor: "pointer" }}
						onClick={() => onSelectGroup(n.group.id)}
					/>
				))}
			</svg>

			{/* Flat upright layer labels */}
			{holo.plates.map((p) => (
				<div
					key={`lbl-${p.layer.id}`}
					style={{
						position: "absolute",
						left: p.labelX,
						top: p.labelY,
						width: 130,
						textAlign: "right",
						fontSize: 12,
						fontWeight: 600,
						color: p.selected ? "var(--map-text-canvas-primary)" : "var(--map-text-canvas-secondary)",
						pointerEvents: "none",
					}}
				>
					{p.layer.name}
				</div>
			))}

			{/* Flat upright labels for active/selected group nodes */}
			{holo.nodes
				.filter((n) => n.active)
				.map((n) => (
					<div
						key={`nlbl-${n.group.id}`}
						style={{
							position: "absolute",
							left: n.cx + n.rx + 4,
							top: n.cy - 8,
							fontSize: n.selected ? 12 : 11,
							fontWeight: 600,
							color: n.selected ? "var(--map-text-canvas-primary)" : "var(--map-text-canvas-secondary)",
							whiteSpace: "nowrap",
							textShadow: "0 1px 6px var(--map-bg-canvas)",
							pointerEvents: "none",
						}}
					>
						{n.group.label}
					</div>
				))}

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
					<i style={{ background: "var(--map-text-canvas-secondary)" }} />
					{t("map.overview.legendImports")}
				</span>
				<span className="lg">
					<i style={{ background: "repeating-linear-gradient(90deg, #62cf9c 0 4px, transparent 4px 7px)" }} />
					{t("map.overview.legendHttp")}
				</span>
				<span className="lg">
					<i style={{ background: "var(--map-upward)" }} />
					{t("map.overview.legendUpward")}
				</span>
			</footer>
		</div>
	);
}
