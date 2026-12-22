import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCrewJobs } from "../../hooks/useCrew";
import { workspaceQueryKey } from "../../hooks/useWorkspaceQuery";
import { appI18n } from "../../i18n";
import { CrewClientContext } from "../../lib/crew/crew-client";
import { createCrewFake } from "../../lib/crew/crew-fake";
import { DEFAULT_CREW } from "../../lib/crew/crew-fixtures";
import { collapseCancelledCrewRelays, parseCrewRelayMessage } from "../../lib/crew/crew-relay-format";
import { ShellProvider, type ShellContextValue } from "../../lib/shell-context";
import { CrewUnavailableView } from "../../routes/_shell.projects.$projectId_.crew";
import { typeInLexicalEditor } from "../../test/lexical";
import { renderChat } from "../../test/render-chat";
import type { CrewJob } from "../../types/crew";
import type { WorkspaceSummary } from "../../types/workspace";
import { TooltipProvider } from "../ui/tooltip";
import { PageTopbarSurface } from "../PageTopbar";
import { SessionTopbarProvider } from "../SessionTopbarPortal";
import { CrewLiveContext } from "./CrewLiveContext";
import { deriveCrewEditingSummary } from "./CrewPanel";
import { CancelledCrewRelaysLine, CrewRelayMessage } from "./CrewRelayMessage";
import { CrewRoom } from "./CrewRoom";
import { resolveSessionObservedModel } from "../../lib/crew/crew-model-label";

const hoisted = vi.hoisted(() => ({ mockNavigate: vi.fn(), shellFlag: false }));

vi.mock("@tanstack/react-router", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@tanstack/react-router")>();
	return {
		...actual,
		useBlocker: () => ({ status: "idle", proceed: vi.fn(), reset: vi.fn() }),
		useNavigate: () => hoisted.mockNavigate,
		useRouter: () => ({
			history: { canGoBack: () => true, back: vi.fn() },
			navigate: hoisted.mockNavigate,
			state: { location: { pathname: "/projects/notes/crew" } },
		}),
	};
});

vi.mock("../../lib/shell/shell-flag", () => ({ shellEnabled: () => hoisted.shellFlag }));

const PROJECT = "notes";

function engine(scenario: "awaiting" | "running" = "awaiting") {
	return createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: scenario });
}

function Room({ selectedMemberId }: { selectedMemberId?: string }) {
	const jobs = useCrewJobs(PROJECT);
	const job = jobs.data?.[0];
	return job ? <CrewRoom job={job} projectName="ao-demo" selectedMemberId={selectedMemberId} /> : null;
}

function renderRoom(fake: ReturnType<typeof engine>, selectedMemberId?: string) {
	return renderChat(
		<CrewClientContext.Provider value={fake}>
			<Room selectedMemberId={selectedMemberId} />
		</CrewClientContext.Provider>,
	);
}

function seatRow(memberId: string): HTMLElement | null {
	return document.querySelector<HTMLElement>(`[data-crew-seat="${memberId}"]`);
}

function seatLine(memberId: string): string {
	return seatRow(memberId)?.textContent ?? "";
}

describe("a crew job's room", () => {
	beforeEach(() => {
		hoisted.shellFlag = false;
		hoisted.mockNavigate.mockReset();
	});
	it("shows the plan waiting for the user's yes, and only the click approves it", async () => {
		const fake = engine();
		renderRoom(fake);
		const dock = await screen.findByTestId("crew-plan-dock");
		expect(within(dock).getByText("Captain is waiting for your yes")).toBeTruthy();
		expect(document.querySelectorAll("[data-crew-task]")).toHaveLength(0);

		fireEvent.click(within(dock).getByRole("button", { name: "Approve plan" }));

		await waitFor(() => expect(screen.queryByTestId("crew-plan-dock")).toBeNull());
		expect(document.querySelector("[data-crew-approval]")?.textContent).toContain("You approved the plan");
		expect(document.querySelectorAll("[data-crew-task]")).toHaveLength(4);
		expect(document.querySelector("[data-crew-editing]")?.getAttribute("data-crew-seat")).toBe("designer");
	});

	it("sends a change to the Captain from the dock without approving", async () => {
		const fake = engine();
		renderRoom(fake);
		const dock = await screen.findByTestId("crew-plan-dock");
		fireEvent.click(within(dock).getByRole("button", { name: "Change plan" }));
		const field = within(dock).getByRole("textbox", { name: "What Captain should change" });
		fireEvent.change(field, { target: { value: "Also check the minimap" } });
		fireEvent.click(within(dock).getByRole("button", { name: "Send" }));

		await waitFor(async () => {
			const [job] = await fake.listJobs(PROJECT);
			const room = await fake.getRoom(job.id);
			expect(room.at(-1)).toMatchObject({ author: { kind: "user" }, text: "@Captain Also check the minimap" });
		});
		const [job] = await fake.listJobs(PROJECT);
		expect(job.phase).toBe("awaiting_approval");
		expect(screen.getByTestId("crew-plan-dock")).toBeTruthy();
	});

	it("moves Editing with the pen: Builder edits while QA waits its turn", async () => {
		const fake = engine("running");
		renderRoom(fake);
		await waitFor(() => expect(document.querySelector("[data-crew-editing]")?.getAttribute("data-crew-seat")).toBe("builder"));
		expect(seatLine("builder")).toContain("Editing · Adding the theme switch");
		expect(seatLine("qa")).toContain("Next, after Builder");
		// The Reviewer stays on standby until the Captain calls it: faded, and not counted on the job.
		expect(seatLine("reviewer")).toContain("Called at the end");
		expect(seatRow("reviewer")?.className).toContain("opacity-55");
		expect(screen.getByTestId("crew-panel").textContent).toContain("4 on this job");
		expect(document.querySelector('[data-crew-handoff="builder"]')?.textContent).toContain("Handed to");

		act(() => fake.step(1));

		await waitFor(() => expect(document.querySelector("[data-crew-editing]")?.getAttribute("data-crew-seat")).toBe("qa"), { timeout: 4_000 });
	});

	it("names each member above their message", async () => {
		renderRoom(engine("running"));
		await waitFor(() => expect(document.querySelectorAll("[data-crew-author]").length).toBeGreaterThan(3));
		const authors = Array.from(document.querySelectorAll<HTMLElement>("[data-crew-author]"), (line) => line.dataset.crewAuthor);
		expect(new Set(authors)).toEqual(new Set(["captain", "designer", "builder", "qa"]));
		expect(document.querySelector('[data-crew-author="captain"]')?.textContent).toContain("called in 3");
	});

	it("words structured seat.waiting reasons via i18n and surfaces adopted-daemon approval error", async () => {
		const fake = engine("awaiting");
		const client = {
			...fake,
			jobs: {
				...fake,
				listJobs: async (projectId: string) => {
					const list = await fake.listJobs(projectId);
					return list.map((job) => ({
						...job,
						seats: [
							{ memberId: "captain", state: "waiting" as const, waiting: { kind: "approval" as const } },
							{ memberId: "designer", state: "waiting" as const, waiting: { kind: "input" as const } },
							{ memberId: "builder", state: "idle" as const, waiting: { kind: "start" as const } },
							{ memberId: "qa", state: "idle" as const, waiting: { kind: "pen" as const, afterMemberId: "builder" } },
							{ memberId: "reviewer", state: "idle" as const, standby: true, waiting: { kind: "standby" as const } },
						],
					}));
				},
				approvePlan: async () => {
					throw Object.assign(new Error("forbidden"), { code: "CREW_APPROVAL_USER_ONLY" });
				},
			},
		};
		renderRoom(client);
		const dock = await screen.findByTestId("crew-plan-dock");
		expect(seatLine("captain")).toContain("Waiting for your yes");
		expect(seatLine("designer")).toContain("Needs your input");
		expect(seatLine("builder")).toContain("Starts after your yes");
		expect(seatLine("qa")).toContain("Next, after Builder");
		expect(seatLine("reviewer")).toContain("Called at the end");

		fireEvent.click(within(dock).getByRole("button", { name: "Approve plan" }));
		const alert = await within(dock).findByRole("alert");
		expect(alert.textContent).toContain("Restart the app’s daemon to approve plans.");
	});
});

describe("crew session under shell (waiting, running, member chat, Details)", () => {
	beforeEach(() => {
		hoisted.shellFlag = true;
		hoisted.mockNavigate.mockReset();
	});

	it("derives Editing bar copy from the active editor and next queued member", () => {
		const t = appI18n.t.bind(appI18n);
		const base: Pick<CrewJob, "phase" | "pen" | "seats"> = {
			phase: "running",
			pen: "builder",
			seats: [
				{ memberId: "builder", state: "working" },
				{ memberId: "qa", state: "idle", waiting: { kind: "pen", afterMemberId: "builder" } },
			],
		};
		expect(deriveCrewEditingSummary(base, DEFAULT_CREW, t).label).toBe("Builder is editing · QA next");
		expect(deriveCrewEditingSummary({ ...base, seats: [{ memberId: "builder", state: "working" }] }, DEFAULT_CREW, t).label).toBe(
			"Builder is editing",
		);
		expect(deriveCrewEditingSummary({ phase: "awaiting_approval", seats: [] }, DEFAULT_CREW, t).label).toBe(
			"Starts after your yes",
		);
		expect(deriveCrewEditingSummary({ phase: "done", seats: [] }, DEFAULT_CREW, t).label).toBe("No one is editing");
	});

	it("renders waiting plan dock, Details tabs, clickable member rows, Crew tab link, and approves once", async () => {
		const fake = engine("awaiting");
		const approveSpy = vi.spyOn(fake, "approvePlan");
		renderRoom(fake);

		// Unified CrewSessionHeader shows branch chip even without ownerSession, and Plan needs your yes.
		const header = await screen.findByTestId("shell-session-header");
		expect(within(header).getByTestId("session-header-branch").textContent).toBe("crew/dark-mode");
		expect(within(header).getByTestId("session-header-status").textContent).toContain("Plan needs your yes");
		expect(within(header).queryByTestId("session-mode-toggle")).toBeNull();

		// Amber Bridge plan dock with step count, owner faces, Called last, lock note, and warn Approve plan button.
		const dock = await screen.findByTestId("crew-plan-dock");
		expect(dock.getAttribute("data-bhq-tone")).toBe("amber");
		expect(within(dock).getByText(/plan needs your yes/)).toBeTruthy();
		expect(within(dock).getByTestId("crew-plan-step-count").textContent).toBe("4 steps");
		expect(within(dock).getByText("Nobody writes code before you approve")).toBeTruthy();
		expect(within(dock).getByText("Called last")).toBeTruthy();
		const approveBtn = within(dock).getByRole("button", { name: "Approve plan" });
		expect(approveBtn.getAttribute("data-bhq-tone")).toBe("warn");

		// Details panel shows labelled DetailsTabStrip and Crew tab with Members + ao-demo > Crew link + Editing + empty Tasks tally.
		expect(screen.getByTestId("details-topbar")).toBeTruthy();
		expect(screen.getByTestId("inspector-tab-crew")).toBeTruthy();
		expect(screen.getByTestId("inspector-tab-plan")).toBeTruthy();
		const panel = screen.getByTestId("crew-panel");
		expect(panel.textContent).not.toContain("Crew page");
		expect(panel.textContent).not.toContain("on this job");
		expect(panel.textContent).not.toContain("Called at the end");
		expect(panel.textContent).toContain("Called last");
		expect(within(panel).getByTestId("crew-editing-bar").textContent).toContain("Starts after your yes");
		expect(within(panel).getByTestId("crew-tasks-section").textContent).toContain("Tasks appear once you approve the plan");

		// Clicking ao-demo > Crew opens the project Crew tab.
		fireEvent.click(within(panel).getByTestId("crew-panel-open-crew-tab"));
		expect(hoisted.mockNavigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/crew/manage",
			params: { projectId: PROJECT },
		});

		// Clicking a member row opens that member's chat inside the crew session.
		const [job] = await fake.listJobs(PROJECT);
		fireEvent.click(within(panel).getByRole("button", { name: "Open Builder's chat" }));
		expect(hoisted.mockNavigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/crew",
			params: { projectId: PROJECT },
			search: { job: job.id, member: "builder" },
		});

		// Switching to Plan tab displays the crew plan steps.
		fireEvent.click(screen.getByTestId("inspector-tab-plan"));
		expect(await screen.findByTestId("plan-inspector-tab")).toBeTruthy();

		// Approving calls approvePlan once and transitions to running with step count approval line.
		fireEvent.click(approveBtn);
		await waitFor(() => expect(screen.queryByTestId("crew-plan-dock")).toBeNull());
		expect(approveSpy).toHaveBeenCalledTimes(1);
		expect(document.querySelector("[data-crew-approval]")?.textContent).toContain("You approved the plan · 4 steps");
	});

	it("renders running state with Builder is editing · QA next, hand over, task progress, and clean vocabulary", async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });
		const fake = engine("running");
		const handoffSpy = vi.spyOn(fake, "handoff");
		renderRoom(fake);

		await waitFor(() => expect(screen.getByTestId("crew-editing-bar").textContent).toContain("Builder is editing · QA next"));
		expect(screen.getByTestId("session-header-status").textContent).toBe("Working · 1 of 4 tasks");
		expect(screen.getByTestId("crew-working-indicator").textContent).toContain("Builder");
		expect(screen.getByTestId("crew-tasks-progress").textContent).toBe("1 of 4");
		expect(document.querySelector('[data-crew-handoff="builder"]')?.textContent).toContain("Designer handed over to");

		// Standby reviewer uses muted text (no opacity-55) and says Called last.
		const reviewerRow = seatRow("reviewer");
		expect(reviewerRow?.textContent).toContain("Called last");
		expect(reviewerRow?.className).not.toContain("opacity-55");

		// Captain says Watching, not Watching the room.
		expect(seatLine("captain")).toContain("Watching");
		expect(seatLine("captain")).not.toContain("Watching the room");

		// Hand over transfers editing to QA via useCrewHandoff.
		await user.click(screen.getByTestId("crew-handoff-trigger"));
		await user.click(await screen.findByTestId("crew-handoff-to-qa"));
		await waitFor(() => expect(handoffSpy).toHaveBeenCalledWith(expect.any(String), "qa", undefined));
	});

	it("renders member-scoped chat when selectedMemberId is provided and returns to crew session on back", async () => {
		const fake = engine("running");
		const postSpy = vi.spyOn(fake, "post");
		renderRoom(fake, "builder");

		const memberBar = await screen.findByTestId("crew-member-chat-bar");
		expect(memberBar.dataset.crewSelectedMember).toBe("builder");
		expect(memberBar.textContent).toContain("Builder");
		expect(screen.getByTestId("crew-composer-chip").dataset.crewTarget).toBe("builder");

		// Sending in member chat automatically tags and mentions Builder.
		const field = screen.getByLabelText("Message the agent") as HTMLElement;
		await typeInLexicalEditor(field, "Keep the existing border token");
		fireEvent.keyDown(field, { key: "Enter" });
		await waitFor(() =>
			expect(postSpy).toHaveBeenCalledWith(
				expect.any(String),
				"@Builder Keep the existing border token",
				["builder"],
			),
		);

		// Back to crew session clears the member selection.
		const [job] = await fake.listJobs(PROJECT);
		fireEvent.click(screen.getByTestId("crew-member-back-to-room"));
		expect(hoisted.mockNavigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/crew",
			params: { projectId: PROJECT },
			search: { job: job.id },
		});
	});

	it("calls a standby member off standby from their member chat bar via useCallCrewMember", async () => {
		const fake = engine("running");
		const callSpy = vi.spyOn(fake, "callMember");
		renderRoom(fake, "reviewer");

		const memberBar = await screen.findByTestId("crew-member-chat-bar");
		expect(memberBar.textContent).toContain("Reviewer");
		expect(memberBar.textContent).toContain("Called last");
		const callBtn = within(memberBar).getByTestId("crew-member-call");
		expect(callBtn.textContent).toBe("Call Reviewer");

		fireEvent.click(callBtn);
		await waitFor(() => expect(callSpy).toHaveBeenCalledWith(expect.any(String), "reviewer", undefined));
		await waitFor(() => expect(within(memberBar).queryByTestId("crew-member-call")).toBeNull());
	});

	it("uses background service wording on approval error and shows plain message when crew is unavailable", async () => {
		const fake = engine("awaiting");
		const client = {
			...fake,
			jobs: {
				...fake,
				approvePlan: async () => {
					throw Object.assign(new Error("forbidden"), { code: "CREW_APPROVAL_USER_ONLY" });
				},
			},
		};
		renderRoom(client);
		const dock = await screen.findByTestId("crew-plan-dock");
		fireEvent.click(within(dock).getByRole("button", { name: "Approve plan" }));
		const alert = await within(dock).findByRole("alert");
		expect(alert.textContent).toBe("Restart the background service to approve plans.");
		expect(alert.textContent?.toLowerCase()).not.toContain("daemon");

		renderChat(<CrewUnavailableView projectId="cloud-proj" />);
		const unavailable = screen.getByTestId("crew-room-unavailable");
		expect(unavailable.textContent).toContain("Crew sessions aren't available for this project.");
	});

	it("shows truthful idle, paused, budget-paused, and active strips wired to pause/resume without a split Room|Live toggle", async () => {
		hoisted.shellFlag = true;
		const fake = engine("running");
		const pauseSpy = vi.spyOn(fake, "pauseJob");
		const resumeSpy = vi.spyOn(fake, "resumeJob");
		const [runningJob] = await fake.listJobs(PROJECT);

		const renderJob = (overrides: Partial<CrewJob>) =>
			renderChat(
				<CrewClientContext.Provider value={fake}>
					<CrewRoom job={{ ...runningJob, ...overrides }} projectName="Notes" />
				</CrewClientContext.Provider>,
			);

		// 1. Active working job shows Live Crew Activity Strip and Pause button.
		const { unmount } = renderJob({
			pen: "builder",
			seats: [
				{ memberId: "captain", state: "idle" },
				{ memberId: "builder", state: "working", doing: "Drafting F-5" },
			],
		});
		expect(await screen.findByTestId("crew-working-indicator")).toBeTruthy();
		expect(screen.getByTestId("crew-active-seat-builder").textContent).toContain("Builder");
		fireEvent.click(screen.getByTestId("crew-strip-pause"));
		await waitFor(() => expect(pauseSpy).toHaveBeenCalledWith(runningJob.id));
		unmount();

		// 2. Idle running job (0 working seats) shows Continue crew banner and header Resume button.
		const { unmount: unmountIdle } = renderJob({
			pen: "builder",
			seats: [
				{ memberId: "captain", state: "idle", lastActivityAt: "2026-12-08T09:00:00Z" },
				{ memberId: "builder", state: "idle", lastActivityAt: "2026-12-08T09:00:00Z" },
			],
		});
		expect(await screen.findByTestId("crew-idle-banner")).toBeTruthy();
		expect(screen.getByTestId("crew-header-resume")).toBeTruthy();
		fireEvent.click(screen.getByTestId("crew-idle-continue"));
		await waitFor(() => expect(resumeSpy).toHaveBeenCalledWith(runningJob.id));
		unmountIdle();

		// 3. Paused + budget-blocked job renders Paused and Budget Paused banners with Add +50 & resume.
		resumeSpy.mockClear();
		const { unmount: unmountPaused } = renderJob({
			pausedAt: "2026-12-08T10:00:00Z",
			agentMsgCount: 120,
			agentMsgBudget: 120,
			budgetBlocked: ["pm", "reviewer"],
			seats: [{ memberId: "captain", state: "idle" }],
		});
		expect(await screen.findByTestId("crew-paused-banner")).toBeTruthy();
		const budgetBanner = screen.getByTestId("crew-budget-banner");
		expect(budgetBanner.textContent).toContain("120/120");
		expect(budgetBanner.textContent).toContain("PM");
		fireEvent.click(screen.getByTestId("crew-budget-resume"));
		await waitFor(() => expect(resumeSpy).toHaveBeenCalledWith(runningJob.id));
		unmountPaused();

		// 4. Unified member view has no Room | Live session toggle; member switcher and standby Call button stay available.
		renderRoom(fake, "reviewer");
		const memberBar = await screen.findByTestId("crew-member-chat-bar");
		expect(within(memberBar).queryByTestId("crew-member-view-room")).toBeNull();
		expect(within(memberBar).queryByTestId("crew-member-view-session")).toBeNull();
		expect(within(memberBar).getByTestId("crew-member-switcher")).toBeTruthy();
		expect(within(memberBar).getByTestId("crew-switch-reviewer").getAttribute("aria-pressed")).toBe("true");
		expect(within(memberBar).getByTestId("crew-member-call")).toBeTruthy();
	});

	it("never presents a paused or closed job as working, and still shows a member that is really running", async () => {
		const fake = engine("running");
		const [runningJob] = await fake.listJobs(PROJECT);
		const task = { jobId: runningJob.id, assigneeId: "builder", updatedAt: "2026-12-08T09:00:00Z" };
		const renderJob = (overrides: Partial<CrewJob>) =>
			renderChat(
				<CrewClientContext.Provider value={fake}>
					<CrewRoom
						job={{
							...runningJob,
							pen: "builder",
							tasks: [
								{ ...task, id: "t1", title: "Palette", state: "in_progress" },
								{ ...task, id: "t2", title: "Theme", state: "in_progress" },
							],
							...overrides,
						}}
						projectName="Notes"
					/>
				</CrewClientContext.Provider>,
			);
		const spinning = () => document.querySelectorAll(".session-spinner, .animate-spin");
		const pausedAt = "2026-12-08T10:00:00Z";
		const seats = (builder: CrewJob["seats"][number]["state"]): CrewJob["seats"] => [
			{ memberId: "captain", state: "idle" },
			{ memberId: "builder", state: builder, doing: "Palette" },
		];

		const paused = renderJob({ pausedAt, seats: seats("idle") });
		expect(await screen.findByTestId("crew-paused-banner")).toBeTruthy();
		expect(spinning()).toHaveLength(0);
		expect(document.querySelectorAll('[data-crew-task="in_progress"] [data-crew-state="paused"]')).toHaveLength(2);
		expect(screen.getByTestId("crew-editing-bar").dataset.active).toBe("false");
		expect(screen.getByTestId("crew-editing-bar").textContent).not.toContain("is editing");
		expect(seatLine("builder")).toContain("Paused");
		expect(seatLine("builder")).not.toContain("Editing");
		expect(screen.queryByTestId("crew-working-indicator")).toBeNull();
		fireEvent.click(screen.getByTestId("inspector-tab-plan"));
		expect(await screen.findByTestId("plan-inspector-tab")).toBeTruthy();
		expect(spinning()).toHaveLength(0);
		paused.unmount();

		const overrun = renderJob({ pausedAt, seats: seats("working") });
		expect(await screen.findByTestId("crew-paused-banner")).toBeTruthy();
		expect(screen.getByTestId("crew-strip-pause")).toBeTruthy();
		expect(seatLine("builder")).toContain("Still running");
		expect(seatRow("builder")?.querySelector('[data-crew-state="working"]')).not.toBeNull();
		expect(screen.getByTestId("crew-working-indicator").textContent).toContain("Still running");
		expect(screen.getByTestId("session-header-status").textContent).toContain("Still running");
		expect(document.querySelectorAll('[data-crew-task="in_progress"] [data-crew-state="working"]')).toHaveLength(0);
		overrun.unmount();

		renderJob({ phase: "cancelled", seats: seats("idle") });
		expect((await screen.findByTestId("crew-editing-bar")).textContent).toContain("No one is editing");
		expect(spinning()).toHaveLength(0);
	});

	it("shows observed, configured, and unreported model/effort without bare Default and prefers newer observed report over stale reroute", async () => {
		expect(
			resolveSessionObservedModel({
				modelReroute: { toModel: "claude-opus-5-5", at: "2026-12-22T09:00:00Z" },
				observedModel: "claude-opus-5-6",
				observedEffort: "xhigh",
				observedModelAt: "2026-12-22T09:05:00Z",
			}),
		).toEqual({ model: "claude-opus-5-6", effort: "xhigh" });

		hoisted.shellFlag = true;
		const fake = engine("running");
		const [runningJob] = await fake.listJobs(PROJECT);
		const modelJob: CrewJob = {
			...runningJob,
			seats: [
				{ memberId: "captain", state: "idle", harness: "claude-code", observedModel: "claude-opus-5-6", observedEffort: "xhigh" },
				{ memberId: "builder", state: "working", harness: "codex", configuredModel: "gpt-6.3-astra", configuredEffort: "high" },
				{ memberId: "reviewer", state: "idle", standby: true, harness: "claude-code" },
			],
		};

		renderChat(
			<CrewClientContext.Provider value={fake}>
				<CrewRoom job={modelJob} projectName="Notes" selectedMemberId="captain" />
			</CrewClientContext.Provider>,
		);

		const headerModel = await screen.findByTestId("crew-header-model");
		expect(headerModel.textContent).toContain("Claude");
		expect(headerModel.textContent).not.toBe("Default");

		const captainModel = screen.getByTestId("crew-seat-model-captain");
		expect(captainModel.textContent).toContain("Claude");
		expect(captainModel.textContent).toContain("Extra high");
		expect(captainModel.textContent).not.toContain("configured");

		const builderModel = screen.getByTestId("crew-seat-model-builder");
		expect(builderModel.textContent).toContain("Codex");
		expect(builderModel.textContent).toContain("(configured)");

		const reviewerModel = screen.getByTestId("crew-seat-model-reviewer");
		expect(reviewerModel.textContent).toContain("Not reported yet");
		expect(reviewerModel.textContent).not.toContain("Default");

		const barModel = screen.getByTestId("crew-member-model");
		expect(barModel.textContent).toContain("Claude");
		expect(barModel.textContent).toContain("Extra high");
	});

	it("mounts the focused live seat through SessionView by default, provides Team chat in the side panel, and renders clean crew relays", async () => {
		hoisted.shellFlag = true;
		const fake = engine("running");
		const postSpy = vi.spyOn(fake, "post");
		const [runningJob] = await fake.listJobs(PROJECT);

		const workspaces: WorkspaceSummary[] = [
			{
				id: PROJECT,
				name: "Notes",
				path: "/tmp/notes",
				repo: "demo/notes",
				sessions: [
					{
						id: "sess-captain",
						workspaceId: PROJECT,
						workspaceName: "Notes",
						title: "Captain",
						branch: "crew/demo",
						provider: "claude-code",
						mode: "chat",
						status: "working",
						displayStatus: "Working",
						prs: [],
						createdAt: "2026-12-22T09:00:00Z",
						updatedAt: "2026-12-22T09:05:00Z",
					},
					{
						id: "sess-builder",
						workspaceId: PROJECT,
						workspaceName: "Notes",
						title: "Builder",
						branch: "crew/demo",
						provider: "codex",
						mode: "chat",
						status: "working",
						displayStatus: "Working",
						prs: [],
						createdAt: "2026-12-22T09:00:00Z",
						updatedAt: "2026-12-22T09:06:00Z",
					},
				],
			},
		];

		const liveJob: CrewJob = {
			...runningJob,
			pen: "builder",
			seats: [
				{ memberId: "captain", state: "idle", sessionId: "sess-captain", harness: "claude-code", observedModel: "claude-opus-5-6", observedEffort: "high" },
				{ memberId: "builder", state: "working", sessionId: "sess-builder", harness: "codex", observedModel: "gpt-6.3-astra", observedEffort: "xhigh" },
			],
		};

		const client = new QueryClient({
			defaultOptions: {
				queries: { retry: false, gcTime: 0, refetchOnMount: false, refetchOnWindowFocus: false, refetchOnReconnect: false },
			},
		});
		client.setQueryData(workspaceQueryKey, workspaces);

		const shellValue = {
			daemonStatus: {
				ready: true,
				starting: false,
				error: null,
				port: 0,
				version: "test",
				retry: vi.fn(),
			},
			workspaceStartupState: "ready",
			createProject: vi.fn(),
			cloneProject: vi.fn(),
			initializeProjectRepository: vi.fn(),
			openRemoteProjectSettings: vi.fn(),
		} as unknown as ShellContextValue;

		const rendered = render(
			<QueryClientProvider client={client}>
				<TooltipProvider>
					<ShellProvider value={shellValue}>
						<SessionTopbarProvider>
							<PageTopbarSurface notifications>
								<CrewClientContext.Provider value={fake}>
									<CrewRoom job={liveJob} projectName="Notes" />
								</CrewClientContext.Provider>
							</PageTopbarSurface>
						</SessionTopbarProvider>
					</ShellProvider>
				</TooltipProvider>
			</QueryClientProvider>,
		);

		// Pen holder (Builder) is focused by default inside real SessionView without a split Room/Live toggle.
		const liveHost = await screen.findByTestId("crew-member-live-session");
		expect(within(liveHost).getByTestId("session-detail")).toBeTruthy();
		expect(screen.queryByTestId("crew-member-view-room")).toBeNull();
		expect(screen.queryByTestId("crew-member-view-session")).toBeNull();

		const memberBar = await screen.findByTestId("crew-member-chat-bar");
		expect(memberBar.dataset.crewSelectedMember).toBe("builder");
		expect(within(memberBar).getByTestId("crew-member-model").textContent).toContain("Codex");
		expect(within(memberBar).getByTestId("crew-switch-builder").getAttribute("aria-pressed")).toBe("true");

		// Only the outer CrewRoom inspector rail is mounted — SessionView does not duplicate it.
		expect(screen.getAllByTestId("crew-panel")).toHaveLength(1);

		// Switching to Team chat in the right Crew panel displays room traffic and posts to the room.
		fireEvent.click(screen.getByTestId("crew-panel-tab-team-chat"));
		const teamChat = await screen.findByTestId("crew-team-chat-panel");
		fireEvent.change(within(teamChat).getByTestId("crew-team-chat-input"), {
			target: { value: "@Captain check the diff" },
		});
		fireEvent.click(within(teamChat).getByTestId("crew-team-chat-send"));
		await waitFor(() =>
			expect(postSpy).toHaveBeenCalledWith(liveJob.id, "@Captain check the diff", ["captain"]),
		);

		// Switching member navigates cleanly via the top switcher.
		fireEvent.click(within(memberBar).getByTestId("crew-switch-captain"));
		expect(hoisted.mockNavigate).toHaveBeenCalledWith(
			expect.objectContaining({ search: { job: liveJob.id, member: "captain" } }),
		);
		rendered.unmount();

		// Clean crew relay parser & collapsible cancelled relay run.
		const rawRoom =
			"[Live crew state: Captain idle, Builder working (pen)]\n[Crew room · job j1 · #7 · from Captain]\nPlease run the full suite.\n\nReply in the room with `ao crew say`.";
		const parsedRoom = parseCrewRelayMessage(rawRoom);
		expect(parsedRoom).toEqual({
			kind: "room",
			jobId: "j1",
			sequence: 7,
			senderName: "Captain",
			body: "Please run the full suite.",
			liveState: "Captain idle, Builder working (pen)",
		});

		const rawHandoff =
			"[Crew handoff · job j1 · #8 · from Designer]\nYou now hold the pen on branch crew/demo.\nWire up the modal.\n\nCommit your work on crew/demo and pass the pen with `ao crew handoff <next>` when done.";
		expect(parseCrewRelayMessage(rawHandoff)).toEqual({
			kind: "handoff",
			jobId: "j1",
			sequence: 8,
			senderName: "Designer",
			body: "Wire up the modal.",
			branch: "crew/demo",
		});
		expect(parseCrewRelayMessage("Normal user message")).toBeNull();

		const collapsed = collapseCancelledCrewRelays([
			{
				key: "g1",
				anchor: 1,
				items: [{ kind: "message", id: "m1", role: "user", text: rawRoom, createdAt: "2026-12-22T09:00:00Z" }],
				outcome: { state: "not_run" },
			},
			{
				key: "g2",
				anchor: 2,
				items: [{ kind: "message", id: "m2", role: "user", text: rawHandoff, createdAt: "2026-12-22T09:01:00Z" }],
				outcome: { state: "interrupted" },
			},
			{
				key: "g3",
				anchor: 3,
				items: [{ kind: "message", id: "m3", role: "user", text: "Real prompt", createdAt: "2026-12-22T09:02:00Z" }],
				outcome: { state: "completed" },
			},
		]);
		expect(collapsed).toHaveLength(2);
		expect(collapsed[0]?.cancelledCrewRelays).toHaveLength(2);
		expect(collapsed[1]?.key).toBe("g3");

		// CrewRelayMessage renders sender CrewFace + clean body + collapsible live state, without raw bracket transport headers.
		const onSelectMember = vi.fn();
		const relayRender = renderChat(
			<CrewLiveContext.Provider
				value={{
					job: liveJob,
					members: DEFAULT_CREW,
					roomMessages: [],
					onSelectMember,
					embeddedInCrewRoom: true,
				}}
			>
				<>
					<CrewRelayMessage parsed={parsedRoom!} createdAt="2026-12-22T09:00:00Z" />
					<CancelledCrewRelaysLine
						items={[
							{ id: "m1", text: rawRoom, createdAt: "2026-12-22T09:00:00Z" },
							{ id: "m2", text: rawHandoff, createdAt: "2026-12-22T09:01:00Z" },
						]}
					/>
				</>
			</CrewLiveContext.Provider>,
		);

		const relayEl = screen.getByTestId("crew-relay-message");
		expect(relayEl.textContent).toContain("Captain");
		expect(relayEl.textContent).toContain("#7");
		expect(relayEl.textContent).toContain("Please run the full suite.");
		expect(relayEl.textContent).not.toContain("[Crew room");
		expect(relayEl.textContent).not.toContain("ao crew say");
		expect(relayEl.textContent).not.toContain("Builder working (pen)");
		fireEvent.click(within(relayEl).getByRole("button", { name: "Live crew state" }));
		expect(relayEl.textContent).toContain("Builder working (pen)");

		const cancelledEl = screen.getByTestId("crew-cancelled-relays");
		expect(cancelledEl.textContent).toContain("2 cancelled crew messages");
		expect(within(cancelledEl).queryAllByTestId("crew-relay-message")).toHaveLength(0);
		fireEvent.click(within(cancelledEl).getByRole("button", { name: /2 cancelled crew messages/i }));
		expect(within(cancelledEl).getAllByTestId("crew-relay-message")).toHaveLength(2);
		relayRender.unmount();
	});
});
