// Fork addition (Crew). The floor's keyframe player against CSS's own rules.
import { describe, expect, it } from "vitest";
import art from "./floor-art.json";
import { easing, type Track, transformCss, valueAt } from "./floor-keyframes";

const track = (keyframes: Track["keyframes"], base: Track["base"] = { transform: "none", opacity: "1" }): Track => ({ base, keyframes });

describe("the floor's keyframe player", () => {
	it("eases as CSS's timing functions do", () => {
		// CSS's ease at half time: 0.8024, as browsers compute it.
		expect(easing("ease")(0.5)).toBeCloseTo(0.8024, 4);
		expect(easing("linear")(0.3)).toBe(0.3);
		expect(easing("cubic-bezier(0, 0, 1, 1)")(0.42)).toBeCloseTo(0.42, 6);
		expect(easing("steps(4)")(0.3)).toBe(0.25);
		expect(easing("steps(4, start)")(0.3)).toBe(0.5);
		expect(() => easing("spring(1)")).toThrow();
	});

	it("eases each segment by the keyframe that starts it, with the base value standing in where no keyframe sets a property", () => {
		const fade = track([{ offset: 0.5, easing: "linear", opacity: "0" }]);
		// From the base (1) at 0% to 0 at 50%, eased by ease (the base's stand-in); back to the base by 100%, linearly.
		expect(valueAt(fade, "opacity", 0.25)).toBeCloseTo(1 - easing("ease")(0.5), 6);
		expect(valueAt(fade, "opacity", 0.75)).toBeCloseTo(0.5, 6);
		expect(valueAt(fade, "transform", 0.4)).toEqual([]);
	});

	it("mixes transform lists function by function, a shorter list going on as the identity", () => {
		const spin = track([
			{ offset: 0, easing: "linear", transform: "translate(0px, 0px) rotate(90deg)" },
			{ offset: 1, easing: "linear", transform: "translate(10px)" },
		]);
		expect(transformCss(valueAt(spin, "transform", 0.5))).toBe("translate(5px, 0px) rotate(45deg)");
		expect(transformCss([])).toBe("none");
	});

	it("rings the bell as Your Yes does: still until 2% after the Captain arrives, its first swing to 16°", () => {
		const { seconds, bell, waves } = art.moments.bell;
		const swing = bell.keyframes.find((frame) => frame.transform === "rotate(16deg)")!;
		expect(transformCss(valueAt(bell, "transform", 0))).toBe("rotate(0deg)");
		expect(transformCss(valueAt(bell, "transform", swing.offset))).toBe("rotate(16deg)");
		expect(valueAt(waves, "opacity", swing.offset)).toBeCloseTo(0.85, 6);
		expect(valueAt(waves, "opacity", 1)).toBe(0);
		// The swing starts 2% of the board's 11-s loop after the Captain arrives.
		expect(bell.keyframes.find((frame) => frame.offset > 0)!.offset * seconds).toBeCloseTo(0.22, 2);
	});
});
