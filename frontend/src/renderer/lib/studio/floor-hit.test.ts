// Fork addition (Crew): unit tests for inverse-projection hit-testing on the Studio floor.

import { describe, expect, it } from "vitest";
import { createCrewFake } from "../crew/crew-fake";
import { deskRect, iso } from "./floor-layout";
import { buildFloor } from "./floor-model";
import { boardToGrid, hitTestFloor } from "./floor-hit";
import { useStudioSelectionStore } from "./studio-selection";

describe("floor-hit", () => {
	it("inverts iso() using floor-boards.json projection constants", () => {
		for (const pt of [
			[0, 0],
			[4.5, 3.2],
			[9.2, 7.4],
			[2.1, 6.0],
		] as const) {
			const [bx, by] = iso([pt[0], pt[1]]);
			const [gx, gy] = boardToGrid(bx, by);
			expect(gx).toBeCloseTo(pt[0], 5);
			expect(gy).toBeCloseTo(pt[1], 5);
		}
	});

	it("hits island worker desks and returns the seated member", async () => {
		const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "running" });
		const jobs = await fake.listJobs("notes");
		const members = await fake.listMembers("notes");
		const floor = buildFloor(jobs, members);
		const island = floor.islands[0];
		expect(island).toBeDefined();
		expect(island.desks.length).toBeGreaterThan(0);

		const [rx, ry, rw, rh] = deskRect(island.slot, 0);
		const [bx, by] = iso([rx + rw / 2, ry + rh / 2]);
		const hit = hitTestFloor(bx, by, floor);
		expect(hit).toEqual({ kind: "member", memberId: island.desks[0].memberId, jobId: island.jobId });
	});

	it("hits big-screen rows and returns the corresponding job", async () => {
		const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "running" });
		const jobs = await fake.listJobs("notes");
		const members = await fake.listMembers("notes");
		const floor = buildFloor(jobs, members);
		expect(floor.screen.length).toBeGreaterThan(0);

		// Top-left of the big screen on the left back wall.
		const [bx, by] = iso([0, 3.2], 120);
		const hit = hitTestFloor(bx, by, floor);
		expect(hit).toEqual({ kind: "job", jobId: floor.screen[0].jobId });
	});

	it("toggles selection off when selecting the same member twice in studio-selection store", () => {
		const store = useStudioSelectionStore.getState();
		store.reset();
		store.select({ kind: "member", memberId: "builder", jobId: "job-1" });
		expect(useStudioSelectionStore.getState().selection).toEqual({ kind: "member", memberId: "builder", jobId: "job-1" });
		store.select({ kind: "member", memberId: "builder", jobId: "job-1" });
		expect(useStudioSelectionStore.getState().selection).toBeNull();
	});
});
