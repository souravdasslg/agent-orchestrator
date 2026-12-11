// Fork addition (Shell): unit tests for the Builder HQ tile monogram and wordmark.

import { readFileSync } from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BRAND_MARK_PATH, BrandTile, BrandWordmark } from "./BrandMark";

describe("BrandMark", () => {
	it.each([18, 56])("renders BrandTile at size %i with an outlined path and no text node", (size) => {
		const { container } = render(<BrandTile size={size} />);
		const svg = container.querySelector("svg");
		expect(svg?.getAttribute("width")).toBe(String(size));
		expect(svg?.getAttribute("height")).toBe(String(size));
		const paths = container.querySelectorAll("path");
		expect(paths).toHaveLength(1);
		expect(paths[0].getAttribute("fill")).toBe("currentColor");
		expect(paths[0].getAttribute("fill-rule")).toBe("evenodd");
		expect(paths[0].getAttribute("d")).toBe(BRAND_MARK_PATH);
		expect(container.querySelectorAll("text")).toHaveLength(0);
	});

	it("uses the exact same SVG path as frontend/assets/fork/brand/mark.svg", () => {
		const markSvg = readFileSync(path.resolve(__dirname, "../../../../assets/fork/brand/mark.svg"), "utf8");
		expect(markSvg).toContain(`d="${BRAND_MARK_PATH}"`);
		expect(markSvg).not.toContain("<text");
	});

	it("renders BrandWordmark with role=img, aria-label, data-brand-label, and 18px tile", () => {
		const { container } = render(<BrandWordmark />);
		const img = screen.getByRole("img", { name: "Builder HQ" });
		expect(img.hasAttribute("data-brand-label")).toBe(true);
		const svg = container.querySelector("svg");
		expect(svg?.getAttribute("width")).toBe("18");
		expect(svg?.getAttribute("height")).toBe("18");
		expect(container.querySelectorAll("path")).toHaveLength(1);
		expect(container.querySelectorAll("text")).toHaveLength(0);
	});
});
