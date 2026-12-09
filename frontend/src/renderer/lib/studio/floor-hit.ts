// Fork addition (Crew). Inverse-projection hit-testing for the Studio floor:
// desks, task-wall stickies, and big-screen rows. Projection constants are read
// from floor-boards.json, never retyped.

import boards from "./floor-boards.json";
import { deskRect, ISLAND_SLOTS, iso } from "./floor-layout";
import type { FloorModel } from "./floor-model";

export type FloorHit =
	| { kind: "member"; memberId: string; jobId?: string }
	| { kind: "job"; jobId: string };

/** Inverts `iso([gx, gy], 0)` using the board's projection constants. */
export function boardToGrid(x: number, y: number): [number, number] {
	const { originX, originY, unitX, unitY } = boards.projection;
	const dx = (x - originX) / unitX;
	const dy = (y - originY) / unitY;
	return [(dx + dy) / 2, (dy - dx) / 2];
}

/** Converts viewport pointer coordinates to board pixels inside the scaled stage. */
export function clientToBoard(
	clientX: number,
	clientY: number,
	stageRect: Pick<DOMRect, "left" | "top">,
	fit: number,
): [number, number] {
	return [(clientX - stageRect.left) / fit, (clientY - stageRect.top) / fit];
}

function insideRect(gx: number, gy: number, [rx, ry, rw, rh]: readonly [number, number, number, number]): boolean {
	return gx >= rx && gx <= rx + rw && gy >= ry && gy <= ry + rh;
}

/**
 * Hit-tests a point in board pixels against the big screen rows, task wall
 * stickies, and island desks (head + worker desks).
 */
export function hitTestFloor(bx: number, by: number, floor: FloorModel): FloorHit | null {
	// 1. Big screen on the left back wall (gx ≈ 0, gy 1.6..4.8, z 52..164).
	if (floor.screen.length > 0) {
		const [tlX, tlY] = iso([0, 4.8], 164);
		const [brX, brY] = iso([0, 1.6], 52);
		const minX = Math.min(tlX, brX) - 10;
		const maxX = Math.max(tlX, brX) + 10;
		const minY = Math.min(tlY, brY) - 10;
		const maxY = Math.max(tlY, brY) + 10;
		if (bx >= minX && bx <= maxX && by >= minY && by <= maxY) {
			const relY = (by - minY) / Math.max(1, maxY - minY);
			const rowIdx = Math.min(floor.screen.length - 1, Math.max(0, Math.floor(relY * floor.screen.length)));
			return { kind: "job", jobId: floor.screen[rowIdx].jobId };
		}
	}

	// 2. Task wall stickies on the right back wall (gy ≈ 0, gx 4.2..9.4, z 58..164).
	const firstIsland = floor.islands[0];
	if (firstIsland && floor.stickies.length > 0) {
		const [wlX, wlY] = iso([4.2, 0], 164);
		const [wrX, wrY] = iso([9.4, 0], 58);
		const minX = Math.min(wlX, wrX) - 8;
		const maxX = Math.max(wlX, wrX) + 8;
		const minY = Math.min(wlY, wrY) - 8;
		const maxY = Math.max(wlY, wrY) + 8;
		if (bx >= minX && bx <= maxX && by >= minY && by <= maxY) {
			const relX = (bx - minX) / Math.max(1, maxX - minX);
			const colIdx = Math.min(2, Math.max(0, Math.floor(relX * 3)));
			const cols: Array<"todo" | "doing" | "done"> = ["todo", "doing", "done"];
			const matching = floor.stickies.filter((s) => s.column === cols[colIdx]);
			if (matching.length > 0) {
				const relY = (by - minY) / Math.max(1, maxY - minY);
				const sticky = matching[Math.min(matching.length - 1, Math.max(0, Math.floor(relY * matching.length)))];
				if (sticky.assigneeId) {
					return { kind: "member", memberId: sticky.assigneeId, jobId: firstIsland.jobId };
				}
			}
			return { kind: "job", jobId: firstIsland.jobId };
		}
	}

	// 3. Island desks (worker desks + Captain's head desk) via inverse projection.
	const [gx, gy] = boardToGrid(bx, by);
	for (const island of floor.islands) {
		for (let i = 0; i < island.desks.length; i++) {
			const desk = island.desks[i];
			if (insideRect(gx, gy, deskRect(island.slot, i))) {
				return { kind: "member", memberId: desk.memberId, jobId: island.jobId };
			}
		}
		if (island.head) {
			const slot = ISLAND_SLOTS[island.slot];
			const headRect: readonly [number, number, number, number] = [
				slot.corner,
				slot.edge + boards.desk.head.offsetY,
				boards.desk.head.width,
				boards.desk.head.depth,
			];
			if (insideRect(gx, gy, headRect)) {
				return { kind: "member", memberId: island.head.memberId, jobId: island.jobId };
			}
		}
	}

	return null;
}
