// Fork addition (Crew). What the Studio floor plays between two moments:
// the last floor, the new one, and the room messages posted in between
// become a queue of scene actions. Everything but the paper planes comes
// from the two floors, so jobs and room messages read at different times
// can't lose a scene. Each action names its actors; a player
// starts an action once none of its actors is busy, so a member does one
// thing at a time. A hidden window or reduced motion plays nothing: the
// floor simply shows the new moment.
import type { CrewJob, CrewRoomMessage } from "../../types/crew";
import { CORRIDOR, layoutFloor, type GridPoint, type PlacedPerson } from "./floor-layout";
import type { FloorModel, FloorPlace } from "./floor-model";
import { obstaclesFor, route } from "./floor-paths";

export type SceneAction =
	/** A Crew job ended with a PR: confetti over its island before anyone leaves it, and its row on the big screen reads Shipped. */
	| { kind: "shipped"; jobId: string; actors: string[] }
	/** The shipped island goes once everyone at it has left, and its row leaves the big screen; the foosball table comes back if there's room again. */
	| { kind: "islandGone"; jobId: string; foosball: boolean; actors: string[] }
	/** The user said yes: the job's island goes up (the foosball table packs away if the floor is now full) and the plan goes up on the room's screen before the crew walks out. */
	| { kind: "kickoff"; jobId: string; foosball: boolean; actors: string[] }
	/** A member walks to their new place along the route. */
	| { kind: "walk"; memberId: string; path: GridPoint[]; to: FloorPlace; actors: string[] }
	/** A member is at their new place with no walk: no board walks between those places. */
	| { kind: "arrive"; memberId: string; to: FloorPlace; actors: string[] }
	/** An @mention flies as a paper plane from the author to wherever the member named is; the member waits for it to land. */
	| { kind: "plane"; from: string; to: string; jobId: string; actors: string[] }
	/** The pen changed hands: the giver carries it over and walks back; without a route, the pen just moves. */
	| { kind: "pen"; from: string; to: string; jobId: string; path?: GridPoint[]; actors: string[] }
	/** A plan reached your desk: the Captain rings the bell. */
	| { kind: "bell"; jobId: string; actors: string[] };

/** Planes in the air at once; a busy room sends only its newest. */
export const MAX_PLANES = 3;

export interface DirectorInput {
	previous?: FloorModel;
	next: FloorModel;
	/** The project's jobs now, to tell a shipped job from a cancelled one. */
	jobs: readonly CrewJob[];
	/** Room messages posted since the previous floor, any job, oldest first: their @mentions fly as planes. */
	messages: readonly CrewRoomMessage[];
	/** The window is hidden or the user asked for reduced motion: nothing plays. */
	still: boolean;
}

export function direct({ previous, next, jobs, messages, still }: DirectorInput): SceneAction[] {
	if (!previous || still) return [];
	const before = pointsOf(previous);
	const after = pointsOf(next);
	const obstacles = obstaclesFor(islandsOf(previous, next));
	const actions: SceneAction[] = [];
	const onFloor = new Set(next.people.map((person) => person.memberId));

	// The pen changed hands at an island: the last holder carries it over.
	for (const island of next.islands) {
		const was = previous.islands.find((candidate) => candidate.jobId === island.jobId)?.pen;
		if (was && island.pen && was !== island.pen && onFloor.has(was) && onFloor.has(island.pen)) {
			actions.push(penCarry(was, island.pen, island.jobId, before, obstacles));
		}
	}

	// Planes, in the order their messages were posted.
	const planes: Array<Extract<SceneAction, { kind: "plane" }>> = [];
	for (const message of messages) {
		if (message.author.kind !== "member" || message.kind !== "post") continue;
		const author = message.author.memberId;
		for (const to of message.mentions) {
			if (to === author || !onFloor.has(author) || !onFloor.has(to)) continue;
			const repeat = planes.findIndex((plane) => plane.from === author && plane.to === to);
			if (repeat >= 0) planes.splice(repeat, 1);
			planes.push({ kind: "plane", from: author, to, jobId: message.jobId, actors: [author, to] });
		}
	}
	actions.push(...planes.slice(-MAX_PLANES));

	// Islands that emptied because their job shipped celebrate before anyone leaves.
	const nextIslands = new Set(next.islands.map((island) => island.jobId));
	const shipped = previous.islands.filter((island) => !nextIslands.has(island.jobId) && jobs.find((job) => job.id === island.jobId)?.phase === "done");
	for (const island of shipped) actions.push({ kind: "shipped", jobId: island.jobId, actors: atIsland(previous, island.jobId) });

	// The room's job now has an island: the island and the plan go up, then the room walks out.
	const room = previous.room;
	if (room && nextIslands.has(room.jobId)) {
		actions.push({ kind: "kickoff", jobId: room.jobId, foosball: next.foosball, actors: [...(room.presenter ? [room.presenter] : []), ...room.table] });
	}

	// Everyone whose place changed walks there, or arrives if no board walks that way:
	// no board walks into the lounge, and only the sofa's walk out of it (called last).
	for (const person of next.people) {
		const from = before.get(person.memberId);
		const to = after.get(person.memberId);
		const was = previous.people.find((candidate) => candidate.memberId === person.memberId)?.place;
		const stays = from?.at[0] === to?.at[0] && from?.at[1] === to?.at[1];
		if (was && samePlace(was, person.place) && stays) continue;
		const walks = from && to && person.place.kind !== "lounge" && (was?.kind !== "lounge" || from.pose === "sit");
		const path = walks ? route(from.at, to.at, obstacles) : undefined;
		actions.push(path
			? { kind: "walk", memberId: person.memberId, path, to: person.place, actors: [person.memberId] }
			: { kind: "arrive", memberId: person.memberId, to: person.place, actors: [person.memberId] });
	}

	// A shipped island goes once its crew has walked away.
	for (const island of shipped) actions.push({ kind: "islandGone", jobId: island.jobId, foosball: next.foosball, actors: atIsland(previous, island.jobId) });

	// A plan that just reached your desk: the bell, once the Captain is there.
	if (next.planJobId && next.planJobId !== previous.planJobId) {
		const carrier = next.people.find((person) => person.place.kind === "yourDesk")?.memberId;
		actions.push({ kind: "bell", jobId: next.planJobId, actors: carrier ? [carrier] : [] });
	}
	return actions;
}

function pointsOf(floor: FloorModel): Map<string, PlacedPerson> {
	return new Map(layoutFloor(floor).people.map((person) => [person.memberId, person]));
}

/** The islands standing during the change: the ones leaving are still there while people walk away. */
function islandsOf(previous: FloorModel, next: FloorModel): Array<{ slot: number; desks: number }> {
	const bySlot = new Map<number, number>();
	for (const island of [...previous.islands, ...next.islands]) bySlot.set(island.slot, Math.max(bySlot.get(island.slot) ?? 0, island.desks.length));
	return [...bySlot].map(([slot, desks]) => ({ slot, desks }));
}

function atIsland(floor: FloorModel, jobId: string): string[] {
	return floor.people.filter((person) => person.place.kind === "island" && person.place.jobId === jobId).map((person) => person.memberId);
}

/** The giver walks the corridor to just past the receiver's desk, as on the passing-the-pen board, and back. */
function penCarry(from: string, to: string, jobId: string, points: Map<string, PlacedPerson>, obstacles: ReturnType<typeof obstaclesFor>): SceneAction {
	const start = points.get(from)?.at;
	const receiver = points.get(to)?.at;
	const there = start && receiver ? route(start, [receiver[0] + 0.15, CORRIDOR], obstacles) : undefined;
	const path = there && [...there, ...there.slice(0, -1).reverse()];
	return { kind: "pen", from, to, jobId, path, actors: [from] };
}

function samePlace(a: FloorPlace, b: FloorPlace): boolean {
	switch (a.kind) {
		case "island":
			return b.kind === "island" && a.jobId === b.jobId && a.slot === b.slot && a.desk === b.desk;
		case "room":
			return b.kind === "room" && a.jobId === b.jobId && a.at === b.at;
		case "yourDesk":
			return b.kind === "yourDesk" && a.jobId === b.jobId;
		case "lounge":
			return b.kind === "lounge" && a.jobId === b.jobId;
	}
}
