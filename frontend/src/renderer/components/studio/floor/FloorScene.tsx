// Fork addition (Crew). The Studio floor's middle layer in Three.js: the
// meeting room's glass, the meeting room, the islands and the people, each the
// boards' own drawing as a picture on a quad that lies in the plane the thing
// stands in. The quad covers exactly the board pixels the boards draw it at,
// so a still floor matches the board, and the depth buffer decides who walks
// behind a desk or behind the glass. What the boards animate in a piece (eyes,
// typing hands, a glow, QA's bug) is its own picture, moved every frame on the
// floor's clock (floor-layers.ts). The canvas is see-through: the room behind
// and the furniture in front are plain SVG under and over it (StudioFloor).
// The floor's look is an illustration, an exception to DESIGN.md.
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useDocumentVisible } from "../../../lib/document-visibility";
import { pageHidden } from "../../../lib/page-hidden";
import { apply, IDENTITY_MATRIX, type Loop, type Matrix } from "../../../lib/studio/floor-keyframes";
import { floorStill, onReducedMotionChange, reducedMotion } from "../../../lib/studio/floor-motion";
import { cutRuns, type Mover, movedAt, moverOf } from "./floor-layers";
import { type BoardRect, laidOut, measureAll, rasterize } from "./floor-raster";
import { floorCamera, onPlane, type Plane, TOWARD_VIEWER, world } from "./floor-stage";

export interface FloorPiece {
	/** Stable while the piece stays on the floor (a member id, an island's job). */
	key: string;
	/** Its SVG, in board px. */
	svg: string;
	plane: Plane;
	/** See-through all over (glass): it blends over what is behind it and hides nothing. */
	glass?: boolean;
	/** For a piece drawn at the grid's origin: where it stands, and how many board px it is lifted (a walker's step). */
	at?: readonly [gx: number, gy: number, lift: number];
	/** How much it shows, 0 to 1, while it fades in or out (an island going up or going). */
	opacity?: number;
	/** Extra loops on elements in `svg`, by selector (a jump at a shipped island). */
	loops?: Readonly<Record<string, Loop>>;
}

interface FloorSceneProps {
	pieces: readonly FloorPiece[];
	/** Device px per board px, for sharp pictures at the size the floor is shown. */
	scale: number;
	/** The floor's clock (performance.now() when it came on screen): the pictures' loops count from it, as the SVG layers' do. */
	clock: number;
}

/**
 * How far each run of a piece stands in front of the one painted before it,
 * toward the viewer, in world units: enough for the depth buffer to keep their
 * order, far less than anything stands from the piece (a lane is 0.7 grid
 * units or more away).
 */
const RUN_LIFT = 0.001;

/** Drawn again only when its pieces, scale or clock change: the pieces are kept from frame to frame upstream. */
export default memo(function FloorScene({ pieces, scale, clock }: FloorSceneProps) {
	const camera = useMemo(() => {
		const fixed = floorCamera();
		// The floor's frame is fixed: the canvas's size changes how sharp it is, never what it shows.
		(fixed as unknown as { manual: boolean }).manual = true;
		return fixed;
	}, []);
	const wall = pieces.find((piece) => piece.glass)?.plane;
	return (
		<Canvas
			frameloop="demand"
			flat
			linear
			legacy
			camera={camera}
			dpr={[1, 2]}
			gl={{ antialias: true, alpha: true }}
			style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
		>
			<Wake />
			<GlassSort wall={wall} />
			<Pieces pieces={pieces} scale={scale} clock={clock} />
		</Canvas>
	);
});

/**
 * The floor's pieces. Their pictures keep no copy once on the GPU, so when
 * the WebGL context is lost (a GPU reset, the system waking) every piece
 * drops its pictures and draws them again, to upload once the context is back.
 */
function Pieces({ pieces, scale, clock }: FloorSceneProps) {
	const gl = useThree((state) => state.gl);
	const invalidate = useThree((state) => state.invalidate);
	const [generation, setGeneration] = useState(0);
	useEffect(() => {
		const canvas = gl.domElement;
		const lost = () => setGeneration((count) => count + 1);
		const restored = () => invalidate();
		canvas.addEventListener("webglcontextlost", lost);
		canvas.addEventListener("webglcontextrestored", restored);
		return () => {
			canvas.removeEventListener("webglcontextlost", lost);
			canvas.removeEventListener("webglcontextrestored", restored);
		};
	}, [gl, invalidate]);
	return pieces.map((piece) => <Piece key={piece.key} piece={piece} scale={scale} clock={clock} generation={generation} />);
}

/** Draws again when the page shows or the motion setting changes: the loops go on from the floor's clock, or come to rest. */
function Wake() {
	const invalidate = useThree((state) => state.invalidate);
	const visible = useDocumentVisible();
	useEffect(() => {
		if (visible) invalidate();
	}, [visible, invalidate]);
	useEffect(() => onReducedMotionChange(() => {
		if (!pageHidden()) invalidate();
	}), [invalidate]);
	return null;
}

/**
 * See-through things (soft edges, glass) are drawn far to near, and three.js
 * judges far by each thing's middle. That fails across a big glass wall:
 * someone behind it can be nearer than the wall's middle and would blend over
 * it untinted. The wall's plane decides first: along any ray, what is on the
 * viewer's side of it is nearer than what is beyond, so beyond, the wall,
 * then the near side is always the right order. Within a side, middles decide.
 */
function GlassSort({ wall }: { wall: Plane | undefined }) {
	const gl = useThree((state) => state.gl);
	const invalidate = useThree((state) => state.invalidate);
	const latest = useRef(wall);
	latest.current = wall;
	useEffect(() => {
		const plane = latest.current;
		gl.setTransparentSort(transparentOrder(plane && wallSide(plane), () => gl.info.render.frame));
		invalidate();
		return () => gl.setTransparentSort(null);
	}, [gl, invalidate, wall?.normal.x, wall?.normal.y, wall?.normal.z, wall?.offset]);
	return null;
}

/** A see-through thing's place in the renderer's list: what is drawn, and when its middle is. */
interface Transparent {
	object: THREE.Object3D;
	groupOrder: number;
	renderOrder: number;
	z: number;
	id: number;
}

/** Which side of the glass wall an object stands on: 0 beyond, 1 the wall itself, 2 the viewer's side. A point on the plane counts as beyond. */
export function wallSide(plane: Plane): (object: THREE.Object3D) => number {
	const point = new THREE.Vector3();
	const toward = Math.sign(plane.normal.dot(TOWARD_VIEWER));
	return (object) => {
		if (object.userData.wall) return 1;
		point.setFromMatrixPosition(object.matrixWorld);
		return Math.sign(plane.normal.dot(point) - plane.offset) === toward ? 2 : 0;
	};
}

/**
 * The renderer's order for see-through things, three.js's own with the side
 * of the wall (if any) before the middles. Each object's side is worked out
 * once a frame (`frame` says which), not once per comparison.
 */
export function transparentOrder(side: ((object: THREE.Object3D) => number) | undefined, frame: () => number): (a: Transparent, b: Transparent) => number {
	const sides = new Map<THREE.Object3D, number>();
	let sidesFrame = Number.NaN;
	const sideOf = (object: THREE.Object3D) => {
		if (!side) return 0;
		if (frame() !== sidesFrame) {
			sidesFrame = frame();
			sides.clear();
		}
		let found = sides.get(object);
		if (found === undefined) sides.set(object, (found = side(object)));
		return found;
	};
	return (a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || sideOf(a.object) - sideOf(b.object) || b.z - a.z || a.id - b.id;
}

/** One run of a piece as a picture on a quad in the piece's plane. */
export class Picture {
	readonly object = new THREE.Group();
	mover?: Mover;
	private readonly geometry = new THREE.BufferGeometry();
	private readonly sphere = new THREE.Sphere(new THREE.Vector3(), 0);
	private readonly materials: THREE.MeshBasicMaterial[];
	private readonly texture: THREE.CanvasTexture;
	/** What it was last laid with: its quad is laid again when the motion changes or it is marked moved, its materials when the opacity changes. */
	private placed = false;
	private motion: Matrix | undefined;
	private opacity = Number.NaN;

	constructor(readonly svg: string, readonly scale: number, readonly generation: number, readonly rect: BoardRect, canvas: HTMLCanvasElement, glass: boolean) {
		this.texture = new THREE.CanvasTexture(canvas);
		// Once on the GPU the picture needs no copy of its own: the canvas gives its pixels back.
		this.texture.onUpdate = () => {
			canvas.width = 0;
			canvas.height = 0;
			this.texture.onUpdate = null;
		};
		this.texture.minFilter = THREE.LinearFilter;
		this.texture.magFilter = THREE.LinearFilter;
		this.texture.generateMipmaps = false;
		// Premultiplied, as Chrome keeps a layer: a soft edge sampled between texels keeps its colour, no dark rim.
		this.texture.premultiplyAlpha = true;
		this.geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(12), 3));
		this.geometry.setAttribute("uv", new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2));
		this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
		this.geometry.boundingSphere = this.sphere;
		this.materials = materialsFor(this.texture, glass);
		for (const material of this.materials) {
			const mesh = new THREE.Mesh(this.geometry, material);
			// The glass wall, for the see-through sort.
			if (glass) mesh.userData.wall = true;
			this.object.add(mesh);
		}
	}

	/** Its plane or the piece's middle changed: the next lay lays its quad again. */
	moved(): void {
		this.placed = false;
	}

	/**
	 * Lays the picture's quad in the plane, its corners around the piece's
	 * middle, moved by `motion` (board px, as its loop moves it) and faded to
	 * `opacity`. An affine move of the corners moves every pixel as it would
	 * on the board. Only what changed since the last lay is done again.
	 */
	lay(plane: Plane, middle: THREE.Vector3, motion: Matrix, opacity: number): void {
		if (!this.placed || !sameNumbers(motion, this.motion)) {
			this.placed = true;
			this.motion = motion;
			const [x, y, w, h] = this.rect;
			const position = this.geometry.getAttribute("position") as THREE.BufferAttribute;
			let radius = 0;
			for (const [index, [px, py]] of [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].entries()) {
				const corner = onPlane(...apply(motion, px, py), plane).sub(middle);
				position.setXYZ(index, corner.x, corner.y, corner.z);
				radius = Math.max(radius, corner.length());
			}
			position.needsUpdate = true;
			// three.js sorts see-through things by their bounding sphere's centre: every run's is the piece's middle, so
			// the runs keep their paint order (each one's lift) and sort among other pieces as the piece.
			this.sphere.radius = radius;
		}
		if (opacity !== this.opacity) {
			this.opacity = opacity;
			// Faded, a picture's solid pass draws nothing and its soft pass draws all of it; its colour fades with its
			// alpha, as premultiplied texels do.
			for (const material of this.materials) {
				material.opacity = opacity;
				material.color.setScalar(opacity);
			}
		}
	}

	dispose(): void {
		this.geometry.dispose();
		for (const material of this.materials) material.dispose();
		this.texture.dispose();
	}
}

/**
 * A piece: its runs as pictures stacked in paint order, each a little in
 * front of the one before. All of them stand at the piece's middle, so
 * three.js sorts them among other see-through things as one. A new drawing
 * swaps in whole once all its pictures are ready, keeping those it shares.
 */
const Piece = memo(function Piece({ piece, scale, clock, generation }: { piece: FloorPiece; scale: number; clock: number; generation: number }) {
	const invalidate = useThree((state) => state.invalidate);
	const group = useMemo(() => new THREE.Group(), []);
	const pictures = useRef<Picture[]>([]);
	const middle = useRef(new THREE.Vector3());
	/** The plane the pictures were last laid in, as numbers. */
	const laidPlane = useRef<readonly number[] | undefined>(undefined);
	const latest = useRef(piece);
	latest.current = piece;
	const runs = useMemo(
		() => laidOut(piece.svg, (root) => cutRuns(root, piece.loops).map(({ svg, moves }) => ({ svg, mover: moves && moverOf(moves.element, moves.loop) }))),
		[piece.svg, piece.loops],
	);
	const glass = piece.glass ?? false;
	const { normal, offset } = piece.plane;
	const [gx, gy, lift] = piece.at ?? [0, 0, 0];

	/** Seconds on the floor's clock, or null while the loops are off (animation none under reduced motion). */
	const seconds = () => (reducedMotion() ? null : (performance.now() - clock) / 1000);
	/** Lays one picture in the piece's plane around its middle, moved by its loop at t and faded with the piece. */
	const layOne = (picture: Picture, t: number | null) => {
		const moved = picture.mover && movedAt(picture.mover, t);
		picture.lay(latest.current.plane, middle.current, moved?.motion ?? IDENTITY_MATRIX, (moved?.opacity ?? 1) * (latest.current.opacity ?? 1));
	};
	const layAll = () => {
		const { plane } = latest.current;
		const shown = pictures.current;
		if (shown.length === 0) return;
		const left = Math.min(...shown.map(({ rect }) => rect[0]));
		const top = Math.min(...shown.map(({ rect }) => rect[1]));
		const right = Math.max(...shown.map(({ rect }) => rect[0] + rect[2]));
		const bottom = Math.max(...shown.map(({ rect }) => rect[1] + rect[3]));
		const next = onPlane((left + right) / 2, (top + bottom) / 2, plane);
		const numbers = planeNumbers(plane);
		if (!next.equals(middle.current) || !sameNumbers(numbers, laidPlane.current)) for (const picture of shown) picture.moved();
		middle.current = next;
		laidPlane.current = numbers;
		const t = seconds();
		for (const picture of shown) layOne(picture, t);
		place();
	};
	const place = () => {
		const [x, y, z] = latest.current.at ?? [0, 0, 0];
		group.position.copy(world(x, y, z)).add(middle.current);
		invalidate();
	};
	const dropAll = () => {
		group.clear();
		for (const picture of pictures.current) picture.dispose();
		pictures.current = [];
	};

	useEffect(() => {
		let current = true;
		if (pictures.current.some((picture) => picture.generation !== generation)) dropAll();
		const spare = new Map<string, Picture[]>();
		for (const picture of pictures.current) if (picture.scale === scale) spare.set(picture.svg, [...(spare.get(picture.svg) ?? []), picture]);
		const kept = runs.map(({ svg }) => spare.get(svg)?.shift());
		const drawn = runs.flatMap(({ svg }, index) => (kept[index] ? [] : [svg]));
		const rects = measureAll(drawn);
		const rectOf = new Map(drawn.map((svg, index) => [svg, rects[index]]));
		const fresh: Picture[] = [];
		void Promise.all(runs.map(async ({ svg }, index) => {
			if (kept[index]) return kept[index];
			const rect = rectOf.get(svg);
			if (!rect) return undefined;
			const picture = new Picture(svg, scale, generation, rect, await rasterize(svg, rect, scale), glass);
			fresh.push(picture);
			return picture;
		})).then((made) => {
			if (!current) {
				for (const picture of fresh) picture.dispose();
				return;
			}
			const next = made.flatMap((picture, index) => {
				if (!picture) return [];
				picture.mover = runs[index].mover;
				return [picture];
			});
			for (const picture of pictures.current) if (!next.includes(picture)) picture.dispose();
			pictures.current = next;
			group.clear();
			for (const [index, picture] of next.entries()) {
				picture.object.position.copy(TOWARD_VIEWER).multiplyScalar(index * RUN_LIFT);
				group.add(picture.object);
			}
			layAll();
		});
		return () => {
			current = false;
		};
	}, [runs, scale, glass, generation]);
	// layAll and place read the latest piece through a ref.
	useLayoutEffect(layAll, [normal.x, normal.y, normal.z, offset, piece.opacity]);
	useLayoutEffect(place, [gx, gy, lift]);
	useEffect(() => dropAll, [group]);

	useFrame((state) => {
		const t = seconds();
		let moving = false;
		for (const picture of pictures.current) {
			if (!picture.mover) continue;
			layOne(picture, t);
			moving = true;
		}
		// Every frame while its loops run and the page shows.
		if (moving && !floorStill()) state.invalidate();
	});

	return <primitive object={group} />;
});

const planeNumbers = ({ normal, offset }: Plane): readonly number[] => [normal.x, normal.y, normal.z, offset];

const sameNumbers = (a: readonly number[], b: readonly number[] | undefined): boolean => b !== undefined && a.length === b.length && a.every((value, index) => value === b[index]);

/**
 * Glass: one see-through pass. Anything else in two passes: its solid pixels
 * write depth like any opaque thing, then its soft edges blend over whatever
 * is behind them. Texels are premultiplied, so blending adds them whole.
 */
function materialsFor(map: THREE.Texture, glass: boolean): THREE.MeshBasicMaterial[] {
	const blend = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor } as const;
	if (glass) return [new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, ...blend })];
	const solid = new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, alphaTest: 0.99 });
	const edges = new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, ...blend, depthFunc: THREE.LessEqualDepth });
	// The edge pass draws only the soft pixels: the solid ones are already there.
	edges.onBeforeCompile = (shader) => {
		shader.fragmentShader = shader.fragmentShader.replace("#include <alphatest_fragment>", "#include <alphatest_fragment>\n\tif (diffuseColor.a >= 0.99) discard;");
	};
	edges.customProgramCacheKey = () => "floor-soft-edges";
	return [solid, edges];
}
