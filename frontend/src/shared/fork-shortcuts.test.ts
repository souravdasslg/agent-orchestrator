// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	FORK_SHORTCUTS,
	MAP_SEARCH_SHORTCUT_ID,
	SHORTCUT_SHEET_BARE_BINDING,
	forkDefaultShortcutBindings,
	isForkShortcutId,
	matchesShortcutSheetBareKey,
	resolveForkShortcutsEnabled,
	type ForkShortcutId,
} from "./fork-shortcuts";
import {
	APP_SHORTCUTS,
	defaultShortcutBindings,
	matchesAppShortcut,
	shortcutBindingAccelerator,
	shortcutBindingLabel,
	shortcutBindingValidationError,
	type ShortcutChord,
} from "./shortcuts";

function chord(overrides: Partial<ShortcutChord> & { key: string }): ShortcutChord {
	return { ctrl: false, meta: false, shift: false, alt: false, ...overrides };
}

describe("fork shortcuts catalog and defaults", () => {
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.resetModules();
	});

	it("enables fork shortcuts only when env or localStorage enables the shell", () => {
		expect(resolveForkShortcutsEnabled("1", null)).toBe(true);
		expect(resolveForkShortcutsEnabled(undefined, "1")).toBe(true);
		expect(resolveForkShortcutsEnabled("0", "1")).toBe(true);
		expect(resolveForkShortcutsEnabled(undefined, null)).toBe(false);
		expect(resolveForkShortcutsEnabled("0", "0")).toBe(false);
	});

	it("keeps fork shortcuts out of APP_SHORTCUTS when shell is off and includes all of them when shell is on", async () => {
		for (const { id } of FORK_SHORTCUTS) {
			expect(APP_SHORTCUTS.some((entry) => entry.id === id)).toBe(false);
		}

		vi.stubEnv("VITE_AO_SHELL", "1");
		vi.resetModules();
		const shortcuts = await import("./shortcuts");
		for (const { id } of FORK_SHORTCUTS) {
			expect(shortcuts.APP_SHORTCUTS.some((entry) => entry.id === id)).toBe(true);
		}
	});

	it.each([true, false])("never clashes with any existing or fork default binding (macOS: %s)", (isMac) => {
		const seen = new Map<string, string>();
		for (const { id } of [...APP_SHORTCUTS, ...FORK_SHORTCUTS]) {
			for (const binding of defaultShortcutBindings(id, isMac)) {
				const signature = [
					binding.code ?? binding.key.toLowerCase(),
					binding.ctrl,
					binding.meta,
					binding.shift,
					binding.alt,
				].join("|");
				expect(seen.get(signature), `${id} collides with ${seen.get(signature)}`).toBeUndefined();
				seen.set(signature, id);
			}
		}
	});

	it("provides valid, non-empty, accelerator-safe defaults on both platforms", () => {
		for (const { id } of FORK_SHORTCUTS) {
			expect(isForkShortcutId(id)).toBe(true);
			for (const isMac of [true, false]) {
				const bindings = forkDefaultShortcutBindings(id, isMac);
				expect(bindings.length).toBeGreaterThan(0);
				for (const bound of bindings) {
					expect(shortcutBindingValidationError(bound, isMac), `${id} (mac=${isMac})`).toBeNull();
					expect(shortcutBindingAccelerator(bound), `${id} (mac=${isMac})`).toBeTruthy();
					expect(bound.code, `${id} carries code ${bound.code}`).toBeUndefined();
				}
			}
		}
		expect(isForkShortcutId("command-palette")).toBe(false);
	});

	it("keeps Windows/Linux defaults safe from AltGr, terminal readline, copy/paste, and Alt+Shift", () => {
		const altGr: Array<[string, string]> = [
			["@", "KeyQ"], ["{", "Digit7"], ["}", "Digit0"], ["[", "Digit8"], ["]", "Digit9"],
			["#", "Digit3"], ["ł", "KeyL"], ["1", "Digit1"],
		];
		for (const [key, code] of altGr) {
			for (const shift of [false, true]) {
				const pressed = chord({ key, code, ctrl: true, alt: true, shift });
				for (const { id } of FORK_SHORTCUTS) {
					expect(matchesAppShortcut(id, pressed, false), `${id} fired from AltGr ${key}`).toBe(false);
				}
			}
		}

		for (const { id } of FORK_SHORTCUTS) {
			for (const bound of forkDefaultShortcutBindings(id, false)) {
				if (bound.ctrl && bound.shift && !bound.alt && !bound.meta) {
					expect(["c", "v", "u"]).not.toContain(bound.key.toLowerCase());
				}
				expect(bound.alt && bound.shift && !bound.ctrl && !bound.meta).toBe(false);
			}
		}
	});

	it("binds Home, Needs you, Plans, and project tabs to the expected macOS and Windows/Linux chords", () => {
		const expectedMac: Array<[ForkShortcutId, string, ShortcutChord]> = [
			["go-home", "⇧⌘0", chord({ key: "0", meta: true, shift: true })],
			["go-needs-you", "⇧⌘J", chord({ key: "J", meta: true, shift: true })],
			["go-plans", "⇧⌘L", chord({ key: "L", meta: true, shift: true })],
			["project-tab-board", "⌥⌘1", chord({ key: "1", meta: true, alt: true })],
			["project-tab-map", "⌥⌘2", chord({ key: "2", meta: true, alt: true })],
			["project-tab-studio", "⌥⌘3", chord({ key: "3", meta: true, alt: true })],
			["project-tab-crew", "⌥⌘4", chord({ key: "4", meta: true, alt: true })],
			["project-tab-settings", "⌥⌘5", chord({ key: "5", meta: true, alt: true })],
		];
		for (const [id, label, pressed] of expectedMac) {
			const [first] = defaultShortcutBindings(id, true);
			expect(shortcutBindingLabel(first, true)).toBe(label);
			expect(matchesAppShortcut(id, pressed, true)).toBe(true);
		}

		const expectedNonMac: Array<[ForkShortcutId, ShortcutChord]> = [
			["go-home", chord({ key: "0", ctrl: true, shift: true })],
			["go-needs-you", chord({ key: "J", ctrl: true, shift: true })],
			["go-plans", chord({ key: "L", ctrl: true, alt: true, shift: true })],
			["project-tab-board", chord({ key: "1", alt: true })],
			["project-tab-map", chord({ key: "2", alt: true })],
			["project-tab-studio", chord({ key: "3", alt: true })],
			["project-tab-crew", chord({ key: "4", alt: true })],
			["project-tab-settings", chord({ key: "5", alt: true })],
		];
		for (const [id, pressed] of expectedNonMac) {
			expect(matchesAppShortcut(id, pressed, false)).toBe(true);
		}
	});

	it("matches shifted and Option-composed digit chords reported by macOS keyboards", () => {
		expect(matchesAppShortcut("go-home", chord({ key: ")", code: "Digit0", meta: true, shift: true }), true)).toBe(true);
		expect(matchesAppShortcut("go-home", chord({ key: ")", code: "Digit0", ctrl: true, shift: true }), false)).toBe(true);
		expect(matchesAppShortcut("project-tab-board", chord({ key: "¡", code: "Digit1", meta: true, alt: true }), true)).toBe(true);
		expect(matchesAppShortcut("project-tab-map", chord({ key: "™", code: "Digit2", meta: true, alt: true }), true)).toBe(true);
		expect(matchesAppShortcut("project-tab-studio", chord({ key: "£", code: "Digit3", meta: true, alt: true }), true)).toBe(true);
		expect(matchesAppShortcut("project-tab-crew", chord({ key: "¢", code: "Digit4", meta: true, alt: true }), true)).toBe(true);
		expect(matchesAppShortcut("project-tab-settings", chord({ key: "∞", code: "Digit5", meta: true, alt: true }), true)).toBe(true);
		expect(matchesAppShortcut("project-tab-board", chord({ key: "™", code: "Digit2", meta: true, alt: true }), true)).toBe(false);
		expect(matchesAppShortcut("go-home", chord({ key: ")", code: "Digit9", meta: true, shift: true }), true)).toBe(false);
	});

	it("preserves Find file, terminal toggle, and contextual Map search defaults", () => {
		expect(matchesAppShortcut("quick-open-file", chord({ key: "p", meta: true }), true)).toBe(true);
		expect(matchesAppShortcut("toggle-terminal", chord({ key: "j", meta: true }), true)).toBe(true);
		expect(matchesAppShortcut("command-palette", chord({ key: "k", meta: true }), true)).toBe(true);
		expect(MAP_SEARCH_SHORTCUT_ID).toBe("find-in-chat");
		expect(matchesAppShortcut(MAP_SEARCH_SHORTCUT_ID, chord({ key: "f", meta: true }), true)).toBe(true);
		expect(matchesAppShortcut(MAP_SEARCH_SHORTCUT_ID, chord({ key: "f", ctrl: true }), false)).toBe(true);
	});

	it("matches bare question mark for the shortcut sheet without modifier chords", () => {
		expect(SHORTCUT_SHEET_BARE_BINDING.key).toBe("?");
		expect(matchesShortcutSheetBareKey(chord({ key: "?" }))).toBe(true);
		expect(matchesShortcutSheetBareKey(chord({ key: "?", shift: true }))).toBe(true);
		expect(matchesShortcutSheetBareKey(chord({ key: "?", meta: true }))).toBe(false);
		expect(matchesShortcutSheetBareKey(chord({ key: "?", ctrl: true }))).toBe(false);
		expect(matchesShortcutSheetBareKey(chord({ key: "?", alt: true }))).toBe(false);
		expect(matchesShortcutSheetBareKey(chord({ key: "/" }))).toBe(false);
	});
});
