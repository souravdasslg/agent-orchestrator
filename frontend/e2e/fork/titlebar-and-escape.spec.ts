import { expect, test } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";
import { setupPlansE2E } from "../support/plans";

test.use({ viewport: { width: 1440, height: 900 } });
test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");

test("titlebar Back and Forward navigate between board and session with the sidebar open", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("ao.shell", "1"));
	await installFakeAgent(page, {
		projectId: "ao-demo",
		projectName: "ao-demo",
		expandProject: true,
		workers: [{ id: "ao-demo-1", title: "Fix login redirect", mode: "chat", activity: "idle" }],
	});

	await page.goto("/#/projects/ao-demo");
	await expect(page.locator('[data-slot="sidebar-container"]')).toBeVisible();

	const backButton = page.locator('[data-slot="titlebar-nav"] button[aria-label="Go back"]');
	const forwardButton = page.locator('[data-slot="titlebar-nav"] button[aria-label="Go forward"]');
	await expect(backButton).toBeVisible();
	await expect(forwardButton).toBeVisible();
	await expect(backButton).toBeDisabled();
	await expect(forwardButton).toBeDisabled();

	await page.getByRole("button", { name: "Open Fix login redirect", exact: true }).click();
	await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-1$/);
	await expect(backButton).toBeVisible();
	await expect(backButton).toBeEnabled();

	await backButton.click();
	await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	await expect(forwardButton).toBeVisible();
	await expect(forwardButton).toBeEnabled();

	await forwardButton.click();
	await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-1$/);
});

test("Escape on Plans returns to the board", async ({ page }) => {
	await setupPlansE2E(page, { projectId: "ao-demo" });

	await page.goto("/#/projects/ao-demo");
	await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

	await page.getByTestId("shell-menu-plans").click();
	await expect(page).toHaveURL(/#\/plans$/);
	await expect(page.getByTestId("plans-page")).toBeVisible();

	await page.keyboard.press("Escape");
	await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	await expect(page.getByTestId("plans-page")).toHaveCount(0);
});

test("Escape on Plans falls back to Home when opened with no router history", async ({ page }) => {
	await setupPlansE2E(page, { projectId: "ao-demo" });

	await page.goto("/#/plans");
	await expect(page.getByTestId("plans-page")).toBeVisible();

	await page.keyboard.press("Escape");
	await expect(page).toHaveURL(/#\/$/);
	await expect(page.getByTestId("shell-home")).toBeVisible();
});

test("Escape inside an open menu on Plans closes only the menu, then returns to the board on the next Escape", async ({
	page,
}) => {
	await setupPlansE2E(page, { projectId: "ao-demo" });

	await page.goto("/#/projects/ao-demo");
	await page.getByTestId("shell-menu-plans").click();
	await expect(page.getByTestId("plans-page")).toBeVisible();

	const projectButton = page.locator('[data-project-row="ao-demo"] button[data-sidebar="menu-button"]').first();
	await expect(projectButton).toBeVisible();
	await projectButton.click({ button: "right" });

	const menu = page.getByRole("menu");
	await expect(menu).toBeVisible();

	await page.keyboard.press("Escape");
	await expect(menu).toHaveCount(0);
	await expect(page).toHaveURL(/#\/plans$/);
	await expect(page.getByTestId("plans-page")).toBeVisible();

	await page.keyboard.press("Escape");
	await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	await expect(page.getByTestId("plans-page")).toHaveCount(0);
});
