// @vitest-environment node
import { describe, expect, it } from "vitest";
import { teamStep } from "../../test/team-fixtures";
import { hear, NOBODY, teammates } from "./team-memory";
import { buildTeamRoom, YOU } from "./team-room";

const MINUTE = 60_000;
const T = Date.parse("2026-12-30T10:00:00.000Z");
type Step = Parameters<typeof teamStep>[0];

function roomOf(steps: Step[], you?: Step) {
	const all = teammates(hear(NOBODY, [...steps, ...(you ? [{ ...you, person: "Me", you: true }] : [])].map((step) => teamStep({ at: T, ...step })), T), T);
	const model = buildTeamRoom(all.filter((mate) => !mate.you), all.find((mate) => mate.you), ({ name }) => name);
	return { model, at: (id: string) => model.people.find(({ memberId }) => memberId === id) };
}
const crowd = (size: number, at = T): Step[] => Array.from({ length: size }, (_, index) => ({ person: `P${index}`, at }));

describe("the team in the room", () => {
	it("always has you at the first desk", () => {
		const alone = roomOf([]);
		expect(alone.model.people).toHaveLength(1);
		expect(alone.at(YOU)).toMatchObject({ pose: "sit", spot: alone.model.desks[0].desk.spot });
		expect(roomOf([{ person: "Sam" }], { doing: "writing" }).at(YOU)?.pose).toBe("type");
	});

	it("shows what each person is doing by where they are and how they sit", () => {
		const { at, model } = roomOf([
			{ person: "Writer", doing: "writing" },
			{ person: "Reader", doing: "reading" },
			{ person: "Planner", doing: "planning" },
			{ person: "Asker", state: "waiting" },
			{ person: "Breaker", at: T - 5 * MINUTE },
			{ person: "Sleeper", at: T - 40 * MINUTE },
		]);
		expect(["writer", "reader", "asker", "breaker", "sleeper"].map((id) => at(id)?.pose)).toEqual(["type", "read", "ask", "sit", "rest"]);
		const desks = new Set(model.desks.map(({ desk }) => desk.spot.id));
		expect(["writer", "reader", "asker", "breaker"].every((id) => desks.has(at(id)?.spot?.id ?? ""))).toBe(true);
		expect(desks.has(at("planner")?.spot?.id ?? "")).toBe(false);
		expect(model.tasks.map(({ ownerId, column }) => [ownerId, column])).toEqual([["writer", "doing"], ["reader", "doing"], ["planner", "doing"], ["asker", "todo"], ["breaker", "done"]]);
	});

	it("never puts two people in one place, however many come", () => {
		for (const size of [1, 6, 18, 40]) {
			const { model } = roomOf([...crowd(size), { person: "Planner", doing: "planning" }], {});
			const taken = model.people.flatMap(({ spot }) => (spot ? [spot.id] : []));
			expect(new Set(taken).size).toBe(taken.length);
			expect(model.people).toHaveLength(size + 2);
		}
	});

	it("lends a quiet person's desk to someone who comes later", () => {
		const { model, at } = roomOf([...crowd(30, T - 40 * MINUTE), { person: "Late", doing: "writing" }]);
		expect(model.desks.some(({ ownerId }) => ownerId === "late")).toBe(true);
		expect(at("late")?.pose).toBe("type");
		expect(model.desks[0].ownerId).toBe(YOU);
	});
});
