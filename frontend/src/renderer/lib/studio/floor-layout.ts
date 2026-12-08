// Fork addition (Crew). Where things stand on the Studio floor, in the
// boards' own grid units: every number comes from floor-boards.json, which
// the boards' generator writes, so the app's floor lands where the approved
// boards drew it. iso() turns a grid point into a board pixel.
import boards from "./floor-boards.json";
import type { FloorModel, FloorPlace } from "./floor-model";

export type GridPoint = readonly [number, number];

export interface IslandSlot {
	/** The near corner of the Captain's head desk. */
	corner: number;
	/** The back edge of the island's desks, where their chairs tuck in. */
	edge: number;
	/** How many members' desks fit before the island blocks an aisle. */
	desks: number;
	/** The places on the floor the island stands on: the whole second row stands on both of its halves. */
	covers: readonly number[];
}

/** The first row, then the second row's two halves, then the whole second row. */
export const ISLAND_SLOTS: readonly IslandSlot[] = boards.islands.map(({ corner, edge, desks, covers }) => ({ corner, edge, desks, covers }));
/** The first row's slot: the one island that takes a job with more members than any island has desks. */
export const FIRST_ROW = 0;

export const CORRIDOR = boards.corridor;
export const ROOM = boards.room;
export const FOOSBALL: GridPoint = [boards.foosball[0], boards.foosball[1]];

/** A grid point on the board, at height z above the floor. */
export function iso(point: GridPoint, z = 0): GridPoint {
	const { originX, originY, unitX, unitY } = boards.projection;
	const [gx, gy] = point;
	return [originX + (gx - gy) * unitX, originY + (gx + gy) * unitY - z];
}

/** Where a member sits at desk index of an island: in front of its back edge. */
export function deskSeat(slot: number, index: number): GridPoint {
	const island = ISLAND_SLOTS[slot];
	const { firstOffset, step, chairBehind } = boards.desk;
	return [round(island.corner + firstOffset + step * index), round(island.edge - chairBehind)];
}

/** Where the Captain sits at the head of an island, looking along it. */
export function headSeat(slot: number): GridPoint {
	const island = ISLAND_SLOTS[slot];
	const [dx, dy] = boards.desk.headChair;
	return [round(island.corner + dx), round(island.edge + dy)];
}

/** A desk's footprint: [gx, gy, width along gx, depth along gy]. */
export function deskRect(slot: number, index: number): readonly [number, number, number, number] {
	const island = ISLAND_SLOTS[slot];
	const [seatX] = deskSeat(slot, index);
	return [round(seatX - boards.desk.width / 2), island.edge, boards.desk.width, boards.desk.depth];
}

export type Pose = "sit" | "stand";

export interface PlacedPerson {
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
export const SOFA_SEATS: readonly GridPoint[] = boards.lounge.sofa.map(point);
/** Where the lounge's "+N" chip stands. */
export const CHIP: GridPoint = point(boards.lounge.chip);
/** The Reviewer's own spot: alone on the sofa, between its two seats. */
const SOFA_MIDDLE: GridPoint = point(boards.lounge.own.reviewer);
/** Two people closer than this would stand in each other; the boards keep everyone further apart. */
export const MIN_APART = 0.6;

/**
 * Grid points for everyone the model placed: the fixed places first, then
 * the room's table in order, then members working from the lounge on the
 * sofa's seats, then everyone else in the lounge at their own spot or the
 * free ones in order. A spot someone already stands in is passed over.
 */
export function layoutFloor(model: FloorModel): FloorLayout {
	const people: PlacedPerson[] = [];
	const unplaced: string[] = [];
	const free = (spot: GridPoint) => people.every((person) => distance(person.at, spot) >= MIN_APART);
	const put = (memberId: string, spots: readonly GridPoint[]) => {
		const spot = spots.find(free);
		if (spot) people.push({ memberId, at: spot, pose: sits(spot) ? "sit" : "stand" });
		else unplaced.push(memberId);
	};
	const ownSpots = boards.lounge.own as Record<string, number[]>;
	const freeSpots = boards.lounge.free.map(point);
	const lounging = model.people.flatMap((person) => person.place.kind === "lounge" ? [{ memberId: person.memberId, jobId: person.place.jobId }] : []);
	const tableSeats = ROOM.seats.map(point);
	let table = 0;
	for (const person of model.people) {
		const at = placeOf(person.place);
		if (at) people.push({ memberId: person.memberId, ...at });
		else if (person.place.kind === "room") {
			const seat = tableSeats[table++];
			put(person.memberId, seat ? [seat] : []);
		}
	}
	for (const { memberId, jobId } of lounging) if (jobId) put(memberId, SOFA_SEATS);
	for (const { memberId, jobId } of lounging) {
		if (jobId) continue;
		const own = ownSpots[memberId];
		put(memberId, own ? [point(own), ...freeSpots] : freeSpots);
	}
	return { people, unplaced };
}

/** The fixed spots: island seats, the room's screen and your desk. The table and the lounge are filled in order. */
function placeOf(place: FloorPlace): { at: GridPoint; pose: Pose } | undefined {
	switch (place.kind) {
		case "island":
			return { at: place.desk === "head" ? headSeat(place.slot) : deskSeat(place.slot, place.desk), pose: "sit" };
		case "room":
			return place.at === "screen" ? { at: point(ROOM.present), pose: "stand" } : undefined;
		case "yourDesk":
			return { at: point(boards.yourDesk.visitor), pose: "stand" };
		case "lounge":
			return undefined;
	}
}

function point(values: readonly number[]): GridPoint {
	return [values[0], values[1]];
}

function sits(spot: GridPoint): boolean {
	return [SOFA_MIDDLE, ...SOFA_SEATS].some((seat) => distance(seat, spot) === 0);
}

function distance(a: GridPoint, b: GridPoint): number {
	return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/** Grid sums like 1.98 + 1.57 drift in floating point; the boards print two decimals. */
function round(value: number): number {
	return Math.round(value * 10000) / 10000;
}
