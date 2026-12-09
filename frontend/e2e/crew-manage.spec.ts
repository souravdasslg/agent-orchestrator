// Fork addition (Crew): end-to-end test for the per-project Crew management page:
// editing rules, adding a pinned context link, adding & pinning a memory note,
// copying crew config from another project, and verifying the crew room still works.

import { expect, test } from "@playwright/test";

test.use({ channel: "chrome", viewport: { width: 1440, height: 900 } });

test("manage crew rules, pinned context, memory, copy from another project, and open room", async ({ page }) => {
	await page.addInitScript(() => {
		localStorage.setItem("ao.shell", "1");
		localStorage.setItem("ao.crew", "1");
		localStorage.setItem("ao.crew.autoplay", "0");
	});

	// Preview mode ships multiple local projects (e.g. ao-demo, docs-site) backed by __aoCrewFake.
	await page.goto("/#/projects/ao-demo/crew/manage");
	await expect(page.getByTestId("crew-manage-page")).toBeVisible();
	await expect(page.locator("[data-crew-member]")).toHaveCount(6);

	// 1. Edit and save crew rules.
	await page.getByTestId("crew-manage-tab-rules").click();
	const rulesBox = page.getByRole("textbox", { name: "Rules" });
	await rulesBox.fill("Answer in British English. Never edit README.md.");
	await page.getByRole("button", { name: "Save rules" }).click();
	await expect(page.getByText("Saved.")).toBeVisible();

	// 2. Add a pinned context link.
	await page.getByTestId("crew-manage-tab-context").click();
	await page.getByRole("button", { name: "Add link" }).click();
	await page.getByLabel("Title").fill("Design tokens");
	await page.getByLabel("URL").fill("https://figma.com/design/TEST/tokens");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByText("Design tokens")).toBeVisible();

	// 3. Add and pin a memory note.
	await page.getByTestId("crew-manage-tab-memory").click();
	await page.getByRole("button", { name: "Add note" }).click();
	await page.getByPlaceholder("What should the crew remember?").fill("Always run tests with --runInBand");
	await page.getByRole("button", { name: "Save" }).click();
	const newNote = page.locator("[data-crew-memory-note]", { hasText: "Always run tests with --runInBand" });
	await expect(newNote).toBeVisible();
	await newNote.getByRole("button", { name: "Pin" }).click();
	await expect(newNote).toHaveAttribute("data-pinned", "true");

	// 4. Copy rules from another project (uncheck Members so an open sample job doesn't block).
	await page.getByRole("button", { name: /Copy from another project/ }).click();
	const copyModal = page.getByTestId("crew-copy-modal");
	await expect(copyModal).toBeVisible();
	await copyModal.getByLabel("Members").uncheck();
	await copyModal.getByLabel("Rules").check();
	await copyModal.getByRole("button", { name: "Copy crew" }).click();
	await expect(copyModal).toBeHidden();

	// 5. Navigate to the room and verify it still renders normally.
	await page.goto("/#/projects/ao-demo/crew");
	await expect(page.getByTestId("crew-room")).toBeVisible();
});
