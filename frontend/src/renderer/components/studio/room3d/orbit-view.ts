// Fork addition (Crew). Looking at a room from outside: the camera goes around
// a point, flies from view to view, and can follow someone who walks.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { approach } from "./parts";

const { clamp } = THREE.MathUtils;
export const ease = (k: number) => (k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2);
export const shortestTurn = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

type Range = readonly [min: number, max: number];

export interface OrbitSettings {
	nearest: number;
	farthest: number;
	polar: Range;
	/** What the view can be centred on. */
	bounds: { x: Range; y: Range; z: Range };
	home: { target: THREE.Vector3; azimuth: number; polar: number };
	/** Whether to jump instead of fly. */
	motionless: () => boolean;
	changed: () => void;
	/** The user took hold of the view. */
	moved: () => void;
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

export class OrbitView {
	/** How far away the whole room fits; whoever sizes the view sets it. */
	homeDistance = 20;
	private readonly controls: OrbitControls;
	private atHome = true;
	private flight: Flight | undefined;
	private followed: (() => THREE.Vector3 | undefined) | undefined;

	constructor(private readonly camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement, private readonly settings: OrbitSettings) {
		const { nearest, farthest, polar } = settings;
		this.controls = new OrbitControls(camera, canvas);
		Object.assign(this.controls, { dampingFactor: 0.09, minDistance: nearest, maxDistance: farthest, minPolarAngle: polar[0], maxPolarAngle: polar[1], screenSpacePanning: false, zoomToCursor: true, rotateSpeed: 0.75, zoomSpeed: 1.5 });
		this.controls.addEventListener("start", this.takeOver);
		this.controls.addEventListener("change", settings.changed);
	}

	private readonly takeOver = (): void => {
		this.flight = undefined;
		this.followed = undefined;
		this.atHome = false;
		this.settings.moved();
		this.settings.changed();
	};

	get target(): THREE.Vector3 {
		return this.controls.target;
	}

	get distance(): number {
		return this.camera.position.distanceTo(this.controls.target);
	}

	set enabled(on: boolean) {
		this.controls.enabled = on;
	}

	/** Where the camera is around a target. */
	from(target = this.controls.target): THREE.Spherical {
		return new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(target));
	}

	private flyTo(position: THREE.Vector3, target: THREE.Vector3, seconds: number): void {
		this.followed = undefined;
		if (this.settings.motionless() || seconds === 0) {
			this.flight = undefined;
			this.camera.position.copy(position);
			this.controls.target.copy(target);
			this.controls.update();
		} else {
			// Around the room, not through it.
			const from = this.from();
			const to = new THREE.Spherical().setFromVector3(position.clone().sub(target));
			this.flight = { from, to, turn: shortestTurn(to.theta - from.theta), targetFrom: this.controls.target.clone(), targetTo: target.clone(), started: performance.now(), lasts: seconds * 1000 };
		}
		this.settings.changed();
	}

	around(target: THREE.Vector3, azimuth: number, polar: number, distance: number, seconds = 0.95): void {
		this.atHome = false;
		this.flyTo(new THREE.Vector3().setFromSphericalCoords(distance, polar, azimuth).add(target), target, seconds);
	}

	/** Keeps looking at someone who walks away, until the view goes elsewhere. */
	follow(whereTo: () => THREE.Vector3 | undefined): void {
		this.followed = whereTo;
	}

	/** Changes the view from where it is, or from where a move under way will end. */
	private nudge(change: (view: THREE.Spherical) => void, seconds: number): void {
		const target = this.flight?.targetTo ?? this.controls.target.clone();
		const view = this.flight?.to.clone() ?? this.from(target);
		change(view);
		this.atHome = false;
		this.flyTo(new THREE.Vector3().setFromSpherical(view).add(target), target, seconds);
		this.settings.moved();
	}

	turn(angle: number): void {
		this.nudge((view) => { view.theta += angle; }, 0.5);
	}

	tilt(angle: number): void {
		this.nudge((view) => { view.phi = clamp(view.phi + angle, ...this.settings.polar); }, 0.35);
	}

	zoom(factor: number): void {
		this.nudge((view) => { view.radius = clamp(view.radius * factor, this.settings.nearest, this.controls.maxDistance); }, 0.35);
	}

	home(seconds = 0.95): void {
		const { target, azimuth, polar } = this.settings.home;
		this.around(target.clone(), azimuth, polar, this.homeDistance, seconds);
		this.atHome = true;
	}

	/** The room fits at another distance now, as after a resize. */
	refit(homeDistance: number): void {
		this.homeDistance = homeDistance;
		this.controls.maxDistance = Math.max(this.settings.farthest, homeDistance);
		if (this.atHome) this.home(0);
	}

	/** Moves the camera along; true while it is still going somewhere. */
	update(seconds: number, damped: boolean): boolean {
		let moving = false;
		if (this.flight) {
			const { from, to, turn, targetFrom, targetTo, started, lasts } = this.flight;
			const k = Math.min(1, (performance.now() - started) / lasts);
			const e = ease(k);
			this.controls.target.lerpVectors(targetFrom, targetTo, e);
			this.camera.position.setFromSphericalCoords(from.radius + (to.radius - from.radius) * e, from.phi + (to.phi - from.phi) * e, from.theta + turn * e).add(this.controls.target);
			if (k >= 1) this.flight = undefined;
			moving = true;
		} else {
			const goal = this.followed?.();
			if (goal) {
				const step = goal.sub(this.controls.target).multiplyScalar(approach(seconds, 5));
				this.controls.target.add(step);
				this.camera.position.add(step);
			}
		}
		const { target } = this.controls;
		const { x, y, z } = this.settings.bounds;
		const kept = new THREE.Vector3(clamp(target.x, ...x), clamp(target.y, ...y), clamp(target.z, ...z)).sub(target);
		target.add(kept);
		this.camera.position.add(kept);
		this.controls.enableDamping = damped;
		return this.controls.update() || moving;
	}

	dispose(): void {
		this.controls.dispose();
	}
}
