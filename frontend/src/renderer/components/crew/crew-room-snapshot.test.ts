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
		const items = messages(crewRoomSnapshot(job.id, job.title, room, members).items);
		expect(items[0]).toMatchObject({ role: "user", origin: "human" });
		expect(items.slice(1).map((item) => [item.role, item.senderDisplayName])).toEqual([
			["assistant", "Captain"],
			["assistant", "Captain"],
		]);
	});

	it("draws the plan as the Captain wrote it, its steps numbered", async () => {
		const { job, room, members } = await sample("awaiting");
		const plan = messages(crewRoomSnapshot(job.id, job.title, room, members).items).at(-1);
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
		const ids = crewRoomSnapshot(job.id, job.title, room, members).items.map((item) => item.id);
		expect(ids).toEqual(room.filter((message) => message.kind !== "approval").map((message) => message.id));
	});

	it("reads only the room: the newest message gives the conversation's sequence", async () => {
		const { job, room, members } = await sample("running");
		const snapshot = crewRoomSnapshot(job.id, job.title, room, members);
		expect(snapshot.latestSequence).toBe(room.at(-1)?.sequence);
		expect(snapshot.title).toBe("Dark mode for the editor");
	});

	it("bolds the members a message names, without breaking a longer name that starts the same", async () => {
		const { job, members } = await sample("awaiting");
		const build: CrewMember = { ...members[2], id: "build", name: "Build" };
		const post = (mentions: string[]): CrewRoomMessage => ({
			id: "m1", jobId: job.id, sequence: 99, author: { kind: "member", memberId: "qa" }, kind: "post",
			text: "@Builder and @Build, see @Buildings", mentions, createdAt: "2026-12-08T10:00:00Z",
		});
		const text = (mentions: string[]) => messages(crewRoomSnapshot(job.id, job.title, [post(mentions)], [...members, build]).items)[0]?.text;
		expect(text(["builder", "build"])).toBe("**@Builder** and **@Build**, see @Buildings");
		expect(text(["build"])).toBe("@Builder and **@Build**, see @Buildings");
		expect(text([])).toBe("@Builder and @Build, see @Buildings");
	});
});
