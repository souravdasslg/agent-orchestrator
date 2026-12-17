import { expect, test, type Page } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });

async function setupOverlaysFixture(page: Page, options: { shell?: boolean; theme?: "dark" | "light" } = {}) {
	const shell = options.shell ?? true;
	const theme = options.theme ?? "dark";
	await page.addInitScript(
		({ enableShell, resolvedTheme }) => {
			localStorage.setItem("ao.shell", enableShell ? "1" : "0");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.plans", "1");
			localStorage.setItem("ao.crew.autoplay", "0");
			localStorage.setItem("ao.sidebar.expanded-projects", JSON.stringify({ "ao-demo": true }));
			localStorage.setItem("ao-theme", resolvedTheme);
		},
		{ enableShell: shell, resolvedTheme: theme },
	);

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
				status: "working",
				activity: "active",
				branch: "fix/login-redirect",
			},
			{
				id: "ao-demo-ask",
				title: "Cache user avatars",
				mode: "chat",
				provider: "claude-code",
				status: "needs_input",
				activity: "waiting_input",
				branch: "fix/avatar-cache",
			},
		],
	});

	await page.route("**/api/v1/sessions/ao-demo-work/**", (route) => {
		const pathname = new URL(route.request().url()).pathname;
		if (pathname.endsWith("/conversation") && route.request().method() === "GET") {
			return route.fulfill({
				json: {
					conversationId: "conv-work",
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
		if (pathname.endsWith("/pr")) {
			return route.fulfill({ json: { prs: [], linkedPrs: [] } });
		}
		return route.fulfill({ json: {} });
	});
	await page.route("**/api/v1/sessions/search*", (route) => route.fulfill({ json: { results: [] } }));
	await page.route("**/api/v1/sessions/search/status*", (route) =>
		route.fulfill({ json: { state: "ready", pendingSources: 0 } }),
	);
	await page.route("**/api/v1/chat/search*", (route) => route.fulfill({ json: { results: [] } }));
}

test.describe("Command bar, shortcut sheet, and menus overlays", () => {
	test("Command bar empty quick-switch, typed search with highlights, light theme, and nested Esc", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await setupOverlaysFixture(page, { shell: true, theme: "dark" });
		const mod = process.platform === "darwin" ? "Meta" : "Control";

		await page.goto("/#/");
		await expect(page.locator("main").first()).toBeVisible({ timeout: 15_000 });

		// Empty quick-switch mode via Cmd+K.
		await page.keyboard.press(`${mod}+k`);
		const dialog = page.getByRole("dialog", { name: "Command bar" });
		await expect(dialog).toBeVisible();
		await expect(dialog).toHaveAttribute("data-bhq-command-bar", "true");
		await expect(dialog).toHaveAttribute("data-empty-query", "true");
		await expect(dialog.getByText("Recent sessions", { exact: true })).toBeVisible();
		await expect(dialog.getByText("Go to", { exact: true })).toBeVisible();

		// Needs you row shows BOTH amber live count and shortcut key caps.
		const needsOption = dialog.getByRole("option", { name: /^Needs you/ });
		await expect(needsOption).toBeVisible();
		await expect(needsOption.locator('[data-bhq-cmd-state="true"][data-bhq-state-tone="warn"]')).toBeVisible();
		expect(await needsOption.locator('[data-slot="shortcut-caps"] kbd').count()).toBeGreaterThanOrEqual(2);

		// Empty footer hints match Bridge specification.
		const footer = dialog.locator('[data-slot="command-footer"]');
		await expect(footer).toContainText("Move");
		await expect(footer).toContainText("Open");
		await expect(footer).toContainText("type to search everything");
		await expect(footer).toContainText("Close");

		// Typed query mode: highlights match, updates footer, shows In ao-demo & Show all results.
		const input = dialog.getByPlaceholder("Search sessions, projects and commands");
		await input.fill("demo");
		await expect(dialog).not.toHaveAttribute("data-empty-query", "true");
		await expect(dialog.getByText("In ao-demo", { exact: true })).toBeVisible();
		await expect(dialog.locator('[data-bhq-match="true"]').first()).toHaveText("demo");
		await expect(footer).toContainText("Show all results");

		// Nested view: ArrowRight on selected project opens project actions; first Esc pops back, second Esc closes.
		await input.press("ArrowRight");
		await expect(dialog.getByRole("option", { name: /^New session/ })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(dialog).toBeVisible();
		await expect(dialog.getByText("Recent sessions", { exact: true })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(dialog).toHaveCount(0);

		// Shift+Mod+P also opens Command bar; empty quick-switch Enter opens top recent session.
		await page.keyboard.press(`${mod}+Shift+P`);
		await expect(page.getByRole("dialog", { name: "Command bar" })).toBeVisible();
		await page.keyboard.press("Enter");
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/(crew\?job=job-1|sessions\/ao-demo-)/);

		// Light theme renders Command bar cleanly with light data-theme scope.
		await page.evaluate(() => {
			document.documentElement.dataset.theme = "light";
		});
		await page.keyboard.press(`${mod}+k`);
		const lightDialog = page.getByRole("dialog", { name: "Command bar" });
		await expect(lightDialog).toBeVisible();
		await expect(lightDialog).toHaveAttribute("data-bhq-command-bar", "true");
		await page.keyboard.press("Escape");
	});

	test("Keyboard shortcuts sheet opens on bare ? and Cmd+/, yields in inputs, searches, and customizes", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await setupOverlaysFixture(page, { shell: true });
		const mod = process.platform === "darwin" ? "Meta" : "Control";

		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });

		// Bare ? on board opens the Builder HQ shortcuts sheet.
		await page.keyboard.press("?");
		const sheet = page.getByTestId("fork-shortcuts-dialog");
		await expect(sheet).toBeVisible();
		await expect(page.getByTestId("fork-shortcuts-readout")).toContainText("? or");

		for (const section of [
			"General",
			"Panels",
			"In a project",
			"Go to",
			"Session",
			"Chat, terminal and page preview",
		]) {
			await expect(sheet.getByRole("group", { name: section })).toBeVisible();
		}
		for (const label of [
			"Command bar",
			"Find file",
			"Toggle details",
			"Open lead chat",
			"Home",
			"Needs you",
			"Plans",
			"Board",
			"Map",
			"Studio",
			"Crew",
			"Project settings",
			"Reload page preview",
		]) {
			await expect(sheet.getByText(label, { exact: true })).toBeVisible();
		}

		const text = (await sheet.textContent()) ?? "";
		expect(text).not.toMatch(/\b(inspector|orchestrator|command palette|needs attention|reload browser)\b/i);
		expect(text).not.toMatch(/\b(Hand over|Stop turn|Open in app)\b/);

		// Live search filters rows.
		const search = sheet.getByRole("searchbox", { name: "Search commands or keys" });
		await search.fill("details");
		await expect(sheet.getByText("Toggle details", { exact: true })).toBeVisible();
		await expect(sheet.getByText("Home", { exact: true })).toHaveCount(0);

		// Esc closes the sheet cleanly.
		await page.keyboard.press("Escape");
		await expect(sheet).toHaveCount(0);

		// Cmd+/ toggles open and closed.
		await page.keyboard.press(`${mod}+/`);
		await expect(page.getByTestId("fork-shortcuts-dialog")).toBeVisible();
		await page.keyboard.press(`${mod}+/`);
		await expect(page.getByTestId("fork-shortcuts-dialog")).toHaveCount(0);

		// Pressing ? inside the session chat composer types "?" instead of opening the sheet.
		await page.goto("/#/projects/ao-demo/sessions/ao-demo-work");
		await expect(page.getByTestId("shell-session-header")).toBeVisible({ timeout: 15_000 });
		const composer = page.getByRole("combobox", { name: "Message the agent" });
		await expect(composer).toBeVisible();
		await composer.click();
		await composer.press("?");
		await expect(composer).toContainText("?");
		await expect(page.getByTestId("fork-shortcuts-dialog")).toHaveCount(0);

		// Blur composer, press ?, then click Customize -> Settings > Shortcuts.
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.keyboard.press("?");
		const sheet2 = page.getByTestId("fork-shortcuts-dialog");
		await expect(sheet2).toBeVisible();
		await sheet2.getByRole("button", { name: "Customize" }).click();
		await expect(sheet2).toHaveCount(0);
		await expect(page.locator('[data-section="keyboard-shortcuts"]')).toBeVisible();
	});

	test("Project, Session, SessionHeader, and Crew menus include Bridge headers, keycaps, and disabled current Open", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await setupOverlaysFixture(page, { shell: true });

		await page.goto("/#/projects/ao-demo/sessions/ao-demo-work");
		await expect(page.getByTestId("shell-session-header")).toBeVisible({ timeout: 15_000 });

		// Project right-click menu shows header and single-letter keycaps.
		const projectRow = page.locator('[data-project-row="ao-demo"]');
		await projectRow.locator("button").first().click({ button: "right" });
		const projectMenu = page.getByRole("menu").last();
		await expect(projectMenu.locator('[data-shell-menu-header="true"]')).toContainText("ao-demo");
		expect(await projectMenu.locator('[data-shell-menu-caps="true"] kbd').count()).toBe(7);
		await page.keyboard.press("Escape");

		// SessionHeader overflow menu shows session header and disables Open with tooltip.
		await page.getByTestId("session-header-menu-trigger").click();
		const sessionMenu = page.getByRole("menu").last();
		await expect(sessionMenu.locator('[data-shell-menu-header="true"]')).toContainText("Fix login redirect");
		const openItem = sessionMenu.getByRole("menuitem", { name: "Open", exact: true });
		await expect(openItem).toHaveAttribute("data-disabled", "");
		await expect(openItem).toHaveAttribute("title", "You’re on this session");
		await page.keyboard.press("Escape");

		// Crew session right-click menu shows header and Crew tab wording.
		const crewRow = page.locator('[data-crew-job-row="job-1"]');
		await expect(crewRow).toBeVisible();
		await crewRow.locator('[data-crew-job-open="job-1"]').click({ button: "right" });
		const crewMenu = page.getByRole("menu").last();
		await expect(crewMenu.locator('[data-shell-menu-header="true"]')).toBeVisible();
		await expect(crewMenu.getByRole("menuitem", { name: "Crew tab" })).toBeVisible();
		await page.keyboard.press("Escape");
	});

	test("preserves upstream Command palette and Keyboard shortcuts behavior when shell is off", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");
		await setupOverlaysFixture(page, { shell: false });
		const mod = process.platform === "darwin" ? "Meta" : "Control";

		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("board-topbar-label")).toBeVisible({ timeout: 15_000 });

		// Bare ? does not open shortcuts dialog when shell is disabled.
		await page.keyboard.press("?");
		await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toHaveCount(0);

		// Cmd+/ opens upstream shortcuts dialog with upstream labels.
		await page.keyboard.press(`${mod}+/`);
		const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
		await expect(dialog).toBeVisible();
		await expect(page.getByTestId("fork-shortcuts-dialog")).toHaveCount(0);
		await expect(dialog.getByText("Toggle inspector", { exact: true })).toBeVisible();
		await page.keyboard.press("Escape");

		// Cmd+K opens upstream Command palette.
		await page.keyboard.press(`${mod}+k`);
		const palette = page.getByRole("dialog", { name: "Command palette" });
		await expect(palette).toBeVisible();
		await expect(palette).not.toHaveAttribute("data-bhq-command-bar", "true");
	});
});
