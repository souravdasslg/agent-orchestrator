// Fork addition (Crew). The Studio floor: the approved floor boards drawn
// from the project's crew jobs and members. The boards' frame fits the window
// (letterboxed, never cropped) and holds four layers at one scale: the room
// behind everyone as SVG, the middle (glass, meeting room, islands, people) in
// Three.js where depth decides who hides whom, the furniture in front of
// everyone as SVG, and the name tags as HTML. When the floor changes, the
// director's moments play on it (walks, the island going up, the bell); a
// hidden window or reduced motion shows the new floor at once. The floor's
// look is an illustration, an exception to DESIGN.md.
import { type CSSProperties, useEffect, useMemo, useState } from "react";
import art from "../../../lib/studio/floor-art.json";
import { direct } from "../../../lib/studio/floor-director";
import { type FloorLayout, layoutFloor } from "../../../lib/studio/floor-layout";
import type { FloorModel } from "../../../lib/studio/floor-model";
import { type Moment, momentAt, play, type Playback } from "../../../lib/studio/floor-player";
import type { CrewJob, CrewMember } from "../../../types/crew";
import { FloorOverlay } from "./FloorOverlay";
import { drawFloor } from "./floor-pieces";
import FloorScene from "./FloorScene";
import { FRAME } from "./floor-stage";

interface StudioFloorProps {
	floor: FloorModel;
	jobs: readonly CrewJob[];
	members: readonly CrewMember[];
}

export default function StudioFloor({ floor, jobs, members }: StudioFloorProps) {
	const [box, setBox] = useState<HTMLDivElement | null>(null);
	const size = useSize(box);
	const { scene, moment } = useFloorPlayback(floor, jobs);

	const people = useMemo(
		() => (moment ? [...moment.people.values()] : scene.layout.people.map((person) => ({ ...person, lift: 0, walking: false }))),
		[moment, scene.layout],
	);
	const drawing = useMemo(
		() => drawFloor({ floor: scene.floor, previous: moment && scene.previous, people, gone: moment?.gone, up: moment?.up, kickoff: moment?.kickoff, jobs }, members),
		[scene, moment, people, jobs, members],
	);
	const shownLayout: FloorLayout = useMemo(() => ({ people, unplaced: scene.layout.unplaced }), [people, scene.layout]);

	const fit = size ? Math.min(size.width / FRAME.width, size.height / FRAME.height) : 0;
	// Pictures are drawn for the device's pixels, in steps, so resizing the window doesn't redraw them on every frame.
	const scale = Math.ceil(fit * Math.min(2, window.devicePixelRatio || 1) * 4) / 4;
	const stage: CSSProperties | undefined = size && fit > 0 ? {
		position: "absolute",
		left: (size.width - FRAME.width * fit) / 2,
		top: (size.height - FRAME.height * fit) / 2,
		width: FRAME.width * fit,
		height: FRAME.height * fit,
	} : undefined;
	const svgLayer = (inner: string) => (
		<svg className="studio-floor-art absolute inset-0 size-full" viewBox={`0 0 ${FRAME.width} ${FRAME.height}`} aria-hidden="true" dangerouslySetInnerHTML={{ __html: art.defs + inner }} />
	);

	return (
		<div ref={setBox} className="absolute inset-0" style={{ background: art.frame.background }} data-testid="studio-floor-stage">
			{stage && (
				<div style={stage}>
					{svgLayer(drawing.back)}
					<FloorScene pieces={drawing.pieces} scale={scale} />
					{svgLayer(drawing.front)}
					<div style={{ position: "absolute", left: 0, top: 0, width: FRAME.width, height: FRAME.height, transform: `scale(${fit})`, transformOrigin: "0 0" }}>
						<FloorOverlay floor={scene.floor} layout={shownLayout} jobs={jobs} members={members} />
					</div>
				</div>
			)}
		</div>
	);
}

interface Scene {
	floor: FloorModel;
	layout: FloorLayout;
	/** The floor the moves start from, while they play. */
	previous?: FloorModel;
	playback?: Playback;
	/** When the playback started, on the page's clock. */
	started: number;
}

/** The floor shown and, while the director's moments play, the moment on screen. A new floor mid-play starts from the end of the last. */
function useFloorPlayback(floor: FloorModel, jobs: readonly CrewJob[]): { scene: Scene; moment?: Moment } {
	const [scene, setScene] = useState<Scene>(() => ({ floor, layout: layoutFloor(floor), started: 0 }));
	const [clock, setClock] = useState<{ scene: Scene; seconds: number }>();

	useEffect(() => {
		setScene((was) => {
			if (was.floor === floor) return was;
			const layout = layoutFloor(floor, was.layout);
			const actions = direct({ previous: was.floor, next: floor, shown: was.layout, jobs, messages: [], still: still() });
			return { floor, layout, previous: was.floor, playback: actions.length > 0 ? play(actions, was.layout, layout) : undefined, started: performance.now() };
		});
	}, [floor, jobs]);

	useEffect(() => {
		const { playback } = scene;
		if (!playback) return;
		let frame = 0;
		const tick = () => {
			const seconds = still() ? playback.length : (performance.now() - scene.started) / 1000;
			setClock({ scene, seconds });
			if (seconds < playback.length) frame = requestAnimationFrame(tick);
		};
		frame = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(frame);
	}, [scene]);

	const seconds = clock?.scene === scene ? clock.seconds : 0;
	const playing = scene.playback && seconds < scene.playback.length;
	return { scene, moment: playing && scene.playback ? momentAt(scene.playback, seconds) : undefined };
}

/** Nothing plays in a hidden window or with reduced motion. */
function still(): boolean {
	return document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function useSize(element: HTMLElement | null): { width: number; height: number } | undefined {
	const [size, setSize] = useState<{ width: number; height: number }>();
	useEffect(() => {
		if (!element) return;
		const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
		observer.observe(element);
		return () => observer.disconnect();
	}, [element]);
	return size;
}
