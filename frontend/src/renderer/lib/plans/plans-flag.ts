// Fork addition (Plans). Feature switch for Plans, chosen once at load:
// VITE_AO_PLANS=1 or localStorage["ao.plans"] === "1".

import { readCrewPref } from "../crew/crew-prefs";

const PLANS_ASKED = import.meta.env.VITE_AO_PLANS === "1" || readCrewPref("ao.plans") === "1";

export function plansEnabled(): boolean {
	return PLANS_ASKED;
}

export function readPlansEnginePref(): string | null {
	return readCrewPref("ao.plans.engine");
}
