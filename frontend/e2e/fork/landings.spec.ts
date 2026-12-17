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
