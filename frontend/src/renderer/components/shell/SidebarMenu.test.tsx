// Fork addition (Shell): unit tests for SidebarMenu rows, counts, and actions.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PlansClientContext, type PlansClient } from "../../lib/plans/plans-client";
import { useSidebarRunningPlansCount } from "./ShellSidebar";
import { SidebarMenu } from "./SidebarMenu";

describe("SidebarMenu", () => {
	it("renders all seven top-level rows in exact order, hides zero counts, and omits Threads", () => {
		const handlers = {
			onHome: vi.fn(),
			onNeedsYou: vi.fn(),
			onSearch: vi.fn(),
			onPlans: vi.fn(),
			onPullRequests: vi.fn(),
			onAutomations: vi.fn(),
			onArtifacts: vi.fn(),
		};
		const { rerender } = render(
			<SidebarMenu
				activeItem="needs"
				searchShortcut="⌘K"
				needsYouCount={4}
				plansEnabled
				runningPlansCount={3}
				pullRequestsCount={1}
				{...handlers}
			/>,
		);

		const buttons = screen.getAllByRole("button");
		expect(buttons.map((b) => b.getAttribute("data-testid"))).toEqual([
			"shell-menu-home",
			"shell-menu-needs",
			"shell-menu-search",
			"shell-menu-plans",
			"shell-menu-prs",
			"shell-menu-automations",
			"shell-menu-artifacts",
		]);
		expect(screen.getByTestId("shell-menu-needs")).toHaveAttribute("data-active", "true");
		expect(screen.getByTestId("shell-menu-needs-count")).toHaveTextContent("4");
		expect(screen.getByTestId("shell-menu-search").textContent).toContain("⌘K");
		expect(screen.getByTestId("shell-menu-plans-count")).toHaveTextContent("3");
		expect(screen.getByTestId("shell-menu-prs-count")).toHaveTextContent("1");
		expect(screen.queryByTestId("shell-menu-threads")).toBeNull();

		fireEvent.click(screen.getByTestId("shell-menu-needs"));
		expect(handlers.onNeedsYou).toHaveBeenCalledOnce();
		fireEvent.click(screen.getByTestId("shell-menu-search"));
		expect(handlers.onSearch).toHaveBeenCalledOnce();
		fireEvent.click(screen.getByTestId("shell-menu-plans"));
		expect(handlers.onPlans).toHaveBeenCalledOnce();
		fireEvent.click(screen.getByTestId("shell-menu-prs"));
		expect(handlers.onPullRequests).toHaveBeenCalledOnce();

		rerender(
			<SidebarMenu
				activeItem="prs"
				searchShortcut="⌘K"
				needsYouCount={0}
				plansEnabled
				runningPlansCount={0}
				pullRequestsCount={0}
				{...handlers}
			/>,
		);
		expect(screen.queryByTestId("shell-menu-needs-count")).toBeNull();
		expect(screen.queryByTestId("shell-menu-plans-count")).toBeNull();
		expect(screen.queryByTestId("shell-menu-prs-count")).toBeNull();
		expect(screen.getByTestId("shell-menu-prs")).toHaveAttribute("data-active", "true");
	});

	it("lights the Search row when on the search results page", () => {
		render(
			<SidebarMenu
				activeItem="search"
				needsYouCount={0}
				plansEnabled
				onHome={vi.fn()}
				onNeedsYou={vi.fn()}
				onSearch={vi.fn()}
				onPlans={vi.fn()}
				onPullRequests={vi.fn()}
				onAutomations={vi.fn()}
				onArtifacts={vi.fn()}
			/>,
		);

		expect(screen.getByTestId("shell-menu-search")).toHaveAttribute("data-active", "true");
		expect(screen.getByTestId("shell-menu-search")).toHaveAttribute("aria-current", "page");
	});

	it("has a Team row once a team is connected, with how many teammates are at work", () => {
		const onTeam = vi.fn();
		render(
			<SidebarMenu
				activeItem="team"
				needsYouCount={0}
				teamWorkingCount={2}
				onHome={vi.fn()}
				onNeedsYou={vi.fn()}
				onSearch={vi.fn()}
				onPlans={vi.fn()}
				onPullRequests={vi.fn()}
				onAutomations={vi.fn()}
				onArtifacts={vi.fn()}
				onTeam={onTeam}
			/>,
		);
		expect(screen.getByTestId("shell-menu-team")).toHaveAttribute("aria-current", "page");
		expect(screen.getByTestId("shell-menu-team-count")).toHaveTextContent("2");
		fireEvent.click(screen.getByTestId("shell-menu-team"));
		expect(onTeam).toHaveBeenCalledOnce();
	});

	it("sidebar running plans count queries AO plans only and subscribes with source=ao", async () => {
		const list = vi.fn(async () => [
			{ id: "session.s1", source: "session" as const, title: "Active", state: "running" as const, done: 1, total: 2 },
		]);
		const subscribe = vi.fn(() => () => {});
		const client: PlansClient = {
			list,
			get: vi.fn(),
			subscribe,
		};
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		function Probe() {
			const count = useSidebarRunningPlansCount(true);
			return <span data-testid="probe-count">{count}</span>;
		}
		render(
			<QueryClientProvider client={queryClient}>
				<PlansClientContext.Provider value={client}>
					<Probe />
				</PlansClientContext.Provider>
			</QueryClientProvider>,
		);

		await waitFor(() => {
			expect(screen.getByTestId("probe-count")).toHaveTextContent("1");
		});
		expect(list).toHaveBeenCalledWith(expect.objectContaining({ source: "ao" }));
		expect(subscribe).toHaveBeenCalledWith(expect.any(Function), { source: "ao" });
	});

	it("keeps the active row fill on active menu rows when Plans is off", () => {
		render(
			<SidebarMenu
				activeItem="home"
				needsYouCount={0}
				plansEnabled={false}
				onHome={vi.fn()}
				onNeedsYou={vi.fn()}
				onSearch={vi.fn()}
				onPullRequests={vi.fn()}
				onAutomations={vi.fn()}
				onArtifacts={vi.fn()}
			/>,
		);
		const homeBtn = screen.getByTestId("shell-menu-home");
		expect(homeBtn.className).toContain("bg-[var(--color-interactive-active)]");
		expect(homeBtn.className).not.toContain("data-[active=true]:bg-transparent!");
		const automationsBtn = screen.getByTestId("shell-menu-automations");
		expect(automationsBtn.className).toContain("data-[active=true]:bg-transparent!");
	});
});
