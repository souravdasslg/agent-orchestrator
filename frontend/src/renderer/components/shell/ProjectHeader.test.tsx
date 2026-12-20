import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSidebarOrderStore } from "../../stores/sidebar-order-store";
import { useUiStore } from "../../stores/ui-store";
import { appShortcutBus } from "../../test/app-shortcut-bus";
import type { CrewJob } from "../../types/crew";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { TooltipProvider } from "../ui/tooltip";
import { ProjectHeader, type ProjectHeaderProps } from "./ProjectHeader";

const {
	mockNavigate,
	mockWorkspaces,
	mockCrewEnabled,
	mockCrewJobs,
	mockOpenOrchestrator,
	mockRemoveProject,
} = vi.hoisted(() => ({
	mockNavigate: vi.fn(),
	mockWorkspaces: { current: [] as WorkspaceSummary[] },
	mockCrewEnabled: vi.fn(() => true),
	mockCrewJobs: { current: [] as CrewJob[] },
	mockOpenOrchestrator: vi.fn(),
	mockRemoveProject: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => mockNavigate,
	useRouter: () => ({
		history: { canGoBack: () => false, back: vi.fn() },
		navigate: mockNavigate,
		state: { location: { pathname: "/projects/ao-demo" } },
	}),
}));

vi.mock("../../hooks/useWorkspaceQuery", () => ({
	useWorkspaceQuery: () => ({ data: mockWorkspaces.current }),
	useRemoteProjectQuery: () => ({ data: undefined }),
}));

vi.mock("../../lib/crew/crew-flag", () => ({
	crewEnabled: () => mockCrewEnabled(),
}));

vi.mock("../../hooks/useCrew", () => ({
	useCrewJobs: () => ({ data: mockCrewJobs.current }),
	useCrewJobsAvailable: () => mockCrewEnabled(),
}));

vi.mock("../../hooks/useProjectOrchestratorAction", () => ({
	useProjectOrchestratorAction: () => ({
		projectId: "ao-demo",
		isSpawning: false,
		isProjectRestarting: false,
		isProvisioning: false,
		spawnError: "",
		canCreateAsTui: false,
		openOrchestrator: mockOpenOrchestrator,
		openNewTask: vi.fn(),
	}),
}));

vi.mock("../../lib/shell-context", () => ({
	useShellMaybe: () => ({
		removeProject: mockRemoveProject,
	}),
}));

vi.mock("../SessionContextMenuItems", () => ({
	useCopyToClipboard: () => vi.fn(),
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
		status: "idle",
		updatedAt: "2026-12-10T10:00:00Z",
		prs: [],
		...overrides,
	};
}

function makeWorkspace(overrides: Partial<WorkspaceSummary> = {}): WorkspaceSummary {
	return {
		id: "ao-demo",
		name: "ao-demo",
		path: "/repos/ao-demo",
		kind: "single_repo",
		type: "main",
		sessions: [
			makeSession({ id: "lead-1", kind: "orchestrator", title: "Lead", status: "idle" }),
			makeSession({ id: "s-run", status: "working", activity: { state: "active", lastActivityAt: "2026-12-10T10:00:00Z" } }),
			makeSession({ id: "s-ask", status: "needs_input", activity: { state: "waiting_input", lastActivityAt: "2026-12-10T10:00:00Z" } }),
			makeSession({ id: "s-ci-off", status: "ci_failed", displayStatus: "CI failing", autoInjectCI: false }),
			makeSession({ id: "s-ci-on", status: "ci_failed", displayStatus: "CI failing", autoInjectCI: true }),
			makeSession({ id: "s-changes", status: "changes_requested", displayStatus: "Changes requested" }),
		],
		...overrides,
	};
}

function renderHeader(props: Partial<ProjectHeaderProps> = {}, wrapper?: (ui: ReactNode) => ReactNode) {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const ui = (
		<QueryClientProvider client={qc}>
			<TooltipProvider>
				<ProjectHeader projectId="ao-demo" activeTab="board" {...props} />
			</TooltipProvider>
		</QueryClientProvider>
	);
	return render(wrapper ? wrapper(ui) : ui);
}

beforeEach(() => {
	mockNavigate.mockReset();
	mockOpenOrchestrator.mockReset();
	mockRemoveProject.mockReset();
	mockCrewEnabled.mockReturnValue(true);
	mockWorkspaces.current = [makeWorkspace()];
	mockCrewJobs.current = [
		{
			id: "job-1",
			projectId: "ao-demo",
			title: "Dark mode for the editor",
			input: { text: "Add dark mode", links: [] },
			branch: "crew/dark-mode",
			latestSequence: 1,
			phase: "awaiting_approval",
			seats: [{ memberId: "captain", state: "waiting", waiting: { kind: "approval" } }],
			tasks: [],
			createdAt: "2026-12-10T10:00:00Z",
			updatedAt: "2026-12-10T10:01:00Z",
		},
	];
	window.localStorage.clear();
	useSidebarOrderStore.setState({ pinnedProjectIds: [] });
	useUiStore.setState({ settingsModal: null, archiveModal: null, newTaskRequest: null });
});

afterEach(() => {
	cleanup();
});

describe("ProjectHeader", () => {
	it("renders full header with readout counts from unified Needs you and all five tabs", () => {
		renderHeader({ activeTab: "board" });

		const header = screen.getByTestId("shell-project-header");
		expect(header).toHaveAttribute("data-project-header-compact", "false");
		expect(screen.getByRole("heading", { level: 1, name: "ao-demo" })).toBeVisible();
		expect(screen.getByTestId("project-header-readout")).toHaveTextContent("5 sessions · 1 running · 3 need you");

		const tabs = screen.getAllByRole("tab").map((el) => el.textContent);
		expect(tabs).toEqual(["Board", "Map", "Studio", "Crew", "Specs", "Settings"]);
		expect(screen.getByRole("tab", { name: "Board" })).toHaveAttribute("aria-selected", "true");
		expect(screen.getByTestId("project-header-lead-button")).toHaveTextContent("Open lead chat");
		expect(screen.getByTestId("project-header-new-session")).toHaveTextContent("New session");
	});

	it("renders compact single-row variant on Map and Studio and when compact is passed", () => {
		const { rerender } = renderHeader({ activeTab: "map" });
		expect(screen.getByTestId("shell-project-header")).toHaveAttribute("data-project-header-compact", "true");
		expect(screen.queryByTestId("project-header-readout")).toBeNull();
		expect(screen.getByRole("tab", { name: "Map" })).toHaveAttribute("aria-selected", "true");

		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		rerender(
			<QueryClientProvider client={qc}>
				<TooltipProvider>
					<ProjectHeader projectId="ao-demo" activeTab="crew" compact />
				</TooltipProvider>
			</QueryClientProvider>,
		);
		expect(screen.getByTestId("shell-project-header")).toHaveAttribute("data-project-header-compact", "true");
		expect(screen.queryByTestId("project-header-readout")).toBeNull();
	});

	it("hides Map, Studio, and Crew when crew is disabled or unavailable for the project", () => {
		mockCrewEnabled.mockReturnValue(false);
		renderHeader({ activeTab: "board" });
		expect(screen.getAllByRole("tab").map((el) => el.textContent)).toEqual(["Board", "Specs", "Settings"]);
	});

	it("navigates on tab click, remembers last tab, and switches tabs via project-tab shortcuts", () => {
		renderHeader({ activeTab: "board" });

		fireEvent.click(screen.getByRole("tab", { name: "Studio" }));
		expect(mockNavigate).toHaveBeenLastCalledWith({ to: "/projects/$projectId/studio", params: { projectId: "ao-demo" } });
		expect(JSON.parse(window.localStorage.getItem("ao.project.last-tab") ?? "{}")).toEqual({ "ao-demo": "studio" });

		appShortcutBus.emit({ id: "project-tab-map" });
		expect(mockNavigate).toHaveBeenLastCalledWith({ to: "/projects/$projectId/map", params: { projectId: "ao-demo" } });

		appShortcutBus.emit({ id: "project-tab-crew" });
		expect(mockNavigate).toHaveBeenLastCalledWith({ to: "/projects/$projectId/crew/manage", params: { projectId: "ao-demo" } });

		appShortcutBus.emit({ id: "project-tab-settings" });
		expect(mockNavigate).toHaveBeenLastCalledWith({ to: "/projects/$projectId/settings", params: { projectId: "ao-demo" } });
	});

	it("opens an existing lead session directly without spawning and asks before starting when no lead runs", async () => {
		const user = userEvent.setup();
		renderHeader({ activeTab: "board" });

		await user.click(screen.getByTestId("project-header-lead-button"));
		expect(mockNavigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/sessions/$sessionId",
			params: { projectId: "ao-demo", sessionId: "lead-1" },
		});
		expect(mockOpenOrchestrator).not.toHaveBeenCalled();

		cleanup();
		mockNavigate.mockReset();
		mockWorkspaces.current = [makeWorkspace({ sessions: [makeSession({ id: "s-1" })] })];

		renderHeader({ activeTab: "board" });
		const startBtn = screen.getByTestId("project-header-lead-button");
		expect(startBtn).toHaveTextContent("Start the lead");

		await user.click(startBtn);
		expect(mockOpenOrchestrator).not.toHaveBeenCalled();
		const dialog = await screen.findByRole("dialog");
		expect(dialog).toBeVisible();

		await user.click(screen.getByRole("button", { name: "Cancel" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(mockOpenOrchestrator).not.toHaveBeenCalled();

		await user.click(startBtn);
		await user.click(await screen.findByRole("button", { name: "Start the lead" }));
		expect(mockOpenOrchestrator).toHaveBeenCalledOnce();
	});

	it("opens the unified project menu and requests New session", async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });
		renderHeader({ activeTab: "board" });

		await user.click(screen.getByTestId("project-header-new-session"));
		expect(useUiStore.getState().newTaskRequest?.projectId).toBe("ao-demo");

		await user.click(screen.getByTestId("project-header-menu-trigger"));
		const menu = await screen.findByRole("menu");
		const labels = Array.from(menu.querySelectorAll('[role="menuitem"]')).map((el) => el.textContent?.trim());
		expect(labels).toEqual([
			"New sessionN",
			"Open lead chatO",
			"BoardB",
			"MapM",
			"StudioS",
			"CrewR",
			"Archive",
			"Copy path",
			"Pin to top",
			"Project settings,",
			"Remove project",
		]);
	});
});
