// Fork addition (Map): single-symbol Focus canvas with callers, grouped calls,
// source snippet, and store table writes (matching map-focus.html).
import { ChevronRight, ExternalLink, Route as RouteIcon } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { CodemapNodeFocus, CodemapOverview } from "../../lib/map/map-client";
import { formatRelativeAge, layerColor } from "../../lib/map/layout";

export interface MapFocusProps {
	overview: CodemapOverview;
	focus: CodemapNodeFocus;
	onBackToOverview: () => void;
	onBackToGroup: (groupId: string) => void;
	onFocusNode: (nodeId: string) => void;
	onTraceFrom: (nodeId: string) => void;
	onOpenFile: (filePath: string, line?: number) => void;
}

export function MapFocus({
	overview,
	focus,
	onBackToOverview,
	onBackToGroup,
	onFocusNode,
	onTraceFrom,
	onOpenFile,
}: MapFocusProps) {
	const { t } = useTranslation();
	const node = focus.node;
	const callers = (focus.callers ?? []).slice(0, 6);
	const calls = focus.calls ?? [];
	const writes = focus.writes ?? [];
	const snippet = focus.snippet ?? [];
	const color = layerColor(node.layer);
	const layerName = overview.layers?.find((l) => l.id === node.layer)?.name ?? node.layer;

	const metaObj = useMemo(() => {
		try {
			return JSON.parse(node.metaJson || "{}") as { symbolKind?: string; signature?: string };
		} catch {
			return {};
		}
	}, [node.metaJson]);

	// Group outgoing calls by groupId / layer for the right-hand call cards.
	const callGroups = useMemo(() => {
		const map = new Map<string, { label: string; color: string; items: typeof calls }>();
		for (const c of calls) {
			const key = c.groupId || c.layer || "other";
			let entry = map.get(key);
			if (!entry) {
				entry = {
					label: key.replace(/^internal\//, ""),
					color: layerColor(c.layer || "core"),
					items: [],
				};
				map.set(key, entry);
			}
			if (entry.items.length < 4) entry.items.push(c);
		}
		return Array.from(map.values()).slice(0, 5);
	}, [calls]);

	const branchRef =
		overview.branch && overview.commit
			? `${overview.branch} · ${overview.commit}`
			: overview.branch || overview.commit || "";

	// Compute caller card Y and callee group card Y for crisp Bézier lines.
	const callerStartY = Math.max(120, 375 - (callers.length * 90) / 2);
	let rightY = 70;
	const rightBoxes = callGroups.map((cg) => {
		const h = 30 + cg.items.length * 26;
		const box = { cg, top: rightY, height: h, cy: rightY + h / 2 };
		rightY += h + 14;
		return box;
	});

	return (
		<>
			<div className="map-canvas" data-testid="map-focus-canvas">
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
						style={{ background: "none", border: "none", color: "var(--map-text-canvas-secondary)", fontWeight: 500, cursor: "pointer", padding: 0 }}
					>
						{overview.projectName}
					</button>
					<ChevronRight size={12} strokeWidth={2.6} aria-hidden="true" />
					<span>{layerName}</span>
					{node.groupId ? (
						<>
							<ChevronRight size={12} strokeWidth={2.6} aria-hidden="true" />
							<button
								type="button"
								onClick={() => onBackToGroup(node.groupId)}
								style={{ background: "none", border: "none", color: "var(--map-text-canvas-secondary)", fontWeight: 500, cursor: "pointer", padding: 0 }}
							>
								{node.pkg.replace(/^internal\//, "") || node.groupId}
							</button>
						</>
					) : null}
					<ChevronRight size={12} strokeWidth={2.6} aria-hidden="true" />
					<span style={{ color: "var(--map-text-canvas-primary)", fontWeight: 600 }}>{node.name}</span>
				</div>

				{/* SVG curves */}
				<svg className="map-lines" width={1080} height={852} viewBox="0 0 1080 852" aria-hidden="true">
					{callers.map((c, idx) => {
						const y = callerStartY + idx * 110 + 31;
						return (
							<path
								key={`in-${c.nodeId}-${idx}`}
								d={`M264 ${y} C324 ${y} 320 375 380 375`}
								stroke={layerColor(c.layer || "entry")}
								strokeWidth={2}
								strokeDasharray={c.precision === "syntactic" ? "4 3" : undefined}
								fill="none"
								strokeOpacity={0.8}
							/>
						);
					})}
					{rightBoxes.map((rb, idx) => (
						<path
							key={`out-${rb.cg.label}-${idx}`}
							d={`M700 375 C740 375 730 ${rb.cy} 770 ${rb.cy}`}
							stroke={rb.cg.color}
							strokeWidth={idx === 0 ? 2.4 : 1.6}
							fill="none"
							strokeOpacity={0.8}
						/>
					))}
				</svg>

				{/* Column headings */}
				<div style={{ position: "absolute", left: 24, top: Math.max(56, callerStartY - 36), fontSize: 11.5, fontWeight: 600, color: "var(--map-text-canvas-secondary)" }}>
					{t("map.focus.calledBy")}
				</div>
				<div style={{ position: "absolute", left: 770, top: 44, fontSize: 11.5, fontWeight: 600, color: "var(--map-text-canvas-secondary)" }}>
					{t("map.focus.calls")}
				</div>

				{/* Callers */}
				{callers.map((c, idx) => {
					const clr = layerColor(c.layer || "entry");
					return (
						<button
							key={`caller-${c.nodeId}-${idx}`}
							type="button"
							onClick={() => onFocusNode(c.nodeId)}
							style={{
								position: "absolute",
								left: 24,
								top: callerStartY + idx * 110,
								width: 240,
								height: 62,
								borderRadius: 8,
								border: `1px solid ${clr}88`,
								background: `linear-gradient(${clr}16, ${clr}16), var(--map-bg-canvas)`,
								padding: "10px 11px",
								display: "flex",
								flexDirection: "column",
								gap: 7,
								textAlign: "left",
								cursor: "pointer",
							}}
						>
							<b style={{ fontSize: 12.5, color: "var(--map-text-canvas-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
								{c.name}
							</b>
							<code style={{ font: "500 10.5px/1.3 var(--font-family-mono, ui-monospace, Menlo, monospace)", color: "var(--map-text-canvas-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
								{c.path}:{c.line}
							</code>
						</button>
					);
				})}

				{/* Center focus card */}
				<div
					data-testid="map-focus-center-card"
					style={{
						position: "absolute",
						left: 380,
						top: 300,
						width: 320,
						minHeight: 150,
						borderRadius: 10,
						border: `1px solid ${color}`,
						background: `linear-gradient(${color}2a, ${color}2a), var(--map-bg-canvas)`,
						boxShadow: `0 0 0 1px ${color}, 0 0 26px -4px ${color}`,
						padding: "14px 16px",
						display: "flex",
						flexDirection: "column",
						gap: 9,
					}}
				>
					<div style={{ fontSize: 11, color: "var(--map-text-canvas-dim)" }}>
						{node.pkg.replace(/^internal\//, "")} · {metaObj.symbolKind || node.kind}
					</div>
					<b style={{ fontSize: 16, color: "var(--map-text-canvas-primary)", letterSpacing: -0.2 }}>{node.name}</b>
					{metaObj.signature ? (
						<code style={{ font: "500 11px/1.3 var(--font-family-mono, ui-monospace, Menlo, monospace)", color: "var(--map-text-canvas-secondary)" }}>
							{metaObj.signature}
						</code>
					) : null}
					<code style={{ font: "500 11px/1.3 var(--font-family-mono, ui-monospace, Menlo, monospace)", color: "var(--map-text-canvas-dim)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%" }}>
						{node.path}:{node.lineStart}
					</code>
				</div>

				<div style={{ position: "absolute", left: 380, top: 464, width: 320, fontSize: 11.5, color: "var(--map-text-canvas-dim)", lineHeight: 1.5 }}>
					{t("map.focus.precisionNote", { callers: callers.length, calls: calls.length })}
				</div>

				{/* Grouped outgoing calls */}
				{rightBoxes.map((rb) => (
					<div
						key={rb.cg.label}
						style={{
							position: "absolute",
							left: 770,
							top: rb.top,
							width: 290,
							height: rb.height,
							borderRadius: 8,
							border: `1px solid ${rb.cg.color}66`,
							background: `linear-gradient(${rb.cg.color}10, ${rb.cg.color}10), var(--map-bg-canvas)`,
							padding: "9px 11px",
						}}
					>
						<div style={{ fontSize: 11, fontWeight: 600, color: rb.cg.color, marginBottom: 6 }}>{rb.cg.label}</div>
						{rb.cg.items.map((item, idx) => (
							<button
								key={`${item.nodeId}-${idx}`}
								type="button"
								onClick={() => onFocusNode(item.nodeId)}
								style={{
									width: "100%",
									display: "flex",
									justifyContent: "space-between",
									height: 26,
									alignItems: "center",
									background: "none",
									border: "none",
									padding: 0,
									cursor: "pointer",
									textAlign: "left",
								}}
							>
								<span style={{ fontSize: 12, fontWeight: 600, color: "var(--map-text-canvas-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
									{item.name}
								</span>
								<code style={{ font: "500 10.5px/1.3 var(--font-family-mono, ui-monospace, Menlo, monospace)", color: "var(--map-text-canvas-dim)" }}>
									{item.path.split("/").pop()}:{item.line}
								</code>
							</button>
						))}
					</div>
				))}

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
						<i style={{ background: "var(--map-text-canvas-secondary)" }} />
						{t("map.trace.legendCall")}
					</span>
					<span>{t("map.focus.escHint")}</span>
				</footer>
			</div>

			{/* Right Inspector */}
			<aside className="map-insp" data-testid="map-focus-inspector">
				<div style={{ fontSize: 11.5, color: "var(--map-text-dim)" }}>{t("map.focus.heading")}</div>
				<h2 style={{ marginTop: 6 }}>{node.name}</h2>
				<div className="meta">
					{node.path}:{node.lineStart}
					{focus.lines > 0 ? ` · ${focus.lines} ${t("map.packages.lines")}` : ""}
				</div>

				{snippet.length > 0 ? (
					<pre
						style={{
							margin: "10px 0 0",
							padding: "10px 12px",
							borderRadius: 8,
							background: "var(--map-bg-pre)",
							border: "1px solid var(--map-border-chrome)",
							font: "500 10.5px/1.55 var(--font-family-mono, ui-monospace, Menlo, monospace)",
							color: "var(--map-text-secondary)",
							whiteSpace: "pre",
							overflow: "hidden",
							textOverflow: "ellipsis",
						}}
					>
						{snippet.map((ln) => (
							<div
								key={ln.line}
								style={{
									cursor: "pointer",
									background: ln.highlight ? "rgba(142,171,210,0.16)" : undefined,
								}}
								onClick={() => onOpenFile(node.path, ln.line)}
							>
								<span style={{ color: "var(--map-text-dim)", marginRight: 8 }}>{ln.line}</span>
								{ln.text}
							</div>
						))}
					</pre>
				) : null}

				{writes.length > 0 ? (
					<>
						<div className="map-sec">
							{t("map.focus.writes")}
							<span>{t("map.focus.throughStore")}</span>
						</div>
						{writes.map((w) => (
							<button
								key={w.id}
								type="button"
								className="map-ev"
								onClick={() => onOpenFile(w.filePath, w.line)}
							>
								<code>{w.table}</code>
								<span>
									{w.name} · {w.filePath.split("/").pop()}:{w.line}
								</span>
							</button>
						))}
					</>
				) : null}

				<div className="map-btns">
					<button
						type="button"
						className="map-btn"
						data-testid="map-trace-from-focus-btn"
						onClick={() => onTraceFrom(node.id)}
					>
						<RouteIcon size={13} strokeWidth={2.4} aria-hidden="true" />
						{t("map.actions.traceFromHere")}
					</button>
					<button
						type="button"
						className="map-btn"
						data-testid="map-open-at-line-btn"
						onClick={() => onOpenFile(node.path, node.lineStart)}
					>
						<ExternalLink size={13} strokeWidth={2.4} aria-hidden="true" />
						{t("map.actions.openAtLine", { line: node.lineStart || 1 })}
					</button>
				</div>
			</aside>
		</>
	);
}
