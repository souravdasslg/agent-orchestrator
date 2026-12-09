// Fork addition (Crew). Each approved floor board as a case: the jobs and
// seats the board shows in, the places and desks the board draws out.
import { describe, expect, it } from "vitest";
import { DEFAULT_CREW } from "../crew/crew-fixtures";
import type { CrewJob } from "../../types/crew";
import {
	BIG_CREW, BOARD_CREW, BUSY_CREW, darkModeCalled, darkModeJob as darkMode, exportCsvKicked, exportCsvRunning, exportCsvShipped, exportCsvWaiting, floorJob as job, floorTasks as tasks,
} from "../../test/studio-fixtures";
import boards from "./floor-boards.json";
import { buildFloor, SCREEN_ROWS, type FloorModel, type FloorPlace } from "./floor-model";
import { distance, layoutFloor, MIN_APART, type FloorLayout } from "./floor-layout";

const placeOf = (floor: FloorModel, id: string) => floor.people.find((person) => person.memberId === id)?.place;
const desksOf = (floor: FloorModel, jobId: string) => {
	const island = floor.islands.find((candidate) => candidate.jobId === jobId);
	return island && { head: island.head?.occupant, ...Object.fromEntries(island.desks.map((desk) => [desk.memberId, desk.occupant])) };
};
const at = (floor: FloorModel, id: string, shown?: FloorLayout) => layoutFloor(floor, shown).people.find((person) => person.memberId === id)?.at;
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

	it("marks QA Next, the pen's next stop, as the board's tag does", () => {
		expect(floor.people.filter((person) => person.next).map((person) => person.memberId)).toEqual(["qa"]);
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

	it("gives the three oldest running jobs the three islands and fades the fourth's faces on the big screen", () => {
		expect(floor.islands.map((row) => [row.jobId, row.slot])).toEqual([["dark-mode", 0], ["weekly-digest", 1], ["login-timeout", 2]]);
		expect(floor.screen.map((row) => [row.jobId, row.faded])).toEqual([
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

	it("gives a job too big for the free islands none, and its members work from the sofa or stand where they have a place", () => {
		const big = job("big", "running", 3, { captain: "working", pm: "idle", designer: "idle", builder: "idle" });
		const half = job("b", "running", 2, { captain: "working", qa: "idle" });
		const floor = buildFloor([big, half, small("a", 1)], BOARD_CREW, buildFloor([half, small("a", 1)], BOARD_CREW));
		expect(floor.islands.map((row) => [row.jobId, row.slot])).toEqual([["a", 0], ["b", 1]]);
		expect(floor.screen.find((row) => row.jobId === "big")?.faded).toBe(true);
		expect(floor.people.find((person) => person.memberId === "designer")).toMatchObject({ place: { kind: "lounge", jobId: "big" }, state: "idle" });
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

const FIVE_NO_PM = DEFAULT_CREW.filter((member) => member.id !== "pm");

describe("two jobs, one crew (Edge-Two-Jobs)", () => {
	const floor = buildFloor([exportCsvRunning, darkMode()], FIVE_NO_PM);

	it("keeps Dark mode in the first row and gives Export CSV's three desks the whole second row", () => {
		expect(floor.islands.map((row) => [row.jobId, row.slot, row.desks.length])).toEqual([["dark-mode", 0, 4], ["export-csv", 3, 3]]);
		expect(floor.foosball).toBe(false);
	});

	it("seats everyone once and fades their other desk, with the Reviewer called last on the sofa", () => {
		expect(desksOf(floor, "dark-mode")).toEqual({ head: "away", designer: "away", builder: "here", qa: "away", reviewer: "empty" });
		expect(desksOf(floor, "export-csv")).toEqual({ head: "here", designer: "here", builder: "away", qa: "here" });
		const seats = boards.boardSeats.wholeSecondRow;
		for (const role of ["captain", "designer", "qa"] as const) expect(at(floor, role)).toEqual(seats[role]);
		expect(at(floor, "builder")).toEqual(boards.boardSeats.firstRowNoPm.builder);
		expect(at(floor, "reviewer")).toEqual(boards.lounge.own.reviewer);
		expect(floor.screen.map((row) => [row.jobId, row.faces, row.steps])).toEqual([
			["dark-mode", ["captain", "designer", "builder"], ["done", "now", "todo", "todo"]],
			["export-csv", ["captain", "designer", "builder"], ["done", "done", "now"]],
		]);
	});
});

describe("kickoff to the second row (Edge-Kickoff-Row2)", () => {
	it("seats the Designer and QA at the room's table while the Builder keeps Dark mode's pen, with the foosball table out", () => {
		const floor = buildFloor([exportCsvWaiting, darkMode()], FIVE_NO_PM);
		expect(placeOf(floor, "captain")).toEqual({ kind: "yourDesk", jobId: "export-csv" });
		expect(floor.room).toMatchObject({ jobId: "export-csv", presenter: undefined, table: ["designer", "qa"] });
		expect(placeOf(floor, "builder")).toEqual(island("dark-mode", 0, 1));
		const atTable = layoutFloor(floor).people.filter((person) => ["designer", "qa"].includes(person.memberId));
		expect(atTable.map((person) => person.at)).toEqual(boards.room.seats.slice(0, 2));
		expect(atTable.map((person) => person.pose)).toEqual(["sit", "sit"]);
		expect(floor.foosball).toBe(true);
	});

	it("puts Export CSV's island across the second row at the yes, with the Designer holding its pen, and packs the foosball table away", () => {
		const floor = buildFloor([exportCsvKicked, darkMode()], FIVE_NO_PM);
		expect(floor.islands.map((row) => [row.jobId, row.slot, row.pen])).toEqual([["dark-mode", 0, "builder"], ["export-csv", 3, "designer"]]);
		expect(floor.foosball).toBe(false);
		expect(desksOf(floor, "export-csv")).toEqual({ head: "here", designer: "here", builder: "away", qa: "here" });
		expect(placeOf(floor, "builder")).toEqual(island("dark-mode", 0, 1));
		// The Builder edits Dark mode, so the pen goes on to QA, as the board's tag says.
		expect(floor.people.filter((person) => person.next).map((person) => person.memberId)).toEqual(["qa"]);
	});
});

describe("back to the other job, then called last (Edge-Back, Edge-Called)", () => {
	it("brings Export CSV's crew back to their Dark mode desks once it ships, with the Reviewer still on the sofa", () => {
		const floor = buildFloor([exportCsvShipped, darkMode()], FIVE_NO_PM);
		expect(floor.islands.map((row) => row.jobId)).toEqual(["dark-mode"]);
		expect(desksOf(floor, "dark-mode")).toEqual({ head: "here", designer: "here", builder: "here", qa: "here", reviewer: "empty" });
		expect(floor.people.find((person) => person.memberId === "reviewer")).toMatchObject({ place: { kind: "lounge" }, standby: true });
		expect(floor.foosball).toBe(true);
	});

	it("seats the Reviewer at its own desk once called", () => {
		const floor = buildFloor([exportCsvShipped, darkModeCalled], FIVE_NO_PM);
		expect(placeOf(floor, "reviewer")).toEqual(island("dark-mode", 0, 3));
		expect(at(floor, "reviewer")).toEqual(boards.boardSeats.firstRowNoPm.reviewer);
		expect(floor.screen[0].steps).toEqual(["done", "done", "done", "now"]);
	});
});


describe("a full house (Edge-Full-House)", () => {
	const jobs: CrewJob[] = [
		job("onboarding", "running", 1, { captain: "working", pm: "working", designer: "idle", builder: "idle", qa: "idle", writer: "idle", docs: "working" }, {
			pen: "pm", tasks: tasks("onboarding", [["Brief", "pm", "done"], ["Screens", "designer", "in_progress"], ["Tests", "qa", "pending"], ["Copy", "writer", "pending"]]),
		}),
		job("weekly-digest", "running", 2, { captain: "working", writer: "idle", ops: "working" }, { pen: "ops", tasks: tasks("weekly-digest", [["Draft", "writer", "done"], ["Numbers", "ops", "in_progress"], ["Send", "writer", "pending"]]) }),
		job("login-timeout", "running", 3, { captain: "working", builder: "working", reviewer: "working" }, { pen: "builder", tasks: tasks("login-timeout", [["Repro", "builder", "done"], ["Fix", "builder", "done"], ["Review", "reviewer", "in_progress"]]) }),
		job("search", "running", 4, { captain: "working", data: "working" }, { pen: "data", tasks: tasks("search", [["Index", "data", "in_progress"], ["Query", "data", "pending"], ["Rank", "data", "pending"]]) }),
		job("export-csv", "running", 5, { captain: "working", qa: "idle", builder: "idle" }, { tasks: tasks("export-csv", [["Button", "builder", "done"], ["Export", "builder", "pending"], ["Test", "qa", "pending"]]) }),
		job("tags", "running", 6, { captain: "working", builder: "idle" }),
		job("offline-mode", "planning", 7, { captain: "working", pm: "working" }),
	];
	const floor = buildFloor([...jobs].reverse(), BIG_CREW);

	it("gives the oldest job, six desks long, the first row with its first five, and the second row's halves to the next two", () => {
		expect(floor.islands.map((row) => [row.jobId, row.slot])).toEqual([["onboarding", 0], ["weekly-digest", 1], ["login-timeout", 2]]);
		expect(desksOf(floor, "onboarding")).toEqual({ head: "away", pm: "here", designer: "here", builder: "away", qa: "here", writer: "away" });
		for (const role of ["pm", "designer", "qa"] as const) expect(at(floor, role)).toEqual(boards.boardSeats.fullHouse[role]);
		expect(floor.foosball).toBe(false);
	});

	it("puts Onboarding's sixth and Search's Data to work on the sofa, Data with Search's pen", () => {
		expect(floor.people.find((person) => person.memberId === "data")).toMatchObject({ place: { kind: "lounge", jobId: "search" }, state: "working", holdsPen: true });
		expect(floor.people.find((person) => person.memberId === "docs")).toMatchObject({ place: { kind: "lounge", jobId: "onboarding" }, state: "working", holdsPen: false });
		expect(at(floor, "data")).toEqual(boards.boardSeats.fullHouse.data);
		expect(at(floor, "docs")).toEqual(boards.boardSeats.fullHouse.docs);
		expect(layoutFloor(floor).people.filter((person) => ["data", "docs"].includes(person.memberId)).every((person) => person.pose === "sit")).toBe(true);
	});

	it("lists five jobs on the big screen, then +2 more, with island-less jobs' faces faded", () => {
		expect(floor.screen).toHaveLength(SCREEN_ROWS);
		expect(floor.screenMore).toBe(2);
		expect(floor.screen.map((row) => [row.jobId, row.faces, row.steps, row.faded])).toEqual([
			["onboarding", ["captain", "pm", "designer"], ["done", "now", "todo", "todo"], false],
			["weekly-digest", ["captain", "writer", "ops"], ["done", "now", "todo"], false],
			["login-timeout", ["captain", "builder", "reviewer"], ["done", "done", "now"], false],
			["search", ["captain", "data"], ["now", "todo", "todo"], true],
			["export-csv", ["captain", "builder", "qa"], ["done", "todo", "todo"], true],
		]);
	});

	it("keeps the Captain planning Offline mode in the room and Onboarding's tasks on the wall", () => {
		expect(floor.room).toMatchObject({ jobId: "offline-mode", presenter: "captain", table: [] });
		expect(floor.stickies.map((note) => [note.title, note.column])).toEqual([["Brief", "done"], ["Screens", "doing"], ["Tests", "todo"], ["Copy", "todo"]]);
	});
});

describe("a big crew, quiet (Edge-Big-Crew)", () => {
	it("fills the quiet board's spots, then the task wall and the lounge table, and puts the rest in the chip", () => {
		const floor = buildFloor([], BIG_CREW);
		for (const role of ["captain", "designer", "builder", "qa", "reviewer"] as const) expect(at(floor, role)).toEqual(boards.lounge.own[role]);
		expect(["pm", "writer", "data"].map((id) => at(floor, id))).toEqual(boards.lounge.free);
		expect(layoutFloor(floor).unplaced).toEqual(["ops", "docs"]);
	});

	it("keeps everyone who stays in the lounge where they stand, and moves the chip's first into a freed spot", () => {
		const quiet = layoutFloor(buildFloor([], BIG_CREW));
		const pmAtWork = buildFloor([job("one", "running", 1, { captain: "working", pm: "working" })], BIG_CREW);
		expect(["writer", "data"].map((id) => at(pmAtWork, id, quiet))).toEqual(boards.lounge.free.slice(1));
		expect(at(pmAtWork, "ops", quiet)).toEqual(boards.lounge.free[0]);
		expect(layoutFloor(pmAtWork, quiet).unplaced).toEqual(["docs"]);
		// Laid out afresh, the lounge would deal its spots again from the top.
		expect(at(pmAtWork, "writer")).toEqual(boards.lounge.free[0]);
	});
});

describe("nobody stands in anyone else", () => {
	const apart = (floor: FloorModel) => {
		const people = layoutFloor(floor).people;
		for (const a of people) {
			for (const b of people) {
				if (a.memberId < b.memberId) expect(distance(a.at, b.at), `${a.memberId} and ${b.memberId}`).toBeGreaterThanOrEqual(MIN_APART);
			}
		}
	};

	it("keeps every board's people apart", () => {
		apart(buildFloor([exportCsvRunning, darkMode()], DEFAULT_CREW));
		apart(buildFloor([], BIG_CREW));
		apart(buildFloor([job("export-csv", "planning", 2, { captain: "working", pm: "working" }), darkMode()], BOARD_CREW));
	});

	it("moves a lounging Reviewer off the sofa when members work from its seats", () => {
		const twoHalves = [job("a", "running", 2, { captain: "working", writer: "idle" }), job("b", "running", 3, { captain: "working", data: "idle" })];
		const floor = buildFloor([darkMode(), ...twoHalves, job("c", "running", 4, { captain: "working", ops: "working" })], BIG_CREW);
		expect(floor.people.filter((person) => person.place.kind === "lounge" && person.place.jobId).map((person) => person.memberId)).toEqual(["ops"]);
		expect(at(floor, "reviewer")).not.toEqual(boards.lounge.own.reviewer);
		apart(floor);
		// Once the sofa clears, the Reviewer returns to its own spot instead of holding a free spot and pushing a guest into the chip.
		const quiet = buildFloor([], BUSY_CREW);
		const after = layoutFloor(quiet, layoutFloor(floor));
		expect(after.people.find((person) => person.memberId === "reviewer")?.at).toEqual(boards.lounge.own.reviewer);
		expect(after.unplaced).toEqual([]);
	});
});

describe("a member on standby for a job with no island", () => {
	it("waits in the lounge, called last, as for a job at an island", () => {
		const floor = buildFloor([
			job("a", "running", 1, { captain: "working", pm: "idle", designer: "idle", builder: "idle", qa: "idle", writer: "idle" }),
			job("b", "running", 2, { captain: "working", data: "idle" }),
			job("c", "running", 3, { captain: "working", ops: "idle" }),
			job("d", "running", 4, { captain: "working", reviewer: "working", docs: { standby: true } }),
		], BIG_CREW);
		expect(floor.screen.find((row) => row.jobId === "d")?.faded).toBe(true);
		expect(floor.people.find((person) => person.memberId === "docs")).toMatchObject({ place: { kind: "lounge" }, standby: true, state: "idle" });
	});
});
