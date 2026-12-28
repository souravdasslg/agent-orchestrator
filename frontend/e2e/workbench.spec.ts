import { expect, test } from "@playwright/test";
import { openInspector } from "./support/open-inspector";

// The Playwright web server serves the browser build (VITE_NO_ELECTRON=1), so
// useWorkspaceQuery serves the deterministic preview fixtures from
// lib/mock-data.ts instead of hitting a daemon. The tests run in Chromium
// (no window.ao), so the terminal shows its browser-preview surface.
// The shell has its own twin: shell-smoke-t0.spec.ts.
test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");

const WORKER = "Build screenshot-ready dashboard data";

test("renders the orchestrator-first workbench shell", async ({ page }) => {
	await page.goto("/");
	const sidebar = page.locator('[data-slot="sidebar-container"]');
	// The Projects group: a project's own row opens its orchestrator, and its workers sit under it.
	await expect(sidebar.getByRole("button", { name: "Projects", exact: true })).toBeVisible();
	await expect(sidebar.getByRole("button", { name: /^Open ao-demo orchestrator/ })).toBeVisible();
	const worker = sidebar.getByRole("button", { name: `Open ${WORKER}`, exact: true });
	await expect(worker).toHaveCount(0);
	await sidebar.getByRole("button", { name: "Toggle ao-demo sessions" }).click();
	await expect(worker).toBeVisible();
});

test("deep-links into a worker session", async ({ page }) => {
	await page.goto("/#/projects/ao-demo/sessions/demo-working");
	// Worker view = its tab, its terminal and the way back to the orchestrator.
	const tabs = page.getByRole("tablist", { name: "Open terminals" });
	await expect(tabs.getByRole("tab", { name: new RegExp(`^${WORKER}`) })).toHaveAttribute("aria-selected", "true");
	await expect(page.getByRole("tabpanel", { name: `${WORKER} terminal` })).toContainText("demo/dashboard-screenshot");
	await expect(page.getByRole("button", { name: /^Open orchestrator/ })).toBeVisible();
});

test("drilling into a worker opens its branch in the inspector", async ({ page }) => {
	await page.goto("/");
	const sidebar = page.locator('[data-slot="sidebar-container"]');
	await sidebar.getByRole("button", { name: "Toggle ao-demo sessions" }).click();
	await sidebar.getByRole("button", { name: `Open ${WORKER}`, exact: true }).click();
	await expect(page).toHaveURL(/sessions\/demo-working/);

	const inspector = await openInspector(page);
	await expect(inspector.getByRole("tab", { name: "Summary" })).toHaveAttribute("aria-selected", "true");
	await expect(inspector.getByRole("region", { name: "Branch" })).toContainText("demo/dashboard-screenshot");
	await expect(inspector.getByRole("tab", { name: "Files" })).toBeVisible();
});
