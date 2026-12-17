// Fork addition (Shell). Feature visibility flags for surfaces hidden in the
// fork shell while keeping their underlying routes and settings intact when off.

import type { GlobalSettingsSection } from "../../stores/ui-store";
import { shellEnabled } from "./shell-flag";

export const SHELL_FLAGS = {
	showAccountAndSignIn: false,
	showConnectMobile: false,
	showCloudSuggestionBanner: false,
	showBots: false,
	showCommitAttribution: false,
} as const;

const HIDDEN_GLOBAL_SECTIONS = new Set<GlobalSettingsSection>([
	"teams",
	"notifications",
	"apiKeys",
	"billing",
	"coder",
	"compute",
	"remoteHosts",
	"mobile",
]);

export function forkHidesCloud(): boolean {
	return shellEnabled() && !SHELL_FLAGS.showAccountAndSignIn;
}

export function forkHidesCloudSuggestions(): boolean {
	return shellEnabled() && (!SHELL_FLAGS.showCloudSuggestionBanner || !SHELL_FLAGS.showAccountAndSignIn);
}

export function forkHidesMobile(): boolean {
	return shellEnabled() && !SHELL_FLAGS.showConnectMobile;
}

export function forkHidesBots(): boolean {
	return shellEnabled() && !SHELL_FLAGS.showBots;
}

export function forkHidesAttribution(): boolean {
	return shellEnabled() && !SHELL_FLAGS.showCommitAttribution;
}

export function forkHidesGlobalSettingsSection(section: GlobalSettingsSection): boolean {
	return shellEnabled() && HIDDEN_GLOBAL_SECTIONS.has(section);
}

export function forkSettingsSection(entry: { id: string; section: GlobalSettingsSection }): GlobalSettingsSection | undefined {
	if (entry.id === "color-theme" && shellEnabled()) return undefined;
	if (entry.id === "keep-awake" && forkHidesMobile()) return "general";
	if (forkHidesGlobalSettingsSection(entry.section)) return undefined;
	return entry.section;
}
