// Fork addition (Crew). The one switch for crews, read once as the app loads,
// so turning crews on or off takes a reload. Electron builds and upstream's own
// tests see no crews unless asked.
import { shellEnabled } from "../shell/shell-flag";
import { readCrewPref } from "./crew-prefs";

export function resolveCrewEnabled(
	envValue: string | undefined,
	prefValue: string | null,
	shellOn: boolean,
): boolean {
	return envValue === "1" || prefValue === "1" || (shellOn && prefValue !== "0");
}

const CREW_ASKED = resolveCrewEnabled(
	import.meta.env.VITE_AO_CREW,
	readCrewPref("ao.crew"),
	shellEnabled(),
);

export function crewEnabled(): boolean {
	return CREW_ASKED;
}
