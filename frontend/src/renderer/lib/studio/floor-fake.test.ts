// Fork addition (Crew). The floor and its scenes over a whole job on the
// sample crew engine, beat by beat, as the Studio will see it.
import { describe, expect, it } from "vitest";
import { createCrewFake } from "../crew/crew-fake";
import { SAMPLE_JOB_TEXT } from "../crew/crew-fixtures";
import type { CrewJob, CrewMember } from "../../types/crew";
import { direct, type SceneAction } from "./floor-director";
import { buildFloor, type FloorModel, type FloorPerson } from "./floor-model";

const PROJECT = "floor-fake";

function placeOf(floor: FloorModel, memberId: string): FloorPerson["place"] | undefined {
	return floor.people.find((person) => person.memberId === memberId)?.place;
}

function kinds(actions: SceneAction[]): string[] {
	return actions.map((action) => action.kind);
}

describe("the floor over a sample job", () => {
	it("plays planning, the bell, kickoff, the pen, planes and shipped from the engine's own beats", async () => {
		const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "empty" });
		const members: CrewMember[] = await fake.listMembers(PROJECT);
		const job = await fake.createJob(PROJECT, SAMPLE_JOB_TEXT);
		let previous: FloorModel | undefined;
		let seen = 0;
		const beat = async () => {
			const jobs: CrewJob[] = await fake.listJobs(PROJECT);
			const messages = await fake.getRoom(job.id, seen);
			seen = messages.at(-1)?.sequence ?? seen;
			const next = buildFloor(jobs, members, previous);
			const actions = direct({ previous, next, jobs, messages, still: false });
			previous = next;
			return { next, actions, job: jobs.find((item) => item.id === job.id)! };
		};

		// Planning: the Captain presents in the glass room, the called members at its table.
		const planning = await beat();
		expect(planning.job.phase).toBe("planning");
		expect(planning.next.room).toMatchObject({ jobId: job.id, presenter: "captain" });
		expect(placeOf(planning.next, "captain")).toEqual({ kind: "room", jobId: job.id, at: "screen" });
		expect(planning.next.room?.table).toEqual(["designer", "builder", "qa"]);

		// The plan waits for a yes: the Captain walks it to your desk and rings the bell.
		fake.step();
		const waiting = await beat();
		expect(waiting.job.phase).toBe("awaiting_approval");
		expect(placeOf(waiting.next, "captain")).toEqual({ kind: "yourDesk", jobId: job.id });
		expect(kinds(waiting.actions)).toEqual(["walk", "bell"]);

		// Your yes: kickoff in the room, then everyone at the table walks to the new island.
		await fake.approvePlan(job.id);
		const kickoff = await beat();
		expect(kickoff.job.phase).toBe("running");
		expect(kickoff.next.islands).toHaveLength(1);
		// The island goes up at the yes and the plan on the room's screen with no presenter; the Captain walks from your desk to the island's head.
		expect(kickoff.actions.slice(0, 2)).toMatchObject([{ kind: "islandUp", jobId: job.id }, { kind: "kickoff", jobId: job.id }]);
		expect(kickoff.actions).toContainEqual(expect.objectContaining({ kind: "walk", memberId: "captain", to: expect.objectContaining({ kind: "island", jobId: job.id }) }));
		for (const memberId of ["captain", "designer", "builder", "qa"]) {
			expect(kickoff.actions).toContainEqual(expect.objectContaining({ kind: "walk", memberId }));
		}
		expect(kickoff.actions.some((action) => action.actors.includes("reviewer"))).toBe(false);
		expect(kickoff.next.people.find((person) => person.memberId === "reviewer")).toMatchObject({ place: { kind: "lounge" }, standby: true });

		// The run: every handoff carries the pen, every @mention flies a plane, and the end ships.
		const played: SceneAction[] = [];
		let shipped = false;
		for (let i = 0; i < 20 && !shipped; i += 1) {
			fake.step();
			const { actions } = await beat();
			played.push(...actions);
			shipped = actions.some((action) => action.kind === "shipped");
		}
		expect(shipped).toBe(true);
		const pens = played.filter((action): action is Extract<SceneAction, { kind: "pen" }> => action.kind === "pen");
		expect(pens.map((pen) => `${pen.from}>${pen.to}`)).toEqual(["designer>builder", "builder>qa"]);
		expect(played.some((action) => action.kind === "plane")).toBe(true);
		// Called last: the Reviewer waits on the sofa until the Captain's plane lands, then walks to its desk.
		const call = played.findIndex((action) => action.kind === "plane" && action.from === "captain" && action.to === "reviewer");
		expect(call).toBeGreaterThanOrEqual(0);
		expect(played.slice(call + 1).find((action) => action.actors.includes("reviewer"))).toMatchObject({ kind: "walk", memberId: "reviewer" });
		expect(previous?.islands).toEqual([]);
		expect(previous?.startJob).toBe(true);
		fake.dispose();
	});
});
