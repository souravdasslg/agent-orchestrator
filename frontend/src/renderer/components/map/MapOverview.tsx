// Fork addition (Map): 2D architectural overview canvas matching map-overview.html.
import { Loader2 } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { CodemapOverview } from "../../lib/map/map-client";
import { computeOverviewLayout, formatLineCount, formatRelativeAge } from "../../lib/map/layout";
import { MapGroupedBanner, MapRefreshingPill, MapUnreadFoldersStrip } from "./MapStates";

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

	const activeGroupId = selectedGroupId ?? groups.find((g) => g.id === "internal/service")?.id ?? groups[0]?.id ?? null;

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

	const branchRef =
		overview.branch && overview.commit
			? `${overview.branch} · ${overview.commit}`
			: overview.branch || overview.commit || "";

	return (
		<div className="map-canvas" data-testid="map-overview-canvas">
			{overview.status === "refreshing" ? <MapRefreshingPill builtAt={overview.builtAt} /> : null}
			{/* Layer bands */}
			{layout.bands.map((b) => (
				<div key={b.layer.id} className="map-band" style={{ top: b.top, height: b.height }} data-layer-band={b.layer.id}>
					<div className="bl">
						<b>
							<i style={{ background: b.layer.color }} />
							{b.layer.name}
						</b>
						{b.subtitle ? <small>{b.subtitle}</small> : null}
					</div>
				</div>
			))}

			{/* Rollup edges + count badges */}
			<svg
				className="map-lines"
				width={layout.canvasWidth}
				height={layout.canvasHeight}
				viewBox={`0 0 ${layout.canvasWidth} ${layout.canvasHeight}`}
				aria-hidden="true"
			>
				{layout.edges.map((e, idx) => (
					<g key={`${e.rollup.fromId}-${e.rollup.toId}-${e.rollup.kind}-${idx}`}>
						<path
							d={e.d}
							fill="none"
							stroke={e.color}
							strokeWidth={e.strokeWidth}
							strokeDasharray={e.dashed ? "5 4" : undefined}
							strokeOpacity={e.highlighted ? 0.95 : 0.16}
						/>
						{e.highlighted && !e.dashed ? (
							<g>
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
									fill={e.rollup.upward ? "#ff6b6b" : "var(--map-text-canvas-primary)"}
								>
									{e.rollup.count}
								</text>
							</g>
						) : null}
						{e.dashed ? (
							<g>
								<rect
									x={e.badgeX + 14}
									y={148}
									width={112}
									height={18}
									rx={5}
									fill="var(--map-bg-canvas)"
									stroke="#62cf9c"
									strokeOpacity={0.5}
								/>
								<text x={e.badgeX + 70} y={161} textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--map-text-canvas-secondary)">
									{t("map.overview.httpRoutes", { count: e.rollup.count })}
								</text>
							</g>
						) : null}
					</g>
				))}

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
							stroke="rgba(200,215,235,0.4)"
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
				const cls = `map-blk${isSelected ? " sel" : isConnected ? "" : " dim"}`;
				return (
					<button
						key={b.group.id}
						type="button"
						className={cls}
						data-testid={`map-group-${b.group.id}`}
						data-group-id={b.group.id}
						style={{
							left: b.left,
							top: b.top,
							width: b.width,
							height: b.height,
							color: b.color,
							borderColor: isSelected ? b.color : `${b.color}66`,
							background: isSelected
								? `linear-gradient(${b.color}2e, ${b.color}2e), var(--map-bg-canvas)`
								: `linear-gradient(${b.color}14, ${b.color}14), var(--map-bg-canvas)`,
						}}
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

			<MapUnreadFoldersStrip folders={overview.unreadFolders ?? []} />
			{overview.groupedByFolder ? <MapGroupedBanner /> : null}

			{/* Status bar */}
			<footer className="map-status" data-testid="map-status-bar">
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
