// Fork addition (Crew): one crew job end to end on the preview's fake crew
// engine, from the start screen to the board and the Crew settings.
import { expect, test, type Page } from "@playwright/test";
import { installFakeAgent } from "./support/fake-bridge";

const projectId = "notes-app";
const shellOn = process.env.VITE_AO_SHELL === "1";
const request = "Compact density for the notes list. Design: https://www.figma.com/design/EXAMPLE/notes?node-id=1-2";
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";

type FakeEngine = { step(count?: number): void; listJobs(projectId: string): Promise<unknown[]> };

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
	await page.evaluate(() => (window as unknown as { __aoCrewFake?: FakeEngine }).__aoCrewFake?.step(1));
}

/** The start screen says who gets the request: the Crew chip, or the shell's Who works switch. */
async function expectSentToCrew(page: Page): Promise<void> {
	if (shellOn) await expect(page.getByTestId("crew-who-works")).toHaveAttribute("data-crew-send-to", "crew");
	else await expect(page.getByTestId("crew-start-chip")).toHaveText("Crew");
}

async function editing(page: Page): Promise<string | null> {
	return page.locator("[data-crew-editing]").first().getAttribute("data-crew-seat", { timeout: 1_000 }).catch(() => null);
}

test("a crew job runs from the start screen to the board @T0", async ({ page }) => {
	await setup(page);
	await page.goto(`/#/new?project=${projectId}`);

	// Start screen: the Crew chip is on and the Figma link lights Designer in the crew strip.
	const composer = page.locator('[aria-label="Message the agent"]');
	await composer.fill(request);
	await expectSentToCrew(page);
	await expect(page.locator('[data-crew-strip-member="designer"]')).toHaveAttribute("data-crew-strip-state", "on");
	await composer.press("Enter");

	// The room opens on the new job, and the Captain's plan waits for a yes.
	await expect(page).toHaveURL(/#\/projects\/notes-app\/crew\?job=/);
	const room = page.getByTestId("crew-room");
	await expect(room).toBeVisible();
	const jobTitle = shellOn ? page.getByTestId("shell-session-header").getByRole("heading") : page.getByRole("tab");
	await expect(jobTitle.filter({ hasText: "Compact density for the notes list" })).toBeVisible();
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

	// Board search finds the crew card, and says so when nothing matches.
	const search = page.getByRole("searchbox", { name: shellOn ? "Filter board" : "Search through board" });
	await search.fill("compact density");
	await expect(card).toBeVisible();
	await search.fill("no card is called this");
	await expect(page.getByTestId("board-search-empty")).toBeVisible();
	await search.fill("");
	await card.getByTestId("board-session-card").click();
	await expect(page.locator(`[data-testid="crew-room"][data-crew-job="${jobId}"]`)).toBeVisible();

	// A reload stays in the room (the fake engine starts over, on its sample job).
	await page.reload();
	await expect(page.getByTestId("crew-room")).toBeVisible();
	await expect(page).toHaveURL(/#\/projects\/notes-app\/crew/);

	// Project settings › Crew shows the summary and opens the Crew page with the six default members.
	// In the shell that page is a tab of the project.
	if (shellOn) {
		await page.evaluate((id) => {
			location.hash = `#/projects/${id}`;
		}, projectId);
		await page.getByTestId("project-tab-crew").click();
	} else {
		await page.locator('[data-telemetry-id="sidebar.project_menu"]').first().click();
		await page.getByRole("menuitem", { name: "Project settings" }).click();
		await page.getByRole("dialog").getByRole("button", { name: "Crew" }).click();
		await expect(page.getByTestId("crew-settings")).toContainText("6 members");
		await page.getByRole("button", { name: "Open crew page" }).click();
	}
	await expect(page).toHaveURL(/#\/projects\/notes-app\/crew\/manage/);
	await expect(page.locator("[data-crew-member]")).toHaveCount(6);
	await expect(page.locator('[data-crew-member="captain"]')).toContainText(shellOn ? "Every session" : "Called for Every job");
});

test("the start screen holds files the crew can't take, and only a crew's project has a room @T0", async ({ page }) => {
	await setup(page);
	await page.goto(`/#/new?project=${projectId}`);
	const composer = page.locator('[aria-label="Message the agent"]');
	await composer.fill(request);
	await expectSentToCrew(page);
	await page.locator('input[type="file"]').setInputFiles({ name: "sketch.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
	await expect(page.getByLabel("Remove sketch.png")).toBeVisible();
	await composer.press("Enter");
	await expect(page.getByText("Files can't go to the crew yet")).toBeVisible();
	await expect(page).toHaveURL(/#\/new/);
	// Only the sample job the fake engine seeds: the send started none.
	const jobs = await page.evaluate(async (id) => (await (window as unknown as { __aoCrewFake?: FakeEngine }).__aoCrewFake?.listJobs(id))?.length, projectId);
	expect(jobs).toBe(1);

	// A project that can't have a crew has no room; its /crew returns to the board, or says so in the shell.
	await page.goto("/#/projects/no-such-project/crew");
	if (shellOn) await expect(page.getByTestId("crew-room-unavailable")).toBeVisible();
	else await expect(page).not.toHaveURL(/crew/);
	await expect(page.getByTestId("crew-room")).toHaveCount(0);
});
