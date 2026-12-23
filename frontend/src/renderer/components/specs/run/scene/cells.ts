// Fork addition (Specs): the cell bodies. Each is a real surface: a lumpy soma that flows into thick dendrite
// roots, made once as a few variants and then placed many times. The fibres in ribbons.ts carry on from the roots.
import * as THREE from "three";
import { InstancePool, lightMaterial, type SharedUniforms } from "./gl-parts";
import { randomFrom } from "./network-plan";

export interface CellShape {
	geometry: THREE.BufferGeometry;
	roots: Array<{ at: THREE.Vector3; way: THREE.Vector3; radius: number }>;
}

const GRID = 38;
const REACH = 2.5;

type Cone = { a: THREE.Vector3; b: THREE.Vector3; ra: number; rb: number };

function directions(count: number, random: () => number): THREE.Vector3[] {
	const out: THREE.Vector3[] = [];
	for (let tries = 0; out.length < count && tries < 400; tries += 1) {
		const v = new THREE.Vector3(random() * 2 - 1, random() * 2 - 1, (random() * 2 - 1) * 0.8);
		if (v.length() < 0.2 || v.length() > 1) continue;
		v.normalize();
		if (out.every((o) => o.dot(v) < 0.45)) out.push(v);
	}
	return out;
}

/** The surface where `field` is zero, as a mesh with one vertex in every cell the surface passes (surface nets). */
function surface(field: (x: number, y: number, z: number) => number): THREE.BufferGeometry {
	const n = GRID + 1;
	const step = (REACH * 2) / GRID;
	const at = (i: number) => i * step - REACH;
	const values = new Float32Array(n * n * n);
	const id = (x: number, y: number, z: number) => x + n * (y + n * z);
	for (let z = 0; z < n; z += 1) for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) values[id(x, y, z)] = field(at(x), at(y), at(z));

	const vertexOf = new Int32Array(n * n * n).fill(-1);
	const points: number[] = [];
	const normals: number[] = [];
	const e = step * 0.4;
	for (let z = 0; z < GRID; z += 1) {
		for (let y = 0; y < GRID; y += 1) {
			for (let x = 0; x < GRID; x += 1) {
				let hits = 0;
				let px = 0;
				let py = 0;
				let pz = 0;
				const crossing = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => {
					const a = values[id(x + ax, y + ay, z + az)]!;
					const b = values[id(x + bx, y + by, z + bz)]!;
					if (a < 0 === b < 0) return;
					const k = a / (a - b);
					px += ax + (bx - ax) * k;
					py += ay + (by - ay) * k;
					pz += az + (bz - az) * k;
					hits += 1;
				};
				for (let u = 0; u < 2; u += 1) {
					for (let v = 0; v < 2; v += 1) {
						crossing(0, u, v, 1, u, v);
						crossing(u, 0, v, u, 1, v);
						crossing(u, v, 0, u, v, 1);
					}
				}
				if (!hits) continue;
				const wx = at(x) + (px / hits) * step;
				const wy = at(y) + (py / hits) * step;
				const wz = at(z) + (pz / hits) * step;
				vertexOf[id(x, y, z)] = points.length / 3;
				points.push(wx, wy, wz);
				const normal = new THREE.Vector3(
					field(wx + e, wy, wz) - field(wx - e, wy, wz),
					field(wx, wy + e, wz) - field(wx, wy - e, wz),
					field(wx, wy, wz + e) - field(wx, wy, wz - e),
				).normalize();
				normals.push(normal.x, normal.y, normal.z);
			}
		}
	}

	const index: number[] = [];
	const face = (a: number, b: number, c: number, d: number, flip: boolean) => {
		if (a < 0 || b < 0 || c < 0 || d < 0) return;
		if (flip) index.push(a, c, b, a, d, c);
		else index.push(a, b, c, a, c, d);
	};
	for (let z = 1; z < GRID; z += 1) {
		for (let y = 1; y < GRID; y += 1) {
			for (let x = 1; x < GRID; x += 1) {
				const inside = values[id(x, y, z)]! < 0;
				if (inside !== values[id(x + 1, y, z)]! < 0)
					face(vertexOf[id(x, y - 1, z - 1)]!, vertexOf[id(x, y, z - 1)]!, vertexOf[id(x, y, z)]!, vertexOf[id(x, y - 1, z)]!, !inside);
				if (inside !== values[id(x, y + 1, z)]! < 0)
					face(vertexOf[id(x - 1, y, z - 1)]!, vertexOf[id(x - 1, y, z)]!, vertexOf[id(x, y, z)]!, vertexOf[id(x, y, z - 1)]!, !inside);
				if (inside !== values[id(x, y, z + 1)]! < 0)
					face(vertexOf[id(x - 1, y - 1, z)]!, vertexOf[id(x, y - 1, z)]!, vertexOf[id(x, y, z)]!, vertexOf[id(x - 1, y, z)]!, !inside);
			}
		}
	}
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
	geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
	geometry.setIndex(index);
	return geometry;
}

const blend = (a: number, b: number, k: number) => {
	const h = Math.max(0, k - Math.abs(a - b)) / k;
	return Math.min(a, b) - h * h * k * 0.25;
};

export function cellShape(seed: number, arms: number, length = 1): CellShape {
	const random = randomFrom(seed);
	const cones: Cone[] = [];
	const roots = directions(arms, random).map((way) => {
		const side = new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(0.55);
		const elbow = way.clone().multiplyScalar(1.15);
		const reach = 1.15 + (0.55 + random() * 0.4) * length;
		const at = way.clone().multiplyScalar(reach).add(side.multiplyScalar(length));
		at.clampLength(0, REACH - 0.35);
		const thick = 0.34 + random() * 0.16;
		const radius = 0.15 + random() * 0.05;
		cones.push({ a: way.clone().multiplyScalar(0.35), b: elbow, ra: thick * 1.35, rb: thick * 0.72 }, { a: elbow, b: at, ra: thick * 0.72, rb: radius });
		return { at, way: at.clone().sub(elbow).normalize(), radius };
	});
	const squash = [0.82 + random() * 0.18, 0.72 + random() * 0.2, 0.78 + random() * 0.16] as const;
	const phase = random() * 20;
	const field = (x: number, y: number, z: number) => {
		let d = Math.hypot(x / squash[0], y / squash[1], z / squash[2]) * 0.8 - 0.8;
		for (const { a, b, ra, rb } of cones) {
			const bx = b.x - a.x;
			const by = b.y - a.y;
			const bz = b.z - a.z;
			const k = Math.min(1, Math.max(0, ((x - a.x) * bx + (y - a.y) * by + (z - a.z) * bz) / (bx * bx + by * by + bz * bz)));
			d = blend(d, Math.hypot(x - a.x - bx * k, y - a.y - by * k, z - a.z - bz * k) - (ra + (rb - ra) * k), 0.42);
		}
		return d + 0.045 * Math.sin(x * 4.1 + phase) * Math.sin(y * 3.7 + phase * 1.7) * Math.sin(z * 4.4 - phase) + 0.02 * Math.sin(x * 9 + y * 7 - z * 8 + phase);
	};
	return { geometry: surface(field), roots };
}

const VERTEX = /* glsl */ `
attribute vec3 at;
attribute vec4 body; // radius, birth, tone, seed
attribute vec2 work; // works from, works until
attribute vec4 turn; // which way it lies
varying vec3 vLocal, vNormal2, vEye;
varying vec2 vOff;
varying float vWork, vTone, vFog, vAge, vX, vSeed;
vec3 turned(vec3 v) { return v + 2.0 * cross(turn.xyz, cross(turn.xyz, v) + turn.w * v); }
void main() {
	float age = uTime - body.y;
	float grow = age <= 0.0 ? 0.0 : 1.0 - exp(-age * 4.5);
	vWork = working(work);
	float far = smoothstep(0.7, 2.2, length(position));
	float push = mix(grow, grow * smoothstep(0.1, 0.9, age), far);
	float breathe = 1.0 + (0.015 + 0.035 * vWork) * sin(uTime * (1.6 + vWork * 3.0) + body.w * 40.0);
	vec4 middle = modelViewMatrix * vec4(at, 1.0);
	vec4 here = modelViewMatrix * vec4(at + turned(position) * body.x * push * breathe, 1.0);
	vNormal2 = normalize(mat3(modelViewMatrix) * turned(normal));
	vEye = normalize(-here.xyz);
	vLocal = position;
	vOff = (here.xy - middle.xy) / (body.x * length(modelViewMatrix[0].xyz));
	vTone = body.z;
	vSeed = body.w;
	vAge = age;
	vFog = clamp(1.18 - (-here.z - 14.0) * 0.085, 0.3, 1.0);
	vec4 clip = projectionMatrix * here;
	vX = clip.x / clip.w;
	gl_Position = grow <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : clip;
}
`;

const FRAGMENT = /* glsl */ `
varying vec3 vLocal, vNormal2, vEye;
varying vec2 vOff;
varying float vWork, vTone, vFog, vAge, vX, vSeed;
float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 p) {
	vec3 i = floor(p), f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
		mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
void main() {
	vec3 p = vLocal + vSeed * 31.0;
	float grain = noise(p * 5.0), fine = noise(p * 13.0);
	vec3 bump = vec3(noise(p * 7.0 + 3.1) - 0.5, noise(p * 7.0 + 9.7) - 0.5, 0.0);
	vec3 n = normalize(vNormal2 + bump * 0.55);
	float facing = clamp(dot(n, vEye), 0.0, 1.0);
	float rim = pow(1.0 - facing, 2.3);
	float light = 0.5 + 0.5 * dot(n, normalize(vec3(-0.45, 0.75, 0.5)));

	float reach = uDone * 0.95 - 1.2;
	float wave = uDone < 0.0 ? 0.0 : exp(-pow((vX - reach) * 5.0, 2.0));
	float tone = max(vTone, uDone < 0.0 ? 0.0 : smoothstep(0.05, -0.1, vX - reach) * 0.55);
	vec3 glow = toned(tone);
	float dead = step(vTone, -0.5);
	float power = clamp(vWork + exp(-max(vAge, 0.0) * 1.4) + wave, 0.0, 1.0) * (1.0 - dead * 0.85);

	vec3 flesh = mix(uPanel, mix(uDeep, glow, 0.25 + 0.3 * tone * step(0.0, tone)), mix(0.16, 0.42, uSolid) + 0.5 * light * light + 0.16 * (grain - 0.5) + 0.1 * (fine - 0.5));
	float inner = exp(-dot(vOff, vOff) * mix(2.6, 1.5, power)) * facing;
	vec3 color = mix(flesh, glow, clamp(inner * (0.4 + power * 0.5), 0.0, 1.0));
	color = mix(color, uHot, clamp(exp(-dot(vOff, vOff) * 7.0) * facing * (0.35 + power * 0.6) * (0.7 + 0.5 * grain), 0.0, 1.0) * (1.0 - dead));
	color = mix(color, glow, rim * (0.62 + 0.38 * power));
	float arc = pow(1.0 - abs(noise(p * 2.6 + vec3(0.0, uTime * 1.7, uTime * 0.9)) - 0.5) * 2.0, 16.0);
	color = mix(color, uHot, clamp(arc * power * (0.45 + 0.55 * rim) + rim * power * 0.35, 0.0, 1.0));
	float a = mix(0.97, 0.45, dead) * uLight;
	color = mix(mix(uPanel, color, 0.35), color, vFog);
	gl_FragColor = vec4(color * a, a);
}
`;

export function createCells(shared: SharedUniforms, shape: CellShape, capacity: number) {
	const material = lightMaterial(shared, { vertex: VERTEX, fragment: FRAGMENT, depthTest: true });
	material.depthWrite = true;
	material.side = THREE.FrontSide;
	return new InstancePool(shape.geometry, material, capacity, { at: 3, body: 4, work: 2, turn: 4 });
}
export type CellPool = ReturnType<typeof createCells>;
