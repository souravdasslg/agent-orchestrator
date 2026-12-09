// Fork addition (Crew). The director's queue played over time: walks at the
// boards' pace, one action per member at a time, islands up and gone in order.
import { describe, expect, it } from "vitest";
import type { CrewJob, CrewMember, CrewRoomMessage } from "../../types/crew";
import { DEFAULT_CREW } from "../crew/crew-fixtures";
import {
	BOARD_CREW, darkModeBeforeCall, darkModeCalled, darkModeJob, exportCsvKicked, exportCsvRunning, exportCsvShipped, exportCsvWaiting, floorJob, message,
	planningBesideDarkMode as planning, playbackOf, waitingBesideDarkMode as waiting,
} from "../../test/studio-fixtures";
import type { GridPoint } from "./floor-layout";
import art from "./floor-art.json";
import { along, BOB, KICKOFF, kickoffTiming, length, MOMENT_S, momentAt, PEN, rowOf, STEP_S } from "./floor-player";
import { flight } from "./floor-throws";

/** The playback between jobs before and after (the boards' crew unless given), with the room messages posted in between. */
const playback = (before: CrewJob[], after: CrewJob[], messages: CrewRoomMessage[] = [], crew: readonly CrewMember[] = BOARD_CREW) => playbackOf(crew, before, after, messages);

describe("the floor's player", () => {
	it("walks at the boards' pace, then rings the bell once the Captain is at your desk (your yes), counting from the arrival", () => {
		const played = playback(planning, waiting);
		const [walk, bell] = played.timeline;
		if (walk.action.kind !== "walk") throw new Error("expected a walk first");
		expect(walk.start).toBe(0);
		expect(walk.end).toBeCloseTo(length(walk.action.path) * STEP_S);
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
		expect(halfway?.at).toEqual(along(action.path, length(action.path) / 2));
		expect(halfway?.lift).toBeGreaterThanOrEqual(0);
		expect(halfway?.lift).toBeLessThanOrEqual(BOB.px);
		expect(momentAt(played, end).people.get("captain")).toMatchObject({ at: after?.at, pose: after?.pose, walking: false, lift: 0 });
		// Nobody else moves.
		for (const person of played.after.people.filter((placed) => placed.memberId !== "captain")) {
			expect(momentAt(played, end / 2).people.get(person.memberId)).toMatchObject({ at: person.at, walking: false });
		}
	});

	it("puts the plan up row by row, then walks the room out one by one, the presenter first, and starts work a while after the pen's holder sits (Floor-Kickoff)", () => {
		const plan = { summary: "Dark mode", steps: ["Tokens", "Switch", "Tests", "Review"] };
		const before = [floorJob("dark-mode", "planning", 1, { captain: "working", pm: "working", designer: "idle", builder: "idle", qa: "idle" }, { plan })];
		const after = [floorJob("dark-mode", "running", 1, { captain: "working", pm: "idle", designer: "working", builder: "idle", qa: "idle" }, { pen: "designer", plan })];
		const played = playback(before, after);
		const [up, kickoff, ...walks] = played.timeline;
		// The island is up at the yes; in the first row it doesn't fade, as Floor-Kickoff's desks stand from the start.
		expect(up).toMatchObject({ action: { kind: "islandUp" }, start: 0 });
		expect(momentAt(played, 0).up.has("dark-mode")).toBe(true);
		expect(momentAt(played, 0.4).fade.has("dark-mode")).toBe(false);
		// Floor-Kickoff: rows 0.88 s apart from 0.9306 s, each fading in over 0.22 s; the first one out 1.76 s after the last row.
		expect(kickoffTiming(true)).toMatchObject({ rowsAfter: 0.9306, rowGap: 0.88, rowFade: 0.22, stickyAfterRow: 0, stickyFade: 0.22, stickySlide: 0.66, stickyEasing: "ease-in-out", outAfterRows: 1.76, outGap: 0.99, workAfterHolder: 2.4354, screenAfterLast: 0.4 });
		expect(kickoff).toMatchObject({ action: { kind: "kickoff", rows: 4 }, start: 0 });
		expect(kickoff.end).toBeCloseTo(0.9306 + 3 * 0.88 + 1.76, 6);
		expect(momentAt(played, 0.9).rows).toEqual([0, 0, 0, 0]);
		expect(momentAt(played, 0.9).stickies.get("dark-mode")).toEqual([0, 0, 0, 0]);
		expect(momentAt(played, 0.9306 + 0.88 + 0.11).rows).toEqual([1, expect.closeTo(0.5, 6), 0, 0]);
		expect(momentAt(played, 0.9306 + 0.88 + 0.11).stickies.get("dark-mode")).toEqual([1, expect.closeTo(0.5, 6), 0, 0]);
		expect(momentAt(played, 0.9306 + 3 * 0.88 + 0.22).stickies.has("dark-mode")).toBe(false);
		// Out one by one, 0.99 s apart: the Captain from the room's screen, then the table in seat order.
		expect(walks.map(({ action }) => action.kind === "walk" && action.memberId)).toEqual(["captain", "pm", "designer", "builder", "qa"]);
		walks.forEach((walk, index) => expect(walk.start).toBeCloseTo(kickoff.end + index * 0.99, 6));
		// Tags hide while the table walks; the Captain's rides along.
		const walking = momentAt(played, walks[2].start + 0.1);
		expect([...walking.untagged].sort()).toEqual(["designer", "pm"]);
		// Before anyone walks out, everyone is still in the room.
		const inRoom = momentAt(played, kickoff.end - 0.01);
		for (const person of played.before.people) expect(inRoom.people.get(person.memberId)?.at).toEqual(person.at);
		// Work (the pen, typing, the first step underway, and the holder's sticky sliding + gap glide) starts 2.4354 s after the Designer sits.
		const designer = walks[2];
		const workAt = designer.end + 2.4354;
		expect(momentAt(played, designer.end + 2.43).work.get("dark-mode")).toBeLessThan(0);
		expect(momentAt(played, designer.end + 2.44).work.get("dark-mode")).toBeGreaterThan(0);
		expect(momentAt(played, workAt + KICKOFF.stickySlide).work.get("dark-mode")).toBeCloseTo(0.66, 6);
		expect(momentAt(played, workAt + 2 * KICKOFF.stickySlide + 0.01).work.has("dark-mode")).toBe(false);
		expect(played.length).toBeGreaterThanOrEqual(workAt + 2 * KICKOFF.stickySlide);
		// The room's screen clears 0.4 s after the last one sits.
		const last = Math.max(...walks.map(({ end }) => end));
		expect(momentAt(played, last + 0.39).kickoff).toBe("dark-mode");
		expect(momentAt(played, last + 0.41).kickoff).toBeUndefined();
	});

	it("walks the Captain straight from your desk to the head of a first-row island, as Edge-Kickoff-Row2 does further back", () => {
		const plan = { summary: "Dark mode", steps: ["Tokens", "Switch"] };
		const before = [floorJob("dark-mode", "awaiting_approval", 1, { captain: "waiting", pm: "idle", designer: "idle", builder: "idle", qa: "idle" }, { plan })];
		const after = [floorJob("dark-mode", "running", 1, { captain: "working", pm: "idle", designer: "working", builder: "idle", qa: "idle" }, { pen: "designer", plan })];
		const played = playback(before, after);
		const walks = played.timeline.filter(({ action }) => action.kind === "walk" && action.memberId === "captain");
		const kickoff = played.timeline.find(({ action }) => action.kind === "kickoff")!;
		// One walk, from your desk to the island's head, setting off 1.0 s after the yes; no one presents.
		expect(walks).toHaveLength(1);
		const [walk] = walks;
		if (walk.action.kind !== "walk" || kickoff.action.kind !== "kickoff") throw new Error("expected a walk and a kickoff");
		expect(walk.action.path[0]).toEqual(played.before.people.find((person) => person.memberId === "captain")?.at);
		expect(walk.start).toBeCloseTo(kickoff.start + art.moments.kickoffRow2.captainAfterYes, 6);
		expect(kickoff.action.presenter).toBeUndefined();
		// The rows go up on Edge-Kickoff-Row2's beat: the first at 0.2 s, and the wall's stickies go up with them.
		expect(momentAt(played, kickoff.start + 0.1).rows).toEqual([0, 0]);
		expect(momentAt(played, kickoff.start + 0.1).stickies.get("dark-mode")).toEqual([0, 0]);
		expect(momentAt(played, kickoff.start + 0.3).rows).toEqual([expect.closeTo(0.5, 6), 0]);
		expect(momentAt(played, kickoff.start + 0.3).stickies.get("dark-mode")).toEqual([expect.closeTo(0.5, 6), 0]);
		expect(momentAt(played, kickoff.start + 0.91).stickies.has("dark-mode")).toBe(false);
	});

	it("walks the Captain over from your desk a moment after the yes and the room out once the plan is up, then starts work a moment after the pen's holder sits (Edge-Kickoff-Row2)", () => {
		const plan = { summary: "Export CSV", steps: ["Columns", "Export", "Tests"] };
		const played = playback([{ ...exportCsvWaiting, plan }, darkModeJob()], [{ ...exportCsvKicked, plan }, darkModeJob()], [], DEFAULT_CREW);
		const kickoff = played.timeline.find(({ action }) => action.kind === "kickoff")!;
		const walk = (memberId: string) => played.timeline.find(({ action }) => action.kind === "walk" && action.memberId === memberId)!;
		expect(kickoffTiming(false)).toMatchObject({ islandAfterYes: 0.2, islandFade: 0.4, rowsAfter: 0.2, rowGap: 0.5, captainAfterYes: 1, outAfterRows: 1.2, outGap: 1.1, workAfterHolder: 0.3, screenAfterLast: 0.4 });
		// Edge-Kickoff-Row2: the Captain at 1.0 s, the Designer at 2.4 s, QA at 3.5 s.
		expect(walk("captain").start).toBeCloseTo(1.0, 6);
		expect(kickoff.end).toBeCloseTo(2.4, 6);
		expect(walk("designer").start).toBeCloseTo(2.4, 6);
		expect(walk("qa").start).toBeCloseTo(3.5, 6);
		// Rows at 0.2, 0.7 and 1.2 s, each over 0.2 s.
		expect(momentAt(played, 0.8).rows).toEqual([1, expect.closeTo(0.5, 6), 0]);
		// The island and the foosball table fade 0.2 to 0.6 s after the yes.
		expect(momentAt(played, 0.1).fade.get("export-csv")).toBe(0);
		expect(momentAt(played, 0.4).fade.get("export-csv")).toBeCloseTo(0.5, 6);
		expect(momentAt(played, 0.61).fade.has("export-csv")).toBe(false);
		// The walkers' tags hide from standing up until they sit; the Captain's rides along.
		expect(momentAt(played, walk("designer").start + 0.1).untagged).toEqual(new Set(["designer"]));
		expect(momentAt(played, walk("designer").end).untagged.has("designer")).toBe(false);
		// The Designer's pen: 0.3 s after it sits.
		expect(momentAt(played, walk("designer").end + 0.29).work.get("export-csv")).toBeLessThan(0);
		expect(momentAt(played, walk("designer").end + 0.31).work.get("export-csv")).toBeGreaterThan(0);
	});

	it("carries the pen as Pass the Pen does: there, a hold, the pen set down, a wait, and back the same way (passing the pen)", () => {
		const played = playback([darkModeJob()], [darkModeJob({ builder: "done", qa: "working" }, { pen: "qa" })]);
		const pen = played.timeline.find((timed) => timed.action.kind === "pen");
		if (pen?.action.kind !== "pen" || !pen.action.path) throw new Error("expected a carried pen");
		const giver = pen.action.from;
		const route = pen.action.path;
		const walk = length(route) * STEP_S;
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
		// The pen lands 1.53 s after the giver sets out, as on Pass the Pen; the wall and the screen count from then.
		const landing = walk + PEN.hold + PEN.setDown;
		expect(landing).toBeCloseTo(1.53, 2);
		expect(out(landing - 0.2).handover.get("dark-mode")).toBeCloseTo(-0.2, 6);
		expect(out(landing + 0.5).handover.get("dark-mode")).toBeCloseTo(0.5, 6);
		expect(momentAt(played, pen.end).handover.size).toBe(0);
	});

	it("keeps the confetti falling after the shipped hold, while the crew leaves, and plays until it lands", () => {
		const shipped = { ...exportCsvRunning, phase: "done" as const, pen: undefined };
		const played = playback([darkModeJob(), exportCsvRunning], [darkModeJob(), shipped]);
		const ship = played.timeline.find((timed) => timed.action.kind === "shipped")!;
		expect(ship.end - ship.start).toBe(MOMENT_S.shipped);
		expect(momentAt(played, ship.end + 1).shipped.get("export-csv")).toBeCloseTo(MOMENT_S.shipped + 1, 6);
		// The confetti flies as long as its row's burst: it goes on falling while the crew leaves.
		const flies = ship.action.kind === "shipped" ? rowOf(ship.action.slot).confetti.seconds : Number.NaN;
		expect(flies).toBeGreaterThan(MOMENT_S.shipped);
		expect(played.length).toBeGreaterThanOrEqual(ship.start + flies);
		expect(momentAt(played, ship.start + flies).shipped.has("export-csv")).toBe(false);
	});

	it("holds after the ship, walks the crew back one after another, then fades the island out once the last one sits (Edge-Back)", () => {
		const played = playback([exportCsvRunning, darkModeJob()], [exportCsvShipped, darkModeJob()], [], DEFAULT_CREW);
		const ship = played.timeline.find((timed) => timed.action.kind === "shipped")!;
		const walks = played.timeline.filter((timed) => timed.action.kind === "walk");
		const gone = played.timeline.find((timed) => timed.action.kind === "islandGone")!;
		// Edge-Back: the Captain sets off 1.8 s after the ship, then the Designer and QA, each 0.54 s after the one before.
		expect(walks.map(({ action }) => action.kind === "walk" && action.memberId)).toEqual(["captain", "designer", "qa"]);
		expect(walks.map(({ start }) => start - ship.start)).toEqual([expect.closeTo(1.8, 6), expect.closeTo(2.34, 6), expect.closeTo(2.88, 6)]);
		// Each keeps its seat at the shipped island until it sets off.
		const designer = played.before.people.find((person) => person.memberId === "designer")!;
		expect(momentAt(played, walks[1].start - 0.01).people.get("designer")).toMatchObject({ at: designer.at, walking: false });
		// The island waits 0.36 s once the last one sits, then fades out over 0.27 s: 9.18 s after the ship.
		const last = Math.max(...walks.map(({ end }) => end));
		expect(gone.start).toBe(last);
		expect(gone.end - gone.start).toBeCloseTo(0.36 + 0.27, 6);
		expect(gone.end - 0.27 - ship.start).toBeCloseTo(9.18, 2);
		expect(momentAt(played, last + 0.3).fade.has("export-csv")).toBe(false);
		expect(momentAt(played, gone.end - 0.27 / 2).fade.get("export-csv")).toBeCloseTo(0.5, 6);
		expect(momentAt(played, gone.end).gone.has("export-csv")).toBe(true);
		// Everyone at the island jumps from the ship until the hold ends, in seat order; its row reads Shipped until it goes.
		expect([...momentAt(played, ship.start + 0.5).jumps]).toEqual([["captain", { at: ship.start, order: 0 }], ["designer", { at: ship.start, order: 1 }], ["builder", { at: ship.start, order: 2 }], ["qa", { at: ship.start, order: 3 }]]);
		expect(momentAt(played, ship.end).jumps.size).toBe(0);
		expect(momentAt(played, last).shipping.get("export-csv")).toBeCloseTo(last - ship.start, 6);
		expect(momentAt(played, gone.end).shipping.size).toBe(0);
		// Its confetti is Edge-Back's, for the second row.
		expect(momentAt(played, ship.start + 5.5).shipped.has("export-csv")).toBe(true);
		expect(momentAt(played, ship.start + 5.6).shipped.has("export-csv")).toBe(false);
		// Second row shipped tags: every crew member at the island shows done from the ship until they sit at Dark mode.
		expect([...momentAt(played, ship.start + 0.5).doneTags]).toEqual([["captain", "done"], ["designer", "done"], ["qa", "done"]]);
		const capWalk = walks[0];
		expect(momentAt(played, capWalk.end - 0.01).doneTags.get("captain")).toBe("done");
		expect(momentAt(played, capWalk.end).doneTags.has("captain")).toBe(false);
		expect(momentAt(played, capWalk.end).doneTags.get("qa")).toBe("done");
		expect(momentAt(played, walks[2].end).doneTags.size).toBe(0);
	});

	it("throws Floor-Shipped's confetti for a first-row island, for as long as that board throws it", () => {
		const played = playback([exportCsvRunning], [exportCsvShipped], [], DEFAULT_CREW);
		const ship = played.timeline.find((timed) => timed.action.kind === "shipped")!;
		expect(art.moments.confettiFirstRow.seconds).toBe(3.1446);
		expect(momentAt(played, ship.start + 3.14).shipped.has("export-csv")).toBe(true);
		expect(momentAt(played, ship.start + 3.15).shipped.has("export-csv")).toBe(false);
		// First row shipped tags: Captain is ready (green tick) and desks are done during the hold, cleared after.
		expect(art.moments.shipped.tags).toEqual({ head: "ready", desks: "done" });
		expect([...momentAt(played, ship.start + 0.5).doneTags]).toEqual([["captain", "ready"], ["designer", "done"], ["builder", "done"], ["qa", "done"]]);
		expect(momentAt(played, ship.end).doneTags.size).toBe(0);
	});

	it("finds the point a distance along a route", () => {
		const route: GridPoint[] = [[0, 0], [2, 0], [2, 3]];
		expect(along(route, 0)).toEqual([0, 0]);
		expect(along(route, 1)).toEqual([1, 0]);
		expect(along(route, 3.5)).toEqual([2, 1.5]);
		expect(along(route, 9)).toEqual([2, 3]);
	});

	it("flies the Captain's call to the sofa, and walks the Reviewer only once it has landed (called last)", () => {
		const call = message("dark-mode", "captain", "post", { text: "Reviewer, you're up.", mentions: ["reviewer"] });
		const played = playback([darkModeBeforeCall], [darkModeCalled], [call]);
		const reviewer = (t: number) => momentAt(played, t).people.get("reviewer");
		const sofa = reviewer(0)?.at;
		// Edge-Called: the plane flies 1.62 s from the head of the first row to the sofa, and the Reviewer sets off as it lands.
		const [plane, walk] = played.timeline;
		expect(plane).toMatchObject({ action: { kind: "plane" }, start: 0, end: expect.closeTo(1.62, 6) });
		expect(walk).toMatchObject({ action: { kind: "walk", memberId: "reviewer" }, start: plane.end });
		expect(momentAt(played, plane.end / 2).planes).toEqual([{ from: "captain", to: "reviewer", progress: 0.5 }]);
		expect(reviewer(plane.end - 0.01)).toMatchObject({ at: sofa, walking: false });
		expect(momentAt(played, plane.end + 0.01).planes).toEqual([]);
		expect(reviewer(plane.end + 0.01)?.walking).toBe(true);
	});

	it("flies a plane between neighbours' desks in Floor-Work's 1.28 s, and longer the further it goes", () => {
		const note = (from: string, to: string) => message("dark-mode", from, "post", { mentions: [to] });
		const flown = (from: string, to: string) => playback([darkModeJob()], [darkModeJob()], [note(from, to)]).timeline[0];
		expect(flown("builder", "qa").end).toBeCloseTo(1.28, 6);
		expect(flown("qa", "builder").end).toBeCloseTo(1.28, 6);
		const far = flown("pm", "qa").end;
		expect(far).toBeGreaterThan(1.28);
		expect(far).toBeLessThan(1.62);
	});

	it("takes the boards' flight and arc for their own throws, straight between them, and the nearest past either end", () => {
		const away = (px: number): GridPoint => [px, 0];
		for (const plane of art.moments.planes.filter((thrown) => thrown.arc)) {
			expect(flight([0, 0], away(plane.distance))).toEqual({ seconds: plane.seconds, lift: plane.lift });
		}
		for (const plane of art.moments.planes) expect(flight([0, 0], away(plane.distance)).seconds).toBe(plane.seconds);
		expect(flight([0, 0], away(10)).seconds).toBe(1.28);
		expect(flight([0, 0], away(900))).toEqual({ seconds: 1.62, lift: 70 });
		// Halfway in length between Edge-Two-Jobs' throw and Floor-Shipped's, halfway in time.
		expect(flight([0, 0], away((121.9 + 199.8) / 2)).seconds).toBeCloseTo((1.44 + 1.62) / 2, 6);
	});
});
