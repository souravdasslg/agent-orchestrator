// Fork addition (Plans). Feature switch for Plans, chosen once at load:
// VITE_AO_PLANS=1 or localStorage["ao.plans"] === "1".

import { readCrewPref } from "../crew/crew-prefs";
import { shellEnabled } from "../shell/shell-flag";

export function resolvePlansEnabled(
	envValue: string | undefined,
	prefValue: string | null,
	shellOn: boolean,
): boolean {
	return envValue === "1" || prefValue === "1" || (shellOn && prefValue !== "0");
}

const PLANS_ASKED = resolvePlansEnabled(
	import.meta.env.VITE_AO_PLANS,
	readCrewPref("ao.plans"),
	shellEnabled(),
);

export function plansEnabled(): boolean {
	return PLANS_ASKED;
}

export function readPlansEnginePref(): string | null {
	return readCrewPref("ao.plans.engine");
}
