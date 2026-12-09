// Fork addition (Crew). Plays the floor boards' CSS keyframes the way CSS
// does, so what the app draws moves as the board's does: each property has
// its own track (the base value stands in at 0% and 100% where no keyframe
// sets it, eased by the rule's own timing function), and each segment eases by
// the timing function of the keyframe that starts it. A loop runs for ever
// after its delay, its element at its own value until then (fill none). The
// tracks come from the boards' own generated keyframes and rules
// (floor-art.json's moments and loops), never retyped.
import { AoError } from "../../../../../packages/shared/telemetry/ao-error";

/** One keyframe: when (0 to 1 of the track; the boards' resting frames may fall outside), its easing and what it sets. */
interface Keyframe {
	offset: number;
	easing: string;
	transform?: string;
	opacity?: string;
}

/** A property's keyframes over one moment or one cycle, with the element's own values. */
export interface Track {
	base: { transform: string; opacity: string };
	keyframes: readonly Keyframe[];
	/** The rule's own timing function, which eases from an implicit 0% keyframe; CSS's default, ease, without. */
	easing?: string;
}

/** A free-running loop, as the boards' CSS runs one: a cycle every `period` seconds, for ever, after `delay`. */
export interface Loop {
	period: number;
	delay: number;
	track: Track;
	/** The CSS transform-box and transform-origin its transforms turn and scale about. */
	box?: string;
	origin?: string;
}

/** A transform list as numbers: each function's name and arguments, px and deg dropped. */
type TransformList = ReadonlyArray<readonly [name: string, args: readonly number[]]>;

/** The value held between 0 and 1. */
export function clamp01(value: number): number {
	return Math.min(1, Math.max(0, value));
}

/** The value of `prop` at progress p (0 to 1) through the track. */
export function valueAt(track: Track, prop: "opacity", p: number): number;
export function valueAt(track: Track, prop: "transform", p: number): TransformList;
export function valueAt(track: Track, prop: "transform" | "opacity", p: number): number | TransformList {
	return value(track, prop, p);
}

/** A loop's value t seconds into the floor's clock: its element's own value during the delay. */
export function loopAt(loop: Loop, prop: "opacity", t: number): number;
export function loopAt(loop: Loop, prop: "transform", t: number): TransformList;
export function loopAt(loop: Loop, prop: "transform" | "opacity", t: number): number | TransformList {
	const s = t - loop.delay;
	return s < 0 ? compiled(loop.track, prop).base : value(loop.track, prop, (s % loop.period) / loop.period);
}

type Prop = "transform" | "opacity";

/** A property's track ready to play: its keyframes' offsets, easings and values, parsed once, with the base standing in at 0% and 100%. */
interface Compiled {
	base: number | TransformList;
	offsets: number[];
	easings: Array<(x: number) => number>;
	values: Array<number | TransformList>;
}

const COMPILED = new WeakMap<Track, Partial<Record<Prop, Compiled>>>();

/** A track's property, parsed the first time it plays: a frame then only finds its segment and mixes. */
function compiled(track: Track, prop: Prop): Compiled {
	let byProp = COMPILED.get(track);
	if (!byProp) COMPILED.set(track, (byProp = {}));
	const known = byProp[prop];
	if (known) return known;
	const frames: Keyframe[] = track.keyframes.filter((frame) => frame[prop] !== undefined);
	const base = track.base[prop];
	if (frames.length > 0 && frames[0].offset > 0) frames.unshift({ offset: 0, easing: track.easing ?? "ease", [prop]: base });
	if (frames.length > 0 && frames[frames.length - 1].offset < 1) frames.push({ offset: 1, easing: "linear", [prop]: base });
	const made: Compiled = {
		base: parse(prop, base),
		offsets: frames.map((frame) => frame.offset),
		easings: frames.map((frame) => easing(frame.easing)),
		values: frames.map((frame) => parse(prop, frame[prop]!)),
	};
	byProp[prop] = made;
	return made;
}

function value(track: Track, prop: Prop, p: number): number | TransformList {
	const { base, offsets, easings, values } = compiled(track, prop);
	if (values.length === 0) return base;
	let i = values.length - 2;
	while (i > 0 && offsets[i] > p) i--;
	const k = offsets[i + 1] > offsets[i] ? easings[i](clamp01((p - offsets[i]) / (offsets[i + 1] - offsets[i]))) : 1;
	const a = values[i];
	const b = values[i + 1];
	return typeof a === "number" && typeof b === "number" ? a + (b - a) * k : mix(a as TransformList, b as TransformList, k);
}

function parse(prop: Prop, value: string): number | TransformList {
	return prop === "opacity" ? Number.parseFloat(value) : parseTransform(value);
}

export function parseTransform(value: string): TransformList {
	if (value === "none") return [];
	return [...value.matchAll(/(\w+)\(([^)]*)\)/g)].map((match) => [match[1], match[2].split(",").map((arg) => Number.parseFloat(arg))] as const);
}

/** A transform list as CSS, in px and deg. */
export function transformCss(list: TransformList): string {
	if (list.length === 0) return "none";
	const unit = (name: string) => (name.startsWith("translate") ? "px" : name === "rotate" ? "deg" : "");
	return list.map(([name, args]) => `${name}(${args.map((arg) => `${round(arg)}${unit(name)}`).join(", ")})`).join(" ");
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** A 2D affine matrix as SVG writes one, [a, b, c, d, e, f]: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Matrix = readonly [number, number, number, number, number, number];

/** The matrix that moves nothing. */
export const IDENTITY_MATRIX: Matrix = [1, 0, 0, 1, 0, 0];

/** The point (x, y) moved by m. */
export function apply(m: Matrix, x: number, y: number): readonly [number, number] {
	return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** n, then m. */
export function multiply(m: Matrix, n: Matrix): Matrix {
	return [
		m[0] * n[0] + m[2] * n[1],
		m[1] * n[0] + m[3] * n[1],
		m[0] * n[2] + m[2] * n[3],
		m[1] * n[2] + m[3] * n[3],
		m[0] * n[4] + m[2] * n[5] + m[4],
		m[1] * n[4] + m[3] * n[5] + m[5],
	];
}

/** A transform list as one matrix: as in CSS, the last function acts first. */
export function matrixOf(list: TransformList): Matrix {
	return list.reduce<Matrix>((m, [name, args]) => multiply(m, matrixOfFunction(name, full(name, args))), IDENTITY_MATRIX);
}

function matrixOfFunction(name: string, args: readonly number[]): Matrix {
	const [x, y] = args;
	if (name === "translate") return [1, 0, 0, 1, x, y];
	if (name === "translateX") return [1, 0, 0, 1, x, 0];
	if (name === "translateY") return [1, 0, 0, 1, 0, x];
	if (name === "scale") return [x, 0, 0, y, 0, 0];
	if (name === "scaleX") return [x, 0, 0, 1, 0, 0];
	if (name === "scaleY") return [1, 0, 0, x, 0, 0];
	if (name === "rotate") {
		const r = (x * Math.PI) / 180;
		return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
	}
	throw new AoError("STUDIO_KEYFRAME_TRANSFORM", `a transform the floor doesn't play: ${name}`);
}

const IDENTITY: Readonly<Record<string, number>> = { translate: 0, translateX: 0, translateY: 0, rotate: 0, scale: 1, scaleX: 1, scaleY: 1 };

/** A function's arguments in full: translate(x) is translate(x, 0), scale(s) is scale(s, s). */
function full(name: string, args: readonly number[]): number[] {
	if (name === "translate") return [args[0], args[1] ?? 0];
	if (name === "scale") return [args[0], args[1] ?? args[0]];
	return [...args];
}

/**
 * Two transform lists mixed k of the way, function by function. As CSS does,
 * a list that runs out (or "none") goes on as the identity of the other's
 * functions.
 */
function mix(a: TransformList, b: TransformList, k: number): TransformList {
	const longer = a.length >= b.length ? a : b;
	const identity = (index: number) => [longer[index][0], full(longer[index][0], longer[index][1]).map(() => IDENTITY[longer[index][0]] ?? 0)] as const;
	return longer.map((_, index) => {
		const [name, from] = a[index] ?? identity(index);
		const [other, to] = b[index] ?? identity(index);
		if (name !== other) throw new AoError("STUDIO_KEYFRAME_MIX", `transforms that need a matrix to mix: ${name} and ${other}`);
		const x = full(name, from);
		const y = full(name, to);
		return [name, x.map((value, j) => value + (y[j] - value) * k)] as const;
	});
}

/** A cubic Bézier timing function, solved as browsers do: Newton's method, then bisection. */
function bezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
	const cx = 3 * x1;
	const bx = 3 * (x2 - x1) - cx;
	const ax = 1 - cx - bx;
	const cy = 3 * y1;
	const by = 3 * (y2 - y1) - cy;
	const ay = 1 - cy - by;
	const curveX = (t: number) => ((ax * t + bx) * t + cx) * t;
	const curveY = (t: number) => ((ay * t + by) * t + cy) * t;
	const slopeX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
	return (x: number) => {
		if (x <= 0) return 0;
		if (x >= 1) return 1;
		let t = x;
		for (let i = 0; i < 8; i++) {
			const error = curveX(t) - x;
			if (Math.abs(error) < 1e-7) return curveY(t);
			const slope = slopeX(t);
			if (Math.abs(slope) < 1e-6) break;
			t -= error / slope;
		}
		let low = 0;
		let high = 1;
		t = x;
		while (high - low > 1e-7) {
			if (curveX(t) < x) low = t;
			else high = t;
			t = (low + high) / 2;
		}
		return curveY(t);
	};
}

const EASINGS = new Map<string, (x: number) => number>([
	["linear", (x) => x],
	["ease", bezier(0.25, 0.1, 0.25, 1)],
	["ease-in", bezier(0.42, 0, 1, 1)],
	["ease-out", bezier(0, 0, 0.58, 1)],
	["ease-in-out", bezier(0.42, 0, 0.58, 1)],
]);

/** A CSS timing function by its CSS name: the keywords, cubic-bezier() and steps(). */
export function easing(name: string): (x: number) => number {
	const known = EASINGS.get(name);
	if (known) return known;
	const curve = name.match(/^cubic-bezier\(([^)]+)\)$/);
	const steps = name.match(/^steps\((\d+)(?:,\s*([\w-]+))?\)$/);
	let made: (x: number) => number;
	if (curve) {
		const [x1, y1, x2, y2] = curve[1].split(",").map(Number);
		made = bezier(x1, y1, x2, y2);
	} else if (steps) {
		const count = Number(steps[1]);
		const jump = steps[2] === "start" || steps[2] === "jump-start" ? 1 : 0;
		made = (x) => Math.min(1, Math.floor(x * count + jump) / count);
	} else {
		throw new AoError("STUDIO_KEYFRAME_EASING", `a timing function the floor doesn't play: ${name}`);
	}
	EASINGS.set(name, made);
	return made;
}
