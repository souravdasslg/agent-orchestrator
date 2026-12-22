import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { conversationQueryKey } from "../../hooks/useConversation";
import { editorHandoffQueryKey } from "../../hooks/useEditorHandoff";
import { appI18n } from "../../i18n";
import { useUiStore } from "../../stores/ui-store";
import type { CrewJob, CrewMember } from "../../types/crew";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { TooltipProvider } from "../ui/tooltip";
import {
	CrewSessionHeader,
	deriveCrewHeaderStatus,
	deriveSessionHeaderStatus,
	SessionHeader,
	type SessionHeaderInterfaceSwitch,
} from "./SessionHeader";

const { mockNavigate, mockRouterBack, mockOpenPR, mockOpenEditor, mockRenameJob, mockArchiveJob, mockSeatOf } = vi.hoisted(() => ({
	mockNavigate: vi.fn(),
	mockRouterBack: vi.fn(),
	mockOpenPR: vi.fn(),
	mockOpenEditor: vi.fn(async (_input?: unknown) => ({ id: "cursor", name: "Cursor", kind: "editor" })),
	mockRenameJob: vi.fn(),
	mockArchiveJob: vi.fn(),
	mockSeatOf: vi.fn((_sessionId: string | undefined): unknown => undefined),
}));

vi.mock("../crew/CrewSessionTab", async (importOriginal) => ({
	...(await importOriginal<typeof import("../crew/CrewSessionTab")>()),
	useCrewSessionInfo: (sessionId: string | undefined) => mockSeatOf(sessionId),
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => mockNavigate,
	useRouter: () => ({
		history: { canGoBack: () => true, back: mockRouterBack },
		navigate: mockNavigate,
		state: { location: { pathname: "/projects/ao-demo/sessions/sess-1" } },
	}),
}));

vi.mock("../../lib/pr-tabs", () => ({
	openPR: (...args: unknown[]) => mockOpenPR(...args),
}));

vi.mock("../../lib/bridge", () => ({
	aoBridge: {
		editorHandoff: {
			getState: async () => ({
				workspaceAvailable: true,
				preferredEditorId: "cursor",
				targets: [
					{ id: "cursor", name: "Cursor", kind: "editor" },
					{ id: "file-manager", name: "Finder", kind: "file_manager" },
				],
			}),
			open: (input: unknown) => mockOpenEditor(input),
			copyWorkspacePath: async () => undefined,
		},
		clipboard: { writeText: async () => undefined },
		app: {
			openExternal: async () => undefined,
			onShortcut: () => () => undefined,
			setMenuAvailability: () => undefined,
			onMenuAction: () => () => undefined,
		},
	},
}));

vi.mock("../../hooks/useCrew", () => ({
	useRenameCrewJob: () => ({ mutate: mockRenameJob }),
	useArchiveCrewJob: () => ({ mutate: mockArchiveJob }),
}));

vi.mock("../../hooks/useCloudGate", () => ({ useCloudGate: () => ({ cloudEnabled: false }) }));
vi.mock("../../hooks/useCanResumeAgent", () => ({ useCanResumeAgent: () => false, resumeAgentOnOpen: vi.fn() }));
vi.mock("../../hooks/useCanMoveSessionHere", () => ({ useCanMoveSessionHere: () => false }));
vi.mock("../../lib/leave-share", () => ({ useLeaveShareSupported: () => false }));
vi.mock("../SessionForkControls", () => ({
	useForkSessionFromMenu: () => vi.fn(),
	useSessionForkOptions: () => ({ data: { allowed: true } }),
}));

function makeSession(overrides: Partial<WorkspaceSession> = {}): WorkspaceSession {
	return {
		id: "sess-1",
		workspaceId: "ao-demo",
		workspaceName: "ao-demo",
		title: "Fix login redirect",
		provider: "claude-code",
		kind: "worker",
		mode: "chat",
		branch: "fix/login-redirect",
		status: "working",
		activity: { state: "active", lastActivityAt: "2026-12-10T10:00:00Z" },
		createdAt: "2026-12-10T09:50:00Z",
		updatedAt: "2026-12-10T10:00:00Z",
		prs: [
			{
				number: 142,
				url: "https://github.com/example/ao-demo/pull/142",
				state: "open",
				ci: "passing",
				review: "none",
				mergeability: "clean",
				reviewComments: false,
				updatedAt: "2026-12-10T10:00:00Z",
			},
		],
		...overrides,
	};
}

const sampleWorkspace: WorkspaceSummary = {
	id: "ao-demo",
	name: "ao-demo",
	path: "/repos/ao-demo",
	kind: "single_repo",
	type: "main",
	sessions: [],
};

function makeClient(model?: string) {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	qc.setQueryData(editorHandoffQueryKey("sess-1"), {
		workspaceAvailable: true,
		preferredEditorId: "cursor",
		targets: [
			{ id: "cursor", name: "Cursor", kind: "editor" },
			{ id: "file-manager", name: "Finder", kind: "file_manager" },
		],
	});
	if (model) {
		qc.setQueryData(conversationQueryKey("sess-1"), {
			pages: [{ settings: { model } }],
			pageParams: [undefined],
		});
	}
	return qc;
}

function renderWithClient(ui: ReactNode, qc = makeClient()) {
	return render(
		<QueryClientProvider client={qc}>
			<TooltipProvider>{ui}</TooltipProvider>
		</QueryClientProvider>,
	);
}

beforeEach(() => {
	mockNavigate.mockReset();
	mockRouterBack.mockReset();
	mockOpenPR.mockReset();
	mockOpenEditor.mockReset();
	mockRenameJob.mockReset();
	mockArchiveJob.mockReset();
	mockSeatOf.mockReset();
	useUiStore.setState({ inspectorSessions: {} });
});

afterEach(() => {
	cleanup();
});

describe("deriveSessionHeaderStatus", () => {
	const t = appI18n.t.bind(appI18n);

	it("classifies session statuses with Builder HQ vocabulary", () => {
		expect(deriveSessionHeaderStatus(makeSession(), t)).toEqual({
			tone: "accent",
			glyph: "spin",
			label: "Working",
			showAge: true,
		});
		expect(
			deriveSessionHeaderStatus(
				makeSession({ status: "needs_input", activity: { state: "waiting_input", lastActivityAt: "2026-12-10T10:00:00Z" } }),
				t,
			),
		).toEqual({
			tone: "warn",
			glyph: "question",
			label: "Needs you",
			showAge: false,
		});
		expect(
			deriveSessionHeaderStatus(
				makeSession({
					status: "ci_failed",
					displayStatus: "CI failing",
					autoInjectCI: false,
					activity: { state: "idle", lastActivityAt: "2026-12-10T10:00:00Z" },
				}),
				t,
			),
		).toEqual({
			tone: "hot",
			glyph: "fail",
			label: "Checks failed",
			showAge: true,
		});
		expect(
			deriveSessionHeaderStatus(
				makeSession({
					status: "approved",
					displayStatus: "Approved",
					kanbanColumn: "ready",
					activity: { state: "idle", lastActivityAt: "2026-12-10T10:00:00Z" },
				}),
				t,
			),
		).toEqual({
			tone: "ok",
			glyph: "check",
			label: "Ready to merge",
			showAge: true,
		});
		expect(deriveSessionHeaderStatus(makeSession({ isTerminated: true }), t)).toEqual({
			tone: "muted",
			glyph: "archive",
			label: "Archived",
			showAge: false,
		});
	});
});

describe("deriveCrewHeaderStatus", () => {
	const t = appI18n.t.bind(appI18n);
	const baseJob: CrewJob = {
		id: "job-1",
		projectId: "ao-demo",
		title: "Dark mode for the editor",
		input: { text: "Add dark mode", links: [] },
		branch: "crew/dark-mode",
		latestSequence: 1,
		phase: "awaiting_approval",
		seats: [{ memberId: "captain", state: "waiting", waiting: { kind: "approval" } }],
		tasks: [],
		createdAt: "2026-12-10T09:50:00Z",
		updatedAt: "2026-12-10T10:00:00Z",
	};

	it("classifies awaiting approval, waiting input, and running crew sessions", () => {
		expect(deriveCrewHeaderStatus(baseJob, t)).toEqual({
			tone: "warn",
			glyph: "question",
			label: "Plan needs your yes",
			showAge: false,
		});
		expect(
			deriveCrewHeaderStatus(
				{ ...baseJob, phase: "running", seats: [{ memberId: "builder", state: "idle" }] },
				t,
			),
		).toEqual({
			tone: "muted",
			glyph: "none",
			label: "Idle",
			showAge: true,
		});
		expect(
			deriveCrewHeaderStatus(
				{ ...baseJob, phase: "running", pausedAt: "2026-12-10T10:05:00Z", seats: [{ memberId: "builder", state: "idle" }] },
				t,
			),
		).toEqual({
			tone: "muted",
			glyph: "none",
			label: "Paused",
			showAge: false,
		});
		expect(
			deriveCrewHeaderStatus(
				{ ...baseJob, phase: "running", seats: [{ memberId: "builder", state: "waiting", waiting: { kind: "input" } }] },
				t,
			),
		).toEqual({
			tone: "warn",
			glyph: "question",
			label: "Needs you",
			showAge: false,
		});
		expect(
			deriveCrewHeaderStatus({ ...baseJob, phase: "running", seats: [{ memberId: "builder", state: "working" }] }, t),
		).toEqual({
			tone: "accent",
			glyph: "spin",
			label: "Working",
			showAge: true,
		});
		expect(
			deriveCrewHeaderStatus(
				{
					...baseJob,
					phase: "running",
					seats: [{ memberId: "builder", state: "working" }],
					tasks: [
						{ id: "t1", jobId: "job-1", title: "Palette", state: "done", updatedAt: "2026-12-10T10:00:00Z" },
						{ id: "t2", jobId: "job-1", title: "Theme", state: "in_progress", updatedAt: "2026-12-10T10:00:00Z" },
						{ id: "t3", jobId: "job-1", title: "Tests", state: "pending", updatedAt: "2026-12-10T10:00:00Z" },
						{ id: "t4", jobId: "job-1", title: "Review", state: "pending", updatedAt: "2026-12-10T10:00:00Z" },
					],
				},
				t,
			),
		).toEqual({
			tone: "accent",
			glyph: "spin",
			label: "Working · 1 of 4 tasks",
			showAge: false,
		});
	});
});

describe("deriveCrewHeaderStatus of a job that was paused", () => {
	const t = appI18n.t.bind(appI18n);
	const job = {
		id: "job-1", projectId: "ao-demo", title: "Dark mode", input: { text: "Dark mode", links: [] }, branch: "crew/dark-mode", latestSequence: 1,
		phase: "running", pausedAt: "2026-12-10T10:05:00Z", seats: [{ memberId: "builder", state: "idle" }], tasks: [],
		createdAt: "2026-12-10T09:50:00Z", updatedAt: "2026-12-10T10:00:00Z",
	} as CrewJob;

	it("goes by the phase once the job is closed", () => {
		expect(deriveCrewHeaderStatus(job, t).label).toBe("Paused");
		expect(deriveCrewHeaderStatus({ ...job, phase: "cancelled" }, t).label).toBe("Idle");
		expect(deriveCrewHeaderStatus({ ...job, phase: "done" }, t).label).toBe("Ready to merge");
		const asking: CrewJob["seats"] = [{ memberId: "builder", state: "waiting", waiting: { kind: "input" } }];
		expect(deriveCrewHeaderStatus({ ...job, phase: "cancelled", seats: asking }, t).label).toBe("Idle");
	});

	it("offers Pause again beside Resume while a member of it still runs", () => {
		const show = (seatsWorking: boolean) => {
			cleanup();
			renderWithClient(
				<CrewSessionHeader job={job} projectName="ao-demo" members={[]} inspectorOpen onToggleInspector={vi.fn()} onPause={vi.fn()} onResume={vi.fn()} seatsWorking={seatsWorking} />,
			);
			return [screen.queryByTestId("crew-header-pause"), screen.queryByTestId("crew-header-resume")].map(Boolean);
		};
		expect(show(true)).toEqual([true, true]);
		expect(show(false)).toEqual([false, true]);
	});
});

describe("SessionHeader", () => {
	it("renders breadcrumb, title, meta row (with cached model when present), PR link, live mode toggle, editor button, session menu, and Details toggle", async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });
		const onSwitch = vi.fn();
		const onToggleInspector = vi.fn();
		const interfaceSwitch: SessionHeaderInterfaceSwitch = {
			renderedMode: "chat",
			switchAction: { disabled: false, run: onSwitch },
		};
		useUiStore.setState({ inspectorSessions: { "sess-1": { isOpen: true, view: "summary" } } });

		renderWithClient(
			<SessionHeader
				session={makeSession()}
				workspace={sampleWorkspace}
				uiSessionId="sess-1"
				interfaceSwitch={interfaceSwitch}
				hasInspector
				onToggleInspector={onToggleInspector}
			/>,
			makeClient("opus-5.5"),
		);

		expect(screen.getByTestId("session-crumb-parent")).toHaveTextContent("ao-demo");
		expect(screen.getByTestId("session-header-title")).toHaveTextContent("Fix login redirect");
		expect(screen.getByTestId("session-header-agent")).toHaveTextContent("Claude Code");
		expect(screen.getByTestId("session-header-model")).toHaveTextContent("opus-5.5");
		expect(screen.getByTestId("session-header-branch")).toHaveTextContent("fix/login-redirect");
		expect(screen.getByTestId("session-header-pr")).toHaveTextContent("#142");
		expect(screen.getByTestId("session-header-status")).toHaveTextContent("Working");

		fireEvent.click(screen.getByTestId("session-header-pr"));
		expect(mockOpenPR).toHaveBeenCalledWith("sess-1", "https://github.com/example/ao-demo/pull/142");

		expect(screen.getByTestId("session-mode-chat")).toHaveAttribute("aria-pressed", "true");
		expect(screen.getByTestId("session-mode-terminal")).toHaveAttribute("aria-pressed", "false");
		fireEvent.click(screen.getByTestId("session-mode-terminal"));
		expect(onSwitch).toHaveBeenCalledOnce();

		const openEditorBtn = await screen.findByTestId("session-header-open-editor");
		expect(openEditorBtn).toHaveTextContent("Open in Cursor");
		await user.click(openEditorBtn);
		expect(mockOpenEditor).toHaveBeenCalledWith({ sessionId: "sess-1" });

		const detailsBtn = screen.getByTestId("session-header-details-toggle");
		expect(detailsBtn).toHaveTextContent("Details");
		expect(detailsBtn).toHaveAttribute("aria-pressed", "true");
		await user.click(detailsBtn);
		expect(onToggleInspector).toHaveBeenCalledOnce();

		await user.click(screen.getByTestId("session-header-menu-trigger"));
		const openItem = await screen.findByRole("menuitem", { name: "Open" });
		expect(openItem).toHaveAttribute("data-disabled");
		expect(openItem).toHaveAttribute("title", "You’re on this session");
	});

	it("names an ordinary session's model as before, and a crew member's as its agent reports it", () => {
		const client = makeClient("claude-opus-5-5");
		client.setQueryData(conversationQueryKey("sess-1"), {
			pages: [{ settings: { model: "claude-opus-5-5", reasoningEffort: "high" }, observedModel: "claude-opus-5-6", observedEffort: "xhigh", observedModelAt: "2026-12-22T09:00:00Z" }],
			pageParams: [undefined],
		});
		const header = <SessionHeader session={makeSession()} workspace={sampleWorkspace} uiSessionId="sess-1" />;
		renderWithClient(header, client);
		expect(screen.getByTestId("session-header-model").textContent).toBe("claude-opus-5-5");
		cleanup();
		mockSeatOf.mockReturnValue({});
		renderWithClient(header, client);
		expect(mockSeatOf).toHaveBeenCalledWith("sess-1");
		expect(screen.getByTestId("session-header-model").textContent).toBe("Opus 5.6 · Extra high");
	});

	it("omits model segment when conversation cache carries no model", () => {
		renderWithClient(
			<SessionHeader
				session={makeSession({ mode: "tui" })}
				workspace={sampleWorkspace}
				uiSessionId="sess-1"
				interfaceSwitch={{ renderedMode: "tui" }}
			/>,
			makeClient(),
		);
		expect(screen.queryByTestId("session-header-model")).toBeNull();
		expect(screen.getByTestId("session-mode-terminal")).toHaveAttribute("aria-pressed", "true");
		expect(screen.getByTestId("session-mode-chat")).toBeDisabled();
	});

	it("renders archived banner under the header for archived sessions", () => {
		renderWithClient(
			<SessionHeader
				session={makeSession({
					isTerminated: true,
					status: "terminated",
					kanbanColumn: "archive",
					prs: [
						{
							number: 142,
							url: "https://github.com/example/ao-demo/pull/142",
							state: "merged",
							ci: "passing",
							review: "approved",
							mergeability: "clean",
							reviewComments: false,
							updatedAt: "2026-12-10T15:03:00Z",
						},
					],
				})}
				workspace={sampleWorkspace}
				uiSessionId="sess-1"
			/>,
			makeClient(),
		);
		expect(screen.getByTestId("session-header-status")).toHaveTextContent("Archived");
		expect(screen.getByTestId("session-archived-banner")).toBeInTheDocument();
		expect(screen.getByTestId("session-archived-banner-message")).toHaveTextContent("Archived when #142 merged");
	});

	it("stops a running chat turn on first Escape and navigates back on second Escape", () => {
		const onStop = vi.fn();
		const { rerender } = renderWithClient(
			<div>
				<SessionHeader session={makeSession()} workspace={sampleWorkspace} uiSessionId="sess-1" />
				<div data-chat-find-scope="">
					<button type="button" data-telemetry-id="composer.stop" onClick={onStop}>
						Stop turn
					</button>
				</div>
			</div>,
			makeClient(),
		);

		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(onStop).toHaveBeenCalledTimes(1);
		expect(mockRouterBack).not.toHaveBeenCalled();

		rerender(
			<QueryClientProvider client={makeClient()}>
				<TooltipProvider>
					<div>
						<SessionHeader session={makeSession()} workspace={sampleWorkspace} uiSessionId="sess-1" />
						<div data-chat-find-scope="" />
					</div>
				</TooltipProvider>
			</QueryClientProvider>,
		);

		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(mockRouterBack).toHaveBeenCalledTimes(1);
	});
});

describe("CrewSessionHeader", () => {
	const job: CrewJob = {
		id: "job-1",
		projectId: "ao-demo",
		title: "Dark mode for the editor",
		input: { text: "Add dark mode", links: [] },
		branch: "crew/dark-mode",
		latestSequence: 1,
		phase: "awaiting_approval",
		seats: [
			{ memberId: "captain", state: "waiting", waiting: { kind: "approval" } },
			{ memberId: "builder", state: "idle" },
		],
		tasks: [],
		createdAt: "2026-12-10T09:50:00Z",
		updatedAt: "2026-12-10T10:00:00Z",
	};
	const members: CrewMember[] = [
		{ id: "captain", name: "Captain", role: "captain", look: "captain", description: "Plans", instructions: "", callWhen: [], access: "reads" },
		{ id: "builder", name: "Builder", role: "member", look: "builder", description: "Builds", instructions: "", callWhen: [], access: "writes" },
	];

	it("renders crew header without Chat | Terminal toggle and opens Crew session menu", async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });
		const onToggleInspector = vi.fn();

		renderWithClient(
			<CrewSessionHeader
				job={job}
				projectName="ao-demo"
				members={members}
				ownerSession={makeSession({ id: "sess-1", branch: "crew/dark-mode" })}
				inspectorOpen
				onToggleInspector={onToggleInspector}
			/>,
		);

		expect(screen.getByTestId("session-crumb-parent")).toHaveTextContent("ao-demo");
		expect(screen.getByTestId("session-header-title")).toHaveTextContent("Dark mode for the editor");
		expect(screen.getByTestId("session-header-agent")).toHaveTextContent("Crew · 2");
		expect(screen.getByTestId("session-header-branch")).toHaveTextContent("crew/dark-mode");
		expect(screen.getByTestId("session-header-status")).toHaveTextContent("Plan needs your yes");
		expect(screen.queryByTestId("session-mode-toggle")).toBeNull();

		await user.click(screen.getByTestId("session-header-details-toggle"));
		expect(onToggleInspector).toHaveBeenCalledOnce();

		await user.click(screen.getByTestId("session-header-menu-trigger"));
		const openCrewItem = await screen.findByRole("menuitem", { name: "Open crew session" });
		expect(openCrewItem).toHaveAttribute("data-disabled");
		await user.click(screen.getByRole("menuitem", { name: "Crew tab" }));
		expect(mockNavigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/crew/manage",
			params: { projectId: "ao-demo" },
		});
	});

	it("shows job.branch even when ownerSession has not attached yet", () => {
		renderWithClient(
			<CrewSessionHeader
				job={job}
				projectName="ao-demo"
				members={members}
				inspectorOpen
				onToggleInspector={vi.fn()}
			/>,
		);
		expect(screen.getByTestId("session-header-branch")).toHaveTextContent("crew/dark-mode");
	});
});
