import { expect, test, type Page } from "@playwright/test";
import { PlansFake } from "../../src/renderer/lib/plans/plans-fake";
import { installFakeAgent } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });

const NOW = "2026-12-17T10:00:00.000Z";

function makeHourlyPeriods(): string[] {
	return Array.from({ length: 24 }, (_, idx) => `2026-12-17T${String(idx).padStart(2, "0")}:00`);
}

async function setupListsFixture(page: Page, options: { shell: boolean }) {
	const plansFake = new PlansFake();
	const runNowCalls: string[] = [];
	const patchAutomationCalls: Array<{ id: string; body: Record<string, unknown> }> = [];

	await page.addInitScript(({ shellOn }) => {
		localStorage.setItem("ao.shell", shellOn ? "1" : "0");
		localStorage.setItem("ao.crew", shellOn ? "1" : "0");
		localStorage.setItem("ao.plans", shellOn ? "1" : "0");
		localStorage.setItem("ao.crew.autoplay", "0");
	}, { shellOn: options.shell });

	await installFakeAgent(page, {
		projectId: "ao-demo",
		projectName: "ao-demo",
		expandProject: true,
		workers: [],
	});

	await page.addInitScript(({ now }) => {
		const fake = window.__aoFakeAgent as unknown as {
			snapshot: () => unknown[];
		};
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
						id: "s-review",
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
						createdAt: now,
						updatedAt: "2026-12-17T09:08:00.000Z",
						prs: [
							{
								number: 207,
								url: "https://github.com/org/ao-demo/pull/207",
								state: "open",
								ci: "passing",
								review: "none",
								mergeability: "mergeable",
								reviewComments: false,
								updatedAt: "2026-12-17T09:08:00.000Z",
							},
						],
						outputType: "pr_artifact",
						artifactFiles: [
							{
								id: "art-1",
								kind: "markdown",
								name: "Login flow notes",
								path: "login-flow.md",
								size: 1200,
								updatedAt: "2026-12-17T09:58:00.000Z",
							},
							{
								id: "art-2",
								kind: "file",
								name: "CSV export sample",
								path: "export-sample.csv",
								size: 840,
								updatedAt: "2026-12-17T09:40:00.000Z",
							},
						],
					},
					{
						id: "s-ci-fail",
						workspaceId: "ao-demo",
						workspaceName: "ao-demo",
						title: "Cache user avatars",
						provider: "codex",
						kind: "worker",
						mode: "chat",
						branch: "feat/avatar-cache",
						status: "ci_failed",
						displayStatus: "CI failing",
						kanbanColumn: "needs_review",
						autoInjectCI: false,
						createdAt: now,
						updatedAt: "2026-12-17T09:26:00.000Z",
						prs: [
							{
								number: 209,
								url: "https://github.com/org/ao-demo/pull/209",
								state: "open",
								ci: "failing",
								failingChecks: [
									{ name: "unit", status: "failed", conclusion: "failure" },
									{ name: "lint", status: "failed", conclusion: "failure" },
								],
								review: "none",
								mergeability: "mergeable",
								reviewComments: false,
								updatedAt: "2026-12-17T09:26:00.000Z",
							},
						],
						artifacts: [],
					},
					{
						id: "s-ready",
						workspaceId: "ao-demo",
						workspaceName: "ao-demo",
						title: "Bump Go to 1.27",
						provider: "claude-code",
						kind: "worker",
						mode: "chat",
						branch: "chore/go-127",
						status: "approved",
						displayStatus: "Approved",
						kanbanColumn: "ready",
						createdAt: now,
						updatedAt: "2026-12-17T09:00:00.000Z",
						prs: [
							{
								number: 205,
								url: "https://github.com/org/ao-demo/pull/205",
								state: "open",
								ci: "passing",
								review: "approved",
								mergeability: "mergeable",
								reviewComments: false,
								updatedAt: "2026-12-17T09:00:00.000Z",
							},
						],
						artifacts: [],
					},
					{
						id: "s-merged",
						workspaceId: "ao-demo",
						workspaceName: "ao-demo",
						title: "Fix flaky upload test",
						provider: "claude-code",
						kind: "worker",
						mode: "chat",
						branch: "fix/upload-test",
						status: "merged",
						displayStatus: "Merged",
						kanbanColumn: "ready",
						createdAt: now,
						updatedAt: "2026-12-17T07:00:00.000Z",
						prs: [
							{
								number: 201,
								url: "https://github.com/org/ao-demo/pull/201",
								state: "merged",
								ci: "passing",
								review: "approved",
								mergeability: "mergeable",
								reviewComments: false,
								updatedAt: "2026-12-17T07:00:00.000Z",
							},
						],
						artifacts: [],
					},
				],
			},
		];
	}, { now: NOW });

	await page.route("**/api/v1/plans**", async (route) => {
		const url = new URL(route.request().url());
		if (url.pathname === "/api/v1/plans") {
			const project = url.searchParams.get("project") ?? undefined;
			const older = url.searchParams.get("older") === "1";
			const source = url.searchParams.get("source") === "ao" ? "ao" : "all";
			const plans = await plansFake.list({ projectId: project, older, source });
			await route.fulfill({ json: { plans } });
			return;
		}
		if (url.pathname.endsWith("/events")) {
			await route.abort();
			return;
		}
		const planId = decodeURIComponent(url.pathname.split("/api/v1/plans/")[1] ?? "");
		try {
			const detail = await plansFake.get(planId);
			await route.fulfill({ json: detail });
		} catch {
			await route.fulfill({ status: 404, json: { error: { code: "PLAN_NOT_FOUND", message: "Not found" } } });
		}
	});

	let automationsState = [
		{
			id: "auto-pr",
			projectId: "ao-demo",
			displayName: "Daily PR review",
			prompt: "Review open pull requests and leave notes",
			harness: "claude-code",
			timezone: "UTC",
			rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0;BYSECOND=0",
			trigger: "schedule",
			enabled: true,
			continueSession: false,
			createdAt: "2026-12-01T09:00:00Z",
			updatedAt: "2026-12-17T09:00:00Z",
			nextRunAt: "2026-12-18T09:00:00Z",
			latestRun: {
				id: "run-1",
				status: "completed",
				scheduledFor: "2026-12-17T09:00:00Z",
				startedAt: "2026-12-17T09:00:05Z",
				finishedAt: "2026-12-17T09:02:00Z",
			},
		},
		{
			id: "auto-deps",
			projectId: "ao-demo",
			displayName: "Bump dependencies",
			prompt: "Update minor versions and run tests",
			harness: "codex",
			timezone: "UTC",
			rrule: "FREQ=MONTHLY;BYMONTHDAY=1;BYHOUR=8;BYMINUTE=0;BYSECOND=0",
			trigger: "schedule",
			enabled: false,
			continueSession: false,
			createdAt: "2026-12-01T08:00:00Z",
			updatedAt: "2026-12-01T08:00:00Z",
		},
	];

	await page.route("**/api/v1/automations**", async (route) => {
		const url = new URL(route.request().url());
		const method = route.request().method();
		if (url.pathname === "/api/v1/automations" && method === "GET") {
			await route.fulfill({ json: { automations: automationsState } });
			return;
		}
		const runMatch = url.pathname.match(/^\/api\/v1\/automations\/([^/]+)\/run$/);
		if (runMatch && method === "POST") {
			runNowCalls.push(runMatch[1]!);
			await route.fulfill({ json: { status: "ok" } });
			return;
		}
		const runsMatch = url.pathname.match(/^\/api\/v1\/automations\/([^/]+)\/runs$/);
		if (runsMatch && method === "GET") {
			await route.fulfill({ json: { runs: [] } });
			return;
		}
		const patchMatch = url.pathname.match(/^\/api\/v1\/automations\/([^/]+)$/);
		if (patchMatch && method === "PATCH") {
			const id = patchMatch[1]!;
			const body = route.request().postDataJSON() as Record<string, unknown>;
			patchAutomationCalls.push({ id, body });
			automationsState = automationsState.map((item) => (item.id === id ? { ...item, ...body } : item));
			const updated = automationsState.find((item) => item.id === id);
			await route.fulfill({ json: { automation: updated } });
			return;
		}
		await route.fulfill({ json: {} });
	});

	await page.route("**/api/v1/artifacts/kept**", (route) => route.fulfill({ json: { kept: [] } }));
	await page.route("**/api/v1/agents/readiness**", (route) =>
		route.fulfill({
			json: {
				agents: [
					{
						id: "claude-code",
						label: "Claude Code",
						installation: { state: "installed", freshness: "fresh" },
						authentication: { state: "authorized", freshness: "fresh" },
						effectiveReadiness: "ready",
						usageCount: 3,
						lastUsedAt: null,
					},
				],
			},
		}),
	);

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
									usedPercent: 62,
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
				periods: makeHourlyPeriods(),
				rows: [
					{
						period: "2026-12-17T09:00",
						harness: "claude-code",
						model: "claude-opus-4-5",
						speed: "standard",
						events: 10,
						pricedEvents: 10,
						inputTokens: 1_500_000,
						cacheReadTokens: 6_000_000,
						cacheWriteTokens: 500_000,
						outputTokens: 600_000,
						inputCostNanos: 5_000_000_000,
						cacheReadCostNanos: 3_000_000_000,
						cacheWriteCostNanos: 2_000_000_000,
						outputCostNanos: 11_300_000_000,
						costNanos: 21_300_000_000,
						premiumNanos: 0,
						cacheSavingsNanos: 15_000_000_000,
					},
				],
				sessions: [
					{
						sessionId: "s-review",
						projectId: "ao-demo",
						harness: "claude-code",
						title: "Tidy the settings page",
						events: 10,
						pricedEvents: 10,
						tokens: 8_600_000,
						costNanos: 21_300_000_000,
						lastUsedAt: "2026-12-17T09:30:00Z",
					},
				],
			},
		}),
	);

	await page.route("**/api/v1/usage/prices**", (route) => route.fulfill({ json: { overrides: [] } }));
	await page.route("**/api/v1/sessions/**", (route) => {
		const pathname = new URL(route.request().url()).pathname;
		if (pathname.endsWith("/conversation")) {
			return route.fulfill({
				json: {
					conversationId: "conv-list",
					sessionId: "s-review",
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

	return { runNowCalls, patchAutomationCalls };
}

test.describe("Lists screens (Plans, Pull requests, Automations, Artifacts, Usage)", () => {
	test("renders Bridge Plans, Pull requests, Automations, Artifacts, and Usage with Esc navigation", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		const { runNowCalls, patchAutomationCalls } = await setupListsFixture(page, { shell: true });

		// Start on ao-demo Board so Esc back targets can be verified.
		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });

		// 1. Plans: grouped list, Bridge vocabulary, project filter, Esc -> Board.
		await page.getByTestId("shell-menu-plans").click();
		await expect(page).toHaveURL(/#\/plans$/);
		await expect(page.getByTestId("plans-page")).toBeVisible({ timeout: 10_000 });
		await expect(page.getByTestId("plans-group-waiting")).toBeVisible();
		await expect(page.getByTestId("plans-group-running")).toBeVisible();
		await expect(page.getByTestId("plans-group-finished")).toBeVisible();
		await expect(page.getByTestId("plans-project-filter")).toHaveText("All projects");
		await page.getByTestId("plan-row-crew.export-csv").click();
		await expect(page.getByTestId("plan-handoff-label")).toContainText("Captain handed over to Builder");
		await expect(page.getByTestId("plans-open-room")).toHaveText("Open crew session");
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		// 2. Pull requests: review count matches sidebar badge, filters, row click -> session, Esc -> Board.
		await expect(page.getByTestId("shell-menu-prs-count")).toHaveText("1");
		await page.getByTestId("shell-menu-prs").click();
		await expect(page).toHaveURL(/#\/pull-requests$/);
		await expect(page.getByTestId("prs-readout")).toContainText("1 waiting on your review");
		await expect(page.getByTestId("prs-readout")).toContainText("1 ready to merge");
		await expect(page.getByTestId("pull-request-list-row")).toHaveCount(4);
		await page.getByRole("tab", { name: /Merged/ }).click();
		await expect(page.getByTestId("pull-request-list-row")).toHaveCount(1);
		await page.getByRole("tab", { name: /All/ }).click();
		await page.getByTestId("pull-requests-view").getByRole("button", { name: "Tidy the settings page" }).click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/s-review$/);
		await expect(page.getByTestId("shell-session-header")).toBeVisible({ timeout: 10_000 });
		await page.getByTestId("shell-session-header").click();
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/pull-requests$/);
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		// 3. Automations: readout, inline switch, Run now from row, starter templates, Esc -> Board.
		await page.getByTestId("shell-menu-automations").click();
		await expect(page).toHaveURL(/#\/automations$/);
		await expect(page.getByTestId("automations-readout")).toContainText("1 enabled · 1 paused");
		await expect(page.getByTestId("automations-templates")).toBeVisible();
		const prAutoRow = page.locator('[data-automation-id="auto-pr"]');
		await prAutoRow.hover();
		await page.getByTestId("automation-run-now-auto-pr").click();
		await expect.poll(() => runNowCalls).toEqual(["auto-pr"]);
		await page.getByRole("switch", { name: "Disable Daily PR review" }).click();
		await expect.poll(() => patchAutomationCalls.length).toBeGreaterThanOrEqual(1);
		expect(patchAutomationCalls[0]).toEqual({ id: "auto-pr", body: { enabled: false } });
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		// 4. Artifacts: readout, Recently opened + Library, Cloud Share hidden, Esc -> Board.
		await page.getByTestId("shell-menu-artifacts").click();
		await expect(page).toHaveURL(/#\/artifacts$/);
		await expect(page.getByTestId("artifacts-readout")).toContainText("2 files · 1 project");
		await expect(page.getByTestId("artifacts-recent-section")).toBeVisible();
		await expect(page.getByTestId("artifacts-library-section")).toBeVisible();
		await expect(page.getByRole("button", { name: /Share/i })).toHaveCount(0);
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		// 5. Usage: one-page Limits + 24h Cost chart + Breakdown, Cloud hidden, Esc -> Board.
		await page.getByTestId("shell-usage-meter").click();
		await expect(page).toHaveURL(/#\/usage$/);
		await expect(page.getByTestId("usage-readout")).toContainText("$21.30");
		await expect(page.getByTestId("usage-limits-section")).toBeVisible();
		await expect(page.getByTestId("usage-cost-section")).toBeVisible();
		await expect(page.getByTestId("usage-breakdown-section")).toBeVisible();
		await expect(page.getByTestId("usage-chart-bar")).toHaveCount(24);
		await expect(page.getByRole("group", { name: "Where sessions ran" })).toHaveCount(0);
		await page.getByRole("button", { name: "Tokens" }).click();
		await expect(page.getByTestId("usage-big-total")).toContainText("8.6M");
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	});

	test("keeps upstream Pull requests, Automations, Artifacts, and Usage views intact when shell is off", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");
		await setupListsFixture(page, { shell: false });

		await page.goto("/#/pull-requests");
		await expect(page.getByTestId("pull-requests-view")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("prs-readout")).toHaveCount(0);

		await page.goto("/#/automations");
		await expect(page.getByRole("heading", { name: "Automations", level: 1 })).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("automations-readout")).toHaveCount(0);

		await page.goto("/#/artifacts");
		await expect(page.getByRole("heading", { name: "Artifacts", level: 1 })).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("artifacts-readout")).toHaveCount(0);

		await page.goto("/#/usage");
		await expect(page.getByRole("heading", { name: "Usage", level: 1 })).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("usage-readout")).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Spend", exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Limits", exact: true })).toBeVisible();
	});
});
