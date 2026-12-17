import { expect, test, type Page } from "@playwright/test";
import { PlansFake } from "../../src/renderer/lib/plans/plans-fake";
import { loadCodemapFixtures } from "../support/codemap";
import { installFakeAgent } from "../support/fake-bridge";

async function openDetailsPanel(page: Page) {
	const toggle = page.getByTestId("session-header-details-toggle");
	await expect(toggle).toBeVisible({ timeout: 15_000 });
	if ((await toggle.getAttribute("aria-pressed")) !== "true") {
		await toggle.click();
	}
	const inspector = page.locator("#inspector");
	await expect(inspector).toBeVisible({ timeout: 15_000 });
	return inspector;
}

test.use({ viewport: { width: 1440, height: 900 } });

test.describe("fork shell route landings", () => {
	test("lands on Needs you, Archive, Search, and Project settings routes when shell is enabled", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => localStorage.setItem("ao.shell", "1"));
		await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });

		await page.goto("/#/needs-you");
		await expect(page).toHaveURL(/#\/needs-you$/);
		await expect(page.getByTestId("shell-needs-you")).toBeVisible();
		await expect(page.getByRole("heading", { name: "Needs you" })).toBeVisible();

		await page.goto("/#/archive");
		await expect(page).toHaveURL(/#\/archive$/);
		await expect(page.getByTestId("shell-archive")).toBeVisible();
		await expect(page.getByTestId("archive-readout")).toContainText("All projects");

		await page.goto("/#/archive?project=ao-demo");
		await expect(page).toHaveURL(/#\/archive\?project=ao-demo$/);
		await expect(page.getByTestId("shell-archive")).toHaveAttribute("data-archive-project", "ao-demo");
		await expect(page.getByTestId("archive-readout")).toContainText("ao-demo");

		await page.goto("/#/sessions");
		await expect(page).toHaveURL(/#\/archive\?project=__standalone__$/);
		await expect(page.getByTestId("shell-archive")).toHaveAttribute("data-archive-project", "__standalone__");
		await expect(page.getByTestId("archive-readout")).toContainText("Quick sessions");

		await page.goto("/#/search?q=login");
		await expect(page).toHaveURL(/#\/search\?q=login$/);
		await expect(page.getByTestId("shell-search")).toHaveAttribute("data-search-query", "login");
		await expect(page.getByTestId("search-results-input")).toHaveValue("login");

		await page.goto("/#/projects/ao-demo/settings");
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/settings$/);
		await expect(page.getByTestId("shell-project-settings")).toBeVisible();
		await expect(page.getByRole("heading", { name: "ao-demo" })).toBeVisible();
	});

	test("exposes fork navigation and project tab shortcuts in the shortcut sheet", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => localStorage.setItem("ao.shell", "1"));
		await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });

		await page.goto("/#/needs-you");
		await expect(page.getByTestId("shell-needs-you")).toBeVisible();

		const mod = process.platform === "darwin" ? "Meta" : "Control";
		await page.keyboard.press(`${mod}+/`);
		const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
		await expect(dialog).toBeVisible();
		for (const label of ["Home", "Needs you", "Plans", "Board", "Map", "Studio", "Crew", "Project settings"]) {
			await expect(dialog.getByText(label, { exact: true })).toBeVisible();
		}
	});

	test("lands via Go-to shortcuts, bare ? shortcut sheet to Settings > Shortcuts, and Command bar quick-switch", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.plans", "1");
		});
		await installFakeAgent(page, {
			projectId: "ao-demo",
			projectName: "ao-demo",
			workers: [
				{
					id: "ao-demo-work",
					title: "Fix login redirect",
					status: "working",
					activity: "active",
					branch: "fix/login-redirect",
				},
			],
		});
		await page.route("**/api/v1/sessions/search*", (route) => route.fulfill({ json: { results: [] } }));
		await page.route("**/api/v1/sessions/search/status*", (route) =>
			route.fulfill({ json: { state: "ready", pendingSources: 0 } }),
		);
		await page.route("**/api/v1/chat/search*", (route) => route.fulfill({ json: { results: [] } }));

		const mod = process.platform === "darwin" ? "Meta" : "Control";
		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });

		// Mod+Shift+J -> Needs you page.
		await page.keyboard.press(`${mod}+Shift+J`);
		await expect(page).toHaveURL(/#\/needs-you$/);
		await expect(page.getByTestId("shell-needs-you")).toBeVisible();

		// Mod+Shift+0 -> Home.
		await page.keyboard.press(`${mod}+Shift+0`);
		await expect(page).toHaveURL(/#\/$/);
		await expect(page.getByTestId("shell-home")).toBeVisible();

		// Plans shortcut -> Plans page.
		await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+L" : "Control+Alt+Shift+L");
		await expect(page).toHaveURL(/#\/plans/);

		// Bare ? -> Shortcut sheet -> Customize -> Settings > Shortcuts -> Esc returns to Plans.
		await page.keyboard.press("?");
		const sheet = page.getByTestId("fork-shortcuts-dialog");
		await expect(sheet).toBeVisible();
		await sheet.getByRole("button", { name: "Customize" }).click();
		await expect(page.locator('[data-section="keyboard-shortcuts"]')).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/plans/);

		// Empty Command bar quick-switch -> Enter lands on top recent session.
		await page.keyboard.press(`${mod}+k`);
		await expect(page.getByRole("dialog", { name: "Command bar" })).toBeVisible();
		await page.keyboard.press("Enter");
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/(crew\?job=job-1|sessions\/ao-demo-work)/);
	});

	test("navigates from sidebar and strip entries to their exact destinations", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await installFakeAgent(page, {
			projectId: "ao-demo",
			projectName: "ao-demo",
			expandProject: true,
			workers: [
				{ id: "ao-demo-work", title: "Fix login redirect", status: "working", activity: "active" },
				{ id: "ao-demo-ask", title: "Confirm retry limit", status: "needs_input", activity: "waiting_input" },
			],
		});
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew.autoplay", "0");
			localStorage.setItem("ao.sidebar.expanded-projects", JSON.stringify({ "ao-demo": true }));
		});
		await page.route("**/api/v1/projects/ao-demo", (route) =>
			route.fulfill({
				json: {
					status: "ok",
					project: { id: "ao-demo", name: "ao-demo", path: "/repos/ao-demo", kind: "single_repo", defaultBranch: "main", config: {} },
				},
			}),
		);

		await page.goto("/#/");
		await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });

		// Needs you row -> Needs you page, and row lights.
		await page.getByTestId("shell-menu-needs").click();
		await expect(page).toHaveURL(/#\/needs-you$/);
		await expect(page.getByTestId("shell-menu-needs")).toHaveAttribute("data-active", "true");

		// Pull requests row -> Pull requests page, and row lights.
		await page.getByTestId("shell-menu-prs").click();
		await expect(page).toHaveURL(/#\/pull-requests$/);
		await expect(page.getByTestId("shell-menu-prs")).toHaveAttribute("data-active", "true");

		// Search results page lights the Search row.
		await page.goto("/#/search?q=login");
		await expect(page.getByTestId("shell-menu-search")).toHaveAttribute("data-active", "true");

		// Project row -> Board tab by default.
		await page.locator('[data-project-open="ao-demo"]').click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
		await expect(page.locator('[data-project-open="ao-demo"]')).toHaveAttribute("data-active", "true");

		// Project menu Archive -> Archive filtered to ao-demo.
		await page.locator('[data-project-row="ao-demo"] [data-project-open="ao-demo"]').click({ button: "right" });
		await page.getByRole("menuitem", { name: /^Archive/ }).click();
		await expect(page).toHaveURL(/#\/archive\?project=ao-demo$/);
		await expect(page.getByTestId("archive-readout")).toContainText("ao-demo");

		// Session row -> Session page (session row lights, project row does not).
		await page.locator('[data-session-row="ao-demo-work"] button').first().click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-work$/);
		await expect(page.locator('[data-session-row="ao-demo-work"] button').first()).toHaveAttribute("data-active", "true");
		await expect(page.locator('[data-project-open="ao-demo"]')).not.toHaveAttribute("data-active", "true");

		// Crew session row -> Crew session room.
		await page.locator('[data-crew-job-open="job-1"]').click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\?job=job-1$/);
		await expect(page.getByTestId("crew-room")).toBeVisible();

		// Crew member row -> Crew session page with that member selected.
		await page.locator('[data-crew-member-row="job-1:captain"] button').click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\?job=job-1&member=captain$/);
		await expect(page.getByTestId("crew-room")).toHaveAttribute("data-selected-member", "captain");
		await expect(page.locator('[data-crew-member-row="job-1:captain"]')).toHaveAttribute("data-active", "true");

		// Quick sessions Archive -> Archive filtered to Quick sessions.
		await page.getByTestId("shell-quick-archive").click();
		await expect(page).toHaveURL(/#\/archive\?project=__standalone__$/);
		await expect(page.getByTestId("archive-readout")).toContainText("Quick sessions");

		// Strip Needs you count -> Needs you page.
		await page.getByTestId("shell-strip-needs-you").click();
		await expect(page).toHaveURL(/#\/needs-you$/);
		await expect(page.getByTestId("needs-you-open-card")).toBeVisible();

		// Esc from Needs you returns to Archive, then Cmd/Ctrl+Shift+J opens Needs you with first item open.
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/archive\?project=__standalone__$/);

		const mod = process.platform === "darwin" ? "Meta" : "Control";
		await page.keyboard.press(`${mod}+Shift+J`);
		await expect(page).toHaveURL(/#\/needs-you$/);
		await expect(page.getByTestId("needs-you-open-card")).toBeVisible();
	});

	test("lands from Board session card, crew card, and Archive footer", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.crew.autoplay", "0");
		});
		await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });
		await page.addInitScript(() => {
			const now = "2026-12-10T10:00:00.000Z";
			const agent = window.__aoFakeAgent;
			if (!agent) return;
			agent.snapshot = () => [
				{
					id: "ao-demo",
					name: "ao-demo",
					kind: "single_repo",
					path: "/repos/ao-demo",
					type: "main",
					orchestratorAgent: "claude-code",
					sessions: [
						{
							id: "ao-demo-work",
							workspaceId: "ao-demo",
							workspaceName: "ao-demo",
							title: "Fix login redirect",
							provider: "claude-code",
							kind: "worker",
							mode: "chat",
							branch: "fix/login-redirect",
							status: "working",
							kanbanColumn: "building",
							activity: { state: "active", lastActivityAt: now },
							createdAt: now,
							updatedAt: now,
							prs: [],
						},
						{
							id: "ao-demo-archived",
							workspaceId: "ao-demo",
							workspaceName: "ao-demo",
							title: "Legacy cleanup",
							provider: "claude-code",
							kind: "worker",
							mode: "chat",
							branch: "chore/legacy",
							status: "terminated",
							isTerminated: true,
							kanbanColumn: "archive",
							createdAt: now,
							updatedAt: now,
							prs: [],
						},
					],
				},
			];
		});
		await page.route("**/api/v1/sessions/ao-demo-work/**", (route) => {
			if (route.request().url().endsWith("/conversation")) {
				return route.fulfill({
					json: {
						conversationId: "conv-board-landing",
						sessionId: "ao-demo-work",
						harness: "claude-code",
						mode: "chat",
						controller: "ready",
						settings: {},
						oldestSequence: 1,
						latestSequence: 1,
						hasMoreBefore: false,
						turns: [],
						messages: [],
						activities: [],
					},
				});
			}
			return route.fulfill({ json: {} });
		});

		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });

		// Board session card -> Session page.
		await page.getByRole("region", { name: "Working sessions" }).getByText("Fix login redirect").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-work$/);

		// Back to board via session breadcrumb.
		await page.getByTestId("session-crumb-parent").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		// Board crew card -> Crew session page.
		await page.getByRole("region", { name: "Your turn sessions" }).getByText("Dark mode for the editor").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\?job=job-1$/);

		// Back to board via crew session breadcrumb.
		await page.getByTestId("session-crumb-parent").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		// Board footer Archive -> Archive filtered to ao-demo.
		await page.getByRole("button", { name: "Archive, 1" }).click();
		await expect(page).toHaveURL(/#\/archive\?project=ao-demo$/);
		await expect(page.getByTestId("shell-archive")).toHaveAttribute("data-archive-project", "ao-demo");
		await expect(page.getByTestId("archive-readout")).toContainText("ao-demo");
	});

	test("lands from Command bar onto sessions, projects, Search results, Archive, and Details Checks to Pull request", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.plans", "1");
		});
		await installFakeAgent(page, {
			projectId: "ao-demo",
			projectName: "ao-demo",
			workers: [
				{
					id: "ao-demo-work",
					title: "Fix login redirect",
					status: "working",
					activity: "active",
					branch: "fix/login-redirect",
				},
			],
		});
		await page.route("**/api/v1/sessions/ao-demo-work/pr", (route) =>
			route.fulfill({
				json: {
					prs: [
						{
							number: 142,
							title: "Fix login redirect",
							state: "open",
							provider: "github",
							repo: "org/ao-demo",
							url: "https://github.com/org/ao-demo/pull/142",
							htmlUrl: "https://github.com/org/ao-demo/pull/142",
							author: "alice",
							headSha: "abc123",
							sourceBranch: "fix/login-redirect",
							targetBranch: "main",
							additions: 12,
							deletions: 3,
							changedFiles: 2,
							commitCount: 2,
							updatedAt: "2026-12-17T10:00:00Z",
							detailsObservedAt: "2026-12-17T10:00:00Z",
							ci: {
								state: "failing",
								autoInjectCI: true,
								checks: [{ name: "e2e (chromium)", status: "failed" }],
								failingChecks: [{ name: "e2e (chromium)", status: "failed", conclusion: "failure" }],
							},
							review: { decision: "review_required", reviews: [], hasUnresolvedHumanComments: false, unresolvedBy: [] },
							mergeability: {
								prUrl: "https://github.com/org/ao-demo/pull/142",
								state: "blocked",
								reasons: ["checks"],
							},
						},
					],
					linkedPrs: [],
				},
			}),
		);
		await page.route("**/api/v1/sessions/search*", (route) => route.fulfill({ json: { results: [] } }));
		await page.route("**/api/v1/sessions/search/status*", (route) =>
			route.fulfill({ json: { state: "ready", pendingSources: 0 } }),
		);
		await page.route("**/api/v1/chat/search*", (route) => route.fulfill({ json: { results: [] } }));

		const mod = process.platform === "darwin" ? "Meta" : "Control";
		await page.goto("/#/");
		await expect(page.locator("main").first()).toBeVisible({ timeout: 15_000 });

		// Command bar session result lands on the session page.
		await page.keyboard.press(`${mod}+k`);
		const cmdBar = page.getByRole("dialog", { name: "Command bar" });
		await expect(cmdBar).toBeVisible();
		const input = cmdBar.getByPlaceholder("Search sessions, projects and commands");
		await input.fill("Fix login redirect");
		await expect(cmdBar.getByRole("option", { name: /^Fix login redirect/ }).first()).toHaveAttribute("aria-selected", "true");
		await input.press("Enter");
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-work$/);

		// Details Checks tab lands on Pull request tab.
		const inspector = await openDetailsPanel(page);
		await inspector.getByRole("tab", { name: /Checks/ }).click();
		await expect(inspector.getByTestId("details-checks-tab")).toBeVisible();
		await inspector.getByTestId("details-checks-open-pr").click();
		await expect(inspector.getByRole("tab", { name: "Pull request" })).toHaveAttribute("aria-selected", "true");

		// Command bar project result lands on the project Board.
		await page.keyboard.press(`${mod}+k`);
		const cmdProj = page.getByRole("dialog", { name: "Command bar" });
		const projInput = cmdProj.getByPlaceholder("Search sessions, projects and commands");
		await projInput.fill("demo");
		await expect(cmdProj.getByRole("option", { name: /^ao-demo/ }).first()).toHaveAttribute("aria-selected", "true");
		await projInput.press("Enter");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		// Command bar Archive inside project lands filtered to that project.
		await page.keyboard.press(`${mod}+k`);
		const cmdArchive = page.getByRole("dialog", { name: "Command bar" });
		const archiveInput = cmdArchive.getByPlaceholder("Search sessions, projects and commands");
		await archiveInput.fill("Archive");
		await expect(cmdArchive.getByRole("option", { name: /^Archive/ }).first()).toHaveAttribute("aria-selected", "true");
		await archiveInput.press("Enter");
		await expect(page).toHaveURL(/#\/archive\?project=ao-demo$/);
		await expect(page.getByTestId("shell-archive")).toHaveAttribute("data-archive-project", "ao-demo");

		// Command bar Show all results (Cmd+Enter) lands on Search results.
		await page.keyboard.press(`${mod}+k`);
		const cmdSearch = page.getByRole("dialog", { name: "Command bar" });
		const searchInput = cmdSearch.getByPlaceholder("Search sessions, projects and commands");
		await searchInput.fill("redirect");
		await searchInput.press(`${mod}+Enter`);
		await expect(page).toHaveURL(/#\/search\?q=redirect$/);
	});

	test("navigates across project tabs and lands back on Board from session breadcrumb", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.crew.autoplay", "0");
		});
		await installFakeAgent(page, {
			projectId: "ao-demo",
			projectName: "ao-demo",
			workers: [
				{
					id: "ao-demo-1",
					title: "Fix login redirect",
					mode: "chat",
					provider: "claude-code",
					branch: "fix/login-redirect",
					status: "working",
					activity: "active",
				},
			],
		});
		const codemap = loadCodemapFixtures("ao-demo");
		await page.route("**/api/v1/projects/ao-demo/codemap**", (route) => {
			if (route.request().url().includes("/events")) {
				return route.fulfill({ status: 200, headers: { "content-type": "text/event-stream" }, body: "" });
			}
			return route.fulfill({ json: codemap.overview });
		});
		await page.route("**/api/v1/sessions/ao-demo-1/**", (route) => {
			const pathname = new URL(route.request().url()).pathname;
			if (pathname.endsWith("/conversation") && route.request().method() === "GET") {
				return route.fulfill({
					json: {
						conversationId: "conv-1",
						sessionId: "ao-demo-1",
						harness: "claude-code",
						mode: "chat",
						controller: "ready",
						settings: { model: "opus-5.5" },
						oldestSequence: 1,
						latestSequence: 1,
						hasMoreBefore: false,
						turns: [],
						messages: [],
						activities: [],
					},
				});
			}
			if (pathname.endsWith("/interface-transition")) {
				return route.fulfill({ json: { supported: true, targetMode: "tui" } });
			}
			return route.fulfill({ json: {} });
		});

		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });

		await page.getByTestId("project-tab-map").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/map$/);
		await expect(page.getByTestId("shell-project-header")).toHaveAttribute("data-project-header-compact", "true");

		await page.getByTestId("project-tab-studio").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/studio$/);
		await expect(page.getByTestId("shell-project-header")).toHaveAttribute("data-project-header-compact", "true");

		await page.getByTestId("project-tab-crew").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\/manage$/);
		await expect(page.getByTestId("shell-project-header")).toBeVisible();

		await page.getByTestId("project-tab-settings").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/settings$/);
		await expect(page.getByTestId("shell-project-header")).toBeVisible();

		await page.goto("/#/projects/ao-demo/sessions/ao-demo-1");
		await expect(page.getByTestId("shell-session-header")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("session-crumb-parent")).toHaveText("ao-demo");
		await expect(page.getByTestId("session-crumb-current")).toHaveText("Fix login redirect");

		await page.getByTestId("session-crumb-parent").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
		await expect(page.getByTestId("project-tab-board")).toHaveAttribute("aria-selected", "true");
	});

	test("lands Home from a Quick sessions breadcrumb", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
		});
		await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });
		await page.addInitScript(() => {
			const agent = window.__aoFakeAgent;
			if (!agent) return;
			const orig = agent.snapshot.bind(agent);
			agent.snapshot = () => [
				...orig(),
				{
					id: "__standalone__",
					name: "Sessions",
					kind: "standalone",
					path: "",
					type: "standalone",
					sessions: [
						{
							id: "quick-1",
							workspaceId: "__standalone__",
							workspaceName: "Sessions",
							title: "Draft release notes",
							provider: "claude-code",
							kind: "worker",
							mode: "chat",
							status: "idle",
							createdAt: "2026-12-10T09:00:00Z",
							updatedAt: "2026-12-10T09:40:00Z",
							prs: [],
						},
					],
				},
			];
		});
		await page.route("**/api/v1/sessions/quick-1/**", (route) => {
			if (route.request().url().endsWith("/conversation")) {
				return route.fulfill({
					json: {
						conversationId: "conv-q1",
						sessionId: "quick-1",
						harness: "claude-code",
						mode: "chat",
						controller: "ready",
						settings: {},
						oldestSequence: 1,
						latestSequence: 1,
						hasMoreBefore: false,
						turns: [],
						messages: [],
						activities: [],
					},
				});
			}
			return route.fulfill({ json: {} });
		});

		await page.goto("/#/sessions/quick-1");
		await expect(page.getByTestId("shell-session-header")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("session-crumb-parent")).toHaveText("Quick sessions");
		await expect(page.getByTestId("session-crumb-current")).toHaveText("Draft release notes");

		await page.getByTestId("session-crumb-parent").click();
		await expect(page).toHaveURL(/#\/$/);
	});

	test("lands from Home rows onto sessions, crew sessions, and Quick session", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.crew.autoplay", "0");
		});
		await installFakeAgent(page, {
			projectId: "ao-demo",
			projectName: "ao-demo",
			workers: [
				{
					id: "ao-demo-work",
					title: "Fix login redirect",
					mode: "chat",
					provider: "claude-code",
					status: "working",
					activity: "active",
				},
				{
					id: "ao-demo-ask",
					title: "Confirm retry limit",
					mode: "chat",
					provider: "claude-code",
					status: "needs_input",
					activity: "waiting_input",
				},
			],
		});
		await page.route("**/api/v1/sessions/**", (route) => {
			const pathname = new URL(route.request().url()).pathname;
			if (pathname.endsWith("/conversation")) {
				return route.fulfill({
					json: {
						conversationId: "conv-home",
						sessionId: "ao-demo-work",
						harness: "claude-code",
						mode: "chat",
						controller: "ready",
						settings: {},
						oldestSequence: 1,
						latestSequence: 1,
						hasMoreBefore: false,
						turns: [],
						messages: [],
						activities: [],
					},
				});
			}
			return route.fulfill({ json: { models: [], selected: {}, skills: [], files: [], truncated: false } });
		});

		await page.goto("/#/");
		await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });

		// Home Needs you Answer row -> session page.
		await page.getByTestId("shell-home-needs-you").getByRole("button", { name: "Answer" }).click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-ask$/);

		// Home Running row -> session page.
		await page.getByTestId("shell-menu-home").click();
		await expect(page.getByTestId("shell-home")).toBeVisible();
		await page.getByTestId("shell-home-running").locator('[data-running-row="session:ao-demo-work"]').click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-work$/);

		// Home Needs you Review plan -> crew session page.
		await page.getByTestId("shell-menu-home").click();
		await page.getByTestId("shell-home-needs-you").getByRole("button", { name: "Review plan" }).click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\?job=/);
		await expect(page.getByTestId("crew-room")).toBeVisible();

		// Home Quick session tile -> New session page.
		await page.getByTestId("shell-menu-home").click();
		await page.getByTestId("shell-home-start-quick").click();
		await expect(page).toHaveURL(/#\/new/);
	});

	test("lands from First run into New project and Quick session", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.crew.autoplay", "0");
		});
		await installFakeAgent(page, { workers: [] });
		await page.addInitScript(() => {
			const fake = window.__aoFakeAgent as { snapshot?: () => unknown[] } | undefined;
			if (fake) fake.snapshot = () => [];
		});

		await page.goto("/#/");
		await expect(page.getByTestId("shell-home-first-run")).toBeVisible({ timeout: 15_000 });
		await page.getByTestId("shell-home-start-clone").click();
		await expect(page.getByRole("dialog")).toBeVisible({ timeout: 10_000 });
		await page.keyboard.press("Escape");

		await page.getByTestId("shell-home-start-quick").click();
		await expect(page).toHaveURL(/#\/new/);
	});

	test("lands across New session, Crew session, member chat, and Crew tab destinations", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", expandProject: true, workers: [] });
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.crew.autoplay", "0");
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

		// Board -> New session -> breadcrumb returns to Board.
		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });
		await page.getByTestId("project-header-new-session").click();
		await expect(page).toHaveURL(/#\/new\?project=ao-demo/);
		await expect(page.getByTestId("new-session-header")).toBeVisible();
		await page.getByTestId("session-crumb-parent").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		// Board -> New session -> Esc returns to Board.
		await page.getByTestId("project-header-new-session").click();
		await expect(page).toHaveURL(/#\/new\?project=ao-demo/);
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		// Home "Review plan" -> Crew session waiting for approval.
		await page.goto("/#/");
		await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });
		await page.getByRole("button", { name: "Review plan" }).first().click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\?job=/);
		await expect(page.getByTestId("crew-room")).toBeVisible();

		// Details Crew member row -> Crew session with that member selected.
		await page.getByTestId("crew-panel").locator('[data-crew-seat="captain"]').click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\?job=.*&member=captain/);
		await expect(page.getByTestId("crew-member-chat-bar")).toBeVisible();

		// Crew session Details link -> project Crew tab.
		await page.getByTestId("crew-panel-open-crew-tab").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\/manage$/);

		// Crew session breadcrumb -> project Board tab.
		await page.goto("/#/projects/ao-demo/crew");
		await expect(page.getByTestId("crew-room")).toBeVisible();
		await page.getByTestId("shell-session-header").getByTestId("session-crumb-parent").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	});

	test("keeps an auto-archived session on screen with Restore and Back to board landings", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.sidebar.expanded-projects", JSON.stringify({ "ao-demo": true }));
		});
		await installFakeAgent(page, {
			projectId: "ao-demo",
			projectName: "ao-demo",
			expandProject: true,
			workers: [
				{
					id: "ao-demo-merge",
					title: "Fix login redirect",
					mode: "chat",
					provider: "claude-code",
					branch: "fix/login-redirect",
					status: "working",
					activity: "active",
				},
			],
		});
		await page.addInitScript(() => {
			const agent = window.__aoFakeAgent as unknown as {
				snapshot: () => Array<{ id: string; sessions: Array<Record<string, unknown>> }>;
				setStatus: (id: string, status: string, activity?: string) => void;
				archiveNow?: () => void;
			};
			let archived = false;
			const orig = agent.snapshot.bind(agent);
			agent.snapshot = () => {
				const workspaces = orig();
				for (const ws of workspaces) {
					for (const sess of ws.sessions) {
						if (sess.id !== "ao-demo-merge") continue;
						sess.terminateOnPrMerge = true;
						if (archived) {
							sess.isTerminated = true;
							sess.status = "terminated";
							sess.kanbanColumn = "archive";
							sess.activity = { state: "exited", lastActivityAt: "2026-12-17T10:03:00.000Z" };
							sess.updatedAt = "2026-12-17T10:03:00.000Z";
							sess.prs = [
								{
									number: 142,
									url: "https://github.com/org/ao-demo/pull/142",
									state: "merged",
									ci: "passing",
									review: "approved",
									mergeability: "clean",
									reviewComments: false,
									updatedAt: "2026-12-17T10:03:00.000Z",
								},
							];
						}
					}
				}
				return workspaces;
			};
			agent.archiveNow = () => {
				archived = true;
				agent.setStatus("ao-demo-merge", "terminated", "exited");
			};
		});
		await page.route("**/api/v1/sessions/ao-demo-merge/**", (route) => {
			const pathname = new URL(route.request().url()).pathname;
			if (pathname.endsWith("/conversation")) {
				return route.fulfill({
					json: {
						conversationId: "conv-merge",
						sessionId: "ao-demo-merge",
						harness: "claude-code",
						mode: "chat",
						controller: "ready",
						settings: {},
						oldestSequence: 1,
						latestSequence: 1,
						hasMoreBefore: false,
						turns: [],
						messages: [],
						activities: [],
					},
				});
			}
			return route.fulfill({ json: {} });
		});

		await page.goto("/#/projects/ao-demo/sessions/ao-demo-merge");
		await expect(page.getByTestId("shell-session-header")).toBeVisible({ timeout: 15_000 });
		await page.evaluate(() => {
			(window.__aoFakeAgent as unknown as { archiveNow?: () => void })?.archiveNow?.();
		});
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-merge$/);
		await expect(page.getByTestId("session-archived-banner")).toBeVisible({ timeout: 10_000 });
		await expect(page.getByTestId("session-archived-banner-message")).toHaveText("Archived when #142 merged");
		await expect(page.getByTestId("session-archived-restore")).toBeVisible();
		await page.getByTestId("session-archived-back-to-board").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	});

	test("lands on filtered Archive from every entry point and on Search results from Command bar", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		const mod = process.platform === "darwin" ? "Meta" : "Control";
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.crew.autoplay", "0");
			localStorage.setItem("ao.sidebar.expanded-projects", JSON.stringify({ "ao-demo": true }));
		});
		await installFakeAgent(page, {
			projectId: "ao-demo",
			projectName: "ao-demo",
			expandProject: true,
			workers: [
				{
					id: "ao-demo-live",
					title: "Add CSV export",
					mode: "chat",
					provider: "codex",
					branch: "feat/csv-export",
					status: "working",
					activity: "active",
				},
				{
					id: "ao-demo-archived",
					title: "Rename billing tables",
					mode: "chat",
					provider: "claude-code",
					branch: "chore/rename-tables",
					status: "terminated",
					activity: "exited",
				},
			],
		});
		await page.addInitScript(() => {
			const agent = window.__aoFakeAgent as unknown as {
				snapshot: () => Array<{ id: string; name: string; path: string; kind?: string; standaloneAgent?: boolean; sessions: Array<Record<string, unknown>> }>;
			};
			const orig = agent.snapshot.bind(agent);
			agent.snapshot = () => {
				const workspaces = orig();
				for (const ws of workspaces) {
					for (const sess of ws.sessions) {
						if (sess.id === "ao-demo-archived") {
							sess.isTerminated = true;
							sess.status = "terminated";
							sess.kanbanColumn = "archive";
						}
					}
				}
				workspaces.push({
					id: "__standalone__",
					name: "Quick sessions",
					path: "",
					kind: "standalone",
					standaloneAgent: true,
					sessions: [
						{
							id: "quick-archived",
							workspaceId: "__standalone__",
							workspaceName: "Quick sessions",
							title: "Draft release notes",
							provider: "claude-code",
							kind: "worker",
							mode: "chat",
							status: "terminated",
							isTerminated: true,
							kanbanColumn: "archive",
							createdAt: "2026-12-15T10:00:00.000Z",
							updatedAt: "2026-12-16T10:00:00.000Z",
							prs: [],
						},
					],
				});
				return workspaces;
			};
		});
		await page.route("**/api/v1/search/sessions**", (route) =>
			route.fulfill({
				json: {
					coverage: { state: "ready", indexedDocs: 2, indexedSources: 1, pendingSources: 0, unavailableSources: 0, unsupportedSources: 0 },
					group: "session",
					limit: 50,
					offset: 0,
					query: "csv",
					results: [],
					sort: "relevance",
					total: 0,
				},
			}),
		);
		await page.route("**/api/v1/search/index-status**", (route) =>
			route.fulfill({
				json: {
					coverage: { state: "ready", indexedDocs: 2, indexedSources: 1, pendingSources: 0, unavailableSources: 0, unsupportedSources: 0 },
				},
			}),
		);
		await page.route("**/api/v1/conversations/search**", (route) => route.fulfill({ json: { results: [] } }));
		await page.route("**/api/v1/sessions/**", (route) => {
			if (route.request().url().endsWith("/conversation")) {
				return route.fulfill({
					json: {
						conversationId: "conv-live",
						sessionId: "ao-demo-live",
						harness: "codex",
						mode: "chat",
						controller: "ready",
						settings: {},
						oldestSequence: 1,
						latestSequence: 1,
						hasMoreBefore: false,
						turns: [],
						messages: [],
						activities: [],
					},
				});
			}
			return route.fulfill({ json: { results: [] } });
		});

		// Board footer Archive -> /archive?project=ao-demo; Esc returns to board.
		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("board-archive-button")).toBeVisible({ timeout: 15_000 });
		await page.getByTestId("board-archive-button").click();
		await expect(page).toHaveURL(/#\/archive\?project=ao-demo$/);
		await expect(page.getByTestId("archive-card-ao-demo-archived")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		// Project context menu Archive -> /archive?project=ao-demo.
		await page.locator('[data-project-open="ao-demo"]').click({ button: "right" });
		await page.getByRole("menuitem", { name: /^Archive/ }).click();
		await expect(page).toHaveURL(/#\/archive\?project=ao-demo$/);

		// Quick sessions Archive -> /archive?project=__standalone__.
		await page.getByTestId("shell-quick-archive").click();
		await expect(page).toHaveURL(/#\/archive\?project=__standalone__$/);
		await expect(page.getByTestId("archive-card-quick-archived")).toBeVisible();

		// Command bar Cmd+Enter -> /search?q=csv, clicking session lands on session page.
		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });
		await page.keyboard.press(`${mod}+k`);
		const dialog = page.getByRole("dialog", { name: "Command bar" });
		const input = dialog.getByPlaceholder("Search sessions, projects and commands");
		await input.fill("csv");
		await input.press(`${mod}+Enter`);
		await expect(page).toHaveURL(/#\/search\?q=csv$/);
		await expect(page.getByTestId("shell-menu-search")).toHaveAttribute("data-active", "true");
		await page.locator('[data-search-row="session:ao-demo-live"]').click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-live$/);
	});

	test("returns to the originating session or board on Settings close and Escape, and resolves search hits", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => localStorage.setItem("ao.shell", "1"));
		await installFakeAgent(page, {
			projectId: "ao-demo",
			projectName: "ao-demo",
			workers: [
				{
					id: "ao-demo-work",
					title: "Fix login redirect",
					mode: "chat",
					provider: "claude-code",
					branch: "fix/login-redirect",
					status: "working",
					activity: "active",
				},
			],
		});
		await page.route("**/api/v1/sessions/ao-demo-work/**", (route) => {
			if (route.request().url().endsWith("/conversation")) {
				return route.fulfill({
					json: {
						conversationId: "conv-settings-landing",
						sessionId: "ao-demo-work",
						harness: "claude-code",
						mode: "chat",
						controller: "ready",
						settings: {},
						oldestSequence: 1,
						latestSequence: 1,
						hasMoreBefore: false,
						turns: [],
						messages: [],
						activities: [],
					},
				});
			}
			return route.fulfill({ json: {} });
		});

		// Session -> Settings -> Esc lands back on the exact session.
		await page.goto("/#/projects/ao-demo/sessions/ao-demo-work");
		await expect(page.getByTestId("shell-session-header")).toBeVisible({ timeout: 15_000 });
		await page.locator('[data-telemetry-id="sidebar.settings"]').click();
		await expect(page.getByTestId("fork-settings-section-appearance")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByTestId("fork-settings-section-appearance")).toHaveCount(0);
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-work$/);

		// Board -> Settings -> search "send" -> Sessions and chat -> Back to Builder HQ -> Board.
		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });
		await page.locator('[data-telemetry-id="sidebar.settings"]').click();
		const search = page.getByTestId("fork-settings-search");
		await search.fill("send");
		await expect(page.getByTestId("fork-settings-search-results")).toBeVisible();
		await search.press("Enter");
		await expect(page.getByTestId("fork-settings-section-sessions")).toBeVisible();
		await page.getByTestId("fork-settings-back").click();
		await expect(page.getByTestId("fork-settings-section-sessions")).toHaveCount(0);
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	});

	test("lands from notifications onto sessions, session Details Pull request tab, and Needs you", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
		});
		await installFakeAgent(page, {
			projectId: "ao-demo",
			projectName: "ao-demo",
			expandProject: true,
			workers: [
				{
					id: "ao-demo-ask",
					title: "Confirm retry limit",
					mode: "chat",
					provider: "claude-code",
					status: "needs_input",
					activity: "waiting_input",
				},
				{
					id: "ao-demo-pr",
					title: "Bump Go to 1.27",
					mode: "chat",
					provider: "claude-code",
					status: "mergeable",
					activity: "idle",
				},
			],
		});
		await page.addInitScript(() => {
			const agent = window.__aoFakeAgent as unknown as {
				snapshot: () => Array<{ id: string; sessions: Array<Record<string, unknown>> }>;
			};
			const orig = agent.snapshot.bind(agent);
			agent.snapshot = () => {
				const workspaces = orig();
				for (const ws of workspaces) {
					for (const sess of ws.sessions) {
						if (sess.id === "ao-demo-pr") {
							sess.prs = [{ number: 205, url: "https://github.com/org/ao-demo/pull/205", state: "open", ci: "passing", review: "approved", mergeability: "clean" }];
						}
					}
				}
				return workspaces;
			};
		});
		const nowIso = new Date().toISOString();
		await page.route("**/api/v1/notifications/stream*", (route) =>
			route.fulfill({ status: 200, headers: { "content-type": "text/event-stream" }, body: "" }),
		);
		await page.route("**/api/v1/notifications/read*", (route) => route.fulfill({ json: { updated: 2 } }));
		await page.route("**/api/v1/notifications*", (route) =>
			route.fulfill({
				json: {
					notifications: [
						{
							id: "land-ask",
							sessionId: "ao-demo-ask",
							projectId: "ao-demo",
							prUrl: "",
							type: "needs_input",
							title: "Confirm retry limit needs you",
							body: "Asked you a question",
							status: "unread",
							createdAt: nowIso,
							target: { kind: "session", sessionId: "ao-demo-ask" },
						},
						{
							id: "land-pr",
							sessionId: "ao-demo-pr",
							projectId: "ao-demo",
							prUrl: "https://github.com/org/ao-demo/pull/205",
							type: "ready_to_merge",
							title: "Bump Go to 1.27 · PR #205",
							body: "Ready to merge",
							status: "unread",
							createdAt: nowIso,
							target: { kind: "pr", sessionId: "ao-demo-pr", prUrl: "https://github.com/org/ao-demo/pull/205" },
						},
					],
					unreadCount: 2,
					nextCursor: "",
				},
			}),
		);
		await page.route("**/api/v1/sessions/ao-demo-pr/pr", (route) =>
			route.fulfill({
				json: {
					prs: [
						{
							number: 205,
							title: "Bump Go to 1.27",
							state: "open",
							provider: "github",
							repo: "org/ao-demo",
							url: "https://github.com/org/ao-demo/pull/205",
							htmlUrl: "https://github.com/org/ao-demo/pull/205",
							author: "alice",
							headSha: "abc123",
							sourceBranch: "chore/bump-go",
							targetBranch: "main",
							additions: 10,
							deletions: 2,
							changedFiles: 1,
							commitCount: 1,
							updatedAt: nowIso,
							detailsObservedAt: nowIso,
							ci: { state: "passing", autoInjectCI: true, checks: [], failingChecks: [] },
							review: { decision: "approved", reviews: [], hasUnresolvedHumanComments: false, unresolvedBy: [] },
							mergeability: { prUrl: "https://github.com/org/ao-demo/pull/205", state: "mergeable", reasons: [] },
						},
					],
					linkedPrs: [],
				},
			}),
		);
		await page.route("**/api/v1/sessions/*/conversation*", (route) =>
			route.fulfill({
				json: {
					conversationId: "conv-land",
					sessionId: "ao-demo-ask",
					harness: "claude-code",
					mode: "chat",
					controller: "ready",
					settings: {},
					oldestSequence: 1,
					latestSequence: 1,
					hasMoreBefore: false,
					turns: [],
					messages: [],
					activities: [],
				},
			}),
		);

		await page.goto("/#/");
		await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });

		const bell = page.getByTestId("shell-strip-bell").getByRole("button");
		// Session notification -> session page.
		await bell.click();
		await page.getByTestId("shell-notifications-popover").getByText("Confirm retry limit needs you").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-ask$/);

		// PR notification -> session page with Details Pull request tab selected.
		await bell.click();
		await page.getByTestId("shell-notifications-popover").getByText("Bump Go to 1.27 · PR #205").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-pr$/);
		const inspector = page.locator("#inspector");
		await expect(inspector).toBeVisible({ timeout: 15_000 });
		await expect(inspector.getByRole("tab", { name: "Pull request" })).toHaveAttribute("aria-selected", "true");

		// Notifications footer -> Needs you page.
		await bell.click();
		await page.getByTestId("shell-notifications-needs-you").click();
		await expect(page).toHaveURL(/#\/needs-you$/);
	});

	test("lands across Plans, Pull requests, Automations, Artifacts, and Usage with Esc return", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		const plansFake = new PlansFake();
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.plans", "1");
			localStorage.setItem("ao.crew.autoplay", "0");
		});
		await installFakeAgent(page, {
			projectId: "ao-demo",
			projectName: "ao-demo",
			expandProject: true,
			workers: [],
		});
		await page.addInitScript(() => {
			const fake = window.__aoFakeAgent as unknown as { snapshot: () => unknown[] };
			if (!fake) return;
			fake.snapshot = () => [
				{
					id: "ao-demo",
					name: "ao-demo",
					path: "/repos/ao-demo",
					kind: "single_repo",
					type: "main",
					orchestratorAgent: "claude-code",
					sessions: [
						{
							id: "ao-demo-pr",
							workspaceId: "ao-demo",
							workspaceName: "ao-demo",
							title: "Tidy the settings page",
							provider: "claude-code",
							kind: "worker",
							mode: "chat",
							branch: "refactor/settings-copy",
							status: "review_pending",
							displayStatus: "Awaiting review",
							kanbanColumn: "needs_review",
							createdAt: "2026-12-17T09:00:00Z",
							updatedAt: "2026-12-17T09:30:00Z",
							prs: [
								{
									number: 207,
									url: "https://github.com/org/ao-demo/pull/207",
									state: "open",
									ci: "passing",
									review: "none",
									mergeability: "mergeable",
									reviewComments: false,
									updatedAt: "2026-12-17T09:30:00Z",
								},
							],
							artifacts: [],
						},
					],
				},
			];
		});
		await page.route("**/api/v1/plans**", async (route) => {
			const url = new URL(route.request().url());
			if (url.pathname === "/api/v1/plans") {
				const plans = await plansFake.list({
					projectId: url.searchParams.get("project") ?? undefined,
					older: url.searchParams.get("older") === "1",
					source: url.searchParams.get("source") === "ao" ? "ao" : "all",
				});
				return route.fulfill({ json: { plans } });
			}
			if (url.pathname.endsWith("/events")) return route.abort();
			const planId = decodeURIComponent(url.pathname.split("/api/v1/plans/")[1] ?? "");
			try {
				return route.fulfill({ json: await plansFake.get(planId) });
			} catch {
				return route.fulfill({ status: 404, json: {} });
			}
		});
		await page.route("**/api/v1/automations**", (route) => route.fulfill({ json: { automations: [] } }));
		await page.route("**/api/v1/artifacts/kept**", (route) => route.fulfill({ json: { kept: [] } }));
		await page.route("**/api/v1/agents/accounts**", (route) =>
			route.fulfill({
				json: {
					accounts: [
						{
							id: "claude-sub",
							provider: "claude",
							kind: "subscription",
							signedIn: true,
							loggedIn: true,
							default: true,
							plan: "max",
							limits: {
								fetchedAt: "2026-12-17T09:50:00Z",
								windows: [
									{
										id: "five_hour",
										label: "Session",
										usedPercent: 48,
										resetsAt: "2026-12-17T12:10:00Z",
										durationMinutes: 300,
									},
								],
							},
						},
					],
				},
			}),
		);
		await page.route("**/api/v1/usage/report**", (route) =>
			route.fulfill({
				json: {
					days: 1,
					resolution: "hour",
					timeZone: "UTC",
					since: "2026-12-16T11:00:00Z",
					until: "2026-12-17T11:00:00Z",
					periods: ["2026-12-17T09:00"],
					rows: [],
					sessions: [],
				},
			}),
		);
		await page.route("**/api/v1/sessions/ao-demo-pr/**", (route) => {
			if (route.request().url().endsWith("/conversation")) {
				return route.fulfill({
					json: {
						conversationId: "conv-pr",
						sessionId: "ao-demo-pr",
						harness: "claude-code",
						mode: "chat",
						controller: "ready",
						settings: {},
						oldestSequence: 1,
						latestSequence: 1,
						hasMoreBefore: false,
						turns: [],
						messages: [],
						activities: [],
					},
				});
			}
			return route.fulfill({ json: {} });
		});

		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });

		// Board -> Plans -> Esc -> Board.
		await page.getByTestId("shell-menu-plans").click();
		await expect(page).toHaveURL(/#\/plans$/);
		await expect(page.getByTestId("plans-page")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		// Board -> Pull requests -> PR row -> session -> Esc -> Pull requests -> Esc -> Board.
		await page.getByTestId("shell-menu-prs").click();
		await expect(page).toHaveURL(/#\/pull-requests$/);
		await page.getByTestId("pull-requests-view").getByRole("button", { name: "Tidy the settings page" }).click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-pr$/);
		await expect(page.getByTestId("shell-session-header")).toBeVisible({ timeout: 10_000 });
		await page.getByTestId("shell-session-header").click();
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/pull-requests$/);
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		// Board -> Automations -> Esc -> Board.
		await page.getByTestId("shell-menu-automations").click();
		await expect(page).toHaveURL(/#\/automations$/);
		await expect(page.getByTestId("automations-readout")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		// Board -> Artifacts -> Esc -> Board.
		await page.getByTestId("shell-menu-artifacts").click();
		await expect(page).toHaveURL(/#\/artifacts$/);
		await expect(page.getByTestId("artifacts-readout")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		// Board -> footer Usage meter -> Usage -> Esc -> Board.
		await page.getByTestId("shell-usage-meter").click();
		await expect(page).toHaveURL(/#\/usage$/);
		await expect(page.getByTestId("usage-readout")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	});

	test("lands on Crew and Project Settings tabs via project menu, cross-tab links, and Esc", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.crew.autoplay", "0");
		});
		await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", expandProject: true, workers: [] });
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
						config: { worker: { agent: "claude-code" }, orchestrator: { agent: "claude-code" } },
					},
				},
			}),
		);
		await page.route("**/api/v1/agents/readiness*", (route) =>
			route.fulfill({
				json: {
					status: "ok",
					agents: [
						{
							id: "claude-code",
							name: "Claude Code",
							installation: { state: "installed" },
							authentication: { state: "authorized" },
						},
					],
				},
			}),
		);

		// Project menu Crew -> Crew tab (not a crew session).
		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });
		await page.getByTestId("project-header-menu-trigger").click();
		await page.getByRole("menuitem", { name: "Crew" }).click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\/manage$/);
		await expect(page.getByTestId("crew-manage-page")).toBeVisible();

		// Crew > Rules -> Open Settings > Agents -> Project Settings tab on Agents.
		await page.getByTestId("crew-manage-tab-rules").click();
		await page.getByTestId("crew-rules-open-settings-agents").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/settings$/);
		await expect(page.getByTestId("shell-project-settings")).toBeVisible();
		await expect(page.getByTestId("project-settings-section-agents")).toHaveAttribute("aria-selected", "true");

		// Project Settings > Agents -> Crew rules link -> Crew tab on Rules.
		await page.getByTestId("project-settings-crew-rules-link").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\/manage$/);
		await expect(page.getByTestId("crew-manage-tab-rules")).toHaveAttribute("aria-selected", "true");

		// Project menu Project settings -> Settings tab, then Esc returns to previous page.
		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("shell-project-header")).toBeVisible();
		await page.getByTestId("project-header-menu-trigger").click();
		await page.getByRole("menuitem", { name: "Project settings" }).click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/settings$/);
		await expect(page.getByTestId("shell-project-settings")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	});

	test("lands across Map and Studio project menu items, Pop out, Open crew session, last-tab memory, and Escape", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		const projectId = "ao-demo";
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.crew.autoplay", "0");
			const mapCalls: string[] = [];
			const studioCalls: string[] = [];
			(window as unknown as Record<string, unknown>).__landingMapCalls = mapCalls;
			(window as unknown as Record<string, unknown>).__landingStudioCalls = studioCalls;
			(window as unknown as Record<string, unknown>).aoMap = {
				popOut: async (id: string) => {
					mapCalls.push(id);
				},
				dockBack: async () => undefined,
				focus: async () => undefined,
				setKeepOnTop: async () => undefined,
				state: async () => ({ projectId: null, keepOnTop: false }),
				onChange: () => () => undefined,
				onDockedBack: () => () => undefined,
				openFile: async () => undefined,
				openRoom: async () => undefined,
				onShowRoom: () => () => undefined,
			};
			(window as unknown as Record<string, unknown>).aoStudio = {
				popOut: async (id: string) => {
					studioCalls.push(id);
				},
				dockBack: async () => undefined,
				focus: async () => undefined,
				setKeepOnTop: async () => undefined,
				state: async () => ({ projectId: null, keepOnTop: false }),
				onChange: () => () => undefined,
				onDockedBack: () => () => undefined,
				openRoom: async () => undefined,
				onShowRoom: () => () => undefined,
				openSession: async () => undefined,
				onShowSession: () => () => undefined,
			};
		});
		await installFakeAgent(page, { projectId, projectName: projectId, expandProject: true, workers: [] });
		const codemap = loadCodemapFixtures(projectId);
		await page.route(`**/api/v1/projects/${projectId}`, (route) =>
			route.fulfill({
				json: {
					project: {
						id: projectId,
						name: projectId,
						path: `/repos/${projectId}`,
						kind: "single_repo",
						defaultBranch: "main",
						config: {},
					},
				},
			}),
		);
		await page.route(`**/api/v1/projects/${projectId}/codemap**`, (route) => {
			if (route.request().url().includes("/events")) {
				return route.fulfill({ status: 200, headers: { "content-type": "text/event-stream" }, body: "" });
			}
			return route.fulfill({ json: codemap.overview });
		});

		await page.goto("/#/");
		await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });

		// Project menu -> Map lands on Map tab; Pop out keeps main window on Map.
		await page.locator('[data-project-row="ao-demo"] [data-project-open="ao-demo"]').click({ button: "right" });
		await page.getByRole("menuitem", { name: /^Map/ }).click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/map$/);
		await expect(page.getByTestId("map-overview-canvas")).toBeVisible();
		await page.getByTestId("map-pop-out").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/map$/);
		expect(
			await page.evaluate(() => (window as unknown as { __landingMapCalls?: string[] }).__landingMapCalls ?? []),
		).toEqual(["ao-demo"]);

		// Returning Home then clicking the project row opens the last used tab (Map).
		await page.getByTestId("shell-menu-home").click();
		await expect(page).toHaveURL(/#\/$/);
		await page.locator('[data-project-open="ao-demo"]').click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/map$/);

		// Project menu -> Studio lands on Studio tab; Pop out keeps main window on Studio.
		await page.locator('[data-project-row="ao-demo"] [data-project-open="ao-demo"]').click({ button: "right" });
		await page.getByRole("menuitem", { name: /^Studio/ }).click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/studio$/);
		await expect(page.getByTestId("studio")).toBeVisible();
		await page.getByTestId("studio-pop-out").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/studio$/);
		expect(
			await page.evaluate(() => (window as unknown as { __landingStudioCalls?: string[] }).__landingStudioCalls ?? []),
		).toEqual(["ao-demo"]);

		// Studio "Open crew session" lands on the crew session page, Back returns to Studio, Escape returns to Map.
		await page.getByTestId("studio-open-crew-session").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\?job=/);
		await expect(page.getByTestId("crew-room")).toBeVisible();

		await page.locator('[data-slot="titlebar-nav"] button[aria-label="Go back"]').click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/studio$/);

		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/map$/);
	});

	test("keeps upstream redirects, project settings modal shim, and upstream headers when shell is off", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");
		await installFakeAgent(page, {
			projectId: "ao-demo",
			projectName: "ao-demo",
			workers: [
				{
					id: "ao-demo-1",
					title: "Fix login redirect",
					mode: "chat",
					provider: "claude-code",
					branch: "fix/login-redirect",
					status: "working",
					activity: "active",
				},
			],
		});
		await page.route("**/api/v1/sessions/ao-demo-1/**", (route) => {
			if (route.request().url().endsWith("/conversation")) {
				return route.fulfill({
					json: {
						conversationId: "conv-1",
						sessionId: "ao-demo-1",
						harness: "claude-code",
						mode: "chat",
						controller: "ready",
						settings: {},
						oldestSequence: 1,
						latestSequence: 1,
						hasMoreBefore: false,
						turns: [],
						messages: [],
						activities: [],
					},
				});
			}
			return route.fulfill({ json: {} });
		});

		for (const path of ["/#/needs-you", "/#/archive", "/#/search?q=login"]) {
			await page.goto(path);
			await expect(page).toHaveURL(/#\/$/);
		}

		await page.goto("/#/projects/ao-demo/settings");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
		await expect(page.getByTestId("shell-project-settings")).toHaveCount(0);
		await expect(page.getByTestId("shell-project-header")).toHaveCount(0);
		await expect(page.getByTestId("board-topbar-label")).toBeVisible();

		await page.goto("/#/projects/ao-demo/sessions/ao-demo-1");
		await expect(page.getByTestId("session-detail")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("shell-session-header")).toHaveCount(0);
		await expect(page.getByTestId("session-crumb")).toHaveCount(0);

		await page.goto("/#/new?project=ao-demo");
		await expect(page.locator('[aria-label="Message the agent"]')).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("new-session-header")).toHaveCount(0);
		await expect(page.getByTestId("crew-who-works")).toHaveCount(0);

		await page.goto("/#/settings");
		await expect(page.getByTestId("settings-page")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("settings-page")).not.toHaveAttribute("data-fork-settings", "true");
		await expect(page.getByRole("button", { name: "General", exact: true })).toBeVisible();
	});
});
