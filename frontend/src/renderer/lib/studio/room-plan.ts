// Fork addition (Crew). Where things stand in the Studio's 3D room, in metres
// on the floor (x to the right, z toward the front), and how people walk
// between them. Drawing and placement both read it, so a chair and the person
// on it never drift apart.

export type RoomPoint = readonly [x: number, z: number];

export const ROOM_HALF = { x: 7, z: 4.9 } as const;

/** A place one person can be. */
export interface RoomSpot {
	id: string;
	kind: "desk" | "seat" | "standing";
	at: RoomPoint;
	/** The way they look, in radians: 0 is toward the front of the room. */
	facing: number;
	/** Where they step out to, clear of their chair and desk. */
	exit: RoomPoint;
	/** The aisles they can reach from there. */
	near: readonly AisleId[];
}

const AISLES = {
	northWest: [-4.6, -2.3],
	north: [0, -2.3],
	northEast: [2.95, -2.3],
	door: [3.05, -1.5],
	east: [2.95, 0],
	southEast: [2.95, 2.3],
	south: [0, 2.3],
	southWest: [-4, 2.3],
	west: [-4.55, 0.9],
} as const satisfies Record<string, RoomPoint>;
export type AisleId = keyof typeof AISLES;

const AISLE_LINKS: ReadonlyArray<readonly [AisleId, AisleId]> = [
	["northWest", "north"], ["north", "northEast"], ["northEast", "door"], ["door", "east"], ["east", "southEast"],
	["southEast", "south"], ["south", "southWest"], ["southWest", "west"], ["west", "northWest"],
];

export interface RoomDesk {
	at: RoomPoint;
	facing: number;
	width: number;
	spot: RoomSpot;
}

const HALF_TURN = Math.PI;
const QUARTER_TURN = Math.PI / 2;
const COLUMNS = [-1.65, 0, 1.65] as const;

/** Where the lamps hang over the bench, by their x. */
export const PENDANTS = [-1.65, 1.65] as const;

const captainDesk: RoomDesk = {
	at: [-2.91, 0],
	facing: QUARTER_TURN,
	width: 1.715,
	spot: { id: "desk-0", kind: "desk", at: [-3.66, 0], facing: QUARTER_TURN, exit: [-4.55, 0], near: ["northWest", "west"] },
};

function bench(row: 0 | 1): RoomDesk[] {
	const near: readonly AisleId[] = row === 0 ? ["northWest", "north", "northEast"] : ["southWest", "south", "southEast"];
	const side = row === 0 ? -1 : 1;
	return COLUMNS.map((x, column) => ({
		at: [x, side * 0.43],
		facing: row === 0 ? 0 : HALF_TURN,
		width: 1.645,
		spot: { id: `desk-${1 + row * COLUMNS.length + column}`, kind: "desk", at: [x, side * 1.16], facing: row === 0 ? 0 : HALF_TURN, exit: [x, side * 2.3], near },
	}));
}

/** Three more desks at the front, out only when the crew needs them. */
const EXTRA_DESKS: readonly RoomDesk[] = COLUMNS.map((x, column) => ({
	at: [x, 3.72],
	facing: 0,
	width: 1.645,
	spot: { id: `desk-${7 + column}`, kind: "desk", at: [x, 2.99], facing: 0, exit: [x, 2.3], near: ["southWest", "south", "southEast"] },
}));

/** The Captain's desk, then the shared bench, back row first. */
const BENCH_DESKS: readonly RoomDesk[] = [captainDesk, ...bench(0), ...bench(1)];

export function desksFor(crewSize: number): readonly RoomDesk[] {
	return crewSize > BENCH_DESKS.length ? [...BENCH_DESKS, ...EXTRA_DESKS] : BENCH_DESKS;
}

const MEETING_DOOR: RoomPoint = [4.05, -1.4];
const meetingSeat = (id: string, at: RoomPoint, facing: number, kind: RoomSpot["kind"] = "seat"): RoomSpot => ({ id, kind, at, facing, exit: MEETING_DOOR, near: ["door"] });

export const MEETING_SEATS: readonly RoomSpot[] = [
	meetingSeat("meeting-1", [4.35, -1.95], 2.35),
	meetingSeat("meeting-2", [5.32, -1.62], HALF_TURN),
	meetingSeat("meeting-3", [6.29, -1.95], -2.35),
	meetingSeat("meeting-4", [4.03, -2.95], 1.45),
	meetingSeat("meeting-5", [6.61, -2.95], -1.45),
];
/** Beside the plan screen, where the Captain presents. */
export const PRESENTER: RoomSpot = meetingSeat("meeting-presenter", [3.98, -4.1], 0.55, "standing");

/** In front of your desk, where whoever needs you comes to stand. */
export const YOUR_DESK: readonly RoomSpot[] = [4.6, 3.75, 5.45].map((x, index) => ({
	id: `you-${index + 1}`, kind: "standing", at: [x, 1.72], facing: 0, exit: [3.5, 1.75], near: ["southEast", "east"],
}));

const lounge = (id: string, at: RoomPoint, facing: number, exit: RoomPoint, near: readonly AisleId[], kind: RoomSpot["kind"] = "seat"): RoomSpot => ({ id, kind, at, facing, exit, near });

export const SOFA_SEATS: readonly RoomSpot[] = [2.05, 2.85, 3.65].map((z, index) => lounge(`sofa-${index + 1}`, [-5.96, z], QUARTER_TURN, [-5.55, 1.15], ["west"]));
export const POUFS: readonly RoomSpot[] = [
	lounge("pouf-1", [-4.95, 1.85], 0, [-4.7, 1.15], ["west"]),
	lounge("pouf-2", [-4.95, 3.9], HALF_TURN, [-4.15, 3.3], ["southWest"]),
];
const WINDOW: readonly RoomSpot[] = [0.1, -0.8, -1.7, -2.6].map((z, index) => lounge(`window-${index + 1}`, [-6.2, z], QUARTER_TURN, [-5.4, z], z > -0.5 ? ["west"] : ["northWest", "west"], "standing"));

/** Where members who are not on the session wait, best places first. */
export const LOUNGE: readonly RoomSpot[] = [...SOFA_SEATS, ...POUFS, ...WINDOW];

/** Whether a spot has a seat; the rest are stood in. */
export function isSeated(spot: RoomSpot): boolean {
	return spot.kind !== "standing";
}

const distance = (a: RoomPoint, b: RoomPoint) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The way from one spot to another along the aisles, around the furniture. */
export function walkingRoute(from: Pick<RoomSpot, "at" | "exit" | "near">, to: RoomSpot): RoomPoint[] {
	const cost = new Map<AisleId, number>(from.near.map((id) => [id, distance(from.exit, AISLES[id])]));
	const previous = new Map<AisleId, AisleId>();
	const open = new Set<AisleId>(from.near);
	while (open.size > 0) {
		const here = [...open].reduce((best, id) => ((cost.get(id) ?? 0) < (cost.get(best) ?? 0) ? id : best));
		open.delete(here);
		for (const [a, b] of AISLE_LINKS) {
			const next = a === here ? b : b === here ? a : undefined;
			if (!next) continue;
			const total = (cost.get(here) ?? 0) + distance(AISLES[here], AISLES[next]);
			if (total >= (cost.get(next) ?? Number.POSITIVE_INFINITY)) continue;
			cost.set(next, total);
			previous.set(next, here);
			open.add(next);
		}
	}
	const whole = (id: AisleId) => (cost.get(id) ?? 0) + distance(AISLES[id], to.exit);
	const aisles: RoomPoint[] = [];
	for (let id: AisleId | undefined = to.near.reduce((best, each) => (whole(each) < whole(best) ? each : best)); id; id = previous.get(id)) aisles.unshift(AISLES[id]);
	return [from.at, from.exit, ...aisles, to.exit, to.at];
}
