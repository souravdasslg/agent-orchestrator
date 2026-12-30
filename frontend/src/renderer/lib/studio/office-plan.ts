// Fork addition (Crew). Where things are in the Studio's office. The room
// model (room-model.ts) says which kind of place someone is at; this gives the
// office's own desk, chair or spot for it. In metres on the floor: x to the
// right, z toward the terrace.
import office from "../../assets/office/spots.json";
import { LOUNGE, type RoomPoint } from "./room-plan";

export interface OfficePlace {
	at: RoomPoint;
	/** The way they look, in radians: 0 is toward the terrace. */
	facing: number;
	/** How high the seat is; places without one are stood in. */
	seat?: number;
}

/** What someone does at a place, beyond what the crew session has them do. */
export type Pastime = "relax" | "sit" | "stand" | "phone" | "tinker";

interface SavedPlace {
	at: number[];
	facing: number;
	height?: number;
}

const DESK_CHAIR = 0.485;
const place = ({ at, facing, height }: SavedPlace): OfficePlace => ({ at: [at[0], at[1]], facing, ...(height ? { seat: height } : {}) });
const seat = (name: keyof typeof office.seats) => place(office.seats[name]);
const stand = (name: keyof typeof office.stands) => place(office.stands[name]);

/** The desks by the name of their screens, in the order the room model gives them out. */
export const OFFICE_DESKS = ["captain", "designer", "builder", "qa", "reviewer", "pm"] as const;
export type OfficeDesk = (typeof OFFICE_DESKS)[number];

const deskChair = (desk: OfficeDesk): OfficePlace => ({ ...place(office.desks[desk].seat), seat: DESK_CHAIR });

/** Where you are when the office opens. */
export const YOUR_START: OfficePlace = { ...place(office.desks.you.stand), facing: 1.52 };

/** The office's place for each spot of the room model. */
const PLACES: Readonly<Record<string, OfficePlace>> = {
	...Object.fromEntries(OFFICE_DESKS.map((desk, index) => [`desk-${index}`, deskChair(desk)])),
	// A crew of more than six shares the café's tables.
	"desk-6": seat("cafe1"),
	"desk-7": seat("cafe3"),
	"desk-8": seat("cafe2"),
	"desk-9": seat("cafe4"),
	"meeting-1": seat("meet7"),
	"meeting-2": seat("meet2"),
	"meeting-3": seat("meet5"),
	"meeting-4": seat("meet3"),
	"meeting-5": seat("meet6"),
	"meeting-presenter": { ...stand("present"), facing: Math.PI / 2 },
	"you-1": stand("ask"),
	"you-2": stand("ask2"),
	"you-3": { at: [-13.2, 4.9], facing: -Math.PI / 2 },
	"sofa-1": seat("sofa1"),
	"sofa-2": seat("sofa3"),
	"sofa-3": seat("sofa4"),
	"pouf-1": seat("lounge1"),
	"pouf-2": seat("lounge2"),
	"window-1": stand("window"),
	"window-2": stand("coffee"),
	"window-3": stand("library"),
	"window-4": stand("terrace"),
};

export function officePlace(spotId: string): OfficePlace {
	return PLACES[spotId] ?? YOUR_START;
}

/** Where someone who is not on the session spends a while before they move on. */
export const PASTIMES: ReadonlyArray<{ place: OfficePlace; pastime: Pastime }> = [
	{ place: seat("sofa1"), pastime: "sit" },
	{ place: seat("sofa3"), pastime: "relax" },
	{ place: seat("sofa4"), pastime: "sit" },
	{ place: seat("lounge1"), pastime: "relax" },
	{ place: seat("lounge2"), pastime: "relax" },
	{ place: seat("library1"), pastime: "relax" },
	{ place: seat("library2"), pastime: "relax" },
	{ place: stand("window"), pastime: "stand" },
	{ place: stand("coffee"), pastime: "tinker" },
	{ place: stand("arcade2"), pastime: "tinker" },
	{ place: stand("arcade3"), pastime: "tinker" },
	{ place: stand("terrace"), pastime: "phone" },
	{ place: stand("library"), pastime: "stand" },
	{ place: seat("fire2"), pastime: "relax" },
	{ place: seat("fire3"), pastime: "relax" },
];

/** What a member in the lounge does where the room model puts them first. */
const LOUNGE_PASTIME: Readonly<Record<string, Pastime>> = { "window-2": "tinker", "window-4": "phone", "pouf-1": "relax", "pouf-2": "relax" };
const LOUNGE_IDS = new Set(LOUNGE.map(({ id }) => id));

export function loungePastime(spotId: string): Pastime | undefined {
	if (!LOUNGE_IDS.has(spotId)) return undefined;
	return LOUNGE_PASTIME[spotId] ?? (officePlace(spotId).seat ? "sit" : "stand");
}

/** The four who look after the place. They are not agents and never speak for one. */
export const HELPERS = ["barista", "concierge", "gardener", "dj"] as const;
export type Helper = (typeof HELPERS)[number];

export const HELPER_ROUNDS: Readonly<Record<Helper, ReadonlyArray<{ place: OfficePlace; pastime: Pastime }>>> = {
	barista: [
		{ place: stand("barista"), pastime: "tinker" },
		{ place: stand("barista"), pastime: "stand" },
	],
	concierge: [
		{ place: stand("concierge"), pastime: "stand" },
		{ place: stand("lobby2"), pastime: "stand" },
	],
	gardener: ([[-10.5, 16.6, 0], [-4.6, 16.6, 0], [2.2, 16.6, 0], [-16.5, 13, -Math.PI / 2], [3.9, -2, Math.PI], [24.3, 13.4, Math.PI / 2]] as const).map(([x, z, facing]) => ({ place: { at: [x, z], facing }, pastime: "tinker" })),
	dj: [{ place: { at: [18, 7.3], facing: -Math.PI / 2 }, pastime: "stand" }],
};

/** Every seat you may take, and the one at your own desk. */
export const YOUR_CHAIR: OfficePlace = { ...place(office.desks.you.seat), seat: DESK_CHAIR };
export const SEATS: readonly OfficePlace[] = [YOUR_CHAIR, ...Object.values(office.seats).map(place)];

/** Where the parts of the app are, and the lift you arrive by. */
export const DESTINATIONS = {
	board: stand("board"),
	library: stand("library2"),
	dance: stand("dance3"),
	servers: stand("server"),
	map: stand("maker"),
	lift: stand("lobby"),
} as const satisfies Record<string, OfficePlace>;

/** The hoop's ring: its middle, how high it is and how wide, and where its ball waits. */
export const HOOP = { at: [16.82, 14] as RoomPoint, height: 2.78, radius: 0.225, ball: [14.6, 15.2] as RoomPoint, court: { west: -17.6, east: 25.6, north: 10.3, south: 17.4 } } as const;
export const ARCADE_PLAYER = stand("arcade1");
export const TELESCOPE = stand("telescope");
export const COFFEE_MACHINE = stand("coffee");

/** The dance floor's middle, and where people dance when a session is finished. */
export const DANCE_FLOOR = { at: [14.9, 7.3] as RoomPoint, reach: 1.9 };
export const DANCE_SPOTS: readonly OfficePlace[] = (["dance1", "dance2", "dance3", "dance4", "dance5", "dance6", "dance7"] as const).map(stand);

/** The fish tank: from west to east, north to south, and its water from bottom to top. */
export const FISH_TANK = { x: [7.66, 8.06], z: [-2.3, 0.3], y: [0.92, 1.42] } as const;
export const FIRE_PIT: RoomPoint = [-8, 14.1];
export const CAT_PLACES: readonly RoomPoint[] = Object.values(office.cat).map(([x, z]) => [x, z]);

/** Everything on the floor that has to be walked around: west, east, north, south, and how high it is. */
export const OFFICE_WALLS: ReadonlyArray<readonly [west: number, east: number, north: number, south: number, height: number]> = office.walls.map(([west, east, north, south, height]) => [west, east, north, south, height]);
/** The building and its terrace. */
export const OFFICE_BOUNDS = { west: -18, east: 26, north: -10, south: 18, terrace: 10 } as const;
