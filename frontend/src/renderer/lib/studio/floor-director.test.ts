// Fork addition (Crew). The scenes the floor boards animate, found again by
// the director from the moment before and the moment after.
import { describe, expect, it } from "vitest";
import type { CrewRoomMessage } from "../../types/crew";
import { BOARD_CREW, darkModeJob, floorJob } from "../../test/studio-fixtures";
import type { CrewJob } from "../../types/crew";
import boards from "./floor-boards.json";
import { direct, MAX_PLANES, type SceneAction } from "./floor-director";
import { buildFloor } from "./floor-model";
import { corners } from "./floor-paths";

let sequence = 0;
function message(jobId: string, from: string, kind: CrewRoomMessage["kind"], extra: Partial<CrewRoomMessage> = {}): CrewRoomMessage {
	sequence += 1;
	return { id: `m${sequence}`, jobId, sequence, createdAt: "2026-12-08T10:00:00.000Z", author: { kind: "member", memberId: from }, kind, text: "", mentions: [], ...extra };
}

const kinds = (actions: SceneAction[]) => actions.map((action) => action.kind);
const path = (values: readonly (readonly number[])[]) => corners(values.map((value) => [value[0], value[1]] as const));

describe("the director", () => {
	const planning = [floorJob("export-csv", "planning", 2, { captain: "working", pm: "working" }), darkModeJob()];
	const waiting = [floorJob("export-csv", "awaiting_approval", 2, { captain: "waiting", pm: "done" }, { plan: { summary: "", steps: ["One"] } }), darkModeJob()];

	it("plays nothing on the first floor, in a hidden window or with reduced motion", () => {
		const floor = buildFloor(waiting, BOARD_CREW);
		expect(direct({ next: floor, jobs: waiting, messages: [], still: false })).toEqual([]);
		expect(direct({ previous: buildFloor(planning, BOARD_CREW), next: floor, jobs: waiting, messages: [], still: true })).toEqual([]);
	});

	it("walks the plan from the room's screen to your desk, then rings the bell (your yes)", () => {
		const actions = direct({ previous: buildFloor(planning, BOARD_CREW), next: buildFloor(waiting, BOARD_CREW), jobs: waiting, messages: [], still: false });
		expect(kinds(actions)).toEqual(["walk", "bell"]);
		expect(actions[0]).toMatchObject({ memberId: "captain", path: path(boards.routes.yourYes), to: { kind: "yourDesk" } });
		expect(actions[1]).toMatchObject({ jobId: "export-csv", actors: ["captain"] });
	});

	it("puts the plan up and walks the room out to the new island once the user says yes (kickoff)", () => {
		const before = [floorJob("dark-mode", "planning", 1, { captain: "working", pm: "working", designer: "idle", builder: "idle", qa: "idle" })];
		const after = [floorJob("dark-mode", "running", 1, { captain: "working", pm: "idle", designer: "working", builder: "idle", qa: "idle" }, { pen: "designer" })];
		// The approval message may come with a later read of the room: the floors alone are enough.
		const actions = direct({ previous: buildFloor(before, BOARD_CREW), next: buildFloor(after, BOARD_CREW), jobs: after, messages: [], still: false });
		expect(kinds(actions)).toEqual(["kickoff", "walk", "walk", "walk", "walk", "walk"]);
		expect(actions[0].actors).toEqual(["captain", "pm", "designer", "builder", "qa"]);
		const walks = Object.fromEntries(actions.flatMap((action) => action.kind === "walk" ? [[action.memberId, action.path]] : []));
		expect(walks.captain).toEqual(path(boards.routes.kickoff.captain));
		for (const role of ["pm", "designer", "builder", "qa"] as const) expect(walks[role]).toEqual(path(boards.routes.kickoff[role]));
	});

	it("carries the pen to just past the receiver's desk and back (passing the pen)", () => {
		const after = [darkModeJob({ builder: "done", qa: "working" }, { pen: "qa" })];
		const actions = direct({ previous: buildFloor([darkModeJob()], BOARD_CREW), next: buildFloor(after, BOARD_CREW), jobs: after, messages: [], still: false });
		expect(kinds(actions)).toEqual(["pen"]);
		const go = path(boards.routes.passThePen);
		expect(actions[0]).toMatchObject({ from: "builder", to: "qa", actors: ["builder"], path: [...go, ...go.slice(0, -1).reverse()] });
	});

	it("flies a plane per @mention, drops repeats and keeps the newest three", () => {
		const floor = buildFloor([darkModeJob()], BOARD_CREW);
		const posts = [
			message("dark-mode", "builder", "post", { mentions: ["qa"] }),
			message("dark-mode", "designer", "post", { mentions: ["builder", "pm"] }),
			message("dark-mode", "builder", "post", { mentions: ["qa", "builder", "ghost"] }),
			message("dark-mode", "qa", "post", { mentions: ["designer"] }),
		];
		const actions = direct({ previous: floor, next: floor, jobs: [darkModeJob()], messages: posts, still: false });
		expect(actions.map((action) => action.kind === "plane" && `${action.from}>${action.to}`)).toEqual(["designer>pm", "builder>qa", "qa>designer"]);
		expect(actions).toHaveLength(MAX_PLANES);
	});

	it("celebrates a shipped island before its crew leaves, takes it away once they have, and lets a cancelled one go quietly", () => {
		const running = [darkModeJob()];
		const shipped = [darkModeJob({}, { phase: "done" })];
		const cancelled = [darkModeJob({}, { phase: "cancelled" })];
		const previous = buildFloor(running, BOARD_CREW);
		const party = direct({ previous, next: buildFloor(shipped, BOARD_CREW), jobs: shipped, messages: [], still: false });
		expect(party[0]).toMatchObject({ kind: "shipped", jobId: "dark-mode", actors: ["captain", "pm", "designer", "builder", "qa"] });
		expect(kinds(party).slice(1, -1).every((kind) => kind === "walk" || kind === "arrive")).toBe(true);
		expect(party[party.length - 1]).toMatchObject({ kind: "islandGone", jobId: "dark-mode" });
		const quiet = kinds(direct({ previous, next: buildFloor(cancelled, BOARD_CREW), jobs: cancelled, messages: [], still: false }));
		expect(quiet).not.toContain("shipped");
		expect(quiet).not.toContain("islandGone");
	});

	it("lets a member arrive without a walk where no board walks (into the lounge)", () => {
		const shipped = [darkModeJob({}, { phase: "done" })];
		const actions = direct({ previous: buildFloor([darkModeJob()], BOARD_CREW), next: buildFloor(shipped, BOARD_CREW), jobs: shipped, messages: [], still: false });
		expect(actions.find((action) => action.kind !== "shipped" && action.actors[0] === "designer")).toMatchObject({ kind: "arrive", to: { kind: "lounge" } });
	});

	it("makes a plane's member wait for it to land", () => {
		const floor = buildFloor([darkModeJob()], BOARD_CREW);
		const actions = direct({ previous: floor, next: floor, jobs: [darkModeJob()], messages: [message("dark-mode", "builder", "post", { mentions: ["qa"] })], still: false });
		expect(actions[0].actors).toEqual(["builder", "qa"]);
	});

	it("gives every action its actors, so a member does one thing at a time", () => {
		const actions = direct({ previous: buildFloor(planning, BOARD_CREW), next: buildFloor(waiting, BOARD_CREW), jobs: waiting, messages: [message("export-csv", "pm", "post", { mentions: ["captain"] })], still: false });
		for (const action of actions) expect(action.actors.length).toBeGreaterThan(0);
	});
});

describe("the director on the edge boards", () => {
	const DEFAULTS = BOARD_CREW.filter((member) => member.id !== "pm");
	const play = (before: CrewJob[], after: CrewJob[], messages: CrewRoomMessage[] = []) =>
		direct({ previous: buildFloor(before, DEFAULTS), next: buildFloor(after, DEFAULTS), jobs: after, messages, still: false });
	const walksOf = (actions: SceneAction[]) => Object.fromEntries(actions.flatMap((action) => action.kind === "walk" ? [[action.memberId, action.path]] : []));
	const exportRunning = floorJob("export-csv", "running", 2, { captain: "working", designer: "done", builder: "done", qa: "working" }, { pen: "qa" });

	it("puts the island up at the yes and walks the room and the Captain to the second row, past the Builder holding Dark mode's pen (kickoff to the second row)", () => {
		const waiting = floorJob("export-csv", "awaiting_approval", 2, { captain: "waiting", designer: "idle", builder: "idle", qa: "idle" });
		const kicked = floorJob("export-csv", "running", 2, { captain: "working", designer: "working", builder: "idle", qa: "idle" }, { pen: "designer" });
		const actions = play([waiting, darkModeJob()], [kicked, darkModeJob()]);
		expect(kinds(actions)).toEqual(["kickoff", "walk", "walk", "walk"]);
		// The whole second row fills the floor: the foosball table packs away as the island goes up.
		expect(actions[0]).toMatchObject({ jobId: "export-csv", foosball: false, actors: ["designer", "qa"] });
		const walks = walksOf(actions);
		for (const role of ["captain", "designer", "qa"] as const) expect(walks[role]).toEqual(path(boards.routes.kickoffRow2[role]));
		expect(walks.builder).toBeUndefined();
	});

	it("celebrates, walks the crew back the shorter way, then takes the island away (back to the other job)", () => {
		const shipped = { ...exportRunning, phase: "done" as const, pen: undefined };
		const actions = play([exportRunning, darkModeJob()], [shipped, darkModeJob()]);
		expect(kinds(actions)).toEqual(["shipped", "walk", "walk", "walk", "islandGone"]);
		expect(actions[0]).toMatchObject({ jobId: "export-csv", actors: ["captain", "designer", "qa"] });
		const walks = walksOf(actions);
		for (const role of ["captain", "designer", "qa"] as const) expect(walks[role]).toEqual(path(boards.routes.backToRow1[role]));
		// The foosball table comes back once the island has gone.
		expect(actions[4]).toMatchObject({ jobId: "export-csv", foosball: true, actors: ["captain", "designer", "qa"] });
	});

	it("lets the Reviewer appear at its desk when a second-row island blocks the way out of the lounge", () => {
		const onSofa = darkModeJob({ builder: "done", qa: "done" }, { pen: undefined });
		const called = darkModeJob({ designer: "done", builder: "done", qa: "done", reviewer: "working" }, { pen: undefined });
		const half = floorJob("half", "running", 2, { captain: "working", designer: "idle" });
		const actions = play([half, onSofa], [half, called], [message("dark-mode", "captain", "post", { mentions: ["reviewer"] })]);
		expect(actions.find((action) => action.actors[0] === "reviewer" && action.kind !== "plane")).toMatchObject({ kind: "arrive", memberId: "reviewer" });
	});

	it("flies the Captain's call to the Reviewer on the sofa, then walks it to its desk (called last)", () => {
		const called = darkModeJob({ designer: "done", builder: "done", qa: "done", reviewer: "working" }, { pen: undefined });
		const call = message("dark-mode", "captain", "post", { mentions: ["reviewer"] });
		const actions = play([darkModeJob({ builder: "done", qa: "done" }, { pen: undefined })], [called], [call]);
		expect(kinds(actions)).toEqual(["plane", "walk"]);
		expect(actions[0]).toMatchObject({ from: "captain", to: "reviewer", actors: ["captain", "reviewer"] });
		expect(walksOf(actions).reviewer).toEqual(path(boards.routes.calledFromSofa.reviewer));
	});
});
