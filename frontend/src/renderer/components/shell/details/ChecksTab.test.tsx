import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionPRSummary } from "../../../hooks/useSessionScmSummary";
import { sessionScmSummaryQueryKey } from "../../../hooks/useSessionScmSummary";
import { workspaceQueryKey } from "../../../hooks/useWorkspaceQuery";
import { noPRDetails } from "../../../lib/pr-display";
import type { WorkspaceSession, WorkspaceSummary } from "../../../types/workspace";
import { ChecksTab } from "./ChecksTab";

const { getMock, patchMock } = vi.hoisted(() => ({
	getMock: vi.fn(),
	patchMock: vi.fn(),
}));

vi.mock("../../../lib/preview-mode", () => ({
	usesPreviewWorkspaceData: false,
}));

vi.mock("../../../lib/host-clients", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../../lib/host-clients")>()),
	clientForSessionHost: () => ({
		GET: getMock,
		PATCH: patchMock,
	}),
}));

function makeSession(overrides: Partial<WorkspaceSession> = {}): WorkspaceSession {
	return {
		id: "sess-1",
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
		...overrides,
	};
}

function makePR(overrides: Partial<SessionPRSummary> = {}): SessionPRSummary {
	return {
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
				{ name: "lint", status: "passed", url: "https://github.com/org/ao-demo/actions/runs/1" },
				{ name: "typecheck", status: "passed", url: "https://github.com/org/ao-demo/actions/runs/2" },
				{ name: "unit (node 22)", status: "passed" },
				{ name: "build", status: "passed" },
				{ name: "CodeQL", status: "passed" },
				{ name: "e2e (webkit)", status: "in_progress", url: "https://github.com/org/ao-demo/actions/runs/6" },
				{ name: "e2e (chromium)", status: "failed", url: "https://github.com/org/ao-demo/actions/runs/7" },
			],
			failingChecks: [
				{ name: "e2e (chromium)", status: "failed", conclusion: "failure", url: "https://github.com/org/ao-demo/actions/runs/7" },
			],
		},
		review: {
			decision: "review_required",
			reviews: [],
			hasUnresolvedHumanComments: false,
			unresolvedBy: [],
		},
		mergeability: {
			prUrl: "https://github.com/org/ao-demo/pull/142",
			state: "blocked",
			reasons: ["checks"],
		},
		...overrides,
	};
}

function renderWithClient(ui: ReactNode, queryClient: QueryClient) {
	return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe("ChecksTab", () => {
	beforeEach(() => {
		getMock.mockReset();
		patchMock.mockReset();
		getMock.mockResolvedValue({ data: { prs: [] }, error: undefined, response: { status: 200 } });
		patchMock.mockResolvedValue({ data: { ok: true }, error: undefined, response: { status: 200 } });
	});

	it("renders failed checks first outside folds, then collapsible in-progress and passed folds", () => {
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const session = makeSession();
		const pr = makePR();
		queryClient.setQueryData(sessionScmSummaryQueryKey(session.id), { prs: [pr] });

		renderWithClient(
			<ChecksTab onOpenPullRequest={vi.fn()} prs={[pr]} session={session} />,
			queryClient,
		);

		expect(screen.getByTestId("details-checks-banner")).toHaveTextContent("Checks failed");
		expect(screen.getByTestId("details-checks-banner")).toHaveTextContent("merge blocked");
		expect(screen.getByText("Checks on #142")).toBeInTheDocument();
		expect(screen.getByTestId("details-checks-tally")).toHaveTextContent("5 of 7 passed");

		const failedList = screen.getByTestId("details-checks-failed-list");
		const folds = screen.getByTestId("details-checks-folds");
		expect(failedList.compareDocumentPosition(folds) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(within(failedList).getByRole("link", { name: /e2e \(chromium\)/ })).toHaveAttribute(
			"href",
			"https://github.com/org/ao-demo/actions/runs/7",
		);
		expect(within(failedList).getByText("Fixing")).toBeInTheDocument();
		expect(within(failedList).getByText("sent to this session")).toBeInTheDocument();

		const inProgressFold = screen.getByTestId("checks-fold-inProgress");
		expect(within(inProgressFold).getByRole("button", { name: "1 in progress" })).toHaveAttribute(
			"aria-expanded",
			"true",
		);
		expect(within(inProgressFold).getByText("e2e (webkit)")).toBeInTheDocument();

		const passedFold = screen.getByTestId("checks-fold-passed");
		const passedTrigger = within(passedFold).getByRole("button", { name: "5 passed" });
		expect(passedTrigger).toHaveAttribute("aria-expanded", "false");
		expect(within(passedFold).queryByText("lint")).not.toBeInTheDocument();

		fireEvent.click(passedTrigger);
		expect(passedTrigger).toHaveAttribute("aria-expanded", "true");
		expect(within(passedFold).getByText("lint")).toBeInTheDocument();
		expect(within(passedFold).getByText("CodeQL")).toBeInTheDocument();
	});

	it("opens the passed fold by default when all checks pass", () => {
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const session = makeSession();
		const pr = makePR({
			ci: {
				state: "passing",
				autoInjectCI: true,
				checks: [
					{ name: "lint", status: "passed" },
					{ name: "typecheck", status: "passed" },
				],
				failingChecks: [],
			},
			mergeability: { prUrl: "https://github.com/org/ao-demo/pull/142", state: "mergeable", reasons: [] },
		});
		queryClient.setQueryData(sessionScmSummaryQueryKey(session.id), { prs: [pr] });

		renderWithClient(<ChecksTab prs={[pr]} session={session} />, queryClient);

		expect(screen.getByTestId("details-checks-banner")).toHaveTextContent("All checks passed");
		expect(screen.queryByTestId("details-checks-failed-list")).not.toBeInTheDocument();
		const passedFold = screen.getByTestId("checks-fold-passed");
		expect(within(passedFold).getByRole("button", { name: "2 passed" })).toHaveAttribute("aria-expanded", "true");
		expect(within(passedFold).getByText("lint")).toBeInTheDocument();
	});

	it("toggles Fix failing checks, patches autoInjectCI, updates cache, and navigates to the PR tab", async () => {
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const session = makeSession({ autoInjectCI: true });
		const pr = makePR();
		const workspace: WorkspaceSummary = {
			id: "ao-demo",
			name: "ao-demo",
			path: "/repos/ao-demo",
			type: "main",
			sessions: [session],
		};
		queryClient.setQueryData(workspaceQueryKey, [workspace]);
		queryClient.setQueryData(sessionScmSummaryQueryKey(session.id), { prs: [pr] });
		const onOpenPullRequest = vi.fn();

		renderWithClient(
			<ChecksTab onOpenPullRequest={onOpenPullRequest} prs={[pr]} session={session} />,
			queryClient,
		);

		const toggle = screen.getByRole("switch", { name: "Fix failing checks" });
		expect(toggle).toHaveAttribute("aria-checked", "true");

		fireEvent.click(toggle);

		await waitFor(() => {
			expect(patchMock).toHaveBeenCalledWith("/api/v1/sessions/{sessionId}/auto-inject-ci", {
				params: { path: { sessionId: "sess-1" } },
				body: { autoInjectCI: false },
			});
		});

		const updated = queryClient.getQueryData<WorkspaceSummary[]>(workspaceQueryKey);
		expect(updated?.[0]?.sessions[0]?.autoInjectCI).toBe(false);
		expect(screen.queryByText("sent to this session")).not.toBeInTheDocument();

		fireEvent.click(screen.getByTestId("details-checks-open-pr"));
		expect(onOpenPullRequest).toHaveBeenCalledWith("https://github.com/org/ao-demo/pull/142");
	});
});
