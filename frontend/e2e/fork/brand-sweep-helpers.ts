import { expect, type Page } from "@playwright/test";

export const ALLOWED_CONCEPT_PATTERNS = [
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

const PRODUCT_NAME_PATTERN = /\bAgent Orchestrator\b|\bOrchestrator\.inc\b|\bOrchestrator\b|\bAO\b/;

export function findBrandLeaks(text: string): string[] {
	let cleaned = text;
	for (const pattern of ALLOWED_CONCEPT_PATTERNS) {
		cleaned = cleaned.replace(pattern, "");
	}
	const leaks: string[] = [];
	for (const line of cleaned.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		if (PRODUCT_NAME_PATTERN.test(trimmed)) {
			leaks.push(trimmed);
		}
	}
	return leaks;
}

export async function sweepPageForBrandLeaks(page: Page): Promise<string[]> {
	const text = await page.locator("body").innerText();
	return findBrandLeaks(text);
}

export async function assertNoBrandLeaks(page: Page, surface: string): Promise<string[]> {
	const leaks = await sweepPageForBrandLeaks(page);
	expect(leaks, `Brand leaks on ${surface}:\n${leaks.join("\n")}`).toEqual([]);
	return leaks;
}
