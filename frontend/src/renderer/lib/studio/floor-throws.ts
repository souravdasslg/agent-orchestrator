// Fork addition (Crew). Paper planes on the Studio floor, as the boards throw
// them: from just under the thrower's name tag to the catcher's head (or a
// little lower on the sofa), along an arc over the line between. How long a
// plane flies grows with how far it goes: the boards' own throws (floor-art's
// planes, read from every board's plane()) give the flight for their lengths,
// and a throw between two of their lengths takes the time between theirs.
import art from "./floor-art.json";
import { HEAD_ABOVE_HIP, STAND_HIP } from "./floor-draw";
import { type GridPoint, iso, onSofa, type Pose } from "./floor-layout";

/** How high a sofa seat is, in board px: the boards seat sofa members on it. */
export const SOFA_SEAT_Z = 15;

/** The bottom middle of a member's name tag, in board px: over their head, and on the sofa a little higher, as the boards place it. */
export function headTop(at: GridPoint, pose: Pose): GridPoint {
	if (pose === "sit" && onSofa(at)) {
		const [x, y] = iso(at, SOFA_SEAT_Z);
		return [x, y - 80];
	}
	const [x, y] = iso(at);
	return [x, y - (pose === "stand" ? STAND_HIP : 0) - HEAD_ABOVE_HIP - 13];
}

/** Where a member stands for a throw: a grid point and a pose. */
export interface Spot {
	at: GridPoint;
	pose: Pose;
}

const PLANE_THROW = art.moments.planeThrow;

/** Where a thrown plane starts, in board px: just under the thrower's tag, as the boards throw one. */
export function throwsFrom({ at, pose }: Spot): GridPoint {
	const [x, y] = headTop(at, pose);
	return [x + PLANE_THROW.from[0], y + PLANE_THROW.from[1]];
}

/** Where a plane lands on its catcher, in board px: on the head, or on someone on the sofa a little lower, as the boards aim one. */
export function landsOn({ at, pose }: Spot): GridPoint {
	if (pose === "sit" && onSofa(at)) {
		const [x, y] = iso(at, SOFA_SEAT_Z);
		return [x + PLANE_THROW.toSofa[0], y + PLANE_THROW.toSofa[1]];
	}
	const [x, y] = headTop(at, pose);
	return [x + PLANE_THROW.to[0], y + PLANE_THROW.to[1]];
}

type Throw = (typeof art.moments.planes)[number];

/** Every board's throw, shortest first: all of them agree on how the flight grows with the length. */
const FLIGHTS: readonly Throw[] = art.moments.planes;
/**
 * The throws whose arcs the floor follows: the boards it plays. The same
 * neighbours' throw lifts 95 px on Floor-Work and 70 on Studio-Busy, so the
 * arc can't follow every board; it follows these.
 */
const ARCS: readonly Throw[] = FLIGHTS.filter((plane) => plane.arc);

/** A plane's flight between two board points: its seconds in the air and how high its arc rises over the higher end. */
/** The top of an arc from a to b: halfway across, `lift` board px over the higher end. */
export function arcTop(a: GridPoint, b: GridPoint, lift: number): GridPoint {
	return [(a[0] + b[0]) / 2, Math.min(a[1], b[1]) - lift];
}

export function flight(start: GridPoint, end: GridPoint): { seconds: number; lift: number } {
	const distance = Math.hypot(end[0] - start[0], end[1] - start[1]);
	return { seconds: between(FLIGHTS, distance, "seconds"), lift: between(ARCS, distance, "lift") };
}

/** A throw's value at a length: the boards' own at their lengths, straight between them, the nearest past either end. */
function between(throws: readonly Throw[], distance: number, key: "seconds" | "lift"): number {
	const last = throws[throws.length - 1];
	if (distance <= throws[0].distance) return throws[0][key];
	if (distance >= last.distance) return last[key];
	const i = throws.findIndex((plane) => plane.distance >= distance);
	const [a, b] = [throws[i - 1], throws[i]];
	return b.distance === a.distance ? b[key] : a[key] + ((b[key] - a[key]) * (distance - a.distance)) / (b.distance - a.distance);
}
