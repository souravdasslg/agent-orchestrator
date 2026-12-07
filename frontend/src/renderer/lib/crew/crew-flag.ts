// Fork addition (Crew). The Crew screens show only in the browser preview
// (`npm run dev:web`) and only when asked for, until the daemon serves crews.
// Electron builds and upstream's own tests never see them.
import { usesPreviewWorkspaceData } from "../preview-mode";
import { readCrewPref } from "./crew-prefs";

/** Read once as the app loads: turning crews on or off takes a reload. */
const CREW_UI = usesPreviewWorkspaceData && (import.meta.env.VITE_AO_CREW === "1" || readCrewPref("ao.crew") === "1");

export function crewUiEnabled(): boolean {
	return CREW_UI;
}

