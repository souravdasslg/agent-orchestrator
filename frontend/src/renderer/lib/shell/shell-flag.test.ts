// @vitest-environment node
// Fork addition (Shell): tests for load-time shell switch and visibility flags.

import { describe, expect, it } from "vitest";
import { resolveShellEnabled } from "./shell-flag";
import { SHELL_FLAGS } from "./shell-flags";

describe("shell-flag", () => {
	it("enables the shell only in builds with VITE_AO_SHELL=1 and allows ao.shell=0 to turn it off", () => {
		expect(resolveShellEnabled("1", null)).toBe(true);
		expect(resolveShellEnabled("1", "1")).toBe(true);
		expect(resolveShellEnabled("1", "0")).toBe(false);
		expect(resolveShellEnabled(undefined, "1")).toBe(false);
		expect(resolveShellEnabled("0", "1")).toBe(false);
		expect(resolveShellEnabled(undefined, null)).toBe(false);
		expect(resolveShellEnabled("0", "0")).toBe(false);
	});

	it("hides sign in, connect mobile, and cloud suggestion banner by default", () => {
		expect(SHELL_FLAGS.showAccountAndSignIn).toBe(false);
		expect(SHELL_FLAGS.showConnectMobile).toBe(false);
		expect(SHELL_FLAGS.showCloudSuggestionBanner).toBe(false);
	});
});
