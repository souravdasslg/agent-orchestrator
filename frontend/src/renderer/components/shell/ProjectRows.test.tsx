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
	it("shows plain needs-you and working counts, opens on row click without folding, and folds only on chevron click", () => {
		window.localStorage.removeItem("ao.sidebar.expanded-projects");
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const ws = makeWorkspace("ao-demo", "ao-demo", [
			makeSession({ id: "s1", status: "needs_input", displayStatus: "Needs input" }),
			makeSession({ id: "s2", status: "ci_failed", displayStatus: "CI failing", autoInjectCI: false }),
			makeSession({ id: "s2b", status: "ci_failed", displayStatus: "CI failing", autoInjectCI: true }),
			makeSession({ id: "s3", activity: { state: "active" } as WorkspaceSession["activity"] }),
		]);
		const onOpenProject = vi.fn();
		const onOpenBoard = vi.fn();

		render(
			<QueryClientProvider client={qc}>
				<TooltipProvider>
					<ProjectRows
						workspaces={[ws]}
						onAddProject={vi.fn()}
						onOpenProject={onOpenProject}
						onOpenBoard={onOpenBoard}
						onOpenOrchestrator={vi.fn()}
						onOpenSession={vi.fn()}
						onRemoveProject={vi.fn()}
					/>
				</TooltipProvider>
			</QueryClientProvider>,
		);

		const counts = screen.getByTestId("shell-project-counts-ao-demo");
		expect(counts.textContent).toContain("2");
		expect(counts.textContent).toContain("1");

		// Project starts expanded; clicking the project row opens without folding.
		expect(document.querySelector('[data-project-children="ao-demo"]')).not.toBeNull();
		fireEvent.click(document.querySelector('[data-project-open="ao-demo"]')!);
		expect(onOpenProject).toHaveBeenCalledWith(ws);
		expect(document.querySelector('[data-project-children="ao-demo"]')).not.toBeNull();

		// Clicking the chevron collapses without opening the project.
		onOpenProject.mockClear();
		const chevron = document.querySelector('[data-project-chevron="ao-demo"]')!;
		fireEvent.click(chevron);
		expect(onOpenProject).not.toHaveBeenCalled();
		expect(document.querySelector('[data-project-children="ao-demo"]')).toBeNull();

		// Clicking the chevron again expands.
		fireEvent.click(chevron);
		expect(document.querySelector('[data-project-children="ao-demo"]')).not.toBeNull();
	});

	it("orders project children Needs you first (with glyphs), then running, then Show N more", () => {
		window.localStorage.removeItem("ao.sidebar.expanded-projects");
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const ws = makeWorkspace("ao-demo", "ao-demo", [
			makeSession({ id: "s-idle-1", title: "Idle 1", updatedAt: "2026-12-09T10:08:00Z" }),
			makeSession({ id: "s-idle-2", title: "Idle 2", updatedAt: "2026-12-09T10:07:00Z" }),
			makeSession({ id: "s-idle-3", title: "Idle 3", updatedAt: "2026-12-09T10:06:00Z" }),
			makeSession({ id: "s-idle-4", title: "Idle 4", updatedAt: "2026-12-09T10:05:00Z" }),
			makeSession({ id: "s-run", title: "Fix login redirect", activity: { state: "active" } as WorkspaceSession["activity"], updatedAt: "2026-12-09T10:04:00Z" }),
			makeSession({ id: "s-review", title: "Tidy the settings page", kanbanColumn: "needs_review", displayStatus: "Awaiting review", updatedAt: "2026-12-09T10:03:00Z" }),
			makeSession({ id: "s-fail", title: "Cache user avatars", status: "ci_failed", displayStatus: "CI failing", autoInjectCI: false, updatedAt: "2026-12-09T10:02:00Z" }),
			makeSession({ id: "s-ask", title: "Confirm schema", status: "needs_input", displayStatus: "Needs input", updatedAt: "2026-12-09T10:01:00Z" }),
		]);

		render(
			<QueryClientProvider client={qc}>
				<TooltipProvider>
					<ProjectRows
						workspaces={[ws]}
						onAddProject={vi.fn()}
						onOpenBoard={vi.fn()}
						onOpenOrchestrator={vi.fn()}
						onOpenSession={vi.fn()}
						onRemoveProject={vi.fn()}
					/>
				</TooltipProvider>
			</QueryClientProvider>,
		);

		const rows = Array.from(document.querySelectorAll('[data-project-children="ao-demo"] [data-session-row]')).map((el) =>
			el.getAttribute("data-session-row"),
		);
		// Needs you (ask -> ci-failed -> review), then running, then remaining up to cap (6).
		expect(rows).toEqual(["s-ask", "s-fail", "s-review", "s-run", "s-idle-1", "s-idle-2"]);
		expect(document.querySelector('[data-session-row="s-ask"] [data-shell-status="input"]')).not.toBeNull();
		expect(document.querySelector('[data-session-row="s-fail"] [data-shell-status="ci-failed"]')).not.toBeNull();
		expect(document.querySelector('[data-session-row="s-review"] [data-shell-status="review"]')).not.toBeNull();
		expect(document.querySelector('[data-session-row="s-run"] [data-shell-status="working"]')).not.toBeNull();

		const showMore = screen.getByRole("button", { name: "Show 2 more" });
		fireEvent.click(showMore);
		expect(
			Array.from(document.querySelectorAll('[data-project-children="ao-demo"] [data-session-row]')).map((el) =>
				el.getAttribute("data-session-row"),
			),
		).toEqual(["s-ask", "s-fail", "s-review", "s-run", "s-idle-1", "s-idle-2", "s-idle-3", "s-idle-4"]);
	});

	it("omits empty placeholder row when there are no projects while keeping the header add button", () => {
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

		expect(screen.queryByTestId("shell-add-project-empty")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "New project" }));
		expect(onAddProject).toHaveBeenCalledOnce();
	});
});
