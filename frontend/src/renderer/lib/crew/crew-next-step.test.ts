// @vitest-environment node
import { describe, expect, it } from "vitest";
import { crewJob, type SeatSpec } from "../../test/studio-fixtures";
import type { CrewJob } from "../../types/crew";
import { crewSeatActivity } from "./crew-jobs";
import { crewNextStep, crewRunFacts, crewSeatMark } from "./crew-next-step";

const SEATS: Record<string, SeatSpec> = { captain: "idle", builder: "idle", qa: "done", designer: { standby: true, state: "waiting", waiting: { kind: "standby" } } };

function stepOf(extra: Partial<CrewJob> = {}, seats: Record<string, SeatSpec> = SEATS, phase: CrewJob["phase"] = "running") {
	const job = crewJob("job", phase, 1, seats, extra);
	return crewNextStep(job, crewRunFacts(job, crewSeatActivity(job)));
}

describe("what a crew session needs next", () => {
	it("says the crew has stopped when nobody works and nothing explains why", () => {
		expect(stepOf({ pen: "builder" })).toBe("continue");
		expect(stepOf({}, { ...SEATS, builder: "working" })).toBe("working");
	});

	it("puts what only the user can do before what has stopped", () => {
		const asking: Record<string, SeatSpec> = { ...SEATS, qa: { state: "waiting", waiting: { kind: "input" } }, builder: { state: "failed", sessionId: "s-1" } };
		const stopped = { pausedAt: "2026-12-01T11:00:00.000Z", agentMsgCount: 50, agentMsgBudget: 50 };
		expect(stepOf(stopped, asking, "awaiting_approval")).toBe("approve");
		expect(stepOf(stopped, asking)).toBe("answer");
		const failed = { ...asking, qa: "done" as const };
		expect(stepOf(stopped, failed)).toBe("budget");
		expect(stepOf({ pausedAt: stopped.pausedAt }, failed)).toBe("resume");
		expect(stepOf({}, failed)).toBe("restart");
		expect(stepOf(stopped, failed, "done")).toBe("closed");
	});

	it("never marks a member who only waits their turn as waiting for the user", () => {
		const job = crewJob("job", "running", 1, { ...SEATS, qa: { state: "waiting", waiting: { kind: "pen", afterMemberId: "builder" } } });
		const marks = Object.fromEntries(crewSeatActivity(job).map((item) => [item.seat.memberId, crewSeatMark(item)]));
		expect(marks).toMatchObject({ designer: "off", qa: "next" });
	});
});
