// Fork addition (Crew). The Studio's chrome: its bar in the main window and in
// its own window, the footer's room line, composer and Start a job, Escape,
// and the screen readers' list of who is where.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NO_STUDIO_WINDOW, type AoStudioBridge, type StudioWindowState } from "../../../shared/studio-window";
import { CrewClientContext } from "../../lib/crew/crew-client";
import { createCrewFake, type CrewFake, type CrewFakeScenario } from "../../lib/crew/crew-fake";
import { crewMember, floorJob } from "../../test/studio-fixtures";
import { TooltipProvider } from "../ui/tooltip";
import { StudioScreen, type StudioScreenProps } from "./StudioScreen";

// The floor draws with WebGL, which jsdom has not: its own tests cover it.
vi.mock("./floor/StudioFloor", () => ({ default: () => null }));

let mockWorkspaces: Array<{ id: string; name: string; path?: string; sessions?: Array<Record<string, unknown>> }> = [
	{ id: "notes", name: "Notes" },
	{ id: "site", name: "Site" },
];

vi.mock("../../hooks/useWorkspaceQuery", () => ({
	useWorkspaceQuery: () => ({ data: mockWorkspaces }),
}));

const PROJECT = "notes";

function bridgeWith(state: StudioWindowState = NO_STUDIO_WINDOW) {
	const bridge = {
		popOut: vi.fn(async () => undefined),
		dockBack: vi.fn(async () => undefined),
		focus: vi.fn(async () => undefined),
		setKeepOnTop: vi.fn(async () => undefined),
		state: vi.fn(async () => state),
		onChange: vi.fn(() => () => undefined),
		onDockedBack: vi.fn(() => () => undefined),
		openRoom: vi.fn(async () => undefined),
		onShowRoom: vi.fn(() => () => undefined),
		openSession: vi.fn(async () => undefined),
		onShowSession: vi.fn(() => () => undefined),
	} satisfies AoStudioBridge;
	window.aoStudio = bridge;
	return bridge;
}

function renderStudio(fake: CrewFake, props: Partial<StudioScreenProps> = {}) {
	const handlers = { onExit: vi.fn(), onOpenRoom: vi.fn(), onStartJob: vi.fn(), onSwitchProject: vi.fn() };
	const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	render(
		<QueryClientProvider client={queryClient}>
			<CrewClientContext.Provider value={fake}>
				<TooltipProvider>
					<StudioScreen projectId={PROJECT} mode="main" {...handlers} {...props} />
				</TooltipProvider>
			</CrewClientContext.Provider>
		</QueryClientProvider>,
	);
	return handlers;
}

function engine(scenario: CrewFakeScenario) {
	return createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: scenario });
}

afterEach(() => {
	delete window.aoStudio;
	mockWorkspaces = [{ id: "notes", name: "Notes" }, { id: "site", name: "Site" }];
});

describe("Studio in the main window", () => {
	it("names the project and its crew, opens the job's room, and exits", async () => {
		const fake = engine("running");
		const [job] = await fake.listJobs(PROJECT);
		const { onOpenRoom, onExit } = renderStudio(fake);
		expect(screen.getByRole("dialog", { name: "Studio" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "Switch project, now Notes" })).toBeTruthy();
		await waitFor(() => expect(screen.getByRole("button", { name: "Open the room" })).toBeTruthy());
		await waitFor(() => {
			fireEvent.click(screen.getByRole("button", { name: "Open the room" }));
			expect(onOpenRoom).toHaveBeenLastCalledWith(job.id);
		});
		fireEvent.click(screen.getByRole("button", { name: /Exit studio/ }));
		expect(onExit).toHaveBeenCalledOnce();
	});

	it("exits on Escape, but not while typing to the crew", async () => {
		const { onExit } = renderStudio(engine("running"));
		const composer = await screen.findByRole("textbox", { name: "Message the crew, @name to ask one member" });
		fireEvent.keyDown(composer, { key: "Escape" });
		expect(onExit).not.toHaveBeenCalled();
		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(onExit).toHaveBeenCalledOnce();
	});

	it("closes popover first, then selection, then exits Studio on Escape", () => {
		const onClosePopover = vi.fn();
		const onClearSelection = vi.fn();
		const onExit = vi.fn();
		const fake = engine("running");
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const { rerender } = render(
			<QueryClientProvider client={queryClient}>
				<CrewClientContext.Provider value={fake}>
					<TooltipProvider>
						<StudioScreen
							projectId={PROJECT}
							mode="main"
							onExit={onExit}
							onOpenRoom={vi.fn()}
							onStartJob={vi.fn()}
							onSwitchProject={vi.fn()}
							hasPopover
							onClosePopover={onClosePopover}
							hasSelection
							onClearSelection={onClearSelection}
						/>
					</TooltipProvider>
				</CrewClientContext.Provider>
			</QueryClientProvider>,
		);

		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(onClosePopover).toHaveBeenCalledOnce();
		expect(onClearSelection).not.toHaveBeenCalled();
		expect(onExit).not.toHaveBeenCalled();

		rerender(
			<QueryClientProvider client={queryClient}>
				<CrewClientContext.Provider value={fake}>
					<TooltipProvider>
						<StudioScreen
							projectId={PROJECT}
							mode="main"
							onExit={onExit}
							onOpenRoom={vi.fn()}
							onStartJob={vi.fn()}
							onSwitchProject={vi.fn()}
							hasPopover={false}
							onClosePopover={onClosePopover}
							hasSelection
							onClearSelection={onClearSelection}
						/>
					</TooltipProvider>
				</CrewClientContext.Provider>
			</QueryClientProvider>,
		);

		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(onClearSelection).toHaveBeenCalledOnce();
		expect(onExit).not.toHaveBeenCalled();

		rerender(
			<QueryClientProvider client={queryClient}>
				<CrewClientContext.Provider value={fake}>
					<TooltipProvider>
						<StudioScreen
							projectId={PROJECT}
							mode="main"
							onExit={onExit}
							onOpenRoom={vi.fn()}
							onStartJob={vi.fn()}
							onSwitchProject={vi.fn()}
							hasPopover={false}
							onClosePopover={onClosePopover}
							hasSelection={false}
							onClearSelection={onClearSelection}
						/>
					</TooltipProvider>
				</CrewClientContext.Provider>
			</QueryClientProvider>,
		);

		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(onExit).toHaveBeenCalledOnce();
	});

	it("has no Pop out in the browser preview, which has no second window", () => {
		renderStudio(engine("running"));
		expect(screen.queryByRole("button", { name: "Pop out" })).toBeNull();
	});

	it("pops out in the desktop app, then leaves the main window to the board", async () => {
		const bridge = bridgeWith();
		const { onExit } = renderStudio(engine("running"));
		fireEvent.click(screen.getByRole("button", { name: "Pop out" }));
		expect(bridge.popOut).toHaveBeenCalledWith(PROJECT);
		await waitFor(() => expect(onExit).toHaveBeenCalledOnce());
	});

	it("shows the room's newest line and posts to the room", async () => {
		const fake = engine("running");
		const [job] = await fake.listJobs(PROJECT);
		const newest = (await fake.getRoom(job.id)).at(-1)!;
		renderStudio(fake);
		const feed = await screen.findByTestId("studio-feed");
		expect(feed.textContent).toContain(newest.text.split("\n")[0]);
		const composer = screen.getByRole("textbox", { name: "Message the crew, @name to ask one member" });
		fireEvent.change(composer, { target: { value: "@QA can you check the dark theme too?" } });
		fireEvent.click(screen.getByRole("button", { name: "Send" }));
		await waitFor(async () => expect((await fake.getRoom(job.id)).at(-1)?.text).toBe("@QA can you check the dark theme too?"));
		await waitFor(() => expect((composer as HTMLInputElement).value).toBe(""));
	});

	it("keeps a shipped job's last line beside Start a job, and its room one click away", async () => {
		const fake = engine("done");
		const [job] = await fake.listJobs(PROJECT);
		const newest = (await fake.getRoom(job.id)).at(-1)!;
		const { onOpenRoom } = renderStudio(fake);
		expect((await screen.findByTestId("studio-feed")).textContent).toContain(newest.text.split("\n")[0]);
		expect(screen.getByRole("button", { name: "Start a job" })).toBeTruthy();
		expect(screen.queryByRole("textbox")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Open the room" }));
		expect(onOpenRoom).toHaveBeenCalledWith(job.id);
	});

	it("starts a job when none is open", async () => {
		const { onStartJob } = renderStudio(engine("empty"));
		fireEvent.click(await screen.findByRole("button", { name: "Start a job" }));
		expect(onStartJob).toHaveBeenCalledOnce();
		expect(screen.queryByRole("textbox")).toBeNull();
	});

	it("tells screen readers who is where", async () => {
		renderStudio(engine("awaiting"));
		const list = await screen.findByRole("list", { name: "Who's on the floor" });
		await waitFor(() => expect(within(list).getAllByRole("listitem").length).toBe(6));
		expect(list.textContent).toContain("Captain, at your desk with the plan for Dark mode for the editor");
		expect(list.textContent).toContain("Reviewer, in the lounge");
	});

	it("tells screen readers who works from the sofa, and on which job", async () => {
		const fake = engine("empty");
		const members = [...(await fake.listMembers(PROJECT)), crewMember("ops", "Ops"), crewMember("docs", "Docs")];
		// Six members besides the Captain: the first row's five desks, and the sixth on the sofa.
		const onboarding = floorJob("onboarding", "running", 1, { captain: "working", designer: "idle", builder: "idle", qa: "idle", reviewer: "idle", ops: "idle", docs: "working" }, { projectId: PROJECT, title: "Onboarding flow" });
		renderStudio({ ...fake, listMembers: async () => members, jobs: { ...fake.jobs, listJobs: async () => [onboarding], getRoom: async () => [] } } as CrewFake);
		const list = await screen.findByRole("list", { name: "Who's on the floor" });
		await waitFor(() => expect(list.textContent).toContain("Docs, Working, working from the sofa on Onboarding flow"));
	});
	it("derives Needs you from the shared selector across crew plans and project sessions", async () => {
		const originalWidth = window.innerWidth;
		Object.defineProperty(window, "innerWidth", { value: 1440, configurable: true });
		try {
			mockWorkspaces = [
				{
					id: PROJECT,
					name: "Notes",
					path: "/repos/notes",
					sessions: [
						{ id: "s-ci-off", workspaceId: PROJECT, workspaceName: "Notes", title: "Lint checks failed", provider: "codex", kind: "worker", status: "ci_failed", displayStatus: "CI failing", autoInjectCI: false, updatedAt: "2026-12-09T10:02:00Z", prs: [] },
						{ id: "s-changes", workspaceId: PROJECT, workspaceName: "Notes", title: "Changes requested", provider: "codex", kind: "worker", status: "changes_requested", displayStatus: "Changes requested", kanbanColumn: "needs_review", updatedAt: "2026-12-09T10:01:00Z", prs: [] },
						{ id: "s-approved", workspaceId: PROJECT, workspaceName: "Notes", title: "Ready PR", provider: "codex", kind: "worker", status: "approved", displayStatus: "Approved", kanbanColumn: "ready", updatedAt: "2026-12-09T10:01:00Z", prs: [] },
					],
				},
				{ id: "site", name: "Site" },
			];
			const onOpenSession = vi.fn();
			renderStudio(engine("awaiting"), { onOpenSession });

			await waitFor(() => {
				expect(screen.getByTestId("studio-needs-you-pill").textContent).toContain("Needs you 2");
			});
			const railNeeds = screen.getByTestId("studio-rail-needs-you");
			expect(railNeeds.textContent).toContain("Lint checks failed");
			expect(railNeeds.textContent).not.toContain("Changes requested");
			expect(railNeeds.textContent).not.toContain("Ready PR");

			fireEvent.click(within(railNeeds).getByRole("button", { name: /Lint checks failed/ }));
			expect(onOpenSession).toHaveBeenCalledWith("s-ci-off");
		} finally {
			Object.defineProperty(window, "innerWidth", { value: originalWidth, configurable: true });
		}
	});
	it("shows embedded project tab chrome with crew session switcher, Open crew session, and Pop out leaving the main window on Studio", async () => {
		const bridge = bridgeWith();
		const fake = engine("running");
		const [job] = await fake.listJobs(PROJECT);
		const { onOpenRoom, onExit } = renderStudio(fake, { embeddedInShell: true });

		expect(screen.getByRole("main", { name: "Studio" })).toBeTruthy();
		expect(screen.queryByTestId("studio-rail")).toBeNull();
		expect(screen.queryByRole("button", { name: /Exit studio/ })).toBeNull();

		await waitFor(() => {
			expect(screen.getByTestId("studio-crew-session-switcher").textContent).toContain(job.title);
		});
		expect(screen.getByTestId("studio-floor-label").textContent).toBe(`Notes · ${job.title}`);

		fireEvent.click(screen.getByRole("button", { name: "Open crew session" }));
		expect(onOpenRoom).toHaveBeenCalledWith(job.id);

		fireEvent.click(screen.getByTestId("studio-pop-out"));
		expect(bridge.popOut).toHaveBeenCalledWith(PROJECT);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(onExit).not.toHaveBeenCalled();
	});

	it("matches the shared Needs you selector count across all five rules and ignores excluded sessions", async () => {
		mockWorkspaces = [
			{
				id: PROJECT,
				name: "Notes",
				path: "/repos/notes",
				sessions: [
					{ id: "s-ask", workspaceId: PROJECT, workspaceName: "Notes", title: "Confirm API key", provider: "codex", kind: "worker", status: "needs_input", activity: { state: "waiting_input" }, updatedAt: "2026-12-09T10:05:00Z", prs: [] },
					{ id: "s-ci-off", workspaceId: PROJECT, workspaceName: "Notes", title: "Checks failed", provider: "codex", kind: "worker", status: "ci_failed", displayStatus: "CI failing", autoInjectCI: false, updatedAt: "2026-12-09T10:04:00Z", prs: [] },
					{ id: "s-ci-on", workspaceId: PROJECT, workspaceName: "Notes", title: "Auto fixing CI", provider: "codex", kind: "worker", status: "ci_failed", displayStatus: "CI failing", autoInjectCI: true, updatedAt: "2026-12-09T10:03:00Z", prs: [] },
					{ id: "s-conflict-idle", workspaceId: PROJECT, workspaceName: "Notes", title: "Rebase conflict", provider: "codex", kind: "worker", status: "idle", displayStatus: "Merge conflicts", activity: { state: "idle" }, updatedAt: "2026-12-09T10:02:00Z", prs: [] },
					{ id: "s-conflict-working", workspaceId: PROJECT, workspaceName: "Notes", title: "Agent resolving conflict", provider: "codex", kind: "worker", status: "working", displayStatus: "Merge conflicts", activity: { state: "active" }, updatedAt: "2026-12-09T10:02:00Z", prs: [] },
					{ id: "s-review", workspaceId: PROJECT, workspaceName: "Notes", title: "Review PR #207", provider: "codex", kind: "worker", status: "in_review", kanbanColumn: "needs_review", updatedAt: "2026-12-09T10:01:00Z", prs: [] },
					{ id: "s-changes", workspaceId: PROJECT, workspaceName: "Notes", title: "Changes requested", provider: "codex", kind: "worker", status: "changes_requested", displayStatus: "Changes requested", kanbanColumn: "needs_review", updatedAt: "2026-12-09T10:01:00Z", prs: [] },
					{ id: "s-approved", workspaceId: PROJECT, workspaceName: "Notes", title: "Approved PR", provider: "codex", kind: "worker", status: "approved", displayStatus: "Approved", kanbanColumn: "ready", updatedAt: "2026-12-09T10:01:00Z", prs: [] },
				],
			},
		];
		renderStudio(engine("awaiting"), { embeddedInShell: true });
		// 1 crew awaiting_approval plan + 4 qualifying sessions (ask, ci-off, idle merge conflict, review) = 5.
		await waitFor(() => {
			expect(screen.getByTestId("studio-needs-you-pill").textContent).toContain("Needs you 5");
		});
	});

	it("uses Builder HQ start copy when embedded with no open crew sessions", async () => {
		const { onStartJob } = renderStudio(engine("empty"), { embeddedInShell: true });
		fireEvent.click(await screen.findByRole("button", { name: "Start crew session" }));
		expect(onStartJob).toHaveBeenCalledOnce();
		expect(screen.getByTestId("studio-crew-session-switcher").textContent).toContain("No crew session");
	});
});

describe("Studio in its own window", () => {
	it("keeps on top and docks back in place of Pop out and Exit", async () => {
		const bridge = bridgeWith({ projectId: PROJECT, keepOnTop: true });
		renderStudio(engine("running"), { mode: "window", onExit: undefined });
		expect(screen.getByRole("main", { name: "Studio" })).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Pop out" })).toBeNull();
		expect(screen.queryByRole("button", { name: /Exit studio/ })).toBeNull();
		const keepOnTop = screen.getByRole("button", { name: "Keep on top" });
		await waitFor(() => expect(keepOnTop.getAttribute("aria-pressed")).toBe("true"));
		fireEvent.click(keepOnTop);
		expect(bridge.setKeepOnTop).toHaveBeenCalledWith(false);
		fireEvent.click(screen.getByRole("button", { name: "Dock back" }));
		expect(bridge.dockBack).toHaveBeenCalledOnce();
	});
});
