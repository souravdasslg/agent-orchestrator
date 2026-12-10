// Fork addition (Map): right-hand 360px inspector for Overview & 2.5D views,
// including layer-rule reassignment menu, Uses/Used-by bars, upward warning, and clickable evidence.
import { ExternalLink, FolderTree, Tag } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CodemapLayerRule, CodemapOverview } from "../../lib/map/map-client";
import { formatLineCount, layerColor } from "../../lib/map/layout";

export interface MapInspectorProps {
	overview: CodemapOverview;
	selectedGroupId: string | null;
	onChangeLayer: (groupId: string, glob: string, nextLayer: string) => void;
	onOpenPackages: (groupId: string) => void;
	onOpenFile: (filePath: string, line?: number) => void;
}

export function MapInspector({
	overview,
	selectedGroupId,
	onChangeLayer,
	onOpenPackages,
	onOpenFile,
}: MapInspectorProps) {
	const { t } = useTranslation();
	const [menuOpen, setMenuOpen] = useState(false);

	const groups = overview.groups ?? [];
	const layers = overview.layers ?? [];
	const rollups = overview.rollups ?? [];
	const group = groups.find((g) => g.id === selectedGroupId) ?? groups.find((g) => g.id === "internal/service") ?? groups[0];

	const groupById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);
	const layerById = useMemo(() => new Map(layers.map((l) => [l.id, l])), [layers]);

	if (!group) {
		return <aside className="map-insp" data-testid="map-inspector" />;
	}

	const color = layerById.get(group.layer)?.color ?? layerColor(group.layer);
	const layerName = layerById.get(group.layer)?.name ?? group.layer;

	const uses = rollups
		.filter((r) => r.fromId === group.id && r.kind === "import")
		.sort((a, b) => b.count - a.count)
		.slice(0, 6);
	const usedBy = rollups
		.filter((r) => r.toId === group.id && r.kind === "import")
		.sort((a, b) => b.count - a.count)
		.slice(0, 4);

	const maxBar = Math.max(1, ...uses.map((u) => u.count), ...usedBy.map((u) => u.count));
	const upwardUses = uses.filter((u) => u.upward);
	const ruleGlob = group.ruleGlob || `${group.id}/**`;

	return (
		<aside className="map-insp" data-testid="map-inspector">
			<h2>
				<i style={{ background: color }} />
				{group.id}
			</h2>
			<div className="meta">
				{layerName} · {group.packages} {t("map.search.group.packages").toLowerCase()} · {group.files}{" "}
				{t("map.packages.files").toLowerCase()} · {formatLineCount(group.lines)} {t("map.packages.lines")}
			</div>

			<div className="map-chip" style={{ position: "relative" }}>
				<Tag size={12} strokeWidth={2.6} aria-hidden="true" />
				<span>{t("map.overview.layerByRule")}</span>
				<code>{ruleGlob}</code>
				<button
					type="button"
					className="ch"
					data-testid="map-change-layer-btn"
					onClick={() => setMenuOpen((prev) => !prev)}
				>
					{t("map.actions.change")}
				</button>

				{menuOpen ? (
					<div
						role="menu"
						data-testid="map-layer-menu"
						style={{
							position: "absolute",
							right: 0,
							top: 32,
							width: 180,
							borderRadius: 8,
							background: "var(--map-bg-popover)",
							border: "1px solid var(--map-border-popover)",
							boxShadow: "0 12px 32px rgba(0,0,0,0.45)",
							padding: 4,
							zIndex: 20,
						}}
					>
						{layers.map((l) => (
							<button
								key={l.id}
								type="button"
								role="menuitem"
								data-testid={`map-layer-option-${l.id}`}
								style={{
									width: "100%",
									height: 28,
									padding: "0 8px",
									borderRadius: 6,
									border: "none",
									background: l.id === group.layer ? "var(--map-bg-seg-on)" : "transparent",
									color: "var(--map-text-primary)",
									display: "flex",
									alignItems: "center",
									gap: 8,
									fontSize: 12.5,
									cursor: "pointer",
									textAlign: "left",
								}}
								onClick={() => {
									setMenuOpen(false);
									onChangeLayer(group.id, `${group.id}/**`, l.id);
								}}
							>
								<i style={{ width: 8, height: 8, borderRadius: 2, background: l.color, display: "block" }} />
								<span>{l.name}</span>
							</button>
						))}
					</div>
				) : null}
			</div>

			{uses.length > 0 ? (
				<>
					<div className="map-sec">
						{t("map.overview.uses")}
						<span>{t("map.overview.packagesThatImport")}</span>
					</div>
					{uses.map((u) => {
						const target = groupById.get(u.toId);
						const barColor = u.upward ? "var(--map-upward)" : layerColor(target?.layer ?? "core");
						return (
							<div key={u.toId} className="map-r">
								<span className="nm">{target?.label ?? u.toId}</span>
								<span className="bar">
									<i style={{ width: `${(u.count / maxBar) * 100}%`, background: barColor }} />
								</span>
								<span className="n">{u.count}</span>
							</div>
						);
					})}
				</>
			) : null}

			{upwardUses.length > 0 ? (
				<div className="map-warn" data-testid="map-upward-warning">
					<b>{t("map.overview.pointsUpTitle")}</b>{" "}
					{upwardUses
						.map((u) => `${u.count} → ${u.toId}`)
						.join(", ")}
				</div>
			) : null}

			{usedBy.length > 0 ? (
				<>
					<div className="map-sec">{t("map.overview.usedBy")}</div>
					{usedBy.map((u) => {
						const src = groupById.get(u.fromId);
						const barColor = layerColor(src?.layer ?? "core");
						return (
							<div key={u.fromId} className="map-r">
								<span className="nm">{src?.label ?? u.fromId}</span>
								<span className="bar">
									<i style={{ width: `${(u.count / maxBar) * 100}%`, background: barColor }} />
								</span>
								<span className="n">{u.count}</span>
							</div>
						);
					})}
				</>
			) : null}

			<div className="map-btns">
				<button
					type="button"
					className="map-btn"
					data-testid="map-show-packages-btn"
					onClick={() => onOpenPackages(group.id)}
				>
					<FolderTree size={13} strokeWidth={2.4} aria-hidden="true" />
					{t("map.actions.showPackages", { count: group.packages })}
				</button>
				<button
					type="button"
					className="map-btn"
					data-testid="map-open-editor-btn"
					onClick={() => onOpenFile(group.id)}
				>
					<ExternalLink size={13} strokeWidth={2.4} aria-hidden="true" />
					{t("map.actions.openInEditor")}
				</button>
			</div>
		</aside>
	);
}

/** Merges a single folder rule change into existing user rules (preserving other user overrides). */
export function mergeUserLayerRule(
	existingRules: readonly CodemapLayerRule[] | undefined,
	glob: string,
	layer: string,
): CodemapLayerRule[] {
	const userOnly = (existingRules ?? []).filter((r) => r.origin === "user" && r.glob !== glob);
	return [{ glob, layer, origin: "user", priority: 200 }, ...userOnly];
}
