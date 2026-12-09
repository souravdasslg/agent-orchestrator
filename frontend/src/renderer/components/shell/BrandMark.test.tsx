// Fork addition (Shell): unit tests for the Builder HQ tile monogram and wordmark.

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BrandTile, BrandWordmark } from "./BrandMark";

describe("BrandMark", () => {
	it("renders BrandTile with unique mask ids per instance and currentColor fill", () => {
		const { container } = render(
			<div>
				<BrandTile size={18} />
				<BrandTile size={56} />
			</div>,
		);
		const masks = [...container.querySelectorAll("mask")];
		expect(masks).toHaveLength(2);
		expect(masks[0].id).not.toBe(masks[1].id);
		const rects = [...container.querySelectorAll('rect[rx="6"]')];
		expect(rects).toHaveLength(2);
		expect(rects[0].getAttribute("fill")).toBe("currentColor");
		expect(rects[0].getAttribute("mask")).toBe(`url(#${masks[0].id})`);
	});

	it("renders BrandWordmark with role=img, aria-label, data-brand-label, and 18px tile", () => {
		const { container } = render(<BrandWordmark />);
		const img = screen.getByRole("img", { name: "Builder HQ" });
		expect(img.hasAttribute("data-brand-label")).toBe(true);
		const svg = container.querySelector("svg");
		expect(svg?.getAttribute("width")).toBe("18");
		expect(svg?.getAttribute("height")).toBe("18");
	});
});
