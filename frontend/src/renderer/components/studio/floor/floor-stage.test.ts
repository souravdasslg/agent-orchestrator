import { describe, expect, it } from "vitest";
import { iso } from "../../../lib/studio/floor-layout";
import type * as THREE from "three";
import { alongGx, alongGy, CARD, FRAME, floorCamera, onPlane, TOWARD_VIEWER, world } from "./floor-stage";

/** Where a world point shows on the board, in board px, through the floor's own camera. */
function toBoard(point: THREE.Vector3): readonly [number, number] {
	const { x, y } = point.clone().project(floorCamera());
	return [((x + 1) / 2) * FRAME.width, ((1 - y) / 2) * FRAME.height];
}

const close = (a: readonly number[], b: readonly number[]) => a.forEach((value, i) => expect(value).toBeCloseTo(b[i], 6));
/** How near the viewer a world point is. */
const nearness = (gx: number, gy: number, h = 0) => world(gx, gy, h).dot(TOWARD_VIEWER);

describe("the floor's stage", () => {
	it("shows every grid point where the boards draw it", () => {
		for (const [gx, gy, h] of [[0, 0, 0], [5.75, 3.05, 0], [9.6, 6.95, 0], [1.7, 4.05, 22], [13.35, 1.6, 150]] as const) {
			close(toBoard(world(gx, gy, h)), iso([gx, gy], h));
		}
	});

	it("puts a board pixel on a plane at a point that shows at that same pixel", () => {
		for (const plane of [alongGx(3.95), alongGy(9.8), CARD]) {
			for (const [x, y] of [[100, 200], [624, 220], [1300, 850]] as const) close(toBoard(onPlane(x, y, plane)), [x, y]);
		}
	});

	it("puts what is nearer the front of the floor nearer the viewer", () => {
		expect(nearness(5, 4.85)).toBeGreaterThan(nearness(5, 2.45));
		expect(nearness(9.6, 3)).toBeGreaterThan(nearness(9.6, 1));
		// A walker in the corridor is behind the first row's plane, and one in the lane between the rows in front of it.
		const row = alongGx(3.95);
		const behind = (gx: number, gy: number) => {
			const [x, y] = iso([gx, gy]);
			return onPlane(x, y, row).dot(TOWARD_VIEWER) > nearness(gx, gy);
		};
		expect(behind(5, 2.45)).toBe(true);
		expect(behind(5, 4.85)).toBe(false);
	});

	it("frames the whole board", () => {
		const camera = floorCamera();
		const corner = (x: number, y: number) => onPlane(x, y, alongGx(0)).project(camera);
		close(corner(0, 0).toArray().slice(0, 2), [-1, 1]);
		close(corner(1440, 900).toArray().slice(0, 2), [1, -1]);
	});
});
