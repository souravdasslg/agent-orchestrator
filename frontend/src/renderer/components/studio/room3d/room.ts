// Fork addition (Crew). The Studio's room in 3D. Everything that never moves
// is merged into one mesh; the walls are apart because the ones between you
// and the room drop away as you turn it.
import * as THREE from "three";
import type { MemberColors } from "../../../lib/studio/room-colors";
import { desksFor, MEETING_SEATS, POUFS, ROOM_HALF } from "../../../lib/studio/room-plan";
import { ball, block, matrixOf, Parts, tube } from "./parts";
import { codeTexture, Surface } from "./screens";

const WALL = 2.7;
const C = {
	wood: "#b58a5f", woodDark: "#6f5239", drawer: "#4d3a2a", metal: "#3f4450", fabric: "#7a5f96", fabricDeep: "#644c7d",
	chair: "#3f4354", chairBack: "#5a6078", white: "#e8e6e2", pot: "#d9d2c6", leaf: "#4f8f5b", leafDeep: "#3c7549", lamp: "#36534f",
} as const;

/** What a click on the room can land on. */
export type RoomPick = { kind: "member"; memberId: string } | { kind: "board" } | { kind: "plan" } | { kind: "changes" };

export interface RoomTheme {
	light: boolean;
}

function chair(parts: Parts, x: number, z: number, turn: number): void {
	const place = matrixOf({ at: [x, 0, z], turn: [0, turn, 0] });
	for (let leg = 0; leg < 5; leg += 1) {
		const angle = (leg / 5) * Math.PI * 2;
		parts.add(new THREE.BoxGeometry(0.045, 0.03, 0.27), C.metal, { at: [Math.sin(angle) * 0.13, 0.06, Math.cos(angle) * 0.13], turn: [0, angle, 0] }, place);
		parts.add(ball(0.03, 8), C.metal, { at: [Math.sin(angle) * 0.26, 0.03, Math.cos(angle) * 0.26] }, place);
	}
	parts.add(tube(0.03, 0.03, 0.34, 10), C.metal, { at: [0, 0.23, 0] }, place);
	parts.add(block(0.5, 0.075, 0.48, 0.036), C.chair, { at: [0, 0.425, 0] }, place);
	parts.add(block(0.46, 0.5, 0.06), C.chairBack, { at: [0, 0.78, -0.265], turn: [-0.12, 0, 0] }, place);
	parts.add(new THREE.BoxGeometry(0.06, 0.24, 0.04), C.metal, { at: [0, 0.5, -0.27] }, place);
}

function plant(parts: Parts, x: number, y: number, z: number, scale: number, within?: THREE.Matrix4): void {
	const local = matrixOf({ at: [x, y, z], scale });
	const place = within ? within.clone().multiply(local) : local;
	parts.add(tube(0.2, 0.15, 0.32, 20), C.pot, { at: [0, 0.16, 0] }, place);
	parts.add(tube(0.18, 0.18, 0.02, 20), C.woodDark, { at: [0, 0.315, 0] }, place);
	for (let index = 0; index < 11; index += 1) {
		const length = 0.62 - (index % 3) * 0.1;
		const stem = place.clone().multiply(matrixOf({ at: [0, 0.3, 0], turn: [0, index * 2.4, 0] })).multiply(matrixOf({ turn: [0.25 + (index % 4) * 0.2, 0, 0] }));
		parts.add(ball(0.1, 10), index % 2 ? C.leaf : C.leafDeep, { at: [0, length / 2, 0], scale: [0.85, length / 0.2, 0.26] }, stem);
	}
}

function lounge(parts: Parts): void {
	const sofa = matrixOf({ at: [-6.3, 0, 2.85], turn: [0, Math.PI / 2, 0] });
	parts.add(block(2.76, 0.26, 0.86, 0.08), C.fabricDeep, { at: [0, 0.21, 0] }, sofa);
	parts.add(block(2.76, 0.62, 0.24, 0.1), C.fabric, { at: [0, 0.58, -0.36] }, sofa);
	for (const side of [-1, 1]) parts.add(block(0.22, 0.46, 0.86, 0.09), C.fabric, { at: [side * 1.31, 0.38, 0] }, sofa);
	for (const seat of [-0.8, 0, 0.8]) parts.add(block(0.78, 0.16, 0.66, 0.06), C.fabric, { at: [seat, 0.4, 0.06] }, sofa);
	for (const { at: [x, z] } of POUFS) parts.add(tube(0.25, 0.27, 0.4, 22), C.fabricDeep, { at: [x, 0.2, z] });
	const table = matrixOf({ at: [-4.95, 0, 2.87] });
	parts.add(tube(0.42, 0.42, 0.05, 30), C.wood, { at: [0, 0.36, 0] }, table);
	parts.add(tube(0.05, 0.05, 0.34, 12), C.metal, { at: [0, 0.18, 0] }, table);
	parts.add(tube(0.24, 0.26, 0.03, 24), C.metal, { at: [0, 0.03, 0] }, table);
	parts.add(tube(0.05, 0.042, 0.1, 14), C.white, { at: [0.1, 0.435, -0.13] }, table);
	parts.add(tube(0.018, 0.018, 1.7, 8), C.metal, { at: [-6.45, 0.85, 1.12] });
}

function meetingRoom(parts: Parts): void {
	for (const { at: [x, z], facing } of MEETING_SEATS) chair(parts, x, z, facing);
	parts.add(tube(0.72, 0.72, 0.05, 36), C.wood, { at: [5.32, 0.7, -2.75], scale: [1.3, 1, 0.9] });
	parts.add(tube(0.07, 0.07, 0.68, 14), C.metal, { at: [5.32, 0.34, -2.75] });
	parts.add(tube(0.34, 0.38, 0.04, 24), C.metal, { at: [5.32, 0.03, -2.75] });
	for (const [x, z] of [[3.62, -2.14], [3.62, -0.85], [3.62, -4.88]]) parts.add(new THREE.BoxGeometry(0.06, 2.14, 0.06), C.metal, { at: [x, 1.07, z] });
	for (const y of [0.025, 2.12]) {
		parts.add(new THREE.BoxGeometry(0.06, 0.05, 2.75), C.metal, { at: [3.62, y, -3.52] });
		parts.add(new THREE.BoxGeometry(3.38, 0.05, 0.06), C.metal, { at: [5.31, y, -0.85] });
	}
}

/** Your desk: its monitor shows the session's changes. */
const YOURS = matrixOf({ at: [4.75, 0, 2.7] });
const MONITOR = YOURS.clone().multiply(matrixOf({ at: [-0.42, 0.75, -0.12], turn: [0, 0.22, 0] }));

function yourDesk(parts: Parts): void {
	parts.add(block(2.1, 0.06, 0.9), C.woodDark, { at: [0, 0.72, 0] }, YOURS);
	for (const side of [-1, 1]) parts.add(block(0.4, 0.68, 0.74), C.drawer, { at: [side * 0.8, 0.35, 0] }, YOURS);
	parts.add(block(0.86, 0.52, 0.035, 0.015), C.metal, { at: [0, 0.42, 0] }, MONITOR);
	parts.add(new THREE.BoxGeometry(0.06, 0.2, 0.04), C.metal, { at: [0, 0.1, -0.02] }, MONITOR);
	parts.add(new THREE.BoxGeometry(0.3, 0.02, 0.18), C.metal, { at: [0, 0.01, 0] }, MONITOR);
	parts.add(new THREE.BoxGeometry(0.46, 0.02, 0.16), C.white, { at: [-0.36, 0.765, 0.24], turn: [0, 0.1, 0] }, YOURS);
	parts.add(new THREE.BoxGeometry(0.34, 0.05, 0.26), "#8fb6cf", { at: [0.3, 0.777, 0.14] }, YOURS);
	chair(parts, 4.6, 3.6, Math.PI);
}

const RUGS = [
	{ at: [-0.8, 0], size: [7.2, 3.9], color: "#33415e" },
	{ at: [-5.68, 2.85], size: [2.3, 3.3], color: "#573d63" },
	{ at: [4.75, 2.85], size: [3.5, 3], color: "#27495a" },
	{ at: [5.3, -2.95], size: [3.2, 3.6], color: "#2c3f63" },
] as const;

function plankTexture(): THREE.CanvasTexture {
	const canvas = document.createElement("canvas");
	canvas.width = 1400;
	canvas.height = 980;
	const paint = canvas.getContext("2d");
	if (paint) {
		paint.fillStyle = "#ffffff";
		paint.fillRect(0, 0, 1400, 980);
		let seed = 7;
		const random = () => {
			seed = (seed * 16807) % 2147483647;
			return seed / 2147483647;
		};
		for (let y = 0; y < 980; y += 49) {
			for (let x = -random() * 200; x < 1400; x += 230) {
				const tone = 212 + random() * 38;
				paint.fillStyle = `rgb(${tone},${tone - 2},${tone - 5})`;
				paint.fillRect(x + 1, y + 1, 228, 47);
			}
		}
	}
	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.anisotropy = 8;
	return texture;
}

interface Wall {
	readonly group: THREE.Group;
	/** What hangs on it, gone while it is down. */
	readonly mounted: THREE.Group;
	readonly normal: THREE.Vector3;
	up: number;
}

const LAPTOP_AT = matrixOf({ at: [0, 0.726, -0.05] });
const LID_AT = LAPTOP_AT.clone().multiply(matrixOf({ at: [0, 0.02, 0.155], turn: [0.28, 0, 0] }));

interface Laptop {
	readonly screen: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
	offset: number;
}

export class Room {
	readonly object = new THREE.Group();
	readonly board: Surface;
	readonly plan: Surface;
	readonly monitor: Surface;
	readonly sign: Surface;
	readonly view: Surface;
	readonly pendants = new THREE.Group();
	/** Unseen boxes that take the pointer, nearest first. */
	readonly targets: THREE.Object3D[] = [];
	private readonly walls: Wall[];
	private readonly floor: THREE.MeshStandardMaterial;
	private readonly slab: THREE.MeshStandardMaterial;
	private readonly wall: THREE.MeshStandardMaterial;
	private readonly painted = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, side: THREE.DoubleSide });
	private readonly glow = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide });
	private readonly code = codeTexture();
	private desks: THREE.Mesh | undefined;
	private deskTargets: THREE.Object3D[] = [];
	private readonly laptops = new Map<string, Laptop>();

	constructor(font: string) {
		this.floor = new THREE.MeshStandardMaterial({ map: plankTexture(), roughness: 0.72 });
		this.slab = new THREE.MeshStandardMaterial({ roughness: 0.9 });
		this.wall = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
		this.board = new Surface(1860, 720, font);
		this.plan = new Surface(1240, 700, font);
		this.monitor = new Surface(520, 300, font);
		this.sign = new Surface(1024, 160, font, { transparent: true });
		this.view = new Surface(900, 480, font);

		const floor = new THREE.Mesh(new THREE.PlaneGeometry(ROOM_HALF.x * 2, ROOM_HALF.z * 2).rotateX(-Math.PI / 2), this.floor);
		floor.position.y = 0.001;
		floor.receiveShadow = true;
		const slab = new THREE.Mesh(block(ROOM_HALF.x * 2 + 0.36, 0.3, ROOM_HALF.z * 2 + 0.36, 0.08), this.slab);
		slab.position.y = -0.152;
		this.object.add(floor, slab);

		this.walls = this.buildWalls();
		this.furnish();
		this.object.add(this.pendants);
	}

	private buildWalls(): Wall[] {
		const { x, z } = ROOM_HALF;
		return ([
			{ at: [0, -z - 0.09], length: x * 2 + 0.36, turn: 0 },
			{ at: [-x - 0.09, 0], length: z * 2 + 0.36, turn: Math.PI / 2 },
			{ at: [0, z + 0.09], length: x * 2 + 0.36, turn: Math.PI },
			{ at: [x + 0.09, 0], length: z * 2 + 0.36, turn: -Math.PI / 2 },
		] as const).map(({ at, length, turn }) => {
			const group = new THREE.Group();
			group.position.set(at[0], 0, at[1]);
			group.rotation.y = turn;
			const shape = new Parts()
				.add(new THREE.BoxGeometry(length, WALL, 0.18), "#d2d2d2", { at: [0, WALL / 2, 0] })
				.add(new THREE.BoxGeometry(length, 0.06, 0.2), "#ffffff", { at: [0, WALL + 0.03, 0] })
				.add(new THREE.BoxGeometry(length - 0.36, 0.12, 0.04), "#ffffff", { at: [0, 0.06, 0.1] })
				.build();
			const mesh = new THREE.Mesh(shape, this.wall);
			mesh.castShadow = true;
			mesh.receiveShadow = true;
			const mounted = new THREE.Group();
			group.add(mesh, mounted);
			this.object.add(group);
			return { group, mounted, normal: new THREE.Vector3(Math.sin(turn), 0, Math.cos(turn)), up: 1 };
		});
	}

	private furnish(): void {
		const parts = new Parts();
		for (const { at: [x, z], size: [width, depth], color } of RUGS) parts.add(new THREE.BoxGeometry(width, 0.024, depth), color, { at: [x, 0.013, z] });
		lounge(parts);
		meetingRoom(parts);
		yourDesk(parts);
		for (const [x, z, scale] of [[-6.35, -4.2, 1.35], [6.4, 4.25, 1.35], [3.05, -4.35, 1.05]]) plant(parts, x, 0, z, scale);
		this.add(parts, this.painted, this.object);

		const shine = new Parts().add(tube(0.15, 0.24, 0.28, 24, true), "#ffe3b0", { at: [-6.45, 1.72, 1.12] });
		this.add(shine, this.glow, this.object, false);

		const shades = new Parts();
		const bulbs = new Parts();
		for (const x of [-1.65, 1.65]) {
			shades.add(tube(0.008, 0.008, 0.75, 6), C.metal, { at: [x, 3.02, 0] }).add(tube(0.06, 0.27, 0.2, 24, true), C.lamp, { at: [x, 2.56, 0] });
			bulbs.add(ball(0.075, 12), "#ffe2ae", { at: [x, 2.51, 0] });
		}
		this.add(shades, this.painted, this.pendants, false);
		this.add(bulbs, this.glow, this.pendants, false);

		const glass = new THREE.MeshStandardMaterial({ color: "#9cd8ee", transparent: true, opacity: 0.12, roughness: 0.1, side: THREE.DoubleSide, depthWrite: false });
		const panes = new Parts()
			.add(new THREE.BoxGeometry(0.03, 2.1, 2.75), "#ffffff", { at: [3.62, 1.05, -3.52] })
			.add(new THREE.BoxGeometry(3.38, 2.1, 0.03), "#ffffff", { at: [5.31, 1.05, -0.85] });
		this.object.add(new THREE.Mesh(panes.build(), glass));

		const [north, west] = this.walls;
		const trim = new Parts()
			.add(block(5.05, 2.02, 0.07, 0.04), C.metal, { at: [-0.75, 1.5, 0.14] })
			.add(block(2.62, 1.5, 0.07, 0.04), C.metal, { at: [5.32, 1.52, 0.14] })
			.add(block(1.9, 0.05, 0.26, 0.015), C.wood, { at: [-5.4, 1.45, 0.24] });
		for (const [index, [color, tall]] of ([["#c86f5a", 0.3], ["#e0b45c", 0.26], ["#5f86b8", 0.32], ["#7da383", 0.28], ["#b7a4d6", 0.3]] as const).entries()) {
			trim.add(new THREE.BoxGeometry(0.075, tall, 0.19), color, { at: [-6.1 + index * 0.09, 1.475 + tall / 2, 0.24] });
		}
		plant(trim, -4.85, 1.475, 0.24, 0.42);
		this.add(trim, this.painted, north.mounted);
		const board = this.face(this.board, 4.93, 1.908, north.mounted, [-0.75, 1.5, 0.178]);
		const plan = this.face(this.plan, 2.52, 1.42, north.mounted, [5.32, 1.52, 0.178]);
		this.face(this.sign, 2.3, 0.36, north.mounted, [-5.35, 2.18, 0.11]);

		const frame = new Parts().add(block(3.5, 1.6, 0.08), C.white, { at: [0.1, 1.55, 0.12] });
		for (const x of [-0.46, 0.66]) frame.add(new THREE.BoxGeometry(0.05, 1.42, 0.05), C.white, { at: [x, 1.55, 0.17] });
		this.add(frame, this.painted, west.mounted);
		this.face(this.view, 3.32, 1.42, west.mounted, [0.1, 1.55, 0.163]);

		const monitor = this.face(this.monitor, 0.82, 0.474, this.object, [0, 0, 0]);
		monitor.applyMatrix4(MONITOR.clone().multiply(matrixOf({ at: [0, 0.42, 0.019] })));

		board.userData.pick = { kind: "board" } satisfies RoomPick;
		plan.userData.pick = { kind: "plan" } satisfies RoomPick;
		const yours = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.45, 0.95));
		yours.position.set(4.75, 0.72, 2.7);
		yours.visible = false;
		yours.userData.pick = { kind: "changes" } satisfies RoomPick;
		this.object.add(yours);
		this.targets.push(board, plan, yours);
	}

	private add(parts: Parts, material: THREE.Material, parent: THREE.Object3D, shadows = true): THREE.Mesh {
		const mesh = new THREE.Mesh(parts.build(), material);
		mesh.castShadow = shadows;
		mesh.receiveShadow = shadows;
		parent.add(mesh);
		return mesh;
	}

	private face(surface: Surface, width: number, height: number, parent: THREE.Object3D, at: readonly [number, number, number]): THREE.Mesh {
		const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), surface.material);
		mesh.position.set(...at);
		parent.add(mesh);
		return mesh;
	}

	/** Puts out a desk for everyone who has one, with their laptop and mug on it. */
	setDesks(crewSize: number, owners: ReadonlyArray<{ memberId: string; colors: MemberColors } | undefined>): void {
		this.clearDesks();
		const parts = new Parts();
		for (const [index, { at: [x, z], facing, width, spot }] of desksFor(crewSize).entries()) {
			const place = matrixOf({ at: [x, 0, z], turn: [0, facing, 0] });
			parts.add(block(width, 0.05, 0.855, 0.02), C.wood, { at: [0, 0.7, 0] }, place);
			for (const side of [-1, 1]) parts.add(new THREE.BoxGeometry(0.05, 0.68, 0.62), C.metal, { at: [side * (width / 2 - 0.1), 0.34, 0] }, place);
			parts.add(new THREE.BoxGeometry(width - 0.3, 0.26, 0.02), C.metal, { at: [0, 0.5, 0.3] }, place);
			chair(parts, spot.at[0] - Math.sin(facing) * 0.02, spot.at[1] - Math.cos(facing) * 0.02, facing);
			const owner = owners[index];
			if (!owner) continue;
			parts.add(block(0.46, 0.022, 0.32, 0.01), C.white, {}, place.clone().multiply(LAPTOP_AT));
			parts.add(new THREE.BoxGeometry(0.4, 0.004, 0.15), C.metal, { at: [0, 0.013, -0.03] }, place.clone().multiply(LAPTOP_AT));
			const lid = place.clone().multiply(LID_AT);
			parts.add(block(0.46, 0.3, 0.018, 0.009), C.white, { at: [0, 0.15, 0] }, lid);
			parts.add(new THREE.CircleGeometry(0.03, 16), "#9fb4c2", { at: [0, 0.15, 0.0105] }, lid);
			parts.add(tube(0.045, 0.04, 0.1, 14), owner.colors.shirt, { at: [-width * 0.33, 0.776, -0.06] }, place);
			parts.add(new THREE.BoxGeometry(0.2, 0.012, 0.27), C.white, { at: [width * 0.31, 0.732, -0.02], turn: [0, 0.2, 0] }, place);

			const map = this.code.clone();
			map.repeat.set(1, 0.33);
			const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.43, 0.27), new THREE.MeshBasicMaterial({ map, toneMapped: false }));
			screen.applyMatrix4(lid.clone().multiply(matrixOf({ at: [0, 0.15, -0.0105], turn: [0, Math.PI, 0] })));
			this.object.add(screen);
			this.laptops.set(owner.memberId, { screen, offset: index * 0.17 });

			const target = new THREE.Mesh(new THREE.BoxGeometry(width, 1, 0.8));
			target.applyMatrix4(place.clone().multiply(matrixOf({ at: [0, 0.5, 0] })));
			target.visible = false;
			target.userData.pick = { kind: "member", memberId: owner.memberId } satisfies RoomPick;
			this.object.add(target);
			this.deskTargets.push(target);
		}
		this.desks = this.add(parts, this.painted, this.object);
		this.targets.push(...this.deskTargets);
	}

	private clearDesks(): void {
		this.desks?.removeFromParent();
		this.desks?.geometry.dispose();
		for (const { screen } of this.laptops.values()) {
			screen.removeFromParent();
			screen.geometry.dispose();
			screen.material.map?.dispose();
			screen.material.dispose();
		}
		this.laptops.clear();
		for (const target of this.deskTargets) {
			target.removeFromParent();
			if (target instanceof THREE.Mesh) target.geometry.dispose();
			this.targets.splice(this.targets.indexOf(target), 1);
		}
		this.deskTargets = [];
	}

	/** Scrolls the code on the laptops of those typing, and dims the rest. */
	updateLaptops(seconds: number, busy: ReadonlySet<string>): void {
		for (const [memberId, laptop] of this.laptops) {
			const working = busy.has(memberId);
			if (working) laptop.offset = (laptop.offset - seconds * 0.12 + 1) % 1;
			laptop.screen.material.color.setScalar(working ? 1 : 0.2);
			if (laptop.screen.material.map) laptop.screen.material.map.offset.y = laptop.offset;
		}
	}

	/** Lowers the walls between the camera and the room; true while any is still moving. */
	updateWalls(camera: THREE.Vector3, seconds: number, still: boolean): boolean {
		let moving = false;
		for (const wall of this.walls) {
			const inside = wall.normal.x * (camera.x - wall.group.position.x) + wall.normal.z * (camera.z - wall.group.position.z) > -0.4;
			const goal = inside ? 1 : 0.035;
			const gap = goal - wall.up;
			if (Math.abs(gap) < 0.002) wall.up = goal;
			else {
				wall.up += gap * (still ? 1 : 1 - Math.exp(-seconds * 9));
				moving = true;
			}
			wall.group.scale.y = wall.up;
			wall.mounted.visible = wall.up > 0.5;
		}
		return moving;
	}

	setTheme(light: boolean): void {
		this.floor.color.set(light ? "#e2cfb2" : "#5a5f78");
		this.wall.color.set(light ? "#ffffff" : "#6e7492");
		this.slab.color.set(light ? "#b7c2ca" : "#232a3e");
	}

	dispose(): void {
		this.clearDesks();
		this.code.dispose();
		this.painted.dispose();
		this.glow.dispose();
	}
}
