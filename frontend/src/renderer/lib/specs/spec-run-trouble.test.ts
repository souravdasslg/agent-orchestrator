import { describe, expect, it } from "vitest";
import { applySpecRunEvent, EMPTY_SPEC_RUN, QUIET_AFTER, type SpecRunEvent, type SpecRunState, specRunNotes, writtenCount } from "./spec-run";
import { DEMO_TROUBLES, demoRun } from "./spec-run-demo";

const play = (events: readonly SpecRunEvent[], from: SpecRunState = EMPTY_SPEC_RUN) => events.reduce(applySpecRunEvent, from);

const WRITING = play([
	{ at: 0, type: "started", filesFound: 9 },
	{ at: 1, type: "agentJoined", agentId: "a", name: "Lead" },
	{ at: 2, type: "agentJoined", agentId: "b", name: "Writer 2" },
	{ at: 3, type: "fileRead", agentId: "a", path: "x.go", lines: ["one"] },
	{ at: 4, type: "featureFound", featureId: "f", title: "Search" },
	{ at: 5, type: "writingStarted", featureId: "f", agentId: "a", sources: ["x.go"] },
	{ at: 6, type: "textWritten", featureId: "f", text: "Half a sen" },
]);
const kinds = (run: SpecRunState, now: number) => specRunNotes(run, now).map((n) => n.kind);

describe("a spec run in trouble", () => {
	it("says an agent waits until any sign of work from it", () => {
		const waiting = applySpecRunEvent(WRITING, { at: 10, type: "agentWaiting", agentId: "a", reason: "you" });
		expect(kinds(waiting, 10)).toEqual(["you"]);
		expect(waiting.features[0]).toMatchObject({ state: "writing", text: "Half a sen" });
		expect(kinds(applySpecRunEvent(waiting, { at: 20, type: "agentResumed", agentId: "a" }), 20)).toEqual([]);
		expect(kinds(applySpecRunEvent(waiting, { at: 20, type: "textWritten", featureId: "f", text: "t" }), 20)).toEqual([]);
	});

	it("puts a lost agent's feature back so that another can write it from the start", () => {
		const lost = applySpecRunEvent(WRITING, { at: 10, type: "agentLost", agentId: "a" });
		expect(lost.features[0]).toMatchObject({ state: "found", text: "", agentId: undefined });
		expect(kinds(lost, 10)).toEqual(["lost"]);
		expect(kinds(lost, 99_999)).toEqual(["lost"]);
		const again = play(
			[
				{ at: 11, type: "writingStarted", featureId: "f", agentId: "b", sources: ["x.go"] },
				{ at: 12, type: "textWritten", featureId: "f", text: "Whole." },
			],
			lost,
		);
		expect(again.features[0]).toMatchObject({ state: "writing", text: "Whole.", agentId: "b" });
		expect(kinds(again, 12)).toEqual([]);
	});

	it("does not count a skipped file as read, and counts it when it can be read after all", () => {
		const skipped = play([{ at: 9, type: "fileRead", agentId: "b", path: "big.bin", lines: [] }, { at: 10, type: "fileSkipped", agentId: "b", path: "big.bin" }], WRITING);
		expect(skipped).toMatchObject({ files: ["x.go"], skipped: ["big.bin"] });
		expect(applySpecRunEvent(skipped, { at: 11, type: "fileRead", agentId: "b", path: "big.bin", lines: ["ok"] })).toMatchObject({
			files: ["x.go", "big.bin"],
			skipped: [],
		});
	});

	it("takes late lines as the same opening of a file, and a second opening as a new one", () => {
		const slow = applySpecRunEvent(WRITING, { at: 9, type: "fileRead", agentId: "b", path: "y.go", lines: [] });
		const filled = applySpecRunEvent(slow, { at: 12, type: "fileRead", agentId: "b", path: "y.go", lines: ["two"] });
		expect(filled.agents[1]!.reading).toEqual({ path: "y.go", lines: ["two"], seq: slow.agents[1]!.reading!.seq });
		expect(applySpecRunEvent(filled, { at: 13, type: "fileRead", agentId: "b", path: "y.go", lines: ["two"] }).agents[1]!.reading!.seq).toBe(2);
	});

	it("mentions a quiet agent only after a while, and never one that has nothing to do", () => {
		expect(kinds(WRITING, 6 + QUIET_AFTER - 1)).toEqual([]);
		const notes = specRunNotes(WRITING, 6 + QUIET_AFTER);
		expect(notes).toMatchObject([{ kind: "quiet", agent: { id: "a" } }]);
	});

	it("says nothing about agents while the connection is lost, or after the end", () => {
		const waiting = applySpecRunEvent(WRITING, { at: 10, type: "agentWaiting", agentId: "a", reason: "limit" });
		expect(kinds(applySpecRunEvent(waiting, { at: 11, type: "connection", lost: true }), 99_999)).toEqual(["offline"]);
		expect(kinds(applySpecRunEvent(waiting, { at: 11, type: "stopped" }), 99_999)).toEqual([]);
	});

	it.each(DEMO_TROUBLES.flatMap((kind) => [1, 3, 4].map((agents) => [kind, agents] as const)))("plays %s with %i agents to its end", (kind, agents) => {
		const events = demoRun(agents, kind);
		expect(events.every((e, i) => i === 0 || e.at >= events[i - 1]!.at)).toBe(true);
		const end = play(events);
		expect(end.phase).toBe(kind === "failed" ? "failed" : "finished");
		expect(end.offline).toBe(false);
		if (kind === "failed") return expect(end.error).toBeTruthy();
		if (kind === "nothing") return expect(end.features).toHaveLength(0);
		const failed = end.features.filter((f) => f.state === "failed").length;
		expect(writtenCount(end) + failed).toBe(end.features.length);
		expect(failed).toBe(kind === "skipped" ? 1 : 0);
		for (const f of end.features) if (f.state === "written") expect(f.text.split("\n").length - 1).toBe(f.rules);
	});
});
