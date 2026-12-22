// Fork addition (Shell). Unified Escape handler for full pages: yields to open
// overlays, editable fields, and handled events (including chat turn-stop Esc),
// dismisses an open hover card or page-local layer first, and otherwise walks
// router history back with Home ("/") as fallback.

import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { dismissHoverCards } from "../../components/ui/hover-card";
import { useUiStore } from "../../stores/ui-store";
import { isDialogOrMenuOpen, queryShown } from "../dom-selectors";

export const PAGE_ESCAPE_ROOT_ATTR = "data-page-escape-root";

const EDITABLE_SELECTOR = 'input, textarea, select, [role="textbox"], .xterm, webview, [data-browser-view]';

const OPEN_RADIX_OVERLAY_SELECTOR = [
	'[data-slot="popover-content"][data-state="open"]',
	'[data-slot="dropdown-menu-content"][data-state="open"]',
	'[data-slot="select-content"][data-state="open"]',
	'[data-slot="command-dialog-content"][data-state="open"]',
	'[data-slot="dialog-content"][data-state="open"]',
	'[data-slot="sheet-content"][data-state="open"]',
	'[role="listbox"][data-state="open"]',
	'[data-radix-popper-content-wrapper] [data-state="open"]:not([data-slot="tooltip-content"]):not([role="tooltip"]):not([data-slot="hover-card-content"])',
].join(", ");

const OPEN_UNMANAGED_OVERLAY_SELECTOR = [
	`[role="dialog"]:not([data-state]):not([${PAGE_ESCAPE_ROOT_ATTR}])`,
	`[role="alertdialog"]:not([data-state]):not([${PAGE_ESCAPE_ROOT_ATTR}])`,
	'[role="menu"]:not([data-state])',
	'[role="listbox"]:not([data-state])',
].join(", ");

const OPEN_HOVER_CARD_SELECTOR = '[data-slot="hover-card-content"][data-state="open"]';

export interface PageEscapeRouter {
	history: {
		canGoBack: () => boolean;
		back: () => void;
	};
	navigate: (options: { to: "/" }) => unknown;
	state?: {
		location?: {
			pathname?: string;
		};
	};
}

export function dismissRunningTurn(): boolean {
	const stop = queryShown<HTMLButtonElement>('[data-chat-find-scope] [data-telemetry-id="composer.stop"]:not(:disabled)');
	stop?.click();
	return stop !== null;
}

export interface UsePageEscapeOptions {
	enabled?: boolean;
	onDismissLayer?: () => boolean;
	onNavigateBack?: () => void;
}

export function isEditableElement(target: EventTarget | null): boolean {
	if (!(target instanceof Element)) return false;
	if (target instanceof HTMLElement && target.isContentEditable) return true;
	const editableHost = target.closest("[contenteditable]");
	if (editableHost && editableHost.getAttribute("contenteditable")?.toLowerCase() !== "false") return true;
	return target.closest(EDITABLE_SELECTOR) !== null;
}

export function isManagedOverlayOpen(): boolean {
	const ui = useUiStore.getState();
	if (
		ui.isCommandPaletteOpen ||
		ui.settingsModal !== null ||
		ui.archiveModal !== null ||
		ui.firstRunOnboardingOpen ||
		ui.updateInstallPromptOpen
	) {
		return true;
	}
	if (typeof document === "undefined") return false;
	if (isDialogOrMenuOpen()) return true;
	return document.querySelector(OPEN_RADIX_OVERLAY_SELECTOR) !== null;
}

export function isOverlayLayerOpen(): boolean {
	if (isManagedOverlayOpen()) return true;
	if (typeof document === "undefined") return false;
	return queryShown(OPEN_UNMANAGED_OVERLAY_SELECTOR) !== null;
}

export function navigateBackOrHome(router: PageEscapeRouter): void {
	if (router.history.canGoBack()) {
		router.history.back();
		return;
	}
	if (router.state?.location?.pathname !== "/") {
		void router.navigate({ to: "/" });
	}
}

export function usePageEscape(options?: UsePageEscapeOptions): void {
	const enabled = options?.enabled ?? true;
	const router = useRouter({ warn: false });
	const routerRef = useRef<PageEscapeRouter | undefined>(router as PageEscapeRouter | undefined);
	routerRef.current = router as PageEscapeRouter | undefined;
	const dismissLayerRef = useRef(options?.onDismissLayer);
	dismissLayerRef.current = options?.onDismissLayer;
	const navigateBackRef = useRef(options?.onNavigateBack);
	navigateBackRef.current = options?.onNavigateBack;

	useEffect(() => {
		if (!enabled || typeof window === "undefined") return;
		// Snapshot overlay state on capture so a layer that unmounts during
		// target/document bubble without calling preventDefault still absorbs Esc.
		let capturedOverlayEvent: KeyboardEvent | null = null;

		const onCapture = (event: KeyboardEvent) => {
			if (
				event.key !== "Escape" ||
				event.altKey ||
				event.ctrlKey ||
				event.metaKey ||
				event.shiftKey ||
				event.repeat
			) {
				return;
			}
			capturedOverlayEvent = isOverlayLayerOpen() ? event : null;
		};

		const onBubble = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			const hadOverlay = capturedOverlayEvent === event;
			if (hadOverlay) capturedOverlayEvent = null;
			if (
				event.defaultPrevented ||
				event.isComposing ||
				event.keyCode === 229 ||
				event.altKey ||
				event.ctrlKey ||
				event.metaKey ||
				event.shiftKey ||
				event.repeat
			) {
				return;
			}
			if (
				isEditableElement(event.target) ||
				(document.activeElement !== event.target && isEditableElement(document.activeElement))
			) {
				return;
			}
			if (hadOverlay || isOverlayLayerOpen()) return;
			if (queryShown(OPEN_HOVER_CARD_SELECTOR) !== null) {
				event.preventDefault();
				dismissHoverCards();
				return;
			}
			if (dismissLayerRef.current?.()) {
				event.preventDefault();
				return;
			}
			event.preventDefault();
			if (navigateBackRef.current) {
				navigateBackRef.current();
				return;
			}
			if (routerRef.current) {
				navigateBackOrHome(routerRef.current);
			}
		};

		window.addEventListener("keydown", onCapture, true);
		window.addEventListener("keydown", onBubble);
		return () => {
			window.removeEventListener("keydown", onCapture, true);
			window.removeEventListener("keydown", onBubble);
		};
	}, [enabled]);
}
