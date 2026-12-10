// Fork addition (Map): branch diff + blast-radius view matching map-changes.html.
import { GitCommit, GitFork, ListChecks } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CodemapChanges, CodemapOverview } from "../../lib/map/map-client";
import { computeOverviewLayout, formatLineCount, formatRelativeAge } from "../../lib/map/layout";

export interface MapChangesProps {
	overview: CodemapOverview;
	changes: CodemapChanges;
	availableCrewJobId?: string | null;
	onOpenCrewOverlay?: (jobId: string) => void;
	onOpenFile: (filePath: string, line?: number) => void;
}

export function MapChanges({
	overview,
	changes,
	availableCrewJobId,
	onOpenCrewOverlay,
	onOpenFile,
}: MapChangesProps) {
	const { t } = useTranslation();
	const [showTests, setShowTests] = useState(false);

	const layers = overview.layers ?? [];
	const groups = overview.groups ?? [];
	const layout = useMemo(() => computeOverviewLayout(layers, groups, [], null), [layers, groups]);

	const changedMap = useMemo(
		() => new Map((changes.changedGroups ?? []).map((g) => [g.groupId, g])),
		[changes.changedGroups],
	);
	const blastSet = useMemo(() => new Set(changes.blastRadiusGroups ?? []), [changes.blastRadiusGroups]);
	const topChanged = (changes.changedGroups ?? []).slice(0, 8);
	const maxLines = Math.max(1, ...topChanged.map((g) => g.total));

	const branchRef =
		changes.branch && overview.commit
			? `${changes.branch} · ${overview.commit}`
			: changes.branch || overview.branch || "";

	return (
		<>
			<div className="map-canvas" data-testid="map-changes-canvas">
				{/* Layer bands */}
				{layout.bands.map((b) => (
					<div key={b.layer.id} className="map-band" style={{ top: b.top, height: b.height }}>
						<div className="bl">
							<b>
								<i style={{ background: b.layer.color }} />
								{b.layer.name}
							</b>
						</div>
					</div>
				))}

				{/* Group blocks with changed / blast-radius / dim styling */}
				{layout.blocks.map((b) => {
					const ch = changedMap.get(b.group.id);
					const isBlast = !ch && blastSet.has(b.group.id);
					const firstFile = (changes.files ?? []).find((f) => f.groupId === b.group.id);
					return (
						<button
							key={b.group.id}
							type="button"
							data-testid={`map-changes-group-${b.group.id}`}
							data-change-state={ch ? "changed" : isBlast ? "blast" : "unchanged"}
							onClick={() => firstFile && onOpenFile(firstFile.path, 1)}
							className="map-blk"
							style={{
								left: b.left,
								top: b.top,
								width: b.width,
								height: b.height,
								color: b.color,
								borderColor: ch ? "#fff" : isBlast ? `${b.color}aa` : `${b.color}33`,
								borderStyle: isBlast ? "dashed" : "solid",
								background: ch
									? `linear-gradient(${b.color}30, ${b.color}30), var(--map-bg-canvas)`
									: isBlast
										? `linear-gradient(${b.color}14, ${b.color}14), var(--map-bg-canvas)`
										: "var(--map-bg-canvas)",
								boxShadow: ch ? `0 0 0 1px #ffffffaa, 0 0 24px -4px ${b.color}` : undefined,
								opacity: ch || isBlast ? 1 : 0.4,
							}}
						>
							<b>{b.group.label}</b>
							<small>
								{ch ? (
									<span style={{ color: "var(--map-added)" }}>
										{ch.total.toLocaleString()} {t("map.packages.lines")}
									</span>
								) : isBlast ? (
									t("map.changes.importsIt")
								) : (
									formatLineCount(b.group.lines)
								)}
							</small>
						</button>
					);
				})}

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
						<i style={{ background: "#fff" }} />
						{t("map.changes.legendChanged")}
					</span>
					<span className="lg">
						<i style={{ background: "repeating-linear-gradient(90deg, #a7b4c3 0 3px, transparent 3px 6px)" }} />
						{t("map.changes.legendBlast")}
					</span>
				</footer>
			</div>

			{/* Right Inspector */}
			<aside className="map-insp" data-testid="map-changes-inspector">
				<div style={{ fontSize: 11.5, color: "var(--map-text-dim)" }}>{t("map.changes.heading")}</div>
				<h2 style={{ marginTop: 6 }}>{changes.branch || overview.branch}</h2>
				<div className="meta">
					{t("map.changes.commitsAhead", {
						commits: changes.commitsAhead,
						base: changes.base || "main",
						files: changes.filesChanged,
					})}{" "}
					· <span style={{ color: "var(--map-added)" }}>+{changes.totalAdded.toLocaleString()}</span>{" "}
					<span style={{ color: "var(--map-upward)" }}>−{changes.totalDeleted.toLocaleString()}</span>
				</div>

				<div className="map-chip">
					<GitFork size={12} strokeWidth={2.6} aria-hidden="true" />
					<span>{t("map.changes.worktree")}</span>
					<code>{changes.worktreeName}</code>
					{availableCrewJobId && onOpenCrewOverlay ? (
						<button
							type="button"
							className="ch"
							data-testid="map-switch-crew-btn"
							onClick={() => onOpenCrewOverlay(availableCrewJobId)}
						>
							{t("map.crew.heading")}
						</button>
					) : null}
				</div>

				<div className="map-sec">
					{t("map.changes.whereChanged")}
					<span>{t("map.packages.lines")}</span>
				</div>
				{topChanged.map((g) => {
					const firstFile = (changes.files ?? []).find((f) => f.groupId === g.groupId);
					return (
						<button
							key={g.groupId}
							type="button"
							className="map-r"
							style={{ width: "100%", background: "none", border: "none", padding: 0, cursor: "pointer", textAlign: "left" }}
							onClick={() => firstFile && onOpenFile(firstFile.path, 1)}
						>
							<span className="nm" style={{ width: 150 }}>
								{g.groupId}
							</span>
							<span className="bar">
								<i style={{ width: `${(g.total / maxLines) * 100}%`, background: "var(--map-added)" }} />
							</span>
							<span className="n" style={{ width: 42 }}>
								{g.total.toLocaleString()}
							</span>
						</button>
					);
				})}

				{(changes.blastRadiusPackages ?? []).length > 0 ? (
					<div className="map-warn" style={{ background: "var(--map-write-bg)", marginTop: 12 }} data-testid="map-blast-warning">
						<b style={{ color: "var(--map-write)" }}>
							{t("map.changes.blastNote", { count: (changes.blastRadiusPackages ?? []).length })}
						</b>
					</div>
				) : null}

				{showTests && (changes.testCommands ?? []).length > 0 ? (
					<div style={{ marginTop: 10 }}>
						{(changes.testCommands ?? []).map((cmd) => (
							<div key={cmd} className="map-ev" style={{ cursor: "default" }}>
								<code>{cmd}</code>
							</div>
						))}
					</div>
				) : null}

				<div className="map-btns">
					<button
						type="button"
						className="map-btn"
						onClick={() => {
							const f = changes.files?.[0];
							if (f) onOpenFile(f.path, 1);
						}}
					>
						<GitCommit size={13} strokeWidth={2.4} aria-hidden="true" />
						{t("map.actions.showDiff")}
					</button>
					<button
						type="button"
						className="map-btn"
						data-testid="map-tests-to-run-btn"
						onClick={() => setShowTests((prev) => !prev)}
					>
						<ListChecks size={13} strokeWidth={2.4} aria-hidden="true" />
						{t("map.actions.testsToRun")}
					</button>
				</div>
			</aside>
		</>
	);
}
