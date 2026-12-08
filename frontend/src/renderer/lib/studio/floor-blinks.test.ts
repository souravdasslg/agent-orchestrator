// Fork addition (Crew). Members the boards don't draw blink on one of the boards' rhythms.
import { describe, expect, it } from "vitest";
import art from "./floor-art.json";
import { blinkCss, blinkLoop, blinkOf } from "./floor-blinks";

describe("blinks for added members", () => {
	it("keeps the boards' own blink for the default members", () => {
		expect(blinkOf("qa")).toBe("qa");
		expect(blinkLoop("reviewer")).toBe(art.loops.rules[".fl-blink-reviewer"]);
		expect(blinkCss(["captain", "designer", "builder", "qa", "reviewer", "pm"])).toBe("");
	});

	it("gives an added member one of the boards' blinks, the same every time", () => {
		const own = blinkOf("m-writer");
		expect(["captain", "designer", "builder", "qa", "reviewer", "pm"]).toContain(own);
		expect(blinkOf("m-writer")).toBe(own);
		expect(blinkLoop("m-writer")).toBe(art.loops.rules[`.fl-blink-${own}` as keyof typeof art.loops.rules]);
		// Not everyone on the same rhythm.
		expect(new Set(["m-writer", "m-data", "m-ops", "m-legal", "m-sales", "m-docs"].map(blinkOf)).size).toBeGreaterThan(1);
	});

	it("writes the added member's CSS blink as the boards write theirs", () => {
		const own = blinkOf("m-writer");
		const period = art.loops.rules[`.fl-blink-${own}` as keyof typeof art.loops.rules].period;
		expect(blinkCss(["qa", "m-writer"])).toBe(`.studio-floor-art .fl-blink-m-writer{transform-box:fill-box;transform-origin:50% 50%;animation:fl-blink ${period}s infinite}`);
		expect(blinkCss(["7up"])).toMatch(/^\.studio-floor-art \.fl-blink-\\37 up\{/);
	});
});
