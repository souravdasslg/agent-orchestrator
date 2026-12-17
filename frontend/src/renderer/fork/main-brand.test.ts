// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { visibleAppName } from "../../main/fork/brand";
import { buildMacAppMenuTemplate } from "../../main/menu";

const frontendDir = fileURLToPath(new URL("../../../", import.meta.url));

describe("main-process visible brand names", () => {
	it("computes packaged and dev visible app names from VITE_AO_SHELL", () => {
		expect(visibleAppName("1", true, "Orchestrator.inc")).toBe("Builder HQ");
		expect(visibleAppName("1", false, "Orchestrator.inc")).toBe("Builder HQ (dev)");
		expect(visibleAppName("0", true, "Orchestrator.inc")).toBe("Orchestrator.inc");
		expect(visibleAppName(undefined, false, "Orchestrator.inc")).toBe("Orchestrator.inc (dev)");
	});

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

	it("keeps APP_DISPLAY_NAME and app.setName unchanged for safeStorage while branding visible surfaces", () => {
		const mainSource = readFileSync(resolve(frontendDir, "src/main.ts"), "utf8");
		expect(mainSource).toContain('const APP_DISPLAY_NAME = "Orchestrator.inc";');
		expect(mainSource).toContain('app.setName(app.isPackaged ? APP_DISPLAY_NAME : `${APP_DISPLAY_NAME} (dev)`);');
		expect(mainSource).toContain("app.setAboutPanelOptions({ applicationName: visibleAppName(");
		expect(mainSource).toContain("return bundle ? { name: VISIBLE_APP_NAME, path: bundle } : undefined;");
	});
});
