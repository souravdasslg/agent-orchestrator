// Fork addition (Crew). The scenes the floor boards animate, found again by
// the director from the moment before and the moment after.
import { describe, expect, it } from "vitest";
import type { CrewRoomMessage } from "../../types/crew";
import { BOARD_CREW, darkModeJob, floorJob } from "../../test/studio-fixtures";
import boards from "./floor-boards.json";
import { direct, MAX_PLANES, type SceneAction } from "./floor-director";
import { buildFloor } from "./floor-model";
import { corners } from "./floor-paths";

let sequence = 0;
function message(jobId: string, from: string, kind: CrewRoomMessage["kind"], extra: Partial<CrewRoomMessage> = {}): CrewRoomMessage {
	sequence += 1;
	return { id: `m${sequence}`, jobId, sequence, createdAt: "2026-12-08T10:00:00.000Z", author: { kind: "member", memberId: from }, kind, text: "", mentions: [], ...extra };
}

const kinds = (actions: SceneAction[]) => actions.map((action) => action.kind);
const path = (values: readonly (readonly number[])[]) => corners(values.map((value) => [value[0], value[1]] as const));

describe("the director", () => {
	const planning = [floorJob("export-csv", "planning", 2, { captain: "working", pm: "working" }), darkModeJob()];
	const waiting = [floorJob("export-csv", "awaiting_approval", 2, { captain: "waiting", pm: "done" }, { plan: { summary: "", steps: ["One"] } }), darkModeJob()];

	it("plays nothing on the first floor, in a hidden window or with reduced motion", () => {
		const floor = buildFloor(waiting, BOARD_CREW);
		expect(direct({ next: floor, jobs: waiting, messages: [], still: false })).toEqual([]);
		expect(direct({ previous: buildFloor(planning, BOARD_CREW), next: floor, jobs: waiting, messages: [], still: true })).toEqual([]);
	});

	it("walks the plan from the room's screen to your desk, then rings the bell (your yes)", () => {
		const actions = direct({ previous: buildFloor(planning, BOARD_CREW), next: buildFloor(waiting, BOARD_CREW), jobs: waiting, messages: [], still: false });
		expect(kinds(actions)).toEqual(["walk", "bell"]);
		expect(actions[0]).toMatchObject({ memberId: "captain", path: path(boards.routes.yourYes), to: { kind: "yourDesk" } });
		expect(actions[1]).toMatchObject({ jobId: "export-csv", actors: ["captain"] });
	});

	it("puts the plan up and walks the room out to the new island once the user says yes (kickoff)", () => {
		const before = [floorJob("dark-mode", "planning", 1, { captain: "working", pm: "working", designer: "idle", builder: "idle", qa: "idle" })];
		const after = [floorJob("dark-mode", "running", 1, { captain: "working", pm: "idle", designer: "working", builder: "idle", qa: "idle" }, { pen: "designer" })];
		const actions = direct({ previous: buildFloor(before, BOARD_CREW), next: buildFloor(after, BOARD_CREW), jobs: after, messages: [message("dark-mode", "captain", "approval")], still: false });
		expect(kinds(actions)).toEqual(["kickoff", "walk", "walk", "walk", "walk", "walk"]);
		expect(actions[0].actors).toEqual(["captain", "pm", "designer", "builder", "qa"]);
		const walks = Object.fromEntries(actions.flatMap((action) => action.kind === "walk" ? [[action.memberId, action.path]] : []));
		expect(walks.captain).toEqual(path(boards.routes.kickoff.captain));
		for (const role of ["pm", "designer", "builder", "qa"] as const) expect(walks[role]).toEqual(path(boards.routes.kickoff[role]));
	});

	it("carries the pen to just past the receiver's desk and back (passing the pen)", () => {
		const after = [darkModeJob({ builder: "done", qa: "working" }, { pen: "qa" })];
		const actions = direct({ previous: buildFloor([darkModeJob()], BOARD_CREW), next: buildFloor(after, BOARD_CREW), jobs: after, messages: [message("dark-mode", "builder", "handoff", { handoff: { toId: "qa" } })], still: false });
		expect(kinds(actions)).toEqual(["pen"]);
		const go = path(boards.routes.passThePen);
		expect(actions[0]).toMatchObject({ from: "builder", to: "qa", actors: ["builder"], path: [...go, ...go.slice(0, -1).reverse()] });
	});

	it("flies a plane per @mention, drops repeats and keeps the newest three", () => {
		const floor = buildFloor([darkModeJob()], BOARD_CREW);
		const posts = [
			message("dark-mode", "builder", "post", { mentions: ["qa"] }),
			message("dark-mode", "designer", "post", { mentions: ["builder", "pm"] }),
			message("dark-mode", "builder", "post", { mentions: ["qa", "builder", "ghost"] }),
			message("dark-mode", "qa", "post", { mentions: ["designer"] }),
		];
		const actions = direct({ previous: floor, next: floor, jobs: [darkModeJob()], messages: posts, still: false });
		expect(actions.map((action) => action.kind === "plane" && `${action.from}>${action.to}`)).toEqual(["designer>pm", "builder>qa", "qa>designer"]);
		expect(actions).toHaveLength(MAX_PLANES);
	});

	it("celebrates a shipped island before its crew leaves, and lets a cancelled one go quietly", () => {
		const running = [darkModeJob()];
		const shipped = [darkModeJob({}, { phase: "done" })];
		const cancelled = [darkModeJob({}, { phase: "cancelled" })];
		const previous = buildFloor(running, BOARD_CREW);
		const party = direct({ previous, next: buildFloor(shipped, BOARD_CREW), jobs: shipped, messages: [], still: false });
		expect(party[0]).toMatchObject({ kind: "shipped", jobId: "dark-mode", actors: ["captain", "pm", "designer", "builder", "qa"] });
		expect(kinds(party).slice(1).every((kind) => kind === "walk" || kind === "arrive")).toBe(true);
		expect(kinds(direct({ previous, next: buildFloor(cancelled, BOARD_CREW), jobs: cancelled, messages: [], still: false }))).not.toContain("shipped");
	});

	it("lets a member arrive without a walk where no board walks (into the lounge)", () => {
		const shipped = [darkModeJob({}, { phase: "done" })];
		const actions = direct({ previous: buildFloor([darkModeJob()], BOARD_CREW), next: buildFloor(shipped, BOARD_CREW), jobs: shipped, messages: [], still: false });
		expect(actions.find((action) => action.kind !== "shipped" && action.actors[0] === "designer")).toMatchObject({ kind: "arrive", to: { kind: "lounge" } });
	});

	it("gives every action its actors, so a member does one thing at a time", () => {
		const actions = direct({ previous: buildFloor(planning, BOARD_CREW), next: buildFloor(waiting, BOARD_CREW), jobs: waiting, messages: [message("export-csv", "pm", "post", { mentions: ["captain"] })], still: false });
		for (const action of actions) expect(action.actors.length).toBeGreaterThan(0);
	});
});
