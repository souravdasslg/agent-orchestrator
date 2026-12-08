// Fork addition (Crew). The moving parts inside the Studio floor's pictures:
// eyes that blink, hands that type, a laptop's glow, QA's bug. A piece's SVG
// is cut, in paint order, into runs that stand still and runs that each hold
// one element the boards animate. Each run becomes its own picture, stacked in
// paint order, and a moving one is drawn through its loop every frame, as
// Chrome draws an animated element on a board: rastered once, then moved.
// The floor's look is an illustration, an exception to DESIGN.md.
import art from "../../../lib/studio/floor-art.json";
import { blinkLoop } from "../../../lib/studio/floor-blinks";
import { type Loop, loopAt, type Matrix, matrixOf, multiply, parseTransform } from "../../../lib/studio/floor-keyframes";
import { SHIPPED } from "../../../lib/studio/floor-player";

const LOOPS: ReadonlyArray<readonly [selector: string, loop: Loop]> = Object.entries(art.loops.rules);

/** What a group acts on as a whole: cut open, it would act on each run apart. */
const WHOLE = ["opacity", "filter", "mask", "clip-path", "style"];

export interface Run {
	/** Its SVG, in board px, inside whatever groups its elements sit in. */
	svg: string;
	/** For a run that moves: its one element, and the boards' loop that moves it. */
	moves?: { element: Element; loop: Loop };
}

/**
 * A piece's SVG (the children of root) cut into runs in paint order: still
 * ones between moving ones, so that the runs' pictures stacked in order draw
 * the piece. An element the boards animate inside another moves with it only.
 */
export function cutRuns(root: Element): Run[] {
	const loops = new Map<Element, Loop>();
	for (const [selector, loop] of LOOPS) for (const element of root.querySelectorAll(selector)) loops.set(element, loop);
	// Added members' eyes blink too, on one of the boards' rhythms.
	for (const element of root.querySelectorAll('[class^="fl-blink-"]')) if (!loops.has(element)) loops.set(element, blinkLoop(element.getAttribute("class")!.slice("fl-blink-".length)));
	// Someone jumping at a shipped island.
	for (const element of root.querySelectorAll('[class^="fl-jump-"]')) {
		const [order, ms] = element.getAttribute("class")!.slice("fl-jump-".length).split("-").map(Number);
		loops.set(element, jumpLoop(order, ms / 1000));
	}
	// Every element in paint order, and where its own elements end.
	const order: Element[] = [];
	const ends = new Map<Element, number>();
	const visit = (element: Element) => {
		order.push(element);
		for (const child of element.children) visit(child);
		ends.set(element, order.length);
	};
	for (const child of root.children) visit(child);
	const starts = new Map(order.map((element, index) => [element, index]));

	/** The part of an element painted from index `from` up to `to`; null if none is. */
	const cut = (element: Element, from: number, to: number): Element | null => {
		const start = starts.get(element)!;
		const end = ends.get(element)!;
		if (end <= from || start >= to) return null;
		if (start >= from && end <= to) return element.cloneNode(true) as Element;
		const opened = WHOLE.find((name) => element.hasAttribute(name));
		if (element.localName !== "g" || opened) throw new Error(`floor art: an animated element sits in a <${element.localName}${opened ? ` ${opened}` : ""}> that can't be cut`);
		const part = element.cloneNode(false) as Element;
		for (const child of element.children) {
			const inner = cut(child, from, to);
			if (inner) part.append(inner);
		}
		return part;
	};
	const runs: Run[] = [];
	const take = (from: number, to: number, moves?: Run["moves"]) => {
		// Groups alone paint nothing.
		if (!order.slice(from, to).some((element) => element.localName !== "g")) return;
		const svg = [...root.children].map((child) => cut(child, from, to)?.outerHTML ?? "").join("");
		runs.push(moves ? { svg, moves } : { svg });
	};
	let from = 0;
	for (const [index, element] of order.entries()) {
		const loop = loops.get(element);
		if (!loop || index < from) continue;
		// Its loop sets its transform and opacity, which would stand in for its own.
		if (element.hasAttribute("transform") || element.hasAttribute("opacity")) throw new Error(`floor art: an animated element with its own transform or opacity: ${element.outerHTML.slice(0, 80)}`);
		take(from, index);
		take(index, ends.get(element)!, { element, loop });
		from = ends.get(element)!;
	}
	take(from, order.length);
	return runs;
}

/** Long enough that a jump never comes round again while it is drawn. */
const JUMP_PERIOD = 60;

/** The class that makes someone at a shipped island jump: their place in its seat order, and when it shipped on the floor's clock. */
export function jumpClass(order: number, seconds: number): string {
	return `fl-jump-${order}-${Math.round(seconds * 1000)}`;
}

/**
 * Floor-Shipped's jump, once, from `delay` seconds on the floor's clock: the
 * head's keyframes, each after the first a stagger later for each seat along
 * the island (`order`, the head 0).
 */
export function jumpLoop(order: number, delay: number): Loop {
	const { frames, easing, stagger } = SHIPPED.jump;
	const keyframes = frames.map(({ at, transform }, index) => ({ offset: (at + (index > 0 ? order * stagger : 0)) / JUMP_PERIOD, easing, transform }));
	return { period: JUMP_PERIOD, delay, track: { base: { transform: "translateY(0)", opacity: "1" }, keyframes } };
}

/** A moving element where it stands on the board, ready to be moved by its loop. */
export interface Mover {
	loop: Loop;
	/** Its loop at the element's own space's origin turned into board px: the board from it, and it from the board. */
	before: Matrix;
	after: Matrix;
}

/**
 * Where a moving element stands, read laid out: its transforms to the board,
 * and the point its loop turns and scales it about (the middle of its own box,
 * or wherever its rule's transform-origin puts it).
 */
export function moverOf(element: Element, loop: Loop): Mover {
	const ctm = (element as SVGGraphicsElement).getCTM();
	if (!ctm) throw new Error("floor art: a moving element that isn't laid out");
	const inverse = ctm.inverse();
	let origin: readonly [number, number] = [0, 0];
	if (loop.origin) {
		if (loop.box !== "fill-box") throw new Error(`floor art: a transform-origin the floor doesn't place: ${loop.box ?? "view-box"} ${loop.origin}`);
		const box = (element as SVGGraphicsElement).getBBox();
		const [x, y = "50%"] = loop.origin.split(/\s+/);
		const at = (token: string, start: number, size: number) => start + (token.endsWith("%") ? (Number.parseFloat(token) / 100) * size : Number.parseFloat(token));
		origin = [at(x, box.x, box.width), at(y, box.y, box.height)];
	}
	const [ox, oy] = origin;
	return {
		loop,
		before: multiply([ctm.a, ctm.b, ctm.c, ctm.d, ctm.e, ctm.f], [1, 0, 0, 1, ox, oy]),
		after: multiply([1, 0, 0, 1, -ox, -oy], [inverse.a, inverse.b, inverse.c, inverse.d, inverse.e, inverse.f]),
	};
}

/**
 * How a moving element is drawn `seconds` into the floor's clock: its loop's
 * transform as a move of board px, and its opacity. At rest (null, under
 * reduced motion) as the board draws it with its animations off.
 */
export function movedAt({ loop, before, after }: Mover, seconds: number | null): { motion: Matrix; opacity: number } {
	const { base } = loop.track;
	const transform = seconds === null ? parseTransform(base.transform) : loopAt(loop, "transform", seconds);
	return { motion: multiply(multiply(before, matrixOf(transform)), after), opacity: seconds === null ? Number.parseFloat(base.opacity) : loopAt(loop, "opacity", seconds) };
}
