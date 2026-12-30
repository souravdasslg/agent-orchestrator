// Fork addition (Crew). The way from one place in the office to another,
// around the furniture: a quarter-metre grid, the shortest way over it (A*),
// and then straight lines wherever nothing is in between.
import { OFFICE_BOUNDS, OFFICE_WALLS } from "./office-plan";
import type { RoomPoint } from "./room-plan";

const CELL = 0.25;
const { west, east, north, south } = OFFICE_BOUNDS;
const COLUMNS = (east - west) / CELL;
const ROWS = (south - north) / CELL;
/** Room for someone's shoulders. */
const SHOULDERS = 0.27;
/** How much longer a step along furniture counts, so people keep some distance. */
const CLOSE = 0.06;
const FARTHEST_LOOK = 14;

const middle = (column: number, row: number): RoomPoint => [west + (column + 0.5) * CELL, north + (row + 0.5) * CELL];

/** The open cells of a search, the most promising one on top. */
class Heap {
	private readonly items: Array<readonly [cost: number, cell: number]> = [];

	get size(): number {
		return this.items.length;
	}

	push(cost: number, cell: number): void {
		const { items } = this;
		let at = items.push([cost, cell]) - 1;
		while (at > 0) {
			const parent = (at - 1) >> 1;
			if (items[parent][0] <= items[at][0]) return;
			[items[parent], items[at]] = [items[at], items[parent]];
			at = parent;
		}
	}

	pop(): number {
		const { items } = this;
		const top = items[0][1];
		const last = items.pop();
		if (items.length === 0 || !last) return top;
		items[0] = last;
		for (let at = 0; ;) {
			let child = at * 2 + 1;
			if (child >= items.length) return top;
			if (child + 1 < items.length && items[child + 1][0] < items[child][0]) child += 1;
			if (items[at][0] <= items[child][0]) return top;
			[items[child], items[at]] = [items[at], items[child]];
			at = child;
		}
	}
}

export class OfficePaths {
	private readonly blocked = new Uint8Array(COLUMNS * ROWS);
	private readonly crowded = new Float32Array(COLUMNS * ROWS);

	constructor() {
		for (let row = 0; row < ROWS; row += 1) for (let column = 0; column < COLUMNS; column += 1) if (this.wallAt(...middle(column, row), SHOULDERS) !== undefined) this.blocked[row * COLUMNS + column] = 1;
		for (let row = 0; row < ROWS; row += 1) {
			for (let column = 0; column < COLUMNS; column += 1) {
				let near = 0;
				for (let x = -2; x <= 2; x += 1) for (let z = -2; z <= 2; z += 1) near += this.isBlocked(column + x, row + z) ? 1 : 0;
				this.crowded[row * COLUMNS + column] = near * CLOSE;
			}
		}
	}

	private isBlocked(column: number, row: number): boolean {
		return column < 0 || row < 0 || column >= COLUMNS || row >= ROWS || this.blocked[row * COLUMNS + column] === 1;
	}

	/** How high what stands within `reach` of a point is; undefined when the floor is free there. */
	wallAt(x: number, z: number, reach: number): number | undefined {
		if (x < west + reach || x > east - reach || z < north + reach || z > south - reach) return Number.POSITIVE_INFINITY;
		return OFFICE_WALLS.find(([left, right, back, front]) => x > left - reach && x < right + reach && z > back - reach && z < front + reach)?.[4];
	}

	private nearestFree([x, z]: RoomPoint): readonly [column: number, row: number] | undefined {
		const column = Math.floor((x - west) / CELL);
		const row = Math.floor((z - north) / CELL);
		if (!this.isBlocked(column, row)) return [column, row];
		for (let ring = 1; ring < FARTHEST_LOOK; ring += 1) {
			let best: readonly [number, number] | undefined;
			let shortest = Number.POSITIVE_INFINITY;
			for (let dx = -ring; dx <= ring; dx += 1) {
				for (let dz = -ring; dz <= ring; dz += 1) {
					const length = dx * dx + dz * dz;
					if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring || length >= shortest || this.isBlocked(column + dx, row + dz)) continue;
					shortest = length;
					best = [column + dx, row + dz];
				}
			}
			if (best) return best;
		}
		return undefined;
	}

	/** The nearest point someone can stand on. */
	freeNear(point: RoomPoint): RoomPoint {
		const free = this.nearestFree(point);
		return free ? middle(...free) : point;
	}

	private straight(from: RoomPoint, to: RoomPoint): boolean {
		const steps = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / (CELL / 2));
		for (let step = 1; step < steps; step += 1) {
			const x = from[0] + ((to[0] - from[0]) * step) / steps;
			const z = from[1] + ((to[1] - from[1]) * step) / steps;
			if (this.isBlocked(Math.floor((x - west) / CELL), Math.floor((z - north) / CELL))) return false;
		}
		return true;
	}

	/** The points to walk to, one after the other, ending at `to`; undefined when there is no way. */
	route(from: RoomPoint, to: RoomPoint): RoomPoint[] | undefined {
		const start = this.nearestFree(from);
		const end = this.nearestFree(to);
		if (!start || !end) return undefined;
		const first = start[1] * COLUMNS + start[0];
		const goal = end[1] * COLUMNS + end[0];
		const cost = new Float32Array(COLUMNS * ROWS).fill(Number.POSITIVE_INFINITY);
		const previous = new Int32Array(COLUMNS * ROWS).fill(-1);
		const open = new Heap();
		cost[first] = 0;
		open.push(0, first);
		while (open.size > 0) {
			const here = open.pop();
			if (here === goal) break;
			const column = here % COLUMNS;
			const row = Math.floor(here / COLUMNS);
			for (let dx = -1; dx <= 1; dx += 1) {
				for (let dz = -1; dz <= 1; dz += 1) {
					if ((dx === 0 && dz === 0) || this.isBlocked(column + dx, row + dz)) continue;
					const slanted = dx !== 0 && dz !== 0;
					// Never across the corner of a table.
					if (slanted && (this.isBlocked(column + dx, row) || this.isBlocked(column, row + dz))) continue;
					const next = here + dz * COLUMNS + dx;
					const total = cost[here] + (slanted ? Math.SQRT2 : 1) + this.crowded[next];
					if (total >= cost[next] - 1e-4) continue;
					cost[next] = total;
					previous[next] = here;
					open.push(total + Math.hypot(column + dx - end[0], row + dz - end[1]), next);
				}
			}
		}
		if (first !== goal && previous[goal] < 0) return undefined;
		const cells: RoomPoint[] = [];
		for (let cell = goal; cell >= 0; cell = previous[cell]) cells.unshift(middle(cell % COLUMNS, Math.floor(cell / COLUMNS)));
		cells[0] = from;
		const route: RoomPoint[] = [];
		for (let at = 0; at < cells.length - 1;) {
			let next = Math.min(cells.length - 1, at + 60);
			while (next > at + 1 && !this.straight(cells[at], cells[next])) next -= 1;
			route.push(cells[next]);
			at = next;
		}
		return [...route, to];
	}
}
