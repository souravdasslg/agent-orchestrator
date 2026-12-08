// Fork addition (Crew). What the Studio floor draws at one moment, in the
// boards' painter's order: the SVG behind everyone, the pieces among the crew
// (each in the plane it stands in), a pen being passed on over them, the SVG
// in front of everyone, and the paper planes and confetti in flight over it
// all, name tags included. The
// fixed art is the boards' own (floor-art.json, written by the boards'
// generator); people and islands are drawn by floor-draw.ts, a port of the
// boards' drawing.
import art from "../../../lib/studio/floor-art.json";
import { PAPER } from "../../../lib/studio/floor-colors";
import { fixed } from "../../../lib/studio/py-number";
import boards from "../../../lib/studio/floor-boards.json";
import {
	BOOK, CLIPBOARD, dash, type FloorMember, floorMember, MUG, penObject, penSpot, person, PLAN_HELD, roomPlan, roomSteps, type ScreenRow, seatIsland, tallDash,
	wallBoard, type WallSticky,
} from "../../../lib/studio/floor-draw";
import { easing, type Track, transformCss, valueAt } from "../../../lib/studio/floor-keyframes";
import { deskSeat, foosballOut, type GridPoint, headSeat, ISLAND_SLOTS, iso, onSofa, ROOM, samePoint, seatGx } from "../../../lib/studio/floor-layout";
import type { FloorIsland, FloorModel, FloorPerson, FloorScreenRow, FloorSticky, StickyColumn } from "../../../lib/studio/floor-model";
import { confettiFor, type Moment, MOMENT_S, type MomentPerson, PEN, PEN_WALL, type PenAt, shippedScreenAfter } from "../../../lib/studio/floor-player";
import { flight, landsOn, SOFA_SEAT_Z, throwsFrom } from "../../../lib/studio/floor-throws";
import type { CrewJob, CrewMember } from "../../../types/crew";
import type { FloorPiece } from "./FloorScene";
import { byKey, lastOf } from "./floor-memo";
import { jumpClass } from "./floor-layers";
import { alongGx, alongGy, CARD } from "./floor-stage";

export interface FloorDrawing {
	back: string;
	pieces: FloorPiece[];
	/** A pen being passed on: over the crew and under the lamps, as Pass the Pen draws it. It moves every frame of a carry, so it has a layer of its own. */
	carried: string;
	front: string;
	/** Over the name tags: the paper planes in flight. */
	top: string;
}

export { headTop, SOFA_SEAT_Z } from "../../../lib/studio/floor-throws";

/** The floor at one moment: the floor it moves to, the one it leaves while the move plays, and where everyone is. */
export interface FloorView {
	floor: FloorModel;
	previous?: FloorModel;
	people: readonly MomentPerson[];
	/** Islands of the floor before that have gone. */
	gone?: ReadonlySet<string>;
	/** Islands of the floor after that are up. */
	up?: ReadonlySet<string>;
	/** Islands fading in or out, by job: how much they show. */
	fade?: Moment["fade"];
	/** The job whose approved plan is up on the room's screen. */
	kickoff?: string;
	/** The project's jobs, for their titles and plans. */
	jobs: readonly CrewJob[];
	/** Paper planes in the air. */
	planes?: Moment["planes"];
	/** Confetti in the air, by job, with the seconds since it shipped. */
	shipped?: Moment["shipped"];
	/** Shipped jobs whose island is still up, with the seconds since they shipped. */
	shipping?: Moment["shipping"];
	/** How much each row of the kicked-off plan shows on the room's screen. */
	rows?: Moment["rows"];
	/** Kicked-off jobs whose work hasn't started. */
	waiting?: Moment["waiting"];
	/** Members jumping at a shipped island: when it shipped, in seconds into the playback, and their place in its seat order. */
	jumps?: Moment["jumps"];
	/** When the playback started, in seconds on the floor's clock: a jump runs on that clock. */
	startedAt?: number;
	/** Pens being passed on. */
	pens?: Moment["pens"];
	/** Seconds since each pen being passed on landed, by job: the wall and the big screen move on around it. */
	handover?: Moment["handover"];
}

/** How far behind a row of chairs its plane stands: a chair's back is behind the one sitting in it. */
const CHAIR_BACK = 0.15;
/**
 * How far in front of its desks' back edge an island's plane stands: in
 * front of its seats and its head desk, behind the lane in front of it. A
 * walker in the corridor behind it is hidden by the desks; one in the lane
 * in front is not.
 */
const ISLAND_FRONT = 0.55;
/** Where a piece drawn at the grid's origin is drawn on the board. */
const [ORIGIN_X, ORIGIN_Y] = iso([0, 0]);
/** The prefix of the art's gradient ids (url(#sf-pool)). */
const ART = "sf";
/** The roomy big screen holds two jobs; past that it lists them in tight rows. */
const ROOMY_ROWS = 2;
/** Stickies a column of the task wall holds: two roomy, or four tight. */
const ROOMY_STICKIES = 2;
const TIGHT_STICKIES = 4;
/** Three stickies in a column, as Edge-Called packs them; four, as Floor-Kickoff does. */
const TIGHT = { step: 22, top: 20, textY: 12, height: 18 };
const TIGHTEST = { step: 17, top: 19, textY: 12, height: 16 };
const COLUMN: Readonly<Record<StickyColumn, WallSticky["column"]>> = { todo: 0, doing: 1, done: 2 };
/**
 * Room for a title in each frame, in board px, at the drawing's type: a
 * sticky, a roomy and a tight big-screen row, the room's plan, and a step on
 * it. The boards' titles are a word or two; a longer one is cut to fit.
 */
const FITS = {
	sticky: { width: 52, px: 10, weight: 600 },
	roomyRow: { width: 95, px: 10, weight: 700 },
	tightRow: { width: 56, px: 8, weight: 700 },
	roomTitle: { width: 102, px: 10, weight: 700 },
	roomStep: { width: 42, px: 9, weight: 600 },
} as const;
const FONT = '-apple-system, BlinkMacSystemFont, "Geist", "Helvetica Neue", sans-serif';
/** The boards' paper plane, nose along +x. */
const PLANE = `<path d="M-10 -6 L11 0 L-10 6 L-6 0 Z" fill="${PAPER}"></path><path d="M-6 0 L11 0 L-10 6 Z" fill="#d9d3c4"></path>`;
let measurer: CanvasRenderingContext2D | null | undefined;

/** A title cut with an ellipsis to fit its frame, measured in the drawing's own type. */
function fit(text: string, { width, px, weight }: { width: number; px: number; weight: number }): string {
	measurer ??= typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
	if (!measurer) return text;
	measurer.font = `${weight} ${px}px ${FONT}`;
	const fits = (candidate: string) => measurer!.measureText(candidate).width <= width;
	if (fits(text)) return text;
	let end = text.length;
	while (end > 1 && !fits(`${text.slice(0, end).trimEnd()}…`)) end--;
	return `${text.slice(0, end).trimEnd()}…`;
}

/** The floor at one moment, drawn afresh. */
export function drawFloor(view: FloorView, members: readonly CrewMember[]): FloorDrawing {
	return floorDrawer()(view, members);
}

/**
 * Draws a floor's moments one after another, each as drawFloor draws it,
 * keeping what didn't change since the frame before: the boards, each island
 * and each person are drawn again only when what they show moved on. A walk,
 * a fade or a flight changes every frame; what the floor holds rarely does.
 */
export function floorDrawer(): (view: FloorView, members: readonly CrewMember[]) => FloorDrawing {
	const { back, middle, front } = art;
	const crewNow = lastOf<{ byId: Map<string, FloorMember>; captain?: FloorMember }>();
	const shownNow = lastOf<FloorIsland[]>();
	const wallNow = lastOf<string>();
	const screenNow = lastOf<string>();
	const roomNow = lastOf<string>();
	const backNow = lastOf<string>();
	const frontNow = lastOf<string>();
	const piecesNow = lastOf<FloorPiece[]>();
	const drawingNow = lastOf<FloorDrawing>();
	const islandSvgs = byKey<string>();
	const people = byKey<string>();
	const pieceOf = byKey<FloorPiece>();
	const meeting: FloorPiece[] = [
		// The room's left glass: in front of the aisle, behind whoever is in the room.
		{ key: "meeting-left", svg: middle.meetingLeft, plane: alongGy(ROOM.wallX), glass: true },
		{ key: "meeting-chairs-far", svg: middle.meetingChairsFar, plane: alongGx(ROOM.seats[0][1] - CHAIR_BACK) },
		{ key: "meeting-table", svg: middle.meetingTable, plane: alongGx(ROOM.edge) },
		{ key: "meeting-chairs-near", svg: middle.meetingChairsNear, plane: alongGx(ROOM.front[0][1] - CHAIR_BACK) },
	];
	// With no job at the first row, its desks stay as the quiet boards draw them: chairs tucked in, laptops shut.
	const quietIsland: FloorPiece = { key: "island-quiet", svg: middle.quietIsland, plane: alongGx(ISLAND_SLOTS[0].edge + ISLAND_FRONT) };

	return (view, members) => {
		const { floor } = view;
		const { byId, captain } = crewNow([members], () => {
			const byId = new Map<string, FloorMember>(members.map((member) => [member.id, floorMember(member)]));
			const captainId = members.find((member) => member.role === "captain")?.id;
			return { byId, captain: captainId ? byId.get(captainId) : undefined };
		});
		const places = new Map(floor.people.map((person) => [person.memberId, person]));
		const where = new Map(view.people.map((person) => [person.memberId, person]));
		const seatedAt = (memberId: string, seat: GridPoint) => {
			const person = where.get(memberId);
			return !!person && !person.walking && person.pose === "sit" && samePoint(person.at, seat);
		};
		const seated = new Set<string>();
		const shown = shownNow([floor, view.previous, idsOf(view.gone), idsOf(view.up)], () => islandsShown(view));
		const waiting = idsOf(view.waiting);
		// A pen being passed on: the floor before's wall and big screen until it lands.
		const handover = view.previous ? [...(view.handover?.values() ?? [])][0] : undefined;
		// A job shipped: the floor before's wall and big screen while its island is up, its row turning to Shipped.
		const shipFloor = view.previous && view.shipping?.size ? view.previous : undefined;
		const shipped = new Set([...(view.shipping ?? [])].filter(([jobId, seconds]) => {
			const island = shipFloor?.islands.find((candidate) => candidate.jobId === jobId);
			return seconds >= shippedScreenAfter(island?.slot ?? 0);
		}).map(([jobId]) => jobId));
		const wall = wallNow([shipFloor, floor, view.previous, byId, handover], () => {
			const wallBefore = handover === undefined ? undefined : { stickies: view.previous!.stickies, seconds: handover };
			return shipFloor ? taskWall(shipFloor, byId) : taskWall(floor, byId, wallBefore);
		});
		const screen = screenNow([shipFloor, floor, view.previous, byId, idsOf(shipped), handover, waiting], () => (shipFloor
			? bigScreen(shipFloor, byId, shipped)
			: handover === undefined ? bigScreen(floor, byId, new Set(), view.waiting) : crossfade(bigScreen(view.previous!, byId), bigScreen(floor, byId), handover / PEN_WALL.screenFade)));
		const room = roomNow([floor, byId, view.kickoff, view.rows?.join(), waiting, view.jobs], () => roomScreen(view, byId, captain));
		const islands: FloorPiece[] = shown.map((island) => {
			const { corner, edge } = ISLAND_SLOTS[island.slot];
			const here = island.desks.filter((desk, index) => seatedAt(desk.memberId, deskSeat(island.slot, index))).map((desk) => desk.memberId);
			const captain = island.head && byId.get(island.head.memberId);
			const headHere = !!island.head && seatedAt(island.head.memberId, headSeat(island.slot));
			for (const memberId of here) seated.add(memberId);
			if (headHere && island.head) seated.add(island.head.memberId);
			const passing = view.pens?.get(island.jobId);
			const waits = view.waiting?.has(island.jobId) ?? false;
			const typing = waits ? [] : here.filter((memberId) => places.get(memberId)?.state === "working");
			const pen = waits ? null : passing ? ("desk" in passing ? passing.desk : null) : (island.pen ?? null);
			const moves = jumpsAt(island, view);
			const svg = islandSvgs.get(island.jobId, [island, byId, JSON.stringify([here, typing, headHere, pen, moves])], () => seatIsland(ART, [corner, edge], island.desks.flatMap((desk) => byId.get(desk.memberId) ?? []), {
				here,
				typing,
				head: island.head ? (headHere ? "here" : "away") : null,
				empty: island.desks.filter((desk) => desk.occupant === "empty").map((desk) => desk.memberId),
				pen,
				pool: island.slot === 0,
				...(captain ? { captain } : {}),
				moves,
			}));
			const opacity = view.fade?.get(island.jobId);
			const key = `island-${island.jobId}`;
			return pieceOf.get(key, [svg, edge, opacity], () => ({ key, svg, plane: alongGx(edge + ISLAND_FRONT), ...(opacity === undefined ? {} : { opacity }) }));
		});
		if (!shown.some((island) => island.slot === 0)) islands.push(quietIsland);
		const sofa: string[] = [];
		const cards: FloorPiece[] = [];
		let player = "";
		for (const { memberId, at, pose, lift, walking } of view.people) {
			const member = byId.get(memberId);
			if (!member || seated.has(memberId)) continue;
			const holding = held(places.get(memberId), walking, at);
			if (!walking && onSofa(at)) {
				const [x, y] = iso(at, SOFA_SEAT_Z);
				sofa.push(people.get(`sofa-${memberId}`, [member, x, y], () => person(member, x, y, "sit", { holding: BOOK })));
			} else if (!walking && floor.foosball && samePoint(at, FOOSBALL_HANDLES)) {
				// Playing at the near handles: drawn over the table, as the quiet boards draw it.
				const [x, y] = iso(at);
				player = people.get(`player-${memberId}`, [member, x, y], () => person(member, x, y, "stand"));
			} else {
				const svg = people.get(`card-${memberId}`, [member, pose, holding], () => person(member, ORIGIN_X, ORIGIN_Y, pose, { holding }));
				const key = `person-${memberId}`;
				cards.push(pieceOf.get(key, [svg, at[0], at[1], lift], () => ({ key, svg, plane: CARD, at: [at[0], at[1], lift] })));
			}
		}
		islandSvgs.sweep();
		people.sweep();
		pieceOf.sweep();
		const sofaSvg = sofa.join("");
		const foosballShows = view.previous ? foosballAt(shown, view.fade) : floor.foosball ? 1 : 0;
		const list = [...meeting, ...islands, ...cards];
		const drawing: FloorDrawing = {
			back: backNow([wall, room, screen, sofaSvg], () => [
				back.room,
				wall,
				back.meetingBack.replace("@@SCREEN@@", room),
				back.loungeBack,
				sofaSvg,
				back.loungeFront,
				back.bigScreen.replace("@@DASH@@", screen),
				back.islandLight,
			].join("")),
			pieces: piecesNow(list, () => list),
			carried: [...(view.pens ?? [])].map(([jobId, pen]) => ("carrier" in pen ? carriedPen(shown.find((island) => island.jobId === jobId), pen, where) : "")).join(""),
			front: frontNow([foosballShows, player, floor.planJobId], () => [
				front.lamps,
				front.meetingFront,
				foosball(foosballShows, player ? front.foosballPlay + player : front.foosball),
				// A plan waiting for your yes: Your Yes's desk, the monitor's "?" over its resting screen, and after the
				// chair and the plant, the dim over everything but your desk.
				...(floor.planJobId ? [art.yes.desk, art.yes.monitor] : [front.yourDesk.idle]),
				front.yourChair,
				front.plant,
				floor.planJobId ? art.yes.dim : "",
			].join("")),
			top: [
				...(view.planes ?? []).map(({ from, to, progress }) => {
					const thrower = where.get(from);
					const catcher = where.get(to);
					if (!thrower || !catcher) return "";
					const [start, end] = [throwsFrom(thrower), landsOn(catcher)];
					return paperPlane(start, end, progress, flight(start, end).lift);
				}),
				...[...(view.shipped ?? [])].map(([jobId, seconds]) => {
					const island = [...(view.previous?.islands ?? []), ...floor.islands].find((candidate) => candidate.jobId === jobId);
					return island ? confetti(island, seconds) : "";
				}),
			].join(""),
		};
		return drawingNow([drawing.back, drawing.pieces, drawing.carried, drawing.front, drawing.top], () => drawing);
	};
}

/** A set of ids as one value, for a cache to tell whether it changed: an absent set holds none. */
function idsOf(ids: Iterable<string> | undefined): string {
	return JSON.stringify([...(ids ?? [])].sort());
}

/** The jump class of each member jumping at this island, by id. */
function jumpsAt(island: FloorIsland, { jumps, startedAt = 0 }: FloorView): Record<string, string> {
	const seated = [island.head?.memberId, ...island.desks.map((desk) => desk.memberId)];
	return Object.fromEntries([...(jumps ?? [])].filter(([memberId]) => seated.includes(memberId)).map(([memberId, { at, order }]) => [memberId, jumpClass(order, startedAt + at)]));
}

/** Where a carried pen rides, from the carrier's feet, in board px: Pass the Pen's hand. */
const PEN_IN_HAND = [14, -46] as const;

/**
 * A pen being passed on, where Pass the Pen has it: lifted from the giver's
 * desk into their hand, carried at hand height (the board's pen doesn't bob
 * with the walk), then along its arc down onto the receiver's desk.
 */
export function carriedPen(island: FloorIsland | undefined, { carrier, to, up, down }: Extract<PenAt, { carrier: string }>, where: ReadonlyMap<string, MomentPerson>): string {
	const desk = (memberId: string): GridPoint | undefined => {
		const index = island?.desks.findIndex((candidate) => candidate.memberId === memberId) ?? -1;
		if (!island || index < 0) return undefined;
		const { corner, edge } = ISLAND_SLOTS[island.slot];
		return penSpot(seatGx(corner, index), edge);
	};
	const person = where.get(carrier);
	const feet = person && iso(person.at);
	const hand: GridPoint | undefined = feet ? [feet[0] + PEN_IN_HAND[0], feet[1] + PEN_IN_HAND[1]] : desk(carrier);
	if (!hand) return "";
	const target = desk(to) ?? hand;
	const peak: GridPoint = [(hand[0] + target[0]) / 2, Math.min(hand[1], target[1]) - PEN.lift];
	const [x, y] = down > 0 ? glide([hand, peak, target], down) : glide([desk(carrier) ?? hand, hand], up);
	return `<g transform="translate(${fixed(x, 1)} ${fixed(y, 1)})" data-floor-pen="${carrier}">${penObject()}</g>`;
}

/** A point k of the way (0 to 1) through evenly spaced keyframes, each stretch eased as Pass the Pen eases its pen. */
function glide(points: readonly GridPoint[], k: number): GridPoint {
	const keyframes = points.map(([x, y], index) => ({ offset: index / (points.length - 1), easing: PEN.easing, transform: `translate(${x}px, ${y}px)` }));
	const track: Track = { base: { transform: "none", opacity: "1" }, keyframes };
	const [[, [x, y]]] = valueAt(track, "transform", k);
	return [x, y];
}

/**
 * The CSS variables that play Your Yes on your desk, `seconds` from the
 * Captain's arrival (below 0 on the way over): the bell and its waves (the
 * art's sf-bell, sf-wave0 and sf-wave1), the lamp coming on (sf-lamp), the
 * monitor's "?" (sf-mon2) and the dim (sf-dim). At rest, without: all on,
 * the bell still (studio.css).
 */
export function bellStyle(seconds: number | undefined): Record<string, string> {
	const { bell, waves } = art.moments.bell;
	if (seconds === undefined) return {};
	const p = seconds / MOMENT_S.bell;
	const { lamp, monitor, dim } = art.yes.tracks;
	const at = (track: Track) => String(valueAt(track, "opacity", seconds / art.yes.seconds));
	return {
		"--floor-bell": transformCss(valueAt(bell, "transform", p)),
		"--floor-waves": String(valueAt(waves, "opacity", p)),
		"--floor-lamp": at(lamp),
		"--floor-mon2": at(monitor),
		"--floor-dim": at(dim),
	};
}

/** The plan card's look `seconds` from the Captain's arrival (below 0 on the way over), as Your Yes brings it up; at rest, there. */
export function planCardAt(seconds: number | undefined): { opacity: number; transform: string } {
	if (seconds === undefined) return { opacity: 1, transform: "none" };
	const p = seconds / art.yes.seconds;
	const { card } = art.yes.tracks;
	return { opacity: valueAt(card, "opacity", p), transform: transformCss(valueAt(card, "transform", p)) };
}

/**
 * The floor while a plan is on its way to your desk: as Your Yes walks it
 * over, whoever carries it keeps the floor before's state (the Captain's
 * working glyph) until they arrive.
 */
export function bringingThePlan(floor: FloorModel, previous: FloorModel | undefined, bell: number | undefined): FloorModel {
	if (!previous || bell === undefined || bell >= 0) return floor;
	const was = new Map(previous.people.map((person) => [person.memberId, person]));
	return {
		...floor,
		people: floor.people.map((person) => {
			const before = person.place.kind === "yourDesk" ? was.get(person.memberId) : undefined;
			return before ? { ...person, state: before.state, doing: before.doing, holdsPen: before.holdsPen, next: before.next } : person;
		}),
	};
}

/**
 * The confetti `seconds` after the ship, over the middle of the island, at
 * its front: in the first row Floor-Shipped's, centred between its first and
 * last desks as that board centres it; further back Edge-Back's, centred
 * between its corner and its last desk, as that one does.
 */
export function confetti(island: FloorIsland, seconds: number): string {
	const { corner, edge } = ISLAND_SLOTS[island.slot];
	const last = seatGx(corner, island.desks.length - 1);
	const [x, y] = iso([((island.slot === 0 ? seatGx(corner, 0) : corner) + last) / 2, edge + ISLAND_FRONT], 30);
	const burst = confettiFor(island.slot);
	const p = seconds / burst.seconds;
	const pieces = burst.pieces.map(({ shape, track }) => {
		const opacity = valueAt(track, "opacity", p);
		return opacity > 0 ? `<g style="transform: ${transformCss(valueAt(track, "transform", p))}; opacity: ${fixed(opacity, 3)}">${shape}</g>` : "";
	});
	return `<g transform="translate(${fixed(x, 1)} ${fixed(y, 1)})" data-floor-confetti="${island.jobId}">${pieces.join("")}</g>`;
}

/**
 * A paper plane `progress` of the way (0 to 1) along its arc between two
 * board points, the arc rising `lift` px over the higher end, nose along its
 * path, its trail drawn up to it: the boards' flight.
 */
export function paperPlane(start: GridPoint, end: GridPoint, progress: number, lift: number): string {
	const control: GridPoint = [(start[0] + end[0]) / 2, Math.min(start[1], end[1]) - lift];
	const t = Math.min(1, Math.max(0, progress));
	const along = (axis: 0 | 1) => (1 - t) ** 2 * start[axis] + 2 * (1 - t) * t * control[axis] + t * t * end[axis];
	const slope = (axis: 0 | 1) => 2 * (1 - t) * (control[axis] - start[axis]) + 2 * t * (end[axis] - control[axis]);
	const angle = (Math.atan2(slope(1), slope(0)) * 180) / Math.PI;
	const at = (point: GridPoint) => `${fixed(point[0], 1)} ${fixed(point[1], 1)}`;
	return `<path d="M${at(start)} Q${at(control)} ${at(end)}" pathLength="100" stroke-dasharray="100" stroke-dashoffset="${fixed(100 * (1 - t), 1)}" fill="none" stroke="${PAPER}" stroke-opacity="0.55" stroke-width="1.4" stroke-linecap="round"></path>`
		+ `<g transform="translate(${at([along(0), along(1)])}) rotate(${fixed(angle, 0)})" data-floor-plane="${fixed(t, 2)}">${PLANE}</g>`;
}

/**
 * The task wall: the first island's tasks as stickies in their owners'
 * colours, under to do, doing and done. Around a pen's landing (`before`:
 * the wall before it and the seconds since it landed), each sticky that moves
 * slides over from where it was, as Pass the Pen slides them: one going to
 * done arrives as the pen lands, one going anywhere else sets off then.
 */
function taskWall(floor: FloorModel, byId: ReadonlyMap<string, FloorMember>, before?: { stickies: readonly FloorSticky[]; seconds: number }): string {
	const was = before && wallPlaces(before.stickies);
	const ease = easing(PEN_WALL.easing);
	const rows: Record<StickyColumn, number> = { todo: 0, doing: 0, done: 0 };
	const stickies: WallSticky[] = [];
	for (const sticky of floor.stickies) {
		const member = sticky.assigneeId ? byId.get(sticky.assigneeId) : undefined;
		const row = rows[sticky.column]++;
		if (!member || row >= TIGHT_STICKIES) continue;
		const from = was?.get(sticky.taskId);
		const moves = before && from && (from.column !== COLUMN[sticky.column] || from.row !== row);
		const sets = sticky.column === "done" ? PEN_WALL.toDone : PEN_WALL.toDoing;
		const k = moves ? ease(Math.min(1, Math.max(0, (before.seconds - sets) / PEN_WALL.slide))) : 1;
		stickies.push({ member, title: fit(sticky.title, FITS.sticky), column: COLUMN[sticky.column], row, ...(moves && k < 1 ? { from: { ...from, k } } : {}) });
	}
	const most = Math.max(...Object.values(rows));
	return most > ROOMY_STICKIES ? wallBoard(stickies, most > ROOMY_STICKIES + 1 ? TIGHTEST : TIGHT) : wallBoard(stickies);
}

/** Where each task's sticky stands on the wall: its column and its row in it. */
function wallPlaces(stickies: readonly FloorSticky[]): Map<string, { column: WallSticky["column"]; row: number }> {
	const rows: Record<StickyColumn, number> = { todo: 0, doing: 0, done: 0 };
	return new Map(stickies.map((sticky) => [sticky.taskId, { column: COLUMN[sticky.column], row: rows[sticky.column]++ }]));
}

/** One picture fading into another, k of the way (0 to 1), as the boards swap two screens: the one out as the other comes in. */
function crossfade(from: string, to: string, k: number): string {
	if (k <= 0) return from;
	if (k >= 1) return to;
	return `<g opacity="${fixed(1 - k, 3)}">${from}</g><g opacity="${fixed(k, 3)}">${to}</g>`;
}

/** The big screen: a row per open job, roomy for two, tight for more; with none, the quiet screen. */
function bigScreen(floor: FloorModel, byId: ReadonlyMap<string, FloorMember>, shipped: ReadonlySet<string> = new Set(), waiting?: ReadonlySet<string>): string {
	if (floor.screen.length === 0) return art.back.quietScreen;
	const facesOf = (ids: readonly string[]) => ids.flatMap((id) => byId.get(id) ?? []);
	// A kicked-off job whose work hasn't started has every step still to do.
	floor = waiting?.size ? { ...floor, screen: floor.screen.map((row) => (waiting.has(row.jobId) ? { ...row, steps: row.steps.map(() => "todo" as const) } : row)) } : floor;
	if (floor.screen.length <= ROOMY_ROWS && floor.screenMore === 0) {
		return dash(ART, floor.screen.map((row): ScreenRow => ({
			faces: facesOf(row.faces),
			title: fit(row.title, FITS.roomyRow),
			steps: shipped.has(row.jobId) ? "shipped" : row.status === "running" ? row.steps : row.status === "awaiting_approval" ? "yes" : null,
		})));
	}
	// The tight rows have no Shipped mark: a shipped job's steps all read done.
	const steps = (row: FloorScreenRow) => (shipped.has(row.jobId) ? row.steps.map(() => "done" as const) : row.status === "running" ? row.steps : null);
	return tallDash(ART, floor.screen.map((row) => ({ faces: facesOf(row.faces), title: fit(row.title, FITS.tightRow), steps: steps(row), placed: !row.faded })), floor.screenMore);
}

/** The room's screen: the plan being drafted or waiting for your yes, and the approved plan while its crew walks out. */
function roomScreen({ floor, kickoff, rows, waiting, jobs }: FloorView, byId: ReadonlyMap<string, FloorMember>, captain: FloorMember | undefined): string {
	const heads = captain ? { captain } : {};
	const kicked = kickoff ? jobs.find((job) => job.id === kickoff) : undefined;
	if (kicked) {
		// Each step with the face of whoever has its task; the Captain's where no task matches it.
		const steps = (kicked.plan?.steps ?? []).flatMap((title) => {
			const owner = kicked.tasks.find((task) => task.title === title)?.assigneeId;
			const member = (owner ? byId.get(owner) : undefined) ?? captain;
			return member ? [{ member, title: fit(title, FITS.roomStep) }] : [];
		});
		return roomSteps(ART, fit(kicked.title, FITS.roomTitle), steps, { ...heads, ...(rows ? { rows } : {}), underway: !waiting?.has(kicked.id) });
	}
	if (!floor.room) return "";
	const job = jobs.find((candidate) => candidate.id === floor.room?.jobId);
	return roomPlan(ART, fit(job?.title ?? "", FITS.roomTitle), { drafting: floor.room.phase === "planning", ...heads });
}

/**
 * The floor while kicked-off jobs wait for work to start: the pen's holder
 * keeps the floor before's state (its tag, without the pen) until then, as
 * the kickoff boards switch the holder's tag as the pen appears.
 */
export function waitingForWork(floor: FloorModel, previous: FloorModel | undefined, waiting: ReadonlySet<string> | undefined): FloorModel {
	if (!previous || !waiting?.size) return floor;
	const holders = new Set(floor.islands.filter((island) => waiting.has(island.jobId) && island.pen).map((island) => island.pen!));
	const was = new Map(previous.people.map((person) => [person.memberId, person]));
	return {
		...floor,
		people: floor.people.map((person) => {
			const before = holders.has(person.memberId) ? was.get(person.memberId) : undefined;
			return before ? { ...person, state: before.state, doing: before.doing, holdsPen: false } : person;
		}),
	};
}

/**
 * The floor while pens are being passed on: as Pass the Pen swaps them when the pen lands, the giver and the
 * receiver keep the floor before's state (their tags, "Next" included, typing and laptop glow) until then.
 */
export function handingOver(floor: FloorModel, previous: FloorModel | undefined, pens: Moment["pens"] | undefined): FloorModel {
	if (!previous || !pens?.size) return floor;
	const was = new Map(previous.people.map((person) => [person.memberId, person]));
	const passing = new Set([...pens.values()].flatMap((pen) => ("desk" in pen ? [pen.desk] : [pen.carrier, pen.to])));
	// A pen still on the giver's desk is waiting to go to whoever holds it after.
	for (const [jobId, pen] of pens) if ("desk" in pen) for (const island of floor.islands) if (island.jobId === jobId && island.pen) passing.add(island.pen);
	return {
		...floor,
		people: floor.people.map((person) => {
			const before = passing.has(person.memberId) ? was.get(person.memberId) : undefined;
			return before ? { ...person, state: before.state, doing: before.doing, holdsPen: before.holdsPen, next: before.next } : person;
		}),
	};
}

/** The foosball table (with whoever plays at it), showing as much as `opacity` (0 to 1). */
function foosball(opacity: number, picture: string): string {
	if (opacity <= 0) return "";
	return opacity >= 1 ? picture : `<g opacity="${fixed(opacity, 3)}">${picture}</g>`;
}

/**
 * How much the foosball table shows while islands go up and go: it is out
 * while some slot is free, and packs away (or comes back) as the island that
 * fills (or frees) the last slot fades in (or out), as on Edge-Kickoff-Row2
 * and Edge-Back.
 */
export function foosballAt(islands: readonly FloorIsland[], fade: ReadonlyMap<string, number> | undefined): number {
	const fading = islands.filter((island) => fade?.has(island.jobId));
	const settled = foosballOut(islands.filter((island) => !fade?.has(island.jobId)).map((island) => island.slot));
	if (settled === foosballOut(islands.map((island) => island.slot))) return settled ? 1 : 0;
	return 1 - Math.max(...fading.map((island) => fade!.get(island.jobId)!));
}

/** The islands drawn at this moment: the floor before's until they go, the floor after's once they are up. */
export function islandsShown({ floor, previous, gone, up }: FloorView): FloorIsland[] {
	if (!previous) return floor.islands;
	const was = new Set(previous.islands.map((island) => island.jobId));
	const stays = new Set(floor.islands.map((island) => island.jobId));
	return [
		...previous.islands.filter((island) => !stays.has(island.jobId) && !gone?.has(island.jobId)),
		...floor.islands.filter((island) => was.has(island.jobId) || up?.has(island.jobId)),
	];
}

const LOUNGE = boards.lounge;
/** Where the quiet boards' foosball player stands, at the table's near handles. */
const FOOSBALL_HANDLES = LOUNGE.own.designer as unknown as GridPoint;
/** What the quiet boards' loungers hold at each spot: a mug, or the open book by the task wall; nothing behind the table or at its handles. */
const LOUNGE_HELD: ReadonlyArray<readonly [GridPoint, string]> = [
	[LOUNGE.own.qa, MUG], [LOUNGE.own.captain, MUG], [LOUNGE.free[0], MUG], [LOUNGE.free[1], art.held.openBook], [LOUNGE.free[2], MUG],
].map(([spot, item]) => [spot as unknown as GridPoint, item as string]);

/** What a member holds where they are, as the boards draw them: the plan at your desk (and all the way there), a clipboard at the room's screen, a mug or a book in the lounge. */
function held(person: FloorPerson | undefined, walking: boolean, at: GridPoint): string {
	if (person?.place.kind === "yourDesk") return PLAN_HELD;
	if (!person || walking) return "";
	if (person.place.kind === "room" && person.place.at === "screen") return CLIPBOARD;
	if (person.place.kind === "lounge") return LOUNGE_HELD.find(([spot]) => samePoint(spot, at))?.[1] ?? "";
	return "";
}
