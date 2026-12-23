// @vitest-environment node
import { describe, expect, it } from "vitest";
import { mapColumns, mapLinkPath } from "./spec-map";
import type { SpecFeatureView } from "./spec-view";

const views = (areas: number, each: number) =>
	Array.from({ length: areas * each }, (_, i) => ({ id: `F-${i + 1}`, area: `area-${i % areas}` }) as SpecFeatureView);

describe("mapColumns", () => {
	it.each([
		[0, 0, []],
		[1, 4, [1]],
		[2, 1, [1, 2]],
		[17, 8, [1, 2, 1]],
	])("places %i areas of %i features in columns that hold %j cards per row", (areas, each, columns) => {
		expect(mapColumns(views(areas, each)).map((c) => c.cardsPerRow)).toEqual(columns);
	});
});

describe("mapLinkPath", () => {
	it("leaves from the side that faces the other card", () => {
		const card = (left: number) => ({ left, right: left + 100, y: 10 });
		expect(mapLinkPath(card(200), card(400))).toBe("M300 10C340 10 360 10 400 10");
		expect(mapLinkPath(card(200), card(0))).toBe("M200 10C160 10 140 10 100 10");
		expect(mapLinkPath(card(200), card(200))).toBe("M300 10C330 10 330 10 300 10");
	});
});
