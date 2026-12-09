// Fork addition (Crew). The Studio floor's SVG layers. The floor's look is an
// illustration, an exception to DESIGN.md.
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from "react";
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

/** A track's transform and opacity at `at` (0 to 1, outside while it rests before or after); undefined for its own base values. */
export function ruleStyle(track: Track, at: number | undefined): { opacity: number; transform: string } {
	if (at === undefined) return { opacity: Number.parseFloat(track.base.opacity), transform: track.base.transform };
	return { opacity: valueAt(track, "opacity", at), transform: transformCss(valueAt(track, "transform", at)) };
}

/**
 * One of the floor's SVG layers, drawn in parts (in paint order, one SVG so
 * they paint as one). A part's markup is written only when it changes (React
 * rewrites it whenever it gets new markup, which would re-parse the art every
 * frame of a walk), and a rewrite would start its loops over, so a layer
 * with loops seeks a rewritten part's loops to the floor's clock: the steam
 * goes on rising where it was. So does turning reduced motion off. A
 * moment's rules play on the parts they select: at rest those hold the
 * moment's last value, or with motion off their own, as the board's still
 * frame draws them.
 */
export const ArtLayer = memo(function ArtLayer({ inner, clock, loops = true, rules, at }: { inner: string | readonly string[]; clock: number; loops?: boolean; rules?: readonly PlayedRule[]; at?: number }) {
	const ref = useRef<SVGSVGElement>(null);
	// The drawer keeps a layer's parts the same array while none changed.
	const parts = useMemo(() => (typeof inner === "string" ? [inner] : inner), [inner]);
	const played = useRef<ReadonlyArray<{ rule: PlayedRule; elements: SVGElement[]; transform: boolean; opacity: boolean }>>([]);
	const latest = useRef({ at });
	useLayoutEffect(() => {
		latest.current = { at };
	});

	const play = () => {
		const progress = latest.current.at ?? (reducedMotion() ? undefined : 1);
		for (const { rule, elements, transform, opacity } of played.current) {
			const style = ruleStyle(rule.track, progress);
			for (const element of elements) {
				if (transform) element.style.transform = style.transform;
				if (opacity) element.style.opacity = String(style.opacity);
			}
		}
	};

	// After a rewrite: the moment's parts found again.
	useLayoutEffect(() => {
		played.current = (rules ?? []).map((rule) => {
			const elements = [...(ref.current?.querySelectorAll<SVGElement>(rule.selector) ?? [])];
			for (const element of elements) {
				if (rule.box) element.style.transformBox = rule.box;
				if (rule.origin) element.style.transformOrigin = rule.origin;
			}
			const sets = (prop: "transform" | "opacity") => rule.track.keyframes.some((frame) => frame[prop] !== undefined);
			return { rule, elements, transform: sets("transform"), opacity: sets("opacity") };
		});
	}, [parts, rules]);
	useLayoutEffect(play, [parts, rules, at]);
	// Reduced motion turned on or off: the loops on the floor's clock, the moment's parts at rest as the setting draws them.
	useEffect(() => onReducedMotionChange(() => {
		if (loops) seek(ref.current, clock);
		play();
	}), [loops, clock]);

	return (
		<svg ref={ref} className="studio-floor-art pointer-events-none absolute inset-0 size-full" viewBox={`0 0 ${FRAME.width} ${FRAME.height}`} aria-hidden="true">
			{parts.map((part, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: a layer's parts are fixed in number and order
				<ArtPart key={index} svg={part} clock={clock} loops={loops} />
			))}
		</svg>
	);
});

/** A layer's part: its markup written only when it changes, and then its loops on the floor's clock. */
function ArtPart({ svg, clock, loops }: { svg: string; clock: number; loops: boolean }) {
	const ref = useRef<SVGGElement>(null);
	const html = useMemo(() => ({ __html: svg }), [svg]);
	useLayoutEffect(() => {
		if (loops) seek(ref.current, clock);
	}, [html, clock, loops]);
	return <g ref={ref} dangerouslySetInnerHTML={html} />;
}

/** Every loop under an element at the floor's clock: as far on as it is since the floor came on screen. */
function seek(root: Element | null, clock: number) {
	const now = performance.now() - clock;
	for (const animation of root?.getAnimations?.({ subtree: true }) ?? []) animation.currentTime = now;
}

/** The art's gradients and filters, once for every layer on the stage: url(#…) finds them across the page. */
export const ArtDefs = memo(function ArtDefs({ defs }: { defs: string }) {
	return <svg className="absolute size-0 overflow-hidden" aria-hidden="true" dangerouslySetInnerHTML={useMemo(() => ({ __html: defs }), [defs])} />;
});
