// Fork addition (Specs): every feature in one line, and what a search or a filter finds in them.
import { useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { areaLabel, groupByArea } from "../../lib/specs/spec-map";
import { firstSentence, matchesFilter, upperFirst, type SpecFeatureView, type SpecFilter, type SpecRuleView } from "../../lib/specs/spec-view";
import { Pressable } from "../ui/pressable";
import { GapMark, RecheckDot } from "./SpecStatus";
import type { OpenSpec } from "./SpecText";

const RULES_SHOWN = 6;

export interface SpecRecordGroup {
	id: string;
	label: string;
	records: ReadonlyArray<{ id: string; title: string }>;
}

export function SpecOverview({
	views,
	hits,
	filter,
	search,
	tools,
	recordGroups,
	onOpen,
}: {
	views: readonly SpecFeatureView[];
	/** What the search found, or null when nothing is searched for. */
	hits: ReadonlyMap<string, readonly SpecRuleView[]> | null;
	filter: SpecFilter | null;
	/** The search field, for windows too narrow for the list beside the page. */
	search: ReactNode;
	tools: ReactNode;
	recordGroups: readonly SpecRecordGroup[];
	onOpen: OpenSpec;
}) {
	const { t } = useTranslation();
	const areas = useMemo(() => {
		const rulesOf = (view: SpecFeatureView) => {
			const found = hits ? (hits.get(view.id) ?? []) : filter ? view.rules : [];
			return found.filter((r) => matchesFilter(view, r, filter));
		};
		return groupByArea(views)
			.map(({ area, views: inArea }) => ({
				area,
				rows: inArea.map((view) => ({ view, rules: rulesOf(view) })).filter(({ view, rules }) => (filter ? rules.length > 0 : !hits || hits.has(view.id))),
			}))
			.filter((a) => a.rows.length > 0);
	}, [views, hits, filter]);
	const shown = areas.flatMap((a) => a.rows);
	const rules = shown.reduce((n, r) => n + (hits || filter ? r.rules.length : r.view.rules.length), 0);

	return (
		<div className="sp-all" data-testid="specs-overview">
			<h2>{t("specs.nav.all")}</h2>
			<p className="sp-muted" data-testid="specs-summary-counts">
				{t("specs.count.features", { count: shown.length })}, {t("specs.count.rules", { count: rules })}
			</p>
			<div className="sp-all-tools">
				<div className="sp-all-search">{search}</div>
				{tools}
			</div>
			{areas.length === 0 ? <p className="sp-none">{filter && !hits ? t("specs.reader.noMatch") : t("specs.tree.nothing")}</p> : null}
			{areas.map(({ area, rows }) => (
				<section key={area} className="sp-area">
					<h3>{areaLabel(area)}</h3>
					<div>
						{rows.map(({ view, rules: found }) => (
							<div key={view.id}>
								<Pressable className="sp-item" data-testid={`specs-item-${view.id}`} onClick={() => onOpen(view.id)}>
									<b>{view.title}</b>
									<span>{view.summary}</span>
									<span className="sp-item-marks">
										{view.recheck.length > 0 ? <RecheckDot /> : null}
										{view.gapCount > 0 ? (
											<>
												<GapMark label={t("specs.count.gaps", { count: view.gapCount })} />
												{view.gapCount}
											</>
										) : null}
									</span>
								</Pressable>
								{found.slice(0, RULES_SHOWN).map((rule) => (
									<Pressable key={rule.id} className="sp-hit" onClick={() => onOpen(view.id, rule.id)}>
										{filter === "gaps" && !hits ? upperFirst(firstSentence(rule.gap)) : rule.title}
									</Pressable>
								))}
								{found.length > RULES_SHOWN ? (
									<Pressable className="sp-hit" onClick={() => onOpen(view.id)}>
										{t("specs.tree.moreHits", { count: found.length - RULES_SHOWN })}
									</Pressable>
								) : null}
							</div>
						))}
					</div>
				</section>
			))}
			{hits || filter
				? null
				: recordGroups
						.filter((g) => g.records.length > 0)
						.map((group) => (
							<details key={group.id} className="sp-records">
								<summary>
									{group.label} <span className="sp-muted">{group.records.length}</span>
								</summary>
								<ul>
									{group.records.map((record) => (
										<li key={record.id}>{record.title}</li>
									))}
								</ul>
							</details>
						))}
		</div>
	);
}
