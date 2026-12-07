// Fork addition (Crew). The crew's few saved settings in the browser preview,
// read and written without throwing where storage is full or blocked.
type PrefStore = Pick<Storage, "getItem" | "setItem">;

function browserStore(): PrefStore | null {
	try {
		return globalThis.localStorage ?? null;
	} catch {
		return null;
	}
}

export function readCrewPref(key: string, store: PrefStore | null = browserStore()): string | null {
	try {
		return store?.getItem(key) ?? null;
	} catch {
		return null;
	}
}

/** A full or blocked storage keeps the value for this page only. */
export function writeCrewPref(key: string, value: string, store: PrefStore | null = browserStore()): void {
	try {
		store?.setItem(key, value);
	} catch {
		// Nothing to do: the caller already holds the value.
	}
}
