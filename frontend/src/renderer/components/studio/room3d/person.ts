// Fork addition (Crew). A crew member as a small 3D figure: one mesh over a
// few joints. Poses are targets the joints ease toward, with typing, waving,
// walking, breathing and blinking on top while the room is moving.
import * as THREE from "three";
import { type Hat, parseCrewLook } from "../../../lib/crew/crew-looks";
import { memberColors, type MemberColors } from "../../../lib/studio/room-colors";
import type { RoomPose } from "../../../lib/studio/room-model";
import { approach, ball, block, dome, matrixOf, Parts, pill, type Placement, ring, tube } from "./parts";

const INK = "#1d1a22";
const SHOE = "#e9e5df";
const WHITE = "#ffffff";
const FULL = Math.PI * 2;

const JOINTS = ["root", "hips", "chest", "head", "eyes", "browLeft", "browRight", "armLeft", "elbowLeft", "armRight", "elbowRight", "legLeft", "kneeLeft", "legRight", "kneeRight"] as const;
type Joint = (typeof JOINTS)[number];

const REST: Record<Joint, { parent?: Joint; at: readonly [number, number, number] }> = {
	root: { at: [0, 0, 0] },
	hips: { parent: "root", at: [0, 0.475, 0] },
	chest: { parent: "hips", at: [0, 0, 0] },
	head: { parent: "chest", at: [0, 0.655, 0] },
	eyes: { parent: "head", at: [0, 0, 0.214] },
	browLeft: { parent: "head", at: [-0.084, 0.066, 0.219] },
	browRight: { parent: "head", at: [0.084, 0.066, 0.219] },
	armLeft: { parent: "chest", at: [-0.178, 0.365, 0] },
	elbowLeft: { parent: "armLeft", at: [0, -0.165, 0] },
	armRight: { parent: "chest", at: [0.178, 0.365, 0] },
	elbowRight: { parent: "armRight", at: [0, -0.165, 0] },
	legLeft: { parent: "hips", at: [-0.092, 0.02, 0] },
	kneeLeft: { parent: "legLeft", at: [0, -0.168, 0] },
	legRight: { parent: "hips", at: [0.092, 0.02, 0] },
	kneeRight: { parent: "legRight", at: [0, -0.168, 0] },
};

type Add = (joint: Joint, geometry: THREE.BufferGeometry, color: string, placement?: Placement) => void;

function torso(): THREE.BufferGeometry {
	const outline = new THREE.SplineCurve([[0.001, 0], [0.13, 0], [0.185, 0.03], [0.205, 0.1], [0.205, 0.19], [0.19, 0.29], [0.165, 0.375], [0.12, 0.43], [0.07, 0.452], [0.001, 0.455]].map(([x, y]) => new THREE.Vector2(x, y)));
	return new THREE.LatheGeometry(outline.getPoints(20).map(({ x, y }) => new THREE.Vector2(Math.max(0.0005, x), y)), 22);
}

function addHat(hat: Hat, { shirt, deep, hair }: MemberColors, add: Add): void {
	const put = (geometry: THREE.BufferGeometry, color: string, placement?: Placement) => add("head", geometry, color, placement);
	if (hat !== "hood") put(dome(0.247, Math.PI * 0.53), hair, { at: [0, 0.012, -0.018], turn: [-0.3, 0, 0] });
	switch (hat) {
		case "cap":
			put(dome(0.258, Math.PI * 0.42), shirt, { at: [0, 0.045, 0] });
			put(ring(0.25, 0.018), deep, { at: [0, 0.105, 0], turn: [Math.PI / 2, 0, 0] });
			put(new THREE.CylinderGeometry(0.185, 0.185, 0.02, 22, 1, false, -Math.PI / 2, Math.PI), deep, { at: [0, 0.1, 0.175], turn: [0.16, 0, 0], scale: [1, 1, 0.92] });
			put(ball(0.02, 8), deep, { at: [0, 0.3, 0] });
			break;
		case "bun":
			put(ball(0.085), hair, { at: [0, 0.275, -0.07] });
			for (const x of [-0.084, 0.084]) put(ring(0.058, 0.009), "#2b2630", { at: [x, 0, 0.226], turn: [0, x * 2.2, 0] });
			put(new THREE.BoxGeometry(0.05, 0.01, 0.01), "#2b2630", { at: [0, 0.004, 0.238] });
			put(tube(0.011, 0.011, 0.2, 8), "#f2c14e", { at: [0.235, 0.07, 0.03], turn: [1.05, 0, 0.12] });
			break;
		case "goggles":
			put(ring(0.248, 0.02), INK, { at: [0, 0.105, -0.004], turn: [Math.PI / 2 - 0.12, 0, 0] });
			for (const x of [-0.082, 0.082]) {
				put(tube(0.066, 0.07, 0.05), "#3a3540", { at: [x, 0.13, 0.215], turn: [Math.PI / 2 - 0.25, 0, 0] });
				put(tube(0.052, 0.052, 0.056), "#a9e9fb", { at: [x, 0.131, 0.217], turn: [Math.PI / 2 - 0.25, 0, 0] });
			}
			break;
		case "wizard":
			put(new THREE.ConeGeometry(0.225, 0.46, 24), shirt, { at: [0, 0.345, -0.02], turn: [-0.16, 0, 0] });
			put(tube(0.33, 0.345, 0.025, 28), shirt, { at: [0, 0.128, 0] });
			put(tube(0.213, 0.224, 0.05, 24), deep, { at: [0, 0.163, 0] });
			put(ball(0.026, 10), "#ffe27a", { at: [0.02, 0.34, 0.12] });
			break;
		case "hood": {
			const hood = matrixOf({ at: [0, 0.012, -0.03], turn: [-1.3, 0, 0] });
			put(new THREE.SphereGeometry(0.284, 28, 18, 0, FULL, 0, Math.PI * 0.69).applyMatrix4(hood), shirt);
			put(ring(0.236, 0.034).rotateX(Math.PI / 2).translate(0, -0.16, 0).applyMatrix4(hood), shirt);
			put(dome(0.247, Math.PI * 0.36), hair, { at: [0, 0.022, 0], turn: [0.16, 0, 0] });
			break;
		}
		case "beret":
			put(ball(0.285, 24), shirt, { at: [-0.045, 0.2, -0.01], turn: [0, 0, 0.2], scale: [1, 0.3, 0.98] });
			put(ball(0.026, 8), deep, { at: [-0.065, 0.295, -0.01] });
			break;
	}
}

function addBody(colors: MemberColors, add: Add): void {
	const { shirt, deep, hair, skin } = colors;
	add("chest", torso(), shirt, { scale: [1, 1, 0.84] });
	add("chest", ring(0.083, 0.027), deep, { at: [0, 0.432, 0.004], turn: [Math.PI / 2, 0, 0] });
	add("chest", block(0.15, 0.085, 0.02, 0.01), deep, { at: [0, 0.12, 0.168], turn: [-0.03, 0, 0] });

	add("head", ball(0.24, 26), skin, { scale: [1, 0.97, 0.97] });
	add("head", ball(0.024, 10), skin, { at: [0, -0.035, 0.238] });
	add("head", ring(0.04, 0.0068, Math.PI * 0.72), INK, { at: [0, -0.068, 0.222], turn: [0.22, 0, Math.PI * 1.14] });
	const blush = `#${new THREE.Color(skin).lerp(new THREE.Color("#ff7d7d"), 0.16).getHexString()}`;
	for (const x of [-1, 1]) {
		add("head", ball(0.047, 10), skin, { at: [x * 0.238, -0.02, -0.005], scale: [0.6, 1, 0.8] });
		add("head", new THREE.CircleGeometry(0.03, 14), blush, { at: [x * 0.137, -0.062, 0.1985], turn: [0, x * 0.62, 0] });
		add("eyes", ball(0.03, 12), INK, { at: [x * 0.084, 0, 0], scale: [0.92, 1.2, 0.5] });
		add("eyes", ball(0.0095, 6), WHITE, { at: [x * 0.084 + 0.009, 0.014, 0.014] });
		add(x < 0 ? "browLeft" : "browRight", pill(0.0085, 0.044), hair, { turn: [0, 0, Math.PI / 2] });

		const [arm, elbow, leg, knee] = x < 0 ? (["armLeft", "elbowLeft", "legLeft", "kneeLeft"] as const) : (["armRight", "elbowRight", "legRight", "kneeRight"] as const);
		add(arm, pill(0.058, 0.13), shirt, { at: [0, -0.082, 0] });
		add(elbow, pill(0.05, 0.11), shirt, { at: [0, -0.065, 0] });
		add(elbow, tube(0.053, 0.053, 0.03, 14), deep, { at: [0, -0.117, 0] });
		add(elbow, ball(0.056, 12), skin, { at: [0, -0.16, 0] });
		add(leg, pill(0.08, 0.12), deep, { at: [0, -0.084, 0] });
		add(knee, pill(0.066, 0.13), deep, { at: [0, -0.078, 0] });
		add(knee, block(0.125, 0.08, 0.2, 0.036), SHOE, { at: [0, -0.191, 0.035] });
	}
}

interface Stance {
	hip: number;
	leg: number;
	knee: number;
	/** Left and right shoulder, elbow and how far each arm is held out. */
	shoulder: readonly [number, number];
	elbow: readonly [number, number];
	out: readonly [number, number];
	lean: number;
	nod: number;
}

const SEATED = { hip: 0.47, leg: -1.5, knee: 1.42 } as const;
const STANDING = { hip: 0.475, leg: 0, knee: 0 } as const;

/** A stance as the row of numbers the joints ease toward. */
const stance = ({ hip, leg, knee, shoulder, elbow, out, lean, nod }: Stance): readonly number[] => [hip, leg, knee, ...shoulder, ...elbow, ...out, lean, nod];

const STANCES: Record<RoomPose | "walk" | "askSeated", readonly number[]> = {
	type: stance({ ...SEATED, shoulder: [-0.62, -0.62], elbow: [-1.02, -1.02], out: [0.05, 0.05], lean: 0.1, nod: 0.14 }),
	read: stance({ ...SEATED, shoulder: [-0.5, -0.9], elbow: [-1.1, -1.95], out: [0.05, -0.28], lean: 0.06, nod: 0.04 }),
	sit: stance({ ...SEATED, shoulder: [-0.4, -0.4], elbow: [-0.95, -0.95], out: [0.1, 0.1], lean: 0, nod: 0.02 }),
	rest: stance({ hip: 0.47, leg: -1.42, knee: 1.25, shoulder: [-0.26, -0.26], elbow: [-0.75, -0.75], out: [0.16, 0.16], lean: -0.14, nod: 0.1 }),
	stand: stance({ ...STANDING, shoulder: [0.03, 0.03], elbow: [-0.2, -0.2], out: [0.13, 0.13], lean: 0, nod: 0 }),
	ask: stance({ ...STANDING, shoulder: [0.03, -2.72], elbow: [-0.2, -0.28], out: [0.13, 0.2], lean: 0, nod: -0.1 }),
	askSeated: stance({ ...SEATED, shoulder: [-0.4, -2.72], elbow: [-0.95, -0.28], out: [0.1, 0.2], lean: 0, nod: -0.1 }),
	present: stance({ ...STANDING, shoulder: [0.03, -1.25], elbow: [-0.2, -0.3], out: [0.13, 0.75], lean: 0, nod: -0.02 }),
	walk: stance({ ...STANDING, shoulder: [0, 0], elbow: [-0.55, -0.55], out: [0.1, 0.1], lean: 0.07, nod: 0 }),
};

/** Close enough to a pose to stop drawing for it. */
const SETTLED = 0.002;

const HAT_HEIGHT: Record<Hat, number> = { wizard: 0.68, bun: 0.46, cap: 0.42, goggles: 0.42, hood: 0.42, beret: 0.42 };

export class Person {
	readonly root: THREE.Bone;
	readonly look: string;
	private readonly mesh: THREE.SkinnedMesh;
	private readonly bones: Record<Joint, THREE.Bone>;
	private readonly headroom: number;
	private pose: keyof typeof STANCES = "sit";
	private current: number[] | undefined;
	private headTurn = 0;
	/** Keeps two people from moving in step. */
	private readonly phase: number;

	constructor(look: string, phase: number, material: THREE.Material) {
		this.look = look;
		this.phase = phase;
		const { hat } = parseCrewLook(look);
		this.headroom = HAT_HEIGHT[hat];
		const bones = {} as Record<Joint, THREE.Bone>;
		for (const joint of JOINTS) {
			const bone = new THREE.Bone();
			const { parent, at } = REST[joint];
			bone.position.set(...at);
			if (parent) bones[parent].add(bone);
			bones[joint] = bone;
		}
		this.bones = bones;
		this.root = bones.root;
		this.root.updateMatrixWorld(true);
		const parts = new Parts();
		const colors = memberColors(look);
		const add: Add = (joint, geometry, color, placement) => parts.add(geometry, color, placement, bones[joint].matrixWorld, JOINTS.indexOf(joint));
		addBody(colors, add);
		addHat(hat, colors, add);
		this.mesh = new THREE.SkinnedMesh(parts.build({ skinned: true }), material);
		this.mesh.castShadow = true;
		this.mesh.receiveShadow = true;
		// The bind pose's bounds don't follow the joints; six figures cost nothing to draw off screen.
		this.mesh.frustumCulled = false;
		this.mesh.add(this.root);
		this.mesh.bind(new THREE.Skeleton(JOINTS.map((joint) => bones[joint])));
	}

	get object(): THREE.Object3D {
		return this.mesh;
	}

	setPose(pose: keyof typeof STANCES): void {
		this.pose = pose;
	}

	/** Takes over where another figure of the same member stood, so changing a look doesn't restart them. */
	follow(other: Person): void {
		this.root.position.copy(other.root.position);
		this.root.rotation.copy(other.root.rotation);
		this.pose = other.pose;
		this.current = other.current;
	}

	headTop(target: THREE.Vector3): THREE.Vector3 {
		this.bones.head.getWorldPosition(target);
		target.y += this.headroom + (this.pose === "ask" || this.pose === "askSeated" ? 0.12 : 0);
		return target;
	}

	/** Moves the joints for this moment; true while the pose itself is still changing. */
	update(seconds: number, now: number, { still, awake, blink }: { still: boolean; awake: boolean; blink: boolean }): boolean {
		const want = STANCES[this.pose];
		this.current ??= [...want];
		const ease = approach(seconds, 9, still);
		let changing = false;
		for (let i = 0; i < want.length; i += 1) {
			const gap = want[i] - this.current[i];
			if (Math.abs(gap) > SETTLED) changing = true;
			this.current[i] += gap * ease;
		}
		const [hip, leg, knee, shoulderLeft, shoulderRight, elbowLeft, elbowRight, outLeft, outRight, lean, nod] = this.current;
		const moving = awake && !still;
		const t = moving ? now + this.phase : 0;
		const { bones, pose } = this;
		const walking = pose === "walk" && !still;
		const step = walking ? Math.sin(t * 9.2) * 0.62 : 0;
		const breath = moving ? Math.sin(t * 2.1) * 0.012 : 0;
		bones.hips.position.y = hip + (walking ? Math.abs(Math.cos(t * 9.2)) * 0.026 : 0);
		bones.chest.rotation.x = lean + breath * 0.6;

		const typing = moving && pose === "type";
		const waving = moving && (pose === "ask" || pose === "askSeated");
		bones.armLeft.rotation.set(shoulderLeft - step + (typing ? Math.sin(t * 13) * 0.05 : 0), 0, -outLeft);
		bones.elbowLeft.rotation.x = elbowLeft + (typing ? Math.sin(t * 17) * 0.06 : 0);
		bones.armRight.rotation.set(shoulderRight + step + (typing ? Math.sin(t * 15.3) * 0.05 : 0), 0, outRight + (waving ? Math.sin(t * 5) * 0.2 : 0));
		bones.elbowRight.rotation.x = elbowRight + (typing ? Math.sin(t * 13.9 + 1) * 0.06 : 0);
		bones.legLeft.rotation.x = leg + step * 0.9;
		bones.kneeLeft.rotation.x = knee + Math.max(0, -step) * 1.1;
		bones.legRight.rotation.x = leg - step * 0.9;
		bones.kneeRight.rotation.x = knee + Math.max(0, step) * 1.1;

		const look = typing || (moving && pose === "read") ? Math.sin(t * 0.7) * 0.12 : 0;
		this.headTurn += (look - this.headTurn) * approach(seconds, 6, still);
		bones.head.rotation.set(nod + (typing ? Math.sin(t * 1.1) * 0.03 : 0), this.headTurn, 0);
		bones.eyes.scale.y = blink ? 0.1 : pose === "rest" ? 0.45 : 1;
		const [lift, tilt] = pose === "ask" || pose === "askSeated" ? [0.016, -0.2] : pose === "type" || pose === "read" ? [-0.006, 0.16] : [0, 0];
		bones.browLeft.position.y = REST.browLeft.at[1] + lift;
		bones.browRight.position.y = REST.browRight.at[1] + lift;
		bones.browLeft.rotation.z = -tilt;
		bones.browRight.rotation.z = tilt;
		return changing;
	}

	dispose(): void {
		this.mesh.removeFromParent();
		this.mesh.geometry.dispose();
		this.mesh.skeleton.dispose();
	}
}
