import { describe, expect, it } from "vitest";
import daemonFormat from "../../../../../backend/internal/service/crew/testdata/relay_format.json";
import { appI18n } from "../../i18n";
import { collapseCancelledCrewRelays, crewRelaysOf, crewRelayText, parseCrewRelays } from "./crew-relay-format";

const STATE = "[Live crew state: Captain=idle, Builder=working (pen)]\n";
const room = (sequence: number, from: string, text: string) =>
	`[Crew room · job j1 · #${sequence} · from ${from}]\n${text}\n\nReply in the room with \`ao crew say\`.`;
const handoff = (sequence: number, from: string, note: string) =>
	`[Crew handoff · job j1 · #${sequence} · from ${from}]\nYou now hold the pen on branch crew/demo.\n${note}\n\nCommit your work on crew/demo and pass the pen with \`ao crew handoff <next>\` when done.`;
const join = (...pieces: string[]) => pieces.join("\n\n---\n\n");

let created = 0;
const group = (key: string, text: string, state = "not_run") => ({
	key,
	items: [{ kind: "message", id: `m-${key}`, role: "user", text, createdAt: `2026-12-22T09:0${(created += 1) % 10}:00Z` }],
	outcome: { state } as { state: string } | undefined,
});

describe("crew relay format", () => {
	it("reads a room message and a handoff without their transport lines", () => {
		expect(parseCrewRelays(STATE + room(7, "Captain", "Please run the full suite."))).toEqual([
			{ kind: "room", sequence: 7, senderName: "Captain", body: "Please run the full suite.", liveState: "Captain=idle, Builder=working (pen)" },
		]);
		expect(parseCrewRelays(handoff(8, "Designer", "Wire up the modal."))).toEqual([
			{ kind: "handoff", sequence: 8, senderName: "Designer", body: "Wire up the modal." },
		]);
	});

	it("reads every message joined into one turn, plain ones included", () => {
		const text = join(
			"Use the new token",
			room(3, "QA", "Tests fail.\n\n---\n\nSee the log."),
			"And keep the border",
			STATE + room(4, "User", "Ship it"),
			handoff(5, "Designer", "Your turn."),
		);
		expect(parseCrewRelays(text)).toEqual([
			{ kind: "text", body: "Use the new token" },
			{ kind: "room", sequence: 3, senderName: "QA", body: "Tests fail.\n\n---\n\nSee the log." },
			{ kind: "text", body: "And keep the border" },
			{ kind: "room", sequence: 4, senderName: "User", body: "Ship it", liveState: "Captain=idle, Builder=working (pen)" },
			{ kind: "handoff", sequence: 5, senderName: "Designer", body: "Your turn." },
		]);
	});

	it("does not take a rule after words like the daemon's own for the end of a message", () => {
		for (const body of ["Ping me when done.\n\n---\n\nDetails", "Open the log to read it.\n\n---\n\nThen fix it", "Tell them to read them.\n\n---\n\nBye"]) {
			expect(parseCrewRelays(room(7, "QA", body))).toEqual([{ kind: "room", sequence: 7, senderName: "QA", body }]);
			expect(parseCrewRelays(join(handoff(8, "QA", body), "Mine"))).toEqual([{ kind: "handoff", sequence: 8, senderName: "QA", body }, { kind: "text", body: "Mine" }]);
		}
	});

	it("reads a sender whose name holds a bracket", () => {
		expect(parseCrewRelays(room(7, "QA [web]", "[x] Done"))).toEqual([{ kind: "room", sequence: 7, senderName: "QA [web]", body: "[x] Done" }]);
	});

	it("words a notice and an empty handoff for a one-line row, never their transport text", () => {
		const t = appI18n.t.bind(appI18n);
		const line = (text: string) => crewRelayText({ kind: "message", text }, t);
		expect(line("3 new room messages (#7–#9). Run `ao crew room --after 6` to read them.")).toBe("3 new crew messages");
		expect(line(handoff(8, "Designer", ""))).toBe("Handover from Designer");
		expect(line(join(room(7, "QA", "Stop"), "Mine"))).toBe("Stop\nMine");
		expect(line("My own words")).toBeUndefined();
	});

	it("leaves what a person sent alone, and reads the opening prompt of a called-in member", () => {
		const text = room(7, "Captain", "Go");
		const pasted = { kind: "message", origin: "human", clientMessageId: "c1", text };
		expect(crewRelaysOf(pasted)).toBeNull();
		expect(crewRelaysOf(pasted, true)).toBeNull();
		expect(crewRelaysOf({ kind: "activity", detail: { origin: "human", text } }, true)).toBeNull();
		const opening = { kind: "message", origin: "human", text };
		expect(crewRelaysOf(opening)).toBeNull();
		expect(crewRelaysOf(opening, true)).toMatchObject([{ body: "Go" }]);
		expect(crewRelaysOf({ kind: "message", origin: "automation", text })).toMatchObject([{ body: "Go" }]);
	});

	it("reads a notice of new room messages", () => {
		expect(parseCrewRelays("1 new room message (#7). Run `ao crew room --after 6` to read it.")).toEqual([
			{ kind: "notice", count: 1, first: 7, last: 7 },
		]);
		expect(parseCrewRelays("3 new room messages (#7–#9). Run `ao crew room --after 6` to read them.")).toEqual([
			{ kind: "notice", count: 3, first: 7, last: 9 },
		]);
	});

	it("reads what the daemon writes, by the file its own tests check", () => {
		const room = { kind: "room", sequence: 7, senderName: "QA", body: "Tests fail.\n\n---\n\nSee the log." };
		const handoff = { kind: "handoff", sequence: 8, senderName: "Designer", body: "Wire up the modal." };
		expect(Object.fromEntries(Object.entries(daemonFormat).map(([name, text]) => [name, parseCrewRelays(text)]))).toEqual({
			room: [room],
			handoff: [handoff],
			withLiveState: [{ kind: "room", sequence: 9, senderName: "User", body: "Ship it", liveState: "Captain=idle, Builder=working (pen)" }],
			noticeOfOne: [{ kind: "notice", count: 1, first: 7, last: 7 }],
			noticeOfMany: [{ kind: "notice", count: 3, first: 7, last: 9 }],
			joined: [room, { kind: "text", body: "And keep the border" }, handoff],
		});
	});

	it("leaves an ordinary message alone", () => {
		expect(parseCrewRelays("Normal user message")).toBeNull();
		expect(parseCrewRelays("Before\n\n---\n\nAfter")).toBeNull();
		expect(parseCrewRelays("Why did it say 1 new room message (#7)?")).toBeNull();
	});

	it("reads a relay behind a sender prefix, and one steered into a turn", () => {
		const message = { kind: "message", text: `[from sess-1 "Captain"] ${room(7, "Captain", "Go")}` };
		const steer = { kind: "activity", activityKind: "steer", summary: "", detail: { text: room(8, "QA", "Stop") } };
		expect(crewRelaysOf(message)).toMatchObject([{ sequence: 7, body: "Go" }]);
		expect(crewRelaysOf(steer)).toMatchObject([{ sequence: 8, body: "Stop" }]);
		expect(crewRelaysOf(message)).toBe(crewRelaysOf(message));
	});

	it("collapses a run of cancelled relays, keeping their items and one key as the run grows", () => {
		const cancelled = [
			group("g1", room(1, "Captain", "One")),
			group("g2", join(room(2, "Captain", "Two"), "1 new room message (#3). Run `ao crew room --after 2` to read it."), "interrupted"),
		];
		const later = group("g3", room(4, "Captain", "Four"));
		const real = group("g4", "Real prompt", "completed");

		const two = collapseCancelledCrewRelays([...cancelled, real]);
		expect(two.map((entry) => entry.key)).toEqual(["cancelled-crew-relays:g1", "g4"]);
		expect(two[0]).toMatchObject({ cancelledCrewRelays: true, outcome: undefined });
		expect(two[0]!.items.map((item) => item.id)).toEqual(["m-g1", "m-g2"]);

		const three = collapseCancelledCrewRelays([...cancelled, later, real]);
		expect(three[0]!.key).toBe(two[0]!.key);
		expect(three[0]!.items).toHaveLength(3);
	});

	it("keeps a run's key when older history joins it, and gives a second run another", () => {
		const keys = new Map<string, string>();
		const relay = (key: string) => group(key, room(1, "Captain", key));
		const run = [relay("g2"), relay("g3")];
		const key = collapseCancelledCrewRelays(run, keys)[0]!.key;
		expect(collapseCancelledCrewRelays([relay("g1"), ...run], keys)[0]).toMatchObject({ key });
		const split = collapseCancelledCrewRelays([relay("g1"), run[0]!, group("mid", "Real prompt", "completed"), run[1]!, relay("g4")], keys);
		expect(split.map((entry) => entry.key)).toEqual([key, "mid", "cancelled-crew-relays:g3"]);
	});

	it("never collapses a turn that also held something the user wrote", () => {
		const groups = [
			group("g1", room(1, "Captain", "One")),
			group("g2", join("My own note", room(2, "Captain", "Two"))),
			group("g3", room(3, "Captain", "Three")),
		];
		expect(collapseCancelledCrewRelays(groups)).toEqual(groups);
	});
});
