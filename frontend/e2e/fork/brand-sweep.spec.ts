import { expect, test } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";
import { assertNoBrandLeaks } from "./brand-sweep-helpers";

test.use({ viewport: { width: 1440, height: 900 } });
test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");

test("walks every route, settings section, palette, and onboarding intro chat with no product-name leaks", async ({ page }) => {
	await installFakeAgent(page, {
		projectId: "demo-repo",
		projectName: "demo-repo",
		workers: [{ id: "w-1", title: "Sample worker task" }],
	});

	await page.goto("/#/");
	await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });
	await assertNoBrandLeaks(page, "home");

	await page.goto("/#/bots/bot-1");
	await expect(page).toHaveURL(/#\/$/);

	const routes = [
		"/#/usage",
		"/#/threads",
		"/#/sessions",
		"/#/pull-requests",
		"/#/plans",
		"/#/new",
		"/#/automations",
		"/#/artifacts",
		"/#/projects/demo-repo",
		"/#/projects/demo-repo/studio",
		"/#/projects/demo-repo/map",
		"/#/projects/demo-repo/crew",
		"/#/projects/demo-repo/crew/manage",
		"/#/projects/demo-repo/settings",
		"/#/projects/demo-repo/sessions/w-1",
	];
	for (const route of routes) {
		await page.goto(route);
		await page.waitForTimeout(250);
		await assertNoBrandLeaks(page, route);
		if (route.endsWith("/settings")) {
			await page.keyboard.press("Escape");
			await page.waitForTimeout(100);
		}
	}

	await page.goto("/#/settings");
	const settingsSidebar = page.locator('[data-slot="sidebar-container"]');
	await expect(settingsSidebar.getByRole("button", { name: "Appearance", exact: true })).toBeVisible({ timeout: 15_000 });
	for (const hidden of ["Mobile", "Remote hosts", "Upgrade", "Teams", "Compute", "API keys", "Notifications", "Coder"]) {
		await expect(settingsSidebar.getByRole("button", { name: hidden, exact: true })).toHaveCount(0);
	}
	const isMac = await page.evaluate(() => /Mac/i.test(navigator.platform || navigator.userAgent));
	const expectedSections = [
		"Appearance",
		"Agents",
		"Sessions and chat",
		"Browser and computer use",
		"Shortcuts",
		isMac ? "This Mac" : "This computer",
		"Labs",
		"Updates and about",
	];
	for (const section of expectedSections) {
		const navBtn = settingsSidebar.getByRole("button", { name: section, exact: true }).first();
		await expect(navBtn, `Expected Settings section "${section}" to be visible`).toBeVisible();
		await navBtn.click();
		await page.waitForTimeout(150);
		await assertNoBrandLeaks(page, `settings:${section}`);
	}

	await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
	const paletteInput = page.locator('input[placeholder*="Search"], input[aria-label*="Search"], [cmdk-input]').first();
	await expect(paletteInput, "Command palette input must open on Cmd/Ctrl+K").toBeVisible({ timeout: 5_000 });
	await assertNoBrandLeaks(page, "command-palette:empty");
	await paletteInput.fill("Connect mobile");
	await page.waitForTimeout(150);
	await expect(page.getByRole("option", { name: /^Connect mobile/i })).toHaveCount(0);
	await paletteInput.fill("bot");
	await page.waitForTimeout(150);
	await assertNoBrandLeaks(page, "command-palette:bot-search");
	await page.keyboard.press("Escape");

	// Open a clean home page for onboarding intro chat
	await page.goto("/#/?fresh=1");
	await page.reload();
	await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });
	await page.evaluate(async ([funnelPath, chatPath]) => {
		const funnel = (await import(/* @vite-ignore */ funnelPath)) as { startFirstTaskFunnel: () => void };
		const chat = (await import(/* @vite-ignore */ chatPath)) as { openIntroChat: () => void };
		funnel.startFirstTaskFunnel();
		chat.openIntroChat();
	}, ["/src/renderer/components/onboarding/FirstTaskFunnel.tsx", "/src/renderer/lib/intro-chat.ts"] as const);
	await expect(page.getByText("Hi. What do you want Builder HQ to help with?")).toBeVisible({ timeout: 15_000 });
	await assertNoBrandLeaks(page, "onboarding-intro-chat");
});

test("hides cloud sections and sign-in even when daemon reports cloudEnabled and a signed-in session exists", async ({ page }) => {
	await page.addInitScript(() => {
		const w = window as unknown as Record<string, any>;
		if (w.ao?.cloud) {
			w.ao.cloud.getSession = async () => ({
				user: { id: "u-1", email: "user@example.test", name: "Test User" },
				accessToken: "fake-token",
			});
		}
	});
	await installFakeAgent(page, { projectId: "demo-repo", projectName: "demo-repo", workers: [] });
	await page.route("**/api/v1/settings", async (route) => {
		if (route.request().method() === "GET") {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					status: "ok",
					cloudEnabled: true,
					localEnabled: true,
					botsExperience: true,
					commitAttribution: false,
					cloudControlPlaneUrl: "https://api.aoagents.dev",
				}),
			});
			return;
		}
		await route.continue();
	});

	await page.goto("/#/settings");
	const settingsSidebar = page.locator('[data-slot="sidebar-container"]');
	await expect(settingsSidebar.getByRole("button", { name: "Appearance", exact: true })).toBeVisible({ timeout: 15_000 });
	for (const hidden of ["Mobile", "Remote hosts", "Upgrade", "Teams", "Compute", "API keys", "Notifications", "Coder"]) {
		await expect(settingsSidebar.getByRole("button", { name: hidden, exact: true })).toHaveCount(0);
	}
	await assertNoBrandLeaks(page, "settings-with-cloudEnabled");
});
