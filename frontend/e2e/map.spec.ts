// Fork addition (Map): end-to-end tests covering Overview, Packages, Focus, Search,
// Trace, Data, Changes, Crew overlay, 2.5D Holo, pop-out & dock back, and Esc navigation.
import { expect, test } from "@playwright/test";
import { setupCodemap } from "./support/codemap";

const projectId = "agent-orchestrator";

test.use({ channel: "chrome", viewport: { width: 1440, height: 900 } });

test("Map opens from the board, navigates Overview/Packages/Focus/Search/Trace/Data/Changes/2.5D, and exits via Esc @T0", async ({ page }) => {
	await setupCodemap(page, { projectId, withPopOutBridge: true });
	await page.goto(`/#/projects/${projectId}`);

	// Open Map from the project board's top bar.
	await page.getByTestId("map-button").click();
	await expect(page).toHaveURL(new RegExp(`#/projects/${projectId}/map`));
	const screen = page.getByTestId("map-screen");
	await expect(screen).toBeVisible();

	// Overview renders real AO stats and groups.
	await expect(page.getByTestId("map-overview-canvas")).toBeVisible();
	await expect(page.getByTestId("map-status-bar")).toContainText("289");
	await expect(page.getByTestId("map-status-bar")).toContainText("1,604");
	await expect(page.getByTestId("map-inspector")).toBeVisible();

	// Switch to 2.5D Holo view and back to 2D.
	await page.getByTestId("map-holo-toggle").click();
	await expect(page.getByTestId("map-holo-canvas")).toBeVisible();
	await page.getByTestId("map-holo-toggle").click();
	await expect(page.getByTestId("map-overview-canvas")).toBeVisible();

	// Drill into service group -> Packages view -> Esc returns to Overview.
	await page.getByTestId("map-group-internal/service").dblclick();
	await expect(page.getByTestId("map-packages-canvas")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.getByTestId("map-overview-canvas")).toBeVisible();

	// Open Search (click pill), select SessionService -> Focus view -> Esc back to Overview.
	await page.getByTestId("map-search-trigger").click();
	const searchModal = page.getByTestId("map-search-dialog");
	await expect(searchModal).toBeVisible();
	await page.getByTestId("map-search-input").fill("SessionService");
	const firstHit = page.locator('[data-testid^="map-search-hit-"]').first();
	await expect(firstHit).toBeVisible();
	await firstHit.click();
	await expect(page.getByTestId("map-focus-canvas")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.getByTestId("map-overview-canvas")).toBeVisible();

	// Trace tab: real 10-hop Approve Plan trace across lanes.
	await page.getByTestId("map-tab-trace").click();
	await expect(page.getByTestId("map-trace-canvas")).toBeVisible();
	await expect(page.getByTestId("map-trace-hop-1")).toBeVisible();
	await expect(page.getByTestId("map-trace-hop-5")).toBeVisible();

	// Data tab: real 97 SQL tables.
	await page.getByTestId("map-tab-data").click();
	await expect(page.getByTestId("map-data-canvas")).toBeVisible();

	// Changes tab: real HEAD~5 diff + blast radius.
	await page.getByTestId("map-tab-changes").click();
	await expect(page.getByTestId("map-changes-canvas")).toBeVisible();

	// Return to Overview, then Esc exits back to the project board.
	await page.getByTestId("map-tab-overview").click();
	await expect(page.getByTestId("map-overview-canvas")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page).toHaveURL(new RegExp(`#/projects/${projectId}$`));

	// Re-open Map and trigger Pop out -> invokes window.aoMap.popOut.
	await page.getByTestId("map-button").click();
	await expect(page.getByTestId("map-pop-out")).toBeVisible();
	await page.getByTestId("map-pop-out").click();
	const calls = await page.evaluate(() => (window as unknown as { __aoMapCalls?: string[] }).__aoMapCalls ?? []);
	expect(calls).toContain(`popOut:${projectId}`);
});

test("Map Crew overlay scrubs pen timeline and standalone pop-out docks back @T0", async ({ page }) => {
	await setupCodemap(page, { projectId, withPopOutBridge: true });
	await page.goto(`/#/projects/${projectId}/map?tab=changes&job=job-dark-mode`);
	await expect(page.getByTestId("map-crew-canvas")).toBeVisible();
	const range = page.getByTestId("map-crew-range");
	await expect(range).toHaveAttribute("max", "16");
	await range.fill("4");
	await expect(page.getByTestId("map-crew-group-renderer/components")).toHaveAttribute("data-touched", "true");
	await expect(page.getByTestId("map-crew-group-internal/service")).toHaveAttribute("data-touched", "false");

	// Standalone pop-out window (`map.html#/map/<projectId>`) renders and docks back.
	await page.goto(`/map.html#/map/${projectId}`);
	await expect(page.getByTestId("map-screen")).toHaveAttribute("data-map-mode", "window");
	await expect(page.getByTestId("map-dock-back")).toBeVisible();
	await page.getByTestId("map-dock-back").click();
	const calls = await page.evaluate(() => (window as unknown as { __aoMapCalls?: string[] }).__aoMapCalls ?? []);
	expect(calls).toContain("dockBack");
});
