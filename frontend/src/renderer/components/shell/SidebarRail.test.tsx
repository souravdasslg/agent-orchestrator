// Fork addition (Shell): unit tests for the 48px collapsed SidebarRail icons, corner dots, and tooltips.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { TooltipProvider } from "../ui/tooltip";
import { ShellSidebarRail } from "./SidebarRail";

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

describe("ShellSidebarRail", () => {
	it("renders menu squares, project tiles with amber/blue corner dots, and Settings", () => {
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const workspaces: WorkspaceSummary[] = [
			{
				id: "ao-demo",
				name: "ao-demo",
				path: "/Work/ao-demo",
				sessions: [makeSession({ id: "s1", status: "needs_input", displayStatus: "Needs input" })],
			} as WorkspaceSummary,
			{
				id: "docs-site",
				name: "docs-site",
				path: "/Work/docs-site",
				sessions: [makeSession({ id: "s2", activity: { state: "active" } as WorkspaceSession["activity"] })],
			} as WorkspaceSummary,
		];
		const onSelectProject = vi.fn();
		const onNeedsYou = vi.fn();
		const onPullRequests = vi.fn();
		const onSettings = vi.fn();

		render(
			<QueryClientProvider client={qc}>
				<TooltipProvider>
					<ShellSidebarRail
						activeItem="home"
						needsYouCount={3}
						pullRequestsCount={2}
						workspaces={workspaces}
						onHome={vi.fn()}
						onNeedsYou={onNeedsYou}
						onSearch={vi.fn()}
						onPullRequests={onPullRequests}
						onAutomations={vi.fn()}
						onArtifacts={vi.fn()}
						onSelectProject={onSelectProject}
						onOpenSettings={onSettings}
					/>
				</TooltipProvider>
			</QueryClientProvider>,
		);

		const needsBtn = screen.getByRole("button", { name: "Needs you · 3" });
		expect(needsBtn.querySelector('[data-rail-dot="needs"]')).toBeTruthy();
		fireEvent.click(needsBtn);
		expect(onNeedsYou).toHaveBeenCalledOnce();

		const prsBtn = screen.getByRole("button", { name: "Pull requests · 2" });
		expect(prsBtn.querySelector('[data-rail-dot="needs"]')).toBeTruthy();
		fireEvent.click(prsBtn);
		expect(onPullRequests).toHaveBeenCalledOnce();

		const demoBtn = screen.getByRole("button", { name: "ao-demo" });
		expect(demoBtn.querySelector('[data-rail-dot="needs"]')).toBeTruthy();
		fireEvent.click(demoBtn);
		expect(onSelectProject).toHaveBeenCalledWith("ao-demo");

		const docsBtn = screen.getByRole("button", { name: "docs-site" });
		expect(docsBtn.querySelector('[data-rail-dot="working"]')).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: "Settings" }));
		expect(onSettings).toHaveBeenCalledOnce();
	});

	it("renders the Plans rail square with running count tooltip when enabled", () => {
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const onPlans = vi.fn();
		render(
			<QueryClientProvider client={qc}>
				<TooltipProvider>
					<ShellSidebarRail
						activeItem="plans"
						needsYouCount={0}
						plansEnabled
						runningPlansCount={4}
						workspaces={[]}
						onHome={vi.fn()}
						onNeedsYou={vi.fn()}
						onSearch={vi.fn()}
						onPlans={onPlans}
						onPullRequests={vi.fn()}
						onAutomations={vi.fn()}
						onArtifacts={vi.fn()}
						onSelectProject={vi.fn()}
						onOpenSettings={vi.fn()}
					/>
				</TooltipProvider>
			</QueryClientProvider>,
		);

		const plansBtn = screen.getByRole("button", { name: "Plans · 4 running" });
		expect(plansBtn.querySelector('[data-rail-dot="working"]')).toBeTruthy();
		fireEvent.click(plansBtn);
		expect(onPlans).toHaveBeenCalledOnce();
	});
});
