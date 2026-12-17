import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationActivity } from "../../types/conversation";
import type { WorkspaceSession } from "../../types/workspace";
import { TooltipProvider } from "../ui/tooltip";

const { shellEnabledMock } = vi.hoisted(() => ({
	shellEnabledMock: vi.fn(() => true),
}));

vi.mock("../../lib/shell/shell-flag", () => ({
	shellEnabled: () => shellEnabledMock(),
}));

import { ApprovalCard, TurnResults } from "../chat/ChatTimelineItems";
import { ElicitationDock } from "../chat/ElicitationDock";
import { ActivityTimeline } from "../SessionInspector";

function renderWithProviders(ui: ReactNode) {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return render(
		<QueryClientProvider client={qc}>
			<TooltipProvider>{ui}</TooltipProvider>
		</QueryClientProvider>,
	);
}

function makeQuestionActivity(): ConversationActivity {
	return {
		kind: "activity",
		id: "ask-1",
		sequence: 10,
		revision: 1,
		activityKind: "user_input",
		status: "pending",
		summary: "Where should people land after they sign in again?",
		requestId: "req-ask-1",
		detail: {
			inputMode: "form",
			message: "Where should people land after they sign in again?",
			schema: {
				type: "object",
				required: ["landing"],
				properties: {
					landing: {
						type: "string",
						title: "Landing route",
						oneOf: [
							{ const: "previous", title: "The page they were on", description: "Keep ?next= path" },
							{ const: "dashboard", title: "Always the dashboard", description: "Simpler redirect" },
						],
					},
				},
			},
		},
		createdAt: "2026-12-10T10:00:00Z",
	};
}

function makeApprovalActivity(): ConversationActivity {
	return {
		kind: "activity",
		id: "app-1",
		sequence: 11,
		revision: 1,
		activityKind: "approval",
		status: "pending",
		summary: "npm test -- auth",
		requestId: "req-app-1",
		detail: {
			command: "npm test -- auth",
			reason: "Run auth tests",
		},
		decisions: [
			{ id: "allow_once", label: "Allow once", kind: "allow_once" },
			{ id: "reject_once", label: "Deny", kind: "reject_once" },
		],
		createdAt: "2026-12-10T10:01:00Z",
	};
}

beforeEach(() => {
	shellEnabledMock.mockReset();
	shellEnabledMock.mockReturnValue(true);
});

afterEach(() => {
	cleanup();
});

describe("Session question, approval, diff, and timeline shell framing", () => {
	it("applies amber question framing and Send answer label when shell is on", async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });
		const onResolve = vi.fn();

		renderWithProviders(
			<ElicitationDock activity={makeQuestionActivity()} harness="claude-code" onResolve={onResolve} />,
		);

		const dock = screen.getByTestId("elicitation-dock");
		expect(dock).toHaveAttribute("data-bhq-question-dock", "true");
		const sendButton = screen.getByRole("button", { name: "Send answer" });
		expect(sendButton).toHaveAttribute("data-bhq-tone", "warn");

		await user.click(screen.getByText("The page they were on"));
		await user.click(sendButton);
		expect(onResolve).toHaveBeenCalledWith("req-ask-1", "accept", { landing: "previous" });
	});

	it("declines question cleanly via Skip button", async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });
		const onResolve = vi.fn();

		renderWithProviders(
			<ElicitationDock activity={makeQuestionActivity()} harness="claude-code" onResolve={onResolve} />,
		);

		await user.click(screen.getByRole("button", { name: "Skip" }));
		expect(onResolve).toHaveBeenCalledWith("req-ask-1", "decline", undefined);
	});

	it("preserves upstream Continue label and omits fork question attributes when shell is off", () => {
		shellEnabledMock.mockReturnValue(false);

		renderWithProviders(
			<ElicitationDock activity={makeQuestionActivity()} harness="claude-code" onResolve={vi.fn()} />,
		);

		expect(screen.getByTestId("elicitation-dock")).not.toHaveAttribute("data-bhq-question-dock");
		const continueBtn = screen.getByRole("button", { name: "Continue" });
		expect(continueBtn).not.toHaveAttribute("data-bhq-tone");
	});

	it("applies amber framing and Approve/Deny actions on ApprovalCard when shell is on", async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });
		const onDecide = vi.fn();

		renderWithProviders(<ApprovalCard activity={makeApprovalActivity()} onDecide={onDecide} />);

		const group = screen.getByRole("group", { name: "Approval request req-app-1" });
		expect(group).toHaveAttribute("data-bhq-approval-card", "true");
		const allowBtn = screen.getByRole("button", { name: /Allow/ });
		expect(allowBtn).toHaveAttribute("data-bhq-tone", "warn");

		await user.click(allowBtn);
		expect(onDecide).toHaveBeenCalledWith("req-app-1", "allow_once");

		await user.click(screen.getByRole("button", { name: /Deny|Reject|Decline/i }));
		expect(onDecide).toHaveBeenCalledWith("req-app-1", "reject_once");
	});

	it("labels changed-files Review button as Review changes when shell is on and Review when off", () => {
		const diff = {
			files: [{ path: "src/auth/redirect.ts", status: "modified" as const, additions: 9, deletions: 2 }],
		};
		const { unmount } = renderWithProviders(<TurnResults diff={diff} onReview={vi.fn()} />);
		expect(screen.getByRole("button", { name: "Review changes" })).toBeInTheDocument();
		unmount();

		shellEnabledMock.mockReturnValue(false);
		renderWithProviders(<TurnResults diff={diff} onReview={vi.fn()} />);
		expect(screen.getByRole("button", { name: "Review" })).toBeInTheDocument();
	});

	it("renders Created worktree and Archived timeline rows when shell is on", () => {
		const archivedSession: WorkspaceSession = {
			id: "sess-1",
			workspaceId: "ao-demo",
			workspaceName: "ao-demo",
			title: "Fix login redirect",
			provider: "claude-code",
			kind: "worker",
			mode: "chat",
			status: "terminated",
			kanbanColumn: "archive",
			isTerminated: true,
			activity: { state: "exited", lastActivityAt: "2026-12-10T15:03:00Z" },
			createdAt: "2026-12-10T14:02:00Z",
			updatedAt: "2026-12-10T15:03:00Z",
			prs: [],
		};

		const { unmount } = renderWithProviders(
			<ActivityTimeline
				session={archivedSession}
				prs={[
					{
						number: 142,
						title: "Fix login redirect",
						state: "merged",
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
						commits: [],
						labels: [],
						requestedReviewers: [],
						createdAt: "2026-12-10T14:12:00Z",
						stateChangedAt: "2026-12-10T15:03:00Z",
						updatedAt: "2026-12-10T15:03:00Z",
						ci: { state: "passing", autoInjectCI: true, checks: [], failingChecks: [] },
						review: { decision: "approved", reviews: [], hasUnresolvedHumanComments: false, unresolvedBy: [] },
						mergeability: { prUrl: "https://github.com/org/ao-demo/pull/142", state: "mergeable", reasons: [] },
					},
				]}
			/>,
		);

		expect(screen.getByText("Created worktree")).toBeInTheDocument();
		expect(screen.getByText("Archived")).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "Opened PR #142" })).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "Merged PR #142" })).toBeInTheDocument();
		unmount();

		shellEnabledMock.mockReturnValue(false);
		renderWithProviders(<ActivityTimeline session={archivedSession} prs={[]} />);
		expect(screen.getByText("Created workspace")).toBeInTheDocument();
	});
});
