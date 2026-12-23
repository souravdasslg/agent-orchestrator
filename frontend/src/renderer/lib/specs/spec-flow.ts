// Fork addition (Specs): reads the `## Flow` section, a small subset of Mermaid flowcharts, and lays it out in lanes.
export interface SpecFlowNode {
	id: string;
	label: string;
	rules: string[];
	problem: boolean;
	note: string;
	col: number;
	row: number;
}

export interface SpecFlowEdge {
	from: string;
	to: string;
	kind: "next" | "problem" | "fan";
}

export interface SpecFlowLane {
	name: string;
	nodes: SpecFlowNode[];
	edges: SpecFlowEdge[];
	cols: number;
}

export interface SpecFlow {
	lanes: SpecFlowLane[];
}

interface DraftNode {
	id: string;
	label: string;
	lane: number;
	marked: boolean;
}

interface DraftEdge {
	from: string;
	to: string;
	dotted: boolean;
	note: string;
}

const NODE = /^([A-Za-z_][\w-]*?)(?=\s|$|[[({&;:]|--|-\.|==)/;
const SHAPES: Array<[string, string]> = [
	["([", "])"],
	["((", "))"],
	["[[", "]]"],
	["{{", "}}"],
	["[", "]"],
	["(", ")"],
	["{", "}"],
];
const ARROWS: Array<{ pattern: RegExp; dotted: boolean }> = [
	{ pattern: /^-\.->\s*(?:\|([^|]*)\|)?/, dotted: true },
	{ pattern: /^-\.\s+(.+?)\s+\.->/, dotted: true },
	{ pattern: /^(?:-->|==>)\s*(?:\|([^|]*)\|)?/, dotted: false },
	{ pattern: /^--\s+(.+?)\s+-->/, dotted: false },
];

const unquote = (s: string) => s.trim().replace(/^"([\s\S]*)"$/, "$1").trim();

export function mermaidSource(body: string): string {
	return /```mermaid\s*\n([\s\S]*?)\n?```/.exec(body)?.[1] ?? body;
}

export function parseSpecFlow(body: string): SpecFlow | null {
	const [header, ...lines] = mermaidSource(body)
		.split("\n")
		.map((l) => l.trim().replace(/;$/, "").trim())
		.filter((l) => l && !l.startsWith("%%"));
	if (!header || !/^(?:flowchart|graph)(?:\s+(?:LR|RL|TD|TB|BT))?$/.test(header)) return null;
	const nodes = new Map<string, DraftNode>();
	const edges: DraftEdge[] = [];
	const lanes: string[] = [""];
	let lane = 0;

	for (const line of lines) {
		const group = /^subgraph\s+(.+)$/.exec(line);
		if (group) {
			if (lane !== 0) return null;
			const titled = /^[\w-]+\s*\[(.+)\]$/.exec(group[1]!);
			lanes.push(unquote(titled ? titled[1]! : group[1]!));
			lane = lanes.length - 1;
			continue;
		}
		if (line === "end") {
			if (lane === 0) return null;
			lane = 0;
			continue;
		}
		if (/^direction\s+\w+$/.test(line)) continue;
		if (!readStatement(line, lane, nodes, edges)) return null;
	}
	if (nodes.size === 0) return null;

	// A line between two lanes has no place in this drawing, so leave such a chart to the generic renderer.
	if (edges.some((e) => nodes.get(e.from)!.lane !== nodes.get(e.to)!.lane)) return null;

	const laid: SpecFlowLane[] = [];
	for (let i = 0; i < lanes.length; i += 1) {
		const own = [...nodes.values()].filter((n) => n.lane === i);
		if (own.length > 0) laid.push(layoutLane(lanes[i]!, own, edges.filter((e) => nodes.get(e.from)!.lane === i)));
	}
	return { lanes: laid };
}

function readStatement(line: string, lane: number, nodes: Map<string, DraftNode>, edges: DraftEdge[]): boolean {
	let rest = line;
	let from: string[] | null = null;
	let arrow: { dotted: boolean; note: string } | null = null;
	for (;;) {
		const group: string[] = [];
		for (;;) {
			const id = NODE.exec(rest)?.[1];
			if (!id) return false;
			rest = rest.slice(id.length);
			let label = "";
			const shape = SHAPES.find(([open]) => rest.startsWith(open));
			if (shape) {
				const quoted = new RegExp(`^${escape(shape[0])}\\s*"([^"]*)"\\s*${escape(shape[1])}`).exec(rest);
				const plain = quoted ?? new RegExp(`^${escape(shape[0])}([^"]*?)${escape(shape[1])}`).exec(rest);
				if (!plain) return false;
				label = plain[1]!.trim();
				rest = rest.slice(plain[0].length);
			}
			const mark = /^:::([\w-]+)/.exec(rest);
			if (mark) rest = rest.slice(mark[0].length);
			const known = nodes.get(id);
			if (!known) nodes.set(id, { id, label: label || id, lane, marked: mark?.[1] === "problem" });
			else {
				if (label) known.label = label;
				if (mark?.[1] === "problem") known.marked = true;
			}
			group.push(id);
			rest = rest.trimStart();
			if (!rest.startsWith("&")) break;
			rest = rest.slice(1).trimStart();
		}
		if (from && arrow) {
			for (const a of from) for (const b of group) edges.push({ from: a, to: b, ...arrow });
		}
		if (!rest) return true;
		const found = ARROWS.map((a) => ({ m: a.pattern.exec(rest), dotted: a.dotted })).find((a) => a.m);
		if (!found?.m) return false;
		arrow = { dotted: found.dotted, note: unquote(found.m[1] ?? "") };
		rest = rest.slice(found.m[0].length).trimStart();
		from = group;
	}
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function layoutLane(name: string, drafts: DraftNode[], edges: DraftEdge[]): SpecFlowLane {
	const byId = new Map(drafts.map((d) => [d.id, d]));
	const inputs = new Map<string, DraftEdge[]>(drafts.map((d) => [d.id, []]));
	const outputs = new Map<string, DraftEdge[]>(drafts.map((d) => [d.id, []]));
	const seen = new Set<string>();
	const unique = edges.filter((e) => {
		const key = `${e.from} ${e.to}`;
		if (e.from === e.to || seen.has(key)) return false;
		seen.add(key);
		return true;
	});
	const back = backEdges(drafts, unique);
	for (const e of unique) {
		if (back.has(e)) continue;
		inputs.get(e.to)!.push(e);
		outputs.get(e.from)!.push(e);
	}

	const problem = new Set<string>();
	const position = new Map<string, { col: number; row: number }>();
	const taken = new Set<string>();
	const fans = new Set<DraftEdge>();
	let nextRow = 0;
	const place = (id: string, col: number, row: number) => {
		let r = row;
		while (taken.has(`${col} ${r}`)) r += 1;
		taken.add(`${col} ${r}`);
		position.set(id, { col, row: r });
		nextRow = Math.max(nextRow, r + 1);
	};

	const waiting = new Map(drafts.map((d) => [d.id, inputs.get(d.id)!.length]));
	const ready = drafts.filter((d) => waiting.get(d.id) === 0).map((d) => d.id);
	while (ready.length > 0) {
		const id = ready.shift()!;
		const draft = byId.get(id)!;
		const parents = inputs.get(id)!;
		const isProblem = draft.marked || (parents.length > 0 && parents.every((e) => e.dotted || problem.has(e.from)));
		if (isProblem) problem.add(id);
		if (!position.has(id)) {
			if (parents.length === 0) place(id, 0, nextRow);
			else {
				const solid = parents.filter((e) => !e.dotted);
				const lead = position.get((solid[0] ?? parents[0]!).from)!;
				if (solid.length === 0) place(id, lead.col, lead.row + 1);
				else place(id, Math.max(...parents.map((e) => position.get(e.from)!.col)) + 1, lead.row);
			}
		}
		const options = outputs.get(id)!.filter((e) => !e.dotted);
		const isLeaf = (e: DraftEdge) => outputs.get(e.to)!.length === 0 && inputs.get(e.to)!.length === 1;
		if (options.length > 1 && options.every(isLeaf)) {
			const at = position.get(id)!;
			options.forEach((e, i) => {
				fans.add(e);
				place(e.to, at.col + 1 + i, at.row);
			});
		}
		for (const e of outputs.get(id)!) {
			const n = waiting.get(e.to)! - 1;
			waiting.set(e.to, n);
			if (n === 0) ready.push(e.to);
		}
	}

	const nodes = drafts.map((d): SpecFlowNode => {
		const refs = /\s*\(\s*(R-\d+(?:\s*,\s*R-\d+)*)\s*\)\s*$/.exec(d.label);
		const at = position.get(d.id)!;
		return {
			id: d.id,
			label: refs ? d.label.slice(0, refs.index).trim() || d.id : d.label,
			rules: refs ? refs[1]!.split(/\s*,\s*/) : [],
			problem: problem.has(d.id),
			note: [...new Set(unique.filter((e) => e.to === d.id && e.note).map((e) => e.note))].join(", "),
			...at,
		};
	});
	return {
		name,
		nodes,
		edges: unique.map((e) => ({ from: e.from, to: e.to, kind: fans.has(e) ? "fan" : e.dotted ? "problem" : "next" })),
		cols: Math.max(...nodes.map((n) => n.col)) + 1,
	};
}

/** Edges that close a loop. They are drawn, but never decide a position. */
function backEdges(drafts: DraftNode[], edges: DraftEdge[]): Set<DraftEdge> {
	const back = new Set<DraftEdge>();
	const state = new Map<string, "open" | "done">();
	const visit = (id: string) => {
		state.set(id, "open");
		for (const e of edges) {
			if (e.from !== id) continue;
			if (state.get(e.to) === "open") back.add(e);
			else if (!state.has(e.to)) visit(e.to);
		}
		state.set(id, "done");
	};
	for (const d of drafts) if (!state.has(d.id)) visit(d.id);
	return back;
}

const FLOW_NODE_HEIGHT = 50;
const FLOW_PROBLEM_HEIGHT = 44;
const FLOW_LANE_MIN_HEIGHT = 70;
const FLOW_COL_GAP = 20;
const FLOW_ROW_GAP = 30;
const FLOW_MIN_COLS = 8;
const FLOW_MIN_COL_WIDTH = 132.5;

interface FlowBox {
	x: number;
	y: number;
	w: number;
	h: number;
}

interface FlowLaneGeometry {
	width: number;
	height: number;
	boxes: Map<string, FlowBox>;
	paths: Array<{ key: string; d: string; kind: SpecFlowEdge["kind"] }>;
}

export function flowLaneGeometry(lane: SpecFlowLane, available: number): FlowLaneGeometry {
	const cols = Math.max(FLOW_MIN_COLS, lane.cols);
	const step = Math.max(FLOW_MIN_COL_WIDTH, (available + FLOW_COL_GAP) / cols);
	const w = step - FLOW_COL_GAP;
	const h = FLOW_NODE_HEIGHT;
	const boxes = new Map(lane.nodes.map((n) => [n.id, { x: n.col * step, y: n.row * (h + FLOW_ROW_GAP), w, h: n.problem ? FLOW_PROBLEM_HEIGHT : h }]));
	const at = new Map(lane.nodes.map((n) => [n.id, n]));
	let below = 0;
	const under = (a: FlowBox, b: FlowBox) => {
		const y = Math.max(a.y + a.h, b.y + b.h) + 16;
		below = Math.max(below, y);
		return `M${a.x + w / 2} ${a.y + a.h}V${y}H${b.x + w / 2}V${b.y + b.h + 1}`;
	};
	const paths = lane.edges.map((edge) => {
		const from = at.get(edge.from)!;
		const to = at.get(edge.to)!;
		const a = boxes.get(from.id)!;
		const b = boxes.get(to.id)!;
		let d: string;
		if (edge.kind === "fan" || to.col < from.col || (to.row === from.row && to.col > from.col + 1)) d = under(a, b);
		else if (to.col === from.col) {
			const down = to.row > from.row;
			const passes = Math.abs(to.row - from.row) > 1;
			if (passes) d = `M${a.x + w / 2} ${down ? a.y + a.h : a.y}v${down ? 10 : -10}H${b.x - FLOW_COL_GAP / 2}V${b.y + b.h / 2}H${b.x - 1}`;
			else d = down ? `M${a.x + w / 2} ${a.y + a.h}V${b.y - 1}` : `M${a.x + w / 2} ${a.y}V${b.y + b.h + 1}`;
		} else if (to.row === from.row && a.h === b.h) d = `M${a.x + w} ${a.y + a.h / 2}H${b.x - 1}`;
		else {
			const out = a.x + w + FLOW_COL_GAP / 2;
			const into = b.x - FLOW_COL_GAP / 2;
			const channel = to.row === from.row ? a.y + a.h / 2 : to.row > from.row ? b.y - FLOW_ROW_GAP / 2 : b.y + h + FLOW_ROW_GAP / 2;
			d = `M${a.x + w} ${a.y + a.h / 2}H${out}V${channel}H${into}V${b.y + b.h / 2}H${b.x - 1}`;
		}
		return { key: `${edge.from}-${edge.to}`, d, kind: edge.kind };
	});
	const bottom = Math.max(...[...boxes.values()].map((b) => b.y + b.h));
	const height = Math.max(FLOW_LANE_MIN_HEIGHT, bottom + 2, below + 4);
	return { width: cols * step - FLOW_COL_GAP, height, boxes, paths };
}
