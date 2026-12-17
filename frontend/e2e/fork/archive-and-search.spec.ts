import { expect, test, type Page } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });

async function setupArchiveAndSearchFixture(
	page: Page,
	options: { shell?: boolean; backfilling?: boolean } = {},
) {
	const shell = options.shell ?? true;
	const backfilling = options.backfilling ?? false;

	await page.addInitScript(
		({ enableShell }) => {
			localStorage.setItem("ao.shell", enableShell ? "1" : "0");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.plans", "1");
			localStorage.setItem("ao.crew.autoplay", "0");
			localStorage.setItem("ao.sidebar.expanded-projects", JSON.stringify({ "ao-demo": true }));
		},
		{ enableShell: shell },
	);

	await installFakeAgent(page, {
		projectId: "ao-demo",
		projectName: "ao-demo",
		expandProject: true,
		workers: [
			{
				id: "ao-demo-csv",
				title: "Add CSV export",
				mode: "chat",
				provider: "codex",
				status: "working",
				activity: "active",
				branch: "feat/csv-export",
			},
			{
				id: "ao-demo-arch-1",
				title: "Rename billing tables",
				mode: "chat",
				provider: "claude-code",
				status: "terminated",
				activity: "exited",
				branch: "chore/rename-tables",
			},
			{
				id: "ao-demo-arch-2",
				title: "Add audit log page",
				mode: "chat",
				provider: "codex",
				status: "terminated",
				activity: "exited",
				branch: "feat/audit-log",
			},
		],
	});

	// Enrich snapshot with realistic timestamps, PR states, a second project, and Quick sessions archive.
	await page.addInitScript(() => {
		const agent = window.__aoFakeAgent as unknown as {
			snapshot: () => Array<{
				id: string;
				name: string;
				path: string;
				kind?: string;
				standaloneAgent?: boolean;
				sessions: Array<Record<string, unknown>>;
			}>;
			deletedIds?: Set<string>;
			restoredIds?: Set<string>;
		};
		const deletedIds = new Set<string>();
		const restoredIds = new Set<string>();
		agent.deletedIds = deletedIds;
		agent.restoredIds = restoredIds;

		const now = Date.now();
		const hoursAgo = (h: number) => new Date(now - h * 3600_000).toISOString();
		const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();

		const orig = agent.snapshot.bind(agent);
		agent.snapshot = () => {
			const workspaces = orig();
			for (const ws of workspaces) {
				ws.sessions = ws.sessions
					.filter((sess) => !deletedIds.has(String(sess.id)))
					.map((sess) => {
						const id = String(sess.id);
						if (restoredIds.has(id)) {
							return {
								...sess,
								isTerminated: false,
								status: "idle",
								kanbanColumn: "building",
								activity: { state: "idle", lastActivityAt: hoursAgo(0) },
								updatedAt: hoursAgo(0),
							};
						}
						if (id === "ao-demo-arch-1") {
							return {
								...sess,
								isTerminated: true,
								status: "terminated",
								kanbanColumn: "archive",
								updatedAt: hoursAgo(2),
								prs: [
									{
										number: 198,
										url: "https://github.com/org/ao-demo/pull/198",
										state: "merged",
										ci: "passing",
										review: "approved",
										mergeability: "clean",
										reviewComments: false,
										updatedAt: hoursAgo(2),
									},
								],
							};
						}
						if (id === "ao-demo-arch-2") {
							return {
								...sess,
								isTerminated: true,
								status: "terminated",
								kanbanColumn: "archive",
								updatedAt: daysAgo(2),
								prs: [
									{
										number: 187,
										url: "https://github.com/org/ao-demo/pull/187",
										state: "closed",
										ci: "passing",
										review: "none",
										mergeability: "clean",
										reviewComments: false,
										updatedAt: daysAgo(2),
									},
								],
							};
						}
						return sess;
					});
			}

			workspaces.push(
				{
					id: "billing-api",
					name: "billing-api",
					path: "/repos/billing-api",
					kind: "single_repo",
					sessions: [
						{
							id: "billing-csv-1",
							workspaceId: "billing-api",
							workspaceName: "billing-api",
							title: "CSV export for invoices",
							provider: "claude-code",
							kind: "worker",
							mode: "chat",
							status: "terminated",
							isTerminated: true,
							kanbanColumn: "archive",
							branch: "feat/invoice-csv",
							createdAt: daysAgo(4),
							updatedAt: daysAgo(3),
							prs: [
								{
									number: 84,
									url: "https://github.com/org/billing-api/pull/84",
									state: "merged",
									ci: "passing",
									review: "approved",
									mergeability: "clean",
									reviewComments: false,
									updatedAt: daysAgo(3),
								},
							],
						},
					].filter((s) => !deletedIds.has(s.id)),
				},
				{
					id: "__standalone__",
					name: "Quick sessions",
					path: "",
					kind: "standalone",
					standaloneAgent: true,
					sessions: [
						{
							id: "quick-arch-1",
							workspaceId: "__standalone__",
							workspaceName: "Quick sessions",
							title: "Draft release notes",
							provider: "claude-code",
							kind: "worker",
							mode: "chat",
							status: "terminated",
							isTerminated: true,
							kanbanColumn: "archive",
							createdAt: daysAgo(9),
							updatedAt: daysAgo(8),
							prs: [],
						},
					].filter((s) => !deletedIds.has(s.id)),
				},
			);
			return workspaces;
		};
	});

	await page.route("**/api/v1/sessions/**", async (route) => {
		const url = new URL(route.request().url());
		const method = route.request().method();
		if (method === "POST" && url.pathname.endsWith("/restore")) {
			const match = url.pathname.match(/\/api\/v1\/sessions\/([^/]+)\/restore$/);
			const sessionId = match?.[1];
			if (sessionId) {
				await page.evaluate((id) => {
					const agent = window.__aoFakeAgent as unknown as { restoredIds?: Set<string> };
					agent.restoredIds?.add(id);
				}, sessionId);
			}
			return route.fulfill({ json: { status: "ok", restoreMode: "native" } });
		}
		if (method === "DELETE" && /^\/api\/v1\/sessions\/[^/]+$/.test(url.pathname)) {
			const sessionId = url.pathname.split("/").pop() ?? "";
			await page.evaluate((id) => {
				const agent = window.__aoFakeAgent as unknown as { deletedIds?: Set<string> };
				agent.deletedIds?.add(id);
			}, sessionId);
			return route.fulfill({ status: 200, json: { status: "ok" } });
		}
		if (url.pathname.endsWith("/workspace/search/content")) {
			const q = (url.searchParams.get("query") ?? "").toLowerCase();
			if (q.includes("csv")) {
				return route.fulfill({
					json: {
						results: [
							{
								path: "src/export/csv.ts",
								line: 42,
								text: "export async function* \x02csvExport\x03(rows: AsyncIterable<Row>) {",
							},
						],
					},
				});
			}
			return route.fulfill({ json: { results: [] } });
		}
		if (url.pathname.endsWith("/conversation")) {
			const match = url.pathname.match(/\/api\/v1\/sessions\/([^/]+)\/conversation$/);
			const sessionId = match?.[1] ?? "ao-demo-csv";
			return route.fulfill({
				json: {
					conversationId: `conv-${sessionId}`,
					sessionId,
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
		if (url.pathname.endsWith("/pr")) {
			return route.fulfill({ json: { prs: [], linkedPrs: [] } });
		}
		return route.fulfill({ json: {} });
	});

	await page.route("**/api/v1/search/index-status**", (route) =>
		route.fulfill({
			json: {
				coverage: {
					state: backfilling ? "backfilling" : "ready",
					indexedDocs: 20,
					indexedSources: 4,
					pendingSources: backfilling ? 3 : 0,
					unavailableSources: 0,
					unsupportedSources: 0,
				},
			},
		}),
	);

	await page.route("**/api/v1/search/sessions**", (route) => {
		const url = new URL(route.request().url());
		const q = (url.searchParams.get("q") ?? "").toLowerCase();
		const nowIso = new Date().toISOString();
		const results = q.includes("csv")
			? [
					{
						sessionId: "ao-demo-csv",
						projectId: "ao-demo",
						projectName: "ao-demo",
						sessionName: "Add CSV export",
						harness: "codex",
						kind: "user",
						messageId: "msg-csv-1",
						seq: 1,
						rank: 1,
						createdAt: nowIso,
						snippet: "…make the CSV export stream rows so big tables don't stall the page.",
						highlights: [{ start: 10, end: 20 }],
					},
					{
						sessionId: "billing-csv-1",
						projectId: "billing-api",
						projectName: "billing-api",
						sessionName: "CSV export for invoices",
						harness: "claude-code",
						kind: "assistant",
						messageId: "msg-inv-2",
						seq: 3,
						rank: 2,
						createdAt: nowIso,
						snippet: "The invoice CSV export now includes tax lines and the currency code.",
						highlights: [{ start: 12, end: 22 }],
					},
				]
			: [];
		return route.fulfill({
			json: {
				coverage: {
					state: backfilling ? "backfilling" : "ready",
					indexedDocs: 20,
					indexedSources: 4,
					pendingSources: backfilling ? 3 : 0,
					unavailableSources: 0,
					unsupportedSources: 0,
				},
				group: "session",
				limit: 50,
				offset: 0,
				query: q,
				results,
				sort: "relevance",
				total: results.length,
			},
		});
	});

	await page.route("**/api/v1/conversations/search**", (route) => {
		const url = new URL(route.request().url());
		const q = (url.searchParams.get("query") ?? "").toLowerCase();
		const results = q.includes("csv")
			? [
					{
						messageId: "conv-hit-1",
						projectId: "ao-demo",
						sessionId: "ao-demo-csv",
						title: "Add CSV export",
						text: "I'll put the \x02CSV export\x03 behind the Export menu.",
					},
				]
			: [];
		return route.fulfill({ json: { results } });
	});
}

test.describe("Archive and Search results screens", () => {
	test("Archive filters by caller scope, searches, opens read-only, restores, deletes with confirmation, and Esc goes back", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await setupArchiveAndSearchFixture(page, { shell: true });

		// Board footer -> Archive filtered to ao-demo.
		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("shell-board-footer")).toBeVisible({ timeout: 15_000 });
		await page.getByTestId("board-archive-button").click();

		await expect(page).toHaveURL(/#\/archive\?project=ao-demo$/);
		await expect(page.getByTestId("shell-archive")).toBeVisible();
		await expect(page.getByTestId("archive-crumb-parent")).toHaveText("ao-demo");
		await expect(page.getByTestId("archive-readout")).toContainText("2 sessions · ao-demo · 4 in all");
		await expect(page.getByTestId("archive-card-ao-demo-arch-1")).toBeVisible();
		await expect(page.getByTestId("archive-card-ao-demo-arch-2")).toBeVisible();
		await expect(page.getByTestId("archive-card-quick-arch-1")).toHaveCount(0);

		// Esc returns straight back to the board.
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		// Quick sessions Archive row -> Archive filtered to __standalone__.
		await page.getByTestId("shell-quick-archive").click();
		await expect(page).toHaveURL(/#\/archive\?project=__standalone__$/);
		await expect(page.getByTestId("archive-card-quick-arch-1")).toBeVisible();
		await expect(page.getByTestId("archive-card-ao-demo-arch-1")).toHaveCount(0);

		// Switch scope to All projects via dropdown.
		await page.getByTestId("archive-scope-trigger").click();
		const scopeMenu = page.getByTestId("archive-scope-menu");
		await expect(scopeMenu).toBeVisible();
		await scopeMenu.locator('[data-archive-scope="all"]').click();
		await expect(page).toHaveURL(/#\/archive$/);
		await expect(page.getByTestId("archive-readout")).toContainText("4 sessions · All projects");
		await expect(page.getByTestId("archive-card-ao-demo-arch-1")).toBeVisible();
		await expect(page.getByTestId("archive-card-billing-csv-1")).toBeVisible();
		await expect(page.getByTestId("archive-card-quick-arch-1")).toBeVisible();

		// Search filters archive cards and Clear search restores them.
		const searchInput = page.getByTestId("archive-search-input");
		await searchInput.fill("#187");
		await expect(page.getByTestId("archive-card-ao-demo-arch-2")).toBeVisible();
		await expect(page.getByTestId("archive-card-ao-demo-arch-1")).toHaveCount(0);
		await page.getByTestId("archive-search-clear").click();
		await expect(page.getByTestId("archive-card-ao-demo-arch-1")).toBeVisible();

		// Clicking a card opens the archived session in read-only mode.
		await page.getByTestId("archive-open-ao-demo-arch-1").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-arch-1$/);
		await expect(page.getByTestId("session-archived-banner")).toBeVisible({ timeout: 10_000 });

		// Go back to Archive, test confirmed Delete dialog (Esc cancels, Confirm deletes).
		await page.goBack();
		await expect(page.getByTestId("shell-archive")).toBeVisible();
		await page.getByTestId("archive-card-ao-demo-arch-2").hover();
		await page.getByTestId("archive-delete-ao-demo-arch-2").click();
		const confirmDialog = page.getByRole("dialog");
		await expect(confirmDialog).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(confirmDialog).toHaveCount(0);
		await expect(page.getByTestId("shell-archive")).toBeVisible();

		await page.getByTestId("archive-card-ao-demo-arch-2").hover();
		await page.getByTestId("archive-delete-ao-demo-arch-2").click();
		await page.getByRole("dialog").getByRole("button", { name: /delete/i }).click();
		await expect(page.getByRole("dialog")).toHaveCount(0);

		// Restore button restores and opens the session.
		await page.getByTestId("archive-card-ao-demo-arch-1").hover();
		await page.getByTestId("archive-restore-ao-demo-arch-1").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-arch-1$/);
	});

	test("Search results open from Command bar Cmd+Enter, highlight matches, filter categories, show indexing status, and Esc goes back", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await setupArchiveAndSearchFixture(page, { shell: true, backfilling: true });
		const mod = process.platform === "darwin" ? "Meta" : "Control";

		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });

		// Cmd+K -> type "csv export" -> Cmd+Enter opens Search results page.
		await page.keyboard.press(`${mod}+k`);
		const cmdDialog = page.getByRole("dialog", { name: "Command bar" });
		await expect(cmdDialog).toBeVisible();
		const cmdInput = cmdDialog.getByPlaceholder("Search sessions, projects and commands");
		await cmdInput.fill("csv export");
		await cmdInput.press(`${mod}+Enter`);

		await expect(page).toHaveURL(/#\/search\?q=csv(\+|%20)export$/);
		await expect(page.getByTestId("shell-search")).toBeVisible();
		await expect(page.getByTestId("shell-menu-search")).toHaveAttribute("data-active", "true");

		// Grouped sections (Sessions, In chats, In files), highlights, readout, and indexing notice.
		await expect(page.locator('[data-search-section="sessions"]')).toBeVisible({ timeout: 10_000 });
		await expect(page.locator('[data-search-section="chats"]')).toBeVisible({ timeout: 10_000 });
		await expect(page.locator('[data-search-section="files"]')).toBeVisible({ timeout: 10_000 });
		expect(await page.locator('[data-bhq-search-mark="true"]').count()).toBeGreaterThanOrEqual(4);
		await expect(page.getByTestId("search-index-status")).toBeVisible();
		await expect(page.getByTestId("search-results-readout")).toContainText("results");

		// Category tabs filter down to In files and back to All.
		await page.getByTestId("search-tab-files").click();
		await expect(page.locator('[data-search-section="files"]')).toBeVisible();
		await expect(page.locator('[data-search-section="sessions"]')).toHaveCount(0);
		await expect(page.locator('[data-search-section="chats"]')).toHaveCount(0);
		await page.getByTestId("search-tab-all").click();
		await expect(page.locator('[data-search-section="sessions"]')).toBeVisible();

		// Project search surfaces Projects tab and navigates to the project.
		const searchInput = page.getByTestId("search-results-input");
		await searchInput.fill("billing");
		await expect(page.getByTestId("search-tab-projects")).toBeVisible();
		await expect(page.locator('[data-search-section="projects"]')).toBeVisible();

		// Empty results state for an unmatched query.
		await searchInput.fill("zzzz-unmatched-query");
		await expect(page.getByTestId("search-empty-results")).toBeVisible({ timeout: 10_000 });

		// Esc returns back to the board where we came from.
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	});

	test("keeps upstream archive modal when shell is off", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");
		await setupArchiveAndSearchFixture(page, { shell: false });

		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("board-archive-button")).toBeVisible({ timeout: 15_000 });
		await page.getByTestId("board-archive-button").click();

		// Upstream opens the archive modal over the board without navigating to /archive.
		await expect(page.getByRole("dialog", { name: /archived sessions/i })).toBeVisible({ timeout: 10_000 });
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	});
});
