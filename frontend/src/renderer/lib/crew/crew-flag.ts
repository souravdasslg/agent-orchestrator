// Fork addition (Crew). The one switch for crews, read once as the app loads,
// so turning crews on or off takes a reload. Electron builds and upstream's own
// tests see no crews unless asked.
import { readCrewPref } from "./crew-prefs";

const CREW_ASKED = import.meta.env.VITE_AO_CREW === "1" || readCrewPref("ao.crew") === "1";

export function crewEnabled(): boolean {
	return CREW_ASKED;
}
