// Fork addition (Crew). A crew member's face: head and shoulders on a badge in
// the member's account-palette colour, wearing its role's hat. The hats are a
// fork exception to DESIGN.md's "no custom illustration"; colour never carries
// status here, the state glyph beside a face does.
import type { CSSProperties, ReactNode } from "react";
import { type BotCharacter, botColorVar, parseBotLook } from "../../lib/bot-palette";
import { cn } from "../../lib/utils";
import type { CrewMember } from "../../types/crew";
import "./crew.css";

/** Upstream's mascot scale: 16px beside an author line, 20px in rows, 32px in settings. */
export type CrewFaceSize = "xs" | "sm" | "md" | "lg" | "xl";

const SIZE_CLASS: Record<CrewFaceSize, string> = { xs: "size-4", sm: "size-5", md: "size-8", lg: "size-12", xl: "size-24" };

type Hat = "beret" | "wizard" | "hood" | "goggles" | "cap";

const HAT_FOR_CHARACTER: Partial<Record<BotCharacter, Hat>> = {
	conductor: "cap",
	arranger: "beret",
	drummer: "goggles",
	listener: "hood",
	tuner: "wizard",
};

const SKIN_FOR_CHARACTER: Partial<Record<BotCharacter, 1 | 2 | 3>> = {
	conductor: 2,
	arranger: 1,
	drummer: 3,
	listener: 1,
	tuner: 2,
};

function paint(fill: string): CSSProperties {
	return { fill };
}

function hatShape(hat: Hat, shade: string): ReactNode {
	switch (hat) {
		case "beret":
			return (
				<>
					<ellipse cx="15" cy="10" rx="8.5" ry="3.6" style={paint(shade)} transform="rotate(-10 15 10)" />
					<circle cx="13" cy="6.4" r="1.2" style={paint(shade)} />
				</>
			);
		case "wizard":
			return (
				<>
					<path d="M8 11.5L17 0.5L24 11.5z" style={paint(shade)} />
					<rect x="7.5" y="9.8" width="17" height="2.4" rx="1.2" style={paint("var(--crew-ink)")} />
					<circle cx="18.2" cy="5.6" r="1.1" style={paint("var(--crew-spark)")} />
				</>
			);
		case "hood":
			return <path d="M7.5 22q-1-14 8.5-14.5q9.5 .5 8.5 14.5q-1.5-8.5-8.5-8.5q-7 0-8.5 8.5z" style={paint(shade)} />;
		case "goggles":
			return (
				<>
					<rect x="8" y="10.4" width="16" height="2.2" rx="1.1" style={paint("var(--crew-ink)")} />
					<circle cx="12.8" cy="11.5" r="2.3" style={{ fill: "var(--crew-glass)", stroke: "var(--crew-ink)", strokeWidth: 1.2 }} />
					<circle cx="19.2" cy="11.5" r="2.3" style={{ fill: "var(--crew-glass)", stroke: "var(--crew-ink)", strokeWidth: 1.2 }} />
				</>
			);
		case "cap":
			return (
				<>
					<path d="M9 11.5q7-8.5 14 0z" style={paint(shade)} />
					<rect x="7.5" y="10.6" width="17" height="1.8" rx="0.9" style={paint("var(--crew-ink)")} />
				</>
			);
	}
}

export function CrewFace({ member, size = "sm", className }: {
	member: Pick<CrewMember, "look" | "name">;
	size?: CrewFaceSize;
	className?: string;
}) {
	const { character } = parseBotLook(member.look);
	const base = botColorVar(member.look);
	const shade = `color-mix(in oklch, ${base} 55%, black)`;
	const skin = `var(--crew-skin-${SKIN_FOR_CHARACTER[character] ?? 2})`;
	return (
		<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false" className={cn("inline-block shrink-0", SIZE_CLASS[size], className)} data-crew-face={character}>
			<rect width="32" height="32" rx="9" style={paint(base)} />
			<path d="M5 32q0-9 11-9t11 9z" style={paint(shade)} />
			<circle cx="16" cy="16" r="7.5" style={paint(skin)} />
			<circle cx="13.3" cy="16.4" r="1" style={paint("var(--crew-ink)")} />
			<circle cx="18.7" cy="16.4" r="1" style={paint("var(--crew-ink)")} />
			<path d="M14 19.4q2 1.4 4 0" style={{ fill: "none", stroke: "var(--crew-ink)", strokeWidth: 0.9, strokeLinecap: "round" }} />
			{hatShape(HAT_FOR_CHARACTER[character] ?? "cap", shade)}
		</svg>
	);
}

/**
 * Up to three faces overlapping, each ringed in the surface colour behind
 * them (ringClassName, e.g. "ring-sidebar") so the overlap reads as a cut.
 */
export function CrewFaceStack({ members, size = "xs", max = 3, ringClassName = "ring-background", className }: {
	members: ReadonlyArray<Pick<CrewMember, "look" | "name">>;
	size?: CrewFaceSize;
	/** How many faces to draw before the rest are left out. */
	max?: number;
	ringClassName?: string;
	className?: string;
}) {
	return (
		<span className={cn("inline-flex shrink-0 items-center -space-x-1", className)} aria-hidden="true">
			{members.slice(0, max).map((member) => (
				<span key={member.name} className={cn("inline-flex rounded-[6px] ring-2", ringClassName)}>
					<CrewFace member={member} size={size} />
				</span>
			))}
		</span>
	);
}
