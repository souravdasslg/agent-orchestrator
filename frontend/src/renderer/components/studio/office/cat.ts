// Fork addition (Crew). The office cat. It strolls from favourite place to
// favourite place, then sits, stands or lies down. Every movement is made from
// waves on a small skeleton.
import * as THREE from "three";
import { CAT_PLACES } from "../../../lib/studio/office-plan";
import type { RoomPoint } from "../../../lib/studio/room-plan";
import { shortestTurn } from "../room3d/orbit-view";
import type { OfficeFiles } from "./files";
import { CarriedLight, carriedMaterial } from "./light";
import { footShadow, makeFootShadow, type Office } from "./person";

type CatPose = "stand" | "sit" | "lie";
const STROLL = 0.62;
const WHERE_FIRST: RoomPoint = [12.6, -2.6];

const scratch = { euler: new THREE.Euler(), turn: new THREE.Quaternion() };

export class Cat {
	readonly object = new THREE.Group();
	private readonly light = new CarriedLight();
	private readonly bones = new Map<string, { bone: THREE.Object3D; rest: THREE.Quaternion }>();
	private readonly shadowPicture = makeFootShadow();
	private path: RoomPoint[] = [];
	private then: CatPose = "sit";
	private pose: CatPose = "sit";
	private stays = 6;
	private facing = 0;
	private toward: number | undefined;
	private speed = 0;
	private stride = 0;
	private ear = 0;
	private blend = { walk: 0, sit: 0, lie: 0 };

	private constructor(private readonly body: THREE.Object3D, private readonly office: Office) {
		body.scale.setScalar(1.12);
		this.object.add(body, footShadow(this.shadowPicture, 0.62));
		body.traverse((part) => {
			if (part instanceof THREE.Bone) this.bones.set(part.name, { bone: part, rest: part.quaternion.clone() });
			if (!(part instanceof THREE.Mesh)) return;
			const own = part.material as THREE.MeshStandardMaterial;
			part.material = carriedMaterial(new THREE.MeshStandardMaterial({ color: own.color, roughness: own.roughness, vertexColors: part.geometry.hasAttribute("color") }), this.light);
			part.frustumCulled = false;
			part.castShadow = part.receiveShadow = true;
		});
		this.object.position.set(WHERE_FIRST[0], 0, WHERE_FIRST[1]);
	}

	static async open(files: OfficeFiles, office: Office): Promise<Cat> {
		return new Cat((await files.model("people/cat")).scene, office);
	}

	get at(): THREE.Vector3 {
		return this.object.position;
	}

	/** Sits down for you and stays a while. */
	enjoy({ x, z }: { x: number; z: number }): void {
		this.path = [];
		this.pose = this.then = "sit";
		this.stays = 10;
		this.toward = Math.atan2(x - this.at.x, z - this.at.z);
	}

	private wander(): void {
		this.toward = undefined;
		const { x, z } = this.at;
		const away = CAT_PLACES.filter(([toX, toZ]) => Math.hypot(toX - x, toZ - z) > 1);
		this.path = this.office.paths.route([x, z], away[Math.floor(Math.random() * away.length)]) ?? [];
		this.then = Math.random() < 0.5 ? "sit" : Math.random() < 0.6 ? "lie" : "stand";
		this.stays = 14 + Math.random() * 30;
	}

	private walk(seconds: number): void {
		const { x, z } = this.at;
		while (this.path.length > 0 && Math.hypot(this.path[0][0] - x, this.path[0][1] - z) < 0.12) this.path.shift();
		const [next] = this.path;
		if (!next) {
			this.pose = this.then;
			return;
		}
		const [dx, dz] = [next[0] - x, next[1] - z];
		const left = Math.hypot(dx, dz);
		const turn = shortestTurn(Math.atan2(dx, dz) - this.facing);
		this.facing += turn * Math.min(1, seconds * 5);
		this.speed += (STROLL * Math.max(0.2, Math.cos(Math.min(1.5, Math.abs(turn)))) - this.speed) * Math.min(1, seconds * 4);
		this.at.x += (dx / left) * this.speed * seconds;
		this.at.z += (dz / left) * this.speed * seconds;
	}

	private bend(name: string, x: number, y = 0, z = 0): void {
		const joint = this.bones.get(name);
		if (joint) joint.bone.quaternion.copy(joint.rest).multiply(scratch.turn.setFromEuler(scratch.euler.set(x, y, z)));
	}

	private leg(front: boolean, side: "L" | "R", phase: number): void {
		const { walk, sit, lie } = this.blend;
		const swing = Math.sin(this.stride + phase) * 0.42 * walk;
		const knee = Math.max(0, Math.cos(this.stride + phase)) * 0.75 * walk;
		if (front) {
			this.bend(`fu${side}`, swing + sit * 0.36 - lie * 1.25);
			this.bend(`fl${side}`, -knee + lie * 2.15 - sit * 0.04);
			this.bend(`fp${side}`, knee * 0.5 - lie * 0.8 - sit * 0.02);
		} else {
			this.bend(`bu${side}`, swing - lie * 1.1);
			this.bend(`bl${side}`, knee * 0.8 + sit * 0.95 + lie * 1.5);
			this.bend(`bp${side}`, -knee * 0.4 - sit * 0.75 - lie * 0.5);
		}
	}

	update(seconds: number, now: number): void {
		const beat = this.office.still ? 0 : now;
		const walking = this.path.length > 0;
		if (walking) this.walk(seconds);
		else {
			this.speed *= 1 - Math.min(1, seconds * 6);
			this.stays -= seconds;
			if (this.toward !== undefined) this.facing += shortestTurn(this.toward - this.facing) * Math.min(1, seconds * 3);
			if (this.stays < 0 && !this.office.still) this.wander();
		}
		const { blend } = this;
		const settle = this.office.still ? 1 : Math.min(1, seconds * 3.2);
		blend.walk += ((walking ? 1 : 0) - blend.walk) * Math.min(1, seconds * 7);
		blend.sit += ((!walking && this.pose === "sit" ? 1 : 0) - blend.sit) * settle;
		blend.lie += ((!walking && this.pose === "lie" ? 1 : 0) - blend.lie) * settle;
		this.stride += this.speed * seconds * 15;
		const { walk, sit, lie } = blend;
		const breath = Math.sin(beat * (lie > 0.5 ? 1.6 : 2.4)) * 0.012;
		const sway = Math.sin(this.stride) * 0.05 * walk;

		this.object.rotation.y = this.facing;
		this.body.position.y = -sit * 0.045 - lie * 0.128 + walk * Math.abs(Math.sin(this.stride)) * 0.006;
		this.bend("hips", -sit * 0.62 + breath, 0, sway);
		this.bend("chest", sit * 0.3 + breath, 0, -sway);
		this.leg(true, "L", 0);
		this.leg(true, "R", Math.PI);
		this.leg(false, "R", 0.5);
		this.leg(false, "L", Math.PI + 0.5);
		const around = Math.sin(beat * 0.43) * Math.sin(beat * 0.91) * (1 - walk);
		this.bend("neck", sit * 0.12 + lie * 0.12, around * 0.25);
		this.bend("head", sit * 0.22 + Math.sin(beat * 0.7) * 0.05, around * 0.45 * (1 - lie * 0.7));
		for (let joint = 1; joint < 6; joint += 1) {
			this.bend(`tail${joint}`, (sit * 0.3 + lie * 0.42) * (joint < 3 ? -1 : 0.2) + Math.sin(beat * 1.5 - joint * 0.7) * 0.05, 0, Math.sin(beat * (walk > 0.5 ? 3.4 : 1.3) - joint * 0.6) * (0.1 + 0.05 * joint) * (1 - lie * 0.5) + lie * 0.28);
		}
		this.ear = Math.max(0, this.ear * 0.86 + (Math.random() < 0.004 ? 1 : 0));
		this.bend("earL", 0, 0, this.ear * 0.5);
		this.bend("earR", 0, 0, -this.ear * 0.3);
		this.light.update(this.office.dials, this.office.grid, this.at.x, this.at.z, this.office.still ? 1 : seconds);
	}

	dispose(): void {
		this.shadowPicture.dispose();
	}
}
