// Fork twin of e2e/smoke-t0.spec.ts for the redesigned Sharp-list shell (VITE_AO_SHELL=1).
// Checks packaged launch/paint, first-run Home, and Home -> Board -> Session -> Home navigation.

import { expect, test } from "@playwright/test";
import { installFakeAgent } from "./support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });
test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");

test("sharp-list shell launches, paints first-run Home, and navigates home -> board -> session -> home", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("ao.shell", "1"));
	await installFakeAgent(page, {
		projectId: "ao-demo",
		projectName: "ao-demo",
		expandProject: true,
		workers: [{ id: "worker-1", title: "Fix dark theme", mode: "chat", activity: "idle" }],
	});
	await page.route("**/api/v1/projects/ao-demo", (route) =>
		route.fulfill({ json: { project: { id: "ao-demo", name: "ao-demo", path: "/tmp/ao-demo", kind: "single_repo", defaultBranch: "main", config: {} } } }),
	);

	await page.goto("/#/");
	await expect(page.getByTestId("shell-home")).toBeVisible();
	await expect(page.getByTestId("daemon-status")).toHaveAttribute("data-state", "ready");

	// Navigate Home -> Board -> Session -> Home.
	await page.locator('[data-project-row="ao-demo"] [data-sidebar="menu-button"]').click();
	await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

	await page.getByRole("button", { name: "Open Fix dark theme", exact: true }).click();
	await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/worker-1$/);

	await page.getByTestId("shell-menu-home").click();
	await expect(page).toHaveURL(/#\/$/);
	await expect(page.getByTestId("shell-home")).toBeVisible();
});
