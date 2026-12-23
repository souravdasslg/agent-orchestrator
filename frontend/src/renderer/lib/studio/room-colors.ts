// Fork addition (Crew). Colours for the Studio's 3D people. Three.js reads no
// CSS, so the account palette's hues and crew.css's skin tones are given here
// as numbers.
import { type CrewColor, isCrewColor, parseCrewLook, type SkinTone } from "../crew/crew-looks";

/** The hues styles use for --account-color-* and --crew-gold. */
const HUES: Readonly<Record<CrewColor, number>> = { red: 25, orange: 50, amber: 85, green: 145, teal: 185, blue: 250, violet: 295, pink: 350, gold: 95 };

const SKINS: Readonly<Record<SkinTone, readonly [lightness: number, chroma: number, hue: number]>> = {
	1: [0.84, 0.06, 60],
	2: [0.7, 0.08, 55],
	3: [0.6, 0.075, 50],
	4: [0.52, 0.07, 45],
};

/** An oklch colour as the hex string canvas and Three.js both take. */
export function oklchHex(lightness: number, chroma: number, hue: number): string {
	const angle = (hue * Math.PI) / 180;
	const a = chroma * Math.cos(angle);
	const b = chroma * Math.sin(angle);
	const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
	const linear = [
		4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
		-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
		-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
	];
	const byte = (value: number) => {
		const clamped = Math.min(1, Math.max(0, value));
		return Math.round(255 * (clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055));
	};
	return `#${linear.map((value) => byte(value).toString(16).padStart(2, "0")).join("")}`;
}

export interface MemberColors {
	shirt: string;
	deep: string;
	hair: string;
	skin: string;
	/** A card on the step board. */
	paper: string;
}

export function memberColors(look: string): MemberColors {
	const { color, skin } = parseCrewLook(look);
	const known = isCrewColor(color);
	const hue = known ? HUES[color] : 0;
	const chroma = (value: number) => (known ? value : 0);
	return {
		shirt: oklchHex(0.66, chroma(0.15), hue),
		deep: oklchHex(0.36, chroma(0.08), hue),
		hair: oklchHex(0.3, chroma(0.05), hue),
		skin: oklchHex(...SKINS[skin]),
		paper: oklchHex(0.88, chroma(0.06), hue),
	};
}
