// Fork addition (Crew). Two switches, both read once as the app loads, so
// turning crews on or off takes a reload. Electron builds and upstream's own
// tests see neither unless asked.
import { usesPreviewWorkspaceData } from "../preview-mode";
import { readCrewPref } from "./crew-prefs";

const CREW_ASKED = import.meta.env.VITE_AO_CREW === "1" || readCrewPref("ao.crew") === "1";

/** Jobs and the room (sidebar row, board card, start chip, room) run only in the browser preview, on its fake engine, until the daemon serves them. */
const CREW_UI = usesPreviewWorkspaceData && CREW_ASKED;

export function crewUiEnabled(): boolean {
	return CREW_UI;
}

/** Crew settings run wherever crews are asked for: on the fake engine in the preview, on the daemon in the desktop app. */
export function crewSettingsEnabled(): boolean {
	return CREW_ASKED;
}
