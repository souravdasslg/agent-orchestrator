// Fork addition (Map): local FTS5 search modal for files, symbols, tables, and routes.
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FileCode2 as FileCode, FileText, FolderTree, Route as RouteIcon, Search, Table2 as TableIcon } from "../app-icons";
import type { CodemapSearchHit } from "../../lib/map/map-client";
import { useCodemapSearch } from "../../lib/map/map-hooks";

export interface MapSearchProps {
	projectId: string;
	open: boolean;
	onClose: () => void;
	onShowHit: (hit: CodemapSearchHit) => void;
	onOpenHit: (hit: CodemapSearchHit) => void;
	onTraceHit: (hit: CodemapSearchHit) => void;
	initialQuery?: string;
}

const KIND_ORDER = ["table", "query", "route", "symbol", "file", "package"] as const;

export function MapSearch({
	projectId,
	open,
	onClose,
	onShowHit,
	onOpenHit,
	onTraceHit,
	initialQuery = "",
}: MapSearchProps) {
	const { t } = useTranslation();
	const [query, setQuery] = useState(initialQuery);
	const [activeIdx, setActiveIdx] = useState(0);
	const inputRef = useRef<HTMLInputElement | null>(null);

	const searchQuery = useCodemapSearch(projectId, query, open);
	const rawHits = searchQuery.data?.hits ?? [];

	const grouped = useMemo(() => {
		const groups: Array<{ kind: string; label: string; items: CodemapSearchHit[] }> = [];
		const labelMap: Record<string, string> = {
			table: t("map.search.group.tables"),
			query: t("map.search.group.queries"),
			route: t("map.search.group.routes"),
			symbol: t("map.search.group.symbols"),
			file: t("map.search.group.files"),
			package: t("map.search.group.packages"),
		};
		for (const k of KIND_ORDER) {
			const items = rawHits.filter((h) => h.kind === k);
			if (items.length > 0) {
				groups.push({ kind: k, label: labelMap[k] ?? k, items });
			}
		}
		return groups;
	}, [rawHits, t]);

	const flatHits = useMemo(() => grouped.flatMap((g) => g.items), [grouped]);

	useEffect(() => {
		if (!open) return;
		setActiveIdx(0);
		const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
		return () => window.clearTimeout(timer);
	}, [open]);

	useEffect(() => {
		setActiveIdx(0);
	}, [query]);

	if (!open) return null;

	const renderIcon = (kind: string, active: boolean) => {
		const color = active ? "var(--map-text-primary)" : "var(--map-text-muted)";
		switch (kind) {
			case "table":
				return <TableIcon size={15} strokeWidth={2.24} color={color} aria-hidden="true" />;
			case "query":
			case "symbol":
				return <FileCode size={15} strokeWidth={2.24} color={color} aria-hidden="true" />;
			case "route":
				return <RouteIcon size={15} strokeWidth={2.24} color={color} aria-hidden="true" />;
			case "package":
				return <FolderTree size={15} strokeWidth={2.24} color={color} aria-hidden="true" />;
			default:
				return <FileText size={15} strokeWidth={2.24} color={color} aria-hidden="true" />;
		}
	};

	const activeHit = flatHits[activeIdx];
	let flatCursor = 0;

	return (
		<div className="map-search-overlay" data-testid="map-search-overlay">
			<div className="map-search-scrim" onClick={onClose} />
			<div
				role="dialog"
				aria-label={t("map.search.placeholder")}
				className="map-search-dialog"
				data-testid="map-search-dialog"
				onKeyDown={(e) => {
					if (e.key === "Escape") {
						e.preventDefault();
						onClose();
					}
				}}
			>
				{/* Search input */}
				<div className="map-search-head">
					<Search size={16} strokeWidth={2.25} className="map-search-icon" aria-hidden="true" />
					<input
						ref={inputRef}
						type="text"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder={t("map.search.placeholder")}
						className="map-search-input"
						data-testid="map-search-input"
						onKeyDown={(e) => {
							if (e.key === "ArrowDown") {
								e.preventDefault();
								setActiveIdx((i) => Math.min(Math.max(0, flatHits.length - 1), i + 1));
							} else if (e.key === "ArrowUp") {
								e.preventDefault();
								setActiveIdx((i) => Math.max(0, i - 1));
							} else if (e.key === "Enter" && activeHit) {
								e.preventDefault();
								if (e.metaKey || e.ctrlKey) {
									onOpenHit(activeHit);
								} else {
									onShowHit(activeHit);
								}
								onClose();
							} else if (e.key === "Tab" && activeHit) {
								e.preventDefault();
								onTraceHit(activeHit);
								onClose();
							} else if (e.key === "Escape") {
								e.preventDefault();
								onClose();
							}
						}}
					/>
					<span className="map-search-meta">{t("map.search.bestFirst")}</span>
				</div>

				{/* Grouped hits */}
				<div className="map-search-results">
					{query.trim() !== "" && flatHits.length === 0 && !searchQuery.isFetching ? (
						<div className="map-search-empty">
							{t("map.search.empty")}
						</div>
					) : null}

					{grouped.map((g) => (
						<div key={g.kind}>
							<div className="map-search-group">
								{g.label}
							</div>
							{g.items.map((hit) => {
								const idx = flatCursor++;
								const isActive = idx === activeIdx;
								const loc = hit.lineStart > 0 ? `${hit.path.split("/").pop()}:${hit.lineStart}` : hit.path;
								return (
									<button
										key={hit.nodeId}
										type="button"
										className="map-search-hit"
										data-active={isActive ? "true" : undefined}
										data-testid={`map-search-hit-${hit.nodeId}`}
										onMouseEnter={() => setActiveIdx(idx)}
										onClick={() => {
											onShowHit(hit);
											onClose();
										}}
									>
										{renderIcon(hit.kind, isActive)}
										<span className="map-search-hit-name">
											{hit.name}
										</span>
										<span className="map-search-hit-loc">
											{loc}
										</span>
									</button>
								);
							})}
						</div>
					))}
				</div>

				{/* Footer key hints */}
				<div className="map-search-foot">
					<span>{t("map.search.hintShow")}</span>
					<span>{t("map.search.hintOpen")}</span>
					<span>{t("map.search.hintTrace")}</span>
				</div>
			</div>
		</div>
	);
}
