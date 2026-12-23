// Fork addition (Specs): Area > Feature > Part > Rule tree with search.
import { memo, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { areaLabel, groupByArea } from "../../lib/specs/spec-map";
import { matchesFilter, searchSpecs, type SpecFeatureView, type SpecFilter, type SpecRuleView } from "../../lib/specs/spec-view";
import { ChevronDown, ChevronRight } from "../app-icons";
import { BridgePanel } from "../fork/BridgePanel";
import { Input } from "../ui/input";
import { Pressable } from "../ui/pressable";
import { GapMark, RecheckDot } from "./SpecStatus";
import type { OpenSpec } from "./SpecText";

export interface SpecRecordGroup {
	id: string;
	label: string;
	records: ReadonlyArray<{ id: string; title: string }>;
}

const SEARCH_RULES = 6;

function Caret({ open }: { open: boolean }) {
	const Icon = open ? ChevronDown : ChevronRight;
	return <Icon className="sp-caret size-icon-xs" aria-hidden="true" />;
}

function FolderRow({
	level,
	open,
	label,
	count,
	testId,
	onToggle,
}: {
	level: "area" | "part";
	open: boolean;
	label: string;
	count: number;
	testId?: string;
	onToggle: () => void;
}) {
	return (
		<Pressable className={`sp-tr sp-tr-${level}`} aria-expanded={open} data-testid={testId} onClick={onToggle}>
			<Caret open={open} />
			<span className="sp-tr-label" title={label}>{label}</span>
			<span className="sp-tr-count">{count}</span>
		</Pressable>
	);
}

function toggled(set: ReadonlySet<string>, key: string): Set<string> {
	const next = new Set(set);
	if (!next.delete(key)) next.add(key);
	return next;
}

export const SpecTree = memo(function SpecTree({
	views,
	current,
	ruleId,
	filter,
	openRows,
	onOpenRows,
	onOpen,
	recordGroups,
}: {
	views: readonly SpecFeatureView[];
	current: SpecFeatureView | null;
	ruleId: string | null;
	filter: SpecFilter | null;
	/** Names of open areas and ids of open parts. */
	openRows: ReadonlySet<string>;
	onOpenRows: (next: ReadonlySet<string>) => void;
	onOpen: OpenSpec;
	recordGroups: readonly SpecRecordGroup[];
}) {
	const { t } = useTranslation();
	const [query, setQuery] = useState("");
	const [openRecords, setOpenRecords] = useState<ReadonlySet<string>>(new Set());
	const areas = useMemo(() => groupByArea(views), [views]);
	const searching = query.trim() !== "";
	const hits = useMemo(() => searchSpecs(views, query), [views, query]);

	const open: OpenSpec = (featureId, rule) => {
		setQuery("");
		onOpen(featureId, rule);
	};

	const ruleRow = (view: SpecFeatureView, rule: SpecRuleView): ReactNode => {
		const on = current?.id === view.id && ruleId === rule.id;
		return (
			<Pressable key={rule.id} className="sp-tr sp-tr-rule" data-on={on} aria-current={on || undefined} onClick={() => open(view.id, rule.id)}>
				<span className="sp-tr-label" title={rule.title}>{rule.title}</span>
				{rule.recheck ? <RecheckDot /> : null}
				{rule.gap ? <GapMark label={t("specs.rule.gap")} /> : null}
			</Pressable>
		);
	};

	const partRows = (view: SpecFeatureView): ReactNode =>
		view.parts.map((part) => {
			const rules = part.rules.filter((r) => matchesFilter(view, r, filter));
			if (rules.length === 0) return null;
			if (!view.hasOutline) return rules.map((r) => ruleRow(view, r));
			const isOpen = openRows.has(part.id);
			return (
				<div key={part.id}>
					<FolderRow
						level="part"
						open={isOpen}
						label={part.name ?? t("specs.tree.otherRules")}
						count={rules.length}
						onToggle={() => onOpenRows(toggled(openRows, part.id))}
					/>
					{isOpen ? rules.map((r) => ruleRow(view, r)) : null}
				</div>
			);
		});

	const shown = areas
		.map((a) => ({ ...a, hits: searching ? a.views.filter((v) => hits.has(v.id)) : a.views }))
		.filter((a) => a.hits.length > 0);

	return (
		<BridgePanel className="sp-panel sp-tree-panel" faceClassName="sp-scroll" data-testid="specs-tree">
			<div className="sp-find">
				<Input
					type="search"
					value={query}
					onChange={(e) => setQuery(e.target.value)}
					placeholder={t("specs.tree.search")}
					aria-label={t("specs.tree.search")}
					data-testid="specs-search"
				/>
			</div>
			<nav className="sp-tree" aria-label={t("specs.view.features")}>
				{shown.length === 0 ? <p className="sp-tree-none">{t("specs.tree.nothing")}</p> : null}
				{shown.map(({ area, views: all, hits: list }) => {
					const isOpen = searching || openRows.has(area);
					return (
						<div key={area}>
							<FolderRow
								level="area"
								open={isOpen}
								label={areaLabel(area)}
								count={all.length}
								testId={`specs-tree-area-${area}`}
								onToggle={() => onOpenRows(toggled(openRows, area))}
							/>
							{isOpen
								? list.map((view) => {
										const isCurrent = current?.id === view.id;
										const on = isCurrent && !ruleId && !searching;
										const rules = hits.get(view.id) ?? [];
										return (
											<div key={view.id}>
												<Pressable
													className="sp-tr sp-tr-feature"
													data-on={on}
													aria-current={on ? "page" : undefined}
													data-testid={`specs-tree-item-${view.id}`}
													onClick={() => open(view.id)}
												>
													<Caret open={searching ? rules.length > 0 : isCurrent} />
													<span className="sp-tr-label" title={view.title}>{view.title}</span>
													{view.needsRecheck ? <RecheckDot /> : null}
												</Pressable>
												{searching ? (
													<>
														{rules.slice(0, SEARCH_RULES).map((r) => ruleRow(view, r))}
														{rules.length > SEARCH_RULES ? (
															<p className="sp-tr sp-tr-rule">{t("specs.tree.moreHits", { count: rules.length - SEARCH_RULES })}</p>
														) : null}
													</>
												) : isCurrent ? (
													partRows(view)
												) : null}
											</div>
										);
									})
								: null}
						</div>
					);
				})}
				{searching
					? null
					: recordGroups
							.filter((g) => g.records.length > 0)
							.map((group) => {
								const isOpen = openRecords.has(group.id);
								return (
									<div key={group.id}>
										<FolderRow
											level="area"
											open={isOpen}
											label={group.label}
											count={group.records.length}
											onToggle={() => setOpenRecords(toggled(openRecords, group.id))}
										/>
										{isOpen
											? group.records.map((record) => (
													<div key={record.id} className="sp-tr sp-tr-part">
														<span className="sp-tr-label">{record.title}</span>
													</div>
												))
											: null}
									</div>
								);
							})}
			</nav>
		</BridgePanel>
	);
});
