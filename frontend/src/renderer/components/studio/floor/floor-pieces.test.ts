// Fork addition (Crew). What the Studio floor draws at a moment: islands as
// one picture each with whoever sits at them, the sofa behind the lounge
// table, everyone else as a card where they stand, and the big screen's two
// sizes.
import { beforeAll, describe, expect, it } from "vitest";
import art from "../../../lib/studio/floor-art.json";
import { dash, floorMember, penAt, penObject, penSpotOf, person, PLAN_HELD, seatIsland, tallDash } from "../../../lib/studio/floor-draw";
import { valueAt } from "../../../lib/studio/floor-keyframes";
import { fixed } from "../../../lib/studio/py-number";
import { ISLAND_SLOTS, iso, layoutFloor, seatGx } from "../../../lib/studio/floor-layout";
import { buildFloor, type FloorIsland, type FloorModel } from "../../../lib/studio/floor-model";
import { atRest, KICKOFF, type MomentPerson, PEN, PEN_WALL } from "../../../lib/studio/floor-player";
import { SOFA_SEAT_Z } from "../../../lib/studio/floor-throws";
import type { CrewJob } from "../../../types/crew";
import { BOARD_CREW, darkModeJob, exportCsvKicked, exportCsvRunning, exportCsvShipped, exportCsvWaiting, floorJob, floorTasks, stubTextWidth } from "../../../test/studio-fixtures";
import { shownFloorAt } from "./floor-frame";
import { jumpLoop } from "./floor-layers";
import { carriedPen, confetti, drawFloor, floorDrawer, foosballAt, islandsShown, paperPlane } from "./floor-pieces";
import { alongGx, CARD } from "./floor-stage";

/** Type measured at 5 board px a character, so what fits is plain to see. */
beforeAll(() => {
	stubTextWidth(5);
});

const still = (floor: FloorModel): MomentPerson[] => layoutFloor(floor).people.map(atRest);
const draw = (jobs: CrewJob[], people?: (floor: FloorModel) => MomentPerson[]) => {
	const floor = buildFloor(jobs, BOARD_CREW);
	return { floor, drawing: drawFloor({ floor, people: (people ?? still)(floor), jobs }, BOARD_CREW) };
};

describe("the floor's drawing", () => {
	it("draws an island as one picture with whoever sits at it, in an upright plane in front of its seats", () => {
		const { floor, drawing } = draw([darkModeJob()]);
		const [island] = floor.islands;
		const piece = drawing.pieces.find((candidate) => candidate.key === `island-${island.jobId}`);
		const { corner, edge } = ISLAND_SLOTS[island.slot];
		expect(piece?.plane).toEqual(alongGx(edge + 0.55));
		const members = island.desks.map((desk) => floorMember(BOARD_CREW.find((member) => member.id === desk.memberId)!));
		const here = island.desks.filter((desk) => desk.occupant === "here").map((desk) => desk.memberId);
		expect(piece?.svg).toBe(seatIsland("sf", [corner, edge], members, {
			here,
			typing: here.filter((memberId) => floor.people.find((person) => person.memberId === memberId)?.state === "working"),
			head: "here",
			empty: island.desks.filter((desk) => desk.occupant === "empty").map((desk) => desk.memberId),
			pen: "builder",
			pool: true,
			captain: floorMember(BOARD_CREW[0]),
		}));
		// Those at the island are in its picture, not cards of their own.
		const cards = drawing.pieces.filter((candidate) => candidate.key.startsWith("person-")).map((candidate) => candidate.key);
		for (const memberId of [...here, "captain"]) expect(cards).not.toContain(`person-${memberId}`);
	});

	it("seats the sofa behind the lounge table, and stands everyone else as a card where they are, lifted mid-step", () => {
		const walker: MomentPerson = { memberId: "qa", at: [9.6, 3], pose: "stand", lift: 2, walking: true };
		const { drawing } = draw([darkModeJob()], (floor) => [...still(floor).filter((person) => person.memberId !== "qa"), walker]);
		// The Reviewer, called last, is on the sofa: in the back layer, not a card.
		expect(drawing.pieces.some((piece) => piece.key === "person-reviewer")).toBe(false);
		expect(drawing.back.join("")).toContain("fl-blink-reviewer");
		expect(drawing.pieces.find((piece) => piece.key === "person-qa")).toMatchObject({ plane: CARD, at: [9.6, 3, 2] });
		// QA left their desk: the island draws it without them.
		const island = drawing.pieces.find((piece) => piece.key.startsWith("island-"));
		expect(island?.svg).not.toContain("fl-blink-qa");
	});

	it("shows the floor before's islands until they go and the floor after's once they are up", () => {
		const before = buildFloor([darkModeJob()], BOARD_CREW);
		const after = buildFloor([exportCsvRunning], BOARD_CREW, before);
		const view = (gone: string[], up: string[]) => islandsShown({ floor: after, previous: before, people: [], gone: new Set(gone), up: new Set(up), jobs: [] }).map((island) => island.jobId);
		expect(view([], [])).toEqual(["dark-mode"]);
		expect(view(["dark-mode"], [])).toEqual([]);
		expect(view(["dark-mode"], ["export-csv"])).toEqual(["export-csv"]);
		expect(islandsShown({ floor: after, people: [], jobs: [] }).map((island) => island.jobId)).toEqual(["export-csv"]);
	});

	it("lists two jobs roomy on the big screen and more in tight rows, and shows the quiet screen with none", () => {
		const two = [darkModeJob(), exportCsvRunning];
		const { floor: both, drawing: roomy } = draw(two);
		const faces = (ids: readonly string[]) => ids.map((id) => floorMember(BOARD_CREW.find((member) => member.id === id)!));
		expect(roomy.back.join("")).toContain(dash("sf", both.screen.map((row) => ({ faces: faces(row.faces), title: row.title, steps: row.steps }))));
		const three = [...two, floorJob("login", "planning", 3, { captain: "working" })];
		const { floor, drawing: tight } = draw(three);
		expect(tight.back.join("")).toContain(tallDash("sf", floor.screen.map((row) => ({
			faces: faces(row.faces),
			title: row.title,
			steps: row.status === "running" ? row.steps : null,
			placed: !row.faded,
		})), floor.screenMore));
		const { drawing: quiet } = draw([]);
		expect(quiet.back.join("")).toContain("sf-z0");
	});

	it("cuts a title too long for its frame with an ellipsis", () => {
		const long = darkModeJob({}, { title: "Dark mode for the editor and every settings page" });
		const { drawing } = draw([long]);
		// A roomy row holds 95 px of title: 18 characters and the ellipsis.
		expect(drawing.back.join("")).toContain(">Dark mode for the…</text>");
		expect(drawing.back.join("")).not.toContain("every settings page");
	});

	it("puts the room's table sitters between its far chairs and its table", () => {
		const waiting = floorJob("export-csv", "awaiting_approval", 2, { captain: "waiting", designer: "idle", builder: "idle", qa: "idle" });
		const { drawing } = draw([waiting]);
		const far = drawing.pieces.find((piece) => piece.key === "meeting-chairs-far");
		const table = drawing.pieces.find((piece) => piece.key === "meeting-table");
		const sitter = drawing.pieces.find((piece) => piece.key === "person-designer");
		// An upright plane along gx stands at its gy, which is its offset.
		expect(sitter?.at?.[1]).toBeGreaterThan(far?.plane.offset ?? Infinity);
		expect(sitter?.at?.[1]).toBeLessThan(table?.plane.offset ?? -Infinity);
	});

	it("flies a plane along the boards' arc, nose along its path, its trail drawn up to it", () => {
		// An arc 70 px over the higher end (Edge-Called's): halfway along it the plane points 11° down.
		const plane = paperPlane([100, 200], [300, 240], 0.5, 70);
		expect(plane).toContain('d="M100.0 200.0 Q200.0 130.0 300.0 240.0"');
		expect(plane).toContain('stroke-dashoffset="50.0"');
		expect(plane).toContain('transform="translate(200.0 175.0) rotate(11)"');
	});

	it("draws planes over the name tags, a call to the sofa landing on its sitter as the boards aim it", () => {
		const jobs = [darkModeJob()];
		const floor = buildFloor(jobs, BOARD_CREW);
		const people = still(floor);
		const drawing = drawFloor({ floor, people, jobs, planes: [{ from: "captain", to: "reviewer", progress: 0.5 }] }, BOARD_CREW);
		const sofa = people.find((person) => person.memberId === "reviewer")!.at;
		const [x, y] = iso(sofa, SOFA_SEAT_Z);
		expect(drawing.top).toContain(` ${fixed(x + 2, 1)} ${fixed(y - 40, 1)}"`);
		expect(drawing.top).toContain('data-floor-plane="0.50"');
		expect(drawing.front.join("")).not.toContain("data-floor-plane");
	});

	it("draws your desk while a plan waits as Your Yes does, the dim last over everything in front", () => {
		const waiting = draw([exportCsvWaiting, darkModeJob()]).drawing.front.join("");
		expect(waiting).toContain(art.yes.desk + art.yes.monitor);
		expect(waiting.endsWith(art.yes.dim)).toBe(true);
		const idle = draw([darkModeJob()]).drawing.front.join("");
		expect(idle).toContain(art.front.yourDesk.idle);
		expect(idle).not.toContain("sf-dim");
	});

	it("has the Captain carry the plan the whole way to your desk, its tag still working until it arrives", () => {
		const jobs = [exportCsvWaiting, darkModeJob()];
		const walking = (floor: FloorModel): MomentPerson[] => still(floor).map((one) => (one.memberId === "captain" ? { ...one, at: [9.6, 4.4], pose: "stand", walking: true } : one));
		const { drawing } = draw(jobs, walking);
		const [x, y] = iso([0, 0]);
		expect(drawing.pieces.find((piece) => piece.key === "person-captain")?.svg).toBe(person(floorMember(BOARD_CREW[0]), x, y, "stand", { holding: PLAN_HELD }));
		const before = buildFloor([floorJob("export-csv", "planning", 2, { captain: "working" }), darkModeJob()], BOARD_CREW);
		const after = buildFloor(jobs, BOARD_CREW, before);
		const captain = (floor: FloorModel) => floor.people.find((candidate) => candidate.memberId === "captain")!;
		expect(captain(after).state).toBe("waiting");
		expect(captain(shownFloorAt({ floor: after, previous: before }, { bell: -1 })).state).toBe("working");
		expect(shownFloorAt({ floor: after, previous: before }, { bell: 0 })).toBe(after);
		expect(shownFloorAt({ floor: after, previous: before }, undefined)).toBe(after);
	});

	it("slides the stickies and steps the big screen around the pen's landing, as Pass the Pen does", () => {
		const before = buildFloor([darkModeJob()], BOARD_CREW);
		const handedOn = darkModeJob({ builder: "done", qa: "working" }, {
			pen: "qa",
			tasks: floorTasks("dark-mode", [["Tokens", "designer", "done"], ["Switch", "builder", "done"], ["Tests", "qa", "in_progress"], ["Review", "reviewer", "pending"]]),
		});
		const after = buildFloor([handedOn], BOARD_CREW, before);
		const at = (seconds: number) => drawFloor({ floor: after, previous: before, people: still(after), jobs: [handedOn], handover: new Map([["dark-mode", seconds]]) }, BOARD_CREW).back.join("");
		const sticky = (svg: string, title: string) => {
			const found = new RegExp(`translate\\(([-\\d.]+) ([-\\d.]+)\\)"><rect[^<]*></rect><rect[^<]*></rect><text[^>]*>${title}</text>`).exec(svg);
			return found && [Number(found[1]), Number(found[2])];
		};
		// The wall's columns are 73.6 px apart, a sticky 28 px left of its column's middle; roomy rows 30 px apart from 22.
		const px = (value: number) => Math.round(value * 10) / 10;
		const spot = (column: number, row: number) => [73.6 * column + 36.8 - 28, 22 + 30 * row];
		const halfway = (a: number[], b: number[]) => [px((a[0] + b[0]) / 2), px((a[1] + b[1]) / 2)];
		// Switch, going to done, slides over the 0.36 s before the pen lands; Tests, going to doing, the 0.36 s after.
		expect(PEN_WALL).toMatchObject({ slide: 0.36, toDone: -0.36, toDoing: 0, easing: "ease-in-out" });
		expect(sticky(at(-0.5), "Switch")).toEqual(spot(1, 0).map(px));
		expect(sticky(at(-0.18), "Switch")).toEqual(halfway(spot(1, 0), spot(2, 1)));
		expect(sticky(at(-0.18), "Tests")).toEqual(spot(0, 0).map(px));
		expect(sticky(at(0.18), "Switch")).toEqual(spot(2, 1).map(px));
		expect(sticky(at(0.18), "Tests")).toEqual(halfway(spot(0, 0), spot(1, 0)));
		expect(sticky(at(0.5), "Tests")).toEqual(spot(1, 0).map(px));
		// The big screen shows the floor before's steps until the pen lands, then fades to the floor after's over 0.135 s.
		// The big screen's rows: between its frame and the island's light drawn right after it.
		const [head, tail] = art.back.bigScreen.split("@@DASH@@");
		const screen = (svg: string) => svg.slice(svg.indexOf(head) + head.length, svg.indexOf(tail + art.back.islandLight));
		const screenOf = (floor: FloorModel, jobs: CrewJob[]) => screen(drawFloor({ floor, people: still(floor), jobs }, BOARD_CREW).back.join(""));
		expect(screen(at(-0.1))).toBe(screenOf(before, [darkModeJob()]));
		expect(screen(at(PEN_WALL.screenFade / 2))).toBe(`<g opacity="0.500">${screenOf(before, [darkModeJob()])}</g><g opacity="0.500">${screenOf(after, [handedOn])}</g>`);
		expect(screen(at(PEN_WALL.screenFade))).toBe(screenOf(after, [handedOn]));
		expect(PEN_WALL.screenFade).toBe(0.135);
		// Frames that show the same wall and screen keep the same layers: nothing behind everyone is written again.
		const frames = floorDrawer();
		const backAt = (seconds: number) => frames({ floor: after, previous: before, people: still(after), jobs: [handedOn], handover: new Map([["dark-mode", seconds]]) }, BOARD_CREW).back;
		const early = backAt(-0.9);
		expect(backAt(-0.6)).toBe(early);
		expect(backAt(-0.18)).not.toBe(early);
	});

	it("fades an island with the moment and packs the foosball table away (or brings it back) as the island filling (or freeing) the last slot fades", () => {
		const first = { jobId: "a", slot: 0, desks: [] };
		const row2 = { jobId: "b", slot: 3, desks: [] };
		expect(foosballAt([first], undefined)).toBe(1);
		expect(foosballAt([first, row2], undefined)).toBe(0);
		expect(foosballAt([first, row2], new Map([["b", 0.25]]))).toBe(0.75);
		expect(foosballAt([first, row2], new Map([["a", 0.5]]))).toBe(0.5);
		const before = buildFloor([darkModeJob()], BOARD_CREW);
		const drawing = drawFloor({ floor: before, previous: before, people: still(before), jobs: [darkModeJob()], fade: new Map([["dark-mode", 0.4]]) }, BOARD_CREW);
		expect(drawing.pieces.find((piece) => piece.key === "island-dark-mode")?.opacity).toBe(0.4);
	});

	it("puts a kicked-off plan up row by row and holds back the pen, the typing and the first step until work starts", () => {
		const plan = { summary: "Dark mode", steps: ["Tokens", "Switch", "Tests"] };
		const job = darkModeJob({}, { plan });
		const floor = buildFloor([job], BOARD_CREW);
		const view = { floor, previous: floor, people: still(floor), jobs: [job], kickoff: "dark-mode", rows: [1, 0.5, 0] };
		const waitingWork = new Map([["dark-mode", -1]]);
		const waitingFloor = shownFloorAt({ floor, previous: floor }, { work: waitingWork });
		expect(waitingFloor.screen[0].steps).toEqual(["todo", "todo", "todo", "todo"]);
		expect(waitingFloor.islands[0].pen).toBeUndefined();
		const waiting = drawFloor({ ...view, floor: waitingFloor, work: waitingWork }, BOARD_CREW);
		expect(waiting.back.join("")).toContain('class="sf-row0">');
		expect(waiting.back.join("")).toContain('class="sf-row1" opacity="0.500">');
		expect(waiting.back.join("")).not.toContain("sf-row2");
		expect(waiting.back.join("")).not.toContain("sf-now");
		expect(waiting.back.join("")).not.toContain("sf-segnow");
		const island = (drawing: typeof waiting) => drawing.pieces.find((piece) => piece.key === "island-dark-mode")!.svg;
		expect(island(waiting)).not.toContain(penObject());
		expect(island(waiting)).not.toContain("fl-type");
		const working = drawFloor(view, BOARD_CREW);
		expect(working.back.join("")).toContain("sf-now");
		expect(working.back.join("")).toContain("sf-segnow");
		expect(island(working)).toContain(penObject());
		expect(island(working)).toContain("fl-type");
		// Stickies fade in with the plan's rows; extra tasks beyond the plan's steps take the last row's opacity.
		const fading = drawFloor({ ...view, stickies: new Map([["dark-mode", [1, 0.5, 0]]]) }, BOARD_CREW).back[1];
		expect(fading).toContain(">Tokens</text>");
		expect(fading).toContain('<g opacity="0.500"><g><g transform=');
		expect(fading).toContain(">Switch</text>");
		expect(fading).not.toContain(">Tests</text>");
		expect(fading).not.toContain(">Review</text>");
		// Fewer tasks than plan steps still use their own row index.
		const fewer = darkModeJob({}, { plan, tasks: floorTasks("dark-mode", [["Tokens", "designer", "pending"], ["Switch", "builder", "pending"]]) });
		const fewerFloor = buildFloor([fewer], BOARD_CREW);
		const fewerWall = drawFloor({ floor: fewerFloor, people: still(fewerFloor), jobs: [fewer], stickies: new Map([["dark-mode", [1, 0.25, 0]]]) }, BOARD_CREW).back[1];
		expect(fewerWall).toContain(">Tokens</text>");
		expect(fewerWall).toContain('<g opacity="0.250">');
		expect(fewerWall).toContain(">Switch</text>");
	});

	it("slides the holder's sticky into doing when work starts and smoothly glides the remaining stickies up to close the gap", () => {
		const kicked = darkModeJob({ designer: "working", builder: "idle" }, {
			pen: "designer",
			tasks: floorTasks("dark-mode", [["Tokens", "designer", "in_progress"], ["Switch", "builder", "pending"], ["Tests", "qa", "pending"], ["Review", "reviewer", "pending"]]),
		});
		const floor = buildFloor([kicked], BOARD_CREW);
		const wallAt = (seconds?: number) => drawFloor({ floor, previous: floor, people: still(floor), jobs: [kicked], work: seconds === undefined ? undefined : new Map([["dark-mode", seconds]]) }, BOARD_CREW).back[1];
		const sticky = (svg: string, title: string) => {
			const found = new RegExp(`translate\\(([-\\d.]+) ([-\\d.]+)\\)"><rect[^<]*></rect><rect[^<]*></rect><text[^>]*>${title}</text>`).exec(svg);
			return found && [Number(found[1]), Number(found[2])];
		};
		const px = (value: number) => Math.round(value * 10) / 10;
		const colX = (column: number) => px(73.6 * column + 36.8 - 28);
		const tightestY = (row: number) => px(19 + 17 * row);
		const slide = KICKOFF.stickySlide;
		expect(slide).toBe(0.66);
		// Before work: all four in to do with Floor-Kickoff's tightest spacing (height 16, step 17, top 19).
		const before = wallAt(-0.5);
		expect(before).toContain('width="56" height="16"');
		expect(sticky(before, "Tokens")).toEqual([colX(0), tightestY(0)]);
		expect(sticky(before, "Switch")).toEqual([colX(0), tightestY(1)]);
		expect(sticky(before, "Review")).toEqual([colX(0), tightestY(3)]);
		// Halfway through the slide: Tokens halfway into doing, others still at rows 1–3.
		const midSlide = wallAt(slide / 2);
		expect(sticky(midSlide, "Tokens")).toEqual([px((colX(0) + colX(1)) / 2), tightestY(0)]);
		expect(sticky(midSlide, "Switch")).toEqual([colX(0), tightestY(1)]);
		// After the slide: Tokens in doing, others still at rows 1–3 before closing the gap.
		const afterSlide = wallAt(slide);
		expect(sticky(afterSlide, "Tokens")).toEqual([colX(1), tightestY(0)]);
		expect(sticky(afterSlide, "Switch")).toEqual([colX(0), tightestY(1)]);
		// Halfway through the gap-close glide: Switch/Tests/Review halfway up one row each, still tightest spacing.
		const midGlide = wallAt(slide * 1.5);
		expect(midGlide).toContain('width="56" height="16"');
		expect(sticky(midGlide, "Tokens")).toEqual([colX(1), tightestY(0)]);
		expect(sticky(midGlide, "Switch")).toEqual([colX(0), px((tightestY(1) + tightestY(0)) / 2)]);
		expect(sticky(midGlide, "Review")).toEqual([colX(0), px((tightestY(3) + tightestY(2)) / 2)]);
		// After the glide: settled packed spacing (3 in to do -> Edge-Called's tight spacing, height 18, step 22, top 20).
		const afterGlide = wallAt(slide * 2);
		expect(afterGlide).toContain('width="56" height="18"');
		expect(sticky(afterGlide, "Tokens")).toEqual([colX(1), 20]);
		expect(sticky(afterGlide, "Switch")).toEqual([colX(0), 20]);
		expect(sticky(afterGlide, "Review")).toEqual([colX(0), 64]);
	});

	it("keeps the pen's holder's tag as it was until work starts, as the kickoff boards switch it with the pen", () => {
		const before = buildFloor([exportCsvWaiting], BOARD_CREW);
		const after = buildFloor([exportCsvKicked], BOARD_CREW, before);
		const designer = (floor: FloorModel) => floor.people.find((person) => person.memberId === "designer");
		const waiting = shownFloorAt({ floor: after, previous: before }, { work: new Map([["export-csv", -1]]) });
		expect(designer(waiting)).toMatchObject({ state: designer(before)?.state, holdsPen: false, place: designer(after)?.place });
		expect(shownFloorAt({ floor: after, previous: before }, { work: new Map([["export-csv", 0]]) })).toBe(after);
		expect(designer(after)).toMatchObject({ state: "working", holdsPen: true });
	});

	it("celebrates a ship as Floor-Shipped does: the island's crew jump on the floor's clock, and its row on the held big screen reads Shipped a moment later", () => {
		const before = buildFloor([exportCsvRunning], BOARD_CREW);
		const after = buildFloor([exportCsvShipped], BOARD_CREW, before);
		const jumps = new Map([["captain", { at: 2, order: 0 }], ["designer", { at: 2, order: 1 }]]);
		const at = (seconds: number) => drawFloor({ floor: after, previous: before, people: still(before), jobs: [exportCsvShipped], shipping: new Map([["export-csv", seconds]]), jumps, startedAt: 10 }, BOARD_CREW);
		const island = at(0).pieces.find((piece) => piece.key === "island-export-csv")!;
		// Each jumper's sitter carries a stable class and the piece carries its jump loop on the floor's clock (10 s + 2 s).
		expect(island.svg).toContain('class="fl-jump-0"');
		expect(island.svg).toContain('class="fl-jump-1"');
		expect(island.svg).not.toContain("fl-jump-2");
		expect(island.loops).toEqual({ ".fl-jump-0": jumpLoop(0, 12), ".fl-jump-1": jumpLoop(1, 12) });
		// The first row's Shipped comes 0.36 s after the ship; the wall stays the job's until its island goes.
		expect(art.moments.shipped.screenAfterShip).toBe(0.36);
		expect(at(0.35).back.join("")).not.toContain(">Shipped</text>");
		expect(at(0.36).back.join("")).toContain(">Shipped</text>");
		expect(at(0.36).back.join("")).toContain(">Columns</text>");
		// Shipped tags override the settled floor's states and clear pen/next until members sit.
		const shown = shownFloorAt({ floor: after, previous: before }, { doneTags: new Map([["captain", "ready"], ["qa", "done"]]) });
		expect(shown.people.find((person) => person.memberId === "captain")).toMatchObject({ state: "ready", holdsPen: false, next: false });
		expect(shown.people.find((person) => person.memberId === "qa")).toMatchObject({ state: "done", holdsPen: false, next: false });
		expect(shownFloorAt({ floor: after, previous: before }, { doneTags: new Map() })).toBe(after);
	});

	it("throws Floor-Shipped's confetti over a first-row island and Edge-Back's over a second-row one, each centred as its board centres it, and nothing once it has landed", () => {
		const [first, second] = buildFloor([darkModeJob(), exportCsvRunning], BOARD_CREW).islands;
		expect([first.slot === 0, second.slot === 0]).toEqual([true, false]);
		// Floor-Shipped centres its burst between the first and last desks; Edge-Back between the corner and the last desk.
		const middle = (island: FloorIsland, from: number) => {
			const { corner, edge } = ISLAND_SLOTS[island.slot];
			const [x, y] = iso([(from + seatGx(corner, island.desks.length - 1)) / 2, edge + 0.55], 30);
			return `translate(${fixed(x, 1)} ${fixed(y, 1)})`;
		};
		expect(confetti(first, 1).svg).toContain(middle(first, seatGx(ISLAND_SLOTS[0].corner, 0)));
		expect(confetti(second, 1).svg).toContain(middle(second, ISLAND_SLOTS[second.slot].corner));
		// Each piece drawn once, with the board's own track to fly it by.
		for (const [island, burst] of [[first, art.moments.confettiFirstRow], [second, art.moments.confetti]] as const) {
			const { svg, rules } = confetti(island, 1);
			expect(svg.match(/<g class="c\d+">/g)?.length).toBe(burst.pieces.length);
			expect(rules.map((rule) => rule.track)).toEqual(burst.pieces.map((piece) => piece.track));
			expect(rules.every((rule) => svg.includes(`<g class="${rule.selector.slice(1)}">`))).toBe(true);
			// The same markup all through the burst: only how far through it is changes.
			expect(confetti(island, 2).svg).toBe(svg);
			expect(confetti(island, burst.seconds / 2).at).toBeCloseTo(0.5, 9);
			// Landed: every piece has faded.
			expect(rules.map((rule) => valueAt(rule.track, "opacity", 1))).toEqual(rules.map(() => 0));
		}
		expect([art.moments.confettiFirstRow.seconds, art.moments.confetti.seconds]).toEqual([3.1446, 5.5746]);
		// Same burst at the same time keeps the drawing object; a later time updates only `at`.
		const floor = buildFloor([darkModeJob()], BOARD_CREW);
		const drawer = floorDrawer();
		const at = (seconds: number) => drawer({ floor, people: still(floor), jobs: [darkModeJob()], shipped: new Map([["dark-mode", seconds]]) }, BOARD_CREW);
		const frame = at(1);
		expect(at(1)).toBe(frame);
		expect(at(2).confetti[0].svg).toBe(frame.confetti[0].svg);
		expect(at(2).confetti[0].rules).toBe(frame.confetti[0].rules);
		expect(at(2).confetti[0].at).toBeCloseTo(2 / art.moments.confettiFirstRow.seconds, 9);
	});

	it("carries a pen being passed on as Pass the Pen does: off the desks, from the giver's desk into their hand, then arcing onto the receiver's", () => {
		const jobs = [darkModeJob()];
		const floor = buildFloor(jobs, BOARD_CREW);
		const [island] = floor.islands;
		const builder = still(floor).find((person) => person.memberId === "builder")!;
		const walking: MomentPerson = { ...builder, at: [9.6, 3], pose: "stand", walking: true };
		const where = new Map([["builder", walking]]);
		const [fx, fy] = iso(walking.at);
		// Pass the Pen's hand, 14 px right of and 46 px over the carrier's feet.
		expect(PEN.hand).toEqual([14, -46]);
		const hand = [fx + PEN.hand[0], fy + PEN.hand[1]] as const;
		const pen = (point: readonly [number, number]) => penAt(point, ' data-floor-pen="builder"');
		const carry = { carrier: "builder", to: "qa", up: 0, down: 0 };
		expect(carriedPen(island, carry, where)).toBe(pen(penSpotOf(island, "builder")!));
		expect(carriedPen(island, { ...carry, up: 1 }, where)).toBe(pen(hand));
		const [qx, qy] = penSpotOf(island, "qa")!;
		// Halfway down, at the top of the arc: the board's lift over the higher end.
		expect(carriedPen(island, { ...carry, up: 1, down: 0.5 }, where)).toBe(pen([(hand[0] + qx) / 2, Math.min(hand[1], qy) - PEN.lift]));
		expect(carriedPen(island, { ...carry, up: 1, down: 1 }, where)).toBe(pen([qx, qy]));
		const people = [...still(floor).filter((person) => person.memberId !== "builder"), walking];
		const carried = drawFloor({ floor, people, jobs, pens: new Map([[island.jobId, { ...carry, up: 1 }]]) }, BOARD_CREW);
		expect(carried.carried).toBe(pen(hand));
		expect(carried.pieces.find((piece) => piece.key === `island-${island.jobId}`)?.svg).not.toContain(penObject());
		const before = drawFloor({ floor, people: still(floor), jobs, pens: new Map([[island.jobId, { desk: "qa" }]]) }, BOARD_CREW);
		const onDesk = drawFloor({ floor: buildFloor([darkModeJob({}, { pen: "qa" })], BOARD_CREW), people: still(floor), jobs }, BOARD_CREW);
		expect(before.pieces.find((piece) => piece.key === `island-${island.jobId}`)?.svg).toBe(onDesk.pieces.find((piece) => piece.key === `island-${island.jobId}`)?.svg);
	});

	it("keeps the giver's and the receiver's tags, typing and glow until the pen lands, as Pass the Pen swaps them", () => {
		const before = buildFloor([darkModeJob()], BOARD_CREW);
		const after = buildFloor([darkModeJob({ builder: "done", qa: "working" }, { pen: "qa" })], BOARD_CREW);
		const person = (floor: FloorModel, memberId: string) => floor.people.find((candidate) => candidate.memberId === memberId)!;
		const pick = ({ state, holdsPen }: { state: string; holdsPen: boolean }) => ({ state, holdsPen });
		const was = { builder: pick(person(before, "builder")), qa: pick(person(before, "qa")) };
		expect(was.builder).toEqual({ state: "working", holdsPen: true });
		for (const pen of [{ desk: "builder" }, { carrier: "builder", to: "qa", up: 1, down: 0.5 }]) {
			const shown = shownFloorAt({ floor: after, previous: before }, { pens: new Map([["dark-mode", pen]]) });
			expect({ builder: pick(person(shown, "builder")), qa: pick(person(shown, "qa")) }).toEqual(was);
			expect(person(shown, "designer")).toBe(person(after, "designer"));
		}
		// Once it lands the playback has no pen for the job: the floor after, as it is.
		expect(shownFloorAt({ floor: after, previous: before }, { pens: new Map() })).toBe(after);
	});

	it("keeps the first row's desks on a quiet floor as the quiet boards draw them, and gives them up to a job's island", () => {
		const quiet = draw([]).drawing.pieces.find((piece) => piece.key === "island-quiet");
		expect(quiet).toEqual({ key: "island-quiet", svg: art.middle.quietIsland, plane: alongGx(ISLAND_SLOTS[0].edge + 0.55) });
		expect(draw([darkModeJob()]).drawing.pieces.some((piece) => piece.key === "island-quiet")).toBe(false);
	});

	it("packs the task wall's columns as the boards do: two roomy, three as Edge-Called, four as Floor-Kickoff", () => {
		const wall = (states: Array<"pending" | "done">) => draw([darkModeJob({}, { tasks: floorTasks("dark-mode", [["Tokens", "designer", states[0]], ["Switch", "builder", states[1]], ["Tests", "qa", states[2]], ["Review", "reviewer", states[3]]]) })]).drawing.back.join("");
		expect(wall(["done", "done", "pending", "pending"])).toContain('width="56" height="24"');
		expect(wall(["done", "done", "done", "pending"])).toContain('width="56" height="18"');
		expect(wall(["pending", "pending", "pending", "pending"])).toContain('width="56" height="16"');
	});
});
