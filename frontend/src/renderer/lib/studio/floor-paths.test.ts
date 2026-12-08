// Fork addition (Crew). The routes the floor boards walk, found again by
// the route finder from the same places.
import { describe, expect, it } from "vitest";
import boards from "./floor-boards.json";
import { deskSeat, headSeat, ISLAND_SLOTS, type GridPoint } from "./floor-layout";
import { corners, obstaclesFor, route, type Rect } from "./floor-paths";

const pt = (values: readonly number[]): GridPoint => [values[0], values[1]];
const path = (values: readonly (readonly number[])[]) => corners(values.map(pt));
/** The at-work boards: one island of five desks. */
const firstRow = obstaclesFor([{ slot: 0, desks: 5 }]);
/** The busy board: the first row and the second row's two halves. */
const fullFloor = obstaclesFor([0, 1, 2].map((slot) => ({ slot, desks: ISLAND_SLOTS[slot].desks })));
/** Edge-Two-Jobs: Dark mode's four desks and Export CSV's three across the whole second row. */
const twoJobs = obstaclesFor([{ slot: 0, desks: 4 }, { slot: 3, desks: 3 }]);
/** Edge-Called: Dark mode alone. */
const darkModeOnly = obstaclesFor([{ slot: 0, desks: 4 }]);
const walks = (named: Record<string, readonly (readonly number[])[]>, obstacles: readonly Rect[]) => {
	for (const [who, walk] of Object.entries(named)) expect(route(pt(walk[0]), pt(walk[walk.length - 1]), obstacles), who).toEqual(path(walk));
};

describe("the boards' walks", () => {
	it("takes the plan from the room's screen to your desk (your yes)", () => {
		expect(route(pt(boards.room.present), pt(boards.yourDesk.visitor), firstRow)).toEqual(path(boards.routes.yourYes));
	});

	it("carries the pen from the Builder's desk to beside QA (passing the pen)", () => {
		walks({ builder: boards.routes.passThePen }, firstRow);
	});

	it("walks QA over to the PM's desk (a quick question)", () => {
		walks({ qa: boards.routes.quickQuestion }, firstRow);
	});

	it("walks each member from the room's table to their desk, and the Captain from the screen to the head (kickoff)", () => {
		walks(boards.routes.kickoff, firstRow);
	});

	it("walks Export CSV's crew from the room along the middle lane, and the Captain from your desk (kickoff to the second row)", () => {
		walks(boards.routes.kickoffRow2, twoJobs);
	});

	it("walks them back to the first row the shorter way, up the left lane or the aisle (back to the other job)", () => {
		walks(boards.routes.backToRow1, twoJobs);
	});

	it("walks the Reviewer off the sofa, along the front of the floor and up the aisle (called last)", () => {
		walks(boards.routes.calledFromSofa, darkModeOnly);
	});
});

describe("reach", () => {
	it("brings everyone at the first island to your desk, on a full floor too", () => {
		for (const obstacles of [firstRow, fullFloor]) {
			for (let index = 0; index < ISLAND_SLOTS[0].desks; index += 1) expect(route(deskSeat(0, index), pt(boards.yourDesk.visitor), obstacles)).toBeDefined();
			expect(route(headSeat(0), pt(boards.yourDesk.visitor), obstacles)).toBeDefined();
		}
	});

	it("reaches every second-row desk from the room, along the middle lane", () => {
		for (const slot of [1, 2]) for (let index = 0; index < ISLAND_SLOTS[slot].desks; index += 1) expect(route(pt(boards.room.present), deskSeat(slot, index), fullFloor)).toBeDefined();
		for (let index = 0; index < ISLAND_SLOTS[3].desks; index += 1) expect(route(pt(boards.room.present), deskSeat(3, index), twoJobs)).toBeDefined();
	});

	const lanes = boards.lanes;
	const clearOf = (segments: Array<[GridPoint, GridPoint]>, obstacles: readonly Rect[]) => {
		for (const [a, b] of segments) {
			for (const [gx, gy, w, d] of obstacles) {
				const crosses = Math.max(a[0], b[0]) > gx && Math.min(a[0], b[0]) < gx + w && Math.max(a[1], b[1]) > gy && Math.min(a[1], b[1]) < gy + d;
				expect(crosses, `${a} → ${b} crosses ${[gx, gy, w, d]}`).toBe(false);
			}
		}
	};

	it("keeps the walkways between the islands clear of the furniture on a full floor, either way the second row is split", () => {
		const segments: Array<[GridPoint, GridPoint]> = [
			[[lanes.corridor.from, lanes.corridor.y], [lanes.corridor.to, lanes.corridor.y]],
			[[lanes.door.x, lanes.door.from], [lanes.door.x, lanes.door.to]],
			[[lanes.room.from, lanes.room.y], [lanes.room.to, lanes.room.y]],
			[[lanes.aisle.x, lanes.aisle.from], [lanes.aisle.x, lanes.aisle.to]],
			[[lanes.aisle.x, lanes.front.y], [lanes.front.to, lanes.front.y]],
			[[lanes.middle.from, lanes.middle.y], [lanes.middle.to, lanes.middle.y]],
			[[lanes.left.x, lanes.left.from], [lanes.left.x, lanes.left.to]],
		];
		clearOf(segments, fullFloor);
		clearOf(segments, twoJobs);
	});

	/** The sofa's three spots: the middle (the Reviewer's own) and the two seats members work from. */
	const sofa = [boards.lounge.own.reviewer, ...boards.lounge.sofa].map(pt);

	it("walks off any of the sofa's spots to the first row while the second row is empty", () => {
		for (const spot of sofa) expect(route(spot, deskSeat(0, 3), darkModeOnly), `${spot}`).toBeDefined();
	});

	it("closes the way out of the lounge while a second-row island stands in front of it", () => {
		for (const obstacles of [fullFloor, twoJobs, obstaclesFor([{ slot: 0, desks: 4 }, { slot: 2, desks: 2 }])]) {
			for (const spot of sofa) expect(route(spot, deskSeat(0, 3), obstacles), `${spot}`).toBeUndefined();
		}
	});

	it("keeps the way out of the lounge clear on the floor the board walks it on", () => {
		// With a second-row island up, the front lane and the lounge's side pass closer to its desks than the clearance: no board draws that walk.
		clearOf([
			...[lanes.sofa, lanes.sofaNear, lanes.sofaFar].map((lane): [GridPoint, GridPoint] => [[lane.from, lane.y], [lane.to, lane.y]]),
			[[lanes.loungeSide.x, lanes.loungeSide.from], [lanes.loungeSide.x, lanes.loungeSide.to]],
			[[lanes.front.from, lanes.front.y], [lanes.aisle.x, lanes.front.y]],
		], darkModeOnly);
	});
});
