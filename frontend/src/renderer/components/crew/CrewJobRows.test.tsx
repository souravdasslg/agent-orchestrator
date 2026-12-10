// Fork addition (Crew): tests for sidebar CrewJobRow / CrewJobRows.
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CREW } from "../../lib/crew/crew-fixtures";
import { CREW_JOB_EXPAND_KEY } from "../../lib/shell/crew-sidebar";
import type { CrewJob } from "../../types/crew";
import type { WorkspaceSession } from "../../types/workspace";
import { CrewJobRow, CrewJobRows } from "./CrewJobRows";

const navigate = vi.fn();
let routePathname = "/";
let routeSearch: Record<string, string> = {};

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => navigate,
	useRouterState: ({ select }: { select: (state: { location: { pathname: string; search: Record<string, string>; searchStr: string } }) => unknown }) =>
		select({
			location: {
				pathname: routePathname,
				search: routeSearch,
				searchStr: routeSearch.job ? `?job=${routeSearch.job}` : "",
			},
		}),
}));

function makeJob(overrides: Partial<CrewJob> & { id: string }): CrewJob {
	return {
		projectId: "ao-demo",
		title: "Editor dark mode",
		titleSource: "named",
		input: { text: "Editor dark mode", links: [] },
		phase: "running",
		pen: "builder",
		seats: [
			{ memberId: "captain", sessionId: "s-cap", state: "idle" },
			{ memberId: "designer", sessionId: "s-des", state: "done" },
			{ memberId: "builder", sessionId: "s-bld", state: "idle" },
			{ memberId: "qa", sessionId: "s-qa", state: "idle", waiting: { kind: "pen", afterMemberId: "builder" } },
			{ memberId: "reviewer", state: "idle", standby: true, waiting: { kind: "standby" } },
		],
		tasks: [],
		branch: "crew/dark-mode",
		latestSequence: 5,
		createdAt: "2026-12-10T08:00:00Z",
		updatedAt: "2026-12-10T08:05:00Z",
		...overrides,
	};
}

function makeLiveSession(id: string, overrides: Partial<WorkspaceSession> = {}): WorkspaceSession {
	return {
		id,
		projectId: "ao-demo",
		title: id,
		status: "idle",
		branch: "crew/dark-mode",
		createdAt: "2026-12-10T08:00:00Z",
		updatedAt: "2026-12-10T08:05:00Z",
		prs: [],
		...overrides,
	} as WorkspaceSession;
}

describe("CrewJobRow and CrewJobRows", () => {
	beforeEach(() => {
		navigate.mockClear();
		routePathname = "/";
		routeSearch = {};
		window.localStorage.removeItem(CREW_JOB_EXPAND_KEY);
	});

	it("opens running jobs by default, closes done jobs by default, and remembers toggled choice", () => {
		const openJob = makeJob({ id: "job-open", phase: "running", title: "Editor dark mode" });
		const doneJob = makeJob({ id: "job-done", phase: "done", title: "Add a 404 page" });
		const { rerender } = render(
			<CrewJobRows jobs={[openJob, doneJob]} members={DEFAULT_CREW} sessionsById={new Map()} />,
		);

		expect(document.querySelector('[data-crew-job-members="job-open"]')).not.toBeNull();
		expect(document.querySelector('[data-crew-job-members="job-done"]')).toBeNull();

		// Clicking chevron collapses without navigating.
		fireEvent.click(document.querySelector('[data-crew-job-chevron="job-open"]')!);
		expect(navigate).not.toHaveBeenCalled();
		expect(document.querySelector('[data-crew-job-members="job-open"]')).toBeNull();
		expect(JSON.parse(window.localStorage.getItem(CREW_JOB_EXPAND_KEY) ?? "{}")).toMatchObject({ "job-open": false });

		// Expanding done job persists across rerender.
		fireEvent.click(document.querySelector('[data-crew-job-chevron="job-done"]')!);
		rerender(<CrewJobRows jobs={[openJob, doneJob]} members={DEFAULT_CREW} sessionsById={new Map()} />);
		expect(document.querySelector('[data-crew-job-members="job-done"]')).not.toBeNull();
	});

	it("derives member spinner and waiting glyph from live session, shows pen+spinner, Next, done tick, and standby Called last", () => {
		const job = makeJob({ id: "job-1" });
		// Builder's seat says idle, but live WorkspaceSession is active -> must show editing (pen + spinner)!
		const sessions = new Map<string, WorkspaceSession>([
			["s-bld", makeLiveSession("s-bld", { activity: { state: "active" } as WorkspaceSession["activity"] })],
			["s-cap", makeLiveSession("s-cap", { status: "needs_input", displayStatus: "Needs input" })],
		]);
		const onOpenSession = vi.fn();
		render(<CrewJobRow job={job} members={DEFAULT_CREW} sessionsById={sessions} onOpenSession={onOpenSession} />);

		const bldRow = document.querySelector('[data-crew-member-row="job-1:builder"]')!;
		expect(bldRow.getAttribute("data-crew-member-state")).toBe("editing");
		expect(bldRow.querySelector("[data-crew-pen-icon]")).not.toBeNull();
		expect(bldRow.querySelector("[data-crew-spinner]")).not.toBeNull();

		const capRow = document.querySelector('[data-crew-member-row="job-1:captain"]')!;
		expect(capRow.getAttribute("data-crew-member-state")).toBe("input");
		expect(capRow.textContent).toContain("?");

		const desRow = document.querySelector('[data-crew-member-row="job-1:designer"]')!;
		expect(desRow.getAttribute("data-crew-member-state")).toBe("done");
		expect(desRow.querySelector("[data-crew-done-icon]")).not.toBeNull();

		const qaRow = document.querySelector('[data-crew-member-row="job-1:qa"]')!;
		expect(qaRow.getAttribute("data-crew-member-state")).toBe("next");
		expect(qaRow.textContent).toContain("Next");

		const revRow = document.querySelector('[data-crew-member-row="job-1:reviewer"]')!;
		expect(revRow.getAttribute("data-crew-member-state")).toBe("standby");
		expect(revRow.textContent).toContain("Called last");

		// Clicking Builder opens its session; clicking standby Reviewer opens the room.
		fireEvent.click(bldRow.querySelector("button")!);
		expect(onOpenSession).toHaveBeenCalledWith("s-bld");
		fireEvent.click(revRow.querySelector("button")!);
		expect(navigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/crew",
			params: { projectId: "ao-demo" },
			search: { job: "job-1" },
		});
	});

	it("shows shimmer bar while naming is pending and active fill on open room or member session", () => {
		routePathname = "/projects/ao-demo/crew";
		routeSearch = { job: "job-naming" };
		const namingJob = makeJob({
			id: "job-naming",
			title: "hey captain, login flickers",
			titleSource: "pending",
		});
		const { rerender } = render(<CrewJobRow job={namingJob} members={DEFAULT_CREW} sessionsById={new Map()} />);
		expect(document.querySelector("[data-crew-naming-shimmer]")).not.toBeNull();
		expect(document.querySelector('[data-crew-job-row="job-naming"]')?.getAttribute("data-active")).toBe("true");

		routePathname = "/projects/ao-demo/sessions/s-bld";
		routeSearch = {};
		rerender(<CrewJobRow job={namingJob} members={DEFAULT_CREW} sessionsById={new Map()} activeSessionId="s-bld" />);
		expect(document.querySelector('[data-crew-job-row="job-naming"]')?.getAttribute("data-active")).toBeNull();
		expect(document.querySelector('[data-crew-member-row="job-naming:builder"]')?.getAttribute("data-active")).toBe("true");

		// Clicking job title opens room with ?job=
		fireEvent.click(screen.getByText("hey captain, login flickers"));
		expect(navigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/crew",
			params: { projectId: "ao-demo" },
			search: { job: "job-naming" },
		});
	});
});
