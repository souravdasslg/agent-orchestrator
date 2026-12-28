import { expect, test } from "@playwright/test";

// Repro for the titlebar history arrows: navigate board → session → back,
// then the forward arrow must be enabled and actually traverse forward.
// It starts on a board because Home locks both arrows.
// The shell keeps its arrows beside the open sidebar: fork/titlebar-and-escape.spec.ts.
test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");

test("titlebar back/forward arrows traverse history", async ({ page }) => {
	await page.goto("/#/projects/ao-demo");
	await expect(page.getByTestId("board")).toBeVisible();

	// Navigate: board → session view (in-app push).
	const sidebar = page.locator('[data-slot="sidebar-container"]');
	await sidebar.getByRole("button", { name: "Toggle ao-demo sessions" }).click();
	await sidebar.getByRole("button", { name: "Open Build screenshot-ready dashboard data" }).click();
	await expect(page).toHaveURL(/sessions\/demo-working/);

	// The brand has the arrows' place while the sidebar is open.
	const back = page.getByRole("button", { name: "Go back" });
	const forward = page.getByRole("button", { name: "Go forward" });
	await expect(back).toHaveCount(0);
	await page.getByRole("button", { name: "Collapse sidebar" }).click();

	await expect(forward).toBeDisabled();
	await expect(back).toBeEnabled();

	await back.click();
	await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

	await expect(forward).toBeEnabled();
	await forward.click();
	await expect(page).toHaveURL(/sessions\/demo-working/);
});
