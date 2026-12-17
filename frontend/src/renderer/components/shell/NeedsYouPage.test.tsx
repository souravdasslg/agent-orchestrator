// Fork addition (Shell). Unit tests for the Needs you inbox page: unified
// selector parity, active card expansion, keyboard navigation, inline question
// answering, Fix checks, plan approval, unified menus, and zero-state.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceQueryKey } from "../../hooks/useWorkspaceQuery";
import { CrewClientContext, type CrewClient } from "../../lib/crew/crew-client";
import { crewJobsQueryKey } from "../../lib/shell/use-needs-you";
import { useUiStore } from "../../stores/ui-store";
import type { ConversationSnapshot } from "../../types/conversation";
import type { CrewJob, CrewMember } from "../../types/crew";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { NeedsYouPage } from "./NeedsYouPage";

const mocks = vi.hoisted(() => ({
	navigate: vi.fn(),
	historyBack: vi.fn(),
	canGoBack: true,
	patchSession: vi.fn(),
	resolveInput: vi.fn(),
	conversationBySession: {} as Record<string, { snapshot?: ConversationSnapshot; isLoading?: boolean }>,
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => mocks.navigate,
	useRouter: () => ({
		navigate: mocks.navigate,
		history: {
			canGoBack: () => mocks.canGoBack,
			back: mocks.historyBack,
		},
		state: { location: { pathname: "/needs-you" } },
	}),
}));

vi.mock("../../hooks/useConversation", () => ({
	useConversation: (sessionId?: string) => {
		if (!sessionId) return { isLoading: false, hasOlder: false, isLoadingOlder: false, loadOlder: vi.fn() };
		const entry = mocks.conversationBySession[sessionId];
		return {
			snapshot: entry?.snapshot,
			isLoading: entry?.isLoading ?? false,
			hasOlder: false,
			isLoadingOlder: false,
			loadOlder: vi.fn(),
		};
	},
	useConversationCommands: () => ({
		resolveInput: mocks.resolveInput,
	}),
}));

vi.mock("../../lib/host-clients", () => ({
	clientForSessionHost: () => ({
		PATCH: mocks.patchSession,
	}),
}));

vi.mock("../../lib/api-client", () => ({
	hasTrustedApiBaseUrl: () => true,
}));

vi.mock("../../lib/preview-mode", () => ({
	usesPreviewWorkspaceData: false,
}));

vi.mock("../../hooks/useCloudCp", () => ({
	useCloudCp: () => ({ client: { setSessionAutoInjectCI: vi.fn() } }),
}));

vi.mock("../../hooks/useTerminateSession", () => ({
	clearTerminateSessionState: vi.fn(),
	useTerminateSession: () => ({ mutate: vi.fn() }),
}));

vi.mock("../../hooks/useRestoreSession", () => ({
	useRestoreSession: () => vi.fn(async () => ({ status: "success" as const })),
}));

vi.mock("../SessionContextMenuItems", () => ({
	useSessionMenuEntries: (
		_session: WorkspaceSession | undefined,
		options?: { onArchive?: () => void; onRename?: () => void },
	) => [
		{ kind: "item", id: "session-rename", label: "Rename", onSelect: options?.onRename ?? vi.fn() },
		{ kind: "item", id: "session-pin", label: "Pin", onSelect: vi.fn() },
		{ kind: "item", id: "session-archive", label: "Archive", destructive: true, onSelect: options?.onArchive ?? vi.fn() },
	],
}));

vi.mock("../SessionArchiveDialog", () => ({
	SessionArchiveDialog: ({ open, session }: { open: boolean; session?: WorkspaceSession }) =>
		open ? <div role="dialog" data-testid="archive-confirm-dialog">{`Archive ${session?.title ?? ""}`}</div> : null,
}));

const NOW = "2026-12-17T10:00:00.000Z";

function makePr(number: number, overrides: Partial<WorkspaceSession["prs"][number]> = {}): WorkspaceSession["prs"][number] {
	return {
		number,
		url: `https://github.com/org/ao-demo/pull/${number}`,
		state: "open",
		ci: "passing",
		review: "review_required",
		mergeability: "mergeable",
		reviewComments: false,
		updatedAt: NOW,
		...overrides,
	};
}

function makeSession(overrides: Partial<WorkspaceSession> & { id: string }): WorkspaceSession {
	return {
		workspaceId: "ao-demo",
		workspaceName: "ao-demo",
		title: overrides.id,
		provider: "claude-code",
		kind: "worker",
		mode: "chat",
		status: "idle",
		branch: `feat/${overrides.id}`,
		createdAt: "2026-12-17T09:00:00.000Z",
		updatedAt: NOW,
		prs: [],
		...overrides,
	};
}

function makeCrewJob(overrides: Partial<CrewJob> & { id: string; projectId: string }): CrewJob {
	return {
		title: overrides.id,
		input: { text: "Build dark mode", links: [] },
		phase: "awaiting_approval",
		plan: {
			summary: "Add Bridge dark mode tokens and toggle.",
			steps: ["Audit surfaces", "Add tokens", "Wire toggle", "Update tests"],
		},
		seats: [
			{ memberId: "captain", state: "waiting", waiting: { kind: "approval" } },
			{ memberId: "builder", state: "idle" },
		],
		tasks: [],
		branch: "crew/dark-mode",
		latestSequence: 1,
		createdAt: "2026-12-17T09:50:00.000Z",
		updatedAt: "2026-12-17T09:56:00.000Z",
		...overrides,
	};
}

function makeQuestionSnapshot(sessionId: string, multi = false): ConversationSnapshot {
	const properties: Record<string, Record<string, unknown>> = multi
		? {
				question_1: {
					type: "string",
					description: "Keep the old cookie name?",
					oneOf: [{ const: "keep", title: "Keep" }],
				},
				question_2: {
					type: "string",
					description: "Rotate signing secret?",
					oneOf: [{ const: "yes", title: "Yes" }],
				},
			}
		: {
				question_1: {
					type: "string",
					title: "Cookie name",
					description: "Keep the old cookie name, so people who are signed in stay signed in?",
					oneOf: [
						{ const: "keep", title: "Keep the old name (Recommended)", description: "No one is signed out" },
						{ const: "new", title: "Use a new name", description: "Everyone signs in again" },
						{ const: "both", title: "Keep both for 30 days", description: "Then switch" },
					],
				},
				question_1_custom: {
					type: "string",
					title: "Other",
					_meta: { _askUserQuestionCustomAnswer: { isCustomAnswer: true, questionId: "question_1" } },
				},
			};

	return {
		conversationId: `conv-${sessionId}`,
		sessionId,
		harness: "claude-code",
		mode: "chat",
		controller: { state: "ready" },
		settings: {},
		oldestSequence: 1,
		latestSequence: 2,
		hasMoreBefore: false,
		turns: [
			{
				id: "turn-1",
				state: "running",
				requestedAt: NOW,
				startedAt: NOW,
			},
		],
		items: [
			{
				id: "act-q1",
				kind: "activity",
				turnId: "turn-1",
				sequence: 2,
				revision: 1,
				createdAt: NOW,
				activityKind: "user_input",
				status: "pending",
				summary: "Cookie name question",
				requestId: "req-cookie",
				detail: {
					message: "Keep the old cookie name, so people who are signed in stay signed in?",
					schema: { properties, required: ["question_1"] },
				},
			},
		],
	};
}

function makeCrewClient(
	jobsByProject: Record<string, CrewJob[]>,
	membersByProject: Record<string, CrewMember[]> = {},
): CrewClient & { approvePlan: ReturnType<typeof vi.fn> } {
	const approvePlan = vi.fn(async () => ({}) as CrewJob);
	return {
		approvePlan,
		listMembers: vi.fn(async (projectId) => membersByProject[projectId] ?? []),
		saveMembers: vi.fn(async () => []),
		listAgentFiles: vi.fn(async () => []),
		importMember: vi.fn(async () => []),
		jobs: {
			status: vi.fn(async () => []),
			listJobs: vi.fn(async (projectId) => jobsByProject[projectId] ?? []),
			getRoom: vi.fn(async () => []),
			createJob: vi.fn(),
			approvePlan,
			post: vi.fn(async () => ({}) as never),
			renameJob: vi.fn(async () => ({}) as CrewJob),
			archiveJob: vi.fn(async () => ({}) as CrewJob),
		},
	};
}

function renderPage(options: {
	workspaces: WorkspaceSummary[];
	crewJobsByProject?: Record<string, CrewJob[]>;
	membersByProject?: Record<string, CrewMember[]>;
}) {
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	queryClient.setQueryData(workspaceQueryKey, options.workspaces);
	for (const [projectId, jobs] of Object.entries(options.crewJobsByProject ?? {})) {
		queryClient.setQueryData(crewJobsQueryKey(projectId), jobs);
	}
	const crewClient = makeCrewClient(options.crewJobsByProject ?? {}, options.membersByProject);
	const view = render(
		<QueryClientProvider client={queryClient}>
			<CrewClientContext.Provider value={crewClient}>
				<NeedsYouPage />
			</CrewClientContext.Provider>
		</QueryClientProvider>,
	);
	return { ...view, queryClient, crewClient };
}

describe("NeedsYouPage", () => {
	beforeEach(() => {
		mocks.navigate.mockReset();
		mocks.historyBack.mockReset();
		mocks.canGoBack = true;
		mocks.patchSession.mockReset().mockResolvedValue({ data: {}, error: undefined, response: { status: 200 } });
		mocks.resolveInput.mockReset().mockResolvedValue(undefined);
		mocks.conversationBySession = {};
		useUiStore.setState({ isCommandPaletteOpen: false, settingsModal: null, archiveModal: null });
	});

	afterEach(() => {
		useUiStore.setState({ isCommandPaletteOpen: false, settingsModal: null, archiveModal: null });
	});

	it("renders exactly the items from selectNeedsYou in order, with the first item open and amber-toned", () => {
		mocks.conversationBySession["s-question"] = { snapshot: makeQuestionSnapshot("s-question") };
		const workspaces: WorkspaceSummary[] = [
			{
				id: "billing-api",
				name: "billing-api",
				path: "/repos/billing-api",
				sessions: [
					makeSession({
						id: "s-question",
						workspaceId: "billing-api",
						workspaceName: "billing-api",
						title: "Migrate auth to sessions",
						branch: "feat/auth-sessions",
						status: "needs_input",
						displayStatus: "Needs input",
						activity: { state: "waiting_input", lastActivityAt: NOW },
					}),
				],
			},
			{
				id: "ao-demo",
				name: "ao-demo",
				path: "/repos/ao-demo",
				sessions: [
					makeSession({
						id: "s-ci-off",
						title: "Cache user avatars",
						status: "ci_failed",
						displayStatus: "CI failing",
						autoInjectCI: false,
						prs: [makePr(209, { ci: "failing" })],
					}),
					makeSession({
						id: "s-ci-on",
						title: "Excluded auto-fix on",
						status: "ci_failed",
						displayStatus: "CI failing",
						autoInjectCI: true,
					}),
					makeSession({
						id: "s-changes-requested",
						title: "Excluded changes requested",
						status: "changes_requested",
						displayStatus: "Changes requested",
					}),
					makeSession({
						id: "s-approved",
						title: "Excluded approved PR",
						status: "approved",
						displayStatus: "Approved",
						kanbanColumn: "ready",
					}),
					makeSession({
						id: "s-review",
						title: "Tidy the settings page",
						status: "review_pending",
						displayStatus: "Awaiting review",
						kanbanColumn: "needs_review",
						prs: [makePr(207)],
					}),
				],
			},
		];

		renderPage({ workspaces });

		expect(screen.getByTestId("shell-needs-you")).toHaveAttribute("data-needs-you-count", "3");
		expect(screen.getByTestId("needs-you-readout")).toHaveTextContent("3 need you");

		const openCard = screen.getByTestId("needs-you-open-card");
		expect(openCard).toHaveAttribute("data-needs-you-item", "session:s-question");
		expect(openCard.querySelector('[data-bhq-tone="amber"]')).not.toBeNull();
		expect(screen.getByTestId("needs-you-question-prompt")).toHaveTextContent(
			"Keep the old cookie name, so people who are signed in stay signed in?",
		);
		expect(screen.getByTestId("needs-you-question-branch")).toHaveTextContent("feat/auth-sessions");

		const collapsedRows = screen.getAllByTestId("needs-you-row");
		expect(collapsedRows).toHaveLength(2);
		expect(collapsedRows[0]).toHaveTextContent("Cache user avatars");
		expect(collapsedRows[0]).toHaveTextContent("#209");
		expect(collapsedRows[0]).toHaveTextContent("Checks failed · auto-fix off");
		expect(collapsedRows[1]).toHaveTextContent("Tidy the settings page");
		expect(collapsedRows[1]).toHaveTextContent("#207");
		expect(collapsedRows[1]).toHaveTextContent("Waiting for review");

		expect(screen.queryByText("Excluded auto-fix on")).toBeNull();
		expect(screen.queryByText("Excluded changes requested")).toBeNull();
		expect(screen.queryByText("Excluded approved PR")).toBeNull();
	});

	it("supports ArrowDown/ArrowUp navigation, Enter to open the active session, and Escape to go back", () => {
		mocks.conversationBySession["s-question"] = { snapshot: makeQuestionSnapshot("s-question") };
		const workspaces: WorkspaceSummary[] = [
			{
				id: "ao-demo",
				name: "ao-demo",
				path: "/repos/ao-demo",
				sessions: [
					makeSession({
						id: "s-question",
						title: "Migrate auth to sessions",
						status: "needs_input",
						displayStatus: "Needs input",
					}),
					makeSession({
						id: "s-review",
						title: "Tidy the settings page",
						status: "review_pending",
						displayStatus: "Awaiting review",
						kanbanColumn: "needs_review",
					}),
				],
			},
		];

		renderPage({ workspaces });

		expect(screen.getByTestId("needs-you-open-card")).toHaveAttribute("data-needs-you-item", "session:s-question");

		fireEvent.keyDown(window, { key: "ArrowDown" });
		expect(screen.getByTestId("needs-you-open-card")).toHaveAttribute("data-needs-you-item", "session:s-review");

		fireEvent.keyDown(window, { key: "Enter" });
		expect(mocks.navigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/sessions/$sessionId",
			params: { projectId: "ao-demo", sessionId: "s-review" },
		});

		fireEvent.keyDown(window, { key: "ArrowUp" });
		expect(screen.getByTestId("needs-you-open-card")).toHaveAttribute("data-needs-you-item", "session:s-question");

		fireEvent.keyDown(window, { key: "Escape" });
		expect(mocks.historyBack).toHaveBeenCalledTimes(1);
	});

	it("answers a single question inline via number keys, Other input, and Skip", async () => {
		mocks.conversationBySession["s-question"] = { snapshot: makeQuestionSnapshot("s-question") };
		const workspaces: WorkspaceSummary[] = [
			{
				id: "billing-api",
				name: "billing-api",
				path: "/repos/billing-api",
				sessions: [
					makeSession({
						id: "s-question",
						workspaceId: "billing-api",
						workspaceName: "billing-api",
						title: "Migrate auth to sessions",
						status: "needs_input",
						displayStatus: "Needs input",
					}),
				],
			},
		];

		renderPage({ workspaces });

		expect(screen.getByTestId("needs-you-option-1")).toHaveAttribute("data-selected", "true");

		// Press 2 to pick the second option, then Send answer.
		fireEvent.keyDown(window, { key: "2" });
		expect(screen.getByTestId("needs-you-option-2")).toHaveAttribute("data-selected", "true");

		fireEvent.click(screen.getByTestId("needs-you-send-answer"));
		await waitFor(() => {
			expect(mocks.resolveInput).toHaveBeenCalledWith("req-cookie", "accept", { question_1: "new" });
		});
		const otherInput = screen.getByTestId("needs-you-other-input");
		await waitFor(() => expect(otherInput).not.toBeDisabled());

		// Press 0 to jump to Other, type a custom answer, and submit.
		fireEvent.keyDown(window, { key: "0" });
		expect(document.activeElement).toBe(otherInput);

		fireEvent.change(otherInput, { target: { value: "Use session_v2" } });
		fireEvent.click(screen.getByTestId("needs-you-send-answer"));
		await waitFor(() => {
			expect(mocks.resolveInput).toHaveBeenCalledWith("req-cookie", "accept", {
				question_1_custom: "Use session_v2",
			});
		});
		await waitFor(() => expect(otherInput).not.toBeDisabled());

		// Pressing Escape inside Other blurs the input without triggering router back.
		otherInput.focus();
		fireEvent.keyDown(otherInput, { key: "Escape" });
		expect(document.activeElement).not.toBe(otherInput);
		expect(mocks.historyBack).not.toHaveBeenCalled();

		// Clicking Skip declines the request.
		fireEvent.click(screen.getByTestId("needs-you-skip"));
		await waitFor(() => {
			expect(mocks.resolveInput).toHaveBeenCalledWith("req-cookie", "decline", undefined);
		});
	});

	it("falls back to Open session for multi-question forms", () => {
		mocks.conversationBySession["s-multi"] = { snapshot: makeQuestionSnapshot("s-multi", true) };
		const workspaces: WorkspaceSummary[] = [
			{
				id: "ao-demo",
				name: "ao-demo",
				path: "/repos/ao-demo",
				sessions: [
					makeSession({
						id: "s-multi",
						title: "Configure deployment",
						status: "needs_input",
						displayStatus: "Needs input",
					}),
				],
			},
		];

		renderPage({ workspaces });

		expect(screen.getByTestId("needs-you-question-fallback")).toBeVisible();
		fireEvent.click(screen.getByTestId("needs-you-fallback-open"));
		expect(mocks.navigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/sessions/$sessionId",
			params: { projectId: "ao-demo", sessionId: "s-multi" },
		});
	});

	it("enables auto-fix checks via PATCH and removes the item from Needs you", async () => {
		const workspaces: WorkspaceSummary[] = [
			{
				id: "ao-demo",
				name: "ao-demo",
				path: "/repos/ao-demo",
				sessions: [
					makeSession({
						id: "s-ci-off",
						title: "Cache user avatars",
						status: "ci_failed",
						displayStatus: "CI failing",
						autoInjectCI: false,
						prs: [makePr(209, { ci: "failing" })],
					}),
				],
			},
		];

		renderPage({ workspaces });

		expect(screen.getByTestId("shell-needs-you")).toHaveAttribute("data-needs-you-count", "1");
		fireEvent.click(screen.getByTestId("needs-you-fix-checks"));

		await waitFor(() => {
			expect(mocks.patchSession).toHaveBeenCalledWith("/api/v1/sessions/{sessionId}/auto-inject-ci", {
				params: { path: { sessionId: "s-ci-off" } },
				body: { autoInjectCI: true },
			});
		});

		await waitFor(() => {
			expect(screen.getByTestId("needs-you-empty")).toBeVisible();
		});
	});

	it("renders crew plans with step counts, approves in place, and navigates to the crew session on Review plan", async () => {
		const workspaces: WorkspaceSummary[] = [
			{
				id: "ao-demo",
				name: "ao-demo",
				path: "/repos/ao-demo",
				sessions: [],
			},
		];
		const crewJobsByProject = {
			"ao-demo": [makeCrewJob({ id: "job-dark", projectId: "ao-demo", title: "Dark mode for the editor" })],
		};

		const { crewClient } = renderPage({ workspaces, crewJobsByProject });

		expect(screen.getByTestId("needs-you-open-plan")).toBeVisible();
		expect(screen.getByTestId("needs-you-plan-steps")).toHaveTextContent("4 steps");

		fireEvent.click(screen.getByTestId("needs-you-review-plan"));
		expect(mocks.navigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/crew",
			params: { projectId: "ao-demo" },
			search: { job: "job-dark" },
		});

		fireEvent.click(screen.getByTestId("needs-you-approve-plan"));
		await waitFor(() => {
			expect(crewClient.approvePlan).toHaveBeenCalledWith("job-dark");
		});
	});

	it("opens the unified session menu and confirms archive before archiving", async () => {
		const workspaces: WorkspaceSummary[] = [
			{
				id: "ao-demo",
				name: "ao-demo",
				path: "/repos/ao-demo",
				sessions: [
					makeSession({
						id: "s-review",
						title: "Tidy the settings page",
						status: "review_pending",
						displayStatus: "Awaiting review",
						kanbanColumn: "needs_review",
					}),
				],
			},
		];

		renderPage({ workspaces });

		const trigger = screen.getByTestId("needs-you-menu-trigger-session:s-review");
		fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
		fireEvent.click(trigger);

		const archiveItem = await screen.findByRole("menuitem", { name: /^Archive/ });
		fireEvent.click(archiveItem);

		expect(await screen.findByTestId("archive-confirm-dialog")).toHaveTextContent("Archive Tidy the settings page");
	});

	it("opens a collapsed merge conflict card on click and exposes the unified crew session menu", async () => {
		const workspaces: WorkspaceSummary[] = [
			{
				id: "ao-demo",
				name: "ao-demo",
				path: "/repos/ao-demo",
				sessions: [
					makeSession({
						id: "s-conflict",
						title: "Rebase checkout migration",
						status: "pr_open",
						displayStatus: "Merge conflicts",
						activity: { state: "idle", lastActivityAt: NOW },
						prs: [makePr(214, { mergeability: "conflicting" })],
					}),
				],
			},
		];
		const crewJobsByProject = {
			"ao-demo": [makeCrewJob({ id: "job-dark", projectId: "ao-demo", title: "Dark mode for the editor" })],
		};

		renderPage({ workspaces, crewJobsByProject });

		// Crew plan opens first; merge conflict row sits collapsed below it.
		expect(screen.getByTestId("needs-you-open-card")).toHaveAttribute("data-needs-you-item", "crew-plan:job-dark");

		// Crew menu shows Open crew session, Crew tab, Rename (Archive only appears when finished).
		const crewTrigger = screen.getByTestId("needs-you-menu-trigger-crew-plan:job-dark");
		fireEvent.pointerDown(crewTrigger, { button: 0, ctrlKey: false });
		fireEvent.click(crewTrigger);
		expect(await screen.findByRole("menuitem", { name: /^Open crew session/ })).toBeVisible();
		expect(screen.getByRole("menuitem", { name: /^Crew tab/ })).toBeVisible();
		expect(screen.getByRole("menuitem", { name: /^Rename/ })).toBeVisible();
		expect(screen.queryByRole("menuitem", { name: /^Archive/ })).toBeNull();
		fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

		// Clicking the collapsed merge conflict row expands it in place.
		fireEvent.click(screen.getByTestId("needs-you-expand-session:s-conflict"));
		expect(screen.getByTestId("needs-you-open-card")).toHaveAttribute("data-needs-you-item", "session:s-conflict");
		expect(screen.getByTestId("needs-you-open-conflicts")).toBeVisible();
	});

	it("renders the All clear zero-state when nothing needs you", () => {
		renderPage({
			workspaces: [
				{
					id: "ao-demo",
					name: "ao-demo",
					path: "/repos/ao-demo",
					sessions: [makeSession({ id: "s-idle", title: "Done work", status: "idle" })],
				},
			],
		});

		expect(screen.getByTestId("shell-needs-you")).toHaveAttribute("data-needs-you-count", "0");
		expect(screen.getByTestId("needs-you-empty")).toHaveTextContent("All clear");
		expect(screen.getByTestId("needs-you-readout")).toHaveTextContent("All clear");
	});
});
