// Fork addition (Crew). Walking routes on the Studio floor. People walk the
// way the boards walk them: straight back out of their place to a
// walkway, along the walkways (the corridor behind the first row, the
// room's door and back lane, the aisle by the glass, the lane between the
// rows, the lane by the left wall, the front lane past your desk and the
// way out of the lounge) the shortest way, and straight in. Furniture
// closes any stretch of a walkway it stands in. A place with no clear way
// to another has no route; the director then shows the move without a walk.
import boards from "./floor-boards.json";
import { deskRect, deskSeat, headSeat, ISLAND_SLOTS, ROOM, type GridPoint } from "./floor-layout";

/** An axis-aligned footprint: [gx, gy, width along gx, depth along gy]. */
export type Rect = readonly [number, number, number, number];

interface Lane {
	axis: "x" | "y";
	/** The fixed coordinate: gy for a lane along gx, gx for a lane along gy. */
	at: number;
	from: number;
	to: number;
}

const LANES: readonly Lane[] = [
	{ axis: "x", at: boards.lanes.corridor.y, from: boards.lanes.corridor.from, to: boards.lanes.corridor.to },
	{ axis: "y", at: boards.lanes.door.x, from: boards.lanes.door.from, to: boards.lanes.door.to },
	{ axis: "x", at: boards.lanes.room.y, from: boards.lanes.room.from, to: boards.lanes.room.to },
	{ axis: "y", at: boards.lanes.aisle.x, from: boards.lanes.aisle.from, to: boards.lanes.aisle.to },
	{ axis: "x", at: boards.lanes.front.y, from: boards.lanes.front.from, to: boards.lanes.front.to },
	{ axis: "x", at: boards.lanes.middle.y, from: boards.lanes.middle.from, to: boards.lanes.middle.to },
	{ axis: "y", at: boards.lanes.left.x, from: boards.lanes.left.from, to: boards.lanes.left.to },
	{ axis: "y", at: boards.lanes.loungeSide.x, from: boards.lanes.loungeSide.from, to: boards.lanes.loungeSide.to },
	{ axis: "x", at: boards.lanes.sofa.y, from: boards.lanes.sofa.from, to: boards.lanes.sofa.to },
];

/** How far a walker keeps from a desk or table. */
const CLEARANCE = 0.2;
const EPS = 1e-6;

/** The furniture a walker steps around, for the islands on the floor now: desks, tables and chairs. */
export function obstaclesFor(islands: ReadonlyArray<{ slot: number; desks: number }>): Rect[] {
	const rects: Rect[] = [];
	const chair = ([gx, gy]: GridPoint): Rect => {
		const r = boards.chairRadius;
		return [gx - r, gy - r, 2 * r, 2 * r];
	};
	const padded = ([gx, gy, w, d]: Rect): Rect => [gx - CLEARANCE, gy - CLEARANCE, w + 2 * CLEARANCE, d + 2 * CLEARANCE];
	for (const { slot, desks } of islands) {
		const island = ISLAND_SLOTS[slot];
		const head = boards.desk.head;
		rects.push(padded([island.corner, island.edge + head.offsetY, head.width, head.depth]), chair(headSeat(slot)));
		for (let index = 0; index < desks; index += 1) rects.push(padded(deskRect(slot, index)), chair(deskSeat(slot, index)));
	}
	const [tx, ty, tw, td] = ROOM.table;
	rects.push(padded([tx, ty, tw, td]), ...[...ROOM.seats, ...ROOM.front].map((seat) => chair([seat[0], seat[1]])));
	const [yx, yy, yw, yd] = boards.yourDeskTop;
	rects.push(padded([yx, yy, yw, yd]), ...GLASS);
	return rects;
}

/** The glass room's walls: the left one (a gx) with its door on the corridor, and the front one (a gy). */
const GLASS: readonly Rect[] = (() => {
	const wall = 0.05;
	const door = 0.25;
	const { wallX, wallY } = ROOM;
	const doorY = boards.lanes.corridor.y;
	return [
		[wallX - wall, 0, 2 * wall, doorY - door],
		[wallX - wall, doorY + door, 2 * wall, wallY - doorY - door],
		[wallX, wallY - wall, ROOM.table[0] + ROOM.table[2] - wallX + 1, 2 * wall],
	];
})();

/** The walk from one place to another, corners only; undefined when either end has no clear step to a walkway. */
export function route(from: GridPoint, to: GridPoint, obstacles: readonly Rect[]): GridPoint[] | undefined {
	const starts = feet(from, obstacles);
	const ends = feet(to, obstacles);
	if (starts.length === 0 || ends.length === 0) return undefined;
	const nodes: GridPoint[] = [];
	const nodeId = (point: GridPoint) => {
		const found = nodes.findIndex((node) => same(node, point));
		if (found >= 0) return found;
		nodes.push(point);
		return nodes.length - 1;
	};
	const source = nodeId(from);
	const target = nodeId(to);
	const edges = new Map<number, Array<{ to: number; cost: number }>>();
	const link = (a: number, b: number) => {
		if (a === b) return;
		const cost = distance(nodes[a], nodes[b]);
		edges.set(a, [...(edges.get(a) ?? []), { to: b, cost }]);
		edges.set(b, [...(edges.get(b) ?? []), { to: a, cost }]);
	};
	for (const foot of starts) link(source, nodeId(foot));
	for (const foot of ends) link(target, nodeId(foot));
	// Each walkway's ends, its crossings with the others, and the feet on it, joined in order along it.
	for (const lane of LANES) {
		const points: GridPoint[] = [onLane(lane, lane.from), onLane(lane, lane.to)];
		for (const other of LANES) {
			if (other.axis === lane.axis) continue;
			if (within(other.at, lane) && within(lane.at, other)) points.push(onLane(lane, other.at));
		}
		for (const foot of [...starts, ...ends]) if (onThisLane(foot, lane)) points.push(foot);
		const ids = [...new Set(points.map(nodeId))].sort((a, b) => along(lane, nodes[a]) - along(lane, nodes[b]));
		for (let index = 1; index < ids.length; index += 1) {
			const [a, b] = [nodes[ids[index - 1]], nodes[ids[index]]];
			if (clear(a, b, obstacles) && clear(b, a, obstacles)) link(ids[index - 1], ids[index]);
		}
	}
	const path = shortest(source, target, nodes.length, edges);
	return path && corners(path.map((id) => nodes[id]));
}

/**
 * Where a place meets each walkway it can step straight onto without crossing
 * furniture (its own chair aside). As on the boards, people push back from a
 * desk or table, toward the back of the floor (smaller gy), and step along gy
 * only, so a walkway along gy is joined only by a place already on it.
 */
function feet(point: GridPoint, obstacles: readonly Rect[]): GridPoint[] {
	const found: GridPoint[] = [];
	for (const lane of LANES) {
		if (onThisLane(point, lane)) {
			found.push(point);
			continue;
		}
		if (lane.axis !== "x" || lane.at > point[1] || !within(point[0], lane)) continue;
		const foot = onLane(lane, point[0]);
		if (clear(point, foot, obstacles)) found.push(foot);
	}
	return found;
}

function clear(from: GridPoint, to: GridPoint, obstacles: readonly Rect[]): boolean {
	return obstacles.every((rect) => contains(rect, from) || !crosses(from, to, rect));
}

/** Whether an axis-aligned segment passes through a rectangle's inside. */
function crosses(a: GridPoint, b: GridPoint, [gx, gy, w, d]: Rect): boolean {
	const [x1, x2] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
	const [y1, y2] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
	return x2 > gx + EPS && x1 < gx + w - EPS && y2 > gy + EPS && y1 < gy + d - EPS;
}

function contains([gx, gy, w, d]: Rect, [px, py]: GridPoint): boolean {
	return px > gx && px < gx + w && py > gy && py < gy + d;
}

function onLane(lane: Lane, value: number): GridPoint {
	return lane.axis === "x" ? [value, lane.at] : [lane.at, value];
}

function onThisLane(point: GridPoint, lane: Lane): boolean {
	const fixed = lane.axis === "x" ? point[1] : point[0];
	return Math.abs(fixed - lane.at) < EPS && within(along(lane, point), lane);
}

function along(lane: Lane, point: GridPoint): number {
	return lane.axis === "x" ? point[0] : point[1];
}

function within(value: number, lane: Lane): boolean {
	return value >= Math.min(lane.from, lane.to) - EPS && value <= Math.max(lane.from, lane.to) + EPS;
}

function same(a: GridPoint, b: GridPoint): boolean {
	return Math.abs(a[0] - b[0]) < EPS && Math.abs(a[1] - b[1]) < EPS;
}

function distance(a: GridPoint, b: GridPoint): number {
	return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
}

function shortest(source: number, target: number, count: number, edges: Map<number, Array<{ to: number; cost: number }>>): number[] | undefined {
	const cost = new Array<number>(count).fill(Infinity);
	const previous = new Array<number>(count).fill(-1);
	const done = new Set<number>();
	cost[source] = 0;
	while (done.size < count) {
		let current = -1;
		for (let id = 0; id < count; id += 1) if (!done.has(id) && (current < 0 || cost[id] < cost[current])) current = id;
		if (current < 0 || cost[current] === Infinity) return undefined;
		if (current === target) break;
		done.add(current);
		for (const edge of edges.get(current) ?? []) {
			if (cost[current] + edge.cost < cost[edge.to]) {
				cost[edge.to] = cost[current] + edge.cost;
				previous[edge.to] = current;
			}
		}
	}
	const path = [target];
	while (path[0] !== source) {
		const back = previous[path[0]];
		if (back < 0) return undefined;
		path.unshift(back);
	}
	return path;
}

/** The route's corners: repeated points and points along a straight run dropped. */
export function corners(points: readonly GridPoint[]): GridPoint[] {
	const out: GridPoint[] = [];
	for (const point of points) {
		if (out.length > 0 && same(out[out.length - 1], point)) continue;
		if (out.length >= 2) {
			const [a, b] = [out[out.length - 2], out[out.length - 1]];
			const straight = (Math.abs(a[0] - b[0]) < EPS && Math.abs(b[0] - point[0]) < EPS) || (Math.abs(a[1] - b[1]) < EPS && Math.abs(b[1] - point[1]) < EPS);
			if (straight) out.pop();
		}
		out.push(point);
	}
	return out;
}
