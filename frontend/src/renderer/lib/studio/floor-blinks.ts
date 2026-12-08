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

/** The floor's CSS blink for each member the boards' CSS doesn't cover, as the boards write theirs. */
export function blinkCss(memberIds: readonly string[]): string {
	return memberIds.filter((id) => !OWN.includes(id)).map((id) => {
		const own = new RegExp(`\\.studio-floor-art \\.fl-blink-${blinkOf(id)}\\{([^}]*)\\}`).exec(art.loops.css);
		return own ? `.studio-floor-art .fl-blink-${cssIdent(id)}{${own[1]}}` : "";
	}).join("\n");
}

/** An id as a CSS class name: anything but letters, digits, _ and - escaped, and a leading digit. */
function cssIdent(id: string): string {
	return id.replace(/[^\w-]|^\d/g, (char) => `\\${char.codePointAt(0)!.toString(16)} `);
}
