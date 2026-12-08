// Fork addition (Crew). Blinks for members the floor boards don't draw: the
// boards give each default member a blink of its own (the same keyframes, a
// rhythm each); a member the user adds blinks too, on one of those rhythms,
// picked from their id so it never changes.
import art from "./floor-art.json";
import type { Loop } from "./floor-keyframes";

const RULES: Readonly<Record<string, Loop>> = art.loops.rules;
/** The members the boards give a blink of their own. */
const OWN = Object.keys(RULES).flatMap((selector) => /^\.fl-blink-(.+)$/.exec(selector)?.[1] ?? []);

/** Whose blink a member's eyes take: their own on the boards, else one of the boards', the same for the same id. */
export function blinkOf(memberId: string): string {
	if (OWN.includes(memberId)) return memberId;
	let hash = 0;
	for (const char of memberId) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
	return OWN[hash % OWN.length];
}

/** The loop that blinks a member's eyes (their head's fl-blink-<id> group). */
export function blinkLoop(memberId: string): Loop {
	return RULES[`.fl-blink-${blinkOf(memberId)}`];
}
