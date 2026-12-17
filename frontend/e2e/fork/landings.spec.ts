import { expect, test } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });

test.describe("fork shell route landings", () => {
	test("lands on Needs you, Archive, Search, and Project settings routes when shell is enabled", async ({ page }) => {
		await page.addInitScript(() => localStorage.setItem("ao.shell", "1"));
		await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });

		await page.goto("/#/needs-you");
		await expect(page).toHaveURL(/#\/needs-you$/);
		await expect(page.getByTestId("shell-needs-you")).toBeVisible();
		await expect(page.getByRole("heading", { name: "Needs you" })).toBeVisible();

		await page.goto("/#/archive");
		await expect(page).toHaveURL(/#\/archive$/);
		await expect(page.getByTestId("shell-archive")).toBeVisible();
		await expect(page.getByText("Filtered to All projects")).toBeVisible();

		await page.goto("/#/archive?project=ao-demo");
		await expect(page).toHaveURL(/#\/archive\?project=ao-demo$/);
		await expect(page.getByTestId("shell-archive")).toHaveAttribute("data-archive-project", "ao-demo");
		await expect(page.getByText("Filtered to ao-demo")).toBeVisible();

		await page.goto("/#/sessions");
		await expect(page).toHaveURL(/#\/archive\?project=__standalone__$/);
		await expect(page.getByTestId("shell-archive")).toHaveAttribute("data-archive-project", "__standalone__");
		await expect(page.getByText("Filtered to Quick sessions")).toBeVisible();

		await page.goto("/#/search?q=login");
		await expect(page).toHaveURL(/#\/search\?q=login$/);
		await expect(page.getByTestId("shell-search")).toHaveAttribute("data-search-query", "login");
		await expect(page.getByText("Results for login")).toBeVisible();

		await page.goto("/#/projects/ao-demo/settings");
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/settings$/);
		await expect(page.getByTestId("shell-project-settings")).toBeVisible();
		await expect(page.getByRole("heading", { name: "ao-demo" })).toBeVisible();
	});

	test("exposes fork navigation and project tab shortcuts in the shortcut sheet", async ({ page }) => {
		await page.addInitScript(() => localStorage.setItem("ao.shell", "1"));
		await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });

		await page.goto("/#/needs-you");
		await expect(page.getByTestId("shell-needs-you")).toBeVisible();

		const mod = process.platform === "darwin" ? "Meta" : "Control";
		await page.keyboard.press(`${mod}+/`);
		const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
		await expect(dialog).toBeVisible();
		for (const label of ["Home", "Needs you", "Plans", "Board", "Map", "Studio", "Crew", "Project settings"]) {
			await expect(dialog.getByText(label, { exact: true })).toBeVisible();
		}
	});

	test("navigates from sidebar and strip entries to their exact destinations", async ({ page }) => {
		await installFakeAgent(page, {
			projectId: "ao-demo",
			projectName: "ao-demo",
			expandProject: true,
			workers: [
				{ id: "ao-demo-work", title: "Fix login redirect", status: "working", activity: "active" },
				{ id: "ao-demo-ask", title: "Confirm retry limit", status: "needs_input", activity: "waiting_input" },
			],
		});
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew.autoplay", "0");
			localStorage.setItem("ao.sidebar.expanded-projects", JSON.stringify({ "ao-demo": true }));
		});
		await page.route("**/api/v1/projects/ao-demo", (route) =>
			route.fulfill({
				json: {
					status: "ok",
					project: { id: "ao-demo", name: "ao-demo", path: "/repos/ao-demo", kind: "single_repo", defaultBranch: "main", config: {} },
				},
			}),
		);

		await page.goto("/#/");
		await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });

		// Needs you row -> Needs you page, and row lights.
		await page.getByTestId("shell-menu-needs").click();
		await expect(page).toHaveURL(/#\/needs-you$/);
		await expect(page.getByTestId("shell-menu-needs")).toHaveAttribute("data-active", "true");

		// Pull requests row -> Pull requests page, and row lights.
		await page.getByTestId("shell-menu-prs").click();
		await expect(page).toHaveURL(/#\/pull-requests$/);
		await expect(page.getByTestId("shell-menu-prs")).toHaveAttribute("data-active", "true");

		// Search results page lights the Search row.
		await page.goto("/#/search?q=login");
		await expect(page.getByTestId("shell-menu-search")).toHaveAttribute("data-active", "true");

		// Project row -> Board tab by default.
		await page.locator('[data-project-open="ao-demo"]').click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
		await expect(page.locator('[data-project-open="ao-demo"]')).toHaveAttribute("data-active", "true");

		// Session row -> Session page (session row lights, project row does not).
		await page.locator('[data-session-row="ao-demo-work"] button').first().click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-work$/);
		await expect(page.locator('[data-session-row="ao-demo-work"] button').first()).toHaveAttribute("data-active", "true");
		await expect(page.locator('[data-project-open="ao-demo"]')).not.toHaveAttribute("data-active", "true");

		// Crew session row -> Crew session room.
		await page.locator('[data-crew-job-open="job-1"]').click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\?job=job-1$/);
		await expect(page.getByTestId("crew-room")).toBeVisible();

		// Crew member row -> Crew session page with that member selected.
		await page.locator('[data-crew-member-row="job-1:captain"] button').click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\?job=job-1&member=captain$/);
		await expect(page.getByTestId("crew-room")).toHaveAttribute("data-selected-member", "captain");
		await expect(page.locator('[data-crew-member-row="job-1:captain"]')).toHaveAttribute("data-active", "true");

		// Quick sessions Archive -> Archive filtered to Quick sessions.
		await page.getByTestId("shell-quick-archive").click();
		await expect(page).toHaveURL(/#\/archive\?project=__standalone__$/);
		await expect(page.getByText("Filtered to Quick sessions")).toBeVisible();

		// Project menu Archive -> Archive filtered to ao-demo.
		await page.locator('[data-project-row="ao-demo"] [data-project-open="ao-demo"]').click({ button: "right" });
		await page.getByRole("menuitem", { name: /^Archive/ }).click();
		await expect(page).toHaveURL(/#\/archive\?project=ao-demo$/);
		await expect(page.getByText("Filtered to ao-demo")).toBeVisible();

		// Strip Needs you count -> Needs you page.
		await page.getByTestId("shell-strip-needs-you").click();
		await expect(page).toHaveURL(/#\/needs-you$/);
	});

	test("keeps upstream redirects and project settings modal shim when shell is off", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");
		await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });

		for (const path of ["/#/needs-you", "/#/archive", "/#/search?q=login"]) {
			await page.goto(path);
			await expect(page).toHaveURL(/#\/$/);
		}

		await page.goto("/#/projects/ao-demo/settings");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
		await expect(page.getByTestId("shell-project-settings")).toHaveCount(0);
	});
});
