// Fork twin of e2e/onboarding-intro-chat.spec.ts for the redesigned Sharp-list shell (VITE_AO_SHELL=1).
// Verifies Home renders cleanly on reload with no projects (first-run HomeStart) and exposes project creation.

import { expect, test } from "@playwright/test";
import { installFakeAgent } from "./support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });
test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");

test("sharp-list Home renders first-run start page on reload with no projects and keeps New project ready", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("ao.shell", "1"));
	await installFakeAgent(page, { projectId: "empty", projectName: "empty", workers: [] });
	await page.addInitScript(() => {
		const fake = (window as unknown as { __aoFakeAgent?: { snapshot: () => unknown[] } }).__aoFakeAgent;
		if (fake) fake.snapshot = () => [];
	});

	await page.goto("/#/");
	await expect(page.getByTestId("shell-home-first-run")).toBeVisible();
	await expect(page.getByTestId("shell-home-first-run").locator("svg").first()).toBeVisible();

	await page.reload();
	await expect(page.getByTestId("shell-home-first-run")).toBeVisible();
	await expect(page.getByRole("button", { name: "New project", exact: true }).first()).toBeVisible();
});
