// Fork addition (Crew). Plays the director's queue over time: when each
// moment starts and ends, and where everyone is at any time while the floor
// moves from the floor before to the floor after. One action per member at a
// time: an action starts once every member in it is done with their last.
// Walks keep the boards' even pace; every other moment takes the timings of
// the board that plays it (floor-art.json's moments).
import art from "./floor-art.json";
import type { SceneAction } from "./floor-director";
import { clamp01 } from "./floor-keyframes";
import { distance, type FloorLayout, type GridPoint, isFirstRow, type Pose, samePoint } from "./floor-layout";
import { flight, landsOn, type Spot, throwsFrom } from "./floor-throws";

/** Seconds to cross one grid cell: the boards' walking pace. */
export const STEP_S = 0.5;
/** One step's bounce while walking: its length in seconds and its height in board px. */
export const BOB = { seconds: 0.4, px: 3 };
/**
 * Edge-Back, in seconds: the hold from the ship until the crew leaves, the
 * stagger between those walking back (in seat order), and the island's wait
 * once the last one sits and its fade.
 */
export const BACK = art.moments.back;
/**
 * Edge-Kickoff-Row2, in seconds from the yes: the island's wait and fade in,
 * the plan's rows on the room's screen, the Captain setting off from your
 * desk, the room walking out, work starting once the pen's holder sits.
 */
export const KICKOFF_ROW2 = art.moments.kickoffRow2;
/** Floor-Kickoff, in seconds: the plan's rows going up once the last of the crew is in the room, the walk out, work starting once the pen's holder sits. */
export const KICKOFF = art.moments.kickoff;

/**
 * A kickoff's timings, in seconds: Floor-Kickoff's when someone presents at
 * the room's screen, Edge-Kickoff-Row2's when the plan was approved at your
 * desk with no one there.
 */
export function kickoffTiming(presented: boolean) {
	return presented ? KICKOFF : KICKOFF_ROW2;
}

/** How long a kickoff holds the room before the first one walks out: the plan's rows going up, then a moment. */
function kickoffSeconds(presented: boolean, rows: number): number {
	const { rowsAfter, rowGap, outAfterRows } = kickoffTiming(presented);
	return rowsAfter + Math.max(0, rows - 1) * rowGap + outAfterRows;
}

/**
 * How long the moments without a walk take, in seconds. Shipped is the hold
 * before the crew leaves; an island going waits a moment once its last one
 * has left, then fades (both Edge-Back); one going up waits a moment, then
 * fades in (Edge-Kickoff-Row2); the bell is Your Yes's two rings.
 */
export const MOMENT_S = {
	shipped: BACK.hold,
	islandGone: BACK.goneAfterLast + BACK.goneFade,
	islandUp: KICKOFF_ROW2.islandAfterYes + KICKOFF_ROW2.islandFade,
	arrive: 0,
	bell: art.yes.seconds,
} as const;
/**
 * Floor-Shipped, in seconds from the ship: everyone at the island jumps
 * twice (the head first, each desk's peaks a stagger after the one before),
 * and the big screen's row turns to Shipped a moment later.
 */
export const SHIPPED = art.moments.shipped;

/** A shipped island's tag state: green tick ("ready") or muted tick ("done"). */
export type ShipTag = "done" | "ready";

/** Per-row rules for an island slot: first row (Floor-Shipped, pendant pool, standing quiet desks) vs back rows (Edge-Back, fading islands). */
const ROWS = {
	first: {
		confetti: art.moments.confettiFirstRow,
		screenAfterShip: SHIPPED.screenAfterShip,
		shipTags: { head: SHIPPED.tags.head as ShipTag, desks: SHIPPED.tags.desks as ShipTag },
		fades: false,
		pool: true,
		quiet: true,
	},
	back: {
		confetti: art.moments.confetti,
		screenAfterShip: BACK.screenAfterShip,
		shipTags: { head: BACK.doneTags as ShipTag, desks: BACK.doneTags as ShipTag },
		fades: true,
		pool: false,
		quiet: false,
	},
} as const;

/** The row rules for an island in this slot. */
export function rowOf(slot: number) {
	return isFirstRow(slot) ? ROWS.first : ROWS.back;
}
/** Pass the Pen's timings, in seconds: the lift into the hand, the hold at the receiver, the set-down, the wait before walking back. */
export const PEN = art.moments.pen;
/**
 * Pass the Pen's task wall and big screen, in seconds: how long a sticky
 * slides, when the one going to done and the one going anywhere else set off
 * (from the pen's landing), and how long the screen takes to step on.
 */
export const PEN_WALL = art.moments.penWall;

export interface Timed {
	action: SceneAction;
	start: number;
	/** When its members are free for their next action. */
	end: number;
	/** When it stops showing: later than `end` for a ship's confetti, which goes on falling while the crew leaves, and a kickoff's plan, which stays up until the room has cleared and work has started. */
	shows: number;
	/** For a kickoff: when the room's screen clears (a moment after the last walker sits). */
	clears?: number;
	/** For a kickoff: when work starts on the island (a while after the pen's holder sits). */
	works?: number;
	/** For a ship: when each leaving member sits (or the hold ends if they don't walk), until which their shipped tag stays. */
	doneUntil?: Map<string, number>;
}

export interface Playback {
	timeline: Timed[];
	before: FloorLayout;
	after: FloorLayout;
	/** When the last moment ends. */
	length: number;
	/** Everyone where the floor before has them, standing still. */
	was: ReadonlyMap<string, MomentPerson>;
	/** Everyone where the floor after has them, standing still. */
	settled: ReadonlyMap<string, MomentPerson>;
	/** Each member's walks and arrivals, in order. */
	moves: ReadonlyMap<string, Timed[]>;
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
	/** Islands fading in as they go up or out as they go, by job: how much they show, 0 to 1. */
	fade: Map<string, number>;
	/** The job whose plan is up on the room's screen from the user's yes until a moment after its crew has sat down. */
	kickoff?: string;
	/** How much each row of that plan shows, 0 to 1, as the rows go up one by one. */
	rows?: number[];
	/** For a kicked-off job whose stickies are still fading in on the task wall, how much each sticky shows (0 to 1) by row index. */
	stickies: Map<string, number[]>;
	/** For each kicked-off job, seconds since work started: negative while waiting (no pen, no typing, steps to do, holder's sticky in to do), then 0..2*stickySlide while the holder's sticky slides to doing and the gap closes. */
	work: Map<string, number>;
	/** Members walking out of a kickoff's room to their desks: their tags hide until they sit. */
	untagged: Set<string>;
	/** Paper planes in the air: how far along each is, 0 to 1. */
	planes: { from: string; to: string; progress: number }[];
	/** Jobs whose confetti is in the air, with the seconds since they shipped. */
	shipped: Map<string, number>;
	/** Shipped jobs whose island is still up, with the seconds since they shipped: their row on the big screen reads Shipped. */
	shipping: Map<string, number>;
	/** Members at or walking back from a shipped island: their tag state (ready/done on first row, done on back rows) until they sit. */
	doneTags: Map<string, ShipTag>;
	/**
	 * Members jumping at a shipped island, from the ship until they set off:
	 * when it shipped (seconds into the playback) and their place in the
	 * island's seat order (the head 0, each desk one more), which staggers it.
	 */
	jumps: Map<string, { at: number; order: number }>;
	/** Seconds since the Captain reached your desk with a plan, until the bell has rung; below 0 while they are on their way. */
	bell?: number;
	/** Where a pen being passed on is, by job. Without an entry it is on the holder's desk. */
	pens: Map<string, PenAt>;
	/**
	 * While a pen is passed on, by job: seconds since it landed on the
	 * receiver's desk, negative before. The task wall and the big screen move
	 * on around the landing, as Pass the Pen moves them.
	 */
	handover: Map<string, number>;
}

/**
 * A pen being passed on: still on the giver's desk, or with the giver, `up`
 * of the way (0 to 1) from their desk into their hand and `down` of the way
 * from their hand onto the receiver's desk.
 */
export type PenAt = { desk: string } | { carrier: string; to: string; up: number; down: number };

export function play(actions: readonly SceneAction[], before: FloorLayout, after: FloorLayout): Playback {
	const free = new Map<string, number>();
	// Where each member stands once their actions so far are done: a plane's flight depends on where its two stand.
	const spots = new Map<string, Spot>(before.people.map(({ memberId, at, pose }) => [memberId, { at, pose }]));
	const finals = new Map<string, Spot>(after.people.map(({ memberId, at, pose }) => [memberId, { at, pose }]));
	const timeline: Timed[] = actions.map((action) => {
		const start = Math.max(0, ...action.actors.map((memberId) => free.get(memberId) ?? 0)) + (action.kind === "walk" ? (action.wait ?? 0) : 0);
		const end = start + duration(action, spots);
		for (const memberId of action.actors) free.set(memberId, end);
		if (action.kind === "walk") spots.set(action.memberId, endOf(action.path, finals.get(action.memberId)));
		if (action.kind === "arrive") {
			const spot = finals.get(action.memberId);
			if (spot) spots.set(action.memberId, spot);
		}
		return { action, start, end, shows: end };
	});
	// What outlasts its members needs the whole timeline: the walks a kickoff starts come after it.
	for (const timed of timeline) {
		const { action, start, end } = timed;
		if (action.kind === "shipped") {
			timed.shows = Math.max(end, start + rowOf(action.slot).confetti.seconds);
			timed.doneUntil = new Map(action.actors.map((memberId) => {
				const walks = timeline.filter((other) => other.action.kind === "walk" && other.action.memberId === memberId && other.start >= end);
				return [memberId, Math.max(end, ...walks.map((walk) => walk.end))];
			}));
		}
		if (action.kind === "kickoff") {
			timed.works = workStarts(timeline, action, end);
			timed.clears = roomClears(timeline, action, end);
			timed.shows = Math.max(end, timed.works + 2 * KICKOFF.stickySlide, timed.clears);
		}
	}
	const moves = new Map<string, Timed[]>();
	for (const timed of timeline) if (timed.action.kind === "walk" || timed.action.kind === "arrive") moves.set(timed.action.memberId, [...(moves.get(timed.action.memberId) ?? []), timed]);
	return { timeline, before, after, length: Math.max(0, ...timeline.map(({ shows }) => shows)), was: standingStill(before), settled: standingStill(after), moves };
}

/** A placed member standing (or sitting) still: no step, no walk. */
export function atRest(person: FloorLayout["people"][number]): MomentPerson {
	return { ...person, lift: 0, walking: false };
}

function standingStill(layout: FloorLayout): Map<string, MomentPerson> {
	return new Map(layout.people.map((person) => [person.memberId, atRest(person)]));
}

/** The floor at time t, in seconds from the start of the playback. */
export function momentAt({ timeline, was, settled, moves }: Playback, t: number): Moment {
	const people = new Map(settled);
	const moment: Moment = { people, gone: new Set(), up: new Set(), fade: new Map(), planes: [], shipped: new Map(), shipping: new Map(), doneTags: new Map(), jumps: new Map(), pens: new Map(), handover: new Map(), stickies: new Map(), work: new Map(), untagged: new Set() };
	// Members who move are where the floor before had them until their first move starts, and between two moves
	// where the first one left them.
	for (const [memberId, list] of moves) {
		const begun = list.filter(({ start }) => t >= start);
		const last = begun[begun.length - 1];
		if (!last) {
			const from = was.get(memberId);
			if (from) people.set(memberId, from);
		} else if (last !== list[list.length - 1] && t >= last.end && last.action.kind === "walk") {
			people.set(memberId, atRest({ memberId, at: last.action.path[last.action.path.length - 1], pose: "stand" }));
		}
	}
	for (const { action, start, end, shows, clears, works, doneUntil } of timeline) {
		const started = t >= start;
		const running = started && t < end;
		switch (action.kind) {
			case "walk":
				if (running) people.set(action.memberId, walker(action.memberId, action.path, t - start));
				break;
			case "pen": {
				// As Pass the Pen plays it: lifted into the giver's hand as they set out (a moment before they leave their
				// seat), carried there, held a moment, set down on the receiver's desk; a short wait, and the giver walks
				// back the same way.
				const { lead, walk, lowering, landed, back } = penTimes(action);
				// Seconds since the giver set out (below 0 while the pen leaves the desk before them).
				const s = t - start - lead;
				if (!started) moment.pens.set(action.jobId, { desk: action.from });
				else if (s < landed) {
					const up = action.path ? clamp01((s + lead) / PEN.pickup) : 1;
					moment.pens.set(action.jobId, { carrier: action.from, to: action.to, up, down: clamp01((s - lowering) / PEN.setDown) });
				}
				if (t < end) moment.handover.set(action.jobId, s - landed);
				if (running && action.path) {
					if (s > back) people.set(action.from, walker(action.from, reversed(action.path), s - back));
					else if (s >= 0 && s < walk) people.set(action.from, walker(action.from, action.path, s));
					// Still: in their seat before setting out, at the receiver until walking back.
					else people.set(action.from, { ...walker(action.from, action.path, Math.max(0, Math.min(s, walk))), lift: 0 });
				}
				break;
			}
			case "islandGone":
				// The first row's desks stand on a quiet floor too, as the boards draw them: no fade there.
				if (t >= end) moment.gone.add(action.jobId);
				else if (t >= end - BACK.goneFade && rowOf(action.slot).fades) moment.fade.set(action.jobId, (end - t) / BACK.goneFade);
				break;
			case "kickoff": {
				const { rowsAfter, rowGap, rowFade } = kickoffTiming(!!action.presenter);
				if (started && t < (clears ?? end)) {
					moment.kickoff = action.jobId;
					moment.rows = Array.from({ length: action.rows }, (_, row) => clamp01((t - start - rowsAfter - row * rowGap) / rowFade));
				}
				if (action.rows > 0 && t < (clears ?? end)) {
					const fade = action.presenter ? KICKOFF.stickyFade : rowFade;
					const opacities = Array.from({ length: action.rows }, (_, row) => clamp01((t - start - rowsAfter - KICKOFF.stickyAfterRow - row * rowGap) / fade));
					if (opacities.some((value) => value < 1)) moment.stickies.set(action.jobId, opacities);
				}
				const workAt = works ?? end;
				if (t < workAt + 2 * KICKOFF.stickySlide) moment.work.set(action.jobId, t - workAt);
				for (const timed of timeline) {
					const walk = timed.action;
					if (walk.kind === "walk" && t >= timed.start && t < timed.end && timed.start >= end && action.table.includes(walk.memberId)) {
						moment.untagged.add(walk.memberId);
					}
				}
				break;
			}
			case "islandUp":
				if (started) moment.up.add(action.jobId);
				if (running && rowOf(action.slot).fades) moment.fade.set(action.jobId, clamp01((t - start - KICKOFF_ROW2.islandAfterYes) / KICKOFF_ROW2.islandFade));
				break;
			case "plane":
				if (running) moment.planes.push({ from: action.from, to: action.to, progress: (t - start) / (end - start) });
				break;
			case "shipped":
				if (started) {
					if (t < shows) moment.shipped.set(action.jobId, t - start);
					if (running) action.seats.forEach((memberId, order) => memberId && moment.jumps.set(memberId, { at: start, order }));
					moment.shipping.set(action.jobId, t - start);
					const tags = rowOf(action.slot).shipTags;
					action.seats.forEach((memberId, order) => {
						if (!memberId || !action.actors.includes(memberId)) return;
						if (t < (doneUntil?.get(memberId) ?? end)) moment.doneTags.set(memberId, order === 0 ? tags.head : tags.desks);
					});
				}
				break;
			case "bell":
				if (t < end) moment.bell = t - start;
				break;
			case "arrive":
				break;
		}
	}
	for (const jobId of moment.gone) moment.shipping.delete(jobId);
	return moment;
}

/** When a kickoff's room screen clears: a moment after the last of its room has walked out and sat down. */
function roomClears(timeline: readonly Timed[], kickoff: Extract<SceneAction, { kind: "kickoff" }>, end: number): number {
	const sat = timeline.filter(({ action }) => action.kind === "walk" && kickoff.actors.includes(action.memberId)).map((timed) => timed.end);
	return Math.max(end, ...sat) + kickoffTiming(!!kickoff.presenter).screenAfterLast;
}

/** When a kicked-off job's work starts: a while after the pen's holder sits (at once if they don't walk). */
function workStarts(timeline: readonly Timed[], kickoff: Extract<SceneAction, { kind: "kickoff" }>, end: number): number {
	const sits = timeline.filter(({ action }) => action.kind === "walk" && action.memberId === kickoff.holder).map((timed) => timed.end);
	return sits.length > 0 ? Math.max(...sits) + kickoffTiming(!!kickoff.presenter).workAfterHolder : end;
}

function duration(action: SceneAction, spots: ReadonlyMap<string, Spot>): number {
	switch (action.kind) {
		case "walk":
			return walkSeconds(action.path);
		case "pen":
			return penTimes(action).end;
		case "kickoff":
			return kickoffSeconds(!!action.presenter, action.rows);
		case "plane": {
			const [from, to] = [spots.get(action.from), spots.get(action.to)];
			return from && to ? flight(throwsFrom(from), landsOn(to)).seconds : 0;
		}
		default:
			return MOMENT_S[action.kind];
	}
}

/**
 * A pen carry's times, in seconds from when the giver sets out (the pen
 * leaves the desk `lead` before): there in `walk`, lowering the pen from
 * `lowering`, landed at `landed`, walking back from `back`, and its whole
 * length from its start, `end`. Without a route the pen just moves.
 */
function penTimes(action: Extract<SceneAction, { kind: "pen" }>) {
	const lead = action.path ? PEN.lead : 0;
	const walk = action.path ? walkSeconds(action.path) : 0;
	const lowering = walk + PEN.hold;
	const landed = lowering + PEN.setDown;
	const back = action.path ? landed + PEN.wait : landed;
	return { lead, walk, lowering, landed, back, end: lead + back + walk };
}

/** How long a route takes at the walking pace. */
function walkSeconds(path: readonly GridPoint[]): number {
	return length(path) * STEP_S;
}

/** A route the other way round, reversed once per route. */
const REVERSED = new WeakMap<readonly GridPoint[], readonly GridPoint[]>();
function reversed(path: readonly GridPoint[]): readonly GridPoint[] {
	let back = REVERSED.get(path);
	if (!back) REVERSED.set(path, (back = [...path].reverse()));
	return back;
}

/** Where a walk leaves its walker: where the floor after has them if it ends there, else standing at its end. */
function endOf(path: readonly GridPoint[], final: Spot | undefined): Spot {
	const at = path[path.length - 1];
	return final && samePoint(final.at, at) ? final : { at, pose: "stand" };
}

/** How many grid cells a route covers. */
export function length(path: readonly GridPoint[]): number {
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
