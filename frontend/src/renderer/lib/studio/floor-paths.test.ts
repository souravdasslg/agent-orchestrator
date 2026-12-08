// Fork addition (Crew). The routes the floor boards walk, found again by
// the route finder from the same places.
import { describe, expect, it } from "vitest";
import boards from "./floor-boards.json";
import { deskSeat, headSeat, ISLAND_SLOTS, type GridPoint } from "./floor-layout";
import { corners, obstaclesFor, route } from "./floor-paths";

const pt = (values: readonly number[]): GridPoint => [values[0], values[1]];
const path = (values: readonly (readonly number[])[]) => corners(values.map(pt));
/** The at-work boards: one island of five desks. */
const firstRow = obstaclesFor([{ slot: 0, desks: 5 }]);
/** The busy board: all three islands. */
const fullFloor = obstaclesFor(ISLAND_SLOTS.map((island, slot) => ({ slot, desks: island.desks })));

describe("the boards' walks", () => {
	it("takes the plan from the room's screen to your desk (your yes)", () => {
		expect(route(pt(boards.room.present), pt(boards.yourDesk.visitor), firstRow)).toEqual(path(boards.routes.yourYes));
	});

	it("carries the pen from the Builder's desk to beside QA (passing the pen)", () => {
		const walk = boards.routes.passThePen;
		expect(route(pt(walk[0]), pt(walk[walk.length - 1]), firstRow)).toEqual(path(walk));
	});

	it("walks QA over to the PM's desk (a quick question)", () => {
		const walk = boards.routes.quickQuestion;
		expect(route(pt(walk[0]), pt(walk[walk.length - 1]), firstRow)).toEqual(path(walk));
	});

	it("walks each member from the room's table to their desk, and the Captain from the screen to the head (kickoff)", () => {
		for (const walk of Object.values(boards.routes.kickoff)) {
			expect(route(pt(walk[0]), pt(walk[walk.length - 1]), firstRow)).toEqual(path(walk));
		}
	});
});

describe("reach", () => {
	it("brings everyone at the first island to your desk, on a full floor too", () => {
		for (const obstacles of [firstRow, fullFloor]) {
			for (let index = 0; index < ISLAND_SLOTS[0].desks; index += 1) expect(route(deskSeat(0, index), pt(boards.yourDesk.visitor), obstacles)).toBeDefined();
			expect(route(headSeat(0), pt(boards.yourDesk.visitor), obstacles)).toBeDefined();
		}
	});

	it("has no walk to the second row's desks, which no board walks to", () => {
		for (const slot of [1, 2]) expect(route(pt(boards.room.present), deskSeat(slot, 0), fullFloor)).toBeUndefined();
	});

	it("keeps every walkway clear of the furniture on a full floor", () => {
		const lanes = boards.lanes;
		const segments: Array<[GridPoint, GridPoint]> = [
			[[lanes.corridor.from, lanes.corridor.y], [lanes.corridor.to, lanes.corridor.y]],
			[[lanes.door.x, lanes.door.from], [lanes.door.x, lanes.door.to]],
			[[lanes.room.from, lanes.room.y], [lanes.room.to, lanes.room.y]],
			[[lanes.aisle.x, lanes.aisle.from], [lanes.aisle.x, lanes.aisle.to]],
			[[lanes.front.from, lanes.front.y], [lanes.front.to, lanes.front.y]],
		];
		for (const [a, b] of segments) {
			for (const [gx, gy, w, d] of fullFloor) {
				const crosses = Math.max(a[0], b[0]) > gx && Math.min(a[0], b[0]) < gx + w && Math.max(a[1], b[1]) > gy && Math.min(a[1], b[1]) < gy + d;
				expect(crosses, `${a} → ${b} crosses ${[gx, gy, w, d]}`).toBe(false);
			}
		}
	});
});
