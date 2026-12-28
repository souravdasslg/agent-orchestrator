import { expect, test, type Page } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });

async function setupSidebarAndStrip(page: Page) {
	await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });

	await page.addInitScript(() => {
		localStorage.setItem("ao.shell", "1");
		localStorage.setItem("ao.crew.autoplay", "0");
		localStorage.setItem("ao.sidebar.expanded-projects", JSON.stringify({ "ao-demo": true }));

		const now = "2026-12-09T10:00:00.000Z";
		const makeSession = (projectId: string, projectName: string, overrides: Record<string, unknown>) => ({
			workspaceId: projectId,
			workspaceName: projectName,
			provider: "codex",
			kind: "worker",
			mode: "chat",
			branch: `feat/${String(overrides.id)}`,
			status: "idle",
			createdAt: now,
			updatedAt: now,
			prs: [],
			...overrides,
		});

		const workspaces = [
			{
				id: "ao-demo",
				name: "ao-demo",
				kind: "single_repo",
				path: "/repos/ao-demo",
				type: "main",
				orchestratorAgent: "codex",
				sessions: [
					makeSession("ao-demo", "ao-demo", {
						id: "s-idle-1",
						title: "Idle follow-up 1",
						updatedAt: "2026-12-09T10:09:00.000Z",
					}),
					makeSession("ao-demo", "ao-demo", {
						id: "s-idle-2",
						title: "Idle follow-up 2",
						updatedAt: "2026-12-09T10:08:00.000Z",
					}),
					makeSession("ao-demo", "ao-demo", {
						id: "s-idle-3",
						title: "Idle follow-up 3",
						updatedAt: "2026-12-09T10:07:00.000Z",
					}),
					makeSession("ao-demo", "ao-demo", {
						id: "s-run-1",
						title: "Fix login redirect",
						status: "working",
						activity: { state: "active", lastActivityAt: now },
						updatedAt: "2026-12-09T10:06:00.000Z",
					}),
					makeSession("ao-demo", "ao-demo", {
						id: "s-review",
						title: "Tidy the settings page",
						status: "review_pending",
						displayStatus: "Awaiting review",
						kanbanColumn: "needs_review",
						updatedAt: "2026-12-09T10:05:00.000Z",
					}),
					makeSession("ao-demo", "ao-demo", {
						id: "s-fail",
						title: "Cache user avatars",
						status: "ci_failed",
						displayStatus: "CI failing",
						kanbanColumn: "needs_review",
						autoInjectCI: false,
						updatedAt: "2026-12-09T10:04:00.000Z",
					}),
					makeSession("ao-demo", "ao-demo", {
						id: "s-ask",
						title: "Confirm retry limit",
						status: "needs_input",
						displayStatus: "Needs input",
						activity: { state: "waiting_input", lastActivityAt: now },
						updatedAt: "2026-12-09T10:03:00.000Z",
					}),
				],
			},
			{
				id: "__standalone__",
				name: "Quick sessions",
				kind: "standalone",
				standaloneAgent: true,
				path: "",
				type: "main",
				sessions: [
					makeSession("__standalone__", "Quick sessions", {
						id: "q-1",
						title: "Draft release notes",
						updatedAt: "2026-12-09T09:50:00.000Z",
					}),
				],
			},
		];

		const fake = (window as unknown as { __aoFakeAgent?: { snapshot: () => unknown[] } }).__aoFakeAgent;
		if (fake) {
			fake.snapshot = () => JSON.parse(JSON.stringify(workspaces));
		}
	});

	await page.route("**/api/v1/projects/ao-demo", (route) =>
		route.fulfill({
			json: {
				status: "ok",
				project: {
					id: "ao-demo",
					name: "ao-demo",
					path: "/repos/ao-demo",
					kind: "single_repo",
					defaultBranch: "main",
					config: {},
				},
			},
		}),
	);

	await page.route("**/api/v1/notifications*", (route) =>
		route.fulfill({
			json: {
				notifications: [
					{
						id: "n-1",
						sessionId: "s-ask",
						projectId: "ao-demo",
						prUrl: "",
						type: "needs_input",
						title: "Confirm retry limit",
						body: "Asked you a question",
						status: "unread",
						createdAt: "2026-12-09T10:03:00.000Z",
						target: { kind: "session", sessionId: "s-ask" },
					},
					{
						id: "n-2",
						sessionId: "s-fail",
						projectId: "ao-demo",
						prUrl: "",
						type: "ci_failed",
						title: "Cache user avatars",
						body: "Checks failed",
						status: "unread",
						createdAt: "2026-12-09T10:02:00.000Z",
						target: { kind: "session", sessionId: "s-fail" },
					},
					{
						id: "n-3",
						sessionId: "s-review",
						projectId: "ao-demo",
						prUrl: "",
						type: "review_requested",
						title: "Tidy the settings page",
						body: "Waiting for review",
						status: "unread",
						createdAt: "2026-12-09T10:01:00.000Z",
						target: { kind: "session", sessionId: "s-review" },
					},
				],
				unreadCount: 3,
				unresolvedCount: 3,
			},
		}),
	);

	await page.route("**/api/v1/sessions/*/kill", (route) =>
		route.fulfill({ json: { ok: true, artifactsDeleted: false } }),
	);
}

test("sidebar row order, Needs you grouping and glyphs, chevron vs project open, Quick sessions, and Archive confirm", async ({ page }) => {
	test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
	await setupSidebarAndStrip(page);
	await page.goto("/#/");
	await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });

	// Top-level menu order matches NAV-MODEL (Threads omitted, Plans & Pull requests shown).
	const menuIds = await page
		.locator('[data-testid="shell-sidebar-menu"] > button')
		.evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")));
	expect(menuIds).toEqual([
		"shell-menu-home",
		"shell-menu-needs",
		"shell-menu-search",
		"shell-menu-plans",
		"shell-menu-prs",
		"shell-menu-automations",
		"shell-menu-artifacts",
	]);
	await expect(page.getByTestId("shell-menu-needs-count")).toHaveText("4");
	await expect(page.getByTestId("shell-menu-prs-count")).toHaveText("1");

	// Under ao-demo: crew plan awaiting approval first, then question, CI failed, review, then running, then Show N more.
	const childIds = await page
		.locator('[data-project-children="ao-demo"] > * > :is([data-crew-job-group], [data-session-row])')
		.evaluateAll((els) =>
			els.map((el) => el.getAttribute("data-crew-job-group") ?? el.getAttribute("data-session-row")),
		);
	expect(childIds).toEqual(["job-1", "s-ask", "s-fail", "s-review", "s-run-1", "s-idle-1"]);
	await expect(page.locator('[data-session-row="s-ask"] [data-shell-status="input"]')).toBeVisible();
	await expect(page.locator('[data-session-row="s-fail"] [data-shell-status="ci-failed"]')).toBeVisible();
	await expect(page.locator('[data-session-row="s-review"] [data-shell-status="review"]')).toBeVisible();
	await expect(page.locator('[data-session-row="s-run-1"] [data-shell-status="working"]')).toBeVisible();
	await expect(page.locator('[data-project-children="ao-demo"]').getByRole("button", { name: "Show 2 more" })).toBeVisible();

	// Clicking project row opens Board without collapsing its live sessions.
	await page.locator('[data-project-open="ao-demo"]').click();
	await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	await expect(page.locator('[data-project-children="ao-demo"]')).toBeVisible();

	// Chevron alone folds and unfolds without changing the route.
	await page.locator('[data-project-chevron="ao-demo"]').click();
	await expect(page.locator('[data-project-children="ao-demo"]')).toHaveCount(0);
	await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	await page.locator('[data-project-chevron="ao-demo"]').click();
	await expect(page.locator('[data-project-children="ao-demo"]')).toBeVisible();

	// Visiting a project tab is remembered when clicking the project row again.
	await page.goto("/#/projects/ao-demo/settings");
	await expect(page.getByTestId("shell-project-settings")).toBeVisible();
	await page.getByTestId("shell-menu-home").click();
	await expect(page).toHaveURL(/#\/$/);
	await page.locator('[data-project-open="ao-demo"]').click();
	await expect(page).toHaveURL(/#\/projects\/ao-demo\/settings$/);

	// Right-click session row opens the session menu and Archive asks first.
	const runRow = page.locator('[data-session-row="s-run-1"]');
	await runRow.locator("button").first().click({ button: "right" });
	await page.getByRole("menuitem", { name: /^Archive/ }).click();
	const confirmDialog = page.getByRole("dialog");
	await expect(confirmDialog).toBeVisible();
	await confirmDialog.getByRole("button", { name: "Cancel" }).click();
	await expect(confirmDialog).toBeHidden();
	await expect(runRow).toBeVisible();

	// Quick sessions section uses VOCABULARY wording and shows Archive row.
	const quickSection = page.getByTestId("shell-sessions-section");
	await expect(quickSection).toContainText("Quick sessions");
	await expect(quickSection.getByRole("button", { name: "New quick session" })).toBeVisible();
	await expect(page.getByTestId("shell-quick-archive")).toBeVisible();
});

test("first run omits the Archive row and empty project placeholder", async ({ page }) => {
	test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
	await installFakeAgent(page, { workers: [] });
	await page.addInitScript(() => {
		localStorage.setItem("ao.shell", "1");
		const fake = (window as unknown as { __aoFakeAgent?: { snapshot?: () => unknown[] } }).__aoFakeAgent;
		if (fake) fake.snapshot = () => [];
	});

	await page.goto("/#/");
	await expect(page.getByTestId("shell-home-first-run")).toBeVisible({ timeout: 15_000 });
	await expect(page.getByTestId("shell-quick-archive")).toHaveCount(0);
	await expect(page.getByTestId("shell-add-project-empty")).toHaveCount(0);
	await expect(page.getByTestId("shell-strip-running")).toContainText("sessions 0 running");
	await expect(page.getByTestId("shell-strip-needs-you")).toHaveCount(0);
});

test("strip mirrors sidebar counts, omits agents figure, opens command bar, and holds the one bell across every screen", async ({ page }) => {
	test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
	await setupSidebarAndStrip(page);
	await page.goto("/#/");
	await expect(page.getByTestId("shell-strip")).toBeVisible({ timeout: 15_000 });

	const strip = page.getByTestId("shell-strip");
	await expect(page.getByTestId("shell-strip-live")).toHaveText("live");
	await expect(page.getByTestId("shell-strip-running")).toHaveText("sessions 1 running");
	// Both counts grow while the page loads, so read them again until they have settled on the same one.
	await expect(async () => {
		const sidebarNeedsText = await page.getByTestId("shell-menu-needs-count").textContent();
		await expect(page.getByTestId("shell-strip-needs-you")).toHaveText(`needs you ${sidebarNeedsText?.trim()}`, { timeout: 1_000 });
	}).toPass({ timeout: 10_000 });
	expect((await strip.textContent())?.toLowerCase()).not.toContain("agent");

	// Bell badge inside the strip equals unread notification count (3).
	const stripBell = page.locator('[data-testid="shell-strip-bell"] [data-telemetry-id="topbar.notifications"]');
	await expect(stripBell).toBeVisible();
	await expect(stripBell).toContainText("3");

	// Clicking the strip search field opens the command bar.
	await page.getByTestId("shell-strip-search").click();
	const paletteInput = page.locator('input[placeholder*="Search"], input[aria-label*="Search"], [cmdk-input]').first();
	await expect(paletteInput).toBeVisible({ timeout: 5_000 });
	await page.keyboard.press("Escape");
	await expect(paletteInput).toBeHidden();

	// Strip and single bell persist across every routed screen (including Studio, Map, Project Settings, and Settings).
	for (const route of [
		"/#/needs-you",
		"/#/plans",
		"/#/pull-requests",
		"/#/projects/ao-demo",
		"/#/projects/ao-demo/sessions/s-run-1",
		"/#/projects/ao-demo/map",
		"/#/projects/ao-demo/studio",
		"/#/projects/ao-demo/settings",
		"/#/settings",
	]) {
		await page.goto(route);
		await expect(strip, `Strip must stay visible on ${route}`).toBeVisible({ timeout: 15_000 });
		await expect(
			page.locator('[data-telemetry-id="topbar.notifications"]'),
			`Exactly one bell must render on ${route}`,
		).toHaveCount(1);
		await expect(
			page.locator('[data-testid="shell-strip-bell"] [data-telemetry-id="topbar.notifications"]'),
			`Bell must live inside ShellStrip on ${route}`,
		).toHaveCount(1);
	}
});

test("keeps upstream sidebar and PageTopbar bell when shell is off", async ({ page }) => {
	test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");
	await installFakeAgent(page, {
		projectId: "ao-demo",
		projectName: "ao-demo",
		workers: [{ id: "w-1", title: "Fix login redirect", mode: "chat", activity: "idle" }],
	});

	await page.goto("/#/projects/ao-demo");
	await expect(page.getByTestId("shell-strip")).toHaveCount(0);
	await expect(page.locator('[data-shell-sidebar="true"]')).toHaveCount(0);
	await expect(
		page.locator('[data-testid="panel-topbar-controls"] [data-telemetry-id="topbar.notifications"]'),
	).toHaveCount(1);
});
