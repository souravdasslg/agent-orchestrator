// @vitest-environment node
// Fork addition (Shell): unit tests for crew sidebar seat filtering, job ordering,
// closed-job interleaving by age, and persisted expand/collapse state.

import { describe, expect, it } from "vitest";
import type { CrewJob } from "../../types/crew";
import type { WorkspaceSession } from "../../types/workspace";
import {
	CREW_JOB_EXPAND_KEY,
	crewSeatSessionIds,
	isCrewJobExpanded,
	mergeClosedJobsWithSessions,
	partitionSidebarCrewJobs,
	readCrewJobExpandMap,
	withoutCrewSeatSessions,
	writeCrewJobExpanded,
} from "./crew-sidebar";

function makeJob(overrides: Partial<CrewJob> & { id: string }): CrewJob {
	return {
		projectId: "ao-demo",
		title: overrides.id,
		titleSource: "named",
		input: { text: overrides.id, links: [] },
		phase: "running",
		seats: [],
		tasks: [],
		branch: `crew/${overrides.id}`,
		latestSequence: 1,
		createdAt: "2026-12-10T08:00:00Z",
		updatedAt: "2026-12-10T08:00:00Z",
		...overrides,
	};
}

function makeSession(overrides: Partial<WorkspaceSession> & { id: string }): WorkspaceSession {
	return {
		projectId: "ao-demo",
		title: overrides.id,
		status: "idle",
		branch: "main",
		createdAt: "2026-12-10T08:00:00Z",
		updatedAt: "2026-12-10T08:00:00Z",
		prs: [],
		...overrides,
	} as WorkspaceSession;
}

describe("crew-sidebar helpers", () => {
	it("removes seat sessions from the flat session list, including seats of archived jobs", () => {
		const jobs = [
			makeJob({
				id: "open-1",
				seats: [
					{ memberId: "captain", sessionId: "s-cap", state: "idle" },
					{ memberId: "builder", sessionId: "s-bld", state: "working" },
				],
			}),
			makeJob({
				id: "arch-1",
				phase: "done",
				archivedAt: "2026-12-10T09:00:00Z",
				seats: [{ memberId: "pm", sessionId: "s-pm-arch", state: "done" }],
			}),
		];
		expect([...crewSeatSessionIds(jobs)].sort()).toEqual(["s-bld", "s-cap", "s-pm-arch"]);
		const sessions = [makeSession({ id: "s-cap" }), makeSession({ id: "s-ordinary" }), makeSession({ id: "s-pm-arch" })];
		expect(withoutCrewSeatSessions(sessions, jobs).map((s) => s.id)).toEqual(["s-ordinary"]);
	});

	it("puts open jobs newest first, hides archived jobs, and merges done jobs with sessions by age", () => {
		const jobs = [
			makeJob({ id: "open-old", phase: "running", createdAt: "2026-12-10T06:00:00Z", updatedAt: "2026-12-10T09:00:00Z" }),
			makeJob({ id: "open-new", phase: "awaiting_approval", createdAt: "2026-12-10T08:00:00Z", updatedAt: "2026-12-10T08:05:00Z" }),
			makeJob({ id: "done-mid", phase: "done", createdAt: "2026-12-09T01:00:00Z", updatedAt: "2026-12-09T12:00:00Z" }),
			makeJob({ id: "archived", phase: "done", archivedAt: "2026-12-10T07:00:00Z", updatedAt: "2026-12-10T07:00:00Z" }),
		];
		const { openJobs, closedJobs } = partitionSidebarCrewJobs(jobs);
		expect(openJobs.map((j) => j.id)).toEqual(["open-new", "open-old"]);
		expect(closedJobs.map((j) => j.id)).toEqual(["done-mid"]);

		const sessions = [
			makeSession({ id: "s-pinned", isPinned: true, updatedAt: "2026-12-08T00:00:00Z" }),
			makeSession({ id: "s-recent", updatedAt: "2026-12-10T05:00:00Z" }),
			makeSession({ id: "s-older", updatedAt: "2026-12-08T12:00:00Z" }),
		];
		const merged = mergeClosedJobsWithSessions(sessions, closedJobs);
		expect(merged.map((item) => (item.kind === "session" ? `s:${item.session.id}` : `j:${item.job.id}`))).toEqual([
			"s:s-pinned",
			"s:s-recent",
			"j:done-mid",
			"s:s-older",
		]);
	});

	it("defaults open jobs to expanded, done jobs to collapsed, and honours persisted user choice", () => {
		const open = makeJob({ id: "j-open", phase: "running" });
		const done = makeJob({ id: "j-done", phase: "done" });
		expect(isCrewJobExpanded(open, {})).toBe(true);
		expect(isCrewJobExpanded(done, {})).toBe(false);

		const store = new Map<string, string>();
		const storage = {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => { store.set(k, v); },
		};
		writeCrewJobExpanded("j-open", false, storage);
		writeCrewJobExpanded("j-done", true, storage);
		expect(store.has(CREW_JOB_EXPAND_KEY)).toBe(true);
		const map = readCrewJobExpandMap(storage);
		expect(isCrewJobExpanded(open, map)).toBe(false);
		expect(isCrewJobExpanded(done, map)).toBe(true);
	});
});
