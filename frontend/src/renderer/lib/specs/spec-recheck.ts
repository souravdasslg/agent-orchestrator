// Fork addition (Specs): whether a feature, or any of its requirements, needs a recheck.
import type { SpecTreeEntry } from "./specs-types";

export function hasFeatureRecheck(feature: SpecTreeEntry): boolean {
	return Boolean(feature.recheckReason) || Boolean(feature.requirementStates?.some((rs) => rs.state === "recheck"));
}
