import { expect, test } from "@playwright/test";
import { installFakeAgent } from "./support/fake-bridge";
import { openInspector } from "./support/open-inspector";
import { previewPR, servePRs } from "./support/preview-prs";

const POLICY = "Automatically fix CI failures";

test("CI auto-injection policy appears once the session has a PR", async ({ page }) => {
	await page.goto("/#/projects/ao-demo/sessions/demo-working");
	let inspector = await openInspector(page);
	await expect(inspector.getByRole("button", { name: "Branch" })).toBeVisible();
	await expect(inspector.getByRole("switch", { name: POLICY })).toHaveCount(0);

	await page.goto("/#/projects/ao-demo/sessions/demo-review-stack");
	inspector = await openInspector(page);
	const toggle = inspector.getByRole("switch", { name: POLICY });
	await expect(toggle).toBeVisible();
	await expect(toggle).toBeChecked();

	await toggle.click();
	await expect(toggle).not.toBeChecked();
});

test("a failing PR keeps its checks visible with injection disabled", async ({ page }) => {
	await installFakeAgent(page, { workers: [{ id: "red-ci", title: "Fix flaky smoke test", status: "ci_failed", activity: "idle" }] });
	await servePRs(page, "red-ci", [
		previewPR(324, {
			ci: {
				autoInjectCI: false,
				checks: [],
				state: "failing",
				failingChecks: [
					{ name: "renderer smoke", status: "failed", conclusion: "failure", url: "https://github.com/Untrivial-ai/agent-orchestrator/actions/runs/4486001/job/1" },
				],
			},
		}),
	]);
	await page.goto("/#/projects/fake-proj/sessions/red-ci");

	const inspector = await openInspector(page);
	const toggle = inspector.getByRole("switch", { name: POLICY });
	await toggle.click();
	await expect(toggle).not.toBeChecked();
	const checks = inspector.getByRole("link", { name: "Checks failing" });
	await expect(checks).toBeVisible();
	await expect(checks).toHaveAttribute("href", /\/pull\/324\/checks$/);
});
