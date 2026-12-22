// Fork addition (Crew). A reasoning effort in the user's language, for lib code that must not import a component.
import type { TFunction } from "i18next";

const EFFORT_LEVEL_KEYS = {
	none: "settings.models.effortLevel.none",
	minimal: "settings.models.effortLevel.minimal",
	low: "settings.models.effortLevel.low",
	medium: "settings.models.effortLevel.medium",
	high: "settings.models.effortLevel.high",
	xhigh: "settings.models.effortLevel.xhigh",
	max: "settings.models.effortLevel.max",
} as const;

export function effortLevelKey(value: string): (typeof EFFORT_LEVEL_KEYS)[keyof typeof EFFORT_LEVEL_KEYS] | undefined {
	return Object.hasOwn(EFFORT_LEVEL_KEYS, value) ? EFFORT_LEVEL_KEYS[value as keyof typeof EFFORT_LEVEL_KEYS] : undefined;
}

/** Known levels are localized; any other name a provider reports is shown as it is, capitalized. */
export function formatEffortLabel(value: string, t: TFunction): string {
	const key = effortLevelKey(value.trim().toLowerCase());
	return key ? t(key) : value.charAt(0).toUpperCase() + value.slice(1);
}
