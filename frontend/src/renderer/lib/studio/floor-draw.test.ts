// Fork addition (Crew). The floor's live drawing returns what the boards'
// generator returns, character for character: floor-draw.cases.json holds
// each piece called as the boards call it, with the generator's SVG
// (canvas-src/floor_draw_cases.py writes it).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BOT_COLORS } from "../bot-palette";
import { escapeHtml } from "@pierre/words/html";
import { DEFAULT_CREW } from "../crew/crew-fixtures";
import {
	apple, BOOK, chair, CLIPBOARD, dash, desk, FLOOR_BODIES, type FloorBody, floorBody, type FloorMember, floorMember, hands, handsAt, head, headsRow,
	laptop, type LaptopOptions, MUG, person, PLAN_HELD, roomPlan, roomSteps, type ScreenRow, seatIsland,
	type SeatIslandOptions, segments, type StepState, tallDash, type TallScreenRow, wallBoard, type WallOptions, type WallSticky,
} from "./floor-draw";
import { chairOf, type IslandRow, iso, seatGx } from "./floor-layout";
import { blinkOf } from "./floor-blinks";
import { fixed, pyFloat, pyRound } from "./py-number";

interface DrawCase {
	fn: string;
	args: unknown[];
	svg: string;
}

/** The default crew's QA, as the app keeps it. */
const QA = DEFAULT_CREW[3];

const CASES: DrawCase[] = JSON.parse(readFileSync(resolve(process.cwd(), "src/renderer/lib/studio/floor-draw.cases.json"), "utf8"));

const HOLDING: Record<string, string> = { CLIPBOARD, PLAN_HELD, BOOK, MUG };

/** Each piece called with a case's arguments, in the generator's order. */
const DRAW: Record<string, (args: never) => string> = {
	fixed: ([value, digits]: [number, number]) => fixed(value, digits),
	round: ([value, digits]: [number, number]) => pyFloat(pyRound(value, digits)),
	person: ([member, x, y, pose, cls, holding]: [FloorMember, number, number, "sit" | "stand", string, string]) =>
		person(member, x, y, pose, { cls, holding: holding ? HOLDING[holding] : "" }),
	holding: ([name]: [string]) => HOLDING[name],
	head: ([member, cx, cy, s]: [FloorMember, number, number, number]) => head(member, cx, cy, s),
	hands: ([gx, edge, member, cls]: [number, number, FloorMember, string]) => hands(gx, edge, member, cls),
	handsAt: ([cx, cy, member, cls, facing]: [number, number, FloorMember, string, "gy" | "gx"]) => handsAt(cx, cy, member, cls, facing),
	chair: ([gx, gy, facing]: [number, number, "gy" | "gx"]) => chair(gx, gy, facing),
	desk: ([a, b, w, d, sideways]: [number, number, number, number, boolean]) => desk(a, b, w, d, sideways),
	laptop: ([gx, gy, glow, facing, under]: [number, number, string, LaptopOptions["facing"], string]) => laptop(gx, gy, { glow, facing, under }),
	apple: ([x, y]: [number, number]) => apple(x, y),
	seatIsland: ([a, row, members, options]: [string, IslandRow, FloorMember[], SeatIslandOptions]) => seatIsland(a, row, members, options),
	wallBoard: ([stickies, options]: [Array<[FloorMember, string, WallSticky["column"], number]>, WallOptions]) =>
		wallBoard(stickies.map(([member, title, column, row]) => ({ member, title, column, row })), options),
	dash: ([a, rows]: [string, Array<[FloorMember[], string, ScreenRow["steps"]]>]) => dash(a, rows.map(([faces, title, steps]) => ({ faces, title, steps }))),
	tallDash: ([a, rows, more]: [string, Array<[FloorMember[], string, TallScreenRow["steps"], boolean]>, number]) =>
		tallDash(a, rows.map(([faces, title, steps, placed]) => ({ faces, title, steps, placed })), more),
	segments: ([a, x, y, w, states]: [string, number, number, number, StepState[]]) => segments(a, x, y, w, states),
	headsRow: ([members, x, y, s, step]: [FloorMember[], number, number, number, number]) => headsRow(members, x, y, s, step),
	roomPlan: ([a, title, drafting]: [string, string, boolean]) => roomPlan(a, title, { drafting }),
	roomSteps: ([a, title, steps]: [string, string, Array<[FloorMember, string]>]) => roomSteps(a, title, steps.map(([member, word]) => ({ member, title: word }))),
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

describe("seatIsland", () => {
	it("leaves a gone member's desk out and keeps everyone else at their own desk", () => {
		const row: IslandRow = [1.98, 3.4];
		const [builder, qa] = [floorMember(DEFAULT_CREW[2]), floorMember(QA)];
		const svg = seatIsland("sf", row, [builder, undefined, qa], { here: [builder.id, qa.id], head: null });
		const chairAt = (index: number) => chairOf(seatGx(row[0], index), row[1]);
		expect(svg).toContain(chair(...chairAt(0)));
		expect(svg).not.toContain(chair(...chairAt(1)));
		expect(svg).toContain(chair(...chairAt(2)));
		expect(svg).toContain(person(qa, ...iso(chairAt(2)), "sit"));
	});
});

describe("tallDash", () => {
	it("prints at most five rows, then the count past them", () => {
		const qa = floorMember(QA);
		const rows: TallScreenRow[] = Array.from({ length: 7 }, (_, i) => ({ faces: [qa], title: `Job ${i}`, steps: i % 2 ? null : ["done", "now"], placed: i < 3 }));
		expect(tallDash("s1", rows, 2)).toBe(tallDash("s1", rows.slice(0, 5), 2));
		expect(tallDash("s1", rows.slice(0, 5), 2)).toContain(">+2 more</text>");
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

	it("gives the six default looks the boards' Captain, Designer, Builder, QA, Reviewer and PM", () => {
		expect(DEFAULT_CREW.map((member) => member.id)).toEqual(["captain", "designer", "builder", "qa", "reviewer", "pm"]);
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
		expect(floorMember({ id: "m-7", name: "Ada", look: "blue.arranger" })).toEqual({ id: "m-7", name: "Ada", body: { ...FLOOR_BODIES.designer, hue: 250 }, blink: blinkOf("m-7") });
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
	const qa = floorMember(QA);

	it("escapes the five characters markup reads", () => {
		expect(escapeHtml(HOSTILE)).toBe(ESCAPED);
		expect(escapeHtml("Export notes as CSV")).toBe("Export notes as CSV");
	});

	it("escapes a job's title on the big screen, both sizes", () => {
		const row = (title: string): ScreenRow => ({ faces: [qa], title, steps: ["done", "now"] });
		expect(dash("s1", [row(HOSTILE)])).toContain(`<text x="46" y="19" font-size="10" font-weight="700" fill="#f6f5f4">${ESCAPED}</text>`);
		expect(dash("s1", [row(HOSTILE)])).toBe(dash("s1", [row("TITLE")]).replace("TITLE", ESCAPED));
		const tall = (title: string): TallScreenRow => ({ ...row(title), steps: null, placed: false });
		expect(tallDash("s1", [tall(HOSTILE)], 0)).toContain(`<text x="38" y="15" font-size="8" font-weight="700" fill="#f6f5f4">${ESCAPED}</text>`);
		expect(tallDash("s1", [tall(HOSTILE)], 0)).toBe(tallDash("s1", [tall("TITLE")], 0).replace("TITLE", ESCAPED));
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

	it("names the eyes' class by the member's blink, never their id", () => {
		const odd = floorMember({ ...DEFAULT_CREW[3], id: `x"><script>` });
		expect(head(odd, 0, 0)).toContain(`<g class="fl-blink-${blinkOf(odd.id)}">`);
		expect(head(odd, 0, 0)).not.toContain("script");
	});
});
