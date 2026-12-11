// Fork addition (Map): Map state surfaces matching map-states.html:
// first build progress card, live refreshing pill, not-read hatched folder block, and large-repo grouped banner.
import { useTranslation } from "react-i18next";
import { Loader2 } from "../app-icons";
import type { CodemapLiveEvent, CodemapOverview } from "../../lib/map/map-client";
import { formatRelativeAge } from "../../lib/map/layout";

export interface MapBuildingStateProps {
	projectName: string;
	overview?: CodemapOverview;
	liveEvent?: CodemapLiveEvent | null;
}

/** First-build overlay with layer skeletons and live Go/TS/SQL progress bars. */
export function MapBuildingState({ projectName, overview, liveEvent }: MapBuildingStateProps) {
	const { t } = useTranslation();
	const phase = liveEvent?.phase ?? overview?.progress?.phase ?? "go";
	const done = liveEvent?.done ?? overview?.progress?.done ?? 0;
	const total = liveEvent?.total ?? overview?.progress?.total ?? 0;

	const goPct = phase === "go" ? (total > 0 ? Math.round((done / total) * 100) : 35) : 100;
	const tsPct = phase === "ts" ? (total > 0 ? Math.round((done / total) * 100) : 45) : phase === "sql" || phase === "rules" || phase === "done" ? 100 : 0;
	const sqlPct = phase === "sql" ? (total > 0 ? Math.round((done / total) * 100) : 50) : phase === "rules" || phase === "done" ? 100 : 0;

	const skeletonBars = [
		{ top: 60, width: 300, color: "#5cc8e8" },
		{ top: 112, width: 180, color: "#a993f5" },
		{ top: 164, width: 240, color: "#62cf9c" },
		{ top: 216, width: 380, color: "#f08cb0" },
		{ top: 268, width: 220, color: "#8eabd2" },
	];

	const rows = [
		{
			label: t("map.overview.goPackages"),
			pct: goPct,
			color: "#f08cb0",
			status: goPct >= 100 ? t("map.states.done") : total > 0 ? t("map.states.ofTotal", { done, total }) : "",
		},
		{
			label: t("map.overview.tsFiles"),
			pct: tsPct,
			color: "#5cc8e8",
			status: tsPct >= 100 ? t("map.states.done") : phase === "ts" && total > 0 ? t("map.states.ofTotal", { done, total }) : t("map.states.ofTotal", { done: 0, total: overview?.tsFiles ?? 0 }),
		},
		{
			label: t("map.data.tables"),
			pct: sqlPct,
			color: "#8eabd2",
			status: sqlPct >= 100 ? t("map.states.done") : t("map.states.ofTotal", { done: phase === "sql" ? done : 0, total: overview?.tablesCount ?? 0 }),
		},
	];

	return (
		<div className="map-canvas full-width" data-testid="map-state-building">
			{skeletonBars.map((bar) => (
				<div
					key={bar.top}
					style={{
						position: "absolute",
						left: 150,
						top: bar.top,
						width: bar.width,
						height: 40,
						borderRadius: 7,
						background: `linear-gradient(90deg, ${bar.color}10, ${bar.color}22, ${bar.color}10)`,
						border: `1px solid ${bar.color}33`,
					}}
				/>
			))}

			<div
				style={{
					position: "absolute",
					left: "50%",
					top: "40%",
					transform: "translate(-50%, -50%)",
					width: 380,
					padding: "18px 20px",
					borderRadius: 12,
					background: "var(--map-bg-card)",
					border: "1px solid var(--map-border-card)",
					boxShadow: "var(--map-shadow-card)",
					display: "flex",
					flexDirection: "column",
					gap: 14,
				}}
			>
				<b style={{ fontSize: 14, color: "var(--map-text-canvas-primary)" }}>
					{t("map.states.reading", { name: projectName })}
				</b>
				{rows.map((r) => (
					<div key={r.label} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
						<div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--map-text-canvas-secondary)" }}>
							<span>{r.label}</span>
							<span className="map-num" style={{ color: r.pct >= 100 ? "var(--map-added)" : "var(--map-text-canvas-primary)" }}>
								{r.status}
							</span>
						</div>
						<div style={{ height: 5, borderRadius: 3, background: "var(--map-bg-progress-track)" }}>
							<div style={{ height: "100%", width: `${Math.max(0, Math.min(100, r.pct))}%`, borderRadius: 3, background: r.color }} />
						</div>
					</div>
				))}
				<small style={{ fontSize: 11.5, color: "var(--map-text-canvas-dim)" }}>
					{t("map.states.localOnly")}
				</small>
			</div>
		</div>
	);
}

/** Floating top-right pill shown while an incremental refresh runs. */
export function MapRefreshingPill({ builtAt }: { builtAt?: string }) {
	const { t } = useTranslation();
	return (
		<div
			data-testid="map-state-refreshing"
			style={{
				position: "absolute",
				right: 16,
				top: 12,
				height: 24,
				padding: "0 10px",
				borderRadius: 12,
				background: "var(--map-bg-pill-subtle)",
				display: "flex",
				alignItems: "center",
				gap: 6,
				fontSize: 11.5,
				color: "var(--map-text-canvas-secondary)",
				zIndex: 4,
			}}
		>
			<Loader2 size={12} strokeWidth={2.6} className="map-spin" aria-hidden="true" />
			<span>{t("map.states.updating", { age: formatRelativeAge(builtAt) })}</span>
		</div>
	);
}

/** Hatched dashed folder band inside the pannable canvas below active layer bands (matching Map-States). */
export function MapUnreadFoldersStrip({
	folders,
	top,
}: {
	folders: NonNullable<CodemapOverview["unreadFolders"]>;
	top: number;
}) {
	const { t } = useTranslation();
	if (!folders || folders.length === 0) return null;
	const shown = folders.slice(0, 4);
	return (
		<div
			className="map-band map-band-unread"
			data-testid="map-state-unread"
			style={{ top, height: 100 }}
		>
			<div className="bl">
				<b>
					<i style={{ background: "var(--map-border-unread)" }} />
					{t("map.states.notReadHeading", "Not read")}
				</b>
				<small>{t("map.states.notReadNote")}</small>
			</div>
			<div
				style={{
					position: "absolute",
					left: 162,
					right: 12,
					top: 24,
					display: "flex",
					alignItems: "center",
					gap: 8,
					overflow: "hidden",
				}}
			>
				{shown.map((uf) => (
					<div
						key={`${uf.path}-${uf.language}`}
						title={t("map.states.notReadNote")}
						style={{
							width: 196,
							flex: "0 1 196px",
							minWidth: 120,
							height: 52,
							borderRadius: 7,
							border: "1px dashed var(--map-border-unread)",
							background: "var(--map-bg-unread-hatch)",
							padding: "0 11px",
							display: "flex",
							flexDirection: "column",
							justifyContent: "center",
							gap: 4,
						}}
					>
						<b style={{ fontSize: 12, color: "var(--map-text-canvas-secondary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
							{uf.path}
						</b>
						<small style={{ fontSize: 10.5, color: "var(--map-text-canvas-dim)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
							{t("map.states.notRead", { lang: uf.language, count: uf.files })}
						</small>
					</div>
				))}
				{folders.length > shown.length ? (
					<span style={{ fontSize: 11, color: "var(--map-text-canvas-dim)", whiteSpace: "nowrap" }}>
						+{folders.length - shown.length}
					</span>
				) : null}
			</div>
		</div>
	);
}

/** Bottom banner shown when a large repo (>400 packages) starts grouped by folder. */
export function MapGroupedBanner() {
	const { t } = useTranslation();
	return (
		<div
			data-testid="map-state-grouped"
			style={{
				position: "absolute",
				left: 16,
				right: 206,
				bottom: 40,
				padding: "12px 14px",
				borderRadius: 10,
				background: "var(--map-bg-card)",
				border: "1px solid var(--map-border-card)",
				fontSize: 12,
				lineHeight: 1.5,
				color: "var(--map-text-canvas-secondary)",
				zIndex: 4,
			}}
		>
			<b style={{ color: "var(--map-text-canvas-primary)" }}>{t("map.states.groupedTitle")}</b>{" "}
			{t("map.states.groupedBody")}
		</div>
	);
}
