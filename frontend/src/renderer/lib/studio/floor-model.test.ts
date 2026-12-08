// Fork addition (Crew). Each approved floor board as a case: the jobs and
// seats the board shows in, the places and desks the board draws out.
import { describe, expect, it } from "vitest";
import type { CrewJob, CrewMember, CrewSeat, CrewSeatState, CrewTask } from "../../types/crew";
import { DEFAULT_CREW } from "../crew/crew-fixtures";
import boards from "./floor-boards.json";
import { buildFloor, type FloorModel, type FloorPlace } from "./floor-model";
import { layoutFloor } from "./floor-layout";

const member = (id: string, name: string): CrewMember => ({ id, name, role: "member", look: "gold.planner", description: "", instructions: "", callWhen: [], access: "reads" });
const [captain, designer, builder, qa, reviewer] = DEFAULT_CREW;
const pm = member("pm", "PM");
/** The boards' crew: the PM sits first at the island, then the five defaults' members. */
const BOARD_CREW: CrewMember[] = [captain, pm, designer, builder, qa, reviewer];
const BUSY_CREW: CrewMember[] = [...BOARD_CREW, member("writer", "Writer"), member("data", "Data")];

type SeatSpec = CrewSeatState | Partial<CrewSeat>;

function job(id: string, phase: CrewJob["phase"], day: number, seats: Record<string, SeatSpec>, extra: Partial<CrewJob> = {}): CrewJob {
	const stamp = `2026-12-0${day}T10:00:00.000Z`;
	return {
		id,
		projectId: "ao-demo",
		title: id,
		input: { text: id, links: [] },
		phase,
		seats: Object.entries(seats).map(([memberId, spec]) => ({ memberId, ...(typeof spec === "string" ? { state: spec } : { state: "idle" as const, ...spec }) })),
		tasks: [],
		branch: `crew/${id}`,
		latestSequence: 0,
		createdAt: stamp,
		updatedAt: stamp,
		...extra,
	};
}

function tasks(jobId: string, list: Array<[string, string, CrewTask["state"]]>): CrewTask[] {
	return list.map(([title, assigneeId, state], index) => ({ id: `${jobId}-t${index}`, jobId, title, assigneeId, state, updatedAt: "2026-12-01T10:00:00.000Z" }));
}

/** Dark mode at work, as on the at-work board: the Builder holds the pen, QA is next, the Reviewer is called last. */
const darkMode = (extraSeats: Record<string, SeatSpec> = {}) => job("dark-mode", "running", 1, {
	captain: "working", pm: "idle", designer: "done", builder: "working", qa: "idle", reviewer: { standby: true }, ...extraSeats,
}, {
	pen: "builder",
	tasks: tasks("dark-mode", [["Tokens", "designer", "done"], ["Switch", "builder", "in_progress"], ["Tests", "qa", "pending"], ["Review", "reviewer", "pending"]]),
});

const placeOf = (floor: FloorModel, id: string) => floor.people.find((person) => person.memberId === id)?.place;
const desksOf = (floor: FloorModel, jobId: string) => {
	const island = floor.islands.find((candidate) => candidate.jobId === jobId);
	return island && { head: island.head?.occupant, ...Object.fromEntries(island.desks.map((desk) => [desk.memberId, desk.occupant])) };
};
const at = (floor: FloorModel, id: string) => layoutFloor(floor).people.find((person) => person.memberId === id)?.at;
const island = (jobId: string, slot: number, desk: number | "head"): FloorPlace => ({ kind: "island", jobId, slot, desk });

describe("the at-work board (Studio-Main, Floor-Work, Quick Question)", () => {
	const floor = buildFloor([job("export-csv", "planning", 2, { captain: "working" }), darkMode()], BOARD_CREW);

	it("puts the Captain at the glass room's screen and everyone else at their own desk", () => {
		expect(placeOf(floor, "captain")).toEqual({ kind: "room", jobId: "export-csv", at: "screen" });
		expect(placeOf(floor, "pm")).toEqual(island("dark-mode", 0, 0));
		expect(placeOf(floor, "builder")).toEqual(island("dark-mode", 0, 2));
		expect(placeOf(floor, "reviewer")).toEqual({ kind: "lounge" });
		expect(floor.people.find((person) => person.memberId === "reviewer")).toMatchObject({ standby: true, state: "idle" });
		expect(floor.people.find((person) => person.memberId === "builder")?.holdsPen).toBe(true);
	});

	it("fades the Captain's head desk and leaves the lounging Reviewer's desk empty", () => {
		expect(desksOf(floor, "dark-mode")).toEqual({ head: "away", pm: "here", designer: "here", builder: "here", qa: "here", reviewer: "empty" });
	});

	it("draws them where the board does", () => {
		const first = boards.boardSeats.first;
		for (const role of ["pm", "designer", "builder", "qa"] as const) expect(at(floor, role)).toEqual(first[role]);
		expect(at(floor, "captain")).toEqual(boards.room.present);
		expect(at(floor, "reviewer")).toEqual(boards.lounge.own.reviewer);
	});

	it("lists both jobs on the big screen and Dark mode's tasks on the wall", () => {
		expect(floor.screen.map((row) => [row.jobId, row.status, row.faces, row.steps])).toEqual([
			["dark-mode", "running", ["captain", "designer", "builder"], ["done", "now", "todo", "todo"]],
			["export-csv", "planning", ["captain"], []],
		]);
		expect(floor.stickies.map((note) => [note.title, note.column])).toEqual([["Tokens", "done"], ["Switch", "doing"], ["Tests", "todo"], ["Review", "todo"]]);
		expect(floor).toMatchObject({ foosball: true, startJob: false, room: { jobId: "export-csv", presenter: "captain", table: [] } });
	});
});

describe("the your-yes board", () => {
	const floor = buildFloor([job("export-csv", "awaiting_approval", 2, { captain: "waiting", pm: "done" }), darkMode()], BOARD_CREW);

	it("brings the Captain to your desk with the plan and keeps the PM at the room's table", () => {
		expect(floor.planJobId).toBe("export-csv");
		expect(placeOf(floor, "captain")).toEqual({ kind: "yourDesk", jobId: "export-csv" });
		expect(placeOf(floor, "pm")).toEqual({ kind: "room", jobId: "export-csv", at: "table" });
		expect(floor.room).toMatchObject({ phase: "awaiting_approval", presenter: undefined, table: ["pm"] });
		expect(at(floor, "captain")).toEqual(boards.yourDesk.visitor);
	});

	it("fades both of their island desks", () => {
		expect(desksOf(floor, "dark-mode")).toMatchObject({ head: "away", pm: "away" });
	});
});

describe("the passing-the-pen board", () => {
	const floor = buildFloor([job("export-csv", "planning", 2, { captain: "working", pm: "working" }), darkMode()], BOARD_CREW);

	it("puts the Captain and the PM in the room, planning", () => {
		expect(floor.room).toMatchObject({ presenter: "captain", table: ["pm"] });
		expect(desksOf(floor, "dark-mode")).toMatchObject({ head: "away", pm: "away", builder: "here" });
	});
});

describe("the busy board (Studio-Busy)", () => {
	const jobs = [
		job("offline-mode", "planning", 5, { captain: "working", pm: "working" }),
		job("export-csv", "running", 4, { captain: "working", builder: "idle", qa: "idle" }, { tasks: tasks("export-csv", [["Button", "builder", "done"], ["Export", "builder", "in_progress"], ["Test", "qa", "pending"]]) }),
		job("login-timeout", "running", 3, { captain: "working", builder: "idle", reviewer: "working" }, { tasks: tasks("login-timeout", [["Repro", "builder", "done"], ["Fix", "builder", "done"], ["Review", "reviewer", "in_progress"]]) }),
		job("weekly-digest", "running", 2, { captain: "working", writer: "working", data: "idle" }, { pen: "writer", tasks: tasks("weekly-digest", [["Draft", "writer", "in_progress"], ["Numbers", "data", "pending"], ["Send", "writer", "pending"]]) }),
		darkMode({ reviewer: "idle" }),
	];
	const floor = buildFloor(jobs, BUSY_CREW);

	it("gives the three oldest running jobs the three islands and counts the fourth on the big screen", () => {
		expect(floor.islands.map((row) => [row.jobId, row.slot])).toEqual([["dark-mode", 0], ["weekly-digest", 1], ["login-timeout", 2]]);
		expect(floor.screen.map((row) => [row.jobId, row.offFloor])).toEqual([
			["dark-mode", false], ["weekly-digest", false], ["login-timeout", false], ["export-csv", true], ["offline-mode", false],
		]);
		expect(floor.screen.map((row) => row.faces)).toEqual([
			["captain", "designer", "builder"], ["captain", "writer", "data"], ["captain", "builder", "reviewer"], ["captain", "builder", "qa"], ["captain", "pm"],
		]);
		expect(floor.foosball).toBe(false);
	});

	it("shows everyone once: the pen holds the Builder at Dark mode, work holds the Reviewer at Login timeout", () => {
		expect(placeOf(floor, "builder")).toEqual(island("dark-mode", 0, 2));
		expect(placeOf(floor, "reviewer")).toEqual(island("login-timeout", 2, 1));
		expect(placeOf(floor, "writer")).toEqual(island("weekly-digest", 1, 0));
		expect(floor.room).toMatchObject({ jobId: "offline-mode", presenter: "captain", table: ["pm"] });
		expect(new Set(floor.people.map((person) => person.memberId)).size).toBe(BUSY_CREW.length);
	});

	it("fades exactly the seats the board fades", () => {
		expect(desksOf(floor, "dark-mode")).toEqual({ head: "away", pm: "away", designer: "here", builder: "here", qa: "here", reviewer: "away" });
		expect(desksOf(floor, "weekly-digest")).toEqual({ head: "away", writer: "here", data: "here" });
		expect(desksOf(floor, "login-timeout")).toEqual({ head: "away", builder: "away", reviewer: "here" });
	});

	it("draws the second-row islands where the board does", () => {
		expect(at(floor, "writer")).toEqual(boards.boardSeats.second.writer);
		expect(at(floor, "data")).toEqual(boards.boardSeats.second.data);
		expect(at(floor, "reviewer")).toEqual(boards.boardSeats.third.reviewer);
	});
});

describe("the quiet board (Studio-Quiet)", () => {
	const floor = buildFloor([job("export-csv", "done", 2, { captain: "done", builder: "done" })], BOARD_CREW);

	it("sends everyone to the lounge, each to their own spot, and offers Start a job", () => {
		expect(floor.people.every((person) => person.place.kind === "lounge" && person.state === "free")).toBe(true);
		expect(floor).toMatchObject({ islands: [], room: undefined, screen: [], stickies: [], foosball: true, startJob: true });
		const layout = layoutFloor(floor);
		expect(layout.unplaced).toEqual([]);
		for (const role of ["captain", "designer", "builder", "qa", "reviewer"] as const) expect(at(floor, role)).toEqual(boards.lounge.own[role]);
		expect(at(floor, "pm")).toEqual(boards.lounge.free[0]);
		expect(layout.people.find((person) => person.memberId === "reviewer")?.pose).toBe("sit");
	});
});

describe("islands over time", () => {
	const small = (id: string, day: number) => job(id, "running", day, { captain: "working", builder: "idle" });

	it("keeps a running job at its island when an older job ends", () => {
		const before = buildFloor([small("c", 3), small("b", 2), small("a", 1)], BOARD_CREW);
		expect(before.islands.map((row) => row.jobId)).toEqual(["a", "b", "c"]);
		const after = buildFloor([small("d", 4), small("c", 3), small("b", 2)], BOARD_CREW, before);
		expect(after.islands.map((row) => [row.jobId, row.slot])).toEqual([["d", 0], ["b", 1], ["c", 2]]);
	});

	it("gives a job too big for the free islands none, and its members stand where they have a place", () => {
		const big = job("big", "running", 2, { captain: "working", pm: "idle", designer: "idle", builder: "idle" });
		const floor = buildFloor([big, small("a", 1)], BOARD_CREW, buildFloor([small("a", 1)], BOARD_CREW));
		expect(floor.islands.map((row) => row.jobId)).toEqual(["a"]);
		expect(floor.screen.find((row) => row.jobId === "big")?.offFloor).toBe(true);
		expect(placeOf(floor, "designer")).toEqual({ kind: "lounge" });
		expect(placeOf(floor, "builder")).toEqual(island("a", 0, 0));
	});

	it("starts with the default crew of five at a four-desk island", () => {
		const floor = buildFloor([job("one", "running", 1, { captain: "working", designer: "working", builder: "idle", qa: "idle", reviewer: { standby: true } }, { pen: "designer" })], DEFAULT_CREW);
		expect(floor.islands[0].desks.map((desk) => desk.memberId)).toEqual(["designer", "builder", "qa", "reviewer"]);
		expect(placeOf(floor, "captain")).toEqual(island("one", 0, "head"));
	});
});

describe("members who were removed or added later", () => {
	it("skips a seat whose member left the crew", () => {
		const floor = buildFloor([job("one", "running", 1, { captain: "working", gone: "working", builder: "idle" })], BOARD_CREW);
		expect(floor.islands[0].desks.map((desk) => desk.memberId)).toEqual(["builder"]);
		expect(floor.people.map((person) => person.memberId)).not.toContain("gone");
	});

	it("puts a member with no seat anywhere in the lounge as free", () => {
		const floor = buildFloor([darkMode()], BUSY_CREW);
		expect(floor.people.find((person) => person.memberId === "writer")).toMatchObject({ place: { kind: "lounge" }, state: "free", standby: false });
	});
});
