// Fork addition (Crew). A piece's SVG cut into still and moving runs that
// stack back into the piece.
import { describe, expect, it } from "vitest";
import art from "../../../lib/studio/floor-art.json";
import { floorMember, person, seatIsland } from "../../../lib/studio/floor-draw";
import { blinkOf } from "../../../lib/studio/floor-blinks";
import { BOARD_CREW } from "../../../test/studio-fixtures";
import { type Loop, loopAt, type Matrix, matrixOf, multiply, parseTransform } from "../../../lib/studio/floor-keyframes";
import { cutRuns, jumpLoop, movedAt } from "./floor-layers";

const SVG_NS = "http://www.w3.org/2000/svg";

function parsed(svg: string): Element {
	const root = document.createElementNS(SVG_NS, "g");
	root.innerHTML = svg;
	return root;
}

/** What paints, in paint order: every element that isn't a group, as written. */
function paints(svg: string): string[] {
	return [...parsed(svg).querySelectorAll("*")].filter((element) => element.localName !== "g").map((element) => element.outerHTML);
}

describe("cutting a piece into runs", () => {
	it("jumps someone at a shipped island once, as Floor-Shipped does: their peaks a stagger later for each seat along", () => {
		const svg = person(floorMember(BOARD_CREW[2]), 40, 60, "sit", { cls: "fl-jump-2" });
		const [run] = cutRuns(parsed(svg), { ".fl-jump-2": jumpLoop(2, 5) }).filter((candidate) => candidate.moves);
		expect(run.moves?.element.getAttribute("class")).toBe("fl-jump-2");
		const loop = run.moves!.loop;
		const y = (t: number) => loopAt(loop, "transform", t)[0]?.[1][0] ?? 0;
		// Frames at 0, 0.18 (12 px up), 0.45, 0.63 (7 px up) and 0.9 s, each after the first 2 × 0.054 s later here.
		expect(art.moments.shipped.jump.stagger).toBe(0.054);
		expect(y(4.9)).toBe(0);
		expect(y(5)).toBe(0);
		expect(y(5 + 0.18 + 0.108)).toBeCloseTo(-12, 6);
		expect(y(5 + 0.45 + 0.108)).toBeCloseTo(0, 6);
		expect(y(5 + 0.63 + 0.108)).toBeCloseTo(-7, 6);
		expect(y(5 + 0.9 + 0.108)).toBeCloseTo(0, 6);
		expect(y(5 + 3)).toBe(0);
		const head = jumpLoop(0, 5);
		expect(head.track.keyframes.map((frame) => frame.offset * head.period)).toEqual(art.moments.shipped.jump.frames.map((frame) => expect.closeTo(frame.at, 9)));
	});

	it("keeps a piece with nothing moving whole", () => {
		const svg = '<g transform="translate(5 5)"><circle r="2"></circle></g><rect width="3" height="3"></rect>';
		expect(cutRuns(parsed(svg))).toEqual([{ svg }]);
	});

	it("cuts around each moving element in paint order, each run inside the groups it sits in", () => {
		const svg = '<g transform="translate(5 5)"><circle r="7"></circle><g class="fl-blink-qa"><circle r="1"></circle></g><path d="M0 0h2"></path></g><rect width="3" height="3"></rect>';
		const runs = cutRuns(parsed(svg));
		expect(runs.map((run) => run.svg)).toEqual([
			'<g transform="translate(5 5)"><circle r="7"></circle></g>',
			'<g transform="translate(5 5)"><g class="fl-blink-qa"><circle r="1"></circle></g></g>',
			'<g transform="translate(5 5)"><path d="M0 0h2"></path></g><rect width="3" height="3"></rect>',
		]);
		expect(runs.map((run) => run.moves?.loop)).toEqual([undefined, art.loops.rules[".fl-blink-qa"], undefined]);
		expect(runs[1].moves?.element.getAttribute("class")).toBe("fl-blink-qa");
	});

	it("gives each typing hand a run of its own", () => {
		const svg = '<g class="fl-type"><ellipse class="fl-hl t"></ellipse><ellipse class="fl-hr t"></ellipse></g>';
		expect(cutRuns(parsed(svg)).map((run) => [run.svg, run.moves?.loop])).toEqual([
			['<g class="fl-type"><ellipse class="fl-hl t"></ellipse></g>', art.loops.rules[".fl-type .fl-hl"]],
			['<g class="fl-type"><ellipse class="fl-hr t"></ellipse></g>', art.loops.rules[".fl-type .fl-hr"]],
		]);
	});

	it("blinks a member the boards don't draw on one of the boards' rhythms", () => {
		const added = floorMember({ ...BOARD_CREW[1], id: "m-writer" });
		const runs = cutRuns(parsed(person(added, 0, 0, "sit")));
		// Their eyes carry the class of the boards' blink they take, so the boards' own rule moves them.
		expect(runs.map((run) => run.moves?.loop)).toEqual([undefined, art.loops.rules[`.fl-blink-${blinkOf("m-writer")}` as keyof typeof art.loops.rules], undefined]);
	});

	it("refuses to cut open a group that acts as a whole, or to move an element with its own transform", () => {
		expect(() => cutRuns(parsed('<g opacity="0.5"><rect></rect><g class="sf-glow"><circle></circle></g></g>'))).toThrow("opacity");
		expect(() => cutRuns(parsed('<g class="sf-bug" transform="translate(1 1)"><circle></circle></g>'))).toThrow("own transform");
	});

	it("cuts a typing island into runs that paint all of it once, in its order", () => {
		const members = BOARD_CREW.slice(1, 5).map(floorMember);
		const svg = seatIsland("sf", [1.98, 3.4], members, {
			here: members.map((member) => member.id),
			typing: ["designer", "builder", "qa"],
			captain: floorMember(BOARD_CREW[0]),
			pen: "builder",
			pool: true,
		});
		const runs = cutRuns(parsed(svg));
		expect(runs.flatMap((run) => paints(run.svg))).toEqual(paints(svg));
		// The Captain's and four members' eyes; three typists' hands, two each, and glows; QA's bug.
		const moving = runs.flatMap((run) => (run.moves ? [run.moves.element.getAttribute("class")] : []));
		expect(moving.filter((name) => name?.startsWith("fl-blink-"))).toHaveLength(5);
		expect(moving.filter((name) => name?.startsWith("fl-h"))).toHaveLength(6);
		expect(moving.filter((name) => name === "sf-glow")).toHaveLength(3);
		expect(moving.filter((name) => name === "sf-bug")).toHaveLength(1);
		// Still runs only between moving ones.
		expect(runs.some((run, index) => index > 0 && !run.moves && !runs[index - 1].moves)).toBe(false);
	});
});

describe("a moving element at rest", () => {
	it("is drawn with its own transform and opacity, as the boards draw it with animations off", () => {
		const before: Matrix = [2, 0.5, -0.25, 1.5, 30.2, -7.1];
		const after: Matrix = [0.4, 0.1, 0.3, 0.9, -3.3, 12.7];
		const own: Loop = { period: 2, delay: 1, track: { base: { transform: "translate(3px, -4px) rotate(30deg) scale(1.5)", opacity: "0.35" }, keyframes: [{ offset: 0.5, easing: "linear", transform: "translateY(-9px)", opacity: "1" }] } };
		for (const loop of [own, jumpLoop(2, 5), ...Object.values(art.loops.rules)] as Loop[]) {
			const { base } = loop.track;
			expect(movedAt({ loop, before, after }, null)).toEqual({
				motion: multiply(multiply(before, matrixOf(parseTransform(base.transform))), after),
				opacity: Number.parseFloat(base.opacity),
			});
		}
	});
});
