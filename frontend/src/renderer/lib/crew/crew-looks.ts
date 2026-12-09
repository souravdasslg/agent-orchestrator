// Fork addition (Crew). What a crew member's character wears: its hat's shapes
// and its skin tone, shared by the crew's faces (CrewFace) and the studio floor's
// people (floor-draw). Colours are roles here; each drawing paints them (the
// faces from crew.css's tokens, the floor with the boards' own tones).
import { isBotColor, type BotCharacter } from "../bot-palette";

export type Hat = "cap" | "beret" | "goggles" | "hood" | "wizard";

/** A hat part's paint: the member's shaded colour, or the faces' ink, spark or glass. */
export type HatPaint = "shade" | "ink" | "spark" | "glass";

/** Extra paint roles used only on the PM face's glasses and pencil in CrewFace. */
export type CrewExtraPaint = HatPaint | "frame" | "pencil" | "eraser";

/** One shape of a hat on the 32-unit face, its attributes in the order drawn. */
export interface HatPart<Paint extends string = HatPaint> {
	tag: "path" | "rect" | "circle" | "ellipse";
	attrs: ReadonlyArray<readonly [name: string, value: string]>;
	paint: Paint;
	/** A shaded shape the floor draws without its light outline. */
	bare?: true;
}

export const HATS: Readonly<Record<Hat, readonly HatPart[]>> = {
	cap: [
		{ tag: "path", attrs: [["d", "M9 11.5q7-8.5 14 0z"]], paint: "shade" },
		{ tag: "rect", attrs: [["x", "7.5"], ["y", "10.6"], ["width", "17"], ["height", "1.8"], ["rx", "0.9"]], paint: "ink" },
	],
	beret: [
		{ tag: "ellipse", attrs: [["cx", "15"], ["cy", "10"], ["rx", "8.5"], ["ry", "3.6"], ["transform", "rotate(-10 15 10)"]], paint: "shade" },
		{ tag: "circle", attrs: [["cx", "13"], ["cy", "6.4"], ["r", "1.2"]], paint: "shade", bare: true },
	],
	goggles: [
		{ tag: "rect", attrs: [["x", "8"], ["y", "10.4"], ["width", "16"], ["height", "2.2"], ["rx", "1.1"]], paint: "ink" },
		{ tag: "circle", attrs: [["cx", "12.8"], ["cy", "11.5"], ["r", "2.3"]], paint: "glass" },
		{ tag: "circle", attrs: [["cx", "19.2"], ["cy", "11.5"], ["r", "2.3"]], paint: "glass" },
	],
	hood: [{ tag: "path", attrs: [["d", "M7.5 22q-1-14 8.5-14.5q9.5 .5 8.5 14.5q-1.5-8.5-8.5-8.5q-7 0-8.5 8.5z"]], paint: "shade" }],
	wizard: [
		{ tag: "path", attrs: [["d", "M8 11.5L17 0.5L24 11.5z"]], paint: "shade" },
		{ tag: "rect", attrs: [["x", "7.5"], ["y", "9.8"], ["width", "17"], ["height", "2.4"], ["rx", "1.2"]], paint: "ink" },
		{ tag: "circle", attrs: [["cx", "18.2"], ["cy", "5.6"], ["r", "1.1"]], paint: "spark" },
	],
};

/** The PM's hair, round glasses and pencil behind the ear on the 32-unit face. */
export const PM_PARTS: readonly HatPart<CrewExtraPaint>[] = [
	{ tag: "path", attrs: [["d", "M8.5 15q-0.4-7.8 7.5-8q7.9.2 7.5 8q-2.6-4.6-7.5-4.6q-4.9 0-7.5 4.6z"]], paint: "shade" },
	{ tag: "circle", attrs: [["cx", "16"], ["cy", "6.2"], ["r", "2.7"]], paint: "shade", bare: true },
	{ tag: "circle", attrs: [["cx", "13.3"], ["cy", "16.4"], ["r", "2.4"]], paint: "frame" },
	{ tag: "circle", attrs: [["cx", "18.7"], ["cy", "16.4"], ["r", "2.4"]], paint: "frame" },
	{ tag: "path", attrs: [["d", "M15.7 16.2h0.6"]], paint: "frame" },
	{ tag: "rect", attrs: [["x", "23.2"], ["y", "7.4"], ["width", "1.7"], ["height", "8"], ["rx", "0.5"], ["transform", "rotate(28 24 12)"]], paint: "pencil" },
	{ tag: "rect", attrs: [["x", "23.2"], ["y", "7.4"], ["width", "1.7"], ["height", "1.6"], ["rx", "0.5"], ["transform", "rotate(28 24 12)"]], paint: "eraser" },
];

/** A skin tone, lightest first. */
export type SkinTone = 1 | 2 | 3;

export interface CrewLook {
	hat: Hat;
	skin: SkinTone;
}

/** The Captain's look, worn by any character outside the crew's five hatted roles. */
const CAPTAIN_LOOK: CrewLook = { hat: "cap", skin: 2 };

/** Each hatted character's hat and skin tone. */
const LOOK_FOR_CHARACTER: Partial<Record<BotCharacter, CrewLook>> = {
	conductor: CAPTAIN_LOOK,
	arranger: { hat: "beret", skin: 1 },
	drummer: { hat: "goggles", skin: 3 },
	listener: { hat: "hood", skin: 1 },
	tuner: { hat: "wizard", skin: 2 },
};

/** Whether a look colour is valid for a crew member: any account palette colour or the PM's gold. */
export function isCrewColor(value: string): boolean {
	return isBotColor(value) || value === "gold";
}

/** What a character wears; a character outside the crew's five hatted roles wears the Captain's. */
export function crewLook(character: BotCharacter): CrewLook {
	return LOOK_FOR_CHARACTER[character] ?? CAPTAIN_LOOK;
}
