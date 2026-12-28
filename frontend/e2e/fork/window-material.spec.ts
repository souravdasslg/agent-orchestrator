import { expect, test } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";

test.use({
	userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36",
});
test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");

for (const theme of ["dark", "light"] as const) {
	for (const material of ["solid", "subtle", "glass"] as const) {
		test(`fork shell applies ${material} material in ${theme} mode and keeps live terminal opaque`, async ({ page }) => {
			await page.setViewportSize({ width: 1400, height: 800 });
			await installFakeAgent(page, {
				platform: "MacIntel",
				expandProject: true,
				workers: [
					{ id: "term-1", title: "Live shell session", mode: "tui", status: "working" },
				],
			});
			await page.addInitScript(
				({ theme, material }) => {
					localStorage.setItem("ao.shell", "1");
					localStorage.setItem("ao.theme", theme);
					localStorage.setItem("ao.material", material);
					localStorage.setItem("ao.windowMaterial", material);
					localStorage.setItem("ao.windowTranslucency", material === "solid" ? "false" : "true");
				},
				{ theme, material },
			);

			await page.goto("/#/projects/fake-proj/sessions/term-1");
			await expect(page.locator("html")).toHaveAttribute("data-bhq", "1");
			await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
			await expect(page.locator("html")).toHaveAttribute("data-bhq-material", material);

			if (material === "solid") {
				await expect(page.locator("html")).not.toHaveAttribute("data-window-translucent", "true");
			} else {
				await expect(page.locator("html")).toHaveAttribute("data-window-translucent", "true");
				await expect(page.locator("body")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
			}

			const terminalHost = page.locator('[data-slot="terminal-host"]').first();
			await expect(terminalHost).toBeVisible({ timeout: 15_000 });
			const terminalBg = await terminalHost.evaluate((el) => {
				const ctx = document.createElement("canvas").getContext("2d")!;
				ctx.fillStyle = getComputedStyle(el).backgroundColor;
				ctx.fillRect(0, 0, 1, 1);
				const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
				return { r, g, b, a };
			});
			expect(terminalBg.a).toBe(255);
			if (theme === "dark") {
				expect(terminalBg).toEqual({ r: 6, g: 12, b: 20, a: 255 });
			} else {
				expect(terminalBg).toEqual({ r: 244, g: 248, b: 251, a: 255 });
			}
		});
	}
}

test("Appearance settings switches window material live and hides Color Theme", async ({ page }) => {
	await page.setViewportSize({ width: 1400, height: 800 });
	await installFakeAgent(page, { platform: "MacIntel", expandProject: true });
	await page.addInitScript(() => {
		localStorage.setItem("ao.shell", "1");
		localStorage.setItem("ao.theme", "dark");
		localStorage.setItem("ao.material", "solid");
	});

	await page.goto("/#/settings");
	await expect(page.getByRole("radiogroup", { name: "Window material" })).toBeVisible({ timeout: 15_000 });
	await expect(page.getByRole("button", { name: /color theme/i })).toHaveCount(0);

	await page.getByRole("radio", { name: /Glass/i }).click();
	await expect(page.locator("html")).toHaveAttribute("data-bhq-material", "glass");
	await expect(page.locator("html")).toHaveAttribute("data-window-translucent", "true");

	await page.getByRole("radio", { name: /Subtle/i }).click();
	await expect(page.locator("html")).toHaveAttribute("data-bhq-material", "subtle");
	await expect(page.locator("html")).toHaveAttribute("data-window-translucent", "true");

	await page.getByRole("radio", { name: /Solid/i }).click();
	await expect(page.locator("html")).toHaveAttribute("data-bhq-material", "solid");
	await expect(page.locator("html")).not.toHaveAttribute("data-window-translucent", "true");
});
