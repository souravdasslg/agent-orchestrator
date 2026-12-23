// Fork addition (Specs): runs the picture of a "write the specs from the code" run.
// Nothing here is decoration on a timer: a neuron is a file that was read, a fibre from it to a feature is a
// source the agent named, a flying letter is a letter it read or wrote. The stage only reads SpecRunState.
import * as THREE from "three";
import type { SpecRunAgent, SpecRunReading, SpecRunState } from "../../../../lib/specs/spec-run";
import { type CellPool, type CellShape, cellShape, createCells } from "./cells";
import { CodeSheet, type SheetInk } from "./code-sheet";
import { type InstancePool, sharedUniforms } from "./gl-parts";
import { NetworkPlan, randomFrom, seedOf } from "./network-plan";
import { createRibbons, type RibbonPart } from "./ribbons";
import { createDust, createGlow, createLetters, createNeurons, letterIndex } from "./sprites";

export interface StagePoint {
	x: number;
	y: number;
}

export interface StageLayout {
	width: number;
	height: number;
	area: { left: number; top: number; right: number; bottom: number };
	stacked: boolean;
}

export interface StageEvents {
	anchorOf: (featureId: string) => (StagePoint & { away: boolean }) | undefined;
	labelOf: (agent: SpecRunAgent) => string;
	onPoint: (file: { path: string; at: StagePoint } | null) => void;
	onFrame: (dt: number) => void;
}

interface Root {
	at: THREE.Vector3;
	way: THREE.Vector3;
	width: number;
}

interface FileNeuron {
	path: string;
	at: THREE.Vector3;
	slot: number;
	cells: CellPool;
	cell: number;
	roots: Root[];
	fibres: number[];
	until: number;
	left: boolean;
}

interface Hub {
	slot: number;
	cell: number;
	link: number;
	sources: Array<{ slot: number; from: FileNeuron }>;
	at: THREE.Vector3;
	bend: number;
	state: "found" | "writing" | "written" | "failed";
	busy: boolean;
	away: boolean;
}

const TONES = { found: 0, writing: 0, written: 1, failed: -1 } as const;
const LIVE = 1e6;

const FOV = 30;
const DISTANCE = 18.6;
const MOST_NEURONS = 240;
const MOST_HUBS = 160;
const MOST_DUST = 2600;
const MOST_SHEETS = 4;
const HUB_SIZE = 0.088;
const NEVER = -1000;
const TALL = 1.3;
const LOST_SECONDS = 2.4;
const RICH_NEURONS = 70;

let shapes: { cells: CellShape[]; hub: CellShape } | undefined;
const cellShapes = () =>
	(shapes ??= {
		cells: [cellShape(0.11, 6), cellShape(0.29, 5), cellShape(0.53, 7), cellShape(0.71, 5), cellShape(0.87, 6)],
		hub: cellShape(0.42, 5, 0.25),
	});

const ease = (k: number) => 1 - (1 - Math.min(1, Math.max(0, k))) ** 3;
const anyTurn = (random: () => number) =>
	new THREE.Quaternion().setFromEuler(new THREE.Euler(random() * 6.283, random() * 6.283, random() * 6.283));
const list = (v: THREE.Vector3) => [v.x, v.y, v.z] as const;

export class RunStage {
	private readonly renderer: THREE.WebGLRenderer;
	private readonly scene = new THREE.Scene();
	private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 80);
	private readonly shared = sharedUniforms();
	private readonly net = new THREE.Group();
	private readonly swarm = new THREE.Group();
	private readonly fibres: InstancePool<RibbonPart>;
	private readonly links: InstancePool<RibbonPart>;
	private readonly neurons: ReturnType<typeof createNeurons>;
	private readonly hubDots: ReturnType<typeof createNeurons>;
	private readonly cells: Array<{ shape: CellShape; pool: CellPool }>;
	private readonly hubCells: CellPool;
	private readonly dust: ReturnType<typeof createDust>;
	private readonly letters: ReturnType<typeof createLetters>;
	private readonly glow: ReturnType<typeof createGlow>;
	private readonly plan = new NetworkPlan();
	private readonly byPath = new Map<string, FileNeuron>();
	private readonly order: FileNeuron[] = [];
	private readonly hubs = new Map<string, Hub>();
	private readonly sheets = new Map<string, CodeSheet>();
	private readonly seen = new Map<string, SpecRunReading>();
	private readonly random = randomFrom(0.37);
	private readonly pointer = { x: 0, y: 0, nx: 0, ny: 0 };
	private readonly motes: Array<{ far: number; turn: number; y: number }> = [];
	private readonly density: number;

	private run: SpecRunState | null = null;
	private layout: StageLayout = { width: 1, height: 1, area: { left: 0, top: 0, right: 1, bottom: 1 }, stacked: false };
	private ink: SheetInk;
	private frame = 0;
	private last = 0;
	private time = 0;
	private back = 2.4;
	private ended = -1;
	private nextMote = 0;
	private spin = 0;
	private placed = false;
	private pace = 1;
	private focused: string | null = null;
	private pointed: FileNeuron | null = null;
	private pointerAt: StagePoint | null = null;

	constructor(
		host: HTMLElement,
		private readonly theme: HTMLElement,
		private readonly events: StageEvents,
	) {
		this.density = Math.min(2, window.devicePixelRatio || 1);
		this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "high-performance" });
		this.renderer.setPixelRatio(this.density);
		this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
		host.append(this.renderer.domElement);

		this.ink = this.readTheme();
		this.fibres = createRibbons(this.shared, 9000);
		this.links = createRibbons(this.shared, 900);
		this.neurons = createNeurons(this.shared, MOST_NEURONS);
		this.hubDots = createNeurons(this.shared, MOST_HUBS);
		this.dust = createDust(this.shared, MOST_DUST);
		this.letters = createLetters(this.shared, 3000, this.ink.font);

		this.glow = createGlow(this.shared);
		this.glow.mesh.renderOrder = -1;

		const { cells, hub } = cellShapes();
		this.cells = cells.map((shape) => ({ shape, pool: createCells(this.shared, shape, MOST_NEURONS) }));
		this.hubCells = createCells(this.shared, hub, MOST_HUBS);

		this.net.add(this.fibres.mesh, this.neurons.mesh, ...this.cells.map((c) => c.pool.mesh));
		this.swarm.add(this.dust.pool.mesh);
		this.swarm.rotation.set(0.3, 0, -0.16);
		this.scene.add(this.glow.mesh, this.swarm, this.links.mesh, this.net, this.hubDots.mesh, this.hubCells.mesh, this.letters.pool.mesh);
		this.dust.pool.mesh.renderOrder = 0;
		// Cells first, since they hide the fibres behind them.
		for (const pool of this.allCells) pool.mesh.renderOrder = 1;
		this.links.mesh.renderOrder = 2;
		this.fibres.mesh.renderOrder = 2;
		this.neurons.mesh.renderOrder = 3;
		this.hubDots.mesh.renderOrder = 3;
		this.letters.pool.mesh.renderOrder = 20;

		window.addEventListener("pointermove", this.onPointer, { passive: true });
		this.renderer.domElement.addEventListener("pointerleave", this.onLeave);
		document.addEventListener("visibilitychange", this.wake);
		this.fillSwarm(900);
	}

	private get allCells() {
		return [...this.cells.map((c) => c.pool), this.hubCells];
	}

	setLayout(layout: StageLayout) {
		this.layout = layout;
		this.renderer.setSize(layout.width, layout.height);
		this.camera.aspect = layout.width / Math.max(1, layout.height);
		this.camera.updateProjectionMatrix();
		this.shared.uPixel.value = (2 * Math.tan((FOV * Math.PI) / 360)) / layout.height;
		this.shared.uFadeX.value = layout.stacked ? 1.4 : (layout.area.right / layout.width) * 2 - 1;
		for (const sheet of this.sheets.values()) sheet.setWidth(this.sheetWidth);
		this.wake();
	}

	setTheme() {
		this.ink = this.readTheme();
		for (const sheet of this.sheets.values()) sheet.setInk(this.ink);
		this.wake();
	}

	sync(run: SpecRunState | null) {
		const before = this.run;
		this.run = run;
		if (run && !before) {
			this.fillSwarm(Math.min(MOST_DUST, Math.max(300, run.filesFound)));
		}
		if (run) {
			this.syncAgents(run);
			this.syncFeatures(run);
			if (run.phase !== "running" && this.ended < 0) this.end(run.phase === "finished");
		}
		this.wake();
	}

	focus(featureId: string | null) {
		if (featureId === this.focused) return;
		this.lightFocus(false);
		this.focused = featureId;
		this.lightFocus(true);
		this.wake();
	}

	private lightFocus(on: boolean) {
		const hub = this.focused === null ? undefined : this.hubs.get(this.focused);
		if (!hub) return;
		if (!hub.busy) this.setHubWork(hub, on ? this.time : this.time - 1, on ? LIVE : this.time);
		for (const { from } of hub.sources) if (!from.left) this.setFileWork(from, on ? this.time : this.time - 1, on ? LIVE : this.time);
	}

	sendLetters(featureId: string, text: string, to: StagePoint, textPx: number, flight: number) {
		const hub = this.hubs.get(featureId);
		if (!hub) return;
		const end = this.toWorld(to, 0);
		const size = this.unitsPerPx(0) * textPx;
		for (const [i, char] of [...text].entries()) {
			if (char === " ") continue;
			this.fly(char, hub.at, end, { size: size * 0.55, end: size * 0.7, flight, tone: 0.35, delay: i * 0.012, lift: -0.35 });
		}
	}

	dispose() {
		cancelAnimationFrame(this.frame);
		window.removeEventListener("pointermove", this.onPointer);
		document.removeEventListener("visibilitychange", this.wake);
		for (const sheet of this.sheets.values()) sheet.dispose();
		for (const pool of [this.fibres, this.links, this.neurons, this.hubDots, ...this.allCells, this.dust.pool, this.letters.pool]) pool.dispose();
		this.letters.sheet.dispose();
		this.glow.mesh.geometry.dispose();
		this.glow.mesh.material.dispose();
		this.renderer.dispose();
		this.renderer.domElement.remove();
	}

	private syncAgents(run: SpecRunState) {
		for (const agent of run.agents) {
			const { reading } = agent;
			const before = this.seen.get(agent.id);
			if (reading && before !== reading) {
				this.seen.set(agent.id, reading);
				if (before?.seq === reading.seq) this.sheets.get(agent.id)?.fill(reading.lines);
				else this.openFile(agent, reading);
			}
			this.sheets.get(agent.id)?.setReader(this.events.labelOf(agent));
		}
		run.files.forEach((path, i) => {
			if (!this.byPath.has(path)) this.neuronFor(path, i * 0.02);
		});
		for (const path of run.skipped) this.leaveOut(path);
	}

	private openFile(agent: SpecRunAgent, reading: SpecRunReading) {
		const sheet = this.sheetFor(agent.id);
		sheet?.open({ path: reading.path, reader: this.events.labelOf(agent), lines: reading.lines });
		const file = this.neuronFor(reading.path, 0.5);
		const mote = this.takeMote();
		const target = sheet ? this.sheetPlace(sheet) : this.netPoint(file.at);
		this.fly(" ", mote, target, { size: 0.16, end: 0.3, flight: 0.55, tone: 0, delay: 0, lift: 0.4 });
		if (!sheet) this.keepWorking(file, 1.5);
	}

	private leaveOut(path: string) {
		const file = this.byPath.get(path);
		if (!file || file.left || file.path !== path) return;
		file.left = true;
		this.setFileWork(file, this.time - 1, this.time);
		for (const [pool, slot] of [[this.neurons, file.slot], [file.cells, file.cell]] as const) {
			pool.write(slot, { body: [pool.read(slot, "body", 0), pool.read(slot, "body", 1), -1, pool.read(slot, "body", 3)] });
		}
		for (const slot of file.fibres) {
			this.fibres.write(slot, { life: [NEVER, NEVER, this.fibres.read(slot, "life", 2), -1], look: [this.fibres.read(slot, "look", 0) * 0.45] });
		}
	}

	private syncFeatures(run: SpecRunState) {
		for (const feature of run.features) {
			let hub = this.hubs.get(feature.id);
			if (!hub) {
				const seed = seedOf(feature.id);
				const zero = [0, 0, 0];
				hub = {
					slot: this.hubDots.add({ at: zero, body: [HUB_SIZE, this.time + 0.15, 0, seed], work: [NEVER, NEVER] }),
					cell: this.hubCells.add({
						at: zero,
						body: [HUB_SIZE, this.time + 0.15, 0, seed],
						work: [NEVER, NEVER],
						turn: anyTurn(randomFrom(seed)).toArray(),
					}),
					link: this.links.add({
						p0: zero,
						p1: zero,
						p2: zero,
						p3: zero,
						shape: [0.02, 0.008, this.time + 0.3, 1],
						life: [NEVER, NEVER, seed, 0],
						look: [0.16, 1.6, 0],
					}),
					sources: [],
					at: this.hubHome(this.events.anchorOf(feature.id), this.hubs.size, run.features.length),
					bend: seed - 0.5,
					state: "found",
					busy: false,
					away: false,
				};
				this.hubs.set(feature.id, hub);
			}
			if (feature.state === "writing" && hub.state !== "writing" && hub.sources.length) this.dropSources(hub);
			if (feature.state !== "found" && hub.sources.length === 0) this.joinSources(hub, feature.sources);
			const busy = feature.state === "writing" && run.phase === "running" && !run.offline && !run.agents.find((a) => a.id === feature.agentId)?.waiting;
			if (feature.state === hub.state && busy === hub.busy) continue;
			hub.state = feature.state;
			hub.busy = busy;
			if (busy) this.setHubWork(hub, this.time, LIVE);
			else this.setHubWork(hub, this.time - 0.02, this.time + (feature.state === "written" ? 0.5 : 0));
			if (feature.id === this.focused) this.lightFocus(true);
		}
	}

	private setHubWork(hub: Hub, from: number, until: number) {
		const tone = TONES[hub.state];
		const seed = this.hubDots.read(hub.slot, "body", 3);
		const birth = this.hubDots.read(hub.slot, "body", 1);
		const look = { work: [from, until], body: [hub.away ? HUB_SIZE * 0.45 : HUB_SIZE, birth, tone, seed] };
		this.hubDots.write(hub.slot, look);
		this.hubCells.write(hub.cell, look);
		this.links.write(hub.link, { life: [from, until, seed, tone], look: [hub.away ? 0.02 : tone > 0 ? 0.2 : 0.16, 1.6] });
		for (const { slot } of hub.sources) {
			this.links.write(slot, { life: [from, until, this.links.read(slot, "life", 2), tone], look: [hub.away ? 0.03 : tone ? 0.12 : 0.18, 1.2] });
		}
	}

	private dropSources(hub: Hub) {
		for (const { slot } of hub.sources) this.links.write(slot, { shape: [0, 0, LIVE, 1] });
		hub.sources = [];
	}

	private joinSources(hub: Hub, sources: readonly string[]) {
		sources.slice(0, 6).forEach((path, i) => {
			const from = this.byPath.get(path);
			if (!from) return;
			const zero = [0, 0, 0];
			const slot = this.links.add({
				p0: zero,
				p1: zero,
				p2: zero,
				p3: zero,
				shape: [0.012, 0.026, this.time + i * 0.12, 0.8],
				life: [NEVER, NEVER, seedOf(path), 0],
				look: [0.18, 1.2, 0],
			});
			if (slot >= 0) hub.sources.push({ slot, from });
		});
	}

	private end(finished: boolean) {
		this.ended = this.time;
		for (const file of this.order) if (file.until > this.time) this.setFileWork(file, this.time - 1, this.time);
		for (const hub of this.hubs.values()) if (hub.busy) this.setHubWork(hub, this.time - 1, this.time);
		for (const sheet of this.sheets.values()) sheet.leaving = true;
		if (finished) this.shared.uDone.value = 0;
	}

	private neuronFor(path: string, delay: number): FileNeuron {
		const known = this.byPath.get(path);
		if (known) return known;
		if (this.neurons.full) {
			const again = this.order[Math.floor(seedOf(path) * this.order.length)]!;
			this.byPath.set(path, again);
			return again;
		}
		const { at, joins } = this.plan.add(path);
		const birth = this.time + delay;
		const seed = seedOf(path);
		const random = randomFrom(seed);
		const centre = new THREE.Vector3(at[0], at[1] * TALL, at[2]);
		const work = [NEVER, NEVER];
		const size = (0.056 + random() * 0.03) * Math.min(1, Math.max(0.42, Math.sqrt(24 / (this.order.length + 10))));
		const { shape, pool } = this.cells[Math.floor(random() * this.cells.length)]!;
		const turn = anyTurn(random);
		const file: FileNeuron = {
			path,
			at: centre,
			slot: this.neurons.add({ at: list(centre), body: [size * 1.9, birth, 0, seed], work }),
			cells: pool,
			cell: pool.add({ at: list(centre), body: [size, birth, 0, seed], work, turn: turn.toArray() }),
			roots: shape.roots.map((root) => ({
				at: root.at.clone().applyQuaternion(turn).multiplyScalar(size * 0.96).add(centre),
				way: root.way.clone().applyQuaternion(turn),
				width: root.radius * size * 2.1,
			})),
			fibres: [],
			until: NEVER,
			left: false,
		};
		const grow = (curve: THREE.CubicBezierCurve3, widths: [number, number], start: number, time: number, rest: number, kind: 1 | 2) => {
			const slot = this.fibres.add({
				p0: list(curve.v0),
				p1: list(curve.v1),
				p2: list(curve.v2),
				p3: list(curve.v3),
				shape: [widths[0], widths[1], birth + start, time],
				life: [NEVER, NEVER, random(), 0],
				look: [rest, kind === 2 ? 1 : 0.8, kind],
			});
			if (slot >= 0) file.fibres.push(slot);
			return curve;
		};
		const astray = (way: THREE.Vector3, much: number) =>
			way.clone().add(new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(much * 2)).normalize();
		const branch = (from: THREE.Vector3, way: THREE.Vector3, length: number, stray: number) => {
			const later = astray(way, stray);
			const p1 = from.clone().addScaledVector(way, length * 0.36);
			const p2 = p1.clone().addScaledVector(astray(later, stray * 0.4), length * 0.32);
			return new THREE.CubicBezierCurve3(from, p1, p2, p2.clone().addScaledVector(later, length * 0.36));
		};
		const nearest = (roots: readonly Root[], to: THREE.Vector3) =>
			roots.reduce((a, b) => (b.at.distanceToSquared(to) < a.at.distanceToSquared(to) ? b : a));

		for (const [i, join] of joins.entries()) {
			const from = nearest(this.order[join]!.roots, centre);
			const into = nearest(file.roots, from.at);
			const far = from.at.distanceTo(into.at);
			const curve = new THREE.CubicBezierCurve3(
				from.at,
				from.at.clone().addScaledVector(from.way, far * 0.42),
				into.at.clone().addScaledVector(into.way, far * 0.42),
				into.at,
			);
			grow(curve, [0.0105, 0.009], -0.35 + i * 0.18, 0.8, 0.34, 2);
		}
		const rich = this.order.length < RICH_NEURONS;
		const spread = size / 0.07;
		for (const [i, root] of file.roots.entries()) {
			const late = 0.45 + i * 0.05;
			const main = grow(branch(root.at, root.way, (0.09 + random() * 0.08) * spread, 0.5), [root.width, root.width * 0.42], late, 0.5, 0.42, 1);
			for (let fork = 0; fork < 2; fork += 1) {
				const way = astray(main.getTangent(1), 0.75);
				const limb = grow(branch(main.v3, way, (0.08 + random() * 0.1) * spread, 0.7), [root.width * 0.42, root.width * 0.14], late + 0.35, 0.55, 0.36, 1);
				if (!rich) continue;
				for (let twig = 0; twig < 2; twig += 1) {
					const k = 0.45 + random() * 0.5;
					const end = branch(limb.getPoint(k), astray(limb.getTangent(k), 1), (0.04 + random() * 0.07) * spread, 0.9);
					grow(end, [root.width * 0.2, root.width * 0.07], late + 0.7, 0.5, 0.28, 1);
				}
			}
		}
		this.byPath.set(path, file);
		this.order.push(file);
		return file;
	}

	private setFileWork(file: FileNeuron, from: number, until: number) {
		file.until = until;
		this.neurons.write(file.slot, { work: [from, until] });
		file.cells.write(file.cell, { work: [from, until] });
		for (const slot of file.fibres) {
			this.fibres.write(slot, { life: [from, until, this.fibres.read(slot, "life", 2), 0] });
		}
	}

	private keepWorking(file: FileNeuron, seconds: number) {
		if (file.left) return;
		const until = this.time + seconds;
		if (file.until - this.time > seconds * 0.6) return;
		const from = file.until > this.time - 0.3 ? this.neurons.read(file.slot, "work", 0) : this.time + 0.5;
		this.setFileWork(file, from, until);
	}

	private beat(file: FileNeuron) {
		if (!file.left && this.time - file.until > 1.7) this.setFileWork(file, this.time, this.time + 0.5);
	}

	private get sheetWidth() {
		const { area, stacked } = this.layout;
		return Math.min(340, Math.max(210, (area.right - area.left) * (stacked ? 0.42 : 0.33)));
	}

	private get mostSheets() {
		return this.layout.stacked ? 1 : MOST_SHEETS;
	}

	private sheetFor(agentId: string): CodeSheet | undefined {
		const known = this.sheets.get(agentId);
		if (known) return known;
		if (this.sheets.size >= this.mostSheets) return undefined;
		const sheet = new CodeSheet(this.shared, this.ink, this.density);
		sheet.setWidth(this.sheetWidth);
		this.sheets.set(agentId, sheet);
		this.scene.add(sheet.mesh);
		return sheet;
	}

	private placeSheets(k = 0) {
		const { area, stacked } = this.layout;
		const width = area.right - area.left;
		const height = area.bottom - area.top;
		const count = this.sheets.size;
		const spots = stacked
			? [[0.27, 0.46, 1, 0.92]]
			: count <= 1
				? [[0.195, 0.5, 1.6, 1.08]]
				: count === 2
					? [
							[0.185, 0.72, 1.8, 1],
							[0.23, 0.29, -0.4, 0.88],
						]
					: count === 3
						? [
								[0.205, 0.8, 2, 1],
								[0.255, 0.475, 0.4, 0.86],
								[0.185, 0.185, -1.4, 0.76],
							]
						: [
								[0.2, 0.83, 2, 0.86],
								[0.27, 0.585, 0.6, 0.76],
								[0.165, 0.36, -0.6, 0.7],
								[0.25, 0.135, -1.8, 0.64],
							];
		let i = 0;
		for (const sheet of this.sheets.values()) {
			const [x, y, z, scale] = spots[Math.min(i, spots.length - 1)] as [number, number, number, number];
			const at = this.toWorld({ x: area.left + width * x, y: area.top + height * y }, z, true);
			const units = this.unitsPerPx(z) * scale;
			const near = sheet.placed ? k : 1;
			sheet.placed = true;
			sheet.home.x += (at.x - sheet.home.x) * near;
			sheet.home.y += (at.y - sheet.home.y) * near;
			sheet.home.z += (z - sheet.home.z) * near;
			sheet.home.scale += (units - sheet.home.scale) * near;
			sheet.home.turn = 0.3 - (stacked ? 0.1 : 0);
			sheet.home.tilt = (y - 0.5) * 0.16;
			sheet.mesh.renderOrder = 10 - i;
			i += 1;
		}
	}

	private sheetPlace(sheet: CodeSheet) {
		this.placeSheets();
		return new THREE.Vector3(sheet.home.x, sheet.home.y, sheet.home.z);
	}

	private moveSheets(dt: number) {
		this.placeSheets(Math.min(1, dt * 5));
		const run = this.run;
		let i = 0;
		for (const [id, sheet] of this.sheets) {
			const agent = run?.agents.find((a) => a.id === id);
			const running = run?.phase === "running";
			sheet.waiting = Boolean(running && agent?.waiting);
			sheet.lost = Boolean(running && agent?.lost);
			sheet.lostFor = sheet.lost ? sheet.lostFor + dt : 0;
			if (sheet.lostFor > LOST_SECONDS) sheet.leaving = true;
			else if (running) sheet.leaving = false;
			const atWork = Boolean(running && agent?.reading) && !agent?.writing && !sheet.waiting && !sheet.lost && !run?.offline;
			const active = atWork && agent!.reading!.lines.length > 0;
			const want = sheet.leaving || i >= this.mostSheets ? 0 : agent?.writing ? 0.62 : sheet.waiting ? 0.85 : 1;
			sheet.shown += (want - sheet.shown) * Math.min(1, dt * 4);
			if (sheet.leaving && running && sheet.shown < 0.01) {
				this.scene.remove(sheet.mesh);
				sheet.dispose();
				this.sheets.delete(id);
				continue;
			}
			const { mesh, home } = sheet;
			const away = 1 - ease(sheet.shown / 0.62);
			const sway = Math.sin(this.time * 0.5 + i * 2.1);
			mesh.position.set(home.x - away * 1.6, home.y + sway * 0.05 - away * 0.5, home.z - away * 3 - (1 - sheet.reading) * 0.35);
			mesh.rotation.set(home.tilt + sway * 0.012, home.turn + away * 0.9 + Math.cos(this.time * 0.37 + i) * 0.018, 0);
			mesh.scale.set(this.sheetWidth * home.scale, sheet.height * home.scale, 1);
			mesh.visible = sheet.shown > 0.01;
			mesh.updateMatrixWorld();

			const file = agent?.reading ? this.byPath.get(agent.reading.path) : undefined;
			if (file && active && !sheet.finished) this.keepWorking(file, 0.7);
			else if (file && atWork) this.beat(file);
			const end = file ? this.netPoint(file.at) : undefined;
			const size = this.unitsPerPx(home.z) * 11 * (home.scale / this.unitsPerPx(home.z));
			sheet.step(dt, active && !sheet.finished, (char, x, y) => {
				if (!end || y < 40 || y > sheet.height - 12 || this.random() > 0.72) return;
				this.fly(char, sheet.toWorld(x, y), end, { size: size * 1.05, end: 0.04, flight: 1.05 + this.random() * 0.35, tone: 0, delay: 0, lift: 0.9 });
			});
			i += 1;
		}
	}

	private unitsPerPx(z: number) {
		return ((DISTANCE - z) * 2 * Math.tan((FOV * Math.PI) / 360)) / this.layout.height;
	}

	private toWorld(px: StagePoint, z: number, still = false): THREE.Vector3 {
		const { width, height } = this.layout;
		if (still) {
			const u = this.unitsPerPx(z);
			return new THREE.Vector3((px.x - width / 2) * u, (height / 2 - px.y) * u, z);
		}
		const ray = new THREE.Vector3((px.x / width) * 2 - 1, 1 - (px.y / height) * 2, 0.5).unproject(this.camera).sub(this.camera.position);
		return this.camera.position.clone().addScaledVector(ray, (z - this.camera.position.z) / ray.z);
	}

	private netPoint(at: THREE.Vector3) {
		return at.clone().applyMatrix4(this.net.matrixWorld);
	}

	private hubHome(anchor: StagePoint | undefined, index: number, count: number): THREE.Vector3 {
		const { area, stacked } = this.layout;
		const free = this.ended >= 0;
		if (stacked) {
			const x = area.left + (area.right - area.left) * (0.42 + (0.5 * (index + 0.5)) / Math.max(1, count));
			return this.toWorld({ x, y: area.bottom - 34 - (index % 2) * 22 }, -0.6, true);
		}
		const middle = (area.top + area.bottom) / 2;
		const row = anchor?.y ?? middle;
		const wobble = Math.sin(index * 2.4) * 26;
		const x = area.left + (area.right - area.left) * (free ? 0.84 : 0.88) + wobble;
		return this.toWorld({ x, y: middle + (row - middle) * 0.82 }, -0.6 + Math.sin(index * 1.3) * 0.7, true);
	}

	private placeNetwork(dt: number) {
		const { area, stacked } = this.layout;
		const width = area.right - area.left;
		const height = area.bottom - area.top;
		const alone = this.run === null || this.sheets.size === 0;
		const free = this.ended >= 0 && !this.runStopped;
		const x = area.left + width * (stacked ? 0.66 : alone ? 0.5 : free ? 0.45 : 0.605);
		const y = area.top + height * (stacked ? 0.45 : 0.5);
		const at = this.toWorld({ x, y }, 0, true);
		const u = this.unitsPerPx(0);
		const rx = width * (stacked ? 0.27 : free ? 0.32 : 0.225) * u;
		const ry = Math.min(height * 0.41 * u, rx * 1.45);
		const k = this.placed ? Math.min(1, dt * 1.6) : 1;
		this.placed = true;
		this.net.position.lerp(at, k);
		this.net.scale.lerp(new THREE.Vector3().setScalar(Math.min(rx * 1.08, ry / TALL)), k);
		const slow = this.ended < 0 ? 1 : Math.max(0, 1 - (this.time - this.ended) / 5);
		this.spin += dt * slow * this.pace;
		this.net.rotation.set(Math.sin(this.spin * 0.13) * 0.1, Math.sin(this.spin * 0.17) * 0.42, 0);
		this.swarm.position.lerp(at, k);
		const reach = Math.min(1.15, Math.max(0.7, (width * u) / 11));
		this.swarm.scale.setScalar(reach);
		this.glow.mesh.position.set(this.net.position.x, this.net.position.y, -2.5);
		this.glow.mesh.scale.setScalar(Math.max(rx, ry) * 1.9);
		const busy = this.run?.phase === "running" ? this.run.agents.filter((a) => !a.waiting && !a.lost).length : 0;
		const want = this.run === null ? 0.05 : free ? 0.13 : 0.07 + Math.min(4, busy) * 0.018 + Math.sin(this.time * 1.3) * 0.012;
		this.glow.power.value += (want - this.glow.power.value) * Math.min(1, dt * 1.5);
		this.net.updateMatrixWorld();
		this.swarm.updateMatrixWorld();
	}

	private placeLinks(dt: number) {
		const count = this.hubs.size;
		let i = 0;
		for (const [id, hub] of this.hubs) {
			const anchor = this.events.anchorOf(id);
			if (anchor && anchor.away !== hub.away) {
				hub.away = anchor.away;
				this.setHubWork(hub, this.hubDots.read(hub.slot, "work", 0), this.hubDots.read(hub.slot, "work", 1));
			}
			hub.at.lerp(this.hubHome(anchor, i, count), Math.min(1, dt * 3));
			this.hubDots.write(hub.slot, { at: list(hub.at) });
			this.hubCells.write(hub.cell, { at: list(hub.at) });
			if (anchor) {
				const end = this.toWorld(anchor, 0);
				const gap = (end.x - hub.at.x) * 0.5;
				const { stacked } = this.layout;
				this.links.write(hub.link, {
					p0: list(hub.at),
					p1: stacked ? [hub.at.x, hub.at.y - 0.5, hub.at.z] : [hub.at.x + gap, hub.at.y, hub.at.z],
					p2: stacked ? [end.x - 0.35, hub.at.y - 0.5, 0] : [end.x - gap, end.y, 0],
					p3: list(end),
				});
			}
			for (const { slot, from } of hub.sources) {
				const start = this.netPoint(from.at);
				const reach = Math.max(0.5, (hub.at.x - start.x) * 0.55);
				this.links.write(slot, {
					p0: list(start),
					p1: [start.x + reach * 0.7, start.y + hub.bend * 1.2, start.z + 0.5],
					p2: [hub.at.x - reach, hub.at.y + hub.bend * 0.3, hub.at.z],
					p3: list(hub.at),
				});
			}
			i += 1;
		}
	}

	private fillSwarm(count: number) {
		for (let i = this.motes.length; i < count; i += 1) {
			const seed = this.random();
			const far = 3.4 + 6.4 * this.random() ** 0.8;
			const arm = this.random() < 0.55 ? Math.floor(this.random() * 2) * Math.PI + far * 0.42 + (this.random() - 0.5) * 0.9 : this.random() * Math.PI * 2;
			const y = (this.random() + this.random() + this.random() - 1.5) * (1.5 - far * 0.1);
			this.motes.push({ far, turn: arm, y });
			this.dust.pool.add({ orbit: [far, arm, y, seed], taken: [0, 0] });
		}
	}

	private takeMote(): THREE.Vector3 {
		let at = 0;
		for (let i = 0; i < 24; i += 1) {
			at = (this.nextMote * 37) % Math.max(1, this.motes.length);
			this.nextMote += 1;
			const { far, turn } = this.motes[at] ?? { far: 0, turn: 0 };
			if (Math.cos(turn + this.dust.own.uSpin.value * (1.6 / (0.6 + far * 0.22))) < -0.2) break;
		}
		const mote = this.motes[at];
		if (!mote) return new THREE.Vector3();
		this.dust.pool.write(at, { taken: [this.time + 0.01, 0] });
		const turn = mote.turn + this.dust.own.uSpin.value * (1.6 / (0.6 + mote.far * 0.22));
		return new THREE.Vector3(Math.cos(turn) * mote.far, mote.y, Math.sin(turn) * mote.far).applyMatrix4(this.swarm.matrixWorld);
	}

	private fly(
		char: string,
		from: THREE.Vector3,
		to: THREE.Vector3,
		how: { size: number; end: number; flight: number; tone: number; delay: number; lift: number },
	) {
		const via = from.clone().lerp(to, 0.45);
		via.x += (this.random() - 0.5) * 0.45;
		via.y += ((this.random() - 0.5) * 0.7 + 0.55) * how.lift;
		via.z += Math.max(0, how.lift) * (0.6 + this.random() * 0.8);
		this.letters.pool.cycle({
			from: list(from),
			via: list(via),
			to: list(to),
			trip: [this.time + how.delay, how.flight, how.size, how.end],
			kind: [letterIndex(char), how.tone, this.random()],
		});
	}

	private get runStopped() {
		return this.run?.phase === "stopped" || this.run?.phase === "failed";
	}

	private point() {
		let found: FileNeuron | null = null;
		let place: StagePoint | null = null;
		if (this.pointerAt) {
			let least = 24;
			for (const file of this.order) {
				const at = this.netPoint(file.at).project(this.camera);
				const px = { x: ((at.x + 1) / 2) * this.layout.width, y: ((1 - at.y) / 2) * this.layout.height };
				const far = Math.hypot(px.x - this.pointerAt.x, px.y - this.pointerAt.y);
				if (far >= least) continue;
				least = far;
				found = file;
				place = px;
			}
		}
		if (found === this.pointed) return;
		this.pointed = found;
		this.events.onPoint(found && place ? { path: found.path, at: place } : null);
	}

	private readonly onLeave = () => {
		this.pointerAt = null;
		this.point();
	};

	private readonly onPointer = (event: PointerEvent) => {
		if (event.target === this.renderer.domElement) {
			const box = this.renderer.domElement.getBoundingClientRect();
			this.pointerAt = { x: event.clientX - box.left, y: event.clientY - box.top };
		} else this.pointerAt = null;
		this.point();
		this.pointer.nx = (event.clientX / window.innerWidth) * 2 - 1;
		this.pointer.ny = (event.clientY / window.innerHeight) * 2 - 1;
	};

	private readonly wake = () => {
		if (this.frame || document.hidden) return;
		this.last = performance.now();
		this.frame = requestAnimationFrame(this.tick);
	};

	private readonly tick = (now: number) => {
		this.frame = 0;
		const dt = Math.min(0.05, Math.max(0.001, (now - this.last) / 1000));
		this.last = now;
		this.advance(dt);
		const resting = this.ended >= 0 && this.time - this.ended > 7 && this.focused === null;
		if (!resting && !document.hidden) this.frame = requestAnimationFrame(this.tick);
	};

	private advance(dt: number) {
		this.time += dt;
		const { shared, dust, pointer } = this;
		shared.uTime.value = this.time;
		if (shared.uDone.value >= 0) shared.uDone.value += dt;
		const light = this.runStopped ? 0.42 : this.run?.offline ? 0.6 : 1;
		shared.uLight.value += (light - shared.uLight.value) * Math.min(1, dt * 2.5);
		const calm = this.ended < 0 ? 1 : Math.max(0, 1 - (this.time - this.ended) / 5);
		const held = this.run?.phase === "running" && (this.run.offline || (this.run.agents.length > 0 && this.run.agents.every((a) => a.waiting || a.lost)));
		this.pace += ((held ? 0.15 : 1) - this.pace) * Math.min(1, dt * 1.5);
		dust.own.uSpin.value += dt * 0.055 * calm * this.pace * (this.run ? 1 : 0.7);
		const gather = this.run ? 1 : 0.92;
		dust.own.uGather.value += (gather - dust.own.uGather.value) * Math.min(1, dt * 1.7);

		pointer.x += (pointer.nx - pointer.x) * Math.min(1, dt * 2) * calm;
		pointer.y += (pointer.ny - pointer.y) * Math.min(1, dt * 2) * calm;
		this.back += ((this.run ? 0 : 2.4) - this.back) * Math.min(1, dt * 1.3);
		this.camera.position.set(
			Math.sin(this.spin * 0.11) * 0.35 + pointer.x * 0.5,
			Math.cos(this.spin * 0.09) * 0.2 - pointer.y * 0.3,
			DISTANCE + this.back,
		);
		this.camera.lookAt(0, 0, 0);
		this.camera.updateMatrixWorld();

		this.placeNetwork(dt);
		this.moveSheets(dt);
		this.placeLinks(dt);
		this.events.onFrame(dt);
		this.renderer.render(this.scene, this.camera);
	}

	private readTheme(): SheetInk {
		const style = getComputedStyle(this.theme);
		const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
		const read = (name: string, fallback: string): [number, number, number, number] => {
			probe.clearRect(0, 0, 1, 1);
			probe.fillStyle = fallback;
			probe.fillStyle = style.getPropertyValue(name).trim() || fallback;
			probe.fillRect(0, 0, 1, 1);
			const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
			return [r! / 255, g! / 255, b! / 255, a! / 255];
		};
		const css = ([r, g, b]: readonly number[]) => `rgb(${r! * 255} ${g! * 255} ${b! * 255})`;
		const fg = read("--sp-fg", "#e9f5fb");
		const accent = read("--sp-accent", "#5ef0ff");
		const ok = read("--sp-ok", "#5cffb0");
		const muted = read("--sp-muted", "#7c8e9c");
		const panel = read("--sp-panel", "#08101a");
		const edge = read("--sp-edge", "rgba(110,225,255,0.22)");
		const light = fg[0] + fg[1] + fg[2] < 1.5;
		const set = (u: { value: THREE.Vector3 }, c: readonly number[]) => u.value.set(c[0]!, c[1]!, c[2]!);
		const { shared } = this;
		shared.uSolid.value = light ? 1 : 0;
		set(shared.uAccent, accent);
		set(shared.uOk, ok);
		set(shared.uDeep, read("--sp-deep", "#1f8fd6"));
		set(shared.uWarn, read("--sp-warn", "#ffb648"));
		set(shared.uHot, light ? accent.map((v) => v * 0.55) : accent.map((v) => v + (1 - v) * 0.72));
		set(shared.uInk, fg);
		set(shared.uMuted, muted);
		set(shared.uPanel, panel);
		shared.uEdge.value.set(...edge);
		return {
			text: css(read("--sp-fg2", "#b8c9d5")),
			faint: css(muted),
			keyword: css(read("--sp-accent-text", "#5ef0ff")),
			quote: css(ok),
			title: css(fg),
			font: style.getPropertyValue("--sp-mono").trim() || "ui-monospace, Menlo, monospace",
		};
	}
}
