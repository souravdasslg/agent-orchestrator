// @vitest-environment node
// Fork addition (Brand): verifies every Forge icon path resolves under assets/fork/
// and exists on disk, with zero runtime font (<text>) dependency in fork SVGs.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import config, { extraResourcesForPlatform } from "../../forge.config";

const frontendDir = path.resolve(__dirname, "../..");

describe("fork brand assets in forge.config.ts", () => {
	it("points packager icon, extra resources, and every platform maker icon under assets/fork/ and every file exists", () => {
		const iconBase = config.packagerConfig?.icon;
		expect(iconBase).toBe("assets/fork/icon");
		for (const ext of [".icns", ".ico", ".png"]) {
			expect(existsSync(path.join(frontendDir, `${iconBase}${ext}`))).toBe(true);
		}
		expect(existsSync(path.join(frontendDir, "assets/fork/icon-dev.png"))).toBe(true);
		expect(existsSync(path.join(frontendDir, "assets/fork/logo.svg"))).toBe(true);
		expect(existsSync(path.join(frontendDir, "assets/fork/brand/mark.svg"))).toBe(true);
		expect(existsSync(path.join(frontendDir, "assets/fork/brand/BuilderHQ.icon/icon.json"))).toBe(true);

		const darwinResources = extraResourcesForPlatform("darwin");
		const expectedForkResources = [
			"assets/fork/Assets.car",
			"assets/fork/icon.png",
			"assets/fork/icon.ico",
			"assets/fork/trayIconTemplate.png",
			"assets/fork/trayIconTemplate@2x.png",
			"assets/fork/trayAwakeIconTemplate.png",
			"assets/fork/trayAwakeIconTemplate@2x.png",
		];
		for (const res of expectedForkResources) {
			expect(darwinResources).toContain(res);
			expect(existsSync(path.join(frontendDir, res))).toBe(true);
		}
		// No legacy upstream icon paths left in extraResources.
		for (const entry of darwinResources) {
			if (entry.includes("icon") || entry.includes("Icon") || entry.endsWith("Assets.car")) {
				if (entry.endsWith(".LICENSE")) continue;
				expect(entry.startsWith("assets/fork/")).toBe(true);
			}
		}

		const makers = config.makers ?? [];
		const makerIconPaths: string[] = [];
		for (const maker of makers) {
			const m = maker as {
				config?: { icon?: string; options?: { icon?: string } };
				configOrConfigFetcher?: { icon?: string; options?: { icon?: string } };
			};
			const cfg = m.config ?? m.configOrConfigFetcher;
			const icon = cfg?.icon ?? cfg?.options?.icon;
			if (icon) makerIconPaths.push(icon);
		}
		expect(makerIconPaths).toHaveLength(4); // NSIS, AppImage, deb, rpm
		for (const iconPath of makerIconPaths) {
			expect(iconPath.startsWith("assets/fork/")).toBe(true);
			expect(existsSync(path.join(frontendDir, iconPath))).toBe(true);
		}
	});

	it("stores outlined SVGs with no <text> nodes so icons never depend on a runtime font", () => {
		for (const rel of [
			"assets/fork/brand/mark.svg",
			"assets/fork/brand/BuilderHQ.icon/Assets/tile.svg",
			"assets/fork/logo.svg",
		]) {
			const svg = readFileSync(path.join(frontendDir, rel), "utf8");
			expect(svg).toContain("<path");
			expect(svg).not.toContain("<text");
		}
	});
});
