// Fork addition (Specs): the sheet of code an agent is reading. The reading head runs along each line,
// and every character it passes is handed out, so the scene can lift it off the page.
import * as THREE from "three";
import { lightMaterial, type SharedUniforms } from "./gl-parts";

const HEADER = 34;
const LINE = 17;
const PAD = 14;
const ROWS = 11;
const TEXT_PX = 11;
const HEAD_ROW = 4.2;
const CHARS_PER_SECOND = 190;
const SWAP_SECONDS = 0.3;

const VERTEX = /* glsl */ `
varying vec2 vPx;
varying float vDepthFade;
uniform vec2 uSize;
void main() {
	vPx = vec2(uv.x, 1.0 - uv.y) * uSize;
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
varying vec2 vPx;
uniform vec2 uSize;     // the sheet in px
uniform vec2 uHead;     // line and column being read
uniform vec4 uText;     // texture width, texture height, column width, scroll in lines
uniform vec3 uState;    // shown, reading, page swap 0..1
uniform vec3 uMood;     // waiting, lost, nothing to show yet
uniform sampler2D uPage;
const float HEADER = ${HEADER}.0;
const float LINE = ${LINE}.0;
const float PAD = ${PAD}.0;
void main() {
	float cut = 9.0;
	vec2 q = vPx, z = uSize - vPx;
	float corner = min((q.x + q.y - cut) * 0.7071, (z.x + z.y - cut) * 0.7071);
	float inside = min(min(min(q.x, q.y), min(z.x, z.y)), corner);
	float aa = fwidth(inside);
	float panel = smoothstep(0.0, aa, inside);
	float edge = panel * (1.0 - smoothstep(1.0, 1.0 + aa, inside));

	float reading = uState.y;
	vec3 color = uPanel;
	float a = panel * 0.94;
	float halted = max(uMood.x, uMood.y);
	vec3 rim = mix(uEdge.rgb, uWarn, uMood.x);
	rim = mix(rim, uMuted, uMood.y);
	color = mix(color, rim, edge * clamp(uEdge.a + 0.35 * reading + uMood.x * (0.45 + 0.25 * sin(uTime * 2.4)), 0.0, 1.0));

	float y = vPx.y - HEADER;
	vec4 ink = vec4(0.0);
	if (y < 0.0) {
		ink = texture2D(uPage, vec2(vPx.x / uText.x, vPx.y / uText.y));
		color = color * (1.0 - ink.a) + ink.rgb;
		color = mix(color, rim, step(-1.0, y) * (uEdge.a * 0.6 + uMood.x * 0.4));
	} else {
		float row = y / LINE + uText.w;
		float line = floor(row);
		float col = (vPx.x - PAD) / uText.z;
		if (row >= 0.0) ink = texture2D(uPage, vec2(vPx.x / uText.x, (HEADER + row * LINE) / uText.y));
		float window_ = smoothstep(0.0, 26.0, y) * smoothstep(0.0, 34.0, uSize.y - vPx.y);
		float onLine = 1.0 - step(0.5, abs(line - uHead.x));
		float read = line < uHead.x - 0.5 ? 1.0 : onLine * step(col, uHead.y);
		float since = uHead.y - col;
		float burn = onLine * step(0.0, since) * exp(-since * 0.22) * reading;
		float strength = mix(mix(0.5, 1.0, onLine), 0.24, read);
		vec3 tint = mix(ink.rgb, uAccent * ink.a, read * 0.75);
		tint = mix(tint, uHot * ink.a, burn);
		float shown = window_ * mix(strength, 1.0, burn) * (0.45 + 0.55 * max(reading, uState.x * 0.4));
		float reveal = smoothstep(0.0, 0.25, uState.z * 1.25 - (vPx.y - HEADER) / (uSize.y - HEADER));
		color = mix(color, uAccent, onLine * window_ * reading * smoothstep(0.7, 1.0, uState.z) * (0.07 + 0.16 * exp(-abs(since) * 0.09)));
		shown *= 1.0 - halted * 0.5;
		float sweep = exp(-pow((fract(uTime * 0.42) * 1.5 - 0.25 - y / (uSize.y - HEADER)) * 5.0, 2.0));
		shown = mix(shown, window_ * (0.22 + 0.6 * sweep), uMood.z);
		color = color * (1.0 - ink.a * shown * reveal) + tint * shown * reveal;
		float head = onLine * exp(-pow((col - uHead.y) * 2.4, 2.0)) * reading * smoothstep(0.7, 1.0, uState.z);
		float scan = uState.z < 1.0 ? exp(-pow((uState.z * 1.25 - (vPx.y - HEADER) / (uSize.y - HEADER)) * 90.0, 2.0)) : 0.0;
		color = mix(color, uHot, clamp(head * 0.9, 0.0, 1.0));
		color = mix(color, uAccent, scan * 0.55);
	}
	a *= uState.x * uLight * (1.0 - uMood.y * 0.3);
	gl_FragColor = vec4(color * a, a);
}
`;

const KEYWORDS =
	/^(func|return|if|else|for|range|var|const|type|struct|interface|switch|case|default|defer|go|continue|break|nil|true|false|package|import|export|function|let|new|await|async|map|string|int|int64|bool|error|byte)$/;

export interface SheetInk {
	text: string;
	faint: string;
	keyword: string;
	quote: string;
	title: string;
	font: string;
}

export interface SheetPage {
	path: string;
	reader: string;
	lines: readonly string[];
}

export function shortPath(path: string, room: number): string {
	return path.length <= room ? path : `…${path.slice(path.length - room + 1)}`;
}

export class CodeSheet {
	readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
	readonly home = { x: 0, y: 0, z: 0, turn: 0, tilt: 0, scale: 1 };
	shown = 0;
	reading = 0;
	leaving = false;
	waiting = false;
	lost = false;
	placed = false;
	lostFor = 0;

	private readonly canvas = document.createElement("canvas");
	private texture: THREE.CanvasTexture;
	private readonly size = new THREE.Vector2(300, HEADER + ROWS * LINE + 8);
	private columnWidth = 6.6;
	private page: SheetPage | undefined;
	private coming: SheetPage | undefined;
	private swap = 1;
	private line = 0;
	private column = 0;
	private scroll = -1;
	private readonly uniforms: Record<"uSize" | "uHead" | "uText" | "uState" | "uMood" | "uPage", THREE.IUniform>;

	constructor(
		shared: SharedUniforms,
		private ink: SheetInk,
		private readonly density: number,
	) {
		this.texture = this.newTexture();
		this.uniforms = {
			uSize: { value: this.size },
			uHead: { value: new THREE.Vector2() },
			uText: { value: new THREE.Vector4(1, 1, 6.6, 0) },
			uState: { value: new THREE.Vector3() },
			uMood: { value: new THREE.Vector3() },
			uPage: { value: this.texture },
		};
		this.mesh = new THREE.Mesh(
			new THREE.PlaneGeometry(1, 1),
			lightMaterial(shared, { vertex: VERTEX, fragment: FRAGMENT, uniforms: this.uniforms }),
		);
		this.mesh.frustumCulled = false;
	}

	get height() {
		return this.size.y;
	}

	get finished() {
		const lines = this.page?.lines;
		return !this.coming && Boolean(lines?.length) && this.line >= lines!.length - 1 && this.column >= Math.min(lines!.at(-1)!.length, this.columns) - 0.01;
	}

	setWidth(width: number) {
		if (Math.abs(width - this.size.x) < 1) return;
		this.size.x = Math.round(width);
		this.paint();
	}

	setInk(ink: SheetInk) {
		this.ink = ink;
		this.paint();
	}

	open(page: SheetPage) {
		if (!this.page) {
			this.page = page;
			this.swap = 0;
			this.line = 0;
			this.column = 0;
			this.paint();
			return;
		}
		this.coming = page;
	}

	setReader(reader: string) {
		if (this.coming) this.coming = { ...this.coming, reader };
		else if (this.page && this.page.reader !== reader) {
			this.page = { ...this.page, reader };
			this.paint();
		}
	}

	fill(lines: readonly string[]) {
		if (!lines.length) return;
		if (this.coming) this.coming = { ...this.coming, lines };
		else if (this.page) {
			this.page = { ...this.page, lines };
			this.swap = 0;
			this.line = this.column = 0;
			this.paint();
		}
	}

	step(dt: number, active: boolean, onChar: (char: string, x: number, y: number) => void) {
		if (this.coming) {
			this.swap -= dt / 0.14;
			if (this.swap <= 0) {
				this.page = this.coming;
				this.coming = undefined;
				this.swap = 0;
				this.line = 0;
				this.column = 0;
				this.scroll = -1;
				this.paint();
			}
		} else if (this.swap < 1) {
			this.swap = Math.min(1, this.swap + dt / SWAP_SECONDS);
		}
		this.reading += ((active ? 1 : 0) - this.reading) * Math.min(1, dt * 6);
		const mood = this.uniforms.uMood.value as THREE.Vector3;
		const towards = (now: number, on: boolean) => now + ((on ? 1 : 0) - now) * Math.min(1, dt * 5);
		mood.set(towards(mood.x, this.waiting), towards(mood.y, this.lost), this.page?.lines.length === 0 && !this.waiting && !this.lost ? 1 : 0);
		if (active && this.page && !this.coming && this.swap >= 1) this.read(CHARS_PER_SECOND * dt, onChar);
		this.scroll += (Math.max(-1, this.line - HEAD_ROW) - this.scroll) * Math.min(1, dt * 5);
		this.uniforms.uHead.value.set(this.line, this.column);
		this.uniforms.uText.value.w = this.scroll;
		this.uniforms.uState.value.set(this.shown, this.reading, Math.max(0, this.swap));
	}

	private read(steps: number, onChar: (char: string, x: number, y: number) => void) {
		const lines = this.page!.lines;
		let left = steps;
		while (left > 0 && this.line < lines.length) {
			const text = lines[this.line]!;
			const indent = text.length - text.trimStart().length;
			if (this.column < indent) this.column = indent;
			const end = Math.min(text.length, this.columns);
			const go = Math.min(left, end - this.column);
			for (let c = Math.ceil(this.column); c < this.column + go; c += 1) {
				const char = text[c];
				if (char && char !== " ") onChar(char, PAD + (c + 0.5) * this.columnWidth, HEADER + (this.line - this.scroll + 0.5) * LINE);
			}
			this.column += go;
			left -= go;
			if (this.column >= end - 0.001) {
				if (this.line === lines.length - 1) return;
				this.line += 1;
				this.column = 0;
				left -= 2;
			}
		}
	}

	toWorld(x: number, y: number): THREE.Vector3 {
		return this.mesh.localToWorld(new THREE.Vector3(x / this.size.x - 0.5, 0.5 - y / this.size.y, 0));
	}

	private get columns() {
		return Math.floor((this.size.x - PAD * 2) / this.columnWidth);
	}

	private newTexture() {
		const texture = new THREE.CanvasTexture(this.canvas);
		texture.flipY = false;
		texture.premultiplyAlpha = true;
		texture.colorSpace = THREE.NoColorSpace;
		texture.generateMipmaps = false;
		texture.minFilter = THREE.LinearFilter;
		return texture;
	}

	private paint() {
		const page = this.page;
		if (!page) return;
		const { ink, density } = this;
		const width = this.size.x;
		const height = HEADER + Math.max(ROWS + 1, page.lines.length) * LINE;
		this.canvas.width = Math.round(width * density);
		this.canvas.height = Math.round(height * density);
		const ctx = this.canvas.getContext("2d")!;
		ctx.scale(density, density);
		ctx.textBaseline = "middle";

		ctx.font = `600 ${TEXT_PX}px ${ink.font}`;
		this.columnWidth = ctx.measureText("0").width;
		const reader = ctx.measureText(page.reader).width;
		ctx.fillStyle = ink.keyword;
		ctx.fillText(page.reader, width - PAD - reader, HEADER / 2 + 1);
		ctx.fillStyle = ink.title;
		ctx.fillText(shortPath(page.path, Math.floor((width - PAD * 3 - reader) / this.columnWidth)), PAD, HEADER / 2 + 1);

		ctx.font = `500 ${TEXT_PX}px ${ink.font}`;
		this.columnWidth = ctx.measureText("0").width;
		if (!page.lines.length) {
			ctx.fillStyle = ink.faint;
			const room = width - PAD * 2;
			for (let i = 0; i <= ROWS; i += 1) {
				const indent = [0, 1, 1, 2, 2, 1, 1, 2, 3, 2, 1, 0][i % 12]! * 14;
				ctx.fillRect(PAD + indent, HEADER + (i + 0.5) * LINE - 3, (room - indent) * (0.35 + ((i * 37) % 11) / 20), 6);
			}
		}
		page.lines.forEach((text, i) => {
			const y = HEADER + (i + 0.5) * LINE;
			const shown = text.slice(0, this.columns);
			const comment = shown.search(/(^|\s)\/\//);
			for (const part of shown.matchAll(/"[^"]*"?|`[^`]*`?|\w+|[^\w\s]+/g)) {
				const word = part[0];
				ctx.fillStyle =
					comment >= 0 && part.index >= comment
						? ink.faint
						: /^["`]/.test(word)
							? ink.quote
							: KEYWORDS.test(word)
								? ink.keyword
								: ink.text;
				ctx.fillText(word, PAD + part.index * this.columnWidth, y);
			}
		});
		// A texture cannot change size in place.
		this.texture.dispose();
		this.texture = this.newTexture();
		this.uniforms.uPage.value = this.texture;
		this.uniforms.uText.value.set(width, height, this.columnWidth, this.scroll);
	}

	dispose() {
		this.texture.dispose();
		this.mesh.geometry.dispose();
		this.mesh.material.dispose();
	}
}
