// Fork addition (Crew). Runs the Studio's office: the light of the hour, who
// is where, and the two ways to look at it. You are in it, on foot; or you look
// at all of it from above, with the walls cut away, and the camera goes around.
import * as THREE from "three";
import { DANCE_FLOOR } from "../../../lib/studio/office-plan";
import { OfficePaths } from "../../../lib/studio/office-paths";
import { disposeTree } from "../../../lib/three-dispose";
import { ease, OrbitView } from "../room3d/orbit-view";
import { approach, pencil } from "../room3d/parts";
import { PickPointer } from "../room3d/pick-pointer";
import type { RoomPick } from "../room3d/room";
import type { RoomView, StageEvents, StudioStage, StudioWalk } from "../studio-stage";
import { Building, Reflections } from "./building";
import { Cat } from "./cat";
import { OfficeCrew } from "./crew";
import { OfficeFiles } from "./files";
import { type Confetti, type Gadget, makeConfetti, makeDanceFloor, makeFire, makeFish, makeVacuum } from "./gadgets";
import { CarriedLight, carriedMaterial, LightGrid, makeDials } from "./light";
import type { Office, OfficePerson } from "./person";
import { Picture } from "./picture";
import { type CloseUp, OfficePlay } from "./play";
import { OfficeScreens } from "./screens";
import { makeCity, makeSky, setHour } from "./sky";
import { OfficeSound } from "./sound";
import { Walker } from "./walker";

const { clamp, lerp, smoothstep } = THREE.MathUtils;

const OVERVIEW_FOV = 32;
const HOME = { x: 3.2, z: 2.3, azimuth: 0.2, polar: 0.82 };
/** In a view that is not wide the office sits higher, clear of the row of people below it. */
const HOME_UP = { z: 3.2, wide: 1.6, square: 1.05 };
/** Half of what the first view shows, in metres: every place someone may go. */
const HOME_REACH = { x: 22.8, y: 10 };
/** How bright it is around the office from above, by day and by night. */
const BACKDROP = { light: { day: 0.42, night: 0.03 }, dark: { day: 0.026, night: 0.009 } };
/** Going up to the overview and coming back down take this long, in seconds. */
const RISE = 1.7;
/** Stepping up to a screen or the telescope takes this long. */
const LEAN_IN = 0.6;

/** The walls are cut lower on the side you look from, so the far ones still hold their screens. Close up, pipes and beams go too. */
const CUT = { hanging: 2.2, height: 2.9, closeUp: 2.75, slope: 0.085, middle: new THREE.Vector2(2, 2), ceiling: 3.96 };

/** Seconds between frames: while something is on the move, as a rule, once you leave it alone, and behind other windows. */
const PACE = { quick: 0, steady: 1 / 30, quiet: 1 / 20, behind: 1 / 12 } as const;
/** Faster than this only makes a fast screen's computer warmer. */
const LEAST_GAP_MS = 14;
const LEFT_ALONE_MS = 60_000;
const FRAMES_TO_JUDGE = 90;

const IN_REACH = 14;
const TAGS_IN_SIGHT = 16;
/** The cat answers when you come this close, in metres, though not more often than this, in seconds. */
const CAT = { near: 1.7, rest: 18 };
const RING = { select: "#5ef0ff", ask: "#ffb648" };
/** Hours go by this fast when another time of day is chosen. */
const HOURS_PER_SECOND = 3.2;

/** Over the middle of the desks. */
const DESKS = [-3, 2.2, 1] as const;

const clockHour = () => {
	const now = new Date();
	return now.getHours() + now.getMinutes() / 60;
};

interface Marker {
	ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
	target: THREE.Mesh;
}

/** What is only there once the files have arrived. */
interface Inside {
	building: Building;
	crew: OfficeCrew;
	cat: Cat;
	screens: OfficeScreens;
	walker: Walker;
	reflections: Reflections;
	confetti: Confetti;
	gadgets: Gadget[];
	office: Office;
	play: OfficePlay;
}

export class OfficeStage implements StudioStage {
	readonly walk: StudioWalk;
	private readonly scene = new THREE.Scene();
	/** What is drawn. From above it is where `overview` is, on foot where the walker says. */
	private readonly camera = new THREE.PerspectiveCamera(OVERVIEW_FOV, 1, 0.08, 1800);
	private readonly overview = new THREE.PerspectiveCamera(OVERVIEW_FOV, 1, 0.1, 1800);
	private readonly picture: Picture;
	private readonly orbit: OrbitView;
	private readonly pointer: PickPointer;
	private readonly dials = makeDials();
	private readonly sun = new THREE.DirectionalLight();
	private readonly cut = [new THREE.Plane(), new THREE.Plane()];
	private readonly files: OfficeFiles;
	private readonly markers = new Map<string, Marker>();
	private readonly ringShape = new THREE.RingGeometry(0.4, 0.47, 40).rotateX(-Math.PI / 2);
	private readonly bodyShape = new THREE.CylinderGeometry(0.32, 0.32, 1.8, 10).translate(0, 0.9, 0);
	private readonly pen = new THREE.Mesh(pencil());
	private readonly penLight = new CarriedLight();
	private readonly raycaster = new THREE.Raycaster();
	private readonly still = window.matchMedia("(prefers-reduced-motion: reduce)");
	private readonly observer: ResizeObserver;

	private readonly wholeView = { target: new THREE.Vector3(HOME.x, 0, HOME.z), azimuth: HOME.azimuth, polar: HOME.polar };

	private inside: Inside | undefined;
	private view: RoomView | undefined;
	private size = { width: 0, height: 0 };
	private hour = clockHour();
	private lit = -1;
	private exposure = 1.2;
	private walking = false;
	/** 0 looking from above, 1 on foot, in between on the way. */
	private onFoot = 0;
	private readonly footPose = { position: new THREE.Vector3(), target: new THREE.Vector3() };
	private readonly sound = new OfficeSound();
	/** What you last looked at closely, and how much of the way there the camera is. */
	private leaning: { to?: CloseUp; share: number } = { share: 0 };
	private closed = false;
	private frame = 0;
	private timer = 0;
	private last = 0;
	private touched = performance.now();
	private shadowAge = 1;
	private run = { frames: 0, since: 0 };
	private nextMeow = 0;

	constructor(private readonly host: HTMLElement, private readonly events: StageEvents) {
		this.picture = new Picture(this.scene, this.camera);
		const canvas = this.picture.renderer.domElement;
		canvas.tabIndex = -1;
		canvas.setAttribute("aria-hidden", "true");
		host.append(canvas);

		const { sun } = this;
		sun.target.position.set(4, 1, 4);
		sun.castShadow = true;
		sun.shadow.mapSize.set(4096, 4096);
		sun.shadow.bias = -0.0004;
		sun.shadow.normalBias = 0.03;
		sun.shadow.radius = 2.5;
		Object.assign(sun.shadow.camera, { left: -27, right: 27, top: 24, bottom: -24, near: 5, far: 120 });
		this.pen.material = carriedMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, emissive: "#ffb648", emissiveIntensity: 0.35 }), this.penLight);
		this.pen.visible = false;
		this.scene.environmentIntensity = 0.9;
		this.scene.add(makeSky(this.dials), makeCity(this.dials), sun, sun.target, this.pen);

		this.orbit = new OrbitView(this.overview, canvas, {
			nearest: 3,
			farthest: 60,
			polar: [0.1, 1.42],
			bounds: { x: [-18, 26], y: [0, 2.5], z: [-10, 18] },
			home: this.wholeView,
			motionless: () => this.motionless,
			changed: this.touch,
			moved: events.onMoved,
		});
		this.pointer = new PickPointer(host, canvas, (event) => this.pickAt(event).pick, events, () => {
			if (this.view) this.inside?.screens.show(this.view, this.pointer.hovered?.kind);
			this.invalidate();
		});
		this.walk = this.makeWalk();
		this.files = new OfficeFiles((arrived, asked) => {
			// The last small things come in while the office is already open.
			if (!this.inside) events.onLoading?.(Math.min(0.95, arrived / asked));
		});

		canvas.addEventListener("dblclick", this.stepIn);
		canvas.addEventListener("webglcontextrestored", this.relight);
		document.addEventListener("visibilitychange", this.invalidate);
		document.addEventListener("visibilitychange", this.listen);
		window.addEventListener("focus", this.touch);
		window.addEventListener("focus", this.listen);
		window.addEventListener("blur", this.listen);
		// A browser makes no sound before something has been pressed.
		host.addEventListener("pointerdown", this.wakeSound);
		this.still.addEventListener("change", this.followStillness);
		this.observer = new ResizeObserver(this.resize);
		this.observer.observe(host);
		this.resize();
		this.open().catch((reason: unknown) => {
			if (!this.closed) events.onFailed?.(reason);
		});
	}

	private async open(): Promise<void> {
		const { files, dials, scene, picture, events } = this;
		const office: Office = { dials, grid: new LightGrid(new ArrayBuffer(0)), paths: new OfficePaths(), people: new Set(), camera: this.camera.position, still: this.still.matches };
		const [building, probe, crew, cat] = await Promise.all([
			Building.open(files, dials, this.cut),
			files.bytes("light/probe.bin"),
			OfficeCrew.open(files, office, events),
			Cat.open(files, office),
		]);
		if (this.closed) return;
		office.grid = new LightGrid(probe);
		const font = getComputedStyle(this.host).fontFamily || "system-ui, sans-serif";
		const confetti = makeConfetti();
		const { sound } = this;
		const fire = makeFire(dials);
		const gadgets = [makeVacuum(office, cat), makeFish(), fire, makeDanceFloor(dials, this.cut, () => crew.celebrating || sound.music), confetti];
		const screens = new OfficeScreens(building, font, this.cut, (id) => crew.atWork(id));
		const walker = new Walker(crew.you, office, picture.renderer.domElement, this.touch);
		const inside: Inside = {
			building, crew, cat, office, confetti, gadgets, screens, walker,
			play: new OfficePlay({ office, building, crew, cat, screens, walker, fire, sound, events }),
			reflections: new Reflections(picture.renderer, scene),
		};
		scene.add(building.object, crew.object, cat.object, ...gadgets.map(({ object }) => object));
		this.inside = inside;
		if (this.view) this.fill(this.view, undefined);
		// You arrive on your own feet, not from above.
		this.goInside(inside);
		this.onFoot = 1;
		this.light(0);
		this.look(0);
		await picture.prepare(scene, this.camera, scene);
		if (this.closed) return;
		this.expose(9);
		this.draw(0, performance.now() / 1000);
		events.onLoading?.(1);
		events.onWalking?.(true);
		this.invalidate();
		await building.furnish((object) => picture.prepare(object, this.camera, scene));
		this.relight();
	}

	// ---------------------------------------------------------------- what is shown

	show(view: RoomView): void {
		const before = this.view;
		this.view = view;
		this.fill(view, before);
		this.invalidate();
	}

	private fill(view: RoomView, before: RoomView | undefined): void {
		if (!this.inside) return;
		const { crew, screens, confetti, play } = this.inside;
		play.show(view);
		crew.show(view);
		screens.show(view, this.pointer.hovered?.kind);
		const here = new Set<string>();
		for (const [id] of crew.members()) {
			here.add(id);
			if (!this.markers.has(id)) this.mark(id);
		}
		for (const [id, marker] of this.markers) if (!here.has(id)) this.unmark(id, marker);
		if (before?.job && view.job && before.job.id === view.job.id && view.job.done && !before.job.done && !this.still.matches) {
			crew.celebrate();
			this.sound.finished();
			confetti.burst([new THREE.Vector3(...DESKS), new THREE.Vector3(DANCE_FLOOR.at[0], 3.2, DANCE_FLOOR.at[1])]);
		}
	}

	private mark(memberId: string): void {
		const ring = new THREE.Mesh(this.ringShape, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
		ring.visible = false;
		ring.renderOrder = 2;
		const target = new THREE.Mesh(this.bodyShape);
		target.visible = false;
		target.userData.pick = { kind: "member", memberId } satisfies RoomPick;
		this.scene.add(ring, target);
		this.markers.set(memberId, { ring, target });
	}

	private unmark(memberId: string, { ring, target }: Marker): void {
		ring.removeFromParent();
		ring.material.dispose();
		target.removeFromParent();
		this.markers.delete(memberId);
	}

	// ---------------------------------------------------------------- the two ways to look

	private get motionless(): boolean {
		return this.still.matches || document.hidden;
	}

	private makeWalk(): StudioWalk {
		const on = () => this.walking;
		const aim = () => this.inside?.play.ball.aim;
		return {
			get on() {
				return on();
			},
			start: () => {
				if (!this.inside || this.walking) return;
				this.goInside(this.inside);
				this.events.onWalking?.(true);
				this.touch();
			},
			stop: () => {
				if (!this.inside || !this.walking) return;
				const { crew, walker, play } = this.inside;
				play.leave();
				this.walking = false;
				walker.stop();
				crew.withYou = false;
				this.orbit.home(0);
				this.orbit.enabled = true;
				this.events.onWalking?.(false);
				this.touch();
			},
			key: (code, down) => {
				if (!this.walking || !this.inside) return false;
				const { walker, play } = this.inside;
				if (down) this.wakeSound();
				if (play.key(code, down)) {
					this.touch();
					return true;
				}
				const walks = walker.key(code, down);
				if (walks && down) this.events.onMoved();
				return walks;
			},
			rest: () => this.inside?.walker.rest(),
			use: (down) => {
				if (!this.walking) return;
				this.wakeSound();
				this.inside?.play.use(down);
				this.touch();
			},
			leave: () => {
				this.touch();
				return this.inside?.play.leave() ?? false;
			},
			get aim() {
				return aim();
			},
		};
	}

	private goInside({ crew, walker }: Inside): void {
		this.walking = true;
		this.orbit.enabled = false;
		crew.withYou = true;
		walker.start();
	}

	turn(angle: number): void {
		if (this.walking) this.inside?.walker.turn(angle);
		else this.orbit.turn(angle);
	}

	tilt(angle: number): void {
		if (this.walking) this.inside?.walker.tilt(angle);
		else this.orbit.tilt(angle);
	}

	zoom(factor: number): void {
		if (this.walking) this.inside?.walker.zoom(factor);
		else this.orbit.zoom(factor);
	}

	home(seconds?: number): void {
		if (!this.walking) this.orbit.home(seconds);
	}

	focus(memberId: string): void {
		const person = this.inside?.crew.personOf(memberId);
		if (!person) return;
		if (this.walking) {
			this.inside?.walker.lookToward(person.at);
			return;
		}
		this.orbit.around(person.at.clone().setY(0.95), person.facing + 0.6, 1.08, 7);
		this.orbit.follow(() => (person.walking ? person.at.clone().setY(0.95) : undefined));
	}

	lookAt(place: Exclude<RoomPick["kind"], "member">): void {
		const { target, azimuth, polar, distance } = {
			board: { target: new THREE.Vector3(-5, 2.1, -9), azimuth: 0.08, polar: 1.2, distance: 12.5 },
			plan: { target: new THREE.Vector3(-16.2, 1.4, -6.65), azimuth: 1.72, polar: 1.14, distance: 8.6 },
			changes: { target: new THREE.Vector3(-14.6, 1, 6.3), azimuth: -1.1, polar: 0.95, distance: 6 },
		}[place];
		if (this.walking) this.inside?.walker.lookToward(target);
		else this.orbit.around(target, azimuth, polar, distance);
	}

	get distance(): number {
		return this.walking ? 0 : this.orbit.distance;
	}

	private readonly resize = (): void => {
		const { clientWidth: width, clientHeight: height } = this.host;
		if (!width || !height) return;
		this.size = { width, height };
		this.picture.resize(width, height);
		this.overview.aspect = width / height;
		this.overview.updateProjectionMatrix();
		const reach = Math.tan((OVERVIEW_FOV * Math.PI) / 360);
		this.wholeView.target.z = HOME.z + HOME_UP.z * (1 - smoothstep(this.overview.aspect, HOME_UP.square, HOME_UP.wide));
		this.orbit.refit(Math.min(Math.max(HOME_REACH.x / (reach * this.overview.aspect), HOME_REACH.y / reach), 110));
		// Resizing clears the canvas: draw in the same frame, so dragging the panel never flashes.
		if (this.inside) this.draw(0, performance.now() / 1000);
		this.invalidate();
	};

	/** Puts the camera where it belongs; true while it is on its way there. */
	private look(seconds: number): boolean {
		const moving = this.orbit.update(seconds, !this.still.matches);
		const goal = this.walking ? 1 : 0;
		const before = this.onFoot;
		this.onFoot = this.motionless ? goal : clamp(before + Math.sign(goal - before) * (seconds / RISE), 0, 1);
		const { position, target } = this.footPose;
		if (this.walking) this.inside?.walker.update(seconds, position, target);
		const leaning = this.leanIn(seconds, position, target);
		const k = ease(this.onFoot);
		const { camera, overview, orbit } = this;
		camera.position.lerpVectors(overview.position, position, k);
		camera.lookAt(new THREE.Vector3().lerpVectors(orbit.target, target, k));
		const { to, share } = this.leaning;
		const footFov = this.inside?.walker.fov ?? OVERVIEW_FOV;
		camera.fov = lerp(OVERVIEW_FOV, to ? lerp(footFov, to.fov, ease(share)) : footFov, k);
		camera.aspect = overview.aspect;
		camera.updateProjectionMatrix();
		camera.updateMatrixWorld();
		this.cutWalls(k);
		return moving || leaning || this.onFoot !== before;
	}

	/** Moves your own camera up to what you look at closely, and back again. */
	private leanIn(seconds: number, position: THREE.Vector3, target: THREE.Vector3): boolean {
		const { leaning } = this;
		const play = this.inside?.play;
		if (!play || !this.walking) return false;
		if (play.closeUp) leaning.to = play.closeUp;
		const goal = play.closeUp ? 1 : 0;
		const before = leaning.share;
		leaning.share = this.motionless ? goal : clamp(before + Math.sign(goal - before) * (seconds / LEAN_IN), 0, 1);
		if (play.hidesYou && this.inside) this.inside.crew.you.visible = false;
		if (!leaning.to || leaning.share === 0) return leaning.share !== before;
		position.lerp(leaning.to.position, ease(leaning.share));
		target.lerp(leaning.to.target, ease(leaning.share));
		return leaning.share !== before;
	}

	/** Takes the ceiling off, and the walls down on the side you look from; on foot everything is whole. */
	private cutWalls(onFoot: number): void {
		const [slanted, flat] = this.cut;
		const away = new THREE.Vector2(this.orbit.target.x - this.overview.position.x, this.orbit.target.z - this.overview.position.z);
		if (away.lengthSq() > 1e-6) away.normalize();
		const up = smoothstep(onFoot, 0.45, 1) * 6;
		const whole = smoothstep(this.orbit.distance, 8, 12);
		const slope = CUT.slope * whole;
		slanted.normal.set(away.x * slope, -1, away.y * slope);
		slanted.constant = lerp(CUT.closeUp, CUT.height, whole) + up - slope * away.dot(CUT.middle);
		flat.normal.set(0, -1, 0);
		flat.constant = CUT.ceiling + up;
		this.dials.overhead.value = up > 0 ? 99 : CUT.hanging;
		if (this.inside) this.inside.building.ceiling = up > 0;
	}

	// ---------------------------------------------------------------- the pointer

	private pickAt(event: MouseEvent): { pick: RoomPick | null; floor?: THREE.Vector3 } {
		if (!this.inside) return { pick: null };
		const box = this.picture.renderer.domElement.getBoundingClientRect();
		this.raycaster.setFromCamera(new THREE.Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2), this.camera);
		// On foot there are walls in between.
		this.raycaster.far = this.walking ? IN_REACH : Number.POSITIVE_INFINITY;
		const [hit] = this.raycaster.intersectObjects([...[...this.markers.values()].map(({ target }) => target), ...this.inside.screens.targets], false);
		if (hit) return { pick: hit.object.userData.pick as RoomPick };
		const floor = this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0)), new THREE.Vector3());
		return { pick: null, ...(floor ? { floor } : {}) };
	}

	private readonly stepIn = (event: MouseEvent): void => {
		if (this.walking) return;
		const { pick, floor } = this.pickAt(event);
		if (pick || !floor || floor.x < -18 || floor.x > 26 || floor.z < -10 || floor.z > 18) return;
		const view = this.orbit.from();
		this.orbit.around(floor.setY(0.5), view.theta, view.phi, 9);
	};

	// ---------------------------------------------------------------- light

	/** Turns the sky and the lamps to the hour; true while it is still changing. */
	private light(seconds: number): boolean {
		if (!this.inside) return false;
		const goal = this.view?.hour ?? clockHour();
		// Always onward: the sun does not go back.
		const ahead = (((goal - this.hour) % 24) + 24) % 24;
		const changing = ahead > 0.02 && ahead < 23.9;
		this.hour = changing && seconds > 0 && !this.motionless ? (this.hour + Math.min(ahead, seconds * Math.max(HOURS_PER_SECOND, ahead * 0.9))) % 24 : goal;
		if (Math.abs(this.hour - this.lit) > 0.004) {
			this.lit = this.hour;
			setHour(this.dials, this.sun, this.hour);
			this.inside.building.updateLamps();
			this.shadowAge = 9;
		}
		this.dials.mist.value = 1 - ease(this.onFoot);
		this.inside.reflections.update(this.hour, (photograph) => {
			const { crew, cat, building, screens } = this.inside as Inside;
			building.ceiling = true;
			// The same picture whether you are inside or above.
			this.dials.overhead.value = 99;
			this.dials.mist.value = 0;
			screens.setExposure(1);
			crew.object.visible = cat.object.visible = false;
			for (const plane of this.cut) plane.constant = 99;
			// With the shadows of this hour, and without anyone's.
			this.picture.renderer.shadowMap.needsUpdate = true;
			photograph();
			this.shadowAge = 9;
			crew.object.visible = cat.object.visible = true;
			this.dials.mist.value = 1 - ease(this.onFoot);
			screens.setExposure(this.exposure);
			this.cutWalls(ease(this.onFoot));
		});
		return changing;
	}

	private readonly relight = (): void => {
		this.inside?.reflections.forget();
		this.shadowAge = 9;
		this.invalidate();
	};

	/** How wide the eye opens: by the light where the camera is, or in the whole office from above. */
	private expose(seconds: number): void {
		if (!this.inside) return;
		const { dials, camera } = this;
		const { grid } = this.inside.office;
		const lightAt = (x: number, z: number) => {
			const read = grid.at(clamp(x, -17, 25), clamp(z, -9, 17));
			return read[1] * dials.sky.value.g + read[4] * dials.bounce.value.g + read[7] * dials.lamp.value;
		};
		const sky = dials.sky.value.g * 0.32 + dials.sun.value.g * 0.04 + 0.02;
		const inside = lightAt(camera.position.x, camera.position.z);
		const outdoors = camera.position.z > 10.1;
		const onFoot = clamp(0.36 / (outdoors ? sky * 0.95 + inside * 0.25 : inside * 0.6 + sky * 0.17 + 0.012) ** 0.6, 0.8, 4.2) * (outdoors ? 1 : 1.34);
		const { target, distance } = this.orbit;
		const whole = (lightAt(-3, 1) + lightAt(-14, -6) + lightAt(8, -2) + lightAt(12, 6)) / 4;
		// Close to someone it goes by the light they are in.
		const seen = lerp(lightAt(target.x, target.z), whole, smoothstep(distance, 9, 32));
		const above = clamp(lerp(0.5, 0.62, smoothstep(distance, 9, 32)) / (seen * 0.7 + 0.012) ** 0.6, 0.9, 5.4);
		const { r, b } = dials.sun.value;
		this.exposure = this.picture.expose(lerp(above, onFoot, ease(this.onFoot)), seconds, dials.night.value, smoothstep(r - b, 1.2, 3) * 0.3);
		this.inside.screens.setExposure(this.exposure);
		const { backdrop, haze, horizon, night } = dials;
		const { day, night: dark } = BACKDROP[this.view?.light ? "light" : "dark"];
		backdrop.value.lerpColors(haze.value, horizon.value, 0.3);
		const bright = Math.max(0.01, backdrop.value.r * 0.21 + backdrop.value.g * 0.72 + backdrop.value.b * 0.07);
		backdrop.value.lerp(new THREE.Color(bright, bright, bright), 0.6).multiplyScalar(lerp(day, dark, Math.sqrt(night.value)) / (this.exposure * bright));
	}

	// ---------------------------------------------------------------- drawing

	private readonly touch = (): void => {
		this.touched = performance.now();
		this.invalidate();
	};

	private readonly wakeSound = (): void => this.sound.start();

	private readonly listen = (): void => {
		this.sound.elsewhere = document.hidden || !document.hasFocus();
	};

	private readonly followStillness = (): void => {
		if (this.inside) this.inside.office.still = this.still.matches;
		this.invalidate();
	};

	private readonly invalidate = (): void => {
		if (this.frame || this.closed || document.hidden) return;
		window.clearTimeout(this.timer);
		this.timer = 0;
		this.frame = requestAnimationFrame(this.tick);
	};

	private readonly tick = (now: number): void => {
		this.frame = 0;
		if (this.closed || document.hidden || !this.size.width || !this.inside) return;
		if (now - this.last < LEAST_GAP_MS) {
			this.invalidate();
			return;
		}
		const passed = (now - this.last) / 1000;
		this.last = now;
		const pace = this.draw(Math.min(0.1, passed), now / 1000);
		if (pace === undefined) return;
		if (pace === PACE.quick) {
			this.judge(now);
			this.invalidate();
			return;
		}
		this.run.frames = 0;
		this.timer = window.setTimeout(this.invalidate, Math.max(0, pace * 1000 - 8 - (performance.now() - now)));
	};

	/** Counts frames while they should all come in time. */
	private judge(now: number): void {
		if (this.run.frames === 0) this.run.since = now;
		this.run.frames += 1;
		if (this.run.frames <= FRAMES_TO_JUDGE) return;
		this.picture.keepUp((FRAMES_TO_JUDGE * 1000) / (now - this.run.since), 60);
		this.run.frames = 0;
	}

	/** Draws one frame and says how soon the next is due; undefined when nothing will change by itself. */
	private draw(seconds: number, now: number): number | undefined {
		if (!this.inside) return undefined;
		const { crew, cat, screens, gadgets, walker, play } = this.inside;
		const still = this.still.matches;
		// Flames, blinking lights and whatever floats stay as they are for whoever asked for less movement.
		const beat = still ? 0 : now;
		this.dials.time.value = beat % 3600;
		const moving = this.look(seconds);
		const changing = this.light(seconds);
		// Without movement there may be no next frame to get used to the light in.
		this.expose(still ? 9 : seconds);
		crew.update(seconds, now);
		cat.update(seconds, now);
		if (!still || seconds === 0) for (const gadget of gadgets) gadget.update(seconds, beat);
		play.update(seconds, this.walking && this.onFoot > 0.9, this.camera.position);
		screens.update(play.hidesYou ? now : beat, this.camera.position);
		this.seeThrough(seconds);
		if (this.walking && now > this.nextMeow && cat.at.distanceTo(crew.you.at) < CAT.near) {
			this.nextMeow = now + CAT.rest;
			this.sound.meow();
			this.events.onSmallTalk?.("cat", "meow");
		}
		const settling = this.updateMarkers(seconds, now);
		this.updatePen(seconds, beat);

		this.shadowAge += seconds;
		const oftenEnough = this.dials.night.value > 0.9 ? 0.5 : crew.someoneWalks || walker.moving ? 0.045 : 0.2;
		if (this.shadowAge > oftenEnough) {
			this.shadowAge = 0;
			this.picture.renderer.shadowMap.needsUpdate = true;
		}
		this.picture.draw(beat);
		this.events.onDrawn(this);

		if (moving || changing || settling || walker.moving || play.lively) return PACE.quick;
		if (still) return undefined;
		if (!document.hasFocus()) return PACE.behind;
		const alone = performance.now() - this.touched;
		if (this.walking && alone < 400) return PACE.quick;
		return alone > LEFT_ALONE_MS && !crew.celebrating && !this.sound.music ? PACE.quiet : PACE.steady;
	}

	/** Whoever stands between the camera and you turns see-through. */
	private seeThrough(seconds: number): void {
		const { crew, office } = this.inside as Inside;
		const from = this.camera.position;
		const [ax, az] = [crew.you.at.x - from.x, crew.you.at.z - from.z];
		const length = Math.hypot(ax, az) || 1;
		const blocks = ({ at }: OfficePerson) => {
			const [x, z] = [at.x - from.x, at.z - from.z];
			const along = (x * ax + z * az) / length;
			return along > -0.3 && along < length - 0.35 && Math.abs(x * az - z * ax) / length < 0.62;
		};
		for (const person of office.people) if (person !== crew.you) person.setSolid(this.walking && blocks(person) ? 0.1 : 1, seconds);
	}

	/** The rings on the floor, and where the pointer finds each member; true while a ring fades. */
	private updateMarkers(seconds: number, now: number): boolean {
		const { crew } = this.inside as Inside;
		const still = this.still.matches;
		const { hovered } = this.pointer;
		let fading = false;
		for (const [memberId, { person, role }] of crew.members()) {
			const marker = this.markers.get(memberId);
			if (!marker) continue;
			const { ring, target } = marker;
			target.position.copy(person.at);
			target.updateMatrixWorld();
			ring.position.set(person.at.x, 0.055, person.at.z);
			const selected = this.view?.selectedId === memberId;
			const asking = role.mark === "waiting";
			const pointed = hovered?.kind === "member" && hovered.memberId === memberId;
			const goal = selected ? 0.95 : asking ? (still ? 0.8 : 0.55 + Math.sin(now * 4) * 0.35) : pointed ? 0.5 : 0;
			const gap = goal - ring.material.opacity;
			ring.material.color.set(asking && !selected ? RING.ask : RING.select).multiplyScalar(1.15 / this.exposure ** 0.85);
			ring.material.opacity += gap * approach(seconds, 12, still);
			ring.visible = ring.material.opacity > 0.01;
			if (Math.abs(gap) > 0.02 && !asking) fading = true;
		}
		return fading;
	}

	/** The pen floats beside whoever holds it, and flies over when it is handed on. */
	private updatePen(seconds: number, now: number): void {
		const { crew, office } = this.inside as Inside;
		const holder = this.view?.model.people.find(({ holdsPen }) => holdsPen)?.memberId;
		const person = holder ? crew.personOf(holder) : undefined;
		const { pen } = this;
		if (!person) {
			pen.visible = false;
			return;
		}
		const place = person.headTop(new THREE.Vector3());
		place.x -= Math.cos(person.facing) * 0.5;
		place.z += Math.sin(person.facing) * 0.5;
		place.y -= 0.28 - Math.sin(now * 1.7) * 0.03;
		pen.position.lerp(place, pen.visible ? approach(seconds, 4, this.still.matches) : 1);
		pen.visible = true;
		pen.rotation.set(0.35, now * 0.9, 0.35);
		this.penLight.update(this.dials, office.grid, pen.position.x, pen.position.z, office.still ? 1 : seconds);
	}

	tagPoint(id: string): { x: number; y: number } | undefined {
		if (!this.inside) return undefined;
		const { crew, cat, play } = this.inside;
		// Nobody wears their own name in front of their eyes, and a game has the screen to itself.
		if (this.walking && (play.closeUp || id === this.view?.youId)) return undefined;
		const point = id === "cat" ? cat.at.clone().setY(0.55) : crew.personOf(id)?.headTop(new THREE.Vector3());
		if (!point) return undefined;
		if (this.walking && point.distanceTo(this.camera.position) > TAGS_IN_SIGHT && this.view?.model.people.find(({ memberId }) => memberId === id)?.mark !== "waiting") return undefined;
		point.project(this.camera);
		if (point.z >= 1) return undefined;
		return { x: ((point.x + 1) / 2) * this.size.width, y: ((1 - point.y) / 2) * this.size.height };
	}

	dispose(): void {
		this.closed = true;
		this.files.stop();
		cancelAnimationFrame(this.frame);
		window.clearTimeout(this.timer);
		this.observer.disconnect();
		document.removeEventListener("visibilitychange", this.invalidate);
		document.removeEventListener("visibilitychange", this.listen);
		window.removeEventListener("focus", this.touch);
		window.removeEventListener("focus", this.listen);
		window.removeEventListener("blur", this.listen);
		this.host.removeEventListener("pointerdown", this.wakeSound);
		this.sound.dispose();
		this.still.removeEventListener("change", this.followStillness);
		this.orbit.dispose();
		this.pointer.dispose();
		this.inside?.walker.dispose();
		this.inside?.reflections.dispose();
		this.inside?.crew.dispose();
		disposeTree(this.scene);
		this.ringShape.dispose();
		this.bodyShape.dispose();
		this.sun.shadow.map?.dispose();
		// Takes every texture and shader that is left with it.
		this.picture.dispose();
	}
}
