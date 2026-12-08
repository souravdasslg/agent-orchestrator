// Fork addition (Crew). The user's reduced-motion setting, as the Studio floor
// reads it: its moments don't play and its loops rest.

/** The media query for the setting. */
export const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

let query: MediaQueryList | undefined;

/** Whether the user asked for reduced motion, read live from one media query list. */
export function reducedMotion(): boolean {
	query ??= window.matchMedia(REDUCED_MOTION);
	return query.matches;
}
