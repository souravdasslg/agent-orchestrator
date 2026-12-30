// Fork addition (Crew). The room's written surfaces: the step board, the plan
// screen, your monitor and the window, painted on canvas and redrawn only when
// what they say changes.
import * as THREE from "three";
import type { RoomTask } from "../../../lib/studio/room-model";

export interface BoardOwner {
	initial: string;
	shirt: string;
	paper: string;
}

/** Everything the room says, worded by the app: on its surfaces, and over what is pointed at. */
export interface RoomWords {
	title: string;
	columns: Record<RoomTask["column"], string>;
	more: (count: number) => string;
	plan: string;
	planState: string;
	planTone: "waiting" | "ready" | "quiet";
	planSteps: ReadonlyArray<{ text: string; ownerId?: string }>;
	/** Your monitor's lines, the first one large. */
	monitor: { lead: string; tone: "waiting" | "ready"; additions?: string; deletions?: string; files?: string };
	/** Said over each place, for what a click there opens. */
	point: Record<"board" | "plan" | "changes", string>;
	/** How to look around, until it has been done once. */
	hint: string;
}

const TONE = { waiting: "#ffb648", ready: "#5cffb0", quiet: "#8fa3b3" } as const;
export const SCREEN = "#0c1420";
const CARD = "#162131";
export const TEXT = "#e9f5fb";
export const SOFT = "#9fb2c0";
const NO_OWNER = "#c9d2da";
const HOVER = "#5ef0ff";

export type Paint = CanvasRenderingContext2D;

export class Surface {
	readonly material: THREE.MeshBasicMaterial;
	private readonly canvas = document.createElement("canvas");
	private readonly texture: THREE.CanvasTexture;
	private shown = "";

	constructor(private readonly width: number, private readonly height: number, private readonly font: string, { transparent = false, flipY = true } = {}) {
		this.canvas.width = width;
		this.canvas.height = height;
		this.texture = new THREE.CanvasTexture(this.canvas);
		this.texture.colorSpace = THREE.SRGBColorSpace;
		this.texture.anisotropy = 8;
		this.texture.flipY = flipY;
		this.material = new THREE.MeshBasicMaterial({ map: this.texture, toneMapped: false, transparent });
	}

	/** Redraws when `key` differs from what is on it; true when it did. */
	draw(key: string, paint: (paint: Paint, width: number, height: number, font: string) => void, hovered = false): boolean {
		const next = `${key}|${hovered}`;
		if (next === this.shown) return false;
		this.shown = next;
		const context = this.canvas.getContext("2d");
		if (!context) return false;
		context.clearRect(0, 0, this.width, this.height);
		context.textAlign = "left";
		paint(context, this.width, this.height, this.font);
		if (hovered) {
			context.strokeStyle = HOVER;
			context.lineWidth = 12;
			context.strokeRect(6, 6, this.width - 12, this.height - 12);
		}
		this.texture.needsUpdate = true;
		return true;
	}
}

export function card(paint: Paint, x: number, y: number, width: number, height: number, radius: number, fill: string): void {
	paint.fillStyle = fill;
	paint.beginPath();
	paint.roundRect(x, y, width, height, radius);
	paint.fill();
}

export function clipped(paint: Paint, text: string, width: number): string {
	if (paint.measureText(text).width <= width) return text;
	let fits = 1;
	let over = text.length;
	while (over - fits > 1) {
		const middle = (fits + over) >> 1;
		if (paint.measureText(`${text.slice(0, middle)}…`).width > width) over = middle;
		else fits = middle;
	}
	return `${text.slice(0, fits).trimEnd()}…`;
}

/** The text over at most `lines` lines, the last one cut to fit. */
export function lines(paint: Paint, text: string, width: number, max: number): string[] {
	const out: string[] = [];
	let row = "";
	// Languages written without spaces break between any two characters.
	const pieces = text.includes(" ") ? text.split(/(?<= )/) : [...text];
	for (const [index, piece] of pieces.entries()) {
		if (row && paint.measureText(row + piece.trimEnd()).width > width) {
			if (out.length === max - 1) return [...out, clipped(paint, row + pieces.slice(index).join(""), width)];
			out.push(row.trimEnd());
			row = "";
		}
		row += piece;
	}
	return [...out, clipped(paint, row, width)];
}

export function badge(paint: Paint, owner: BoardOwner | undefined, x: number, y: number, radius: number, font: string): void {
	if (!owner) {
		paint.strokeStyle = "#5d6a75";
		paint.lineWidth = 4;
		paint.setLineDash([8, 7]);
		paint.beginPath();
		paint.arc(x, y, radius - 2, 0, Math.PI * 2);
		paint.stroke();
		paint.setLineDash([]);
		return;
	}
	card(paint, x - radius, y - radius, radius * 2, radius * 2, radius * 0.56, owner.shirt);
	paint.fillStyle = "#ffffff";
	paint.font = `700 ${radius * 1.15}px ${font}`;
	paint.textAlign = "center";
	paint.textBaseline = "middle";
	paint.fillText(owner.initial, x, y + radius * 0.08);
	paint.textAlign = "left";
	paint.textBaseline = "alphabetic";
}

export const COLUMN_TONE: Record<RoomTask["column"], string> = { todo: "#8fa3b3", doing: "#5ef0ff", done: "#5cffb0" };
const CARDS = 4;

export function paintBoard(tasks: readonly RoomTask[], words: RoomWords, owners: ReadonlyMap<string, BoardOwner>) {
	return (paint: Paint, width: number, height: number, font: string) => {
		paint.fillStyle = SCREEN;
		paint.fillRect(0, 0, width, height);
		for (const [index, column] of (["todo", "doing", "done"] as const).entries()) {
			const x = 34 + index * 604;
			const items = tasks.filter((task) => task.column === column);
			card(paint, x, 30, 584, 660, 16, CARD);
			paint.fillStyle = COLUMN_TONE[column];
			paint.beginPath();
			paint.arc(x + 38, 74, 9, 0, Math.PI * 2);
			paint.fill();
			paint.fillStyle = TEXT;
			paint.font = `650 38px ${font}`;
			paint.fillText(clipped(paint, words.columns[column], 400), x + 62, 88);
			paint.fillStyle = SOFT;
			paint.textAlign = "right";
			paint.fillText(String(items.length), x + 552, 88);
			paint.textAlign = "left";
			const shown = items.length > CARDS ? items.slice(0, CARDS - 1) : items;
			for (const [row, task] of shown.entries()) {
				const y = 122 + row * 138;
				const owner = task.ownerId ? owners.get(task.ownerId) : undefined;
				card(paint, x + 20, y, 544, 122, 10, owner?.paper ?? NO_OWNER);
				card(paint, x + 20, y, 12, 122, 6, owner?.shirt ?? SOFT);
				paint.fillStyle = "#1d1a22";
				paint.font = `600 34px ${font}`;
				const text = lines(paint, task.title, 400, 2);
				text.forEach((line, i) => paint.fillText(line, x + 52, y + (text.length === 1 ? 73 : 52 + i * 42)));
				badge(paint, owner, x + 516, y + 61, 27, font);
			}
			if (shown.length < items.length) {
				paint.fillStyle = SOFT;
				paint.font = `600 34px ${font}`;
				paint.fillText(words.more(items.length - shown.length), x + 24, 122 + shown.length * 138 + 60);
			}
		}
	};
}

const PLAN_ROWS = 5;

export function paintPlan(words: RoomWords, owners: ReadonlyMap<string, BoardOwner>) {
	return (paint: Paint, width: number, height: number, font: string) => {
		paint.fillStyle = SCREEN;
		paint.fillRect(0, 0, width, height);
		paint.font = `600 34px ${font}`;
		const state = clipped(paint, words.planState, 520);
		paint.fillStyle = TONE[words.planTone];
		paint.textAlign = "right";
		paint.fillText(state, width - 48, 84);
		paint.textAlign = "left";
		paint.fillStyle = TEXT;
		paint.font = `650 46px ${font}`;
		paint.fillText(clipped(paint, words.plan, 560), 48, 86);
		const steps = words.planSteps;
		const shown = steps.length > PLAN_ROWS ? steps.slice(0, PLAN_ROWS - 1) : steps;
		for (const [row, step] of shown.entries()) {
			const y = 140 + row * 106;
			card(paint, 40, y, width - 80, 90, 12, CARD);
			badge(paint, step.ownerId ? owners.get(step.ownerId) : undefined, 94, y + 45, 26, font);
			paint.fillStyle = "#d4e3ec";
			paint.font = `500 34px ${font}`;
			paint.fillText(clipped(paint, step.text, width - 220), 142, y + 57);
		}
		if (shown.length < steps.length) {
			paint.fillStyle = SOFT;
			paint.font = `600 34px ${font}`;
			paint.fillText(words.more(steps.length - shown.length), 48, 140 + shown.length * 106 + 56);
		}
	};
}

export function paintMonitor({ monitor }: RoomWords) {
	return (paint: Paint, width: number, height: number, font: string) => {
		paint.fillStyle = SCREEN;
		paint.fillRect(0, 0, width, height);
		paint.fillStyle = TONE[monitor.tone];
		paint.font = `700 54px ${font}`;
		const lead = lines(paint, monitor.lead, width - 72, monitor.files ? 1 : 3);
		lead.forEach((line, i) => paint.fillText(line, 36, 96 + i * 62));
		if (!monitor.files) return;
		paint.font = `600 40px ${font}`;
		let x = 36;
		for (const [text, tone] of [[monitor.additions, "#5cffb0"], [monitor.deletions, "#ff7d95"]] as const) {
			if (!text) continue;
			paint.fillStyle = tone;
			paint.fillText(text, x, 182);
			x += paint.measureText(text).width + 24;
		}
		paint.fillStyle = "#b8c9d5";
		paint.font = `500 34px ${font}`;
		paint.fillText(clipped(paint, monitor.files, width - 72), 36, 244);
	};
}

export function paintSign(title: string, light: boolean) {
	return (paint: Paint, width: number, _height: number, font: string) => {
		paint.font = `600 92px ${font}`;
		paint.textBaseline = "middle";
		paint.fillStyle = light ? "#1b5f73" : "#9af6ff";
		paint.shadowColor = "#5ef0ff";
		paint.shadowBlur = light ? 0 : 26;
		paint.fillText(clipped(paint, title, width - 60), 30, 82);
		paint.shadowBlur = 0;
		paint.textBaseline = "alphabetic";
	};
}

const SKYLINE = [[0, 210, 120], [110, 280, 150], [250, 170, 90], [330, 250, 140], [460, 140, 110], [560, 300, 130], [680, 200, 120], [790, 260, 120]] as const;

export function paintWindow(light: boolean) {
	return (paint: Paint, width: number, height: number) => {
		const sky = paint.createLinearGradient(0, 0, 0, height);
		sky.addColorStop(0, light ? "#8ec9f2" : "#0c1330");
		sky.addColorStop(1, light ? "#e6f3fa" : "#2b3768");
		paint.fillStyle = sky;
		paint.fillRect(0, 0, width, height);
		paint.fillStyle = light ? "#fff8dc" : "#e8e6d6";
		paint.beginPath();
		paint.arc(690, 110, 38, 0, Math.PI * 2);
		paint.fill();
		for (const [index, [x, tall, wide]] of SKYLINE.entries()) {
			paint.fillStyle = (light ? ["#a9c1d2", "#bccfdc"] : ["#131a38", "#0e1430"])[index % 2];
			paint.fillRect(x, height - tall, wide, tall);
			if (light) continue;
			paint.fillStyle = "#ffd98a";
			for (let lit = 0; lit < 9; lit += 1) if ((lit * 7 + index * 5) % 3) paint.fillRect(x + 16 + (lit % 3) * 30, height - tall + 22 + Math.floor(lit / 3) * 34, 9, 13);
		}
	};
}

/** A picture that is painted once and never changes. */
export function canvasTexture(width: number, height: number, paint: (paint: Paint) => void): THREE.CanvasTexture {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext("2d");
	if (context) paint(context);
	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	return texture;
}

/** Lines of code for the laptops: one picture that every screen scrolls through on its own. */
export function codeTexture(): THREE.CanvasTexture {
	const texture = canvasTexture(256, 512, (paint) => {
		paint.fillStyle = "#0b1623";
		paint.fillRect(0, 0, 256, 512);
		for (let row = 0; row < 32; row += 1) card(paint, 16 + ((row * 7) % 5) * 14, 5 + row * 16, 40 + ((row * 53) % 130), 7, 3, ["#5ef0ff", "#b8c9d5", "#ffb648", "#7c8e9c", "#c4a7ff"][(row * 3) % 5]);
	});
	texture.wrapT = THREE.RepeatWrapping;
	return texture;
}
