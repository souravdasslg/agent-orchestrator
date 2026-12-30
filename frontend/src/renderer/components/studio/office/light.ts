// Fork addition (Crew). The office's light. What the sky, the sun's bounce and
// the lamps each do to every surface was worked out beforehand; these shaders
// mix the three for the hour, so day turns into night without a new picture.
import * as THREE from "three";
import baked from "../../../assets/office/light.json";
import { DANCE_FLOOR } from "../../../lib/studio/office-plan";

/** One set of dials for the whole office: every material reads the same ones. */
export function makeDials() {
	return {
		zenith: { value: new THREE.Color() },
		horizon: { value: new THREE.Color() },
		haze: { value: new THREE.Color("#bcd3e6") },
		sun: { value: new THREE.Color(1, 1, 1) },
		sunDirection: { value: new THREE.Vector3(0, 1, 0) },
		moonDirection: { value: new THREE.Vector3(0.4, 0.5, 0.6).normalize() },
		/** The sky's light on the office, then the sun's after it has bounced once. */
		sky: { value: new THREE.Color(0.5, 0.6, 0.8) },
		bounce: { value: new THREE.Color(0.4, 0.36, 0.3) },
		lamp: { value: 1 },
		night: { value: 0 },
		time: { value: 0 },
		/** Above this many metres nothing hangs over the desks and the meeting table: from above it would be in the way. */
		overhead: { value: 99 },
		/** How far everything outside fades into one calm colour, from 0 to 1. */
		mist: { value: 0 },
		backdrop: { value: new THREE.Color() },
		/** The dance floor's light on whoever is on it. */
		disco: { value: new THREE.Color(0, 0, 0) },
	};
}
export type Dials = ReturnType<typeof makeDials>;

type Shader = THREE.WebGLProgramParametersWithUniforms;

const { ShaderChunk } = THREE;
/** A chunk of three's shader that reads its pictures by place in the room instead of by the model's own layout. */
const byPlace = (chunk: "map_fragment" | "normal_fragment_begin" | "normal_fragment_maps") => ShaderChunk[chunk].replaceAll("vMapUv", "roomUv").replaceAll("vNormalMapUv", "roomUv");

/** Over the desks and over the meeting table, without the walls around them. */
const HANGING = `
	if (vPlace.y > overhead && ((abs(vPlace.x + 3.4) < 5.6 && abs(vPlace.z - 0.5) < 8.5) || (abs(vPlace.x + 14.2) < 3.3 && abs(vPlace.z + 6.55) < 2.95))) discard;`;

/** Reflections still come from the room, and fade where the baked light is dark. */
const REFLECTIONS = (floor: string, most: string) => `
#if defined(USE_ENVMAP) && defined(RE_IndirectSpecular)
	radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness) * clamp(dot(baked, vec3(0.5)) * 2.2 + ${floor}, 0.0, ${most});
#endif`;

export interface LightMap {
	sky: THREE.Texture;
	sun: THREE.Texture;
	lamp: THREE.Texture;
	/** What full white stands for in each. */
	brightest: readonly [sky: number, sun: number, lamp: number];
}

export interface SurfaceLook {
	name: string;
	color?: THREE.ColorRepresentation;
	map?: THREE.Texture | null;
	normalMap?: THREE.Texture | null;
	bump?: number;
	/** The picture's size on the wall, in metres. */
	metres?: number;
	roughness?: number;
	metalness?: number;
	/** How much brighter parts of the picture shine more. */
	gloss?: number;
	lightMap?: LightMap;
	/** Keeps the model's own picture layout. */
	ownLayout?: boolean;
	/** Leaves: cut out along the picture's edge, seen from both sides. */
	cutOut?: boolean;
	/** Nothing is drawn beyond these. */
	cut: THREE.Plane[];
}

/** A surface that never moves: its light is a picture (`lightMap`) or stored on its corners. */
export function surfaceMaterial(dials: Dials, look: SurfaceLook): THREE.MeshStandardMaterial {
	const { map = null, normalMap = null, lightMap, ownLayout = false, metres = 1, gloss = 0 } = look;
	const material = new THREE.MeshStandardMaterial({ color: look.color ?? "#ffffff", map, normalMap, roughness: look.roughness ?? 0.8, metalness: look.metalness ?? 0, clippingPlanes: look.cut });
	material.name = look.name;
	if (normalMap) material.normalScale.setScalar(look.bump ?? 0.8);
	if (look.cutOut) {
		material.alphaTest = 0.45;
		material.side = THREE.DoubleSide;
	}
	material.onBeforeCompile = (shader: Shader) => {
		Object.assign(shader.uniforms, { skyLight: dials.sky, bounceLight: dials.bounce, lampLight: dials.lamp, overhead: dials.overhead });
		if (lightMap) Object.assign(shader.uniforms, { skyMap: { value: lightMap.sky }, sunMap: { value: lightMap.sun }, lampMap: { value: lightMap.lamp }, brightest: { value: new THREE.Vector3(...lightMap.brightest) } });
		shader.vertexShader = shader.vertexShader
			.replace("#include <common>", `#include <common>
${lightMap ? "varying vec2 vLight;" : "attribute vec4 _l; attribute vec4 _m; varying vec4 vLamp; varying vec2 vSky;"}
varying vec3 vPlace; varying vec3 vFacing;`)
			.replace("#include <project_vertex>", `#include <project_vertex>
	vPlace = (modelMatrix * vec4(transformed, 1.0)).xyz;
	vFacing = normalize(mat3(modelMatrix) * objectNormal);
	${lightMap ? "vLight = uv;" : "vLamp = _l; vSky = _m.xy;"}`);
		let fragment = shader.fragmentShader.replace("#include <common>", `#include <common>
uniform vec3 skyLight, bounceLight; uniform float lampLight, overhead; varying vec3 vPlace; varying vec3 vFacing;
${lightMap ? "uniform sampler2D skyMap, sunMap, lampMap; uniform vec3 brightest; varying vec2 vLight;" : "varying vec4 vLamp; varying vec2 vSky;"}`)
			.replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>${HANGING}`);
		if (!ownLayout) {
			fragment = fragment
				.replace("#include <map_fragment>", `vec3 facing = abs(vFacing);
	vec2 roomUv = (facing.x > 0.6 && facing.x >= facing.z ? vec2(-vPlace.z, vPlace.y) : (facing.z > 0.6 ? vec2(vPlace.x, vPlace.y) : vec2(vPlace.x, -vPlace.z))) / ${metres.toFixed(3)};
${byPlace("map_fragment")}`)
				.replace("#include <normal_fragment_begin>", byPlace("normal_fragment_begin"))
				.replace("#include <normal_fragment_maps>", byPlace("normal_fragment_maps"));
		}
		if (map && gloss) fragment = fragment.replace("#include <roughnessmap_fragment>", `float roughnessFactor = clamp(roughness + (0.5 - dot(sampledDiffuseColor.rgb, vec3(0.5))) * ${gloss.toFixed(2)}, 0.08, 1.0);`);
		const light = lightMap
			? `vec3 fromSky = max(texture2D(skyMap, vLight).rgb, vec3(0.0)), fromSun = max(texture2D(sunMap, vLight).rgb, vec3(0.0)), fromLamp = max(texture2D(lampMap, vLight).rgb, vec3(0.0));
	baked = pow(fromSky, vec3(1.55)) * brightest.x * skyLight + pow(fromSun, vec3(1.6)) * brightest.y * bounceLight + pow(fromLamp, vec3(1.75)) * brightest.z * lampLight;`
			: `float warmth = vSky.y * 2.0 - 1.0;
	baked = pow(max(vLamp.a, 0.0), 1.5) * vec3(1.0 + warmth * 0.5, 1.0, 1.0 - warmth * 0.5) * skyLight + pow(max(vSky.x, 0.0), 1.5) * 1.6 * bounceLight + pow(max(vLamp.rgb, vec3(0.0)), vec3(1.7)) * 2.4 * lampLight;`;
		shader.fragmentShader = fragment.replace("#include <lights_fragment_maps>", `vec3 baked;
	{ ${light} }
	irradiance += baked * PI;${REFLECTIONS("0.12", "1.15")}`);
	};
	material.customProgramCacheKey = () => ["office-surface", Boolean(lightMap), Boolean(map), Boolean(normalMap), ownLayout, metres, gloss].join();
	return material;
}

/** The light that reaches the floor, on a grid: whoever moves takes theirs from where they stand. */
export class LightGrid {
	private readonly cells: Uint8Array;
	private readonly read = new Float32Array(9);

	constructor(data: ArrayBuffer) {
		this.cells = new Uint8Array(data);
	}

	/** Red, green and blue of the sky's share, the sun's and the lamps', in that order. The array is used again. */
	at(x: number, z: number): Float32Array {
		const { x0, y0, nx, ny, cell, max } = baked.probe;
		const across = (x - x0) / cell - 0.5;
		const along = (-z - y0) / cell - 0.5;
		const column = Math.max(0, Math.min(nx - 2, Math.floor(across)));
		const row = Math.max(0, Math.min(ny - 2, Math.floor(along)));
		const u = Math.min(1, Math.max(0, across - column));
		const v = Math.min(1, Math.max(0, along - row));
		for (let part = 0; part < 9; part += 1) {
			const corner = (right: number, down: number) => (this.cells[((row + down) * nx + column + right) * 9 + part] / 255) ** 1.55;
			this.read[part] = (corner(0, 0) * (1 - u) * (1 - v) + corner(1, 0) * u * (1 - v) + corner(0, 1) * (1 - u) * v + corner(1, 1) * u * v) * max[Math.floor(part / 3)];
		}
		return this.read;
	}
}

/** The light on one thing that moves, eased as it goes from place to place. */
export class CarriedLight {
	readonly uniforms = {
		lightAbove: { value: new THREE.Color() },
		lightBelow: { value: new THREE.Color() },
		/** 1 is solid; less lets you look through. */
		solid: { value: 1 },
		/** The colour of their clothes; below 0 they keep their own. */
		clothes: { value: new THREE.Vector3(-1, 0, 0) },
	};

	update(dials: Dials, grid: LightGrid, x: number, z: number, seconds: number): void {
		const read = grid.at(x, z);
		const { lightAbove, lightBelow } = this.uniforms;
		const step = Math.min(1, seconds * 6);
		const dancing = THREE.MathUtils.clamp(2.2 - Math.hypot(x - DANCE_FLOOR.at[0], z - DANCE_FLOOR.at[1]) / DANCE_FLOOR.reach, 0, 1);
		for (const [index, channel] of (["r", "g", "b"] as const).entries()) {
			const light = read[index] * dials.sky.value[channel] + read[3 + index] * dials.bounce.value[channel] + read[6 + index] * dials.lamp.value + dials.disco.value[channel] * dancing;
			lightAbove.value[channel] += (light * 1.6 + 0.014 - lightAbove.value[channel]) * step;
			lightBelow.value[channel] += (light * 1.1 + 0.01 - lightBelow.value[channel]) * step;
		}
	}
}

/** Makes a material take a carried light. `cloth` ones also read how each corner shines, and what is clothing. */
export function carriedMaterial<Material extends THREE.MeshStandardMaterial>(material: Material, light: CarriedLight, { cloth = false } = {}): Material {
	material.onBeforeCompile = (shader: Shader) => {
		Object.assign(shader.uniforms, light.uniforms);
		let fragment = shader.fragmentShader;
		if (cloth) {
			shader.vertexShader = shader.vertexShader
				.replace("#include <common>", "#include <common>\nattribute vec4 _rm; varying vec4 vFinish;")
				.replace("#include <begin_vertex>", "#include <begin_vertex>\n\tvFinish = _rm;");
			fragment = fragment
				.replace("#include <common>", "#include <common>\nvarying vec4 vFinish; uniform vec3 clothes;")
				.replace("#include <color_fragment>", `diffuseColor.rgb *= min(pow(max(vColor.rgb, vec3(0.0)), vec3(2.2)), vec3(0.66));
	if (clothes.x >= 0.0 && vFinish.a > 0.85) diffuseColor.rgb = clothes * (0.35 + 0.65 * smoothstep(0.0, 0.35, dot(vColor.rgb, vec3(0.6))));`)
				.replace("#include <roughnessmap_fragment>", "float roughnessFactor = max(0.08, vFinish.x);")
				.replace("#include <metalnessmap_fragment>", "float metalnessFactor = vFinish.y;")
				.replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += diffuseColor.rgb * vFinish.z * 1.6;");
		}
		shader.fragmentShader = fragment
			.replace("#include <common>", "#include <common>\nuniform vec3 lightAbove, lightBelow; uniform float solid;")
			.replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>
	if (solid < 0.98 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) > solid) discard;`)
			.replace("#include <lights_fragment_maps>", `vec3 up = inverseTransformDirection(geometryNormal, viewMatrix);
	vec3 baked = mix(lightBelow, lightAbove, up.y * 0.5 + 0.5);
	irradiance += baked * PI;${REFLECTIONS("0.15", "1.1")}
#if defined(USE_ENVMAP) && defined(RE_IndirectSpecular) && defined(USE_CLEARCOAT)
	clearcoatRadiance += getIBLRadiance(geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness) * clamp(dot(baked, vec3(0.5)) * 2.0 + 0.25, 0.0, 1.0);
#endif
	irradiance += baked * pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 3.0) * ${cloth ? "(vFinish.a > 0.4 ? 1.5 : 0.5)" : "0.6"};`);
	};
	material.customProgramCacheKey = () => `office-carried-${cloth}`;
	return material;
}
