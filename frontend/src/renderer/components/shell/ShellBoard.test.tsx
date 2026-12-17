// Fork addition (Shell): integration and shell-off parity tests for the Project Board tab and empty project board.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toKanbanColumn } from "@aoagents/product-ui";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CrewClientContext } from "../../lib/crew/crew-client";
import { createCrewFake } from "../../lib/crew/crew-fake";
import { useUiStore } from "../../stores/ui-store";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { CrewBoardCard } from "../crew/CrewBoardCard";
import { SessionsBoard } from "../SessionsBoard";
import { TooltipProvider } from "../ui/tooltip";

const {
	mockShellEnabled,
	mockCrewEnabled,
	mockNavigate,
	mockWorkspaces,
} = vi.hoisted(() => ({
	mockShellEnabled: vi.fn(() => true),
	mockCrewEnabled: vi.fn(() => true),
	mockNavigate: vi.fn(),
	mockWorkspaces: { current: [] as WorkspaceSummary[] },
}));

vi.mock("../../lib/shell/shell-flag", () => ({
	shellEnabled: () => mockShellEnabled(),
}));

vi.mock("../../lib/crew/crew-flag", () => ({
	crewEnabled: () => mockCrewEnabled(),
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => mockNavigate,
	useRouter: () => ({
		history: { canGoBack: () => false, back: vi.fn() },
		navigate: mockNavigate,
		state: { location: { pathname: "/projects/ao-demo" } },
		subscribe: () => () => {},
	}),
}));

vi.mock("../../hooks/useWorkspaceQuery", () => ({
	workspaceQueryKey: ["workspaces"],
	workspaceQueryOptions: { queryKey: ["workspaces"], queryFn: async () => mockWorkspaces.current },
	remoteWorkspaceQueryKey: (hostId: string) => ["remote-workspaces", hostId],
	workspaceQueryKeyForHost: (hostId?: string) => (hostId ? ["remote-workspaces", hostId] : ["workspaces"]),
	cloudSessionsQueryKey: ["cloud-sessions"],
	useWorkspaceQuery: () => ({ data: mockWorkspaces.current, isSuccess: true, isError: false }),
	useRemoteProjectQuery: () => ({ data: undefined, isError: false, isSuccess: false }),
	useRemoteHostWorkspacesQuery: () => ({ data: undefined, isError: false, isSuccess: false }),
	useCloudProjectsQuery: () => ({ data: undefined }),
	useWorkspaceScope: (projectId?: string) => ({
		data: { project: mockWorkspaces.current.find((ws) => ws.id === projectId) },
	}),
}));

vi.mock("../../hooks/useSessionMemory", () => ({
	useDiagnosticsEnabled: () => false,
	usePressureState: () => undefined,
	useSessionMemory: () => ({ data: undefined, isError: false }),
}));

vi.mock("../../hooks/useCloudOffering", () => ({
	useCloudOffering: () => ({ defaultProvider: "coder" }),
}));

vi.mock("../../hooks/useSessionParticipants", () => ({
	useSessionParticipants: () => new Map(),
}));

vi.mock("../../hooks/useTeamsEnabled", () => ({
	useTeamsEnabled: () => false,
}));

vi.mock("../../hooks/useSystemRequirementsGate", () => ({
	useSystemRequirementsGate: () => ({
		blocked: false,
		checking: false,
		ready: true,
		requirements: [],
		requirementsBlocked: false,
		probeFailed: false,
	}),
}));

vi.mock("../ProjectImportOffer", () => ({
	ProjectImportOffer: () => null,
}));

vi.mock("../SessionContextMenuItems", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../SessionContextMenuItems")>();
	return {
		...actual,
		useCopyToClipboard: () => vi.fn(),
	};
});

function makeSession(overrides: Partial<WorkspaceSession> & { id: string; title: string }): WorkspaceSession {
	const status = overrides.status ?? "idle";
	return {
		workspaceId: "ao-demo",
		workspaceName: "ao-demo",
		provider: "claude-code",
		kind: "worker",
		mode: "chat",
		branch: `feat/${overrides.id}`,
		status,
		kanbanColumn: toKanbanColumn(overrides.kanbanColumn, status),
		updatedAt: "2026-12-10T10:00:00Z",
		prs: [],
		...overrides,
	};
}

function renderShellBoard(
	projectId = "ao-demo",
	scenario: "awaiting" | "running" | "empty" = "empty",
) {
	const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const crewFake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: scenario });
	const view = render(
		<QueryClientProvider client={queryClient}>
			<CrewClientContext.Provider value={crewFake}>
				<TooltipProvider>
					<SessionsBoard projectId={projectId} />
				</TooltipProvider>
			</CrewClientContext.Provider>
		</QueryClientProvider>,
	);
	return { view, crewFake, queryClient };
}

beforeEach(() => {
	mockShellEnabled.mockReturnValue(true);
	mockCrewEnabled.mockReturnValue(true);
	mockNavigate.mockReset();
	mockWorkspaces.current = [];
	useUiStore.setState({ archiveModal: null, newTaskRequest: null, settingsModal: null });
});

afterEach(() => {
	cleanup();
});

describe("SessionsBoard (shell enabled)", () => {
	it("aligns the four lanes with Needs you, hides duplicate Map/Studio buttons, and navigates footer Archive to /archive", async () => {
		mockWorkspaces.current = [
			{
				id: "ao-demo",
				name: "ao-demo",
				path: "/repos/ao-demo",
				kind: "single_repo",
				sessions: [
					makeSession({ id: "s-work", title: "Fix login redirect", status: "working", kanbanColumn: "building", activity: { state: "active", lastActivityAt: "2026-12-10T10:00:00Z" } }),
					makeSession({ id: "s-check", title: "Add rate limit headers", status: "review_pending", displayStatus: "Review scheduled", kanbanColumn: "validating" }),
					makeSession({ id: "s-ci-on", title: "Auto-fixing CI", status: "ci_failed", displayStatus: "CI failing", kanbanColumn: "needs_review", autoInjectCI: true }),
					makeSession({ id: "s-changes", title: "Changes requested PR", status: "changes_requested", displayStatus: "Changes requested", kanbanColumn: "needs_review" }),
					makeSession({ id: "s-ci-off", title: "Cache user avatars", status: "ci_failed", displayStatus: "CI failing", kanbanColumn: "needs_review", autoInjectCI: false }),
					makeSession({ id: "s-review", title: "Tidy the settings page", status: "review_pending", displayStatus: "Awaiting review", kanbanColumn: "needs_review" }),
					makeSession({ id: "s-ready", title: "Bump Go to 1.27", status: "approved", displayStatus: "Approved", kanbanColumn: "ready" }),
					makeSession({ id: "s-archived-1", title: "Old task", status: "terminated", isTerminated: true, kanbanColumn: "archive" }),
					makeSession({ id: "s-archived-2", title: "Older task", status: "terminated", isTerminated: true, kanbanColumn: "archive" }),
				],
			},
		];

		renderShellBoard("ao-demo", "awaiting");

		expect(screen.getByTestId("shell-project-header")).toBeInTheDocument();
		expect(screen.queryByTestId("board-topbar-label")).toBeNull();
		expect(screen.queryByTestId("map-button")).toBeNull();
		expect(screen.queryByTestId("studio-button")).toBeNull();
		expect(screen.getByRole("searchbox", { name: "Filter board" })).toBeInTheDocument();

		const working = screen.getByRole("region", { name: "Working sessions" });
		const checking = screen.getByRole("region", { name: "Checking sessions" });
		const yourTurn = screen.getByRole("region", { name: "Your turn sessions" });
		const ready = screen.getByRole("region", { name: "Ready to merge sessions" });

		await waitFor(() => expect(within(yourTurn).getByText("Dark mode for the editor")).toBeInTheDocument());
		expect(within(yourTurn).getByText("Plan needs your yes")).toBeInTheDocument();
		expect(within(yourTurn).getByText("Cache user avatars")).toBeInTheDocument();
		expect(within(yourTurn).getByText("Tidy the settings page")).toBeInTheDocument();
		expect(within(yourTurn).getAllByTestId("board-session-card")).toHaveLength(3);
		expect(screen.getByTestId("project-header-readout")).toHaveTextContent("3 need you");

		expect(within(working).getByText("Fix login redirect")).toBeInTheDocument();
		expect(within(checking).getByText("Add rate limit headers")).toBeInTheDocument();
		expect(within(checking).getByText("Auto-fixing CI")).toBeInTheDocument();
		expect(within(checking).getByText("Changes requested PR")).toBeInTheDocument();
		expect(within(ready).getByText("Bump Go to 1.27")).toBeInTheDocument();

		const footerArchive = screen.getByRole("button", { name: "Archive, 2" });
		expect(footerArchive).not.toHaveAttribute("aria-haspopup");
		await userEvent.click(footerArchive);
		expect(mockNavigate).toHaveBeenCalledWith({ to: "/archive", search: { project: "ao-demo" } });
		expect(useUiStore.getState().archiveModal).toBeNull();
	});

	it("renders the four-lane empty project board and opens New session from its primary CTA", async () => {
		mockWorkspaces.current = [
			{
				id: "mobile-app",
				name: "mobile-app",
				path: "/repos/mobile-app",
				kind: "single_repo",
				sessions: [],
			},
		];

		renderShellBoard("mobile-app", "empty");

		expect(screen.getByTestId("shell-board-empty")).toBeInTheDocument();
		expect(screen.queryByTestId("project-header-toolbar")).toBeNull();
		expect(screen.getByTestId("project-header-new-session")).toHaveAttribute("data-variant", "secondary");
		expect(screen.getByRole("heading", { level: 2, name: "No sessions yet" })).toBeInTheDocument();

		await userEvent.click(screen.getByTestId("board-empty-new-session"));
		expect(useUiStore.getState().newTaskRequest).toMatchObject({ projectId: "mobile-app" });
	});

	it("shows the empty project board when the last session was archived while keeping the Archive footer", () => {
		mockWorkspaces.current = [
			{
				id: "mobile-app",
				name: "mobile-app",
				path: "/repos/mobile-app",
				kind: "single_repo",
				sessions: [
					makeSession({ id: "s-old", workspaceId: "mobile-app", workspaceName: "mobile-app", title: "Archived work", status: "terminated", isTerminated: true, kanbanColumn: "archive" }),
				],
			},
		];

		renderShellBoard("mobile-app", "empty");

		expect(screen.getByTestId("shell-board-empty")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Archive, 1" })).toBeInTheDocument();
	});

	it("opens the unified crew session context menu on right-click of a crew board card", async () => {
		const crewFake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "awaiting" });
		const [job] = await crewFake.listJobs("ao-demo");
		const members = await crewFake.listMembers("ao-demo");
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

		render(
			<QueryClientProvider client={queryClient}>
				<CrewClientContext.Provider value={crewFake}>
					<TooltipProvider>
						<CrewBoardCard job={job!} members={members} />
					</TooltipProvider>
				</CrewClientContext.Provider>
			</QueryClientProvider>,
		);

		fireEvent.contextMenu(screen.getByText(job!.title));
		const menu = await screen.findByRole("menu");
		const items = Array.from(menu.querySelectorAll('[role="menuitem"]')).map((el) => el.textContent?.trim());
		expect(items).toEqual(["Open crew session↵", "Crew tab", "Rename"]);

		await userEvent.click(within(menu).getByRole("menuitem", { name: "Crew tab" }));
		expect(mockNavigate).toHaveBeenCalledWith({ to: "/projects/$projectId/crew/manage", params: { projectId: "ao-demo" } });
	});
});

describe("SessionsBoard (shell disabled parity)", () => {
	it("preserves upstream lanes, topbar, search label, empty state, and Archive modal when shell is off", async () => {
		mockShellEnabled.mockReturnValue(false);
		mockWorkspaces.current = [
			{
				id: "ao-demo",
				name: "ao-demo",
				path: "/repos/ao-demo",
				kind: "single_repo",
				sessions: [
					makeSession({ id: "s-changes", title: "Changes requested PR", status: "changes_requested", displayStatus: "Changes requested", kanbanColumn: "needs_review" }),
					makeSession({ id: "s-archived", title: "Old task", status: "terminated", isTerminated: true, kanbanColumn: "archive" }),
				],
			},
		];

		renderShellBoard("ao-demo", "empty");

		expect(screen.queryByTestId("shell-project-header")).toBeNull();
		expect(screen.getByTestId("board-topbar-label")).toHaveTextContent("Board");
		expect(screen.getByTestId("map-button")).toBeInTheDocument();
		expect(screen.getByRole("searchbox", { name: "Search through board" })).toBeInTheDocument();

		const inReview = screen.getByRole("region", { name: "In review sessions" });
		expect(within(inReview).getByText("Changes requested PR")).toBeInTheDocument();

		const archiveBtn = screen.getByRole("button", { name: "Archived sessions, 1" });
		expect(archiveBtn).toHaveAttribute("aria-haspopup", "dialog");
		await userEvent.click(archiveBtn);
		expect(useUiStore.getState().archiveModal).toMatchObject({ projectId: "ao-demo" });
		expect(mockNavigate).not.toHaveBeenCalled();

		cleanup();
		mockWorkspaces.current = [
			{
				id: "ao-demo",
				name: "ao-demo",
				path: "/repos/ao-demo",
				kind: "single_repo",
				sessions: [],
			},
		];
		renderShellBoard("ao-demo", "empty");
		expect(screen.getByTestId("project-board-empty")).toBeInTheDocument();
		expect(screen.queryByTestId("shell-board-empty")).toBeNull();
		expect(screen.getByText("No worker sessions yet")).toBeInTheDocument();
	});
});
