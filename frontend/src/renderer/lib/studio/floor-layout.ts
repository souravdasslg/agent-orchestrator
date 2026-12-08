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
}

export const ISLAND_SLOTS: readonly IslandSlot[] = boards.islands.map(({ corner, edge, desks }) => ({ corner, edge, desks }));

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
	/** Members the drawn floor has no spot for: more at the room's table or in the lounge than the boards drew. */
	unplaced: string[];
}

const SOFA: GridPoint = point(boards.lounge.own.reviewer);

/** Grid points for everyone the model placed. Lounge spots: a member's own, else the free ones in order. */
export function layoutFloor(model: FloorModel): FloorLayout {
	const people: PlacedPerson[] = [];
	const unplaced: string[] = [];
	const tableSeats = ROOM.seats.map(point);
	const ownSpots = boards.lounge.own as Record<string, number[]>;
	const freeSpots = boards.lounge.free.map(point);
	let table = 0;
	let free = 0;
	for (const person of model.people) {
		const at = placeOf(person.place);
		if (at) {
			people.push({ memberId: person.memberId, ...at });
			continue;
		}
		if (person.place.kind === "room") {
			const seat = tableSeats[table++];
			if (seat) people.push({ memberId: person.memberId, at: seat, pose: "sit" });
			else unplaced.push(person.memberId);
			continue;
		}
		const own = ownSpots[person.memberId];
		const spot = own ? point(own) : freeSpots[free++];
		if (spot) people.push({ memberId: person.memberId, at: spot, pose: samePoint(spot, SOFA) ? "sit" : "stand" });
		else unplaced.push(person.memberId);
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

function samePoint(a: GridPoint, b: GridPoint): boolean {
	return a[0] === b[0] && a[1] === b[1];
}

/** Grid sums like 1.98 + 1.57 drift in floating point; the boards print two decimals. */
function round(value: number): number {
	return Math.round(value * 10000) / 10000;
}
