// Fork addition (Specs): what the scene's shaders share: clock, theme colours, and instanced buffers.
import * as THREE from "three";

export type SharedUniforms = ReturnType<typeof sharedUniforms>;

export function sharedUniforms() {
	const v3 = () => ({ value: new THREE.Vector3() });
	return {
		uTime: { value: 0 },
		/** World height of one CSS pixel, one unit in front of the camera. */
		uPixel: { value: 0.001 },
		/** 0 adds light to what is behind (dark theme), 1 covers it (light theme). */
		uSolid: { value: 0 },
		uAccent: v3(),
		uDeep: v3(),
		uOk: v3(),
		uWarn: v3(),
		uHot: v3(),
		uInk: v3(),
		uMuted: v3(),
		uPanel: v3(),
		uEdge: { value: new THREE.Vector4() },
		/** Seconds since the run finished; negative while it runs. */
		uDone: { value: -1 },
		uLight: { value: 1 },
		/** Left edge of the feature list in clip space: the scene fades out before the words. */
		uFadeX: { value: 1 },
	};
}

const GLSL_SHARED = /* glsl */ `
uniform float uTime, uPixel, uSolid, uDone, uLight, uFadeX;
uniform vec3 uAccent, uDeep, uOk, uWarn, uHot, uInk, uMuted, uPanel;
uniform vec4 uEdge;
float working(vec2 span) {
	return smoothstep(span.x, span.x + 0.25, uTime) * (1.0 - smoothstep(span.y, span.y + 1.4, uTime));
}
/** The colour of a part: 0 at work, 1 written, -1 left out. */
vec3 toned(float tone) {
	return tone < 0.0 ? mix(uAccent, uMuted, -tone) : mix(uAccent, uOk, tone);
}
vec4 lit(vec3 color, float a) {
	a = clamp(a, 0.0, 1.0) * uLight;
	return vec4(color * a, a * mix(0.12, 1.0, uSolid));
}
float fogAt(float z) {
	return clamp(1.18 - (-z - 14.0) * 0.085, 0.3, 1.0);
}
/** How far across the screen the wave that ends a run has come. */
float finishReach() {
	return uDone * 0.95 - 1.2;
}
float finishWave(float x) {
	return uDone < 0.0 ? 0.0 : exp(-pow((x - finishReach()) * 5.0, 2.0));
}
float finishTone(float tone, float x) {
	return max(tone, uDone < 0.0 ? 0.0 : smoothstep(0.05, -0.1, x - finishReach()) * 0.55);
}
`;

export function lightMaterial(
	shared: SharedUniforms,
	parts: { vertex: string; fragment: string; uniforms?: Record<string, THREE.IUniform>; depthTest?: boolean },
): THREE.ShaderMaterial {
	return new THREE.ShaderMaterial({
		uniforms: { ...shared, ...parts.uniforms },
		vertexShader: GLSL_SHARED + parts.vertex,
		fragmentShader: GLSL_SHARED + parts.fragment,
		transparent: true,
		depthWrite: false,
		depthTest: parts.depthTest ?? false,
		side: THREE.DoubleSide,
		// The shaders write premultiplied colour, so one blend serves both adding and covering.
		blending: THREE.CustomBlending,
		blendSrc: THREE.OneFactor,
		blendDst: THREE.OneMinusSrcAlphaFactor,
		blendSrcAlpha: THREE.OneFactor,
		blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
	});
}

type Layout<Name extends string> = Record<Name, number>;

export class InstancePool<Name extends string> {
	readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
	private readonly attributes = {} as Record<Name, THREE.InstancedBufferAttribute>;
	private next = 0;

	constructor(
		shape: THREE.BufferGeometry,
		material: THREE.ShaderMaterial,
		readonly capacity: number,
		layout: Layout<Name>,
	) {
		const geometry = new THREE.InstancedBufferGeometry();
		geometry.index = shape.index;
		for (const [name, attribute] of Object.entries(shape.attributes)) geometry.setAttribute(name, attribute);
		for (const name of Object.keys(layout) as Name[]) {
			const attribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity * layout[name]), layout[name]);
			attribute.setUsage(THREE.DynamicDrawUsage);
			this.attributes[name] = attribute;
			geometry.setAttribute(name, attribute);
		}
		geometry.instanceCount = 0;
		this.mesh = new THREE.Mesh(geometry, material);
		this.mesh.frustumCulled = false;
	}

	get full() {
		return this.next >= this.capacity;
	}

	add(values: Record<Name, readonly number[]>): number {
		if (this.full) return -1;
		const at = this.next;
		this.next += 1;
		this.mesh.geometry.instanceCount = this.next;
		this.write(at, values);
		return at;
	}

	cycle(values: Record<Name, readonly number[]>): void {
		const at = this.next % this.capacity;
		this.next += 1;
		this.mesh.geometry.instanceCount = Math.min(this.next, this.capacity);
		this.write(at, values);
	}

	/** A part given as null keeps its value. */
	write(at: number, values: Partial<Record<Name, ReadonlyArray<number | null>>>): void {
		if (at < 0) return;
		for (const name of Object.keys(values) as Name[]) {
			const attribute = this.attributes[name];
			const start = at * attribute.itemSize;
			values[name]!.forEach((value, i) => {
				if (value !== null) attribute.array[start + i] = value;
			});
			attribute.addUpdateRange(start, attribute.itemSize);
			attribute.needsUpdate = true;
		}
	}

	read(at: number, name: Name, part: number): number {
		const attribute = this.attributes[name];
		return attribute.array[at * attribute.itemSize + part]!;
	}
}
