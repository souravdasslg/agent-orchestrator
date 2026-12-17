// Fork addition (Shell). Fork-side marker registry for needs-you (amber) toasts
// so callers can raise amber toasts without changing upstream ui-store types.

import { type GlobalToast, type GlobalToastOptions, useUiStore } from "../../stores/ui-store";

const needsYouNonces = new Set<number>();

export function isNeedsYouToast(toast: Pick<GlobalToast, "nonce" | "dedupeKey">): boolean {
	if (needsYouNonces.has(toast.nonce)) return true;
	return Boolean(toast.dedupeKey?.startsWith("needs-you:"));
}

export function clearNeedsYouToastMarker(nonce: number): void {
	needsYouNonces.delete(nonce);
}

export function showNeedsYouToast(
	title: string,
	body?: string,
	options?: Omit<GlobalToastOptions, "tone">,
): number {
	const store = useUiStore.getState();
	store.showGlobalToast(title, body, {
		dismissible: true,
		...options,
		tone: "info",
	});
	const latest = useUiStore.getState().globalToasts.at(-1);
	if (latest) needsYouNonces.add(latest.nonce);
	return latest?.nonce ?? 0;
}

export function resetNeedsYouToastMarkers(): void {
	needsYouNonces.clear();
}
