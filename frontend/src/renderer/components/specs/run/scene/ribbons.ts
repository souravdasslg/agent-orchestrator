// Fork addition (Specs): the network's fibres. Each one is a curve that grows from its start, shaded as a
// round, translucent thread, and carries travelling sparks while its neuron works.
import * as THREE from "three";
import { InstancePool, lightMaterial, type SharedUniforms } from "./gl-parts";

const STEPS = 28;

function strip(): THREE.BufferGeometry {
	const shape = new THREE.BufferGeometry();
	const points: number[] = [];
	const index: number[] = [];
	for (let i = 0; i <= STEPS; i += 1) {
		points.push(i / STEPS, -1, 0, i / STEPS, 1, 0);
		if (i < STEPS) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
	}
	shape.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
	shape.setIndex(index);
	return shape;
}

const VERTEX = /* glsl */ `
attribute vec3 p0, p1, p2, p3;
attribute vec4 shape; // width at start, width at end, birth, seconds to grow
attribute vec4 life;  // works from, works until, seed, tone
attribute vec3 look;  // resting strength, sparks along it, kind: 0 a plain line, 1 a dendrite, 2 an axon
varying float vAlong, vSide, vHalf, vWork, vTone, vRest, vSeed, vSparks, vTip, vFog, vX, vCover, vThick, vKind;
vec3 curve(float t) {
	float s = 1.0 - t;
	vec3 at = s*s*s*p0 + 3.0*s*s*t*p1 + 3.0*s*t*t*p2 + t*t*t*p3;
	float seed = life.z * 60.0;
	vec3 stray = vec3(sin(t * 9.0 + seed) + 0.5 * sin(t * 17.0 + seed * 2.0), sin(t * 11.0 + seed * 1.7) + 0.5 * sin(t * 19.0 + seed), sin(t * 8.0 + seed * 2.3));
	return at + stray * 0.035 * distance(p0, p3) * min(1.0, 5.0 * t * s) * step(0.5, look.z);
}
void main() {
	float g = clamp((uTime - shape.z) / max(shape.w, 0.001), 0.0, 1.0);
	g = 1.0 - pow(1.0 - g, 3.0);
	float t = position.x * g;
	vec4 here = modelViewMatrix * vec4(curve(t), 1.0);
	vec4 ahead = modelViewMatrix * vec4(curve(min(t + 0.01, 1.0)), 1.0);
	vec4 behind = modelViewMatrix * vec4(curve(max(t - 0.01, 0.0)), 1.0);
	vec2 along = ahead.xy / -ahead.z - behind.xy / -behind.z;
	vec2 normal = normalize(vec2(-along.y, along.x) + 1e-6);
	vWork = working(life.xy);
	float pixel = -here.z * uPixel;
	float scale = length(modelViewMatrix[0].xyz);
	float taper = look.z > 1.5 ? t : look.z > 0.5 ? 1.0 - pow(1.0 - t, 1.8) : t;
	float body = look.z > 1.5 ? 0.72 + 0.5 * pow(abs(sin(t * distance(p0, p3) * 26.0)), 0.6)
		: look.z > 0.5 ? 1.0 + 0.28 * sin(t * 21.0 + life.z * 50.0) * smoothstep(0.1, 0.5, t) : 1.0;
	float want = mix(shape.x, shape.y, taper) * scale * body * (1.0 + vWork * (look.z > 0.5 ? 0.15 : 0.5));
	vKind = look.z > 0.5 && look.z < 1.5 ? 1.0 : 0.0;
	vThick = smoothstep(1.5, 5.0, want / pixel);
	float width = max(want, pixel * 1.1);
	vCover = clamp(want / width, 0.25, 1.0);
	float halo = width * 0.5 + (look.z > 0.5 && look.z < 1.5 ? 0.012 + 0.022 * vWork : 0.02 + 0.1 * vWork);
	vHalf = halo / (width * 0.5);
	here.xy += normal * position.y * halo;
	vAlong = t; vSide = position.y; vTone = life.w; vSeed = life.z; vRest = look.x; vSparks = look.y;
	vTip = (1.0 - g) * step(0.001, g) * exp(-(1.0 - position.x) * 26.0);
	vFog = clamp(1.18 - (-here.z - 14.0) * 0.085, 0.3, 1.0);
	vec4 clip = projectionMatrix * here;
	vX = clip.x / clip.w;
	gl_Position = g <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : clip;
}
`;

const FRAGMENT = /* glsl */ `
varying float vAlong, vSide, vHalf, vWork, vTone, vRest, vSeed, vSparks, vTip, vFog, vX, vCover, vThick, vKind;
void main() {
	float d = abs(vSide) * vHalf;
	float core = smoothstep(mix(1.35, 1.08, vThick), mix(0.55, 0.92, vThick), d) * vCover;
	float rim = pow(clamp(d, 0.0, 1.0), 2.4);
	float halo = exp(-abs(vSide) * 4.2) * smoothstep(1.0, 0.7, abs(vSide));
	float beat = fract(vAlong * vSparks - uTime * 0.95 - vSeed);
	float comet = pow(beat, 11.0) * smoothstep(1.0, 0.94, beat) * vWork * mix(1.0, 0.75, vKind);
	float reach = uDone * 0.95 - 1.2;
	float wave = uDone < 0.0 ? 0.0 : exp(-pow((vX - reach) * 5.0, 2.0));
	float tone = max(vTone, uDone < 0.0 ? 0.0 : smoothstep(0.05, -0.1, vX - reach) * 0.55);
	vec3 base = toned(tone);
	vec3 flesh = mix(mix(uPanel, uDeep, 0.62 + 0.2 * uSolid), base, 0.12 + 0.88 * rim);
	base = mix(base, flesh, vThick);
	float bright = clamp(comet + vTip + wave * 0.8, 0.0, 1.0);
	vec3 color = mix(base, uHot, bright * core * 0.9);
	float a = core * (vRest + vWork * 0.34 + bright) + halo * (vWork * 0.07 + bright * 0.55);
	vec4 thin = lit(color, a * vFog);
	float solid = core * uLight * 0.96;
	vec4 thick = vec4(mix(uPanel, color, vFog) * solid, solid) + lit(color, halo * (vWork * 0.07 + bright * 0.55)) * (1.0 - core);
	gl_FragColor = mix(thin, thick, vThick * 0.95);
}
`;

export type RibbonPart = "p0" | "p1" | "p2" | "p3" | "shape" | "life" | "look";

export function createRibbons(shared: SharedUniforms, capacity: number): InstancePool<RibbonPart> {
	return new InstancePool(strip(), lightMaterial(shared, { vertex: VERTEX, fragment: FRAGMENT, depthTest: true }), capacity, {
		p0: 3,
		p1: 3,
		p2: 3,
		p3: 3,
		shape: 4,
		life: 4,
		look: 3,
	});
}
