// Fork addition (Crew). Turns the office's light into the picture on screen:
// glow around what is bright, film-like colours, and a little warmth and grain.
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";

/** No sharper than this many pixels in all: beyond it only the computer gets warmer. */
const MOST_PIXELS = 3.2e6;

const GRADE = {
	uniforms: { tDiffuse: { value: null }, time: { value: 0 }, warmth: { value: 0 } },
	vertexShader: "varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
	fragmentShader: `uniform sampler2D tDiffuse; uniform float time, warmth; varying vec2 at;
void main() {
	vec3 color = texture2D(tDiffuse, at).rgb;
	color = mix(vec3(dot(color, vec3(0.2126, 0.7152, 0.0722))), color, 1.13);
	color = (color - 0.42) * 1.03 + 0.42;
	color *= vec3(1.0 + warmth * 0.05, 1.0, 1.0 - warmth * 0.06);
	vec2 off = at - 0.5;
	color *= 1.0 - 0.2 * smoothstep(0.25, 0.95, dot(off, off) * 2.0);
	color += (fract(sin(dot(at + time, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.014;
	gl_FragColor = vec4(color, 1.0);
}`,
};

export class Picture {
	readonly renderer: THREE.WebGLRenderer;
	private readonly composer: EffectComposer;
	private readonly glow = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.34, 0.62, 1.25);
	private readonly grade = new ShaderPass(GRADE);
	private exposure = 1.2;
	private size = { width: 1, height: 1 };
	/** Below 1 when the computer can't keep up. */
	private sharpness = 1;
	/** The sharpest it has kept up with. */
	private sharpest = 1;

	constructor(scene: THREE.Scene, camera: THREE.Camera) {
		this.renderer = new THREE.WebGLRenderer({ antialias: false, stencil: false, powerPreference: "high-performance" });
		this.renderer.shadowMap.enabled = true;
		this.renderer.shadowMap.type = THREE.PCFShadowMap;
		this.renderer.shadowMap.autoUpdate = false;
		this.renderer.localClippingEnabled = true;
		this.renderer.toneMapping = THREE.AgXToneMapping;
		this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
		this.composer.addPass(new RenderPass(scene, camera));
		this.composer.addPass(this.glow);
		this.composer.addPass(new OutputPass());
		this.composer.addPass(this.grade);
	}

	resize(width: number, height: number): void {
		this.size = { width, height };
		const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(MOST_PIXELS / (width * height))) * this.sharpness;
		this.renderer.setPixelRatio(ratio);
		this.renderer.setSize(width, height);
		this.composer.setPixelRatio(ratio);
		this.composer.setSize(width, height);
	}

	/** Draws fewer pixels while frames come slower than they should, and more again once there is room. */
	keepUp(framesPerSecond: number, wanted: number): void {
		const slow = framesPerSecond < wanted * 0.72;
		if (slow) this.sharpest = this.sharpness - 0.05;
		const next = slow ? this.sharpness - 0.15 : framesPerSecond > wanted * 0.92 ? this.sharpness + 0.05 : this.sharpness;
		const sharpness = THREE.MathUtils.clamp(next, 0.55, Math.max(0.55, this.sharpest));
		if (sharpness === this.sharpness) return;
		this.sharpness = sharpness;
		this.resize(this.size.width, this.size.height);
	}

	/** Gets something ready to be drawn, so it does not hold up the frame it first appears in. */
	prepare(object: THREE.Object3D, camera: THREE.Camera, scene: THREE.Scene): Promise<unknown> {
		// The same target as the real frames have: it decides which shaders are made.
		this.renderer.setRenderTarget(this.composer.readBuffer);
		const ready = this.renderer.compileAsync(object, camera, scene);
		this.renderer.setRenderTarget(null);
		return ready;
	}

	/** Lets the eye get used to the light. Screens divide by the result to stay readable. */
	expose(goal: number, seconds: number, night: number, warmth: number): number {
		this.exposure += (goal - this.exposure) * Math.min(1, seconds * 1.5);
		this.renderer.toneMappingExposure = this.exposure;
		this.glow.strength = 0.26 + 0.18 * night;
		this.glow.threshold = 1.1 / Math.max(0.9, this.exposure * 0.75);
		this.grade.uniforms.warmth.value = warmth;
		return this.exposure;
	}

	draw(now: number): void {
		this.grade.uniforms.time.value = now % 10;
		this.composer.render();
	}

	dispose(): void {
		this.glow.dispose();
		this.composer.dispose();
		this.renderer.dispose();
		this.renderer.forceContextLoss();
		this.renderer.domElement.remove();
	}
}
