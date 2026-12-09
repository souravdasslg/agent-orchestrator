// Fork addition (Crew): Studio workspace e2e covering member selection, Chat &
// Code tabs backed by fake-bridge sessions, passing the pen, answering from the
// floor popover, approving a plan from the floor, Tab cycling Needs you, narrow
// 1200px strip, and pop-out parity on studio.html.

import { expect, test, type Page } from "@playwright/test";
import { fakeCrew, setupCrewStudio } from "./support/crew-studio";
import { installFakeAgent } from "./support/fake-bridge";

const projectId = "notes-app";

test.use({ channel: "chrome", viewport: { width: 1440, height: 900 } });

async function setupWorkspaceStudio(page: Page) {
	await page.addInitScript(() => {
		localStorage.setItem("ao.crew", "1");
		localStorage.setItem("ao.shell", "1");
		localStorage.setItem("ao.crew.autoplay", "0");
	});
	await installFakeAgent(page, {
		projectId,
		projectName: projectId,
		expandProject: true,
		workers: [
			{
				id: `${projectId}-seat-builder`,
				title: "Builder",
				mode: "chat",
				branch: "crew/dark-mode",
				status: "working",
				activity: "active",
			},
			{
				id: `${projectId}-seat-qa`,
				title: "QA",
				mode: "chat",
				branch: "crew/dark-mode",
				status: "working",
				activity: "waiting_input",
			},
		],
	});
	await page.route(`**/api/v1/projects/${projectId}`, (route) =>
		route.fulfill({
			json: {
				project: {
					id: projectId,
					name: projectId,
					path: `/Users/me/code/${projectId}`,
					kind: "single_repo",
					folderMissing: false,
					defaultBranch: "main",
					config: {},
				},
			},
		}),
	);
	// Stub chat transcript and diff summary so SessionChatSurface & SessionInspector render cleanly.
	await page.route(`**/api/v1/sessions/${projectId}-seat-*/chat*`, (route) =>
		route.fulfill({
			json: {
				messages: [
					{
						id: "msg-1",
						role: "assistant",
						content: "Added theme tokens and wired the editor toggle.",
						createdAt: new Date().toISOString(),
					},
				],
			},
		}),
	);
	await page.route(`**/api/v1/sessions/${projectId}-seat-*/diff*`, (route) =>
		route.fulfill({
			json: {
				branch: "crew/dark-mode",
				baseBranch: "main",
				files: [
					{ path: "src/theme.css", status: "modified", additions: 14, deletions: 2, patch: "@@ -1,2 +1,4 @@\n+:root[data-theme=dark] { --bg: #0c0c0e; }" },
				],
				summary: { filesChanged: 1, additions: 14, deletions: 2 },
			},
		}),
	);
}

test("Studio workspace: approve plan, select Builder Chat & Code, pass pen, Tab Needs you, answer QA from floor @T0", async ({ page }) => {
	const consoleErrors: string[] = [];
	page.on("pageerror", (err) => consoleErrors.push(err.message));

	await page.emulateMedia({ reducedMotion: "reduce" });
	await setupWorkspaceStudio(page);
	await page.goto(`/#/projects/${projectId}/studio`);

	const studio = page.getByRole("dialog", { name: "Studio" });
	await expect(studio).toBeVisible();
	const stage = studio.getByTestId("studio-floor-stage");
	await expect(stage.locator('[data-floor-tag="captain"]')).toBeVisible();

	// 1. Needs you pill shows the awaiting plan; approve plan from the floor card.
	await expect(studio.getByTestId("studio-needs-you-pill")).toContainText("Needs you 1");
	const planCard = studio.getByTestId("studio-plan-card");
	await expect(planCard).toBeVisible();
	await planCard.getByRole("button", { name: "Approve plan" }).click();
	await expect(planCard).toBeHidden();

	// 2. Jump to running state where Builder holds the pen.
	await fakeCrew(page, (engine) => engine.setScenario("running"));
	await expect(stage.locator('[data-floor-pen="builder"]')).toBeVisible({ timeout: 10_000 });

	// 3. Select Builder on the floor -> member panel opens with Chat tab & Code tab.
	await stage.locator('[data-floor-tag="builder"]').click();
	const panel = studio.getByTestId("studio-member-panel");
	await expect(panel).toBeVisible();
	await expect(panel).toHaveAttribute("data-studio-selected-member", "builder");
	await expect(panel.getByTestId("studio-member-chat")).toBeVisible();

	// Switch to Code tab (hosts SessionInspector on Builder's job checkout).
	await panel.getByTestId("studio-member-tab-code").click();
	await expect(panel.getByTestId("studio-member-code")).toBeVisible();

	// 4. Pass the pen to QA via the command card.
	await panel.locator('[data-studio-cmd="pass-pen"]').click();
	await expect(stage.locator('[data-floor-pen="qa"]')).toBeVisible({ timeout: 10_000 });

	// 5. Make QA wait for your answer -> Needs you pill appears; Tab cycles to QA and opens answer popover.
	await fakeCrew(page, async (engine) => {
		const [job] = await engine.listJobs("notes-app");
		if (job) engine.setSeatWaiting(job.id, "qa", "Should dark mode default to system?");
	});
	await expect(studio.getByTestId("studio-needs-you-pill")).toBeVisible({ timeout: 10_000 });
	// Close member panel first, then press Tab to cycle Needs you and open the floor popover.
	await page.keyboard.press("Escape");
	await expect(panel).toBeHidden();
	await page.keyboard.press("Tab");

	const popover = studio.getByTestId("studio-answer-popover");
	await expect(popover).toBeVisible({ timeout: 10_000 });
	await popover.getByPlaceholder("Reply to QA…").fill("Yes, follow system");
	await popover.getByRole("button", { name: "Send" }).click();
	await expect(popover).toBeHidden();
	await expect(studio.getByTestId("studio-feed")).toContainText("Yes, follow system");

	expect(consoleErrors).toEqual([]);
});

test("Studio workspace folds the conversations rail to a 48px narrow strip below 1280px @T0", async ({ page }) => {
	await page.setViewportSize({ width: 1200, height: 900 });
	await setupCrewStudio(page, projectId);
	await page.goto(`/#/projects/${projectId}/studio`);
	await fakeCrew(page, (engine) => engine.setScenario("running"));

	const studio = page.getByRole("dialog", { name: "Studio" });
	const strip = studio.getByTestId("studio-narrow-strip");
	await expect(strip).toBeVisible();
	const box = await strip.boundingBox();
	expect(box?.width).toBeCloseTo(48, 0);

	// Selecting a member from the narrow strip opens the selection panel as an overlay.
	await strip.getByRole("button", { name: "Builder" }).click();
	await expect(studio.getByTestId("studio-member-panel")).toBeVisible();
});

test("Studio pop-out page (studio.html) supports the workspace flow and openSession bridge @T0", async ({ page }) => {
	const pageErrors: string[] = [];
	page.on("pageerror", (err) => pageErrors.push(err.message));

	await page.emulateMedia({ reducedMotion: "reduce" });
	await setupWorkspaceStudio(page);
	await page.addInitScript(() => {
		const calls: Array<{ fn: string; arg: unknown }> = [];
		(window as unknown as { __studioBridgeCalls: typeof calls }).__studioBridgeCalls = calls;
		(window as unknown as { aoStudio: unknown }).aoStudio = {
			popOut: async (id: string) => {
				calls.push({ fn: "popOut", arg: id });
			},
			dockBack: async () => {
				calls.push({ fn: "dockBack", arg: null });
			},
			focus: async () => {
				calls.push({ fn: "focus", arg: null });
			},
			setKeepOnTop: async (on: boolean) => {
				calls.push({ fn: "setKeepOnTop", arg: on });
			},
			state: async () => ({ projectId: "notes-app", keepOnTop: false }),
			onChange: () => () => undefined,
			onDockedBack: () => () => undefined,
			openRoom: async (req: unknown) => {
				calls.push({ fn: "openRoom", arg: req });
			},
			onShowRoom: () => () => undefined,
			openSession: async (req: unknown) => {
				calls.push({ fn: "openSession", arg: req });
			},
			onShowSession: () => () => undefined,
		};
	});

	await page.goto(`/studio.html#/studio/${projectId}`);
	const studio = page.getByRole("main", { name: "Studio" });
	await expect(studio).toBeVisible();

	// Approve plan from floor in the pop-out window.
	const planCard = studio.getByTestId("studio-plan-card");
	await expect(planCard).toBeVisible();
	await planCard.getByRole("button", { name: "Approve plan" }).click();
	await expect(planCard).toBeHidden();

	// Running state: select Builder, check Chat & Code tabs (with pop-out Browser notice), pass pen, Open in app.
	await fakeCrew(page, (engine) => engine.setScenario("running"));
	const stage = studio.getByTestId("studio-floor-stage");
	await expect(stage.locator('[data-floor-pen="builder"]')).toBeVisible({ timeout: 10_000 });
	await stage.locator('[data-floor-tag="builder"]').click();

	const panel = studio.getByTestId("studio-member-panel");
	await expect(panel).toBeVisible();
	await panel.getByTestId("studio-member-tab-code").click();
	await expect(panel.getByTestId("studio-member-code")).toContainText("crew/dark-mode");
	// Clicking Browser inside the pop-out Code inspector routes to openSession(tab: "browser") in main window.
	await panel.getByTestId("studio-member-code").getByRole("tab", { name: "Browser" }).click();

	await panel.locator('[data-studio-cmd="open-in-app"]').click();
	const calls = await page.evaluate(() => (window as unknown as { __studioBridgeCalls: Array<{ fn: string; arg: unknown }> }).__studioBridgeCalls);
	expect(calls.some((c) => c.fn === "openSession" && (c.arg as { tab?: string })?.tab === "browser")).toBe(true);
	expect(calls.some((c) => c.fn === "openSession" && !(c.arg as { tab?: string })?.tab)).toBe(true);

	await panel.locator('[data-studio-cmd="pass-pen"]').click();
	await expect(stage.locator('[data-floor-pen="qa"]')).toBeVisible({ timeout: 10_000 });

	expect(pageErrors).toEqual([]);
});
