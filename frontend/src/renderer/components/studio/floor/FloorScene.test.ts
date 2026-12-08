// Fork addition (Crew). The floor scene's pictures and its see-through sort,
// held to what laying every picture afresh, and sorting by the wall's plane
// every comparison, would give.
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { IDENTITY_MATRIX, type Matrix } from "../../../lib/studio/floor-keyframes";
import { Picture, transparentOrder, wallSide } from "./FloorScene";
import type { BoardRect } from "./floor-raster";
import { alongGx, alongGy, CARD, onPlane, type Plane, TOWARD_VIEWER, world } from "./floor-stage";

/** A picture's quad, laid from scratch: its corners, how far they reach from the middle, and its opacity. */
function freshlyLaid(rect: BoardRect, plane: Plane, middle: THREE.Vector3, motion: Matrix, opacity: number) {
	const [x, y, w, h] = rect;
	const [a, b, c, d, e, f] = motion;
	const corners: number[] = [];
	let radius = 0;
	for (const [px, py] of [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]) {
		const corner = onPlane(a * px + c * py + e, b * px + d * py + f, plane).sub(middle);
		corners.push(corner.x, corner.y, corner.z);
		radius = Math.max(radius, corner.length());
	}
	return { corners: [...new Float32Array(corners)], radius, opacity };
}

function shown(picture: Picture) {
	const meshes = picture.object.children as THREE.Mesh[];
	const geometry = meshes[0].geometry;
	const opacities = meshes.map((mesh) => (mesh.material as THREE.MeshBasicMaterial).opacity);
	const colours = meshes.map((mesh) => (mesh.material as THREE.MeshBasicMaterial).color.r);
	expect(new Set([...opacities, ...colours]).size).toBe(1);
	return { corners: [...(geometry.getAttribute("position").array as Float32Array)], radius: geometry.boundingSphere!.radius, opacity: opacities[0] };
}

describe("a picture laid again and again", () => {
	it("shows what laying it afresh would, whatever changed and whatever repeats", () => {
		const rect: BoardRect = [210, 140, 64, 38];
		const picture = new Picture("<rect></rect>", 1, 0, rect, document.createElement("canvas"), false);
		const blink: Matrix = [1, 0, 0, 0.1, 0, 158.4];
		const hop: Matrix = [1, 0, 0, 1, 0, -12];
		const turned: Matrix = [0.87, 0.5, -0.5, 0.87, 31.2, -96.5];
		const planes = [alongGy(3.2), alongGx(4.05), CARD];
		const middles = [onPlane(240, 160, planes[0]), onPlane(242, 159, planes[0]), onPlane(240, 160, planes[1]), onPlane(250, 170, planes[2])];
		// Each step: plane, middle, motion, opacity, and whether the piece's plane or middle changed (as its layAll marks).
		const steps: Array<[number, number, Matrix, number, boolean]> = [
			[0, 0, IDENTITY_MATRIX, 1, true],
			[0, 0, IDENTITY_MATRIX, 1, false],
			[0, 0, blink, 1, false],
			[0, 0, blink, 1, false],
			[0, 0, [...blink] as unknown as Matrix, 1, false],
			[0, 0, blink, 0.4, false],
			[0, 0, IDENTITY_MATRIX, 0.4, false],
			[0, 1, IDENTITY_MATRIX, 0.4, true],
			[0, 1, hop, 0.4, false],
			[1, 2, hop, 0.4, true],
			[1, 2, hop, 0, false],
			[1, 2, turned, 0, false],
			[2, 3, turned, 1, true],
			[2, 3, turned, 1, false],
			[2, 3, IDENTITY_MATRIX, 0.75, false],
		];
		for (const [plane, middle, motion, opacity, moved] of steps) {
			if (moved) picture.moved();
			picture.lay(planes[plane], middles[middle], motion, opacity);
			expect(shown(picture)).toEqual(freshlyLaid(rect, planes[plane], middles[middle], motion, opacity));
		}
		picture.dispose();
	});

	it("keeps one bounding sphere at the piece's middle", () => {
		const picture = new Picture("<rect></rect>", 1, 0, [0, 0, 10, 10], document.createElement("canvas"), false);
		const geometry = (picture.object.children[0] as THREE.Mesh).geometry;
		const sphere = geometry.boundingSphere;
		picture.lay(CARD, onPlane(5, 5, CARD), IDENTITY_MATRIX, 1);
		picture.lay(CARD, onPlane(5, 5, CARD), [2, 0, 0, 2, 0, 0], 1);
		expect(geometry.boundingSphere).toBe(sphere);
		expect(sphere?.center.toArray()).toEqual([0, 0, 0]);
		picture.dispose();
	});
});

/** The order as it was worked out every comparison: by each glass wall's plane, the wall marked with its plane's key. */
function referenceOrder(walls: readonly Plane[]) {
	const planeKey = ({ normal, offset }: Plane) => `${normal.x},${normal.y},${normal.z},${offset}`;
	const point = new THREE.Vector3();
	const side = (object: THREE.Object3D) => {
		point.setFromMatrixPosition(object.matrixWorld);
		return walls.reduce((sides, plane) => {
			if (object.userData.wallKey === planeKey(plane)) return 3 * sides + 1;
			const near = Math.sign(plane.normal.dot(point) - plane.offset) === Math.sign(plane.normal.dot(TOWARD_VIEWER));
			return 3 * sides + (near ? 2 : 0);
		}, 0);
	};
	type Item = { object: THREE.Object3D; groupOrder: number; renderOrder: number; z: number; id: number };
	return (a: Item, b: Item) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || side(a.object) - side(b.object) || b.z - a.z || a.id - b.id;
}

describe("the see-through sort", () => {
	it("orders as sorting by the wall's plane every comparison did, frame after frame, with a wall or without", () => {
		const wall = alongGy(5.6);
		const glass = new THREE.Mesh();
		glass.userData.wall = true;
		glass.userData.wallKey = `${wall.normal.x},${wall.normal.y},${wall.normal.z},${wall.offset}`;
		const others = Array.from({ length: 24 }, () => new THREE.Mesh());
		const objects = [glass, ...others];
		let seed = 7;
		const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
		const place = (object: THREE.Object3D, gx: number, gy: number) => {
			object.position.copy(world(gx, gy));
			object.updateMatrixWorld(true);
		};
		place(glass, 5.6, 3);
		let frame = 0;
		for (const walls of [[wall], []] as Plane[][]) {
			const order = transparentOrder(walls[0] && wallSide(walls[0]), () => frame);
			const reference = referenceOrder(walls);
			for (let step = 0; step < 40; step++) {
				frame++;
				// Some stand exactly in the wall's plane; the rest either side of it, crossing it from frame to frame.
				for (const [index, object] of others.entries()) place(object, index % 6 === 0 ? 5.6 : 3 + random() * 5.2, random() * 8);
				const items = objects.map((object, index) => ({ object, groupOrder: 0, renderOrder: index % 5 === 0 ? 1 : 0, z: Math.round(random() * 4) / 4, id: index }));
				expect([...items].sort(order).map((item) => item.id)).toEqual([...items].sort(reference).map((item) => item.id));
			}
		}
	});
});
