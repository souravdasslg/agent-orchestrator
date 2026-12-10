// Fork addition (Plans). Feature switch for Plans, chosen once at load:
// VITE_AO_PLANS=1 or localStorage["ao.plans"] === "1".

function readPlansPref(key: string): string | null {
	try {
		return typeof window !== "undefined" ? window.localStorage.getItem(key) : null;
	} catch {
		return null;
	}
}

const PLANS_ASKED = import.meta.env.VITE_AO_PLANS === "1" || readPlansPref("ao.plans") === "1";

export function plansEnabled(): boolean {
	return PLANS_ASKED;
}

export function readPlansEnginePref(): string | null {
	return readPlansPref("ao.plans.engine");
}
