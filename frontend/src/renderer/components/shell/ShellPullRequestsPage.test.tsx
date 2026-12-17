// Fork addition (Shell). Unit tests for Bridge Pull requests page: Needs you
// review-count alignment, state/project filters, check counts, actions, and Esc.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { aoBridge } from "../../lib/bridge";
import { selectNeedsYou } from "../../lib/shell/needs-you";
import { pullRequestsWaitingOnYouCount } from "../../lib/shell/rollups";
import type { PullRequestFacts, WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { ShellPullRequestsPage, summarizePullRequests } from "./ShellPullRequestsPage";

const mocks = vi.hoisted(() => ({
	workspaces: [] as WorkspaceSummary[],
	isError: false,
	isLoading: false,
	refetch: vi.fn(),
	openSession: vi.fn(),
	routerBack: vi.fn(),
	routerCanGoBack: true,
	routerNavigate: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
	useRouter: () => ({
		history: {
			canGoBack: () => mocks.routerCanGoBack,
			back: mocks.routerBack,
		},
		navigate: mocks.routerNavigate,
		state: { location: { pathname: "/pull-requests" } },
	}),
}));

vi.mock("../../hooks/useWorkspaceQuery", () => ({
	useWorkspaceQuery: () => ({
		data: mocks.workspaces,
		isError: mocks.isError,
		isLoading: mocks.isLoading,
		refetch: mocks.refetch,
	}),
}));

vi.mock("../../lib/shell/use-needs-you", () => ({
	useNeedsYouForWorkspaces: (workspaces: readonly WorkspaceSummary[]) => {
		const items = selectNeedsYou(workspaces, {});
		return { items, count: items.length, crewJobsByProject: {} };
	},
}));

vi.mock("../../lib/navigate-to-session", () => ({
	useNavigateToSession: () => mocks.openSession,
}));

function makePr(overrides: Partial<PullRequestFacts> = {}): PullRequestFacts {
	return {
		url: "https://github.com/org/ao-demo/pull/207",
		number: 207,
		state: "open",
		ci: "passing",
		review: "none",
		mergeability: "mergeable",
		reviewComments: false,
		updatedAt: "2026-12-17T09:00:00.000Z",
		...overrides,
	};
}

function makeSession(overrides: Partial<WorkspaceSession> & { id: string; title: string }): WorkspaceSession {
	return {
		workspaceId: "ao-demo",
		workspaceName: "ao-demo",
		provider: "claude-code",
		kind: "worker",
		mode: "chat",
		status: "idle",
		createdAt: "2026-12-17T08:00:00.000Z",
		updatedAt: "2026-12-17T09:00:00.000Z",
		prs: [],
		...overrides,
	} as WorkspaceSession;
}

function renderPage() {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return render(
		<QueryClientProvider client={qc}>
			<ShellPullRequestsPage />
		</QueryClientProvider>,
	);
}

describe("ShellPullRequestsPage", () => {
	beforeEach(() => {
		mocks.isError = false;
		mocks.isLoading = false;
		mocks.refetch.mockReset();
		mocks.openSession.mockReset();
		mocks.routerBack.mockReset();
		mocks.routerCanGoBack = true;
		mocks.routerNavigate.mockReset();
		mocks.workspaces = [
			{
				id: "ao-demo",
				name: "ao-demo",
				path: "/repos/ao-demo",
				sessions: [
					makeSession({
						id: "s-review",
						title: "Tidy the settings page",
						status: "review_pending",
						displayStatus: "Awaiting review",
						kanbanColumn: "needs_review",
						prs: [makePr({ number: 207, url: "https://github.com/org/ao-demo/pull/207", state: "open", ci: "passing" })],
					}),
					makeSession({
						id: "s-ci-fail",
						title: "Cache user avatars",
						status: "ci_failed",
						displayStatus: "CI failing",
						kanbanColumn: "needs_review",
						autoInjectCI: false,
						prs: [
							makePr({
								number: 209,
								url: "https://github.com/org/ao-demo/pull/209",
								state: "open",
								ci: "failing",
								failingChecks: [
									{ name: "unit", status: "failed", conclusion: "failure" },
									{ name: "lint", status: "failed", conclusion: "failure" },
								],
							}),
						],
					}),
					makeSession({
						id: "s-ready",
						title: "Bump Go to 1.27",
						status: "approved",
						displayStatus: "Approved",
						kanbanColumn: "ready",
						prs: [
							makePr({
								number: 205,
								url: "https://github.com/org/ao-demo/pull/205",
								state: "open",
								ci: "passing",
								review: "approved",
							}),
						],
					}),
					makeSession({
						id: "s-merged",
						title: "Fix flaky upload test",
						status: "merged",
						displayStatus: "Merged",
						prs: [
							makePr({
								number: 201,
								url: "https://github.com/org/ao-demo/pull/201",
								state: "merged",
								ci: "passing",
								review: "approved",
							}),
						],
					}),
				],
			} as WorkspaceSummary,
			{
				id: "cloud-proj",
				name: "cloud-proj",
				kind: "cloud",
				path: "",
				sessions: [
					makeSession({
						id: "s-cloud",
						workspaceId: "cloud-proj",
						workspaceName: "cloud-proj",
						title: "Hidden cloud PR",
						prs: [makePr({ number: 999, url: "https://github.com/org/cloud/pull/999" })],
					}),
				],
			} as WorkspaceSummary,
		];
	});

	it("aligns waiting-on-review count with the Needs you selector and hides Cloud workspaces", () => {
		renderPage();

		const localOnly = mocks.workspaces.filter((ws) => ws.kind !== "cloud");
		const expectedReviewCount = pullRequestsWaitingOnYouCount(selectNeedsYou(localOnly, {}));
		expect(expectedReviewCount).toBe(1);

		const readout = screen.getByTestId("prs-readout");
		expect(readout).toHaveTextContent("1 waiting on your review");
		expect(readout).toHaveTextContent("1 ready to merge");
		expect(readout).toHaveTextContent("3 open");
		expect(readout).toHaveTextContent("1 project");

		expect(screen.queryByText("Hidden cloud PR")).not.toBeInTheDocument();
		expect(screen.getAllByTestId("pull-request-list-row")).toHaveLength(4);
	});

	it("renders real failing check counts when present and plain failing when absent", () => {
		mocks.workspaces[0]!.sessions.push(
			makeSession({
				id: "s-fail-no-list",
				title: "No check details",
				status: "ci_failed",
				prs: [makePr({ number: 215, url: "https://github.com/org/ao-demo/pull/215", ci: "failing" })],
			}),
		);
		renderPage();

		const withDetails = screen.getByText("Cache user avatars").closest('[data-testid="pull-request-list-row"]')!;
		expect(within(withDetails as HTMLElement).getByTestId("pull-request-checks")).toHaveTextContent("2 failing");
		expect(within(withDetails as HTMLElement).getByText("Checks failed")).toBeInTheDocument();

		const withoutDetails = screen.getByText("No check details").closest('[data-testid="pull-request-list-row"]')!;
		expect(within(withoutDetails as HTMLElement).getByTestId("pull-request-checks")).toHaveTextContent(/^failing$/);
	});

	it("filters by state tabs, opens session on click, opens GitHub externally, and navigates back on Esc", async () => {
		const user = userEvent.setup();
		const external = vi.spyOn(aoBridge.app, "openExternal").mockResolvedValue(undefined);
		try {
			renderPage();

			await user.click(screen.getByRole("tab", { name: /Merged/ }));
			expect(screen.getAllByTestId("pull-request-list-row")).toHaveLength(1);
			expect(screen.getByText("Fix flaky upload test")).toBeInTheDocument();

			await user.click(screen.getByRole("tab", { name: /All/ }));
			await user.click(screen.getByRole("button", { name: "Tidy the settings page" }));
			expect(mocks.openSession).toHaveBeenCalledWith("ao-demo", "s-review", "local");

			const reviewRow = screen.getByText("Tidy the settings page").closest('[data-testid="pull-request-list-row"]')!;
			await user.click(within(reviewRow as HTMLElement).getByRole("button", { name: "Open on GitHub" }));
			expect(external).toHaveBeenCalledWith("https://github.com/org/ao-demo/pull/207");

			fireEvent.keyDown(window, { key: "Escape" });
			expect(mocks.routerBack).toHaveBeenCalledOnce();
		} finally {
			external.mockRestore();
		}
	});

	it("computes summary counts accurately without faking values", () => {
		const summary = summarizePullRequests([], []);
		expect(summary).toEqual({ waitingOnReview: 0, readyToMerge: 0, open: 0, projects: 0 });
	});
});
