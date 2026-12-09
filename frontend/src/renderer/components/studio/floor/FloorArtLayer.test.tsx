// Fork addition (Crew). The floor's SVG layers keep their loops running and play a moment's rules on their parts.
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import art from "../../../lib/studio/floor-art.json";
import { ArtLayer, type PlayedRule } from "./FloorArtLayer";

const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock("../../../lib/studio/floor-motion", async (original) => ({ ...(await original<object>()), reducedMotion: () => motion.reduced }));

const YES: readonly PlayedRule[] = art.yes.play;
const DESK = ["bell", "wave0", "wave1", "lamp", "mon2", "dim"].map((part) => `<g class="sf-${part}"></g>`).join("");

/** Your desk's parts drawn by a layer playing Your Yes `seconds` from the Captain's arrival (undefined: at rest). */
function yesAt(seconds: number | undefined) {
	const { container } = render(<ArtLayer inner={DESK} clock={0} rules={YES} at={seconds === undefined ? undefined : seconds / art.yes.seconds} />);
	const style = (part: string) => container.querySelector<SVGElement>(`.sf-${part}`)!.style;
	return { style, opacity: (part: string) => Number(style(part).opacity) };
}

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
				if (this.localName === "g") writes.push(html);
				own.set!.call(this, html);
			},
		});
		const seeks: number[] = [];
		const animation = { set currentTime(ms: number) { seeks.push(ms); } };
		Element.prototype.getAnimations = () => [animation as unknown as Animation];
		vi.spyOn(performance, "now").mockReturnValue(5_000);

		const { rerender } = render(<ArtLayer inner="<g></g>" clock={1_000} />);
		// A new render with the same art, as every frame of a walk brings.
		rerender(<ArtLayer inner="<g></g>" clock={1_000} />);
		expect(writes).toEqual(["<g></g>"]);
		expect(seeks).toEqual([4_000]);
		rerender(<ArtLayer inner="<rect></rect>" clock={1_000} />);
		expect(writes).toEqual(["<g></g>", "<rect></rect>"]);
		expect(seeks).toEqual([4_000, 4_000]);
		// A layer without loops (the carried pen, the planes, the confetti) seeks nothing.
		rerender(<ArtLayer inner="<circle></circle>" clock={1_000} loops={false} />);
		expect(seeks).toEqual([4_000, 4_000]);
	});

	it("writes and seeks only the part that changed, in one SVG", () => {
		const writes: string[] = [];
		Object.defineProperty(Element.prototype, "innerHTML", {
			...own,
			set(this: Element, html: string) {
				if (this.localName === "g") writes.push(html);
				own.set!.call(this, html);
			},
		});
		const seeks: string[] = [];
		Element.prototype.getAnimations = function (this: Element) {
			const part = this.innerHTML;
			return [{ set currentTime(_ms: number) { seeks.push(part); } } as unknown as Animation];
		};
		const room = "<g class=\"sf-steam\"></g>";
		const { container, rerender } = render(<ArtLayer inner={[room, "<rect></rect>"]} clock={0} />);
		expect(container.querySelectorAll("svg")).toHaveLength(1);
		expect(writes).toEqual([room, "<rect></rect>"]);
		// A sticky sliding on the wall: only the wall is written again, and the room's loops are left running.
		rerender(<ArtLayer inner={[room, "<circle></circle>"]} clock={0} />);
		expect(writes).toEqual([room, "<rect></rect>", "<circle></circle>"]);
		expect(seeks).toEqual([room, "<rect></rect>", "<circle></circle>"]);
	});

	it("rings the bell by Your Yes's own keyframes, about its foot", () => {
		const swing = YES.find((rule) => rule.selector === ".sf-bell")!.track.keyframes.find((frame) => frame.transform === "rotate(16deg)")!;
		const { style, opacity } = yesAt(swing.offset * art.yes.seconds);
		expect(style("bell").transform).toBe("rotate(16deg)");
		expect(style("bell").transformOrigin).toBe("50% 100%");
		expect(opacity("wave0")).toBeCloseTo(0.85, 6);
		expect(opacity("wave1")).toBeCloseTo(0.85, 6);
		// The bell only turns: the lamp keeps its own transform.
		expect(style("lamp").transform).toBe("");
	});

	it("updates a playing moment on rerender when at changes", () => {
		const { container, rerender } = render(<ArtLayer inner={DESK} clock={0} rules={YES} at={-2 / art.yes.seconds} />);
		const dim = () => Number(container.querySelector<SVGElement>(".sf-dim")!.style.opacity);
		expect(dim()).toBe(0);
		rerender(<ArtLayer inner={DESK} clock={0} rules={YES} at={(0.0301 * 11) / art.yes.seconds} />);
		expect(dim()).toBeCloseTo(1, 2);
	});

	it("wakes your desk as Your Yes does: dark on the way over, then the dim, the lamp flickering on and the monitor's question mark", () => {
		// On the way over: the lamp off, the monitor on its resting screen, no dim, the bell still.
		const before = yesAt(-2);
		expect(before.style("bell").transform).toBe("rotate(0deg)");
		expect(["wave0", "lamp", "mon2", "dim"].map(before.opacity)).toEqual([0, 0, 0, 0]);
		// From the arrival in % of the board's 11-s loop: the dim over 3%; the lamp 0.7 at 2%, 0.2 at 3%, on at 5%; the "?" at 2% over 0.5%.
		const at = (pct: number, part: string) => yesAt((pct / 100) * 11).opacity(part);
		expect(at(1.5, "dim")).toBeCloseTo(0.5, 1);
		expect(at(3.01, "dim")).toBeCloseTo(1, 2);
		expect(at(2, "lamp")).toBeCloseTo(0.7, 2);
		expect(at(3, "lamp")).toBeCloseTo(0.2, 2);
		expect(at(5.01, "lamp")).toBeCloseTo(1, 2);
		expect(at(1.99, "mon2")).toBe(0);
		expect(at(2.51, "mon2")).toBeCloseTo(1, 2);
	});

	it("at rest holds the moment's end, and with motion off the board's still frame (the waves showing)", () => {
		const rest = yesAt(undefined);
		expect(["wave0", "lamp", "mon2", "dim"].map(rest.opacity)).toEqual([0, 1, 1, 1]);
		expect(rest.style("bell").transform).toBe("rotate(0deg)");
		motion.reduced = true;
		try {
			const still = yesAt(undefined);
			expect(["wave0", "lamp", "mon2", "dim"].map(still.opacity)).toEqual([1, 1, 1, 1]);
			expect(still.style("bell").transform).toBe("none");
		} finally {
			motion.reduced = false;
		}
	});
});
