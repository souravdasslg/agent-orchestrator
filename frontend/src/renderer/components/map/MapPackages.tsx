// Fork addition (Map): in-place group drill-down showing packages sized by lines,
// callers above, dependencies below, and file-list inspector (matching map-packages.html).
import { Crosshair } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, ExternalLink, Tag } from "../app-icons";
import type { CodemapGroupPackages, CodemapOverview } from "../../lib/map/map-client";
import { formatLineCount, layerColor, maxOf } from "../../lib/map/layout";
import { MapPanZoomCanvas } from "./MapPanZoomCanvas";
import { MapStatusBar } from "./MapStatusBar";

const PACKAGE_PAGE_SIZE = 80;

export interface MapPackagesProps {
	overview: CodemapOverview;
	groupData: CodemapGroupPackages;
	onBackToOverview: () => void;
	onFocusNode: (nodeId: string) => void;
	onOpenFile: (filePath: string, line?: number) => void;
}

export function MapPackages({
	overview,
	groupData,
	onBackToOverview,
	onFocusNode,
	onOpenFile,
}: MapPackagesProps) {
	const { t } = useTranslation();
	const pkgs = groupData.packages ?? [];
	const [selectedPkg, setSelectedPkg] = useState<string | null>(pkgs[0]?.pkg ?? null);
	const [visibleCount, setVisibleCount] = useState(PACKAGE_PAGE_SIZE);

	const activePkg = pkgs.find((p) => p.pkg === selectedPkg) ?? pkgs[0];
	const visiblePkgs = pkgs.slice(0, visibleCount);
	const color = layerColor(groupData.layer);
	const layerName = overview.layers?.find((l) => l.id === groupData.layer)?.name ?? groupData.layer;
	const maxPkgLines = maxOf(pkgs, (p) => p.lines, 1);
	const maxSqrt = Math.sqrt(maxPkgLines);

	const aboveChips = (groupData.above ?? []).slice(0, 6);
	const belowChips = (activePkg?.imports ?? groupData.below ?? []).slice(0, 8);
	const upwardSet = new Set(activePkg?.upward ?? []);
	const fileList = activePkg?.fileList ?? [];
	const maxFileLines = maxOf(fileList, (f) => f.lines, 1);

	return (
		<>
			<MapPanZoomCanvas
				testId="map-packages-canvas"
				contentWidth={1080}
				contentHeight={700}
				overlay={<MapStatusBar overview={overview} legend={<span>{t("map.packages.escHint")}</span>} />}
			>
				{/* Breadcrumb */}
				<div
					style={{
						position: "absolute",
						left: 16,
						top: 16,
						display: "flex",
						alignItems: "center",
						gap: 6,
						fontSize: 12.5,
						color: "var(--map-text-canvas-dim)",
					}}
				>
					<button
						type="button"
						onClick={onBackToOverview}
						data-testid="map-breadcrumb-root"
						style={{
							background: "none",
							border: "none",
							color: "var(--map-text-canvas-secondary)",
							fontWeight: 500,
							cursor: "pointer",
							padding: 0,
						}}
					>
						{overview.projectName}
					</button>
					<ChevronRight size={12} strokeWidth={2.6} aria-hidden="true" />
					<button
						type="button"
						onClick={onBackToOverview}
						style={{
							background: "none",
							border: "none",
							color: "var(--map-text-canvas-secondary)",
							fontWeight: 500,
							cursor: "pointer",
							padding: 0,
						}}
					>
						{layerName}
					</button>
					<ChevronRight size={12} strokeWidth={2.6} aria-hidden="true" />
					<span style={{ color: "var(--map-text-canvas-primary)", fontWeight: 600 }}>{groupData.groupId}</span>
				</div>

				{/* Above callers strip */}
				<div
					style={{
						position: "absolute",
						left: 16,
						right: 16,
						top: 70,
						height: 58,
						borderRadius: 10,
						border: "1px solid #62cf9c33",
						background: "#62cf9c0d",
						display: "flex",
						alignItems: "center",
						gap: 10,
						padding: "0 14px",
					}}
				>
					<span style={{ display: "flex", alignItems: "center", gap: 7, width: 120, fontSize: 12, fontWeight: 600, color: "var(--map-text-canvas-primary)" }}>
						<i style={{ width: 8, height: 8, borderRadius: 2, display: "block", background: "#62cf9c" }} />
						{t("map.layers.entry")}
					</span>
					{aboveChips.map((ab) => {
						const usesActive = Boolean(activePkg?.importedBy?.includes(ab));
						return (
							<span
								key={ab}
								style={{
									height: 34,
									padding: "0 10px",
									borderRadius: 7,
									border: `1px solid ${usesActive ? "#62cf9c" : "#62cf9c66"}`,
									background: usesActive ? "#62cf9c26" : "#62cf9c12",
									display: "flex",
									flexDirection: "column",
									justifyContent: "center",
									gap: 3,
									fontSize: 11.5,
									fontWeight: 600,
									color: "var(--map-text-canvas-primary)",
								}}
							>
								{ab.replace(/^internal\//, "")}
							</span>
						);
					})}
				</div>

				{/* Expanded group package grid */}
				<div
					data-map-scrollable="true"
					style={{
						position: "absolute",
						left: 16,
						right: 16,
						top: 152,
						height: 420,
						borderRadius: 12,
						border: `1px solid ${color}55`,
						background: `${color}08`,
						padding: "40px 14px 14px",
						overflowY: "auto",
					}}
				>
					<div
						style={{
							position: "absolute",
							left: 14,
							top: 13,
							display: "flex",
							alignItems: "center",
							gap: 8,
							fontSize: 12.5,
							fontWeight: 600,
							color: "var(--map-text-canvas-primary)",
						}}
					>
						<i style={{ width: 8, height: 8, borderRadius: 2, display: "block", background: color }} />
						{groupData.groupId}
						<span style={{ fontWeight: 500, color: "var(--map-text-canvas-dim)" }}>
							{t("map.packages.sizedByLines", { count: pkgs.length })}
						</span>
					</div>

					<div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignContent: "flex-start" }}>
						{visiblePkgs.map((p) => {
							const isSel = activePkg?.pkg === p.pkg;
							const w = Math.round(Math.max(96, Math.min(275, 96 + (Math.sqrt(Math.max(1, p.lines)) / maxSqrt) * 179)));
							return (
								<button
									key={p.pkg}
									type="button"
									data-testid={`map-pkg-${p.name}`}
									onClick={() => setSelectedPkg(p.pkg)}
									onDoubleClick={() => onFocusNode(p.id)}
									style={{
										width: w,
										height: 52,
										borderRadius: 7,
										border: `1px solid ${isSel ? color : `${color}55`}`,
										background: isSel
											? `linear-gradient(${color}30, ${color}30), var(--map-bg-canvas)`
											: `linear-gradient(${color}10, ${color}10), var(--map-bg-canvas)`,
										boxShadow: isSel ? `0 0 0 1.5px ${color}, 0 0 22px -2px ${color}` : undefined,
										padding: "0 9px",
										display: "flex",
										flexDirection: "column",
										justifyContent: "center",
										gap: 4,
										overflow: "hidden",
										textAlign: "left",
										cursor: "pointer",
									}}
								>
									<b style={{ fontSize: 11.5, fontWeight: 600, color: "var(--map-text-canvas-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
										{p.name}
									</b>
									<small style={{ fontSize: 10, color: "var(--map-text-canvas-secondary)", fontVariantNumeric: "tabular-nums" }}>
										{formatLineCount(p.lines)}
									</small>
								</button>
							);
						})}
						{visibleCount < pkgs.length ? (
							<button
								type="button"
								className="map-btn"
								data-testid="map-packages-show-more"
								onClick={() => setVisibleCount((c) => c + PACKAGE_PAGE_SIZE)}
								style={{ height: 52 }}
							>
								+{pkgs.length - visibleCount} {t("map.search.group.packages").toLowerCase()}
							</button>
						) : null}
					</div>
				</div>

				{/* Below dependencies strip */}
				<div
					style={{
						position: "absolute",
						left: 16,
						right: 16,
						top: 592,
						height: 58,
						borderRadius: 10,
						border: "1px solid #c9ced633",
						background: "#c9ced60d",
						display: "flex",
						alignItems: "center",
						gap: 10,
						padding: "0 14px",
					}}
				>
					<span style={{ display: "flex", alignItems: "center", gap: 7, width: 120, fontSize: 12, fontWeight: 600, color: "var(--map-text-canvas-primary)" }}>
						<i style={{ width: 8, height: 8, borderRadius: 2, display: "block", background: "#c9ced6" }} />
						{t("map.packages.below")}
					</span>
					{belowChips.map((dep) => {
						const isUp = upwardSet.has(dep);
						return (
							<span
								key={dep}
								style={{
									height: 34,
									padding: "0 10px",
									borderRadius: 7,
									border: `1px solid ${isUp ? "#ff6b6b66" : "#c9ced6"}`,
									background: isUp ? "#ff6b6b12" : "#c9ced626",
									display: "flex",
									flexDirection: "column",
									justifyContent: "center",
									gap: 3,
									fontSize: 11.5,
									fontWeight: 600,
									color: "var(--map-text-canvas-primary)",
								}}
							>
								{dep.replace(/^internal\//, "")}
								{isUp ? (
									<small style={{ fontSize: 10, fontWeight: 500, color: "var(--map-text-canvas-secondary)" }}>
										{t("map.packages.pointsUp")}
									</small>
								) : null}
							</span>
						);
					})}
				</div>
			</MapPanZoomCanvas>

			{/* Right Inspector for selected package */}
			<aside className="map-insp" data-testid="map-packages-inspector">
				{activePkg ? (
					<>
						<h2>
							<i style={{ background: color }} />
							{activePkg.pkg.replace(/^internal\//, "")}
						</h2>
						<div className="meta">
							{layerName} · {activePkg.files} {t("map.packages.files").toLowerCase()} · {activePkg.lines.toLocaleString()}{" "}
							{t("map.packages.lines")}
						</div>
						<div className="map-chip">
							<Tag size={12} strokeWidth={2.6} aria-hidden="true" />
							<span>{t("map.overview.layerByRule")}</span>
							<code>{groupData.ruleGlob || `${groupData.groupId}/**`}</code>
						</div>

						<div className="map-sec">
							{t("map.packages.files")}
							<span>{t("map.packages.lines")}</span>
						</div>
						{fileList.slice(0, 10).map((f) => (
							<button
								key={f.path}
								type="button"
								className="map-r"
								style={{ width: "100%", background: "none", border: "none", cursor: "pointer", padding: 0, textAlign: "left" }}
								onClick={() => onOpenFile(f.path, 1)}
							>
								<span className="nm" style={{ width: 120, fontFamily: "var(--font-family-mono, ui-monospace, Menlo, monospace)", fontSize: 12 }}>
									{f.name}
								</span>
								<span className="bar">
									<i style={{ width: `${(f.lines / maxFileLines) * 100}%`, background: color }} />
								</span>
								<span className="n" style={{ width: 34 }}>
									{f.lines}
								</span>
							</button>
						))}

						<div className="map-btns">
							<button
								type="button"
								className="map-btn pri"
								data-testid="map-focus-symbol-btn"
								onClick={() => onFocusNode(fileList[0] ? `file:${fileList[0].path}` : activePkg.id)}
							>
								<Crosshair className="size-icon-sm" strokeWidth={2.4} aria-hidden="true" />
								{t("map.actions.focusSymbol")}
							</button>
							<button
								type="button"
								className="map-btn"
								data-testid="map-open-folder-btn"
								onClick={() => onOpenFile(activePkg.dirPath ?? activePkg.pkg)}
							>
								<ExternalLink size={13} strokeWidth={2.4} aria-hidden="true" />
								{t("map.actions.openFolder")}
							</button>
						</div>
					</>
				) : null}
			</aside>
		</>
	);
}
