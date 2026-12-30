// Fork addition (Crew). Everything in the office that shows something. The
// wall board, the plan, your desk, the crew's desks and the cinema show the
// session itself; the arcade, the servers and the posters are only pictures.
import * as THREE from "three";
import { OFFICE_DESKS } from "../../../lib/studio/office-plan";
import { memberColors } from "../../../lib/studio/room-colors";
import type { RoomPick } from "../room3d/room";
import { badge, type BoardOwner, card, clipped, COLUMN_TONE, lines, type Paint, paintBoard, paintMonitor, paintPlan, SCREEN, SOFT, Surface, TEXT } from "../room3d/screens";
import type { RoomView } from "../studio-stage";
import type { Building } from "./building";
import { paintBug } from "./games";

/** What a click on each of these opens. */
const PICKS: Readonly<Record<string, Exclude<RoomPick["kind"], "member">>> = { screen_board: "board", screen_plan: "plan", screen_you: "changes" };
/** Beyond this, in metres, nobody sees a small screen move. */
const IN_SIGHT = 13;
/** How often, in seconds, one further away is drawn. */
const FAR_AWAY = 3;
const TITLE = 116;

interface Moving {
	surface: Surface;
	at: THREE.Vector3;
	every: number;
	next: number;
	paint: (now: number) => (paint: Paint, width: number, height: number, font: string) => void;
}

interface Owner extends BoardOwner {
	name: string;
}

function fill(paint: Paint, color: string | CanvasGradient, width: number, height: number): void {
	paint.fillStyle = color;
	paint.fillRect(0, 0, width, height);
}

function paintWall(view: RoomView, owners: ReadonlyMap<string, Owner>) {
	return (paint: Paint, width: number, height: number, font: string) => {
		fill(paint, SCREEN, width, height);
		paint.fillStyle = TEXT;
		paint.font = `650 60px ${font}`;
		paint.fillText(clipped(paint, view.job?.title ?? view.words.title, width - 90), 42, 88);
		paint.save();
		paint.translate(0, TITLE);
		paintBoard(view.model.tasks, view.words, owners)(paint, width, height - TITLE, font);
		paint.restore();
	};
}

/** A member's desk: their colour and name, and lines that only move while they work. Never made-up code. */
function paintDesk(owner: Owner | undefined, working: boolean, now: number) {
	return (paint: Paint, width: number, height: number, font: string) => {
		fill(paint, SCREEN, width, height);
		if (!owner) return;
		if (!working) {
			badge(paint, owner, width / 2, height / 2, 46, font);
			return;
		}
		card(paint, 0, 0, width, 58, 0, owner.shirt);
		paint.fillStyle = "#ffffff";
		paint.font = `700 30px ${font}`;
		paint.fillText(clipped(paint, owner.name, width - 48), 24, 40);
		const first = Math.floor(now * 2.4);
		for (let row = 0; row < 12; row += 1) {
			const line = first + row;
			card(paint, 24 + ((line * 7) % 4) * 26, 78 + row * 22, 70 + ((line * 53) % 300), 10, 5, line % 5 === 0 ? owner.paper : line % 3 === 0 ? owner.shirt : "#33475a");
		}
	};
}

function paintBeside(owner: Owner | undefined, doing: string) {
	return (paint: Paint, width: number, height: number, font: string) => {
		fill(paint, SCREEN, width, height);
		if (!owner) return;
		badge(paint, owner, 52, 58, 30, font);
		paint.fillStyle = TEXT;
		paint.font = `650 34px ${font}`;
		paint.fillText(clipped(paint, owner.name, width - 116), 96, 70);
		paint.fillStyle = SOFT;
		paint.font = `500 28px ${font}`;
		lines(paint, doing, width - 48, 9).forEach((line, index) => paint.fillText(line, 24, 134 + index * 38));
	};
}

function paintTeam({ members, doing }: RoomView, owners: ReadonlyMap<string, Owner>) {
	return (paint: Paint, width: number, height: number, font: string) => {
		fill(paint, SCREEN, width, height);
		const row = Math.min(98, (height - 24) / Math.max(1, members.length));
		for (const [index, { id, name }] of members.entries()) {
			const y = 24 + index * row + row / 2;
			badge(paint, owners.get(id), 48, y, Math.min(26, row * 0.36), font);
			paint.fillStyle = TEXT;
			paint.font = `650 27px ${font}`;
			paint.fillText(clipped(paint, name, width - 110), 88, y - 3);
			paint.fillStyle = SOFT;
			paint.font = `500 20px ${font}`;
			paint.fillText(clipped(paint, doing?.get(id) ?? "", width - 110), 88, y + 23);
		}
	};
}

/** The cinema: how far the session is. */
function paintCinema({ job, words, model }: RoomView) {
	return (paint: Paint, width: number, height: number, font: string) => {
		const sky = paint.createLinearGradient(0, 0, width, height);
		sky.addColorStop(0, "#241a4d");
		sky.addColorStop(1, "#7a2f58");
		fill(paint, sky, width, height);
		paint.fillStyle = "#ffffff";
		paint.font = `700 72px ${font}`;
		lines(paint, job?.title ?? words.title, width - 120, 3).forEach((line, index) => paint.fillText(line, 60, 130 + index * 82));
		const { tasks } = model;
		if (tasks.length === 0) return;
		const gap = Math.min(12, 200 / tasks.length);
		const each = (width - 120 - gap * (tasks.length - 1)) / tasks.length;
		const order = { done: 0, doing: 1, todo: 2 } as const;
		for (const [index, { column }] of [...tasks].sort((a, b) => order[a.column] - order[b.column]).entries()) card(paint, 60 + index * (each + gap), height - 92, each, 32, Math.min(16, each / 2), column === "todo" ? "#ffffff30" : COLUMN_TONE[column]);
	};
}

function paintName(name: string) {
	return (paint: Paint, width: number, height: number, font: string) => {
		fill(paint, "#24150f", width, height);
		paint.fillStyle = "#ffd7a0";
		paint.font = `700 44px ${font}`;
		lines(paint, name, width - 48, 3).forEach((line, index) => paint.fillText(line, 24, 74 + index * 52));
	};
}

// ---------------------------------------------------------------- pictures

const paintLift = (paint: Paint, width: number, height: number, font: string) => {
	fill(paint, "#0b0f14", width, height);
	paint.fillStyle = "#ffb45e";
	paint.font = `800 76px ${font}`;
	paint.textAlign = "center";
	paint.textBaseline = "middle";
	paint.fillText("▲  32", width / 2, height / 2 + 6);
	paint.textBaseline = "alphabetic";
};

const paintBooth = (paint: Paint, width: number, height: number) => {
	const calm = paint.createLinearGradient(0, 0, width, height);
	calm.addColorStop(0, "#10222b");
	calm.addColorStop(1, "#1f4a56");
	fill(paint, calm, width, height);
};

const paintSnacks = (paint: Paint, width: number, height: number) => {
	fill(paint, "#1b0d12", width, height);
	const colors = ["#ff5d5d", "#ffc94d", "#57d8a0", "#5db4ff", "#c38bff", "#ff9d5c"];
	for (let shelf = 0; shelf < 6; shelf += 1) {
		for (let snack = 0; snack < 4; snack += 1) {
			card(paint, 24 + snack * 66, 30 + shelf * 108, 48, 76, 10, colors[(shelf * 3 + snack * 5) % 6]);
			card(paint, 32 + snack * 66, 56 + shelf * 108, 32, 14, 2, "#ffffffb0");
		}
		card(paint, 12, 112 + shelf * 108, width - 24, 7, 0, "#3a2730");
	}
};

const paintSunset = (paint: Paint, width: number, height: number) => {
	fill(paint, "#123c4a", width, height);
	paint.fillStyle = "#ff8d6b";
	paint.beginPath();
	paint.arc(width / 2, height * 0.46, 128, 0, Math.PI * 2);
	paint.fill();
	for (let band = 0; band < 6; band += 1) card(paint, 40, height * 0.46 + band * 24, width - 80, 5 + band * 2.6, 0, "#123c4a");
};

const paintShapes = (paint: Paint, width: number, height: number) => {
	fill(paint, "#f3b43f", width, height);
	card(paint, 44, 60, 150, 260, 75, "#2a1608");
	card(paint, 214, 170, 130, 150, 20, "#fbf0d8");
	paint.fillStyle = "#d8482f";
	paint.beginPath();
	paint.arc(width * 0.62, height * 0.76, 74, 0, Math.PI * 2);
	paint.fill();
};

const paintServers = (rack: number) => (now: number) => (paint: Paint, width: number, height: number) => {
	fill(paint, "#05080d", width, height);
	for (let unit = 0; unit < 24; unit += 1) {
		card(paint, 6, 6 + unit * 16, width - 12, 12, 0, "#0e1622");
		for (let light = 0; light < 9; light += 1) {
			const seed = Math.sin(unit * 12.9 + light * 78.2 + rack * 37 + Math.floor(now * 2 + unit * 3) * 4.1) * 43758.5;
			const chance = seed - Math.floor(seed);
			if (chance > 0.42) card(paint, 12 + light * 13, 10 + unit * 16, 7, 4, 0, chance > 0.93 ? "#ffb03a" : chance > 0.6 ? "#3fd0ff" : "#2f7dff");
		}
	}
};

/** What the arcade machines show while nobody plays. */
const ARCADE: ReadonlyArray<(now: number) => (paint: Paint, width: number, height: number) => void> = [
	(now) => (paint, width, height) => {
		fill(paint, "#08040f", width, height);
		for (let bug = 0; bug < 18; bug += 1) {
			const x = 50 + (bug % 6) * 66 + Math.sin(now) * 20;
			const y = 56 + Math.floor(bug / 6) * 46;
			paintBug(paint, x, y, 12, ["#7dff8a", "#ff6bd6", "#ffe04f"][Math.floor(bug / 6)], now);
		}
		card(paint, width / 2 - 14 + Math.sin(now * 1.4) * 120, height - 52, 28, 10, 0, "#ffffff");
	},
	(now) => (paint, width, height) => {
		fill(paint, "#08040f", width, height);
		paint.strokeStyle = "#ffc83d";
		paint.lineWidth = 3;
		const horizon = height * 0.45;
		const line = (fromX: number, fromY: number, toX: number, toY: number) => {
			paint.beginPath();
			paint.moveTo(fromX, fromY);
			paint.lineTo(toX, toY);
			paint.stroke();
		};
		for (let row = 0; row < 12; row += 1) {
			const y = horizon + (((row + now * 2) % 12) / 12) ** 2 * height * 0.55;
			line(0, y, width, y);
		}
		for (let lane = -6; lane < 7; lane += 1) line(width / 2 + lane * 14, horizon, width / 2 + lane * 120, height);
		paint.fillStyle = "#ff6a3d";
		paint.beginPath();
		paint.arc(width / 2, height * 0.4, 60, Math.PI, 0);
		paint.fill();
	},
	(now) => (paint, width, height) => {
		fill(paint, "#08040f", width, height);
		for (let star = 0; star < 40; star += 1) {
			const away = (star * 13 + now * 60) % 240;
			card(paint, width / 2 + Math.cos(star * 2.4) * away, height / 2 + Math.sin(star * 2.4) * away, 2 + away / 60, 2 + away / 60, 0, star % 3 ? "#4fe0ff" : "#ffffff");
		}
	},
];

export class OfficeScreens {
	/** Your game, in place of what the first arcade machine shows by itself. */
	game: Moving["paint"] | undefined;
	playing = false;
	/** What the pointer can be on. */
	readonly targets: THREE.Mesh[] = [];
	private readonly surfaces = new Map<string, { surface: Surface; level: number }>();
	private readonly moving: Moving[] = [];
	private yours: Moving | undefined;
	private readonly desks: Array<{ owner?: Owner; memberId?: string }> = OFFICE_DESKS.map(() => ({}));

	constructor(private readonly building: Building, private readonly font: string, private readonly cut: THREE.Plane[], atWork: (memberId: string) => boolean) {
		this.add("screen_board", 1860, 836, 1.25);
		this.add("screen_plan", 1240, 699, 1.15);
		this.add("screen_you", 944, 400);
		this.add("screen_team", 384, 632, 0.9);
		this.add("screen_cinema", 1100, 500, 1.1);
		this.add("screen_desk", 360, 224);
		for (const [name, kind] of Object.entries(PICKS)) {
			const mesh = building.parts.get(name);
			if (!mesh) continue;
			mesh.userData.pick = { kind } satisfies RoomPick;
			this.targets.push(mesh);
		}
		for (const [index, desk] of OFFICE_DESKS.entries()) {
			this.add(`screen_${desk}_2`, 300, 520, 0.9);
			this.move(`screen_${desk}`, 592, 344, 1, 0.25, (now) => {
				const { owner, memberId } = this.desks[index];
				return paintDesk(owner, Boolean(memberId && atWork(memberId)), now);
			});
		}
		this.add("screen_lift", 520, 104, 1.5)?.draw("lift", paintLift);
		for (const booth of [1, 2]) this.add(`screen_booth${booth}`, 496, 304)?.draw("booth", paintBooth);
		this.add("screen_vending", 300, 700, 1.25)?.draw("snacks", paintSnacks);
		this.add("poster1", 390, 550, 0.75)?.draw("shapes", paintShapes);
		this.add("poster2", 390, 550, 0.75)?.draw("sunset", paintSunset);
		for (const rack of [1, 2, 3, 4]) this.move(`rack${rack}`, 140, 390, 2.4, 0.5, paintServers(rack));
		for (const [index, game] of ARCADE.entries()) {
			this.move(`screen_arcade${index + 1}`, 480, 360, 1.35, 0.1, index === 0 ? (now) => (this.game ?? game)(now) : game);
			if (index === 0) this.yours = this.moving.at(-1);
			const sign = building.parts.get(`marquee${index + 1}`);
			if (sign?.material instanceof THREE.MeshBasicMaterial) sign.material.color.set(["#ff4f8b", "#ffc83d", "#4fe0ff"][index]).multiplyScalar(2);
		}
	}

	private add(name: string, width: number, height: number, level = 1): Surface | undefined {
		const mesh = this.building.parts.get(name);
		if (!mesh) return undefined;
		(mesh.material as THREE.Material).dispose();
		const surface = new Surface(width, height, this.font, { flipY: false });
		surface.material.clippingPlanes = this.cut;
		mesh.material = surface.material;
		this.surfaces.set(name, { surface, level });
		return surface;
	}

	private move(name: string, width: number, height: number, level: number, every: number, paint: Moving["paint"]): void {
		const surface = this.add(name, width, height, level);
		const mesh = this.building.parts.get(name);
		if (!surface || !mesh) return;
		this.moving.push({ surface, every, next: 0, paint, at: new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3()) });
		surface.draw("still", paint(0));
	}

	private draw(name: string, key: unknown, paint: Parameters<Surface["draw"]>[1], hovered = false): void {
		this.surfaces.get(name)?.surface.draw(JSON.stringify(key), paint, hovered);
	}

	show(view: RoomView, hovered: RoomPick["kind"] | undefined): void {
		const { members, model, words, job } = view;
		const owners = new Map(members.map(({ id, name, look }): [string, Owner] => {
			const { shirt, paper } = memberColors(look);
			return [id, { name, initial: [...name][0]?.toUpperCase() ?? "", shirt, paper }];
		}));
		const who = [...owners];
		this.draw("screen_board", [model.tasks, words.columns, words.title, job?.title, who], paintWall(view, owners), hovered === "board");
		this.draw("screen_plan", [words.plan, words.planState, words.planTone, words.planSteps, who], paintPlan(words, owners), hovered === "plan");
		this.draw("screen_you", words.monitor, (paint, width, height, font) => {
			const scale = height / 300;
			paint.save();
			paint.scale(scale, scale);
			paintMonitor(words)(paint, width / scale, 300, font);
			paint.restore();
		}, hovered === "changes");
		this.draw("screen_team", [who, [...(view.doing ?? [])]], paintTeam(view, owners));
		this.draw("screen_cinema", [job?.title, words.title, model.tasks.map(({ column }) => column)], paintCinema(view));
		this.draw("screen_desk", words.title, paintName(words.title));
		for (const [index, desk] of OFFICE_DESKS.entries()) {
			const ownerId = model.desks[index]?.ownerId;
			// Yours is the one by the wall.
			const memberId = ownerId === view.youId ? undefined : ownerId;
			const owner = memberId ? owners.get(memberId) : undefined;
			this.desks[index] = { owner, memberId };
			const doing = (memberId && view.doing?.get(memberId)) ?? "";
			this.draw(`screen_${desk}_2`, [owner, doing], paintBeside(owner, doing));
		}
		// The desks may belong to someone else now, or have nobody at work any more.
		for (const moving of this.moving) moving.next = 0;
	}

	/** Moves what is close enough to be seen moving. The rest is drawn once and left. */
	update(now: number, camera: THREE.Vector3): void {
		for (const moving of this.moving) {
			if (now < moving.next && !(this.playing && moving === this.yours)) continue;
			moving.next = now + (moving.at.distanceTo(camera) < IN_SIGHT ? moving.every : FAR_AWAY);
			moving.surface.draw(String(now), moving.paint(now));
		}
	}

	/** Keeps screens readable however wide the eye is open. */
	setExposure(exposure: number): void {
		for (const { surface, level } of this.surfaces.values()) surface.material.color.setScalar(level / exposure ** 0.7);
	}
}
