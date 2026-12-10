// Fork addition (Map): Crew job overlay with member marks, active pen pill,
// and interactive timeline scrubber (matching map-crew.html).
import { GitCommit, Pause, Pencil, Play } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CodemapCrewOverlay, CodemapOverview } from "../../lib/map/map-client";
import { computeOverviewLayout, formatLineCount } from "../../lib/map/layout";

export interface MapCrewProps {
	overview: CodemapOverview;
	crew: CodemapCrewOverlay;
	onShowDiff: () => void;
	onOpenRoom: (jobId?: string) => void;
	onOpenFile: (filePath: string, line?: number) => void;
}

const MEMBER_HUES = ["#e879a8", "#f08a4b", "#5cc8e8", "#a993f5", "#62cf9c"];

function memberColor(idx: number): string {
	return MEMBER_HUES[idx % MEMBER_HUES.length];
}

function MemberBadge({ name, color, size = 15 }: { name: string; color: string; size?: number }) {
	const initial = (name || "?").slice(0, 1).toUpperCase();
	return (
		<span
			title={name}
			style={{
				width: size,
				height: size,
				borderRadius: "50%",
				background: color,
				color: "#111110",
				fontSize: Math.max(8, Math.round(size * 0.56)),
				fontWeight: 700,
				display: "inline-flex",
				alignItems: "center",
				justifyContent: "center",
				boxShadow: "0 0 0 1.5px var(--map-bg-canvas)",
				flex: "none",
			}}
		>
			{initial}
		</span>
	);
}

export function MapCrew({ overview, crew, onShowDiff, onOpenRoom, onOpenFile }: MapCrewProps) {
	const { t } = useTranslation();
	const duration = Math.max(1, crew.durationMinutes || 1);
	const [currentMin, setCurrentMin] = useState(duration);
	const [playing, setPlaying] = useState(false);

	useEffect(() => {
		setCurrentMin(duration);
	}, [duration, crew.jobId]);

	useEffect(() => {
		if (!playing) return;
		const id = window.setInterval(() => {
			setCurrentMin((prev) => {
				if (prev >= duration) {
					setPlaying(false);
					return duration;
				}
				return prev + 1;
			});
		}, 250);
		return () => window.clearInterval(id);
	}, [playing, duration]);

	const layers = overview.layers ?? [];
	const groups = overview.groups ?? [];
	const layout = useMemo(() => computeOverviewLayout(layers, groups, [], null), [layers, groups]);
	const members = crew.members ?? [];
	const timeline = crew.timeline ?? [];

	const memberIdxById = useMemo(() => {
		const m = new Map<string, number>();
		members.forEach((mb, i) => m.set(mb.memberId, i));
		return m;
	}, [members]);

	// Determine which groups are touched up to currentMin.
	const touchedByGroup = useMemo(() => {
		const map = new Map<string, Array<{ id: string; name: string; color: string }>>();
		if (!crew.attributed) {
			for (const g of crew.unattributedGroups ?? []) {
				map.set(g, []);
			}
			return map;
		}
		const activeMemberIds = new Set<string>();
		if (timeline.length === 0) {
			for (const m of members) activeMemberIds.add(m.memberId);
		} else {
			for (const seg of timeline) {
				if (seg.startMin <= currentMin) activeMemberIds.add(seg.memberId);
			}
		}
		for (const m of members) {
			if (!activeMemberIds.has(m.memberId)) continue;
			const color = memberColor(memberIdxById.get(m.memberId) ?? 0);
			for (const g of m.groups ?? []) {
				const list = map.get(g) ?? [];
				list.push({ id: m.memberId, name: m.name, color });
				map.set(g, list);
			}
		}
		return map;
	}, [crew.attributed, crew.unattributedGroups, currentMin, memberIdxById, members, timeline]);

	const activePenMember = members.find((m) => m.memberId === crew.penMemberId);
	const penGroupId = activePenMember?.groups?.[0];
	const penBlock = penGroupId ? layout.blockMap.get(penGroupId) : undefined;
	const scrubPct = Math.min(100, Math.max(0, (currentMin / duration) * 100));

	return (
		<>
			<div className="map-canvas" data-testid="map-crew-canvas">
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

				{layout.blocks.map((b) => {
					const faces = touchedByGroup.get(b.group.id);
					const touched = faces !== undefined;
					return (
						<div
							key={b.group.id}
							className="map-blk"
							data-testid={`map-crew-group-${b.group.id}`}
							data-touched={touched ? "true" : "false"}
							style={{
								left: b.left,
								top: b.top,
								width: b.width,
								height: b.height,
								color: b.color,
								borderColor: touched ? b.color : `${b.color}33`,
								background: touched
									? `linear-gradient(${b.color}2a, ${b.color}2a), var(--map-bg-canvas)`
									: "var(--map-bg-canvas)",
								boxShadow: touched ? `0 0 0 1px ${b.color}, 0 0 22px -4px ${b.color}` : undefined,
								opacity: touched ? 1 : 0.35,
								cursor: "default",
							}}
						>
							<b>{b.group.label}</b>
							<small style={{ display: "flex", alignItems: "center", gap: 6 }}>
								{formatLineCount(b.group.lines)}
								{crew.attributed && faces && faces.length > 0 ? (
									<span style={{ display: "inline-flex" }}>
										{faces.slice(0, 3).map((f, idx) => (
											<span key={f.id} style={{ marginLeft: idx === 0 ? 0 : -4, display: "inline-flex" }}>
												<MemberBadge name={f.name} color={f.color} size={15} />
											</span>
										))}
									</span>
								) : null}
							</small>
						</div>
					);
				})}

				{/* Live pen holder badge */}
				{crew.attributed && penBlock && activePenMember?.activeFile ? (
					<div
						data-testid="map-crew-pen-pill"
						style={{
							position: "absolute",
							left: penBlock.left + 14,
							top: penBlock.top + penBlock.height + 6,
							height: 22,
							padding: "0 8px",
							borderRadius: 6,
							background: "#2b2a1d",
							border: "1px solid #ffd39a66",
							display: "flex",
							alignItems: "center",
							gap: 6,
							fontSize: 11,
							fontWeight: 600,
							color: "#ffd39a",
						}}
					>
						<Pencil size={11} strokeWidth={2.8} color="#ffd39a" aria-hidden="true" />
						{activePenMember.name} · {activePenMember.activeFile.split("/").pop()}
					</div>
				) : null}

				{/* Interactive pen timeline scrubber */}
				<div
					className="map-status"
					data-testid="map-crew-scrubber"
					style={{ height: "auto", padding: "10px 16px 12px", flexDirection: "column", alignItems: "stretch", gap: 8 }}
				>
					<div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 11.5, color: "var(--map-text-canvas-dim)" }}>
						<button
							type="button"
							data-testid="map-crew-play-btn"
							onClick={() => {
								if (currentMin >= duration) setCurrentMin(0);
								setPlaying((p) => !p);
							}}
							style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--map-text-canvas-secondary)", display: "inline-flex" }}
							aria-label={playing ? t("map.actions.pauseJob") : t("map.actions.playJob")}
						>
							{playing ? <Pause size={12} strokeWidth={2.6} /> : <Play size={12} strokeWidth={2.6} />}
						</button>
						<span style={{ color: "var(--map-text-canvas-primary)" }} className="map-num">
							{t("map.crew.atMin", { min: currentMin })}
						</span>
						<span>{t("map.crew.livePen")}</span>
						<span className="map-sp" />
						{members.map((m, idx) => (
							<span key={m.memberId} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
								<MemberBadge name={m.name} color={memberColor(idx)} size={14} />
								{m.name}
							</span>
						))}
					</div>

					<div style={{ position: "relative", height: 14, display: "flex", alignItems: "center" }}>
						<div style={{ position: "relative", width: "100%", height: 10, borderRadius: 5, overflow: "hidden", background: "rgba(255,255,255,0.06)" }}>
							{timeline.map((seg, idx) => {
								const leftPct = (seg.startMin / duration) * 100;
								const widthPct = Math.max(2, ((seg.endMin - seg.startMin) / duration) * 100);
								const color = memberColor(memberIdxById.get(seg.memberId) ?? idx);
								return (
									<div
										key={`${seg.memberId}-${idx}`}
										style={{
											position: "absolute",
											left: `${leftPct}%`,
											width: `${widthPct}%`,
											top: 0,
											bottom: 0,
											background: `${color}55`,
											borderRight: "1px solid var(--map-bg-canvas)",
										}}
									/>
								);
							})}
						</div>
						<i
							style={{
								position: "absolute",
								left: `calc(${scrubPct}% - 1px)`,
								width: 2,
								height: 14,
								background: "#fff",
								borderRadius: 1,
								boxShadow: "0 0 6px #fff",
								pointerEvents: "none",
							}}
						/>
						<input
							type="range"
							min={0}
							max={duration}
							value={currentMin}
							data-testid="map-crew-range"
							aria-label={t("map.crew.livePen")}
							onChange={(e) => {
								setPlaying(false);
								setCurrentMin(Number(e.target.value));
							}}
							style={{ position: "absolute", inset: 0, width: "100%", opacity: 0, cursor: "pointer" }}
						/>
					</div>
				</div>
			</div>

			{/* Right Inspector */}
			<aside className="map-insp" data-testid="map-crew-inspector">
				<div style={{ fontSize: 11.5, color: "var(--map-text-dim)" }}>{t("map.crew.heading")}</div>
				<h2 style={{ marginTop: 6 }}>{crew.title || crew.jobId}</h2>
				<div className="meta">
					{[crew.branch, `${crew.totalFiles ?? members.reduce((s, m) => s + (m.files?.length ?? 0), 0)} ${t("map.packages.files").toLowerCase()}`]
						.filter(Boolean)
						.join(" · ")}
				</div>

				{crew.penMemberName ? (
					<div className="map-chip">
						<Pencil size={12} strokeWidth={2.6} color="#ffd39a" aria-hidden="true" />
						<span>{t("map.crew.holdsPen", { name: crew.penMemberName })}</span>
						<button type="button" className="ch" onClick={() => onOpenRoom(crew.jobId)}>
							{t("map.actions.openRoom")}
						</button>
					</div>
				) : null}

				{!crew.attributed && crew.attributionNote ? (
					<div className="map-warn" style={{ background: "var(--map-write-bg)", marginTop: 12 }} data-testid="map-crew-unattributed-note">
						{crew.attributionNote}
					</div>
				) : null}

				<div className="map-sec">
					{t("map.crew.whoTouched")}
					<span>{t("map.crew.atMin", { min: currentMin })}</span>
				</div>

				{crew.attributed
					? members.map((m, idx) => (
							<div
								key={m.memberId}
								style={{ display: "flex", gap: 10, padding: "10px 0", borderBottom: "1px solid var(--map-border-chrome)" }}
							>
								<MemberBadge name={m.name} color={memberColor(idx)} size={24} />
								<div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
									<b style={{ fontSize: 12.5, color: "var(--map-text-primary)" }}>
										{m.name}
										<span style={{ fontWeight: 500, color: "var(--map-text-dim)" }}> · {m.status}</span>
									</b>
									{(m.files ?? []).slice(0, 3).map((fp) => (
										<button
											key={fp}
											type="button"
											onClick={() => onOpenFile(fp, 1)}
											style={{
												background: "none",
												border: "none",
												padding: 0,
												textAlign: "left",
												cursor: "pointer",
												font: "500 11px var(--font-family-mono, ui-monospace, Menlo, monospace)",
												color: "var(--map-text-secondary)",
												overflow: "hidden",
												textOverflow: "ellipsis",
												whiteSpace: "nowrap",
											}}
										>
											{fp.replace(/^(frontend\/src\/renderer\/|frontend\/src\/|backend\/internal\/)/, "")}
										</button>
									))}
									{(m.files ?? []).length > 3 ? (
										<span style={{ font: "500 11px var(--font-family-mono, ui-monospace, Menlo, monospace)", color: "var(--map-text-dim)" }}>
											+ {(m.files ?? []).length - 3}
										</span>
									) : null}
								</div>
							</div>
						))
					: (crew.unattributedFiles ?? []).slice(0, 8).map((fp) => (
							<button key={fp} type="button" className="map-ev" onClick={() => onOpenFile(fp, 1)}>
								<code>{fp}</code>
							</button>
						))}

				<div className="map-ev" style={{ border: 0, cursor: "default" }}>
					<span>{t("map.crew.readOnlyNote")}</span>
				</div>

				<div className="map-btns">
					<button
						type="button"
						className="map-btn"
						onClick={() => {
							if (currentMin >= duration) setCurrentMin(0);
							setPlaying((p) => !p);
						}}
					>
						{playing ? <Pause size={13} strokeWidth={2.4} aria-hidden="true" /> : <Play size={13} strokeWidth={2.4} aria-hidden="true" />}
						{playing ? t("map.actions.pauseJob") : t("map.actions.playJob")}
					</button>
					<button type="button" className="map-btn" data-testid="map-crew-show-diff-btn" onClick={onShowDiff}>
						<GitCommit size={13} strokeWidth={2.4} aria-hidden="true" />
						{t("map.actions.showDiff")}
					</button>
				</div>
			</aside>
		</>
	);
}
