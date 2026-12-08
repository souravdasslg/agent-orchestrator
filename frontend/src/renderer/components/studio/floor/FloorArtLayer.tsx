// Fork addition (Crew). The Studio floor's SVG layers. The floor's look is an
// illustration, an exception to DESIGN.md.
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { type Track, transformCss, valueAt } from "../../../lib/studio/floor-keyframes";
import { onReducedMotionChange, reducedMotion } from "../../../lib/studio/floor-motion";
import { FRAME } from "./floor-stage";

/** A board's rule that plays on parts of a layer over a moment: the parts it selects, the box and origin they turn about, and its keyframes. */
export interface PlayedRule {
	selector: string;
	box?: string;
	origin?: string;
	track: Track;
}

/** A moment playing on a layer: its rules, and how far through it is (0 to 1, outside while the moment rests before or after); undefined at rest. */
export interface LayerMoment {
	rules: readonly PlayedRule[];
	at: number | undefined;
}

/**
 * One of the floor's SVG layers. Its markup is written only when it changes
 * (React rewrites it whenever it gets a new object, which would re-parse the
 * art every frame of a walk), and a rewrite would start its loops over, so a
 * layer with loops seeks them to the floor's clock: the steam goes on rising
 * where it was. So does turning reduced motion off. A moment's rules play on
 * the parts they select: at rest those hold the moment's last value, or with
 * motion off their own, as the board's still frame draws them.
 */
export function ArtLayer({ inner, clock, loops = true, moment }: { inner: string; clock: number; loops?: boolean; moment?: LayerMoment }) {
	const ref = useRef<SVGSVGElement>(null);
	const html = useMemo(() => ({ __html: inner }), [inner]);
	const parts = useRef<ReadonlyArray<{ rule: PlayedRule; elements: SVGElement[]; transform: boolean; opacity: boolean }>>([]);
	const latest = useRef({ clock, loops, at: moment?.at });
	latest.current = { clock, loops, at: moment?.at };

	const seek = () => {
		if (!latest.current.loops) return;
		const now = performance.now() - latest.current.clock;
		for (const animation of ref.current?.getAnimations?.({ subtree: true }) ?? []) animation.currentTime = now;
	};
	const play = () => {
		const at = latest.current.at ?? (reducedMotion() ? undefined : 1);
		for (const { rule, elements, transform, opacity } of parts.current) {
			const { base } = rule.track;
			for (const element of elements) {
				if (transform) element.style.transform = at === undefined ? base.transform : transformCss(valueAt(rule.track, "transform", at));
				if (opacity) element.style.opacity = at === undefined ? base.opacity : String(valueAt(rule.track, "opacity", at));
			}
		}
	};

	// After each rewrite: the loops on the floor's clock, and the moment's parts found again.
	useLayoutEffect(() => {
		seek();
		parts.current = (moment?.rules ?? []).map((rule) => {
			const elements = [...(ref.current?.querySelectorAll<SVGElement>(rule.selector) ?? [])];
			for (const element of elements) {
				if (rule.box) element.style.transformBox = rule.box;
				if (rule.origin) element.style.transformOrigin = rule.origin;
			}
			const sets = (prop: "transform" | "opacity") => rule.track.keyframes.some((frame) => frame[prop] !== undefined);
			return { rule, elements, transform: sets("transform"), opacity: sets("opacity") };
		});
	}, [html, clock, moment?.rules]);
	useLayoutEffect(play, [html, moment?.rules, moment?.at]);
	// Reduced motion turned on or off: the loops on the floor's clock, the moment's parts at rest as the setting draws them.
	useEffect(() => onReducedMotionChange(() => {
		seek();
		play();
	}), []);

	return (
		<svg ref={ref} className="studio-floor-art absolute inset-0 size-full" viewBox={`0 0 ${FRAME.width} ${FRAME.height}`} aria-hidden="true" dangerouslySetInnerHTML={html} />
	);
}

/** The art's gradients and filters, once for every layer on the stage: url(#…) finds them across the page. */
export function ArtDefs({ defs }: { defs: string }) {
	return <svg className="absolute size-0 overflow-hidden" aria-hidden="true" dangerouslySetInnerHTML={useMemo(() => ({ __html: defs }), [defs])} />;
}
