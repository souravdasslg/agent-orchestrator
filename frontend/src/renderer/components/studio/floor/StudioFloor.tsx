// Fork addition (Crew). The Studio floor: the approved floor boards drawn
// from the project's crew jobs and members. The boards' frame fits the window
// (letterboxed, never cropped) and holds four layers at one scale: the room
// behind everyone as SVG, the middle (glass, meeting room, islands, people) in
// Three.js where depth decides who hides whom, the furniture in front of
// everyone as SVG, the name tags as HTML, and paper planes over them all.
// When the floor changes or a member @mentions another in an open job's room,
// the director's moments play on it (walks, the island going up, planes); a
// hidden window or reduced motion shows the new floor at once. The boards'
// free-running loops (steam, the neon, the screens' pulses, blinks on the
// sofa) run as the boards' own CSS on one clock for the whole floor. The
// floor's look is an illustration, an exception to DESIGN.md.
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { useCrewRooms } from "../../../hooks/useCrew";
import { isOpenJob } from "../../../lib/crew/crew-jobs";
import art from "../../../lib/studio/floor-art.json";
import { blinkCss } from "../../../lib/studio/floor-blinks";
import { direct, roomsBehind, unread } from "../../../lib/studio/floor-director";
import { type FloorLayout, layoutFloor } from "../../../lib/studio/floor-layout";
import type { FloorModel } from "../../../lib/studio/floor-model";
import { type Moment, momentAt, play, type Playback } from "../../../lib/studio/floor-player";
import type { CrewJob, CrewMember, CrewRoomMessage } from "../../../types/crew";
import { ArtLayer } from "./FloorArtLayer";
import { FloorOverlay } from "./FloorOverlay";
import { bellStyle, drawFloor, handingOver } from "./floor-pieces";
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
	const roomJobs = useMemo(() => jobs.filter(isOpenJob).map((job) => job.id), [jobs]);
	const rooms = useCrewRooms(roomJobs);
	const { scene, moment } = useFloorPlayback(floor, jobs, roomJobs, rooms);
	// The floor's clock: every loop on it counts from when it came on screen, as a board's count from its page's load.
	const [clock] = useState(() => performance.now());

	const people = useMemo(
		() => (moment ? [...moment.people.values()] : scene.layout.people.map((person) => ({ ...person, lift: 0, walking: false }))),
		[moment, scene.layout],
	);
	const shownFloor = useMemo(() => handingOver(scene.floor, scene.previous, moment?.pens), [scene, moment?.pens]);
	const drawing = useMemo(
		() => drawFloor({ floor: shownFloor, previous: moment && scene.previous, people, gone: moment?.gone, up: moment?.up, kickoff: moment?.kickoff, planes: moment?.planes, shipped: moment?.shipped, pens: moment?.pens, jobs }, members),
		[shownFloor, scene.previous, moment, people, jobs, members],
	);
	const shownLayout: FloorLayout = useMemo(() => ({ people, unplaced: scene.layout.unplaced }), [people, scene.layout]);
	const loopsCss = useMemo(() => `${art.loops.css}\n${blinkCss(members.map((member) => member.id))}`, [members]);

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

	return (
		<div ref={setBox} className="absolute inset-0" style={{ background: art.frame.background }} data-testid="studio-floor-stage">
			{stage && (
				<div style={stage}>
					<style>{loopsCss}</style>
					<ArtLayer inner={drawing.back} clock={clock} defs={art.defs} />
					<FloorScene pieces={drawing.pieces} scale={scale} clock={clock} />
					<ArtLayer inner={drawing.carried} clock={clock} />
					<ArtLayer inner={drawing.front} clock={clock} defs={art.defs} style={bellStyle(moment?.bell)} />
					<div style={{ position: "absolute", left: 0, top: 0, width: FRAME.width, height: FRAME.height, transform: `scale(${fit})`, transformOrigin: "0 0" }}>
						<FloorOverlay floor={shownFloor} layout={shownLayout} jobs={jobs} members={members} />
					</div>
					<ArtLayer inner={drawing.top} clock={clock} />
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

/**
 * The floor shown and, while the director's moments play, the moment on
 * screen. What changes while a moment plays waits for it to end, then plays
 * on from there, in one go however many polls it took. A floor waits for its
 * rooms to catch up, so a call and the walk it starts play in order.
 */
function useFloorPlayback(floor: FloorModel, jobs: readonly CrewJob[], roomJobs: readonly string[], rooms: ReadonlyArray<readonly CrewRoomMessage[] | undefined>): { scene: Scene; moment?: Moment } {
	const [scene, setScene] = useState<Scene>(() => ({ floor, layout: layoutFloor(floor), started: 0 }));
	const [clock, setClock] = useState<{ scene: Scene; seconds: number }>();
	const read = useRef(new Map<string, number>());
	const [since] = useState(() => new Date().toISOString());
	const seconds = clock?.scene === scene ? clock.seconds : 0;
	const playing = !!scene.playback && seconds < scene.playback.length;

	useEffect(() => {
		if (playing || roomsBehind(jobs, roomJobs, rooms)) return;
		const moved = scene.floor !== floor;
		const messages = unread(read.current, roomJobs, rooms, since);
		if (!moved && messages.length === 0) return;
		for (const message of messages) read.current.set(message.jobId, Math.max(read.current.get(message.jobId) ?? 0, message.sequence));
		const layout = moved ? layoutFloor(floor, scene.layout) : scene.layout;
		const actions = direct({ previous: scene.floor, next: floor, shown: scene.layout, jobs, messages, still: still() });
		if (!moved && actions.length === 0) return;
		setScene({ floor, layout, previous: scene.floor, playback: actions.length > 0 ? play(actions, scene.layout, layout) : undefined, started: performance.now() });
	}, [floor, jobs, roomJobs, rooms, since, scene, playing]);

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
