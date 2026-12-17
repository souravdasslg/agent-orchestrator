// Fork addition (Map): shared status footer displaying branch/commit ref,
// dynamic per-language counts for the languages actually present in the project,
// refresh age, and view-specific legend items.
import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { BandBox } from "../../lib/map/layout";
import { formatRelativeAge } from "../../lib/map/layout";
import type { CodemapOverview } from "../../lib/map/map-client";

const LANG_DISPLAY_NAMES: Record<string, string> = {
	go: "Go",
	typescript: "TS",
	tsx: "TS",
	javascript: "JS",
	dart: "Dart",
	swift: "Swift",
	kotlin: "Kotlin",
	sql: "SQL",
};

function displayLanguageName(lang: string): string {
	const key = lang.toLowerCase();
	return LANG_DISPLAY_NAMES[key] ?? (lang ? lang[0]!.toUpperCase() + lang.slice(1) : lang);
}

export function formatBranchRef(branch?: string, commit?: string): string {
	if (branch && commit) return `${branch} · ${commit}`;
	return branch || commit || "";
}

export interface MapStatusBarProps {
	overview: CodemapOverview;
	branchOverride?: string;
	testId?: string;
	legend?: ReactNode;
}

/** Shared horizontal architectural layer bands rendered on Overview, Changes, and Crew canvases. */
export function MapLayerBands({
	bands,
	showSubtitles = false,
	selectedLayerId,
}: {
	bands: readonly BandBox[];
	showSubtitles?: boolean;
	selectedLayerId?: string | null;
}) {
	return (
		<>
			{bands.map((b) => (
				<div
					key={b.layer.id}
					className="map-band"
					style={{ top: b.top, height: b.height }}
					data-layer-band={b.layer.id}
					data-band-selected={selectedLayerId === b.layer.id ? "true" : undefined}
				>
					<div className="bl">
						<b>
							<i style={{ "--map-band-color": b.layer.color } as CSSProperties} />
							{b.layer.name}
						</b>
						{showSubtitles && b.subtitle ? <small>{b.subtitle}</small> : null}
					</div>
				</div>
			))}
		</>
	);
}

export function MapStatusBar({ overview, branchOverride, testId, legend }: MapStatusBarProps) {
	const { t } = useTranslation();
	const branchRef = formatBranchRef(branchOverride ?? overview.branch, overview.commit);
	const counts = (overview.languageCounts ?? []).filter((c) => c.files > 0 || c.packages > 0);
	const hasGo = counts.some((c) => c.language === "go") || overview.goPackages > 0;
	const hasTS = counts.some((c) => c.language === "typescript") || overview.tsFiles > 0;
	const otherLangs = counts.filter((c) => c.language !== "go" && c.language !== "typescript");

	const totalImports = overview.totalImports ?? overview.goImports ?? 0;
	const fallbackFiles = (overview.groups ?? []).reduce((sum, g) => sum + (g.files ?? 0), 0);

	return (
		<footer className="map-status" data-testid={testId}>
			<span>
				{t("map.overview.factsFrom")} <b>{branchRef}</b>
			</span>

			{hasGo ? (
				<span className="map-num">
					<b>{(overview.goPackages || counts.find((c) => c.language === "go")?.packages || 0).toLocaleString()}</b>{" "}
					{t("map.overview.goPackages")}
				</span>
			) : null}

			{hasTS ? (
				<span className="map-num">
					<b>{(overview.tsFiles || counts.find((c) => c.language === "typescript")?.files || 0).toLocaleString()}</b>{" "}
					{t("map.overview.tsFiles")}
				</span>
			) : null}

			{otherLangs.slice(0, 3).map((lc) => (
				<span key={lc.language} className="map-num">
					<b>{lc.files.toLocaleString()}</b>{" "}
					{t("map.overview.languageFiles", {
						lang: displayLanguageName(lc.language),
						defaultValue: "{{lang}} files",
					})}
				</span>
			))}

			{!hasGo && !hasTS && otherLangs.length === 0 && fallbackFiles > 0 ? (
				<span className="map-num">
					<b>{fallbackFiles.toLocaleString()}</b> {t("map.packages.files").toLowerCase()}
				</span>
			) : null}

			{hasGo && overview.goImports > 0 ? (
				<span className="map-num">
					<b>{overview.goImports.toLocaleString()}</b> {t("map.overview.goImports")}
				</span>
			) : totalImports > 0 ? (
				<span className="map-num">
					<b>{totalImports.toLocaleString()}</b> {t("map.overview.legendImports")}
				</span>
			) : null}

			<span>{t("map.overview.refreshedAgo", { age: formatRelativeAge(overview.builtAt) })}</span>
			<span className="map-sp" />
			{legend}
		</footer>
	);
}
