// Fork addition (Crew). The Crew screens show only in the browser preview
// (`npm run dev:web`) and only when asked for, until the daemon serves crews.
// Electron builds and upstream's own tests never see them.
import { usesPreviewWorkspaceData } from "../preview-mode";

const STORAGE_KEY = "ao.crew";

export function crewUiEnabled(): boolean {
	if (!usesPreviewWorkspaceData) return false;
	if (import.meta.env.VITE_AO_CREW === "1") return true;
	try {
		return globalThis.localStorage?.getItem(STORAGE_KEY) === "1";
	} catch {
		return false;
	}
}
