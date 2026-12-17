import { expect, type Page } from "@playwright/test";

export async function openDetailsPanel(page: Page) {
	const toggle = page.getByTestId("session-header-details-toggle");
	await expect(toggle).toBeVisible({ timeout: 15_000 });
	if ((await toggle.getAttribute("aria-pressed")) !== "true") {
		await toggle.click();
	}
	const inspector = page.locator("#inspector");
	await expect(inspector).toBeVisible({ timeout: 15_000 });
	return inspector;
}
