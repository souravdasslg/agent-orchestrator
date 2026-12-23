// Fork addition (Specs): remembers how much detail the user likes to read.
import { SPEC_DEPTHS, type SpecDepth } from "./spec-view";

const KEY = "ao.specs.depth";

export function readSpecDepth(): SpecDepth {
	try {
		return SPEC_DEPTHS.find((d) => d === localStorage.getItem(KEY)) ?? "normal";
	} catch {
		return "normal";
	}
}

export function saveSpecDepth(depth: SpecDepth): void {
	try {
		localStorage.setItem(KEY, depth);
	} catch {
		// Without storage the choice lasts as long as the page.
	}
}
