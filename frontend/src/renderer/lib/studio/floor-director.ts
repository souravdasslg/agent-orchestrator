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
import { CORRIDOR, ISLAND_SLOTS, layoutFloor, onSofa, ROOM, samePoint, type FloorLayout, type GridPoint } from "./floor-layout";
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
	 * table: who walks out from the table; holder: who will hold the pen (work
	 * starts once they sit).
	 */
	| { kind: "kickoff"; jobId: string; slot: number; rows: number; table: string[]; holder?: string; actors: string[] }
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
	/** The project's jobs now, to tell a shipped job from a cancelled one. */
	jobs: readonly CrewJob[];
	/** Room messages posted since the previous floor, any job, oldest first: their @mentions fly as planes. */
	messages: readonly CrewRoomMessage[];
	/** The window is hidden or the user asked for reduced motion: nothing plays. */
	still: boolean;
}

export function direct({ previous, next, shown, jobs, messages, still }: DirectorInput): SceneAction[] {
	if (!previous || still) return [];
	const was = shown ?? layoutFloor(previous);
	const before = pointsOf(was);
	const after = pointsOf(layoutFloor(next, was));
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
	// In the first row, as on Floor-Kickoff, the Captain files in from your desk to present the plan before anyone
	// walks out; further back, as on Edge-Kickoff-Row2, it walks over from your desk a moment after the yes.
	const captainId = kickedIsland?.head?.memberId;
	const captainFrom = captainId ? before.get(captainId) : undefined;
	const filesIn = !!kickedIsland && kickedIsland.slot === 0 && !!captainId && !room?.presenter
		&& previous.people.some((person) => person.memberId === captainId && person.place.kind === "yourDesk");
	const presentAt: GridPoint = [ROOM.present[0], ROOM.present[1]];
	// In along Your Yes's route, backwards (the route out of the room, as that board walks it).
	const fileIn = filesIn && captainFrom ? route(presentAt, captainFrom, obstacles)?.reverse() : undefined;
	const presenter = fileIn ? captainId : room?.presenter;
	if (room && kickedIsland) {
		actions.push({ kind: "islandUp", jobId: kickedIsland.jobId, slot: kickedIsland.slot, actors: [] });
		if (fileIn && captainId) actions.push({ kind: "walk", memberId: captainId, path: fileIn, to: { kind: "room", jobId: room.jobId, at: "screen" }, actors: [captainId] });
		const job = jobs.find((candidate) => candidate.id === kickedIsland.jobId);
		actions.push({
			kind: "kickoff",
			jobId: kickedIsland.jobId,
			slot: kickedIsland.slot,
			rows: job?.plan?.steps.length ?? 0,
			table: room.table,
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
	const moves = new Map<string, Move>();
	for (const person of next.people) {
		const memberId = person.memberId;
		const start = before.get(memberId);
		const end = after.get(memberId);
		const place = previous.people.find((candidate) => candidate.memberId === memberId)?.place;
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
		const { outGap } = kickoffTiming(kickedIsland.slot);
		const seatOrder = [kickedIsland.head?.memberId, ...kickedIsland.desks.map((desk) => desk.memberId)];
		const table = [...(room?.table ?? [])].sort((a, b) => seatOrder.indexOf(a) - seatOrder.indexOf(b));
		const out = [...(presenter ? [presenter] : []), ...table].filter((memberId) => moves.get(memberId)?.kind === "walk");
		out.forEach((memberId, index) => {
			const move = moves.get(memberId);
			const end = after.get(memberId);
			if (move?.kind !== "walk") return;
			const path = memberId === presenter && fileIn && end ? (route(presentAt, end, obstacles) ?? move.path) : move.path;
			moves.set(memberId, { ...move, path, ...(index > 0 ? { wait: index * outGap } : {}) });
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
	// A member taking the spot another is leaving waits for them to go, and plays right after them;
	// not someone leaving an island that goes, which can't wait past the island going for a member who joins one.
	const goneCrew = new Set(gone.flatMap((island) => island.actors));
	const waitsFor = new Map<string, string>();
	for (const memberId of moves.keys()) {
		const end = after.get(memberId);
		const leaver = [...moves.keys()].find((other) => {
			const from = before.get(other);
			return other !== memberId && from && end && samePoint(from, end);
		});
		if (leaver && !(goneCrew.has(memberId) && !joining.has(memberId) && joining.has(leaver))) waitsFor.set(memberId, leaver);
	}
	const played = new Set<string>();
	let islandsPlayed = false;
	const due = (memberId: string) => !played.has(memberId) && (!waitsFor.has(memberId) || played.has(waitsFor.get(memberId)!));
	const play = (memberId: string) => {
		const leaver = waitsFor.get(memberId);
		const action = moves.get(memberId)!;
		actions.push(leaver && played.has(leaver) ? { ...action, actors: [memberId, leaver] } : action);
		played.add(memberId);
		for (const [waiter, on] of waitsFor) if (on === memberId && due(waiter) && (islandsPlayed || !joining.has(waiter))) play(waiter);
	};
	for (const memberId of moves.keys()) if (!joining.has(memberId) && due(memberId)) play(memberId);
	for (const island of gone) actions.push({ kind: "islandGone", jobId: island.jobId, slot: island.slot, actors: island.actors });
	for (const island of up) actions.push({ kind: "islandUp", jobId: island.jobId, slot: island.slot, actors: [...new Set([...island.crew, ...island.after])] });
	islandsPlayed = true;
	for (const memberId of moves.keys()) if (joining.has(memberId) && due(memberId)) play(memberId);
	// Two trading places can't wait for each other: the first just goes.
	for (const memberId of moves.keys()) if (!played.has(memberId)) play(memberId);

	// A plan that just reached your desk: the bell, once the Captain is there.
	if (next.planJobId && next.planJobId !== previous.planJobId) {
		const carrier = next.people.find((person) => person.place.kind === "yourDesk")?.memberId;
		actions.push({ kind: "bell", jobId: next.planJobId, actors: carrier ? [carrier] : [] });
	}
	return actions;
}

type Move = Extract<SceneAction, { kind: "walk" | "arrive" }>;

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

/** A loaded room lacks a message its job reports. */
export function roomsBehind(jobs: readonly CrewJob[], roomJobs: readonly string[], rooms: ReadonlyArray<readonly CrewRoomMessage[] | undefined>): boolean {
	return roomJobs.some((jobId, index) => {
		const room = rooms[index];
		return !!room && (room.at(-1)?.sequence ?? 0) < (jobs.find((job) => job.id === jobId)?.latestSequence ?? 0);
	});
}

/**
 * The rooms' messages after the newest one read in each, oldest first. Only
 * what was posted since the floor came on screen counts: what came before it
 * never flies.
 */
export function unread(read: ReadonlyMap<string, number>, jobIds: readonly string[], rooms: ReadonlyArray<readonly CrewRoomMessage[] | undefined>, since: string): CrewRoomMessage[] {
	return jobIds
		.flatMap((jobId, index) => (rooms[index] ?? []).filter((message) => message.sequence > (read.get(jobId) ?? 0) && message.createdAt >= since))
		.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
