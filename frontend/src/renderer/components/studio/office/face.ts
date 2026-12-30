// Fork addition (Crew). A glowing face drawn on a crew member's visor: a mood,
// blinking, where they look, and a mouth that moves while they speak.
import * as THREE from "three";

export type Mood = "calm" | "happy" | "focus" | "ask" | "sleepy" | "proud" | "worried" | "love";

interface Look {
	eye: "round" | "arc" | "flat" | "heart";
	open: number;
	mouth: "smile" | "grin" | "line" | "small" | "frown";
	width: number;
	brow?: "raised" | "worried";
}

const LOOKS: Readonly<Record<Mood, Look>> = {
	calm: { eye: "round", open: 1, mouth: "smile", width: 0.2 },
	happy: { eye: "arc", open: 1, mouth: "grin", width: 0.26 },
	focus: { eye: "flat", open: 0.55, mouth: "line", width: 0.14 },
	ask: { eye: "round", open: 1.1, mouth: "small", width: 0.08, brow: "raised" },
	sleepy: { eye: "flat", open: 0.22, mouth: "line", width: 0.1 },
	proud: { eye: "arc", open: 0.9, mouth: "smile", width: 0.2 },
	worried: { eye: "round", open: 0.95, mouth: "frown", width: 0.18, brow: "worried" },
	love: { eye: "heart", open: 1, mouth: "grin", width: 0.22 },
};

const WIDTH = 256;
const HEIGHT = 192;
const GLOW = "#8ff3ff";

function drawEye(paint: CanvasRenderingContext2D, { eye, open, brow }: Look, x: number, y: number, side: -1 | 1, lid: number): void {
	paint.lineWidth = 11;
	paint.beginPath();
	if (eye === "arc") {
		paint.arc(x, y + 9, 19, Math.PI * 1.13, Math.PI * 1.87);
		paint.stroke();
	} else if (eye === "heart") {
		paint.moveTo(x, y + 18);
		paint.bezierCurveTo(x - 34, y - 6, x - 14, y - 26, x, y - 8);
		paint.bezierCurveTo(x + 14, y - 26, x + 34, y - 6, x, y + 18);
		paint.fill();
	} else {
		const height = Math.max(3, 27 * open * lid);
		paint.roundRect(x - 17, y - height, 34, height * 2, Math.min(17, height));
		paint.fill();
	}
	if (!brow) return;
	const raised = brow === "raised";
	const up = raised && side > 0 ? -10 : 0;
	paint.lineWidth = 7;
	paint.beginPath();
	paint.moveTo(x - side * 18, y - 44 + (raised ? 0 : -6) + up);
	paint.lineTo(x + side * 16, y - 44 + (raised ? -4 : 8) + up);
	paint.stroke();
}

function drawMouth(paint: CanvasRenderingContext2D, { mouth, width }: Look, x: number, y: number, speaking: number): void {
	const half = (WIDTH * width) / 2;
	paint.lineWidth = 8;
	paint.beginPath();
	if (speaking > 0.06) {
		paint.ellipse(x, y, 14 + 13 * (1 - speaking * 0.5), 3 + 17 * speaking, 0, 0, Math.PI * 2);
		paint.fill();
	} else if (mouth === "grin") {
		paint.moveTo(x - half, y - 6);
		paint.quadraticCurveTo(x, y + 26, x + half, y - 6);
		paint.closePath();
		paint.fill();
	} else {
		if (mouth === "smile") paint.arc(x, y - 16, half, Math.PI * 0.22, Math.PI * 0.78);
		else if (mouth === "frown") paint.arc(x, y + 20, half, Math.PI * 1.25, Math.PI * 1.75);
		else if (mouth === "small") paint.ellipse(x, y, half * 0.55, half * 0.7, 0, 0, Math.PI * 2);
		else {
			paint.moveTo(x - half / 2, y);
			paint.lineTo(x + half / 2, y);
		}
		paint.stroke();
	}
}

export class Face {
	readonly texture: THREE.CanvasTexture;
	mood: Mood = "calm";
	/** How far the mouth is open, from 0 to 1. */
	speaking = 0;
	/** Where the eyes go beyond the turn of the head, from -1 to 1. */
	gaze: readonly [across: number, up: number] = [0, 0];
	private readonly canvas = document.createElement("canvas");
	private blink = 0;
	private nextBlink = 1 + Math.random() * 3;
	private shown = "";

	constructor() {
		this.canvas.width = WIDTH;
		this.canvas.height = HEIGHT;
		this.texture = new THREE.CanvasTexture(this.canvas);
		this.texture.colorSpace = THREE.SRGBColorSpace;
		this.texture.flipY = false;
		this.texture.anisotropy = 4;
	}

	update(seconds: number): void {
		this.nextBlink -= seconds;
		if (this.nextBlink < 0) {
			this.blink = 1;
			this.nextBlink = 2 + Math.random() * 4;
		}
		this.blink = Math.max(0, this.blink - seconds * 7);
		const next = [this.mood, this.speaking.toFixed(1), this.blink.toFixed(1), this.gaze[0].toFixed(1), this.gaze[1].toFixed(1)].join();
		if (next === this.shown) return;
		this.shown = next;
		this.draw();
	}

	private draw(): void {
		const paint = this.canvas.getContext("2d");
		if (!paint) return;
		const look = LOOKS[this.mood];
		paint.shadowBlur = 0;
		paint.fillStyle = "#04070b";
		paint.fillRect(0, 0, WIDTH, HEIGHT);
		paint.strokeStyle = GLOW;
		paint.fillStyle = GLOW;
		paint.lineCap = "round";
		paint.lineJoin = "round";
		paint.shadowColor = GLOW;
		paint.shadowBlur = 14;
		const x = WIDTH / 2 + this.gaze[0] * 12;
		const y = -this.gaze[1] * 9;
		const lid = 1 - Math.sin(Math.min(1, this.blink) * Math.PI) * 0.94;
		for (const side of [-1, 1] as const) drawEye(paint, look, x + side * 47, HEIGHT * 0.42 + y, side, lid);
		drawMouth(paint, look, WIDTH / 2 + this.gaze[0] * 7, HEIGHT * 0.73 + y / 2, this.speaking);
		this.texture.needsUpdate = true;
	}

	dispose(): void {
		this.texture.dispose();
	}
}
