import { expect, test, type Locator, type Page } from "@playwright/test";

// Regression guard for #366 (macOS): the sidebar's "Agent Orchestrator" brand
// must never sit under the TitlebarNav cluster, and the wordmark must stay
// readable. TitlebarNav now holds the brand itself, right after the sidebar
// toggle and beside the traffic lights: these tests lock that the brand never
// runs under either and the wordmark is not clipped.
//
// macOS-only: TitlebarNav (and the bug) gate on navigator.userAgent looking like
// a Mac, read once at module load. Force a Mac UA so this is deterministic
// regardless of the host/CI OS.
test.use({
	userAgent:
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
});

test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");

const brand = (page: Page) => page.locator('[data-slot="titlebar-brand"] [data-brand-label]');

// The three window buttons: src/main/window-chrome.ts puts them at 21,18.
const TRAFFIC_LIGHTS = { x: 21, y: 18, width: 54, height: 14 };

// Two boxes overlap iff they intersect on both axes.
function overlaps(a: { x: number; y: number; width: number; height: number }, b: typeof a) {
	return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

// The brand <span> has `truncate` (overflow:hidden), so it stays "visible" even
// when clipped to nothing. Compare scroll vs client width to prove the wordmark
// is actually fully rendered, not just present-but-clipped.
async function isTruncated(span: Locator) {
	return span.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
}

async function expectBrandClearsCluster(page: Page) {
	const toggle = page.locator('[data-slot="titlebar-nav"]').getByRole("button", { name: "Collapse sidebar" });
	await expect(toggle).toBeVisible();
	const span = brand(page);
	await expect(span).toBeVisible();
	await expect(span).toHaveText("Builder HQ");

	const toggleBox = await toggle.boundingBox();
	const brandBox = await span.boundingBox();
	expect(toggleBox).not.toBeNull();
	expect(brandBox).not.toBeNull();

	expect(overlaps(brandBox!, toggleBox!)).toBe(false);
	expect(overlaps(brandBox!, TRAFFIC_LIGHTS)).toBe(false);
	expect(overlaps(toggleBox!, TRAFFIC_LIGHTS)).toBe(false);
	expect(await isTruncated(span)).toBe(false);
}

test("home board route: brand clears the macOS titlebar cluster and stays readable", async ({ page }) => {
	await page.goto("/");
	await expect(page.getByText("Projects", { exact: true })).toBeVisible();
	await expectBrandClearsCluster(page);
});

test("project board route: brand clears the macOS titlebar cluster and stays readable", async ({ page }) => {
	await page.addInitScript(() => {
		window.localStorage.setItem("ao.openOrchestratorOnProjectClick", "false");
	});
	await page.goto("/");
	await expect(page.getByText("Projects", { exact: true })).toBeVisible();

	// In-app nav to /projects/:id (a hard load boots the router at the board).
	await page.locator('[data-sidebar="menu-button"]').filter({ hasText: "ao-demo" }).first().click();
	// The active project row marks itself aria-current=page once navigation lands.
	await expect(page.locator('[aria-current="page"]')).toBeVisible();

	await expectBrandClearsCluster(page);
});

test("brand stays put and readable when navigating board → session", async ({ page }) => {
	await page.goto("/");
	await expect(page.getByText("Projects", { exact: true })).toBeVisible();

	await page.getByRole("button", { name: "Toggle ao-demo sessions" }).click();
	const boardBrandBox = await brand(page).boundingBox();
	expect(boardBrandBox).not.toBeNull();

	await page.getByRole("button", { name: "Open Build screenshot-ready dashboard data" }).click();
	await expect(page).toHaveURL(/sessions\/demo-working/);
	await expect(page.getByRole("tablist", { name: "Open terminals" })).toBeVisible();

	const sessionBrandBox = await brand(page).boundingBox();
	expect(sessionBrandBox).not.toBeNull();
	// Persistent shell element: no vertical/horizontal jump across the transition.
	expect(Math.abs(sessionBrandBox!.x - boardBrandBox!.x)).toBeLessThanOrEqual(1);
	expect(Math.abs(sessionBrandBox!.y - boardBrandBox!.y)).toBeLessThanOrEqual(1);
	await expectBrandClearsCluster(page);
});
