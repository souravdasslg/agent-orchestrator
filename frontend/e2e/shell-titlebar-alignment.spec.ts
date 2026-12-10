// Fork twin of e2e/titlebar-alignment.spec.ts for the redesigned Sharp-list shell (VITE_AO_SHELL=1).
// Verifies session navigation stays level when toggling the sharp-list sidebar (project row toggles directly).

import { expect, test } from "@playwright/test";
import { installFakeAgent } from "./support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });

test("session navigation topbar stays level when sharp-list sidebar toggles", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("ao.shell", "1"));
	await installFakeAgent(page, {
		projectId: "fake-proj",
		projectName: "fake-proj",
		expandProject: true,
		workers: [{ id: "w1", title: "Chrome worker", mode: "chat", activity: "idle" }],
	});

	await page.goto("/#/");
	await page.getByRole("button", { name: "Open Chrome worker", exact: true }).click();
	const topbar = page.locator('[data-testid="session-topbar-host"]');
	await expect(topbar).toBeVisible();
	const before = await topbar.boundingBox();
	expect(before).not.toBeNull();

	// Collapse sidebar via Ctrl/Meta+B and verify topbar vertical alignment stays level.
	await page.keyboard.press(process.platform === "darwin" ? "Meta+b" : "Control+b");
	await expect(page.getByTestId("shell-sidebar-rail")).toBeVisible();
	const after = await topbar.boundingBox();
	expect(after).not.toBeNull();
	expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThanOrEqual(2);
});

test("shell header aligns logo with menu icons, pins toggle 8px inside sidebar right edge across widths, and never overlaps", async ({
	page,
}) => {
	await page.addInitScript(() => localStorage.setItem("ao.shell", "1"));
	await installFakeAgent(page, {
		projectId: "fake-proj",
		projectName: "fake-proj",
		workers: [],
	});

	await page.goto("/#/");
	const sidebar = page.locator('[data-slot="sidebar-container"]');
	const brand = page.locator('[data-slot="titlebar-brand"] [data-sidebar-brand]');
	const toggle = page.locator('[data-slot="titlebar-nav"] button[aria-label="Collapse sidebar"]');
	const menuIcon = page.locator('[data-testid="shell-menu-home"] svg').first();

	await expect(sidebar).toBeVisible();
	await expect(brand).toBeVisible();
	await expect(toggle).toBeVisible();
	await expect(menuIcon).toBeVisible();

	const sidebarBox1 = await sidebar.boundingBox();
	const brandBox1 = await brand.boundingBox();
	const toggleBox1 = await toggle.boundingBox();
	const menuIconBox1 = await menuIcon.boundingBox();
	expect(sidebarBox1 && brandBox1 && toggleBox1 && menuIconBox1).toBeTruthy();

	// Logo sits in the corner aligned with the menu icons (no traffic-light reserve in preview).
	expect(Math.abs(brandBox1!.x - menuIconBox1!.x)).toBeLessThanOrEqual(1);
	// Toggle right edge is 8px inside the sidebar's right edge.
	const sidebarRight1 = sidebarBox1!.x + sidebarBox1!.width;
	const toggleRight1 = toggleBox1!.x + toggleBox1!.width;
	expect(Math.abs(sidebarRight1 - toggleRight1 - 8)).toBeLessThanOrEqual(1);
	expect(brandBox1!.x + brandBox1!.width).toBeLessThan(toggleBox1!.x);

	// Widen the sidebar via its resize handle and confirm the toggle follows it.
	const resizeHandle = page.locator('[data-slot="sidebar"] [role="separator"], [data-slot="sidebar-container"] [data-resize-handle]').first();
	if ((await resizeHandle.count()) > 0) {
		const handleBox = await resizeHandle.boundingBox();
		if (handleBox) {
			await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
			await page.mouse.down();
			await page.mouse.move(handleBox.x + 80, handleBox.y + handleBox.height / 2, { steps: 6 });
			await page.mouse.up();
		}
	} else {
		await page.evaluate(() => {
			const scope = document.querySelector<HTMLElement>('[data-slot="sidebar"]');
			const gap = scope?.querySelector<HTMLElement>('[data-slot="sidebar-gap"]');
			const container = scope?.querySelector<HTMLElement>('[data-slot="sidebar-container"]');
			gap?.style.setProperty("--ao-sidebar-w", "320px");
			container?.style.setProperty("--ao-sidebar-w", "320px");
		});
	}

	await expect
		.poll(async () => Math.round((await sidebar.boundingBox())?.width ?? 0))
		.toBeGreaterThan(Math.round(sidebarBox1!.width) + 20);

	const sidebarBox2 = await sidebar.boundingBox();
	const toggleBox2 = await toggle.boundingBox();
	expect(sidebarBox2 && toggleBox2).toBeTruthy();
	const sidebarRight2 = sidebarBox2!.x + sidebarBox2!.width;
	const toggleRight2 = toggleBox2!.x + toggleBox2!.width;
	expect(Math.abs(sidebarRight2 - toggleRight2 - 8)).toBeLessThanOrEqual(1);

	// Narrow to the minimum sidebar width (200px) and verify brand and toggle never overlap.
	await page.evaluate(() => {
		const scope = document.querySelector<HTMLElement>('[data-slot="sidebar"]');
		const gap = scope?.querySelector<HTMLElement>('[data-slot="sidebar-gap"]');
		const container = scope?.querySelector<HTMLElement>('[data-slot="sidebar-container"]');
		gap?.style.setProperty("--ao-sidebar-w", "200px");
		container?.style.setProperty("--ao-sidebar-w", "200px");
	});
	await expect.poll(async () => Math.round((await sidebar.boundingBox())?.width ?? 0)).toBeLessThanOrEqual(205);

	const narrowSidebar = await sidebar.boundingBox();
	const narrowBrand = await brand.boundingBox();
	const narrowToggle = await toggle.boundingBox();
	expect(narrowSidebar && narrowBrand && narrowToggle).toBeTruthy();
	expect(narrowBrand!.x + narrowBrand!.width).toBeLessThanOrEqual(narrowToggle!.x);
	expect(Math.abs(narrowSidebar!.x + narrowSidebar!.width - (narrowToggle!.x + narrowToggle!.width) - 8)).toBeLessThanOrEqual(1);
});

test("shell header places logo and toggle below macOS traffic lights aligned with menu icons", async ({ page }) => {
	await page.addInitScript(() => {
		localStorage.setItem("ao.shell", "1");
		const mark = () => {
			if (document.documentElement) document.documentElement.dataset.aoPlatform = "darwin";
		};
		mark();
		document.addEventListener("DOMContentLoaded", mark);
	});
	await installFakeAgent(page, {
		projectId: "fake-proj",
		projectName: "fake-proj",
		workers: [],
	});

	await page.goto("/#/");
	const sidebar = page.locator('[data-slot="sidebar-container"]');
	const brand = page.locator('[data-slot="titlebar-brand"] [data-sidebar-brand]');
	const toggle = page.locator('[data-slot="titlebar-nav"] button[aria-label="Collapse sidebar"]');
	const menuIcon = page.locator('[data-testid="shell-menu-home"] svg').first();

	await expect(brand).toBeVisible();
	await expect(toggle).toBeVisible();
	await expect(menuIcon).toBeVisible();

	const sidebarBox = await sidebar.boundingBox();
	const brandBox = await brand.boundingBox();
	const toggleBox = await toggle.boundingBox();
	const menuIconBox = await menuIcon.boundingBox();
	expect(sidebarBox && brandBox && toggleBox && menuIconBox).toBeTruthy();

	// Logo aligns with menu icons below the traffic-light band; toggle sits 8px inside sidebar right edge.
	expect(brandBox!.y).toBeGreaterThanOrEqual(50);
	expect(Math.abs(brandBox!.x - menuIconBox!.x)).toBeLessThanOrEqual(1);
	expect(Math.abs(sidebarBox!.x + sidebarBox!.width - (toggleBox!.x + toggleBox!.width) - 8)).toBeLessThanOrEqual(1);
	expect(brandBox!.x + brandBox!.width).toBeLessThan(toggleBox!.x);
});
