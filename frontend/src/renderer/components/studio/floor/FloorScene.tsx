// Fork addition (Crew). The Studio floor's middle layer in Three.js: the
// meeting room's glass, the meeting room, the islands and the people, each the
// boards' own drawing as a picture on a quad that lies in the plane the thing
// stands in. The quad covers exactly the board pixels the boards draw it at,
// so a still floor matches the board, and the depth buffer decides who walks
// behind a desk or behind the glass. The canvas is see-through: the room behind
// and the furniture in front are plain SVG under and over it (StudioFloor).
// The floor's look is an illustration, an exception to DESIGN.md.
import { Canvas, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { type BoardRect, rasterize } from "./floor-raster";
import { floorCamera, onPlane, type Plane, world } from "./floor-stage";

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
}

interface FloorSceneProps {
	pieces: readonly FloorPiece[];
	/** Device px per board px, for sharp pictures at the size the floor is shown. */
	scale: number;
}

export default function FloorScene({ pieces, scale }: FloorSceneProps) {
	const camera = useMemo(() => {
		const fixed = floorCamera();
		// The floor's frame is fixed: the canvas's size changes how sharp it is, never what it shows.
		(fixed as unknown as { manual: boolean }).manual = true;
		return fixed;
	}, []);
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
			{pieces.map((piece) => <Piece key={piece.key} piece={piece} scale={scale} />)}
		</Canvas>
	);
}

interface Picture {
	texture: THREE.CanvasTexture;
	rect: BoardRect;
}

function Piece({ piece, scale }: { piece: FloorPiece; scale: number }) {
	const invalidate = useThree((state) => state.invalidate);
	const [picture, setPicture] = useState<Picture>();
	useEffect(() => {
		let current = true;
		void rasterize(piece.svg, scale).then((raster) => {
			if (!current) return;
			const texture = raster && new THREE.CanvasTexture(raster.canvas);
			if (texture) {
				texture.minFilter = THREE.LinearFilter;
				texture.magFilter = THREE.LinearFilter;
				texture.generateMipmaps = false;
			}
			setPicture(texture && raster ? { texture, rect: raster.rect } : undefined);
			invalidate();
		});
		return () => {
			current = false;
		};
	}, [piece.svg, scale, invalidate]);
	useEffect(() => () => picture?.texture.dispose(), [picture]);

	const { normal, offset } = piece.plane;
	const { x: nx, y: ny, z: nz } = normal;
	const shape = useMemo(() => picture && quad(picture.rect, { normal: new THREE.Vector3(nx, ny, nz), offset }), [picture, nx, ny, nz, offset]);
	const geometry = shape?.geometry;
	useEffect(() => () => geometry?.dispose(), [geometry]);
	const materials = useMemo(() => picture && materialsFor(picture.texture, piece.glass ?? false), [picture, piece.glass]);
	useEffect(() => () => materials?.forEach((material) => material.dispose()), [materials]);
	const [gx, gy, lift] = piece.at ?? [0, 0, 0];
	useEffect(() => invalidate(), [geometry, gx, gy, lift, invalidate]);

	if (!shape || !materials) return null;
	// Placed at its middle, so three.js blends see-through pieces back to front by where they really are.
	const position = world(gx, gy, lift).add(shape.middle);
	return (
		<group position={position}>
			{materials.map((material) => <mesh key={material.uuid} geometry={shape.geometry} material={material} />)}
		</group>
	);
}

/** A quad in a plane covering a board rectangle, around its middle. */
function quad([x, y, w, h]: BoardRect, plane: Plane): { geometry: THREE.BufferGeometry; middle: THREE.Vector3 } {
	const middle = onPlane(x + w / 2, y + h / 2, plane);
	const corners = [onPlane(x, y, plane), onPlane(x + w, y, plane), onPlane(x + w, y + h, plane), onPlane(x, y + h, plane)].map((corner) => corner.sub(middle));
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute("position", new THREE.Float32BufferAttribute(corners.flatMap((corner) => corner.toArray()), 3));
	geometry.setAttribute("uv", new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2));
	geometry.setIndex([0, 1, 2, 0, 2, 3]);
	return { geometry, middle };
}

/**
 * Glass: one see-through pass. Anything else in two passes: its solid pixels
 * write depth like any opaque thing, then its soft edges blend over whatever
 * is behind them.
 */
function materialsFor(map: THREE.Texture, glass: boolean): THREE.Material[] {
	if (glass) return [new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, transparent: true, depthWrite: false })];
	const solid = new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, alphaTest: 0.99 });
	const edges = new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, transparent: true, depthWrite: false, depthFunc: THREE.LessEqualDepth });
	// The edge pass draws only the soft pixels: the solid ones are already there.
	edges.onBeforeCompile = (shader) => {
		shader.fragmentShader = shader.fragmentShader.replace("#include <alphatest_fragment>", "#include <alphatest_fragment>\n\tif (diffuseColor.a >= 0.99) discard;");
	};
	edges.customProgramCacheKey = () => "floor-soft-edges";
	return [solid, edges];
}
