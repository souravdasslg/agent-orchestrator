// Fork addition (Crew). One frame of the Studio floor: the floor a moment
// shows, where everyone is, and its drawing, made frame after frame from what
// changed since the frame before.
import type { CrewJob, CrewMember } from "../../../types/crew";
import type { FloorModel } from "../../../lib/studio/floor-model";
import { atRest, type Moment, type MomentPerson } from "../../../lib/studio/floor-player";
import type { Scene } from "../../../lib/studio/floor-scene";
import { lastOf } from "./floor-memo";
import { bringingThePlan, type FloorDrawing, floorDrawer, type FloorView, handingOver, waitingForWork } from "./floor-pieces";

export interface Frame {
	/** The floor as the moment shows it: tags waiting on a pen, a kickoff or the plan's arrival as they were. */
	floor: FloorModel;
	people: readonly MomentPerson[];
	drawing: FloorDrawing;
}

/** The floor a moment of the scene shows. */
export function shownFloorAt(scene: Scene, moment: Moment | undefined): FloorModel {
	return bringingThePlan(waitingForWork(handingOver(scene.floor, scene.previous, moment?.pens), scene.previous, moment?.waiting), scene.previous, moment?.bell);
}

/** Where everyone is at a moment of the scene, or at rest. */
export function peopleAt(scene: Scene, moment: Moment | undefined): MomentPerson[] {
	return moment ? [...moment.people.values()] : scene.layout.people.map(atRest);
}

/** What a frame draws, `clock` the floor's clock (when it came on screen, on the page's clock). */
export function viewAt(scene: Scene, moment: Moment | undefined, floor: FloorModel, people: readonly MomentPerson[], clock: number, jobs: readonly CrewJob[]): FloorView {
	return {
		floor,
		previous: moment && scene.previous,
		people,
		gone: moment?.gone,
		up: moment?.up,
		fade: moment?.fade,
		kickoff: moment?.kickoff,
		rows: moment?.rows,
		waiting: moment?.waiting,
		planes: moment?.planes,
		shipped: moment?.shipped,
		shipping: moment?.shipping,
		jumps: moment?.jumps,
		startedAt: (scene.started - clock) / 1000,
		pens: moment?.pens,
		handover: moment?.handover,
		jobs,
	};
}

/**
 * Makes a floor's frames one after another, each as shownFloorAt, peopleAt
 * and drawFloor make it, keeping what didn't change: the floor shown stays
 * the same object while the tags it holds back are the same.
 */
export function frameMaker(): (scene: Scene, moment: Moment | undefined, clock: number, jobs: readonly CrewJob[], members: readonly CrewMember[]) => Frame {
	const draw = floorDrawer();
	const floorNow = lastOf<FloorModel>();
	const peopleNow = lastOf<MomentPerson[]>();
	const frameNow = lastOf<Frame>();
	return (scene, moment, clock, jobs, members) => {
		const floor = floorNow([scene, heldBack(moment)], () => shownFloorAt(scene, moment));
		const people = peopleNow([scene.layout, moment], () => peopleAt(scene, moment));
		const drawing = draw(viewAt(scene, moment, floor, people, clock, jobs), members);
		return frameNow([floor, people, drawing], () => ({ floor, people, drawing }));
	};
}

/** What shownFloorAt holds back at a moment, as one value: the pens being passed on, the kickoffs waiting for work, and a plan on its way. */
function heldBack(moment: Moment | undefined): string {
	return JSON.stringify([
		[...(moment?.pens ?? [])].map(([jobId, pen]) => ("desk" in pen ? [jobId, pen.desk] : [jobId, pen.carrier, pen.to])),
		[...(moment?.waiting ?? [])].sort(),
		moment?.bell !== undefined && moment.bell < 0,
	]);
}
