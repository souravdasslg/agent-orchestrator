import { afterEach, describe, expect, it, vi } from "vitest";
import type { components } from "../../../api/schema";
import { createCrewFake } from "./crew-fake";

const PROJECT = "notes";

function fake(initialScenario: "empty" | "awaiting" | "running" | "done" = "awaiting") {
	return createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario, now: () => new Date("2026-12-08T10:00:00Z") });
}

async function onlyJob(engine: ReturnType<typeof fake>) {
	const [job] = await engine.listJobs(PROJECT);
	return job;
}

function seat(job: Awaited<ReturnType<typeof onlyJob>>, memberId: string) {
	return job.seats.find((item) => item.memberId === memberId);
}

describe("crew fake engine", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("seeds the six default members, with writers and readers", async () => {
		const members = await fake().listMembers(PROJECT);
		expect(members.map((member) => `${member.name}:${member.access}`)).toEqual([
			"Captain:reads",
			"Designer:writes",
			"Builder:writes",
			"QA:writes",
			"Reviewer:reads",
			"PM:reads",
		]);
	});

	it("opens on a plan that waits for the user's yes, on one job branch", async () => {
		const engine = fake();
		const job = await onlyJob(engine);
		expect(job.phase).toBe("awaiting_approval");
		expect(job.branch).toBe("crew/dark-mode");
		expect(job.pen).toBeUndefined();
		expect(seat(job, "captain")).toMatchObject({ state: "waiting", doing: "Waiting for your yes" });
		expect(seat(job, "builder")).toMatchObject({ state: "idle", doing: "Starts after your yes" });
		expect(seat(job, "reviewer")).toMatchObject({ state: "idle", doing: "Called at the end" });
		const room = await engine.getRoom(job.id);
		expect(room.map((message) => message.text)).toContain(
			"Reading the request. The Figma link calls in the Designer, and I'm adding the Builder and QA.",
		);
		expect(room.at(-1)?.kind).toBe("plan");
	});

	it("gives the pen to one writer at a time; a second writer waits its turn", async () => {
		const engine = fake();
		const { id } = await onlyJob(engine);
		const approved = await engine.approvePlan(id);
		expect(approved.pen).toBe("designer");
		expect(approved.seats.map((item) => item.doing)).not.toContain("Starts after your yes");
		expect(approved.seats.filter((item) => item.standby).map((item) => item.memberId)).toEqual(["reviewer"]);
		expect(seat(approved, "designer")).toMatchObject({ state: "working", doing: "Dark palette from Figma" });
		expect(seat(approved, "builder")).toMatchObject({ state: "idle", doing: "Theme setting and editor colours" });
		expect(approved.tasks.find((task) => task.assigneeId === "designer")?.state).toBe("in_progress");

		engine.step(6);
		let job = await onlyJob(engine);
		expect(job.pen).toBe("builder");
		expect(seat(job, "builder")).toMatchObject({ state: "working", doing: "Adding the theme switch" });
		expect(seat(job, "qa")).toMatchObject({ state: "idle", doing: "Next, after Builder" });
		expect(job.seats.filter((item) => item.state === "working").map((item) => item.memberId).sort()).toEqual(["builder", "captain"]);

		engine.step(1);
		job = await onlyJob(engine);
		expect(job.pen).toBe("qa");
		expect(seat(job, "qa")).toMatchObject({ state: "working", doing: "Testing both themes" });
		expect(seat(job, "builder")?.state).toBe("done");
	});

	it("keeps the Reviewer on standby until the Captain calls it, once the tests pass", async () => {
		const engine = fake();
		const { id } = await onlyJob(engine);
		await engine.approvePlan(id);
		engine.step(8);
		let job = await onlyJob(engine);
		expect(job.tasks.find((task) => task.assigneeId === "qa")?.state).toBe("done");
		expect(seat(job, "reviewer")).toMatchObject({ standby: true, state: "idle", doing: "Called at the end" });
		engine.step(1);
		job = await onlyJob(engine);
		const call = (await engine.getRoom(id)).at(-1);
		expect(call).toMatchObject({ author: { kind: "member", memberId: "captain" }, text: "Reviewer, you're up. The diff is ready.", mentions: ["reviewer"] });
		expect(seat(job, "reviewer")).toMatchObject({ standby: false, state: "working", doing: "Reading the diff" });
	});

	it("never approves a plan from a post, only from approvePlan", async () => {
		const engine = fake();
		const { id } = await onlyJob(engine);
		await engine.post(id, "Approve plan. Looks good, go ahead.");
		engine.step(3);
		expect((await onlyJob(engine)).phase).toBe("awaiting_approval");
	});

	it("plays the job to one PR and frees the pen", async () => {
		const engine = fake("done");
		const job = await onlyJob(engine);
		expect(job.phase).toBe("done");
		expect(job.pen).toBeUndefined();
		expect(job.tasks.every((task) => task.state === "done")).toBe(true);
		const room = await engine.getRoom(job.id);
		expect(room.at(-1)?.text).toBe("Opened PR #128 from `crew/dark-mode`. Done here.");
	});

	it("answers a member the user @mentions", async () => {
		const engine = fake();
		const { id } = await onlyJob(engine);
		const message = await engine.post(id, "@Builder keep the old light colours too");
		expect(message.mentions).toEqual(["builder"]);
		engine.step(1);
		const room = await engine.getRoom(id, message.sequence);
		expect(room[0]).toMatchObject({ author: { kind: "member", memberId: "builder" }, text: "Got it, on it." });
	});

	it("wakes the members a composer chip names, and a typed two-word name", async () => {
		const engine = fake();
		const { id } = await onlyJob(engine);
		const crew = await engine.listMembers(PROJECT);
		// A new member comes without an id, and the fake names it as the daemon does.
		await engine.saveMembers(PROJECT, [...crew, { ...crew[2], id: "", name: "Docs writer" }]);
		expect((await engine.post(id, "Please keep it small", ["qa", "nobody"])).mentions).toEqual(["qa"]);
		expect((await engine.post(id, "@Docs writer add a note", [])).mentions).toEqual(["docs-writer"]);
	});

	it("tells the sidebar who is on the job, who is at work, and when a plan waits", async () => {
		const engine = fake();
		const [waiting] = await engine.status([PROJECT]);
		expect(waiting).toMatchObject({ openJobs: 1, waitingForYou: true, working: 0 });
		expect(waiting.members.map((member) => member.memberId)).toEqual(["captain", "designer", "builder", "qa"]);
		await engine.approvePlan((await onlyJob(engine)).id);
		const [running] = await engine.status([PROJECT]);
		expect(running).toMatchObject({ waitingForYou: false, working: 2 });
	});

	it("runs its clock only while a job is moving", async () => {
		vi.useFakeTimers();
		const engine = createCrewFake({ autoAdvanceMs: 1_000, storage: null, initialScenario: "awaiting" });
		await engine.listJobs(PROJECT);
		expect(vi.getTimerCount()).toBe(0);
		const job = await engine.createJob(PROJECT, "Fix the login timeout on slow networks");
		expect(vi.getTimerCount()).toBe(1);
		await vi.advanceTimersByTimeAsync(3_000);
		expect((await engine.listJobs(PROJECT)).find((item) => item.id === job.id)?.phase).toBe("awaiting_approval");
		expect(vi.getTimerCount()).toBe(0);
		engine.dispose();
	});

	it("starts a job from a sentence with the writers who build and test", async () => {
		const engine = fake("empty");
		const job = await engine.createJob(PROJECT, "Fix the login timeout on slow networks");
		expect(job.branch).toBe("crew/fix-login");
		const room = await engine.getRoom(job.id);
		expect(room[1]?.text).toBe("Reading the request. I'm adding the Builder and QA.");
	});

	it("seats only the members a plan calls, and the Reviewer at the end of one job at a time", async () => {
		const engine = fake();
		const crew = await engine.listMembers(PROJECT);
		await engine.saveMembers(PROJECT, [...crew, { ...crew[2], id: "", name: "Docs writer" }]);
		const first = await onlyJob(engine);
		expect(seat(first, "reviewer")).toMatchObject({ standby: true, doing: "Called at the end" });
		const second = await engine.createJob(PROJECT, "Export notes as CSV. Design: https://www.figma.com/design/EXAMPLE/export");
		// As the boards' Export CSV: the Captain, the Designer for the link, the Builder and QA; no Reviewer, no Docs writer.
		expect(second.seats.map((item) => item.memberId)).toEqual(["captain", "designer", "builder", "qa"]);
	});

	it("cancels an open job where it stands: the pen is freed and nothing more plays", async () => {
		const engine = fake();
		const { id } = await onlyJob(engine);
		await engine.approvePlan(id);
		engine.step(2);
		await engine.post(id, "@Builder one more thing", ["builder"]);
		engine.cancelJob(id);
		const cancelled = await onlyJob(engine);
		expect(cancelled.phase).toBe("cancelled");
		expect(cancelled.pen).toBeUndefined();
		engine.step(3);
		expect((await onlyJob(engine)).latestSequence).toBe(cancelled.latestSequence);
		const [status] = await engine.status([PROJECT]);
		expect(status.openJobs).toBe(0);
	});

	it("matches schema.ts contract for profile, context, memory, and copy", async () => {
		const engine = fake("empty");
		const savedProfile: components["schemas"]["ControllersCrewProfileResponse"] = await engine.profile!.saveProfile(PROJECT, {
			instructions: "Answer in British English.",
			context: [
				{ kind: "file", title: "Architecture", target: "docs/architecture.md", note: "start here" },
				{ kind: "link", title: "Designs", target: "https://figma.com/design/1/editor" },
			],
		});
		expect(savedProfile.instructions).toBe("Answer in British English.");
		expect(savedProfile.context).toHaveLength(2);
		expect(savedProfile.context[1].linkKind).toBe("figma");

		const created: components["schemas"]["ControllersCrewMemoryNoteView"] = await engine.memory!.createMemory(PROJECT, {
			text: "Run checkout tests with --runInBand",
			pinned: true,
		});
		expect(created.code).toMatch(/^M-\d+$/);
		expect(created.pinned).toBe(true);
		expect(created.source).toBe("user");

		const updated = await engine.memory!.updateMemory(PROJECT, created.id, { archived: true });
		expect(updated.archived).toBe(true);
		const active = await engine.memory!.listMemory(PROJECT, false);
		expect(active.some((n) => n.id === created.id)).toBe(false);
		const all = await engine.memory!.listMemory(PROJECT, true);
		expect(all.some((n) => n.id === created.id)).toBe(true);

		const copied: components["schemas"]["ControllersCopyCrewResponse"] = await engine.profile!.copyCrew("other", {
			fromProjectId: PROJECT,
			parts: ["members", "rules", "context"],
		});
		expect(copied.profile.instructions).toBe("Answer in British English.");
		expect(copied.profile.context).toHaveLength(2);
		// Memory never copies.
		const otherNotes = await engine.memory!.listMemory("other", true);
		expect(otherNotes.some((n) => n.id === created.id)).toBe(false);
	});

	it("assigns seat sessionIds and supports callMember and handoff", async () => {
		const engine = fake("running");
		const [job] = await engine.listJobs(PROJECT);
		expect(job.seats.find((s) => s.memberId === "builder")?.sessionId).toBe(`${PROJECT}-seat-builder`);

		const afterHandoff = await engine.handoff!(job.id, "qa", "Ready for tests");
		expect(afterHandoff.pen).toBe("qa");

		const afterCall = await engine.callMember!(job.id, "reviewer", "Check the diff");
		const reviewerSeat = afterCall.seats.find((s) => s.memberId === "reviewer");
		expect(reviewerSeat?.standby).toBe(false);
		expect(reviewerSeat?.state).toBe("working");
	});

	it("names new jobs after a step, keeps user renames, archives closed jobs only, seats mentions active, and matches schema.ts", async () => {
		const engine = fake("empty");
		const created = await engine.createJob(PROJECT, "hey captain, dark mode for the editor @Reviewer", ["qa", "unknown"]);
		expect(created.titleSource).toBe("pending");
		expect(created.archivedAt).toBeUndefined();
		expect(seat(created, "qa")?.standby).toBeFalsy();
		expect(seat(created, "reviewer")?.standby).toBeFalsy();
		const room = await engine.getRoom(created.id);
		expect(room[0]?.mentions).toEqual(["qa", "reviewer"]);

		// Schema.ts contract check on the job shape.
		const contractView: components["schemas"]["ControllersCrewJobView"] = {
			...created,
			titleSource: created.titleSource ?? "input",
			seats: created.seats.map((s) => ({ ...s, state: s.state })),
		};
		expect(contractView.titleSource).toBe("pending");

		// Archive refused while open.
		await expect(engine.archiveJob!(created.id, true)).rejects.toMatchObject({ code: "CREW_JOB_OPEN" });

		// Step 1 arrives with short generated name (branch stays).
		const origBranch = created.branch;
		engine.step(1);
		const named = (await engine.listJobs(PROJECT))[0];
		expect(named.titleSource).toBe("named");
		expect(named.branch).toBe(origBranch);

		// User rename overrides and is never overwritten by a later naming step.
		const second = await engine.createJob(PROJECT, "Fix safari flicker");
		await engine.renameJob!(second.id, "  Safari flash fix  ");
		engine.step(2);
		const secondAfter = (await engine.listJobs(PROJECT)).find((j) => j.id === second.id)!;
		expect(secondAfter.title).toBe("Safari flash fix");
		expect(secondAfter.titleSource).toBe("user");

		// Archive and unarchive succeed once closed.
		engine.cancelJob(created.id);
		const archived = await engine.archiveJob!(created.id, true);
		expect(archived.archivedAt).toBeTruthy();
		const unarchived = await engine.archiveJob!(created.id, false);
		expect(unarchived.archivedAt).toBeUndefined();

		// Session seat lookup works in the sample engine.
		const qaSessionId = seat(created, "qa")?.sessionId;
		expect(qaSessionId).toBeTruthy();
		await expect(engine.getSessionSeat!(qaSessionId!)).resolves.toEqual({
			projectId: PROJECT,
			jobId: created.id,
			memberId: "qa",
		});
		await expect(engine.getSessionSeat!("no-such-session")).resolves.toBeNull();
	});
});
