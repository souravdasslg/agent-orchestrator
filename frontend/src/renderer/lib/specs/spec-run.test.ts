import { describe, expect, it } from "vitest";
import { applySpecRunEvent, EMPTY_SPEC_RUN, type SpecRunEvent, writtenCount } from "./spec-run";
import { demoRun } from "./spec-run-demo";

const play = (events: readonly SpecRunEvent[]) => events.reduce(applySpecRunEvent, EMPTY_SPEC_RUN);

const OPENING: SpecRunEvent[] = [
	{ at: 100, type: "started", filesFound: 40 },
	{ at: 110, type: "agentJoined", agentId: "a", name: "Lead" },
	{ at: 120, type: "fileRead", agentId: "a", path: "x.go", lines: ["one"] },
	{ at: 130, type: "featureFound", featureId: "f", title: "Search" },
	{ at: 140, type: "writingStarted", featureId: "f", agentId: "a", sources: ["x.go"] },
	{ at: 150, type: "textWritten", featureId: "f", text: "Finds " },
	{ at: 160, type: "textWritten", featureId: "f", text: "words." },
];

describe("spec run", () => {
	it("follows a feature from found to written", () => {
		const writing = play(OPENING);
		expect(writing.features[0]).toMatchObject({ state: "writing", text: "Finds words.", sources: ["x.go"], agentId: "a" });
		expect(writing.agents[0]!.writing).toBe("f");

		const written = applySpecRunEvent(writing, { at: 170, type: "featureWritten", featureId: "f", rules: 2 });
		expect(written.features[0]).toMatchObject({ state: "written", rules: 2 });
		expect(written.agents[0]!.writing).toBeUndefined();
		expect(writtenCount(written)).toBe(1);
	});

	it("counts a file once but still shows it being opened again", () => {
		const again = applySpecRunEvent(play(OPENING), { at: 180, type: "fileRead", agentId: "a", path: "x.go", lines: ["two"] });
		expect(again.files).toEqual(["x.go"]);
		expect(again.agents[0]!.reading).toMatchObject({ seq: 2, lines: ["two"] });
		expect(again.agents[0]!.writing).toBeUndefined();
	});

	it("keeps what was written when stopped, ignores late events, and starts clean", () => {
		const stopped = applySpecRunEvent(play(OPENING), { at: 200, type: "stopped" });
		expect(applySpecRunEvent(stopped, { at: 210, type: "usage", tokens: 9, costUsd: 1 })).toBe(stopped);
		expect(stopped.features[0]!.text).toBe("Finds words.");
		expect(applySpecRunEvent(stopped, { at: 300, type: "started", filesFound: 3 })).toMatchObject({ phase: "running", features: [], startedAt: 300 });
	});

	it("ignores a feature or agent announced twice", () => {
		const twice = play([...OPENING, OPENING[1]!, OPENING[3]!]);
		expect(twice.agents).toHaveLength(1);
		expect(twice.features).toHaveLength(1);
		expect(twice.features[0]!.state).toBe("writing");
	});

	it.each([1, 3, 4])("plays the demo to the end with %i agents", (agents) => {
		const events = demoRun(agents);
		expect(events.every((e, i) => i === 0 || e.at >= events[i - 1]!.at)).toBe(true);
		const end = play(events);
		expect(end.phase).toBe("finished");
		expect(end.agents).toHaveLength(agents);
		expect(writtenCount(end)).toBe(agents === 1 ? 6 : 12);
		for (const feature of end.features) for (const path of feature.sources) expect(end.files).toContain(path);
	});
});
