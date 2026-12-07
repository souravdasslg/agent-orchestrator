import { describe, expect, it } from "vitest";
import { createCrewFake } from "../../lib/crew/crew-fake";
import type { ConversationMessage } from "../../types/conversation";
import type { CrewMember, CrewRoomMessage } from "../../types/crew";
import { crewRoomSnapshot } from "./crew-room-snapshot";

const PROJECT = "notes";

async function sample(scenario: "awaiting" | "running") {
	const engine = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: scenario, now: () => new Date("2026-12-08T10:00:00Z") });
	const [job] = await engine.listJobs(PROJECT);
	const room = await engine.getRoom(job.id);
	const members = await engine.listMembers(PROJECT);
	return { job, room, members };
}

function messages(items: ReturnType<typeof crewRoomSnapshot>["items"]): ConversationMessage[] {
	return items.filter((item): item is ConversationMessage => item.kind === "message");
}

describe("a crew room as the chat's conversation", () => {
	it("draws the user's posts as the user's and members' posts as answers named for the member", async () => {
		const { job, room, members } = await sample("awaiting");
		const items = messages(crewRoomSnapshot(job, room, members).items);
		expect(items[0]).toMatchObject({ role: "user", origin: "human" });
		expect(items.slice(1).map((item) => [item.role, item.senderDisplayName])).toEqual([
			["assistant", "Captain"],
			["assistant", "Captain"],
		]);
	});

	it("writes the plan's steps as a numbered list", async () => {
		const { job, room, members } = await sample("awaiting");
		const plan = messages(crewRoomSnapshot(job, room, members).items).at(-1);
		expect(plan?.text).toBe([
			"Here's the plan:",
			"",
			"1. Designer reads the Figma frame and posts the dark palette.",
			"2. Builder adds a Dark theme setting and the editor colours.",
			"3. QA checks contrast and both themes.",
			"4. Reviewer reads the branch before the PR.",
		].join("\n"));
	});

	it("leaves the approval out of the timeline: it is drawn under the plan instead", async () => {
		const { job, room, members } = await sample("running");
		expect(room.some((message) => message.kind === "approval")).toBe(true);
		const ids = crewRoomSnapshot(job, room, members).items.map((item) => item.id);
		expect(ids).toEqual(room.filter((message) => message.kind !== "approval").map((message) => message.id));
	});

	it("bolds a member's @name without breaking a longer name that starts the same", async () => {
		const { job, members } = await sample("awaiting");
		const build: CrewMember = { ...members[2], id: "build", name: "Build" };
		const post: CrewRoomMessage = {
			id: "m1", jobId: job.id, sequence: 99, author: { kind: "member", memberId: "qa" }, kind: "post",
			text: "@Builder and @Build, see @Buildings", mentions: [], createdAt: "2026-12-08T10:00:00Z",
		};
		const [item] = messages(crewRoomSnapshot(job, [post], [...members, build]).items);
		expect(item.text).toBe("**@Builder** and **@Build**, see @Buildings");
	});
});
