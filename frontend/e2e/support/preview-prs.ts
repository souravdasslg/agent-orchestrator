import type { Page } from "@playwright/test";
import type { SessionPRSummary } from "../../src/renderer/hooks/useSessionScmSummary";

const REPO = "Untrivial-ai/agent-orchestrator";

/** One pull request as the daemon describes it: open, passing and mergeable unless the spec says otherwise. */
export function previewPR(number: number, overrides: Partial<SessionPRSummary> = {}): SessionPRSummary {
	const url = `https://github.com/${REPO}/pull/${number}`;
	const now = "2026-12-10T10:00:00.000Z";
	return {
		url,
		htmlUrl: url,
		number,
		title: `Preview change ${number}`,
		state: "open",
		provider: "github",
		repo: REPO,
		author: "octocat",
		sourceBranch: `demo/${number}`,
		targetBranch: "main",
		headSha: `preview-${number}`,
		additions: 42,
		deletions: 8,
		changedFiles: 3,
		labels: [],
		requestedReviewers: [],
		commits: [],
		commitCount: 1,
		ci: { autoInjectCI: true, checks: [], state: "passing", failingChecks: [] },
		review: { decision: "none", hasUnresolvedHumanComments: false, unresolvedBy: [] },
		mergeability: { state: "mergeable", reasons: [], prUrl: url, conflictFiles: [] },
		createdAt: now,
		stateChangedAt: now,
		updatedAt: now,
		observedAt: now,
		ciObservedAt: now,
		reviewObservedAt: now,
		...overrides,
	};
}

/** Answers the fake daemon's PR request for one session. */
export async function servePRs(page: Page, sessionId: string, prs: SessionPRSummary[]): Promise<void> {
	await page.route(`**/api/v1/sessions/${sessionId}/pr`, (route) => route.fulfill({ json: { prs, linkedPrs: [] } }));
}
