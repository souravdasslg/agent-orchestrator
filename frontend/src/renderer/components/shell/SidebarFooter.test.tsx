// Fork addition (Shell): unit tests for SidebarFooter usage meter selection,
// Settings / ⋯ menu, hidden Sign in / Connect mobile, and non-blocking nudges.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AgentAccount } from "../../hooks/useAgentAccounts";
import { useCloudSuggestionsStore } from "../../lib/cloud-suggestions/store";
import { TooltipProvider } from "../ui/tooltip";
import { selectFooterUsageMeter, SidebarFooter } from "./SidebarFooter";

vi.mock("../../hooks/useAgentAccounts", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../../hooks/useAgentAccounts")>();
	return {
		...actual,
		useAgentAccounts: () => ({
			data: [
				{
					id: "acc-1",
					provider: "claude",
					default: true,
					signedIn: true,
					loggedIn: true,
					limits: {
						fetchedAt: "2026-12-09T12:00:00Z",
						windows: [
							{ id: "five_hour", label: "5-hour", durationMinutes: 300, usedPercent: 62, resetsAt: "2026-12-09T14:30:00Z" },
							{ id: "seven_day", label: "7-day", durationMinutes: 10080, usedPercent: 18, resetsAt: "2026-12-16T00:00:00Z" },
						],
					},
				} as unknown as AgentAccount,
			],
		}),
	};
});

vi.mock("../../hooks/useUpdateStatus", () => ({
	useUpdateStatus: () => ({ status: { state: "idle" } }),
}));

describe("selectFooterUsageMeter", () => {
	const now = new Date("2026-12-09T12:00:00Z");

	it("selects the default subscription five_hour window and hides API-key accounts", () => {
		const apiOnly = [{ id: "k1", provider: "claude", kind: "api_key", default: true, loggedIn: true }] as unknown as AgentAccount[];
		expect(selectFooterUsageMeter(apiOnly, now, "en-US")).toBeNull();

		const codex = [
			{
				id: "cx-1",
				provider: "codex",
				default: true,
				signedIn: true,
				limits: {
					windows: [
						{ id: "weekly", label: "Weekly", durationMinutes: 10080, usedPercent: 20 },
						{ id: "short", label: "Short", durationMinutes: 180, usedPercent: 80 },
					],
				},
			},
		] as unknown as AgentAccount[];
		const meter = selectFooterUsageMeter(codex, now, "en-US");
		expect(meter?.percent).toBe(80);
		expect(meter?.tone).toBe("bg-warning");
	});
});

describe("SidebarFooter", () => {
	it("renders Settings, usage meter, and ⋯ menu without Sign in, Connect mobile, or session_list suggestions", () => {
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const onSettings = vi.fn();
		const onUsage = vi.fn();

		render(
			<QueryClientProvider client={qc}>
				<TooltipProvider>
					<SidebarFooter usageActive onOpenSettings={onSettings} onOpenUsage={onUsage} />
				</TooltipProvider>
			</QueryClientProvider>,
		);

		fireEvent.click(screen.getByRole("button", { name: /Settings/ }));
		expect(onSettings).toHaveBeenCalledOnce();

		const meter = screen.getByRole("button", { name: /62%/ });
		expect(meter.textContent).toContain("claude");
		expect(meter).toHaveAttribute("data-active", "true");
		expect(meter).toHaveAttribute("aria-current", "page");
		fireEvent.click(meter);
		expect(onUsage).toHaveBeenCalledOnce();

		expect(screen.queryByText(/Sign in/i)).toBeNull();
		expect(screen.queryByText(/Connect mobile/i)).toBeNull();
		expect(useCloudSuggestionsStore.getState().visible.some((s) => s.surface === "session_list")).toBe(false);
	});
});
