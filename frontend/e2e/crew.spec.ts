// Fork addition (Crew): one crew job end to end on the preview's fake crew
// engine, from the start screen to the board and the Crew settings.
import { expect, test, type Page } from "@playwright/test";
import { installFakeAgent } from "./support/fake-bridge";

const projectId = "notes-app";
const request = "Compact density for the notes list. Design: https://www.figma.com/design/EXAMPLE/notes?node-id=1-2";

test.use({ channel: "chrome", viewport: { width: 1440, height: 900 } });

async function setup(page: Page) {
	// Crews on, and the fake engine's clock stopped so the spec plays each beat.
	await page.addInitScript(() => {
		localStorage.setItem("ao.crew", "1");
		localStorage.setItem("ao.crew.autoplay", "0");
	});
	await installFakeAgent(page, { projectId, projectName: projectId, expandProject: true, workers: [] });
	await page.route(`**/api/v1/projects/${projectId}`, (route) => route.fulfill({
		json: { project: { id: projectId, name: projectId, path: "/Users/me/code/notes-app", kind: "single_repo", folderMissing: false, defaultBranch: "main", config: {} } },
	}));
}

/** Plays one beat of every open job. */
async function step(page: Page): Promise<void> {
	await page.evaluate(() => (window as unknown as { __aoCrewFake?: { step(count?: number): void } }).__aoCrewFake?.step(1));
}

async function editing(page: Page): Promise<string | null> {
	return page.locator("[data-crew-editing]").first().getAttribute("data-crew-seat", { timeout: 1_000 }).catch(() => null);
}

test("a crew job runs from the start screen to the board @T0", async ({ page }) => {
	await setup(page);
	await page.goto(`/#/new?project=${projectId}`);

	// Start screen: the Crew chip is on and the Figma link calls in the Designer.
	const composer = page.locator('[aria-label="Message the agent"]');
	await composer.fill(request);
	await expect(page.getByTestId("crew-start-chip")).toHaveText("Crew");
	await expect(page.getByTestId("crew-start-joining")).toHaveText(/Designer, for the Figma link/);
	await composer.press("Enter");

	// The room opens on the new job, and the Captain's plan waits for a yes.
	await expect(page).toHaveURL(/#\/projects\/notes-app\/crew\?job=/);
	const room = page.getByTestId("crew-room");
	await expect(room).toBeVisible();
	await expect(page.getByRole("tab").filter({ hasText: "Compact density for the notes list" })).toBeVisible();
	await expect.poll(async () => {
		await step(page);
		return page.getByTestId("crew-plan-dock").isVisible();
	}, { timeout: 15_000 }).toBe(true);
	await expect(page.locator("[data-crew-editing]")).toHaveCount(0);

	// Only the user's click approves; the first writer takes the pen.
	await page.getByRole("button", { name: "Approve plan" }).click();
	await expect(page.getByTestId("crew-plan-dock")).toBeHidden();
	await expect(page.locator('[data-crew-seat="designer"][data-crew-editing]')).toBeVisible();

	// A handoff passes the pen on.
	await expect.poll(async () => {
		await step(page);
		return editing(page);
	}, { timeout: 15_000 }).not.toBe("designer");

	// The user talks to one member by name, and that member answers.
	await composer.fill("@Builder keep the rows at 32px");
	await composer.press("Enter");
	await expect(room.getByText("@Builder keep the rows at 32px")).toBeVisible();
	await expect.poll(async () => {
		await step(page);
		return room.getByText("Got it, on it.").count();
	}, { timeout: 15_000 }).toBeGreaterThan(0);

	// The board shows the job as a card; the card opens its room.
	const jobId = new URL(page.url().replace("/#/", "/")).searchParams.get("job");
	await page.evaluate((id) => {
		location.hash = `#/projects/${id}`;
	}, projectId);
	const card = page.locator(`[data-crew-board-card="${jobId}"]`);
	await expect(card).toBeVisible();
	await expect(card).toContainText("Compact density for the notes list");
	await expect(card.getByTestId("session-status")).toHaveText(/editing|Working/);
	await card.getByTestId("board-session-card").click();
	await expect(page.locator(`[data-testid="crew-room"][data-crew-job="${jobId}"]`)).toBeVisible();

	// The project's settings list the five members.
	await page.locator('[data-telemetry-id="sidebar.project_menu"]').first().click();
	await page.getByRole("menuitem", { name: "Project settings" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Crew" }).click();
	await expect(page.locator("[data-crew-member]")).toHaveCount(5);
	await expect(page.locator('[data-crew-member="captain"]')).toContainText("Called for Every job");
});
