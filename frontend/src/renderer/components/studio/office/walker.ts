// Fork addition (Crew). Walking through the office as yourself: keys to move,
// drag to look, and a camera that stays behind you and out of the walls.
import * as THREE from "three";
import { OFFICE_BOUNDS, type OfficePlace } from "../../../lib/studio/office-plan";
import { shortestTurn } from "../room3d/orbit-view";
import type { Office, OfficePerson } from "./person";

const { clamp } = THREE.MathUtils;
const WALK = 1.72;
const RUN = 3.9;
const SHOULDERS = 0.25;
const EYES = 1.52;
const CEILING = 4.15;
const TILT: readonly [number, number] = [-0.42, 1.05];
const REACH: readonly [number, number] = [1.5, 7];
/** How long after you last looked around the camera settles behind you. */
const LOOKED = 1.1;
const BESIDE = { near: 3.5, turn: 0.75 };
const DIRECTIONS: Readonly<Record<string, readonly [ahead: number, right: number]>> = {
	KeyW: [1, 0], ArrowUp: [1, 0], KeyS: [-1, 0], ArrowDown: [-1, 0], KeyD: [0, 1], ArrowRight: [0, 1], KeyA: [0, -1], ArrowLeft: [0, -1],
};
const RUN_KEYS = new Set(["ShiftLeft", "ShiftRight"]);

export class Walker {
	readonly fov = 56;
	private readonly keys = new Set<string>();
	private way = 0;
	private tiltBy = 0.16;
	private reach = 4;
	private away = 4;
	private readonly speed = new THREE.Vector2();
	private readonly focus = new THREE.Vector3();
	private sinceLooked = 9;
	private dragging: { id: number; x: number; y: number } | undefined;
	private active = false;

	constructor(private readonly you: OfficePerson, private readonly office: Office, private readonly canvas: HTMLCanvasElement, private readonly changed: () => void) {
		canvas.addEventListener("pointerdown", this.press);
		canvas.addEventListener("pointermove", this.drag);
		canvas.addEventListener("pointerup", this.release);
		canvas.addEventListener("pointercancel", this.release);
		canvas.addEventListener("wheel", this.scroll, { passive: false });
	}

	/** From where you stand, looking the way you face. */
	start(): void {
		const { you } = this;
		this.active = true;
		this.way = you.facing;
		this.away = this.reach;
		this.sinceLooked = 9;
		this.focus.set(you.at.x, EYES, you.at.z);
	}

	stop(): void {
		this.active = false;
		this.dragging = undefined;
		this.rest();
		this.speed.set(0, 0);
		this.you.halt();
		this.you.play(this.you.idle, { fade: 0.22 });
		this.you.visible = true;
	}

	key(code: string, down: boolean): boolean {
		if (!(code in DIRECTIONS) && !RUN_KEYS.has(code)) return false;
		if (down) this.keys.add(code);
		else this.keys.delete(code);
		this.changed();
		return code in DIRECTIONS;
	}

	rest(): void {
		this.keys.clear();
	}

	/** Takes you there on your own feet; any walking key takes over. */
	go({ at }: OfficePlace, arrived: () => void): void {
		this.rest();
		this.speed.set(0, 0);
		this.sinceLooked = LOOKED;
		this.you.go(at, arrived);
		this.changed();
	}

	turn(angle: number): void {
		this.way -= angle;
		this.sinceLooked = 0;
		this.changed();
	}

	tilt(angle: number): void {
		this.tiltBy = clamp(this.tiltBy - angle, ...TILT);
		this.sinceLooked = 0;
		this.changed();
	}

	zoom(factor: number): void {
		this.reach = clamp(this.reach * factor, ...REACH);
		this.changed();
	}

	lookToward({ x, z }: { x: number; z: number }): void {
		const [right, ahead] = [x - this.you.at.x, z - this.you.at.z];
		const toward = Math.atan2(right, ahead);
		// Whoever is close would be hidden behind your own back.
		this.way = toward - (Math.hypot(right, ahead) < BESIDE.near ? BESIDE.turn : 0);
		if (!this.moving) this.you.turn(toward);
		this.sinceLooked = 0;
		this.changed();
	}

	get moving(): boolean {
		return this.speed.length() > 0.12 || this.you.walking;
	}

	private readonly press = (event: PointerEvent): void => {
		if (this.active) this.dragging = { id: event.pointerId, x: event.clientX, y: event.clientY };
	};

	private readonly drag = (event: PointerEvent): void => {
		const from = this.dragging;
		if (!from || event.pointerId !== from.id) return;
		this.turn((event.clientX - from.x) * 0.0052);
		this.tilt((from.y - event.clientY) * 0.0038);
		this.dragging = { id: from.id, x: event.clientX, y: event.clientY };
	};

	private readonly release = (): void => {
		this.dragging = undefined;
	};

	private readonly scroll = (event: WheelEvent): void => {
		if (!this.active) return;
		event.preventDefault();
		this.zoom(Math.exp(event.deltaY * 0.0015));
	};

	private move(seconds: number): void {
		const { you, speed } = this;
		let [ahead, right] = [0, 0];
		for (const [code, [forward, sideways]] of Object.entries(DIRECTIONS)) {
			if (!this.keys.has(code)) continue;
			ahead += forward;
			right += sideways;
		}
		const pushed = Math.hypot(ahead, right);
		if (pushed > 0) {
			if (you.walking) you.halt();
			if (you.seated) you.stand();
		} else if (you.walking) return;
		const running = [...RUN_KEYS].some((code) => this.keys.has(code));
		const goal = pushed > 0 ? (running ? RUN : WALK) / pushed : 0;
		const [sin, cos] = [Math.sin(this.way), Math.cos(this.way)];
		const soon = Math.min(1, seconds * (pushed > 0 ? 8 : 11));
		speed.x += ((sin * ahead - cos * right) * goal - speed.x) * soon;
		speed.y += ((cos * ahead + sin * right) * goal - speed.y) * soon;
		const pace = speed.length();
		if (pace <= 0.12) {
			if (you.speed > 0) you.play(you.idle, { fade: 0.22 });
			you.speed = 0;
			return;
		}
		you.turn(Math.atan2(speed.x, speed.y));
		you.facing += shortestTurn(Math.atan2(speed.x, speed.y) - you.facing) * Math.min(1, seconds * 6);
		// Along a wall instead of stopping at it.
		const open = (x: number, z: number) => this.office.paths.wallAt(x, z, SHOULDERS) === undefined;
		const stuck = !open(you.at.x, you.at.z);
		const x = you.at.x + speed.x * seconds;
		if (stuck || open(x, you.at.z)) you.at.x = x;
		else speed.x *= 0.2;
		const z = you.at.z + speed.y * seconds;
		if (stuck || open(you.at.x, z)) you.at.z = z;
		else speed.y *= 0.2;
		you.speed = pace;
		you.stride(pace, pace > 2.4);
	}

	/** Moves you, and then says where the camera should be and what it looks at. */
	update(seconds: number, position: THREE.Vector3, target: THREE.Vector3): void {
		const { you, focus } = this;
		this.move(seconds);
		this.sinceLooked += seconds;
		if (this.moving && this.sinceLooked > LOOKED) {
			const turn = shortestTurn(you.facing - this.way);
			// Not when you walk toward the camera: it would swing round for ever.
			if (Math.abs(turn) < 2.6) this.way += turn * Math.min(1, seconds * 1.25);
			this.tiltBy += (0.17 - this.tiltBy) * Math.min(1, seconds * 0.8);
		}
		focus.lerp(target.set(you.at.x, EYES, you.at.z), Math.min(1, seconds * 14));
		const flat = Math.cos(this.tiltBy);
		const [sin, cos] = [Math.sin(this.way), Math.cos(this.way)];
		const aside = 0.62 * Math.min(1, this.reach / 4);
		// Over your shoulder, unless a wall is there.
		const side = this.office.paths.wallAt(focus.x - cos * aside, focus.z + sin * aside, 0.16) === undefined ? aside : 0;
		const back = { x: -sin * flat, y: Math.sin(this.tiltBy), z: -cos * flat };
		target.set(focus.x - cos * side, focus.y, focus.z + sin * side);
		let room = this.reach;
		for (let along = 0.35; along < this.reach; along += 0.12) {
			const [x, y, z] = [target.x + back.x * along, target.y + back.y * along, target.z + back.z * along];
			const wall = this.office.paths.wallAt(x, z, 0.14);
			if ((wall !== undefined && y < wall + 0.12) || (z < OFFICE_BOUNDS.terrace && y > CEILING) || y < 0.18) {
				room = Math.max(0.45, along - 0.16);
				break;
			}
		}
		this.away += (room - this.away) * Math.min(1, seconds * (room < this.away ? 22 : 3));
		position.set(target.x + back.x * this.away, target.y + back.y * this.away, target.z + back.z * this.away);
		target.set(target.x - back.x * 4, target.y - back.y * 4, target.z - back.z * 4);
		// Too close to a wall to stand behind yourself: look through your own eyes.
		you.visible = this.away > 0.75;
	}

	dispose(): void {
		this.canvas.removeEventListener("pointerdown", this.press);
		this.canvas.removeEventListener("pointermove", this.drag);
		this.canvas.removeEventListener("pointerup", this.release);
		this.canvas.removeEventListener("pointercancel", this.release);
		this.canvas.removeEventListener("wheel", this.scroll);
	}
}
