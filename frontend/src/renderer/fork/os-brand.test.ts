// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const frontendDir = fileURLToPath(new URL("../../../", import.meta.url));

describe("OS display names and preserved bundle identity", () => {
	it("sets macOS InfoPlist.strings display names to Builder HQ", () => {
		const plist = readFileSync(resolve(frontendDir, "assets/mac/en.lproj/InfoPlist.strings"), "utf8");
		expect(plist).toContain('CFBundleDisplayName = "Builder HQ";');
		expect(plist).toContain('CFBundleName = "Builder HQ";');
	});

	it("preserves bundle ids, executable names, schemes, and dictation helper id", () => {
		const forge = readFileSync(resolve(frontendDir, "forge.config.ts"), "utf8");
		expect(forge).toContain('const EXECUTABLE_NAME = "agent-orchestrator";');
		expect(forge).toContain('const PACKAGER_NAME = "Agent Orchestrator";');
		expect(forge).toContain('appBundleId: "dev.agent-orchestrator.desktop"');
		expect(forge).toContain('schemes: ["ao-app"]');
		expect(forge).toContain('schemes: ["ao"]');

		const dictationPlist = readFileSync(resolve(frontendDir, "native/dictation-helper/Info.plist"), "utf8");
		expect(dictationPlist).toContain("<string>dev.agent-orchestrator.desktop.dictation</string>");
		expect(dictationPlist).toContain("<string>Builder HQ</string>");
	});
});
