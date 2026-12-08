// Fork addition (Crew). The Studio floor's scene: the floor shown, where
// everyone stands on it, and the director's moments while they play from the
// floor before. A new scene starts when the floor or its rooms move on.
import type { CrewJob, CrewRoomMessage } from "../../types/crew";
import { direct } from "./floor-director";
import { type FloorLayout, layoutFloor } from "./floor-layout";
import type { FloorModel } from "./floor-model";
import { play, type Playback } from "./floor-player";

export interface Scene {
	floor: FloorModel;
	layout: FloorLayout;
	/** The floor the moves start from, while they play. */
	previous?: FloorModel;
	playback?: Playback;
	/** When the playback started, on the page's clock. */
	started: number;
}

/** The floor as it first comes on screen: nothing plays. */
export function firstScene(floor: FloorModel): Scene {
	return { floor, layout: layoutFloor(floor), started: 0 };
}

/**
 * The scene once the floor moved on or room messages came in, `now` on the
 * page's clock; undefined while nothing did. A floor rebuilt with the same
 * content (every room post rebuilds it) is no change, unless it lays out
 * differently. The next floor is laid out once, for the scene and the
 * director alike.
 */
export function nextScene(scene: Scene, floor: FloorModel, jobs: readonly CrewJob[], messages: readonly CrewRoomMessage[], still: boolean, now: number): Scene | undefined {
	const layout = floor === scene.floor ? scene.layout : layoutFloor(floor, scene.layout);
	const moved = floor !== scene.floor && !(sameContent(floor, scene.floor) && sameContent(layout, scene.layout));
	if (!moved && messages.length === 0) return undefined;
	const actions = direct({ previous: scene.floor, next: floor, shown: scene.layout, layout, jobs, messages, still });
	if (!moved && actions.length === 0) return undefined;
	return { floor, layout, previous: scene.floor, playback: actions.length > 0 ? play(actions, scene.layout, layout) : undefined, started: now };
}

/** Floors and layouts are plain data, built in a fixed order: equal content writes the same JSON. */
function sameContent(a: unknown, b: unknown): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
}
