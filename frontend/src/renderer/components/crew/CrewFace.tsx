// Fork addition (Crew). A crew member's face: head and shoulders on a badge in
// the member's account-palette colour, wearing its role's hat. The hats are a
// fork exception to DESIGN.md's "no custom illustration"; colour never carries
// status here, the state glyph beside a face does.
import type { CSSProperties } from "react";
import { botColorVar, parseBotLook } from "../../lib/bot-palette";
import { crewLook, HATS, PM_PARTS, type CrewExtraPaint } from "../../lib/crew/crew-looks";
import { cn } from "../../lib/utils";
import type { CrewMember } from "../../types/crew";
import "./crew.css";

/** 16px beside an author line and in stacks, 20px in Crew-tab rows, 28px in settings rows (upstream's AgentAvatar size). */
export type CrewFaceSize = "xs" | "sm" | "md";

const SIZE_CLASS: Record<CrewFaceSize, string> = { xs: "size-4", sm: "size-5", md: "size-7" };

/** A hat part's paint, from crew.css's tokens and the member's shade. */
function hatPaint(paint: CrewExtraPaint, shade: string): CSSProperties {
	switch (paint) {
		case "shade":
			return { fill: shade };
		case "ink":
			return { fill: "var(--crew-ink)" };
		case "spark":
			return { fill: "var(--crew-spark)" };
		case "glass":
			return { fill: "var(--crew-glass)", stroke: "var(--crew-ink)", strokeWidth: 1.2 };
		case "frame":
			return { fill: "none", stroke: "var(--crew-ink)", strokeWidth: 0.9 };
		case "pencil":
			return { fill: "var(--crew-pencil)" };
		case "eraser":
			return { fill: "var(--crew-eraser)" };
	}
}

function paint(fill: string): CSSProperties {
	return { fill };
}

export function CrewFace({ member, size = "sm", className }: {
	member: Pick<CrewMember, "look">;
	size?: CrewFaceSize;
	className?: string;
}) {
	const { color, character } = parseBotLook(member.look);
	const pm = character === "pianist";
	const look = crewLook(character);
	const base = color === "gold" ? "var(--crew-gold)" : botColorVar(member.look);
	const shade = `color-mix(in oklch, ${base} 55%, black)`;
	const skin = pm ? "var(--crew-skin-pm)" : `var(--crew-skin-${look.skin})`;
	const parts = pm ? PM_PARTS : HATS[look.hat];
	return (
		<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false" className={cn("inline-block shrink-0", SIZE_CLASS[size], className)} data-crew-face={character}>
			<rect width="32" height="32" rx="9" style={paint(base)} />
			<path d="M5 32q0-9 11-9t11 9z" style={paint(shade)} />
			<circle cx="16" cy="16" r="7.5" style={paint(skin)} />
			<circle cx="13.3" cy="16.4" r="1" style={paint("var(--crew-ink)")} />
			<circle cx="18.7" cy="16.4" r="1" style={paint("var(--crew-ink)")} />
			<path d="M14 19.4q2 1.4 4 0" style={{ fill: "none", stroke: "var(--crew-ink)", strokeWidth: 0.9, strokeLinecap: "round" }} />
			{parts.map(({ tag: Tag, attrs, paint: role }, index) => (
				// A hat's parts are fixed and never reorder: their index is their key.
				<Tag key={index} {...Object.fromEntries(attrs)} style={hatPaint(role, shade)} />
			))}
		</svg>
	);
}

/**
 * Up to three 16px faces overlapping, each ringed in the surface colour behind
 * them (ringClassName, e.g. "ring-sidebar") so the overlap reads as a cut.
 */
export function CrewFaceStack({ members, max = 3, ringClassName = "ring-background" }: {
	members: ReadonlyArray<Pick<CrewMember, "look" | "name">>;
	/** How many faces to draw before the rest are left out. */
	max?: number;
	ringClassName?: string;
}) {
	return (
		<span className="inline-flex shrink-0 items-center -space-x-1" aria-hidden="true">
			{members.slice(0, max).map((member) => (
				<span key={member.name} className={cn("inline-flex rounded-[6px] ring-2", ringClassName)}>
					<CrewFace member={member} size="xs" />
				</span>
			))}
		</span>
	);
}
