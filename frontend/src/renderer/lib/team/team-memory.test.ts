// @vitest-environment node
import { describe, expect, it } from "vitest";
import { teamStep } from "../../test/team-fixtures";
import { HOUR, hear, hearAgain, lastHour, lookFor, NOBODY, stepsIn, teammates, YOUR_LOOK } from "./team-memory";

const MINUTE = 60_000;
const T = Date.parse("2026-12-30T10:00:00.000Z");
const presence = (steps: Parameters<typeof teamStep>[0][], minutesLater: number) => {
	const heard = hear(NOBODY, steps.map((step) => teamStep({ at: T, ...step })), T);
	return teammates(heard, T + minutesLater * MINUTE)[0].presence;
};

describe("how a teammate is doing", () => {
	it("goes from working to paused to quiet as time passes", () => {
		expect([0, 1, 3, 14, 16].map((minutes) => presence([{ state: "started" }], minutes))).toEqual(["working", "working", "paused", "paused", "quiet"]);
	});

	it("stays at work through a long step only when its agent says when steps end", () => {
		const long = [{ state: "started" }, { state: "finished" }, { state: "started" }] as const;
		expect(presence([...long], 20)).toBe("working");
		expect(presence([...long], 31)).toBe("quiet");
		expect(presence([{ state: "started" }], 20)).toBe("quiet");
	});

	it("waits for an answer for half an hour", () => {
		expect(presence([{ state: "waiting" }], 29)).toBe("waiting");
		expect(presence([{ state: "waiting" }], 31)).toBe("quiet");
	});

	it("speaks for the busiest agent of someone who runs several", () => {
		const [sam] = teammates(hear(NOBODY, [teamStep({ at: T, agent: "a", state: "started" }), teamStep({ at: T + 1, agent: "b", state: "waiting" })], T), T);
		expect(sam.presence).toBe("working");
		expect(sam.agents.map(({ id }) => id)).toEqual(["a", "b"]);
	});
});

describe("what is remembered", () => {
	it("hears each step once", () => {
		const step = teamStep({ at: T });
		expect(hear(hear(NOBODY, [step], T), [step, step], T).recent).toHaveLength(1);
	});

	it("keeps an hour of steps, and still knows who took them", () => {
		const later = hear(hear(NOBODY, [teamStep({ at: T, person: "Sam" })], T), [teamStep({ at: T + HOUR + 1, person: "Ada" })], T + HOUR + 1);
		expect(later.recent.map(({ person }) => person.name)).toEqual(["Ada"]);
		expect([...later.people.keys()]).toEqual(["sam", "ada"]);
	});

	it("has limits, and lets go of whoever was quiet longest", () => {
		const crowd = Array.from({ length: 250 }, (_, index) => teamStep({ at: T + index, person: `P${index}` }));
		const memory = hear(NOBODY, crowd, T + 250);
		expect(memory.people.size).toBe(200);
		expect(memory.people.has("p49")).toBe(false);
		expect(memory.people.has("p50")).toBe(true);
	});

	it("keeps desks and looks after a reconnect, and forgets whoever the program forgot", () => {
		const before = hear(NOBODY, ["Sam", "Ada", "Kim"].map((person) => teamStep({ at: T, person })), T);
		const after = hearAgain(before, ["Kim", "Sam"].map((person) => teamStep({ at: T, person })), T);
		expect([...after.people.keys()]).toEqual(["sam", "kim"]);
		expect(after.people.get("kim")?.look).toBe(before.people.get("kim")?.look);
	});

	it("gives everyone their own colour while there are colours left", () => {
		const taken = new Set<string>();
		for (let index = 0; index < 6; index += 1) taken.add(lookFor(`person ${index}`, taken));
		expect(new Set([...taken].map((look) => look.split(".")[0])).size).toBe(6);
		expect(lookFor("sam", new Set())).toBe(lookFor("sam", new Set()));
	});

	it("keeps your colour for you", () => {
		const { people } = hear(NOBODY, [teamStep({ at: T, person: "Me", you: true }), ...Array.from({ length: 5 }, (_, index) => teamStep({ at: T, person: `P${index}` }))], T);
		expect(people.get("me")?.look).toBe(YOUR_LOOK);
		expect([...people.values()].filter(({ look }) => look.startsWith("gold"))).toHaveLength(1);
	});
});

describe("counting steps", () => {
	it("counts a step once, whether its agent says when it starts, when it ends, or both", () => {
		const steps = stepsIn([
			teamStep({ at: T, state: "started" }),
			teamStep({ at: T + 1, state: "finished" }),
			teamStep({ at: T + 2, state: "finished", agent: "ends only" }),
			teamStep({ at: T + 3, state: "waiting" }),
		]);
		expect(steps.map(({ state }) => state)).toEqual(["started", "finished", "waiting"]);
	});

	it("puts each step in its slice of the hour", () => {
		const bars = lastHour([teamStep({ at: T - 61 * MINUTE }), teamStep({ at: T - 59 * MINUTE }), teamStep({ at: T - 1 }), teamStep({ at: T + 5_000 })], T, 30);
		expect(bars.get("sam")).toEqual([1, ...new Array<number>(28).fill(0), 2]);
	});
});
