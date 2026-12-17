import { expect, test, type Page } from "@playwright/test";
import { setupCodemap } from "../support/codemap";
import { fakeCrew, setupCrewStudio } from "../support/crew-studio";
import { installFakeAgent } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });

async function installStudioBridgeStub(page: Page) {
	await page.addInitScript(() => {
		const calls: Array<{ fn: string; arg: unknown }> = [];
		(window as unknown as { __studioBridgeCalls: typeof calls }).__studioBridgeCalls = calls;
		(window as unknown as { aoStudio: unknown }).aoStudio = {
			popOut: async (id: string) => {
				calls.push({ fn: "popOut", arg: id });
			},
			dockBack: async () => {
				calls.push({ fn: "dockBack", arg: null });
			},
			focus: async () => {
				calls.push({ fn: "focus", arg: null });
			},
			setKeepOnTop: async (on: boolean) => {
				calls.push({ fn: "setKeepOnTop", arg: on });
			},
			state: async () => ({ projectId: null, keepOnTop: false }),
			onChange: () => () => undefined,
			onDockedBack: () => () => undefined,
			openRoom: async (req: unknown) => {
				calls.push({ fn: "openRoom", arg: req });
			},
			onShowRoom: () => () => undefined,
			openSession: async (req: unknown) => {
				calls.push({ fn: "openSession", arg: req });
			},
			onShowSession: () => () => undefined,
		};
	});
}

test.describe("Map and Studio project tabs (shell enabled)", () => {
	test("Map tab keeps sidebar and strip, separates Cmd+K Command bar from Cmd+F Map search, preserves main window on Pop out, and layers Escape", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		const projectId = "ao-demo";
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.crew.autoplay", "0");
			localStorage.setItem("ao.theme", "dark");
			localStorage.setItem("ao.material", "solid");
		});
		await setupCodemap(page, { projectId, withPopOutBridge: true });

		await page.goto(`/#/projects/${projectId}`);
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });

		// Navigate from Board to Map tab.
		await page.getByTestId("project-tab-map").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/map$/);

		// Compact header, sidebar, and strip remain visible; duplicate pill & Exit are hidden.
		await expect(page.getByTestId("shell-project-header")).toHaveAttribute("data-project-header-compact", "true");
		await expect(page.getByTestId("project-tab-map")).toHaveAttribute("aria-selected", "true");
		await expect(page.locator('[data-slot="sidebar-container"]')).toBeVisible();
		await expect(page.getByTestId("shell-strip")).toBeVisible();
		await expect(page.getByTestId("map-overview-canvas")).toBeVisible();
		await expect(page.getByTestId("map-project-pill")).toHaveCount(0);
		await expect(page.getByTestId("map-exit")).toHaveCount(0);

		// Vocabulary & Bridge tokens (dark and light).
		await expect(page.getByTestId("map-holo-toggle")).toContainText("Tilt");
		await expect(page.getByTestId("map-upward-warning")).toContainText("Breaks the layering.");
		await expect(page.getByTestId("map-status-bar")).toContainText("breaks the layering");
		const darkBg = await page.evaluate(() =>
			getComputedStyle(document.querySelector(".map-root")!).getPropertyValue("--map-bg-canvas").trim(),
		);
		expect(darkBg).toBe("#04070c");

		await page.evaluate(() => {
			document.documentElement.dataset.theme = "light";
		});
		const lightBg = await page.evaluate(() =>
			getComputedStyle(document.querySelector(".map-root")!).getPropertyValue("--map-bg-canvas").trim(),
		);
		expect(lightBg).toBe("#f2f6f9");
		await page.evaluate(() => {
			document.documentElement.dataset.theme = "dark";
		});

		const mod = process.platform === "darwin" ? "Meta" : "Control";
		await expect(page.getByTestId("map-search-trigger")).toContainText(process.platform === "darwin" ? "⌘F" : "Ctrl+F");

		// Cmd/Ctrl+K opens Command bar, NOT Map search.
		await page.keyboard.press(`${mod}+k`);
		await expect(page.getByRole("dialog", { name: "Command bar" })).toBeVisible();
		await expect(page.getByTestId("map-search-dialog")).toHaveCount(0);
		await page.keyboard.press("Escape");
		await expect(page.getByRole("dialog", { name: "Command bar" })).toHaveCount(0);
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/map$/);

		// Cmd/Ctrl+F opens Map search, Escape closes only search.
		await page.keyboard.press(`${mod}+f`);
		await expect(page.getByTestId("map-search-dialog")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByTestId("map-search-dialog")).toHaveCount(0);
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/map$/);

		// Key "2" toggles Tilt view on and back off.
		await page.keyboard.press("2");
		await expect(page.getByTestId("map-holo-canvas")).toBeVisible();
		await page.keyboard.press("2");
		await expect(page.getByTestId("map-overview-canvas")).toBeVisible();

		// Pop out invokes bridge and keeps the main window on Map.
		await page.getByTestId("map-pop-out").click();
		const mapCalls = await page.evaluate(() => (window as unknown as { __aoMapCalls?: string[] }).__aoMapCalls ?? []);
		expect(mapCalls).toContain(`popOut:${projectId}`);
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/map$/);

		// Drill into group -> Packages -> Escape returns to Overview -> second Escape returns to Board.
		await page.getByTestId("map-group-internal/service").dblclick();
		await expect(page.getByTestId("map-packages-canvas")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByTestId("map-packages-canvas")).toHaveCount(0);
		await expect(page.getByTestId("map-overview-canvas")).toBeVisible();

		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	});

	test("Studio tab keeps sidebar and strip, matches unified Needs you count, uses Bridge vocabulary, preserves main window on Pop out, and layers Escape", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		const projectId = "ao-demo";
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.crew.autoplay", "0");
		});
		await installStudioBridgeStub(page);
		await installFakeAgent(page, {
			projectId,
			projectName: projectId,
			expandProject: true,
			workers: [],
		});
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
							id: "ao-demo-ask",
							workspaceId: "ao-demo",
							workspaceName: "ao-demo",
							title: "Confirm retry limit",
							provider: "claude-code",
							kind: "worker",
							mode: "chat",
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
							title: "Cache user avatars",
							provider: "claude-code",
							kind: "worker",
							mode: "chat",
							status: "ci_failed",
							displayStatus: "CI failing",
							autoInjectCI: false,
							activity: { state: "idle", lastActivityAt: now },
							createdAt: now,
							updatedAt: now,
							prs: [],
						},
						{
							id: "ao-demo-changes",
							workspaceId: "ao-demo",
							workspaceName: "ao-demo",
							title: "Address review comments",
							provider: "claude-code",
							kind: "worker",
							mode: "chat",
							status: "changes_requested",
							displayStatus: "Changes requested",
							kanbanColumn: "needs_review",
							activity: { state: "idle", lastActivityAt: now },
							createdAt: now,
							updatedAt: now,
							prs: [],
						},
						{
							id: "ao-demo-approved",
							workspaceId: "ao-demo",
							workspaceName: "ao-demo",
							title: "Ready PR",
							provider: "claude-code",
							kind: "worker",
							mode: "chat",
							status: "approved",
							displayStatus: "Approved",
							kanbanColumn: "ready",
							activity: { state: "idle", lastActivityAt: now },
							createdAt: now,
							updatedAt: now,
							prs: [],
						},
					],
				},
			];
		});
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

		await page.goto(`/#/projects/${projectId}`);
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });

		// Switch to Studio tab from compact header.
		await page.getByTestId("project-tab-studio").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/studio$/);

		const studio = page.getByTestId("studio");
		await expect(studio).toBeVisible();
		await expect(page.getByTestId("shell-project-header")).toHaveAttribute("data-project-header-compact", "true");
		await expect(page.getByTestId("project-tab-studio")).toHaveAttribute("aria-selected", "true");
		await expect(page.locator('[data-slot="sidebar-container"]')).toBeVisible();
		await expect(page.getByTestId("shell-strip")).toBeVisible();
		await expect(page.getByTestId("studio-rail")).toHaveCount(0);
		await expect(studio.getByRole("button", { name: /Exit studio/ })).toHaveCount(0);
		await expect(page.getByTestId("studio-crew-session-switcher")).toContainText("Dark mode for the editor");
		await expect(page.getByTestId("studio-floor-label")).toHaveText("ao-demo · Dark mode for the editor");

		// Unified Needs you count: 1 awaiting crew plan + 1 question + 1 CI auto-fix off = 3 (changes requested & approved PR excluded).
		await expect(page.getByTestId("studio-needs-you-pill")).toContainText("Needs you 3");
		await expect(page.getByTestId("shell-strip-needs-you")).toHaveAttribute("data-count", "3");

		// Pop out calls bridge and leaves the main window on Studio.
		await page.getByTestId("studio-pop-out").click();
		const studioCalls = await page.evaluate(
			() => (window as unknown as { __studioBridgeCalls?: Array<{ fn: string; arg: unknown }> }).__studioBridgeCalls ?? [],
		);
		expect(studioCalls.some((c) => c.fn === "popOut" && c.arg === projectId)).toBe(true);
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/studio$/);

		// Switch crew to running, click Builder tag -> Hand over + QA next + Crew session tab visible.
		await fakeCrew(page, (engine) => engine.setScenario("running"));
		const stage = studio.getByTestId("studio-floor-stage");
		await expect(stage.locator('[data-floor-tag="builder"]')).toBeVisible({ timeout: 10_000 });
		await stage.locator('[data-floor-tag="builder"]').click();
		const panel = studio.getByTestId("studio-member-panel");
		await expect(panel).toBeVisible();
		await expect(panel.locator('[data-studio-cmd="pass-pen"]')).toContainText("Hand over");
		await expect(panel.getByTestId("studio-next-writer")).toContainText("QA next");
		await expect(panel.getByTestId("studio-member-tab-room")).toContainText("Crew session");

		// Escape closes member selection panel first, then next Escape navigates back to Board.
		await page.keyboard.press("Escape");
		await expect(panel).toHaveCount(0);
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/studio$/);

		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	});

	test("Studio shows a plain message instead of silently redirecting when crews are unavailable", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew", "1");
		});
		await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });

		await page.goto("/#/projects/no-such-project/studio");
		await expect(page).toHaveURL(/#\/projects\/no-such-project\/studio$/);
		await expect(page.getByTestId("studio-unavailable")).toBeVisible();
		await expect(page.getByTestId("studio-unavailable")).toContainText("Studio isn’t available for this project.");

		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/$/);
		await expect(page.getByTestId("shell-home")).toBeVisible();
	});
});

test.describe("Map and Studio shell-off parity", () => {
	test("Map keeps standalone overlay chrome and Pop-out return-to-board when shell is disabled", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");
		const projectId = "ao-demo";
		await setupCodemap(page, { projectId, withPopOutBridge: true });

		await page.goto(`/#/projects/${projectId}`);
		await page.getByTestId("map-button").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/map$/);
		await expect(page.getByTestId("shell-project-header")).toHaveCount(0);
		await expect(page.getByTestId("map-project-pill")).toBeVisible();
		await expect(page.getByTestId("map-exit")).toBeVisible();

		await page.getByTestId("map-pop-out").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	});

	test("Studio keeps standalone dialog overlay, legacy copy, and redirect when unavailable with shell disabled", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");
		const projectId = "ao-demo";
		await installStudioBridgeStub(page);
		await setupCrewStudio(page, projectId);

		await page.goto(`/#/projects/${projectId}`);
		await page.getByTestId("studio-button").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/studio$/);

		const studio = page.getByRole("dialog", { name: "Studio" });
		await expect(studio).toBeVisible();
		await expect(page.getByTestId("shell-project-header")).toHaveCount(0);
		await expect(studio.getByTestId("studio-rail")).toBeVisible();
		await expect(studio.getByRole("button", { name: "Open the room" })).toBeVisible();
		await expect(studio.getByRole("button", { name: /Exit studio/ })).toBeVisible();

		await studio.getByRole("button", { name: "Pop out" }).click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		await page.goto("/#/projects/no-such-project/studio");
		await expect(page).not.toHaveURL(/studio/);
		await expect(page.getByTestId("studio-unavailable")).toHaveCount(0);
	});
});
