import { afterEach, describe, expect, it, vi } from "vitest";

const { shellEnabledMock } = vi.hoisted(() => ({
	shellEnabledMock: vi.fn(() => false),
}));

vi.mock("./shell/shell-flag", () => ({
	shellEnabled: () => shellEnabledMock(),
}));

import { splitPanesEnabled } from "./split-panes";

afterEach(() => {
	shellEnabledMock.mockReset();
	shellEnabledMock.mockReturnValue(false);
});

describe("splitPanesEnabled", () => {
	it("enables split panes for everyone when the fork shell is on", () => {
		shellEnabledMock.mockReturnValue(true);
		expect(splitPanesEnabled({ developerMode: false, splitPanes: false })).toBe(true);
		expect(splitPanesEnabled({ developerMode: false, splitPanes: true })).toBe(true);
		expect(splitPanesEnabled({ developerMode: true, splitPanes: false })).toBe(true);
	});

	it("keeps split panes gated on developerMode and splitPanes when the fork shell is off", () => {
		shellEnabledMock.mockReturnValue(false);
		expect(splitPanesEnabled({ developerMode: false, splitPanes: false })).toBe(false);
		expect(splitPanesEnabled({ developerMode: true, splitPanes: false })).toBe(false);
		expect(splitPanesEnabled({ developerMode: false, splitPanes: true })).toBe(false);
		expect(splitPanesEnabled({ developerMode: true, splitPanes: true })).toBe(true);
	});
});
