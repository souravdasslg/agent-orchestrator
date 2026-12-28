// Fork addition (Map): end-to-end tests covering Overview, Packages, Focus, Search,
// Trace, Data, Changes, Crew overlay, 2.5D Holo, pop-out & dock back, and Esc navigation.
import { expect, test } from "@playwright/test";
import { setupCodemap } from "./support/codemap";

const projectId = "lantern-app";

test.use({ channel: "chrome", viewport: { width: 1440, height: 900 } });

test("Map opens from the board, navigates Overview/Packages/Focus/Search/Trace/Data/Changes/2.5D, and exits via Esc @T0", async ({ page }) => {
	await setupCodemap(page, { projectId, withPopOutBridge: true });
	await page.goto(`/#/projects/${projectId}`);

	// Open Map from the project board's top bar, which has it as a tab in the shell.
	const openMap = page.getByTestId(process.env.VITE_AO_SHELL === "1" ? "project-tab-map" : "map-button");
	await openMap.click();
	await expect(page).toHaveURL(new RegExp(`#/projects/${projectId}/map`));
	const screen = page.getByTestId("map-screen");
	await expect(screen).toBeVisible();

	// Overview renders stats and groups.
	await expect(page.getByTestId("map-overview-canvas")).toBeVisible();
	await expect(page.getByTestId("map-status-bar")).toContainText("22");
	await expect(page.getByTestId("map-status-bar")).toContainText("51");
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

	// Open Search (click pill), select BeaconService -> Focus view -> Esc back to Overview.
	await page.getByTestId("map-search-trigger").click();
	const searchModal = page.getByTestId("map-search-dialog");
	await expect(searchModal).toBeVisible();
	await page.getByTestId("map-search-input").fill("BeaconService");
	const firstHit = page.locator('[data-testid^="map-search-hit-"]').first();
	await expect(firstHit).toBeVisible();
	await firstHit.click();
	await expect(page.getByTestId("map-focus-canvas")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.getByTestId("map-overview-canvas")).toBeVisible();

	// Trace tab: 6-lane end-to-end trace.
	await page.getByTestId("map-tab-trace").click();
	await expect(page.getByTestId("map-trace-canvas")).toBeVisible();
	await expect(page.getByTestId("map-trace-hop-1")).toBeVisible();
	await expect(page.getByTestId("map-trace-hop-5")).toBeVisible();

	// Data tab: SQL tables.
	await page.getByTestId("map-tab-data").click();
	await expect(page.getByTestId("map-data-canvas")).toBeVisible();

	// Changes tab: branch diff + blast radius.
	await page.getByTestId("map-tab-changes").click();
	await expect(page.getByTestId("map-changes-canvas")).toBeVisible();

	// Return to Overview, then Esc exits back to the project board.
	await page.getByTestId("map-tab-overview").click();
	await expect(page.getByTestId("map-overview-canvas")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page).toHaveURL(new RegExp(`#/projects/${projectId}$`));

	// Re-open Map and trigger Pop out -> invokes window.aoMap.popOut.
	await openMap.click();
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
	await expect(page.getByTestId("map-crew-group-web/views")).toHaveAttribute("data-touched", "true");
	await expect(page.getByTestId("map-crew-group-internal/service")).toHaveAttribute("data-touched", "false");

	// Standalone pop-out window (`map.html#/map/<projectId>`) renders and docks back.
	await page.goto(`/map.html#/map/${projectId}`);
	await expect(page.getByTestId("map-screen")).toHaveAttribute("data-map-mode", "window");
	await expect(page.getByTestId("map-dock-back")).toBeVisible();
	await page.getByTestId("map-dock-back").click();
	const calls = await page.evaluate(() => (window as unknown as { __aoMapCalls?: string[] }).__aoMapCalls ?? []);
	expect(calls).toContain("dockBack");
});

test("Map handles dark/light themes, free pan/zoom above sidebar, dynamic language footer, unread band, and large synthetic repo @T0", async ({ page }) => {
	const demoId = "lantern-mobile";
	const layers = [
		{ id: "renderer", name: "Renderer", color: "#5cc8e8", order: 0 },
		{ id: "desktop", name: "Desktop", color: "#a993f5", order: 1 },
		{ id: "entry", name: "Entry points", color: "#62cf9c", order: 2 },
		{ id: "services", name: "Services", color: "#f08cb0", order: 3 },
		{ id: "adapters", name: "Adapters", color: "#d9bb8c", order: 4 },
		{ id: "storage", name: "Storage", color: "#8eabd2", order: 5 },
		{ id: "core", name: "Core", color: "#c9ced6", order: 6 },
	];
	const activeLayerIds = ["renderer", "services", "core"];
	const groups = Array.from({ length: 180 }, (_, i) => {
		const layer = activeLayerIds[i % activeLayerIds.length]!;
		return {
			id: `lib/mod_${i}`,
			label: `mod_${i}`,
			layer,
			lines: 400 + ((i * 53) % 9000),
			files: 6,
			packages: 2,
			ruleGlob: `**/${layer}/**`,
			ruleOrigin: "default",
		};
	});
	const top = activeLayerIds.flatMap((lid) =>
		groups.filter((g) => g.layer === lid).sort((a, b) => b.lines - a.lines).slice(0, 6),
	);
	const rollups = Array.from({ length: 3000 }, (_, i) => {
		const a = top[i % top.length]!;
		const b = top[(i * 5 + 1) % top.length]!;
		return {
			scope: "group",
			fromId: a.id,
			toId: b.id === a.id ? top[(i + 1) % top.length]!.id : b.id,
			kind: "import",
			count: 1 + (i % 15),
			upward: i % 11 === 0,
		};
	});
	const largeOverview = {
		projectId: demoId,
		projectName: demoId,
		checkout: `/tmp/${demoId}`,
		branch: "main",
		commit: "abc1234",
		status: "ready",
		builtAt: new Date().toISOString(),
		goPackages: 0,
		tsFiles: 0,
		goImports: 0,
		totalImports: 148,
		languageCounts: [{ language: "swift", files: 94, packages: 12, imports: 148 }],
		routesCount: 0,
		tablesCount: 0,
		groupedByFolder: true,
		layers,
		groups,
		rollups,
		layerRollups: [],
		outside: [],
		unreadFolders: [{ path: ".github/scripts", language: "Shell", files: 5, lines: 180 }],
		rules: [],
	};

	await page.addInitScript(() => {
		window.localStorage.setItem("ao.theme", "dark");
		window.localStorage.setItem("ao.shell", "1");
	});
	await setupCodemap(page, { projectId: demoId, overviewOverride: largeOverview });
	await page.goto(`/#/projects/${demoId}/map`);
	await expect(page.getByTestId("map-overview-canvas")).toBeVisible();

	// Dark mode must keep dark canvas tokens (Bridge when shell is enabled, legacy Map palette otherwise).
	const [darkCanvasBg, darkBhqMain] = await page.evaluate(() => [
		getComputedStyle(document.querySelector(".map-root")!).getPropertyValue("--map-bg-canvas").trim(),
		getComputedStyle(document.documentElement).getPropertyValue("--bhq-bg-main").trim(),
	]);
	expect(darkCanvasBg).toBe(darkBhqMain || "#0d1520");

	// Empty layers (Desktop, Entry points, Adapters, Storage) are hidden; only 3 populated layers + unread band render.
	await expect(page.locator("[data-layer-band]")).toHaveCount(3);
	const unread = page.getByTestId("map-state-unread");
	await expect(unread).toBeVisible();
	expect(await unread.evaluate((el) => Boolean(el.closest("[data-testid='map-pan-layer']")))).toBe(true);

	// Footer shows Swift files and imports, never "0 Go packages".
	const status = page.getByTestId("map-status-bar");
	await expect(status).toContainText("94");
	await expect(status).toContainText("Swift");
	await expect(status).not.toContainText("0 Go packages");

	// SVG paths are capped well below the 3,000 raw rollups.
	const pathCount = await page.locator("svg.map-lines path").count();
	expect(pathCount).toBeLessThanOrEqual(160);

	// Sidebar does not cover or intercept clicks on the leftmost map block.
	const firstBlock = page.locator("[data-group-id]").first();
	await firstBlock.click();
	const firstBandBox = await page.locator("[data-layer-band]").first().boundingBox();
	expect(firstBandBox!.x).toBeGreaterThanOrEqual(10);

	// Mouse drag pans the canvas freely and Reset brings it back.
	const canvas = page.getByTestId("map-overview-canvas");
	const cBox = await canvas.boundingBox();
	await page.mouse.move(cBox!.x + 40, cBox!.y + 20);
	await page.mouse.down();
	await page.mouse.move(cBox!.x + 160, cBox!.y + 90, { steps: 4 });
	await page.mouse.up();
	const panX = Number(await page.getByTestId("map-pan-layer").getAttribute("data-pan-x"));
	expect(panX).toBeGreaterThan(50);
	await page.getByTestId("map-zoom-reset").click();
	expect(await page.getByTestId("map-pan-layer").getAttribute("data-pan-x")).toBe("0");

	// Switching to light theme flips canvas token to light.
	await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
	const [lightCanvasBg, lightBhqMain] = await page.evaluate(() => [
		getComputedStyle(document.querySelector(".map-root")!).getPropertyValue("--map-bg-canvas").trim(),
		getComputedStyle(document.documentElement).getPropertyValue("--bhq-bg-main").trim(),
	]);
	expect(lightCanvasBg).toBe(lightBhqMain || "#f0f4f8");
});
