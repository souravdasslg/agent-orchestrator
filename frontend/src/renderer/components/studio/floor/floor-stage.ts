// Fork addition (Crew). The Studio floor's stage: the boards' isometric
// projection as a fixed Three.js camera, and the planes the floor's pieces
// stand in. A board pixel (x, y) and a plane give one point in the world, so a
// piece drawn flat by the boards keeps every pixel where the board has it, and
// the depth buffer, not a draw order, decides what hides what.
//
// World axes: x along gx, z along gy (grid units), y up (one unit = K px of
// height on the board). The camera's right, up and toward-the-viewer axes are
// orthonormal, so a board pixel and a depth along the view are a point.
import * as THREE from "three";
import boards from "../../../lib/studio/floor-boards.json";

const { originX: OX, originY: OY, unitX: U, unitY: V, width, height } = boards.projection;
export const FRAME = { width, height };

/** Board px per world unit across the screen. */
const S = Math.sqrt(2 * U * U);
/** Board px of height per world unit: what makes the camera's up axis a unit vector square to its right one. */
const K = Math.sqrt(S * S - 2 * V * V);

/** A grid point h board px up, in the world. */
export function world(gx: number, gy: number, h = 0): THREE.Vector3 {
	return new THREE.Vector3(gx, h / K, gy);
}

/** Screen right. */
const RIGHT = new THREE.Vector3(U, 0, -U).divideScalar(S);
/** Screen up. */
const UP = new THREE.Vector3(-V, K, -V).divideScalar(S);
/** Toward the viewer. */
export const TOWARD_VIEWER = new THREE.Vector3().crossVectors(RIGHT, UP);
const VERTICAL = new THREE.Vector3(0, 1, 0);

/** The fixed camera: the board's frame exactly, whatever size the canvas is drawn at. */
export function floorCamera(): THREE.OrthographicCamera {
	const camera = new THREE.OrthographicCamera(-width / 2 / S, width / 2 / S, height / 2 / S, -height / 2 / S, 0.1, 300);
	const view = new THREE.Matrix4().set(
		RIGHT.x, RIGHT.y, RIGHT.z, (OX - width / 2) / S,
		UP.x, UP.y, UP.z, (height / 2 - OY) / S,
		TOWARD_VIEWER.x, TOWARD_VIEWER.y, TOWARD_VIEWER.z, -100,
		0, 0, 0, 1,
	);
	camera.matrixAutoUpdate = false;
	camera.matrix.copy(view).invert();
	camera.matrix.decompose(camera.position, camera.quaternion, camera.scale);
	camera.matrixWorld.copy(camera.matrix);
	camera.matrixWorldInverse.copy(view);
	camera.updateProjectionMatrix();
	return camera;
}

/** A plane: the points p with normal · p = offset. */
export interface Plane {
	normal: THREE.Vector3;
	offset: number;
}

function through(normal: THREE.Vector3, point: THREE.Vector3): Plane {
	const unit = normal.clone().normalize();
	return { normal: unit, offset: unit.dot(point) };
}

/** An upright plane along gx at gy: what stands in it hides what is behind it (smaller gy) and is hidden by what is in front. */
export function alongGx(gy: number): Plane {
	return through(new THREE.Vector3(0, 0, 1), world(0, gy));
}

/** An upright plane along gy at gx. */
export function alongGy(gx: number): Plane {
	return through(new THREE.Vector3(1, 0, 0), world(gx, 0));
}

/** An upright card square to the view through the grid's origin: a person, drawn there and moved to where they stand. */
export const CARD: Plane = through(new THREE.Vector3().crossVectors(RIGHT, VERTICAL), world(0, 0));

/** The point of a plane that board pixel (x, y) shows. */
export function onPlane(x: number, y: number, plane: Plane): THREE.Vector3 {
	const onScreen = RIGHT.clone().multiplyScalar((x - OX) / S).addScaledVector(UP, (OY - y) / S);
	const along = (plane.offset - plane.normal.dot(onScreen)) / plane.normal.dot(TOWARD_VIEWER);
	return onScreen.addScaledVector(TOWARD_VIEWER, along);
}
