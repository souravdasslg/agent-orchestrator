import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });

const i18nDir = resolve(process.cwd(), "src/renderer/i18n");
const enCatalog = JSON.parse(readFileSync(resolve(i18nDir, "en.json"), "utf8")) as Record<string, string | string[]>;
const brandKeys = JSON.parse(readFileSync(resolve(i18nDir, "fork/brand-keys.json"), "utf8")) as Record<
	string,
	{ class: "product" | "concept" | "hidden" }
>;

const CONCEPT_STRINGS = Object.entries(brandKeys)
	.filter(([, meta]) => meta.class === "concept")
	.map(([key]) => String(enCatalog[key] ?? ""))
	.filter((s) => s.length > 0 && !s.includes("{{"))
	.sort((a, b) => b.length - a.length);

const EXTRA_ALLOWED_PATTERNS = [
	/\bNew orchestrator · [^\n]+/g,
	/\bOpen [^\n]+ orchestrator\b/g,
	/\bSpawn [^\n]+ orchestrator\b/g,
	/\bOrchestrator Browser Bridge\b/g,
];

const PRODUCT_RE = /Agent Orchestrator|Orchestrator(?:\.inc)?|\bAO\b/;

function findBrandLeaks(text: string): string[] {
	let cleaned = text;
	for (const concept of CONCEPT_STRINGS) {
		cleaned = cleaned.split(concept).join("");
	}
	for (const pattern of EXTRA_ALLOWED_PATTERNS) {
		cleaned = cleaned.replace(pattern, "");
	}
	const leaks: string[] = [];
	for (const line of cleaned.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		if (PRODUCT_RE.test(trimmed)) {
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
	await expect(page.getByRole("button", { name: "General", exact: true })).toBeVisible({ timeout: 15_000 });
	for (const hidden of ["Mobile", "Remote hosts", "Upgrade", "Teams", "Compute", "API keys", "Notifications", "Coder"]) {
		await expect(page.getByRole("button", { name: hidden, exact: true })).toHaveCount(0);
	}
	const expectedSections = [
		"General",
		"Agents",
		"Browser",
		"Computer use agents",
		"Shortcuts",
		"Updates",
		"Help",
	];
	for (const section of expectedSections) {
		const navBtn = page.getByRole("button", { name: section, exact: true }).first();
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
	await expect(page.getByText("Connect mobile", { exact: true })).toHaveCount(0);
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
	await expect(page.getByRole("button", { name: "General", exact: true })).toBeVisible({ timeout: 15_000 });
	for (const hidden of ["Mobile", "Remote hosts", "Upgrade", "Teams", "Compute", "API keys", "Notifications", "Coder"]) {
		await expect(page.getByRole("button", { name: hidden, exact: true })).toHaveCount(0);
	}
	await assertNoBrandLeaks(page, "settings-with-cloudEnabled");
});
