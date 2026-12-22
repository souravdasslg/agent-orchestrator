// Fork addition (Map): Data view showing SQL tables, sqlc queries, and Go store callers
// with read/write lines and schema inspector (matching map-data.html).
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ExternalLink, FileCode2 as FileCode, Route as RouteIcon, Table2 as TableIcon } from "../app-icons";
import type { CodemapDataView, CodemapOverview } from "../../lib/map/map-client";
import { formatRelativeAge } from "../../lib/map/layout";
import { MapPanZoomCanvas } from "./MapPanZoomCanvas";
import { formatBranchRef } from "./MapStatusBar";

const INITIAL_TABLE_COUNT = 7;
const TABLE_PAGE_SIZE = 50;

export interface MapDataProps {
	overview: CodemapOverview;
	dataView: CodemapDataView;
	initialTable?: string | null;
	onTraceFrom: (nodeId: string) => void;
	onOpenFile: (filePath: string, line?: number) => void;
}

export function MapData({ overview, dataView, initialTable, onTraceFrom, onOpenFile }: MapDataProps) {
	const { t } = useTranslation();
	const tables = dataView.tables ?? [];
	const [selectedTableName, setSelectedTableName] = useState<string | null>(
		initialTable ?? tables[0]?.name ?? null,
	);
	const [visibleTableCount, setVisibleTableCount] = useState(INITIAL_TABLE_COUNT);

	useEffect(() => {
		if (!initialTable) return;
		setSelectedTableName(initialTable);
		const idx = tables.findIndex((tbl) => tbl.name === initialTable);
		if (idx >= visibleTableCount) {
			setVisibleTableCount(idx + 1);
		}
	}, [initialTable, tables, visibleTableCount]);

	const activeTable = tables.find((tbl) => tbl.name === selectedTableName) ?? tables[0];
	const visibleTables = tables.slice(0, visibleTableCount);
	const activeIdx = Math.max(
		0,
		visibleTables.findIndex((tbl) => tbl.name === activeTable?.name),
	);
	const activeTableCenterY = 82 + activeIdx * 82 + 29;
	const queries = (activeTable?.queries ?? []).slice(0, 10);

	const branchRef = formatBranchRef(overview.branch, overview.commit);

	const contentHeight = Math.max(852, 82 + visibleTables.length * 82 + 80, 70 + queries.length * 54 + 80);

	return (
		<>
			<MapPanZoomCanvas
				testId="map-data-canvas"
				contentWidth={1080}
				contentHeight={contentHeight}
				overlay={
					<footer className="map-status" style={{ whiteSpace: "nowrap" }}>
						<span>
							{t("map.overview.factsFrom")} <b>{branchRef}</b>
						</span>
						<span className="map-num">
							<b>{tables.length.toLocaleString()}</b> {t("map.data.tables").toLowerCase()}
						</span>
						<span>{t("map.overview.refreshedAgo", { age: formatRelativeAge(overview.builtAt) })}</span>
						<span className="map-sp" />
						<span className="lg">
							<i style={{ background: "var(--map-write)" }} />
							{t("map.data.legendWrites")}
						</span>
						<span className="lg">
							<i style={{ background: "repeating-linear-gradient(90deg, var(--map-read-line) 0 3px, transparent 3px 6px)" }} />
							{t("map.data.legendReads")}
						</span>
						<span>{t("map.data.legendNote")}</span>
					</footer>
				}
			>
				{/* SVG connections */}
				<svg className="map-lines" width={1080} height={contentHeight} viewBox={`0 0 1080 ${contentHeight}`} aria-hidden="true">
					{queries.map((q, idx) => {
						const qy = 70 + idx * 54 + 21;
						return (
							<g key={q.id}>
								<path
									d={`M248 ${activeTableCenterY} C298 ${activeTableCenterY} 280 ${qy} 330 ${qy}`}
									fill="none"
									stroke={q.isWrite ? "var(--map-write)" : "var(--map-read-line)"}
									strokeWidth={q.isWrite ? 2 : 1.2}
									strokeDasharray={q.isWrite ? undefined : "3 3"}
									strokeOpacity={0.8}
								/>
								{q.storeCaller ? (
									<path
										d={`M630 ${qy} L740 ${qy}`}
										fill="none"
										stroke="var(--map-layer-storage)"
										strokeWidth={1.4}
										strokeOpacity={0.6}
									/>
								) : null}
							</g>
						);
					})}
				</svg>

				{/* Column headings */}
				<div style={{ position: "absolute", left: 28, top: 52, fontSize: 11.5, fontWeight: 600, color: "var(--map-text-canvas-secondary)" }}>
					{t("map.data.tables")}
				</div>
				<div style={{ position: "absolute", left: 330, top: 44, fontSize: 11.5, fontWeight: 600, color: "var(--map-text-canvas-secondary)" }}>
					{t("map.data.queriesOn", { table: activeTable?.name ?? "" })}
				</div>
				<div style={{ position: "absolute", left: 740, top: 44, fontSize: 11.5, fontWeight: 600, color: "var(--map-text-canvas-secondary)" }}>
					{t("map.data.calledFromStore")}
				</div>

				{/* Tables column */}
				{visibleTables.map((tbl, idx) => {
					const isSel = tbl.name === activeTable?.name;
					return (
						<button
							key={tbl.id}
							type="button"
							data-testid={`map-table-${tbl.name}`}
							onClick={() => setSelectedTableName(tbl.name)}
							style={{
								position: "absolute",
								left: 28,
								top: 82 + idx * 82,
								width: 220,
								height: 58,
								borderRadius: 8,
								border: `1px solid ${isSel ? "#8eabd2" : "#8eabd266"}`,
								background: isSel
									? "linear-gradient(#8eabd22a, #8eabd22a), var(--map-bg-canvas)"
									: "linear-gradient(#8eabd210, #8eabd210), var(--map-bg-canvas)",
								boxShadow: isSel ? "0 0 0 1px #8eabd2, 0 0 22px -4px #8eabd2" : undefined,
								opacity: isSel ? 1 : 0.75,
								padding: "0 12px",
								display: "flex",
								alignItems: "center",
								gap: 10,
								cursor: "pointer",
								textAlign: "left",
							}}
						>
							<TableIcon size={15} strokeWidth={2.24} color="#8eabd2" aria-hidden="true" />
							<div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0 }}>
								<b style={{ fontSize: 12.5, color: "var(--map-text-canvas-primary)", fontFamily: "var(--font-family-mono, ui-monospace, Menlo, monospace)", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
									{tbl.name}
								</b>
								<small style={{ fontSize: 10.5, color: "var(--map-text-canvas-secondary)" }}>
									{t("map.data.readsWrites", { reads: tbl.readCount, writes: tbl.writeCount })}
								</small>
							</div>
						</button>
					);
				})}

				{visibleTableCount < tables.length ? (
					<button
						type="button"
						onClick={() => setVisibleTableCount((c) => c + TABLE_PAGE_SIZE)}
						style={{
							position: "absolute",
							left: 28,
							top: 82 + visibleTables.length * 82,
							width: 220,
							height: 40,
							borderRadius: 8,
							border: "1px dashed var(--map-border-outside)",
							background: "transparent",
							display: "flex",
							alignItems: "center",
							padding: "0 12px",
							fontSize: 12,
							color: "var(--map-text-canvas-dim)",
							cursor: "pointer",
						}}
					>
						{t("map.data.moreTables", { count: tables.length - visibleTableCount })}
					</button>
				) : null}

				{/* Queries column */}
				{queries.map((q, idx) => (
					<button
						key={q.id}
						type="button"
						data-testid={`map-query-${q.name}`}
						onClick={() => onOpenFile(q.filePath, q.line)}
						style={{
							position: "absolute",
							left: 330,
							top: 70 + idx * 54,
							width: 300,
							height: 42,
							borderRadius: 7,
							border: `1px solid ${q.isWrite ? "var(--map-border-unread)" : "var(--map-border-card)"}`,
							background: "var(--map-bg-canvas)",
							padding: "0 11px",
							display: "flex",
							alignItems: "center",
							justifyContent: "space-between",
							cursor: "pointer",
							textAlign: "left",
						}}
					>
						<div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
							<b style={{ fontSize: 12, color: "var(--map-text-canvas-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
								{q.name}
							</b>
							<code style={{ font: "500 10px/1.3 var(--font-family-mono, ui-monospace, Menlo, monospace)", color: "var(--map-text-canvas-dim)" }}>
								{(q.filePath ?? "").split("/").pop()}:{q.line}
							</code>
						</div>
						<span style={{ fontSize: 10.5, fontWeight: 600, color: q.isWrite ? "var(--map-write)" : "var(--map-text-canvas-secondary)" }}>
							{q.verb}
						</span>
					</button>
				))}

				{/* Store callers column */}
				{queries.map((q, idx) =>
					q.storeCaller ? (
						<button
							key={`store-${q.id}`}
							type="button"
							onClick={() => q.storeFile && onOpenFile(q.storeFile, q.storeLine)}
							style={{
								position: "absolute",
								left: 740,
								top: 70 + idx * 54,
								width: 300,
								height: 42,
								borderRadius: 7,
								border: "1px solid #8eabd266",
								background: "linear-gradient(#8eabd210, #8eabd210), var(--map-bg-canvas)",
								padding: "0 11px",
								display: "flex",
								flexDirection: "column",
								justifyContent: "center",
								gap: 4,
								cursor: "pointer",
								textAlign: "left",
							}}
						>
							<b style={{ fontSize: 12, color: "var(--map-text-canvas-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
								{q.storeCaller}
							</b>
							<code style={{ font: "500 10px/1.3 var(--font-family-mono, ui-monospace, Menlo, monospace)", color: "var(--map-text-canvas-dim)" }}>
								{(q.storeFile ?? "").split("/").pop()}:{q.storeLine}
							</code>
						</button>
					) : null,
				)}
			</MapPanZoomCanvas>

			{/* Right Inspector */}
			<aside className="map-insp" data-testid="map-data-inspector">
				{activeTable ? (
					<>
						<div style={{ fontSize: 11.5, color: "var(--map-text-dim)" }}>{t("map.data.table")}</div>
						<h2 style={{ marginTop: 6, fontFamily: "var(--font-family-mono, ui-monospace, Menlo, monospace)" }}>
							{activeTable.name}
						</h2>
						<div className="meta">
							{(activeTable.columns ?? []).length} {t("map.data.columns").toLowerCase()} ·{" "}
							{t("map.data.readsWrites", { reads: activeTable.readCount, writes: activeTable.writeCount })}
						</div>
						<div className="map-chip">
							<FileCode size={12} strokeWidth={2.6} aria-hidden="true" />
							<span>{t("map.data.definedIn")}</span>
							<code>
								{(activeTable.filePath ?? "").split("/").pop()}:{activeTable.line}
							</code>
						</div>

						<div className="map-sec">
							{t("map.data.columns")}
							{activeTable.addedColumns > 0 ? (
								<span>{t("map.data.addedLater", { count: activeTable.addedColumns })}</span>
							) : null}
						</div>
						<div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 8 }}>
							{(activeTable.columns ?? []).slice(0, 13).map((col) => (
								<span
									key={col}
									style={{
										height: 22,
										padding: "0 7px",
										borderRadius: 5,
										background: "var(--map-bg-seg)",
										display: "inline-flex",
										alignItems: "center",
										font: "500 11px var(--font-family-mono, ui-monospace, Menlo, monospace)",
										color: "var(--map-text-secondary)",
									}}
								>
									{col}
								</span>
							))}
							{(activeTable.columns ?? []).length > 13 ? (
								<span style={{ height: 22, padding: "0 7px", display: "inline-flex", alignItems: "center", fontSize: 11.5, color: "var(--map-text-dim)" }}>
									+ {(activeTable.columns ?? []).length - 13}
								</span>
							) : null}
						</div>

						<div className="map-btns">
							<button
								type="button"
								className="map-btn"
								data-testid="map-trace-write-btn"
								onClick={() => onTraceFrom(activeTable.id)}
							>
								<RouteIcon size={13} strokeWidth={2.4} aria-hidden="true" />
								{t("map.actions.traceWrite")}
							</button>
							<button
								type="button"
								className="map-btn"
								data-testid="map-open-schema-btn"
								onClick={() => onOpenFile(activeTable.filePath, activeTable.line)}
							>
								<ExternalLink size={13} strokeWidth={2.4} aria-hidden="true" />
								{t("map.actions.openSchema")}
							</button>
						</div>
					</>
				) : null}
			</aside>
		</>
	);
}
