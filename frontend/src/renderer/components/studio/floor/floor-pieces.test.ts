// Fork addition (Crew). What the Studio floor draws at a moment: islands as
// one picture each with whoever sits at them, the sofa behind the lounge
// table, everyone else as a card where they stand, and the big screen's two
// sizes.
import { beforeAll, describe, expect, it, vi } from "vitest";
import art from "../../../lib/studio/floor-art.json";
import { dash, floorMember, penObject, penSpot, person, PLAN_HELD, seatIsland, tallDash } from "../../../lib/studio/floor-draw";
import { fixed } from "../../../lib/studio/py-number";
import { ISLAND_SLOTS, iso, layoutFloor, seatGx } from "../../../lib/studio/floor-layout";
import { buildFloor, type FloorIsland, type FloorModel } from "../../../lib/studio/floor-model";
import { CONFETTI_S, MOMENT_S, type MomentPerson, PEN, PEN_WALL } from "../../../lib/studio/floor-player";
import type { CrewJob } from "../../../types/crew";
import { BOARD_CREW, darkModeJob, exportCsvKicked, exportCsvRunning, exportCsvShipped, exportCsvWaiting, floorJob, floorTasks } from "../../../test/studio-fixtures";
import { bellStyle, bringingThePlan, carriedPen, confetti, drawFloor, foosballAt, handingOver, islandsShown, paperPlane, planCardAt, SOFA_SEAT_Z, waitingForWork } from "./floor-pieces";
import { alongGx, CARD } from "./floor-stage";

/** Type measured at 5 board px a character, so what fits is plain to see. */
const CHAR_PX = 5;
beforeAll(() => {
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ font: "", measureText: (text: string) => ({ width: text.length * CHAR_PX }) } as unknown as CanvasRenderingContext2D);
});

const still = (floor: FloorModel): MomentPerson[] => layoutFloor(floor).people.map((person) => ({ ...person, lift: 0, walking: false }));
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
		expect(drawing.back).toContain("fl-blink-reviewer");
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
		expect(roomy.back).toContain(dash("sf", both.screen.map((row) => ({ faces: faces(row.faces), title: row.title, steps: row.steps }))));
		const three = [...two, floorJob("login", "planning", 3, { captain: "working" })];
		const { floor, drawing: tight } = draw(three);
		expect(tight.back).toContain(tallDash("sf", floor.screen.map((row) => ({
			faces: faces(row.faces),
			title: row.title,
			steps: row.status === "running" ? row.steps : null,
			placed: !row.faded,
		})), floor.screenMore));
		const { drawing: quiet } = draw([]);
		expect(quiet.back).toContain("sf-z0");
	});

	it("cuts a title too long for its frame with an ellipsis", () => {
		const long = darkModeJob({}, { title: "Dark mode for the editor and every settings page" });
		const { drawing } = draw([long]);
		// A roomy row holds 95 px of title: 18 characters and the ellipsis.
		expect(drawing.back).toContain(">Dark mode for the…</text>");
		expect(drawing.back).not.toContain("every settings page");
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
		expect(drawing.front).not.toContain("data-floor-plane");
	});

	it("rings the bell by Your Yes's keyframes, and at rest leaves the desk as the board's still frame (studio.css)", () => {
		expect(bellStyle(undefined)).toEqual({});
		const swing = art.moments.bell.bell.keyframes.find((frame) => frame.transform === "rotate(16deg)")!;
		expect(bellStyle(swing.offset * MOMENT_S.bell)).toMatchObject({ "--floor-bell": "rotate(16deg)", "--floor-waves": "0.85" });
		// The bell's moment and Your Yes's desk count the same seconds from the Captain's arrival.
		expect(art.yes.seconds).toBe(MOMENT_S.bell);
	});

	it("wakes your desk as Your Yes does: dark on the way over, then the dim, the lamp flickering on and the monitor's question mark", () => {
		// On the way over: the lamp off, the monitor on its resting screen, no dim, the bell still.
		expect(bellStyle(-2)).toEqual({ "--floor-bell": "rotate(0deg)", "--floor-waves": "0", "--floor-lamp": "0", "--floor-mon2": "0", "--floor-dim": "0" });
		// Your Yes, from the arrival in % of its 11-s loop: the dim over 3%; the lamp 0.7 at 2%, 0.2 at 3%, on at 5%; the "?" at 2% over 0.5%.
		const at = (pct: number, name: string) => Number(bellStyle((pct / 100) * 11)[name]);
		expect(at(1.5, "--floor-dim")).toBeCloseTo(0.5, 1);
		expect(at(3.01, "--floor-dim")).toBeCloseTo(1, 2);
		expect(at(2, "--floor-lamp")).toBeCloseTo(0.7, 2);
		expect(at(3, "--floor-lamp")).toBeCloseTo(0.2, 2);
		expect(at(5.01, "--floor-lamp")).toBeCloseTo(1, 2);
		expect(at(1.99, "--floor-mon2")).toBe(0);
		expect(at(2.51, "--floor-mon2")).toBeCloseTo(1, 2);
	});

	it("brings the plan card up as Your Yes does, at the board's place, and leaves it there at rest", () => {
		expect(art.yes.card).toEqual({ left: 280, top: 438, width: 336 });
		expect(planCardAt(undefined)).toEqual({ opacity: 1, transform: "none" });
		expect(planCardAt(-1).opacity).toBe(0);
		// From 5% after the arrival to 9% of the 11-s loop: up 16 px, and from 96%.
		expect(planCardAt(0.0499 * 11)).toEqual({ opacity: 0, transform: "translateY(16px) scale(0.96, 0.96)" });
		expect(planCardAt(0.0901 * 11)).toEqual({ opacity: 1, transform: "translateY(0px) scale(1, 1)" });
	});

	it("draws your desk while a plan waits as Your Yes does, the dim last over everything in front", () => {
		const waiting = draw([exportCsvWaiting, darkModeJob()]).drawing.front;
		expect(waiting).toContain(art.yes.desk + art.yes.monitor);
		expect(waiting.endsWith(art.yes.dim)).toBe(true);
		const idle = draw([darkModeJob()]).drawing.front;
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
		expect(captain(bringingThePlan(after, before, -1)).state).toBe("working");
		expect(bringingThePlan(after, before, 0)).toBe(after);
		expect(bringingThePlan(after, before, undefined)).toBe(after);
	});

	it("slides the stickies and steps the big screen around the pen's landing, as Pass the Pen does", () => {
		const before = buildFloor([darkModeJob()], BOARD_CREW);
		const handedOn = darkModeJob({ builder: "done", qa: "working" }, {
			pen: "qa",
			tasks: floorTasks("dark-mode", [["Tokens", "designer", "done"], ["Switch", "builder", "done"], ["Tests", "qa", "in_progress"], ["Review", "reviewer", "pending"]]),
		});
		const after = buildFloor([handedOn], BOARD_CREW, before);
		const at = (seconds: number) => drawFloor({ floor: after, previous: before, people: still(after), jobs: [handedOn], handover: new Map([["dark-mode", seconds]]) }, BOARD_CREW).back;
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
		const screenOf = (floor: FloorModel, jobs: CrewJob[]) => screen(drawFloor({ floor, people: still(floor), jobs }, BOARD_CREW).back);
		expect(screen(at(-0.1))).toBe(screenOf(before, [darkModeJob()]));
		expect(screen(at(PEN_WALL.screenFade / 2))).toBe(`<g opacity="0.500">${screenOf(before, [darkModeJob()])}</g><g opacity="0.500">${screenOf(after, [handedOn])}</g>`);
		expect(screen(at(PEN_WALL.screenFade))).toBe(screenOf(after, [handedOn]));
		expect(PEN_WALL.screenFade).toBe(0.135);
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
		const waiting = drawFloor({ ...view, waiting: new Set(["dark-mode"]) }, BOARD_CREW);
		expect(waiting.back).toContain('class="sf-row0">');
		expect(waiting.back).toContain('class="sf-row1" opacity="0.500">');
		expect(waiting.back).not.toContain("sf-row2");
		expect(waiting.back).not.toContain("sf-now");
		const island = (drawing: typeof waiting) => drawing.pieces.find((piece) => piece.key === "island-dark-mode")!.svg;
		expect(island(waiting)).not.toContain(penObject());
		expect(island(waiting)).not.toContain("fl-type");
		const working = drawFloor(view, BOARD_CREW);
		expect(working.back).toContain("sf-now");
		expect(island(working)).toContain(penObject());
		expect(island(working)).toContain("fl-type");
	});

	it("keeps the pen's holder's tag as it was until work starts, as the kickoff boards switch it with the pen", () => {
		const before = buildFloor([exportCsvWaiting], BOARD_CREW);
		const after = buildFloor([exportCsvKicked], BOARD_CREW, before);
		const designer = (floor: FloorModel) => floor.people.find((person) => person.memberId === "designer");
		const waiting = waitingForWork(after, before, new Set(["export-csv"]));
		expect(designer(waiting)).toMatchObject({ state: designer(before)?.state, holdsPen: false, place: designer(after)?.place });
		expect(waitingForWork(after, before, new Set())).toBe(after);
		expect(designer(after)).toMatchObject({ state: "working", holdsPen: true });
	});

	it("celebrates a ship as Floor-Shipped does: the island's crew jump on the floor's clock, and its row on the held big screen reads Shipped a moment later", () => {
		const before = buildFloor([exportCsvRunning], BOARD_CREW);
		const after = buildFloor([exportCsvShipped], BOARD_CREW, before);
		const jumps = new Map([["captain", { at: 2, order: 0 }], ["designer", { at: 2, order: 1 }]]);
		const at = (seconds: number) => drawFloor({ floor: after, previous: before, people: still(before), jobs: [exportCsvShipped], shipping: new Map([["export-csv", seconds]]), jumps, startedAt: 10 }, BOARD_CREW);
		const island = at(0).pieces.find((piece) => piece.key === "island-export-csv")!;
		// Each jumper's class carries their place in the seat order and when it shipped on the floor's clock (10 s + 2 s).
		expect(island.svg).toContain('class="fl-jump-0-12000"');
		expect(island.svg).toContain('class="fl-jump-1-12000"');
		expect(island.svg).not.toContain("fl-jump-2-");
		// The first row's Shipped comes 0.36 s after the ship; the wall stays the job's until its island goes.
		expect(art.moments.shipped.screenAfterShip).toBe(0.36);
		expect(at(0.35).back).not.toContain(">Shipped</text>");
		expect(at(0.36).back).toContain(">Shipped</text>");
		expect(at(0.36).back).toContain(">Columns</text>");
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
		expect(confetti(first, 1)).toContain(middle(first, seatGx(ISLAND_SLOTS[0].corner, 0)));
		expect(confetti(second, 1)).toContain(middle(second, ISLAND_SLOTS[second.slot].corner));
		expect(confetti(first, 1).match(/<g style=/g)?.length).toBe(art.moments.confettiFirstRow.pieces.length);
		expect(confetti(second, 1).match(/<g style=/g)?.length).toBe(art.moments.confetti.pieces.length);
		expect([art.moments.confettiFirstRow.seconds, art.moments.confetti.seconds]).toEqual([3.1446, 5.5746]);
		expect(confetti(first, art.moments.confettiFirstRow.seconds)).not.toContain("<g style=");
		expect(confetti(second, CONFETTI_S)).not.toContain("<g style=");
	});

	it("carries a pen being passed on as Pass the Pen does: off the desks, from the giver's desk into their hand, then arcing onto the receiver's", () => {
		const jobs = [darkModeJob()];
		const floor = buildFloor(jobs, BOARD_CREW);
		const [island] = floor.islands;
		const { corner, edge } = ISLAND_SLOTS[island.slot];
		const deskOf = (memberId: string) => penSpot(seatGx(corner, island.desks.findIndex((desk) => desk.memberId === memberId)), edge);
		const builder = still(floor).find((person) => person.memberId === "builder")!;
		const walking: MomentPerson = { ...builder, at: [9.6, 3], pose: "stand", walking: true };
		const where = new Map([["builder", walking]]);
		const [fx, fy] = iso(walking.at);
		const hand = [fx + 14, fy - 46];
		const pen = (x: number, y: number) => `<g transform="translate(${fixed(x, 1)} ${fixed(y, 1)})" data-floor-pen="builder">${penObject()}</g>`;
		const carry = { carrier: "builder", to: "qa", up: 0, down: 0 };
		expect(carriedPen(island, carry, where)).toBe(pen(...deskOf("builder")));
		expect(carriedPen(island, { ...carry, up: 1 }, where)).toBe(pen(hand[0], hand[1]));
		const [qx, qy] = deskOf("qa");
		// Halfway down, at the top of the arc: the board's lift over the higher end.
		expect(carriedPen(island, { ...carry, up: 1, down: 0.5 }, where)).toBe(pen((hand[0] + qx) / 2, Math.min(hand[1], qy) - PEN.lift));
		expect(carriedPen(island, { ...carry, up: 1, down: 1 }, where)).toBe(pen(qx, qy));
		const people = [...still(floor).filter((person) => person.memberId !== "builder"), walking];
		const carried = drawFloor({ floor, people, jobs, pens: new Map([[island.jobId, { ...carry, up: 1 }]]) }, BOARD_CREW);
		expect(carried.carried).toBe(pen(hand[0], hand[1]));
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
			const shown = handingOver(after, before, new Map([["dark-mode", pen]]));
			expect({ builder: pick(person(shown, "builder")), qa: pick(person(shown, "qa")) }).toEqual(was);
			expect(person(shown, "designer")).toBe(person(after, "designer"));
		}
		// Once it lands the playback has no pen for the job: the floor after, as it is.
		expect(handingOver(after, before, new Map())).toBe(after);
	});

	it("keeps the first row's desks on a quiet floor as the quiet boards draw them, and gives them up to a job's island", () => {
		const quiet = draw([]).drawing.pieces.find((piece) => piece.key === "island-quiet");
		expect(quiet).toEqual({ key: "island-quiet", svg: art.middle.quietIsland, plane: alongGx(ISLAND_SLOTS[0].edge + 0.55) });
		expect(draw([darkModeJob()]).drawing.pieces.some((piece) => piece.key === "island-quiet")).toBe(false);
	});

	it("packs the task wall's columns as the boards do: two roomy, three as Edge-Called, four as Floor-Kickoff", () => {
		const wall = (states: Array<"pending" | "done">) => draw([darkModeJob({}, { tasks: floorTasks("dark-mode", [["Tokens", "designer", states[0]], ["Switch", "builder", states[1]], ["Tests", "qa", states[2]], ["Review", "reviewer", states[3]]]) })]).drawing.back;
		expect(wall(["done", "done", "pending", "pending"])).toContain('width="56" height="24"');
		expect(wall(["done", "done", "done", "pending"])).toContain('width="56" height="18"');
		expect(wall(["pending", "pending", "pending", "pending"])).toContain('width="56" height="16"');
	});
});
