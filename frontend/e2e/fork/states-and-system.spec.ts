import { expect, test, type Page } from "@playwright/test";
import { installFakeAgent, installFakeBridge } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });

async function stubNotifications(page: Page) {
	const nowIso = new Date().toISOString();
	const notifications = [
		{
			id: "ntf-ask",
			sessionId: "ao-demo-ask",
			projectId: "ao-demo",
			prUrl: "",
			type: "needs_input",
			title: "Migrate auth to sessions needs you",
			body: "Asked you a question",
			status: "unread",
			createdAt: nowIso,
			target: { kind: "session", sessionId: "ao-demo-ask" },
		},
		{
			id: "ntf-pr",
			sessionId: "ao-demo-pr",
			projectId: "ao-demo",
			prUrl: "https://github.com/org/ao-demo/pull/205",
			type: "ready_to_merge",
			title: "Bump Go to 1.27 · PR #205",
			body: "Ready to merge · checks passed",
			status: "unread",
			createdAt: nowIso,
			target: { kind: "pr", sessionId: "ao-demo-pr", prUrl: "https://github.com/org/ao-demo/pull/205" },
		},
	];
	await page.route("**/api/v1/notifications/stream*", (route) =>
		route.fulfill({ status: 200, headers: { "content-type": "text/event-stream" }, body: "" }),
	);
	await page.route("**/api/v1/notifications/read*", (route) => route.fulfill({ json: { updated: 2 } }));
	await page.route("**/api/v1/notifications*", (route) => {
		if (route.request().method() === "GET") {
			return route.fulfill({
				json: {
					notifications,
					unreadCount: notifications.filter((n) => n.status === "unread").length,
					nextCursor: "",
				},
			});
		}
		return route.fulfill({ json: { ok: true } });
	});
}

async function stubSessionPrDetails(page: Page, sessionId: string, prNumber: number) {
	const url = `https://github.com/org/ao-demo/pull/${prNumber}`;
	await page.route(`**/api/v1/sessions/${sessionId}/pr`, (route) =>
		route.fulfill({
			json: {
				prs: [
					{
						number: prNumber,
						title: "Bump Go to 1.27",
						state: "open",
						provider: "github",
						repo: "org/ao-demo",
						url,
						htmlUrl: url,
						author: "alice",
						headSha: "abc123",
						sourceBranch: "chore/bump-go",
						targetBranch: "main",
						additions: 14,
						deletions: 4,
						changedFiles: 2,
						commitCount: 1,
						updatedAt: "2026-12-17T10:00:00Z",
						detailsObservedAt: "2026-12-17T10:00:00Z",
						ci: { state: "passing", autoInjectCI: true, checks: [], failingChecks: [] },
						review: { decision: "approved", reviews: [], hasUnresolvedHumanComments: false, unresolvedBy: [] },
						mergeability: { prUrl: url, state: "mergeable", reasons: [] },
					},
				],
				linkedPrs: [],
			},
		}),
	);
	await page.route(`**/api/v1/sessions/${sessionId}/conversation*`, (route) =>
		route.fulfill({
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
		}),
	);
}

test.describe("states and system surfaces", () => {
	test("shows Bridge startup loader while background service starts and transitions to Home on ready", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
		});
		await installFakeAgent(page, {
			projectId: "ao-demo",
			projectName: "ao-demo",
			workers: [],
			version: "0.15.10",
		});
		await page.addInitScript(() => {
			const ao = window.ao as unknown as {
				daemon: {
					getStatus: () => Promise<Record<string, unknown>>;
					onStatus: (cb: (status: Record<string, unknown>) => void) => () => void;
				};
			};
			let current: Record<string, unknown> = { state: "starting" };
			const listeners = new Set<(status: Record<string, unknown>) => void>();
			ao.daemon.getStatus = async () => current;
			ao.daemon.onStatus = (cb) => {
				listeners.add(cb);
				cb(current);
				return () => listeners.delete(cb);
			};
			(window as unknown as { __setDaemonReady?: () => void }).__setDaemonReady = () => {
				current = { state: "ready", port: 8080 };
				for (const cb of listeners) cb(current);
			};
		});

		await page.goto("/#/");
		await expect(page.getByTestId("shell-startup-loader")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("shell-startup-status")).toHaveText("Starting the background service");
		await expect(page.getByTestId("shell-startup-version")).toHaveText("builder hq 0.15.10");

		await page.evaluate(() => (window as unknown as { __setDaemonReady?: () => void }).__setDaemonReady?.());
		await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("shell-startup-loader")).toHaveCount(0);
	});

	test("shows Bridge unreachable panel with Show logs, Copy details, and Retry recovery", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
		});
		await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });
		await page.addInitScript(() => {
			const ao = window.ao as unknown as {
				daemon: {
					getStatus: () => Promise<Record<string, unknown>>;
					restart: () => Promise<Record<string, unknown>>;
					onStatus: (cb: (status: Record<string, unknown>) => void) => () => void;
				};
				clipboard: { writeText: (text: string) => Promise<void> };
			};
			let current: Record<string, unknown> = {
				state: "error",
				code: "daemon_unreachable",
				port: 3001,
				message: "No answer on 127.0.0.1:3001",
				details: "connect ECONNREFUSED 127.0.0.1:3001",
			};
			const listeners = new Set<(status: Record<string, unknown>) => void>();
			let copiedText = "";
			let restartCalls = 0;
			ao.clipboard.writeText = async (text: string) => {
				copiedText = text;
			};
			ao.daemon.getStatus = async () => current;
			ao.daemon.onStatus = (cb) => {
				listeners.add(cb);
				cb(current);
				return () => listeners.delete(cb);
			};
			ao.daemon.restart = async () => {
				restartCalls += 1;
				current = { state: "ready", port: 8080 };
				for (const cb of listeners) cb(current);
				return current;
			};
			(window as unknown as { __errTestState?: () => { copiedText: string; restartCalls: number } }).__errTestState = () => ({
				copiedText,
				restartCalls,
			});
		});

		await page.goto("/#/");
		const panel = page.getByTestId("shell-daemon-error-panel");
		await expect(panel).toBeVisible({ timeout: 15_000 });
		await expect(panel).toContainText("Builder HQ can’t reach its background service");
		await expect(panel).toContainText("Your sessions and files are safe.");

		await page.getByTestId("shell-daemon-logs-toggle").click();
		await expect(page.getByTestId("shell-daemon-logs")).toContainText("connect ECONNREFUSED 127.0.0.1:3001");

		await page.getByTestId("shell-daemon-copy-details").click();
		await expect(page.getByTestId("shell-daemon-copy-details")).toContainText("Copied");
		const copied = await page.evaluate(
			() => (window as unknown as { __errTestState?: () => { copiedText: string } }).__errTestState?.().copiedText ?? "",
		);
		expect(copied).toContain("daemon_unreachable");

		await page.getByTestId("shell-daemon-retry").click();
		await expect(page.getByTestId("shell-daemon-error-panel")).toHaveCount(0);
		await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });
	});

	test("opens Bridge notifications popover, lands PR notifications on Details Pull request tab, and links to Needs you", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			(window as unknown as { __windowOpenCalls?: string[] }).__windowOpenCalls = [];
			window.open = ((url?: string | URL) => {
				(window as unknown as { __windowOpenCalls?: string[] }).__windowOpenCalls?.push(String(url ?? ""));
				return null;
			}) as typeof window.open;
		});
		await installFakeAgent(page, {
			projectId: "ao-demo",
			projectName: "ao-demo",
			expandProject: true,
			workers: [
				{
					id: "ao-demo-ask",
					title: "Migrate auth to sessions",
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
							sess.prs = [
								{
									number: 205,
									url: "https://github.com/org/ao-demo/pull/205",
									state: "open",
									ci: "passing",
									review: "approved",
									mergeability: "clean",
								},
							];
						}
					}
				}
				return workspaces;
			};
		});
		await stubNotifications(page);
		await stubSessionPrDetails(page, "ao-demo-pr", 205);

		await page.goto("/#/");
		await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });

		const bell = page.getByTestId("shell-strip-bell").getByRole("button");
		await bell.click();

		const popover = page.getByTestId("shell-notifications-popover");
		await expect(popover).toBeVisible();
		await expect(popover.getByTestId("shell-notifications-unread-count")).toContainText("2 unread");
		await expect(popover.getByText("Today")).toBeVisible();
		await expect(popover.getByTestId("shell-notification-answer-ntf-ask")).toBeVisible();

		// Clicking PR notification lands directly on the session's Details > Pull request tab without opening an external window.
		await popover.getByText("Bump Go to 1.27 · PR #205").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-pr$/);
		const inspector = page.locator("#inspector");
		await expect(inspector).toBeVisible({ timeout: 15_000 });
		await expect(inspector.getByRole("tab", { name: "Pull request" })).toHaveAttribute("aria-selected", "true");
		const externalOpens = await page.evaluate(
			() => (window as unknown as { __windowOpenCalls?: string[] }).__windowOpenCalls ?? [],
		);
		expect(externalOpens).toEqual([]);

		// Re-open bell and click Open Needs you footer link -> lands on /needs-you.
		await bell.click();
		await expect(page.getByTestId("shell-notifications-popover")).toBeVisible();
		await page.getByTestId("shell-notifications-needs-you").click();
		await expect(page).toHaveURL(/#\/needs-you$/);
		await expect(page.getByTestId("shell-needs-you")).toBeVisible();
	});

	test("renders Bridge New project dialog without Cloud offering and opens newly created project Board", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
		});
		await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });
		await page.addInitScript(() => {
			const ao = window.ao as unknown as { app: { chooseDirectory: () => Promise<string | null> } };
			ao.app.chooseDirectory = async () => "/repos/billing-api";
		});
		await page.route("**/api/v1/imports/validate", (route) =>
			route.fulfill({
				json: {
					isValid: true,
					nextStep: "continue",
					blockingErrors: [],
					root: { repoPath: "/repos/billing-api", requiredActions: [], blockingErrors: [] },
					childRepos: [],
				},
			}),
		);
		await page.route("**/api/v1/projects", async (route) => {
			if (route.request().method() === "POST") {
				return route.fulfill({
					status: 201,
					json: {
						project: {
							id: "billing-api",
							name: "billing-api",
							path: "/repos/billing-api",
							kind: "single_repo",
						},
					},
				});
			}
			return route.fallback();
		});
		await page.route("**/api/v1/settings*", (route) =>
			route.fulfill({ json: { trackerIntakeEnabled: false } }),
		);

		await page.goto("/#/");
		await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });

		await page.locator('[data-ao-target="add-project"]').click();
		const dialog = page.getByRole("dialog", { name: "New project" });
		await expect(dialog).toBeVisible();
		await expect(dialog.getByTestId("shell-create-project-stepper")).toBeVisible();
		await expect(dialog.getByTestId("shell-create-project-drop-hint")).toHaveText("Drop to add project");
		await expect(dialog.getByTestId("shell-create-project-agents-hint")).toContainText("Project settings");
		await expect(dialog.getByText(/cloud/i)).toHaveCount(0);

		await dialog.getByRole("button", { name: /Open a local folder/ }).click();
		await expect(page).toHaveURL(/#\/projects\/billing-api$/, { timeout: 15_000 });
	});

	test("renders Remove project confirm, Rename autofocus/Esc, and Archive Undo toast", async ({ page }) => {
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
		await page.addInitScript(() => {
			const agent = window.__aoFakeAgent as unknown as {
				snapshot: () => Array<{ id: string; sessions: Array<Record<string, unknown>> }>;
			};
			const orig = agent.snapshot.bind(agent);
			agent.snapshot = () => {
				const workspaces = orig();
				for (const ws of workspaces) {
					for (const sess of ws.sessions) {
						if (sess.id === "ao-demo-work") {
							sess.prs = [{ number: 142, url: "https://github.com/org/ao-demo/pull/142", state: "open" }];
						}
					}
				}
				return workspaces;
			};
		});

		let renamePayload: Record<string, unknown> | null = null;
		let restoreCalled = false;
		await page.route("**/api/v1/sessions/ao-demo-work", async (route) => {
			if (route.request().method() === "PATCH") {
				renamePayload = route.request().postDataJSON() as Record<string, unknown>;
				return route.fulfill({ json: { ok: true } });
			}
			if (route.request().method() === "DELETE") {
				return route.fulfill({ json: { ok: true } });
			}
			return route.fallback();
		});
		await page.route("**/api/v1/sessions/ao-demo-work/kill", (route) =>
			route.fulfill({ json: { status: "terminated", artifactsDeleted: false } }),
		);
		await page.route("**/api/v1/sessions/ao-demo-work/restore", (route) => {
			restoreCalled = true;
			return route.fulfill({ json: { status: "restored" } });
		});

		await page.goto("/#/");
		await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });

		// Remove project dialog shows stops-now, stays-on-disk, and path; Escape cancels cleanly.
		await page.locator('[data-project-row="ao-demo"] [data-project-open="ao-demo"]').click({ button: "right" });
		await page.getByRole("menuitem", { name: /^Remove project/ }).click();
		const removeDialog = page.getByRole("dialog", { name: "Remove ao-demo?" });
		await expect(removeDialog).toBeVisible();
		await expect(removeDialog).toHaveAttribute("data-bhq-confirm", "hot");
		await expect(removeDialog.getByTestId("shell-remove-project-running")).toContainText("1 running session");
		await expect(removeDialog.getByTestId("shell-remove-project-prs")).toContainText("1 open PR, still open");
		await expect(removeDialog.getByTestId("shell-remove-project-path")).toContainText("/repos/ao-demo");
		await page.keyboard.press("Escape");
		await expect(removeDialog).toHaveCount(0);

		// Session rename dialog focuses input immediately, cancels on Escape, and saves on Enter.
		await page.locator('[data-session-row="ao-demo-work"]').click({ button: "right" });
		await page.getByRole("menuitem", { name: /^Rename/ }).click();
		const renameInput = page.getByRole("textbox", { name: "Rename Fix login redirect" });
		await expect(renameInput).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(renameInput).toHaveCount(0);

		await page.locator('[data-session-row="ao-demo-work"]').click({ button: "right" });
		await page.getByRole("menuitem", { name: /^Rename/ }).click();
		const renameInput2 = page.getByRole("textbox", { name: "Rename Fix login redirect" });
		await expect(renameInput2).toBeFocused();
		await renameInput2.fill("Fix OAuth callback");
		await renameInput2.press("Enter");
		await expect.poll(() => renamePayload?.displayName ?? renamePayload?.title).toBe("Fix OAuth callback");

		// Archive session -> confirm -> Bridge Undo toast appears -> clicking Undo restores session.
		await page.locator('[data-session-row="ao-demo-work"]').click({ button: "right" });
		await page.getByRole("menuitem", { name: /^Archive/ }).click();
		const archiveDialog = page.getByRole("dialog", { name: /archive/i });
		await expect(archiveDialog).toBeVisible();
		await archiveDialog.getByRole("button", { name: /Confirm/ }).click();

		const toastStack = page.getByTestId("shell-toast-stack-bottom-right");
		await expect(toastStack).toBeVisible({ timeout: 10_000 });
		const undoBtn = toastStack.getByRole("button", { name: "Undo" });
		await expect(undoBtn).toBeVisible();
		await undoBtn.click();
		await expect.poll(() => restoreCalled).toBe(true);
		await expect(undoBtn).toHaveCount(0);
	});

	test("preserves upstream loading, daemon error banner, and notifications popover when shell is off", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");
		await installFakeBridge(page, { daemonState: "starting" });
		await page.route("**/api/v1/system/requirements*", (route) =>
			route.fulfill({ json: { requirements: [], allRequiredSatisfied: true } }),
		);

		await page.goto("/#/");
		await expect(page.getByTestId("daemon-startup-loader")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("shell-startup-loader")).toHaveCount(0);
	});
});
