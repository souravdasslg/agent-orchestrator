// Fork twin of e2e/titlebar-brand.spec.ts for the redesigned Sharp-list shell (VITE_AO_SHELL=1).
// Verifies the Builder HQ tile monogram + wordmark renders in the sidebar/titlebar and returns Home on click.

import { expect, test } from "@playwright/test";
import { installFakeAgent } from "./support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });

test("Builder HQ tile monogram and wordmark renders in the shell header and navigates Home", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("ao.shell", "1"));
	await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });

	await page.goto("/#/projects/ao-demo");
	const brand = page.locator('button[aria-label="Go to home"]:visible').first();
	await expect(brand).toBeVisible();
	await expect(brand).toContainText("Builder HQ");
	await expect(brand.locator("svg").first()).toBeVisible();

	await brand.click();
	await expect(page).toHaveURL(/#\/$/);
	await expect(page.getByTestId("shell-home")).toBeVisible();
});
