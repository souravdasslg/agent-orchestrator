// Fork addition (Team). A made-up team program: what it answers, and a stream
// the test speaks through.
import { act } from "@testing-library/react";
import { vi } from "vitest";
import type { TeamActivity } from "../lib/team/team-events";
import { useTeamLink } from "../lib/team/team-link";

export const TEAM_ADDRESS = "http://127.0.0.1:47800";
export const TEAM_PROGRAM = { team: 1, name: "Night shift", events: "/team/events", settings: "/ui/settings", projectSettings: "/ui/project/{projectId}" };

export class FakeStream extends EventTarget {
	static readonly CLOSED = 2;
	static open: FakeStream[] = [];
	static get current(): FakeStream {
		return FakeStream.open[FakeStream.open.length - 1];
	}
	readyState = 1;
	constructor(readonly url: string) {
		super();
		FakeStream.open.push(this);
	}
	close() {
		this.readyState = FakeStream.CLOSED;
	}
	say(type: string, data?: unknown) {
		act(() => void this.dispatchEvent(data === undefined ? new Event(type) : new MessageEvent(type, { data: JSON.stringify(data) })));
	}
	/** Tells everything it remembers, as a program does for each new reader. */
	begin(steps: readonly TeamActivity[] = [], hello: Record<string, unknown> = {}) {
		this.say("open");
		this.say("team", { team: 1, name: "Night shift", you: "Me", sharing: false, listening: "on", since: "2026-12-30T09:12:00.000Z", ...hello });
		for (const step of steps) this.tell(step);
		this.say("ready", {});
	}
	tell(step: TeamActivity) {
		this.say("activity", { v: 1, ...step, at: new Date(step.at).toISOString() });
	}
	breakDown() {
		this.say("error");
	}
}

/** The program's answer, or an error when nothing is running there. */
export function stubTeamProgram(answer: () => unknown = () => TEAM_PROGRAM) {
	FakeStream.open = [];
	vi.stubGlobal("EventSource", FakeStream);
	const fetchMock = vi.fn(async (_url: string) => Response.json(answer()));
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

export const nothingRunning = () => {
	throw new TypeError("Failed to fetch");
};

export function connectTeam() {
	useTeamLink.getState().keep(TEAM_ADDRESS, { name: "Night shift", events: `${TEAM_ADDRESS}/team/events`, projectSettings: `${TEAM_ADDRESS}/ui/project/{projectId}` });
}

export const disconnectTeam = () => useTeamLink.getState().disconnect();
