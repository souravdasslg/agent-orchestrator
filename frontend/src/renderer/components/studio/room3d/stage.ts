// Fork addition (Crew). Runs the Studio's 3D room: the camera, people walking
// to where the session puts them, what the pointer is on, and when to draw.
// It draws on every frame only while you move the view or someone walks, at
// half that while someone works, and otherwise just for a blink.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { memberColors } from "../../../lib/studio/room-colors";
import type { RoomModel, RoomPerson } from "../../../lib/studio/room-model";
import { desksFor, isSeated, type RoomPoint, type RoomSpot, ROOM_HALF, walkingRoute } from "../../../lib/studio/room-plan";
import { disposeTree, Parts, tube } from "./parts";
import { Person } from "./person";
import { Room, type RoomPick } from "./room";
import { type BoardOwner, paintBoard, paintMonitor, paintPlan, paintSign, paintWindow, type RoomWords } from "./screens";

export interface RoomView {
	members: ReadonlyArray<{ id: string; name: string; look: string }>;
	model: RoomModel;
	words: RoomWords;
	light: boolean;
	selectedId?: string;
}

export interface StageEvents {
	onPick: (pick: RoomPick) => void;
	onHover: (pick: RoomPick | null, at: { x: number; y: number }) => void;
	/** The user moved the view themselves. */
	onMoved: () => void;
	/** A frame was drawn: whatever stands over the scene can follow it. */
	onDrawn: (stage: RoomStage) => void;
}

interface Walk {
	path: RoomPoint[];
	leg: number;
	along: number;
	wait: number;
}

interface Actor {
	person: Person;
	ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
	target: THREE.Mesh;
	spot?: RoomSpot;
	walk?: Walk;
	facing: number;
	mark: RoomPerson["mark"];
	pose: RoomPerson["pose"];
}

interface Flight {
	from: THREE.Spherical;
	to: THREE.Spherical;
	turn: number;
	targetFrom: THREE.Vector3;
	targetTo: THREE.Vector3;
	started: number;
	lasts: number;
}

type Pace = "now" | "soon" | "rest";

const HOME = { target: new THREE.Vector3(-0.1, 0.35, 0.1), azimuth: 0.56, polar: 0.95 };
const NEAREST = 2.6;
const FARTHEST = 38;
const POLAR = { min: 0.12, max: 1.45 };
const WALKING_SPEED = 2.5;
const SOON_MS = 33;
const RING = { select: "#5ef0ff", ask: "#ffb648" };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const ease = (k: number) => (k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2);
const shortestTurn = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const samePick = (a: RoomPick | null, b: RoomPick | null) => a?.kind === b?.kind && (a?.kind !== "member" || b?.kind !== "member" || a.memberId === b.memberId);

function groundGrid(): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
	const material = new THREE.ShaderMaterial({
		transparent: true,
		depthWrite: false,
		uniforms: { line: { value: new THREE.Color() }, strength: { value: 0 } },
		vertexShader: "varying vec3 place; void main() { vec4 world = modelMatrix * vec4(position, 1.0); place = world.xyz; gl_Position = projectionMatrix * viewMatrix * world; }",
		fragmentShader: `varying vec3 place; uniform vec3 line; uniform float strength;
void main() {
	vec2 cell = abs(fract(place.xz - 0.5) - 0.5) / fwidth(place.xz);
	float ink = 1.0 - min(min(cell.x, cell.y), 1.0);
	gl_FragColor = vec4(line, ink * smoothstep(19.0, 6.0, length(place.xz)) * strength);
	#include <colorspace_fragment>
}`,
	});
	const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), material);
	ground.position.y = -0.31;
	return ground;
}

function pencil(): THREE.BufferGeometry {
	return new Parts()
		.add(tube(0.032, 0.032, 0.26, 6), "#ffd98a", { at: [0, 0.03, 0] })
		.add(new THREE.ConeGeometry(0.032, 0.075, 6), "#3a2a16", { at: [0, -0.137, 0], turn: [Math.PI, 0, 0] })
		.add(tube(0.033, 0.033, 0.045, 10), "#ff7a8e", { at: [0, 0.18, 0] })
		.build();
}

export class RoomStage {
	private readonly renderer: THREE.WebGLRenderer;
	private readonly scene = new THREE.Scene();
	private readonly camera = new THREE.PerspectiveCamera(28, 1, 0.1, 120);
	private readonly controls: OrbitControls;
	private readonly room: Room;
	private readonly ground = groundGrid();
	private readonly sky = new THREE.HemisphereLight();
	private readonly sun = new THREE.DirectionalLight();
	/** Comes from where you look, so a face is never in the dark. */
	private readonly fill = new THREE.DirectionalLight();
	private readonly lamps: THREE.SpotLight[];
	private readonly corner = new THREE.PointLight("#ffbe78", 1, 5.5, 1.7);
	private readonly screenGlow = new THREE.PointLight("#6fdcff", 1, 6, 1.7);
	private readonly skin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.76, side: THREE.DoubleSide });
	private readonly pen: THREE.Mesh;
	private readonly actors = new Map<string, Actor>();
	private readonly ringShape = new THREE.RingGeometry(0.37, 0.44, 40).rotateX(-Math.PI / 2);
	private readonly bodyShape = new THREE.CylinderGeometry(0.3, 0.3, 1.45, 10).translate(0, 0.74, 0);
	private readonly still = window.matchMedia("(prefers-reduced-motion: reduce)");
	private readonly observer: ResizeObserver;
	private readonly raycaster = new THREE.Raycaster();
	private readonly font: string;

	private view: RoomView | undefined;
	private desksShown = "";
	private size = { width: 0, height: 0 };
	private homeDistance = 20;
	private atHome = true;
	private flight: Flight | undefined;
	private followed: string | undefined;
	private hovered: RoomPick | null = null;
	private pressed: { x: number; y: number } | undefined;
	private penFlight: { from: THREE.Vector3; k: number } | undefined;
	private penOwner: string | undefined;
	private frame = 0;
	private timer = 0;
	private last = 0;
	private blink = { at: 2, until: 0, who: 0 };

	constructor(private readonly host: HTMLElement, private readonly events: StageEvents) {
		this.font = getComputedStyle(host).fontFamily || "system-ui, sans-serif";
		this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
		this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
		this.renderer.shadowMap.enabled = true;
		this.renderer.shadowMap.autoUpdate = false;
		this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
		const canvas = this.renderer.domElement;
		canvas.tabIndex = -1;
		canvas.setAttribute("aria-hidden", "true");
		host.append(canvas);

		this.room = new Room(this.font);
		this.lamps = [-1.65, 1.65].map((x) => {
			const lamp = new THREE.SpotLight("#ffd49a", 1, 7, 0.86, 0.75, 1.5);
			lamp.position.set(x, 2.5, 0);
			lamp.target.position.set(x, 0, 0);
			this.scene.add(lamp, lamp.target);
			return lamp;
		});
		this.sun.position.set(-5.5, 11, 6.5);
		this.sun.castShadow = true;
		this.sun.shadow.mapSize.set(2048, 2048);
		this.sun.shadow.radius = 4;
		this.sun.shadow.bias = -0.0004;
		this.sun.shadow.normalBias = 0.022;
		Object.assign(this.sun.shadow.camera, { left: -10, right: 10, top: 9, bottom: -9, near: 1, far: 30 });
		this.corner.position.set(-6.1, 1.7, 1.5);
		this.screenGlow.position.set(5.3, 1.9, -3.4);
		this.pen = new THREE.Mesh(pencil(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, emissive: "#ffb648", emissiveIntensity: 0.3 }));
		this.pen.castShadow = true;
		this.pen.visible = false;
		this.scene.add(this.ground, this.room.object, this.sky, this.sun, this.fill, this.fill.target, this.corner, this.screenGlow, this.pen);

		this.controls = new OrbitControls(this.camera, canvas);
		Object.assign(this.controls, { dampingFactor: 0.09, minDistance: NEAREST, maxDistance: FARTHEST, minPolarAngle: POLAR.min, maxPolarAngle: POLAR.max, screenSpacePanning: false, zoomToCursor: true, rotateSpeed: 0.75, zoomSpeed: 1.5 });
		this.controls.addEventListener("start", this.takeOver);
		this.controls.addEventListener("change", this.invalidate);

		canvas.addEventListener("pointerdown", this.press);
		canvas.addEventListener("pointermove", this.hover);
		canvas.addEventListener("pointerup", this.release);
		canvas.addEventListener("pointerleave", this.leave);
		canvas.addEventListener("dblclick", this.stepIn);
		canvas.addEventListener("webglcontextrestored", this.redrawAll);
		document.addEventListener("visibilitychange", this.invalidate);
		this.still.addEventListener("change", this.invalidate);
		this.observer = new ResizeObserver(this.resize);
		this.observer.observe(host);
		this.resize();
	}

	// ---------------------------------------------------------------- what is shown

	show(view: RoomView): void {
		const before = this.view;
		this.view = view;
		if (before?.light !== view.light) this.setTheme(view.light);
		this.syncDesks(view);
		this.syncPeople(view, before);
		this.movePen(before);
		this.paint();
		this.invalidate();
	}

	private syncDesks({ members, model }: RoomView): void {
		const byId = new Map(members.map((member) => [member.id, member]));
		const owners = model.deskOwners.map((id) => {
			const member = id ? byId.get(id) : undefined;
			return member ? { memberId: member.id, colors: memberColors(member.look) } : undefined;
		});
		const key = owners.map((owner) => (owner ? `${owner.memberId}:${owner.colors.shirt}` : "-")).join("|");
		if (key === this.desksShown) return;
		this.desksShown = key;
		this.room.setDesks(members.length, owners);
		this.castShadows();
	}

	private syncPeople({ members, model }: RoomView, before: RoomView | undefined): void {
		const placed = new Map(model.people.map((person) => [person.memberId, person]));
		for (const id of [...this.actors.keys()]) if (!placed.get(id)?.spot) this.removeActor(id);
		for (const [index, member] of members.entries()) {
			const next = placed.get(member.id);
			if (!next?.spot) continue;
			const actor = this.actors.get(member.id) ?? this.addActor(member.id, member.look, index);
			if (actor.person.look !== member.look) this.dressActor(actor, member.look, index);
			actor.mark = next.mark;
			actor.pose = next.pose;
			this.sendTo(actor, next.spot, index, !before);
		}
	}

	private addActor(memberId: string, look: string, index: number): Actor {
		const person = new Person(look, index * 1.7, this.skin);
		const ring = new THREE.Mesh(this.ringShape, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
		ring.position.y = 0.032;
		ring.visible = false;
		const target = new THREE.Mesh(this.bodyShape);
		target.visible = false;
		target.userData.pick = { kind: "member", memberId } satisfies RoomPick;
		this.scene.add(person.object, ring, target);
		const actor: Actor = { person, ring, target, facing: 0, mark: "idle", pose: "sit" };
		this.actors.set(memberId, actor);
		return actor;
	}

	private dressActor(actor: Actor, look: string, index: number): void {
		const next = new Person(look, index * 1.7, this.skin);
		next.follow(actor.person);
		actor.person.dispose();
		actor.person = next;
		this.scene.add(next.object);
		this.castShadows();
	}

	private removeActor(memberId: string): void {
		const actor = this.actors.get(memberId);
		if (!actor) return;
		actor.person.dispose();
		actor.ring.removeFromParent();
		actor.ring.material.dispose();
		actor.target.removeFromParent();
		this.actors.delete(memberId);
		this.castShadows();
	}

	private restPose(actor: Actor): Parameters<Person["setPose"]>[0] {
		return actor.pose === "ask" && actor.spot && isSeated(actor.spot) ? "askSeated" : actor.pose;
	}

	private sendTo(actor: Actor, spot: RoomSpot, index: number, first: boolean): void {
		if (actor.spot?.id === spot.id) {
			if (!actor.walk) actor.person.setPose(this.restPose(actor));
			return;
		}
		const { root } = actor.person;
		const from = actor.spot;
		actor.spot = spot;
		if (first || !from || this.motionless) {
			actor.walk = undefined;
			this.arrive(actor);
			root.rotation.y = spot.facing;
			return;
		}
		const here: RoomPoint = [root.position.x, root.position.z];
		// Someone already on their way turns around where they are instead of sitting down first.
		const path = actor.walk ? [here, ...walkingRoute({ ...from, at: here, exit: here }, spot).slice(2)] : walkingRoute(from, spot);
		actor.walk = { path, leg: 0, along: 0, wait: (index % 6) * 0.16 };
	}

	private arrive(actor: Actor): void {
		if (!actor.spot) return;
		actor.person.root.position.set(actor.spot.at[0], 0, actor.spot.at[1]);
		actor.facing = actor.spot.facing;
		actor.person.setPose(this.restPose(actor));
		this.castShadows();
	}

	private penPlace(target = new THREE.Vector3()): THREE.Vector3 | undefined {
		if (!this.view || !this.penOwner) return undefined;
		const { deskOwners } = this.view.model;
		const desk = deskOwners.indexOf(this.penOwner);
		const spot = desk >= 0 ? desksFor(this.view.members.length)[desk]?.spot : this.actors.get(this.penOwner)?.spot;
		if (!spot) return undefined;
		const [sin, cos] = [Math.sin(spot.facing), Math.cos(spot.facing)];
		return target.set(spot.at[0] + sin * 0.72 - cos * 0.52, 1, spot.at[1] + cos * 0.72 + sin * 0.52);
	}

	private movePen(before: RoomView | undefined): void {
		const owner = this.view?.model.people.find((person) => person.holdsPen)?.memberId;
		if (owner === this.penOwner) return;
		const from = this.penOwner && this.pen.visible ? this.pen.position.clone() : undefined;
		this.penOwner = owner;
		this.pen.visible = Boolean(this.penPlace());
		this.penFlight = from && before && this.pen.visible && !this.motionless ? { from, k: 0 } : undefined;
		this.castShadows();
	}

	private paint(): void {
		if (!this.view) return;
		const { words, model, members, light } = this.view;
		const owners = new Map<string, BoardOwner>(members.map((member) => {
			const { shirt, paper } = memberColors(member.look);
			return [member.id, { initial: [...member.name][0]?.toUpperCase() ?? "", shirt, paper }];
		}));
		const looks = [...owners].map(([id, owner]) => id + owner.initial + owner.shirt).join();
		const hovered = this.hovered?.kind;
		this.room.board.draw(JSON.stringify([model.tasks, words.columns, looks]), paintBoard(model.tasks, words, owners), hovered === "board");
		this.room.plan.draw(JSON.stringify([words.plan, words.planState, words.planTone, words.planSteps, looks]), paintPlan(words, owners), hovered === "plan");
		this.room.monitor.draw(JSON.stringify(words.monitor), paintMonitor(words), hovered === "changes");
		this.room.sign.draw(`${words.title}|${light}`, paintSign(words.title, light));
		this.room.view.draw(String(light), paintWindow(light));
	}

	private setTheme(light: boolean): void {
		this.renderer.toneMappingExposure = light ? 1.05 : 1.15;
		this.sky.intensity = light ? 2.6 : 2;
		this.sky.color.set(light ? "#ffffff" : "#b3c8ff");
		this.sky.groundColor.set(light ? "#d8cbb8" : "#6a5b78");
		this.sun.intensity = light ? 2.4 : 1.3;
		this.sun.color.set(light ? "#fff3dd" : "#cfdcff");
		this.fill.intensity = light ? 0.5 : 0.9;
		for (const lamp of this.lamps) lamp.intensity = light ? 3 : 24;
		this.corner.intensity = light ? 0.8 : 9;
		this.screenGlow.intensity = light ? 0.6 : 7;
		const { line, strength } = this.ground.material.uniforms;
		line.value.set(light ? "#2f7f9f" : "#5ef0ff");
		strength.value = light ? 0.22 : 0.16;
		this.room.setTheme(light);
		this.castShadows();
	}

	// ---------------------------------------------------------------- the camera

	private get motionless(): boolean {
		return this.still.matches || document.hidden;
	}

	private flyTo(position: THREE.Vector3, target: THREE.Vector3, seconds: number): void {
		this.followed = undefined;
		if (this.motionless || seconds === 0) {
			this.flight = undefined;
			this.camera.position.copy(position);
			this.controls.target.copy(target);
			this.controls.update();
		} else {
			// Around the room, not through it.
			const from = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target));
			const to = new THREE.Spherical().setFromVector3(position.clone().sub(target));
			this.flight = { from, to, turn: shortestTurn(to.theta - from.theta), targetFrom: this.controls.target.clone(), targetTo: target.clone(), started: performance.now(), lasts: seconds * 1000 };
		}
		this.invalidate();
	}

	private around(target: THREE.Vector3, azimuth: number, polar: number, distance: number, seconds = 0.95): void {
		this.atHome = false;
		this.flyTo(new THREE.Vector3().setFromSphericalCoords(distance, polar, azimuth).add(target), target, seconds);
	}

	/** Changes the view from where it is, or from where a move under way will end. */
	private nudge(change: (view: THREE.Spherical) => void, seconds: number): void {
		const target = this.flight?.targetTo ?? this.controls.target.clone();
		const view = this.flight?.to.clone() ?? new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(target));
		change(view);
		this.atHome = false;
		this.flyTo(new THREE.Vector3().setFromSpherical(view).add(target), target, seconds);
		this.events.onMoved();
	}

	turn(angle: number): void {
		this.nudge((view) => { view.theta += angle; }, 0.5);
	}

	tilt(angle: number): void {
		this.nudge((view) => { view.phi = clamp(view.phi + angle, POLAR.min, POLAR.max); }, 0.35);
	}

	zoom(factor: number): void {
		this.nudge((view) => { view.radius = clamp(view.radius * factor, NEAREST, this.controls.maxDistance); }, 0.35);
	}

	home(seconds = 0.95): void {
		this.around(HOME.target.clone(), HOME.azimuth, HOME.polar, this.homeDistance, seconds);
		this.atHome = true;
	}

	focus(memberId: string): void {
		const actor = this.actors.get(memberId);
		if (!actor?.spot) return;
		const { at, facing } = actor.spot;
		this.around(new THREE.Vector3(at[0], 0.85, at[1]), facing + 0.62, 1.12, 6.2);
		this.followed = memberId;
	}

	lookAt(place: Exclude<RoomPick["kind"], "member">): void {
		if (place === "board") this.around(new THREE.Vector3(-0.75, 1.35, -4.4), 0.12, 1.28, 9.6);
		else if (place === "plan") this.around(new THREE.Vector3(5.25, 1.15, -3.9), -0.04, 0.98, 7);
		else this.around(new THREE.Vector3(4.5, 0.9, 2.6), 0.3, 1.05, 6);
	}

	/** How far the camera is from what it looks at, in metres. */
	get distance(): number {
		return this.camera.position.distanceTo(this.controls.target);
	}

	private readonly resize = (): void => {
		const { clientWidth: width, clientHeight: height } = this.host;
		if (!width || !height) return;
		this.size = { width, height };
		this.renderer.setSize(width, height);
		this.camera.aspect = width / height;
		this.camera.updateProjectionMatrix();
		const reach = Math.tan((this.camera.fov * Math.PI) / 360);
		this.homeDistance = Math.min(Math.max(9.7 / (reach * this.camera.aspect), 6.2 / reach), 90);
		this.controls.maxDistance = Math.max(FARTHEST, this.homeDistance);
		if (this.atHome) this.home(0);
		// Resizing clears the canvas: draw in the same frame, so dragging the panel never flashes.
		this.draw(0);
		this.invalidate();
	};

	private readonly takeOver = (): void => {
		this.flight = undefined;
		this.followed = undefined;
		this.atHome = false;
		this.events.onMoved();
		this.invalidate();
	};

	/** Moves the camera along; true while it is still going somewhere. */
	private moveCamera(seconds: number): boolean {
		let moving = false;
		if (this.flight) {
			const { from, to, turn, targetFrom, targetTo, started, lasts } = this.flight;
			const k = Math.min(1, (performance.now() - started) / lasts);
			const e = ease(k);
			this.controls.target.lerpVectors(targetFrom, targetTo, e);
			this.camera.position.setFromSphericalCoords(from.radius + (to.radius - from.radius) * e, from.phi + (to.phi - from.phi) * e, from.theta + turn * e).add(this.controls.target);
			if (k >= 1) this.flight = undefined;
			moving = true;
		} else if (this.followed) {
			const actor = this.actors.get(this.followed);
			if (actor?.walk) {
				const { x, z } = actor.person.root.position;
				const step = new THREE.Vector3(x, 0.85, z).sub(this.controls.target).multiplyScalar(1 - Math.exp(-seconds * 5));
				this.controls.target.add(step);
				this.camera.position.add(step);
			}
		}
		const { target } = this.controls;
		const kept = new THREE.Vector3(clamp(target.x, -ROOM_HALF.x, ROOM_HALF.x), clamp(target.y, 0, 2), clamp(target.z, -ROOM_HALF.z, ROOM_HALF.z)).sub(target);
		target.add(kept);
		this.camera.position.add(kept);
		this.controls.enableDamping = !this.still.matches;
		return this.controls.update() || moving;
	}

	// ---------------------------------------------------------------- the pointer

	private hitAt(event: PointerEvent | MouseEvent): { pick: RoomPick | null; floor?: THREE.Vector3 } {
		const box = this.renderer.domElement.getBoundingClientRect();
		this.raycaster.setFromCamera(new THREE.Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2), this.camera);
		// What hangs on a lowered wall can't be pointed at.
		const targets = [...[...this.actors.values()].map((actor) => actor.target), ...this.room.targets.filter((target) => target.parent?.visible !== false)];
		const [hit] = this.raycaster.intersectObjects(targets, false);
		if (hit) return { pick: hit.object.userData.pick as RoomPick };
		const floor = this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0)), new THREE.Vector3());
		return { pick: null, ...(floor ? { floor } : {}) };
	}

	private readonly press = (event: PointerEvent): void => {
		this.pressed = { x: event.clientX, y: event.clientY };
	};

	private readonly release = (event: PointerEvent): void => {
		const from = this.pressed;
		this.pressed = undefined;
		if (!from || event.button !== 0 || Math.hypot(event.clientX - from.x, event.clientY - from.y) > 4) return;
		const { pick } = this.hitAt(event);
		if (pick) this.events.onPick(pick);
	};

	private readonly hover = (event: PointerEvent): void => {
		if (event.buttons) return;
		this.setHovered(this.hitAt(event).pick, event);
	};

	private readonly leave = (event: PointerEvent): void => this.setHovered(null, event);

	private setHovered(pick: RoomPick | null, event: PointerEvent): void {
		const changed = !samePick(pick, this.hovered);
		this.hovered = pick;
		const box = this.host.getBoundingClientRect();
		if (changed || pick) this.events.onHover(pick, { x: event.clientX - box.left, y: event.clientY - box.top });
		if (!changed) return;
		this.paint();
		this.invalidate();
	}

	private readonly stepIn = (event: MouseEvent): void => {
		const { pick, floor } = this.hitAt(event);
		if (pick || !floor || Math.abs(floor.x) > ROOM_HALF.x || Math.abs(floor.z) > ROOM_HALF.z) return;
		const view = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target));
		this.around(floor.setY(0.5), view.theta, view.phi, 7);
	};

	// ---------------------------------------------------------------- drawing

	private castShadows(): void {
		this.renderer.shadowMap.needsUpdate = true;
	}

	private readonly redrawAll = (): void => {
		this.castShadows();
		this.invalidate();
	};

	private readonly invalidate = (): void => {
		if (this.frame || document.hidden) return;
		window.clearTimeout(this.timer);
		this.timer = 0;
		this.frame = requestAnimationFrame(this.tick);
	};

	private readonly tick = (now: number): void => {
		this.frame = 0;
		if (document.hidden || !this.size.width) return;
		const seconds = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
		this.last = now;
		const pace = this.draw(seconds, now / 1000);
		if (pace === "now") this.invalidate();
		else if (pace === "soon") this.timer = window.setTimeout(this.invalidate, Math.max(0, SOON_MS - 8 - (performance.now() - now)));
		else if (!this.still.matches && this.actors.size > 0) {
			const next = this.blink.until > now / 1000 ? this.blink.until : this.blink.at;
			this.timer = window.setTimeout(this.invalidate, Math.max(16, next * 1000 - now));
		}
	};

	private updateBlink(now: number): void {
		if (now < this.blink.at) return;
		this.blink = { at: now + 1.6 + Math.random() * 2.8, until: now + 0.13, who: Math.floor(Math.random() * Math.max(1, this.actors.size)) };
	}

	private walk(actor: Actor, seconds: number): void {
		const { walk, person } = actor;
		if (!walk) return;
		if (walk.wait > 0) {
			walk.wait -= seconds;
			return;
		}
		person.setPose("walk");
		let left = seconds * WALKING_SPEED;
		while (walk.leg < walk.path.length - 1) {
			const [ax, az] = walk.path[walk.leg];
			const [bx, bz] = walk.path[walk.leg + 1];
			const length = Math.hypot(bx - ax, bz - az);
			if (length - walk.along > left) {
				walk.along += left;
				const k = walk.along / length;
				person.root.position.set(ax + (bx - ax) * k, 0, az + (bz - az) * k);
				actor.facing = Math.atan2(bx - ax, bz - az);
				return;
			}
			left -= length - walk.along;
			walk.leg += 1;
			walk.along = 0;
		}
		actor.walk = undefined;
		this.arrive(actor);
	}

	private updateActors(seconds: number, now: number): { moving: boolean; busy: boolean } {
		const still = this.still.matches;
		let moving = false;
		let busy = false;
		const typing = new Set<string>();
		for (const [index, [memberId, actor]] of [...this.actors].entries()) {
			const { person, ring, target } = actor;
			if (actor.walk && still) {
				actor.walk = undefined;
				this.arrive(actor);
			}
			this.walk(actor, seconds);
			const turn = shortestTurn(actor.facing - person.root.rotation.y);
			if (Math.abs(turn) > 0.003) {
				person.root.rotation.y += turn * (still ? 1 : 1 - Math.exp(-seconds * 11));
				moving = true;
			}
			const lively = !actor.walk && (actor.mark === "working" || actor.mark === "waiting");
			if (person.update(seconds, now, { still, awake: lively || Boolean(actor.walk), blink: !still && index === this.blink.who && now < this.blink.until }) || actor.walk) {
				moving = true;
				this.castShadows();
			}
			if (lively && !still) busy = true;
			if (actor.mark === "working" && !actor.walk && actor.spot?.id.startsWith("desk-")) typing.add(memberId);

			target.position.copy(person.root.position);
			ring.position.set(person.root.position.x, 0.032, person.root.position.z);
			const selected = this.view?.selectedId === memberId;
			const asking = actor.mark === "waiting";
			const pointed = this.hovered?.kind === "member" && this.hovered.memberId === memberId;
			const goal = selected ? 0.95 : asking ? (still ? 0.8 : 0.55 + Math.sin(now * 4) * 0.35) : pointed ? 0.5 : 0;
			const gap = goal - ring.material.opacity;
			ring.material.color.set(asking && !selected ? RING.ask : RING.select);
			ring.material.opacity += gap * (still ? 1 : 1 - Math.exp(-seconds * 12));
			ring.visible = ring.material.opacity > 0.01;
			if (Math.abs(gap) > 0.02 && !asking) moving = true;
		}
		this.room.updateLaptops(still ? 0 : seconds, typing);
		return { moving, busy };
	}

	private updatePen(seconds: number, now: number, lively: boolean): boolean {
		const place = this.penPlace();
		if (!place || !this.pen.visible) return false;
		if (this.penFlight) {
			this.penFlight.k = Math.min(1, this.penFlight.k + seconds / 0.9);
			const e = ease(this.penFlight.k);
			this.pen.position.lerpVectors(this.penFlight.from, place, e);
			this.pen.position.y += Math.sin(e * Math.PI) * 0.8;
			if (this.penFlight.k >= 1) this.penFlight = undefined;
			this.castShadows();
			return true;
		}
		this.pen.position.copy(place);
		if (lively && !this.still.matches) this.pen.rotation.set(0.35, now * 0.9, 0.35);
		else if (this.pen.rotation.x === 0) this.pen.rotation.set(0.35, 0.6, 0.35);
		return false;
	}

	private draw(seconds: number, now = performance.now() / 1000): Pace {
		if (!this.view) return "rest";
		const camera = this.moveCamera(seconds);
		this.fill.position.copy(this.camera.position);
		this.fill.target.position.copy(this.controls.target);
		const walls = this.room.updateWalls(this.camera.position, seconds, this.still.matches);
		if (walls) this.castShadows();
		// The lamps would hang in front of whoever you came close to see.
		this.room.pendants.visible = this.distance > 10;
		this.updateBlink(now);
		const { moving, busy } = this.updateActors(seconds, now);
		const pen = this.updatePen(seconds, now, busy);
		this.renderer.render(this.scene, this.camera);
		this.events.onDrawn(this);
		return camera || walls || moving || pen ? "now" : busy ? "soon" : "rest";
	}

	/** Where a member's name tag stands, in the host's pixels; undefined behind the camera or off the floor. */
	tagPoint(memberId: string): { x: number; y: number } | undefined {
		const actor = this.actors.get(memberId);
		if (!actor) return undefined;
		const point = actor.person.headTop(new THREE.Vector3()).project(this.camera);
		if (point.z >= 1) return undefined;
		return { x: ((point.x + 1) / 2) * this.size.width, y: ((1 - point.y) / 2) * this.size.height };
	}

	dispose(): void {
		cancelAnimationFrame(this.frame);
		window.clearTimeout(this.timer);
		this.observer.disconnect();
		document.removeEventListener("visibilitychange", this.invalidate);
		this.still.removeEventListener("change", this.invalidate);
		this.controls.dispose();
		for (const id of [...this.actors.keys()]) this.removeActor(id);
		this.room.dispose();
		disposeTree(this.scene);
		this.ringShape.dispose();
		this.bodyShape.dispose();
		this.skin.dispose();
		this.sun.shadow.map?.dispose();
		this.renderer.dispose();
		this.renderer.forceContextLoss();
		this.renderer.domElement.remove();
	}
}
