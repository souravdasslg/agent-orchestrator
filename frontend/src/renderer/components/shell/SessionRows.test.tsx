// Fork addition (Shell): unit tests for SessionRows status glyphs, age, and standalone section.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WorkspaceSession } from "../../types/workspace";
import { TooltipProvider } from "../ui/tooltip";
import { SessionRowItem } from "./SessionRows";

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
});
