import { expect, test } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });
test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");

test("titlebar and document title display Builder HQ with the fork shell enabled", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("ao.shell", "1"));
	await installFakeAgent(page, { projectId: "demo-repo", projectName: "demo-repo", workers: [] });

	await page.goto("/#/projects/demo-repo");
	await expect(page).toHaveTitle("Builder HQ");
	const brand = page.locator('button[aria-label="Go to home"]:visible').first();
	await expect(brand).toBeVisible();
	await expect(brand).toContainText("Builder HQ");

	await brand.click();
	await expect(page).toHaveURL(/#\/$/);
	await expect(page.getByTestId("shell-home")).toBeVisible();
});
