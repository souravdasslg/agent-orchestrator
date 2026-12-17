// Fork addition (Crew): unit tests for StudioCommandCard showing only valid actions per state.

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CrewJob, CrewMember } from "../../types/crew";
import { buildMemberCommands, StudioCommandCard } from "./StudioCommandCard";

const LABELS = {
	passPen: "Pass the pen",
	stopTurn: "Stop turn",
	message: "Message",
	openInApp: "Open in app",
	approvePlan: "Approve plan",
	changePlan: "Change plan",
	call: "Call",
};

const builder: CrewMember = {
	id: "builder", role: "member", name: "Builder", look: "orange.drummer",
	description: "Writes code", instructions: "", callWhen: [], access: "writes",
};
const qa: CrewMember = {
	id: "qa", role: "member", name: "QA", look: "teal.listener",
	description: "Tests", instructions: "", callWhen: [], access: "writes",
};
const captain: CrewMember = {
	id: "captain", role: "captain", name: "Captain", look: "violet.conductor",
	description: "Leads", instructions: "", callWhen: [], access: "reads",
};

const runningJob: CrewJob = {
	id: "j1", projectId: "ao-demo", title: "Dark mode", input: { text: "Dark mode", links: [] },
	phase: "running", branch: "crew/dark", pen: "builder", latestSequence: 1,
	seats: [
		{ memberId: "builder", state: "working" },
		{ memberId: "qa", state: "idle" },
		{ memberId: "reviewer", state: "idle", standby: true },
	],
	tasks: [], createdAt: "2026-12-09T10:00:00Z", updatedAt: "2026-12-09T10:00:00Z",
};

describe("StudioCommandCard", () => {
	it("shows Pass the pen, Stop turn, Message, and Open in app for a working pen holder", () => {
		const items = buildMemberCommands(
			{ member: builder, job: runningJob, seat: runningJob.seats[0], nextWriter: qa },
			{ onPassPen: vi.fn(), onStopTurn: vi.fn(), onMessage: vi.fn(), onOpenInApp: vi.fn() },
			LABELS,
		);
		render(<StudioCommandCard items={items} />);
		expect(items.map((i) => i.id)).toEqual(["pass-pen", "stop-turn", "message", "open-in-app"]);
		expect(items[0]?.accent).toBe(true);
		expect(screen.getByRole("button", { name: /Pass the pen/ })).toBeTruthy();
		expect(screen.getByRole("button", { name: /Stop turn/ })).toBeTruthy();
	});

	it("shows Approve plan and Change plan for Captain when plan awaits approval", () => {
		const waitingJob: CrewJob = { ...runningJob, phase: "awaiting_approval", pen: undefined };
		const items = buildMemberCommands(
			{ member: captain, job: waitingJob, seat: { memberId: "captain", state: "waiting" } },
			{ onApprovePlan: vi.fn(), onChangePlan: vi.fn(), onMessage: vi.fn(), onOpenInApp: vi.fn() },
			LABELS,
		);
		expect(items.map((i) => i.id)).toEqual(["approve-plan", "change-plan", "message", "open-in-app"]);
	});

	it("shows Call for a standby member", () => {
		const items = buildMemberCommands(
			{ member: qa, job: runningJob, seat: { memberId: "qa", state: "idle", standby: true } },
			{ onCallMember: vi.fn(), onMessage: vi.fn(), onOpenInApp: vi.fn() },
			LABELS,
		);
		expect(items.map((i) => i.id)).toEqual(["call-member", "message", "open-in-app"]);
	});
});
