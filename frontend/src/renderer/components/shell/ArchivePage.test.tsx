// Fork addition (Shell). Unit tests for the full-page Archive view and the
// openArchive routing hook across shell-on and shell-off modes.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceQueryKey } from "../../hooks/useWorkspaceQuery";
import {
	buildArchiveRouteHash,
	registerShellArchiveNavigator,
	routeShellArchive,
	takePendingArchiveQuery,
} from "../../lib/shell/archive-navigation";
import { useUiStore } from "../../stores/ui-store";
import { STANDALONE_WORKSPACE_ID, type WorkspaceSession, type WorkspaceSummary } from "../../types/workspace";
import { ArchivePage } from "./ArchivePage";

const mocks = vi.hoisted(() => ({
	navigate: vi.fn(),
	historyBack: vi.fn(),
	canGoBack: true,
	restoreSession: vi.fn(),
	deleteSession: vi.fn(),
	shellEnabledValue: true,
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => mocks.navigate,
	useRouter: () => ({
		navigate: mocks.navigate,
		history: {
			canGoBack: () => mocks.canGoBack,
			back: mocks.historyBack,
		},
		state: { location: { pathname: "/archive" } },
	}),
}));

vi.mock("../../lib/shell/shell-flag", () => ({
	shellEnabled: () => mocks.shellEnabledValue,
}));

vi.mock("../../hooks/useRestoreSession", () => ({
	useRestoreSession: () => mocks.restoreSession,
}));

vi.mock("../../hooks/useSettings", () => ({
	useSettings: () => ({ settings: { cloudControlPlaneUrl: "" } }),
}));

vi.mock("../../hooks/useShareLinks", () => ({
	useHostShareLinks: () => new Map(),
}));

vi.mock("../../lib/api-client", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../../lib/api-client")>();
	return {
		...actual,
		apiClient: {
			...actual.apiClient,
			DELETE: (...args: unknown[]) => mocks.deleteSession(...args),
		},
	};
});

function makeArchivedSession(
	overrides: Partial<WorkspaceSession> & { id: string },
): WorkspaceSession {
	return {
		workspaceId: "ao-demo",
		workspaceName: "ao-demo",
		title: overrides.id,
		provider: "claude-code",
		kind: "worker",
		mode: "chat",
		status: "terminated",
		isTerminated: true,
		kanbanColumn: "archive",
		branch: `feat/${overrides.id}`,
		createdAt: "2026-12-10T08:00:00.000Z",
		updatedAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
		prs: [],
		...overrides,
	};
}

function makeWorkspaces(): WorkspaceSummary[] {
	const now = Date.now();
	const hoursAgo = (h: number) => new Date(now - h * 3600_000).toISOString();
	const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();

	return [
		{
			id: "ao-demo",
			name: "ao-demo",
			path: "/repos/ao-demo",
			kind: "single_repo",
			sessions: [
				makeArchivedSession({
					id: "arch-today",
					title: "Rename billing tables",
					branch: "chore/rename-tables",
					updatedAt: hoursAgo(2),
					prs: [
						{
							number: 198,
							url: "https://github.com/org/ao-demo/pull/198",
							state: "merged",
							ci: "passing",
							review: "approved",
							mergeability: "clean",
							reviewComments: false,
							updatedAt: hoursAgo(2),
						},
					],
				}),
				makeArchivedSession({
					id: "arch-week",
					title: "Add audit log page",
					branch: "feat/audit-log",
					provider: "codex",
					updatedAt: daysAgo(2),
					prs: [
						{
							number: 187,
							url: "https://github.com/org/ao-demo/pull/187",
							state: "closed",
							ci: "passing",
							review: "none",
							mergeability: "clean",
							reviewComments: false,
							updatedAt: daysAgo(2),
						},
					],
				}),
				makeArchivedSession({
					id: "arch-older",
					title: "Remove old feature flags",
					branch: "chore/flags",
					updatedAt: daysAgo(10),
				}),
				// Active session should NOT appear in Archive.
				{
					id: "live-1",
					workspaceId: "ao-demo",
					workspaceName: "ao-demo",
					title: "Fix login redirect",
					provider: "claude-code",
					kind: "worker",
					mode: "chat",
					status: "working",
					kanbanColumn: "building",
					branch: "fix/login-redirect",
					createdAt: hoursAgo(1),
					updatedAt: hoursAgo(1),
					prs: [],
				},
			],
		},
		{
			id: "docs-site",
			name: "docs-site",
			path: "/repos/docs-site",
			kind: "single_repo",
			sessions: [
				makeArchivedSession({
					id: "docs-arch-1",
					workspaceId: "docs-site",
					workspaceName: "docs-site",
					title: "Add search to docs",
					branch: "feat/docs-search",
					updatedAt: daysAgo(3),
				}),
			],
		},
		{
			id: STANDALONE_WORKSPACE_ID,
			name: "Quick sessions",
			path: "",
			kind: "standalone",
			standaloneAgent: true,
			sessions: [
				makeArchivedSession({
					id: "quick-arch-1",
					workspaceId: STANDALONE_WORKSPACE_ID,
					workspaceName: "Quick sessions",
					title: "Draft release notes",
					branch: undefined,
					updatedAt: daysAgo(1),
				}),
			],
		},
	];
}

function renderArchivePage(projectId?: string, workspaces: WorkspaceSummary[] = makeWorkspaces()) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
	});
	client.setQueryData(workspaceQueryKey, workspaces);
	return render(
		<QueryClientProvider client={client}>
			<ArchivePage projectId={projectId} />
		</QueryClientProvider>,
	);
}

describe("ArchivePage", () => {
	beforeEach(() => {
		mocks.navigate.mockReset();
		mocks.historyBack.mockReset();
		mocks.canGoBack = true;
		mocks.restoreSession.mockReset();
		mocks.restoreSession.mockResolvedValue({ status: "success" });
		mocks.deleteSession.mockReset();
		mocks.deleteSession.mockResolvedValue({ error: undefined });
		mocks.shellEnabledValue = true;
		takePendingArchiveQuery();
		useUiStore.setState({ archiveModal: null, isCommandPaletteOpen: false, settingsModal: null });
	});

	afterEach(() => {
		window.location.hash = "";
	});

	it("starts filtered to the caller project with time groups, readout, and breadcrumb back to board", () => {
		renderArchivePage("ao-demo");

		expect(screen.getByTestId("archive-crumb-parent")).toHaveTextContent("ao-demo");
		expect(screen.getByTestId("archive-readout")).toHaveTextContent("3 sessions · ao-demo · 5 in all");
		expect(screen.getByTestId("archive-card-arch-today")).toBeInTheDocument();
		expect(screen.getByTestId("archive-card-arch-week")).toBeInTheDocument();
		expect(screen.getByTestId("archive-card-arch-older")).toBeInTheDocument();
		expect(screen.queryByTestId("archive-card-live-1")).not.toBeInTheDocument();
		expect(screen.queryByTestId("archive-card-docs-arch-1")).not.toBeInTheDocument();

		// Time groups render in order: Today -> This week -> Older.
		const groups = Array.from(document.querySelectorAll("[data-archive-group]")).map((el) =>
			el.getAttribute("data-archive-group"),
		);
		expect(groups).toEqual(["today", "thisWeek", "older"]);

		// Clicking breadcrumb returns to the project's board.
		fireEvent.click(screen.getByTestId("archive-crumb-parent"));
		expect(mocks.navigate).toHaveBeenCalledWith({
			to: "/projects/$projectId",
			params: { projectId: "ao-demo" },
		});
	});

	it("supports All projects and Quick sessions scopes and switches scopes via dropdown", async () => {
		const user = userEvent.setup();
		renderArchivePage(undefined);

		expect(screen.getByTestId("archive-readout")).toHaveTextContent("5 sessions · All projects");
		expect(screen.getByTestId("archive-card-arch-today")).toBeInTheDocument();
		expect(screen.getByTestId("archive-card-docs-arch-1")).toBeInTheDocument();
		expect(screen.getByTestId("archive-card-quick-arch-1")).toBeInTheDocument();

		await user.click(screen.getByTestId("archive-scope-trigger"));
		const menu = await screen.findByTestId("archive-scope-menu");
		await user.click(within(menu).getByText("Quick sessions"));
		expect(mocks.navigate).toHaveBeenCalledWith({
			to: "/archive",
			search: { project: STANDALONE_WORKSPACE_ID },
			replace: true,
		});
	});

	it("filters archived sessions by search query across title, branch, and PR number", async () => {
		const user = userEvent.setup();
		renderArchivePage("ao-demo");

		const input = screen.getByTestId("archive-search-input");
		await user.type(input, "#187");
		expect(screen.queryByTestId("archive-card-arch-today")).not.toBeInTheDocument();
		expect(screen.getByTestId("archive-card-arch-week")).toBeInTheDocument();

		await user.clear(input);
		await user.type(input, "no-such-session");
		expect(screen.getByTestId("archive-empty")).toBeInTheDocument();

		await user.click(screen.getByTestId("archive-empty-clear-search"));
		expect(screen.getByTestId("archive-card-arch-today")).toBeInTheDocument();
	});

	it("opens an archived session in read-only view when its card is clicked", () => {
		renderArchivePage("ao-demo");

		fireEvent.click(screen.getByTestId("archive-open-arch-today"));
		expect(mocks.navigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/sessions/$sessionId",
			params: { projectId: "ao-demo", sessionId: "arch-today" },
		});
	});

	it("restores an archived session via button and surfaces restore errors", async () => {
		renderArchivePage("ao-demo");

		fireEvent.click(screen.getByTestId("archive-restore-arch-today"));
		await waitFor(() => expect(mocks.restoreSession).toHaveBeenCalledWith("arch-today", undefined));
		expect(mocks.navigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/sessions/$sessionId",
			params: { projectId: "ao-demo", sessionId: "arch-today" },
		});

		mocks.navigate.mockClear();
		mocks.restoreSession.mockResolvedValueOnce({ status: "error", message: "Worktree missing" });
		fireEvent.click(screen.getByTestId("archive-restore-arch-week"));
		expect(await screen.findByTestId("archive-restore-error-arch-week")).toHaveTextContent("Worktree missing");
		expect(mocks.navigate).not.toHaveBeenCalled();
	});

	it("opens ConfirmDialog before permanently deleting an archived session", async () => {
		const user = userEvent.setup();
		renderArchivePage("ao-demo");

		await user.click(screen.getByTestId("archive-delete-arch-today"));
		const dialog = await screen.findByRole("dialog");
		expect(dialog).toBeInTheDocument();

		// Escape closes the confirm dialog without navigating back from Archive.
		await user.keyboard("{Escape}");
		await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
		expect(mocks.historyBack).not.toHaveBeenCalled();

		// Confirm delete calls the daemon DELETE endpoint.
		await user.click(screen.getByTestId("archive-delete-arch-today"));
		const confirmDialog = await screen.findByRole("dialog");
		await user.click(within(confirmDialog).getByRole("button", { name: /delete/i }));
		await waitFor(() =>
			expect(mocks.deleteSession).toHaveBeenCalledWith(
				"/api/v1/sessions/{sessionId}",
				expect.objectContaining({
					params: expect.objectContaining({ path: { sessionId: "arch-today" } }),
				}),
			),
		);
	});

	it("supports keyboard navigation, Mod+Enter restore, and Escape back", async () => {
		renderArchivePage("ao-demo");

		fireEvent.keyDown(window, { key: "ArrowRight" });
		expect(screen.getByTestId("archive-card-arch-week")).toHaveAttribute("data-active", "true");

		fireEvent.keyDown(window, { key: "Enter", metaKey: true, ctrlKey: true });
		await waitFor(() => expect(mocks.restoreSession).toHaveBeenCalledWith("arch-week", undefined));

		fireEvent.keyDown(window, { key: "Escape" });
		expect(mocks.historyBack).toHaveBeenCalledTimes(1);
	});

	it("routes openArchive to /archive when shell is on and opens modal when shell is off", () => {
		// Shell ON with registered navigator
		mocks.shellEnabledValue = true;
		const routed: Array<string | undefined> = [];
		const unregister = registerShellArchiveNavigator((project) => routed.push(project));
		try {
			act(() => useUiStore.getState().openArchive({ projectId: "ao-demo", query: "billing" }));
			expect(useUiStore.getState().archiveModal).toBeNull();
			expect(routed).toEqual(["ao-demo"]);
			expect(takePendingArchiveQuery()).toBe("billing");

			act(() => useUiStore.getState().openArchive({ projectId: STANDALONE_WORKSPACE_ID }));
			expect(routed).toEqual(["ao-demo", STANDALONE_WORKSPACE_ID]);
		} finally {
			unregister();
		}

		// Shell ON hash fallback when navigator is unregistered
		expect(routeShellArchive({ projectId: "docs-site" })).toBe(true);
		expect(window.location.hash).toBe(buildArchiveRouteHash("docs-site"));

		// Shell OFF preserves upstream modal behavior
		mocks.shellEnabledValue = false;
		act(() => useUiStore.getState().openArchive({ projectId: "ao-demo" }));
		expect(useUiStore.getState().archiveModal).toEqual(
			expect.objectContaining({ projectId: "ao-demo" }),
		);
	});
});
