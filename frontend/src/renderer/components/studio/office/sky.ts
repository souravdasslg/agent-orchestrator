// Fork addition (Crew). What is outside the office: the sky by the hour, and
// a city of towers whose windows light up as it gets dark. Both are drawn in
// their shaders, so the whole city is one draw call.
import * as THREE from "three";
import type { Dials } from "./light";

const NOISE = `
float hash2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float hash3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y);
}
float clouds(vec2 p) {
	float sum = 0.0, part = 0.5;
	for (int i = 0; i < 5; i++) { sum += part * noise(p); p = p * 2.03 + 17.0; part *= 0.5; }
	return sum;
}`;

const SKY = `
uniform vec3 zenith, horizon, haze, sun, sunDirection, backdrop; uniform float night, time, mist;
vec3 skyAt(vec3 to, float disc) {
	vec3 color = mix(horizon, zenith, pow(smoothstep(0.0, 0.62, max(to.y, 0.0)), 0.62));
	float s = max(dot(to, sunDirection), 0.0);
	float up = smoothstep(-0.12, 0.05, sunDirection.y);
	color += sun * up * (pow(s, 6.0) * 0.035 + pow(s, 60.0) * 0.10);
	return color + sun * up * disc * smoothstep(0.99955, 0.9998, s) * 18.0;
}
/** Far things fade into the air, and all of it does while the office is looked at from above. */
vec3 throughAir(vec3 color, vec3 air, float amount) { return mix(mix(color, air, amount), backdrop, mist); }`;

export function makeSky(dials: Dials): THREE.Mesh {
	const material = new THREE.ShaderMaterial({
		uniforms: dials,
		side: THREE.BackSide,
		depthWrite: false,
		vertexShader: `varying vec3 way;
void main() { way = position; vec4 place = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = place.xyww; }`,
		fragmentShader: `${NOISE}${SKY}
uniform vec3 moonDirection; varying vec3 way;
void main() {
	vec3 to = normalize(way);
	vec3 color = skyAt(to, 1.0);
	if (to.y > 0.01) {
		vec2 at = to.xz / (to.y + 0.12);
		float large = clouds(at * 1.5 + time * 0.006), small = clouds(at * 3.1 - time * 0.004 + large);
		float cloud = smoothstep(0.48, 0.86, large * 0.72 + small * 0.36) * smoothstep(0.01, 0.2, to.y);
		vec3 lit = mix(horizon * 1.05, sun * 0.22 + zenith * 0.55 + 0.10 * (1.0 - night), 0.55) + sun * pow(max(dot(to, sunDirection), 0.0), 8.0) * 0.12;
		color = mix(color, lit * (1.0 - small * 0.25), cloud * 0.72 * (1.0 - night * 0.55));
		vec3 cell = floor(to * 220.0);
		float star = step(0.9972, hash3(cell)) * (1.0 - cloud) * night * smoothstep(0.03, 0.3, to.y);
		color += star * (0.65 + 0.325 * sin(time * 2.0 + hash3(cell + 3.0) * 40.0)) * vec3(0.8, 0.9, 1.0) * 1.6;
	}
	float moon = dot(to, moonDirection);
	color += night * (smoothstep(0.99975, 0.99985, moon) * vec3(1.2, 1.2, 1.08) * (0.75 + 0.35 * noise(to.xy * 90.0)) * 1.6 + pow(max(moon, 0.0), 420.0) * 0.18 * vec3(0.7, 0.8, 1.0));
	gl_FragColor = vec4(mix(color, backdrop, mist), 1.0);
}`,
	});
	const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 24), material);
	sky.frustumCulled = false;
	sky.renderOrder = -10;
	return sky;
}

/** The street, far below the office's floor. */
const GROUND = -96;
const BLOCK = { x: 62, z: 58 };
/** The middle of the office, which the city is laid out around. */
const CENTRE = 4;

const FACADES = { classic: 0, glass: 1, brick: 2, plain: 3, roof: 4, tank: 5, mast: 6 } as const;

interface Tower {
	at: readonly [x: number, y: number, z: number];
	size: readonly [width: number, height: number, depth: number];
	seed: number;
	facade: number;
}

/** The same city every time. */
function layOutCity(): Tower[] {
	let state = 11;
	const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
	const towers: Tower[] = [];
	const add = (x: number, z: number, width: number, depth: number, foot: number, height: number, seed: number, facade: number) => towers.push({ at: [x, foot + height / 2, z], size: [width, height, depth], seed, facade });
	// The one the office is on top of.
	add(CENTRE, CENTRE, 44.4, 28.4, GROUND, -GROUND - 0.35, 0.37, FACADES.glass);
	for (let column = -9; column <= 9; column += 1) {
		for (let row = -9; row <= 9; row += 1) {
			const x = column * BLOCK.x + CENTRE;
			const z = row * BLOCK.z + CENTRE;
			const away = Math.hypot(x - CENTRE, z - CENTRE);
			if (away < 50 || away > 560) continue;
			const pair = random() < 0.35;
			for (let each = 0; each < (pair ? 2 : 1); each += 1) {
				const width = pair ? random() * 6 + 17 : random() * 14 + 24;
				const depth = random() * 12 + 22;
				const left = x + (pair ? (each ? 13 : -13) : random() * 8 - 4);
				const front = z + random() * 8 - 4;
				const near = away < 130;
				const height = random() < 0.16 && !near ? random() * 90 + 130 : random() * 62 + (near ? 42 : 52);
				const seed = random();
				const facade = Math.floor(random() * 4);
				const top = GROUND + height;
				if (random() < 0.45) {
					add(left, front, width, depth, GROUND, height * 0.62, seed, facade);
					add(left, front, width * 0.74, depth * 0.76, GROUND + height * 0.62, height * 0.38, seed, facade);
					if (random() < 0.4) add(left, front, width * 0.4, depth * 0.4, top, height * 0.1 + 3, seed, FACADES.roof);
				} else {
					add(left, front, width, depth, GROUND, height, seed, facade);
					add(left + random() * 6 - 3, front + random() * 6 - 3, 5 + random() * 5, 4 + random() * 4, top, 2.6 + random() * 2, seed, FACADES.roof);
					if (random() < 0.35) add(left - width * 0.3, front + depth * 0.28, 2.6, 2.6, top, 3.4, seed, FACADES.tank);
				}
				if (height > 125 && random() < 0.7) add(left, front, 0.7, 0.7, top, 18 + random() * 14, seed, FACADES.mast);
			}
		}
	}
	return towers;
}

/** Tall towers beyond the terrace, for the telescope. */
export const CITY_SIGHTS: readonly THREE.Vector3[] = layOutCity()
	.filter(({ at, size, facade }) => at[2] > 120 && size[1] > 95 && facade < FACADES.roof)
	.slice(0, 12)
	.map(({ at, size }) => new THREE.Vector3(at[0], at[1] + size[1] * 0.3, at[2]));

const TOWER_COLOR = `
	vec3 wall = kind < 0.5 ? mix(vec3(0.46, 0.42, 0.37), vec3(0.60, 0.54, 0.46), seed)
		: kind < 1.5 ? mix(vec3(0.20, 0.22, 0.25), vec3(0.32, 0.35, 0.38), seed)
		: kind < 2.5 ? mix(vec3(0.42, 0.23, 0.17), vec3(0.55, 0.35, 0.25), seed)
		: kind < 3.5 ? vec3(0.66, 0.65, 0.62) : kind < 4.5 ? vec3(0.33, 0.33, 0.34) : kind < 5.5 ? vec3(0.34, 0.24, 0.17) : vec3(0.4);`;

const WINDOWS = `
	float along = abs(normal.x) > 0.5 ? local.z : local.x;
	vec2 bay = kind < 0.5 ? vec2(3.1, 3.5) : kind < 1.5 ? vec2(1.75, 3.7) : kind < 2.5 ? vec2(2.5, 3.3) : vec2(4.4, 3.6);
	vec2 frame = kind < 0.5 ? vec2(0.27, 0.24) : kind < 1.5 ? vec2(0.045, 0.10) : kind < 2.5 ? vec2(0.28, 0.22) : vec2(0.10, 0.26);
	vec2 q = vec2(along, place.y) / bay, in1 = fract(q), id = floor(q), soft = fwidth(q) * 0.8 + 0.004;
	vec2 open = smoothstep(frame - soft, frame + soft, in1) * (1.0 - smoothstep(1.0 - frame - soft, 1.0 - frame + soft, in1));
	float distant = smoothstep(0.25, 1.1, max(soft.x, soft.y));
	float window = mix(open.x * open.y, (1.0 - 2.0 * frame.x) * (1.0 - 2.0 * frame.y), distant);
	float face = dot(normal, vec3(3.0, 0.0, 7.0));
	float room = hash2(id + face + seed * 91.0), level = hash2(vec2(id.y, seed * 37.0 + face));
	vec3 bounce = reflect(view, normal);
	bounce.y = abs(bounce.y);
	vec3 glass = skyAt(normalize(bounce + vec3(hash2(id + 2.0) - 0.5, hash2(id + 5.0) - 0.5, 0.0) * 0.05), 0.0) * (0.24 + 0.5 * pow(1.0 - abs(dot(view, normal)), 3.0)) * (0.75 + 0.4 * room);
	float lamp = step(room, (0.10 + 0.42 * night) * (0.45 + 1.1 * level)) * smoothstep(0.0, 0.35, night + 0.05);
	vec3 warm = mix(vec3(1.0, 0.62, 0.28), vec3(0.78, 0.88, 1.0), step(0.82, hash2(id + 9.0)));
	float curtain = mix(1.0, 0.55 + 0.45 * step(in1.y, 0.35 + 0.6 * hash2(id + 21.0)), 0.7 * (1.0 - distant));
	color = mix(color, glass, window) + warm * mix(lamp, 0.30 * night, distant) * (0.45 + 0.55 * hash2(id + 13.0)) * curtain * 0.5 * night * window;`;

function makeTowers(dials: Dials): THREE.InstancedMesh {
	const towers = layOutCity();
	const material = new THREE.ShaderMaterial({
		uniforms: dials,
		vertexShader: `attribute vec2 kindOf; varying vec3 place, side, local; varying vec2 what;
void main() {
	what = kindOf;
	vec4 world = instanceMatrix * vec4(position, 1.0);
	place = world.xyz;
	side = normal;
	local = position * vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
	gl_Position = projectionMatrix * viewMatrix * world;
}`,
		fragmentShader: `${NOISE}${SKY}
varying vec3 place, side, local; varying vec2 what;
void main() {
	vec3 normal = normalize(side), view = normalize(place - cameraPosition);
	float seed = what.x, kind = what.y;
	${TOWER_COLOR}
	vec3 color = wall * (sun * max(dot(normal, sunDirection), 0.0) * 0.44 * smoothstep(-0.05, 0.08, sunDirection.y) + mix(horizon, zenith, 0.45) * (0.5 + 0.5 * normal.y) * 0.62 + vec3(0.012, 0.014, 0.022));
	if (abs(normal.y) < 0.5 && kind < 3.5) { ${WINDOWS} }
	else if (normal.y > 0.5) color *= 0.8;
	if (kind > 5.5) color += vec3(1.0, 0.06, 0.03) * step(0.94, fract(time * 0.55 + seed)) * 2.0 * night;
	float low = smoothstep(10.0, ${GROUND.toFixed(1)}, place.y);
	vec3 air = mix(haze, horizon, 0.45) + sun * pow(max(dot(view, sunDirection), 0.0), 6.0) * 0.045 * smoothstep(-0.12, 0.05, sunDirection.y) + vec3(0.20, 0.10, 0.035) * night * low * 0.8;
	float far = 1.0 - exp(-length(place - cameraPosition) * 0.0019);
	gl_FragColor = vec4(throughAir(color, air, clamp(far * (0.72 + 0.5 * low), 0.0, 0.985)), 1.0);
}`,
	});
	const geometry = new THREE.BoxGeometry(1, 1, 1);
	const mesh = new THREE.InstancedMesh(geometry, material, towers.length);
	const kinds = new Float32Array(towers.length * 2);
	const matrix = new THREE.Matrix4();
	for (const [index, { at, size, seed, facade }] of towers.entries()) {
		mesh.setMatrixAt(index, matrix.makeScale(...size).setPosition(...at));
		kinds.set([seed, facade], index * 2);
	}
	geometry.setAttribute("kindOf", new THREE.InstancedBufferAttribute(kinds, 2));
	mesh.frustumCulled = false;
	return mesh;
}

/** Streets with cars on them. */
function makeStreets(dials: Dials): THREE.Mesh {
	const material = new THREE.ShaderMaterial({
		uniforms: dials,
		vertexShader: "varying vec3 place; void main() { vec4 world = modelMatrix * vec4(position, 1.0); place = world.xyz; gl_Position = projectionMatrix * viewMatrix * world; }",
		fragmentShader: `${NOISE}${SKY}
varying vec3 place;
void main() {
	vec2 size = vec2(${BLOCK.x.toFixed(1)}, ${BLOCK.z.toFixed(1)}), block = (place.xz - ${CENTRE.toFixed(1)}) / size + 0.5, from = abs(fract(block) - 0.5) * size;
	float down = 1.0 - smoothstep(8.0, 9.0, size.x * 0.5 - from.x), across = 1.0 - smoothstep(8.0, 9.0, size.y * 0.5 - from.y), road = max(down, across);
	vec3 color = mix(vec3(0.20, 0.22, 0.17), vec3(0.09, 0.09, 0.10), road) * (mix(horizon, zenith, 0.4) * 0.8 + sun * max(sunDirection.y, 0.0) * 0.2);
	bool isDown = down > 0.5;
	float along = isDown ? place.z : place.x, side = isDown ? sign(fract(block.x) - 0.5) : sign(fract(block.y) - 0.5), off = isDown ? size.x * 0.5 - from.x : size.y * 0.5 - from.y;
	float lane = (along + side * time * 9.0) / 9.0;
	float car = step(0.72, hash2(vec2(floor(lane), floor(isDown ? block.x + 0.5 : block.y + 0.5) * 3.0 + side))) * smoothstep(0.32, 0.5, fract(lane)) * step(abs(off - 3.6), 1.2) * road;
	color += car * mix(vec3(1.0, 0.9, 0.7), vec3(1.0, 0.12, 0.06), step(0.0, side)) * (0.35 + 1.6 * night) + vec3(1.0, 0.6, 0.25) * night * road * 0.16;
	float far = 1.0 - exp(-length(place - cameraPosition) * 0.0030);
	gl_FragColor = vec4(throughAir(color, mix(haze, horizon, 0.45) + vec3(0.20, 0.10, 0.035) * night * 0.8, clamp(far * 1.15, 0.0, 0.99)), 1.0);
}`,
	});
	const streets = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600).rotateX(-Math.PI / 2), material);
	streets.position.set(CENTRE, GROUND, CENTRE);
	return streets;
}

export function makeCity(dials: Dials): THREE.Group {
	return new THREE.Group().add(makeTowers(dials), makeStreets(dials));
}

interface Hour {
	hour: number;
	zenith: THREE.Color;
	horizon: THREE.Color;
	haze: THREE.Color;
	sun: THREE.Color;
	sunStrength: number;
	/** The sky's light on the office. */
	sky: THREE.Color;
	skyStrength: number;
	lamps: number;
	night: number;
}

const HOURS: readonly Hour[] = ([
	[0, "#040816", "#131b38", "#10162c", "#9fb7ff", 0, "#5a78c8", 0.05, 1, 1],
	[4.8, "#0b1534", "#2c3358", "#222a48", "#9fb7ff", 0, "#6a86d0", 0.07, 1, 1],
	[6, "#3a5794", "#f2a98a", "#c99aa0", "#ffb58a", 1.4, "#a9b4e0", 0.38, 0.85, 0.35],
	[7.4, "#4c86cf", "#ffdcb0", "#dccfc4", "#ffdcb8", 3.4, "#c4d6f5", 0.72, 0.4, 0],
	[10, "#3a7dd2", "#c2e0f4", "#c3dbec", "#fff0d8", 5, "#cfe2ff", 1, 0.22, 0],
	[14, "#3577cc", "#c0dff4", "#c3dbec", "#fff2de", 5, "#cfe2ff", 1, 0.22, 0],
	[16.6, "#4278c0", "#f0dcbc", "#dccdb8", "#ffe2bf", 4.6, "#cfdcf2", 0.82, 0.36, 0],
	[17.7, "#4a70b4", "#ffc48c", "#c9a6a4", "#ffbd88", 4.2, "#c8c6e2", 0.66, 0.95, 0.12],
	[18.6, "#374a86", "#ff9468", "#a8748c", "#ff9058", 1.7, "#a8a2d4", 0.36, 1.05, 0.5],
	[19.5, "#141d42", "#5b4470", "#3c3660", "#9fb7ff", 0, "#6c78bc", 0.12, 1, 0.88],
	[21, "#070d24", "#1c2446", "#171e3a", "#9fb7ff", 0, "#5a78c8", 0.06, 1, 1],
	[24, "#040816", "#131b38", "#10162c", "#9fb7ff", 0, "#5a78c8", 0.05, 1, 1],
] as const).map(([hour, zenith, horizon, haze, sun, sunStrength, sky, skyStrength, lamps, night]) => ({
	hour, zenith: new THREE.Color(zenith), horizon: new THREE.Color(horizon), haze: new THREE.Color(haze), sun: new THREE.Color(sun), sunStrength, sky: new THREE.Color(sky), skyStrength, lamps, night,
}));

const WHITE = new THREE.Color("#ffffff");
const SUN_AWAY = 60;
const RADIANS = Math.PI / 180;

/** Turns every dial, and the one real light, to an hour of the day. */
export function setHour(dials: Dials, light: THREE.DirectionalLight, at: number): void {
	const hour = ((at % 24) + 24) % 24;
	const next = HOURS.findIndex((each) => each.hour > hour);
	const from = HOURS[next - 1];
	const to = HOURS[next];
	const k = (hour - from.hour) / (to.hour - from.hour);
	const between = (part: "sunStrength" | "skyStrength" | "lamps" | "night") => from[part] + (to[part] - from[part]) * k;
	const sunColor = from.sun.clone().lerp(to.sun, k);

	const past = (hour - 12.3) / 12;
	const height = 50 * Math.cos(past * Math.PI) * RADIANS + 0.02;
	const round = 124 * past * RADIANS;
	const sunWay = new THREE.Vector3(-Math.sin(round) * Math.cos(height), Math.sin(height), Math.cos(round) * Math.cos(height));
	const strength = between("sunStrength") * THREE.MathUtils.smoothstep(sunWay.y, -0.02, 0.06);

	dials.zenith.value.lerpColors(from.zenith, to.zenith, k);
	dials.horizon.value.lerpColors(from.horizon, to.horizon, k);
	dials.haze.value.lerpColors(from.haze, to.haze, k);
	dials.sunDirection.value.copy(sunWay);
	dials.sun.value.copy(sunColor).multiplyScalar(strength);
	dials.sky.value.lerpColors(from.sky, to.sky, k).multiplyScalar(between("skyStrength"));
	dials.bounce.value.copy(sunColor).lerp(WHITE, 0.3).multiplyScalar(strength / 5);
	dials.lamp.value = between("lamps");
	dials.night.value = between("night");

	const sinceMidnight = hour > 12.6 ? hour - 24.6 : hour - 0.6;
	const moon = (sinceMidnight / 8) * 1.1;
	dials.moonDirection.value.set(-Math.sin(moon) * 0.8, 0.52, Math.cos(moon) * 0.8).normalize();

	const sunny = strength > 0.02;
	light.color.set(sunny ? sunColor : "#8fa9e8");
	light.intensity = sunny ? strength : 0.1 * dials.night.value;
	light.position.copy(sunny ? sunWay : dials.moonDirection.value).multiplyScalar(SUN_AWAY).add(light.target.position);
}
