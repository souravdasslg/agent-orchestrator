// Fork addition (Shell): unit tests for HomeStart sections, ordering, navigation, and first run.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { HomeStart } from "./HomeStart";

const mockNavigate = vi.fn();
let mockWorkspaces: WorkspaceSummary[] = [];

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => mockNavigate,
}));

vi.mock("../../hooks/useWorkspaceQuery", () => ({
	useWorkspaceQuery: () => ({ data: mockWorkspaces, isSuccess: true, isError: false }),
}));

vi.mock("../../hooks/useSystemRequirementsGate", () => ({
	useSystemRequirementsGate: () => ({ blocked: false }),
}));

vi.mock("../../hooks/useCloudGate", () => ({
	useCloudGate: () => ({ cloudEnabled: false }),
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
	CreateProjectFlow: () => null,
}));

vi.mock("../nudges/Nudges", () => ({
	ReengageNudge: () => null,
}));

function makeSession(overrides: Partial<WorkspaceSession> & { id: string }): WorkspaceSession {
	return {
		projectId: "ao-demo",
		title: overrides.id,
		status: "idle",
		branch: "main",
		createdAt: "2026-12-09T09:00:00Z",
		updatedAt: "2026-12-09T10:00:00Z",
		prs: [],
		...overrides,
	} as WorkspaceSession;
}

describe("HomeStart", () => {
	it("renders Needs you, Running, Start something, and Recent projects and opens session on Answer", () => {
		mockNavigate.mockReset();
		mockWorkspaces = [
			{
				id: "ao-demo",
				name: "ao-demo",
				path: "/Work/ao-demo",
				sessions: [
					makeSession({ id: "s-ask", title: "Fix flaky checkout test", status: "needs_input", displayStatus: "Needs input" }),
					makeSession({ id: "s-run", title: "Rewrite the API reference", activity: { state: "active" } as WorkspaceSession["activity"] }),
				],
			} as WorkspaceSummary,
		];
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		render(
			<QueryClientProvider client={qc}>
				<HomeStart />
			</QueryClientProvider>,
		);

		expect(screen.getByText("Needs you")).toBeTruthy();
		expect(screen.getByText("Fix flaky checkout test")).toBeTruthy();
		expect(screen.getByText("Running")).toBeTruthy();
		expect(screen.getByText("Rewrite the API reference")).toBeTruthy();
		expect(screen.getByText("Start something")).toBeTruthy();
		expect(screen.getByText("Recent projects")).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: "Answer" }));
		expect(mockNavigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/sessions/$sessionId",
			params: { projectId: "ao-demo", sessionId: "s-ask" },
		});
	});

	it("renders First run screen when there are no projects", () => {
		mockNavigate.mockReset();
		mockWorkspaces = [];
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		render(
			<QueryClientProvider client={qc}>
				<HomeStart />
			</QueryClientProvider>,
		);

		expect(screen.getByText("Get started")).toBeTruthy();
		expect(screen.getByText("Add a project and your agents have something to build.")).toBeTruthy();
		expect(screen.queryByText("Needs you")).toBeNull();
		expect(screen.queryByText("Running")).toBeNull();
		expect(screen.queryByText("Recent projects")).toBeNull();
	});
});
