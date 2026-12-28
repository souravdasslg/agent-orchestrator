import { expect, test } from "@playwright/test";

test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");

test("onboarding intro chat greets with Builder HQ when the fork shell is enabled", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("ao.shell", "1"));
	await page.goto("/");
	await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });
	await page.evaluate(async ([funnelPath, chatPath]) => {
		const funnel = (await import(/* @vite-ignore */ funnelPath)) as { startFirstTaskFunnel: () => void };
		const chat = (await import(/* @vite-ignore */ chatPath)) as { openIntroChat: () => void };
		funnel.startFirstTaskFunnel();
		chat.openIntroChat();
	}, ["/src/renderer/components/onboarding/FirstTaskFunnel.tsx", "/src/renderer/lib/intro-chat.ts"] as const);

	await expect(page.getByText("Hi. What do you want Builder HQ to help with?")).toBeVisible({ timeout: 15_000 });
	await expect(page.locator("[data-chat-composer-box]")).toContainText("How can Builder HQ help me?");
});
