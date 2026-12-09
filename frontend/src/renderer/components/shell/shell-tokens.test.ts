// @vitest-environment node
// Fork addition (Shell): tests for tuned-stroke Lucide icons and shell CSS tokens.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	CalendarSync,
	Clapperboard,
	Code,
	FileDown,
	GitCompare,
	Layers2,
	LayoutList,
	MessageCircleQuestionMark,
	PanelBottomClose,
	PenTool,
	PictureInPicture2,
	Shapes,
	SquareKanban,
	tunedStrokeWidth,
} from "../app-icons";

describe("shell icons and tokens", () => {
	it("computes tuned Lucide stroke widths matching the approved mocks (1.5px@16, 1.4px@14, 1.3px@12-13)", () => {
		expect(tunedStrokeWidth(16)).toBeCloseTo(2.25, 3);
		expect(tunedStrokeWidth(14)).toBeCloseTo(2.4, 3);
		expect(tunedStrokeWidth(13)).toBeCloseTo(2.4, 3);
		expect(tunedStrokeWidth(12)).toBeCloseTo(2.6, 3);
	});

	it("exports the missing Lucide icons through components/app-icons", () => {
		for (const Icon of [
			CalendarSync,
			Clapperboard,
			Code,
			FileDown,
			GitCompare,
			Layers2,
			LayoutList,
			MessageCircleQuestionMark,
			PanelBottomClose,
			PenTool,
			PictureInPicture2,
			Shapes,
			SquareKanban,
		]) {
			expect(Icon).toBeDefined();
		}
	});

	it("defines missing --shell-* tokens for both dark and light themes in shell.css", () => {
		const css = readFileSync(new URL("./shell.css", import.meta.url), "utf8");
		for (const token of [
			"--shell-card",
			"--shell-row-text",
			"--shell-faint",
			"--shell-action-accent",
			"--shell-action-accent-fg",
			"--shell-surface-raised",
		]) {
			expect(css).toContain(token);
		}
		expect(css).toContain('[data-theme="light"]');
	});
});
