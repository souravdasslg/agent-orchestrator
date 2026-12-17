import { expect, test } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";
import { openInspector } from "../support/open-inspector";

test.use({ viewport: { width: 1440, height: 900 } });

test.describe("fork shell route landings", () => {
	test("lands on Needs you, Archive, Search, and Project settings routes when shell is enabled", async ({ page }) => {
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
		const inspector = await openInspector(page);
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

	test("keeps upstream redirects and project settings modal shim when shell is off", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");
		await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });

		for (const path of ["/#/needs-you", "/#/archive", "/#/search?q=login"]) {
			await page.goto(path);
			await expect(page).toHaveURL(/#\/$/);
		}

		await page.goto("/#/projects/ao-demo/settings");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
		await expect(page.getByTestId("shell-project-settings")).toHaveCount(0);
	});
});
