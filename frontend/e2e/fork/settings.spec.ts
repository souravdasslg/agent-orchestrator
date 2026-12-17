import { expect, test } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";

test.use({
	viewport: { width: 1440, height: 900 },
	userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36",
});

test.describe("Bridge app Settings", () => {
	test("opens app-only Settings from a session, navigates all 8 sections, searches, and closes back to the session", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.theme", "dark");
			localStorage.setItem("ao.material", "subtle");
		});
		await installFakeAgent(page, {
			platform: "MacIntel",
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
						conversationId: "conv-settings-e2e",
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
		await page.route("**/api/v1/mobile/status", (route) =>
			route.fulfill({
				json: {
					enabled: false,
					keepAwake: {
						supported: true,
						enabled: false,
						lidSupported: true,
						lidClosed: false,
						lidActive: false,
					},
				},
			}),
		);
		await page.route("**/api/v1/connectors", (route) =>
			route.fulfill({ json: { connectors: [] } }),
		);

		await page.goto("/#/projects/ao-demo/sessions/ao-demo-work");
		await expect(page.getByTestId("shell-session-header")).toBeVisible({ timeout: 15_000 });

		// Open Settings via footer button.
		await page.locator('[data-telemetry-id="sidebar.settings"]').click();
		await expect(page.getByTestId("settings-page")).toHaveAttribute("data-fork-settings", "true");

		const sidebar = page.locator('[data-slot="sidebar-container"]');
		await expect(sidebar.getByTestId("fork-settings-back")).toBeVisible();
		await expect(sidebar.getByTestId("fork-settings-footer")).toContainText("builder hq");

		const navButtons = sidebar.getByRole("navigation", { name: "Settings sections" }).getByRole("button");
		await expect(navButtons).toHaveCount(8);

		for (const hidden of ["Mobile", "Remote hosts", "Upgrade", "Teams", "Compute", "API keys", "Notifications", "Coder"]) {
			await expect(sidebar.getByRole("button", { name: hidden, exact: true })).toHaveCount(0);
		}

		// Appearance: Mode segmented control + Window material, no Color Theme picker.
		await expect(page.getByTestId("fork-settings-section-appearance")).toBeVisible();
		await expect(page.getByRole("button", { name: /color theme/i })).toHaveCount(0);
		await page.getByRole("radio", { name: "Light" }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
		await page.getByRole("radio", { name: "Dark" }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

		// Search "send": first Esc clears search, second Enter navigates to Sessions and chat.
		const search = sidebar.getByTestId("fork-settings-search");
		await search.fill("send");
		await expect(sidebar.getByTestId("fork-settings-search-results")).toBeVisible();
		await expect(sidebar.getByRole("option", { name: /Send key/i })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(search).toHaveValue("");
		await expect(page.getByTestId("settings-page")).toBeVisible();

		await search.fill("send");
		await search.press("Enter");
		await expect(page.getByTestId("fork-settings-section-sessions")).toBeVisible();
		await expect(page.getByRole("switch", { name: /open orchestrator/i })).toHaveCount(0);

		// Agents section.
		await sidebar.getByRole("button", { name: "Agents", exact: true }).click();
		await expect(page.getByTestId("fork-settings-section-agents")).toBeVisible();

		// Browser and computer use section combines both surfaces.
		await sidebar.getByRole("button", { name: "Browser and computer use", exact: true }).click();
		await expect(page.getByTestId("fork-settings-section-browser")).toBeVisible();

		// Shortcuts section renders real command catalog.
		await sidebar.getByRole("button", { name: "Shortcuts", exact: true }).click();
		await expect(page.getByTestId("fork-settings-section-shortcuts")).toBeVisible();
		await expect(page.locator('[data-section="keyboard-shortcuts"]')).toBeVisible();

		// This Mac section renders Stay awake + Remote access + ao command + Default editor.
		await sidebar.getByRole("button", { name: "This Mac", exact: true }).click();
		await expect(page.getByTestId("fork-settings-section-thisMac")).toBeVisible();
		await expect(page.getByTestId("general-remote-access")).toBeVisible();

		// Labs section: experiment cards hidden until Show experiments is turned on; Connectors opens inline.
		await sidebar.getByRole("button", { name: "Labs", exact: true }).click();
		await expect(page.getByTestId("fork-settings-section-labs")).toBeVisible();
		await expect(page.getByTestId("labs-experiments-grid")).toHaveCount(0);

		await page.getByRole("switch", { name: "Show experiments" }).click();
		await expect(page.getByTestId("labs-experiments-grid")).toBeVisible();
		await expect(page.getByRole("switch", { name: /split panes/i })).toHaveCount(0);
		await expect(page.getByRole("switch", { name: /attribution/i })).toHaveCount(0);

		await page.getByTestId("labs-open-connectors").click();
		await expect(page.getByTestId("fork-settings-labs-connectors")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByTestId("fork-settings-section-labs")).toBeVisible();

		// Updates and about section: version, privacy, help, Apache-2.0 credits.
		await sidebar.getByRole("button", { name: "Updates and about", exact: true }).click();
		await expect(page.getByTestId("fork-settings-section-about")).toBeVisible();
		await expect(page.getByTestId("settings-about-credits")).toContainText("Apache-2.0");

		// Escape closes Settings and returns directly to the originating session.
		await page.keyboard.press("Escape");
		await expect(page.getByTestId("settings-page")).toHaveCount(0);
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/ao-demo-work$/);
		await expect(page.getByTestId("shell-session-header")).toBeVisible();
	});

	test("keeps upstream SettingsPane untouched when shell is off", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");
		await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });

		await page.goto("/#/settings");
		await expect(page.getByTestId("settings-page")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("settings-page")).not.toHaveAttribute("data-fork-settings", "true");
		await expect(page.getByRole("button", { name: "General", exact: true })).toBeVisible();
	});
});
