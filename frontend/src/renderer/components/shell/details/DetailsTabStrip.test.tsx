import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionPRSummary } from "../../../hooks/useSessionScmSummary";
import { sessionScmSummaryQueryKey } from "../../../hooks/useSessionScmSummary";
import { appI18n } from "../../../i18n";
import { noPRDetails } from "../../../lib/pr-display";
import type { WorkspaceSession } from "../../../types/workspace";
import { SessionInspector } from "../../SessionInspector";
import { TooltipProvider } from "../../ui/tooltip";
import { DetailsTabStrip } from "./DetailsTabStrip";
import { buildDetailsTabs, partitionDetailsTabs, prHasFailingChecks } from "./details-tabs";

const shellState = vi.hoisted(() => ({ enabled: false }));

vi.mock("../../../lib/shell/shell-flag", () => ({
	shellEnabled: () => shellState.enabled,
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => vi.fn(),
}));

vi.mock("../../../lib/api-client", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../../lib/api-client")>()),
	apiClient: {
		GET: vi.fn().mockResolvedValue({ data: { prs: [], linkedPrs: [] }, error: undefined, response: { status: 200 } }),
		PATCH: vi.fn().mockResolvedValue({ data: { ok: true }, error: undefined, response: { status: 200 } }),
		POST: vi.fn().mockResolvedValue({ data: { ok: true }, error: undefined, response: { status: 200 } }),
	},
}));

describe("details-tabs model", () => {
	it("orders regular session tabs as Summary, Files, Checks, Reviews, Browser, Pull request, Plan", () => {
		const tabs = buildDetailsTabs({
			availablePanels: [
				{ id: "plan", fallbackLabel: "Plan" },
				{ id: "summary", fallbackLabel: "Summary" },
				{ id: "files", fallbackLabel: "Files" },
				{ id: "checks", fallbackLabel: "Checks" },
				{ id: "reviews", fallbackLabel: "Reviews" },
				{ id: "browser", fallbackLabel: "Browser" },
				{ id: "pr", fallbackLabel: "Pull request" },
				{ id: "artifacts", fallbackLabel: "Artifacts" },
			],
			openTabIds: ["summary"],
			activeView: "summary",
			primaryPRView: "pr:https://github.com/org/ao-demo/pull/142",
			hasCrew: false,
			hasFailingChecks: true,
			badges: {},
			t: appI18n.t,
		});

		expect(tabs.map((tab) => tab.label)).toEqual([
			"Summary",
			"Files",
			"Checks",
			"Reviews",
			"Browser",
			"Pull request",
			"Plan",
		]);
		expect(tabs.find((tab) => tab.kind === "checks")?.failingDot).toBe(true);
	});

	it("orders crew session tabs with Crew and Plan first before Summary, Files, Checks", () => {
		const tabs = buildDetailsTabs({
			availablePanels: [
				{ id: "summary", fallbackLabel: "Summary" },
				{ id: "files", fallbackLabel: "Files" },
				{ id: "checks", fallbackLabel: "Checks" },
				{ id: "reviews", fallbackLabel: "Reviews" },
				{ id: "browser", fallbackLabel: "Browser" },
				{ id: "crew", fallbackLabel: "Crew" },
				{ id: "plan", fallbackLabel: "Plan" },
				{ id: "pr", fallbackLabel: "Pull request" },
			],
			openTabIds: ["crew"],
			activeView: "crew",
			primaryPRView: "pr:https://github.com/org/ao-demo/pull/142",
			hasCrew: true,
			hasFailingChecks: false,
			badges: {},
			t: appI18n.t,
		});

		expect(tabs.map((tab) => tab.label)).toEqual([
			"Crew",
			"Plan",
			"Summary",
			"Files",
			"Checks",
			"Reviews",
			"Browser",
			"Pull request",
		]);
	});

	it("omits Checks and Pull request when no PR is available and keeps secondary panels behind Add panel unless open", () => {
		const tabs = buildDetailsTabs({
			availablePanels: [
				{ id: "summary", fallbackLabel: "Summary" },
				{ id: "files", fallbackLabel: "Files" },
				{ id: "reviews", fallbackLabel: "Reviews" },
				{ id: "browser", fallbackLabel: "Browser" },
				{ id: "artifacts", fallbackLabel: "Artifacts" },
				{ id: "sideChat", fallbackLabel: "Side chat" },
			],
			openTabIds: ["summary", "artifacts"],
			activeView: "summary",
			primaryPRView: undefined,
			hasCrew: false,
			hasFailingChecks: false,
			badges: { artifacts: true },
			t: appI18n.t,
		});

		expect(tabs.map((tab) => tab.id)).toEqual(["summary", "files", "reviews", "browser", "artifacts"]);
		expect(tabs.find((tab) => tab.id === "artifacts")?.closable).toBe(true);
	});

	it("keeps the active tab visible when partitioning overflow into More", () => {
		const tabs = buildDetailsTabs({
			availablePanels: [
				{ id: "crew", fallbackLabel: "Crew" },
				{ id: "plan", fallbackLabel: "Plan" },
				{ id: "summary", fallbackLabel: "Summary" },
				{ id: "files", fallbackLabel: "Files" },
				{ id: "checks", fallbackLabel: "Checks" },
				{ id: "reviews", fallbackLabel: "Reviews" },
				{ id: "browser", fallbackLabel: "Browser" },
			],
			openTabIds: ["crew"],
			activeView: "browser",
			primaryPRView: undefined,
			hasCrew: true,
			hasFailingChecks: false,
			badges: {},
			t: appI18n.t,
		});

		const { visible, overflow } = partitionDetailsTabs(tabs, "browser", 5);
		expect(visible.map((tab) => tab.id)).toContain("browser");
		expect(visible).toHaveLength(5);
		expect(overflow.map((tab) => tab.id)).toEqual(["checks", "reviews"]);
	});

	it("detects failing checks from either rollup state or check items", () => {
		const base = {
			ci: { state: "passing", autoInjectCI: true, checks: [], failingChecks: [] },
		} as unknown as SessionPRSummary;
		expect(prHasFailingChecks(base)).toBe(false);
		expect(
			prHasFailingChecks({ ...base, ci: { state: "failing", autoInjectCI: true, checks: [], failingChecks: [] } }),
		).toBe(true);
		expect(
			prHasFailingChecks({
				...base,
				ci: { state: "pending", autoInjectCI: true, checks: [{ name: "e2e", status: "failed" }], failingChecks: [] },
			}),
		).toBe(true);
	});
});

describe("DetailsTabStrip", () => {
	it("renders labelled text tabs, failing dot on Checks, More overflow, and Add panel button", () => {
		const onViewChange = vi.fn();
		const tabs = buildDetailsTabs({
			availablePanels: [
				{ id: "crew", fallbackLabel: "Crew" },
				{ id: "plan", fallbackLabel: "Plan" },
				{ id: "summary", fallbackLabel: "Summary" },
				{ id: "files", fallbackLabel: "Files" },
				{ id: "checks", fallbackLabel: "Checks" },
				{ id: "reviews", fallbackLabel: "Reviews" },
				{ id: "browser", fallbackLabel: "Browser" },
			],
			openTabIds: ["crew"],
			activeView: "crew",
			primaryPRView: undefined,
			hasCrew: true,
			hasFailingChecks: true,
			badges: {},
			t: appI18n.t,
		});

		render(
			<DetailsTabStrip
				activeView="crew"
				hasCrew
				isVisible
				launcherTabs={[
					{ id: "summary", label: "Summary", icon: null, isOpen: true },
					{ id: "artifacts", label: "Artifacts", icon: null, isOpen: false },
				]}
				onOpenLauncherTab={vi.fn()}
				onTabMenuOpenChange={vi.fn()}
				onViewChange={onViewChange}
				tabMenuOpen={false}
				tabs={tabs}
			/>,
		);

		expect(screen.getByRole("tablist", { name: "Details" })).toBeInTheDocument();
		expect(screen.getByRole("tab", { name: "Crew" })).toHaveAttribute("aria-selected", "true");
		expect(screen.getByTestId("details-checks-failed-dot")).toBeInTheDocument();
		expect(screen.getByTestId("details-more-tabs")).toHaveTextContent("More");
		expect(screen.getByRole("button", { name: "Add panel" })).toHaveTextContent("Add panel");

		fireEvent.click(screen.getByRole("tab", { name: /Checks/ }));
		expect(onViewChange).toHaveBeenCalledWith("checks");
	});
});

describe("SessionInspector shell hook parity", () => {
	afterEach(() => {
		shellState.enabled = false;
	});

	function makeInspectorFixture() {
		const session: WorkspaceSession = {
			id: "sess-insp",
			workspaceId: "ao-demo",
			workspaceName: "ao-demo",
			title: "Fix login redirect",
			provider: "claude-code",
			kind: "worker",
			branch: "fix/login-redirect",
			status: "working",
			updatedAt: "2026-12-17T10:00:00Z",
			autoInjectCI: true,
			prs: [
				{
					url: "https://github.com/org/ao-demo/pull/142",
					number: 142,
					state: "open",
					ci: "failing",
					review: "pending",
					mergeability: "blocked",
					reviewComments: false,
					updatedAt: "2026-12-17T10:00:00Z",
				},
			],
		};
		const pr: SessionPRSummary = {
			...noPRDetails(),
			number: 142,
			title: "Fix login redirect",
			state: "open",
			provider: "github",
			repo: "org/ao-demo",
			url: "https://github.com/org/ao-demo/pull/142",
			htmlUrl: "https://github.com/org/ao-demo/pull/142",
			author: "alice",
			headSha: "abc123",
			sourceBranch: "fix/login-redirect",
			targetBranch: "main",
			additions: 12,
			deletions: 3,
			changedFiles: 2,
			commitCount: 2,
			updatedAt: "2026-12-17T10:00:00Z",
			detailsObservedAt: "2026-12-17T10:00:00Z",
			ci: {
				state: "failing",
				autoInjectCI: true,
				checks: [
					{ name: "e2e (chromium)", status: "failed", url: "https://github.com/org/ao-demo/actions/runs/7" },
					{ name: "lint", status: "passed" },
				],
				failingChecks: [{ name: "e2e (chromium)", status: "failed", conclusion: "failure" }],
			},
			review: { decision: "review_required", reviews: [], hasUnresolvedHumanComments: false, unresolvedBy: [] },
			mergeability: { prUrl: "https://github.com/org/ao-demo/pull/142", state: "blocked", reasons: ["checks"] },
		};
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		queryClient.setQueryData(sessionScmSummaryQueryKey(session.id), { prs: [pr], linkedPrs: [] });
		return { session, queryClient };
	}

	it("renders Details panel with Checks tab and failing dot when shell is enabled", () => {
		shellState.enabled = true;
		const { session, queryClient } = makeInspectorFixture();
		render(
			<QueryClientProvider client={queryClient}>
				<TooltipProvider>
					<SessionInspector session={session} />
				</TooltipProvider>
			</QueryClientProvider>,
		);

		expect(screen.getByRole("complementary", { name: "Details" })).toBeInTheDocument();
		expect(screen.getByTestId("details-topbar")).toBeInTheDocument();
		expect(screen.getByRole("tab", { name: /Checks/ })).toBeInTheDocument();
		expect(screen.getByTestId("details-checks-failed-dot")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Add panel" })).toBeInTheDocument();

		fireEvent.click(screen.getByRole("tab", { name: /Checks/ }));
		expect(screen.getByTestId("details-checks-tab")).toBeInTheDocument();
		expect(screen.getByText("e2e (chromium)")).toBeInTheDocument();
	});

	it("keeps upstream Inspector chrome without Checks tab when shell is disabled", () => {
		shellState.enabled = false;
		const { session, queryClient } = makeInspectorFixture();
		render(
			<QueryClientProvider client={queryClient}>
				<TooltipProvider>
					<SessionInspector session={session} />
				</TooltipProvider>
			</QueryClientProvider>,
		);

		expect(screen.getByRole("complementary", { name: "Session inspector" })).toBeInTheDocument();
		expect(screen.queryByTestId("details-topbar")).not.toBeInTheDocument();
		expect(screen.queryByRole("tab", { name: /Checks/ })).not.toBeInTheDocument();
	});
});
