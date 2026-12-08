// Fork addition (Crew). What the Studio floor draws at a moment: islands as
// one picture each with whoever sits at them, the sofa behind the lounge
// table, everyone else as a card where they stand, and the big screen's two
// sizes.
import { beforeAll, describe, expect, it, vi } from "vitest";
import art from "../../../lib/studio/floor-art.json";
import { dash, fixed, floorMember, penObject, penSpot, seatGx, seatIsland, tallDash } from "../../../lib/studio/floor-draw";
import { ISLAND_SLOTS, iso, layoutFloor } from "../../../lib/studio/floor-layout";
import { buildFloor, type FloorModel } from "../../../lib/studio/floor-model";
import { CONFETTI_S, MOMENT_S, type MomentPerson, PEN } from "../../../lib/studio/floor-player";
import type { CrewJob } from "../../../types/crew";
import { BOARD_CREW, darkModeJob, exportCsvRunning, floorJob, floorTasks } from "../../../test/studio-fixtures";
import { bellStyle, carriedPen, confetti, drawFloor, handingOver, islandsShown, paperPlane, SOFA_SEAT_Z } from "./floor-pieces";
import { alongGx, card } from "./floor-stage";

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
		expect(drawing.pieces.find((piece) => piece.key === "person-qa")).toMatchObject({ plane: card(0, 0), at: [9.6, 3, 2] });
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
		// The boards' arc: 70 px over the higher end; halfway along it the plane points 11° down.
		const plane = paperPlane([100, 200], [300, 240], 0.5);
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

	it("rings the bell by Your Yes's keyframes, and leaves it still with its waves hidden at rest", () => {
		expect(bellStyle(undefined)).toEqual({});
		const swing = art.moments.bell.bell.keyframes.find((frame) => frame.transform === "rotate(16deg)")!;
		expect(bellStyle(swing.offset * MOMENT_S.bell)).toEqual({ "--floor-bell": "rotate(16deg)", "--floor-waves": "0.85" });
	});

	it("throws Edge-Back's confetti over the middle of the shipped island, and nothing once it has landed", () => {
		const [island] = buildFloor([exportCsvRunning], BOARD_CREW).islands;
		const { corner, edge } = ISLAND_SLOTS[island.slot];
		const [x, y] = iso([(corner + seatGx(corner, island.desks.length - 1)) / 2, edge + 0.55], 30);
		const flying = confetti(island, 1);
		expect(flying).toContain(`translate(${fixed(x, 1)} ${fixed(y, 1)})`);
		expect(flying.match(/<g style=/g)?.length).toBe(art.moments.confetti.pieces.length);
		expect(confetti(island, CONFETTI_S)).not.toContain("<g style=");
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
