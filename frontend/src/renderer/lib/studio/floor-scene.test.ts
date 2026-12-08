// Fork addition (Crew). When the Studio floor starts a new scene: a floor that
// moved on or room messages that came in, never a floor rebuilt the same.
import { describe, expect, it } from "vitest";
import { BIG_CREW, BOARD_CREW, darkModeJob, floorJob, message, planningBesideDarkMode, waitingBesideDarkMode } from "../../test/studio-fixtures";
import { direct } from "./floor-director";
import { layoutFloor } from "./floor-layout";
import { buildFloor } from "./floor-model";
import { play } from "./floor-player";
import { firstScene, nextScene } from "./floor-scene";

describe("the floor's scenes", () => {
	it("starts none for a floor rebuilt with the same content, as every room post rebuilds it", () => {
		const scene = firstScene(buildFloor(planningBesideDarkMode, BOARD_CREW));
		const rebuilt = buildFloor(planningBesideDarkMode, BOARD_CREW, scene.floor);
		expect(rebuilt).not.toBe(scene.floor);
		expect(layoutFloor(rebuilt, scene.layout)).toEqual(scene.layout);
		expect(nextScene(scene, rebuilt, planningBesideDarkMode, [], false, 1)).toBeUndefined();
	});

	it("plays a rebuilt floor's room messages from where everyone stands", () => {
		const scene = firstScene(buildFloor([darkModeJob()], BOARD_CREW));
		const rebuilt = buildFloor([darkModeJob()], BOARD_CREW, scene.floor);
		const next = nextScene(scene, rebuilt, [darkModeJob()], [message("dark-mode", "builder", "post", { mentions: ["qa"] })], false, 2);
		expect(next?.playback?.timeline.map(({ action }) => action.kind)).toEqual(["plane"]);
		expect(next).toMatchObject({ floor: rebuilt, previous: scene.floor, layout: scene.layout, started: 2 });
	});

	it("plays a floor that moved on, laid out once for the scene and the director", () => {
		const scene = firstScene(buildFloor(planningBesideDarkMode, BOARD_CREW));
		const floor = buildFloor(waitingBesideDarkMode, BOARD_CREW, scene.floor);
		const next = nextScene(scene, floor, waitingBesideDarkMode, [], false, 3);
		const layout = layoutFloor(floor, scene.layout);
		const actions = direct({ previous: scene.floor, next: floor, shown: scene.layout, jobs: waitingBesideDarkMode, messages: [], still: false });
		expect(next).toEqual({ floor, layout, previous: scene.floor, playback: play(actions, scene.layout, layout), started: 3 });
		// Still: the new floor at once, with nothing to play.
		expect(nextScene(scene, floor, waitingBesideDarkMode, [], true, 3)).toEqual({ floor, layout, previous: scene.floor, playback: undefined, started: 3 });
	});

	it("takes a rebuilt floor that lays out differently, with nothing to play", () => {
		const jobs = [floorJob("one", "running", 1, { captain: "working" })];
		const floor = buildFloor(jobs, BIG_CREW);
		const shown = layoutFloor(floor);
		const scene = { ...firstScene(floor), layout: { ...shown, people: [...shown.people].reverse() } };
		const rebuilt = buildFloor(jobs, BIG_CREW, floor);
		expect(nextScene(scene, rebuilt, jobs, [], false, 4)).toEqual({ floor: rebuilt, layout: shown, previous: floor, playback: undefined, started: 4 });
	});
});
