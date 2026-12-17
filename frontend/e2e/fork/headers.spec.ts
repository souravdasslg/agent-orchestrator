import { expect, test, type Page } from "@playwright/test";
import { loadCodemapFixtures } from "../support/codemap";
import { installFakeAgent } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });

async function setupHeadersFixture(page: Page, options: { withOrchestrator?: boolean } = {}) {
	await page.addInitScript(() => {
		localStorage.setItem("ao.shell", "1");
		localStorage.setItem("ao.crew", "1");
		localStorage.setItem("ao.crew.autoplay", "0");
	});
	await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });
	await page.addInitScript(
		({ withOrchestrator }) => {
			const now = "2026-12-10T10:00:00.000Z";
			const sessions: Record<string, unknown>[] = [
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
					activity: { state: "active", lastActivityAt: now },
					createdAt: "2026-12-10T09:50:00.000Z",
					updatedAt: now,
					prs: [
						{
							number: 142,
							url: "https://github.com/example/ao-demo/pull/142",
							state: "open",
							ci: "passing",
							review: "none",
							mergeability: "clean",
							reviewComments: false,
							updatedAt: now,
						},
					],
				},
				{
					id: "ao-demo-ask",
					workspaceId: "ao-demo",
					workspaceName: "ao-demo",
					title: "Cache user avatars",
					provider: "codex",
					kind: "worker",
					mode: "chat",
					branch: "feat/avatar-cache",
					status: "needs_input",
					displayStatus: "Needs input",
					activity: { state: "waiting_input", lastActivityAt: now },
					createdAt: now,
					updatedAt: now,
					prs: [],
				},
				{
					id: "ao-demo-ci-off",
					workspaceId: "ao-demo",
					workspaceName: "ao-demo",
					title: "Fix flaky unit tests",
					provider: "claude-code",
					kind: "worker",
					mode: "chat",
					branch: "fix/unit-tests",
					status: "ci_failed",
					displayStatus: "CI failing",
					autoInjectCI: false,
					activity: { state: "idle", lastActivityAt: now },
					createdAt: now,
					updatedAt: now,
					prs: [],
				},
				{
					id: "ao-demo-ci-on",
					workspaceId: "ao-demo",
					workspaceName: "ao-demo",
					title: "Auto-fixing CI",
					provider: "claude-code",
					kind: "worker",
					mode: "chat",
					branch: "fix/auto-ci",
					status: "ci_failed",
					displayStatus: "CI failing",
					autoInjectCI: true,
					activity: { state: "idle", lastActivityAt: now },
					createdAt: now,
					updatedAt: now,
					prs: [],
				},
			];
			if (withOrchestrator) {
				sessions.unshift({
					id: "ao-demo-lead",
					workspaceId: "ao-demo",
					workspaceName: "ao-demo",
					title: "Lead",
					provider: "claude-code",
					kind: "orchestrator",
					mode: "chat",
					status: "idle",
					activity: { state: "idle", lastActivityAt: now },
					createdAt: now,
					updatedAt: now,
					prs: [],
				});
			}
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
					sessions,
				},
			];
		},
		{ withOrchestrator: Boolean(options.withOrchestrator) },
	);

	const codemap = loadCodemapFixtures("ao-demo");
	await page.route("**/api/v1/projects/ao-demo/codemap**", (route) => {
		if (route.request().url().includes("/events")) {
			return route.fulfill({ status: 200, headers: { "content-type": "text/event-stream" }, body: "" });
		}
		return route.fulfill({ json: codemap.overview });
	});
	await page.route("**/api/v1/sessions/**", (route) => {
		const url = new URL(route.request().url());
		const pathname = url.pathname;
		const sessionId = pathname.split("/api/v1/sessions/")[1]?.split("/")[0] ?? "ao-demo-work";
		if (pathname.endsWith("/conversation") && route.request().method() === "GET") {
			return route.fulfill({
				json: {
					conversationId: `conv-${sessionId}`,
					sessionId,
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
		if (pathname.endsWith("/conversation/models")) {
			return route.fulfill({ json: { models: [], selected: {} } });
		}
		if (pathname.endsWith("/conversation/skills")) {
			return route.fulfill({ json: { skills: [] } });
		}
		if (pathname.endsWith("/interface-transition")) {
			if (route.request().method() === "POST") {
				return route.fulfill({
					json: {
						transition: {
							id: "tr-1",
							sessionId,
							sourceMode: "chat",
							targetMode: "tui",
							policy: "drain",
							phase: "completed",
						},
					},
				});
			}
			return route.fulfill({ json: { supported: true, targetMode: "tui" } });
		}
		return route.fulfill({ json: {} });
	});
}

test.describe("project header and session header", () => {
	test("project header shows unified Needs you readout, switches tabs via shortcuts, remembers last tab, and opens project menu", async ({
		page,
	}) => {
		await setupHeadersFixture(page, { withOrchestrator: true });
		await page.goto("/#/projects/ao-demo");

		const header = page.getByTestId("shell-project-header");
		await expect(header).toBeVisible({ timeout: 15_000 });
		await expect(header).toHaveAttribute("data-project-header-compact", "false");
		// 4 worker sessions, 1 running, 3 need you (ask + ci-off + crew fake awaiting_approval plan; ci-on excluded).
		await expect(page.getByTestId("project-header-readout")).toHaveText("4 sessions · 1 running · 3 need you");

		// Unified project menu from header trigger.
		await page.getByTestId("project-header-menu-trigger").click();
		const menu = page.getByRole("menu").last();
		await expect(menu).toBeVisible();
		const menuLabels = await menu.evaluate((node) =>
			Array.from(node.querySelectorAll('[role="menuitem"]')).map((row) => (row.textContent ?? "").trim()),
		);
		expect(menuLabels).toEqual([
			"New sessionN",
			"Open lead chatO",
			"BoardB",
			"MapM",
			"StudioS",
			"CrewR",
			"Archive",
			"Copy path",
			"Pin to top",
			"Project settings,",
			"Remove project",
		]);
		await page.keyboard.press("Escape");
		await expect(page.getByRole("menu")).toHaveCount(0);

		// Keyboard shortcut switches directly to Map (compact variant) and persists last tab.
		const tabChord = process.platform === "darwin" ? "Meta+Alt+Digit2" : "Alt+Digit2";
		await page.keyboard.press(tabChord);
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/map$/);
		await expect(page.getByTestId("shell-project-header")).toHaveAttribute("data-project-header-compact", "true");
		const storedAfterMap = await page.evaluate(() => JSON.parse(localStorage.getItem("ao.project.last-tab") ?? "{}"));
		expect(storedAfterMap["ao-demo"]).toBe("map");

		// Keyboard shortcut switches to Settings, then back to Board.
		const settingsChord = process.platform === "darwin" ? "Meta+Alt+Digit5" : "Alt+Digit5";
		const boardChord = process.platform === "darwin" ? "Meta+Alt+Digit1" : "Alt+Digit1";
		await page.keyboard.press(settingsChord);
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/settings$/);
		await expect(page.getByTestId("shell-project-header")).toHaveAttribute("data-project-tab", "settings");
		await page.keyboard.press(boardChord);
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
		await expect(page.getByTestId("shell-project-header")).toHaveAttribute("data-project-tab", "board");

		// Open lead chat opens existing lead session directly without spawning.
		await expect(page.getByTestId("project-header-lead-button")).toHaveText("Open lead chat");
		await page.getByTestId("project-header-lead-button").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-lead$/);
	});

	test("Start the lead asks confirmation instead of spawning on navigation", async ({ page }) => {
		let spawnCalls = 0;
		await setupHeadersFixture(page, { withOrchestrator: false });
		await page.route("**/api/v1/projects/ao-demo/orchestrator**", (route) => {
			spawnCalls += 1;
			return route.fulfill({ json: { sessionId: "ao-demo-lead-new" } });
		});

		await page.goto("/#/projects/ao-demo");
		const leadBtn = page.getByTestId("project-header-lead-button");
		await expect(leadBtn).toBeVisible({ timeout: 15_000 });
		await expect(leadBtn).toHaveText("Start the lead");

		await leadBtn.click();
		const dialog = page.getByRole("dialog");
		await expect(dialog).toBeVisible();
		expect(spawnCalls).toBe(0);

		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect(dialog).toBeHidden();
		expect(spawnCalls).toBe(0);
	});

	test("session header shows meta row, status pill, live mode toggle, session menu, and Details toggle with shortcut", async ({
		page,
	}) => {
		await setupHeadersFixture(page, { withOrchestrator: true });
		let switchRequested = false;
		await page.route("**/api/v1/sessions/ao-demo-work/interface-transition", (route) => {
			if (route.request().method() === "POST") {
				switchRequested = true;
				return route.fulfill({
					json: {
						transition: {
							id: "tr-1",
							sessionId: "ao-demo-work",
							sourceMode: "chat",
							targetMode: "tui",
							policy: "drain",
							phase: "completed",
						},
					},
				});
			}
			return route.fulfill({ json: { supported: true, targetMode: "tui" } });
		});

		await page.goto("/#/projects/ao-demo/sessions/ao-demo-work");

		const header = page.getByTestId("shell-session-header");
		await expect(header).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("session-crumb-parent")).toHaveText("ao-demo");
		await expect(page.getByTestId("session-crumb-current")).toHaveText("Fix login redirect");
		await expect(page.getByTestId("session-header-title")).toHaveText("Fix login redirect");
		await expect(page.getByTestId("session-header-agent")).toContainText("Claude Code");
		await expect(page.getByTestId("session-header-model")).toHaveText("opus-5.5");
		await expect(page.getByTestId("session-header-branch")).toHaveText("fix/login-redirect");
		await expect(page.getByTestId("session-header-pr")).toHaveText("#142");
		await expect(page.getByTestId("session-header-status")).toContainText("Working");
		await expect(page.getByTestId("session-header-open-editor")).toHaveText("Open in Cursor");

		// Session menu shows Open disabled with current-session reason.
		await page.getByTestId("session-header-menu-trigger").click();
		const openItem = page.getByRole("menuitem", { name: "Open", exact: true });
		await expect(openItem).toHaveAttribute("data-disabled");
		await expect(openItem).toHaveAttribute("title", "You’re on this session");
		await page.keyboard.press("Escape");
		await expect(page.getByRole("menu")).toHaveCount(0);

		// Details toggle button and Cmd/Ctrl+Shift+B toggle the Details panel.
		const detailsBtn = page.getByTestId("session-header-details-toggle");
		await expect(detailsBtn).toHaveText("Details");
		const initialPressed = await detailsBtn.getAttribute("aria-pressed");
		const toggledPressed = initialPressed === "true" ? "false" : "true";
		await detailsBtn.click();
		await expect(detailsBtn).toHaveAttribute("aria-pressed", toggledPressed);

		const detailsShortcut = process.platform === "darwin" ? "Meta+Shift+b" : "Control+Shift+b";
		await page.keyboard.press(detailsShortcut);
		await expect(detailsBtn).toHaveAttribute("aria-pressed", initialPressed ?? "false");

		// Live mode toggle shows Chat active and triggers switch when Terminal is clicked.
		await expect(page.getByTestId("session-mode-chat")).toHaveAttribute("aria-pressed", "true");
		await expect(page.getByTestId("session-mode-terminal")).toBeEnabled();
		await page.getByTestId("session-mode-terminal").click();
		// Busy session opens switch dialog or starts immediately; either confirms live mode action wired.
		const switchDialog = page.getByRole("dialog");
		if (await switchDialog.isVisible().catch(() => false)) {
			await page.keyboard.press("Escape");
		} else {
			expect(switchRequested).toBe(true);
		}
	});

	test("crew session header omits Chat | Terminal toggle and toggles Details", async ({ page }) => {
		await setupHeadersFixture(page, { withOrchestrator: true });
		await page.goto("/#/projects/ao-demo/crew?job=job-1");

		const header = page.getByTestId("shell-session-header");
		await expect(header).toBeVisible({ timeout: 15_000 });
		await expect(header).toHaveAttribute("data-session-kind", "crew");
		await expect(page.getByTestId("session-crumb-parent")).toHaveText("ao-demo");
		await expect(page.getByTestId("session-mode-toggle")).toHaveCount(0);

		const detailsBtn = page.getByTestId("session-header-details-toggle");
		await expect(detailsBtn).toHaveAttribute("aria-pressed", "true");
		await detailsBtn.click();
		await expect(detailsBtn).toHaveAttribute("aria-pressed", "false");

		await page.getByTestId("session-header-menu-trigger").click();
		const openCrew = page.getByRole("menuitem", { name: "Open crew session" });
		await expect(openCrew).toHaveAttribute("data-disabled");
		await page.getByRole("menuitem", { name: "Crew tab" }).click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\/manage$/);
	});
});
