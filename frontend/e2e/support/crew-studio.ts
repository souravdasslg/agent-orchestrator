// Fork addition (Crew): shared Playwright setup and fake-engine helper for Studio e2e and soak specs.
import type { Page } from "@playwright/test";
import type { CrewFake } from "../../src/renderer/lib/crew/crew-fake";
import { installFakeAgent } from "./fake-bridge";

declare global {
	interface Window {
		__aoCrewFake?: CrewFake;
	}
}

export async function setupCrewStudio(page: Page, projectId: string) {
	// Crews on, and the fake engine's clock stopped so the spec plays each beat.
	await page.addInitScript(() => {
		localStorage.setItem("ao.crew", "1");
		localStorage.setItem("ao.crew.autoplay", "0");
	});
	await installFakeAgent(page, { projectId, projectName: projectId, expandProject: true, workers: [] });
	await page.route(`**/api/v1/projects/${projectId}`, (route) => route.fulfill({
		json: { project: { id: projectId, name: projectId, path: `/Users/me/code/${projectId}`, kind: "single_repo", folderMissing: false, defaultBranch: "main", config: {} } },
	}));
}

/** Runs a call on the fake engine once the page has loaded it; the call runs in the page, so it reads nothing from the spec's scope. */
export async function fakeCrew<T = void>(page: Page, call: (engine: CrewFake) => T | Promise<T>): Promise<T> {
	await page.waitForFunction(() => "__aoCrewFake" in window);
	return page.evaluate(`(${call.toString()})(window.__aoCrewFake)`) as Promise<T>;
}
