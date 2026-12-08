// Fork addition (Crew). The floor's SVG layers keep their loops running.
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArtLayer } from "./FloorArtLayer";

describe("a floor art layer", () => {
	const own = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML")!;
	afterEach(() => {
		Object.defineProperty(Element.prototype, "innerHTML", own);
		delete (Element.prototype as Partial<Element>).getAnimations;
		vi.restoreAllMocks();
	});

	it("writes its markup only when it changes, and then seeks its loops to the floor's clock", () => {
		const writes: string[] = [];
		Object.defineProperty(Element.prototype, "innerHTML", {
			...own,
			set(this: Element, html: string) {
				if (this.classList.contains("studio-floor-art")) writes.push(html);
				own.set!.call(this, html);
			},
		});
		const seeks: number[] = [];
		const animation = { set currentTime(ms: number) { seeks.push(ms); } };
		Element.prototype.getAnimations = () => [animation as unknown as Animation];
		vi.spyOn(performance, "now").mockReturnValue(5_000);

		const { rerender } = render(<ArtLayer inner="<g></g>" clock={1_000} />);
		// A new render with the same art, as every frame of a walk brings.
		rerender(<ArtLayer inner="<g></g>" clock={1_000} style={{ opacity: 0.5 }} />);
		expect(writes).toEqual(["<g></g>"]);
		expect(seeks).toEqual([4_000]);
		rerender(<ArtLayer inner="<rect></rect>" clock={1_000} defs="<defs></defs>" />);
		expect(writes).toEqual(["<g></g>", "<defs></defs><rect></rect>"]);
		expect(seeks).toEqual([4_000, 4_000]);
	});
});
