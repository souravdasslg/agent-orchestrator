// Fork twin of e2e/smoke-projects.spec.ts for the redesigned Sharp-list shell (VITE_AO_SHELL=1).
// Clicking a project row in the sharp-list sidebar opens its Board (not orchestrator) and expands its sessions.

import { expect, test } from "@playwright/test";
import { installFakeAgent } from "./support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });
test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");

test("added project appears in sharp-list sidebar and clicking it opens its board", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("ao.shell", "1"));
	await installFakeAgent(page, {
		projectId: "ao-demo",
		projectName: "ao-demo",
		workers: [{ id: "worker-1", title: "Worker one", mode: "chat", activity: "active" }],
	});
	await page.route("**/api/v1/projects/ao-demo", (route) =>
		route.fulfill({ json: { project: { id: "ao-demo", name: "ao-demo", path: "/tmp/ao-demo", kind: "single_repo", defaultBranch: "main", config: {} } } }),
	);

	await page.goto("/#/");
	const row = page.locator('[data-project-row="ao-demo"] [data-sidebar="menu-button"]');
	await expect(row).toBeVisible();
	await row.click();
	await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	await expect(page.getByRole("button", { name: "Open Worker one", exact: true })).toBeVisible();
});
