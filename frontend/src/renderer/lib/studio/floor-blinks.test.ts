// Fork addition (Crew). Members the boards don't draw blink on one of the boards' rhythms.
import { describe, expect, it } from "vitest";
import { BOARD_CREW } from "../../test/studio-fixtures";
import art from "./floor-art.json";
import { blinkOf } from "./floor-blinks";
import { floorMember } from "./floor-draw";

const BOARD_IDS = BOARD_CREW.map((member) => member.id);

describe("blinks for added members", () => {
	it("keeps the boards' own blink for the boards' members", () => {
		for (const id of BOARD_IDS) expect(blinkOf(id)).toBe(id);
	});

	it("gives an added member one of the boards' blinks, the same every time", () => {
		const own = blinkOf("m-writer");
		expect(BOARD_IDS).toContain(own);
		expect(blinkOf("m-writer")).toBe(own);
		// Not everyone on the same rhythm.
		expect(new Set(["m-writer", "m-data", "m-ops", "m-legal", "m-sales", "m-docs"].map(blinkOf)).size).toBeGreaterThan(1);
	});

	it("only ever names a blink the boards' CSS runs", () => {
		for (const id of [...BOARD_IDS, "m-writer", "7up", `x"><script>`]) {
			const { blink } = floorMember({ id, name: id, look: "blue.arranger" });
			expect(art.loops.rules).toHaveProperty([`.fl-blink-${blink}`]);
			expect(art.loops.css).toContain(`.fl-blink-${blink}{`);
		}
	});
});
