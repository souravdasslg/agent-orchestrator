import { expect, test, type Page } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });

// Concept phrases where "orchestrator" names the agent/session role, plus
// identity values (the `ao` CLI command and `~/.ao` data folder).
const ALLOWED_CONCEPT_PATTERNS = [
	/\bOpen orchestrator on project click\b/gi,
	/\bClicking a project in the sidebar opens its orchestrator instead of the board\b/gi,
	/\bOpen orchestrator\b/gi,
	/\bSpawn orchestrator\b/gi,
	/\borchestrator agent\b/gi,
	/\borchestrator session\b/gi,
	/\borchestrator thread\b/gi,
	/\borchestrator model\b/gi,
	/\borchestrator mode\b/gi,
	/\bOrchestrator\s*$/gm,
	/\bthe orchestrator\b/gi,
	/\bOrchestrators\b/g,
];

function findBrandLeaks(text: string): string[] {
	let cleaned = text;
	for (const pattern of ALLOWED_CONCEPT_PATTERNS) {
		cleaned = cleaned.replace(pattern, "");
	}
	const leaks: string[] = [];
	for (const line of cleaned.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		if (/\bAgent Orchestrator\b|\bOrchestrator\.inc\b|\bOrchestrator\b|\bAO\b/.test(trimmed)) {
			leaks.push(trimmed);
		}
	}
	return leaks;
}

async function assertNoBrandLeaks(page: Page, surface: string) {
	const text = await page.locator("body").innerText();
	const leaks = findBrandLeaks(text);
	expect(leaks, `Brand leaks on ${surface}:\n${leaks.join("\n")}`).toEqual([]);
}

test("walks reachable routes, settings sections, and palette with no product-name leaks or hidden surfaces", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("ao.shell", "1"));
	await installFakeAgent(page, { projectId: "demo-repo", projectName: "demo-repo", workers: [] });

	// Home
	await page.goto("/#/");
	await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });
	await assertNoBrandLeaks(page, "home");

	// Bot route redirects home
	await page.goto("/#/bots/bot-1");
	await expect(page).toHaveURL(/#\/$/);

	// Remaining top-level routes
	for (const route of ["/#/usage", "/#/automations", "/#/artifacts", "/#/projects/demo-repo"]) {
		await page.goto(route);
		await page.waitForTimeout(300);
		await assertNoBrandLeaks(page, route);
	}

	// Settings page: verify hidden sections are absent and walk visible sections
	await page.goto("/#/settings");
	await expect(page.getByRole("button", { name: "General", exact: true })).toBeVisible({ timeout: 15_000 });
	for (const hidden of ["Mobile", "Remote hosts", "Upgrade", "Teams", "Compute"]) {
		await expect(page.getByRole("button", { name: hidden, exact: true })).toHaveCount(0);
	}
	for (const section of ["General", "Agents", "Browser", "Computer use", "Shortcuts", "Updates", "Help"]) {
		const navBtn = page.getByRole("button", { name: section, exact: true }).first();
		if ((await navBtn.count()) > 0 && (await navBtn.isVisible())) {
			await navBtn.click();
			await page.waitForTimeout(150);
			await assertNoBrandLeaks(page, `settings:${section}`);
		}
	}

	// Command palette: verify Connect mobile is absent and no brand leaks appear
	await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
	const paletteInput = page.locator('input[placeholder*="Search"], input[aria-label*="Search"], [cmdk-input]').first();
	if (await paletteInput.isVisible().catch(() => false)) {
		await paletteInput.fill("Connect mobile");
		await page.waitForTimeout(150);
		await expect(page.getByText("Connect mobile", { exact: true })).toHaveCount(0);
		await paletteInput.fill("");
		await assertNoBrandLeaks(page, "command-palette");
		await page.keyboard.press("Escape");
	}
});
