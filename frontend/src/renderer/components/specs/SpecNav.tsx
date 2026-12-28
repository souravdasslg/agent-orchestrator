// Fork addition (Specs): the list beside the page: search, all features, the map, and every feature by name.
import { memo, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { areaLabel, groupByArea } from "../../lib/specs/spec-map";
import type { SpecFeatureView } from "../../lib/specs/spec-view";
import { Input } from "../ui/input";
import { Pressable } from "../ui/pressable";
import { RecheckDot } from "./SpecStatus";

export type SpecPlace = "all" | "map" | "feature";

export function SpecSearch({ query, onQuery }: { query: string; onQuery: (query: string) => void }) {
	const { t } = useTranslation();
	return (
		<Input
			type="search"
			value={query}
			onChange={(e) => onQuery(e.target.value)}
			onKeyDown={(e) => {
				if (e.key !== "Escape" || !query) return;
				e.stopPropagation();
				onQuery("");
			}}
			placeholder={t("specs.tree.search")}
			aria-label={t("specs.tree.search")}
			data-testid="specs-search"
		/>
	);
}

export const SpecNav = memo(function SpecNav({
	views,
	shown,
	place,
	currentId,
	query,
	onQuery,
	onPlace,
	onOpen,
}: {
	views: readonly SpecFeatureView[];
	/** What the search found, by feature, or null when nothing is searched for. */
	shown: ReadonlyMap<string, unknown> | null;
	place: SpecPlace;
	currentId: string | null;
	query: string;
	onQuery: (query: string) => void;
	onPlace: (place: "all" | "map") => void;
	onOpen: (featureId: string) => void;
}) {
	const { t } = useTranslation();
	const areas = useMemo(() => groupByArea(views), [views]);
	const row = (on: boolean) => ({ className: "sp-nav-row", "data-on": on, "aria-current": on ? ("page" as const) : undefined });
	return (
		<nav className="sp-nav" aria-label={t("specs.view.features")} data-testid="specs-tree">
			<div className="sp-nav-find">
				<SpecSearch query={query} onQuery={onQuery} />
			</div>
			<Pressable {...row(place === "all")} data-testid="specs-view-files" onClick={() => onPlace("all")}>
				{t("specs.nav.all")}
			</Pressable>
			<Pressable {...row(place === "map")} data-testid="specs-view-graph" onClick={() => onPlace("map")}>
				{t("specs.view.map")}
			</Pressable>
			{areas.map(({ area, views: inArea }) => {
				const list = shown ? inArea.filter((v) => shown.has(v.id)) : inArea;
				return list.length === 0 ? null : (
					<section key={area}>
						<h3>{areaLabel(area)}</h3>
						{list.map((view) => (
							<Pressable
								key={view.id}
								{...row(place === "feature" && currentId === view.id)}
								title={view.title}
								data-testid={`specs-tree-item-${view.id}`}
								onClick={() => onOpen(view.id)}
							>
								<span>{view.title}</span>
								{view.recheck.length > 0 ? <RecheckDot /> : null}
							</Pressable>
						))}
					</section>
				);
			})}
		</nav>
	);
});
