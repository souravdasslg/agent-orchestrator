// Fork addition (Crew). The floor's frames, made one after another and kept
// where nothing changed, against each frame drawn afresh.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { buildFloor } from "../../../lib/studio/floor-model";
import { momentAt } from "../../../lib/studio/floor-player";
import { firstScene, nextScene, type Scene } from "../../../lib/studio/floor-scene";
import type { CrewJob, CrewMember, CrewRoomMessage } from "../../../types/crew";
import {
	BIG_CREW, BOARD_CREW, darkModeBeforeCall, darkModeCalled, darkModeJob, exportCsvKicked, exportCsvRunning, exportCsvShipped, floorJob, floorTasks, message,
	planningBesideDarkMode, waitingBesideDarkMode,
} from "../../../test/studio-fixtures";
import { frameMaker, peopleAt, shownFloorAt, viewAt } from "./floor-frame";
import { drawFloor } from "./floor-pieces";

/** Type measured at 5 board px a character, so titles are cut as in the app. */
beforeAll(() => {
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ font: "", measureText: (text: string) => ({ width: text.length * 5 }) } as unknown as CanvasRenderingContext2D);
});

const FRAME_S = 1 / 60;
const CLOCK = 1_000;

/** Each step of a story: the jobs, and the room messages posted on the way to them. */
type Story = Array<[CrewJob[], CrewRoomMessage[]?]>;

/** The seconds a playback's frames come at: every frame, and either side of each moment's start and end. */
function framesOf(scene: Scene): number[] {
	const { playback } = scene;
	if (!playback) return [0];
	const edges = playback.timeline.flatMap(({ start, end }) => [start - 1e-3, start, start + 1e-3, end - 1e-3, end, end + 1e-3]);
	const ticks = Array.from({ length: Math.ceil(playback.length / FRAME_S) + 2 }, (_, index) => index * FRAME_S);
	return [...new Set([...ticks, ...edges])].filter((seconds) => seconds >= 0).sort((a, b) => a - b);
}

/** Plays a story through one frame maker, as the floor does, and checks every frame against the frame drawn afresh. */
function playThrough(crew: readonly CrewMember[], story: Story): number {
	const make = frameMaker();
	let scene = firstScene(buildFloor(story[0][0], crew));
	let checked = 0;
	for (const [jobs, messages = []] of story) {
		scene = nextScene(scene, buildFloor(jobs, crew, scene.floor), jobs, messages, false, CLOCK + checked) ?? scene;
		for (const seconds of framesOf(scene)) {
			const moment = scene.playback && seconds < scene.playback.length ? momentAt(scene.playback, seconds) : undefined;
			const frame = make(scene, moment, CLOCK, jobs, crew);
			const floor = shownFloorAt(scene, moment);
			const people = peopleAt(scene, moment);
			expect(frame.floor).toStrictEqual(floor);
			expect(frame.people).toStrictEqual(people);
			expect(frame.drawing).toStrictEqual(drawFloor(viewAt(scene, moment, floor, people, CLOCK, jobs), crew));
			checked += 1;
		}
	}
	return checked;
}

describe("the floor's frames", () => {
	it("draws every frame of a job's life as it is drawn afresh: planned, approved, kicked off, passed on, shipped and called", () => {
		const plan = { summary: "", steps: ["Columns", "Export", "Tests"] };
		const csvWaiting = floorJob("export-csv", "awaiting_approval", 2, { captain: "waiting", designer: "idle", builder: "idle", qa: "idle" }, { plan });
		// The pen passes on at the first island, whose tasks the wall shows: from the Builder to QA.
		const darkModeTesting = darkModeJob({ builder: "done", qa: "working" }, {
			pen: "qa",
			tasks: floorTasks("dark-mode", [["Tokens", "designer", "done"], ["Switch", "builder", "done"], ["Tests", "qa", "in_progress"], ["Review", "reviewer", "pending"]]),
		});
		const story: Story = [
			[[darkModeJob()]],
			[planningBesideDarkMode],
			[waitingBesideDarkMode],
			[[csvWaiting, darkModeJob()]],
			[[{ ...exportCsvKicked, plan }, darkModeJob()], [message("export-csv", "captain", "post", { mentions: ["designer"] })]],
			[[{ ...exportCsvRunning, plan }, darkModeJob()]],
			[[{ ...exportCsvRunning, plan }, darkModeTesting]],
			[[{ ...exportCsvShipped, plan }, darkModeBeforeCall], [message("dark-mode", "qa", "post", { mentions: ["reviewer", "builder"] })]],
			[[exportCsvShipped, darkModeCalled]],
			[[{ ...darkModeCalled, phase: "done", pen: undefined }]],
		];
		expect(playThrough(BOARD_CREW, story)).toBeGreaterThan(1_000);
	});

	it("draws every frame of a busy floor as it is drawn afresh: islands going up and going, a crew past the lounge's spots", () => {
		const job = (id: string, day: number, seats: Record<string, "working" | "idle" | "done">) => floorJob(id, "running", day, seats, { pen: Object.keys(seats)[1] });
		const one = job("one", 1, { captain: "working", pm: "working", designer: "idle", builder: "idle" });
		const two = job("two", 2, { captain: "working", writer: "working", data: "idle" });
		const three = job("three", 3, { captain: "working", ops: "working", docs: "idle", qa: "idle" });
		const four = job("four", 4, { captain: "working", pm: "working", designer: "idle", builder: "idle", writer: "idle" });
		const story: Story = [
			[[one]],
			[[one, two]],
			[[one, two, three]],
			[[{ ...one, phase: "done", pen: undefined }, two, three]],
			[[two, { ...three, phase: "cancelled", pen: undefined }]],
			// One job ships as another starts: the new island goes up once the old one has gone.
			[[{ ...two, phase: "done", pen: undefined }, four]],
		];
		expect(playThrough(BIG_CREW, story)).toBeGreaterThan(200);
	});
});
