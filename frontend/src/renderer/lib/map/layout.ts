// Fork addition (Map): deterministic 2D band layout and 2.5D projection math for Overview and Holo views.
import { formatTimeCompact } from "../format-time";
import type { CodemapLayerDef, CodemapOverviewGroup, CodemapRollup } from "./map-client";

export const LAYER_COLORS: Record<string, string> = {
	renderer: "#5cc8e8",
	desktop: "#a993f5",
	entry: "#62cf9c",
	services: "#f08cb0",
	adapters: "#d9bb8c",
	storage: "#8eabd2",
	core: "#c9ced6",
	database: "#8eabd2",
};

export function layerColor(layerId: string): string {
	return LAYER_COLORS[layerId.toLowerCase()] ?? "#c9ced6";
}

/** Iterative maximum avoiding Function.prototype.apply / spread call-stack limits on large repos. */
export function maxOf<T>(items: readonly T[], pick: (item: T) => number, floor = 1): number {
	let best = floor;
	for (let i = 0; i < items.length; i++) {
		const v = pick(items[i]!);
		if (v > best) best = v;
	}
	return best;
}

export function formatLineCount(lines: number): string {
	if (lines >= 1000) {
		const k = lines / 1000;
		const rounded = Math.round(k * 10) / 10;
		return rounded % 1 === 0 ? `${rounded.toFixed(0)}k` : `${rounded.toFixed(1)}k`;
	}
	return String(lines);
}

/** Localized compact relative age using the app's shared i18n time formatter. */
export function formatRelativeAge(iso?: string, nowMs = Date.now()): string {
	if (!iso) return formatTimeCompact(new Date(nowMs).toISOString(), { now: nowMs });
	return formatTimeCompact(iso, { now: nowMs });
}

/** Picks a sensible default selected group for any repository (largest by lines, falling back to first). */
export function selectDefaultGroup(groups: readonly CodemapOverviewGroup[]): string | null {
	if (groups.length === 0) return null;
	let best = groups[0]!;
	for (let i = 1; i < groups.length; i++) {
		const g = groups[i]!;
		if (g.lines > best.lines) best = g;
	}
	return best.id;
}

export interface BandBox {
	layer: CodemapLayerDef;
	top: number;
	height: number;
	subtitle: string;
}

export interface GroupBox {
	group: CodemapOverviewGroup;
	color: string;
	left: number;
	top: number;
	width: number;
	height: number;
	cx: number;
	cy: number;
}

export interface EdgeCurve {
	rollup: CodemapRollup;
	d: string;
	color: string;
	strokeWidth: number;
	highlighted: boolean;
	dashed: boolean;
	badgeX: number;
	badgeY: number;
}

export interface OverviewLayout {
	canvasWidth: number;
	canvasHeight: number;
	bands: BandBox[];
	blocks: GroupBox[];
	blockMap: Map<string, GroupBox>;
	edges: EdgeCurve[];
}

const BAND_TOP_START = 40;
const BAND_HEIGHT = 100;
const BAND_STEP = 110;
const BLOCK_LEFT_START = 176;
const BLOCK_HEIGHT = 46;
const BLOCK_GAP = 8;
const BLOCK_RIGHT_LIMIT = 860;

/** Computes pixel-exact 2D overview bands, group blocks, and Bézier rollup curves. */
export function computeOverviewLayout(
	layers: readonly CodemapLayerDef[],
	groups: readonly CodemapOverviewGroup[],
	rollups: readonly CodemapRollup[],
	selectedGroupId: string | null,
): OverviewLayout {
	const allSortedLayers = [...layers].sort((a, b) => a.order - b.order);
	const groupsByLayer = new Map<string, CodemapOverviewGroup[]>();
	for (const g of groups) {
		const list = groupsByLayer.get(g.layer) ?? [];
		list.push(g);
		groupsByLayer.set(g.layer, list);
	}
	// Hide empty architectural bands (e.g. Desktop/Adapters on a mobile app) while keeping
	// all layers available in the inspector's "Change" menu.
	const sortedLayers =
		groups.length > 0
			? allSortedLayers.filter((layer) => (groupsByLayer.get(layer.id)?.length ?? 0) > 0)
			: allSortedLayers;

	const bands: BandBox[] = [];
	const blocks: GroupBox[] = [];
	const blockMap = new Map<string, GroupBox>();

	const maxLines = maxOf(groups, (g) => g.lines, 1);
	const maxSqrt = Math.sqrt(maxLines);

	sortedLayers.forEach((layer, idx) => {
		const bandTop = BAND_TOP_START + idx * BAND_STEP;
		const allLayerGroups = [...(groupsByLayer.get(layer.id) ?? [])].sort((a, b) => b.lines - a.lines);
		const subtitleNames = allLayerGroups.slice(0, 3).map((g) => g.label);
		const extra = allLayerGroups.length > 3 ? ` + ${allLayerGroups.length - 3}` : "";
		bands.push({
			layer,
			top: bandTop,
			height: BAND_HEIGHT,
			subtitle: subtitleNames.join(", ") + extra,
		});

		// Cap visible blocks per band at 6 largest (always keeping selectedGroupId if in this band)
		// so wide monorepos never overflow the band horizontally.
		const MAX_BLOCKS_PER_BAND = 6;
		const layerGroups = allLayerGroups.slice(0, MAX_BLOCKS_PER_BAND);
		if (
			selectedGroupId &&
			!layerGroups.some((g) => g.id === selectedGroupId) &&
			allLayerGroups.some((g) => g.id === selectedGroupId)
		) {
			const sel = allLayerGroups.find((g) => g.id === selectedGroupId);
			if (sel) {
				layerGroups[layerGroups.length - 1] = sel;
			}
		}

		let cursorX = BLOCK_LEFT_START;
		const color = layer.color || layerColor(layer.id);
		const availWidth = BLOCK_RIGHT_LIMIT - BLOCK_LEFT_START;
		// Compute raw widths, then scale down proportionally only if row overflows availWidth.
		const rawWidths = layerGroups.map((g) => {
			const frac = maxSqrt > 0 ? Math.sqrt(Math.max(1, g.lines)) / maxSqrt : 0.3;
			return Math.round(Math.max(70, Math.min(257, 70 + frac * 187)));
		});
		const totalRaw = rawWidths.reduce((s, w) => s + w, 0) + Math.max(0, layerGroups.length - 1) * BLOCK_GAP;
		const scale = totalRaw > availWidth && totalRaw > 0 ? availWidth / totalRaw : 1;

		layerGroups.forEach((g, gIdx) => {
			const width = Math.max(62, Math.floor(rawWidths[gIdx] * scale));
			const top = bandTop + 30;
			const box: GroupBox = {
				group: g,
				color,
				left: cursorX,
				top,
				width,
				height: BLOCK_HEIGHT,
				cx: cursorX + width / 2,
				cy: top + BLOCK_HEIGHT / 2,
			};
			blocks.push(box);
			blockMap.set(g.id, box);
			cursorX += width + BLOCK_GAP;
		});
	});

	// Deduplicate rollups between visible blocks by (fromId, toId, kind) and bound background edges
	// so large repos with thousands of rollups never flood the SVG DOM.
	const deduped = new Map<string, CodemapRollup>();
	for (const r of rollups) {
		if (!blockMap.has(r.fromId) || !blockMap.has(r.toId)) continue;
		const key = `${r.fromId}\0${r.toId}\0${r.kind}`;
		const existing = deduped.get(key);
		if (!existing) {
			deduped.set(key, { ...r });
		} else {
			existing.count += r.count;
			if (r.upward) existing.upward = true;
		}
	}
	const visibleRollups = Array.from(deduped.values());
	const MAX_RENDERED_EDGES = 160;
	let chosenRollups = visibleRollups;
	if (visibleRollups.length > MAX_RENDERED_EDGES) {
		const priority: CodemapRollup[] = [];
		const background: CodemapRollup[] = [];
		for (const r of visibleRollups) {
			const isSelected = selectedGroupId !== null && (r.fromId === selectedGroupId || r.toId === selectedGroupId);
			if (isSelected || r.kind === "http") {
				priority.push(r);
			} else {
				background.push(r);
			}
		}
		priority.sort((a, b) => Number(b.upward) - Number(a.upward) || b.count - a.count);
		background.sort((a, b) => Number(b.upward) - Number(a.upward) || b.count - a.count);
		const keptPriority = priority.slice(0, MAX_RENDERED_EDGES);
		const remaining = Math.max(0, MAX_RENDERED_EDGES - keptPriority.length);
		chosenRollups = [...keptPriority, ...background.slice(0, remaining)];
	}

	const maxCount = maxOf(chosenRollups, (r) => r.count, 1);
	const edges: EdgeCurve[] = [];
	for (const r of chosenRollups) {
		const from = blockMap.get(r.fromId);
		const to = blockMap.get(r.toId);
		if (!from || !to) continue;
		const highlighted =
			selectedGroupId !== null && (r.fromId === selectedGroupId || r.toId === selectedGroupId);
		const isHttp = r.kind === "http";
		const strokeWidth = isHttp ? 2 : Math.max(1, Math.min(4, 1 + (r.count / maxCount) * 3));

		let d: string;
		let badgeX: number;
		let badgeY: number;
		if (r.upward) {
			const x1 = from.cx - 12;
			const y1 = from.top;
			const x2 = to.cx - 12;
			const y2 = to.top + to.height;
			const midY = (y1 + y2) / 2;
			d = `M${x1} ${y1} C${x1} ${midY} ${x2} ${midY} ${x2} ${y2}`;
			badgeX = x2;
			badgeY = y2 + 14;
		} else {
			const x1 = from.cx;
			const y1 = from.top + from.height;
			const x2 = to.cx;
			const y2 = to.top;
			const midY = (y1 + y2) / 2;
			d = `M${x1} ${y1} C${x1} ${midY} ${x2} ${midY} ${x2} ${y2}`;
			badgeX = x2;
			badgeY = y2 - 14;
		}

		const color = r.upward ? "#ff6b6b" : isHttp ? "#62cf9c" : highlighted ? from.color : "rgba(170,190,215,0.5)";
		edges.push({
			rollup: r,
			d,
			color,
			strokeWidth,
			highlighted: highlighted || isHttp,
			dashed: isHttp,
			badgeX,
			badgeY,
		});
	}

	const canvasHeight = Math.max(852, BAND_TOP_START + sortedLayers.length * BAND_STEP + 42);
	return {
		canvasWidth: 1080,
		canvasHeight,
		bands,
		blocks,
		blockMap,
		edges,
	};
}

export interface HoloPlate {
	layer: CodemapLayerDef;
	pathD: string;
	labelX: number;
	labelY: number;
	selected: boolean;
}

export interface HoloNode {
	group: CodemapOverviewGroup;
	color: string;
	cx: number;
	cy: number;
	rx: number;
	ry: number;
	active: boolean;
	selected: boolean;
}

export interface HoloBeam {
	rollup: CodemapRollup;
	d: string;
	color: string;
	strokeWidth: number;
}

/** Projects the 7 layer bands into the 2.5D stacked plate coordinate space (matching map-holo.html). */
export function computeHoloLayout(
	layers: readonly CodemapLayerDef[],
	groups: readonly CodemapOverviewGroup[],
	rollups: readonly CodemapRollup[],
	selectedGroupId: string | null,
	yawDeg: number,
): { plates: HoloPlate[]; nodes: HoloNode[]; beams: HoloBeam[] } {
	const allSortedLayers = [...layers].sort((a, b) => a.order - b.order);
	const populatedLayers = new Set(groups.map((g) => g.layer));
	const sortedLayers =
		groups.length > 0 ? allSortedLayers.filter((layer) => populatedLayers.has(layer.id)) : allSortedLayers;
	const clampedYaw = Math.max(-24, Math.min(24, yawDeg));
	const rad = (clampedYaw * Math.PI) / 180;
	const skewX = Math.sin(rad) * 48;
	const tiltY = Math.cos(rad) * 91.2;

	const selectedGroup = groups.find((g) => g.id === selectedGroupId) ?? groups[0] ?? null;
	const activeSet = new Set<string>();
	if (selectedGroup) {
		activeSet.add(selectedGroup.id);
		for (const r of rollups) {
			if (r.fromId === selectedGroup.id) activeSet.add(r.toId);
			if (r.toId === selectedGroup.id) activeSet.add(r.fromId);
		}
	}

	const maxLines = maxOf(groups, (g) => g.lines, 1);
	const plates: HoloPlate[] = [];
	const nodes: HoloNode[] = [];
	const nodeMap = new Map<string, HoloNode>();

	sortedLayers.forEach((layer, idx) => {
		const yBase = 148.8 + idx * 92;
		const x0 = 186 + skewX * 0.4;
		const x1 = 839.7 + skewX * 0.4;
		const x2 = 893.4 - skewX * 0.4;
		const x3 = 239.8 - skewX * 0.4;
		const y0 = yBase;
		const y1 = yBase - tiltY;
		const y2 = y1 + 28.8;
		const y3 = y0 + 28.8;

		const layerSelected = selectedGroup?.layer === layer.id;
		plates.push({
			layer,
			pathD: `M${x0.toFixed(1)} ${y0.toFixed(1)} L${x1.toFixed(1)} ${y1.toFixed(1)} L${x2.toFixed(1)} ${y2.toFixed(1)} L${x3.toFixed(1)} ${y3.toFixed(1)}Z`,
			labelX: 36,
			labelY: yBase + 14,
			selected: layerSelected,
		});

		const allLayerGroups = groups.filter((g) => g.layer === layer.id).sort((a, b) => b.lines - a.lines);
		const layerGroups = allLayerGroups.slice(0, 6);
		if (
			selectedGroup &&
			selectedGroup.layer === layer.id &&
			!layerGroups.some((g) => g.id === selectedGroup.id)
		) {
			layerGroups[layerGroups.length - 1] = selectedGroup;
		}
		const count = Math.max(1, layerGroups.length);
		layerGroups.forEach((g, gi) => {
			const t = (gi + 0.6) / (count + 0.5);
			const cx = (x0 + x3) / 2 + t * ((x1 + x2) / 2 - (x0 + x3) / 2) * 0.85;
			const cy = (y0 + y3) / 2 + t * ((y1 + y2) / 2 - (y0 + y3) / 2) * 0.85;
			const rx = Math.max(5, Math.min(22, 5 + Math.sqrt(Math.max(1, g.lines) / maxLines) * 17));
			const ry = rx * 0.42;
			const hn: HoloNode = {
				group: g,
				color: layer.color || layerColor(layer.id),
				cx,
				cy,
				rx,
				ry,
				active: activeSet.has(g.id),
				selected: selectedGroup?.id === g.id,
			};
			nodes.push(hn);
			nodeMap.set(g.id, hn);
		});
	});

	const beams: HoloBeam[] = [];
	if (selectedGroup) {
		for (const r of rollups) {
			if (r.fromId !== selectedGroup.id && r.toId !== selectedGroup.id) continue;
			const from = nodeMap.get(r.fromId);
			const to = nodeMap.get(r.toId);
			if (!from || !to) continue;
			const midY = (from.cy + to.cy) / 2;
			beams.push({
				rollup: r,
				d: `M${from.cx.toFixed(1)} ${from.cy.toFixed(1)} C${from.cx.toFixed(1)} ${midY.toFixed(1)} ${to.cx.toFixed(1)} ${midY.toFixed(1)} ${to.cx.toFixed(1)} ${to.cy.toFixed(1)}`,
				color: r.upward ? "#ff6b6b" : layerColor(selectedGroup.layer),
				strokeWidth: r.upward ? 2 : 1.6,
			});
		}
	}

	return { plates, nodes, beams };
}
