import { expect, test, type Page } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });
test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");

type FakeCrewEngine = { step(count?: number): void };

const PROJECT_ID = "ao-demo";
const PROJECT_NAME = "ao-demo";
const FIGMA_REQUEST =
	"Dark mode for the editor. Design: https://www.figma.com/design/EXAMPLE/editor?node-id=4-21";

async function setupShellCrewFixture(page: Page) {
	await installFakeAgent(page, {
		projectId: PROJECT_ID,
		projectName: PROJECT_NAME,
		expandProject: true,
		workers: [],
	});
	await page.addInitScript(() => {
		localStorage.setItem("ao.shell", "1");
		localStorage.setItem("ao.crew", "1");
		localStorage.setItem("ao.crew.autoplay", "0");
		localStorage.setItem("ao.sidebar.expanded-projects", JSON.stringify({ "ao-demo": true }));
	});
	await page.route(`**/api/v1/projects/${PROJECT_ID}`, (route) =>
		route.fulfill({
			json: {
				status: "ok",
				project: {
					id: PROJECT_ID,
					name: PROJECT_NAME,
					path: "/repos/ao-demo",
					kind: "single_repo",
					folderMissing: false,
					defaultBranch: "main",
					config: {},
				},
			},
		}),
	);
}

async function stepCrew(page: Page) {
	await page.evaluate(() => (window as unknown as { __aoCrewFake?: FakeCrewEngine }).__aoCrewFake?.step(1));
}

test.describe("new session and crew session under shell", () => {
	test("supports Who works switch, face strip, Esc back to board, crew send, and Quick sessions", async ({ page }) => {
		await setupShellCrewFixture(page);

		// Open project board, then open New session from the project header.
		await page.goto(`/#/projects/${PROJECT_ID}`);
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });
		await page.getByTestId("project-header-new-session").click();
		await expect(page).toHaveURL(/#\/new\?project=ao-demo/);

		// Breadcrumb, readout, visible Who works switch, and Crew strip.
		await expect(page.getByTestId("new-session-header")).toBeVisible();
		await expect(page.getByTestId("session-crumb-parent")).toHaveText(PROJECT_NAME);
		await expect(page.getByTestId("new-session-header").getByRole("heading")).toHaveText("New session");
		await expect(page.getByTestId("crew-start-chip")).toHaveCount(0);
		await expect(page.getByTestId("crew-who-works")).toHaveAttribute("data-crew-send-to", "crew");
		await expect(page.getByTestId("crew-who-works")).toHaveAttribute("data-crew-available", "true");
		await expect(page.getByTestId("crew-start-readout")).toHaveText(
			"captain plans first · nothing is built before your yes",
		);

		// Captain and PM stay always lit; tapping QA toggles @QA in the composer; Figma URL lights Designer.
		const captainTile = page.locator('[data-crew-strip-member="captain"]');
		const pmTile = page.locator('[data-crew-strip-member="pm"]');
		const qaTile = page.locator('[data-crew-strip-member="qa"]');
		const designerTile = page.locator('[data-crew-strip-member="designer"]');
		await expect(captainTile).toHaveAttribute("data-crew-strip-state", "lead");
		await expect(captainTile).toHaveAttribute("aria-disabled", "true");
		await expect(pmTile).toHaveAttribute("data-crew-strip-state", "lead");
		await expect(pmTile).toHaveAttribute("aria-disabled", "true");
		await captainTile.click({ force: true });
		await expect(captainTile).toHaveAttribute("data-crew-strip-state", "lead");

		await qaTile.click();
		await expect(qaTile).toHaveAttribute("data-crew-strip-state", "on");
		await qaTile.click();
		await expect(qaTile).toHaveAttribute("data-crew-strip-state", "dim");

		// Switch Who works to One agent and back to Crew.
		await page.getByTestId("crew-who-works-agent").click();
		await expect(page.getByTestId("crew-who-works")).toHaveAttribute("data-crew-send-to", "agent");
		await expect(page.getByTestId("crew-start-strip")).toHaveCount(0);
		await expect(page.getByRole("heading", { level: 2, name: "New session" })).toBeVisible();
		await page.getByTestId("crew-who-works-crew").click();
		await expect(page.getByTestId("crew-who-works")).toHaveAttribute("data-crew-send-to", "crew");
		await expect(page.getByTestId("crew-start-strip")).toBeVisible();

		// Esc returns to the project board.
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
		await expect(page.getByTestId("shell-project-header")).toBeVisible();

		// Re-open New session, type a Figma brief, verify Designer lights, and send to start a crew session.
		await page.getByTestId("project-header-new-session").click();
		await expect(page).toHaveURL(/#\/new\?project=ao-demo/);
		const composer = page.locator('[aria-label="Message the agent"]');
		await composer.fill(FIGMA_REQUEST);
		await expect(designerTile).toHaveAttribute("data-crew-strip-state", "on");
		await composer.press("Enter");
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\?job=/);
		await expect(page.getByTestId("crew-room")).toBeVisible();

		// Forbidden vocabulary never appears on the new-session screen.
		await page.goto("/#/new");
		await expect(page.getByTestId("new-session-header")).toBeVisible();
		await expect(page.getByTestId("session-crumb-parent")).toHaveText("Quick sessions");
		await expect(page.getByTestId("new-session-header").getByRole("heading")).toHaveText("New quick session");
		await expect(page.getByTestId("crew-who-works")).toHaveAttribute("data-crew-available", "false");
		await expect(page.getByTestId("crew-who-works-agent")).toBeVisible();
		await expect(page.getByTestId("crew-who-works-crew")).toHaveCount(0);
		const bodyText = await page.locator("main").first().innerText();
		expect(bodyText.toLowerCase()).not.toContain("crew job");
		expect(bodyText.toLowerCase()).not.toContain("crew room");
		expect(bodyText.toLowerCase()).not.toContain("workspace");
	});

	test("moves a crew session from Home Review plan through approval to working, member chat, hand over, and standby call", async ({
		page,
	}) => {
		await setupShellCrewFixture(page);

		// Home Needs you "Review plan" lands on the waiting crew session.
		await page.goto("/#/");
		await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });
		await page.getByRole("button", { name: "Review plan" }).first().click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\?job=/);

		const room = page.getByTestId("crew-room");
		await expect(room).toBeVisible();

		// Unified CrewSessionHeader: breadcrumb, branch chip, Plan needs your yes, no Chat | Terminal toggle.
		const header = page.getByTestId("shell-session-header");
		await expect(header.getByTestId("session-crumb-parent")).toHaveText(PROJECT_NAME);
		await expect(header.getByTestId("session-header-status")).toContainText("Plan needs your yes");
		await expect(header.getByTestId("session-mode-toggle")).toHaveCount(0);

		// Waiting plan dock: amber tone, step count, Called last, lock note, Approve plan.
		const dock = page.getByTestId("crew-plan-dock");
		await expect(dock).toBeVisible();
		await expect(dock).toHaveAttribute("data-bhq-tone", "amber");
		await expect(dock.getByTestId("crew-plan-step-count")).toHaveText("4 steps");
		await expect(dock).toContainText("Nobody writes code before you approve");
		await expect(dock).toContainText("Called last");

		// Details Crew tab: Members, ao-demo > Crew link, Editing idle, Tasks 0/0/0, Reviewer Called last.
		const panel = page.getByTestId("crew-panel");
		await expect(page.getByTestId("details-topbar")).toBeVisible();
		await expect(panel).toBeVisible();
		await expect(panel.getByTestId("crew-panel-open-crew-tab")).toContainText(PROJECT_NAME);
		await expect(panel.getByTestId("crew-panel-open-crew-tab")).toContainText("Crew");
		await expect(panel.getByTestId("crew-editing-bar")).toContainText("Starts after your yes");
		await expect(panel.getByTestId("crew-tasks-section")).toContainText("Tasks appear once you approve the plan");
		await expect(panel.locator('[data-crew-seat="reviewer"]')).toContainText("Called last");
		const waitingText = await room.innerText();
		expect(waitingText.toLowerCase()).not.toContain("crew page");
		expect(waitingText.toLowerCase()).not.toContain("on this job");
		expect(waitingText.toLowerCase()).not.toContain("called at the end");
		expect(waitingText.toLowerCase()).not.toContain("crew job");
		expect(waitingText.toLowerCase()).not.toContain("crew room");

		// Approve plan transitions to the working crew session.
		await dock.getByRole("button", { name: "Approve plan" }).click();
		await expect(dock).toBeHidden();
		await expect(room.locator("[data-crew-approval]")).toContainText("You approved the plan · 4 steps");

		// Step the fake crew engine until Builder holds editing and QA is next.
		await expect
			.poll(
				async () => {
					const text = await panel.getByTestId("crew-editing-bar").innerText();
					if (text.includes("Builder is editing · QA next")) return true;
					await stepCrew(page);
					return false;
				},
				{ timeout: 15_000 },
			)
			.toBe(true);

		await expect(header.getByTestId("session-header-status")).toContainText(/Working · \d+ of 4 tasks/);
		await expect(room.getByTestId("crew-working-indicator")).toContainText("Builder");
		await expect(room.locator('[data-crew-handoff="builder"]')).toContainText("Designer handed over to");
		await expect(panel.locator('[data-crew-seat="captain"]')).toContainText("Watching");
		await expect(panel.locator('[data-crew-seat="captain"]')).not.toContainText("Watching the room");
		await expect(panel.getByTestId("crew-tasks-progress")).toContainText("of 4");

		// Hand over editing to QA via the Editing bar control.
		await panel.getByTestId("crew-handoff-trigger").click();
		await page.getByTestId("crew-handoff-to-qa").click();
		await expect(panel.getByTestId("crew-editing-bar")).toContainText("QA is editing");

		// Clicking a member row opens their scoped chat inside the crew session; Back returns to full session.
		await panel.locator('[data-crew-seat="builder"]').click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\?job=.*&member=builder/);
		await expect(room.getByTestId("crew-switch-builder")).toHaveAttribute("aria-pressed", "true");
		await expect(room.getByTestId("crew-composer-chip")).toHaveAttribute("data-crew-target", "builder");
		await room.getByTestId("crew-member-back-to-room").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\?job=[^&]+$/);
		await expect(room.getByTestId("crew-member-notice")).toHaveCount(0);

		// Clicking standby Reviewer exposes Call Reviewer and moves Reviewer off standby.
		await panel.locator('[data-crew-seat="reviewer"]').click();
		await expect(room.getByTestId("crew-member-call")).toHaveText("Call Reviewer");
		await room.getByTestId("crew-member-call").click();
		await expect(room.getByTestId("crew-member-call")).toHaveCount(0);

		// Crew tab link in Details opens the project's Crew tab.
		await panel.getByTestId("crew-panel-open-crew-tab").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\/manage$/);

		// Unavailable project shows a plain message instead of silently redirecting.
		await page.goto("/#/projects/no-such-project/crew");
		await expect(page).toHaveURL(/#\/projects\/no-such-project\/crew$/);
		await expect(page.getByTestId("crew-room-unavailable")).toContainText(
			"Crew sessions aren't available for this project.",
		);
	});
});
