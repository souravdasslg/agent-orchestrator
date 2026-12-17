// Fork addition (Map): 2D architectural overview canvas matching map-overview.html.
import { type CSSProperties, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "../app-icons";
import type { CodemapOverview } from "../../lib/map/map-client";
import { computeOverviewLayout, formatLineCount, selectDefaultGroup } from "../../lib/map/layout";
import { MapPanZoomCanvas } from "./MapPanZoomCanvas";
import { MapGroupedBanner, MapRefreshingPill, MapUnreadFoldersStrip } from "./MapStates";
import { MapLayerBands, MapStatusBar } from "./MapStatusBar";

export interface MapOverviewProps {
	overview: CodemapOverview;
	selectedGroupId: string | null;
	onSelectGroup: (groupId: string) => void;
	onOpenGroup: (groupId: string) => void;
}

export function MapOverview({ overview, selectedGroupId, onSelectGroup, onOpenGroup }: MapOverviewProps) {
	const { t } = useTranslation();
	const layers = overview.layers ?? [];
	const groups = overview.groups ?? [];
	const rollups = overview.rollups ?? [];
	const outside = overview.outside ?? [];

	const activeGroupId = selectedGroupId ?? selectDefaultGroup(groups);
	const activeLayerId = useMemo(
		() => groups.find((g) => g.id === activeGroupId)?.layer ?? null,
		[activeGroupId, groups],
	);

	const connectedIds = useMemo(() => {
		const set = new Set<string>();
		if (!activeGroupId) return set;
		set.add(activeGroupId);
		for (const r of rollups) {
			if (r.fromId === activeGroupId) set.add(r.toId);
			if (r.toId === activeGroupId) set.add(r.fromId);
		}
		return set;
	}, [activeGroupId, rollups]);

	const layout = useMemo(
		() => computeOverviewLayout(layers, groups, rollups, activeGroupId),
		[layers, groups, rollups, activeGroupId],
	);

	const unreadFolders = overview.unreadFolders ?? [];
	const lastBandBottom =
		layout.bands.length > 0
			? layout.bands[layout.bands.length - 1]!.top + layout.bands[layout.bands.length - 1]!.height + 10
			: 40;
	const totalCanvasHeight = unreadFolders.length > 0 ? Math.max(layout.canvasHeight, lastBandBottom + 142) : layout.canvasHeight;

	const overlayChrome = (
		<>
			{overview.status === "refreshing" ? <MapRefreshingPill builtAt={overview.builtAt} /> : null}
			{overview.groupedByFolder ? <MapGroupedBanner /> : null}
			<MapStatusBar
				overview={overview}
				testId="map-status-bar"
				legend={
					<>
						<span className="lg">
							<i className="map-lg-imports" />
							{t("map.overview.legendImports")}
						</span>
						<span className="lg">
							<i className="map-lg-http" />
							{t("map.overview.legendHttp")}
						</span>
						<span className="lg">
							<i className="map-lg-upward" />
							{t("map.overview.legendUpward")}
						</span>
					</>
				}
			/>
		</>
	);

	return (
		<MapPanZoomCanvas
			testId="map-overview-canvas"
			contentWidth={layout.canvasWidth}
			contentHeight={totalCanvasHeight}
			overlay={overlayChrome}
		>
			{/* Layer bands */}
			<MapLayerBands bands={layout.bands} showSubtitles selectedLayerId={activeLayerId} />

			{/* Rollup edges + count badges */}
			<svg
				className="map-lines"
				width={layout.canvasWidth}
				height={layout.canvasHeight}
				viewBox={`0 0 ${layout.canvasWidth} ${layout.canvasHeight}`}
				aria-hidden="true"
			>
				<defs>
					<filter id="map-bridge-glow">
						<feGaussianBlur stdDeviation="2.2" />
						<feMerge>
							<feMergeNode />
							<feMergeNode in="SourceGraphic" />
						</feMerge>
					</filter>
				</defs>
				{layout.edges.map((e, idx) => {
					const edgeKindClass = e.rollup.upward
						? "map-edge-up"
						: e.dashed
							? "map-edge-http"
							: e.highlighted
								? "map-edge-sel"
								: "map-edge-bg";
					const badgeClass = e.rollup.upward
						? "map-edge-badge map-edge-badge-up"
						: e.dashed
							? "map-edge-badge map-edge-badge-http"
							: "map-edge-badge map-edge-badge-sel";
					return (
						<g key={`${e.rollup.fromId}-${e.rollup.toId}-${e.rollup.kind}-${idx}`}>
							<path
								d={e.d}
								className={`map-edge ${edgeKindClass}`}
								fill="none"
								stroke={e.color}
								strokeWidth={e.strokeWidth}
								strokeDasharray={e.dashed ? "5 4" : undefined}
								strokeOpacity={e.highlighted ? 0.95 : 0.16}
							/>
							{e.highlighted && !e.dashed ? (
								<g className={badgeClass}>
									<rect
										x={e.badgeX - 15}
										y={e.badgeY - 9}
										width={30}
										height={18}
										rx={5}
										fill="var(--map-bg-canvas)"
										stroke={e.color}
										strokeOpacity={0.7}
									/>
									<text
										x={e.badgeX}
										y={e.badgeY + 4}
										textAnchor="middle"
										fontSize="10.5"
										fontWeight="600"
										fill={e.rollup.upward ? "var(--map-upward)" : "var(--map-text-canvas-primary)"}
									>
										{e.rollup.count}
									</text>
								</g>
							) : null}
							{e.dashed ? (
								<g className={badgeClass}>
									<rect
										x={e.badgeX + 14}
										y={Math.max(46, e.badgeY - 9)}
										width={112}
										height={18}
										rx={5}
										fill="var(--map-bg-canvas)"
										stroke="var(--map-layer-entry)"
										strokeOpacity={0.5}
									/>
									<text x={e.badgeX + 70} y={Math.max(59, e.badgeY + 4)} textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--map-text-canvas-secondary)">
										{t("map.overview.httpRoutes", { count: e.rollup.count })}
									</text>
								</g>
							) : null}
						</g>
					);
				})}

				{/* Outside system dashed lines */}
				{outside.map((out, idx) => {
					const targetY = 64 + idx * 62 + 20;
					const srcGroup = out.fromGroups?.find((fg) => layout.blockMap.has(fg));
					const box = srcGroup ? layout.blockMap.get(srcGroup) : undefined;
					if (!box) return null;
					const x1 = box.left + box.width;
					const y1 = box.cy;
					const x2 = 888;
					return (
						<path
							key={out.id}
							d={`M${x1} ${y1} C${x1 + 60} ${y1} 820 ${targetY} ${x2} ${targetY}`}
							fill="none"
							stroke="var(--map-outside-line)"
							strokeWidth={1}
							strokeDasharray="2 3"
							strokeOpacity={activeGroupId && out.fromGroups?.includes(activeGroupId) ? 0.75 : 0.22}
						/>
					);
				})}
			</svg>

			{/* Group blocks */}
			{layout.blocks.map((b) => {
				const isSelected = b.group.id === activeGroupId;
				const isConnected = connectedIds.size === 0 || connectedIds.has(b.group.id);
				const cls = `map-blk${isSelected ? " sel" : isConnected ? " rel" : " dim"}`;
				return (
					<button
						key={b.group.id}
						type="button"
						className={cls}
						data-testid={`map-group-${b.group.id}`}
						data-group-id={b.group.id}
						data-map-state={isSelected ? "selected" : isConnected ? "related" : "dim"}
						style={
							{
								left: b.left,
								top: b.top,
								width: b.width,
								height: b.height,
								"--map-blk-color": b.color,
							} as CSSProperties
						}
						onClick={() => onSelectGroup(b.group.id)}
						onDoubleClick={() => onOpenGroup(b.group.id)}
					>
						<b>{b.group.label}</b>
						<small style={{ display: "flex", alignItems: "center", gap: 5 }}>
							{b.group.refreshing ? (
								<>
									<Loader2 size={10} strokeWidth={2.6} className="map-spin" aria-hidden="true" />
									{t("map.states.filesChanged", { count: b.group.changedFiles ?? 1 })}
								</>
							) : (
								<>
									{formatLineCount(b.group.lines)}
									{b.group.subtitle ? ` · ${b.group.subtitle}` : ""}
								</>
							)}
						</small>
					</button>
				);
			})}

			{/* Outside the repo column */}
			{outside.length > 0 ? (
				<>
					<div className="map-outh" style={{ top: 38 }}>
						{t("map.overview.outsideHeading")}
					</div>
					{outside.slice(0, 7).map((out, idx) => {
						const connected = !activeGroupId || Boolean(out.fromGroups?.some((fg) => connectedIds.has(fg)));
						return (
							<div
								key={out.id}
								className={`map-out${connected ? "" : " dim"}`}
								style={{ top: 64 + idx * 62 }}
								data-testid={`map-outside-${out.id}`}
							>
								<b>{out.name}</b>
								<small>{out.detail}</small>
							</div>
						);
					})}
				</>
			) : null}

			<MapUnreadFoldersStrip folders={unreadFolders} top={lastBandBottom} />
		</MapPanZoomCanvas>
	);
}
