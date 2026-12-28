// Fork twin of e2e/window-transparency-overlap.spec.ts for the redesigned Sharp-list shell (VITE_AO_SHELL=1).
// Verifies project row sessions list, Show more overflow, and Archive modal opening cleanly in dark & light themes.

import { expect, test } from "@playwright/test";
import { installFakeAgent } from "./support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });
test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");

for (const theme of ["dark", "light"] as const) {
	test(`sharp-list sidebar opens project sessions and archive cleanly in ${theme} theme`, async ({ page }) => {
		await page.addInitScript((t) => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao-theme", t);
		}, theme);
		const workers = Array.from({ length: 8 }, (_, i) => ({
			id: `w-${i + 1}`,
			title: `Worker session ${i + 1}`,
			mode: "chat" as const,
			activity: "idle" as const,
		}));
		await installFakeAgent(page, {
			projectId: "fake-proj",
			projectName: "fake-proj",
			expandProject: true,
			workers,
		});

		await page.goto("/#/");
		const projRow = page.locator('[data-project-row="fake-proj"]');
		await expect(projRow).toBeVisible();
		// Cap is 5 sessions; overflow button reveals the rest.
		const moreBtn = projRow.getByRole("button", { name: /\+3 more|more/i });
		await expect(moreBtn).toBeVisible();
		await moreBtn.click();
		await expect(page.getByRole("button", { name: "Open Worker session 8", exact: true })).toBeVisible();

		// Open the project's archive page from the project menu.
		await projRow.getByRole("button", { name: "Project actions for fake-proj" }).click();
		await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
		await expect(page).toHaveURL(/#\/archive\?project=fake-proj/);
		await expect(page.getByTestId("shell-archive")).toHaveAttribute("data-archive-project", "fake-proj");
	});
}
