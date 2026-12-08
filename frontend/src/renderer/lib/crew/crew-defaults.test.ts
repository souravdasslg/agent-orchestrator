// Fork addition (Crew): the preview's default crew is the daemon's own file
// (crew-fixtures.ts imports it), so this checks the file fits the app.
import { describe, expect, it } from "vitest";
import { isBotCharacter, isBotColor } from "../bot-palette";
import { DEFAULT_CREW } from "./crew-fixtures";

describe("the default crew", () => {
	it("is the five roles, the Captain first and alone", () => {
		expect(DEFAULT_CREW.map((member) => member.id)).toEqual(["captain", "designer", "builder", "qa", "reviewer"]);
		expect(DEFAULT_CREW.filter((member) => member.role === "captain").map((member) => member.id)).toEqual(["captain"]);
	});

	it("gives every member a look the app draws, an access it knows and something to do", () => {
		for (const member of DEFAULT_CREW) {
			const [color, character] = member.look.split(".");
			expect(isBotColor(color ?? ""), member.look).toBe(true);
			expect(isBotCharacter(character ?? ""), member.look).toBe(true);
			expect(["writes", "reads"]).toContain(member.access);
			expect(member.description).not.toBe("");
			expect(member.instructions).not.toBe("");
		}
	});
});
