// Fork addition (Crew). Where things stand on the Studio floor, in the
// boards' own grid units: every number comes from floor-boards.json, which
// the boards' generator writes, so the app's floor lands where the approved
// boards drew it. iso() turns a grid point into a board pixel.
import boards from "./floor-boards.json";
import type { FloorModel, FloorPlace } from "./floor-model";
import { pyRound } from "./py-number";

export type GridPoint = readonly [number, number];

interface IslandSlot {
	/** The near corner of the Captain's head desk. */
	corner: number;
	/** The back edge of the island's desks, where their chairs tuck in. */
	edge: number;
	/** How many members' desks fit before the island blocks an aisle. */
	desks: number;
	/** The places on the floor the island stands on: the whole second row stands on both of its halves. */
	covers: readonly number[];
	/** The island that takes a job with more members than any island has desks: its first ones sit here, the rest work from the sofa. */
	overflow: boolean;
}

/** The first row, then the second row's two halves, then the whole second row. */
export const ISLAND_SLOTS: readonly IslandSlot[] = boards.islands;
/** The first row's slot. */
export const FIRST_ROW_SLOT = 0;

/**
 * Whether a slot is the first row's. The boards draw the first row's island
 * as the Floor boards do: a pool of light under it, Floor-Shipped's confetti
 * and screen timing, and desks that stand on a quiet floor too, so it never
 * fades. The second row's islands are drawn as the edge boards do.
 */
export function isFirstRow(slot: number): boolean {
	return slot === FIRST_ROW_SLOT;
}

/** The foosball table is out while an island could still go up: some slot has none of its places taken by the islands standing. */
export function foosballOut(standing: Iterable<number>): boolean {
	const taken = new Set([...standing].flatMap((slot) => ISLAND_SLOTS[slot].covers));
	return ISLAND_SLOTS.some((slot) => slot.covers.every((place) => !taken.has(place)));
}

export const CORRIDOR = boards.corridor;
export const ROOM = boards.room;

/** A grid point on the board, at height z above the floor. */
export function iso(point: GridPoint, z = 0): GridPoint {
	const { originX, originY, unitX, unitY } = boards.projection;
	const [gx, gy] = point;
	return [originX + (gx - gy) * unitX, originY + (gx + gy) * unitY - z];
}

/** An island's place: the near corner (gx) of its Captain's head desk, and its desks' back edge (gy). */
export type IslandRow = readonly [corner: number, edge: number];

/** The centre (gx) of an island's desk index: past the head desk's corner, then one desk and its gap apart. */
export function seatGx(corner: number, index: number): number {
	return pyRound(corner + boards.desk.firstOffset + boards.desk.step * index, 2);
}

/** A member's chair behind their desk at gx. */
export function chairOf(gx: number, edge: number): GridPoint {
	return [gx, pyRound(edge - boards.desk.chairBehind, 2)];
}

/** The Captain's chair at the island's head, looking along it. */
export function headChair([corner, edge]: IslandRow): GridPoint {
	const [dx, dy] = boards.desk.headChair;
	return [pyRound(corner + dx, 2), pyRound(edge + dy, 2)];
}

/** Where a member sits at desk index of an island: in front of its back edge. */
export function deskSeat(slot: number, index: number): GridPoint {
	const { corner, edge } = ISLAND_SLOTS[slot];
	return chairOf(seatGx(corner, index), edge);
}

/** Where the Captain sits at the head of an island. */
export function headSeat(slot: number): GridPoint {
	const { corner, edge } = ISLAND_SLOTS[slot];
	return headChair([corner, edge]);
}

/** A desk's footprint: [gx, gy, width along gx, depth along gy]. */
export function deskRect(slot: number, index: number): readonly [number, number, number, number] {
	const island = ISLAND_SLOTS[slot];
	const [seatX] = deskSeat(slot, index);
	return [round(seatX - boards.desk.width / 2), island.edge, boards.desk.width, boards.desk.depth];
}

export type Pose = "sit" | "stand";

interface PlacedPerson {
	memberId: string;
	at: GridPoint;
	pose: Pose;
}

export interface FloorLayout {
	people: PlacedPerson[];
	/** Members the drawn floor has no spot for, shown together in the chip by the lounge: more in the lounge (or at the room's table) than the boards drew. */
	unplaced: string[];
}

/** The two sofa seats for members working from the lounge, laptops on their laps. */
const SOFA_SEATS: readonly GridPoint[] = boards.lounge.sofa.map(point);
/** The Reviewer's own spot: alone on the sofa, between its two seats. */
const SOFA_MIDDLE: GridPoint = point(boards.lounge.own.reviewer);
const TABLE_SEATS: readonly GridPoint[] = ROOM.seats.map(point);
const OWN_SPOTS: Readonly<Record<string, GridPoint>> = Object.fromEntries(Object.entries(boards.lounge.own).map(([memberId, spot]) => [memberId, point(spot)]));
const FREE_SPOTS: readonly GridPoint[] = boards.lounge.free.map(point);
const LOUNGE_SPOTS: readonly GridPoint[] = [...Object.values(OWN_SPOTS), ...FREE_SPOTS];
/** Two people closer than this would stand in each other; the boards keep everyone further apart. */
export const MIN_APART = 0.6;

/** Whether a spot is on the sofa: its middle or one of its seats. Only the sofa has a way out of the lounge. */
export function onSofa(spot: GridPoint): boolean {
	return [SOFA_MIDDLE, ...SOFA_SEATS].some((seat) => samePoint(seat, spot));
}

/**
 * Grid points for everyone the model placed: the fixed places first, then
 * the room's table in order, then members working from the lounge on the
 * sofa's seats, then everyone else in the lounge. Pass the layout the floor
 * shows now so a lounging member keeps their spot while it's free; the rest
 * take their own spot or the free ones in order. A spot someone already
 * stands in is passed over.
 */
export function layoutFloor(model: FloorModel, shown?: FloorLayout): FloorLayout {
	const people: PlacedPerson[] = [];
	const unplaced: string[] = [];
	const free = (spot: GridPoint) => people.every((person) => distance(person.at, spot) >= MIN_APART);
	const put = (memberId: string, spots: readonly GridPoint[], pose: (spot: GridPoint) => Pose) => {
		const spot = spots.find(free);
		if (spot) people.push({ memberId, at: spot, pose: pose(spot) });
		else unplaced.push(memberId);
	};
	const sit = (): Pose => "sit";
	const loungePose = (spot: GridPoint): Pose => (onSofa(spot) ? "sit" : "stand");
	const atTable: string[] = [];
	const sofaWorkers: string[] = [];
	const loungers: string[] = [];
	for (const { memberId, place } of model.people) {
		if (place.kind === "lounge") (place.jobId ? sofaWorkers : loungers).push(memberId);
		else if (place.kind === "room" && place.at === "table") atTable.push(memberId);
		else people.push({ memberId, ...fixedSpot(place) });
	}
	for (const memberId of atTable) put(memberId, TABLE_SEATS, sit);
	for (const memberId of sofaWorkers) put(memberId, SOFA_SEATS, sit);
	const wasAt = new Map(shown?.people.map((person) => [person.memberId, person.at]));
	const rest: string[] = [];
	const guests = loungers.filter((id) => !OWN_SPOTS[id]).length;
	for (const memberId of loungers) {
		const was = wasAt.get(memberId);
		const own = OWN_SPOTS[memberId];
		const yieldFree = !!own && !samePoint(was ?? [0, 0], own) && guests >= FREE_SPOTS.length && free(own);
		const kept = was && LOUNGE_SPOTS.some((spot) => samePoint(spot, was)) && free(was) && !yieldFree;
		if (kept) people.push({ memberId, at: was, pose: loungePose(was) });
		else rest.push(memberId);
	}
	for (const memberId of rest) {
		const own = OWN_SPOTS[memberId];
		put(memberId, own ? [own, ...FREE_SPOTS] : FREE_SPOTS, loungePose);
	}
	return { people, unplaced };
}

/** The fixed spots: island seats, the room's screen and your desk. */
function fixedSpot(place: Exclude<FloorPlace, { kind: "lounge" }>): { at: GridPoint; pose: Pose } {
	switch (place.kind) {
		case "island":
			return { at: place.desk === "head" ? headSeat(place.slot) : deskSeat(place.slot, place.desk), pose: "sit" };
		case "room":
			return { at: point(ROOM.present), pose: "stand" };
		case "yourDesk":
			return { at: point(boards.yourDesk.visitor), pose: "stand" };
	}
}

function point(values: readonly number[]): GridPoint {
	return [values[0], values[1]];
}

const EPS = 1e-6;

/** Two grid points are the same spot, allowing for floating-point drift. */
export function samePoint(a: GridPoint, b: GridPoint): boolean {
	return Math.abs(a[0] - b[0]) < EPS && Math.abs(a[1] - b[1]) < EPS;
}

/** The straight-line distance between two grid points. */
export function distance(a: GridPoint, b: GridPoint): number {
	return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/** Grid sums like 1.98 + 1.57 drift in floating point; the boards print two decimals. */
function round(value: number): number {
	return Math.round(value * 10000) / 10000;
}
