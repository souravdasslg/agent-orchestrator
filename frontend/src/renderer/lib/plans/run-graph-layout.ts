// Fork addition (Plans): dagre left-to-right DAG layout shared by structured run graphs and feature graphs.
import dagre from "@dagrejs/dagre";

export interface DagNodeInput {
	id: string;
	width?: number;
	height?: number;
}

export interface DagEdgeInput {
	from: string;
	to: string;
	key?: string;
}

export interface PositionedDagNode {
	id: string;
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface PositionedDagEdge {
	key: string;
	from: string;
	to: string;
	path: string;
	points: Array<{ x: number; y: number }>;
}

export interface DagLayoutResult {
	width: number;
	height: number;
	nodes: PositionedDagNode[];
	edges: PositionedDagEdge[];
}

export interface DagLayoutOptions {
	rankdir?: "LR" | "TB";
	nodeWidth?: number;
	nodeHeight?: number;
	nodesep?: number;
	ranksep?: number;
	paddingX?: number;
	paddingY?: number;
}

const DEFAULT_NODE_WIDTH = 180;
const DEFAULT_NODE_HEIGHT = 76;
const DEFAULT_NODESEP = 44;
const DEFAULT_RANKSEP = 64;
const DEFAULT_PADDING_X = 24;
const DEFAULT_PADDING_Y = 36;

export function computeDagLayout(
	nodes: readonly DagNodeInput[],
	edges: readonly DagEdgeInput[],
	opts: DagLayoutOptions = {},
): DagLayoutResult {
	const rankdir = opts.rankdir ?? "LR";
	const defaultW = opts.nodeWidth ?? DEFAULT_NODE_WIDTH;
	const defaultH = opts.nodeHeight ?? DEFAULT_NODE_HEIGHT;
	const nodesep = opts.nodesep ?? DEFAULT_NODESEP;
	const ranksep = opts.ranksep ?? DEFAULT_RANKSEP;
	const padX = opts.paddingX ?? DEFAULT_PADDING_X;
	const padY = opts.paddingY ?? DEFAULT_PADDING_Y;

	if (nodes.length === 0) {
		return { width: padX * 2, height: padY * 2, nodes: [], edges: [] };
	}

	const g = new dagre.graphlib.Graph({ multigraph: false, compound: false });
	g.setGraph({
		rankdir,
		nodesep,
		ranksep,
		marginx: padX,
		marginy: padY,
	});
	g.setDefaultEdgeLabel(() => ({}));

	const nodeIds = new Set<string>();
	for (const node of nodes) {
		nodeIds.add(node.id);
		g.setNode(node.id, {
			width: node.width ?? defaultW,
			height: node.height ?? defaultH,
		});
	}

	const validEdges: DagEdgeInput[] = [];
	for (const edge of edges) {
		if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to) || edge.from === edge.to) {
			continue;
		}
		validEdges.push(edge);
		g.setEdge(edge.from, edge.to);
	}

	dagre.layout(g);

	const positionedNodes: PositionedDagNode[] = [];
	const byId = new Map<string, PositionedDagNode>();
	let maxRight = padX * 2;
	let maxBottom = padY * 2;

	for (const input of nodes) {
		const laid = g.node(input.id);
		const width = input.width ?? defaultW;
		const height = input.height ?? defaultH;
		const cx = typeof laid?.x === "number" && Number.isFinite(laid.x) ? laid.x : padX + width / 2;
		const cy = typeof laid?.y === "number" && Number.isFinite(laid.y) ? laid.y : padY + height / 2;
		const pos: PositionedDagNode = {
			id: input.id,
			x: Math.round(cx - width / 2),
			y: Math.round(cy - height / 2),
			width,
			height,
		};
		positionedNodes.push(pos);
		byId.set(pos.id, pos);
		maxRight = Math.max(maxRight, pos.x + pos.width + padX);
		maxBottom = Math.max(maxBottom, pos.y + pos.height + padY);
	}

	const positionedEdges: PositionedDagEdge[] = [];
	for (const edge of validEdges) {
		const fromNode = byId.get(edge.from);
		const toNode = byId.get(edge.to);
		if (!fromNode || !toNode) continue;

		const rawEdge = g.edge(edge.from, edge.to);
		const pts = Array.isArray(rawEdge?.points) && rawEdge.points.length >= 2
			? rawEdge.points.map((p: { x: number; y: number }) => ({ x: Math.round(p.x), y: Math.round(p.y) }))
			: [
					{ x: fromNode.x + fromNode.width, y: Math.round(fromNode.y + fromNode.height / 2) },
					{ x: toNode.x, y: Math.round(toNode.y + toNode.height / 2) },
				];

		let path: string;
		if (rankdir === "LR") {
			const x1 = fromNode.x + fromNode.width;
			const y1 = Math.round(fromNode.y + fromNode.height / 2);
			const x2 = toNode.x;
			const y2 = Math.round(toNode.y + toNode.height / 2);
			const mx = Math.round((x1 + x2) / 2);
			path = `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`;
		} else {
			const x1 = Math.round(fromNode.x + fromNode.width / 2);
			const y1 = fromNode.y + fromNode.height;
			const x2 = Math.round(toNode.x + toNode.width / 2);
			const y2 = toNode.y;
			const my = Math.round((y1 + y2) / 2);
			path = `M${x1} ${y1} C${x1} ${my} ${x2} ${my} ${x2} ${y2}`;
		}

		positionedEdges.push({
			key: edge.key ?? `${edge.from}->${edge.to}`,
			from: edge.from,
			to: edge.to,
			path,
			points: pts,
		});
	}

	return {
		width: Math.max(maxRight, 320),
		height: Math.max(maxBottom, 160),
		nodes: positionedNodes,
		edges: positionedEdges,
	};
}

export function computeRunGraphLayout(
	steps: readonly { id: string; needs?: readonly string[] }[],
	opts?: { compact?: boolean },
): DagLayoutResult {
	const compact = Boolean(opts?.compact);
	const nodes: DagNodeInput[] = steps.map((step) => ({ id: step.id }));
	const edges: DagEdgeInput[] = [];
	for (const step of steps) {
		for (const dep of step.needs ?? []) {
			edges.push({ from: dep, to: step.id });
		}
	}
	return computeDagLayout(nodes, edges, {
		rankdir: "LR",
		nodeWidth: compact ? 156 : DEFAULT_NODE_WIDTH,
		nodeHeight: compact ? 58 : DEFAULT_NODE_HEIGHT,
		nodesep: compact ? 24 : DEFAULT_NODESEP,
		ranksep: compact ? 42 : DEFAULT_RANKSEP,
		paddingX: compact ? 16 : DEFAULT_PADDING_X,
		paddingY: compact ? 24 : DEFAULT_PADDING_Y,
	});
}
