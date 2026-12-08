// Fork addition (Crew): Studio on the preview's fake crew engine, from the
// board's button to the floor's screen and back. The floor's drawing comes
// later; this follows the crew through the screen-reader list and the footer.
import { expect, test, type Page } from "@playwright/test";
import { installFakeAgent } from "./support/fake-bridge";

const projectId = "notes-app";

type FakeEngine = { step(count?: number): void; setScenario(scenario: "empty" | "awaiting" | "running" | "done"): void };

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

/** Runs a call on the fake engine once the page has loaded it. */
async function fake(page: Page, call: (engine: FakeEngine) => void): Promise<void> {
	await page.waitForFunction(() => "__aoCrewFake" in window);
	await page.evaluate(`(${call.toString()})(window.__aoCrewFake)`);
}

test("Studio opens from the board, follows the crew, and exits back to it @T0", async ({ page }) => {
	await setup(page);
	await page.goto(`/#/projects/${projectId}`);

	// The board's top bar has the Studio button; it opens the floor over the whole window.
	await page.getByTestId("studio-button").click();
	await expect(page).toHaveURL(/#\/projects\/notes-app\/studio/);
	const studio = page.getByRole("dialog", { name: "Studio" });
	await expect(studio).toBeVisible();
	await expect(studio.getByRole("button", { name: `Switch project, now ${projectId}` })).toBeVisible();

	// The sample job's plan waits for a yes: the Captain brings it to your desk, the
	// members seated on it wait in the meeting room, the one called last in the lounge.
	const people = studio.getByRole("list", { name: "Who's on the floor" });
	await expect(people).toContainText("Captain, at your desk with the plan for Dark mode for the editor");
	await expect(people).toContainText("Builder, Idle, in the meeting room for Dark mode for the editor");
	await expect(people).toContainText("Reviewer, in the lounge");
	await expect(studio.getByTestId("studio-feed")).toContainText("Captain");
	// The floor itself draws: the office, the scene's canvas, a tag over each member, the room's job label.
	const stage = studio.getByTestId("studio-floor-stage");
	await expect(stage.locator("canvas")).toHaveCount(1);
	for (const memberId of ["captain", "designer", "builder", "qa", "reviewer"]) await expect(stage.locator(`[data-floor-tag="${memberId}"]`)).toBeVisible();
	await expect(stage.getByText("Plan ready")).toBeVisible();

	// A post from the footer lands in the job's room.
	const composer = studio.getByRole("textbox", { name: "Message the crew, @name to ask one member" });
	await composer.fill("@Captain can the switch live in the toolbar?");
	await composer.press("Enter");
	await expect(studio.getByTestId("studio-feed")).toContainText("can the switch live in the toolbar?");

	// Escape leaves Studio only when nothing else has it: not while typing, and an open menu closes first.
	await composer.press("Escape");
	await expect(studio).toBeVisible();
	await studio.getByRole("button", { name: `Switch project, now ${projectId}` }).click();
	const projects = page.getByRole("menu");
	await expect(projects.getByRole("menuitemradio", { name: projectId })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(projects).toBeHidden();
	await expect(studio).toBeVisible();
	await studio.getByRole("button", { name: "Open the room" }).click();
	await expect(page).toHaveURL(/#\/projects\/notes-app\/crew\?job=/);
	await expect(page.getByTestId("crew-room")).toBeVisible();

	// Back in Studio, the crew is at work once the job runs.
	await page.goto(`/#/projects/${projectId}/studio`);
	await fake(page, (engine) => engine.setScenario("running"));
	await expect(people).toContainText("at their desk for");
	await page.locator("body").press("Escape");
	await expect(studio).toBeHidden();
	await expect(page).toHaveURL(/#\/projects\/notes-app$/);
	await expect(page.getByTestId("studio-button")).toBeVisible();
});

test("a quiet floor offers to start a job, which opens the start screen with Crew on @T0", async ({ page }) => {
	await setup(page);
	await page.goto(`/#/projects/${projectId}/studio`);
	await fake(page, (engine) => engine.setScenario("empty"));
	const studio = page.getByRole("dialog", { name: "Studio" });
	await expect(studio.getByRole("list", { name: "Who's on the floor" })).toContainText("Captain, in the lounge");
	await studio.getByRole("button", { name: "Start a job" }).click();
	await expect(page).toHaveURL(/#\/new/);
	await expect(page.getByTestId("crew-start-chip")).toHaveText("Crew");
});

test("Studio is not there for a project that can't have a crew @T0", async ({ page }) => {
	await setup(page);
	await page.goto("/#/projects/no-such-project/studio");
	await expect(page).not.toHaveURL(/studio/);
	await expect(page.getByRole("dialog", { name: "Studio" })).toHaveCount(0);
});

test("the Studio window's own page shows the floor's screen with Keep on top and Dock back @T0", async ({ page }) => {
	await setup(page);
	// The desktop app's Studio window bridge, recorded.
	await page.addInitScript(() => {
		const calls: unknown[][] = [];
		const record = (name: string) => async (...args: unknown[]) => { calls.push([name, ...args]); };
		Object.assign(window, {
			__studioCalls: calls,
			aoStudio: {
				popOut: record("popOut"), dockBack: record("dockBack"), focus: record("focus"), setKeepOnTop: record("setKeepOnTop"), openRoom: record("openRoom"),
				state: async () => ({ projectId: "notes-app", keepOnTop: true }),
				onChange: () => () => undefined, onDockedBack: () => () => undefined, onShowRoom: () => () => undefined,
			},
		});
	});
	await page.goto(`/studio.html#/studio/${projectId}`);
	const studio = page.getByRole("main", { name: "Studio" });
	await expect(studio).toBeVisible();
	await expect(studio.getByRole("button", { name: "Exit studio" })).toHaveCount(0);
	await expect(studio.getByRole("button", { name: "Keep on top" })).toHaveAttribute("aria-pressed", "true");
	await expect(studio.getByRole("list", { name: "Who's on the floor" })).toContainText("Captain, at your desk with the plan for");

	await studio.getByRole("button", { name: "Keep on top" }).click();
	await studio.getByRole("button", { name: "Open the room" }).click();
	await studio.getByRole("button", { name: "Dock back" }).click();
	await expect.poll(() => page.evaluate(() => (window as unknown as { __studioCalls: unknown[][] }).__studioCalls.map((call) => call[0]))).toEqual(["setKeepOnTop", "openRoom", "dockBack"]);
	const room = await page.evaluate(() => (window as unknown as { __studioCalls: unknown[][] }).__studioCalls[1][1] as { projectId: string; jobId?: string });
	expect(room.projectId).toBe(projectId);
	expect(room.jobId).toBeTruthy();
});
