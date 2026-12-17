// Fork addition (Shell). Unit tests for Bridge Usage page: one-page Limits +
// 24-hour Cost/Tokens chart + Breakdown layout, hourly buckets, Cloud hidden, and Esc.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentAccount } from "../../hooks/useAgentAccounts";
import type { UsageReport } from "../../lib/usage-report";
import { TooltipProvider } from "../ui/tooltip";
import { buildUsageChartBuckets, ShellUsagePage } from "./ShellUsagePage";

const mocks = vi.hoisted(() => ({
	reportCalls: [] as Array<{ days: number; offset: number; projectId?: string }>,
	reportData: undefined as UsageReport | undefined,
	reportRefetch: vi.fn(),
	accountsData: [] as AgentAccount[],
	accountsRefresh: vi.fn(),
	workspaces: [
		{ id: "ao-demo", name: "ao-demo", path: "/repos/ao-demo", sessions: [] },
		{ id: "billing-api", name: "billing-api", path: "/repos/billing-api", sessions: [] },
	] as Array<{ id: string; name: string; path: string; kind?: string; sessions: unknown[] }>,
	navigateToSession: vi.fn(),
	routerBack: vi.fn(),
	routerNavigate: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
	useRouter: () => ({
		history: {
			canGoBack: () => true,
			back: mocks.routerBack,
		},
		navigate: mocks.routerNavigate,
		state: { location: { pathname: "/usage" } },
	}),
}));

vi.mock("../../hooks/useWorkspaceQuery", () => ({
	useWorkspaceQuery: () => ({ data: mocks.workspaces }),
}));

vi.mock("../../hooks/useUsageReport", () => ({
	useUsageReport: (days: number, offset: number, projectId?: string) => {
		mocks.reportCalls.push({ days, offset, projectId });
		return {
			data: mocks.reportData,
			isLoading: false,
			isFetching: false,
			error: null,
			refetch: mocks.reportRefetch,
		};
	},
	useUsagePrices: () => ({ data: { overrides: [] } }),
	useSaveUsagePrices: () => vi.fn(),
}));

vi.mock("../../hooks/useAgentAccounts", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../hooks/useAgentAccounts")>()),
	useAgentAccounts: () => ({
		data: mocks.accountsData,
		isLoading: false,
		isFetching: false,
		error: null,
	}),
	useAgentAccountActions: () => ({ refresh: mocks.accountsRefresh }),
}));

vi.mock("../../lib/navigate-to-session", () => ({
	useNavigateToSession: () => mocks.navigateToSession,
}));

function make24HourReport(): UsageReport {
	const periods = Array.from({ length: 24 }, (_, idx) => {
		const hour = String(idx).padStart(2, "0");
		return `2026-12-17T${hour}:00`;
	});
	return {
		days: 1,
		resolution: "hour",
		timeZone: "UTC",
		since: "2026-12-17T00:00:00Z",
		until: "2026-12-18T00:00:00Z",
		periods,
		rows: [
			{
				period: "2026-12-17T10:00",
				harness: "claude-code",
				model: "claude-opus-4-5",
				speed: "standard",
				events: 10,
				pricedEvents: 10,
				inputTokens: 1_500_000,
				cacheReadTokens: 6_000_000,
				cacheWriteTokens: 500_000,
				outputTokens: 600_000,
				inputCostNanos: 5_000_000_000,
				cacheReadCostNanos: 3_000_000_000,
				cacheWriteCostNanos: 2_000_000_000,
				outputCostNanos: 11_300_000_000,
				costNanos: 21_300_000_000,
				premiumNanos: 0,
				cacheSavingsNanos: 15_000_000_000,
			},
			{
				period: "2026-12-17T14:00",
				harness: "codex",
				model: "gpt-5.3-codex",
				speed: "standard",
				events: 6,
				pricedEvents: 6,
				inputTokens: 1_200_000,
				cacheReadTokens: 3_800_000,
				cacheWriteTokens: 300_000,
				outputTokens: 300_000,
				inputCostNanos: 4_000_000_000,
				cacheReadCostNanos: 1_100_000_000,
				cacheWriteCostNanos: 1_000_000_000,
				outputCostNanos: 3_600_000_000,
				costNanos: 9_700_000_000,
				premiumNanos: 0,
				cacheSavingsNanos: 6_100_000_000,
			},
		],
		sessions: [
			{
				sessionId: "s-1",
				projectId: "ao-demo",
				harness: "claude-code",
				title: "Fix login redirect",
				events: 10,
				pricedEvents: 10,
				tokens: 8_600_000,
				costNanos: 21_300_000_000,
				lastUsedAt: "2026-12-17T10:30:00Z",
			},
			{
				sessionId: "s-2",
				projectId: "billing-api",
				harness: "codex",
				title: "Migrate auth to sessions",
				events: 6,
				pricedEvents: 6,
				tokens: 5_600_000,
				costNanos: 9_700_000_000,
				lastUsedAt: "2026-12-17T14:20:00Z",
			},
		],
	} as UsageReport;
}

function renderPage() {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return render(
		<QueryClientProvider client={qc}>
			<TooltipProvider>
				<ShellUsagePage />
			</TooltipProvider>
		</QueryClientProvider>,
	);
}

describe("ShellUsagePage", () => {
	beforeEach(() => {
		mocks.reportCalls = [];
		mocks.reportData = make24HourReport();
		mocks.reportRefetch.mockReset().mockResolvedValue(undefined);
		mocks.accountsRefresh.mockReset().mockResolvedValue(undefined);
		mocks.navigateToSession.mockReset();
		mocks.routerBack.mockReset();
		mocks.accountsData = [
			{
				id: "claude-sub",
				provider: "claude",
				kind: "subscription",
				signedIn: true,
				loggedIn: true,
				default: true,
				plan: "max",
				limits: {
					fetchedAt: "2026-12-17T14:30:00Z",
					windows: [
						{
							id: "five_hour",
							label: "Session",
							usedPercent: 62,
							resetsAt: "2026-12-17T17:00:00Z",
							durationMinutes: 300,
						},
					],
				},
			} as unknown as AgentAccount,
		];
	});

	it("builds 24 hourly buckets for a 24-hour report and normalizes bar heights", () => {
		const report = make24HourReport();
		const costBuckets = buildUsageChartBuckets(report, "cost");
		expect(costBuckets).toHaveLength(24);
		expect(costBuckets[10]).toEqual({
			period: "2026-12-17T10:00",
			value: 21_300_000_000,
			heightPercent: 100,
			empty: false,
		});
		expect(costBuckets[14]!.empty).toBe(false);
		expect(costBuckets[0]!.empty).toBe(true);

		const tokenBuckets = buildUsageChartBuckets(report, "tokens");
		expect(tokenBuckets[10]!.value).toBe(8_600_000);
	});

	it("renders Limits, 24h Cost chart, and Breakdown together on one page with Cloud hidden", async () => {
		const user = userEvent.setup();
		renderPage();

		expect(mocks.reportCalls[0]).toEqual({ days: 1, offset: 0, projectId: undefined });
		expect(screen.getByTestId("usage-readout")).toHaveTextContent("$31.00");
		expect(screen.getByTestId("usage-readout")).toHaveTextContent("2 sessions");

		// Limits + Cost + Breakdown are visible at the same time (no separate tabs, no Cloud scope).
		expect(screen.getByTestId("usage-limits-section")).toBeInTheDocument();
		expect(screen.getByTestId("usage-cost-section")).toBeInTheDocument();
		expect(screen.getByTestId("usage-breakdown-section")).toBeInTheDocument();
		expect(screen.queryByRole("group", { name: "Where sessions ran" })).not.toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "AO Cloud" })).not.toBeInTheDocument();

		// 24 hourly bars render in the chart.
		const bars = screen.getAllByTestId("usage-chart-bar");
		expect(bars).toHaveLength(24);

		// Switching to Tokens updates the Cost heading and big total.
		await user.click(screen.getByRole("button", { name: "Tokens" }));
		expect(screen.getByTestId("usage-big-total")).toHaveTextContent("14.2M");

		// Switching Breakdown to Session lets the user jump to a session.
		const breakdown = screen.getByTestId("usage-breakdown-section");
		await user.click(within(breakdown).getByRole("button", { name: "Session" }));
		await user.click(within(breakdown).getByRole("button", { name: "Fix login redirect" }));
		expect(mocks.navigateToSession).toHaveBeenCalledWith("ao-demo", "s-1");

		// Refresh refetches both usage report and agent accounts.
		await user.click(screen.getByRole("button", { name: "Refresh" }));
		expect(mocks.reportRefetch).toHaveBeenCalledOnce();
		expect(mocks.accountsRefresh).toHaveBeenCalledOnce();

		// Esc navigates back.
		fireEvent.keyDown(window, { key: "Escape" });
		expect(mocks.routerBack).toHaveBeenCalledOnce();
	});
});
