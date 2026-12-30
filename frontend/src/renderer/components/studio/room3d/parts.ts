// Fork addition (Crew). Collects coloured shapes into one geometry, so a room
// of furniture, or a person with all their joints, is a single draw call.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export interface Placement {
	at?: readonly [x: number, y: number, z: number];
	turn?: readonly [x: number, y: number, z: number];
	scale?: readonly [x: number, y: number, z: number] | number;
}

const scratch = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), euler: new THREE.Euler(), scale: new THREE.Vector3() };

export function matrixOf({ at = [0, 0, 0], turn = [0, 0, 0], scale = 1 }: Placement): THREE.Matrix4 {
	const size = typeof scale === "number" ? ([scale, scale, scale] as const) : scale;
	return new THREE.Matrix4().compose(
		scratch.position.set(...at),
		scratch.quaternion.setFromEuler(scratch.euler.set(...turn)),
		scratch.scale.set(...size),
	);
}

/** How much of the way to its goal something goes in this frame, at the same speed whatever the frame rate. */
export const approach = (seconds: number, rate: number, still = false) => (still ? 1 : 1 - Math.exp(-seconds * rate));

export class Parts {
	private readonly geometries: THREE.BufferGeometry[] = [];

	/** `within` places the shape's own placement inside a parent, such as a desk turned around. */
	add(geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation, placement: Placement = {}, within?: THREE.Matrix4, bone = 0): this {
		const count = geometry.getAttribute("position").count;
		if (!geometry.index) geometry.setIndex([...Array(count).keys()]);
		geometry.deleteAttribute("uv");
		geometry.applyMatrix4(within ? within.clone().multiply(matrixOf(placement)) : matrixOf(placement));
		const { r, g, b } = new THREE.Color(color);
		const colors = new Float32Array(count * 3);
		const joints = new Uint8Array(count * 4);
		const weights = new Float32Array(count * 4);
		for (let i = 0; i < count; i += 1) {
			colors.set([r, g, b], i * 3);
			joints[i * 4] = bone;
			weights[i * 4] = 1;
		}
		geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
		geometry.setAttribute("skinIndex", new THREE.BufferAttribute(joints, 4));
		geometry.setAttribute("skinWeight", new THREE.BufferAttribute(weights, 4));
		this.geometries.push(geometry);
		return this;
	}

	build({ skinned = false } = {}): THREE.BufferGeometry {
		const merged = mergeGeometries(this.geometries);
		for (const geometry of this.geometries) geometry.dispose();
		if (!skinned) {
			merged.deleteAttribute("skinIndex");
			merged.deleteAttribute("skinWeight");
		}
		return merged;
	}
}

export const ball = (radius: number, detail = 16) => new THREE.SphereGeometry(radius, detail, Math.ceil(detail * 0.7));
/** The top of a ball, down to `reach` radians from its crown. */
export const dome = (radius: number, reach = Math.PI / 2) => new THREE.SphereGeometry(radius, 24, 12, 0, Math.PI * 2, 0, reach);
export const pill = (radius: number, length: number) => new THREE.CapsuleGeometry(radius, length, 4, 10);
export const tube = (top: number, bottom: number, height: number, sides = 18, open = false) => new THREE.CylinderGeometry(top, bottom, height, sides, 1, open);
export const ring = (radius: number, thickness: number, arc = Math.PI * 2) => new THREE.TorusGeometry(radius, thickness, 8, 28, arc);
export function block(width: number, height: number, depth: number, radius = 0.03): THREE.BufferGeometry {
	return new RoundedBoxGeometry(width, height, depth, 2, Math.min(radius, width / 2.01, height / 2.01, depth / 2.01));
}

/** The pen that floats by whoever is editing. */
export function pencil(): THREE.BufferGeometry {
	return new Parts()
		.add(tube(0.032, 0.032, 0.26, 6), "#ffd98a", { at: [0, 0.03, 0] })
		.add(new THREE.ConeGeometry(0.032, 0.075, 6), "#3a2a16", { at: [0, -0.137, 0], turn: [Math.PI, 0, 0] })
		.add(tube(0.033, 0.033, 0.045, 10), "#ff7a8e", { at: [0, 0.18, 0] })
		.build();
}
