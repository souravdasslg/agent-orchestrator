// Fork addition (Shell): unit tests for SidebarMenu rows, counts, and actions.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PlansClientContext, type PlansClient } from "../../lib/plans/plans-client";
import { useSidebarRunningPlansCount } from "./ShellSidebar";
import { SidebarMenu } from "./SidebarMenu";

describe("SidebarMenu", () => {
	it("renders all five primary menu rows with counts and hides Needs you count at 0", () => {
		const handlers = {
			onHome: vi.fn(),
			onSearch: vi.fn(),
			onNeedsYou: vi.fn(),
			onAutomations: vi.fn(),
			onArtifacts: vi.fn(),
		};
		const { rerender } = render(
			<SidebarMenu
				activeItem="home"
				searchShortcut="⌘K"
				needsYouCount={3}
				artifactsCount={12}
				{...handlers}
			/>,
		);

		expect(screen.getByRole("button", { name: /Home/ })).toBeTruthy();
		expect(screen.getByRole("button", { name: /Search/ }).textContent).toContain("⌘K");
		expect(screen.getByRole("button", { name: /Needs you/ }).textContent).toContain("3");
		expect(screen.getByRole("button", { name: /Automations/ })).toBeTruthy();
		expect(screen.getByRole("button", { name: /Artifacts/ }).textContent).toContain("12");

		fireEvent.click(screen.getByRole("button", { name: /Search/ }));
		expect(handlers.onSearch).toHaveBeenCalledOnce();
		fireEvent.click(screen.getByRole("button", { name: /Needs you/ }));
		expect(handlers.onNeedsYou).toHaveBeenCalledOnce();

		rerender(
			<SidebarMenu
				activeItem="home"
				searchShortcut="⌘K"
				needsYouCount={0}
				artifactsCount={0}
				{...handlers}
			/>,
		);
		expect(screen.getByRole("button", { name: /Needs you/ }).textContent).not.toContain("0");
		expect(screen.getByRole("button", { name: /Artifacts/ }).textContent).not.toContain("0");
	});

	it("shows the Plans row between Needs you and Automations when enabled, with running count hidden at 0", () => {
		const onPlans = vi.fn();
		const handlers = {
			onHome: vi.fn(),
			onSearch: vi.fn(),
			onNeedsYou: vi.fn(),
			onPlans,
			onAutomations: vi.fn(),
			onArtifacts: vi.fn(),
		};
		const { rerender } = render(
			<SidebarMenu
				activeItem="plans"
				needsYouCount={1}
				plansEnabled
				runningPlansCount={4}
				{...handlers}
			/>,
		);

		const buttons = screen.getAllByRole("button");
		const labels = buttons.map((b) => b.getAttribute("data-testid"));
		expect(labels.indexOf("shell-menu-plans")).toBe(labels.indexOf("shell-menu-needs") + 1);
		expect(labels.indexOf("shell-menu-automations")).toBe(labels.indexOf("shell-menu-plans") + 1);
		expect(screen.getByTestId("shell-menu-plans-count")).toHaveTextContent("4");

		fireEvent.click(screen.getByTestId("shell-menu-plans"));
		expect(onPlans).toHaveBeenCalledOnce();

		rerender(
			<SidebarMenu
				activeItem="home"
				needsYouCount={1}
				plansEnabled
				runningPlansCount={0}
				{...handlers}
			/>,
		);
		expect(screen.queryByTestId("shell-menu-plans-count")).toBeNull();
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
				onSearch={vi.fn()}
				onNeedsYou={vi.fn()}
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
