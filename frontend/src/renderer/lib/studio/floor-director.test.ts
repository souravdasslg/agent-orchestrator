// Fork addition (Crew). The scenes the floor boards animate, found again by
// the director from the moment before and the moment after.
import { describe, expect, it } from "vitest";
import { DEFAULT_CREW } from "../crew/crew-fixtures";
import type { CrewJob, CrewMember, CrewRoomMessage } from "../../types/crew";
import {
	BIG_CREW, BOARD_CREW, BUSY_CREW, darkModeBeforeCall, darkModeCalled, darkModeJob, exportCsvKicked, exportCsvRunning, exportCsvShipped, exportCsvWaiting, floorChange, floorJob, message,
	planningBesideDarkMode as planning, waitingBesideDarkMode as waiting,
} from "../../test/studio-fixtures";
import boards from "./floor-boards.json";
import { direct, MAX_PLANES, type Move, playOrder, roomsBehind, type SceneAction, takeUnread } from "./floor-director";
import type { GridPoint } from "./floor-layout";
import { buildFloor } from "./floor-model";
import { corners } from "./floor-paths";

const kinds = (actions: SceneAction[]) => actions.map((action) => action.kind);
const path = (values: readonly (readonly number[])[]) => corners(values.map((value) => [value[0], value[1]] as const));
const walksOf = (actions: SceneAction[]) => Object.fromEntries(actions.flatMap((action) => action.kind === "walk" ? [[action.memberId, action.path]] : []));
/** What the director plays between a crew's jobs before and after, with the room messages posted in between. */
const play = (crew: readonly CrewMember[], before: CrewJob[], after: CrewJob[], messages: CrewRoomMessage[] = []) => floorChange(crew, before, after, messages).actions;

describe("the director", () => {
	it("plays nothing on the first floor, in a hidden window or with reduced motion", () => {
		const floor = buildFloor(waiting, BOARD_CREW);
		expect(direct({ next: floor, jobs: waiting, messages: [], still: false })).toEqual([]);
		expect(direct({ previous: buildFloor(planning, BOARD_CREW), next: floor, jobs: waiting, messages: [], still: true })).toEqual([]);
	});

	it("walks the plan from the room's screen to your desk, then rings the bell (your yes)", () => {
		const actions = play(BOARD_CREW, planning, waiting);
		expect(kinds(actions)).toEqual(["walk", "bell"]);
		expect(actions[0]).toMatchObject({ memberId: "captain", path: path(boards.routes.yourYes), to: { kind: "yourDesk" } });
		expect(actions[1]).toMatchObject({ jobId: "export-csv", actors: ["captain"] });
	});

	it("puts the plan up and walks the room out to the new island once the user says yes (kickoff)", () => {
		const before = [floorJob("dark-mode", "planning", 1, { captain: "working", pm: "working", designer: "idle", builder: "idle", qa: "idle" })];
		const after = [floorJob("dark-mode", "running", 1, { captain: "working", pm: "idle", designer: "working", builder: "idle", qa: "idle" }, { pen: "designer" })];
		// The approval message may come with a later read of the room: the floors alone are enough.
		const actions = play(BOARD_CREW, before, after);
		// The island goes up at the yes; the plan goes up with the room still in it.
		expect(kinds(actions)).toEqual(["islandUp", "kickoff", "walk", "walk", "walk", "walk", "walk"]);
		expect(actions[1].actors).toEqual(["captain", "pm", "designer", "builder", "qa"]);
		const walks = walksOf(actions);
		expect(walks.captain).toEqual(path(boards.routes.kickoff.captain));
		for (const role of ["pm", "designer", "builder", "qa"] as const) expect(walks[role]).toEqual(path(boards.routes.kickoff[role]));
	});

	it("carries the pen to just past the receiver's desk and back (passing the pen)", () => {
		const after = [darkModeJob({ builder: "done", qa: "working" }, { pen: "qa" })];
		const actions = play(BOARD_CREW, [darkModeJob()], after);
		expect(kinds(actions)).toEqual(["pen"]);
		const go = path(boards.routes.passThePen);
		expect(actions[0]).toMatchObject({ from: "builder", to: "qa", actors: ["builder"], path: go });
	});

	it("flies a plane per @mention, drops repeats and keeps the newest three", () => {
		const posts = [
			message("dark-mode", "builder", "post", { mentions: ["qa"] }),
			message("dark-mode", "designer", "post", { mentions: ["builder", "pm"] }),
			message("dark-mode", "builder", "post", { mentions: ["qa", "builder", "ghost"] }),
			message("dark-mode", "qa", "post", { mentions: ["designer"] }),
		];
		const actions = play(BOARD_CREW, [darkModeJob()], [darkModeJob()], posts);
		expect(actions.map((action) => action.kind === "plane" && `${action.from}>${action.to}`)).toEqual(["designer>pm", "builder>qa", "qa>designer"]);
		expect(actions).toHaveLength(MAX_PLANES);
	});

	it("celebrates a shipped island before its crew leaves and takes it away once they have; a cancelled one just goes", () => {
		const running = [darkModeJob()];
		const party = play(BOARD_CREW, running, [darkModeJob({}, { phase: "done" })]);
		expect(party[0]).toMatchObject({ kind: "shipped", jobId: "dark-mode", actors: ["captain", "pm", "designer", "builder", "qa"] });
		expect(kinds(party).slice(1, -1).every((kind) => kind === "walk" || kind === "arrive")).toBe(true);
		expect(party[party.length - 1]).toMatchObject({ kind: "islandGone", jobId: "dark-mode", actors: ["captain", "pm", "designer", "builder", "qa"] });
		const quiet = kinds(play(BOARD_CREW, running, [darkModeJob({}, { phase: "cancelled" })]));
		expect(quiet).not.toContain("shipped");
		expect(quiet.slice(0, -1).every((kind) => kind === "walk" || kind === "arrive")).toBe(true);
		expect(quiet[quiet.length - 1]).toBe("islandGone");
	});

	it("lets a member arrive without a walk where no board walks (into the lounge)", () => {
		const actions = play(BOARD_CREW, [darkModeJob()], [darkModeJob({}, { phase: "done" })]);
		expect(actions.find((action) => action.kind !== "shipped" && action.actors[0] === "designer")).toMatchObject({ kind: "arrive", to: { kind: "lounge" } });
	});

	it("makes a plane's member wait for it to land", () => {
		const actions = play(BOARD_CREW, [darkModeJob()], [darkModeJob()], [message("dark-mode", "builder", "post", { mentions: ["qa"] })]);
		expect(actions[0].actors).toEqual(["builder", "qa"]);
	});

	it("gives every action its actors, so a member does one thing at a time", () => {
		const actions = play(BOARD_CREW, planning, waiting, [message("export-csv", "pm", "post", { mentions: ["captain"] })]);
		for (const action of actions) expect(action.actors.length).toBeGreaterThan(0);
	});
});

describe("the director on the edge boards", () => {
	const call = () => message("dark-mode", "captain", "post", { mentions: ["reviewer"] });

	it("puts the island up at the yes and walks the room and the Captain to the second row, past the Builder holding Dark mode's pen (kickoff to the second row)", () => {
		const actions = play(DEFAULT_CREW, [exportCsvWaiting, darkModeJob()], [exportCsvKicked, darkModeJob()]);
		expect(kinds(actions)).toEqual(["islandUp", "kickoff", "walk", "walk", "walk"]);
		expect(actions[1]).toMatchObject({ jobId: "export-csv", slot: 3, table: ["designer", "qa"], holder: "designer", actors: ["designer", "qa"] });
		const walks = walksOf(actions);
		for (const role of ["captain", "designer", "qa"] as const) expect(walks[role]).toEqual(path(boards.routes.kickoffRow2[role]));
		expect(walks.builder).toBeUndefined();
	});

	it("celebrates, walks the crew back the shorter way, then takes the island away (back to the other job)", () => {
		const actions = play(DEFAULT_CREW, [exportCsvRunning, darkModeJob()], [exportCsvShipped, darkModeJob()]);
		expect(kinds(actions)).toEqual(["shipped", "walk", "walk", "walk", "islandGone"]);
		expect(actions[0]).toMatchObject({ jobId: "export-csv", actors: ["captain", "designer", "qa"] });
		const walks = walksOf(actions);
		for (const role of ["captain", "designer", "qa"] as const) expect(walks[role]).toEqual(path(boards.routes.backToRow1[role]));
		expect(actions[4]).toMatchObject({ jobId: "export-csv", actors: ["captain", "designer", "qa"] });
	});

	it("lets the Reviewer appear at its desk when a second-row island blocks the way out of the lounge", () => {
		const half = floorJob("half", "running", 2, { captain: "working", designer: "idle" });
		const actions = play(DEFAULT_CREW, [half, darkModeBeforeCall], [half, darkModeCalled], [call()]);
		expect(actions.find((action) => action.actors[0] === "reviewer" && action.kind !== "plane")).toMatchObject({ kind: "arrive", memberId: "reviewer" });
	});

	it("flies the Captain's call to the Reviewer on the sofa, then walks it to its desk (called last)", () => {
		const actions = play(DEFAULT_CREW, [darkModeBeforeCall], [darkModeCalled], [call()]);
		expect(kinds(actions)).toEqual(["plane", "walk"]);
		expect(actions[0]).toMatchObject({ from: "captain", to: "reviewer", actors: ["captain", "reviewer"] });
		expect(walksOf(actions).reviewer).toEqual(path(boards.routes.calledFromSofa.reviewer));
	});
});

describe("the director where no board draws the moment", () => {
	it("walks members off either sofa seat when desks free up at their island", () => {
		const seats = { captain: "working", pm: "idle", designer: "idle", builder: "idle", qa: "idle", reviewer: "idle", writer: "working", data: "working" } as const;
		const { qa: _qa, reviewer: _reviewer, ...fewer } = seats;
		const actions = play(BUSY_CREW, [floorJob("big", "running", 1, seats)], [floorJob("big", "running", 1, fewer)]);
		expect(actions.filter((action) => action.kind === "walk").map((action) => action.actors[0])).toEqual(["writer", "data"]);
	});

	it("puts a sofa job's island up where a shipped one has gone, then brings its crew over", () => {
		const first = floorJob("a", "running", 1, { captain: "working", pm: "idle", designer: "idle" });
		const second = floorJob("b", "running", 2, { captain: "working", builder: "idle" });
		const third = floorJob("c", "running", 3, { captain: "working", qa: "idle" });
		const fromSofa = floorJob("d", "running", 4, { captain: "working", writer: "working" });
		const actions = play(BUSY_CREW, [first, second, third, fromSofa], [first, { ...second, phase: "done" }, third, fromSofa]);
		// The Builder leaves for the lounge; b's island goes; d's goes up in its place; then the Captain and the Writer come over.
		expect(kinds(actions)).toEqual(["shipped", "arrive", "islandGone", "islandUp", "walk", "arrive"]);
		expect(actions[2]).toMatchObject({ jobId: "b", actors: ["builder"] });
		expect(actions[3]).toMatchObject({ jobId: "d", actors: ["captain", "writer", "builder"] });
		expect(actions[4]).toMatchObject({ memberId: "captain", to: { kind: "island", jobId: "d", desk: "head" } });
		// A second-row island stands in front of the lounge, so the Writer comes from the sofa without a walk.
		expect(actions[5]).toMatchObject({ memberId: "writer", to: { kind: "island", jobId: "d", slot: 1 } });
	});

	it("leaves everyone who stays in the lounge where they stand when someone leaves it", () => {
		const actions = play(BIG_CREW, [], [floorJob("one", "running", 1, { captain: "working", pm: "working" })]);
		// Writer and Data don't move; Ops steps out of the chip into the PM's spot once the PM has left it.
		expect(actions.map((action) => [action.kind, action.actors[0]])).toEqual([["islandUp", "captain"], ["arrive", "captain"], ["arrive", "pm"], ["arrive", "ops"]]);
		expect(actions[3].actors).toEqual(["ops", "pm"]);
	});

	it("has a member stepping into a spot wait for the one leaving it, right after them", () => {
		const one = (seats: Record<string, "working">) => floorJob("one", "running", 1, { captain: "working", ...seats });
		const actions = play(BIG_CREW, [one({})], [one({ pm: "working" })]);
		expect(actions.map((action) => [action.kind, action.actors])).toEqual([["arrive", ["pm"]], ["arrive", ["ops", "pm"]]]);
	});

	it("lets a member leaving a shipped island take the sofa seat of one joining a new island without waiting, as its island can't wait for them", () => {
		const a = floorJob("a", "running", 1, { captain: "working", pm: "idle", designer: "idle" });
		const b = floorJob("b", "running", 2, { captain: "working", builder: "working" });
		const c = floorJob("c", "running", 3, { captain: "working", qa: "idle" });
		const d = floorJob("d", "running", 4, { captain: "working", writer: "working" });
		const e = floorJob("e", "running", 5, { captain: "working", builder: "working" });
		const actions = play(BUSY_CREW, [a, b, c, d, e], [a, { ...b, phase: "done" }, c, d, e]);
		expect(actions.map((action) => [action.kind, action.actors])).toEqual([
			["shipped", ["builder"]],
			["arrive", ["builder"]],
			["islandGone", ["builder"]],
			["islandUp", ["captain", "writer", "builder"]],
			["walk", ["captain"]],
			// The Writer's desk at d is the one the Builder left.
			["arrive", ["writer", "builder"]],
		]);
	});
});

describe("the director's play order", () => {
	const arrive = (memberId: string): Move => ({ kind: "arrive", memberId, to: { kind: "lounge" }, actors: [memberId] });
	/** Moves from spot to spot, in the order given; the order played, with each step's actors. */
	const order = (spots: Record<string, [from: GridPoint, to: GridPoint]>, islands: { gone?: string[]; up?: string[] } = {}) => {
		const ids = Object.keys(spots);
		const gone = islands.gone ? [{ jobId: "gone", slot: 1, actors: islands.gone }] : [];
		const up = islands.up ? [{ jobId: "up", slot: 1, crew: islands.up, after: islands.gone ?? [] }] : [];
		const steps = playOrder(
			new Map(ids.map((memberId) => [memberId, arrive(memberId)])),
			gone,
			up,
			new Set(islands.up),
			new Map(ids.map((memberId) => [memberId, spots[memberId][0]])),
			new Map(ids.map((memberId) => [memberId, spots[memberId][1]])),
		);
		return steps.map((step) => `${step.kind === "arrive" ? step.memberId : step.kind}:${step.actors.join("+")}`);
	};

	it("plays a member taking a spot after the one leaving it, whichever was added first", () => {
		expect(order({ ops: [[0, 0], [1, 1]], pm: [[1, 1], [2, 2]] })).toEqual(["pm:pm", "ops:ops+pm"]);
	});

	it("lets the first of two trading places go without waiting", () => {
		expect(order({ a: [[0, 0], [1, 1]], b: [[1, 1], [0, 0]] })).toEqual(["a:a", "b:b+a"]);
		expect(order({ b: [[1, 1], [0, 0]], a: [[0, 0], [1, 1]] })).toEqual(["b:b", "a:a+b"]);
	});

	it("moves a gone island's crew before it goes and a new island's crew once it is up, the one leaving for a joiner's spot without waiting for them", () => {
		const trade = { writer: [[0, 0], [1, 1]] as [GridPoint, GridPoint], builder: [[1, 1], [0, 0]] as [GridPoint, GridPoint] };
		const played = ["builder:builder", "islandGone:builder", "islandUp:writer+builder", "writer:writer+builder"];
		expect(order(trade, { gone: ["builder"], up: ["writer"] })).toEqual(played);
		expect(order({ builder: trade.builder, writer: trade.writer }, { gone: ["builder"], up: ["writer"] })).toEqual(played);
	});
});

describe("the rooms the floor reads", () => {
	const at = (minute: number, jobId: string, sequence: number): CrewRoomMessage => ({ ...message(jobId, "qa", "post"), sequence, createdAt: `2026-12-08T10:0${minute}:00.000Z` });

	it("gives what each room posted after the newest read and since the floor came on screen, oldest first", () => {
		const since = "2026-12-08T10:02:00.000Z";
		const csv = [at(1, "csv", 1), at(3, "csv", 2), at(6, "csv", 3)];
		const dark = [at(4, "dark", 1)];
		expect(takeUnread(new Map(), new Map([["csv", csv], ["dark", dark]]), since)).toEqual([csv[1], dark[0], csv[2]]);
		expect(takeUnread(new Map([["csv", 2]]), new Map([["csv", csv], ["dark", undefined]]), since)).toEqual([csv[2]]);
	});

	it("marks what it takes as read in each room, so it is taken once", () => {
		const since = "2026-12-08T10:02:00.000Z";
		const csv = [at(1, "csv", 1), at(3, "csv", 2)];
		const read = new Map<string, number>();
		expect(takeUnread(read, new Map([["csv", csv], ["dark", undefined]]), since)).toEqual([csv[1]]);
		expect(read).toEqual(new Map([["csv", 2]]));
		const later = [...csv, at(5, "csv", 3)];
		expect(takeUnread(read, new Map([["csv", later]]), since)).toEqual([later[2]]);
		expect(takeUnread(read, new Map([["csv", later]]), since)).toEqual([]);
	});

	it("is behind while a loaded room lacks a message its job reports, and not while it is still loading", () => {
		const job = floorJob("csv", "running", 2, { captain: "working" }, { latestSequence: 2 });
		expect(roomsBehind([job], new Map([["csv", [at(1, "csv", 1)]]]))).toBe(true);
		expect(roomsBehind([job], new Map([["csv", [at(1, "csv", 1), at(2, "csv", 2)]]]))).toBe(false);
		expect(roomsBehind([job], new Map([["csv", undefined]]))).toBe(false);
	});
});
