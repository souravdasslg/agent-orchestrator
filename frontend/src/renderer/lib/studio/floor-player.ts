// Fork addition (Crew). Plays the director's queue over time: when each
// moment starts and ends, and where everyone is at any time while the floor
// moves from the floor before to the floor after. One action per member at a
// time: an action starts once every member in it is done with their last.
// Walks keep the boards' even pace; the other moments have simple first
// timings, to be matched to the boards.
import type { SceneAction } from "./floor-director";
import { distance, type FloorLayout, type GridPoint, type Pose } from "./floor-layout";

/** Seconds to cross one grid cell: the boards' walking pace. */
export const STEP_S = 0.5;
/** One step's bounce while walking: its length in seconds and its height in board px. */
export const BOB = { seconds: 0.4, px: 3 };
/** How long the moments without a walk take, in seconds. */
export const MOMENT_S = { shipped: 2.4, islandGone: 0.6, islandUp: 0.6, kickoff: 1.2, arrive: 0, plane: 1.2, pen: 0.6, bell: 1.5 } as const;

export interface Timed {
	action: SceneAction;
	start: number;
	end: number;
}

export interface Playback {
	timeline: Timed[];
	before: FloorLayout;
	after: FloorLayout;
	/** When the last moment ends. */
	length: number;
}

export interface MomentPerson {
	memberId: string;
	at: GridPoint;
	pose: Pose;
	/** Board px up: a walker's step. */
	lift: number;
	walking: boolean;
}

/** The floor at one time. */
export interface Moment {
	people: Map<string, MomentPerson>;
	/** Islands of the floor before that have gone. */
	gone: Set<string>;
	/** Islands of the floor after that are up. */
	up: Set<string>;
	/** The job whose plan is up on the room's screen from the user's yes until its crew is out of the room. */
	kickoff?: string;
	/** Paper planes in the air: how far along each is, 0 to 1. */
	planes: { from: string; to: string; progress: number }[];
	/** Jobs whose confetti is in the air. */
	shipped: Set<string>;
	/** The bell at your desk rings. */
	bell: boolean;
}

export function play(actions: readonly SceneAction[], before: FloorLayout, after: FloorLayout): Playback {
	const free = new Map<string, number>();
	const timeline = actions.map((action) => {
		const start = Math.max(0, ...action.actors.map((memberId) => free.get(memberId) ?? 0));
		const end = start + duration(action);
		for (const memberId of action.actors) free.set(memberId, end);
		return { action, start, end };
	});
	return { timeline, before, after, length: Math.max(0, ...timeline.map((timed) => timed.end)) };
}

/** The floor at time t, in seconds from the start of the playback. */
export function momentAt({ timeline, before, after }: Playback, t: number): Moment {
	const was = new Map(before.people.map((person) => [person.memberId, person]));
	const people = new Map<string, MomentPerson>();
	for (const person of after.people) people.set(person.memberId, { ...person, lift: 0, walking: false });
	const moment: Moment = { people, gone: new Set(), up: new Set(), planes: [], shipped: new Set(), bell: false };
	// Members who move are where the floor before had them until their move starts.
	for (const { action, start } of timeline) {
		if ((action.kind === "walk" || action.kind === "arrive") && t < start) {
			const from = was.get(action.memberId);
			if (from) people.set(action.memberId, { ...from, lift: 0, walking: false });
		}
	}
	for (const { action, start, end } of timeline) {
		const started = t >= start;
		const running = started && t < end;
		switch (action.kind) {
			case "walk":
				if (running) people.set(action.memberId, walker(action.memberId, action.path, t - start));
				break;
			case "pen":
				if (running && action.path) {
					// There along the route and back the same way.
					const half = (end - start) / 2;
					const back = t - start > half;
					const path = back ? [...action.path].reverse() : action.path;
					people.set(action.from, walker(action.from, path, back ? t - start - half : t - start));
				}
				break;
			case "islandGone":
				if (t >= end) moment.gone.add(action.jobId);
				break;
			case "kickoff":
				if (started && !roomLeft(timeline, action.actors, t)) moment.kickoff = action.jobId;
				if (started) moment.up.add(action.jobId);
				break;
			case "islandUp":
				if (started) moment.up.add(action.jobId);
				break;
			case "plane":
				if (running) moment.planes.push({ from: action.from, to: action.to, progress: (t - start) / (end - start) });
				break;
			case "shipped":
				if (running) moment.shipped.add(action.jobId);
				break;
			case "bell":
				if (running) moment.bell = true;
				break;
			case "arrive":
				break;
		}
	}
	return moment;
}

/** Whether everyone of a kickoff has walked out of the room. */
function roomLeft(timeline: readonly Timed[], crew: readonly string[], t: number): boolean {
	return timeline.every(({ action, end }) => action.kind !== "walk" || !crew.includes(action.memberId) || t >= end);
}

function duration(action: SceneAction): number {
	switch (action.kind) {
		case "walk":
			return length(action.path) * STEP_S;
		case "pen":
			return action.path ? 2 * length(action.path) * STEP_S : MOMENT_S.pen;
		default:
			return MOMENT_S[action.kind];
	}
}

function length(path: readonly GridPoint[]): number {
	let total = 0;
	for (let i = 1; i < path.length; i++) total += distance(path[i - 1], path[i]);
	return total;
}

/** A member s seconds along a route at the walking pace, standing, with their step's bounce. */
function walker(memberId: string, path: readonly GridPoint[], s: number): MomentPerson {
	const phase = (s % BOB.seconds) / BOB.seconds;
	return { memberId, at: along(path, s / STEP_S), pose: "stand", lift: BOB.px * Math.sin(Math.PI * phase), walking: true };
}

/** The point a distance along a route. */
export function along(path: readonly GridPoint[], cells: number): GridPoint {
	let left = cells;
	for (let i = 1; i < path.length; i++) {
		const step = distance(path[i - 1], path[i]);
		if (left <= step) {
			const f = step === 0 ? 0 : left / step;
			return [path[i - 1][0] + (path[i][0] - path[i - 1][0]) * f, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * f];
		}
		left -= step;
	}
	return path[path.length - 1];
}
