// Fork addition (Specs): remembers how much detail the user likes to read.
import { readCrewPref, writeCrewPref } from "../crew/crew-prefs";
import { SPEC_DEPTHS, type SpecDepth } from "./spec-view";

const KEY = "ao.specs.depth";

export function readSpecDepth(): SpecDepth {
	const saved = readCrewPref(KEY);
	return SPEC_DEPTHS.find((d) => d === saved) ?? "normal";
}

export function saveSpecDepth(depth: SpecDepth): void {
	writeCrewPref(KEY, depth);
}
