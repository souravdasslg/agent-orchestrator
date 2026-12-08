// Fork addition (Crew): Studio on the preview's fake crew engine, from the
// board's button to the floor's screen and back. It follows the crew through
// the screen-reader list and the footer, and sees the floor draw them: tags,
// the room's label, a paper plane for an @mention.
import { expect, test, type Page } from "@playwright/test";
import type { CrewFake } from "../src/renderer/lib/crew/crew-fake";
import { installFakeAgent } from "./support/fake-bridge";

const projectId = "notes-app";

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

/** Runs a call on the fake engine once the page has loaded it; the call runs in the page, so it reads nothing from the spec's scope. */
async function fake(page: Page, call: (engine: CrewFake) => void | Promise<void>): Promise<void> {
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
	// The plan was posted before the floor came on screen: no bubble says it.
	await expect(stage.locator("[data-floor-bubble]")).toHaveCount(0);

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
	// A member's @mention flies as a paper plane.
	await fake(page, async (engine) => {
		const [job] = await engine.listJobs("notes-app");
		for (let beat = 0; beat < 15; beat++) {
			const newest = (await engine.getRoom(job.id)).at(-1);
			if (newest?.author.kind === "member" && newest.mentions.length > 0) return;
			engine.step();
		}
	});
	// Posts from before the floor came on screen say nothing; the crew's new posts pop over their heads.
	await expect(stage.locator("[data-floor-bubble]").first()).toBeAttached({ timeout: 15_000 });
	await stage.locator("[data-floor-plane]").waitFor({ state: "attached", timeout: 15_000 });
	await page.locator("body").press("Escape");
	await expect(studio).toBeHidden();
	await expect(page).toHaveURL(/#\/projects\/notes-app$/);
	await expect(page.getByTestId("studio-button")).toBeVisible();
});

test("the floor marks its stage while a move plays, and clears the mark once it has played @T0", async ({ page }) => {
	await setup(page);
	await page.goto(`/#/projects/${projectId}/studio`);
	const stage = page.getByTestId("studio-floor-stage");
	await expect(stage.locator('[data-floor-tag="captain"]')).toBeVisible();
	// The floor as it comes on screen plays nothing.
	await expect(stage).not.toHaveAttribute("data-floor-playing");
	// Your yes: the Captain walks back and the crew kicks off, which plays for a while.
	await fake(page, async (engine) => {
		const waiting = (await engine.listJobs("notes-app")).find((job) => job.phase === "awaiting_approval");
		if (waiting) await engine.approvePlan(waiting.id);
	});
	await expect(stage).toHaveAttribute("data-floor-playing", "true", { timeout: 10_000 });
	await expect(stage).not.toHaveAttribute("data-floor-playing", { timeout: 60_000 });
});

test("the floor draws again after its graphics context is lost and restored @T0", async ({ page }) => {
	// Reduced motion: the floor stands still, so the frames before and after can be compared exactly.
	await page.emulateMedia({ reducedMotion: "reduce" });
	await setup(page);
	await page.goto(`/#/projects/${projectId}/studio`);
	const stage = page.getByTestId("studio-floor-stage");
	await expect(stage.locator('[data-floor-tag="captain"]')).toBeVisible();
	await page.waitForTimeout(1_000);
	const before = await stage.screenshot();
	await page.evaluate(async () => {
		const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="studio-floor-stage"] canvas');
		const lose = (canvas?.getContext("webgl2") ?? canvas?.getContext("webgl"))?.getExtension("WEBGL_lose_context");
		if (!canvas || !lose) throw new Error("no WebGL context to lose");
		const lost = new Promise((done) => canvas.addEventListener("webglcontextlost", done, { once: true }));
		lose.loseContext();
		await lost;
		await new Promise((done) => setTimeout(done, 300));
		const restored = new Promise((done) => canvas.addEventListener("webglcontextrestored", done, { once: true }));
		lose.restoreContext();
		await restored;
	});
	await expect.poll(async () => (await stage.screenshot()).equals(before), { timeout: 10_000 }).toBe(true);
});

test("the plan card at your desk opens the room on Change plan and starts the job on Approve plan @T0", async ({ page }) => {
	await setup(page);
	await page.goto(`/#/projects/${projectId}/studio`);
	const studio = page.getByRole("dialog", { name: "Studio" });
	const card = studio.getByRole("region", { name: "Plan for Dark mode for the editor" });
	await expect(card).toBeVisible();

	// Both are real buttons, reached from the keyboard.
	await card.getByRole("button", { name: "Change plan" }).focus();
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(/#\/projects\/notes-app\/crew\?job=/);

	await page.goto(`/#/projects/${projectId}/studio`);
	await card.getByRole("button", { name: "Approve plan" }).click();
	await expect(card).toBeHidden();
	await expect(studio.getByRole("list", { name: "Who's on the floor" })).not.toContainText("at your desk with the plan");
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

test("members past the lounge's spots show as faces in its chip, with no tag @T0", async ({ page }) => {
	await setup(page);
	// The default five and four more, saved in Settings before the app loads: the lounge's free spots hold three of them.
	await page.addInitScript(() => {
		const member = (id: string, name: string, look: string, role = "member") => ({ id, role, name, look, description: "", instructions: "", callWhen: [], access: "writes" });
		localStorage.setItem("ao.crew.members.notes-app", JSON.stringify([
			member("captain", "Captain", "violet.conductor", "captain"), member("designer", "Designer", "pink.arranger"), member("builder", "Builder", "orange.drummer"),
			member("qa", "QA", "teal.listener"), member("reviewer", "Reviewer", "green.tuner"),
			member("extra-1", "Extra 1", "red.pianist"), member("extra-2", "Extra 2", "amber.singer"), member("extra-3", "Extra 3", "blue.guitarist"), member("extra-4", "Extra 4", "teal.crash"),
		]));
	});
	await page.goto(`/#/projects/${projectId}/studio`);
	await fake(page, (engine) => engine.setScenario("empty"));
	const studio = page.getByRole("dialog", { name: "Studio" });
	await expect(studio.getByRole("list", { name: "Who's on the floor" })).toContainText("Extra 4, in the lounge");
	const stage = page.getByTestId("studio-floor-stage");
	await expect(stage.locator('[data-floor-tag="extra-3"]')).toHaveCount(1);
	await expect(stage.locator('[data-floor-tag="extra-4"]')).toHaveCount(0);
	await expect(stage.locator(".studio-chip")).toHaveText("+1");
	await expect(stage.locator(".studio-chip [data-crew-face]")).toHaveCount(1);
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
