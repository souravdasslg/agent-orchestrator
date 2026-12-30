// Fork addition (Crew). The office's two games: Bug Squash on the first arcade
// machine, and the basketball on the terrace.
import * as THREE from "three";
import { HOOP } from "../../../lib/studio/office-plan";
import type { GameNews } from "../studio-stage";
import { type Paint } from "../room3d/screens";
import { CarriedLight, carriedMaterial } from "./light";
import type { Office } from "./person";
import type { OfficeSound } from "./sound";

const { clamp, degToRad } = THREE.MathUtils;

export interface GameWords {
	title: string;
	start: string;
	points: (points: number) => string;
}

const FIELD = { width: 480, height: 360, ground: 296 };
const BUG_COLORS = ["#ff6bd6", "#ffe04f", "#7dff8a"];

export function paintBug(paint: Paint, x: number, y: number, size: number, color: string, now: number): void {
	paint.fillStyle = paint.strokeStyle = color;
	paint.beginPath();
	paint.ellipse(x, y, size * 1.1, size * 0.85, 0, 0, Math.PI * 2);
	paint.fill();
	paint.lineWidth = 3;
	for (const side of [-1, 1]) for (const leg of [-1, 0, 1]) {
		paint.beginPath();
		paint.moveTo(x + side * size * 0.75, y + leg * size * 0.4);
		paint.lineTo(x + side * size * 1.65, y + leg * size * 0.65 + Math.sin(now * 10 + x) * 3 * side);
		paint.stroke();
	}
}

interface Bug {
	x: number;
	y: number;
	row: number;
	hit?: boolean;
}

export class BugSquash {
	running = false;
	private readonly keys = new Set<"left" | "right" | "fire">();
	private x = FIELD.width / 2;
	private shots: Array<{ x: number; y: number; hit?: boolean }> = [];
	private bugs: Bug[] = [];
	private bursts: Array<{ x: number; y: number; age: number }> = [];
	private level = 1;
	private points = 0;
	private lives = 3;
	private reload = 0;
	private way = 1;
	private over = false;

	constructor(private readonly sound: OfficeSound) {
		this.wave();
	}

	private wave(): void {
		this.bugs = Array.from({ length: 21 }, (_, index) => ({ x: 70 + (index % 7) * 50, y: 54 + Math.floor(index / 7) * 38, row: Math.floor(index / 7) }));
	}

	/** True when the key belongs to the game. */
	key(code: string, down: boolean): boolean {
		const does = ({ ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right", Space: "fire" } as const)[code];
		if (!does) return false;
		if (down) this.keys.add(does);
		else this.keys.delete(does);
		if (down && does === "fire" && !this.running) this.start();
		return true;
	}

	private start(): void {
		Object.assign(this, { running: true, over: false, x: FIELD.width / 2, shots: [], bursts: [], level: 1, points: 0, lives: 3, way: 1, reload: 0.3 });
		this.wave();
	}

	leave(): void {
		this.running = false;
		this.over = false;
		this.keys.clear();
	}

	update(seconds: number): void {
		if (!this.running) return;
		const { keys } = this;
		this.x = clamp(this.x + ((keys.has("right") ? 1 : 0) - (keys.has("left") ? 1 : 0)) * 270 * seconds, 20, FIELD.width - 20);
		this.reload -= seconds;
		if (keys.has("fire") && this.reload < 0) {
			this.reload = 0.24;
			this.shots.push({ x: this.x, y: 318 });
			this.sound.zap();
		}
		for (const shot of this.shots) shot.y -= 400 * seconds;
		const pace = (16 + this.level * 9 + (21 - this.bugs.length) * 2.6) * this.way;
		let atEdge = false;
		for (const bug of this.bugs) {
			bug.x += pace * seconds;
			atEdge ||= bug.x < 18 || bug.x > FIELD.width - 18;
		}
		if (atEdge) {
			this.way *= -1;
			for (const bug of this.bugs) {
				bug.y += 13;
				bug.x += this.way * 4;
			}
		}
		for (const shot of this.shots) {
			const bug = this.bugs.find((each) => !each.hit && Math.abs(shot.x - each.x) < 16 && Math.abs(shot.y - each.y) < 13);
			if (!bug || shot.hit) continue;
			bug.hit = shot.hit = true;
			this.points += 10 * (3 - bug.row);
			this.bursts.push({ x: bug.x, y: bug.y, age: 0 });
			this.sound.pop();
		}
		this.shots = this.shots.filter(({ hit, y }) => !hit && y > 0);
		this.bugs = this.bugs.filter(({ hit }) => !hit);
		for (const burst of this.bursts) burst.age += seconds;
		this.bursts = this.bursts.filter(({ age }) => age < 0.35);
		if (this.bugs.some(({ y }) => y > FIELD.ground)) {
			this.lives -= 1;
			this.sound.bad();
			this.wave();
			if (this.lives <= 0) {
				this.running = false;
				this.over = true;
			}
		} else if (this.bugs.length === 0) {
			this.level += 1;
			this.wave();
			this.sound.good();
		}
	}

	paint(now: number, words: GameWords | undefined) {
		return (paint: Paint, width: number, height: number, font: string): void => {
			paint.fillStyle = "#07030d";
			paint.fillRect(0, 0, width, height);
			paint.fillStyle = "#ffffff30";
			for (let star = 0; star < 40; star += 1) paint.fillRect((star * 97) % width, (star * 53 + now * 20 * (1 + (star % 3))) % height, 2, 2);
			for (const { x, y, row } of this.bugs) paintBug(paint, x, y, 12, BUG_COLORS[row], now);
			paint.fillStyle = "#ffffff";
			for (const { x, y } of this.shots) paint.fillRect(x - 2, y - 8, 4, 12);
			paint.fillStyle = "#4fe0ff";
			paint.beginPath();
			paint.moveTo(this.x - 18, 336);
			paint.lineTo(this.x, 314);
			paint.lineTo(this.x + 18, 336);
			paint.fill();
			paint.strokeStyle = "#ffffff";
			paint.lineWidth = 3;
			for (const { x, y, age } of this.bursts) {
				paint.beginPath();
				paint.arc(x, y, age * 70, 0, 7);
				paint.stroke();
			}
			paint.font = `700 24px ${font}`;
			paint.fillStyle = "#ffffff";
			paint.fillText(String(this.points), 14, 28);
			paint.textAlign = "right";
			paint.fillText("♥".repeat(Math.max(0, this.lives)), width - 14, 28);
			paint.textAlign = "center";
			if (!this.running && words) {
				paint.font = `700 50px ${font}`;
				paint.fillText(this.over ? words.points(this.points) : words.title, width / 2, height / 2 + 10);
				paint.font = `600 21px ${font}`;
				paint.fillStyle = "#ffc83d";
				paint.fillText(words.start, width / 2, height / 2 + 46);
			}
			paint.textAlign = "left";
		};
	}
}

const BALL = 0.12;
const GRAVITY = 9.8;
/** Let go here on the meter, from 0 to 1, and it goes in from anywhere: the bright part in studio.css. */
const SWEET_SPOT = { middle: 0.72, half: 0.06 };

/** The ball always knows the way; how long you hold decides whether it gets there. */
export class Basketball {
	readonly object: THREE.Mesh;
	held = false;
	private readonly light = new CarriedLight();
	private readonly speed = new THREE.Vector3();
	private readonly ring = new THREE.Vector3(HOOP.at[0], HOOP.height, HOOP.at[1]);
	private holding = -1;
	private flying = false;
	private scored = false;
	private from = 0;
	private inARow = 0;

	constructor(private readonly office: Office, private readonly sound: OfficeSound, private readonly tell: (news: GameNews) => void) {
		const canvas = document.createElement("canvas");
		canvas.width = 256;
		canvas.height = 128;
		const paint = canvas.getContext("2d");
		if (paint) {
			paint.fillStyle = "#d9692b";
			paint.fillRect(0, 0, 256, 128);
			paint.strokeStyle = "#2a1409";
			paint.lineWidth = 5;
			paint.beginPath();
			paint.moveTo(0, 64);
			paint.lineTo(256, 64);
			for (const seam of [0, 64, 128, 192, 256]) {
				paint.moveTo(seam, 0);
				paint.lineTo(seam, 128);
			}
			paint.stroke();
		}
		const map = new THREE.CanvasTexture(canvas);
		map.colorSpace = THREE.SRGBColorSpace;
		this.object = new THREE.Mesh(new THREE.SphereGeometry(BALL, 24, 16), carriedMaterial(new THREE.MeshStandardMaterial({ map, roughness: 0.75 }), this.light));
		this.object.castShadow = true;
		this.object.position.set(HOOP.ball[0], BALL, HOOP.ball[1]);
	}

	/** How far the meter is, from 0 to 1; undefined while you are not aiming. */
	get aim(): number | undefined {
		if (this.holding < 0) return undefined;
		return this.holding < 1 ? this.holding : Math.max(0, 2 - this.holding);
	}

	get moving(): boolean {
		return this.held || this.flying || this.speed.length() > 0.2;
	}

	pick(): void {
		this.held = true;
		this.flying = false;
		this.speed.set(0, 0, 0);
	}

	drop(): void {
		this.held = false;
		this.holding = -1;
	}

	/** True when the ball was thrown. */
	charge(on: boolean, you: { x: number; z: number; facing: number }): boolean {
		if (!this.held) return false;
		if (on) {
			this.holding = 0;
			return false;
		}
		const { aim } = this;
		if (aim === undefined) return false;
		this.holding = -1;
		this.throw(aim, you);
		return true;
	}

	private throw(aim: number, you: { x: number; z: number; facing: number }): void {
		const { position } = this.object;
		position.set(you.x + Math.sin(you.facing) * 0.25, 1.95, you.z + Math.cos(you.facing) * 0.25);
		const way = this.ring.clone().sub(position);
		const away = Math.max(0.6, Math.hypot(way.x, way.z));
		const angle = degToRad(away < 2.2 ? 66 : 56);
		const off = aim - SWEET_SPOT.middle;
		const beyond = Math.sign(off) * Math.max(0, Math.abs(off) - SWEET_SPOT.half);
		const force = Math.sqrt((GRAVITY * away * away) / (2 * Math.cos(angle) ** 2 * Math.max(0.05, away * Math.tan(angle) - way.y))) * (1.0045 + off * 0.07 + beyond * 0.4);
		const aside = beyond * (Math.random() - 0.5);
		this.speed.set((way.x / away) * force * Math.cos(angle) + aside, force * Math.sin(angle), (way.z / away) * force * Math.cos(angle) + aside);
		Object.assign(this, { held: false, flying: true, scored: false, from: away });
	}

	private fall(seconds: number): void {
		const { speed, ring } = this;
		const { position } = this.object;
		speed.y -= GRAVITY * seconds;
		const before = position.y;
		position.addScaledVector(speed, seconds);
		if (position.y < BALL && speed.y < 0) {
			position.y = BALL;
			const hard = -speed.y;
			speed.set(speed.x * 0.985, hard > 0.7 ? hard * 0.72 : 0, speed.z * 0.985);
			if (hard > 0.9) this.sound.bounce(Math.min(1, hard / 6));
			if (this.flying) {
				this.flying = false;
				if (!this.scored) {
					this.inARow = 0;
					this.tell("miss");
				}
			}
			if (hard <= 0.7) speed.multiplyScalar(0.98);
		}
		const board = ring.x + 0.36;
		if (position.x + BALL > board && position.x < board + 0.1 && Math.abs(position.y - ring.y - 0.42) < 0.53 && Math.abs(position.z - ring.z) < 0.78 && speed.x > 0) {
			position.x = board - BALL;
			speed.x *= -0.62;
			this.sound.bounce(0.5);
		}
		const [dx, dz] = [position.x - ring.x, position.z - ring.z];
		const out = Math.hypot(dx, dz) || 0.001;
		const nearest = new THREE.Vector3(ring.x + (dx / out) * HOOP.radius, ring.y, ring.z + (dz / out) * HOOP.radius);
		const push = position.clone().sub(nearest);
		const gap = push.length();
		if (gap < 0.128 && gap > 0.001) {
			push.divideScalar(gap);
			const into = speed.dot(push);
			if (into < 0) {
				speed.addScaledVector(push, -1.55 * into);
				this.sound.rim();
			}
			position.copy(nearest).addScaledVector(push, 0.13);
		}
		if (before >= ring.y && position.y < ring.y && out < HOOP.radius - 0.03 && speed.y < 0 && !this.scored) {
			this.scored = true;
			this.inARow += 1;
			speed.x *= 0.25;
			speed.z *= 0.25;
			this.sound.swish();
			this.tell(this.inARow > 2 ? { inARow: this.inARow } : this.from > 5 ? "far" : "in");
		}
		const { west, east, north, south } = HOOP.court;
		if (position.x > east || position.x < west) speed.x *= -0.6;
		if (position.z > south || position.z < north) speed.z *= -0.6;
		position.x = clamp(position.x, west, east);
		position.z = clamp(position.z, north, south);
	}

	update(seconds: number, you: { x: number; z: number; facing: number }): void {
		const { object, speed } = this;
		if (this.holding >= 0) this.holding = (this.holding + seconds * 0.85) % 2;
		if (this.held) {
			const angle = you.facing - 0.75;
			object.position.set(you.x + Math.sin(angle) * 0.34, 1.02 + (this.holding >= 0 ? 0.5 : 0), you.z + Math.cos(angle) * 0.34);
		} else if (this.moving) {
			for (let step = 0; step < 4; step += 1) this.fall(seconds / 4);
			object.rotation.x += speed.z * seconds * 6;
			object.rotation.z -= speed.x * seconds * 6;
		}
		this.light.update(this.office.dials, this.office.grid, object.position.x, object.position.z, this.office.still ? 1 : seconds);
	}
}
