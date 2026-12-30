// Fork addition (Crew). The Studio around its room: what the first line says
// and does, who the side panel talks to, Escape, and its own window.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_STUDIO_WINDOW, type AoStudioBridge, type StudioWindowState } from "../../../shared/studio-window";
import { CrewClientContext } from "../../lib/crew/crew-client";
import { createCrewFake, type CrewFake, type CrewFakeScenario } from "../../lib/crew/crew-fake";
import { rememberOffice } from "../../lib/studio/office-choice";
import { TooltipProvider } from "../ui/tooltip";
import { StudioScreen, type StudioScreenProps } from "./StudioScreen";

// The room draws with WebGL, which jsdom has not: the e2e specs cover it.
vi.mock("./StudioRoom", () => ({ default: () => null }));

let mockWorkspaces: Array<{ id: string; name: string; path?: string; sessions?: Array<Record<string, unknown>> }>;
const NO_SESSIONS = [{ id: "notes", name: "Notes", path: "/repos/notes", sessions: [] }, { id: "site", name: "Site", path: "/repos/site", sessions: [] }];

vi.mock("../../hooks/useWorkspaceQuery", async (original) => ({
	...(await original<typeof import("../../hooks/useWorkspaceQuery")>()),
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
	mockWorkspaces ??= NO_SESSIONS;
	const handlers = { onExit: vi.fn(), onOpenRoom: vi.fn(), onOpenSession: vi.fn(), onStartJob: vi.fn(), onSwitchProject: vi.fn() };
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
	return { ...handlers, queryClient };
}

function engine(scenario: CrewFakeScenario) {
	return createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: scenario });
}

/** The engine with its job changed on the way out. */
function changed(fake: CrewFake, change: (job: Awaited<ReturnType<CrewFake["listJobs"]>>[number]) => Partial<typeof job>, jobs: Partial<CrewFake["jobs"]> = {}): CrewFake {
	return { ...fake, jobs: { ...fake.jobs, listJobs: async (projectId: string) => (await fake.listJobs(projectId)).map((job) => ({ ...job, ...change(job) })), ...jobs } };
}

const member = (name: string) => within(screen.getByTestId("studio-crew-row")).getByRole("button", { name: new RegExp(`^${name}`) });

beforeEach(() => rememberOffice(false));

afterEach(() => {
	delete window.aoStudio;
	mockWorkspaces = NO_SESSIONS;
});

describe("the Studio's first line", () => {
	it("says when the crew has stopped and starts it again", async () => {
		const resumeJob = vi.fn(async () => undefined);
		const fake = engine("running");
		renderStudio(changed(fake, (job) => ({ seats: job.seats.map((seat) => (seat.standby ? seat : { ...seat, state: "idle", doing: undefined, waiting: undefined })) }), { resumeJob: resumeJob as never }));
		await waitFor(() => expect(screen.getByTestId("studio-status").textContent).toContain("The crew has stopped."));
		expect(screen.getByTestId("studio-status").textContent).toContain("Builder's turn to edit · 3 steps left");
		const [job] = await fake.listJobs(PROJECT);
		fireEvent.click(screen.getByRole("button", { name: "Continue crew" }));
		await waitFor(() => expect(resumeJob).toHaveBeenCalledWith(job.id));
	});

	it("shows a waiting plan, and approving it starts the crew", async () => {
		const fake = engine("awaiting");
		renderStudio(fake);
		await waitFor(() => expect(screen.getByTestId("studio-status").textContent).toContain("The plan is ready."));
		fireEvent.click(await screen.findByRole("button", { name: "Approve plan" }));
		await waitFor(async () => expect((await fake.listJobs(PROJECT))[0].phase).toBe("running"));
		await waitFor(() => expect(screen.getByTestId("studio-status").textContent).not.toContain("The plan is ready."));
		expect(screen.getByRole("textbox", { name: "Message the crew team" })).toBeTruthy();
	});

	it("leads from a question to the member who asked it", async () => {
		const fake = engine("running");
		const [job] = await fake.listJobs(PROJECT);
		fake.setSeatWaiting(job.id, "qa", "Should dark mode follow the system?");
		renderStudio(fake);
		await waitFor(() => expect(screen.getByTestId("studio-status").textContent).toContain("QA needs an answer.Should dark mode follow the system?"));
		fireEvent.click(screen.getByRole("button", { name: "Answer" }));
		const answer = await screen.findByRole("textbox", { name: "Message QA" });
		fireEvent.change(answer, { target: { value: "Yes, follow it" } });
		fireEvent.keyDown(answer, { key: "Enter" });
		await waitFor(async () => expect((await fake.getRoom(job.id)).at(-1)).toMatchObject({ text: "@QA Yes, follow it", mentions: ["qa"] }));
	});

	it("offers a session when there is none", async () => {
		const { onStartJob } = renderStudio(engine("empty"), { embeddedInShell: true });
		fireEvent.click(await screen.findByRole("button", { name: "Start crew session" }));
		expect(onStartJob).toHaveBeenCalledOnce();
	});
});

describe("the Studio's side panel", () => {
	it("stays away inside the office until you ask for it", async () => {
		rememberOffice(true);
		renderStudio(engine("awaiting"));
		const review = await screen.findByRole("button", { name: "Review plan" });
		expect(screen.queryByTestId("studio-panel")).toBeNull();
		fireEvent.click(review);
		expect(await screen.findByRole("button", { name: "Approve plan" })).toBeTruthy();
		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(screen.queryByTestId("studio-panel")).toBeNull();
	});

	it("keeps what was typed to the crew and to a member apart", async () => {
		renderStudio(engine("running"));
		fireEvent.change(await screen.findByRole("textbox", { name: "Message the crew team" }), { target: { value: "for everyone" } });
		fireEvent.click(member("QA"));
		const toQA = await screen.findByRole("textbox", { name: "Message QA" });
		expect((toQA as HTMLTextAreaElement).value).toBe("");
		fireEvent.click(screen.getByRole("button", { name: "Back to team chat" }));
		expect(((await screen.findByRole("textbox", { name: "Message the crew team" })) as HTMLTextAreaElement).value).toBe("for everyone");
	});

	it("hands editing over, and only to someone who can take it", async () => {
		const fake = engine("running");
		renderStudio(fake);
		await screen.findByRole("textbox", { name: "Message the crew team" });
		fireEvent.click(member("Captain"));
		expect(await screen.findByTestId("studio-member-panel")).toBeTruthy();
		expect(screen.queryByTestId("studio-hand-over")).toBeNull();
		fireEvent.click(member("QA"));
		fireEvent.click(await screen.findByRole("button", { name: "Hand over to QA" }));
		await waitFor(async () => expect((await fake.listJobs(PROJECT))[0].pen).toBe("qa"));
	});

	it("saves a member's new look", async () => {
		const fake = engine("running");
		renderStudio(fake);
		await screen.findByRole("textbox", { name: "Message the crew team" });
		fireEvent.click(member("QA"));
		fireEvent.click(await screen.findByRole("button", { name: "Change how QA looks" }));
		fireEvent.click(screen.getByRole("button", { name: "Wizard hat" }));
		await waitFor(async () => expect((await fake.listMembers(PROJECT)).find(({ id }) => id === "qa")?.look).toBe("teal.listener.wizard.1"));
	});
});

describe("the Studio in the main window", () => {
	it("lets go of a member on Escape before it leaves, and never while typing", async () => {
		const { onExit } = renderStudio(engine("running"));
		const box = await screen.findByRole("textbox", { name: "Message the crew team" });
		fireEvent.keyDown(box, { key: "Escape" });
		expect(onExit).not.toHaveBeenCalled();
		fireEvent.click(member("Builder"));
		expect(await screen.findByTestId("studio-member-panel")).toBeTruthy();
		fireEvent.keyDown(document.body, { key: "Escape" });
		await waitFor(() => expect(screen.queryByTestId("studio-member-panel")).toBeNull());
		expect(onExit).not.toHaveBeenCalled();
		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(onExit).toHaveBeenCalledOnce();
	});

	it("pops out and stays on Studio as a project tab, and leaves when it covers the window", async () => {
		const bridge = bridgeWith();
		const { onExit } = renderStudio(engine("running"), { embeddedInShell: true });
		fireEvent.click(await screen.findByTestId("studio-pop-out"));
		expect(bridge.popOut).toHaveBeenCalledWith(PROJECT);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(onExit).not.toHaveBeenCalled();
	});

	it("counts what else needs the user with the shared rules, and opens it", async () => {
		const session = (id: string, extra: Record<string, unknown>) => ({ id, workspaceId: PROJECT, workspaceName: "Notes", title: id, provider: "codex", kind: "worker", updatedAt: "2026-12-09T10:02:00Z", prs: [], ...extra });
		mockWorkspaces = [{
			id: PROJECT,
			name: "Notes",
			path: "/repos/notes",
			sessions: [
				session("s-ci-off", { status: "ci_failed", displayStatus: "CI failing", autoInjectCI: false }),
				session("s-ci-on", { status: "ci_failed", displayStatus: "CI failing", autoInjectCI: true }),
				session("s-approved", { status: "approved", displayStatus: "Approved", kanbanColumn: "ready" }),
			],
		}];
		const { onOpenSession } = renderStudio(engine("awaiting"), { embeddedInShell: true });
		// The waiting plan and the one failing check nobody is fixing.
		await waitFor(() => expect(screen.getByTestId("studio-needs-you-pill").textContent).toContain("Needs you 2"));
		fireEvent.click(screen.getByTestId("studio-needs-you-pill"));
		expect(onOpenSession).toHaveBeenCalledWith("s-ci-off");
	});
});

describe("the Studio in its own window", () => {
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
