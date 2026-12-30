// @vitest-environment node
import { describe, expect, it } from "vitest";
import { crewJob, crewOf, crewTasks, type SeatSpec } from "../../test/studio-fixtures";
import type { CrewJob, CrewMember } from "../../types/crew";
import { crewSeatActivity } from "../crew/crew-jobs";
import { officePlace, SEATS, YOUR_START } from "./office-plan";
import { OfficePaths } from "./office-paths";
import { SEAT_REACH, THINGS } from "./office-things";
import type { RoomPoint } from "./room-plan";
import { buildRoom } from "./room-model";

const room = (crew: CrewMember[], job: CrewJob | undefined) => buildRoom(job, crew, job ? crewSeatActivity(job) : []);
const spotsOf = (model: ReturnType<typeof room>) => Object.fromEntries(model.people.map((person) => [person.memberId, person.spot?.id.replace(/-\w+$/, "")]));

describe("who is where in the Studio", () => {
	it("puts the session at desks, whoever has a question at your desk and the rest in the lounge", () => {
		const job = crewJob("job", "running", 1, { captain: "idle", builder: "working", qa: { state: "waiting", waiting: { kind: "input" } }, reviewer: { standby: true } }, { pen: "builder" });
		const model = room(crewOf(6), job);
		expect(spotsOf(model)).toEqual({ captain: "desk", builder: "desk", qa: "you", reviewer: "sofa", designer: "sofa", pm: "sofa" });
		expect(model.people.find((person) => person.memberId === "builder")).toMatchObject({ mark: "working", pose: "type", holdsPen: true });
	});

	it("holds a waiting plan in the meeting room, with only the Captain needing the user", () => {
		const model = room(crewOf(6), crewJob("job", "awaiting_approval", 1, { captain: "waiting", builder: "idle", qa: "idle" }));
		expect(spotsOf(model)).toMatchObject({ captain: "meeting", builder: "meeting", qa: "meeting" });
		expect(model.people.filter((person) => person.mark === "waiting").map((person) => person.memberId)).toEqual(["captain"]);
	});

	it("gives everyone on the session a place of their own, however big the crew and whatever it is doing", () => {
		for (const size of [1, 6, 7, 8, 10, 11, 24]) {
			const crew = crewOf(size);
			for (const phase of ["planning", "awaiting_approval", "running", "done"] as const) {
				for (const state of ["working", { state: "waiting", waiting: { kind: "input" } }] satisfies SeatSpec[]) {
					const seated = crew.slice(0, 10);
					const { people } = room(crew, crewJob("job", phase, 1, Object.fromEntries(seated.map(({ id }) => [id, state]))));
					expect(people).toHaveLength(size);
					const spots = people.flatMap(({ spot }) => (spot ? [spot.id] : []));
					expect(new Set(spots).size, `${size} ${phase}`).toBe(spots.length);
					for (const { id } of seated) expect(people.find((person) => person.memberId === id)?.spot, `${id} of ${size} ${phase}`).toBeDefined();
				}
			}
		}
	});

	it("finds a desk for a late addition to a big crew without moving anyone at work", () => {
		const crew = crewOf(12);
		const seats = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, "working" as const]));
		const before = room(crew, crewJob("job", "running", 1, seats(["captain", "builder"])));
		const after = room(crew, crewJob("job", "running", 1, seats(["captain", "builder", "extra-6"])));
		const deskOf = (model: typeof before, id: string) => model.people.find((person) => person.memberId === id)?.spot?.id;
		expect(deskOf(after, "extra-6")).toMatch(/^desk-/);
		expect(deskOf(after, "builder")).toBe(deskOf(before, "builder"));
	});

	it("shows every step, naming its owner from its words when nobody was assigned", () => {
		const tasks = crewTasks("job", [["QA runs the checks", undefined, "done"], ["Write the specs", undefined, "in_progress"], ["Read the code", "builder", "pending"]]);
		expect(room(crewOf(6), crewJob("job", "running", 1, { captain: "idle" }, { tasks })).tasks.map(({ column, ownerId }) => [column, ownerId])).toEqual([["done", "qa"], ["doing", undefined], ["todo", "builder"]]);
	});

	it("has a place in the office for everyone, with a way to walk there", () => {
		const paths = new OfficePaths();
		const crew = crewOf(24);
		const spots = new Set<string>();
		for (const phase of ["planning", "awaiting_approval", "running", "done"] as const) {
			for (const state of ["working", { state: "waiting", waiting: { kind: "input" } }] satisfies SeatSpec[]) {
				const { people } = room(crew, crewJob("job", phase, 1, Object.fromEntries(crew.slice(0, 10).map(({ id }) => [id, state]))));
				for (const { spot } of people) if (spot) spots.add(spot.id);
			}
		}
		expect(spots.size).toBeGreaterThan(20);
		for (const id of spots) {
			const { at } = officePlace(id);
			expect(at, id).not.toEqual(YOUR_START.at);
			expect(paths.route(YOUR_START.at, at), id).toBeDefined();
		}
	});

	it("lets you walk up to everything there is to use, and to every seat", () => {
		const paths = new OfficePaths();
		const nearest = (point: RoomPoint) => {
			const free = paths.freeNear(point);
			expect(paths.route(YOUR_START.at, free), String(point)).toBeDefined();
			return Math.hypot(free[0] - point[0], free[1] - point[1]);
		};
		for (const { is, at, reach } of THINGS) expect(nearest(at), is.id).toBeLessThan(reach);
		for (const { at } of SEATS) expect(nearest(at), String(at)).toBeLessThan(SEAT_REACH);
	});
});
