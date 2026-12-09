// Fork twin of e2e/titlebar-alignment.spec.ts for the redesigned Sharp-list shell (VITE_AO_SHELL=1).
// Verifies session navigation stays level when toggling the sharp-list sidebar (project row toggles directly).

import { expect, test } from "@playwright/test";
import { installFakeAgent } from "./support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });

test("session navigation topbar stays level when sharp-list sidebar toggles", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("ao.shell", "1"));
	await installFakeAgent(page, {
		projectId: "fake-proj",
		projectName: "fake-proj",
		expandProject: true,
		workers: [{ id: "w1", title: "Chrome worker", mode: "chat", activity: "idle" }],
	});

	await page.goto("/#/");
	await page.getByRole("button", { name: "Open Chrome worker", exact: true }).click();
	const topbar = page.locator('[data-testid="session-topbar-host"]');
	await expect(topbar).toBeVisible();
	const before = await topbar.boundingBox();
	expect(before).not.toBeNull();

	// Collapse sidebar via Ctrl/Meta+B and verify topbar vertical alignment stays level.
	await page.keyboard.press(process.platform === "darwin" ? "Meta+b" : "Control+b");
	await expect(page.getByTestId("shell-sidebar-rail")).toBeVisible();
	const after = await topbar.boundingBox();
	expect(after).not.toBeNull();
	expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThanOrEqual(2);
});
