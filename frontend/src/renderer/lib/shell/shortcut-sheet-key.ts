import { useEffect, useRef } from "react";
import { matchesShortcutSheetBareKey } from "../../../shared/fork-shortcuts";
import { shellEnabled } from "./shell-flag";

const TERMINAL_SELECTOR = ".xterm, .terminal-surface, [data-testid='session-terminal']";

export function isEditableOrTerminalElement(target: EventTarget | null): boolean {
	if (!(target instanceof Element)) return false;
	const tag = target.tagName;
	if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
	if (target instanceof HTMLElement && target.isContentEditable) return true;
	if (target.closest("[contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only']")) return true;
	return Boolean(target.closest(TERMINAL_SELECTOR));
}

export function useShortcutSheetBareKey(onOpen: () => void, enabled = shellEnabled()): void {
	const onOpenRef = useRef(onOpen);
	onOpenRef.current = onOpen;

	useEffect(() => {
		if (!enabled) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.isComposing || event.repeat) return;
			if (isEditableOrTerminalElement(event.target)) return;
			if (
				!matchesShortcutSheetBareKey({
					key: event.key,
					code: event.code,
					ctrl: event.ctrlKey,
					meta: event.metaKey,
					shift: event.shiftKey,
					alt: event.altKey,
				})
			) {
				return;
			}
			event.preventDefault();
			onOpenRef.current();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [enabled]);
}
