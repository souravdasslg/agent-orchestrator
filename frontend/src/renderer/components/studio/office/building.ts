// Fork addition (Crew). The office itself: its models dressed in their
// surfaces, the lamps, the screens that others draw on, and the reflections.
import * as THREE from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import baked from "../../../assets/office/light.json";
import type { OfficeFiles } from "./files";
import { type Dials, type LightMap, surfaceMaterial } from "./light";

type Tint = readonly [red: number, green: number, blue: number];
interface Fabric {
	picture: string;
	metres: number;
	tint?: Tint;
	roughness: number;
	gloss?: number;
}

const WOOL = "poly_wool_herringbone";
/** Surfaces with a picture, by the name the models give them. */
const FABRICS: Readonly<Record<string, Fabric>> = {
	floor: { picture: "herringbone_parquet", metres: 2.2, roughness: 0.42, gloss: 0.5 },
	deck: { picture: "wood_planks_grey", metres: 2.4, tint: [1.5, 1.35, 1.2], roughness: 0.8 },
	concrete: { picture: "concrete_wall_008", metres: 3.2, tint: [1.05, 1, 1.02], roughness: 0.85 },
	brick: { picture: "brick_wall_001", metres: 2.2, tint: [1.1, 0.95, 0.9], roughness: 0.9 },
	oak: { picture: "oak_veneer_01", metres: 1.4, roughness: 0.5 },
	walnut: { picture: "oak_veneer_01", metres: 1.3, tint: [0.42, 0.3, 0.24], roughness: 0.42 },
	playfloor: { picture: "brushed_concrete", metres: 3.5, tint: [1.1, 1.1, 1.15], roughness: 0.34, gloss: 0.4 },
	plaster: { picture: "white_plaster_02", metres: 3, tint: [1.75, 1.7, 1.6], roughness: 0.85 },
	marble: { picture: "white_plaster_02", metres: 2.2, tint: [2.1, 2.05, 1.95], roughness: 0.2 },
	carpet: { picture: WOOL, metres: 0.8, tint: [0.42, 0.34, 0.52], roughness: 0.95 },
	rug: { picture: WOOL, metres: 0.7, tint: [1.9, 1.65, 1.35], roughness: 0.95 },
	rug2: { picture: WOOL, metres: 0.7, tint: [0.3, 0.45, 0.5], roughness: 0.95 },
	sofa: { picture: WOOL, metres: 0.5, tint: [0.28, 0.55, 0.58], roughness: 0.95 },
	felt: { picture: WOOL, metres: 0.5, tint: [0.65, 0.78, 0.82], roughness: 0.95 },
	cushA: { picture: WOOL, metres: 0.4, tint: [1.8, 0.75, 0.42], roughness: 0.95 },
	cushB: { picture: WOOL, metres: 0.4, tint: [2, 1.35, 0.45], roughness: 0.95 },
	cushC: { picture: WOOL, metres: 0.4, tint: [2.1, 1.95, 1.7], roughness: 0.95 },
	bean1: { picture: WOOL, metres: 0.4, tint: [1.7, 0.65, 0.38], roughness: 0.95 },
	bean2: { picture: WOOL, metres: 0.4, tint: [0.42, 0.98, 1.05], roughness: 0.95 },
};
const COLORS: Readonly<Record<string, string>> = {
	steel: "#1b1d21", metal: "#a9adb3", chrome: "#d5d8dc", white: "#ece8e0", black: "#101114", cork: "#b88a57", leather: "#6e4426", green: "#3f6b3a", red: "#c23b32", blue: "#2b5c9e",
	tableblue: "#1f4f7c", rubber: "#26272b", yellow: "#eab93f", pink: "#e3759c", paper: "#efe9d9", soil: "#33261b", teal: "#2a9a95", purple: "#7a5fd0", orange: "#e57f33",
};
const SHINE: Readonly<Record<string, readonly [roughness: number, metalness: number]>> = { steel: [0.45, 0.7], metal: [0.32, 1], chrome: [0.12, 1], black: [0.35, 0], leather: [0.5, 0] };

/** How each group of lamps looks to the eye; what it lights is in the baked light. Lit ones stay on by day. */
const LAMPS: Readonly<Record<string, { color: string; level: number; lit?: boolean }>> = {
	board: { color: "#84cfff", level: 1.1, lit: true }, booth: { color: "#ffbf7a", level: 3 }, cafe: { color: "#ffb070", level: 7 }, cinema: { color: "#7854ff", level: 3, lit: true },
	cove: { color: "#ff9e52", level: 2.6 }, desk: { color: "#ffd9a8", level: 3.2 }, library: { color: "#ffa860", level: 6 }, lift: { color: "#ffe0b8", level: 2.4, lit: true },
	lounge: { color: "#ffa050", level: 6 }, meet: { color: "#ffd0a0", level: 3.4 }, neoncyan: { color: "#22d0ff", level: 4.2, lit: true }, neonpink: { color: "#ff2468", level: 4.6, lit: true },
	neonwarm: { color: "#ff7a24", level: 3.6, lit: true }, play: { color: "#ffb070", level: 3.6 }, server: { color: "#3f8cff", level: 3.2, lit: true }, string: { color: "#ffa04a", level: 6 },
	tank: { color: "#64e0ff", level: 1.6, lit: true },
};

/** In the room before the doors open; plants, books and small things follow. */
const FIRST_PROPS = ["coffee_table_round_01", "mid_century_lounge_chair", "modern_arm_chair_01", "ottoman_01", "stone_fire_pit"];
const LATER_PROPS = ["calathea_orbifolia_01", "fern_02", "fernb", "pachira_aquatica_01", "potted_plant_01", "potted_plant_02", "potted_plant_04", "boombox", "carrot_cake", "chess_set", "concrete_cat_statue", "dartboard", "desk_lamp_arm_01", "ukulele_01", "wall_clock"];
/** Lamps from this height up, in metres, belong to the ceiling. */
const HANGING = 1.9;
const LEAFY = /leaf|plant|fern|calathea|pachira/i;

const oneMaterial = (mesh: THREE.Mesh) => (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material);

function meshesOf({ scene }: GLTF): THREE.Mesh[] {
	const meshes: THREE.Mesh[] = [];
	scene.updateMatrixWorld(true);
	scene.traverse((object) => {
		if (object instanceof THREE.Mesh) meshes.push(object);
	});
	return meshes;
}

export class Building {
	readonly object = new THREE.Group();
	/** Screens, posters and lift doors, by name. */
	readonly parts = new Map<string, THREE.Mesh>();
	/** Lamps that hang from the ceiling, which is off while you look from above. */
	private readonly hanging: THREE.Mesh[] = [];
	private readonly lamps: Array<{ material: THREE.MeshBasicMaterial; color: THREE.Color; level: number; lit: boolean }> = [];

	private constructor(private readonly files: OfficeFiles, private readonly dials: Dials, private readonly cut: THREE.Plane[]) {}

	static async open(files: OfficeFiles, dials: Dials, cut: THREE.Plane[]): Promise<Building> {
		const building = new Building(files, dials, cut);
		const pictures = [...new Set(Object.values(FABRICS).map(({ picture }) => picture))];
		const lightMap = async (part: "A" | "B"): Promise<LightMap> => {
			const [sky, sun, lamp] = await Promise.all((["sky", "sun", "lamp"] as const).map((pass) => files.picture(`light/${part}_${pass}`)));
			return { sky, sun, lamp, brightest: [baked.brightest[`${part}_sky`], baked.brightest[`${part}_sun`], baked.brightest[`${part}_lamp`]] };
		};
		const [shell, objects, misc, props, floorLight, wallLight, ...surfaces] = await Promise.all([
			files.model("building/shell"),
			files.model("building/objects"),
			files.model("building/misc"),
			Promise.all(FIRST_PROPS.map((name) => files.model(`props/${name}`))),
			lightMap("A"),
			lightMap("B"),
			...pictures.map(async (name) => ({ name, map: await files.picture(`textures/${name}_d`, { tiled: true, color: true }), normalMap: await files.picture(`textures/${name}_n`, { tiled: true }) })),
		]);
		building.dress(shell, objects, new Map(surfaces.map((surface) => [surface.name, surface])), { A: floorLight, B: wallLight });
		building.wire(misc);
		for (const prop of props) building.add(building.dressProp(prop));
		return building;
	}

	/** Brings in the rest while the room is already in use. `ready` prepares each one first, so it appears without a stutter. */
	async furnish(ready: (object: THREE.Object3D) => Promise<unknown>): Promise<void> {
		const left = [...LATER_PROPS];
		const carry = async (): Promise<void> => {
			for (let name = left.shift(); name; name = left.shift()) {
				const prop = this.dressProp(await this.files.model(`props/${name}`));
				await ready(prop.scene);
				this.add(prop);
			}
		};
		await Promise.all([carry(), carry(), carry()]);
	}

	private add({ scene }: GLTF): void {
		this.object.add(scene);
	}

	private dress(shell: GLTF, objects: GLTF, surfaces: ReadonlyMap<string, { map: THREE.Texture; normalMap: THREE.Texture }>, lightMaps: Record<"A" | "B", LightMap>): void {
		const made = new Map<string, THREE.MeshStandardMaterial>();
		const surface = (name: string, part?: "A" | "B") => {
			const key = name + (part ?? "");
			let material = made.get(key);
			if (!material) {
				const fabric = FABRICS[name];
				const [roughness, metalness] = SHINE[name] ?? [0.8, 0];
				const base = { name, cut: this.cut, ...(part ? { lightMap: lightMaps[part] } : {}) };
				material = surfaceMaterial(this.dials, fabric
					? { ...base, ...surfaces.get(fabric.picture), metres: fabric.metres, color: new THREE.Color(...(fabric.tint ?? [1, 1, 1])), roughness: fabric.roughness, gloss: fabric.gloss, bump: 0.7 }
					: { ...base, color: COLORS[name] ?? "#888888", roughness, metalness });
				made.set(key, material);
			}
			return material;
		};
		for (const mesh of meshesOf(shell)) {
			const part = mesh.name.startsWith("SA") || mesh.parent?.name.startsWith("SA") ? "A" : "B";
			const material = surface(oneMaterial(mesh).name, part);
			material.shadowSide = THREE.DoubleSide;
			mesh.material = material;
			mesh.castShadow = mesh.receiveShadow = true;
		}
		for (const mesh of meshesOf(objects)) {
			mesh.material = surface(oneMaterial(mesh).name);
			mesh.castShadow = mesh.receiveShadow = true;
		}
		this.add(shell);
		this.add(objects);
	}

	/** Lamps, glass, screens and the lift's doors. */
	private wire(misc: GLTF): void {
		for (const mesh of meshesOf(misc)) {
			const name = oneMaterial(mesh).name;
			if (name.startsWith("L_")) {
				const { color, level, lit = false } = LAMPS[name.slice(2)] ?? { color: "#ffffff", level: 2 };
				const material = new THREE.MeshBasicMaterial({ clippingPlanes: this.cut });
				this.lamps.push({ material, color: new THREE.Color(color), level, lit });
				mesh.material = material;
				// The neon signs may stay: they are on the walls.
				if (!lit && new THREE.Box3().setFromObject(mesh).min.y > HANGING) this.hanging.push(mesh);
			} else if (name === "glass") {
				mesh.material = new THREE.MeshPhysicalMaterial({ color: "#dfeef2", transparent: true, opacity: 0.1, roughness: 0.03, envMapIntensity: 1.6, depthWrite: false, side: THREE.DoubleSide, clippingPlanes: this.cut });
				mesh.renderOrder = 5;
			} else {
				this.parts.set(mesh.name, mesh);
				mesh.material = name === "chrome" ? new THREE.MeshStandardMaterial({ color: "#c9ccd1", roughness: 0.3, metalness: 0.9, clippingPlanes: this.cut }) : new THREE.MeshBasicMaterial({ color: "#0b1216", clippingPlanes: this.cut });
			}
		}
		this.add(misc);
	}

	private dressProp(prop: GLTF): GLTF {
		const made = new Map<string, THREE.MeshStandardMaterial>();
		for (const mesh of meshesOf(prop)) {
			const own = oneMaterial(mesh) as THREE.MeshStandardMaterial;
			let material = made.get(own.uuid);
			if (!material) {
				material = surfaceMaterial(this.dials, {
					name: own.name, map: own.map, normalMap: own.normalMap, color: own.color, bump: 0.8, ownLayout: true, cut: this.cut,
					roughness: own.map ? 0.78 : 0.6, metalness: own.metalness > 0.9 && !own.metalnessMap ? 0.8 : 0,
					cutOut: own.transparent || own.alphaTest > 0 || LEAFY.test(`${own.name}${mesh.name}${mesh.parent?.name}`),
				});
				made.set(own.uuid, material);
				own.dispose();
			}
			mesh.material = material;
			mesh.castShadow = mesh.receiveShadow = true;
		}
		return prop;
	}

	set ceiling(on: boolean) {
		for (const lamp of this.hanging) lamp.visible = on;
	}

	/** Lamps glow with the light they give; neon and the lift stay lit. */
	updateLamps(): void {
		const lamp = this.dials.lamp.value;
		const night = this.dials.night.value;
		for (const { material, color, level, lit } of this.lamps) material.color.copy(color).multiplyScalar(level * (lit ? 0.8 + 0.2 * night : 0.12 + 0.88 * lamp));
	}
}

/** What shiny things reflect: the room, photographed from its middle whenever the light has changed enough. */
export class Reflections {
	private readonly picture = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
	private readonly camera = new THREE.CubeCamera(0.1, 1200, this.picture);
	private readonly generator: THREE.PMREMGenerator;
	private current: THREE.WebGLRenderTarget | undefined;
	private hour: number | undefined;

	constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene) {
		this.generator = new THREE.PMREMGenerator(renderer);
		this.camera.position.set(-1.5, 1.7, 3.2);
		// Dark, but there: a scene that gets its first reflections later has to make every shader again.
		this.current = this.generator.fromScene(new THREE.Scene());
		scene.environment = this.current.texture;
	}

	/** The next update takes a new picture whatever the hour. */
	forget(): void {
		this.hour = undefined;
	}

	/** `bare` shows the room as it is without what should not be in the picture. */
	update(hour: number, bare: (photograph: () => void) => void): void {
		if (this.hour !== undefined && Math.abs(hour - this.hour) < 0.35) return;
		this.hour = hour;
		const { toneMapping } = this.renderer;
		const { environmentIntensity } = this.scene;
		this.renderer.toneMapping = THREE.NoToneMapping;
		// Without the reflections of the last picture, or the office gets brighter with each one.
		this.scene.environmentIntensity = 0;
		bare(() => this.camera.update(this.renderer, this.scene));
		this.scene.environmentIntensity = environmentIntensity;
		this.renderer.toneMapping = toneMapping;
		const next = this.generator.fromCubemap(this.picture.texture);
		this.scene.environment = next.texture;
		this.current?.dispose();
		this.current = next;
	}

	dispose(): void {
		this.current?.dispose();
		this.picture.dispose();
		this.generator.dispose();
	}
}
