// Fork addition (Shell). Load-time switch for the redesigned sidebar and Home,
// read once as the app loads so upstream tests run unchanged with it off.

function readShellPref(key: string): string | null {
	try {
		return typeof window !== "undefined" ? window.localStorage.getItem(key) : null;
	} catch {
		return null;
	}
}

export function resolveShellEnabled(envValue: string | undefined, prefValue: string | null): boolean {
	return envValue === "1" || prefValue === "1";
}

const SHELL_ASKED = resolveShellEnabled(import.meta.env.VITE_AO_SHELL, readShellPref("ao.shell"));

export function shellEnabled(): boolean {
	return SHELL_ASKED;
}
