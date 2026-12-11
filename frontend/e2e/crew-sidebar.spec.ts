// Fork addition (Crew): end-to-end test for crew jobs in the shell sidebar,
// member tree & chat header, rename/archive menu, and @crew on the start screen.
import { expect, test, type Page } from "@playwright/test";
import { installFakeAgent } from "./support/fake-bridge";

const projectId = "notes-app";

type FakeEngine = {
	step(count?: number): void;
	setScenario(scenario: "empty" | "awaiting" | "running" | "done"): void;
	listJobs(projectId: string): Promise<Array<{ id: string; title: string; titleSource?: string; phase: string; seats: Array<{ memberId: string; sessionId?: string }> }>>;
	approvePlan(jobId: string): Promise<unknown>;
};

test.use({ channel: "chrome", viewport: { width: 1440, height: 900 } });

async function setup(page: Page) {
	await installFakeAgent(page, {
		projectId,
		projectName: projectId,
		expandProject: true,
		workers: [
			{ id: `${projectId}-seat-captain`, title: "Captain", mode: "chat", status: "idle", activity: "idle" },
			{ id: `${projectId}-seat-builder`, title: "Builder", mode: "chat", status: "working", activity: "active" },
			{ id: `${projectId}-seat-designer`, title: "Designer", mode: "chat", status: "idle", activity: "idle" },
			{ id: `${projectId}-seat-qa`, title: "QA", mode: "chat", status: "idle", activity: "idle" },
			{ id: "ordinary-1", title: "Bump React to 19.2", mode: "chat", status: "idle", activity: "idle" },
		],
	});
	await page.addInitScript((pid) => {
		localStorage.setItem("ao.shell", "1");
		localStorage.setItem("ao.crew", "1");
		localStorage.setItem("ao.crew.autoplay", "0");
		localStorage.setItem("ao.crew.sendTo", "crew");
		localStorage.setItem("ao.sidebar.expanded-projects", JSON.stringify({ [pid]: true }));
	}, projectId);
	await page.route(`**/api/v1/projects/${projectId}`, (route) =>
		route.fulfill({
			json: {
				project: {
					id: projectId,
					name: projectId,
					path: "/Users/me/code/notes-app",
					kind: "single_repo",
					folderMissing: false,
					defaultBranch: "main",
					config: {},
				},
			},
		}),
	);
	await page.route("**/api/v1/sessions/*/conversation*", (route) => {
		const url = route.request().url();
		const match = url.match(/\/api\/v1\/sessions\/([^/]+)\/conversation/);
		const sid = match?.[1] ?? `${projectId}-seat-builder`;
		return route.fulfill({
			json: {
				sessionId: sid,
				conversationId: `conv-${sid}`,
				mode: "chat",
				harness: "claude-code",
				title: sid.includes("builder") ? "Builder" : "Captain",
				latestSequence: 1,
				controller: { state: "ready" },
				settings: {},
				turns: [],
				items: [
					{
						kind: "message",
						id: "m-1",
						turnId: "t-1",
						sequence: 1,
						revision: 0,
						role: "assistant",
						origin: "agent",
						text: "Reading the dark palette and adding the theme toggle.",
						streaming: false,
						createdAt: "2026-12-10T08:00:00Z",
					},
				],
			},
		});
	});
}

async function step(page: Page, count = 1): Promise<void> {
	await page.evaluate((n) => (window as unknown as { __aoCrewFake?: FakeEngine }).__aoCrewFake?.step(n), count);
}

test("start a crew job with QA tapped and @Designer typed, navigate tree & member header, rename and archive @T0", async ({ page }) => {
	await setup(page);
	await page.goto(`/#/new?project=${projectId}`);

	// Start with an empty crew job list so our created job is the one we drive.
	await expect(page.getByTestId("crew-start-strip")).toBeVisible();
	await page.evaluate(() => (window as unknown as { __aoCrewFake?: FakeEngine }).__aoCrewFake?.setScenario("empty"));

	// Heading reflects Crew mode; tap QA in the strip and type @Designer with the request.
	await expect(page.getByText(`What should the crew build in ${projectId}?`)).toBeVisible();
	const qaTile = page.locator('[data-crew-strip-member="qa"]');
	await expect(qaTile).toHaveAttribute("data-crew-strip-state", "dim");
	await qaTile.click();
	await expect(qaTile).toHaveAttribute("data-crew-strip-state", "on");

	const composer = page.locator('[aria-label="Message the agent"]');
	await composer.click();
	await page.keyboard.type("hey captain, dark mode for the editor @");
	const suggestMenu = page.locator("[data-composer-suggest-menu]");
	await expect(suggestMenu).toBeVisible();
	// The menu draws rows only (no section titles); crew members come first.
	await expect(suggestMenu.getByRole("option").first()).toContainText("Captain");
	await suggestMenu.getByRole("option", { name: /Designer/ }).click();
	await expect(page.locator('[data-crew-strip-member="designer"]')).toHaveAttribute("data-crew-strip-state", "on");

	await composer.press("Enter");

	// The room opens and the job row sits under the project with naming shimmer first.
	await expect(page).toHaveURL(/#\/projects\/notes-app\/crew\?job=/);
	const jobId = new URL(page.url().replace("/#/", "/")).searchParams.get("job")!;
	expect(jobId).toBeTruthy();

	const jobRow = page.locator(`[data-crew-job-row="${jobId}"]`);
	await expect(jobRow).toBeVisible();
	await expect(jobRow.locator("[data-crew-naming-shimmer]")).toBeVisible();

	// Step once: the short automatic name arrives and shimmer disappears.
	await expect.poll(async () => {
		await step(page, 1);
		return (await jobRow.locator("[data-crew-naming-shimmer]").count()) === 0;
	}, { timeout: 15_000 }).toBe(true);
	await expect(jobRow).toContainText("Dark mode for the editor");

	// Members (Captain, QA, Designer, Builder) show in the expanded tree with faces.
	const membersTree = page.locator(`[data-crew-job-members="${jobId}"]`);
	await expect(membersTree).toBeVisible();
	for (const id of ["captain", "qa", "designer", "builder"]) {
		const row = page.locator(`[data-crew-member-row="${jobId}:${id}"]`);
		await expect(row).toBeVisible();
		await expect(row.locator("[data-crew-face]")).toHaveCount(1);
	}

	// Seat sessions are NEVER in the flat ordinary session list, while ordinary-1 stays listed.
	await expect(page.locator('[data-session-row="ordinary-1"]')).toBeVisible();
	for (const seatSession of [
		`${projectId}-seat-captain`,
		`${projectId}-seat-builder`,
		`${projectId}-seat-designer`,
		`${projectId}-seat-qa`,
	]) {
		await expect(page.locator(`[data-session-row="${seatSession}"]`)).toHaveCount(0);
	}

	// Collapse and expand; collapse again, reload, and verify choice is remembered.
	const chevron = page.locator(`[data-crew-job-chevron="${jobId}"]`);
	await chevron.click();
	await expect(membersTree).toBeHidden();
	await chevron.click();
	await expect(membersTree).toBeVisible();

	// Remember collapsed state for the seeded sample job across reload (fake re-seeds on reload,
	// so verify persisted ao.sidebar.crew-jobs key directly and against the reloaded job id).
	await chevron.click();
	await expect(membersTree).toBeHidden();
	const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem("ao.sidebar.crew-jobs") ?? "{}"));
	expect(persisted[jobId]).toBe(false);

	await page.evaluate(() => {
		// Pre-save collapsed choice for the sample job id ("job-1") so reload verifies persistence in DOM.
		const map = JSON.parse(localStorage.getItem("ao.sidebar.crew-jobs") ?? "{}");
		map["job-1"] = false;
		localStorage.setItem("ao.sidebar.crew-jobs", JSON.stringify(map));
	});
	await page.reload();
	await expect(page.locator('[data-crew-job-row="job-1"]')).toBeVisible();
	await expect(page.locator('[data-crew-job-members="job-1"]')).toHaveCount(0);
	await page.locator('[data-crew-job-chevron="job-1"]').click();
	await expect(page.locator('[data-crew-job-members="job-1"]')).toBeVisible();

	// Open the room from the job row.
	await page.locator('[data-crew-job-open="job-1"]').click();
	await expect(page).toHaveURL(/#\/projects\/notes-app\/crew\?job=job-1/);
	await expect(page.locator('[data-crew-job-row="job-1"]')).toHaveAttribute("data-active", "true");

	// Approve plan so job runs, then open Builder's own chat and come back via Open the room.
	await page.getByRole("button", { name: "Approve plan" }).click();
	await page.locator('[data-crew-member-row="job-1:builder"] button').click();
	await expect(page).toHaveURL(/#\/projects\/notes-app\/sessions\/notes-app-seat-builder/);
	const memberHeader = page.locator("[data-crew-member-header]");
	await expect(memberHeader).toBeVisible();
	await expect(memberHeader.locator("[data-crew-member-header-face] [data-crew-face]")).toHaveCount(1);
	await expect(memberHeader).toContainText("Builder");
	await memberHeader.locator("[data-crew-open-room-chip]").click();
	await expect(page).toHaveURL(/#\/projects\/notes-app\/crew\?job=job-1/);

	// Finish the job (step to done), rename it in place, then archive it and see it gone.
	await expect.poll(async () => {
		await step(page, 4);
		const phase = await page.locator('[data-crew-job-row="job-1"]').getAttribute("data-crew-job-phase");
		return phase === "done";
	}, { timeout: 20_000 }).toBe(true);

	const job1Row = page.locator('[data-crew-job-row="job-1"]');
	await job1Row.hover();
	await page.locator('[data-crew-job-menu-trigger="job-1"]').click();
	await page.getByRole("menuitem", { name: "Rename" }).click();
	const renameInput = page.locator("[data-crew-job-rename-input]");
	await expect(renameInput).toBeVisible();
	await renameInput.fill("Editor dark theme shipped");
	await renameInput.press("Enter");
	await expect(job1Row).toContainText("Editor dark theme shipped");

	await job1Row.hover();
	await page.locator('[data-crew-job-menu-trigger="job-1"]').click();
	await page.getByRole("menuitem", { name: "Archive" }).click();
	await expect(page.locator('[data-crew-job-row="job-1"]')).toHaveCount(0);
});
