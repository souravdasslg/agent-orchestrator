// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildMacAppMenuTemplate } from "../../main/menu";

const frontendDir = fileURLToPath(new URL("../../../", import.meta.url));

describe("main-process visible brand names", () => {
	it("sets explicit About, Hide, and Quit labels for Builder HQ in the macOS app menu", () => {
		const template = buildMacAppMenuTemplate(() => undefined, {
			appName: "Builder HQ",
			onQuit: () => undefined,
		});
		const appMenu = template.find((item) => item.role === "appMenu");
		const submenu = Array.isArray(appMenu?.submenu) ? appMenu.submenu : [];
		expect(submenu).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ role: "about", label: "About Builder HQ" }),
				expect.objectContaining({ role: "hide", label: "Hide Builder HQ" }),
				expect.objectContaining({ label: "Quit Builder HQ" }),
			]),
		);
	});

	it("keeps APP_DISPLAY_NAME and app.setName unchanged for safeStorage while setting About panel options", () => {
		const mainSource = readFileSync(resolve(frontendDir, "src/main.ts"), "utf8");
		expect(mainSource).toContain('const APP_DISPLAY_NAME = "Orchestrator.inc";');
		expect(mainSource).toContain('app.setName(app.isPackaged ? APP_DISPLAY_NAME : `${APP_DISPLAY_NAME} (dev)`);');
		expect(mainSource).toContain("app.setAboutPanelOptions({ applicationName:");
	});
});
