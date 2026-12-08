// Fork addition (Crew). Turns a piece of the boards' SVG into a picture for the
// Studio floor's scene: Chromium measures where the piece lies on the board
// and draws it, at the scale the floor is shown, into a canvas the scene uses
// as a texture. The boards' text takes the system font, as on the boards.
import { svgDataUrl } from "../../../lib/image-files";
import art from "../../../lib/studio/floor-art.json";
import { BOARD_FONT } from "../../../lib/studio/floor-colors";
import { FRAME } from "./floor-stage";

/** A rectangle on the board, in board px: x, y, width, height. */
export type BoardRect = readonly [number, number, number, number];

/** Room around a piece's own box for strokes, blurs and soft shadows. */
const MARGIN = 12;
const FONT = `<style>text{font-family:${BOARD_FONT}}</style>`;
const SVG_NS = "http://www.w3.org/2000/svg";

let measurer: SVGSVGElement | undefined;

/** Reads an SVG fragment laid out on the board (hidden), where it measures as it draws: its boxes and transforms in board px. */
export function laidOut<T>(inner: string, read: (root: SVGGElement) => T): T {
	if (!measurer) {
		measurer = document.createElementNS(SVG_NS, "svg");
		measurer.setAttribute("viewBox", `0 0 ${FRAME.width} ${FRAME.height}`);
		measurer.setAttribute("aria-hidden", "true");
		Object.assign(measurer.style, { position: "fixed", left: "0", top: "0", width: `${FRAME.width}px`, height: `${FRAME.height}px`, visibility: "hidden", pointerEvents: "none" });
		document.body.append(measurer);
	}
	measurer.innerHTML = `${art.defs}<g>${inner}</g>`;
	try {
		return read(measurer.lastElementChild as SVGGElement);
	} finally {
		measurer.innerHTML = "";
	}
}

/**
 * Where each SVG fragment draws on the board, margin included; undefined for
 * one that draws nothing. They are laid out together, each in a group of its
 * own, and measured in one layout.
 */
export function measureAll(inners: readonly string[]): Array<BoardRect | undefined> {
	if (inners.length === 0) return [];
	return laidOut(inners.map((inner) => `<g>${inner}</g>`).join(""), (root) => [...root.children].map((group) => {
		const box = (group as SVGGElement).getBBox();
		if (box.width === 0 && box.height === 0) return undefined;
		const x = Math.floor(box.x - MARGIN);
		const y = Math.floor(box.y - MARGIN);
		return [x, y, Math.ceil(box.x + box.width + MARGIN) - x, Math.ceil(box.y + box.height + MARGIN) - y] as const;
	}));
}

/** The SVG document for a fragment, cropped to a board rectangle and drawn at scale device px per board px. */
function svgDocument(inner: string, rect: BoardRect, scale: number): string {
	const [x, y, w, h] = rect;
	return `<svg xmlns="${SVG_NS}" viewBox="${x} ${y} ${w} ${h}" width="${Math.round(w * scale)}" height="${Math.round(h * scale)}">${FONT}${art.defs}${inner}</svg>`;
}

/** Draws a fragment, cropped to where it draws on the board (measureAll), at scale device px per board px. */
export async function rasterize(inner: string, rect: BoardRect, scale: number): Promise<HTMLCanvasElement> {
	const image = new Image();
	image.src = svgDataUrl(svgDocument(inner, rect, scale));
	await image.decode();
	const canvas = document.createElement("canvas");
	canvas.width = Math.round(rect[2] * scale);
	canvas.height = Math.round(rect[3] * scale);
	canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
	return canvas;
}
