import { expect, test, type Page } from "@playwright/test";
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
		await expect(page.getByText("Filtered to All projects")).toBeVisible();

		await page.goto("/#/archive?project=ao-demo");
		await expect(page).toHaveURL(/#\/archive\?project=ao-demo$/);
		await expect(page.getByTestId("shell-archive")).toHaveAttribute("data-archive-project", "ao-demo");
		await expect(page.getByText("Filtered to ao-demo")).toBeVisible();

		await page.goto("/#/sessions");
		await expect(page).toHaveURL(/#\/archive\?project=__standalone__$/);
		await expect(page.getByTestId("shell-archive")).toHaveAttribute("data-archive-project", "__standalone__");
		await expect(page.getByText("Filtered to Quick sessions")).toBeVisible();

		await page.goto("/#/search?q=login");
		await expect(page).toHaveURL(/#\/search\?q=login$/);
		await expect(page.getByTestId("shell-search")).toHaveAttribute("data-search-query", "login");
		await expect(page.getByText("Results for login")).toBeVisible();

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
		await expect(page.getByText("Filtered to ao-demo")).toBeVisible();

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
		await expect(page.getByText("Filtered to Quick sessions")).toBeVisible();

		// Strip Needs you count -> Needs you page.
		await page.getByTestId("shell-strip-needs-you").click();
		await expect(page).toHaveURL(/#\/needs-you$/);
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
		await projInput.press("Enter");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		// Command bar Archive inside project lands filtered to that project.
		await page.keyboard.press(`${mod}+k`);
		const cmdArchive = page.getByRole("dialog", { name: "Command bar" });
		const archiveInput = cmdArchive.getByPlaceholder("Search sessions, projects and commands");
		await archiveInput.fill("Archive");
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
	});
});
