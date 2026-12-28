import { expect, test, type Page } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";
import { openInspector } from "../support/open-inspector";
import { openDetailsPanel } from "./open-details";

test.use({ viewport: { width: 1440, height: 900 } });

const FAILING_PR_URL = "https://github.com/org/ao-demo/pull/142";

function makeFailingPrPayload() {
	return {
		prs: [
			{
				number: 142,
				title: "Fix login redirect",
				state: "open",
				provider: "github",
				repo: "org/ao-demo",
				url: FAILING_PR_URL,
				htmlUrl: FAILING_PR_URL,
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
					checks: [
						{ name: "e2e (chromium)", status: "failed", url: "https://github.com/org/ao-demo/actions/runs/7" },
						{ name: "e2e (webkit)", status: "in_progress", url: "https://github.com/org/ao-demo/actions/runs/6" },
						{ name: "lint", status: "passed", url: "https://github.com/org/ao-demo/actions/runs/1" },
						{ name: "typecheck", status: "passed", url: "https://github.com/org/ao-demo/actions/runs/2" },
						{ name: "unit (node 22)", status: "passed" },
						{ name: "build", status: "passed" },
						{ name: "CodeQL", status: "passed" },
					],
					failingChecks: [
						{
							name: "e2e (chromium)",
							status: "failed",
							conclusion: "failure",
							url: "https://github.com/org/ao-demo/actions/runs/7",
						},
					],
				},
				review: {
					decision: "review_required",
					reviews: [],
					hasUnresolvedHumanComments: false,
					unresolvedBy: [],
				},
				mergeability: {
					prUrl: FAILING_PR_URL,
					state: "blocked",
					reasons: ["checks"],
				},
			},
		],
		linkedPrs: [],
	};
}

async function setupDetailsAndCommandFixture(page: Page, options: { shell?: boolean } = {}) {
	const shell = options.shell ?? true;
	await page.addInitScript((enableShell) => {
		localStorage.setItem("ao.shell", enableShell ? "1" : "0");
		localStorage.setItem("ao.crew", "1");
		localStorage.setItem("ao.plans", "1");
		localStorage.setItem("ao.sidebar.expanded-projects", JSON.stringify({ "ao-demo": true }));
	}, shell);

	await installFakeAgent(page, {
		projectId: "ao-demo",
		projectName: "ao-demo",
		expandProject: true,
		workers: [
			{
				id: "ao-demo-work",
				title: "Fix login redirect",
				status: "working",
				activity: "active",
				branch: "fix/login-redirect",
			},
			{
				id: "ao-demo-nopr",
				title: "Tidy settings copy",
				status: "working",
				activity: "active",
				branch: "fix/settings-copy",
			},
		],
	});

	await page.route("**/api/v1/sessions/ao-demo-work/pr", (route) =>
		route.fulfill({ json: makeFailingPrPayload() }),
	);
	await page.route("**/api/v1/sessions/ao-demo-work/pr/details*", (route) =>
		route.fulfill({ json: makeFailingPrPayload() }),
	);
	await page.route("**/api/v1/sessions/ao-demo-nopr/pr", (route) =>
		route.fulfill({ json: { prs: [], linkedPrs: [] } }),
	);
	await page.route("**/api/v1/sessions/search*", (route) =>
		route.fulfill({ json: { results: [] } }),
	);
	await page.route("**/api/v1/sessions/search/status*", (route) =>
		route.fulfill({ json: { state: "ready", pendingSources: 0 } }),
	);
	await page.route("**/api/v1/chat/search*", (route) =>
		route.fulfill({ json: { results: [] } }),
	);
}

test.describe("Details panel and Command bar", () => {
	test("Details panel shows ordered labelled tabs, red failing dot on Checks, collapsible folds, Fix failing checks toggle, and PR link", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await setupDetailsAndCommandFixture(page, { shell: true });

		await page.goto("/#/projects/ao-demo/sessions/ao-demo-work");
		const inspector = await openDetailsPanel(page);

		await expect(inspector.getByRole("complementary", { name: "Details" })).toBeVisible();
		await expect(inspector.getByTestId("details-topbar")).toBeVisible();
		const tabLabels = await inspector.locator('[data-shell-details-tab="true"]').allTextContents();
		expect(tabLabels.map((s) => s.trim())).toEqual([
			"Summary",
			"Files",
			"Checks",
			"Reviews",
			"Browser",
			"Pull request",
		]);
		await expect(inspector.getByTestId("details-checks-failed-dot")).toBeVisible();
		await expect(inspector.getByRole("button", { name: "Add panel" })).toContainText("Add panel");

		await inspector.getByRole("tab", { name: /Checks/ }).click();
		const checksTab = inspector.getByTestId("details-checks-tab");
		await expect(checksTab).toBeVisible();
		await expect(checksTab.getByTestId("details-checks-banner")).toContainText("Checks failed");
		await expect(checksTab.getByTestId("details-checks-banner")).toContainText("merge blocked");
		await expect(checksTab.getByTestId("details-checks-tally")).toHaveText("5 of 7 passed");
		await expect(checksTab.getByTestId("details-checks-failed-list")).toContainText("e2e (chromium)");
		await expect(checksTab.getByTestId("checks-fold-inProgress")).toContainText("e2e (webkit)");

		const passedFold = checksTab.getByTestId("checks-fold-passed");
		await expect(passedFold.getByText("lint")).toHaveCount(0);
		await passedFold.getByRole("button", { name: "5 passed" }).click();
		await expect(passedFold.getByText("lint")).toBeVisible();

		const autoFixSwitch = checksTab.getByRole("switch", { name: "Fix failing checks" });
		await expect(autoFixSwitch).toHaveAttribute("aria-checked", "true");
		await expect(checksTab.getByText("sent to this session")).toBeVisible();
		await autoFixSwitch.click();
		await expect(autoFixSwitch).toHaveAttribute("aria-checked", "false");
		await expect(checksTab.getByText("sent to this session")).toHaveCount(0);

		await checksTab.getByTestId("details-checks-open-pr").click();
		await expect(inspector.getByTestId("details-checks-tab")).toHaveCount(0);
		await expect(inspector.getByRole("tab", { name: "Pull request" })).toHaveAttribute("aria-selected", "true");

		// Session without a PR hides Checks and Pull request tabs.
		await page.goto("/#/projects/ao-demo/sessions/ao-demo-nopr");
		await expect(page.getByTestId("shell-session-header").getByRole("heading")).toHaveText("Tidy settings copy");
		const noPrInspector = await openDetailsPanel(page);
		await expect(noPrInspector.getByTestId("details-topbar")).toBeVisible();
		await expect(noPrInspector.getByRole("tab", { name: /Checks/ })).toHaveCount(0);
		await expect(noPrInspector.getByRole("tab", { name: "Pull request" })).toHaveCount(0);
	});

	test("Command bar shows Recent sessions and Go to on empty query, opens ao-demo on Enter, and opens Search results on Cmd+Enter", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await setupDetailsAndCommandFixture(page, { shell: true });
		const mod = process.platform === "darwin" ? "Meta" : "Control";

		await page.goto("/#/");
		await expect(page.locator("main").first()).toBeVisible({ timeout: 15_000 });
		await page.keyboard.press(`${mod}+k`);

		const dialog = page.getByRole("dialog", { name: "Command bar" });
		await expect(dialog).toBeVisible();
		const input = dialog.getByPlaceholder("Search sessions, projects and commands");
		await expect(input).toBeFocused();

		await expect(dialog.getByText("Recent sessions", { exact: true })).toBeVisible();
		await expect(dialog.getByText("Go to", { exact: true })).toBeVisible();
		for (const place of ["Home", "Needs you", "Plans", "Pull requests", "Automations", "Artifacts", "Archive", "Settings"]) {
			await expect(dialog.getByRole("option", { name: new RegExp(`^${place}`) })).toBeVisible();
		}
		const dialogText = (await dialog.textContent()) ?? "";
		expect(dialogText).not.toMatch(/\b(Needs attention|Command palette|Orchestrator|Dashboard|Inspector)\b/);

		// Type "demo", Enter opens ao-demo.
		await input.fill("demo");
		await expect(dialog.getByText("In ao-demo", { exact: true })).toBeVisible();
		await expect(dialog.getByRole("option", { name: /ao-demo/ }).first()).toBeVisible();
		await input.press("Enter");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		// Cmd+K, type "login", Cmd+Enter opens Search results page.
		await page.keyboard.press(`${mod}+k`);
		const dialog2 = page.getByRole("dialog", { name: "Command bar" });
		await expect(dialog2).toBeVisible();
		const input2 = dialog2.getByPlaceholder("Search sessions, projects and commands");
		await input2.fill("login");
		await input2.press(`${mod}+Enter`);
		await expect(page).toHaveURL(/#\/search\?q=login$/);
		await expect(page.getByTestId("shell-search")).toHaveAttribute("data-search-query", "login");

		// Cmd+K navigates to Needs you and Project settings.
		await page.keyboard.press(`${mod}+k`);
		const dialog3 = page.getByRole("dialog", { name: "Command bar" });
		const input3 = dialog3.getByPlaceholder("Search sessions, projects and commands");
		await input3.fill("needs you");
		await input3.press("Enter");
		await expect(page).toHaveURL(/#\/needs-you$/);
		await expect(page.getByTestId("shell-needs-you")).toBeVisible();
	});

	test("preserves upstream Inspector and Command palette chrome when shell is disabled", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");
		await setupDetailsAndCommandFixture(page, { shell: false });
		const mod = process.platform === "darwin" ? "Meta" : "Control";

		await page.goto("/#/projects/ao-demo/sessions/ao-demo-work");
		const inspector = await openInspector(page);
		await expect(inspector.getByRole("complementary", { name: "Session inspector" })).toBeVisible();
		await expect(inspector.getByTestId("details-topbar")).toHaveCount(0);
		await expect(inspector.getByRole("tab", { name: /Checks/ })).toHaveCount(0);

		await page.keyboard.press(`${mod}+k`);
		await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
		await expect(page.getByRole("dialog", { name: "Command bar" })).toHaveCount(0);
	});
});
