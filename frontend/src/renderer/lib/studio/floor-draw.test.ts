// Fork addition (Crew). The floor's live drawing returns what the boards'
// generator returns, character for character: floor-draw.cases.json holds
// each piece called as the boards call it, with the generator's SVG
// (canvas-src/floor_draw_cases.py writes it).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BOT_COLORS } from "../bot-palette";
import { DEFAULT_CREW } from "../crew/crew-fixtures";
import {
	apple, BOOK, chair, CLIPBOARD, desk, fixed, FLOOR_BODIES, type FloorBody, floorBody, type FloorMember, floorMember, hands, handsAt, head,
	type IslandRow, laptop, type LaptopOptions, MUG, OPEN_BOOK, person, PLAN_HELD, pyFloat, pyRound, seatIsland, type SeatIslandOptions,
} from "./floor-draw";

interface DrawCase {
	fn: string;
	args: unknown[];
	svg: string;
}

const CASES: DrawCase[] = JSON.parse(readFileSync(resolve(process.cwd(), "src/renderer/lib/studio/floor-draw.cases.json"), "utf8"));

const HOLDING: Record<string, string> = { CLIPBOARD, PLAN_HELD, BOOK, MUG, OPEN_BOOK };

/** Each piece called with a case's arguments, in the generator's order. */
const DRAW: Record<string, (args: never) => string> = {
	fixed: ([value, digits]: [number, number]) => fixed(value, digits),
	round: ([value, digits]: [number, number]) => pyFloat(pyRound(value, digits)),
	person: ([member, x, y, pose, cls, innerCls, holding]: [FloorMember, number, number, "sit" | "stand", string, string, string]) =>
		person(member, x, y, pose, { cls, innerCls, holding: holding ? HOLDING[holding] : "" }),
	holding: ([name]: [string]) => HOLDING[name],
	head: ([member, cx, cy, s]: [FloorMember, number, number, number]) => head(member, cx, cy, s),
	hands: ([gx, edge, member, cls]: [number, number, FloorMember, string]) => hands(gx, edge, member, cls),
	handsAt: ([cx, cy, member, cls, facing]: [number, number, FloorMember, string, "gy" | "gx"]) => handsAt(cx, cy, member, cls, facing),
	chair: ([gx, gy, facing]: [number, number, "gy" | "-gy" | "gx"]) => chair(gx, gy, facing),
	desk: ([a, b, w, d, sideways]: [number, number, number, number, boolean]) => desk(a, b, w, d, sideways),
	laptop: ([gx, gy, glow, closed, facing, under]: [number, number, string, boolean, LaptopOptions["facing"], string]) => laptop(gx, gy, { glow, closed, facing, under }),
	apple: ([x, y, s, fill, opacity]: [number, number, number, string, number]) => apple(x, y, s, fill, opacity),
	seatIsland: ([a, row, members, options]: [string, IslandRow, FloorMember[], SeatIslandOptions]) => seatIsland(a, row, members, options),
};

describe("the floor's drawing matches the boards' generator", () => {
	it("has a case for every piece it draws, and draws every case", () => {
		expect(new Set(CASES.map((drawCase) => drawCase.fn))).toEqual(new Set(Object.keys(DRAW)));
	});

	for (const [index, { fn, args, svg }] of CASES.entries()) {
		it(`${fn} #${index}`, () => {
			expect(DRAW[fn](args as never)).toBe(svg);
		});
	}
});

/** Every member the cases draw, by id, with the body the generator gave them. */
function generatorBodies(): Map<string, FloorBody> {
	const bodies = new Map<string, FloorBody>();
	const visit = (value: unknown) => {
		if (Array.isArray(value)) value.forEach(visit);
		else if (value && typeof value === "object" && "body" in value && "id" in value) bodies.set(String(value.id), (value as FloorMember).body);
	};
	CASES.forEach((drawCase) => visit(drawCase.args));
	return bodies;
}

describe("floorBody", () => {
	const fromGenerator = generatorBodies();

	it("keeps the boards' six bodies as the generator draws them", () => {
		for (const [id, body] of Object.entries(FLOOR_BODIES)) expect(fromGenerator.get(id)).toEqual(body);
	});

	it("gives the five default looks the boards' Captain, Designer, Builder, QA and Reviewer", () => {
		expect(DEFAULT_CREW.map((member) => member.id)).toEqual(["captain", "designer", "builder", "qa", "reviewer"]);
		for (const member of DEFAULT_CREW) expect(floorBody(member.look)).toEqual(fromGenerator.get(member.id));
	});

	it("gives another colour its palette hue and another character its default member's hair and skin", () => {
		expect(floorBody("blue.drummer")).toEqual({ ...FLOOR_BODIES.builder, hue: 250 });
		expect(floorBody("amber.tuner")).toEqual({ ...FLOOR_BODIES.reviewer, hue: 85 });
		expect(floorBody("red.listener")).toEqual({ ...FLOOR_BODIES.qa, hue: 25 });
	});

	it("dresses a character no default member has as the Captain", () => {
		expect(floorBody("teal.trumpeter")).toEqual({ ...FLOOR_BODIES.captain, hue: 185 });
		expect(floorBody("pink.crash")).toEqual({ ...FLOOR_BODIES.captain, hue: 350 });
	});

	it("falls back cleanly on tokens it doesn't know", () => {
		// A plain colour is the Conductor, so the Captain's hair, in that colour.
		expect(floorBody("green")).toEqual({ ...FLOOR_BODIES.captain, hue: 145 });
		// A colour the palette lacks keeps the character's own member's colour.
		expect(floorBody("gold.arranger")).toEqual(FLOOR_BODIES.designer);
		expect(floorBody("gold.planner")).toEqual(FLOOR_BODIES.captain);
		expect(floorBody("")).toEqual(FLOOR_BODIES.captain);
		expect(floorBody("...")).toEqual(FLOOR_BODIES.captain);
	});

	it("draws a crew member with their own id, name and body", () => {
		expect(floorMember({ id: "m-7", name: "Ada", look: "blue.arranger" })).toEqual({ id: "m-7", name: "Ada", body: { ...FLOOR_BODIES.designer, hue: 250 } });
	});

	it("takes each palette colour's hue from the app's tokens", () => {
		const tokens = readFileSync(resolve(process.cwd(), "src/styles/tokens.css"), "utf8");
		const defined = [...tokens.matchAll(/--account-color-(\w+): oklch\(.* (\d+(?:\.\d+)?)\);/g)].map(([, color, hue]) => [color, Number(hue)] as const);
		expect(defined.length).toBeGreaterThanOrEqual(BOT_COLORS.length);
		for (const [color, hue] of defined) expect(floorBody(`${color}.conductor`).hue).toBe(hue);
		expect(new Set(defined.map(([color]) => color))).toEqual(new Set(BOT_COLORS));
	});
});
