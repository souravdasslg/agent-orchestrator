// Fork addition (Crew). The director's queue played over time: walks at the
// boards' pace, one action per member at a time, islands up and gone in order.
import { describe, expect, it } from "vitest";
import type { CrewJob, CrewRoomMessage } from "../../types/crew";
import { BOARD_CREW, darkModeBeforeCall, darkModeCalled, darkModeJob, exportCsvRunning, floorJob } from "../../test/studio-fixtures";
import { direct } from "./floor-director";
import { distance, type GridPoint, layoutFloor } from "./floor-layout";
import { buildFloor } from "./floor-model";
import { along, BOB, CONFETTI_S, MOMENT_S, momentAt, PEN, play, STEP_S } from "./floor-player";

/** The playback between a crew's jobs before and after, with the room messages posted in between. */
function playback(before: CrewJob[], after: CrewJob[], messages: CrewRoomMessage[] = []) {
	const previous = buildFloor(before, BOARD_CREW);
	const next = buildFloor(after, BOARD_CREW, previous);
	const shown = layoutFloor(previous);
	const actions = direct({ previous, next, shown, jobs: after, messages, still: false });
	return play(actions, shown, layoutFloor(next, shown));
}

const cells = (path: readonly GridPoint[]) => path.slice(1).reduce((sum, point, i) => sum + distance(path[i], point), 0);

describe("the floor's player", () => {
	const planning = [floorJob("export-csv", "planning", 2, { captain: "working", pm: "working" }), darkModeJob()];
	const waiting = [floorJob("export-csv", "awaiting_approval", 2, { captain: "waiting", pm: "done" }, { plan: { summary: "", steps: ["One"] } }), darkModeJob()];

	it("walks at the boards' pace, then rings the bell once the Captain is at your desk (your yes), counting from the arrival", () => {
		const played = playback(planning, waiting);
		const [walk, bell] = played.timeline;
		if (walk.action.kind !== "walk") throw new Error("expected a walk first");
		expect(walk.start).toBe(0);
		expect(walk.end).toBeCloseTo(cells(walk.action.path) * STEP_S);
		expect(bell).toMatchObject({ start: walk.end, end: walk.end + MOMENT_S.bell });
		expect(played.length).toBe(bell.end);
		// On the way over the moment counts up to the arrival, so the desk can wait for the Captain.
		expect(momentAt(played, 0).bell).toBeCloseTo(-walk.end, 6);
		expect(momentAt(played, walk.end - 0.01).bell).toBeCloseTo(-0.01, 6);
		expect(momentAt(played, walk.end + 0.01).bell).toBeCloseTo(0.01, 6);
		expect(momentAt(played, walk.end + MOMENT_S.bell + 0.01).bell).toBeUndefined();
	});

	it("has a walker where the floor before had them, then along the route standing, then where the floor after has them", () => {
		const played = playback(planning, waiting);
		const [{ action, end }] = played.timeline;
		if (action.kind !== "walk") throw new Error("expected a walk first");
		const before = played.before.people.find((person) => person.memberId === "captain");
		const after = played.after.people.find((person) => person.memberId === "captain");
		expect(momentAt(played, 0).people.get("captain")).toMatchObject({ at: action.path[0], walking: true, pose: "stand" });
		expect(action.path[0]).toEqual(before?.at);
		const halfway = momentAt(played, end / 2).people.get("captain");
		expect(halfway?.at).toEqual(along(action.path, cells(action.path) / 2));
		expect(halfway?.lift).toBeGreaterThanOrEqual(0);
		expect(halfway?.lift).toBeLessThanOrEqual(BOB.px);
		expect(momentAt(played, end).people.get("captain")).toMatchObject({ at: after?.at, pose: after?.pose, walking: false, lift: 0 });
		// Nobody else moves.
		for (const person of played.after.people.filter((placed) => placed.memberId !== "captain")) {
			expect(momentAt(played, end / 2).people.get(person.memberId)).toMatchObject({ at: person.at, walking: false });
		}
	});

	it("puts the island up at the yes and walks the crew out together once the plan is up (kickoff)", () => {
		const before = [floorJob("dark-mode", "planning", 1, { captain: "working", pm: "working", designer: "idle", builder: "idle", qa: "idle" })];
		const after = [floorJob("dark-mode", "running", 1, { captain: "working", pm: "idle", designer: "working", builder: "idle", qa: "idle" }, { pen: "designer" })];
		const played = playback(before, after);
		const [kickoff, ...walks] = played.timeline;
		expect(kickoff).toMatchObject({ action: { kind: "kickoff" }, start: 0, end: MOMENT_S.kickoff });
		expect(momentAt(played, 0).up.has("dark-mode")).toBe(true);
		expect(walks).toHaveLength(5);
		for (const walk of walks) expect(walk.start).toBe(MOMENT_S.kickoff);
		// Before the walks start, everyone is still in the room.
		const inRoom = momentAt(played, MOMENT_S.kickoff / 2);
		for (const person of played.before.people) expect(inRoom.people.get(person.memberId)?.at).toEqual(person.at);
	});

	it("carries the pen as Pass the Pen does: there, a hold, the pen set down, a wait, and back the same way (passing the pen)", () => {
		const played = playback([darkModeJob()], [darkModeJob({ builder: "done", qa: "working" }, { pen: "qa" })]);
		const pen = played.timeline.find((timed) => timed.action.kind === "pen");
		if (pen?.action.kind !== "pen" || !pen.action.path) throw new Error("expected a carried pen");
		const giver = pen.action.from;
		const route = pen.action.path;
		const walk = cells(route) * STEP_S;
		expect(pen.end - pen.start).toBeCloseTo(PEN.lead + 2 * walk + PEN.hold + PEN.setDown + PEN.wait);
		const at = (s: number) => momentAt(played, pen.start + s);
		// Seconds since the giver set out, a moment after the pen left the desk.
		const out = (s: number) => at(PEN.lead + s);
		const there = route[route.length - 1];
		// Lifted into the hand just before they set out, carried, held at the receiver, set down on QA's desk.
		if (pen.start > 0) expect(momentAt(played, pen.start - 0.01).pens.get("dark-mode")).toEqual({ desk: giver });
		expect(at(PEN.pickup / 2).pens.get("dark-mode")).toEqual({ carrier: giver, to: "qa", up: 0.5, down: 0 });
		expect(at(PEN.lead / 2).people.get(giver)).toMatchObject({ at: route[0], walking: true, lift: 0 });
		expect(out(walk + PEN.hold / 2).pens.get("dark-mode")).toEqual({ carrier: giver, to: "qa", up: 1, down: 0 });
		expect(out(walk + PEN.hold / 2).people.get(giver)).toMatchObject({ at: there, walking: true, lift: 0 });
		expect(out(walk + PEN.hold + PEN.setDown / 2).pens.get("dark-mode")).toMatchObject({ up: 1, down: expect.closeTo(0.5, 6) });
		expect(out(walk + PEN.hold + PEN.setDown + 0.01).pens.has("dark-mode")).toBe(false);
		// Waits at the receiver, then walks back along the same route.
		expect(out(walk + PEN.hold + PEN.setDown + PEN.wait - 0.01).people.get(giver)?.at).toEqual(there);
		expect(at(pen.end - pen.start - 0.001).people.get(giver)?.at[1]).toBeCloseTo(route[0][1], 1);
		const home = played.after.people.find((person) => person.memberId === giver);
		expect(momentAt(played, pen.end).people.get(giver)).toMatchObject({ at: home?.at, walking: false });
	});

	it("keeps the confetti falling after the shipped hold, while the crew leaves, and plays until it lands", () => {
		const shipped = { ...exportCsvRunning, phase: "done" as const, pen: undefined };
		const played = playback([darkModeJob(), exportCsvRunning], [darkModeJob(), shipped]);
		const ship = played.timeline.find((timed) => timed.action.kind === "shipped")!;
		expect(ship.end - ship.start).toBe(MOMENT_S.shipped);
		expect(momentAt(played, ship.end + 1).shipped.get("export-csv")).toBeCloseTo(MOMENT_S.shipped + 1, 6);
		expect(played.length).toBeGreaterThanOrEqual(ship.start + CONFETTI_S);
		expect(momentAt(played, ship.start + CONFETTI_S).shipped.has("export-csv")).toBe(false);
	});

	it("finds the point a distance along a route", () => {
		const route: GridPoint[] = [[0, 0], [2, 0], [2, 3]];
		expect(along(route, 0)).toEqual([0, 0]);
		expect(along(route, 1)).toEqual([1, 0]);
		expect(along(route, 3.5)).toEqual([2, 1.5]);
		expect(along(route, 9)).toEqual([2, 3]);
	});

	it("flies the Captain's call to the sofa, and walks the Reviewer only once it has landed (called last)", () => {
		const call: CrewRoomMessage = {
			id: "call", jobId: "dark-mode", sequence: 1, createdAt: "2026-12-08T10:00:00.000Z", author: { kind: "member", memberId: "captain" }, kind: "post", text: "Reviewer, you're up.", mentions: ["reviewer"],
		};
		const played = playback([darkModeBeforeCall], [darkModeCalled], [call]);
		const reviewer = (t: number) => momentAt(played, t).people.get("reviewer");
		const sofa = reviewer(0)?.at;
		expect(momentAt(played, MOMENT_S.plane / 2).planes).toEqual([{ from: "captain", to: "reviewer", progress: 0.5 }]);
		expect(reviewer(MOMENT_S.plane / 2)).toMatchObject({ at: sofa, walking: false });
		expect(momentAt(played, MOMENT_S.plane + 0.3).planes).toEqual([]);
		expect(reviewer(MOMENT_S.plane + 0.3)?.walking).toBe(true);
	});
});
