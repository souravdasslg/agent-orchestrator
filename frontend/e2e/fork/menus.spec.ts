import { expect, test, type Page } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });
test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");

async function readOpenMenuRows(page: Page): Promise<string[]> {
	const menu = page.getByRole("menu").last();
	await expect(menu).toBeVisible();
	return menu.evaluate((node) =>
		Array.from(node.querySelectorAll('[role="menuitem"], [role="separator"]')).map((row) => {
			if (row.getAttribute("role") === "separator") return "separator";
			const disabled = row.getAttribute("aria-disabled") === "true" || row.hasAttribute("data-disabled");
			const text = (row.textContent ?? "").replace(/\s+/g, " ").trim();
			return `${text}|${disabled ? "disabled" : "enabled"}`;
		}),
	);
}

async function setupMenusFixture(page: Page) {
	await page.addInitScript(() => {
		localStorage.setItem("ao.shell", "1");
		localStorage.setItem("ao.crew", "1");
		localStorage.setItem("ao.crew.autoplay", "0");
		localStorage.setItem("ao.sidebar.expanded-projects", JSON.stringify({ "ao-demo": true }));
	});
	await installFakeAgent(page, {
		projectId: "ao-demo",
		projectName: "ao-demo",
		expandProject: true,
		workers: [
			{
				id: "ao-demo-work",
				title: "Fix login redirect",
				status: "working",
				activity: "active",
				branch: "fix/login-redirect",
			},
			{
				id: "ao-demo-ask",
				title: "Cache user avatars",
				status: "needs_input",
				activity: "waiting_input",
				branch: "fix/avatar-cache",
			},
		],
	});
	await page.route("**/api/v1/sessions/*/kill", (route) =>
		route.fulfill({ json: { ok: true, artifactsDeleted: false } }),
	);
	await page.route("**/api/v1/sessions/*/restore", (route) =>
		route.fulfill({ json: { ok: true, restoreMode: "resumed" } }),
	);
}

test("project right-click and more menus match and run letter shortcuts", async ({ page }) => {
	await setupMenusFixture(page);
	await page.goto("/#/");

	const projectRow = page.locator('[data-project-row="ao-demo"]');
	await expect(projectRow).toBeVisible({ timeout: 15_000 });

	await projectRow.locator("button").first().hover();
	await projectRow.getByRole("button", { name: "Project actions for ao-demo" }).click();
	const dropdownRows = await readOpenMenuRows(page);
	await page.keyboard.press("Escape");
	await expect(page.getByRole("menu")).toHaveCount(0);

	await projectRow.locator("button").first().click({ button: "right" });
	const contextRows = await readOpenMenuRows(page);

	expect(contextRows).toEqual(dropdownRows);
	expect(contextRows).toEqual([
		"New sessionN|enabled",
		"Open lead chatO|enabled",
		"BoardB|enabled",
		"MapM|enabled",
		"StudioS|enabled",
		"CrewR|enabled",
		"Archive|enabled",
		"separator",
		"Copy path|enabled",
		"Pin to top|enabled",
		"Project settings,|enabled",
		"separator",
		"Remove project|enabled",
	]);

	await page.keyboard.press("b");
	await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
});

test("session menu is identical across sidebar right-click, sidebar actions, and board card, and archive asks first", async ({ page }) => {
	await setupMenusFixture(page);
	await page.goto("/#/projects/ao-demo");

	const sessionRow = page.locator('[data-session-row="ao-demo-work"]');
	await expect(sessionRow).toBeVisible({ timeout: 15_000 });

	await sessionRow.locator("button").first().click({ button: "right" });
	const sidebarContextRows = await readOpenMenuRows(page);
	await page.keyboard.press("Escape");
	await expect(page.getByRole("menu")).toHaveCount(0);

	await sessionRow.hover();
	await page.locator('[data-session-menu-trigger="ao-demo-work"]').click();
	const sidebarDropdownRows = await readOpenMenuRows(page);
	await page.keyboard.press("Escape");
	await expect(page.getByRole("menu")).toHaveCount(0);

	const boardCard = page.getByTestId("board-session-card").filter({ hasText: "Fix login redirect" }).first();
	await expect(boardCard).toBeVisible();
	await boardCard.click({ button: "right" });
	const boardCardRows = await readOpenMenuRows(page);
	await page.keyboard.press("Escape");
	await expect(page.getByRole("menu")).toHaveCount(0);

	expect(sidebarDropdownRows).toEqual(sidebarContextRows);
	expect(boardCardRows).toEqual(sidebarContextRows);
	expect(sidebarContextRows.map((row) => row.split("|")[0])).toEqual([
		"Open↵",
		"Rename",
		"Pin",
		"Fork",
		"Open in",
		"Open pull request",
		"separator",
		"Copy branch name",
		"Copy link",
		expect.stringMatching(/^Copy path/),
		"separator",
		expect.stringMatching(/^Archive/),
	]);

	// Archive from the sidebar menu asks confirmation before archiving.
	await sessionRow.locator("button").first().click({ button: "right" });
	await page.getByRole("menuitem", { name: /^Archive/ }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toBeVisible();
	await expect(sessionRow).toBeVisible();

	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect(dialog).toBeHidden();
	await expect(sessionRow).toBeVisible();

	await sessionRow.locator("button").first().click({ button: "right" });
	await page.getByRole("menuitem", { name: /^Archive/ }).click();
	await expect(dialog).toBeVisible();
	await dialog.getByRole("button", { name: /Confirm/i }).click();
	await expect(page.locator('[data-session-row="ao-demo-work"]')).toHaveCount(0);
});

test("crew session right-click and more menus match and use Crew tab wording", async ({ page }) => {
	await setupMenusFixture(page);
	await page.goto("/#/");

	const crewRow = page.locator('[data-crew-job-row="job-1"]');
	await expect(crewRow).toBeVisible({ timeout: 15_000 });

	await crewRow.locator('[data-crew-job-open="job-1"]').click({ button: "right" });
	const contextRows = await readOpenMenuRows(page);
	await page.keyboard.press("Escape");
	await expect(page.getByRole("menu")).toHaveCount(0);

	await crewRow.hover();
	await page.locator('[data-crew-job-menu-trigger="job-1"]').click();
	const dropdownRows = await readOpenMenuRows(page);
	await page.keyboard.press("Escape");

	expect(dropdownRows).toEqual(contextRows);
	expect(contextRows).toEqual([
		"Open crew session↵|enabled",
		"Crew tab|enabled",
		"Rename|enabled",
	]);
});
