import { beforeAll, describe, expect, it, vi } from "vitest";
import { fitText, textWidth } from "./floor-fit";

/** A measurer that reads its font's size: each character as wide as the type is tall. */
const measured: string[] = [];
beforeAll(() => {
	const context = {
		font: "",
		measureText(text: string) {
			measured.push(`${this.font}|${text}`);
			return { width: text.length * Number(/ (\d+(?:\.\d+)?)px /.exec(this.font)?.[1] ?? 0) };
		},
	};
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D);
});

describe("fitText", () => {
	it("measures in the frame's own type", () => {
		expect(textWidth("Plan", { px: 9.5, weight: 700 })).toBe(38);
		expect(textWidth("Plan", { px: 10, weight: 700 })).toBe(40);
		expect(measured.at(-1)).toMatch(/^700 10px .*Geist.*\|Plan$/);
	});

	it("measures each text in each type once", () => {
		const before = measured.length;
		textWidth("Tests", { px: 8, weight: 600 });
		textWidth("Tests", { px: 8, weight: 600 });
		expect(measured.length - before).toBe(1);
	});

	it("keeps a title that fits, and cuts one that doesn't with an ellipsis", () => {
		expect(fitText("Dark mode", { width: 90, px: 10, weight: 700 })).toBe("Dark mode");
		expect(fitText("Dark mode for the editor", { width: 90, px: 10, weight: 700 })).toBe("Dark mod…");
		expect(fitText("Dark mode for the editor", { width: 70, px: 10, weight: 700 })).toBe("Dark m…");
	});
});
