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
	apple, BOOK, chair, CLIPBOARD, dash, desk, domeLamp, domeLight, escapeXml, fixed, islandLamp, islandLight, FLOOR_BODIES, type FloorBody, floorBody, type FloorMember, floorMember, hands, handsAt, head, headsRow,
	type IslandRow, laptop, type LaptopOptions, MUG, OPEN_BOOK, person, PLAN_HELD, pyFloat, pyRound, roomPlan, roomSteps, type ScreenRow, seatIsland,
	type SeatIslandOptions, segments, type StepState, tallDash, type TallScreenRow, wallBoard, type WallOptions, type WallSticky,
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
	wallBoard: ([stickies, options]: [Array<[FloorMember, string, WallSticky["column"], number, WallSticky["cls"]]>, WallOptions]) =>
		wallBoard(stickies.map(([member, title, column, row, cls]) => ({ member, title, column, row, cls })), options),
	dash: ([a, rows]: [string, Array<[FloorMember[], string, ScreenRow["steps"]]>]) => dash(a, rows.map(([faces, title, steps]) => ({ faces, title, steps }))),
	tallDash: ([a, rows, more]: [string, Array<[FloorMember[], string, TallScreenRow["steps"], boolean]>, number?]) =>
		tallDash(a, rows.map(([faces, title, steps, placed]) => ({ faces, title, steps, placed })), more),
	segments: ([a, x, y, w, states, newCls]: [string, number, number, number, StepState[], string]) => segments(a, x, y, w, states, newCls),
	headsRow: ([members, x, y, s, step]: [FloorMember[], number, number, number, number]) => headsRow(members, x, y, s, step),
	roomPlan: ([a, title, drafting]: [string, string, boolean]) => roomPlan(a, title, { drafting }),
	roomSteps: ([a, title, steps]: [string, string, Array<[FloorMember, string]>]) => roomSteps(a, title, steps.map(([member, word]) => ({ member, title: word }))),
	domeLight: ([p, gx, gy, z, spread]: [string, number, number, number, number]) => domeLight(p, gx, gy, z, spread),
	domeLamp: ([p, gx, gy, z]: [string, number, number, number]) => domeLamp(p, gx, gy, z),
	islandLight: ([p]: [string]) => islandLight(p),
	islandLamp: ([p]: [string]) => islandLamp(p),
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

describe("tallDash", () => {
	it("prints five rows and a count past them as it prints all seven rows", () => {
		const qa = floorMember({ id: "qa", name: "QA", look: "teal.listener" });
		const rows: TallScreenRow[] = Array.from({ length: 7 }, (_, i) => ({ faces: [qa], title: `Job ${i}`, steps: i % 2 ? null : ["done", "now"], placed: i < 3 }));
		expect(tallDash("s1", rows.slice(0, 5), 2)).toBe(tallDash("s1", rows));
		expect(tallDash("s1", rows)).toContain(">+2 more</text>");
		expect(tallDash("s1", rows.slice(0, 5), 0)).not.toContain("more</text>");
	});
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

describe("live text in the drawing", () => {
	const HOSTILE = `<b>&"'`;
	const ESCAPED = "&lt;b&gt;&amp;&quot;&#39;";
	const qa = floorMember({ id: "qa", name: "QA", look: "teal.listener" });

	it("escapes the five characters markup reads", () => {
		expect(escapeXml(HOSTILE)).toBe(ESCAPED);
		expect(escapeXml("Export notes as CSV")).toBe("Export notes as CSV");
	});

	it("escapes a job's title on the big screen, both sizes", () => {
		const row = (title: string): ScreenRow => ({ faces: [qa], title, steps: ["done", "now"] });
		expect(dash("s1", [row(HOSTILE)])).toContain(`<text x="46" y="19" font-size="10" font-weight="700" fill="#f6f5f4">${ESCAPED}</text>`);
		expect(dash("s1", [row(HOSTILE)])).toBe(dash("s1", [row("TITLE")]).replace("TITLE", ESCAPED));
		const tall = (title: string): TallScreenRow => ({ ...row(title), steps: null, placed: false });
		expect(tallDash("s1", [tall(HOSTILE)])).toContain(`<text x="38" y="15" font-size="8" font-weight="700" fill="#f6f5f4">${ESCAPED}</text>`);
		expect(tallDash("s1", [tall(HOSTILE)])).toBe(tallDash("s1", [tall("TITLE")]).replace("TITLE", ESCAPED));
	});

	it("escapes a sticky's title on the task wall", () => {
		const wall = (title: string) => wallBoard([{ member: qa, title, column: 1, row: 0 }]);
		expect(wall(HOSTILE)).toContain(`<text x="28" y="17" text-anchor="middle" font-size="10" font-weight="600" fill="#2b2a33">${ESCAPED}</text>`);
		expect(wall(HOSTILE)).toBe(wall("TITLE").replace("TITLE", ESCAPED));
	});

	it("escapes the plan's title and steps on the room's screen", () => {
		expect(roomPlan("r1", HOSTILE)).toContain(`<text x="22" y="16" font-size="9.5" font-weight="700" fill="#f6f5f4">${ESCAPED}</text>`);
		expect(roomPlan("r1", HOSTILE)).toBe(roomPlan("r1", "TITLE").replace("TITLE", ESCAPED));
		const steps = roomSteps("r1", HOSTILE, [{ member: qa, title: `${HOSTILE} tests` }]);
		expect(steps).toContain(`<text x="24" y="18" font-size="10" font-weight="700" fill="#f6f5f4">${ESCAPED}</text>`);
		expect(steps).toContain(`<text x="26" y="32" font-size="9" font-weight="600" fill="#f6f5f4">${ESCAPED} tests</text>`);
	});

	it("escapes a member's id where it names a class", () => {
		const odd = { ...qa, id: `x"><script>` };
		expect(head(odd, 0, 0)).toContain('<g class="fl-blink-x&quot;&gt;&lt;script&gt;">');
	});
});
