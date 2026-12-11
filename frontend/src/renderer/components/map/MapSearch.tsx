// Fork addition (Map): Cmd+K FTS5 search modal matching map-search.html.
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
		<div
			data-testid="map-search-overlay"
			style={{
				position: "absolute",
				left: 0,
				top: 48,
				right: 360,
				bottom: 0,
				zIndex: 8,
			}}
		>
			<div
				style={{ position: "absolute", inset: 0, background: "var(--map-bg-scrim)" }}
				onClick={onClose}
			/>
			<div
				role="dialog"
				aria-label={t("map.search.placeholder")}
				data-testid="map-search-dialog"
				style={{
					position: "absolute",
					left: "50%",
					transform: "translateX(-50%)",
					top: 110,
					width: 640,
					maxWidth: "calc(100% - 32px)",
					borderRadius: 12,
					background: "var(--map-bg-popover)",
					border: "1px solid var(--map-border-popover)",
					boxShadow: "var(--map-shadow-card)",
					overflow: "hidden",
					zIndex: 9,
				}}
			>
				{/* Search input */}
				<div
					style={{
						height: 50,
						display: "flex",
						alignItems: "center",
						gap: 10,
						padding: "0 16px",
						borderBottom: "1px solid var(--map-border-chrome)",
					}}
				>
					<Search size={16} strokeWidth={2.25} color="var(--map-text-muted)" aria-hidden="true" />
					<input
						ref={inputRef}
						type="text"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder={t("map.search.placeholder")}
						data-testid="map-search-input"
						style={{
							flex: 1,
							background: "transparent",
							border: "none",
							outline: "none",
							fontSize: 14.5,
							color: "var(--map-text-primary)",
						}}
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
					<span style={{ fontSize: 11.5, color: "var(--map-text-dim)" }}>{t("map.search.bestFirst")}</span>
				</div>

				{/* Grouped hits */}
				<div style={{ padding: "4px 8px 8px", maxHeight: 420, overflowY: "auto" }}>
					{query.trim() !== "" && flatHits.length === 0 && !searchQuery.isFetching ? (
						<div style={{ padding: "20px 12px", fontSize: 13, color: "var(--map-text-dim)" }}>
							{t("map.search.empty")}
						</div>
					) : null}

					{grouped.map((g) => (
						<div key={g.kind}>
							<div style={{ padding: "8px 8px 4px", fontSize: 11, fontWeight: 600, color: "var(--map-text-dim)" }}>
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
										data-testid={`map-search-hit-${hit.nodeId}`}
										onMouseEnter={() => setActiveIdx(idx)}
										onClick={() => {
											onShowHit(hit);
											onClose();
										}}
										style={{
											width: "100%",
											height: 38,
											borderRadius: 7,
											border: "none",
											display: "flex",
											alignItems: "center",
											gap: 10,
											padding: "0 10px",
											background: isActive ? "var(--map-bg-seg-on)" : "transparent",
											cursor: "pointer",
											textAlign: "left",
										}}
									>
										{renderIcon(hit.kind, isActive)}
										<span style={{ fontSize: 13, color: "var(--map-text-primary)", fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
											{hit.name}
										</span>
										<span style={{ marginLeft: "auto", font: "500 11px var(--font-family-mono, ui-monospace, Menlo, monospace)", color: "var(--map-text-dim)", flexShrink: 0 }}>
											{loc}
										</span>
									</button>
								);
							})}
						</div>
					))}
				</div>

				{/* Footer key hints */}
				<div
					style={{
						height: 36,
						borderTop: "1px solid var(--map-border-chrome)",
						display: "flex",
						alignItems: "center",
						gap: 16,
						padding: "0 16px",
						fontSize: 11.5,
						color: "var(--map-text-dim)",
					}}
				>
					<span>{t("map.search.hintShow")}</span>
					<span>{t("map.search.hintOpen")}</span>
					<span>{t("map.search.hintTrace")}</span>
				</div>
			</div>
		</div>
	);
}
