// Fork addition (Crew). The things in the office that move by themselves: the
// robot vacuum, the fish, the fire outside, the dance floor and the confetti.
import * as THREE from "three";
import { DANCE_FLOOR, FIRE_PIT, FISH_TANK, OFFICE_BOUNDS } from "../../../lib/studio/office-plan";
import { ball, tube } from "../room3d/parts";
import { CarriedLight, carriedMaterial, type Dials } from "./light";
import type { Cat } from "./cat";
import { footShadow, makeFootShadow, type Office } from "./person";

const { lerp } = THREE.MathUtils;

export interface Gadget {
	readonly object: THREE.Object3D;
	update(seconds: number, now: number): void;
}

/** Drives until it is about to bump into something, then turns. */
export function makeVacuum(office: Office, cat: Cat): Gadget {
	const object = new THREE.Group();
	const light = new CarriedLight();
	const shell = carriedMaterial(new THREE.MeshStandardMaterial({ color: "#9d9a94", roughness: 0.45 }), light);
	const dark = carriedMaterial(new THREE.MeshStandardMaterial({ color: "#1a1c20", roughness: 0.3 }), light);
	const add = (geometry: THREE.BufferGeometry, material: THREE.Material, y: number, z = 0) => {
		const mesh = new THREE.Mesh(geometry, material);
		mesh.position.set(0, y, z);
		mesh.castShadow = true;
		object.add(mesh);
	};
	add(tube(0.17, 0.175, 0.07, 40), shell, 0.05);
	add(tube(0.178, 0.178, 0.03, 40, true), dark, 0.045);
	add(tube(0.05, 0.052, 0.028, 24), dark, 0.098);
	add(ball(0.012, 10), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 1.6, 1.9) }), 0.09, 0.12);
	object.add(footShadow(makeFootShadow(), 0.52));
	object.position.set(6, 0, -3);
	let facing = 0;
	let turning = 0;
	return {
		object,
		update(seconds) {
			const { position } = object;
			if (turning > 0) {
				turning -= seconds;
				facing += seconds * 2.1;
			} else if (!office.still) {
				const x = position.x + Math.sin(facing) * 0.36 * seconds;
				const z = position.z + Math.cos(facing) * 0.36 * seconds;
				const bumps = office.paths.wallAt(x, z, 0.24) !== undefined || z > OFFICE_BOUNDS.terrace - 0.4 || Math.hypot(cat.at.x - x, cat.at.z - z) < 0.4 || [...office.people].some(({ at }) => Math.hypot(at.x - x, at.z - z) < 0.42);
				if (bumps) turning = 0.5 + Math.random() * 1.1;
				else position.set(x, 0, z);
			}
			object.rotation.y = facing;
			light.update(office.dials, office.grid, position.x, position.z, seconds);
		},
	};
}

export function makeFish(): Gadget {
	const object = new THREE.Group();
	const body = new THREE.SphereGeometry(1, 12, 8).scale(0.028, 0.05, 0.095);
	const fin = new THREE.ConeGeometry(0.045, 0.07, 4).rotateX(-Math.PI / 2).scale(0.3, 1, 1).translate(0, 0, -0.115);
	const { x, y, z } = FISH_TANK;
	const swimming = ["#ff8a1f", "#ffd23f", "#ff5d7a", "#ff8a1f", "#5ee0ff", "#ffffff", "#ffb03a", "#c58bff", "#ff8a1f"].map((color, index) => {
		const material = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(0.9) });
		const fish = new THREE.Group();
		const tail = new THREE.Mesh(fin, material);
		fish.add(new THREE.Mesh(body, material), tail);
		fish.scale.setScalar(0.8 + ((index * 37) % 10) / 14);
		object.add(fish);
		return { fish, tail, own: index * 1.7 };
	});
	const reach = (z[1] - z[0]) / 2 - 0.22;
	return {
		object,
		update(_seconds, now) {
			for (const { fish, tail, own } of swimming) {
				const lap = now * (0.16 + 0.03 * (own % 3)) + own * 3;
				fish.position.set((x[0] + x[1]) / 2 + Math.sin(lap * 2.3 + own) * 0.09, lerp(y[0] + 0.1, y[1] - 0.1, 0.5 + 0.42 * Math.sin(now * 0.31 + own * 2)), (z[0] + z[1]) / 2 - Math.sin(lap) * reach);
				fish.rotation.y = (Math.cos(lap) > 0 ? Math.PI : 0) + Math.sin(now * 7 + own) * 0.16;
				tail.rotation.y = Math.sin(now * 9 + own) * 0.5;
			}
		},
	};
}

const SPARKS = 26;

export interface Fire extends Gadget {
	lit: boolean;
}

export function makeFire(dials: Dials): Fire {
	const object = new THREE.Group();
	object.position.set(FIRE_PIT[0], 0.34, FIRE_PIT[1]);
	const flame = new THREE.ShaderMaterial({
		uniforms: { time: dials.time },
		transparent: true,
		depthWrite: false,
		blending: THREE.AdditiveBlending,
		side: THREE.DoubleSide,
		vertexShader: "varying vec2 at; void main() { at = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
		fragmentShader: `uniform float time; varying vec2 at;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
	float lick = noise(vec2(at.x * 5.0, at.y * 3.0 - time * 2.6)) * 0.6 + noise(vec2(at.x * 11.0, at.y * 6.0 - time * 4.4)) * 0.4;
	float fire = smoothstep(0.0, 0.55, (1.0 - abs(at.x - 0.5) * 2.0) * 1.25 - at.y * 1.05 + (lick - 0.5) * 0.95) * smoothstep(0.0, 0.08, at.y);
	gl_FragColor = vec4(mix(vec3(1.0, 0.16, 0.02), vec3(1.0, 0.72, 0.25), smoothstep(0.3, 0.95, fire - at.y * 0.25)) * fire * 1.35, fire);
}`,
	});
	for (let turn = 0; turn < 4; turn += 1) {
		const sheet = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.82).translate(0, 0.4, 0), flame);
		sheet.rotation.y = (turn * Math.PI) / 4;
		sheet.renderOrder = 6;
		object.add(sheet);
	}
	const glow = new THREE.PointLight("#ff8a3c", 0, 7, 1.6);
	glow.position.y = 0.55;
	const places = new Float32Array(SPARKS * 3);
	const own = Array.from({ length: SPARKS }, () => Math.random());
	const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(places, 3));
	const sparks = new THREE.Points(geometry, new THREE.PointsMaterial({ size: 0.022, color: new THREE.Color(4, 1.5, 0.4), transparent: true, depthWrite: false }));
	sparks.frustumCulled = false;
	object.add(glow, sparks);
	return {
		object,
		lit: true,
		update(_seconds, now) {
			// The light itself stays: without it every surface would need a new shader.
			for (const part of object.children) if (part !== glow) part.visible = this.lit;
			glow.intensity = (this.lit ? 1 : 0) * (4.2 + Math.sin(now * 11) * 0.8 + Math.sin(now * 23) * 0.6) * (0.35 + 0.65 * dials.night.value);
			for (const [index, seed] of own.entries()) {
				const rise = (seed + now * (0.22 + seed * 0.2)) % 1;
				places.set([Math.sin(seed * 40 + rise * 5) * 0.22 * (0.4 + rise), 0.25 + rise * 1.7, Math.cos(seed * 70 + rise * 4) * 0.22 * (0.4 + rise)], index * 3);
			}
			geometry.attributes.position.needsUpdate = true;
		},
	};
}

const TILES = 8;
const BEATS_PER_SECOND = 2;
const DISCO = ["#ff1f8a", "#18c8ff", "#ff8a14", "#7a35ff"].map((color) => new THREE.Color(color));

/** Glows faintly on its own; a party lights it up, and whoever stands on it. */
export function makeDanceFloor(dials: Dials, cut: THREE.Plane[], dancing: () => boolean): Gadget {
	const object = new THREE.Group();
	const tiles = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.565, 0.565).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial(), TILES * TILES);
	const place = new THREE.Object3D();
	const color = new THREE.Color();
	const [x, z] = DANCE_FLOOR.at;
	for (let tile = 0; tile < TILES * TILES; tile += 1) {
		place.position.set(x + ((tile % TILES) - 3.5) * 0.48, 0.083, z + (Math.floor(tile / TILES) - 3.5) * 0.48);
		place.scale.setScalar(0.8);
		place.updateMatrix();
		tiles.setMatrixAt(tile, place.matrix);
		tiles.setColorAt(tile, color.set("#111111"));
	}
	const mirrorBall = new THREE.Mesh(new THREE.IcosahedronGeometry(0.27, 3), new THREE.MeshStandardMaterial({ color: "#ffffff", metalness: 1, roughness: 0.12, flatShading: true, envMapIntensity: 2.4, clippingPlanes: cut }));
	mirrorBall.position.set(x, 3.45, z);
	const rod = new THREE.Mesh(tube(0.008, 0.008, 0.8), new THREE.MeshBasicMaterial({ color: "#222222", clippingPlanes: cut }));
	rod.position.set(x, 4.05, z);
	object.add(tiles, mirrorBall, rod);
	let power = 0;
	let shownBeat = -1;
	return {
		object,
		update(seconds, now) {
			const goal = dancing() ? 1 : 0.03;
			power += (goal - power) * Math.min(1, seconds * 2);
			mirrorBall.rotation.y = now * 0.5;
			// A quiet floor changes with the beat; only a party fades each tile in between.
			const beat = Math.floor(now * (power > 0.3 ? BEATS_PER_SECOND : 0.4));
			dials.disco.value.copy(DISCO[beat % DISCO.length]).multiplyScalar(power > 0.3 ? power * 0.5 : 0);
			if (power < 0.3 && beat === shownBeat) return;
			shownBeat = beat;
			const fade = power > 0.3 ? 1 - ((now * BEATS_PER_SECOND) % 1) * 0.55 : 1;
			for (let tile = 0; tile < TILES * TILES; tile += 1) {
				const [across, along] = [tile % TILES, Math.floor(tile / TILES)];
				const dance = (beat >> 3) % 3;
				const lit = dance === 0 ? (across + along + beat) % 2 === 1 : dance === 1 ? Math.floor(Math.hypot(across - 3.5, along - 3.5) + 200 - (beat % 180)) % 3 === 0 : (across * 7 + along * 13 + beat * 5) % 5 < 2;
				const level = (lit ? 1.5 * fade : 0.05) * (0.06 + power * 0.95) + 0.012;
				tiles.setColorAt(tile, color.copy(DISCO[(across * 3 + along * 5 + beat) % 4]).multiplyScalar(level));
			}
			if (tiles.instanceColor) tiles.instanceColor.needsUpdate = true;
		},
	};
}

const PIECES = 1100;
const CEILING = 4.3;

export interface Confetti extends Gadget {
	/** Thrown from each of these places at once. */
	burst(from: readonly THREE.Vector3[]): void;
}

export function makeConfetti(): Confetti {
	const object = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.035, 0.055), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), PIECES);
	const color = new THREE.Color();
	const place = new THREE.Object3D();
	const pieces = Array.from({ length: PIECES }, (_, index) => {
		object.setColorAt(index, color.set(["#ff4d6d", "#ffd23f", "#3bceac", "#4f86f0", "#b388ff", "#ffffff"][index % 6]));
		return { at: new THREE.Vector3(0, -9, 0), way: new THREE.Vector3(), own: Math.random() * 6 };
	});
	object.frustumCulled = false;
	object.visible = false;
	let left = 0;
	return {
		object,
		burst(from) {
			object.visible = true;
			left = 9;
			for (const [index, { at, way }] of pieces.entries()) {
				const { x, y, z } = from[index % from.length];
				at.set(x + (Math.random() - 0.5) * 0.6, y, z + (Math.random() - 0.5) * 0.6);
				const angle = Math.random() * Math.PI * 2;
				const speed = Math.random() * 3.4;
				way.set(Math.cos(angle) * speed, 2 + Math.random() * 3.6, Math.sin(angle) * speed);
			}
		},
		update(seconds, now) {
			if (!object.visible) return;
			left -= seconds;
			if (left < 0) object.visible = false;
			for (const [index, { at, way, own }] of pieces.entries()) {
				if (at.y > 0.02 || way.y > 0) {
					way.y -= 5.2 * seconds;
					way.multiplyScalar(1 - seconds * 1.7);
					way.y = Math.max(-1.1, way.y);
					at.addScaledVector(way, seconds);
					at.x += Math.sin(now * 3 + own * 9) * seconds * 0.35;
					if (at.y > CEILING) {
						at.y = CEILING;
						way.y = 0;
					} else if (at.y < 0.015) {
						at.y = 0.015;
						way.set(0, 0, 0);
					}
				}
				place.position.copy(at);
				if (at.y > 0.02) place.rotation.set(now * 5 + own, now * 3 + own, own);
				else place.rotation.set(-Math.PI / 2, 0, own);
				place.updateMatrix();
				object.setMatrixAt(index, place.matrix);
			}
			object.instanceMatrix.needsUpdate = true;
		},
	};
}
