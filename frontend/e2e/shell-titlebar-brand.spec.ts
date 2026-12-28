// Fork twin of e2e/titlebar-brand.spec.ts for the redesigned Sharp-list shell (VITE_AO_SHELL=1).
// Verifies the Builder HQ tile monogram + wordmark renders in the sidebar/titlebar and returns Home on click.

import { expect, test } from "@playwright/test";
import { installFakeAgent } from "./support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });
test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");

test("Builder HQ tile monogram and wordmark renders in the shell header and navigates Home", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("ao.shell", "1"));
	await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });

	await page.goto("/#/projects/ao-demo");
	const brand = page.locator('button[aria-label="Go to home"]:visible').first();
	const toggle = page.locator('[data-slot="titlebar-nav"] button[aria-label="Collapse sidebar"]');
	const menuIcon = page.locator('[data-testid="shell-menu-home"] svg').first();
	await expect(brand).toBeVisible();
	await expect(toggle).toBeVisible();
	await expect(menuIcon).toBeVisible();
	await expect(brand).toContainText("Builder HQ");
	await expect(brand.locator("svg").first()).toBeVisible();

	const brandBox = await brand.boundingBox();
	const toggleBox = await toggle.boundingBox();
	const menuIconBox = await menuIcon.boundingBox();
	expect(brandBox && toggleBox && menuIconBox).toBeTruthy();
	// Logo sits first in the corner aligned with the menu icons, before the toggle.
	expect(Math.abs(brandBox!.x - menuIconBox!.x)).toBeLessThanOrEqual(1);
	expect(brandBox!.x + brandBox!.width).toBeLessThan(toggleBox!.x);

	await brand.click();
	await expect(page).toHaveURL(/#\/$/);
	await expect(page.getByTestId("shell-home")).toBeVisible();
});
