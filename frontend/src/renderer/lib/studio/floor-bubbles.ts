// Fork addition (Crew). Speech bubbles over the Studio floor's crew, as the
// boards draw them: when a member posts in a job's room, the start of the post
// pops over their head for as long as Floor-Work shows its Builder's post; a
// moment says the boards' fixed words (the Captain's "Plan ready for your
// yes" on reaching your desk, "Kickoff!" at your yes, "Shipped!" at the
// ship), timed from the moment's start as its board times them. One bubble
// per member: the newest one up replaces the one before. A bubble sits over
// its tag, or beside it where tags stack (at an island's desks and on the
// sofa); its words are cut to the widest bubble the boards draw. The timings,
// words and offsets are the boards' own (floor-art.json's bubbles, written by
// the boards' generator). With reduced motion a bubble shows without its pop.
import type { CrewRoomMessage } from "../../types/crew";
import art from "./floor-art.json";
import { fitText, textWidth } from "./floor-fit";
import { clamp01, type Track, transformCss, valueAt } from "./floor-keyframes";
import { deskSeat, type GridPoint, onSofa, type Pose, samePoint } from "./floor-layout";
import type { FloorPlace } from "./floor-model";
import type { Playback } from "./floor-player";

type BubbleStyle = "above" | "side";
/** The moments that say fixed words. */
export type BubbleMoment = keyof typeof art.bubbles.moments;

export interface Bubble {
	memberId: string;
	/** A room post's first line, or a moment's fixed words. */
	says: { post: string } | { moment: BubbleMoment };
	/** Where its timing counts from, in ms on the page's clock: the post's arrival, or the moment's start. */
	at: number;
}

/** A bubble on screen now. */
export interface BubbleNow {
	memberId: string;
	says: Bubble["says"];
	opacity: number;
	/** Its pop's scale, as CSS. */
	scale: string;
}

/** A bubble's type, as studio.css sets .studio-say: to measure words in. */
const BUBBLE_TYPE = { px: 12, weight: 600 };

/** A room post's words in a room: plain posts and handoffs. The plan has its own moment, the walk to your desk. */
const SAID = new Set<CrewRoomMessage["kind"]>(["post", "handoff"]);

interface Timing {
	seconds: number;
	pop: Track;
	span?: Track;
}

function timingOf({ says }: Bubble): Timing {
	// Over a tag or beside it, a post pops the same; only where it sits differs.
	return "post" in says ? art.bubbles.post.above : art.bubbles.moments[says.moment];
}

/** When a bubble pops, in ms on the page's clock: a moment's words come a little after its start. */
export function popsAt(bubble: Bubble): number {
	const { seconds, pop } = timingOf(bubble);
	const first = pop.keyframes.find((frame) => frame.offset >= 0);
	return bubble.at + (first ? first.offset * seconds * 1000 : 0);
}

/** When a bubble has gone, in ms on the page's clock. */
export function goneAt(bubble: Bubble): number {
	return bubble.at + timingOf(bubble).seconds * 1000;
}

const MOVING_SPANS = new WeakMap<Timing, ReadonlyArray<readonly [number, number]>>();
const REDUCED_EDGES = new WeakMap<Timing, readonly number[]>();

/** Normalized keyframes for one property, matching floor-keyframes' implicit 0% and 100% base frames. */
function propFrames(track: Track, prop: "opacity" | "transform"): ReadonlyArray<{ offset: number; value: string }> {
	const frames = track.keyframes.flatMap((frame) => (frame[prop] !== undefined ? [{ offset: frame.offset, value: frame[prop]! }] : []));
	if (frames.length === 0) return frames;
	const base = track.base[prop];
	if (frames[0].offset > 0) frames.unshift({ offset: 0, value: base });
	if (frames[frames.length - 1].offset < 1) frames.push({ offset: 1, value: base });
	return frames;
}

/** Fractions [start, end] of `timing.seconds` during which pop or span animates opacity or transform. */
function movingSpans(timing: Timing): ReadonlyArray<readonly [number, number]> {
	const cached = MOVING_SPANS.get(timing);
	if (cached) return cached;
	const spans: Array<readonly [number, number]> = [];
	const collect = (track: Track, prop: "opacity" | "transform") => {
		const frames = propFrames(track, prop);
		for (let i = 0; i < frames.length - 1; i++) {
			const same = prop === "opacity"
				? Number.parseFloat(frames[i].value) === Number.parseFloat(frames[i + 1].value)
				: frames[i].value === frames[i + 1].value;
			if (same) continue;
			const start = Math.max(0, frames[i].offset);
			const end = Math.min(1, frames[i + 1].offset);
			if (end > start) spans.push([start, end]);
		}
	};
	collect(timing.pop, "opacity");
	collect(timing.pop, "transform");
	if (timing.span) collect(timing.span, "opacity");
	MOVING_SPANS.set(timing, spans);
	return spans;
}

/** Offsets in ms from `bubble.at` where a reduced-motion bubble's visibility (opacity > 0) can flip. */
function reducedEdges(timing: Timing): readonly number[] {
	const cached = REDUCED_EDGES.get(timing);
	if (cached) return cached;
	const ms = timing.seconds * 1000;
	const edges: number[] = [];
	const collect = (track: Track) => {
		const frames = propFrames(track, "opacity");
		for (let i = 0; i < frames.length - 1; i++) {
			const a = Number.parseFloat(frames[i].value) > 0;
			const b = Number.parseFloat(frames[i + 1].value) > 0;
			if (a === b) continue;
			if (!a && b && frames[i].offset >= 0 && frames[i].offset < 1) edges.push(Math.ceil(frames[i].offset * ms) + 1);
			if (a && !b && frames[i + 1].offset > 0 && frames[i + 1].offset <= 1) edges.push(Math.ceil(frames[i + 1].offset * ms));
		}
	};
	collect(timing.pop);
	if (timing.span) collect(timing.span);
	const sorted = [...new Set(edges)].sort((a, b) => a - b);
	REDUCED_EDGES.set(timing, sorted);
	return sorted;
}

/**
 * When the bubble clock next needs to run after `now` (ms on the page's clock):
 * `"frame"` while a bubble is actively popping or fading, a timestamp to wake
 * at while bubbles sit still or wait to pop, or `undefined` once all are gone.
 */
export function bubbleWakeAt(bubbles: readonly Bubble[], now: number, reduced: boolean): number | "frame" | undefined {
	let next = Number.POSITIVE_INFINITY;
	for (const bubble of bubbles) {
		const end = goneAt(bubble);
		if (end <= now) continue;
		const pop = popsAt(bubble);
		if (pop > now) {
			next = Math.min(next, pop);
			continue;
		}
		next = Math.min(next, end);
		const timing = timingOf(bubble);
		if (reduced) {
			for (const edge of reducedEdges(timing)) {
				const at = bubble.at + edge;
				if (at > now) next = Math.min(next, at);
			}
		} else {
			const ms = timing.seconds * 1000;
			for (const [start, finish] of movingSpans(timing)) {
				const s = bubble.at + start * ms;
				const e = bubble.at + finish * ms;
				if (s <= now && now < e) return "frame";
				if (s > now) next = Math.min(next, s);
			}
		}
	}
	return next === Number.POSITIVE_INFINITY ? undefined : next;
}

/** A bubble `now` ms on the page's clock: how opaque, at what scale; with reduced motion, there or not. */
export function bubbleAt(bubble: Bubble, now: number, reduced: boolean): { opacity: number; scale: string } {
	const { seconds, pop, span } = timingOf(bubble);
	const p = (now - bubble.at) / 1000 / seconds;
	const opacity = clamp01(valueAt(pop, "opacity", p) * (span ? valueAt(span, "opacity", p) : 1));
	if (reduced) return { opacity: opacity > 0 ? 1 : 0, scale: "scale(1)" };
	return { opacity, scale: transformCss(valueAt(pop, "transform", p)) };
}

/** The bubbles on screen `now`: each member's newest one up. */
export function bubblesNow(bubbles: readonly Bubble[], now: number, reduced: boolean): BubbleNow[] {
	const newest = new Map<string, Bubble>();
	for (const bubble of bubbles) {
		if (now < popsAt(bubble) || now >= goneAt(bubble)) continue;
		const shown = newest.get(bubble.memberId);
		if (!shown || popsAt(bubble) >= popsAt(shown)) newest.set(bubble.memberId, bubble);
	}
	return [...newest.values()].flatMap((bubble) => {
		const { opacity, scale } = bubbleAt(bubble, now, reduced);
		return opacity > 0 ? [{ memberId: bubble.memberId, says: bubble.says, opacity, scale }] : [];
	});
}

/**
 * With reduced motion the floor shows the boards' still frames: while a plan
 * waits at your desk, whoever brought it says so, as Your Yes's still frame
 * draws its bubble (no span hides it there, as the other moments' are).
 */
export function planWaitingBubble(shown: readonly BubbleNow[], carrier: string | undefined): BubbleNow[] {
	if (!carrier || shown.some((bubble) => bubble.memberId === carrier)) return [...shown];
	return [...shown, { memberId: carrier, says: { moment: "bell" }, opacity: 1, scale: "scale(1)" }];
}

/** Room messages as bubbles from `at`: a member's posts and handoffs, their first line. */
export function postBubbles(messages: readonly CrewRoomMessage[], at: number): Bubble[] {
	return messages.flatMap((message) => {
		if (message.author.kind !== "member" || !SAID.has(message.kind)) return [];
		const line = message.text.split("\n").find((part) => part.trim())?.trim();
		return line ? [{ memberId: message.author.memberId, says: { post: line }, at }] : [];
	});
}

/**
 * A playback's moments that say fixed words, from `started` ms on the page's
 * clock: the bell as the Captain reaches your desk (whoever carries the
 * plan), your yes and the ship (the Captain).
 */
export function momentBubbles(playback: Playback, started: number, captainId: string | undefined): Bubble[] {
	return playback.timeline.flatMap(({ action, start }): Bubble[] => {
		const at = started + start * 1000;
		if (action.kind === "bell") {
			const memberId = action.actors[0] ?? captainId;
			return memberId ? [{ memberId, says: { moment: "bell" }, at }] : [];
		}
		if ((action.kind === "kickoff" || action.kind === "shipped") && captainId) return [{ memberId: captainId, says: { moment: action.kind }, at }];
		return [];
	});
}

/**
 * Where a member's post sits: beside the tag where tags stack (seated at their
 * island desk, or on the sofa), else over it, as anywhere they are on the way
 * to their desk.
 */
export function postStyle(place: FloorPlace | undefined, at: GridPoint, pose: Pose): BubbleStyle {
	if (pose !== "sit") return "above";
	const atDesk = place?.kind === "island" && place.desk !== "head" && samePoint(at, deskSeat(place.slot, place.desk));
	return atDesk || onSofa(at) ? "side" : "above";
}

/** A tag's height in board px, as studio.css draws .studio-tag. */
const TAG_HEIGHT = 21;

/** How wide the boards take a tag to draw (their tag_w), to set a bubble beside it. */
export function tagWidth(name: string, pen: boolean, sub?: string): number {
	let width = 14 + 11 + 5 + name.length * 6.6;
	if (pen) width += 17;
	if (sub) width += 7 + 10 + sub.length * 5.8;
	return width;
}

/**
 * Where a bubble sits for a tag whose bottom middle is (x, y), in board px:
 * over it at the moment's (or a post's) offset, or 10 px past its right end,
 * level with its middle.
 */
export function bubbleSpot(style: BubbleStyle, says: Bubble["says"], [x, y]: GridPoint, tag: { name: string; pen: boolean; sub?: string }): { left: number; top: number; lead: string } {
	if (style === "side") return { left: whole(x + tagWidth(tag.name, tag.pen, tag.sub) / 2 + 10), top: whole(y - TAG_HEIGHT / 2), lead: art.bubbles.post.side.lead };
	const { dx, dy, lead } = "post" in says ? art.bubbles.post.above : art.bubbles.moments[says.moment];
	return { left: whole(x + dx), top: whole(y + dy), lead };
}

/** To the whole px as the boards write a place: halves to the even px. */
function whole(value: number): number {
	const floor = Math.floor(value);
	const rest = value - floor;
	return rest > 0.5 || (rest === 0.5 && floor % 2 !== 0) ? floor + 1 : floor;
}

const widest = new Map<BubbleStyle, number>();

/** Words cut with an ellipsis to the widest bubble the boards draw in that style. */
export function fitBubble(text: string, style: BubbleStyle): string {
	if (!widest.has(style)) widest.set(style, Math.max(...art.bubbles.words[style].map((words) => textWidth(words, BUBBLE_TYPE) ?? Infinity)));
	return fitText(text, { ...BUBBLE_TYPE, width: widest.get(style) ?? Infinity });
}
