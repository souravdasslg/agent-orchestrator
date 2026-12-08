// Fork addition (Crew). The Studio floor's live drawing: the pieces that
// depend on who is on the crew and what they are doing, drawn as SVG strings
// the way the boards' generator draws them (canvas-src floor.py, studio.py
// and edge.py), so the app's floor matches the approved boards to the
// character. Every number prints as Python prints it; floor-draw.cases.json
// holds the generator's own output for the test to compare against.
import type { CrewMember } from "../../types/crew";
import { type BotColor, isBotColor, parseBotLook } from "../bot-palette";
import { DEFAULT_CREW } from "../crew/crew-fixtures";
import boards from "./floor-boards.json";
import { type GridPoint, iso, type Pose } from "./floor-layout";

// ---------------------------------------------------------------- numbers as Python prints them

/**
 * f"{value:.{digits}f}": the value's exact binary value rounded to digits
 * decimals. toFixed rounds the same way except at an exact tie, which it
 * rounds away from zero and Python to the even digit. A tie at d decimals is
 * a value whose double times 2^(d+1) is an odd integer.
 */
export function fixed(value: number, digits: number): string {
	const size = Math.abs(value);
	const sign = value < 0 || Object.is(value, -0) ? "-" : "";
	const halves = size * 2 ** (digits + 1);
	if (!Number.isInteger(halves) || halves % 2 === 0) return sign + size.toFixed(digits);
	const below = Math.floor(size * 10 ** digits);
	const units = String(below % 2 === 0 ? below : below + 1).padStart(digits + 1, "0");
	return sign + (digits ? `${units.slice(0, -digits)}.${units.slice(-digits)}` : units);
}

/** round(value, digits): the double nearest the value printed to digits decimals. */
export function pyRound(value: number, digits: number): number {
	return Number(fixed(value, digits));
}

/** A Python float as a bare {value} prints it: a whole number keeps its ".0". */
export function pyFloat(value: number): string {
	if (Object.is(value, -0)) return "-0.0";
	return Number.isInteger(value) ? `${value}.0` : String(value);
}

const f0 = (value: number) => fixed(value, 0);
const f1 = (value: number) => fixed(value, 1);

/** Text from live data (titles, names, ids) made safe inside SVG markup and attribute values. */
export function escapeXml(text: string): string {
	return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// ---------------------------------------------------------------- colours

export const INK = "oklch(0.24 0.02 280)";
export const FG = "#f6f5f4";
export const MUTED = "#a9a8a5";
export const BLUE = "#60a5fa";
export const AMBER = "#f59e0b";
export const GREEN = "#4ade80";
export const PAPER = "#f2eee4";
export const PAPER_INK = "#2b2a33";

/** A member's darkest tone: hair, trousers, the collar. */
export const dark = (hue: number) => `oklch(0.3575 0.0825 ${hue})`;
/** A member's shirt. */
export const mid = (hue: number) => `oklch(0.65 0.15 ${hue})`;
/** The shirt's shaded side. */
export const shade = (hue: number) => `oklch(0.55 0.14 ${hue})`;
/** A member's sticky note on the task wall. */
export const pastel = (hue: number) => `oklch(0.86 0.07 ${hue})`;

// ---------------------------------------------------------------- bodies

/** The six hair shapes the boards draw, each named for the member who wears it. */
export type HairShape = "captain" | "designer" | "builder" | "qa" | "reviewer" | "pm";

/** How a member looks on the floor. */
export interface FloorBody {
	/** The hue of their hair and clothes, in degrees of oklch. */
	hue: number;
	hair: HairShape;
	/** Their skin colour, a CSS colour. */
	skin: string;
}

/**
 * A member as the floor draws them. The id names the eyes' blink class
 * (fl-blink-<id>) and picks the Designer's and QA's own desk things; the
 * name labels a faded face.
 */
export interface FloorMember {
	id: string;
	name: string;
	body: FloorBody;
}

/** The boards' six members; a member the user adds wears one of their hair shapes. */
export const FLOOR_BODIES: Readonly<Record<HairShape, FloorBody>> = {
	captain: { hue: 295, hair: "captain", skin: "oklch(0.7 0.08 55)" },
	designer: { hue: 350, hair: "designer", skin: "oklch(0.84 0.06 60)" },
	builder: { hue: 55, hair: "builder", skin: "oklch(0.52 0.07 45)" },
	qa: { hue: 185, hair: "qa", skin: "oklch(0.84 0.06 60)" },
	reviewer: { hue: 145, hair: "reviewer", skin: "oklch(0.7 0.08 55)" },
	pm: { hue: 95, hair: "pm", skin: "oklch(0.6 0.075 50)" },
};

/** The Captain the boards draw at an island's head. */
export const BOARD_CAPTAIN: FloorMember = { id: "captain", name: "Captain", body: FLOOR_BODIES.captain };

const HAIR: Readonly<Record<HairShape, string>> = {
	captain: '<path d="M9 11.5q7-8.5 14 0z" fill="{d}" stroke="rgba(255,255,255,0.16)" stroke-width="0.6"></path><rect x="7.5" y="10.6" width="17" height="1.8" rx="0.9" fill="{ink}"></rect>',
	designer: '<ellipse cx="15" cy="10" rx="8.5" ry="3.6" transform="rotate(-10 15 10)" fill="{d}" stroke="rgba(255,255,255,0.16)" stroke-width="0.6"></ellipse><circle cx="13" cy="6.4" r="1.2" fill="{d}"></circle>',
	builder: '<rect x="8" y="10.4" width="16" height="2.2" rx="1.1" fill="{ink}"></rect><circle cx="12.8" cy="11.5" r="2.3" fill="oklch(0.86 0.07 220)" stroke="{ink}" stroke-width="1.2"></circle><circle cx="19.2" cy="11.5" r="2.3" fill="oklch(0.86 0.07 220)" stroke="{ink}" stroke-width="1.2"></circle>',
	qa: '<path d="M7.5 22q-1-14 8.5-14.5q9.5 .5 8.5 14.5q-1.5-8.5-8.5-8.5q-7 0-8.5 8.5z" fill="{d}" stroke="rgba(255,255,255,0.16)" stroke-width="0.6"></path>',
	reviewer: '<path d="M8 11.5L17 0.5L24 11.5z" fill="{d}" stroke="rgba(255,255,255,0.16)" stroke-width="0.6"></path><rect x="7.5" y="9.8" width="17" height="2.4" rx="1.2" fill="{ink}"></rect><circle cx="18.2" cy="5.6" r="1.1" fill="oklch(0.9 0.14 95)"></circle>',
	pm: '<path d="M8.5 15q-0.4-7.8 7.5-8q7.9.2 7.5 8q-2.6-4.6-7.5-4.6q-4.9 0-7.5 4.6z" fill="{d}" stroke="rgba(255,255,255,0.16)" stroke-width="0.6"></path><circle cx="16" cy="6.2" r="2.7" fill="{d}"></circle><circle cx="13.3" cy="16.4" r="2.4" fill="none" stroke="{ink}" stroke-width="0.9"></circle><circle cx="18.7" cy="16.4" r="2.4" fill="none" stroke="{ink}" stroke-width="0.9"></circle><path d="M15.7 16.2h0.6" stroke="{ink}" stroke-width="0.9"></path><g transform="rotate(28 24 12)"><rect x="23.2" y="7.4" width="1.7" height="8" rx="0.5" fill="#f2eee4"></rect><rect x="23.2" y="7.4" width="1.7" height="1.6" rx="0.5" fill="oklch(0.75 0.13 350)"></rect></g>',
};

/** The account palette's hues, as styles/tokens.css defines --account-color-*: the colours a member's look can take. */
export const BOT_COLOR_HUE: Readonly<Record<BotColor, number>> = { red: 25, orange: 55, amber: 85, green: 145, teal: 185, blue: 250, violet: 295, pink: 350 };

/** Which default member each character belongs to, from the daemon's defaults (conductor: the Captain, arranger: the Designer, ...). */
const DEFAULT_FOR_CHARACTER: ReadonlyMap<string, HairShape> = new Map(
	DEFAULT_CREW.flatMap((member) => (member.id in FLOOR_BODIES ? [[parseBotLook(member.look).character, member.id as HairShape] as const] : [])),
);

/**
 * A member's floor body from their look token ("colour.character"). The
 * character picks the hair and skin of the default member who has it, as the
 * crew's faces do; a character no default member has wears the Captain's. The
 * colour picks the hue from the account palette; a colour the palette lacks
 * keeps that default member's own hue. So the five defaults' looks give the
 * boards' five bodies exactly. No look gives the PM's body: the app has no PM.
 */
export function floorBody(look: string): FloorBody {
	const { color, character } = parseBotLook(look);
	const base = FLOOR_BODIES[DEFAULT_FOR_CHARACTER.get(character) ?? "captain"];
	return { hue: isBotColor(color) ? BOT_COLOR_HUE[color] : base.hue, hair: base.hair, skin: base.skin };
}

/** A crew member as the floor draws them. */
export function floorMember(member: Pick<CrewMember, "id" | "name" | "look">): FloorMember {
	return { id: member.id, name: member.name, body: floorBody(member.look) };
}


// ---------------------------------------------------------------- geometry

const U = boards.projection.unitX;
/** The first row's desks: their back edge. */
const EDGE = boards.islands[0].edge;
const DESK_W = boards.desk.width;
const DESK_D = boards.desk.depth;

/** A grid point (and height) on the board, as a pixel. */
function at(gx: number, gy: number, z = 0): GridPoint {
	return iso([gx, gy], z);
}

function pts(points: readonly GridPoint[]): string {
	return points.map(([x, y]) => `${f1(x)},${f1(y)}`).join(" ");
}

function poly(points: readonly GridPoint[], fill: string, extra = ""): string {
	return `<polygon points="${pts(points)}" fill="${fill}"${extra}></polygon>`;
}

/** An iso box over gx a..a+w, gy b..b+d, from z up h px. left: the face toward +gy, right: toward +gx. */
function box(a: number, b: number, w: number, d: number, h: number, [top, left, right]: readonly [string, string, string], z = 0): string {
	const t = [at(a, b, z + h), at(a + w, b, z + h), at(a + w, b + d, z + h), at(a, b + d, z + h)];
	const l = [at(a, b + d, z + h), at(a + w, b + d, z + h), at(a + w, b + d, z), at(a, b + d, z)];
	const r = [at(a + w, b, z + h), at(a + w, b + d, z + h), at(a + w, b + d, z), at(a + w, b, z)];
	return `<g>${poly(l, left)}${poly(r, right)}${poly(t, top)}</g>`;
}

/** A closed path through points with rounded corners (r: the share of each side a corner's curve takes). */
function roundedPath(points: readonly GridPoint[], r = 0.3): string {
	const n = points.length;
	const d = points.map((p1, i) => {
		const p0 = points[(i - 1 + n) % n];
		const p2 = points[(i + 1) % n];
		const a = [p1[0] + (p0[0] - p1[0]) * r, p1[1] + (p0[1] - p1[1]) * r];
		const b = [p1[0] + (p2[0] - p1[0]) * r, p1[1] + (p2[1] - p1[1]) * r];
		return `${i === 0 ? "M" : "L"}${f1(a[0])} ${f1(a[1])} Q${f1(p1[0])} ${f1(p1[1])} ${f1(b[0])} ${f1(b[1])}`;
	});
	return `${d.join(" ")} Z`;
}

// ---------------------------------------------------------------- people

/** A member's head, centred at (cx, cy), at scale s. */
export function head(member: FloorMember, cx: number, cy: number, s = 1.45): string {
	const { hue, hair, skin } = member.body;
	const eyes = `<g class="fl-blink-${escapeXml(member.id)}"><circle cx="13.3" cy="16.4" r="1" fill="${INK}"></circle><circle cx="18.7" cy="16.4" r="1" fill="${INK}"></circle></g>`;
	const mouth = `<path d="M14 19.4q2 1.4 4 0" fill="none" stroke="${INK}" stroke-width="0.9"></path>`;
	const hairShape = HAIR[hair].replaceAll("{d}", dark(hue)).replaceAll("{ink}", INK);
	return `<g transform="translate(${f1(cx - 16 * s)} ${f1(cy - 16 * s)}) scale(${pyFloat(s)})"><circle cx="16" cy="16" r="7.5" fill="${skin}"></circle>${eyes}${mouth}${hairShape}</g>`;
}

/** Things a member can hold: drawn at their hands, {y} their hip's height. */
export const CLIPBOARD = '<g transform="translate(-6 {y})"><rect x="-4" y="-36" width="17" height="23" rx="2.5" fill="#2a2731"></rect><rect x="-2.5" y="-34" width="14" height="18" rx="1" fill="#bcd6ff"></rect><path d="M-0.5 -30h9M-0.5 -26.5h6M-0.5 -23h9M-0.5 -19.5h5" stroke="#4a6aa0" stroke-width="1.1" stroke-linecap="round"></path></g>';
export const PLAN_HELD = `<g transform="translate(0 {y})"><rect x="-16" y="-44" width="32" height="24" rx="2" fill="${PAPER}"></rect><path d="M-11 -38h16M-11 -33h22M-11 -28h12" stroke="#9a948a" stroke-width="1.4" stroke-linecap="round"></path></g>`;
/** A hand-drawn apple with a leaf and no bite: the mark on every laptop lid (about 11 x 12). */
const APPLE = '<path d="M5.2 3.3C3.9 2.3 1.2 2.4 0.6 5.2C0.1 8 1.9 11.4 3.9 11.6C4.6 11.7 4.9 11.2 5.5 11.2C6.2 11.2 6.4 11.7 7.2 11.6C9.2 11.2 10.7 7.9 10.2 5.3C9.6 2.5 6.8 2.2 5.2 3.3Z" stroke-width="0.5" stroke-linejoin="round"></path>'
	+ '<path d="M5.3 3.2C5.4 2.2 5.7 1.4 6.3 0.7" fill="none" stroke-width="0.9" stroke-linecap="round"></path>'
	+ '<path d="M6.1 1.8C6.8 0.4 8.7 -0.1 9.6 0.4C9.1 1.7 7.5 2.4 6.1 1.8Z" stroke-width="0.4" stroke-linejoin="round"></path>';
/** A laptop on the lap. */
export const BOOK = '<g transform="translate(0 {y})"><path d="M-15 0 L15 0 L13 -4 L-13 -4 Z" fill="#b9b6bf"></path><path d="M-12 -4 L12 -4 L10 -21 L-10 -21 Z" fill="#d7d4dc"></path>'
	+ `<circle cx="0" cy="-12.5" r="6" fill="#ffffff" opacity="0.28"></circle><g transform="translate(-4 -17.6) scale(0.75)" fill="#fbfaff" stroke="#fbfaff">${APPLE}</g></g>`;
export const MUG = '<g transform="translate(10 {y})"><rect x="-4" y="-31" width="8" height="8" rx="2" fill="#e9e4d6"></rect><path d="M4 -29.5 q3 0 3 2.4 q0 2.4 -3 2.4" fill="none" stroke="#e9e4d6" stroke-width="1.3"></path></g>';
export const OPEN_BOOK = '<g transform="translate(0 {y})"><path d="M-10 -31 L0 -28 L10 -31 L10 -20 L0 -17 L-10 -20 Z" fill="#f2eee4"></path>'
	+ '<path d="M0 -28 V-17 M-7 -27.5 L-2 -26 M-7 -24.5 L-2 -23 M2 -26 L7 -27.5 M2 -23 L7 -24.5" stroke="#bdb6a8" stroke-width="0.9"></path></g>';

export interface PersonOptions {
	/** Classes on the outer and inner groups, for whatever moves or shows the member. */
	cls?: string;
	innerCls?: string;
	/** A thing held: one of the props above. */
	holding?: string;
}

/** A member with their seat (sitting) or feet (standing) at board pixel (x, y). */
export function person(member: FloorMember, x: number, y: number, pose: Pose = "sit", { cls = "", innerCls = "", holding = "" }: PersonOptions = {}): string {
	const { hue } = member.body;
	const hip = pose === "stand" ? 18 : 0;
	const parts: string[] = [];
	if (pose === "stand") {
		parts.push('<ellipse cx="0" cy="0" rx="15" ry="6" fill="rgba(0,0,0,0.32)"></ellipse>');
		parts.push(`<rect x="-9" y="-19" width="7.5" height="19" rx="3" fill="${dark(hue)}"></rect><rect x="1.5" y="-19" width="7.5" height="19" rx="3" fill="${dark(hue)}"></rect>`);
	}
	const t = -hip - 41;
	parts.push(`<path d="M-14,${-hip - 29} Q-14,${t} -3,${t} H3 Q14,${t} 14,${-hip - 29} V${-hip} H-14 Z" fill="${mid(hue)}"></path>`);
	parts.push(`<path d="M5,${t + 0.5} Q14,${t + 1} 14,${-hip - 29} V${-hip} H5 Z" fill="${shade(hue)}" opacity="0.75"></path>`);
	parts.push(`<path d="M-4,${t} L0,${t + 6} L4,${t} Z" fill="${dark(hue)}"></path>`);
	parts.push(head(member, 0, -hip - 54));
	if (holding) parts.push(holding.replaceAll("{y}", String(-hip)));
	const c = cls ? ` class="${cls}"` : "";
	const ic = innerCls ? ` class="${innerCls}"` : "";
	return `<g transform="translate(${f1(x)} ${f1(y)})"><g${c}><g${ic}>${parts.join("")}</g></g></g>`;
}

/** The middle of a member's keyboard: straight in front of their seat at a desk whose back edge is edge. */
export function deskSpot(gx: number, edge = EDGE): GridPoint {
	return [gx, edge + 0.3];
}

/**
 * Two hands either side of a keyboard centred at grid (cx, cy), drawn behind
 * the lid so the far hand hides. cls (with "t", typing) adds the hands' own
 * classes; facing gx is the Captain's sideways desk.
 */
export function handsAt(cx: number, cy: number, member: FloorMember, cls = "", facing: "gy" | "gx" = "gy"): string {
	return ([[-1, "fl-hl"], [1, "fl-hr"]] as const).map(([side, hand]) => {
		const u = side * 0.37;
		const [x, y] = facing === "gy" ? at(cx + u, cy + 0.02, 23) : at(cx + 0.02, cy - u, 23);
		const c = cls ? ` class="${hand} ${cls}"` : "";
		return `<ellipse cx="${f1(x)}" cy="${f1(y)}" rx="4" ry="2.6" fill="${member.body.skin}"${c}></ellipse>`;
	}).join("");
}

/** Two hands at the keyboard of the member's desk at gx (edge: the desk's back edge). */
export function hands(gx: number, edge: number, member: FloorMember, cls = ""): string {
	const [cx, cy] = deskSpot(gx, edge);
	return handsAt(cx, cy, member, cls);
}

// ---------------------------------------------------------------- chairs, desks, laptops

const CH_TOP = "#615b6d";
const CH_SIDE = "#423d4b";
const CH_BACK = "#4a4555";
const CH_MESH = "#5b5567";
const CH_METAL = "#2a2731";
const WOOD = ["#a88462", "#87684b", "#73573e"] as const;
const LEG = ["#625d70", "#535061", "#48445a"] as const;
const PANEL = ["#3b3745", "#3a3644", "#322f3b"] as const;

/**
 * An office chair: a five-star base on casters, a gas post, a cushioned seat
 * and a mesh back. facing: the way its sitter looks (gy at the desks, -gy
 * with its back to you, gx at the Captain's desk).
 */
export function chair(gx: number, gy: number, facing: "gy" | "-gy" | "gx" = "gy"): string {
	const [hx, hy] = at(gx, gy, 6);
	const legs: string[] = [];
	for (let k = 0; k < 5; k += 1) {
		const t = (90 + 72 * k) * (Math.PI / 180);
		const [x1, y1] = at(gx + 0.25 * Math.cos(t), gy + 0.25 * Math.sin(t), 3);
		legs.push(`<path d="M${f1(hx)} ${f1(hy)} L${f1(x1)} ${f1(y1)}" stroke="${CH_METAL}" stroke-width="2.6" stroke-linecap="round"></path><ellipse cx="${f1(x1)}" cy="${f1(y1 + 1.6)}" rx="2.1" ry="1.4" fill="#1c1a20"></ellipse>`);
	}
	const top = at(gx, gy, 16)[1];
	const post = `<rect x="${f1(hx - 1.7)}" y="${f1(top)}" width="3.4" height="${f1(hy - top)}" rx="1" fill="#57525f"></rect>`;
	const square = (z: number) => [at(gx - 0.24, gy - 0.23, z), at(gx + 0.24, gy - 0.23, z), at(gx + 0.24, gy + 0.23, z), at(gx - 0.24, gy + 0.23, z)];
	const seat = `<path d="${roundedPath(square(15), 0.28)}" fill="${CH_SIDE}"></path><path d="${roundedPath(square(19.5), 0.28)}" fill="${CH_TOP}"></path>`;
	const w = 0.44 * U;
	let matrix: string;
	let spineAt: [number, number];
	if (facing === "gx") {
		const [x, y] = at(gx - 0.27, gy + 0.22, 47);
		matrix = `matrix(1 -0.5 0 1 ${f1(x)} ${f1(y)})`;
		spineAt = [gx - 0.25, gy];
	} else {
		const backGy = facing === "gy" ? gy - 0.27 : gy + 0.27;
		const [x, y] = at(gx - 0.22, backGy, 47);
		matrix = `matrix(1 0.5 0 1 ${f1(x)} ${f1(y)})`;
		spineAt = [gx, backGy + (facing === "gy" ? 0.02 : -0.02)];
	}
	const back = `<g transform="${matrix}"><rect x="0" y="0" width="${f1(w)}" height="25" rx="6" fill="${CH_BACK}"></rect>`
		+ `<rect x="2.6" y="2.6" width="${f1(w - 5.2)}" height="17" rx="4.5" fill="${CH_MESH}"></rect><path d="M5 1.6 H${f1(w - 5)}" stroke="#ffffff" stroke-opacity="0.13" stroke-width="1"></path></g>`;
	const [sx, sy0] = at(...spineAt, 17);
	const sy1 = at(...spineAt, 24)[1];
	const spine = `<rect x="${f1(sx - 1.6)}" y="${f1(sy1)}" width="3.2" height="${f1(sy0 - sy1)}" fill="#46414f"></rect>`;
	if (facing === "-gy") return legs.join("") + post + seat + spine + back;
	return back + spine + legs.join("") + post + seat;
}

/**
 * One desk over gx a..a+w, gy b..b+d: a wood top on two panel legs, a modesty
 * panel on the side away from its owner, and its shadow. sideways: the
 * Captain's desk at an island's head, its owner looking along gx.
 */
export function desk(a: number, b: number, w: number, d: number, sideways = false): string {
	const out = [poly([at(a - 0.03, b + 0.06), at(a + w + 0.07, b + 0.06), at(a + w + 0.07, b + d + 0.09), at(a - 0.03, b + d + 0.09)], "rgba(0,0,0,0.24)")];
	if (sideways) {
		out.push(box(a + 0.07, b + 0.04, w - 0.14, 0.07, 19, LEG));
		out.push(box(a + 0.07, b + d - 0.11, w - 0.14, 0.07, 19, LEG));
		out.push(box(a + w - 0.17, b + 0.11, 0.04, d - 0.22, 12, PANEL, 6));
	} else {
		out.push(box(a + 0.04, b + 0.07, 0.07, d - 0.14, 19, LEG));
		out.push(box(a + w - 0.11, b + 0.07, 0.07, d - 0.14, 19, LEG));
		out.push(box(a + 0.11, b + d - 0.17, w - 0.22, 0.04, 12, PANEL, 6));
	}
	out.push(box(a, b, w, d, 3, WOOD, 19));
	return out.join("");
}

/** The apple mark at (x, y), at scale s. */
export function apple(x: number, y: number, s = 1.0, fill = "#fbfaff", opacity = 1.0): string {
	return `<g transform="translate(${f1(x)} ${f1(y)}) scale(${pyFloat(s)})" fill="${fill}" stroke="${fill}" opacity="${pyFloat(opacity)}">${APPLE}</g>`;
}

const LID = "#d4d1da";
const LID_HINGE = "#aeabb6";
const DECK = "#c9c6cf";
const DECK_SIDE = "#8c8995";

export interface LaptopOptions {
	/** dim (on), off, or a class that animates the apple's glow (the boards' "<prefix>-glow" while its owner types). */
	glow?: string;
	/** Shut: waiting for its owner. */
	closed?: boolean;
	/** The way the lid's back looks: gy on the islands and the meeting table, gx on the Captain's sideways desk. */
	facing?: "gy" | "gx";
	/** Drawn on the keyboard, behind the lid: its owner's hands. Not drawn when shut. */
	under?: string;
}

/** A laptop with its keyboard centred at grid (gx, gy), seen from across the desk: a silver lid and a glowing hand-drawn apple. */
export function laptop(gx: number, gy: number, { glow = "dim", closed = false, facing = "gy", under = "" }: LaptopOptions = {}): string {
	const z = 22;
	const sgn = facing === "gy" ? 1 : -1;
	const p = (u: number, n: number, zz: number) => (facing === "gy" ? at(gx + u, gy + n, zz) : at(gx + n, gy - u, zz));
	const hu = 0.31;
	const hn = 0.2;
	const lw = hu * 2 * U;
	const slab = (zz: number, fill: string) => `<path d="${roundedPath([p(-hu, -hn, zz), p(hu, -hn, zz), p(hu, hn, zz), p(-hu, hn, zz)], 0.12)}" fill="${fill}"></path>`;
	if (closed) {
		const [x, y] = p(-hu, -hn, z + 3.2);
		return `<g>${slab(z, DECK_SIDE)}${slab(z + 3.2, LID)}<g transform="matrix(1 ${pyFloat(0.5 * sgn)} ${-sgn} 0.5 ${f1(x)} ${f1(y)})">`
			+ `${apple(lw / 2 - 4.7, hn * U - 5, 0.85, "#f3f1f6", 0.8)}</g></g>`;
	}
	const [x, y] = p(-hu, hn - 0.07, z + 20.6);
	let halo = "";
	let mark: string;
	if (glow === "off") {
		mark = apple(lw / 2 - 5.4, 3.4, 1.0, "#eceaf0", 0.6);
	} else {
		const hc = glow !== "dim" ? ` class="${glow}"` : ' opacity="0.24"';
		halo = `<g${hc}><circle cx="${f1(lw / 2)}" cy="9.2" r="8.5" fill="#ffffff" fill-opacity="0.4"></circle><circle cx="${f1(lw / 2)}" cy="9.2" r="5" fill="#ffffff" fill-opacity="0.7"></circle></g>`
			+ `<path d="M2.5 -0.9 H${f1(lw - 2.5)}" stroke="#b9d3ff" stroke-opacity="0.45" stroke-width="1.3" stroke-linecap="round"></path>`;
		mark = apple(lw / 2 - 5.4, 3.4);
	}
	const lid = `<g transform="matrix(1 ${pyFloat(0.5 * sgn)} ${fixed(-0.177 * sgn, 3)} 1.088 ${f1(x)} ${f1(y)})"><rect x="0" y="0" width="${f1(lw)}" height="19" rx="2.2" fill="${LID}"></rect>`
		+ `<rect x="0" y="16.4" width="${f1(lw)}" height="2.6" fill="${LID_HINGE}"></rect><rect x="0.6" y="0.6" width="${f1(lw - 1.2)}" height="17.4" rx="1.8" fill="none" stroke="#ffffff" stroke-opacity="0.35" stroke-width="0.6"></rect>`
		+ `${halo}${mark}</g>`;
	return `<g>${slab(z, DECK_SIDE)}${slab(z + 1.6, DECK)}${under}${lid}</g>`;
}

// ---------------------------------------------------------------- islands from a seat list

/** An island's place: the near corner (gx) of its Captain's head desk, and its desks' back edge (gy). */
export type IslandRow = readonly [corner: number, edge: number];

/** The centre (gx) of an island's desk index: past the head desk's corner, then one desk and its gap apart. */
export function seatGx(corner: number, index: number): number {
	return pyRound(corner + boards.desk.firstOffset + boards.desk.step * index, 2);
}

/** The Captain's chair at the island's head. */
export function headChair([corner, edge]: IslandRow): GridPoint {
	return [pyRound(corner - 0.28, 2), pyRound(edge + 0.65, 2)];
}

/** The keyboard of the Captain's laptop at the island's head. */
export function headLaptop([corner, edge]: IslandRow): GridPoint {
	return [pyRound(corner + 0.32, 2), pyRound(edge + 0.65, 2)];
}

/** A member's chair behind their desk at gx. */
export function chairOf(gx: number, edge: number): GridPoint {
	return [gx, pyRound(edge - boards.desk.chairBehind, 2)];
}

/** The Designer's swatches, fanned out on their desk at gx. */
export function swatches(gx: number, edge: number): string {
	const [x, y] = at(gx - 0.27, edge + 0.85, 22);
	const fan = ([["oklch(0.75 0.13 350)", -30], ["oklch(0.8 0.1 185)", -10], ["oklch(0.88 0.12 95)", 10], ["oklch(0.35 0.02 280)", 30]] as const)
		.map(([c, rr]) => `<rect x="-3" y="-16" width="6" height="16" rx="1.5" fill="${c}" transform="rotate(${rr})"></rect>`).join("");
	return `<g transform="translate(${f1(x)} ${f1(y)})">${fan}<circle cx="0" cy="0" r="2" fill="#6b6672"></circle></g>`;
}

/** QA's jar with a bug in it, on their desk at gx; its bug crawls with the class <a>-bug. */
export function bugJar(a: string, gx: number, edge: number): string {
	const [x, y] = at(gx - 0.26, edge + 0.82, 22);
	return `<g transform="translate(${f1(x)} ${f1(y)})"><rect x="-8" y="-20" width="16" height="20" rx="4" fill="rgba(220,235,255,0.18)" stroke="rgba(220,235,255,0.45)" stroke-width="1"></rect>`
		+ `<rect x="-9" y="-23" width="18" height="4" rx="1.5" fill="#6b6672"></rect><g class="${a}-bug"><ellipse cx="0" cy="-8" rx="3" ry="2.2" fill="#2b2a33"></ellipse>`
		+ '<path d="M-3 -9 l-3 -2 M-3 -7 l-3 2 M3 -9 l3 -2 M3 -7 l3 2" stroke="#2b2a33" stroke-width="0.9"></path></g></g>';
}

/** The pen: whoever holds it may change the job's files. */
export function penObject(cls = ""): string {
	const c = cls ? ` class="${cls}"` : "";
	return `<g${c}><circle cx="0" cy="0" r="13" fill="#fffaf0" opacity="0.14"></circle><circle cx="0" cy="0" r="7" fill="#fffaf0" opacity="0.18"></circle>`
		+ '<g transform="rotate(-40)"><rect x="-9" y="-2.2" width="15" height="4.4" rx="1.2" fill="#fbf8f1"></rect><path d="M6 -2.2 L11 0 L6 2.2 Z" fill="#d9cfbd"></path><rect x="-9" y="-2.2" width="3" height="4.4" rx="1" fill="#c9c2d6"></rect></g></g>';
}

/** Where the pen lies on the holder's desk at gx, in front of their laptop, in board px. */
export function penSpot(gx: number, edge: number, z = 30): GridPoint {
	return at(gx + 0.28, edge + 0.85, z);
}

/** The pen on the holder's desk at gx. */
export function penAt(gx: number, edge: number, z = 30): string {
	const [x, y] = penSpot(gx, edge, z);
	return `<g transform="translate(${f1(x)} ${f1(y)})">${penObject()}</g>`;
}

/** The Captain's mug on the island's head desk, in the Captain's colour. */
export function mugAt(corner: number, edge: number, hue = FLOOR_BODIES.captain.hue): string {
	const [x, y] = at(corner + 0.57, edge + 1.02, 22);
	return `<g transform="translate(${f1(x)} ${f1(y)})"><rect x="-4" y="-8" width="8" height="8" rx="2" fill="${mid(hue)}"></rect><path d="M4 -6.5 q3.5 0 3.5 2.6 q0 2.6 -3.5 2.6" fill="none" stroke="${mid(hue)}" stroke-width="1.4"></path></g>`;
}

export interface SeatIslandOptions {
	/** Members sitting at the island now (ids). */
	here?: readonly string[];
	/** Of those, the ones typing: their hands move and their apple glows. */
	typing?: readonly string[];
	/** The Captain's head desk: with the Captain at it, waiting while they are away, or none. */
	head?: "here" | "away" | null;
	/** Desks whose member is in the lounge with their laptop (ids): no laptop on the desk. */
	empty?: readonly string[];
	/** Who holds the pen (an id): it lies on their desk. A holder without a desk here draws no pen. */
	pen?: string | null;
	/** The pendant lamps' pool of light along the island. */
	pool?: boolean;
	/** The member at the head desk: the boards' Captain unless the crew's Captain looks different. */
	captain?: FloorMember;
	/** A class on each sitter that moves them as a whole, by id: a jump when the job ships. */
	moves?: Readonly<Record<string, string>>;
}

/**
 * One job's island: the Captain's head desk, then a desk per member in
 * roster order. Members not here are at another job: their laptops wait
 * open. a: the class prefix for the glow and the bug's crawl.
 */
export function seatIsland(a: string, row: IslandRow, members: readonly FloorMember[], options: SeatIslandOptions = {}): string {
	const { here = [], typing = [], head: headDesk = "here", empty = [], pen = null, pool = false, captain = BOARD_CAPTAIN, moves = {} } = options;
	const cls = (memberId: string) => (moves[memberId] ? { cls: moves[memberId] } : {});
	const [corner, edge] = row;
	const seats = members.map((member, index) => ({ member, gx: seatGx(corner, index) }));
	const out: string[] = [];
	if (headDesk) {
		const [hx, hy] = headChair(row);
		const [lx, ly] = headLaptop(row);
		const sitter = headDesk === "here" ? person(captain, ...at(hx, hy), "sit", cls(captain.id)) : "";
		const under = headDesk === "here" ? handsAt(lx, ly, captain, "", "gx") : "";
		out.push(chair(hx, hy, "gx") + sitter + desk(corner, pyRound(edge + 0.1, 2), 0.78, 1.1, true) + laptop(lx, ly, { facing: "gx", under }) + mugAt(corner, edge, captain.body.hue));
	}
	out.push(...seats.map(({ gx }) => chair(...chairOf(gx, edge))));
	out.push(...seats.filter(({ member }) => here.includes(member.id)).map(({ member, gx }) => person(member, ...at(...chairOf(gx, edge)), "sit", cls(member.id))));
	out.push(...seats.map(({ gx }) => desk(pyRound(gx - DESK_W / 2, 2), edge, DESK_W, DESK_D)));
	if (pool) {
		const [x, y] = at(seatGx(corner, 2), edge + DESK_D / 2, 22);
		out.push(`<ellipse cx="${f1(x)}" cy="${f1(y)}" rx="165" ry="36" transform="rotate(26.57 ${f1(x)} ${f1(y)})" fill="url(#${a}-pool)"></ellipse>`);
	}
	for (const { member, gx } of seats) {
		const isHere = here.includes(member.id);
		if (!empty.includes(member.id)) {
			let under = "";
			let glow = "dim";
			if (isHere) {
				const types = typing.includes(member.id);
				const h = hands(gx, edge, member, types ? "t" : "");
				under = types ? `<g class="fl-type">${h}</g>` : h;
				glow = types ? `${a}-glow` : "dim";
			}
			out.push(laptop(...deskSpot(gx, edge), { glow, under }));
		}
		if (isHere && member.id === "designer") out.push(swatches(gx, edge));
		if (isHere && member.id === "qa") out.push(bugJar(a, gx, edge));
	}
	const holder = pen ? seats.find(({ member }) => member.id === pen) : undefined;
	if (holder) out.push(penAt(holder.gx, edge));
	return out.join("");
}

// ---------------------------------------------------------------- pendant lamps

/**
 * A pendant's cone of light and its pool on the desks below, for a lamp
 * hanging at grid (gx, gy), z up: drawn under the people. p: the prefix of
 * the board's cone and pool gradients.
 */
export function domeLight(p: string, gx: number, gy: number, z: number, spread = 80): string {
	const [x, y] = at(gx, gy, z);
	const [tx, ty] = at(gx, gy + 0.3, 22);
	return `<path d="M${f1(x - 15)} ${f1(y + 5)} L${f1(x + 15)} ${f1(y + 5)} L${f1(tx + spread)} ${f1(ty)} L${f1(tx - spread)} ${f1(ty)} Z" fill="url(#${p}-cone)" opacity="0.7"></path>`
		+ `<ellipse cx="${f1(tx)}" cy="${f1(ty)}" rx="${f0(spread + 10)}" ry="${f0((spread + 10) * 0.36)}" fill="url(#${p}-pool)" opacity="0.9"></ellipse>`;
}

/** A dome pendant on a long cord at grid (gx, gy), z up: dark green shade, brass cap and rim, warm bulb. Drawn over the people. */
export function domeLamp(p: string, gx: number, gy: number, z: number): string {
	const [x, y] = at(gx, gy, z);
	return `<ellipse cx="${f1(x)}" cy="${f1(y + 6)}" rx="28" ry="11" fill="#ffe2ad" opacity="0.22" filter="url(#${p}-blur)"></ellipse>`
		+ `<path d="M${f1(x)} ${f1(y - 110)} V${f1(y - 17)}" stroke="#4a4555" stroke-width="1.1"></path>`
		+ `<rect x="${f1(x - 3)}" y="${f1(y - 20)}" width="6" height="5" rx="1.5" fill="#b8955a"></rect>`
		+ `<path d="M${f1(x - 18)} ${f1(y + 5)} C${f1(x - 18)} ${f1(y - 10)} ${f1(x - 9)} ${f1(y - 16)} ${f1(x)} ${f1(y - 16)} C${f1(x + 9)} ${f1(y - 16)} ${f1(x + 18)} ${f1(y - 10)} ${f1(x + 18)} ${f1(y + 5)} Z" fill="#35564e"></path>`
		+ `<path d="M${f1(x - 12)} ${f1(y - 7)} C${f1(x - 8)} ${f1(y - 12)} ${f1(x - 3)} ${f1(y - 13.5)} ${f1(x + 1)} ${f1(y - 13.5)}" stroke="#ffffff" stroke-opacity="0.25" stroke-width="1.4" fill="none" stroke-linecap="round"></path>`
		+ `<ellipse cx="${f1(x)}" cy="${f1(y + 5)}" rx="18" ry="4.2" fill="#ffeccb"></ellipse><ellipse cx="${f1(x)}" cy="${f1(y + 5)}" rx="18" ry="4.2" fill="none" stroke="#c9a463" stroke-width="1.3"></ellipse>`;
}

/** Where the first row's two pendants hang, and how high. The boards hang none over the second row. */
export const ISLAND_LAMPS: readonly GridPoint[] = [[4.2, 3.95], [6.5, 3.95]];
export const LAMP_Z = 180;

/** The first row's light from its two pendants, drawn under everyone. */
export function islandLight(p: string): string {
	return ISLAND_LAMPS.map(([gx, gy]) => domeLight(p, gx, gy, LAMP_Z, 86)).join("");
}

/** The first row's two pendants, drawn over everyone. */
export function islandLamp(p: string): string {
	return ISLAND_LAMPS.map(([gx, gy]) => domeLamp(p, gx, gy, LAMP_Z)).join("");
}

// ---------------------------------------------------------------- the task wall

/** A sticky on the task wall: its owner's colours, its title, its column (0 to do, 1 doing, 2 done) and its row in that column. */
export interface WallSticky {
	member: FloorMember;
	title: string;
	column: 0 | 1 | 2;
	row: number;
	/** Classes on its outer and inner groups, for whatever moves it. */
	cls?: string | readonly [outer: string, inner: string];
	/** Sliding over from another spot on the wall: its column and row there, and how far along it is (0 to 1). */
	from?: { column: number; row: number; k: number };
	/** How much it shows, 0 to 1: a sticky going up fades in. */
	opacity?: number;
}

/** The stickies' spacing: the boards' roomy default, or a tighter one (step 22, top 20, textY 12, height 18) for four in a column. */
export interface WallOptions {
	step?: number;
	top?: number;
	textY?: number;
	height?: number;
}

/** A frame on the right-hand back wall (gy 0): local x runs along the wall (48 per grid unit), y down. */
function onRightWall(gx: number, z: number): string {
	const [x, y] = at(gx, 0, z);
	return `matrix(1 0.5 0 1 ${f1(x)} ${f1(y)})`;
}

/** The task wall on the back wall: three columns under their state glyphs, each job's stickies in their owners' colours. */
export function wallBoard(stickies: readonly WallSticky[], { step = 30, top = 22, textY = 17, height = 24 }: WallOptions = {}): string {
	const w = (8.3 - 3.7) * U;
	const column = w / 3;
	const out = [`<g transform="${onRightWall(3.7, 134)}">`, `<rect x="0" y="0" width="${f0(w)}" height="88" rx="4" fill="#4b3f36"></rect><rect x="3" y="3" width="${f0(w - 6)}" height="82" rx="3" fill="#a88a68"></rect>`];
	const glyphs = [
		'<circle cx="0" cy="0" r="4" fill="none" stroke="#5b544c" stroke-width="1.6"></circle>',
		'<circle cx="0" cy="0" r="4.6" fill="none" stroke="#2f6fd0" stroke-width="1.8" stroke-dasharray="2.4 2.1"></circle>',
		'<polyline points="-4,0 -1.5,3 4,-3" fill="none" stroke="#5b544c" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></polyline>',
	];
	glyphs.forEach((glyph, i) => {
		out.push(`<g transform="translate(${f1(column * i + column / 2)} 12)">${glyph}</g>`);
		if (i) out.push(`<path d="M${f1(column * i)} 6 V82" stroke="#8f7456" stroke-width="1"></path>`);
	});
	const spot = (col: number, row: number) => [column * col + column / 2 - 28, top + row * step] as const;
	for (const { member, title, column: col, row, cls = "", from, opacity = 1 } of stickies) {
		if (opacity <= 0) continue;
		const [toX, toY] = spot(col, row);
		const [fromX, fromY] = from ? spot(from.column, from.row) : [toX, toY];
		const k = from?.k ?? 1;
		const [x, y] = [fromX + (toX - fromX) * k, fromY + (toY - fromY) * k];
		const [outer, inner] = typeof cls === "string" ? [cls, ""] : cls;
		const c = `${outer ? ` class="${outer}"` : ""}${opacity < 1 ? ` opacity="${fixed(opacity, 3)}"` : ""}`;
		const ic = inner ? ` class="${inner}"` : "";
		const { hue } = member.body;
		out.push(`<g${c}><g${ic}><g transform="translate(${f1(x)} ${f1(y)})"><rect x="0" y="0" width="56" height="${height}" rx="2" fill="${pastel(hue)}"></rect>`
			+ `<rect x="0" y="0" width="56" height="${textY < 17 ? 3 : 4}" rx="1" fill="${mid(hue)}"></rect><text x="28" y="${textY}" text-anchor="middle" font-size="10" font-weight="600" fill="${PAPER_INK}">${escapeXml(title)}</text></g></g></g>`);
	}
	out.push("</g>");
	return out.join("");
}

// ---------------------------------------------------------------- the big screen

/** The big screen's width, in its own frame's pixels. */
export const SCREEN_WIDTH = 3.2 * U;

/** A step on a job's bar: done, now (pulsing blue), to do, or new (popping in). */
export type StepState = "done" | "now" | "todo" | "new";

const SEG: Readonly<Record<"done" | "todo", string>> = { done: "#d6d3d1", todo: "#34333f" };

/** A job's steps as a bar of w pixels from (x, y). a: the class prefix for the pulse; newCls: the class a new step pops in with. */
export function segments(a: string, x: number, y: number, w: number, states: readonly StepState[], newCls = ""): string {
	const n = states.length;
	const sw = (w - 3 * (n - 1)) / n;
	return states.map((state, i) => {
		const sx = x + i * (sw + 3);
		if (state === "now") return `<rect class="${a}-segnow" x="${f1(sx)}" y="${y}" width="${f1(sw)}" height="5" rx="2" fill="${BLUE}"></rect>`;
		if (state === "new") return `<rect class="${newCls}" x="${f1(sx)}" y="${y}" width="${f1(sw)}" height="5" rx="2" fill="${SEG.todo}" stroke="${FG}" stroke-width="0.8"></rect>`;
		return `<rect x="${f1(sx)}" y="${y}" width="${f1(sw)}" height="5" rx="2" fill="${SEG[state]}"></rect>`;
	}).join("");
}

/** Members' heads in a row from (x, y), step pixels apart. */
export function headsRow(members: readonly FloorMember[], x: number, y: number, s = 0.62, step = 8): string {
	return members.map((member, i) => head(member, x + i * step, y, s)).join("");
}

/** A row of the big screen: who is on the job, its title, and its steps; "yes" waits for your yes, "shipped" has shipped, none is planning. */
export interface ScreenRow {
	faces: readonly FloorMember[];
	title: string;
	steps: readonly StepState[] | "yes" | "shipped" | null;
}

/**
 * The big screen, one roomy row per open job: faces, title, then its steps
 * (or Planning, Your yes, Shipped). Two rows fill it; past two the boards
 * draw tallDash. a: the class prefix for the pulses.
 */
export function dash(a: string, rows: readonly ScreenRow[]): string {
	const out: string[] = [];
	rows.forEach(({ faces, title, steps }, i) => {
		const y = 20 + i * 38;
		out.push(headsRow(faces, 13, y));
		out.push(`<text x="46" y="${y - 1}" font-size="10" font-weight="700" fill="${FG}">${escapeXml(title)}</text>`);
		if (steps === "yes") {
			out.push(`<g class="${a}-scramber"><rect x="46" y="${y + 5}" width="62" height="14" rx="7" fill="${AMBER}" opacity="0.2"></rect><text x="52" y="${y + 15.5}" font-size="9" font-weight="800" fill="${AMBER}">?</text><text x="60" y="${y + 15.5}" font-size="8.5" font-weight="700" fill="${AMBER}">Your yes</text></g>`);
		} else if (steps === "shipped") {
			out.push(`<g transform="translate(46 ${y + 5})"><rect x="0" y="0" width="66" height="14" rx="7" fill="${GREEN}" opacity="0.18"></rect><polyline points="7,7 10,10 15,4" fill="none" stroke="${GREEN}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></polyline><text x="20" y="10.5" font-size="8.5" font-weight="700" fill="${GREEN}">Shipped</text></g>`);
		} else if (steps?.length) {
			out.push(segments(a, 46, y + 5, SCREEN_WIDTH - 58, steps));
		} else {
			out.push(`<g transform="translate(46 ${y + 5})"><rect x="0" y="0" width="9" height="11" rx="1.5" fill="none" stroke="${MUTED}" stroke-width="1"></rect><path d="M2.5 3.5h4M2.5 6h4M2.5 8.5h2.5" stroke="${MUTED}" stroke-width="0.9"></path><text x="14" y="9" font-size="8.5" font-weight="600" fill="${MUTED}">Planning</text></g>`);
		}
	});
	return out.join("");
}

/** A row of the tall screen: its faces fade when its job has no island on the floor. */
export interface TallScreenRow {
	faces: readonly FloorMember[];
	title: string;
	steps: readonly StepState[] | null;
	placed: boolean;
}

/** How many rows the tall screen lists before "+N more". */
export const TALL_SCREEN_ROWS = 5;

/**
 * The big screen with more jobs than dash holds: up to five tight rows, then
 * "+N more" for the rest (the busy and full-house boards). A row with no
 * steps is planning. more: how many jobs are past the rows given, when the
 * caller has already cut them to five; by default, the rows past five.
 */
export function tallDash(a: string, rows: readonly TallScreenRow[], more?: number): string {
	const shown = rows.slice(0, TALL_SCREEN_ROWS);
	more ??= rows.length - shown.length;
	const out: string[] = [];
	shown.forEach(({ faces, title, steps, placed }, i) => {
		const y = 11 + i * 14;
		const heads = headsRow(faces, 12, y + 1, 0.42, 6);
		out.push(placed ? heads : `<g opacity="0.38">${heads}</g>`);
		out.push(`<text x="38" y="${y + 4}" font-size="8" font-weight="700" fill="${FG}">${escapeXml(title)}</text>`);
		if (steps?.length) out.push(segments(a, 98, y - 1, SCREEN_WIDTH - 108, steps));
		else out.push(`<text x="98" y="${y + 4}" font-size="7.5" font-weight="600" fill="${MUTED}">Planning</text>`);
	});
	if (more) {
		const y = 11 + shown.length * 14;
		out.push(`<rect x="12" y="${y - 6}" width="44" height="12" rx="6" fill="${FG}" opacity="0.14"></rect><text x="34" y="${y + 3}" text-anchor="middle" font-size="7.5" font-weight="800" fill="${FG}">+${more} more</text>`);
	}
	return out.join("");
}

// ---------------------------------------------------------------- the meeting room's screen

/** The meeting room's screen's width, in its own frame's pixels. */
export const ROOM_SCREEN_WIDTH = 2.8 * U;

/**
 * The plan being drafted on the meeting room's screen: the Captain's head,
 * the job's title and four checklist lines. drafting: the lines carry the
 * classes <a>-line0..3 that write them out.
 */
export function roomPlan(a: string, title: string, { drafting = true, captain = BOARD_CAPTAIN }: { drafting?: boolean; captain?: FloorMember } = {}): string {
	const out = [`<g transform="translate(10 8)">${head(captain, 4, 4, 0.62)}</g><text x="22" y="16" font-size="9.5" font-weight="700" fill="${FG}">${escapeXml(title)}</text>`];
	[62, 80, 52, 72].forEach((length, i) => {
		const cls = drafting ? ` class="${a}-line${i}"` : "";
		const y = 28 + i * 11;
		out.push(`<rect x="12" y="${y}" width="6.5" height="6.5" rx="2" fill="none" stroke="#6d6a80" stroke-width="1.2"></rect><rect${cls} x="23" y="${y + 1.4}" width="${length}" height="3.8" rx="1.9" fill="#77748d"></rect>`);
	});
	return out.join("");
}

/** A step of an approved plan: who owns it and what it is called. */
export interface PlanStep {
	member: FloorMember;
	title: string;
}

/**
 * The approved plan on the meeting room's screen, a row per step with its
 * owner's face, and the first step's bar pulsing: underway. Its groups carry
 * the classes <a>-row0.. and <a>-now that the kickoff board fades in; with no
 * styles for them, every row shows. Four steps fill the screen. rows: how
 * much each row shows (0 to 1) while they go up; underway: whether the first
 * step's bar shows yet.
 */
export function roomSteps(a: string, title: string, steps: readonly PlanStep[], { captain = BOARD_CAPTAIN, rows, underway = true }: { captain?: FloorMember; rows?: readonly number[]; underway?: boolean } = {}): string {
	const bx = 72;
	const bw = ROOM_SCREEN_WIDTH - bx - 12;
	const out = [`<g transform="translate(12 10)">${head(captain, 4, 4, 0.62)}</g><text x="24" y="18" font-size="10" font-weight="700" fill="${FG}">${escapeXml(title)}</text>`];
	steps.forEach(({ member, title: word }, i) => {
		const y = 32 + i * 13;
		const shows = rows?.[i] ?? 1;
		if (shows <= 0) return;
		out.push(`<g class="${a}-row${i}"${shows < 1 ? ` opacity="${fixed(shows, 3)}"` : ""}>${head(member, 15, y - 3.5, 0.6)}<text x="26" y="${y}" font-size="9" font-weight="600" fill="${FG}">${escapeXml(word)}</text>`
			+ `<rect x="${bx}" y="${y - 6}" width="${f1(bw)}" height="5" rx="2" fill="${SEG.todo}"></rect></g>`);
	});
	if (underway) out.push(`<g class="${a}-now"><rect class="${a}-segnow" x="${bx}" y="26" width="${f1(bw)}" height="5" rx="2" fill="${BLUE}"></rect></g>`);
	return out.join("");
}

