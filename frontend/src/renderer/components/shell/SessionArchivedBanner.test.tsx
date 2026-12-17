import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RestoreSessionResult } from "../../hooks/useRestoreSession";
import { readLastProjectTab } from "../../lib/shell/project-tabs";
import { STANDALONE_WORKSPACE_ID, type WorkspaceSession, type WorkspaceSummary } from "../../types/workspace";
import { TooltipProvider } from "../ui/tooltip";
import { findMergedSessionPR, SessionArchivedBanner } from "./SessionArchivedBanner";

const { mockNavigate, mockRestoreSession, mockApiDelete } = vi.hoisted(() => ({
	mockNavigate: vi.fn(),
	mockRestoreSession: vi.fn<(sessionId: string, hostId?: string) => Promise<RestoreSessionResult>>(async () => ({
		status: "success",
	})),
	mockApiDelete: vi.fn(async () => ({ error: undefined })),
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => mockNavigate,
}));

vi.mock("../../hooks/useRestoreSession", () => ({
	useRestoreSession: () => mockRestoreSession,
}));

vi.mock("../../hooks/useSettings", () => ({
	useSettings: () => ({ settings: {} }),
}));

vi.mock("../../lib/api-client", () => ({
	apiClient: {
		DELETE: (...args: unknown[]) => mockApiDelete(...(args as [])),
	},
	apiErrorMessage: (_err: unknown, fallback: string) => fallback,
}));

vi.mock("../../lib/host-clients", () => ({
	clientForHost: () => ({
		DELETE: (...args: unknown[]) => mockApiDelete(...(args as [])),
	}),
}));

vi.mock("../ShareArtifactPopover", () => ({
	prepareUnpublish: async () => null,
	sessionDeleteTargets: async () => [],
	sessionPublishedCheck: () => ({ known: 0 }),
	useHostShareLinks: () => ({}),
	warnLinksStillLive: () => undefined,
}));

function makeArchivedSession(overrides: Partial<WorkspaceSession> = {}): WorkspaceSession {
	return {
		id: "sess-1",
		workspaceId: "ao-demo",
		workspaceName: "ao-demo",
		title: "Fix login redirect",
		provider: "claude-code",
		kind: "worker",
		mode: "chat",
		branch: "fix/login-redirect",
		status: "terminated",
		kanbanColumn: "archive",
		isTerminated: true,
		activity: { state: "exited", lastActivityAt: "2026-12-10T15:03:00Z" },
		createdAt: "2026-12-10T14:02:00Z",
		updatedAt: "2026-12-10T15:03:00Z",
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

function renderWithProviders(ui: ReactNode) {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return render(
		<QueryClientProvider client={qc}>
			<TooltipProvider>{ui}</TooltipProvider>
		</QueryClientProvider>,
	);
}

beforeEach(() => {
	mockNavigate.mockReset();
	mockRestoreSession.mockReset();
	mockRestoreSession.mockResolvedValue({ status: "success" });
	mockApiDelete.mockReset();
	mockApiDelete.mockResolvedValue({ error: undefined });
	localStorage.clear();
});

afterEach(() => {
	cleanup();
});

describe("findMergedSessionPR", () => {
	it("returns the latest merged PR and ignores open or closed PRs", () => {
		const session = makeArchivedSession({
			prs: [
				{
					number: 140,
					url: "https://github.com/example/ao-demo/pull/140",
					state: "merged",
					ci: "passing",
					review: "approved",
					mergeability: "clean",
					reviewComments: false,
					updatedAt: "2026-12-10T12:00:00Z",
				},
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
				{
					number: 143,
					url: "https://github.com/example/ao-demo/pull/143",
					state: "closed",
					ci: "none",
					review: "none",
					mergeability: "unknown",
					reviewComments: false,
					updatedAt: "2026-12-10T16:00:00Z",
				},
			],
		});
		expect(findMergedSessionPR(session)?.number).toBe(142);
	});
});

describe("SessionArchivedBanner", () => {
	it("renders nothing for an active session", () => {
		const active = makeArchivedSession({
			isTerminated: false,
			status: "working",
			kanbanColumn: "building",
		});
		renderWithProviders(<SessionArchivedBanner session={active} workspace={sampleWorkspace} />);
		expect(screen.queryByTestId("session-archived-banner")).toBeNull();
	});

	it("names the merged PR, shows read-only hint, and calls restore once on click", async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });
		renderWithProviders(<SessionArchivedBanner session={makeArchivedSession()} workspace={sampleWorkspace} />);

		const banner = screen.getByTestId("session-archived-banner");
		expect(banner).toHaveAttribute("data-archived-pr", "142");
		expect(screen.getByTestId("session-archived-banner-message")).toHaveTextContent("Archived when #142 merged");
		expect(screen.getByTestId("session-archived-readonly-hint")).toHaveTextContent(
			"Archived sessions are read-only. Restore to keep working.",
		);

		await user.click(screen.getByTestId("session-archived-restore"));
		await waitFor(() => expect(mockRestoreSession).toHaveBeenCalledTimes(1));
		expect(mockRestoreSession).toHaveBeenCalledWith("sess-1", undefined);
	});

	it("renders generic archived label without a merged PR and surfaces restore errors", async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });
		mockRestoreSession.mockResolvedValue({ status: "error", message: "Worktree missing" });

		renderWithProviders(
			<SessionArchivedBanner session={makeArchivedSession({ prs: [] })} workspace={sampleWorkspace} />,
		);

		expect(screen.getByTestId("session-archived-banner-message")).toHaveTextContent("Archived session");
		await user.click(screen.getByTestId("session-archived-restore"));
		expect(await screen.findByTestId("session-archived-restore-error")).toHaveTextContent("Worktree missing");
	});

	it("navigates to project Board tab on Back to board and Home for quick sessions", async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });
		const { unmount } = renderWithProviders(
			<SessionArchivedBanner session={makeArchivedSession()} workspace={sampleWorkspace} />,
		);

		await user.click(screen.getByTestId("session-archived-back-to-board"));
		expect(readLastProjectTab("ao-demo")).toBe("board");
		expect(mockNavigate).toHaveBeenCalledWith(expect.objectContaining({ to: "/projects/$projectId" }));
		unmount();

		mockNavigate.mockReset();
		renderWithProviders(
			<SessionArchivedBanner
				session={makeArchivedSession({ workspaceId: STANDALONE_WORKSPACE_ID })}
			/>,
		);
		expect(screen.getByTestId("session-archived-back-to-board")).toHaveTextContent("Back to Home");
		await user.click(screen.getByTestId("session-archived-back-to-board"));
		expect(mockNavigate).toHaveBeenCalledWith({ to: "/" });
	});

	it("opens permanent delete confirmation and navigates back to Board after deleting", async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });
		renderWithProviders(<SessionArchivedBanner session={makeArchivedSession()} workspace={sampleWorkspace} />);

		await user.click(screen.getByTestId("session-archived-delete"));
		const dialog = await screen.findByRole("dialog");
		expect(dialog).toHaveTextContent("Delete this session permanently?");

		await user.click(screen.getByRole("button", { name: "Confirm, delete session permanently" }));
		await waitFor(() => expect(mockApiDelete).toHaveBeenCalledTimes(1));
		await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith(expect.objectContaining({ to: "/projects/$projectId" })));
	});
});
