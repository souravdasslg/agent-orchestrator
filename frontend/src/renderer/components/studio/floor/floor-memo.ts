// Fork addition (Crew). Small caches for drawing one floor frame after frame:
// a part is drawn again only when what it is drawn from changed.

/** The last value made, made again only when one of its inputs is no longer the same (Object.is). */
export function lastOf<T>(): (inputs: readonly unknown[], make: () => T) => T {
	let kept: { inputs: readonly unknown[]; value: T } | undefined;
	return (inputs, make) => {
		if (!kept || !sameInputs(kept.inputs, inputs)) kept = { inputs, value: make() };
		return kept.value;
	};
}

/**
 * Values by key, each made again only when its inputs changed. What a frame
 * doesn't ask for is let go once it is swept, so the cache holds one frame's
 * worth.
 */
export function byKey<T>(): { get: (key: string, inputs: readonly unknown[], make: () => T) => T; sweep: () => void } {
	let kept = new Map<string, { inputs: readonly unknown[]; value: T }>();
	let asked = new Map<string, { inputs: readonly unknown[]; value: T }>();
	return {
		get(key, inputs, make) {
			const found = asked.get(key) ?? kept.get(key);
			const entry = found && sameInputs(found.inputs, inputs) ? found : { inputs, value: make() };
			asked.set(key, entry);
			return entry.value;
		},
		sweep() {
			kept = asked;
			asked = new Map();
		},
	};
}

function sameInputs(a: readonly unknown[], b: readonly unknown[]): boolean {
	return a.length === b.length && a.every((input, index) => Object.is(input, b[index]));
}

/** A set of ids as one value, for a cache to tell whether it changed: an absent set holds none. */
export function idsOf(ids: Iterable<string> | undefined): string {
	return JSON.stringify([...(ids ?? [])].sort());
}
