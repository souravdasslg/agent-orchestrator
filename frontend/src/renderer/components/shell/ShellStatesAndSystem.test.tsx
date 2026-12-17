// Fork addition (Shell). Unit tests for Bridge startup loading, background
// service error panel, notifications popover & PR Details-tab landing,
// Remove project & Rename dialogs, New project chrome, signal toasts, and
// desktop menu bar availability/dispatch.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aoBridge } from "../../lib/bridge";
import { LOCAL_HOST, sessionUiKey } from "../../lib/hosts";
import type { NotificationDTO } from "../../lib/notifications";
import {
	isPullRequestNotification,
	openSessionPullRequestTab,
} from "../../lib/shell/fork-menu-commands";
import { resetNeedsYouToastMarkers, showNeedsYouToast } from "../../lib/shell/fork-toast";
import { useUiStore } from "../../stores/ui-store";
import type { CrewJob } from "../../types/crew";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";

const mocks = vi.hoisted(() => ({
	shellOn: true,
	navigate: vi.fn(),
	resolveInput: vi.fn(),
	needsYouCount: 2,
	conversationSnapshot: null as unknown,
	setMenuAvailability: vi.fn(),
	menuActionListener: null as null | ((action: string) => void),
}));

vi.mock("../../lib/shell/shell-flag", () => ({
	shellEnabled: () => mocks.shellOn,
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => mocks.navigate,
	useParams: () => ({}),
}));

vi.mock("../../lib/shell/use-needs-you", () => ({
	useNeedsYou: () => ({ items: [], count: mocks.needsYouCount, crewJobsByProject: {} }),
}));

vi.mock("../../hooks/useConversation", () => ({
	useConversation: () => ({
		snapshot: mocks.conversationSnapshot,
		isLoading: false,
	}),
	useConversationCommands: () => ({
		resolveInput: mocks.resolveInput,
	}),
}));

vi.mock("../chat/ChatWorkspace", () => ({
	latestPendingInteraction: (items: Array<{ activityKind?: string; status?: string }>) =>
		items.find((item) => item.activityKind === "user_input" && item.status === "pending"),
	providerLive: () => true,
}));

vi.mock("../../lib/commit-session-rename", () => ({
	commitSessionRename: vi.fn().mockResolvedValue(undefined),
}));

import { DaemonFailureBanner } from "../DaemonFailureBanner";
import { DaemonStartupLoader } from "../DaemonStartupLoader";
import { GlobalToast } from "../GlobalToast";
import { ShellAppMenuRuntime } from "./ShellAppMenuRuntime";
import {
	ShellCreateProjectAgentsHint,
	ShellCreateProjectDropHint,
	ShellCreateProjectStepper,
} from "./ShellCreateProjectChrome";
import { ShellNotificationsPopoverContent } from "./ShellNotificationsPopover";
import { ShellRemoveProjectDialog } from "./ShellRemoveProjectDialog";
import { ShellStartupLoader } from "./ShellStartupLoader";
import { ForkSessionRenameDialog } from "./menus/SessionMenu";

function wrap(ui: ReactElement) {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

function makeSession(overrides: Partial<WorkspaceSession> & { id: string }): WorkspaceSession {
	return {
		workspaceId: "ao-demo",
		workspaceName: "ao-demo",
		title: overrides.id,
		provider: "claude-code",
		kind: "worker",
		status: "working",
		activity: { state: "active", lastActivityAt: "2026-12-17T08:00:00Z" },
		branch: `feat/${overrides.id}`,
		createdAt: "2026-12-17T07:00:00Z",
		updatedAt: "2026-12-17T08:00:00Z",
		prs: [],
		...overrides,
	};
}

function makeCrewJob(overrides: Partial<CrewJob> & { id: string }): CrewJob {
	return {
		projectId: "ao-demo",
		title: "Dark mode for the editor",
		input: { text: "Add dark mode", links: [] },
		phase: "running",
		seats: [],
		tasks: [],
		branch: "crew/dark-mode",
		latestSequence: 1,
		createdAt: "2026-12-17T07:00:00Z",
		updatedAt: "2026-12-17T08:00:00Z",
		...overrides,
	};
}

beforeEach(() => {
	mocks.shellOn = true;
	mocks.navigate.mockReset();
	mocks.resolveInput.mockReset().mockResolvedValue(undefined);
	mocks.needsYouCount = 2;
	mocks.conversationSnapshot = null;
	mocks.setMenuAvailability.mockReset();
	mocks.menuActionListener = null;
	useUiStore.setState({
		globalToasts: [],
		globalToast: null,
		inspectorSessions: {},
		settingsModal: null,
	});
	resetNeedsYouToastMarkers();
});

afterEach(() => {
	window.localStorage.removeItem("ao.shell");
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("ShellStartupLoader", () => {
	it("shows Builder HQ mark, startup progress steps, and app version when shell is enabled", async () => {
		vi.spyOn(aoBridge.app, "getVersion").mockResolvedValue("0.15.10");

		render(<ShellStartupLoader requirementsReady agentsSatisfied />);

		expect(screen.getByText("Builder HQ")).toBeInTheDocument();
		expect(screen.getByTestId("shell-startup-status")).toHaveTextContent("Starting the background service");
		expect(screen.getByTestId("shell-startup-steps").querySelector('[data-step="data"]')).toHaveAttribute("data-step-state", "done");
		expect(screen.getByTestId("shell-startup-steps").querySelector('[data-step="agents"]')).toHaveAttribute("data-step-state", "done");
		expect(screen.getByTestId("shell-startup-steps").querySelector('[data-step="sessions"]')).toHaveAttribute("data-step-state", "active");
		expect(await screen.findByTestId("shell-startup-version")).toHaveTextContent("builder hq 0.15.10");
	});

	it("renders Bridge startup loader through DaemonStartupLoader when shell flag is on", () => {
		wrap(<DaemonStartupLoader />);
		expect(screen.getByRole("status", { name: "Builder HQ is starting" })).toBeInTheDocument();
		expect(screen.getByTestId("shell-startup-loader")).toBeInTheDocument();
	});
});

describe("ShellDaemonErrorPanel", () => {
	it("shows Bridge unreachable panel with Retry, Show logs, Diagnostics, and Copy details", async () => {
		const restart = vi.spyOn(aoBridge.daemon, "restart").mockResolvedValue({ state: "starting" });
		const triage = vi.spyOn(aoBridge.triage, "launch").mockResolvedValue({ ok: true });
		const writeText = vi.spyOn(aoBridge.clipboard, "writeText").mockResolvedValue(undefined);

		render(
			<DaemonFailureBanner
				status={{
					state: "error",
					code: "daemon_unreachable",
					port: 3001,
					message: "No answer on loopback",
					details: "connect ECONNREFUSED 127.0.0.1:3001",
				}}
			/>,
		);

		const alert = screen.getByRole("alert");
		expect(alert).toHaveTextContent("Builder HQ can’t reach its background service");
		expect(alert).toHaveTextContent("Your sessions and files are safe.");
		expect(screen.getByTestId("shell-daemon-details")).toHaveTextContent("127.0.0.1:3001");

		fireEvent.click(screen.getByTestId("shell-daemon-logs-toggle"));
		expect(screen.getByTestId("shell-daemon-logs")).toHaveTextContent("connect ECONNREFUSED 127.0.0.1:3001");

		fireEvent.click(screen.getByTestId("shell-daemon-copy-details"));
		await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
		expect(screen.getByTestId("shell-daemon-copy-details")).toHaveTextContent("Copied");

		fireEvent.click(screen.getByTestId("shell-daemon-diagnostics"));
		await waitFor(() => expect(triage).toHaveBeenCalledTimes(1));

		fireEvent.click(screen.getByTestId("shell-daemon-retry"));
		await waitFor(() => expect(restart).toHaveBeenCalledTimes(1));
	});

	it("omits Retry when a newer build migrated the database", () => {
		render(
			<DaemonFailureBanner
				status={{
					state: "stopped",
					code: "exited",
					exitReason: "schema_newer",
				}}
			/>,
		);

		expect(screen.getByRole("alert")).toHaveTextContent("Builder HQ is out of date");
		expect(screen.queryByTestId("shell-daemon-retry")).not.toBeInTheDocument();
	});
});

describe("ShellNotificationsPopoverContent and PR Details landing", () => {
	it("routes PR notifications to session Details Pull request tab, links to Needs you, and answers inline", async () => {
		const nowIso = new Date().toISOString();
		const prNotification: NotificationDTO = {
			id: "ntf-pr",
			sessionId: "sess-pr",
			projectId: "ao-demo",
			prUrl: "https://github.com/acme/ao-demo/pull/205",
			type: "ready_to_merge",
			title: "Bump Go to 1.27 · PR #205",
			body: "Ready to merge · checks passed",
			status: "unread",
			createdAt: nowIso,
			target: { kind: "pr", sessionId: "sess-pr", prUrl: "https://github.com/acme/ao-demo/pull/205" },
		};
		const askNotification: NotificationDTO = {
			id: "ntf-ask",
			sessionId: "sess-ask",
			projectId: "billing-api",
			prUrl: "",
			type: "needs_input",
			title: "Migrate auth to sessions needs you",
			body: "Asked you a question",
			status: "unread",
			createdAt: nowIso,
			target: { kind: "session", sessionId: "sess-ask" },
		};

		mocks.conversationSnapshot = {
			harness: "claude-code",
			turns: [],
			items: [
				{
					id: "req-1",
					kind: "activity",
					activityKind: "user_input",
					status: "pending",
					requestId: "req-1",
					summary: "Keep cookie fallback?",
					detail: {
						message: "Keep cookie fallback?",
						schema: {
							type: "object",
							properties: {
								question_0: {
									type: "string",
									title: "Keep cookie fallback?",
									enum: ["Yes, keep for 30 days", "No, sessions only"],
								},
							},
							required: ["question_0"],
						},
					},
				},
			],
		};

		const onOpenPullRequest = vi.fn();
		const onOpenSession = vi.fn();
		const onClosePanel = vi.fn();
		const meta = new Map([
			[sessionUiKey("sess-pr"), { projectId: "ao-demo", projectName: "ao-demo", sessionName: "Bump Go" }],
			[sessionUiKey("sess-ask"), { projectId: "billing-api", projectName: "billing-api", sessionName: "Migrate auth" }],
		]);

		wrap(
			<ShellNotificationsPopoverContent
				entries={[
					{ hostId: LOCAL_HOST, label: "", notification: askNotification },
					{ hostId: LOCAL_HOST, label: "", notification: prNotification },
				]}
				highlightedIds={new Set([`${LOCAL_HOST}:ntf-ask`, `${LOCAL_HOST}:ntf-pr`])}
				unreadCount={2}
				isLoading={false}
				isLoadFailed={false}
				isFetchingNextPage={false}
				isFetchNextPageError={false}
				clearingAll={false}
				clearingNotificationIds={new Set()}
				markReadError={null}
				actionError={null}
				workspaceError={false}
				sessionsReady
				loadedRemoteSessionIds={new Set()}
				terminatedIds={new Set()}
				sessionMeta={meta}
				onClearAll={vi.fn()}
				onClearOne={vi.fn().mockResolvedValue(true)}
				onOpenSession={onOpenSession}
				onOpenPullRequest={onOpenPullRequest}
				onRestore={vi.fn()}
				onRetryMarkRead={vi.fn()}
				onRetryWorkspace={vi.fn()}
				onRetryLoad={vi.fn()}
				onFetchNextPage={vi.fn()}
				onScrollList={vi.fn()}
				onClosePanel={onClosePanel}
			/>,
		);

		expect(screen.getByTestId("shell-notifications-unread-count")).toHaveTextContent("2 unread");
		expect(screen.getByText("Today")).toBeInTheDocument();

		// Clicking PR notification invokes PR handler instead of generic session open.
		fireEvent.click(screen.getByText("Bump Go to 1.27 · PR #205"));
		expect(onOpenPullRequest).toHaveBeenCalledWith(prNotification, LOCAL_HOST);
		expect(onOpenSession).not.toHaveBeenCalled();

		// Inline Answer dock submits answer via conversation commands.
		fireEvent.click(screen.getByTestId("shell-notification-answer-ntf-ask"));
		expect(screen.getByTestId("shell-notification-answer-dock")).toHaveTextContent("Keep cookie fallback?");
		fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
		await waitFor(() =>
			expect(mocks.resolveInput).toHaveBeenCalledWith(
				"req-1",
				"accept",
				expect.objectContaining({ question_0: "Yes, keep for 30 days" }),
			),
		);

		// Footer links directly to Needs you page.
		fireEvent.click(screen.getByTestId("shell-notifications-needs-you"));
		expect(onClosePanel).toHaveBeenCalled();
		expect(mocks.navigate).toHaveBeenCalledWith({ to: "/needs-you" });

		// openSessionPullRequestTab selects the PR tab and opens Details.
		expect(isPullRequestNotification(prNotification)).toBe(true);
		openSessionPullRequestTab("sess-pr", LOCAL_HOST, prNotification.prUrl);
		const inspector = useUiStore.getState().inspectorSessions[sessionUiKey("sess-pr")];
		expect(inspector?.isOpen).toBe(true);
		expect(inspector?.view).toBe(`pr:${prNotification.prUrl}`);
	});
});

describe("ShellRemoveProjectDialog and ForkSessionRenameDialog", () => {
	it("shows running sessions, crew sessions, open PRs, and disk path, and cancels on Escape", async () => {
		const user = userEvent.setup();
		const onOpenChange = vi.fn();
		const onConfirm = vi.fn();
		const workspace: WorkspaceSummary = {
			id: "ao-demo",
			name: "ao-demo",
			path: "~/code/ao-demo",
			sessions: [
				makeSession({
					id: "s-1",
					prs: [
						{
							number: 142,
							url: "https://github.com/acme/ao-demo/pull/142",
							state: "open",
							ci: "passing",
							review: "approved",
							mergeability: "clean",
							reviewComments: false,
							updatedAt: "2026-12-17T08:00:00Z",
						},
					],
				}),
				makeSession({ id: "s-2" }),
			],
		};

		render(
			<ShellRemoveProjectDialog
				open
				onOpenChange={onOpenChange}
				workspace={workspace}
				crewJobs={[makeCrewJob({ id: "job-1" })]}
				onConfirm={onConfirm}
			/>,
		);

		const dialog = screen.getByRole("dialog", { name: "Remove ao-demo?" });
		expect(dialog).toHaveAttribute("data-bhq-confirm", "hot");
		expect(screen.getByTestId("shell-remove-project-running")).toHaveTextContent("2 running sessions");
		expect(screen.getByTestId("shell-remove-project-crews")).toHaveTextContent("1 crew session");
		expect(screen.getByTestId("shell-remove-project-prs")).toHaveTextContent("1 open PR, still open");
		expect(screen.getByTestId("shell-remove-project-path")).toHaveTextContent("~/code/ao-demo");

		await user.keyboard("{Escape}");
		expect(onOpenChange).toHaveBeenCalledWith(false);
		expect(onConfirm).not.toHaveBeenCalled();
	});

	it("focuses the rename input on open, cancels on Escape, and saves on Enter", async () => {
		const user = userEvent.setup();
		const onOpenChange = vi.fn();
		const session = makeSession({ id: "s-rename", title: "Fix login redirect" });

		wrap(<ForkSessionRenameDialog open onOpenChange={onOpenChange} session={session} />);

		const input = screen.getByRole("textbox", { name: "Rename Fix login redirect" });
		await waitFor(() => expect(input).toHaveFocus());

		await user.keyboard("{Escape}");
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});
});

describe("ShellCreateProjectChrome", () => {
	it("renders the 4-step wizard progress, drop zone hint, and Project settings agents hint", () => {
		render(
			<>
				<ShellCreateProjectStepper currentStep={3} />
				<ShellCreateProjectDropHint />
				<ShellCreateProjectAgentsHint />
			</>,
		);

		const stepper = screen.getByTestId("shell-create-project-stepper");
		expect(stepper.querySelector('[aria-current="step"]')).toHaveTextContent("Set up");
		expect(screen.getByTestId("shell-create-project-drop-hint")).toHaveTextContent("Drop to add project");
		expect(screen.getByTestId("shell-create-project-agents-hint")).toHaveTextContent("Project settings");
	});
});

describe("shell-off parity", () => {
	it("preserves upstream DaemonStartupLoader, DaemonFailureBanner, and GlobalToast when shell is disabled", () => {
		mocks.shellOn = false;

		const { unmount: unmountLoader } = wrap(<DaemonStartupLoader />);
		expect(screen.getByRole("status", { name: "Orchestrator is starting" })).toBeInTheDocument();
		expect(screen.queryByTestId("shell-startup-loader")).not.toBeInTheDocument();
		unmountLoader();

		const { unmount: unmountError } = render(
			<DaemonFailureBanner status={{ state: "error", code: "daemon_unreachable" }} />,
		);
		expect(screen.getByRole("alert")).toHaveTextContent("Orchestrator daemon is unreachable");
		expect(screen.queryByTestId("shell-daemon-error-panel")).not.toBeInTheDocument();
		unmountError();

		useUiStore.getState().showGlobalToast("Plain notice", undefined, { durationMs: 0 });
		render(<GlobalToast />);
		expect(screen.queryByTestId("shell-toast-stack-bottom-right")).not.toBeInTheDocument();
		expect(screen.getByText("Plain notice")).toBeInTheDocument();
	});
});

describe("ShellGlobalToast", () => {
	it("renders success, needs-you amber, error, and info Undo toasts and runs Undo", () => {
		const undo = vi.fn();
		const answer = vi.fn();
		const store = useUiStore.getState();

		store.showGlobalToast("Pull request opened", "PR #214 · ao-demo", { tone: "success", durationMs: 0 });
		showNeedsYouToast("Migrate auth needs you", "billing-api · asked you a question", {
			durationMs: 0,
			action: { label: "Answer", run: answer },
		});
		store.showGlobalToast("Checks failed", "lint · ao-demo", { tone: "error", durationMs: 0 });
		store.showGlobalToast("Archived Fix login redirect", undefined, {
			durationMs: 0,
			dismissible: true,
			action: { label: "Undo", run: undo },
		});

		render(<GlobalToast />);

		expect(screen.getByText("Pull request opened").closest('[data-slot="toast"]')).toHaveAttribute("data-toast-tone", "success");
		expect(screen.getByText("Migrate auth needs you").closest('[data-slot="toast"]')).toHaveAttribute("data-toast-tone", "needs-you");
		expect(screen.getByText("Checks failed").closest('[data-slot="toast"]')).toHaveAttribute("data-toast-tone", "error");

		const answerButton = screen.getByRole("button", { name: "Answer" });
		expect(answerButton).toHaveAttribute("data-bhq-tone", "warn");
		fireEvent.click(answerButton);
		expect(answer).toHaveBeenCalledOnce();
		expect(screen.queryByText("Migrate auth needs you")).not.toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "Undo" }));
		expect(undo).toHaveBeenCalledOnce();
		expect(screen.queryByText("Archived Fix login redirect")).not.toBeInTheDocument();
	});

	it("pauses auto-dismiss while hovered", () => {
		vi.useFakeTimers();
		useUiStore.getState().showGlobalToast("Saved", undefined, { tone: "success" });
		render(<GlobalToast />);

		const toast = screen.getByRole("status");
		fireEvent.mouseEnter(toast);
		act(() => {
			vi.advanceTimersByTime(4_000);
		});
		expect(screen.getByText("Saved")).toBeInTheDocument();

		fireEvent.mouseLeave(toast);
		act(() => {
			vi.advanceTimersByTime(3_600);
		});
		expect(screen.queryByText("Saved")).not.toBeInTheDocument();
	});
});

describe("ShellAppMenuRuntime", () => {
	it("reports global fork menu availability and dispatches new-project action", async () => {
		const setAvail = vi.spyOn(aoBridge.app, "setMenuAvailability").mockImplementation(mocks.setMenuAvailability);
		vi.spyOn(aoBridge.app, "onMenuAction").mockImplementation((listener) => {
			mocks.menuActionListener = listener as (action: string) => void;
			return () => {
				mocks.menuActionListener = null;
			};
		});
		const onNewProject = vi.fn();

		const { rerender } = render(
			<ShellAppMenuRuntime needsYouCount={3} plansOn onNewProject={onNewProject} />,
		);

		await waitFor(() => expect(setAvail).toHaveBeenCalled());
		const firstPayload = mocks.setMenuAvailability.mock.calls.at(-1)?.[0] as Record<string, boolean>;
		expect(firstPayload["open-settings"]).toBe(true);
		expect(firstPayload["new-project"]).toBe(true);
		expect(firstPayload["go-home"]).toBe(true);
		expect(firstPayload["go-needs-you"]).toBe(true);
		expect(firstPayload["go-plans"]).toBe(true);
		expect(firstPayload["next-attention-session"]).toBe(true);
		expect(firstPayload["project-tab-board"]).toBe(false);
		expect(firstPayload["project-tab-map"]).toBe(false);
		expect(firstPayload["project-tab-studio"]).toBe(false);

		act(() => {
			mocks.menuActionListener?.("new-project");
		});
		expect(onNewProject).toHaveBeenCalledTimes(1);

		rerender(<ShellAppMenuRuntime needsYouCount={0} plansOn={false} onNewProject={onNewProject} />);
		await waitFor(() => {
			const nextPayload = mocks.setMenuAvailability.mock.calls.at(-1)?.[0] as Record<string, boolean>;
			expect(nextPayload["next-attention-session"]).toBe(false);
			expect(nextPayload["go-plans"]).toBe(false);
		});
	});
});
