import { expect, test, type Page } from "@playwright/test";
import { fakeCrew } from "../support/crew-studio";
import { installFakeAgent } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });

async function setupBoardFixture(
	page: Page,
	options: { shell: boolean; projectId?: string; empty?: boolean; onlyArchived?: boolean },
) {
	const projectId = options.projectId ?? "ao-demo";
	await page.addInitScript(
		({ shell, pid }) => {
			if (shell) {
				localStorage.setItem("ao.shell", "1");
				localStorage.setItem("ao.crew", "1");
				localStorage.setItem("ao.crew.autoplay", "0");
				localStorage.setItem("ao.sidebar.expanded-projects", JSON.stringify({ [pid]: true }));
			} else {
				localStorage.removeItem("ao.shell");
			}
		},
		{ shell: options.shell, pid: projectId },
	);

	await installFakeAgent(page, { projectId, projectName: projectId, expandProject: options.shell, workers: [] });

	await page.addInitScript(
		({ pid, empty, onlyArchived }) => {
			const now = "2026-12-10T10:00:00.000Z";
			const makeSession = (overrides: Record<string, unknown>) => ({
				workspaceId: pid,
				workspaceName: pid,
				provider: "claude-code",
				kind: "worker",
				mode: "chat",
				branch: `feat/${String(overrides.id)}`,
				status: "idle",
				createdAt: now,
				updatedAt: now,
				prs: [],
				...overrides,
			});

			let sessions: Record<string, unknown>[] = [];
			if (onlyArchived) {
				sessions = [
					makeSession({
						id: "s-only-archived",
						title: "Archived cleanup",
						status: "terminated",
						isTerminated: true,
						kanbanColumn: "archive",
					}),
				];
			} else if (!empty) {
				sessions = [
					{
						id: `${pid}-lead`,
						workspaceId: pid,
						workspaceName: pid,
						title: "Lead",
						provider: "claude-code",
						kind: "orchestrator",
						mode: "chat",
						status: "idle",
						activity: { state: "idle", lastActivityAt: now },
						createdAt: now,
						updatedAt: now,
						prs: [],
					},
					makeSession({
						id: "s-work",
						title: "Fix login redirect",
						branch: "fix/login-redirect",
						status: "working",
						kanbanColumn: "building",
						activity: { state: "active", lastActivityAt: now },
					}),
					makeSession({
						id: "s-check",
						title: "Add rate limit headers",
						branch: "feat/rate-limit-headers",
						status: "review_pending",
						displayStatus: "Review scheduled",
						kanbanColumn: "validating",
					}),
					makeSession({
						id: "s-ci-on",
						title: "Auto-fixing CI failure",
						status: "ci_failed",
						displayStatus: "CI failing",
						kanbanColumn: "needs_review",
						autoInjectCI: true,
					}),
					makeSession({
						id: "s-changes",
						title: "Address reviewer comments",
						status: "changes_requested",
						displayStatus: "Changes requested",
						kanbanColumn: "needs_review",
					}),
					makeSession({
						id: "s-conflict-active",
						title: "Resolving conflict live",
						status: "working",
						displayStatus: "Merge conflicts",
						kanbanColumn: "needs_review",
						activity: { state: "active", lastActivityAt: now },
					}),
					// 4 qualifying worker sessions (+ 1 preview awaiting_approval crew plan = 5 Needs you)
					makeSession({
						id: "s-question",
						title: "Confirm retry limit",
						status: "needs_input",
						displayStatus: "Needs input",
						kanbanColumn: "building",
						activity: { state: "waiting_input", lastActivityAt: now },
					}),
					makeSession({
						id: "s-ci-off",
						title: "Cache user avatars",
						provider: "codex",
						branch: "perf/avatar-cache",
						status: "ci_failed",
						displayStatus: "CI failing",
						kanbanColumn: "validating",
						autoInjectCI: false,
					}),
					makeSession({
						id: "s-conflict-idle",
						title: "Rebase checkout migration",
						status: "pr_open",
						displayStatus: "Merge conflicts",
						kanbanColumn: "validating",
						activity: { state: "idle", lastActivityAt: now },
					}),
					makeSession({
						id: "s-review",
						title: "Tidy the settings page",
						branch: "chore/settings-tidy",
						status: "review_pending",
						displayStatus: "Awaiting review",
						kanbanColumn: "needs_review",
					}),
					makeSession({
						id: "s-approved",
						title: "Bump Go to 1.27",
						branch: "chore/go-1.27",
						status: "approved",
						displayStatus: "Approved",
						kanbanColumn: "ready",
					}),
					makeSession({
						id: "s-merged",
						title: "Fix flaky upload test",
						branch: "test/upload-flake",
						status: "merged",
						displayStatus: "Merged",
						kanbanColumn: "ready",
					}),
					makeSession({
						id: "s-archived-1",
						title: "Legacy banner cleanup",
						status: "terminated",
						isTerminated: true,
						kanbanColumn: "archive",
					}),
					makeSession({
						id: "s-archived-2",
						title: "Old migration script",
						status: "terminated",
						isTerminated: true,
						kanbanColumn: "archive",
					}),
				];
			}

			const agent = window.__aoFakeAgent;
			if (!agent) return;
			agent.snapshot = () => [
				{
					id: pid,
					name: pid,
					kind: "single_repo",
					path: `/repos/${pid}`,
					type: "main",
					orchestratorAgent: "claude-code",
					sessions,
				},
			];
		},
		{ pid: projectId, empty: Boolean(options.empty), onlyArchived: Boolean(options.onlyArchived) },
	);

	await page.route("**/api/v1/sessions/**", (route) => {
		const pathname = new URL(route.request().url()).pathname;
		if (pathname.endsWith("/conversation") && route.request().method() === "GET") {
			return route.fulfill({
				json: {
					conversationId: "conv-board-1",
					sessionId: "s-work",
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
}

test.describe("Project Board tab and empty project board", () => {
	test("aligns Your turn count with sidebar, strip, and header, supports filtering, menus, and Archive navigation", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await setupBoardFixture(page, { shell: true, projectId: "ao-demo" });
		await page.goto("/#/projects/ao-demo");

		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("map-button")).toHaveCount(0);
		await expect(page.getByTestId("studio-button")).toHaveCount(0);

		const working = page.getByRole("region", { name: "Working sessions" });
		const checking = page.getByRole("region", { name: "Checking sessions" });
		const yourTurn = page.getByRole("region", { name: "Your turn sessions" });
		const ready = page.getByRole("region", { name: "Ready to merge sessions" });

		await expect(yourTurn).toBeVisible();
		await expect(yourTurn.getByText("Dark mode for the editor")).toBeVisible();
		await expect(yourTurn.getByText("Plan needs your yes")).toBeVisible();

		// 5 Needs you items: crew plan + question + CI auto-fix off + idle merge conflict + awaiting review.
		await expect(yourTurn.getByTestId("board-session-card")).toHaveCount(5);
		await expect(page.getByTestId("shell-menu-needs")).toContainText("5");
		await expect(page.getByTestId("shell-strip-needs-you")).toContainText("5");
		await expect(page.getByTestId("shell-project-counts-ao-demo")).toContainText("5");
		await expect(page.getByTestId("project-header-readout")).toContainText("5 need you");

		for (const title of [
			"Dark mode for the editor",
			"Confirm retry limit",
			"Cache user avatars",
			"Rebase checkout migration",
			"Tidy the settings page",
		]) {
			await expect(yourTurn.getByText(title)).toBeVisible();
		}
		for (const excluded of [
			"Auto-fixing CI failure",
			"Address reviewer comments",
			"Resolving conflict live",
			"Bump Go to 1.27",
			"Fix flaky upload test",
		]) {
			await expect(yourTurn.getByText(excluded)).toHaveCount(0);
		}

		await expect(working.getByText("Fix login redirect")).toBeVisible();
		await expect(working.getByText("Resolving conflict live")).toBeVisible();
		await expect(checking.getByText("Add rate limit headers")).toBeVisible();
		await expect(checking.getByText("Auto-fixing CI failure")).toBeVisible();
		await expect(checking.getByText("Address reviewer comments")).toBeVisible();
		await expect(ready.getByText("Bump Go to 1.27")).toBeVisible();
		await expect(ready.getByText("Fix flaky upload test")).toBeVisible();

		// Filter board focuses on Cmd/Ctrl+F, narrows cards, and clears on Escape.
		const mod = process.platform === "darwin" ? "Meta" : "Control";
		const filterBox = page.getByRole("searchbox", { name: "Filter board" });
		await page.keyboard.press(`${mod}+f`);
		await expect(filterBox).toBeFocused();
		await filterBox.fill("avatars");
		await expect(page.getByTestId("board-session-card")).toHaveCount(1);
		await expect(yourTurn.getByText("Cache user avatars")).toBeVisible();
		await filterBox.press("Escape");
		await expect(filterBox).toHaveValue("");
		await expect(yourTurn.getByTestId("board-session-card")).toHaveCount(5);

		// Right-click a session card shows the unified session menu.
		await working.getByText("Fix login redirect").click({ button: "right" });
		const sessionMenu = page.getByRole("menu").last();
		await expect(sessionMenu).toBeVisible();
		const sessionMenuItems = await sessionMenu.evaluate((node) =>
			Array.from(node.querySelectorAll('[role="menuitem"]')).map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim()),
		);
		expect(sessionMenuItems).toEqual([
			"Open↵",
			"Rename",
			"Pin",
			"Fork",
			"Open in",
			"Open pull request",
			"Copy branch name",
			"Copy link",
			expect.stringMatching(/^Copy path/),
			expect.stringMatching(/^Archive/),
		]);
		await page.keyboard.press("Escape");
		await expect(page.getByRole("menu")).toHaveCount(0);

		// Right-click a crew board card shows the unified crew session menu.
		await yourTurn.getByText("Dark mode for the editor").click({ button: "right" });
		const crewMenu = page.getByRole("menu").last();
		await expect(crewMenu).toBeVisible();
		const crewMenuItems = await crewMenu.evaluate((node) =>
			Array.from(node.querySelectorAll('[role="menuitem"]')).map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim()),
		);
		expect(crewMenuItems).toEqual(["Open crew session↵", "Crew tab", "Rename"]);
		await page.keyboard.press("Escape");
		await expect(page.getByRole("menu")).toHaveCount(0);

		// Footer Archive opens the Archive page filtered to ao-demo.
		const footerButton = page.getByRole("button", { name: "Archive, 2" });
		await expect(footerButton).toBeVisible();
		await footerButton.click();
		await expect(page).toHaveURL(/#\/archive\?project=ao-demo$/);
		await expect(page.getByTestId("shell-archive")).toHaveAttribute("data-archive-project", "ao-demo");
		await expect(page.getByTestId("archive-readout")).toContainText("ao-demo");
	});

	test("renders four empty lanes on an empty project and starts a New session", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await setupBoardFixture(page, { shell: true, projectId: "mobile-app", empty: true });
		await page.goto("/#/projects/mobile-app");

		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });
		await fakeCrew(page, (engine) => engine.setScenario("empty"));

		const emptyBoard = page.getByTestId("shell-board-empty");
		await expect(emptyBoard).toBeVisible({ timeout: 10_000 });
		await expect(page.getByTestId("project-header-toolbar")).toHaveCount(0);
		await expect(page.getByTestId("project-header-new-session")).toHaveAttribute("data-variant", "secondary");

		const emptyLanes = page.getByTestId("shell-board-empty-lanes");
		await expect(emptyLanes).toContainText("Working");
		await expect(emptyLanes).toContainText("Checking");
		await expect(emptyLanes).toContainText("Your turn");
		await expect(emptyLanes).toContainText("Ready to merge");
		await expect(emptyBoard.getByRole("heading", { level: 2, name: "No sessions yet" })).toBeVisible();

		await page.getByTestId("board-empty-new-session").click();
		await expect(page).toHaveURL(/#\/new/);
	});

	test("shows the empty project board when the last session is archived while keeping the Archive footer", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await setupBoardFixture(page, { shell: true, projectId: "mobile-app", onlyArchived: true });
		await page.goto("/#/projects/mobile-app");

		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });
		await fakeCrew(page, (engine) => engine.setScenario("empty"));

		await expect(page.getByTestId("shell-board-empty")).toBeVisible({ timeout: 10_000 });
		const footerButton = page.getByRole("button", { name: "Archive, 1" });
		await expect(footerButton).toBeVisible();
		await footerButton.click();
		await expect(page).toHaveURL(/#\/archive\?project=mobile-app$/);
	});

	test("preserves upstream Board lanes, search label, topbar, and Archive modal when shell is disabled", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");
		await setupBoardFixture(page, { shell: false, projectId: "ao-demo" });
		await page.goto("/#/projects/ao-demo");

		await expect(page.getByTestId("board-topbar-label")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("shell-project-header")).toHaveCount(0);
		await expect(page.getByRole("searchbox", { name: "Search through board" })).toBeVisible();

		const inReview = page.getByRole("region", { name: "In review sessions" });
		await expect(inReview.getByText("Address reviewer comments")).toBeVisible();

		const archiveBtn = page.getByRole("button", { name: "Archived sessions, 2" });
		await expect(archiveBtn).toHaveAttribute("aria-haspopup", "dialog");
		await archiveBtn.click();
		await expect(page.getByRole("dialog", { name: "Archived sessions" })).toBeVisible();
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	});
});
