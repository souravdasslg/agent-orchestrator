// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { applySpecRunEvent, EMPTY_SPEC_RUN, type SpecRunEvent } from "./spec-run";

it("reads the events the daemon sends", () => {
	const file = path.resolve(import.meta.dirname, "../../../../../backend/internal/specrun/testdata/run_events.json");
	const events = JSON.parse(readFileSync(file, "utf8")) as SpecRunEvent[];
	const stopped = events.findIndex((e) => e.type === "stopped");
	expect(events.slice(0, stopped + 1).reduce(applySpecRunEvent, EMPTY_SPEC_RUN)).toMatchObject({
		phase: "stopped",
		filesFound: 10,
		files: ["lib/a.dart"],
		skipped: [".env"],
		features: [
			{ id: "F-1", state: "written", rules: 2, sources: ["lib/a.dart"], text: "Does F-1.\nOne of F-1.\nTwo of F-1." },
			{ id: "F-2", state: "found" },
		],
	});
	expect(events.reduce(applySpecRunEvent, EMPTY_SPEC_RUN)).toMatchObject({
		phase: "finished",
		agents: [{ id: "writer", name: "Claude 1", waiting: undefined, reading: { path: "lib/b.dart", lines: ["class lib/b.dart {}"], seq: 2 } }],
		features: [{ state: "written" }, { state: "written", sources: ["lib/b.dart", "lib/a.dart"] }],
		tokens: 1200,
		costUsd: 0.02,
		startedAt: 2000,
	});
});
