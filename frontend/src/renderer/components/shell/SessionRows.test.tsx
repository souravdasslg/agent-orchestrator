// Fork addition (Shell): unit tests for SessionRows status glyphs, age, and standalone section.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { TooltipProvider } from "../ui/tooltip";
import { SessionRowItem, StandaloneSessionsSection } from "./SessionRows";

function renderWithQuery(ui: React.ReactElement) {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return render(
		<QueryClientProvider client={qc}>
			<TooltipProvider>{ui}</TooltipProvider>
		</QueryClientProvider>,
	);
}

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

describe("SessionRowItem", () => {
	it("renders title, active highlight, and question mark glyph for input-waiting session", () => {
		const onSelect = vi.fn();
		renderWithQuery(
			<SessionRowItem
				session={makeSession({ id: "s1", title: "Fix flaky checkout test", status: "needs_input", displayStatus: "Needs input" })}
				active
				onSelect={onSelect}
			/>,
		);

		const row = screen.getByRole("button", { name: /Fix flaky checkout test/ });
		expect(row.getAttribute("data-active")).toBe("true");
		expect(row.textContent).toContain("?");
		fireEvent.click(row);
		expect(onSelect).toHaveBeenCalledOnce();
	});

	it("renders working spinner glyph when agent is active", () => {
		renderWithQuery(
			<SessionRowItem
				session={makeSession({ id: "s2", title: "Dark mode toggle", activity: { state: "active" } as WorkspaceSession["activity"] })}
				active={false}
				onSelect={vi.fn()}
			/>,
		);

		const row = screen.getByRole("button", { name: /Dark mode toggle/ });
		expect(row.querySelector('[data-shell-status="working"]')).toBeTruthy();
	});

	it("renders distinct Needs you reason glyphs for Checks failed (auto-fix off) and Waiting for review", () => {
		renderWithQuery(
			<>
				<SessionRowItem
					session={makeSession({ id: "s-fail", title: "Cache user avatars", status: "ci_failed", displayStatus: "CI failing", autoInjectCI: false })}
					active={false}
					onSelect={vi.fn()}
				/>
				<SessionRowItem
					session={makeSession({ id: "s-rev", title: "Tidy the settings page", kanbanColumn: "needs_review", displayStatus: "Awaiting review" })}
					active={false}
					onSelect={vi.fn()}
				/>
				<SessionRowItem
					session={makeSession({ id: "s-autofix", title: "Auto-fixing CI", status: "ci_failed", displayStatus: "CI failing", autoInjectCI: true })}
					active={false}
					onSelect={vi.fn()}
				/>
			</>,
		);

		expect(document.querySelector('[data-session-row="s-fail"] [data-shell-status="ci-failed"]')).toBeTruthy();
		expect(document.querySelector('[data-session-row="s-rev"] [data-shell-status="review"]')).toBeTruthy();
		expect(document.querySelector('[data-session-row="s-autofix"] [data-shell-status="ci-failed"]')).toBeNull();
	});
});

describe("StandaloneSessionsSection", () => {
	it("uses Quick sessions copy, shows Archive row by default, and hides Archive on first run", () => {
		const onOpenArchive = vi.fn();
		const ws = {
			id: "__standalone__",
			name: "Quick sessions",
			path: "",
			sessions: [makeSession({ id: "q1", title: "Draft release notes", status: "idle" })],
		} as WorkspaceSummary;

		const { rerender } = renderWithQuery(
			<StandaloneSessionsSection
				workspace={ws}
				showArchive
				archiveActive
				onSelectSession={vi.fn()}
				onOpenArchive={onOpenArchive}
			/>,
		);

		expect(screen.getByText("Quick sessions")).toBeTruthy();
		expect(screen.getByRole("button", { name: "New quick session" })).toBeTruthy();
		const archiveRow = screen.getByTestId("shell-quick-archive");
		expect(archiveRow).toHaveTextContent("Archive");
		expect(archiveRow).toHaveAttribute("data-active", "true");
		fireEvent.click(archiveRow);
		expect(onOpenArchive).toHaveBeenCalledOnce();

		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		rerender(
			<QueryClientProvider client={qc}>
				<TooltipProvider>
					<StandaloneSessionsSection
						workspace={undefined}
						showArchive={false}
						onSelectSession={vi.fn()}
						onOpenArchive={onOpenArchive}
					/>
				</TooltipProvider>
			</QueryClientProvider>,
		);
		expect(screen.queryByTestId("shell-quick-archive")).toBeNull();
	});
});
