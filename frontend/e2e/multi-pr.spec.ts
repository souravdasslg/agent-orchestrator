import { expect, test } from "@playwright/test";
import { installFakeAgent } from "./support/fake-bridge";
import { openInspector } from "./support/open-inspector";
import { previewPR, servePRs } from "./support/preview-prs";

// One session carrying four PRs that arrive with the merged one first: the
// multi-PR-per-session case this suite guards across the inspector rail.

test("the inspector rail stacks every PR a session owns, actionable-first", async ({ page }) => {
	await installFakeAgent(page, { workers: [{ id: "stacked-auth", title: "auth stack", status: "working" }] });
	await servePRs(page, "stacked-auth", [
		previewPR(321, { state: "merged" }),
		previewPR(319),
		previewPR(320),
		previewPR(317, { state: "closed" }),
	]);
	await page.goto("/#/projects/fake-proj/sessions/stacked-auth");

	const inspector = await openInspector(page);

	// Plural heading reflects the stack size.
	await expect(inspector.getByRole("button", { name: "Pull requests (4)" })).toBeVisible();

	// One card per PR, the open ones first (the merged base sinks).
	const cards = inspector.getByRole("article").getByText(/^PR #\d+$/);
	await expect(cards).toHaveText(["PR #319", "PR #320", "PR #321", "PR #317"]);
});
