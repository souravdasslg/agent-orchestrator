// Fork addition (Crew): tests for sidebar CrewJobRow / CrewJobRows.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CrewClientContext } from "../../lib/crew/crew-client";
import { createCrewFake } from "../../lib/crew/crew-fake";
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

function renderWithQuery(ui: React.ReactElement) {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "empty" });
	const wrap = (node: React.ReactElement) => (
		<QueryClientProvider client={qc}>
			<CrewClientContext.Provider value={fake}>{node}</CrewClientContext.Provider>
		</QueryClientProvider>
	);
	const res = render(wrap(ui));
	return { ...res, rerender: (next: React.ReactElement) => res.rerender(wrap(next)) };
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
		const { rerender } = renderWithQuery(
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
		renderWithQuery(<CrewJobRow job={job} members={DEFAULT_CREW} sessionsById={sessions} />);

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

		// Clicking any member row (with a live session or standby) always opens the crew session with that member selected.
		fireEvent.click(bldRow.querySelector("button")!);
		expect(navigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/crew",
			params: { projectId: "ao-demo" },
			search: { job: "job-1", member: "builder" },
		});
		fireEvent.click(revRow.querySelector("button")!);
		expect(navigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/crew",
			params: { projectId: "ao-demo" },
			search: { job: "job-1", member: "reviewer" },
		});
	});

	it("shows members of a paused job as paused, except one whose live session is still active", () => {
		const job = makeJob({
			id: "job-paused",
			pausedAt: "2026-12-10T08:06:00Z",
			seats: [
				{ memberId: "captain", sessionId: "s-cap", state: "working" },
				{ memberId: "builder", sessionId: "s-bld", state: "working" },
			],
		});
		const stopped = new Map<string, WorkspaceSession>([
			["s-cap", makeLiveSession("s-cap", { activity: { state: "active" } as WorkspaceSession["activity"] })],
			["s-bld", makeLiveSession("s-bld", { activity: { state: "idle" } as WorkspaceSession["activity"] })],
		]);
		renderWithQuery(<CrewJobRow job={job} members={DEFAULT_CREW} sessionsById={stopped} />);

		const builder = document.querySelector('[data-crew-member-row="job-paused:builder"]')!;
		expect(builder.getAttribute("data-crew-member-state")).toBe("paused");
		expect(builder.querySelector("[data-crew-spinner], [data-crew-pen-icon]")).toBeNull();
		const captain = document.querySelector('[data-crew-member-row="job-paused:captain"]')!;
		expect(captain.getAttribute("data-crew-member-state")).toBe("working");
	});

	it("shows nobody as working, asking or next once the job is closed", () => {
		const active = { activity: { state: "active" } as WorkspaceSession["activity"] };
		const sessions = new Map([
			["s-bld", makeLiveSession("s-bld", active)],
			["s-cap", makeLiveSession("s-cap", { status: "needs_input", displayStatus: "Needs input" })],
		]);
		renderWithQuery(<CrewJobRow job={makeJob({ id: "job-closed", phase: "cancelled" })} members={DEFAULT_CREW} sessionsById={sessions} />);
		if (!document.querySelector('[data-crew-job-members="job-closed"]')) fireEvent.click(document.querySelector('[data-crew-job-chevron="job-closed"]')!);
		const stateOf = (memberId: string) => document.querySelector(`[data-crew-member-row="job-closed:${memberId}"]`)?.getAttribute("data-crew-member-state");
		expect(["builder", "captain", "qa"].map(stateOf)).toEqual(["idle", "idle", "idle"]);
		expect(document.querySelector("[data-crew-spinner]")).toBeNull();
	});

	it("does not show the pen holder as editing once its live session stopped", () => {
		const job = makeJob({ id: "job-stale", pen: "builder", seats: [{ memberId: "builder", sessionId: "s-bld", state: "working" }] });
		const idle = new Map([["s-bld", makeLiveSession("s-bld", { activity: { state: "idle" } as WorkspaceSession["activity"] })]]);
		renderWithQuery(<CrewJobRow job={job} members={DEFAULT_CREW} sessionsById={idle} />);
		expect(document.querySelector('[data-crew-member-row="job-stale:builder"]')?.getAttribute("data-crew-member-state")).toBe("idle");
	});

	it("shows shimmer bar while naming is pending and active fill on open room or selected member row", () => {
		routePathname = "/projects/ao-demo/crew";
		routeSearch = { job: "job-naming" };
		const namingJob = makeJob({
			id: "job-naming",
			title: "hey captain, login flickers",
			titleSource: "pending",
		});
		const { rerender } = renderWithQuery(<CrewJobRow job={namingJob} members={DEFAULT_CREW} sessionsById={new Map()} />);
		expect(document.querySelector("[data-crew-naming-shimmer]")).not.toBeNull();
		expect(document.querySelector('[data-crew-job-row="job-naming"]')?.getAttribute("data-active")).toBe("true");

		routePathname = "/projects/ao-demo/crew";
		routeSearch = { job: "job-naming", member: "builder" };
		rerender(<CrewJobRow job={namingJob} members={DEFAULT_CREW} sessionsById={new Map()} />);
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

	it("opens the job menu with inline rename (Enter saves, Esc cancels) and shows Archive only on done/cancelled jobs", async () => {
		const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "empty" });
		const renameSpy = vi.spyOn(fake, "renameJob").mockResolvedValue(makeJob({ id: "job-done", phase: "done", title: "Renamed 404" }));
		const archiveSpy = vi.spyOn(fake, "archiveJob").mockResolvedValue(makeJob({ id: "job-done", phase: "done", archivedAt: "2026-12-10T09:00:00Z" }));
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const openJob = makeJob({ id: "job-open", phase: "running", title: "Editor dark mode" });
		const doneJob = makeJob({ id: "job-done", phase: "done", title: "Add a 404 page" });

		render(
			<QueryClientProvider client={qc}>
				<CrewClientContext.Provider value={fake}>
					<CrewJobRows jobs={[openJob, doneJob]} members={DEFAULT_CREW} sessionsById={new Map()} />
				</CrewClientContext.Provider>
			</QueryClientProvider>,
		);

		// Open job's ⋮ menu has Rename but NO Archive.
		const openMenuBtn = document.querySelector('[data-crew-job-menu-trigger="job-open"]') as HTMLElement;
		expect(openMenuBtn).not.toBeNull();
		fireEvent.pointerDown(openMenuBtn, { button: 0, ctrlKey: false });
		fireEvent.click(openMenuBtn);
		await waitFor(() => expect(screen.getByRole("menuitem", { name: "Rename" })).toBeDefined());
		expect(screen.queryByRole("menuitem", { name: "Archive" })).toBeNull();

		// Clicking Rename enters inline edit; Esc cancels without calling renameJob.
		fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
		const input = screen.getByRole("textbox") as HTMLInputElement;
		expect(input.value).toBe("Editor dark mode");
		fireEvent.change(input, { target: { value: "Changed" } });
		fireEvent.keyDown(input, { key: "Escape" });
		expect(renameSpy).not.toHaveBeenCalled();
		expect(screen.queryByRole("textbox")).toBeNull();

		// Done job's ⋮ menu has both Rename and Archive.
		const doneMenuBtn = document.querySelector('[data-crew-job-menu-trigger="job-done"]') as HTMLElement;
		fireEvent.pointerDown(doneMenuBtn, { button: 0, ctrlKey: false });
		fireEvent.click(doneMenuBtn);
		await waitFor(() => expect(screen.getByRole("menuitem", { name: "Archive" })).toBeDefined());
		fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
		const doneInput = screen.getByRole("textbox") as HTMLInputElement;
		fireEvent.change(doneInput, { target: { value: "Renamed 404" } });
		fireEvent.keyDown(doneInput, { key: "Enter" });
		await waitFor(() => expect(renameSpy).toHaveBeenCalledWith("job-done", "Renamed 404"));

		// Open menu again (re-query trigger after rename exited) and Archive.
		const doneMenuBtnAfter = document.querySelector('[data-crew-job-menu-trigger="job-done"]') as HTMLElement;
		fireEvent.pointerDown(doneMenuBtnAfter, { button: 0, ctrlKey: false });
		fireEvent.click(doneMenuBtnAfter);
		await waitFor(() => expect(screen.getByRole("menuitem", { name: "Archive" })).toBeDefined());
		fireEvent.click(screen.getByRole("menuitem", { name: "Archive" }));
		await waitFor(() => expect(archiveSpy).toHaveBeenCalledWith("job-done", true));
	});

	it("shows no fake working spinner when all seats are idle, renders idle pen + age, and shows paused glyph when paused", () => {
		const idleRunningJob = makeJob({
			id: "job-idle",
			phase: "running",
			pen: "builder",
			seats: [
				{ memberId: "captain", sessionId: "s-cap", state: "idle", lastActivityAt: "2026-12-10T09:30:00Z" },
				{ memberId: "builder", sessionId: "s-bld", state: "idle", lastActivityAt: "2026-12-10T09:00:00Z" },
			],
		});
		const pausedJob = makeJob({
			id: "job-paused",
			phase: "running",
			pausedAt: "2026-12-10T09:55:00Z",
			seats: [{ memberId: "captain", sessionId: "s-cap", state: "idle" }],
		});
		renderWithQuery(<CrewJobRows jobs={[idleRunningJob, pausedJob]} members={DEFAULT_CREW} sessionsById={new Map()} />);

		const idleEnd = document.querySelector('[data-crew-job-end="job-idle"]')!;
		expect(idleEnd.querySelector('[data-crew-job-glyph="working"]')).toBeNull();
		expect(idleEnd.querySelector("[data-crew-job-age]")).not.toBeNull();

		const bldRow = document.querySelector('[data-crew-member-row="job-idle:builder"]')!;
		expect(bldRow.querySelector("[data-crew-pen-idle]")).not.toBeNull();
		expect(bldRow.querySelector("[data-crew-member-age]")).not.toBeNull();

		const pausedEnd = document.querySelector('[data-crew-job-end="job-paused"]')!;
		expect(pausedEnd.querySelector('[data-crew-job-glyph="paused"]')).not.toBeNull();
		expect(pausedEnd.querySelector('[data-crew-job-glyph="working"]')).toBeNull();
	});
});
