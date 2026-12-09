// Fork addition (Crew). One frame of the Studio floor: the floor a moment
// shows, where everyone is, and its drawing, made frame after frame from what
// changed since the frame before.
import type { FloorModel } from "../../../lib/studio/floor-model";
import { atRest, type Moment, type MomentPerson } from "../../../lib/studio/floor-player";
import type { Scene } from "../../../lib/studio/floor-scene";
import type { CrewJob, CrewMember } from "../../../types/crew";
import { lastOf } from "./floor-memo";
import { type FloorDrawing, floorDrawer, type FloorView } from "./floor-pieces";

export interface Frame {
	/** The floor as the moment shows it: tags waiting on a pen, a kickoff or the plan's arrival as they were, and kicked-off jobs waiting for work without a pen or running steps. */
	floor: FloorModel;
	people: readonly MomentPerson[];
	drawing: FloorDrawing;
}

/** How a member's tag is overridden at a moment: kept from the floor before (whole or without the pen), or set to a shipped state (ready/done). */
type TagHold = "keep" | "noPen" | "done" | "ready";

/** What a moment holds back on the floor: each member whose tag is held or overridden, and the kicked-off jobs waiting for work. */
interface HeldBack {
	tags: ReadonlyArray<readonly [string, TagHold]>;
	waiting: readonly string[];
}

/** What `shownFloorAt` holds back at a moment of the scene: pens being passed on, kickoffs waiting for work, a plan on its way, and shipped islands' tags. */
function heldBackAt(scene: Pick<Scene, "floor" | "previous">, moment: Partial<Pick<Moment, "pens" | "work" | "bell" | "doneTags">> | undefined): HeldBack {
	const { floor, previous } = scene;
	const waiting = [...(moment?.work ?? [])].filter(([, seconds]) => seconds < 0).map(([jobId]) => jobId).sort();
	const tags = new Map<string, TagHold>();
	if (previous) {
		// Pens being passed on: the giver and the receiver keep the floor before's tag until the pen lands.
		for (const [jobId, pen] of moment?.pens ?? []) {
			if ("desk" in pen) {
				tags.set(pen.desk, "keep");
				// A pen still on the giver's desk is waiting to go to whoever holds it after.
				for (const island of floor.islands) if (island.jobId === jobId && island.pen) tags.set(island.pen, "keep");
			} else {
				tags.set(pen.carrier, "keep");
				tags.set(pen.to, "keep");
			}
		}
		// Kicked-off jobs waiting for work: the pen's holder keeps the floor before's state, without the pen.
		if (waiting.length > 0) {
			const waitSet = new Set(waiting);
			for (const island of floor.islands) if (waitSet.has(island.jobId) && island.pen) tags.set(island.pen, "noPen");
		}
		// A plan on its way to your desk: whoever carries it keeps the floor before's tag until they arrive.
		if (moment?.bell !== undefined && moment.bell < 0) {
			for (const person of floor.people) if (person.place.kind === "yourDesk") tags.set(person.memberId, "keep");
		}
	}
	// Shipped islands: members keep their shipped tag (ready/done on first row, done on back rows) until they leave or sit.
	for (const [memberId, state] of moment?.doneTags ?? []) tags.set(memberId, state);
	return { tags: [...tags].sort(([a], [b]) => a.localeCompare(b)), waiting };
}

/** Applies a moment's holds to the scene's floor: tags restored or set for a ship, waiting jobs' pens hidden and screen steps still to do. */
function applyHeldBack({ floor, previous }: Pick<Scene, "floor" | "previous">, { tags, waiting }: HeldBack): FloorModel {
	if (tags.length === 0 && waiting.length === 0) return floor;
	const was = previous && tags.length > 0 ? new Map(previous.people.map((person) => [person.memberId, person])) : undefined;
	const holds = new Map(tags);
	const people = tags.length > 0
		? floor.people.map((person) => {
			const mode = holds.get(person.memberId);
			if (!mode) return person;
			if (mode === "done" || mode === "ready") return { ...person, state: mode, doing: undefined, holdsPen: false, next: false };
			const before = was?.get(person.memberId);
			if (!before) return person;
			return mode === "noPen"
				? { ...person, state: before.state, doing: before.doing, holdsPen: false }
				: { ...person, state: before.state, doing: before.doing, holdsPen: before.holdsPen, next: before.next };
		})
		: floor.people;
	const waitSet = new Set(waiting);
	const islands = waitSet.size > 0
		? floor.islands.map((island) => (waitSet.has(island.jobId) && island.pen ? { ...island, pen: undefined } : island))
		: floor.islands;
	const screen = waitSet.size > 0
		? floor.screen.map((row) => (waitSet.has(row.jobId) ? { ...row, steps: row.steps.map(() => "todo" as const) } : row))
		: floor.screen;
	return { ...floor, people, islands, screen };
}

/** The floor a moment of the scene shows. */
export function shownFloorAt(scene: Pick<Scene, "floor" | "previous">, moment: Partial<Pick<Moment, "pens" | "work" | "bell" | "doneTags">> | undefined): FloorModel {
	return applyHeldBack(scene, heldBackAt(scene, moment));
}

/** Where everyone is at a moment of the scene, or at rest. */
export function peopleAt(scene: Scene, moment: Moment | undefined): MomentPerson[] {
	return moment ? [...moment.people.values()] : scene.layout.people.map(atRest);
}

/** What a frame draws, `clock` the floor's clock (when it came on screen, on the page's clock). */
export function viewAt(scene: Scene, moment: Moment | undefined, floor: FloorModel, people: readonly MomentPerson[], clock: number, jobs: readonly CrewJob[]): FloorView {
	return { ...moment, floor, previous: moment && scene.previous, people, startedAt: (scene.started - clock) / 1000, jobs };
}

/**
 * Makes a floor's frames one after another, each as shownFloorAt, peopleAt
 * and drawFloor make it, keeping what didn't change: the floor shown stays
 * the same object while what it holds back is the same.
 */
export function frameMaker(): (scene: Scene, moment: Moment | undefined, clock: number, jobs: readonly CrewJob[], members: readonly CrewMember[]) => Frame {
	const draw = floorDrawer();
	const floorNow = lastOf<FloorModel>();
	const peopleNow = lastOf<MomentPerson[]>();
	const frameNow = lastOf<Frame>();
	return (scene, moment, clock, jobs, members) => {
		const held = heldBackAt(scene, moment);
		const floor = floorNow([scene, JSON.stringify(held)], () => applyHeldBack(scene, held));
		const people = peopleNow([scene.layout, moment], () => peopleAt(scene, moment));
		const drawing = draw(viewAt(scene, moment, floor, people, clock, jobs), members);
		return frameNow([floor, people, drawing], () => ({ floor, people, drawing }));
	};
}
