// Fork addition (Crew). Text cut to fit a frame on the floor, measured in the
// boards' own type (a canvas's measureText, cached per type and text).
import { BOARD_FONT } from "./floor-colors";

/** A frame text is set in: its room in board px, and its type. */
export interface TextFrame {
	width: number;
	px: number;
	weight: number;
}

let measurer: CanvasRenderingContext2D | null | undefined;
let measurerFont = "";
const widths = new Map<string, number>();
/** Enough for every title and bubble a floor shows; past it the cache starts over. */
const MOST_WIDTHS = 2000;

/** How wide text is set in a type, in board px; undefined where nothing can measure (no document). */
export function textWidth(text: string, { px, weight }: Pick<TextFrame, "px" | "weight">): number | undefined {
	const font = `${weight} ${px}px ${BOARD_FONT}`;
	const key = `${font}\n${text}`;
	const known = widths.get(key);
	if (known !== undefined) return known;
	if (measurer === undefined) {
		const context = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
		measurer = typeof context?.measureText === "function" ? context : null;
	}
	if (!measurer) return undefined;
	if (measurerFont !== font) {
		measurer.font = font;
		measurerFont = font;
	}
	const width = measurer.measureText(text).width;
	if (widths.size >= MOST_WIDTHS) widths.clear();
	widths.set(key, width);
	return width;
}

/** Text cut with an ellipsis to fit its frame. */
export function fitText(text: string, frame: TextFrame): string {
	const fits = (candidate: string) => (textWidth(candidate, frame) ?? 0) <= frame.width;
	if (fits(text)) return text;
	let end = text.length;
	while (end > 1 && !fits(`${text.slice(0, end).trimEnd()}…`)) end--;
	return `${text.slice(0, end).trimEnd()}…`;
}
