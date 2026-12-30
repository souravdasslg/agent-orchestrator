// Fork addition (Crew). What you can walk up to and use in the office: parts of
// the app that have a place there, and what is only there to play with.
import { ARCADE_PLAYER, COFFEE_MACHINE, DANCE_FLOOR, DESTINATIONS, FIRE_PIT, type Helper, TELESCOPE } from "./office-plan";
import type { RoomPoint } from "./room-plan";

/** A part of the app with a place in the office. */
export type OfficeApp = "board" | "plan" | "changes" | "specs" | "map" | "artifacts" | "session" | "lift";

export type Pastimes = "sit" | "coffee" | "arcade" | "dance" | "music" | "telescope" | "fire" | "ball" | "throw" | "cat" | "leave" | "lookOn";

/** What E does right now. */
export type InReach =
	| { kind: "member"; id: string }
	| { kind: "helper"; id: Helper }
	| { kind: "app"; id: OfficeApp }
	| { kind: "play"; id: Pastimes };

interface Thing {
	is: Extract<InReach, { kind: "app" | "play" }>;
	at: RoomPoint;
	/** How close you have to be, in metres. */
	reach: number;
}

const app = (id: OfficeApp, at: RoomPoint, reach: number): Thing => ({ is: { kind: "app", id }, at, reach });
const play = (id: Pastimes, at: RoomPoint, reach: number): Thing => ({ is: { kind: "play", id }, at, reach });

/** How close you have to be to a seat. */
export const SEAT_REACH = 1;

export const THINGS: readonly Thing[] = [
	app("board", DESTINATIONS.board.at, 2.6),
	app("plan", [-15.6, -6.65], 2.6),
	app("changes", [-15.2, 7.1], 1.7),
	app("specs", [23.6, -3.7], 1.9),
	app("specs", DESTINATIONS.library.at, 1.9),
	app("map", DESTINATIONS.map.at, 1.6),
	app("artifacts", [22.9, 4.9], 2.2),
	app("session", DESTINATIONS.servers.at, 2),
	app("lift", [1.5, -8.9], 1.7),
	play("coffee", COFFEE_MACHINE.at, 1.3),
	play("arcade", ARCADE_PLAYER.at, 1.1),
	play("dance", DANCE_FLOOR.at, DANCE_FLOOR.reach + 0.4),
	play("music", [16.5, 7.3], 1.1),
	play("telescope", TELESCOPE.at, 1.5),
	play("fire", FIRE_PIT, 1.9),
];

export const sameReach = (one: InReach | undefined, other: InReach | undefined) => one?.kind === other?.kind && one?.id === other?.id;
