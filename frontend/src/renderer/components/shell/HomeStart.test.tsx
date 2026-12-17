// Fork addition (Shell): unit tests for Home and First run sections, ordering,
// Fix checks auto-fix mutation, plan step progress, and navigation.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceQueryKey } from "../../hooks/useWorkspaceQuery";
import type { PlanSummary } from "../../lib/plans/plans-types";
import { updateSessionAutoInjectCI } from "../../lib/shell/auto-inject-ci";
import { useUiStore } from "../../stores/ui-store";
import type { CrewJob, CrewMember } from "../../types/crew";
import { STANDALONE_PROJECT_KIND, STANDALONE_WORKSPACE_ID, type WorkspaceSession, type WorkspaceSummary } from "../../types/workspace";
import { HomeStart } from "./HomeStart";

const mockNavigate = vi.fn();
const mockPatch = vi.fn();
const mockRequestNewTask = vi.fn();
const mockShowGlobalToast = vi.fn();
let mockWorkspaces: WorkspaceSummary[] = [];
let mockCrewJobsByProject: Record<string, CrewJob[]> = {};
let mockCrewMembersByProject: Record<string, CrewMember[]> = {};
let mockPlans: PlanSummary[] = [];
let mockPlansEnabled = true;
let mockLastSourceSignal: { source: string; nonce: number } | null = null;

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => mockNavigate,
}));

vi.mock("../../hooks/useWorkspaceQuery", async () => {
	const actual = await vi.importActual<typeof import("../../hooks/useWorkspaceQuery")>("../../hooks/useWorkspaceQuery");
	const { useQuery } = await import("@tanstack/react-query");
	return {
		...actual,
		useWorkspaceQuery: () =>
			useQuery({
				queryKey: actual.workspaceQueryKey,
				queryFn: () => mockWorkspaces,
				initialData: () => mockWorkspaces,
			}),
	};
});

vi.mock("../../hooks/useSystemRequirementsGate", () => ({
	useSystemRequirementsGate: () => ({ blocked: false }),
}));

vi.mock("../../hooks/usePlans", () => ({
	usePlans: (_projectId: string | undefined, opts: { enabled: boolean }) => ({
		data: opts.enabled ? mockPlans : undefined,
		isSuccess: opts.enabled,
	}),
}));

vi.mock("../../lib/plans/plans-flag", () => ({
	plansEnabled: () => mockPlansEnabled,
}));

vi.mock("../../lib/crew/crew-client", () => ({
	useCrewClient: () => ({
		jobs: {
			listJobs: async (projectId: string) => mockCrewJobsByProject[projectId] ?? [],
		},
		listMembers: async (projectId: string) => mockCrewMembersByProject[projectId] ?? [],
	}),
}));

vi.mock("../../lib/crew/crew-scope", async () => {
	const actual = await vi.importActual<typeof import("../../lib/crew/crew-scope")>("../../lib/crew/crew-scope");
	return {
		...actual,
		crewAvailable: (ws: WorkspaceSummary | undefined) => Boolean(ws && ws.kind !== STANDALONE_PROJECT_KIND),
	};
});

vi.mock("../../lib/host-clients", () => ({
	clientForSessionHost: () => ({
		PATCH: mockPatch,
	}),
}));

vi.mock("../../lib/intro-chat", () => ({
	useIntroChat: () => ({ open: false }),
	takeEarlierLaunchQuitIntroChat: () => false,
}));

vi.mock("../../lib/shell-context", () => ({
	useShell: () => ({
		cloneProject: vi.fn(),
		createProject: vi.fn(),
		initializeProjectRepository: vi.fn(),
		daemonStatus: { state: "ready" },
		workspaceStartupState: "ready",
	}),
}));

vi.mock("../CreateProjectFlow", () => ({
	CreateProjectFlow: ({ sourceSignal }: { sourceSignal?: { source: string; nonce: number } | null }) => {
		mockLastSourceSignal = sourceSignal ?? null;
		return <div data-testid="mock-create-project" data-source={sourceSignal?.source ?? ""} />;
	},
}));

function makeSession(overrides: Partial<WorkspaceSession> & { id: string }): WorkspaceSession {
	return {
		projectId: "ao-demo",
		title: overrides.id,
		provider: "claude-code",
		status: "idle",
		branch: "main",
		createdAt: "2026-12-09T09:00:00Z",
		updatedAt: "2026-12-09T10:00:00Z",
		prs: [],
		...overrides,
	} as WorkspaceSession;
}

function makeCrewJob(overrides: Partial<CrewJob> & { id: string; projectId: string }): CrewJob {
	return {
		title: overrides.id,
		input: { text: "task", links: [] },
		phase: "awaiting_approval",
		seats: [
			{ memberId: "captain", state: "waiting", waiting: { kind: "approval" } },
			{ memberId: "builder", state: "idle" },
		],
		tasks: [],
		branch: "crew/dark-mode",
		latestSequence: 1,
		createdAt: "2026-12-09T09:00:00Z",
		updatedAt: "2026-12-09T10:09:00Z",
		...overrides,
	};
}

function renderHome(qc?: QueryClient) {
	const client = qc ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(workspaceQueryKey, mockWorkspaces);
	return {
		queryClient: client,
		...render(
			<QueryClientProvider client={client}>
				<HomeStart />
			</QueryClientProvider>,
		),
	};
}

describe("HomeStart", () => {
	beforeEach(() => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		vi.setSystemTime(new Date(2026, 11, 17, 19, 30, 0));
		mockNavigate.mockReset();
		mockPatch.mockReset();
		mockRequestNewTask.mockReset();
		mockShowGlobalToast.mockReset();
		mockWorkspaces = [];
		mockCrewJobsByProject = {};
		mockCrewMembersByProject = {};
		mockPlans = [];
		mockPlansEnabled = true;
		mockLastSourceSignal = null;
		useUiStore.setState({
			requestNewTask: mockRequestNewTask,
			showGlobalToast: mockShowGlobalToast,
		});
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("renders greeting, readout, unified Needs you order with one primary action, Running with plan steps only when present, and four Start tiles without GitHub links", async () => {
		mockCrewMembersByProject = {
			"ao-demo": [
				{
					id: "captain",
					name: "Captain",
					role: "captain",
					look: "violet.conductor",
					access: "reads",
					callWhen: [],
					description: "Leads the crew",
					instructions: "",
				},
				{
					id: "builder",
					name: "Builder",
					role: "member",
					look: "green.wrench",
					access: "writes",
					callWhen: [],
					description: "Builds changes",
					instructions: "",
				},
			],
		};
		mockCrewJobsByProject = {
			"ao-demo": [
				makeCrewJob({ id: "job-plan", projectId: "ao-demo", title: "Dark mode for the editor" }),
			],
		};
		mockWorkspaces = [
			{
				id: "ao-demo",
				name: "ao-demo",
				kind: "single_repo",
				path: "/Work/ao-demo",
				sessions: [
					makeSession({
						id: "s-ci-off",
						title: "Cache user avatars",
						status: "ci_failed",
						displayStatus: "CI failing",
						autoInjectCI: false,
						updatedAt: "2026-12-17T18:56:00Z",
					}),
					makeSession({
						id: "s-ci-on",
						title: "Auto-fixing checks",
						status: "ci_failed",
						displayStatus: "CI failing",
						autoInjectCI: true,
					}),
					makeSession({
						id: "s-review",
						title: "Tidy the settings page",
						kanbanColumn: "needs_review",
						displayStatus: "Awaiting review",
						updatedAt: "2026-12-17T18:38:00Z",
					}),
					makeSession({
						id: "s-run-plan",
						title: "Fix login redirect",
						provider: "claude-code",
						activity: { state: "active" } as WorkspaceSession["activity"],
						lastInteractionAt: "2026-12-17T19:28:00Z",
					}),
					makeSession({
						id: "s-run-plain",
						title: "Rewrite the quick start",
						provider: "codex",
						activity: { state: "active" } as WorkspaceSession["activity"],
						lastInteractionAt: "2026-12-17T19:19:00Z",
					}),
				],
			} as WorkspaceSummary,
			{
				id: "billing-api",
				name: "billing-api",
				kind: "single_repo",
				path: "/Work/billing-api",
				sessions: [
					makeSession({
						id: "s-ask",
						title: "Migrate auth to sessions",
						status: "needs_input",
						displayStatus: "Needs input",
						updatedAt: "2026-12-17T19:10:00Z",
					}),
					makeSession({
						id: "s-conflict",
						title: "Rebase billing schema",
						displayStatus: "Merge conflicts",
						updatedAt: "2026-12-17T18:50:00Z",
					}),
				],
			} as WorkspaceSummary,
			{
				id: STANDALONE_WORKSPACE_ID,
				name: "Sessions",
				kind: STANDALONE_PROJECT_KIND,
				path: "",
				sessions: [],
			} as WorkspaceSummary,
		];
		mockPlans = [
			{
				id: "plan-login",
				source: "session",
				sessionId: "s-run-plan",
				projectId: "ao-demo",
				title: "Fix login redirect",
				state: "running",
				done: 2,
				total: 5,
				stepStates: ["completed", "completed", "in_progress", "pending", "pending"],
				updatedAt: "2026-12-17T19:28:00Z",
				older: false,
			} as PlanSummary,
		];

		renderHome();

		expect(screen.getByTestId("shell-home-greeting").textContent).toBe("Good evening");
		await waitFor(() => {
			expect(screen.getByTestId("shell-home-readout").textContent).toBe("2 running · 5 need you · 2 projects");
		});

		const needsSection = screen.getByTestId("shell-home-needs-you");
		const needRows = needsSection.querySelectorAll("[data-needs-you-row]");
		expect(Array.from(needRows).map((row) => row.getAttribute("data-needs-you-row"))).toEqual([
			"crew-plan:job-plan",
			"session:s-ask",
			"session:s-ci-off",
			"session:s-conflict",
			"session:s-review",
		]);
		expect(needsSection.textContent).not.toContain("Auto-fixing checks");

		expect(needsSection.textContent).toContain("ao-demo · Plan needs your yes");
		expect(needsSection.textContent).toContain("billing-api · Asked you a question");
		expect(needsSection.textContent).toContain("ao-demo · Checks failed, auto-fix off");
		expect(needsSection.textContent).toContain("billing-api · Merge conflicts");
		expect(needsSection.textContent).toContain("ao-demo · Waiting for your review");

		// Exactly one primary filled button on Home: the first Needs you row's button.
		const actionButtons = Array.from(needsSection.querySelectorAll<HTMLButtonElement>("[data-needs-you-action]"));
		expect(actionButtons.map((b) => b.textContent)).toEqual([
			"Review plan",
			"Answer",
			"Fix checks",
			"Open",
			"Review changes",
		]);
		expect(actionButtons.map((b) => b.getAttribute("data-variant"))).toEqual([
			"primary",
			"secondary",
			"secondary",
			"secondary",
			"secondary",
		]);

		// Running rows show steps only for the session that keeps an active plan.
		const runningSection = screen.getByTestId("shell-home-running");
		const plannedRow = runningSection.querySelector('[data-running-row="session:s-run-plan"]');
		const plainRow = runningSection.querySelector('[data-running-row="session:s-run-plain"]');
		expect(plannedRow?.textContent).toContain("step 3/5");
		expect(plainRow?.textContent).not.toContain("step ");

		// Four Start tiles, no Cloud card, no Recent projects, no GitHub link.
		const startSection = screen.getByTestId("shell-home-start");
		expect(within(startSection).getByText("Import a repo")).toBeTruthy();
		expect(within(startSection).getByText("Open a local folder")).toBeTruthy();
		expect(within(startSection).getByText("Open a workspace")).toBeTruthy();
		expect(within(startSection).getByText("Quick session")).toBeTruthy();
		expect(screen.queryByText(/Star us/i)).toBeNull();
		expect(screen.queryByText(/Recent projects/i)).toBeNull();
		expect(screen.queryByText(/New cloud project/i)).toBeNull();

		// Clicking Review plan lands on the crew session; Answer lands on the session.
		fireEvent.click(within(needsSection).getByRole("button", { name: "Review plan" }));
		expect(mockNavigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/crew",
			params: { projectId: "ao-demo" },
			search: { job: "job-plan" },
		});

		fireEvent.click(within(needsSection).getByRole("button", { name: "Answer" }));
		expect(mockNavigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/sessions/$sessionId",
			params: { projectId: "billing-api", sessionId: "s-ask" },
		});

		fireEvent.click(within(needsSection).getByRole("button", { name: "Review changes" }));
		expect(mockNavigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/sessions/$sessionId",
			params: { projectId: "ao-demo", sessionId: "s-review" },
		});

		// Clicking a Running row lands on its session.
		fireEvent.click(plannedRow!);
		expect(mockNavigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/sessions/$sessionId",
			params: { projectId: "ao-demo", sessionId: "s-run-plan" },
		});
	});

	it("turns on auto-inject CI when clicking Fix checks and removes the row from Needs you without navigating", async () => {
		mockPatch.mockResolvedValue({ data: {}, error: undefined, response: new Response(null, { status: 200 }) });
		mockWorkspaces = [
			{
				id: "ao-demo",
				name: "ao-demo",
				kind: "single_repo",
				path: "/Work/ao-demo",
				sessions: [
					makeSession({
						id: "s-ci-off",
						title: "Cache user avatars",
						status: "ci_failed",
						displayStatus: "CI failing",
						autoInjectCI: false,
					}),
				],
			} as WorkspaceSummary,
		];

		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		renderHome(qc);

		// Keep the refetched query aligned with the server mutation so invalidation reflects the saved policy.
		mockPatch.mockImplementationOnce(async () => {
			mockWorkspaces = mockWorkspaces.map((ws) => ({
				...ws,
				sessions: ws.sessions.map((s) => (s.id === "s-ci-off" ? { ...s, autoInjectCI: true } : s)),
			}));
			return { data: {}, error: undefined, response: new Response(null, { status: 200 }) };
		});

		const fixBtn = screen.getByRole("button", { name: "Fix checks" });
		expect(fixBtn.getAttribute("data-variant")).toBe("primary");
		fireEvent.click(fixBtn);

		await waitFor(() => {
			expect(mockPatch).toHaveBeenCalledWith("/api/v1/sessions/{sessionId}/auto-inject-ci", {
				params: { path: { sessionId: "s-ci-off" } },
				body: { autoInjectCI: true },
			});
		});

		await waitFor(() => {
			expect(screen.queryByTestId("shell-home-needs-you")).toBeNull();
		});
		expect(mockNavigate).not.toHaveBeenCalled();
	});

	it("rolls back the row and shows an error toast if Fix checks fails", async () => {
		mockPatch.mockResolvedValue({
			data: undefined,
			error: { error: { message: "daemon offline" } },
			response: new Response(null, { status: 500 }),
		});
		mockWorkspaces = [
			{
				id: "ao-demo",
				name: "ao-demo",
				kind: "single_repo",
				path: "/Work/ao-demo",
				sessions: [
					makeSession({
						id: "s-ci-off",
						title: "Cache user avatars",
						status: "ci_failed",
						displayStatus: "CI failing",
						autoInjectCI: false,
					}),
				],
			} as WorkspaceSummary,
		];

		renderHome();
		fireEvent.click(screen.getByRole("button", { name: "Fix checks" }));

		await waitFor(() => {
			expect(mockShowGlobalToast).toHaveBeenCalledWith("Fix checks", expect.any(String), "error");
		});
		expect(screen.getByTestId("shell-home-needs-you")).toBeTruthy();
	});

	it("hides step progress on running rows when plans are disabled", () => {
		mockPlansEnabled = false;
		mockWorkspaces = [
			{
				id: "ao-demo",
				name: "ao-demo",
				kind: "single_repo",
				path: "/Work/ao-demo",
				sessions: [
					makeSession({
						id: "s-run",
						title: "Fix login redirect",
						activity: { state: "active" } as WorkspaceSession["activity"],
					}),
				],
			} as WorkspaceSummary,
		];
		mockPlans = [
			{
				id: "plan-1",
				source: "session",
				sessionId: "s-run",
				projectId: "ao-demo",
				title: "Fix login redirect",
				state: "running",
				done: 1,
				total: 3,
				stepStates: ["completed", "in_progress", "pending"],
				updatedAt: "2026-12-17T19:28:00Z",
				older: false,
			} as PlanSummary,
		];

		renderHome();
		expect(screen.queryByTestId("shell-home-running-steps")).toBeNull();
	});

	it("renders First run view only when there are no projects and opens the matching flow from each tile", () => {
		mockWorkspaces = [
			{
				id: STANDALONE_WORKSPACE_ID,
				name: "Sessions",
				kind: STANDALONE_PROJECT_KIND,
				path: "",
				sessions: [],
			} as WorkspaceSummary,
		];

		renderHome();

		const firstRun = screen.getByTestId("shell-home-first-run");
		expect(within(firstRun).getByRole("heading", { name: "Get started" })).toBeTruthy();
		expect(within(firstRun).getByText("Add a project and your agents have something to build.")).toBeTruthy();
		expect(within(firstRun).getByText("Any GitHub or Git URL")).toBeTruthy();
		expect(within(firstRun).getByText("Several repos at once")).toBeTruthy();
		expect(within(firstRun).getByText("Try an idea, no project needed")).toBeTruthy();
		expect(within(firstRun).getByText("Drop to add project")).toBeTruthy();
		expect(screen.queryByTestId("shell-home-needs-you")).toBeNull();
		expect(screen.queryByTestId("shell-home-running")).toBeNull();
		expect(screen.queryByTestId("shell-home-greeting")).toBeNull();
		expect(screen.queryByText(/Star us/i)).toBeNull();

		const cloneTile = screen.getByTestId("shell-home-start-clone");
		expect(cloneTile.querySelector('[data-bhq-panel]')?.getAttribute("data-bhq-tone")).toBe("on");
		fireEvent.click(cloneTile);
		expect(mockLastSourceSignal?.source).toBe("clone");

		fireEvent.click(screen.getByTestId("shell-home-start-local"));
		expect(mockLastSourceSignal?.source).toBe("local");

		fireEvent.click(screen.getByTestId("shell-home-start-workspace"));
		expect(mockLastSourceSignal?.source).toBe("workspace");

		fireEvent.click(screen.getByTestId("shell-home-start-quick"));
		expect(mockRequestNewTask).toHaveBeenCalledWith(STANDALONE_WORKSPACE_ID);
	});

	it("opens crew member chats, running crew jobs, and hides empty Needs you and Running sections", async () => {
		mockCrewMembersByProject = {
			"ao-demo": [
				{
					id: "builder",
					name: "Builder",
					role: "member",
					look: "green.wrench",
					access: "writes",
					callWhen: [],
					description: "Builds changes",
					instructions: "",
				},
			],
		};
		mockCrewJobsByProject = {
			"ao-demo": [
				makeCrewJob({
					id: "job-run",
					projectId: "ao-demo",
					title: "Refactor theme tokens",
					phase: "running",
					pen: "builder",
					seats: [{ memberId: "builder", sessionId: "seat-1", state: "waiting", waiting: { kind: "input" } }],
				}),
			],
		};
		mockWorkspaces = [
			{
				id: "ao-demo",
				name: "ao-demo",
				kind: "single_repo",
				path: "/Work/ao-demo",
				sessions: [
					makeSession({
						id: "s-ci-off",
						title: "Cache user avatars",
						status: "ci_failed",
						displayStatus: "CI failing",
						autoInjectCI: false,
					}),
				],
			} as WorkspaceSummary,
		];

		renderHome();

		await waitFor(() => {
			expect(screen.getByTestId("shell-home-running").textContent).toContain("ao-demo · Builder is editing");
		});

		// Clicking Answer on a crew-seat question lands on that member inside the crew session.
		fireEvent.click(within(screen.getByTestId("shell-home-needs-you")).getByRole("button", { name: "Answer" }));
		expect(mockNavigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/crew",
			params: { projectId: "ao-demo" },
			search: { job: "job-run", member: "builder" },
		});

		// Clicking the row body of a Checks failed item opens the session (distinct from Fix checks).
		fireEvent.click(screen.getByText("Cache user avatars"));
		expect(mockNavigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/sessions/$sessionId",
			params: { projectId: "ao-demo", sessionId: "s-ci-off" },
		});

		// Clicking a Running crew job lands on the crew session.
		fireEvent.click(screen.getByTestId("shell-home-running").querySelector('[data-running-row="crew-job:job-run"]')!);
		expect(mockNavigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/crew",
			params: { projectId: "ao-demo" },
			search: { job: "job-run" },
		});
	});

	it("deduplicates concurrent Fix checks clicks and updates only the target session in cache", async () => {
		let resolvePatch!: () => void;
		mockPatch.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					resolvePatch = () =>
						resolve({ data: {}, error: undefined, response: new Response(null, { status: 200 }) });
				}),
		);
		const workspaces: WorkspaceSummary[] = [
			{
				id: "ao-demo",
				name: "ao-demo",
				kind: "single_repo",
				path: "/Work/ao-demo",
				sessions: [
					makeSession({
						id: "s-ci-off",
						title: "Cache user avatars",
						status: "ci_failed",
						displayStatus: "CI failing",
						autoInjectCI: false,
					}),
					makeSession({
						id: "s-other",
						title: "Other session",
						autoInjectCI: false,
					}),
				],
			} as WorkspaceSummary,
		];

		const updated = updateSessionAutoInjectCI(workspaces, "s-ci-off", true);
		expect(updated?.[0]?.sessions.find((s) => s.id === "s-ci-off")?.autoInjectCI).toBe(true);
		expect(updated?.[0]?.sessions.find((s) => s.id === "s-other")?.autoInjectCI).toBe(false);
		expect(updateSessionAutoInjectCI(undefined, "s-ci-off", true)).toBeUndefined();

		mockWorkspaces = workspaces;
		renderHome();
		const fixBtn = screen.getByRole("button", { name: "Fix checks" });
		fireEvent.click(fixBtn);
		fireEvent.click(fixBtn);
		await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
		mockWorkspaces = updated ?? [];
		resolvePatch();
		await waitFor(() => expect(screen.queryByTestId("shell-home-needs-you")).toBeNull());
		expect(mockPatch).toHaveBeenCalledTimes(1);
	});

	it("hides Needs you and Running sections when a project has only idle sessions", () => {
		mockWorkspaces = [
			{
				id: "ao-demo",
				name: "ao-demo",
				kind: "single_repo",
				path: "/Work/ao-demo",
				sessions: [makeSession({ id: "s-idle", title: "Idle session", status: "idle" })],
			} as WorkspaceSummary,
		];

		renderHome();
		expect(screen.getByTestId("shell-home-readout").textContent).toBe("0 running · 0 need you · 1 project");
		expect(screen.queryByTestId("shell-home-needs-you")).toBeNull();
		expect(screen.queryByTestId("shell-home-running")).toBeNull();
		expect(screen.getByTestId("shell-home-start")).toBeTruthy();
	});
});
