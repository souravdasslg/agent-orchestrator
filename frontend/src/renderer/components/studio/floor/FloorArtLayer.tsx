// Fork addition (Crew). The Studio floor's SVG layers. The floor's look is an
// illustration, an exception to DESIGN.md.
import { type CSSProperties, useLayoutEffect, useMemo, useRef } from "react";
import { FRAME } from "./floor-stage";

/**
 * One of the floor's SVG layers, with the art's gradients and filters when it
 * uses them (the pen, the planes and the confetti, redrawn every frame they
 * move, don't). Its markup is written only when it changes (React rewrites it
 * whenever it gets a new object, which would re-parse the art every frame of a
 * walk), and a rewrite would start its loops over, so it seeks them to the
 * floor's clock: the steam goes on rising where it was. So does turning
 * reduced motion off.
 */
export function ArtLayer({ inner, clock, style, defs = "" }: { inner: string; clock: number; style?: CSSProperties; defs?: string }) {
	const ref = useRef<SVGSVGElement>(null);
	const html = useMemo(() => ({ __html: defs + inner }), [defs, inner]);
	useLayoutEffect(() => {
		const seek = () => {
			const now = performance.now() - clock;
			for (const animation of ref.current?.getAnimations?.({ subtree: true }) ?? []) animation.currentTime = now;
		};
		seek();
		// Reduced motion turned off starts the loops again: on the floor's clock too.
		const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
		motion?.addEventListener("change", seek);
		return () => motion?.removeEventListener("change", seek);
	}, [html, clock]);
	return (
		<svg ref={ref} className="studio-floor-art absolute inset-0 size-full" viewBox={`0 0 ${FRAME.width} ${FRAME.height}`} aria-hidden="true" style={style} dangerouslySetInnerHTML={html} />
	);
}
