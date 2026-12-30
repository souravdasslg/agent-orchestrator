// Fork addition (Crew). Someone in the office: they sit, walk around the
// furniture, look at who is near and wear their mood on their visor. What they
// do is decided in crew.ts.
import * as THREE from "three";
import clipFacts from "../../../assets/office/clips.json";
import type { OfficePaths } from "../../../lib/studio/office-paths";
import type { OfficePlace } from "../../../lib/studio/office-plan";
import type { RoomPoint } from "../../../lib/studio/room-plan";
import { shortestTurn } from "../room3d/orbit-view";
import { Face } from "./face";
import type { OfficeFiles } from "./files";
import { CarriedLight, carriedMaterial, type Dials, type LightGrid } from "./light";

export type ClipName = keyof typeof clipFacts;
export type Clips = ReadonlyMap<ClipName, THREE.AnimationClip>;

/** What everyone who moves needs to know about the office. */
export interface Office {
	dials: Dials;
	grid: LightGrid;
	paths: OfficePaths;
	people: Set<OfficePerson>;
	camera: THREE.Vector3;
	/** No walking and no idling: people are where they should be. */
	still: boolean;
}

const { clamp } = THREE.MathUtils;
const UP = new THREE.Vector3(0, 1, 0);
const ALONG_ARM = new THREE.Vector3(0, 0, 1);
/** The hips are this much above the seat. */
const HIPS_OVER_SEAT = 0.115;
const ROOM_FOR_OTHERS = 0.85;
/** Beyond this, in metres, nobody sees a head turn or fingers type. */
const DETAIL = 18;

/** The recorded movements, kept on the spot: people are moved by their walk, not by the recording. */
export async function loadClips(files: OfficeFiles): Promise<Clips> {
	const { animations } = await files.model("people/clips");
	const clips = new Map<ClipName, THREE.AnimationClip>();
	for (const clip of animations) {
		const name = clip.name as ClipName;
		if (!(name in clipFacts)) continue;
		const root = clip.tracks.find((track) => track.name === "rig.position");
		if (root) {
			const { values, times } = root;
			const last = times.length - 1;
			const travels = clipFacts[name].speed > 0;
			const [startX, startZ] = [values[0], values[2]];
			const [goneX, goneZ] = [values[last * 3] - startX, values[last * 3 + 2] - startZ];
			for (let frame = 0; frame <= last; frame += 1) {
				const share = travels ? times[frame] / (times[last] || 1) : 0;
				values[frame * 3] -= startX + goneX * share;
				values[frame * 3 + 2] -= startZ + goneZ * share;
			}
		}
		clips.set(name, clip);
	}
	return clips;
}

/** The soft dark patch under someone's feet. One picture for everyone. */
export function makeFootShadow(): THREE.CanvasTexture {
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = 64;
	const paint = canvas.getContext("2d");
	if (paint) {
		const dark = paint.createRadialGradient(32, 32, 2, 32, 32, 31);
		dark.addColorStop(0, "rgba(0,0,0,.62)");
		dark.addColorStop(0.45, "rgba(0,0,0,.28)");
		dark.addColorStop(1, "rgba(0,0,0,0)");
		paint.fillStyle = dark;
		paint.fillRect(0, 0, 64, 64);
	}
	return new THREE.CanvasTexture(canvas);
}

export function footShadow(picture: THREE.Texture, size = 0.9): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
	const shadow = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: picture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
	shadow.renderOrder = 1;
	shadow.position.y = 0.014;
	return shadow;
}

export interface Manner {
	/** Which set of recorded movements suits them. */
	light: boolean;
	gait: ClipName;
}

interface Walk {
	path: RoomPoint[];
	speed: number;
	running: boolean;
	arrived: () => void;
}

const scratch = { a: new THREE.Vector3(), b: new THREE.Vector3(), turn: new THREE.Quaternion(), pose: new THREE.Quaternion(), step: new THREE.Quaternion() };

export class OfficePerson {
	readonly root = new THREE.Group();
	readonly face = new Face();
	readonly light = new CarriedLight();
	facing = 0;
	speed = 0;
	/** Someone they look at. */
	attention: OfficePerson | undefined;
	typing = false;
	private readonly shadow: ReturnType<typeof footShadow>;
	private readonly mixer: THREE.AnimationMixer;
	private readonly actions = new Map<ClipName, THREE.AnimationAction>();
	private readonly bones: Partial<Record<"head" | "neck" | "leftArm" | "rightArm" | "rightHand", THREE.Object3D>>;
	private playing: { name: ClipName; action: THREE.AnimationAction } | undefined;
	private resting: ClipName;
	private walk: Walk | undefined;
	private turnTo: number | undefined;
	private seat: OfficePlace | undefined;
	private held: THREE.Object3D | undefined;
	private lift = 0;
	private speakingLeft = 0;
	private look = { weight: 0, across: 0, up: 0 };

	constructor(private readonly model: THREE.Object3D, private readonly clips: Clips, private readonly manner: Manner, shadowPicture: THREE.Texture, private readonly office: Office) {
		this.shadow = footShadow(shadowPicture);
		this.root.add(model, this.shadow);
		model.traverse((part) => {
			if (!(part instanceof THREE.Mesh)) return;
			const { name } = part.material as THREE.Material;
			part.material = name === "visor"
				? carriedMaterial(new THREE.MeshPhysicalMaterial({ color: "#05070a", roughness: 0.14, clearcoat: 1, clearcoatRoughness: 0.04, emissive: "#ffffff", emissiveMap: this.face.texture, emissiveIntensity: 1.9 }), this.light)
				: carriedMaterial(new THREE.MeshStandardMaterial({ vertexColors: true }), this.light, { cloth: true });
			part.frustumCulled = false;
			part.castShadow = part.receiveShadow = true;
		});
		const bone = (name: string) => model.getObjectByName(`Bip01_${name}`);
		this.bones = { head: bone("Head"), neck: bone("Neck"), leftArm: bone("L_Forearm"), rightArm: bone("R_Forearm"), rightHand: bone("R_Hand") };
		this.mixer = new THREE.AnimationMixer(model);
		this.mixer.addEventListener("finished", ({ action }) => {
			if (action === this.playing?.action) this.play(this.resting, { fade: 0.4 });
		});
		this.resting = this.idle;
		this.play(this.idle);
		office.people.add(this);
	}

	get at(): THREE.Vector3 {
		return this.root.position;
	}

	get walking(): boolean {
		return this.walk !== undefined;
	}

	get seated(): boolean {
		return this.seat !== undefined;
	}

	get clip(): ClipName | undefined {
		return this.playing?.name;
	}

	get idle(): ClipName {
		return this.manner.light ? "f_idle_neutral_01" : "m_idle_neutral_01";
	}

	get sittingAtTable(): ClipName {
		return this.manner.light ? "f_sit_table_idle_neutral_01" : "m_sit_table_idle_neutral_01";
	}

	get sitting(): ClipName {
		return this.manner.light ? "f_sit_chair_idle_relaxed_01" : "m_sit_chair_idle_neutral_01";
	}

	get relaxing(): ClipName {
		return this.manner.light ? "f_sit_chair_idle_relaxed_01" : "m_sit_chair_idle_relaxed_01";
	}

	/** The colour of their clothes; without one they keep what they were made in. */
	wear(color: THREE.ColorRepresentation): void {
		const { r, g, b } = new THREE.Color(color);
		this.light.uniforms.clothes.value.set(r, g, b);
	}

	play(name: ClipName, { fade = 0.28, speed = 1 } = {}): void {
		const clip = this.clips.get(name);
		if (!clip) return;
		let action = this.actions.get(name);
		if (!action) {
			action = this.mixer.clipAction(clip);
			this.actions.set(name, action);
		}
		action.timeScale = speed;
		const before = this.playing?.action;
		if (before === action) return;
		const { once } = clipFacts[name];
		action.reset();
		action.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Number.POSITIVE_INFINITY);
		action.clampWhenFinished = true;
		action.setEffectiveWeight(1);
		// Nobody breathes in step with anyone else.
		if (!once) action.time = Math.random() * clip.duration;
		action.play();
		if (this.office.still) before?.stop();
		else before?.crossFadeTo(action, fade, false);
		this.playing = { name, action };
		if (!once && !this.walk) this.resting = name;
	}

	/** Puts something in their right hand, or takes it away. */
	hold(thing: THREE.Object3D | undefined): void {
		this.held?.removeFromParent();
		this.held = thing;
		const { rightHand } = this.bones;
		if (!thing || !rightHand) return;
		rightHand.add(thing);
		rightHand.updateWorldMatrix(true, false);
		const size = rightHand.getWorldScale(scratch.a).x || 1;
		thing.scale.setScalar(1 / size);
		thing.position.set(0.085 / size, -0.045 / size, 0);
	}

	/** Moves a mouth for as long as reading the words takes. */
	speak(seconds: number): void {
		this.speakingLeft = seconds;
	}

	/** Puts them somewhere at once. */
	place({ at, facing }: Pick<OfficePlace, "at" | "facing">): void {
		this.halt();
		this.root.position.set(at[0], 0, at[1]);
		this.facing = facing;
		this.turnTo = undefined;
	}

	sit(place: OfficePlace, clip: ClipName): void {
		this.place(place);
		this.seat = place;
		this.lift = (place.seat ?? 0) - clipFacts[clip].hip + HIPS_OVER_SEAT;
		this.play(clip, { fade: 0.45 });
	}

	stand(): void {
		this.seat = undefined;
		this.lift = 0;
	}

	turn(facing: number): void {
		this.turnTo = facing;
	}

	faceTo(point: { x: number; z: number }): void {
		this.turn(Math.atan2(point.x - this.at.x, point.z - this.at.z));
	}

	halt(): void {
		this.walk = undefined;
		this.speed = 0;
	}

	/** Walks somewhere, then calls `arrived`. Another walk or `halt` before that and it is never called. */
	go(to: RoomPoint, arrived: () => void, { running = false } = {}): void {
		const path = this.office.still ? undefined : this.office.paths.route([this.at.x, this.at.z], to);
		this.stand();
		if (!path) {
			this.place({ at: to, facing: this.facing });
			arrived();
			return;
		}
		this.walk = { path, running, arrived, speed: running ? 3.1 : clipFacts[this.manner.gait].speed * 1.08 };
	}

	private step(seconds: number): void {
		const { walk } = this;
		if (!walk) return;
		const { x, z } = this.at;
		const away = ([toX, toZ]: RoomPoint) => Math.hypot(toX - x, toZ - z);
		while (walk.path.length > 0 && away(walk.path[0]) < (walk.path.length > 1 ? 0.22 : 0.06)) walk.path.shift();
		const [next] = walk.path;
		if (!next) {
			this.halt();
			this.play(this.idle, { fade: 0.3 });
			walk.arrived();
			return;
		}
		const left = away(next);
		const [toX, toZ] = [(next[0] - x) / left, (next[1] - z) / left];
		let [wayX, wayZ] = [toX, toZ];
		for (const other of this.office.people) {
			if (other === this || other.seated) continue;
			const [dx, dz] = [x - other.at.x, z - other.at.z];
			const apart = Math.hypot(dx, dz);
			if (apart >= ROOM_FOR_OTHERS || apart < 0.01) continue;
			// Away from them, and past them on the same side everyone passes on.
			const push = (ROOM_FOR_OTHERS - apart) * 1.1;
			wayX += ((dx - dz * 0.6) / apart) * push;
			wayZ += ((dz + dx * 0.6) / apart) * push;
		}
		const turn = shortestTurn(Math.atan2(wayX, wayZ) - this.facing);
		this.facing += turn * Math.min(1, seconds * 7);
		const slowed = Math.max(0.25, Math.cos(Math.min(1.4, Math.abs(turn)))) * (walk.path.length === 1 ? Math.min(1, 0.35 + left) : 1);
		this.speed += (walk.speed * slowed - this.speed) * Math.min(1, seconds * 6);
		const step = Math.min(left, this.speed * seconds);
		this.at.x += (Math.sin(this.facing) * 0.75 + toX * 0.25) * step;
		this.at.z += (Math.cos(this.facing) * 0.75 + toZ * 0.25) * step;
		this.stride(this.speed, walk.running);
	}

	/** Moves the legs at the speed they really go. */
	stride(speed: number, running: boolean): void {
		const clip: ClipName = running ? (this.manner.light ? "f_run_neutral" : "m_run_neutral") : this.manner.gait;
		this.play(clip, { speed: Math.max(0.5, speed / clipFacts[clip].speed), fade: 0.2 });
	}

	update(seconds: number, now: number): void {
		this.step(seconds);
		if (!this.walk && this.turnTo !== undefined) {
			const turn = shortestTurn(this.turnTo - this.facing);
			this.facing += this.office.still ? turn : turn * Math.min(1, seconds * 6);
			if (Math.abs(turn) < 0.02) this.turnTo = undefined;
		}
		this.root.rotation.y = this.facing;
		this.model.position.y += (this.lift - this.model.position.y) * (this.office.still ? 1 : Math.min(1, seconds * 7));
		// Your own steps are yours to make, however still the rest is.
		this.mixer.update(this.office.still && this.speed === 0 ? 0 : seconds);
		this.speakingLeft = Math.max(0, this.speakingLeft - seconds);
		this.face.speaking = this.speakingLeft > 0 ? Math.max(0, 0.5 + 0.5 * Math.sin(now * 17 + this.root.id) * Math.sin(now * 7.3) + 0.18 * Math.sin(now * 31)) : 0;
		if (!this.office.still && this.at.distanceTo(this.office.camera) < DETAIL) this.moveHead(seconds, now);
		this.face.update(seconds);
		this.light.update(this.office.dials, this.office.grid, this.at.x, this.at.z, this.office.still ? 1 : seconds);
		this.shadow.material.opacity = this.seat ? 0.55 : 0.95;
	}

	/** Fingers on the keys, and a head that turns to whoever has their attention. */
	private moveHead(seconds: number, now: number): void {
		const { head, neck, leftArm, rightArm } = this.bones;
		if (this.typing && !this.walk) {
			for (const [arm, phase] of [[leftArm, 0], [rightArm, 2.1]] as const) {
				const busy = Math.sin(now * 0.9 + phase) > -0.5 ? 0.05 : 0.005;
				arm?.quaternion.multiply(scratch.step.setFromAxisAngle(ALONG_ARM, Math.sin(now * 13 + phase + Math.sin(now * 3.1)) * busy));
			}
		}
		if (!head) return;
		let [across, up, seen] = [0, 0, 0];
		if (this.attention) {
			const eyes = this.attention.eyes(scratch.a).sub(head.getWorldPosition(scratch.b));
			across = shortestTurn(Math.atan2(eyes.x, eyes.z) - this.facing);
			up = Math.atan2(eyes.y, Math.hypot(eyes.x, eyes.z));
			seen = Math.abs(across) < 1.9 ? 1 : 0;
		}
		const { look } = this;
		const soon = Math.min(1, seconds * 6);
		look.weight += (seen - look.weight) * Math.min(1, seconds * 4);
		look.across += (clamp(across, -1.05, 1.05) * seen - look.across) * soon;
		look.up += (clamp(up, -0.5, 0.45) * seen - look.up) * soon;
		this.face.gaze = [look.weight * clamp(across - look.across, -1, 1), look.weight * clamp(up - look.up, -1, 1)];
		if (look.weight < 0.02 && Math.abs(look.across) < 0.01) return;
		this.root.updateMatrixWorld(true);
		const sideways = scratch.a.set(Math.cos(this.facing), 0, -Math.sin(this.facing));
		for (const [bone, share] of [[neck, 0.4], [head, 0.6]] as const) {
			if (!bone?.parent) continue;
			const parent = bone.parent.getWorldQuaternion(scratch.turn);
			const pose = scratch.pose.copy(parent).multiply(bone.quaternion);
			pose.premultiply(scratch.step.setFromAxisAngle(UP, look.across * share)).premultiply(scratch.step.setFromAxisAngle(sideways, -look.up * share));
			bone.quaternion.copy(parent.invert().multiply(pose));
			bone.updateMatrixWorld(true);
		}
	}

	private eyes(into: THREE.Vector3): THREE.Vector3 {
		return into.copy(this.at).setY(1.62 + this.model.position.y);
	}

	/** Just over their hat, where a name tag stands. */
	headTop(into: THREE.Vector3): THREE.Vector3 {
		return into.copy(this.at).setY(this.seat ? 1.62 + this.lift : 2.08);
	}

	/** Whether their body is drawn; the light stays with them. */
	set visible(on: boolean) {
		this.model.visible = on;
	}

	/** Lets you look through them while they stand in the way. */
	setSolid(goal: number, seconds: number): void {
		const { solid } = this.light.uniforms;
		solid.value += (goal - solid.value) * Math.min(1, seconds * 9);
	}

	dispose(): void {
		this.office.people.delete(this);
		this.mixer.stopAllAction();
		this.root.removeFromParent();
		this.shadow.geometry.dispose();
		this.shadow.material.dispose();
		this.face.dispose();
		this.model.traverse((part) => {
			if (!(part instanceof THREE.SkinnedMesh)) return;
			(part.material as THREE.Material).dispose();
			part.skeleton.dispose();
		});
	}
}
