// Fork addition (Crew). What the Studio floor draws at a moment: islands as
// one picture each with whoever sits at them, the sofa behind the lounge
// table, everyone else as a card where they stand, and the big screen's two
// sizes.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { dash, fixed, floorMember, seatIsland, tallDash } from "../../../lib/studio/floor-draw";
import { ISLAND_SLOTS, iso, layoutFloor } from "../../../lib/studio/floor-layout";
import { buildFloor, type FloorModel } from "../../../lib/studio/floor-model";
import type { MomentPerson } from "../../../lib/studio/floor-player";
import type { CrewJob } from "../../../types/crew";
import { BOARD_CREW, darkModeJob, exportCsvRunning, floorJob } from "../../../test/studio-fixtures";
import { drawFloor, islandsShown, paperPlane, SOFA_SEAT_Z } from "./floor-pieces";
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
});
