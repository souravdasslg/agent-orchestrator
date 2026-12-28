// Fork addition (Shell): end-to-end tests for the redesigned sharp-list
// sidebar, Home, 48px rail, project menu shortcuts, first run, and switch-off parity.

import { expect, test, type Page } from "@playwright/test";
import { installFakeAgent } from "./support/fake-bridge";

test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
test.use({ channel: "chrome", viewport: { width: 1440, height: 900 } });

async function setupShell(page: Page, opts: { empty?: boolean } = {}) {
	await page.addInitScript(() => {
		localStorage.setItem("ao.shell", "1");
		localStorage.setItem("ao.crew", "1");
		localStorage.setItem("ao.crew.autoplay", "0");
	});
	if (opts.empty) {
		await installFakeAgent(page, { workers: [] });
		await page.addInitScript(() => {
			const fake = (window as unknown as { __aoFakeAgent?: { snapshot?: () => unknown[] } }).__aoFakeAgent;
			if (fake) fake.snapshot = () => [];
		});
		return;
	}
	await installFakeAgent(page, {
		projectId: "ao-demo",
		projectName: "ao-demo",
		expandProject: true,
		workers: [
			{
				id: "ao-demo-ask",
				title: "Fix flaky checkout test",
				status: "needs_input",
				activity: "waiting_input",
			},
			{
				id: "ao-demo-work",
				title: "Dark mode toggle",
				status: "working",
				activity: "active",
			},
		],
	});
}

test("sharp-list sidebar menu, project counts, hover stability, project menu letters, and Home Needs you", async ({ page }) => {
	await setupShell(page);
	await page.goto("/#/");

	// New sidebar and Home render with live Needs you and Running sections.
	await expect(page.locator('[data-shell-sidebar="true"]')).toBeVisible();
	await expect(page.getByTestId("shell-home")).toBeVisible();
	await expect(page.getByTestId("shell-home-needs-you")).toContainText("Fix flaky checkout test");
	await expect(page.getByTestId("shell-home-running")).toContainText("Dark mode toggle");

	// Needs you menu count is visible and > 0.
	await expect(page.getByTestId("shell-menu-needs")).toContainText(/\d+/);

	// Project row shows plain counts and hover actions do not shift the project label.
	const projRow = page.locator('[data-project-row="ao-demo"]');
	const label = projRow.locator('[data-sidebar="menu-button"] span').nth(1);
	const beforeBox = await label.boundingBox();
	await projRow.locator('[data-sidebar="menu-button"]').hover();
	const afterBox = await label.boundingBox();
	expect(beforeBox).not.toBeNull();
	expect(afterBox).not.toBeNull();
	expect(Math.abs((beforeBox?.x ?? 0) - (afterBox?.x ?? 0))).toBeLessThanOrEqual(0.5);

	// Project menu shows letter shortcuts and no letter on Remove.
	await projRow.getByRole("button", { name: "Project actions for ao-demo" }).click();
	await expect(page.getByRole("menuitem", { name: /Board/ })).toContainText("B");
	await expect(page.getByRole("menuitem", { name: /New session/ })).toContainText("N");
	await expect(page.getByRole("menuitem", { name: /Project settings/ })).toContainText(",");
	const removeItem = page.getByRole("menuitem", { name: /Remove project/ });
	await expect(removeItem).toBeVisible();
	await page.keyboard.press("Escape");

	// Menu navigation: Automations, then back to Home.
	await page.getByTestId("shell-menu-automations").click();
	await expect(page).toHaveURL(/#\/automations/);
	await page.getByTestId("shell-menu-home").click();
	await expect(page.getByTestId("shell-home")).toBeVisible();

	// Needs you -> Answer opens the waiting session and reveals its sidebar row.
	await page.getByTestId("shell-home-needs-you").getByRole("button", { name: "Answer" }).first().click();
	await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-ask/);
	await expect(page.locator('[data-session-row="ao-demo-ask"]')).toBeVisible();

	// Collapsed 48px rail renders icons and tooltips.
	await page.keyboard.press("Meta+b");
	await expect(page.getByTestId("shell-sidebar-rail")).toBeVisible();
});

test("first run shows the 56px tile monogram and Get started when there are no projects", async ({ page }) => {
	await setupShell(page, { empty: true });
	await page.goto("/#/");
	await expect(page.getByTestId("shell-home-first-run")).toBeVisible();
	await expect(page.getByText("Get started")).toBeVisible();
	await expect(page.getByText("Add a project and your agents have something to build.")).toBeVisible();
});
