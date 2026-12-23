import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BOT_CHARACTERS, BOT_COLORS, botLookToken, isBotCharacter } from "../../lib/bot-palette";
import { DEFAULT_CREW } from "../../lib/crew/crew-fixtures";
import { CREW_COLORS, CREW_HATS, CREW_SKINS, crewLookToken, isCrewColor, parseCrewLook } from "../../lib/crew/crew-looks";
import { CrewFace, CrewFaceStack, type CrewFaceSize } from "./CrewFace";

const SIZES: Record<CrewFaceSize, string> = { xs: "size-4", sm: "size-5", md: "size-7" };
const CREW_SOURCES = ["src/renderer/components/crew", "src/renderer/lib/crew"];

describe("crew faces", () => {
	it("draws every character at every size", () => {
		for (const character of BOT_CHARACTERS) {
			for (const [size, sizeClass] of Object.entries(SIZES) as Array<[CrewFaceSize, string]>) {
				const { container, unmount } = render(<CrewFace member={{ look: botLookToken(BOT_COLORS[0], character) }} size={size} />);
				const face = container.querySelector("svg");
				expect(face?.dataset.crewFace).toBe(character);
				expect(face?.getAttribute("class")).toContain(sizeClass);
				expect(face?.getAttribute("aria-hidden")).toBe("true");
				// A body, a face, two eyes, a smile and a hat.
				expect(face?.children.length).toBeGreaterThanOrEqual(7);
				unmount();
			}
		}
	});

	// The defaults are the daemon's file, which checks only a look's shape: the palette is the app's.
	it("draws every default member's look", () => {
		expect(DEFAULT_CREW.map((member) => member.id)).toEqual(["captain", "designer", "builder", "qa", "reviewer", "pm"]);
		for (const member of DEFAULT_CREW) {
			const [color, character] = member.look.split(".");
			expect(isCrewColor(color ?? ""), member.look).toBe(true);
			expect(isBotCharacter(character ?? ""), member.look).toBe(true);
		}
	});

	it("keeps a picked hat and skin in the look the daemon stores, and leaves older looks as they are", () => {
		for (const { look } of DEFAULT_CREW) expect(crewLookToken(parseCrewLook(look))).toBe(look);
		for (const character of BOT_CHARACTERS) for (const color of CREW_COLORS) for (const hat of CREW_HATS) for (const skin of CREW_SKINS) {
			const token = crewLookToken({ color, character, hat, skin });
			expect(parseCrewLook(token)).toEqual({ color, character, hat, skin });
			// domain.MaxBotColorLength and botTokenPattern.
			expect(token).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/);
		}
	});

	it("paints from the palette and crew tokens only", () => {
		for (const look of ["pink.arranger", "gold.pianist"]) {
			const { container, unmount } = render(<CrewFace member={{ look }} size="md" />);
			const paints = [...container.querySelectorAll<SVGElement>("svg *")].flatMap((node) => [node.style.fill, node.style.stroke]).filter((paint) => paint && paint !== "none");
			expect(paints.length).toBeGreaterThan(0);
			for (const paint of paints) expect(paint).toMatch(/var\(--/);
			unmount();
		}
	});

	it("stacks at most the faces asked for", () => {
		const members = BOT_CHARACTERS.slice(0, 5).map((character, index) => ({ look: botLookToken(BOT_COLORS[index], character), name: character }));
		const { container, rerender } = render(<CrewFaceStack members={members} />);
		expect(container.querySelectorAll("[data-crew-face]")).toHaveLength(3);
		rerender(<CrewFaceStack members={members} max={4} />);
		expect(container.querySelectorAll("[data-crew-face]")).toHaveLength(4);
	});

	it("keeps raw colours out of crew code: they live as tokens in crew.css", () => {
		for (const folder of CREW_SOURCES) {
			const dir = resolve(process.cwd(), folder);
			for (const file of readdirSync(dir).filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."))) {
				const source = readFileSync(resolve(dir, file), "utf8");
				// A colour as code writes one: "#fff", bg-[#fff], rgb(…); not "PR #128" in sample text.
				expect(source.match(/["'`([]\s*#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|rgba?\(|hsla?\(|oklch\(\s*\d/gi), `${folder}/${file}`).toBeNull();
			}
		}
	});
});
