import type { ShortcutBinding, ShortcutChord, ShortcutDefinition } from "./shortcuts";

export type ProjectTabShortcutId =
	| "project-tab-board"
	| "project-tab-map"
	| "project-tab-studio"
	| "project-tab-crew"
	| "project-tab-specs"
	| "project-tab-settings";

export type ForkShortcutId =
	| "go-home"
	| "go-needs-you"
	| "go-plans"
	| ProjectTabShortcutId;

export type ForkShortcutDefinition = Omit<ShortcutDefinition, "id"> & {
	id: ForkShortcutId;
};

export const FORK_SHORTCUTS: readonly ForkShortcutDefinition[] = [
	{ id: "go-home", label: "Home", category: "Navigation" },
	{ id: "go-needs-you", label: "Needs you", category: "Navigation" },
	{ id: "go-plans", label: "Plans", category: "Navigation" },
	{ id: "project-tab-board", label: "Board", category: "Navigation" },
	{ id: "project-tab-map", label: "Map", category: "Navigation" },
	{ id: "project-tab-studio", label: "Studio", category: "Navigation" },
	{ id: "project-tab-crew", label: "Crew", category: "Navigation" },
	{ id: "project-tab-specs", label: "Specs", category: "Navigation" },
	{ id: "project-tab-settings", label: "Project settings", category: "Navigation" },
];

const FORK_SHORTCUT_ID_SET: ReadonlySet<string> = new Set(FORK_SHORTCUTS.map((shortcut) => shortcut.id));

export function isForkShortcutId(id: string): id is ForkShortcutId {
	return FORK_SHORTCUT_ID_SET.has(id);
}

export const MAP_SEARCH_SHORTCUT_ID = "find-in-chat" as const;

export const SHORTCUT_SHEET_BARE_BINDING: ShortcutBinding = {
	key: "?",
	ctrl: false,
	meta: false,
	shift: false,
	alt: false,
};

export function matchesShortcutSheetBareKey(chord: ShortcutChord): boolean {
	return chord.key === "?" && !chord.ctrl && !chord.meta && !chord.alt;
}

const binding = (
	key: string,
	modifiers: Partial<Pick<ShortcutBinding, "ctrl" | "meta" | "shift" | "alt" | "code">>,
): ShortcutBinding => ({
	key,
	ctrl: false,
	meta: false,
	shift: false,
	alt: false,
	...modifiers,
});

export function forkDefaultShortcutBindings(id: ForkShortcutId, isMac: boolean): readonly ShortcutBinding[] {
	const primary = isMac ? { meta: true } : { ctrl: true };
	const projectTab = isMac ? { meta: true, alt: true } : { alt: true };
	switch (id) {
		case "go-home":
			return [binding("0", { ...primary, shift: true })];
		case "go-needs-you":
			return [binding("j", { ...primary, shift: true })];
		case "go-plans":
			return [isMac ? binding("l", { meta: true, shift: true }) : binding("l", { ctrl: true, alt: true, shift: true })];
		case "project-tab-board":
			return [binding("1", projectTab)];
		case "project-tab-map":
			return [binding("2", projectTab)];
		case "project-tab-studio":
			return [binding("3", projectTab)];
		case "project-tab-crew":
			return [binding("4", projectTab)];
		case "project-tab-settings":
			return [binding("5", projectTab)];
		case "project-tab-specs":
			return [binding("6", projectTab)];
	}
}

const SHIFTED_DIGIT: Record<string, string> = {
	"0": ")",
	"1": "!",
	"2": "@",
	"3": "#",
	"4": "$",
	"5": "%",
	"6": "^",
	"7": "&",
	"8": "*",
	"9": "(",
};

export function forkDigitCodeMatches(chord: ShortcutChord, candidate: ShortcutBinding): boolean {
	if (!/^[0-9]$/.test(candidate.key)) return false;
	if (!candidate.shift && !candidate.alt) return false;
	if (chord.code !== `Digit${candidate.key}`) return false;
	if (candidate.alt && !/^[\x21-\x7e]$/.test(chord.key)) return true;
	return candidate.shift && SHIFTED_DIGIT[candidate.key] === chord.key;
}

export function resolveForkShortcutsEnabled(envValue: string | undefined, prefValue: string | null): boolean {
	return envValue === "1" || prefValue === "1";
}

function readShellEnv(): string | undefined {
	if (import.meta.env?.VITE_AO_SHELL === "1") return "1";
	if (typeof process !== "undefined" && process.env.VITE_AO_SHELL === "1") return "1";
	return undefined;
}

function readShellPref(): string | null {
	try {
		return typeof window !== "undefined" ? window.localStorage.getItem("ao.shell") : null;
	} catch {
		return null;
	}
}

export function forkShortcutsEnabled(): boolean {
	return resolveForkShortcutsEnabled(readShellEnv(), readShellPref());
}

export function activeForkShortcuts(): readonly ForkShortcutDefinition[] {
	return forkShortcutsEnabled() ? FORK_SHORTCUTS : [];
}

export const FORK_EXTRA_MENU_COMMAND_IDS = [
	"open-settings",
	"new-project",
	"go-home",
	"go-needs-you",
	"go-plans",
	"project-tab-board",
	"project-tab-map",
	"project-tab-studio",
	"next-attention-session",
] as const;

export type ForkExtraMenuCommandId = (typeof FORK_EXTRA_MENU_COMMAND_IDS)[number];

export function isForkMenuActionId(id: string): boolean {
	return id === "open-in-file-manager" || id === "toggle-notifications" || id === "new-project";
}
