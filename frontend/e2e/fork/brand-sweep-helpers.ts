import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type Page } from "@playwright/test";

const i18nDir = resolve(process.cwd(), "src/renderer/i18n");
const enCatalog = JSON.parse(readFileSync(resolve(i18nDir, "en.json"), "utf8")) as Record<string, string | string[]>;
const brandKeys = JSON.parse(readFileSync(resolve(i18nDir, "fork/brand-keys.json"), "utf8")) as Record<
	string,
	{ class: "product" | "concept" | "hidden" }
>;

export const CONCEPT_STRINGS = Object.entries(brandKeys)
	.filter(([, meta]) => meta.class === "concept")
	.map(([key]) => String(enCatalog[key] ?? ""))
	.filter((s) => s.length > 0 && !s.includes("{{"))
	.sort((a, b) => b.length - a.length);

export const ALLOWED_CONCEPT_PATTERNS = [
	/\bNew orchestrator · [^\n]+/g,
	/\bOpen [^\n]+ orchestrator\b/g,
	/\bSpawn [^\n]+ orchestrator\b/g,
	/\bOrchestrator Browser Bridge\b/g,
	/Builder HQ is built on the open-source Agent Orchestrator, under the Apache-2\.0 licen[cs]e\./g,
];

const PRODUCT_NAME_PATTERN = /Agent Orchestrator|Orchestrator(?:\.inc)?|\bAO\b/;

export function findBrandLeaks(text: string): string[] {
	let cleaned = text;
	for (const concept of CONCEPT_STRINGS) {
		cleaned = cleaned.split(concept).join("");
	}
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
