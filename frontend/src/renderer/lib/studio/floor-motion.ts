// Fork addition (Crew). When the Studio floor moves: not under the user's
// reduced-motion setting (its moments don't play and its loops rest), and not
// in a hidden window.
import { pageHidden } from "../page-hidden";

/** The media query for the setting. */
export const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

let query: MediaQueryList | null | undefined;

/** The one media query list the floor reads the setting from; null where there is none (tests without matchMedia). */
function motionQuery(): MediaQueryList | null {
	query ??= typeof window.matchMedia === "function" ? window.matchMedia(REDUCED_MOTION) : null;
	return query;
}

/** Whether the user asked for reduced motion, read live. */
export function reducedMotion(): boolean {
	return motionQuery()?.matches ?? false;
}

/** Calls `listener` whenever the setting changes; returns the unsubscribe. */
export function onReducedMotionChange(listener: () => void): () => void {
	const motion = motionQuery();
	motion?.addEventListener("change", listener);
	return () => motion?.removeEventListener("change", listener);
}

/** Nothing on the floor plays in a hidden window or with reduced motion. */
export function floorStill(): boolean {
	return pageHidden() || reducedMotion();
}
