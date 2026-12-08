// Fork addition (Crew). What the Studio floor plays between two moments:
// the last floor, the new one, and the room messages posted in between
// become a queue of scene actions. Everything but the paper planes comes
// from the two floors, so jobs and room messages read at different times
// can't lose a scene. Each action names its actors; a player
// starts an action once none of its actors is busy, so a member does one
// thing at a time. After each island action the player sets the foosball
// table from the islands then standing (foosballOut). A hidden window or
// reduced motion plays nothing: the floor simply shows the new moment.
import type { CrewJob, CrewRoomMessage } from "../../types/crew";
import { CORRIDOR, ISLAND_SLOTS, layoutFloor, onSofa, samePoint, type FloorLayout, type GridPoint } from "./floor-layout";
import type { FloorIsland, FloorModel, FloorPlace } from "./floor-model";
import { obstaclesFor, route, type Rect } from "./floor-paths";
import { BACK, KICKOFF_ROW2, kickoffTiming } from "./floor-player";

export type SceneAction =
	/**
	 * A Crew job ended with a PR: everyone at its island jumps, confetti over
	 * it before anyone leaves, and its row on the big screen reads Shipped.
	 * slot: where the island stands; seats: who sits where at it, the head
	 * first (none without a Captain), then each desk.
	 */
	| { kind: "shipped"; jobId: string; slot: number; seats: Array<string | undefined>; actors: string[] }
	/** An island goes once everyone at it has left (a shipped one after its confetti), and its row leaves the big screen. */
	| { kind: "islandGone"; jobId: string; slot: number; actors: string[] }
	/** A running job's island goes up with no kickoff (where one has just gone, after it), before its crew walks over. */
	| { kind: "islandUp"; jobId: string; slot: number; actors: string[] }
	/**
	 * The user said yes: the plan goes up on the room's screen row by row,
	 * then the room walks out one by one, whoever presents first, the table in
	 * seat order. slot: where the island goes up; rows: the plan's steps;
	 * table: who walks out from the table; presenter: who stands at the room's
	 * screen, if anyone; holder: who will hold the pen (work starts once they sit).
	 */
	| { kind: "kickoff"; jobId: string; slot: number; rows: number; table: string[]; presenter?: string; holder?: string; actors: string[] }
	/** A member walks to their new place along the route; with a wait, they stay put that many seconds first, to set off one after another as the boards stagger them. */
	| { kind: "walk"; memberId: string; path: GridPoint[]; to: FloorPlace; actors: string[]; wait?: number }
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
	/** The layout the floor shows now, so a member who stays in the lounge keeps their spot; without it the previous floor is laid out afresh. */
	shown?: FloorLayout;
	/** The next floor laid out from the shown one, when the caller already has it; without it the director lays it out. */
	layout?: FloorLayout;
	/** The project's jobs now, to tell a shipped job from a cancelled one. */
	jobs: readonly CrewJob[];
	/** Room messages posted since the previous floor, any job, oldest first: their @mentions fly as planes. */
	messages: readonly CrewRoomMessage[];
	/** The window is hidden or the user asked for reduced motion: nothing plays. */
	still: boolean;
}

export function direct({ previous, next, shown, layout, jobs, messages, still }: DirectorInput): SceneAction[] {
	if (!previous || still) return [];
	const was = shown ?? layoutFloor(previous);
	const before = pointsOf(was);
	const after = pointsOf(layout ?? layoutFloor(next, was));
	const obstacles = obstaclesFor(islandsOf(previous, next));
	const actions: SceneAction[] = [];
	const onFloor = new Set(next.people.map((person) => person.memberId));

	// The pen changed hands at an island: the last holder carries it over.
	for (const island of next.islands) {
		const giver = previous.islands.find((candidate) => candidate.jobId === island.jobId)?.pen;
		if (giver && island.pen && giver !== island.pen && onFloor.has(giver) && onFloor.has(island.pen)) {
			actions.push(penCarry(giver, island.pen, island.jobId, before, obstacles));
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

	// Islands that went, with the crew that was at them; a shipped one celebrates before anyone leaves.
	const gone = previous.islands.filter((island) => !stands(next, island)).map((island) => ({ ...island, actors: atIsland(previous, island.jobId) }));
	for (const island of gone) {
		if (jobs.find((job) => job.id === island.jobId)?.phase !== "done") continue;
		const seats = [island.head?.memberId, ...island.desks.map((desk) => desk.memberId)];
		actions.push({ kind: "shipped", jobId: island.jobId, slot: island.slot, seats, actors: island.actors });
	}

	// The room's job now has an island: it goes up at the yes, and the plan goes up on the room's screen.
	const room = previous.room;
	const kickedIsland = room ? next.islands.find((island) => island.jobId === room.jobId) : undefined;
	const kickedOff = kickedIsland?.jobId;
	// Whoever presents in the room walks out first, as on Floor-Kickoff. A plan approved at your desk has no
	// presenter: the plan goes up with no one at the screen and the Captain walks over from your desk, as on Edge-Kickoff-Row2.
	const captainId = kickedIsland?.head?.memberId;
	const presenter = room?.presenter;
	if (room && kickedIsland) {
		actions.push({ kind: "islandUp", jobId: kickedIsland.jobId, slot: kickedIsland.slot, actors: [] });
		const job = jobs.find((candidate) => candidate.id === kickedIsland.jobId);
		actions.push({
			kind: "kickoff",
			jobId: kickedIsland.jobId,
			slot: kickedIsland.slot,
			rows: job?.plan?.steps.length ?? 0,
			table: room.table,
			...(presenter ? { presenter } : {}),
			...(kickedIsland.pen ? { holder: kickedIsland.pen } : {}),
			actors: [...(presenter ? [presenter] : []), ...room.table],
		});
	}

	// Islands that came up without a kickoff wait for any island that stood in their place to go; their crews move after them.
	const up = next.islands.filter((island) => !stands(previous, island) && island.jobId !== kickedOff).map((island) => ({
		jobId: island.jobId,
		slot: island.slot,
		crew: atIsland(next, island.jobId),
		after: gone.filter((old) => ISLAND_SLOTS[old.slot].covers.some((place) => ISLAND_SLOTS[island.slot].covers.includes(place))).flatMap((old) => old.actors),
	}));
	const joining = new Set(up.flatMap((island) => island.crew));

	// Everyone whose place changed walks there, or arrives if no board walks that way:
	// no board walks into the lounge, and only the sofa has a way out of it.
	const places = new Map(previous.people.map((person) => [person.memberId, person.place]));
	const moves = new Map<string, Move>();
	for (const person of next.people) {
		const memberId = person.memberId;
		const start = before.get(memberId);
		const end = after.get(memberId);
		const place = places.get(memberId);
		const stays = start && end ? samePoint(start, end) : start === end;
		if (place && samePlace(place, person.place) && stays) continue;
		const walks = start && end && person.place.kind !== "lounge" && (place?.kind !== "lounge" || onSofa(start));
		const path = walks ? route(start, end, obstacles) : undefined;
		moves.set(memberId, path
			? { kind: "walk", memberId, path, to: person.place, actors: [memberId] }
			: { kind: "arrive", memberId, to: person.place, actors: [memberId] });
	}
	// A kickoff's room walks out one after another: whoever presents first (from the room's screen), then the table
	// in the island's seat order. A Captain still at your desk sets off a moment after the yes.
	if (kickedIsland) {
		const { outGap } = kickoffTiming(!!presenter);
		const seatOrder = [kickedIsland.head?.memberId, ...kickedIsland.desks.map((desk) => desk.memberId)];
		const table = [...(room?.table ?? [])].sort((a, b) => seatOrder.indexOf(a) - seatOrder.indexOf(b));
		const out = [...(presenter ? [presenter] : []), ...table].filter((memberId) => moves.get(memberId)?.kind === "walk");
		out.forEach((memberId, index) => {
			const move = moves.get(memberId);
			if (move?.kind === "walk" && index > 0) moves.set(memberId, { ...move, wait: index * outGap });
		});
		const captainMove = captainId ? moves.get(captainId) : undefined;
		if (captainId && captainMove?.kind === "walk" && !out.includes(captainId)) moves.set(captainId, { ...captainMove, wait: KICKOFF_ROW2.captainAfterYes });
	}
	// A shipped island's crew walk back to their other jobs one after another, in seat order, as on Edge-Back.
	for (const island of gone) {
		if (jobs.find((job) => job.id === island.jobId)?.phase !== "done") continue;
		const walkers = [...(island.head ? [island.head.memberId] : []), ...island.desks.map((desk) => desk.memberId)].filter((memberId) => island.actors.includes(memberId) && moves.get(memberId)?.kind === "walk");
		walkers.forEach((memberId, index) => {
			const move = moves.get(memberId);
			if (index > 0 && move?.kind === "walk") moves.set(memberId, { ...move, wait: index * BACK.gap });
		});
	}
	actions.push(...playOrder(moves, gone, up, joining, before, after));

	// A plan that just reached your desk: the bell, once the Captain is there.
	if (next.planJobId && next.planJobId !== previous.planJobId) {
		const carrier = next.people.find((person) => person.place.kind === "yourDesk")?.memberId;
		actions.push({ kind: "bell", jobId: next.planJobId, actors: carrier ? [carrier] : [] });
	}
	return actions;
}

export type Move = Extract<SceneAction, { kind: "walk" | "arrive" }>;
/** An island going, with the crew that was at it. */
export type GoneIsland = Pick<FloorIsland, "jobId" | "slot"> & { actors: string[] };
/** An island going up without a kickoff: the crew joining it, and those leaving islands that stood in its place. */
export type UpIsland = { jobId: string; slot: number; crew: string[]; after: string[] };

/**
 * The moves and the islands' changes in the order they play: one wait graph,
 * sorted once. Crew leaving an island that goes move before it goes, unless
 * they join a new island; islands go before any goes up; whoever joins a new
 * island moves once they are all up; a member taking the spot another leaves
 * waits for them, and the leaver joins their actors. Of the steps free to
 * play, the one added first plays first: the moves in the next floor's
 * order, then the islands going, then those going up. Where waits for spots
 * close a loop (two trading places, or one leaving a gone island for the
 * spot of someone joining a new one), the first member in the loop stops
 * waiting for their spot, members joining no new island before those
 * joining one.
 */
export function playOrder(
	moves: ReadonlyMap<string, Move>,
	gone: readonly GoneIsland[],
	up: readonly UpIsland[],
	joining: ReadonlySet<string>,
	before: ReadonlyMap<string, GridPoint>,
	after: ReadonlyMap<string, GridPoint>,
): SceneAction[] {
	const movers = [...moves.keys()];
	const index = new Map(movers.map((memberId, at) => [memberId, at]));
	const steps: Array<{ action: SceneAction; waits: Set<number> }> = movers.map((memberId) => ({ action: moves.get(memberId)!, waits: new Set() }));
	const add = (action: SceneAction, waits: Iterable<number>) => steps.push({ action, waits: new Set(waits) }) - 1;
	const goneSteps = gone.map((island) => add(
		{ kind: "islandGone", jobId: island.jobId, slot: island.slot, actors: island.actors },
		island.actors.flatMap((memberId) => (joining.has(memberId) ? [] : (index.get(memberId) ?? []))),
	));
	const upSteps = up.map((island) => add({ kind: "islandUp", jobId: island.jobId, slot: island.slot, actors: [...new Set([...island.crew, ...island.after])] }, goneSteps));
	for (const memberId of joining) {
		const at = index.get(memberId);
		if (at !== undefined) for (const step of upSteps) steps[at].waits.add(step);
	}
	// Who is leaving each spot.
	const leaving = new Map<string, string>();
	for (const memberId of movers) {
		const from = before.get(memberId);
		if (from && !leaving.has(spotKey(from))) leaving.set(spotKey(from), memberId);
	}
	const spotWaits = new Map<number, number>();
	movers.forEach((memberId, at) => {
		const end = after.get(memberId);
		const leaver = end && leaving.get(spotKey(end));
		if (!leaver || leaver === memberId) return;
		spotWaits.set(at, index.get(leaver)!);
		steps[at].waits.add(index.get(leaver)!);
	});

	/** Whether a step waits, directly or through others, for another. */
	const waitsOn = (from: number, to: number, seen = new Set<number>()): boolean => {
		if (from === to) return true;
		if (seen.has(from)) return false;
		seen.add(from);
		return [...steps[from].waits].some((on) => waitsOn(on, to, seen));
	};
	for (;;) {
		const looped = [...spotWaits].filter(([waiter, leaver]) => waitsOn(leaver, waiter)).map(([waiter]) => waiter);
		if (looped.length === 0) break;
		const first = looped.sort((a, b) => Number(joining.has(movers[a])) - Number(joining.has(movers[b])) || a - b)[0];
		steps[first].waits.delete(spotWaits.get(first)!);
		spotWaits.delete(first);
	}
	const played = new Set<number>();
	const order: SceneAction[] = [];
	while (played.size < steps.length) {
		const ready = steps.findIndex((step, at) => !played.has(at) && [...step.waits].every((on) => played.has(on)));
		played.add(ready);
		const leaver = spotWaits.get(ready);
		const { action } = steps[ready];
		order.push(leaver === undefined ? action : { ...action, actors: [movers[ready], movers[leaver]] });
	}
	return order;
}

/** A grid point as a map key: layout spots stand far apart and sit on a fine grid, so equal spots share one. */
function spotKey([x, y]: GridPoint): string {
	return `${Math.round(x * 10_000)},${Math.round(y * 10_000)}`;
}

function pointsOf(layout: FloorLayout): Map<string, GridPoint> {
	return new Map(layout.people.map((person) => [person.memberId, person.at]));
}

function stands(floor: FloorModel, island: FloorIsland): boolean {
	return floor.islands.some((other) => other.jobId === island.jobId && other.slot === island.slot);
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

/** The giver walks the corridor to just past the receiver's desk, as on the passing-the-pen board (and back the same way). */
function penCarry(from: string, to: string, jobId: string, points: Map<string, GridPoint>, obstacles: readonly Rect[]): SceneAction {
	const start = points.get(from);
	const receiver = points.get(to);
	const path = start && receiver ? route(start, [receiver[0] + 0.15, CORRIDOR], obstacles) : undefined;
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

/** Loaded rooms by job id, each oldest first; a room still loading is undefined. */
export type Rooms = ReadonlyMap<string, readonly CrewRoomMessage[] | undefined>;

/** A loaded room lacks a message its job reports. */
export function roomsBehind(jobs: readonly CrewJob[], rooms: Rooms): boolean {
	const latest = new Map(jobs.map((job) => [job.id, job.latestSequence]));
	return [...rooms].some(([jobId, room]) => !!room && (room.at(-1)?.sequence ?? 0) < (latest.get(jobId) ?? 0));
}

/**
 * The rooms' messages after the newest one read in each, oldest first. Only
 * what was posted since the floor came on screen counts: what came before it
 * never flies.
 */
export function unread(read: ReadonlyMap<string, number>, rooms: Rooms, since: string): CrewRoomMessage[] {
	return oldestFirst([...unreadByRoom(read, rooms, since).values()].flat());
}

/** The unread messages, as unread() gives them, each room's marked read in `read` under its job. */
export function takeUnread(read: Map<string, number>, rooms: Rooms, since: string): CrewRoomMessage[] {
	const byRoom = unreadByRoom(read, rooms, since);
	for (const [jobId, messages] of byRoom) if (messages.length > 0) read.set(jobId, Math.max(read.get(jobId) ?? 0, ...messages.map((message) => message.sequence)));
	return oldestFirst([...byRoom.values()].flat());
}

/** Each room's messages after the newest read there and since the floor came on screen, walked back from the newest: a room is oldest first. */
function unreadByRoom(read: ReadonlyMap<string, number>, rooms: Rooms, since: string): Map<string, CrewRoomMessage[]> {
	const byRoom = new Map<string, CrewRoomMessage[]>();
	for (const [jobId, room = []] of rooms) {
		const after = read.get(jobId) ?? 0;
		let first = room.length;
		while (first > 0 && room[first - 1].sequence > after) first--;
		byRoom.set(jobId, room.slice(first).filter((message) => message.createdAt >= since));
	}
	return byRoom;
}

function oldestFirst(messages: CrewRoomMessage[]): CrewRoomMessage[] {
	return messages.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
