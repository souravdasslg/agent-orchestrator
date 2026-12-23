// Fork addition (Crew). How a crew member looks: a colour, a hat and a skin
// tone, read from the look token the daemon stores. The crew's faces (CrewFace)
// and the Studio's 3D people draw from the same look.
import { BOT_COLORS, isBotColor, parseBotLook, type BotCharacter } from "../bot-palette";

export const CREW_HATS = ["cap", "bun", "goggles", "wizard", "hood", "beret"] as const;
export type Hat = (typeof CREW_HATS)[number];

/** A hat part's paint: the member's shaded colour, or one of crew.css's fixed tones. */
export type HatPaint = "shade" | "ink" | "spark" | "glass" | "frame" | "pencil" | "eraser";

/** One shape of a hat on the 32-unit face, its attributes in the order drawn. */
export interface HatPart {
	tag: "path" | "rect" | "circle" | "ellipse";
	attrs: ReadonlyArray<readonly [name: string, value: string]>;
	paint: HatPaint;
}

export const HATS: Readonly<Record<Hat, readonly HatPart[]>> = {
	cap: [
		{ tag: "path", attrs: [["d", "M9 11.5q7-8.5 14 0z"]], paint: "shade" },
		{ tag: "rect", attrs: [["x", "7.5"], ["y", "10.6"], ["width", "17"], ["height", "1.8"], ["rx", "0.9"]], paint: "ink" },
	],
	beret: [
		{ tag: "ellipse", attrs: [["cx", "15"], ["cy", "10"], ["rx", "8.5"], ["ry", "3.6"], ["transform", "rotate(-10 15 10)"]], paint: "shade" },
		{ tag: "circle", attrs: [["cx", "13"], ["cy", "6.4"], ["r", "1.2"]], paint: "shade" },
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
	// Hair in a bun, round glasses and a pencil behind the ear.
	bun: [
		{ tag: "path", attrs: [["d", "M8.5 15q-0.4-7.8 7.5-8q7.9.2 7.5 8q-2.6-4.6-7.5-4.6q-4.9 0-7.5 4.6z"]], paint: "shade" },
		{ tag: "circle", attrs: [["cx", "16"], ["cy", "6.2"], ["r", "2.7"]], paint: "shade" },
		{ tag: "circle", attrs: [["cx", "13.3"], ["cy", "16.4"], ["r", "2.4"]], paint: "frame" },
		{ tag: "circle", attrs: [["cx", "18.7"], ["cy", "16.4"], ["r", "2.4"]], paint: "frame" },
		{ tag: "path", attrs: [["d", "M15.7 16.2h0.6"]], paint: "frame" },
		{ tag: "rect", attrs: [["x", "23.2"], ["y", "7.4"], ["width", "1.7"], ["height", "8"], ["rx", "0.5"], ["transform", "rotate(28 24 12)"]], paint: "pencil" },
		{ tag: "rect", attrs: [["x", "23.2"], ["y", "7.4"], ["width", "1.7"], ["height", "1.6"], ["rx", "0.5"], ["transform", "rotate(28 24 12)"]], paint: "eraser" },
	],
};

export const CREW_SKINS = [1, 2, 3, 4] as const;
/** A skin tone, lightest first. */
export type SkinTone = (typeof CREW_SKINS)[number];

/** The PM's gold, which is not in the account palette. */
export const CREW_COLORS = [...BOT_COLORS, "gold"] as const;
export type CrewColor = (typeof CREW_COLORS)[number];

export interface CrewLook {
	/** As stored: a colour this app does not know is kept. */
	color: string;
	character: BotCharacter;
	hat: Hat;
	skin: SkinTone;
}

type CharacterLook = Pick<CrewLook, "hat" | "skin">;

const CAPTAIN_LOOK: CharacterLook = { hat: "cap", skin: 2 };

/** What each character wears until the user picks something else; the rest wear the Captain's. */
const LOOK_FOR_CHARACTER: Partial<Record<BotCharacter, CharacterLook>> = {
	conductor: CAPTAIN_LOOK,
	arranger: { hat: "beret", skin: 1 },
	drummer: { hat: "goggles", skin: 4 },
	listener: { hat: "hood", skin: 1 },
	tuner: { hat: "wizard", skin: 2 },
	pianist: { hat: "bun", skin: 3 },
};

/** Whether a look colour is valid for a crew member: any account palette colour or the PM's gold. */
export function isCrewColor(value: string): value is CrewColor {
	return isBotColor(value) || value === "gold";
}

/**
 * Reads "colour.character", with ".hat.skin" after it once the user has picked
 * them ("teal.listener.beret.2"). The daemon keeps the token as it is.
 */
export function parseCrewLook(token: string): CrewLook {
	const [color = "", character = "", hat, skin] = token.split(".");
	const base = parseBotLook(`${color}.${character}`);
	const worn = LOOK_FOR_CHARACTER[base.character] ?? CAPTAIN_LOOK;
	return {
		color,
		character: base.character,
		hat: CREW_HATS.find((each) => each === hat) ?? worn.hat,
		skin: CREW_SKINS.find((tone) => String(tone) === skin) ?? worn.skin,
	};
}

export function crewLookToken({ color, character, hat, skin }: CrewLook): string {
	const worn = LOOK_FOR_CHARACTER[character] ?? CAPTAIN_LOOK;
	const plain = `${color}.${character}`;
	return worn.hat === hat && worn.skin === skin ? plain : `${plain}.${hat}.${skin}`;
}
