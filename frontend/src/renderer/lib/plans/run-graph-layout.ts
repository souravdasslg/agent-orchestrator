// Fork addition (Plans): dagre left-to-right layout for structured run graphs.
import dagre from "@dagrejs/dagre";

interface PositionedStep {
	id: string;
	x: number;
	y: number;
	width: number;
	height: number;
}

interface PositionedNeed {
	key: string;
	from: string;
	to: string;
	path: string;
}

export interface RunGraphLayout {
	width: number;
	height: number;
	nodes: PositionedStep[];
	edges: PositionedNeed[];
}

const FULL = { width: 180, height: 76, nodesep: 44, ranksep: 64, padX: 24, padY: 36 };
const COMPACT = { width: 156, height: 58, nodesep: 24, ranksep: 42, padX: 16, padY: 24 };

export function computeRunGraphLayout(
	steps: readonly { id: string; needs?: readonly string[] }[],
	opts?: { compact?: boolean },
): RunGraphLayout {
	const { width, height, nodesep, ranksep, padX, padY } = opts?.compact ? COMPACT : FULL;
	if (steps.length === 0) return { width: padX * 2, height: padY * 2, nodes: [], edges: [] };

	const g = new dagre.graphlib.Graph({ multigraph: false, compound: false });
	g.setGraph({ rankdir: "LR", nodesep, ranksep, marginx: padX, marginy: padY });
	g.setDefaultEdgeLabel(() => ({}));
	for (const step of steps) g.setNode(step.id, { width, height });
	const needs = steps.flatMap((step) =>
		(step.needs ?? []).filter((from) => from !== step.id && g.hasNode(from)).map((from) => ({ from, to: step.id })),
	);
	for (const { from, to } of needs) g.setEdge(from, to);
	dagre.layout(g);

	const byId = new Map<string, PositionedStep>();
	const nodes = steps.map(({ id }) => {
		const { x, y } = g.node(id);
		const placed = { id, x: Math.round(x - width / 2), y: Math.round(y - height / 2), width, height };
		byId.set(id, placed);
		return placed;
	});
	const edges = needs.map(({ from, to }) => {
		const a = byId.get(from)!;
		const b = byId.get(to)!;
		const x1 = a.x + width;
		const y1 = Math.round(a.y + height / 2);
		const y2 = Math.round(b.y + height / 2);
		const mx = Math.round((x1 + b.x) / 2);
		return { key: `${from}->${to}`, from, to, path: `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${b.x} ${y2}` };
	});
	return {
		width: Math.max(320, ...nodes.map((n) => n.x + width + padX)),
		height: Math.max(160, ...nodes.map((n) => n.y + height + padY)),
		nodes,
		edges,
	};
}
