// Fork addition (Specs): everything drawn as a sprite that faces you: the light around neurons, the project's files, and flying letters.
import * as THREE from "three";
import { InstancePool, lightMaterial, type SharedUniforms } from "./gl-parts";

const quad = () => new THREE.PlaneGeometry(2, 2);

const NEURON_VERTEX = /* glsl */ `
attribute vec3 at;
attribute vec4 body; // radius, birth, tone, seed
attribute vec2 work; // works from, works until
varying vec2 vUv2;
varying float vWork, vTone, vShock, vFog, vAge, vX;
void main() {
	float age = uTime - body.y;
	float grow = age <= 0.0 ? 0.0 : 1.0 - exp(-age * 7.0) * cos(age * 11.0);
	vWork = working(work);
	vAge = age;
	float since = uTime - work.x;
	vShock = since > 0.0 && since < 1.1 ? since / 1.1 : -1.0;
	float breathe = 1.0 + 0.12 * vWork * sin(uTime * 5.0 + body.w * 40.0);
	vec4 here = modelViewMatrix * vec4(at, 1.0);
	here.xy += position.xy * body.x * 6.5 * grow * breathe;
	vUv2 = position.xy * 6.5;
	vTone = body.z;
	vFog = fogAt(here.z);
	vec4 clip = projectionMatrix * here;
	vX = clip.x / clip.w;
	gl_Position = grow <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : clip;
}
`;

const NEURON_FRAGMENT = /* glsl */ `
varying vec2 vUv2;
varying float vWork, vTone, vShock, vFog, vAge, vX;
void main() {
	float r = length(vUv2);
	float wave = finishWave(vX);
	float tone = finishTone(vTone, vX);
	vec3 base = toned(tone);
	float birth = exp(-max(vAge, 0.0) * 1.8);
	float power = clamp(vWork + birth + wave, 0.0, 1.0);
	float halo = exp(-r * mix(1.25, 0.8, power)) * smoothstep(6.4, 2.6, r);
	float ring = vShock < 0.0 ? 0.0 : exp(-pow((r - 1.0 - vShock * 4.6) * 3.2, 2.0)) * pow(1.0 - vShock, 1.6);
	vec3 color = mix(base, uHot, clamp(power * exp(-r * 1.6), 0.0, 0.7));
	float a = (halo * (0.12 + power * 0.7) + ring * 0.22) * (vTone < -0.5 ? 0.25 : 1.0);
	gl_FragColor = lit(color, a * vFog);
}
`;

export function createNeurons(shared: SharedUniforms, capacity: number) {
	return new InstancePool(quad(), lightMaterial(shared, { vertex: NEURON_VERTEX, fragment: NEURON_FRAGMENT }), capacity, {
		at: 3,
		body: 4,
		work: 2,
	});
}

const DUST_VERTEX = /* glsl */ `
attribute vec4 orbit; // distance from the middle, angle, height, seed
attribute float taken; // read at
uniform float uGather, uSpin;
varying vec2 vUv2;
varying float vA, vSoft, vLit;
void main() {
	float turn = orbit.y + uSpin * (1.6 / (0.6 + orbit.x * 0.22));
	float bob = sin(uTime * 0.5 + orbit.w * 30.0) * 0.05;
	float open = 1.0 - pow(1.0 - clamp(uGather * 1.3 - orbit.w * 0.3, 0.0, 1.0), 3.0);
	float far = orbit.x * mix(2.1, 1.0, open);
	vec4 here = modelViewMatrix * vec4(cos(turn) * far, orbit.z + bob, sin(turn) * far, 1.0);
	float depth = -here.z;
	float blur = clamp((16.5 - depth) / 6.0, 0.0, 1.0);
	float size = (0.017 + 0.02 * orbit.w * orbit.w) * (1.0 + blur * 3.4);
	size = max(size, depth * uPixel * 1.1);
	here.xy += position.xy * size;
	vec4 clip = projectionMatrix * here;
	float x = clip.x / clip.w;
	vUv2 = position.xy;
	vSoft = blur;
	vLit = step(0.93, orbit.w);
	float gone = taken > 0.0 ? 1.0 - smoothstep(taken, taken + 0.2, uTime) : 1.0;
	float fog = clamp(1.25 - (depth - 14.0) * 0.07, 0.16, 1.0);
	vA = mix(0.66, 0.026, pow(blur, 0.4)) * fog * gone * open * smoothstep(uFadeX + 0.05, uFadeX - 0.25, x);
	if (uDone >= 0.0) vA *= mix(1.0, 0.55, clamp(uDone / 2.0, 0.0, 1.0));
	gl_Position = clip;
}
`;

const DUST_FRAGMENT = /* glsl */ `
varying vec2 vUv2;
varying float vA, vSoft, vLit;
void main() {
	float r = length(vUv2);
	float dot_ = mix(smoothstep(1.0, 0.45, r), smoothstep(1.0, 0.75, r) * (0.75 + 0.25 * r), vSoft);
	gl_FragColor = lit(mix(mix(uMuted, uInk, 0.25), uAccent, vLit * 0.8 + vSoft * 0.7), dot_ * vA);
}
`;

export function createDust(shared: SharedUniforms, capacity: number) {
	const own = { uGather: { value: 0 }, uSpin: { value: 0 } };
	const pool = new InstancePool(
		quad(),
		lightMaterial(shared, { vertex: DUST_VERTEX, fragment: DUST_FRAGMENT, uniforms: own }),
		capacity,
		{ orbit: 4, taken: 1 },
	);
	const motes: Array<{ far: number; turn: number; y: number }> = [];
	let next = 0;
	return {
		pool,
		own,
		fill(count: number, random: () => number) {
			for (let i = motes.length; i < count; i += 1) {
				const seed = random();
				const far = 3.4 + 6.4 * random() ** 0.8;
				const turn = random() < 0.55 ? Math.floor(random() * 2) * Math.PI + far * 0.42 + (random() - 0.5) * 0.9 : random() * Math.PI * 2;
				const y = (random() + random() + random() - 1.5) * (1.5 - far * 0.1);
				motes.push({ far, turn, y });
				pool.add({ orbit: [far, turn, y, seed], taken: [0] });
			}
		},
		/** Takes a mote away, one on the left if there is any, and gives its place in the swarm. */
		take(time: number): THREE.Vector3 {
			const place = new THREE.Vector3();
			let at = 0;
			for (let i = 0; i < 24; i += 1) {
				at = (next * 37) % motes.length;
				next += 1;
				const { far, turn, y } = motes[at]!;
				// The same turn as in DUST_VERTEX.
				const now = turn + own.uSpin.value * (1.6 / (0.6 + far * 0.22));
				place.set(Math.cos(now) * far, y, Math.sin(now) * far);
				if (Math.cos(now) < -0.2) break;
			}
			pool.write(at, { taken: [time + 0.01] });
			return place;
		},
	};
}

const LETTER_VERTEX = /* glsl */ `
attribute vec3 from, via, to;
attribute vec4 trip; // birth, seconds, size at start, size at end
attribute vec3 kind; // letter, tone, seed
uniform vec2 uCells;
varying vec2 vCell;
varying vec2 vUv2;
varying float vA, vHeat, vTone, vDot;
void main() {
	float k = (uTime - trip.x) / trip.y;
	float e = k * k * (3.0 - 2.0 * k);
	vec3 along = mix(mix(from, via, e), mix(via, to, e), e);
	float loose = sin(k * 3.14159);
	along += loose * 0.1 * vec3(sin(kind.z * 50.0 + uTime * 2.0), cos(kind.z * 91.0 + uTime * 1.7), sin(kind.z * 23.0));
	float spin = loose * (kind.z - 0.5) * 2.4;
	float flip = loose * sin(kind.z * 71.0) * 0.8;
	vec2 p = position.xy;
	p.x *= cos(flip);
	p = mat2(cos(spin), sin(spin), -sin(spin), cos(spin)) * p;
	vec4 here = modelViewMatrix * vec4(along, 1.0);
	here.xy += p * (mix(trip.z, trip.w, e) + loose * trip.z * 0.35);
	vUv2 = position.xy;
	vCell = (vec2(mod(kind.x, uCells.x), floor(kind.x / uCells.x)) + vec2(position.x * 0.5 + 0.5, 0.5 - position.y * 0.5)) / uCells;
	vA = smoothstep(0.0, 0.08, k) * smoothstep(1.0, 0.9, k);
	vHeat = loose;
	vTone = kind.y;
	vDot = kind.x < 0.5 ? 1.0 : 0.0;
	gl_Position = k <= 0.0 || k >= 1.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * here;
}
`;

const LETTER_FRAGMENT = /* glsl */ `
uniform sampler2D uLetters;
varying vec2 vCell, vUv2;
varying float vA, vHeat, vTone, vDot;
void main() {
	float r = length(vUv2);
	float ink = vDot > 0.5 ? smoothstep(0.4, 0.15, r) : texture2D(uLetters, vCell).a;
	float glow = exp(-r * 3.2) * smoothstep(1.0, 0.6, r) * mix(0.32, 0.1, uSolid);
	vec3 color = mix(mix(uAccent, uOk, vTone), uHot, 0.35 + 0.4 * vHeat);
	gl_FragColor = lit(color, (ink + glow) * vA);
}
`;

const FIRST = 33;
const LAST = 126;
const COLUMNS = 16;
const ROWS = Math.ceil((LAST - FIRST + 2) / COLUMNS);
const CELL = 48;

export function letterIndex(char: string): number {
	const code = char.charCodeAt(0);
	return code >= FIRST && code <= LAST ? code - FIRST + 1 : 0;
}

function letterSheet(font: string): THREE.CanvasTexture {
	const canvas = document.createElement("canvas");
	canvas.width = COLUMNS * CELL;
	canvas.height = ROWS * CELL;
	const ctx = canvas.getContext("2d")!;
	ctx.font = `600 ${CELL * 0.62}px ${font}`;
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	ctx.fillStyle = "#fff";
	for (let code = FIRST; code <= LAST; code += 1) {
		const i = code - FIRST + 1;
		ctx.fillText(String.fromCharCode(code), ((i % COLUMNS) + 0.5) * CELL, (Math.floor(i / COLUMNS) + 0.52) * CELL);
	}
	const texture = new THREE.CanvasTexture(canvas);
	texture.flipY = false;
	texture.colorSpace = THREE.NoColorSpace;
	return texture;
}

export function createLetters(shared: SharedUniforms, capacity: number, font: string) {
	const sheet = letterSheet(font);
	const pool = new InstancePool(
		quad(),
		lightMaterial(shared, {
			vertex: LETTER_VERTEX,
			fragment: LETTER_FRAGMENT,
			uniforms: { uLetters: { value: sheet }, uCells: { value: new THREE.Vector2(COLUMNS, ROWS) } },
		}),
		capacity,
		{ from: 3, via: 3, to: 3, trip: 4, kind: 3 },
	);
	return { pool, sheet };
}

const GLOW_VERTEX = /* glsl */ `
varying vec2 vUv2;
void main() {
	vUv2 = position.xy;
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const GLOW_FRAGMENT = /* glsl */ `
varying vec2 vUv2;
uniform float uPower;
void main() {
	float r = length(vUv2);
	float a = pow(max(0.0, 1.0 - r), 2.2) * uPower;
	a += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.014 * step(r, 1.0);
	gl_FragColor = lit(mix(uAccent, uOk, uDone < 0.0 ? 0.0 : clamp(uDone / 2.0, 0.0, 0.7)), a);
}
`;

export function createGlow(shared: SharedUniforms) {
	const power = { value: 0 };
	const mesh = new THREE.Mesh(quad(), lightMaterial(shared, { vertex: GLOW_VERTEX, fragment: GLOW_FRAGMENT, uniforms: { uPower: power } }));
	return { mesh, power };
}
