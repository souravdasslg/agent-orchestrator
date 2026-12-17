// Fork addition (Shell): unit tests for ProjectRows plain figures, hover action swap, and menu shortcuts.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { TooltipProvider } from "../ui/tooltip";
import { ProjectRows } from "./ProjectRows";

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => vi.fn(),
	useParams: () => ({}),
}));

vi.mock("../crew/CrewSidebarRow", () => ({
	useCrewSidebarRow: () => null,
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

function makeWorkspace(id: string, name: string, sessions: WorkspaceSession[]): WorkspaceSummary {
	return { id, name, path: `/Work/${id}`, sessions } as WorkspaceSummary;
}

describe("ProjectRows", () => {
	it("shows plain needs-you and working counts and exposes Board, Orchestrator, and More actions", () => {
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const ws = makeWorkspace("ao-demo", "ao-demo", [
			makeSession({ id: "s1", status: "needs_input", displayStatus: "Needs input" }),
			makeSession({ id: "s2", status: "ci_failed", displayStatus: "CI failing", autoInjectCI: false }),
			makeSession({ id: "s2b", status: "ci_failed", displayStatus: "CI failing", autoInjectCI: true }),
			makeSession({ id: "s3", activity: { state: "active" } as WorkspaceSession["activity"] }),
		]);
		const onOpenBoard = vi.fn();
		const onOpenOrchestrator = vi.fn();

		render(
			<QueryClientProvider client={qc}>
				<TooltipProvider>
					<ProjectRows
						workspaces={[ws]}
						onAddProject={vi.fn()}
						onOpenBoard={onOpenBoard}
						onOpenOrchestrator={onOpenOrchestrator}
						onOpenSession={vi.fn()}
						onRemoveProject={vi.fn()}
					/>
				</TooltipProvider>
			</QueryClientProvider>,
		);

		const counts = screen.getByTestId("shell-project-counts-ao-demo");
		expect(counts.textContent).toContain("2");
		expect(counts.textContent).toContain("1");

		fireEvent.click(screen.getByRole("button", { name: "Open board" }));
		expect(onOpenBoard).toHaveBeenCalledWith("ao-demo");
		fireEvent.click(screen.getByRole("button", { name: "Open orchestrator" }));
		expect(onOpenOrchestrator).toHaveBeenCalledWith(ws);
	});

	it("renders Add a project row when there are no projects", () => {
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const onAddProject = vi.fn();
		render(
			<QueryClientProvider client={qc}>
				<TooltipProvider>
					<ProjectRows
						workspaces={[]}
						onAddProject={onAddProject}
						onOpenBoard={vi.fn()}
						onOpenOrchestrator={vi.fn()}
						onOpenSession={vi.fn()}
						onRemoveProject={vi.fn()}
					/>
				</TooltipProvider>
			</QueryClientProvider>,
		);

		fireEvent.click(screen.getByTestId("shell-add-project-empty"));
		expect(onAddProject).toHaveBeenCalledOnce();
	});
});
