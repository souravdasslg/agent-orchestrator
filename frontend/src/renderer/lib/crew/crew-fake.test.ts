import { describe, expect, it } from "vitest";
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
	it("seeds the five default members, with writers and readers", async () => {
		const members = await fake().listMembers(PROJECT);
		expect(members.map((member) => `${member.name}:${member.access}`)).toEqual([
			"Captain:reads",
			"Designer:writes",
			"Builder:writes",
			"QA:writes",
			"Reviewer:reads",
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
		expect(approved.seats.filter((item) => item.standby).map((item) => item.memberId)).toEqual([]);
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

	it("starts a job from a sentence with the writers who build and test", async () => {
		const engine = fake("empty");
		const job = await engine.createJob(PROJECT, "Fix the login timeout on slow networks");
		expect(job.branch).toBe("crew/fix-login");
		const room = await engine.getRoom(job.id);
		expect(room[1]?.text).toBe("Reading the request. I'm adding the Builder and QA.");
	});
});
